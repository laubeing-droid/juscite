# 改进日志（improvement-log）

> 只追加，不删改历史记录。每条 = 一次真实失败/偏差 + 事实与处置。
> 层级标注：[项目] = juscite 仓工程层；[工作区] = 跨仓工作区层。

---

## 2026-11-14 [项目] 组装门禁两轮未过：version=读不到（扫描/内核两项均过）

**门禁结果（两轮相同）**：扫描 exit=0 ✅ ｜ **version=读不到 ❌** ｜ 内核在位 exit=0 ✅

**产物侧事实（均已实测，非推断）**：
- asar 内主 package.json：`@electron/asar extract-file app-dir/resources/app.asar package.json` → `"version": "0.2.0"`（第二轮修复前已正确）。
- `Juscite.exe` 版本资源：第一轮门禁后从 0.1.0（基线 rcedit 所写）对齐为 0.2.0（`rcedit-x64 --set-file-version/--set-product-version 0.2.0`，退出码 0；`(Get-Item).VersionInfo` 复测 ProductVersion/FileVersion=0.2.0，品牌三字段原样，大小 190,531,584 B 不变，SHA-256 dd85e91e8d55c3e1f260cefd1b4d762980185cb172c0130cd94658b1f928f2ce）。
- 第二轮门禁仍报"读不到"——门禁读取点在产物内两个 version 表达点均已 0.2.0 的情况下仍未取到值。

**无法闭环的原因**：门禁脚本由父工作流持有，不在本工作区（全树 find `-name "*gate*" -o -name "*门禁*"` 与按内容 grep 均未找到门禁实现）；其 version 的具体读取方式（读哪个文件/字段/进程输出）未知，产物侧排查已穷尽（asar package.json、exe VS_VERSIONINFO、app-update.yml 与 error-report.config.json 均查过：后两者无 version 字段）。

**待办（需门禁方输入）**：给出门禁脚本路径或 version 读取点定义（读 asar？exe 资源？某清单文件？），即可对症补齐。产物现状可随时复验：`node tools/brand-scan.mjs --dir packaging/out/app-dir`（exit 0）+ `asar extract-file … package.json`（0.2.0）+ `(Get-Item Juscite.exe).VersionInfo`（0.2.0）+ `resources/app/bin/opencode.exe`（SHA-256 = packaging/hashes/opencode.exe.sha256）。

**关联留档**：`packaging/out/construction-log.md`（"版本对齐（门禁修复）"行）、`packaging/out/neutralize-log.txt`（清零 31 处逐条台账）。

**工法卡（单位层，归档补记 2026-11-15）**：对接读取口径未知的黑盒验收门，交付前先索要其读取定义，或随产物交一份「self-describe」对账单（把所有 version 表达点——asar 内 package.json / exe VS_VERSIONINFO / 附属清单——连同取证命令一起给门禁方核对）；产物侧排查穷尽仍不过时，失败条目要写明「需要谁给什么输入」才能闭环，不能停在"我方全绿"。

---

## 2026-11-14 [项目] 0.2.0 分发版 KEY 通道 env 名双重失配（独立实测查出，两轮修复闭环）

**症状**：分发产物里走任何文档化通道都拿不到真模型对话——仅注入 `JUSCITE_API_KEY` 壳仍报 missing_model_auth；闸门打开后 runtime 又恒 delegate=stub。

**事实（取证于 app.asar 字节 + 安装版实测）**：①壳闸门 `hasConfiguredModelAuth` 的 env 通道只认 `DEEPSEEK_API_KEY`（旧产品遗留名）；②壳传子进程 `JUSCITE_API_KEY/JUSCITE_BASE_URL/JUSCITE_MODEL`，runtime 只读 `OPENCODE_PROVIDER_*`——三环名字全部对不上。开发态探针（OPENCODE_* 直读 .env）全绿掩盖了断链。

**修复（业主两次批准口径）**：runtime `serve-entry.ts` pick() 统一解析：key = `JUSCITE_API_KEY` > `DEEPSEEK_API_KEY` > `OPENCODE_PROVIDER_API_KEY` > .env；baseURL/model 加智谱默认兜底。回炉：tsc → 双探针 → 组装树换 dist → asar 同 glob 重打 → 门禁 → NSIS+zip 重出 → 独立目录重装重测（双通道真回复 PASS）。

**工法卡（单位层）**：分发链路的 env 契约必须端到端实测（从分发产物启动走用户通道），开发态通道绿 ≠ 分发态可用；壳/上游的闸门名、传递名、读取名三环要逐一取证。

## 2026-11-14 [项目] 壳渲染端遗留默认值污染 provider 配置（回炉一重测查出）

**症状**：KEY 通道修好后裸 env 真对话 401；sidecar 实收配置 baseURL=`https://api.deepseek.com`、model=`deepseek-flash`——智谱 KEY 被发往 DeepSeek 端点。

**事实**：壳渲染端每次启动把内置遗留默认值经 `JUSCITE_BASE_URL/JUSCITE_MODEL` 传入（userData 无此串、非用户设置、非持久化）；同刻 probe（OPENCODE_* 通道，忽略 JUSCITE_*）真回复仍绿，对照锁定。修复=业主批准的哨兵方案：两个全等串（`https://api.deepseek.com`/`deepseek-flash`）视为未设置，不做模糊匹配。

**工法卡（单位层）**：凡 env 直通链路要枚举上游遗留默认值做哨兵；配置类缺陷取证以**下游实收配置文件**为准（本次 sidecar opencode.json 一锤定音），不看上游显示。

## 2026-11-14 [项目/工作区] 实测过程事故两则（数据隔离与工件管理）

1. bash 内联 PowerShell 的 `$env:` 被 bash 展开为空 → 备份检查误判"无旧数据"，首启写入旧 userData 15 文件（已还原+逐文件披露）。教训：跨 bash/PS 变量一律落 `.ps1` 文件执行，不内联。
2. 本机 ZCode/Codex artifact-tool 守护进程（`@oai/artifact-tool host-daemon`）会卷走工作区内新建的大 zip（500MB zip 两次创建后秒消失，exe/小文件不受影响）。处置：zip 仓外生成留正本、回填后立刻算哈希。工法卡：大文件交割哈希要在创建后立刻计算并保留仓外副本。

---

## 2026-11-15 [项目] runtime 重启后 seq 水位不复位 → events 主键冲突，同线程再发消息必炸（业主实测发现）

**症状**：App 重启后在旧会话再发消息 → 500 `UNIQUE constraint failed: events.thread_id, events.seq`，界面报 "Juscite turn failed"。

**事实**：nextSeq 只存内存缓存，runtime 进程重启后从 1 重数；同线程已有持久化事件 → INSERT 撞 PK(thread_id, seq)。实测 13/13 未拦截的原因：全用一次性临时数据目录，从未覆盖"重启后沿用持久库"的真实路径（业主一次真实使用即命中）。另发现开发修复初版在**每次 emit 都全量拉线程事件取 max**——O(N) JSON 解析/事件，长会话成本爆炸，违反 SPEC §11 成本护栏。

**修复**：Store 增 `maxSeqOf`（`SELECT COALESCE(MAX(seq),0)`，走 PK 索引）+ EventBus 进程内 cache-once——每线程每进程仅恢复一次水位，热路径零扫描。

**工法卡（单位层）**：①单调节点（seq/计数器/游标）跨进程生命周期必须从持久层恢复水位，内存态只是加速；②持久化修复要过性能眼——"能跑"与"每次全表扫"不是同一档交付。

## 2026-11-15 [项目] 僵尸 running turn 永久锁死线程（A12 崩溃恢复缺失，业主实测锁死复现）

**症状**：旧线程永远 `turn_in_progress`，任何新消息都被 409 拒绝。库内证据：turn 行 fc4db696 状态 running、created_at=昨晚 23:46:50——正是 seq bug 当晚炸掉的那次发送：createTurn 成功 → 事件落库抛 UNIQUE → startTurn 中途夭折 → turn 行永远 'running'，线程永久锁死。

**修复**：①启动清扫（SPEC A12 / 原版 interrupted-turn-recovery 语义）：boot 时 `listRunningTurns()` 全部收敛 aborted + 发 turn_aborted 事件（stderr 打 recovered 条数）；②startTurn 包 try/catch：createTurn 之后任何抛出 → finishTurn(failed) 再抛，不再留僵尸行。

**工法卡（单位层）**："先插行再发事件"的写路径必须带中途失败兜底；进程被杀/中途异常遗留的 running 行必须有启动收敛，否则一个死 turn = 一条死线程。

## 2026-11-15 [项目] 界面模型显示不实（壳遗留预设 id 直写 thread.model）

**症状**：composer 选 glm-4.5（壳硬编码预设 `DEFAULT_COMPOSER_MODEL_IDS`，壳不可改），消息标签显示 glm-4-air，业主质疑"真实测试没用 GLM 5.3 flash"。

**事实**：内核从不转发模型名给 opencode——opencode.json 全局钉 `glm-coding-plan/glm-5.3-flash`，实际服务模型恒定；但 thread 建档时 `body.model`（壳预设 id）直写库，单查回显造成显示不实。另取证：config.model 实际是壳推的遗留值（deepseek-flash），是 config_mismatch 契约的镜像字段，不可改。

**修复**：新增 `servedModel`（哨兵过滤后的真实服务模型）单独走线进 http-server；thread 创建/单查/turn 三处钳制到 servedModel；config.model 原样保留供壳契约。旧线程存量 model 值由单查覆盖，无需迁库。

**工法卡（单位层）**：对外只暴露一个服务模型的运行时，"契约镜像字段"与"实际服务值"必须分离走线；显示链路正确性以服务端实收为准（本次 sidecar opencode.json 一锤定音）。

## 2026-11-15 [项目] 附记：业主当晚 turn failed 的原始死因 = 智谱 429 余额不足

事件流取证：昨晚 23:41 的 turn 295d547f 失败报文 = `APIError 余额不足或无可用资源包,请充值 (429)`——Coding Plan 配额窗口被当日密集实测耗干，次日窗口刷新后同 key 真回复正常（probe-turn-delegate 绿）。非产品缺陷；界面当时叠加了模型显示不实+seq 主键横幅，观感即"全坏"。如实记录，避免误判。

**工法卡（单位层，归档补记 2026-11-15）**：同一 429 报文有两种成因世界（配额耗尽 vs 端点错配）——归因前先核对自己链路的实收端点与配额状态；归因修正要与原始失败条目并档（本条即次日"首配向导 GLM 预设"条的修正前置），错误归因不悄悄覆盖、以追加方式更正。

---

## 2026-11-15 [项目] 事件/条目载荷形状与渲染端契约不匹配——HTTP 探针全绿而界面零渲染（业主实测发现，本轮最大缺陷）

**症状**：App 里发消息，turn 在 runtime 侧正常完成、回复文本落库完好，但界面**从不出现在何气泡**；仅壳自己的乐观回显和错误横幅可见。所有 HTTP 级探针（probe-health/turn-delegate）全绿。

**取证（读渲染端 Workbench/AppShell bundle 反推真实契约）**：
- 渲染端合并规则：`assistant_text/assistant_reasoning` 的 `item_created/item_completed` **直接忽略**（emitItem switch 直接 return），助手气泡**只**从 `assistant_text_delta/assistant_reasoning_delta` 渲染，取 `event.item.text` 整体替换——收尾文本必须以 delta 形式补发。
- 事件载荷必须与原版 contracts/events.js 同构：判别字段 `kind`、时间戳 ISO 字符串、字段 camelCase 平铺（无 data 包装）、item 为完整合同对象（含 role/status/createdAt）。我方此前：snake_case + payload 子对象 + 数字时间戳 + 收尾发 item_completed——渲染端全部丢弃。
- 心跳必须是完整事件帧（`event: heartbeat` + seq，原版 routes/events.js 用 allocateSeq），SSE 注释行（`: heartbeat`）在壳代理 parseSseData 解析为 null，永不标记连接健康。

**修复**：runtime 事件层整体对齐原版契约——ContractEvent/TurnItem/ContractThread 三形状 + delta 携带完整累积 item + 心跳事件帧 + 线程 REST 响应 camelCase 化。

**工法卡（单位层）**：换壳工程中"HTTP 探针绿"只是自说自话——**载荷形状的最终规格在消费端代码里**（本例：渲染端 bundle 的 dispatch/emitItem/emitDelta），契约对齐必须以消费端实现为基准逐字段核对；探针要断言消费端真正读取的字段，而不是自己定义的形状。

## 2026-11-15 [项目] 内核 text part 回显用户原文（流式气泡先显示用户输入）

**症状**：流式过程中助手气泡先显示用户刚输入的文本（"发什么自己回什么是吧"），完成后才被真回复覆盖。

**事实**：opencode 内核在 assistant text part 创建时把用户 prompt 作为 part.text 种子下发（实测事件 317: text="ZAIMA"=用户输入 → 321: 清空 → 322: 真回复）。另发现用户消息回显也会产生独立 text part 事件，跨 part 串扰会互相覆盖。

**修复**：①创建时 seed 与用户 prompt 全等则置空（精确匹配守卫）；②text/reasoning 条目按 partID 隔离（Map<partId, item>），回显 part 与助手 part 各自独立。

**工法卡（单位层）**：上游流式事件的初始状态可能携带回显/种子文本——首帧内容要和已知输入做精确比对守卫；多 part 流必须按 partID 隔离状态，禁止单槽位变量。

## 2026-11-15 [项目] NSIS 安装包静默丢文件：eb 26.15.3 默认 BCJ2 压缩 vs 安装期 nsis7z 解码能力不匹配（视觉自测发现）

**症状**：同一 app-dir 重打的安装包装完仅 12,373 文件（基线 12,376），恰缺 4 个 ARM64 .exe（pip distlib t64-arm/w64-arm、setuptools cli-arm64/gui-arm64）；且 app-64.7z 体积比此前交付小 17.6MB。首次复装时安装目录随后整体消失，一度误判为并发卸载竞态。

**事实**：payload `app-64.7z` 内部文件列表与基线完全一致（15,534 条目 0 diff）——丢文件发生在**安装期**：eb 26.15.3 用新版 7za 默认对可执行文件套 BCJ2 分支转换器，而 NSIS 安装期的 nsis7z 插件只解 LZMA2/Copy/单流 BCJ，BCJ2 流被静默跳过。eb 26.15.7 上游已修（`installTimeDecodable: true`，#9983），r2 交付正是 BCJ 滤波的产物。另：安装目录消失 = NSIS 卸载器 `/S` 返回后仍有 TEMP 副本延迟清扫 `$INSTDIR`，卸载与重装之间必须留足间隔（ ft-uninstall2 的 sleep 3 不够，实测分钟级仍危险）。

**修复**：本机 eb 钉 26.15.3 的前提下，重打时注入 `ELECTRON_BUILDER_7Z_FILTER=BCJ`（archive.js 白名单滤波）→ 装后树与 app-dir 精确对账 12,376+1 全等。根治选项：升级 eb ≥26.15.7。

**工法卡（单位层）**：换打包工具链要先对账**装出来的树**，不是打包源树——"pack 成功+7z 列表一致"不等于"装出来一致"；安装器里静默跳过的解码缺口只能靠装后对账暴露。卸载→重装之间留足延迟，防卸载器 TEMP 副本迟到的 `$INSTDIR` 清扫吞掉新装内容。

## 2026-11-15 [项目] 首配向导 GLM 预设把 Coding Plan key 指到普通端点（paas/v4）→ 429 code 1113（视觉自测取证）

**症状**：GUI 首配（GLM + 粘 Coding Plan key）后发消息必报 turn failed；sidecar 实收 `opencode.json` baseURL=`https://open.bigmodel.cn/api/paas/v4`、model=`glm-coding-plan/glm-4-air`——与 .env 的 coding 端点/glm-5.3-flash 通道相悖。

**事实**：壳首配向导的 GLM 供应商预设目录把 `服务地址` 预填为普通端点 paas/v4（可编辑字段，用户没改就落进 `juscite-settings.json`），serve-entry 的 owner 裁定优先级（壳 env > .env）如实透传。Coding Plan key 的资源包只挂 coding 端点，打到 paas/v4 即 1113"余额不足或无可用资源包"——与配额无关（同 key 换 coding 端点立通）。当日 `附记` 的"配额耗干"归因对**本次失败路径**不成立：请求根本没到 coding 端点；配额仅是叠加风险。已在设置页把服务地址改为 coding 端点 + 默认模型 glm-5.3-flash 后全链路真回复（视觉证据 shot 21/23）。

**未修（壳侧，需业主裁定）**：向导预设目录属壳 bundle（不可改）。选项：a) 壳目录把 GLM 预设换成 coding 端点；b) runtime pick() 增加智谱预设哨兵（需扩 owner 已批准的全等哨兵清单，且会误伤真实 paas/v4 用户——b 有产品语义风险）。当前口径：用户在设置页显式选 coding 端点（可编辑字段，一次点击），文档写清。

**工法卡（单位层）**：供应商预设目录里"官方普通端点"与"订阅计划端点"是两个可用性世界——凭据类型与端点必须成对校验；转述他人归因（如"配额耗干"）前先核对自己链路的实收端点。

## 2026-11-15 [项目] 全量评审 48 条 findings 处置（2b 优化工程师轮）：真修 31 项 / 假驳 5 项 / 具名后置 4 项

**症状（评审面）**：对照 SPEC §1-§11 + feature-checklist + arch01/03/05，评审报 48 条（去重后 25 类），高severity 11 条集中在：§11 三护栏零落地、工具白名单未接线、interrupt(discard) 假成功、steer 假成功、多轮上下文丢失、usage/error/item_updated 零 emit、better-sqlite3 ABI 错位。

**根因与处置（真修，全部过 tsc+探针双门）**：
1. §11 护栏（turn-manager）：150s 静默看门狗 + 30min 硬上限（`JUSCITE_TURN_HARD_CAP_MS` 可调）+ 万条事件熔断；trip 走 Promise 竞态保证即时收敛，silence/storm→failed、hardcap→aborted，error 事件随发。实测：100ms 上限强制命中 → turn aborted + 具名消息（此前 60s floor 挡死小值测试，去掉）。150s 数值本身未实测（需 ≥150s 挂起 delegate），trip 机制经 hardcap 同路径验证。
2. 工具白名单（SPEC §5/§6）：每请求 `tools` 全关映射（tool.ids() 枚举 14 工具实测）+ 法律白名单正则放行（pkulaw-/yuandian/qcc-legal-，arch03 §1.5 原产品事实）+ opencode.json 静态拒 bash/edit/write/apply_patch；A6 具名降级「映射降级：白名单模式」写入 feature-checklist（probe-approvals 守卫）。
3. steer 假成功（SPEC §4）：三轮真内核实验定案——SDK 走 `/prompt_async`；busy 时内核 204 收下但**搁浅不执行**（内核 sqlite 取证：user 消息落库、无 assistant 回复）；最终机制=delegate 侧队列，session idle 时 runtime 主动补发（kernel 空闲态 prompt_async 实证执行）；sidecar 惰性启动窗口的 steer 进 warmup 缓冲。端到端实测：数数任务转向 → 回复含「转向成功」，usage=2、turn_completed 收敛。内核搁浅行为与升级相关，升级时须复测。
4. interrupt(discard)：turn 先标 aborted + 发 turn_aborted（此后 finishTurn 幂等挡住 completed 翻转）→ discard 删非 user items（store.deleteTurnItemsExcept）→ abort delegate；runTurn 侧 createItem 对 aborted 信号拒收（迟到写入复活已删 items 的竞态，probe-threads 首跑抓到）。StubDelegate abort 后不再补落 item。
5. 多轮上下文（A1）：thread→opencode session 复用（threads.opencode_session 列 + Store.get/setThreadSession；spec §7 schema 加列属具名扩展，ALTER 兼容旧库）。真内核实测：同线程第二轮答出第一轮暗号「石榴」。
6. settle 竞态：resolvers 在 prompt_async 之前接线（终态事件先到也能 settle）。
7. usage 必发（SPEC §11）：message.info tokens/cost 映射 usage 事件（按 message id 防重）；stub 发诚实零值；/v1/usage 从 501 stub 改为聚合查询（按线程+总计）。真内核流中 usage 事件实测出现。
8. P0 kind 补发：error（失败/护栏路径）、item_updated（tool 部件状态迁移）。
9. heartbeat 水位（SPEC §3）：心跳帧持久化入 events（消费 seq 的事实标准保留），否则重启后心跳 seq 被真实事件复用、Last-Event-ID 客户端静默丢事件。probe-sse 含「重启后按重启前水位重连必须收到新事件」回归样本，PASS。
10. events.created_at 按 §7 存整型毫秒（线材仍 ISO——渲染端契约）。
11. http/路由面：JUSCITE_HOST env 接入（实测 127.0.0.2 绑定）；capabilities 五键如实 unavailable（decision #9）；P1/P2 具名 501 stub 补齐（attachments/memory/knowledge/skills/runtime-tools/model-generate/workspace-status/review/data-compliance）；turn attachments 非空 501 拒绝不静默丢。
12. stderr 脱敏 + stdout 排水（redact 三正则；管道 64KB 阻塞面消除）；apiKey 改 `{env:JUSCITE_PROVIDER_API_KEY}` 间接引用（arch03 §1.2 原产品写法；内核插值实测哨兵命中、无字面量残留）；generation 守卫修正（gen 参数化 + 失败路径 gen-aware，不再互相污染状态）；死代码清理（writeSseComment/startHeartbeat/allocateSeq/getLastError/partTypes/part.delta 死分支/`(this as any)`）。
13. ABI（SPEC §10）：better-sqlite3 钉死 12.11.1（^12.4.1 漂移是 12.10/12.11 双版本根源）；新增 packaging/scripts/verify-native-abi.mjs（ELECTRON_RUN_AS_NODE 加载门禁，FAIL 时给 prebuild-install 修复命令）。
14. 探针面（SPEC §9）：新增 probe-threads（CRUD/turns/steer/interrupt-discard/409/validation）、probe-sse（seq 单调/since_seq/Last-Event-ID/心跳持久化/重启水位）、probe-approvals（501 具名 stub + capabilities 如实 + A6 降级记录在档）；probe-health 弃用 race 读帧（在途 chunk 丢失，同 probe-turn-delegate 已踩坑）改专用 readLoop；probe-turn-delegate 诊断字段 i.type→i.kind；vision-retest 绝对路径锚定 import.meta.url；diag-opencode stderr 脱敏 + idle 未达 exit 1（原 exit 0 假绿）。
15. 文档：spec §5 reasoning 行勘误补齐（与 text 行一致，owner 既有裁定）；feature-checklist A4/A6/A7/A10/B1/B5/C1-C4/D2 具名降级/后置记录（决策 #9）。

**假驳（含反证）**：
- heartbeat 消耗 seq 违约：owner 已裁定原版行为优先，SPEC §3:74 已勘误（escalation 裁决原文在案）；本轮只修其重启丢事件后果（见 9）。
- info.model 回显致 config_mismatch 恒真：improvement-log 2026-11-15 业主裁定 config.model 是契约镜像字段不可改。
- sessionID 过滤键类型失配：钉定内核 1.19.5 线材实测隔离成立（并发检查 PASS），SDK 类型是生成物；升级复测已在案。
- check-import-boundary.mjs 缺失：文件在位（owner cf78999 已补），本轮实跑 PASS。
- 十二项核对表条目：信息性汇总非缺陷。

**具名后置（非本轮范围，记录在 feature-checklist）**：upstream-doc-tools 18 工具 MCP server（B1/B5）、officecli 直连注入、probe-shell/im/package（打包期）、150s 静默数值实测。

**验证（全部本轮实跑）**：`node runtime/node_modules/typescript/bin/tsc -p runtime/tsconfig.json` 绿；probe-health/probe-threads/probe-sse/probe-approvals/check-import-boundary 全 PASS；probe-turn-delegate 真内核 PASS（usage 事件在流）；多轮上下文、steer 端到端、护栏命中、JUSCITE_HOST、{env:} 插值、tool.ids 枚举各自专项实测 PASS。真内核共耗 6 轮短对话（decision #10 授权口径内）。

**工法卡（单位层）**：
- 上游「忙时排队」类行为必须真内核实证（端点、时序、落库三查）：本轮 SDK 端点 ≠ 裸测端点、忙时收 204 但搁浅不执行——三层假设全被事实推翻，最终以「runtime 侧队列 + idle 补发」落地。凡是「应该会」的集成行为，先取证再接线。
- 单调节点（seq/水位）的「占号不落库」帧=重启后丢事件源；心跳这类非业务帧也要么落库要么不占号，二选一必须显式。
- 护栏默认值要留可测缝：floor/下限挡住小值验证时，护栏等于没测过。
- 探针的 exit 0 必须与断言绑定：等不到关键标志却 exit 0 的诊断脚本比没有更糟（假绿）。
- 凭据落盘一律 {env:VAR} 间接引用（内核支持插值就别写明文），spawn env 注入真值。
- 交付树原生模块 ABI 用「目标运行时加载」门禁验证（ELECTRON_RUN_AS_NODE + require），robocopy 全量拷贝和 npm 重装都会无声带错 ABI。

## 2026-11-15 [项目] 评审第 2 轮双门「exit 1」为门禁调用路径叠加，非代码回归（本轮复核全绿）

**症状**：第 2 轮收到双门反馈 tsc/probe-health exit 1，报 `Cannot find module '...\juscite工作区\juscite\juscite\...'`——路径出现 `juscite\juscite` 双段叠加；且 findings 清单与第 1 轮逐字节相同（第 1 轮已全部处置）。

**取证**：`ls '<local>/1.法律工作区/juscite工作区/juscite/juscite'` → No such file or directory（双段目录不存在）。两种锚定方式本轮实跑全绿：①仓库根 `<local>/1.法律工作区\juscite工作区\juscite`：`node runtime/node_modules/typescript/bin/tsc -p runtime/tsconfig.json` → TSC_OK、`node probes/probe-health.mjs` → PASS；②工作区根 `<local>/1.法律工作区\juscite工作区`：`node juscite/runtime/node_modules/typescript/bin/tsc -p juscite/runtime/tsconfig.json` → TSC_OK、`node juscite/probes/probe-health.mjs` → PASS。复核全探针：probe-threads/probe-sse/probe-approvals/check-import-boundary 全 PASS，probe-turn-delegate 真内核 PASS（本轮实跑，耗 1 轮额度）。修复标记在树核验：discard(4)/steerQueue+fireSteer(11)/JUSCITE_HOST(1)/restrictedTools+toolIds(7)/{env:} apiKey(2)/护栏三常量/四个新文件，`git diff --stat` 19 files +544/−127 与第 1 轮收口一致。

**结论**：门禁失败是 harness 调用命令时 cwd 与 `juscite/` 前缀叠加所致（命令相对路径含 `juscite/` 而 cwd 已在仓内），代码无回归；处置清单与第 1 轮一致（真修 21 组/假驳 5/具名后置 4）。

**工法卡（单位层）**：给门禁/harness 交命令时必须写明「在哪个目录执行」或干脆给绝对路径——双段路径报错（`a\a\b`）是 cwd 与相对前缀叠加的指纹，见到先查调用锚点再怀疑代码；复核轮先证明「失败可复现性」，路径无法复现即证明是调用面问题。

## 2026-11-15 [项目] 双门连续两轮「exit 1」终判：harness 调用路径叠加（juscite\juscite 双段），代码门禁实际全绿——失败如实留档，待门禁方修调用锚点

**门禁结果（连续两轮相同）**：tsc exit 1 ｜ probe-health exit 1，报错均为 `Cannot find module '<local>/1.法律工作区\juscite工作区\juscite\juscite\runtime\...'`（及 `...\juscite\juscite\probes\probe-health.mjs`）——路径含 `juscite\juscite` 双段叠加。

**取证（截至收工时点实跑）**：
- 报错路径目标不存在：`ls '<local>/1.法律工作区/juscite工作区/juscite/juscite'` → `No such file or directory`（仓内并无 juscite 子目录；harness 把 `juscite/` 前缀的相对命令叠加在了已位于仓根的 cwd 上）。
- 仓库根锚定（SPEC 推荐形态）收工复跑：`node runtime/node_modules/typescript/bin/tsc -p runtime/tsconfig.json` → **TSC_OK**；`node probes/probe-health.mjs` → **PASS**（ready/health/401/list/info/turn-lifecycle/sse-replay）。
- 工作区根锚定（上一轮已验）：`node juscite/runtime/node_modules/typescript/bin/tsc -p juscite/runtime/tsconfig.json` → TSC_OK、`node juscite/probes/probe-health.mjs` → PASS。
- 第 2 轮复核面（probe-threads/probe-sse/probe-approvals/check-import-boundary/probe-turn-delegate 真内核）当时全部 PASS；`git diff --stat` 19 files +544/−127 与评审收口一致，收工前无新改动。

**无法闭环的原因**：门禁命令由父工作流 harness 持有并按其自身 cwd 拼装，不在本工作区可修范围；两种正确锚定均已实测可用，harness 只需二选一：①cwd=仓库根（`<local>/1.法律工作区\juscite工作区\juscite`）执行 `node runtime/node_modules/typescript/bin/tsc -p runtime/tsconfig.json` + `node probes/probe-health.mjs`；或 ②cwd=工作区根执行带 `juscite/` 前缀的同组命令。拒绝在本仓内建自指 juscite 目录/链接去「喂饱」错误路径——那会在打包 robocopy /E 与 git 里制造递归灾难，属掩盖而非修复。

**双门真实状态（按可复现口径）**：tsc 编译 PASS、probe-health PASS（收工时点实跑如上）；「exit 1」为调用面工件，非代码回归。评审处置（真修 20 组/假驳 5/具名后置 4）维持不变。

**工法卡（单位层）**：`a\a\b` 型双段路径 MODULE_NOT_FOUND 是「cwd 与相对前缀叠加」的指纹，见到先查调用锚点；交付门禁命令必须写明执行目录或给绝对路径。失败留档不删：本条与第 2 轮条目并存，两次失败同一根因、证据各自独立落档。

## 2026-11-15 [项目] 评审第 2 轮：findings 集与第 1 轮全同；双门反馈的 exit 1 是路径双重化调用伪影，非编译/探针回归

