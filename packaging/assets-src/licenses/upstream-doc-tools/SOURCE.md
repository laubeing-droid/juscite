# upstream-doc-tools 壳组件来源

upstream-doc-tools 快照提交 c3b0dc6c536825f099d984b2ab13db308f9e38dc。

- `apps/desktop-upstream-doc-tools/src/main/system-proxy.ts` → `shell-source/src/main/system-proxy.ts`。适配 Windows 分协议、绕行列表和 IPv6 地址，保留 5 秒探测超时，新增 macOS 调用的静默进程选项。环境优先与直连回环保留由现 runtime 监督器接线。
- `apps/desktop-upstream-doc-tools/src/main/process-gone-policy.ts` → `shell-source/src/main/upstream/upstream-doc-tools/process-gone-policy.ts`。文件逐字节保留。

本目录的 LICENSE.txt 是桌面端目录的原许可全文，REPOSITORY-LICENSE.txt 是仓库根目录原许可全文。两份均为 PolyForm-Noncommercial-1.0.0，并保留各自 Required Notice。
