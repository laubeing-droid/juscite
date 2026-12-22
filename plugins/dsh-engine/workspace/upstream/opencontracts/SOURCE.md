# upstream/opencontracts — 远程解析器族与页切片（A1320）来源登记

| 来源仓库 | 许可 | 取材方式 | 落点 |
|---|---|---|---|
| OpenContracts（20261206_克隆） | MIT | 取复制原件 | `LICENSE.txt`（仓根 LICENSE 全文）、`pdf_splitting.py`（1–212 行逐字节原样，diff 实测 IDENTICAL） |
| OpenContracts（20261206_克隆） | MIT | 复制后适配（逐函数对译） | `parsers/docling_parser_rest.mjs`、`parsers/warp_ingest_parser.mjs`、`parsers/llamaparse_parser.mjs`、`parsers/docxodus_parser.mjs`、`parsers/text_chunkers.mjs` |
| llama-parse 0.5.16（PyPI wheel，MIT） | MIT | 只对译 REST 协议 | `parsers/llamaparse_parser.mjs`（upload→poll→result 形状） |
| docxodus-14.3.0 | 无许可文件 | **未复制任何文件**（REST 客户端实现在 OpenContracts docxodus_parser.py；见下） | — |

## 明细与类型擦除范围

- `pdf_splitting.py`：`opencontractserver/utils/pdf_splitting.py` 1–212 行逐字节原样
  （施工单点名纯算法段；本包实测 `diff` IDENTICAL）。依赖 pypdf，仅被调用方（未来
  PDF 分块编排）按需使用，本插件运行时不 import。
- `LICENSE.txt`：OpenContracts 仓根 LICENSE（MIT，Copyright (c) 2026 John Scrudato IV）
  全文复制（义务 1）。
- `parsers/docling_parser_rest.mjs`：对译 `docling_parser_rest.py` 的 HTTP/错误分类
  （Timeout/ConnectionError/RequestException + is_transient_http_status + 5xx 永久失败
  签名）与 `_normalize_response`。类型擦除不搬：Celery chord 编排、Cloud Run IAM
  （google.auth）、PDF 图像抽取（pdf_token_extraction）。
- `parsers/warp_ingest_parser.mjs`：对译 `warp_ingest_parser.py` 的 multipart/X-API-Key/
  互斥 OCR 开关/`_safe_pdf_filename`/`_extract_export` 与错误分类。max_file_size_mb
  默认改 20MiB（施工单 A1320：沿用现产品上限；原源 200MB）。类型擦除不搬：
  Django storage、Cloud Run IAM。
- `parsers/llamaparse_parser.mjs`：对译 `llamaparse_parser.py` 的 ELEMENT_TYPE_MAPPING、
  `_convert_json_to_opencontracts`、`_convert_text_to_opencontracts`、
  `_create_pawls_tokens_from_bbox`、`_create_annotation`；HTTP/轮询按 llama-parse
  0.5.16 SDK 源码（PyPI wheel llama_parse-0.5.16，MIT）原形状对译：
  POST `{base}/api/parsing/upload`（Bearer）→ 轮询 `GET /api/parsing/job/{id}`
  （check_interval=1s，max_timeout=2000s，PENDING/SUCCESS/ERROR/CANCELED）→
  `GET /api/parsing/job/{id}/result/{type}`。类型擦除不搬：PDF 侧 token/图像抽取
  （pdfplumber + shapely STRtree）——annotation 恒走「无 token 数据不造坐标」分支
  （tokensJsons 为空数组），与源注释语义一致。
- `parsers/docxodus_parser.mjs`：对译 OpenContracts `docxodus_parser.py`（REST POST
  `{filename, docx_base64}`、`_normalize_response` camel/snake、parent span text 用
  content 精确覆盖、LABEL_TYPES 有效集合内置于代码）。**docxodus-14.3.0 无文件被
  复制**：其 npm 包本体（WASM 引擎）不是 REST 客户端；施工单表格将 docxodus-14.3.0
  列为复制原件来源，实际该 REST 转换实现只在 OpenContracts 仓，故本包不引入无许可
  文件（如实更正记账）。
- `parsers/text_chunkers.mjs`：对译 `text_chunkers.py` 的 ParagraphChunker /
  SlidingWindowChunker / `_split_long_span` / registry；SentenceChunker 的 spaCy 后端
  换 Intl.Segmenter（语义差异见该文件头）；偏移口径=JS UTF-16 码元（显式映射声明与
  `codepointIndexToUtf16` 见该文件头）。常量默认值（window 1000 / overlap 200 /
  scan 512）与源 constants 一致。
- `parsers/shared.mjs`：`is_transient_http_status` + `TRANSIENT_HTTP_CLIENT_ERROR_STATUSES
  {408,429}` + `DocumentParsingError`（is_transient 字段）对译。

## 出站授权

本目录不自建 HTTP 客户端：所有 fetch 由 `../../extract.mjs` 注入
（ctx.connection.assertOutbound + redirect:'error'，与 registerVideo 同款）；
密钥只存 ctx.keychain 引用，不落盘。

## 许可声明

本目录对译件按 MIT 来源（OpenContracts）复制，其来源许可在 LICENSE.txt 保留；
不把本目录文件标成产品级 MIT 之外的许可表述（义务 3）；
`packaging/THIRD-PARTY-NOTICES.md` 由 gen-notices.mjs 生成，不手改。

## P12-W17 增补（A0912 / MIT）

- `config/graphql/search_queries.py`（`AgentConfigurationService.search_mentionable_agents@589`、`Left("content", 400)@707`、`label_match` 优先排序与范围过滤）→ `plugins/dsh-engine/workspace/mentions.js` 与 `mentions-client.js`（MIT 许可全文复用同目录 `LICENSE.txt`）。数据面全部改接本机各 owner 公开只读接口，不搬 Strawberry/Guardian/Postgres。
