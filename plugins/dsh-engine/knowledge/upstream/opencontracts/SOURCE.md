# OpenContracts (MIT)

- 上游仓库：`OpenContracts`（本地克隆 `20261206_克隆/OpenContracts`）
- 许可证：**MIT**（全文见同目录 [LICENSE.txt](./LICENSE.txt)）
- 涉及源文件：
  - `opencontractserver/corpuses/models.py`（Corpus 实体与分类 :80 / :140）
  - `opencontractserver/annotations/models.py`（`CorpusReference` :1959-2116）
  - `opencontractserver/documents/models.py`（`IngestionSource` :737-800、`DocumentPath` :820-1022）
  - `opencontractserver/documents/services/ingestion_admin.py`（`IngestionAdminService` :39-161）
  - `opencontractserver/tasks/fork_tasks.py`（`fork_corpus` :47-424）
  - `opencontractserver/llms/tools/core_tools/caml_article.py`（`_parse_directive_args` :80、`aread_corpus_caml_article` :296、`apropose_caml_citation_match` :328、`_apply_caml_article_edit` :438）
- 目标文件（P12-W20：A0448 / A0512 / A0513 / A0514 / A1254 / A1256）：
  - `plugins/dsh-engine/knowledge/corpus-article.mjs`
  - `plugins/dsh-engine/knowledge/ks/dist/server.mjs`（附属表 `wiki_category`/`wiki_category_link`/`wiki_membership`/`wiki_relation`/`wiki_fork` 与 CRUD/事务 fork）
  - `plugins/dsh-engine/knowledge/materials.mjs`（`ingestion_source`、`ingestion_job` 表与分页/重试读面）
  - `plugins/dsh-engine/knowledge/client-api.mjs`、`client/knowledge-client-source.js`、`workspace/client/workspace-client.js`
- 适配说明：不新建 Corpus 主库、不引入 Django/Celery/Redis/Guardian；库实体扩展现 KS `knowledge_wiki`，挂载转 `wiki_membership`，fork 转事务级 `forkWiki`（失败整体回滚）；CAML 文章转纯 ESM 流程模块，禁用 `{{@agent}}` 执行，代码围栏/表格内指令跳过。
