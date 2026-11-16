# 考古报告 01：juscite-Kun版 壳与 runtime（2026-11-14，只读考古）

> 来源现场：`D:\Codex\1.法律工作区\juscite工作区\juscite-Kun版`。报告为事实记录，
> 允许出现原产品名（legalwork 等）作为历史引用；交付物（代码/打包/品牌）零旧名。

**总体架构**：Electron 壳（`out/main/index.cjs`，22259 行 esbuild bundle）按需 spawn 一个内层 HTTP/SSE runtime（`<ROOT>\juscite\dist`，纯 Node ESM），壳自己还常驻两个本地 HTTP 服务：Claw IM webhook（8787）和微信 iLink bridge（18790）。**所有 IM 通道代码 100% 在壳 bundle 内，内层 runtime 无任何 IM 依赖（grep dingtalk|wecom|qq|lark|feishu|weixin 在 `juscite/dist` 零命中，已实测）。**

---

## 1. 壳主进程（`<ROOT>\out\main\index.cjs`）

### 1.1 spawn 内层 runtime

**可执行体解析** `resolveJusciteExecutable`（index.cjs:2484-2536）：
- 用户设置了 `binaryPath`：目录→`<dir>/dist/cli/serve-entry.js`；`.js/.cjs/.mjs`→直接跑；win 下 `.bat/.cmd`→`cmd.exe /d /s /c`；其他→当作独立可执行文件。
- 未设置：按 `DIST_ENTRY_CANDIDATES`（index.cjs:2460-2463）顺序找 `juscite/dist/cli/serve-entry.js` → `juscite/dist/cli/serve.js`，命中即用 `process.execPath`（Electron 二进制 + `ELECTRON_RUN_AS_NODE=1`）执行。

**命令行参数** `buildJusciteServeArgs`（index.cjs:2537-2560）：
```
<electron> juscite/dist/cli/serve-entry.js \
  --host 127.0.0.1 --port <port> --data-dir <dataDir> \
  --auth-mode <api_key|chatgpt> [--codex-binary <path>] \
  [--base-url <url>] [--endpoint-format <chat_completions|responses|messages>] \
  --model <model> --approval-policy <policy> --sandbox-mode <mode> \
  --token-economy-mode true|false [--insecure]
```
- 默认端口 `DEFAULT_JUSCITE_PORT = 8899`（index.cjs:144）；默认 dataDir `~/.juscite/juscite`（:133）；被占用时 fallback 端口向上搜 50 个（`findAvailableJuscitePort`，:6852-6859）。
- spawn 处（index.cjs:6250-6256）：`stdio:["ignore","pipe","pipe"], detached:false, windowsHide:true`。

**子进程 env**（index.cjs:6213-6248）：
- `ELECTRON_RUN_AS_NODE=1`、`PYTHONDONTWRITEBYTECODE=1`
- `PATH` 前插 officecli vendor 目录（`buildBundledOfficeCliPath` :6436）
- **auth 相关**：`JUSCITE_RUNTIME_TOKEN`（:6220）、`JUSCITE_AUTH_MODE`、`JUSCITE_CODEX_BINARY`、`JUSCITE_CODEX_HOME=<userData>/codex-auth`（:6224-6225）
- **模型相关**：`JUSCITE_API_KEY`、`JUSCITE_BASE_URL`、`JUSCITE_MODEL`、`DEEPSEEK_API_KEY`、`KIMI_API_KEY`（:6235-6247）；chatgpt 模式注入系统代理 env（`resolveCodexRuntimeProxyEnv` :6208）
- **OCR/合规**：`JUSCITE_COMPLIANCE_WEB_ROOT=<root>/vendor/data-compliance-review-codex/data-compliance-web`（:6182,6226）、`JUSCITE_OCR_AGENT_PATH`（:6184,6238）、`JUSCITE_OCR_PYTHON`、`JUSCITE_OFFICE_PYTHON`、`COMPLIANCEAI_PYTHON`、`JUSCITE_BUNDLED_COMPLIANCE_*`；打包态另注入 `JUSCITE_COMPLIANCE_BUNDLE_ENABLED=1` + COS 桶地址（:6230-6234）
- runtime 侧读取位置：`juscite\dist\cli\serve.js:43-128`

