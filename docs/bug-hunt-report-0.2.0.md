# 深挖 Bug 专项 · 缺陷清单报告（juscite 0.2.0 runtime）

- 日期：2026-11-15 · 编制：报告汇编员
- 输入（逐份读全）：`docs/bug-hunt/00-ledger.md`（统一台账，23 条）、三路全文 `01-recheck-findings.md`（针对性复查员，R-xx，HEAD 24d9308）/ `02-layer-findings.md`（分层递归抽查员，F-xx，未记 HEAD）/ `03-falsify-findings.md`（对抗证伪员，F-xx，HEAD 82442c2）、契约对表原始数据 `docs/bug-hunt/03-contract-raw.md`、探针 manifest（回归 9 / 复现 23 / 压测 3，**探针本体 35 个；连同共享底座 rig.mjs 共 36 个新文件**——manifest"36 个新探针"即此文件口径，与 `docs/defect-probe-map.md` §七 清单一致。本轮全部实跑到通过，cwd=仓根、零模型额度）。
- 汇编员本轮实做：①五份输入读全；②探针在树核对（`probes/` 下 probe-bug-bh01…bh23、probe-regress-*×9（envchain/event-shape/servedmodel/part-echo/tools/steer-queue/session-reuse/guardrails/http-face）、probe-stress-*×3（concurrency/faultinjection/longsession）共 35 个探针 + 共享底座 rig.mjs（合计 36 个新文件）全部存在，`git status` 显示为未跟踪新文件）；③关键 path:line 抽查 8 处（BH-01/02/03/04/05+06/09/13/19 的引用行），当前树逐字对得上；④git 状态核对（见 §五）。**未重跑任何探针**——本文所有探针结论均转录自任务书 manifest 与三路 findings 的实跑记载，出处随条标注。

## 基线注记

**起点全绿，无起点回归**（不编起点回归条目）。三路口径（转录自 00-ledger §基线注记）：
- 01 路：tsc / probe-health / probe-threads / probe-sse / probe-approvals / probe-deferred-stubs / probe-crash-recovery / check-import-boundary 全绿，本轮 tsc 复跑 TSC_OK；
- 02 路：同一基线口径全 PASS（2026-11-15 深夜基线）；
- 03 路：tsc TSC_OK、probe-health PASS（18871）、probe-sse PASS（18872）。

回归面复验（manifest 口径）：**回归 9 探针全绿，共 73 checks**——envchain（三环优先级逐档 JUSCITE_API_KEY > DEEPSEEK_API_KEY > OPENCODE_PROVIDER_*，假内核 dump.json 捕获实收 key + opencode.json 落盘事实；两全等哨兵；{env:} 无字面量）、event-shape（kind/camelCase 平铺/ISO 时间戳/深扫无 snake_case/心跳完整帧/created_at 整型毫秒）、servedmodel、part-echo、tools（11 工具全关映射+法律白名单放行+枚举失败回退）、steer-queue、session-reuse、guardrails、http-face。压测 3 探针（probe-stress-concurrency / probe-stress-faultinjection / probe-stress-longsession）亦全绿（manifest 压测段：8 线程并发全 200/236ms/seq 严格单调；sidecar kill -9 后 runtime 存活、重生 230ms、同库重启清扫+水位续 max 之上；5000 条事件重放 13.5-15.1ms、膨胀表单 emit 0.24ms、6 次起停零进程/端口残留）。

## 统计速览

| 口径 | 数 |
|---|---|
| 去重后缺陷总数 | **23**（BH-01…BH-23；原始 26 条 − 3 对合并） |
| 其中 confirmed | **22**（BH-20 为"机理 confirmed / 现场可达 unconfirmed"限定口径） |
| 其中 unconfirmed | 1（BH-23，需真内核取证） |
| cross-confirmed（两路独立发现） | 3（BH-01、BH-03、BH-04） |
| 高严重度（崩溃/数据错/卡死级） | **2**（BH-01、BH-02） |
| 中严重度 | 12（BH-03…BH-14，BH-14 为汇编员定级） |
| 低严重度 | 9（BH-15…BH-23） |
| 复现探针 | 23/23 `probes/probe-bug-bhNN.mjs` 本轮实跑 **BUG-CONFIRMED 且 exit 0**（BH-20/BH-23 为机理复现，现场可达性注记在探针文件头；bh13 内含 B 组对照=现行脱敏正则的回归守卫） |
| cleared（§三，不进计数） | 29（01 路 3 + 02 路 11 + 03 路 15） |
| spec-erratum-candidate（§四，不进计数） | 3（另附 2 项相邻业主裁定挂账） |

---

## 一、总览表

| 编号 | 标题 | 来源 | 严重度 | 状态 | path:line |
|---|---|---|---|---|---|
| BH-01 | GET /v1/threads/:id 缺 turns[]/latestSeq：IM/Schedule 轮询死路 + 渲染端历史空转全量重放 | 01·R-01 + 03·F-05 | 高 | confirmed（cross-confirmed） | runtime/src/server/http-server.ts:222-236 |
| BH-02 | 流式 delta 携带全文，消费链三方按增量设计 → 回复文本重复膨胀（近似 O(n²)） | 03·F-01 | 高 | confirmed | runtime/src/delegate/opencode-delegate.ts:217,227,250,256；runtime/src/delegate/types.ts:76 |
| BH-03 | interrupt(discard) 后迟到事件穿透：items 拒收了、事件没拒收（live SSE + 重放复活） | 01·R-02 + 03·F-02 | 中 | confirmed（cross-confirmed） | runtime/src/delegate/turn-manager.ts:89-94（对照 :97 有守卫） |
| BH-04 | 双进程/双 EventBus 实例共享 dataDir：seq 水位各自缓存 → UNIQUE 冲突风暴（旧进程 turn 永久 500） | 02·F-S2 + 03·F-08 | 中 | confirmed（cross-confirmed） | runtime/src/server/events.ts:59-74 + runtime/src/cli/serve-entry.ts:77-79 |
| BH-05 | steer 补发一失败即静默清队列 + turn 假 completed（已被接受并广播的 steer 内容蒸发） | 01·R-03 | 中 | confirmed | runtime/src/delegate/opencode-delegate.ts:119-131 |
| BH-06 | steer 补发交换不带 restrictedTools：白名单缺口（webfetch/task 等在 steer 交换放行） | 02·F-D2 | 中 | confirmed | runtime/src/delegate/opencode-delegate.ts:119-131（对照 :109 首发有） |
| BH-07 | sidecar 预热窗口 interrupt：prompt 照发内核（烧真配额）、abort 永不到达、幽灵事件流入已中止 turn | 02·F-D1 | 中 | confirmed | runtime/src/delegate/opencode-delegate.ts:49-116 |
| BH-08 | sidecar 中途死亡后 live 条目/handler 永久滞留；同线程下一 turn 事件被双 turnId 重复发射 | 02·F-D3 | 中 | confirmed | runtime/src/delegate/opencode-delegate.ts:110-115 |
| BH-09 | sidecar 重启后 OpencodeClient 端点陈旧（reset() 全仓无人调用）→ 后续所有 turn 失败直至 runtime 重启 | 02·F-D4 | 中 | confirmed | runtime/src/delegate/opencode-client.ts:24-36（reset :38-44 零调用方） |
| BH-10 | events 表一行坏 payload → 该线程 SSE 流 0 帧即死 + 全 runtime /v1/usage 500，无自愈 | 02·F-S1 | 中 | confirmed | runtime/src/store/db.ts:253-269 + runtime/src/server/http-server.ts:140-143 |
| BH-11 | usage 事件形状失配：渲染端读 event.usage 子对象，我方发平铺 tokens/cost → 用量 UI 永不显示 | 03·F-04 | 中 | confirmed | runtime/src/delegate/opencode-delegate.ts:322-334 + types.ts:85-89 |
| BH-12 | items 表永不收敛：item_updated 不回写、finishTurn 不收敛 open items（库与事件流两套真相） | 03·F-03 | 中 | confirmed | runtime/src/store/db.ts:197-242 + runtime/src/delegate/turn-manager.ts:176-185 |
| BH-13 | stderr 脱敏三正则漏网三形态（env-dump 裸赋值 / 智谱 hex.secret / URL ?apikey=）端到端穿透到用户可见报文 | 01·R-07 | 中 | confirmed | runtime/src/delegate/opencode-runtime.ts:29-35（出口 :234） |
| BH-14 | packaging 资源树 pipeline.py 缺 import json → Step 5 `json.dumps` NameError | 01·§2 G1 行 | 中* | confirmed | packaging/out/app-dir/resources/document/pipeline.py:152,187 |
| BH-15 | servedModel 钳制漏了 GET /v1/threads 列表面：旧线程列表回显遗留 id、单查回钳制值，两面不一致 | 01·R-05 | 低 | confirmed | runtime/src/server/http-server.ts:202-205（store/db.ts:50-61 透出） |
| BH-16 | 畸形 JSON / 超 64MB body → 500 internal_error（应为 400 validation_error） | 02·F-L1 | 低 | confirmed | runtime/src/server/router.ts:55-65 + http-server.ts:111-122 |
| BH-17 | 路径参数坏百分号编码（%zz）→ 500 URI malformed（应为 400/404） | 02·F-L2 | 低 | confirmed | runtime/src/server/http-server.ts:87 + router.ts:44 |
| BH-18 | arch01 清单 DELETE 动词（todos/review/knowledge）落 400 而非具名 501；附 diagnostics 端点被吞参错位 | 02·F-L3 | 低 | confirmed | runtime/src/server/http-server.ts:336-373（对照 :103-106、:330-334） |
| BH-19 | SSE 慢消费者无背压：res.write 返回值被忽略，零消费连接内存无界堆积（实测 ~1MB 载荷 → +13MB RSS） | 03·F-06 | 低 | confirmed | runtime/src/server/sse.ts:10-12 |
| BH-20 | 同步事件风暴下护栏竞速落败：execute 同步段内爆 >10000 事件可绕过 eventstorm 熔断（机理坐实，现有 delegate 现场不可达） | 03·F-07 | 低 | confirmed（机理）/ unconfirmed（现场可达） | runtime/src/delegate/turn-manager.ts:121-135 |
| BH-21 | POST turns 静默吞 attachmentIds（拦截的是 `attachments`，渲染端实际字段名 `attachmentIds`） | 03·F-09 | 低 | confirmed | runtime/src/server/http-server.ts:255-272 |
| BH-22 | steerBuffer 孤儿条目无清扫（execute-finally→finishTurn 窗口外到达的 steer 永久滞留） | 02·F-D5 | 低 | confirmed | runtime/src/delegate/opencode-delegate.ts:143-150 |
| BH-23 | message.part.updated 映射不区分 p.info.role：用户回显 part 的后续帧可能污染 assistant 气泡（需真内核取证） | 02·F-U1 | 低 | unconfirmed | runtime/src/delegate/opencode-delegate.ts:187-231（:217） |

