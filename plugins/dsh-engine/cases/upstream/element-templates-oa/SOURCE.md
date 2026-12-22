# element-templatesHybridSystem OA 批量导入来源说明（P12-W52 / A0484）

- 来源仓库：`element-templatesHybridSystem`（`1-关注/element-templateselement-templatesHybridSystem/20261206_克隆/element-templatesHybridSystem`）
- 原路径：`backend/apps/oa_filing/services/{case_import_service.py,client_import_service.py}`
- 许可：**MIT**（仓库根 `LICENSE` 已逐字节复制为同目录 `LICENSE.txt`）。
- 适配说明：在 `plugins/dsh-engine/cases/oa.js` 转为 Node.js ESM 与 SQLite 逐案事务（`oa_import_sessions` / `oa_import_results`），保留前导零文本、候选人不去重静默合并、未知案型待核、顾问不造诉讼案、`integration_not_configured` 显式不可用与取消/仅重试失败项语义。