**就绪握手**（waitForJusciteStartup，index.cjs:6877-6954）：
- 双通道：① stdout 出现 `JUSCITE_READY ` 前缀（:5873）后跟一行 JSON，校验 `{service:'juscite',mode:'serve',port:number}`（:6919）；② 每 500ms 探 `GET /health`（:5875, 6892）。超时 12 秒（:5874）。health 响应体须为 `{status:'ok',service:'juscite',mode:'serve'}`（`isJusciteHealthResponseBody` :3167-3177）。runtime 侧打印该行于 `serve-entry.js:41`。
- 启动后每 15 秒 watchdog（:6049-6113）：连 3 次 `/health` 失败（每次 4s 超时）→ SIGTERM，4 秒后 SIGKILL，同端口自动重启。

### 1.2 auth 握手

- token 来源：settings 的 `agents.juscite.runtimeToken`（**用户手填，壳不自动生成**；默认 `""`，index.cjs:157/184）。
- 传递方式两条：
  1. env：子进程 env `JUSCITE_RUNTIME_TOKEN`（:6220）→ serve.js:62 读入。
  2. HTTP header：壳侧每个请求统一加 `Authorization: Bearer <token>`（`runtimeAuthHeaders` :7013-7020）。**无 query/文件传 token**。
- token 为空 ⇒ `isJusciteRuntimeInsecure`（:437-439）⇒ 子进程带 `--insecure` 启动，runtime 端 `server/auth.js:8-12` 直接放行（`isAuthorized = insecure || bearer===expected`）。
- runtime 的 `/health` 无需鉴权（routes/index.js:53）。

### 1.3 runtime 状态错误码触发条件（ensureJusciteRuntime，index.cjs:21602-21720）

| 错误码 | 触发条件 | 位置 |
|---|---|---|
| `runtime_offline` | health 不通 且 `autoStart=false` | :21647-21652 |
| `missing_model_auth` | 未配 apiKey 且非 chatgpt 模式 | :21641-21646 |
| `runtime_config_mismatch` | health 正常但 `/v1/runtime/info` 的 model 与期望不符，或 identity 校验失败 | :21613-21631 |
| `runtime_unhealthy` | 已发起启动但 20 秒内 `/health` 仍未通过 | :21690-21696, :21709-21715 |
| `runtime_auth_required` | `/v1/threads?limit=1` 探测返回 401 且 message 命中 `/bearer token required/i` | :21470-21476 |
| `runtime_port_conflict` | 错误码常量（:2209-2214）；实际冲突流程为 `reclaimJuscitePort` 失败 → 换 fallback 端口重启 | :21664-21702 |

其他：`recoverUnhealthyOwnedRuntime`（:21094-21098）——壳自己 spawn 的子进程 health 失败即杀掉重启。线程 API 探测用 `GET /v1/threads?limit=1`（:21461），identity 探测用 `GET /v1/runtime/info`（:21495）。

### 1.4 壳→runtime 全部 HTTP/SSE 调用清单

**端点模板常量**（index.cjs:12476-12521）与渲染器允许的 method 白名单 `ENDPOINTS`（:12577-12619，`runtime:request` IPC 校验用）：

| 路径 | 方法 | 功能 |
|---|---|---|
| `/health` | GET | 健康探测 |
| `/v1/runtime/info` | GET | runtime 身份/能力清单 |
| `/v1/runtime/tools` | GET | 工具诊断 |
| `/v1/skills` | GET | 技能列表 |
| `/v1/attachments`、`/v1/attachments/from-file` | POST | 附件上传（base64 / 本地路径） |
| `/v1/attachments/diagnostics`、`/v1/attachments/{id}`、`/{id}/content` | GET | 附件诊断/元数据/内容 |
| `/v1/memory` | GET/POST | 记忆列表/新建 |
| `/v1/memory/diagnostics` | GET | 记忆诊断 |
| `/v1/memory/{id}` | PATCH/DELETE | 记忆更新/删除 |
| `/v1/knowledge/sync|search|agent-sources|retrieve|diagnostics|tree` | POST/GET | 知识库同步/搜索/agent源/检索/诊断/树 |
| `/v1/knowledge/folder|file|file/extract-text|file/absolute-path|move|classify` | POST/GET/DELETE | 知识库文件管理 |
| `/v1/threads` | GET/POST | 会话列表/创建（IM :8084、Schedule :9942、GUI :11289 均走此入口） |
| `/v1/threads/{id}` | GET/PATCH/DELETE | 会话详情(轮询取结果 :8221)/改名/删除 |
| `/v1/threads/{id}/fork|goal|todos|compact|review` | POST/GET/DELETE | 分叉/目标/待办/压缩/review |
| `/v1/threads/{id}/turns` | POST | 发起 turn（IM :8146, Schedule :9963, GUI :11223） |
| `/v1/threads/{id}/turns/{turn}` | GET | turn 详情 |
| `/v1/threads/{id}/turns/{turn}/steer` `…/interrupt` | POST | 转向/打断（IM 打断 :8190） |
| `/v1/threads/{id}/events` | GET(SSE) | 事件流（壳代理给渲染器） |
| `/v1/approvals/{id}`、`/v1/user-inputs/{id}`（兼容 `/v1/user-input/{id}`） | POST | 审批/用户输入裁决 |
| `/v1/sessions/{id}/resume-thread` | POST | 会话恢复 |
| `/v1/usage` | GET | 用量统计 |
| `/v1/model/generate`、`/data-compliance/*` | POST/GET/DELETE | 内部模型直调/数据合规 |

