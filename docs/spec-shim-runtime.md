# shim runtime 施工规格（单一真相）

> 2026-12-04 启动构建件：打包态由私有 Node26 执行 `juscite/boot/serve-entry.js`，
> 由原始 tsc `dist` 的可达模块合并生成，外部依赖继续使用原闭包；原 `dist` 全树保留，
> 两个旧 CLI 入口仍为开发/兼容候选。四类 `import.meta` 资源锚保持原模块逻辑路径，
> 参数、READY/health、Pi 单核和原 10 秒首选/单次回退总预算不变。
> 打包镜像生成 boot；`bundle-runtime-cli.mjs <juscite-dir> --check` 只读重算拒绝陈旧，
> B9 同时核对源码导出与便携 ZIP 中的实际启动件，不以重算哈希代替新鲜度。
> 客户端 `ctx.effect(fn, name?, scope?)` 默认仍属会话域；应用 CSS/全局监听显式使用
> `application`，注册返回的已有槽位移除柄沿原声明分类、不重复收纳。apply 失败仍全量逆序回滚。

> 2026-12-04 装配补充：随包自有插件在打包时预置本仓三个兼容 shim 的普通文件，
> 从当前 runtime 的 `plugins/dsh-engine` 资源根直接加载，避免每次启动把知识库等
> 大型代码载荷再复制进用户目录。入口必须是该资源根的真实路径直接子目录，
> 且没有插件自己的根级 `node_modules`；声明依赖仍按现锁闭包校验。
> 外部插件、源码布局、路径前缀近似或自带根依赖树继续走原 staging、根依赖过滤、
> 特殊项具名拒绝与 shim 注入。随包资源不加入退役清理列表，业务数据仍按既有
> owner 落用户数据根。清单装载、工具/钩子登记及逆序退役顺序保持原合同。
> 验证入口为 `probe-bundled-code-loading.mjs`；正常候选还须按原启动/目录预算验证。

> 2026-12-04 Pi 压缩接线：自动预算默认 140,000 估算 token（沿既有
> `JUSCITE_COMPACT_AUTO_TOKENS` 配置），计最新摘要、未覆盖历史及本轮输入；
> 已被摘要覆盖的原件不重复计入，queued 输入不计入当前请求。自动超预算可直接
> 执行同一压缩原语；只有已提交回合被折叠，原件保留可回查。忙时手动或模型工具
> 仍先回 scheduled/零已实现节省，在下一模型请求边界执行；摘要使用同一 Pi 流。
> `probe-165-cli-compaction.mjs` 验实际 CLI 的自动/手动/忙时/模型工具接线，
> 合成回环模型及空插件清单只隔离平台机制，不替代完整插件池或界面任务链验收。

> 编码依据。事实来源 = docs/archaeology/01（壳与 runtime 考古）、03（opencode SDK 对接）。
> 本文只写"做什么+验收什么"，实现细节看代码。所有契约数值来自实测考古，**不得擅自更改**。

> **【2026-11-30 #165 换核勘误总注记】生产执行核已从 OpenCode sidecar 换为 Pi Agent Core
> 单核（S2 `a68c8ab9`，终验收 S6）**：现实现 = `runtime/src/delegate/pi-delegate.ts`
> （每活跃线程独立 `Agent`，事件直映射进既有 SSE 合同；供应商三协议 chat_completions/
> responses/messages 经 pi-ai 官方流实现；工具目录三真源=静态族/DSH/外部 MCP，
> `runtime/src/tools/pi-tool-catalog.ts`）。下文 §3.4-§4 委托流、§5 opencode 事件映射表、
> §6 审批 permission 配置、§8 opencode 注入、§10 旧内核版本锁中所有 opencode sidecar /
> `@opencode-ai/sdk` 现在时表述均**转为历史口径**（0.2.0–0.4.0 旧核时代，勘误不删原文，
> 以注记为准）；合同行（SSE kind 集合/路由面/错误码/存储 schema）不变。

## 1. 进程契约（壳 spawn 本 runtime 的方式——必须完全一致）

