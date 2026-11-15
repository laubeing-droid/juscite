# 深挖 Bug 专项 · 针对性复查员 findings（01-recheck）

日期：2026-11-15 · 身份：针对性复查员（端口段 18751-18799；probe-turn-delegate 独占 18901 时段）
对象：runtime/src 12 文件（git HEAD 24d9308，评审修复 348947f 已在树）+ 壳消费端（../juscite-Kun版 out/ 只读取证）+ 产物链
方法：修复点逐个重读代码 → 确定性复现脚本（probes/repromats/recheck/，全部实跑，stub/假内核注入零额度）→ 真内核 1 轮（PASS）
基线注记：开工基线全绿（tsc/probe-health/probe-threads/probe-sse/probe-approvals/probe-deferred-stubs/probe-crash-recovery/check-import-boundary），起点无回归；本轮 tsc 复跑 TSC_OK。

---

## 0. 结论速览

| # | 一句话 | 维度 | 严重度 | 状态 |
|---|---|---|---|---|
| R-01 | IM/定时五通道轮询契约打穿：GET /v1/threads/:id 没有 `turns[]`，壳 waitForAssistantResult 永不收敛 → IM 收不到任何回复、超时后还可能连锁 409 | 契约对表 | 高 | confirmed |
| R-02 | interrupt(discard) 只拒收了 item 落库；迟到 delta/item_completed/usage 事件照常入 events 表 → 被丢弃内容经 SSE（live+重启重放）复活 | 修复质量 | 中 | confirmed |
| R-03 | steer 补发一失败（sidecar 崩溃/重启窗口）即静默清队列 + turn 假 completed，已被接受的 steer 内容无 error 无 failed 地丢失 | 异常路径 | 中 | confirmed |
| R-04 | §11 护栏 trip 的 Promise 竞速三重叠形态（完成先到/挂死硬顶/事件风暴）实测单终态、无未处理拒绝 | 并发时序 | — | cleared |
| R-05 | servedModel 钳制漏了 GET /v1/threads 列表面：存量旧线程列表回显 glm-4-air、单查回 glm-5.3-flash | 修复质量 | 低 | confirmed |
| R-06 | {env:JUSCITE_PROVIDER_API_KEY} 缺失/空串时内核插值为空串、serve 健康（不崩不留字面量）；附带事实：/global/health 无鉴权 401，readiness 全靠 /config/providers 兜底一条腿 | stub 边界 | — | cleared |
| R-07 | stderr 脱敏三正则漏网三形态（env-dump `VAR=`、裸 `hex.secret`、URL `?apikey=`）端到端实测穿透到 turn 失败报文（SSE error 事件可见）；另证 lastError 逐 chunk 覆盖只留最后一段 | 修复质量 | 中 | confirmed |
| R-08 | maxSeqOf cache-once 并发首写：emit 全同步（单事件循环 + better-sqlite3 同步），无交错窗口 | 并发时序 | — | cleared |

C 验收三点 + 真内核 1 轮：见 §3（产物哈希链漂移在案未变；修复标记全在位；62 行底册在位；probe-turn-delegate PASS）。

---

## 1. Findings 全文

### R-01（高 · confirmed）IM/Schedule 轮询契约打穿：GET /v1/threads/:id 缺 `turns[]`

**位置**：`runtime/src/server/http-server.ts:222-236`（GET /v1/threads/:id 返回体）；消费端事实 `../juscite-Kun版/out/main/index.cjs`（只读，`waitForAssistantResult` / `resolveReusableThread` / `threadItems`）。