**壳→SSE 代理**（registerRuntimeSseIpc，index.cjs:19955-20148）：IPC `runtime:sse:start {threadId,sinceSeq,streamId}` → `fetch GET /v1/threads/:id/events?since_seq=N` + `Last-Event-ID` 头（:20003-20012）；首包超时 15s、重连退避 750ms→5s、最多 60 次；事件按 16ms/60 条批量推 `runtime:sse-event`，相邻 delta 合并（:19787-19810）；结束推 `runtime:sse-end`，错误推 `runtime:sse-error`；4xx（除 408/429）立即终止（:19930）。

### 1.5 IPC 通道清单（preload↔main）

`out/preload/index.cjs`（186 行）通过 `contextBridge.exposeInMainWorld("dsGui", api)` 暴露（:186）：

- **设置/运行时**：`settings:get/set`；`runtime:request`（白名单端点代理 :8）；`runtime:reconnect`；`runtime:sse:start/stop`；`app:version`
- **Codex 登录**：`codex:auth-status/auth-login/auth-logout`
- **数据合规**：`data-compliance:status/install/request/submit/download-file` + 推送 `data-compliance:install-progress`
- **上游模型**：`upstream:models`、`upstream:models-for-endpoint`
- **Claw IM/调度/学习迭代**：`claw:status/task:run/channel:mirror/channel:mirror-to-feishu/task:create-from-text/im-install:qrcode/im-install:poll` + 推送 `claw:channel-activity`；`schedule:status/task:run/task:create-from-text`；`learning-iteration:status/list/get/queue/cancel/rollback`
- **技能**：`skill:list/read-file/save-file/import/open-root`；`skillhub:list/install`
- **文件工作区**：`workspace:pick-directory`；`file:list-workspace-directory/resolve-workspace/read-workspace/read-workspace-binary/read-workspace-image/write-workspace/create-workspace/create-workspace-directory/save-workspace-clipboard-image/rename-workspace-entry/delete-workspace-entry/watch-workspace/unwatch-workspace` + 推送 `file:workspace-changed`；`clipboard:read-image`
- **文档/写作**：`write:export/copy-rich-text/inline-completion`(+debug)；`document:export-markdown/generate/material:extract`；`legal-research:export-word`；`templates:list/save/save-source/delete/learn/generate`；`history:list/get/save/delete/clear`
- **Git/编辑器**：`git:branches/switch-branch/create-and-switch-branch`；`editor:list/open-path`
- **配置文件**：`deepseek:config:read/write/open-dir`；`mcp:install-optional-package`
- **外部打开**：`shell:open-external/open-path`；`knowledge:open-file/upload-file`；`desktop:command`
- **知识源登录**：`ima:auth-status/login/relogin/logout/refresh`、`ima:get-config/get-mcp-config`；`pkulaw:open-console/claim-token/auto-claim-state/auto-claim-set`；`yuandian/wk/tyc/qcc:open-console`
- **更新/日志/通知**：`gui:update-state/check/download/install` + 推送；`notification:turn-complete`；`log:error/get-path/open-dir`

main 侧注册位置：index.cjs:17679 起（settings/runtime/codex/upstream）、:18176 起（data-compliance/claw/schedule/learning）、:18486 起（workspace/skill/file）、:18959 起（templates/ima/console）、:19955 起（SSE）。

---

## 2. 内层 runtime（`<ROOT>\juscite\dist`）

### 2.1 HTTP 路由全表（`server/routes/index.js:51-463` + `server/router.js`）

