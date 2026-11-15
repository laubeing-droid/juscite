# 02 · 分层递归抽查 findings（入口 → 服务 → 委托）

> 审查员：分层递归抽查员（bug-hunt 2026-11-15）。基线注记：起点全绿
> （tsc TSC_OK；probe-health/threads/sse/approvals/deferred-stubs/crash-recovery/
> check-import-boundary 全 PASS，2026-11-15 深夜基线），本路所有 finding 均为
> 本次会话新发现，非起点回归。
>
> 方法：stub 优先（子进程 env `JUSCITE_DELEGATE=stub`）+ mock sidecar/client
> 进程内驱动真实 dist 模块；真 opencode.exe 仅用于 spawn/kill 类异常路径
> （bogus API key，内核 provider 调用 401，**零智谱配额消耗**；本路真内核
> 对话轮数 = 0）。全部复现脚本在 `probes/repromats/layers/`，每个 finding
> 标注了脚本名与实跑输出。

## 总览

| 编号 | 一句话 | 层 | 严重度 | 状态 |
|---|---|---|---|---|
| F-L1 | 畸形 JSON / 超 64MB body → 500 internal_error（应为 400 validation_error） | 入口 | 低 | confirmed |
| F-L2 | 路径参数坏百分号编码（%zz）→ 500 URI malformed | 入口 | 低 | confirmed |
| F-L3 | arch01 清单里的 DELETE 动词（todos/review/knowledge）→ 400 method not allowed 而非具名 501 stub | 入口 | 低 | confirmed |
| F-S1 | events 表一行坏 payload → 该线程 SSE 流 0 帧即死 + 全 runtime /v1/usage 500，无自愈 | 服务 | 中 | confirmed |
| F-S2 | 双进程共享 dataDir（壳端口 fallback 可达）→ 旧进程 turn 全部 500 UNIQUE constraint，直至重启 | 服务 | 中 | confirmed |
| F-D1 | sidecar 预热窗口内 interrupt：prompt 照发内核（耗真额度）、无任何 abort、幽灵事件流入已中止 turn | 委托 | 中 | confirmed |
| F-D2 | steer 补发交换不带 restrictedTools（白名单缺口：webfetch/task 等在 steer 交换中放行） | 委托 | 中 | confirmed |
| F-D3 | sidecar 中途死亡后 live 条目/handler 永久滞留；同线程下一 turn 的事件被重复发射到已中止 turn | 委托 | 中 | confirmed |
| F-D4 | sidecar 重启后 OpencodeClient 端点陈旧（reset() 无人调用）→ 后续所有 turn 失败直至 runtime 重启 | 委托 | 中 | confirmed |
| F-D5 | steerBuffer 孤儿条目无清扫（execute-finally→finishTurn 窗口） | 委托 | 低 | confirmed |
| F-U1 | message.part.updated 映射不区分 p.info.role，用户回显 part 的后续帧可能污染 assistant 气泡 | 委托 | 低 | unconfirmed（需真内核） |

清白项（推演/实测被代码扛住，同样是成果）：§清白 1-10。

---

## F-L1（confirmed，低）畸形/超限请求体 → 500 而非 validation_error

- **位置**：`runtime/src/server/router.ts:55-65`（readJsonBody 直接 `JSON.parse`、
  `throw new Error('body too large')`，两者都无 `code`）→ `runtime/src/server/http-server.ts:111-122`
  （catch 里无 code 一律 500 internal_error）。
- **复现**：`node probes/repromats/layers/probe-entry-edge.mjs`（C1/C2 节）。
- **实跑输出**：
  - `malformedJson: {"status":500, "code":"internal_error","message":"Unexpected end of JSON input"}`
  - `oversizedBody: {"status":500,"body":"{\"code\":\"internal_error\",\"message\":\"body too large\"}","ms":183}`
  - `aliveAfterOversized: 200`（服务不死，好的一面）。
- **为什么算缺陷**：SPEC §2 错误纪律给了 17 个稳定码，`validation_error` 正是
  这类输入错误的归宿；500 internal_error 会污染"内部错误"信号（壳/监控把
  客户端垃圾输入当服务故障统计）。shell 渲染器代理对 4xx（除 408/429）立即
  终止、5xx 走重试类语义——错档会改变壳侧行为。
