# 缺陷 → 探针映射表（defect-probe-map）

- 日期：2026-11-15 · 固化员：探针固化员（深挖专项）
- 输入：`docs/improvement-log.md`（全部修复/事故条目）+ `docs/bug-hunt/00-ledger.md`（BH-01…BH-23）
- 探针底座：`probes/rig.mjs`（spawn 姿势照抄 probe-health；进程内 rig 复刻 repromats/recheck/harness.mjs；假内核承接 sidecar spawn，零模型额度——JUSCITE_DELEGATE=stub 或 node 假内核）
- 命名约定：`probe-regress-*`=已修缺陷防复发（跑绿）；`probe-bug-bhXX`=台账缺陷复现（跑红=BUG-CONFIRMED 标志 + exit 0，探针自身绿）；`probe-stress-*`=专项压测（跑绿+指标）。**2026-11-15 修复批1-5 后**：probe-bug-bh01..bh22 已全部翻转为回归守卫语义（跑绿=缺陷不在，断言反转与修复同提交）；bh23 维持机理复现口径（EV-01 挂账）
- 端口段：18921-18968（避开既有探针 18899-18910）；探针断言全部绑 exit code

## 一、台账缺陷（00-ledger BH-01…BH-23）→ 复现探针

> **2026-11-15 记账（记账员）**：下表 BH-01..BH-22 状态列已由"✅ BUG-CONFIRMED"翻为"🟢 已修翻转"——修复批次/commit 与记账轮复核 exit 0 随行标注；"原复现"后为翻转前的取证事实（保留不改）。BH-23 未翻转（真内核取证挂账 EV-01）。

| 编号 | 缺陷（一句话） | 探针文件 | 复现口径（当前实跑状态） |
|---|---|---|---|
| BH-01（高·cross） | GET /v1/threads/:id 缺 turns[]/latestSeq：IM/Schedule 轮询死路+全量重放 | `probes/probe-bug-bh01.mjs` | 🟢 已修翻转（FIX-01 · 批1 `bbe3dc5`；2026-11-15 复核 exit 0，4 checks）；原复现：detail.turns/latestSeq 均 undefined；壳等价轮询 229 次不收敛而 turn 实已 completed |
| BH-02（高） | delta 携带全文 vs 消费端增量语义 → 文本重复膨胀 | `probes/probe-bug-bh02.mjs` | 🟢 已修翻转（FIX-02 · 批1 `bbe3dc5`，与 regress-event-shape delta 断言同批联动翻转；2026-11-15 复核 exit 0）；原复现：5 条 delta，渲染端语义重放 358ch/真 118ch=3.0x |
| BH-03（中·cross） | interrupt(discard) 后迟到事件穿透事件通道 | `probes/probe-bug-bh03.mjs` | 🟢 已修翻转（FIX-03 · 批2 `f420d4b`；2026-11-15 复核 exit 0）；原复现：turn_aborted 后 delta/item_completed/usage 各 1 条入账；items 通道守卫生效（对照） |
| BH-04（中·cross） | 双进程共享 dataDir → seq UNIQUE 冲突风暴 | `probes/probe-bug-bh04.mjs` | 🟢 已修翻转（FIX-04 · 批4 `47cd12f`；2026-11-15 复核 exit 0，4 checks）；原复现：turn3ViaA 500 UNIQUE constraint；A 进程此后全 500、B 正常、双 /health 200 |
| BH-05（中） | steer 补发失败静默清队列+turn 假 completed | `probes/probe-bug-bh05.mjs` | 🟢 已修翻转（FIX-05 · 批2 `f420d4b`；2026-11-15 复核 exit 0，5 checks）；原复现：2 条 turn_steered 已广播、0 error、终态 completed、steer 内容从未达内核 |
| BH-06（中） | steer 补发交换不带 restrictedTools（白名单缺口） | `probes/probe-bug-bh06.mjs` | 🟢 已修翻转（FIX-06 · 批2 `f420d4b`；2026-11-15 复核 exit 0，6 checks）；原复现：promptCalls=[{hasTools:true},{hasTools:false}] |
| BH-07（中） | 预热窗口 interrupt：prompt 照发+abort 不到达+幽灵事件 | `probes/probe-bug-bh07.mjs` | 🟢 已修翻转（FIX-07 · 批2 `f420d4b`；2026-11-15 复核 exit 0）；原复现：promptFiredAfterAbort=1、abortCalls=0、幽灵 [item_created,delta×2,item_completed,usage] |
| BH-08（中） | sidecar 死后 live/handler 滞留+下一 turn 双 turnId 重复发射 | `probes/probe-bug-bh08.mjs` | 🟢 已修翻转（FIX-08 · 批3 `384437b`；2026-11-15 复核 exit 0）；原复现：hardcap 后 live=1/handlers=1；turn2 事件以 turn1 名义重复发射 |
| BH-09（中） | sidecar 重启后 client 端点陈旧（reset() 零调用） | `probes/probe-bug-bh09.mjs` | 🟢 已修翻转（FIX-09 · 批3 `384437b`；2026-11-15 复核 exit 0）；原复现：内核#2 已重生（新端口）而 turn2 仍打#1 死端口 fetch failed；/health 恒 200 |
| BH-10（中） | 一行坏 payload 毒死整线程 SSE+全局 usage 500 | `probes/probe-bug-bh10.mjs` | 🟢 已修翻转（FIX-10 · 批4 `47cd12f`；2026-11-15 复核 exit 0，7 checks）；原复现：SSE 200/0 帧/0 字节即死；usage 500；thread detail 200（其余面完好） |
| BH-11（中） | usage 事件形状失配（渲染端读 event.usage 子对象） | `probes/probe-bug-bh11.mjs` | 🟢 已修翻转（FIX-11 · 批4 `47cd12f`；2026-11-15 复核 exit 0）；原复现：载荷平铺 {model,tokens,cost}、无 usage 子对象 |
| BH-12（中） | items 表永不收敛（item_updated 不回写、finishTurn 不收敛） | `probes/probe-bug-bh12.mjs` | 🟢 已修翻转（FIX-12 · 批1 `bbe3dc5`；2026-11-15 复核 exit 0，6 checks）；原复现：成功+失败两路径事件流 completed 而库回显 tool_call=running |
| BH-13（中） | stderr 脱敏三正则漏网三形态（kv/hex.secret/URL） | `probes/probe-bug-bh13.mjs` | 🟢 已修翻转（FIX-13 · 批4 `47cd12f`；2026-11-15 复核 exit 0——六形态全 redacted、B 组对照保持红线履行）；原复现：A 组三形态 LEAKED、B 组三对照 redacted（现行正则未回归） |
| BH-14（中） | packaging pipeline.py 缺 import json → Step 5 NameError | `probes/probe-bug-bh14.mjs` | 🟢 已修翻转（FIX-14 · 批4 `47cd12f`；2026-11-15 复核 exit 0——双份守卫 app-dir+baseline；修复本体落 gitignore 产物树 commit 不可见、哈希基线随 E-3 业主裁定未收官）；原复现：静态对表——无 import json 且存在 json.* 调用位 |
| BH-15（低） | servedModel 钳制漏列表面（两面不一致） | `probes/probe-bug-bh15.mjs` | 🟢 已修翻转（FIX-15 · 批5 `9947d67`；2026-11-15 复核 exit 0）；原复现：列表 glm-4-air vs 单查 glm-5.3-flash |
| BH-16（低） | 畸形/超限 body → 500 而非 validation_error | `probes/probe-bug-bh16.mjs` | 🟢 已修翻转（FIX-16 合单 · 批5 `9947d67`；2026-11-15 复核 exit 0）；原复现：两形态均 500 internal_error，服务不死 |
| BH-17（低） | 坏百分号编码 → 500 URI malformed | `probes/probe-bug-bh17.mjs` | 🟢 已修翻转（FIX-16 合单 · 批5 `9947d67`；2026-11-15 复核 exit 0）；原复现：route+SSE 两入口 500；未知路由 404 对照正确 |
| BH-18（低） | 三个 DELETE 动词落 400 而非具名 501；diagnostics 吞参错位 | `probes/probe-bug-bh18.mjs` | 🟢 已修翻转（FIX-17 · 批5 `9947d67`；2026-11-15 复核 exit 0）；原复现：3×400 validation_error + diagnostics 501 但 message="attachment meta" |
| BH-19（低） | SSE 慢消费者无背压（内存无界堆积） | `probes/probe-bug-bh19.mjs` | 🟢 已修翻转（FIX-18 · 批5 `9947d67`；2026-11-15 复核 exit 0——滞留连接宽限销毁、销毁后零写入）；原复现：3000×~350B → +17MB RSS vs 无订阅对照 +2MB（--expose-gc） |
| BH-20（低·机理） | 同步事件风暴绕过 eventstorm 熔断（trip 竞速落败） | `probes/probe-bug-bh20.mjs` | 🟢 已修翻转（FIX-19 · 批5 `9947d67`；2026-11-15 复核 exit 0——同步风暴 failed+event storm breaker）；原复现(机理)：同步 10001 事件→completed、无 error、unhandled=0；现场可达性=现有 delegate 不可达（头部注明） |
| BH-21（低） | POST turns 静默吞 attachmentIds | `probes/probe-bug-bh21.mjs` | 🟢 已修翻转（FIX-20 · 批5 `9947d67`；2026-11-15 复核 exit 0）；原复现：200 照收、0 附件 item；attachments 字段对照 501 |
| BH-22（低） | steerBuffer 孤儿条目无清扫 | `probes/probe-bug-bh22.mjs` | 🟢 已修翻转（FIX-21 · 批2 `f420d4b`；2026-11-15 复核 exit 0，3 checks）；原复现：turn completed 后 500ms 条目仍在 |
| BH-23（低·unconfirmed） | part 映射不区分 role：回显 part 后续帧污染 assistant | `probes/probe-bug-bh23.mjs` | ⏳ 未翻转（EV-01 真内核取证挂账，设计如此）：deltas ""→用户原文；现场可达性需真内核取证（头部注明验证口径） |

