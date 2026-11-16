# 考古报告 03：opencode SDK 对接方式（2026-11-14，只读考古）

> 来源现场：`D:\Codex\1.法律工作区\juscite工作区\juscite-opencode-组员跑路前作品`（opencode SDK 系交付树，无 src，dist-electron 模块可读）。本报告是新 opencode 委托 adapter 的核心参考。只借鉴逻辑，不复制文件。

---

## 1. opencode server 对接（核心）

### 1.1 server 启动：`opencode serve` sidecar

- 启动命令：`spawn(binPath, ["serve", "--hostname", host, "--port", String(port)], {...})` — `dist-electron/agent.js:104-113`
  - `cwd`：userData（作为 opencode instance 目录加载 `.opencode/agent` 与 `opencode.json`）
  - `env: { ...process.env, ...extraEnv(), OPENCODE_SERVER_PASSWORD: pw }`，`stdio: ["ignore","pipe","pipe"]`，`windowsHide: true`
  - 认证：每次启动随机 `pw = crypto.randomBytes(16).toString("base64url")`（agent.js:78,88），env 传给 server；HTTP 侧 `Basic base64("opencode:" + pw)`（agent.js:199；agentClient.js:2349）——**Basic 用户名固定 `opencode`**
- 默认：host `127.0.0.1`（agent.js:60），首选端口 `27841`（agent.js:56-57）；占用时先 `probe()` 探活（残留实例复用），否则 `allocatePort()` 要空闲端口
- 实例化（main.js:194318-194330）：`binPath: resolveAgentBin()`、`port: env.JUSCITE_AGENT_PORT ?? 27841`、`readyTimeoutMs: 12000`（杀软扫描放宽）、`cwd: resolveAgentCwd()`
- **二进制定位**（main.js:194255-194273）：`JUSCITE_OPENCODE_BIN` 优先；打包后 `resourcesPath/app/bin/` 等
- **工作目录**（main.js:194302-194313）：`<resources>/app/.opencode/agent/*.md` 递归拷到 `userData/.opencode/agent/`，serve cwd=userData
- **就绪探测** `probe()`（agent.js:198-230）：先 `GET /global/health`（`healthy===true` 且 version 为 string，1s），回退 `GET /config/providers`（providers 数组 + default 对象，3s）；health 是新版内核特性、providers 旧版回退（agent.js:197）
- 生命周期：`stop()` kill；`restart()` 串行化；**lease 机制** `acquireLease()/restartWhenIdle()`（agent.js:255-296）——凭证轮换时活跃请求推迟重启
- 退出处理：ready 后 exit → `unavailable` + stdout/stderr 尾部 4096 字节脱敏入 `lastError`

### 1.2 sidecar 环境

`buildAgentEnv()`（main.js:186488-186514）注入：
- `XDG_CONFIG_HOME / XDG_DATA_HOME / XDG_CACHE_HOME / XDG_STATE_HOME` → `userData/opencode-runtime/{config,data,cache,state}`——**opencode 全部状态收进应用私有目录**
- `OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX = "131072"`
- 激活 provider 的 API Key 注入其 envKey
- `JUSCITE_AI_PROVIDER / JUSCITE_AI_SESSION_TOKEN（托管短期凭证） / JUSCITE_AI_MODEL / JUSCITE_AI_BASE_URL`
- 各 MCP 插件 secret 以 `JUSCITE_MCP_*` 注入
- `OPENCODE_CONFIG = writeOpencodeConfig(...)` 指向生成的配置文件

`writeOpencodeConfig()`（main.js:186515-186584）写 `userData/opencode/opencode.json`（$schema `https://opencode.ai/config.json`）：
- `permission: { external_directory: { "*": "allow" } }`（186519）——**唯一的 permission 配置**
- `model: "provider/model"`
- `provider` 段：全部 `npm: "@ai-sdk/openai-compatible"`；托管渠道 options 带 `baseURL`、`apiKey: "{env:JUSCITE_AI_SESSION_TOKEN}"`、**`headerTimeout: false`、`chunkTimeout: false`**（186532-186554，注释：1.18.31 给 provider fetch 注入 300s header/SSE 定时器，连续法律研究必须禁用）；models 带 `limit: {context: 1048576, output: 131072}`
- `mcp` 段见 §3

### 1.3 SDK 客户端初始化