\* BH-14 严重度为汇编员定级（源报告未标）：功能硬断（NameError）但属文档外周资源树、换核零影响面，取中。其余承袭源报告（合并条目取两路较高者）。

---

## 二、缺陷详情

### BH-01（高 · confirmed · cross-confirmed）GET /v1/threads/:id 缺 turns[]/latestSeq

**位置**：`runtime/src/server/http-server.ts:222-236`（本轮汇编员抽查在树逐字核实：返回体为 `{...toContractThread(thread), model: ctx.servedModel, status, runningTurnId, latestAssistantText}`，无 turns/latestSeq）。

**触发场景推演**：
- **IM/Schedule 面（01 路）**：壳 `waitForAssistantResult` 每 1.5s 轮询 `GET /v1/threads/:id`，`detail.turns` 不存在 → `targetTurn` 恒 undefined → 循环 continue 到 120s deadline 抛 "Timed out waiting for agent response"，**真回复永远发不回 IM 通道**；超时不 interrupt → turn 继续跑 → `resolveReusableThread` 看不见 running turn → 复用同线程 → 下一条消息 `POST turns` 撞 409 turn_in_progress → 连锁错误回复。五条 IM 通道 + Schedule 的"取结果"环节整体死路。
- **渲染端面（03 路）**：`getThreadDetail`（AppShell:4726-4758）以 `thread.turns[].items` 建历史块、`thread.latestSeq` 为 SSE 订阅起点（AppShell:8961/8989）；缺字段 → blocks 恒空，靠 `latestSeq ?? 0` 兜底触发 since_seq=0 **每次选线程全量重放**（长会话传输/处理全量 N 事件；10k 熔断只封单 turn，线程级无修剪上限；叠加 BH-02 后重放文本重复膨胀）；latestTurnId undefined 使 busy 恢复退化。
- GUI 视觉面不受 IM 死路影响（Workbench 走 SSE + 容错）——这解释了三轮测试全绿而 IM 面全盲。自造便利字段 `latestAssistantText`/`runningTurnId` 壳两名字零消费（bundle grep）。

**证据**：01 路 bundle 取证（../juscite-Kun版/out/main/index.cjs，只读）三处均 `Array.isArray(detail.turns)?…:空`；原版参照 `../juscite-Kun版/juscite/dist/server/routes/threads.js` getThread() 返回 ThreadSchema.parse(hydratedThread)，ThreadSchema 含 `turns: z.array(TurnSchema).default([])` 且 hydrate 灌 items。03 路契约对表（03-contract-raw.md §2）。

**复现**：`probes/probe-bug-bh01.mjs`（本轮 BUG-CONFIRMED，manifest）；01 路原始实跑 `probes/repromats/recheck/rep-im-poll-shape.mjs 18751`，关键输出：`detail.turns = undefined`；壳等价轮询循环不收敛而 runtime 侧 turn 实已 completed；resolveReusableThread 看见 running turns = 0。

**轮询口径注记（三处数字的关系）**：壳真实节奏（bundle 取证）=每 1.5s 一次、120s deadline（满档约 80 次后超时抛 "Timed out waiting for agent response"）。两个复现探针复刻的都是**收敛判停逻辑**（`Array.isArray(detail.turns)` 找 targetTurn、找不到 continue——逐语义等价），**不复刻节奏**：把 1.5s 间隔/120s 死限压缩成 3s 紧凑死限、无间隔 sleep（probe-bug-bh01.mjs:34-47 注释自述 "verbatim semantics, shortened deadline"，deadline=3000ms；01 路 rep-im-poll-shape.mjs:72-75 同设计）。"221 次"=01 路探针 3s 死限内完成的 HTTP 轮询次数（每轮 ~13ms），非 221×1.5s；判停逻辑永假 → 无论轮询多少次都不收敛 → 壳在真实节奏下必然走到 120s 超时。两口径（壳 80 次超时 / 探针 3s 压缩窗）说的同一件事：`detail.turns` 恒 undefined。

**修复方向**：返回体加 `turns: [...]`（每 turn 至少 `{id,status,error?,items:[...]}`，对齐原版 TurnSchema + hydrate 语义）与 `latestSeq`；列表端点不受影响。→ 详见 fix-queue FIX-01。

---

### BH-02（高 · confirmed）流式 delta 全文 vs 消费链增量语义 → 文本重复膨胀

**位置**：`runtime/src/delegate/opencode-delegate.ts:217,227`（text）/ `:250,256`（reasoning）；`runtime/src/delegate/types.ts:76`（StubDelegate 同病）。本轮汇编员抽查在树核实：:217 `item.text = String(part.text ?? '')`，:227 emit 注释自述 "delta carries the full accumulated text"。

**触发场景推演**：内核 `part.updated` 逐帧携带累积全文，我方 delta 原样直发全文；渲染端 `onDeltas` 是**追加** `liveAssistant += delta.text`（AppShell-CPumORKe.js:7672/6812，Workbench:16178），壳代理合并也是拼接 `prev.text + cur.text`（Kun版 out/main/index.cjs:19807），原版 runtime 发的是增量（juscite/dist/loop/agent-loop.js:3091 `slice(emittedVisibleTextLength)`）——三方一致按增量设计，我方单方发全文 → **回复文本按帧数重复膨胀，近似 O(n²)**。真内核流（逐 token 全文）delta 数十倍于 stub 实测规模。2026-11-15 修复把"每条 delta 携带完整累积 item"当对齐口径属误读——emitDelta 只透传，替换语义不存在于任何一层（该误读还被写进了回归探针 `probe-regress-event-shape.mjs` 的 delta-2/delta-3 断言，修复时须同步翻转，见 fix-queue FIX-02）。