## 二、improvement-log 修复条目 → 回归探针

| 修复条目（improvement-log） | 回归探针 | 断言点（本轮实跑） |
|---|---|---|
| 2026-11-14 KEY 通道 env 名三环失配（JUSCITE_API_KEY>DEEPSEEK_API_KEY>OPENCODE_PROVIDER_*>.env） | `probes/probe-regress-envchain.mjs` | 23 checks 绿：三环各档/无 key 落 stub 不拉 sidecar/覆盖档 |
| 2026-11-14 壳遗留默认值污染（两个全等哨兵） | 同上 sentinel 档 | deepseek 端点/模型全等串→coding 默认兜底 |
| 2026-11-14 {env:} 插值无字面量残留 | 同上 noliteral 检查 | opencode.json apiKey={env:…}，解析 key 只经 spawn env |
| 2026-11-15 seq 水位跨进程恢复 | `probes/probe-sse.mjs`（既有）+ `probes/probe-stress-faultinjection.mjs` C3 | 重启后 seq 续 max 之上（replayMax=7→liveMin=8） |
| 2026-11-15 僵尸 running turn（boot 清扫+startTurn 兜底） | `probes/probe-crash-recovery.mjs`（既有）+ `probes/probe-regress-guardrails.mjs` z-1 + `probes/probe-stress-faultinjection.mjs` C2 | 中途抛错→failed 不留僵尸；kill -9 重启→recovered 收敛 aborted |
| 2026-11-15 servedModel 钳制（建/单查/turn 三处） | `probes/probe-regress-servedmodel.mjs` | 6 checks 绿：建/单查/turn 管道/回退链（列表面缺口=BH-15，另有 bug 探针） |
| 2026-11-15 事件/条目载荷形状（kind/camelCase/ISO/delta 完整 item/收尾 delta 补发/心跳完整帧/created_at 整型毫秒/REST camelCase） | `probes/probe-regress-event-shape.mjs` | 11 checks 绿（深扫无 snake_case；收尾 delta=落库文本 118ch 全等） |
| 2026-11-15 内核 text part 回显守卫+partID 隔离 | `probes/probe-regress-part-echo.mjs` | 6 checks 绿（首帧守卫置空/两 partID 独立 item/事件通道隔离；后续帧缺口=BH-23） |
| 2026-11-15 评审#1 §11 护栏三常量（hardcap/storm/silence） | `probes/probe-regress-guardrails.mjs`（hardcap+storm）+ `probes/probe-stress-longsession.mjs` B（silence 真值） | 见 §四护栏实测结论 |
| 2026-11-15 评审#2 工具白名单（全关映射+法律前缀放行+枚举失败回退） | `probes/probe-regress-tools.mjs` | 5 checks 绿（11 工具枚举映射/白名单 true/静态回退全 false） |
| 2026-11-15 评审#3 steer 队列+idle 补发+warmup 缓冲 | `probes/probe-regress-steer-queue.mjs` | 8 checks 绿（q-1..3/buf-1..4；失败窗口/无 tools/孤儿残留=BH-05/06/22） |
| 2026-11-15 评审#4 interrupt(discard) items 守卫+终态幂等 | `probes/probe-threads.mjs`（既有）+ guardrails z-2/z-3 | 迟到 resolve 单终态 turn_aborted；线程解锁 |
| 2026-11-15 评审#5 多轮上下文 session 复用 | `probes/probe-regress-session-reuse.mjs` | 5 checks 绿（3 轮 2 session、同线程同 id、落库） |
| 2026-11-15 评审#6 settle 竞态（resolvers 先于 prompt_async 接线） | steer-queue race-1 | 终态事件先于 HTTP 返回到达→仍收敛 completed |
| 2026-11-15 评审#7 usage 必发 | `probes/probe-deferred-stubs.mjs`（既有，聚合 turns≥1）+ event-shape usage-1 | stub 路径 usage 事件在流（形状缺口=BH-11） |
| 2026-11-15 评审#8 error/item_updated 补发 | guardrails g-1/g-2（error 随护栏）；item_updated 发射面由 `probe-bug-bh12.mjs` 前置条件锁住（sawUpdated——发射回归则该探针翻红） | error 事件+具名文案在案 |
| 2026-11-15 评审#9 心跳水位 | `probes/probe-sse.mjs`（既有，重启重连样本）+ event-shape hb-1 | 完整事件帧+持久化 |
| 2026-11-15 评审#10 events.created_at 整型毫秒 | event-shape db-1 | INTEGER>1.6e12 全等 |
| 2026-11-15 评审#11 http/路由面（JUSCITE_HOST/capabilities/501/attachments 拒收） | `probes/probe-approvals.mjs`+`probes/probe-deferred-stubs.mjs`（既有）+ `probes/probe-regress-http-face.mjs` | 127.0.0.3 绑定生效、其他 loopback 拒绝、401/health 契约不漂（DELETE 错档=BH-18） |
| 2026-11-15 评审#12 stderr 脱敏三正则（命中面） | `probes/probe-bug-bh13.mjs` B 组对照 | 三对照形态 redacted（漏网面=BH-13 A 组） |
| 2026-11-15 评审#13 ABI 钉死 better-sqlite3 12.11.1 | 隐式：全部探针加载 runtime/node_modules better-sqlite3（ABI 破损即全红）；专用门禁=packaging/scripts/verify-native-abi.mjs | 本轮全部探针实跑加载成功 |
| 2026-11-15 评审#14 探针面修复（readLoop/绝对路径/exit 绑定） | 工法延续：rig.mjs 专用 readLoop 收帧、import.meta.url 锚定、断言绑 exit code | 本轮 36 个探针文件全部如此 |
| 2026-11-15 评审#15 文档勘误（spec §5 reasoning 行） | 无探针对象（文档） | — |
| 2026-11-15 深挖修复批1-5（FIX-01..FIX-22，提交 `bbe3dc5`/`f420d4b`/`384437b`/`47cd12f`/`9947d67`） | 翻转后 probe-bug-bh01..bh22（回归守卫语义）+ regress-event-shape 新 tool-1 档（FIX-22 死帧补 item）+ regress-servedmodel 新列表档（FIX-15） | 2026-11-15 记账轮复核实跑全绿：bh01-22 全部 exit 0；回归 9 探针 76 checks ALL PASS；压测 3 ALL PASS（silence 真值 trip=150,919ms）；probe-sse/probe-leak-sse PASS（明细见 fix-queue 各单状态行与 improvement-log 收口条目） |