壳以 `Electron 二进制 + ELECTRON_RUN_AS_NODE=1` spawn：

```
<node> dist/cli/serve-entry.js \
  --host 127.0.0.1 --port <port> --data-dir <dataDir> \
  --auth-mode <api_key|chatgpt> [--codex-binary <path>] \
  [--base-url <url>] [--endpoint-format <chat_completions|responses|messages>] \
  --model <model> --approval-policy <policy> --sandbox-mode <mode> \
  --token-economy-mode true|false [--insecure]
```

- 默认端口 **8899**；参数与 env（`JUSCITE_HOST/PORT/DATA_DIR/RUNTIME_TOKEN/AUTH_MODE/MODEL/API_KEY/BASE_URL/ENDPOINT_FORMAT` 等）均须接受（arch01 §1.1）
- **stdout 就绪握手**：启动完成后向 stdout 打一行
  `JUSCITE_READY {"service":"juscite","mode":"serve","port":<port>}`（单行 JSON，前缀精确 `JUSCITE_READY `）
- **GET /health**：无鉴权；响应体精确形状 `{"status":"ok","service":"juscite","mode":"serve"}`
- 壳侧 watchdog：15s 间隔探 /health，连 3 失败（4s 超时）杀进程重启——本进程须无内存泄漏地长期响应
- auth：除 /health 外全部要求 `Authorization: Bearer <token>`；`--insecure` 或 token 为空时放行；401 时 body 必须含 `"bearer token required"`（壳据此报 `runtime_auth_required`）
- 401 body 示例：`{"code":"unauthorized","message":"bearer token required"}`

## 2. HTTP 路由面（P0 = 壳与 IM 依赖，P1 = 渲染器核心，P2 = 可后置）

### P0（步 3 必须实现）

| 方法+路径 | 功能 | 验收 |
|---|---|---|
| GET /health | 就绪体（上节） | 壳报在线 |
| GET /v1/runtime/info | RuntimeInfoResponse.strict：{host,port,dataDir,model?,approvalPolicy?,sandboxMode?,insecure?,startedAt,capabilities} | 壳 identity 探测通过（model 与期望一致，否则报 config_mismatch） |
| GET /v1/threads | 列表（支持 ?limit=） | 壳探测 + IM 列表 |
| POST /v1/threads | 创建 {workspace?,model?,mode?} → ThreadSchema | IM/GUI/Schedule 入口 |
| GET /v1/threads/{id} | 详情（含轮询取结果字段：最近 assistant 文本/状态） | IM waitForAssistantResult 轮询 |
| PATCH /v1/threads/{id} | 改名/状态 | IM title |
| POST /v1/threads/{id}/turns | StartTurnRequest{prompt,displayText?,model?,mode?,attachments?} → {threadId,turnId,userMessageItemId}，同步返回+异步执行 | 全通道 |
| POST /v1/threads/{id}/turns/{turn}/interrupt | 中断（可选 discard 语义） | IM 打断 |
| POST /v1/threads/{id}/turns/{turn}/steer | 转向队列 | steer 命令 |
| GET /v1/threads/{id}/events (SSE) | 见 §3 | 渲染器事件流 |

### P1（步 4-5 实现或映射）

