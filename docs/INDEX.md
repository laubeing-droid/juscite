# docs/ 导航与分层约定（2026-11-20 整顿版）

**docs/ 定位（业主钦定）：项目文档=工程约定、工作流程**——可随仓推送的公开工程面。
内部账本（商业/开发机密）一律入 `docs/internal/`（gitignored，永不推远端）；
完结历史文档入 `docs/archive-0.2.0/`（随仓，已完结时代的归档）。

## 现行工程文档（docs/ 顶层，公开定位）

| 文件 | 用途 | 机检守护 |
|---|---|---|
| spec-shim-runtime.md | SPEC 正本：壳契约（四本账之一） | probe-b9-consistency 实读 |
| feature-checklist.md | 62 行功能清单（统计口径待刷新，见 #5 A6） | probe-b9 实读 |
| defect-probe-map.md | 缺陷↔探针映射 | probe-b9 实读 |
| contract-alignment-table.md | 契约对表正本（262 行） | probe-d1/b2-p1/r1b 引用 |
| design.md | 设计体系正本（stitch 格式 DESIGN.md）+ §7 五族 slot（DSH 兼容） | — |
| module-contract-20261117.md | ModuleHost 契约（Cordis 对齐四件套） | — |
| dependency-audit-0.3.0.md | 依赖审计（15 advisories 清账正本） | probe-b10 实读存在性 |
| license-audit-0.3.0.md | 许可审计 | probe-b10 实读存在性 |
| security-audit-0.3.0.md | 安全审计 | — |
| construction-playbook.md | 施工手册 | brand-scan/repack 引用 |
| shell-reverse-log-20261117.md | 壳逆向日志（U-04/05 开放问题在案） | channels.ts 注释引用 |

## 子目录

- `audit/`——审计底册（named-caliber 1/2）
- `bug-hunt/`——B0 深挖专项档案（00-ledger + 勘误/清白节）
- `archaeology/`——考古档案
- `archive-0.2.0/`——0.2.0 时代完结文档（bug-hunt 报告/fix-queue/验收三件/NEXT-SESSION×2/port-analysis）
- `ui-assets-dsh/`——juscite-dsh 冻结仓 UI 资产包入册档案（批7-11 issue #29：DESIGN.md+UI-STANDARD+机检器 check-ui-standard+6 视觉稿；**DSH 兼容参照非设计权威**，主仓令牌正本仍是 `design.md`）
- `internal/`——**本地面，gitignored，禁推远端**：ROADMAP/VERIFICATION/HANDOFF/improvement-log/acceptance-issues/delivery-ledger/port-plan/ISSUES-LEDGER-20261119.md（11 票总账快照）

## 引用约定

- 新文档引用 internal 面（四本账等）一律写 `docs/internal/<file>`；历史注释里的旧路径 `docs/improvement-log.md` 等已批量改链（2026-11-20，35 文件）
- **将来转 public 前置**：git 历史清洗（filter-repo 清 internal 面历史）——主仓现 PRIVATE 无泄漏，此条挂账防忘
- **转 public 清洗清单（批1-03 挂账 2026-11-20）**：`docs/archaeology/attachments/opencode-agents/` 10 件 agent 提示词为 channel 衍生物、权利 UNKNOWN——对外分发前须随 channel 授权一并评估（研究底稿 `docs/internal/research/2026-11-19-DSH-compat-and-absorb/absorb-opencode-line.md` §5）