- **影响面**：壳自身不发垃圾 body，触发需调用方 bug 或恶意输入；功能无损。
- **修法建议（一行级）**：readJsonBody 抛 `Object.assign(err,{code:'validation_error'})`
  或在 http-server catch 里对 `SyntaxError`/body-too-large 映射 400。

## F-L2（confirmed，低）坏百分号编码的路径参数 → 500

- **位置**：`runtime/src/server/http-server.ts:87`（SSE 分支 `decodeURIComponent(sseMatch[1])`）
  与 `runtime/src/server/router.ts:44`（resolve 内 `decodeURIComponent(actual)`）；
  `%zz` 抛 URIError → 外层 catch → 500。
- **复现**：同 F-L1 脚本（C5 节）。
- **实跑输出**：`badPercentRoute/badPercentSse: {"status":500,"code":"internal_error","message":"URI malformed"}`。
  对照：真正未知的路由返回 404 `no route /v1/nope`（形状正确）；裸垃圾请求行
  由 Node 解析层直接 400（`rawSocketGarbage: HTTP/1.1 400 Bad Request`）。
- **影响面**：畸形 URL 属客户端 bug 面；正确档位应为 404/400。低。

## F-L3（confirmed，低）arch01 端点清单的 DELETE 动词落到 400 而非具名 501

- **位置**：`runtime/src/server/http-server.ts:336-373`（stub 注册表没有
  `DELETE /v1/threads/:id/todos`、`DELETE /v1/threads/:id/review`、`DELETE /v1/knowledge/*`）；
  router 对"路径命中但方法未注册"返回 `'method_mismatch'` → http-server.ts:103-106
  → 400 validation_error "method not allowed for this route"。
- **三方对表事实**（SPEC §2 P1/P2 表 + arch01 §1.4 壳白名单 + 实测 54 条路由
  全扫，见 probe-entry-edge.mjs D 节）：其余全部清单端点要么真实现（10 条）
  要么具名 501（41 条）——**只有这 3 个 DELETE 动词错档**。另注意
  `GET /v1/attachments/diagnostics` 被 `/v1/attachments/:id` 吞参命中（返回
  501 但 message 是 "attachment meta"，语义错位，与 arch01 的独立端点不一致）。
- **实跑输出**（节选）：`DELETE /v1/threads/:id/todos -> 400/validation_error "method not allowed"`、
  `DELETE /v1/threads/:id/review -> 400/validation_error`、`DELETE /v1/knowledge/file -> 400/validation_error`。
- **为什么算缺陷**：http-server.ts:330-334 自己声明的纪律是"every unimplemented
  route answers 501 not_implemented so callers never see a bare 404"——壳 IPC
  白名单（arch01 index.cjs:12577）放行 DELETE todos/review，渲染器真调时会
  拿到 400 "method not allowed"（比 404 更迷惑：暗示"这个路由存在但不许删"）。
- **影响面**：当前渲染器是否真调这些 DELETE 未证实（bundle 未反查）；
  预防性缺陷，低。

## F-S1（confirmed，中）一行坏 event payload 毒死整线程 SSE + 全局 usage

- **位置**：`runtime/src/store/db.ts:253-257`（eventsSince 对每行
  `JSON.parse` 无守卫）与 `db.ts:262-269`（usageEvents 同样裸 parse）；
  `runtime/src/server/http-server.ts:140-143`——**先 initSseResponse（表头已发）
  再整批 map**，任何一行解析抛错时一帧都没写过。
- **构造**：正常完成一轮 turn 后 SIGKILL runtime，直写
  `INSERT INTO events (thread_id, seq, kind, payload, created_at) VALUES (th, 90000, 'usage', 'not-json{', 0)`，
  再启动 runtime（复现脚本内嵌于 probe-service-edge.mjs G 节 + 独立验证轮）。
- **实跑输出**（独立验证轮，逐字）：
  - `SSE status: 200 | closed: true | frames: 0 | bytes: 0`——连接以 200 开、
    **零字节**即断（先写表头后解析，好帧也一并陪葬）；
  - `usage: {"status":500,"code":"internal_error","message":"Unexpected token 'o', \"not-json{\" is not valid JSON"}`——
    一行坏 usage 行让**全 runtime**的 /v1/usage 死掉；
  - `thread-detail-ok: 200`、`other-thread-turn-ok: 200`——其余功能不受影响，
    新 turn 事件 seq 从坏行水位（90001）之后继续，无 PK 冲突。
