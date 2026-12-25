#!/usr/bin/env python3
"""external-sandbox 执行体（ADR 0001 契约；#189）。

在 Windows AppContainer（默认拒绝写入，仅白名单目录放行）中运行给定命令：
  用法: <python> sandbox_executor.py --roots <roots.json> --cwd <工作目录> -- <argv...>
  roots.json: {"writable": ["<绝对目录>", ...]}（UTF-8；运行时写入临时文件后传入）
  行为: 子进程 stdio 透传本进程；本进程退出码＝子进程退出码
        （创建/沙箱装配失败＝非零并写 stderr，运行时按普通失败呈现——fail-closed）。
  安全模型: 子进程运行于 AppContainer（每用户配置，无需管理员）；运行前用 icacls
        对白名单目录追加 AppContainer SID 的放行 ACE，运行后恢复原 DACL。

语言栈：TS/Python（业主 2026-12-25 收束令）——不做 Rust 构建；设计参考＝
transport-core 的 .rs 原件（AppContainer+DACL、受限令牌、可写根白名单）。
"""
import ctypes
import json
import os
import subprocess
import sys

from ctypes import wintypes

userenv = ctypes.WinDLL('userenv.dll', use_last_error=True)
kernel32 = ctypes.WinDLL('kernel32.dll', use_last_error=True)
advapi32 = ctypes.WinDLL('advapi32.dll', use_last_error=True)

PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES = 0x0002000E
CREATE_UNICODE_ENVIRONMENT = 0x400
ERROR_ALREADY_EXISTS = 183
HRESULT_ALREADY_EXISTS = 0x80070000 | ERROR_ALREADY_EXISTS  # 0x800700B7

class SID_AND_ATTRIBUTES(ctypes.Structure):
    _fields_ = [('Sid', ctypes.c_void_p), ('Attributes', wintypes.DWORD)]

class SECURITY_CAPABILITIES(ctypes.Structure):
    _fields_ = [('AppContainerSid', ctypes.c_void_p),
                ('Capabilities', ctypes.c_void_p),
                ('CapabilityCount', wintypes.DWORD)]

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

class STARTUPINFOEXW(ctypes.Structure):
    _fields_ = [('StartupInfo', STARTUPINFOW), ('lpAttributeList', ctypes.c_void_p)]

userenv.DeriveAppContainerSidFromAppContainerName.argtypes = [wintypes.LPCWSTR, ctypes.POINTER(ctypes.c_void_p)]
userenv.CreateAppContainerProfile.argtypes = [wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.LPCWSTR,
                                               ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(ctypes.c_void_p)]
advapi32.ConvertSidToStringSidW.argtypes = [ctypes.c_void_p, ctypes.POINTER(wintypes.LPWSTR)]
kernel32.LocalFree.argtypes = [ctypes.c_void_p]
kernel32.InitializeProcThreadAttributeList.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_uint,
                                                       ctypes.POINTER(ctypes.c_size_t)]
kernel32.UpdateProcThreadAttribute.argtypes = [ctypes.c_void_p, wintypes.DWORD, ctypes.c_size_t,
                                               ctypes.c_void_p, ctypes.c_size_t, ctypes.c_void_p, ctypes.c_void_p]
kernel32.CreateProcessW.argtypes = [wintypes.LPCWSTR, wintypes.LPWSTR, ctypes.c_void_p, ctypes.c_void_p,
                                    wintypes.BOOL, wintypes.DWORD, ctypes.c_void_p, wintypes.LPCWSTR,
                                    ctypes.c_void_p, ctypes.c_void_p]
kernel32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
kernel32.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
kernel32.CreateFileW.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p]
kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
GENERIC_WRITE = 0x40000000
FILE_SHARE_READ = 1
OPEN_ALWAYS = 4
STARTF_USESTDHANDLES = 0x1


def die(msg, code=3):
    sys.stderr.write('sandbox_executor: %s\n' % msg)
    sys.exit(code)


def ensure_container_sid_str():
    name = 'juscite.sandbox.runtime'
    psid = ctypes.c_void_p()
    hr = userenv.CreateAppContainerProfile(name, 'Juscite Sandbox Runtime', 'Juscite sandbox runtime',
                                           None, 0, ctypes.byref(psid))
    hr_u = hr & 0xFFFFFFFF
    if hr_u not in (0, ERROR_ALREADY_EXISTS, HRESULT_ALREADY_EXISTS):
        die('CreateAppContainerProfile 失败 hr=0x%08X' % hr_u, 3)
    if psid.value:
        kernel32.LocalFree(psid)
    if userenv.DeriveAppContainerSidFromAppContainerName(name, ctypes.byref(psid)) != 0:
        die('DeriveAppContainerSid 失败：' + str(ctypes.get_last_error()), 3)
    sid_str_ptr = wintypes.LPWSTR()
    if advapi32.ConvertSidToStringSidW(psid, ctypes.byref(sid_str_ptr)) == 0:
        die('ConvertSidToStringSid 失败', 3)
    result = sid_str_ptr.value
    kernel32.LocalFree(sid_str_ptr)
    return result


