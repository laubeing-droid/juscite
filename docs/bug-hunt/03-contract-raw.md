# 03 契约对表原始数据（对抗证伪员 · 2026-11-15）

> 对表两端：
> - **发端** = 本仓 runtime（`runtime/src/`，编译产物 `runtime/dist/`，git HEAD 82442c2，tsc TSC_OK）
> - **收端（真规格）** = Kun版壳渲染端 bundle `../juscite-Kun版/out/renderer/assets/AppShell-CPumORKe.js`（下称 **AppShell**）、`../juscite-Kun版/out/renderer/assets/Workbench-D3nPo2ps.js`（下称 **Workbench**）、壳代理 `../juscite-Kun版/out/main/index.cjs`（下称 **main**）——均只读。
> - 裁定基准（任务书）：**消费端代码 > 考古实测 > SPEC 文字**。
>
> 三态记号：✅ 两端一致 ｜ ❌ 失配（渲染端读、我方没发/形状不同）｜ ➖ 渲染端不读（我方发了被忽略，注明是否死重量）。
> 行号均为本次会话实读位置（文件未变更，可复核）。

## 0. 渲染端消费入口（事件总闸）

| 入口 | 位置 | 语义 |
|---|---|---|
| `dispatchJusciteRuntimeEvent(event,sink,…)` | AppShell:4464-4573 | `switch(event.kind)`；未列 kind → `default: return`（静默忽略） |
| `emitDelta(event,sink,kind)` | AppShell:4377-4384 | 读 `event.item?.text`、`event.item?.id ?? event.itemId`、`event.seq` → `sink.onDeltas([{text,kind,itemId,seq}])` |
| `emitItem(item,sink,child)` | AppShell:4348-4376 | 按 `item.kind` 分派；**assistant_text/assistant_reasoning 直接 return**；读 `event.item`（无 item 则整事件丢弃，AppShell:4483-4487） |
| 渲染 sink `onDeltas` | AppShell:7672（主聊天）/ AppShell:6812（side chat）/ Workbench:16178（文书） | **追加语义** `liveAssistant += delta.text`；`delta.seq <= appliedSeq` 去重 |
| 壳代理 `mergeAdjacentDelta` | main:19798-19810 | 相邻 delta 合并 = `prev.text + cur.text`（**拼接**） |
| 原版 runtime delta 发射 | `../juscite-Kun版/juscite/dist/loop/agent-loop.js:3091` | `visibleDelta = textAccumulator.value.slice(emittedVisibleTextLength)`——**增量** |
| 每非 delta 事件先 `sink.onSeq(event.seq)` | AppShell:5276-5279 | 推进重连水位（heartbeat 也走这里） |

## 1. 事件 kind × 字段矩阵（我方实际会发出的 kind）

线材基座（events.ts:28-36）：`{seq:number, timestamp:ISO字符串, threadId, turnId?, itemId?, kind, …平铺字段}`，无 `data` 包装、camelCase——与原版 contracts/events.js `RuntimeEventBase` 一致 ✅。

### 1.1 turn 生命周期
| kind | 我方发端（字段） | 渲染端读取 | 判定 |
|---|---|---|---|
| `turn_started` | turn-manager.ts:60 `{status:'running'}`+turnId | 无 case → default 忽略 | ➖ 死重量（原版也发、也忽略——同构） |
| `turn_completed` | turn-manager.ts:182 `{status,text:undefined,message:undefined}` | AppShell:4564 → `onTurnComplete("completed")`，不读字段 | ✅（多余字段无害） |
| `turn_failed` | 同上 `{status:'failed',text:error,message:error}` | AppShell:4570-4572 → `onError(message ?? text)` | ✅ message/text 双保险 |
| `turn_aborted` | 同上 `{status:'aborted'}` | AppShell:4567 → `onTurnComplete("aborted")` | ✅ |
| `turn_steered` | turn-manager.ts:206 `{…payload 原样}` | 无 case → 忽略 | ➖ 死重量（原版同） |

