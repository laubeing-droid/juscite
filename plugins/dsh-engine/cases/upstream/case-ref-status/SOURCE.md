# P12-W12 case-ref 11 档工作流状态与律师洞察来源

- 来源仓库：`case-board`（`20261206_克隆/case-board`）
- 识别许可：**PolyForm-Noncommercial-1.0.0**（原仓库根 `LICENSE` 逐字复制为本目录 `LICENSE.txt`，**不得改标为 MIT**）
- 参考/转写文件：
  - `src/modules/litigation/lib/inferStatus.ts`（`STATUS_DEFS` 11 档、`inferCaseStatus`、`resolveCaseStatus`、`compareCasesByStatusThenTime`）
  - `src-tauri/src/db/lawyer_insights.rs`（`bucketize`、30%/50% 集中度候选阈值、`build_markdown`）
- 落点：`plugins/dsh-engine/cases/case-status.js`、`plugins/dsh-engine/cases/workbench.js`