## 三、专项压测

| 探针 | 覆盖 | 指标本轮实测 |
|---|---|---|
| `probes/probe-stress-concurrency.mjs` | 多线程并发 turn（8 线程+SSE 并发订阅+第二波）、同线程并发双 POST（200/409）、并发 steer+interrupt（双 200 单终态）、5 并发订阅者前缀一致 | 8×11 帧严格单调；第一波 236ms 内全部 200 |
| `probes/probe-stress-faultinjection.mjs` | sidecar kill -9 中途（假内核）→runtime 存活+重生；SSE 5 订阅者 mid-replay 同时断+重连重放完整；runtime kill -9 mid-turn→同库重启清扫+水位 | kill→health 200（2.2s）；sidecar 重生 230ms；重放 21 帧含终态；replayMax 7→live 8 |
| `probes/probe-stress-longsession.mjs` | 事件表膨胀重放趋势（100/500/1000/5000）；**150s 静默护栏真值实测**；6 次起停进程/端口残留计数 | 5000 条重放 15.1ms、膨胀表单 emit 0.235ms；silence trip=150,958ms；6/6 退出+端口释放 |

## 四、护栏实测结论（150s 静默 / 万条熔断）

| 护栏 | 实测口径 | 结果 |
|---|---|---|
| hardcap（JUSCITE_TURN_HARD_CAP_MS 可调） | 子进程注入 150ms，挂起 delegate | **真实触发**：189ms 内 turn aborted + error "turn exceeded its 150ms hard cap" + 线程解锁（probe-regress-guardrails g-2） |
| eventstorm（EVENT_CAP=10000 固定） | 10050 条异步事件 | **真实触发**：turn failed + "event count exceeded 10000 - event storm breaker"，67ms 收敛（guardrails g-1）；同步段形态绕过=BH-20（bug 探针在案） |
| silence（SILENCE_MS=150_000 代码常量，**无 env 旋钮**） | 不可调小→以真值等待（非 stub 代测） | **真值实测通过**：trip=150,958ms（150-165s 窗口，watchdog 5s 轮询粒度）；turn failed + "event stream silent for over 150s" + 线程解锁（probe-stress-longsession B1/B2）——补上 improvement-log 评审#1「150s 数值本身未实测」的欠账 |

