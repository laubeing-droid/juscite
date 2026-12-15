# upstream/contextgem/ — 来源登记（P01-W10）

| 文件 | 来源 | 原路径 | 改动 |
|---|---|---|---|
| `docling.py` | contextgem 1.7.0（Apache-2.0），20261206_克隆 | `contextgem/internal/converters/docling.py`（1683 行） | 仅换 5 个 ContextGem 内部 import（`_Image`/`_Paragraph`/`logger`/`_publicize`/`_is_text_content_empty`）为本文件内 stdlib dataclass（`Sentence`/`Paragraph`/`Image`，`Paragraph._make_sentence` 保留源页码/上下文继承与 custom_data 深拷贝）、`logging.getLogger("juscite.docs.docling")`、`_publicize` 构造替身、源同语义判空函数；类名 `_Paragraph`→`Paragraph`、`_Image`→`Image` 全文对应改名。不搬 Document/LLM/Pydantic 对象图框架。其余正文逐行未动。 |
| `extraction-prompts.js` | contextgem 1.7.0（Apache-2.0），20261206_克隆 | `contextgem/internal/typings/validators.py` 的 `_validate_output_language` / `_is_output_language_tag` / `_output_language_hint`（原 55–183 行） | P02-W51 A0844 复制后适配：保 `adapt`、ISO 639 特殊代码（mis/mul/und/zxx）、私用语言（qaa–qtz）、私用/特殊文字（Zxxx/Zzzz、Qaaa–Qabx）、地区（AA/ZZ、QM–QZ、XA–XZ）及扩展/私用 singleton 拒绝；BCP 47 规范化改用 Node 原生 `Intl.getCanonicalLocales`/`Intl.Locale`/`Intl.DisplayNames`；源 langcodes 自然语言名称→标签全库建议未移植（`NATURAL_LANGUAGE_NAME_LOOKUP_SUPPORTED=false`），只对 2 字母地区码用 Intl 给提示并明说未移植；导出 `adaptOutputLanguage`/`normalizeOutputLanguage`/`languageInstruction`/`buildLanguagePrompt`，语言指令只影响提示词文字，自定义 system 原样保留不改写；指令明示 IDs/原文/证据定位不译、混合语句保原始 value。 |
| `LICENSE.txt` | contextgem 仓库根 LICENSE 全文原样复制（Apache-2.0；原 converters 目录无 LICENSE/NOTICE）。 |
| `requirements-docling.txt` | 本仓新写（依赖清单取自源 uv.lock 1177–1194 行 `docling-core==2.108.0` 及其传递依赖；仅 docling-import 可选入口使用）。 |

许可义务：本目录复制件与由其改成的文件按 Apache-2.0 保持，不标 MIT；登记同步
`plugins/dsh-engine/PROVENANCE.md`（docs 包 P01-W10 节）与
`packaging/THIRD-PARTY-NOTICES.md` 生成面（`gen-notices.mjs` 不手改）。

调用链：`review-worker.py` operation `docling-import` / `sat-segment` 按文件路径
lazy import 本模块（`spec_from_file_location("juscite_docling", …)`，避开 pip `docling`
包撞名）；未装 `docling-core`（≥2.106.0，模块内 `_check_docling_core`）时仅此入口
具名不可用，其余文书/OCR 路径不受影响。iCalendar 内容不在本转换器（归 schedule-links）。