| 方法+路径 | 功能 |
|---|---|
| DELETE /v1/threads/{id}；POST /v1/threads/{id}/fork、/goal、/todos、/compact | 会话管理（渲染器） |
| GET /v1/threads/{id}/turns/{turn}；POST …/turns（无嵌套冲突） | turn 详情 |
| POST /v1/approvals/{id}；POST /v1/user-inputs/{id}（兼容 /v1/user-input/{id}） | 审批/用户输入裁决 |
| GET/POST /v1/attachments、/v1/attachments/from-file、GET …/diagnostics、/{id}、/{id}/content | 附件 |
| GET/POST /v1/memory、GET /v1/memory/diagnostics、PATCH/DELETE /v1/memory/{id} | 记忆 |
| /v1/knowledge/*（sync/search/agent-sources/retrieve/diagnostics/tree/folder/file/extract-text/absolute-path/move/classify） | 知识库 |
| GET /v1/skills、POST /v1/skills/refresh、POST /v1/skills/install | 技能 |
| GET /v1/usage | 用量 |
| POST /v1/sessions/{id}/resume-thread | 会话恢复 |
| GET /v1/runtime/tools、POST /v1/model/generate | 工具诊断/内部模型直调 |
| GET /v1/workspace/status | git 状态 |

### P2（stub 返回 501 not_implemented 或最小实现，具名记录）

/data-compliance/*（合规任务：映射 opencode 生态前的 stub）、/v1/threads/{id}/review。

**2026-11-16 B9 勘误入档**：data-compliance 九端点族已随 B3-4 `0ce3364` 转真（I1 路由族，probe-b3-tools-compliance 35 checks 守卫），上行对 data-compliance 的 stub 口径作废。现行具名 501 stub 面 = probe-deferred-stubs 清单：`GET /v1/attachments`（列表面，原契约所无）、`/v1/knowledge/<未知action>`、`POST /v1/model/generate`、`GET|POST /v1/threads/{id}/review`。

**错误体统一**：`{"code":"<稳定码>","message":"...","details"?}`；稳定码 17 个
（2026-12-04 #162增补：现行闭集以contract/types.ts为准，新增invalid_request；400补
ok/error/retryable/action，502用error.message保留脱敏原因，404含方法路径，401/409独立。
兼容顶层code/message保留；详细合同见module-contract-20261117.md §10。下列17码为历史基线。）
（validation_error/unauthorized/forbidden/not_found/conflict/rate_limited/turn_in_progress/
turn_not_running/approval_not_pending/capability_unavailable/provider_unavailable/
policy_blocked/model_modality_unsupported/attachment_validation_failed/internal_error/
not_implemented/aborted）。

## 3. SSE 契约

- 格式：`id: <seq>\nevent: <kind>\ndata: <JSON>\n\n`；**per-thread 单调 seq（从 1 起）**
- 断线重放：`?since_seq=N` 优先，`Last-Event-ID` 头兜底——重放 store 中 seq>N 的事件后接 live 流
- heartbeat：每 15s 一帧（kind `heartbeat`；占一个 seq——原版 routes/events.js 即用 allocateSeq，勘误 2026-11-15，事实标准=原版实现）
- 事件基座：`{seq, timestamp, threadId, turnId?, itemId?}`（child 字段暂不实现，具名记录——**2026-11-16 B9 勘误入档：child 通道已随 B7-2 `cefb918` 实现**，delegation/delegation-runtime.ts childThreadId/childTurnId + 事件 meta.child，probe-b7-delegation 33 checks 守卫，"暂不实现"注记作废）
- kind 集合（P0 必须发出）：`turn_started / turn_completed / turn_failed / turn_aborted / turn_steered / item_created / item_updated / item_completed / assistant_text_delta / assistant_reasoning_delta / tool_call_started / tool_call_finished / approval_requested / approval_resolved / usage / error / heartbeat`
- P1：`user_input_requested/resolved、tool_call_ready、compaction_*、goal_*/todos_*、thread_created/updated、tool_catalog_changed、tool_storm_suppressed、pipeline_stage`（**2026-11-15 B2 注记：全族在位**——此前缺失四件 pipeline_stage/tool_call_ready/tool_result_upload_wait/tool_storm_suppressed 由 B2-4 `b99b4a1` 补齐，其余随 A4/A6/A7 同批施工；守卫=probe-b2-p1-events 17 checks 记账轮复核绿）
- item 结构（10 种 discriminated union）：user_message / assistant_text / assistant_reasoning / tool_call{toolKind} / tool_result{output,isError} / approval / user_input / compaction / review / error

## 4. turn 状态机

`POST /v1/threads/:id/turns` 可显式传 `toolPolicy:"none"`，用于只生成文字的
合规分析等现有客户链。该回合的 Pi 工具目录及每步刷新均为空；即使模型请求工具，
也无执行器可调。策略保存在原 `user_message` JSON，随排队恢复，不另建状态库；
普通后续回合不继承它。该参数要求 `mode:"agent"` 且无 `guiPlan`，避免计划模式的
保存计划指令与结构化正文相冲突；缺省行为不变，未知值或冲突组合返回400。

> **【#165 S4 勘误 2026-11-30】同 thread 忙时普通发送仍 409；桌面忙时发送带 `queue:true` 显式排队**
> （`turns.status='queued'` SQLite 持久队列，FIFO，重启恢复；clientRequestId 幂等）——下行
> 「同 thread 二次 start 返回错误码 turn_in_progress」的单一口径自此扩展为 running/queued/
> 并发额度三忙因具名。steer 绑定运行中同一 turn（Agent.steer 安全步边界纳入）。

- POST turns → 建 turn（status=running）+ item_user（id=`item_<turnId>_user`）→ 事件 `turn_started`+`item_created` → **同步返回** {threadId,turnId,userMessageItemId} → 后台委托 opencode（**历史口径；#165 S2 起后台委托=PiDelegate，见文头总注记**）
- 委托流（delegate/opencode）：映射到 opencode `session.prompt_async`，消费全局 SSE（GET /event），按 §5 映射表产出 runtime 事件
- 结束：open item 收敛（approval→expired、user_input→cancelled）→ `turn_completed|turn_failed|turn_aborted`
- 同一 thread 已有 running turn 时：新 turns 请求返回 `409 turn_in_progress`？——**否**：实测壳侧 IM 逻辑会先 interrupt 再建新线程；但渲染器依赖并发被拒 → 按 original：同 thread 二次 start 返回错误码 `turn_in_progress`
- steer：入队，下一节拍注入 prompt_async 追加消息（映射 opencode session 内新消息或 command，实现时具名选择）
- interrupt：调 opencode `session.abort` → 事件 turn_aborted（discard 时 user_message 之外的 items 删除）

## 5. opencode 委托映射表（delegate 层唯一职责）

> **【#165 S2 勘误 2026-11-30】本表与 sidecar/provider 配置两段 = 历史口径（旧内核）**。
> 现实现：PiDelegate 事件直映射——pi-ai 流事件（text/thinking delta、toolCall 各态、
> usage）逐项映射进既有 SSE kind（合同不变）；审批走 runtime ApprovalGate（S3 显式回合
> 归属）；供应商流函数由 Juscite 设置快照构造（chat_completions/responses/messages ↔
> pi-ai openai-completions/openai-responses/anthropic-messages）；缺配置=具名
> model_not_configured（绝不静默 stub 回落，`JUSCITE_DELEGATE=stub` 为唯一显式探针门）。

| opencode 事件（GET /event SSE） | → runtime SSE 事件 |
|---|---|
| session.status(idle) / session.idle | turn_completed（收敛） |
| session.error | turn_failed + error item |
| message.updated(finish=stop) | 结束判定之一（与 idle 合流） |
| message.part.updated{type:text} | assistant_text item（item_created/item_completed） |
| message.part.updated{part 全文, delta?} | assistant_text_delta（1.19.5 起增量并入 part.updated 携带全文，独立 part.delta 事件已不存在——勘误 2026-11-15；条目按 partID 隔离，回显种子守卫见 improvement-log。**线材 delta=增量语义**：delegate 按 emittedLength 差分发增量、收尾只补剩余——SE-01 勘误 2026-11-15 入档，FIX-02 已落地，回归探针翻转守卫在案） |
| message.part.updated{type:reasoning} | assistant_reasoning item |
| message.part.updated{type:reasoning, part 全文, delta?} | assistant_reasoning_delta（同 text 行勘误：1.19.5 增量并入 part.updated 携带全文，独立 message.part.delta 事件已不存在——勘误 2026-11-15；**线材 delta=增量语义，同 SE-01 勘误**） |
| message.part.updated{type:tool,state:pending→} | tool_call item + tool_call_started |
| message.part.updated{type:tool,state:completed} | tool_result item + tool_call_finished |
| message.part.updated{type:tool,StructuredOutput,completed} | （结构化输出，P2） |
| permission 请求（若 1.19.5 交互式启用） | approval_requested → POST /v1/approvals/{id} → SDK permission 应答（默认路径：config 白名单免审批，见 §6） |
| tool 白名单 | 每请求 restrictedTools：tool.ids() 枚举全关 + 放行 upstream-doc-tools 白名单（经 MCP 暴露的工具名前缀——**2026-11-16 B9 勘误入档：B3-1 `9354e0a` 起 = 具名精确表 EXACT-NAME**（`runtime/src/server/tool-allowlist.ts` LEGAL_TOOL_NAMES 11 名），"工具名前缀"口径作废（前缀正则在具名系统必 miss，audit §B1）；外部源名走 EXTERNAL_TOOL_NAMES catalog 结算动态注册，永不猜测） |

**sidecar 管理**：`opencode serve --hostname 127.0.0.1 --port <allocate>` + env `OPENCODE_SERVER_PASSWORD`(random 16B base64url) + XDG 四目录 → `<dataDir>/opencode-runtime/{config,data,cache,state}` + `OPENCODE_CONFIG=<dataDir>/opencode/opencode.json`；Basic 用户名固定 `opencode`；就绪探测 GET /global/health → 回退 /config/providers；exit → 置 unhealthy + 尾部日志脱敏；凭证轮换 lease 化重启。
**provider 配置**：`@ai-sdk/openai-compatible` + `headerTimeout:false` + `chunkTimeout:false` + models.limit{context,output}（1.18.31 300s 定时器问题，1.19.5 待实测复核）。

## 6. 审批映射（默认路径）

- opencode config `permission` 配置策略化：A6 验收要求"审批卡片出现→裁决→继续"→ **1.19.5 若支持交互 permission 则走 §5 映射；若不支持/不稳，则 config 侧 `tools` 白名单 + 无交互放行，并在 feature-checklist A6 记"映射降级：白名单模式"（具名，不静默）**
- 危险工具（bash/edit/write）默认白名单外，触发 approval_requested 的路径必须在探针里验证
- **2026-11-16 B9 注记（B2-2 `714b71f` 落位后补，audit §A6 架构钉点的施工答案）**：审批拦截落位 = runtime 侧 `approval-gate.ts`——in-memory gate 挂起（kernel permission 与 juscite MCP 工具执行器两入口），`POST /v1/approvals/{id}` 404/409/400 语义照原版；TTL（JUSCITE_APPROVAL_TIMEOUT_MS 默认 120s）与 turn 终态双路径过期 fail-closed；denied/expired 落 kind:'approval' item + approval_resolved 事件供 SSE 重放；白名单模式保留为"未配置审批时"兜底（feature-checklist A6 注记口径）；守卫=probe-b2-a6-approval

## 7. 存储设计（SQLite，全新 schema；%APPDATA% 旧数据不迁移不读取）

`<dataDir>/juscite.db`（better-sqlite3，WAL）：

```sql
threads(id TEXT PK, title TEXT, status TEXT, mode TEXT, workspace TEXT,
        model TEXT, created_at INTEGER, updated_at INTEGER)
