#!/usr/bin/env python3
"""external-sandbox 执行体（ADR 0001 契约；#189）。

Windows 受限令牌（OS 级降权）下运行给定命令：
  用法: <python> sandbox_executor.py --cwd <工作目录> -- <argv[0]> <argv[1]> ...
  行为: 子进程 stdout/stderr 经新建管道由本进程泵送透传；退出码＝子进程退出码；
        装配/创建失败＝非零并写 stderr（运行时按普通失败呈现——fail-closed）。
  安全模型: CreateRestrictedToken 删除子进程令牌全部特权（仅保留
        SeChangeNotifyPrivilege，与 DISABLE_MAX_PRIVILEGES 的 OS 豁免一致）——
        已删除特权无法重新启用（实测 AdjustTokenPrivileges 返回
        ERROR_NOT_ALL_ASSIGNED），改系统设置/加载驱动等持权操作被 OS 拒绝；
        文件系统 ACL 面与父进程相同（受限令牌做不到文件系统白名单），
        写入约束＝用户 ACL＋运行时策略门（cwd 锁＋逐条审批）。

语言栈：TS/Python（业主 2026-12-25 收束令）。AppContainer 属性表路线
（ctypes UpdateProcThreadAttribute SECURITY_CAPABILITIES）在本机三次复现
ERROR_BAD_LENGTH，已证伪弃用，见 #189。interpreter 须为 py/python.exe
（console 子系统；子进程继承执行体的无窗控制台，创建标志＝0）。
"""
import ctypes
import subprocess
import sys
import threading

from ctypes import wintypes

if sys.platform != 'win32':
    sys.stderr.write('sandbox_executor: 受限令牌隔离仅支持 Windows，拒绝执行\n')
    sys.exit(3)

advapi32 = ctypes.WinDLL('advapi32.dll', use_last_error=True)
kernel32 = ctypes.WinDLL('kernel32.dll', use_last_error=True)

TOKEN_ALL_ACCESS = 0xF00FF
TOKEN_QUERY = 0x8
TokenPrivileges = 3
SecurityImpersonation = 2
TokenPrimary = 1
SE_PRIVILEGE_ENABLED = 0x2
GENERIC_READ, GENERIC_WRITE = 0x80000000, 0x40000000
FILE_SHARE_READ, FILE_SHARE_WRITE = 0x1, 0x2
OPEN_EXISTING = 3
INFINITE = 0xFFFFFFFF


class LUID(ctypes.Structure):
    _fields_ = [('LowPart', wintypes.DWORD), ('HighPart', wintypes.LONG)]


class LUID_AND_ATTRIBUTES(ctypes.Structure):
    _fields_ = [('Luid', LUID), ('Attributes', wintypes.DWORD)]


class SID_AND_ATTRIBUTES(ctypes.Structure):
    _fields_ = [('Sid', ctypes.c_void_p), ('Attributes', wintypes.DWORD)]


class SECURITY_ATTRIBUTES(ctypes.Structure):
    _fields_ = [('nLength', wintypes.DWORD), ('lpSecurityDescriptor', ctypes.c_void_p),
                ('bInheritHandle', wintypes.BOOL)]


class STARTUPINFOW(ctypes.Structure):
    _fields_ = [('cb', wintypes.DWORD), ('lpReserved', wintypes.LPWSTR),
                ('lpDesktop', wintypes.LPWSTR), ('lpTitle', wintypes.LPWSTR),
                ('dwX', wintypes.DWORD), ('dwY', wintypes.DWORD),
                ('dwXSize', wintypes.DWORD), ('dwYSize', wintypes.DWORD),
                ('dwXCountChars', wintypes.DWORD), ('dwYCountChars', wintypes.DWORD),
                ('dwFillAttribute', wintypes.DWORD), ('dwFlags', wintypes.DWORD),
                ('wShowWindow', wintypes.WORD), ('cbReserved2', wintypes.WORD),
                ('lpReserved2', ctypes.c_void_p), ('hStdInput', wintypes.HANDLE),
                ('hStdOutput', wintypes.HANDLE), ('hStdError', wintypes.HANDLE)]


class PROCESS_INFORMATION(ctypes.Structure):
    _fields_ = [('hProcess', wintypes.HANDLE), ('hThread', wintypes.HANDLE),
                ('dwProcessId', wintypes.DWORD), ('dwThreadId', wintypes.DWORD)]


kernel32.GetCurrentProcess.restype = wintypes.HANDLE
kernel32.CreatePipe.argtypes = [ctypes.POINTER(wintypes.HANDLE), ctypes.POINTER(wintypes.HANDLE),
                                ctypes.POINTER(SECURITY_ATTRIBUTES), wintypes.DWORD]