**消费端代码事实（bundle 取证）**：
- `waitForAssistantResult`（两份拷贝，IM claw 与 Schedule 共用语义）：每 1.5s 轮询 `GET /v1/threads/:id`，`targetTurn = Array.isArray(detail.turns) ? detail.turns.find(t=>t.id===turnId) : undefined`；`if (!targetTurn) continue;`——**找不到 turn 就一直 continue 到 deadline，抛 "Timed out waiting for agent response"**（默认 120s）。超时后 `timedOutTurn` 同样取自 `detail.turns`，取不到就不 interrupt。
- `resolveReusableThread`（IM 复用线程逻辑）：`runningTurns = (Array.isArray(detail.turns)?detail.turns:[]).filter(isRunning)`——恒空 → **永不做"上一 turn 在跑先 interrupt(discard) 换新线程"**（arch01 §8 描述的 IM 复用规则失效）。
- `latestAssistantText$1(detail)` 从 `threadItems(detail)`（读 `detail.turns[].items` 或 `detail.items`）取回帖文本——同样恒空。

**原版契约事实（换核前的参照实现）**：`../juscite-Kun版/juscite/dist/server/routes/threads.js` `getThread()` 返回 `ThreadSchema.parse(hydratedThread)`，其中 `ThreadSchema` 含 **`turns: z.array(TurnSchema).default([])`**（contracts/threads.js），且 hydrate 把 session items 灌进 `turn.items`。即原版详情端点天然携带轮询所需的 turns+items。

**我方现状**：`GET /v1/threads/:id` 返回 `{...ContractThread, model(钳制), status, runningTurnId, latestAssistantText}`——自造了 `latestAssistantText`/`runningTurnId` 便利字段，但壳根本不读这两个名字（bundle grep `latestAssistantText` 仅壳内函数名，`runningTurnId` 零命中）。**turns 数组的缺席让五条 IM 通道 + Schedule 的"取结果"环节整体死路**。

**后果链（推演，基于上述已证事实）**：
1. IM 收到消息 → 建线程/发 turn（正常）→ 轮询永不收敛 → 120s 后报错回通道（"Timed out waiting for agent response"），**真回复永远发不回去**；
2. 超时不 interrupt → runtime 侧 turn 继续跑 → 用户再发消息 → `resolveReusableThread` 看不见 running turn → 复用同线程 → `POST turns` 撞 `409 turn_in_progress`（壳对该码无 IM 专属处理，仅 KNOWN_JUSCITE_CODES 分类）→ 错误回复。
3. GUI 渲染端不受影响（Workbench 走 SSE + `Array.isArray(thread.turns)?...:[]` 容错，getThreadDetail 只用于 fork 视图，容忍空数组）——这解释了为何 HTTP 探针与 GUI 视觉测试全绿而 IM 面全盲。

**为什么三轮测试没抓住**：feature-test 决策 7 把 IM 定为"启动级"（无凭据不初始化，零流量）；probe-threads 只断言我方自设字段。SPEC §2 P0 表对该端点只写"详情（含轮询取结果字段：最近 assistant 文本/状态）"未列字段名——**字段级规格在消费端代码里**（improvement-log 2026-11-15 载荷形状条目自己立的工法，本端点漏套）。

**确定性复现**：`node probes/repromats/recheck/rep-im-poll-shape.mjs 18751`（stub delegate 零额度），实跑输出：

```
detail keys: id,title,status,mode,model,createdAt,updatedAt,latestAssistantText
detail.turns = undefined
[a] detail.turns missing: true (shell targetTurn -> undefined forever)
[b] shell-equivalent poll loop converged: false (polls=221; runtime turn status is actually 'completed')
[c] shell resolveReusableThread sees running turns: 0 (runtime truth: status='completed')
REPRO-CONFIRMED: IM/Schedule poll contract pierced (turns[] absent)
```

（[b] 是与壳逐语义等价的轮询循环：runtime 侧 turn 早已 completed，循环 221 次仍永不收敛。）

**修复方向（供施工方，不动验收标准）**：GET /v1/threads/:id 返回体加 `turns: [...]`（每 turn 至少 `{id,status,error?,items:[...]}`，形状对齐原版 TurnSchema + hydrate 语义）；`latestSeq` 壳未消费可不加。列表端点（GET /v1/threads）不受影响（原版用 ThreadSummarySchema 挑选子集，壳 IM/GUI 均只读列表基本字段）。