Router 支持 `:param` 段匹配、按注册顺序首个命中（router.js:7-43）。除 `/health` 外每条都先 `authorize`（:464-466）。runtime 独有、壳未代理的：

| 路径 | 方法 | 功能 |
|---|---|---|
| `/health` | GET | 无鉴权健康 JSON |
| `/v1/skills/refresh` | POST | 刷新技能发现（:69） |
| `/v1/skills/install` | POST | 从路径安装技能（:74） |
| `/v1/workspace/status` | GET | 工作区 git 状态（:199） |
| `/v1/model/generate` | POST | 工具无关内部模型直调，maxTokens≤8192（:357-396） |
| `/data-compliance/*` | GET/POST/DELETE | 数据合规任务服务（:398-461） |
| `/v1/user-input/:id` | POST | 旧拼写兼容（:334） |

### 2.2 SSE 事件全清单（`server/sse.js` + `contracts/events.js`）

- 编码：`id: <seq>\nevent: <kind>\ndata: <完整事件JSON>`（sse.js:2）；15 秒 heartbeat（routes/events.js:54-68）；断线重放 `since_seq`（query 优先，`Last-Event-ID` 兜底 :13-15），先回放 `sessionStore.loadEventsSince` 再订阅 eventBus（:40-53）。
- 事件基座：`{seq, timestamp, threadId, turnId?, itemId?, child?{...}}`（events.js:57-71）。
- **32 种 kind**（contracts/events.js:9-42）：
  - item 类：`item_created/item_updated/item_completed/assistant_text_delta/assistant_reasoning_delta/tool_call_started/tool_call_finished`（:72-83）
  - thread：`thread_created/thread_updated`（:84-88）
  - turn：`turn_started/turn_completed/turn_failed/turn_aborted/turn_steered`（:89-100）
  - 审批：`approval_requested/approval_resolved`（approvalId,toolName,status,summary :101-107）
  - 用户输入：`user_input_requested/user_input_resolved`（inputId,status,questions[] :108-122）
  - 工具流控：`tool_call_ready`（:123-128）、`tool_result_upload_wait`（:129-133）、`tool_storm_suppressed`（:134-139）、`tool_catalog_changed`（:140-147）
  - 压缩：`compaction_started/completed`（:148-156）
  - 目标/待办：`goal_updated/goal_cleared`（:157-161）、`todos_updated/todos_cleared`（:162-166）
  - 流水线：`pipeline_stage`（setup/pre_start/post_start/input_received/input_cached/input_routed/input_compressed/input_remembered/pre_send/post_send/prefix_stability_warning/response_received :43-56,172-177）
  - 其他：`usage`（:167-171）、`error`（:178-182）、`heartbeat`（:183-185）

### 2.3 auth（`server/auth.js`）

13 行：`bearerToken(headers)` 解析 `Authorization: Bearer x`；`isAuthorized = insecure || (expectedToken 非空 && bearer===expectedToken)`（auth.js:8-12）。

### 2.4 turn 生命周期

1. `POST /v1/threads/:id/turns`（routes/index.js:266-272）→ `TurnService.startTurn`（services/turn-service.js:17-68）：建 turn + `item_user`（id=`item_<turnId>_user`）→ 发 `turn_started`、`item_created` → 返回 `{threadId,turnId,userMessageItemId}`（contracts/turns.js:99-103）→ `runtime.runTurn(threadId,turnId)`。
2. `AgentLoop.runTurn`（loop/agent-loop.js:1605-1656）：pipeline_stage `setup→pre_start→post_start` → 多步循环：组模型请求（system prompt 固定前缀+历史+工具目录）→ 消费流 chunk：`assistant_text_delta`/`assistant_reasoning_delta`（:3096,3132）；工具调用先 `tool_call_ready`；审批 `approval_requested`（:3775，等 `POST /v1/approvals/:id`）；用户输入 `user_input_requested/resolved`（:4028,4043）；工具执行 `tool_call_started/finished`；`usage`（:3231,4279）；`tool_catalog_changed`（:4334）；`compaction_completed`（:4152）。
3. 结束 `finishTurn`（turn-service.js:168-195）：收敛 open item（approval→expired、user_input→cancelled :307-318）→ 发 `turn_completed/failed/aborted`（:181-186）。interrupt（:78-103）发 `turn_aborted` + 可选 discard。steer（:69-77）入队 + `turn_steered`。

---

## 3. contracts/ 全模块关键接口