- **后果链**：壳 SSE 代理（arch01 §1.4：首包 15s 超时、重连退避 750ms→5s、
  最多 60 次）会对该线程空转重连 60 次后推 `runtime:sse-error`——该线程界面
  永久无事件，且修复只能人工开库删行。坏行来源=外部写库/磁盘损坏（appendEvent
  本身是单条原子 INSERT，kill -9 造不出半行），属异常路径防御缺口而非日常路径。
- **修法建议**：eventsSince/usageEvents 逐行 try/catch 跳过坏行（或惰性
  parse+淘汰），SSE 分支先探一行再发表头。

## F-S2（confirmed，中）双进程共享 dataDir → seq 水位各自缓存 → UNIQUE 冲突风暴

- **位置**：`runtime/src/server/events.ts:59-74`（seqCache 进程内 cache-once，
  不感知并发写者）+ `runtime/src/cli/serve-entry.ts:77-79`（openStore 无
  单实例锁/文件锁）。
- **可达路径**：壳 watchdog 杀旧 runtime 失败/竞态（SIGTERM→4s SIGKILL 窗口）
  或 `reclaimJuscitePort` 失败走 fallback 端口——旧进程仍占 8899、新进程绑
  8899+N，**同一 userData dataDir**，两进程同时活。
- **复现**：`node probes/repromats/layers/probe-dual-process.mjs`（同 dataDir、
  18840/18841 双进程、同线程交替发 turn）。
- **实跑输出**（逐字）：
  - `turn1ViaA: completed`、`turn2ViaB: completed`（B 首发时从共享库恢复水位，无冲突）；
  - `turn3ViaA: {"startStatus":500,"startBody":{"code":"internal_error","message":"UNIQUE constraint failed: events.thread_id, events.seq"}}`——
    **与已修档案「runtime 重启后 seq 水位不复位」完全同形的报文**，但触发面
    是新的（双活进程而非重启残留）；
  - `aftermath: aNextTurn 500 (internal_error) / bNextTurn 200 / aHealthy 200 / bHealthy 200`——
    A 进程从此每个 turn 都 500（缓存永久陈旧），B 正常；turn 行收敛 failed
    （finishTurn 先 updateTurn 再 emit），线程不锁死。
- **与档案关系**：已修条目「seq 水位」的修复（maxSeqOf + cache-once）对
  单进程重启成立（本路 f_restartWatermark 复验 PASS）；本条是**修复未覆盖的
  相邻路径**（多写者），非修复回归。
- **修法建议**：appendEvent 捕获 UNIQUE 冲突时从 maxSeqOf 重试一次（自愈），
  或 openStore 加 dataDir 单实例探针。

## F-D1（confirmed，中）sidecar 预热窗口 interrupt：prompt 照发 + 无 abort + 幽灵事件

- **位置**：`runtime/src/delegate/opencode-delegate.ts:49-116`——execute 在
  `await this.sidecar.ensureReady()`（冷启动可达数秒~30s）前后**从不检查
  `input.signal.aborted`**；abort 监听器（:98）注册在 sessionCreate 之后，
  而对已 aborted 的 signal 追加 listener **不会触发**（DOM 语义：abort 事件
  只通知注册时点之前的监听器）→ 预热期 interrupt 的 abort 永远到不了内核；
  `interruptTurn` 里 `delegate.abort(turn)`（turn-manager.ts:199）此时
  `this.live` 还没有该 turn → no-op。
- **复现**：`node probes/repromats/layers/probe-delegate-mock.mjs`（D-01 节；
  mock sidecar ensureReady 延时 400ms，TurnManager+EventBus+Store 全真实 dist）。
- **实跑输出**（逐字）：
  ```json
  "d01_warmupInterrupt": {
    "promptFiredAfterAbort": 1,          ← abort 之后 prompt_async 仍然发出
    "promptText": "warmup prompt",
    "abortCallsTotal": 0,                ← 内核从未收到任何 abort
    "ghostEventsAfterAbort": ["item_created","assistant_text_delta","assistant_text_delta","item_completed","usage"],
    "finalTurnStatus": "aborted",        ← 状态机不复活（好的一面）
    "itemsPersisted": ["user_message"],  ← createItem 的 aborted 守卫生效，items 干净
    "liveEntriesLeft": 0, "handlersLeft": 0
  }
  ```
