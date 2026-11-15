# 03 对抗证伪员 findings（2026-11-15，git HEAD 82442c2）

> 立场：假设这段代码是错的，逐条构造反例。复现脚本全部在 `probes/repromats/falsify/`（本会话实跑，stub/in-process，零真内核额度——realModelTurns=0）。
> 基线注记：本会话复跑 tsc TSC_OK、probe-health PASS、probe-sse PASS（端口 18871/18872）。
> 原始对表数据（事件 kind × 字段矩阵 + 渲染端证据行号）见 `docs/bug-hunt/03-contract-raw.md`。

## 一、Findings（按严重度排序）

### F-01【高｜confirmed】流式 delta 携带全文，渲染端全链路按增量消费 → 回复文本重复膨胀
- **where**: runtime/src/delegate/opencode-delegate.ts:217,227（text）/ :250,256（reasoning）；runtime/src/delegate/types.ts:76（StubDelegate 同病，本轮实证即 stub 路径）
- **维度**: 契约对表
- **复现**: `node probes/repromats/falsify/probe-r1-delta-append.mjs`（端口 18861）——stub 回复 118 字符、5 条 delta，按渲染端语义重放得 **358 字符（3.0x）**，肉眼可见 `"[juscite runtime] delega[juscite runtime] delegate = stub; o…"`。真内核流（part.updated 逐 token 全文）delta 数十倍于此，膨胀近似 O(n²)。
- **证据链（消费端 > 考古 > SPEC）**：渲染端 onDeltas 是追加 `liveAssistant += delta.text`（AppShell-CPumORKe.js:7672/6812，Workbench:16178）；壳代理合并也是拼接 `prev.text + cur.text`（Kun版 out/main/index.cjs:19807）；**原版 runtime 发的就是增量**（juscite/dist/loop/agent-loop.js:3091 `slice(emittedVisibleTextLength)`）。我方 2026-11-15 修复把"每条 delta 携带完整累积 item"当对齐口径，误读了 emitDelta——emitDelta 只透传，替换语义不存在于任何一层。
- **archiveRef**: 已修条目「事件/条目载荷形状与渲染端契约不匹配」(2026-11-15) 的残留——该修复让气泡"出现"了，但文本语义错。
- **修复方向（供总包参考，不动手）**: delegate 侧对每 partID 维护 `emittedLength`，线材发 `part.text.slice(emittedLength)`（守卫 seed 时首帧为空则不发）；stub 同改。收尾"补发全文 delta"的既有口径需改为"补发剩余增量"。

### F-02【中｜confirmed】interrupt(discard) 后迟到事件无守卫：幽灵 item 经事件流复活
- **where**: runtime/src/delegate/turn-manager.ts:89-94（emit 包装只计数+熔断，不检查 signal.aborted）；对照 :97（createItem 有守卫）
- **维度**: interrupt 竞态（任务书点名路径：item_updated/usage/error 是否走同一守卫——**不走**）
- **复现**: `probe-r2-lifecycle.mjs` B2/B3——interruptTurn(discard) 完成（turn_aborted 在第 3 号事件）后，delegate 迟到的 `item_created`（seq 5）+ `assistant_text_delta` 仍写入事件表并推给 SSE 订阅者；items 表干净（B1 守卫有效）。
- **影响**: 丢弃语义只在 store 层成立；渲染端（实时+SSE 重放）会看到已终态 turn 之后的幽灵气泡/增量。`item_updated`/`usage`/`error` 迟到事件同理可穿透。
- **archiveRef**: 已修条目「interrupt(discard) 假成功」(2026-11-15) 的残留——store 守卫加了，事件通道漏了。
- **修复方向**: runTurn 的 emit 包装加 `signal.aborted → 丢弃`（与 createItem 同一守卫面）；或 interruptTurn 后给 delegate 的 onEvent 立即解绑（现要等 settle 后 execute finally 才 off）。

