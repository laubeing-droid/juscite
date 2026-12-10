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

客户端 `client/vendor/docxodus/`（P03-W02 新资产目录）：按原 dist 布局从同一 tgz
抽取 `dist/worker-proxy.js`、`dist/verification-request.js`、`dist/docxodus.worker.js`、
`dist/wasm/_framework/**` 与包内 `LICENSE`，原样保留（MIT）。

## 许可义务（照记，对外发布前由业主掌握）

- redline（GPL-3.0）：强著佐权——对外分发须以同一许可公开相应源码，或另获作者授权。
- 结构修订纯闭包原件（来源仓库无许可文件）：照搬须自有授权或另获授权。
- docxodus（MIT）：保留包内 LICENSE 与版权声明即随分发。
