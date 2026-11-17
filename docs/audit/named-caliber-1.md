# 具名口径审计（前半）：A6 / A7 / B1 / B5 / C1

- 审计人：具名口径审计员（只读+只写 .tmp-bughunt/）
- 日期：2026-11-15
- 对象：juscite 仓（runtime/src 现状）× juscite-Kun版 原版实现（只读取证）
- 依据链：`docs/feature-test-report-0.2.0.md` 对应行（其 §2 autoRun#4/#7 为 2026-11-15 功能测试员实测）+ `docs/feature-checklist.md` 对应行 + `docs/ROADMAP.md`（批次/DoD）+ 双方源码逐行阅读
- **审计性质声明**：本审计为静态对照审计（源码+文档逐行取证），本轮未复跑任何运行时探针；"现状=501/capabilities 如实"的动态依据引自 feature-test-report-0.2.0.md §2 autoRun#4（probe-approvals）与 #7（probe-deferred-stubs，35 条 501 全量）的实测记录，非本轮复测。
- 引用路径约定：Kun 原版 = `juscite-Kun版/juscite/dist/…`（编译 JS，非压缩，行号可靠）；现状 = `juscite/runtime/src/…`。
- 红线遵守：四参照目录只读（本轮零写入）；仓内 tracked 文件零改动；KEY 不涉及。

---

## A6 审批交互完整版

**报告行**：feature-test-report-0.2.0.md:67 —— ✅具名：白名单模式在位（probe-approvals 全过：501 具名 stub / capabilities 如实 / 清单注记在位）；每请求 tool.ids() 全关+法律白名单正则+静态拒 bash/edit/write/apply_patch。
**清单行**：feature-checklist.md:18 —— 全量口径 = `approval_requested 事件→壳审批卡片→POST /v1/approvals/{id} 裁决→tool_result(approved)`；具名降级=「映射降级：白名单模式」（1.19.5 无稳定交互式 permission）。

### Kun 原版全量实现（取证）

| 面 | 原版事实 | 出处 |
|---|---|---|
| 端点 | `POST /v1/approvals/{id}`；body `{decision:'allow'\|'deny', reason?}`；200 `{approvalId,decision,status:'allowed'\|'denied'}`；404 `approval not found`；409 `approval already decided`；400 zod issues | server/routes/index.js:314；server/routes/approvals.js:9-41；contracts/approvals.js:2-11 |
| 门（gate） | InMemoryApprovalGate：`request()` 挂 promise、`decide(id,decision,reason)` resolve、`pending(threadId)`、`get(id)` | adapters/in-memory-approval-gate.js:7-37 |
| 域对象 | `{id,threadId,turnId,toolName,summary,status:'pending',createdAt}`；resolve→allowed/denied（+reason,decidedAt）；expire→expired | domain/approval.js:1-26 |
| 触发点 | LocalToolHost.execute：`requiresApproval(tool,call,context)` 命中 → approvalId=`appr_{callId}` → `context.awaitApproval(approval)` 挂起整条工具调用；decision≠allow → 产出 `kind:'approval'` item（approved:false，工具不执行）；allow → 继续执行 | adapters/tool/local-tool-host.js:79-101 |
| 判定语义 | `tool.policy`(never/auto/on-request) × `context.approvalPolicy`(auto/on-request/suggest/untrusted/never)：auto→永不拦；on-request/suggest→policy≠auto 即拦；untrusted→auto 工具也要 allowList，其余全拦；never→运行时策略硬禁（policy_blocked）。GUI 门工具（user_input/request_user_input）豁免审批 | adapters/tool/local-tool-host.js:174-197；contracts/policy.js:3-10（默认 `auto`） |
| 事件 | `approval_requested` `{approvalId,toolName,status:'pending',summary}`（loop 在 awaitApproval 前记录）；`approval_resolved` `{approvalId,toolName,status:'allowed'\|'denied',summary}`（HTTP 裁决路由记录）——SSE 重连靠事件持久化重放卡片 | loop/agent-loop.js:3774-3784；server/routes/approvals.js:30-39；contracts/events.js:101-108 |
| item | `ApprovalTurnItem {kind:'approval',approvalId,toolName,summary,status:pending/allowed/denied/expired}` 落库；模型上下文序列化为 `[approval:{status}:{toolName}] {summary≤800}` | contracts/items.js:70-76；loop/agent-loop.js:4959-4960 |
| policy 传递 | thread 级 `approvalPolicy` 字段（默认 auto）进 loop 上下文 | contracts/threads.js:74；loop/agent-loop.js:1876 |

注：`expired` 状态在契约与域函数在位（domain/approval.js:20-26），其运行时触发路径本轮未取证（不断言）。

### ① 现在降级到什么程度