### F-03【中｜confirmed】items 表永不收敛：item_updated 不回写、finishTurn 不收敛 open items
- **where**: runtime/src/store/db.ts:197-242（Store 无 updateItem/update 路径）；runtime/src/delegate/turn-manager.ts:176-185（finishTurn 注释写"Converge open items"但实现只改 turn 行）
- **维度**: turn 生命周期（任务书点名：turn_failed 后 items 残留 running——confirmed）
- **复现**: `probe-r2-lifecycle.mjs` C2/C3——tool_call 创建为 running、中途状态推进（item_updated 事件已发）、delegate 抛错收敛 failed 后，**store 与 GET /v1/threads/{id}/turns/{tid} 回显 `tool_call:running`**（事件流里是 completed，库是 running——两套真相）。成功路径同样：工具跑完后库里永远 running。
- **影响**: 主聊天渲染走 SSE 不读 turn JSON（当前无直接 UI 伤害），但 IM/壳轮询与任何未来读 items 的消费方拿到僵尸 running；且 items 表作为"历史重建"数据源（见 F-05 的 turns[] 缺失）一旦被补上，会回放出全部 running 工具块。原版语义（approval→expired、user_input→cancelled 收敛，arch01 §2.4）未复刻。
- **archiveRef**: 新发现。

### F-04【中｜confirmed】usage 事件形状失配：渲染端读 event.usage 子对象，我方发平铺 tokens/cost
- **where**: runtime/src/delegate/opencode-delegate.ts:322-334、runtime/src/delegate/types.ts:85-89
- **维度**: 契约对表
- **证据**: 渲染端 `case "usage": if (event.usage) sink.onUsage?.(usageFromCore(event.usage))`（AppShell:4555-4556），读 `usage.promptTokens/completionTokens/cacheHitTokens/costUsd/…`（AppShell:4081-4112）；原版线材 `usage: UsageSnapshotSchema`（juscite/dist/contracts/events.js:160-164）；我方发 `{model, tokens:{input,output,reasoning,cache:{read,write}}, cost}` → `event.usage===undefined` → **用量在 UI 永不显示**（事件被静默丢弃）。§11 成本护栏的可观测出口在消费端断链。
- **复现**: 代码级对表（03-contract-raw.md §1.3）；stub 流里 usage 事件形状见 probe-r1 收帧。
- **archiveRef**: 已修条目「usage 必发」(2026-11-15) 的残留——必发做到了，形状不对等于白发。
- **修复方向**: 发 `{usage:{promptTokens,completionTokens,reasoningTokens,cacheHitTokens,cacheMissTokens,costUsd,…}}`（对齐 UsageSnapshot 字段名），tokens 平铺结构留给探针另读或删。

### F-05【中｜confirmed】GET /v1/threads/{id} 缺 turns[]/latestSeq：历史重建空转 + 每次选线程全量重放
- **where**: runtime/src/server/http-server.ts:222-236
- **维度**: 契约对表（线程 REST）
- **证据**: 渲染端 `getThreadDetail`（AppShell:4726-4758）以 `thread.turns[].items` 建历史块、`thread.latestSeq` 为 SSE 订阅起点（selectThread AppShell:8961/8989 `subscribeThreadEventsWithRecovery(p, id, latestSeq,…)`）；我方响应只有 `runningTurnId/latestAssistantText`。结果：**blocks 恒空**，靠 `latestSeq ?? 0` 的兜底触发 since_seq=0 全量重放把历史"碰巧"重建起来（且叠加 F-01 后重放文本重复膨胀）；latestTurnId undefined 使 busy 恢复（recoverActiveTurn）退化。
- **放大效应（长会话）**: R5 实测 1000 事件 ≈ 311KB/1.9ms——每次选线程传输/处理全量 N 事件，10k 熔断只封单 turn，线程级事件无修剪上限。
- **archiveRef**: 新发现。

### F-06【低｜confirmed】SSE 慢消费者无背压：res.write 返回值被忽略，服务端内存无界堆积
- **where**: runtime/src/server/sse.ts:10-12（writeSseEvent 不看 write() 返回值）
- **维度**: 长会话衰减
- **复现**: `node --expose-gc probes/repromats/falsify/probe-r5-decay.mjs` B1/B2——零消费订阅者 + 3000×~350B 事件 → 服务端 RSS **+13MB**（payload 仅 ~1MB）；无订阅者对照 +2MB。无任何断连/丢弃策略，壳代理 15s 首包超时+重连场景下每个死连接持续膨胀。
- **附**: 心跳按订阅者独立占号落库（R4 E4：双订阅者 15s 内 +2 条心跳行）——多订阅/频繁重连会放大事件表增长（每订阅 5.76k 行/天）。
- **archiveRef**: 新发现。