**证据**：stub 回复 118 字符、5 条 delta，按渲染端语义重放得 **358 字符（3.0x）**，肉眼可见重复段 `"[juscite runtime] delega[juscite runtime] delegate = stub; o…"`。

**复现**：`probes/probe-bug-bh02.mjs`（本轮 BUG-CONFIRMED，manifest）；03 路原始实跑 `node probes/repromats/falsify/probe-r1-delta-append.mjs`（端口 18861），关键输出：`rendered=358ch vs truth=118ch (3.0x)`。

**修复方向**：delegate 侧对每 partID 维护 `emittedLength`，线材发 `part.text.slice(emittedLength)`（seed 首帧为空则不发）；stub 同改；"收尾补发全文 delta"口径改为"补发剩余增量"；同步勘误 SE-01 与回归探针 delta-2/delta-3。→ fix-queue FIX-02。

---

### BH-03（中 · confirmed · cross-confirmed）interrupt(discard) 后迟到事件穿透

**位置**：`runtime/src/delegate/turn-manager.ts:89-94`（emit 包装只计数+熔断，不检查 signal.aborted）对照 `:97`（createItem 有守卫）。本轮汇编员抽查在树核实（两处守卫不对称逐字在案）。

**触发场景推演**：discard 后 store items 干净（createItem 守卫生效，三路一致实证），但真内核在 sessionAbort 后、idle 前冲刷的 `message.part.updated`（finish 帧带完整累积文本）/`message.updated` 经 onSessionEvent 无差别 `input.emit(...)`：`assistant_text_delta`（携带完整 item）、`item_completed`、`usage` 全部持久化进 events 表——**被丢弃的回复文本在 live SSE 上继续刷完；断线重连/重启后 since_seq 重放再放一遍**。对"打断并丢弃"语义（IM 换线程前清场）实质破坏：丢不干净，且写进永久事件账本。渲染端恰只认 delta 画气泡。`item_updated`/`usage`/`error` 迟到事件同理可穿透。

**证据**：01 路（真编译产物 TurnManager+OpenCodeDelegate + 假内核注入）：turn_aborted seq=5 之后迟到 delta/item_completed/usage 各 1 条入账（seq6/7/8）；items 仅剩 user_message；unhandledRejections=0。03 路（in-process 剧本 B2/B3）：interruptTurn(discard) 完成后迟到 `item_created`（seq5）+ `assistant_text_delta` 仍写入事件表并推给 SSE 订阅者；items 表干净。

**复现**：`probes/probe-bug-bh03.mjs`（本轮 BUG-CONFIRMED，manifest）；原始脚本 `probes/repromats/recheck/rep-discard-late-events.mjs`（01）、`probes/repromats/falsify/probe-r2-lifecycle.mjs` B2/B3（03）。

**修复方向**：runTurn 的 emit 包装在 `signal.aborted` 后对业务 kind 直接吞掉（与 createItem 同一守卫面；不误伤 turn 终态事件，bus 直发）；或 interruptTurn 后立即解绑 delegate onEvent。与 BH-07 症状同族但根因不同，emit 守卫可同时封两路事件出口。→ fix-queue FIX-03。

---

### BH-04（中 · confirmed · cross-confirmed）双进程/双 EventBus 共享 dataDir → seq UNIQUE 冲突风暴

**位置**：`runtime/src/server/events.ts:59-74`（seqCache 进程内 cache-once，本轮汇编员抽查在树核实）+ `runtime/src/cli/serve-entry.ts:77-79`（openStore 无单实例锁）。

**触发场景推演**：`seqCache` 进程内 cache-once 不感知并发写者。可达路径：壳 watchdog 杀旧 runtime 失败/竞态（SIGTERM→4s SIGKILL 窗口）或 `reclaimJuscitePort` 失败走 fallback 端口——旧进程仍占 8899、新进程绑 8899+N，同一 userData dataDir 双活 → 旧进程缓存永久陈旧，**从此每个 turn 都 500**（缓存不再刷新，直至重启），新进程正常。03 路变体：同进程内两个 EventBus 实例同库交错写，第二个同 seq INSERT 抛穿 emit（若在 turn 流程=500 面）。澄清：冲突不留 seq 空洞（撞号 seq 由对方实例落库，序列仍稠密，03 路 C-09 推翻空洞假设）。单进程内并发首写不可能交错（01 路 R-08 cleared：全程同步）；顺序重启已修（02 路 f_restartWatermark + 03 路 C-08）——**本条是修复未覆盖的多写者相邻路径，非修复回归**。

**证据**（02 路实跑，同 dataDir、18840/18841 双进程、同线程交替发 turn）：turn1ViaA/turn2ViaB completed（B 首发从共享库恢复水位）；**turn3ViaA 500 "UNIQUE constraint failed: events.thread_id, events.seq"**；aftermath：A 进程后续 turn 全 500、B 正常，turn 行收敛 failed、线程不锁死。03 路 probe-r3 B1：两 EventBus 同库交错写，第二个同 seq INSERT 抛 UNIQUE 从 emit 冒泡。

**复现**：`probes/probe-bug-bh04.mjs`（本轮 BUG-CONFIRMED，manifest）；原始脚本 `probes/repromats/layers/probe-dual-process.mjs`（02）、`probes/repromats/falsify/probe-r3-seq-watermark.mjs` B1（03）。

**修复方向**：appendEvent 捕获 UNIQUE 冲突时从 maxSeqOf 重读重试一次（自愈）；或 openStore 加 dataDir 单实例探针。→ fix-queue FIX-04。

---

### BH-05（中 · confirmed）steer 补发失败静默丢队列 + turn 假 completed

**位置**：`runtime/src/delegate/opencode-delegate.ts:119-131`（fireSteer 的 catch）。本轮汇编员抽查在树核实：catch 分支 `live.steerQueue = []; live.runInFlight = false; live.settle();`。

**触发场景推演**：HTTP 层此前已对每条 steer 发过 `turn_steered`（用户/壳都以为转向已被接受）；补发那一刻（session 刚 idle、prompt_async 发出）若 sidecar 恰在崩溃/重启窗口（连接拒绝/5xx），catch 清掉全部待补 steer、无 error 事件、无 turn_failed，**turn 以 completed 收尾，steer 内容无感蒸发**。与被修掉的"steer 假成功"同类，移到了补发失败窗口。

**证据**（01 路实跑）：`turn_steered accepted: 2`；steer prompt attempts 1 / succeeded 0（#1 被假内核拒绝=崩溃窗口，#2 已被清出队列）；error/turn_failed 事件 0；final turn status = completed (error = null)；事件尾 `1:turn_started 2:item_created 3:turn_steered 4:turn_steered 5:usage 6:turn_completed`。

**复现**：`probes/probe-bug-bh05.mjs`（本轮 BUG-CONFIRMED，manifest）；原始脚本 `probes/repromats/recheck/rep-steer-drop.mjs`（假内核第二次 prompt_async 拒绝）。

**修复方向**：补发失败至少发 error 事件 + turn 以 failed（或带注记 completed）收敛；可选 ensureReady 后重试一次再降级。→ fix-queue FIX-05（与 BH-06/BH-22 同在 fireSteer/steer 面）。

---

### BH-06（中 · confirmed）steer 补发交换不带 restrictedTools——白名单缺口

**位置**：`runtime/src/delegate/opencode-delegate.ts:119-131`（fireSteer 调 `sessionPromptAsync(live.sessionId, text)` 两参不传 tools；本轮汇编员抽查在树核实只传两参）对照 `:109`（首发 `await this.restrictedTools()`）。

