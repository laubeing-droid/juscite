# 契约两端对表（contract-alignment-table）· juscite 0.2.0 runtime × 壳渲染端

- 日期：2026-11-15 · 编制：报告汇编员
- 数据来源：`docs/bug-hunt/03-contract-raw.md`（对抗证伪员 2026-11-15 会话实读的两端行号，发端 git HEAD 82442c2、tsc TSC_OK）+ 三路 findings 佐证。本文为逐字段展开版；所有行号承袭该原始对表（文件未变更，可复核），汇编员未重读 bundle。
- **对表两端**：
  - 发端 = 本仓 runtime（`runtime/src/`，编译产物 `runtime/dist/`）
  - 收端（真规格）= 壳渲染端 bundle，以下列别名引用（均只读审读）：
     - **AppShell** = `../juscite-Kun版/out/renderer/assets/AppShell-CPumORKe.js`
     - **Workbench** = `../juscite-Kun版/out/renderer/assets/Workbench-D3nPo2ps.js`
     - **main**（壳代理）= `../juscite-Kun版/out/main/index.cjs`
     - **技术储备原型参照** = `../juscite-Kun版/juscite/dist/`（换核前实现）
- **裁定基准（任务书钦定）**：消费端代码 > 考古实测 > SPEC 文字。
- **三态记号**：✅ 两端一致 ｜ ❌ 失配（渲染端读、我方没发/形状不同/语义不同）｜ ➖ 渲染端不读（我方发了被忽略，注明是否死重量）。

---

## 0. 渲染端消费入口（事件总闸——所有事件的裁决点）

| 入口 | 位置 | 语义（对表时逐格引用） |
|---|---|---|
| `dispatchJusciteRuntimeEvent(event, sink, …)` | AppShell:4464-4573 | `switch(event.kind)`；**未列 kind → `default: return`（整事件静默忽略，全字段不读）** |
| `emitDelta(event, sink, kind)` | AppShell:4377-4384 | 读 `event.item?.text`、`event.item?.id ?? event.itemId`、`event.seq` → `sink.onDeltas([{text,kind,itemId,seq}])` |
| `emitItem(item, sink, child)` | AppShell:4348-4376 | 按 `item.kind` 分派；**assistant_text / assistant_reasoning 直接 return**；调用侧 `if (event.item) emitItem(...)`——**无 item 则整事件丢弃**（AppShell:4483-4487） |
| 渲染 sink `onDeltas` | AppShell:7672（主聊天）/ AppShell:6812（side chat）/ Workbench:16178（文书） | **追加语义** `liveAssistant += delta.text`；`delta.seq <= appliedSeq` 去重 |
| 壳代理 `mergeAdjacentDelta` | main:19798-19810 | 相邻 delta 合并 = `prev.text + cur.text`（**拼接**） |
| 技术储备原型 runtime delta 发射 | 技术储备原型 `loop/agent-loop.js:3091` | `visibleDelta = textAccumulator.value.slice(emittedVisibleTextLength)`——**增量** |
| 非 delta 事件收帧先 `sink.onSeq(event.seq)` | AppShell:5276-5279 | 推进重连水位（heartbeat 也走这里） |

## 1. 线材基座（所有 kind 共用的外壳字段）

runtime 发端基座（`runtime/src/server/events.ts:28-36`）：`{seq:number, timestamp:ISO字符串, threadId, turnId?, itemId?, kind, …平铺字段}`——无 `data` 包装、camelCase。

| 基座字段 | 渲染端读取 | 判定 |
|---|---|---|
| `kind`（判别字段） | dispatch switch（AppShell:4464-4573） | ✅ 与技术储备原型 contracts/events.js `RuntimeEventBase` 同构 |
| `seq` | delta 去重 `delta.seq <= appliedSeq`（onDeltas 路径）；非 delta 事件 `sink.onSeq(event.seq)`（AppShell:5276-5279） | ✅ |
| `timestamp`（ISO 字符串） | 本次对表未见读取点 | ➖（形状与技术储备原型一致，无失配面） |
| `threadId` / `turnId?` / `itemId?` | 分通道读取（见 §2 各行；`event.itemId` 在 emitDelta 兜底） | ✅ |
| 外壳形状（camelCase 平铺、无 data 包装、item 为完整合同对象） | 与技术储备原型线材逐项同构 | ✅（2026-11-15 载荷形状修复在位；回归守卫 probe-regress-event-shape） |