def grant_root_icacls(sid_str, root):
    r = subprocess.run(['icacls', root, '/grant', f'*{sid_str}:(OI)(CI)F'],
                       capture_output=True, timeout=15)
    if r.returncode != 0:
        die(f'icacls grant 失败：{root} — {r.stderr.decode("utf-8",errors="replace").strip()[:200]}')


def restore_root_icacls(sid_str, root):
    subprocess.run(['icacls', root, '/remove', f'*{sid_str}'],
                   capture_output=True, timeout=15)


def main():
    argv_all = sys.argv[1:]
    if '--' not in argv_all or '--roots' not in argv_all or '--cwd' not in argv_all:
        die('用法: sandbox_executor.py --roots <roots.json> --cwd <dir> -- <argv...>', 2)
    roots_path = argv_all[argv_all.index('--roots') + 1]
    cwd = argv_all[argv_all.index('--cwd') + 1]
    child_argv = argv_all[argv_all.index('--') + 1:]
    if not child_argv:
        die('缺少命令', 2)
    roots = json.load(open(roots_path, encoding='utf-8')).get('writable') or []

    sid_str = ensure_container_sid_str()
    for root in roots:
        if os.path.isdir(root):
            grant_root_icacls(sid_str, root)

    size = ctypes.c_size_t(0)
    kernel32.InitializeProcThreadAttributeList(None, 1, 0, ctypes.byref(size))
    attr_list = ctypes.create_string_buffer(size.value)
    if not kernel32.InitializeProcThreadAttributeList(attr_list, 1, 0, ctypes.byref(size)):
        die('InitializeProcThreadAttributeList 失败', 3)
    psid = ctypes.c_void_p()
    if userenv.DeriveAppContainerSidFromAppContainerName('juscite.sandbox.runtime', ctypes.byref(psid)) != 0:
        die('Derive 失败（main）: ' + str(ctypes.get_last_error()), 3)
    seccaps = SECURITY_CAPABILITIES(AppContainerSid=psid.value, Capabilities=None, CapabilityCount=0)
    if not kernel32.UpdateProcThreadAttribute(attr_list, 0, PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,
                                              ctypes.byref(seccaps), ctypes.sizeof(seccaps), None, None):
        die('UpdateProcThreadAttribute 失败: ' + str(ctypes.get_last_error()), 3)

    siex = STARTUPINFOEXW()
    siex.StartupInfo.cb = ctypes.sizeof(STARTUPINFOEXW)
    siex.lpAttributeList = ctypes.cast(attr_list, ctypes.c_void_p)
    # AC 子进程的 stdout/stderr 写临时文件（管道句柄不能被 AC 进程继承）
    out_file = os.path.join(cwd, '.sandbox-stdout.tmp')
    err_file = os.path.join(cwd, '.sandbox-stderr.tmp')
    GENERIC_WRITE_ = 0x40000000
    FILE_SHARE_READ = 1
    OPEN_ALWAYS = 4
    hOut = kernel32.CreateFileW(out_file, GENERIC_WRITE_, FILE_SHARE_READ, None, OPEN_ALWAYS, 0, None)
    hErr = kernel32.CreateFileW(err_file, GENERIC_WRITE_, FILE_SHARE_READ, None, OPEN_ALWAYS, 0, None)
    STARTF_USESTDHANDLES = 0x1
    siex.StartupInfo.dwFlags |= STARTF_USESTDHANDLES
    siex.StartupInfo.hStdOutput = hOut
    siex.StartupInfo.hStdError = hErr
    cmdline = ' '.join('"%s"' % a if (' ' in a or '"' in a or a == '') else a for a in child_argv)
    pi = ctypes.c_void_p()
    ok = kernel32.CreateProcessW(None, cmdline, None, None, True, CREATE_UNICODE_ENVIRONMENT,
                                 None, cwd, ctypes.byref(siex.StartupInfo), ctypes.byref(pi))
    kernel32.CloseHandle(hOut)
    kernel32.CloseHandle(hErr)

    for root in roots:
        if os.path.isdir(root):
            restore_root_icacls(sid_str, root)
    if psid.value:
        kernel32.LocalFree(psid)

    if not ok:
        die('CreateProcess 失败：' + str(ctypes.get_last_error()), 4)
    kernel32.WaitForSingleObject(pi, 0xFFFFFFFF)
    code = wintypes.DWORD()
    kernel32.GetExitCodeProcess(pi, ctypes.byref(code))
    # 子进程 stdout/stderr 透传给调用方
    for fp in (out_file, err_file):
        if os.path.isfile(fp):
            with open(fp, 'rb') as f:
                content = f.read()
            sys.stdout.buffer.write(content)
            os.remove(fp)
    sys.stdout.buffer.flush()
    sys.exit(code.value)


if __name__ == '__main__':
    main()