### 1.2 item 类
| kind | 我方发端 | 渲染端读取 | 判定 |
|---|---|---|---|
| `item_created`(user_message) | turn-manager.ts:61 `{item:{id,turnId,threadId,role,status,createdAt,kind,text,displayText}}` | emitItem→`userMessageEventFromItem`（AppShell:4124-4134）读 id/turnId/createdAt/text/displayText/attachmentIds | ✅（attachmentIds 我方不发=可选） |
| `item_created`(assistant_text/reasoning) | opencode-delegate.ts:215/248 `{item}` | emitItem 直接 return（AppShell:4365-4367） | ➖ 有意死重量（气泡只走 delta） |
| `item_completed`(assistant) | opencode-delegate.ts:230/259 `{item}` | 同上忽略 | ➖ 死重量（原版同构发法） |
| `item_created`(tool_call) | opencode-delegate.ts:282 `{item:{…,toolName,callId,toolKind,arguments}}` | emitItem→`toolEventFromItem`（AppShell:4318-4331）读 id/callId/toolName/summary/status/isError/output/arguments/toolKind | ✅ |
| `item_created`(tool_result) | opencode-delegate.ts:307 `{item:{…,output,isError}}` | 同上 + `readableToolOutput`/`toolOutputErrorCode`（AppShell:3782,3796） | ✅ |
| `item_created`(error item) | turn-manager.ts:166 `{item:{…,message,code?}}`（失败路径） | emitItem→`systemErrorBlockFromItem`（AppShell:4259-4271）读 message/code/details/severity | ✅（details/severity 我方不发=可选） |
| `item_updated`(tool_call) | opencode-delegate.ts:288 `{item}`（内存推进后全文） | AppShell:4483-4487 → 同 emitItem 通道，upsert 工具块（AppShell:7707-7714） | ✅（但**store 不落库**，见 findings F-03） |
| `assistant_text_delta` | opencode-delegate.ts:227 `{item}`（item.text=**内核 part 全文**）；stub 同病 types.ts:76 | emitDelta 读 `event.item.text` → onDeltas **追加**（AppShell:7672）；壳代理拼接（main:19807） | ❌ **语义失配**：消费链三方全部按增量设计（原版 agent-loop.js:3091 发 slice 增量），我方发全文 → 文本重复膨胀（实证 3.0x/5 条 delta，probes/repromats/falsify/probe-r1） |
| `assistant_reasoning_delta` | opencode-delegate.ts:256（同上全文） | 同上（kind=agent_reasoning） | ❌ 同病（同一路径） |
| `tool_call_started` | opencode-delegate.ts:283 `{toolName,callId}`（**无 item**） | AppShell:4483-4487：`if (event.item) emitItem(...)`——**无 item 整事件丢弃** | ❌ 形状失配（原版 ItemEvent 携带 item；我方为死帧——实际渲染由 item_created 承载，影响轻） |
| `tool_call_finished` | opencode-delegate.ts:308 `{toolName,callId}`（无 item） | 同上 | ❌ 同上（死帧） |

### 1.3 其他
| kind | 我方发端 | 渲染端读取 | 判定 |
|---|---|---|---|
| `usage` | opencode-delegate.ts:322-334 `{model, tokens:{input,output,reasoning,cache:{read,write}}, cost}`（平铺） | AppShell:4555-4556 `if (event.usage) sink.onUsage?.(usageFromCore(event.usage))`——读 **event.usage** 子对象，字段 promptTokens/completionTokens/cacheHitTokens/costUsd…（AppShell:4081-4112；原版线材 events.js:160-164 `usage: UsageSnapshotSchema`） | ❌ **失配**：我方无 `usage` 子对象 → 渲染端用量永不显示（事件被静默丢弃） |
| `error` | turn-manager.ts:145/167 `{message}` | AppShell:4570-4572 `event.message ?? event.text`；`code==='compaction_summary_fallback'` 分支不读 | ✅ |
| `heartbeat` | sse.ts + http-server.ts:150-156（完整帧，占 seq 落库） | dispatch 无 case；但收帧先 `sink.onSeq(seq)`（AppShell:5276-5279）推进重连水位 | ✅（语义正确——正是落库+占号的原因） |
| `thread_created` / `thread_updated` | http-server.ts:218/245 `{title,status}` | 无 case → 忽略 | ➖ 死重量（原版同） |
| `pipeline_stage` | 我方不发 | AppShell 无 case | —（P1，原版发、渲染也不读） |

### 1.4 渲染端会处理、我方**从不发出**的 kind（缺失面，非失配）
`approval_requested`（读 approvalId/toolName/summary，AppShell:5308-5331——白名单降级路径不触发，具名在档）、`approval_resolved`、`user_input_requested/resolved`、`tool_call_ready`（读 callId/toolName，AppShell:4386-4404）、`compaction_started/completed`、`goal_*`、`todos_*`、`tool_catalog_changed`、`tool_storm_suppressed`、`tool_result_upload_wait`。全部走 501/不可用降级（decision #9），渲染端 tolerate 缺失 ✅。