turns(id TEXT PK, thread_id TEXT REFERENCES threads, status TEXT,
      error TEXT, created_at INTEGER, updated_at INTEGER)
items(id TEXT PK, thread_id TEXT, turn_id TEXT, type TEXT, payload TEXT/*JSON*/,
      created_at INTEGER, seq_in_turn INTEGER)
events(thread_id TEXT, seq INTEGER, kind TEXT, payload TEXT/*JSON*/,
       created_at INTEGER, PRIMARY KEY(thread_id, seq))
attachments(id TEXT PK, meta TEXT/*JSON*/, created_at INTEGER)
memories(id TEXT PK, scope TEXT, category TEXT, payload TEXT, created_at INTEGER, updated_at INTEGER)
```

- SSE 重放直接查 events；线程详情轮询字段从 turns/items 取
- JSONL 兼容层不做（旧数据不迁移已拍板）；存储层接口化（store/），便于换实现
- **具名扩展（评审#5 起，2026-11-16 B9 注记）**：threads 实表多一列 `opencode_session TEXT`（thread→opencode session 复用，A1 多轮上下文；store/db.ts 建表含列 + ALTER 兼容旧库）——上 SQL 为 v1 schema 原文，实表以 store/db.ts 为准

## 8. 工具 MCP 暴露（tools/ 模块）

> **【#165 S3 勘误 2026-11-30】现实现工具面 = Pi 请求级目录三真源**（静态族提炼层
> `tools/juscite-gui-tools.ts` + DSH `dshToolCatalogRecords` + 外部 MCP provider catalog，
> 生成见 `tools/pi-tool-catalog.ts`；工具名冲突具名拒绝；`prepareNextTurnWithContext`
> 逐请求刷新）。下文「经 MCP local server 暴露给 opencode / 注入 opencode config」各行为
> 历史口径（旧内核注入面退役；mcp-server.ts 保留为 stdio 协议面供非引擎访问与探针夹具）。

- upstream-doc-tools 工具（18 内置）经 **MCP local server** 暴露给 opencode（配置注入 `mcp.<name>={type:"local",command:[node,dist/tools/mcp-server.js],...}`）
- 工具实现形态：`defineTool({name,description,inputSchema,policy,execute(args,ctx,onUpdate)})`——照抄逻辑重写（来源：arch01 §5 协议事实）
- read/bash/edit/write/grep/find/ls 等通用工具：**优先直接用 opencode 生态自带**（白名单放行），upstream-doc-tools 特有工具（data_compliance/document_skill/office_fallback/fact_verification_finalize/compress_context/skills 组）经 MCP 暴露——映射表在实现时具名
- skills：SKILL.md 目录（resources-extras/skills）→ 技能清单 API（/v1/skills）+ 注入 opencode（agent prompt 或 MCP 工具 load_skill，实现时具名选择）

## 9. 探针映射（probes/ ↔ feature-checklist.md）

> **2026-11-16 B9 注记**：下表为 0.2.0 期首批探针口径；权威探针映射正本 = `docs/defect-probe-map.md`（深挖 36 探针 + B2..B9 批次探针族、翻转状态与覆盖关系）。probe-shell / probe-im / probe-package 三件仍属打包期后置（具名记录在 improvement-log）；B3 起的 MCP 工具面探针（probe-b3-*）承接 probe-tools-mcp 职能。

| 探针 | 验收 |
|---|---|
| probe-health | /health 体 + JUSCITE_READY + Bearer 401 语义 |
| probe-threads | P0 端点全绿（CRUD/turns/interrupt/steer） |
| probe-sse | seq 单调、since_seq 重放、heartbeat、delta 合并兼容 |
| probe-opencode | serve 起 + session/prompt roundtrip（直连） |
| probe-turn-delegate | 壳契约 turns → opencode → 事件序列同构 → end_turn |
| probe-approvals | A6 审批卡（或具名降级记录） |
| probe-tools-mcp | opencode 会话内调用 ≥1 个 MCP 工具 |
| probe-shell | 真壳 spawn 本 runtime → 壳报在线 → 壳内对话 end_turn |
| probe-im | IM 四端点行为（模拟 webhook 消息流） |
| probe-package | electron-builder 两目标产物可装/可跑 |

## 10. 版本与锁

> **【#165 S6 终锁勘误 2026-11-30】生产栈唯一真源 = `tools/stack-lock.json`（probe-d1
> SL-1..SL-6 机检）；下述旧内核锁行转历史分发记录。**

- opencode 二进制（**历史分发记录，随 S4R/S6 全仓清退退役出包**）：v1.19.5，SHA-256 基线 `packaging/hashes/opencode.exe.sha256`（实测 `d7b47338…a3fa`，--version 通过；旧包档案与隔离迁移取证留存）
- `@opencode-ai/sdk`（**历史**）：`1.19.5` 精确——S2 出锁出树，全仓禁装（负向断言=probe-b10 A3/check-import-boundary）
- **Pi 单核（现行）**：`@earendil-works/pi-agent-core@1.7.0` + `@earendil-works/pi-ai@1.7.0` 精确直接依赖（engines node>=22.19.0，runtime/package.json 同步）；better-sqlite3 `13.2.0` 精确（Node-API prebuilds/win32-x64.node，sha256 `2442992c…` = stack-lock delivered）
- **执行器终锁（现行）**：Electron `45.5.0`（Node 24.22.3 / ABI 150 / napi 10）——shell-source dependencies.electron + electron-builder.yml electronVersion + stack-lock packagedVersion 三处一致（SL-6）；旧交付执行器 35.7.5（Node 22.16.0/ABI 133）低于 Pi engines 要求，退役
- import 门禁：`probes/check-import-boundary.mjs`——`src/` 全域出现 `@opencode-ai` 即失败（S4R 撤 delegate/ 豁免）
- 模型 provider：智谱 Coding Plan（`runtime/.env`，gitignored；baseURL `https://open.bigmodel.cn/api/coding/paas/v4`，model `glm-5.3-flash`）