- `AgentClient.sdk()`（agentClient.js:2342-2360）：`createOpencodeClient({ baseUrl, headers: { authorization: "Basic " + base64("opencode:"+pw) } })`；以 `baseUrl|password` 缓存，sidecar 重启重建并停旧 SSE 泵；工作目录变化清空会话映射
- `createOpencodeClient`（SDK，agentClient.js:2140-2161）：自定义 fetch 去 timeout；`config.directory` 时注入 `x-opencode-directory` 头（**本项目未传**，实例目录由 serve cwd 决定）；error 拦截器把非 Error 转 Error（agentClient.js:2088-2112）

### 1.4 会话 / prompt / 事件流

- **事件监听 = 全局单条 SSE**：`ensurePump()`（agentClient.js:2362-2383）调 `oc.event.subscribe({signal})`（GET `/event`），for await 消费，断线 1s 重建（2379）；`stopPump()` generation+abort 立即终止旧订阅（2384-2388，注释：重启前必须停旧口令连接）。**无轮询消息列表做法**；内部 150ms drain 节拍
- **session 创建**：`oc.session.create({ body: { title } })`（POST `/session`，agentClient.js:2428）；前端会话 id ↔ opencode session 映射存内存 Map（LRU 50），带案件绑定（换案即弃）与 preserveOnReconnect
- **prompt 发送**：`oc.session.promptAsync`（POST `/session/{id}/prompt_async`，agentClient.js:2661-2669），body：
  - `agent: "juscite"`、`tools: <allow-map>`、`parts: [{type:"text",text}, {type:"file",mime,filename,url: pathToFileURL(path).href}]`
  - 结构化输出附 `format: { type: "json_schema", schema }`
  - 案件上下文不使用 system 字段，拼进首条消息文本（2442-2445，避免覆盖子代理法律提示词）
- **事件处理**（agentClient.js:2541-2641），消费 6 类：
  - `message.updated`：assistant 消息 id/finish（`stop`、`unknown`）、`info.structured ?? info.structured_output`
  - `message.part.updated`：`text`/`reasoning`/`tool` 部件；StructuredOutput 工具完成取 `state.input`（`metadata.valid !== false`）；tool error 回调 onToolError；completed 回调 onToolResult（可触发提前中止）
  - `message.part.delta`：按 `partID` 类型归属累计 text/reasoning 增量（deltas 不带类型，注释 2453）
  - `session.status`（busy/idle）、`session.idle`、`session.error`
- **产出泵**：`drain()` 异步生成器（2699-2738）——150ms 节拍 yield 正文前缀；非活跃超时默认 240s 判 stall
- **StructuredOutput 恢复**：SSE 丢失时轮询 `oc.session.message`（GET `/session/{id}/message/{messageID}`）从持久化部件找回（2486-2499）
- **工具输出外置恢复**：工具输出截断时从 `opencode-runtime/data/opencode/tool-output/tool_*` 读回（≤5MB，路径白名单，agentClient.js:2219-2236）
- **错误分类**：402/401/403/429 及网络错误转中文话术；重试策略——网络类或空回复最多 3 次：abort → 新建 session → 重发（2769-2797）；业务错误不重试

### 1.5 工具调用 / 审批（permission）

- **事实：本产品不使用 opencode 交互式 permission 审批**。SDK 生成了 `POST /session/{id}/permissions/{permissionID}`（agentClient.js:2055-2064）但全库无调用点
- 静态层：`permission.external_directory: allow *`
- 运行时层：**每请求工具白名单** `restrictedTools()`（agentClient.js:2327-2340）——先 `sdk().tool.ids()`（GET `/experimental/tool/ids`）枚举全部工具默认全关，再放行显式授权项 + 法律白名单正则 `^(?:pkulaw-|yuandian(?:_|-))`、`^qcc-legal-`；注释："未知自接 MCP 的结果未经本机隐私网关，不能回灌外部模型"
- agent 侧默认全关：`.opencode/agent/*.md` frontmatter `tools: {read: false, ...}`
- SSE 泵**不监听** permission 类事件

### 1.6 中断 / 取消 / 会话恢复

