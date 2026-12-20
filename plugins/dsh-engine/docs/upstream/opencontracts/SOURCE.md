# upstream/opencontracts/ — 来源登记（P01-W13）

来源仓库：OpenContracts（MIT，`20261206_克隆` 检出：`竞品情报工作区/产品/juscite线/2-观察/OpenContracts/20261206_克隆/OpenContracts/`）。
本目录登记 docs 插件内两份复制改编件的来源；原件本体不在本目录（改编件落
`plugins/dsh-engine/docs/annotations.js` 与 `annotations-worker.py`，文件头已注来源）。

| 改编件 | 来源 | 原路径 | 改动 |
|---|---|---|---|
| `docs/annotations.js` | OpenContracts（MIT），annotations/models.py 930 行 `class Annotation`、676 行 `StructuralAnnotationSet`、llms/tools/image_tools.py、llms/tools/core_tools/page_images.py | 同左 | 页/bbox/annotation_type 分层与「不可变解析版本共享」设计参照；不搬 content_hash/UUID 假 hash、is_public 共享即公开、duplicate 全克隆与 Django/PG 层；授权核验改走 docs.getDocument（撤权 403 不出字节）；跨事项只读投影按 attachment+revision+parser_version 引用。 |
| `docs/annotations-worker.py` | OpenContracts（MIT），opencontractserver/utils/pdf_token_extraction.py | `_render_pdf_page`/`_crop_region_from_rendered_page`/`crop_image_from_pdf`（871–1118 行） | 只取页-region pt→px 缩放与边界钳制规则；渲染由 pdf2image/poppler 换随包 pypdfium2+PIL（页 /Rotate、CropBox 由 pypdfium2 视图尺寸覆盖）；剥去 Django/PAWLS/storage 层与原 catch-all 吞错，改具名 `region_out_of_range`/`render_failed`；只渲染请求页。 |
| `LICENSE.txt` | OpenContracts 仓库根 LICENSE 全文原样复制（MIT；本包复制源为单文件，原目录无随文件 LICENSE/NOTICE）。 |

许可义务：本目录复制件与由其改成的文件按 MIT 保持来源归属（文件头声明）；
`annotations.js`/`annotations-worker.py` 的来源声明同步
`plugins/dsh-engine/PROVENANCE.md`（docs 包 P01-W13 节）。

关联登记（同包成员义务，未复制原文只取规则/字段参照）：
- A0371 来源线索 OpenContracts `config/urls.py:68`（AnnotationImagesView 路由）——
  原卡 Q4 仅来源线索；本包未复制该路由原文，授权入口形态参照 image_tools.py
  `*_with_permission` 系列。
- A0390 来源线索 OpenContracts `annotations/models.py:676`（StructuralAnnotationSet）——
  结构分层字段/解析器版本参照，存储落 docs 同库 `doc_annotations` 表（新写）。

## P13-W151 文书动作与分析标注

OpenContracts，检出 86e7653463ea06edb1732d38c07da24e1dbd30e6，MIT，Copyright (c) 2026 John Scrudato IV。本目录 LICENSE.txt 与该检出根 LICENSE 字节相同，未见独立 NOTICE 或 AUTHORS。路径均相对于 opencontractserver/。

- utils/analyzer.py 的 install_labels_for_analyzer、run_analysis、import_annotations_from_analysis（47、189、312 行）转写到 analyzer-results.mjs、../../actions.js 和 ../../annotations.js。合并文档标签与文本标签映射，保留外部标签 ID 和本地 ID，按冻结选件与当前版本校验返回行，逐行错误及入库回执取代 ORM 成功布尔值。页码采用交换正文分页符切分、1 起始，不推测 Word 实际分页。
- corpuses/models.py CorpusAction、CorpusActionTemplate、CorpusActionExecution，corpuses/services/corpus_actions.py batch_run_action 与 install_template，tasks/corpus_tasks.py 的 process_corpus_action、process_thread_corpus_action、process_message_corpus_action 和 agents/models.py AgentActionResult 转写到 ../../actions.js。以本地批次、版本、绑定业务会话与工具回执替代 Django/Celery；不引入其后台服务、远端容器或公网回调。


## P06-W06 抽取工程（Fieldset/Column/Datacell 与分块重组装）

OpenContracts（MIT，20261206_克隆；仓根 LICENSE 全文已在同目录 LICENSE.txt，原目录无独立 NOTICE/AUTHORS）。路径相对于 opencontractserver/ 或 config/。

- `pipeline/base/chunk_reassembler.py` 1–352 与 `annotations/compact_json.py` 71–500（encode/decode_token_ranges（上限 10_000/50_000 见 constants/annotations.py:156-158）、is_compact_format、is_span_format、compact/expand_annotation_json、iter_page_annotations、offset_annotation_json、has_any_tokens、annotation/relationship 签名、ChunkReassembler.add_chunk/finalize/_dedupe_pages/_dedupe_annotations/_relink_and_dedupe_relationships/_report_residual_orphans）机械转写为 `chunk-reassembler.mjs`（纯 JS ESM）。适配：addChunk 入口先做结构副本；签名按精确 bbox/token/label/文本，不 round2 合并近框；残余孤儿改返回 unresolved 列表与 status=partial（不抛错、不宣称完整）；坏 page key/PAWLs page index 抛具名 invalid_page_key/invalid_page_index（不默认 0 吞掉）；重复 chunk index/跨 revision 具名拒；finalize 二次调用抛 finalize_called_twice；TXT/MD 分片 mode='text' 要求 pageOffset=0 且使用 doc-worker 绝对 source range，不拿 PDF 页 offset 冒文本坐标。
- `extracts/models.py` 36–171/345–601（Fieldset/Column/Datacell 字段、manual data types 与 validation_config 规则）、`tasks/data_extract_tasks.py` 43–58/118–252（_column_spec、_start_cell、_save_record 归属/来源过滤）、`tasks/extract_orchestrator_tasks.py` 123–223（run_extract doc×column）、`config/graphql/extract_mutations.py` 108–190/443–460/929–1042/1429–1550/1955–2022（三轴迭代克隆、approve/reject/edit 互斥、SetMetadataValue upsert）转写为 `../../extracts.js` 与 `../../extracts-manual.mjs`（纯校验函数，服务端/客户端共用）。适配：Django/GraphQL/Celery/多租户权限表不搬，落 docs 同库 node:sqlite（doc_extract_fieldsets/columns/runs/cells）；模型列薄取现仓 cases/contract-reviews.js execute 的 Pi thread/turn+轮询（businessRequest 纯运输段）并把固定 issues 契约换成列 schema；failed cell 计 partial（不复刻原 chord 最终 COMPLETED 缺陷）；复核 expectedRevision CAS + actor/时间/旧值历史 + docs governance 授权（撤权 403）；人工列模型零调用；LLM 日志只存 thread/turn 引用不另存会话全文。改过的原文件不加文件头声明；来源登记同步 PROVENANCE.md「P06-W06」节。