## 五、无 runtime 探针覆盖的条目（原因与替代口径）

| 条目 | 原因 | 替代口径 |
|---|---|---|
| NSIS 安装包 BCJ2 静默丢文件（2026-11-15 修复，ELECTRON_BUILDER_7Z_FILTER=BCJ） | 打包/安装期行为，runtime 进程探针不可达 | **装后对账**：安装出的树 vs app-dir 精确对账（12,376+1 文件全等）；重打包时注入 BCJ 滤波后重跑对账（improvement-log 该条已载对账结果）；升级 eb ≥26.15.7 后复跑 |
| 组装门禁 version=读不到（2026-11-14） | 门禁脚本由父工作流持有，不在本仓；version 读取点未知 | 产物侧 self-describe 对账单：asar 内 package.json(0.2.0) + `(Get-Item Juscite.exe).VersionInfo`(0.2.0) + `node tools/brand-scan.mjs --dir packaging/out/app-dir`（exit 0）；待门禁方给读取定义 |
| 门禁 exit 1 路径叠加（juscite\juscite 双段，2026-11-15 三轮） | 调用面工件（harness cwd×前缀叠加），非被测物缺陷，无 runtime 行为可断言 | 正确锚定命令已留档 improvement-log（仓根 cwd+仓相对路径，或工作区根+前缀）；本表全部探针用 import.meta.url 锚定，对调用 cwd 免疫 |
| 首配向导 GLM 预设指向 paas/v4（未修，壳侧） | 壳渲染 bundle 不可改；runtime 哨兵扩展需业主裁定（有误伤真实 paas/v4 用户的产品语义风险） | 设置页显式选 coding 端点（一次点击，视觉证据 shot 21/23 在档）；裁定落定后可在 probe-regress-envchain 增设预设哨兵档 |
| 429 余额不足附记（非产品缺陷） | 事件流取证已定案（配额窗口耗尽，次日恢复） | 无缺陷面；归因修正记载在 improvement-log |
| 实测过程事故两则（数据隔离/工件管理，2026-11-14） | 工程过程纪律，非产品代码 | 工法卡在档（.ps1 落盘执行/大文件哈希即时算） |
| BH-23 现场可达性 | 需真内核取证（真 key 会话抓 /event 原始流，查 role=user 的 part.updated 帧数>1） | `probe-bug-bh23.mjs` 已锁机理（构造序列）；真内核轮跑通后在文件头补记 |
| spec-erratum-candidate SE-01/02/03 | ~~勘误候选，待业主批量裁定~~ **2026-11-20 已批落地（业主「同意1-15」，批1-05 票#13 件2）** | SE-01 与 BH-02 修复联动（delta=增量勘误，在档）；SE-02=K1 清单口径勘误（runtime 面无此能力=设计如此，模型列表壳→上游直连）；SE-03=L5 按需拉起口径勘误（0.4.0 复活链由主进程 SSE 重连承担，probe-l5-watchdog 打包态实测）——两处已注记 `docs/bug-hunt/00-ledger.md` §四 + `docs/archive-0.2.0/feature-test-report-0.2.0.md` §4-E-7 对应行 |
| SILENCE_MS env 旋钮 | ~~不存在（代码常量）~~ **2026-11-15 B2-5 更新：旋钮已存在**——JUSCITE_TURN_SILENCE_MS（turn-manager.ts:24，默认 150s 不变） | 小值档已实测：probe-b2-guardrails11 S3 以 400ms 档真触发（failed+"silent"+解锁）；150s 真值档仍由 probe-stress-longsession 覆盖（150,810ms 复验） |

## 六、cleared 面（反例扛住）的守卫归属

| cleared 结论（00-ledger §三） | 守卫探针 |
|---|---|
| 单进程 seq 并发/顺序重启水位（R-08/清白5/C-07/C-08） | probe-sse + probe-stress-concurrency A3 + probe-stress-faultinjection C3 |
| discard 的 items 通道守卫（R-02 对照/清白4/C-02） | probe-threads + probe-regress-guardrails z-2 + probe-bug-bh03（items 对照断言） |
| 护栏异步三形态竞速（R-04/C-10/C-11） | probe-regress-guardrails（z-2/g-1/g-2）+ longsession B |
| SSE 重放/实时交错、Last-Event-ID、心跳占号（C-03..C-06） | probe-sse（既有）+ probe-stress-concurrency C1 |
| {env:} 缺失/空串内核行为（R-06） | probe-regress-envchain（nokey/noliteral） |
| partID 跨 turn/跨会话隔离（清白10/C-13） | probe-regress-part-echo + probe-regress-session-reuse |
| spawn 契约（绑定/端口冲突/SSE 401）（清白1） | probe-regress-http-face + probe-health（既有） |

## 七、本轮新增探针清单（36 文件）

