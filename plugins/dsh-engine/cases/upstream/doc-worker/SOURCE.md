# SOURCE — upstream/doc-worker（P07-W01 笔记域复制原件）

- 来源仓库：juscite-doc-worker-261205-v1.3.7（产品目录
  `竞品情报工作区/产品/juscite线/1-关注/doc-worker/`）
- 来源许可：无许可文件（未授予复制权）——照搬须自有授权或另获授权；
  业主 2026-12-08 已定取材方式照搬，对外发布前由业主掌握。
- 复制日期：2026-12-10（施工包 P07-W01）；来源路径前缀 `source/out-tests/`。

## 原样复制（12 件）

| 本目录文件 | 来源文件 | 改动 |
|---|---|---|
| main/services/noteLinks.shared.js | main/services/noteLinks.shared.js | 无 |
| main/services/noteSearch.shared.js | main/services/noteSearch.shared.js | 无 |
| main/services/noteApiError.shared.js | main/services/noteApiError.shared.js | 无 |
| main/services/noteExport.shared.js | main/services/noteExport.shared.js | 无 |
| main/services/noteKbImport.shared.js | main/services/noteKbImport.shared.js | 1 处：knowledgeImport.shared.js 的断链 import 按原字面值内联（头注注明） |
| shared/noteProjection.shared.js | shared/noteProjection.shared.js | 无 |
| shared/noteHtmlProjection.shared.js | shared/noteHtmlProjection.shared.js | 无 |
| main/knowledge/retrieval/textSearch.shared.js | main/knowledge/retrieval/textSearch.shared.js | 无 |
| main/db/schema/notebooks.js | main/db/schema/notebooks.js | 无（Drizzle 定义，DDL 依据，运行时不 import） |
| main/db/schema/notes.js | main/db/schema/notes.js | 无（同上） |
| main/db/schema/noteLinksV2.js | main/db/schema/noteLinksV2.js | 无（同上） |
| main/db/schema/noteKbImports.js | main/db/schema/noteKbImports.js | 无（同上） |

## 换仓口复制（3 件；规则/函数结构/GP 文案保留，头注注明来源与改动）

| 本目录文件 | 来源文件 | 仓口改动 |
|---|---|---|
| main/services/noteSpaceService.js | main/services/noteSpaceService.js | Drizzle query/transaction → 注入 node:sqlite（createNoteSpaceService(deps)）；baseUpdatedAt 乐观锁 → content_revision CAS；时间列毫秒 |
| main/services/noteKbImportService.js | main/services/noteKbImportService.js | Drizzle → 注入 node:sqlite；台账列按施工单 DDL |
| main/services/noteKbCopyOrchestration.js | main/services/noteKbCopyOrchestration.js | doc-worker 生产服务默认实现移除，纯 deps 注入；知识库目标走现 knowledge 插件公开接口 |

## 运行时接线（不在本目录）

`cases/notes.js`（DDL/迁移/路由/工具）、`cases/client/notes/doc-worker-entry.js`
（前端移植）——登记见 plugins/dsh-engine/PROVENANCE.md「cases 包 P07-W01」节。