### F-07【低｜confirmed（机理）/unconfirmed（现场可达）】同步风暴下护栏竞速落败：eventstorm 熔断可被绕过
- **where**: runtime/src/delegate/turn-manager.ts:121-135（Promise.race：execute 同步跑完即已 resolve，trip 的 rejection 排在其后）
- **维度**: turn 生命周期（护栏 trip 与正常完成同毫秒竞速——任务书点名，机理坐实）
- **复现**: `probe-r2-lifecycle.mjs` D4——delegate 在 execute 调用当刻同步 emit 10001 事件（无 await），trip('eventstorm') 照常触发，但 turn 终态 **completed**、无 error 事件（异步风暴对照 D1-D3 正常 failed）。
- **可达性**: 现有两个 delegate（stub 20ms sleep / opencode 跨宏任务 SSE）均无法同步内爆>10000 事件，现场不可达；但这是护栏实现的机理缺陷，换任何"事件在 execute 同步段内产生"的 delegate 即失效。
- **archiveRef**: 新发现。

### F-08【低｜confirmed（机理）/unconfirmed（现场可达）】双 EventBus 实例共用同库：seq PK 冲突直接抛穿 emit
- **where**: runtime/src/server/events.ts:60-74（cache-once 每实例独立，跨实例不互斥）
- **维度**: seq 分配（任务书点名"cache-once 窗口两线程同时首写"——同线程双实例变体坐实，双线程变体 cleared 见 C-07）
- **复现**: `probe-r3-seq-watermark.mjs` B1——两个 EventBus 同库交错写：第二个同 seq INSERT 抛 `UNIQUE constraint failed: events.thread_id, events.seq`，异常从 emit 冒泡（若发生在 turn 流程=500 面）。附带澄清：冲突不会留 seq 空洞（撞号 seq 由对方实例落库，序列仍稠密，R3 C1 原假设被推翻）。
- **可达性**: 需两个 runtime 进程同 dataDir 并发写——壳 watchdog 杀旧起新为顺序操作，未观察到实际并发窗口。
- **archiveRef**: 已修条目「runtime 重启后 seq 水位不复位」(2026-11-15) 的边界残留——顺序重启已修，并发双活未设防。

### F-09【低｜confirmed】POST turns 静默吞 attachmentIds（不静默丢纪律漏一角）
- **where**: runtime/src/server/http-server.ts:255-272（只拦 `body.attachments` 非空 501；渲染端实际字段名是 `attachmentIds`，AppShell:4783-4784）
- **复现**: 代码对表（03-contract-raw.md §2）。实际可达性低（上传端点本身 501，正常流程拿不到 id），但一旦附件能力补齐，这里就是静默丢内容的暗口。reasoningEffort/guiPlan 同被静默忽略（原版支持，属未实现面，非失配）。
- **archiveRef**: 新发现（与 decision #9 具名降级边界重叠）。

### F-10【spec-erratum-candidate】SPEC §5 映射表未规定 delta 线材语义，施工照内核全文直发
- **where**: docs/spec-shim-runtime.md:97-99（只写"part 全文, delta?"，未规定转发形状）
- **冲突**: 消费端代码（AppShell:7672 追加 / main:19807 拼接）与原版实现（agent-loop.js:3091 增量）三方一致要求**增量**；SPEC 文字未写，施工据"内核携带全文"直发全文（F-01 根因之一）。建议勘误 §5：明确"线材 delta=增量（对 part 全文做 emittedLength 差分）"。按纪律**不停车**，继续干活，待业主裁定。

## 二、Cleared 清单（反例被代码扛住，同为成果）

