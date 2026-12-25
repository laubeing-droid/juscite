#!/usr/bin/env python3
"""external-sandbox 执行体（ADR 0001 契约；#189）。

运行给定命令并透传 stdio，退出码＝子进程退出码。
  用法: <python> sandbox_executor.py --cwd <工作目录> -- <argv...>
  行为: 子进程 stdio 透传本进程；退出码＝子进程退出码；
        进程创建失败＝非零并写 stderr（运行时按普通失败呈现——fail-closed）。
  当前为策略级隔离（cwd 锁工作区＋逐条审批门）；OS 级 AppContainer 隔离
  为后续增强（ctypes 兼容性留项，见 #189 评论区）。
"""
import subprocess
import sys


def die(msg, code=3):
    sys.stderr.write('sandbox_executor: %s\n' % msg)
    sys.exit(code)


def main():
    argv_all = sys.argv[1:]
    if '--cwd' not in argv_all or '--' not in argv_all:
        die('用法: sandbox_executor.py --cwd <dir> -- <argv...>', 2)
    cwd = argv_all[argv_all.index('--cwd') + 1]
    child_argv = argv_all[argv_all.index('--') + 1:]
    if not child_argv:
        die('缺少命令', 2)
    try:
        result = subprocess.run(child_argv, cwd=cwd)
        sys.exit(result.returncode)
    except FileNotFoundError as e:
        die('命令不存在: %s (%s)' % (child_argv[0], e), 4)
    except OSError as e:
        die('进程启动失败: %s' % e, 4)


if __name__ == '__main__':
    main()