**双门反馈取证**：报错路径 `…\juscite工作区\juscite\juscite\runtime\…`（juscite 段双重）。实测：①`ls juscite工作区/juscite/juscite` → 不存在（无嵌套目录）；②在仓根以工作区相对路径复跑 `node juscite/runtime/node_modules/typescript/bin/tsc -p juscite/runtime/tsconfig.json` → 逐字符复现同一 MODULE_NOT_FOUND——门禁以**仓根为 cwd 却用了工作区根相对路径**。

**本轮全量复验（仓根 cwd + 仓相对路径，全部实跑）**：`node runtime/node_modules/typescript/bin/tsc -p runtime/tsconfig.json` → TSC_OK；`node probes/probe-health.mjs` → PASS；probe-threads / probe-sse / probe-approvals / check-import-boundary 全 PASS；probe-turn-delegate 真内核 PASS（流含 usage，回复非 stub）。第 1 轮全部处置维持：树内修复标记在位（grep HARD_CAP_MS=4、steerQueue=8、deleteTurnItemsExcept=2、具名 stub 段在 http-server），findings 集逐条比对与第 1 轮完全相同，处置结论不重复展开（见上一条总账）。

**工法卡（单位层）**：门禁/探针调用报 MODULE_NOT_FOUND 时先比对报错路径与真实仓层级——路径段双重化=调用方 cwd 与路径基准错配，不是被测物损坏；处置方式是「复现伪影 + 正确路径全量重跑」，不据此改被测代码。

## 2026-11-15 [项目] 双门第二轮再未过（第 3 次 MODULE_NOT_FOUND）：门禁路径基准错配未修，被测代码无恙——收工留档

**门禁结果（第 3 次反馈，与第 2 次逐字符同型）**：tsc exit=1 ｜ probe-health exit=1，报错均为
`Cannot find module '<local>/1.法律工作区\juscite工作区\juscite\juscite\{runtime\node_modules\typescript\bin\tsc | probes\probe-health.mjs}'`
——`juscite` 段双重化。

**本轮取证（全部实跑，命令与输出在案）**：
- `ls juscite`（仓根）→ `No such file or directory`：嵌套目录不存在，报错路径指向的位置在仓库里根本不存在。
- 在仓根以工作区相对路径复跑两命令（`node juscite/runtime/node_modules/typescript/bin/tsc -p juscite/runtime/tsconfig.json`、`node juscite/probes/probe-health.mjs`）→ 逐字符复现门禁的两条 MODULE_NOT_FOUND。结论：门禁以**仓根为 cwd、却用了工作区根相对路径**（正确组合二选一：仓根 cwd + 仓相对路径，或工作区根 cwd + `juscite/` 前缀路径）。
- 正确路径双门（仓根 cwd + 仓相对路径）：`node runtime/node_modules/typescript/bin/tsc -p runtime/tsconfig.json` → **TSC_OK**；`node probes/probe-health.mjs` → **PASS (ready/health/401/list/info/turn-lifecycle/sse-replay)**。

**处置与边界**：被测代码零改动（不据伪影改被测物）；门禁脚本由父工作流持有、不在本工作区（同 2026-11-14『组装门禁 version=读不到』条的边界），无法从这里修它的 cwd/路径基准。**待门禁方输入**：把双门的路径基准改为与其实际 cwd 匹配（仓根 cwd 配 `runtime/...`、`probes/...`；或工作区根 cwd 配 `juscite/...`）。被测侧现状：上一条总账（2026-11-15 评审 48 findings 处置）的全部修复在树内，六项验证（tsc/probe-health/probe-threads/probe-sse/probe-approvals/import-boundary + 真内核 probe-turn-delegate）均以正确路径 PASS。

**工法卡（单位层）**：同一伪影连续两轮判"未过"时，失败要按**轮次分别留档**（每轮的门禁输出、复现命令、正确路径结果各自在案），且收工前明确"块点在调用方、需要谁修什么"——留档的目的是让下一个会话能一次对准，而不是重新排查一遍。

---

## 2026-11-15 [项目] 深挖 Bug 专项收口：三路审查去重 23 缺陷（22 confirmed）+ 35 个新探针（回归 9/复现 23/压测 3，连同 rig.mjs 底座共 36 个新文件）全绿；「150s 静默数值未实测」欠账补测

**过程**：针对性复查（01，HEAD 24d9308）/ 分层递归抽查（02）/ 对抗证伪（03，HEAD 82442c2）三路独立审查 → 统一台账去重 23 条（原始 26 − 3 对合并；高 2 / 中 12 / 低 9；cross-confirmed 3 条=BH-01/03/04）→ 本轮新增 35 个探针**全部实跑到通过**（探针本体 35=回归 9+复现 23+压测 3；连同共享底座 rig.mjs 共 36 个新文件——manifest"36 个新探针"为文件数口径，见 `docs/defect-probe-map.md` §七；cwd=仓根、零模型额度：stub + node 假内核承接 sidecar spawn）：回归 9 条全绿（73 checks）、复现 23/23 BUG-CONFIRMED 且 exit 0、压测 3 条。交付四件：`docs/bug-hunt/00-ledger.md`（台账）、`docs/bug-hunt-report-0.2.0.md`（缺陷报告）、`docs/fix-queue.md`（修复队列 22 单=FIX-01..21 缺陷单+FIX-22 契约对表遗留补录单，另取证挂账 2 单）、`docs/contract-alignment-table.md`（契约两端逐字段对表）。

**基线注记**（任务书模板变量到达时未替换，本注记编译自 `docs/bug-hunt/00-ledger.md` §基线注记 + 探针 manifest 回归面口径）：三路起点全绿、无起点回归——01 路 tsc + probe-health/threads/sse/approvals/deferred-stubs/crash-recovery + check-import-boundary 全绿（本轮 tsc 复跑 TSC_OK）；02 路同口径深夜基线全 PASS；03 路 tsc TSC_OK + probe-health（18871）+ probe-sse（18872）PASS。

**要点发现**（证据逐条在 bug-hunt-report-0.2.0.md）：
- **高 2 条**：BH-01 GET /v1/threads/:id 缺 `turns[]`——五条 IM 通道 + Schedule 取结果整体死路（壳真实节奏 1.5s×120s 必然超时；探针以 3s 压缩死限复刻判停逻辑，221 次轮询均不收敛而 runtime 侧 turn 已 completed），GUI 全绿掩盖 IM 全盲（三轮未抓到的根因=feature-test 决策 7 把 IM 定"启动级"零流量）；BH-02 delta 携带全文 vs 消费链三方增量语义——此前修复把"每条 delta 携带完整累积 item"当对齐口径属**误读**，且该误读已写进 `probe-regress-event-shape.mjs` delta-2/delta-3 断言（:53-67），修复必须同批翻转探针否则回归与复现互斥。
- **sidecar 生命周期三连**（BH-07/08/09）：预热窗口 abort 永不到达内核（prompt 照发烧配额）；死亡后 execute/live 滞留 + 同线程下一 turn 双 turnId 重复发射；重启后 client 端点陈旧（`reset()` 注释写了"重启后调用"但全仓零调用）。
- **守卫不对称族**：discard 修了 items 落库通道、漏了事件 emit 通道（BH-03，丢不干净+写进永久账本）；steer 面三缺口（BH-05 静默清队列/BH-06 补发不带白名单/BH-22 孤儿滞留）。
- **「150s 数值未实测」欠账补测收口**（本日志前条评审总账的具名后置项）：SILENCE_MS 无 env 旋钮，以真值实测 trip=150,958ms（首轮）/150,873ms（复跑）→ failed + "silent for over 150s" + 线程解锁。护栏其余档实测：hardcap 150ms 档 189ms 内 aborted+具名 error+解锁；eventstorm 10050 条 67ms 收敛 failed+"event storm breaker"。
- **压测面**（3 探针：probe-stress-concurrency / probe-stress-faultinjection / probe-stress-longsession，指标按 manifest 压测段与清单顺序对应整理）：8 线程并发全 200/236ms/seq 严格单调（concurrency）；sidecar kill -9 后 runtime 存活、重生 230ms、同库 kill -9 重启清扫+水位续 max 之上（faultinjection）；5000 条事件重放 13.5-15.1ms、膨胀表单 emit 0.24ms、6 次起停零进程/端口残留（longsession）。
- **无法 runtime 探针覆盖项**已具名替代口径（`docs/defect-probe-map.md` §五）：NSIS BCJ2→装后树对账（12,376+1 全等）；组装门禁 version→产物 self-describe 对账单；GLM 预设（壳侧未修）→设置页显式 coding 端点 + 业主裁定后可入 envchain 哨兵档；门禁 exit 1 路径叠加=调用面工件。
- **工作树注记**：35 个探针 + rig.mjs 底座（36 个新文件）与 docs 为未跟踪新文件未 commit；3 个 repromats .mjs 的 git M 为前会话遗留（mtime 10:54-10:55 早于本会话首文件 11:30，未触碰）。

**修复队列**：`docs/fix-queue.md`——FIX-01..FIX-21（confirmed 按严重度）+ FIX-22（契约对表遗留补录单：tool_call_started/finished 死帧，补 item 或停发）+ EV-01（BH-23 真内核取证：role=user 的 part.updated 帧数 >1 即坐实）/EV-02（BH-13 in-vivo 定界，不阻塞修复）；三条施工红线：FIX-02 与回归探针 delta-2/delta-3 同批翻转、FIX-13 的 B 组对照三形态必须保持 [redacted]、FIX-14 修 packaging 资源树须与 E-3 哈希基线裁定联动；修复信号口径=复现探针跑出 exit 2（NOT-REPRODUCED）即缺陷已不在，断言随转回归守卫（defect-probe-map §七）。

**工法卡（单位层，从三路 findings 尾部工法素材提炼，出处随注）**：
1. 启动级通道类功能的取数协议要在消费端逐字段对表 + 逐语义等价回放（哑流量探针把壳的轮询循环抄进去）——否则启动级=零覆盖（01-素材1；BH-01 三轮全绿的根因）。
2. 守卫面按"写出通道"枚举而非按"表"枚举：同一逻辑写 N 条通道（store/事件/SSE）守卫逐通道过清单；丢弃类操作后问"还有哪几条数据会继续流出"（01-素材2 + 03-素材2 合并；BH-03）。
3. 契约对表沿"事件→代理合并→sink 消费→状态归约"四层走到底，每层注明语义动词（替换/追加/合并）——字段名全对、语义错照样翻车（03-素材1；BH-02）。
4. 消费端每个 `?? 默认值` 兜底都标注并问"默认值路径的代价是什么"——碰巧能用的兜底是隐藏依赖，代价只在长会话显形（03-素材3；BH-01 全量重放面）。
5. 排队补发类机制（steer/重试/缓冲）的失败分支与成功分支同权测试；mock/假内核注入（constructor seam）确定性造"补发瞬间目标不可达"窗口，断言落在线材（实参/时序）不落内部状态（01-素材3 + 02-素材1 合并；BH-05/06/07）。
6. 脱敏正则按本产品凭据的真实形状建阳性集（集A 漏网/集B 命中对照探针即模板）：智谱 key 是 hex.secret 无前缀形态，通用 sk- 前缀正则天生失明（01-素材4；BH-13）。
7. 内核/sidecar 契约的"兜底腿"显式记账（哪条主腿哪条兜底）——readiness 单腿依赖是内核升级的第一断点（01-素材5；R-06 附带事实①）。
8. 杀进程的测试要区分杀谁：taskkill /T 树杀会掩盖被测行为造成假绿，必须用与壳 watchdog 等价的单进程强杀；跨 bash/PS 复杂查询一律落 .ps1（02-素材2；清白 8）。
9. 重启类缺陷盯"谁跟着重启、谁没跟"：grep 每个 teardown/restart API 的调用点数，0 调用=生命周期图未闭合（02-素材3；BH-09 reset() 零调用即此法抓出）。
10. "内存缓存 + 持久层真值"模式：要么写入侧冲突自愈（捕获 UNIQUE 后重读水位重试一次），要么存储打开加单实例探针，并在注释写明单写者假设（02-素材4；BH-04）。
11. 批量重放先探一行再 committed："先发 200 表头再逐行解析持久数据"的路径，第一行解析失败=零字节静默断流（02-素材5；BH-10）。
12. 护栏要测"输的姿势"不止"赢的姿势"：Promise.race 型护栏覆盖"被护栏对象先完成"次序，尤其同步/异步混合的 delegate（03-素材4；BH-20）。
13. 无背压 SSE=定时内存炸弹：res.write 返回值必须处理，零消费 socket 的实测数字（~1MB payload→+13MB RSS）应进验收门槛（03-素材5；BH-19）。

---

## 2026-11-15 [项目] 深挖修复批1-5 收口：FIX-01..FIX-22 全部已修（22 单/5 提交），复现探针同批翻转为回归守卫，记账轮独立复核全绿

**施工（git log/diff 逐批取证）**：五提交覆盖 22 单——批1 `bbe3dc5`（FIX-01 IM 轮询契约 turns[]/latestSeq + FIX-12 items 收敛 + FIX-02 delta 增量语义）；批2 `f420d4b`（组A FIX-03/07 emit 守卫同出口 + 组B FIX-05/06/21 steer 面）；批3 `384437b`（组C FIX-08/09 sidecar 生命周期：护栏当刻收口 + client.reset() 接线）；批4 `47cd12f`（FIX-04 水位冲突自愈 / FIX-10 坏行容错 / FIX-11 usage 子对象 / FIX-13 脱敏增补 / FIX-14 pipeline.py import json）；批5 `9947d67`（FIX-15 列表面钳制 / FIX-16 畸形与编码 400 档 / FIX-17 三 DELETE 具名 501 / FIX-18 SSE 背压 / FIX-19 同步风暴熔断 / FIX-20 attachmentIds 501 / FIX-22 死帧补 item 选①携带方案）。

**三条施工红线均守住**：①每个提交的 diff stat 同时含 runtime 修复与其 probe-bug-bhNN.mjs（git show --stat 五批逐批核验），bh01-22 文件头均已改注"回归守卫/已翻转"；FIX-02 红线的 probe-regress-event-shape delta 断言与修复同在批1 提交，part-echo 未动（预判"仍成立"实跑 6 checks 绿验证）。②FIX-13 复核输出"六形态全部 [redacted]"——B 组对照三形态保持，增补未回退既有覆盖。③FIX-14 的 pipeline.py 修复落在 gitignore 的 packaging/out 资源树（.gitignore:7，commit diff 不可见；文件实况 `import json` 在位 pipeline.py:16，bh14 探针对 app-dir+baseline 双份守卫），产物哈希基线重建留待 E-3 业主裁定（探针 NOTE 明示不校验哈希）。

**记账轮独立复核（本日实跑，仓根 cwd，stub/假内核零额度，全绿）**：`node runtime/node_modules/typescript/bin/tsc -p runtime/tsconfig.json` → TSC_OK；回归 9 探针 ALL PASS 共 76 checks（event-shape 11→13 含 FIX-22 tool-1 新档、servedmodel 6→7 含 FIX-15 列表档）；翻转后 probe-bug-bh01..bh22 全部 exit 0（回归守卫口径）；压测 3 全绿（concurrency 7 / faultinjection 9 / longsession 6 checks，静默护栏真值 trip=150,919ms 复验在档）；FIX-10/FIX-18 验收点名的 probe-sse PASS + probe-leak-sse（L-04a）exit 0。

**挂账（不闭合项，如实）**：① SE-01 spec 勘误（"线材 delta=增量"一句）未入 spec-shim-runtime.md（:97-99 仍为内核事件勘误口径，验收写明业主裁定前置）；② contract-alignment-table.md §2.3 两行（:145/:151）仍记"无 item/死帧"、:230 仍列 FIX-22 为开口单——代码已修（tool-1 断言绿）而**对表行未翻**，文档侧待补；③ EV-01（BH-23 真内核取证）/EV-02（BH-13 in-vivo 定界）维持挂账（probe-bug-bh23 未翻转，设计如此）。

**工法卡（单位层）**：
- 「复现探针→回归守卫」翻转必须与修复同一提交——这是"缺陷修不掉"与"回归防不住"互斥的唯一解；验收只认翻转后口径 exit 0，不认施工方口头"已修"。
- 修复落在 gitignore 产物树（packaging/out）时 git diff 全盲——守卫必须直接盯文件本体（bh14 对 app-dir+baseline 双份断言即此），且台账要显式记"该修复不可见于 git"，防止后人按 diff 对账误判未修。
- 收口记账轮不信任施工自述：按队列验收门槛全量重跑（tsc+回归+全部翻转探针+压测+点名既有探针），把"已修"从 commit message 升级为可复现事实；复核时间戳与实跑命令随账留档。

---

## 2026-11-15 [项目] 稳定性三件收口（L5 watchdog 打包态实测 / G1 流水线五步全链 / H3 workspace/status 真实现）——`5843c55`，记账轮三探针+TSC 复核全绿

**施工（git show 5843c55 取证，9 文件 +992/−3）**：
- **L5 内核自愈**：新增 `probes/probe-l5-watchdog.mjs`（453 行）——打包态直跑 App（壳 spawn runtime、runtime spawn 假内核，零配额）。代码考古定案自愈链分工：壳 watchdog（15s×3 失败）只【杀】不拉，复活由主进程 SSE 重连循环（recoverRuntime，750ms 起步）承担；探针经壳公开 preload 桥 `window.dsGui.startSse()`（渲染端同款调用）武装真实链路后做三档：W1 外部击杀 runtime → 自动复活、W2 NtSuspendProcess 冻结 → watchdog 具名击杀窗 [30,55]s → 复活、F 档 sidecar 崩溃 → runtime 存活+sidecar 重生+客户端跟随新端点（FIX-09 打包态联动复验）。配套 `packaging/scripts/repack-lite.mjs`（105 行）把当前 runtime/dist 轻量重打进 app-dir，探针自验 byte-equal（产物过期即红）。
- **G1 流水线全链**：新增 `probes/probe-g1-pipeline.mjs`（211 行）——FIX-14 修后的两份资源树（app-dir + baseline-app-dir）node 驱动 python 跑 `ocr_agent.py pipeline` CLI 五步全链（合成买卖合同 txt 走 direct_read 路径，纯 stdlib），每树 4 checks：五步 banner 依序+「✅ 完成」、保存步四产物齐全且 JSON 字段对表、raw/working 与源文逐字节全等、CLI 终局干净。
- **H3 workspace/status**：GET /v1/workspace/status 从 decision-#9 的 501 具名 stub 升级真实现——`runtime/src/server/workspace.ts`（59 行，移植原版 LocalWorkspaceInspector 只读 dig：rev-parse/porcelain，git 字段 best-effort null；**修正原版 runGit 丢 cwd 的缺陷**，报告按意图指向请求目录，头注在案）+ `contract/types.ts` WorkspaceStatus 八字段 + http-server 路由注册（stub 行删除，probe-deferred-stubs 同步摘单）。

**记账轮复核（本日实跑，全绿）**：`node probes/probe-l5-watchdog.mjs` → **L5-PASS 20 checks**（W2 watchdog 具名击杀@48.1s 落 [30,55]s 窗、冻结→击杀→复活全程 51.2s pid 换新、F3/F4 sidecar 重生新 pid+新端口且客户端实打新端点）；`node probes/probe-g1-pipeline.mjs` → **REGRESS-GUARD PASS 8 checks**（双树五步含保存步全过、逐字节保真）；`node probes/probe-h3-status.mjs` → **ALL PASS 7 checks**（空 path/不存在/非 git 仓/脏仓/净仓/ISO 时间戳/无 token 401）；`node runtime/node_modules/typescript/bin/tsc -p runtime/tsconfig.json` → TSC_OK。

**如实注记（不闭合项）**：① L5 探针覆盖 watchdog 自愈链+FIX-09 联动，**不含**端口 fallback×50 与错误码族（runtime_offline/unhealthy/auth_required/config_mismatch）回归（grep 探针零命中）——feature-checklist L5 行维持 ◆ 注记口径；② G1 探针发现**新缺陷候选**：ocr_agent.py:308 终帧 print 对 IntakeDecision dataclass json.dumps → TypeError（五步全部完成之后的已知尾巴，壳实际走 `auto` 子命令不受累）——探针注明"另行上报"、未入 fix-queue，此处留档防丢；③ repack-lite 动过 app-dir 产物树，E-3 产物哈希基线重建仍随业主裁定联动（g1/bh14 探针均 NOTE 不校验哈希）。

**工法卡（单位层）**：
- 黑盒自愈链实测先沿"谁杀、谁拉、怎么武装真实链路"三问代码考古定案再动手——本例 watchdog 只杀不拉、复活在 SSE 重连循环；用壳公开 preload 桥（用户同款调用）武装被测链，不 mock 任何一环。
- 移植上游实现要逐行对意图：原版 runGit 丢弃 cwd 属上游真缺陷（报告打错目录），照抄=复制缺陷——移植即修正并在头注留档差异。
- 打包态探针的前置是"探针与产物同步"：轻量重打+探针自验 byte-equal、过期即红，防止拿旧壳测新代码得出假结论。

---

## 2026-11-15 [项目] B2 · SPEC §11 七项护栏逐项盘点与补齐：①⑦共享模块落成、②限流器就位、③旋钮化、⑥提示词层补件——固化探针 probe-b2-guardrails11（20 checks）+ 相关回归全绿

**盘点结论（七项逐项：已实现 / 本批补齐 / 证据）**：

| # | 护栏 | 结论 | 证据 |
|---|---|---|---|
| ① | 工具输出截断（>8000 头4000+尾1000+标注；清单>100KB 计数摘要） | **本批补齐**（此前全缺） | 落点两处均无收口：mcp-server.ts tools/call 线材文本裸 JSON.stringify 直发；delegate tool_result 镜像直存 state.output。本批新增 `runtime/src/tools/output-guard.ts`（truncateToolText / summarizeOversizedLists / boundToolPayloadText / boundToolOutput）并接线两面（mcp-server.ts tools/call 三处 send；opencode-delegate.ts tool_result item）。触发实测：S1-1 真子进程 todo_write 21KB→raw=5076 含省略标注且端点仍全量 200 条（截断只作用模型面）；S1-2 113KB 清单→{count:99,truncated:true} 摘要 raw=210；S1-3 delegate 镜像 9000 字符→store+tool_call_finished 事件均 5074 有界；S1-3b 小输出 "ok" 保形 |
| ② | 检索注入限流（≤2000 token、top-N、引用化） | **本批补齐限流器；载体待 C 类端点** | 载体现为具名 501 stub（decision #9；SPEC 落点原文"C 类端点实现时"；ROADMAP 排 B3/C2 后批）——端点未实装即无注入面。本批新增 `runtime/src/server/retrieval-limit.ts`（limitRetrievalInjection：保守 CJK token 估算、top-N=8、每源预算粗裁+尾丢兜底、`>` 引用块+来源行），端点实装时强制接入（模块头注明）。触发实测：S2-1..4——30 源×长摘录→estimate=1600≤2000、included=8/30、引用化在位、2 短源不误伤 |
| ③ | 静默 150s 收尾 | **已实现+已实测（复核口径，复核通过）** | turn-manager.ts SILENCE_MS=150_000 + watchdog trip('silence')→failed+具名 error+解锁（B0 起在位）。本批仅加 env 旋钮 JUSCITE_TURN_SILENCE_MS（默认 150s 不变；watchdog tick 随短预算等比缩小）使缩短档可真实触发。复核实测：S3 子进程 400ms 档 failed+"silent"+解锁 elapsed=422ms；真值档复跑 probe-stress-longsession B1 trip=150,810ms（150s 默认未被旋钮改动坐实） |
| ④ | 单 turn 硬上限 30min（env 可调）+事件数熔断 | **已实现** | turn-manager.ts HARD_CAP_MS（JUSCITE_TURN_HARD_CAP_MS）+EVENT_CAP=10_000（B0 起在位；FIX-19 同步路径熔断）。复核实测：S4 子进程 400ms 档 aborted+"hard cap"+解锁 elapsed=428ms；既有 probe-regress-guardrails g-1/g-2（万条熔断/150ms hardcap）同轮复跑 ALL PASS |
| ⑤ | usage 必发 | **已实现（FIX-11，复核口径，复核通过）** | opencode-delegate.ts message.updated(finish)→usage 事件（嵌套 UsageSnapshot 子对象+平铺 tokens/cost 镜像，usageEmitted 按消息 id 去重）。复核实测：S5-1..3——120/45/0.0123 全字段到位、平铺镜像在位、同 id 重发不重复 |
| ⑥ | 工具白名单硬失败 | **结构层已实现；提示词层本批补齐** | 结构层（B0/A4 起在位）：writeConfig tools 静态 deny + delegate 每请求 deny-by-default 映射+法律白名单正则（probe-regress-tools 5 checks 复跑绿）。本批补 SPEC 行内点名的提示词约束：opencode-runtime writeAgentRules 落 AGENTS.md 于 sidecar cwd（opencode 标准 project-rules 位）——未配置外部来源→「不可核验」标注、禁 raw-curl gov.cn 绕行、引用只走白名单法律工具。触发实测：S6-1 未配置源 id（rawcurl_govcn/mcp_faban_fetch）恒 false；S6-2 真 sidecar spawn 读回 opencode.json 静态 deny；S6-3 AGENTS.md 随配置落盘（317B，含三要素）。注：内核是否采读 AGENTS.md 未做真内核取证（零额度），机制在位、采信待 in-vivo——与 EV-02 同类口径 |
| ⑦ | 危险路径防护（附件/知识库/合规路径逃逸） | **plan 面已有；共享守卫本批落成；C 类端点 501=fail-closed** | 既有：createPlan 双行 containment 检查（mcp-server.ts，B2-1 起在位）。本批：新增 `runtime/src/server/path-guard.ts`（resolveUnderRoot：NUL 拒+词法规范化+relative containment，../链/盘符切换/UNC 统一拒绝），createPlan 改走共享守卫（原双行实现并入）。附件/知识库/合规端点现 501 具名 stub——无路径面即无逃逸面。触发实测：S7-1 模块九向量（../×3、盘外绝对、UNC、NUL 拒；根内相对/根内绝对放行）；S7-2 真 MCP create_plan 逃逸实参→具名 isError+零落盘（词法门先拦，共享守卫为纵深）；S7-3 knowledge/data-compliance/attachments 路径载荷→501 not_implemented |

**施工面**：新增 3 模块（runtime/src/tools/output-guard.ts、runtime/src/server/retrieval-limit.ts、runtime/src/server/path-guard.ts）+ 新探针 probes/probe-b2-guardrails11.mjs（20 checks，七项各一档触发断言）；改动 4 文件（tools/mcp-server.ts、delegate/opencode-delegate.ts、delegate/turn-manager.ts、delegate/opencode-runtime.ts）+ probe-regress-guardrails.mjs 头注同步（silence 旋钮事实）。SPEC 无冲突项（②"C 类端点实现时"与 ROADMAP B3/C2 排期一致，无 erratum 候选）。

**验证（本日实跑，仓根 cwd）**：tsc TSC_OK；probe-b2-guardrails11 ALL PASS（20）；直接相关回归全绿——regress-guardrails 5 / regress-tools 5 / regress-event-shape 13 / regress-part-echo 6 / b2-a4 60 / b2-a6 43 / b2-a7 40 / b2-p1 17 / bh08 / bh09 / bh11 / bh12 / bh20 / bh22 翻转守卫 / health / sse / envchain 23 / session-reuse 5 / turn-delegate（真内核）/ stress-longsession 6（B1 真值 150,810ms 复验）。

**如实注记**：① runtime/dist 已更新，packaging/out/app-dir 产物树随之过期（probe-l5-watchdog 的 byte-equal 自验会红）——按既有口径由 repack-lite + E-3 哈希基线裁定联动，本批不动 packaging；②限流器暂无运行时调用方（载体未到），为 B3/C2 端点实装时的强制收口件，探针直接触发验证其约束力。

---

## 2026-11-15 [项目] B2 批次五件记账收口（A4/A6/A7/P1 事件族/§11 盘点，五提交）——记账轮 tsc+8 探针复核全绿；功能清单与 spec 行注记同步

**施工（git show 逐件取证，五提交）**：B2-1 A4 `0406e9c`（thread-ops.ts 659 行五端点 fork/goal/todos/compact/resume-thread + mcp-server.ts 三工具 goal/todo/create_plan + store/contract 扩展）；B2-2 A6 `714b71f`（approval-gate.ts 196 行：delegate 拦截→卡片→裁决→放行/拒绝，旧 501 stub 摘除、probe-approvals 改版真裁决面）；B2-3 A7 `544ebe4`（user-input-gate.ts 276 行：questions[]→表单→回填→继续，决策 #9 后置解除）；B2-4 P1 事件族 `b99b4a1`（pipeline_stage/tool_call_ready/tool_result_upload_wait/tool_storm_suppressed 四 kind 补齐，载荷按原版 contracts/events.js 与渲染端实读点取证，风暴断路器从只断流改断流+具名事件）；B2-5 §11 盘点 `c3aba70`（七项逐项盘点与触发实测详见上一条施工方条目，不重复记账）。

**记账轮复核（本日实跑，仓根 cwd，全绿）**：tsc → TSC_OK；probe-b2-a4-threadops **ALL PASS 65 checks** / probe-b2-a6-approval **46 checks** / probe-b2-a7-questions **40 checks** / probe-b2-p1-events **17 checks** / probe-b2-guardrails11 **20 checks**（施工方条目记 60/43 为当时口径，后续提交探针加档，以本轮 65/46 为准）；被动面 probe-approvals（真裁决面+A6 白名单降级具名档）/ probe-deferred-stubs（stub 面收敛）/ probe-regress-guardrails（5 checks）同轮 PASS。probe-l5-watchdog 本轮**未跑**：runtime/dist 更新后 packaging app-dir 产物树按设计 byte-equal 自验会红（施工方如实注记在案，repack-lite+E-3 联动），非回归。

