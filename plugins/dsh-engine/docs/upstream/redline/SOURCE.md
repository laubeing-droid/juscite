# upstream/redline 来源登记（P03-W02）

本目录是被复制进 Juscite docs 插件的 redline 原码资产（结构修订纯闭包 + 无头
Docxodus 比较面）。许可与逐文件来源如下；改了什么（宿主适配）同时登记在
`plugins/dsh-engine/PROVENANCE.md` 的 P03-W02 节（主审集中令：成品代码零污染，
来源声明只落 md）。

## 来源与许可

| 来源仓库 | 版本/克隆 | 许可 | 本目录怎么用 |
|---|---|---|---|
| redline | `<local>/1.法律工作区\竞品情报工作区\产品\juscite线\1-关注\redline\20261206_克隆\redline\`（2026-12-06 克隆） | GPL-3.0（仓根 LICENSE 全文复制为本目录 `LICENSE.txt`） | 取复制原件（结构修订 8 模块闭包、loader、version-compare、redline-round-trip） |
| 结构修订纯闭包原件 | 方案目录 `补读源码\结构修订纯闭包原件\leaf\structural-leaf.mjs`（主审已备实件；由 redline 8 个结构模块 + 纯依赖经 build-leaf.mjs 构建，唯一非 Node 外部依赖 docxodus/core） | 来源仓库无许可文件（未授予复制权；redline 本体 GPL-3.0，闭包随本体义务） | 原样复制为 `structural-leaf.mjs`（不改任何函数体） |
| docxodus-14.3.0 | 方案目录 `补读源码\docxodus-14.3.0\docxodus-14.3.0.tgz`（精确 14.3.0，MIT） | MIT（包内 LICENSE 原样保留于 `client/vendor/docxodus/LICENSE`） | 只引用文件：docs/package.json 以 `file:upstream/redline/vendor/docxodus-14.3.0.tgz` 精确引用同一 tgz；客户端 worker 面按原 dist 布局取 worker-proxy.js/docxodus.worker.js/wasm/_framework（同字节同版本，不装第二版本） |
| docxodus-14.3.0（headless-smoke.json） | 方案目录 `补读源码\docxodus-14.3.0\headless-smoke.json` | 无许可文件（未授予复制权） | 只引用（不复制进成品） |

## 逐文件

| 本目录文件 | 原文件 | 改了什么 |
|---|---|---|
| `structural-leaf.mjs` | 补读源码\结构修订纯闭包原件\leaf\structural-leaf.mjs | 原样复制，零改动（node --check 通过） |
| `docxodus.js` | redline services/ingest/src/docxodus.ts | TS→JS；入口动态导入 `import("docxodus")` 改 `import("docxodus/core")`（经 docs/package.json 依赖的本地 node_modules file URL 解析）；原 stdout 过滤（去 Jiterpreter 通知）与错误原因保留；不挂 ribbon/editor/history UI，不写 Bun/HTTP 服务 |
| `version-compare.js` | redline redline/lib/version-compare.ts | TS→JS 类型擦除；算法/DTO 逐函数保原；`normalizeParagraphText` 取 drafting-amendment.ts:54-56 原完整纯函数内联（去掉其 Bun 文件读写依赖面）；不混新旧 JS/WASM；另导出 `compareDocuments`（compareVersions 同函数别名，供 comparison.js 按固定符号接线） |
| `redline-round-trip.js` | redline redline/lib/redline-round-trip.ts | TS→JS 类型擦除；真实文字/修订检查范围保留；图表/公式/嵌入/媒体未核不报 lossless |
| `LICENSE.txt` | redline 仓根 LICENSE | 原样复制（GPL-3.0 全文） |
| `vendor/docxodus-14.3.0.tgz` | 补读源码\docxodus-14.3.0\docxodus-14.3.0.tgz | 原字节复制（MIT 包，含完整同版本 WASM；安装源） |
| `safe-file-name.js`（P02-W01） | redline redline/lib/safe-file-name.ts | 原 23 行命名函数逐字复制；唯一适配=TS 参数类型注解擦除 |
| `template-batch.js`（P02-W01） | redline redline/lib/template-batch.ts | 整文件复制为 ESM：TS 类型擦除（BatchField/RowFill 注解、`instruction[1]!` 非空断言改合法写法）、import 补 .js 扩展名；两处按固定决定 DOCS-TEMPLATE-BATCH-01 data_rules 收窄：YES/NO 集补中文「是/包含/否/不含」、UNSAFE 由方括号+控制字符收窄为仅控制字符（合法「[支行]」值不拒）；其余函数体逐行保原 |
| `template-fill-leaf.mjs`（P02-W01） | 方案目录 补读源码\模板纯闭包原件\leaf\template-fill-leaf.mjs | 原字节复制，零改动（cmp 逐字节一致；导出原 fillTemplate/fillTemplateDocx，唯一外部依赖 docxodus/core） |
| `untrusted-text.js`（P03-W03） | redline redline/lib/untrusted-text.ts | TS→JS 类型擦除；中文/Markdown 字符字面保留语义不变，逐函数保原 |
| `docx-comments-read.js`（P03-W03） | redline redline/lib/docx-comments.ts | 只取 reader 半部（readDocxComments/acceptedParagraphs 与原 reader helpers，A0112 take）；writer/REF helper（preserveDocxComments/exportDocxComments/withoutCarriedComments/sameXml/liveReferenceControls）不引入；TS→JS |
| `docx-markup.js`（P03-W03） | redline redline/lib/docx-markup.ts | TS→JS；import 改本目录同族件；原 docx-attribution ourAuthors()（firm-preferences 读面）不搬——counterpartyItems 的 ours 默认改 []（无我方名单=全部改动可见，由调用方注入）；移动 from/to、表行/格式修订真实 kind/family/位置算法逐字保留 |
| `markup-decisions.js`（P03-W03） | redline services/ingest/src/markup-decisions.ts | TS→JS；docxodus import 改本目录 ./docxodus.js；hold/邻接 merge/嵌套插删整操作不写版规则逐字保留 |
| `docx-comment-replies.js`（P03-W03） | redline redline/lib/docx-comment-replies.ts | TS→JS；import 改本目录同族件；回复线程/根评论对应、Markdown 转义字面保留与回读核验逐字保留 |
| `document-return-base-contrast.js`（P03-W03） | redline services/ingest/src/document-return-base-contrast.ts | TS→JS 类型擦除（contract 纯类型 import 剥除）；全部有界覆盖算法逐字保留 |
| `document-return-identity-clarification.js`（P03-W03） | redline services/ingest/src/document-return-identity-clarification.ts | TS→JS 类型擦除；全部有界覆盖算法逐字保留 |
| `document-return-matching.js`（P03-W03） | redline services/ingest/src/document-return-matching.ts | 七信号/marker/候选建议逐字保留；两类适配：①原 `../../../redline/lib/zip` parseZip 以同判据本地有界 zip 读取等价替代（同 EOCD/CENTRAL/LOCAL 常量、同加密/unsafePath/重复拒收、同 128MiB 包/256MiB 展开/1000 条目上限、逐条目独立 inflate）；②原 `./document-versions` 注册表读面改 adapter 注入（versions()/readVersionBytes/readLinkedBranch，由 docs/exchanges.js 供行）；marker 的 UUID 正则按现 docs 文书/版本 ID 形态（≤256 字符无控制符）等价改写；sha256Hex 就地 node:crypto 实现 |
| `document-return-tie-break.js`（P03-W03） | redline services/ingest/src/document-return-tie-break.ts | 全分读/逐候选身份/所有 rival 差异三元组/汇总逐字保留；读版本/模型回调改 adapter 注入（inspectDocumentReturn/readVersion/readVersionBytes/readHistory/paragraphs/compareParagraphs/generate/modelConcurrency）；contract 纯类型剥除 |
| `clause-history.js`（P03-W03） | redline redline/lib/clause-history.ts | TS→JS 类型擦除（原文件只 import 类型，剥离后零运行时依赖）；保精确文本/唯一 nativeId/split-merge 算法逐字保留；version-compare-contract.ts 同为纯类型契约无运行时代码可取（形状由 version-compare.js 文件头承载） |

客户端 `client/vendor/docxodus/`（P03-W02 新资产目录）：按原 dist 布局从同一 tgz
抽取 `dist/worker-proxy.js`、`dist/verification-request.js`、`dist/docxodus.worker.js`、
`dist/wasm/_framework/**` 与包内 `LICENSE`，原样保留（MIT）。

## 许可义务（照记，对外发布前由业主掌握）

- redline（GPL-3.0）：强著佐权——对外分发须以同一许可公开相应源码，或另获作者授权。
- 结构修订纯闭包原件（来源仓库无许可文件）：照搬须自有授权或另获授权。
- docxodus（MIT）：保留包内 LICENSE 与版权声明即随分发。

## P13-W25 Runtime 适配

redline 提交 `23b848b43c15d718209a6598f0acfaf31efdefa1` 的 `services/engine/src/model-concurrency.ts` 和 `services/engine/src/concurrency-test.ts` 分别适配至 `runtime/src/delegate/model-admission.ts` 和 `runtime/src/delegate/model-probe.ts`，改动见 `plugins/dsh-engine/PROVENANCE.md`。上述适配对应本目录 `LICENSE.txt` 的 GPL-3.0 全文。

P11-W04: `redline/lib/list-label.ts` at 23b848b43c → `list-label.js`, ESM type erasure, GPL-3.0.
| `chronology-docx.js`（P07-W03） | redline services/ingest/src/chronology-docx.ts（199 行）+ redline/lib/chronology-export-format.ts（192 行）+ redline/lib/chronology-export.ts（45 行）三件合一 | TS→JS 合并转写；chronologyDocx/格式化族/validChronologyExportRequest/CHRONOLOGY_EXPORT_* 逐函数保留；缺省 run 字体 Calibri→SimSun（中文不缺字，尺寸/行距不变）；docx 依赖 9.7.1 入 docs/package.json（仅服务端投影快照序列化，无模型调用） |

## P10-W08（A0063/A0294/G034）

- `redline/lib/redactions.ts`（GPL-3.0；原目录 `LICENSE.txt` 保留）的 `scrubDocxPackage`（第 239 行起）与 `docxPackageResidue` 辅助（`xmlVariants`/`readXml`/`values`/`percentDecoded`/`urlNeedle`/`holds`/`splitRunHits`/`leafText`/`bytesContain`）照搬适配进 `plugins/dsh-engine/docs/docx-metadata.js`：`scrubDocxPackage(bytes, needle, label)` 保持包级可读值清理与百分号编码 URL 副本替换；扩展 `collectPartResiduals(bytes, values)` 做多值逐部件复扫（含拆 run/跨段/残修订/嵌入二进制/不可读部件 opaqueParts），并供 `cleanCopy` 零残留交付闸使用。改法：TS→JS、`@xmldom/xmldom`/`fflate` 直接使用（docs 既有依赖）；修订内文本/结构性关系属性/Content_Types 不可改写值留作残留阻断；docVar/descr/title 等内容属性可整值改写。

## P02-W52（A0037/A0109）

- `template-clean.js` ← `redline services/ingest/src/template-drafts.ts:360-548`（GPL-3.0；原目录 `LICENSE.txt` 保留，未改标 MIT）：TS→JS 独立导出 `TemplateDraftError`/`cleanTemplateCopy`/`cleanFields`/`cleanChangedLinks`，依赖既有 `@xmldom/xmldom` 与 `fflate`。
- `plugins/dsh-engine/docs/drafts.js` ← `redline services/ingest/src/answer-drafts.ts` + `template-drafts.ts`（GPL-3.0）：Hono/Bun `openDb` 替换为 `docs.db` 同库连接，保 `validAnswers`/CAS 409/复合域键 `(draft_id, scope)`/模板净化发布独立 ID 与不带源案上下文。