---

## 2. 事件 kind × 字段矩阵（runtime 实际发出的每种事件，逐格）

### 2.1 turn 生命周期

**turn_started**（发端 turn-manager.ts:60，字段 `{status:'running'}` + turnId）

| 字段 | 渲染端读取 | 判定 |
|---|---|---|
| 整 kind | dispatch 无 case → default return（AppShell:4464-4573） | ➖ 死重量（技术储备原型也发、也忽略——同构）；`seq` 仍经 onSeq 推水位（AppShell:5276-5279） |

**turn_completed**（发端 turn-manager.ts:182，字段 `{status, text:undefined, message:undefined}`）

| 字段 | 渲染端读取 | 判定 |
|---|---|---|
| kind | AppShell:4564 → `onTurnComplete("completed")`，不读字段 | ✅（多余字段无害） |
| status / text / message | 该分支不读 | ➖ |

**turn_failed**（同上，字段 `{status:'failed', text:error, message:error}`）

| 字段 | 渲染端读取 | 判定 |
|---|---|---|
| kind | AppShell:4570-4572 | ✅ |
| message | `onError(event.message ?? event.text)` | ✅ |
| text | 同上（`??` 右侧兜底） | ✅ 双保险 |

**turn_aborted**（同上，字段 `{status:'aborted'}`）

| 字段 | 渲染端读取 | 判定 |
|---|---|---|
| kind | AppShell:4567 → `onTurnComplete("aborted")` | ✅ |

**turn_steered**（发端 turn-manager.ts:206，`{…payload 原样}`）

| 字段 | 渲染端读取 | 判定 |
|---|---|---|
| 整 kind | 无 case → default return | ➖ 死重量（技术储备原型同） |

### 2.2 item 类（经 emitItem 通道；调用侧要求 `event.item` 存在，AppShell:4483-4487）

**item_created（user_message）**（发端 turn-manager.ts:61，`{item:{id,turnId,threadId,role,status,createdAt,kind,text,displayText}}`）

| 字段 | 渲染端读取（`userMessageEventFromItem`，AppShell:4124-4134） | 判定 |
|---|---|---|
| item.id / item.turnId / item.createdAt / item.text / item.displayText | 读取 | ✅ |
| item.attachmentIds | 读取 | ✅（我方不发=可选） |
| item.threadId / role / status | 该函数不读 | ➖ |

**item_created（assistant_text / assistant_reasoning）**（发端 opencode-delegate.ts:215/248，`{item}`）

| 字段 | 渲染端读取 | 判定 |
|---|---|---|
| 整类 | emitItem 直接 return（AppShell:4365-4367）——**助手气泡只从 delta 渲染** | ➖ 有意死重量（技术储备原型同构；这是"收尾必须以 delta 补发"的契约根源） |

**item_completed（assistant）**（发端 opencode-delegate.ts:230/259，`{item}`）

| 字段 | 渲染端读取 | 判定 |
|---|---|---|
| 整类 | 同上忽略 | ➖ 死重量（技术储备原型同构发法） |

**item_created（tool_call）**（发端 opencode-delegate.ts:282，`{item:{…, toolName, callId, toolKind, arguments}}`）

| 字段 | 渲染端读取（`toolEventFromItem`，AppShell:4318-4331） | 判定 |
|---|---|---|
| item.id / callId / toolName / status / isError / output / arguments / toolKind | 读取 | ✅ |
| summary | 读取 | ✅（对表原始数据未标我方缺失为失配） |

**item_created（tool_result）**（发端 opencode-delegate.ts:307，`{item:{…, output, isError}}`）

| 字段 | 渲染端读取（`toolEventFromItem` 同上 + `readableToolOutput`/`toolOutputErrorCode`，AppShell:3782,3796） | 判定 |
|---|---|---|
| output / isError 等 item 字段 | 读取 | ✅ |

**item_created（error item）**（发端 turn-manager.ts:166，失败路径，`{item:{…, message, code?}}`）

| 字段 | 渲染端读取（`systemErrorBlockFromItem`，AppShell:4259-4271） | 判定 |
|---|---|---|
| item.message / item.code | 读取 | ✅ |
| item.details / item.severity | 读取 | ✅（我方不发=可选） |