**触发场景推演**：opencode.json 静态层只禁 bash/edit/write/apply_patch；per-request 全关映射（含 webfetch/websearch/task 等）只在首发 prompt 生效——**steer 交换期间内核工具面回到 config 默认**，webfetch/websearch/task/read/grep 全部可用，与 SPEC §5/§6 "deny-by-default + 法律白名单"不符；steer 内容也来自用户，被引导成工具调用的回复不经白名单门。

**证据**（02 路实跑，真实 dist delegate + mock client 记录实参）：`promptCalls: [ {text:"main prompt", hasTools:true}, {text:"steer text", hasTools:false} ]`。

**复现**：`probes/probe-bug-bh06.mjs`（本轮 BUG-CONFIRMED，manifest）；原始脚本 `probes/repromats/layers/probe-delegate-mock.mjs` D-02 节。

**修复方向**：LiveTurn 缓存首发算好的 restrictedTools，fireSteer 三参透传。已修条目「steer 假成功」实现的残留缺口（补发路径未复用白名单逻辑）。→ fix-queue FIX-06。

---

### BH-07（中 · confirmed）sidecar 预热窗口 interrupt：prompt 照发 + 无 abort + 幽灵事件

**位置**：`runtime/src/delegate/opencode-delegate.ts:49-116`。

**触发场景推演**：execute 在 `await this.sidecar.ensureReady()`（冷启动可达数秒~30s）前后从不检查 `input.signal.aborted`；abort 监听器注册在 sessionCreate 之后，对已 aborted 的 signal 追加 listener 不触发（DOM 语义）→ 预热期 interrupt 的 abort **永远到不了内核**；`interruptTurn` 里 `delegate.abort(turn)` 此时 `this.live` 还没有该 turn → no-op。真内核后果（02 路标注为推论）：被中止的对话仍把完整 prompt 发给智谱端点（**烧真配额**）；回复流以已中止 turn 名义发出 item_created/delta/item_completed/usage 并持久化进 events 表——重放永远可见"中止之后冒出完整回复"（幽灵气泡）。已修 interrupt(discard) 修复覆盖运行中 turn，未覆盖预热窗口。

**证据**（02 路实跑，mock sidecar ensureReady 延时 400ms + 真实 dist 三件套）：`promptFiredAfterAbort: 1`；`abortCallsTotal: 0`；`ghostEventsAfterAbort: [item_created, assistant_text_delta ×2, item_completed, usage]`；finalTurnStatus aborted；itemsPersisted 仅 user_message（守卫生效）；live/handler 归 0。

**复现**：`probes/probe-bug-bh07.mjs`（本轮 BUG-CONFIRMED，manifest）；原始脚本 `probes/repromats/layers/probe-delegate-mock.mjs` D-01 节。

**修复方向**：execute 在 ensureReady/ensurePump/sessionCreate/prompt_async 四步之间各插 `if (input.signal.aborted) return`；emit 闭包加 aborted 拒发（与 createItem 守卫对称，同修 BH-03 出口）。→ fix-queue FIX-07。

---

### BH-08（中 · confirmed）sidecar 死亡后 live 条目/handler 滞留：泄漏 + 下一 turn 双 turnId 重复发射

**位置**：`runtime/src/delegate/opencode-delegate.ts:110-115`（execute `await settled` 无超时兜底）。

**触发场景推演**：turn-manager 护栏（hardcap/silence）只收敛 turn 行不 settle execute。sidecar 中途死亡（kill -9/crash）终态事件永不到达 → execute 永挂 → finally 永不执行 → `this.live` 条目 + `client.onEvent` handler（含三张 Map 与 input 闭包）永久滞留。两层危害：①滞留泄漏（每断流一个 turn 漏一套）；②**同线程下一 turn 复用 sessionId，其内核事件同时命中滞留 handler——同一条回复被两个 turnId 各发一遍**（渲染器对 aborted turn 的 delta 照画 → 双气泡；items 侧因 aborted 守卫未重复落库）。泄漏按"死一次漏一个、下次同线程用清一个"收敛，但重复发射发生在清理之前。

**证据**（02 路实跑）：hardcap 收敛后 `liveEntries:1, handlers:1`；第二 turn 后 `duplicateEventsForStaleTurn: [item_created, assistant_text_delta, usage]`、`staleTurnItemPersistence: [user_message]`、live/handler 归 0。配套真 opencode.exe 实测（零配额）：mid-turn kill sidecar 后 runtime 健康 200、新线程 turn 触发 sidecar 重生（两 PID）、该 turn 走 ensureReady 30s 超时或 150s 静默护栏收敛 failed。

**复现**：`probes/probe-bug-bh08.mjs`（本轮 BUG-CONFIRMED，manifest）；原始脚本 `probes/repromats/layers/probe-delegate-mock.mjs` D-03 节；配套 `probe-sidecar-kill.mjs`（真内核 bogus key）。

**修复方向**：trip()/interrupt 路径在 finishTurn 后调 `live.settle()`（或 execute.race 一个 abort promise），让 finally 走到。→ fix-queue FIX-08。

---

### BH-09（中 · confirmed）sidecar 重启后 OpencodeClient 端点陈旧——重启后所有 turn 失败

**位置**：`runtime/src/delegate/opencode-client.ts:24-36`（sdk() 只在 `!this.client` 时用当下 endpoint 建客户端，本轮汇编员抽查在树核实）；`reset()`（:38-44，注释自述 "call after sidecar restart"）**全仓无人调用**（grep 仅定义处）。

**触发场景推演**：sidecar 每次重生换端口+换密码（opencode-runtime.ts:112-113 freePort+randomBytes）→ 缓存客户端指向死端口。触发条件：client 已对死 sidecar 建立过至少一次调用后 sidecar 死亡（真实 crash 常态）。后果：一次 sidecar crash 后**该 runtime 进程所有后续 turn 失败直至壳重启 runtime**——/health 一直 200，壳 watchdog 不介入，无自愈；pump 每 1s 对死端口重连无退避上限（量级无害但永不恢复）。

**证据**（02 路进程内直测，真实 OpencodeSidecar+OpencodeClient dist + 真 opencode.exe bogus key）：endpoint#1 会话 ok → kill → 重生 endpoint#2（`same as #1: false, same password: false`）→ `sessionCreate after restart FAILED -> TypeError: fetch failed`（仍打 #1 死端口）。对照面：杀点在就绪探测完成前（client 未建）不触发，重生后正常失败于 provider 401。

**复现**：`probes/probe-bug-bh09.mjs`（本轮 BUG-CONFIRMED，manifest）；02 路原始为进程内直测（未具名独立脚本），配套拓扑 `probes/repromats/layers/probe-sidecar-kill.mjs`。

**修复方向**：OpencodeSidecar exit 回调注入 client.reset()；或 sdk() 缓存 endpoint 端口/密码、不一致时重建。→ fix-queue FIX-09。

---

### BH-10（中 · confirmed）一行坏 event payload 毒死整线程 SSE + 全局 usage

**位置**：`runtime/src/store/db.ts:253-269`（eventsSince/usageEvents 对每行 `JSON.parse` 无守卫）+ `runtime/src/server/http-server.ts:140-143`（SSE 分支先 initSseResponse 再整批 map）。

**触发场景推演**：任何一行解析抛错时表头已发、一帧未写，连接 200 开、零字节即断（好帧陪葬）；一行坏 usage 行让**全 runtime** 的 /v1/usage 500。壳 SSE 代理（首包 15s 超时、重连退避 750ms→5s、最多 60 次）对该线程空转重连 60 次后推 `runtime:sse-error`——该线程界面永久无事件，修复只能人工开库删行。坏行来源=外部写库/磁盘损坏（appendEvent 是单条原子 INSERT，kill -9 造不出半行），异常路径防御缺口而非日常路径。

**证据**（02 路实跑，SIGKILL 后直写坏行 `INSERT … VALUES (th, 90000, 'usage', 'not-json{', 0)` 再启动）：`SSE status: 200 | closed: true | frames: 0 | bytes: 0`；`/v1/usage 500 "Unexpected token 'o', \"not-json{\"…"`；thread-detail-ok 200、other-thread-turn-ok 200（其余功能不受影响，新事件 seq 从 90001 续，无 PK 冲突）。

