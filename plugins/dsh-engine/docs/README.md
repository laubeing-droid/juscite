# 文书与审阅工具

`@juscite/dsh-docs` 提供模板填充、文书保存与版本、Word 批注和修订导出、合同文本比对及结构化要素抽取。输入是已授权的本机材料或结构化字段，输出是可继续人工核对的正文、文书记录或导出文件。

文书生成后仍可能缺变量、缺材料或修改定位失效。本包把这些情况留在结果中，而不把“文件生成成功”当作内容已经审定。

## 从正常界面开始

本包通过 `docs-writing`（文书起草）侧栏页面提供内置 OnlyOffice 原件编辑与 Agent 实时修订审阅侧栏入口：可直接导入并编辑原 DOCX，Agent 的定向修改以 Word 原生修订写入并实时出现在右侧栏，支持逐条定位、接受、拒绝、冲突另存副本及导出回读。复杂对象（图表、公式、文本框等）的 Agent 自动改动由独立子包承担，本包保持原件其余部件不变。

也可在 Juscite 普通对话中请求列出模板、用已核变量生成文书，再核对 `missing` 和正文后导出；非诉与顾问中的合同审查也会调用本包导出人工选中的 Word 修订。

模型设置和普通对话操作见[用户指南](../../../docs/user-guide.md)。合同审查的分段模型编排与人工选取见[案件包](../cases/README.md)；它与本包的确定性合同检查是两个不同入口。

## 输入、结果与边界

| 能力 | 输入 | 结果与必要核对 |
|---|---|---|
| 模板渲染 | 模板与 `vars`，可关联案件 | 单遍替换 `{{key}}`；缺值保留并列入 `missing`，不会把缺值补成事实 |
| 文书保存 | 标题、正文、类别及可选案件 | 文书记录、旧版快照、回收站；恢复旧版前也保留当前状态 |
| Word 批注 | 支持的 DOCX 与精确定位意见 | 另存含批注的文件；不覆盖来源原件 |
| 所选修订 | 原文、`edits`、署名及可选日期 | 验证原文范围、单段与不重叠后生成 Word 删除/插入修订 |
| 合同比对 | 两份文本或受支持的文书 | 差异结果；差异本身不判断条款是否合法 |
| 合同检查 | 文本或已授权 DOCX 路径 | 确定性检查清单与提示，不代替完整法律审查 |
| 裁判要素与证据目录 | 材料文本或结构化证据项 | 候选要素、缺项及目录；真实性、合法性和证明力仍需人工评估 |

Word 的版面、修订接受/拒绝及批注定位应在实际使用的 Office 软件中检查。不能由本包支持某个合成文件推定所有 DOCX、历史 DOC 或复杂版式均可处理。解析不支持的结构时应保留具名失败。

模板渲染会消费已有“我的资料”字段作为落款等默认值，调用方提供的显式变量仍须核对。原文、署名、日期和来源由调用方负责确认；修订元数据的默认值不表示实际审阅时间。

## 开发集成

同源 API 前缀为 `/api/juscite-docs`，通过宿主既有插件 API 桥访问。

| 接口 | 作用 |
|---|---|
| `GET /state` | 模板、渲染和文书状态 |
| `POST /templates/create`、`/templates/update`、`/templates/delete` | 模板维护 |
| `POST /render` | `{templateId, vars, caseId?}`，返回渲染记录、`content` 与 `missing` |
| `GET /export` | 按渲染记录 `id` 导出 `md` 或 `docx` |
| `GET /documents`、`/documents/get`、`/documents/attachment` | 列表、正文及已登记附件预览 |
| `POST /documents/create`、`/documents/update`、`/documents/from-render` | 新建、修改及渲染结果入库 |
| `GET /documents/versions`、`POST /documents/restore-version` | 版本记录与恢复 |
| `POST /documents/delete`、`GET /documents/trash` | 移入回收站与查看回收站 |
| `POST /documents/restore`、`/documents/purge` | 恢复或彻底删除；彻底删除须先在回收站 |
| `POST /review/comments`、`/review/compare`、`/review/judgment`、`/review/evidence` | 批注、比对、候选要素与证据目录 |
| `POST /review/revisions` | `{text, edits, author, date?, filename?}`，返回另存文件及实际应用的修订标识 |

修订中的 `edits` 包含 `id/start/end/before/after`。定位不一致、范围重叠或跨段的替换会被拒绝，不猜测“相近原文”。精确字段、路径限制和错误码以 [index.js](index.js) 与 [review.js](review.js) 为准。

模型工具分组如下，完整参数见各文件的工具声明：

- 模板与导出：`template_list`、`template_render`、`doc_export`、`learn_template`。
- 文书记录：`document_list`、`document_get`、`document_create`、`document_update`、`document_delete`、`document_save_render`、`document_attachment`；版本与回收站为 `document_versions`、`document_restore_version`、`document_trash_list`、`document_restore_trash`、`document_purge`。
- 审阅：`docx_comments`、`contract_compare`、`judgment_extract`、`contract_review`、`evidence_list`。
- 现有文书技能交付：`document_skill_execute`、`request_document_preferences`、`resolve_legal_document_template`，实现见 [tools.js](tools.js)。

## 配置与存储

数据库依次取 `config.dbPath`、`JUSCITE_DOCS_DB`、`DSH_HOME` 下本包的 `docs.db`。导出文件位于数据库旁的 `exports/`，文件名须为安全 basename，不接受越界路径。普通渲染导出复用同名文件时会写入该目标，保留旧文件应使用新名称；所选修订导出使用不覆盖写入。

本包保存模板、渲染记录、文书及版本；已有文书不因导出而自动获得法律审核状态。需要 Office Python 的技能使用宿主提供的本机运行环境，不要求用户在对话中安装依赖。运行环境缺失或操作被取消时，调用应具名失败，不能返回假文件路径。

## 维护与验证

- [index.js](index.js)：模板、文书服务、导出及 API。
- [review.js](review.js)：批注、比对与要素抽取工具。
- [shelf.js](shelf.js)：文书记录及受控文件处理。
- [审阅探针](../../../probes/probe-127-130-docs-review.mjs)、[模板学习探针](../../../probes/probe-116-docs-learn.mjs)：对应的合成功能验证。

导出可重开、XML 可解析和内容经过法律审定是不同结论；来源、许可与第三方组件说明见[第三方说明](../../../packaging/THIRD-PARTY-NOTICES.md)。
