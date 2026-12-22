# legal-sidecar (Apache-2.0)

- 上游仓库：`legal-sidecar`（本地克隆 `20261206_克隆/legal-sidecar`）
- 许可证：**Apache-2.0**（全文见同目录 [LICENSE.txt](./LICENSE.txt)）
- 涉及源文件：
  - `src/legal-sidecar/knowledge_store.py`（建表段 :780-960、`add_compiled_source` :2375-3042、血统/撤销 :5050-5272）
  - `src/legal-sidecar/knowledge_compiler.py`（编译后继/幂等哈希语义线索）
  - `src/legal-sidecar/knowledge_cli.py`（:347-451、:743 血统与源管理 CLI 线索）
- 目标文件：`plugins/dsh-engine/knowledge/source-history.mjs`（P12-W20：A0198 / A0258 / U0251）
- 适配说明：保留不可变 `source_key` / `source_revision` / `previous_revision` / `content_hash` 幂等 / rename-move 不凭同名合并 / `softRemove` 必填 `reason` / `asset_ref(original|extract|judgement)` / `bytesVerified: false` 血统提示 / `pending_review` 与 `rejected` 审核隔离；改为 ESM + `node:sqlite`（兼容 `better-sqlite3`），接同 KS `knowledge.db` 与修订原件目录，不引入 Python/CLI 运行时依赖。
- 声明：本模块不得改标为 MIT。

## P13-W44（U0250 / U0254）

- 涉及源文件：
  - `src/legal-sidecar/knowledge_intelligence.py`（`likely_contradiction` :143-169、`detect_communities` :548-605、`_NEGATION` :51-54）
  - `src/legal-sidecar/projection/builder.py`（页面 `identity` / `input_refs` / `authority` 构形）
  - `src/legal-sidecar/projection/incremental.py`（`build_change_set` :486-526 四态 hash-level diff）
- 目标文件：`plugins/dsh-engine/knowledge/patrol.mjs`（追加）、`plugins/dsh-engine/knowledge/projections.mjs`（新增）
- 许可证：**Apache-2.0**（沿用本目录 `LICENSE.txt`，不得改标为 MIT）。
