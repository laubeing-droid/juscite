# upstream/doc-worker 来源登记（P12-W19 落位件）

- **来源仓库**：juscite-doc-worker-261205-v1.3.7（本地快照 `1-关注/doc-worker/juscite-doc-worker-261205-v1.3.7`）
- **来源路径**：`source/out-tests/main/knowledge/scanning/`（九件）与 `source/out-tests/main/indexing/`（十一件，其中 `documentReconciliation.js` 随扫描族落位条目一起取）
- **许可**：来源仓库**无许可文件**（根目录无 LICENSE/NOTICE）＝未授予复制权。本仓使用系自有授权（业主 2026-12-08 取材决议）；对外发布前由业主另行掌握授权链。**不得标成 MIT 或其他宽许可。**
- **拷贝口径**：整文件逐字节复制（2026-12-10，P12-W19）；仅核对 ESM 相对导入——原件全部相对导入已带 `.js` 扩展名，零改动。不改算法、不改接线逻辑；与产品边界（DB/配置/worker/模型）的接线归 P05 材料派生索引包，本目录在接线前为隔离落位区。

## 落位清单

| 本目录文件 | 原文件 |
|---|---|
| `main/knowledge/scanning/fileWatcher.js` | `out-tests/main/knowledge/scanning/fileWatcher.js` |
| `main/knowledge/scanning/fileWatcherState.shared.js` | `out-tests/main/knowledge/scanning/fileWatcherState.shared.js` |
| `main/knowledge/scanning/startupScanner.js` | `out-tests/main/knowledge/scanning/startupScanner.js` |
| `main/knowledge/scanning/scanExclusion.shared.js` | `out-tests/main/knowledge/scanning/scanExclusion.shared.js` |
| `main/knowledge/scanning/scanTypes.js` | `out-tests/main/knowledge/scanning/scanTypes.js` |
| `main/knowledge/scanning/hashPool.js` | `out-tests/main/knowledge/scanning/hashPool.js` |
| `main/knowledge/scanning/admissionRevive.shared.js` | `out-tests/main/knowledge/scanning/admissionRevive.shared.js` |
| `main/knowledge/scanning/videoEnrollment.shared.js` | `out-tests/main/knowledge/scanning/videoEnrollment.shared.js` |
| `main/knowledge/scanning/index.js` | `out-tests/main/knowledge/scanning/index.js` |
| `main/indexing/documentReconciliation.js` | `out-tests/main/indexing/documentReconciliation.js` |
| `main/indexing/jobScheduler.js` | `out-tests/main/indexing/jobScheduler.js` |
| `main/indexing/jobScheduler.shared.js` | `out-tests/main/indexing/jobScheduler.shared.js` |
| `main/indexing/jobRecovery.js` | `out-tests/main/indexing/jobRecovery.js` |
| `main/indexing/jobRecovery.shared.js` | `out-tests/main/indexing/jobRecovery.shared.js` |
| `main/indexing/indexingPausedState.js` | `out-tests/main/indexing/indexingPausedState.js` |
| `main/indexing/chunkVersioning.shared.js` | `out-tests/main/indexing/chunkVersioning.shared.js` |
| `main/indexing/embeddingBatch.shared.js` | `out-tests/main/indexing/embeddingBatch.shared.js` |
| `main/indexing/taskProgress.shared.js` | `out-tests/main/indexing/taskProgress.shared.js` |
| `main/indexing/chunkVectorCleanup.js` | `out-tests/main/indexing/chunkVectorCleanup.js` |
| `main/indexing/indexingCompletionNotifier.js` | `out-tests/main/indexing/indexingCompletionNotifier.js` |

- 来源仓库无 LICENSE 文件可复制，故本目录不设 LICENSE.txt（义务条款见上）。
- 这些文件引用的跨目录模块（`../services/*`、`../ai/*`、`../vectorStore/*`、`../db/schema/*`、`../../shared/*`、`../knowledge-engine/*`、`./sparseEmbedding*.js`、`./documentReconciliation.shared.js`、`./jobExecutor/*` 等）未随本包落位；在 P05 材料派生索引包接线前，直接 import 本目录多数文件会因缺依赖失败——隔离探针以合成依赖注入验证（见 `probes/absorb-P12.suite.mjs` P12-W19 段）。

## P05-W10 材料检索

P05-W10 从同版本 `source/out-tests/main/knowledge/retrieval/` 取 RRF、降级状态、元数据过滤与三通路同名件，复用 `knowledge/chunking/` 条文分块件和 `knowledge-engine/parsing/documentMetadata.shared.js`。检索边界改为宿主现 SQLite/LanceDB、本地 BGE 和显式 callback。完整文件映射见 `plugins/dsh-engine/PROVENANCE.md` 的 P05-W10。仅限已登记业主授权的本地候选，根包 MIT 不涵盖该来源，未核验对外分发。
