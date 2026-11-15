# 修复队列（fix-queue）· 深挖 Bug 专项 · juscite 0.2.0

- 日期：2026-11-15 · 编制：报告汇编员（缺陷详情与证据见 `docs/bug-hunt-report-0.2.0.md`）
- 排序：confirmed 缺陷按严重度（高→中→低）；同档内按 BH 编号。**未入库施工单**：BH-23（unconfirmed）单独列 §四取证挂账。
- **2026-11-15 记账回写（记账员）**：FIX-01..FIX-22 全部已修（批1-5 五提交：`bbe3dc5`/`f420d4b`/`384437b`/`47cd12f`/`9947d67`）+ 记账轮独立复核全绿（tsc TSC_OK；回归 9 探针 76 checks ALL PASS；翻转后 bh01-22 全部 exit 0；压测 3 全绿，silence 真值 trip=150,919ms；probe-sse/probe-leak-sse PASS）。探针翻转均与修复同提交完成（红线①②履行；FIX-14 哈希基线随 E-3 业主裁定未收官）。逐单状态见各节"状态"行。未闭合挂账：SE-01 spec 勘误（FIX-02 验收项4）、契约对表 §2.3 翻行（FIX-22 验收项3）、E-3 哈希基线（FIX-14）、EV-01/EV-02（§四）。
- **2026-11-15 收口补记（总包代裁，业主位可翻案）**：SE-01 勘误入档（spec §5 delta 两行补"线材 delta=增量语义"）；FIX-22 业主位追认方案①+契约对表 §2.3 两行翻 ✅、开口表跟踪行闭合；EV-01 真内核取证已做（用户回显 part.updated=1 帧，未坐实，**关账不删档**，探针留树当看门狗；EV-02 无观测维持 UNKNOWN）。验收点①主裁=整改一项（FIX-11 用量显示最后一公里，整改施工进行中）。余 E-3 哈希基线待整改重打后重建。
- 探针语义与修复信号（各 probe-bug-bhNN.mjs 文件头自述 + `docs/defect-probe-map.md` §七，汇编员实读 probe-bug-bh01.mjs:12-15/:52 核实）：复现探针断言的是**缺陷存在**，BUG-CONFIRMED + exit 0 = 缺陷在；**修复落地后的第一信号 = 按现行断言跑出 exit 2（NOT-REPRODUCED，缺陷已不在）**，随即将断言翻转为回归守卫语义（转 probe-regress 口径）并保持 exit 0 绿——翻转与修复同一提交内完成。本表各单"翻绿"均指完成该两步后的终态。
- 验收总门槛（每单修完即跑，全批修完全量跑）：
  1. 本单 `node probes/probe-bug-bhNN.mjs` 先跑出 exit 2（NOT-REPRODUCED，修复信号），断言翻转后 exit 0 全绿；
  2. 回归 9 探针保持全绿（73 checks）：probe-regress-envchain / event-shape / servedmodel / part-echo / tools / steer-queue / session-reuse / guardrails / http-face；
  3. 压测 3 探针全批修复后全量复跑：probe-stress-concurrency / probe-stress-faultinjection / probe-stress-longsession；
  4. `node runtime/node_modules/typescript/bin/tsc -p runtime/tsconfig.json` TSC_OK（仓根 cwd）。
- 施工红线（先读再动手）：
  - **FIX-02 必须同步翻转回归探针旧口径**：`probes/probe-regress-event-shape.mjs:53-67` 的 delta-2（"delta.item.text 为累积全文（单调不减）"）与 delta-3（"收尾 delta 补发完整文本"）编码的正是 BH-02 判错的"全文"语义——不改探针则修复后回归必红、不改代码则 BH-02 复现必红，两者必须同一提交内联动。`probes/probe-regress-part-echo.mjs:33` 的第二帧 delta 文本断言在增量语义下预期仍成立（stub 序列 seed 空帧+真内容帧时增量==全文），但须实跑确认。
  - **FIX-13 的 B 组对照**（probe-bug-bh13.mjs 内置）：现行三形态（`"api_key":`/`Bearer`/`sk-`）必须保持 `[redacted]`——增补正则不得回退既有覆盖。
  - **FIX-14 落在 packaging 资源树**：修后须重建产物哈希基线，与 E-3 业主裁定项（产物哈希链漂移）联动，不单方面收官。

## 施工分组建议（同面合修，减少回炉）

| 组 | 工单 | 共同面 |
|---|---|---|
| A | FIX-03 + FIX-07 | runTurn emit 守卫同一出口（BH-03 迟到事件 / BH-07 预热窗口共用"aborted 拒发"） |
| B | FIX-05 + FIX-06 + FIX-21 | fireSteer/steer 队列面（失败分支静默 / tools 缺参 / 孤儿清扫） |
| C | FIX-08 + FIX-09 | sidecar 死亡→重生生命周期链（execute settle / client 跟随） |
| D | FIX-16（已含 BH-16+BH-17）+ FIX-17 | http-server 入口错误档位同一 catch 面 |
| E | FIX-02 + SE-01 勘误 + 回归探针翻转 | delta 增量语义三件联动 |

---

## 一、高严重度

### FIX-01（BH-01 · 高）GET /v1/threads/:id 补 turns[] 与 latestSeq

> **状态（2026-11-15 记账）**：已修 ✅ 复核 PASS ✅ —— 批1 `bbe3dc5`；probe-bug-bh01 同批翻转为回归守卫（turns[] TurnSchema 对齐+hydrate、latestSeq==MAX(seq)、壳等价轮询收敛），2026-11-15 复核实跑 exit 0（4 checks）；验收项 event-shape/session-reuse 同轮全绿。

