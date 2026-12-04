# Juscite docs（阶段 E1 + G①③ Host + #116 docs 扩容）

Juscite × DSH 的文书插件，几件事：

#138 资料消费：渲染时读取 workspace 拥有的公共 `modules/juscite.profile.json`，为
律师姓名/身份/律所/证号/联系方式及落款占位补值；文书显式传值优先。缺失资料继续列入
missing，不补造身份。既有模板及渲染快照不被改写。退出时文书库 shelf 句柄随插件关闭。

1. **模板域**：模板 CRUD（`{{占位符}}` 自动提取）、单遍渲染 + 缺失变量跟踪、渲染结果持久化；
2. **文书库**：把渲染结果或手写正文归档成"文书"，可检索（标题/正文）、看正文、读附件预览；
3. **导出**：Markdown 或**最小 OOXML 的 `.docx`**（手写 ZIP，无第三方依赖，面向 Word/WPS，实际互操作范围见文末）；
4. **#116 扩容**（施工票 #116，需求源 #102/#105/#108）：
   - `learn_template` 模板学习（D08 救活）：`.docx` 旧文书 → 确定性 OOXML 结构抽取（ZIP
     中央目录 + `word/document.xml` 段落/样式/编号状态机；「标签：值」短标签行 → `{{占位符}}`，
     Heading/标题样式与全加粗短行 → 骨架标题，`w:numPr` → 列表项）→ 存入模板库。同文书
     两次学习逐字节同模板（结构解析禁大模型猜测——LegalTech 约束）。
   - `contract_review` 合同审查 runner（#105 施工面）：固定检查清单确定性执行——必备条款
     族（当事人/标的/价款/履行/违约/争议/签署）、大写↔小写金额数值对账（整数分，零浮点）、
     固定风险词典（无限期/自动续期/单方解除/口头变更/最终解释权/概不负责/不可撤销）、
     日期缺失；规则闭集 `required_clause` / `amount_mismatch` / `amount_unpaired` /
     `amount_parse` / `date_missing` / `risk_term`。
   - `evidence_list` 证据清单生成（#108 文档面）：确定性序号清单表格
     （序号/证据名称/证据来源/证明内容/页码），同输入逐字节同产出。

向模型提供 `template_*` / `doc_export` / `learn_template` / `contract_review` /
`evidence_list` / `document_*` 工具，并向 Client 文书面板提供同源 HTTP。