---

### R-02（中 · confirmed）discard 后迟到事件穿透：items 拒收了，事件没拒收

**位置**：`runtime/src/delegate/turn-manager.ts:89-94`（emit 无 aborted 守卫）vs `:97`（createItem 有守卫）；`runtime/src/delegate/opencode-delegate.ts:183-364`（onSessionEvent 无差别 emit）。

**修复面回看**：评审 #4（interrupt(discard)）加了 `createItem = item => signal.aborted ? item : store.createItem(item)`——DB items 不复活（本轮实测守卫确实生效）。但真内核在 sessionAbort 后、session.idle 前仍会冲刷 `message.part.updated`（finish 帧带完整累积文本）与 `message.updated(finish=aborted, tokens)`——onSessionEvent 照常走 `input.emit(...)`：`assistant_text_delta`（携带完整 item）、`item_completed`、`usage` 全部经 bus.emit **持久化进 events 表**。

**用户可见后果**：渲染端恰只认 delta 渲染助手气泡（improvement-log 载荷形状条目）——被 discard 的回复文本在 **live SSE** 上继续刷完；客户端断线重连/重启后 `since_seq` 重放又把同一段内容再放一遍。对"打断并丢弃"的语义（IM 换线程前清场）是实质破坏：**丢不干净，且写进永久事件账本**。

**确定性复现**：`node probes/repromats/recheck/rep-discard-late-events.mjs`（真编译产物 TurnManager+OpenCodeDelegate + 假内核客户端注入），实跑输出：

```
turn_aborted seq = 5
late assistant_text_delta with discarded text: 1 [ 'seq6' ]
late item_completed: 1 [ 'seq7' ]
late usage: 1 [ 'seq8' ]
items remaining in turn (expect only user item): [ 'user_message' ]
turn final status = aborted
unhandledRejections: 0
REPRO-CONFIRMED: items 拒收守卫生效，但 delta/item_completed/usage 迟到事件穿透
```

**修复方向**：runTurn 的 `emit` 在 `signal.aborted` 后对业务 kind 直接吞掉（heartbeat 除外不在该路径）；或 delegate 侧 settle 前先摘事件路由。注意别把 `error` 终态误伤——turn 终态事件走 bus 直发不受影响。

---

### R-03（中 · confirmed）steer 补发失败静默丢队列 + turn 假 completed

**位置**：`runtime/src/delegate/opencode-delegate.ts:119-131`（fireSteer 的 catch）。

**修复面回看**：评审 #3 把 steer 从"假成功"改成 delegate 侧队列 + idle 补发——正常路径实证 OK（数数转向实测在案）。但补发那一刻（session 刚 idle、prompt_async 发出）若 sidecar 恰在崩溃/重启窗口（连接拒绝/5xx），catch 分支是：`live.steerQueue = []; live.runInFlight = false; live.settle();`——**清掉全部待补 steer、无 error 事件、无 turn_failed，turn 以 completed 收尾**。HTTP 层此前已对每条 steer 发过 `turn_steered`（用户/壳都以为转向已被接受），内容就此蒸发。注释自述"converge rather than holding the turn"，但收敛成了假成功——与被修掉的"steer 假成功"同类，只是移到了补发失败窗口。

**确定性复现**：`node probes/repromats/recheck/rep-steer-drop.mjs`（假内核第二次 prompt_async 拒绝=模拟崩溃窗口），实跑输出：

```
turn_steered accepted: 2
steer prompt attempts: 1 succeeded: 0 (attempt #1 rejected by fake kernel = crash window; #2 dropped from queue)
error/turn_failed events: 0
final turn status = completed (error = null)
event kinds tail: 1:turn_started 2:item_created 3:turn_steered 4:turn_steered 5:usage 6:turn_completed
REPRO-CONFIRMED: steer 已被接受并广播，但补发失败时静默丢弃、turn 假 completed
```