## 2. REST 响应对表

| 端点 | 我方响应（http-server.ts） | 渲染端解析处（读的字段） | 判定 |
|---|---|---|---|
| `GET /v1/threads` | `{threads:[ContractThread]}`（:204） | `body.threads.map(threadFromCore)`（AppShell:4699-4701）；threadFromCore 读 id/title/updatedAt/model/mode/workspace/status（AppShell:3718-3737） | ✅ |
| `POST /v1/threads` | ContractThread（:219） | threadFromCore | ✅；请求体 approvalPolicy/sandboxMode 我方静默忽略（渲染必发，AppShell:4708-4716）——低危注记 |
| `GET /v1/threads/{id}` | `{…ContractThread, model:served, status:动态, runningTurnId?, latestAssistantText?}`（:227-235） | `getThreadDetail`（AppShell:4726-4758）读 **thread.turns[]（含 items/attachmentIds/…）**、**thread.latestSeq**、thread.status、thread.goal、thread.todos；`selectThread`（AppShell:8961-8989）以 latestSeq 为 SSE 起点 | ❌ **缺 turns[]/latestSeq**：历史块恒空、SSE 每次从 0 全量重放（`latestSeq ?? 0` 的副作用碰巧能重建）；goal/todos 缺失=能力未开（✅ 可容忍） |
| `GET /v1/threads/{id}/turns/{tid}` | `{id,threadId,status,error,createdAt,updatedAt,items[]}`（:277-285） | 渲染端主聊天不调用（历史走 getThreadDetail+SSE）；壳 IM 轮询走 GET thread | ✅ 形状合理；但 items[] 快照永不收敛（F-03） |
| `POST …/turns` | `{threadId,turnId,userMessageItemId}`（:264） | `parsed.threadId/turnId/userMessageItemId`（AppShell:4825-4833） | ✅；请求体 reasoningEffort/guiPlan 静默忽略；**attachmentIds 静默吞**（:258 只拦 `body.attachments`，渲染端实际发 `attachmentIds`，AppShell:4783-4784）——低危注记 |
| `POST …/interrupt` | `{ok,discard}` | 仅看 HTTP ok（AppShell:4855-4862） | ✅ |
| `POST …/steer` | `{ok}` | 仅看 HTTP ok（AppShell:4843-4848）；请求体 `{text}` 我方读取 ✅（delegate steer types.ts:134-141） | ✅ |
| `PATCH /v1/threads/{id}` | ContractThread | rename/archive 只看 ok | ✅ |
| `DELETE /v1/threads/{id}` | `{ok:true}` | 只看 ok | ✅ |
| `GET /v1/runtime/info` | RuntimeInfoResponse + capabilities.web.{fetch,search}（:167-200） | `getRuntimeInfo`（AppShell:5064-5074）透传；capabilities.web 无守卫读取已被我方满足 | ✅ |
| `GET /v1/usage` | `{threads[],total}`（inputTokens/outputTokens…，:301-328） | 渲染端无消费点（grep `v1/usage` AppShell/Workbench 零命中）；仅探针使用 | ➖（自说自话面，暂无消费者） |

## 3. 复现脚本索引（probes/repromats/falsify/）

| 脚本 | 覆盖 | 本会话实跑结果 |
|---|---|---|
| probe-r1-delta-append.mjs | F-01 delta 语义失配（spawned+stub，按渲染端语义重放） | rendered=358ch vs truth=118ch（3.0x） |
| probe-r2-lifecycle.mjs | interrupt 幂等/discard 复活/items 残留/eventstorm/hardcap（in-process 剧本） | A/B/C/D/D4/E 全 PASS（B2/B3/C2/C3/D4 即 finding 证据） |
| probe-r3-seq-watermark.mjs | 水位恢复/双实例冲突/心跳占号/双线程隔离 | 全 PASS（B1=C-08 机理，C1 假设被推翻） |
| probe-r4-sse-interleave.mjs | 重放×实时交错/多订阅者/since_seq 优先级/心跳帧 | 全 PASS |
| probe-r5-decay.mjs | 事件表膨胀重放成本/慢消费者内存（--expose-gc） | 全 PASS（B1=+13MB 证据） |

基线回归（本会话实跑）：`node probes/probe-health.mjs --port 18871` PASS；`node probes/probe-sse.mjs --port 18872` PASS；`node runtime/node_modules/typescript/bin/tsc -p runtime/tsconfig.json` TSC_OK。