## 11. 质量与成本护栏（来自 improvement-backlog 173 线程实证，arch05 §3）

原产品实测翻车点（单任务 485 万 token/¥4.26、2 线程 1068 万 token 空转失败、
search_skills 1.7MB 灌爆上下文）——新 runtime 必须内建以下护栏：

| 护栏 | 规则 | 落点 |
|---|---|---|
| 工具输出截断 | MCP/工具文本输出 >8000 字符截断（头 4000+尾 1000+省略标注）；目录/清单类 >100KB 降级为计数摘要 | tools/mcp-server.ts + delegate |
| 检索注入限流 | knowledge/auto-retrieve 结果 ≤2000 token、top-N 精要、原文引用化 | C 类端点实现时 |
| turn 静默收尾 | 事件流静默 150s → 主动收尾（completed 附注或 failed，不永久 running） | delegate/delegate 层 |
| turn 硬上限 | 单 turn 时长上限（默认 30 分钟，env 可调）与事件数异常熔断 | turn-manager.ts |
| usage 必发 | 每轮 usage 事件（token/成本）可观测——成本护栏的前提 | delegate 映射 |
| 工具白名单硬失败 | 未配置的外部来源（如法宝 MCP）→ 结果标注"不可核验"，禁 raw-curl gov.cn 类绕行（提示词层约束，白名单在 opencode config） | delegate 配置 |
| 危险路径防护 | 附件/知识库/合规任务的路径逃逸校验（原产品 v0.2.5 踩过） | store/与端点实现 |

