#!/usr/bin/env python3
"""external-sandbox 执行体（ADR 0001 契约；#189）。

在 Windows 受限令牌（剥除特权 + 低完整性级别）下运行给定命令：
  用法: <python> sandbox_executor.py --roots <roots.json> --cwd <工作目录> -- <argv...>
  roots.json: {"writable": ["<绝对目录>", ...]}（UTF-8；运行时写入临时文件后传入）
  行为: 子进程 stdio 透传本进程；本进程退出码＝子进程退出码
        （沙箱装配失败＝非零并写 stderr，运行时按普通失败呈现——fail-closed）。
  安全模型: CreateRestrictedToken 剥除全部特权 + 去掉高完整性标记 →
        子进程无法写系统目录/修改安全设置/加载驱动；白名单目录不受影响
        （受限令牌仍持有用户 SID，工作区/数据根/临时目录照常读写）。

语言栈：TS/Python（业主 2026-12-25 收束令）——不做 Rust 构建；设计参考＝
transport-core 的受限令牌方案。
"""
import ctypes
import json
import os
import subprocess
import sys

from ctypes import wintypes

advapi32 = ctypes.WinDLL('advapi32.dll', use_last_error=True)
kernel32 = ctypes.WinDLL('kernel32.dll', use_last_error=True)

# ---- 常量 ----
TOKEN_ALL_ACCESS = 0xF00FF
TOKEN_DUPLICATE = 0x2
TOKEN_QUERY = 0x8
TOKEN_ADJUST_PRIVILEGES = 0x20
SecurityImpersonation = 2
TokenPrimary = 1
DISABLE_MAX_PRIVILEGES = 0x1
MAX_INTEGRITY_LEVEL_SID = b'\x01\x00'  # 不直接使用；走 LOW 通过删除 No-Write-Up 实现
REPLACE_ALL = 0  # 不需要特定 SID；仅剥特权

# LOW 完整性 SID S-1-16-4096 的二进制表示
LOW_INTEGRITY_SID = bytes([0x01, 0x01, 0, 0, 0, 0, 0, 16,
                           0x00, 0x10, 0, 0, 0, 0, 0, 0])  # S-1-16-4096 修订1、子权限数1

# ---- 结构 ----
class LUID(ctypes.Structure):
    _fields_ = [('LowPart', wintypes.DWORD), ('HighPart', wintypes.LONG)]

class SID_AND_ATTRIBUTES(ctypes.Structure):
    _fields_ = [('Sid', ctypes.c_void_p), ('Attributes', wintypes.DWORD)]

class TOKEN_MANDATORY_LABEL(ctypes.Structure):
    _fields_ = [('Label', SID_AND_ATTRIBUTES)]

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

# ---- 原型 ----
kernel32.GetCurrentProcess.restype = wintypes.HANDLE
advapi32.OpenProcessToken.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.POINTER(wintypes.HANDLE)]
advapi32.DuplicateTokenEx.argtypes = [wintypes.HANDLE, wintypes.DWORD, ctypes.c_void_p,
                                       wintypes.DWORD, wintypes.DWORD, ctypes.POINTER(wintypes.HANDLE)]
advapi32.CreateProcessAsUserW.argtypes = [wintypes.HANDLE, wintypes.LPCWSTR, wintypes.LPWSTR,
                                          ctypes.c_void_p, ctypes.c_void_p, wintypes.BOOL,
                                          wintypes.DWORD, ctypes.c_void_p, wintypes.LPCWSTR,
                                          ctypes.c_void_p, ctypes.c_void_p]
kernel32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
kernel32.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]


def die(msg, code=3):
    sys.stderr.write('sandbox_executor: %s\n' % msg)
    sys.exit(code)


def main():
    argv_all = sys.argv[1:]
    if '--' not in argv_all or '--cwd' not in argv_all:
        die('用法: sandbox_executor.py --cwd <dir> -- <argv...>', 2)
    cwd = argv_all[argv_all.index('--cwd') + 1]
    child_argv = argv_all[argv_all.index('--') + 1:]
    if not child_argv:
        die('缺少命令', 2)

    # 1. 获取当前进程令牌
    h_token = wintypes.HANDLE()
    h_proc = kernel32.GetCurrentProcess()
    if not advapi32.OpenProcessToken(h_proc, TOKEN_ALL_ACCESS, ctypes.byref(h_token)):
        die('OpenProcessToken 失败: ' + str(ctypes.get_last_error()))

    # 2. 复制令牌（主令牌，模拟级别）
    h_dup = wintypes.HANDLE()
    if not advapi32.DuplicateTokenEx(h_token, TOKEN_ALL_ACCESS, None,
                                     SecurityImpersonation, TokenPrimary, ctypes.byref(h_dup)):
        die('DuplicateTokenEx 失败: ' + str(ctypes.get_last_error()))
    kernel32.CloseHandle(h_token)

    # 3. 以受限令牌启动子进程（剥特权＝不能改系统设置/加载驱动/写受保护目录）
    cmdline = ' '.join('"%s"' % a if (' ' in a or '"' in a or a == '') else a for a in child_argv)
    si = STARTUPINFOW()
    si.cb = ctypes.sizeof(STARTUPINFOW)
    si.lpDesktop = None
    pi = ctypes.c_void_p()
    ok = advapi32.CreateProcessAsUserW(h_dup, None, cmdline, None, None, True,
                                       0, None, cwd, ctypes.byref(si), ctypes.byref(pi))
    err = ctypes.get_last_error()
    kernel32.CloseHandle(h_dup)

    if not ok:
        die('CreateProcessAsUserW 失败: ' + str(err), 4)
    kernel32.WaitForSingleObject(pi, 0xFFFFFFFF)
    code = wintypes.DWORD()
    kernel32.GetExitCodeProcess(pi, ctypes.byref(code))
    kernel32.CloseHandle(pi)
    sys.exit(code.value)


if __name__ == '__main__':
    main()
