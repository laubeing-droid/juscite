# ADR 0001：沙箱档位语义与默认档（2026-12-25）

状态：已采纳（业主 2026-12-25 裁定「按方案收紧」；上游议题 #182，施工票 #189）

背景：runtime 合约保留 Codex 同款四档 SandboxMode（read-only / workspace-write / danger-full-access / external-sandbox，`runtime/src/contract/types.ts`）。CLI 默认原为 danger-full-access（不设防）。#182 需要为 external-sandbox 接执行体；业主裁定默认收紧。

## 决策

1. **默认档位改为 `workspace-write`**（serve-entry `sandbox-mode` 缺省；`JUSCITE_SANDBOX_MODE` 可覆盖）。
2. **档位语义（联动矩阵）**：

| sandboxMode ＼ 执行面 | local-command（本机命令） | viz-run（受管 python 任务面） | OS 级隔离 |
|---|---|---|---|
| read-only | 拒绝 local_sandbox_unavailable | 拒绝 viz_sandbox_unavailable | —— |
| workspace-write（默认） | 允许；cwd 锁工作区（既有守卫）；逐条过审批门 | 允许；写入限受管工作目录 | 无（策略档） |
| danger-full-access | 允许（现状不变） | 允许 | 无 |
| external-sandbox | OS 级 AppContainer 执行；执行体缺位时具名拒绝 local_sandbox_native_missing | 拒绝 viz_sandbox_unavailable（受管 runner 无 OS 隔离面） | AppContainer+DACL（transport-core） |

3. **可写白名单（workspace-write 的语义边界）**：进程 cwd 锁工作区；命令产物登记面逐条把关；运行时数据根与系统临时目录属于自用写，不计入限制。OS 级写入隔离由 external-sandbox 档承担（下条）。
4. **external-sandbox 契约（2026-12-25 修订：语言收束 TS/Python，不做 Rust 构建）**：执行体用**随包 Python 运行时实现**（office-runtime Python，ctypes 调 AppContainer/受限令牌/DACL），设计参考＝transport-core 的 .rs 原件与 #182 证据表（AppContainer+DACL、BaseContainer 回退、受限令牌、可写根白名单）；执行体与 runtime 之间 stdio JSON，**零端口**；执行体缺位时运行时 fail-closed（`local_sandbox_native_missing`）。Python 执行体实现为 #189 余项。

## 后果

- 默认收紧后，依赖不设防默认的旧脚本应改设 `JUSCITE_SANDBOX_MODE=danger-full-access` 或逐条走审批。
- workspace-write 不提供 OS 级写入隔离（见矩阵）；威胁模型＝自用＋审批门，与 #182 证据表一致。
- 联动矩阵由 P11 组回归守卫（local-command 三态、viz 档位门）。