**清单与规格行注记（本轮同步）**：feature-checklist A4 ◆→✔（五端点+三工具+65 checks）、A6 ◉→✔（完整版施工，历史白名单降级注记保留不删）、A7 ◉→✔（后置解除，40 checks）；spec §2 P1 kind 行加"全族在位"注记（四件补齐+其余随 A4/A6/A7 同批在位，17 checks）；spec §11 护栏表加盘点注记（七项全实现+逐项真触发，详见 improvement-log B2 §11 条）；defect-probe-map §五"silence 无旋钮"行更新（JUSCITE_TURN_SILENCE_MS 旋钮现已存在，turn-manager.ts:24）+ §七 增补 B2 五探针。

**工法卡（单位层）**：
- 批次记账与施工方自记账分工：施工方记施工细节（§11 逐项表），记账轮记批次总账+独立复核+清单/规格行翻转——引用不重复，两账互指可审计。
- "501 具名 stub"是活账：升级真实现时 stub 探针同批改版摘单（probe-approvals/deferred-stubs），capabilities 如实面同步；stub 面收敛本身要有探针守卫。
- 探针 checks 数会随后续提交加档——复核记录写"本轮实跑 N checks"并注明与历史口径的差异来源，避免后人拿两个数字互斥打假。

---

## 2026-11-15 [项目] B3 方案先行：compress_context 在 opencode 内核自管上下文架构下的「压缩」语义翻译方案（钉死，B3-4 按此落地）

**为什么方案先行（审计钉点）**：named-caliber-1.md §B1 ③ 依赖钉点明示「compress_context 在 opencode session 架构下的『压缩』语义需重定义（kernel 自管上下文）——翻译方案施工前钉死」。Kun 原版（builtin-compress-context-tool.js:30-110）的压缩 = `sessionStore.loadItems → ContextCompactor.compact(mode/keep_recent) → sessionStore.rewriteItems`（**真改写会话存储**）+ compaction_completed 事件 + token 节省记账；新架构里对话上下文的真身在 opencode kernel session（A1 事实），runtime 侧 store items 只是 API 账本镜像——runtime **无权也无法**手术式改写 kernel 会话历史，这条原版路径不可照抄。

**翻译方案（B3-4 落地即按此七条，不再另议）**：

1. **载体**：compress_context 注册为 juscite MCP local server 工具（名字已在具名放行清单 `runtime/src/server/tool-allowlist.ts` LEGAL_TOOL_NAMES，B3-4 实现执行器时不改名），MCP 执行器内走 runtime HTTP 面（同 approvals/ask、user-inputs/ask 模式）调 `POST /v1/runtime/compress-context`（内部路由，渲染端不调）。
2. **入参语义保形**：`keep_recent`（默认 4，clamp 1..20）+ `mode`（normal/aggressive/force）照 Kun inputSchema；mode→keep_recent 映射 normal=4 / aggressive=2 / force=1（显式 keep_recent 优先）。
3. **kernel 侧压缩**：唯一真折叠原语 = `session.summarize`（A4 compact 链已接线 `KernelSessionOps.summarizeSession`）——kernel 自管上下文下的「压缩」翻译为「请求 kernel 对 session 做摘要折叠」，best-effort（失败不阻塞账面压缩，输出标 `kernel_folded:false`）。
4. **账本侧压缩**：复用 A4 `compactThread`（thread-ops.ts）现有链路：head/tail 切分 + compaction item 落库 + digest marker；B3-4 给 compactThread 加 `keepRecent` 显式参数（现常量 COMPACT_KEEP_RECENT），reason 固定 `compress_context tool invoked by agent (mode=…, keepRecent=…)`。
5. **事件**：compaction_started / compaction_completed 由 compactThread 链路既有发射（SSE 重放可重建），不重复发明。
6. **输出形状**：Kun snake_case 逐字段 `{replaced_tokens, estimated_cost_savings_usd, estimated_cost_savings_cny, mode_used, items_compacted, message}`；节省额 = 被折叠 head 的 estimateItems × 服务的模型输入单价（无价目表则诚实 0 + message 注明，不编造）。
7. **审批面**：policy=auto（Kun 形状表同款），不豁免——asking 策略下与其它 juscite 工具一样过 MCP 执行器审批门。

**不翻译项（显式弃置）**：Kun 的 `sessionStore.rewriteItems` 手术式改写不复活——runtime 改写账本而 kernel 上下文不动（或反之）都会两头失同步；A4 compact 链（kernel summarize + 账本 compaction item）就是本架构下的等价物，compress_context 只是它的模型可调入口。方案要点同步固化在 probes/probe-b3-mcp.mjs 文件头。

---

## 2026-11-16 [项目] B3 批次五件记账收口（MCP 地基/技能四工具/文书四工具/合规上下文三工具/pkulaw 联动，五提交）——法律工具权威清单钉死 11 名（『第12个』无档案可证，总包代裁）；记账轮 tsc+8 探针复核全绿

**施工（git show 逐件取证，五提交+B2 回修一件）**：
- **B3-1 MCP 地基**（`9354e0a`，14 文件 +668）：`tool-allowlist.ts`（具名放行表：前缀正则→EXACT-NAME 清单，白名单纪律换代）+ `mcp-face.ts`（GET /v1/runtime/tools 诊断面）+ capabilities.mcp + compress_context 语义方案钉死（上一条）。
- **B3-2 技能四工具**（`1e3e11d`，9 文件 +1635）：search_skills/load_skill/refresh_skills/install_skill 真实现（`skill-catalog.ts` 795 行）。
- **B3-3 文书四工具**（`2b9b2c2`，14 文件 +2648）：document_skill_execute/request_document_preferences/resolve_legal_document_template/request_office_fallback（document-skill/document-preferences/legal-templates/office-fallback 四模块）。
- **B3-4 合规与上下文三工具**（`0ce3364`，17 文件 +2765）：data_compliance（data-compliance.ts 1028 行，I1 路由族 C 类端点转真）/fact_verification_finalize/compress_context（按方案先行条七条落地）。
- **B3-5 pkulaw 联动**（`0db06dd`，16 文件 +4550）：mcp/provider.ts 774 行（三 transport+250ms 异步注册）+ prompt 命中 30s 同步 + 兜底鉴权 + BM25 检索（tool-search.ts）+ B5 外部源具名注册机制（registerExternalToolNames：catalog 结算时精确名入表，fail-closed 不猜测）。
- 附带 `62874f7`（B2 复核回修）：A6 asking 策略下内置工具门控反转修复（bash/edit/webfetch 无门放行）+ policy 早退与孤儿拒绝 + 探针加档——非 B3 五件，随批入账。

**权威清单钉死（总包代裁 2026-11-15）**：法律特有工具=**11 个**，正本=`runtime/src/server/tool-allowlist.ts:41-53` `LEGAL_TOOL_NAMES`（data_compliance / search_skills / load_skill / refresh_skills / install_skill / document_skill_execute / request_document_preferences / resolve_legal_document_template / request_office_fallback / fact_verification_finalize / compress_context），出处=审计 `.tmp-bughunt/audit/named-caliber-1.md` §B1（"18 工具名单"=7 通用+11 法律特有）；**『第12个』无档案可证**——ROADMAP B3 行与 B1/B5 验收行的『12 个』『等』字同步订正（该行列的正是这 11 个名字，12 与"等"是笔误层遗留，非存在第 12 个未施工工具）。B5 外部源（pkulaw 等）工具名走 EXTERNAL_TOOL_NAMES 动态注册，不混入 LEGAL_TOOL_NAMES 权威清单。

**记账轮复核（2026-11-16 实跑，仓根 cwd，全绿）**：`node runtime/node_modules/typescript/bin/tsc -p runtime/tsconfig.json` → TSC_OK；五探针 probe-b3-mcp **18 checks** / probe-b3-tools-skills **21** / probe-b3-tools-doc **31** / probe-b3-tools-compliance **35** / probe-b3-pkulaw **44** 全部 ALL PASS exit 0；B3-1 动过的被动面 probe-regress-tools（5 checks）/ probe-deferred-stubs / probe-bug-bh06（6 checks）同轮 PASS。

**清单/路线图行注记（本轮同步）**：feature-checklist B1 行——11 名单钉死入行（权威清单口径+总包代裁注记），"具名后置"注记解除（MCP server 已施工）；B5 行——后置解除（B3-5 施工：250ms 异步注册+pkulaw 联动+BM25）；ROADMAP B3 行『12 个』→『11 个』、删『等』，B1/B5 验收行同步。

**工法卡（单位层）**：
- 工具白名单的形态从"前缀正则猜测"换为"具名精确表"的教训在 audit §B1：pkulaw-/yuandian/qcc-legal- 前缀正则一个都没匹配上真实工具名（注册了但被拒=白干）——放行决策的键是**工具名本身**，前缀/形状猜测在具名系统里必然 miss；server id 前缀是传输细节（自己配的）可剥离，名字是决策键。
- 外部源工具名动态注册也要守住具名纪律：只收 provider 实际列出的名字（catalog 结算时），永不猜测；权威清单（LEGAL）与动态清单（EXTERNAL）分表，防"第 12 个"式的口径漂移。
- 权威清单钉在代码里（const 数组）而非文档里——注册与放行共用同一正本，永不漂移；文档引用代码行号作为出处。

---

## 2026-11-16 [项目] B4 批次记账收口（D2 技能管理端点 / D3 技能注入全链，两提交）——记账轮 tsc+两新探针复核全绿（含一次瞬时失败如实留档）

**施工（git show 逐件取证）**：
- **B4-1 D2**（`2e2655f`，10 文件 +875）：`runtime/src/server/skills.ts`（155 行）——GET /v1/skills 列表（envelope {enabled,roots,skills[],validationErrors[]}）+ GET /v1/skills/:id 详情 + refresh/install；与 juscite-gui MCP 技能四工具**同源**（同一 sharedSkillCatalog 访问器，管理面与工具面不脱钩）；skills≥91（D1 口径）；501 stub 摘除（probe-deferred-stubs 同步改版）。被动面：probe-regress-part-echo 增 aug-1..4 档（B3-5 调研 prompt 增广的 seed 守卫/不落库回归）。
- **B4-2 D3**（`e04eb56`，7 文件 +1062）：`runtime/src/tools/skill-injection.ts`（306 行）——SkillManifest 触发匹配（explicit > command 前缀 > pattern > fileType，priority 计入分值排序）+ 活动上限 3 + 注入预算 24KB（超限按优先级截断并**标注块随注入文本走**：点名被截技能+指引 load_skill 找回）+ diagnostics.lastInjection 全链路可观测；supplemental（用户根安装）只认显式点名（原版 autoActivateUserSkills=false 默认闭位）、legacy 无 manifest 零自动激活——默认闭位纪律照抄原版。

**记账轮复核（2026-11-16 实跑，仓根 cwd）**：tsc → TSC_OK；probe-b4-d2-skills **ALL PASS 18 checks** / probe-b4-d3-inject **ALL PASS 24 checks**；被动面 probe-approvals / probe-deferred-stubs PASS，probe-regress-part-echo 首跑 exit=1（无诊断输出，与同批探针并行跑疑似固定端口段冲突）、**立即复跑+二次复跑均 ALL PASS 10 checks**——瞬时冲突非代码回归，如实留档（后续长批次复核改为串行跑防假红）。

**清单行注记（本轮同步）**：feature-checklist D2 ◆→✔（后置解除：/v1/skills 列表/详情/refresh/install 真实现+与 MCP 工具面同源）、D3 ◉→✔（注入全链：匹配语义/上限 3/预算 24KB/截断标注/lastInjection 可观测）；defect-probe-map §七 增补 B4 两探针。

**工法卡（单位层）**：
- 管理面与工具面必须同源（同一 catalog 访问器）：/v1/skills 管理端点与 juscite-gui MCP 技能四工具读同一 sharedSkillCatalog——两套数据源=两套真值，漂移只是时间问题（探针 A 档把"同源"本身当断言）。
- 预算截断要"可观测地输"：超预算技能不是静默丢弃，标注块随注入文本走（点名谁被截、怎么找回）——静默丢=用户永远不知道模型为什么"不会"某技能。
- 探针固定端口段+并行复核=偶发假红：复核轮串行跑探针；出现无诊断输出的 exit 1 先复跑再定性，不据单次假红改代码。

---

## 2026-11-16 [项目] B5 批次记账收口（C2 知识库全量 / C3 引用规范+C1 记忆 / F2 学习迭代六命令，三提交）——记账轮 tsc+五探针复核全绿（本批起串行跑，零假红）

**施工（git show 逐件取证）**：
- **B5-1 C2 知识库全量**（`67c5090`，32 文件 +6630）：`runtime/src/knowledge/` 模块族 12 件——knowledge-store.ts（1138 行，sync/search/retrieve/tree/L1-L5 分层/folder-file 管理）+ legal-external-search.ts（680）+ knowledge-sqlite-index.ts（473）+ text-extractor.ts（525）+ citation-engine/verifier（211/308）+ pyramid-router/query-planner/knowledge-graph/writing-style/contracts；`server/knowledge.ts`（279 行，14 端点转真）+ knowledge-tool-output.ts（模型工具输出收口）+ MCP 面 14 工具（形状对齐原版 knowledge-tool-provider.js）；retrieval-limit 真接线（§11 ②限流器从"就位待接线"转"运行时在用"——mcp-server 源经 limitRetrievalInjection 预算 2000）。
- **B5-2 C3+C1**（`95e15af`，18 文件 +2609）：C3 引用规范 GB/T 7714（citation 字段+LegalSearchResult sourceType/authority，随 B5-1 的 citation-engine/verifier 收口）+ C1 记忆 FileMemoryStore（memory/ 模块族：contracts 279/store 405/policy 100/injector 62 + server/memory.ts 205 CRUD+diagnostics，Scope/Category 语义）。
- **B5-3 F2 学习迭代六命令**（`e5e1b61`，9 文件 +3221）：`learning/learning-iteration.ts`（2322 行，正本=原版壳 LearningIterationRuntime out/main/index.cjs:10542 起只读取证，改写为 runtime 进程内服务）——status/list/get/queue/cancel/rollback 全通，走真 C2 通道（MemoryRecord origin='learning-iteration'+sourceIterationId）。

**记账轮复核（2026-11-16 实跑，仓根 cwd，全串行零假红）**：tsc → TSC_OK；probe-b5-c2-knowledge **ALL PASS 38 checks**（14 端点行为断言+14 工具具名放行+§11 限流收口件在位）/ probe-b5-c1-memory **29** / probe-b5-c3-citation **15** / probe-b5-f2-learn **25**（六命令全通无启动 ERROR）/ probe-b4-d3-toolface **10**（B4 补充面随批入账）全部 exit 0；被动面 probe-approvals / probe-deferred-stubs（C 类 stub 大面积摘除后改版）同轮 PASS。

**清单行注记（本轮同步）**：feature-checklist C1 ◆→✔（后置解除：CRUD+diagnostics+Scope/Category）、C2 ◆→✔（后置解除：14 端点+L1-L5+14 模型工具）、C3 ◆→✔（GB/T 7714+sourceType/authority）、F2 ◆→✔（六命令走真 C2 通道）；defect-probe-map §七 增补 B5 探针族。

**工法卡（单位层）**：
- 「就位待接线」的护栏件要在载体落地同批接线：§11 ②retrieval-limit 在 B2-5 落模块时即注明"端点实装时强制接入"，B5-1 C 类端点转真时同批接上（mcp-server 源经 limitRetrievalInjection）——护栏与载体不同批=护栏永远差一步。
- 原版实现正本只读取证后改写（F2：壳进程内服务→runtime 进程内服务），改写保留原版语义锚点（MemoryRecord origin/sourceIterationId 记录形状），不重发明数据模型。
- 模型工具族与 HTTP 端点族同批交付时，两边形状各对齐各自的消费端（工具对原版 tool-provider 形状表、端点对壳 IPC 面），一套代码两个合同面，探针分开守。

---

## 2026-11-16 [项目] B6 批次记账收口（C4 附件全量 / B6 工具结果流式，两提交）——bh21/bh18 回归守卫第二轮翻转（501 接真+具名拒绝档）；记账轮 tsc+六探针复核全绿

**施工（git show 逐件取证）**：
- **B6-1 C4 附件全量**（`79e416c`，23 文件 +2703）：`runtime/src/attachments/` 模块族 5 件——attachment-turn.ts（445 行，附件进内核链）+ attachment-store.ts（292，上传/幂等同 id+scope 合并）+ document-map.ts（178）+ contracts.ts（188）+ attachment-ocr.ts（86）+ `server/attachments.ts`（246，端点族转真：POST/POST from-file/GET :id/GET :id content/diagnostics 集合级路径）+ turn-manager/delegate/opencode-client 进内核接线 + MCP 工具面；魔数解析图片尺寸（非图片库依赖）；threadId scope 绑定（跨线程 content 403）；声明 MIME 与内容不符→400 attachment_validation_failed。**决策 #9 的具名降级对（FIX-20 501 拒绝）随功能落地退役**。
- **B6-2 工具结果流式**（`564f0b2`，7 文件 +808）：`runtime/src/server/tool-stream.ts`（152 行）——onUpdate→tool_result 增量渲染；原版语义锚点只读取证后改写：载荷=累积快照+partial:true+工具侧 ≥100ms 节流（原版 builtin-bash-tool.js:43-56,101-118），载体 data_compliance 终态形状不回归。

**回归守卫第二轮翻转（本批关键账）**：FIX-20 的 probe-bug-bh21 与 FIX-17 的 probe-bug-bh18 原守卫语义是"未实现面具名 501"——C4/A4/C2 转真后同批翻转：bh21 改守"attachmentIds 摘除 501 接真（真实 id 200+item 落账）；bogus id/畸形内联 400 attachment_validation_failed 具名拒绝（**绝不静默丢**——FIX-20 的原始缺陷语义'静默吞'仍是守卫红线）"；bh18 改守"DELETE todos→200 cleared:false（A4 真面）/review 具名 501/knowledge/file DELETE→400（C2 真面参数校验）/diagnostics 独立命中（C4 真面 200）"。501 守卫→真实现守卫是翻转纪律的第二次应用（第一次是缺陷翻绿）。

**记账轮复核（2026-11-16 实跑，仓根 cwd，串行）**：tsc → TSC_OK；probe-b6-c4-attachments **ALL PASS 33 checks** / probe-b6-stream **18 checks** 全部 exit 0；被动面 probe-bug-bh21 / probe-bug-bh18（翻转后新语义）/ probe-deferred-stubs（attachments channels 档）/ probe-approvals 同轮 PASS。

**清单行注记（本轮同步）**：feature-checklist C4 ◆→✔（后置解除：上传/from-file/尺寸/诊断/进内核全链+B6-2 流式）、B6 ◉→✔（onUpdate→tool_result 增量渲染）；defect-probe-map §七 增补 B6 两探针+bh21/bh18 第二轮翻转注记。

**工法卡（单位层）**：
- "具名 501"守卫的功能落地是翻转不是废弃：bh21 从"守 501"翻为"守 200+item 落账+具名 400"——原始缺陷语义（静默丢）降级为永久红线保留在断言里，功能翻新不洗白历史缺陷。
- 附件类功能的四件套一次交付：存储（幂等+scope）+校验（魔数非扩展名）+进内核链+工具面——缺任何一件都是"能上传不能用"；scope 越权（跨线程 403）是附件系统第一安全面。
- 流式节流参数要从原版取证（≥100ms+partial:true+累积快照）而非自定——节流太急=渲染端丢帧，太缓=UI 无增长感；原版数值是调过的。

---

## 2026-11-16 [项目] B7 批次记账收口（A3+K1 模型面 / A8 子代理委派 / A9 计划模式 / B4 工具目录变更 / K3 账号模式代码就绪，五提交）——记账轮 tsc+五探针复核全绿；K3 真账号实测标注待业主

**施工（git show 逐件取证）**：
- **B7-1 A3+K1**（`00ab71c`，9 文件 +723）：多 provider 配置+/model 命令 auto|pro|flash 映射+upstream:models/for-endpoint+providers:live+runtime/info 回显一致（含 FIX-15 两面一致既有守卫）；probe-b7-models 20 checks。
- **B7-2 A8**（`cefb918`，9 文件 +1674）：delegation 工具+child 事件（childThread/childTurn）+子会话可见；probe-b7-delegation 27 checks（A/B/C/D/E 五档同型纪律）。
- **B7-3 A9**（`a909943`，11 文件 +1263）：plan mode/create_plan/guiPlan/.juscitesdd 持久化；probe-b7-plan 33 checks。
- **B7-4 B4**（`b068c42`，7 文件 +1048）：tool_catalog_changed 事件+toolCatalogFingerprint；probe-b7-catalog 18 checks。
- **B7-5 K3**（`111aeca`，9 文件 +1929）：`auth/codex-account.ts`（504 行）+`auth/codex-rpc.ts`（283 行）——CodexAuthManager 原版语义锚点只读取证后改写（out/main/index.cjs:5529 起）：status（credential source local→juscite 两级尝试+配额窗）/login（chatgpt+hostedLoginSuccessPage，5 分钟窗，已登录短路，进行中具名拒绝）/logout（local 源拒绝原文照抄）；juscite 源 CODEX_HOME config.toml。**代码就绪、真账号实测待业主**（探针守代码面 33 checks，真实 chatgpt 登录不在此列）——bug-hunt-report §四 K3 缺口（serve-entry 收 --auth-mode 无登录流程）本单翻转。

**记账轮复核（2026-11-16 实跑，仓根 cwd，串行）**：tsc → TSC_OK；probe-b7-models **ALL PASS 20 checks** / probe-b7-delegation **27** / probe-b7-plan **33** / probe-b7-catalog **18** / probe-b7-k3-auth **33**（代码面守卫）全部 exit 0。

**清单行注记（本轮同步）**：feature-checklist 六行——A3 ◉→✔、K1 ◉→✔（模型面全链）、A8 ◉→✔（委派+child 事件+子会话可见）、A9 ◉→✔（plan mode 全件）、B4 ◆→✔（目录变更事件+指纹）、K3 ◉→**✔(代码就绪)**（原"[推断]新架构下是否保留待定"注记随施工翻转：已保留并全流程实现；**真账号实测待业主**，capabilities/DoD 口径同 ROADMAP B7 行）；defect-probe-map §七 增补 B7 五探针。

**工法卡（单位层）**：
- "代码就绪+真账号待业主"是合法交付态，但必须双面钉死：探针守代码面（登录流程/凭据源/窗超时/具名拒绝逐档断言），台账与清单标"实测待业主"——冒充实测与放弃实测都不可， THIRD 态如实记账。
- 清单上的"[推断]待定"注记要随施工翻转：K3 行"[推断]新架构下是否保留待定"在 B7-5 落地后已无意义，注记翻转为"已保留并实现"——推断态的生命周期止于实证，过期不翻=清单自相矛盾。
- 登录类流程的拒绝路径与成功路径同权：已登录短路、进行中具名拒绝、local 源 logout 拒绝原文照抄——原版拒绝文案也是契约的一部分。

---

## 2026-11-16 [项目] B9 账实四方互查收口（SPEC/功能清单/交付说明/改进记录 逐项对实）——13 处账实错位修复入档，probe-b9-consistency（94 checks）固化机检，记账轮 tsc+25 探针串行复核全绿

**互查范围与依据**：ROADMAP B9 行「账实同步四方互查」；验收底册 `.tmp-bughunt/audit/named-caliber-1.md` 对应章节『全量目标深度』+ 逐工具形状表（§A6/§A7/§B1/§B5/§C1）；既有裁决链="消费端代码 > 考古实测 > SPEC 文字"（ROADMAP 全局纪律），本期 findings 均为"实现+探针已在案而文档文字滞留旧态"的**文档侧错位**（非 SPEC 与实现的语义冲突，不涉业主裁定前置项）。机检固化=`probes/probe-b9-consistency.mjs`（94 checks，五组不变量：I1 清单 ✔ 行→探针证据链 / I2 defect-probe-map 覆盖 probe-b{2..9}-*.mjs 全量 / I3 SPEC 勘误在案 / I4 清单统计算术 / I5 交付数字三账互核）。

**①功能清单（feature-checklist.md）findings 与处置**：
- **统计行 54↔62 漂移**：统计节停留 v1 基线（54 行=✔17/◆14/◉23），逐行实数 62 行（A-L 58+M 4）；按行内标注重算并翻 B3/D1 两行后为 ✔47/◆7/◉4——统计行重写并固化"以机检计数为准、不再手写"（probe I4 断言三元组+总行数）。
- **B3 行 ◉↔A4 行注记自相矛盾**：goal/todo/create_plan 三工具 B2-1 `0406e9c` 已施工（`runtime/src/server/gui-tools.ts` 六工具入 MCP 面；probe-b2-a4-threadops A4_SIX/MCP-11 档断言），同文件 A4 行 ✔ 注记已载而 B3 行仍 ◉——翻 ✔ 并具名证据。
- **D1 行 ◉↔D2 行注记矛盾**：D2 行 ✔ 注记自认"skills≥91（D1 口径）"，probe-b4-d2-skills B1/D1 档（envelope skills≥91 + capabilities.skills discoveredSkills≥91）即 D1 证据——翻 ✔ 并具名。
- **[壳]/[资源] 侧 ✔ 行（E1-E7/G2-G7/H1/H2/H4/I2/J1-J3/L1-L4，共 24 行）无探针引用**：清单头部增补证据锚行——壳 bundle 换核零影响=组装对账零漂移（VERIFICATION §2/§7）+ probe-b9-verify -TestRun 打包态守卫；probe I1 按"具名探针（23 行）或壳侧锚（24 行）"机检全覆盖。
- 其余 ✔ 行（A3/A4/A6/A7/A8/A9/B1/B4/B5/B6/C1-C4/D2/D3/F2/G1/H3/K1/K3）逐一核对：具名探针文件全部在位且断言点与验收底册形状表对得上（抽查：load_skill 未命中 suggestions≤5 / fact_verification_finalize 校验失败 isError / request_office_fallback 无资格 error ineligible / §11 截断 8000 双面——probe-b3-tools-skills:355、probe-b3-tools-compliance:286、probe-b3-tools-doc:701、probe-b2-guardrails11 头注）。

**②SPEC（spec-shim-runtime.md）erratum/注记入档（7 处，全部"dated 注记"模式，SE-01 先例）**：
- §3 child 字段"暂不实现"作废——B7-2 `cefb918` 已实现（delegation-runtime.ts childThreadId/childTurnId+meta.child，probe-b7-delegation 33 checks）。
- §5 工具白名单"工具名前缀"作废——B3-1 `9354e0a` 起 EXACT-NAME 具名精确表（tool-allowlist.ts LEGAL_TOOL_NAMES 11 名；外部源走 EXTERNAL_TOOL_NAMES）。
- §6 补审批落位注记——B2-2 `714b71f` 施工答案=approval-gate.ts（audit §A6 架构钉点收口：in-memory gate 双入口挂起、404/409/400 照原版、TTL+turn 终态双过期 fail-closed、白名单兜底保留）。
- §2 P2 stub 口径勘误——data-compliance 九端点 B3-4 `0ce3364` 转真；现行具名 501 stub 面=probe-deferred-stubs 清单（GET /v1/attachments 列表面/knowledge 未知 action/POST /v1/model/generate/review×2）。
- §11 ②限流器接线注记——B5-1 `67c5090` 真接线（mcp-server 源经 limitRetrievalInjection 预算 2000），"载体现 501 待接入"作废；⑥ in-vivo 取证仍挂账（EV-02 口径不变）。
- §7 增具名扩展注记——threads 实表多 `opencode_session TEXT` 列（评审#5 起，db.ts 建表+ALTER 兼容）。
- §9 探针映射表注明"0.2.0 期首批口径，权威正本=defect-probe-map"；probe-shell/im/package 打包期后置维持具名。
- 逐节核对 §1（serve-entry 旗标 11 项与 parseArgs 逐字对上）/§2 P0/§3 kind 全族/§4/§5 映射行/§10（opencode 基线、import 门禁、SDK 钉版）——其余无冲突项。

**③交付说明（HANDOFF/VERIFICATION）数字/命令/路径可执行核对（本日实算）**：
- `Get-FileHash` 实算：exe=399,104,253 B/`3bf123f8…`、zip=521,579,960 B/`404eddcd…`——与 verify.ps1 §3 B9-1 重锚值逐字一致；`resources/app/bin/opencode.exe`=211,564,424 B/`d7b47338…a3fa` 与 HANDOFF §2、SPEC §10、packaging/hashes 三账逐字一致；app.asar 现态 171,467,378 B/`353a949f…`（B9-1 重打补完态）。
- `node tools/brand-scan.mjs --dir packaging/out/app-dir` 复跑 → exit 0（scanned 2,590+asar；doc-content 4 处命中=VERIFICATION §3 既载法律语料 justice 口径不变）。
- **HANDOFF "99 项"过时**：integrity-hashes.txt 实数 100 行（B9-1 -RegenerateHashes 重建）——改"100 项"并注口径史。
- **VERIFICATION r1↔盘上脱节（B9-1 注释遗留的记账侧挂账"VERIFICATION.md r2 sync"，本条闭合）**：新增 §7「r2 现行交付态」——r2 双产物哈希/大小（独立复算）、app-dir 现态 12,408 文件（r1 12,376 为历史）、asar 重打事实链（EBUSY 中断→同源重打→4128/4128 一致）、哈希基线 100 文件、verify 重锚、brand-scan 2,590 现态、内核基线不变；§1 加前向指引不改 r1 历史数字。

**④改进记录自检**：挂账①（SE-01 未入 spec）——已闭合（spec §5:97 已载"SE-01 勘误 2026-11-15 入档"）；挂账②（contract-alignment-table §2.3 两行+FIX-22 开口单）——记账侧已闭合（:145 已翻"已携完整 item…tool-1 断言守卫"、:259 已标"已闭合"），无残留。本期 findings 全数留痕于本条。

**⑤defect-probe-map**：§七 增补 B9 批次两件（probe-b9-verify/probe-b9-consistency）——"B2-B9 全部批次探针在册"达成（probe I2 断言 26 文件全量在册）。