- **真内核后果**（本层证据之外的推演，标注为推论）：被中止的对话仍会把完整
  prompt 发给智谱端点（**烧真配额**）；内核回复流回来后以已中止 turn 的名义
  发出 item_created/assistant_text_delta/item_completed/usage 并**持久化进
  events 表**（bus.emit→appendEvent 无 aborted 守卫）——重放时永远能看到
  "中止之后还冒出一段完整回复"，渲染器按 delta 画气泡 → 幽灵气泡。
- **与档案关系**：新发现（improvement-log 的 interrupt(discard) 修复覆盖的是
  运行中 turn 的迟到写入竞态，未覆盖预热窗口）。
- **修法建议**：execute 在 ensureReady/ensurePump/sessionCreate/prompt_async
  四步之间各插 `if (input.signal.aborted) return`；emit 闭包加 aborted 拒发
  （与 createItem 守卫对称）。

## F-D2（confirmed，中）steer 补发交换不带 restrictedTools——白名单缺口

- **位置**：`runtime/src/delegate/opencode-delegate.ts:119-131`（fireSteer 调
  `sessionPromptAsync(live.sessionId, text)` 两参，不传 tools）对照
  :109（首发 `await this.restrictedTools()`）。
- **复现**：probe-delegate-mock.mjs D-02 节（真实 dist delegate + mock client
  记录每次 prompt_async 的实参）。
- **实跑输出**（逐字）：
  ```json
  "promptCalls": [ { "text": "main prompt", "hasTools": true },
                   { "text": "steer text", "hasTools": false } ]
  ```
- **后果**：opencode.json 静态层只禁 bash/edit/write/apply_patch
  （opencode-runtime.ts:178）；per-request 全关映射（含 webfetch/websearch/task
  等）只在首发 prompt 生效。**steer 交换期间内核工具面回到 config 默认**——
  webfetch/websearch/task/read/grep 等全部可用，与 SPEC §5/§6
  "deny-by-default + 法律白名单"的口径不符。 steer 内容本身也来自用户，
  被引导成调用工具的回复不经白名单门。
- **与档案关系**：已修条目「steer 假成功（runtime 侧队列 + idle 补发）」实现
  的**残留缺口**（补发路径没有复用白名单逻辑）。
- **修法建议**：LiveTurn 缓存首发算好的 restrictedTools，fireSteer 三参透传。

## F-D3（confirmed，中）sidecar 死亡后 live 条目滞留：泄漏 + 下一 turn 事件重复发射

- **位置**：`runtime/src/delegate/opencode-delegate.ts:110-115`——execute
  `await settled` 无超时兜底；turn-manager 的护栏（hardcap/silence）只收敛
  turn 行，**不会 settle execute**。sidecar 中途死亡（kill -9 / crash）时
  终态事件永不到达：execute 永挂 → finally 永不执行 → `this.live` 条目 +
  `client.onEvent` handler 永久滞留。
- **复现**：probe-delegate-mock.mjs D-03 节（mock client 的 prompt_async 正常
  resolve 但事件永不到达；`JUSCITE_TURN_HARD_CAP_MS=4000` 收敛 turn 行）。
- **实跑输出**（逐字）：
  ```json
  "afterHardcap": { "t1Status": "aborted", "threadUnlocked": true,
                    "liveEntries": 1, "handlers": 1 },
  "afterSecondTurn": {
    "secondStatus": "completed",
    "duplicateEventsForStaleTurn": ["item_created","assistant_text_delta","usage"],
    "staleTurnItemPersistence": ["user_message"],
    "liveEntries": 0, "handlers": 0
  }
  ```
- **两层危害**：
  1. **滞留泄漏**：每个"事件流断了"的 turn 留一个 live 条目 + 一个 pump
     handler（含 textParts/reasoningParts/toolItems Map 与 input 闭包），
     线程不再复用则持有到进程退出（只增不减）。
  2. **重复发射**：同线程下一 turn 复用存储的 sessionId（store.getThreadSession），
     其内核事件同时通过滞留 handler 命中旧 turn 的 onSessionEvent——同一条
     回复被以**两个 turnId 各发一遍**（`duplicateEventsForStaleTurn` 实证：
     item_created/assistant_text_delta/usage 重复）。渲染器对 aborted turn 的
     delta 照画 → 双气泡。items 侧因 createItem 的 aborted 守卫未重复落库
     （`staleTurnItemPersistence` 只有 user_message）。
  3. 顺带：下一 turn 的 idle 会让滞留 execute settle（输出里 liveEntries 归 0
     的原因）——泄漏按"每死一次 sidecar 漏一个，下次同线程使用时清一个"收敛，
     但重复发射发生在清理之前。