**item_updated（tool_call）**（发端 opencode-delegate.ts:288，`{item}` 内存推进后全文）

| 字段 | 渲染端读取 | 判定 |
|---|---|---|
| event.item | AppShell:4483-4487 → emitItem 通道；工具块 upsert（AppShell:7707-7714） | ✅（但 **store 不落库**——库与事件流两套真相，缺陷 BH-12，非线材失配） |

### 2.3 delta 类（经 emitDelta 通道——失配集中区）

**assistant_text_delta**（发端 opencode-delegate.ts:227；stub 同病 types.ts:76）

| 字段 | runtime 发端 | 渲染端读取 | 判定 |
|---|---|---|---|
| item.text | **内核 part 全文**（:217 `item.text = String(part.text ?? '')` 原样直发） | `event.item?.text` → `onDeltas` **追加** `liveAssistant += delta.text`（AppShell:7672/6812、Workbench:16178）；壳代理拼接 `prev.text + cur.text`（main:19807）；技术储备原型发增量 slice（agent-loop.js:3091） | ❌ **语义失配（BH-02）**：消费链三方全按增量设计，我方发全文 → 文本按帧数重复膨胀（实证 118ch 真相 → 358ch 渲染，3.0x） |
| item.id ?? itemId | 发（item.id 与顶层 itemId 双通道） | emitDelta 兜底读取（AppShell:4377-4384） | ✅ |
| seq | 发 | delta 去重 `delta.seq <= appliedSeq` | ✅ |
| item 其余合同字段（kind/role/status/createdAt） | 发（完整合同对象） | emitDelta 路径不读 | ➖（delta-1 回归断言仍要求携带完整 item 对象——形状层与技术储备原型同构） |

**assistant_reasoning_delta**（发端 opencode-delegate.ts:250,256）

| 字段 | 判定 |
|---|---|
| item.text | ❌ 同病（同一路径，BH-02；渲染端按 kind=agent_reasoning 同样追加） |

**tool_call_started**（发端 opencode-delegate.ts——**已携完整 item 合同对象**，FIX-22 方案①落地批5 `9947d67`，业主位追认 2026-11-15）

| 字段 | 渲染端读取 | 判定 |
|---|---|---|
| 整事件 | AppShell:4483-4487 `if (event.item) emitItem(...)` | ✅ 已对齐（携带 item，regress-event-shape tool-1 断言守卫） |

**tool_call_finished**（同上，已携完整 item）

| 字段 | 判定 |
|---|---|
| 整事件 | ✅ 已对齐（同 started，与 item_created 同构合同对象） |

### 2.4 其他

**usage**（发端 opencode-delegate.ts:322-334 + types.ts:85-89，**平铺** `{model, tokens:{input,output,reasoning,cache:{read,write}}, cost}`）

| 字段 | runtime 发端 | 渲染端读取 | 判定 |
|---|---|---|---|
| usage（子对象） | **不发** | `case "usage": if (event.usage) sink.onUsage?.(usageFromCore(event.usage))`（AppShell:4555-4556）；字段 `promptTokens/completionTokens/cacheHitTokens/costUsd/…`（usageFromCore，AppShell:4081-4112）；技术储备原型线材 `usage: UsageSnapshotSchema`（技术储备原型 contracts/events.js:160-164） | ❌ **失配（BH-11）**：`event.usage === undefined` → 事件被静默丢弃，用量 UI 永不显示 |
| model / tokens / cost | 发（平铺） | 读取入口不存在（条件已在上一格断掉） | ➖（随整事件丢弃） |

**error**（发端 turn-manager.ts:145/167，`{message}`）

| 字段 | 渲染端读取 | 判定 |
|---|---|---|
| kind | AppShell:4570-4572 | ✅ |
| message | `event.message ?? event.text` | ✅ |
| code | `code==='compaction_summary_fallback'` 分支不读（我们不发该码） | ✅ |

**heartbeat**（发端 sse.ts + http-server.ts:150-156，完整事件帧、占 seq 落库）

| 字段 | 渲染端读取 | 判定 |
|---|---|---|
| 整 kind | dispatch 无 case；但**收帧先 `sink.onSeq(seq)`**（AppShell:5276-5279）推进重连水位 | ✅（语义正确——这正是心跳必须完整帧+占号落库的原因；probe-sse 重启水位回归在守） |