- **位置**：`runtime/src/server/http-server.ts:222-236`
- **现状**：`probes/probe-bug-bh01.mjs` BUG-CONFIRMED——detail 无 turns 数组（壳 targetTurn 恒 undefined）；壳等价轮询循环（判停逻辑逐语义等价：找 targetTurn、找不到 continue；节奏压缩为 3s 紧凑死限、无 1.5s 间隔——probe-bug-bh01.mjs:34-47 "verbatim semantics, shortened deadline"）在 runtime turn 已 completed 后仍不收敛；无 latestSeq（订阅起点退化为 0 → 全量重放）。原始实跑 `probes/repromats/recheck/rep-im-poll-shape.mjs 18751`（同设计，3s 死限内 221 次轮询均不收敛）。
- **建议修法**：返回体加 `turns: [...]`（每 turn 至少 `{id,status,error?,items:[...]}`，形状对齐原版 TurnSchema + hydrate 语义——原版参照 `../juscite-Kun版/juscite/dist/server/routes/threads.js` getThread() 的 `turns: z.array(TurnSchema).default([])` + hydrate 灌 items）与 `latestSeq`（取 store.maxSeqOf(thread.id)）。列表端点（GET /v1/threads）不动。自造字段 `latestAssistantText`/`runningTurnId` 可保留（无害）或顺手删（壳零消费）。
- **影响面**：五条 IM 通道 + Schedule 取结果环节（当前整体死路）+ 渲染端历史块/订阅起点（当前全量重放）。GET /v1/threads/:id 单端点；store 层可能需补"按线程取 turns+items"查询。与 FIX-12（items 收敛）有数据依赖：turns[].items 若回放僵尸 running 工具块，FIX-12 未修则历史重建带病——建议 FIX-12 同批或先行。
- **验收断言**：
  1. `node probes/probe-bug-bh01.mjs` 翻绿：detail.turns 数组含该 turn（status=completed）、latestSeq ≥ 该 turn 最后事件 seq、壳等价轮询循环（3s 压缩死限口径不变）收敛为 converged=true；
  2. `node probes/probe-regress-event-shape.mjs` 全绿（线程 REST camelCase 不回退）；
  3. `node probes/probe-regress-session-reuse.mjs` 全绿（多轮会话不受 turns 组装影响）。

### FIX-02（BH-02 · 高）流式 delta 改增量语义（emittedLength 差分）

> **状态（2026-11-15 记账）**：已修 ✅ 复核 PASS ✅ —— 批1 `bbe3dc5`；probe-bug-bh02 同批翻转（追加重放与落库真相逐字符全等）；**红线履行**：regress-event-shape delta-2/delta-3 断言同提交联动翻转，part-echo 未动且实跑 6 checks 绿（预判"仍成立"验证）。**未闭合**：验收项4 SE-01 spec 勘误一句未入档（spec-shim-runtime.md:97-99 仍为内核事件勘误口径，业主裁定前置）。

- **位置**：`runtime/src/delegate/opencode-delegate.ts:217,227,250,256` + `runtime/src/delegate/types.ts:76`（stub 同改）
- **现状**：`probes/probe-bug-bh02.mjs` BUG-CONFIRMED；原始实跑 `probes/repromats/falsify/probe-r1-delta-append.mjs`：118 字符真相按渲染端追加语义重放成 358 字符（3.0x）。
- **建议修法**：delegate 侧对每 partID 维护 `emittedLength`（LiveTurn 的 textParts/reasoningParts Map 旁挂或并入），线材发 `part.text.slice(emittedLength)` 后更新计数；seed 首帧为空（`''`）则不发该帧；"收尾补发全文 delta"口径改为"补发剩余增量"（收尾时 `part.text.length > emittedLength` 才补）。stub（types.ts:76）同改，保持两条 delegate 线材语义一致。
- **影响面**：所有流式文本渲染（主聊天/side chat/文书 workbench 三处 onDeltas 追加语义）；SSE 重放路径同样受益（不再重复膨胀）。**联动三件**：SE-01 勘误（spec-shim-runtime.md:97-99 明确"线材 delta=增量"）；`probes/probe-regress-event-shape.mjs:53-67` delta-2/delta-3 断言翻转为增量语义（delta-1"item 为完整合同对象"可保留）；`probes/probe-regress-part-echo.mjs` 实跑核对（预期不变）。
- **验收断言**：
  1. `node probes/probe-bug-bh02.mjs` 翻绿：全部 delta 按渲染端追加语义重放后文本与真相逐字符全等；
  2. `node probes/probe-regress-event-shape.mjs`（翻转后版本）全绿；
  3. `node probes/probe-regress-part-echo.mjs` 全绿（seed 全等守卫与 partID 隔离不回退）；
  4. SE-01 勘误入档（业主裁定后 spec §5 补"delta=增量"一句）。

---

## 二、中严重度

### FIX-03（BH-03 · 中）interrupt(discard) 后迟到事件的 emit 守卫

> **状态（2026-11-15 记账）**：已修 ✅ 复核 PASS ✅ —— 批2 `f420d4b`；probe-bug-bh03 同批翻转（迟到 delta/item_completed/usage 全吞、账本零入账、终态照发），复核实跑 exit 0；guardrails/event-shape 验收项同轮绿。

- **位置**：`runtime/src/delegate/turn-manager.ts:89-94`（emit 包装）对照 `:97`（createItem 已有守卫）
- **现状**：`probes/probe-bug-bh03.mjs` BUG-CONFIRMED；原始实跑：turn_aborted seq=5 后迟到 delta/item_completed/usage 各 1 条入账（seq6/7/8），live SSE + 重放均可见被丢弃内容。
- **建议修法**：runTurn 的 emit 包装加 `if (signal.aborted) return`（对业务 kind 直接吞掉；heartbeat 不在该路径）；**不误伤 turn 终态事件**（turn_aborted 等走 bus 直发不经该包装）。或备选：interruptTurn 后立即解绑 delegate onEvent。与 FIX-07 共用 emit 拒发出口，建议组 A 同批。
- **影响面**：interrupt(discard) 语义完整性（IM 换线程清场）；events 表不再写入已丢弃内容。不影响正常 turn 事件流（aborted=false 时零行为变化）。
- **验收断言**：
  1. `node probes/probe-bug-bh03.mjs` 翻绿：discard 后迟到 delta/item_completed/usage 零入账、零 SSE 推送；items 仍仅剩 user_message；
  2. `node probes/probe-regress-guardrails.mjs` 全绿（终态事件照发、turn 收敛不回退）；
  3. `node probes/probe-regress-event-shape.mjs` 全绿。