**复现**：`probes/probe-bug-bh10.mjs`（本轮 BUG-CONFIRMED，manifest）；原始脚本 `probes/repromats/layers/probe-service-edge.mjs` G 节 + 独立验证轮。

**修复方向**：逐行 try/catch 跳坏行（或惰性 parse+淘汰）；SSE 分支先探一行再发表头。→ fix-queue FIX-10。

---

### BH-11（中 · confirmed）usage 事件形状失配：渲染端读 event.usage 子对象，我方发平铺

**位置**：`runtime/src/delegate/opencode-delegate.ts:322-334` + `runtime/src/delegate/types.ts:85-89`。

**触发场景推演**：渲染端 `case "usage": if (event.usage) sink.onUsage?.(usageFromCore(event.usage))`（AppShell:4555-4556），读 `usage.promptTokens/completionTokens/cacheHitTokens/costUsd/…`（AppShell:4081-4112）；原版线材 `usage: UsageSnapshotSchema`（juscite/dist/contracts/events.js:160-164）。我方发 `{model, tokens:{input,output,reasoning,cache:{read,write}}, cost}` → `event.usage === undefined` → **用量在 UI 永不显示（事件被静默丢弃）**；§11 成本护栏的可观测出口在消费端断链。已修条目「usage 必发」的残留——必发做到了，形状不对等于白发。

**证据**：代码级对表（03-contract-raw.md §1.3，两端行号在案）；stub 流 usage 事件形状见 probe-r1 收帧。

**复现**：`probes/probe-bug-bh11.mjs`（本轮 BUG-CONFIRMED，manifest）；代码对表 `docs/bug-hunt/03-contract-raw.md` §1.3；收帧参照 `probes/repromats/falsify/probe-r1-delta-append.mjs`。

**修复方向**：发 `{usage:{promptTokens,completionTokens,reasoningTokens,cacheHitTokens,cacheMissTokens,costUsd,…}}`（对齐 UsageSnapshot 字段名）；平铺 tokens 结构留给探针另读或删。→ fix-queue FIX-11。

---

### BH-12（中 · confirmed）items 表永不收敛：item_updated 不回写、finishTurn 不收敛 open items

**位置**：`runtime/src/store/db.ts:197-242`（Store 无 updateItem/update 路径）+ `runtime/src/delegate/turn-manager.ts:176-185`（finishTurn 注释写 "Converge open items" 但实现只改 turn 行）。

**触发场景推演**：tool_call 创建为 running、事件流里状态推进（item_updated 已发）、turn 收敛（成功或 failed）后——**store 与 GET /v1/threads/{id}/turns/{tid} 回显 `tool_call: running` 永久僵尸**（事件流 completed、库 running，两套真相）。主聊天渲染走 SSE 不读 turn JSON（当前无直接 UI 伤害），但 IM/壳轮询与任何未来读 items 的消费方拿到僵尸；items 作为历史重建数据源（BH-01 的 turns[] 一旦补上）会回放出全部 running 工具块。原版收敛语义（approval→expired、user_input→cancelled，arch01 §2.4）未复刻。

**证据**（03 路实跑，C2/C3）：tool_call 事件流 completed、库回显 running（成功与失败路径同样）。

**复现**：`probes/probe-bug-bh12.mjs`（本轮 BUG-CONFIRMED，manifest）；原始脚本 `probes/repromats/falsify/probe-r2-lifecycle.mjs` C2/C3 节。

**修复方向**：Store 加 item 状态回写；finishTurn 收敛该 turn 全部 open items（对齐原版语义）。→ fix-queue FIX-12。

---

### BH-13（中 · confirmed）stderr 脱敏三正则漏网三形态（端到端穿透到用户可见报文）

**位置**：`runtime/src/delegate/opencode-runtime.ts:29-35`（redact 三正则，本轮汇编员抽查在树核实：①JSON `"api_key":"…"` 族 ②`sk-/key-/token_-` 前缀 ③`Bearer …`）；观测出口 `:234`（waitReady 超时报文内嵌 `lastError=`）→ execute 拒绝 → turn failed（error 事件 + turns.error，SSE 可见）。

**触发场景推演**：漏网形态：`JUSCITE_PROVIDER_API_KEY=BARESHAPE…`（env-dump 裸赋值）、智谱风格裸 key `hex.secret`（无前缀载体，通用 `sk-` 正则天生失明）、`…?apikey=URLSHAPE…`（URL 查询串）。泄漏出口用户可见。定界（诚实口径）：内核 1.19.5 自身会不会以漏网形态吐 key 未证得（unconfirmed in-vivo）；已证**只要它吐，就漏**。另证诊断损耗：`lastError` 逐 chunk 整体覆盖（opencode-runtime.ts:141 只留最后一段）——关键行先吐、例行日志后吐时关键行丢失。

**证据**（01 路端到端真生产代码：假内核预埋 `<dataDir>/opencode-runtime/config/serve` + `JUSCITE_OPENCODE_BIN=<node.exe>`，marker 全合成）：三形态 LEAKED 并出现在 turn 失败报文 tail；对照组（集B）`"api_key":`/`Bearer`/`sk-` 三形态全部 `[redacted]`——正则工作正常，覆盖面有洞。

**复现**：`probes/probe-bug-bh13.mjs`（本轮 BUG-CONFIRMED，manifest；**内含 B 组对照=现行脱敏正则的回归守卫**——修复时红线：集 B 三形态必须保持 [redacted]）；原始脚本 `probes/repromats/recheck/rep-redact-leak.mjs` + `serve-fake-kernel.js`（端口 18757/18758）。

**修复方向**：redact 增补三条（kv 赋值形态 / URL 查询串键值对 / 智谱 `hex.secret` 形态 `\b[0-9a-f]{16}\.[A-Za-z0-9]{16,}\b`）；lastError 改滚动追加（`+=` + 尾部截断）。→ fix-queue FIX-13。

---

### BH-14（中 · confirmed，汇编员定级）packaging 资源树 pipeline.py 缺 import json → Step 5 NameError

**位置**：`packaging/out/app-dir/resources/document/pipeline.py:152,187`（两处 `json.dumps`；文件头部无 `import json`）。

**触发场景推演**：文档流水线跑至 Step 5 即 NameError。资源树固有缺陷（换核零影响面），修复需重建哈希基线。严重度：源报告未标，汇编员定级**中**（功能硬断但属外周资源树、非 runtime 主链）。

**证据**：01 路本轮 grep+sed 实读 `packaging/out/app-dir/resources/document/pipeline.py`（缺陷仍在，复验在案）。

**复现**：`probes/probe-bug-bh14.mjs`（本轮 BUG-CONFIRMED，manifest）；01 路为 grep+sed 实读复验（无独立脚本，见 01 报告 §2 G1 行）。

**修复方向**：补 `import json`；修复落在 packaging 资源树，需同步重建产物哈希基线（关联 E-3 业主裁定项）。→ fix-queue FIX-14。

---

### BH-15（低 · confirmed）servedModel 钳制未覆盖列表端点

**位置**：`runtime/src/server/http-server.ts:202-205`（GET /v1/threads 直接 `toContractThread`，`store/db.ts:50-61` 原样透出 DB model）。

**触发场景推演**：修复面"thread 创建/单查/turn 三处钳制"漏了列表。渲染端 `threadFromCore` 对列表项与详情同读 `thread.model`——旧线程（DB 里仍是 glm-4.5/glm-4-air 预设 id）侧栏列表回显遗留 id，点开单查变 glm-5.3-flash，**同一线程两个面不一致**。

**证据**（01 路实跑，用 runtime/node_modules better-sqlite3 把 DB 行 model 改回遗留 id 模拟存量）：`created model: glm-5.3-flash`（pinned）；`list model: "glm-4-air"`；`detail model: "glm-5.3-flash"`。

**复现**：`probes/probe-bug-bh15.mjs`（本轮 BUG-CONFIRMED，manifest）；原始脚本 `probes/repromats/recheck/rep-servedmodel-list.mjs 18753`。

**修复方向**：列表 map 时同样以 servedModel 覆盖（一行）；或 improvement-log 补记"列表面不钳制"具名口径。→ fix-queue FIX-15。