**交互式审批 = 0%**：无 approval_requested/approval_resolved 发射（EventKind 契约在位 types.ts:86-87 但零发射点）、无审批 item（ItemType 'approval' 在位 types.ts:47 但零产出）、裁决端点 501（http-server.ts:343，实测依据报告 autoRun#4）、无 gate、thread.approvalPolicy 字段在契约（types.ts:12,242）但不参与任何判定。

**替代安全机制在位且真实**：每请求 deny-by-default 工具映射（opencode-delegate.ts:162-181：toolIds() 枚举全置 false，仅放行 `/^(?:pkulaw-|yuandian(?:_|-))/`、`/^qcc-legal-/` 前缀；枚举失败回退静态拒 bash/edit/write/apply_patch/task/webfetch/websearch）+ opencode.json 静态 `tools:{bash:false,edit:false,write:false,apply_patch:false}`（opencode-runtime.ts:171）。

**定性**：这不是原版审批流的降级版，而是**另一条安全路线**（fail-closed 白名单）对审批流职能的替代——语义差异实质：原版允许"拦截→人裁决→放行执行"；现状不可放行（非白名单工具一律静默拒绝于 kernel 层，无人工兜底通道）。报告判 ✅具名的口径成立（stub 在位且如实、清单注记在位、守卫探针在位 probe-approvals.mjs:61-87），但**就 A6 条目自身的功能而言是零实现**。

### ② 离全量差什么

1. **delegate 层审批拦截**：kernel 工具调用（message.part.updated type=tool，opencode-delegate.ts:261-309）目前直通映射，无"执行前挂起等裁决"的拦截点——1.19.5 无稳定交互式 permission 是降级根因（spec §6），全量施工须先考古 1.19.5 permission 面（SPEC §5:103 已列映射行）或在 runtime 自建 MCP 工具层（B1/B3 的 mcp-server.ts）把审批门做在自家工具执行器里。
2. **gate + 裁决端点**：InMemoryApprovalGate 等价物 + POST /v1/approvals/{id}（404/409/400 语义）。
3. **事件/ item 通道**：approval_requested/resolved 发射 + SSE 重放 + `kind:'approval'` item 落库。
4. **policy 语义**：approvalPolicy 五值 × tool.policy 判定矩阵（或经业主裁定的子集）；GUI 门工具豁免。
5. **守卫翻转**：probe-approvals 从"断言 501"翻转为"断言真审批链"（保留白名单模式断言为兜底分支）。

### ③ 全量目标深度（验收底册）

- **端点**：`POST /v1/approvals/{id}` body `{decision:'allow'|'deny',reason?}` → 200 `{approvalId,decision,status}`；无效 body→400 validation_error；未知 id→404 not_found；重复裁决→409 conflict（approval_not_pending 族，types.ts:191,225）。
- **事件**（SSE，seq 单调+可重放）：`approval_requested {threadId,turnId,approvalId,toolName,status:'pending',summary}` → 壳卡片 → 裁决 → `approval_resolved {…,status:'allowed'|'denied',summary}`。
- **item**：`kind:'approval' {approvalId,toolName,summary,status}` 落库可查；denied 路径工具不执行、不产 tool_result。
- **行为断言（ROADMAP.md:48 DoD）**：真实工具调用触发审批卡片 → 裁决放行（工具执行+tool_result(approved)）/拒绝（denied item）两条路径实测；**白名单模式保留为"未配置审批时"的兜底**。
- **数据形状**：approvalId 格式 `appr_{callId}`（沿原版）；summary 形如 `Run {toolName}({k=v,…})`（local-tool-host.js:208-213）。
- **架构钉点**：审批拦截落位 = delegate 事件层（拦截 kernel tool part）还是 runtime MCP 工具执行器（拦截自家工具）——施工前须按"1.19.5 permission 面考古结论"钉死并写入 SPEC §5 映射表。

---

## A7 用户输入追问

**报告行**：feature-test-report-0.2.0.md:68 —— ✅具名：决策 #9 不进本次构建；user-inputs(+旧拼写) 501 具名 stub（autoRun#4/#7 验证）。
**清单行**：feature-checklist.md:19 —— 全量口径 = `user_input_requested/questions[]→壳表单→POST /v1/user-inputs/{id}`。

### Kun 原版全量实现（取证）

