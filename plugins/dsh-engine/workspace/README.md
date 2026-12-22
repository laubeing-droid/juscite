# 工作台、材料与本机隐私

`@juscite/dsh-workspace` 提供工作台首页、材料读取与研究记录、智能录入、个人资料、访问保护、备份，以及本机隐私和数据合规入口。

这些入口围绕已有业务记录协作。例如，从来件识别出候选案件信息后，必须先人工核对再交给案件包建档；首页和提醒读取真实拥有者的事实，不另造一套案件或待办账。

## 从正常界面开始

| 入口 | 常见操作 |
|---|---|
| **工作台首页** | 查看当前统计、近期事项、趋势和来源缺项；从快捷入口回到实际业务页面 |
| **智能录入建档** | 粘贴文本、图片或选择支持的文档，识别后逐项核对并保存来件，再明确确认建档 |
| **本机隐私与脱敏** | 查看隐私模式，连接已有本机引擎，检查资源，处理来源和人工复核作业 |
| **数据合规审查** | 提交已授权的本机材料，查看任务与报告，在本机人工页面处理 |
| **我的资料** | 保存姓名、身份、机构等职业信息，并配置可选的本机访问保护 |
| **备份与恢复** | 导出备份、校验归并或替换预览，再明确确认恢复或回滚 |

全局工具栏提供隐私模式和本机脱敏入口。正常设置、访问保护及故障处理见[用户指南](../../../docs/user-guide.md)，页面实现见 [workspace-client.js](client/workspace-client.js)。

## 首页与智能录入

首页按当前真实业务数据汇总。未知日期、分类或不可用来源会明确展示，不能把它们当作零；趋势的业务日期口径与当前状态总盘分开。

智能录入支持 **智能优先、强制模型、纯离线规则**。图像处理依当前显式模型图像能力及本机 OCR 路径；文档按界面允许的格式提取。能力不足、无法提取文本或识别被取消时应保留具名结果，可改为粘贴已核 OCR 文本。

识别结果只是草稿：来源、姓名、日期、金额、案件状态和建议待办都需人工核对。保存来件后，明确确认才调用[案件包](../cases/README.md)的转换入口；重复提交保留同一案件关联。日期未知保持空，金额未知不能变成零；庭期草稿不自动进入已确认日历。

实现见 [intake.js](intake.js)、[intake-document.js](intake-document.js) 及案件包的 [intake.js](../cases/intake.js)。

## 本机隐私与脱敏

正常流程是选择来源、检查引擎、开始复核，在真实本机复核页核对后签署，再领取已签输出。取消或未签结束都不表示取得了可交付文件。

- **模式与检查分开**：读取 `privacy/state` 或切换模式不隐式等待引擎检查。未检查时返回明确的 `privacy_engine_not_checked`；显式检查才运行同一拥有者的就绪探测。
- **资源接入与可交付分开**：软件已连接不等于 NER、运行库或当前签署条件已经满足。随软件公开引擎不含受限 NER 权重；可在“引擎与资料管理”连接用户已有、具有相应本机使用权限的引擎包，再核对实际检查结果。
- **不搬走独立引擎资料**：连接不复制识别权重或接管用户原有保险箱。新作业使用明确选择的资料根和规则文件；缺资源时具名拒绝，不伪造识别或签署。
- **规则有作用范围**：全局、上下文、来源规则分别保存版本。当前复核使用冻结的有效规则；旧规则迁入和误报沉淀要明确确认，不能把来源规则悄悄变成全局规则。
- **签署是当前作业的事实**：领取前重新核对签署与可用状态，历史记录或未签产物不能冒充本轮新交付。识别效果及专业内容仍需人工复核。

一键隐私保护控制 Juscite 已接入的外发通道，不等同于关闭网卡或物理断网。本机运行和远程传输分别处理，外部服务是否可用取决于其真实连接、权限和当前策略。

实现与精确错误码见 [privacy.js](privacy.js)、[privacy-control.js](privacy-control.js)、[privacy-scopes.js](privacy-scopes.js) 和 [privacy-rules.js](privacy-rules.js)。配置中的 `releaseChannel` 是公开引擎使用的本地字体发布目录或清单，不是远程下载地址，也不是模型根。

## 材料、研究记录与文书候选

模型工具 `case_files_list`、`case_file_read`、`case_file_extract`、`workspace_search` 读取已授权案件目录；`case_research_get`、`case_research_save` 保存该案的研究主题、笔记与候选来源；`case_workspace_init` 建立既有案卷目录结构。

文件读取约束在案件工作目录内，限制越界、读取量和检索范围。提取到文本不等于已完成扫描件 OCR；研究记录中的候选法源也不等于已经核准适用。

既有 `case_file_redact` 仅生成 DOCX 规则处理候选副本，不覆盖原件，不表示完成上述签署流程；`case_autofill` 的候选回填默认只填空，仍须核对。工具参数和兼容数据路径以 [index.js](index.js)、[extract.mjs](extract.mjs) 和 [docx-redact.mjs](docx-redact.mjs) 为准。

## 资料、访问保护与备份