- **配套实测（真 opencode.exe，零配额）**：`probe-sidecar-kill.mjs`——
  mid-turn kill sidecar 后 runtime 健康（`runtimeHealthyAfterSidecarKill: 200`）、
  短窗口内 turn 仍 running、无崩溃日志；新线程 turn 触发 sidecar 重生
  （`sidecarRevivedForNewTurn: [52840,13416]`，两个 PID 的进程拓扑未深究）。
  该 turn 的最终收敛走 ensureReady 30s 超时或 150s 静默护栏（均收敛为 failed，
  机制与 L-02 b hardcap 同一 finishTurn 路径）；kill 点早于就绪探测完成时
  client 尚未建（见 F-D4 对照面），故该脚本不触发 F-D4。
- **与档案关系**：新发现。护栏修复（improvement-log §11 条目）保住了"turn
  行不锁死"，但没保住 execute 生命周期。
- **修法建议**：trip()/interrupt 路径在 finishTurn 后调 `live.settle()`（或
  execute.race 一个 abort promise），让 finally 走到。

## F-D4（confirmed，中）sidecar 重启后 OpencodeClient 端点陈旧——重启后所有 turn 失败

- **位置**：`runtime/src/delegate/opencode-client.ts:24-36`——`sdk()` 只在
  `!this.client` 时用**当下** endpoint 建客户端，之后永远复用缓存；
  `reset()`（:38-44，注释自述 "call after sidecar restart"）**全仓无人调用**
  （grep 仅定义处）。sidecar 每次重生换端口+换密码
  （opencode-runtime.ts:112-113 freePort+randomBytes）→ 缓存客户端指向死端口。
- **复现（进程内直测，确定性）**：真实 OpencodeSidecar+OpencodeClient（dist）
  + 真 opencode.exe（bogus key，零配额）：
  ```
  endpoint#1: 56057 ; session via #1 ok: true      ← client#1 已建且可用
  （kill sidecar 进程 → ensureReady 重生）
  endpoint#2: 55581 | same as #1: false | same password: false
  sessionCreate after restart FAILED -> TypeError: fetch failed   ← 仍打 #1 死端口
  opencode procs left: (none)
  ```
- **对照面（端到端，bogus key）**：HTTP 层 runtime 的 turn 拉起 sidecar 后立刻
  kill，再发 turn——此场景杀点落在就绪探测完成**之前**，client 尚未针对 #1
  创建，重生后首次 sdk() 用的是新端点 → turn 正常失败于 provider 401
  （kernel 转述）。即：**只有"client 已对死 sidecar 建立过"才触发本缺陷**
  （sidecar 在至少一次成功 API/SSE 调用之后死亡——真实 crash 的常态）。
- **后果**：一次 sidecar crash（OOM/config 错/被杀）后，**该 runtime 进程的
  所有后续 turn 全部失败**直至壳重启 runtime——/health 一直 200，壳 watchdog
  不会介入（无自愈）。pump 还会每 1s 对死端口重连（client.ts:75-79 无退避
  上限，量级无害但永不恢复）。
- **与档案关系**：新发现（sidecar 生命周期修复面只做了 spawn/就绪/脱敏，
  没做重启后的客户端跟随）。
- **修法建议**：OpencodeSidecar exit 处回调注入 client.reset()，或 sdk() 缓存
  endpoint 端口/密码、不一致时重建。

## F-D5（confirmed，低）steerBuffer 孤儿条目无清扫

- **位置**：`runtime/src/delegate/opencode-delegate.ts:143-150`——turn 不在
  live（execute 的 finally 已跑、finishTurn 未跑的窗口，或 warmup 中）时
  steer 进 steerBuffer；清理只在 execute 的 finally（:114）。execute 结束后
  到达的 steer 永远滞留。
- **复现**：probe-delegate-mock.mjs D-05 节：turn completed 后直接
  `delegate.steer(turnRow, {text})` → `steerBufferEntries: 1`，500ms 后仍在。
- **量级**：每条一段文本；真实窗口为 execute-resolve→finishTurn 的同一 tick
  内（TurnManager 在 running 态才会放行 steer），触发概率极低。低。