**修复方向**：补发失败至少发 `error` 事件 + turn 以 failed（或带注记 completed）收敛；可选：失败重试一次（sidecar ensureReady 后重发），重试仍败再降级并具名。

---

### R-04（cleared）护栏 trip 的 Promise 竞速——三重叠形态扛住

**位置**：`runtime/src/delegate/turn-manager.ts:82-148`（trip/guardFailure/Promise.race/finally 清计时器）。

任务书点名的"watchdog 与正常完成同毫秒到达"。分析+实测：
- 微任务语义下 run 与 guardFailure 的 settle 顺序即 race 胜负，无第三态；`run.catch(()=>{})` 兜住输家；finally 清两个计时器。
- **A 完成先到**（turn 在 hardcap 前正常 settle）：status=completed，终态事件恰一个 `turn_completed`，护栏静默让位（合理——turn 真完成了）。
- **B delegate 永挂 + hardcap（3s）**：status=aborted + `turn_aborted` 恰一个 + error 事件（"turn exceeded its 3000ms hard cap (JUSCITE_TURN_HARD_CAP_MS)"）+ 线程解锁（runningTurnOfThread 空）。
- **C 事件风暴**（灌 10050 事件）：status=failed + `turn_failed` 恰一个 + "event count exceeded 10000 - event storm breaker"。
- 全程 `unhandledRejection=0`。

实跑：`node probes/repromats/recheck/rep-guard-race.mjs`（env JUSCITE_TURN_HARD_CAP_MS 模块加载前置），输出 `A=true B=true C=true / RACE-HANDLED`。150s 静默数值未实测（需 ≥150s 挂起，与 improvement-log 记载一致仍欠账），机制经 hardcap 同路径验证。

---

### R-05（低 · confirmed）servedModel 钳制未覆盖列表端点

**位置**：`runtime/src/server/http-server.ts:202-205`（GET /v1/threads 直接 `toContractThread`，`store/db.ts:50-61` 原样透出 DB model）。

修复面回看："thread 创建/单查/turn 三处钳制到 servedModel；旧线程存量 model 值由单查覆盖，无需迁库"——**列表漏了**。渲染端 `threadFromCore`（AppShell bundle）对列表项与详情同样读 `thread.model`，旧线程（修复前建的、DB 里仍是 glm-4.5/glm-4-air 预设 id）在侧栏列表回显遗留 id，点开单查又变 glm-5.3-flash——同一线程两个面不一致。

**确定性复现**：`node probes/repromats/recheck/rep-servedmodel-list.mjs 18753`，实跑输出：

```
created thread model (pinned): glm-5.3-flash
list  model = "glm-4-air"
detail model = "glm-5.3-flash"
REPRO-CONFIRMED: 列表未钳制（旧线程在列表面回显遗留 id），单查已钳制
```

（探针用 runtime/node_modules 的 better-sqlite3 把 DB 行 model 改回遗留 id 模拟存量线程。）

**修复方向**：列表 map 时同样以 servedModel 覆盖 model 字段（一行）；或接受现状但在 improvement-log 补记"列表面不钳制"的具名口径。

---

### R-06（cleared + 两条内核事实）{env:JUSCITE_PROVIDER_API_KEY} 缺失时的内核行为

**位置**：`runtime/src/delegate/opencode-runtime.ts:171-199`（writeConfig 写 `{env:...}`）、`:128-131`（spawn env 注入真值）。

真内核（packaging/out/app-dir/resources/app/bin/opencode.exe，v1.19.5，SHA-256 与 packaging/hashes 基线一致）三形态实测（`node probes/repromats/recheck/rep-env-missing-var.mjs`，零模型调用零额度）：

```
case "absent": healthy=true version=1.19.5 healthNoAuth=401 providersHTTP=200
  stderr(tail): ""            → apiKey shape: <empty string>
case "empty":  healthy=true version=1.19.5 healthNoAuth=401 providersHTTP=200
  stderr(tail): ""            → apiKey shape: <empty string>
case "present": healthy=true … → apiKey shape: <interpolated: env value>
```