“我的资料”由本包保存，文书落款等消费者从同一资料读取。配置本机账号后，登录状态、重新验证与恢复操作沿已有访问保护执行；锁定界面不表示持久资料被删除。实现见 [profile.js](profile.js) 和 [access.js](access.js)。

备份导出、校验预览和取消由本包作业接口处理；真正应用、回滚与故障恢复由正常桌面维护通道协调停机、检查和重启。归并与替换含义不同，应用前必须查看真实预览并明确确认；需要重新验证时，取消不能当作已恢复。恢复后重新登录属于访问保护的正常流程。

隐私备份范围由本包的元数据接口声明，不扫描独立引擎私有保险箱。规则派生件可以重建，独立引擎映射或签署档案若无公开备份合同，应明确报告恢复后的不可用引用，不能称“完整恢复全部脱敏能力”。

## 开发集成与配置

同源 API 前缀为 `/api/juscite-workspace`，通过宿主现有插件 API 桥访问。以下是能力分组，完整路径及字段以源码中的注册函数为准：

| 接口组 | 实现与用途 |
|---|---|
| `/files`、`/file`、`/extract`、`/search`、`/research*`、`/workspace/init` | [index.js](index.js)：受控材料与研究记录 |
| `/profile*`、`/access/*` | [profile.js](profile.js)、[access.js](access.js)：职业资料与访问保护 |
| `/intake/*` | [intake.js](intake.js)：识别编排；来件事实写面在案件包 |
| `/privacy/*` | [privacy.js](privacy.js)、[privacy-control.js](privacy-control.js)：状态、明确引擎检查、来源、规则与复核作业 |
| `/compliance/*` | [compliance.js](compliance.js)：任务、进度、人工报告与受控领取 |
| `/backup/*` | [backup.js](backup.js)：导出、预览、状态和取消；不替代原生维护动作 |

`config.documentReview` 与 `config.compliance` 是宿主已验证的资源描述。正常用户通过本机配置入口管理引擎、资料目录和规则文件，不需要手填可执行程序路径或模型密钥。

兼容材料工具的 `JUSCITE_CASES_DB` 指向其案件目录数据源，`JUSCITE_RESEARCH_DIR` 指向研究记录目录；研究目录默认在 `DSH_HOME` 下。正常工作台的职业资料、访问保护与隐私来源沿宿主的 `JUSCITE_DATA_DIR` 保存；它们不应因兼容路径缺失而另建一份案件主档。

## 维护与验证

- [访问保护探针](../../../probes/probe-136-access.mjs)：账号、会话和重新验证。
- [备份作业探针](../../../probes/probe-164-backup-jobs.mjs)：异步作业与取消；原生维护链需另验。
- [模型边界探针](../../../probes/probe-175-model-boundary.mjs)：公开引擎资源缺失的具名状态。
- [隐私控制探针](../../../probes/probe-175-privacy-control.mjs)：只读状态、显式检查与并发行为。

探针只证明其实际检查的实现；不认证真实材料识别质量、真人签署、Office 全格式互操作、法律结论或外部服务身份。第三方材料的来源与许可见[第三方说明](../../../packaging/THIRD-PARTY-NOTICES.md)。

## ACP 对外协议（默认关闭）

本插件提供可选的 stdio 薄桥脚本 [`acp/stdio.mjs`](acp/stdio.mjs)，默认关闭、不注册常驻服务、不新增任何监听端口。外部 ACP 客户端须显式启动进程并只连接本机回环 runtime：

```bash
node plugins/dsh-engine/workspace/acp/stdio.mjs --runtime-url http://127.0.0.1:<port> --threads <threadId1,threadId2> --config <私有配置JSON路径>
```

- **本机 runtime 凭据来源**：优先读取私有配置文件 `--config` 中的 `token`、`--token-file` 或环境变量 `JUSCITE_RUNTIME_TOKEN`（来自本机私有配置/keychain），**绝不**写入 `stdout`、对话正文或 ACP 远端响应；诊断日志仅输出到 `stderr`。
- **已桥接 capabilities**：`initialize`、`authenticate`、`session/new`（映射到 `POST /v1/threads`）、`session/list`（仅 `--threads` 白名单及本进程新建会话）、`session/load`（响应前完整回放历史 `session/update`，未知会话返回 `unknown session` 且不新建）、`session/resume`、`session/prompt`（图片先经 `POST /v1/attachments` 登记为引用，再 `POST /v1/threads/:id/turns` 并订阅 SSE `/v1/threads/:id/events`）、`session/cancel`（`POST .../interrupt` `reason:'user-stop'`）、`session/close`、单次权限批准（`session/request_permission` ↔ `POST /v1/approvals/:id`，未知 option/超时/断线一律拒权且区分 `timeout` 与 `user_denied`）。
- **未桥接（不 advertise）**：`fork`、`audio`、`embeddedContext`、MCP 挂载（`mcpCapabilities`）、永久会话授权（`allow_session`）。
- **离线 SDK 说明**：`package.json` 已在 `optionalDependencies` 声明 `@agentclientprotocol/sdk@1.4.0`（因离线宿主闭包对未预装的 `dependencies` 硬拒）；在未安装外部 SDK 的环境中，`stdio.mjs` 自动使用内置等价 JSON-RPC 2.0 NDJSON stdio 适配。