### FIX-04（BH-04 · 中）seq 水位多写者冲突自愈（或单实例锁）

> **状态（2026-11-15 记账）**已修 ✅ 复核 PASS ✅ —— 批4 `47cd12f`（选自愈方案：UNIQUE 冲突弃 cache 重读水位重试）；probe-bug-bh04 同批翻转（双进程交替发 turn 全 200、seq 稠密单调），复核实跑 exit 0（4 checks）；stress-concurrency/stress-faultinjection 验收项同轮 ALL PASS。

- **位置**：`runtime/src/server/events.ts:59-74`（seqCache cache-once）+ `runtime/src/cli/serve-entry.ts:77-79`（openStore 无单实例锁）
- **现状**：`probes/probe-bug-bh04.mjs` BUG-CONFIRMED；原始实跑（02 路 probe-dual-process.mjs，18840/18841 双进程同 dataDir）：turn3ViaA 500 "UNIQUE constraint failed: events.thread_id, events.seq"，此后 A 进程每个 turn 都 500。
- **建议修法**（二选一，推荐前者——自愈对 fallback 端口双活兜底）：appendEvent/nextSeq 捕获 UNIQUE 冲突时丢弃该线程 cache、从 maxSeqOf 重读重试一次（单次重试足够：冲突后水位已由对方写者推进）；或 openStore 加 dataDir 单实例探针（检测到双活即拒启）。在 events.ts 注释里显式写明"单写者假设+自愈边界"。
- **影响面**：异常拓扑（watchdog 杀旧失败/端口 fallback 双活）下旧进程从"永久 500"变自愈；单进程热路径零变化（重试仅在冲突时触发）。03 路变体（同进程双 EventBus 实例）同被自愈覆盖。
- **验收断言**：
  1. `node probes/probe-bug-bh04.mjs` 翻绿：双进程交替发 turn 全 200、无 UNIQUE 500、seq 无重复（稠密单调）；
  2. `node probes/probe-stress-concurrency.mjs` 全绿（8 线程并发 seq 严格单调不回退）；
  3. `node probes/probe-stress-faultinjection.mjs` 全绿（kill -9 同库重启清扫+水位续 max 之上）。

### FIX-05（BH-05 · 中）steer 补发失败不再静默：error 事件 + failed 收敛

> **状态（2026-11-15 记账）**：已修 ✅ 复核 PASS ✅ —— 批2 `f420d4b`；probe-bug-bh05 同批翻转（补发失败具名 error+failed 收敛，无静默清队列），复核实跑 exit 0（5 checks）；regress-steer-queue 8 checks 同轮绿。

- **位置**：`runtime/src/delegate/opencode-delegate.ts:119-131`（fireSteer 的 catch）
- **现状**：`probes/probe-bug-bh05.mjs` BUG-CONFIRMED；原始实跑：`turn_steered accepted: 2` 但补发失败后 steer attempts 1/succeeded 0、error/turn_failed 事件 0、终态 completed。
- **建议修法**：catch 分支不清队列改为：发 error 事件（具名，如 `steer re-send failed`）+ turn 以 failed（或带注记 completed）收敛；可选 ensureReady 后重试一次再降级（重试仍败必须具名失败，不得回到静默）。注意与 FIX-21（孤儿清扫）同面，建议组 B 同批。
- **影响面**：steer 补发失败窗口（sidecar 崩溃/重启）的用户可见性——从"内容蒸发+假成功"变"具名失败"。正常补发路径不动。
- **验收断言**：
  1. `node probes/probe-bug-bh05.mjs` 翻绿：补发失败时 error 事件 ≥1、turn 终态 failed（或 completed+注记）、无静默清队列；
  2. `node probes/probe-regress-steer-queue.mjs` 全绿（idle 补发/warmup 缓冲/settle 竞态的**成功**路径不回退）。

### FIX-06（BH-06 · 中）steer 补发交换透传 restrictedTools

> **状态（2026-11-15 记账）**：已修 ✅ 复核 PASS ✅ —— 批2 `f420d4b`；probe-bug-bh06 同批翻转（steer 交换 prompt_async 实参 hasTools=true），复核实跑 exit 0（6 checks）；regress-tools/regress-steer-queue 验收项同轮绿。

- **位置**：`runtime/src/delegate/opencode-delegate.ts:119-131`（fireSteer 两参调用）对照 `:109`（首发有）
- **现状**：`probes/probe-bug-bh06.mjs` BUG-CONFIRMED；原始实跑（02 路 D-02）：`promptCalls: [{text:"main prompt",hasTools:true},{text:"steer text",hasTools:false}]`。
- **建议修法**：LiveTurn 缓存首发算好的 restrictedTools（execute :109 处存入 live），fireSteer 三参透传 `sessionPromptAsync(live.sessionId, text, { tools: live.restrictedTools })`。
- **影响面**：steer 交换期间内核工具面从"config 默认（webfetch/websearch/task 等全开）"回到 deny-by-default+法律白名单；SPEC §5/§6 合规缺口闭合。
- **验收断言**：
  1. `node probes/probe-bug-bh06.mjs` 翻绿：steer 交换的 prompt_async 实参 hasTools=true；
  2. `node probes/probe-regress-tools.mjs` 全绿（11 工具全关映射+法律白名单放行+枚举失败回退不回退）；
  3. `node probes/probe-regress-steer-queue.mjs` 全绿。

### FIX-07（BH-07 · 中）预热窗口 abort 检查 + emit 拒发

> **状态（2026-11-15 记账）**：已修 ✅ 复核 PASS ✅ —— 批2 `f420d4b`；probe-bug-bh07 同批翻转（abort 后 prompt 零补发、零幽灵事件、收敛 aborted），复核实跑 exit 0；同出口 bh03 复跑绿、guardrails 验收项同轮绿。

