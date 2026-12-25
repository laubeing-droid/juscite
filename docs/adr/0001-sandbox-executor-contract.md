# external-sandbox 执行体契约（ADR 0001 配套，2026-12-25）

- **执行体**：`runtime/src/tools/sandbox_executor.py`（随包 Python 运行时解释执行；语言栈 TS/Python，无 Rust 构建链）。
- **调用方**：`runtime/src/tools/local-command.ts` 的 `local_command` 工具，`sandboxMode === 'external-sandbox'` 档。
- **安全模型**：Windows AppContainer（每用户配置 `juscite.sandbox.runtime`，无需管理员）——**默认拒绝写入**；运行前对白名单目录追加 AppContainer SID 的放行 ACE（读写执行，含子目录/文件继承），运行后**恢复各目录原 DACL**；读取/执行世界可读面照常允许。

## 1. 调用协议（runtime → 执行体，进程参数）

```
<python> sandbox_executor.py --roots <roots.json> --cwd <工作目录> -- <argv[0]> <argv[1]> ...
roots.json: {"writable": ["<绝对目录>", ...]}   # UTF-8；运行时写临时文件后传入，用完即删
```

- 可写白名单（writable）＝`[工作区, 运行时数据根(config.dataDir), 系统临时目录]` 中存在者；未登记档位与白名单外的写入被 OS 默认拒绝。
- `<python>` 解析顺序：`JUSCITE_OFFICE_PYTHON` → `py`。

## 2. 消息与流

- **stdio 透传**：子进程（目标命令）的 stdout/stderr 直接继承执行体的句柄；运行时对执行体的 stdio 建管道，与普通命令一致（32 KB 尾部截断、gb18030 兜底解码不变）。
- **无中间消息**：执行体不向 stdout 写任何自有内容；诊断只写 stderr。
- **退出码**：执行体退出码＝子进程退出码；装配失败（配置/ACL/进程创建）＝非零并写 stderr（运行时按普通失败如实呈现，不假成功）。

## 3. 取消与超时

- 运行时的取消/超时路径 `taskkill /pid <执行体pid> /T /F`——树杀把 AppContainer 内的子进程一并终止（AC 不阻碍树杀）。

## 4. 白名单授权的生命周期

- 授权 ACE 只存在于命令运行期间；退出后各目录恢复原 DACL（GetNamedSecurityInfoW 存底 → 运行 → SetNamedSecurityInfoW 还原）。
- 沙箱配置 `juscite.sandbox.runtime`（每用户注册表）常驻复用，不逐次建删；如需清理可调用 `DeleteAppContainerProfile`。

## 5. 失败模式（全部具名/非零，fail-closed）

| 场景 | 表现 |
|---|---|
| 执行体脚本不在位（dist 缺文件） | `local_sandbox_executor_missing` |
| 白名单外写入 | 子进程写入调用 EPERM/EACCES → 非零退出（文件不落盘） |
| 配置不可建 / ACL 失败 / 进程创建失败 | 执行体非零退出＋stderr 说明 → 运行时如实呈现 |
| AppContainer 平台不支持（<Win8） | 同上 fail-closed |

## 6. 验收（P11 组守卫）

- 白名单内写入成功、文件落盘（正链路）。
- 白名单外写入非零退出、文件未落盘（OS 级拒绝）。
- workspace-write／danger-full-access／未登记档位的行为矩阵断言照旧。