## F-U1（unconfirmed，需真内核）part 映射不区分 p.info.role

- **位置**：`runtime/src/delegate/opencode-delegate.ts:187-231`——`message.part.updated`
  分支只看 `part.type`，不看事件 `info.role`。已修档案「内核 text part 回显
  用户原文」用 *创建帧全等守卫*（seed===input.prompt→''）+ partID 隔离挡住了
  **首帧**回显；但若用户回显 part 在创建后还有**后续帧**（增量/完成帧），
  :217 `item.text = String(part.text ?? '')` 会把用户原文整段写进 assistant
  条目并以 assistant_text_delta 发出。
- **为何止步 unconfirmed**：1.19.5 的用户回显 part 是否发后续帧需要真内核
  流取证（本路真内核轮数=0 的纪律）；mock 可以构造该序列证伪守卫，但构造
  的序列是否真实存在未知，按证据纪律不冒充 confirmed。
- **验证口径（留给真内核轮）**：真 key 会话发一条消息，抓全局 /event 原始流，
  检查 role=user 的 message 的 part.updated 帧数；>1 帧即坐实。

---

## 清白项（推演被代码/实测扛住）

1. **spawn 契约（入口层）**：JUSCITE_HOST=127.0.0.3 绑定生效且其他 loopback
   拒绝（`healthOnBoundHost: 200 / healthOnOtherLoopbackRefused: true`）；
   端口冲突 220ms 内带 EADDRINUSE stderr 退出（`portConflictExited: true`）；
   SSE 端点 401 语义与正文精确匹配（`sseNoAuth: 401 "bearer token required"`）。
   复现：probe-entry-edge.mjs A/B/C7。
2. **路由三方对**：SPEC §2 P0/P1/P2 + arch01 §1.4 共 54 条 method+path 全扫，
   除 F-L3 的 3 个 DELETE 外全部命中（10 真实现 + 41 具名 501 + 3 个
   turn-路径 not_found 属实）；未知路由 404 形状统一。复现：probe-entry-edge.mjs D。
3. **空 body/缺 prompt 的 validation**：既有线程上 `POST turns` 空 body 与
   `{}` 均 400 validation_error "prompt is required"（`turnsEmptyBodyExisting/
   turnsNoPromptExisting`）；text/plain 携带合法 JSON 被宽容解析为 200（记录
   在案，非缺陷）。
4. **turn 状态机全翻转（stub + 注入 delegate）**：running→completed（a1）；
   interrupt(discard)→aborted 且 items 仅剩 user_message（a2）；并发二发→409
   turn_in_progress（a3）；并发 steer+interrupt 同线程→双 200、终态 aborted、
   线程解锁（a4）；hardcap→aborted+具名 error 事件+turn_aborted+解锁（b）；
   delegate 抛错→failed+error item+error/turn_failed 事件+解锁（c，进程内
   真实 TurnManager+Store）。复现：probe-service-edge.mjs A-C。
5. **EventBus 并发与水位**：8 线程并行 turn + 并行 SSE 订阅，per-thread seq
   严格单调且无重复（n=11 mono=true uniq=true ×8）；kill -9 后同 dataDir 重启，
   重放 11 帧后新事件序号续在水位之上（f_restartWatermark）。复现：
   probe-service-edge.mjs D/F。
6. **SSE 中途断开**：客户端 mid-turn abort 后 runtime 存活（health 200），
   重连+重放含终态事件（e_midstreamAbort）。复现：probe-service-edge.mjs E。
7. **SSE 连接churn 资源**：70 次建断 SSE + 70 次 GET 后，runtime 句柄数
   236→237→234（delta 1，噪声级），churn 后重放功能完好。复现：
   probe-leak-sse.mjs。
8. **sidecar 孤儿残留（kill runtime）**：非 tree-kill 杀 runtime 后 2.5s，
   opencode.exe 归零（两次实测，含 idle 与 provider-401 忙两种状态）——本机
   上 sidecar 随父进程死亡（机制推断为 stdio 管道断裂 EPIPE，未深究；行为
   已扛住）。复现：probe-sidecar-orphan.mjs（注意 taskkill 不带 /T 才是壳的
   真实杀法，带 /T 会掩盖）。