- **位置**：`runtime/src/delegate/opencode-delegate.ts:49-116`
- **现状**：`probes/probe-bug-bh07.mjs` BUG-CONFIRMED；原始实跑（02 路 D-01，ensureReady 延时 400ms）：`promptFiredAfterAbort: 1`、`abortCallsTotal: 0`、`ghostEventsAfterAbort: [item_created, assistant_text_delta ×2, item_completed, usage]`。
- **建议修法**：execute 在 ensureReady / ensurePump / sessionCreate / prompt_async 四步之间各插 `if (input.signal.aborted) return`（返回已中止语义，不烧配额）；emit 闭包加 aborted 拒发（与 createItem 守卫对称——与 FIX-03 同一出口，组 A 同批）。abort 监听器注册时机提前到 execute 入口（对已 aborted 的 signal 手动触发一次）。
- **影响面**：冷启动窗口（数秒~30s）的 interrupt 语义：不再把已中止 prompt 发给智谱端点（省真配额）、不再产生幽灵事件。真内核后果（烧配额/幽灵气泡）02 路标注为推论，修复本身以 mock 复现为准。
- **验收断言**：
  1. `node probes/probe-bug-bh07.mjs` 翻绿：abort 后 promptFiredAfterAbort=0、ghostEventsAfterAbort=[]、abortCallsTotal≥0（可仍为 0——prompt 未发即无需内核 abort）；
  2. `node probes/probe-bug-bh03.mjs` 保持翻绿（同出口双守）；
  3. `node probes/probe-regress-guardrails.mjs` 全绿。

### FIX-08（BH-08 · 中）sidecar 死亡后 execute 生命周期收口

> **状态（2026-11-15 记账）**：已修 ✅ 复核 PASS ✅ —— 批3 `384437b`；probe-bug-bh08 同批翻转（护栏/中断当刻收口：live/handler 即时释放、无 stale 重复发射），复核实跑 exit 0；guardrails/session-reuse/stress-faultinjection 验收项同轮绿。

- **位置**：`runtime/src/delegate/opencode-delegate.ts:110-115`（execute `await settled` 无超时兜底）
- **现状**：`probes/probe-bug-bh08.mjs` BUG-CONFIRMED；原始实跑（02 路 D-03）：hardcap 收敛后 `liveEntries:1, handlers:1`；第二 turn 后 `duplicateEventsForStaleTurn: [item_created, assistant_text_delta, usage]`。
- **建议修法**：trip()/interrupt 路径在 finishTurn 后调 `live.settle()`（或 execute 内 `Promise.race([settled, abortPromise])`），让 finally 走到、live 条目与 onEvent handler 即时释放。与 FIX-09 组 C 同批（同一条 sidecar 死亡→重生链）。
- **影响面**：护栏/中断后的资源回收（当前"死一次漏一套"）；同线程下一 turn 的双 turnId 重复发射消除。悬挂 execute 的收敛时机从"下次同线程使用"提前到"护栏触发当刻"。
- **验收断言**：
  1. `node probes/probe-bug-bh08.mjs` 翻绿：hardcap 收敛后 liveEntries=0、handlers=0；第二 turn 无 duplicateEventsForStaleTurn；
  2. `node probes/probe-regress-guardrails.mjs` + `node probes/probe-regress-session-reuse.mjs` 全绿；
  3. `node probes/probe-stress-faultinjection.mjs` 全绿（mid-turn kill sidecar：runtime 存活、重生、turn 收敛 failed）。

### FIX-09（BH-09 · 中）sidecar 重启后客户端跟随（接线 reset）

> **状态（2026-11-15 记账）**：已修 ✅ 复核 PASS ✅ —— 批3 `384437b`；probe-bug-bh09 同批翻转（sidecar exit → client.reset() 接线，重生后请求打新端点），复核实跑 exit 0；stress-faultinjection 验收项同轮 ALL PASS。

- **位置**：`runtime/src/delegate/opencode-client.ts:24-36`（sdk() 缓存）；`reset()`（:38-44）当前全仓零调用
- **现状**：`probes/probe-bug-bh09.mjs` BUG-CONFIRMED；02 路进程内直测：sidecar 重生后 endpoint#2（端口/密码均变），sessionCreate 仍打 #1 死端口 `TypeError: fetch failed`。
- **建议修法**（二选一）：OpencodeSidecar exit 回调里注入 `client.reset()`（生命周期闭环）；或 sdk() 缓存建库时的 endpoint 端口/密码、与 `sidecar.getEndpoint()` 不一致时丢弃缓存重建。顺手给 pump 重连加退避上限（client.ts:75-79 当前每 1s 无上限重连死端口）。
- **影响面**：一次 sidecar crash 后的自动恢复能力（当前所有后续 turn 失败直至壳重启 runtime，/health 恒 200 壳不介入）。对照面（kill 早于就绪探测、client 未建）行为不变。
- **验收断言**：
  1. `node probes/probe-bug-bh09.mjs` 翻绿：kill→重生后 sessionCreate 打新 endpoint（不再 fetch failed 于旧端口）；
  2. `node probes/probe-stress-faultinjection.mjs` 全绿（sidecar kill -9 后 runtime 存活、重生 ~230ms 档、后续 turn 正常收敛）。

### FIX-10（BH-10 · 中）events 坏行逐行容错 + SSE 先探后发

> **状态（2026-11-15 记账）**：已修 ✅ 复核 PASS ✅ —— 批4 `47cd12f`；probe-bug-bh10 同批翻转（坏行跳过+好帧照发+具名告警、usage 200），复核实跑 exit 0（7 checks）；probe-sse 验收项同轮 PASS。

