# upstream/contextgem/ — 来源登记（P01-W10）

| 文件 | 来源 | 原路径 | 改动 |
|---|---|---|---|
| `docling.py` | contextgem 1.7.0（Apache-2.0），20261206_克隆 | `contextgem/internal/converters/docling.py`（1683 行） | 仅换 5 个 ContextGem 内部 import（`_Image`/`_Paragraph`/`logger`/`_publicize`/`_is_text_content_empty`）为本文件内 stdlib dataclass（`Sentence`/`Paragraph`/`Image`，`Paragraph._make_sentence` 保留源页码/上下文继承与 custom_data 深拷贝）、`logging.getLogger("juscite.docs.docling")`、`_publicize` 构造替身、源同语义判空函数；类名 `_Paragraph`→`Paragraph`、`_Image`→`Image` 全文对应改名。不搬 Document/LLM/Pydantic 对象图框架。其余正文逐行未动。 |
| `extraction-prompts.js` | contextgem 1.7.0（Apache-2.0），20261206_克隆 | `contextgem/internal/typings/validators.py` 的 `_validate_output_language` / `_is_output_language_tag` / `_output_language_hint`（原 55–183 行） | P02-W51 A0844 复制后适配：保 `adapt`、ISO 639 特殊代码（mis/mul/und/zxx）、私用语言（qaa–qtz）、私用/特殊文字（Zxxx/Zzzz、Qaaa–Qabx）、地区（AA/ZZ、QM–QZ、XA–XZ）及扩展/私用 singleton 拒绝；BCP 47 规范化改用 Node 原生 `Intl.getCanonicalLocales`/`Intl.Locale`/`Intl.DisplayNames`；源 langcodes 自然语言名称→标签全库建议未移植（`NATURAL_LANGUAGE_NAME_LOOKUP_SUPPORTED=false`），只对 2 字母地区码用 Intl 给提示并明说未移植；导出 `adaptOutputLanguage`/`normalizeOutputLanguage`/`languageInstruction`/`buildLanguagePrompt`，语言指令只影响提示词文字，自定义 system 原样保留不改写；指令明示 IDs/原文/证据定位不译、混合语句保原始 value。 |
| `extraction.js` | contextgem 1.7.0（Apache-2.0），20261206_克隆 | `contextgem/internal/base/models.py`（140–254、443–575、642–816、889–1080、1150–1271、1819–2112、3225–3964、4519–4681）、`internal/base/llms.py`（1220–1277）、`internal/utils.py`（1651–1668） | P06-W01 A0836/A0839 复制适配：逐函数转 ESM 导出（extractAll/extractAspectsFromDocument/extractConceptsFromAspect/extractConceptsFromDocument/prepareMessageKwargs/groupInstancesByFields/planExtractionSteps/PartialExtraction）；类方法改普通函数 + deps 注入（模型调用/重试/持久步骤由 matrix.js 注入）；保留 aspects→已成功 aspect 概念→文档概念顺序与失败依赖跳过、原分组顺序、max_paragraphs/max_images 分片与局部 ID；不复制 LLM 客户端/重试中间件。 |
| `extraction-output.js` | contextgem 1.7.0（Apache-2.0），20261206_克隆 | `contextgem/internal/llm_output_structs/strict_structured_output.py`（全 260 行）、`internal/utils.py`（1107–1419）、`internal/llm_output_structs/aspect_structs.py`（22–116）、`internal/llm_output_structs/concept_structs.py`（1–141） | P06-W01 A0839/A0843 复制适配：strict schema 组合/$defs/identifier enum/根 items 包装与解包、thinking 剥除、JSON 解析（拒 NaN/Infinity/1e400/截断/超安全整数/根标量）、严格位置 ID 与无输入值错误描述、concept labels 值模型；Pydantic 边界改已装 `@earendil-works/pi-schema` 1.7.0 compile 校验（无 coerce）；新增 mapRefsToLocalIds 映射回本仓 sourceId/sourceRevision/段落/图片锚点。 |
| `extraction-prompts.js`（P06-W01 追加节） | contextgem 1.7.0（Apache-2.0），20261206_克隆 | `contextgem/internal/prompts/extract_aspect_items.j2`（308 行）、`extract_concept_items.j2`（496 行） | P06-W01 A0836/A0839：同一文件追加 aspectItemsPrompt/conceptItemsPrompt（renderAspectPrompt/renderConceptPrompt 同实现别名），Jinja 动态分支薄转 JS 条件拼接、占位改参数替换；私有推理分支不输出；P02-W51 output_language 规范化/语言指令部分原样保留。 |
| `LICENSE.txt` | contextgem 仓库根 LICENSE 全文原样复制（Apache-2.0；原 converters 目录无 LICENSE/NOTICE）。 |
| `requirements-docling.txt` | 本仓新写（依赖清单取自源 uv.lock 1177–1194 行 `docling-core==2.108.0` 及其传递依赖；仅 docling-import 可选入口使用）。 |

许可义务：本目录复制件与由其改成的文件（含 P06-W01 追加的 extraction.js/extraction-output.js/extraction-prompts.js 追加节）按 Apache-2.0 保持，不标 MIT；登记同步
`plugins/dsh-engine/PROVENANCE.md`（docs 包 P01-W10 节）与
`packaging/THIRD-PARTY-NOTICES.md` 生成面（`gen-notices.mjs` 不手改）。

调用链：`review-worker.py` operation `docling-import` / `sat-segment` 按文件路径
lazy import 本模块（`spec_from_file_location("juscite_docling", …)`，避开 pip `docling`
包撞名）；未装 `docling-core`（≥2.106.0，模块内 `_check_docling_core`）时仅此入口
具名不可用，其余文书/OCR 路径不受影响。iCalendar 内容不在本转换器（归 schedule-links）。