---

### BH-16（低 · confirmed）畸形/超限请求体 → 500 而非 validation_error

**位置**：`runtime/src/server/router.ts:55-65`（readJsonBody 裸 `JSON.parse`、`throw new Error('body too large')`，均无 `code`）→ `runtime/src/server/http-server.ts:111-122`（catch 无 code 一律 500 internal_error）。

**触发场景推演**：SPEC §2 错误纪律 17 个稳定码中 `validation_error` 正是这类输入错误的归宿；500 污染"内部错误"信号，且壳渲染器代理对 4xx（除 408/429）立即终止、5xx 走重试语义——错档改变壳侧行为。触发需调用方 bug 或恶意输入，功能无损。

**证据**（02 路实跑）：`malformedJson: 500 internal_error "Unexpected end of JSON input"`；`oversizedBody: 500 internal_error "body too large"`（183ms）；`aliveAfterOversized: 200`（服务不死）。

**复现**：`probes/probe-bug-bh16.mjs`（本轮 BUG-CONFIRMED，manifest）；原始脚本 `probes/repromats/layers/probe-entry-edge.mjs` C1/C2 节。

**修复方向**：readJsonBody 抛 `Object.assign(err,{code:'validation_error'})`，或 catch 对 SyntaxError/body-too-large 映射 400。→ fix-queue FIX-16（与 BH-17 同 catch 面）。

---

### BH-17（低 · confirmed）坏百分号编码的路径参数 → 500

**位置**：`runtime/src/server/http-server.ts:87`（SSE 分支 decodeURIComponent）+ `runtime/src/server/router.ts:44`（resolve 内 decodeURIComponent）；`%zz` 抛 URIError → 外层 catch → 500 "URI malformed"。正确档位 404/400；对照：真正未知路由 404 形状正确、裸垃圾请求行由 Node 解析层 400。

**证据**（02 路实跑）：`badPercentRoute/badPercentSse: 500 internal_error "URI malformed"`。

**复现**：`probes/probe-bug-bh17.mjs`（本轮 BUG-CONFIRMED，manifest）；原始脚本 `probes/repromats/layers/probe-entry-edge.mjs` C5 节。

**修复方向**：decode 失败映射 400/404（与 BH-16 同一 catch 面可一并修）。→ fix-queue **FIX-16**（BH-16+BH-17 合单；FIX-17 是 BH-18 的独立单，勿混）。

---

### BH-18（低 · confirmed）arch01 DELETE 动词落 400 而非具名 501；diagnostics 端点吞参错位

**位置**：`runtime/src/server/http-server.ts:336-373`（stub 注册表没有 `DELETE /v1/threads/:id/todos`、`DELETE /v1/threads/:id/review`、`DELETE /v1/knowledge/*`）；路径命中但方法未注册 → `method_mismatch` → 400。http-server.ts:330-334 自述纪律是"every unimplemented route answers 501 so callers never see a bare 404"；壳 IPC 白名单（arch01 index.cjs:12577）放行 DELETE todos/review——渲染器真调会拿到比 404 更迷惑的 400。附：`GET /v1/attachments/diagnostics` 被 `/v1/attachments/:id` 吞参命中（返回 501 但 message 是 "attachment meta"，语义错位）。54 条路由全扫：10 真实现 + 41 具名 501，仅这 3 个 DELETE 错档。当前渲染器是否真调这些 DELETE 未证实（预防性缺陷）。

**证据**（02 路实跑）：三 DELETE 均 `400/validation_error "method not allowed"`。

**复现**：`probes/probe-bug-bh18.mjs`（本轮 BUG-CONFIRMED，manifest）；原始脚本 `probes/repromats/layers/probe-entry-edge.mjs` D 节（54 路由全扫）。

**修复方向**：stub 注册表补 3 个 DELETE + 修 diagnostics 路由优先级。→ fix-queue FIX-17。

---

### BH-19（低 · confirmed）SSE 慢消费者无背压：内存无界堆积

**位置**：`runtime/src/server/sse.ts:10-12`（writeSseEvent 不看 `res.write()` 返回值；本轮汇编员抽查在树核实——单行 `res.write(...)` 无返回值处理）。

**触发场景推演**：零消费订阅者（壳代理 15s 首包超时+重连场景下的死连接）持续膨胀服务端内存；无断连/丢弃策略。附带：心跳按订阅者独立占号落库（双订阅者 15s 内 +2 条心跳行）——多订阅/频繁重连放大事件表增长（每订阅 5.76k 行/天）。

**证据**（03 路实跑，--expose-gc）：零消费订阅 + 3000×~350B 事件（payload ~1MB）→ 服务端 RSS **+13MB**；无订阅者对照 +2MB。

**复现**：`probes/probe-bug-bh19.mjs`（本轮 BUG-CONFIRMED，manifest）；原始脚本 `node --expose-gc probes/repromats/falsify/probe-r5-decay.mjs` B1/B2。

**修复方向**：write() 返回 false → 断开或暂停订阅缓冲；心跳占号策略复核。→ fix-queue FIX-18。

---

### BH-20（低 · confirmed 机理 / unconfirmed 现场可达）同步风暴下护栏竞速落败：eventstorm 熔断可被绕过

**位置**：`runtime/src/delegate/turn-manager.ts:121-135`（Promise.race：execute 同步跑完即已 resolve，trip 的 rejection 排在其后）。

**触发场景推演**：execute 若在调用当刻**同步** emit >10000 事件（无 await），execute 已 resolve，trip('eventstorm') 的 rejection 排在其后 → turn 终态 completed、无 error 事件——熔断被绕过。可达性：现有两个 delegate（stub 20ms sleep / opencode 跨宏任务 SSE）均无法同步内爆，**现场不可达**；但这是护栏实现的机理缺陷，换任何"事件在 execute 同步段内产生"的 delegate 即失效。与 01 路 R-04（cleared）不矛盾：R-04 实测异步三形态（完成先到/挂死硬顶/异步风暴）全扛住，本条是第四形态（同步风暴）的机理例外。

**证据**（03 路实跑，D4）：delegate 同步 emit 10001 事件 → trip 照常触发但终态 completed、无 error 事件；异步对照 D1-D3 正常 failed（10001 事件 → failed + "event storm breaker"，1252ms 收敛，EVENT_CAP 固定 10000）。本轮护栏实测补强（manifest）：eventstorm 10050 条 67ms 收敛 failed；hardcap 150ms 档 189ms 内 aborted+具名 error+解锁；150s 静默真值实测 trip=150,958ms（首轮）/150,873ms（复跑）→ failed+"silent for over 150s"+解锁。

**复现**：`probes/probe-bug-bh20.mjs`（本轮 BUG-CONFIRMED（机理），manifest；文件头注明现场可达性边界）；原始脚本 `probes/repromats/falsify/probe-r2-lifecycle.mjs` D4 节。

**修复方向**：trip 检查置于 emit 计数同步路径（计数超限当刻置 aborted 标志，race 前后均生效）。→ fix-queue FIX-19。

---

### BH-21（低 · confirmed）POST turns 静默吞 attachmentIds

**位置**：`runtime/src/server/http-server.ts:255-272`（只拦 `body.attachments` 非空 501；渲染端实际字段名是 `attachmentIds`，AppShell:4783-4784）。

**触发场景推演**：附件 id 被静默忽略。实际可达性低（上传端点本身 501，正常流程拿不到 id），但附件能力一旦补齐，这里就是静默丢内容的暗口。reasoningEffort/guiPlan 同被静默忽略（原版支持，属未实现面非失配）。

**证据**：代码级对表（03-contract-raw.md §2 POST turns 行）。

**复现**：`probes/probe-bug-bh21.mjs`（本轮 BUG-CONFIRMED，manifest）；代码对表 `docs/bug-hunt/03-contract-raw.md` §2。

**修复方向**：拦 `attachmentIds` 同发 501（与 decision #9 具名降级边界对齐）。→ fix-queue FIX-20。

---

### BH-22（低 · confirmed）steerBuffer 孤儿条目无清扫