- **位置**：`runtime/src/store/db.ts:253-269`（eventsSince/usageEvents 裸 JSON.parse）+ `runtime/src/server/http-server.ts:140-143`（SSE 先表头后解析）
- **现状**：`probes/probe-bug-bh10.mjs` BUG-CONFIRMED；原始实跑：坏行注入后 `SSE status: 200 | frames: 0 | bytes: 0`、`/v1/usage 500`，其余功能不受影响。
- **建议修法**：eventsSince/usageEvents 逐行 try/catch，坏行跳过（可计数+stderr 一次具名告警，便于人工清理）；SSE 分支先探一行成功再 initSseResponse（或整批 map 完成后再写表头）。
- **影响面**：外部写库/磁盘损坏场景的容错（当前一行坏行毒死整线程 SSE + 全局 usage，修复只能人工开库删行）。好帧不再陪葬；坏行来源本身罕见（appendEvent 单条原子 INSERT）。
- **验收断言**：
  1. `node probes/probe-bug-bh10.mjs` 翻绿：坏行存在时 SSE frames>0（好帧照发，坏行跳过且 stderr 有具名告警）、/v1/usage 200（坏 usage 行被跳过）；
  2. `node probes/probe-sse.mjs` 全绿（重放/水位/心跳不回退）。

### FIX-11（BH-11 · 中）usage 事件改嵌套 UsageSnapshot 形状

> **状态（2026-11-15 记账）**：已修 ✅ 复核 PASS ✅ —— 批4 `47cd12f`；probe-bug-bh11 同批翻转（event.usage 子对象 UsageSnapshot 字段名，平铺 tokens/cost 镜像保留→读点不破），复核实跑 exit 0；regress-event-shape 13 checks 同轮绿（平铺未删，验收项3 免跑口径）。

- **位置**：`runtime/src/delegate/opencode-delegate.ts:322-334` + `runtime/src/delegate/types.ts:85-89`（stub 同改）
- **现状**：`probes/probe-bug-bh11.mjs` BUG-CONFIRMED；渲染端读 `event.usage` 子对象（AppShell:4555-4556 → usageFromCore，AppShell:4081-4112），我方发平铺 `{model, tokens, cost}` → 事件被静默丢弃、用量 UI 永不显示。
- **建议修法**：发 `{usage:{promptTokens,completionTokens,reasoningTokens,cacheHitTokens,cacheMissTokens,costUsd,…}}`（字段名对齐原版 UsageSnapshotSchema，juscite/dist/contracts/events.js:160-164）；平铺 tokens 结构留给探针另读或删（若删，同步核对既有探针读点）。
- **影响面**：用量 UI 显示（§11 成本护栏的可观测出口）；/v1/usage 聚合端点若读同一结构需同步。stub 的"诚实零值"语义保留。
- **验收断言**：
  1. `node probes/probe-bug-bh11.mjs` 翻绿：usage 事件含 usage 子对象且字段名对齐 UsageSnapshot；
  2. `node probes/probe-regress-event-shape.mjs` 全绿（形状断言更新后版本）；
  3. 若平铺结构删除：全部 `probes/probe-regress-*.mjs` 复跑无读点破裂。

### FIX-12（BH-12 · 中）items 状态回写 + finishTurn 收敛 open items

> **状态（2026-11-15 记账）**：已修 ✅ 复核 PASS ✅ —— 批1 `bbe3dc5`；probe-bug-bh12 同批翻转（completed/failed 两路径库回显均无 running 态 tool_call），复核实跑 exit 0（6 checks）；guardrails 绿；bh01 复跑绿（turns[].items 无僵尸，验收项3）。

- **位置**：`runtime/src/store/db.ts:197-242`（Store 无 updateItem）+ `runtime/src/delegate/turn-manager.ts:176-185`（finishTurn 注释"Converge open items"但只改 turn 行）
- **现状**：`probes/probe-bug-bh12.mjs` BUG-CONFIRMED；原始实跑（03 路 C2/C3）：tool_call 事件流 completed、库回显 running（成功与失败路径同样）。
- **建议修法**：Store 加 item 状态回写（updateItemStatus/updateItem）；事件流 item_updated 时回写；finishTurn 收敛该 turn 全部 open items（对齐原版语义：approval→expired、user_input→cancelled，arch01 §2.4）。
- **影响面**：GET /v1/threads/{id}/turns/{tid} 回显与 IM/壳轮询消费方；FIX-01 的 turns[] 历史重建数据源（不修则回放全部 running 工具块）。主聊天 SSE 渲染当前不读 turn JSON（无直接 UI 伤害）。
- **验收断言**：
  1. `node probes/probe-bug-bh12.mjs` 翻绿：turn 收敛（completed 与 failed 两路径）后 store/turn JSON 无 running 态 tool_call；
  2. `node probes/probe-regress-guardrails.mjs` 全绿（startTurn 中途失败兜底/终态幂等不回退）；
  3. `node probes/probe-bug-bh01.mjs` 复跑仍翻绿（若 FIX-01 已修，turns[].items 无僵尸）。

### FIX-13（BH-13 · 中）redact 增补三正则 + lastError 滚动追加

> **状态（2026-11-15 记账）**：已修 ✅ 复核 PASS ✅ —— 批4 `47cd12f`；probe-bug-bh13 同批翻转，**红线履行**：复跑输出"六形态全部 [redacted]"（A 组增补三形态覆盖 + B 组现行三对照保持）；regress-envchain 23 checks 同轮绿。EV-02 in-vivo 定界维持 UNKNOWN（不阻塞，§四）。

