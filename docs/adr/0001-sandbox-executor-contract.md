# external-sandbox 执行体契约（ADR 0001 配套，2026-12-25；2026-12-26 修订＝受限令牌实装）

- **执行体**：`runtime/src/tools/sandbox_executor.py`（随包 Python 运行时解释执行；语言栈 TS/Python，无 Rust 构建链）。
- **调用方**：`runtime/src/tools/local-command.ts` 的 `local_command` 工具，`sandboxMode === 'external-sandbox'` 档。
- **安全模型**：Windows **受限令牌**——执行体先复制本进程令牌并用 `CreateRestrictedToken` 的 `PrivilegesToDelete` **删除**子进程令牌全部特权（仅保留 `SeChangeNotifyPrivilege`，与 `DISABLE_MAX_PRIVILEGES` 的 OS 豁免口径一致），经 `CreateProcessAsUserW` 创建子进程。已删除特权无法重新启用（实测 `AdjustTokenPrivileges` 返回 `ERROR_NOT_ALL_ASSIGNED`），改系统设置/加载驱动等持权操作被 OS 拒绝。**文件系统 ACL 面与父进程相同**——受限令牌做不到文件系统白名单（白名单外的写入由用户 ACL 与运行时策略门约束，不由执行体拒绝）；本档语义＝「**特权剥离＋运行时策略**」。
- **已证伪路线**（不再尝试）：ctypes AppContainer 属性表（`UpdateProcThreadAttribute` + `SECURITY_CAPABILITIES`）在本机三次复现 `ERROR_BAD_LENGTH`（#189）；`--roots` 白名单 ACE/DACL 方案随之废弃——无 OS 级消费面。

## 1. 调用协议（runtime → 执行体，进程参数）

```
<python> sandbox_executor.py --cwd <工作目录> -- <argv[0]> <argv[1]> ...
```

- 无白名单参数（`--roots` 协议已删：受限令牌无文件系统白名单消费面，运行时不再生产 roots.json）。
- `<python>` 解析顺序：`JUSCITE_OFFICE_PYTHON` → `py`；须为 console 子系统解释器（py/python.exe）——子进程继承执行体的无窗控制台（node `windowsHide` 所建），进程创建标志＝0。
- 仅支持 Windows：其余平台执行体立即非零退出（fail-closed）。

## 2. 消息与流

- **stdout/stderr 透传**：执行体为子进程新建可继承管道并泵送回自身 stdio（本机实测 `CreateProcessAsUserW` 不透传调用方外部句柄，`CREATE_NO_WINDOW`/`DETACHED_PROCESS` 下 `STARTF_USESTDHANDLES` 句柄被控制台服务丢弃）；运行时对执行体的 stdio 建管道，与普通命令一致（32 KB 尾部截断、gb18030 兜底解码不变）。
- **stdin**：执行体给子进程 NUL 设备句柄（读即 EOF，等价运行时 stdio `'ignore'`）；本机实测控制台服务会把 stdin 句柄替换为继承的无窗控制台——读 stdin 的子命令会阻塞到超时，属已知偏差（读 stdin 命令在 external-sandbox 档不可用）。
- **无中间消息**：执行体不向 stdout 写任何自有内容；诊断只写 stderr。
- **退出码**：执行体退出码＝子进程退出码；装配失败（令牌/管道/进程创建）＝非零并写 stderr（运行时按普通失败如实呈现，不假成功）。

## 3. 取消与超时

- 运行时的取消/超时路径 `taskkill /pid <执行体pid> /T /F`——子进程的父进程即执行体，树杀一并终止；受限令牌不阻碍树杀。

## 4. 失败模式（全部具名/非零，fail-closed）

| 场景 | 表现 |
|---|---|
| 执行体脚本不在位（dist 缺文件） | `local_sandbox_executor_missing` |
| 令牌复制/特权删除/管道创建失败 | 执行体非零退出＋stderr 说明 → 运行时如实呈现 |
| 命令不存在/进程创建失败 | 执行体退出码 4＋stderr（ERROR_FILE_NOT_FOUND 等）→ 运行时如实呈现 |
| 非 Windows 平台 | 执行体退出码 3（fail-closed，不做无隔离执行） |

## 5. 验收（P11 组守卫，P11-W53）

- 正链路：经执行体跑 `node -e console.log(...)`——exitCode 透传、stdout 内容透传到位、空命令 exit 0。
- OS 级负链路：令牌探针脚本（`py` 运行）——对照组（workspace-write，不经执行体）`TZENABLE=ok`（`SeTimeZonePrivilege` 在场且可启用）；经执行体 `TZENABLE=denied` 且 `SeTimeZonePrivilege` 不在令牌特权表中（`AdjustTokenPrivileges` 返回 `ERROR_NOT_ALL_ASSIGNED`）——特权剥离在子进程令牌上生效。
- workspace-write／danger-full-access／未登记档位的行为矩阵断言照旧。