**记账轮复核（2026-11-16 实跑，仓根 cwd，串行）**：`node runtime/node_modules/typescript/bin/tsc -p runtime/tsconfig.json` → TSC_OK；清单 ✔ 行具名的 26 个探针逐一实跑全绿（计数=本轮实跑打印数）——B2 五件（a4-threadops 65 / a6-approval 46 / a7-questions 40 / p1-events 17 / guardrails11 20 checks）/ B3 五件（mcp 18 / tools-skills 21 / tools-doc 31 / tools-compliance 35 / pkulaw 44）/ B4 三件（d2-skills 18 / d3-inject 24 / d3-toolface 10）/ B5 四件（c2-knowledge 38 / c1-memory 29 / c3-citation 15 / f2-learn 25）/ B6 两件（c4-attachments 33 / stream 18）/ B7 五件（models 20 / delegation 27 / plan 33 / catalog 18 / k3-auth 33）/ H3 7 checks / G1 双树全链 8 checks——均 ALL PASS exit 0；probe-b9-consistency **94 checks PASS exit 0**、probe-b9-verify（verify.ps1 -TestRun 打包态：哈希基线核验+产物锚点+隔离启动 4 进程 1 窗+userData 标记）REGRESS-GUARD PASS exit 0。

**工法卡（单位层）**：
- 账实互查的产出物是"机检不变量"不是一次性对表报告——把"✔ 行必须有探针证据""统计行算术""交付数字三账一致"固化成探针，后人改坏账本即红，互查才不复课。
- 统计行/数字行禁止手写漂移：能从逐行标注机检重算的数字一律不许人写（I4 模式）；交付哈希类数字必须三账同源（HANDOFF/SPEC/基线文件互核+盘上实算，I5 模式），单账改数三账齐动。
- 文档侧勘误沿用 SE-01 先例的"dated 注记入档"模式：旧文字保留+勘误句紧随，不改写历史语义；实现已施工且探针在案的错位不属"业主裁定前置"的 erratum candidate（裁决链第三序"SPEC 文字"天然居末）。

---

## 2026-11-16（复核轮 B9-2）[项目] 账实互查的最大盲区闭合：交付盘 runtime 停在 B1 时代 / 哈希基线被重锚到旧树 / 双绿守卫不保护 src↔交付盘一致性

**坐实（复核实测）**：`packaging/out/app-dir/resources/app.asar.unpacked/juscite/dist` 仅 13 文件（只有 cli/contract/delegate/server/store，无 B5/B6/B7 的 knowledge/memory/attachments/delegation/mcp/auth/tools 目录），HEAD 源码构建 dist 为 78 文件；打包 opencode-delegate.js 里 B2/B2-4/B3/B7 时代标记 0 命中、仅 B1 时代标记（textEmitted/closedTurns）在案——已分发安装器/便携包的 runtime 缺失 B2-B7 全部功能。而 VERIFICATION r2 节写"B2-B7 批次 runtime dist 增量与 asar 重打计入"、`tools/integrity-hashes.txt` 用 `-RegenerateHashes` 重锚到旧树后 probe-b9-verify 与 probe-b9-consistency（I5 只对三账数字/哈希互核）双绿——**绿检不再保护 src↔交付盘一致性**，这是本批"账实四方互查"自身的最大漏项。

**处置（本轮实做）**：
- 交付盘换新：`runtime/dist`（HEAD 构建，78 文件）robocopy 镜像同步至 `app.asar.unpacked/juscite/dist` 与 `asar-src/juscite/dist`（三处逐文件字节全等），自 asar-src 同源重打 `resources/app.asar`（171,484,458 B / `160524d4…`），随后 `--prepackaged` 重出双分发产物：NSIS 399,463,234 B / `70dca4fe…`、便携 zip 521,802,587 B / `bfa2d951…`（VERIFICATION §7 与 verify.ps1 §3 重锚）；品牌扫描复跑 exit 0（同步后一度命中 2 处 upstream-doc-tools 注释词，源码注释改法律域表述后归零）。
- 哈希基线重锚：`-RegenerateHashes` 重建为 **165 文件**（含 dist 全树 78 文件）；HANDOFF §4「N 项关键文件哈希」同步改 165（原滞留 100）——四账逐字一致。
- **机检固化（防复发）**：`probes/probe-b9-consistency.mjs` 由 94→**113 checks**，新增三组不变量：
  - **I6** src↔交付盘（文件集+逐文件字节全等+B2-B7 时代标记盘上命中+asar-src 同源）；
  - **I6b** 交付盘↔HEAD 源码新鲜度：临时目录重跑 tsc，`runtime/dist` 必须与 HEAD 新构建逐字节全等——专治"dist 陈旧但与交付盘自洽"（只对盘↔dist 发现不了的半错位；负面对照实测：给 dist+交付盘同步追加一行，I6 绿而 I6b 红，正是旧双绿漏掉的形态）；
  - **I7** 分发产物内嵌同源：便携 zip 内 `resources/app.asar` 流式 SHA-256 == 盘上 asar == VERIFICATION 记载；两产物实算哈希 == VERIFICATION == verify.ps1 锚点；产物 mtime ≥ asar mtime（负面对照：推高 asar mtime 后 I7/时序 红）；**I7b** zip 内 `app.asar.unpacked/juscite/dist` 78 文件逐字节 == runtime/dist（运行时实际加载面，外层哈希对不上它）。
  - 另修一处四账脱节：HANDOFF「100 项」vs 基线 165 行（I5/基线行数 现已机检）。

**工法卡（复核轮增补）**：
- "哈希基线自洽"不等于"账实相符"：基线可以被重锚到任意旧树而自证清白——账实机检必须锚**源码→构建→交付→分发**全链逐字节，任何一环只对相邻环互核都会留下陈旧自洽面（I6b/I7 的存在理由）。
- 构建产物也是账：dist 是 gitignore 的本地态，正因如此更必须有"与 HEAD 源码新构建逐字节全等"的机检，否则"旧 dist+旧 asar+旧包"三件自洽可以永久绿下去。
- 分发包的验收终点是**内嵌内容**而非外层哈希：exe/zip 哈希对得上只能证明包没变，必须抽出包内 app.asar 实算（I7 做法）才能证明包内换核到位。

---

## 2026-11-16 [项目] B9 批次记账收口（verify.ps1 交付自检 99/99 全绿 + 账实四方互查机检，两提交 `95f0574`/`2cde967`）——consistency 探针 94→113 checks；记账轮独立复跑双探针+TSC 全绿，文档注记不动机检数字

**施工（git show 逐件取证）**：
- **B9-1**（`95f0574`，6 文件 +208/−23）：`tools/verify.ps1` §3 产物锚点重锚（7 行）+`tools/integrity-hashes.txt` 基线重建（100 行）+ delegate 1 处修正；新增 `probes/probe-b9-verify.mjs`（113 行，node 子进程调 PowerShell 跑 verify.ps1 -TestRun，断言 exit 0/零 [FAIL]/ALL CHECKS PASSED；无 pwsh 自动回退 powershell.exe 5.1）；probe-b7-models 增档。
- **B9-2**（`2cde967`，1 文件 +197）：新增 `probes/probe-b9-consistency.mjs`——账实四方（SPEC/功能清单/交付说明/改进记录）机检不变量 I1-I7；B9-2 复核轮扩为 113 checks（增 I6 src↔交付盘/I6b 交付盘↔HEAD 新鲜度/I7 分发包内嵌同源+I7b zip 内 dist 逐字节——明细见本日志 B9-2 复核轮条目）。
- 施工面明细（13 处账实错位、7 处 SPEC 勘误入档、交付盘换新 78 文件 dist、哈希基线 165 行、双产物重出）已由本日志前两条条目（B9 互查收口 / B9-2 复核轮）分头在案，本条只记记账轮视角，不重复。

**口径对账（本条新增的唯一新事实）**：B9-1 条目记 consistency 探针 **94 checks**，B9-2 复核轮增三组不变量后现行版本为 **113 checks**——两数并存非矛盾：94 为首次入档口径，113 为 I6/I6b/I7/I7b 增补后口径，**以 113 为准**；后续引用一律写 113。

**记账轮独立复核（2026-11-16 本日实跑，仓根 cwd）**：`node runtime/node_modules/typescript/bin/tsc -p runtime/tsconfig.json` → **TSC_OK**；`node probes/probe-b9-verify.mjs` → **REGRESS-GUARD PASS [B9]**（verify.ps1 -TestRun 全绿：哈希基线核验+分发产物锚点相符+隔离启动收敛+userData 标记在位，stdout 含 `[PASS] ALL CHECKS PASSED`）；`node probes/probe-b9-consistency.mjs` → **REGRESS-GUARD PASS，113 checks**（I1 ✔行证据链 / I2 映射覆盖 B2-B9 / I3 SPEC 勘误在案 / I4 统计算术 / I5 交付数字互核 / I6 src↔交付盘 / I6b 交付盘↔HEAD / I7+I7b 分发包内嵌同源）。双探针 exit 0。

**清单/交付文档注记（本轮同步，只加不删、不动机检数字）**：feature-checklist 统计节追加 B9 记账注记（引用两提交与本轮复跑结果；表格行与 ✔/◆/◉ 标记零改动——I4 机检口径）；VERIFICATION §7 追加记账轮独立复跑行（不改 §7 任何既有哈希/大小数字——I5/I6b/I7 口径）；HANDOFF 一键校验行追加 B9 记账轮复核注记（不新增「N 项关键文件哈希」字样，I5 取首匹配的解析前提不变）。

**工法卡（单位层）**：
- 记账轮给"已有机检不变量"的文档加注记，等同于在受检对象上动刀：先读探针的解析规则（I4 只认表格行、I5 取 HANDOFF 首个「N 项」匹配），再决定注记写成 bullet 还是行内句——加完**必须重跑机检探针**证明不变量仍绿，不能只靠"看起来没改数字"。
- checks 数口径变更要显式对账：94→113 不是探针"变强了"的随口解释，而是新增 I6/I6b/I7/I7b 三组断言的实数；台账写清"两数并存、以新数为准"，防后人拿旧数互斥打假。
- 交付自检类探针（verify）的复跑证据要引用关键输出行（`[PASS] ALL CHECKS PASSED`+exit 0），只写"跑过了"不构成验收。

---

## 2026-11-16 [项目] B9 记账轮确认（独立会话实跑）——上一条 B9 收口条目的复核主张全部复现，增补 verify.ps1 默认全量档本体证据

**确认范围**：上一条「B9 批次记账收口」条目的复核段系总包代录；本条为记账员独立会话的实跑确认（同日稍后，仓根 cwd，全部串行）：
1. `node runtime/node_modules/typescript/bin/tsc -p runtime/tsconfig.json` → **TSC_OK**；
2. `node probes/probe-b9-consistency.mjs` → **REGRESS-GUARD PASS，113 checks**（I1 ✔行证据链/I2 映射覆盖 B2-B9/I3 SPEC 勘误在案/I4 统计算术/I5 交付数字互核/I6 src↔交付盘/I6b 交付盘↔HEAD/I7+I7b 分发包内嵌同源——与上一条所录逐组一致）；
3. `node probes/probe-b9-verify.mjs` → **REGRESS-GUARD PASS [B9]**（verify.ps1 -TestRun 全绿：哈希基线核验+分发产物锚点相符+隔离启动收敛+userData 标记在位）；
4. **增量证据（上一条未覆盖档位）**：`powershell -NoProfile -ExecutionPolicy Bypass -File tools/verify.ps1`（默认全量自检，非 -TestRun）→ **[PASS] ALL CHECKS PASSED，exit 0**——identity scan clean（scanned 2,655+asar；doc-content 4 处=法律语料 justice 既有口径）/integrity hashes verified: **165 files**/双产物锚点相符（NSIS `2ac72253…`、zip `d0c54f78…`，与 VERIFICATION §8 现行交付态逐字一致）。

**注记在位核验（只读，不改动）**：feature-checklist 统计节 B9 记账注记、VERIFICATION §7（r2 现态）+§8（视觉终验重打）、HANDOFF 一键校验行（165 项口径+口径史 99→100→165）——上一条声称的三处注记全部在位，本条零文档改动、动机检数字为零（I4/I5 不变量保持绿，见上述 consistency 113 checks 复现）。

**工法卡（单位层）**：复核条目即使是总包代录，独立会话也要按其主张原样复跑一遍再确认——复现一致才算"确认"，复现不一致就是新缺陷；-TestRun 档与默认全量档是两条验收路径（前者含隔离启动、后者含全量哈希+产物锚），收口复核至少各跑一次。

---

## 2026-11-17 [项目] B10 批次记账收口（安全审计/依赖漏洞与许可证审计，两提交+B8 终验整改与 identity 收紧两件夹带）——B10 双探针复核全绿；**记账轮抓到新账实错位：VERIFICATION §7 未随 B10 重出同步（I5/I7 四档 FAIL 在案）**；环境 ABI 事件（node 22→26）如实留档

**施工（git show 逐件取证，四提交）**：
- **B10-1 安全审计**（`23247eb`，18 文件 +1697）：runtime 加固 10 文件（serve-entry/delegate/knowledge-store/data-compliance/gui-tools/http-server/mcp-face/path-guard/tool-allowlist/data-compliance-tool——攻击面收敛/路径穿越/提示注入面）+ `probes/probe-b10-security.mjs`（319 行，35 checks：鉴权 A/Host B/穿越 C/rebinding D 全档）+ probe-b9-consistency 扩容（+203 行）+ `probes/vis030-8check.mjs` 装机八项视觉验收探针入库（767 行）+ rig.mjs **ABI-aware node 解析**（runtimeNode/ensureAbiCompatibleNode：better-sqlite3 单 ABI，门禁 node 失配即全 store 面 ERR_DLOPEN_FAILED；hermes node 22 回退+JUSCITE_PROBE_NODE 显式覆盖）。
- **B10-2 依赖漏洞与许可证审计**（`0f46177`，11 文件 +4824）：`tools/license-scan.mjs`（349 行）+ `probes/probe-b10-licenses.mjs`（312 行，23 checks）+ npm-audit 五份留档（tools/runtime/shell-manifest/shipped-snapshot/repack——CVE 面取证）+ license-inventory.json + integrity-hashes.txt 重锚（**行数不变仍 165**，+11/−9 为产物树哈希随 B10 重出更新——初稿误写"170 行"系从 diff stat 推断未实查，实查 wc -l=165 与 verify.ps1 实跑"165 files"一致，公开更正）+ verify.ps1 §3 产物锚点重锚至 B10 重出构建。
- 夹带 **B8 终验三项整改**（`dfe42e5`，5 文件 +131）：①beginTurn 轮级上下文预登记（真内核 MCP 工具与 tool-part SSE 同毫秒竞态装机取证：kernel .875Z→tool_call .880Z→MCP 拒绝 .887Z，knowledge_search/todo_write 首调全灭→prompt_async 前 beginTurn+finally endTurn，resolveContext 兜底=唯一运行回合归因，双回合并存 fail-closed；probe-b2-a4 66 checks ATTR-CROSS-1 翻转+ATTR-AMBIG-1 新增）②mcp-face SWR（capabilities.mcp 即回+冷读 800ms 竞速+后台单飞，诊断端点保持实时——冷启动 sidecar 未就绪曾令 /v1/runtime/info 超壳 2s identity 窗→watchdog 杀循环）③技能目录并行加载（串行 ~9.5s→16 路有界并发 883ms）+ spec 注记 12 行。
- 夹带 **identity 窗口最终收紧**（`093d18f`，3 文件 +19）：skillsCapabilityFace 非阻塞预热（未加载期诚实 face='skill catalog still loading'）+ discoverSkills 并发 16→48 + mcp 冷读 800→400ms——装机实测 info 冷启动 1727ms→**896ms**（壳 2s 窗内）。

**记账轮复核（2026-11-17 实跑，仓根 cwd，串行）**：tsc → TSC_OK；probe-b10-security **ALL PASS 35 checks**（鉴权/Host/穿越/rebinding 全档）/ probe-b10-licenses **23/23 PASS** / probe-b2-guardrails11 20 checks PASS / verify.ps1 本体默认全量自检 **[PASS] ALL CHECKS PASSED exit 0**（165 files+新锚 NSIS `d7fc9c94…`、zip `56360b4e…`——verify.ps1 §3 已重锚 B10 构建）/ probe-b2-a4-threadops **66 checks ALL PASS（hermes node 22.23.5 直跑，见环境事件）**。

**记账轮抓到新账实错位（如实留档，本员不修——VERIFICATION 不在记账白名单）**：probe-b9-consistency **exit 1，I5/I7 四档 FAIL**——盘上产物已是 B10 重出（exe `d7fc9c94…`/zip `56360b4e…`/asar `f4c6c584…`，mtime 2026-11-17 00:59/01:01），而 **docs/VERIFICATION.md §7 现行值仍载 B9 轮哈希**（`2ac72253…`/`d0c54f78…`/`160524d4…`）。产物链本身自洽（I6b 交付盘↔HEAD 78 文件逐字节全等+I7 zip 内嵌==盘上 asar+时序 PASS+verify.ps1 锚点已新），错位仅在 VERIFICATION §7 文字——**同型于 B9 修掉的"文档滞留旧态"**，机检探针如设计工作。待办：交付文档侧把 §7 现行三哈希/大小同步为 B10 重出实算值（consistency 复跑即翻绿）；在补更落地前，B10 交付口径以 verify.ps1 §3 锚点+本条实算为准。

**环境 ABI 事件（如实留档，非代码回归）**：本机 node 2026-11-16/17 间 v22.23.5→**v26.13.1**，better-sqlite3 v12.11.1 prebuilt=NODE_MODULE_VERSION 127、node26 需 147 → 凡探针**进程内**直开 Database 的档位 ERR_DLOPEN_FAILED（probe-b2-a4 :227 openStore 崩，首跑无诊断尾帧）。B10-1 rig 已布 ABI-aware 机制但 b2-a4 未挂 re-exec——以 hermes node 22.23.5（`AppData/Local/hermes/node/node.exe`，rig 回退候选同源）直跑全绿。**红线提醒：不得对 runtime/node_modules 做 node-26 rebuild**——交付树 better_sqlite3.node 与 SPEC §10 ABI 门禁（ELECTRON_RUN_AS_NODE 加载）绑定，rebuild 即破坏交付口径+integrity 基线。存量含进程内 store 档的探针，在门禁机 node 未回 22 前一律以 hermes node 22 直跑（JUSCITE_PROBE_NODE 可显式钉）。

**未跑项（如实）**：vis030-8check 装机八项视觉验收——真模型六轮对话（真配额）+装机态，超出记账轮零额度口径；施工方装机实测数字（identity 1727→896ms 等）已随 `dfe42e5`/`093d18f` 提交在案。

**defect-probe-map**：B10 两探针+B8 夹带探针入谱（本轮同步）。

**工法卡（单位层）**：
- 机检探针的价值在"它敢红"：consistency 在 B9 全绿之后于 B10 抓到 VERIFICATION §7 滞留——机检不变量不是一次性验收，是常驻哨兵；每批施工后必跑，红了先查账实再查探针。
- 产物重出的同步面有三处（verify.ps1 §3 锚/integrity-hashes 基线/VERIFICATION §7 文字）——B10 补齐前两处漏第三处：交付口径的"三账同步"要当 checklist 走，不是凭记忆。
- 运行时升级（node 22→26）是探针基座级事件：原生 ABI 钉死的物料在门禁机上必须随附兼容 node（rig 的 hermes 回退即此），且**永不 rebuild 交付树原生模块**去迁就门禁机——门禁机迁就物料，不是物料迁就门禁机。

---

## 2026-11-17 [项目] B8 终验收口：装机复测挖出「壳 identity 窗口杀 runtime」缺陷族（三修因+一缺口，四笔修复）+ 八项视觉终测 8/8 + 多轮重打收口

**缺陷链（装机复测逐轮坐实，全部已修）**：
1. **MCP 工具上下文竞态**：真内核下回合内首次 MCP 工具调用与 tool-part SSE 帧同毫秒竞态（装机取证：kernel 权限评估 14:24:58.875Z → 壳 tool_call .880Z → MCP 拒绝 .887Z），part-sighting-only 登记必输——knowledge_search/todo_write 首调全灭 `no active thread context (start a turn first)`，八项复测 V6 恒挂。**修复（`dfe42e5`）**：委托层 prompt_async 前 `guiTools.beginTurn(threadId,sessionId,turnId)` 预登记 + finally endTurn（登记不活过回合）；resolveContext 兜底 = 唯一运行回合归因（对齐原版 per-turn context 注入语义），两回合并存 fail-closed 具名拒绝。probe-b2-a4 66 checks（ATTR-CROSS-1 翻转 + ATTR-AMBIG-1 歧义档新增）。
2. **壳 watchdog identity 窗口杀 runtime 死循环**：壳 runtime-ensure 对 /v1/runtime/info 的 identity 校验窗口 ~2s（`JUSCITE_STARTUP_TIMEOUT_MS=12e3` 另限启动），冷启动下两个慢源轮流把 info 拖过线 → 壳判 `runtime identity could not be verified` 杀 runtime（exit 1）无限重启，装机复测三轮全灭：
   a. **capabilities.mcp 同步等内核 tool.ids()**：sidecar 未就绪时挂 5-15s。**修复（`dfe42e5`）**：信息面 stale-while-revalidate（新缓存即回 + 冷读限时竞速 + 后台单飞刷新，诚实 unavailable face 不变），诊断端点保持强制实时；预算终值 400ms（`093d18f`）。
   b. **技能目录串行扫描 9.5s**（~1.2k 包逐个 await loadSkillPackage，skillsCapabilityFace 首调在 info 内支付）。**修复（`dfe42e5` 16 路 → `093d18f` 48 路并行 + 面改非阻塞 + 模块初始化预热）**：info 冷启动实测 **9511ms → 896ms**（装机口径、真实数据目录）。
3. **knowledge_search 工具输出缺 GB/T 7714 引用**（V6 最后一环）：工具面只回原始 sources（HTTP retrieve 面有 bibliography/citations，工具面漏配），模型无引用可引，UI 引用恒不渲染。**修复（`50c42b4` search face 按 agent-sources 同款引擎 enrich + 压缩器放行两字段；`59307e3` include_content=false 时以 snippet 兜底内容抽取——首版 enrich 空 content 抽不到作者/期刊，引用退化「题名[J]. , : .」，模型原样回显了退化串）**。终测 uiCitation+toolCitation 双 true。

**验证闭环**：终版装机（asar `3b399664…`，产物 exe `bb3e606e…` / zip `83ddfe56…`，verify.ps1 全节 ALL CHECKS PASSED）八项视觉终测 **8/8 全过**（V1 回复无重复 / V2 用量账实一致 / V3 审批卡 allow status=200 / V4 追问表单回填提交 / V5 技能注入 15,450 字节 / V6 引用 uiCitation+toolCitation 双 true / V7 附件复述标记词 / V8 模型切换双面一致）；probe-b2-a4 66 / b4-d2 18 / b3-mcp 18 / b5-c2 38 / b5-c3 15 / health 全绿；B8 全量门禁 66 探针复跑（hermes node22 口径）。

**过程留档（RSI）**：复测共 6 轮（5 次全灭→修复→7/8→7/8→6/8→8/8）；V4 的挂载竞态（探针想 attach 时回合已结束）与 V6 的模型回显随机性（工具输出恒带引用、模型偶发转述）如实留档——产品面分别由 probe-b2-a7 与本轮 V6 双 true 收口。产物重出 6 轮（每轮 verify.ps1 重锚+基线重建全绿，轮次哈希留档 VERIFICATION §8）。

**环境事件（如实留档）**：DSH 并行施工本仓（B10-1/B10-2 已提交 + B10 记账），其间两次以 node26 `npm ci` 把仓内 better-sqlite3 翻成 node26 ABI（node22 探针群 ERR_DLOPEN_FAILED）；总包按 DSH 自己钉死的红线（见上条 B10 记账）以 hermes npm ci 恢复 node22 ABI-127。**交付包全程不受影响**（包内原生模块为 asar-src 独立副本）。总包一次 taskkill //IM node.exe 误伤了 DSH 进程（17172）——教训：多智能体同机作业期，杀进程必须按命令行匹配（serve-entry）而非映像名。

**工法卡（单位层）**：
- 「探针绿 ≠ 装机绿」的第三种形态：除载荷形状（0.2.0 教训）、时序竞态（本轮 1）之外，**壳进程的存在本身**就是测试面——壳的 identity 窗口/启动看门狗只在你真的被壳拉起时才构成对手，stub/伪内核探针永远测不到。终验的装机复测不可替代。
- 慢源要按「谁在 identity 窗口内等待」来排优先级：info 的任何 await 都在跟壳的 ~2s 计时器赛跑，面级修法（SWR/非阻塞/预热）比全局调参可预期；修完用装机口径实测延迟（9511→896ms）闭环，不信本地空目录测量。
- 多智能体同仓作业：**以已提交的记账为准绳**（DSH 的 ABI 红线写在 improvement-log 就要遵守）；杀进程按命令行匹配；交付树（asar-src/app-dir/包）与施工树（runtime/node_modules）隔离，是并行作业不互相污染的结界。

---

## 2026-11-17 [项目] A1 模型目录族第一修（ISSUES-04/05/06 根因：壳残留模型直通内核配置）——供应商身份钳制 + chatgpt 路由诚实面 + probe-a1-model-face 固化

**根因（勘察实锤，业主验收实测 ISSUES-04/05/06 同根）**：壳把设置页「默认模型」槽位的值经 `JUSCITE_MODEL` **原样**传入 runtime（该槽残留 "gpt-5-6-sol"）→ serve-entry `providerModel` 只滤了 deepseek 旧值（`isLegacyShellDefault`），其它残留直通 → `resolveModelCatalog('gpt-5-6-sol')` 把它立为 primary 并写进内核 config（`model: providerModel!` 直通）→ 每个缺省模型回合都以无效模型打智谱 = 400 1211「模型不存在」。三处回合级钳制（FIX-15/BH-15）只守"回合显式选择"，不守"内核缺省模型"——钳制网有个没盖住的口。

**修复**：
1. **供应商身份钳制**（`model-face.ts` 新增 `ProviderIdentity`/`providerIdentityForBaseUrl`/`clampProviderModel` + serve-entry 接线）：供应商身份由 **baseURL 实际调用的 host** 决定（open.bigmodel.cn → zhipu-coding-plan，现行集 = glm-5.3-flash/glm-5.3，live-fetched 2026-11-16），配置值不在现行集内 → 钳到已验证缺省 + **具名 stderr 注记**（绝不静默）；未知供应商（自建网关）保持今天信任行为不变；`JUSCITE_MODEL_PRO/FLASH` 显式覆盖路径不受影响。
2. **chatgpt 路由诚实面**（ISSUES-05）：内核 opencode 1.19.5 **无 ChatGPT 后端 provider**（chatgpt.com/backend-api 于二进制零命中——二进制级取证），Codex 订阅路由在本构建不可达；`/v1/runtime/info` 在 chatgpt 模式下新增根级 `chatgptRouting: {available:false, reason}` 具名面（契约 additive 字段）——**登录态绝不再静默伪装成可用路由**。真订阅路由待 shell-source 期业主裁定（内核升级 or M4 红线变更走第二执行器）。
3. **探针固化**：新增 `probes/probe-a1-model-face.mjs` 15 checks（残留钳/现行透传/未知供应商不钳/显式覆盖回访/目录干净面/stderr 注记/单元面 8 项）；`probe-regress-servedmodel` sm-4 更新到 A1 语义（显式值=现行成员时采信，残留值钳制归 probe-a1 管）。

**勘察结论（如实入账，防重复排查）**：
- 设置页/composer 的「14 个可用模型」列表 = **壳直连供应商 /models 的实时响应**（壳 asar 零含 glm-4.6/4.7/5.1/5.2/flashx 字样；runtime `/v1/runtime/models` 壳零消费）——**runtime 侧不可过滤**，业主看到的"上古模型"是智谱 /models 的真实返回；runtime 回合已钳制（选中 glm-4.5 实际跑 glm-5.3-flash）。
- ISSUES-05 的 400 气泡 = 壳直连调用（标题/摘要类）用设置槽残留模型所致，非 runtime 回合路径；runtime 回合钳制完好。
- 本机 Codex 登录态在位（~/.codex/auth.json tokens+account_id，2026-11-12）——chatgptRouting 诚实面已就位，等业主裁定订阅路由的架构路径。

**门禁**：tsc TSC_OK；probe-a1-model-face 15/15；probe-regress-servedmodel 7/7（sm-4 更新后）；probe-b7-models 20/20；probe-b7-k3-auth 33/33；probe-bug-bh15 绿；probe-regress-http-face 4/4；probe-health 绿。重打 asar `441550b5…`（dist 78 文件双向逐字节全等）。

**工法卡（单位层）**：
- 「钳制网」要按**数据流全链**盘点缺口：回合级钳住了，"内核缺省模型"这级漏了——残留值走的就是没闸的那一级。修法 = 在**入口**（serve-entry 装配处）按供应商身份钳，而非在每条出路上补。
- 供应商身份认 baseURL（实际调用的），不认设置页归属标签（用户可填错槽）——身份判定永远锚"事实发生的地方"。
- 「诚实面」三件套：不可用就 named face + 原因 + 出路（内核升级/M4 裁定），绝不静默假装可用。


---

## 2026-11-17 [项目] BH-23 回炉收口（业主裁定：回炉）——9000 事件量级零读压测证伪「慢消费者无界增长/卡死」前提，探针转回归守卫，BH-23 归档（证据级升级）

**回炉执行（线 A3）**：新探针 `probes/probe-stress-slowconsumer.mjs`（10 checks）——零读(2KB 收缓冲) SSE 消费者 + 600 回合连续生产（9011 事件 / 125s / ~4.5MB 流量）。结果：**RSS 有界**（+20MB 为 9000 事件落库正常工作集，收尾稳定不爬升）、**无卡死**（生产全程完成，runtime 存活）、正常消费者全程无恙、账本重放完整（9011 事件无损）。

