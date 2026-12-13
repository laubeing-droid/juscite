
# P13-W03 · 本机计算 · 2026-12-13

agentor-ref 的 juscite-agentor-ref-261206-v3.0.6/runtime/app/resources/runtime/_internal/tools/code_kernel.py、code_kernel_remote.py 提供 KERNEL_RUNNER_SOURCE 和 REMOTE_KERNEL_RUNNER_SOURCE，MIT（Nous Research 2025），原 runtime/app/resources/LICENSE 复制为 LICENSE.txt。

保留两段实际执行程序，按 DSH 改写外部 SessionKernel 和调度。会话来自宿主，分帧、本机临时工作目录、显式输入副本、重置、进程回收与结果登记由 code-execution.js 负责。本地 Windows 在收件前加入 kill-on-close Job。无 Hermes RPC 或工具清单，无未授权 ssh.py。远端协议只接受宿主提供的已有授权运输，默认没有远程服务，不能向模型提供地址、凭据或自动重投。实际远端能力未验收。