| 面 | 原版事实 | 出处 |
|---|---|---|
| 端点 | `POST /v1/user-inputs/{id}` + 旧拼写 `POST /v1/user-input/{id}`；body `{answers:[{id,label,value}], cancelled?}`；200 `{inputId,status:'submitted',answers}` 或 `{inputId,status:'cancelled'}`；404 not found；409 already resolved；400 validation | server/routes/index.js:324,334；server/routes/user-inputs.js:5-47 |
| 门 | InMemoryUserInputGate：request/get/resolve/pending/reset（reset 全部 reject 供关停） | adapters/in-memory-user-input-gate.js:6-38 |
| 模型侧工具 | `user_input` / `request_user_input`（同实现双名）：inputSchema `{prompt?,question?,message?}` 自由问 + 可选 `questions[]` 结构问；执行→`awaitUserInput` 挂起→resolution 回填为工具输出（cancelled=isError） | adapters/tool/local-tool-host.js:258-293 |
| questions 归一化 | 无结构问时合成 1 条默认问；每问 `{header,id,question,options:[{label,description}]}`；id 缺省 `{inputId}_{n}` | adapters/tool/local-tool-host.js:300-338 |
| 法律面专用工具 | `request_document_preferences`：7 类文书（complaint/answer/agency_opinion/legal_opinion/lawyer_letter/contract/judgment+unknown）× 每类 3-4 问**中文预置问卷**（详略/语气/证据呈现/防御强度/反诉/受众/风险倾向/争议解决等），经同一 awaitUserInput 通道 | adapters/tool/builtin-document-preference-tools.js:3-307,309-362 |
| loop 流程 | makeUserInputItem→item 落库→`user_input_requested {inputId,status:'pending',prompt,questions}`→waitForUserInput（abort→resolve cancelled+reject）→item 状态更新→`user_input_resolved`（同字段） | loop/agent-loop.js:4018-4085 |
| item/事件形状 | `UserInputTurnItem {kind:'user_input',inputId,prompt,questions,status:pending/submitted/cancelled}`；`UserInputEvent {inputId,status,prompt?,questions?}`；模型上下文序列化 `[user_input:{status}] {prompt≤800}` | contracts/items.js:31-36,77-82；contracts/events.js:109-121；loop/agent-loop.js:4961-4962 |
| 审批豁免 | GUI 门工具不进审批门（policy auto + isInteractiveGuiGateTool） | adapters/tool/local-tool-host.js:190-196 |

### ① 现在降级到什么程度

**0%**。模型侧零追问工具（user_input/request_user_input/request_document_preferences 均不存在）；user_input_requested/resolved 零发射（契约 kind 在位 types.ts:94-95）；裁决端点 501（http-server.ts:344-345，报告 autoRun#4/#7 实测，含旧拼写路由）；无 user_input item 产出。决策 #9（improvement-log.md:150）明示后置，属**账面干净的整面缺位**，非半成品降级。

### ② 离全量差什么

1. 模型可调的追问工具（依赖 B1/B3 的 MCP 工具层通道才能暴露给 kernel）。
2. userInputGate + 双拼写裁决端点（404/409/400 语义）。
3. 事件对（requested/resolved）+ `kind:'user_input'` item 落库 + SSE 重放。
4. abort→cancelled 传播（turn 中断时 pending 输入必须收敛，防僵尸挂起）。
5. resolution 回填工具输出→对话继续（模型读到 answers 后续写）。
6. request_document_preferences 的 7 类中文问卷（法律面专属，随 B3 工具批）。

### ③ 全量目标深度（验收底册）

- **端点**：`POST /v1/user-inputs/{id}`（+兼容 `/v1/user-input/{id}`）body `{answers:[{id,label,value}]?,cancelled?}` → 200 `{inputId,status,answers?}`；错误码族同上。
- **事件**：`user_input_requested {threadId,turnId,itemId,inputId,status:'pending',prompt,questions[]}` → 壳表单 → `user_input_resolved {…,status:'submitted'|'cancelled'}`。
- **questions 数据形状**：`[{header,id,question,options:[{label,description}]}]`（zod：全部 min(1)，description 无 min）。
- **item**：`kind:'user_input' {inputId,prompt,questions,status}`。
- **行为断言（ROADMAP.md:49 DoD）**：模型追问 → questions[] 壳表单 → 裁决回填 → 对话继续（真模型端到端）；取消路径：cancelled → 工具输出 isError=true、对话不挂起。
- **依赖钉点**：A7 的工具面依赖 B3 MCP 工具通道先行（或 delegate 层注入），排序在 ROADMAP B2（事件/交互面）与 B3（工具面）之间已有声明（B2 行含 A7，工具载体在 B3）——施工时两批联动。

---

## B1 十二法律工具（清单 B1「内置工具 18 个」的法律特有子集）

**报告行**：feature-test-report-0.2.0.md:79 —— ✅具名：清单 B1 具名后置（MCP server 属下一施工步）；现状 fail-closed 白名单模式在位。
**清单行**：feature-checklist.md:30 —— 18 工具名单 + 具名后置（legalwork 18 工具的 MCP local server `tools/mcp-server.ts` 不在本次评审修复范围，属下一施工步）。
**ROADMAP**：ROADMAP.md:21（B3 批）"B1 的 12 个法律特有工具 MCP local server"+ ROADMAP.md:50 DoD"12 个法律特有工具经 MCP 可被内核调用（逐工具最小用例）"。

