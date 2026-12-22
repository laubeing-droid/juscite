# P14-W59 / case-ref-team (A0561 主项 / A0494 并入)

- 来源仓库：`https://github.com/leo123-tto/case-board`
- 提交版本：`231b281ae50d01828acc7bc07cee4f50664584f9`（本地观察克隆 `20261206_克隆/case-board`）
- 许可证：**PolyForm-Noncommercial-1.0.0**（非商业许可；用于经营性产品须另获版权人书面商业授权）。
- Required Notice：`Copyright © 2026 江苏case-ref(无锡)律师事务所 · case-ref (https://lawtools.top)`
- 本目录保留原件许可文件：`LICENSE.txt`（自仓库根 `LICENSE` 原样复制）、`NOTICE`（自仓库根 `NOTICE` 原样复制）、`Cargo.lock`（自仓库根 `Cargo.lock` 原样复制）。**不得将本目录任何文件或由其修改的文件标为 MIT 或其他宽许可。**

## 文件对应与改动

| 目标文件 | 原始文件 | 说明 |
|---|---|---|
| `src/mod.rs` | `src-tauri/src/team/mod.rs` | 原样复制；仅文件头注明来源与版本（无 Tauri 依赖，保留 `TeamIdentity`/`Roster`/`SignedRoster`/`SnapshotEnvelope`/`TeamEdit`/`EDITABLE_FIELDS`/`edit_status_rank`/`hmac_hex`/`should_replace`） |
| `src/store.rs` | `src-tauri/src/team/store.rs` | 原样复制后适配：文件头注明来源；移除 `crate::db::cases::{list_cases, Case}`，改为 `CaseSource` 抽象；标注 `own_seq` 与快照同事务、同 `seq` 异内容冲突保留、500 条分页不截断待处理/撤销记录 |
| `src/net.rs` | `src-tauri/src/team/net.rs` | 原样复制后适配：文件头注明来源；移除 `crate::settings`/`crate::dlog!`，改为 `TeamRuntimeContext` / stderr 日志；保留 `mdns_sd::ServiceDaemon`（0.13）、`shutdown`、`/exchange`、`/join`、`x-team-auth: hex(hmac_sha256(team_secret, body))`；补齐合并失败非 200 返回、非 roster 成员禁写新快照、配对码先落盘轮换再返回 200 |
| `src/lib.rs` | 新增（适配薄层） | 定义 `TeamRuntimeContext` / `CaseSource` / `HelperConfig`（不含 Tauri `AppHandle`） |
| `src/main.rs` | 新增（stdio/JSONL 入口） | 经 stdin JSONL 读取配置与命令（`team_secret` 仅经 stdin 注入，不进参数/环境变量/stdout 状态）；支持 `init`/`start`/`stop`/`sync`/`discover`/`join`/`status` |
| `Cargo.toml` | 新增（独立子包配置） | 保留 `mdns-sd = "0.13"`、`tokio`、`reqwest`、`hmac = "0.12"`、`sha2 = "0.10"`、`serde`、`serde_json`、`uuid`、`chrono`、`sqlx`；不含任何 Tauri/Electron 依赖 |

## 未带入内容与构建说明

- 未带入 Tauri (`tauri`, `tauri-build`, `tauri-plugin-*`) 与旧 case-ref 主库。
- `Cargo.lock` 随包保留以锁住依赖图。
- **构建状态**：当前施工环境未安装 `cargo`/`rustc`，本目录 Rust 辅助二进制尚未编译打包（`NOT_RUN`）；`plugins/dsh-engine/cases/team.js` 在二进制存在时通过 stdio/JSONL 托管该 helper，在无构建产物时以本地回环 HTTP 中继（`node:http` + `node:crypto` HMAC-SHA256）承载隔离三节点合成测试（`mdnsAvailable: false`、`binaryBuilt: false` 如实上报，不伪称 mDNS 已联通）。