**thread_created / thread_updated**（发端 http-server.ts:218/245，`{title,status}`）

| 字段 | 渲染端读取 | 判定 |
|---|---|---|
| 整 kind | 无 case → default return | ➖ 死重量（技术储备原型同） |

**tool_call_ready**（发端 opencode-delegate.ts 工具 part 首见，`{toolName, callId, readyCount}` + envelope itemId=工具 item id；B2 P1 事件族 2026-11-15）

| 字段 | 渲染端读取 | 判定 |
|---|---|---|
| callId / toolName | `toolReadyFromEvent`（AppShell:4399-4417）**必读**：任一为空/缺失 → return null → `case "tool_call_ready"` 整帧丢弃（AppShell:4479-4483）；非空则 `sink.onTool` upsert 工具卡（status running） | ✅ 已对齐（技术储备原型 ToolCallReadyEvent，技术储备原型 contracts/events.js:123-128；触发=内核工具 part 首见——调用已决定待执行，对应技术储备原型 item 落账后 dispatch 前发射 agent-loop.js:3213-3219） |
| readyCount | `meta.readyCount`（typeof number 才带，AppShell:4412） | ✅（int>0，本 turn 已就绪调用序号；技术储备原型 chunk 路径同携） |
| itemId | `meta.sourceItemId`（可选，AppShell:4409） | ✅ |

**tool_result_upload_wait**（发端 opencode-delegate.ts fireSteer——同 turn steer 续轮（step>0 交换）携带既有 tool_result 再上传；`{status:'waiting', toolResultCount}`；B2 P1 事件族 2026-11-15）

| 字段 | 渲染端读取 | 判定 |
|---|---|---|
| status / toolResultCount | `runtimeStatusFromEvent`（AppShell:4432-4439）→ `sink.onRuntimeStatus`（AppShell:4484-4487）；toolResultCount 非数则 0 | ✅ 已对齐（技术储备原型 ToolUploadStatusEvent，contracts/events.js:129-133；触发口径=技术储备原型 stepIndex>0 且 turn 有 tool_result 才发，agent-loop.js:1835-1845——toolResultCount=0 不发，同守卫） |
| turnId / timestamp | turnKey 取 `event.turnId ?? threadId ?? seq`；createdAt=timestamp | ✅ |

**tool_storm_suppressed**（发端 turn-manager.ts 事件风暴断路器 trip 当刻——FIX-19/BH-20 断路器原只断流不出事件，2026-11-15 B2 P1 事件族补事件；`{toolName, callId, message}` 归因风暴现场最后工具身份；无工具身份的纯文本风暴不发——契约要求 toolName/callId 非空，占位身份即死帧）

| 字段 | 渲染端读取 | 判定 |
|---|---|---|
| callId / toolName | `runtimeStatusFromEvent`（AppShell:4453-4467）**必读**：任一为空 → null → `case "tool_storm_suppressed"` 整帧丢弃（AppShell:4494-4497） | ✅ 已对齐（技术储备原型 ToolStormSuppressedEvent，contracts/events.js:134-139；**触发映射具名差异**：技术储备原型=dispatch 级 repeat-loop 断路器（agent-loop.js:3974-4004），我方无 dispatch 层（内核自执行工具）→ 映射到我们拥有的 §11 事件风暴断路器 trip，erratum candidate 见 §5 注） |
| message | 抑制卡正文（AppShell:4462） | ✅（`event count exceeded 10000 - tool storm suppressed while streaming <tool>`） |
| itemId / turnId / timestamp | itemId 兜底卡 key（AppShell:4458）；turnId/createdAt 同上 | ✅ |

**pipeline_stage**（发端 opencode-delegate.ts 交换生命周期 setup→input_received→pre_send→post_send→response_received + stub 回退档同发；`{stage, label, details?}`；B2 P1 事件族 2026-11-15）