kernel32.CreateFileW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD,
                                 ctypes.POINTER(SECURITY_ATTRIBUTES), wintypes.DWORD, wintypes.DWORD,
                                 wintypes.HANDLE]
kernel32.CreateFileW.restype = wintypes.HANDLE
kernel32.ReadFile.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD,
                              ctypes.POINTER(wintypes.DWORD), ctypes.c_void_p]
kernel32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
kernel32.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
advapi32.OpenProcessToken.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.POINTER(wintypes.HANDLE)]
advapi32.GetTokenInformation.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.c_void_p,
                                         wintypes.DWORD, ctypes.POINTER(wintypes.DWORD)]
advapi32.LookupPrivilegeNameW.argtypes = [wintypes.LPCWSTR, ctypes.POINTER(LUID), wintypes.LPWSTR,
                                          ctypes.POINTER(wintypes.DWORD)]
advapi32.CreateRestrictedToken.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.DWORD,
    ctypes.POINTER(SID_AND_ATTRIBUTES), wintypes.DWORD, ctypes.POINTER(LUID_AND_ATTRIBUTES),
    wintypes.DWORD, ctypes.POINTER(SID_AND_ATTRIBUTES), ctypes.POINTER(wintypes.HANDLE)]
advapi32.DuplicateTokenEx.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.c_void_p,
                                       wintypes.DWORD, wintypes.DWORD, ctypes.POINTER(wintypes.HANDLE)]
advapi32.CreateProcessAsUserW.argtypes = [wintypes.HANDLE, wintypes.LPCWSTR, wintypes.LPWSTR,
                                          ctypes.c_void_p, ctypes.c_void_p, wintypes.BOOL,
                                          wintypes.DWORD, ctypes.c_void_p, wintypes.LPCWSTR,
                                          ctypes.POINTER(STARTUPINFOW), ctypes.POINTER(PROCESS_INFORMATION)]


def die(msg, code=3):
    sys.stderr.write('sandbox_executor: %s\n' % msg)
    sys.exit(code)


def inheritable_pipe():
    """新建可继承匿名管道，返回 (读端, 写端) 原生句柄值。"""
    sa = SECURITY_ATTRIBUTES(ctypes.sizeof(SECURITY_ATTRIBUTES), None, True)
    r, w = wintypes.HANDLE(), wintypes.HANDLE()
    if not kernel32.CreatePipe(ctypes.byref(r), ctypes.byref(w), ctypes.byref(sa), 0):
        die('CreatePipe 失败: %d' % ctypes.get_last_error())
    return r.value, w.value


def restricted_primary_token():
    """复制本进程令牌并删除全部特权（保留 SeChangeNotifyPrivilege），返回主令牌句柄。

    DISABLE_MAX_PRIVILEGES 只把特权置为禁用、可被重新启用（#189 实测）；
    PrivilegesToDelete 才是删除——已删除特权无法再启用。"""
    h_tok = wintypes.HANDLE()
    if not advapi32.OpenProcessToken(kernel32.GetCurrentProcess(), TOKEN_ALL_ACCESS, ctypes.byref(h_tok)):
        die('OpenProcessToken 失败: %d' % ctypes.get_last_error())
    ret = wintypes.DWORD()
    advapi32.GetTokenInformation(h_tok, TokenPrivileges, None, 0, ctypes.byref(ret))
    raw = ctypes.create_string_buffer(ret.value)
    if not advapi32.GetTokenInformation(h_tok, TokenPrivileges, raw, ret.value, ctypes.byref(ret)):
        die('GetTokenInformation 失败: %d' % ctypes.get_last_error())
    count = wintypes.DWORD.from_buffer_copy(raw).value
    to_del = []
    for i in range(count):
        e = LUID_AND_ATTRIBUTES.from_buffer_copy(raw, 4 + i * ctypes.sizeof(LUID_AND_ATTRIBUTES))
        name = ctypes.create_unicode_buffer(64)
        size = wintypes.DWORD(64)
        if advapi32.LookupPrivilegeNameW(None, ctypes.byref(e.Luid), name, ctypes.byref(size)) \
                and name.value == 'SeChangeNotifyPrivilege':
            continue
        to_del.append(e)
    privileges = (LUID_AND_ATTRIBUTES * len(to_del))(*to_del)
    h_res = wintypes.HANDLE()
    if not advapi32.CreateRestrictedToken(h_tok, 0, 0, None, len(to_del), privileges, 0, None,
                                          ctypes.byref(h_res)):
        die('CreateRestrictedToken 失败: %d' % ctypes.get_last_error())
    kernel32.CloseHandle(h_tok)
    h_pri = wintypes.HANDLE()
    if not advapi32.DuplicateTokenEx(h_res, TOKEN_ALL_ACCESS, None, SecurityImpersonation, TokenPrimary,
                                     ctypes.byref(h_pri)):
        die('DuplicateTokenEx 失败: %d' % ctypes.get_last_error())
    kernel32.CloseHandle(h_res)
    return h_pri