| 模块 | 关键接口 |
|---|---|
| `policy.js` | ApprovalPolicy=`on-request|untrusted|never|auto|suggest`(默认 auto)；SandboxMode=`read-only|workspace-write|danger-full-access|external-sandbox`（:2-18） |
| `threads.js` | ThreadStatus/Mode(agent|plan)/Relation(primary|fork|side)；ThreadGoal(6 态,tokenBudget)；ThreadTodoList(≤200、in_progress≤1 :56-66)；CreateThreadRequest(:112-121)；ForkThreadRequest(:129-134) |
| `turns.js` | TurnStatus=queued|running|completed|failed|aborted；TurnSchema(steering[]、attachmentIds、activeSkillIds、toolCatalogFingerprint、guiPlan :44-72)；StartTurnRequest(prompt,displayText,model,reasoningEffort,mode,attachments,guiPlan :73-98)；Steer/Interrupt/Compact |
| `items.js` | TurnItem 10 种：`user_message`、`assistant_text`、`assistant_reasoning`(+signature :50-52)、`tool_call`(toolKind=tool_call|command_execution|file_change)、`tool_result`、`approval`、`user_input`、`compaction`、`review`、`error`（:104-115） |
| `events.js` | 见 2.2 |
| `approvals.js` | ApprovalDecisionRequest{decision:allow|deny,reason?}；Response{approvalId,decision,status:allowed|denied|expired} |
| `errors.js` | 17 个稳定错误码（:10-28），body={code,message,details?} |
| `capabilities.js` | contractVersion=1；能力 {status:available|disabled|unavailable}；MCP 配置（transport stdio|streamable-http|sse、search 参数 :50-75）；Web/Skills/Subagents/Attachments/Memory + RuntimeCapabilityManifest（reasoning.requestProtocol 6 种 :15-22） |
| `memory.js` | Scope=user|workspace|project；Category 7 类；RecallPolicy；MemoryRecord/Create/Update/Diagnostics |
| `knowledge.js` | KnowledgeLayer L1-L5；EdgeRelation 7 种；Document/Chunk/SearchHit/Sync(max 50,000 文件 :79)/Tree/Move/Classify |
| `knowledge-retrieval.js` | KnowledgeMeta；KnowledgeContextRecord(含 GB/T 7714 citation :62)；KnowledgeRetrievalResult；LegalSearchResult(sourceType/authority) |
| `attachments.js` | AttachmentMetadata(hash,尺寸,textFallback)；Upload(base64 或 sourcePath :24-39) |
| `review.js` | ReviewTarget=uncommittedChanges|baseBranch|commit|custom；ReviewOutput(findings[].confidenceScore/priority 0-3 :17-22) |
| `runtime-info.js` | RuntimeInfoResponse{host,port,dataDir,configPath?,model?,approvalPolicy?,sandboxMode?,tokenEconomyMode?,insecure?,startedAt,pid?,capabilities}.strict |
| `model-endpoint-format.js` | `chat_completions|responses|messages`，normalizeModelEndpointFormat 接受 14 种别名（:3-28） |
| `usage.js` | UsageSnapshot(promptTokens/completionTokens/cacheHit/Rate/turns/costUsd/costCny 等)；Daily/Thread/Model 分组（370 天上限） |
| `workspace.js` | WorkspaceStatus{path,exists,isGitRepository,branch,headSha,isDirty,fileChangeCount,checkedAt} |

---

## 4. adapters/model/：模型客户端与公共接口（opencode 委托 adapter 的对齐面）

**工厂**（`server/runtime-factory.js:605-621` `createModelClient`）：
- `authMode==='chatgpt'` → `CodexAccountModelClient`（codex app-server RPC 子进程）
- endpointFormat==='messages' → `AnthropicCompatModelClient`
- 其余（默认 chat_completions）→ `DeepseekCompatModelClient`

**公共接口（新 opencode 委托 adapter 需对齐的同款）**：
```js
class XModelClient {
  provider = '<id>';            // 'deepseek-compat' | 'codex-chatgpt' | ...
  model;                        // 默认模型 id
  async *stream(request);       // 唯一核心方法
  async close?();
}
// request: { threadId, turnId, model?, systemPrompt, prefix, history: TurnItem[],
//            tools: {name,description,inputSchema}[], abortSignal, stream?,
//            maxTokens?, temperature?, topP?, responseFormat?('json_object'),
//            reasoningEffort?('auto|off|low|medium|high|max') }
// yield chunk kinds: 'assistant_text_delta'{text}
//                    'assistant_reasoning_delta'{text}
//                    'assistant_reasoning_signature_delta'
//                    'tool_call'{name/callId/arguments 增量}
//                    'usage'{usage:UsageSnapshot}
//                    'completed'{stopReason}
//                    'error'{message,code?}
```
（deepseek-compat 实证：stream 方法 deepseek-compat-model-client.js:52-110；codex-account：codex-account-model-client.js:284-344；generateModelText 消费示例 runtime-factory.js:454-493。）