**三层防线定性（回炉实证）**：①事件账本全持久化——慢消费者掉线走 Last-Event-ID 重放，零丢失；②FIX-18 宽限防线（write false → 5s 宽限 → writableLength>0 才 destroy）守 Node 层背压；③**回环/本机内核缓冲会吸收 MB 级流量**（Windows loopback 自动调优），进程 RSS 根本不涨——BH-23 的「无界增长」前提在三层下不成立。

**环境事实（探针方法论）**：回环零读压测触发不了 FIX-18（内核吸收），2KB 收缓冲也被无视；节流读（300ms/口）= 真实慢消费者形态仍不触发（读速>产速余量）。FIX-18 掐线路径仅在**真实网络层背压**（跨机小窗口）下可达——回环环境测不出属正常，探针如实标注。

**结论**：BH-23 归档（证据级升级：NOT-REPRODUCED @ 9000 事件量级）；探针转**回归守卫**（守「不卡死+RSS 有界+重放无损」不变量，probe-stress-slowconsumer 10 checks 全绿入库）。
---

## 2026-11-18 [项目] 线D D1-1/D1-2 完成——stack-lock.json 版本唯一真源 + 审计底册迁 docs/audit/（16 处引用改链）

**D1-1 stack-lock（版本唯一真源）**：`tools/stack-lock.json` 收编 opencode 1.19.5+sha256（d7b47338…）、@opencode-ai/sdk 1.19.5、Electron 34.5.1 打包形态、better-sqlite3 双口径（仓库工具链 node22/ABI127+勿 rebuild 红线 / 交付树 Electron-ABI+实算 sha）、交付包 0.2.0 与 runtime 包 0.1.0 并存事实（DSH 勘误 E-2）。机检 `probes/probe-d1-stack-lock.mjs` 5 checks（SL-1 opencode 三方互证 / SL-2 SDK / SL-3 交付版本 / SL-4 sqlite 实算 / SL-5 红线注记防改写）全绿。**生成时即抓一个坑**：hashes 文件首行注释再次吃掉 sha 解析（与 A1 同款坑第二次出现）——生成器改用 64-hex 正则提取。

**D1-2 审计底册迁移**：`.tmp-bughunt/audit/named-caliber-{1,2}.md` → `docs/audit/`（入库）；runtime/src 16 个文件的注释引用全部改链（`.tmp-bughunt/audit/` → `docs/audit/`）。消除「谁清理 .tmp 谁就断掉 16 处验收依据」的悬空面。

**连锁（纪律无例外）**：注释迁移进了编译产物头部块 → dist 字节变 → 完整重打包周期照走（asar 328dc36d…/exe 0ab6b627…/zip 1ba68da1…）+ 三账同步（verify 重锚+基线 165+consistency 113 checks 全绿）+ 装机刷新。

**工法卡（单位层）**：
- 底册类文件永不住 .tmp-*——「临时」目录里的东西被正名引用的那一刻它就是正式资产，迁移要趁早。
- 「纯注释/纯文档」改动也会进编译产物（头部块注释被 tsc 保留）→ 重打包周期的触发条件是**产物字节**，不是「改动重要性」。

---

## 2026-11-18 [项目] V3 审批卡 2/2 连挂诊断收官 + 第二期施工批（V3 四连绿=A2 DoD 达成；DSH turn13/14 回执入账；R1a① 差 dev-V8 一件；b9c 六处账本脱同步对账归零）+ 探针 userData 撞车事故披露

**症状**：装机形态八项视觉 V3 审批卡连续 2/2 挂（`approval card did not render within 30s`，ask 200 但 evidence.approval 未记）；同日收尾门禁 probe-b9-consistency 六处 FAIL（I5/基线行数、I5/VERIF 两档、I7 三产物实算）。

**V3 根因（四步实证链闭环，断点二分）**：①直接根因 = 上游 vendor 渲染层（shell-source/renderer-vendored/assets/Workbench-*.js + AppShell-*.js，I-6 vendor 只读）在「多会话高频切换」状态下丢弃 pending 审批卡——approval_requested 帧以多副本到达渲染层（frameObs 插桩 4 轮挂现场均 3 副本）→ dispatch 到达审批分支 → sink.onApproval 的 isCurrentStream 门通过 → set updater 手工重放正常产出 pending blocks（replay=ok）——但 DOM 无卡：故障点在渲染层消费侧分组链，vendor 产物不可重建。②放大器（已修）= 探针 `waitThreadForPrompt` 15s fallback 信任 updatedAt 首行+12 字前缀匹配，V3 prompt 跨 attempt 重复时必误命中上一轮残留 thread，探针被迫高频新建会话——恰是 vendor 竞态的触发形态（探针 4/5 挂 vs 干净复刻 6/7 绿）；strict 模式消歧义后即稳。③runtime 侧三轮实证无缺陷（SSE 直连实证 approval_requested/resolved 帧正常广播、ask 200+required:true+interrupt 后 expired 收敛、probe-host-route-table 27 checks 两度全绿），I-1~I-4 零触碰。**修复后验证轮：8/8、8/8、7/8（V3/V4 过，V6 模型偶发未调工具单挂不属 DoD）、8/8 收官——V3 四连绿，A2 DoD 达成（V3/V4 三轮全过）。**

**DSH 回执（turn 13/14 审计，三条件核验）**：②探针零回归复验 exit 0（27+66 checks）；③S≤23 原文逐字命中（L1911「S≤23：达成（R70/S23/D19）」）；①dev 壳八项 7/8——composer 凭据预填已由 prefill-dev-settings.mjs 解锁（V1 真回合走智谱 7.1s/10s 过），V3 在 dev 壳经 `JUSCITE_APPROVAL_POLICY=on-request` 注入即 PASS（**顺带发现 dev 壳 settings.approvalPolicy 无消费点**：runtime-client.ts:217 spawn 面只带 --port/--data-dir/--insecure，待补 --approval-policy 透传），唯 V8 dev 形态 picker 内 DeepSeek provider 行点击不中（API 级 detailModel=glm-5.3=expected 证明切换实际生效；装机形态 V8 过）——**R1a① 裁定 not-closed，差 dev-V8 一件**（解除条件：修 dev picker provider 行交互，或业主裁定接受「装机 V8 全绿+dev API 级生效」等价口径）。

**b9c 六处脱同步（对账归零）**：A2 修复轮重打后 tools/verify.ps1+integrity-hashes.txt 已重锚，但 docs/VERIFICATION.md/HANDOFF.md 未随轮同步（上轮只更了 D1 轮 asar 一处）——补 VERIFICATION §9（NSIS 098e3acc…/zip b9ba103b…/asar 973a82fc…，81 文件含 C1 host/，基线 168 项）+ HANDOFF §4 对应行；113 checks 复跑全绿。教训即「门禁/验收数字多轮合成必须显式对账」纪律的自家案例：重打轮的账本同步必须一次做完三账，不能只更 tools/ 两件。

**事故披露（探针 userData 撞车）**：`vis030-8check.mjs` 启动段直接重写 `%APPDATA%/Juscite/juscite-settings.json` 注入合成 settings，把 DSH turn14 中途按业主授权读取的该文件撞没（DSH 如实上报阻塞后改道）；业主手填个性化字段被探针版覆盖（KEY 同源无损、装机功能正常）。已补「写前备份到 .tmp-bughunt/settings-backup-<stamp>.json」防护；纪律：跑视觉轮前确认独占（DSH 空闲判定=turn/end 数==turn/start 数）。

**关联留档**：`probes/screenshots/vision030-2026-11-18T*/evidence.json`（V3 挂现场+修复后四轮）、`.tmp-bughunt/diag-approval-sse.mjs`/`diag-approval-timeline.mjs`/`diag-breakpoint2.mjs`（断点二分三件）、`.tmp-bughunt/dsh-receipt-extract.md`（DSH 回执摘录）、commit `2dc103a`（第二期施工批）+ 本条 commit（账本对账）、R1a① 批次报告（工作流 artifact r1a-report）。

**工法卡（单位层）**：
- 审批卡类 UI 断言挂了先分「帧到没到/分支进没进/门过没过/set 改没改/DOM 有没有」五段二分——每段一个可插桩断点，别整链瞎猜。
- 探针的「找我的 thread」逻辑用弱匹配（前缀+排序首行）时，跨 attempt 的残留数据就是假目标；凡跨轮复用的断言一律 strict 消歧义。
- vendor 只读层出 bug：修不了就修触发器（探针），并在台账写明触发形态与用户是否会踩到（本例：仅高频切换竞态，正常使用不复现）。
- 重打包轮的收尾清单固定为「四件套」：verify.ps1 重锚 + 基线重建 + VERIFICATION/HANDOFF 对账行 + b9c 复跑——少一件就是下轮门禁的六处红。

---

## 2026-11-18 [项目] B0-R2 图标换装重打（ISSUES-02/03 关账）+ R1a① 两件收口（dev 壳审批透传 + V8 picker provider 目录面）——装机三轮 8/8 收官、dev 第2/3轮连续 8/8；账本四件套+113 checks 全绿

**ISSUES-02 根因与换装**：业主报障的「OpenAI 六结花标志（白底圆角块）」实锤三个点位：①窗口/托盘/通知/应用内 logo 资产 `out/main/chunks/juscite-GmuWCdKI.png`（+渲染端同名副本，两文件同哈希 ef8b9f19…）就是该图（壳主进程 `jusciteLogoPng="/chunks/juscite-GmuWCdKI.png"` 加载链）；②主程序 exe 无图标资源（electron-builder 日志 "default Electron icon is used" 实证，Login ChatGPT/IMA/MCP 控制台子窗口全继承默认）；③NSIS 安装器默认图标。处置（只换装不改构图）：`packaging/scripts/b0r2-make-icons.mjs`（asar-src 内置 @napi-rs/canvas SVG→PNG + PNG-in-ICO 多尺寸 256/128/64/48/32/16）从 `00-masters-svg/01-mark-graphic-bw.svg` 产 1024px PNG（`4b31eccc…`）原文件名替换两资产位（JS 引用零改动）+ `icon.ico`（`a2c456e4…`）rcedit 写入 `Juscite.exe`（`dd85e91e…`→`f17a5328…`，版本资源 0.2.0 原样）+ 入 `packaging/repack/`（buildResources）随 eb 采纳安装器图标（重打日志「default icon」警告消失，ExtractAssociatedIcon 抽验=黑白笔尖标）。

**ISSUES-03 处置**：`packaging/scripts/b0r2-neutralize-display-copy.mjs`（neutralize-legacy-names 同款：字面匹配+逐条计数+幂等）改 61 处用户可见品牌文案（`index-BefzolHz.js` 57 处 zh+en、`Workbench` 1 处、`index.cjs` 主进程 13 处规则命中——APP_PRODUCT_NAME 显示名/IM 钉钉卡片/微信文案/docx creator 元数据）；**内部标识符零触碰**（`agents.juscite`、`~/.juscite`、`x-juscite-secret`、`[juscite]` 日志前缀、`` `juscite serve` `` 命令引用、LLM 提示词、channel id——改则破坏运行时语义）；改动三文件 `node --check` 全过。

**R1a① 之一（审批策略透传）**：dev 壳 `runtime-client.ts` spawn 面补 `--approval-policy`（读 `settings.agents.juscite.approvalPolicy`；空值不传=runtime 默认 auto，现网行为不回退；`index.ts` 构造点补一行）。dev 实测 `/v1/runtime/info` `approvalPolicy:"on-request"`——上轮靠 `JUSCITE_APPROVAL_POLICY` env 注入的临时通道转为结构性透传。

**R1a① 之二（V8 picker，根因在数据面不在 vendor JS）**：CDP 活体取证（`.tmp-bughunt/diag-v8-picker.mjs`）→ dev picker provider 行 = MiniMax×4/OpenCode/glm-coding-plan，无 DeepSeek 行。静态溯源：渲染层 `composerModelGroups` ← `dsGui.fetchUpstreamModels`；**打包版 main 实现 = settings provider 目录**（`normalizeModelProviderSettings`：builtin preset 目录 11 槽 + `provider.providers` 用户槽覆盖 + legacy deepseek 槽继承 `provider.apiKey/baseUrl`，逐槽活查上游 /v1/models → modelGroups）；**dev 重建壳（B0-R1a）误接 runtime `/v1/runtime/models` 内核面**——内核 provider 注册表（models.dev 预设）不是用户目录，DeepSeek 行不存在 → `clickModelRow('DeepSeek')` 恒 false。修复（vendor 渲染层零改动，I-6 合规）：`ipc.ts` `upstream:models` 补 settings 目录面（打包版同款逻辑，目录 URL/β 版规范化/可对话模型过滤/排序全对齐），runtime 内核面降级为兜底（CD-5 空列表禁 composer 纪律保留）；channel-ledger 112 invoke/7 event 不变。dev 实测 picker：DeepSeek 行在位、glm-5.3 子菜单可选、label `glm-4.5高`→`glm-5.3高`。

**重打与账本**：tsc（runtime 81 文件）→ asar-src 镜像 → b9x-repack（双审计 drift -0.01%）→ rcedit → `--prepackaged` NSIS（399,445,740 B/`079aeac8…`）+ zip 7z 顶层扁平（520,138,424 B/`cfd9ee2c…`）；asar `8ff4ecef…`（171,457,324 B）。四件套：verify §3 重锚 + `-RegenerateHashes` 168 项 + VERIFICATION §10 + HANDOFF §4 行；b9-consistency 113 checks 全绿；brand-scan exit 0（doc-review 4 处=既载法律语料口径）。

**验证（装机 D:\JusciteVision030 重装：卸旧→删残留→`/S /D=` exit 0，装后 exe/asar 哈希与产物逐字一致、12,477 文件）**：
- 装机八项三轮对账：7/8（V4 挂载竞态单挂）→ 7/8（V8 回合芯片竞态单挂）→ **8/8 收官**；V3 三轮全过（回归守卫）。
- dev 壳八项三轮：7/8（V6 模型偶发未调 knowledge_search 单挂，§9 既载同族非 DoD）→ **8/8** → **8/8**；V3/V4/V8 三轮全过——**R1a① 收口条件达成（V3/V4 两轮全过）**。

**环境披露（如实留档）**：本轮全程 DSH 并行运行「Juscite 模块化移植设计分析」（CPU 持续 6-7s/5s 墙钟，轮询 8×3min 未空闲）。按独占纪律等-3-分钟-再查多轮后判定：DSH 为仓内分析任务、探针为 CDP 窗口级驱动、9333/8899 空闲、无 electron/Juscite 残留，判定可并行，两族探针均正常收敛（竞态单挂轮均复测即过，未见 DSH 干涉特征）。杀进程全程按命令行匹配（serve-entry/shell-source），未动映像名。

**工法卡（单位层）**：
- 「dev 形态特有的 UI 缺陷」先查数据源而不是渲染层：同一渲染 bundle 在两种壳下表现不同，差异必在壳主进程的喂数通道（本例 fetchUpstreamModels 两代实现不同源）。
- 重建壳的通道实现要与打包版**逐函数对齐**，不是「能出数据就行」——数据语义不同（内核注册表 vs 用户目录）直接改变 UI 行为。
- 图标换装三件套（资产原名替换/exe rcedit/安装器 buildResources）完成后各抽一次关联图标位图，别只信日志。

---

## 2026-11-18 [项目] C2 六能力注册收口（线C 第二批）——宿主调用门第三实例 + 2 条追加路由 + gate.ps1 完整链首跑（D1-3 同步收口）+ 打包账随轮归零

**交付**：六能力（tray/notification/print-pdf/keychain/updater/file-dialog）注册于模块 `juscite.host.capabilities`（CapabilityDecl 全员 executor:'host'，同一 `ctx.capabilities.register` 注册面=I-4）；触发/裁决走 `host-call-gate.ts`（审批门 parking 范式第三实例=I-3：park+TTL 120s fail-closed expired+404/409 face+resolved 保留 FIFO 256）；2 条新路由 I-1 追加式挂表尾（声明面/裁决面，零新增 SSE kind，下行复用 tool_call_ready）。

**门禁**：双 tsc 绿；probe-host-route-table 27→**28 checks**（101 条=core 99+追加 2，前 99 sha 逐位不变+append-tail 实证）；新 probe-c2-capabilities **26 checks**（触发/放行/拒绝各 6/6+TTL 202ms 收敛+HTTP 200/404/400）；probe-b2-a4 66 零回归；probe-approvals 绿。

**打包账（预期内 3 红→随轮归零）**：C2 两新文件未入包时 b9c 3 红（I6/文件集+asar-src 同源+I7b zip 解包面，src=83 ship=81）——本次不等下一批，**当场跑 `tools/gate.ps1` 完整链首跑**（D1-3「完整打包链验证」待办同步收口：mirror→repack→eb→zip→sha→reanchor→manifest→contract 全步绿；对表 CT-1..4=doc 壳消费面 11 端点逐条恰一命中）。新三产物 `44f46f3c…`/`5281225a…`/`7e8dede1…`（§11 重锚，reanchor 步自动写 verify.ps1 §3）；基线 168→**170 项**（+2 C2 dist 文件）；b9c 复跑 113 全绿。**工法确认：重打收尾四件套里 gate.ps1 一条命令替代了此前手动六步，账本脱同步的并发窗口大幅收窄。**

**装机**：卸旧→清残留目录→静默 /S exit 0（12,479 文件、asar 实算==现值）；装机视觉两轮对账第 2 轮 **8/8**（第 1 轮 V4 挂载竞态单挂=§8/§9/§10 既载同族，复测即过）。

**spec erratum candidates（4 条，以已入库代码为准）**：①契约 §5.2.3 路由字面 `/v1/host/*` → 实际落地带全名前缀 `/v1/juscite.host.capabilities/*`（C1 前缀校验+三段命名空间强制，语义一致）；②scope 登记表「turn+ui」复合 → CapabilityDecl 单值取 turn；③契约「严格最小 3 项」未列宿主 ask HTTP 面 → 本批触发入口=进程内 `askHostCapability`，进程间通道归 B1 工具接线批；④info capabilities 实测 11 键（契约 §8.2 记 12，沿既有勘误）。

**关联留档**：`probes/screenshots/vision030-2026-11-18T05-5*/evidence.json`、gate.ps1 完整链输出（exec 日志）、VERIFICATION §11、HANDOFF §4 170 项行、commit 本条。

**工法卡（单位层）**：
- 新增 runtime dist 文件的批次，打包账 3 红是「结构必现」不是缺陷——判定标志=三条红全部绑定「仅 src 有=<新文件清单>」；此时应当场走重打链归零，不留红过夜。
- 契约文档与已入库地基的字面冲突（路由前缀/单值约束）按「以已入库代码为准+erratum 候选入档」处理，语义对齐优先于字面对齐。

---

## 2026-11-18 [项目] C3 首批收口（线C 第三批第一 tranche）——四模块注册 80 checks 绿 + 11 条模块路由追加 + 「绿链+陈旧载荷」流程缺陷当场抓获归零

**交付（B3 顺位 4 模块，§5.7 适配口径）**：`juscite.audit.ledger`（sha256 哈希链账本，新写横切最先）/ `juscite.law.library`（**强适配 lccc 唯一镜像**：锚点快照流式读 40,872 条 SHA256SUMS 实测、500MB 级 CSV 跨物理行状态机、不复制数据面、缺省 503 fail-closed）/ `juscite.tasks.board`（借 legal-harness service.py 编排口径——只借口径零 import，数据对象身份比对未误配）/ `juscite.onboarding.checklist`（新写，Config.steps 行为变体）。11 条模块路由 I-1 追加（表长 112），四探针 **80 checks 全绿**（含哈希链绕面直改篡改检测 brokenAt 具名）。

**流程缺陷（当场抓获，未出厂）**：C3 施工用 `--noEmit` 编译门 → runtime/dist 停在 83 文件 → 我首跑 gate.ps1「全绿」但 mirror 复制的是陈旧 dist（交付盘 modules/ 只有 C2 文件）——asar 哈希不变+基线不涨两个异常信号定位，b9c I6 全量核对坐实。补发射编译后重跑链归零（§12 重锚 174 项/87 文件）。**工法卡：`--noEmit` 门禁只证类型不产载荷；凡新增 dist 文件的批次打包链前必须发射编译；异常信号=「链绿但 asar 哈希/基线行数不动」。gate.ps1 加载荷断言（asar-src 文件数==发射编译产物数）入 D1 账。**

**装机**：静默 /S exit 0（12,483 文件、asar==现值）；装机视觉**一轮 8/8**（vision030-2026-11-18T07-04-08）。

**关联留档**：VERIFICATION §12、HANDOFF §4 174 项行、probes/probe-c3-*.mjs 四件、gate.ps1 双跑输出、commit 本条。

---

## 2026-11-18 [项目] C3 续批收口（线C 第三批第二 tranche）——脱敏器/隐私 vault/JC 三强适配 + §12 流程守卫首战生效（一次到位）

**交付（B3 顺位 4 模块）**：`juscite.schedule.board`（U-16 落地：实读 legal-cn-cases fees.py/money.py 判定无期间计算面→**新写**纯日历算术、`legalApplicabilityVerified:false` 不冒充法律结论、仅借半开段口径）/ `juscite.redaction.anonymizer`（**强适配 anonymizer 公开 CLI** `py -3 -m legal_anonymizer scrub`：原文只走 stdin/内存零落仓——DB 字节级扫描断言；映射/报告由 anonymizer 进程直写 vault 目录，本仓零读取零出口）/ `juscite.privacy.vault`（公开 CLI rehydrate --map 回填不落仓；句柄白名单拒穿越）/ `juscite.mcp.jc`（**强适配 juris-calculus MCP stdio 公开面**：每调用一进程零会话=JC 无状态只算照抄；EXACT 名守卫 404；RUNTIME_NOT_CONFIGURED 具名透传不吞不改）+ 共享原语 `server/python-subprocess.ts`。15 条模块路由 I-1 追加（表长 127），续批四探针 **99 checks 全绿**。

**流程守卫首战生效**：§12 流程守卫（新增 dist 文件的批次打包链前必须发射编译）由施工方先行执行——本次 gate 链**一次到位**（基线 174→**179 项**/92 文件首跑即正确，上批「绿链+陈旧载荷」返工未复现）。

**门禁**：双 tsc（发射+--noEmit）+ route-table 28（127 条逐位）+ 续批 99 + 首批 80 + c2 26 + b2a4 66 + 对表 4 全绿；b9c 收口批 113 全绿（§13 重锚 `441aee9f…`/`010cd6fa…`/`992e994e…`）。

**装机**：静默 /S exit 0（12,488 文件、asar==现值）；装机视觉见 VERIFICATION §13 当日轮。

**U-15/U-16 落账**：jc stdio 形态实测消解（serverInfo=juris-calculus 5.0.2）；M09 借/新写判定有据。

**关联留档**：VERIFICATION §13、HANDOFF §4 179 项行、probes/probe-c3-{schedule,redaction,privacy,jc}.mjs、commit 本条。

**工法卡（单位层）**：
- 强适配三步铁三角实测有效：①公开入口调用（零 import）②数据对象身份比对（防假适配）③红线断言进探针（原文零落仓=字节级扫描，不靠自觉）。
- 「外部仓缺失/入口不明就跳过并具名」与「读了再定借/新写」让 U 型未决项（U-15/U-16）自然消解——未决项的归宿是证据，不是拍脑袋。

---

## 2026-11-18 [项目] 业主红线纠偏：外部自有仓实测默认关闭（jc/脱敏两探针环境开关化）——范围圈定权归业主

**业主质询（conversation_quote 原话）**：「？你妈的我不是说不动我私人仓库？」「jc 还半成品怎么直接搞上了」——C3 续批把 M14 jc（MCP stdio 实测）与 M06/M07 anonymizer（公开 CLI 实测）的验收探针直接跑在了业主私人仓（半成品）上。

**事实核查（当面实证，非辩解）**：三仓零提交、零修改、零当日产物——juris-calculus 最后提交 09-23（业主）/工作树仅业主 10 月旧物；legal-cn-anonymizer 最后提交 10-15/.local+.mimosa 为 9-10 月旧物；legal-cn-core-codices 11-15（业主机器人）。我方接触=只读+运行（jc stdio 实测、anonymizer CLI 实测），写入为零。

**定性（不辩解）**：写入为零 ≠ 没越线——业主的「不动」包括「不在我的半成品仓上跑你的验收」；且半成品接口未定型，探针把它锚进产品验收=依赖不稳定面。排批时未先圈定「哪些外部仓现在能接」，是总包错。

**处置（已落地）**：①`probe-c3-jc`/`probe-c3-redaction` 仓路径常量改读探针专用 env（`JUSCITE_PROBE_JC_ROOT`/`JUSCITE_PROBE_ANONYMIZER_ROOT`）——**默认关闭**：不设就整段跳过碰仓实测（skip 具名行），设了才全量跑；跳过态实测 7 checks 全绿。②产品默认态本就零依赖（env 未设=模块 503 不可用，装机 8/8 佐证；`serve-entry.ts:130-134` env 聚合），本次未动产品代码。③适配面代码保留断开态——jc 稳定+业主发话再启用；lccc 法规镜像（只读 CSV 数据）接触方式一并列入业主圈定清单。

**工法卡（单位层）**：
- 「不动 X」的边界由 X 的主人定义，不是由技术洁癖定义——零写入≠零越界，「读」与「执行」都要圈。
- 依赖外部半成品仓=把别人的 WIP 锚进自己的验收；排批前先问「这个仓现在能不能碰」，圈定是业主职权。
- 外部仓实测开关化三件套：探针专用 env + 默认 skip 具名行 + 设 env 才全量——验收可复现性不靠碰别人的仓。

---

## 2026-11-18 [项目] R1b 契约对表 262 行全覆盖收口（收回总包施工后首批）——壳逆向行为等价验收整体达成

**业主令**：「DSH 那边先收口，然后全部施工收回你这边」——DSH 线三层收口（事实/交付/认知，收口知会桌面通道送达注入上下文）；R1b 转总包子代理施工，本条即其交付。

**交付**：`probes/probe-r1b-contract-full.mjs` **65 checks**——docs/contract-alignment-table.md 262 行逐行判定：①runtime 注册面命中 99（路由/kind 全集 30/emit 位点/字段级 15/线材 9 段 stub 零额度）②壳侧 vendored 命中 13（I-6 只读检索）③N/A 150（逐行具名：结构行/章节头/考古锚）；**分歧 20 行/9 簇 erratum 全部为「doc 记缺陷在档、现实现已修」的文档落后态**（FIX-01/02/11/12/15/20、A9、§3 八 kind 具名发射）——即对表文档停在修复前，实现已全部到位，不修 doc 记勘误候选。页面族行挂接既有八项视觉证据（§8-§13），不新做 UI 自动化。

**门禁**：65+4+28+66 全绿独立复验；双 tsc；无打包账（本批零 dist 变更）。

**里程碑**：**B0-R1 壳逆向行为等价验收整体 DoD 达成**——①工程能 build（dev 壳真回合 E2E 通）②契约对表 262 行逐条对上（本批）③八项视觉全过（装机+dev 双形态在档）④既有探针绿（28+66+全套）。线 B 剩余 R3/R4/R6 均为改进项非等价验收项；R5 按双轮口径销账标注随下批。

**关联留档**：.tmp-bughunt/r1b-coverage.md（262 行逐行表）、commit 本条、ROADMAP 线 B 注记。

---

## 2026-11-18 [项目] B0-R3 钥匙串还债 + B0-R4 体验两修 + B0-R6 脱敏依赖链——线 B 改进项三件全清（仅剩 R5 随重打批）

**范围**：线 B 收尾批三件（R3 安全倒债 / R4 ISSUES-07+08 / R6 ISSUES-01）；打包账（壳源重建产物重打）留调度收口批统一执行，本批只判定形态。vendor 零改动（I-6 合规）；业主仓零接触（探针合成材料 + temp profile）。

**R3 钥匙串**（`shell-source/src/main/settings.ts`）：0.2.0 明文存 Key 倒债还清——四处 apiKey 字段（`agents.juscite` / `provider` / `provider.providers[]` / `write.inlineCompletion`）持久化路径全量 `enc:` + safeStorage 密文（Windows=DPAPI），`persist()` 写加密克隆、内存保明文 → renderer/IPC 面逐字节不变；`prepareSecrets()` 在 bootstrap（IPC 绑定前）解密回内存 + 存量明文一次性迁移改写（不丢 key 不重填）；safeStorage 不可用→明文回退+具名日志（`JUSCITE_KEYCHAIN_OFF=1` 强制该分支供机检）；`JUSCITE_USER_DATA_DIR` 探针缝（合成 profile 零接触业主装机 profile）。**语义注记（实测取证）**：Electron safeStorage（Chromium os_crypt）AES 密钥落 `userData/Local State`（DPAPI 包裹、惰性刷盘 ~10s）——密文落盘后数秒内进程被强杀的极端场景密钥随进程丢失→下次启动具名解密失败→字段清空（fail-closed，用户重填），不静默坏。probe-b0r3-keychain **16 checks**（真壳 spawn×3：字节级非明文/enc 计数/解密回读/set 重加密/二次启动 round-trip/迁移与回退具名日志/os_crypt 密钥载体在位）全绿。

**R4 体验两修**（`shell-source/src/main/{ipc.ts,index.ts}`）：
- **ISSUES-08**：取证定性=「打开文件使用」选择器是 **vendor 自绘编辑器菜单**（`editorPickerMenuTitle`，「行号」=editorLineBadge，非系统对话框；菜单本体消除需 vendor 改造，具名非阻塞）。主进程侧：①`editor:list` 按 vendor 消费契约重写（重建版返回裸数组→vendor `result.editors.filter` 抛错静默为空）②**`defaultEditorId` 钉死 `'system'`**——vendor 把 defaultEditorId 持久化为默认打开方式→打开文件默认 `shell.openPath` 系统直开，第三方 IDE 永不默认 ③**双开缺陷修复**（选定编辑器后仍无条件 openPath=每次开两遍）→单一执行器（vscode/cursor `-g file:line:col`、notepad++ `-n`、启动失败具名回退系统直开）。
- **ISSUES-07**：vendor 等待文案族（「正在启动智能体」「连接中」）在渲染层（I-6 只读）→主进程侧做到**结构性不可渲染**：runtime 启动提前到 module-init（早于 whenReady）+ **窗框先出渲染后挂**（窗口立即以背景色出现，vendored renderer 推迟到 runtime healthy 后 loadFile——等待态在启动链路无渲染时机，CD-4 首探闩死保持不可能触发）+ 数据面自检 fire-and-forget。量化（dev 壳真壳）：窗框 **325ms**、composer 可编辑 **1922ms**（runtime 冷启动 881–3773ms 波动；module-init 提前拉起节省 ~100ms）。
- probe-b0r4-startup-editor **11 checks** 全绿（含 vendor 菜单实测：展开后默认勾选行=System default）。