**2026-11-15 B2-5 盘点注记（记账轮）**：上表七项全实现且逐项**真触发实测**（probe-b2-guardrails11.mjs S1-S7，20 checks 复核绿）——①截断=output-guard.ts 双面收口；②限流=retrieval-limit.ts 模块就位（载体 C 类端点现 501，端点实装时强制接入）；③静默收尾加 env 旋钮 JUSCITE_TURN_SILENCE_MS（默认 150s 不变，400ms 档真触发+150s 真值 150,810ms 复验）；④硬上限/熔断既有+400ms 档复测；⑤usage 必发=FIX-11 口径复测；⑥结构层+提示词层 AGENTS.md 落盘（内核采信未 in-vivo 取证，与 EV-02 同类口径如实标注）；⑦=path-guard.ts 共享守卫+C 类端点 501 fail-closed。逐项证据明细见 improvement-log「B2 · SPEC §11 七项护栏逐项盘点与补齐」条。

**2026-11-16 B9 注记**：②限流器已随 B5-1 `67c5090` 真接线（mcp-server 检索源经 limitRetrievalInjection 预算 2000，probe-b5-c2-knowledge 断言在位）——上注"载体 C 类端点现 501、待接入"口径作废；⑥内核采信 in-vivo 取证仍挂账（EV-02 口径不变）。

继承项（非护栏，属功能保留）：officecli MCP server 直连注入（opencode.json mcp 段挂
vendor/officecli 二进制 `mcp` 子命令，arch01 §7——office 文档能力零改写接入 opencode）、
filesystem MCP（壳已带 node-entry）。