**结论（cleared）**：env 缺失/空串时内核不崩、serve 正常起、不留 `{env:...}` 字面量，插值为空串——届时模型调用会在 provider 侧 401（可见失败，非静默）。且本仓 serve-entry 在无 key 时本就落到 stub delegate（`providerReady` 门槛），该窗口实际不可达；风险仅在"壳注入空串 key"类边界，行为已验为可见失败。

**附带事实①（脆弱性注记，低）**：内核 1.19.5 的 `/global/health` **无鉴权返回 401**——`waitReady`（opencode-runtime.ts:208）主探测恒失败，readiness 全靠 `/config/providers` 兜底一条腿（:219-227）；内核若改该端点，启动探测即断。同理 `OpencodeClient.health()`（opencode-client.ts:112-118，无鉴权打 /global/health）恒 401——当前仅 diagnostics 使用，未暴露为 HTTP 路由，无用户面影响。
**附带事实②（内核面安全注记）**：`/config/providers` 响应会把环境注入的第三方 provider key 原样回显（本轮调试亲见本机 MINIMAX_API_KEY 明文出现在载荷里——值不录不入档）。本仓 runtime 未把该端点暴露给壳/渲染端（诊断探针专用），无外泄通道；若未来加代理路由必须先行脱敏。

---

### R-07（中 · confirmed）stderr 脱敏正则的漏网形态（端到端真链路）

**位置**：`runtime/src/delegate/opencode-runtime.ts:29-35`（redact 三正则）；观测出口 `:234`（waitReady 超时报文内嵌 `lastError=`）→ execute 拒绝 → turn failed（error 事件 + turns.error，SSE 可见）。

三正则覆盖：①JSON `"api_key":"…"` 族 ②`sk-/key-/token_-` 前缀 ③`Bearer …`。**漏网形态（端到端实测穿透）**：
- `JUSCITE_PROVIDER_API_KEY=BARESHAPE…`（env-dump 赋值形态，无引号无前缀）
- 裸智谱风格 key `0123456789abcdef.zhipushape…`（hex.secret，无任何前缀载体）
- `…?apikey=URLSHAPE…`（URL 查询串形态）

**复现机制（全部走真生产代码）**：把假内核脚本预埋为 `<dataDir>/opencode-runtime/config/serve`（sidecar spawn 的 `node serve` 主模块解析先试 cwd 精确文件名）+ `JUSCITE_OPENCODE_BIN=<node.exe>`——假内核开局向 stderr 吐 marker 且 /global/health 恒 healthy:false，waitReady 30s 超时，marker 经 redact 进 turn 失败报文。实跑输出（marker 全合成，无真凭据）：

```
LEAKED   VAR=BAREVALUE env-dump (predicted leak)
LEAKED   bare hex.secret key (predicted leak)
LEAKED   ?apikey=URL query (predicted leak)
---- turn error message (tail) ----
opencode sidecar not ready within 30000ms; lastError=KEY=BARESHAPEaaaaaaaaaaaaaaaaaaaa12
key 0123456789abcdef.zhipushape1234
?apikey=URLSHAPEaaaaaaaaaaaaaaaa12
REPRO-CONFIRMED(集A): 3 个凭据形态穿透脱敏正则
```

对照组（集B）：`"api_key":"…"`/`Bearer …`/`sk-…` 三形态全部 `[redacted]` 命中——正则本身工作正常，只是覆盖面有洞。

**定界（诚实口径）**：opencode 1.19.5 内核自身会不会以漏网形态向 stderr 吐 key，本轮未证得（unconfirmed in-vivo）；已证的是**只要它吐，就漏**，且泄漏出口是用户可见的 error 事件。另证一个诊断损耗事实：`lastError` 逐 chunk 整体覆盖（`opencode-runtime.ts:141` 只留最后一个 stderr chunk）——内核先吐关键行再吐例行日志时关键行已丢失（诊断性问题，非性能）。