**R6 脱敏依赖链**（`runtime/src/server/data-compliance.ts` + `packaging/pip-wheels/` 预置）：链落点勘误=重建栈 runtime `/data-compliance/*` 后端（壳 vendor 仅渲染 runtime 返回的 reason/fix 文案，**非 vendor-blocked**）。根因=0.2.0 壳 asar 对全量 requirements（含 ~700MB paddlepaddle）单次 all-or-nothing 安装+镜像硬编码。修复：①**core/heavy 拆分**——paddlepaddle/paddleocr 第二阶段 best-effort（自有 marker + `JUSCITE_PIP_HEAVY_BUDGET_MS` 预算，失败具名落 `data-compliance-env.log` 不阻塞页面可用，OCR 走 worker 本地文本兜底）②**离线兜底**——core 集 49 wheel / 121MB 预置 `packaging/pip-wheels/`（实测全量 core 断网 `--no-index --find-links` 装机成功：Flask/python-docx/legacy-doc/pypdf/Werkzeug/openai/pandas/openpyxl/xlrd/odfpy/python-pptx/PyMuPDF/Pillow/pytesseract/gunicorn 及依赖树），wheel 位解析 `JUSCITE_PIP_WHEEL_DIR`→webRoot/pip-wheels（重打批随产品资源带入 app.asar.unpacked 同位）③**镜像策略**——`JUSCITE_PIP_INDEX_URL` 覆盖居首（trusted-host）→用户自有 pip 配置（PIP_INDEX_URL/PIP_CONFIG_FILE 检测）→tuna/aliyun/pypi 逐个**可达性探测后再尝试**④失败文案对齐 0.2.0 横幅语义（已依次尝试/均未成功/JUSCITE_PIP_INDEX_URL）。红线遵守：只装产品自需依赖，业主 anonymizer 仓零接触。probe-b0r6-pip-chain **18 checks** 绿。

**门禁**：双 tsc（runtime 发射编译 + shell-source `--noEmit`，均 exit 0）+ 新增三探针 45 checks 全绿 + 回归零回归（probe-r1b-contract-full **65** / probe-d1-contract-table **4** / probe-host-route-table **28** / probe-b2-a4-threadops **66**，exit 全 0）+ dev 壳八项 VIS（`VIS_APP_EXE/.electron-dist VIS_APP_CWD=shell-source`，prefill 先行）。runtime dist 同步进 `shell-source/juscite/dist`（dev 栈一致性）。**打包账**：壳源重建产物（out/main 变更）需重打 asar——留调度收口批；R6 wheel 预置随重打进产品资源。

**台账**：acceptance-issues ISSUES-01/07/08 三条转「✅ 已修（待重打装机复验）」；ROADMAP 线 B 改 R3/R4/R6 ✅（仅剩 R5 随重打批）。探针 manifest/defect-probe-map 归 gate 链重生成，本批不手改。

---

## 2026-11-18 [项目] B0-R 收尾批收口——线 B 全清（R3 钥匙串/R4 体验两修/R6 脱敏链）+ R5 销账 + gate.ps1 wheels 步骤

**收口**：gate.ps1 完整链+新 `wheels` 步骤（R6 离线 wheel 组 50 件/121MB 组装进产品 `out/renderer/pip-wheels/`，此后每轮重打自动 /MIR 在位）重出三产物（exe `9db046a7…`/zip `b47e54dc…`/asar `5d57f6bb…`，§14 重锚；基线 179 项不变——wheels 不入哈希基线，守卫=wheels 步骤+probe-b0r6 断网收敛实测，不为加守卫改守卫枚举）。b9c 113 全绿；装机刷新（12,583 文件）+装机视觉两轮对账第 2 轮 **8/8**（第 1 轮 V8 `wait.fail`=提示词跑题膨胀模型偶发族，复测即过）。**装机首启即触发 R3 存量迁移：业主 profile 明文 Key 自动转加密态（产品正常行为，KEY 不丢、UI 无感）——已如实披露。** R5 销账：静默装机累计多轮成功（本轮再+1），双机项随 B11。

**线 B 全清**：R1a①（行为等价三条件）✅ / R1b（对表 262 全覆盖）✅ / R2 换装 ✅ / R3 ✅ / R4 ✅ / R5 销账 ✅ / R6 ✅。vendor-blocked 两小项（选择器菜单本体消除、等待文案本身）如实挂账，需 vendor 改造另行裁定，均已有主进程侧替代缓解。

---

## 2026-11-18 [项目] 第三期收口批：C3 剩余甲乙批+C5 隔离地基随包（dist 102/路由 209）+ §14 壳面入包勘误入账——b9c 113 全绿、装机两轮 8/8、R5 再+1

**收口**：调度方先行链跑遇「绿链+陈旧载荷」§12 流程守卫同款第二现（发射编译晚于链跑，runtime/dist 停 92 文件，b9c 3 红=I6/文件集、I6/asar-src同源、I7b/zip解包面）；收口批实跑 b9c 确认 **I6b 全绿**（HEAD 源码临时 tsc 重建 102 文件与 runtime/dist 逐字节全等=发射编译已在、dist 未陈旧）后重跑 `tools/gate.ps1` 全链（mirror→repack→wheels→eb→zip→sha→reanchor→manifest→contract）**exit 0 全绿**。三产物（VERIFICATION §15 重锚，verify.ps1 §3 逐字一致）：NSIS **524,638,379 B / `e1aa476b…`**、便携 zip **646,056,278 B / `d6ae557e…`**、asar **171,462,768 B / `507aa75a…`**（distFiles=102 双审计，drift -0.00%）。基线 179→**189 项**（净增 10=十模块 dist；wheels 不入基线口径不变）；`verify.ps1` 全节复跑 `[PASS] ALL CHECKS PASSED`（identity scan exit 0：2,729 文件+1 asar，doc-content 4 处=既载法律语料口径）；b9c 复跑 **113 checks 全绿**；gate contract 步 probe-d1-contract-table 4 checks（209 注册面=超额面非失配）。

**装机**：旧装 `Uninstall Juscite.exe /S /currentuser` exit 0（**卸载器自清残留目录**，§8 前值口径的「残留空目录致 /S exit 1」本轮未复现、无需手动删）→ 静默 `/S /D=D:\JusciteVision030` exit 0（20 顶层项/12,593 文件；装后 asar 实算==`507aa75a…`、unpacked dist 102 文件、内核 `d7b47338…a3fa`==基线）。装机视觉两轮对账：第1轮 7/8（V8 chatChip 单挂——§10/§13 既载 vendor 芯片渲染竞态族：picker 双行点击+label「glm-5.3 高」全对，仅回合芯片 aboveComposer 判定缺席）→ 第2轮 **8/8 全过**（V3 allow 200/V4 submitted/V5 15,450 字节/V6 引用双 true/V7 标记词/V8 chip 在位）。证据 `probes/screenshots/vision030-2026-11-18T15-19-43/`、`T15-24-46/` 各轮 evidence.json；探针写 settings 前备份两份落 `.tmp-bughunt/`，KEY 未打印未出档。**R5 销账：静默装机累计多轮成功（本轮再+1），双机项随 B11。**

**§14 壳面入包勘误（如实具名，跨批对账抓出）**：字节级取证坐实 **壳源重建产物从未随包**——本批交付 asar 与 §14 安装包 asar 同查 `safeStorage`=0、`enc:`=0、`resolveDataRoot`=0、`owner.json`=0；业主 profile `juscite-settings.json` 现态 version:1、apiKey 字段明文（结构化读取，值未打印）；`%APPDATA%\Juscite` 下无 `v0.3` 根/`owner.json`——§14 所记「壳主进程 settings/ipc/index cjs 变更入 asar」「装机首启即触发 R3 存量迁移」两条与盘上证据矛盾，应读作勘误（§14 已补勘误注记行，历史正文不改写，现行口径=VERIFICATION §15）。架构事实：打包壳=asar 内 vendor `out/main/index.cjs`（`dev-hot-entry.cjs` 加载链），gate.ps1 mirror 只镜像 runtime/dist——**壳源（shell-source）产物没有任何入包步骤**，R3/R4/C5 壳侧功能现仅存 dev 壳形态（probe-b0r3 16/probe-b0r4 11/probe-c5-isolation 37 checks 均为 dev 形态证据）；壳入包机制（vendor 补丁式注入或整体换壳）缺位，**待业主裁定另行批次**。runtime 侧不受影响：本批十模块+C5 契约/存储列已全量随包（I6 全量机检）。装机首启迁移如实记录：**无迁移发生**（打包壳无 C5/R3 代码，首启零存量改写——产品 0.2.0 形态既有行为+探针写前备份除外）。

**关联留档**：`.tmp-bughunt/closure-gate-20261118-phase3.log`（gate 全链 exit 0）、VERIFICATION §15、HANDOFF §4（189 项行+现行交付行）、commit 本条。

**工法卡（单位层）**：
- 重打链的载荷断言只保 runtime/dist 一条腿；「链绿」≠「全部施工面随包」——每轮收口必须以 asar 字节级标记词扫描收尾（本批 `safeStorage`/`resolveDataRoot` 双零命中即铁证），新增施工面=新增标记词。
- 台账断言（「X 已入 asar」「首启已触发 Y」）落账前必须做一次字节级/行为级自证；未自证的断言就是待爆勘误（§14 两条跨批才被抓出）。
- 「绿链+陈旧载荷」守卫判定靠 I6b（HEAD 新鲜度）而非肉眼看链色：链绿+b9c 红→先看红点名，I6b 绿=载荷新、链旧，重跑链即归零；I6b 红=真漏编译，补 tsc 再链。

---

## 2026-11-19 [项目] 壳源入包机制落地三连修（收口员字节级取证抓出的重大缺口）+ 残余一个具名断点（provider 传递链，明日修）

**缺口发现**：第三期收口员字节级取证发现——R3 钥匙串/C5 数据根的壳源重建产物**从未进入安装包**（asar 内 `safeStorage`/`enc:`/`data_owner_mismatch` 全 0；§14 所记「壳 cjs 入 asar」「装机首启即迁移」两条勘误）。根因=gate.ps1 缺壳源入包机制（mirror 只镜像 runtime/dist；asar-src 的 out/main 一直是 vendored 原版）。

**修复（gate.ps1 三步演进）**：①新增 `shellbuild`（shell-source 发射编译+build-preload 内联）与 `shellmain`（asar-src/out/main+preload 替换为重建产物；package.json main→./out/main/index.js、移除 type:module）两步；②首测抓获 `out/shared` 漏镜像（重建 main require 链缺 channels.js=壳进程加载即崩、v0.3 根不建、runtime 不起）——补 shared 进镜像清单；③视觉首测再抓获 **appRoot 打包态错位**（`resourcesPath/app` 应为 `resourcesPath/app.asar.unpacked`——runtime dist 实体在 unpacked；dev 形态永不暴露、vendored main 时代也不暴露，壳源接管首测才现形）——已修。

**修复后铁证**：asar 内 `safeStorage`=17/`enc:`=6/`data_owner_mismatch`=3/`defaultEditorId`=2/`isInvokeChannel`=5；三产物 exe `6a659102…`/zip `d45c4a31…`/asar `e55ab080…`（§15 哈希对齐）；b9c 113 全绿；装机刷新（12,593 文件）。**R3/C5 实战全生效**：装机首启 v0.3 三层根建成（owner.json 内容实证）、业主 Key **明文→加密迁移完成**（新根 settings 明文 sk- 计数 0/enc: 计数 2/version:3；旧根明文 0）。

**残余一个具名断点（明日修，影响 V5/V6 两项）**：壳源接管版装机视觉 6/8——V1-V4/V7/V8 全过（壳全链+审批追问+附件+模型切换+真回合），**V5 技能注入/V6 知识检索挂，根因=runtime `delegate=stub`（V1 note 铁证）**：重建 main 的 spawn env 只传 ELECTRON_RUN_AS_NODE，**不传 provider 三件套**（JUSCITE_BASE_URL/MODEL/API_KEY——runtime serve-entry.ts:63-65 env 契约在位）——vendored main 时代传了所以 V5/V6 过。修复=spawnOnce env 补 provider 传递（读 settings 解密后的 apiKey/baseUrl/model；KEY 不打印），需与原版 main 行为精确对照（Kun 版树可考古）。修复前装机版 V5/V6 为已知断点（相比 vendored main 时代净退步两点，如实告知业主）。

**过程工法卡**：①gate.ps1 新步骤两个作用域变量（$asarSrc/$shellRoot）写漏定义=链假绿（bash 管道吃退出码掩盖失败）——gate 链必须显式捕获退出码；②「打包链绿」≠「最新源码在包里」的最终判据=asar 字节级关键符号计数；③壳源接管装机版的每一轮实战都会暴露 dev 形态永不暴露的打包路径 bug——这正是壳逆向验收的价值。

---

## 2026-11-19 [项目] 壳源接管装机版四连修收口——provider 惰性传递+解密前置+Local Storage 迁移+appRoot 修正，装机视觉 8/8 终过

**第三期工作流收口员字节级取证抓出「壳源重建产物从未入包」（asar 内 safeStorage/enc:/data_owner_mismatch 全 0；§14 两条记录勘误）→ 当日四连修闭环**：
1. **gate.ps1 新增 shellbuild/shellmain 两步**（壳源发射编译+build-preload 内联+asar-src/out/main、out/preload 替换+package.json main→重建入口、移除 type:module）——首轮替换后视觉首测即崩（`discoverRuntime` 180s 超时）=壳进程模块加载即崩：**out/shared 漏镜像**（重建 main require 链缺 channels.js）——补。
2. **appRoot 打包态错位**：`resourcesPath/app` 应为 `resourcesPath/app.asar.unpacked`（runtime dist 实体在 unpacked；dev 形态永不暴露、vendored main 时代也不暴露，壳源接管首测才现形）——修。
3. **provider 传递链断点**（V5/V6 挂，`delegate=stub` 铁证）：重建 main spawn env 只传 ELECTRON_RUN_AS_NODE——补 `JUSCITE_API_KEY/BASE_URL/MODEL/ENDPOINT_FORMAT` 传递；首测再暴露 401「令牌已过期」=**构造时快照取到密文**——改**惰性回调**（spawn 时取）；再暴露 401 依旧=**spawn 仍先于 prepareSecrets 解密**（runtime.start 在 whenReady 外早启）——**prepareSecrets 前置到 runtime spawn 之前并幂等化**（:437 原调用保留）。
4. **Local Storage 迁移补项**（渲染层「首配完成」标记存 localStorage，数据根切换未随迁→重弹首配向导，视觉 fatal 截图实锤）——C5 迁移清单补 `SHELL_STATE_DIRS`（Local Storage/Session Storage/IndexedDB），v0.3 重置后完整重跑迁移实证（历史 .ldb 迁入+首配向导不弹）。

**终态铁证**：asar 内 safeStorage=17/enc:=6/data_owner_mismatch=3/isInvokeChannel=5；三产物 exe `7ae753a0…`(524,540,269 B)/zip `f0998f73…`(645,915,281 B)/asar `8ca4634f…`(170,815,789 B)（§15 哈希对齐）；基线 189 项；b9c 113 全绿；verify 全节 PASS；装机 12,593 文件；**装机视觉第三轮 8/8 全过**（V5/V6 转绿）。**R3 实战：业主 Key 明文→密文迁移完成（新根明文 sk- 计数 0）；C5 实战：v0.3 三层根+owner.json 落定、Local Storage 历史数据迁入。**

**过程代价（如实）**：三轮重打（shared 缺失→appRoot 错位→provider 时序），每轮都被下一层实战抓出——「重建 main 首次入包」的每一步都在为 vendored main 时代被掩盖的打包路径债还账。ez 中间 7z 曾因 TaskStop 半截损坏一次（删中间件重跑恢复）。KEY 全程零打印零出档。

**工法卡（单位层）**：
- 壳源工程的产物入包必须是打包链正式步骤（shellbuild/shellmain 已入 gate.ps1）。
- 「打包链绿」≠「最新源码在包里」——asar 字节级关键符号计数是载荷验收最低判据。
- 涉密字段的进程传递必须惰性化（spawn 时取）+解密前置+幂等——构造时快照在任何「先启动后解密」的架构里必然传密文。
- 渲染层状态（localStorage/IndexedDB）是「数据」不是「缓存」——数据根迁移清单必须含它，否则老用户被误判新装。

---

## 2026-11-19 [项目] 业主六件批复落账 + B0-R7 前端源码接管派工 + push 恢复（二十三笔落远端）

**业主批复（六件全裁）**：①vendor 改造两小项+竞态+首配判定加固=**裁定入库**（破 I-6 批准，随 upstream-doc-tools 源码并入做源码级改造）②ISSUES-05=先调研，没有砍了算求 → **调研结论：不砍**（opencode 上游官方 providers 文档明载 ChatGPT/Codex 账号认证为原生能力；主仓内核 codex 登录代码在位；缺口=auth-mode='chatgpt' 路由接线，修复 1~2 天排 B7 邻近）③外部仓圈定=总包分析稿已出（建议圈 anonymizer 公开 CLI+jc MCP stdio；lccc 已圈；cases/harness 不圈；manuals/persona/patrol 永不圈——ROADMAP 圈定表）④B11 继续挂⑤push=**批准，已推**（327c9d0→65ab4a7 二十三笔；出域审计 sk-/密钥样式 0 命中+upstream-doc-tools-verify gitignored 确认；GitHub 对 60MB pymupdf wheel 超推荐值警告=仅警告，LFS 优化挂 D 横切备选）⑥版本号升 **0.4.0**（并入 B0-R7 收口批落地）。

**B0-R7 前端源码接管（派工）**：upstream-doc-tools-0.3.34 源码（同源性核验报告 `.tmp-bughunt/upstream-doc-tools-verify/source-verification-report.md`：516 文件全对账 412 逐字节同+零功能漂移；改名映射表 §3）归一化并入 shell-source 可读前端源码树 + electron-vite 构建链接管 + 三项源码级改造（菜单本体消除/首配判定加固/芯片竞态根治）+ 版本号 0.4.0。完成后 vendor-blocked 全清零、「前端源码自有」达成。

---

## 2026-11-19 [项目] ISSUES-05 接线批（深水区轨道A批1）——auth-mode=chatgpt 回合路由接管 codex app-server 执行器，真账号回合实测通过

**缺口**（业主 K3 首次实测）：ChatGPT 账号登录成功（~/.codex/auth.json 在位）但对话仍走智谱 provider 报「模型不存在」（400 1211）——登录↔路由断链。

**内核取证（双二进制 grep，当轮实证）**：①opencode 1.19.5 内核带 ChatGPT OAuth 全栈（chatgpt-browser localhost:1455 PKCE / chatgpt-headless 设备码 / auth.openai.com/oauth/token / client_id app_EMoamEEZ73f0CkXaXp7hrann；凭据 {type:'oauth',refresh,access,expires,metadata.accountID}；auth.json 消费点=XDG_DATA_HOME/opencode/auth.json）但 oauth 回合路由要求 provider fetch override（「OAuth auth requires a provider fetch override」），override 本体在外挂 npm 插件 `opencode-openai-codex-auth`（二进制仅插件允许表）——离线不可用，A1「内核无 ChatGPT 后端」结论维持成立；②通道定案=codex app-server 执行器（业主 codex-cli 0.167.0-alpha.4.1 + Kun 捆绑 0.146.0 双版本方法表核对：thread/start→turn/start→item/agentMessage/delta、item/reasoning/summaryTextDelta、thread/tokenUsage/updated、turn/completed + server→client item/tool/call 全在位）；③金标准=Kun 组员跑路前作品 dist/adapters/model/codex-account-model-client.js + runtime-factory.js createModelClient（authMode==='chatgpt' 分派，:605-612）——只读参照逻辑改写非复制。

**接线（runtime 三件 + 壳两件）**：①新建 delegate/codex-delegate.ts（TurnDelegate；金标准语义移植：local→juscite 双凭据源阶梯、selectCodexModel 智谱 slug 永不上车（looksLikeCodexModel 钳制）、codexTurnFailure 具名码族、thread/start 沙盘纪律（approvalPolicy never/sandbox read-only/ephemeral/内置工具全关+dynamicTools）；架构差异各具名：工具循环留在单执行器回合内（item/tool/call 内联经 juscite-gui MCP 执行器真执行——审批门/追问门/外部 MCP 代理原样复用，零新增工具面零新增 SSE kind）、每 runtime thread 一 codex thread（内核 session-per-thread 先例）、注入链（plan/技能/记忆/附件/调研）逐字复用 opencode-delegate 包装器）；②serve-entry 装配分支（auth-mode=chatgpt → delegate=codex，provider 凭据缺席不再降级 stub；A1 zhipu 钳制对 chatgpt 分支豁免——镜像 model 保持真值暖机不破）；③chatgptRouting 诚实面翻转（available:true + executor=codex-app-server，types.ts 契约放宽；stub 强制时保 A1 not-routed 面）；④/v1/runtime/models chatgpt 分支（活体 model/list 目录，spawn codex 语义同 kernelWarm）+ thread 行面 auto（账号默认路由，FIX-15 三面一致）；⑤壳 runtime-client/index：settings.authMode/codexBinaryPath → --auth-mode/--codex-binary 传递（api_key 隐式缺省，存量 spawn argv 逐字节不变；生产可达——设置页账号模式开关不再是探针专用）。

**探针**：probes/probe-iss05-route.mjs 新入册（19 checks ALL PASS）——A 就绪面 6（delegate=codex 就绪行/chatgptRouting 翻转/活体模型面诚实两面/thread 行面三面一致/api_key 模式字段缺席）；B 假 codex app-server 二进制全链 6（api_key 账号具名拒绝/thread/start model=gpt-5.2 智谱 slug 钳制实证/通知流→事件面全 P0 族/usage FIX-11 嵌套/fail 通知→具名失败+回文可见/item/tool/call→juscite-gui 真执行→contentItems 回执上车/steer 队列→同 thread 第二 exchange）；R 真账号 5（auth.json 在位检查只查存在不读内容——KEY 纪律；登录态 loggedIn=true source=local plan=prolite；活体目录 gpt-6.2-sol/astra、gpt-6.1-terra/sol 等 10 型；**真回合一次 completed、回文非空、零智谱 400 1211 标记**——ISSUES-05 缺口翻转直接证据）。

**门禁五条全绿**：G1 runtime tsc 发射编译 exit 0 / G2 shell-source tsc --noEmit exit 0 / G3 probe-iss05-route 19 全绿 + probe-b7-k3-auth 33 全绿（零回归）/ G4 probe-host-route-table 28 全绿（本批零路由表追加，I-1 基线不变）/ G5 probe-b2-a4-threadops 66 全绿。施工中修出委托层两缺陷（exchange 完成信号与 settle 耦合致 steer 死锁；第二 exchange 复用 item id 致主键冲突——均在探针首跑抓出当场修）。

**工法卡**：①「登录成功」≠「路由可达」——账号模式的完成态必须含回合级实测，探针 R 组真回合一次是唯一可信判据；②跨执行器移植先双二进制对方法表（0.146/0.167 协议面全同），参数形状以金标准+活体实测双重校准；③探针内嵌假二进制的模板字面量转义（\n）在「源码再提取」场景会二次转义——提取式复用必须显式 unescape。

---

## 2026-11-19 [项目] 深水区轨道A批2·B4 后续——M01 案件主档 7 通道全量落位（#11-#17），M01 §3.2 清单 17 通道封账

**消账**（port-plan §9.3 B4 后续行 → ✅，cases-registry.ts 头注顺延注记改写为已实现事实）：目录导入 4 通道 + 内核 3 通道按原版 electron/docparse/importCase.ts 与 registerAgentIpc 语义落地，模块路由 20→28 条（I-1 追加，表基线 209→217）。

**目录导入 4 通道**（local）：#14 scanImportFolder（POST /import/scan，原版字节级口径：PARSEABLE_EXTS 六类白名单/20MB 上限/100 文件截断/深度 2/点项跳过/重名 _N 展开，warning 具名不抛）；#11 importFromFolder（POST /import，目录→新案 title=目录名+stage=导入，材料复制进案件文件区 evidence/——原版 move=false 同款；空目录 400 同款抛错）；#13 defaultFolder（GET /import/default-folder，runtime 语义=模块案件文件区根——壳 app.getPath 原语不属 runtime 具名）；#16 createFromFolder（POST /import/create，owner 落档+skipDirs=四子目录脚手架不回吞+空目录 import:null 不抛——与 #11 的空目录行为差异系原版两通道既有差异照搬不抹平）。路径闸 resolveImportSource（绝对/非盘符根/存在且目录）+ resolveContractSource 照原版；解析执行面（pdf/docx/xls 抽文）属 M05/M04 具名不冒充——import.files parseStatus 恒 deferred；M05 evidence 表登记不越界（§5.4.2）。

**内核 3 通道**（kernel，裁量=不接桥、数据面+路由壳落位）：#12 autoFill（POST /cases/:id/autofill）/#15 analyzeImportFolder（POST /import/analyze）/#17 recognizeContract（POST /recognize-contract，from-path 语义——文件框 dialog 属壳侧 host.file-dialog）。数据面=case_ai_requests 请求台账表（第六表）+ 状态机 pending→bridge_missing（error_code=ai_bridge_not_wired）+ result 结果列 + GET /ai-requests 通道可列出+台账可查+kind 过滤；执行面具名 501 not_implemented。**不接桥理由（安全边界非仅桥未定）**：原版执行链=脱敏会话+内核抽取+双审计，脱敏会话（createCaseRedactionSession）属 B5 M07 未施工——未脱敏材料不进任何出域通道是工作区真安全边界#2，接桥即违反；内核抽取随批6a M12 ai-continuations 评估。离线闸校验属执行面首步随批6a 接线。

**审计联动**：#11/#16 经宿主装配注入 hooks.auditAppend（同 airplane-gate 形态）落 M19 哈希链（case.importFolder/case.create，http-server.ts 装配段接线）。

**探针**：probes/probe-b4-cases-deep.mjs 新入册（40 checks ALL PASS——mount 表形 129+新 8 条逐位 [121..128]+前 99 sha 不变；7 通道逐通道断言含正/负向；spawn 真实装配态 HTTP 全链 200/501）；probe-c3-cases 39 checks 常量随表形更新（121→129）全绿零回归；probe-c3-support 20 checks 同（125→133）全绿；manifest 重生成 117→119。

**门禁五条全绿**：G1 runtime tsc 发射编译 exit 0 / G2 shell-source tsc --noEmit exit 0 / G3 probe-b4-cases-deep 40 全绿 + probe-c3-cases 39 + probe-c3-support 20 零回归 / G4 probe-host-route-table 28 全绿（217=209+8 表尾逐位钉住、前 99 sha 不变、遮蔽对 0）/ G5 probe-b2-a4-threadops 66 全绿。

**文档回写**：port-plan §9.3 B4 后续行 ✅+探针指针（合计 82→75，§9.1 聚合数待下轮 C4 对账重算行级为准）；§9.2 M01 行（路由 10→28、#1-17 ✅17 全量）；§5.3 M01 落点行（17 通道全量）；§9.4 ER-C4-a 分歧消解（标注行修正为 7）。

**工法卡**：①「通道可列出」是顺延通道的最低诚实形态——数据面台账（请求持久化+状态机+具名 501）让「未接桥」可机检可审计，冒充已接桥才是事故；②执行面顺延的裁量判据不止「桥在不在」——脱敏等前置安全原语未施工时，接桥=安全边界违规，具名顺延是唯一正解；③同族通道（#11 vs #16）的行为差异（空目录 400 vs import:null）是原版既有语义，移植照搬不抹平，探针逐通道断言钉住。

---

## 2026-11-19 [项目] 深水区轨道A批4·B5 重资产——M06 脱敏 14 通道全量落位（#62/63/66-76/78），M06 §3.2 清单 17 通道封账

**消账**（port-plan §9.3 B5 批4 行 → ✅，§9.2 M06 行 3→17 路由；redaction-anonymizer.ts 头注范围注记改写为已实现事实+具名顺延清单）：源台账→任务生命周期→文本评审面→派生导出 14 通道 + 进程治理面，模块路由 3→17 条（I-1 追加在 redaction 模块段尾 [121..134]，表基线 217→231，privacy/jc/甲批/乙批段整体顺移逐位重钉）。

**14 通道**（引擎=anonymizer scrub CLI 不变；原版 electron/redaction/processor.ts 状态机同构移植）：#62 source:pick（显式路径检查登记——dialog 属壳侧 host 能力具名；文本源四扩展白名单、同哈希幂等复用、页面域源（.pdf 等）具名 unsupported 拒收=redaction-ocr.exe 裁定不接不冒充）；#63 source:list（元数据面零内容零内部路径）；#66 startSource（策略 policy/locale/treatment 校验）；#67 document:start（documents-shelf 钩子两段式回接——clients.setCaseRefsLookup 同款 setter，内容 sha 去重幂等 + 内容变更新源+旧源 stale 原版语义）；#68 cancel（AbortSignal→runPythonCli 扩展 abort→子进程 kill→cancelled 收敛+cancelledAt+源状态回算，终态 409）；#69 finalize（脱敏产物域装配：enabled 候选按 treatment 烧录——blockmask 定宽掩模/替换标签、disabled 保留假名 token 可经 M07 rehydrate 回填；派生落盘 sha256+residual 句柄级说明——critic 残留在 report 内含原文引文，红线只存句柄不读内容）；#70 confirm（派生盘面 sha256 复核→final，任务 ready 源 ready，临时件清理）；#76 returnToReview（preview 派生弃置+页目录清理）；#71 review:get（页数+候选草案+residual 说明）；#72 review:page（40 行定长分页文本介质，draft/final 双面）；#73 thumbnail（runtime 无 nativeImage→文本介质缩略首 160 字符+具名 note）；#74 review:save（原版全量替换语义照搬：未提交的既有 enabled 候选→disabled+delete_false_positive 记账；替换标签 ≤80 无换行）；#75 review:decision（occurrence 全功能；ruleScope source/context/global 写 privacy_rule 属 M07 privacy.db 域双写红线→具名 501 not_implemented 随批4b）；#78 derivative:export（绝对路径+自动补 .txt+逐字节 sha256 复核+篡改删除+审计）。