**位置**：`runtime/src/delegate/opencode-delegate.ts:143-150`（清理只在 execute 的 finally :114）。

**触发场景推演**：turn 不在 live（execute finally 已跑、finishTurn 未跑的窗口，或 warmup 中）时 steer 进 steerBuffer；execute 结束后到达的 steer 永久滞留。真实窗口为 execute-resolve→finishTurn 同一 tick 内（TurnManager 在 running 态才放行 steer），触发概率极低；量级为每条一段文本。

**证据**（02 路实跑）：turn completed 后直接 `delegate.steer(turnRow,{text})` → `steerBufferEntries: 1`，500ms 后仍在。

**复现**：`probes/probe-bug-bh22.mjs`（本轮 BUG-CONFIRMED，manifest）；原始脚本 `probes/repromats/layers/probe-delegate-mock.mjs` D-05 节。

**修复方向**：finishTurn 或 steer 入口处对非 running turn 的 buffer 条目清扫/报错。→ fix-queue FIX-21（组 B：与 FIX-05/FIX-06 同批施工）。

---

### BH-23（低 · unconfirmed，需真内核）part 映射不区分 p.info.role

**位置**：`runtime/src/delegate/opencode-delegate.ts:187-231`（`message.part.updated` 分支只看 `part.type`，不看事件 `info.role`）。

**触发场景推演**：已修「内核 text part 回显用户原文」用创建帧全等守卫（seed===input.prompt→''）+ partID 隔离挡住**首帧**回显；但若用户回显 part 创建后还有**后续帧**（增量/完成帧），:217 `item.text = String(part.text ?? '')` 会把用户原文整段写进 assistant 条目并以 assistant_text_delta 发出（污染 assistant 气泡）。止步 unconfirmed 的原因：1.19.5 的用户回显 part 是否发后续帧需真内核流取证（02 路真内核轮数=0 的纪律）；mock 可构造该序列证伪守卫，但构造序列是否真实存在未知，按证据纪律不冒充 confirmed。

**证据**：代码推演（02 路 §F-U1）。**复现**：`probes/probe-bug-bh23.mjs`（本轮 BUG-CONFIRMED（机理），manifest；文件头注明"未经真内核取证，仅构造序列证明守卫缺口"）。验证口径留给真内核轮：真 key 会话发一条消息，抓全局 /event 原始流，检查 role=user 的 message 的 part.updated 帧数，>1 帧即坐实。

**修复方向（若坐实）**：映射看 `p.info.role`（或回显 part 只认首帧）。→ fix-queue 取证挂账单 EV-01。

---

## 三、Cleared（反例被代码/实测扛住；不进缺陷计数，证据链保留）

### 3.1 来自 01 路（针对性复查）