- 取消：`oc.session.abort`（POST `/session/{id}/abort`，agentClient.js:2707-2711）+ ChatAbortedError
- 飞行模式：开启即 abort + AirplaneModeError；SSE/请求全经 `assertOutboundAllowed`
- 结束即 abort：`finish==stop` 或 StructuredOutput 完成后主动 abort（2s 竞速，2475-2516）
- 会话恢复：`opts.modelSessionId` 重挂已存在 session；`resetConnection({preserveResearchSessions})` 重启时保留研究类会话
- **应用级任务恢复**：`aiContinuationRecovery.ts` **直接只读打开 sidecar 的 SQLite** `userData/opencode-runtime/data/opencode/opencode.db`，查 `session`（含 directory 列）、`message`、`part` 表 + json_extract 重建现场（main.js:158442-158470）——**对 opencode 内部 schema 的硬依赖**
- AI 主入口 `agent:chat`（main.js:185622-186201）：许可门禁 + 隐私网关脱敏后出站 + acquireLease 包住 + 流式回推 + 引文抽取入库
- 深度法规研究（186843-186151）：多阶段编排（发现 3 并发/图谱/审计/补查/合并/分片核验 4 并发/台账/综合），各阶段独立 opencode 会话

### 1.7 opencode 1.18.31 API 使用面（升级 1.19.5 核对表）

| 方法/路径 | SDK 调用 | 位置 |
|---|---|---|
| GET `/event` (SSE) | event.subscribe | agentClient.js:2371 |
| POST `/session` | session.create | 2428, 2773 |
| GET `/session/{id}` | session.get | 2422 |
| POST `/session/{id}/prompt_async` | session.promptAsync | 2661 |
| GET `/session/{id}/message/{messageID}` | session.message | 2486, 2523, 2687 |
| POST `/session/{id}/abort` | session.abort | 2479 等 |
| GET `/config/providers` | config.providers | 2290 |
| GET `/mcp` | mcp.status | 2306 |
| GET `/experimental/tool/ids` | tool.ids | 2329 |
| GET `/global/health` | 裸 fetch | agent.js:203 |

升级 1.19.5 核对项（按风险排序）：
1. `prompt_async` 路径与 body 契约（agent/tools/parts 含 file part file:// /format json_schema）
2. StructuredOutput 语义（tool 名、state.input、metadata.valid、info.structured ?? structured_output）
3. SSE 事件名与负载（message.updated/message.part.updated/message.part.delta/session.status/idle/error）
4. `/experimental/tool/ids` 返回字符串数组
5. `/global/health` 返回 {healthy,version}
6. `mcp.status` 返回 {[name]:{status,error}}
7. `config.providers` 返回结构
8. env/认证：OPENCODE_SERVER_PASSWORD + Basic 用户名 opencode；OPENCODE_EXPERIMENTAL_OUTPUT_TOKEN_MAX；XDG 四目录
9. config schema：provider options.headerTimeout/chunkTimeout、models.*.limit、mcp.*.{type:"local",command,environment,timeout}、mcp.*.{type:"remote",url,headers,oauth:false}、permission.external_directory
10. **opencode.db schema**：session(id,directory)、message(id,session_id,role,data,time_created,updated)、part(message_id,session_id,type,data,id)
11. 工具输出外置目录与固定英文截断提示串
12. headerTimeout/chunkTimeout:false 在 1.19.5 是否仍生效

---

## 2. agent.js / agents.js

- `agent.js`：导出 `AgentRuntime`——sidecar 生命周期 + 端口分配 + 就绪探测 + lease 化重启。状态机 `stopped → starting → ready / unavailable`
- `agents.js`：`MAIN_AGENT = {id:"juscite"}`；AGENT_LABELS 六个；`routeAgent` 恒返回主助手（路由退化残留）。**真正子代理在 opencode 侧**：`.opencode/agent/*.md` frontmatter：
  - `juscite.md`：mode primary，**禁用全部内置工具**（read/write/edit/patch/bash/glob/grep/list/task 全 false）；只准用第一方 MCP 工具、引用必须给法律名称+条文号、禁止写文件
  - `juscite-statute.md` 等 5 个：mode subagent + tools 全 false
  - 深研四件套 `juscite-statute-research/retrieval/reviewer/writer.md`：subagent + temperature 0、top_p 0.1、reasoningEffort 调参

---

## 3. MCP 体系

### registry.js（:30-43）
- `FIRST_PARTY_MCPS`：6 个 stdio 第一方 server——`mcp-legal-data`(法规库)、`mcp-case`、`mcp-workspace`、`mcp-doc`、`mcp-schedule`、`mcp-compliance`
- 出站隐私护栏：query 截 200 字、递归校验字符串 ≤50 字；引文规范（provider 白名单、效力状态白名单 现行有效/已修订/已废止/存疑）

