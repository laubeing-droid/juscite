# SOURCE — upstream/case-ref-device-sync（P14-W53 / A0495）

- 来源仓库：`case-ref`（`20261206_克隆/case-board`）
- 原路径：`src-tauri/src/device_sync/{mod.rs,net.rs,source.rs,store.rs,workspace.rs}` + 仓库根 `LICENSE`
- 许可证：**PolyForm-Noncommercial-1.0.0**（已原样复制为本目录 `LICENSE`；不得标为 MIT 或其他宽许可；只许非商业使用，用于经营性产品须另获授权）。
- 复制说明：五个 `.rs` 文件均为逐字节原件保留（未删改 Tauri 引用）。
- 运行时实现说明（按 2026-12-14 主审改口）：本目录 `worker.mjs` 为独立编写的 Node 26 隐藏子进程实现（零外部 npm 依赖，使用 RFC draft-irtf-cfrg-xchacha 标准 HChaCha20 + Node 26 内置 `chacha20-poly1305` 完成真实 XChaCha20-Poly1305 AEAD）， speaking 同构 JSON-lines 协议，保留全部四处主力/副约束、2 MiB 分块续传与 `.part` 截断恢复、冲突 packet、墓碑遇编辑保编辑、DTO 路径/密钥剔除及一次口令轮换。
- 未验证/未打包项：Rust 原件 `cargo test` 与 windows exe 打包（环境无 Rust 编译链）、真实跨机 mDNS/防火墙与跨平台编译均为 `NOT_RUN`。