- **位置**：`runtime/src/delegate/opencode-runtime.ts:29-35`（redact）+ `:141`（lastError 逐 chunk 覆盖）
- **现状**：`probes/probe-bug-bh13.mjs` BUG-CONFIRMED（内含 B 组对照）；原始实跑（01 路端到端真生产代码、假内核预埋、marker 全合成）：env-dump 裸赋值 / 智谱 hex.secret / URL ?apikey= 三形态 LEAKED 并出现在 turn 失败报文 tail；B 组三形态全部 [redacted]。
- **建议修法**：redact 增补三条：kv 赋值形态 `/(?:api_?key|apikey|token|secret)[=:]\s*[^\s"',]{8,}/gi`、URL 查询串 `/(?:api_?key|apikey|token)=([^&\s"]{8,})/gi`、智谱形态 `/\b[0-9a-f]{16}\.[A-Za-z0-9]{16,}\b/g`；lastError 改滚动追加（`+=` + 尾部截断防无界）。**红线：B 组对照三形态必须保持 [redacted]。**
- **影响面**：stderr→waitReady 超时报文→turn failed error 事件（SSE 可见）这条用户可见链路的脱敏覆盖面；lastError 诊断完整性。内核 1.19.5 是否实际以漏网形态吐 key 未证得（in-vivo 定界见 EV-02，不阻塞本单——已证"只要吐就漏"）。
- **验收断言**：
  1. `node probes/probe-bug-bh13.mjs` 翻绿：三漏网形态全部 [redacted] **且 B 组三形态保持 [redacted]**；
  2. `node probes/probe-regress-envchain.mjs` 全绿（{env:} 无字面量、哨兵、三环优先级不回退）。

### FIX-14（BH-14 · 中）packaging 资源树 pipeline.py 补 import json

> **状态（2026-11-15 记账）**：代码已修 ✅ 复核 PASS ✅（单方不收官 ⚠）—— 批4 `47cd12f` 提交内只有探针翻转；修复本体落 gitignore 的 packaging/out 资源树（.gitignore:7，**commit diff 不可见**），文件实况 `import json` 在位（pipeline.py:16），probe-bug-bh14 对 app-dir+baseline 双份守卫复核实跑 exit 0。**未闭合**：产物哈希基线重建随 E-3 业主裁定联动（红线③，探针 NOTE 明示不校验哈希）——裁定前本单不单方面收官。

- **位置**：`packaging/out/app-dir/resources/document/pipeline.py:152,187`
- **现状**：`probes/probe-bug-bh14.mjs` BUG-CONFIRMED；01 路 grep+sed 实读复验（文件头无 `import json`，:152/:187 两处 `json.dumps`）。
- **建议修法**：文件头补 `import json`。注意修复落在 packaging 资源树——**需同步重建产物哈希基线**（关联 E-3 业主裁定项：packaging/out/dist 两产物哈希与 VERIFICATION.md r2 正本不一致的漂移在案），哈希重建与业主裁定联动收官，不单方面改基线。
- **影响面**：文档流水线 Step 5（当前 NameError 硬断）；换核零影响面（外周资源树）。
- **验收断言**：
  1. `node probes/probe-bug-bh14.mjs` 翻绿（pipeline.py 头部含 import json，两处 json.dumps 可解析）；
  2. 若重建产物：`node tools/brand-scan.mjs --dir packaging/out/app-dir` exit 0 + 新哈希入档（与 E-3 裁定同批）。

---

## 三、低严重度

### FIX-15（BH-15 · 低）servedModel 钳制覆盖列表面

> **状态（2026-11-15 记账）**：已修 ✅ 复核 PASS ✅ —— 批5 `9947d67`；probe-bug-bh15 同批翻转（列表与单查两面同为 servedModel），复核实跑 exit 0；regress-servedmodel 同批补列表档断言（6→7 checks）同轮绿。

- **位置**：`runtime/src/server/http-server.ts:202-205`
- **现状**：`probes/probe-bug-bh15.mjs` BUG-CONFIRMED；原始实跑：`list model: "glm-4-air"`（遗留 id）vs `detail model: "glm-5.3-flash"`。
- **建议修法**：列表 map 时同样以 servedModel 覆盖 model 字段（一行）。
- **影响面**：侧栏列表与详情两面一致性（存量旧线程）。
- **验收断言**：`node probes/probe-bug-bh15.mjs` 翻绿（list 与 detail 同为 servedModel）；`node probes/probe-regress-servedmodel.mjs` 全绿（建/单查/turn 管道/回退链不回退，建议同批给该探针补列表档断言）。

### FIX-16（BH-16 + BH-17 合单 · 低）入口错误档位：validation_error 与 400/404

> **状态（2026-11-15 记账）**：已修 ✅ 复核 PASS ✅ —— 批5 `9947d67`；probe-bug-bh16 + probe-bug-bh17 同批翻转（畸形/超限→400 validation_error、坏百分号→400/404 非 500，服务存活），复核实跑双 exit 0；regress-http-face 4 checks 同轮绿。

- **位置**：`runtime/src/server/router.ts:55-65`（readJsonBody）+ `http-server.ts:87`（SSE decode）+ `router.ts:44`（resolve decode）+ `http-server.ts:111-122`（catch）
- **现状**：`probes/probe-bug-bh16.mjs`、`probes/probe-bug-bh17.mjs` BUG-CONFIRMED；原始实跑：malformedJson/oversizedBody 均 500 internal_error（183ms，服务不死）；`%zz` 路径 500 "URI malformed"。
- **建议修法**：readJsonBody 的 SyntaxError 与 body-too-large 映射 400 `validation_error`（抛 `Object.assign(err,{code:'validation_error'})` 或 catch 面识别）；decodeURIComponent 失败映射 400/404。同一 catch 面（http-server.ts:111-122）一并修。
- **影响面**：错误码纪律（SPEC §2 17 稳定码）；壳代理对 4xx 立即终止 vs 5xx 重试的行为正确分流。功能无损（触发需调用方 bug/恶意输入）。
- **验收断言**：
  1. `node probes/probe-bug-bh16.mjs` 翻绿：malformedJson/oversizedBody → 400 validation_error；服务存活；
  2. `node probes/probe-bug-bh17.mjs` 翻绿：badPercentRoute/badPercentSse → 400/404（非 500）；
  3. `node probes/probe-regress-http-face.mjs` 全绿（JUSCITE_HOST 绑定/401 语义不回退）。

### FIX-17（BH-18 · 低）3 个 DELETE 补具名 501 + diagnostics 路由优先级