def pump(src, dst):
    """把管道读端 src 的数据持续写入 dst（二进制层），EOF 后返回。"""
    buf = ctypes.create_string_buffer(65536)
    got = wintypes.DWORD()
    while True:
        if not kernel32.ReadFile(src, buf, 65536, ctypes.byref(got), None):
            return
        if not got.value:
            return
        dst.write(buf.raw[:got.value])
        dst.flush()


def main():
    argv_all = sys.argv[1:]
    if '--cwd' not in argv_all or '--' not in argv_all:
        die('用法: sandbox_executor.py --cwd <dir> -- <argv...>', 2)
    cwd = argv_all[argv_all.index('--cwd') + 1]
    child_argv = argv_all[argv_all.index('--') + 1:]
    if not child_argv:
        die('缺少命令', 2)

    # 1. 受限令牌（特权删除，见 restricted_primary_token）
    h_pri = restricted_primary_token()

    # 2. stdio：stdout/stderr 新建可继承管道由本进程泵送（CreateProcessAsUserW
    #    在本机不透传调用方外部句柄，#189 实测）；stdin＝NUL 设备（读即 EOF，
    #    等价运行时 stdio 'ignore'）
    r_out, w_out = inheritable_pipe()
    r_err, w_err = inheritable_pipe()
    sa = SECURITY_ATTRIBUTES(ctypes.sizeof(SECURITY_ATTRIBUTES), None, True)
    h_in = kernel32.CreateFileW('NUL', GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE,
                                ctypes.byref(sa), OPEN_EXISTING, 0, None)
    if h_in in (None, ctypes.c_void_p(-1).value):
        die('打开 NUL 失败: %d' % ctypes.get_last_error())
    si = STARTUPINFOW()
    si.cb = ctypes.sizeof(STARTUPINFOW)
    si.dwFlags = 0x1  # STARTF_USESTDHANDLES
    si.hStdInput, si.hStdOutput, si.hStdError = h_in, w_out, w_err

    # 3. 泵线程先行启动（子进程大输出不会撑满管道死锁）
    t_out = threading.Thread(target=pump, args=(r_out, sys.stdout.buffer), daemon=True)
    t_err = threading.Thread(target=pump, args=(r_err, sys.stderr.buffer), daemon=True)
    t_out.start()
    t_err.start()

    # 4. 受限令牌下创建子进程（创建标志＝0：子进程继承执行体无窗控制台，
    #    本机实测 CREATE_NO_WINDOW/DETACHED_PROCESS 反而使 STARTF_USESTDHANDLES
    #    句柄被控制台服务丢弃——见 #189）
    buf = ctypes.create_unicode_buffer(subprocess.list2cmdline(child_argv))
    pi = PROCESS_INFORMATION()
    ok = advapi32.CreateProcessAsUserW(h_pri, None, buf, None, None, True, 0,
                                       None, cwd, ctypes.byref(si), ctypes.byref(pi))
    err = ctypes.get_last_error()
    kernel32.CloseHandle(h_pri)
    kernel32.CloseHandle(w_out)
    kernel32.CloseHandle(w_err)
    if not ok:
        die('CreateProcessAsUserW 失败: %d' % err, 4)
    kernel32.WaitForSingleObject(pi.hProcess, INFINITE)
    code = wintypes.DWORD()
    if not kernel32.GetExitCodeProcess(pi.hProcess, ctypes.byref(code)):
        die('GetExitCodeProcess 失败: %d' % ctypes.get_last_error())
    kernel32.CloseHandle(pi.hProcess)
    kernel32.CloseHandle(pi.hThread)
    kernel32.CloseHandle(h_in)
    # 5. 排空泵（孙进程滞留写端时限时收尾，不给执行体挂死机会）
    t_out.join(3)
    t_err.join(3)
    kernel32.CloseHandle(r_out)
    kernel32.CloseHandle(r_err)
    sys.exit(code.value)


if __name__ == '__main__':
    main()