| 原 id | 反例假设 | 结果 | 证据/脚本 |
|---|---|---|---|
| R-04 | §11 护栏 trip 的 Promise 竞速三重叠形态（完成先到/挂死硬顶/**异步**事件风暴）出双终态或未处理拒绝 | 扛住：微任务语义下 settle 顺序即 race 胜负，无第三态；A=completed 恰一个 turn_completed；B=aborted+turn_aborted+具名 error+解锁；C（10050 事件）=failed+turn_failed "event storm breaker"；unhandledRejection=0。**同步**风暴形态是缺陷（BH-20），本条仅覆盖异步三形态；150s 静默档本轮已由 manifest 护栏实测补齐（trip=150,958/150,873ms） | `probes/repromats/recheck/rep-guard-race.mjs`（A=true B=true C=true） |
| R-06 | `{env:JUSCITE_PROVIDER_API_KEY}` 缺失/空串时内核崩溃或留字面量 | 扛住（真内核 v1.19.5 三形态实测）：healthy=true、不留 `{env:...}` 字面量、插值空串→届时 provider 侧 401 可见失败；本仓无 key 时落 stub delegate，该窗口实际不可达。**附带事实①（脆弱性注记，低）**：内核 `/global/health` 无鉴权 401——waitReady 主探测恒失败，readiness 全靠 `/config/providers` 兜底一条腿（opencode-runtime.ts:208/:219-227），内核升级改端点即断（升级时第一断点，建议显式记账）。**附带事实②（安全注记）**：`/config/providers` 会原样回显环境注入的第三方 key（本轮亲见某第三方 provider key 明文，值不录）；本仓未把该端点暴露给壳/渲染端，无外泄通道，未来加代理路由必须先行脱敏 | `probes/repromats/recheck/rep-env-missing-var.mjs` |
| R-08 | maxSeqOf cache-once 单进程内"多线程并发首写"交错丢水位 | 扛住（代码推演）：nextSeq 读 cache/读库到写 cache 全程同步（Node 单事件循环 + better-sqlite3 同步），不可能交错；跨进程共享库前提不成立（壳单实例 spawn）——多进程双活变体是缺陷（BH-04），本条仅清 single-process 面 | 01 路 §1 R-08 逐行核 |

### 3.2 来自 02 路（分层抽查 · 清白 1-11）

| # | 反例假设 | 结果 | 证据/脚本 |
|---|---|---|---|
| 1 | spawn 契约破口：JUSCITE_HOST 绑定不生效/端口冲突不退/SSE 401 语义漂 | 扛住：127.0.0.3 绑定生效且其他 loopback 拒绝；EADDRINUSE 220ms 带栈退出；SSE 401 "bearer token required" 精确匹配 | probe-entry-edge.mjs A/B/C7 |
| 2 | 路由三方对表（SPEC §2 + arch01 §1.4，54 条 method+path）有漏 | 扛住：除 BH-18 的 3 个 DELETE 外全部命中（10 真实现 + 41 具名 501 + 3 个 turn-路径 not_found 属实）；未知路由 404 形状统一 | probe-entry-edge.mjs D |
| 3 | 空 body/缺 prompt 的 validation 漂移 | 扛住：空 body 与 `{}` 均 400 validation_error "prompt is required"；text/plain 合法 JSON 宽容解析（记录在案非缺陷） | probe-entry-edge.mjs |
| 4 | turn 状态机翻转漏态（running→completed / discard→aborted 且 items 仅剩 user_message / 并发二发 409 / 并发 steer+interrupt 双 200 / hardcap / delegate 抛错） | 扛住：六形态全部按 SPEC 收敛（discard 的 items 守卫三路一致认可——缺陷在事件通道，见 BH-03） | probe-service-edge.mjs A-C |
| 5 | EventBus 并发与水位：8 线程并行 seq 乱/重复；kill -9 重启水位回退 | 扛住：per-thread seq 严格单调无重复；重启重放后新事件续水位之上（顺序重启场景——双活进程变体是缺陷 BH-04） | probe-service-edge.mjs D/F |
| 6 | SSE 中途断开丢终态/杀服务 | 扛住：mid-turn abort 后 runtime 存活，重连+重放含终态 | probe-service-edge.mjs E |
| 7 | SSE churn 资源泄漏 | 扛住：70 建断 + 70 GET 后句柄 236→237→234（噪声级），重放完好 | probe-leak-sse.mjs |
| 8 | kill runtime 后 sidecar 孤儿残留 | 扛住：非树杀后 2.5s opencode.exe 归零（两次实测；taskkill 不带 /T 才是壳真实杀法） | probe-sidecar-orphan.mjs |
| 9 | 畸形内核帧抛错 | 扛住：15 种畸形形状经真实 onSessionEvent 零抛错、turn 正常收敛；SDK pump 对假 SSE 垃圾帧降级忽略、零 unhandledRejection（唯 dispatch(null) 抛错但 pump 构造恒为对象，不可达） | probe-delegate-mock.mjs D-04/D-07 |
| 10 | partID Map 跨 turn 累积/跨会话串流 | 扛住：单 turn 50+50 parts 按 partID 独立、settle 后释放（BH-08 永挂 turn 例外）；sess-2 事件零漏入 turn A | probe-delegate-mock.mjs D-06 |
| 11 | 坏库文件静默起服务 | 扛住（fail-fast 在案）：juscite.db 垃圾字节时 listen 前退出、无 JUSCITE_READY、stderr 带栈——壳按 runtime_unhealthy 重试，可接受 | probe-service-edge.mjs h_corruptDb |

### 3.3 来自 03 路（对抗证伪 · C-01…C-15）

| # | 反例假设 | 结果 | 证据 |
|---|---|---|---|
| C-01 | abort 后迟到 completed 二次翻转终态 | 扛住：finishTurn 状态门（turn-manager.ts:179）只放 running/queued | R2 A1/A2 |
| C-02 | discard 后迟到 createItem 复活 items | 扛住：signal.aborted 守卫（turn-manager.ts:97）——三路一致（对照 BH-03 事件通道漏守卫） | R2 B1/B4 |
| C-03 | SSE 重放批与实时流交错乱序/丢失/重复 | 扛住：同同步段完成，liveFrom 过滤单调；早/晚订阅者序列呈前缀关系 | R4 A/B |
| C-04 | Last-Event-ID 与 since_seq 冲突错用 header | 扛住：query 优先（http-server.ts:137） | R4 C1/D1 |
| C-05 | 心跳为注释行/不落库 → 重连丢事件 | 扛住：完整事件帧+占号落库+重放可见 | R4 E1-E3 |
| C-06 | 心跳占号与真实事件竞争重复 seq | 扛住：交替 emit 严格 +1 单调 | R3 D1/D2 |
| C-07 | 双线程同时首写 cache-once 串号 | 扛住：Map 按 threadId 隔离，各自从 1 稠密（单进程内——跨实例变体见 BH-04） | R3 E1 |
| C-08 | 重启后 seq 从 1 重数 → PK 冲突 | 扛住：cache-once 从 maxSeqOf 恢复（顺序重启；与 02 路清白 5 互证） | R3 A1/A2 |
| C-09 | PK 冲突后 seq 空洞 | **被推翻**：撞号 seq 由对方实例落库，序列恒稠密 | R3 C1 |
| C-10 | 万条熔断纸面不可触发 | 扛住：异步 10001 事件 → failed + "event storm breaker"，1252ms（EVENT_CAP 固定 10000；同步形态例外见 BH-20） | R2 D1-D3 |
| C-11 | hardcap 只能 30min 档测不了 | 扛住：JUSCITE_TURN_HARD_CAP_MS=150 → aborted + 具名文案 | R2 E1/E2 |
| C-12 | finishTurn('completed') 传 error:undefined 让 better-sqlite3 抛错 | **被推翻**：undefined 绑定按 NULL（node -e 实测） | 会话记录 |
| C-13 | partID Map 跨 turn 累积泄漏 | 扛住：LiveTurn 三 Map 随 execute() finally 释放；悬挂 delegate 由 hardcap 兜底收敛（对照 BH-08：hardcap 只收敛 turn 行不 settle execute） | 代码推演 |
| C-14 | 千条级事件表重放衰减 | 扛住：100/500/1000 条重放 0.4/1.0/1.9ms 线性；膨胀表单 emit O(1)（cache 命中） | R5 A1/A2 |
| C-15 | 崩溃恢复清扫缺失（僵尸 running turn） | 扛住：boot 清扫 + startTurn 中途失败兜底（serve-entry.ts:141-147；引用基线 probe-crash-recovery PASS，本会话未重跑专项） | 基线引用 |

### 3.4 跨路 cleared 一致点（三路互证）

- **discard 的 items 通道守卫有效**：01 路 R-02 实证 + 02 路清白 4(a2) + 03 路 C-02 三方一致；缺陷只在事件通道（BH-03）。
- **单进程 seq 并发与顺序重启水位**：01 路 R-08 + 02 路清白 5 + 03 路 C-07/C-08 三方一致扛住；缺陷只在双活进程/双实例面（BH-04）。
- **护栏异步形态**：01 路 R-04 三形态 + 03 路 C-10/C-11 一致扛住；同步形态机理例外（BH-20）。

---

## 四、Spec-erratum-candidate（供业主批量裁定；不进缺陷计数）

| 编号 | 来源 | 位置 | 内容 | 建议 |
|---|---|---|---|---|
| SE-01 | 03·F-10 | docs/spec-shim-runtime.md:97-99 | SPEC §5 映射表未规定 delta 线材语义（只写"part 全文, delta?"）；消费端代码（AppShell:7672 追加 / main:19807 拼接）与原版实现（agent-loop.js:3091 增量）三方一致要求**增量**，施工据"内核携带全文"直发全文（BH-02 根因之一） | 勘误 §5：明确"线材 delta=增量（对 part 全文做 emittedLength 差分）"。与 FIX-02 联动 |
| SE-02 | 01·§2 K1 行 | feature-test 报告 §4-E-7 K1 口径 | "runtime 未暴露模型列表端点→端到端不通"的表述与消费端事实不符：模型列表是壳→上游直连（bundle fetchModelsForEndpoint→upstreamOpenAiModelsUrl 直连外部 /v1/models），runtime 从不在链路上 | 勘误清单口径：K1 不构成端到端阻断，改记为"runtime 面无此能力（设计如此）" |
| SE-03 | 01·§2 L5 行 | feature-test 报告 §4-E-7 L5 口径 | 壳 watchdog（15s×3 失败）只**杀**挂死子进程，重启由 ensureRuntime 惰性触发——"子进程被外部杀死应复活"不在 watchdog 处置分支内，与 153s 零复活实测互洽；倾向"壳为按需拉起设计、清单预期过强"的勘误方向（同时维持 E-1 业主裁定项身份） | 勘误清单预期或确认按需拉起口径；裁定权在业主 |

**相邻业主裁定挂账（非勘误，随本报告附呈）**：
- **E-3 产物哈希链漂移**（01 路 §3 复验）：packaging/out/dist 两产物 SHA-256 ≠ docs/VERIFICATION.md（r2 正本）、= feature-test 上轮实测（自 2026-11-15 02:19 重打包后未再变动，本轮证明漂移停止）；opencode.exe 哈希与基线一致。维持业主裁定项。
- **K3 账号模式**（01 路 §2）：serve-entry 接受 `--auth-mode` 但无 chatgpt 登录流程，需真实账号+业主对"是否保留"裁定；现状如实。

---

## 五、汇编员口径与诚实边界

- 本文为**台账+三路全文+manifest 的汇编产物**：场景推演、证据、复现输出均转录自三路 findings 与台账的实跑记载；35 个新探针（回归 9 / 复现 23 / 压测 3；连同共享底座 rig.mjs 共 36 个新文件）的通过结论转录自任务书 manifest（"全部 36 个新探针本轮实跑到通过"——该 36 为文件数口径，见 defect-probe-map §七）。汇编员本轮**未重跑任何探针**。
- 汇编员本轮实做核对：五份输入读全；35 个探针 + 共享底座 rig.mjs（36 个新文件，`docs/defect-probe-map.md` §七 清单口径）在树存在（`ls probes/`）；BH-01/02/03/04/05+06/09/13/19 共 8 处 path:line 抽查，当前树逐字对得上；probe-bug-bh01/bh20/bh23 与 probe-regress-event-shape/part-echo 文件头实读（BH-20/BH-23 的现场可达性注记、event-shape 探针 delta-2/delta-3 断言编码了 BH-02 待翻转的旧口径——均已写入 fix-queue）。
- HEAD 口径：台账记 01 路 24d9308 / 03 路 82442c2 / 02 路未记；本报告编制时树 HEAD 已到 762be42（docs 交付 chore 提交，runtime/src 无涉）。三路非同快照复测，cross-confirmed 判定=独立审查路径+同一 path:line+同一根因。
- git 工作树注记（manifest 口径，本轮 `git status` 复核一致）：probes/ 新增 36 个文件（35 个探针 + rig.mjs 底座）与 docs/ 全部为未跟踪/未入库状态；3 个 repromats .mjs 的 M 标记为前会话遗留工作树状态（mtime 10:54-10:55 早于本会话首文件 11:30，未触碰）。**未 commit。**
- 严重度口径：高=崩溃/数据错/卡死；中=功能断/契约断/资源慢性病；低=错档/暗口/极低概率窗口。BH-14 为汇编员定级（源未标），BH-20 保留双口径，BH-23 保留 unconfirmed（需真内核取证）。