| 字段 | 渲染端读取 | 判定 |
|---|---|---|
| 整 kind | dispatch 无 case → default return（AppShell:4464-4573） | ➖ 死重量（技术储备原型同构也发也忽略）；`seq` 仍经 onSeq 推水位（AppShell:5276-5279） |
| stage / label / details | 本次对表未见读取点 | ➖（形状对齐技术储备原型 PipelineStageEvent，contracts/events.js:172-177 + PipelineStage 12 值枚举 :43-56；label=技术储备原型 PIPELINE_STAGE_LABELS 稳定表 agent-loop.js:126-140；details 键 camelCase——stepIndex/stopReason/toolCallCount 技术储备原型口径。实现面为 delegate 真实阶段——内核内部步骤（input_cached/input_routed/input_compressed/input_remembered/prefix_stability_warning/pre_start/post_start）无 delegate 侧对应动作，诚实不发） |

---

## 3. 渲染端会处理、runtime 从不发出的 kind（缺失面，非失配）

`approval_requested`（读 approvalId/toolName/summary，AppShell:5308-5331——白名单降级路径不触发，具名在档）、`approval_resolved`、`user_input_requested/resolved`、`compaction_started/completed`、`goal_*`、`todos_*`、`tool_catalog_changed`。

全部走 501/不可用降级（decision #9 具名降级边界），渲染端 tolerate 缺失 ✅。
（2026-11-15 B2 P1 事件族移出四 kind：`tool_call_ready`、`tool_result_upload_wait`、`tool_storm_suppressed`、`pipeline_stage` 已实现发射，见 §2.4 对应行。）

---

## 4. 线程 REST 对表

### 4.1 响应侧

| 端点 | runtime 响应（http-server.ts） | 渲染端解析处（读的字段） | 判定 |
|---|---|---|---|
| `GET /v1/threads` | `{threads:[ContractThread]}`（:204） | `body.threads.map(threadFromCore)`（AppShell:4699-4701）；threadFromCore 读 id/title/updatedAt/model/mode/workspace/status（AppShell:3718-3737） | ✅（列表面 model 未钳制=两面不一致缺陷 BH-15，非线材失配） |
| `POST /v1/threads` | ContractThread（:219） | threadFromCore | ✅；请求体 approvalPolicy/sandboxMode 我方静默忽略（渲染必发，AppShell:4708-4716）——低危注记 |
| `GET /v1/threads/{id}` | `{…ContractThread, model:served, status:动态, runningTurnId?, latestAssistantText?}`（:227-235） | `getThreadDetail`（AppShell:4726-4758）读 **thread.turns[]（含 items/attachmentIds/…）**、**thread.latestSeq**、thread.status、thread.goal、thread.todos；`selectThread`（AppShell:8961/8989）以 latestSeq 为 SSE 起点 `subscribeThreadEventsWithRecovery(p, id, latestSeq,…)` | ❌ **缺 turns[]/latestSeq（BH-01）**：历史块恒空、SSE 每次从 0 全量重放（`latestSeq ?? 0` 的兜底碰巧能重建）；另壳 IM 轮询 `waitForAssistantResult`/`resolveReusableThread` 读 `detail.turns`（main bundle）同样落空；自造字段 runningTurnId/latestAssistantText 壳零消费（➖）；goal/todos 缺失=能力未开（✅ 可容忍） |
| `GET /v1/threads/{id}/turns/{tid}` | `{id,threadId,status,error,createdAt,updatedAt,items[]}`（:277-285） | 渲染端主聊天不调用（历史走 getThreadDetail+SSE）；壳 IM 轮询走 GET thread | ✅ 形状合理；但 items[] 快照永不收敛（BH-12 库内僵尸 running） |
| `POST …/turns` | `{threadId,turnId,userMessageItemId}`（:264） | `parsed.threadId/turnId/userMessageItemId`（AppShell:4825-4833） | ✅；请求体 reasoningEffort/guiPlan 静默忽略；**attachmentIds 静默吞**（:258 只拦 `body.attachments`，渲染端实际发 `attachmentIds`，AppShell:4783-4784）——低危暗口（BH-21） |
| `POST …/interrupt` | `{ok,discard}` | 仅看 HTTP ok（AppShell:4855-4862） | ✅ |
| `POST …/steer` | `{ok}` | 仅看 HTTP ok（AppShell:4843-4848）；请求体 `{text}` 我方读取 ✅（types.ts:134-141） | ✅ |
| `PATCH /v1/threads/{id}` | ContractThread | rename/archive 只看 ok | ✅ |
| `DELETE /v1/threads/{id}` | `{ok:true}` | 只看 ok | ✅ |
| `GET /v1/runtime/info` | RuntimeInfoResponse + capabilities.web.{fetch,search}（:167-200） | `getRuntimeInfo`（AppShell:5064-5074）透传；capabilities.web 无守卫读取已被我方满足 | ✅ |
| `GET /v1/usage` | ~~`{threads[],total}`（inputTokens/outputTokens…）~~ → `?group_by=thread` 已回技术储备原型 `{group_by,buckets[],totals}`（蛇形字段，对齐技术储备原型 buildThreadUsageResponse；http-server.ts buildThreadUsageGrouping，FIX-11 2026-11-15）；无参默认 `{threads[],total}` 保留（probe-deferred-stubs 钉住） | **有消费点（勘误）**：懒加载 chunk `use-thread-usage-s-7Tv2Z3.js` 的 `loadThreadUsage` 读 `parsed.buckets[].thread_id + input_tokens/…`（作曲区用量条），SettingsView 读 `parsed.totals.token_economy_savings_*`；首轮 grep 只扫了 AppShell/Workbench 漏了懒 chunk | ✅（FIX-11 已修，装机 CDP 实测气泡底部「69 tokens·cache 100%·1 回合」） |