**清单**：
- `deepseek-compat-model-client.js`（2278 行）：OpenAI 兼容三格式请求体（:250-460）；首包 90s 超时 0 重试（:25-26）；DeepSeek thinking 注入（:292-303）；DeepSeek/MiniMax 计价；工具参数修复
- `anthropic-compat-model-client.js`（843 行）：`/v1/messages` 原生格式
- `codex-account-model-client.js`（591 行）+ `codex-app-server-rpc.js`（240 行）：spawn codex app-server，`thread/start`（approvalPolicy never, sandbox read-only :332-344）、`turn/interrupt`（:314）
- `model-error-probe.js`、`deepseek-pricing.js`/`minimax-pricing.js`、`tool-argument-repair.js`（maxStringBytes 512KB）

---

## 5. adapters/tool/：内置工具与调用协议

**内置工具全集**（builtin-tool-types.js:16-35，18 个）：
`read, bash, edit, write, grep, find, ls, data_compliance, search_skills, load_skill, refresh_skills, install_skill, document_skill_execute, request_document_preferences, resolve_legal_document_template, request_office_fallback, fact_verification_finalize, compress_context`。
运行时另注入：goal/todo（runtime-factory.js:307-319）、delegation 子代理、create_plan（local-tool-host.js:17-20）、web/knowledge/memory/MCP providers。

**注册**（runtime-factory.js:215-372）：baseToolProviders = builtin + web + memory + knowledge；CapabilityRegistry 聚合；MCP 提供者 250ms 后异步注册，pkulaw-前缀命中法律调研 prompt（`/北大法宝|PKULaw|法律调研|多源调研/` :556-563）时同步等待最多 30s。

**工具形态**：`LocalToolHost.defineTool({name,description,inputSchema(JSONSchema),policy,execute(args,context,onUpdate)})`（builtin-read-tool.js:21-37）。

**调用协议**（local-tool-host.js:40-140）：abort 检查 → resolveTool → PreToolUse hooks → readTracker 校验 → approval 门（`context.awaitApproval`）→ execute(onUpdate 流式) → PostToolUse hooks → 结果规整 → `{item: tool_result, approved}`。

**投影到模型**：`listTools(context)` → `{name,description,inputSchema}[]` 进请求 `tools` 字段（deepseek-compat :304-314 转 function 格式）。

---

## 6. services/ 与关键运行时组件

| 组件 | 职责 |
|---|---|
| `thread-service.js`（633 行） | 线程 CRUD、fork、goal/todos 状态机 |
| `turn-service.js`（322 行） | turn 生命周期唯一写入口，per-thread 串行 mutation queue（:269-288） |
| `usage-service.js`（485 行） | token/成本累计，daily/thread/model 聚合（370 天 :38） |
| `review-service.js`（225 行） | /review 目标解析 → 独立 turn |
| `runtime-event-recorder.js`（56 行） | 事件唯一出口：分配 seq、写 store、发布 eventBus |
| `interrupted-turn-recovery.js`（76 行） | 启动时遗留 running turn 收敛为 aborted |
| `data-compliance-task-service.js`（1103 行） | 数据合规/脱敏任务流水线 |

其他：SkillRuntime（skills/skill-runtime.js，SkillManifest{triggers,allowedTools,priority}，活动技能上限 3、注入预算 24KB，用户根 `~/.juscite/skills`）；DelegationRuntime+FileDelegationStore（`<dataDir>/child-runs`）；FileMemoryStore；FileKnowledgeStore（可选 SQLite 索引 env `JUSCITE_KNOWLEDGE_SQLITE=1`）；FileAttachmentStore；ContextCompactor；存储默认 hybrid = JSONL 会话 + better-sqlite3 索引 `<dataDir>/index.sqlite3`（hybrid-thread-store.js:20,113-117，失败降级 JSONL :805）。

---

## 7. resources-extras/ 能力概览