> **状态（2026-11-15 记账）**：已修 ✅ 复核 PASS ✅ —— 批5 `9947d67`；probe-bug-bh18 同批翻转（三 DELETE → 具名 501；diagnostics 独立命中 message 语义正确），复核实跑 exit 0。

- **位置**：`runtime/src/server/http-server.ts:336-373`（stub 注册表）
- **现状**：`probes/probe-bug-bh18.mjs` BUG-CONFIRMED；原始实跑（54 路由全扫）：`DELETE /v1/threads/:id/todos|review`、`DELETE /v1/knowledge/file` 均 400 "method not allowed"；`GET /v1/attachments/diagnostics` 被 `/v1/attachments/:id` 吞参。
- **建议修法**：stub 注册表补 `DELETE /v1/threads/:id/todos`、`DELETE /v1/threads/:id/review`、`DELETE /v1/knowledge/*` 三条具名 501；diagnostics 静态路由先于 `:id` 参数路由匹配。
- **影响面**：预防性（壳 IPC 白名单放行 DELETE todos/review，渲染器真调会拿到迷惑性 400）；http-server 自述纪律"every unimplemented route answers 501"闭合。
- **验收断言**：`node probes/probe-bug-bh18.mjs` 翻绿：三 DELETE → 501 not_implemented；diagnostics 独立命中（message 语义正确）。

### FIX-18（BH-19 · 低）SSE 背压：处理 res.write 返回值

> **状态（2026-11-15 记账）**：已修 ✅ 复核 PASS ✅ —— 批5 `9947d67`；probe-bug-bh19 同批翻转（滞留连接宽限销毁、销毁后零写入、堆无残留），复核实跑 exit 0；probe-sse + probe-leak-sse 验收项同轮 PASS（L-04a）。

- **位置**：`runtime/src/server/sse.ts:10-12`
- **现状**：`probes/probe-bug-bh19.mjs` BUG-CONFIRMED；原始实跑（--expose-gc）：零消费订阅 + ~1MB payload → 服务端 RSS +13MB（对照 +2MB）。
- **建议修法**：write() 返回 false → 断开该订阅（或暂停订阅缓冲，待 drain 恢复）；顺带复核心跳按订阅者独立占号策略（双订阅者 15s +2 行，每订阅 5.76k 行/天的放大是否可接受，业主口径）。
- **影响面**：死连接/慢消费者场景的服务端内存上界；正常消费者零变化。
- **验收断言**：
  1. `node probes/probe-bug-bh19.mjs` 翻绿：零消费订阅下 RSS 增长与无订阅对照同量级（无 +13MB 型无界堆积）；
  2. `node probes/probe-sse.mjs` + `node probes/repromats/layers/probe-leak-sse.mjs` 全绿（churn/重放不回退）。

### FIX-19（BH-20 · 低）护栏 trip 检查移入 emit 同步路径

> **状态（2026-11-15 记账）**：已修 ✅ 复核 PASS ✅ —— 批5 `9947d67`；probe-bug-bh20 同批翻转（同步风暴 10001 事件→failed+"event storm breaker"、单终态、无 unhandledRejection），复核实跑 exit 0；guardrails 5 checks 同轮绿。

- **位置**：`runtime/src/delegate/turn-manager.ts:121-135`（Promise.race）
- **现状**：`probes/probe-bug-bh20.mjs` BUG-CONFIRMED（机理；现场可达 unconfirmed——现有两个 delegate 均无法同步内爆，探针文件头已注明）；原始实跑（03 路 D4）：同步 emit 10001 事件 → trip 触发但终态 completed、无 error 事件。
- **建议修法**：trip 检查置于 emit 计数同步路径——eventCount 超限当刻置 aborted 标志并直接抛/拒绝（race 前后均生效），不等微任务排队的 rejection。
- **影响面**：护栏实现机理闭合（对"未来任何同步段内爆的 delegate"免疫）；现有 delegate 行为零变化（异步三形态已扛住，rep-guard-race A/B/C）。
- **验收断言**：
  1. `node probes/probe-bug-bh20.mjs` 翻绿：同步风暴 10001 事件 → failed + "event storm breaker" error 事件；
  2. `node probes/probe-regress-guardrails.mjs` 全绿（异步档 hardcap/silence/storm 与终态幂等不回退）。

### FIX-20（BH-21 · 低）POST turns 拦 attachmentIds 同发 501

> **状态（2026-11-15 记账）**：已修 ✅ 复核 PASS ✅ —— 批5 `9947d67`；probe-bug-bh21 同批翻转（attachmentIds 非空→501 not_implemented；旧字段名拦截保留；无附件路径不误伤），复核实跑 exit 0。

- **位置**：`runtime/src/server/http-server.ts:255-272`
- **现状**：`probes/probe-bug-bh21.mjs` BUG-CONFIRMED；代码对表：只拦 `body.attachments`，渲染端实际字段名 `attachmentIds`（AppShell:4783-4784）→ 附件 id 被静默吞。
- **建议修法**：拦 `body.attachmentIds` 非空同发 501（与 decision #9 具名降级边界对齐，杜绝未来附件能力补齐后的静默丢内容暗口）。reasoningEffort/guiPlan 保持静默忽略（未实现面，非失配——如需具名可另立单）。
- **影响面**：极低（上传端点本身 501，正常流程拿不到 id）；防患于附件能力补齐时。
- **验收断言**：`node probes/probe-bug-bh21.mjs` 翻绿：POST turns 带 `attachmentIds: ["x"]` → 501 not_implemented（不再静默 200）。

### FIX-21（BH-22 · 低）steerBuffer 孤儿清扫

> **状态（2026-11-15 记账）**：已修 ✅ 复核 PASS ✅ —— 批2 `f420d4b`；probe-bug-bh22 同批翻转（孤儿 steer 被清扫/拒绝，buffer 归零），复核实跑 exit 0（3 checks）；regress-steer-queue 同轮绿。