**【口径差异上报】**「十二」计数存疑：清单 18 工具 = 7 通用（read/bash/edit/write/grep/find/ls）+ **11 个法律特有**（data_compliance/search_skills/load_skill/refresh_skills/install_skill/document_skill_execute/request_document_preferences/resolve_legal_document_template/request_office_fallback/fact_verification_finalize/compress_context）；ROADMAP.md:21 写"12 个"但只列 11 名+「等」。第 12 个指什么（user_input/request_user_input GUI 门？goal/todo/create_plan？officecli？）无档案可证。**施工前必须钉死权威清单**，否则 B3 批 DoD（逐工具最小用例×12）无法对账。本审计按 11 个可证名字立账。

### Kun 原版全量实现（取证：18 工具注册面）

- 注册工厂：`createBuiltinLocalTool(toolName)` switch 覆盖 18 名（adapters/tool/builtin-tools.js:21-59）；`buildBuiltinLocalTools(options)` 按依赖条件装配（data_compliance 需 service、5 个 skill 工具需 skillRuntime、compress_context 需 compactor——builtin-tools.js:67-95）；全量 Record 版 builtin-tools.js:121-142。
- 进程内接线：runtime-factory 组 builtin provider + web + memory + knowledge 工具（runtime-factory.js:221-239），goal/todo GUI 工具另挂（:311-320），MCP providers 增量注册（:334-367）。
- 工具协议：`defineTool({name,description,inputSchema,policy,execute(args,ctx,onUpdate)})`，policy∈{never,auto,on-request}（local-tool-host.js:226-236）。

逐法律工具形状（输入→输出，均实测读到源码）：

| 工具 | 输入 | 输出/行为 | 出处 |
|---|---|---|---|
| data_compliance | `{action:review\|desensitize\|poll, mode:text\|file, text?, file_path?, document_name?, review_type:document\|code?, output_dir?, output_format:md\|docx\|txt?, task_id?}` | 提交合规/脱敏任务或轮询；service 缺位→降级 policy never+error 输出 | builtin-data-compliance-tool.js:94-175 |
| search_skills | `{query, limit?≤100 默认20}` | `{enabled,discoveredSkills,matches:[{id,name,description?,source,legacy,score,reason,triggers}],validationErrors}` | builtin-skill-tools.js:46-90 |
| load_skill | `{skill_id}` | 命中 `{id,name,description?,source,legacy,allowedTools,instructions}`；未命中 `{found:false,message,suggestions≤5}` | builtin-skill-tools.js:92-144 |
| refresh_skills | `{}` | `{refreshed,enabled,roots,discoveredSkills,skillNames,validationErrors}` | builtin-skill-tools.js:17-45 |
| install_skill | （定义于 builtin-skill-tools.js:145 起，本轮未逐行读 execute——不断言细节） | — | builtin-skill-tools.js:145 |
| document_skill_execute | `kind×operation` 合法对（docx:inspect/normalize/page/replace/from-markdown/template-fill；pdf:from-docx；xlsx:inspect/from-json/replace；pptx:inspect/replace；reference:inspect/apply；profile:profiles/apply；legacy:convert）+ content（完整终稿，禁预览/省略）+ outputPath + args[] | 本地 Skill 产 Word/PDF/Excel（不用 bash/Office MCP）；PPT 新建不支持 | builtin-document-skill-tool.js:36-74 |
| request_document_preferences | `{documentType, caseSummary?≤200}` | 7 类中文问卷经 awaitUserInput；返回 `{documentType,label,resolution}` | builtin-document-preference-tools.js:309-362 |
| resolve_legal_document_template | `{documentType:complaint\|answer, query(案由)≤4000}` | 命中 `{matched:true,priority:'embedded-after-user-template',template:{id,name,cause,documentType,content},instruction}`；未命中 `{matched:false,reason,supportedCauses}` | builtin-legal-document-template-tool.js:11-74 |
| request_office_fallback | `{}`（无参） | 资格在（document_skill_execute 记录过真实结构性受限）→ `{granted,scope:'turn',reason,operation,note}`；否则 error ineligible；shouldAdvertise 按资格动态显隐 | builtin-office-fallback-tool.js:4-40 |
| fact_verification_finalize | `{claims:[{statement,verdict:verified\|contradicted\|mixed\|unverified,rationale,evidence:[{title,url,support?}]}], unresolved?[]}` | `{verificationPassed,claimCount,sourceCount,sourceUrls,claims,unresolved}`；校验失败 isError | builtin-fact-verification-tool.js:2-59 |
| compress_context | `{keep_recent 默认4≤20, mode:normal\|aggressive\|force}` | `{replaced_tokens,estimated_cost_savings_usd/cny,mode_used,items_compacted,message}` + compaction_completed 事件 + sessionStore.rewriteItems（真压缩落库） | builtin-compress-context-tool.js:30-110 |

### ① 现在降级到什么程度