- **skills/**（93 目录，91 含 SKILL.md）：中文法律技能库——类案检索、合同风险审查、证据链、法律解释方法 8 种、文书生成、合规/脱敏、deep-research、商标、英美法 24 子库等
- **document/**：Python 文档流水线 `intake→ocr→parser(mineru)→semantic(chunker/clause_parser/entity_extractor)→ldir(schema.json+builder)`
- **ocr_agent.py**（312 行）：CLI `scan/batch/pipeline/engines/auto`，DOCX 直接读，其余 OCRRouter 多引擎；壳侧 `python ocr_agent.py auto <pdf>`（index.cjs:10346）
- **office-runtime/**：内嵌 win-x64 CPython 3.11.16（docx/openpyxl/pptx/lxml/PIL/reportlab）；壳启动自检 + pip 镜像修复（:7312-7371）
- **office-fonts/**：NotoSerifSC（OFL）
- **scripts/ima-mcp-server.py**：腾讯 ima 知识库 MCP stdio server
- **app.asar.unpacked/**：`juscite/`（runtime node_modules + officecli）、`node_modules/`、`vendor/`
- **tools/**：`integrity-hashes.txt` + `verify.ps1`（标识扫描零 `legalwork/sunyifeisb-art/ghp_` 残留 + 哈希 + 试运行）

---

## 8. IM 通道专题（功能零削减）

**总原则（实测）**：五通道全部实现在**壳 bundle**；内层 runtime、renderer、resources-extras 均无通道实现代码。公共汇聚点 = 壳自建 **Claw IM webhook 服务**（默认 `127.0.0.1:8787`，路径 `/claw/im`，settings.claw.im.port/path/secret 可配，index.cjs:1304-1315）与 `ClawRuntime` 类（:8045-9313）。

**统一入站消息流**：
```
通道 SDK/桥 → onMessage({provider,chatId,messageId,senderId,senderName,text,reply})
  → ClawRuntime.handleRegionalInboundMessage(:8421) / handleFeishuMessage / handleWebhook(:9210)
  → ① handleIncomingImCommand（/help /new /model [auto|pro|flash]，:8012-8029）
  → ② createScheduledTaskFromText（正则命中"提醒/定时/schedule"建 Schedule 任务 :9314）
  → ③ processIncomingImPrompt → ClawRuntime.runPrompt(:8079)
      POST /v1/threads {workspace,model,mode} → PATCH title → POST /v1/threads/:id/turns {prompt,...}
      → waitForAssistantResult 轮询 GET /v1/threads/:id（1.5s 间隔，超时默认 120s :8213-8240）
      → reply() 回通道
```
IM 复用线程规则：channel.threadId 绑定；turn 404 自动重建线程（:8110-8120）；上一 turn 在跑则先 interrupt(discard) 再换新线程（:8150-8185）。

**各通道实现**：

| 通道 | SDK | 连接 | 回复 | 凭据 schema（:12862-12896） | 位置 |
|---|---|---|---|---|---|
| 钉钉 | `dingtalk-stream@2.1.6-beta.1` | DWClient(clientId/clientSecret) TOPIC_ROBOT 回调（:7873-7927） | sessionWebhook POST markdown（:7900-7909） | dingtalk{clientId,clientSecret} | 壳 bundle |
| 企微 | `@wecom/aibot-node-sdk@1.0.7` | WSClient(botId,secret) `message.text`（:7928-7968） | replyStream 流式（:7951） | wecom{botId,secret} | 壳 bundle |
| QQ | `qq-official-bot@1.2.3` | Bot(appid,secret,GROUP_AND_C2C,WEBSOCKET)（:7805-7871） | markdown 模板→被拒降级纯文本（:7770-7804） | qq{appId,appSecret,markdownTemplateId?,markdownTemplateKey?} | 壳 bundle |
| 飞书/Lark | `@larksuiteoapi/node-sdk`（**fork 版**，lib/index.js:90005 追加 createLarkChannel/LarkChannel，原生 SDK 无此导出） | createLarkChannel({appId,appSecret,domain,transport:'websocket',policy})（:9122-9135） | bridge.send(chatId,{markdown}|{text}|{file})，失败降级（:8574-8610）；文件回传 ≤50MB（:8611-8697） | feishu{appId,appSecret,domain} | 壳 bundle + fork SDK |
| 微信 | 无外部 SDK——壳内建 iLink Bot 桥（:20151-21064） | 独立 HTTP bridge `127.0.0.1:18790`（占用 +1 试 20 个），JSON-RPC：web.login.start/wait、channels.start/stop、accounts.list（:20899-20917）；登录 `ilinkai.weixin.qq.com` get_bot_qrcode → get_qrcode_status（confirmed 得 ilink_bot_id+bot_token :20506-20634）；收信 long-poll getupdates（35s :20815）；状态存 `<userData>/weixin-bridge/openclaw-weixin/accounts/*.json` | `ilink/bot/sendmessage`（Bearer bot_token），markdown 降级；收到的消息 POST 到 Claw webhook（:20774-20798）取回 reply 再发 | weixin{accountId,sessionKey?}（QR 会话 :19710-19762） | 壳 bundle |

**webhook 细节**（handleWebhook :9210-9309）：仅 POST im.path；`/claw/internal/gui-plan/create` 已退役 410；secret 双重头校验（:9231-9239）。

**"openclaw" 考据**：
- `package.json:32` 声明 `"openclaw": "file:vendor/openclaw-shim"`，但 **vendor 下无此目录、node_modules/openclaw 未安装、`grep require('openclaw')` 全仓零命中**。
- "openclaw" 只剩命名痕迹：通道 id `WEIXIN_CHANNEL_ID="openclaw-weixin"`（:19505,20155）、包名 `@tencent-weixin/openclaw-weixin@2.4.3`（提供 ilink_appid/version 元数据 :20212-20230）、旧状态文件 `openclaw.json`、旧设置字段 `im.openClawGatewayUrl`、旧 env `JUSCITE_OPENCLAW_GATEWAY_URL`、文案"已连接过此 OpenClaw"。
- [推断] 微信通道原由 OpenClaw 网关承担，本版本已完全内置为壳内 iLink bridge（18790）；**不需要重建 shim**，只需复刻 bridge HTTP RPC 与 `@tencent-weixin/openclaw-weixin` 的 package.json 字段（`ilink_appid`、`version`）。

---

## 9. package.json / dev-hot-entry.cjs / out/ 结构

- **package.json**：`main: ./dev-hot-entry.cjs`，`type: module`；关键依赖——IM 四件套 + @tencent-weixin/openclaw-weixin、@openai/codex@0.146.0、@modelcontextprotocol/sdk、better-sqlite3、electron-store/updater、react19/zustand/codemirror/shiki/streamdown/pdfjs/mammoth/html-to-docx；`buildHints.macSigningEnabled=false`
- **dev-hot-entry.cjs**（25 行）：asar 内 main loader——优先外部 `JUSCITE_HOT_OUT`（默认硬编码 mac 路径，Windows 必不存在），回退 asar 内；保持 `app.isPackaged===true`
- **out/**：`main/index.cjs`（22259 行）+ `main/chunks/` + `main/claw-schedule-mcp-node-entry.cjs`（Schedule MCP stdio 入口，壳以 ELECTRON_RUN_AS_NODE spawn :6410-6421）+ `main/filesystem-mcp-node-entry.cjs`；`preload/index.cjs`（186 行）；`renderer/`（生产 index.html+assets+pdfjs）

---

## 10. 换内核施工要点（事实汇总）

1. **契约面**：新 shim runtime 复刻最小面 = 1.4 表（壳白名单硬校验 method+path，index.cjs:12577-12643）+ `/health` 就绪体 `{status:'ok',service:'juscite',mode:'serve'}` + stdout `JUSCITE_READY {json}` + `Authorization: Bearer` 校验 + `--insecure` 语义
2. **SSE 语义**：per-thread 单调 seq、`since_seq`/`Last-Event-ID` 重放、15s heartbeat、32 种 kind——渲染器与壳代理依赖这些行为
3. **turn 语义**：`POST turns` 同步返回 turnId + 异步 runTurn；`turn_started→…→turn_completed/failed/aborted`；interrupt discard；steer 队列
4. **opencode 委托 adapter 对齐**：实现 `async *stream(request)` + 7 种 chunk kind（第 4 节）；工厂按 authMode/endpointFormat 选择
5. **IM 零削减路径**：五通道 + webhook + 微信 bridge 全在壳层，只依赖 runtime 4 个端点（POST /v1/threads、POST turns、GET thread 轮询、POST interrupt）——保壳即保 IM
6. **存储**：hybrid = JSONL + better-sqlite3 索引，失败降级 JSONL；替换点 = runtime-factory.js:628-652（hybrid-thread-store/hybrid-session-store 两个类）
