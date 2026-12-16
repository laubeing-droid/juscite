# case-ref 来源登记（P13-W38 A0441 DeepSeek 余额快照）

来源：case-ref 20261206 克隆 `case-board`（PolyForm Noncommercial License 1.0.0；
Required Notice: Copyright © 2026 江苏case-ref(无锡)律师事务所 · case-ref https://lawtools.top）。
本目录是原件的只读留存，产品运行不直接执行 Rust/SQLite；`LICENSE.txt` 为仓库根 `LICENSE`
全文原样复制，`NOTICE` 为仓库根 `NOTICE` 原样复制，未改动。

| 文件 | 原路径 | 说明 |
|---|---|---|
| `mod.rs` | `src-tauri/src/deepseek/mod.rs` | 逐字节复制（8198 字节）。`fetch_balance_and_persist` / `cached_balance` 的余额查询与快照算法来源；Tauri 命令 `get_deepseek_balance` 在 `src-tauri/src/lib.rs`（仅登记来源，未复制整文件）。 |
| `migrations/0007_deepseek_balance.sql` | `src-tauri/migrations/0007_deepseek_balance.sql` | 逐字节复制；原 SQLite 余额快照表结构来源。 |
| `migrations/0009_deepseek_day_start_balance.sql` | `src-tauri/migrations/0009_deepseek_day_start_balance.sql` | 逐字节复制；原日初余额（baseline）字段来源。 |
| `LICENSE.txt` | `LICENSE` | 全文原样复制（PolyForm Noncommercial 1.0.0 + Required Notice）。 |
| `NOTICE` | `NOTICE` | 原样复制。 |

本仓适配：`shell-source/src/main/ipc.ts` 的 `readBalanceSnapshot` 把上述业务算法薄转为
现 S settings IPC（`balance:get` 读缓存快照 / `balance:refresh` 显式刷新）。原 SQLite
表改为 `userData/balance-snapshot.json`，按 `sha256(baseUrl + apiKey).slice(0, 16)`
分键（隔离不同端点和密钥，Key 原文不落盘、不回 renderer、不写日志）；仅官方
`https://api.deepseek.com` 端点发 `GET /user/balance`（15 秒超时、重定向视为错误）；
十进制串严格解析，缺字段/未知字段/畸形值具名 `balance_parse_failed` 不补 0；当天首查为
baseline、同日只更新 current，界面标注「本日首次查询以来余额变化」不冒称消耗。
来源同时登记于 `plugins/dsh-engine/PROVENANCE.md` 的 P13-W38 节。
