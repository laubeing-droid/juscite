# SOURCE — case-ref `case_bundle`（P12-W10 / A0496）

- 来源仓库：`case-board`（`<local>/1.法律工作区/竞品情报工作区/产品/juscite线/2-观察/case-ref/20261206_克隆/case-board`）
- 原文件路径：`src-tauri/src/case_bundle/mod.rs`、`LICENSE`
- 许可证：**PolyForm Noncommercial License 1.0.0**（原文见本目录 `LICENSE.txt`；版权与 Required Notice 须原样保留，**不得重新标注为 MIT**；商业用途须另获版权人书面授权）
- 本目录文件：
  - `mod.rs`：原件逐字节副本
  - `LICENSE.txt`：来源仓库根 `LICENSE` 逐字节副本
- 适配实现：`plugins/dsh-engine/cases/case-bundle.js`（由 `mod.rs` 算法转写为 Node.js ESM，接入 `EvidenceStore` / `registry.cases` / `case_materials`；补齐全半角案号归一多候选预览、逐文件实际读字节算 SHA-256 去重、ZIP 外边界校验与单事务回滚清理暂存文件）。