### firstPartyServer.js（3730 行，手写 MCP server，不依赖 MCP SDK）
- 进程身份：argv[2] 或 env；数据源 mcp-legal-data 用 `JUSCITE_LEGAL_DB`，其余 `JUSCITE_APP_DB`；未知 id exit(2)
- 传输：**行分隔 JSON-RPC over stdio**，串行 Promise 队列
- `initialize`：回显 protocolVersion（缺省 2024-11-05）；`tools/list`；`tools/call`——**其余 server 强制经隐私网关**（入参还原占位符、出参脱敏 + privacy.report()）；异常脱敏截 500 字 isError 返回
- DB 只读：better-sqlite3 {readonly, fileMustExist}，Electron 下指向 electron 版 better_sqlite3.node
- **工具清单（24 个）**：
  - `mcp-legal-data`(9)：search_laws、search_laws_batch（RRF 多路融合）、get_law_articles_batch、get_law、get_law_article、get_law_history、refine/read/update_research_record
  - `mcp-case`(2)：list_cases、get_case
  - `mcp-workspace`(6)：list_case_files、search_workspace、read_case_material、list/read/search_skill_resources
  - `mcp-doc`(4)：list/get/search_documents、read_document_attachment
  - `mcp-schedule`(2)：list_schedule、list_tasks
  - `mcp-compliance`(1)：check_party_conflict
- 中文检索：Intl.Segmenter zh-CN 分词 + 概念短语 + 停用词表（872-953）

### 注册进 opencode（main.js:186413-186442）
```js
mcp[def.id] = {
  type: "local",
  command: [process.execPath, serverScript, def.id],   // Electron 主程序自跑
  environment: { ELECTRON_RUN_AS_NODE: "1", JUSCITE_MCP_FIRST_PARTY: id, ...DB 路径 env },
  enabled: true,
  timeout: 法规库 600000（语义检索冷加载），其余 10000
}
```

### 三家第三方法律数据（plugins.js，全部 type:"remote"）
- **qcc 企查查**：`https://agent.qcc.com/mcp/{server}/stream`，10 个子 server
- **pkulaw 北大法宝**：`https://apim-gateway.pkulaw.com/{server}`，9 个子 server
- **yuandian 元典**：`https://open.chineselaw.com/mcp` 单一 server，头 `Accept: application/json, text/event-stream`
- secret 走 `{env:JUSCITE_MCP_<ID>_<FIELD>}` 引用，sidecar 启动时注入真实值

### citations.js
`extractCitationsFromMcpOutputs`：对 chat 收集的 {tool,output} 启发式引文抽取——键名候选表、效力状态正则、provider 按工具名前缀、去重

---

## 4. IPC 通道分类（preload 白名单）

| 模块 | 通道 | 职责 |
|---|---|---|
| agent | agent:status/chat/chat:abort/chat:recover、providers:live、mcp:list | AI 内核状态、对话主入口、中断、恢复 |
| agent 事件 | agent:chat:chunk/reason/tool/progress/done/error | 流式推送 |
| weixin | weixin:status/login:start/login:verify/disconnect + weixin:event | 微信助手 |
| license | license:status/refresh/activate/sync | 许可门禁 |
| secrets | settings:secrets:*、settings:provider:*、community:get | 凭据/渠道管理（变更触发 config 重写+sidecar 重启） |
| legalData | laws:* | 本机法规库 |
| legalSkills | skills:list/get/install/... | 法律技能包（zip 校验） |
| reminders | schedule:*、tasks:* | 日程待办（每分钟扫描） |
| workspace | cases:*(19)、files:*(8)、docs:*(16)、evidence:*、clients:*、conflict:*、legal:search、parties:*、stage:* | 案件/材料/文书/证据/客户/利冲 CRUD |
| privacy | privacy:preflight/pending:*/restoreText/rule:* | 隐私网关 |
| redaction | redaction:source:*、redaction:job:*、redaction:review:* | 脱敏工作流（OCR sidecar） |
| db/audit | audit:append/list | HMAC 链式审计 |
| account | account:profile/login/plans/subscribe... | 积分账户与托管 AI 凭证（触发 restartWhenIdle） |
| update | update:check/download/install | electron-updater |
| window/app | window:*、app:preferences、onboarding、airplane | 窗口/偏好/离线 |
| mcp 中心 | mcp:center:list/health、mcp:plugins:*、mcp:custom:* | MCP 管理 |