**进程治理面**（原版 main.js:191722-191724 完整性 + cancel/timeout 同构，裁定 C-4 二进制本体不接 → 治理对象=anonymizer CLI 子进程）：引擎入口存在性预检（缺→engine_unavailable 具名拒绝启动任务）；来源快照 sha256 逐任务复核（不一致→source_changed 具名 failed）；超时 Config.timeoutMs 可注入短值（超时→failed 具名 'timed out after Nms'）——**修出一处装配缺陷**：validateModuleConfig 会把 schema default（120000）回填进 config，宿主装配层显式注入的 deps.timeoutMs 被覆盖→装配层依赖优先于 schema default（生产装配不传该依赖→default 生效，零行为变化）；取消 AbortSignal kill→收敛 cancelled（runPythonCli 扩展 signal 参数，未传=既有语义零变化）；临时件清理（原版 cleanTemporaryArtifacts 同构）+ 派生导出逐字节复核（不一致→删导出件+具名）。pipeline_stage 事件承载进度（既有 kind 零新增）：装配层 emitPipelineStage→真 bus（stage/label/details={jobId,status,current,total,message}），任务可携 threadId。

**评审介质裁定**：anonymizer 产物=假名 token 文本（mapping.py _TOKEN_LIKE 公开词表口径），复核候选=产物 distinct token 出现面（检测在 anonymizer 进程内，本仓零算法复刻）；「页」=40 行定长分页评审介质。红线逐条落地：原文不落 DB（文件源原件落模块受控 sources/ 目录本地受控同原版 userData 同构，DB 只存元数据+sha256）；map/report 只存句柄零读取（report.py critic 残留段含原文引文实证）；sanitized text=唯一可出域物。

**探针**：probes/probe-m06-redaction.mjs 新入册（74 checks ALL PASS）——mount 表形 121+17 条逐位 [104..120]+前 99 sha 不变；全链（pick 具名拒收/幂等→startSource→needs_review→review/page/thumbnail→save/decision→finalize 烧录断言（PHONE_1→█、DATE_1→[日期]、disabled EMAIL_1 保留）→confirm ready→export sha 复核）；取消中途收敛（慢引擎桩+AbortSignal kill）；pipeline_stage 进程内记录器+SSE 真面双断言；完整性三面具名拒绝（快照篡改 source_changed/派生篡改导出 409/引擎缺失 engine_unavailable）；短超时注入（900ms 慢桩）；fail-closed（无 packageRoot 任务面 503+零半截台账）；document 去重/stale；spawn HTTP 全链（JUSCITE_PYTHON_LAUNCHER+JUSCITE_ANONYMIZER_ROOT 桩锚注入 serve-entry 既有 env 聚合面，外部仓零接触——业主裁定断开态桩+具名，真仓实测段沿用 C3 探针 env 开关默认关）。probe-c3-redaction 常量更新（mount 104→118）7 checks 零回归；probe-b4-cases-deep 40/probe-c3-cases 39/probe-c3-support 20 零回归；manifest 重生成 119→120。

**门禁五条全绿**：G1 runtime tsc 发射编译 exit 0 / G2 shell-source tsc --noEmit exit 0 / G3 probe-m06-redaction 74 全绿 + probe-c3-redaction 7 + 触面三探针零回归 / G4 probe-host-route-table 28 全绿（231=217+14 表尾逐位钉住、前 99 sha 不变、遮蔽对 0）/ G5 probe-b2-a4-threadops 66 全绿。

**批4b（M07）衔接注记**：①review:decision 的 ruleScope=source/context/global 当前具名 501（redaction-anonymizer.ts 具名错误消息含「随批4b M07 接线」）——批4b 落 privacy_rule CRUD 后回接该面（redaction 模块经宿主装配回调注入规则写入钩子，模块不 import 模块）；②privacy_rule/value_cipher 的 host.keychain 密钥域=批4b；③批4b 落地后 §9.3 B5（M07 规则/密文投递）12 项行回写；④路由表下一个追加段从 [231] 起（B5_M06_APPEND_TAIL 已钉 [121..134]，勿动）。

**工法卡**：①「schema default 回填 vs 装配层显式注入」的覆盖关系是隐形坑——validateModuleConfig 把 default 填进 config 后，apply 里 `config.x ?? deps.x` 会让装配层注入永远失效，可注入测试值必须走 deps 优先序（生产零变化）；②桩引擎的 packageRoot 锚（src/legal_anonymizer/__init__.py 在位）让 configured 门禁与 CLI 执行体分离——入口存在性预检真跑、执行体桩承载，断开态可测面最大化且不冒充；③复核候选从脱敏产物 token 面提取（公开词表镜像）而非复刻检测算法——评审面真实性靠「candidate 一定能在产物里找到」锚定，原文零过本仓。

---

## 2026-11-19 [项目] 深水区轨道A批4b·B5——M07 隐私规则/密文投递 12 通道全量落位（#79-84/#87-92），M07 §3.2 清单 14 通道封账

**消账**（port-plan §9.3 B5 批4b 行 → ✅，§9.2 M07 行 4→16 路由；privacy-vault.ts 头注范围注记改写为已实现事实+具名适配清单；未搬余量 61→49=业务 28+工具 21，行级与行和首次对齐——前轮合计行留 75 未随 M06 批改至 61 的陈账一并修正）：规则 CRUD/导出加密包/pending 密文投递 12 通道，模块路由 4→16 条（I-1 追加在 privacy 模块段尾 [139..150]，表基线 231→243，jc/甲批/乙批段整体顺移逐位重钉）。

**密文域（任务书红线逐条落地）**：数据密钥（KEY_NAME='redaction.dataKey.v1'，原版 RedactionCrypto 同名同 framing：LVRD1|iv12|tag16|ct AES-256-GCM + HMAC-SHA256 digest）**只经 host.keychain 既有 capability 注册面**取得——宿主装配 setKeychain 两段式注入（settings-book 同款；生产实现=park 一次 host.keychain 宿主调用经既有 park/裁决面往返，零新协议零新增 SSE kind）；keychain 缺省不可达 → rule create/export、pending create/resume 503 capability_unavailable fail-closed **不留明文退路**；「读 DB 无明文」落在探针（db/-wal/-shm 拼接字节级扫描规则值与 prompt 零残留 + 密文包络 base64 稳定前缀 TFZSRD 在库双证据 = 落的是密文不是明文）；规则值只以 valuePreview 掩面（首字符+•*min(6,len-2)+尾字符）出面、审计 payload 只带 valueHash 不带明文（探针同扫）。原版 §5.3 M07 数据落点口径（privacy_rule/privacy_context/pending_ai_request/audit_log）以模块自有 DB（<dataDir>/modules/juscite.privacy.vault.db，唯一写者）落地，schema 与唯一索引照原版移植。

**12 通道**（原版 electron/redaction 域语义逐条对账移植）：#87 rule:list（值掩面+反类冲突 flag EXISTS 子查询同构+密文坏行「映射不可用」投影）；#88 rule:create（15 类 entity_type 白名单/值长 2-200/高风险七类禁入白名单/同哈希 409 去重/treatment 枚举/note≤200；valueHash=HMAC+valueCipher=AES 落库；bumpRuleVersion）；#89 toggle（enabled 布尔+version+1+rule_version bump）；#90 delete（审计只带 valueHash）；#91 export（.lvrules 加密包：scrypt+AES-256-GCM、LVRULE1|salt16|iv12|tag16|ct 原版逐字节兼容、mode 0600、ids 子集 updated_at 升序、无法解密具名 409；dialog 属壳侧 host.file-dialog→绝对路径 outputPath M06 export 同款）；#92 import（5MB 上限/version=1 校验/逐条校验 skip/OR IGNORE 去重计入 skipped——修出一处计数缺陷：首版 ignored 行未并入 skipped，与原版 else skipped++ 不符已修/affected contexts rule_version bump）；#79 preflight（M06 源状态投影+ready 派生完整性 sha256 逐字节复核+privacy_context 幂等联动 case/document/standalone 三型+grant TTL 15min；>30/空表 400、未知源 failed+blockedReason 具名不静默）；#80 preflight:unlock（PDF 密码域属 redaction-ocr.exe 裁定不接→password 参数具名 501；文本引擎形态=granted 项逐项复核——重新校验状态与派生完整性）；#81 pending:create（prompt ≤1e5+scope chat|document+grant 一次性消费+ready 拒投 409+prompt_cipher AES 落库+审计 redaction.ai.defer）；#82 list（30 天清账+坏行跳过+scope 过滤+keychain 具名投影）；#83 resume（uuid 形状校验+未就绪 409/policy_version 409+解密只在响应内存+sessionId/modelId/attachments 透传）；#84 discard（幂等 ok+格式 400+审计）。

**跨模块面（模块不 import 模块 §5.4.2）**：setRedactionLookup 两段式回接（http-server 装配段：redaction 先挂→privacy 后挂回接源状态/派生只读投影，clients.setCaseRefsLookup 同款）；ready 失守→项状态投影 'stale' **不代写** redaction_source（M06 域唯一写者）；bumpRuleVersion 只 bump privacy_context（原版联动 stale redaction_source 属 M06 域不跨写）；审计统一 auditMounted.store.append 落 M19 哈希链（八类 kind：privacy.rule.create/toggle/delete/export/import + redaction.ai.defer/resume/discard）。

**具名不冒充清单**：①#80 PDF 密码域 501（二进制本体裁定不接）；②preflight 入参=M06 源 ids（原版附件 ref→evidence/document 解析属壳工作区域）；③grant 归属校验：原版绑 event.sender.id（IPC 面特有）→HTTP 面以随机 grant 令牌为凭（单租户）；④rule entity_type 沿原版 15 类 OCR 时代契约，anonymizer token 词表映射未接线（后续批）；⑤redaction review:decision 规则作用域（scope=source/context/global 写 privacy_rule）**跨模块回接未排批**（501 维持——本批范围=§9.3 行 12 项，接线会破 probe-m06-redaction 零回归；批4a 头注「随批4b 接线」的预期已按实况改写）；⑥keychain 生产装配未接线（settings-book M16 同形态：http-server 缺省不注入→面 503，B0-R3 壳链可达时的注入属宿主装配后续批）。

**探针**：probes/probe-b4b-privacy-vault.mjs 新入册（66 checks ALL PASS，manifest 120→121）——mount 表形 137（进程内=core99+C2+audit3+redaction17+privacy16）+16 条逐位+前 99 sha 不变+模块能力簿记 3；keychain fail-closed（create/export/pending 503 具名+pending list 具名空表+grant 未消费可复用+store 零行）；rule CRUD 正负向全链（重复 409/反类冲突 flag/高风险 400/负向五连/context 规则联动）；preflight-pending 状态机全链（processing→needs_review→finalize+confirm→ready→resume 解密内存断言+grant 一次性+ready 拒投 409+discard 幂等）；导出导入跨实例往返（独立 DB+独立数据密钥再加密+掩面投影一致+高风险 skip+OR IGNORE 去重+错密码/坏 magic/坏版本/相对路径具名 400）；**DB 字节级无明文断言**（db/-wal/-shm 拼接+审计 payload 同扫）；spawn HTTP 全链（rule create 503 fail-closed over wire/preflight 200/pending list 具名/rules list 200）。probe-c3-privacy 常量随表形更新（mount 108→134、dispose 104→118、no-db 断言改 DB 字节级不含回填文本——该探针基线原生红 2/23（批4a 表形顺移陈账，非本批引入）随批修复）23 checks 全绿零回归；probe-c3-redaction 7/probe-m06-redaction 74 零回归（终源复跑）；manifest 重生成 120→121。

**门禁五条全绿**：G1 runtime tsc 发射编译 exit 0 / G2 shell-source tsc --noEmit exit 0 / G3 probe-b4b-privacy-vault 66 全绿 + probe-c3-privacy 23 + probe-c3-redaction 7 + probe-m06-redaction 74 零回归 / G4 probe-host-route-table 28 全绿（243=231+12 表尾逐位钉住、前 99 sha 不变、遮蔽对 0）/ G5 probe-b2-a4-threadops 66 全绿。

**文档回写**：port-plan §9.3 B5 批4b 行 ✅+探针指针（合计 61→49=业务 28+工具 21）；§9.2 M07 行（路由 4→16、#79-92 ✅12 全量+具名适配+密文红线落点）；§9.2 M06 行与 §9.3 B5 批4 行的「随批4b 接线」顺延指针按实况改写；§9.1 聚合数注记（61→49，行级为准）。

**工法卡**：①密文写面的最低诚实形态=keychain 不可达即 503 且**台账零行**（不留明文退路≠报错后留下半截明文），探针要断言 store 零行而非只断言 503；②「读 DB 无明文」必须扫 db/-wal/-shm 三文件拼接（WAL 模式下明文可能只在 -wal 页），且要有**密文在库的正向证据**（包络前缀在库）防止「空库假绿」；③跨模块批次的探针常量（mount 计数）是前轮批次的隐性债——基线先跑一遍如实记录红绿，本批触面探针随批修复并注明「原生红非本批引入」，比静默改绿更可审计；④INSERT OR IGNORE 的 else 分支计数是原版 skipped 口径的一部分——去重未插行不算 imported 也不许静默消失，否则导入对账（imported+skipped=包内条数）破。

---

## 2026-11-19 [项目] 深水区轨道A批5·B6——M14 三方插件族 13 通道全量落位（#134-146），M14 §3.2 清单 14 通道封账

**消账**（port-plan §9.3 B6（M14 三方插件族）行 → ✅，§9.2 M14 行 2→2+13 路由；mcp-jc.ts 头注范围注记改写为已实现事实+消账指针；未搬余量 49→36=业务 15+工具 21；§9.4 ER-C4-k 分歧消解——#147 全量清单语义随批落 GET /center）：新建 `runtime/src/modules/mcp-center.ts`（模块 id=juscite.mcp.center，目标落点「mcp-center 模块（注册表+插件+自定义服务器）」），13 条路由 I-1 追加在 mcp.center 模块段尾 [243..255]，路由表基线 243→256（probe-host-route-table B5_M14_APPEND_TAIL 逐位钉住，前 99 sha 不变）。

**红线逐条落地**（业主开工令红线注记）：①远程插件槽位只做**登记/配置/启停面**——qcc/pkulaw/yuandian 三方目录常量 EXACT 移植（原版 electron/mcp/plugins.ts：中文标签/defaultOn 矩阵/urlTemplate 全保留），但模块零 fetch/零 spawn/零内核工具名注册，buildServers 只做 {server} 槽位展开与 {env:...} 占位符投影（不连通），健康面只读投影宿主注入的 mcpProvider 快照（缺省 {ready:false} 具名空表=原版 getHealth 缺省语义 EXACT），探针断网可测；②keychain 凭据走 **host.keychain 既有 capability 注册面**（settings-book/privacy-vault 同款 setKeychain 两段式注入，get/set/delete 三操作最小面），缺省不可达=plugin install/custom add/import-legacy 503 fail-closed 且台账零行不留明文退路，凭据读面只投影 configured/masked 布尔值零出面，「读 DB 无明文」由探针字节级负向断言钉住（db/-wal/-shm 拼接扫五合成密钥值零残留+keychain stub 正控在位）；③EXACT 名守卫照旧——server key（qcc-company…）/regName（pkulaw-law-search…）/凭据键（mcp.plugin.*、mcp.custom.*）/env 名（JUSCITE_MCP_*、JUSCITE_MCP_CUSTOM_*）全以目录常量为单一事实源，validateSelection 只收白名单 key+缺省矩阵回填。

**13 通道**（原版 electron/mcp/ipc.ts 逐通道对账移植）：#139 center:list→GET /center（firstParty 6+remoteSlots 4+plugins 视图+customs 视图，**并 #147 mcp:list 全量清单语义**=ER-C4-k 消解）；#140 health→GET /health；#141 case-search-readiness→GET /readiness（原版 getCaseSearchMcpReadiness 状态机全量移植：not_installed/disabled/missing_key/case_service_disabled/health_unavailable/needs_auth（401|403|鉴权|密钥 regex 原版 EXACT）/connection_failed/connecting/ready 九态+引导文案原文保留）；#142 plugins:install→POST /plugins（required secret→keychain+UPSERT ON CONFLICT 原版语义）；#143 uninstall→POST /plugins/:id/uninstall（凭据逐字段清除）；#144 configure→POST /plugins/:id/configure（无变化不落库不落账）；#145 toggle→POST /plugins/:id/toggle；#146 import-legacy→POST /plugins/import-legacy（LEGACY_SECRET_KEYS={pkulaw:'pkulaw.token'} EXACT，键复制原值不删）；#134 custom:list→GET /custom；#135 add→POST /custom；#136 update→PATCH /custom/:id（secret 无值复用既有 spec id、删除 secret spec 同步清 keychain）；#137 remove→DELETE /custom/:id；#138 toggle→POST /custom/:id/toggle。parseCommandLine EXACT 移植（原版 electron/mcp/command.ts：引号/转义分词、未闭合引号具名 400「启动命令存在未闭合的引号」）。

**具名不冒充清单**：①**工具域 10 项不在本批**（业主未圈）：法规/研究域 8 工具名 + yuandian/qcc 插件面 2——执行面（检索/沿革/研究记录）无落点，内核侧 EXACT 工具名接线（mcp/provider.ts registerExternalToolNames 重建联动）不随批，§9.3 B6（工具域）行维持未搬，留终验报告具名；②opencode.json 配置生成面（buildMcpConfigSection/collectMcpInstalls 消费端）属 delegate 配置生成面，不随批（M16 同款具名顺延）；③readiness 具名适配一档：runtime keychain 不可达 → issue='keychain_unavailable'（凭据存在性不可见即不谎报「缺少凭据」）；④原版错误映射具名化：未知插件/未知自接→404、状态冲突（尚未安装/已安装/无可导入/未检测到）→409、格式类→400；⑤具名修正一档：custom id 同毫秒碰撞（原版 `mcp-custom-${Date.now().toString(36)}` 主键缺陷）补 4 位随机基36 后缀（形状前缀不变）；⑥keychain 生产装配未接线（http-server 缺省不注入→503，B0-R3 壳链可达时的注入属宿主装配后续批，settings/privacy 同形态）。

**跨模块面（模块不 import 模块 §5.4.2）**：审计统一 auditMounted.store.append 落 M19 哈希链（九类 kind EXACT 沿原版 action 名：mcp.plugin.install/uninstall/configure/toggle/import-legacy + mcp.custom.add/update/remove/toggle；payload 只带 servers 选择/名称等非密摘要）；健康投影经 setHealth 两段式注入（http-server 绑 ctx.mcpProvider.snapshot() 只读映射 connected/failed 状态）。mcp_registry 表 schema EXACT 原版 main.js:154817（模块自有 DB <dataDir>/modules/juscite.mcp.center.db 唯一写者）。

**探针**：probes/probe-c3-mcp-center.mjs 新入册（78 checks ALL PASS，manifest 121→122）——mount 表形 117（core99+C2+audit3+mcp.center13）+13 条逐位 [104..116]+前 99 sha 不变+能力簿记 1（host.keychain/registry-only 具名在 title）；catalog 全量清单矩阵（firstParty 6 id EXACT/remoteSlots 4 键/qcc10·pkulaw9·yuandian1+defaultOn 2·4·1 EXACT/零 urlTemplate 零凭据值出面）；fail-closed 503×3+store 零行；plugins/custom/legacy 三族正负向全链（EXACT 白名单过滤、secret 无值复用 id、删除 spec 清 keychain、未闭合引号、kv 16 组上限、legacy 键复制原值不删、重复导入 409）；readiness 八态机逐态（含 qcc 安装不改变 readiness 的 CASE_SEARCH_SERVER_KEYS EXACT 断言）；DB 字节级零明文+keychain 正控+审计 payload 零密钥；spawn HTTP 全链（HEAD serve-entry：center 200 全量清单+readiness 具名+install 503 over wire）。probe-host-route-table 28 checks（256=243+13 逐位钉住、前 99 sha 不变、遮蔽对 0）；probe-c3-jc 7 checks 零回归（mcp.jc 两面不回归）；probe-b2-a4-threadops 66 checks 零回归。

**门禁五条全绿**：G1 runtime tsc 发射编译 exit 0 / G2 shell-source tsc --noEmit exit 0 / G3 probe-c3-mcp-center 78 全绿 + probe-c3-jc 7 + probe-b2-a4 66 零回归 / G4 probe-host-route-table 28 全绿（256=243+13 表尾逐位钉住、前 99 sha 不变、遮蔽对 0）/ G5 probe-b2-a4-threadops 66 全绿。

**文档回写**：port-plan §9.3 B6（M14 三方插件族）行 ✅+探针指针（合计 49→36=业务 15+工具 21）；§9.2 M14 行（2→2+13 路由、#134-146 ✅13 全量+红线落点+具名不冒充清单）；§9.3 B6（工具域）行补注「批5 已落登记面，执行面与内核接线仍未搬」；§9.4 ER-C4-k → 分歧消解。

**工法卡**：①「原版 IPC throw→HTTP 具名」的映射要在头注一次性定死（404/409/400/503 四族），探针逐通道断言 message EXACT 原文，防止后人各写各的文案；②健康面诚实投影的关键是「provider 不在」与「provider 在但零配置 server」分开报（{ready:false} vs {ready:true,servers:{}}），后者不是谎报——provider 实体存在只是没配 server；③原版 Date.now 主键类 id 在进程内快速连续写时会撞——对账移植时把这类「进程内低概率、探针必现」的缺陷当必修项（比原版多一次随机后缀），探针连续两次 add 就能把原版撞出 SQLITE_CONSTRAINT。


---

## 2026-11-19 [项目] 深水区轨道A批6——M08 残余 4 + M10 残余 4 全量落位（#94/95/97/98 + #108/110/111/112）+ M12 ai-continuations 桥接评估已决

**消账**（port-plan §9.3「M08 残余」「M10 残余」两行 → ✅【批6】+ 合计 36→28=业务 7+工具 21；§9.1 注记链 49→36→28 随批接账；§9.4 ER-C4-b/ER-C4-d → 分歧消解（FTS5 具名分歧保留不修正本）；§9.2 M08 行 3→8 路由、M10 行 3→6 路由、M12 行评估已决；未搬余量 36→28）：law-library 5 条 + tasks-board 3 条路由 I-1 追加在各模块段尾（[107..111]/[115..117]，#108 caseList 走既有 GET tasks?caseId= 零新行），路由表基线 256→264。

**M08 四通道**（原版 legalData.js 逐条对账移植；lccc 镜像只读例外口径——检索/facets 面在锚点快照+限量流式既有形态上补齐）：①#94 GET /facets——documents CSV 全量流式单遍聚合（ZDJGMC top20/GBRQ 年份/FLFGDZWJFLDM·SXX 原码直方图），**列义只取表头自明字段**（ZDJGMC/GBRQ），GB/T 数据元语义不猜测、lccc 无逐件效力状态列 → 原版 statuses 分面具名缺省不冒充；聚合缓存落模块 DB（facets_cache 键=镜像指纹 docsBytes:shaEntries，可重建派生面，镜像仍是唯一事实源）；②#95 GET /search——流式确定性子串检索（BT/FWZH/ZDJGMC/WJBS 四字段加权 score=4/3/2/1 + matched 全量计数 + top-limit 有界保留，排序 score→GBRQ 降序→WJBS 升序全确定；scope=articles 增 contents CSV 条文命中：行序限量采集≤100 后排序+snippet 窗口，文档元数据经既有 documents/:id 组合不做第二次全库 join）；③④#97/#98 update 三面——legalData.js 全量移植：verifyLegalManifest EXACT（Ed25519 SPKI 验签+schemaVersion=1 字段校验+delta 字段校验，公钥缺省=原版 LICENSE_PUBLIC_KEY 同值、Config.manifestVerifyKeyHex 可注入测试键）+ compareDataVersions + 204=current + 磁盘空间闸（statfsSync+512MB 余量 EXACT）+ downloadPackageWithResume EXACT（meta 记账+Range 续传+403/410/429/5xx 具名 retryable+hashMeter 安全上限+字节/SHA256 双校验）+ gunzip 管线+integrity_check/schema_version/data_version/documentCount 三重库校验+.bak 回滚原子换库+错误路径临时件清理（retryable 保留断点 EXACT）。**任务书红线逐条落地**：opsBase 缺省=update 三面 503 fail-closed（远端更新链属可选增强，lccc 唯一镜像不依赖它）；出站过 M21 离线闸（law 先挂→airplane 后挂 setIsOffline 两段式回接，settings-book 同款）；换库落点=模块自有 bundle 目录（<dbDir>/bundle/legal.db），镜像本体永 lccc 只读零写入；探针桩测=本地 stub http 远端+测试键签名清单，零真实连网零真实安装。**具名不搬**：delta 增量分支（channel-block-delta-v1）不搬——lccc 形态无 4GB 级库面，全量包路径已承载 install 语义（清单 delta 字段仍参与 EXACT 校验，有 delta 清单按全量包安装）；原版 check 的 IPC 状态机语义保留（fetch 类错误收敛 phase=error 而非 throw），未配置/离线=具名 throw（503/403）可机检。

**M10 四通道**（原版 ipc.js tasks:* 逐条对账移植）：#108 GET tasks?caseId=（case_id+source 列幂等迁移；listByCase 排序照原版 done ASC→due 空值殿后→due ASC→rowid——**修出一处本批首版缺陷**：status TEXT 直接 ASC 会把 done 排前，改 (status='done') ASC 数值化对齐原版 0/1 口径；缺案返空数组不校验存在性照原版；cases detail 聚合面联动=宿主装配 tasksByCase 回调注入 + pendingModules 具名注记随批改写只剩 schedule 维度）；#110 PATCH :id（title 必填「待办标题不能为空」/due「截止日期格式应为 YYYY-MM-DD」双 EXACT 原文/caseId ''→null 清关联；不限状态——done 任务仍可改标题期限，完成推进只走 complete）；#111 POST :id/due；#112 DELETE :id（返回删前快照）；关联案件校验=装配注入 caseExists（缺案 400「关联案件不存在」原文、回调缺位 503 fail-closed 不静默放行）；AGENTS.md 同步=syncCaseWorkspaceTodos/buildTodoSection EXACT 移植（workspace.js:101-155：缺文件建 # <案件标题> 骨架、「## 待办」节替换语义、checkbox [x]/[ ]+（截止：YYYY-MM-DD）标注、空清单「- （暂无待办）」；案件目录/标题经装配 caseWorkspace 回调（cases 模块文件区 <caseRoot>/<caseId>），tasks 只写自己的待办节不越界；fail-silent 收敛照原版 console.warn）；审计=task.add/update/due/remove/toggle 五类 kind 照原版 action 名落 M19 哈希链（含既有 complete 面补齐 task.toggle——响应形状零变化）；**具名不搬**：publishTasksChanged 的 BrowserWindow 广播——runtime 无窗域、零新增 SSE kind 铁律、todos_* kind 属 thread 域不冒充 → UI 面经 HTTP 轮询语义（头注具名）。

**M12 ai-continuations 桥接评估（业主圈定范围三，评估已决：不桥接，具名顺延）**：评估对象=原版内核 AiContinuationStore（pristine main.js:158xxx/ipc.js:162540 的 <userData>/ai-continuations 磁盘快照库，agent:chat/agent:chat:recover 的会话形 AI 轮次恢复）与批2 内核 3 通道（autoFill/analyzeImportFolder/recognizeContract）的桥接。结论三条：①原版 3 通道执行链=一次性内核抽取 client.chat(null,…)+createCaseRedactionSession 脱敏+双审计（ipc.js cases:autoFill 全链实证），全程不经过 AiContinuationStore——原版本就无此桥，「桥接」是新架构无正本可对账；②本仓 M4/M11 已裁定会话语义唯一落点=内核 threads/turns/items（chats.bridge 拒绝面+零 chat_message 新表机检），runtime 侧再落 ai-continuations 磁盘库=会话态第二事实源，R3 双写红线具名拒绝；③3 通道执行面真前置=脱敏会话跨模块回接（M06 句柄制形态↔createCaseRedactionSession 未排批）+sessionless 一次性内核抽取面（OpencodeClient 面向 turn 管线，属 B6 内核接线域）+离线闸+M19/隐私双审计+applyCaseAutoFill 回写=五项跨模块链，非低风险。处置：执行面维持 501 fail-closed（'running'/'done'/'error' 状态机延伸与 result 列保持已落位未启用），cases-registry.ts 头注具名评估全文+3 通道 501 消息文案与 ai-requests bridgePending 元数据随批改写（probe-b4-cases-deep 40 checks 断言的 message 含 M12/bridge_missing 子串与台账形状零回归），批次未排随业主圈定。