**0/11（按"12"口径则 0/12）**。且要害更深一层：**当前模型可调用工具总数 = 0**——每请求 restrictedTools 把 kernel 枚举到的全部 14 个工具（improvement-log.md:137 实测）置 false，白名单正则（pkulaw-/yuandian/qcc-legal-）在 `mcp:{}` 现状下零命中（opencode-runtime.ts:196）；即 18 工具中 7 个通用工具虽由 kernel 生态自带，也被白名单挡死（fail-closed 设计意图，SPEC §5:104）。`tools/mcp-server.ts` 不存在（tools/ 目录仅 brand-scan/verify/integrity-hashes，本轮 ls 实证）；`/v1/runtime/tools` 诊断端点 501（http-server.ts:365）。

**定性**：整面缺位（非降级半成品），但安全姿态正确（fail-closed，白名单模式 probe-approvals 守卫在位）；账面干净（清单具名后置 + ROADMAP B3 排期 + DoD 在案）。风险点唯一：**"12 vs 11"计数口径未钉**（见上）。

### ② 离全量差什么

1. `tools/mcp-server.ts` MCP local server 本体（stdio，注入 opencode.json mcp 段；SPEC §11 落点同此：工具输出 >8000 字符截断/目录类 >100KB 计数摘要）。
2. 11 个法律工具的 execute 逻辑与输入输出 schema（多数可从 Kun 原版照抄/改写：纯函数工具直接搬；service 依赖工具需接现状资源树——data_compliance→/data-compliance 路由族与 vendor 资产、skill 组→resources/skills 93 目录、document_skill_execute→office 运行时、compress_context→kernel session 语义翻译）。
3. 与 kernel 的注册/发现链：opencode.json mcp 段写入 + tool.ids() 可见 + 白名单正则放行表从"前缀猜测"改为**具名放行清单**（现正则 pkulaw-/yuandian/qcc-legal- 与 18 工具名不匹配——施工后白名单必须同步改，否则工具注册了仍被拒）。
4. 审批门联动（B2 先行：工具执行受门控，policy 字段随工具定义）。
5. `/v1/runtime/tools` 诊断端点实装（现 501）。
6. B4（tool_catalog_changed+指纹）随动。

### ③ 全量目标深度（验收底册）