---

## 5. weixin / license / deviceIdentity

### 微信登录链路（weixin.js:6416 起）
- 直连微信 ilink bot：`https://ilinkai.weixin.qq.com`，CHANNEL_VERSION 2.4.10
- 登录：get_bot_qrcode?bot_type=3 → qrcode 转 dataURL 推前端 → poll get_qrcode_status（wait/scaned/need_verifycode/verify_code_blocked/expired/confirmed）→ confirmed 落袋 {bot_token, ilink_bot_id, ...} → startMonitor
- 收信：long-poll getupdates（get_updates_buf 游标）；type 1 文本/3 语音，去重五级键
- 联动：自动建待办/日程；AI 回复经隐私审计 scenario weixin_assistant
- 凭据持久化 userData/weixin-assistant.json（safeStorage）

### 许可验证（license.js）
- 格式 `<base64url(payload)>.<base64url(sig)>`，Ed25519 验签，公钥硬编码
- 设备指纹 v2：`v2:sha256("juscite-device-v2|machineGuid|baseboardSerial")`；采集 MachineGuid（reg.exe）/主板序列（CIM→wmic）/SID
- 防时钟回拨：lastseen.json safeStorage 加密"最后可信时间"只进不退；服务器 Date 校准
- refreshGate：验签+设备（不查过期）→ max(now,last_seen) 判 active/expired → 服务端吊销标记强制 inactive

### 设备身份（deviceIdentity.js）
- Ed25519 密钥对，私钥 DER safeStorage 加密存 userData/device-identity.json
- signSession：`"juscite-ai-session-v1\n{deviceId}\n{timestamp}\n{nonce}"` [推断：向 ops 平台换托管 AI 短期凭证]

---

## 6. 随包二进制

- **opencode.exe（179MB）**：唯一用途 serve sidecar；无 sha256 校验（与 redaction-ocr 不同）
- **redaction-ocr.exe（113MB）**：`JUSCITE_REDACTION_OCR_BIN` 覆盖；**打包态必须有 redaction-ocr.sha256（65B 校验清单）否则抛错**；启动前 sha256 比对；stdin 一行 JSON {version,id,method:"process",input,outputDir,dpi,password?}
- 第一方 MCP server 非独立 exe：Electron 主程序 + ELECTRON_RUN_AS_NODE 跑 firstPartyServer.js

---

## 7. package.json

- `name: juscite-client`、productName Juscite、version 0.1.0、main dist-electron/main.js
- 依赖：@opencode-ai/sdk **1.18.31（精确 pin 无 ^）**、electron-updater ^6.8.9、better-sqlite3 12.4.1（精确）、docx 9.7.1、@huggingface/transformers ^4.3.1、onnxruntime-node 1.23.2（精确+overrides）、react 18.3.1、qrcode、driver.js、@fontsource/noto-serif-sc、mammoth/unpdf/word-extractor/iconv-lite/chardet/jszip/xlsx(CDN tgz)/legacy-doc-to-text(GitHub tarball)
- **electron 本体不在 dependencies**（随安装包目录交付）

---

## 附：新委托 adapter 重写最要紧的 10 条事实

1. sidecar = `opencode serve --hostname 127.0.0.1 --port 27841` + 随机口令 env OPENCODE_SERVER_PASSWORD，Basic 用户名固定 opencode
2. XDG 四目录 + OPENCODE_CONFIG 指向生成的 opencode.json，内核状态全收进 userData
3. 一条全局 SSE（GET /event）常驻泵 + 断线 1s 重建 + generation 防 old-connection
4. prompt 用 prompt_async（fire-and-forget + SSE 回流），文本增量靠 message.part.delta、按 partID 类型归属累计
5. 结束判定：session.idle + message.updated finish==stop；完成即主动 abort（2s 竞速）
6. permission 不走交互审批：config external_directory allow + 每请求 tools 全关再白名单（tool.ids() 前置校验）
7. 结构化输出：format json_schema + StructuredOutput tool part + SSE 丢失时轮询恢复
8. lease 化凭证轮换：长任务不被 sidecar 重启打断
9. 应用直接只读 sidecar 的 opencode.db 做任务恢复——升级 1.19.5 必须复核 schema
10. MCP 全部经 opencode 配置注入：6 个第一方 local（Electron 自跑）+ 3 家远端法律数据（Bearer {env:…}）