| # | 反例假设 | 结果 | 证据 |
|---|---|---|---|
| C-01 | abort 后 completed 迟到会二次翻转终态 | 扛住：finishTurn 状态门（turn-manager.ts:179）只放 running/queued，迟到 resolve 无效 | R2 A1/A2 |
| C-02 | discard 后迟到 createItem 复活 items | 扛住：signal.aborted 守卫（turn-manager.ts:97） | R2 B1/B4 |
| C-03 | SSE 重放批与实时流交错乱序/丢失/重复 | 扛住：重放与订阅同同步段完成，liveFrom 过滤单调；早/晚双订阅者序列呈前缀关系 | R4 A1/A2/B1/B2 |
| C-04 | Last-Event-ID 与 since_seq 冲突时错用 header | 扛住：query 优先（http-server.ts:137），首帧 id=3 而非 6 | R4 C1/D1 |
| C-05 | 心跳为注释行/不落库 → 重连丢事件 | 扛住：完整事件帧+占号落库+重放可见 | R4 E1-E3；probe-sse 回归 PASS |
| C-06 | 心跳占号与真实事件竞争产生重复 seq | 扛住：交替 emit 严格 +1 单调 | R3 D1/D2 |
| C-07 | 双线程同时首写 cache-once 窗口串号 | 扛住：Map 按 threadId 隔离，各自从 1 稠密 | R3 E1 |
| C-08 | 重启后 seq 从 1 重数 → PK 冲突 | 扛住：cache-once 从 maxSeqOf 恢复（顺序重启场景） | R3 A1/A2；probe-sse 重启水位样本 |
| C-09 | PK 冲突后 seq 空洞 | 被推翻：撞号 seq 由对方实例落库，序列恒稠密 | R3 C1 |
| C-10 | 万条熔断只是纸面（不可触发） | 扛住：异步路径 10001 事件 → failed + "event storm breaker" error 事件，1252ms 收敛（EVENT_CAP 固定 10000 非 env 可调，用真实路径直接打穿） | R2 D1-D3 |
| C-11 | hardcap 只能 30min 档测不了 | 扛住：JUSCITE_TURN_HARD_CAP_MS=150 → aborted + hard cap error 文案 | R2 E1/E2 |
| C-12 | finishTurn('completed') 传 error:undefined 会让 better-sqlite3 抛错 | 被推翻：undefined 绑定按 NULL 处理（本会话 node -e 实测） | 见会话记录 |
| C-13 | partID Map 跨 turn 累积泄漏 | 扛住：LiveTurn 三 Map 随 execute() finally 释放；悬挂 delegate 由 hardcap 兜底收敛（opencode-delegate.ts:111-115） | 代码推演（无泄漏路径） |
| C-14 | 千条级事件表重放衰减 | 扛住：100/500/1000 条重放 0.4/1.0/1.9ms 线性，膨胀表上单 emit O(1)（cache 命中） | R5 A1/A2 |
| C-15 | 崩溃恢复清扫缺失（僵尸 running turn） | 扛住：boot 清扫 + startTurn 中途失败兜底（serve-entry.ts:141-147；本会话未重跑专项，引用基线 probe-crash-recovery PASS） | 基线 |

## 三、工法卡素材建议（3-5 条）

1. **"形状对了，语义错了"的契约验证盲区**：对表逐字段核对 kind/字段名/嵌套结构全绿，仍可能翻车——字段**值的语义**（增量 vs 全文、追加 vs 替换）必须跟到消费端最末一行的用法（本例 F-01：emitDelta 透传看似"整体替换"，真正的语义在 sink.onDeltas 的 `+=`）。工法：契约对表要沿"事件→代理合并→sink 消费→状态归约"四层走到底，每层注明语义动词（替换/追加/合并）。
2. **守卫面要按"写入通道"枚举，不是按"表"枚举**：interrupt 竞态修了 items 表守卫（createItem），漏了事件表通道（emit）——同一逻辑写入面有 N 条通道（store/SSE/事件日志），守卫必须逐通道过清单（F-02）。
3. **"碰巧能用"的兜底字段是隐藏依赖**：渲染端 `latestSeq ?? 0` 的兜底掩盖了 runtime 缺 turns[]/latestSeq 的失配（F-05）——全量重放让功能"看起来正常"，代价（流量/时序退化）只在长会话显形。工法：对表时把消费端每个 `?? 默认值` 标注出来，问一句"默认值路径的代价是什么"。
4. **护栏要测"输的姿势"不止"赢的姿势"**：Promise.race 型护栏（trip vs run）在 run 已 settle 时必输（F-07/D4）——护栏测试要覆盖"被护栏对象先完成"与"护栏先触发"两个次序，尤其同步/异步混合的 delegate。
5. **无背压 SSE = 定时内存炸弹**：res.write 返回值必须处理（false → 断开或暂停订阅缓冲），零消费 socket 的实测数字（~1MB payload → +13MB RSS）应进验收门槛（F-06）。

## 四、会话执行清单（可复核）

- tsc：`node runtime/node_modules/typescript/bin/tsc -p runtime/tsconfig.json` → TSC_OK
- 基线：`node probes/probe-health.mjs --port 18871` PASS；`node probes/probe-sse.mjs --port 18872` PASS
- 证伪：R1（18861）/R2/R3/R5（in-process，临时目录）/R4（18862）全部实跑，输出摘录见上；脚本存 `probes/repromats/falsify/`
- 真内核轮数：**0**（全部 stub/in-process；未读未复制 runtime/.env）
- 本轮零改动 runtime/src、out、packaging（`git status --short` 仅 .gitignore 既有改动 + 本轮新增 docs/bug-hunt/03-*.md 与 probes/repromats/falsify/）