- 回归（10）：rig.mjs（底座）+ probe-regress-{envchain,event-shape,servedmodel,part-echo,tools,steer-queue,session-reuse,guardrails,http-face}.mjs
- 复现（23）：probe-bug-bh01…bh23.mjs —— **2026-11-15 修复批1-5 后**：bh01..bh22 已全部完成两步翻绿（断言翻转为回归守卫 + 同提交落地修复），记账轮复核实跑全部 exit 0；bh23 维持 BUG-CONFIRMED(机理) + exit 0 口径（EV-01 真内核取证挂账，未翻转）
- 压测（3）：probe-stress-{concurrency,faultinjection,longsession}.mjs
- 稳定性三件（2026-11-15 增补，提交 `5843c55`，非深挖轮口径）：probe-l5-watchdog.mjs（打包态自愈链 L5-PASS 20 checks，含 FIX-09 联动）/ probe-g1-pipeline.mjs（G1 流水线五步全链，app-dir+baseline 双树 8 checks）/ probe-h3-status.mjs（H3 workspace/status 真实现 7 checks）——记账轮 2026-11-15 复核实跑三探针全绿；probe-deferred-stubs 同步摘除 workspace/status 501 stub 档
- L5 补位件（2026-11-20，批1-05 票#13 件3）：probe-l5-errorcodes.mjs（错误码族+端口 fallback×50，12 checks——真类 start() 循环 50 次尝试上界/runtime_offline·unhealthy 行为级/watchdog 3 连败阈值/auth_required 共享解析器双形状/真实 spawn 单跳集成）——补 improvement-log 2026-11-15 注记①的「grep 探针零命中」缺口；记账轮实跑 12/12 全绿
- 批2-01 主票件（2026-11-20，issue #1 DSH 神似化四件）：probe-b2-dsh-plugin-host.mjs（36 checks，D1 事件面目录 32 kind 逐一登记+目录外订阅具名拒/D2 manifest+patch 方言解析（真实 cost-meter 装机副本）+`!!js` 具名拒/D3 官方真插件 @deepseek-ai/dsh-tool-ask-user 挂载（staging+junction shim+defineTool 翻译 ToolDecl+出线动态工具名侧）/D4 A7 追问真 gate 全链/D5 waterfall ask→I-3 同一 ApprovalGate（allow 放行/deny 拒）/D6 TTL fail-closed/D7 事件订阅真面+退役摘除+目录外挂载失败/D8 commands 登记+表外键 bridge_unsupported_service/D9 manifest 装配清单（缺失休眠/合法 started/坏单具名拒）+timed config）——验收载荷=官方真插件原样拷贝（probes/fixtures/dsh-ask-user/PROVENANCE.md 具名 SHA-256）；首跑 36/36 全绿
- 批2-03 主票件（2026-11-20，issue #14 keychain 密文桥+装配注入）：probe-b2-03-keychain-bridge.mjs（22 checks，真壳链 B0-R3 口径——A0 桥装配具名行/A1 M16 secrets set/get 翻正/A2 M07 rule value_cipher 密文落库/A3 M14 pkulaw token 安装+configured 投影/B1 壳侧 secrets.json 只见 runtime.* 键+safeStorage 密文 blob/C1 M07 数据密钥跨壳解密掩面逐字/C2 二次启动 present+configured+掩面全成立（密文跨启动可解、密钥不重建）/D1+D2 userData+dataDir 两树全文件字节级零明文命中/D3 面投影零原值）——同批顺带根因修复 probe-b0r3-keychain 潜伏回归（Electron 33 ready 前 isEncryptionAvailable=false，模块顶层 prepareSecrets first-call-wins 锁死；解密先于 spawn 顺序移 app ready 后）+probe-host-route-table caps/ready 固定端口 18996 与 probe-b5-c2-knowledge 碰撞根修（stub 改 port 0 临时端口）；首跑 22/22 全绿（提交 `2baafe3`/`e764f48`）
- B2 批次五件（2026-11-15 增补，提交 `0406e9c`/`714b71f`/`544ebe4`/`b99b4a1`/`c3aba70`）：probe-b2-a4-threadops（65 checks）/ probe-b2-a6-approval（46）/ probe-b2-a7-questions（40）/ probe-b2-p1-events（17）/ probe-b2-guardrails11（20）——记账轮同日复核实跑全绿；probe-approvals/probe-deferred-stubs 随 501 stub 摘除同批改版。注：runtime/dist 更新后 packaging 产物树过期，probe-l5-watchdog byte-equal 自验按设计会红（repack-lite+E-3 联动，非回归）
- B3 批次五件（2026-11-16 增补，提交 `9354e0a`/`1e3e11d`/`2b9b2c2`/`0ce3364`/`0db06dd`）：probe-b3-mcp（18 checks，MCP 地基/具名放行表/runtime-tools 诊断/compress_context 语义）/ probe-b3-tools-skills（21，技能四工具）/ probe-b3-tools-doc（31，文书四工具）/ probe-b3-tools-compliance（35，合规三工具+I1 路由）/ probe-b3-pkulaw（44，三 transport/异步注册/兜底鉴权/BM25）——记账轮 2026-11-16 复核实跑五探针全绿（tsc TSC_OK；被动面 regress-tools/deferred-stubs/bh06 同轮 PASS）；probe-regress-tools 随具名放行表同批改版（前缀正则→EXACT-NAME）
- B4 批次两件（2026-11-16 增补，提交 `2e2655f`/`e04eb56`）：probe-b4-d2-skills（18 checks，D2 列表/详情/refresh/install+与 MCP 工具面同源）/ probe-b4-d3-inject（24 checks，D3 匹配四档/上限 3/预算 24KB/截断标注/lastInjection）——记账轮复核实跑双绿；probe-regress-part-echo 增 aug-1..4 档（B3-5 增广守卫回归）、probe-deferred-stubs 随 501 stub 摘除同批改版；part-echo 复核首跑 exit=1 无诊断输出（并行跑疑端口冲突）复跑两轮全绿，瞬时假红留档
- B5 批次三件（2026-11-16 增补，提交 `67c5090`/`95e15af`/`e5e1b61`）：probe-b5-c2-knowledge（38 checks，14 端点行为断言+14 工具具名放行+§11 限流收口件真接线）/ probe-b5-c1-memory（29，CRUD+diagnostics+Scope/Category）/ probe-b5-c3-citation（15，GB/T 7714+sourceType/authority）/ probe-b5-f2-learn（25，六命令全通走真 C2 无启动 ERROR）/ probe-b4-d3-toolface（10，B4 补充面随批入账）——记账轮 2026-11-16 串行复核实跑全绿（tsc TSC_OK；被动面 approvals/deferred-stubs 同轮 PASS，C 类 stub 大面积摘除后改版）
- B6 批次两件（2026-11-16 增补，提交 `79e416c`/`564f0b2`）：probe-b6-c4-attachments（33 checks，端点族 201/403/404 语义+幂等+魔数尺寸+scope 越权+MIME 校验+进内核链）/ probe-b6-stream（18，onUpdate 累积快照+partial+≥100ms 节流）——记账轮串行复核实跑双绿；**bh21/bh18 回归守卫第二轮翻转**（501 守卫→真实现守卫：bh21=真实 id 200+item 落账+400 具名拒绝"绝不静默丢"红线保留；bh18=DELETE todos 200/knowledge DELETE 400/diagnostics C4 真面），deferred-stubs 增 attachments channels 档
- B7 批次五件（2026-11-16 增补，提交 `00ab71c`/`cefb918`/`a909943`/`b068c42`/`111aeca`）：probe-b7-models（20 checks，A3+K1 模型面）/ probe-b7-delegation（27，A8 五档同型纪律）/ probe-b7-plan（33，A9 plan mode 全件）/ probe-b7-catalog（18，B4 目录变更+指纹）/ probe-b7-k3-auth（33，K3 代码面守卫——登录流程/凭据源/窗超时/具名拒绝逐档；**真实 chatgpt 登录实测待业主**，不在此列）——记账轮 2026-11-16 串行复核实跑五探针全绿（tsc TSC_OK）
- 复现材料原件保留于 probes/repromats/（三路取证在案，不改动）
- B9 批次两件（2026-11-16 增补，提交 `95f0574`/账实互查批）：probe-b9-verify（verify.ps1 -TestRun 全绿守卫——哈希基线核验+分发产物锚点+隔离启动收敛+userData 标记；B9-1 修复链=哈希基线失真/asar header↔unpacked 漂移/产物锚点早于重打包，全按实测真相重锚）/ probe-b9-consistency（账实四方互查机检：清单 ✔ 行→探针引用存在、defect-probe-map 覆盖 B2-B9 全部探针、SPEC 勘误在案、清单统计算术、交付数字三账互核 HANDOFF/VERIFICATION/verify.ps1；**B9-2 复核轮扩至 113 checks**——新增 I6 src↔交付盘 dist 逐字节全等+时代标记、I6b 交付盘↔HEAD 源码新构建（临时目录 tsc）逐字节全等（治「dist 陈旧但与交付盘自洽」）、I7 分发包内嵌 app.asar 流式哈希==盘上==记载+产物 mtime 时序+I7b zip 内解包 dist 逐字节==runtime/dist）——记账轮 2026-11-16 串行复核实跑全绿
- B10 批次（2026-11-17 增补，提交 `23247eb`/`0f46177`，夹带 B8 终验整改 `dfe42e5` 与 identity 收紧 `093d18f`）：probe-b10-security（35 checks，鉴权 A/Host B/穿越 C/rebinding D 全档——记账轮 2026-11-17 实跑 PASS）/ probe-b10-licenses（23，CVE+许可证+字体声明审计——实跑 PASS）/ vis030-8check（767 行，装机八项视觉验收——真模型六轮，**超记账轮零额度口径未跑**，施工方装机实测随提交在案）；probe-b9-consistency 同批扩容后于记账轮**抓到 VERIFICATION §7 未随 B10 重出同步**（I5/I7 四档 FAIL：盘上 B10 重出 exe `d7fc9c94…`/zip `56360b4e…`/asar `f4c6c584…` vs §7 仍载 B9 值；verify.ps1 §3 锚点已新且本体 ALL CHECKS PASSED——产物链自洽，纯文档侧滞留，improvement-log B10 条留档待交付文档侧补更）；rig.mjs 增 ABI-aware node 解析（hermes node 22 回退）——**门禁机 node 22→26 后进程内 store 档探针以 hermes node 22 直跑**（probe-b2-a4 66 checks 实证），永不 rebuild 交付树原生模块
- 深水区 ISSUES-05 施工批补记（2026-11-19 增补，统一收口轮入账，工作树）：probe-b4-cases-deep（40 checks，B4 后续 M01 案件主档 7 通道落地门——目录导入 #13 default-folder/#14 scan/#11 import/#16 create 原版语义面 + 内核 #12 autofill/#15 analyze 数据面落账+具名 501 不冒充 + spawn 真实装配态 HTTP 全链与模块 DB 落位；设计依据 port-plan-modular §3.2/§5.3/§9.3）——收口轮 hermes node22 实跑 ALL PASS exit 0；入账动因=I2 机检口径（probe-b[2-9]-* 全量须具名于本表）
- 批4-01 主票件（2026-11-21 增补，issue #4 UI 批·L2 壳 slots）：probe-b4-ui-slots（18 checks，R/S 两相——R 相 runtime 出线面：JUSCITE_PLUGINS_MANIFEST 挂 probes/fixtures/dsh-ui-five-slots（DSH client 插件真形态合成包，wire 格式=dsh-context@0.86.0 lib/client.js 解剖实录，PROVENANCE.md 具名）→ Node 行 started + GET /v1/dsh/client-bundles 读出 exports["./client"]（platform web + __ModuleLoader__.load 形状）/S 相真 dev 壳（Electron+CDP）五族逐族冒烟：boot applied+failed 空/五族登记计数/SLOT-1 会话头动作钮 DOM/S4 错误围栏（渲染即抛登记只塌自己卡位=具名中性错误条，同族首项不受影响）/SLOT-4 composer 芯片 DOM/SLOT-3 侧栏页行点击→整页换装/SLOT-2+SLOT-5 经 renderProbe 挂真实 SlotOutlet 断言 keyed 工具卡与只读审批详情（owner props 透传）/__ModuleLoader__ 懒 CJS 表登记）——同批 host-route-table 追加第 272 位 GET /v1/dsh/client-bundles（真表尾，B4_CLIENT_BUNDLES_APPEND_TAIL 逐位钉住，总长 271→272）；实跑 hermes node22 ALL PASS 18/18
- 批3-01 主票件（2026-11-20 增补，issue #3 工具面激活）：probe-b3-tools-firstparty（A/B/C/D/E 五组——A 具名放行表 allowList.firstParty=24 EXACT 名+officecli 双 id/B 既有链 policy 劈分（23 只读 auto→whitelist-fallback、update_research_record+officecli→approval-gate）+context ladder 24 名/C MCP stdio tools/list 24 名在册+未知名 -32602 具名拒/D 逐工具最小用例（真 stub runtime+合成 lccc 镜像+合成技能树+合成案件/证据/文书/附件/日程/待办种子；17 项已承载面逐工具+法规研究 8 直连+研究记录工作流建→更新→原文自动保存→law_ids 分页 nextOffset→池内重排+law-library 既有 faces 零回归）/E officecli 直连注入 writeConfig 三态（无根诚实缺席/vendor 二进制+SKIP_UPDATE/NO_AUTO_RESIDENT/仅 shim+ELECTRON_RUN_AS_NODE））——工具名 EXACT 清点双源=absorb-opencode-line.md:76+port-plan:520；同批 law-library 模块段尾 6 新路由（probe-host-route-table [264..269] 追加段逐位钉住，总长 264→270）
- 批5-01 主票件（2026-11-21 增补，issue #8 集成战略票·zcode 三件吸收）：probe-b5a-legal-integration（57 checks，A/B/C/D/E 五段——A 期限规则引擎 juscite.deadline.law（zcode deadline_service 497 行+holiday_calendar 175 行逻辑转写，只抄逻辑不搬文件）：预设闭集 27（14 JC 槽位 9 RULE_MAPPED+3 PARTIAL+UNKNOWN+CONTRACT_UNKNOWN 拆分承载 + 13 S 前缀补位）/UNKNOWN 具名拒算断言（D07 → due_date=null+DEADLINE_PRESET_UNKNOWN；D01 PARTIAL；D14 CONTRACT_UNKNOWN）/主体分叉拒算（S-LAB-SUE employer_final → SUBJECT_REDIRECTED 改指 S-LAB-REVOKE；D12 在职欠薪 → NO_ORDINARY_DEADLINE 零日期非拒算）/节假日顺延（D05@2025-09-20 → 10-05 国庆顺延 10-09）/工作日口径跨国庆（S-LAB-ACCEPT@2026-09-25 → 2026-10-09）/HOLIDAY_YEAR_UNKNOWN 缺年拒算/起算事件字段化 schema（event 枚举闭集=preset_id，不在册 not_found 404；锚点缺失 ANCHOR_REQUIRED；now 缺失 NOW_REQUIRED——无时钟纪律）/日历版本化随引擎带（CALENDAR_PACKS_VERSION+2025/2026/2027 年度包来源注记）/通用期间 PRODUCT_GENERIC 具名非法律期限认定；B 费用利息计算器族 juscite.legal.calc（zcode legal_calc_service 617 行逻辑转写，主仓零等价物）：闭集 10 件+U 槽 CALC_SCOPE_U0x_NAME_UNKNOWN 具名/诉讼费分段累进手算（12 万→2700.00 三段明细）/简易减半（100 万→13800+6900）/保全 5000 上限但书（800 万→5000）/迟延履行日万分之 1.75（10 万×365→6387.50）/经济补偿三倍封顶+12 年（2N→576000）/禁止风险代理 CONTINGENCY_PROHIBITED 零上限数 fail-closed/五档更严者 480000+30% 口径冲突并列/大写 F108 机制+9999 万亿 AMOUNT_WORDS_OVERFLOW 具名拒/RATE_REQUIRED 不内置 LPR/CALC_NOT_FOUND 闭集外具名拒；C 法条效力判定（law-library 效力 face 2 条=M08 #94 具名缺省补位；statute_validity.py+lccc_consumer 冻结面逻辑转写）：真镜像动态挑行（前 60000 行 5/6 态在位）+as_of 施行窗口推导（SXRQ<=as_of<SHXRQ）+F69 引证闸三值（有效+窗口内→ALLOWED CURRENT_IN_FORCE_CITABLE signs_current=true；已废止→ABOLISHED_NOT_CITABLE BLOCKED；已修改/已失效→SUPERSEDED；尚未施行→BLOCKED/UNKNOWN；施行日前→NOT_YET_IN_FORCE；缺 as_of→AS_OF_REQUIRED_FAIL_CLOSED UNKNOWN；未命中→NOT_FOUND_UNKNOWN；SXX 不等于 DE_01018 冲突分支=前 60000 行无代表行具名 SKIP）+replacement 恒 unknown（legal_relations 空表不编造）；D zcode 原件同输入对拍（检出在位才跑，缺席具名 SKIP）：期限 108 用例（27 预设×4 锚点 due_date+frozen_status 全等）+费用 10 用例全回执 JSON 逐字节等值（含规则源注记）+registry 全等；E stub runtime spawn 真装配链 HTTP 全链（/presets 200+/evaluate 拒算回执+/registry+/rpc BigInt 全链+/documents+/effectivity 真镜像真行）——同批 law-library 模块段尾 2 新路由（effectivity/citation-gate，probe-host-route-table [118..119] 逐位钉住）+两新模块段 6 条（deadline.law 4+legal.calc 2，[273..278]）+真表尾 client-bundles 后移 [279]，总长 272→280（probe-host-route-table 28 checks ALL PASS 同轮实证）；实跑 hermes node22 ALL PASS 57/57（c/gate-conflict 具名 SKIP=镜像 6 万行无冲突态代表行，不伪造）
- 批5-02 主票件（2026-11-21 增补，issue #9 harness 吸收终局·纪律三件+准入 manifest+文书深检）：probe-b502-harness-absorb（27 checks，A/B/C/D 四段——A 审计同事务 fail-fast+export 镜像：auditAppend 缺位 503 具名拒写/落链异常 fail-fast 上抛不静默/append 显式事务落链（prevHash+hash 形）/GET /export head==末环+markdown 逐环含 kind/subject/createdAt/previous/sha256/payload（可独立复算链）/库行篡改 → verify brokenAt:1 具名到行+export 503 拒导出（保留现场）；B CAS 内容寻址（cas_store.py 86 行逻辑转写）：put→readOnce 往返等值/分桶落盘/重复 put 幂等验哈/篡改 readOnce+verify 双抛 cas_artifact_corrupt/missing/bad-address 具名/全库 audit 汇总坏件进 errors；C 案件准入 manifest：闭字段负向矩阵 5 档/manifestId=materials-<24hex>+hash 自密封/GET 读回重算/无在案 404/准入门三态（带在案 ref 放行 done+ref 不在案 400+他案 ref 400 belongs to case）/缺省放行零破坏（harness reference is None 同款）/手改行内 JSON → 500 manifest_hash_mismatch；D 文书交付深检七项（docx_deep_check.py 经 python-subprocess 通道真跑）：合成 docx 七变体逐项具名触发（占位符/禁值/批注/隐藏残留/DTD/修订）/干净件交付链 staging 检→改名→delivered 再检双检 sha256 一致+CAS 存证 cas://+交付文件在位/allowRevisions 红线放行面/重名 409/非 docx 400/路径逃逸 400 containment/单检模式 CAS 往返）——同批 audit-ledger append 显式事务化+GET /export、tasks-board audit fail-fast 收敛（缺位 503/异常上抛）、cases-registry manifest 子资源 2 路由+complete 准入门、documents-shelf delivery-check 1 路由、runtime/store/cas.ts 新建、runtime/scripts/docx_deep_check.py 新建（纯标准库）；probe-host-route-table 追加段 4 条逐位钉住（audit [104]/cases manifest [206..207]/documents delivery-check [244]，总长 280→284，28 checks ALL PASS 复跑实证；首轮 caps/ready 瞬时假红=stub 起服负载竞态，安静环境复跑全绿留档）；首跑 hermes node22 ALL PASS 27/27