9. **畸形内核帧**：15 种畸形形状（properties null/字符串、part null/空、
   state 字符串、info null、error null、未知 type、空 type）经真实
   onSessionEvent 零抛错、turn 正常收敛；真实 OpencodeClient+SDK pump 对
   假 SSE 服务器（not-json 帧/纯注释/无 data 行/裸文本）投递合法帧 2/2、
   垃圾帧降级为空 type 事件（default 分支忽略）、零 unhandledRejection。
   唯一抛错的是 dispatch(null)——pump 构造的 payload 恒为对象，不可达。
   复现：probe-delegate-mock.mjs D-04/D-07。
10. **partID Map 生命周期与跨会话隔离**：单 turn 内 50 text + 50 reasoning
    parts 全部按 partID 独立（Map 有界），settle 后 live 删除、handler 归零
    （仅 F-D3 的永挂 turn 例外）；sess-2 事件零漏入 turn A（bBleedItems=0）。
    复现：probe-delegate-mock.mjs D-06。
11. **坏库文件 fail-fast**：juscite.db 为垃圾字节时进程在 listen 前退出、
    无 JUSCITE_READY、stderr 带栈（`h_corruptDb.exited: true, readyLine: null`）
    ——壳按 runtime_unhealthy 重试，属可接受的 fail-fast（记录在案，不算缺陷）。

---

## 工法卡素材建议（3-5 条）

1. **「mock 注入测委托层缝隙」**：委托层的竞态/异常（预热中断、事件断流、
   补发参数）用 mock sidecar/client 进程内驱动真实 dist 模块，可在零内核
   配额下拿到确定性复现（本路 F-D1/D2/D3 全部 mock 定案）；关键姿势是让
   mock 记录**实参**（tools 是否携带）与**时序**（abort 前后），断言落在
   线材上而非内部状态。
2. **「杀进程的测试要区分杀谁」**：验 sidecar 孤儿时 taskkill 带 `/T`（树杀）
   会把被测行为一起杀掉造成假绿——必须用与壳 watchdog 等价的单进程强杀；
   Windows 上 bash 内联 PowerShell 的 `$` 会被展开，复杂查询一律落 .ps1 文件
   （improvement-log 已有前科，本路又踩两次）。
3. **「重启类缺陷盯'谁跟着重启、谁没跟'」**：sidecar 重启链上每个持端点/密码
   的组件（SDK client、pump、session 缓存）都要对账——本路 F-D4 的死因就是
   组件生命周期图不闭合：reset() 写了、注释写了"重启后调用"，但没有一个
   调用方。工法：grep 每个 teardown/restart API 的调用点数，0 调用=未闭合。
4. **「单写者假设要显式声明并上锁」**：seq 水位 cache-once 修复对单进程成立、
   双进程即碎（F-S2）——凡"内存缓存 + 持久层真值"的模式，要么写入侧带
   冲突自愈（捕获 UNIQUE 后重读水位重试一次），要么存储打开时加单实例探针，
   并在代码注释里写明"单写者假设"让下一个审查员能一眼找到攻击面。
5. **「批量重放先探一行再 committed」**：SSE/分页类"先发 200 表头再逐行解析
   持久数据"的路径，第一行解析失败=零字节静默断流（F-S1）——外部可写持久层
   的行级解析必须 try/catch 跳坏行，或在发头前先无损探一遍。

## 复现脚本清单（probes/repromats/layers/）

| 脚本 | 覆盖 |
|---|---|
| lib-spawn.mjs | 公共 spawn/SSE/request 助手 |
| probe-entry-edge.mjs | F-L1/F-L2/F-L3 + 清白 1/2/3 |
| probe-service-edge.mjs | F-S1（G 节）+ 清白 4/5/6/11 |
| probe-delegate-mock.mjs | F-D1/D2/D3/D5 + F-U1 口径 + 清白 9/10 |
| probe-dual-process.mjs | F-S2 |
| probe-leak-sse.mjs | 清白 7 |
| probe-sidecar-orphan.mjs | 清白 8（注意无 /T） |
| probe-sidecar-kill.mjs | F-D3 配套（真 opencode.exe mid-turn kill，零配额） |

环境注记：全部脚本以仓根为 cwd 运行（`node probes/repromats/layers/<name>.mjs`），
端口 18810-18841（本路端口段内），自动清杀子进程；真 opencode.exe 出场的
三个脚本均用 bogus API key（内核 provider 调用 401，不触智谱配额）。