- **位置**：`runtime/src/delegate/opencode-delegate.ts:143-150`（清理只在 execute finally :114）
- **现状**：`probes/probe-bug-bh22.mjs` BUG-CONFIRMED；原始实跑：turn completed 后 steer → `steerBufferEntries: 1`，500ms 后仍在。
- **建议修法**：finishTurn 或 steer 入口处对非 running turn 的 buffer 条目清扫/报错（拒绝非 running steer 或即弃+日志）。建议与 FIX-05/FIX-06 组 B 同批（同 steer 面）。
- **影响面**：极低概率窗口（execute-resolve→finishTurn 同 tick）的微小滞留；不碰正常 steer 路径。
- **验收断言**：`node probes/probe-bug-bh22.mjs` 翻绿（孤儿 steer 被清扫/拒绝，buffer 归零）；`node probes/probe-regress-steer-queue.mjs` 全绿。

### FIX-22（契约对表遗留 · 低）tool_call_started / tool_call_finished 死帧对齐

> **状态（2026-11-15 记账）**：代码已修 ✅ 复核 PASS ✅（选方案①携带 item）—— 批5 `9947d67`；regress-event-shape 同批补 tool-1 断言（"tool_call_started/finished 携带完整 item 合同对象"）复跑 13 checks 绿；regress-tools 同轮绿。**未闭合**：验收项3 契约对表 §2.3 两行 ❌→✅ 未翻（contract-alignment-table.md:145/:151 仍记"无 item"、:230 仍列本单为开口跟踪单）——文档侧挂账待补。
> **收口（2026-11-15）**：方案①业主位追认（总包代裁）；契约对表 §2.3 两行已翻 ✅、开口表跟踪行已闭合——**本单完结**。

- **来源**：`docs/contract-alignment-table.md` §2.3/§5 两条 ❌——两事件发 `{toolName,callId}` **无 item**，渲染端 `if (event.item) emitItem(...)`（AppShell:4483-4487）将整事件丢弃（死帧；原版 ItemEvent 携带 item）。实际渲染由 item_created 承载，影响轻，故未进缺陷台账（非 BH 条目），本单为对表遗留的**补录跟踪单**，不再悬空。
- **位置**：`runtime/src/delegate/opencode-delegate.ts:283`（tool_call_started）/ `:308`（tool_call_finished）
- **建议修法**（二选一，施工方定）：① 两事件补携带完整 `item`（与 item_created 同构合同对象，对齐原版 ItemEvent）；② 评估直接停发（渲染端零消费，死帧纯线材噪声）——停发则同步核对 SPEC §3 kind 表与契约对表。
- **影响面**：极轻（渲染端现整事件丢弃，无行为依赖）；动线材形状须过契约对表复对。
- **验收断言**：
  1. 选①：`tool_call_started/finished` 事件携带 item（可在 probe-regress-event-shape 补一档断言"tool_call_started 携带 item 合同对象"）；选②：事件流中两 kind 零出现；
  2. `node probes/probe-regress-event-shape.mjs` 与 `node probes/probe-regress-tools.mjs` 全绿；
  3. 契约对表 §2.3 两行 ❌ 翻 ✅（或记"已停发"并更新对表行）。

---

## 四、取证挂账单（非修复单；需真内核额度或业主输入）

> **状态（2026-11-15 记账）**：EV-01/EV-02 均维持挂账未动——probe-bug-bh23 仍为机理复现口径（未翻转，设计如此），待真内核额度；EV-02 无新观测，维持 UNKNOWN。
> **状态更新（2026-11-15 验收点①轮）**：EV-01 取证已执行（真模型短会话，用户回显 part.updated=1 帧）——**未坐实，关账不删档**；probe-bug-bh23 留树当看门狗（长会话压测含内存断言）。EV-02 维持 UNKNOWN。

### EV-01（BH-23 · unconfirmed）真内核取证：用户回显 part 是否发后续帧

- **口径**（02 路 §F-U1 + probe-bug-bh23.mjs 文件头）：真 key 会话发一条消息，抓全局 /event 原始流，检查 role=user 的 message 的 part.updated 帧数；**>1 帧即坐实**（坐实后升级为修复单：映射看 `p.info.role` 或回显 part 只认首帧，opencode-delegate.ts:217）。
- **现状**：`probes/probe-bug-bh23.mjs` 已锁机理（构造序列下用户原文以 assistant_text_delta 发出，BUG-CONFIRMED(机理) + exit 0）；现场可达性未经真内核取证。
- **验收**：真内核轮跑通后在 probe 文件头补记帧数事实；坐实则开修复单并绑翻绿断言。

### EV-02（BH-13 定界，可选）真内核 in-vivo：1.19.5 是否以漏网形态吐 key

- **口径**（01 路 R-07 定界）：已证"只要内核吐，就漏"（FIX-13 修复后为"吐了也会被 redact"）；内核自身是否实际以 env-dump 裸赋值/hex.secret/?apikey= 形态向 stderr 吐 key 未证得。不阻塞 FIX-13（防御面闭合即达）。
- **验收**：若未来真内核诊断轮顺手观测 stderr 形态，回填本单口径；无观测则保持 UNKNOWN。

---

## 五、领单顺序建议（依赖与联动）

1. **第一批（高，直接用户可见）**：FIX-01 + FIX-12（数据依赖：turns[] 的 items 要先收敛）→ FIX-02 + SE-01 + 回归探针翻转（三件联动）。
2. **第二批（组 A/B，同出口/同面合修）**：FIX-03 + FIX-07；FIX-05 + FIX-06 + FIX-21。
3. **第三批（组 C，sidecar 生命周期）**：FIX-08 + FIX-09。
4. **第四批（独立单，可并行）**：FIX-04、FIX-10、FIX-11、FIX-13、FIX-14（注意 E-3 联动）。
5. **第五批（低）**：FIX-15、FIX-16、FIX-17、FIX-18、FIX-19、FIX-20、FIX-22（死帧对齐，独立可并行）。
6. **随真内核额度**：EV-01（+顺手 EV-02）。