**修复方向**：redact 增补三条：`/(?:api_?key|apikey|token|secret)[=:]\s*[^\s"',]{8,}/gi`、URL 查询串键值对 `/(?:api_?key|apikey|token)=([^&\s"]{8,})/gi`、智谱形态 `/\b[0-9a-f]{16}\.[A-Za-z0-9]{16,}\b/g`；lastError 改滚动追加（`+=` + 尾部截断）。

---

### R-08（cleared）maxSeqOf cache-once 的"多线程并发首写"

**位置**：`runtime/src/server/events.ts:59-74`（nextSeq：cache miss → maxSeqOf → set → +1）。

逐行核：`nextSeq` 从读 cache/读库到写 cache **全程同步**（Node 单事件循环 + better-sqlite3 同步 API），两个并发 HTTP 首写不可能交错在"读库"与"写 cache"之间——不存在丢水位窗口。心跳帧与业务 emit 同理（都走同一同步段）。跨进程共享库的前提不成立（壳单实例 spawn；探针各自临时目录）。cleared，无需探针。

---

## 2. B 任务：14 项欠账 stub 的边界打穿结果

清单口径：docs/feature-test-report-0.2.0.md §4-E-7（A3/A4/A8/A9/B2/B3/B4/B6/D3/F2/G1/K1/K3/L5）。本轮逐一核对"真实流量会不会打穿"：