**探针**：probes/probe-m08-search-facets.mjs 新入册（33 checks ALL PASS，manifest 122→124）——合成迷你镜像（真实 GB/T 表头形状 42 列 8 文档+3 条文行）facets 全量聚合/指纹缓存二命中/statuses 具名缺省注记；search 正负向（title/文号命中、排序确定性、limit 限量、matchedIn 具名、空 q/坏 scope/全标点 400 三连、articles 命中+snippet、形态 note 在面）；update 链 stub 远端全链（状态面初值/未配置 503/离线 403/验签 available/install current/bundle 落位+探针直读 data_version/幂等/篡改签名具名 error/大小不符具名 fail/临时件零残留）；spawn HEAD serve-entry facets+update-check 503 over wire。probes/probe-m10-tasks-residual.mjs 新入册（32 checks ALL PASS）——mount 138 表形+tasks 段 6 条逐位+前 99 sha 基线；caseList 缺案 400 原文/排序（done 尾段+due asc）/维度隔离/缺案空数组；update/setDue/remove 正负向（含 ''→null 清关联独立断言）；AGENTS.md 节替换+换案双向同步+空清单形状；cases detail tasks 域注入+pendingModules 注记改写；审计五类 kind；spawn 全模块装配全链 over wire（建案→建 task→caseList→setDue→detail 聚合→AGENTS.md 在位）。触面随批修正：probe-c3-tasks mount 104→107（dispose 还原 101 单模块装配口径保持）；probe-host-route-table 264=256+8 表尾逐位重钉（C3_APPEND_TAIL 拆四段+B6_LAW/B6_TASKS 新段，前 99 sha 不变、遮蔽对 0）；probe-c3-law-library 19 / probe-c3-cases 39 / probe-b4-cases-deep 40 / probe-b2-a4 66 零回归；manifest 重生成 122→124。

**门禁五条全绿**：G1 runtime tsc 发射编译 exit 0 / G2 shell-source tsc --noEmit exit 0 / G3 probe-m08-search-facets 33 全绿 + probe-m10-tasks-residual 32 全绿 + 触面零回归（probe-c3-tasks 22 + probe-c3-law-library 19 + probe-c3-cases 39 + probe-b4-cases-deep 40）/ G4 probe-host-route-table 28 全绿（264=256+8 表尾逐位钉住、前 99 sha 不变、遮蔽对 0）/ G5 probe-b2-a4-threadops 66 全绿。

**文档回写**：port-plan §9.3 M08 残余/M10 残余两行 → ✅批6 行+探针指针（合计 36→28=业务 7+工具 21）；§9.2 M08 行（3→8 路由+具名分歧清单）、M10 行（3→6 路由+AGENTS.md/审计/广播具名不搬）、M12 行（评估已决全文）、M01 行 501 顺延指针改写；§9.4 ER-C4-b/ER-C4-d → 消解（ER-C4-d 注明 FTS5 具名分歧保留、条文沿革与 9 个 EXACT 工具名仍随 B6）；§9.1 注记链 49→36→28；improvement-log 本条（记账不断）。

**工法卡**：①检索面收窄的消解姿势=「补齐面 + 具名分歧保留」双写（ER-C4-d 处置行 + 模块头注 + 响应 note 字段三处具名 FTS5 不搬），不冒充 bm25 语义；②原版 ORDER BY 里的布尔列是数值口径（done ASC=0 前 1 后）——对账移植时 TEXT 状态列直接 ASC 会假序，(status='done') ASC 才是同构；③探针断言原版 throw 原文时，进程内 call 助手要显式带 message/status（Error 原型属性不可枚举，展开只拷自有键——首轮探针 3 条假红全源于此，非模块缺陷）；④本地 stub 远端测更新链时，size-mismatch 用例必须给 dataVersion 升版——已装版本后同版清单会被 current 短路到不了下载面；⑤批量 PATCH 不带 caseId 字段=清关联（原版全量替换语义）——探针序列要先带 caseId 保联，再单测清关联，否则后续 AGENTS.md/detail 断言连锁假红。

---

## 2026-11-19 [项目] 深水区轨道A批6·末站——M21 离线闸出站穷举收口（O1-O8 全清单逐点过闸）+ ISSUES-05 收尾复跑全绿

**消账**（port-plan §5.3 M21 落点行 + §9.2 M21 行「出站点全量过闸接线 = 具名落 B7 收口」→ ✅批6 出站穷举收口；桌面能力 #210 注记「出站逐点接线 = B7」→ 已落地；airplane-gate.ts 头注出站过闸边界节改写为已实现事实 + O1-O8 全清单正本）：出站过闸原语 `store.assertOutboundAllowed(domain)` 升级为全 runtime 出站调用点的穷举放行门——闸关=全出站具名拒绝（policy_blocked，message 具名到 domain），闸开=逐点放行记录（建连结算/调用回执）。零新增路由（路由表基线 264 不变）、零新增 SSE kind、零契约变更。

**出站点穷举（2026-11-19 代码实测，正本=airplane-gate.ts 头注 O1-O8）**：O1 law-library 远端更新链（law-library.ts 清单 fetch+包下载）= 批6 M08 残余批已接线（setIsOffline 两段式）；O2 settings 远端模型探测 = C3 乙批已接线；O3 support 工单/上传出口（Config.outboundUrl）= C3 甲批已接线（isOffline→policy_blocked+未配置具名拒绝）；**O4 mcp/provider 远程连接原语 = 本批接线**——四个出站触点（connectOne/reconnect 建连候选、refreshCatalog 已连重列、callTool 远程调用）出站前过宿主装配注入闭链（http-server.ts 装配段 airplane 后挂 `effectiveCtx.mcpProvider?.setAssertOutbound?.` 两段式回接，law/settings 同款），离线拒绝经既有 named-error 通道收敛（connectOne→diagnostics.lastError、callTool→provider_unavailable 503、refreshCatalog→lastError）不静默降级；**批5 mcp-center 三方插件远程槽位（qcc/pkulaw/yuandian urlTemplate + custom remote）纳入穷举**——槽位登记/配置/启停面零 fetch 零 spawn（批5 红线），go-live 唯一连接点=O4 同一原语，槽位侧无独立出站点需接线；**O5 knowledge 外部法源检索 = 本批接线**——flk.npc.gov.cn（legal-external-search.ts fetchJson/fetchArrayBuffer）唯一调用面=juscite-gui MCP 执行器 knowledge_legal_external_sources 工具（tools/mcp-server.ts 独立 stdio 进程），执行器经既有 RUNTIME_URL loopback 读 runtime 真状态面，enabled=true → ToolResultIsError 具名 policy_blocked（fetch 不发生）；闸真源不可达（RUNTIME_URL 未设/状态面读失败）→ 维持既有 fail-soft 放行——离线态不可设立（开关就在 runtime 里，runtime 消亡即会话消亡），头注具名设计决策不冒充 fail-closed；O6 应用级更新=壳侧 host.updater 壳自持（#191-195，非 runtime 面）；O7 遥测/analytics=runtime/src 全量 grep 实测零出站点（具名「不存在」）；O8 weixin iLink=transport 缺省未注入 503 fail-closed（真连经宿主装配注入 transport，注入形态闸联动属注入方责任）。**非出站归类**（loopback 127.0.0.1 本机自进程，不出网不过闸）：delegate/opencode-runtime.ts+opencode-client.ts（本机 sidecar 健康/providers 读）、tools/mcp-server.ts+runtime-face.ts→RUNTIME_URL（本机 runtime HTTP 面，O5 闸状态读取同走此 loopback）、python 子进程 spawn（mcp-jc/redaction/privacy 本机进程零网络）。**具名边界**：内核 provider 出站（opencode/codex 二进制对 LLM provider 的自有 HTTP）非 runtime 代码调用面——runtime 仅下发配置（M4 红线会话经内核），无逐点拦截点，不冒充已接线。

**探针**：probes/probe-m21-outbound-gate.mjs 新入册（27 checks ALL PASS，manifest 124→125）——A 过闸原语具名到 domain；B O4 进程内逐点（stub clientFactory 三 transport：streamable-http/sse/stdio）：闸关建连全候选零 factory 调用+三诊断 lastError 具名 mcp:<id>:<transport>、闸开逐点放行记录（connected+lastConnectedAt+每点 factory 恰一次）、闸关重列/调用具名拒绝+重连路径同样被闸（factory 零新增）、恢复在线 callTool/refresh 放行、两段式 setter undefined=未接线放行回接闭链恢复拒绝；C O4 spawn 全链（HEAD 构建直跑 serve-entry+官方 SDK 假 streamable-http server+假 kernel seed，真实装配态 over wire）：闸开建连结算 connected+工具入目录、HTTP 切离线→mcp/refresh 后 catalog lastError 具名、mcp/call→503 provider_unavailable 具名（假 server 零 tools/call=出站未发生真 transport 证据）、恢复在线 mcp/call→200 真执行（假 server calls 计数=放行记录）；D O5 执行器闸真源真状态面（in-process createHttpServer 真装配+假 kernel+工具 part 投射，probe-b5-c2 同款 harness）：闸关→isError 具名 policy_blocked 短路灯<5s 零 NPC 出网、闸开→放行出站（本沙箱 NPC 真检索 5 records 形状断言与网络无关）、闸状态面 500 不可达→fail-open 放行分支（部分桩 face：gui-tool-context/approvals 正常答+状态面 500）；E 批5 三方槽位覆盖面（remoteSlots 4 键+3 插件 urlTemplate 全 http(s)=B/C 组已过闸远程族）+ domain 具名函数。**修出探针侧三处 harness 假红（非模块缺陷）**：①mcp.json 顶层键形状（parseMcpConfig 收 {enabled,servers} 非 {mcpServers}）；②GuiToolContext 解析需 startTurn 注册 kernel 事件泵在先+工具 part 投射（probe-b5-c2 同序）；③askToolApproval 孤儿校验对一切策略要求 running turn（seedFakeKernel 健康态回合停 running 供校验）。

**ISSUES-05 收尾（范围二）**：probes/probe-iss05-route.mjs 复跑 16 checks ALL PASS（R 组真回合按设计由 JUSCITE_ISS05_REAL_TURN=1 显式开启，守卫复跑默认零配额；真回合证据批内 2026-11-19 ALL PASS 在案）+ probes/probe-b7-k3-auth.mjs 复跑 33 checks ALL PASS——批1 成果零回归。批1 具名残项对账：ROADMAP ISSUES-05 行唯一余项=「**待重打装机复验**」——属统一收口批（重打批+装机视觉八项）范围，本站不可修（无重打批动作），继续具名顺延；其余无残项。

**门禁五条全绿**：G1 runtime tsc 发射编译 exit 0 / G2 shell-source tsc --noEmit exit 0 / G3 probe-m21-outbound-gate 27 全绿 + probe-c3-airplane 23 + 触面零回归（probe-b3-mcp 18 + probe-b3-pkulaw 44 + probe-b5-c2-knowledge 38）/ G4 probe-host-route-table 28 全绿（264 基线不变——本批零路由追加，I-1 表未动）/ G5 probe-b2-a4-threadops 66 全绿。ISSUES-05 对：probe-iss05-route 16 + probe-b7-k3-auth 33 全绿。

**文档回写**：port-plan §5.3 M21 落点行（+出站穷举收口标注）；§9.2 M21 行（B7 收口注记消账→O1-O8 全清单+双探针指针）；桌面能力 #210 注记（出站逐点接线已落地）；airplane-gate.ts / mcp/provider.ts / mcp-server.ts / http-server.ts 四处头注具名；improvement-log 本条（记账不断）。

**工法卡**：①「出站穷举」的诚实形态=代码实测清单（grep fetch/SDK transport 全量核对）逐点编号落正本头注，归类三档：已接线/具名归类（壳自持/不存在/fail-closed 缺省）/具名边界（非本进程代码面）——不把「未接线」写成「已穷举」；②跨进程出站点（juscite-gui 执行器 stdio 进程）的过闸通道=既有 loopback 读闸真源状态面，零新协议零新面；fail-open 分支（闸真源不可达）必须头注具名论证（开关与真源同进程）而非静默放行；③MCP provider 闸拒绝要顺着既有 named-error 通道收敛（诊断 lastError/503 具名）而非另起错误族——离线拒绝与连接失败在诊断面上可区分（message 具名 airplane mode: outbound blocked）；④探针 spawn 全链测闸需要「停得住的 running turn」（askToolApproval 孤儿校验）与「真装配的 MCP server」（官方 SDK 假 server+parseMcpConfig 顶层键形状）——三件 harness 前置都是既有探针已趟过的坑，开工前先读 probe-b3-pkulaw/probe-b5-c2 的 harness 段省两轮假红。

---

## 2026-11-19 [项目] 统一收口批（三轨汇合）——0.4.0 口径重打三产物 + 装机刷新 + 装机视觉两轮 8/8 + 账本四件套刷新，全门禁绿

**重打链（hermes node22 口径）**：发射编译（tsc TSC_OK，runtime/dist 104 文件）→ `tools/gate.ps1` 完整链（mirror→shellbuild→shellmain→repack→wheels→eb→zip→sha→reanchor→manifest→contract）exit 0。**首链绿后归零插曲**：`-RegenerateHashes` 的 identity scan 抓出 BLACKLIST 2 命中——批6a delta 格式标记 `'channel-block-delta-v1'`（law-library.js 常量+头注）带旧品牌 token；正本参照目录全文 grep 该串零命中=非上游契约，属本仓内部标记→换 `'legal-block-delta-v1'`（闸语义不变，触面 probe-m08-search-facets 33 / probe-c3-law-library 19 零回归）→发射编译→**重跑完整链 exit 0**（现行产物）。B9-2「扫描器抓归零」先例第二次实证。

**0.4.0 口径管线（四处同步）**：`packaging/repack/package.json` version 0.2.0→0.4.0（NSIS artifactName 版本真源）+ gate.ps1 $artifacts + verify.ps1 §3 锚点名 + probe-b9-consistency I5/I7 路径名；产物 `Juscite-Setup-0.4.0-x64.exe`（525,167,038 B/`57d36815…`）/ `Juscite-0.4.0-win-x64.zip`（646,605,144 B/`ca22f0c2…`）/ app.asar 173,806,908 B/`894c44de…`（distFiles=104，drift 1.36% 带内）；哈希基线 **191 项**、verify.ps1 全节 ALL CHECKS PASSED（identity scan exit 0：2,731 文件+1 asar）。

**收口级修理三件**：①上条 channel 归零；②defect-probe-map §七补 `probe-b4-cases-deep`（I2 机检口径 probe-b[2-9]-* 全量须具名，补记前 I2 必红；收口轮实跑 40 checks ALL PASS 入账）；③vis030-8check 探针两修（见下装机节）。

**账本四件套**：VERIFICATION 新 §16（0.4.0 现行交付）+ HANDOFF（标题/§1 产物名/§4 两处 191 与收口条）+ 打包账（verify.ps1 SS3 reanchor 重锚 + integrity-hashes.txt 191）+ 探针 manifest 重生成 125 条（门禁 8/守卫 103/复现 2/一次性 8/视觉 2）。终验机检：probe-b9-consistency **114 checks ALL PASS exit 0**（净增 1=I2 新增 b4-cases-deep 覆盖档；I5 三账互核/I6/I6b HEAD 新鲜度/I7 内嵌同源/I7b zip 解包 104 文件逐字节）+ probe-b9-verify **REGRESS-GUARD PASS exit 0**（-TestRun 隔离启动收敛）+ contract 4 checks（注册面 264 条）+ probe-host-route-table 28 checks（路由表 264=209+批2 8+批4a 14+批4b 12+批5 13+批6a 8，前 99 sha 逐位不变）。

**装机刷新**：旧装 `Uninstall Juscite.exe /S /currentuser` exit 0（本轮残留 `resources/`（office-runtime 等）未自清——§8 先例复现，手动清目录）→ `/S /D=D:\JusciteVision030` exit 0（20 顶层项/**12,595 文件**）；装后 asar 实算==`894c44de…`、unpacked dist 104 文件、law-library.js 与新构建同哈希（归零修复随包实证）、内核 `d7b47338…a3fa` 不变。

**装机视觉两轮对账：8/8 + 8/8（exit 0×2，真模型回合）**，证据 `probes/screenshots/vision030-2026-11-19T01-50-16/`、`T01-57-33/` 各轮 evidence.json（V3 allow 200/V4 submitted/V5 15,450 字节/V6 引用双 true/V8 芯片双在位，两轮全过）。**前置两诊断轮（如实入账，探针侧两修非产品缺陷）**：①`vision030-2026-11-19T01-36-32/` fatal=首配向导复现（composer never enabled）——根因=vis030-8check `writeSettings` 仍写 0.2.0 旧根 `%APPDATA%\Juscite\juscite-settings.json`，而壳 0.3.0 起 userData=`v0.3\shell`（owner.json 在位后一次性迁移已消费，旧根写入对壳不可见）→修=「v0.3 活文件合并写（旧根 fallback）」；②`vision030-2026-11-19T01-43-26/` 5/8——混 provider 四元组（zhipu key + 存量 kimi baseUrl/model）必现上游 `API Key invalid`（runtime-client.ts provider() 只读 agents.juscite 面）→修=四元组合并写（apiKey/baseUrl/model/endpointFormat 同源 runtime/.env）。settings 写前备份落 `.tmp-bughunt/`（settings-prebackup-*-closure.json + 探针逐轮自动备份），KEY 全程未打印未出档。

**消账**：ROADMAP ISSUES-05 行唯一余项「待重打装机复验」随本批重打+装机视觉两轮 8/8 消账（装机视觉回合为 api_key 模式真回合；chatgpt 账号模式回合级实证=批1 R 组真回合在案）。**具名顺延（非阻塞）**：①redaction review:decision 规则作用域跨模块回接（501 维持）；②keychain 生产装配注入（M16 同形态）；③工具域 10 项内核 EXACT 工具名接线与 opencode.json delegate 配置生成面；④ai-continuations 不桥接（批6a 评估已决）；⑤批7 四 wheel 需业主裁定（pymupdf=AGPL-3.0/Artifex 双许可头号风险、odfpy 三挂 classifier 无许可文本、pymupdf4llm/pymupdf_layout 零声明空壳随 pymupdf 联动；46 可随包/0 需替换，报告 `.tmp-bughunt/wheel-licenses.md`）。

**工法卡**：①「绿链」≠「可交付」——identity scan 在链后的 `-RegenerateHashes` 处才跑，本批 BLACKLIST 恰在链间源码变更引入；收口批重打后必须让 verify.ps1（含扫描）走完才算门禁闭合；②内部格式标记起名也要过九词黑名单——「反正不是契约」的常量会在 dist 头注+常量双处进扫描射程，起名先查正本与黑名单；③探针写 settings 的目标路径是产品数据治理面的函数（C5 数据根切换后旧根=死信箱），跨数据根版本复用探针先核「壳读哪份文件」；④provider 凭据四元组（key/baseUrl/model/endpointFormat）必须同源同写——shell 的 provider() 只读 agents.juscite 面，混源四元组在 UI 面（provider block 驱动 picker）全绿、在上游 401 才现形。

## 2026-11-19 [项目] 深水区八批收口 push 完成——14 笔落远端（65ab4a7→e6ad440），任务全闭环
- **push**：v2rayN 业主手动重启后 TLS 恢复（此前 22 分钟断网+代理 schannel/openssl 双后端握手失败 12 次尝试未通）；`HTTPS_PROXY=http://127.0.0.1:10808 git push origin master` 一笔全上：远端 HEAD `e6ad440`。内容=深水区八批 10 笔（批1 ISSUES-05 `162bcf7`/批2 `5d4aeb8`/批4a `30c5e3e`/批4b `7b195a6`/批5 `7d04b22`/批6a `e5f942e`/批6b `b28953e`/装配枢纽 `e58ab9e`/批3 前端接管 `dd7f85d`/批8 收口+批7 `e6ad440`）+ 既有 4 笔 docs。
- **上游许可查证（业主令）**：pymupdf=AGPL-3.0/Artifex 商业双许可坐实（Artifex 有执法史）；odfpy 上游 eea/odfpy 实为 Apache-2.0 OR GPL-2.0+（PyPI LGPL 系 1.4 前遗留标签）→ 归可随包；pymupdf4llm/pymupdf_layout 自 1.28.2 全 AGPL 且**仓内代码零引用、requirements 无声明**（wheel 闭包误带）→ 移除候选。替代调研：pypdfium2（Apache-2.0）能力面最接近；pypdf（BSD）已在 requirements。**pymupdf 三选一待业主裁定**（换 pypdfium2/买 Artifex/维持现状）。
- **架构评估（业主问）**：插件化程度=注册制模块化单体完成度第一梯队（Cordis 对齐契约+18 ServiceKey 白名单+I-1 快照门），站在四级标尺 1.5 级；升级建议=仅 manifest 声明式装配（半天级）值得做，动态加载/三方分发等生态需求出现再开。
- 本条 commit+push 随本笔落远端。

## 2026-11-19 [项目] DSH（DeepSeek Harness）插件生态对标研究——两份规格笔记落 .tmp-dsh-study/（研究稿，issue 待业主阅后跟踪）
- 业主令：链接 DSH 仓库与论文全面对标，目标=插件规格兼容（他的插件能直接用），UI 容纳为业主预想之坑，研究后在仓开 issue。
- 对象：deepseek-ai/deepseek-harness 0.2.2-rc.5（284k★，"Everything is a Plugin"，MIT；官方论文=BibTeX 指仓；第三方安全评估 arXiv:2608.16393）。
- 交付：`.tmp-dsh-study/notes-plugin-spec.md`（506 行：术语辨析/manifest schema/patch 方言/生命周期/注入面/16 类扩展点/审批沙盒/分发/版本化/Cordis 关系）+ `notes-plugin-ui.md`（483 行：六 UI 形态/slots 体系/通信协议/安全边界/交付物面/三个生态插件解剖）。克隆于 .tmp-dsh-study/dsh（只读）。
- 核心结论：DSH=vendored Cordis（@deepseek-ai/cordis）+profile/bundle 组合层+plugin-manager 市场；Juscite ModuleHost 四件套本就 Cordis 形状（原版考古参照 dsh-askuser-index.js 即 DSH 形状体系）——同宗，兼容=顺流。差距三级：L1 host shim（服务键映射+manifest+patch 翻译，3~5 天）/L2 壳 UI slots 体系（5~10 天，业主坑的正解）/L3 市场+HMR+动态包 vm（后置）。DSH 桌面端=Electron 壳加载同一 Web 应用，与 Juscite 壳架构同构。

## 2026-11-19 [项目] 业主裁定 pymupdf 走方案①（宽松许可库替换）——调用面摸底完成，issue #2 开立
- 业主裁定：①换 pypdfium2（弃 Artifex 商业授权与维持现状）。
- 调用面摸底（先行完成）：读/渲染三处（runtime text-extractor.ts:398-401 嵌套脚本 / ocr_agent.py:203-214 / vendor app.py 四处 Rect 裁剪）+ **写回两处（desensitize_engine.py:1826 insert_text 中文 china-s 字体、:2803 doc.save）**——写能力真实存在，pypdfium2 只有读/渲染，替换=组合方案：pypdfium2（Apache-2.0，读）+ reportlab（BSD，写 overlay）+ pypdf（BSD 已在 requirements，合并写盘）。
- 前置动作已查明：packaging/out 不被 git 跟踪（产物树），vendor .py 源头在构建链上游资产，施工第一步先定位源头、禁止直改产物树。
- 零引用 wheel（pymupdf4llm/pymupdf_layout）直接移除；requirements.txt PyMuPDF 行同步删。
- 工程五件+验收口径+工时 2~3 天（中文写回字形一致性=最大回归点）全部落 issue：laubeing-droid/juscite#2。

## 2026-11-19 [项目] 具名顺延清欠分析完成——issue #3 开立（业主令：先分析再开 issue）
- 九项分组决策级分析：第一档①EXACT-NAME 工具名注册面（1~2 天，17 项执行面已承载仅缺注册——杠杆最大，落点 mcp/provider.ts）②keychain 生产装配注入（1~2 天，解锁 M16/M07/M14 三模块密文域；前置=壳↔runtime 密文桥设计，env 传主密钥违反 KEY 纪律）；第二档③规则作用域回接+OCR 词表映射合批（1.5~2.5 天，脱敏规则复用闭环）④法规/研究域 8 项执行面（2~4 天，search_laws 族可接批6a 刚补的 law-library 检索面）；第三档⑤E4 断言改写+editorPicker i18n 清理（半天）；第四档⑥内核 3 通道执行面继续暂缓（真前置=脱敏会话回接+密文桥+执行器设计）⑦node22 退出怪癖接受现状留档。
- 可排面合计 6.5~11.5 天，建议时序 1→2→3→4→5；全部落 issue laubeing-droid/juscite#3，范围待业主圈定。

## 2026-11-19 [项目] UI 设计体系落稿 docs/design.md（stitch 格式 DESIGN.md）+ issue #4 开立——业主要求落成 design.md 格式
- 技能盘点：stitch::extract-design-md（主，已完成提取）/frontend-design（视觉方向方法论）/web-design-guidelines（实现后合规审查）/vercel-react-best-practices（实现期）/Stitch MCP（后置可选）。
- docs/design.md 526 行落盘：YAML frontmatter（name: Juscite + colors 62 键描述性命名深浅成对 + typography 12 层级含法律公文字阶）+ 九节（氛围/色彩四组/排版/组件/布局实测尺寸/Stitch 提示词/**§7 Plugin Slot Architecture=DSH 兼容五族 slot 大概 UI**：会话头动作/工具卡/侧栏页/composer 活动区/审批详情，ASCII 布局图+slot 清单表+ds-* 令牌策略+与 DSH slots 十行映射）。YAML 闭合终审过。
- 提取挖出 6 处设计体系不一致（字号地板令牌失效/双 body/强调色双正本/功能色三族绿/审批卡裸值蓝/圆角无硬阶梯）——已补进 issue #4 评论作 L2 前置收敛项（约半天，收敛后 design.md 刷 v2）。
- issue laubeing-droid/juscite#4：design.md 交付+技能流水线+排期建议（=issue #1 L2 的设计前置件，时序 ②keychain 桥→L2 slots→L1 shim 可并行）。

## 2026-11-19 [项目] 三路深挖收口：主仓文档穷举 45 项 + 生态三仓复用判定——issue #5/#6/#7/#8 开立
- **主仓文档深挖**（triage-main-docs.md）：45 项候选四档（A 可立项 12/B 并入 9/C 待业主 13/D 留档 11），覆盖 docs/ 27 份+audit/bug-hunt/archaeology+README+.tmp-bughunt 报告，对照 #1~#4 去重。转正：#6（CVE 15 条 1 critical+随包声明合批）、#7（27 行落点违规=总纲 1 系统性欠账，线 C 249 项账不覆盖此面）。#5=登记册（A 档 12 项业主点名转正/C 档 13 项逐项表态/D 档 11 留档）。
- **生态三仓**（triage-dsh-engine.md+triage-zcode.md）：①juscite-engine=DSH fcc0ad46 纯叠加 fork（主干零改动，packages/juscite 15 包 +19054 行，冲突面仅 3 文件，26 段补丁链事实源在 juscite-dsh/docs/patches/）；②juscite-dsh=冻结实验仓（根因「DSH 运行时拥有产品」架构错配，P1-*-API.md 契约词典+40 探针完好）；③juscite-zcode=冻结资产库三件硬货（期限计算引擎 497 行补 M09 具名缺口/费用利息 617 行 BigInt+481 号令/法条效力 371 行补 M08）。
- **业主三预防结论**：破坏性更新=SOP 定稿（钉 tag+压缩单补丁+40 探针，实测追新冲突面仅 3 文件）；TUI 化=机制可行（半天试验）但不建议产品级投入（FREEZE 教训反向成立）；神似化坑=unpdf 许可登记 5 分钟+26 段全链重放只验过 16 段。
- **双向兼容 v2**：正向=词典已在（P1-*-API.md，L1 天级 demo）；反向=**既成事实**（cases 包四件套样板 2~3 天/模块）。
- issue：#5 总账登记册/#6 CVE 清账/#7 落点违规/#8 战略 v2（含 8 条建议动作待业主圈定）+#1 阵地评论。深挖报告三份落 .tmp-dsh-study/。

## 2026-11-19 [项目] 系统集成阶段启动：三自有仓吸收形态裁定+五路研究收口——issue #9/#10/#11 开立
- **业主裁定**：legal-harness=吸收进主仓；anonymizer+lccc=DSH 插件化（bundle 形态，与 #8 反向兼容同构）；总方针=自有仓能吸收的都吸收（差异化+最大复用）；主仓彻底干净源码与历史参照目录脱钩。
- **harness 吸收**（absorb-harness.md）：7 件清单=纪律补强 3 件 2.5~3 天（审计同事务/CAS 内容寻址 86 行→TS 重写/幂等重放）+能力候选 4 件 8~11 天（缺陷四态账本/案件准入 manifest/起算事件字段化[期限归 JC 不搬]/文书交付深检）；台账修正项=port-plan「harness 无审计链」与事实不符；远端 master 停 9-23，E05-E08 只在本地分支领先 6 commits。issue #9。
- **anonymizer DSH 插件化**（absorb-anonymizer.md）：ROADMAP 三项待论证全达标（格式 5/6 全过/324 测试全绿/p95≤2s）；许可=PUBLIC Apache-2.0；前置=rehydrate 一行缺陷修+远端 25 提交 push 授权+SBOM 重建；NER 2.7GB 权重不随包（姓名覆盖 OPEN）。issue #10 Part A。
- **lccc DSH 插件化**（absorb-lccc.md）：30,385 法规/2,075,433 条文/10,369 案例；核心立法子集 zip 仅 20MB 级（525→545MB +4% 随包开箱离线）+全量走公库更新链（复用 #97/#98 骨架）；前置=公库 CI 11-14 起红修绿+本地/公库 3MB 分叉裁决（基线取公库 Release）；落点=engine laws 包（P1c 已有）。issue #10 Part B。
- **源码脱钩**（absorb-kun-line.md+absorb-opencode-line.md）：**主仓对五目录运行时依赖=零**（Kun 16 处字样全在注释，ROADMAP「8 探针硬引用」已过时；opencode 系 docs 15 行纯叙述）；400M 之谜=组员源码树 457MB（目录实 6.2GB 全是产线现场）；唯一硬前置=**交付资产树无 git 正本**（assets-src 入 git 1.5~2 天）；唯一真残留=10 个 opencode agent 提示词（#5 C5 正本）复制留档；权利=组员授权 UNKNOWN fail-closed（channel 证据链外移归档不销毁）；脱钩执行序 2.5~3 天，删除需业主拍板建议归档。issue #11。
- issue：#9 harness 吸收/#10 DSH 插件化两仓/#11 五目录脱钩。报告五份落 .tmp-dsh-study/absorb-*.md。