- **通道**：opencode.json `mcp` 段含 local server 条目（stdio command）；kernel `tool.ids()` 实测列出全部法律工具名；delegate 白名单对每个工具名放行（放行表=具名清单，非前缀猜测）。
- **逐工具最小用例**（ROADMAP.md:50 DoD）：每个工具一条"模型真实调用→输出形状断言"用例，形状按上表逐字段（例：load_skill 未命中必须含 suggestions≤5；fact_verification_finalize 校验失败必须 isError；request_office_fallback 无资格必须 error ineligible）。
- **护栏断言**（SPEC §11，随 mcp-server.ts 落）：>8000 字符输出截断（头 4000+尾 1000+省略标注）；>100KB 清单降计数摘要。
- **依赖钉点**：data_compliance 与 /data-compliance/* 501 族（I1）同批；skill 组与 D2/D3 依赖关系按 ROADMAP B4；compress_context 在 opencode session 架构下的"压缩"语义需重定义（kernel 自管上下文）——**翻译方案施工前钉死**。
- **账实钉点**：B3 批开工前把"12"的权威清单写进 feature-checklist B1 行（列名+计数一致），清除 ROADMAP「等」字。

---

## B5 MCP 注册与 pkulaw 联动

**报告行**：feature-test-report-0.2.0.md:83 —— ✅具名：清单 B5 具名后置（与 B1 同批）；opencode.json mcp 段空 `{}` 为既定现状。
**清单行**：feature-checklist.md:34 —— 全量口径 = runtime 侧 MCP providers 注册（250ms 异步）+ pkulaw 法律调研 prompt 联动（命中同步等待 30s）；officecli 直连注入（§11 继承项）同批后置。

### Kun 原版全量实现（取证）

| 面 | 原版事实 | 出处 |
|---|---|---|
| MCP 客户端 | 官方 `@modelcontextprotocol/sdk` Client；三 transport（stdio/SSE/streamable-http）；MCP_STARTUP_TIMEOUT 30s / STDIO 60s；per-server `Promise.allSettled` 并连，失败→diagnostic 不炸主流程 | adapters/tool/mcp-tool-provider.js:1-120 |
| 250ms 异步注册 | `setTimeout(startMcpInitialization, 250).unref()`——启动不阻塞；增量模式（search.enabled=false 时）每 server settle 即 `registry.registerProvider`（onServerSettled） | server/runtime-factory.js:330-367 |
| pkulaw prompt 联动 | `toolHost.listTools(context)` 取 turn.prompt，`shouldAwaitPkulawMcpInitialization`（/北大法宝\|PKULaw\|法律调研\|多源调研/i 且有 enabled `pkulaw*` server）→ `waitForAtMost(初始化 promise, 30_000)`——命中调研提示词时同步等 pkulaw 就绪（最多 30s） | server/runtime-factory.js:371-387, 556-563, 588-605 |
| pkulaw 兜底鉴权 | 9 个 apim-gateway.pkulaw.com endpoint 白名单；bundled token（`pkulaw-fallback.auth` 文件，env `JUSCITE_PKULAW_FALLBACK_TOKEN` 覆盖；不落诊断/渲染端）；用户 token 优先、fallback 次之的连接候选序列 | adapters/tool/pkulaw-fallback-auth.js:4-118 |
| server 配置形状 | `McpServerConfig {enabled,transport:stdio\|sse\|streamable-http,command?,args[],url?,headers{},env{},trustScope:'workspace',trustedWorkspaceRoots[],timeoutMs:30000}`；`McpCapabilityConfig {servers{},search{enabled,mode:auto,autoThresholdToolCount:24,topKDefault:5,topKMax:10,minScore:0.15,bm25{k1:1.2,b:0.75}},primaryLegalSource?:pkulaw\|yuandian\|wk}` | contracts/capabilities.js:76-90,127-137,60-67 |
| 工具检索目录 | BM25 目录（mcp-tool-search），auto 阈值 24 工具，topK 5/10，minScore 0.15 | adapters/tool/mcp-tool-search.js（存在性+参数经 capabilities.js:55-67 与 runtime-factory.js:275-281 证） |
| capabilities 面 | `mcp {…state, configuredServers, connectedServers, toolCount, lastError?, search{enabled,mode,active,indexedToolCount,advertisedToolCount}}` | contracts/capabilities.js:262-272 |
| 调研工作流 | 提示词模式 `请对以下法律问题进行多源调研：`/`最终报告必须作为最后一条独立回复`；调研规划≥3 条编号项；成稿≥300 字+≥4 节（结论/法律依据/案例/分析/来源）；pkulaw/元典 tool 结果=一手证据 | loop/legal-research-workflow.js:1-39 |
| 首选源指引 | primaryLegalSource 注入系统级指引（首选→鉴权/配额失败换源→双源皆败走 web_search 并标注"未经权威数据库核实"） | loop/agent-loop.js:5041-5058 |

### ① 现在降级到什么程度

**0%**。`mcp: {}`（opencode-runtime.ts:196，唯一写入点 writeConfig，无任何 server 注册代码）；无 250ms 异步初始化、无 prompt 命中同步等待、无 pkulaw 兜底 token 机制；capabilities.mcp = `{status:'unavailable',enabled:false}`（http-server.ts:193，probe-approvals:74-79 断言如实）。J2 pkulaw 面只剩壳侧 open-console/auto-claim 标记（报告 :155，真实 claim=人工项）。白名单正则（pkulaw-/yuandian/qcc-legal-）是"接入即放行"的预留钩子——在位但无 server 可接。

**定性**：整面空白、账面干净（清单具名+ROADMAP B3 同批 B1）。**架构翻译未决**是最大悬置：Kun 原版是**进程内 SDK client**（runtime 自己连 MCP server、自己管注册/检索/审批）；新架构是 **opencode kernel 管 MCP**（mcp 段写进 opencode.json，kernel 拉起 server）。"250ms 异步注册""pkulaw 30s 同步等待"两条原版语义在 kernel 管理模式下如何等价落位（kernel 自身 server 启动节奏不受 runtime 控制；等待语义可能翻译为"turn 提交前探 mcp server ready"或工具首调超时）——SPEC 未答，施工前须钉。

### ② 离全量差什么

1. opencode.json mcp 段注入通道（现 writeConfig 硬编码 `mcp:{}`；需要 server 清单来源：配置文件/env/资源树探测）。
2. B1 的 `tools/mcp-server.ts` local server（B5 与 B1 同批，同一通道的正反两端）。
3. officecli 直连注入（§11 继承项：opencode.json mcp 段挂 vendor/officecli 二进制 `mcp` 子命令，spec-shim-runtime.md:179-180）+ filesystem MCP（壳已带 node-entry，H4 在位——报告 :141）。
4. pkulaw prompt 联动的等价语义（命中→等待就绪≤30s）在 kernel 架构下的落位方案。
5. pkulaw 兜底鉴权（bundled token 机制是否随新架构保留/改由 kernel headers 配置——涉凭据红线，需业主定）。
6. capabilities.mcp 从 unavailable 翻转为如实（configuredServers/connectedServers/toolCount）。
7. J2 联动面（壳 open-console/auto-claim 与 runtime mcp server 配置的贯通）。

### ③ 全量目标深度（验收底册）

- **配置形状**：opencode.json `mcp` 段每 server 一条（stdio: `{type,command,args,env}` / http: `{type,url,headers}`——以 kernel 1.19.5 实际 schema 为准，施工前实证）；officecli 条目挂 vendor 二进制。
- **注册断言**：kernel `tool.ids()` 列出 B1 法律工具+officecli 工具；delegate 白名单放行表同步命中。
- **联动断言（ROADMAP.md:50 DoD）**：prompt 含「北大法宝/PKULaw/法律调研/多源调研」→ 首次工具可见性等待≤30s 实测（等价语义按钉死的翻译方案验收，须在 SPEC §5 补映射行）。
- **capabilities**：`mcp {status,enabled,configuredServers,connectedServers,toolCount,lastError?,search{…}}`（形状对齐 Kun contracts/capabilities.js:262-272，shell 消费端为准）。
- **凭据红线**：任何 pkulaw token 不进 opencode.json 明文/日志/诊断（对齐 Kun redactSecretText 语义；bundled fallback 机制去留由业主裁定）。

---

## C1 记忆

**报告行**：feature-test-report-0.2.0.md:90 —— ✅具名：决策 #9 后置；/v1/memory 五路由 501 具名 stub + capabilities.memory 如实 unavailable（autoRun#4/#7）。
**清单行**：feature-checklist.md:41 —— 全量口径 = `/v1/memory CRUD + diagnostics；Scope/Category`。
**ROADMAP**：ROADMAP.md:23（B5 批：C1 记忆 FileMemoryStore 照抄）+ :54 DoD（记忆 CRUD + diagnostics + 跨会话召回实测）。

### Kun 原版全量实现（取证）

| 面 | 原版事实 | 出处 |
|---|---|---|
| 端点×5 | `GET /v1/memory`（过滤 scope/category/state/workspace/project/include_deleted/query + limit≤500/offset → `{memories[],total}`）；`POST /v1/memory`→201 `{memory}`；`PATCH /v1/memory/{id}`→`{memory}`；`DELETE /v1/memory/{id}`（软删→`{memory}`；`?permanent=true`→purge `{id,purged:true}`；未软删先 purge→409）；`GET /v1/memory/diagnostics` | server/routes/memory.js:6-81 |
| 记录形状 | `MemoryRecord {id,content,scope:user\|workspace\|project,category:profile\|preference\|workflow\|project\|interest\|matter\|other,recallPolicy:always\|relevant,captureSource:automatic\|explicit\|confirmed\|manual\|legacy,workspace?,project?,sourceThreadId?,sourceTurnId?,origin:manual\|agent\|learning-iteration\|legacy,sourceIterationId?,evidence:[{sourceKey,note?}]≤20,tags[],confidence:0-1,createdAt,updatedAt,disabledAt?,deletedAt?}`（strict） | contracts/memory.js:26-46 |
| 存储 | FileMemoryStore：每记录一 JSON 文件；atomicWrite+chmod 600；rootDir chmod 700；id 正则 `^[A-Za-z0-9._-]{1,200}$`；损坏文件静默跳过 | memory/memory-store.js:182-196,6-11 |
| 捕获策略 | 秘密模式（私钥/Bearer/api-key/密码/验证码等 5 类正则）→reject（422/400 validation）；automatic 捕获限 4 类（profile/preference/workflow/project）+confidence≥0.8+敏感标识（手机号/银行卡/身份证/邮箱/案号/当事人…）→confirmation_required（409） | memory/memory-policy.js:1-82；server/routes/memory.js:85-96 |
| 去重/复活 | 同 scope+同 workspace/project+同 normalize(content) 视为同条：合并 evidence(≤20)/tags/confidence(max)；曾删除+automatic→confirmation_required | memory/memory-store.js:17-44,226-240 |
| 软删/恢复 | delete=tombstone（deletedAt）；update `{disabled:bool}`/`{restore:true}`；purge 需先软删 | memory/memory-store.js:54-101 |
| 检索/注入 | `retrieve({query,workspace,project,limit≤maxInjectedRecords 默认8})`：always 类 60% 配额（confidence→updatedAt→id 确定性排序）+ relevant 类评分（整串命中 4 分+token 1/1.5 分；token=拉丁 2+位/汉字 bigram/Intl.Segmenter zh-CN）；**turn 内缓存一次防注入漂移**（前缀缓存保护）；注入格式 `Relevant long-term memories for this turn:\n- [{id}] ({scope}) {content}` | memory/memory-store.js:125-152,249-283；loop/agent-loop.js:4570-4586,5030-5039；contracts/capabilities.js:171-174 |
| 模型工具 | `memory_search`/`memory_create`/`memory_update`/`memory_delete` 四工具（provider kind 'memory'） | adapters/tool/memory-tool-provider.js:4-230 |
| 诊断 | `{enabled,rootDir,activeCount,tombstoneCount,lastInjectedIds[]}`（store 缺位时全零形状） | server/routes/memory.js:77-81；memory/memory-store.js:153-162 |

### ① 现在降级到什么程度

**0%**。五路由 501（http-server.ts:353-357，autoRun#4/#7 实测）；无 FileMemoryStore、无捕获策略、无检索注入、无 memory_* 模型工具；capabilities.memory unavailable（http-server.ts:191，probe-approvals 断言）。跨会话记忆能力完全缺失。决策 #9 后置，账面干净（清单+ROADMAP B5 批"FileMemoryStore 照抄"路线已定，无架构争议——存储/端点/策略三件均可近乎照抄）。

### ② 离全量差什么

1. 五端点实现（含 404/409/400 语义、permanent purge 前置条件、201 状态码）。
2. FileMemoryStore + memory-policy 照抄（含原子写/chmod/去重复活/confirmation_required）。
3. **注入通道的架构翻译**（唯一决策点）：Kun 在自家模型请求组装层注入 memory 指令；新架构下对话经 opencode kernel——记忆注入须改为 turn prompt 前缀拼装（delegate 层）或 system 层（须实证 kernel 可注入面），**翻译方案施工前钉死并进 SPEC**。
4. memory_* 四模型工具（依赖 B1/B3 MCP 工具通道）。
5. capabilities.memory 翻转如实（`{…state,scopes,maxInjectedRecords}`，对齐 capabilities.js:300-303）。
6. lastInjectedIds 语义随注入通道落位。

### ③ 全量目标深度（验收底册）

- **端点/状态码**：GET 列表（过滤+分页 `{memories,total}`）；POST 201；PATCH 200；DELETE 软删 / `?permanent=true` purge；未删先 purge→409 conflict；secret 内容→400 validation；automatic+低置信/敏感标识→409 confirmation_required；diagnostics→`{enabled,rootDir,activeCount,tombstoneCount,lastInjectedIds}`。
- **数据形状**：MemoryRecord 全字段 strict（上表）；scope 上下文校验（workspace 域必带 workspace、project 域必带 project）。
- **存储形状**：dataDir 下 memory 根目录，每 id 一 JSON，0600/0700 权限，id 白名单正则。
- **召回断言（ROADMAP.md:54 DoD）**：会话 A 写入记忆 → 新线程相关提问 → 注入可观测（prompt 含 `[{mem_id}] ({scope})` 行或等价翻译通道）→ diagnostics.lastInjectedIds 更新 → 模型回答体现记忆内容（跨会话召回端到端）。
- **策略断言**：含 API key/密码的 content 创建被拒；automatic+confidence<0.8 →409；同内容重复创建合并不新增。

---

## 汇总表

| 项 | 现状降级程度 | 离全量的关键缺口 | 全量验收锚点 |
|---|---|---|---|
| A6 审批交互完整版 | 交互式审批 0%；替代=fail-closed 白名单（真实有效但语义不可"审批后放行"） | delegate 层拦截点（1.19.5 permission 考古或自家工具执行器门）+gate+端点+事件/item+policy 矩阵 | 卡片→裁决→放行/拒绝两路实测；白名单保留为兜底 |
| A7 用户输入追问 | 0%（决策 #9 干净后置） | 追问工具（依赖 B3 通道）+gate+双拼写端点+事件对+abort→cancelled+回填续谈 | 模型追问→表单→回填→对话继续；取消不挂起 |
| B1 十二法律工具 | 0/11 可用（且当前模型工具总数=0，白名单挡死一切） | tools/mcp-server.ts+11 工具实现+注册/放行链+审批联动+/v1/runtime/tools；**"12 vs 11"计数须先钉** | 逐工具最小用例（输出形状逐字段）+§11 截断护栏 |
| B5 MCP 注册与 pkulaw 联动 | 0%（mcp:{} 唯一写入点；正则钩子预留无 server 可接） | mcp 段注入通道+officecli/filesystem 注入+250ms/30s 语义的 kernel 架构翻译+兜底 token 去留（业主） | tool.ids() 可见+调研 prompt 命中≤30s 等待+capabilities.mcp 如实 |
| C1 记忆 | 0%（决策 #9 干净后置） | 五端点+FileMemoryStore/策略照抄+**注入通道翻译（唯一决策点）**+memory_* 工具 | CRUD+diagnostics+跨会话召回端到端+策略拒绝断言 |

**跨项施工顺序约束**（与 ROADMAP 一致的补充钉点）：A6 的拦截落位与 B1/B3 的工具执行器是同一决策（审批门做在哪层）；A7 的工具载体、C1 的 memory_* 工具都依赖 B3 MCP 通道；B5 的 250ms/30s 语义翻译依赖 kernel mcp 面考古。建议 B2 开工前先出一份「审批/工具执行层归属」钉板（≤1 页），避免三批各自发明。

**上报事项**：①B1"十二法律工具"计数与名单不符（11 名+等），施工前钉死权威清单；②B5 pkulaw 兜底 token 机制去留涉凭据红线，需业主裁定；③capabilities.tools 现报 `{status:'available',enabled:true}`（http-server.ts:186）而实际零工具可调——措辞是否算"如实"待业主裁定（available 指工具面而非工具数，两可）。