| 项 | 打穿结论 | 证据 |
|---|---|---|
| **A4**（fork/goal/todos/compact/resume-thread=501） | **不崩不重试，具名失败**：渲染端 forkThread 等全走 `runtimeRequest + runtimeErrorToError` 包装，501 → 抛 Error 进 UI 错误面（无崩溃循环、无静默） | bundle `forkThread`（readRuntimeError/readRuntimeJson 包装族）；runtime stub501 返回 `{code:'not_implemented',message}` 与 SPEC §2 错误体一致 |
| **A3**（多模型切换不存在） | 打穿面=无调用方破坏：runtime 单服务模型设计在案（improvement-log servedModel 条）；渲染端模型选择经壳 `upstream:models` IPC → **壳直连上游 `/v1/models`（外部 HTTP），不经 runtime**——K1 的"runtime 缺端点导致端到端不通"说法不成立 | bundle `fetchModelsForEndpoint`（upstreamOpenAiModelsUrl 直连）；见 K1 行 |
| **A8/A9/B3**（子代理/计划模式/GUI 本地工具） | 无渲染端崩溃面：这些功能的事件 kind/端点在渲染端消费是"缺失容忍"型（不存在的 kind 不触发分支）；无打穿 | bundle 事件 switch 族容错 + R-01 探针同型取证 |
| **B2**（PreToolUse/PostToolUse hooks 语义） | 白名单模式在位（fail-closed），hooks 语义缺失已具名于 feature-test；无边界打穿新事实 | improvement-log 评审 #2 + probe-approvals 基线 |
| **B4**（tool_catalog_changed 零实现） | 事件缺失型，渲染端无此帧即无动作——不打穿，只欠账 | SPEC §3 P1 kind 表 vs http-server/delegate 无 emit（代码事实） |
| **B6**（onUpdate 流式部分输出） | 同上：无帧无消费，不打穿 | 同上 |
| **D3**（技能注入） | `/v1/skills` 501 → 渲染端技能页走同一错误包装（同 A4 结论）；真实技能注入面未施工在案 | bundle JUSCITE_SKILLS_PATH + 同包装族 |
| **F2**（learning-iteration 启动 ERROR） | 在案且收敛：壳侧 learning-iteration 失败后 retryCount 上限 2、写失败记录，**有界重试非无限刷屏**；错误根因（knowledge/* 501）随 C2 施工收敛 | bundle 学习迭代失败分支（retryCount=min(2,…)）+ feature-test E-6 |
| **G1**（pipeline.py NameError） | **缺陷仍在**（本轮复验）：packaging 树 `resources/document/pipeline.py` 仍只有 `import shutil` 等而无 `import json`，:152/:187 两处 `json.dumps` → Step 5 NameError。资源树固有缺陷（换核零影响面），修复需重建哈希基线 | 本轮 grep+sed 实读 packaging/out/app-dir/resources/document/pipeline.py |
| **K1**（上游模型列表） | **清单口径建议勘误（spec-erratum-candidate 性质，报业主）**：模型列表是壳→上游直连，runtime 从不在链路上；"runtime 未暴露端点→端到端不通"的表述与消费端事实不符 | bundle fetchUpstreamModels→fetchModels 直连取证 |
| **K3**（账号模式） | 维持人工项（需真实 ChatGPT 账号 + 业主对"是否保留"的裁定）；serve-entry 接受 `--auth-mode` 但无 chatgpt 登录流程——现状如实 | feature-test §5-4 原口径 |
| **L5**（壳 watchdog 复活） | 维持 E-1 业主裁定项；本轮补充壳侧代码事实：watchdog（15s×3 失败）只**杀**挂死子进程（"killing hung process so it can restart on the same port"），重启由 `ensureRuntime` 惰性触发——**子进程被外部杀死（exit code 1）不在 watchdog 的处置分支内**，与 153s 零复活实测互洽，倾向"壳为按需拉起设计、清单预期过强"的勘误方向 | bundle watchdog 段 + startJusciteChild 惰性 startJusciteChildOnce |
| **IM 五通道 P0 端点形状** | **打穿= R-01（高）**：40 端点形状核对中，turns/interrupt/steer/建线程/改名的请求侧形状全部对上（IM turn body `{prompt,mode,displayText?,model?}` 无 attachments，runtime 全收；404→重建线程语义 runtime 返回 not_found 404 对上）；唯一断点=详情端点缺 `turns[]`（响应侧） | §1 R-01 全文 |

---

## 3. C 任务：三验收点复验 + 真内核 1 轮（全部本轮实跑）

### ① 交付物在位与完整性（产物哈希链）

`packaging/out/dist/` 两产物在位，本轮 SHA-256 实测（Get-FileHash）：

| 产物 | 本轮实测 | docs/VERIFICATION.md（r2 记录） | docs/feature-test-report §0（上轮实测） | 判定 |
|---|---|---|---|---|
| Juscite-Setup-0.2.0-x64.exe | `00da15e4…d50d6d`（398,960,951 B） | `a9544e43…9a5e`（398,959,057 B） | `00da15e4…d6d` | **≠VERIFICATION，=feature-test 实测**（漂移未再变化） |
| Juscite-0.2.0-win-x64.zip | `a737f83f…5635`（525,976,379 B） | `c7f95e0e…f8b6`（525,974,231 B） | `a737f83f…5635` | 同上 |

- 即 E-3（第三版未入档树）维持原状：仓内产物与 r2 交付正本哈希不一致、与 feature-test 上轮实测逐字一致（自 2026-11-15 02:19 重打包后未再变动）。**业主裁定项，本轮不新增结论，只证明漂移停止。**
- `packaging/out/app-dir/resources/app/bin/opencode.exe`：`d7b47338…a3fa` = `packaging/hashes/opencode.exe.sha256` 基线 ✓（SPEC §10 记录值亦同）。

### ② 评审修复在树内核验（grep 修复标记）

本轮实跑 grep 计数（runtime/src，dist 同步在位）：`HARD_CAP_MS`=4（log 记 4 ✓）、`steerQueue`=8（记 8 ✓）、`fireSteer`=3、`deleteTurnItemsExcept`=3（src 含接口声明+实现+注释；dist 实现+调用各 1）、`restrictedTools`=5、`JUSCITE_TURN_HARD_CAP_MS`=2、`{env:JUSCITE_PROVIDER_API_KEY}`=3、`servedModel`=6、`JUSCITE_HOST`=1、`toolIds`=2、boot 清扫 `recovered`=3——**处置清单 15 组的标记全部在树，与 improvement-log 记账对得上**。

### ③ 62 行底册在位

`docs/feature-checklist.md` 行首 `^\| [A-M][0-9]` 计数 = **62**（58 功能行 + M 节 4 条）✓，与 feature-test 报告口径一致。

### ④ 真内核链路 1 轮（port 18901 独占时段，实跑）

```
node probes/probe-turn-delegate.mjs
provider baseURL: https://open.bigmodel.cn/api/coding/paas/v4 | model: glm-5.3-flash | key: present(49 chars, redacted)
handshake OK … delegate=opencode
event kinds: thread_created -> turn_started -> item_created -> assistant_text_delta -> assistant_reasoning_delta -> item_completed -> usage -> turn_completed
assistant reply: "收到"
PASS
```

真内核链路活着（本轮恰好 1 轮额度，未超 ≤2 封顶）。

---

## 4. 复现脚本清单（probes/repromats/recheck/，全部本轮实跑）

| 脚本 | 用途 | 依赖 |
|---|---|---|
| `harness.mjs` | 真编译产物 TurnManager/OpenCodeDelegate 的注入式驱动台（假内核客户端） | runtime/dist |
| `rep-im-poll-shape.mjs` | R-01：IM 轮询契约打穿 | spawn runtime(stub)，端口 18751 |
| `rep-discard-late-events.mjs` | R-02：discard 迟到事件穿透 | harness，零额度 |
| `rep-steer-drop.mjs` | R-03：steer 补发失败静默丢弃 | harness，零额度 |
| `rep-guard-race.mjs` | R-04：护栏竞速三形态 | harness，零额度 |
| `rep-servedmodel-list.mjs` | R-05：列表端点未钳制 | spawn runtime(stub)，端口 18753 + better-sqlite3 |
| `rep-env-missing-var.mjs` | R-06：{env:} 缺失内核行为（真内核 serve，零模型调用） | packaging 树 opencode.exe |
| `rep-redact-leak.mjs` + `serve-fake-kernel.js` | R-07：脱敏漏网形态端到端 | spawn runtime + 假内核预埋，端口 18757/18758 |

---

## 5. 工法卡素材建议（3-5 条）

1. **"启动级通过"的通道类功能，其取数协议要在消费端逐字段对表**——IM/定时五通道全部死于一个响应字段（`turns[]`）缺席，而 GUI/探针全绿三轮。凡"决策只测启动不报错"的通道，至少补一发"消费端轮询循环逐语义等价回放"的哑流量探针（像 rep-im-poll-shape 那样把壳的循环抄进探针），否则启动级=零覆盖。
2. **丢弃/撤销类操作的守卫要盖全两条写出路**（DB 行 + 事件流）：只挡 item 落库不挡事件 emit，等于"删了账本没删广播"——重放路径会把丢弃的内容原样送回。审查清单模板加一行：该操作后有哪几条数据还会继续流出？
3. **排队补发类机制（steer/重试/缓冲）的失败分支要和成功分支同权测试**：队列在"补发瞬间目标不可达"窗口的行为（丢？重试？报错？假成功？）是最容易漏的异常路径；假内核客户端注入（constructor seam）让这种窗口变得确定性可造，值得固化为探针标配。
4. **脱敏/巡检正则要按"本产品凭据的真实形状"建阳性集**：智谱 key 是 `hex.secret` 无前缀形态，通用 `sk-` 前缀正则对它天生失明——凭据落产品的第一件事是把 key 形状写进脱敏正则的测试集（集A/集B 对照探针即模板）。
5. **内核/sidecar 契约的"兜底腿"要显式记账**：readiness 靠 /config/providers 兜底（/global/health 无鉴权 401）这类单腿依赖，升级内核时是第一断点——在 spec 或代码注释里点名"哪条是主腿哪条是兜底"，比让下一个人重新踩一遍便宜得多。