### 4.2 请求侧（壳→runtime 实际发的形状，01 路 IM 40 端点形状核对）

- IM turn body `{prompt, mode, displayText?, model?}` 无 attachments——runtime 全收 ✅；turns/interrupt/steer/建线程/改名的请求侧形状全部对上；404→重建线程语义（runtime 返回 not_found 404）对上。**唯一"流断级"断点（功能死路）在响应侧**：GET thread 缺 turns[]（BH-01）——01 路 IM 面 40 端点核对的原始口径。请求侧另有一处**低危暗口**（非流断级，不与上句矛盾）：POST turns 的 `attachmentIds` 被静默吞（BH-21，字段被收下但忽略、属渲染端附件面而非 IM 轮询面，见下行与 §4.1 POST turns 行）。
- 渲染端 POST threads 必发 approvalPolicy/sandboxMode、POST turns 可发 attachmentIds/reasoningEffort/guiPlan——runtime 侧前者静默忽略、中者静默吞（BH-21）、后者未实现面。

---

## 5. 失配汇总（❌ 清单 → 缺陷映射）

| ❌ 项 | 所在格 | 缺陷单 |
|---|---|---|
| assistant_text_delta / assistant_reasoning_delta 的 item.text 语义（全文 vs 增量） | §2.3 | BH-02（高）／spec 勘误 SE-01 |
| usage 无 event.usage 子对象 | §2.4 | BH-11（中） |
| GET /v1/threads/{id} 缺 turns[]/latestSeq | §4.1 | BH-01（高，cross-confirmed） |
| tool_call_started / tool_call_finished 无 item（死帧） | §2.3 | **已闭合**：FIX-22 方案①补携 item（批5 `9947d67`，业主位追认 2026-11-15；§2.3 两行已翻 ✅） |
| POST turns 静默吞 attachmentIds | §4.1/§4.2 | BH-21（低） |

其余逐格汇总（口径：上表 ❌/➖ 之外的全部格子）：§2.1 turn_completed/turn_failed/turn_aborted ✅（turn_started/turn_steered ➖ 死重量，技术储备原型同构）；§2.2 item 类 7 形态全部 ✅（item_updated 附带 BH-12 库侧注记，非线材失配）；§2.4 error ✅、heartbeat ✅（onSeq 推水位）、thread_created/updated ➖（技术储备原型同）、tool_call_ready ✅、tool_result_upload_wait ✅、tool_storm_suppressed ✅（触发映射具名差异，erratum candidate：SPEC §3 P1 事件族按消费端代码对齐——技术储备原型 dispatch 级断路器语义在无 dispatch 层架构上映射为事件风暴断路器 trip 归因发射）、pipeline_stage ➖（死重量，技术储备原型同构，载荷形状对齐）；§4.1 REST 共 **11 端点 = 8 ✅ + 2 ❌（上表 BH-01/BH-21）+ 1 ➖（GET /v1/usage 无消费者）**；线材基座（§1）✅；§3 缺失面其余 kind tolerate 降级 ✅（本批四 kind 已移出转正）。