- 批5-03 主票件（2026-11-21 增补，issue #10 DSH 插件化·anonymizer bundle+lccc→laws 接线）：probe-b10-anonymizer-dsh-bundle（14 checks，S1/S2 两段——S1 形状兼容段默认跑：同形状合成夹具+stub CLI 挂真实 DshPluginHost（manifest/patch 解析+inject [tools] 白名单+pii_scrub_text/pii_rehydrate_text 两工具翻译落 ToolDecl EXACT 名+stub scrub 全链（stdin→stdout、map 句柄闭集）+rehydrate 往返+mapHandle 越界 containment 具名拒+connection 表外键在 Juscite 宿主不炸挂载（fetch.register 面具名跳过）+exports[./client] 收进 clientBundles）；S2 真仓段 env 开关（JUSCITE_PROBE_ANONYMIZER_ROOT）：真 bundle（legal-cn-anonymizer 仓 dsh-bundle/）从批2-01 宿主真实挂载（DoD 加分验证）+真 py -3 CLI scrub（EMAIL_ 假名、原值零回显）+映射文件 anonymizer 进程直写 vault（安全边界#2）+rehydrate 往返（rehydrate 一行缺陷修复同路径回归面）；probe-issue10-laws-subset（23 checks，A/B 两段——A 真子集段默认跑：随包核心立法子集 packaging/laws-subset/law-data-subset（tools/laws-subset-export.mjs 对公库 dataset-latest 11-11 资产逐字节导出：2360 法规+184646 条文+zip 16.0MB，FLFGDZWJFLDM∈{0000,0100,0200,0300,0400,0600,1100}=lccc 私库 delivery_paths.mjs 权威映射）喂 law-library：/mirror complete+shaEntries=4（子集口径）+/search documents 命中民法典+/documents/:id/articles 双形（前缀 WJBS 与裸 31 位码同批命中 2261 条——真实镜像 contents.DE_01001=裸码而 documents.WJBS=前缀形的存量失配缺口，本批 readMirrorArticles/readMirrorRelations/findDocumentByKey 双形匹配修复+回归）+/search scope=articles+/effectivity（民法典 as_of=20240601→有效/yes/signs_current=true）+/citation-gate ALLOWED+缺 as_of unknown fail-closed（M08 效力闸随票时序联动实证）；B 更新链段（合成 mini-release loopback HTTP）：check phase=available（四层哈希链前两层 release-SHA256SUMS→dataset-manifest 核对）→install phase=current（复用 #97/#98 断点续传骨架逐资产 SHA256 双校验+zip 成员 raw_sha256 第四层+SHA256SUMS 逐条第三层+source_sha256sums_sha256 字节深核+原子换目录 .bak 回滚）→law-mirror 落盘布局=4 CSV+SHA256SUMS+标记→同树再 check current 幂等→安装面再挂 law-library 检索/条文/效力/引证闸全链闭环（更新链→laws 检索面 DoD）+篡改字节负向（install 具名拦发、law-mirror 零写入）——同批 law-library lccc 分支（Config.lcccReleaseBase/JUSCITE_LCCC_RELEASE_BASE 聚合；opsBase 原版 legal-data 形态不受影响）+serve-entry 随包子集缺省位（JUSCITE_LAW_MIRROR_ROOT 覆盖权保留；dev=packaging/laws-subset/law-data-subset 锚 SHA256SUMS 存在性指向）+packaging/pip-wheels +11 wheel（legal_cn_anonymizer 0.1.0 含 rehydrate 修复+jsonschema/attrs/jsonschema-specifications/referencing/rpds-py/pycparser/rapidfuzz/cryptography/pywin32/cffi cp311 口径，office-runtime py3.11.16 断网 --no-index 装机收敛+venv CLI version/scrub/rehydrate 冒烟）+probe-c3-redaction 存量缺陷修复（SECRET_EMAIL 声明在第 4 段 if 块内、第 7 段引用即 ReferenceError——真仓段 spawn 自诞生不可达，提升模块顶层）+probe-m06/c3-redaction 真仓段翻转（JUSCITE_PROBE_ANONYMIZER_ROOT 开真仓根：m06 74 checks ALL PASS、c3 23 checks ALL PASS 真引擎 HTTP 全链）；两新探针首跑 hermes node22 ALL PASS（14/14+23/23）