5. **文书域搬迁承接面**（2026-11-25，主-5 小木作搬迁；原 runtime M04
   `juscite.documents.shelf` 与执行器三文书工具随批退役）：
   - `shelf.js`：/api/juscite-docs/shelf/* 19 条 exact 路由（21 通道三处
     GET+POST 合一）——文书 CRUD/检索/回收站三态/版本链/AI 轮次/证据目录/
     delivery-check（docx 七项深检+CAS 存证）/插件域审计账。存储零数据迁移
     （node:sqlite 直读直写 runtime 既有 juscite.documents.shelf.db，路径
     不变）；响应 JSON 逐字段保持 runtime 版。
   - `tools.js`：document_skill_execute / request_document_preferences /
     resolve_legal_document_template 三工具 EXACT-NAME 出线（语义逐字段同
     形；A7 门与 office fallback 资格标记经 JUSCITE_RUNTIME_URL 回环 runtime
     既有面；执行器上下文经 mcp/call 体透传入 exec）。
   - runtime 侧只读缝 `documents-bridge-read.ts`：redaction #67 文书内容
     钩子经缝直读本包同路径库（模块契约零改动）。
文书预览仍用 DSH 原生 documentpreview。

## 批注、比对与要素抽取

`docx_comments` 直接处理用户提供的 `.docx`，支持 `write`、`read`、`verify` 三种操作。
写入时提供 `author` 和 `comments: [{ search, comment, severity?, occurrence?, scope? }]`，
`filename` 指定导出目录内的副本名。默认 `scope: "text"` 精确挂在匹配文字上，可跨文字 run；
`paragraph` 挂整段。同一定位有多处命中时必须给从 1 开始的 `occurrence`，无命中就拒绝整批输出。
风险等级写入批注正文，审查人姓名独立保存。原件保持原字节，样式、图片及其它部件保留。

同输入生成的副本逐字节相同；重复应用相同批注不会追加重复项。`date` 可给明确的 UTC ISO 时间，
省略时使用固定元数据值 `2000-01-01T00:00:00Z`，该值不代表实际人工审阅时间。
写入先在临时目录完成正文保全、批注 ID/范围/引用、关系与 Content-Type 校验，再原子放入导出目录；
取消或任意计划项失败不产生最终副本。同名并发只允许一份落位，既有输出不覆盖，重名时须指定另一个 `filename`。
批注采用通用 OOXML comments 部件，不依赖 Word 插件。

`contract_compare` 接收 `before_text/after_text`，也可用 `before_path/after_path` 读取两份 DOCX。
结果逐段列出增删改及原稿/修订稿行范围，给出可阅读的 Markdown 报告；提供 `filename` 时同时保存报告。
DOCX 读取使用当前正文视图：插入修订可见、已删除修订不计入。比对只报告文本差异，不评判修改的法律后果。

`judgment_extract` 接收全文 `text` 或 UTF-8 文本 `path`，按外置的
[`judgment-patterns.json`](judgment-patterns.json) 抽取十三要素，并附字段来源行范围。
原审转述另列，审级、程序阶段、文书类型分别判断；找不到依据时返回 `unknown`，诉请不截断。
`parse_confidence` 只是字段完整性比例，`applied_laws` 仅记录本院说理/主文中出现的引注，
不推断是否实际适用；当事人及原审引注另列来源。法条效力状态保持 `UNKNOWN`，提交前须由律师复核。

`evidence_list` 保留原四字段输入。扩展项可用 `original_status/elements/review_note/group`，
并可填写 `authenticity/legality/relevance/probative_strength` 自评。
`options.depth` 为 `quick/standard/deep`，`grouped` 控制分组；`variant: "catalog"` 增加正式目录文书头和落款，
首次调用幂等登记目录模板，通过既有 `template_render` 引擎渲染。可用 `template_id` 改用已有模板。
日期、举证期限与自评由提交者提供，工具不生成未经核验的规则或法律结论。

同源 API 均为 `POST /api/juscite-docs/review/` 下的 `comments`、`compare`、`judgment`、`evidence`，
分别接收对应工具参数（证据清单为 `{ case_name, items, options? }`），继续使用 Connection 鉴权。
实现见 [`review.js`](review.js)、[`review-worker.py`](review-worker.py) 与 [`index.js`](index.js)。
OOXML 结构依据 Microsoft 的[批注插入说明](https://learn.microsoft.com/en-us/office/open-xml/word/how-to-insert-a-comment-into-a-word-processing-document)。
处理进程复用随包 Office Python，仅使用标准库，无需另装软件或外部服务。

## 数据

- 存储：`node:sqlite`（Node 内置，无原生模块），WAL，可写单文件
  `$DSH_HOME/data/juscite-docs/docs.db`（profile config `dbPath` 或
  `JUSCITE_DOCS_DB` 覆盖）；导出目录为同目录下 `exports/`。
- 四张表：
  - `doc_templates(id, name, kind, body, placeholders TEXT(JSON), created_at, updated_at)`
  - `doc_renders(id, template_id, case_id, title, content, created_at)`
  - `documents(id, title, kind, case_id, content, source, render_id, attachment_path, revision, deleted_at, created_at, updated_at)`
    —— `source` 取 `manual` / `render`；`deleted_at` 非空即在回收站；`revision` 每次改标题/正文/类别 +1。
  - `doc_versions(id, document_id, revision, title, kind, content, note, created_at)` —— 被替换前的快照。
  - 索引：`doc_templates(kind)`、`doc_renders(template_id / case_id / created_at)`、
    `documents(case_id / created_at)`、`doc_versions(document_id, revision)`。
- 首次打开且模板表为空时幂等写入 2 个示例模板：民事起诉状、律师函；`placeholders` 一律落库
  JSON、接口返回数组，顺序按正文首次出现。表被清空后重启会重新播种。

## 服务层（`createDocsService(db, dbPath)`）

- 模板：`listTemplates` / `getTemplate` / `createTemplate` / `updateTemplate` / `deleteTemplate`。
- 渲染：`renderTemplate(id, vars, { caseId? })`——单遍 `{{key}}` 替换；缺变量保留原文并记录
  `missing`；写 `doc_renders`，返回 `{ render, content, missing }`。
- 导出：`exportRender(renderId, filename?, format = 'md' | 'docx')` → 写
  `<db 目录>/exports/<safe>.<md|docx>`。文件名只允许 basename（含 `/`、`\`、`..` 直接 400），
  清洗 Windows 保留字符/保留名、长度上限 120，并校验最终路径仍在导出目录内。
  `docx` 分支用 `buildDocx()` 生成三部件 OOXML（`[Content_Types].xml`、`_rels/.rels`、
  `word/document.xml`），ATX 标题渲染成加粗段落。
- 文书库：`listDocuments({ query?, caseId?, limit?, trashed? })`（关键词匹配标题或正文）/
  `getDocument` / `createDocument` / `updateDocument`（改标题/正文/类别时先把旧状态存入
  `doc_versions` 并 `revision + 1`）/ `deleteDocument`（移入回收站，软删除）/
  `restoreDocument` / `purgeDocument`（连版本一起彻底删）/ `listVersions` /
  `restoreVersion`（恢复前也会快照，可再撤）/ `documentFromRender` /
  `documentAttachment`（附件预览 256 KB 上限，最大 1 MB）。
- 其它：`listRenders` / `getRender` / `stats()`（templates / renders / documents /
  documents_trash / versions）/ `exportRoot()`。
- #116 扩容：`learnFromDocx(path, { name, kind? })`（确定性学模板，无槽位即具名 400）/
  `contractReview({ text? , path? })`（findings 按 critical→low 排序）/ 
  `evidenceList(caseName, items)`（items 上限 500、name 必填、未知字段具名 400）。

## 模型工具（`defineTool`，`inject = ['tools', 'connection']`）

| 工具 | 作用 |
|---|---|
| `template_list` | 列模板（名称/类别/占位符/id） |
| `template_render(template_id, vars, case_id?)` | 渲染正文 + `missing` |
| `doc_export(render_id, filename?, format?)` | 导出 `md`（默认）或 `docx` |
| `learn_template(path, name, kind?)` | #116 模板学习：docx→确定性结构抽取→模板入库 |
| `contract_review(text? | path?)` | #116 合同审查：确定性检查清单 runner |
| `evidence_list(case_name, items)` | #116 证据清单：确定性生成 |
| `document_list(query?, case_id?, limit?)` | 文书库列表/检索 |
| `document_get(id)` | 读一份文书全文 |
| `document_create(title, content?, kind?, case_id?, attachment_path?)` | 入库（手写/登记附件） |
| `document_update(id, …)` | 局部更新 |
| `document_delete(id)` | 移入回收站（软删除） |
| `document_versions(id, limit?)` | 版本历史（倒序） |
| `document_restore_version(id, version_id)` | 恢复某版（恢复前再快照，可撤） |
| `document_trash_list(query?, limit?)` | 回收站列表 |
| `document_restore_trash(id)` | 从回收站恢复 |
| `document_purge(id)` | 彻底删除（连版本，须先进回收站） |
| `document_save_render(render_id, title?)` | 渲染结果入库，保留 `render_id` |
| `document_attachment(id, max_bytes?)` | 附件文本预览 |

## HTTP API（`ctx.connection.fetch.register`，Connection 统一鉴权）

```
GET  /api/juscite-docs/state                     → { ok, templates, renders(20), documents(20), stats, exportDir }
POST /api/juscite-docs/templates/create|update|delete
POST /api/juscite-docs/render                    { templateId, vars, caseId? }
GET  /api/juscite-docs/export?id=&filename=&format=md|docx   → attachment（id 为 render id）
GET  /api/juscite-docs/documents?query=&caseId=&limit=
GET  /api/juscite-docs/documents/get?id=
POST /api/juscite-docs/documents/create|update|delete
POST /api/juscite-docs/documents/from-render     { render_id, title? }
GET  /api/juscite-docs/documents/attachment?id=&maxBytes=
GET  /api/juscite-docs/documents/versions?id=&limit=
POST /api/juscite-docs/documents/restore-version    { id, version_id }
GET  /api/juscite-docs/documents/trash?query=&limit=
POST /api/juscite-docs/documents/restore            { id }
POST /api/juscite-docs/documents/purge              { id }
```

错误统一 `{ ok:false, error:'中文' }`：参数/路径穿越/正文非法 400，模板、渲染记录、文书或附件
不存在 404。

## 验收

- `node probes/probe-127-130-docs-review.mjs`（仓根）——真 DSH 挂载、合成 Word 批注闭环、确定性、原件与格式保全、错误/取消、比对、要素抽取、证据目录及四条 API。
- `node probes/probe-116-docs-learn.mjs`（仓根）——模板学习、既有合同规则检查与清单回归。

- `node tools\probe-docs.mjs` —— 模板/渲染/Markdown 导出 + 模型调用；
- `node tools\probe-docx.mjs` —— docx 包结构、占位符替换、加粗标题、文件名清洗、模型导出；
- `node tools\probe-documents.mjs` —— 文书库 CRUD/检索/附件/渲染入库 + 模型 `document_list`；
- `node tools\probe-docarchive.mjs` —— 版本链、恢复、回收站、彻底删除 + 模型 `document_versions`；
- `node tools\probe-docs-ui.mjs` —— 面板：模板渲染 + 文书库 tab/详情/搜索；
- `node tools\probe-docs-archive-ui.mjs` —— 文书库 v2 UI：编辑保存、版本恢复、回收站往返。

## 合同所选修订导出（#171）

POST /api/juscite-docs/review/revisions 接收text全文、edits（id/start/end/before/after）、author及可选date/filename；精确原文、单段、无重叠整批校验后，用既有DOCX ZIP构建器输出w:del/w:delText/w:ins，另存既有exports根并返回path/filename/bytes/base64/applied_ids。无新增工具或DB；导出目录沿现有docs备份归属。默认日期固定2000-01-01，仅作为确定性元数据，不表示实际人工审阅时间。同名文件不覆盖；原始文本/来源文件不改。

OOXML依据：[Microsoft InsertedRun](https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.wordprocessing.insertedrun)、[Microsoft DeletedText](https://learn.microsoft.com/en-us/dotnet/api/documentformat.openxml.wordprocessing.deletedtext)。复用普通DOCX包结构，不另建Office执行器；42项定向审查链同时以Python XML与既有Office review reader重开修订文件。商业法律正确性UNKNOWN，Word/WPS桌面及安装候选验收NOT_RUN。

2026-12-04 以 LibreOffice 26.8.1.1 独立临时配置实际导入了普通合成原件和批注件，均保存为PDF，正文去空白回读一致；批注件另存ODT后3条原批注数目及原文均保留。替代XML前缀的合成原件和批注件在同版本均被拒绝，具体原因UNKNOWN，不能据此宣称所有DOCX均已互操作通过，也未据此归咎批注写回。上述检查不替代Word/WPS桌面的定位与编辑呈现验收。
