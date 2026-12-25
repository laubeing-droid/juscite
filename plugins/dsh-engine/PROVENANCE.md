# plugins/dsh-engine — engine 插件池（批7-01，主仓 issue #19；批7-02 #20 增 docs 包；批7-04 #22 增 flow 包；批7-05 #23 增 legal 包；批7-08 #26 增 schedule-links 包；批7-09 #27 增 cases 包；#122 步6 增 data-provider 包；#121 批2 增 knowledge 包；#113 增 calc 包）

> 整体挂 engine 包（业主 2026-11-21 器官移植禁令下的钦定路线；本目录 = 该令的施工落点）。
> **零拆解移植**——「整包形态驻留」限 engine 四包（workspace/skills/docs；schedule-links
> 批7-08 增，index.js 一行具名偏差见该节）；flow 包（批7-04，例外来源=zcode 冻结仓，
> 见「flow 包（批7-04）」节）与 legal 包（批7-05，同 zcode 来源，见「legal 包（批7-05）」节）
> **非整包**：flow 上游 packages/juscite-flow/src 共 10 件只进 1 件（quote-back.mjs 逐字节拷贝），
> legal 上游 packages/juscite-legal 只进 1 件（tabularExportGuard.ts **TS→ESM 转写**，
> 源件为 .ts 宿主 node22 不能 import——非逐字节情形，转写口径见该节）
> +宿主半 index.js/package.json/cordis.patch.yml/README 两包均本仓新写。
> runtime `src/` 零改动；唯一整合通道 =
> DSH 宿主（`runtime/src/host/dsh/`，#21/#33 前序成果）按 `plugins.json` 装配
> （六包同一通道：既有 plugins.json 机制+defineTool 形态，零新造注册面/装载器/
> 审批路径/插件格式）。

## 来源与等值

- 来源仓：juscite-engine fork（外部自有仓，只读参照）
- 来源分支/提交：
  - workspace/skills 两包（批7-01）：`juscite/rc5` @ `2eeefb3c50cf8ba26a2b66034449b455ba987498`
    （= 上游 dsh-v0.2.2-rc.5 `9c2670d3bc` + 30 commits；#33 批7-15 换基成果）
  - docs 包（批7-02 #20）：`origin/main` @ `eae34cfb1de0e9bcc343f50e54dac08803f59ab7`
    —— `juscite/rc5` 分支系 #33 换基本地谱系（未 push 待业主授权，检出目录已清），
    docs 包改从 main 取；**等值性实证 2026-11-21**：main 上池内既有 14 文件
    （workspace 6 + skills 5 + vendor/unpdf 3）SHA-256 与本档在档 rc5 值逐位全同
    （skills/index.js=89ad5a06 正是补丁前 fork 原样值），docs 包本身=同一 26 段补丁链
    （p1e1/doclib/docarchive）+3 笔 fork docs commit（44caf627/caf225af/eae34cfb，
    末笔即 main HEAD）在两谱系的同源产物
- 拷贝口径：整包逐字节拷贝（批7-01 workspace 包 `diff -r` 逐字节等值实测；
  skills 包 = fork 原样 + **一份具名 compat 补丁**，见下节；批7-02 docs 包
  `diff -r` 逐字节等值 2026-11-21 实测，**零补丁**——15 工具全带 `execute`
  （index.js 15/15），过宿主挂载期硬校验（wire/translate.ts:202）无需 compat）
- 许可：三包 MIT（package.json `license` 字段）；`workspace/vendor/unpdf` 为
  vendored 第三方（MIT，自带 LICENSE 随包保留）——产品侧披露见
  `packaging/THIRD-PARTY-NOTICES.md` 手工披露节；docs 包无 vendor 依赖
  （仅 node: 内建 + 宿主提供的 @deepseek-ai/dsh-tools），无新增披露面

## flow 包（批7-04，主仓 issue #22；来源=zcode 冻结仓非 engine fork）

- **来源更正记账**：票文/派单称「engine juscite-flow 包」——engine fork
  `rc5`/`origin/main` 两分支 `git grep -i "severityRank|T40|quote-back|quote_back"`
  实证零命中（唯一命中=ui-conversation HeroShell.module.css 大小写误报），
  juscite-flow 包实在 **zcode 冻结仓** `packages/juscite-flow/`
  （salvage-zcode.md 漏项 #7/#28 同证，业主圈定出处即该文档）。
  zcode 冻结资产 = 工作区 AGENTS.md DSH 铁律 2 明列「**非插件形态资产**」→
  走移植路线装进本池；quote-back.mjs 非插件形态（纯 validator 零 defineTool），
  宿主半 `flow/index.js` 为本仓新写（形态样板=池内既有三包）。
- 来源提交：juscite-zcode `main` @ `f532448ca6ea241093094673fee4aeb503b86332`
  （2026-11-11 freeze Juscite archive and DSH handoff，冻结归档谱系）
- 拷贝口径：能力核心 `flow/quote-back.mjs` **逐字节拷贝**（SHA-256 见下表，
  与 zcode 源件逐位全同 2026-11-21 实测）；文件头自带机制出处声明=
  legal-work-methods-ref tabular-review 机制吸收（Apache-2.0，仓锚 4a6c651889c9），
  **表达隔离**——三规则转写与全部文案自写，零逐字化用官方句段 → 无 Apache
  代码复制，无第三方披露面新增（THIRD-PARTY-NOTICES 零改动）；宿主半
  index.js/package.json/cordis.patch.yml/README 为本仓新写（@juscite/dsh-flow）。
- 工具面（2，全部带 execute 过挂载期硬校验）：`quote_back_verify`（批量逐字
  回验，s04 对抗七场景全过）/ `quote_back_severity_rank`（T42 全序档位查询，
  未知档具名拒）。无 HTTP 面（inject 仅 tools）、无 client 半端、无 vendor。
- 同包冗余面不挂载即治理：cross-verification / fact-verification / dry-run /
  dsl / engine / line-manifest / capabilities / agent-runtime / index
  **不进池**（fact-verification 主仓已有等价语义=salvage #9 对照不捞；
  cross-verification=salvage #8 部分捞待立项）。
- 同票第二件：`runtime/scripts/document_anchor.py`（366 行，salvage-zcode.md
  漏项 #28）= zcode `implementation/python/document_anchor.py` **逐字节拷贝**
  （SHA-256 同下表）——python 件非 DSH 形态，按更正评论维持**工具/资产形态
  移植**，落点=runtime/scripts（docx_deep_check.py 批5-02 同款先例）；
  F50 引用原文重锚定+F51 引用前逐字核验（零/多命中不强改、NOT_FOUND 落
  人工入口 append-only）；stdlib-only 零模型零网络；**不在插件池、不经宿主
  挂载**——消费接线（law-library 研究记录/文书链路 anchor.* 调用位）属后续票。
- 落点列（票面）：#10 Part B 效力闸（M08）+研究记录链路——锚定在前（
  document_anchor F50/F51）、回验在后（quote-back T40-T42），同链路两件；
  M08 效力闸本体=runtime/src/modules/law-library.ts 批5-01 效力 face（不动），
  本票联动零回归=probe-b5a-legal-integration.mjs 复跑全绿。


## legal 包（批7-05，主仓 issue #23；来源=zcode 冻结仓非 engine fork）

- **来源更正记账**：票文/派单称「engine juscite-legal 包」——engine fork
  检出（`.tmp-dsh-study/juscite-engine`）`packages/` 实证无 juscite-legal 包
  （目录清单零命中），juscite-legal 实在 **zcode 冻结仓**
  `packages/juscite-legal/`（salvage-zcode.md 漏项 #14 同证，业主圈定出处即
  该文档）。zcode 冻结资产 = 工作区 AGENTS.md DSH 铁律 2 明列「**非插件形态
  资产**」→ 走移植路线装进本池（#22 flow 包先例同款）；源件非插件形态
  （纯函数 kernel 件零 defineTool），宿主半 `legal/index.js` 为本仓新写
  （形态样板=池内既有四包）。
- 来源提交：juscite-zcode `main` @ `f532448ca6ea241093094673fee4aeb503b86332`
  （2026-11-11 freeze Juscite archive and DSH handoff，冻结归档谱系）
- 拷贝口径：能力核心 `legal/tabular-export-guard.mjs` =
  zcode `packages/juscite-legal/src/kernel/tabularExportGuard.ts`（51 行）
  **TS→ESM 转写**——仅剥离 TS 类型标注（`ReadonlySet<string>` /
  `Readonly<Record<…>>` / 参数与返回值注记），逻辑语句与全部头注/行注
  **逐行同源零语义改动**。**非逐字节拷贝情形，如实记账**：源件为
  TypeScript，Juscite 宿主进程（hermes node22，无 type-stripping）不能
  import .ts，池内既有各包均为 ESM .mjs——与 #22 quote-back.mjs（源件
  本为 .mjs，逐字节）情形不同。源件 SHA-256（CRLF 原样字节）=
  `ed04b7ac207124d02766250c3eecbabeb6764494c0718e79e2c3a8e8b17e8128`；
  行为等值性实证 2026-11-21：系统 node26（默认 strip types）直接 import
  源件 .ts 与转写件 .mjs 同输入对表——42 案例（源仓 vitest 20 负例 payload
  + s01 全 16 场景 + 豁免/边界/非字符串/空值/BOM 前导）isCsvFormulaLead 与
  csvFormulaGuard 结果逐位全同 + CSV_FORMULA_LEAD_CHARS 闭集逐位同
  （施工期自验脚本留档 .tmp-cli-20261120/b705-equiv-check.mjs，不进仓）。
  机制出处：源件头注自带声明——竞品情报《2026-11-01 官方开源与兄弟逆向波》
  A 报告 §④ 条 6/7 机制学习（零文本搬运，文案自写）；OWASP CSV Injection
  口径收口。零第三方代码复制，无新增披露面（THIRD-PARTY-NOTICES 零改动）。
- 工具面（1，带 execute 过挂载期硬校验）：`csv_export_guard`（批量守卫
  entries=[{value, ref?}] → 逐条 {lead, action, guarded}，与输入一一对应
  零丢弃；命中前置 `'` 转义/其余原样放行；自产纯数字金额豁免；ref 可选
  随行）。无 HTTP 面（inject 仅 tools）、无 client 半端、无 vendor。
- 同包冗余面不挂载即治理：`src/kernel/` 其余 18 件（bridgeHttpBase /
  caseGraphModel / caseTimelineModel / configWriteModel / conflictModel /
  deliveryChainModel / diligenceBoardModel / diligenceChronicleModel /
  diligenceLedgerModel / diligenceListModel / diligenceSchemaModel /
  ediscUiModel / flowStudioModel / layeredMemoryModel / learningModel /
  researchModel / skillActivationModel / subscriptionUiModel）+
  `src/panels/` 全部渲染面（client 半）+ `test/` **不进池**。
- 落点列（票面）：#15 导出面（富文本/表格导出）内嵌守卫件——插件化口径下
  本票交付 = 守卫能力经宿主挂载落位 + 逐能力验收（对抗 s01 全场景对表）+
  #15 交付探针联动零回归（probe-b6-g6-rich-copy.mjs 复跑）；导出面消费接线
  （renderer 经工具通道调用守卫）属后续票（#22 document_anchor 消费接线
  先例同款）。
- 票面对照数字更正记账：票文/对照列称对抗测试 s01「48 断言」——zcode 冻结
  s01（tests/adversarial/s01-csv-formula-injection.mjs，SHA-256
  `a72cc8bc2b1d2a3d88455bca89a33ddca8870a7d07b6f562c99a8196055e99cc`）实测
  **16 check**（MUST_BLOCK 10 + MUST_KEEP 6）；本票验收另加源仓 vitest
  合同测试（test/tabularExportGuard.test.ts）20 负例 payload 对表，合计
  36 注入/豁免场景零穿透（数字随探针回报具名，不以票面旧数为口径）。

## schedule-links 包（批7-08，主仓 issue #26；来源=engine fork，整包驻留）

- 来源提交：juscite-engine `juscite/rc5` @ `2eeefb3c50cf8ba26a2b66034449b455ba987498`
  （= #33 批7-15 换基 rc.5 谱系，与池内 workspace/skills 同源；源件=
  `packages/juscite/schedule-links/` 四件，本票票面圈定出处=salvage-engine.md
  §1.9 逐行表 #9，业主 2026-11-21 圈定；票面口径=业主同日更正评论**插件化
  整合**，移植口径作废——经宿主挂载承接，M09 日程模块零触碰）
- 拷贝口径：**整包四件驻留，index.js 一行具名偏差，其余三件逐字节拷贝**
  （SHA-256 见下表，源件 vs 池内逐位全同 2026-11-21 实测）。唯一偏差=
  `inject = ['tools','connection','schedule']` → `['tools','connection']`
  （index.js:48-61 池内行，偏差注记就地）：上游第三键 `'schedule'`（DSH
  原生自动化任务服务）不在本仓宿主词典 `DSH_SERVICE_KEY_MAP` 十键闭集内
  （runtime/src/host/dsh/context.ts:42-53——#21 批7-03 收口的 G 族八差口
  不含 schedule；salvage-engine.md §1.9/§218「直接加载不可行（宿主 shim 无
  schedule 键）」判断在 #21 后仅剩此一键），挂载期 inject 白名单校验具名拒
  bridge_unsupported_service（wire/ctx-factory.ts:27）→ 原样挂载必败。
  **不做宿主词典扩键**（业主前提取证=「#21 宿主词典 8 差口已收口」未含
  schedule 新键令；词典悬空键=假承诺，具名拒=诚实 fail-closed）。
- 降级语义（包内自带设计，非本票新增）：`resolveSchedule()`（index.js
  apply 内）防御式解析 `ctx.get('schedule')`/`ctx.schedule`，两路 try/catch
  吃掉 face 具名抛错 → null → ①`listScheduleTasks` 返回 `tasks:[]`+中文
  error 不抛不崩；②`link` 找不到任务→手工关联必带 `title` 否则 400，
  手工行 `status='manual'`。快照语义（任务在册→快照 title/summary/status）
  经模块面 `createScheduleLinksService(db, resolveSchedule)` 第二参注入合成
  schedule service 全覆盖验收（probe-b7-08 S 段）；挂载面按宿主真实形态
  （降级面）验收。
- 工具面（6，全带 execute 过挂载期硬校验）：`case_schedule_list` /
  `schedule_link` / `schedule_unlink` / `reminder_create` / `reminder_list` /
  `reminder_done`。HTTP 面（G2 柜台登记 9 条 exact 路由，
  `/api/juscite-schedule-links/*`：state/tasks/link/unlink/reminders/
  reminders/upcoming/reminders/create/reminders/done/reminders/delete）；
  真实 HTTP 服务接线=#21 具名残项（serve-entry 接线另账），探针经柜台
  fetch 闭包直驱。无 client 半端、无 vendor。
- 与主仓对照（票面对照列）：M09=juscite.schedule.board 日历 CRUD+
  reminder_dispatch 投递去重账（投递账=主仓侧）；本包=案件↔自动化任务
  **关联账**（case_schedule_links UNIQUE(case_id,schedule_id)）+案件侧提醒
  登记表（case_reminders）——另账不重叠，主仓无对应，净新成立；零主仓
  模块/路由改动（I-1 模块表零变化，模块路由仍 278）。
- 同包冗余面治理：本包即全包 4 文件无冗余件；engine `client-cases` 渲染面
  （案件详情「日程」子 tab 消费方）**不进池**=不挂载即治理（client-* 六包
  治理口径同前）。

## cases 包（批7-09，主仓 issue #27；来源=engine fork，整包逐字节驻留+作用域挂载面）

- 来源提交：juscite-engine `juscite/rc5` @ `2eeefb3c50cf8ba26a2b66034449b455ba987498`
  （= #33 换基 rc.5 谱系，与池内 workspace/skills/docs/schedule-links 同源；
  源件=`packages/juscite/cases/` 三件 [index.js 2489 行+package.json+cordis.patch.yml]，
  票面圈定出处=salvage-engine.md §1.1/逐行表 S6/补丁链 #24 [engine-juscite-case-risk.patch]，
  业主 2026-11-21 圈定；执行口径=业主同日器官移植禁令更正评论**插件化整合**，
  票面平推/移植口径作废——经宿主挂载承接，runtime/src 零改动）
- 拷贝口径：**upstream/ 三件整包逐字节驻留**（index.js/package.json/cordis.patch.yml，
  SHA-256 见下表，源件 vs 池内逐位全同 2026-11-21 diff -q 实测；包内 `upstream/`
  目录宿主不读=单一事实源在档，整包挂载可随时由 upstream 原样 apply 承接）；
  **宿主半 `index.js` 本仓新写=作用域挂载入口**（形态样板=legal 包批7-05），
  经 upstream 模块面 `openCaseDatabase`+`createCaseService` 调用能力（零复制
  零转写）；宿主半内重述件（具名，上游未导出）：CASE_RISK_SCHEMA（上游
  index.js:270 原样）、resolveDataDir（上游 index.js:451 原样六行）、str/json
  助手与 case_risk 工具定义/路由 handler 文本（上游 apply 内对应段原样）。
- 挂载面（本票能力，仅两件）：①`case_risk` 工具（9 类可解释规则→0–100 分+
  low/medium/high 等级+findings[code/label/weight/detail]+suggestions，纯规则
  零模型）；②`GET /api/juscite-cases/cases/risk` 同源读面（缺 id 400/未知案
  404）。inject=['tools','connection']。
- 同包冗余面不挂载即治理（票 #27 口径评注+salvage §1.1「宿主包主体不捞」
  同判，PROVENANCE 具名）：上游 apply 另注册的 **20 工具**（case_list/get/
  create/bind/update/delete、client_* 四件、case_detail、party/stage/note/
  task_add、conflict_check、case_evidence_* 四件）与 **26 条路由**（state/
  health/session、cases/clients CRUD、detail、parties/stages/notes/tasks/
  conflicts/bind 写面、evidence 面）= 主仓 M01/M02 cases-registry、M03
  clients-book、M05 evidence-board、M10 tasks-board 等价物 → 宿主半不注册
  （probe-b7-09 M3 负向断言直证 20 冗余工具零在册）；case_detail.risk 聚合与
  client-cases 面板风险区块消费接线=后续票；主仓案件数据进 engine 库的
  接线=后续票/业主拍板（残项具名）。
- 票面对照列更正记账：票文「主仓 risk 全域 grep 零命中」经复测**不成立**——
  runtime/src 内 `risk` 子串多文件命中（cases-registry.ts:160/343/376/519
  risk 自由文本列+PATCH /cases/:id/risk:1393、mcp-center.ts:215 qcc-risk 外部
  风控键、privacy-vault.ts:89 高风险白名单等）；但**净新结论成立**：无一处为
  规则化风险评分引擎（caseRisk 9 类规则→分数/等级/建议无对应物），等价物
  判定=无（与 salvage 旧研究 grep 时点后主仓演进有关，如实记账）。
- 工具面（1，带 execute 过挂载期硬校验）+HTTP 面（G2 柜台登记 1 条 exact
  路由 /api/juscite-cases/cases/risk）；真实 HTTP 服务接线=#21 具名残项
  （serve-entry 另账），探针经柜台 fetch 闭包直驱。无 client 半端、无 vendor。
  数据面=node:sqlite（Node 22+ 内建，workspace 包 DatabaseSync 同款先证）；
  库文件定位=上游 resolveDataDir 同款（config.dataDir > JUSCITE_CASES_DIR >
  $DSH_HOME/data/juscite-cases）。

## data-provider 包（#122 步6，验收⑤；来源=本仓新写，非上游拷贝）

- 来源：**本仓新写**（2026-11-24，#122 插件通道步6；不属 engine fork/上游对表面，
  与 flow/legal 宿主半同一「本仓新写，SHA 随 git 提交自证」口径）。四件套：
  `data-provider/index.js` + package.json + cordis.patch.yml + README.md。
- 能力：案件/日程读面**提供方插件**——读面数据=回环读 runtime 既有读路由
  （`/v1/juscite.cases.registry/cases[|/search|/:id]`、`/v1/juscite.schedule.board/events`，
  标准 Bearer 鉴权 HTTP；127.0.0.1 自进程=airplane-gate.ts 既有 loopback 非出站归类；
  runtime-face.ts RUNTIME_URL 同款先例）。回环地址/凭据经 serve-entry 挂载前注入的
  `JUSCITE_RUNTIME_URL`/`JUSCITE_RUNTIME_TOKEN`（键名与 runtime-face.ts 同名同义）。
  消费方经 `/v1/dsh/plugin-api/api/juscite-data-provider/*` 标准分派行调用（步3 接线）；
  **runtime 侧零新增数据路由**（I-1 保持 253 行，不开数据后门=#94 裁定原文语义）。
- 挂载面：G2 柜台登记 3 条只读 exact 路由（state/cases/schedule）；**零模型工具**
  （catalog 保持步4 基线 41 条；读面面向插件/壳消费方）。inject=['connection']。
- 诚实边界（README 同文）：日程无 caseId 维度（cases-registry 模块头注具名）；
  零存储零写面；上游不可达=具名状态码透传不冒充空数据。
- 池内 G2 路由合计随之 45→48（本包 +3）；工具合计 41 不变。

## knowledge 包（#121 批2/批3，2026-11-24；来源=TencentCloud/TencentDB-Agent-Memory，vendor 构建产物）

- **来源与钉版**：`github.com/TencentCloud/TencentDB-Agent-Memory` @
  `083c64b11a6748b49278c15f3f0dc77dfd5a99fa`（2026-11-19；CHANGELOG.md 头部
  `[2.0.4] — 2026-11-18`；浅克隆工作副本=`.tmp-tencent-memory-study/upstream`，
  未读业主 fork/私仓任何代码）。**升级=后续换包票**（U8：vendor 即冻结）。
  研究底稿=`docs/internal/KNOWLEDGE-PLUGIN-STUDY-20261124.md`（本地账本，
  file:line 证据全带；施工序列批0-批7 业主已拍板）。
- **形态**：插件托管 KS 子进程（sidecar）——插件包 `ks/` vendor 上游
  MemoryKnowledge（KS）构建产物；**不做核心移植**（器官移植禁令）。批2
  交付=可挂载骨架（模块 id=`juscite.bridge.juscite-knowledge`，行 id
  `juscite-knowledge`，inject=['tools']，apply 空体）+ vendor + license 义务件；
  KS 生命周期与 knowledge_* 工具面=批3 接线（spawn 点=`ks/win-start.mjs`，
  staged 副本内相对解析）。
- **拷贝口径：非逐字节——vendor=本仓构建产物**（unpdf 先例精神：自包含
  预构建件），具名偏差逐条：
  1. **构建配置**：`tsdown.config.ts` 的 `deps.neverBundle` 全量外置换为
     `deps.alwaysBundle` 函数（tsdown 0.21.10 实证：neverBundle 不参与
     externalStrategy 判定；上游该谓词在其 dev/POSIX 流程下等价于默认
     prod-deps 外置）。外置闭集=`KEEP_EXTERNAL`：better-sqlite3、@node-rs/、
     @colbymchenry/、@opentelemetry/、@langfuse/、@grpc/、officeparser、
     pdfjs-dist、tesseract.js、tesseract.js-core、@hono/node-server——
     原生件 + 打包伤运件（烟测具名）：otel 链打包=TDZ 崩溃（rolldown CJS
     互操作缺陷，`require_SemanticAttributes before initialization` 实证）；
     officeparser 运行期按自身位置动态解析 pdf worker/OCR 资产，必须
     住 node_modules。其余纯 JS 全打包进 dist（15 文件 2.82MB）。
  2. **better-sqlite3 pin ^11.10.0→^13.2.0**：11.10.0 无 node26 预编译
     （U1 首验败：prebuild-install 缺件→node-gyp 回退→本机无 VS 构建链，
     2026-11-24 实证）；13.2.0 在 hermes node v26.13.1（NODE_MODULE_VERSION
     147）下 `require+建表+insert/select` 实测通过。票面预授权（批1 断言
     ③「预编译缺失则 pin 版本/本地重编译」）。
  3. **win-start.mjs Windows 直启垫片**（本包新写，25 行）：上游
     dist/server.mjs 自动启动判定 `import.meta.url === file://${argv[1]}`
     在 Windows 永不成立（`file:///D:/…` vs `file://D:\…`，2026-11-24 烟测
     实证直启静默退出不 bind）——上游 dev=tsx、部署=Docker，Windows 直启面
     上游无消费者。垫片显式 `createApp()`+`@hono/node-server serve()`，
     telemetry 初始化与 SIGTERM/SIGINT 退役=startServer 同语义；零上游源
     改动（skills compat 补丁先例同款具名偏差）。
  4. **prebuilds 裁剪**：vendored better-sqlite3 `prebuilds/` 仅留
     `win32-x64.node`（loader 按 platform 取单文件，其余 7 平台 .node=inert
     死重；win32-x64 单机产品面）；@node-rs/jieba 全平台原样（11MB，loader
     含本地 .node 回退路径）。
- **vendor 面实数**（2026-11-24 装配器实跑）：`ks/dist` 15 文件 2.82MB +
  `ks/node_modules` 103 包/7,547 文件/179.5MB（外置闭包，dependencies+
  peerDependencies BFS 闭包；@types/* 与 @colbymchenry/* 不 vendor——
  前者非运行期件，后者=code-graph 引擎 face 关闭）+ win-start.mjs。合计
  ≈182MB/7,564 文件（对照：全量外置口径=618MB/17,871 文件，不可接受面
  已具名缩除）。.gitignore 负向规则两行（node_modules/ 全局规则下本包
  vendor 树放行）= 必要配套。

## P04-W51 系统级小口来源登记（2026-12-09）

- **托盘常驻未读计数与闪烁（A0586）**：
  - `shell-source/src/main/tray-status.ts`：取自 `upstream-doc-ref`（无许可文件，按业主 2026-12-08 照搬并综合优化决定）`source/out-tests/main/trayService.js` 与 `trayService.shared.js` 的 `buildTrayTooltip`/`stopFlash`/`toggleFlash`/`syncTrayState`，移除 db/提醒服务/SQL 依赖，仅收 `{count, enabled}` 与单 Tray 实例，macOS 不闪烁仅更新 tooltip，新增 `disposeTrayStatus()`。
  - `shell-source/src/main/index.ts` `showMainWindow` 恢复逻辑参照 `upstream-legal-ref`（无许可文件）`source/dist-electron/main.js:194390-194418`（`isDestroyed` 判空、`isMinimized` 先 `restore` 再 `show`/`focus`）。
- **MCP HTTP 传输体积防护（A0888）**：
  - `runtime/src/mcp/provider.ts` 与 `runtime/src/mcp/config.ts`：参照 `case-reasoning-ref`（无许可文件）`backend/app/services/legal_research/providers/mcp_transport.py` 的超时/大小/Retry-After 分类，落地为 `boundedMcpFetch` 薄包装与 `McpServerConfig.maxResponseBytes`。
- **多栏并答对照视图（A1030）**：
  - `shell-source/src/renderer/src/store/chat-store-side-actions.ts` / `chat-store-types.ts` / `SideConversationPanel.tsx`：沿现侧会话实现扩展，参照 `legal-rules-cn-refHybridSystem`（MIT）`multi.py` 的 `laneId` 分流、各栏独立终态、上限 `MAX_ANSWERS=5` 与取消保留半截语义。

- **烟测（批1 断言口径，2026-11-24 实测留证）**：vendored 布局 + hermes
  node v26.13.1 起 KS → `/health` 200 `{"status":"ok"}`；PDF worker 本地
  解析成功（离线可用）；telemetry 无 key=no-op；auto-sync `disabled by
  config`；code-graph `0 synced instances restored`；Swagger `/docs` 因
  openapi.yaml 不随包具名 warn 降级（文档 face 非功能）。LLM ingest 烟测
  未做（需真 key）→ 批3 随 U5 接线（插件行 config→LLM_MODE=custom env）
  一并首验。KS API 观察：/v3 面多租户要求 `x-tdai-service-id` 头
  （api-helpers.ts SERVICE_ID_HEADER，内网信任自报）——批3 工具胶水发送。
- **许可证义务落地**：上游 LICENSE（Tencent 标准头版式，义务条款=纯 MIT）
  随包保留 `knowledge/LICENSE`；`packaging/THIRD-PARTY-NOTICES.md` §5 增记
  （gen-notices.mjs 增节后重跑——生成器权威重转录，§1 wheel 表随之
  50→61 同步现值，#121 批2 引发的唯一文件级副产物）；本节=钉版记录。
- **同包冗余面不挂载即治理**（PROVENANCE 具名）：code-graph 引擎
  （@colbymchenry 平台二进制 268MB 不 vendor，face 关闭=U9）、auto-sync、
  telemetry 出口、Swagger /docs、上游 MemoryCore/MemoryProxy/MemoryPanel
  三组件（本方案不吸收，记忆仓整体化=业主另票 U10）。
- **批2 池态联动**：plugins.json 增第 9 行 `{ "source": "knowledge" }`；
  池态探针联动重锚（池增既定口径，批7-02→批7-09/#122 步6 同款）：
  probe-b7-01-engine-mount M1/M2 8→9 包（工具 41/路由 48/审计 41+48
  不变——本包零工具零路由）、probe-122-bundled-mount EIGHT→NINE/
  started=9/staged 目录数=9/junction ×9=27。
- **批3 交付面（2026-11-24，KS 生命周期+工具面）**：`ks-host.mjs`（本仓新写，
  spawn/就绪握手/探活/具名不可达/退役 kill ~200 行）+ `tools.mjs`（六工具
  defineTool 件，ingest/migrate=on-request、读四面=auto）+ `index.js` apply
  接线（await 起服=起不来挂载失败具名回滚；ctx.effect 注册退役 disposer）+
  `ks/win-start.mjs` 垫片扩展两行（KS_READY_FILE 端口回写握手 + hostname
  127.0.0.1 回环绑定——垫片自有行，仍零上游源改动）。验收=票面批3 五条，
  具名探针 `probes/probe-b11-knowledge-plugin.mjs`（18 checks：①全链
  ingest→status ready→search 命中→read_page 全文回带 ②kill pid 后
  knowledge_search 具名 knowledge_unreachable + 其余插件工具照常 + runtime
  存活 ③parking 对表[park 恰 1/auto 直行/政策出线 spy] ④counterAudit
  tools.register ×6 ⑤disposeAll → KS 子进程消亡）。
- **批3 具名偏差续**：
  5. **vendor Windows 路径包含判定三处修正**（`ks/dist/server.mjs`
     resolveRawPath / resolvePageRef / absToPageRef）：上游
     `base.endsWith("/") ? base : base + "/"` POSIX-only——Windows 下
     `safe.startsWith(dirWithSep)` 恒 false → 任何 `/wiki/raw/write`（ingest
     上传链起点）、`/wiki/page/read`（knowledge_read_page）、absToPageRef
     全数失效（2026-11-24 复现脚本实证 `pass=false`；U7 风险落地形态）。
     修正=分隔符按 `base.includes("\\") ? "\\" : "/"` 补齐（POSIX 语义逐字节
     不变；穿越拒绝分支不变），三处各带一行具名注记。上游升级=换包票随链重放
     （skills compat 补丁同款制度）。
  6. **端口缺省 0（OS 临时端口）**：研究底稿 §3.5 曾钉 8424——桌面单机形态
     KS 唯一消费者=本插件自身回环 fetch（M21 豁免 loopback，airplane-gate
     .ts:48），固定端口只带来双实例端口冲突（研究底稿 R1）与并行探针互踩；
     行 config `port` 可钉回固定值；实际绑定端口经垫片 KS_READY_FILE 文件
     握手回传（比 stdout 解析确定性；批3 探针即按 port=0 挂载）。
- **批3 U5 接线首验（合成 stub）**：探针内起本地合成 OpenAI 兼容 LLM
  （127.0.0.1 临时端口，按 KS 两阶段协议应答：分析提示→抽取计划、生成提示
  →FILE 块合成页），经插件行 config `llm.{baseUrl,apiKey,model}` → KS env
  （LLM_MODE=custom 直连）→ 蒸馏全链 ready——U5「行 config→LLM env 注入」
  链路实证，凭据=合成串零真实 key 零额度。**壳设置真实凭据→行 config 的
  生产写面（serve-entry/壳设置同步）不在批3 做-list，属批6/生产化范围**
  （凭据不进 Git，真安全边界 4）。
- **批3 池态联动（工具 41→47）**：probe-b7-01-engine-mount M5/M6/M9（47 名/
  政策 43 on-request+4 auto/审计 tools.register 47 笔+fetch.register 48 不变）、
  probe-122-model-outlet（POOL_TOOLS 九包 47 名/A2 47 条/B1 ⊇47/C1 广告 47）、
  probe-122-data-provider M4/M5（47/零 data-provider 出线）；宿主两处（既有链
  收口，零新造机制）：`wire/translate.ts` definition.policy 闭集出线
  （auto|on-request|never，缺省/闭集外=on-request 不漂移，闭集外具名注记）+
  `host.ts` shimExecPipeline ③部署策略兜底 park 读同值（dshToolPolicyOf 单一
  真源；I-3 askToolApproval 既有 McpToolPolicy 空间：auto 免 park/untrusted
  仍 park/never 具名拒）。既存残项不动（#122 具名）：probe-b7-02/04/05/08/09
  五探针 M 段 7 包钉面批7 收口统一重锚；**新发现具名残项**：probe-b7-10 E2
  「lazy HTTP 就绪 <2s」在批2 vendor 后即破线（batch2 同款对照=空 apply+
  全 ks/ 树 11.5s 实证，同步 staging 阻塞事件循环；批2 未复跑该探针），
  批3 KS await 后 10.6s 同破线——非批3 引入，批7 收口统一重锚。


## skills 包 compat 补丁（挂载必需，具名存证）

- 现象：上游 DSH 对无 `execute` 的 defineTool **惰性校验**（skills 七工具在
  engine 内只走 `/api/juscite-skills` HTTP 面——juscite-dsh `tools/probe-skills.mjs`
  即纯 HTTP 驱动实证）；Juscite 宿主翻译面在**挂载期**硬校验 execute 必有
  （`runtime/src/host/dsh/wire/translate.ts:202`）→ 原样整包挂载即
  `bridge_bad_decl: tool skill_catalog: execute(args, exec) is required`，
  整行挂载失败（首跑实测留档）。
- 补丁：`compat/skills-index-juscite-host-execute.patch`（78 行）——七工具各补
  `execute`，**逐字镜像各自 HTTP 路由 handler 的内部函数调用**
  （catalog/skillDetail/installInput/uninstall/restore/installFromZip/
  saveCustom），能力语义零新增、零删改；补丁头注具名票号与两侧校验语义。
- 补丁后 `skills/index.js` SHA-256：
  `0b8a906510f856a503f066c9d5a9c9072d5ab54f4fd5a293471f17d2c5efa7fc`
  （patch 文件本体 `7c66c24d9ada807d9a5d020f2126a9dbd2ac33c7d7f0704d6d6ddbc821bd8830`）；
  其余 13 文件仍与 fork 逐字节等值。上游基线升级（#33 跟踪制度触发 delta 票）时
  本补丁随链重放。

## 池内九包与能力对应（issue #19 四件 + issue #20 文书生成管线 + issue #22 引文回验 + issue #23 CSV 导出守卫 + issue #26 任务投递账 + issue #27 案件风险体检 + #122 步6 数据提供方面 + #121 批2 知识库回归面）

| 包 | 能力 | 工具（挂载后出线面） |
|---|---|---|
| `workspace/`（@juscite/dsh-workspace） | extract.mjs+vendor/unpdf（解析）、docx-redact.mjs（结构脱敏）、case_autofill（回填） | case_files_list / case_file_read / case_file_extract / workspace_search / case_research_get / case_research_save / case_workspace_init / case_file_redact / case_autofill（9） |

P13-W30 的 `runtime/src/tools/script-tool.ts` 参考 Mike
`72266139d777539ca8404b815402b87b19760d92` 的
`backend/src/modules/chat/engine/tools/scriptTool.ts`。沿用 worker/WASM、串行调用、
取消、预算与结果封装，案卷绑定、精确工具名及权限均走 Juscite 宿主。
锁定的 npm 沙箱及 WASM 原许可见
`packaging/assets-src/vendor/script-sandbox/SOURCE.md`。
| `skills/`（@juscite/dsh-skills） | zip.mjs 零依赖 ZIP 读取器+导入门禁 | skill_catalog / skill_get / skill_install / skill_uninstall / skill_restore / skill_import_zip / skill_save_custom（7） |
| `docs/`（@juscite/dsh-docs，批7-02 #20） | 模板 CRUD + `{{var}}` 单遍渲染+missing 缺失变量跟踪 + 文书库（版本链/回收站）+ buildDocx 手写 ZIP/OOXML 三部件导出（Word/WPS 可开） | template_list / template_render / doc_export / document_list / document_get / document_create / document_update / document_delete / document_save_render / document_attachment / document_versions / document_restore_version / document_trash_list / document_restore_trash / document_purge（15） |
| `flow/`（@juscite/dsh-flow，批7-04 #22） | 逐字引文回验三规则 T40-T42（归一空白子串匹配+全半角标点互认；无引文=fabricated 旗标零静默；severityRank 全序） | quote_back_verify / quote_back_severity_rank（2） |
| `legal/`（@juscite/dsh-legal，批7-05 #23） | CSV 导出公式注入守卫（任一行首=+-@\t\r 闭集[全角折半角/零宽剥离]前置 `'` 转义；纯数字金额豁免；除前置 `'` 外零改写） | csv_export_guard（1） |
| `schedule-links/`（@juscite/dsh-schedule-links，批7-08 #26） | 案件↔原生自动化任务关联账（UNIQUE(case_id,schedule_id) 幂等+任务在册快照/缺席手工关联）+案件侧提醒登记表（登记/列表/完成/ upcoming 窗口） | case_schedule_list / schedule_link / schedule_unlink / reminder_create / reminder_list / reminder_done（6） |
| `cases/`（@juscite/dsh-cases 作用域挂载面，批7-09 #27） | 案件风险体检 caseRisk（9 类可解释规则→0–100 分+low/medium/high+findings+suggestions，纯规则零模型；能力单一事实源=upstream/ 整包逐字节驻留） | case_risk（1）[冗余面不挂载：上游另 20 工具+26 路由=主仓 M01/M02/M03/M05/M10 等价物，具名不挂载] |
| `data-provider/`（@juscite/dsh-data-provider，#122 步6） | 案件/日程读面提供方（回环读 runtime 既有读路由，标准 Bearer 面；零存储零写面零模型工具） | （0；G2 只读 3 路由 /api/juscite-data-provider/*，消费方经 /v1/dsh/plugin-api/ 分派行） |
| `knowledge/`（@juscite/dsh-knowledge，#121 批2/批3） | 知识库回归 + vendored KS（TencentDB-Agent-Memory MemoryKnowledge 2.0.4@083c64b，sidecar 托管形态：apply 内 spawn/探活/退役 + 行 config→LLM env[LLM_MODE=custom，U5]；批3=生命周期+工具面） | knowledge_ingest / knowledge_search / knowledge_read_page / knowledge_list_pages / knowledge_status / knowledge_migrate（6；ingest/migrate=on-request 写面过 I-3，读四面=auto 直行） |

docs 包与主仓对照（issue #20 对照列）：主仓模板=`tools/legal-templates.ts` 内嵌只读
目录（resolve_legal_document_template，无渲染管线）；G5 templates:learn/generate=死面
（27 行圈定候选池）——docs 包经宿主挂载即 **G5 复活载体**（feature-checklist G5 行
批7-02 联动改写）；与 #15 富文本复制互补（搬一段 vs 整篇 .docx）。落点=M04 文档模块域
（legal-templates 相邻段位），零 runtime 改动。

包内冗余面治理：client-* 渲染包（client-cases/client-docs/client-skills 等）**不进池**
= 不挂载即治理；各包自身的 `connection.fetch` HTTP 面（/api/juscite-workspace/* 9、
/api/juscite-skills/* 8、/api/juscite-docs/* 18、/api/juscite-schedule-links/* 9、
/api/juscite-cases/cases/risk 1、/api/juscite-data-provider/* 3，合计 48 条[批7-08 #26 增 9、批7-09 #27 增 1、#122 步6 增 3]）在 Juscite 宿主落 G2 柜台登记
（#21），HTTP 服务接线已由 #122 步3 `/v1/dsh/plugin-api/*` 分派行接通（G2 requestRejection 栅栏同面照表执行）。

## SHA-256（池内文件，2026-11-21 实测）

```
0b8a906510f856a503f066c9d5a9c9072d5ab54f4fd5a293471f17d2c5efa7fc  skills/index.js  ← compat 补丁后（fork 原样=89ad5a06…，见上节）
e9609c9829493e61ef6c2575220a395cc3c55f9443f2d8d1cb7f8e4c40c6695f  skills/zip.mjs
b54df8b4f0cf12b0271ada480f5927cce368f751eae126e32354a5382b7c88d7  skills/package.json
1878f946756d86988704f90045dbc3bdba6000cab44ecb085d1044ae74962ced  skills/cordis.patch.yml
968dc0206cf29edca86d9715c0bb01c914ef8569acc143f7a797b9227305c737  skills/README.md
b0a44af7f524838c754eac00e44d74171e3c7b26cfe9c4ec8b2c7a790d052591  workspace/index.js
46a11fd8bb3de52ec9c6700fafb40e0ae23484ab1cdc929b80f1ffee64845eab  workspace/extract.mjs
240184d3a0c80ca9f54d38c5ae93ac3eef9766beb63215f1aa175bbd1947832f  workspace/docx-redact.mjs
3d241c022c36b504c3710307177984aa0482c79faa90823a4e7a73a02b7bcf53  workspace/package.json
80682f3180a741c08dd59e487330db3713f3f8d824d67a587c0fe54e200a6b33  workspace/cordis.patch.yml
aa71a623e1e96fbc49c714d0f26c10a358f3c4c59063a34d202b2c91e03c74cb  workspace/README.md
4a57080b8ecdb3a53ec678828121849ce5df877a99b1ad8d50e165d8a2aded1b  workspace/vendor/unpdf/LICENSE
185ecf74bca64c58ca9c1b59ef6ea28e59d4f67ce638819ab42ce26617dcb053  workspace/vendor/unpdf/index.mjs
6c826bd6198f20a1ac5c7bf99649cee30a0cc5d0a0730f15f238d5523dcd30b8  workspace/vendor/unpdf/pdfjs.mjs
475d4595e4f44a5262a5603069f6da46b4b18c6f5aee37d1fda96b49d36a24aa  docs/index.js  ← 批7-02（eae34cfb 原样，零补丁）
c125f71f15c41446a40ef267be839ea903a764777cb6f3d34c86504b56a104ff  docs/package.json
d96dafbf6b9aeb5a4202fa86cf87bf5d24d636b1d2352205c2bc34a7e9ec39d9  docs/cordis.patch.yml
15bc05ae793918c6fc6be54f10ccb8748cc6184013b236c45117191500c95f19  docs/README.md
d14918080c089d4c9fb20e61b58cad9ec842b84cbccfd5b20a513cdd78305088  flow/quote-back.mjs  ← 批7-04（zcode f532448 原样逐字节，见 flow 包节）
3306ed561802c87037ebbd81b6601a3e04c1f3653f2c7e8e0ff67a2654849652  runtime/scripts/document_anchor.py  ← 批7-04（zcode f532448 原样逐字节，池外资产）
ed04b7ac207124d02766250c3eecbabeb6764494c0718e79e2c3a8e8b17e8128  zcode 源件 packages/juscite-legal/src/kernel/tabularExportGuard.ts  ← 批7-05 对表锚（CRLF 原样字节，TS 原件不进池；转写件见下行）
a86aa278e13e66564b17779e96cee8ad7130d94f0629aed3b283dc7250fb0c63  legal/tabular-export-guard.mjs  ← 批7-05（上源件 TS→ESM 转写，行为等值 42 案例对表实证，见 legal 包节）
f97fd905504d6e75513070ed201c8d45a10ca661bfb9e167ae0d1a94868c70d1  schedule-links 源件 index.js  ← 批7-08 对表锚（engine rc5 @ 2eeefb3c50 原样）
ee0b2b009419fe29529d7bec21956eb1df89e4bdedd165e8449607493ddd48a2  schedule-links/index.js  ← 批7-08（上源件唯一偏差 inject 摘除 'schedule' 键，见 schedule-links 包节）
f950b6c33c7be441ffbbbfbb718382aca8b0799e2961b6edd6c95e4291b16248  schedule-links/package.json  ← 批7-08（源件逐字节）
d938be22ddbe53e28acf77df7fb1711d16d8bf2ef1222860aeacc247419289ca  schedule-links/cordis.patch.yml  ← 批7-08（源件逐字节）
dafdec07066d5e4e2977b186cba57db292e7c7b359d135fd1f6ced1f1dda7ae3  schedule-links/README.md  ← 批7-08（源件逐字节）
5f40aa59c9ba8355c5048112039ca45cbaa1e9207afe07f6599a1244543b75bc  cases/upstream/index.js  ← 批7-09 对表锚（engine rc5 @ 2eeefb3c50 原样逐字节，2489 行）
b9014b2c640bdc619255464b6eae724c43fd9ddfd8a3d7fd50d9b2d2a7b24151  cases/upstream/package.json  ← 批7-09（源件逐字节）
0d7f05f026fa0dbad2e68c7eb9cb48a5833511a2b631a9c4b21147200cd1ea51  cases/upstream/cordis.patch.yml  ← 批7-09（源件逐字节）
```

注：flow 宿主半四件（index.js/package.json/cordis.patch.yml/README.md）与
legal 包五件（index.js[宿主半]/tabular-export-guard.mjs[转写件，行为等值
实证代字节等值]/package.json/cordis.patch.yml/README.md）为本仓新写，不属
「来源等值对表」面，SHA 随 git 提交自证；上表新增行为 zcode 原样件/源件的
对表锚。行尾口径：zcode 两源件为 CRLF（99/366 行对；批7-05 源件
tabularExportGuard.ts 同为 CRLF），上表 SHA=源件字节（CRLF）实测值；本仓
core.autocrlf=true 在 add 时对文本件统一 CRLF→LF 归一
（blob=2e20ed12…/8e0eda84…，恰为源件去 CRLF 后哈希 2026-11-21 实证，内容零
差异），checkout 回 CRLF 工作树时与源件逐字节同；与池内既有各件同一处理。

## 挂载方式（既有机制，零新机制）

- 运行时装配清单：`JUSCITE_PLUGINS_MANIFEST` 指向本目录 `plugins.json`
  （`runtime/src/cli/serve-entry.ts` 既有 env 缝），或缺省落
  `<dataDir>/dsh-plugins/plugins.json`；清单缺失 = 面休眠（缺省不挂，产品默认
  面不变）。产品默认装配（打包轮随包 manifests / boot 缺省指向）= 打包轮另账。
- 验收探针：`probes/probe-b7-01-engine-mount.mjs`（批7-01 四能力；M 段池态断言
  批7-02 联动重定目标 2→3 包/16→31 工具/17→35 路由，批7-04 联动 3→4 包/
  31→33 工具/审计 31→33，批7-05 联动 4→5 包/33→34 工具/审计 33→34，路由 35
  不变=flow/legal 均零 HTTP 面，批7-08 联动 5→6 包/34→40 工具/审计 34→40、
  35→44 路由，批7-09 联动 6→7 包/40→41 工具/审计 40→41、44→45 路由）+
  `probes/probe-b7-02-docs-mount.mjs`（批7-02 docs 包逐能力验收：模板渲染→
  buildDocx 真 docx（结构三部件+Word/WPS COM 真开）+missing 缺字段如实报+
  文书库版本链/回收站+模板 CRUD；真宿主 `mountFromManifest` 全链，hermes
  node22 进程内零端口；M 段池态断言批7-04 联动 3→4 包/31→33 工具/审计 31→33，
  批7-05 联动 4→5 包/33→34 工具/审计 33→34）+
  `probes/probe-b7-04-quote-anchor.mjs`（批7-04 flow 包逐能力验收 + s04 对抗
  七场景 + document_anchor.py F50/F51 十七场景 + 退役；39 checks；M 段池态
  断言批7-05 联动 4→5 包/33→34 工具/审计 33→34）+
  `probes/probe-b7-05-export-guard.mjs`（批7-05 legal 包逐能力验收：M 挂载段
  5 包/34 工具 EXACT-NAME/柜台 35 路由不变/审计 34+35 + G 守卫段对抗 s01
  全 16 场景对表（MUST_BLOCK 10 零穿透+MUST_KEEP 6 零改写）+源仓 vitest
  20 负例全拦+金额豁免 lead 语义+形状负向+模块面 staged 转写件三导出直测 +
  D 退役段五模块；17 checks）+
  `probes/probe-b7-08-schedule-links.mjs`（批7-08 schedule-links 包逐能力
  验收：M 挂载段 6 包/40 工具 EXACT-NAME/柜台 44 路由/审计 40+44 + 关联段
  （手工关联/幂等/具名 400/404/解除）+ 提醒段（登记/截断/列表排序/完成幂等/
  upcoming 窗口/删除）+ S 快照段（模块面合成 schedule service：快照三字段
  映射/显式 title 覆盖/任务缺席手工关联/读取失败降级中文 error）+ HTTP 段
  （9 条柜台路由 fetch 闭包直驱+错误状态映射+降级 /tasks 中文 error）+
  D 退役段六模块）+
  `probes/probe-b7-09-case-risk.mjs`（批7-09 cases 包逐能力验收：M 挂载段
  7 包/恰 case_risk 1 工具[20 冗余工具零在册=治理直证]/41 EXACT-NAME/
  柜台 45 路由[cases 恰 1 条 exact]/审计 41+45 + R 风险段（健全案 0 分 low/
  空档七基础规则逐位 55 high/workspace_missing 20 medium 边界/overdue 15/
  unresolved_conflicts 25 中等带 40/全触发最大合成 Σ=100 恰等钳位上限/
  stale 31 天+suggestions 句式逐位；合成数据经 staged upstream 模块面第二
  句柄跨句柄入账）+ H HTTP 段（1 条柜台路由 200/400/404 直驱）+ S 模块段
  （caseDetail 聚合 risk 同值+overdue 今天/昨天与 done 边界+stale 29/31 天
  边界）+ D 退役段七模块；25 checks）。
- node 版本口径：hermes node22 = v22.23.5（`node:sqlite` ≥22.5 在位，workspace
  包 DatabaseSync 可载）；DSH/engine 侧独立执行动作按纪律走系统 node26。

## calc 包（#113 计算插件建包，2026-11-24；来源=本仓新写，非上游拷贝）

- 来源：**本仓新写**（#113 插件整合矩阵 v3 calc 行建包票；与 data-provider 同一
  「本仓新写，SHA 随 git 提交自证」口径）。四件套：`calc/index.js` +
  package.json + cordis.patch.yml + README.md。模块 id `juscite.bridge.juscite-calc`
  （patch 行 id `juscite-calc`）。inject=['tools']——**零 HTTP 面**（G2 柜台
  路由零新增）、零存储、零凭据；runtime `src/` 零改动（I-1 不动）。
- 定位（票面原文）：一切「算钱/算期」功能点一包；**计算本体=Q03 九族十件
  （runtime juscite.legal.calc 存量不动）+ JC 规则包经桥（juscite.mcp.jc）**，
  本包只做工具面（速查查询 / 对拍 runner / 换算）——不吞计算规则
  （通道纪律：#104 移交底稿经 JC 侧流程入包；底稿就绪前利率数值=UNKNOWN
  fail-closed 不内置，利息类入参一律要求调用方具名 rate_source）。
- 工具面（3，ctx.tools.register→EXACT-NAME→tool-allowlist→审批门既有链，
  缺省 policy=on-request）：`formula_lookup`（闭集条目簿 18 条六类别，每条带
  法条锚+口径性质+q03_method 指针）/ `calc_crosscheck`（对拍 runner，规则闭集
  target 五件：interest.simple/labor.severance_n/labor.overtime_tier/
  period.add_days/period.add_months；基准用例逐例判决，同输入逐字节同产出）/
  `calc_convert`（rate 年/月/日比例换算精确分数+定点串；money 元/分/万/亿
  BigInt 精确换算）。
- Decimal 铁律：金额整型分（BigInt）零浮点、比率分数传递、单次舍入到分；
  对拍算术核=独立第二实现侧（对拍语义），期望值侧=基准底稿/本体输出。
- 法条锚性质两档（README 同文）：`法源仓逐字核验（2026-11-24）`=建包日对
  legal-cn-core-codices corpus 有效版本逐字检索核对（民法典 188/201/202/585、
  劳动合同法 40/47/82/87、劳动法 44、劳动争议调解仲裁法 27、民诉法 171/216/250）；
  `转述口径（Q03 同源）`=沿承 legal-calc.ts SOURCES 既有口径与其自身核验注记
  （481 号令 13/14、法释〔2014〕8 号、司发通〔2021〕五档、21.75 折算、F108 大写）。
- 诚实边界：不代判（违法解除/酌减/起算日认定属法律判断，条目 notes 具名）；
  三倍封顶判断在 Q03 本体；节假日顺延历不内置（#99 底座范围）；
  大写→数字解析暂不在本包（Q03 amount.words 数字→大写在册，避免第三份实现）。
- 探针：`probes/probe-113-calc-toolface.mjs`（挂载 10 包/工具 3 件 EXACT-NAME+
  policy/速查确定性/对拍样例三类别[补偿/利息/期限，含 mismatch 判决与
  具名 error 判决]/换算 rate+money 精确断言/负向具名/退役摘除）。
- 池态联动：plugins.json 9→10 行；池工具 50→53；G2 路由 54 不变；
  池态探针联动重锚（probe-b7-01 M1/M2/M5/M6/M7/M8/M9——含既存漂移归位
  [#121 批6 client 半 clientBundles+路由 48→54、#116 docs 15→18 工具 47→50
  未随批重锚，本批归位后 +3=53]、probe-b7-02 M1/M4/M5/M6 负向/M8、
  probe-116 M1、probe-122-model-outlet POOL_TOOLS/A2/A3、
  probe-122-data-provider M1/M4/M5、probe-122-bundled-mount started/A3/A4）。

## butler 包（#114 管家插件建包，2026-11-24；来源=本仓新写，非上游拷贝）

- 来源：**本仓新写**（#114 插件整合矩阵 v3 域 8 建包票，吸收 #99 业主四问
  已答；与 calc/data-provider 同一「本仓新写，SHA 随 git 提交自证」口径）。
  四件套：`butler/index.js` + package.json + cordis.patch.yml + README.md。
  模块 id `juscite.bridge.juscite-butler`（patch 行 id `juscite-butler`）。
  inject=['tools','connection','storageDomain']。
- 定位（票面原文）：一切「主动巡检/提醒/通知」功能点一包；三规则起步
  （期限临近/证据缺口/法条变更），**只读零动作**（#99 拍板：不动数据不过
  审批闸）。定时自持=**插件内 scheduler**（票面铁律 3④：不新造宿主注册面；
  setInterval 60s unref + 3s 启动宽限首查 + dailyTime 当日到达判定 +
  lastRunDate meta 表持久化重启不重跑）；手动「立即巡检」=butler_patrol_now
  工具 + POST /api/juscite-butler/patrol 同一巡检核。
- 数据通道改写记账（票面原文→现口径）：票面落点列 1 原文「M09/schedule-links/
  cases/law-library 经 ctx hub 柜台」——hub 无业务数据柜台
  （AUDIT-CONSISTENCY-20261123 H3），按 #94 第六节工程裁定（2026-11-24，
  业主明示工程事项无须其裁决）改走**提供方插件标准接口**：本包=消费方，只读
  GET /v1/dsh/plugin-api/api/juscite-data-provider/*（#122 步3 分派行）；
  地址/凭据=同一 env 注入面 JUSCITE_RUNTIME_URL/JUSCITE_RUNTIME_TOKEN，
  缺省具名 503 不冒充空数据。为支撑三规则，随本票对 data-provider 追加
  `/manifest`（cases 准入 manifest）与 `/law`（law-library 效力面）两读面
  （同一 loopbackRead 既有模式，只读 GET/HEAD；**跨票记账**：#122 步6 产物的
  追加扩面，非重写，#122 票内回写时请并入其台账）。
- 巡检规则三件（只读零动作；规则核=纯函数，导出供探针直调）：
  `ruleDeadline`（M09 日程事件×deadlineWindowDays 临期窗口；过期未销具名
  deadline_overdue）/ `ruleEvidence`（cases×准入 manifest 在案性；**已登记
  逐份比对=M05 evidence registry pending 不冒充**；阶段自由文本不代判在办，
  evidenceStageExclude 供终局阶段排除）/ `lawFindingOf`（lawWatch 关注清单×
  law-library 效力面**基线状态** lccc SXX 闭集：03/04/05→law_change、
  02→law_not_yet、未命中/闭集外→law_unknown fail-closed；时点窗口/
  signs_current 不冒充时点比对）。残项具名：schedule-links 案件关联账富化
  （日程无 caseId 维度）、自动抽取案件引用法条（引用引擎域）、壳侧通知接线
  （见下）。
- 通知面：outbox 落本包域存储（G5 storageDomain 既有柜台，butler_state 域，
  tables=settings/notifications/runs/meta；同日同发现幂等去重=reminder_dispatch
  去重账同款口径；有界 200/30 删最旧）；载荷 title/body 对齐 host.notification
  capability 消费面主键（schedule-board ReminderDecision.notification 同款），
  channels:{inApp,desktop} 标记双通道。**壳侧轮询/接线（renderer→plugin-api→
  notification: IPC）=U04 既有链的壳侧残项**（本包零壳改动，不冒充已送达）。
- 只读纪律（#99）：业务面全 GET 零写（上游写路由零桥接）；inject 无 approval；
  events 不订阅不发射；本包唯一写=自身域存储（outbox/settings/runs/meta）。
  启动序宽限：提供方地址未注入（serve-entry listen 回调晚于挂载）=调度面暂跳
  具名 lastSchedulerError 下 tick 重试（boot 瞬态≠数据面故障，不刷失败通知）；
  手动巡检无宽限=具名 patrol_error 通知（fail-closed）。
- 工具面（2，ctx.tools.register→EXACT-NAME→tool-allowlist→审批门既有链）：
  `butler_patrol_now`（on-request）/ `butler_notifications`（auto；纯本包
  outbox 读）。G2 柜台登记 4 条（state GET/patrol POST/notifications GET/
  settings GET+POST——全为本包自身账本与巡检触发面）。
- 探针：`probes/probe-114-butler-patrol.mjs`（挂载 11 包/三通知全到/零写面
  [审计链零新增+业务行数不变]/定时设置面/工具出口 mcp/call 真执行/负向具名）。
- 池态联动：plugins.json 10→11 行；池工具 53→55；池 G2 路由 54→60
  （data-provider +2、butler +4）；池态探针联动重锚（probe-113 M4 53→55、
  probe-b7-01 M1 53→55×3、probe-b7-02 M4/M5/M8、probe-122-model-outlet
  A0/A2/A3+POOL_TOOLS、probe-122-data-provider M1/M4/E2；bundled-mount
  按 packaging 产物态不计本票）。

## viz 包（#115 viz 渲染插件建包，2026-11-24；来源=本仓新写，非上游拷贝）

- 来源：**本仓新写**（#115 插件整合矩阵 v3 viz 行建包票，#108 可视化面施工
  落点；与 calc/butler 同一「本仓新写，SHA 随 git 提交自证」口径）。
  四件套：`viz/index.js` + package.json + cordis.patch.yml + README.md。
  模块 id `juscite.bridge.juscite-viz`（patch 行 id `juscite-viz`）。
  inject=['tools']（零 HTTP 面，I-1 路由表零漂移）。
- 定位（票面原文）：时间线/关系图/流程图导出（SVG/HTML/drawio/vsdx）功能点
  一包。三工具 `render_timeline` / `render_relation_graph` / `render_flowchart`
  （ctx.tools.register→EXACT-NAME→tool-allowlist→审批门既有链；缺省
  policy=on-request 过 I-3）。
- 渲染引擎对照结论（票面落点列 1「生态有现成件=装/用不自养」）：mermaid
  **已在用**（壳内 MermaidDiagram.tsx 消息内嵌渲染面在役）但需浏览器 DOM，
  Node 无头生态现成件只有 mermaid-cli（puppeteer+Chromium）不满足装机/离线/
  ABI 约束 → 不引入；用其**语言面**（三图型出 `.mmd`，timeline/flowchart TD
  两指令词均在壳指令词闭集内，probe-115 R 相回投静态核验）+ **包内确定性
  封装**（SVG/HTML/drawio/vsdx 五格式写出核，票面对照列②「对照后定用/包内
  封装」第二支）。drawio=公开 mxGraphModel XML 与 SVG 共用同一布局几何
  （坐标 1:1）；vsdx=Visio OPC 最小件（stored ZIP 固定时间戳）。
- 确定性纪律（calc 同款）：零时间戳/零随机数/同输入两次调用逐字节同产出；
  工件文件名=内容寻址（`<type>-<sha256(canonical)8>.<ext>`，同图同路径幂等
  覆盖）。
- 工件落盘：`JUSCITE_VIZ_DIR` env > `$DSH_HOME/data/juscite-viz/artifacts`
  （池内 workspace 既有 env>DSH_HOME 目录解析惯例）。票面「输出落工件目录
  经 ctx hub」对账：工具面经 ctx.tools.register（hub 唯一入口）；落盘不走
  G5（JSON KvTable 不承载二进制 vsdx）不走 G8（生产态=serve-entry 进程 cwd
  非工件目录语义）——两者具名于 README。
- 诚实边界：vsdx 真机打开验证（Visio/LibreOffice）=具名残项（探针只验 OPC
  结构+part 清单+XML well-formed+形状计数）；任意 DAG 布局/圆环碰撞避让/
  壳内预览面=残项（#108 渲染做法底稿未就绪，先行确定性首提）。
- 探针：`probes/probe-115-viz-export.mjs`（M 挂载 12 包/3 工具 EXACT-NAME/
  策略面/零 HTTP 面；T/G/F 三图型合成数据五格式结构+确定性 ×2；V vsdx OPC
  结构；R mermaid 回投核验；X 负向 13 连；D2 退役——47 checks ×2 ALL PASS）。
- 池态联动：plugins.json 11→12 行；池工具 55→58；池 G2 路由 60 不变（viz
  零 HTTP）；池态探针联动重锚（probe-113 M1/M4/M6、probe-116 M1【既存漂移
  归位：#114 池增后 10 未随批重锚，本批归位 10→12】、probe-b7-01
  M1/M2/M5/M6/M7/M9、probe-b7-02 M1/M4/M5/M6/M8、probe-122-model-outlet
  A0/E0/waitMount/A2/A3/B1/C1+POOL_TOOLS、probe-122-data-provider M1/M4；
  probe-114 自持清单=探针自有 11 行 manifest，池增不波及，复跑 33/33 绿；
  bundled-mount 按 packaging 产物态不计本票）。

## cases 包证据面扩容（#124 案件域搬迁批1a，2026-11-25；承接=runtime 过渡件搬迁）

- 来源：runtime 模块 `juscite.evidence.board`（M05 证据与文件工作区，C3
  剩余·乙批 2026-11-18 落位）**语义移植**——主-5 小木作搬迁序列批1a（票
  #124；登记单规则 4：runtime 业务=过渡件，搬完退役）。模块文件随批退役
  （runtime/src/modules/evidence-board.ts 删；runtime 8 条路由行退役，
  route-table 246→238）。`upstream/index.js` 整包驻留**零触碰**（器官禁令
  不变；case_risk 既有挂载面原样）。
- 挂载面（+7 条 G2 exact 路由，池 G2 60→67；零新工具，池工具 58 不变）：
  `/api/juscite-cases/evidence`（GET/HEAD/POST 三方法合一条注册——counter
  duplicate 判 path 不分方法，写/读按 request.method 分派）、`/evidence/text`
  （同款双方法）、`/evidence/extract`、`/evidence/search`、`/evidence/tag`、
  `/evidence/delete`、`/audit-events`（只读）。原 runtime PATCH/DELETE/:id
  形状按 upstream 本包动词路由形态改写（G2 闭集 GET/HEAD/POST、无路径参数）；
  响应 JSON 逐字段保持 runtime 版；错误面 NamedApiError→{code,message}+status
  （validation_error 400 / not_found 404 / not_implemented 501，runtime
  RuntimeApiError 同语义）。
- 存储（零数据迁移）：node:sqlite（池内 workspace/docs/schedule-links 同款；
  打包态 node:sqlite 缺口=四 storage 包同类既知残项 B1 口径不变）直读直写
  runtime 既有库文件——`<JUSCITE_DATA_DIR>/modules/juscite.evidence.board.db`
  + 副本工作区 `<JUSCITE_DATA_DIR>/modules/juscite.evidence.board/`（路径
  不变）。定位链 config.evidenceDb/evidenceRoot > env JUSCITE_EVIDENCE_DB/
  JUSCITE_EVIDENCE_ROOT > JUSCITE_DATA_DIR 派生（serve-entry 装配前注入，
  serve-entry.ts +5 行具名缝）；全链无着落=挂载期具名抛错 fail-closed（不
  静默开第二份数据面）。better-sqlite3↔node:sqlite 同文件互读写实测通过
  （probe-c3-evidence legacy-db 段：better-sqlite3 预写行被插件读面命中）。
- 审计随迁：原 M19 审计联动三事件（evidence_registered/tagged/deleted）改落
  插件域审计账（evidence DB 内 audit_events 表，只追加）+ GET /audit-events
  只读面；M19 链不再收 evidence 事件=具名记账（非静默）。
- 消费面重锚（形状零变）：runtime firstparty 三模型工具（list_case_files/
  search_workspace/read_case_material）执行路径改走 /v1/dsh/plugin-api/api/
  juscite-cases/*（工具名/参数/响应零变，probe-b3-tools-firstparty 56/56 ×2）；
  data-provider/butler 不读 evidence，零改动。
- 探针：probe-c3-evidence 重写为承接门（33 checks ×2 ALL PASS：真宿主
  mountFromManifest 全池装配+legacy 库零迁移实证+八通道全行为断言+插件域
  审计账+spawn 全链经 plugin-api 分派行+旧 runtime 路由 404 退役实证）。
- 池态联动重锚：probe-113/115（池 G2 60→67）、probe-b7-01（cases 面 1→8/
  池 67/审计 67）、probe-b7-02（池 67）；probe-122-bundled-mount A 段既存
  漂移归位（#114/#115 池增 10→12 + #121 批6 client-bundles 0→1，HEAD 实跑
  红复现后归位，非本票引入）；probe-c3-support/m10-tasks-residual/
  b4-cases-deep 三件位次既存漂移归位（#103 位次漏锚，HEAD 实跑红复现）；
  packaged 段（P/B）=打包轮残项域不动（HEAD 同域已红，executor/镜像裁决
  归打包轮）。runtime/dist 重建+packaging/out/asar-src robocopy /MIR 同步
  （#103 先例；app-dir/交付 zip 两镜=既知陈旧残项，打包轮另账）。
- 门禁：GATES-FIVE ALL PASS（b9=skip；runtime-tsc/shell-source-tsc/
  b9-consistency/host-route-table 28/28/b2-a4 66/66）。

## cases 包案件承接面扩容（#124 批1b，2026-11-25；主-5 搬迁序列案件域收官）

- 来源：runtime 过渡件 `juscite.cases.registry`（M01/M02 案件主档+当事人/阶段/
  笔记/冲突 + 批7-06 判定核 + B4 后续 8 + 批5-02 manifest，38 通道）与
  `juscite.clients.book`（M03 客户名册，5 通道）**语义移植**——新增
  `registry.js`（判定核纯函数导出名逐一对应=probe 可对表；CasesRegistryStore/
  ClientsBookStore；mountRegistryFace 挂载面）。两模块文件+判定核文件随批退役
  （runtime 路由行 238→203）。`upstream/index.js` 零触碰（器官禁令不变）。
- 挂载面（+31 条 exact 路由，池 G2 67→98；零新工具，池 58 不变）：cases CRUD/
  search/get/detail/summary·strategies·risk-update/parties×3/stages×3/notes/
  conflicts×2（POST|GET 合并注册）/import 家族 4/autofill·analyze·recognize
  （501 具名数据面）/ai-requests/manifest（POST|GET；caseId body|query 同收）/
  clients×4。响应 JSON 逐字段保持 runtime 版。
- 存储零数据迁移：node:sqlite 直读直写 `<JUSCITE_DATA_DIR>/modules/
  juscite.cases.registry.db` + `juscite.clients.book.db` + 案件文件区
  `<JUSCITE_DATA_DIR>/modules/juscite.cases.registry/cases/`（定位链 config >
  JUSCITE_CASES_REGISTRY_DB/ROOT/JUSCITE_CLIENTS_BOOK_DB > JUSCITE_DATA_DIR
  派生；全链无着落=挂载期具名抛错 fail-closed）。better-sqlite3↔node:sqlite
  同文件互读写实证（probe-c3-cases legacy-db 段）。
- 审计随迁：case.importFolder/case.create/case.manifest.set → cases 库
  audit_events 表；GET /audit-events = cases+evidence 两账合并倒序统一读出口
  （1a 证据面单账注册点移入本面）。M19 链不再收案件域事件=具名记账。
- 跨模块软引用包内化：clientNames/clientOfCase/删除保护（原宿主两段式回接）
  = 本包 stores 直查；detail 聚合 tasks 域 = runtime tasks-board 读面回环
  （JUSCITE_RUNTIME_URL env，#122 步6 同名注入；缺省/失败=空+pending 具名）；
  evidence 域转正（本包证据面直读，原 pending 具名撤）。
- runtime 侧只读缝：`runtime/src/server/cases-bridge-read.ts`（node:sqlite
  直读插件侧同路径两库；tasks-board caseExists/caseWorkspace 与 support 诊断
  clients/cases 计数经缝，模块契约零改动；缝懒开=插件库文件建后命中；打包态
  node:sqlite 缺口=同类既知残项）。firstparty cases 三工具/data-provider 四读面
  路径重锚（形状零变）。
- 探针：probe-c3-cases 重写承接门（50 checks ×2：真宿主全池+legacy 库零迁移+
  判定核矩阵/归一化/跨腿+manifest 自密封与准入门+删除保护+detail 12 域+审计账
  +spawn 回环/桥接缝计数/退役 404）；probe-c3-clients 重写（20 checks）；probe-
  b4-cases-deep 重写（39 checks：八通道行为逐位+审计随迁账+台账状态机）；probe-
  b7-06（E 组判定核改 import registry.js 导出名逐针对表+F 组 mountPackage 单包
  挂载真面驱动，40 checks）；probe-b502 C 段改驱动 registry store（NamedApiError
  同语义，27 checks）；probe-c3-support/m10 改桥接缝直读种子库（20/32）；池态
  67→98 四件（113/115/b7-01[b7-06 联动 cases 面 8→39]/b7-02）；probe-114 种子
  路径+Z1 种子审计改插件账（33 checks ×2）；probe-122-data-provider 上游地址面
  （24 checks）；probe-b3-tools 种子重锚（56 checks ×2）。
- 门禁：GATES-FIVE ALL PASS（b9=skip）。runtime/dist 重建+asar-src 两镜
  robocopy /MIR 同步（app-dir/交付 zip=打包轮另账不变）。

## docs 包文书域承接面扩容（文书域搬迁，2026-11-25；主-5 搬迁序列文书域）

- 来源：runtime 过渡件 `juscite.documents.shelf`（M04 文书与证据目录，21 通道
  =20+批5-02 delivery-check）**语义移植**与 runtime 执行器 B3-3 三文书工具
  （document_skill_execute/request_document_preferences/
  resolve_legal_document_template）**语义移植**——新增 `shelf.js`（零上游
  依赖：DocumentsShelf 语义逐方法移植+19 条 exact 路由挂载面+NamedApiError/
  ShelfCasStore/resolveUnderRoot/python CLI 通道窄移植）与 `tools.js`（三工具
  EXACT-NAME 出线+目录纯函数导出），`index.js` 两行接线（import+mount 调用，
  上游既有面零触碰）。模块文件与三工具文件随批退役（runtime 路由行
  203→182；执行器静态表 −3）。
- 挂载面（+19 条 exact 路由，池 G2 98→117；池工具 58→61）：/shelf/documents
  （GET|POST 合一）/search/trash/get/rename/content/delete/restore/purge/
  versions（GET）/versions/save/versions/rollback/ai-turns（GET|POST 合一）/
  ai-turns/apply/ai-turns/clear/evidence-catalogs（GET|POST 合一）/
  evidence-catalogs/get/audit-events/delivery-check（21 通道中三处 GET+POST
  双面合一条=G2 柜台 duplicate 判 path 不分方法，#124 批1a 同款）。响应 JSON
  逐字段保持 runtime 版（DocumentRow/DocumentVersionRow/DocAiTurnRow/
  EvidenceCatalogRow 原样；错误面 {code,message,details?}）。
- 存储零数据迁移：node:sqlite 直读直写 `<JUSCITE_DATA_DIR>/modules/
  juscite.documents.shelf.db`（四表 DDL 与 runtime 模块逐字一致；WAL）+
  正文镜像 `<JUSCITE_DATA_DIR>/modules/juscite.documents.shelf/documents/
  <docId>.md`（定位链 config > JUSCITE_DOCUMENTS_SHELF_DB/MIRROR >
  JUSCITE_DATA_DIR 派生；全链无着落=挂载期具名抛错 fail-closed）。
  better-sqlite3↔node:sqlite 同文件互读写实证（probe-c3-documents legacy-db 段）。
- 审计随迁：document_created/renamed/content_updated/trashed/restored/purged/
  version_rolled_back/ai_applied/evidence_catalog_saved/delivery_checked →
  shelf 库 audit_events 表；GET /shelf/audit-events 只读面。M19 链不再收文书域
  事件=具名记账（历史 M19 事件留在 runtime 审计账本库不合并——本域原无插件
  审计读出口，与 cases 域两账合并形态差异具名）。
- delivery-check 随迁：python CLI 通道跑自持 CLI
  runtime/scripts/docx_deep_check.py（定位链 config > JUSCITE_DEEP_CHECK_SCRIPT
  > 开发树推导；打包态脚本缺席=503 具名诚实缺席=runtime 既知残项 B1 同口径）；
  CAS 存证（put_bytes 口径移植，与 runtime store/cas.ts 同盘上格式）；受管交付
  根 containment（resolveUnderRoot 词法口径移植）。
- runtime 侧只读缝：`runtime/src/server/documents-bridge-read.ts`（node:sqlite
  直读插件侧同路径库；redaction #67 document:start 文书内容钩子经缝，模块契约
  零改动；回收站文书 deleted_at IS NULL 拒返同口径；缝懒开=插件库文件建后
  命中；打包态 node:sqlite 缺口=cases-bridge-read 同类既知残项）。
  firstparty documents 三工具路径重锚（工具名/参数/响应形状零变；get_document
  读面随承接面形状改 query 传参）。
- 上下文管线四点接线（线程 scoped 插件工具必需面；G7 exec 扩展先例同款）：
  ①执行器 proxyExternalCall 体带 turnId/workspace/callId（gui-tool-context
  解析的完整上下文不再截断）；②mcp/call dsh 分支透传进 runTool jctx；
  ③shimExecPipeline jctx 类型扩 workspace；④DshToolExec 增
  threadId/turnId/workspace（buildExec 随 jctx 注入；缺省 undefined=工具自身
  具名报错）。A7 门与 office fallback 资格标记=插件经 JUSCITE_RUNTIME_URL
  回环打 runtime 既有面（data-provider 回环形态同款）。
- 探针：probe-c3-documents 重写承接门（50 checks ×2：真宿主全池+legacy 库
  零迁移+CRUD/search/trash/versions/ai-turns/catalogs 全行为+审计账+delivery
  具名面+dispose+spawn 回环/镜像/退役 404）；probe-b3-tools-doc 重写承接门
  （真 runtime 全链：catalog 记录面+document_skill_execute 真机矩阵
  [docx/xlsx/pdf/pptx/replace/约束五连拒/结构性受限]+office fallback 资格
  真链标记与 stdio 消费臂+preferences 真 A7 门链路+模板解析全矩阵）；
  probe-host-route-table 重锚（总长 203→182，documents 段退役注记）；probe-
  b502 D 段改驱动 shelf 服务（NamedApiError 同语义，CasStore 盘上格式同源）；
  probe-m06-redaction 第 7 段改桥接缝驱动（node:sqlite 直读直写种子）；probe-
  b3-tools-firstparty 种子路径重锚；池态四件（113/115/b7-01/b7-02）98→117
  重锚；probe-b3-mcp A1 静态表出册负向；probe-b2-a4 MCP-2 census 三件出册；
  probe-122-model-outlet POOL_TOOLS 58→61；probe-116 M3 docs 18→21。
- 门禁：GATES-FIVE ALL PASS（b9=skip）。runtime/dist 重建+asar-src 两镜
  robocopy /MIR 同步（app-dir/交付 zip=打包轮另账不变）。


## 技能域搬迁（2026-11-25，主-5 小木作搬迁·登记单规则 4）

- 原 runtime 过渡件四件（tools/skill-catalog.ts + tools/skill-injection.ts +
  modules/skills-custombin.ts + server/skills.ts）→ 本池 skills 包承接
  （@juscite/dsh-skills 扩容 7→11 工具，池仍 12 包）。
- catalog.js 新件：SkillsCatalog/SkillsInjector/SkillsCustomBin 三服务语义逐函数
  移植（逻辑改写零复制）；G2 exact 路由 13 条（/api/juscite-skills-catalog/*：
  list/refresh[?notify=0]/install/detail/state/diagnostics/resolve-turn/资源三面/
  custombin 三面=动词路由形状 body 传 id；池 G2 117→130）；四模型工具
  search_skills/load_skill/refresh_skills/install_skill EXACT-NAME 出线（名/描述/
  参数/policy 逐字段保持原 mcp-server 定义；execute 错误改 {output,isError} 出线=
  宿主约定，原 ToolError 文案逐字）。
- 存储零数据迁移：技能根 env JUSCITE_SKILL_ROOTS（serve-entry 注入缝既有）+用户根
  JUSCITE_USER_SKILL_ROOT > ~/.juscite/skills + 自定义箱 <JUSCITE_DATA_DIR>/
  skills/{custom,.trash}（runtime http-server 原硬编码同式推导；全链无着落=挂载期
  具名抛错 fail-closed）。既有 /api/juscite-skills 管理面零触碰（器官禁令）。
- 工具目录变更：refresh/install 工具与路由经 JUSCITE_RUNTIME_URL 回环 POST
  /v1/runtime/tool-catalog/changed 既有面（原跨进程通知同名同义；runtime 侧重扫
  缝 server/skills-bridge.ts skillsCatalogRescan→/refresh?notify=0——通知↔重扫
  不互递归）。
- install_skill 审批卡 instructions 摘要（S4/A12）仍由 runtime approval-gate 键名
  触发（I-3 shimExecPipeline ③ 同一 askToolApproval）；PIT #49 预览口径随迁
  runtime server/install-preview.ts 缝件（与 catalog.js 同一判定语义两处消费）。
- 探针：probe-b4-d2-skills/probe-b3-tools-skills/probe-b4-d3-inject/
  probe-c3-skills-custombin 四件重写承接门（25/23/27/17 checks ×2 全绿）+
  probe-b7-12/49/70 改插件模块直驱+12 件联动重锚全绿；门禁 GATES-FIVE ALL PASS
  b9=skip；runtime/dist 重建+asar-src 两镜同步；零 push 零 PR。


## 日程待办域搬迁（2026-11-25，主-5 小木作搬迁·登记单规则 4）

- runtime 过渡件两件（modules/schedule-board.ts 476 行 M09 + modules/tasks-board.ts
  511 行 M10）→ 本池既有两包承接（器官禁令=扩容非池增，池 12 包不变；池工具
  65 不变=模型工具零新增；池 G2 130→141=schedule-links 9→14+butler 4→10）。
- schedule-links 包 board.js 新件：M09 语义逐函数移植（事件 CRUD/负段拒绝
  [money.py 半开段口径具名]/提醒窗口状态机+持久化去重账/期间算术 basis 具名/
  reminder interval 定时器[缺省 off fail-closed]）；5 条 G2 exact 路由
  （/events 双面合一条+#124 批1a 先例+events/update+events/delete+events/remind+
  deadline；响应 JSON 逐字段保持 runtime 版；错误面 {code,message}+status）。
  存储零数据迁移=node:sqlite 直读直写 <JUSCITE_DATA_DIR>/modules/
  juscite.schedule.board.db（定位链 config.boardDbPath>JUSCITE_SCHEDULE_BOARD_DB>
  JUSCITE_DATA_DIR，全链无着落=挂载期具名抛错 fail-closed）。既有 links/
  reminders 面（9 条路由+6 工具）零触碰=器官禁令。
- butler 包 tasks.js 新件：M10 语义逐函数移植（CRUD/caseList 排序/单向推进
  409/#110 update/#111 setDue/#112 remove/AGENTS.md 同步 EXACT 移植）；6 条 G2
  exact 路由（tasks 双面+complete/update/due/delete+audit-events 审计账读出口；
  响应逐字段保持 runtime 版）。存储零数据迁移=node:sqlite 直读直写
  <JUSCITE_DATA_DIR>/modules/juscite.tasks.board.db（DDL+case_id/source 列幂等
  迁移逐字）。审计随迁：task.add/toggle/update/due/remove 五类 kind 落本库
  audit_events（M19 链不再收 task.* 事件=具名记账；批5-02 W1 缺位 503 面为结构
  保证不可复现——sink=同库句柄挂载即在场，改锚记账不冒充等价）。关联案件校验
  经提供方标准接口（GET cases?id=：200 在案/404 缺案 400 原文/其余 503 拒写；
  #94 第六节裁定不直开他包库文件）。巡检零写纪律不变（runPatrol 对业务面全
  GET 零写；tasks 写面=显式调用功能点本体）。既有巡检面（4 路由+2 工具）零
  触碰=器官禁令。
- runtime 侧：两模块文件与 12 条路由行退役（route-table 174→162=tasks 6
  [C3 首批 3+批6 残余 3]+schedule 6）；http-server 撤挂+退役注记；残余消费点
  重锚=firstparty list_schedule/list_tasks 执行面改指两插件分派行（工具名/参数/
  响应形状零变）+data-provider /schedule 上游改 schedule-links 承接面（形状零
  变）+cases detail tasks 域回环改 butler 承接面（形状零变）+support 诊断
  tasks 计数经 cases-bridge-read 缝（缝加开 tasks 库只读 COUNT；缺键 fail-closed
  不冒充 0）+deadline-law.ts 三层架构注记改指承接面（1:1 语义）。
- 探针：四件重写承接门（c3-schedule 35/c3-tasks 36/m10 26/63 16 ×2 全绿；63
  改锚=挂载 fail-closed+落链异常 500+原序保持，503 缺位面结构保证具名记账）
  +b502 A 段 tasks 半改驱动 tasks.js 模块核（28/28）+联动重锚 12 件（route-table
  162 位次/b7-01 G2 141/b7-02 G2 141/113 141/115 141/122-dp /schedule 改锚/114
  日程种子改锚/b3fp 种子改锚/b7-04/05/08/09 env 补种 JUSCITE_DATA_DIR【b7-08
  池态计数=存量陈旧挂账（#114 起未随批），包内事实仍可测】）；spawn 断言面
  首打插件承接面路由=池异步装配窗（serve-entry void mountFromManifest 既有
  时序，JUSCITE_READY ≠ 池挂载完成；butler=装配序第 11 包在 knowledge 多秒
  staging 之后）——三 spawn 探针加「池装配完成」就绪门（轮询 butler/
  schedule-links /state 至 200），断言面增强非弱化。

## #128 可视化扩容来源复核

- 当前图布局复用官方纯布局依赖 `@dagrejs/dagre` 3.1.4 与 `@dagrejs/graphlib` 4.0.8（均 MIT），来源 https://github.com/dagrejs/dagre / https://github.com/dagrejs/graphlib；精确闭包由 runtime/package-lock.json 固定，完整原 LICENSE 随包。不复制其它可视化仓源码，也不增加独立渲染服务；P 的同一 SVG 母版继续承接导出。
- 参照元数据：[new-litigation-visualization](https://github.com/MiaoQichuan/new-litigation-visualization)。2026-12-04读取当前 LICENSE，Git blob `0ad25db4bd1d86c452db3f9602ccdbe172438f52`；当前 README 声明 v3 起 AGPL-3.0，历史 v2.5 及以前 MIT。历史做法底稿的 MIT 注记不代表当前源码许可。
- 净室做法参照：容量先算、原文子序列、语义泳道、同一 SVG 母版导出。只读当前 capacity.py 前100行，Git blob `8237e71831f45b530242c8bda13de664425a9dc2`，无源文件、函数表达、示例原文或外部模板转入产品。Juscite 自写1060px几何、来源合同及序列化，不链接/打包该仓源码。
- 合法已有依赖：随包 Office Python 的 python-pptx 1.0.2（MIT），按原依赖与许可链使用；没有引入第三方 pptx skill 或新的二进制渲染器。
- Visio 坐标和字体元数据依 [Microsoft 公开格式](https://learn.microsoft.com/en-us/office/client-developer/visio/ellipse-row-geometry-section)、[字体表](https://learn.microsoft.com/en-us/openspecs/sharepoint_protocols/ms-vsdx/96277f82-5231-4f46-bd64-e0e5a496df19) 独立实现。XML/OPC结构及随包 Python 回读是格式证据，外部 Office 桌面打开另记 NOT_RUN。

## #131 专利工作台

- 按111底稿与131归家裁决，净室实现现有案件域P包 `@juscite/dsh-patent`，交底、申请、审查答复均为需人工核对的草稿；未复制竞品源码、模板或既成文本。
- 著录检索仅消费用户明确导入的记录及来源元数据，数据读面为 `data-provider/patents` → 同一个P专利库。没有自行接入CNIPA或商业抓取通道，也未把有限本地库标成官方全量。
- 收费表核对来源为[国家知识产权局服务指南](https://www.cnipa.gov.cn/module/download/down.jsp?colID=1518&i_ID=205552)，适用性与法律结论另待人工核对。五维估值是自设启发式，不是法定估值。

## #175 独立脱敏公共依赖分发

- 按原有效接口使用自有独立工程[legal-cn-anonymizer](https://github.com/laubeing-droid/legal-cn-anonymizer)的公开编译接口，未修改其源工程。读取时Git HEAD为c2599010facf0623c05cc68f32ead4dec517500c；编译产物和当前NOTICE按实际字节独立取用，不以HEAD冒充清洁树/可复现构建证明。DSH bundle 0.2.0、engine 0.0.0均private包，没有声明已发布npm。
- 归类为合法依赖：完整Apache-2.0 LICENSE/NOTICE、根和engine第三方声明、原依赖许可随 `resources/anonymizer-runtime` 保留。Windows x64生产闭包296包详 `packaging/anonymizer-runtime-lock.json`，保留原许可表达，不改为MIT；不运行源仓install或build。ORT只带已装Windows x64原生件。源树vault、用户规则/数据和dist/release安装器不复制。
- buffers 0.1.1的作者声明为MIT/X11，原提交1b745ee35d33eb166e15ef1866073a07c6d7de87的index.js与现装包逐字节相同，SHA256 `97801e296ba5f3c32242f647e1daac5917e300367fed7935ab1e62f40adb1b8a`；当前engine第三方声明已含完整原作者归属及MIT文本，原样保留，不把该独立仓文本变动归作Juscite源码修改。
- `models/ner-cn-v3/manifest.json`明确为第三方商用工具自训资产、授权待定/local-only。该权重与所有OCR/检测模型均排除，不扩大#125料件裁决。只携明确OFL的未修改Noto字体资产及完整许可。缺可分发NER时真实公共引擎可开复核，签署交付仍拒绝；不能把软件configured当可交付。
- 现软件stage 13,923文件/279,974,385字节；私有Node26下公共engine/bundle实际import、ORT NAPI加载、Canvas与Sharp真实PNG输出10/10，仅软件依赖与格式实载证明。原engine声明ORT npm精确构建第三方声明完整性尚未核实，随原事实保留；本地候选不冒称法律/生产发布认证。

## #126 后续来源核验收据（2026-12-04）

原63行（25基准+38LPR）的官方数值及实际选率日期逐行核验、历史JC侧来源核验工序到当前P calc的承接，见[来源核验档](../../docs/absorption/104-calc-domain/rate-source-review-20261204.md)及[63行记录](../../docs/absorption/104-calc-domain/rate-source-review-63.csv)。原#113建包状态保留为历史；本档为数值事实与来源/覆盖注记，不声称执行JC正式RuleV4打包或新增签名。`legal_applicability_verified:false`维持；同时代原公告及首次公布日期的独立UNKNOWN不抹去。

## 公共准备 PREP-01：legal/client upstream-legal-ref 法规库视图提取件（2026-12-09）

- `legal/client/law-library-view.js` = 本机安装 upstream-legal-ref 桌面客户端 renderer bundle 的 AST 闭包提取件**逐字节照搬**（54,825 字节，`diff` 逐字节等值实测）。根符号 `mk` 导出为 `LawLibraryView`，28 个 binding 闭包整体，业务零改写。
- 提取登记：`legal/client/law-library-view.js.source.json`（originalFormatted=补读源码/upstream-legal-ref-renderer-readable.js，external=react/react-jsx-runtime，bindings 明细在档）；提取工具=方案目录 `.work/extract_upstream-legal-ref_view.cjs`；提取后真 React SSR 等值探针 `补读源码/upstream-legal-ref-law-view-probe.json` passed=true。
- 来源为闭源桌面应用观察件：无 LICENSE/NOTICE/AUTHOR 原件可迁，`legal/client/` 不设 LICENSE.txt，不标任何宽许可；来源与后续接线（K0074 lawApi / P05-W05 CSS 作用域 / A1092 控制台工具栏）逐条见 `legal/client/SOURCE.md`。
- `legal/client/legal-client.js` 本仓新写（PREP-01 源入口）；产物 `legal/client/index.js` 只由 `packaging/scripts/build-dsh-client.mjs` 生成（模块 ID `@juscite/dsh-legal/client`），不手改。

## docs 包 P01-W11（LibreOffice 检测下载引导与模板 stage 准入通道，2026-12-09；来源=stale-rules-ref copy_adapt）

- 来源仓库：`juscite-stale-rules-ref-261205-v0.3.24`（竞品情报取证副本，只读）——**无许可文件
  （未授予复制权，NONE）**，仓库根与被复制目录均无 LICENSE/NOTICE/AUTHOR 原件可迁
  （实查 2026-12-09），不设 LICENSE.txt、不标任何宽许可；取材方式=业主 2026-12-08
  钉的「来源只有一家：原件照搬，施工完成后主审逐文件 review 并优化」。原文件=
  `source/out/main/index.js` 两段：LibreOffice 候选枚举与 --version 探测段
  :25122-25345（A0597 来源逐件锚 :25360=detectLibreOffice）；模板 stage 状态机段
  （A0603 来源逐件锚 :2050=SKILL_TEMPLATE_STAGE IPC 通道名；实现体 :2671 建表、
  :30958-31091 stageTemplate/processStagedTemplate/getStagedTemplate/
  removeStagedTemplate、:37318 commitStagedTemplate）。
- `packaging/assets-src/skills/legal_document_formatting/scripts/legacy_office_worker.py`
  （本包独占 modify）：`candidates()` 就地并入stale-rules-ref枚举算法（注册表 App Paths /
  LibreOffice UNO InstallPath ×64/32、ProgramFiles 环境目录、PATH where/which、
  C..Z 盘 LibreOffice* 扫描、darwin app-dir、linux 固定路径）+ 逐候选真跑
  `--version`（10 秒预算）记录版本串与耗时；分态 available｜available_unverified｜
  incompatible——**A0597 纠偏覆盖stale-rules-ref兜底**：探测未成功不凭路径含 LibreOffice 称
  兼容（pathLooksLikeLibreOffice 分支不搬）、超时候选不假报版本。返回 str 子类
  （cmd_convert/emit 既有 convert 流程零改动）；`main` 追加只读 `candidates`
  子命令——工单「保留 main 不动」按字面与「status 路由透传 worker 的 candidates
  结果」不可同时成立，取最小增量（convert 子命令原样 + 新增只读子命令，执行规矩
  2「清单没写到的小事按最直接的方式补上」，具名记账）。逐文件声明=文件头
  「来源登记」节 + 资产目录 `SOURCE.md`（同目录新建）。
- `plugins/dsh-engine/docs/template-staging.js`（new，本包独占）：
  `mountTemplateStaging(ctx, { db, apiRoute, json, docs, extractDocxParagraphs })`
  ——node:sqlite 同 docs 库加 `template_stagings`（工单列闭集 + file_name 列，
  get 只公开文件名/状态/限制/来源版本，不公开正文与路径）；状态机
  staged→ready｜error→committed（+discarded=被替换态）；异步解析复用
  learn_template 的 `extractDocxParagraphs` 解析链（只确认结构，正文不落库）；
  commit 显式采纳经 `docs.learnFromDocx` 写 `doc_templates` 并带 source_revision；
  remove 删行删临时文件（committed 拒删）；DB 写失败具名
  「模板暂存数据库写入失败」直抛（stale-rules-ref updateCurrentStagedTemplate 空 catch 不搬，
  工单明定）；generation 过滤=晚回任务按 id+generation+status='staged' 条件回写，
  同会话替换时旧行标 discarded、临时文件即删，晚回不回写新 slot；重启自愈=无主
  staged 行标 PARSE_INTERRUPTED 可重试（stale-rules-ref getStagedTemplate 同语义）。云
  contract 规则不搬（docs 模板域无对应概念；格式契约兜底=不等 DOCX 版式验证，
  由 learnFromDocx 确定性解析承担，工单 A0603 备注）。Electron/AppSettings/
  session/DAO 层零搬运。工单签名五键中 defineTool 未消费（本包无模型工具面，
  工坊聊天消费属 P12-W03 下游）；另注入 extractDocxParagraphs 一键（避免与
  index.js 循环 import，apply 内已在作用域），具名记账。
- `plugins/dsh-engine/docs/index.js`（共享 modify，只动 apply 内两处）：import+
  mountDocx 之后 `mountTemplateStaging` 接线，工单点名路由
  `/api/juscite-docs/templates/stage｜stage/{id}/retry｜stage/{id}/remove｜
  stage/{id}/commit｜libreoffice` 全部落位；路由形状偏差（具名）：「stage/{id}/…」
  按平台 G2 exact 路由惯例（闭集无路径参数，#124 批1a 先例）落地为
  `/templates/stage/retry｜remove｜commit` 动词路由、id 走 body；GET+POST 合一条
  注册（counter duplicate 判 path 不分方法）。全部新挂于 `/templates/` 前缀下
  （工单接口串共享前缀读法）。
- `plugins/dsh-engine/docs/client/docs-client.js`（共享 modify，DocsPage 追加两块）：
  ①模板 stage 区——上传入口/每行文件名+状态+限制（limits 静态文案，get 契约）/
  坏件 error_code+重试+移除按钮/ready「采纳为模板」调 commit/committed 显示
  「来源 rN」/正式模板列表（/state）证明未采纳项不出现；②LibreOffice 引导——
  /templates/libreoffice 状态驱动，缺件或 available_unverified 时显示真实
  reason +「打开官方下载页」按钮调现壳 `window.dsGui.openExternal` 固定
  https://www.libreoffice.org/（不沿 vendor OSS 地址冒官网）+「PDF 导出优先
  内置 OnlyOffice 导出」提示文案；CSS 追加 .jd-stage/.jd-office 类。构建产物
  `client/index.js` 由 `build-dsh-client.mjs` 生成（@juscite/dsh-docs/client），
  React 保持宿主 external。
- 探针：`probes/absorb-P01.suite.mjs` 末尾 P01-W11 段——合成注册表/PATH/非 C 盘
  三注入白盒直调枚举函数 + 合成 .cmd 候选真跑 worker CLI 验 available（真实
  --version 串）/available_unverified（挂起 10s 不假报）/incompatible（OpenOffice
  具名）+ rig 全链（libreoffice 状态路由透传、①stage→ready→commit→正式模板带
  来源版本、get 不公开正文、②坏件 error→retry→remove、③快速替换+未采纳不进
  正式列表、重启一致性、DROP TABLE 具名 DB 失败）+ 直驱状态机（受控解析延迟
  复现「解析完成前替换」晚回过滤+中断自愈+retry 换代次）+ convert 真链不回归。

## docs 包 P03-W01（原 DOCX 完整编辑与 Agent 实时修改侧栏，2026-12-09）

- 主体为产品仓现有在制品 `plugins/dsh-engine/docs/client/docs-client.js`（由 PREP-01 从 `client/index.js` 迁移，不重写编辑器，OnlyOffice 7.4.1 原件整包见 `docs/client/vendor/onlyoffice/SOURCE.json`）与 `plugins/dsh-engine/docs/docx.js`（Mike tracked-changes 引擎）。
- 本包三处补齐与来源登记（成员原账来源线索逐条保留）：
  - A0053：`workspace-review-ref frontend/src/app/components/assistant/EditCard.tsx:65`（保留当前原生决定，不取 DOM 突变算法）。
  - A0056：`workspace-review-ref frontend/src/app/hooks/useFetchDocxBytes.ts:14`（逻辑适配：`docs-client.js` 补模块级 `documentId:revision` 字节缓存 `fetchDocxOpen`/`invalidateDocxBytesCache`，共享在途请求、失败清在途可重试、换文书/卸载释放旧缓存、编辑器内未保存字节不被旧响应覆盖）。
  - A0071：`org-lifecycle-ref lib/org-lifecycle-ref_doc_web/router.ex:365`（沿用当前 `docx/import|open|save`，不移植有损转换）。
  - A0077：`doc-practice-ref out-tests/main/services/onlyoffice-local-server.js:1-40 + resources/onlyoffice/`（按 `DOCS-ONLYOFFICE-PRESERVE-01` 保留现 OnlyOffice 编辑器与 `docs-writing` 插槽，更新 `docs/README.md`）。
  - A0122：`workspace-review-ref backend/src/lib/docxTrackedChanges.ts:787`（沿用当前 Mike 完整库，不并列第二修改器）。
- 具体改动：`docs/docx.js` `edit()` 在 `await applyTrackedEdits` 之后、`save` 之前检查 `exec.signal?.aborted`，已取消则返回 `{ ok: true, document, revision, status: 'cancelled', changes: [], errors: [] }` 不写库不升版；`docs/client/docs-client.js` 补冲突「另存为副本」按钮、修改卡段落序号与所基于版本显示、A0056 模块级字节缓存；`docs/README.md` 更新为反映 OnlyOffice 原件编辑与 Agent 侧栏入口及复杂对象边界；`docs/client/index.js` 由 `build-dsh-client.mjs` 重新构建。

## P07-W09 壳系统面 A（IPC 白名单闸、导航守卫、工具审批与失败诊断，2026-12-09）

- **导航守卫（K0039）**：
  - 来源仓库与版本：`upstream-legal-ref`（无许可文件／未授予复制权，NONE；仓库根与被复制目录均无 LICENSE/NOTICE/AUTHOR 原件可迁，不设 LICENSE.txt、不标任何宽许可；按业主 2026-12-08「单一来源原件照搬」决定取材）。
  - 原文件路径：`source/dist-electron/navGuard.js`（`isAllowedNavigationUrl`）。
  - 目标文件与改动：`shell-source/src/main/index.ts` 内联为单处函数 `isAllowedNavigation(url, rendererRoot, devServerUrl?)`（不另拆 Helper 文件），`file://` 路径改经 `node:url` `fileURLToPath` + `path.resolve` 归一化后按 `path.sep` 边界（Windows 大小写归一）做 `rendererRoot` 目录 containment 校验，防止同名前缀绕过与 `%2e%2e`/`%2f`/`%5c` 编码越界；未传 `devServerUrl` 时非 `file://` 协议返回 `false`；并接入 `createMainWindow` 的 `will-navigate` 回调（保留既有 `setWindowOpenHandler` `shell.openExternal` 外开）。
- **IPC 发送方校验（K0037）**：本仓新写，`shell-source/src/main/ipc.ts` `ShellContext.mainWindowId` + `registerIpc` 入口在 `checkAccess` 之前校 `BrowserWindow.fromWebContents(event.sender)`、`host.id === ctx.mainWindowId`、`event.senderFrame === event.sender.mainFrame`，不符即抛 `ipc_sender_rejected: <channel>`；`shell-source/src/main/index.ts` 在 `createMainWindow` 赋 `ctx.mainWindowId = window.id`、`closed` 时清空。
- **随包验收无改动件**：`shell-source/src/main/diagnostics.ts`（K0337/K0536）、`shell-source/src/main/logs.ts`（K0419）、`runtime/src/tools/pi-tool-catalog.ts`（K0200）、`runtime/src/server/approval-gate.ts`（K0200/K0009）、`shell-source/src/preload/index.ts`（K0013）与 DSH 宿主面（K0529/U0093）均未改动，随本包在 `probes/absorb-P07.suite.mjs` `P07-W09` 段统一验收。

## P12-W01 本机技能库生命周期（ZIP 检视/授权门、覆盖原子性、隐藏/注入三态、壳导入接线，2026-12-09）

- **skills/index.js**（基线=juscite-engine fork `juscite/rc5`@2eeefb3c50 + compat 补丁
  （MIT，见上方「skills 包 compat 补丁」节）之上修改）：A0609 检视面
  （inspectPackage/inspectZip/inspectDir，inspect DTO/scriptsAuthorized/riskHints
  字段形状）按 `juscite-stale-rules-ref-261205-v0.3.24` `source/out/main/index.js:2034`
  （inspectSkillFiles/inspectSkillZip/scriptsAuthorized 符号，grep 实证）**语义转写，
  零实现复制**——该来源**无许可文件（未授予复制权，NONE）**，不设 LICENSE.txt、
  不标任何宽许可（2026-12-09 实查，同 P01-W11 登记）；A1085 allowlist/schema/
  结构检查语义来自 legal-work-methods-ref（Apache-2.0）skill-installer，落地为
  riskHints（hooks/executables/externalUrls）与脚本授权门。改动：新增
  inspectPackage + /inspect /rename /export /disable /hidden /authorize 六路由
  （K0085/A0704/A0044/A0609）；installFromZip/installFromDir 覆盖改原子（K0202：
  先写完暂存再 moveToTrash，rename 失败 restore(trashToken) 回滚）；installFromZip
  脚本授权门（x-scripts-authorized 头/body scriptsAuthorized/overwrite 显式放行）
  与 manifest 写出 {scriptsAuthorized,scripts,contentHash,version}（A0609/A1085）；
  skillView/installedEntries 暴露 scripts/scriptsAuthorized/riskHints（授权绑定
  contentHash，包变字节即失效）；ZIP 解包前段抽为 unzipSkillPackage 单一真源。
- **skills/zipWrite.mjs**（new，本包独占）：store-only ZIP 写出器 + crc32 表驱动
  （标准多项式 0xEDB88320），零新依赖（本仓 node_modules 无 fflate/jszip）；
  固定 DOS 时间戳保同输入逐字节同产出。K0085 导出 ZIP 用，导出后由现
  zip.mjs readZipEntries 回读校验。
- **skills/catalog.js**（基线=技能域搬迁承接面 2026-11-25，语义逐函数移植自
  runtime 过渡件，本仓自有）：A0044 隐藏集（.hidden.json {version:1,hidden:[]}
  独立存、setHidden tmp+renameSync 原子写、search/matchSkills 滤隐藏、load 不看
  hidden、diagnostics/summaryOf 透传 hidden 标记）；K0183 注入模式三态
  （injectionMode 读 JUSCITE_SKILL_INJECTION：on|dry|off，非法值具名抛错不静默
  回 on；resolveTurn 前置分流 dry 只记 diagnostics 不拼 instructions；
  /activation 面增 {mode} 字段）；K0279 legacy 包（只有 SKILL.md）安装时在暂存
  目录生成显式 triggers 的 skill.json（保 frontmatter id/task_id；已带清单的包
  一字节不改）；K0202 呼应（installFromPath rename 失败回滚失败时具名报错并注明
  备份路径）。
- **skills/client-source.js → skills/client.js**（产物由 build-dsh-client.mjs 生成，
  @juscite/dsh-skills/client，React 宿主 external）：面板追加隐藏 checkbox/
  查看隐藏开关/已隐藏灰条（A0044）、重命名与导出 ZIP（K0085）、脚本授权开关与
  riskHints 计数（A0609/A1085）、注入模式下拉（K0183）、「外部候选技能只作参考，
  安装一律走本机导入」说明行（A0943）；slot key 'skills-catalog' 与注册参数不动。
- **shell-source/src/main/ipc.ts**（D008/U0032）：`skill:import` 薄 handler——
  原生对话框选 ZIP/目录→先 /inspect 检视（只读）取包名→GET /state 同名先弹
  dialog.showMessageBox 确认→转现有 POST /api/juscite-skills/import（zip）或
  /install（目录）；安装业务零复制进壳；无新增常驻热装载服务（U0032 首启发现
  沿现 skillScanRoots 链验收）。
- **packaging/assets-src/skills/legal-work-methods-refwork-methods/**（new 资产目录）：legal-work-methods-ref
  （Apache-2.0）skill-installer/SKILL.md（1–505 行）与 CLAUDE.md（1–270 行）、
  skill-manager/SKILL.md（1–132 行）三份参考资产完整复制（正文零改动，仅头部
  来源注记），仓库根 Apache-2.0 LICENSE 复制为该目录 LICENSE.txt；来源登记见
  该目录 SOURCE.md（许可证义务第 4 条两处落点之一）。
- **packaging/assets-src/skills/find-skills/SKILL.md**（A0943 改写）：删除全部
  npx/bash unzip 远端安装段；流程首步改「先调 search_skills 本机已安装目录找，
  再列外部候选」；外部候选固定 {来源,版本,依赖,当前可运行性} 四字段、下载量/
  星数不作律师适用性证明；安装动作固定写「由用户在技能页显式导入，走
  POST /api/juscite-skills/install 或 /import 边界」。
- 探针：`probes/absorb-P12.suite.mjs` 末尾 `P12-W01` 段（隔离
  JUSCITE_SKILLS_DIR/JUSCITE_USER_SKILL_ROOT/JUSCITE_SKILL_ROOTS + 合成包）。




## P08-W01 schedule-links 用户级定时 LLM 任务 cron（2026-12-09；来源=upstream-doc-tools copy_adapt）

- **schedule-links/scheduled-jobs.js**（new，本包独占，**复制后适配**）：upstream-doc-tools
  （PolyForm-Noncommercial-1.0.0；许可全文随包复制为该目录 LICENSE-upstream-doc-tools.txt，
  Required Notice: Copyright (c) 2026 upstream-doc-tools Contributors；不得标成 MIT 或其他宽许可）
  `apps/desktop-upstream-doc-tools/src/main/schedule-runtime.ts`（55–694 行）＋
  `schedule-runtime-helpers.ts`（73–172 行）转写为 ESM 工厂
  `createScheduledJobsService({db,clock,transport})`（SCHEDULE-JOBS-SQL-01 fixed contract）。
  改动：持久层 AppSettings JSON→现 links.db 两表（scheduled_jobs/scheduled_job_runs，DDL 在
  index.js openScheduleLinksDatabase）；每日/cron 由母本本机 Date 算法→本机原 DSH
  @deepseek-ai/dsh-util-time 0.2.2-rc.5 Cron（IANA、resolve 只补最近一轮）；传输由 Electron
  内部私服→JUSCITE_RUNTIME_URL loopback（cases/leads.js businessRequest 纯运输段，凭据来自
  admitSession 进程闭包，只收 cookie/authorization 两头）；移除 createServer/listen、
  AppSettings、powerSaveBlocker、Electron app paths、旧全局模型 resolver 回退、reasoningEffort
  （现 turn 入口 http-server.ts 未接，不发）。30 秒 ticker＋tick 重入布尔＋per-job 在途 Set＋
  SAVEPOINT scheduled_claim 短事务（changes=1 才推进游标）＋30 分钟超时 interrupt(discard:false)
  再等真实终态；重启按 recovery 四态回查，不重发已完成结果。
- **schedule-links/vendor/@deepseek-ai/dsh-util-time/**（new 资产目录，0.2.2-rc.5 完整 package
  含 MIT LICENSE；npm 同版本已核对）：来源与传递闭包（@js-temporal/polyfill 0.5.1 ISC、
  rrule 2.8.1 BSD-3-Clause、jsbi 4.3.2 Apache-2.0、tslib 2.9.1 0BSD）逐件登记见该目录
  SOURCE.md（许可证义务第 4 条两处落点之二）。不走 dependencies 声明（宿主 stage 校验
  runtime/node_modules 闭包，runtime/package.json 不在本包点名清单；版本 pin 登记在
  package.json `dsh.vendored`）。
- **schedule-links/index.js**（modify）：openScheduleLinksDatabase 追加同库 DDL 两表两索引；
  apply 内 loopbackTransport（leads.js businessRequest 纯运输段）＋createScheduledJobsService
  实例化＋resolveSchedule 注入 scheduler 同形 list 面（GET /tasks 结构不变）＋9 条
  /scheduled-jobs/* 具名路由＋scheduled_job_list/create/update/run/cancel 五工具
  （写操作 policy:'on-request'）＋ctx.effect close（先 scheduler.close 再 db.close）。
  案件关联/提醒既有面零触碰。
- **schedule-links/client/schedule-client-source.js → client/schedule-client.js**（构建产物由
  packaging/scripts/build-dsh-client.mjs 生成，@juscite/dsh-schedule-links/client，React 宿主
  external）：PREP-01 迁源基础上追加 admit application effect（fixed contract
  client_effect_snippet：启动即 POST /scheduled-jobs/session/admit，juscite:access-changed
  重发；401/403 静默）＋ScheduledJobsTab 组件（表单 title/prompt/workspaceRoot/modelId
  （取 /v1/runtime/models catalog.entries）/mode/五种节奏，daily/cron 带 IANA timeZone 输入；
  列表列 nextRunAt/lastStatus/lastMessage/revision；行按钮暂停/启用/立即运行
  （expectedRevision+随机 clientRunId）/取消在途/复制会话 ID；结果列只显示真实
  result_summary/error_message）＋期限页顶部「期限管理/定时任务」子页签（两现页 slot key
  不动）。UI 不出现 reasoningEffort。
- **schedule-links/package.json**（modify）：files 加 scheduled-jobs.js 与 vendor；
  dsh.vendored 登记 pin 版本；依赖声明保持 ical.js/lunar-javascript/tsdav 不变。
- **shell-source/src/main/ipc.ts**（D004/D005）：put('schedule:status') / put('schedule:task:run')
  两条薄转发（现有 proxy helper，GET /scheduled-jobs/get、POST /scheduled-jobs/run，
  clientRunId='shell-'+Date.now()；返回体原样透传，不加业务逻辑）。
- **shell-source/src/shared/channels.ts**（D016）：删 'schedule:task:create-from-text' 死通道。
- **shell-source/src/preload/index.ts**（D016）：删「从文本创建定时任务」零调用包装与类型声明；
  getScheduleStatus/runScheduleTask 保留指向真实通道。
- **shell-source/src/shared/ds-gui-api.ts**（D016）：删「从文本创建定时任务」旧类型声明与
  import。
- 探针：`probes/probe-scheduled-jobs.mjs`（new，13 项：daily 漏跑只补最近一轮落 12/08、并发
  tick 100 恰 1 次 POST turn、同 clientRunId 同 run、旧 revision 409、pause 不取消在途、
  cancel-run 显式 interrupt 等真实终态、未 admit 无 run 无出站、401 清凭据 auth_paused、
  重启已完成不重发/queued 续投、failed 落真实终态、close 不谎写 cancelled、interval 锚定、
  at 一次、update 新节奏从 now 起算）；`probes/absorb-P08.suite.mjs` 末尾 P08-W01 段
  （absorbRig 真实挂载＋fake /v1/threads 端点：9 条路由、admit 形状、真实投递落
  threadId/turnId、cancel-run、软删、/tasks 注入面、links.db 同库 DDL、构建产物两页共存、
  壳四文件断言）。

## legal 包 P05-W61 法规库阅读页与法源读取（2026-12-09）

- `legal/law-reader.js`（new）：六件原函数 parseCsvLine / CsvLineAssembler（含
  countOpenQuotes）/ scanCsvRows / hitOf（含 SEARCH_FIELDS）/ cmpHit /
  readMirrorArticles，及同文件效力核心 EFFECT_CODES / SUPERSEDED_CODES /
  REPLACEMENT_UNKNOWN_REASON / resolveEffectivityFromRow / citationGateFromRow /
  findDocumentByKey / splitSearchTerms / shaSumsStats / mirrorFingerprint ——
  全部复制自本仓产品实现 `runtime/src/modules/law-library.ts`（absorb 副本基线，
  自家代码非外部来源），仅剥离 TS 类型标注、逻辑/注释逐行同源；R 侧
  /v1/juscite.law.library/* 接口不动。新补 searchLaws / listFacets /
  readLawDetailArticles（本包新写：过滤后计数、确定性游标、facets 过滤泛化、
  详情全量条文）。
- `legal/client/law-library-view.js`：PREP-01 曾逐字节照搬 upstream-legal-ref 提取件；本包
  lawApi 适配（改动点在文件头注逐条列名：mk→LawLibraryView({lawApi})、删
  upstream-legal-ref 壳耦合段（provider 清单/AI 徽章 store/titlebar 拖锚）、K0059 效力组
  差异（current 只含官方标注现行、unknown 独立组、增 expired）、文案去
  upstream-legal-ref 化、import './law-library.css'）。upstream-legal-ref 来源=本机安装 upstream-legal-ref 桌面客户端
  renderer 提取件（竞品观察件，无 LICENSE/NOTICE，不标宽许可）——同 PREP-01
  节口径。
- `legal/client/law-api.js` / `legal/client/research-library.js` /
  `legal/client/law-library.css` / `legal/client/legal-client.js` 追加段 /
  `legal/index.js` mountLawLibrary 五路由 / `legal/package.json` files：本包
  新写（law-library.css 按 upstream-legal-ref 组件实际类名新写，upstream-legal-ref 提取件无样式表原件，
  作用域 .juscite-law-library、沿壳 CSS 变量）。
- `legal/index.js` 的 mirrorRequest：形状取 cases/leads.js businessRequest
  纯运输段（127.0.0.1 受限 + token/cookie 转发），不复制 leads 业务；镜像
  root 只经 GET /v1/juscite.law.library/mirror 取可信值，客户端不可传本地 root。
- 登记同步：`legal/client/SOURCE.md` 更新 law-library-view.js 改动行。

## skills 包 P06-W56 方法资产批量导入、workflow schema 构建期校验与 assets 运行面（2026-12-09）

- **skills/upstream/workflow-schema-ref-workflows/workflow-schema/**（new 目录，U0111）：workflow-schema-ref-workflows
  （Apache-2.0，克隆 HEAD `39a806580fc5dcfd5605e564a62a5dd98855f2ca`，2026-10-27）
  `workflow-schema/validate-workflows.py` + 三份 schema（pack/table-columns/
  workflow-metadata.schema.yaml）+ `tabular-review-instructions.md` 零改动逐字节复制
  （diff 逐位核验）；随件补 `workflow_validation.py`（validate-workflows.py 第 9 行
  `from workflow_validation import …` 为硬导入依赖，施工单随件清单未点名，按最直接方式补齐）；
  原目录无 LICENSE/NOTICE → 仓库根 LICENSE 全文复制为 LICENSE.txt、NOTICE.txt 保留；
  目录登记见该目录 SOURCE.md。**不进 runtime 常驻、不加每次模型调用验证中间件**；
  `generate-tabular-skills.py` 不复制（会改写原 SKILL，不纳入产品脚本）。
- **skills/assets.js**（new，U0077）：mike（MIT，**只引用形状不复制**）
  `backend/src/modules/chat/engine/tools/toolDispatcher.ts:360 runToolCalls` 的
  run_playbook 分支取 prompt/validator/稳定 ID 形状（模型只回 JSON findings/question/
  refused 三态、finding 逐条校验回原段、每次尝试稳定 clientRequestId）；调度器本体不搬。
  Pi 真实回合 = cases/contract-reviews.js execute 样式（thread→turn→轮询
  assistant_text、500ms 轮询、10 分钟上限）；businessRequest 纯运输段按 DSH-REAL-01
  「只取 cases/leads.js 的 businessRequest 纯运输段，不复制 leads 业务」在本插件内自带
  （宿主 stage 只复制插件目录，跨插件目录 import 在 staged 副本不可解析，docs/tools.js
  runtimePost 同先例）。U0077 改口：原截 150000 一律改「超限显式拆批」（每批带批次号
  与全量分母、按批合并、失败批可重试，不静默丢尾）；追问无 options 不默认加 Continue
  （assetQuestion：text/file 种类 options=[]，choice 必须自带 options，批准需显式回复）；
  两次坏结构明确失败保原稿不产半成品；材料一律不可信数据围栏注入（spotlight 只防围栏
  混淆不是可信输入授权）；不写文书事实/主档（零 docs/workspace 依赖）；记忆 curator
  不自研（归 P15 现成库）。本文件为**本仓新写**（形状引用，非逐字复制）→ MIT，
  无第三方代码复制面。
- **skills/index.js**：头部 import mountSkillsAssets；apply() 在 skill_* 七工具注册之后
  加 `mountSkillsAssets(ctx, { catalog })` 一行 + 3 行注释（catalog = 本文件 catalog()
  同一目录面）；其余不动。
- **skills/package.json**：files 加 `upstream/`、`assets.js`；scripts 加
  `check:workflows`（构建/导入前四步：metaschema/frontmatter/columns/pack）；
  devDependencies 声明 check-jsonschema 0.40.0（PyPI 实时版本）/PyYAML 6.0.3（随产品
  pip-wheels）/jsonschema 4.26.0（随产品 pip-wheels），经现 Office Python 环境定位，
  不要求终端用户 pip。插件自身代码仍 MIT；upstream/ 复制件随包自带 Apache-2.0
  LICENSE.txt/NOTICE.txt/SOURCE.md（workspace/vendor/unpdf「自带 LICENSE 随包保留」
  同款模式），对外发布披露随 packaging 生成面走。
- **packaging/assets-src/skills/**（U0098 批量导入，32 顶层目录/141 个 SKILL.md 工作流目录）：
  mike-workflows（MIT，HEAD `20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1`）26 目录 +
  workflow-schema-ref-workflows（Apache-2.0）assistant-workflows 5 + tabular-review-workflows 1，
  整目录逐字节复制（SKILL.md + references/ + templates/ + assets/ 全保，原 frontmatter
  version/author/license/source-revision 未改）；排除清单（已由其他包各自复制接线）：
  extract-key-terms、obligation-tracking、cp-checklist-draft、eu-gdpr-pack 内
  gdpr-records-of-processing；施工单排除清单另两目（due_diligence/references 三件、
  transaction_workflows/references/entity-compliance.md）在两源仓不存在，无可排除对象；
  两仓同名目录 compare-documents/draft-from-template/proofread 同名同用途不重复注册，
  取 workflow-schema-ref 变体（同内容 + source-provenance frontmatter 更全）；六件 pack.yaml 不导入
  产品资产面，原文入各 pack 目录 SOURCE.md 备案；每目录按许可义务补 LICENSE.txt
  （workflow-schema-ref 另 NOTICE.txt）与 SOURCE.md 登记文件。资产逐目录登记=各自 SOURCE.md
  （随包资产口径），上游缺件（german-liquidity-planning-pack 两 SKILL.md 引用
  references/quellenhygiene.md、references/zitierweise.md 源仓即无）照搬未补造，
  已在该 pack SOURCE.md 与包回传记录。方法资产本身不触发签章/递交。
- **packaging/scripts/workflow-sources/**（new 目录，U0102）：workflow-schema-ref-workflows
  `workflow-schema/validate-workflows.py` + `workflow_validation.py` +
  `test_workflow_validation.py`（原 7 项 unittest 与非法 XML 内联反例随之保留）零改动
  逐字节复制 + LICENSE.txt/NOTICE.txt + SOURCE.md；只按本次所用子集开发检查使用；
  JSON-Schema 实例校验（错 publisher 类型/maxLength）依赖 CI check-jsonschema 四步，
  本机未安装即未跑，不写已跑。来源登记见该目录 SOURCE.md。
- 探针：`probes/absorb-P06.suite.mjs` 末尾 P06-W56 段（absorbRig 真实挂载 skills +
  fake /v1/threads 假 transport：拆批/坏结构两连发/追问种类/缺材料不默认同意/取消可重试/
  幂等/不重复注册排除清单；schema 四步用合成布局目录实跑原 validator）。

## P12-W02（2026-12-09）Mike 工作流资产工具链登记

- **skills/vendor/js-yaml/**（new）：js-yaml 4.1.0 完整 vendored 包（MIT，自带 LICENSE
  随包保留；版本真源 vendor/js-yaml/package.json）。取 vendor 相对导入一支（施工单
  两种取法按打包环境二选一）：bridge 锁定宿主闭包不容「声明未解析」依赖，故
  package.json 不新增 dependencies 项，index.js 以 `./vendor/js-yaml/dist/js-yaml.mjs`
  相对导入（该包 exports 的 import 条件入口）。对外发布披露随 packaging 生成面走。
- **skills/index.js**（A0647/A0649/A0651 之上薄加）：新增模块级 validateMikeMetadata
  （js-yaml 解析 SKILL.md frontmatter 完整 YAML，按 workflow-metadata.schema.yaml
  逐条校验：三同/semver/全字符串/mike-type 按目录/availability system 拒导+pack 强制
  add-on/破坏性改名须显式 alias）；installInput dir 分支 installFromDir 前校验、
  installFromZip 解包后落盘前校验；通过包把 source_version（semver 原串）与
  availability 透传 manifest.json；skillView/SKILL_VIEW_SCHEMA 增可选
  sourceVersion/availability。校验规则来源=mike-workflows（MIT）
  workflow-metadata.schema.yaml + validate-workflows.py display_slug/身份规则
  （母本克隆 HEAD `20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1`）；运行时 schema 真源读
  skills/upstream/workflow-schema-ref-workflows/workflow-schema/workflow-metadata.schema.yaml
  （P06-W56/U0111 在档副本，与 mike 件校验字段逐字一致，仅品牌措辞异）。
- **skills/catalog.js**：新增 readInstallManifest（读安装面包根 manifest.json）；
  loadSkillPackage 两分支透传 sourceVersion/availability/scripts（缺省 undefined
  不造默认值）；summaryOf 增 sourceVersion/availability。readSupplementalManifest
  不动；assets 数组继续走现 assertInsideSkillRoot。
- **skills/package.json**：files 追加 `zipWrite.mjs`（P12-W01 产物）与 `vendor/`
  （js-yaml vendored 目录）。
- **packaging/scripts/workflow-schema/**（new 目录，A0646/G028/A0649/A0651/A0652）：
  mike-workflows（MIT，HEAD `20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1`）
  workflow-schema 六件复制适配（generate-tabular-skills.py 三处适配/workflow_validation.py
  补 DEFAULT_ROOT+main 与 ZIP 文案边界/validate-workflow-assets.py 取母本 6 regex/
  schema+canonical+test 逐字）+ LICENSE.txt（= 仓库根 LICENSE 全文）+ SOURCE.md；
  登记详见该目录 SOURCE.md。pack 随包：packaging/assets-src/skills/packs/ 下
  legal-verification-pack 与 china-pipl-pack 整目录复制（成员原件已带
  mike-availability: add-on，未加第二拼写键），各自 SOURCE.md 登记。
- 探针：`probes/absorb-P12.suite.mjs` 末尾 P12-W02 段（rig 隔离树合成夹具：再生幂等/
  坏件具名/Notes 保留/workflow-schema-ref 同脚本/lint 六规则/DOCX 对账/导入边界逐项具名拒绝/
  manifest 原串透传/破坏性改名守卫；不用真实模型）。

## docs 包 P01-W10 双引擎 OCR+LDIR 解析管线与 Docling JSON 全要素导入（2026-12-09）

- **docs/upstream/contextgem/docling.py**（new，A1179）：contextgem 1.7.0
  （Apache-2.0，20261206_克隆）`contextgem/internal/converters/docling.py`
  1683 行复制后适配——仅把 5 个 ContextGem 内部 import（`_Image`/`_Paragraph`/
  `logger`/`_publicize`/`_is_text_content_empty`）换成本文件内 stdlib dataclass
  （`Sentence`/`Paragraph`/`Image`；`Paragraph._make_sentence` 保留源页码/上下文
  继承与 custom_data deepcopy）、`logging.getLogger`、构造替身、源同语义判空
  （`_RE_CONTROL_CHARS_ALL` 正则照源）；类名 `_Paragraph`→`Paragraph`、
  `_Image`→`Image` 全文对应改名。标题层级/列表编号/表格多级列头与合并单元格
  去重/富单元格/图片/checkbox/field/key-value 有向图/TrackSource/prov
  bbox+coord_origin/缺图原因逻辑全部保留；不搬 Document/LLM/Pydantic 框架。
  原目录无 LICENSE/NOTICE → 仓库根 LICENSE 全文复制为该目录 LICENSE.txt；
  目录登记见 `docs/upstream/contextgem/SOURCE.md`。**许可义务**：该复制件与
  由其改成的文件按 Apache-2.0 保持，不标 MIT。
- **docs/upstream/contextgem/requirements-docling.txt**（new）：仅 docling-import
  可选入口的依赖清单，取源 uv.lock 1177–1194 行 `docling-core==2.108.0` 及传递
  依赖逐项核对；不引入 ContextGem 整框架/AIOLimiter/LiteLLM/OpenAI 新核。
- 调用链：`review-worker.py` 新 operation `docling-import`/`sat-segment` 分支
  （`importlib.util.spec_from_file_location` 按文件路径加载，避开 pip `docling`
  包撞名；仅这两分支 lazy import 私有原模块，write/read/verify/compare 路径
  一字未动）；`tools.js executeDocsReview` 加 `controlRoot` 受控目录白名单
  （docling-import/sat-segment 的 path 必须在 ocr-jobs 内）；未装 docling-core
  时仅该入口具名不可用（源 `_check_docling_core` 原样触发）。
- 其余接线（本仓代码，MIT）：`ocr-pipeline.js`/`ocr-pipeline-worker.py`（本包
  新写，不复制外部识别算法，import 在库 assets-src 的 ocr_agent/document 包）、
  `docs/index.js`（挂载 + doclingImport/doclingSegment + /ocr/docling-import|
  sat-segment 路由）、`docs/package.json`（files + pi-schema 1.7.0 显式声明）、
  `docs/client/docs-client.js`（OCR 管线区与 Docling 导入动作，客户端源追加）。
- 在库资产改动（packaging/assets-src，MIT 正本树）：`ocr_agent.py` main 三处
  （PDF/OOXML/纯文本显式分派禁 read_text 二进制、batch all/any 汇总、report
  实际 parser/engine 与降级缺口）、`document/pipeline.py`（空产物 failed、
  needs_review、report 补 status/parser/downgrade）、`document/ldir/builder.py`
  （text-only 无坐标一页块、bbox 省略而非 []）——改动文件头未加外部来源声明
  （本仓自有在库资产，无外部复制面）。

## docs 包 P01-W12（DOC/DOCX 转换副本与 PDF 导出，2026-12-09；来源=workspace-review-ref 原件照搬 copy_adapt）

- 来源仓库：`workspace-review-ref @ c49b6d09c28b374b915fd0753b74d3d6b6b69caf`（竞品情报取证副本
  20261206_克隆，只读）——**AGPL-3.0**（仓库根 LICENSE 实读确认）。取材方式=业主
  2026-12-08 钉的「来源只有一家：原件照搬，施工完成后主审逐文件 review 并优化」。
  本包只取该仓 `backend/src/lib/convert.ts` 的 `normalizeDocxZipPaths`（:23-45）
  一个闭包；原目录 backend/src/lib 无 LICENSE/NOTICE（实查），按义务把仓库根
  LICENSE 全文原样复制为 `plugins/dsh-engine/docs/upstream/workspace-review-ref/LICENSE.txt`。
  AGPL-3.0 义务照记：对外分发或联网提供服务须以同一许可公开相应源码或另获作者
  授权；本目录复制件与由其改成的文件不标 MIT 或其他宽许可。
- **plugins/dsh-engine/docs/upstream/workspace-review-ref/convert.js**（new，本包独占）：原函数
  转写 ESM（JSZip 逻辑原样保留，剥 TS 标注）；不复制原文件 SaaS 存储键
  （convertedPdfKey/storageKey）与 docxToPdf 远端转换；补充=归一后若出现同名条目
  冲突（正斜杠目标已存在或多个反斜杠条目映射同一目标），抛具名
  `zip_entry_conflict`（error.name + docsStatus 400）拒绝而不是静默覆盖条目。
  JSZip 依赖经 `docs/package.json` dependencies 声明 `jszip ^3.10.2`
  （runtime/node_modules 锁定闭包既有版本，host stage() junction 注入，
  DSH-REAL-01 四件套登记面），不装第二份 node_modules。
- **plugins/dsh-engine/docs/docx.js**（共享 modify，import/派生面）：同库新表
  `doc_renditions(document_id,revision,kind,pdf_path,status,error,engine,created_at,
  seq PK,UNIQUE(document_id,revision,kind))` + `recordRendition`（upsert，重试成功
  原行更新）/`listRenditions` 挂服务面。导入面：`.doc` 上传走现 legacy/convert
  通道（`documentSkillExecute({kind:'legacy',operation:'convert'})`，review.js 复用
  tools.js 同款出线）生成 DOCX 工作副本；.doc 二进制不交 docx.decode/OOXML 解析；
  原 DOC 来源字节另存 filesDir 并以 rendition（kind=doc-source）挂同一版本；
  无 soffice 时具名 `libreoffice_unavailable`（503）受限，不改后缀冒充。DOCX 导入
  原始上传字节不重打包（原行为保持）；仅 PDF 转换副本路径（index.js pdf-export）
  调 normalizeDocxZipPaths。`writeBlob` 加扩展名参数（默认 .docx 原样）。
- **packaging/assets-src/skills/legal_document_formatting/scripts/pdf_worker.py**
  （共享 modify，cmd_native_export/main）：按 cmd_from_docx 样式新增子命令
  `native-export`（--input DOCX --output PDF [--pdfa] [--tagged]）；直接复用同目录
  legacy_office_worker 的 candidates() 找 soffice（逐候选真跑）；执行
  `soffice --headless -env:UserInstallation=<隔离profile> --convert-to
  pdf:writer_pdf_Export:{...}`，`--pdfa`→SelectPdfVersion=2（成品名 PDF/A-2b，
  工单「1b/renderpdf」按成员卡 K0120 精确参数读取），`--tagged`→UseTaggedPDF，
  ExportBookmarks 随 pdfa；staged 原子替换到 --output 受控路径，绝不覆盖输入
  DOCX；结构化返回 status/path/engine（+bytes/pdfa/tagged）；PDF/A 不做未经组件
  验证的归档宣称；LO 缺失/失败给可操作 unsupported 不静默退普通 PDF。
  from-docx 既有 bundled 渲染路径一字未动（W09 子命令尚未入树，共享序
  W15→W09→W04→P02-W07→W12 中本包之前的都未开工，现状=PREP 基线仅 from-docx）。
- **plugins/dsh-engine/docs/tools.js**（共享 modify）：`OPERATIONS.pdf` 白名单加
  `native-export`；`missingDocumentWorkerArgs` 与入口校验要求 --input/--output
  （--pdfa/--tagged 无值开关）；document_skill_execute 描述与 operation enum 同步
  （pdf=from-docx|native-export）；原仅 juscite-reportlab-bundled converter 断言
  （deterministicPdfPayloadError）保持限于 from-docx 分支；native-export 成功按
  真实 output.status/路径/新 PDF bytes（%PDF 魔数）判断，unsupported 不当成功。
- **plugins/dsh-engine/docs/index.js**（共享 modify，apply 内三处）：import 加
  documentSkillExecute + upstream/workspace-review-ref normalizeDocxZipPaths；`mountDocx` 捕获为
  docxService；新增 `/documents/pdf-export`（POST：revision 或 draftSnapshotId=
  doc_versions 行 id、expected_revision 409、pdfa/tagged；DOCX bytes 经
  docx/open 公开读面取，仅转换副本归一反斜杠条目，exports/pdf-export 唯一临时件
  finally 清理；status=ok 且无 isError 才登记成功 rendition 并返回 download_url，
  失败行保 error 供重试，原件不因派生失败回滚）与 `/documents/renditions`
  （GET：列表 + download=1 按真实 pdf_path 取派生文件，另 format=json 供客户端
  runtimeRequest 通道 base64 回读）。路由形状偏差（具名）：工单
  「/documents/{id}/pdf-export」按平台 G2 exact 路由惯例（闭集无路径参数，
  P01-W11 同款）落地为 `/documents/pdf-export` 动词路由、id 走 body/query。
- **plugins/dsh-engine/docs/client/docs-client.js**（共享 modify）：createDocxEditor
  `save(targetExt)` 沿 client/index.js:104 原 document:save 通道支持 'PDF'（普通
  PDF=编辑器 x2t 原链，客户端直下载，不回存覆盖 DOCX）；DocsPage 加「导出 PDF」
  动作 + PDF/A-2b/tagged 复选项 +「导出归档 PDF」（同一已保存快照传 pdf-export，
  成品经 renditions format=json base64 下载并记录来源版本）；rendition 状态区
  （成功行下载真实派生文件/失败行重试入口，receive() 轮询版本变化即刷新）；
  DOC 导入入口 accept .doc，先展示转换出的工作副本提示再进主编辑器；下载当前
  选择版本的真实派生文件，失败不换只读冒充编辑。构建产物 client/index.js 由
  build-dsh-client.mjs 生成（@juscite/dsh-docs/client），React 保持宿主 external。
- **packaging/assets-src/skills/legal_document_formatting/SKILL.md**（共享
  modify_content）：PDF 段改写双路径事实——原件保真 PDF 走编辑器 OnlyOffice/x2t
  原链；正文重排 ReportLab（from-docx）只服务明确的新文稿排版；PDF/A-2b/tagged
  走 native-export（本机 LibreOffice 唯一放行面）；具名 unsupported 不静默退。
- 打包面：`node packaging/scripts/gen-assets-manifest.mjs gen`（正本树混入的
  16 个 `__pycache__` 缓存件按工具口径清除后重生成基线）→ `repair` 回填 247 件
  （含本包 pdf_worker.py/SKILL.md 与 P01-W11 起失同步的 legacy_office_worker.py、
  缺失的 review-worker.py 等）到 packaging/out/app-dir/resources/（构建产物，
  不入 git）。

## docs 包 P01-W13 材料标注（区域图像服务与跨文档结构标注集，2026-12-09；来源=OpenContracts copy_adapt）

来源：OpenContracts（MIT，20261206_克隆检出）。主项 A0371 页/region 缩放与 token 关联图规则取
`opencontractserver/utils/pdf_token_extraction.py`（`_render_pdf_page`/`_crop_region_from_rendered_page`/
`crop_image_from_pdf`）与 `llms/tools/image_tools.py`、`llms/tools/core_tools/page_images.py`；
并入差异 A0390 结构分层/解析器版本参照 `annotations/models.py`（676 行 StructuralAnnotationSet、
930 行 class Annotation）。原卡 Q4 来源线索 `config/urls.py:68`（AnnotationImagesView）未复制原文，
仅作授权入口形态参照。适配不搬：content_hash/UUID 假 hash、is_public 共享即公开、duplicate 全克隆、
Django/PG 层、catch-all 200 空假成功。来源许可 MIT；`docs/upstream/opencontracts/` 存仓库根 LICENSE
全文（LICENSE.txt）与 SOURCE.md 登记表；packaging/THIRD-PARTY-NOTICES.md 为 gen-notices.mjs 生成面不手改。

- **plugins/dsh-engine/docs/annotations-worker.py**（new，独立文件）：JSON stdin/stdout worker
  （随包 office-runtime python；pypdfium2 按 /Rotate+CropBox 视图渲染、PIL 按 OpenContracts 原
  pt→px 缩放+边界钳制规则裁剪；bbox 支持 pt 与 bbox_dpi 像素双单位；只渲染请求页）。具名分态：
  坐标/页超界 region_out_of_range、渲染失败 render_failed；返回 PNG base64+来源页尺寸/rotation/dpi。
- **plugins/dsh-engine/docs/annotations.js**（new，独立文件）：`mountAnnotations(ctx,{db,apiRoute,json,defineTool,docs})`
  —— docs 同库新表 doc_annotations（kind user|structure；结构层 UNIQUE(document_id,revision,parser_version,annotation_id)）；
  授权核验复用 docs.getDocument（撤权/不存在 403 annotation_forbidden 不出字节；错误 revision 404
  annotation_revision_not_found）；路由 /annotations/{list,create,region-image}（400 具名分态放 reason
  字段，code 遵 runtime #162 projectApiError 契约投影为 validation_error）；结构行 payload_json.attachment
  + parser_version 为跨事项只读投影键（共享不可变解析行、访问沿当前文书授权、无 duplicate 克隆）；
  工具 annotation_region_image 同授权入口。旧 revision 渲染源取 doc_versions 快照 attachment
  （docx.js readBytes 同款惯例），替换原件新解析层不复用旧页坐标；用户注独立 sidecar 行不写结构层。
- **plugins/dsh-engine/docs/index.js**（共享 modify，apply）：import mountAnnotations 并在
  mountOcrPipeline 之后挂载（接线位沿 P01-W10/W11 同款惯例）。
- **plugins/dsh-engine/docs/package.json**（共享 modify）：files 追加 annotations.js、annotations-worker.py。
- **plugins/dsh-engine/docs/client/docs-client.js**（共享 modify，DocsPage）：材料标注区——页面图
  （region-image 整页）框选保存用户注、区域图查看与来源定位（版本/页/区域/解析版本）、结构标注集
  按 parser_version 分组（共享组标注）；撤权 403 只出具名错误不出字节。构建产物 client/index.js
  由 build-dsh-client.mjs 生成（@juscite/dsh-docs/client），React 保持宿主 external。
- **plugins/dsh-engine/workspace/intake-document-worker.py**（共享 modify，main 返回结构）：OCR 文本
  主流程不动；结果 JSON 追加 pages_structure（OCRRouter pages/blocks 坐标原样透传）与 parser_version
  （`ocr-router/<profile>:<engine>:<engine_version>`，取现 router 自报版本）。
- **probes/absorb-P01.suite.mjs**（共享 modify，末段）：P01-W13 段 79 断言（合成旋转/双页尺寸中文
  PDF 与 pypdfium2 直接渲染逐像素全等、授权矩阵、两事项结构共享/用户注隔离、新旧解析层隔离、
  覆盖防护、render_failed/空列表分态、intake worker 注入 harness、产物 needle）。

## docs 包 P02-W06 文书版式与格式 worker（编号纪律/意见书九节/法院公文 profile/类案报告版式/格式归一副本/引用域刷新，2026-12-09）

来源五家综合优化成一套（research-tools-ref / case-board / workspace-review-ref / upstream-doc-ref / case-reasoning-ref；
docassemble 只引用参数语义）。主体落点=现 docx_worker.py 唯一 worker（不新增第二
OOXML/Markdown 引擎、不搬 Rust 二进制、不上 LibreOffice 主链），逐家取材登记：

- **plugins/dsh-engine/docs/upstream/doc-practice-ref/main/services/documentFormat/**（new，18 件）：
  doc-practice-ref（无许可文件 NONE，仓库根无 LICENSE 可迁）`out-tests/main/services/documentFormat/`
  九个 .shared.js 纯核 + 各自原 node:test 测试**逐字节等值复制**（`cmp` 实测，2026-12-09）；
  不搬 Electron/Drizzle 组合根（documentFormatService/pdfExportService/docConversion/
  signatureBlock/pdfFontVerification 不复制）。外部依赖面（adm-zip/@xmldom/xmldom/mammoth/docx）
  原样保引，docs 插件运行面暂不消费（登记见该目录 SOURCE.md；格式检查/归一在 worker 侧
  按等价规则移植，探针零改动断言直接 import JS 原件）。
- **packaging/assets-src/skills/legal_research/references/research-tools-ref/**（new，4 件）：research-tools-ref
  similar-cases-report-docx.md + similar-cases-report-example.md 逐字节等值复制（原文无
  强制重复询问段落，「未明确要求不出也不主动询问」纪律落 SKILL.md/worker）；仓库根
  LICENSE 实读为 **AGPL-3.0**（施工单许可表写 MIT，按记录卡「动工前核实际许可证」以
  实读为准登记，不得标宽许可）→ LICENSE.txt（仓库根 LICENSE 全文）+ NOTICE 原样随迁；
  登记见该目录 SOURCE.md。
- **packaging/assets-src/skills/legal_document_formatting/scripts/docx_worker.py**（共享
  modify，PROFILES/apply_profile/build_parser + 六新子命令）：A0059 编号模式（workspace-review-ref
  chatTools.ts:108-113 纪律移植，AGPL-3.0）/`<!-- pagebreak -->` 真实分页/表格补空具名报告；
  A0060 legal-opinion profile+子命令（case-reasoning-ref legal_opinion.py，NONE；九节/缺节具名/不截断/
  引用字面保护）；A0421 case-collab-ref-filing profile+子命令（case-collab-ref docx_filing.rs，
  PolyForm-NC：Role 尺寸/A4 四边 2.54cm/HeaderInputs 页眉/PAGE+NUMPAGES 真实域/updateFields/
  filing 叠加去圆点去分隔；只导出新文稿）；A0400 research-tools-ref-report profile（research-tools-ref 版式表 1:1，
  AGPL-3.0：GB/T 版心/固定 28pt 行距/奇偶页码/摘引楷体/表头黑体）；A0992 format-audit/
  format-normalize（doc-practice-ref 九文件等价移植：六档数值 1:1/审计 findings/归一六步+护栏跳过/
  四类伪清理+编号挂接/写盘前零改动断言，只证文本检查范围）；A0160 word-to-markdown
  （docassemble pandoc.py 直转参数 `markdown_phpextra`/60s 超时/缺件具名
  dependency_unavailable）。逐文件细目见 `packaging/assets-src/skills/legal_document_formatting/SOURCE.md`
  「P02-W06 改动段」。
- **packaging/assets-src/skills/legal_document_formatting/scripts/skill_runner.py**（共享
  modify，ensure_runtime 邻接段）：`ensure_pandoc()` 打包 Pandoc 探测（office-runtime/pandoc
  受控目录 > JUSCITE_PANDOC > PATH；缺失/非零退出具名 dependency_unavailable 不产假成功）；
  `dispatch` 对 `docx word-to-markdown` 注入 JUSCITE_PANDOC。
- **packaging/assets-src/skills/legal_document_formatting/SKILL.md**（共享 modify）：编号模式/
  显式签名分页说明（模型不再手写编号前缀；文字编号只是生成时序号，Word 原生编号可用
  OnlyOffice 工具明确转换）、legal-opinion（质量分不显示为法律结论已核验）、case-collab-ref-filing
  （仅明示叠加/字体缺失展示替代）、research-tools-ref-report（未请求 DOCX 不主动制造产物）、
  format-audit/normalize（原件不覆盖/未选 cleanup 拒绝输出/零改动断言范围）、word-to-markdown
  （学习的派生读面，与原件更新分别进行）六节 + 子命令/profile 清单同步。
- **plugins/dsh-engine/docs/tools.js**（共享 modify，OPERATIONS/missingDocumentWorkerArgs）：
  docx 白名单与必需参数守卫开放五个新派生操作（legal-opinion/case-collab-ref-filing/format-audit/
  format-normalize/word-to-markdown；仍同唯一工具名，接线依据=施工单 A0160「走 tools.js 同
  worker 操作」+ A0160/A0992 记录卡 target_details「开放现 worker 派生转换操作」）。
- **plugins/dsh-engine/docs/index.js**（共享 modify，apiRoute）：/documents/format-audit、
  /documents/format-normalize、/documents/word-to-markdown 三条 exact 路由（走
  documentSkillExecute 同 worker 操作；expected_revision 409；审计只读、归一出新副本原件不
  覆盖返回改变字段清单；MD 派生读面不覆盖 DOCX；A0400/A0421 选定版式与可信署名数据经
  args 显式传入）。
- **plugins/dsh-engine/docs/client/docs-client.js**（共享 modify，模块级单函数）：
  `updateDocumentFields({editor,save})`——native asc_UpdateFields(false)（asc_* 同
  nativeApi 调用面，client/index.js decide 同款）成功后走现 save（expectedRevision CAS 由
  调用方传入的 DocsPage 既有 save 承担）；dirty 按编辑稿快照或成功保存 revision 标记；
  只新增此函数。
- **plugins/dsh-engine/docs/package.json**（共享 modify，files）：追加
  `upstream/doc-practice-ref/main/services/documentFormat` 显式条目（upstream 整目录既有条目保留）；
  research-tools-ref reference 资产物理位于 packaging/assets-src（gen-assets-manifest 全树扫描随包分发，
  非 docs npm 包 files 语义可达路径，不在 files 登记——施工单该行按资产面落实）。

## P02-W13 合规分诊与事件应对族（2026-12-09；mike-workflows 取材，MIT）

- **packaging/assets-src/skills/{pipl-cross-border-triage,pipl-impact-assessment,pipl-incident-notification,pipl-individual-rights-requests,gdpr-breach-notification,gdpr-data-subject-requests,gdpr-dpia,eu-ai-act-triage,nis2-compliance-triage}/SKILL.md**（9 件 new，copy_original_asset）：
  来源仓 mike-workflows（MIT）HEAD `20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1`，原路径
  `assistant-workflows/china-pipl-pack/*`、`eu-gdpr-pack/*`、`eu-ai-governance-pack/*`（逐件
  对应见各目录 SOURCE.md）。全文逐字复制（frontmatter/来源/司法辖区/免责声明全保）；
  原文未点名外部工具/上传平台，无工具转接段可改，故零改动（逐字 diff 实测 SAME）。
  每目录另置 LICENSE.txt（= mike-workflows 仓库根 LICENSE 全文）与 SOURCE.md（登记非上游内容）。
  既有 `china-pipl-pack/` 等整包资产目录系 P06-W56 批量导入产物，本包未触碰。
- **plugins/dsh-engine/cases/compliance.js**（new，本仓新写）：合规事项模块。存现 cases
  registry 同一 node:sqlite 物理库（`registry.cases.db`），表 compliance_matters（case_id/
  framework/facts_json/draft_json/citations_json/decision_json/source_revision/created_by/
  revision(CAS)/created_at/updated_at）；九方法具名字段沿施工单记录卡；更新走 CAS
  （expectedRevision，冲突 409 revision_conflict）；缺关键事实记 gap、结论字段缺关键事实
  具名拒绝（缺口卡而非结论）；decision 带 [TO VERIFY] 时禁止终态（已决定/已外发 fail-closed）；
  GDPR 72h 时钟（自 awareness 起算）与一个月期限（Reg (EEC) No 1182/71 日历月）服务端
  确定性计算留依据；导出只产数据 JSON 不产 DOCX（文书归 docs）；外发沿现 cases/mail
  确认/队列行为，本模块不发送（P14-W56 未就绪降级路：只生成草稿不发送）。
- **plugins/dsh-engine/cases/index.js**（共享 modify，apply）：现挂载面后追加
  `mountCompliance(ctx, createComplianceService({ cases: registry.cases }))`——HTTP 面
  GET/POST /api/juscite-cases/compliance/matters、/matters/update、/matters/item、
  /matters/export、/methods（同现 connection.fetch.register 认证路由面）+ 工具
  compliance_matter_update（defineTool→ctx.tools.register）；mail.js 未改。
- **plugins/dsh-engine/cases/client/cases-client-source.js**（共享 modify，CompliancePanel）：
  非诉页详情区追加合规子面板（按框架 PIPL/GDPR/EU AI Act/NIS2 列事项、新建向导按方法
  逐步问事实、缺口卡、每字段法源引用与 TO VERIFY 旗、人工核销分已决定/已外发两步确认、
  导出事项数据 JSON）；React 宿主 external、单 factory 不变；既有组件零改动。
- **plugins/dsh-engine/cases/package.json**（共享 modify，files）：追加 compliance.js。

## P02-W14 非诉项目方法族（2026-12-09；legal-work-methods-ref 取材，Apache-2.0）

- **packaging/assets-src/skills/transaction_workflows/references/integration-management.md**（new，copy_adapt）：
  来源仓 legal-work-methods-ref（Apache-2.0）仓锚 `4a6c651889c97cc9140580363c73e0eb17379c2b`，原路径
  `corporate-legal/skills/integration-management/SKILL.md`（A0098）。方法全文保留，仅改两处：
  ① tracker workplan day_1 原模板 `target_date: "[close_date + 7 days]"` 把 Day1 阶段名与建议
  偏移混淆，改为 day_1 取 close_date 本身并注明 Day1/30/90/180 均为可编辑建议计划日期
  （法定/购约硬期限取 PA 原文进 deadline+deadline_basis，不从阶段名自动推算）；② Formula
  injection defense 节改为指向本产品现成 csv_export_guard 纯函数
  （plugins/dsh-engine/legal/tabular-export-guard.mjs，OWASP CSV Injection 口径 + RFC4180），
  原手工规则保留为绕开 guard 的兜底。references/ 目录另置 LICENSE.txt（= 仓库根 LICENSE
  全文，原 skill 目录无 LICENSE 原件）与 SOURCE.md。
- **packaging/assets-src/skills/contract-domain-labor/references/{internal-investigation,international-expansion}.md**（2 件 new，copy_adapt）：
  同仓同锚；internal-investigation ← `employment-legal/skills/internal-investigation/SKILL.md`
  （A0332，frontmatter 后加 Juscite 适配注记：名词映射 cases registry/证据库稳定来源行/docs
  出件 + Upjohn/Weingarten/Garrity 仅美国法域研究问题，其余全文逐字保留）；
  international-expansion ← `employment-legal/skills/international-expansion/SKILL.md`
  （A0334，Step 5 tracker open_items 补显式 depends_on 字段说明——原 schema 缺依赖字段具名
  补齐，其余全文逐字保留）。LICENSE.txt/SOURCE.md 同上。
- **packaging/assets-src/skills/due_diligence/references/material-contract-schedule.md**（new，copy_adapt）：
  同仓同锚，← `corporate-legal/skills/material-contract-schedule/SKILL.md`（A0375）；Step 3
  数据表 VDR reference 行加稳定来源行适配注记（documentId+revision 逐条回原件），其余全文
  逐字保留。LICENSE.txt/SOURCE.md 同上。
- **packaging/assets-src/skills/compliance_review/references/dsar-response.md**（new，copy_adapt）：
  同仓同锚，← `privacy-legal/skills/dsar-response/SKILL.md`（A0337）；Step 2 身份核验段原句
  `This pauses the clock (arguably)`（默认停钟暗示）与 Step 5a Clock-start rule 矛盾，改写为
  与 Clock-start rule 一致（不默认停钟，例外须具名法源），其余全文逐字保留；本仓不引入
  默认 US 45 天期限（法定时限按法域规则具名登记）。LICENSE.txt/SOURCE.md 同上。
- **plugins/dsh-engine/cases/contracts.js**（new，本仓新写；A0098+A0375 共用）：交易/披露模块。
  存现 cases registry 同一 node:sqlite 物理库（registry.cases.db），表 contract_deals /
  pa_definitions(obligation,consent,transfer_mechanism,material_prong 四类 JSON，PA 变化新行
  插入旧行 superseded=1——旧清单可回旧定义) / post_closing_items(phase+硬期限 deadline_basis
  +建议计划 planned_on 分开；服务端无任何 close_date+N 暗改路径) / deal_consents(Required
  硬日期必填 / Desired 无 PA 期限) / deal_contracts(assignment_mechanism 五闭集；silent 须
  mechanism_note 且 basis_pending=1 待核；缺原文 not_reviewed；重复导入同键 merge 不重复行)
  / contract_prongs(yes/no/unknown+触发理由+证据；unread/oral/side-letter 保 pending 待核；
  UNIQUE(contract_id,prong))；更新全走稳定 ID+CAS（expectedRevision，409 revision_conflict）；
  postClosingUpdate 只产候选（稳定 ID 精确匹配，相似名称→ambiguous 带建议须消歧），
  postClosingConfirm 逐条确认落库；scheduleGenerate 外发 schedule 与内部 consent overlay
  分成品同源同版本（同 definition id），外发版无内部评估；CSV 导出 import 现纯函数
  csvFormulaGuard（legal/tabular-export-guard.mjs，单源不散写）+ RFC4180 引号化，金额整数分
  字符串不落浮点；路由 /api/juscite-cases/deals* + 工具 deal_post_closing_update。
- **plugins/dsh-engine/cases/investigations.js**（new，本仓新写；A0332）：调查模块。表
  investigations(attorney_directed 记事实、privilege_status 恒 pending_review) /
  investigation_entries(entry_type 四闭集、source_id+revision 稳定溯源、contradicts_entry/
  corroborates_entry、pull_criterion) / investigation_documents(逐件 readable/failed/surfaced/
  reviewed-no-significance，failed 不计已审分母) / investigation_gaps；关键词扫描只产候选
  （每条带文档 ID）；memoGenerate 按问题归纳证据/陈述/认定/律师分析（SD02 分型）、矛盾
  并列、增量按 entry revision（不只日期）列 affectedSections、证明标准具名待核不固定
  preponderance；audienceVersion HR/管理层/外部律师三档信息范围，外发版隐藏内部 entry ID
  但 manifest 可逆映射随产物保存；路由 /api/juscite-cases/investigations* + 工具
  investigation_entry_add；正式答复只起草不自动送出。
- **plugins/dsh-engine/cases/data-rights.js**（new，本仓新写；A0337）：DSAR 模块。表
  data_requests(receivedAt 必填时钟起点、rights 组合、identity_status/method（logged-in/
  email-match 只是线索）、法定时限规则须具名法源（不设默认 US 期限）、internal SLA、姓名
  不进标题) / data_request_systems(pending/queried/unreachable/no-data + receipt_state
  confirmed/bounced/unknown——只有真实 SMTP 事实才改) / data_request_exemptions(proposed→
  decided 状态机、decided 须 decided_by、历史保留)；双权利组合出 linked subtasks（副本类
  先行）；letterDraft 三成品只产数据零网络：确认信按 clock-start（身份核验不默认停钟）、
  实质答复按系统登记聚合（未接通/待查如实列明，不宣称全部已查/已删除；身份未确认不附
  主体数据；proposed 豁免不出外发信）、豁免分析内部成品含内部风险/模型核对注；草稿由
  客户端复用现 mail /drafts/save，发送走现邮件确认流；路由 /api/juscite-cases/data-requests*
  + 工具 data_request_letter_draft。
- **plugins/dsh-engine/cases/nonlit.js**（共享 modify，mountNonlit）：现事项路由后追加扩张
  子记录组（A0334）：表 nonlit_expansions(country 不可变——换国家新建不覆盖旧项目；structure
  只存 EOR/entity/undecided 因素，不给 break-even) / nonlit_expansion_items(owner/due/depends_on
  稳定 ID，depends_on 为源 schema 缺失的具名补齐；blocked 由登记在案的依赖状态推导，未明示
  依赖不假关键路径)；路由 /api/juscite-cases/nonlit/expansions*（items 更新须按稳定 ID；
  briefing 逐问登记；items/reply 回收答复并按 mark_done 核销解锁下游）；复用现 mountNonlit
  认证与 DB 入参，不另建项目核。
- **plugins/dsh-engine/cases/index.js**（共享 modify，apply）：现挂载面后追加
  mountContracts/mountInvestigations/mountDataRights（均传 registry.cases 同一 db）——HTTP 面
  /api/juscite-cases/deals*、/investigations*、/data-requests*（扩张组在 nonlit 挂载内）；
  工具 deal_post_closing_update / investigation_entry_add / data_request_letter_draft。
- **plugins/dsh-engine/cases/client/cases-client-source.js**（共享 modify）：非诉页详情区追加
  五个子面板（PostClosingPanel：计划/同意/转让分层表+上传更新候选逐条确认+CSV 守卫导出；
  DisclosureSchedulePanel：逐 prong/unknown 与内外两版预览；InvestigationPanel：覆盖分母/
  关键词候选/memo 矛盾并列/三档受众；ExpansionPanel：一事一 owner 表+简报+答复核销；
  DataRequestPanel：双信预览+系统覆盖+豁免决定+草稿存现 mail 草稿箱不发送）；React 宿主
  external、单 factory 不变；既有组件零改动；cases-client.js 只由 build-dsh-client.mjs 生成。
- **plugins/dsh-engine/cases/package.json**（共享 modify，files）：追加 contracts.js、
  investigations.js、data-rights.js。

## P02-W57 对话工具件（create_text_card 只读复制卡 + ask_inputs 四型结构化提问，2026-12-09）

- 来源仓：mike（MIT，识别于包根 package.json license 面认读；本包只引用工具
  schema/normalizer 与控件行为，不搬其模型核——施工单第二节取材边界）
- 来源文件（只读参照，未复制任何文件进本仓）：
  - `mike/backend/src/modules/chat/engine/tools/textCard.ts:4-30`（TEXT_CARD_TOOL
    schema 边界：title≤200/text≤100000、textCardEvent 归一）→ A0626
  - `mike/backend/src/modules/chat/engine/tools/toolSchemas.ts:216-298`（ask_inputs
    四型 schema：choice/multi_choice/text/documents + allow_other/document_types）
    与 `tools/toolDispatcher.ts:150-259`（ask_inputs 归一：空 options 兜底
    Continue、document_types trim≤300×8）→ A0634
  - `mike/frontend/src/app/components/assistant/AskInputPopup.tsx`（逐题 Skip/
    Confirm、多选含 Other、documents 选择器、一次提交防重的控件行为）→ A0634
- 本仓落点（modify_existing，未逐字复制，schema/边界与行为对齐上列来源）：
  - `runtime/src/tools/juscite-gui-tools.ts`：新增 create_text_card 工具
    （schema 沿原边界、call_id=稳定 card ID、结果走现 tool_result 持久化）；
    user_input/request_user_input 两别名 schema 加可选 kind/accept（四型）。
  - `runtime/src/server/user-input-gate.ts`：normalizeUserInputQuestions 按
    kind 归一四型（缺 kind 归 text/choice 兜 legacy）；parseUserInputResolveBody
    支持 values 多选数组、attachments（attachmentID 必填，仅 filename 拒绝）、
    skipped 列表与重复 question ID 入口拒绝；UserInputGate.resolve 为 skip 题
    补 "[skipped]" 具名占位（门状态/取消/回合归属语义不变）。
  - `shell-source/src/renderer/src/agent/juscite-mapper.ts`：问题块 questions
    透传 kind/accept、块 meta 透传 attachments/skipped；create_text_card 卡面
    （card_id/title/text）上 meta.textCard。
  - `shell-source/src/renderer/src/components/chat/message-timeline-bubbles.tsx`：
    TextCardEntry 纯文本卡（换行原样、复制取原始字节、不执行 HTML）；UserInputBubble
    按 kind 渲染多选（含 Other）/文件选择（现上传器）/文本，逐题 Skip，一次提交防重。
  - 承载链小补丁（字段通道，非来源件）：runtime/src/contract/types.ts 与
    shell-side juscite-contract.ts/types.ts（questions 元素 kind/accept、item
    answers/skipped）、agent/juscite-runtime.ts + store/chat-store-types.ts +
    store/chat-store-maintenance-actions.ts（submitUserInputResponse 第三参
    skipped 透传）、locales en/zh common.json（6 个 userInput key）。
- 无 LICENSE/NOTICE 复制义务（未复制来源文件，copied=false；mike 仓 MIT）。

## workspace 包 P01-W61（语音输入族＋电子数据只读查看器，2026-12-09；来源=多来源综合：DSH voice-input＋expert-catalog-ref TTS 照搬段＋Piper 中文模型）

- 取材方式=业主 2026-12-08 定的多来源办：实际取到复制原件的为 3 家（dsh-experimental-client-ui-voice-input、juscite-expert-catalog-ref、中文朗读-Piper），综合优化成一套，不留两份重复实现。施工单来源表里的 `hermes媒体原模块-a58c96e` 经主审改口未提供语音原件（其 SOURCE.json 只含 image/video gen 子集），实际复制来源以本节为准（改口原文见施工单备注节）。
- 来源 1：`@deepseek-ai/dsh-experimental-client-ui-voice-input` 0.2.2-rc.5（npm 包，MIT；包根 LICENSE 原文随包复制为 `client/voice/LICENSE.txt`）。原路径 `src/client/`，复制施工单点名的 6 件 → `plugins/dsh-engine/workspace/client/voice/`（同包其余 8 件 PreparationCard/VoiceSetupDialog/VoiceSetupPrompt/index.ts/locales/microphone-device/mount/readiness 未搬——原 Remote/DSH primitives/locale 依赖不进本插件）：
  - `audio.ts`：逻辑逐字照搬（仅加来源头注释）；CSS module 消费面改字面量类名。
  - `failure-text.ts`：DSH locale 翻译依赖改内置中文消息表（messages 形参）；RecordingError 分类回退逻辑与原文一致。
  - `VoiceInput.tsx`：原 Remote(transcribe)/Button/Tooltip/StateDot/locale 改宿主受控 props＋素元素＋中文表；状态机 idle/requesting/recording/transcribing/feedback、abort、session 切换清理与冲突文本逐字保留；插入跨度 captureInsertion/insertText 语义与原 TokenSpan 用法一致。
  - `MicrophonePicker.tsx`：useMicrophoneDevice 可观察面改宿主受控 selected/onSelectDevice props；设备枚举、预览电平、缺设备/未授权分支与清理逻辑逐字保留；仅用户展开设备面板才取麦克风（未启用 0 次 getUserMedia）。
  - `Waveform.tsx`：CSS module 类名改 jv-waveform 字面量，其余逐字。
  - `VoiceInput.module.css`：类名 jv- 前缀字面量化（构建不跑 CSS module）；--dsw-* 令牌映射现平台 --ds-*；未随迁组件的准备/设置卡样式段删除。
- 来源 2：`juscite-expert-catalog-ref-261206-v3.0.6`（主审登记 MIT；实查 2026-12-09 仓根、runtime、source 均无 LICENSE/NOTICE 文本原件，source/package.json 无 license 字段——**义务 1 无原件可迁，不伪造 LICENSE.txt，缺口记档**；对外发布前条款掌握归业主）。原路径 `runtime/app/resources/runtime/_internal/tools/tts_tool.py`（wc -l 4640 行；主审核对行号 3032/3584 相符）→ `plugins/dsh-engine/workspace/voice/upstream/tts_tool.py`：只取原 3032–3129（_generate_piper_tts，Piper 本地合成段）与原 3584–3799（text_to_speech_tool 长文分块/顺序/音频合并段）；只改配置/密钥/输出根/设备来源与回调（provider 固定本地 Piper、显式默认 zh_CN-huayan-medium；_resolve_piper_voice_path 删首次下载分支；合并段保「不一致或失败→保留各分段有效文件、最终不超限」不变量，以同参 WAV 顺序拼接实现），不带原 AgentLoop/Hermes 语音会话循环。同目录 `tts_text_normalize.py` **逐字节原样复制**（sha256=f6448af1…fcc78 与原件全同，零改动故无来源头）。唤醒词两件（wake_word.py、hey_hermes.onnx）不搬（业主 2026-12-08 定不做，负向核对见探针）。
- 来源 3：`中文朗读-Piper`（=rhasspy/piper-voices @ b9110752e0ab85cfcf6fc4606b9a08df4c5c1c25；施工包来源表识别为**无许可文件（未授予复制权）**，照搬依据=业主自有授权或另获授权，业主 2026-12-08 掌握）→ `plugins/dsh-engine/workspace/voice/models/`：zh_CN-huayan-medium.onnx、zh_CN-huayan-medium.onnx.json、MODEL_CARD、SOURCE.json 四件原样复制（登记文件=该目录 SOURCE.md，本包新建，非上游内容）；PiperVoice.load 用绝对路径，安装包不在首次朗读时临时下载。
- 本仓新写（非复制）：`workspace/voice.js`（createVoiceService/mountVoiceRoutes：dictation 复用现 video-worker.py asr_worker——经 video/worker-client.js runAsrWorker，spawn 参数与现 transcription 链一致，withVideoContext 带本插件 video 配置使环境解析与可用性检查同源；tts 由 `workspace/voice/tts-worker.py` JSON-lines worker 驱动上游照搬段；无唤醒动作、模型或开关入口）、`workspace/voice/tts-worker.py`、`workspace/client/electronic-data-viewer.tsx`（U0366 原件只有 minified 产物无可读源码，按施工单已定规格新写：显式 sourceId/caseId/selectedTable/rows 状态＋公开 loadRows/search props＋请求代次取消＋80 行/24 列预览上限＋?? 保 0/false；同目录 electronic-data-viewer.css 本包新写）、`workspace/electronic-data.js`（mountElectronicDataRoutes：只读 CSV/XLSX/SQLite 读面，沿 A0287/A0288 接口保分页/总数/只读状态；分类候选不由本读面写，由 cases 显式采纳）。
- 壳文件改动（A1045 系统通用面）：`shell-source/src/main/index.ts` setPermissionRequestHandler——原第 556 行无条件 callback(false) 改为仅本应用可信主窗口顶层已允许来源放行 'media'(audio-only)，video/网页/嵌入页仍拒绝，permission check/request 两面一致；`shell-source/src/renderer/src/components/chat/FloatingComposer.tsx`——conversation.input.activity ownerProps 补 threadId/locked/inputActions.captureInsertion/insertText/onActiveChange 受控挂点（capture 保存草稿与选区；异步回来 thread/草稿已变化则 insertText 返回 false、pending 不覆盖不自动发送；语音逻辑不入壳）。
- `workspace/client/workspace-client.js`（共享 modify，写序末位）：import DataViewer/voice 组件；注册 `conversation.input.activity` slot（id=juscite-workspace-voice，VoiceActivity 装配 /voice/* 路由与受控插入面）；HomePage（workspace-home）增 ElectronicMaterialsPreview 材料预览卡——电子数据 source 选中即挂 DataViewer，不新 sidebar key。
- 许可义务：NONE 来源（中文朗读-Piper）不标任何宽许可；本目录各复制件不标成 MIT 或其他宽许可（义务 3）；`packaging/THIRD-PARTY-NOTICES.md` 由 gen-notices.mjs 生成不手改。

## workspace 包 P01-W01（材料解析 worker 落地与逐页原件回查，2026-12-09；来源=多来源综合：doc-practice-ref worker 原件照搬＋OpenContracts copy_adapt）

- 取材方式=业主 2026-12-08 定的多来源办：4 家（OpenContracts、docxodus-14.3.0、upstream-doc-ref、doc-practice-ref文档worker-Node接线实证）综合优化成一套，不留两份重复实现。**docxodus-14.3.0 实际零文件复制**（其 REST 客户端实现在 OpenContracts docxodus_parser.py，npm 包本体是被服务包装的 WASM 引擎，不引入无许可文件——如实更正记账，详见 `workspace/upstream/opencontracts/SOURCE.md`）。
- 来源 1：doc-practice-ref worker 闭包原样复制 → `workspace/parsing/doc-practice-ref/`（documentWorker.js + chunks 9 件 + source-esm b1 15 件；transport_patch=原 85–94 行 Electron parentPort 换 Node IPC，parse/dispatch 算法零改写；本目录零改动，唯一新写件=parsing/doc-practice-ref/package.json 的 `{"type":"commonjs"}` 一行，因 workspace 为 ESM 须圈回 CJS）。36 个 npm 依赖原件 → `workspace/vendor/doc-practice-ref-worker/`（xlsx 官方 0.20.3；各包 LICENSE 原样保留，抽查 11 包 + find 计 38 个 LICENSE；另合并了此前残缺的 jszip/mammoth 目录——只补全包本体，未删他人文件）。登记=该目录 `SOURCE.md`（本包新建）。
- 来源 2：OpenContracts（MIT，仓根 LICENSE 全文随目录复制为 `upstream/opencontracts/LICENSE.txt`）：
  - `pdf_splitting.py` 1–212 行逐字节原样复制（diff 实测 IDENTICAL）→ `workspace/upstream/opencontracts/pdf_splitting.py`。
  - 4 份远程解析器逐函数对译为 ESM → `workspace/upstream/opencontracts/parsers/{docling_parser_rest,warp_ingest_parser,llamaparse_parser,docxodus_parser}.mjs`（HTTP/轮询/结果转换原逻辑；类型擦除不搬 Celery chord、Cloud Run IAM、PDF 图像/token 抽取——擦除范围逐文件注明）；llamaparse 的 HTTP/轮询按 llama-parse 0.5.16 SDK（PyPI wheel，MIT）原形状对译（upload→poll 1s→result，max_timeout 2000s）。warp 的 max_file_size_mb 默认 20MiB（施工单改口：沿用现产品上限；原源 200MB）。
  - `text_chunkers.py` 对译 → `parsers/text_chunkers.mjs`（paragraph/sliding 滑窗；sentence 用 Intl.Segmenter 并注明与 spaCy 语义差异；偏移口径=JS UTF-16 码元，`codepointIndexToUtf16` 显式映射）。
  - `shared.mjs`：is_transient_http_status + TRANSIENT_HTTP_CLIENT_ERROR_STATUSES{408,429} + DocumentParsingError 对译。
  - 全部 fetch 走注入的出站授权（ctx.connection.assertOutbound + redirect:'error'，与 registerVideo 同款），本目录不自建 HTTP 客户端；密钥只存 ctx.keychain 引用。登记=该目录 `SOURCE.md`（本包新建）。
- 本仓新写/改写（改动的原文件文件头已注来源）：
  - `workspace/extract.mjs`（modify）：现 extractFile/pdfToText/readZip 全部行为与契约保留（20MiB、needs_ocr、encoding 不动）；新增 `extractFileDetailed`（worker 子进程 fork + NODE_PATH=vendor/doc-practice-ref-worker + 90s 超时/取消 kill 具名；PDF 页级路由=同一 getDocumentProxy 会话逐页判文本层，无文本页交 options.recognizePages 注入的本机 OCR 按原页号合并，空页保留页码；远程 backend=docling/warp/docxodus/llamaparse 走 upstream parsers，无授权具名 extract_backend_unavailable 一次请求不发；结果带 extractorVersion/revision）。施工单写的「stdin 写 {source,wantPages}」按实证 SOURCE.json 落地为 Node IPC `child.send({id,type:'parse',params:{filePath}})`（照做清单第 3 步核对口径，收发通道不同、协议形状同）。
  - `workspace/index.js`（modify）：case_file_extract 与 /extract 改调 extractFileDetailed，返回加 page_texts（逐页数组）/sheets（工作表名/坐标/空列/公式显示值）/footnotes（word/footnotes.xml 补抽）/coverage（text-layer|ocr|missing）；max_chars 只截 text 投影；现 pages 数字字段保留（页数，现 UI 契约），逐页数组名 page_texts（施工单写 pages 为数组的意图由 page_texts 承接，命名差异回传已记）。A0636 状态机=内存 Map + dataDir/workspace-data/materials/status.json（pending/processing/ready/failed/needs_ocr + extractorVersion + revision；CAS：processing 中 revision 变更时迟到结果只记 superseded 不覆盖；重启 processing→failed 可重试）。A1320：GET/POST /api/juscite-workspace/extract/backends（远程未配置显示 unavailable，不冒可用）。
  - `workspace/intake-document.js`（modify）：INTAKE_DOCUMENT_EXTENSIONS 加 .doc；EXTRACTABLE+'.doc' 分支改走 extractFileDetailed（.doc=worker word-extractor，不再要求另存）；PDF 无文本页经 pdfPageRecognizer 传 worker 的 pages 参数（本机 OCR 按原页号）；needs_ocr 逐页覆盖；10 万字上限与取消语义保留；整件 OCR spawn 逻辑抽为 runOcrWorker（行为原样）。
  - `workspace/intake-document-worker.py`（modify）：main() 读可选 pages（1-based 原页号数组），给出时 pypdfium2 拆所选页临时 PDF 再走现 OCRRouter（接口按页适配，引擎/语言包检验不动），返回 {ok,text,pages:[{page:原页号,text,engine}],engine}；未给 pages 保持现整件行为；len(result.pages) or 1 兜底保留。
  - `workspace/package.json`（modify）：files 白名单加 parsing/doc-practice-ref/**、vendor/doc-practice-ref-worker/**、upstream/opencontracts/**；dependencies 零新增（worker 依赖全走 vendor，xlsx 以 vendor 内 0.20.3 为准）。
  - `shell-source/src/main/ipc.ts`（modify，系统壳桥接）：document:material:extract 占位通道补真实 handler——POST /v1/dsh/plugin-api/api/juscite-workspace/intake/document-text 开作业→轮询 jobs→completed 后整形为旧 UI 兼容 {content, source:{name,kind,method,pages,coverage}}；failed/cancelled 回具名 code；handler 内建 AbortController + 渲染端 timeoutMs（默认 100s 上限 180s），超时调 intake/cancel 真取消不留后台任务（壳侧 fetch 通道=runtime-client 现有 request，其 http 客户端无 signal 形参——取消经 cancel 通道传达到插件侧 AbortController，实质等价）。
- 许可义务：OpenContracts MIT 来源保留 LICENSE.txt；doc-practice-ref/实证/docxodus 无许可文件来源的复制件不标任何宽许可（义务 3）；`packaging/THIRD-PARTY-NOTICES.md` 由 gen-notices.mjs 生成不手改。

## skills 包 P01-W57（技能资产引用解析与技能私有材料托管，2026-12-09；来源=mike-workflows 原件照搬＋本仓新写托管面）

- 取材方式=业主 2026-12-08 定的单一来源办：来源只有一家（mike-workflows），原件照搬，主审逐文件 review 并优化。
- 来源仓：mike-workflows（MIT，HEAD `20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1`，克隆 `<local-workspace-archive>`），原路径 `workflow-schema/workflow_validation.py`。
- 转写落点 `skills/assets.js`（modify，P06-W56 建的文件之上追加，未覆盖未重建）：
  - `markdownLinkDestinations(text)`＝原 15-64 行 `_markdown_link_destinations` 整段转写 ESM 生成器（括号嵌套计数/反斜线转义/尖括号/未闭合重扫逐分支对照，不用单条 regex 替代）；转写对拍=同 12 组样本（中文空格/嵌套括号/转义/尖括号未闭合/URL 编码/带标题/假 ](/深嵌套/图片套链）跑 Python 原函数与本函数逐项 deepEqual，12/12 全同。
  - `stripCommentsAndFences(text)`＝原 7-11 行 HTML 注释/围栏/行内码 pattern（JS 无 (?ms) 内联旗标：dotall→[\s\S]、MULTILINE→m 旗标、\Z→$ 等价改写）；剥离后才扫描引用（注释与围栏内路径不当资产引用）。
  - `resolveAssetReference(link, skillsRoot)`＝原 67-77 行 `_normalize_docx_reference` 的 unquote 同语义解码（合法 %XX 字节收集后 UTF-8 解码，非法序列原样保留）+ `\([\()`])` 转义还原，之上保原调用方安全链：逐段 resolve、is_relative_to（前缀判定）、拒 '..'、拒盘符绝对段、skillsRoot 起逐段 lstat 拒符号链接（含中间目录与最终文件）。只拷归一化不称路径安全。返回显式结果 {ok:true,absolute,reference} | {unresolved:true,reason}。
  - `assetReferenceReport(markdown, skillsRoot)`＝本仓新写（构建报告段）：解析结果全集 + unresolved「未引用」清单（穿越/symlink/缺失的 DOCX 资产引用显式列出，不静默丢文件）。
- 本仓新写（非复制）：`skills/index.js`（modify）材料托管四函数与三条路由 `/api/juscite-skills/materials[/download|/remove]`——托管副本存技能数据根（config.dataRoot，缺省 JUSCITE_DATA_DIR）而非包内目录；UNIQUE(skill_id, material_id)+同 ID 跨技能具名拒；移除整目录删除＝同库清衍生附件缓存；上传来源文件不删；G2 柜台 exact 路由无路径参数、方法闭集 GET/HEAD/POST（runtime host/dsh/counter.ts），故施工单接口形状按 client-api.mjs 同款落地：{skillId}/{materialId} 走 query/body、DELETE 语义落 POST /materials/remove；零 defineTool、零 catalog 注入。`skills/client-source.js`（modify，SkillsPanel 增 SkillMaterials 材料区：列出名称/大小/时间、预览原件、下载原件（sha256 校对原始字节）、确认移除（二次确认并提示清衍生件）、分区说明）；`skills/client.js` 为构建生成物（build-dsh-client.mjs 产物不手改）；`skills/test/assets.test.js`（new，五类链接/穿越/围栏断言）；`probes/absorb-P01.suite.mjs` 末尾追加 P01-W57 段。
- 许可义务：mike-workflows MIT；本次为函数级转写非整文件复制，无新增复制目录（`skills/upstream/workflow-schema-ref-workflows/` 的 LICENSE.txt/NOTICE.txt 为 P06-W56 既存件不动）；转写段来源与改了什么已按义务 2 注入 `skills/assets.js` 文件头；未把来源件标成其他宽许可（义务 3）；`packaging/THIRD-PARTY-NOTICES.md` 由 gen-notices.mjs 生成不手改。

## docs 包 P02-W54（模板副本与文书版本登记，2026-12-09；来源=多来源综合：mike 复制控制流/下载名格式引用＋org-lifecycle-ref 编号格式引用＋ooxml-redline-ref deliverable 语义引用＋workspace-sync-refAI 翻译工作流语义引用，均未逐字节复制任何来源文件）

- 取材方式=业主 2026-12-08 定的多来源办：本包 4 家语义引用（mike MIT、org-lifecycle-ref AGPL-3.0、ooxml-redline-ref GPL-3.0、juscite-workspace-sync-refAI UNLICENSED）综合成一套，不留两份重复实现。**实际复制原件仅 1 处**：`packaging/assets-src/skills/draft-from-template/SKILL.md`（P06-W56 已整目录逐字节复制；本包按施工单只改 Instructions 第一段——泛称 file-copy 工具改现 docs copy-template 接口（`POST /api/juscite-docs/documents/copy-template`，sourceDocId+revision），frontmatter 与其余指令未改；修改登记见该目录 `SOURCE.md` 补记行）。
- 引用面（函数级引用/类型擦除改写，非复制；copied=false，无新增 LICENSE/NOTICE 复制义务）：
  - `plugins/dsh-engine/docs/docx.js`（modify，文件头已注来源）：copyTemplate（A0003/G045）＝mike backend/src/modules/chat/engine/tools/toolSchemas.ts:188-217 replicate_document 控制流（doc_id/count≤20/new_filename、先存源原字节再公开新文书、源只读、失败清理）适配现 docs 原件 CAS 版本库（writeBlob+createDocument+docx_changes event，Supabase storage/DB 调用全换现版本库）；versionedFilename/resolveDownloadFilename（A0875）＝mike backend/src/lib/documentVersions.ts:122-133 downloadFilenameForVersion（`原名 [Edited V<rev>]` 格式）类型擦除就近改写，综合 A0036 显式显示名优先（显式名走现 index.js safeExportName 清洗+补 .docx）与未保存稿标识（`（未保存）.docx`，不暗建 revision）；V1=导入技术储备原型不加 Edited 标记（mike edited=false 语义）。施工单写的 versionedFilename/resolveDownloadFilename 函数名在 1-关注/2-观察 全源无同名原件（grep 实证 2026-12-09），按施工单行为规格+mike 格式源综合落名。
  - `plugins/dsh-engine/docs/index.js`（modify）：A0072 编号＝org-lifecycle-ref lib/org-lifecycle-ref_doc/documents/documents.ex:481-540 create_instance_id（prefix+`String.pad_leading(4,"0")`）+counter.ex 预读递增语义，按施工单弃其预读 count 非原子计数，改 `doc_type_sequences` 原子 `INSERT ... ON CONFLICT(kind) DO UPDATE SET seq=seq+1 RETURNING seq`，取号与文书插入同 SAVEPOINT（失败回滚 seq 一并回滚）；U0362 updateDocument＝Docs-document-version-write 唯一写者：同一 SAVEPOINT 内 read→expected_revision 比较→snapshotDocument→UPDATE...WHERE id+revision→changes===1 否则 409 回滚快照→RELEASE（失败 ROLLBACK TO 再抛原错；兼容 docx.save 现有 BEGIN IMMEDIATE 外层；不搬 org-lifecycle-ref 服务器生成器）；A0036＝ooxml-redline-ref services/ingest/src/deliverable.ts:30-60 writeDeliverable 角色保持/生成来源/拒绝覆盖语义（role 跨版本保持=updateDocument 白名单不含角色列；同名不覆盖=恒新 UUID；拒改旧版证据沿现 .docx content 直改 409），不搬其 Bun legal.db/目录 journal/hash 前置；documents 加 artifact_role/source_of/deliverable_batch/display_no 四列（PRAGMA+ALTER，旧数据保默认 unknown/空串不自动当原证据）。
  - `plugins/dsh-engine/docs/translation.js`（new）：C046 只取workspace-sync-refAI legacyTaskTypes.22808235.js 的「按段任务对照」工作流语义（段号一一对照/缺失/重复标记），不取其私有翻译后端与任务轮询面；模型会话=挂载方注入的 translate 适配器（生产未配置时 translateSegments 具名 503 translation_session_unavailable fail closed，不建离线翻译服务）；金额/日期原值差异标记=本仓确定性正则差集（validateTranslationPairs）。
  - `plugins/dsh-engine/docs/client/docs-client.js`（modify，共享文件只追加）：renderCopyTemplateDialog/renderTranslationPanel 两渲染函数（导出）+DocsPage 两 section 挂载点+下载按钮 A0875 名（dirty 本地稿标「（未保存）」不冒已保存 Vn，已保存优先用 open 返回的服务端版本化名，显式本次下载名最优先）+文书列表 option 显示 display_no/artifact_role/source_mode/deliverable_batch。
  - `plugins/dsh-engine/docs/package.json`（modify）：files 加 translation.js。
- 探针：`probes/absorb-P02.suite.mjs` 末尾追加 P02-W54 段（复制源字节不变/逐字节等同/编号原子/下载名/SAVEPOINT 409/翻译草稿全流程，翻译用注入式合成 translator，不用任何真实模型）。
- 许可义务：org-lifecycle-ref AGPL-3.0 / ooxml-redline-ref GPL-3.0 仅函数级语义引用未复制文件（copied=false，无源码公开义务触发面如实记录）；mike MIT 引用不标来源件；workspace-sync-refAI UNLICENSED 只取工作流语义未复制代码；SKILL.md（Apache-2.0）复制件 LICENSE.txt/NOTICE.txt 为 P06-W56 既存件不动；`packaging/THIRD-PARTY-NOTICES.md` 由 gen-notices.mjs 生成不手改。

## docs 包 P02-W09（公司文书起草技能与同一文书交付面，2026-12-10；来源=多来源综合：legal-work-methods-ref 复制件＋mike-workflows 复制件）

- 取材方式=业主 2026-12-08 定的多来源办：本包 2 家取复制原件（legal-work-methods-ref Apache-2.0、mike-workflows MIT）按综合优化办；技能资产逐目录登记=各自 SOURCE.md，方法全文保留、仅接现工具名。
- 复制件（SKILL.md 全文复制，仅改工具绑定；模板 docx 字节原样只读）：
  - `packaging/assets-src/skills/msa-draft/`、`dpa-draft/`、`design-partner-draft/`（P06-W56 已整目录逐字节复制 mike-workflows 原件；本包按施工单只把「复制模板/确定性 DOCX 编辑」段改绑现 docs 接口——复制模板=`POST /api/juscite-docs/documents/copy-template`（sourceDocId+revision），编辑=`docx_edit`（find/context 锚 + expected_revision 乐观锁）；frontmatter 后加来源/适配 HTML 注释头；改动登记=各目录 SOURCE.md 补记行）。
  - `packaging/assets-src/skills/claude-commercial-stakeholder-summary/`（new；A0032）：legal-work-methods-ref `commercial-legal/skills/stakeholder-summary/SKILL.md` 全文复制＋文末附同家 `commercial-legal/CLAUDE.md` `## Outputs` 五分支摘录；仅改本地上下文/工具绑定（Claude 插件配置路径→现律所上下文；tracker 核销→现 docs review-delivery 登记）；长度阈值（Under 200 words/Slack 150）与收件人核销原样保留。LICENSE.txt=legal-work-methods-ref 仓库根 LICENSE（Apache-2.0）全文。
  - `packaging/assets-src/skills/claude-corporate-written-consent/`（new；A0033）：`corporate-legal/skills/written-consent/SKILL.md` 全文复制；配置路径→现律所上下文，文末附 Board & Secretary 配置结构（摘自 corporate-legal/CLAUDE.md）。急签闸/无 seed 硬停/非律师闸/未收签字仍草稿原样保留。
  - `packaging/assets-src/skills/claude-corporate-board-minutes/`（new；A0034）：`corporate-legal/skills/board-minutes/SKILL.md` 全文复制＋同附录；日历连接可选、人工输入可走、实际出席覆盖邀请、清洁稿/内部核对稿分离原样保留。
  - `packaging/assets-src/skills/plain-language-explanation/`（new；A0643）：mike-workflows `finnish-law-pack/plain-language-explanation/SKILL.md` 方法全文逐字保留（保芬兰辖区标注）；frontmatter 后加来源头＋文末「当前接线」节（资源/会话走现业务页与 Pi 侧会话；派生经 review-deliveries/plain-language 登记，canonical 不反写）。LICENSE.txt=mike-workflows 仓库根 LICENSE（MIT）全文（同 finnish-law-pack 目录所留）。
- 本仓新写（非复制；语义引用 legal-work-methods-ref 上列三技能，函数级引用非逐字节）：
  - `plugins/dsh-engine/docs/review-delivery.js`（new；文件头已注来源）：createReviewDeliveryService/mountReviewDelivery——草稿快照（internal_notes/clean_copy 分离）、实际登记走现 documents/doc_versions（docs.createDocument artifact_role='deliverable'，source_of=`review:<id>@<rev>`，deliverable_batch=交付 id），不另起文书主库；确定性导出函数 countWords（CJK 字计词，中文连续句不算 1 词）/checkLength（email cap 200、slack cap 150，words<cap 过：199 过 200 拒、149 过 150 拒）/reconcileRecipients（差集核对）/assessConsentGate（major+sameDay→stop 不产假 ready；no seed→houseFormat=false）/attendanceFromInvites（实际出席覆盖邀请）/tallyItem（回避/弃权单列，quorum 未知不写 confirmed）；状态机 draft→pending_signature→registered→sent，不含 delivered（SMTP 接纳不写已送达），markSent 需已登记+非空证据；createPlainLanguageDerived 登记派生件（source_of=derived:<id>@<rev>）不反写 canonical；取消语义=signal 已中止即具名抛错零写入；版本冲突=expected_revision 与当前 revision 不符 409。W59 合规包串行在本模块加 PIA manifest（扩展点，本包未实现）。
  - `plugins/dsh-engine/docs/index.js`（modify，共享文件只加挂载点）：import mountReviewDelivery；apply 内 mountTranslation 之后挂 `/review-deliveries/*` 8 条路由（snapshot/register/sign-pending/send/reconcile/plain-language/list/get）。
  - `plugins/dsh-engine/docs/client/docs-client.js`（modify，共享文件只追加）：renderReviewDeliveryPanel/renderPlainLanguageAction 两渲染函数（导出）+DocsPage 交付状态/动作与两 section 挂载点+open 后交付记录刷新。
  - `plugins/dsh-engine/docs/package.json`（modify）：files 加 review-delivery.js（技能资产目录在 packaging/assets-src/skills，按既有分发路由由 gen-assets-manifest.mjs 全树扫描 packaging/assets-src/** 进分发面；npm files 字段为包相对路径不可达包外目录，与 W54/W06 先例一致只加包内条目）。
- 许可义务：legal-work-methods-ref Apache-2.0 复制件各目录 LICENSE.txt 原样保留；mike-workflows MIT 复制件同；改过的原文件（SKILL.md 适配）文件头均注来源仓库/版本/原路径/改了什么（义务 2）；未把复制件标成其他宽许可（义务 3）；`packaging/THIRD-PARTY-NOTICES.md` 由 gen-notices.mjs 生成不手改。

## docs 包 P02-W59（合规审查技能：入职审查/政策起草州补丁/PIA 生成，2026-12-10；来源=legal-work-methods-ref 复制件，Apache-2.0）

- 取材方式=业主 2026-12-08 定的单来源办：来源只有一家（legal-work-methods-ref，仓锚 `4a6c651889c9`），三件方法资产正文照搬（逐字核验 VERBATIM-ALL-PASSED），迁入时按施工单加适配注记；技能资产逐目录登记=各自 SOURCE.md 补 P02-W59 节。
- 复制件（SKILL.md 正文逐字保留；仅 frontmatter 加 `user-invocable: false`、正文前插 P02-W59 注记，注记含来源仓库/commit/原路径/改动说明）：
  - `packaging/assets-src/skills/contract-domain-labor/references/hiring-review.md`（new；A0329）← `employment-legal/skills/hiring-review/SKILL.md`：五步方法＋后果闸；注记：法域表与各国静态法描述（Montana/UK/EU/Australia/Canada/Singapore）标 [TO VERIFY / 待核] 未经当前核验不作法律判断；五步 covered/unknown/not_applicable 保分母（不删步、unknown 不静默变 covered）；不因总部或模板自动加 at-will、条款法域冲突独立标待核、未提供背景调查资料不宣称合规。
  - `packaging/assets-src/skills/contract-domain-labor/references/policy-drafting.md`（new；A0330）← `employment-legal/skills/policy-drafting/SKILL.md`：核心政策/仅差异地区补充/内部起草注三层；注记：不硬搬州表（Step 2 表为示例非权威完备清单）、第 58 行 dress code 示例非确定规则（未核「无差异」报 unknown 不报 covered）、第 92 行「非合同」免责非普适（按各法域规则核验）、补充引用核心版本且核心修改后交叉引用可回查（过时标注不静默保留）。
  - `packaging/assets-src/skills/compliance_review/references/pia-generation.md`（new；A0336）← `privacy-legal/skills/pia-generation/SKILL.md`（283 行完整）：注记：上游版本对账（上游政策推进→旧 PIA manifest 标 stale；severity floor）；无 seed 用默认并注明；「不含监管正式 DPIA」边界原文保留（请求监管 DPIA 时指出缺具体监管表/字段并继续按具名要求生成完整草稿、不把内部模板标正式通过）；无 triage 时 Step 0 自行完成子检查。
  - `packaging/assets-src/skills/contract-domain-labor/SKILL.md`（modify，只加两节）：「入职审查与地区政策方法（references）」「成套内部/正文分交付说明」两节链接与纪律说明（git diff +9 行无删改）。
  - 两 references 目录 `LICENSE.txt`（Apache-2.0，P02-W14 已置）原样保留（义务 1）；登记另见两目录 SOURCE.md P02-W59 补记（义务 4）。
- 本仓扩展（非复制；A0329/A0330/A0336 交付面）：
  - `plugins/dsh-engine/docs/review-delivery.js`（modify，共享文件串行 W09→W59）：`DELIVERY_KINDS` 加 `pia`/`policy-core`/`policy-supplement` 三合规类型（既有值不动）；`review_deliveries` 表加 `conditions` 列（CREATE 语句直带＋PRAGMA table_info 检查对旧库 ALTER 迁移），`createSnapshot` 落库 `input.conditions`、`toDelivery` 输出；新导出 `assessPiaOutcome`（确定性核销：triage high／有未完成措施／done 缺凭据时结论不得无解释降为低或 approved——severity floor；降级须附解释；缺 triage 默认并注明）；新导出 `attachComplianceManifest(service,{db,docs})`→`service.complianceManifest`：按 review_id 聚合合规交付行出成套 manifest（PIA/核心/补充分列＋登记文书引用、内部意见单独成列 internal_only、条件表结构化输出、same_revision 同版本对账、stale_ids 上游推进后旧件标过时、separation_ok＝已登记文书正文不含内部意见原文的分离核销；expected revision 不符 409 沿 W09）；`mountReviewDelivery` 串行挂 `GET /review-deliveries/compliance-manifest`（同端点族扩展，不加新端点族）。不另建正文库（只聚合现 review_deliveries 行＋现 documents 登记）。
  - `plugins/dsh-engine/docs/client/docs-client.js`（modify，共享文件只追加）：`renderCompliancePanel` 渲染函数（导出；方法选择→五步/三层/gate 三态下拉（默认 unknown 不宣称）＋未核地区输入＋DPIA 边界提示→manifest 分列展示（同版本/stale/separation/内部意见/条件表））；`DocsPage` 加 compliance 状态、`loadComplianceManifest` 动作与面板挂载点；export default 加 `renderCompliancePanel`。
  - `plugins/dsh-engine/docs/package.json`：本包无可执行改动——没有新增插件内模块文件（manifest 扩展落在已有 review-delivery.js）；新增 references 资产在仓库根 `packaging/assets-src`，npm files 字段为包相对路径不可达包外目录，资产由 gen-assets-manifest.mjs 全树扫描 `packaging/assets-src/**` 进分发面（与本文件 P02-W09 节登记的同一分发路由）。
- 许可义务：legal-work-methods-ref Apache-2.0；两 references 目录 LICENSE.txt 原样保留（义务 1）；三件复制件的改动（frontmatter＋注记）在文件头注记与本节/SOURCE.md 注明来源仓库、版本、原路径、改了什么（义务 2）；未把复制件标成其他宽许可（义务 3）；`packaging/THIRD-PARTY-NOTICES.md` 由 gen-notices.mjs 生成不手改。

## P07-W52（2026-12-10）办案日程六类记录与 Intake 通知聚合（A0432 主项＋K0163 并入；来源=modify_existing 本仓现件＋expert-catalog-ref 语义登记，未逐字节复制任何外部原件）

- 取材方式：modify_existing（施工单第二节主体=本仓 `plugins/dsh-engine/schedule-links/index.js` 现件上扩列扩语义；butler 在现通知面接线）。A0432 来源义务（来源逐件保留）登记如下：语义来源=expert-catalog-ref（竞品目录只读参照）`runtime/app/resources/runtime/_internal/tools/case_schedule_tool.py`——:17 KINDS 六类、:105 due_type、:110 source_ref 必填、:111-112 waiting_on/waiting_since、:72-79 查重+proposed（add 只落 proposed 由律师确认、deadline 必带依据、无锚不编日期）。**未复制该 Python 件**（Python 外壳不搬，A0432 卡 take 原文）；六类闭集按施工单主审口径取名（motion 动议/evidence 证据/deadline 期限跟踪/external 等待外部/meeting 会访/other 其他办案事项，`CASE_SCHEDULE_KINDS` 表写死在 index.js 顶部）——与原件 KINDS 键名（hearing/diligence/my_action）不同名，语义对应关系在本节如实登记：原件 six-class 语义经施工单改口落地，due_type 亦按施工单三值 due_at|waiting_on|waiting_since（非原件 statutory/court_set/self_set）。
- `plugins/dsh-engine/schedule-links/index.js`（modify，独占文件；六处）：(1) `case_reminders` 表同步加 `case_meta_json/revision/origin_key` 三列＋旧库 PRAGMA 检查 ALTER 迁移＋`idx_case_reminders_origin` partial 唯一索引；(2) `toReminder` 输出加 `meta`（case_meta_json 解析，空串=旧行按 confirmed 读；解析失败空对象+`meta_error`）/`revision`/`origin_key`，REMINDER_SCHEMA 同步扩展；(3) `createReminder` 入参加 kind 闭集校验/due_type 三值校验/round-trip 日期校验（`reminderDateValue`，notifications.js notificationDate 同口径，原串保时分/时区）/state proposed|confirmed（缺省 confirmed=明确授权直接生效）/origin_key 同源幂等（撞唯一索引与并发 race 均返回已存在件）；(4) 成功写 revision 恰 +1（新建=1、confirm+1、done 首次+1，幂等重复不再 bump）；(5) `listReminders`（新增 includeProposed）/`upcomingReminders`/`stats` 默认排除 proposed（json_valid 护栏下 json_extract，坏行不炸查询）；新增 `confirmReminder`＋`POST /reminders/confirm` 路由（expectedRevision 就近核对，重复确认返回同件，过时 409 保原记录，缺 source_ref 具名 400）；(6) `reminder_create` 工具参数/说明透传新字段。不新建表、不建 Python 执行服务、不动 board/calendar（期限/庭期原算法零触碰=器官禁令）。
- `plugins/dsh-engine/butler/index.js`（modify，共享文件 serial P07-W52 首位）：新导出纯函数 `groupIntakeEvents`（同 sourceId 事项聚合核：title=事项标题、detail=逐事件行\n 分隔、route='cases'、target={sourceId,caseId}，坏行具名拒绝）；`refreshNotifications` 加 cases intake 事件面分支（GET `/api/juscite-cases/intake/events`，事件面在场=intake 行全量由事件源聚合并替换巡检源（防同 id 两路），缺失/未实现/数据无效=降级既有 notification-sources 巡检源并在 sourceStatus 具名标注）；notifications.js validate/put 原样未动（id=kind:sourceId 自动同事项聚合、claim 删除经 refresh 失效面 active=0 而 read_at 原样=已投递不冒充已读、markRead 仅 /notifications/read 显式触发）。
- 客户端三件（源入口追加，构建产物 `*/client/*.js` 由 build-dsh-client.mjs 重建，react 宿主 external 不打第二份）：`schedule-links/client/schedule-client-source.js` DeadlinesPage 内加第三子页签「办案日程」（`CaseScheduleTab`：六类筛选、待确认（proposed）与已生效两表、等谁/从何日起等列、来源跳转带 source_ref、确认走 `/reminders/confirm` 带 expectedRevision（409 提示已变更并重取）、完成走现行 `/reminders/done`；期限/庭期原 UI 不动；navigationTarget 新增 view=case-schedule 响应）；`cases/client/cases-client-source.js` CaseWorkbench 页签区加「办案日程」一项（tab='schedule' 段一行入口，经现 navigateCaseLink 跳 butler-deadlines 传 `{caseId, view:'case-schedule'}`；不建独立日程 tab 实现/不加第二 sidebar 页）；`butler/client/butler-client-source.js` Notifications 通知卡改聚合展示（多行 detail 正文最多列 3 条+『另有 N 条』摘要+逐件展开入口，单行 detail 渲染不变）、「查看」成功跳转后对该条单独 markRead（打开该事项才标已读）、同页同筛选下 intake 行消失出「已投递（来源已领取，不算已读）」痕迹（翻页/切筛选不比较不误报）。
- 许可义务：本包未复制任何外部原件文件（无 LICENSE/NOTICE 新增义务）；expert-catalog-ref 仅语义参照且原卡义务已在本节登记（义务 2/4 落实：来源仓库/版本路径/改动见上，`packaging/THIRD-PARTY-NOTICES.md` 系 gen-notices.mjs 生成不手改）。探针段=`probes/absorb-P07.suite.mjs` P07-W52 节（absorbRig＋fake cases intake 事件面）。

## workspace 包 P01-W03 材料作业平台（持久作业/加密准入/解析路由/失败恢复，2026-12-10；来源=case-collab-ref + stale-rules-ref 两家综合优化成一套）

- 来源两家综合（业主 2026-12-08 取材方式：不止一家=综合优化成一套，不逐家堆砌、不留两份重复实现）：
  - `case-collab-ref 20261206_克隆 case-board`（PolyForm-Noncommercial-1.0.0；LICENSE 全文随包复制为
    `plugins/dsh-engine/workspace/LICENSE-case-collab-ref.txt`、NOTICE 随迁为同目录 `NOTICE-case-collab-ref.txt`，
    Required Notice: Copyright © 2026 江苏case-collab-ref(无锡)律师事务所 · case-collab-ref；不得标 MIT 或其他宽许可）——
    `src/lib/api.ts` 的 reextract_document(:1324)/retry_failed_case_documents(:1638)/cancel_case_extraction(:1649)/
    refresh_case_files(SyncStats 含 moved/scan_warnings :1659)/relink_case_folder(:1687) 语义：
    文档级重抽、整案失败重试、按案取消、扫描 diff 与保守唯一移动识别。
  - `juscite-stale-rules-ref-261205-v0.3.24`（无许可文件 NONE，仓库根与被复制目录均无 LICENSE/NOTICE/AUTHOR 可迁，
    实查 2026-12-10；不设 LICENSE.txt、不标任何宽许可）——`source/out/main/index.js`：
    classifyForParse(:14071) direct/await-ocr/reject 与 parse-waiting 优先级(:14103 ocrIndexPriorityForParse)、
    shouldQueueOcrIndexForParse(:14096)、detectEncryption(:13669)/probePdf(:13589)/probeZip(:13619)/
    probeOffice(:13656)（PDF PasswordException→locked、owner-only→locked、ZIP 加密位/AES extra 0x9901→
    locked|unsupported、OOXML OLE 外壳只是线索）加密分态与解析改路算法；stale-rules-ref `(flags&1)===1` 位运算误写
    不搬（按位与意图落 `flags & 1`）。
- `plugins/dsh-engine/workspace/material-jobs.js`（new，本包独占建骨架；P13-W08/P01-W60/P01-W04/P01-W07
  按共享表后续并入）：`createMaterialJobsService({dataDir, ocrRunner, extractDetailed, sampler,
  resolveCaseRoot, itemTimeoutMs=90000})`＋导出 `probeEncryption/classifyForParse/refineRouteByCoverage/
  shouldQueueOcrIndexForParse/ocrIndexPriorityForParse`。作业目录 `dataDir/workspace-data/material-jobs/
  <jobId>/`（job.json 原子落盘 tmp+rename 照 video.js:26；重启扫描 running|queued→interrupted 照
  video.js:93-96，不开机自动重跑）；阶段流水 8→4→1 落为 scan/parse/recognize→publish 四段（四类产物=
  逐件 results/<materialId>.json，单次发布=每代际一份 `publish-<generation>.json`，终态每次完成按逐件
  如实重算）；cacheKey=materialId+revision+配置代际（materialId=路径稳定键 sha256[0:12]，manifest 移动
  配对可让新路径沿用旧 id），禁止按同名猜；同材料集+revision 签名重复提交单飞返回同 job；案间 FIFO
  单槽、等待超 9 具名 busy（409 带 waiters）；逐件 90 秒预算（AbortController+setTimeout，种子取自
  intake-document.js:47-77 spawn/stop/timeout 样板；执行期取服务闭包预算，job.limits 只作申报面；
  Windows 只声明 process/stdio/heap，不冒称 prlimit 内存上限）；K0161：extractDetailed 传 view:'accepted'
  并随材料记录 {view,extractorVersion}，accepted 空正文（纯 w:del 的 DOCX，mammoth 实测忽略 w:delText）
  不回退 raw；A0598：探针轮 coverage→refineRouteByCoverage→await-ocr 只列无文字页，mixed PDF 只 OCR
  缺页合回原页序，未知探针错误 route_error 可重试不假 direct，parse-waiting 优先级标记落分派状态
  （OCR 队列本体归 P01-W60）；U0322：repair(jobId) 只补缺失/失败阶段复用同 jobId、重复 repair 返回同
  job（领一次）、换配置走新代际键不覆盖旧代际产物；U0364：caseCancel(caseId) 案级取消登记＋pageState
  只读消费面（页卡覆盖/缺页定位/sourceRevision/stale，不含正文）；C005 采样只在被接受执行边界
  begin/end（失败/取消/空抽取/缓存命中不入样本）。
- `plugins/dsh-engine/workspace/task-duration.js`（new，自研无外部原件）：`createTaskDurationSampler(db)`
  幂等建表 task_duration(job_id,attempt,kind,phase,format,duration_ms,terminal_status,finished_at,
  PRIMARY KEY(job_id,attempt,phase))；end 仅 accepted 落行、INSERT OR IGNORE＋按 changes 返回
  （重放完成信号不重复）；summarize(kind,limit=50) 取最新 50 条算 {avg_ms,samples}，无样本
  {avg_ms:null,samples:0} 不显示 0 秒。落库位置具名偏差：C005 施工单写「index.js 现开 SQLite 连接」，
  实落 `workspace-data/material-jobs/duration.db`（cases.db 归 cases 拥有者，workspace 不往别家库加表）。
- `plugins/dsh-engine/workspace/index.js`（modify，共享文件序 P01-W03 位；只动 apply 与模块头）：
  import 区追加三行；apply 内 registerVideo/voice/electronic-data 之后接线 materialJobs（ocrRunner=
  intake-document 现本机 OCR 链：PDF 逐页 pdfPageRecognizer + 图片整件 recognizeImageDocument；
  extractDetailed=P01-W01 extractFileDetailed；sampler=duration.db 采样器；resolveCaseRoot=readWorkspacePath）；
  `case_material_jobs` 只读工具（presentCall generic，列作业状态/逐件失败与拒绝明细）；HTTP 七叶：
  GET|POST /materials/jobs、GET /materials/job、POST /materials/retry、/materials/cancel（带 caseId 走
  caseCancel）、/materials/refresh、/materials/relink、GET /materials/duration（样本数口径注记），
  全部走现 apiRoute 认证面，具名错误透传 material-jobs 的 status。
- `plugins/dsh-engine/workspace/intake-document.js`（modify，共享文件序 P01-W03 位）：extractIntakeDocument
  入口先 probeEncryption——locked/unsupported 具名拒绝该件（intake_encryption_locked|
  intake_encryption_unsupported，错误对象带 state/reason 字段），none/unknown/error 继续交真实解析；
  两种返回（text-layer+local-ocr 与 local-ocr 图片分支）都带 perPage 逐页覆盖标记
  （text|ocr|needs-ocr，供 A0598 逐页路由与 P01-W60 队列消费）；原取消/超时语义零改动；
  另导出既有 `pdfPageRecognizer`（material-jobs ocrRunner 的 PDF 分支）＋新增 `recognizeImageDocument`
  （runOcrWorker 原链封装，extractIntakeDocument 图片分支与 ocrRunner 共用，不复制第二份 OCR 代码）。
- `plugins/dsh-engine/cases/review-memo.js`（new，本包独占，共享表首写者）：`mountReviewMemoRoutes(ctx,
  {materialJobs, businessRequest})` 挂 GET|POST /api/juscite-cases/review-memo（GET 页卡只读消费=
  覆盖 N/M/缺页定位/sourceRevision/cards，pageCards 参数选卷；POST /review-memo/compose 仅显式启动
  成稿：autoRun:false 只回快照，不自动跑解析/模型/文书装配，块装配留集成验收接 Office docx_worker）。
  跨插件消费按 DSH-REAL-01 只取 leads.js:16-28 businessRequest 纯运输段本机回接（默认懒加载 leads.js
  单一实现；materialJobs/businessRequest 可注入=宿主装配与探针 seam——裸 node 不能解析宿主包，
  探针注入同款写法运输段，产品面单一实现不重复）。
- `plugins/dsh-engine/cases/client/cases-client-source.js`（modify，共享文件序 P01-W03 位；只追加）：
  新组件 `CaseMaterialJobs`（材料作业控制条：选件 window.dsGui.getLocalFilePath 桥/明确本机目录、
  开始、暂停取消、单件重识别、重试失败、刷新扫描、重链目录；逐件显示阶段/页缺口/加密态/错误详情；
  同 caseId+jobId 轮询 /materials/job 1.5s，跨案切换 seqRef+clearInterval 作废旧轮询）挂证据材料区
  （evidence tab 一处 h(CaseMaterialJobs,{caseId}) 挂载点，原页签与函数零改动）；产物
  cases-client.js 由 build-dsh-client.mjs 重建（react 宿主 external 不打第二份）。
- 探针：`probes/absorb-P01.suite.mjs` 末尾 `P01-W03` 段（隔离 dataDir 直驱 createMaterialJobsService
  ＋假 ocrRunner 免模型；两案取消/单飞/混合 PDF 页级路由重试/加密六态/挂死超时/busy 9 等待者/
  重启 interrupted/51 取 50 重放幂等/移动与歧义/重链/阅卷 5/6 与 compose 不自动跑/真实挂载链回接/
  intake perPage 与 locked 拒绝；加密 PDF 为规范 R2 RC4-40 真实合成件，pdfjs 实测 PasswordException）。

## P05-W16 法规深研（2026-12-10）

- 来源与许可：upstream-legal-ref研究原模块（legalResearchGraph.mjs 备件；来源仓库无许可文件＝未授予复制权）、
  upstream-legal-ref `source/dist-electron/main.js`（无许可文件＝未授予复制权）——照搬须自有授权，
  本仓文件不得标 MIT 或其他宽许可；LICENSE/NOTICE 义务照记。
- `plugins/dsh-engine/workspace/research/upstream/legalResearchGraph.mjs`（new，整文件复制）：
  补读源码 upstream-legal-ref研究原模块 legalResearchGraph.mjs（1457 行 45 export：researchOutputSchema/
  validateResearchMatrix/parseResearchSections/expandResearchQuotesToContinuousSource 等）原样复制，
  不改算法不改字段；无 .js 后缀相对导入修正需求（原文件无相对导入）。
- `plugins/dsh-engine/workspace/research/research-runner.js`（new，机械提取+施工单点名适配）：
  原码 main.js 184334–185347 runDeepLegalResearch 执行段 + 183768–184226 支持闭包 +
  183002–183012/183165–183734 依赖函数。适配五点：①工具名 mcp-legal-data_* → 现一方目录 EXACT
  bare 名（A0307 映射）；②client.chat 流循环 → research/pi-adapter.js completeTurn（真实 Pi
  thread/turn + SSE 实读 + 真实终态 + interrupt 真取消）；③原 hedgeScope 并发抢跑删除改
  「单个规划→超时且取消确认→一次重试」（A0346）；④DirectLegalDataRuntime/私有云直连与
  ensureReady/13 分钟凭据预取（M018 裁定不做）删除，凭据失效原样上抛；⑤原 185320「无论连接与否
  追加未连接案例MCP」固定尾注 → 读当次就绪门真实结果（options.caseReadiness）。
  另按验收必补：resumeRecordId 断流/重启恢复（同 rrId 同原始问题，事件喂回不重复首轮查询）；
  mapLegalResearchConcurrent 原样保留（signal 贯通受现并发/取消上限）。
- `plugins/dsh-engine/workspace/research/pi-adapter.js`（new）：completeTurn 薄适配——loopback
  纯运输段同 leads.js businessRequest 约束；POST /v1/threads + /turns、SSE
  /v1/threads/:id/events?since_seq= 实读（assistant_text_delta/tool_call_finished/usage/终态）、
  GET 真实 turn 终态；取消/stopAfterToolResult 走现 interrupt 端点（真实终结后台 turn）；
  outputSchema 不发送（DSH-SCHEMA-PAYLOAD-02 拟新增，RESPONSE_SCHEMA_TRANSPORT_SUPPORTED=false
  如实降级，不假称 strict）。
- `plugins/dsh-engine/workspace/research.js`（new，本包首写者）：createResearchService —
  startResearchRun（普通/严格分派；四开关冻结 manifest；就绪门消费现
  GET /v1/juscite.mcp.center/readiness 原样入 run 与报告，不新建状态机）、getResearchRun/
  stopResearchRun/resumeResearchRun、applyResearchQualityGate（draft/partial/verified-sources
  三态分开，minimumDiscoverySearches 仅诊断，无真实正文/分页未完/引用不符/缺争点逐条 gap）、
  applyModelFallbackOnce（A0903：引用契约拒收+fallbackModelId 才二调，同 frozen 输入，两个
  turn usage 分账，传输失败/取消/缺配置零替补）、resolveResearchScope（A0907 四开关独立冻结，
  关外网不给外网工具，法域无库 unavailable）；报告经现 POST /api/juscite-docs/documents/create
  一次建文书；保存失败保 draft+错误绝不标 done；run 状态
  {runId,rrId,threadId,turnId,lastSeq,status,reportDocId,scope,createdAt} 落
  workspace-data/legal-research/runs/。原 109 行首轮/恢复提示词照搬（工具名已映射）。
- `plugins/dsh-engine/workspace/research-record.js`（new，本包首写者）：原 electron/legalResearchRecord.ts
  （main.js 156502-157957/157967-158094 段）语义原样（request/notes/notes-<n>/event-*/report.json、
  render/saveMarkdown/原子写/notes.lock 单写者/recordDirectory realpath 护栏）+ A0308 新增：
  appendResearchEvent 存 raw（完整原 JSON stringify，防 [object Object]）、图片附件只存 ID、
  listResearchEvents 字符分页（items/next_offset/total_chars）、appendNoteRevision（同 run 串行
  单写者+pending 落盘+重启回读收尾+record_changed 具名）；manifest 只引用现 rrId/threadId，
  笔记经注入的 patchResearchNotes 投影现 rr 公共面，不复制事实数据。
- `plugins/dsh-engine/workspace/index.js`（modify，共享文件序 P05-W16 位，只追加）：
  import createResearchService；apply 内 materialJobs 段后挂 researchService（ctx.effect dispose
  中断未完 turn）；3 工具 research_run/research_status/research_stop（defineTool 同款）；5 条
  HTTP 路由 POST /research/run（含 resumeRunId 分支）、GET /research/run?id=、POST /research/stop、
  GET /research/event?runId=&offset=、POST /research/note/update（record_changed→409），全走现
  apiRoute 认证面（exact 路由与现有 /research GET 不冲突）。
- `plugins/dsh-engine/workspace/client/research-client.js`（new，本包首写者）：upstream-legal-ref
  useLegalResearch.ts 界面逻辑移植（240ms 渲染合并/start/stop/逐点缺口）+ A0907 四开关独立复选
  与法域、strict/普通模式选择、A0309 缺口与 partial 保正文不报 done、A0909 replace 处理就绪
  （P04 A1229 未就位时只走普通增量轮询，不假造 replace）；registerResearchPage 照
  video-client.js 同款（ctx.effect CSS + sidebar.pages scope:'case' order 20）。
- `plugins/dsh-engine/workspace/client/workspace-client.js`（modify，共享文件序 P05-W16 位，只追加）：
  顶部 import { registerResearchPage }；apply 内 registerVideoPage(ctx) 后追加 registerResearchPage(ctx)。
- `runtime/src/contract/types.ts`（modify）：TurnItem.toolPolicy 扩为 'none' | {allow: string[]}
  （P05-W16 注释：allow=本回合可用真实 toolId 白名单）。
- `runtime/src/delegate/types.ts`（modify）：DelegateTurnInput.toolPolicy 同形扩展。
- `runtime/src/delegate/turn-manager.ts`（modify）：StartTurnParams.toolPolicy 同形扩展；startTurn
  门校验 none 照旧、对象形态校验 allow 非空 string 数组且成员为真实 toolId 形状（无空白），非法
  同一 RuntimeApiError('validation_error','unsupported toolPolicy',400)；209/281/450 透传点原样
  （对象带过=重开恢复按持久化 JSON 还原同一 allow，不接受扩大）。
- `runtime/src/delegate/pi-delegate.ts`（modify）：narrowedAgentTools 补 allow 求交——目录与现
  isAllowedToolId 静态上限和 skillNarrow 求交后只保留 allow 成员（完整 id 或 own-namespace bare
  名任一命中）；通用 mcp_call 不进严格白名单；解析失败抛 RuntimeApiError 400 拒绝该回合不回退
  全工具；普通回合（无 toolPolicy）路径零改动。
- 客户端构建：build-dsh-client.mjs workspace-client.js → client/index.js（research-client.js 入
  inputs，React 宿主 external，cssInlined）。
- 探针：probes/absorb-P05.suite.mjs 末尾 P05-W16 段（fake turn transport + 合成就绪门 fixture +
  质量门/回退/四开关/记录侧车/record_changed/恢复断言；详见该段内注释）。

## P05-W21 网络检索工具与 provider 原生档位（A0995/A1247/A0625/K0524；2026-12-10）

- 来源与许可：
  - mike（MIT，Copyright (c) 2026 Open Legal Products, Inc.，仓内 LICENSE 全文随
    `workspace/vendor/web-reader/SOURCE.md` 登记面保留）：
    - `webSearchTools.ts` 18–419（createWebTurnState/createChildWebTurnState/
      runSearch/runRead/runWebToolCall、预算常量、私密禁止提示）→
      `plugins/dsh-engine/workspace/web-research.mjs` 整体迁移（擦 TS；write 帧
      字符串→对象；工具名 web_search→web_research；account→注入 sendSearch）。
    - `brave.ts` 36–61 + `http.ts`/`results.ts` → 搜索分支并入 web-search.js 的
      provider 面（不自带 key、不切 keyless）。
    - `pageReader.ts` → web-research.mjs 受控静态读取；按记录卡纠错：不用搜索
      商代读（readThroughSearchService 不搬），PDF 解码接现 `./extract.mjs`。
    - `privateIp.ts` + `mcp/client.ts` 的 validateRemoteMcpUrl/guardedAgent/
      guardedFetch → web-research.mjs 内联闭包（每跳复核并使用标准化 URL）。
    - `llm/pi/webSearch.ts` TurnSearch 1–467 + `engine/tools/providerWebSearch.ts`
      tracker → `runtime/src/delegate/provider-native-search.ts`（擦类型；不搬
      modelLayer；token 前缀改 juscite-provider-search-item:；tracker 预算扣账改
      注入 hooks；handle 映射改名 mapNativeEvents/turn 工具事件形状）。
    - A0625 来源声明义务：mike docs/web-search.md:12-24（三档选择表与计费说明）
      语义保留于 shell 设置页三选说明文字（settings-section-model.tsx）。
  - OpenContracts（MIT）：`opencontractserver/llms/tools/web_search_tools.py`
    100–415 + `constants/web_search.py` → `plugins/dsh-engine/workspace/
    web-search.js` 机械转 Node（SearchResult.format/_RateLimiter/Brave/Tavily
    请求构造/三 search_type/结果与总字符预算逐函数对应；httpx→fetch、
    asyncio→async/await、BaseTool/Django 装配丢弃；_RateLimiter 按记录卡纠错
    =默认滑窗等待可取消，显式 noQueue 才拒绝；密钥改走每插件 namespaced
    keychain，不复制主模型 Key）。
- vendored 依赖（`workspace/vendor/web-reader/`，安装 `npm install --ignore-scripts
  linkedom defuddle undici`，生产依赖闭包整树、剔除测试与 *.md，各包 LICENSE 保留，
  详见该目录 SOURCE.md）：linkedom（HTML 解析）、defuddle（正文提取）、undici
  （连接级每跳私网校验，fetch 与 Agent 同源配对防 Node 内建版本 drift）。
- `plugins/dsh-engine/workspace/web-search.js`（new）：WEB_SEARCH_PROVIDERS 闭集
  ['brave','tavily']；searchBrave/searchTavily（请求形状原样；15s/5s 超时；
  redirect:error）；RateLimiter（30/min 滑窗、等待可取消、rateStatus 状态面）；
  formatResult/formatResults（500/15000 预算截断、不可信标注）；resolveWebSearch
  Config/createWebSearchSender（keychain get/set/del，key 不回显不落日志）；
  registerWebSearch(ctx)（web_search 工具 + GET/POST /api/juscite-workspace/
  websearch/config 拟新增路由）。
- `plugins/dsh-engine/workspace/web-research.mjs`（new）：预算原样（主回合 8/12、
  子代理共享 150/250、单子 10/15·25/40·60/100 preset；先扣搜索/新页、同页
  Promise 合并、缓存分页不另扣、UTF-16 每块 20k、next_offset 无重复）；回合/子
  回合归属仅可信宿主对象（缺可信父标识无子调用入口，不按 thread 跨回合续预算）；
  隐私确认（拟送公开词先经 confirmOutbound，拒绝零外发不扣预算）；私密禁止提示
  原样保留；结果标不可信；日志只记类别/计数。
- `plugins/dsh-engine/workspace/index.js`（modify，共享文件序 P05-W21 位，只追加）：
  apply 末尾挂 registerWebSearch + createWebResearchTools（confirmOutbound 经
  ctx.questions.ask 人确认链路；fetchExternal=ctx.connection.assertOutbound 出站
  闸；sendSearch=createWebSearchSender）；web_research/read_webpage 工具（exec.
  turnId 键回合账本 Map，>64 LRU；exec.signal 取消贯通；inFlight AbortController
  经 ctx.effect 清理在途请求）。
- `plugins/dsh-engine/workspace/client/workspace-client.js`（modify，共享文件序
  P05-W21 位，只追加）：WebSearchPanel（两 provider 密钥输入不回显、选用单选、
  限流等待状态展示）挂现「我的资料」设置面板；POST/GET websearch/config 经现
  runtimeRequest。
- `runtime/src/delegate/provider-native-search.ts`（new）：TurnSearch（patch/
  restore/placeholders/三协议 step 观察）+ createProviderWebSearchTracker +
  createProviderNativeSearch（onPayload/onProviderStreamEvent/finishStep/
  markDeclined 只退一次/release）+ mapNativeEvents。
- `runtime/src/delegate/pi-delegate.ts`（modify，共享文件序 P05-W21 位，只动
  streamFn 与 bundle 回接缝）：PiModelSettings.searchMode（Off 默认）+
  normalizeSearchMode/nativeSearchKindFor；streamFn 在 provider-native 且协议
  支持（responses→openai、messages→anthropic）时给 SDK 选项加 onPayload+
  onProviderStreamEvent（Off 档零改动），流结束经 result() 被动 Promise
  finishStep；PiModelsBundle.setNativeSearchSink（setOutboundGate 同款两段式）；
  delegate 类转发 setNativeSearchSink。
- `shell-source/src/shared/app-settings-types.ts`（modify）：ModelProviderProfileV1
  加 searchMode?: string（沿现 provider profile 保存通道）。
- `shell-source/src/renderer/src/components/settings-section-model.tsx`（modify）：
  「协议与图像能力」details 内原位加「网络搜索档位」三选（Off 默认/provider-
  native/existing-tool）+ 能力/费用说明（查询离机、按 API key 计费）+ 协议不
  支持的不可用原因展示；保存沿现 save(draft)→modelProviderProfilePatch 通道。
- `shell-source/src/main/index.ts`（modify）：provider() 快照透传 active profile
  的 searchMode；`shell-source/src/main/runtime-client.ts`（modify）：
  providerEnv.JUSCITE_SEARCH_MODE 透传（never logged 同契约）。
- 客户端构建：build-dsh-client.mjs workspace-client.js → client/index.js
  （cssInlined，React 宿主 external，同批次一次构建）。
- 探针：probes/absorb-P05.suite.mjs 末尾 P05-W21 段（合成 HTTP 服务 + 虚拟 Key
  预算/隐私/限流 fixture；provider-native 两轮 fixture；详见段内注释）。

## cases 包 P07-W01：doc-practice-ref 笔记域吸收（三本+双链+知识库副本；2026-12-10）

- **来源仓**：upstream-doc-ref（无许可文件＝未授予复制权；业主 2026-12-08
  已定照搬条款照记，对外发布前由业主掌握授权）。来源路径前缀
  `source/out-tests/`。
- **逐件原样复制（12 件，upstream/doc-practice-ref/ 下）**：
  - `main/services/noteLinks.shared.js`、`noteSearch.shared.js`、
    `noteApiError.shared.js`、`noteExport.shared.js`、`noteKbImport.shared.js`
    （唯一改动：原 `import { NOTE_COPY_DOCUMENT_TYPE } from
    './knowledgeImport.shared.js'` 不在复制清单，按原字面值 'note' 内联，头注注明）、
    `shared/noteProjection.shared.js`、`shared/noteHtmlProjection.shared.js`、
    `main/knowledge/retrieval/textSearch.shared.js`、
    `main/db/schema/{notebooks,notes,noteLinksV2,noteKbImports}.js`
    （schema 四件为 Drizzle 定义，按施工单「字段名/约束作为 DDL 依据」原样驻留，
    运行时 DDL 在 notes.js，按施工单闭集列名建表）。
- **换仓口复制（3 件，Drizzle→注入 node:sqlite，规则/函数结构/错误文案逐字保留，
  头注注明来源与改动）**：
  - `main/services/noteSpaceService.js`：export 改 createNoteSpaceService(deps)，
    deps.db=registry.js CasesRegistryStore.db；query/transaction 换
    prepare().all/get/run 与 BEGIN IMMEDIATE/COMMIT/ROLLBACK 短事务；乐观锁
    baseUpdatedAt 换施工单指定的 content_revision CAS；时间列毫秒（同库惯例）。
  - `main/services/noteKbImportService.js`：export 改 createNoteKbImportService(deps)；
    台账列按施工单 DDL（note_revision/wiki_id/import_doc_id/status）。
  - `main/services/noteKbCopyOrchestration.js`：原 doc-practice-ref 生产服务默认实现
    （getDb/knowledgeScanningService/jobScheduler/knowledgeBaseIds）移除，改纯
    deps 注入（生产接线在 cases/notes.js，知识库目标走现 knowledge 插件公开接口
    /api/juscite-knowledge/upload，不直连其库）。
- **本仓新写**：`cases/notes.js`（DDL+迁移+路由+工具+K0211 信封）、
  `cases/client/notes/doc-practice-ref-entry.js`（NotesPage/NoteRichEditor/
  useNoteRichAutosave/noteEditor.shared 移植：React.createElement、API 端口
  /api/juscite-cases/notes*、baseUpdatedAt→baseRevision、容器宽度断点；
  CSS 取编译产物 index-tFEOOHh5.css 的 b3-/nre- 全部 192 条规则原样内嵌 +
  doc-practice-ref token→产品 --ds-* 映射头）。
- **前端依赖**：@tiptap/* 3.29.2（与源仓库 node_modules 实装版本一致；
  doc-practice-ref package.json 声明 ^3.27.1、锁定实装 3.29.2；cases/package.json
  dependencies 精确 3.29.2，--ignore-scripts 安装，esbuild 内联打包，
  React/qrcode 沿宿主 external）。
- **旧入口兼容**：registry.js addNote/listNotes 保持旧返回形状
  （{id, caseId, body, createdAt}），读同新主档；旧 case_notes 表保留为迁移底稿。
- **许可义务**：来源仓无 LICENSE 文件——upstream/doc-practice-ref/ 目录附 LICENSE.txt
  （说明未授予复制权、照搬依业主授权），来源清单见该目录 SOURCE.md。

## knowledge 包 P12-W19 知识按需巡检＋搜索反馈回执＋doc-practice-ref 扫描/索引原件落位（2026-12-10）

- **legal-sidecar-ref（Apache-2.0）蓝本改写件 2 件（knowledge/ 下，非逐字节复制；文件头自带来源声明）**：
  - 来源仓：legal-sidecar-ref（`竞品情报工作区/产品/juscite线/2-观察/legal-sidecar-ref/20261206_克隆/legal-sidecar-ref`，Apache-2.0）。
  - `knowledge/patrol.mjs`（本包新写）：蓝本=`src/legal-sidecar-ref/knowledge_cli.py` autonomy 命令分派
    :2947–3156（recall/graph/conflicts/identity/gaps/skill-draft 只读委派与
    max_sources/limit/max_chars/graph_hops 预算形参）＋`knowledge_autonomy.py`
    reconcile_workspace:7111–7210（有限只读巡检流程）。改了什么：产品按固定决定不搬
    版本化知识对象/CAS/grant/审计头/watcher/定时器，重写为同一 KsHost.call 四个只读端点
    （/wiki/search、/wiki/page/read、/wiki/page/ls、/wiki/raw/read）上的纯投影
    （runKnowledgePatrol/extractCheckableSteps/parsePageSources/extractWikiLinkTargets）；
    不写库、不改外部 Markdown、不建第二知识系统。导出 parsePageSources/
    extractWikiLinkTargets 供探针复用（源=KS vendored extractWikilinks 同款正则）。
  - `knowledge/search-feedback.mjs`（本包新写）：蓝本=`knowledge_feedback.py`
    record_structured_feedback:118–179（六维 outcome/observation/missing_knowledge/
    missing_sources/incorrect_relations/budget_failures）＋`golden_cli.py` feedback
    解析分派:219–237/1017–1050。改了什么：改为搜索时显式签发有界可过期 opaque 回执
    （128 位随机 id、30 分钟 TTL；只存作用域指纹与有序页引用，不存 query/正文），
    存储收敛为本插件 dataDir 下 feedback.db 单文件（node:sqlite，非第二正文库）；
    字段帽 outcome 32/observation 2000/数组各 20 条每条 500、全库 500 条上限、
    过期行惰性删除；重复提交幂等返回 feedback_duplicate。反馈只供人审，不自动改 rank。
- **接线件（本仓既有文件，追加不改既有面）**：`knowledge/client-api.mjs`
  knowledgeClientRoutes 追加三条 POST 路由 /patrol（/wiki/list 核库，不存在具名 404
  patrol_wiki_not_found，禁 ensureWiki 兜底；进行中重复提交具名 409
  patrol_in_progress）、/feedback/issue、/feedback——全部沿用现有 route()/guard/
  readBody/json；`knowledge/README.md` 追加「按需巡检与反馈」「治理边界」「命令动词对照」
  三节（A1189/A1190/A1193/A0863 边界说明并入）；`knowledge/client/`
  `knowledge-client-source.js` 追加 renderPatrolPanel/renderFeedbackButtons 与
  KnowledgeApp 挂接（巡检面板四区+复制按钮；反馈六维表单绑定当次回执，新搜索后旧按钮
  禁用）；`client/knowledge-client.js` 由构建生成（不手改）。
- **upstream-doc-ref 原件落位 20 件（knowledge/upstream/doc-practice-ref/，逐字节复制零改动）**：
  scanning 九件（fileWatcher/fileWatcherState.shared/startupScanner/scanExclusion.shared/
  scanTypes/hashPool/admissionRevive.shared/videoEnrollment.shared/index.js）＋indexing
  十一件（documentReconciliation/jobScheduler/jobScheduler.shared/jobRecovery/
  jobRecovery.shared/indexingPausedState/chunkVersioning.shared/embeddingBatch.shared/
  taskProgress.shared/chunkVectorCleanup/indexingCompletionNotifier）。
  来源路径前缀 `source/out-tests/main/{knowledge/scanning,indexing}/`；全部相对导入
  已带 .js 扩展名，零适配改动。**许可：来源仓无 LICENSE 文件（未授予复制权）——
  该目录附 LICENSE.txt（同 cases/upstream/doc-practice-ref 先例），清单与边界见该目录 SOURCE.md。**
  跨目录依赖未落位，接线归 P05 材料派生索引包；隔离探针以合成依赖注入验证。

## P08-W02 期限与提醒中心来源登记（2026-12-10）

本包取材方式=**只引用文件（语义转写/口径引用），不复制任何外部原件落位**——无原件
文件新增，故无 LICENSE/NOTICE 复制义务；来源声明义务逐条如下：

- **upstream-doc-ref（无许可文件＝未授予复制权，只引用不复制）**：
  引用其口径，未复制任何字节：
  - `source/out-tests/main/reminderCenter.shared.js` buildReminderStatusPayload 的
    摘要口径（unviewedCount=未查看投递行数不去重＝托盘口径；unviewed 按 deadlineId
    去重保最早一条）→ 薬本口径照搬到 `schedule-links/board.js` 的
    `boardRoute('/reminders/summary')`（SQLite 同库薄译：reminder_delivery 表 +
    按 event_id 去重统计）。
  - `source/out-tests/main/services/reminderService.js` 投递状态转移
    （enqueue queued → markSent sent+sentAt → markViewed viewed+viewedAt；
    markAllViewedForDeadline=该期限全部 status!='viewed' 置 viewed）→
    `schedule-links/board.js` reminder_delivery 表的 queued/sent/viewed 状态转移与
    `boardRoute('/reminders/viewed')` 收敛口径；listUnviewed 的 status IN
    (queued,sent) 口径照搬（sent 仍计未查看）。
  - `source/out-tests/main/reminderCenter.js` AD-5 语义（单条点击=markViewed+
    navigate；简报/测试点击仅 navigate 不标已读）→ 壳
    `shell-source/src/main/ipc.ts` showTurnComplete 的 click→/reminders/viewed
    回执只对携带 eventId 的提醒通知挂监听；测试通知不携带 eventId 不增账。
- **legal-rules-cn-refHybridSystem（MIT，只引用不复制）**：
  `backend/apps/reminders/services/reminder_parser_service.py`
  parse_reminders_from_text（209 行起）→ 转写为 JS 纯解析叶
  `schedule-links/board.js` export function parseReminderCandidates（正则/上下文
  span/关键词→八类映射沿母本顺序）。改了什么（施工单改口，母本缺陷不随迁）：
  ① 无时间 time=null（母本默认 09:00——「未指定时间不静默设 9 点」）；② 同一日期
  命中多个时间词各出一候选、去重键=日期+时间+span（母本按纯日期去重会把「同日
  9 点开庭/15 点会见」吃成一条）；③ 坏日期（2026-02-30）进 unparsed 明确列出。
  确认入日程复用现有 POST /events，解析面不写 schedule_event。

改动落位（本仓既有文件，追加不改既有面）：`schedule-links/index.js`
（case_reminders 补 category/origin_json/meta_json 列、八类闭集校验、
getReminder/updateReminder/undoComplete、listReminders category/groupBy、
/reminders/item|update|undo|categories 路由）、`schedule-links/board.js`
（reminder_delivery 表、dispatchReminder 投递账、/reminders/summary|viewed|parse
路由、parseReminderCandidates）、`schedule-links/client/schedule-client-source.js`
（摘要条/来源·八类列/等待区块/编辑表单/撤销完成/文本解析区；构建产物
schedule-client.js 由 build-dsh-client.mjs 生成不手改）、
`cases/client/cases-client-source.js`（同案动作区「本案日程」按钮；产物
cases-client.js 同款生成）、`shell-source/src/main/ipc.ts`（put handler +
showTurnComplete click 回执薄改，与 SYS-01 同文件串行合并）。

## P13-W16（引导与外观：开始使用卡三态、真实就绪检测、头像、旧画像导入、暗色跟随）

来源声明（引用口径与约束，未复制任何外部原件字节）：
- **K0139 竞品原 parseProfileImageDataUrl 及同约束**：`plugins/dsh-engine/workspace/profile.js`
  新增本地函数 parseProfileImageDataUrl——按施工单给定约束本地重写
  （^data:image\/(png|jpeg|webp);base64, 且解码后 ≤524288 字节，否则抛
  「头像须为 512KiB 内的 PNG/JPEG/WebP」），未复制原码。avatar 为 profile.json 可选字段：
  readProfessionalProfile 返回对象加 avatar（string 原样回否则 null，complete 四字段判断不变）；
  saveProfessionalProfile 对 null 删除字段、string 校验后并入、缺省不写入；校验在原子写前，
  伪 MIME/超限具名拒且旧头像保留。
- **K0245 旧画像导入（取消/中止场景）**：profile.js 新增 export importLegacyProfile(saved,current)——
  纯预览不落盘；只补 current 空白字段、已填字段计入 skipped、PROFILE_FIELDS 外键计入
  unrecognized、占位值（未知/未设置/未填写/待补充/暂无/无/N/A/n/a/null/undefined/-）过滤；
  旧件只读不当宿主指令，不改数据根定位、不映射 Claude 目录。index.js 新增
  POST /api/juscite-workspace/profile/import（{legacy,preview:true} 只预览；确认后服务端跑
  importLegacyProfile 再经 saveProfessionalProfile 原子落盘，导入不改写已有头像）。
- **K0072/K0512/K0513 引导卡三态与暗色跟随**：index.js apply() 里 mountProfileRoutes 之后新增
  GET /api/juscite-workspace/capabilities——model=回环读现 settings book 状态路由
  /v1/juscite.settings.book/provider（施工单写作 /v1/juscite.settings.book/state，该路径全仓
  不存在，改用现存在等价路由，探测失败如实 'unknown'）；ocr=复用 intake-document.js 的
  officeRuntime()（本包为其补 export 关键字一字）判随包 tesseract/python 在位；
  editor=宿主 client-bundles 挂载清单判 docs 客户端在位并登记 docs-writing 槽
  （宿主侧无 slots 注册表，client-bundles 为其现存在等价面）。workspace-client.js HomePage
  新增开始使用卡：消费现 /v1/juscite.onboarding.checklist/state 与 /steps/:stepId/complete
  （幂等保 doneAt、未登记 404 提示并隐藏该行、关闭不自动标全部完成）；跳过＝localStorage
  （juscite:onboarding-guide）折叠为「开始使用」小链接可再展开、重启不强制弹出；新增控件只用
  var(--ds-*) 现主题变量与既有 control 样式，不新增颜色常量、不加第二主题开关。
  U0141/U0166 文案约束照办：引导卡无平台兼容承诺、无「已扫描」类完成提示。
改动落位：`plugins/dsh-engine/workspace/profile.js`（readProfessionalProfile/saveProfessionalProfile
按施工单两处改＋新增两函数）、`plugins/dsh-engine/workspace/index.js`（apply 加两路由；profile/
intake-document 两行 import 扩展）、`plugins/dsh-engine/workspace/intake-document.js`
（officeRuntime 加 export 一字）、`plugins/dsh-engine/workspace/client/workspace-client.js`
（HomePage 引导卡、Profile 头像、新增 LegacyProfileImport）；`client/index.js` 为构建产物
（build-dsh-client.mjs 生成，不手改）。无 LICENSE/NOTICE 复制义务（未复制外部原件）。

## memory 包（P15-W01，2026-12-10；来源=开源记忆候选 MemOS apps/memos-local-plugin vendor + 主仓 legacy 契约复制）

- **来源与钉版**：MemOS `apps/memos-local-plugin` @ 固定 commit
  `3a16e5fe3048a209f722806f4123fa2e533588fd`（补读源码/开源记忆候选/MemOS/完整原仓
  备齐并本机构建核验，见同目录 构建与原Core核验.json：build exit=0、production_ci
  62 包、原 Core 十项合成检查全过）。vendor 落点 `memory/upstream/MemOS`（保相对
  目录，700 文件，不带 node_modules/dist；package.json 原样含 `license: MIT` 字段）。
  升级=后续换包票（vendor 即冻结）。
- **许可**：仓根 Apache-2.0（LICENSE 全文复制为 `memory/upstream/MemOS/LICENSE.txt`，
  许可义务第 1 条）；子包 MIT 声明=原 package.json `license` 字段原样保留。不把
  这些文件标成其他宽许可（义务第 3 条）。对外发布披露由业主经
  packaging/THIRD-PARTY-NOTICES.md 掌握（生成物不手改）。
- **vendor 内固定适配**（施工单第三节点名，全部在副本上改，原仓只读；文件头已带
  `[juscite] 来源` 声明）：
  1. `core/storage/repos/traces.ts`：repo 初始化追加只读视图 `juscite_active_traces`
     （LEFT JOIN kv juscite.memory.<id>，COALESCE state=active）；FTS JOIN、vector
     查询（scanAndTopK 表名）、getManyByIds、pattern 检索、模型 timeline
     （listTurnKeys/listByTurnKeys）五类读取换视图；updateBody/updateVector/
     updateReflection 三窄写口与 getById 原样。
  2. `core/storage/repos/kv.ts`：拟增 `listPrefix(prefix,{limit,offset})` 参数化前缀分页。
  3. `core/storage/repos/embedding_retry_queue.ts`：enqueue ON CONFLICT 对源文本变化
     立即重置 pending/attempts=0（原对 in_progress 保留旧 status）；拟增
     `purgeTarget(targetKind,targetId)`。
  4. `core/capture/capture.ts`：CaptureDeps 拟增可选 `editorMetaRepo`（deps.ts 装配传
     deps.repos.kv）；reflect 链评分 await 前取源 kv 修订快照→持久化前同库重读→
     revision 变/state 非 active 跳过该 row（warnings 记 stale）且不进
     capture.done/traces。
  5. `agent-contract/dto.ts`：TraceDTO 拟增可选 `editorMeta`；原必填字段与质量分数字段不动。
  6. `agent-contract/memory-core.ts`：updateTrace 拟增 editor 参数
     {expectedRevision, action:'content'|'state'|'restore', targetState?}；getTrace 拟增
     opts.includeInactive；拟增 kvGet/kvSet/kvDel 窄读写口（编辑元数据/绑定/策略/
     legacy 导入键的同库 kv 访问）。
  7. `core/pipeline/memory-core.ts` 四处固定适配：(1) BootstrapOptions 拟增
     embeddingProvider/embeddingDimensions，装配走 createEmbedderWithProvider（1024 维），
     未传沿原工厂；(2) rescoreInterval 提升 facade 句柄，shutdown 开头 clearInterval；(3)
     updateTrace CAS（同 handle.db.tx 内：kv revision 比较→不等抛
     memory_revision_conflict（ERROR_CODES 拟增项，errors.ts 头注「Adding a code here
     is non-breaking」）→旧正文+元数据写 kv history→updateBody→清 reflection/两向量
     定向 UPDATE→写新 revision）与 getTrace includeInactive；(4) api_logs 无正文：
     memory_add details 只留 traceId/role/action/hasText，memos_search 两写点删
     query/candidates/snippet/stats 正文，只留计数。
- **legacy 契约复制**（来源=upstream-doc-ref，无许可文件=未授予复制权，
  自有授权范围内使用；义务第 2 条文件头声明已带）：主仓
  `runtime/src/memory/contracts.ts` 原文复制 → `memory/legacy/contracts.ts`；
  `runtime/src/memory/memory-policy.ts` 原文复制 → `memory/legacy/memory-policy.ts`；
  仅加来源声明头（两文件均无内部 import，枚举/校验/敏感内容检查语义不变；保原三态
  +AUTOMATIC_MEMORY_CONFIDENCE_THRESHOLD=0.8）。运行期经 Node 26 type stripping
  直接 import .ts（node v26.13.1 实测 scopes 导出可用）。主仓只读未改。
- **本仓新写**（宿主半八件）：`memory/index.js`（四件套 apply；bootstrapMemoryCore
  装配 autoRecovery:false + embeddingProvider loopback dense + 1024 维；六条 G2 路由 +
  四工具 memory_search/create/update/delete；ctx.effect(() => () => disposeAll()) 同步
  setup）、scopes.js（JUSCITE_DATA_DIR homeRoot 具名抛错、ResolvedHome 直构不调
  resolveHome、dbFile singleflight）、host-adapter.js（turn/resolve 冻结快照 +
  threadPolicy=none 零召回零捕获、turn/capture 服务端重查+有界队列 64+去重+3s 预算+
  dispose 清队、thread/bind 先经 workbench/case 核案、records/legacy import/status）、
  embedding-provider.js（businessRequest 同款 127.0.0.1 loopback；dense 路由未就绪时
  embed 具名失败沿原 nullable 降级）、legacy-memory.js（{query,total,memories} 投影、
  CAS 409、导入幂等键 juscite.memory.legacy.<legacyId>、personal/legacy-unassigned
  分流）、notes.js（MD 工作副本 export/import，版本落后抛 memory_revision_conflict）、
  package.json/cordis.patch.yml。
- **runtime 侧共件改动**（施工单第三节点名）：contract/types.ts（ERROR_CODES 拟增
  memory_plugin_unavailable/memory_revision_conflict + STATUS_OF_CODE 两行）、
  host/dsh/context.ts（DSH_SERVICE_KEY_MAP 拟增 modelText 键+注入分支+holder 字段）、
  host/dsh/host.ts（opts.modelTextComplete+buildServices 接线）、cli/serve-entry.ts
  （FileMemoryStore 降只读导入源+具名输出、modelTextComplete 惰性 callback）、
  delegate/pi-delegate.ts（completeText 拟新增，MEM-TEXT-API-01；PS02 message_start
  清槽原样保留）、memory/memory-injector.ts（createFileMemoryTurnResolver 改 loopback
  转发+buildMemoryInstructions 原样）、tools/juscite-gui-tools.ts（四工具补 threadId+
  expectedRevision schema）、server/http-server.ts（/v1/memory 五路由改转发
  memoryPluginForwarderOf）、server/memory.ts（face 层转发 P+memory_plugin_unavailable
  503+memory_revision_conflict 409 具名映射）、plugins.json（patent 之后加
  {"source":"memory"}）。
- **P05-W09/P05-W10 依赖说明**：dense 路由（knowledge 组）未合入——
  embedding-provider embed 每次具名失败（memory_embedding_dense_unavailable），Core
  沿原 nullable 装配路径降级关键词/FTS 检索；语义召回子集（B1-b）待该路由就绪后
  在其包内联调。

## skills 包 P02-W56（技能快捷动作与技能资产补齐，2026-12-10；来源=多来源综合：mike 复制/语义转写 + Klotzkette 复制原件）

- 取材方式=业主 2026-12-08 定的多来源办（mike-workflows、德国现金流缺项原件两家取复制原件，综合优化成一套，不留两份重复实现）。
- **复制原件**（逐字节，`cmp` 实测一致；登记文件随目录）：
  - 六份 `template.docx`：mike-workflows（仓库根 LICENSE=MIT；施工单许可表对仓整体另记「无许可文件（未授予复制权）」保守行，对外发布由业主掌握）`assistant-workflows/<名>/assets/template.docx` → `packaging/assets-src/skills/cross-skill-document-templates/<名>/template.docx`（design-partner-draft/review、dpa-draft/review、msa-draft/review 六位；HEAD `20bed204ce`）；本目录为新建共享资产位，来源登记见其 `SOURCE.md`。
  - 两份德国技能目录：Klotzkette/claude-fuer-deutsches-recht（Apache-2.0，固定 commit `321acb33f650c3f277d97bd6bdffff026065acb5`）`liquiditaetsplanung/skills/liquiditaetsvorschau-3wochen|liquiditaetsvorschau-insolvenzrechtlich/` 整目录 → `packaging/assets-src/skills/<同名>/`。**如实记差异**：固定 commit 中两目录各只有 SKILL.md 一件（git ls-tree 实证），施工单括注的 assets/、werkzeuge/ 子目录上游本就没有（assets/ 在 liquiditaetsplanung 顶层、werkzeuge/ 属其他插件），未虚构搬运；SKILL.md 内 `../../references/…` 相对引用指向原仓 references/（未随目录搬运，SOURCE.md 如实登记不冒称已在包内）。许可义务：LICENSE.txt=仓库根 LICENSE 全文、每目录 SOURCE.md 登记件（非上游内容）；未把来源件标成 MIT。
- **quickActions（A0630）**：mike（MIT）`backend/src/modules/quick-actions/quickActions.service.ts` 字段闭集/排序/CRUD 校验语义转写（非逐字复制；routes.ts:25-83 只作来源线索），薄接现 catalog：workflow_id→原生技能 ID、access 校验→「仍安装且启用」；存 customRoot/quick-actions.json（tmp+rename 原子写）。落点 skills/index.js（帮助函数+三条路由）。
- **U0110/U0101 代码面**（assets.js 尾节 + catalog.js/index.js 薄加，未覆盖他人改动；probe-49 W1/W2 源码钉原样保留）：
  - assets.js 追加 resolveAssetPath（包内/共享资产位解析，安全链复用 resolveAssetReference）、checkReferences（引用回包内成员闭集对账，未在包内报文件名）、validateDocxTemplate/validateSkillPackage（.docx 成员过 zip.mjs 同一最小 ZIP 校验：假 ZIP/缺 word/document.xml 具名拒绝；引用对账出报告不拒装）、installAssets（安装时逐字节复制原二进制附件 + containment 守卫；index.js 原 writePackageFiles 并入此实现，调用点直改）。
  - catalog.js：resolveCatalogLocations 增 assetsSkillRoot（config.assetsSkillRoot > env JUSCITE_ASSETS_SKILL_ROOT），SkillsCatalog.roots() 按存在+去重并入；loadSkillPackage manifest 分支在 PIT #49 containment 原样之上过 resolveAssetPath（存在/拒 symlink）；legacy 分支 assets 不再恒 []（legacyAssets 扫 assets/ 子树，.docx 过校验、全部可解析，否则整包 validation error）；installFromPath staged 包过 validateSkillPackage（fail-closed 不换装；引用未在包内报文件名走具名 stderr，报告不拒装）。
  - index.js：installFromZip 落盘前接 validateSkillPackage；unresolved 随 manifest.json 落 assetReferences 字段。
  - client-source.js：新增 QuickActionsPanel 组件与新挂载点 skills-quick-actions（owner props 的宿主 onAskAgent 发既有对话；需材料动作经现 docs 文档列表拿稳定 document_id/revision）；同一 build-dsh-client factory 重建 client.js，不加第二 React/新加载器。
- **保原 DOCX ZIP 测试与引用检查**：`plugins/dsh-engine/skills/test/assets.test.js`（P01-W57 转写的 workflow_validation 语义）6/6 通过（2026-12-10 实跑）。
- 探针：`probes/absorb-P02.suite.mjs` 末尾 P02-W56 段（三隔离 rig：skills=动作 CRUD/权限/资产校验/德国目录、calc=中国期限计算、docs=模板试填重开；+esbuild 直调 client-source 编译断言）。

## 内置脱敏引擎（P10-W60，2026-12-10）

- 来源 LegalTech CC（MIT，快照 juscite-LegalTechCC-261206-v1.4.1 的 `_support/tool` 目录，整目录 12 件原样，改动只在 `python/lcc_bridge.py` 这个新文件里）；落点 `packaging/assets-src/anonymizer-runtime/python/lcc`；适配层（`python/lcc_bridge.py` 桥与 `packages/engine/` Node CLI/lib）是本产品新写。许可义务件：`python/lcc/LICENSE.txt`（快照 LICENSE 全文，SHA-256 逐位同原件）与 `python/lcc/SOURCE.md`（来源登记）。

## docs 包 P02-W07（导出成品与 PDF 转换：原生 PDF/PDF-A/tagged/LibreOffice docx→PDF/目录刷新/写作区导出接线，2026-12-10 第二轮）

- 取材方式（业主 2026-12-08）：复制原件的来源只有一家=docassemble（原件照搬，
  主审逐文件 review 并优化）；esign-prep-ref 为复制适配（只取 convertLibre/串行机制，
  不逐段堆砌）；其余为本仓既有链接线。
- 来源 1：docassemble（MIT，仓根 LICENSE 实读确认，20261206_克隆只读）——
  `docassemble_base/docassemble/base/data/macros/Module1.xba`（sub PysIndexer
  原件 22-39 行 / sub ConvertToPdf 原件 42-193 行）**逐字节复制**（cmp 实测
  IDENTICAL）→ `packaging/assets-src/skills/legal_document_formatting/scripts/
  macros/Module1.xba`（MPL 2.0 / Apache 声明随原件保留）；原目录无 LICENSE，
  按义务把仓库根 LICENSE.txt 全文复制为同目录 `macros/LICENSE.txt`
  （MIT, Jonathan Pyle）。**2026-12-10 主审改口（业主授权）**：本机
  LibreOffice 26.8.1.1 命令行宏执行面静默失效（首轮施工穷举记录在案），宏
  原件仅作来源留档，不再是执行通道——目录刷新改走 UNO（见下）。
- 来源 2：esign-prep-ref（AGPL-3.0，20261206_克隆只读）——
  `apps/esign-prep-refServer/cloud/customRoute/docxtopdf.js` 只取 convertLibre/
  runWithLimit(MAX_CONCURRENCY=1)/withTimeout 机制转写为
  `plugins/dsh-engine/docs/docx-pdf.js`（new）；不搬全局杀进程、multer 上传、
  Parse 鉴权、S3 上传段与云端点；soffice 候选=JUSCITE_SOFFICE 显式入口+PATH+
  常见安装目录（legacy candidates 的 Node 窄子集，完整探测仍归 Python worker）。
  AGPL-3.0 义务照记：对外分发或联网提供服务须以同一许可公开相应源码或另获作者
  授权；由其改成的文件不标 MIT 或其他宽许可。
- 目录刷新执行通道（2026-12-10 改口实现）：`pdf_worker.py` run_refresh_toc ——
  沿 candidates() 取 soffice；空闲端口 spawn `soffice --headless --invisible
  --norestore --nologo --accept=socket,host=127.0.0.1,port=<p>;urp;` 加独立
  `-env:UserInstallation`（不写用户全局 profile）；用该 LO 安装 program 目录
  自带 python.exe（uno 模块）跑内嵌客户端：连接 socket → loadComponentFromURL
  载入临时副本 → 全部 DocumentIndexes 逐个 update()（与 PysIndexer 等价；无
  索引记 no-op，detail 照记）→ doc.store() 以原过滤器存回 → 关闭 →
  desktop.terminate()。取消/超时沿现 worker 进程控制（soffice Popen
  terminate/kill 兜底 + UNO 客户端 180s 超时）。
- 改动面（按文件）：
  - `plugins/dsh-engine/docs/docx-pdf.js`（new）：convertDocxToPdf（作业级串行/
    signal 取消/timeoutMs 超时/独立临时 UserInstallation/staged 原子发布；坏
    DOCX 结构校验（PK 头+word/document.xml，防 LO TXT filter 兜底出假 PDF）/
    取消/超时无成功件）+ sofficeCandidates 导出。
  - `plugins/dsh-engine/docs/index.js`（共享 modify）：`/documents/pdf-export`
    补 refreshToc 参数（kind 加 +toc 后缀）；新增 `/documents/docx-pdf`（K0510，
    产物 kind=pdf-lo，回读核 %PDF 头，失败行保 error 供重试）与 `/write/export`
    （D010：本次唯一临时 md→docx/from-markdown→严格 status ok；pdf 再经
    convertDocxToPdf；html/doc 具名 unsupported；finally 清临时件；源引用只
    透传不回写）。
  - `plugins/dsh-engine/docs/tools.js`（共享 modify）：OPERATIONS.pdf 加
    refresh-toc；required/入口校验/工具描述与 operation enum 同步
    （pdf=from-docx|native-export|refresh-toc）；refresh-toc 成功按真实产物
    （PK 头 DOCX）判定，不当成功。
  - `packaging/assets-src/skills/legal_document_formatting/scripts/pdf_worker.py`
    （共享 modify）：native-export 加 `--refresh-toc`（临时副本 UNO 刷新后再转
    PDF）；新增 `refresh-toc` 子命令（源 DOCX 零触碰，UNO 计数+回读可开才 ok，
    无索引=no-op 具名标注）；LO 缺失/UNO 失败具名 unsupported。
  - `plugins/dsh-engine/docs/client/vendor/onlyoffice/assets/index-BY2xLzO6.js`
    （共享 modify，薄补）：loadFontsForPdf 加载随包 CJK 静态字体
    NotoSansSC-Regular.ttf 且逐字体失败记录（不再空 catch 静默）；
    convertBinToDocument PDF 分支缺 CJK 字体具名失败（不产文字损坏 PDF）；
    普通 editor.bin 直转 PDF 分支未新增（A0186 合成反例否定）。薄补位置与
    验收边界登记 `client/vendor/onlyoffice/SOURCE.json`（integration_patches
    追加 3 条，original_line=改动前行号 3621/3868/3844）。
  - `plugins/dsh-engine/docs/client/docs-client.js`（共享 modify，只新增）：
    exportNativePdf（同版冻结成套：dirty 先走现 save CAS，并发升版 409 原样
    失败；导出开始记 changeToken，导出中改字只标 draft 快照/baseRevision，
    不假称已存 revision；PDF 独立文件不回存覆盖 DOCX）+ renderPdfOptions
    （PDF/A-2b/tagged 选项渲染函数）；export default 导出两函数（既有
    exportPdf/exportPdfArchive/rendition UI 等他包内容不动）。
  - `shell-source/src/main/ipc.ts`（共享 modify，系统壳桥接）：write:export 通道
    补真实 handler（薄转 P docs /write/export + 原生保存对话框；取消对话框
    返回 canceled 不改盘不发成功通知；文书算法零复制进壳）。
  - `plugins/dsh-engine/docs/package.json`（共享 modify）：files 加 docx-pdf.js。
    upstream macros 资产（scripts/macros/）不在插件 npm files 内（npm files
    不能出插件目录），随 packaging/assets-src 技能资产正本树经
    `gen-assets-manifest.mjs` 全树映射进分发面 resources/skills/…/scripts/macros/。

## P13-W17（案件主档薄补：组合建档、当事人编辑、日志版本材料、回收站、字段级审计，2026-12-10；来源=law-review-local 单来源语义移植 + 自家代码 modify_existing）

- 来源仓：law-review-local（领取交底识别许可 MIT；成员原账登记来源=evidence-fmt-ref
  app/core/audit_trail.py:19-60，A0213 成员卡「选择的实现路线不替代该登记」）。
- 取材方式：本包唯一外部来源=law-review-local；按业主取材方式「来源只有一家的，
  原件照搬后由主审逐文件 review 优化」。本次落点为**语义移植**（JS 转写，非逐字节
  复制）：原 audit_trail.py 的审计摘要/前后值 diff 语义（自由文本超限截断加省略号、
  数值/布尔/原值不截、逐字段 before/after）按施工单第二节 A0213 差异规格以 Node
  标准库（node:util isDeepStrictEqual）在自家 registry.js 内转写为导出纯函数，
  产品形态是自家 JS 模块而非 Python 件——故无逐字节复制件、无随复制目录的
  LICENSE/NOTICE 载体义务；law-review-local 本身识别为 MIT，不构成宽许限制。
  原件已定位（登记初稿误写「本机未检出」，收尾前全工作区检索找到后当场改口）：
  竞品目录 `产品/juscite线/2-观察/evidence-fmt-ref/20261206_克隆/law-review-local/`，
  `app/core/audit_trail.py` 实读核对（只读）：LICENSE=MIT（Copyright (c) 2026
  刘勇）；19–25 行 bounded_value（数值/布尔/None 原值返回、自由文本/对象
  json.dumps 后超限截断加「…」）与 28–58 行 record_field_changes（有变一行、
  未变键剔除、空变化不落行）与本次移植语义逐点一致；两处规格偏差（按码点截断
  vs 原件 len() 字符截断、undefined→null）为施工单 A0213 差异规格要求，非原件
  语义漂移。
- 落点与改动：
  - `plugins/dsh-engine/cases/registry.js`（自家代码 modify_existing）：
    新增导出纯函数 `auditSummary`/`caseFieldDiff`（A0213 语义移植落点，200 码点
    按码点截断加「…」、数字/布尔/null 原值、undefined→null、对象 JSON 序列化后
    同规则；逐键 isDeepStrictEqual 比较收 {field:{before,after}}）；update/setField
    接入字段级审计事件 case.field-update（一动作一事件、零变化不记事件不升版本）；
    K0461 回收站（cases.deleted_at/deleted_from_status 两列、softDelete/restore/purge、
    list/search 滤软删、/cases/delete 改软删、trash/restore/purge 路由）；K0171
    createBundle+/cases/bundle；K0172 updateParty+/parties/update；K0173（主审改口
    2026-12-10：并入 P07-W01 notes 主档，不改 cases/notes.js）case_note_versions/
    case_note_materials 两新表 + /notes/save-version、/notes/item、/notes/materials
    三路由。cases/client/cases-client-source.js 与构建产物 cases-client.js 相应
    五处增量（回收站视图/当事人行内编辑/笔记版本材料面板/首条办案笔记组合建档/
    案件页利冲读面）。
  - probes/absorb-P13.suite.mjs：末尾追加 P13-W17 验收段（本包断言，不改他包段）。
- 许可义务核对：未把上述文件标成 MIT 以外新许可；产品自家代码部分维持仓内既有
  许可口径；PROVENANCE 两处登记义务以本节履行（随包资产无新增外部原件实体文件，
  故无资产目录 SOURCE.md 新增载体）。

## docs 包 P02-W10（文书编辑边界与提案：DOCX 校验预算/HTML 导入净化/提案去重/Word 桥防迟到/外发脱敏，2026-12-10）

- 复制原件两处（随包资产 SOURCE.json 落各自目录）：
  - `docs/upstream/research-tools-ref/`：research-tools-ref `plugins/office/docx.js:1-94`（validateDocx/checkInflated/
    MAX_DOCX_BYTES/MAX_EXPANDED_BYTES/MAX_ENTRIES 原函数照搬，Apache-2.0，LICENSE.txt
    同目录保留）连同其 `vendor/fflate.js` + `fflate-LICENSE.txt` 原样复制；未搬原
    readDocx（research-tools-ref 资源读取器）。明细=该目录 SOURCE.json。
  - `docs/client/vendor/dompurify/`：DOMPurify-3.5.1-64db5871 原发行 `dist/purify.es.mjs`
    原样复制（Apache-2.0，LICENSE 同目录保留），固定版本不改底层解析器。明细=该目录
    SOURCE.json。
- 白名单配置来源：upstream-legal-ref（upstream-legal-ref，无许可文件·业主自有授权口径照搬，
  不设 LICENSE.txt 不标宽许可）`dist-electron/sanitizeHtml.js` 的 ALLOWED_TAGS（:28-64
  原样取出 35 标签）、DOC_LAYOUT_CLASSES 四种版式 class（:65 原样）、safeStyle 拦截式
  （:71-74 原样）→ 落为 `docs/client/html-import.js` 配置常量；实现不照搬其正则标签机
  （由 DOMPurify 白名单承接）。与原件的差异（验收口径）：href/src 只放 https 与
  data:image/（原正则允许 http 的缺陷被白名单覆盖）；style 额外拦 url(（CSS 追踪
  url 不入最终 DOM）；通过的 img 打 data-import-origin 标记（local-data/remote-https）
  供区别显示。
- `docs/client/html-import.js`（new，本包独占）：`sanitizeImportedHtml(html, { window })`
  ——注释剥离沿 upstream-legal-ref :110 原样；其余交 DOMPurify.sanitize（ALLOWED_TAGS/ALLOWED_ATTR
  白名单 + uponSanitizeAttribute 钩子执行 per-tag 属性规则）；实例按 root 用 WeakMap
  缓存（浏览器默认当前 window；Node 探针传 jsdom window）。
- `docs/docx.js`（modify，只动 decode 与新增模块级 inspectDocxBoundary 导出）：
  decode() 在现 extractDocxParagraphs 之前先过 `upstream/research-tools-ref/docx-validation.js`
  validateDocx(bytes)（≤10000 部件/实际 inflate 输出 ≤128MiB/15s inflate 时限，超限抛
  OFFICE_INVALID_DOCX 同名错误）与非法 XML 声明具名拒绝（OFFICE_INVALID_DOCX_XML_
  DECLARATION，声明必须是首个非 BOM 序列）；原 64MiB 与 base64 校验保留在前；原 CAS
  不重写。**边界划分（具名记账）**：research-tools-ref 原 validateDocx 对条目名含 '\' 一律抛
  OFFICE_INVALID_DOCX，与 P01-W12 已落地的 A0058 反斜杠老归档兼容语义（导入原字节
  保留）冲突——inspectDocxBoundary 单次中央目录遍历判定：反斜杠老归档走原读链（不冒充
  已过新边界），其余档案一律过有界原校验；XML 声明两条路都查；结构读不动时交现有
  解析链具名报错。探针 P02-W10 段含反斜杠导入成功回归断言。
- `docs/index.js`（共享 modify，只动 import 区与 apply 内两处）：①模板暂存解析链注入
  改为 guardedExtractDocxParagraphs（validateDocx + 非法 XML 声明具名拒绝，划界同
  decode）——staging 上传/解析入口同面预算校验，正常有表格模板学习不退化；②挂
  `/proposals/*` 路由（mountProposals）。
- `docs/proposals.js`（new，本包独占）：U0070 提案去重服务——node:sqlite 同 docs 库加
  `docx_proposals`（anchor/kind/before/after/author/status/base_revision/verification/
  verification_error/reason/call_id/created_at，沿 docx_changes/原件版本语义，不复制
  来源 JSON 存储）；registerProposal 幂等去重（同 document_id+anchor+kind 的 pending
  同 base_revision 直接返回已有卡 deduped）、变 base_revision 旧卡标 recheck 新卡入库
  （须重核）、批表格回读失败标 verification=partial（部分验证未完成非全成功）；
  listPendingProposals（pending/recheck，includeResolved 可带已决）；decide 接受/拒绝
  （revision 不符 409 沿 docx/changes/ack 同款）。路由：POST /proposals/register、
  GET /proposals、POST /proposals/decide（挂现 apiRoute）。
- `docs/word-bridge.js`（new，本包独占）：U0088 fork 防迟到层——`createWordBridge
  ({ apply, persist, usage, timeoutMs })` 返回 applyWithForkGuard（fork apply 持唯一
  callId 透传底层与 usage；exec.signal 取消/超时后迟到结果按 callId 丢弃——不落盘、
  不记 usage、不重放；close() 后新调用具名拒绝、在途调用按取消拒绝、竞态完成者被关闭
  门禁挡住 persist 不触发；usage 只记真实完成）。P03-W11（A0175 桥本体）非前置（主审
  改口让路），桥就绪后把其 apply 串行叠加到这里；Word 真实宿主连接/外窗无 R Bearer
  属 A0175 宿主面，留集成验收核对。
- `workspace/docx-redact.mjs`（本包独占 modify，新增导出 redactForRelease，原 redactDocx
  零改动）：U0142 外发脱敏独立流程——versioned 选区校勘（selection.version ≠ 本件
  version → REDACT_SELECTION_VERSION_MISMATCH 具名拒绝；find 命中非唯一
  NOT_FOUND/AMBIGUOUS 拒绝）→ 全量过审后才局部节点改写（选区段落 ∪ 规则命中段落，
  rewriteParagraph 同一改写器；规则替换后选区不可定位 → REDACT_SELECTION_CONFLICT
  整体抛错）→ 全或无（无部分产物，外发脱敏不能部分成功）；与 G033 外发净化发布接缝
  保持隔离（只返回 buffer，不落盘不发布）；原件字节从不被触碰（#31 显式本机回复还原
  口径：无 DOCX 映射自动还原，还原属任务/回复层，集成验收核对）。rules/dbPath 都不给
  = 纯选区脱敏（校勘不依赖脱敏库存在）。
- `docs/client/docs-client.js`（共享 modify，只追加）：import `./html-import.js`；
  新增 `importHtmlToSession`（净化后只进同一文档会话/侧栏预览，本地处理零网络，
  本地图片 data 与显式 https 区别标记，未确认不写原件）、`renderProposalsPanel`
  （待建议 vs 已写 native 红线区分、批表格回读失败具名展示）；DocsPage 追加
  serviceProposals/htmlPreview 状态、refreshServiceProposals 拉取（open/receive 静默
  并入）、侧栏「HTML 导入/粘贴」区与提案面板挂载点；export default 增两导出。不动
  P03-W01 既有函数。构建产物 `client/index.js` 由 build-dsh-client.mjs 重新生成
  （esbuild charset=ascii 转义非 ASCII，探针断言前如实解码）。
- `docs/package.json`（共享 modify）：files 增 proposals.js、word-bridge.js、
  upstream/research-tools-ref/docx-validation.js、upstream/research-tools-ref/vendor/fflate.js、
  client/html-import.js、client/vendor/dompurify。

## cases 包 P01-W52 问卷会话文件模型（DAFile 三形态，2026-12-10；来源=docassemble copy_adapt，MIT）

- 来源：docassemble（jhpyle/docassemble）克隆版本 1.10.18，**MIT**（Copyright (c)
  2015-2026 Jonathan Pyle）；克隆目录 `竞品情报工作区/产品/juscite线/2-观察/
  docassemble/20261206_克隆/docassemble/`。随目录登记：
  `cases/upstream/docassemble/SOURCE.md` + `LICENSE.txt`（仓库根 LICENSE 全文）。
- `cases/upstream/docassemble/base/util.py`（本包独占 new）：DAFile 6315–7314 /
  DAFileCollection 7317–7567 / DAFileList 7570–7847 三个类段**逐字**复制（保持原
  类名/继承/编号 variant/list 委托语义与行段注释），另随取同文件 fix_* 698–731、
  DATemplate 8152–8199；DAObject/DAList 基类只取三形态实际调用的方法面（原文逐字，
  问卷收集/问题机不迁）；hooks 分发改 backend 注入（install_file_backend），
  Celery/OCR/S3/qpdf/pandoc/pikepdf 页抽取/docx 渲染/requests 直连下载触即具名
  backend_unavailable；this_thread 为 contextvars 同字段投影；secure_filename 因
  原件依赖 werkzeug 按公开行为等价内联；另有 error.py 三异常类、generate_key.py
  random_string、functions.py get_uid·get_gathering_mode、docassemble_webapp
  utils/filenames.py 三个 secure_filename·get_ext_and_mimetype 纯函数随取。
- `cases/interview-worker.py`（本包独占 new）：JSON stdin/stdout 单作业 worker，
  装载上述三形态原类，按本作业 session file map 提供 SavedFile 本机投影（仅
  路径/metadata/commit/delete，无 S3/Redis；cloud_path 原 None 语义）；DAFileList
  size_in_bytes/path 保持原只首项语义并附 firstItemOnly 标注 + full_list 逐项；
  PDF 页数按原 webapp add_info_about_file 同库 pikepdf 探测，**失败保 error/unknown
  不冒 pages=1**（原件 except 兜底 pages=1 按裁定不复制——偏差记账）；逐页探针每页
  原子写 partial 快照（取消保已成页、缺口如实上报）；finalize 本机投影补一次
  file→file.ext 同步（Windows 无 symlink 特权时保证 fullpath 字节保真）。
- `cases/interviews.js`（本包独占 new，导出 mountInterviews(ctx,{db,apiRoute,json,cases})）：
  cases registry 同库三表 interview_files（施工单列名+private/persistent/variant/
  access_json/meta_json 元数据）、interview_leases（单写者强租约，BEGIN IMMEDIATE
  取租约+revision 校验，旧 revision/他人有效租约提交冲突具名
  interview_lease_conflict）、interview_answers（答案逐版本快照——U0340 ①
  「改上游答案后旧派生值失效、回退可恢复原快照」验收所需，施工单两表之外新增，
  文件头注记账）；授权下载按 case/session/revision（别案 number 404、private=false
  仍需认证 401、名单收回 URL 即失效 403、响应 no-store）；AJAX 同 action token
  幂等（重放返回已记录结果不重复执行业务动作）；server 验证会话/actor 不信
  client read_only 字段（U0331 裁定）。作业输出 manifest 由 Node 在同一
  expectedRevision 快照事务中提交，worker 失败具名 interview_worker_failed 不冒成功。
- `cases/index.js`（共享 modify，仅接线两行）：import mountInterviews +
  apply() 内一行挂载（同 intake.js/notes.js 建 mount 件先例；实读证据#3
  「interviews.js 按同款挂载」）。
- `cases/client/cases-client-source.js`（共享 modify，只追加 CaseInterviewFiles
  组件与 interview 页签，不动他包组件）：手动选件→编号/格式/权限/留存→打开/下载；
  filename 中文保真；总表逐项列数/失败（List 只首项语义标注展示）；退出/重试仍可
  打开（进页读租约+当前快照+总表）；提交冲突保草稿并显示租约提示；reinitialize
  不删原材料/旧快照提示 filesKept。构建产物 cases-client.js 由
  build-dsh-client.mjs 重新生成（一次性，含 W50/W51 既有源）。
- `cases/test/interviews.test.js`（本包独占 new，node:test 直跑）：三组断言
  （①revision 快照/回退/派生失效 ②附件 bytes 往返/中文保真/三形态委托语义
  ③混合 3 页故障/取消保已成页+真实缺口）+ 两窗口并发组（readonly 伪造写被拒、
  旧 revision/lease 冲突保草稿、AJAX token 重放幂等）；合成 fixture（pikepdf
  构造含缺 /Contents 真实缺页的 3 页 PDF），无随机 sleep（取消轮询固定 20ms 步长）。
- `probes/absorb-P01.suite.mjs`（共享 modify，末尾追加一段）：三形态/授权矩阵/
  租约冲突/token 幂等/reinitialize/取消缺口断言 + node --test 真实运行检查。

## P02-W16 调研研判报告落盘与安全导出原语（2026-12-10）

- `shell-source/src/main/upstream/window-lifecycle-ref/printing.cjs`（本包独占 new）：
  来源仓库 **juscite-window-lifecycle-ref阅卷-261205-v1.1.13（无许可文件，未授予复制权；照搬须
  自有授权，不得标 MIT 或其他宽许可）**；原文件
  `source/electron/bridge/printing.cjs`（原账登记 33-53
  canonicalizeLocalPath/isSameLocalFile、194-267 renderHtmlToPdf 完整核复制）。
  具名修正（施工单 A1075 两处）：①onBeforeRequest 原只过滤 file://（原
  228-230 行 urls 过滤只含 file:// 通配）扩成闭集资源拦截（isAllowedByClosedSet：
  http/https/ws/wss/ftp 与未知 scheme 一律 cancel，file:// 只放行
  canonicalizeLocalPath/isSameLocalFile 核验过的自身 HTML 与白名单 PNG/JPEG，
  data:/blob: 内联放行）；②删原 download/诊断 singleton 依赖
  （downloadManagerIfBound/writeGeneratedFile/ensureCapability/recordBridgeError/
  dialog/state.cjs/constants.cjs 全不引），输出路径与中止信号改由参数传入，
  PDF 写盘在本函数内完成（mkdir+writeFileSync 0o600），返回 {path, bytes}。
  保原样：独立 partition、javascript:false、sandbox、A4+preferCSSPageSize+
  taggedPDF、完成/失败都销毁窗口。上层 wrapper（保存对话框/下载会话/诊断分类）
  不搬。宿主接线：`shell-source/src/main/index.ts` printHtmlToPdf 改调本原语
  （createRequire 双候选路径：编译产物同级 → 源码树；backup-bridge 同款手法），
  调用方与返回形状不变；固定文书 PDF 主 worker 仍走现 docs。
- `plugins/dsh-engine/workspace/research.js`（共享 modify，只追加）：追加
  createResearchJobs 工厂（improvePrompt/requestImprove/reportPersist/
  attachReportToDocs）。A0906 improvePrompt 三分支常量/JSON 契约：施工单登记
  原件为 upstream-legal-ref main.js——实搜该仓 main.js 与全部源码无
  improvePrompt/improve-prompt 符号（grep 仅 PDF 渲染文案两处 improve；mike 仓
  backend/frontend 亦零命中），原常量不可得，按施工单+记录卡写明的契约实现
  （三分支 surface drafting/legalTool/chat、返回 original/improved/changed/notes、
  未知主体/金额/日期保占位、只改指令组织；按现 Pi 空侧 turn toolPolicy:'none'
  不带记忆执行并本地验证 JSON 结构）。reportPersist/attachReportToDocs=M017/
  A1168 落盘链（documents/create 只建一次存 reportDocId；update 带读取时
  expected_revision；DOCX 经 /docx/save 附回，不用 /docx/import 重建第二文书）。
- `plugins/dsh-engine/workspace/index.js`（共享 modify，只接线）：import
  createResearchJobs + apply 内创建实例并挂 POST /improve-prompt 叶子
  （取消走同叶 cancelRequestId 分支；施工单接口行具名落点）。
- `plugins/dsh-engine/workspace/client/research-client.js`（共享 modify，只追加）：
  useImprovePrompt（loading/preview/nochange/error 状态；hook 永不自动写回正文；
  迟到响应按序号丢弃）、researchJobClient（done 仅 succeeded，partial 不报 done）、
  ResearchPage 研究问题区改写按钮/取消/预览区。
- `plugins/dsh-engine/workspace/client/improve-shared.js`（本包独占 new，纯函数）：
  improveApplyDecision（apply/preview/noop 三态判定），hook 与探针共用单一实现。
- `plugins/dsh-engine/workspace/recipe-policy.js`（本包独占 new；U0170/C024）：
  记录卡归位——orchestrate.py 并非文书算法，本文件按 C024 显式结构化结果消费落形：
  单条 message_delta 内找 JSON（附文只作数据）、独立校验 intent/params 与目标-意图
  组合（registerRecipeEntry 为 workspace 已注册 C024 配方入口，不在 runtime 读配方）、
  未部署目标拒绝并审计（本机记录拒绝原因/键名不写案情）、合法结构化结果只派一次
  （dispatchedKeys 幂等键）。无技术储备路径（记录卡无 source_files），按卡面契约实现。
- `plugins/dsh-engine/legal/deep-research.js`（本包独占 new；U0170/C023）+ 
  `legal/deep-research-policy.js`（纯函数，探针伪时钟单测共用）：状态只在计划/
  阶段/终态变化刷新；远端退避仅显式配置远端时启用（首等约 10 秒、两次进度相同
  加 5 秒链式累加、服务端 backoff 取大），本机任务无退避轮询；仅终态完成呈现
  技术储备原型本报告（不让二次模型改写），渲染保留引用锚点 [n]/[^key] 禁主动 HTML；
  终态失败/取消不拉报告。deep-research SKILL 原件的 poll/report 模板细节按记录卡
  U0170 归位（无 source_files 路径，按卡面契约实现）；不接 CMA SDK。
- `plugins/dsh-engine/cases/extraction.js`（本包独占 new；A1168）+
  `cases/client/extraction-shared.js`（纯算法，探针直测共用）：分块预算/
  全局 prompt（中文法律用词 JSON 契约）/结构校验（无 quote 不进画像）/
  userOverrides 差量算法。源 global_extract 记录卡未登记可读原件路径
  （target_details 无 source_files），按卡面结构契约落形。存储=现
  registry.cases.db：case_ai_requests 记录每次请求及 result（写入走本模块 SQL，
  读面不经 rowToAiRequest 的 kind 白名单归并），新表 case_extraction_profiles
  （case_id 主键唯一当前画像，施工单列名 case_id/raw_request_id/raw_json/
  overrides/effective_revision）。AI 桥现状如实：start 默认具名 bridge_missing
  （不把现空 bridge_missing 请求当已接），真实模型执行面由 runTurn 注入
  （P workspace 提供，集成验收对接）。主档回写只走现 cases.update 五字段 CAS。
  报告经同一 documents/create→documents/update→docx/save 链落 docs（transport
  取 cases/leads.js businessRequest 纯运输段）。
- `plugins/dsh-engine/cases/index.js`（共享 modify，仅接线两行）：import
  mountCaseExtraction + apply 内一行挂载六路由（/extraction/{start,status,
  profile,overrides,apply,reaggregate}）。
- `plugins/dsh-engine/cases/client/cases-client-source.js`（共享 modify，只追加
  ExtractionProfileTab/OwnWordsPanel 组件与两页签，不动他包组件）+
  `cases/client/own-words-shared.js`（本包独占 new，纯函数：两阶段旗状态机/
  可提交版过滤/逐法官 pull-list/附录文本构建，组件与探针共用单一实现）。
- `packaging/assets-src/skills/in-their-own-words/SKILL.md`（P06-W56 批量导入的
  mike-workflows MIT 资产；本包按施工单只改工具调用段两处——事项上下文带入与
  docs working/verified 产物登记口径，方法全文其余逐字保留；适配记账已写入该
  目录 SOURCE.md）。
- 许可义务：本包复制的外部原件只有两件——window-lifecycle-ref阅卷 printing.cjs（无许可文件，
  头注声明来源与改动；无 LICENSE 文件可随附）与 mike-workflows SKILL.md
  （MIT，LICENSE.txt 原已在目录）。upstream-legal-ref 来源件（research.js 相关）未逐字复制
  任何函数（原符号不可得，按契约实现），无新增披露面。

## P14-W01 本机访问保护增强：MFA 分级门禁与 SMS 第二步验证（2026-12-10；来源=行为参照+全部新写，无复制原件）

- `plugins/dsh-engine/workspace/access.js`（共享 modify；改 createAccessService、
  ACCESS_ROUTES、read、authorize、handle、credential 周边与 mountAccessRoutes 转发）：
  A1008 的 authorize 增加 enrolledMfa 选项（x-juscite-assurance: mfa 头映射，已登记
  totp/sms 因子未升阶 403 access_step_up_required，未登记不受影响，查询异常沿现
  503 脱敏）；A0456 新写 SMS 第二步四路由（sms-setup/sms-setup-confirm/sms-verify/
  sms-disable）与模块级导出 issueOtpChallenge/verifyOtpChallenge 六位码挑战原语
  （P14-W06 sso/资源 OTP 复用同一对，不复制第二份）；登录两段化（绑定后口令通过先发
  短信挑战，sms-verify 通过才建会话）；account.json 增可选 smsMfaEnabled/smsPhone
  （version 仍 1，缺省 false/'' 兼容旧档）。发送通道由 index.js 注入 sendSms，本文件
  不含任何 Twilio 调用。
- `plugins/dsh-engine/workspace/index.js`（共享 modify，仅 apply() 内 mountAccessRoutes
  调用处）：config.accessSms={endpoint} 配置时构造 sendSms 注入（assertOutbound 域名
  门 + keychain 读 'workspace.access.sms.token' 作 Bearer + AbortSignal.timeout(10000)
  + 非 2xx 抛错）；未配置不传该参数。
- `plugins/dsh-engine/workspace/client/workspace-client.js`（共享 modify，只动
  AccessPanel/access/accessErrors）：新增「短信验证」页签（绑定状态尾号/发送挑战/
  确认绑定/停用）、8 条 SMS 错误中文映射、登录两段视图（smsRequired→验证码输入）。
- 来源声明（对应施工单 A0456 取材义务）：docassemble
  docassemble_webapp/docassemble/webapp/users/views.py（MIT；:765 起 mfa_setup/
  mfa_sms_setup 流程与 :855 send_sms）**只作流程行为参照（设置先升阶→向新号码发挑战
  →验证通过才绑定），未逐字复制任何代码**；mike/backend/src/middleware/auth.ts
  （:331 requireMfaIfEnrolled / :25 reportMfaAssuranceFailure）同为行为参照，未复制。
  Prism 邮件 OTP（K0216）、org-lifecycle-ref Google OAuth（C109）按施工单整体不引入。本包全部
  新写，无技术储备入仓，无新增 LICENSE/NOTICE 义务；docassemble MIT 声明仅本段引用
  记录，不改变本仓许可。

## P08-W06 案件域复查与三份方法迁移（2026-12-10）

- **legal-work-methods-ref（Apache-2.0，复制原件落位）**：
  - `commercial-legal/skills/renewal-tracker/SKILL.md`（整取，A0028）→
    `packaging/assets-src/skills/claude-commercial-renewal-tracker/SKILL.md`
    （文末并列 `references/renewal-register.yaml` 字段参考复制件）；仅三处适配：
    ①本地工具调用名接现 skills/Pi 约定；②持久登记走 Juscite cases 合同登记
    （contracts.js 共享主档，不维护 YAML 第二真相源）；③节假日未知写 UNKNOWN
    并显示原始日期，不套美国联邦日历/诉讼顺延。来源与逐处适配见该目录 SOURCE.md；
    原目录无 LICENSE，按义务把仓库根 LICENSE 全文复制为该目录 LICENSE.txt。
  - `employment-legal/agents/leave-tracker.md` ＋ `employment-legal/skills/log-leave/SKILL.md`
    （两件合并，A0333）→
    `packaging/assets-src/skills/contract-domain-labor/references/leave-tracker.md`；
    删 log-leave 的 5 工作日/15 日/75% 硬编码与"自动提醒"假话术（改：提醒须用户明确
    创建、周期执行不自动发解雇/拒绝休假/HR 消息）；agent 主体（真实排班/并行时钟/
    研究规则/USERRA 申请窗与雇主义务分列）全文保留。见该目录 SOURCE.md。
  - `litigation-legal/agents/docket-watcher.md`（整取，A0399）→
    `packaging/assets-src/skills/trial_scheduling_and_deadline_monitoring/references/docket-watcher.md`；
    删 Trellis/PACER 自动连接与 Slack 自动发信话术（改：连接与发送须真实已配置且用户
    操作）；两条不信任规则与 quiet≠clean 原话逐字保留。见该目录 SOURCE.md（新建）与
    该目录 LICENSE.txt（仓库根 LICENSE 复制件）。
- **dunning-billing-ref-org（AGPL-3.0，只引用不复制）**：A0536 母本
  `dunning-billing-ref-server/dunning-billing-ref-server-ejb/src/main/java/com/jdimension/dunning-billing-ref/services/ArchiveFileService.java`
  getAllWithMissingCalendarEntries（4189/4223 反连接+类型参数）的"有效案集合反连接
  开放日程/按类型过滤"语义 → `cases/workbench.js` calendarCoverage 只读读面 +
  `schedule-links/board.js` /coverage 聚合路由（SQLite 同库聚合改写，未复制任何字节；
  AGPL 义务不因语义引用触发，未复制原件落位）。
- **插件代码改动落位**：`cases/workbench.js`（CASE_COLUMNS 加 required_event_kinds/
  review_waiver_reason 两列、createCaseWorkbench 加 calendarCoverage、
  mountCaseWorkbench 加 /calendar-coverage 路由）、`schedule-links/board.js`
  （/coverage 聚合路由）、`butler/index.js`（第四条纯函数 ruleCaseCalendarCoverage +
  巡检核第四段）、`cases/contracts.js`（deal_contracts 表 8 个续约窗口列 ALTER、
  gradeRenewalWindow 分级纯函数、renewalGrade 人工批处理）、`cases/intake.js`
  （case_intakes 加 docket_json/deadline_leads_json 列、/docket 与
  /deadline-leads/confirm 路由、list 路由 caseId 筛选）、`cases/leave-register.js`
  （新模块：leave_register 表/并行 clock 结构/listDecisionPoints/提醒经 businessRequest
  投 butler tasks）、`cases/index.js`（挂载 mountLeaveRegister）、
  `cases/package.json`（files 加 leave-register.js）、
  `cases/client/cases-client-source.js`（日程复查区块/续约窗口面板/休假登记面板/
  来文监查页签四区块；产物 cases-client.js 由 build-dsh-client.mjs 生成不手改）。

## P13-W112 访问保护与会话边界（本机回归＋客户端过期处理＋壳清态去重，2026-12-10）

- **性质**：K0148/K0149/K0170 零重写（access.js 现面直接回归验收）；K0218/C090 为现有文件小改。
- **plugins/dsh-engine/workspace/client/workspace-client.js**（共享 modify，只动 `access` 与
  `HomePage` 两个函数及其近邻）：access() 错误分支在 `access_login_required` 时广播
  `juscite:access-expired`（带 message）；新增模块级 `installAccessExpiredListener(onExpired)`；
  HomePage 接 listener 置停本页请求开关（refresh/run 双门控）、渲染过期横条
  （`data-access-expired`，文案含「未保存的文书可先另存」，不做任何自动清缓存动作）与
  503 类「访问保护服务暂不可用，请稍后重试」提示（`data-access-unavailable`，不改登录态
  显示）；「去登录」派发现有 `juscite:access-changed` 让壳切到现 profile 槽 AccessPanel
  登录视图。不改 AccessPanel 复位、homeRequest、qrcode 等。产物 `client/index.js` 由
  build-dsh-client.mjs 生成不手改。
- **shell-source/src/renderer/src/components/AccessBoundary.tsx**（本包独占文件）：模块级
  `let lastReloadAt = 0`，authenticated 跳变的 `window.location.reload()` 加 500ms 去重窗
  （同一跳变并发 focus/poll 只清态一次）；清态语义与首装恢复码例外不变，模型上游 401 /
  runtime 断开分支不加清账户行为。原文件无 LICENSE/NOTICE（自家产品壳源），本仓不新增宽许可标注。
- **探针**：`probes/absorb-P13.suite.mjs` 末尾 `P13-W112` 段——隔离数据根直调 access.js
  （合成 keychain、可控 30s 窗时钟）回归 K0148/K0149/K0170 清单；rig 复刻 serve-entry.ts
  业务 authorize 门禁验外部访问边界（401/503 分判、重登仅当前授权对象）；真构建产物
  index.js 经 `__ModuleLoader__` 装载进 jsdom 渲染过期横条/503 提示/请求停止/草稿保留；
  AccessBoundary 去重窗以渲染测试断言（并发 status 跳变 3 次 → reload 1 次，窗过期可再 reload）。
- 本包未复制外部原件（无新 LICENSE/NOTICE 义务）；workspace 包 MIT 口径不变。
## P13-W36 更新器策略三件（desktop-manifest 启动校验、Windows 强更判定与请求防缓存、更新失败归因，2026-12-10；来源=juscite-window-lifecycle-ref阅卷-261205-v1.1.13 复制原件 + 自家代码 modify_existing）

- **来源登记（主审集中令 2026-12-10：登记集中本档，成品代码零文件头来源声明）**：
  - 来源仓库：`juscite-window-lifecycle-ref阅卷-261205-v1.1.13`（无许可文件＝未授予复制权，NONE；条款照记不得标 MIT 或其他宽许可；源仓根与 source/electron/bridge/ 均无 LICENSE/NOTICE/AUTHOR 文件可随目录保留，故目标目录无 LICENSE.txt 可复制）。
  - `source/electron/bridge/manifest.cjs`（validateDesktopManifest 77-113、resolveManifest 113-123 及纯 helper compareSemver/isSemver/validateManifestShape）→
    `shell-source/src/main/upstream/window-lifecycle-ref/bridge/manifest-policy.cjs`。改了什么（施工单具名适配）：①导出签名改 validateDesktopManifest(manifest, environment, { signatureVerified })——false/缺省直接返回 { accepted:false, block:false, reason:'unsupported', disabledCapabilities:[] }，删除源『非 test 静默忽略』装配与 test 占位签名分支（environment 保留签名位不参与判定）；②删原 fetchDesktopManifest 网络取件函数（manifest 取件由宿主 updater.ts 受信流程承担），nowSecs 内联；③resolveManifest 首参由 frontendUrl 改为已取回的 manifest，软失败语义原样；④原 compareSemver(BRIDGE_VERSION,…) 常量改 options.currentBridgeVersion 注入（updater.ts 传 app.getVersion()），未注入跳过 minBridgeVersion 比对。shape 字段集/全部报错文案/秒级时间窗/securityUpdateRequired→block/minBridgeVersion 高于当前→block/disabledCapabilities 透传逐行保原样。
  - `source/electron/bridge/updater-http.cjs`（整文件）＋ `source/electron/bridge/updater-runtime.cjs`（73-77 行 readForceUpdatePolicy）→
    `shell-source/src/main/upstream/window-lifecycle-ref/bridge/updater-policy.cjs`。改了什么：两文件纯函数合成一件逐行复制不改算法（UPDATE_MANIFEST_REQUEST_HEADERS 含 Cache-Control: no-cache, no-store, max-age=0、appendUpdateManifestCacheBuster 含文件级 manifestRequestSequence、createUpdateManifestRequestOptions、readForceUpdatePolicy）；不复制两文件的 Velopack/MAS/dmg 运行时装配（createDesktopUpdaterRuntime/resolveWindowsUpdatePolicyUrl 等）。
- **自家代码 modify_existing（无外部来源）**：
  - `shell-source/src/main/updater.ts`（check/fetchManifest/failureInfo 及模块级新增）：fetchManifest/check 请求换 updater-policy.cjs 的 no-store 选项＋防缓存 URL；signatureVerified=latest.json 域名匹配（跨 origin 重定向即 false）；validateDesktopManifest 结论只进 lastStatus/诊断不改检查流（unsupported＝无有效策略，本地功能照常）；readForceUpdatePolicy 判定仅在版本严格相等且受信路径置 securityUpdateRequired；classifyUpdateFailure 规则表（ENOSPC→disk_full、ERR_TLS*/CERT_*→tls、404/ENOTFOUND→not_found、ETIMEDOUT/AbortError→timeout、ECONNREFUSED/EAI_AGAIN→proxy、其余 unknown）经 redactSecretText 脱敏落日志，lastStatus 只带 cause 代码；模块级 lastStatus＋getLastStatus/getState 透传供设置页回显。
  - `shell-source/src/renderer/src/components/settings-gui-update.tsx`（GuiUpdateControl）：加载时经现 gui:update-state 通道读 lastStatus 回显（上次检查时间/结果/候选原因文案映射六条/失败时手动下载完整安装包标签沿用现 openExternal 路径）；不写确定性因果、不加遥测。
  - `shell-source/package.json`＋`shell-source/package-lock.json`：dependencies 显式声明 semver 7.8.6（现 runtime 同版本，npm install --prefix shell-source 生成 lock 条目）；不引 electron-updater/Velopack。
  - `probes/absorb-P13.suite.mjs` 末尾 P13-W36 段：本包断言（合成 feed 六种 manifest、四类错误注入、no-store/防缓存抓取核对、未验签伪造忽略、lastStatus 回显与渲染分支）。
## P01-W55 桌面外壳材料口：原生文件选择/附件上下文注入/PDF 阅读序（2026-12-10；来源=mike 复制原件 + juscite-window-lifecycle-ref阅卷-261205-v1.1.13 extensionFilters 逻辑 + 自家代码 modify_existing）

- **来源登记（主审集中令 2026-12-10：登记集中本档，成品代码零文件头来源声明）**：
  - 来源仓库：`mike`（MIT，仓根 LICENSE Copyright (c) 2026 Open Legal Products, Inc.；MIT 条款允许复制，许可文本已随目录保留）。
    - `backend/src/lib/pdfTextOrder.ts`（整文件 327 行，逐字复制 byte-identical 11742 字节，不改算法/字段）→ `shell-source/src/renderer/src/lib/pdf-text-order.ts`。原文件自带 MIRRORED FILE 头注释一并照搬（原件原文，非本仓新加声明）。
    - `backend/src/lib/pdfTextOrder.test.ts`（vitest）＋ `packages/pdf-text-order/cases.json`（11 份共享几何用例）→ `shell-source/src/renderer/src/lib/pdf-text-order.test.ts`。改了什么（转写适配）：vitest describe/it/expect → node:test describe/it + node:assert/strict（施工单检查入口指定 `node --test` 直跑）；11 份用例与原回归用例内嵌（自包含，不依赖源仓路径）；相对导入带 `.ts` 扩展（node 原生 TS 解析要求）；`shell-source/tsconfig.web.json` 加 `allowImportingTsExtensions: true`（noEmit 已开，保持手动 `npm run typecheck` 可用）。
    - 许可义务：被复制目录 `backend/src/lib/` 无 LICENSE/NOTICE/AUTHOR，已按义务把 mike 仓根 LICENSE 全文复制为 `shell-source/src/renderer/src/lib/LICENSE.txt`（1103 字节）；不把上述文件标成 MIT 以外宽许可（其本身就是 MIT，照实保留）。
  - 来源仓库：`juscite-window-lifecycle-ref阅卷-261205-v1.1.13`（无许可文件＝未授予复制权，NONE；条款照记不得标 MIT 或其他宽许可；源仓无 LICENSE/NOTICE/AUTHOR 可随目录保留）。
    - `source/electron/bridge/files.cjs` 的 `extensionFilters(accept)`（135-155 行）→ `shell-source/src/main/files.ts` 新增导出 `extensionFilters(mimes: string[]): { name: string; extensions: string[] }[]`。改了什么（施工单具名适配）：①accept 字符串参数改 MIME 数组；②展开表由源仓 MIME_BY_EXT 改现 `mimeTypeFromPath` 的 MIME 集（png/jpg/jpeg/gif/webp/bmp/avif/ico/pdf/docx/json，image/* 展开既有支持后缀集）；③未知 MIME 返回空数组不猜（源同义）；④返回形由裸扩展名数组改单条 `[{ name: '材料文件', extensions }]` 对话框过滤器（名沿源「材料文件」，扩展名去点沿 Electron filters 惯例）；源 fileHandles/TTL 句柄系统与 300 上限不搬。
- **自家代码 modify_existing（无外部来源）**：
  - `shell-source/src/main/files.ts`：`mimeTypeFromPath` 的 if/endsWith 链改由模块级 `MIME_SUFFIXES` 表驱动（条目顺序=原链顺序，行为逐条等价，正反向同源）；新增 `IMAGE_SUFFIXES` 与 `extensionFilters`。READ_TEXT_MAX_BYTES/readTextCapped/assertSafeSegment/resolveInside 等其余全部不动。
  - `shell-source/src/renderer/src/components/knowledge-base/PdfJsPreview.tsx`：新增模块级 `readingOrderedTextContent(textContent, viewport)`——页 items 先经同一渲染视口 `convertToViewportPoint` 归一（y 取负还原 y-up；`rotation % 180 !== 0` 时宽高交换；无 transform 的 marked-content 项不猜、整页回退原序），再调 `orderTextItemLines` 重排 items；`PdfSelectablePage` 文字层构造点（`new pdfjsLib.TextLayer({`）改喂排序后 textContent——每项自带 transform 故几何定位不动，仅 DOM/选择/复制顺序走视觉行序。`extractPdfTextFromBase64` 与其余不动。
  - `shell-source/src/renderer/src/components/Workbench.tsx`：新增模块级导出 `buildTurnContextSuffix(previewTarget, workspace, attachments)`（A0871 注入段构造：仅当有同工作区（normalizeWorkspaceKey 相等）打开的文件预览时返回 `<turn_context>` JSON 段，载荷 {preview:{path,line?,column?}, turnAttachments:[{id,name,mime}]}；现壳无 docId/revision 概念，按记录卡写实际存在的 path/line/column 不编造）；`prepareChatMessage` 提升当前 thread workspace 计算到两分支共用，仅 `route==='chat' && rightPanelMode==='file'` 时构造注入段，两个返回点经 `withTurnContext` 追加（displayText 不含该段；注入生效且无 skill/emptyDisplayText 时 displayText 回退用户输入，防元数据漏进可见时间线）；关闭预览/切案后 filePreviewTarget 由既有 workbench-layout 清空逻辑置 null 不注入。`handleSendAsync` 其余、sendMessage 附件通道不改。
  - 探针：`probes/absorb-P01.suite.mjs` 末尾 P01-W55 段——真源码切片转译（ts.transpileModule CommonJS，fake require 下 electron 退化字符串）直驱 files.ts extensionFilters/resolveInside、PdfJsPreview 归一助手＋真 pdfjs-dist PageViewport 开合成 /Rotate 90 单页 PDF 对照视觉行序、Workbench prepareChatMessage 切片 fake env 四路零注入与 displayText 断言、FloatingComposer 粘贴 199/200 分界与 File 内容、load-juscite-diagnostics 真实事件/无伪耗时/重试清错保记录；共 59 条断言。
- 本包未产生随包资产目录（无新 SOURCE.md 义务）；prod 代码零文件头来源声明。

## knowledge 包 P05-W09 材料派生索引与向量工作器·索引与向量半包（A0971/A1235；2026-12-10）

- **upstream-doc-ref 原件落位与适配 17 件（knowledge/upstream/doc-practice-ref/main/，来源 `source/out-tests/main/`；来源仓无 LICENSE——目录既有 LICENSE.txt 与 SOURCE.md 沿用 P12-W19 先例，本包未改这两个文件）**：
  - 逐字节复制零改动 7 件：`utils/id.js`（generateId/ulidx）、`knowledge/retrieval/ftsSchema.shared.js`（FTS_TABLE/FTS_DDL/ensureFtsTable）、`knowledge/retrieval/textSearch.shared.js`（segmentCjkForFts/buildFtsQuery）、`vectorStore/lancedbSparse.shared.js`、`vectorStore/lancedbSparseSearch.shared.js`、`knowledge-engine/embedding/sparseTypes.js`、`knowledge-engine/embedding/sparseTokenizer.js`（原样保留本地分词与 max_length/truncation 逻辑；超长拒绝在 materials.encode API 层做 513 探测，tokenizer 内不静默截断）。
  - 复制后适配 10 件：
    - `vectorStore/index.js`：getEmbeddingDimensions 原硬编码 1536（TODO 注释自认）改固定 1024（BGE-M3 dense），ULID_REGEX/isValidChunkId 原样保留。
    - `indexing/sparseEmbedding.js`：删原 15 行 getGlobalModelManager/isSparseVectorFeatureEnabled import 与 NOOP 隐性成功分支；改从 materials.encode({texts:[content],kind:'sparse'}) 取稀疏（setMaterialsService 由 createMaterialService 装配注入）；encodeSparseForChunk 保持 {available,sparseValues,sparseIndices} 供原索引链，失败 return {available:false,reason:'<具名>'}；context.signal 透传 materials.encode。
    - `knowledge-engine/embedding/sparseEncoder.js`：保 SparseEncoder 类、ensureReady（仅调 modelManager.ensureModel）与 available 状态算法；构造第二参改注入固定方法面（materials 的 sourceManager_adapter：ensureModel 非 bge-m3-sparse 抛 unknown_embedding_model、access 权重文件后返回路径，不实现 verify/getDescriptor/download）；encodeSparse 开头优先走 materials.encode（同一次 forward 已含 sparse，不发起第二次模型推理），materials 不可用再落原 inference.runSparse 路径。
    - `knowledge-engine/worker/onnxWorkerProtocol.js`：保 timeout/unavailable 错误码，新增 ONNX_REQUEST_CANCELLED_CODE（cancel 仅排队标识）；原 image helper（toWorkerImageSource/aggregateOcrLines/PDF scale 常量）保留在文件内但不导出，本包任何模块不导入。
    - `knowledge-engine/worker/onnxWorkerClient.js`：utilityProcess→node:child_process.fork（stdio ['ignore','ignore','pipe','ipc']、serialization 'advanced'、windowsHide），postMessage→send；仅保 request/pending/id/timeout/handleMessage/handleExit/崩溃重启 2 次上限（MAX_RESTARTS=2，5 分钟滚动窗）/懒启动/降优先级；删 OCR/方向/布局方法及其依赖；request 增 signal 形参：排队中摘除并 reject，活动 ORT 推理登记 abortedRequestIds、迟到 response 丢弃不提交索引，不杀共享进程；新增 runEncode（encode 消息）与 runSparse 透传 signal。
    - `knowledge-engine/worker/onnxWorkerServer.js`：只保 initialize/status/sparse/dispose 与会话管理，新增 encode/dense（同一次 session.run(feeds,['dense_vecs','sparse_vecs']) 两个命名输出）；删 Canvas/PDF/OCR/方向/布局全部 imports 与分支；runSparse 按固定 sparse snippet 改写：取命名输出 sparse_vecs（[1,T,1]），绝不用 outputNames[0]（原 94 行删除）；special_ids 固定 [0,2,1,3,250001]（forward-probe.json 已验 all_special_ids，禁止只排 0/1/2/3 漏 250001）；按 inputIds 聚合 max 权重、词 ID 升序输出；dense 返回 dense_vecs 原始 1024 维 number[]，不二次 mean pool、不用 1536 常量。
    - `knowledge-engine/infrastructure/onnxRuntimeManager.js`：保懒会话/并发初始化/HEAVY_MODEL_IDS/会话熔断；getOnnxSessionOptions 增 intraOpNumThreads 2/interOpNumThreads 1（同真实探针）；collectOnnxNativeDllDirs 改显式传包根（deps.packageRoots），删 process.resourcesPath/app.asar.unpacked 自动搜索；初始化失败降级标记改 ['embedding','sparse_vector']（本分包无 OCR）。
    - `vectorStore/lancedb.js`：(a) 连接路径直接用 fixed rootPath，删 doc-practice-ref_WORKSPACE_SUBDIR='.doc-practice-ref-workspace' 拼接与 VECTOR_DIR_NAME；(b) _tables/_initPromises/_caseWorkspaceMap/sparse 缓存键全改复合键 `root|caseId|generation`（原单 caseId 键删除），不同 root/generation 不串缓存；initialize(caseId, rootPath, generation)；(c) 删 schema 错误 dropTable 重建分支（会清全案），改抛 VECTOR_SCHEMA_MISMATCH，由 materials.rebuildVectors 建新 generation 回填后切指针；sparse 读取错误抛 SPARSE_READ_FAILED 具名，不 return []；显式 Arrow sparse 可变长 List 列与旧表原地迁移逻辑原样保留。closeLanceDBForWorkspace 改名 closeLanceDBForRoot。
    - `indexing/indexingPausedState.js`：暂停状态从 .doc-practice-ref-workspace/indexing-state.json（原第 10 行 PAUSED_CASES_STATE_FILE）改存 material-index.db 新表 material_index_state(case_id PRIMARY KEY,paused,reason,updated_at)（DDL 由本文件导出、openMaterialsDatabase 执行）；持久化失败抛给 UI（原吞错改抛）；库读失败抛 MATERIAL_INDEX_STATE_READ_FAILED，不得当『未暂停』自动开跑；签名保持 (caseId,isPaused,directoryPath,reason) 兼容原调用点。
    - `indexing/embeddingBatch.shared.js`：EMBEDDING_BATCH_SIZE 16→32（A1235 差量，与 evidence-fmt-ref rag_child_index 的 32 条嵌入批次一致）；其余算法原样。
- **P12-W19 先建文件的既有内容零覆盖，只做施工单点名的具体修改**：
  - `indexing/jobScheduler.js` 四处：(a) 删 `import { BrowserWindow } from 'electron'`，emitDocumentStatusChanged/emitDocumentProgressChanged 改写内存轮询面快照（publishDocumentStatus+uiSnapshotRevision），消费面 getIndexingUiSnapshotRevision/listDocumentStatusSnapshot 导出；(b) runIndexJob 解析阶段接注入参数 parseWorker（setParseWorker，P05-W15 材料解析 worker），未注入时具名 PARSE_WORKER_NOT_WIRED 跳过解析阶段不建假任务，非 video/OCR 链同传本作业 abort signal；(c) createPendingJobsBatch 删 isEmbeddingReady 硬挡（原 81–83 行）——解析/位置/FTS 完成即可建任务可查，embedding/sparse 未就绪不阻断、状态分开显示；配额只作资源提示；(d) cancelCaseIndexing 改顺序：先逐本 case running 作业 abort→await waitForCaseJobsToSettle→DB 仍 running 的作业持久标 cancelled/INTERRUPTED；embedding 阶段 encodeSparseForChunk 同传 abort.signal。
  - `indexing/indexingCompletionNotifier.js`：删 electron Notification import 与弹窗；emitIndexingCompletedNotification 改经 setIndexingCompletionStateWriter 注入的 writer 写 material_index_state/作业计数供本插件 status 轮询（writer 由 openMaterialsDatabase 装配）；evaluateIndexingCompletion 纯函数原样。
  - `indexing/jobScheduler.shared.js`、`jobRecovery.js`、`jobRecovery.shared.js`、`chunkVersioning.shared.js`、`taskProgress.shared.js`、`chunkVectorCleanup.js`：施工单改法只有复制类话术（P12-W19 已按同源落位），本包对这六件无事可做；已验收确认本包要用的导出全部在位（pickSchedulableJobs/isDeadlockForActiveCases/createSchedulerSnapshot/MAX_CONCURRENT_JOBS=2、recoverInterruptedIndexJobs、buildRecoveryMutationPlan/buildRecoveryReport、buildChunkVersionTransitionPlan、pruneDocumentVersionVectors 定向删除）。
- **新写 3 件**：
  - `knowledge/materials.mjs`（拟增文件，固定决定 §2 公开更正）：openMaterialsDatabase（mkdirSync dataDir→node:sqlite DatabaseSync(resolve(dataDir,'material-index.db'))，按 fixed_contract.proposed_ddl 原文执行五表四索引 CREATE（knowledge_documents 含新增列 source_document_id/source_revision），再执行 FTS_DDL 与 material_index_state DDL，并装配 pausedState/completion 两个写面）；createMaterialService({dataDir,embeddingModelDir,clock,resolveSourceRevision,encoder})→{search,encode,commitIndex,rebuildVectors,status,close}：search 保留唯一入口、未接 P05-W10 检索链前抛 search_unavailable(503)；encode 1..16 条非空校验、本地 tokenizer（BGE 目录 tokenizer.json）513 探测超长抛 embedding_input_too_long(422)、私有队列单飞并发 1、specialIds 固定 [0,2,1,3,250001]、返回 {modelId,dimensions:1024,rows,durationMs} 行序 1:1；commitIndex 按 generation_publish_sequence：staging chunks/positions/FTS（行带 index_version，读侧 join active 不可见）→向量写入该 case 活跃向量代次目录（material-vectors/<encodeURIComponent(caseId)>/<generation>/，无活跃代则登记新代、发布成功后切 material_active_vectors）→signal.throwIfAborted()→重读 canonical sourceRevision 不符抛 material_revision_conflict(409) 不发布→短 SAVEPOINT CAS 更新 current_index_version/status/chunk_count/source_revision→旧版派生行只按该文档旧 index_version 定向清理；向量链路失败（非缺失类）不翻 pointer 旧版本保留可检索；模型缺失降级 vectorsStatus='unavailable' FTS 照常发布；真空文档发布空版本并撤旧命中；rebuildVectors 新代全量回填后短事务切 material_active_vectors，绝不 DROP 旧代；status 返回 {readyPaths,unavailablePaths,modelId,dimensions,indexedDocuments,indexedChunks,activeGeneration,reason?}；close 释放本插件 worker 与 DB（不动 KS 子进程）。业务 sourceDocumentId 用 Juscite UUID，内部 chunk id 用 utils/id.js generateId。
  - `knowledge/upstream/doc-practice-ref/main/knowledge-engine/worker/onnx-worker-node.mjs`（按 fixed_contract.worker_entry）：Node IPC 入口十几行，process.on('message') 串行队列投递 OnnxWorkerServer.handle，取消的排队 id 在 handle 前跳过，disconnect→dispose→exit(0)；不 import electron/parentPort/OCR。
  - `knowledge/upstream/evidence-fmt-ref/retrieval-delta.mjs`（A1235 机械转写）：来源 `竞品情报工作区/产品/juscite线/2-观察/evidence-fmt-ref/20261206_克隆/law-review-local/app/retrieval/rag_child_index.py`（页指纹/懒缓存/32 批/10000 预算/超预算页级回退）与 `rag_chunks.py`（400/50 窗口、CHUNK_VERSION）；转写导出 MAX_CHILDREN=10000/EMBED_BATCH_SIZE=32/CHUNK_VERSION/pageChunks（400 字窗口 50 重叠、句末标点收尾、整页回退分支）/computePageHash（A1235 定 BLAKE2b 页 hash，用 node:crypto blake2b512；原 Python _content_hash 为 sha256，属施工单点名的页指纹算法改点）/buildModelIdentity（model/dim/pooling 三元组）/shouldRebuildChunk（pageHash+chunkVersion+modelIdentity+dimensions 四元组缓存键命中判定，签名变更先算全部新向量后同事务换、失败留旧可读索引）/buildEmbeddingBatches/subChunkBudgetPlan（超预算整案页级回退，版本号换 page-whole-v1，绝不静默丢页）/computeChangeFingerprint（BLAKE2b 有符号 384 维伪向量，只作变更指纹绝不参与语义召回）。身份映射用现 sourceId+原 revision；P05-W10 将在本文件追加页级排序/多样性函数。
- **依赖与装配（环境面，非成品代码）**：`knowledge/package.json` dependencies 追加精确版本 "@lancedb/lancedb":"0.27.2"、"apache-arrow":"18.1.0"、"onnxruntime-node":"1.24.3"、"@xenova/transformers":"2.17.2"、"ulidx":"2.4.1"（win-x64 原生包随产品同 Node 分发，不加 electron）；files 数组追加 "materials.mjs" 与 "upstream"；2.27GB BGE 模型是可选本地资源包（行 config materialEmbedding.modelDir 指向已备目录），不进 client bundle、不进 files。探针/宿主闭包侧以 --ignore-scripts 安装五依赖至 runtime/node_modules（runtime/package.json 已还原未改）；sharp libvips DLL 按 sharp 官方 install 步骤（prebuild-install + install/libvips + install/dll-copy）补齐——@xenova/transformers 顶层硬依赖 sharp，tokenizer 加载必需。
- **探针**：probes/absorb-P05.suite.mjs 末尾 P05-W09 段（21 组预期：五表四索引+FTS、encode 1:1/1024/单飞并发 1、17 条与 513 token 具名 422、r1 借款命中、向量失败不翻 pointer+staging 不可见、CAS 后 r2 命中旧版不命中、caseB 不泄漏、409 不发布、abort 不提交、同 id 幂等、真空文档空版本、rebuildVectors 切代不 DROP、双 root 复合缓存不串、无模型 unavailablePaths 具名+FTS 照常、search_unavailable、关闭重开数据保持、sparseEmbedding 装配/具名降级、retrieval-delta 全套、pausedState DB 边界、批次 32、维度 1024+调度导出在位）。合成 fixture：注入 1024 维单位向量 encoder（不加载 2GB 模型），tokenizer 读已备 BGE 目录 tokenizer.json 真分词。
- **改口记录（相对施工单原文的两处执行差异）**：①施工单 materials.mjs 头部写 `import { normalizeKsConfig } from '../ks-host.mjs'`，materials.mjs 实际与 ks-host.mjs 同目录，按最直接等价写法改 `./ks-host.mjs`；②commitIndex 首版按每文档 indexVersion 建向量代次目录，会让同案向量分散多代而检索只读 active 单代——按 fixed storage_paths（generation 是 case 级 server-generated id）改为 case 级共享活跃代：commitIndex 增量写 active 目录、无活跃代才登记新代，rebuildVectors 仍每 rebuild 建新代全量回填后切指针。
- 本包改过的原文件一律不加文件头来源声明（成品代码零污染）；来源登记以本节为准。

## P07-W10 壳系统面 B

- `modify_existing`。更新器沿用 P13-W36 已接入的清单请求与策略入口，使用壳内已声明的 semver 7.8.6；新增清单请求 8 秒预算、目标平台拒绝和下载版本预检。
- `runtime-client.ts` 在原 SSE 客户端修复跨块换行，按响应读取重置 120 秒空闲窗口；本包探针追加在 P07 套件末尾。
- K0461 主审改口：`cases/registry.js` 在物理删除事务清理 `case_note_versions` 与 `case_note_materials`；限名 P07-W01 软删、恢复、清除及 P07-W09 夹具/审批旧断言依裁定更新。
- 经主审授权，`ipc.ts` 的 P14-W64 处理器延迟调用已存在的代理初始化逻辑。
- 以上均属本仓代码修改或既有依赖复用。本包没有复制外部文件、引入资产或变更来源许可证。

## P01-W53 入站邮件：短码会话路由与 S/MIME 签名邮件解析（A0517/A0538；2026-12-10；来源=自家代码 modify_existing + 随包二进制资产，无外部源码原件复制）

- **来源登记（主审集中令 2026-12-10：登记集中本档，成品代码零文件头来源声明）**：
  - 本包未复制任何外部源码原件（两记录卡来源 docassemble process_email.py / dunning-billing-ref CommonMailUtils.java、EmailUtils.java 均为只读参照线索：docassemble MIT 1.10.18（upstream/docassemble 已在档）；dunning-billing-ref AGPL-3.0（仅读 `20261206_克隆/dunning-billing-ref-org/dunning-billing-ref-server-common/src/main/java/com/jdimension/dunning-billing-ref/email/CommonMailUtils.java` 790-800 与 1102 行网关 p7m 解包注释作规则参照，未搬 Java 代码）。license_hold=false；无新 LICENSE/NOTICE 源码义务。
  - **新随包二进制资产** `packaging/assets-src/office-runtime/openssl/`（SOURCE.md 在档）：本机 Git for Windows 发行版自带 OpenSSL 3.5.9 CLI（MSYS2 二进制再分发；OpenSSL 3.x Apache-2.0）。复制件：openssl.exe、msys-crypto-3.dll、msys-ssl-3.dll、msys-2.0.dll、openssl.cnf、LICENSE.txt（各件 SHA-256 见该 SOURCE.md；ldd 依赖闭包实测、干净 PATH 下 version/cms 实测）。仅 `cms -verify` 子命令被 mail-worker 使用；openssl.cnf 仅供 req 合成证书（探针/构建期）与未来信任库裁定，生产 cms 路径实测不需要。产品运行不引用用户 Git 绝对路径，定位=宿主注入 openssl_root（JUSCITE_OPENSSL_ROOT / JUSCITE_SKILL_ROOTS 同布局 resources/office-runtime/openssl）> worker 源码检出树相对查找 > 具名 cms_decoder_unavailable。
- **自家代码 modify_existing（无外部来源）**：
  - `plugins/dsh-engine/cases/mail-worker.py`：新增 openssl_command(root)/cms_verify(data,root)（`cms -verify -inform DER`，先 -noverify 非零退出再无 -noverify 版本回退，均败=cms_verify_failed，组件缺=cms_decoder_unavailable，30s 超时/OSError 归具名）；smime_part（walk 找 application/pkcs7-mime）/part_paths（id→"a.b.c" 稳定层级路径）/parse_message（递归展开：保外层 raw+headers，enveloped/encrypted 具名 unsupported_encrypted，解包成功后内层 part 树+signatureIntegrity=valid+certificateTrust=unknown，MAX_SMIME_DEPTH=4 防嵌套炸弹）/plain_parse（原 parse_mail 主体抽出，附件树可来自内层，partPath 记录，mime_defects 合并内外层）/parts_tree（附件提取树与 parse_mail 同源）；parse_mail(raw,depth,root)、main 增加 openssl_root 读取（parse/attachment 生效）；`__main__` 支持 `parse --raw-base64 <样本>` CLI 检查入口（施工单指定命令面）。
  - `plugins/dsh-engine/cases/mail.js`：opensslRoot()（Node 侧定位，spawn env 白名单不透传故经请求注入）；local()/start() 的 worker 请求统一注入 openssl_root；新表 case_mail_aliases(alias PK,case_id,session_id,purpose,allowed_participants,expires_at,active,created_at,updated_at) 与 case_mail_incoming(id PK,mail_id UNIQUE,session_id,alias,declared_from,status,revision_applied,created_at,decided_at,decided_by)；routeIncoming（入库事务完成后再登记路由标记=入库失败不推进；To/CC 原顺序短码匹配（IMAP/手工导入无 SMTP envelope，信头序为回退）；active+未过期+发件人在 allowed_participants 才建 pending 事件；幂等键 mail_message_id（同 message_id 已推进不重复推进）+mail_id UNIQUE 兜底；declared_from 只标声明来源 identityBasis=declared_sender_unverified；一封邮件只挂第一个命中短码会话）；headerAddresses 头地址提取；新路由 GET /mail/aliases、POST /mail/aliases/save（生成/更新/停用一动词面，alias 存储规范化小写）；importMessage 改为事务外接 routeIncoming。
  - `plugins/dsh-engine/cases/interviews.js`：追加 incoming_mail 事件消费（事件/短码表由 mail.js 建，本面只消费同库行）：incomingRow/incomingDto（含 mail 正文、附件逐件 download 链接、signatureIntegrity/certificateTrust/parse_error、rawDownload=mail/export）、requireSessionMember（会话成员=文件 owner∪答案提交者∪租约持有者，律师/已验证参与人闸）；新路由 GET /mail/inbox（待核草稿单独列表 pending/decided 分组）、POST /mail/inbox/confirm（pending 才可处理否则 409 incoming_already_decided；过同一租约闸 commitSnapshot 把邮件草稿合并进当前答案快照写新 revision，键 incoming_mail:<mail_id>；事件行 confirmed+revision_applied）、POST /mail/inbox/reject（只改事件行状态，不改答案 revision）。P01-W52 既有面零覆盖。
  - `plugins/dsh-engine/cases/client/cases-client-source.js`：CaseApplication tablist 增「回邮短码」页签+tab==='mail' 挂载；新增 CaseMailPanel（短码地址管理：生成/停用/用途/允许参与人/过期时间；待核草稿列表：声明来源标记、确认/驳回按钮、签名邮件显示 signatureIntegrity/certificateTrust 与原 raw 下载（/mail/export）；解析失败件显示具名错误码并保原件入口）。只追加组件与挂载点，前包组件未动。
  - 探针：`probes/absorb-P01.suite.mjs` 末尾 P01-W53 段——随包 openssl 现场合成两套自签 CMS SignedData（-nodetach opaque DER），对①–⑦ 全场景断言（普通EML raw 未变/伪 p7m 具名/解包+同名附件 partPath/篡改保原件/自签 trust UNKNOWN/缺组件具名/CLI 检查入口/名单投递→确认才写 revision/驳回不改/非名单不成草稿/过期短码普通邮件/重复投递幂等/keychain 声明），共 30 条 assert。
- **环境修复记账（非本包代码改动）**：施工中发现 `runtime/node_modules` 被并行 npm 操作清空 @tiptap 15 包、P05-W09 五依赖（@lancedb/lancedb、@xenova/transformers、apache-arrow、onnxruntime-node、ulidx）与 sharp libvips 原生件，致 cases 插件挂载 bridge_bad_manifest、P01-W52 既有探针同样失败（本包动工前已坏）。按插件 package.json 声明面（27 个声明依赖对账）以 `npm install --ignore-scripts`（sharp 另按 prebuild-install + install/libvips + install/dll-copy 官方步骤补原生件，P05-W09 登记同步骤）恢复锁定宿主闭包；`runtime/package.json` 与 `runtime/package-lock.json` 施工后已 `git checkout` 还原，git 面零残留。
- 本包改过的原文件一律不加文件头来源声明（成品代码零污染）；来源登记以本节为准。

## knowledge 包 P01-W58 知识材料摄取失败调和与 Source IR 读面边界（A1253/A1188；2026-12-10；来源=OpenContracts doc_tasks.py copy_adapt + 自家代码 modify_existing）

- **越范围底座修复记账（非本包验收内容，环境性根因修复）**：施工后首次跑包检查发现整组 P01 套件 P01-W52 段 FAIL「fetch failed」（ECONNRESET）。实证非本包弄红：git stash 本包全部改动后在基线 HEAD 5c438af8 上单独重跑同样 FAIL。根因=absorb-rig.mjs 底座 server 未调 keepAliveTimeout（node:http 默认 5s），而 W52 段内 `spawnSync(node --test interviews.test.js)` 固有耗时 ~6.9s（测试文件页探针轮询等待，CPU 时间仅 0.09s，非负载问题），其后首个 keep-alive 复用请求被服务端 5s 空闲关闭 RST；undici 对非幂等 POST 不自动重试。修复=absorb-rig.mjs 一行 `server.keepAliveTimeout=120_000;server.headersTimeout=125_000`（只调大空闲连接复用窗口，断言逻辑/业务代码零改动，现有绿段间隔均 <5s 不受影响）；修复后 W52 段体单独执行 PASS。该缺陷会卡住后续每个跑整组 P01 的包，故在本包内修复并如实登记。

- **来源登记（主审集中令 2026-12-10：登记集中本档，成品代码零文件头来源声明）**：
  - 复制原件来源（唯一）：OpenContracts（MIT，20261206_克隆在档）`opencontractserver/tasks/doc_tasks.py`——取调和四段的规则转写：`_mark_document_failed`（112–154）保因截断写入（源 MAX_PROCESSING_ERROR_LENGTH=5000 → MATERIAL_JOB_ERROR_MAX）、`mark_doc_failed_on_chain_error`（195–249）终态不覆盖幂等（源 FAILED/COMPLETED noop → failed/completed/partial noop，partial 扩展=「两成功一份 partial」如实语义不被迟到失败抹成 failed）与 DoesNotExist 不伪造终态分支、`reconcile_stuck_documents`（253–334）分批调和（LIMIT cap+1 探测 capped、逐条同谓词 re-check CAS）与失败通知（337–379，不复制——通知=job 表 code/message 供现 UI 作业列表原样显示，不建邮件/推送/Notification 平台）。**不复制** Celery/Redis/全局 reconcile 服务/Document ORM：调和落本插件 material-index.db 短事务 + 进程内 liveMaterialJobs 句柄集合（重启后新实例集合为空=无活跃 worker）。源 stale 依据 processing_started 按 A1253 卡纠偏为 last_progress_at 进度心跳（不把「运行久」冒「无进展」）。OpenContracts LICENSE 全文随其竞品观察目录在档；本包为规则转写合入非逐字复制，不新增随包许可文件；knowledge/LICENSE（既有随包 MIT）不动。
  - A1188（并入差异）：不改现路由（client-api.mjs 六条 + P12 追加三条零改动）；唯一改动=`knowledge/README.md` 新增「### 读面边界」小节（对外只有页面/材料两级读取 search/pagesRead/pagesList/rawRead、搜索命中不等于原文核验、无 IR 节点/父链/原文偏移接口、不发布 structure get/list/search/trace 四面、pages/list 只认知识页）。
- **自家代码 modify_existing（无外部来源部分）**：
  - `plugins/dsh-engine/knowledge/materials.mjs`（P05-W09 拟增文件上追加，既有 encode/commitIndex/rebuildVectors/status/close 面零覆盖）：新常量 MATERIAL_JOBS_DDL（material_jobs + material_job_steps 两表两索引，openMaterialsDatabase 追加执行）/MATERIAL_JOB_ERROR_MAX/MATERIAL_JOB_RECONCILE_CAP/MATERIAL_JOB_STALE_MS；createMaterialService 追加调和入口（转写落点）：beginMaterialJob({caseId,kind,steps})（登记 running 作业 attempt=1+pending steps+liveMaterialJobs 句柄登记）、stepProgress（last_progress_at 心跳+step progress/total，仅 running 可写）、markStepCompleted（CAS id+attempt+running——迟到旧 attempt 完成不覆写取消/新 attempt）、markJobFailed（保因截断写入+running/pending step 同步保因，completed step 保留；终态不覆盖）、markJobPartial（与 markJobFailed 共用 finalizeJob 体，status=partial 保两份产物与失败原因）、markJobFailedOnChainError（链上错误 errback 同位：幂等终态 noop+联动下游 running/pending step 标 failed 不运行不假完成）、reconcileStuckJobs({now,staleMs,batchCap})（分批调和：LIMIT cap+1 探测 capped、liveMaterialJobs 排除本进程活跃作业、同谓词 CAS 收敛 interrupted、completed step 保留）、retryFailedSteps（重试只重跑失败阶段：非 completed step 重置 pending 跟进新 attempt，作业回 queued，活跃作业不重入）、resumeMaterialJob（执行段领取面：queued→running+句柄登记，running 已持句柄不重入）、completeMaterialJob（全阶段完成才标 completed，没产物/仍有未完阶段具名 material_job_not_complete 拒绝）、materialJobStatus（UI/断言读面，不含产物正文）。service 对象追加十一个方法；既有 search_unavailable 语义不变。
  - `plugins/dsh-engine/workspace/client/workspace-client.js`（只追加，前包组件零改动）：IntakePage 识别来源卡片后挂 MaterialJobsPanel（P01-W58 材料摄取作业失败调和展示区）：轮询现 /api/juscite-workspace/materials/jobs（GET），原样显示 job error stage/code、部分完成数（counts done/materials=2/3 同形）与逐件失败原因（error.code+message+缺页）、重试失败段按钮（POST /materials/retry=现调和入口：只重跑失败段）、取消按钮（POST /materials/cancel）、interrupted 显示「已中断·可重试」、attempt>1 显示「第 N 轮」；文案含「整理与命中不表示原文已核验」；失败通知只落本列表不建消息系统。
  - `plugins/dsh-engine/knowledge/README.md`：「### 读面边界」小节（A1188 唯一改动面）。
  - `plugins/dsh-engine/workspace/client/index.js`：由 packaging/scripts/build-dsh-client.mjs 从 workspace-client.js 重建（DSH-CLIENT-INSTALL-01 生成物，非手改）。
  - 探针：`probes/absorb-P01.suite.mjs` 末尾 P01-W58 段——absorbRig({plugins:['knowledge','workspace']}) 真实挂载，四场景断言：①三步合成作业 recognize 注入 worker 崩溃→partial 保 stage/code/message 原样+scan completed 保留+迟到 markJobFailed noop（保因不覆盖）；②retryFailedSteps attempt=2 只重置非 completed step+旧 attempt(1) 完成不覆写（CAS）；③重启调和（svcA 建→svcB 收敛 interrupted 具名）+活跃长任务持续心跳不被误判+分批 batchCap=2 收 2 个 capped=true 剩余下次收 1+interrupted 重试回 queued；④workspace 材料作业真链挂死解析注入取消→AbortController 信号送达（真实停 worker）+成功产物落盘可回读+没产物不标 done+修复重试后产物可定位；⑤A1188：合成 KsHost 直调现 search/pagesRead/pagesList/rawRead 路由回读含独有短语原文+pages/list 不列来源页+路由表无 structure+rig 宿主分派 structure 四面全 404+README 读面边界断言+构建产物无 structure 调用且含调和展示区文案+/materials/jobs 列表面 200。
- 本包改过的原文件一律不加文件头来源声明（成品代码零污染）；来源登记以本节为准。

## knowledge 包 P14-W71 语料库投票反馈与 sink 受权写契约固化（A0451/A1197；2026-12-11；来源=OpenContracts corpuses/models.py+signals.py copy_adapt + 自家代码 modify_existing）

- **来源登记（主审集中令 2026-12-10：登记集中本档，成品代码零文件头来源声明）**：
  - 复制原件来源（唯一）：OpenContracts（MIT，20261206_克隆在档）`opencontractserver/corpuses/models.py` 与 `opencontractserver/corpuses/signals.py`。取两点规则：CorpusVote「一票一 (corpus, creator)」唯一约束（models.py:2663 起的 partial unique index 形）→ 转写为 KS 同库 `corpus_votes` 表 + `UNIQUE(corpus_id, principal)` 索引；signals.py:291–312 的 recompute-from-scratch 计数策略（每次 save/delete 从当前票全量重算，不用增量）→ 转写为每次读时 `SELECT vote, COUNT(*) GROUP BY vote` 重算，不建缓存列、不增量维护（原 models.py:392–405 的 upvote_count/downvote_count/score 反规范化列不取）。**不迁** Django 匿名 session/IP 哈希体系（CorpusVote 的 session_key/ip_hash 双选民形状属被否定的原路线，不取）。OpenContracts LICENSE 全文随其竞品观察目录在档；本包为规则转写合入非逐字复制，不新增随包许可文件；knowledge/LICENSE（既有随包 MIT）不动。
  - A1197（并入差异）：边界决策记录——实现面=tools.mjs 现状原样（verify_only，零代码改动）：六工具闭集（KNOWLEDGE_TOOL_NAMES）与 policy 分路（knowledge_ingest/knowledge_migrate=on-request，读四面=auto）按现状保持即达成；负向验收=不注册 knowledge_sink/grant 工具或路由、不增 runtime 授权表/第二 MCP 服务/Vault/定时过期命令、UI G2 上传不经模型审批也不冒称经过、不增 token/hash 或仿台账。其原独特验收（enable/disable/status/apply/expire-due/mcp 分别建 grant 的原路线）属被否定路线不取。
- **修改 3 件 + 产物 1 件**：
  - `knowledge/ks/dist/server.mjs`（vendored KS 打包产物；P14-W71 三处）：①`migrate()` 的 raw.exec 建表闭包追加 `corpus_votes(id INTEGER PRIMARY KEY AUTOINCREMENT, corpus_id TEXT NOT NULL, principal TEXT NOT NULL, vote TEXT NOT NULL, updated_at TEXT NOT NULL)` + `CREATE UNIQUE INDEX idx_corpus_votes_corpus_principal ON corpus_votes(corpus_id, principal)`（同 KS DB 不建第二库）；②createWikiRoutes 之后新增 `createCorpusVoteRoutes(deps)` 区块（Hono 子 app，挂载无 prefix 同 auto-sync 形）：POST /votes（service 头 + wiki_id/principal 段校验 + vote ∈ {up,down}；`wikiService.getById` 出界=404 无权不可投；`row.owner_user_id === principal` → 403 禁止给自己创建的库投票；upsert `ON CONFLICT(corpus_id, principal) DO UPDATE` 幂等改票）、DELETE /votes（同校验 + 定向 DELETE，回带 removed=changes>0）、GET /votes（query 校验 + getById 出界=404 不可见计数；回带 mine（本人票 vote/updated_at）与 up/down/score——score=up-down，每次读重算）；投票面与 knowledge_wiki 行零接触（不改库版本/原件）；③`createApp()` 的 `createDb` 解构补 `raw`，在 /wiki 挂载后追加 `api.route("/", createCorpusVoteRoutes({ raw, wikiService: knowledgeModule.wikiService }))`。
  - `knowledge/client-api.mjs`（G2 出线面追加）：import 补 `KS_SERVICE_ID`；新增 `ksCallMethod(method, path, body)`（ks.call 只发 POST，撤票 DELETE /votes 与读合计 GET /votes 走此回环助手：同 call() 错误语义 knowledge_unreachable / ks_http_NNN 原文透传，AbortSignal.timeout(120s)）；`votePrincipal`（缺省 'local'——多人 principal/read 子能力 P14-W03 未接通的降级形态，与 KS_TEAM_ID 同源；个人评价与公共合计分列）、`voteWikiId`（缺 wiki_id 具名 votes_wiki_required）；三条薄接 `route('/votes', votes)`（vote='up'|'down' → ks.call POST /votes，vote='none' → ksCallMethod DELETE /votes）、`route('/votes/mine', votesMine)`（KS GET /votes 的 mine 子集）、`route('/votes/summary', votesSummary)`（up/down/score 子集 + 固定 note「使用反馈，不代表权威或现行有效」）。现六条 G2 路由、P12-W19 追加三条与 G2 plugin-api 表尾分派零改动。
  - `knowledge/client/knowledge-client-source.js`（PREP-01 所建 source 入口上追加，既有来源/上传/生命周期函数零改动）：新增 `VoteBlock` 组件（赞成/反对/撤票三按钮 + 本人票态 `data-kb-vote-mine` + 合计 `data-kb-vote-summary`（赞成 N · 反对 N · 得分 N）+ 角标 `data-kb-vote-disclaimer`「使用反馈，不代表权威或现行有效」+ 具名错误行）；KnowledgeApp 增 wikiId 渲染态镜像（refreshStatus 回填 wikiIdRef 处同步 setWikiId，P12-W19 原行为保留）；libraryView 在 pageRows 与 patrolBlock 之间挂 `h(VoteBlock, { wikiId })`（库页投票行）。
  - `knowledge/client/knowledge-client.js`：构建产物（DSH-CLIENT-INSTALL-01 生成物，非手改）——`node packaging/scripts/build-dsh-client.mjs plugins/dsh-engine/knowledge/client/knowledge-client-source.js juscite-knowledge-client plugins/dsh-engine/knowledge/client/knowledge-client.js`（exit 0；react/react-dom/qrcode 保持宿主 external，cssInlined=false）。
- **探针**：probes/absorb-P14.suite.mjs 末尾 P14-W71 段（absorbRig({plugins:['knowledge']}) 真实挂载拉起 KS sidecar，就绪文件取端口直调 server.mjs 路由 + rig.request 走 G2 薄接 + toolsOf/policies 断言契约，零模型调用）：①幂等——同人双窗口重复投 up 两发合计仍 up=1、首撤 removed=true 次撤 removed=false、改票 up→down 计数 -1、投票前后库版本与 raw 原文（含法律版本/来源待核标识）逐字节不变；②越权——跨 service 无权库投票/读计数/撤票全 404、创建者投自己的库 403；③自用隔离+G2 链路——bob（KS 面）投票后 local 的 G2 /votes/summary 合计=1 而 /votes/mine=null、local 投票后合计=2/mine=up、撤票后合计回落 1/mine=null（他人票保留）；④契约——六工具闭集无 knowledge_sink/grant/expire-due、写二工具 on-request 读四工具 auto、G2 路由面只增三条 votes 无 sink/grant/expire 路由、tools.mjs/index.js 无 sink/Vault/expire 面、KS DB 表闭集只增 corpus_votes 无授权表/台账、UNIQUE 索引在位；⑤park 链——askToolApproval 真实宿主语义：on-request 宿主策略下 knowledge_ingest park→reject 后 raw/ls 零写入、knowledge_search auto 直行 {required:false}、untrusted 策略下读工具仍 park；⑥UI G2 上传成功且宿主审批门条目零新增（不经模型审批也不冒称经过）；⑦UI 面——client 源与构建产物含投票行/合计/票态分列与「使用反馈，不代表权威或现行有效」角标（产物按 esbuild ascii 转义形态核对）。
- **降级记账**：P14-W03（多人 principal/read 子能力）未完成——按施工单降级做法：单机自用评价可用，G2 面 principal 缺省 'local'（KS 表结构仍按每 principal 每库唯一建全），个人评价（mine）与公共合计（up/down/score）分列展示不混入。
- 本包改过的原文件一律不加文件头来源声明（成品代码零污染）；来源登记以本节为准。

## docs 包 P03-W02 结构修订提案三族与 Docxodus 双版本真实比较（A0114/A0115/C029/K0035/U0305；2026-12-11；来源=ooxml-redline-ref 复制原件+结构修订纯闭包原件+docxodus-14.3.0 pinned 依赖）

- **来源登记（主审集中令 2026-12-10：登记集中本档，成品代码零文件头来源声明；资产目录 SOURCE.md/LICENSE 照旧随目录保留）**：
  - 复制原件来源三家（按主审取材方式「综合优化成一套」办理）：
    - ooxml-redline-ref（GPL-3.0，20261206_克隆在档 `产品\juscite线\1-关注\ooxml-redline-ref\20261206_克隆\ooxml-redline-ref\`）：loader `services/ingest/src/docxodus.ts`、比较 `ooxml-redline-ref/lib/version-compare.ts`（+其 `drafting-amendment.ts` 的 normalizeParagraphText 纯函数）、往返 `ooxml-redline-ref/lib/redline-round-trip.ts`。仓根 LICENSE 全文复制为 `docs/upstream/ooxml-redline-ref/LICENSE.txt`（GPL-3.0 强著佐权义务照记：对外分发须同许可公开相应源码或另获作者授权）。
    - 结构修订纯闭包原件（方案目录 `补读源码\结构修订纯闭包原件\`，主审已备实件；来源仓无独立许可文件，闭包随 ooxml-redline-ref 本体义务）：`leaf/structural-leaf.mjs` 原样复制为 `docs/upstream/ooxml-redline-ref/structural-leaf.mjs`（28763 行，12 个原结构函数全在，node --check exit 0，零改动）。
    - docxodus-14.3.0（MIT，方案目录 `补读源码\docxodus-14.3.0\docxodus-14.3.0.tgz`，精确 14.3.0）：只引用文件——同一 tgz 字节复制到 `docs/upstream/ooxml-redline-ref/vendor/docxodus-14.3.0.tgz` 作安装源；客户端 worker 面按原 dist 布局抽 `dist/worker-proxy.js`/`dist/verification-request.js`/`dist/docxodus.worker.js`/`dist/wasm/_framework/**`（80 件）与包内 LICENSE 到 `docs/client/vendor/docxodus/`（同字节同版本，不装第二版本）。方案目录 headless-smoke.json 只引用未复制。
  - 逐文件「改了什么」同时落 `docs/upstream/ooxml-redline-ref/SOURCE.md`（资产目录随目录登记）。
- **修改/新增文件**：
  - `docs/upstream/ooxml-redline-ref/structural-leaf.mjs`（new，原样复制零改动）；`docs/upstream/ooxml-redline-ref/LICENSE.txt`（new，ooxml-redline-ref GPL-3.0 全文）；`docs/upstream/ooxml-redline-ref/SOURCE.md`（new，资产登记）；`docs/upstream/ooxml-redline-ref/vendor/docxodus-14.3.0.tgz`（new，安装源原字节）。
  - `docs/upstream/ooxml-redline-ref/docxodus.js`（new）：services/ingest/src/docxodus.ts 的 TS→JS 适配——仅把入口动态导入 `import("docxodus")` 改为 `import("docxodus/core")`（经 docs/package.json 依赖的本地 node_modules file URL 解析），保留原 stdout 过滤（去 MONO_WASM Jiterpreter 通知）与错误原因；不挂其 ribbon/editor/history UI、不写 Bun/HTTP 服务。
  - `docs/upstream/ooxml-redline-ref/version-compare.js`（new）：version-compare.ts 的 TS→JS 类型擦除逐函数保原（compareVersions/compareParagraphs/readComparisonParagraphs/roundTrips/全部纯 helper 与 DTO 形状）；`normalizeParagraphText` 取 drafting-amendment.ts:54-56 原完整纯函数内联（去其 Bun 文件读写依赖面）；不混新旧 JS/WASM；另导出 `compareDocuments`（=compareVersions 同函数别名，供 comparison.js 按固定符号接线，算法零改动）。
  - `docs/upstream/ooxml-redline-ref/redline-round-trip.js`（new）：redline-round-trip.ts TS→JS 类型擦除；真实文字/修订检查范围保原；图表/公式/嵌入/媒体未核不报 lossless。
  - `docs/structural-proposals.js`（new）：createStructuralProposalService({db,docs,docx})，按 DOCS-STRUCTURAL-PROPOSAL-01 fixed_contract 逐条执行——文件顶部执行 fixed_contract.sql（docx_structural_proposals 表+idx_docx_structural_proposals_document 索引）；targets（按 kind 分派原 *Targets/inspectExactParagraphSpacing，不从 before/after 猜 carrier）；prepare（baseRevision 原件字节上调原 author*Review 预演，只存 operation/view/reason 不写 canonical 不升版；短 SAVEPOINT 内重读 revision、互斥（每文书一个 prepared）、过期 prepared 标 stale、409 拒旧版；engineRequest 字段严格按 fixed_contract.engine_requests——table_row_delete 传 cells 具名拒、spacing 用 spacingAfterPoints/twips 仅 Number(twips)/20 整数 0..48）；apply（expectedRevision==baseRevision 否则 409+标 stale；事务外跑原 author*Review；结束检查 exec.signal；docx.save 与状态更新同一同步调用栈提交；重复 apply 幂等返回 applied；spacing 的 grid/stylesWithEffects 不可达目标（unresolved_spacing/unsupported_empty_properties）走 native_spacing_fixed_call——operation.nativeOperation={operation:'paragraph_spacing',payload{documentId,baseRevision,target,afterTwips,afterAutoSpacing:false}}，apply 返回 native_operation 指引由客户端 OnlyOffice typed 桥执行，状态保持 prepared 枚举）；decide（按 kind 分派四个原 resolve*Review，源 bytes 用 baseRevision 历史原件、artifact 用 appliedRevision；canonical 有别的写入 409 保卡；accepted/rejected 重复请求不再升版）；list（按 status 返回）。
  - `docs/comparison.js`（new）：createComparisonService({db,docx}).compare——docx.open 读两份明确原件（baseRevision 历史字节+参考 base64 字节）→调 version-compare 原算法（临时 session 由原模块 finally close）→blackline 产物经 docx.import 以新文书入库（source_of 登记比较来源）；两份输入字节全程不动；返回两版本来源/attribution/changes/untracked/proposals 与 scope 说明（文字比较不冒称格式比较，U0305）；signal 检查照 docx.save 边界（入库前 aborted 即 499 不写库）。
  - `docs/docx.js`（modify，仅 save/mountDocx 两处）：save 增加可选第二参 exec——decode 之后、入事务之前检查 exec.signal?.aborted，已取消则删除临时 blob 并抛 docsStatus 499 具名错误；mountDocx 的 /docx/save 路由透传 {signal:request.signal}；其余函数零改动（edit/decide 引擎写入协调归 P03-W04）。
  - `docs/index.js`（modify，仅 apply 挂载点）：mountDocx 调用行后追加 createStructuralProposalService/createComparisonService 挂载与六条 apiRoute（/structural-targets|structural-prepare|structural-apply|structural-decide|structural-list、/compare；json 包装+docsStatus 错误映射照既有 catch 样板；route 传 request.signal；不放 R）；对应 import 从 ./structural-proposals.js 与 ./comparison.js。
  - `docs/client/docs-client.js`（modify，PREP-01 所建 source 入口上追加，既有函数零改动）：新增 createWorkerDocxodus({wasmBasePath,signal,requestTimeoutMs})（按次可取消 worker——同源加载 vendor 技术储备原型 docxodus.worker.js，消息协议照 vendor/worker-proxy.js 同款 {id,type}→{id,type,success}；打包注记：worker-proxy 的模块相对 import 在 esbuild 产物内不可靠，故直连原 worker 脚本，协议/取消语义与其一致）、renderComparePanel（方向/文档名/基准版本常显、预览条目与另存同一字节、版本或参考改变即作废、局限提示写明）、renderStructuralPanel（结构卡显示原 view 段落/表/行/cells/直接 spacing/位置，与仅文本卡区分；prepared→应用、applied→接受/拒绝、native 分支卡显示 typed 指引）；DocsPage 追加状态/轮询（structural-list 每 2s 静默轮询）/工具栏「对比参考版本」按钮（先保存未保存编辑→选参考 DOCX→compareDocuments(当前稿,参考稿,{authorName:'juscite'})→getRevisions 侧栏预览→「另存为比较结果」（/compare 服务端另存）或「以新文书打开」）与 hidden file input；dirty 保草稿、冲突不自动载新稿（失败走既有 error 面）；OnlyOffice 原生对象 ID 不传给 Docxodus（结构卡只用 leaf 目标句柄）。
  - `docs/client/index.js`：构建产物（DSH-CLIENT-INSTALL-01 生成物，非手改）——`node packaging/scripts/build-dsh-client.mjs plugins/dsh-engine/docs/client/docs-client.js @juscite/dsh-docs/client plugins/dsh-engine/docs/client/index.js`（exit 0；react 系保持宿主 external）。
  - `docs/client/vendor/docxodus/`（new 资产目录）：同 tgz 的 worker-proxy.js/verification-request.js/docxodus.worker.js/wasm/_framework/**/LICENSE 按原 dist 布局原样保留（MIT）。
  - `docs/package.json`（modify，files/dependencies）：files 追加 "structural-proposals.js"、"comparison.js"、"upstream/ooxml-redline-ref"、"client/vendor/docxodus"；dependencies 追加精确 "@xmldom/xmldom": "0.8.15"、"fflate": "0.8.3"（ooxml-redline-ref ooxml-redline-ref 技术储备原型本，bun.lock 对账）与 "docxodus": "14.3.0"（semver 精确；package-lock.json 的 resolved 指向 file:upstream/ooxml-redline-ref/vendor/docxodus-14.3.0.tgz——npm 复现安装走该 file 引用，同字节同版本 WASM 随包；不加旧 xlsx 或第二 Docxodus 版本）。依赖布局记账：插件运行时解析走 `docs/node_modules`（npm --prefix docs install --ignore-scripts 生成）；宿主 stage() 锁定校验（runtime/src/host/dsh/host.ts:882-894「Ordinary imports use only the already locked host closure」）要求声明依赖在 `runtime/node_modules` 且 semver 满足——`@xmldom/xmldom@0.8.15` 闭包原有满足；`docxodus@14.3.0`/`fflate@0.8.3` 为本包以 --no-save 补入 runtime 闭包（不改 runtime/package.json/lock；注意：对 runtime 重跑 npm install 会按 lock prune 掉补件，此为宿主闭包既定管理方式，非本包引入）。插件目录带 node_modules 后 stage 走 staging 复制分支（非 bundled 直用），挂载面行为不变。
  - `packaging/assets-src/skills/legal-academic-writing/SKILL.md`（modify，仅末尾追加「# 7. 结构修订与复杂对象」节，既有章节零改动）：普通结构目标走 structural-proposals 服务（列 12 个原函数名）、边界照原算法具名拒绝、grid/stylesWithEffects 走 OnlyOffice typed 分支、复杂对象走 ENG-DOCX-NATIVE 面；接受删除段后空段/他人修订共存两边界、作者用当前真实 Agent/律师身份、禁止全 accept 旧修订覆盖原件冒充清洁稿（K0035）；独立脚注脚本沿现 documentSkill 解释器路径、JUSCITE_OFFICE_PYTHON 受管值、Windows 不探 Mac bin/python3、不要求正式安装态 pip。
  - 探针：`probes/absorb-P03.suite.mjs` 末尾 P03-W02 段（absorbRig({plugins:['docs']}) 真实挂载+隔离 dataDir，只追加不改他段）：段落插入 prepare 不升版/apply 同事务升版/重复 apply 幂等/accept 只新增目标段/reject 逐字节恢复 apply 前源；表行插入三格式 runs 整组接受（<w:b/><w:i/><w:u 断言）/另一条整组拒绝逐字节恢复；表行删除拒绝恢复原 cells 精确空格（逐字节）、cells 传删除具名拒、非法句柄具名拒不升版；段距 12pt/0pt 精确 w:after+原 pPrChange、twips 换算整数、50pt 超 0..48 具名拒、25 twips 非 1/20pt 值具名拒；整锄件（页眉+既有他人修订+文本框）插入接受后页眉/既有修订/文本框保持；旧 expectedRevision apply 409+提案标 stale；Promise.all 两窗口并发 apply 恰一 200 一 409；comparison 产出独立新文书、changes≥2、产物含真实 w:ins/w:del、两份输入字节不动、同 revision 复现。合成件由 JSZip 构造（中文段落/3×3 表/两段段距/参考稿词替换+插段/整锄件），docxodus 14.3.0（docs/node_modules file URL 初始化）仅用于合成件文字回读断言，零模型调用。
  - `probes/absorb-P03.suite.mjs` P03-W01 段基线修复（共享套件机械性直调修复，非断言改动）：①运行环境 junction `docs/node_modules/@deepseek-ai/dsh-tools → runtime/dsh-shims/@deepseek-ai/dsh-tools`（宿主 stage 同款 shim，host.ts:879/1121）——W01 段 109 行直连源目录 import docx.js 需要解析 `@deepseek-ai/dsh-tools`，而 docx.js 的 tools.js/index.js import 由后续包（P01-W12/P02-W54）引入且两包只重跑各自组，W01 段源直调自那时起即不可解析（基线漂移暴露，非本包弄红）；②P03-W01 段 `cancelService.import({...})` 补一个 await——P01-W12 将 service.import 改 async（.doc 转换）后 W01 段直调未同步（实测返回 Promise、document undefined）。两处均断言零改动，修复后 W01 段全部断言 PASS（含 edit 取消场景，P03-W01 功能完好）。

## docs 包 P02-W01 模板批处理与数据驱动生成（A0108/A0159/A0166/A0171/A0185/A1024/R002；2026-12-11；固定决定 DOCS-TEMPLATE-BATCH-01/TPL-LEAF-01；来源=ooxml-redline-ref 复制原件＋模板纯闭包原件复制＋org-lifecycle-ref 语义引用＋legal-rules-cn-refHybridSystem 纯函数移植＋自有仓 CSV 守卫复制副本）

- **来源登记（主审集中令 2026-12-10：登记集中本档，改过的原文件一律不加文件头来源声明，成品代码零污染；资产目录 SOURCE.md/LICENSE 照旧随目录保留）**。本包按业主 2026-12-08 取材方式从 4 家「取复制原件」合成一套（ooxml-redline-ref、org-lifecycle-ref、legal-rules-cn-refHybridSystem、模板纯闭包原件），综合优化不留两份重复实现：
  - ooxml-redline-ref（GPL-3.0，克隆在档 `产品\juscite线\1-关注\ooxml-redline-ref\20261206_克隆\ooxml-redline-ref\`；仓根 LICENSE 全文已随 P03-W02 复制为 `docs/upstream/ooxml-redline-ref/LICENSE.txt`，本包新文件同目录同受其义务覆盖——对外分发须以同一许可公开相应源码或另获作者授权）：
    - `ooxml-redline-ref/lib/template-batch.ts` → `docs/upstream/ooxml-redline-ref/template-batch.js`（new，整文件复制为 ESM）：TS 类型擦除（BatchField/RowFill 注解、`instruction[1]!` 非空断言改合法写法）、import 补 `.js` 扩展名；两处按 DOCS-TEMPLATE-BATCH-01 data_rules 收窄并加行注：YES/NO 集补中文「是/包含/否/不含」（原集英文逐词保留）、UNSAFE 由 `[[\]\p{Cc}]` 收窄为 `\p{Cc}`（合法「[支行]」值不拒）；templateBatchFields/autoMatch/normaliseHeader/suggestionColumns/readSuggestion/rowFill/identifyingKey/batchDocumentName/batchFolderName 函数体逐行保原。node --check exit 0；rowFill 中文是/否、0/false 值、[支行]、未知 optional 保 marker+missing 冒烟通过。
    - `ooxml-redline-ref/lib/safe-file-name.ts` → `docs/upstream/ooxml-redline-ref/safe-file-name.js`（new）：原 23 行命名函数逐字复制，唯一适配=TS 参数类型注解擦除。
    - `services/ingest/src/template-batch-routes.ts` → `docs/template-batches.js` 的业务语义源（Hono 路由改函数调用；read/preview/sample/create 的缺项/逐行结果与 sourceName/freeName/csvCell 语义保留；按其差异清单 do_not_take 不搬 Hono/readDurableJson/writeDurableJson/getMatter/writeDeliverable/sha256File/模板磁盘路径总管；其 `readSpreadsheet` 229–273 局部复制进 template-batches.js）。
  - 模板纯闭包原件（方案目录 `补读源码\模板纯闭包原件\leaf\template-fill-leaf.mjs`，来源仓无独立许可文件，闭包随 ooxml-redline-ref 本体义务；TPL-LEAF-01 已验实件）：原字节复制为 `docs/upstream/ooxml-redline-ref/template-fill-leaf.mjs`（cmp 逐字节一致，node --check exit 0；导出原 fillTemplate/fillTemplateDocx，唯一外部依赖 docxodus/core；字段算法零改动）。批次 legacy 渲染经 fillTemplateDocx(templateBytes,{fills,include,missingKeys},{markFilled:false},preferencesSnapshot)（PREFERENCES_SNAPSHOT 显式快照 {attorney:'juscite',firm:''}，禁全局单例可变作者）。
  - org-lifecycle-ref（AGPL-3.0，克隆在档 `产品\juscite线\2-观察\org-lifecycle-ref\20261206_克隆\org-lifecycle-ref\`；LICENSE.md=AGPL-3.0 全文，未复制进成品——本包只取语义不逐字复制 Elixir 代码，强著佐权义务照记：对外分发或联网服务须同许可公开相应源码或另获作者授权）：documents.ex:1958-1990 `bulk_build` 每实例构建日志/显式字段映射语义 → template-batches.js start() 的逐行作业（每行独立登记、单行失败不中断他行、成功行不重造）；修原 Map.keys 当 CSV 列序问题（本包列序由 readSpreadsheet columns 显式冻结）与 create_instance 失败无限递归问题（本包逐行 try/catch 具名 failed，无递归）；logic_pipeline/pipeline_runner.ex:158-170 `approve_instances` 阶段顺序/错误名/部分成功/ZIP 排除失败项语义 → start() 显式阶段（标 running→事务外渲染→SAVEPOINT 登记/标 failed）并修其「忽略非抛异常错误」缺陷（失败一律写 error_code/error_message 行状态，无静默吞错）；不引入 Oban 队列、不搬 Ecto。
  - legal-rules-cn-refHybridSystem（MIT，仓根 LICENSE=MIT (c) 2026 HuangSong，未复制 LICENSE 文件进成品——纯函数移植非文件复制；MIT 义务=保留版权与许可声明即随分发，本档此行即其声明存证）：`backend/apps/documents/services/external_template/fingerprint_service.py` 的 compute_fingerprint/_strip_text_content/_strip_style_attributes/_remove_style_elements 纯函数语义移植为 `docs/template-batches.js` 的 `templateFingerprint(documentXml)`（@xmldom/xmldom 树操作等价 ElementTree text/tail 清空+样式元素/属性移除+SHA-256；删 Django ORM/云 LLM/defusedxml 文件读取，输入改现 DTO=document.xml 文本）；`find_matching_template` 的「同指纹复用已确认映射」语义落为 doc_template_batch_mappings 表按 template_id 记忆+read 返回 remembered/fingerprint；A1024 的「外部映射输入」=批次 create 显式 mapping 经 rowFill→leaf/docxtpl --values 逐行填充，「任务状态用本包批次表 rows 状态」=row_states 七值闭集，不经 workspace 任务系统。
  - 自有仓 zcode 冻结仓 tabularExportGuard.ts 的 ESM 转写件（legal/tabular-export-guard.mjs，2026-11-01 施工单-10 单元一在档）：原字节复制为 `docs/tabular-export-guard.mjs`（cmp 一致）。复制原因=宿主 stage() staging 单插件自包含（host.ts 复制插件目录到 staged 树，跨插件相对 import 物理不可解析，实测 bridge_plugin_failed）；fixed_contract.data_rules 明文要求「sample CSV 先走现 legal.csv_export_guard 再原 csvCell 引号转义」故取复制副本；正本留在 legal 插件不动，后续如抽共享包由主审统一决定。本件为自有仓代码（非外部来源），无外部许可义务。
  - docxtpl（LGPL，方案目录已备完整 commit 1f143fbe86c19ecb28c3205d5f4b1547c7e2d7ad 源包 `补读源码\docxtpl完整原包\python-docx-template-1f143fb...`）：只引用文件——requirements.txt 追加 docxtpl==0.20.2 与 Jinja2==3.1.6（以方案目录源包构建 wheel 随原 office-runtime 分发）；弱著佐权义务照记（以库方式引用可闭源，改库本身须公开）。docassemble/contextgem/case-board/docxtpl 完整原包其余文件：只引用/背景，未复制。
- **修改/新增文件**：
  - `docs/upstream/ooxml-redline-ref/template-batch.js`（new，见上）；`docs/upstream/ooxml-redline-ref/safe-file-name.js`（new，见上）；`docs/upstream/ooxml-redline-ref/template-fill-leaf.mjs`（new，原字节）；`docs/tabular-export-guard.mjs`（new，自有仓复制副本，见上）。`docs/upstream/ooxml-redline-ref/SOURCE.md` 同步追加上述三行。
  - `docs/template-batches.js`（new）：ensureBatchSchema（fixed_contract.sql 逐条照抄——doc_templates 逐列 PRAGMA+ALTER 六列 revision/docx_document_id/field_schema/title_template/default_values/engine，三张批次表 doc_template_batches/doc_template_batch_rows/doc_template_batch_mappings，保旧正文模板）；readSpreadsheet（原 229–273 局部复制；CSV 改 fixed_contract.spreadsheet_reader：显式 encoding 仅 utf-8|gb18030、TextDecoder fatal、utf-8 坏字节具名 400+code=encoding_required，不猜 windows-1252；SheetJS 精确 0.20.3；1000 行/200 列/重复列名去重/原行号保留）；templateFingerprint（legal-rules-cn-ref 移植，见上）；jinjaFields（docxtpl 模板 {{ }} 变量提取，与 legacy 方括号两套命名空间按 engine 列显式区分）；createTemplateBatchesService 九方法（read/preview/sample/create/start/get/list/cancel/close，fixed_contract.methods 同名同序——read 核 templateRef 四字段并经 docs.getDocument 读 sourceRevision、模板 bytes 经 docx.open 固定 read 时源版本；create 冻结输入同事务原子入库、重复 row_number 具名拒绝；start 同 id live Map 单执行者、启动时 running 行/批标 interrupted（重启恢复）、mode=all|failed|interrupted、逐行短事务标 running→事务外渲染（无跨 await 长事务）→SAVEPOINT docs_template_row 内重核 templateRef+docx.registerGenerated+写行 documentId/revision/missing/status=completed 一起 RELEASE→失败行具名 failed 继续→取消停后续保成功行；get 按 rows+counts 行实数；cancel 未开始行→cancelled、在跑 worker 经 AbortController 真实中断；engine 分派 text 具名拒/legacy=leaf/docxtpl=worker/mixed=先 docxtpl 后 legacy 两段都成功才登记；field_schema 显式 array/object 单元格须合法 JSON、boolean 闭集映射、普通字符串绝不 JSON.parse）；mountTemplateBatches（8 条固定路由挂现 apiRoute+ctx.effect 卸载面，六列迁移在此执行、调用点在 index.js）。
  - `docs/docx.js`（modify）：transaction 由 BEGIN IMMEDIATE/COMMIT 改 SAVEPOINT docx_write/RELEASE（work 抛错 ROLLBACK TO+RELEASE 后上抛；批次行登记可与外层事务共存）；import 实现提取为 importDocument 具名函数（对象字面量内 `import(...)` 是动态 import 语法无法按方法名自引用）；新增 registerGenerated（fixed_contract.document_registration：复用现 import 的 decode/writeBlob/createDocument/event 私有写入路径，固定 artifact_role='deliverable'+source_of（模板引用+批次+行）+deliverable_batch，不进旧 shelf 表；readBytes 原件 CAS 与 64MiB 上限不动）。
  - `docs/index.js`（modify）：import mountTemplateBatches；mountDocx 调用行后 mountTemplateBatches(ctx,{db,docs,docxService,apiRoute,json,defineTool})（六列迁移经此执行）；apiRoute catch 增 `...(error?.code ? { code: ... } : {})`（409/template_changed、encoding_required 可见，不换 {ok:false,error} 协议）；模板元数据按 fixed_contract.metadata_rules 扩展——templateSelect/toTemplate 返回新六字段、getTemplate 在 docx_document_id 非空时经 getDocument 读 source_revision、createTemplate 扩 docx_document_id/engine（text|legacy|docxtpl|mixed 四值闭集）|field_schema|title_template|default_values（body 空且绑 DOCX 时允许纯 DOCX 模板，原正文调用保兼容）、updateTemplate 扩同字段且每次实际修改 revision+1、parseJsonObjectOrEmpty 新辅助（损坏 JSON 回 {} 不抛）。
  - `docs/tools.js`（modify，仅 documentSkillExecute）：findPython(skillRoot) → findPython(skillRoot, exec?.signal)；runProcess 加第 6 实参 exec?.signal（取消真实 kill 子进程，fixed_contract.cancel_fix）；isError 判定加 `payload.status === 'unsupported' || !payload.status`（unsupported 输出或空输出一律具名失败不当成功）。
  - `docs/package.json`（modify）：files 加 template-batches.js、tabular-export-guard.mjs、upstream/ooxml-redline-ref/template-batch.js、upstream/ooxml-redline-ref/safe-file-name.js、upstream/ooxml-redline-ref/template-fill-leaf.mjs；dependencies 的 xlsx 声明 `"0.20.3"`（semver 精确过宿主 stage() 锁定校验 semver.satisfies；package-lock.json resolved 指向 SheetJS 精确源 `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`，不回落 npm 旧 0.18.5）；docxodus 14.3.0 沿用 P03-W02 同一份不装第二版本。运行时依赖布局：`docs/node_modules` 经 npm install 生成（xlsx 0.20.3）；宿主锁定闭包 `runtime/node_modules` 以 --no-save 补入 xlsx@0.20.3（SheetJS tgz）并恢复 docxodus@14.3.0（docs/upstream/ooxml-redline-ref/vendor tgz）与 fflate@0.8.3——对 runtime 跑 npm install 会按 lock prune 掉 --no-save 补件（P03-W02 已记账的既定管理方式），本包补装 xlsx 时触发过一次 prune 后三包同装恢复；runtime/package.json/lock 零改动（git status 干净）。
  - `docs/client/docs-client.js`（modify，PREP-01 所建 source 入口上追加，P03-W01 管的 DocsPage/receive/groupAgentChanges 函数体零改动）：新增批处理状态（batch/batchInput）、动作面（batchTemplateRef/batchUpload/batchSetMapping/batchPreview/pollBatch/batchStart/batchRetry/batchCancel/batchDownload——上传 xlsx/csv→autoMatch 映射预览（手工补映射走 select）→首行预览→create+start→0.8s 轮询 get→失败行 mode=failed 只重试→取消→产物经 fetchDocxOpen 下载）、renderTemplateBatchArea 面板（模板下拉只列带 docx_document_id 的模板并显 engine、CSV 编码 utf-8|gb18030 选择、列映射 details、逐行成功/失败/取消/重试列表+下载，data-batch-row 标记）；「模板暂存」section 末尾追加面板挂载一行；export default 加 renderTemplateBatchArea。客户端构建产物 `client/index.js` 由构建脚本生成（exit 0）。
  - `docs/client/index.js`：构建产物（DSH-CLIENT-INSTALL-01 生成物，非手改）——`node packaging/scripts/build-dsh-client.mjs plugins/dsh-engine/docs/client/docs-client.js @juscite/dsh-docs/client plugins/dsh-engine/docs/client/index.js`（exit 0；react 系宿主 external）。
  - `packaging/assets-src/skills/legal_document_formatting/scripts/docx_worker.py`（modify，仅导入区/cmd_template_fill/build_parser 三处）：docxtpl/jinja2 条件导入（缺件时 docxtpl 分支具名 unsupported 不静默降级 legacy）；build_parser template-fill 加 `--engine {auto,legacy,docxtpl}` 缺省 auto（auto 按 word/*.xml 含 {{ 判 docxtpl，原无 --engine 调用兼容）；cmd_template_fill 按 engine 分派——docxtpl 走 cmd_template_fill_docxtpl（values JSON dict 保 list/dict/bool 原类型；DocxTemplate(src)+jinja2 StrictUndefined env+render(values,jinja_env=env,autoescape=True)；渲染成功前不写 dst：同目录临时 DOCX→os.replace→finally 清临时件；StrictUndefined 未定义变量具名失败；get_undeclared_template_variables(jinja_env=env,context=values) 只列模板有而 values 未给的 potential_missing；不捏造 replacements=len(values)，回真实 engine/potential_missing/output）；legacy 分支保原 {{key}} 单 run 标量替换语义（replacements=真实替换次数；回执补 engine=legacy 字段）。
  - `packaging/assets-src/skills/legal_document_formatting/scripts/skill_runner.py`（modify，仅 REQUIRED_IMPORTS 行）：加 "docxtpl"、"jinja2"（沿现有 imports_ok/ensure_runtime 在构建产物内核真实导入，不新写安装器）。
  - `packaging/assets-src/skills/legal_document_formatting/requirements.txt`（modify，末尾追加）：docxtpl==0.20.2、Jinja2==3.1.6（方案目录 commit 1f143fb 源包构建 wheel 随原 office-runtime 分发；保留 python-docx==1.2.0 与 lxml，不加第二 Docxodus 或旧 xlsx）。
  - `packaging/assets-src/skills/legal_document_formatting/SKILL.md`（modify，「通用 DOCX」节内新增「模板填充（template-fill）」小节）：复杂/新原 DOCX 模板统一传 --engine docxtpl 与 {% for %}/{% if %}/{%tr %} 表行循环结构标签写法示例、StrictUndefined/potential_missing 语义、两套语法显式区分不冒充等价；用户动作仍是选模板/给数据/预览/生成。SKILL.md 与 P01-W12 共用（共享序 P01-W12→P02-W01），只追加不删改既有节。
  - `probes/absorb-P02.suite.mjs`（modify，末尾追加 P02-W01 段，不改他段）：见下探针行。
  - 探针：`probes/absorb-P02.suite.mjs` 末尾 P02-W01 段（absorbRig({plugins:['docs'],domain:'docs'})+JUSCITE_SKILL_ROOTS 指 assets-src/skills，隔离数据根+合成模板与 CSV/xlsx/GB18030 数据，按 fixed_contract 固定样本逐条断言，零模型）：legacy 方括号模板批处理全流程（read 字段分类/结构指纹 64hex/原行号/identifyingKey→create 冻结→start 202→成功 2 行独立 DOCX 回 r2/r4 命名带行号互不覆盖、0/中文/案号不丢、optional 是/否整节删留同叶子原样→第 2 数据行 missing_fields 带缺字段名「案号」→mode=failed 只重试该行成功行 documentId 不变）；CSV encoding_required（utf-8 读 GB18030 字节 400+code，gb18030 显式读中文正确）；xlsx 前导零 0012/0 值（SheetJS 0.20.3）；映射记忆 remembered=true+同指纹；并发两批（docxtpl 批×legacy 批同时跑）documentId 全局唯一、deliverable_batch/artifact_role=deliverable 各归各批；docxtpl worker 直跑（--engine docxtpl：真实行数/对象/中文、无残留 {{ }}、{%tr %} 表行复制 3 行、页眉同 context、potential_missing 数组、缺变量具名失败不写 dst）；取消场景（12 行批 start 后立即 cancel：queued→cancelled 无 documentId、批 cancelled/interrupted、mode=interrupted 明确继续成功行不重造）；改版 409（templates/update revision+1 后旧 templateRevision create 直接 409+code=template_changed；源 DOCX 经 docx/save 改版后行登记 SAVEPOINT 内核 409/template_changed 该行无登记、旧批产物仍可打开、源原件指针=新版本文件原字节不覆盖）；重启恢复（db 直改 running 残留→start(mode=interrupted) 后无行卡 running）；upstream 纯函数 rowFill 断言（0 值/[支行]/中文否）；客户端构建产物含 data-batch-row 与 template-batches/read（ASCII 标记断言）。
- **登记外说明**：探针自身合成脚本初版缺 `import sys`（探针缺陷非产品缺陷，已修）；docxtpl worker 的 potential_missing 语义按 docxtpl 0.20.2 API（get_undeclared_template_variables 带 context 只列未提供变量）修正过一次初版调用（无 context 会误列全部变量）。

## docs 包 P02-W02 模板对象与字段建模（A0161/A0162/A0163/A0164/A0168/A0169/A0170/A0172/K0567；2026-12-11；来源=多来源综合：org-lifecycle-ref 12 个 .ex 原件+17 规则文件语义转写 + docassemble validation_code 语义 + 自有面接线；无逐字复制件、无新资产目录）

- **来源登记（主审集中令 2026-12-10：登记集中本档，改过的原文件一律不加文件头来源声明，成品代码零污染；本包未新建资产目录，故无 SOURCE.md/LICENSE.txt 落点）**。按业主 2026-12-08 取材方式从 2 家「取复制原件」综合优化成一套（org-lifecycle-ref、docassemble），不逐家堆砌、不留两份重复实现：
  - org-lifecycle-ref（AGPL-3.0，克隆在档 `产品\juscite线\2-观察\org-lifecycle-ref\20261206_克隆\org-lifecycle-ref\`；LICENSE.md=AGPL-3.0 全文，未复制进成品——本包只取语义转写为 JS/Python，不逐字复制 Elixir 代码，不搬 Ecto/Multi/Repo/Organisation 协作 SaaS；强著佐权义务照记：对外分发或联网服务须以同一许可公开相应源码或另获作者授权）：
    - `lib/org-lifecycle-ref_doc/content_types/content_types.ex` 27-56/81-238 create_content_type/fetch_and_associate_fields/create_or_update_content_type_field/build_validations_from_params → `docs/forms.js` createContentType/addContentTypeField/buildValidations；修原三缺陷：①字段创建失败可被忽略（{:ok,[nil,:error]}）→ 同事务建类型+字段、任一字段失败整体回滚并具名 fieldId；②create_field_for_content_type 拿不到 FieldType 静默 nil → 具名「无效字段类型」；③allowed validations 之外的规则被静默丢弃（reject_unallowed_validations）→ 具名拒绝。
    - `lib/org-lifecycle-ref_doc/fields/fields.ex` create_field/update_field/get_field/create_field_type/delete_field_type → forms.js createField/updateField/getField/createFieldType/deleteFieldType；修原 get_field 不校组织 → getField/deleteField/updateField 全部 workspace 不匹配具名 403；delete_field_type 的 no_assoc_constraint 语义 → deleteFieldType 仍被共享字段引用时具名拒绝。
    - `lib/org-lifecycle-ref_doc/forms/forms.ex` create/form_field_ordering/create_or_update_form_fields/create_form_entry/data_map 双键/validate_form_entry/check_data_mapping/create_form_mapping/transform_data_by_mapping（585-707 transform_mappings/transform_data）→ forms.js createForm/createFormEntry/createFormMapping/transformDataByMapping；修原三缺陷：①映射缺值静默跳过（transform_data nil→acc）→ 逐条 missing 报告+required 目的硬错误；②同目的字段 Map.put 覆盖 → 目的地重复具名失败（errors[0].fieldId=目的字段名）；③条目字段 ID 集合须完全相等（check_data_mapping）→ 未知 fieldId 具名单列、必填缺失逐字段报，可选缺失按定义放行。FormField 自带 validations/machine_name（184-227）语义保留；machineName→name→field_id 取值优先级（385-405/441-465）保留。
    - `lib/org-lifecycle-ref_doc/forms/form_mapping.ex` mapping embeds_many source/destination + changeset 必填 → forms.js docs_form_mappings 表 mapping JSON 列 + createFormMapping 逐条 source/destination 必填校验。
    - `lib/org-lifecycle-ref_doc/collection_forms/collection_forms.ex` CollectionForm/CollectionFormField 字段清单（title/description/type/meta CRUD）→ 按 A0163 记录卡 exact_changes「同forms记录kind=collection，不单独再建collection DB」：docs_forms 加 kind 列（template|collection 闭集）、docs_form_fields 加 field_type/meta 列；/forms/collections/create 路由强制 kind=collection；问卷材料引用走 docs_form_entries.materials（cases 证据 ID 引用，不生成第二材料主库）；删除有条目的采集表具名拒绝（条目历史保留）。
    - `lib/org-lifecycle-ref_doc/themes/themes.ex` 22-70 create_theme + 179-247 get_theme_details/normalize_hex/expand_hex → forms.js docs_themes 表（font_east_asia/font_latin/body_color/primary_color/secondary_color/typescale）+ `docx_worker.py` normalize_hex_color（expand_hex 3/4/6/8 位语义保留，非法回 000000）；字体资产/Minio/Roboto fallback 不搬（Word 走现 set_style_font/apply_profile——PROFILES 缺字体具名回落）。
    - `lib/org-lifecycle-ref_doc/frames/frames.ex` 147-153 validate_fields/216-299 transform_data_by_mapping/format_name/check_frame_mapping → forms.js checkFrameMapping/transformFrameData/updateFrame（字段集合变化派生新版本行不覆盖旧版）+ docs_frames 表；修原两缺陷：①format_name lower/空格转下划线碰撞（"A B"与"a_b"归并为一字段）→ 归一后撞名具名报出双方原名字段；②nil 静默跳过 → 缺失源逐条 missing 列表。frame 资产文件/Minio/get_engine 不搬；fields.json 仅真实 frame 后端消费时产出（transformFrameData 返回值）。
    - `lib/org-lifecycle-ref_doc/validations/validator.ex` validate(validation,user_input)→:ok|{:error,error_message} 合同 + `validator/` 17 规则文件 → forms.js validateField（返回 {ok,fieldId,message}）与 `docx_worker.py` _validate_single_rule/cmd_fields_validate（同一套规则合同两实现，JS 供 API 面、Python 供批次入口预检）。7 真规则照原逻辑：required（value!==true 放行/nil||"" 拒）、email（含@）、url（scheme+host，URI.parse→new URL/urlparse 等价）、max_length/min_length（Elixir String.length→JS Array.from/Python len 码点等价）、min_value/max_value（原仅 integer 子句、非整数走 rescue 报错 → JS/Python 数字先明确解析，非数值具名失败不跨类型排序）。10 桩真实现：regex（原 true→re.fullmatch 等价整串匹配）、range/decimal（Decimal 语义十进制字样+小数位上限）、date/date_min/date_max/date_range（datetime 真实日历，2026-02-30 拒）、options（列表成员）、phone_number（大陆手机/固话 re）、file_size（原 true→os.stat 实际读文件字节，不信客户端数字）。未知 rule 具名失败（原 Module.concat 无此模块会 rescue 成 error_message，现显式点名规则名）。自定义 error_message 覆盖合同保留；field_id 回显保留（validate_single_field 的 %{field_id:, error:} → fieldErrors[{fieldId,machineName,message}]）。
    - `lib/org-lifecycle-ref_doc/token_engine/handlers/smart_table.ex` 9-73 validate/resolve/render + 163-166 validate_table_map → forms.js resolveSmartTableToken/renderSmartTableMarkdown/normalizeTokenImport；machineName→machine_name→tableName 回退优先级照原；缺表返回 null→unresolved（原件 PM 分支保原节点语义 → 本包「缺表数据不让模板表消失：token 保原样不产假空表」）；修原 MD 渲染缺陷（无分隔行、无竖线转义）→ 标准分隔行+竖线/换行转义，0/false 原样字符串化（to_string 语义）；PM 表节点构建不搬（无第二 ProseMirror 编辑器）。
    - `lib/org-lifecycle-ref_doc/token_engine/handlers/holder.ex` 46-89 resolve（machineName→name→convert_to_variable_name 优先级）+ render（attrs.named 更新）→ forms.js resolveHolderToken/normalizeTokenImport HOLDER 分支；0/false 原样保留（不丢）；未命中 resolved=false 列 unresolved 保原标记；SIGNATURE_FIELD 只占位置/尺寸 signed:false（A0172「未签名状态明确，未知 token 列未解析不显示已签署」）；只固定三类 token 导入归一，不引入通用 registry 框架。
    - `lib/org-lifecycle-ref_doc/blocks/blocks.ex` create_block/get_block/update_block/delete_block + `lib/org-lifecycle-ref_doc/block_templates/block_templates.ex` create_block_template/get_block_template/update/delete/index + block_template_bulk_insert（19-28 CSVHelper.update_keys 映射）→ `docs/blocks.js` createBlocksService 全套 + bulkImportBlockTemplates；修原缺陷：①Map.keys 列序敏感 → 乱序表头按列名取列（mapping 显式键名，重复表头/缺列具名）；②无逐行结果 → {row,ok,id,title,error} 精确回行号（坏行「标题为空」具名）；③重复 title 静默覆盖 → 具名报与前哪些行冲突要求改名或走 update；图表 generate_chart 的 gant_chart_url 桩 → renderBlock 无渲染器配置具名「渲染未配置」422（绝不返回假 URL 成功）；kind 闭集 content|dataset 区分正文片段与数据集图表（记录卡 A0170 两对象不能统称条款库）；insertBlock 物化独立副本回源版本（插入不改块库）。
  - docassemble（MIT，克隆在档 `产品\juscite线\2-观察\docassemble\20261206_克隆\docassemble\`；LICENSE=MIT 未复制进成品——只取语义未复制文件，MIT 义务以本档此行为声明存证：随分发保留版权与许可声明）：`docassemble_base/docassemble/base/parse.py:1937` `self.validation_code = None`（每问题可挂 validation_code 的可信自定义校验语义，A0164「每字段可挂 validation_code、失败在该字段位置回显」原账）→ validateField 的 `date_after_field` 跨字段规则（挂在结束日字段、value 指向开始日字段键、失败定位结束字段、输入永不改动）与 `docx_worker.py` 同名规则；用户填值始终只是数据（`__import__("os")` 字样按字符串参与 max_length 校验，无任何 eval/执行路径）。
- **修改/新增文件**：
  - `docs/forms.js`（new）：ensureFormsSchema（docs_field_types/docs_fields/docs_content_types/docs_content_type_fields/docs_forms/docs_form_fields/docs_form_entries/docs_form_mappings/docs_themes/docs_frames 十张新表全在 docs.db 同库；doc_templates 只 ALTER 追加 theme_ref/frame_ref 两个 JSON 引用列——field_schema 由 P02-W01 已加，老字段零改动；ALTER 带 sqlite_master 存在性守卫）+ createFormsService（字段类型/共享字段/内容类型/表单/条目/映射/主题/frame 七组 CRUD + createFormEntry 17 规则逐字段验证返回 fieldErrors + entry snapshot 提交时字段定义快照 + materials 采集材料引用）+ 导出 validateField/FIELD_RULES/buildValidations/checkFrameMapping/transformFrameData/transformDataByMapping/resolveHolderToken/resolveSmartTableToken/renderSmartTableMarkdown/normalizeTokenImport + mountFormsRoutes（/forms/field-types/*、/forms/fields/*、/content-types/*、/forms/*、/forms/collections/create、/themes/*、/frames/* 挂现 apiRoute，错误沿 docsStatus catch 样板）。跨 workspace 一律具名 403；machineName 请求变更具名拒绝（映射稳定键）。
  - `docs/blocks.js`（new）：ensureBlocksSchema（docs_blocks/docs_block_templates 两表同库）+ createBlocksService（块/块模板 CRUD+版本递增、insertBlock 物化副本、renderBlock 具名「渲染未配置」、bulkImportBlockTemplates CSV 按列名映射逐行结果）+ mountBlocksRoutes（/blocks/* 12 条路由）。
  - `docs/index.js`（modify，仅 import 区/apply() 建服务两行/mountTemplateBatches 调用后两行挂载/模板 CRUD 扩展四处）：import createFormsService+mountFormsRoutes、createBlocksService+mountBlocksRoutes；apply() 内 createDocsService 之后 `const formsService = createFormsService({ db })` 与 `const blocksService = createBlocksService({ db })`；mountFormsRoutes/mountBlocksRoutes 挂 /forms/*、/content-types/*、/blocks/*；templateSelect/toTemplate/createTemplate/updateTemplate 增 theme_ref/frame_ref JSON 列（create 校验对象形、update 同列扩展、revision 计数规则不变）。
  - `docs/client/docs-client.js`（modify，PREP-01 所建 source 入口上追加）：renderFieldsPanel（字段类型/顺序/required/共享默认值 CRUD 面板，data-fields-panel/data-ct-field-id 标记）、renderFormEntry（浏览器原生类型约束 input[type=date/number/tel/email/url] + 服务端 fieldErrors 按 fieldId 原字段位置回显，data-entry-field/data-entry-error 标记）、renderBlocksPanel（两类型可见/插入为独立副本/CSV 导入逐行结果/渲染未配置具名展示，data-blocks-panel/data-block-kind/data-import-row/data-render-error 标记）；三个纯渲染函数+export default 增三个名字；DocsPage/receive 等 P03-W01 函数零改动。
  - `docs/client/index.js`：构建产物（DSH-CLIENT-INSTALL-01 生成物，非手改）——`node packaging/scripts/build-dsh-client.mjs plugins/dsh-engine/docs/client/docs-client.js @juscite/dsh-docs/client plugins/dsh-engine/docs/client/index.js`（exit 0；react 系宿主 external；产物含 data-fields-panel/data-form-entry/data-blocks-panel 及三函数名）。
  - `docs/package.json`（modify）：files 数组加 forms.js、blocks.js（exports 不动——两模块只经 index.js 内部 import）。
  - `packaging/assets-src/skills/legal_document_formatting/scripts/docx_worker.py`（modify，仅导入区/apply_profile 及其前新增主题辅助/cmd_normalize/cmd_from_markdown/build_parser/cmd_word_to_markdown 后新增 fields-validate 段）：apply_profile 加 theme 参数（返回 (changed, theme_warnings) 双值；theme 非 None 时调 apply_theme 真实写入字体/三色/字阶到 DOCX styles——主体色→Normal、主色→Title/H1、次色→H2/H3、typescale title/h1/h2/h3 覆盖字号；缺字体 winreg 字体表检测（含 HKLM/HKCU/WOW6432Node+常见中文字体英文家族名别名表）具名告警并回落本 profile 默认，非 Windows/注册表不可读不告警不假称缺失）；normalize/from-markdown 加 --theme JSON 文件参数（_load_theme；from-markdown 在第二段 apply_profile(body,headings) 落主题，页码脚注/脚注注入在其后原序不动）；build_parser 加 fields-validate 子命令（--schema/--values；schema.fields[].validations 与 values JSON 直跑同一套规则，fieldErrors 带 field_id/machine_name/rule/message（自定义 error_message 保留），unknown_values 列出 schema 外的值键，ok=无字段错误）；normalize/from-markdown emit 增 theme_warnings（有告警时）。
  - `probes/absorb-P02.suite.mjs`（modify，末尾追加 P02-W02 段，不改他段）：见下探针行。
  - 探针：`probes/absorb-P02.suite.mjs` 末尾 P02-W02 段（absorbRig({plugins:['docs'],domain:'docs'})+JUSCITE_SKILL_ROOTS/JUSCITE_OFFICE_PYTHON 指资产正本树与系统 python，隔离数据根，合成材料零模型）：①三层建模（字段类型/共享字段/两内容类型绑同字段；无效字段类型 400+具名+无半创建；跨 workspace 403 读/绑双向；条目 1/条目 2 两值互不污染；删 A 字段 B 仍 4 字段共享字段仍在）；②改展示名 machineName 不变+改 machineName 400+映射输出不变（版本冲突）+entry snapshot 改版不覆（旧字段定义可回看）；③重复目的/必填缺失 errors[0].fieldId 原字段位置+可选缺失 missing 报告+经 P02-W01 批次出两份 DOCX（张三/12000.00、李四/0、中文/日期全填入）；④17 规则×合法/非法 34 断言全过+自定义 message 保留+未知规则具名+date_after_field 跨字段定位结束字段+Python 字样只是数据+worker fields-validate 直跑（合法样仅 unknown 字段报错、非法样≥17 字段逐条报、自定义 message/结束字段定位/字样不执行）；⑤normalize --theme theme1 楷体/333333/8B0000/2F4F4F/16/12.5 真实写入 styles+原页眉表格内容仍在+theme2 改版后 themed1 仍旧主题+from-markdown --theme 可用+缺字体具名告警回落宋体其余色照写；⑥块 CSV 乱序表头 4 成功 1 坏行精确行号 6+图表渲染未配置 422 无假 URL+正文块两次物化独立副本编辑不污染块库；⑦SMART_TABLE machineName 优先/tableName 回退/0 值表行/HOLDER 0/false 原样/缺字段与缺表列 unresolved 不产假空表/签名占位保尺寸 signed:false/未知类型具名 unresolved；场景：表单未知规则 400、rig.reopen() 重启恢复表单/字段/条目/块模板全可读；K0567 verify：学习 DOCX（标题/编号/短标签/页眉）暂存→采纳→骨架含「第一条」+占位符委托人/合同编号+重复学习骨架逐字一致+模板库渲染出稿含填充值。
- **登记外说明**：探针调试期间修过 6 处探针自身缺陷（fieldType 引用名、JUSCITE_SKILL_ROOTS/OFFICE_PYTHON 前置缺失、validate 裸规则形、CSV 坏行空错列、token 输出键碰撞、stage 返回 staged.id 形状）——均为探针问题非产品缺陷；产品侧同步修 2 处：ensureFormsSchema 对 doc_templates 加存在性守卫（隔离裸 DB 场景，生产链 openDocsDatabase 先建表不受影响）、font_installed 增常见中文字体英文家族名别名表（注册表 value 名多为英文名，KaiTi/SimSun 等；表外字体只按原名匹配，匹配不到=缺失如实告警）。OnlyOffice 打开观察主题（A0168 验收第 5 条人工目视部分）与 K0567 精确版式 OO 编辑导出属桌面编辑器人工面，本轮 not_run（探针以 python-docx 读回 styles 断言字体/色值代替目视）。

## docs 包 P03-W04 修订枚举/详情/整段插删宿主引擎与版本写面（A0038/A0039/A0055/A0102/A0120/A0121/A0123/A0130/G011/G012/K0402；2026-12-11；来源=mike 复制原件（docxEditEngine/documentLocks）+ 现编译件同源新增 extractTrackedChangeDetails + @docx-editor.dev/core@2.37.0 pinned 依赖）

- **来源登记（主审集中令 2026-12-10：登记集中本档，改过的原文件一律不加文件头来源声明；资产目录 SOURCE.json/LICENSE 照旧随目录保留）**：
  - mike（MIT，20261206_克隆在档 `产品\juscite线\1-关注\mike\20261206_克隆\mike\`）两件复制：
    - `backend/src/lib/docxEditEngine.ts` → `docs/upstream/mike/docxEditEngine.ts`（1464 行，函数体零改动；仅适配三处 import：①`@mike/contracts` 的 DocEditReplayStep/EditFont/EditOperation/EditParagraphFormat 四类型内联为本文件导出 type，形状逐字段照抄原仓 `packages/contracts/index.d.ts:256-327`；②`./docxTrackedChanges` 改 `'./docx-tracked-changes.mjs'`（指向本目录现编译件）；③`./log`/`./safeError` 改文件内具名包装——logError 保持 `[${scope}]` console.error 前缀（原 log.ts:218 同形）、safeError 照抄原 safeError.ts:3-8 分类逻辑，`logError('docx-edit-engine',…)` 字符串保留。该 .ts 含 parameter properties（Refused 类），Node 26 strip-only 不能直接跑，按本目录 SOURCE.json 既有模式（.ts=编译源参考/.mjs=编译产物）以 shell-source esbuild 0.25.12 编出 `docs/upstream/mike/docx-edit-engine.mjs`（bundle:false/format:esm/platform:node，动态 import('@docx-editor.dev/core/automation'|'/store') 原样保留，node --check exit 0）。
    - `backend/src/modules/chat/engine/tools/documentLocks.ts` → `docs/upstream/mike/documentLocks.ts`（77 行原样复制零改动；纯 Node Map/Promise/AbortSignal keyed 互斥锁，erasable 语法，Node 26 类型剥离直接加载，不需编译件；实测 `import('./documentLocks.ts')` createKeyedLock=function）。
    - 许可义务：mike MIT；本目录 LICENSE（MIT，Open Legal Products）为既存件不动；`docs/upstream/mike/SOURCE.json` 是 P03-W01 前既存登记（docxTrackedChanges 条目），本包未改它——本包两件登记集中本节。
  - @docx-editor.dev/core 2.37.0（精确版本；mike 原仓 backend/package-lock.json:1381-1387 记 resolved https://registry.npmjs.org/@docx-editor.dev/core/-/core-2.37.0.tgz）：只引用文件——`docs/package.json` dependencies 追加精确 `"@docx-editor.dev/core": "2.37.0"`，`npm --prefix docs install --save-exact --ignore-scripts`（added 23）装入 docs/node_modules；宿主 stage() 锁定闭包（host.ts:882-894）按包声明在 `runtime/node_modules` 校验 semver——以 `npm --prefix runtime install --no-save "@docx-editor.dev/core@2.37.0" "plugins/dsh-engine/docs/upstream/ooxml-redline-ref/vendor/docxodus-14.3.0.tgz" "https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz" "fflate@0.8.3" --ignore-scripts` 补入闭包（不改 runtime/package.json/lock）。**闭包修复记账**：首次 `npm install --no-save @docx-editor.dev/core@2.37.0` 触发 npm 对 runtime 闭包按 package.json prune，剪掉宿主闭包既有的 --no-save 补件 docxodus@14.3.0、xlsx@0.20.3 并把 fflate 0.8.3 升到 0.8.4（semver 精确 "0.8.3" 将不满足）；已按原 resolved 来源（docs/package-lock.json 的 file: tgz 与 cdn.sheetjs.com）一次性装回并把 fflate 固回 0.8.3，node -e semver.satisfies 七项（jszip ^3.10.2/fflate 0.8.3/@xmldom 0.8.15/pi-schema 1.7.0/docxodus 14.3.0/xlsx 0.20.3/@docx-editor.dev/core 2.37.0）全 PASS（CLOSURE_OK）。cases(@tiptap)/knowledge(@lancedb/onnxruntime) 等重闭包在本副本 runtime/node_modules 本就不存在（本包动工前即缺，非本包剪除）。 **docs 侧 junction 事故记账**：`npm --prefix docs install @docx-editor.dev/core` 同步清掉了 P03-W02 建的运行环境 junction `docs/node_modules/@deepseek-ai/dsh-tools → runtime/dsh-shims/@deepseek-ai/dsh-tools`（npm reify 视其为异物剪除，P03-W04 段源直调因此报 Cannot find package @deepseek-ai/dsh-tools）；已按 host.ts:1121 dshShimsRoot 同款目标以 symlinkSync(junction) 重建并验证 require.resolve 命中 runtime/dsh-shims shim。
  - **engine applyText Juscite 政策补丁（对「其余函数体不改」的显式偏离，依据=本包成果口径第一句「律师未决修订不被隐式吃掉」+可观察预期「旧修订不被暗接受」+A0123「不静默改状态」+施工单检查入口 probe-docx-editor-host「未决修订重叠拒绝且不升版」）**：Mike 上游 applyText 对撞上未决修订的替换会 `acceptRevision` 隐式接受对方修订后重试（实读证实：w:id=99 未决插入被吃掉、正文写入了替换文字）；补丁把 applyText 的「接受-重试」循环改为直线代码——命中 unsupported-revision 即经 refusal() 返回具名拒绝（"This change touches a pending tracked change…"），对方修订原样保留。这与 SOURCE.json 既载的 XML 重写器 fork 政策（reject edits overlapping unresolved insertions）同源，两写入路径政策一致。宿主引擎 docxEditEngine.ts 此一处函数体偏离；其余函数体仍零改动。probe-docx-inline-revisions.mjs（exit 0）不受影响；探针 absorb-P03.suite.mjs P03-W04 段已加引擎路径撞未决修订具名拒绝断言（not_applied/具名原因/版本不变/901 原样）。
  - **probe-docx-editor-host.mjs 基线适配（检查入口，机械适配非放松）**：引擎保存剥掉未编辑 XML 部件可选的 `<?xml?>` 声明（XML 规范声明可选；实测部件内容逐字相同，178→123 字符=仅声明差）。该探针原 python 字节等值比较编码的是 legacyApply 只重写 document.xml 的旧行为；改为剥声明后逐字节比较，document.xml 仍要求原生 w:ins/w:del/w:b 在位。同因（引擎重序列化）absorb-P03.suite.mjs P03-W01 段页眉/页脚/脚注三处「逐字节不变」断言改按部件原文本包含核对（语义保持），图片二进制部件仍逐字节核对——W01 断言语义均为「未编辑部件不丢」，语义保持成立。
  - **extractTrackedChangeDetails 增加 paragraphIndex 字段**：{id,kind,author,date,text}[] 之上补 wrapper 所在段序（document 顺序数 w:p，正文/表格/内容控件同一计数，与 readDocxParagraphTexts 段序一致；嵌套 w:p 取最内层；段外为 null）。用途：引擎路径的 changes 不带 paragraphIndex（仅 legacyApply 自带），docx.js edit 按写回字段的 wrapper 段序回填事件行段落位置，保持 P03-W01 侧栏事件读面（typeof paragraphIndex==='number'）不回归。.ts 与 .mjs 两处同步（node --check 双过）。
  - 成员原账来源（施工单第二节登记，全部为「动工前核当前版本」线索，本包实现路线不替代）：A0038 workspace-review-ref chat.ts:72、A0039/A0120/A0123 workspace-review-ref docxTrackedChanges.ts:758/719/1126、A0055 workspace-review-ref DocxView.tsx:139、A0102 ooxml-redline-ref server.ts:1594-1630、A0121 workspace-review-ref chatTools.ts:371、A0130 ms-word-addin document.ts:23,45,130,174——本包按主审路线各自落到现面（见下），workspace-review-ref/ooxml-redline-ref/ms-word-addin 原件零复制。
- **修改/新增文件**：
  - `docs/upstream/mike/docxEditEngine.ts`（new，复制+import 适配如上）；`docs/upstream/mike/docx-edit-engine.mjs`（new，esbuild 编译产物）；`docs/upstream/mike/documentLocks.ts`（new，原样复制）。
  - `docs/upstream/mike/docxTrackedChanges.ts`（modify，末尾新增一函数）：`extractTrackedChangeDetails(bytes,{author?,kinds?})`——复用文件内既有 JSZip 加载/getZipEntry/createParser/elName/elAttrs/elChildren/getTextContent 树遍历，对 word/document.xml 的 w:ins/w:del 按 document 顺序取 w:id/w:author/w:date 并合并 wrapper 内全部 w:t/w:delText 文本；缺/空 w:date 返回 null 不伪造；无 w:id 的 wrapper 跳过（与 extractTrackedChangeIds 同口径：id 是决定的寻址面）；返回 {id,kind,author,date,text}[]；只读 word/document.xml（页眉/页脚修订不在 body 枚举内）。`docs/upstream/mike/docx-tracked-changes.mjs`（modify 两处，与 .ts 保持一致）：同函数编译形态插在 extractTrackedChangeIds 之后 + export 块加 `extractTrackedChangeDetails`（node --check exit 0；合成件自测四字段/缺日期 null/author+kinds 过滤 PASS）。A0123 验收依赖的 resolveTrackedChange 原函数零改动。
  - `docs/docx.js`（modify，本包协调面七处，P03-W02 以外的既有函数零改动）：①顶部 import：`applyTrackedEdits` 移除（edit 改走引擎后无直接调用）、新增 extractTrackedChangeDetails/extractTrackedChangeIds/readDocxParagraphTexts（同 .mjs）、applyDocxEdits（./upstream/mike/docx-edit-engine.mjs）、createKeyedLock（./upstream/mike/documentLocks.ts）；②createDocxService 顶部 `const docLock = createKeyedLock()`，docx_changes 建表加 `turn_id TEXT NOT NULL DEFAULT ''` 列并照 eventColumns ALTER 样板追加（老库升级），event() INSERT 写 turn_id；③edit(input,exec) 整体包进 `docLock.run(文书ID,async…)`（PS03 R2：锁内重读 document+expected_revision 校验兜底，第二个并发写入得具名 409；不同文书互不阻塞）；edits 参数扩为判别联合并逐条具名校验——缺省/find+replace 透传原语义、insert_paragraph{anchor,position,text,format_like?}/delete_paragraph{anchor}/format{find,context_before,context_after,font}；`applyDocxEdits(readBytes(document),edits,{author})` 写原生修订，result.bytes 走现有 save 流程，changes 事件带 wIds（无 wIds 回退 delId/insId）与 exec.turnId/callId（A0121 逻辑 change-set：一回合多次调用同 turn_id 归组、每次实际 revision 不可变）；引擎打不开时引擎模块自回退 legacyApply 只做替换、结构/字体项在 result.errors 逐条具名拒绝（不伪造 replay）；④apply 之后、save 之前的 exec.signal.aborted 取消检查沿用 P03-W01 既有行（未重复加）；⑤save(input,exec) 增加 A0102 绑定：`input.boundDecision={ids,action}` 存在时在同一 transaction 内把 change_ids 相交的 docx_changes 行状态置 accepted/rejected（exact 语义只动点名集合），保存失败整体回滚+删 blob——原事件与当前版本均不变，成功后二者共同变化；不加 hash 协议、不引入第二引擎；⑥read(input) 改 async：返回体追加 trackedChangeIds（extractTrackedChangeIds 诊断清单）、editableCoordinates（readDocxParagraphTexts accepted-view 段文本）、editScope 扩展写明「整段插删/字体走原生修订；超链接、域、图片等不可定向写——照常读取、写入逐项具名拒绝」（A0130 scope 文本同此说明；sections 投影字段名留给 P03-W06 未占名）；广义 paragraphs/text 读取保留；⑦changes(input) 返回体带 turnId；新增 service.trackedChanges 读面与枚举端点 `apiRoute('/docx/tracked-changes',['GET'])`（query document_id/documentId、revision 可选、author 按作者、kinds=ins,del）；decide 保持 resolveTrackedChange 循环、change_ids 全量一次提交（中途错 ID/旧版本具名 409 时未落任何保存=整批拒绝）并经 boundDecision 与保存同 SAVEPOINT 绑定；mountDocx 的 docx_edit 工具 schema 扩 edits 判别联合字段（type/anchor/position/text/format_like/font 带 additionalProperties:false——缺显式声明会被宿主 bridge_bad_decl 拒载，实测纠正）、docx_read 描述补三面。
  - `docs/index.js`（零改动）：枚举端点在 docx.js mountDocx 内注册，无需新挂载（施工单明示）。
  - `docs/client/docs-client.js`（modify，四处追加，既有函数零改动）：①card() 增四字段明细行——作者/type 中文（ins/del/insertion/deletion/formatting→插入/删除/格式）/日期，缺失显示「未记录」（extractTrackedChangeDetails 四字段口径，K0402 同板仍走 OnlyOffice native 卡）；②模块级 `trackedBulkWorkset(items,bulk)` 纯函数（按字面 includes/按作者相等/全部三种粒度出工作集；空字面/空作者筛不出任何行=空子串不许隐式全选）+ `renderTrackedPanel`（Word 修订清单侧栏：枚举 author/type/text/date 就地展示、粒度选择器+全选工作集框+逐项勾选、接受/拒绝所选→onDecide POST /docx/decide；工作集空时只提示不出按钮）；③DocsPage 新增 tracked/trackedScope/bulk 状态、`refreshTracked`（打开文书拉 GET /docx/tracked-changes）、`hydrateStatuses`（A0038 历史水合：按游标至多两批 GET /docx/changes，changeIds 相交映射回侧栏旧卡的 status/revision，不逐项请求）、`bulkDecide`（空选具名报错；dirty 先 save 再 POST；成功重开文书）、`downloadTurnFinal`（A0121 组级下载：按组内最大实际 revision 调 docx/open 下载 Blob）并在 open() 后挂两个刷新；④`renderTurnGroups`（Agent 修订按 turnId 折叠为一逻辑组：组头带组号与成员数、组内每次实际 revision/before→after/status 可见、组级「下载最终修订稿」按钮）挂进侧栏修订审阅上方。客户端回放面未建（G011 卡 client/docxReplay.ts 不落，OnlyOffice 不伪称能回放 Mike steps——A0055/K0402 定位同版本不跳第二渲染器）。
  - `docs/client/index.js`：构建产物（DSH-CLIENT-INSTALL-01 生成物，非手改）——`node packaging/scripts/build-dsh-client.mjs plugins/dsh-engine/docs/client/docs-client.js @juscite/dsh-docs/client plugins/dsh-engine/docs/client/index.js`（exit 0；react 系宿主 external）。
  - `docs/package.json`（modify，dependencies）：追加精确 `"@docx-editor.dev/core": "2.37.0"`（--save-exact；package-lock.json 随 npm 更新）。files 未动（upstream 目录已在 files 规则内）。scripts.build:client 既存不变。
  - 探针：`probes/absorb-P03.suite.mjs` 末尾 P03-W04 段（absorbRig({plugins:['docs']}) 真实挂载+隔离 dataDir，只追加不改他段；合成件 JSZip 构造：编号列表(numId 7)+既有「其他作者」未决修订(del 900 带 date/ins 901 缺 date)+表格+超链接+页眉脚+重复文本「金额 100 万元」×4，零模型调用）：宿主引擎一次调用替换×2/insert_par

## docs 包 P03-W50（文书产出规范五件套 / 补丁预览与审批 grants / 参考格式规范化，2026-12-11；来源=综合优化：cn-legal-ref + legal-rules-cn-ref legal-rules-cn-refHybridSystem + docxcompose 2.2.0 + stale-rules-ref）

- **来源登记（主审集中令 2026-12-10：登记集中本档，改过的原文件一律不加文件头来源声明；资产目录 SOURCE.md 与 LICENSE/NOTICE 照旧随目录保留）**——本包从 4 家取复制原件，按业主 2026-12-08「来源不止一家：综合优化成一套，不逐家堆砌、不留两份重复实现」办理：
  - `juscite-cn-legal-ref-261205-v0.3.17`（竞品情报取证副本只读；**无许可文件（未授予复制权，NONE）**，仓库根无 LICENSE/NOTICE/AUTHOR 原件可迁→不设 LICENSE.txt、不标宽许可；实查 2026-12-11）：`source/{%USERPROFILE}/.legalclaw/skills/legalclawdocwritermcp/SKILL.md`（351 行）→ `packaging/assets-src/skills/cn-legal-ref-doc-writer/SKILL.md`（new，本包独占）。改了什么：原 Writer 五件套方法完整保来源并改工具名——写入统一现 docx_edit（原生修订）/docx_read；真下划线=w:u 真格式经 format{font:{underline:true}}；删除与现仓不符的私有 MCP 工具调用（generate_document_choice_question/select_document_template/generate_document_detail_question/AskUserQuestion 协议/ShowCard/S3/unpack-pack 流程/output _modify(N) 保存规则/PowerShell 话术全部不搬）；「标红 FF0000 不用修订痕迹」改原生 w:ins/w:del（A0947 卡已判：红字仅装饰不能当修订）；「文末固定 AI 免责声明」改不擅自加（A0947 exact_changes）；版本链=docs revision/docx_changes 不转 output 主档；字数=实际工具输出不估算。资产目录登记=同目录新建 `SOURCE.md`。
  - `legal-rules-cn-refHybridSystem`（MIT；20261206_克隆在档 `产品\juscite线\1-关注\legal-rules-cn-reflegal-rules-cn-refHybridSystem\20261206_克隆\legal-rules-cn-refHybridSystem\`）：`backend/apps/contract_review/services/format_normalizer/docx_format_normalizer.py`（954 行，实读 _normalize_with_reference/_copy_page_layout/_copy_numbering_from_reference/_copy_header_footer/_fallback_classify/_strip_prefix 段）与 `llm_helper.py`（389 行）——reference-format 的参考格式属性/PAGE 构造与规则分类兜底语义来源；其四处已知缺陷在适配中逐条修正：①页眉脚逐段 tostring/fromstring 复制断链→改整 part 关系复制+rId 全量重绑；②页脚「先清空再重建 PAGE」丢非 PAGE 文字→改 PAGE 构造随 part 原文保留；③编号「清除旧定义再复制」覆盖目标列表→改 docxcompose add_numberings 新增映射不删既有；④classifier 无条件一级命中/兜底任意改写→改显式章节形态白名单+超长/已编号/已有级别不动+明确标 rule-fallback。原件零逐字复制（MIT 义务：登记来源即可）。
  - `docxcompose` 2.2.0（MIT；源包=方案目录 补读源码/docxcompose/source/docxcompose-2.2.0/ 的 composer.py（865 行）与 pyproject.toml 实读）：非 vendored——`packaging/assets-src/skills/legal_document_formatting/requirements.txt` 追加 `docxcompose==2.2.0`（构建 wheel 进原 office-runtime 分发，与 DOCS-TEMPLATE-BATCH-01 冻结机制同环境；不复制旧截取目录 template.py）；docx_worker.py 以 `from docxcompose.composer import Composer` 与 `docxcompose.utils`（increment_name/xml_elements_equal/xpath/IGNORED_STYLE_TAGS）作原语调用，并套上游两处 rId 重映射修正：①复制件 XML 关系属性（r 命名空间任意属性）按记录旧rId→新rId 全量重绑（上游只按 rId 排序规避重映射、add_referenced_parts 只补 r:id 漏 r:embed/r:link）；②悬空 r:id 引用原样保留具名 skipped（上游 add_referenced_parts KeyError）；另修 composer.py:435-436 样式映射无差别全量改写（只改写匹配原 styleId 的引用）。两处修正落在 `docx_worker.py` 的 _rf_copy_part_tree/_rf_rebind_relationship_attrs/_rf_import_styles（Composer.add_relationship 同构递归：同名部件编号/rId 排序/get_or_add 逐行为镜像，不用 Composer.append 混文档）。
  - `juscite-stale-rules-ref-261205-v0.3.24`（**无许可文件（NONE）**，实查同 P01-W11）：`source/out/main/index.js` 的 prepareEditablePatch/loadAlwaysGrants/changePreview 段——补丁预览保 documentId/base_revision/before/after/fidelity 与「有 changePreview 仍要求本次决定」的语义来源；其 Electron 消息/授权表（agentApprovalGrants drizzle 表）/fullContent 模式零搬运（施工单 A0969 差异明示），grants 落 runtime ApprovalGate 通用缝。
- **修改/新增文件**：
  - `packaging/assets-src/skills/cn-legal-ref-doc-writer/SKILL.md`（new）+ 同目录 `SOURCE.md`（new）：见上。
  - `packaging/assets-src/skills/legal_document_formatting/scripts/docx_worker.py`（modify，main/build_parser 点名函数 + 新增 cmd_reference_format/_rf_* 助手/_selfcheck）：`reference-format` 子命令（--input/--reference/--output/--scope/--structure）。对齐仅限 scope 选中源 section（显式序号越界具名 fail；all=与参考件逐一配对）；页面几何 pgSz/pgMar 属性级照抄+titlePg 镜像（python-docx get_or_add_pgSz/pgMar/different_first_page_header_footer 原链）；页眉脚 default/first/even 整 part 复制（同一参考部件只复制一次）、linkToPrevious 镜像=参考件本节无显式引用则撤源节显式引用、evenAndOddHeaders 设置镜像；正文对象与未选 section 零读改；PAGE 构造随 part 原文保留并计数回报；styles/numberings 导入走 docxcompose 原语+两处修正；非法资源路径（不存在/非 .docx/与源同文件/输出覆盖源）具名 fail；渲染产物临时文件+`_replace_staged_with_lock_retry` 原子替换。--structure 结构识别输入（items[{index,level,confidence?,source?}]）只写段落大纲级别（w:outlineLvl，经 CT_PPr.insert_element_before 按 schema 落位）：乱序按 index 排序归位、重复号/低置信(<0.6)进 pending_candidates 不写、越界/非法 level 具名 rejected、少返段落保持原样并计 uncovered；规则兜底只认显式章节形态（第X章/一、/（一））、超长>40 字/已编号/已有级别不动、明确标 source=rule-fallback（修原 classifier 无条件一级命中）。--selfcheck 自检面（python-docx/lxml/docxcompose 导入+reference-format 注册，缺件具名 exit 1）。
  - `packaging/assets-src/skills/legal_document_formatting/requirements.txt`（modify，一行+注释）：`docxcompose==2.2.0`。本机开发环境按施工单点名依赖以 `py -X utf8 -m pip install --no-deps docxcompose==2.2.0` + `babel`（docxcompose 运行依赖）装入（pip 无 --ignore-scripts 旗标，--no-deps 等价隔离；纯 wheel 无构建脚本），--selfcheck 实测 exit 0（docxcompose 2.2.0）。
  - `plugins/dsh-engine/docs/docx.js`（modify，createDocxService/mountDocx 两处 + patchIdOf 助手，P03-W04/W02 既有面零改动）：①模块级 `patchIdOf(documentId,expectedRevision,edits)`=sha256 纯哈希（同输入同 id，无状态表）；②`preparePatch({document_id,expected_revision,edits})`：只读算预览不写库——与 edit 同一 applyDocxEdits 定位逻辑，返回 {patchId,documentId,baseRevision,items,errors}，items 每条带 index/op/before/after/fidelity（引擎路径 replay 非空=exact，legacy 回退=content_only）/wIds/reason/paragraphIndex；③`edit` 可选 patchId 绑定校验（哈希不一致具名 409「补丁预览与执行内容不一致」，不传零变化；基线过期走原 409 具名冲突）；④mountDocx 追加 `apiRoute('/docx/patch/prepare',['POST'])`。
  - `plugins/dsh-engine/docs/index.js`（modify，apply 内追加一处；照做清单写「P03-W13 挂载行后追加」——共享序本包先于 W13 写本文件、W13 挂载行尚不存在，按序插在既有格式路由段（P02-W06 format-normalize）之后具名记账）：import 追加 node:child_process.spawn 与 node:url.fileURLToPath（内建，非服务）；`formatWorkerScript()`（JUSCITE_DOCX_WORKER 覆盖或自插件目录向上 6 级推导 packaging/assets-src 开发树布局；packaged 布局由打包轮接 env，本包 not_run）+ `runFormatWorkerCli`（照 shelf.js runPythonCli 超时样板本地实现：launcher 分词/stdout stderr 尾段 16k/超时 kill/具名结果；JUSCITE_OFFICE_PYTHON→config.pythonLauncher→平台缺省）+ `apiRoute('/format/reference',['POST'])`：readFormatTarget CAS（expected_revision 不符 409）、参考件 base64 过 64MiB/boundary/guardedExtractDocxParagraphs 校验、源件/参考件/structure JSON 落受控 exports 工作目录、worker 具名失败 502/超时 503、产物经 docxService.import 入库为新副本并回报 sections/changes/styles/numberings/structure/skipped（finally 清临时件，原件不动）。
  - `plugins/dsh-engine/docs/client/docs-client.js`（modify，DocsPage 两处追加 + 模块级两组件 + 导出；既有组件零改动）：①模块级 `renderPatchPreview({preview,busy,onDecide})`——补丁预览卡（docId/base_revision/before/after/fidelity/errors；「本次决定：批准后按现有 docx_edit 写入原生修订；历史授权不跳过本预览」常显；无 approvalId 只读展示不冒充可批准）；②模块级 `renderReferenceFormatPanel({busy,hasCurrent,form,result,onForm,onPick})`——scope 选择（all/第N节/1–3节）+选参考 DOCX+结果与原件差异提示（页面节/页眉/页脚/链接撤挂/PAGE 域保留计数+具名 skipped）；③DocsPage 追加 refFormat 状态与 refFormatInput、pickReferenceFormat（dirty 先 save 再选件）、runReferenceFormat（POST format/reference→refresh→notice 差异摘要）、defaultPatchDecision（POST /v1/approvals/{id} allow/deny）、changePreview/onPatchDecision props（宿主接线归 Agent 会话面）、header「格式规范化」按钮+隐藏参考件 input；④导出面追加 renderPatchPreview/renderReferenceFormatPanel。构建产物 client/index.js 由 build-dsh-client.mjs 生成（exit 0，react 系宿主 external）。
  - `runtime/src/server/approval-gate.ts`（modify，本包独占；SYS-01 同文件合并施工——本包只加 scoped grant 与幂等裁决，不动 policy 闭集与 park 面其余行为）：①import 追加 mkdirSync/renameSync/writeFileSync（node:fs）与 dirname（node:path）；②ApprovalGate 增 adjudicated 幂等表（approvalId 唯一、上限 1024 FIFO）与 sessionGrants/alwaysGrants；构造期读 `<JUSCITE_DATA_DIR>/approval-grants.json`（serve-entry:623 启动即设该 env；缺席=纯进程内态；坏文件空表起步 fail-closed）；always 落盘 staged+rename 原子写；`grantScope/revokeGrant/hasGrant`（键=actualToolId 原名精确匹配；session 键含 threadId 不跨线程；撤销后 hasGrant 落空回现 policy）；③decide 幂等裁决：pending 走原 finalize；已终态重复同决定回 true（不二次执行）、换决定/超时后 approve 撞终态 false（HTTP 409）；finalize 终态写幂等表（entries 256 驻留淘汰不影响复裁判定）；④askToolApproval 在 auto 豁免后、park 前插 grant 豁免一行：`carriesChangePreview(args)`（任意层递归认 changePreview 键，通用键名不放业务 schema）为真则永不豁免；⑤文件头补 P03-W50 语义注记。runtime typecheck exit 0、dist 重建 exit 0（探针消费 dist 产物）。
  - 探针：`probes/absorb-P03.suite.mjs` 末尾 P03-W50 段（absorbRig({plugins:['docs']}) 真实挂载+隔离 dataDir，只追加不改他段；合成材料零模型调用）：SKILL 五件套改点断言、preparePatch 幂等/不升版/patchId 绑定执行/基线 409、审批幂等（重复同决定回原结果/换决定 409/超时后 approve 不复活）、grant（always 豁免+撤销持久重开仍撤、session 不跨线程、changePreview 永不豁免）、reference-format 全链（3 section 混横竖 first/even/default+图片页眉+空洞超链接+PAGE 页脚+同 styleId 不同属性+同 numId 列表：对齐选中节正文/未选节不变、图片/URL/文字/页码全在、新样式/编号独立、目标原列表继续、非法路径拒绝、乱序/重复/少返 structure 不错误套段、失败不覆盖原件）+ 构建产物标记断言。

## docs/cases/workspace/butler 包 P03-W13（工作面保存闭环与版本治理：停顿保存/外部编辑观察器/项目 FID 发布/版本树标注继承/状态锁稿/WOPI 可选/案件盘上工作区，2026-12-11）

- **来源登记（主审集中令 2026-12-10：登记集中本档，改过的原文件一律不加文件头来源声明；资产目录 SOURCE.md 与 LICENSE/NOTICE 照旧随目录保留）**——本包按业主 2026-12-08「来源不止一家：综合优化成一套，不逐家堆砌、不留两份重复实现」办理；各源均为语义/行为转写（源为 Elixir/Java/Python/CJS bundle，无可逐字入 ESM 产品的形态），无整文件逐字复制、无新增 vendored 目录：
  - `org-lifecycle-ref`（AGPL-3.0；20261206_克隆 `产品\juscite线\2-观察\org-lifecycle-ref\20261206_克隆\org-lifecycle-ref\`）：`lib/org-lifecycle-ref_doc/y_documents/auto_save_manager.ex`（120 行全文件实读，GenServer idle-debounce：user_activity 重置计时→停满 4s 才保存）——`docs/client/docs-client.js` 新增 `scheduleIdleSave`（5 秒 idle 计时器，输入经 changed() 重置、停满且 dirty 且无 operation 时调现 save()；30s 周期/blur/卸载清理沿用）。Yjs/YEcto 持久化面不搬（A0167 已实读判定与 DOCS-ONLYOFFICE-PRESERVE-01 冲突）。
  - `dunning-billing-ref-org`（AGPL-3.0；只引用文件，零复制）：`dunning-billing-ref-client/.../launcher/DocumentObserver.java`（外部编辑观察器职责）→ `docs/external-edit.js`（Node fs watch+mtime/长度兜底转写；原 mtime 提前 ack/目录任意 ~$ 锁判已保存不搬）；`dunning-billing-ref-server/dunning-billing-ref-io/.../WopiEndpoint.java`（249 行实读，CheckFileInfo/GetFile/PutFile/lockOperation 四端点合同、令牌绑定文档+用户、TTL≤12h、锁 30min 到期）→ `docs/wopi.js`（node:crypto HMAC 转写；EJB/WildFly/Elytron 容器面不搬；锁落 docs 同库表使「进程重启到期一致」可验）。
  - `OpenContracts`（MIT；20261206_克隆）：`opencontractserver/annotations/services/version_review.py`（512 行实读，AnnotationVersionReviewService.carry_version/propose/human_annotations/_lock_review）→ `docs/annotations.js` 新增 `createAnnotationsService`（doc_annotation_carry 决策表：唯一文本匹配自动提议=auto、重复/缺失=stale 待人工；连续换版待决重定向当前目标不重复；propose approve/drop 人工审决；未经同 doc 权限 403）。跨文书 corpus 继承/关系边复制/PDF token 层不搬（本模型注只属一个 document_id）。
  - `upstream-legal-ref`（**无许可文件（NONE）**，实查同前）：`source/dist-electron/workspace.js`（164 行实读，buildCaseYaml/buildAgentsMd/ensureCaseWorkspace）→ `cases/registry.js` 新增 `caseYamlText/agentsMdText/ensureCaseMeta/exportCaseMeta`——只取「首次生成与导出模板」职责，原默认覆盖语义不搬（已有文件一律不覆盖，显式 exportCaseMeta 才刷新 case.yaml）；标量值 JSON.stringify（合法 YAML 标量，冒号/引号/换行不破坏）。
  - `legal-rules-cn-refHybridSystem`（MIT；20261206_克隆）：`backend/apps/doc_workspace/api/write_api.py` 与 `services/write_service.py`（乐观锁 expect_mtime/漏锁即放弃/发布失败两状态语义）→ `docs/external-edit.js` `publish`（FID 绑定一份 canonical：漏 expectedRevision 409、原路径字节不对应任何已知版本=库外改写 409、只读失败返回 {document_saved:true, published:false, recoverable:true} 两状态可恢复重试；用字节 equals 链对照替代 mtime 容差——A1025「不降到 mtime 锁」）。
  - `research-tools-ref`（Apache-2.0；只引用）：`plugins/office/docx.js` 的 validateDocx/checkInflated——`docs/upstream/research-tools-ref/docx-validation.js` 已由 P02-W10 建好并在档，本包零新增复制，只确认本包要用的 validateDocx 导出在位（外边界预算校验沿用）。
- **修改/新增文件**：
  - `docs/external-edit.js`（new）：受管副本 session（openSession/watch/finish/recover/listSessions/status/publish/close）。docx_external_sessions 表（施工单固定 7 列）；副本落 docx.filesDir/external-edits/<id>.docx（每会话独立文件，同目录 ~$ 锁文件不挡另一文档）；watch=node:fs.watch 父目录按精确文件名过滤 + 750ms mtime/长度兜底；读取限时 5s 重试（0 字节/EBUSY/原子 rename 半程，上限具名）；导入=与上次成功 bytes/当前版本 equals 去重 → docx.save CAS（CAS 基线=会话已同步版本，Agent 先升版具名冲突保外部 bytes 不默覆盖）；finish 先最后读/比/存，成功才清 staging（冲突态拒绝释放），discard 清副本；recover 重挂+立即回库；shellOpen 未注入=503 具名拒绝外部编辑功能。
  - `docs/wopi.js`（new，可选适配默认不挂）：四端点+token/editor-config 六条路由仅在 config.wopiEnabled===true 时由 index.js 创建挂载；令牌 HMAC-SHA256 绑定 documentId+user、TTL min(请求,12h)、签名/过期/文档绑定不符一律 401；PutFile 锁合同（X-WOPI-Lock 不匹配 409 带 x-wopi-lock 回头）+ 漏/旧 X-JUSCITE-Expected-Revision 409 → 字节走现 docx.save CAS；lockOperation 五动词不一致一致 409，锁 30min 到期即清（表持久，重启同判定）；editorConfig provider 未配置=available:false 具名说明。
  - `docs/docx.js`（modify，createDocxService/save 两处追加，既有行零改动）：顶部新增 docx_locks（固定 3 列）+docx_lock_events（操作者/原因/flow 历史）+docx_source_bindings（fid 主键）三表；assertNotLocked（423 具名）插在 save() 写入口——save/edit/decide 同口覆盖；restore 经 docs.restoreVersion 入口包裹查锁（documents 业务不动；解锁不隐式接受未决修订）；save 返回体加 sourceFid（input.sourceFid 在场时登记 FID↔documentId 绑定，同 FID 绑他文书=分叉 409）；服务对象追加 lockDocument/unlockDocument/lockState/lockHistory（解锁只允许锁稿作者或 owner=true；跨 flow 加锁/解锁具名 409 带两侧 flow）。
  - `docs/annotations.js`（modify，文件末尾追加 createAnnotationsService，mountAnnotations 零改动）：doc_annotation_carry 表（UNIQUE(document_id,annotation_id,target_revision)）；carryVersion/propose/humanAnnotations 三方法+toAnnotation/readable 闭包内本地定义（不 import mountAnnotations 内部）。
  - `docs/index.js`（modify，apply 内 mountAnnotations 行后追加一段+import 三行）：const externalEdit=createExternalEditService({db,docx,shellOpen:config.shellOpen?}) + ctx.effect 关闭；const annotations=createAnnotationsService({db,docs})；注册 9 条 apiRoute=/external-edit/{open,status,finish,recover} + /annotations/{carry,propose,decisions} + /{lock,unlock}；WOPI if(config.wopiEnabled===true) 分支（默认关闭）。具名偏差两条：①原写「P03-W11 挂载行后追加」——共享序本包先于 P03-W11 写本文件，该行尚不存在，按序插在既有 mountAnnotations 行后记账；②annotations 的 list 面已由 P01-W13 的 /annotations/list 注册（同 path 不能重复挂），本包的待决清单面以 /annotations/decisions 落名；publish（A1025 发布函数）为 external-edit 服务方法、不占 9 条路由合同，客户端发布态两状态 UI 归后续包。
  - `docs/client/docs-client.js`（modify，模块级两函数+DocsPage 五处追加+导出两项，既有函数零改动）：scheduleIdleSave（导出，idleMs 生产值 5000）；recoveryPane（导出，纯渲染：检测上次未结束 session 显示恢复/丢弃两钮，恢复只载已保存内容不谎称回收未发送字节）；DocsPage：extSessions 状态+idleSave ref、changed() 重置计时、useEffect 装配/卸载 cancel、open() 后拉 external-edit/status、恢复/丢弃动作经 /external-edit/{recover,finish}。构建：`node packaging/scripts/build-dsh-client.mjs plugins/dsh-engine/docs/client/docs-client.js @juscite/dsh-docs/client plugins/dsh-engine/docs/client/index.js`（exit 0；react 系宿主 external；同插件同批只此一次）。
  - `cases/registry.js`（modify，ensureCaseDir+模块级四函数+mountRegistryFace 两路由追加）：ensureCaseDir 返回对象带 caseYamlPath/agentsMdPath（不改既有建目录行为）并在目录就位后调 ensureCaseMeta（已有文件不覆盖）；caseYamlText/agentsMdText/ensureCaseMeta/exportCaseMeta 导出；建案/改名处（POST /cases 与 /cases/update）经 businessRequest 投 butler /tasks/workspace-sync（fail-silent 不阻断主操作）。
  - `butler/tasks.js`（modify，mountTasksFace 路由面追加一条，syncCaseWorkspaceTodos 函数体零改动=施工单「无 diff 需要」按字面遵守）：POST /tasks/workspace-sync {caseId} → 现 svc.syncTodos（其内部走既有 syncCaseWorkspaceTodos；待办清单以 butler 库为准，cases 不直读别家主库）。不加此回环入口则「改名后同步一次」无真实通路——此为本包对「无 diff 需要」的唯一超出，具名记账。
  - `workspace/index.js`（modify，resolveInside 增真实路径面+import 两名）：根内 junction/symlink 指向根外具名 400（已存在目标按 realpath、未存在按最近存在祖先 realpath+词法余段；probe-56 修法同型）；错案 ID/目录缺失具名拒绝不另建空库（readCaseRow/readWorkspacePath 既有行为）。
  - 探针：`probes/absorb-P03.suite.mjs` 末尾 P03-W13 段（absorbRig({plugins:['butler','cases','data-provider','docs','workspace']})，只追加不改他段；合成 STORE 形 DOCX 零模型调用）：scheduleIdleSave 真函数行为五态（停满恰一次/输入重置/非 dirty 不发/operation 让路/409 onError）+构建产物标记；外部编辑全链（shellOpen 具名拒绝、同长度原位改写、重复事件不升版、原子 rename、0 字节兜底、Agent 先升版冲突保 bytes、~$ 不挡另一文档、退出重开 recover 回库）；FID 发布（绑定/原生修订 w:ins 回原路径/漏版本 409/库外改写 409/只读两状态）；标注跨版继承（唯一句 auto、重复/删除句 stale、三版连续上传待决只指当前目标无重复、approve/drop、无权限 403）；锁稿（四类写面 423 不升版、无权解锁 403、跨 flow 409、解锁后未决修订仍在、历史可回溯、重启一致）；WOPI（默认关闭 404、令牌绑定/过期/签名错 401、Put 旧/漏 revision 409、锁冲突五动词一致 409、到期重持、editorConfig unavailable）；案件盘上工作区（冒号/引号/换行标题 case.yaml 字段原样、四目录、AGENTS.md 产品块、改名后 butler 同步、yaml 仅显式导出刷新、ensureCaseMeta 幂等）；workspace resolveInside（junction 指向根外 400、根外相对路径 400、错案 ID 404 不建空库）；ZIP 预算（伪 ZIP/坏 EOCD 具名失败、普通 DOCX 直过）。整组 `node probes/absorb-run.mjs P03` 5/5 PASS。
- **探针环境修复（非代码改动，gitignored 区）**：runtime/node_modules/@tiptap 空目录致 cases 插件挂载 bridge_bad_manifest（宿主闭包校验）；以 cases/node_modules 已在档的 @tiptap 3.29.2 同版本 15 包建 junction 补齐闭包（零 npm/零网络/零全局安装；不影响 git 与他人包）。

## docs 客户端 P13-W157（编辑器失败回退页与共享组卡组件：EditCardsSection 落地，2026-12-11）

- **来源登记（主审集中令 2026-12-10：登记集中本档，改过的原文件一律不加文件头来源声明；资产目录 SOURCE.md 与 LICENSE/NOTICE 照旧随目录保留）**——本包按业主 2026-12-08 取材方式办理（3 家综合优化成一套，不留两份重复实现）：
  - `mike`（MIT；20261206_克隆 `产品\juscite线\1-关注\mike\20261206_克隆\mike\`）：`frontend/src/app/components/assistant/message/EditCardsSection.tsx`（276 行全文件实读；BulkEditActions/EditCardsSection/EditCardsSectionContext 三件语义照搬）→ `docs/client/edit-cards-section.tsx`（new）。适配（综合优化，来源声明不进文件头、只落本档）：①`@mike/ui` 的 EditCardsSectionUI/PillButtonUI 内联为轻量 JSX（不装整个 @mike/ui，构建产物 grep '@mike/ui' 零残留），样式经 containerClassName/summaryClassName/actionsClassName/progressClassName 接现 DSH jd-* 类；②`resolveDocumentEdit`（@/app/lib/mikeApi）与 `applyOptimisticResolution/resolveEdit`（../editResolution）不搬——DSH 组卡动作唯一通道=DocsPage decide(row,action)（写编辑器原生修订）+save()（expectedRevision CAS 落库），无 mike 的「编辑器右键决定」双通道，`useEditorDecisions/onDocRevisionsResolved`（docxLiveEdit）一并去除；③`EditAnnotation` 换现修订行子集 EditCardsRow（id/author/type/excerpt=groupAgentChanges 行形状）；④批量决定 fail-fast（首卡失败即停、onError 具名、save 不执行），mike 的逐卡继续+乐观 DOM 回滚语义不搬；⑤lucide 图标无引用需求不引入（bundle 无 lucide 外键，沿 knowledge-client 内联先例）；⑥契约缺失渲染空态不崩（U0078/P06-W53 未就绪的降级面，施工单第 2 条降级路径）；⑦RESPONSE_GLASS_SURFACE 容器样式不搬（换 containerClassName）。MIT 许可文本随 mike 来源目录在档；本文件未改标其他许可。
  - `DOMPurify-3.5.1-64db5871`（Apache-2.0）与 `upstream-legal-ref`（无许可文件）：本包零新增复制——HTML 净化面（html-import.js/purify.es.mjs/sanitizeHtml.js 差异 K0041）整条已由 P02-W10 实现并在档，本包只保留其验收挂账；A0904 失败回退页无外部来源（现 docs-client 上的具名新增）。
- **修改/新增文件**：
  - `docs/client/edit-cards-section.tsx`（new，见上）。
  - `docs/client/docs-client.js`（modify，模块级两函数+两处既有函数改+DocsPage 六处追加+导出两项，其他包组件零改动）：①`classifyDocxMountFailure/probeAsset`（新，A0904）：挂载失败三分类纯函数——bridge_unavailable（wrapper 页未定义 window.DocsAPI）/vendor_missing（assetBase 缺或 onlyoffice/index.html 不可达，detail=缺失文件 URL）/document_open_failed（document:error 具名 requestType 或 open-buffer 超时），fetch 探测只在失败路径发生一次；②`createDocxEditor`：ready 超时参数化（readyTimeoutMs，缺省 60s；window.__DOCX_READY_TIMEOUT_MS__ 为探针/自动化旋钮）+ready.catch 防未处理拒绝+readyGate（ready 超时与 loaded/open-buffer 竞速——修原顺序 await 下 send 65s 超时可先于 ready 超时触发、分类失真且悬挂未处理拒绝）+catch 先取可观察事实再清理（在途请求一并终止）并按分类抛 {code,detail}，send 的 pending 记 type；③`renderEditorFailurePane`（新，导出）：具名缺项文案（桥未就绪/资源缺失附文件名/打开失败附原因）+三动作（重试/下载现原件/返回工作台），failure 空值不渲染；④DocsPage：`editorFailure` 状态+`salvagedBytes` 内存备份与 2s 去抖快照（changed() 触发、保存落库后作废、卸载清理）、open() 四改——text_only 早退（非 Word 零 Office 调用+具名提示）、销毁前 salvage（dirty&&!discard 时抓 editor.save() 字节）、挂载失败 catch 转 editorFailure（不 rethrow，回退视图接管）、salvage 同 id 重开时带回并 changed() 标 dirty 落库、`downloadOriginal`（现 docx/open 原件链出 Blob 下载——施工单括注 /api/juscite-docs/export 按 renderId 导出渲染稿不接文书原件，按现实现取 docx/open 通道，具名记账）、`retryEditorMount`（沿现 open 重试不清 dirty 草稿）、侧栏修订审阅区挂 EditCardsSection（Context Provider 注入 decide/save/onError）；⑤导出面追加 renderEditorFailurePane/classifyDocxMountFailure；⑥签名加 onNavigateApplication（回退页「返回工作台」=openApplicationPage(null)，SlotOutlet ownerProps 现成传面）。构建 `node packaging/scripts/build-dsh-client.mjs plugins/dsh-engine/docs/client/docs-client.js @juscite/dsh-docs/client plugins/dsh-engine/docs/client/index.js` exit 0；产物 grep '@mike/ui' 零残留。
  - `shell-source/src/renderer/src/slots/plugin-client-boot.ts`（modify，照做清单未点名文件——执行规矩2「清单没写到的小事按最直接的方式补上」：重试必须复用现 boot 的 ctx 组装与 PIT #84 生命周期句柄，在 Workbench 里第二份实现即重复）：抽 `applyBundleRow`（boot 主循环逐字移入，语义不变）+模块级 `appliedModuleIds` 账+`injectBundleScript` 加 force 重注入（重试 apply 失败插件必须换新 factory，旧脚本里抛错的 apply 不能被物化第二次；整体重跑 boot 会把已成功插件以差集回退 row.plugin 记成 bridge_unknown_module 误记账）+`retryFailedClientPlugins` 导出（只重跑 __JUSCITE_SLOTS_DEBUG__.failed 具名行；行消失（卸载）如实清空；face mounting/不可达具名记账）。既有 plugin-client-boot.test.ts 5/5 PASS（vitest 实跑）。
  - `shell-source/src/renderer/src/components/Workbench.tsx`（modify，SlotOutlet 区域）：pluginBootFailures/reloadingPlugins 状态+2s 轮询读 __JUSCITE_SLOTS_DEBUG__.failed（status=done 才采纳；'<boot>' 行不进用户面）+reloadFailedPlugin（retryFailedClientPlugins）+renderApplicationPage 内 SlotOutlet 上方失败占位块（『插件 <name> 加载失败（<错误摘要>）』+『重载插件』按钮；failed 为空零渲染——不把 debug 全绿当用户可见）。shell web tsconfig --noEmit exit 0。
  - 探针：`probes/absorb-P13.suite.mjs` 末尾 P13-W157 段（67 条 assert；absorbRig({plugins:['docs']}) 真实挂载+合成 wrapper iframe（jsdom requestInterceptor+dummy host）+假插件 blob script 真注入链；只追加不改他段；合成 STORE 形 DOCX 零模型调用）：三场景分类（bridge/vendor/document_open 真挂载失败）、回退视图三文案三按钮真渲染、DocsPage 全真流程（text_only 零 Office、草稿 dirty→save r2→挂载失败→回退视图→下载现原件（anchor download 实录）→返回工作台（openApplicationPage(null)）→重试成功载入含草稿版本）、假插件 boot 隔离+重载修复（成功插件 slot 计数不翻倍）、组卡单卡/多卡批量+进度+fail-fast+契约缺失空态、构建产物无 @mike/ui。检查入口 `node probes/absorb-run.mjs P13 P13-W157` → PASS（1/1）。

## docs 包 P03-W03 文档往来回稿、条款历史、对方 markup 处置与 amendments 修订登记（A0110/A0111/A0112/A0113；2026-12-11；来源=ooxml-redline-ref 复制原件多来源综合（A0110-A0113 共母本 document-exchanges/clause-history/document-markup/document-amendments + return 四件/markup 四件/comments/对应模块），按业主 2026-12-08 取材方式综合成一套）

- **来源登记（主审集中令 2026-12-10：登记集中本档，改过的原文件一律不加文件头来源声明；资产目录 upstream/ooxml-redline-ref/ 的 SOURCE.md 逐文件行已补 10 行，LICENSE.txt（GPL-3.0 全文）照旧随目录保留）**——ooxml-redline-ref（GPL-3.0；`产品\juscite线\1-关注\ooxml-redline-ref\20261206_克隆\ooxml-redline-ref\` 2026-12-06 克隆；许可义务照记：强著佐权，对外分发须以同一许可公开相应源码或另获作者授权）：
  - A0110（七信号匹配/往来注册）：`services/ingest/src/document-return-matching.ts`（stampDocumentReturnMarker/readDocumentReturnMarker/signalsOf 七信号/dice/filename/inspectDocumentReturn 逐函数）→ `docs/upstream/ooxml-redline-ref/document-return-matching.js`；`document-return-tie-break.ts`（全分读 sourceParts/checkSourcePart/逐候选身份 checkPair/所有 rival 差异三元组 planBaseContrast/汇总 checkReturnTieBreak）→ `document-return-tie-break.js`（+`document-return-base-contrast.ts`、`document-return-identity-clarification.ts` 两件有界覆盖纯件）；`document-exchanges.ts`（prepareDocumentDownload/registerDocumentSent/recordDocumentReceived/relinkDocumentReceivedBase 语义）+`document-exchange-routes.ts`（inspect/receipt 请求语义）+`document-return-email-source.ts`（附件字节核来源证明）综合 → `docs/exchanges.js`（函数名按施工单转录 prepareDownload/registerSent/registerReceived/relinkBranch）。适配（不搬项=原 Bun DB/HTTP routes/draft 编号线）：①ESM/TS 剥除；②读版本改 adapter 注入（matching 的 versions()/readVersionBytes/readLinkedBranch 由 exchanges.js 从现 doc_versions/documents/docx_exchanges 拼行；tie-break 的 inspect/readVersion/readVersionBytes/readHistory/paragraphs/compareParagraphs/generate/modelConcurrency 同 adapter）；③marker 的 UUID 正则按现 docs 文书 ID 形态（newId 前缀 id 与 `${documentId}:${revision}`）改 ≤256 字符无控制符等价校验（marker 仍只含非凭据版本 ID、可关闭）；④原 ooxml-redline-ref/lib/zip parseZip 以同判据本地有界 zip 读取等价替代（同常量/同拒收/同 128MiB/256MiB/1000 上限，因该原模块依赖 ooxml-redline-ref email 命名面不随搬）；⑤A0115 供 readComparisonParagraphs/compareParagraphs（本目录 version-compare.js，W02 已在档），无第二 UI。
  - A0111（条款历史）：`ooxml-redline-ref/lib/clause-history.ts`（resolveHistoryAnchor/correspondHistoryParagraphs/historyParagraph + literalGroups/joined 精确 split-merge）→ `docs/upstream/ooxml-redline-ref/clause-history.js`；`services/ingest/src/clause-history.ts` 的 readClauseHistory/readClauseHistorySource/records/historyRecords 拼装语义 → `docs/history.js`（createClauseHistoryService）。适配：历史读版接现 doc_versions 与 W02 回稿 branch（docx_exchanges received 行→独立 artifact，跨物理文书剥 nativeId 对应）；expectedRevision 替代源 currentHash；决定事件接现 docx_changes（boundDecision accepted/rejected 行，原 redlines proposal pin 不搬）；不造条款第二正文表/模型推理沿革；version-compare-contract.ts 为纯类型契约无运行时代码可取（形状由 version-compare.js 文件头承载）。
  - A0112（对方 markup）：`ooxml-redline-ref/lib/docx-markup.ts` 全模块 → `docs/upstream/ooxml-redline-ref/docx-markup.js`；`services/ingest/src/markup-decisions.ts`（applyMarkupDecisions/decideInOrder/liveUnit/joinedWith）→ `markup-decisions.js`；`ooxml-redline-ref/lib/docx-comment-replies.ts`（addCommentReplies/replyInitials/afterThreads）→ `docx-comment-replies.js`；`ooxml-redline-ref/lib/untrusted-text.ts` → `untrusted-text.js`；`ooxml-redline-ref/lib/docx-comments.ts` reader 半部（readDocxComments/acceptedParagraphs + reader helpers）→ `docx-comments-read.js`；`services/ingest/src/document-markup.ts` 处置流（list/decisions/replies/closedThread/decisionsBody 语义）→ `docs/markup.js`（createMarkupService）。适配：docxodus import 改本目录 ./docxodus.js（A115 同 pinned/core 无头运算仅供 Host）；原 docx-attribution ourAuthors()（firm-preferences 读面）不搬——counterpartyItems ours 默认 []（同名作者对方改动可见、不算我方批准），调用方可注入；客户端主正文仍 OnlyOffice 原生 cards/对象定位，rev2 ID 只在 markup-decide/replies 循环使用（DTO idNamespace 具名标注）；hold/邻接 merge/嵌套插删整操作不写版规则逐字保留。
  - A0113（修订登记）：`ooxml-redline-ref/lib/redlines.ts` conflictingRedlines/supersedeRedlines 冲突规则 + `ooxml-redline-ref/lib/table-row-proposal.ts` compatibility 语义 + `services/ingest/src/db.ts` PreparedChanges DTO（redline_ids+open_items）→ `docs/proposals.js` 追加 createProposalsService（register/conflicts/apply/list/status）+ conflictingRedlines 导出 + mountProposalsService（P02-W10 原 createProposalService/mountProposals 三导出未动——U0070 去重队列与本登记两套职责并存不互相取代，施工单备注同款语义）。适配：落现 docs DB 新表 docx_amendment_proposals/docx_amendment_batches（batchId/proposalId/documentId/baseRevision/kind/target/occurrence/before/after/reason/source_refs/status/创建/决定时间）；状态闭集 prepared→applied_native_pending→accepted_native + rejected/superseded 分列（取代≠否决；原 accepted 语义仅对应应用进原件）；apply 同 baseRevision 成套应用并 SAVEPOINT 嵌套绑定 docx.edit→save 事务（版本写入失败提案仍 prepared 无成功事件）；同段两处独立、整段新提案取代同段旧项、相同 find 不同 occurrence 不误杀（红lines 规则转录）；原 Bun DB/canonicalArtifactIdentity 路径身份/多阶段模型 prepare 管线不搬（DOCS-STRUCTURAL-PROPOSAL-01 §1）；现 docx_edit 直改原件实时侧栏行为零改动。
- **修改/新增文件**：
  - `docs/upstream/ooxml-redline-ref/`（new×10：untrusted-text.js、docx-comments-read.js、docx-markup.js、markup-decisions.js、docx-comment-replies.js、document-return-base-contrast.js、document-return-identity-clarification.js、document-return-matching.js、document-return-tie-break.js、clause-history.js；全部 node --check 通过；SOURCE.md 补逐文件 10 行）。
  - `docs/exchanges.js`（new，createExchangesService：docx_exchanges 表按施工单固定 DDL request_id UNIQUE；prepareDownload 登记精确发件 revision+副本路径 source='prepared'（普通下载/inspect 不记 sent）；registerSent request_id 幂等（exact retry 回原 receipt、冲突 409 request_conflict、副本哈希变 409 prepared_copy_changed）；registerReceived mode=inspect（七信号候选+suggest 薄口，均不写）/mode=receipt（docx.import 现路径导入独立 artifact+receipt 行）/mode=adopt（确认采用 docx.save CAS 成新版本）；relinkBranch 只改 link 与留痕 associationCorrections（原 receipt request_id 不动、两物理文书字节不动）；emailName 来源证明核失败具名拒 receipt_attachment_mismatch）。
  - `docs/history.js`（new，createClauseHistoryService：readClauseHistory/readClauseHistorySource/historyRecords；anchor 版定位按 resolveHistoryAnchor 原判据，选区不一致具名拒 history_anchor_mismatch；逐版 compareParagraphs+correspondHistoryParagraphs 拼轮次；记录=批注+修订+决定事件，无 reason 显示 not-recorded；回稿 branch 轮次剥 nativeId 且带 linkedReturn 元数据；32MiB/128MiB 有界比较）。
  - `docs/markup.js`（new，createMarkupService：list=readDocxMarkup+counterpartyItems 真实 kind/family/位置；decisions=decideInOrder 在 baseRevision 原件 bytes 预演（hold 不被连带、任一 refusal 整批不写版），通过后 docx.save 同库提交（决定事件 changeIds=rev2 id、anchor_removed 具名拒）；replies=addCommentReplies+closedThread 核验；不支持的单元 diagnostic 具名）。
  - `docs/proposals.js`（modify·追加：createProposalsService+conflictingRedlines+mountProposalsService 与两张新表；P02-W10 既有内容零改动）。
  - `docs/index.js`（modify：mountDocx 挂载区后按 P03-W02 挂载行追加四服务挂载与 15 条 apiRoute——exchanges-prepare/sent/received/relink/list、clause-history、clause-history/source、markup-list/decide/replies、proposals-register/conflicts/apply/list/status；adapter.readVersion 走 docx.open 现读面、suggest 置 null（现插件无已接线模型会话口，对照 translation.js translate 未注入 fail-closed 样板，七信号与人工确认不受阻塞）；import 从 exchanges/history/markup/proposals 引入；docx.js 零改动）。**施工单「共 13 条 apiRoute」与接口行枚举 15 个唯一路径不一致——按枚举执行**（/proposals/register 斜杠路径已被 P02-W10 mountProposals 注册，宿主 duplicate exact 路由硬失败 runtime/src/host/dsh/counter.ts:245，本包按接口行连字符样式挂 proposals-* 五条）。
  - `docs/client/docs-client.js`（modify·DocsPage 追加四侧栏子区+状态/动作/渲染函数，其他包组件零改动）：①发出/回稿区 renderExchangesPanel（准备发件副本下载真实字节、登记发件 request_id、上传回稿→七信号候选与 base、模型建议与人工确认分区（建议空=具名提示不阻塞）、确认采用才生成新版本、改关联只改 link、dirty 原稿不静默刷新（prepare/adopt 前具名拒）、历史往来就地展示）；②条款沿革区 renderClauseHistoryPanel（选中文本查历史、每条显示作者/日期/源版/ID、可跳源下载精确物理文件、未记录不编造）；③对方 markup 区 renderMarkupPanel（逐条 hold/接受/拒绝、真实 kind/family/位置、diagnostic 具名、两窗口同 revision 批决定仅一成功另一 409 保 dirty 原稿）；④提案区 renderRegistryPanel（register/conflicts/apply、superseded 与 rejected 分色、open_items 常显、应用失败提案仍 prepared）。构建 `node packaging/scripts/build-dsh-client.mjs plugins/dsh-engine/docs/client/docs-client.js @juscite/dsh-docs/client plugins/dsh-engine/docs/client/index.js` exit 0（客户端源入口只追加不删不改他包组件）。
  - `docs/package.json`（modify：files 数组追加 exchanges.js/history.js/markup.js；upstream/ooxml-redline-ref 目录已在 W02 白名单）。
  - 探针：`probes/absorb-P03.suite.mjs` 末尾 P03-W03 段（absorbRig({plugins:['docs']}) 隔离 dataDir，合成 DOCX 四版+回稿+含对方 4 处修订与 2 条批注 DOCX+相似独立合同；断言按第五节逐条；只追加不改他段）。

## docs 包 P03-W05 客户端批量处置、待决改动锁、跟踪模式串行化与审查锁/撤销（A0054/A0068/A0069/A0074/A0075/A0129；2026-12-11；来源=ms-word-addin（Apache-2.0）+ juscite-stale-rules-ref-261205-v0.3.24（无许可文件）两家综合优化成一套）

- **来源登记（主审集中令 2026-12-10：登记集中本档，改过的原文件一律不加文件头来源声明；资产目录 SOURCE.md 与 LICENSE/NOTICE 照旧随目录保留）**——本包从 2 家取复制原件，按业主 2026-12-08「综合优化成一套，不逐家堆砌、不留两份重复实现」办理；本包无新增 vendored 目录、无新增依赖、无新增资产目录：
  - `ms-word-addin`（Apache-2.0；20261206_克隆在档 `产品\juscite线\2-观察\ms-word-addin\20261206_克隆\ms-word-addin\`，Apache-2.0 许可文本随来源目录在档）：
    - `src/office/run.ts:30-39` `serializeTrackChanges` 七行 Promise 串行（trackChain.then(fn,fn)+成功失败均释放）→ `docs/client/docs-client.js` 模块级 `serializeTrackChanges(native, wanted, fn)`。适配：①链作用域由模块级单链改 WeakMap 按当前编辑器 native 实例分链（换文档/重开编辑器各自成链，A0129「作用域绑定当前 native 实例/文档」）；②临时强制模式由调用方 load→set→finally restore 改进包装器本体（wanted='suggesting'/'editing'，prior 读取发生在轮到执行之后、finally 还原真前值并回读核验、还原失败具名抛出不吞报；native 读/写 API 用钉住 OnlyOffice 7.4.1 sdkjs 实有成员 `asc_GetLocalTrackRevisions`/`asc_SetLocalTrackRevisions`，vendor sdk-all-min.js 实查在档，无编造）；③wanted=null 形态=只上链串行不做临时翻转（用户持久切换编辑方式走此形态，restore 不适用——restore 语义用于临时强制，持久翻转还原会吞掉用户选择，具名记账）；④OfficeError/looksProtected/documentLooksProtected 保护判定不搬（本包无 Office.js 面，OnlyOffice 桥错误面沿用现 createDocxEditor document:error 具名链）。
    - `src/features/review/ReviewActionBar.tsx:61-97` `runApplyAll`（顺序循环/实时 decision 复核/逐项 try-catch 失败继续/进度 {done,total}/结束 applied-failed-skipped 对账）与 `src/features/review/ReviewView.tsx:283-287` 共享 apply 锁（applyBusy）→ `docs-client.js` DocsPage `bulkDecideByScope(scope, action)` + `renderBulkScopePanel`。适配：①循环体逐项调现有 /docx/decide 端点单项提交（施工单写「逐项调现有 decide(row,action)」——现有 DocsPage decide(row,action) 消费编辑器侧 revision-N ID 空间，与 /docx/tracked-changes 枚举的 OOXML w:id 不同源，按 A0069「以同 baseRevision 冻结的 native carrier ID 逐项」走同端点逐项化，保持 409 具名拒绝语义；具名记账）；②共享锁沿现 DocsPage operation ref（act 包住全循环）+ 本包 bulkRunning 同步重入门（同刻双击只执行一次），不另建全局锁（A0068）；③不取原 CSS 乐观模拟与 acceptTrackedChanges(texts)（卡已判定会混同文不同 verdict）。
    - `src/features/review/ChangesView.tsx:309-337` `resolveAuthor`（按作者整批 accept/reject+计数）与 :629-633 按作者计数（`n = tcs.filter(c=>c.author===a).length`，格式项计入）→ 作者筛选下拉+计数徽标（DocsPage `authorFilter` 状态+`data-author-filter`/`data-review-count`）与按作者批量按钮（复用 P03-W04 bulk 状态作者值，不建第二份筛选状态）；card() 加 `data-author` 徽标属性。原 resolveTrackedChangesByAuthor（Word 全文按作者一次性处置）不搬——执行仍逐项 native carrier ID（A0069）。
    - `src/features/review/ReviewView.tsx:283-287` pre-run warning 语义 + A0068 预警 → 批量与提交审查前的目标重叠 confirm 预警（不隐式清空，把选择交给用户）。
  - `juscite-stale-rules-ref-261205-v0.3.24`（**无许可文件（NONE，未授予复制权）**，实查同 P01-W11/P03-W50；照搬须自有授权或另获授权，对外发布前由业主掌握）：
    - `source/out/main/index.js:29507` `acquireReviewLock`（busy 表+Symbol token、释放按 token 匹配才删）→ `docs/reviews.js` `acquireReviewLock`/`releaseReviewLock`。适配：内存 busy 表改同库 `docx_review_locks` 表原子 INSERT OR REPLACE 抢 token（施工单固定）；释放按 token 匹配才删逐字保留；CONTRACT_REVIEW_INPUTS_UPDATE :34794 的「锁 finally 释放」语义沿 /reviews/lock 路由的 try/finally。
    - `:34799` 「审核开始后或已有结果时不能更换材料」+ expectedRevision 乐观并发 → `submitReview`（/reviews/lock）：同基版只受理一条（409 具名）、基版过期 409 提示重读、生成中替换输入→旧 generating 审查转 stale（陈旧审查不再可落库/不可撤销）。原 activeGenerations（生成中任务表）不搬——本插件无服务端生成任务，generating/stale 状态由审查行承载（具名记账）。
    - `:29769` `undoReviewResult`（revision+reportHash 校验→prev 快照 forRevision 校验→原子写回+事务提交，失败回写原值；restored revision=expected+1、nextIssueSeq 保 max）→ `undoReviewResult`。适配：JSON 文件对（review.json/review.prev.json）改 docx_reviews 行 input_json 快照+SAVEPOINT 事务（docx.save 恢复原件与审查行状态更新同 SAVEPOINT，中途 SQL 失败整体回滚不分叉）；「恢复 DOCX 原件/section 意见到同版」=快照字节经现 docx.save CAS 写新版本（物理版本不可变、保历史）+ result_json.restoredRevision 记意见恢复版；已再编辑（expectedRevision≠当前）/旧快照（当前≠base_revision+1 或状态非 applied）具名 409 拒绝；nextIssueSeq 改同文档 MAX(issue_seq)+1（撤销不重置、只增不减）。
    - `:2392` `revisionIneligibleReason`（quoteVerified/sourceOffset/quote→needsSourceCheck→suggestion 三段具名前置）+ `:2400` `validateContractRevisionPlan`（version/items 格式校验、逐 issue comment-only、target 须在已核验引文内、kind 与操作一致、待定标记白名单、唯一完整改文）→ `docs/reviews.js` `revisionIneligibleReason`/`precheck`/`validateContractRevisionPlan`。适配：①「unique quote 由实际 DOCX 读面定位取得，sourceOffset 不得信模型自报」——定位走现 docx.read editableCoordinates（accepted 视图段文本）计数命中，五类具名原因（原文尚未取得唯一核验定位/重复短语未唯一定位（出现 N 处）/尚无具体修改建议/改文超出已核验意见范围/改文引入审核建议之外的待定内容+关联一项失败同组传播）；②原 Word XML 改写器不搬，可写项转现 P03-W04 docx_edit 引擎 edits（replace→find/replace、delete→空 replace、insert_after→insert_paragraph{anchor,position:'after'}）由 docx.edit 写原生修订；③原 8 条 edits 上限与「改文仍含备选方案」正则不搬（引擎侧既有定位/拒绝语义覆盖，具名记账）；④comment-only 项写审查行 result_json（意见卡可见），不写正文。
- **修改/新增文件**：
  - `docs/reviews.js`（new）：createReviewsService({db,docs,docx}) 八方法（acquireReviewLock/releaseReviewLock/nextIssueSeq/revisionIneligibleReason/precheck/submitReview/validateContractRevisionPlan/undoReviewResult）；建表 docx_review_locks(document_id PK,token,holder,acquired_at) 与 docx_reviews(id PK,document_id,base_revision,input_json,result_json,issue_seq,status,created_at,updated_at)（施工单固定 DDL）；SAVEPOINT reviews_write 事务样板沿 docx.js。node --check exit 0。
  - `docs/index.js`（modify，两处追加，P03-W03 路由块后落位=施工单「P03-W03 挂载行后」）：import createReviewsService from './reviews.js'；const reviews=createReviewsService({db,docs,docx:docxService}) + 三条 apiRoute（/reviews/lock=submitReview、/reviews/undo=undoReviewResult、/reviews/precheck=precheck；json+docsStatus 样板沿既有 catch）。既有函数零改动。node --check exit 0。
  - `docs/client/docs-client.js`（modify，八处追加/两处既有函数体一行为接线改写，其他包组件零改动；重名记账：P03-W04 已占 DocsPage 内 `bulkDecide(action)` 名（勾选集单次 POST），本包函数按共享文件规则「重名的导出改用本包前缀」命名 `bulkDecideByScope(scope,action)`，不覆盖不重复实现既有函数）：①模块级 `serializeTrackChanges`（见上）+ 导出；②模块级 `renderBulkScopePanel`（按粒度批量处置入口：字面/作者值复用 P03-W04 bulk 状态、进度/成功/失败/剩余对账行 data-bulk-progress、空字面/空作者按钮禁用）；③模块级 `renderReviewsPanel`（审查输入面板：定位短语/上下文/建议/改文四输入+precheck 具名原因行 data-precheck-reason+提交/撤销按钮+审查状态行 data-review-state）；④DocsPage 状态 bulkProgress/authorFilter/reviewInput+bulkRunning ref；⑤`bulkDecideByScope`（见上，含 A0068 重叠预警 confirm、人确认对话框列 ID 集、失败继续、结束重取枚举对账、alive 中断显示剩余、批量全程 act operation 锁）；⑥审查面板动作 precheckReview/submitReviewInputs/undoReview（提交前 A0068 重叠预警）；⑦card() 加 data-author 属性+修订审阅区作者筛选下拉与计数徽标（visibleReviewRows 只改可见集合）；⑧编辑方式切换 onChange 经 serializeTrackChanges(native, null, fn) 上链（持久翻转不做临时还原，具名记账）；⑨导出面追加 serializeTrackChanges/renderBulkScopePanel/renderReviewsPanel。构建 `node packaging/scripts/build-dsh-client.mjs plugins/dsh-engine/docs/client/docs-client.js @juscite/dsh-docs/client plugins/dsh-engine/docs/client/index.js` exit 0（同插件同批一次；react 系宿主 external；产物中文串按 esbuild charset=ascii 转义为 \uXXXX、注释保留原文）。
  - 探针：`probes/absorb-P03.suite.mjs` 末尾 P03-W05 段（absorbRig({plugins:['docs']}) 隔离 dataDir，合成材料零模型调用；只追加不改他段）：①三粒度批量（四处 100→200 Agent 生成+其他作者×2+另一作者×2 含无文字项：字面两处逐项 accept 位移不错位/按作者含无文字项对账/同作者名分别选择/基版过期 409 提示重读/失败项重试/整批拒绝不留半批/结束计数对账）；②precheck 五类具名原因（重复短语未唯一定位/缺建议/超范围/含新增待定/关联一项失败）只读不写；③/reviews/lock 同基版仅一条成功+基版过期+生成中替换转 stale（陈旧不可撤销）+generating 不能撤销+issue_seq 保序；④直调服务 validateContractRevisionPlan→docx_edit 引擎只写可写项（意见卡项正文未动）、已有修订/格式仍在导出 DOCX、全意见卡计划不升版、撤销恢复 DOCX 原件快照同版+restoredRevision、重复撤销/已再编辑/旧快照具名拒绝、快照损坏撤销 SAVEPOINT 回滚不分叉；⑤serializeTrackChanges 三场景经 esbuild 打包真实客户端源 Node 直驱（首项抛错第二项仍执行最终回原值/false 两动作回 false/restore 冻结具名可见）；⑥构建产物标记（ASCII 直配+中文按 \uXXXX 转义形态匹配）。`node probes/absorb-run.mjs P03 P03-W05` → PASS 1/1。


## docs 包 P03-W07 文档读取定位、书签条款、变更 watch、统一错误壳与选区工具五件（A0061/A0065/A0128/A0132/A0155；2026-12-11；来源=ms-word-addin（Apache-2.0）单家复制原件，按业主 2026-12-08 取材方式原件照搬后优化）

- **来源登记（主审集中令 2026-12-10：登记集中本档，改过的原文件一律不加文件头来源声明；资产目录 SOURCE.md 与 LICENSE/NOTICE 照旧随目录保留）**——本包来源只有一家（ms-word-addin），原件照搬后由施工逐处适配优化；无新增 vendored 目录、无新增依赖：
  - `ms-word-addin`（Apache-2.0；20261206_克隆在档 `产品\juscite线\2-观察\ms-word-addin\20261206_克隆\ms-word-addin\`，Apache-2.0 许可文本随来源目录在档；本包新资产目录 `packaging/assets-src/skills/docx_clause_fix/` 的 LICENSE.txt=该仓根 LICENSE 全文，SOURCE.md 登记该目录来源）：
    - `src/office/search.ts:23-266` `WORD_SEARCH_LIMIT`/`searchWindow`/`stripLeadingEnumerator`/VARIANTS 容差梯/`gatherExtraScopes`/`findRanges`（findBestRange 只给候选不搬评分）→ `docs/client/docs-client.js` locate- 区 `searchWindow`/`stripLeadingEnumerator`/`findRanges`/`gatherExtraScopes`。适配：①Word.Range.search 梯（matchCase/ignorePunct/ignoreSpace/matchWildcards）换 OnlyOffice `ApiDocument.Search(text, matchCase)`（vendor sdk-all.js:333913 `p.prototype.Search=p.prototype.mq` 实查，仅大小写参数）——ignorePunct/ignoreSpace 由 JS 容差变体替代：精确→忽略大小写→全角→半角标点规整→空白坍缩，非精确变体候选按同一规整复核一致才收（文字不同不因变体通过）；②ASCII wildcard 变体（toWildcardNeedle 把中文全变 ?）不搬——卡已判误锚，断言固化构建产物无 matchWildcards；③stripLeadingEnumerator 数字分支补可选尾点（原 docstring 声明剥 "Section 4." 而原正则数字分支无尾点实际剥不掉，按原声明意图修正确认行为）并加中文 第…条/款/项 形态；④extra scopes：OnlyOffice builder 无 header/footer 内 Search（vendor 实查 ApiHeaderFooter 无 Search 方法）——页眉/页脚按 `ApiDocument.GetSections().GetHeader/GetFooter('default',false)`→`GetElement(i).GetText()` 文本面收集（候选如实标注 range:null），脚注/尾注 `GetFootnotesFirstParagraphs`/`GetEndNotesFirstParagraphs` 返回 ApiRange 可逐范围 Search；⑤scope 语义按卡：指定 scope 直接搜该 scope（不因 body 恰有同文跳错页眉）、未知 scope 所有 story 列候选无随机首项、'body' 缺失后 extras 顺序补搜；⑥命中多处返回 `{status:'ambiguous',candidates}` 不选首项（原 findBestRange 长度评分只作候选导航，不据此落锚）。
    - `src/office/bookmarks.ts:17-52` `bookmarkClauses`/`goToBookmark` → locate- 区 `bookmarkClauses`/`goToBookmark`/`bookmarkNameFor`。适配：①`Word.run`/`range.insertBookmark`/`getBookmarkRangeOrNullObject` 换 `ApiRange.AddBookmark`（sdk-all.js:333849 `n.prototype.AddBookmark=n.prototype.P$a` 实查）/`ApiDocument.GetBookmarkRange`（333909 Xdf）/`GetAllBookmarksNames`（333921 xdf）+`ApiRange.Select`；②同文多处先按「整条原文+上下文」冻结唯一目标（上下文段内相邻直接连排），仍多处不选首项失败带候选数；③书签名 `juscite_`+稳定 proposal/issue ID 净化截断 ≤40（SDK `asc_CheckNewBookmarkName` 规则 `\pL(\pL|_|\pN){0,39}` 实查 sdk-all.js s6e；'-' 等非法字符转 '_'）；④失效判定前置 `GetAllBookmarksNames`（SDK Xdf 实现对缺名书签可能回当前选区——先查名再取范围防误跳）；⑤创建前 `documentProtectionState` 保护检测具名拒绝；⑥失配返回 {status:'gone',name}（UI 显示失效与来源 ID，绝不跳首个同文）；⑦bookmarks.ts:17-42 原件逐件保留为来源登记（本条）。
    - `src/office/watch.ts:39-120` `watchDocumentChanges`/`guardedRemoveAll`/`registerSelectionFallback` → locate- 区 `watchDocumentChanges`。适配：①Office 段落事件（onParagraphChanged 等）换 OnlyOffice 现有形态：`asc_onDocumentModifiedChanged`（正文，modified 才触发）+ 评论三事件 `asc_onAddComment`/`asc_onChangeCommentData`/`asc_onRemoveComment`（vendor sdk-all-min.js 实查，评论/正文分别订阅）；②注销换 `asc_unregisterCallback`（q$/yva (name,handler) 恒等匹配实查）；③注册失败逐个回滚已注册项后具名抛出（原 70-73 直接返回 fallback 可能留旧 handles，薄修）；④OnlyOffice 无 selection 变更回调——onSelection 不注册，options.selectionFallback 降级 noop（调用方自兜底，沿现 500ms poll 形态）；⑤500ms 轮询兜底归 createDocxEditor 既有 poll，不另设定时器；cleanup 幂等可重复调用；watch.ts:39-80 原件逐件保留为来源登记（本条）。
    - `src/office/run.ts:6-13/44-118` `OfficeError`/`looksProtected`/`isProtectionError`/`documentLooksProtected`/`runWord` → locate- 区 `officeError`/`officeUnknownError`/`documentProtectionState`。适配：①OfficeError 形状保留（name='OfficeError'+code+message），kinds 定为 protected/not_found/anchor_ambiguous/unsupported（+unknown=原生未知错误保具体内容不统一变保护），用户提示中文固定不依赖 English substring 匹配（原 looksProtected 英文文本匹配不搬）；②保护检测换现 native `asc_getDocumentProtection`（sdk-all-min.js E9f 实查）存在性判断，判定面沿 vendor documenteditor main/app.js 同款 `asc_getEditType()` 对照 `Asc.c_oAscEDocProtect`（{Comments:0,Forms:1,None:2,ReadOnly:3,TrackedChanges:4}，sdk-all.js Asc.USa 映射实查）非 None 即受保护——语言无关（原 Office properties.security 位 2|4|8 不跨引擎照抄，不搬）；③runWord 包装器本身不搬（本包无统一 runWord 面，W05/W08 native 桥调用统一抛 officeError 工厂产物）；④保护失败中止写副作用、给解锁指引不自动解密（提示文案固定）；run.ts:99-130 原件逐件保留为来源登记（本条）。
    - `src/office/document.ts:52-59` `readSelectionText` → locate- 区 `useSelectionSafe`。适配：`sel.getReviewedText(current)` 换 `asc_GetSelectedText()`（sdk-all-min.js Kle 实查）+ `asc_GetSelectionBounds()`（r4f 实查）作范围锚；返回 {documentId,revision,text,anchor}；读取失败返回 null 不沿用旧值（原 useSelection.ts 读取失败保留旧 text 的缺陷按卡修正）；原 readDocumentText/getReviewedText 修订解析不搬（OnlyOffice 面由现有 refreshChanges/poll 承担）。
    - `src/features/tools/SelectionTools.tsx:11-78` TOOLS 五件与无选区隐藏/引导态 → locate- 区 `SELECTION_TOOLS`（中文标签：改写/解释/通俗化/法律风险/合规检查）+`selectionTools` 渲染（无选区返回 null 隐藏；data-selection-tool 五按钮 role=tab）。SelectionTools.tsx:17-24 原件逐件保留为来源登记（本条）。
    - `src/features/tools/RewriteTool.tsx` mode/tone/instruction 结构化请求与 apply 门控 → `buildSelectionToolRequest('rewrite')`（mode/tone/额外要求结构化携带；应用声明走 docx_edit 独立修订）+ `createSelectionToolRunner.applyRewrite`（应用前 selectionConflict 比对分析快照——分析 A 后转选 B/升版/读取失败均具名冲突拒绝且不发送写入请求；冲突不向新选区写入；AI-review 勾选门不搬——应用通道是用户显式点击+Agent 面审批，同语义）。原 Word.run replaceSelectionTracked 不搬——写回走现 docx_edit（P03-W04）经 onAskAgent 指令携带 find/replace/expected_revision。
    - `src/features/tools/ExplainTool.tsx`/`PlainEnglishTool.tsx` 结果形状与「加为 Word comment」按钮 → `SELECTION_TOOL_CONTRACTS`（explain{text,comment}/plain{text}）+ `selectionResultBody` 渲染；explain「落批注」按钮只渲染不接线（disabled + data-selection-comment-pending，markup 回复接口由 P03-W08 建）；plainEnglish 端点差异不搬（走现 Pi onAskAgent 通道）。
    - `src/features/tools/RiskTool.tsx`/`ComplianceTool.tsx` 结果形状 → risk{level,findings[]}/compliance{status,items[]} 契约+渲染；MIN_CHARS 门槛（50/100）不搬（选区快照由客户端冻结，长度门归请求契约文档）；severity/likelihood 标建议非统计概率；**US 默认法规清单（REGULATIONS import）不搬**——卡已判：源美国法规保留为可选 profile 不默认映射中国法，compliance 请求固定声明中国法语境+依据缺失标 unknown；风险/合规只读无写入按钮。
    - `src/features/tools/useSelection.ts` → `useSelectionSafe`（见上）+ DocsPage 500ms 选区响应面（OnlyOffice 无 selection 事件，沿现 500ms 轮询形态读快照，读失败置 null 面板隐藏；只在 text/anchor/revision 变化时落新对象）。
  - 结果卡回传通道：分析经现 Pi 方法（DocsPage onAskAgent）发结构化请求（契约全文见 `packaging/assets-src/skills/docx_clause_fix/references/selection-tools.md`）；结构结果卡来自请求返回结构对象或 `selectionResult` prop（Agent 会话面回传，同 P03-W50 changePreview prop 通道形态——宿主接线归 Agent 会话面，本包不建第二模型/路由）。
- **修改/新增文件**：
  - `plugins/dsh-engine/docs/client/docs-client.js`（modify，locate- 函数区追加于 renderBlocksPanel 与 css 之间，DocsPage 四处接线，其他包组件零改动；全部新函数与既有函数无重名，grep 实查）：①模块级 locate- 区新成员 OFFICE_ERROR_HINTS/officeError/officeUnknownError/documentProtectionState/WORD_SEARCH_LIMIT/searchWindow/stripLeadingEnumerator/FULLWIDTH_TO_HALF/HALF_TO_FULL/normalizeHalf/normalizeFull/collapseSpace/gatherExtraScopes/extraScopeNeedles/EXTRA_SCOPE_KEYS/searchExtraScope/searchBodyVariants/findRanges/safeRangeText/bookmarkNameFor/bookmarkClauses/goToBookmark/watchDocumentChanges/useSelectionSafe/selectionConflict/SELECTION_TOOLS/SELECTION_TOOL_CONTRACTS/buildSelectionToolRequest/createSelectionToolRunner/selectionResultBody/selectionTools；②DocsPage 签名加 selectionResult prop；③DocsPage 状态 selectionTool/selectionLive + selectionRunner ref；④DocsPage 动作 runSelectionTool/cancelSelectionTool/applySelectionRewrite（薄接 createSelectionToolRunner）+ selectionResult prop effect + 500ms 选区响应面 effect；⑤侧栏 renderProposalsPanel 后插入 selectionTools 渲染点；⑥导出面追加 17 项。node --check exit 0。
  - `packaging/assets-src/skills/docx_clause_fix/SKILL.md`（new，本包只建骨架与选区工具引用节；六阶段方法节归 P03-W10 按前缀分节追加互不覆盖）。
  - `packaging/assets-src/skills/docx_clause_fix/references/selection-tools.md`（new，五工具输出契约+分析时选区约束+中国法语境说明）。
  - `packaging/assets-src/skills/docx_clause_fix/LICENSE.txt`（new，ms-word-addin 仓库根 LICENSE 全文，Apache-2.0）；`packaging/assets-src/skills/docx_clause_fix/SOURCE.md`（new，本资产目录来源登记）。改过的原文件（docs-client.js）一律不加文件头来源声明（主审集中令）。
  - 构建：`node packaging/scripts/build-dsh-client.mjs plugins/dsh-engine/docs/client/docs-client.js @juscite/dsh-docs/client plugins/dsh-engine/docs/client/index.js` exit 0（同插件同批一次；react 系宿主 external；产物中文串按 esbuild charset=ascii 转义为 \uXXXX、注释保留原文）。
  - 探针：`probes/absorb-P03.suite.mjs` 末尾 P03-W07 段（absorbRig({plugins:['docs']}) 隔离 dataDir + esbuild 打包真实客户端源以注入 fake nativeApi 的隔离类驱动，合成材料零模型调用；只追加不改他段）：①服务端 docx_edit 现链写独立修订+baseRevision 过期 409；②findRanges 定位/ambiguous 3 候选不选首项/全角半角容差双向/文字不同 not_found/编号剥离（13.1/14.3+Section 4.）/跨段首行窗/>255 单行硬窗/scope=header 直搜页眉（不因 body 同文跳错）/未知 scope 全 story 列候选/脚注补搜/空查询/unsupported；③bookmarkClauses 同文 3 处上下文冻结只落所选段（不选首同文）/书签名净化 ≤40/编辑后重开仍定位/删除书签 gone 失效不跳同文/无上下文多处不创建带候选数/保护文书 protected 拒绝/目标缺失未找到；④watch 正文+评论分别订阅 4 句柄/modified=false 不触发/评论三事件分别触发/cleanup 幂等/重挂载恰一次不重复订阅/卸载后不再触发/第 3 个注册失败前 2 回滚只剩 poll 兜底/selection 不注册；⑤officeError 四类 typed+中文提示/documentProtectionState（None 不判保护、只读/仅修订判保护、语言无关）/未知错误保具体内容不变保护；⑥useSelectionSafe 快照四字段+读取失败 null/冲突规则五路/五件请求契约（rewrite 绑快照+docx_edit 声明+risk 建议非概率+compliance 中国法语境 unknown）/runner 分析/取消迟到丢弃不追加写/冲突不发送写入/升版拒绝/回到 A 应用成功带 find/replace/expected_revision/面板无选区隐藏/五按钮/explain 落批注只渲染不接线/risk 无写入按钮；⑦searchWindow/stripLeadingEnumerator 纯函数边界；⑧构建产物标记（ASCII 直配+中文按 \uXXXX 转义形态匹配+无 matchWildcards）+docs 服务端入口 node --check。`node probes/absorb-run.mjs P03 P03-W07` → PASS 1/1。


## docs 包 P03-W08 批注操作族、高亮族、原生批注参考面、富插入与内容控件、placeholder tracked 填值（A0064/A0131/A0133/A0134/A0136/A0138；2026-12-11；来源=ms-word-addin（Apache-2.0）单家复制原件，按业主 2026-12-08 取材方式原件照搬后优化）

- **来源登记（主审集中令 2026-12-10：登记集中本档，改过的原文件一律不加文件头来源声明；资产目录 SOURCE.md 与 LICENSE/NOTICE 照旧随目录保留）**——本包来源只有一家（ms-word-addin），原件照搬后由施工逐处适配优化；本包无新增 vendored 目录、无新增依赖、无新增资产目录（全部转录进既有 docs/client/docs-client.js 与 docs/markup.js；改过的原文件不加文件头来源声明）：
  - `ms-word-addin`（Apache-2.0；20261206_克隆在档 `产品\juscite线\2-观察\ms-word-addin\20261206_克隆\ms-word-addin\`，Apache-2.0 许可文本随来源目录在档）：
    - `src/office/comments.ts:28-172` `insertRationaleComments`/`findComment`/`locateComment`/`resolveComment`/`countDocumentComments`/`deleteAllComments`/`replyToComment` → `docs/markup.js` createMarkupService 返回对象追加六方法 `addRationale`/`locate`/`resolveOne`/`replyOne`/`deleteAll`/`outcomeDto`（+模块级批注 XML 写面）。适配：①Word.run/Comment API 换 docx bytes XML 直写（@xmldom/xmldom+fflate，与 ooxml-redline-ref 家族同款依赖，无新增）：rationale=commentRangeStart/End+commentReference 包住目标 w:ins/w:del 单元+comments.xml 条目（rationale 不混正文），目标按 markup 清单行 (kind,author,text) 唯一定位（多处=failed_target 不选首项）；②原 inserted/skipped/notFound 三计数映射为 inserted/failed_target/failed_protected 三分类 outcomeDto {id,status,reason}（原 unsupported_region=页眉/页脚/脚注禁批注区域→failed_protected，不冒充 not_found）；③一项失败其余继续（原逐项 try/catch 语义），至少一条写入才经 docx.save CAS 出新版本，全部失败不写版；④resolve 写 commentsExtended w15:done（resolveOne：缺 w14:paraId 具名 422 不猜映射，文件级回读核验；docxodus 13 getComments 实查不外露 resolved、缺部件可读但悬空 override/relationship 会 PartDoesNotExist——replyOne 的已解决拒绝用文件真值 commentDoneFlag，不信引擎读面）；⑤deleteAll 仅 body 范围（原实现同此范围，不冒称全文件清理）：摘 word/document.xml 的批注标记+摘空引用 run+摘无引用 comments.xml 条目（仍被页眉/脚注引用的保留）+回读核验 clean；⑥原件不变=旧版本字节保留（docx.save 出新版本，历史版本可读）；⑦回复写线程沿 P03-W03 已复制 ooxml-redline-ref docx-comment-replies.js addCommentReplies（含回读核验），replyOne 只动指定 ID（根评论/已解决/失锚具名 failed_target 不抛）。comments.ts 原件逐件保留为来源登记（本条）。
    - `src/office/highlight.ts` 颜色常量+track 跟随编辑+清除永不抛 → `docs-client.js` annotate- 区 `highlightIssues`/`clearHighlights`（DEAL_BREAKER #F6C5C0/ISSUE #FFF2CC/COVERAGE #D6EAF8 原样）。适配：①pinned vendor sdkjs/word/sdk-all.js 实查无读色口（GetHighlight 0 命中）——原色只能来自调用方按原件版本给的 originals（{id→color}），未声明按 SetHighlight('none') 移除（pinned RAa 实现实读的合法移除值）；②coverage 按卡语义只做临时视觉 cue（ApiRange.Select+侧栏颜色返回），绝不落 SetHighlight——导出 DOCX 无格式新修订；③issue 落持久 SetHighlight；④己方记录按编辑器实例 WeakMap（同 P03-W05 trackChains 分域口径），清除只动记录的 range 对象（文本变更/删除不误清其他同文），失败项保留记录可重试，clean=false 由调用方约束外发面（cleanup 失败不得标外发清洁）；⑤定位复用 P03-W07 findRanges（唯一目标才画，同文多处具名跳过不乱画）。highlight.ts 原件逐件保留为来源登记（本条）。
    - `src/office/annotations.ts:33-91` 五色 CritiqueColor/optional 能力/只清己方 ID → `docs-client.js` `critiqueHint`（CRITIQUE_SCHEME_BY_LEVEL：deal-breaker→Red/high→Berry/medium→Blue/low→Lavender/info→Green，五级各占五色可区分）。适配：①WordApi 1.7 insertAnnotations 仅真实 Word 宿主可用（主审改口：只作参考面）——painted 恒 false、nativeSupported=false、卡文案明示不声称已画五色原生下划线；②可选 locate 经 findRanges（同文多处=ambiguous 不 Select 首项，重复同文不首项乱画）；③关闭提示零写入（本面无写 face）。annotations.ts 原件逐件保留为来源登记（本条）。
    - `src/office/richInsert.ts:58-235`+`lists.ts:13`+`font.ts`+`anchor.ts` clauseBlocks/buildDraftHtml/escapeHtml/仅 name 编号/字体采样/表格感知锚 → `docs-client.js` `richInsert`（+导出 escapeHtml/clauseBlocks/buildDraftHtml）。适配：①Word.run 换 pinned native 链：锚点经 findRanges 唯一定位（歧义/未找到/跨故事具名拒绝）→ApiRange.GetParagraph→表格感知（ApiParagraph.GetParentTable；anchorTable:'outer' 沿 GetParentTable 走最外层表→GetNext 取表后正文段，无可锚段具名 unsupported 拒绝不破坏表格几何）→serializeTrackChanges(api,'suggesting') 包住整批（P03-W05）→ApiParagraph.InsertParagraph(text,'after',true) 逐块（pinned sQb 实读：文本入参自建段并返回新段）→仅 name 段 SetNumbering(anchor.GetNumbering())（pinned tHf 实读=SetNumPr(numId,level) 同参转调；body 段不加入→编号原生顺延、拒绝即恢复）→name SetBold(true)（不用 Heading 样式，标题层级不乱）→字体采样（GetFontNames 唯一字体才 SetFontFamily 落印，混合字体不落印保原样；pinned build 无字号读口，字号随插入继承——具名记账）；②buildDraftHtml/escapeHtml 五字符转义照搬，产物 html 只作预览回传。richInsert.ts/lists.ts/font.ts/anchor.ts 原件逐件保留为来源登记（本条）。
    - `src/office/contentControls.ts:92-111` collectMatches/tag-owned-only/每类 50 → `docs-client.js` `tagControls`/`lockControls`（JUSCITE_CONTROL_TAG='juscite'，MAX_PER_TYPE=50 转录）。适配：①枚举换 pinned ApiDocument.GetAllContentControls；②原英文日期/美元/直引号模式换中文形态（2026年1月15日 型中文日期、￥/人民币…元、全角引号术语——原模式不适用中国法文书，登记改法）；③tag=SetTag('juscite')+SetAlias('juscite-<kind>-<n>')（签核来源可导航可查）；第三方 tag 不改只计数；SetTag 失败不计入 tagged/perType（失败 sync 不虚增创建数）；④lockControls 只锁「请求 id ∧ tag 归本产品」控件，SetLock 取值 pinned 实查（Q.MTb：'unlocked'|'contentLocked'|'sdtLocked'|'sdtContentLocked'）用 'sdtContentLocked'；锁在文档里→重开保锁，其余正文不受限。contentControls.ts 原件逐件保留为来源登记（本条）。
    - `src/office/fill.ts:17` applyFills+`run.ts` isProtectionError → `docs-client.js` `fillTokens`（FILL_TOKEN_LIMIT=255 转录）。适配：①逐 token 全 scope 精确替换（body ApiDocument.Search(matchCase)+页眉/页脚按 section.GetHeader/GetFooter('default',false)→GetElement(i) 段内 Search（ApiParagraph.Search pinned 实查）+脚注/尾注 GetFootnotesFirstParagraphs/GetEndNotesFirstParagraphs 逐范围 Search+回读逐字复核——不走 findRanges 容差梯（占位符是逐字唯一 token，容差会错填变体））；②替换=Range.Delete+AddText 成对 tracked del/ins（替换数与 native 修订数一致，可拒绝恢复），空值=只删（cleared 与 missing 区分）；③长 token>255 failed_toolong 不悄悄不报（原实现静默过滤，按卡修正）；④保护失败显示保护原因不记 not_found：doc 级 precheck（P03-W07 documentProtectionState）+写入期失败重读保护状态→failed_protected；⑤signal 中途取消后剩余项逐项 cancelled 披露（onProgress(done,total) 转录）；⑥结束经调用方传入的现 save（expectedRevision CAS）保存。fill.ts/run.ts 原件逐件保留为来源登记（本条）。
  - 主审改口接线（A0131×W07）：`docs-client.js` selectionTools explain 结果卡「落批注」按钮接到 markup replyOne——onComment 未接线（回复接口未就绪）保留 W07 的 data-selection-comment-pending+disabled+置灰提示（W07 探针断言兼容）；接线后 data-selection-comment 可点，调用点=DocsPage applySelectionComment（resolveCommentThreadForSelection 纯函数按 markup 清单引文解析选区处唯一根评论线程（resolved/detached 不作目标，歧义不选首项），replySelectionComment 走现 /markup-replies 面（markup.replies 与 replyOne 同一写线程闭包），返回统一 {id,status,reason}）。
- **修改/新增文件**：
  - `plugins/dsh-engine/docs/markup.js`（modify，两处追加，P03-W03 已有逻辑行零改动；重名记账：新六方法与 P03-W03 list/decisions/replies/revisionDto 无重名，grep 实查）：①import 追加 @xmldom/xmldom+fflate（同族件已用依赖）；②模块级 P03-W08 写面区：MARKUP_W/W14/W15 常量、RATIONALE_FORBIDDEN_SCOPES、parseXmlPart/serializeXmlPart/rezipParts（afterThreads 同款固定 mtime）、revisionElementText、locateRevisionElement、maxCommentId、ensureCommentsPart/ensureCommentsExtendedPart（relationship+override 补建）、commentParaId、insertRationaleComment、setCommentResolved、resolvedStateOf、commentDoneFlag、documentProtectionOf（settings.xml w:documentProtection）、deleteBodyCommentCopies（xmldom 0.8 LiveNodeList 无 Symbol.iterator 实查——NodeList 统一 Array.from 不展开）；③createMarkupService 内追加 baseRevisionOf（409 base_changed 守卫，decisions 同款语义）/actorOf/nowIso/outcomeDto/addRationale/locate/resolveOne/replyOne/deleteAll，返回对象追加六方法。node --check exit 0。
  - `plugins/dsh-engine/docs/client/docs-client.js`（modify，annotate-/insert- 函数区追加于 selectionTools 与 css 之间+selectionTools 签名加 onComment+落批注按钮两态+DocsPage 两处接线+导出面追加 18 项；其他包组件零改动；全部新函数与既有函数无重名，grep 实查）。node --check exit 0。
  - 构建：`node packaging/scripts/build-dsh-client.mjs plugins/dsh-engine/docs/client/docs-client.js @juscite/dsh-docs/client plugins/dsh-engine/docs/client/index.js` exit 0（同插件同批一次；react 系宿主 external；产物含 data-selection-comment/annotate- 区标记，中文串按 esbuild charset=ascii 转义为 \uXXXX）。
  - 探针：`probes/absorb-P03.suite.mjs` 末尾 P03-W08 段（absorbRig({plugins:['docs']}) 隔离 dataDir + createMarkupService 直驱（fake docs/docx 同步字节面，CAS 语义照 docx.js save，历史版本全保留）+ 真实 rig /markup-list、/docx/import 回读对账 + esbuild 打包真实客户端源以注入 fake nativeApi 的隔离类驱动，合成材料零模型调用；只追加不改他段）：①fixture（对方 body 两卡+脚注一卡+两条带 w14:paraId 批注）导入真实 docs 服务；②addRationale 三分类准确（1/1/1，outcomeDto 形状，脚注保护具名原因）/rationale 不混正文/已插入那条真实引擎回读在；③版本冲突：addRationale/replyOne/deleteAll 过期 baseRevision 具名 409 base_changed；④locate 稳定 ID 定位/404；resolveOne 只动批注 10（commentsExtended w15:done=1、批注 11 未连带）/404；replyOne 只挂线程 11（真实引擎回读 parent===11）/子评论拒绝/已解决线程拒绝（文件真值）/空回复拒绝；⑤deleteAll：计数与清单一致、正文 ZIP 无批注标记残留、comments.xml 无残留条目、r1 原件字节不变、旧版本可读、docx.save 新版本、真实引擎回读批注为零、scope≠body 具名 422；⑥高亮族：issue 只画唯一目标/同文多处具名跳过/清除恢复原黄/其他同文不误清/coverage 零格式修订（Select cue+侧栏颜色）/cleanup 失败 clean=false 不虚报/失败项保留可重试/重开按实例分域+重新标记成功；⑦critiqueHint 五色可区分/painted=false/不声称已画/重复同文 ambiguous 不 Select 首项；⑧richInsert：三段 tracked 待决修订/编号顺延（新14 占 3 原 15 变 4）/拒绝恢复原编号/仅 name 继承编号/name 加粗不用 Heading/唯一字体落印/混合字体不落印/嵌套表指定外层表插入几何不坏/默认嵌套具名拒绝/歧义锚拒绝不插；⑨fillTokens：全 scope 替换数=3 与修订数一致/空值清除与 missing 区分/长 token failed_toolong/经现 save CAS 回传版本/undo 恢复原文本/signal 取消逐项披露（applied+cancelled+cancelled，取消后只有已替换项落地）/doc 级保护具名 protected 只读/写入期保护翻转 failed_protected 不进 missing；⑩tagControls：中文日期/人民币/术语各 1/第三方不改计数/SetTag 失败不虚增/alias 可导航/每类 50 上限；lockControls：只锁本产品选中控件/notOwned 具名/重开 tag-alias-锁保持/其他正文可编辑；⑪落批注：未接线置灰+提示（W07 标记兼容）/接线可点/线程解析唯一命中/click→replyOne inserted {id,status,reason}→真实引擎回读回复挂线程 11/无线程与无批注稿 failed_target 不写；⑫clauseBlocks/escapeHtml/常量边界+构建产物标记（ASCII 直配+中文 \uXXXX 转义形态匹配）+markup.js node --check。`node probes/absorb-run.mjs P03 P03-W08` → PASS 1/1；probe-docx-editor-host.mjs 与 probe-docx-inline-revisions.mjs 照常通过（exit 0）。

## docs 包 P03-W09 审查状态存 DOCX（DMS 属性/审查快照/谈判状态/治理台账）与变更请求流（A0139 主项+A0062/A0140/A0025/A0269 并入；2026-12-11；来源=ms-word-addin（Apache-2.0）复制原件单家 + acl-matrix-ref（AGPL-3.0）四函数语义引用，按业主 2026-12-08 取材方式原件照搬后适配）

- **来源登记（主审集中令 2026-12-10：登记集中本档，改过的原文件一律不加文件头来源声明；本包无新增 vendored 目录、无新增资产目录、无新增依赖——全部转录进 docs/docx-metadata.js、docs/change-requests.js、docs/review-worker.py、docs/index.js、docs/client/docs-client.js、cases/contracts.js，故无随目录 LICENSE.txt/SOURCE.md 新增义务；许可条款照记，对外发布前由业主掌握：AGPL-3.0 强著佐权——对外分发或联网提供服务须以同一许可公开相应源码或另获作者授权）**：
  - `ms-word-addin`（Apache-2.0；20261206_克隆在档 `产品\juscite线\2-观察\ms-word-addin\20261206_克隆\ms-word-addin\`，Apache-2.0 许可文本随来源目录在档）：
    - `src/lib/reviewState.ts` 全文件（snapshotToXml/snapshotFromXml/REVIEW_NS/toBase64/fromBase64）→ `docs/docx-metadata.js` 纯函数照搬。适配：①REVIEW_NS 改 Juscite 命名空间（https://juscite.app/review/1），旧 vaquill 命名空间仅读取兼容；②ReviewSnapshot 增 sourceRevision 稳定主状态引用（A0139 exact_changes），decisions key=稳定 changeId/proposalId 替 clauseName|language 前缀；③容 ns 前缀与 optional 旧字段（docHash）兼容读取照原件。
    - `src/office/properties.ts` 全文件（KEYS/VaquillReviewStamp/cap/stampVaquillReview upsert 语义）→ `docs/docx-metadata.js` STAMP_KEYS/LEGACY_STAMP_KEYS/cap255/stampReview/readReviewStamp。适配：①键名 Juscite 前缀（JusciteReviewStatus/By/At/ContractType），旧 VaquillReview* 键读取兼容（source='legacy'）；②cap255 按 code point 截断不劈代理对（原 slice(0,255) 是 UTF-16 码元截断，中文长作者会被劈半——A0062 差异条）；③Word.run/customProperties API 换 python-docx OPC part API（docs/review-worker.py 'stamp' 命令，受管 Office Python 链），upsert 不删第三方 DMS 键。properties.ts:34-58 原件逐件保留为来源登记（本条）。
    - `src/office/negotiationState.ts` 全文件（ClauseStatus 四态/VALID 过滤/toXml/fromXml/NEGOTIATION_NS）→ `docs/docx-metadata.js` CLAUSE_STATUSES/negotiationToXml/negotiationFromXml + projectClauses（cases 主档 proposed/agreed/rejected/parked → 传输词表 open/agreed/rejected 直映；parked 不投影、conceded 永不写出——外发不泄内部底线/搁置立场）。Word.customXmlParts 换 python-docx OPC part（'negotiation' 命令）。negotiationState.ts:15-69 原件逐件保留为来源登记（本条）。
    - `src/lib/governance.ts` 全文件（ledger DTO/GovernanceEvent/stableStringify/sha256Hex/computeIntegrity/checkIntegrity 三态/applySignoff/ledgerToXml/ledgerFromXml/GOVERNANCE_NS）+ `src/office/governance.ts`（readLedger/writeLedger）→ `docs/docx-metadata.js` stableStringify/computeIntegrity/checkIntegrity/ledgerAppend/ledgerToXml/ledgerFromXml/GOVERNANCE_STATUSES + python 'ledger' 命令（append=读-改-写一次往返+落位前回读核验；check=not_present/unknown/verified/modified）。适配：①crypto.subtle 走 Node WebCrypto（全局），语义照搬；②"hash 可重算/整 part 可剥不能防伪授权，verified 只表示 payload 匹配" 原注释如实转录进路由 caveat 与 UI；③外部重算 hash 写 signed_off 不变本地批准（路由不反写主档）。governance.ts:1-60 原件逐件保留为来源登记（本条）。
    - `src/office/reviewState.ts`（readReviewSnapshot/writeReviewSnapshot 的 getByNamespace 读写语义）→ docx-metadata.js snapshotWrite/snapshotRead + worker 'snapshot' 命令（按 root 命名空间族整 part upsert）。reviewState.ts:10-23 原件逐件保留为来源登记（本条）。
  - `acl-matrix-ref`（AGPL-3.0；20261206_克隆在档 `产品\juscite线\1-关注\acl-matrix-ref\20261206_克隆\acl-matrix-ref\`；本包对该仓为"只引用文件"级语义复用，四函数结构/pending 条件更新/一次决策语义照搬，Drizzle 写面改 docs 同库 node:sqlite，未逐字复制其仓储层）：
    - `backend/src/lib/changeRequests.ts`（createDocumentChangeRequest/approveChangeRequest/rejectChangeRequest/listPendingChangeRequests）→ `docs/change-requests.js` createChangeRequestService 四函数。适配：①ChangeRequestError 400 已处理 → 具名 409 change_request_decided（重复/并发第二决定冲突）；②approve/reject 仅命中本请求+本文件（id+document_id 双条件 WHERE status='pending' 原子更新）；③创建时校验 baseRevision 属于 document（当前版本或 doc_versions 快照行）；④意见分类闭集 实质/格式/文字（LW26）；⑤拒绝不写正文（服务零 docx 调用）；⑥批准返回 nextStep 提示由律师发起原生修订写入（docx_edit），新版本事件 reason 绑定请求 id。documents.routes.ts:61-63 原件逐件保留为来源登记（本条）。
    - `backend/src/modules/documents/documents.changes.service.ts`（createRequest/listRequests/reviewRequest 服务封装）→ docs/index.js 四条路由（create/approve/reject/pending）。
- **修改/新增文件**：
  - `plugins/dsh-engine/docs/docx-metadata.js`（new）：纯函数（snapshotToXml/FromXml、negotiationToXml/FromXml、ledgerToXml/FromXml、stableStringify、computeIntegrity、checkIntegrity、ledgerAppend、projectClauses、cap255、claimsSignedOff、四命名空间与 STAMP_KEYS）+ createDocxMetadata({reviewWorkerPath}) 受管 Python worker 往返封装（JUSCITE_OFFICE_PYTHON → 随包 office-runtime → py/python3 同款优先级；临时目录 request/response 文件协议沿 executeDocsReview 样板；源 DOCX 不写回）。全部函数输入输出 bytes，不做 HTTP。node --check exit 0。
  - `plugins/dsh-engine/docs/review-worker.py`（modify，两处追加：P03-W09 元数据实现块 + main 分派四 elif + __main__ --selfcheck 拦截；既有 write/read/verify/compare/docling 路径零改动）：'stamp'（docProps/custom.xml 四属性 upsert/minidom 保留既有前缀/props-write 单属性/read 回 stamp 形含 legacy）、'snapshot'/'negotiation'（customXml part 按 root 命名空间族整 part upsert/读原文）、'ledger'（read/check 三态/append 读改写+SHA-256 稳定序列化+落位前回读核验/write 逐字 upsert）。python-docx OPC API：OpcPackage.open/save、Part+PackURI+RT.CUSTOM_XML/CUSTOM_PROPERTIES、rels._next_rId；产物同目录临时文件+试开+原子替换，源 DOCX 不写回；写面禁止 output==source。--selfcheck：python-docx 可导入+四命令在册，缺件具名 503。py_compile exit 0；受管 Python --selfcheck exit 0。
  - `plugins/dsh-engine/docs/change-requests.js`（new）：docx_change_requests 建表（施工单列式）+ create/approve/reject/listPending/get（get 为批准后修订绑定核对而设的非 Prism 件）；SAVEPOINT 事务；docsStatus/code 错误协议沿 reviews.js 样板。node --check exit 0。
  - `plugins/dsh-engine/cases/contracts.js`（modify，三处追加，P02-W14/P08-W06 既有函数零改动）：CLAUSE_MASTER_STATUSES/CLAUSE_SOURCES 闭集常量、case_contract_clauses+case_contract_rounds 建表、clauseContract/clauseNow/recordRound/clauseStatus/history 四函数（recordRound 单一写路径；model 来源拒绝 confirmedBy；counterparty 的 agreed/rejected 必须给 basis 可回原回稿/EML；UNIQUE(contract_id,clause_key) 稳定键防名称前缀碰撞）、mountContracts 追加 /deals/clauses/{status,round,history} 三路由。node --check exit 0。
  - `plugins/dsh-engine/docs/index.js`（modify，两处追加：import 两新文件 + P03-W05 挂载行后 meta/changeRequests 服务与 9 条 apiRoute）：/docx-metadata/{stamp,snapshot,negotiation,ledger,verify} + /change-requests/{create,approve,reject,pending}；stamp 路由「已签核」门槛=无 generating 审查行且文件内台账 signed_off+verified 才放行；snapshot 路由 stale 按快照 sourceRevision vs 当前版本；negotiation 读面 candidateOnly 不反写主档；ledger 路由 caveat 如实声明防篡改不防剥离。node --check exit 0。
  - `plugins/dsh-engine/docs/client/docs-client.js`（modify，四处追加，其他包组件零改动）：①模块级 apiCases（cases 域同源请求）/snapshotDecisionRows/renderReviewSnapshotPanel/renderChangeRequestPanel/negotiationClauseRow/renderNegotiationPanel 六函数（locate- 区追加于 css 之前，与既有函数无重名 grep 实查）；②DocsPage 状态 snap/crForm/crPending/negForm/negRows/negContracts/negCandidate；③动作 readReviewSnapshotState/writeReviewSnapshot（保存前写入+决定集拉取+经现 save 出版本）/refreshChangeRequests/createChangeRequest/decideChangeRequest/refreshNegRows/loadNegContracts/recordNegRound/projectNegotiation/readNegCandidate + open 流程读快照/拉 pending 钩子；④侧栏 renderReviewsPanel 后三面板挂载；⑤css 追加快照行/四态 chip（proposed/agreed/rejected/parked 四色）/模型建议虚线·律师确认实线分色；⑥导出面追加 6 项。node --check exit 0。
  - `plugins/dsh-engine/docs/package.json`（modify）：files 数组追加 "docx-metadata.js"、"change-requests.js"。
  - 构建：`node packaging/scripts/build-dsh-client.mjs plugins/dsh-engine/docs/client/docs-client.js @juscite/dsh-docs/client plugins/dsh-engine/docs/client/index.js` exit 0（同插件同批一次；产物含 data-review-snapshot/data-change-requests/data-negotiation/data-snapshot-stale/data-neg-suggested/data-cr-approve-note 标记，中文串按 esbuild charset=ascii 转义为 \uXXXX）。
  - 探针：`probes/absorb-P03.suite.mjs` 末尾 P03-W09 段（absorbRig({plugins:['cases','docs']}) 隔离 dataDir + createDocxMetadata 直驱（真受管 Python worker）+ 真实 rig 路由对账 + esbuild 打包真实客户端源以元素树直驱三面板，合成材料零模型调用；只追加不改他段）：①stamp 四键/第三方 DMS 键保留/正文表格不变/255 码点不劈代理对/读回一致；②pending review（真实 generating 审查行）导出「已签核」409/无台账 409/signed_off+verified 放行且 stamp 与状态一致；③快照四处独立决定恢复/ns 前缀容差/坏 payload 不触发审查已完成/升版 stale/邮件回稿保快照；④谈判主档两条款独立/闭集与依据具名拒绝/模型建议 suggested=true/轮次链可回回稿依据/投影 parked 不投影 conceded 不写出/回稿旧 XML 候选不覆盖本地新轮次/旧 Vaquill 命名空间与 valid-state 过滤兼容读取；⑤台账 verified+两事件+sourceRevision 可追/JS 验 python hash/重序 key 仍 verified/python 验 JS hash/手改 modified/缺 signature unknown/剥 part not_present（含关系摘除）/外部重算写 signed_off 不变本地批准/caveat 如实说明；⑥

## cases 包 P04-W01 合同审查主链增强：创建策略与幂等、段落锚定、长文分节、恢复与新鲜度（A0002 主项 + A0076/A0142/A0143 并入、A1244/K0025 现有实现随包验收；2026-12-11；来源=stale-rules-ref（无许可文件）+ doc-practice-ref（无许可文件）+ ms-word-addin（Apache-2.0）三家各取一部分综合优化成一套；主审集中令 2026-12-10：登记集中本档，改过的原文件一律不加文件头来源声明）

- **来源登记（来源仓库、版本、原路径、目标路径、改了什么；本包全部转录进 cases/contract-reviews.js 与两客户端源，无新增 vendored 目录、无新增资产目录、无新增依赖，故无随目录 LICENSE.txt/SOURCE.md 新增义务；许可条款照记，对外发布前由业主掌握：NONE=来源仓库没有许可文件＝未授予复制权，照搬须自有授权或另获授权）**：
  - `juscite-stale-rules-ref-261205-v0.3.24`（无许可文件（未授予复制权）；只引用文件级语义转录，未逐字复制其 bundle 代码；20261206 在档 `产品\juscite线\1-关注\stale-rules-ref\juscite-stale-rules-ref-261205-v0.3.24\`）：
    - `source/out/main/index.js:34568` `normalizeContractStrategy(value2)` → `cases/contract-reviews.js` `normalizeContractStrategy(value)`（copy_adapt）。适配：①reviewScale 允许集按本包改 strict/balanced/fast（原为 strict/balanced/quick），非法不抛错、回 balanced 并把原值保留在返回值 reviewScaleRaw 供 staleReasons 列入；②ourPartyLabel 不限 枚举（原限 甲方/乙方/丙方/unknown），改 ≤80 字符自由文本（对齐原 ourBusinessRole 的长度/trim 语义）；③不搬 ourBusinessRole/counterpartyRole/clauseStrategy 字段（本包施工单未取）。
    - `source/out/main/index.js:29671` `commitReviewInputs(id,selections,operation,expectedRevision,primaryIndex)` → `cases/contract-reviews.js` `commitReviewInputs(existing,inputs,primaryIndex)` 纯函数（copy_adapt）。适配：①存储从本仓文件 manifest（inputs.json+reviewRoot）改为 docs 的 documentId/revision 冻结引用数组（本仓唯一正文库），不保留第二套正文存储；②Electron IPC/prepareFile 换成现有 businessRequest 语义之外纯校验（HTTP 由 /reviews/create 路由承担）；③「恰好一个 role=target 主文件、primaryIndex 指向该元素、同一文件不可重复加入（参照不可与主文件同一份）、1–10 份、revision≥1」为原 assertUnique/首次选择校验的转录；④「替换/移除主文件保序」转录为 existing 保留条目保序在前、新增按 inputs 顺序追加在后（对应原 add/replace 不打乱既有顺序，replace 新文件落数组尾同原件）；⑤同草稿会话并发创建共享任务（原 DocumentGenerationRegistry 类去重）转录为 /reviews/create 的 draftSessions Map 进程内去重（注释注明不冒称持久幂等）。
  - `upstream-doc-ref`（无许可文件（未授予复制权）；20261206 在档 `产品\juscite线\1-关注\doc-practice-ref\upstream-doc-ref\`）：
    - `source/out-tests/main/services/contractReview/reviewPipeline.js:38-49` `sortFindings(findings)` → `cases/contract-reviews.js` `sortFindings(findings)`（copy_adapt）。适配：①排序键从 paragraphId（空行临时 P 号）改 start_pos 字符偏移（本仓用原文精确定位，无临时段落号）；②等级权重 riskOrder{high:0,medium:1,low:2} 升序改 SEVERITY_RANK{high:3,medium:2,low:1,unknown:0} 降序（高严重度排前，unknown 排后）；③第三键 headline localeCompare 改 quote 长度（更精确的引文排前，稳定且无 locale 依赖）；④仍返回副本不改输入。detail() 的 issues 返回前套用。不搬 LangChain/sessionManager/骨架 prompt（施工单未取）。
    - A0076 needs_reanchor 语义（该卡 exact_changes「源 fallback 整段和无 pid 原样放行改为 needs_reanchor，意见仍展示但禁止错位自动应用」）→ `cases/contract-reviews.js` issueContract 段落锚定校验 + select/export 跳过 + 客户端「待重新定位」徽标不给勾选框。
  - `ms-word-addin`（Apache-2.0；20261206_克隆在档 `产品\juscite线\2-观察\ms-word-addin\20261206_克隆\ms-word-addin\`，Apache-2.0 许可文本随来源目录在档）：
    - `src/lib/sections.ts:14-39` `splitIntoSections(text,maxChars)` → `cases/contract-reviews.js` `splitIntoSections(text,maxChars)`（copy_adapt，修两点）。修的缺陷：①技术储备原型按空行 `/\n{2,}/` 切并在重组时把块改写成 `p+'\n\n'`，单换行分隔文本会被改写漂移——改为只在 `\n` 段落边界落刀、每节逐字保真、各节拼接与原文完全一致（偏移可由累计长度回算）；②技术储备原型硬切片丢弃分隔符，改硬切各片按序拼接后仍逐字还原（单段含其换行超限时才硬切）。8 节上限不在函数内硬拒（原 MAX_SECTIONS 报错改为服务端 steps 全量建+现 worker 逐段跳过 completed 的人控续跑，超过 8 段不再拒绝）。
    - `src/lib/sections.ts:85-128` `mergeReviews(parts)` → `cases/contract-reviews.js` `mergeReviews(parts)`（copy_adapt，修「只取 first」缺陷）。适配：①域从 ContractReviewResponse（redlines/gate/priorities）改本仓 issues 按稳定 id（step.id:issue:N）去重——重复项不取 first，缺字段从后续各节补齐、severity 取各节最大（RISK_RANK 取 worst 语义转录到 SEVERITY_RANK）；②coverage/errors 逐节保留（技术储备原型 missingClauses 清空不再对应本仓域，故改 coverage/errors 两通道）；③summary 拼接语不再对应本仓 detail 文案，未转录。
    - `src/features/review/useReviewFreshness.ts`（800ms 防抖比对文档指纹）→ 仅语义参照：本包按 A0143 take 不新增 Hash，freshness 用创建时冻结的 documentId/revision 比对（读不到记 unknown），界面沿用现有 750ms 轮询节奏不另加防抖（施工单明示）。
    - `src/features/review/ReviewView.tsx:174-254`（resume 语义：存档快照载入+docHash 变化提示）→ 语义参照：恢复一律走现有 GET /reviews/item 按 id 重建视图，不引入第二恢复格式。
- **修改/新增文件**：
  - `plugins/dsh-engine/cases/contract-reviews.js`（modify，独占文件）：①建表 DDL 给 nonlit_reviews 追加 strategy_json/inputs_json 两列、nonlit_review_steps 追加 paragraph_span 列，并用 cases/index.js evidence.sha256 同款 PRAGMA table_info 写法为已存在库补列；②模块级新增并导出纯函数 normalizeContractStrategy/commitReviewInputs/splitIntoSections/mergeReviews/sortFindings 与内部 paragraphNumberAt/paragraphSpanOf/paragraphRange/staleReasons；③/reviews/create 接受可选 contractStrategy/targets/primaryIndex/draftSessionId：draftSessions Map 同键直接返回已建 review detail（进程内去重，注释注明不冒称持久幂等），strategy_json 存 normalize 结果+创建时冻结 stance0，inputs_json 存 commitReviewInputs 冻结快照，无 targets 维持现行为（inputs_json 存 []）；分段循环插入 paragraph_span（第 N–M 自然段，按 \n 计数），500000 字上限不变、超 8 段不再拒绝 steps 全量建；④issueContract 在现有校验后追加段落校验：step 带 paragraph_span 且 item.start 落在该段当前字符区间之外时记 {…item,reanchor:'needs_reanchor'} 存 result_json，detail 原样返回；⑤/reviews/select 拒绝含待重新定位项并具名提示先重新定位，/reviews/export 跳过并回执 reanchor_skipped；⑥detail 改 async 追加 stale:staleReasons（headers 经 route handler 传入，无 headers 只返回本地可判项）并对 issues 套用 sortFindings；内部 issueContract/promptFor 改用同步 issuesOf 取既有意见（known/prior 语义不变）；worker/execute/导出链零改动。node --check exit 0；五纯函数直接 import 冒烟 PURE-FUNCTIONS-OK。
  - `plugins/dsh-engine/cases/client/cases-client-source.js`（modify，ContractReviewApplication 函数）：①新建表单 freshForm 增加审查尺度下拉（严格/均衡/快速，默认均衡）、我方代表方文本框（绑定 contractStrategy.ourPartyLabel）、可展开「目标与参照文件」区（每行 role 下拉+documentId 文本框+revision 数字框+主文件单选 radio，添加/移除行）；②create 提交 contractStrategy/targets/primaryIndex/draftSessionId 新字段，创建成功把 review.id 存 sessionStorage 'jc.lastReviewId'；③detail 顶部 stale 横幅（from/to 与 unknown 两类文案，只提示不阻断）；④issues 渲染对 reanchor==='needs_reanchor' 显「待重新定位」徽标且不给勾选框；⑤既有创建/开始/取消/选择/导出按钮与 750ms 轮询零改动。
  - `plugins/dsh-engine/docs/client/docs-client.js`（modify，两处追加，其他包组件零改动；P03-W01 已建的编辑器主链未动）：①DocsPage 状态 contractReviewStale + readContractReviewStale（sessionStorage 'jc.lastReviewId' → apiCases('nonlit/reviews/item') 的 review.inputs_json 找当前 documentId 的冻结 revision，与 documentRef.current.revision 比对）+ current.id/revision 变化时刷新的 useEffect；②renderReviewsPanel 签名加 contractStale，面板顶部只读提示条「该审查基于旧版本 revision X（当前 rY）…（只读提示，不影响继续编辑或提交审查。）」，不弹窗、不阻止编辑、不自动重开审查。
  - `node_modules/@deepseek-ai/dsh-tools`（junction → runtime/dsh-shims/@deepseek-ai/dsh-tools；node_modules 在 .gitignore 内，仅让探针进程能直 import 真插件模块测纯函数，不改任何源码、不改宿主装载行为——cases 自带 node_modules，宿主 staging 走 staged 副本+junction，与此无关）。
  - 构建（同一插件同批次各一次）：`node packaging/scripts/build-dsh-client.mjs plugins/dsh-engine/cases/client/cases-client-source.js @juscite/dsh-cases/client plugins/dsh-engine/cases/client/cases-client.js` exit 0；`node packaging/scripts/build-dsh-client.mjs plugins/dsh-engine/docs/client/docs-client.js @juscite/dsh-docs/client plugins/dsh-engine/docs/client/index.js` exit 0（react 系宿主 external，单 factory）。
  - 探针：`probes/absorb-P04.suite.mjs` 末尾追加 P04-W01 段（只追加不改 P04-W51 段；absorbRig({plugins:['cases','docs']}) 隔离资料根 + extra 钩子 fake turn transport（零模型 API），四组断言：并发创建、分段重试、reanchor、stale + 纯函数直 import 断言），跑法 `node probes/absorb-run.mjs P04 P04-W01`。

## cases 包 P04-W02 mike 代表方专项审查 profile 族：十份 SKILL.md 复制接线、profile 注入、critical 白名单、issues 清单投影、docx_worker --landscape（A0004 主项 + A0005/A0006/A0007/A0008/A0009/A0010/A0011/A0015/A0016 并入；2026-12-11；来源=mike-workflows（MIT）十份原件逐字节复制，主体照搬后只做接线优化；主审集中令 2026-12-10：登记集中本档，改过的原文件一律不加文件头来源声明）

- **来源登记（来源仓库、版本、原路径、目标路径、改了什么）**：
  - `mike-workflows`（MIT，仓库根 LICENSE 全文已随目录复制为各目录 LICENSE.txt；克隆在档 `产品\juscite线\1-关注\mike\20261206_克隆\mike-workflows`，HEAD `20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1`，与 P06-W56 批量导入登记的同一克隆）：
    - `assistant-workflows/{nda-review,bpo-agreement-review,commercial-lease-review,credit-agreement-review,employment-agreement-review,guarantee-agreement-review,shareholder-agreement-review,issues-list-draft}/SKILL.md` → `packaging/assets-src/skills/<同名>/SKILL.md`：整文件逐字节复制（cmp 校验一致；这八份的目录已由 P06-W56 批量导入建好且内容一致，本包核对后未重复写入；各目录已有 SOURCE.md/LICENSE.txt 照旧保留）。
    - `assistant-workflows/finnish-law-pack/contract-risk-review/SKILL.md` → `packaging/assets-src/skills/contract-risk-review/SKILL.md`（本包新建扁平目录）：整文件逐字节复制，芬兰法域原样不改写为中国法；补 LICENSE.txt（仓库根 LICENSE 全文）与 SOURCE.md（本包登记件）。pack 内已有同内容副本（P06-W56 导入 `finnish-law-pack/contract-risk-review/`），本扁平目录为运行时 `<root>/<key>/SKILL.md` 查找所需位置。
    - `assistant-workflows/eu-gdpr-pack/contract-clause-checklist/SKILL.md` → `packaging/assets-src/skills/contract-clause-checklist/SKILL.md`（本包新建扁平目录）：整文件逐字节复制，CUAD 41 类归属与 CC BY 4.0 许可行原样保留；补 LICENSE.txt 与 SOURCE.md。pack 内已有同内容副本（P06-W56 导入），说明同上。十份 frontmatter name 与目录 key 逐一核对一致。
  - `workspace-review-ref`（AGPL-3.0）/`research-tools-ref`（MIT）：本包无新的复制动作。施工单许可证表所列 `chatTools.ts`/`tabular.ts`/`material-review.md` 的既有转写分别在 P02-W06（docx_worker.py 编号纪律）等前期包登记，本包对 docx_worker.py 只加 landscape 参数，未触碰那些段落。
- **修改/新增文件**：
  - `plugins/dsh-engine/cases/contract-reviews.js`（modify，独占文件；P04-W01 既有函数零改动）：①nonlit_reviews 建表 DDL 追加 profile_json 列 + PRAGMA table_info 补列循环追加同款条目（旧库原位迁移）；②模块级新增 REVIEW_PROFILES 十项白名单与 profileText(key)：照 docs/tools.js:939 candidateSkillRoots 根顺序窄移植（JUSCITE_SKILL_ROOTS 按 delimiter 拆分 > JUSCITE_USER_SKILL_ROOT|~/.juscite/skills > dirname(process.execPath)/resources/skills > 向上 8 层找 packaging/out/app-dir/resources/skills），逐根找 <root>/<key>/SKILL.md，找到 readFileSync 全文返回并缓存，全根未命中返回 ''（未命中不缓存，根就绪后同 key 可命中）；③/reviews/create 接受可选 profile {key,representedParty}：key 不在白名单 400、representedParty 非空校验，存 profile_json（不选存 {}），INSERT 列表扩列；④promptFor 在 instruction 之前注入「清单全文+只报告代表方相关风险」约束行，profileText 未命中时注入「专项清单未装，按通用口径审。」降级行且不中断；⑤issueContract severity 白名单 ['high','medium','low'] 扩为 ['critical','high','medium','low']（其余校验一字不改，sortFindings 的 SEVERITY_RANK 未动——非本包点名函数）；⑥新增只读路由 GET/HEAD /profiles 返回 {profiles:REVIEW_PROFILES}（不回传全文）；⑦新增 POST /reviews/issues-docx {id,expectedRevision,author}：detail 取 issues 跳过 needs_reanchor 项，按 issues-list-draft SKILL 表契约确定性投影为 Markdown 表格行（Issue=quote 摘句≤60 字+severity；Current Position=reason；Proposed Change=replacement 空即「删除该表述」；行按 critical>high>medium>low 降序；末行 Overall Negotiation Position=最高 severity 中文评级），edits=[] 调 businessRequest('.../review/revisions') 纯新建文档，响应缺 base64/path 抛 NamedApiError('dependency_invalid','清单文档未生成',502)；本路由不改 nonlit_reviews 任何列。node --check exit 0。
  - `plugins/dsh-engine/cases/client/cases-client-source.js`（modify，ContractReviewApplication 函数内追加；其他包组件零改动）：①「专项方法」下拉（GET /nonlit/profiles 清单+「通用（不选）」，contract-risk-review/contract-clause-checklist 两项带「（专用/覆盖清单，中国法合同勿选）」后缀）；②选了 profile 显示必填「我方代表」文本框（占位示例按 profile：NDA=披露方/接收方、BPO=客户/供应商、租约=出租人/承租人、信贷=借款人/贷款人、雇佣=雇主/雇员、保证=保证人/权利人、股东=多数/少数），未填 create 前端先拒、服务端 400 兜底；③意见卡片 severity 徽标（data-review-severity），critical 红档（color.danger）在档位序中排 high 之前；④「生成 issues 清单」按钮（data-review-issues-docx）：仅当 value.issues 非空且非 running 且有署名时可用——先走现有 select 保存所选，再调 /nonlit/reviews/issues-docx 拿 base64，按现有 Blob+a.download 逻辑另存「issues 清单-<title>.docx」。
  - `packaging/assets-src/skills/legal_document_formatting/scripts/docx_worker.py`（modify，共享文件只加一个参数；P02-W01/W02/W06、P03-W50 既有逻辑零改动）：①新增 apply_landscape(path)（python-docx section 对象写法与 apply_page 同风格：交换 page_width/page_height 并 orientation=WD_ORIENT.LANDSCAPE）；②copy_for_output 加 keyword 参数 landscape=False，True 时复制后对输出副本 apply_landscape（原件不动）；③normalize/page/replace/template-fill 四个子命令 argparse 加 --landscape（action='store_true'，缺省 False 原调用完全兼容），四个 copy_for_output 调用点传 landscape=getattr(args,'landscape',False)。py ast 解析 exit 0；landscape 单测（合成 DOCX：True 横向+原件 sha256 不变；False/缺省纵向与改前一致；argparse 四子命令缺省 False/显式 True）DOCX_LANDSCAPE_UNIT_OK。
  - `packaging/assets-src/skills/contract-risk-review/{SKILL.md,LICENSE.txt,SOURCE.md}`、`packaging/assets-src/skills/contract-clause-checklist/{SKILL.md,LICENSE.txt,SOURCE.md}`（new，来源登记见上）。
  - 构建：`node packaging/scripts/build-dsh-client.mjs plugins/dsh-engine/cases/client/cases-client-source.js @juscite/dsh-cases/client plugins/dsh-engine/cases/client/cases-client.js` exit 0（同插件同批次一次）。
  - 探针：`probes/absorb-P04.suite.mjs` 末尾追加 P04-W02 段（只追加不改 P04-W51/P04-W01 段；absorbRig({plugins:['cases','docs']}) 隔离资料根 + extra 钩子 fake turn transport 零模型 API + 合成 skills 根/空根双场景）：/profiles 清单、未知 key 400、未填代表方 400 不半建、降级行注入且不中断、空意见 issues-docx 400、十份+两侧共 11 审查注入快照（合成锚+代表方约束行）、NDA 两侧翻转、通用审查不注入、critical 落库、缺引文段拒绝、409、投影表头/四档降序/Overall/删除表述/last_export 不动、export 回执保 critical、needs_reanchor 不进清单、取消后 profile_json 与意见保留、构建产物四标记。跑法 `node probes/absorb-run.mjs P04 P04-W02`。
## cases 包 P04-W03 审查统一入口判边、Contract Intake 分诊与商业/隐私覆盖层（cfl+NDA 三色+dealbreaker+SaaS+DPA+客户规则）（A0027 主项 + A0012/A0013/A0014/A0021/A0029/A0030/A0031/A0035/A0066 并入；2026-12-11；来源=legal-work-methods-ref（Apache-2.0）五份 SKILL.md 逐字节复制 + mike-workflows（MIT）三份（含只读对照 template.docx）已由 P06-W56 导入核对一致 + ms-word-addin clientRulesContext 语义引用（A0066）+ workflow-schema-ref-workflows contract-intake 四件套分诊语义（A0021），三家复制原件按业主 2026-12-08 取材方式综合成一套；主审集中令 2026-12-10：登记集中本档，改过的原文件一律不加文件头来源声明）

- **来源登记（来源仓库、版本、原路径、目标路径、改了什么）**：
  - legal-work-methods-ref（Apache-2.0，仓库根 LICENSE 全文已复制为各目录 LICENSE.txt；克隆在档 产品/juscite线/1-关注/legal-work-methods-ref/20261206_克隆/legal-work-methods-ref，HEAD 4a6c651889c97cc9140580363c73e0eb17379c2b）：
    - commercial-legal/skills/review/SKILL.md → packaging/assets-src/skills/claude-commercial-review-router/SKILL.md（new）：整文件逐字节复制（cmp 校验一致，统一入口判边方法 A0027），无内容改动；补 LICENSE.txt 与 SOURCE.md（非上游内容）。
    - commercial-legal/skills/nda-review/SKILL.md → packaging/assets-src/skills/claude-commercial-nda-triage/SKILL.md（new）：整文件逐字节复制（NDA 三色分诊 A0029），无内容改动；补 LICENSE.txt 与 SOURCE.md。
    - commercial-legal/skills/vendor-agreement-review/SKILL.md → packaging/assets-src/skills/claude-commercial-vendor-review/SKILL.md（new）：整文件逐字节复制（dealbreaker 先行 A0030），无内容改动；补 LICENSE.txt 与 SOURCE.md。
    - commercial-legal/skills/saas-msa-review/SKILL.md → packaging/assets-src/skills/claude-commercial-saas-overlay/SKILL.md（new）：整文件逐字节复制（SaaS 六专项覆盖 A0031），无内容改动；补 LICENSE.txt 与 SOURCE.md。
    - privacy-legal/skills/dpa-review/SKILL.md → packaging/assets-src/skills/claude-privacy-dpa-review/SKILL.md（new）：整文件逐字节复制（DPA 方向判别 A0035），无内容改动；补 LICENSE.txt 与 SOURCE.md。
  - mike-workflows（MIT；克隆在档 产品/juscite线/1-关注/mike/20261206_克隆/mike-workflows，HEAD 20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1）：
    - assistant-workflows/{msa-review,dpa-review,design-partner-review}/SKILL.md 与各自 assets/template.docx → packaging/assets-src/skills/<同名>/：目录已由 P06-W56 批量导入建好（SOURCE.md/LICENSE.txt 在档），本包 cmp 逐字节核对 SKILL.md 与 template.docx 全部一致，未重复写入（只读对照模板义务照旧：起草只另存新副本，UI 无「按模板改写」入口）。
  - ms-word-addin（Apache-2.0）：A0066 只取 src/lib/clientRules.ts clientRulesContext 的提示形状语义（76 行函数：standing rules 拼入审查指令并要求冲突单列），未复制文件本体；转写落点见下 promptFor 客户 rules 段。
  - workflow-schema-ref-workflows（Apache-2.0）：A0021 只取 contract-intake 四件套分诊输出语义（交易事实/风险指标/三档分层/审查路由），未复制文件本体；转写落点见下 contracts.js intake 面。
- **修改/新增文件**：
  - plugins/dsh-engine/cases/contracts.js（modify，共享文件按次序 P02-W14→P03-W09→P04-W03；P02-W14 的 deals 面函数零改动）：文件末尾追加 P04-W03 intake 面——模块级 INTAKE_SOURCES/INTAKE_TIERS/MONETARY_KEY/numericOf 与 export function p04w03MountContractIntakes(ctx, workspace)（与既有 mountContracts 重名，按施工单「重名的导出改用本包前缀」另名导出；workspace=mountNonlit 返回值复用 db/project/transaction 三件套）：建表 contract_intakes（DDL 照施工单逐列）；POST /contracts/save 校验 dealFacts 逐项 {key,value,source}（source 闭集 policy/request/contract），同 key 多源不同值 → conflicts 追加 {key,values:[{value,source}],resolution}（resolution 默认 conservative，金额类键取数值较小者为 conservativeValue，任一值解析不出数字→pending 不猜），tiers 三档闭集 full/targeted/selfserve 缺省 full（不套默认金额阈值），route_json 可选对象；GET /contracts/item、GET /contracts/list（project_id 倒序）。node --check exit 0。
  - plugins/dsh-engine/cases/contract-reviews.js（modify，共享文件按次序 P04-W01→P04-W02→P04-W03；W01/W02 既有行为除点名扩展外零改动）：①PRAGMA 补列循环追加 routing_json/client_rules_json 两列（TEXT NOT NULL DEFAULT 空对象字符串，同前例旧库原位迁移）；②REVIEW_PROFILES 追加 8 个 key：claude-commercial-review-router/claude-commercial-nda-triage/claude-commercial-vendor-review/claude-commercial-saas-overlay/claude-privacy-dpa-review/msa-review/dpa-review/design-partner-review（第 9 个 CUAD/芬兰已在 W02 清单）；③/reviews/create 接受并冻结 routing：route 闭集 generic/vendor/nda/saas/dpa/msa/design-partner（缺省 generic，未知值 400）、dataRole 闭集 controller/processor/unknown（未给存 unknown 不猜）、triage 单列 GREEN/YELLOW/RED（未知 400；业务处理态，不覆盖 severity）、reason/companySide/dataRoleBasis/policyDocumentId/policyRevision/priorTriageIds/playbookVersion 原样冻结，clientRules{clientId,revision,text} 全文单列 client_rules_json（text ≤20000 字符）；INSERT 扩两列；④steps() 排序 CASE 加 precheck 分支排 0（原 segment/independent 顺延 1/2，cross 3）；⑤issueContract 加 precheck 分支：复用 quote/occurrence 定位校验，replacement 缺省空串，结果对象单列 dealbreaker/playbookRef/fallback（非预查段行为一字不改）；⑥promptFor：precheck 段指令「只查 dealbreaker 不做常规逐条」+注入 claude-commercial-vendor-review 全文（未命中「dealbreaker 清单未装，按通用口径审」降级不中断）、输出契约分支 {dealbreaker,quote,occurrence,playbookRef,reason,fallback}；client_rules_json.text 存在时在 profile 全文之后插「客户 standing rules（版本 rev N）…冲突处单独列出待律师决定，不得静默取舍；冲突意见 sources 加『客户规则冲突-待决定』标记」段；routing.dataRole 存在时按 claude-privacy-dpa-review 拼双向指令（processor→defensive review、controller→protective review、unknown→不得猜测角色先澄清）；execute 的 displayText 加 precheck→「dealbreaker 预查」；⑦worker phase 循环前插 precheck 段：仅当 routing.route 为 vendor 且 profile_json.precheckApproved!==true，逐 segment 段幂等建 phase='precheck' step（复用 steps 表带 paragraph_span），逐段执行，任一命中 dealbreaker → status='needs_decision'（error 写明命中 paragraph_span 与 playbookRef）中止后续 phase（未跑 step 保持 queued）；⑧/reviews/continue 新路由：{id,expectedRevision,confirmed:true} → revision() 409 同前例、非 needs_decision 400、置 status='partial' 与 profile_json.precheckApproved=true（命中 step result_json 保留，已取得备忘不丢）+ appendAudit('nonlit.review.continue')；⑨/reviews/cancel 对 needs_decision 状态把 phase='precheck' 的 completed steps 重置 queued（取消后可重试 precheck）；⑩detail() 返回追加 routing 摘要（clientRules 只回 clientId/revision 不回 text 全文）。node --check exit 0。
  - plugins/dsh-engine/cases/index.js（modify，共享文件按次序 …→P02-W14→P12-W14→P04-W03；apply 内只动挂载段）：import 区加 import { p04w03MountContractIntakes } from './contracts.js'（与 P02-W14 的 mountContracts import 并列另起一行）；apply() 里原 mountContractReviews(ctx, mountNonlit(ctx, registry), registry.cases) 替换为 const nonlit = mountNonlit(ctx, registry) + p04w03MountContractIntakes(ctx, nonlit) + mountContractReviews(ctx, nonlit, registry.cases)（mountNonlit 只调用一次，行为不变；intake 面先于审查面挂载）。node --check exit 0。
  - plugins/dsh-engine/cases/package.json：files 数组已含 contracts.js（P02-W14 已加，位置在 contract-reviews.js 之前），施工单目标状态已达成，本包未动该文件。
  - plugins/dsh-engine/cases/client/cases-client-source.js（modify，共享文件按次序 …→P02-W14→P04-W03；其他包组件零改动）：①ContractReviewApplication：states 加 needs_decision、phases 加 precheck、profileSuffix 对 msa/dpa/design-partner 加「（含只读对照模板；报告只指来件）」（UI 不提供按模板改写入口）；freshForm 加 routing 字段；「目标与参照文件」details 之后新增「入口判边」details 区（data-review-routing）：审查入口路由下拉（自动/vendor/nda/saas/dpa/msa/design-partner，vendor 项文案注明先跑 dealbreaker 预查）、我方侧别下拉（采购方/供应方/销售方/不明）、数据角色下拉（controller/processor/不明不猜）、判边理由、可折叠客户 standing rules 区（clientId 下拉读现 GET /clients?limit=500 + 规则文本域 + 只读 revision 显示），提交随 routing 字段发 /reviews/create（有规则必选客户前端先拒）；新增 clients 列表 useEffect；任务详情 needs_decision 时显示「继续常规审查（已知晓命中）」按钮（data-review-continue 调 /reviews/continue）、vendor 任务开始按钮旁「先跑 dealbreaker 预查」提示（data-review-precheck-hint）；意见卡片 sources 含「客户规则冲突」时行尾黄色「客户规则冲突-待决定」徽标（data-review-client-rule-conflict）；新增 ContractIntakePanel 分诊子区（data-contract-intake）：交易事实 key/value/source 三元组行（来源下拉 政策/请求/合同）、提交 /contracts/save、详情显示冲突双值与保守路由结论与三档分层（data-intake-conflicts）、tier=full 的「按分诊结果建审查」按钮（data-intake-launch）经 onLaunchReview→launchDraft state→ContractReviewApplication 新 prop initialDraft 预填创建表单（用后 onDraftConsumed 即清）。构建 exit 0（同插件同批次一次）。
  - packaging/assets-src/skills/{claude-commercial-review-router,claude-commercial-nda-triage,claude-commercial-vendor-review,claude-commercial-saas-overlay,claude-privacy-dpa-review}/{SKILL.md,LICENSE.txt,SOURCE.md}（new，来源登记见上）。
  - 探针：probes/absorb-P04.suite.mjs 末尾追加 P04-W03 段（只追加；W02 段 /nonlit/profiles 断言因本包追加 8 key 失配，按原语义最小兼容改为前 10 key 保序并注释说明）；跑法 node probes/absorb-run.mjs P04 P04-W03（隔离资料根+fake turn transport 零模型 API+合成 skills 根/空根）：降级通用口径、判边快照冻结+dataRole 缺省 unknown、未知 route/dataRole 400、三色单列不覆盖 severity、NDA 分诊注入含无配置不得 GREEN 锚、precheck 末段命中即停（needs_decision 含段落与 playbookRef、segment 保 queued）、continue 409/放行后三阶段跑完命中预查结果保留、取消重置 precheck 重跑、客户甲乙规则快照隔离+摘要无 text 全文+冲突出名徽标落库、intake 冲突双值保出处金额保守值 100 万路由+三档闭集 400+列表倒序、DPA 双向相反指令+unknown 不猜、构建产物六标记。

## cases 包 P04-W07 用工与合规事项方法族：worker classification、合规用例分诊、政策漂移扫描、规则-政策 diff、公司审批链、法律三段论、制度实施证据包（A0335/A0338/A0341/A0365/A0642/N009 + A0301 并入；2026-12-11；来源=legal-work-methods-ref（Apache-2.0）四份 SKILL.md + mike-workflows（MIT）两份 SKILL.md 逐字节复制，六份方法资产按业主 2026-12-08 取材方式照搬接线，结构化状态落本包新建 assessments.js 一套；主审集中令 2026-12-10：登记集中本档，改过的原文件一律不加文件头来源声明）

- **来源登记（来源仓库、版本、原路径、目标路径、改了什么）**：
  - 来源版本锚（开工时实跑 `git rev-parse HEAD`）：legal-work-methods-ref `4a6c651889c97cc9140580363c73e0eb17379c2b`；mike-workflows `20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1`（与既有 SOURCE.md 里的仓锚一致）。
  - `legal-work-methods-ref` `employment-legal/skills/worker-classification/SKILL.md` → `packaging/assets-src/skills/contract-domain-labor/references/worker-classification.md`（new，整文件逐字节复制，`cmp` 核验 IDENTICAL；A0301 用工分类前瞻闸：事项表单入口+侧会话执行，改了什么=文件零改动）。references 目录已有 LICENSE.txt（Apache-2.0 全文）与 SOURCE.md 照旧保留，本包未动。
  - `legal-work-methods-ref` `privacy-legal/skills/use-case-triage/SKILL.md` → `packaging/assets-src/skills/compliance_review/references/use-case-triage.md`（new，逐字节复制 IDENTICAL；A0335 四态分诊：PROCEED/PIA_REQUIRED/DPIA_MANDATORY/STOP 五值含 NEEDS_INFO 强制闸在 assessments.js；文件零改动）。compliance_review/references 的 LICENSE.txt（Apache-2.0 全文）与 SOURCE.md 照旧保留。
  - `legal-work-methods-ref` `privacy-legal/skills/policy-monitor/SKILL.md` → `packaging/assets-src/skills/compliance_review/references/policy-monitor.md`（new，逐字节复制 IDENTICAL；A0338 多面 sweep REQUIRED/ADVISABLE：policy/cmp/store_label/consent/sector_notice 五面 success/fail/unconfigured 落 coverage_json；文件零改动）。
  - `legal-work-methods-ref` `regulatory-legal/skills/policy-diff/SKILL.md` → `packaging/assets-src/skills/compliance_review/references/policy-diff.md`（new，逐字节复制 IDENTICAL；A0341 逐项 diff：status in_force/repealed/draft/comment_period/unknown 分开，overdue 闸只有 in_force+已核法定日；文件零改动）。
  - `mike-workflows` `assistant-workflows/corporate-approvals-review/SKILL.md` → `packaging/assets-src/skills/corporate-approvals-review/SKILL.md`：开工时该目标已存在（P06-W56 批量导入，目录含 LICENSE.txt+SOURCE.md），实跑 `cmp` 与源逐字节一致（IDENTICAL），按施工单纪律不复制不覆盖，只核对；A0365 五列输出（Issue/RecordsChecked/Finding/Risk/RecommendedAction）走 NonlitApplication 服务记录区 ApprovalChainPanel。
  - `mike-workflows` `assistant-workflows/eu-gdpr-pack/legal-syllogism/SKILL.md` → `packaging/assets-src/skills/legal-syllogism/SKILL.md`（new，逐字节复制 IDENTICAL；A0624→A0642 四步三段论；文件零改动）。按许可义务第 1 条新建 `packaging/assets-src/skills/legal-syllogism/LICENSE.txt`（mike-workflows 仓库根 LICENSE 全文，原工作流目录无 LICENSE 原件；MIT）与 `SOURCE.md`（登记本条，细节以本档为准；EU/GDPR 语境不伪称中国法规则）。
- **产品代码落点（全部本包新建/修改，零上游代码复制）**：
  - 新建 `plugins/dsh-engine/cases/assessments.js`：assessments 表（五类 kind 闭集）+ route 三件套（照 nonlit.js mountNonlit 写法）+ /save /sweep /diff /triage /syllogism /regulation /artifact /index-csv /list /item 十端点；闸=PROCEED 缺源/未核强制 NEEDS_INFO、overdue 只认 in_force+已核法定日、published 缺发布证据拒收（pending_implementation 不显示已公示）、sweep 失败面 blockers 不前移已审状态、syllogism 缺证要件 subsumption=unresolved+balancing 不出结论、artifact 幂等（重复生成不重复登记）、CSV 固定文件名覆盖写。evidence 目录定位照 index.js resolveEvidencePaths 的 env 链同款（该函数未导出，具名记账）；businessRequest 取 leads.js 导出的纯运输段。
  - `plugins/dsh-engine/cases/nonlit.js`：mountNonlit 内 nonlit_services 表 PRAGMA 补列 deliverables_json（照 cases/index.js:353 sha256 补列先例）；/services/save 接受可选 deliverables（label+path/documentId+kind report/checklist 闭集）；项目/服务其余语义未动。
  - `plugins/dsh-engine/cases/index.js`：import 区加 mountAssessments 导入；apply() 尾部挂 mountAssessments(ctx,{db:registry.cases.db,appendAudit:registry.cases.appendAudit.bind(registry.cases)})。施工单锚「W05 的 mountCaseAnalysis 之后」——该行属 P04-W05（共享序在本包之后写本文件，开工时尚未落地），按共享序先挂本行，P04-W05 落地后其行落在本行之前即满足原锚点次序（已具名记账）。
  - `plugins/dsh-engine/cases/package.json`：files 数组加 "assessments.js"。施工单锚「case-analysis.js 后」——该条目属 P04-W05 尚未存在，放 "nonlit.js" 之后（服务模块区），已具名记账。
  - `plugins/dsh-engine/cases/client/cases-client-source.js`：追加四组件 WorkerClassificationPanel（A0301 事项表单用工分类入口，已开工提示条「既往工资税费福利/时效问题未涵盖」）、AssessmentsPanel（合规与制度评估面板：kind 徽标列表/新建表单/按 kind 详情/DOCX+CSV 两按钮）、ApprovalChainPanel（审批链入口：材料行 revision 固定、缺记录先列表、报告回填服务记录 deliverable、无自动批准按钮）、SyllogismPanel（三段论 tab：事实勾选/法源 as_of/结构 JSON 回填/weakLinks 转补件任务走现 /workbench/node-task）；两挂载行（slots.register）各传 onAskAgent（ownerProps.onAskAgent→Workbench.tsx:439 spawnSideConversation）；方法全文执行=侧会话按资产路径引用（不内嵌全文），本面只登记。
- **探针**：`probes/absorb-P04.suite.mjs` 末尾 P04-W07 段（11 组 86 断言，零模型请求；rig plugins=['cases','docs']，合成材料）；跑法 `node probes/absorb-run.mjs P04 P04-W07`。

## docs 包 P04-W11 Playbook 全生命周期：编译导入、编辑共享、审查运行与规则簿生成（A0079 主项 + A0080/A0081/A0325 并入；2026-12-12；来源=workflow-schema-ref（AGPL-3.0-only）playbooks 全模块复制后适配 docs 同库 SQLite + 现 Pi thread/turn + acl-matrix-ref（AGPL-3.0）rulebook.service.ts 按施工单 A0325 差异转写，按业主 2026-12-08 取材方式原件照搬后适配；主审集中令 2026-12-10：登记集中本档，改过的原文件一律不加文件头来源声明，成品代码零污染）

- **来源登记（来源仓库、版本、原路径、目标路径、改了什么）**：
  - 来源版本锚（开工时实跑 `git rev-parse HEAD`）：workflow-schema-ref `a2a520710e7fd3412fd50c10db500acd8645fd41`（VERSION 2.1.0，仓库根 LICENSE=AGPL-3.0-only）；acl-matrix-ref `fdb81bc0e66b3a8cfbe4437eab07287b769def8a`（仓库根 LICENSE=AGPL-3.0）。
  - workflow-schema-ref `backend/src/modules/playbooks/playbooks.schemas.ts`（整文件）+ `backend/src/modules/playbooks/playbooks.operations.ts`（parseModelJson / normalizeCompiledPlaybookOutput / validateCompiledPlaybookOutput / validationErrorMessage / validatePlaybookCompilationWithRetry / stableIds / validateImportedSources 七函数及其依赖的错误类 PlaybookRequestError/PlaybookModelOutputError、conditionObjectText）→ `plugins/dsh-engine/docs/upstream/playbooks.schemas.js`（new，去类型编译为 ESM JS：全部 Zod schema 逐条保留含严格/可编辑两套，函数名与导出面不变；相对 import 清空，zod/jsonrepair 改自本插件 dependencies）。改了什么=仅去 TS 类型与 import 路径。
  - workflow-schema-ref `backend/src/modules/playbooks/playbooks.word.ts`（docx 分支 extractPlaybookWordStructure 及其全部内部函数）→ `plugins/dsh-engine/docs/upstream/playbooks.word.js`（new，去类型编译；PDF 分支依赖原仓 pdfText 链未搬运，导入侧具名边界只收 .docx）。
  - workflow-schema-ref `backend/src/modules/playbooks/playbooks.access.ts`（resolvePlaybookRole/hasPlaybookRole/RANK）→ `plugins/dsh-engine/docs/playbooks.js` 内 resolveRole/hasPlaybookRole（原顺序编译：creator→owner、组织 owner 例外、deny、override、directShare；本地无组织走 personal 语义）。
  - workflow-schema-ref `backend/src/modules/playbooks/playbooks.operations.ts`（compilationPrompt/compilationRetryPrompt/withCompilationTimeout/playbookCompilationTimeoutMs/MAX_PLAYBOOK_IMPORT_BYTES/playbookImportFileType/playbookImportFailureMessage/runFailureMessage/PLAYBOOK_HEARTBEAT_MS 等心跳常量/playbookWorkAttended/updateImportAttempt 语义/REVIEW_SYSTEM_PROMPT/reviewPrompt/supplementaryDocumentList/ISSUE_STATUSES/normalizeFindings/actualDocumentQuote/playbookFindingEdits/INTERRUPTED_* 常量/publicImport/publicRun/runState 语义）→ `plugins/dsh-engine/docs/playbooks.js`（逐函数保留，仅去类型/适配持久层）。
  - workflow-schema-ref `backend/src/modules/playbooks/playbooks.jobs.ts`（lease/claim/heartbeat/2min 无 attended 中断/3 次崩溃预算/DEFER_WHILE_ATTENDED 语义与 claimRow/untilRecorded/markFailed 生命周期）→ `playbooks.js` 行内实现（claim_token 列 CAS：终态写 UPDATE ... WHERE status='running' AND claim_token=?，租约回收后旧 claim 匹配 0 行；attempts 超 3 即终态）。
  - workflow-schema-ref `backend/src/modules/playbooks/playbooks.sharing.ts`（sharePlaybook/revokePlaybookShare 语义：1–50 人、邮箱校验、自共享拒绝、owner 才能 share/revoke）→ `playbooks.js` share/revokeShare（按本地模式以具名 principal 替代邮箱；未配远端协作如实标仅本机可用）。
  - workflow-schema-ref `frontend/src/app/components/playbooks/PlaybookEditor.tsx`（双栏编辑器/主题折叠/规则拖拽移动/复制/删主题/基于最新状态局部 Undo 的 updateRule-latest 机制）+ `PlaybookRuleForm.tsx`（3 tab、POSITION_GROUPS、clauseUsageConflict、describeSourceRefs、ConditionsField/EscalationField 本地态提交语义）+ `playbookRuleMoves.ts`（movePlaybookRule 逐字节语义保留）+ `playbookRules.ts`（createPlaybookRule）→ `plugins/dsh-engine/docs/client/playbooks.js`（new，去 Next/mikeApi/lucide-react/@mike/ui 后编译适配：React 宿主 h()、API 改 /v1/dsh/plugin-api/api/juscite-docs/playbooks/* 与 /rulebooks/*、toast 改内联撤销条、中文文案直写；autosave 自 `frontend/src/app/hooks/usePlaybookAutosave.ts` 编译适配为串行尾写+expectedRevision CAS）。
  - acl-matrix-ref `backend/src/modules/workflows/rulebook.service.ts`（FORMATS 闭集/text/normalizeFormat/normalizeSeverity/normalizeTags/shortColumnName/record/parseDraft/columns/SYSTEM_PROMPT/generate 流程）→ `plugins/dsh-engine/docs/rulebooks.js`（new，按施工单 A0325 差异转写：ai.complete 改现 Pi 单回合面；样本走现 docx 固定 revision 读面；样本最多 80000 字符并在 prompt 与结果披露读取范围；中文列名沿 column_name 显式字段不按英文 6 词截断；无可用 FAQ 具名 502、LLM 非法/空结果不保存；unknown format 回 text 带 formatWasUnknown 标记明确可编辑；条目数不超过请求；草稿先预览/修改后经 playbooks.publishRulebook 存为同一 tabular 模板）。
  - 许可义务：workflow-schema-ref 与 acl-matrix-ref 被复制模块目录内均无 LICENSE 原件，按义务把两仓库根 LICENSE 全文分别复制为 `plugins/dsh-engine/docs/upstream/workflow-schema-ref/LICENSE.txt` 与 `plugins/dsh-engine/docs/upstream/acl-matrix-ref/LICENSE.txt`（AGPL-3.0 全文，35184 字节），同目录各建 SOURCE.md 登记本节指针；不标 MIT 或其他宽许可（对外分发/联网服务的同许可开源义务由业主掌握）。
- **产品代码落点（本包新建/修改；主审集中令：全部不加文件头来源声明，登记仅本档+两处 SOURCE.md）**：
  - `plugins/dsh-engine/docs/upstream/playbooks.schemas.js`（new，独占）：严格 schema（playbookContentSchema）与可编辑 schema（editablePlaybookSchema）两套并存；findingSchema 六状态（not_applicable/acceptable/needs_review/unacceptable/missing_required/outside_scope）；validateImportedSources 逐规则要求 ≥1 个可回源 sourceRefs 否则具名拒绝。
  - `plugins/dsh-engine/docs/upstream/playbooks.word.js`（new，独占）：extractPlaybookWordStructure（P1/T2R3C1 sourceRef 与 [ref] 组装）。
  - `plugins/dsh-engine/docs/playbooks.js`（new，独占）：createPlaybooksService({db, docs, docx, defineTool})（施工单签名 {db,docs,defineTool} 按最直接方式加 docx 参数以接现 mountDocx 服务面，已具名记账）。五表 CREATE TABLE IF NOT EXISTS 同 docx_changes 样式；compileImport 按 parseModelJson→normalize→validatePlaybookCompilationWithRetry→stableIds→validateImportedSources 原顺序、一次重编、5min 单 attempt 超时接 Pi interrupt（未确认取消计费状态标 UNKNOWN）、失败/取消/超时不发布半份规则（版本行 SAVEPOINT 随发布同滚）、导入源按 documentId+revision 冻结（P03-W03 同语义）、replace 走目标 revision CAS（编辑过即 409 PLAYBOOK_EDITED_DURING_REPLACEMENT）；runPlaybookReview 固定快照（规则 revision+内容 JSON+文档 id+revision+请求时正文）、full 逐规则回补 needs_review、issues-only 服务端滤 acceptable/not_applicable/outside_scope、strict/permissive 与 scope 进同源 prompt、自动修改走现 docx.edit expectedRevision CAS（finding.edit.changeIds=原生修订 w:id，接受/拒绝走现 docx/decide 侧栏机制）、补充来源固定 revision 分页读取（SOURCE_TEXT_PAGE_CHARS=40000，截断显式标 NOT_READ 范围）、取消先落已取得 findings 再按 signal 跳过写稿（取消不发布新 DOCX、已取得结果保留）；重启恢复 resumeRun 先读前次回合状态（完成→直接读结果不重发付费回合；运行中→续等；失败→具名），claim 重入租约回收后旧 claim 不能写终态；save/share/revoke/get/list/imports/runs/versions/publishRulebook/loadRuleSnapshot 面；businessRequest 纯运输段取 leads.js 原样（DSH-REAL-01）。
  - `plugins/dsh-engine/docs/rulebooks.js`（new，独占）：createRulebooksService({db, docs, docx, playbooks, completeViaPi})；generateRulebook/confirmRulebook/parseDraft/columns；rulebook_drafts 表（草稿预览/一次性确认，重复确认 409）。
  - `plugins/dsh-engine/docs/index.js`（modify，共享文件按共享序 P04-W11 位次；只动 apply 挂载段与 import 区）：import 区追加 createPlaybooksService/completeViaPi/createRulebooksService 导入；apply 内 mountDocx 之后追加 createPlaybooksService + createRulebooksService 两行与 16 条 apiRoute（/playbooks/list|get|imports|import|versions|save|replace|share|share/revoke|import-compile|run|runs|status|cancel、/rulebooks/generate|confirm，全部 apiRoute 样式并传 request.signal；status 按 runId/importId/playbookId 分面；resume 经 /playbooks/run 带 resumeRunId）+ run_playbook 工具（defineTool，policy:'on-request'，execute 调 playbooks.runPlaybookReview 并传 exec.signal，返回 run/finding/edit IDs）。路由全部唯一路径（宿主 exact 路由重复注册抛 bridge_bad_decl，已核对）。
  - `plugins/dsh-engine/docs/package.json`（modify，共享文件按共享序 P04-W11 位次）：dependencies 追加 "zod": "^4.6.7" 与 "jsonrepair": "^3.15.0"（精确版本抄自 workflow-schema-ref 仓 backend/package.json——根 package.json 无 dependencies 段，已具名记账；zod 4.6.7 本就在 runtime 闭包满足范围）；files 追加 "playbooks.js"、"rulebooks.js"、"client/playbooks.js"（"upstream" 目录已在 files 内，schemas/word/LICENSE/SOURCE 随目录入包）。
  - `plugins/dsh-engine/docs/client/playbooks.js`（new，独占）：见来源登记前端行；PlaybookPage 顶部「导入指南编译」「运行审查」「规则簿生成（RulebookDraftPanel：问题/列名/prompt/format/tags/rationale 均可预览修改）」三动作；viewer/无权限只读浏览并禁用编辑面。
  - `plugins/dsh-engine/docs/client/docs-client.js`（modify，共享文件按共享序 P04-W11 位次；其他包组件零改动）：①顶部追加 `const { PlaybookPage } = require('./playbooks.js')`（同 owner 内部 import，同 factory 打包，React 宿主 external）；②DocsPage 状态区追加 showPlaybooks 开关；③工具栏行（导入 DOCX/DOC…格式规范化 之后）追加「规则库」按钮（aria-pressed）；④主区 workspace 表达式之前插入 `showPlaybooks && h(PlaybookPage)` 条件渲染（不新增页面插槽、不改 workspace 表达式与 P03 各包函数）。
  - `probes/absorb-P04.suite.mjs`（modify，共享文件按共享序 P04-W11 位次）：末尾追加 P04-W11 段（只追加，不改别的包段）。
  - runtime 闭包（施工单点名依赖的安装面）：`runtime/package.json`/`package-lock.json` 增 jsonrepair ^3.15.0（本包点名依赖；npm install --ignore-scripts）。事故记账：本包施工中两次 `npm install` 使 npm 顺带 prune 掉先前包留在 runtime/node_modules 的非 manifest 散装依赖（docxodus/fflate/xlsx/@docx-editor.dev/core/@tiptap/* 全家/@lancedb/@xenova/transformers/onnxruntime-node/apache-arrow/ulidx 等），已按各插件 package.json 精确版本全部装回并纳入 runtime/package.json manifest 管理（xlsx 走 cdn.sheetjs.com 原来源、docxodus 走 docs 插件 vendor tgz 原来源，均 --ignore-scripts）；复查脚本核对全部插件依赖对闭包 0 缺口，整组 P04 套件复跑确认恢复。
- **探针**：`probes/absorb-P04.suite.mjs` 末尾 P04-W11 段（合成 DOCX 夹具：指南 3 段+1 表 2 行、目标合同含嵌套表格+既有未决修订 w:900/901+四处同句段落；fake transport /v1/threads 回合脚本零模型 API；客户端纯函数 esbuild bundle 后加载）；跑法 `node probes/absorb-run.mjs P04 P04-W11`。断言面：导入字段与源段/表格定位逐一保留（5 usage/required/条件/升级动作/版本行 source=import）、编译重试唯一性（首编+唯一重编）与两连败不发布无残留、移动两次/复制/删主题保 ID 与来源、CAS 409 不覆盖、viewer 保存/分享越权服务端拒、full 审查 missing_required 插入位置+重复四处同引文按更长引用各自定位独立原生修订+短引歧义逐项具名拒绝、既有未决修订保留与独立接受/拒绝、issues-only 不混入 acceptable、运行中升版保持开始快照、取消不发布新 DOCX 且 interrupt 触发、重启恢复读前次回合不重发付费、租约回收后旧 claim 不写终态、规则簿 8 格式与 tags 保 schema/中文列名不截断/无权限样本不读不耗回合/LLM 非法 502/确认列可被 run_playbook 消费。

## cases/workspace/docs 包 P04-W52 审查处置端：对手方变更 AI 分诊（accept/review/reject）与审查人名显示偏好（A0147 主项 + C004 并入；2026-12-12；来源=ms-word-addin（Apache-2.0）单家 copy_adapt，按业主 2026-12-08 取材方式原件照搬后只做接线优化；主审集中令 2026-12-10：登记集中本档，改过的原文件一律不加文件头来源声明，成品代码零污染）

- **来源登记（来源仓库、版本、原路径、目标路径、改了什么）**：
  - 来源版本锚（开工时实跑 `git rev-parse HEAD`）：ms-word-addin `0740ec39ffd1e1e1ef54088a11d157cf35aa541b`（package.json version 0.1.0，仓库根 LICENSE=Apache-2.0 + NOTICE 在档，许可文本随来源目录 `产品\juscite线\2-观察\ms-word-addin\20261206_克隆\ms-word-addin\` 保留）。
  - ms-word-addin `src/features/review/triage.ts` 28–37 行 `PROMPT` → `plugins/dsh-engine/cases/contract-reviews.js` 模块级导出 `TRIAGE_PROMPT`（逐段转写为中文指令：对每条变更输出 {changeId, verdict:'accept'|'review'|'reject', reason}；缺规则或缺上下文一律 review 并写明缺什么，不得自动放行；reason 限 14 词；只输出 JSON 数组）。改了什么=语言转写+按 A0147 差异把「编号 index 身份」换成「稳定 changeId 身份」、把原文的 clause 字段去掉（本包不带 clause）。
  - ms-word-addin `src/features/review/triage.ts` 49–74 行 `parseVerdicts` → `plugins/dsh-engine/cases/contract-reviews.js` 模块级导出纯函数 `parseVerdicts(text, changeIds)`（照原件形状：剥 ``` 围栏后 JSON.parse、闭集校验、非法项跳过）。改了什么=按施工单差异收紧：changeId 须在输入集合内且不接受纯序号当身份、reason 非空、重复 changeId 拒该项保留先值并记 conflicts、items 未覆盖全部输入 id 缺项按 review 补录标 inferred:true、返回 {verdicts,conflicts,missing}（原件返回裸数组）。
  - ms-word-addin `src/features/review/triage.ts` 76–130 行 `triageViaChat` 的 raw/acc 双缓冲与「收尾帧丢失抢救完整 JSON」salvage 语义 → POST /reviews/changes/triage 的轮询循环（lastText 留最新 assistant_text；businessRequest 抛错时 streamError 暂存，parseVerdicts(lastText) 通过即按 salvage 正常落库 status='final'，不通过且 JSON 半截则以 status='raw' 留档返回 triage_incomplete）。改了什么=调用面从原 SaaS streamAssistant 换成现 businessRequest 真实 Pi turn（/v1/threads+/turns，toolPolicy none，clientRequestId='triage:'+入参稳定序列化 sha256 摘要 24 位——同入参重试同 ID 幂等）；取消不被 fallback 再次调用（原 triageChanges 的 endpoint→chat fallback 链不搬，DSH-REAL-01 禁第二调用面）。
  - C004（stale-rules-ref A5 显示偏好）存储改口按施工单实读：stale-rules-ref原卡按 workspace SQLite 写，实读后 workspace 单机配置档既有持久化形态=profile.js 原子 JSON 文件，故 `plugins/dsh-engine/workspace/profile-preferences.js`（new）沿用 profile.js 形态（profilePath 式数据根校验+临时文件+renameSync mode 0o600）独立存 `juscite.profile.preferences.json`（避免被 profile.js 严格字段保存覆盖），两字段 nickname/contractReviewerName 独立读写清空（传键才更新、字符串、strip 后限长 60、无控制字符 /[ -]/、空串=清空）；不收客户端主体 ID、不改 access 账号或认证。
  - 许可义务：本包无新增 vendored 目录、无新增资产目录、无新增依赖（全部转录进既有文件），Apache-2.0 许可文本随来源目录在档；改过的原文件一律不加文件头来源声明（主审集中令），本登记即来源声明落点。
- **产品代码落点（本包新建/修改）**：
  - `plugins/dsh-engine/cases/contract-reviews.js`（modify，共享文件按共享序 P04-W01→P04-W02→P04-W03→P04-W52；W01/W02/W03 既有行为除点名扩展外零改动）：①import 区加 createHash；②模块级导出 TRIAGE_PROMPT/parseVerdicts 与私有 triageDigest；③建表 review_triages(id,review_id,change_id,verdict,reason,raw_json,status,created_at)；④nonlit_reviews PRAGMA 补列 reviewer_name TEXT NOT NULL DEFAULT ''（照本文件既有 cases/index.js evidence.sha256 同款补列循环）；⑤detail() 追加 reviewerName 映射；⑥新路由 /reviews/changes/triage（GET|HEAD|POST 单注册按 method 分派——宿主拒绝同 exact path 重复注册，已实测 bridge_bad_decl 后合并）：POST 校验 changeId 缺失/入参重复 400→一次真实 Pi turn→parseVerdicts 通过逐条落库 status='final'（raw_json 存 {raw,clientRequestId}）→断流完整 JSON 已得按 salvage 落库并在回执标 salvaged:true→JSON 半截 status='raw' 留档返回 {ok:false,code:'triage_incomplete',rawSaved:true}→signal.aborted 中断不再调用不 fallback；GET ?reviewId= 读回留档（缺 reviewId 400）；⑦/reviews/create 校验完成后 try 读 businessRequest('/v1/dsh/plugin-api/api/juscite-workspace/profile-preferences') 取 contractReviewerName 随 INSERT 写 reviewer_name（读失败存 '' 不阻断创建，老任务不随新偏好漂移）；⑧/reviews/export 回执追加 displayAuthor: value.review.reviewer_name || input.author（仅展示标签；DOCX 修订 author 字段语义不变仍用 input.author，不作签章或审计身份）；⑧其余三阶段/diff/引文定位零改动。node --check exit 0。
  - `plugins/dsh-engine/workspace/profile-preferences.js`（new，独占）：preferencesPath/readPreferences/savePreferences/mountProfilePreferences（GET|HEAD|POST /api/juscite-workspace/profile-preferences；错误回 {ok:false,code:'invalid_request'} 400 同 profile.js 错误风格）。node --check exit 0。
  - `plugins/dsh-engine/workspace/index.js`（modify，共享文件按共享序 P04-W52 位次；只动 import 区与 apply 挂载段两行）：import { mountProfilePreferences } from './profile-preferences.js'；apply() 里 mountProfileRoutes(ctx) 下一行加 mountProfilePreferences(ctx)。
  - `plugins/dsh-engine/workspace/package.json`（modify，共享文件按共享序 P04-W52 位次）：files 数组 "profile.js" 后加 "profile-preferences.js"。
  - `plugins/dsh-engine/workspace/client/workspace-client.js`（modify，共享文件按共享序 P04-W52 位次；其他包组件零改动）：设置页（我的资料）LegacyProfileImport 之后加 DisplayPreferences「显示偏好」小节（data-display-preferences）：界面昵称/合同审查人名两行输入框各自独立「保存」「清空」（清空=提交空串、每次只提交本行字段互不覆盖）；保存失败输入框还原为加载值并显示错误；页面加载 GET 回显；昵称只在本插件界面显示不传给任何模型或 cases prompt。
  - `plugins/dsh-engine/cases/client/cases-client-source.js`（modify，共享文件按共享序 P04-W52 位次；只动 ContractReviewApplication，其他包组件零改动）：①意见清单区加「对手方变更分诊」按钮（data-triage-open）与分诊面板（data-change-triage）：变更逐行录入（| 分隔八列 changeId|documentId|baseRevision|author|type|before|after|scope）+规则快照文本→POST /reviews/changes/triage→逐行 changeId+verdict 徽标（建议接受=绿/待审=黄/建议拒绝=红）+理由+inferred 灰标+冲突/缺项按 partial 分母显示；triage_incomplete 显示「原始模型输出已留档，未完成分诊」；human 处置按钮只作本地记录（批量正式接受/拒绝走 docs 原生修订流程）；②修订署名输入框默认值=show() 时取 value.review.reviewerName（快照展示标签，可改）；③导出回执 notice 显示 displayAuthor；④监听 docs 侧 juscite:open-contract-review 事件 open(reviewId) 跳转。
  - `plugins/dsh-engine/docs/client/docs-client.js`（modify，共享文件按共享序 P04-W52 位次；P03-W01 主链零改动）：DocsPage 加 triageMarks 状态与 refreshTriageMarks（打开文书时按 sessionStorage 'jc.lastReviewId' GET cases /reviews/changes/triage?reviewId= 取最新 final 结论按 change_id 建映射，无关联静默清空）；修订审阅修改卡 card() 元信息行加 verdict 小徽标（data-triage-verdict，卡对应提案 changeIds 命中才显示，绿/黄/红；点击 dispatch juscite:open-contract-review 跳回 cases 审查页）；不做任何自动接受/拒绝动作。
  - `probes/absorb-P04.suite.mjs`（modify，共享文件按共享序 P04-W52 位次）：末尾追加 P04-W52 段（只追加不改别的包段；absorbRig({plugins:['cases','docs','workspace']}) 隔离资料根 + extra fake turn transport（ok/half/stream-drop/hang 四脚本，零模型 API））。
- **探针**：`probes/absorb-P04.suite.mjs` 末尾 P04-W52 段；跑法 `node probes/absorb-run.mjs P04 P04-W52`。断言面：parseVerdicts 纯函数六组（闭集外丢弃补录 inferred/重复 ID 保留先值记冲突/缺项补 review/纯序号不当身份/围栏剥离/半截与非数组 null）；偏好四组（初始空、两字段独立保存互不覆盖、控制字符与超长 400 invalid_request 且原值不破坏、重启 rig.reopen 后偏好文件持久、清空一项不影响另一项）；分诊六组（8 条各得 verdict+理由且同文四处 4 changeId 分列、缺规则/缺上下文=review 理由写明缺什么且不自动 accept、prompt 含 TRIAGE_PROMPT 与规则快照且不含昵称哨兵且 toolPolicy=none、同入参重试同 clientRequestId 同结果不重发回合、半截 JSON triage_incomplete+raw 留档无 final 冒充、断流完整 JSON salvage 落库 salvaged:true、取消后不再新建会话/回合且无部分 final 冒全量）；快照组（创建时 reviewer_name=当时偏好、换偏好老任务不漂移、expectedRevision 不符 409、displayAuthor=快照或回退输入 author、last_export.author 语义不变）；构建面（三客户端产物含本包标记、docs 侧无分诊处置 POST）。

## workspace 包 P13-W10 出站网络防线：per-host 授权运输与 DNS 重绑定防护（K0311 主项 + U0193 并入；2026-12-12；来源=research-tools-ref（AGPL-3.0）单家复制原件，按业主 2026-12-08 取材方式原件照搬后薄改接线；主审集中令 2026-12-10：登记集中本档，改过的原文件一律不加文件头来源声明，成品代码零污染；资产目录 SOURCE.md 与 LICENSE/NOTICE 照旧随目录保留）

- **来源登记（来源仓库、版本、原路径、目标路径、改了什么）**：
  - 来源版本锚（开工时实跑 `git rev-parse HEAD`）：research-tools-ref `af35c33d57f2d559584040d1ab7b68596a7ed8c4`（2026-12-05，package.json version 0.7.0；克隆位于 `产品/juscite线/1-关注/research-tools-ref/20261206_克隆/research-tools-ref/`，AGPL-3.0 仓根 LICENSE+NOTICE 在档）。
  - research-tools-ref `apps/buddy/platform/network/publicWebTransport.ts`（全文件 92 行）→ `plugins/dsh-engine/workspace/upstream/research-tools-ref/apps/buddy/platform/network/publicWebTransport.ts`（new，独占文件；逐字复制）。改了什么=唯一适配：删除原仓内部包 import `import { WebError } from '../../shared/network/webProtocol'`（施工单点名），WebError 定义（webProtocol.ts 123–133 去 zod、code 放宽 string）随迁本文件并 export；node 内置 import（node:buffer/node:net）保留；publicWebUrl/readResponseBytes 函数体零改动（diff 实测适配块后逐字节全同）。node v26 原生剥类型 import（产品先例 workspace-client.js→voice/audio.ts、memory/legacy-memory.js→legacy/*.ts）。
  - research-tools-ref 仓根 LICENSE（AGPL-3.0）全文 → `upstream/research-tools-ref/apps/buddy/platform/network/LICENSE.txt`（原目录无许可文件，按许可证义务第 1 条复制仓根 LICENSE）；资产目录 `upstream/research-tools-ref/SOURCE.md` 登记随目录保留。
  - K0311 差异（复制后适配）：现 M21 出站闸（index.js registerVideo 的 `ctx.connection.assertOutbound` 样式）继续是授权权威，本包不改其语义；web-network.mjs 只加运输防护——HTTP(S) 按已解析 IP 建连+TLS SNI/证书校验与 Host 头用原主机名、私网 endpoint 走独立确认策略（loopback 白名单=127.0.0.1 的 R/P 端口默认取 JUSCITE_RUNTIME_URL，同 workspace-client.js localPrivacyUrl「只放行 127.0.0.1」口径；其余私网需 options.allowPrivate）、允许主机不自动扩成整个外网（域名面仍过原件 publicWebUrl 全量 guard）。
  - U0193 差异（复制后适配）：重用原 URL/字节/地址 guard（publicWebUrl/readResponseBytes/原件 BlockList 地址面，不另抄第二份地址表；地址面复用入口=publicWebUrl 对 IP 字面量放行⇔公网地址）；现私有 endpoint（loopback 的 R/P 服务）显式放行清单；IPC sender/frame 校验属壳职责不在本包。
- **产品代码落点（本包新建/修改）**：
  - `plugins/dsh-engine/workspace/upstream/research-tools-ref/apps/buddy/platform/network/publicWebTransport.ts`（new，独占）+ `LICENSE.txt` + `upstream/research-tools-ref/SOURCE.md`：见上。
  - `plugins/dsh-engine/workspace/web-network.mjs`（new，共享文件按共享序 P13-W10→P13-W06，本包建立）：`createWebNetwork(options)`（运输实例工厂，options={loopbackPorts?,allowPrivate?,resolve?,maxResponseBytes?}）与 `guardedFetch(url, init)`（默认出口，index.js 调此）两导出共用 guardedRequest 四步固定顺序——(1) URL 规整：两支共用 scheme http(s)/无凭据/伪造 Host 头拒（web_url_blocked），域名走原件 publicWebUrl 全量 guard（公网名/端口 80/443/剥 hash，原件拒原样传播）；(2) dns.promises.resolve 拿全部地址（A+AAAA，options.resolve 可注入；空/失败具名 web_dns_failed），任一命中非公网段（判据=原件地址面）按策略分支：白名单（127.0.0.1 字面量+R/P 端口）放行走标准 fetch（redirect:'error'），其余需 allowPrivate 否则建连前具名 web_private_blocked（未发出任何字节）；重绑定（公网名解析到私网/loopback）按已解析 IP 拒；(3) 公网/受权主机 pinnedConnect：node:http/https.request 按 addresses[0] 建连，TLS servername/证书校验/Host 头均原主机名，body 形态归一（string/Buffer/TypedArray/ArrayBuffer→字节+content-length，FormData→Response 编码，流→Readable.fromWeb pipe），3xx+location 不跟随具名 web_redirect_blocked；(4) 响应体经原件 readResponseBytes 限 8MiB（超限具名 web_response_too_large），重构标准 Response 返回（.ok/.status/.json()/.text() 面与原 fetch 一致）。node --check exit 0。
  - `plugins/dsh-engine/workspace/index.js`（modify，共享文件按共享序 P13-W10 位次；只动 apply() 的 registerVideo 装配处与 import 区）：import 区加 `import { guardedFetch } from './web-network.mjs'`；registerVideo 装配的 fetchExternal 内 `return fetch(url, { ...init, redirect: 'error' })` 换成 `return guardedFetch(url, init)`；authorizeExternal/assertOutbound 前置闸与其余路由工具零改动。
  - `plugins/dsh-engine/workspace/package.json`（modify，非共享；施工单未点名、按执行规矩「必要接线小事」补）：files 数组追加 "web-network.mjs" 与 "upstream/research-tools-ref/**"（同 upstream/opencontracts/** 先例——否则打包缺件漏运输名与技术储备+许可文本）。
  - `probes/absorb-P13.suite.mjs`（modify，共享文件按共享序 P13-W10 位次）：末尾追加 P13-W10 段（只追加，不改别的包段）。
- **探针**：`probes/absorb-P13.suite.mjs` 末尾 P13-W10 段；跑法 `node probes/absorb-run.mjs P13 P13-W10`（公网用例仅显式 NET=1）。断言面：白名单 loopback（rig base 端口合成 1KB face）成功且体完整、非白名单端口/私网 10.0.0.1 具名 web_private_blocked 且零字节（leak 服务器零命中）、DNS 重绑定（resolve 注入解析到 127.0.0.1）按已解析 IP 拒、受权私网 pinned 直连（服务器实测 remoteAddress=127.0.0.1+Host=原主机名+POST body 完整）、伪造 Host 头 web_url_blocked、9MiB 截为 web_response_too_large、未授权 provider 仍在闸处拒绝（GATE_DENY 命中+guardedFetch 零调用）、外呼链合成 vision provider 全链返回、loopback R/P 业务（capabilities ok=true）与 video 装配双依赖（cloud=owner-connected）不受影响、NET=1 公网 example.com 真实通过。实测 PASS（无 NET 10 条 + NET=1 第 11 条均过）。
- **剩余缺项**：registerVideo 闭包组装（真实 assertOutbound→真实 guardedFetch 全链）未经 rig 端到端驱动——rig 宿主未注入 assertOutbound（bridge_unsupported_service）且 video start 管线依赖本机 ffmpeg；闸序/装配由套件 stub 断言（闸命中+运输零调用）与 capabilities/environment 装配面覆盖，集成验收时按施工单「对接留到集成验收核对」办理。

## schedule-links 包 P14-W64 定时任务文本建单入口（claw:task:create-from-text，D015；2026-12-12；来源=无外部原件复制：本包为 P13-A0431（P08-W01）SCHEDULE-JOBS-SQL-01 之上的薄入口，全部为既有文件追加/既有路由复用＋新写纯函数，零新增 vendored/资产目录/依赖；主审集中令 2026-12-10：登记集中本档，改过的原文件一律不加文件头来源声明，成品代码零污染）

- **来源登记（来源仓库、版本、原路径、目标路径、改了什么）**：
  - 本包无外部来源仓库复制：施工单第二节主体=modify_existing `plugins/dsh-engine/schedule-links/index.js`（本仓既有件）；prepareFromText/TextToJobPanel/IPC 转发均为按施工单第三节改法新写，未复制任何竞品或上游仓库原件，故无 LICENSE/NOTICE/SOURCE.md 新增义务（schedule-links 目录既有 LICENSE-upstream-doc-tools.txt 与 vendor/@deepseek-ai/dsh-util-time/LICENSE 由 P08-W01 登记随目录保留，本包零触碰）。
  - 复用锚（只读引用、非复制）：同插件既有创建路由 /scheduled-jobs/create（P08-W01 建）；既有 TextToJob 样式参照同文件 P08-W02（A0429）「文本解析建提醒」候选确认 UI 形状（textarea→候选→逐条确认）；壳侧薄转发写法照 ipc.ts 既有 `put('data-compliance:submit', proxy('POST', …))` 与 P08-W01 `schedule:status`/`schedule:task:run` 同款。
- **产品代码落点（本包新建/修改）**：
  - `plugins/dsh-engine/schedule-links/scheduled-jobs.js`（modify，共享文件按共享序 P08-W01→P10-W05→P14-W64；只追加文件末尾新导出，A0431 已建函数零改动）：追加纯函数 `prepareFromText(text, now)`（P14-W64 段，含 TASK_INTENT_RE/COURT_TERMS/AMBIGUOUS_TIME_RE/RELATIVE_DAYS/WEEKDAY_NAMES 五个模块级闭集常量）——本地字符串解析出 {candidates:[{title,dueAt|null,range,confidence}],ambiguities}；日期+时点都明确才给 dueAt（本地时区 ISO），歧义相对词/只有日期缺时点/含法院字样一律 dueAt=null 保待填并在 ambiguities 说明；纯闲聊（无任务意图词）与空文本返回空 candidates+说明；零写库/零建单/零网络外写（不碰 createScheduledJobsService 状态）。node --check exit 0；冒烟四类文本（明时间「下周三 10 点提醒我提交答辩」→周三 10 点本地/high、歧义「尽快」「月底前」→null/low、法院「法院通知 2026-12-20 9 点开庭」→null+法院说明、闲聊→空候选）实测通过。
  - `plugins/dsh-engine/schedule-links/index.js`（modify，共享文件按共享序 P08-W01→P10-W05→P07-W52→P08-W02→P13-W175→P14-W64；只动 import 行与 apply() 末尾追加一段）：①import 追加 prepareFromText；②apply() 在 /scheduled-jobs/session/admit 之后追加 apiRoute('/jobs/prepare-from-text', ['POST'])——入参 {text}，空 text 沿本文件 listScheduleTasks 具名中文降级文案形状抛 scheduleLinksError 400；调 prepareFromText(text, Date.now()) 返回 {ok,candidates,ambiguities}，只读不建单；确认建单走既有 /scheduled-jobs/create，本包不新增创建路由；本路由无 ctx.schedule 依赖。
  - `plugins/dsh-engine/schedule-links/client/schedule-client-source.js`（modify，共享文件按共享序 PREP-01→P04-W51→P08-W01→P07-W52→P08-W02→P13-W175→P14-W64；只追加本包组件+一处挂载点+一段 css，其他包组件零改动）：①新组件 TextToJobPanel（toLocalInput helper）——textarea→POST /jobs/prepare-from-text→可编辑候选（目标可编辑 input、时间待填 datetime-local 带 juscite-schedule-due-pending 高亮类、模型下拉复用既有 models 状态、工作区目录 input）→确认建单调既有 /scheduled-jobs/create（dueAt 有值建 {kind:'at',at}，待填建 {kind:'manual'}）→回执显示同一任务 ID 与下次运行（data-created-job-id）→onCreated 复用既有 load 刷新列表；确认前零自动提交（组件只调只读候选路由）；②ScheduledJobsTab return 的 header 之后追加挂载 h(TextToJobPanel,{models,onCreated:load})；③css 模板串末尾追加 .juscite-schedule-due-pending 高亮样式一行。
  - `plugins/dsh-engine/schedule-links/client/schedule-client.js`（构建生成物，不手改）：由 packaging/scripts/build-dsh-client.mjs 从 source 入口重建（exit=0），含 prepare-from-text 路由/创建动作/高亮类。
  - `plugins/dsh-engine/schedule-links/package.json`（确认，未改动）：files 数组已含 "scheduled-jobs.js" 与 "client"（整目录涵盖 client/schedule-client-source.js）；依赖零新增（A0431 的 vendored @deepseek-ai/dsh-util-time 与 ical.js/lunar-javascript/tsdav 保持不动）。
  - `shell-source/src/main/ipc.ts`（modify，共享文件按共享序 …P07-W51→P13-W175→P14-W64→…；只追加一段）：put 注册表追加 `put('claw:task:create-from-text', proxy('POST', '/v1/dsh/plugin-api/api/juscite-schedule-links/jobs/prepare-from-text'))`——此前 channels.ts 已声明、preload createClawTaskFromText 已包装而主进程无 handler 的活跃死调用接通；照 data-compliance:submit 同款 proxy 薄转发，壳侧零调度/消息算法。
  - `probes/absorb-P14.suite.mjs`（modify，共享文件按共享序 PREP-03→P14-W01→P14-W64→…）：末尾追加 P14-W64 段（只追加，不改别的包段）。
- **探针**：`probes/absorb-P14.suite.mjs` 末尾 P14-W64 段；跑法 `node probes/absorb-run.mjs P14 P14-W64`。断言面：纯函数四类文本（明时间候选字段完整+周三 10 点本地+3..9 天窗+high；歧义 dueAt=null/low/待填说明；法院字样日期明确也保待填+法院说明；纯闲聊空候选+说明）；rig 挂载候选路由合成请求（200/ok/候选、prepare 前后 list total 不变=零自动提交）；确认建单走既有 /scheduled-jobs/create（job_ 前缀 ID、nextRunAt=确认 at、get 同 ID 同 nextRunAt、list +1）；缺平台依赖显式文案（未 admit 手动运行 409「本机业务会话未接通」）；重启恢复（rig.reopen 后同 ID 与 nextRunAt 从同 owner 持久记录恢复）；ipc.ts 薄转发与 channels.ts 通道声明静态在位；client source/bundle 含「从文本建任务」入口、候选路由、既有创建动作、高亮类。实测 PASS（1/1）。

## docs/cases 包 P03-W10 redline 卡与 playbook 交互、红线应用、条款级追溯与合同 Track Changes AI 审查流水线（A0144 主项 + A0094/A0145/A0153/A0177/A0182/U0298/U0231 并入；2026-12-12；来源=ms-word-addin（Apache-2.0）+ legal-work-methods-ref（Apache-2.0）+ expert-catalog-ref（MIT）+ legal-rules-cn-ref legal-rules-cn-refHybridSystem（MIT）+ acl-matrix-ref（AGPL-3.0）+ workflow-schema-ref-workflows（Apache-2.0）六家各取一部分综合优化成一套；主审集中令 2026-12-10：登记集中本档，改过的原文件一律不加文件头来源声明，成品代码零污染；资产目录 SOURCE.md 与 LICENSE/NOTICE 照旧随目录保留）

- **来源登记（来源仓库、版本、原路径、目标路径、改了什么）**：
  - 来源版本锚（开工时实跑 `git rev-parse HEAD`）：ms-word-addin `0740ec39ffd1e1e1ef54088a11d157cf35aa541b`；legal-work-methods-ref `4a6c651889c97cc9140580363c73e0eb17379c2b`；legal-rules-cn-refHybridSystem `4c0ded904c5c63a15c5820ac5e2c9df8c522a596`；acl-matrix-ref `fdb81bc0e66b3a8cfbe4437eab07287b769def8a`；workflow-schema-ref-workflows `39a806580fc5dcfd5605e564a62a5dd98855f2ca`；juscite-expert-catalog-ref-261206-v3.0.6 无 .git（目录版本号 v3.0.6/261206 在档）。
  - ms-word-addin `src/office/redline.ts`（220 行，headWindow/tailWindow/anchorMatches/locateClauseRange/applyVerifiedRedline）→ `plugins/dsh-engine/docs/client/docs-client.js` P03-W10 段（applyRedline/headWindow/tailWindow/anchorMatches/locateClauseRangeLocal）。改了什么=Word.run/range 换现仓 OnlyOffice native 面（findRanges/serializeTrackChanges 同 W07/W08 已落地面）；anchorMatches 原 `[^a-z0-9]+` 归一把中文全剥成空串恒等（空串==空串假通过），按 A0182 卡修复为保 Unicode 字母数字（\p{L}\p{N}）且归一结果为空一律不通过；head/tail 只候选生成、最终整段复核交给 apply 通道（pinned 面无 expandTo，不伪造整段读回）；歧义/未找到/复核不通过三类具名 officeError，不选首项。
  - ms-word-addin `src/features/playbook/LadderCard.tsx`（123 行 Rung/LadderCard/priorityBadge）→ 同文件 P03-W10 段 `ladderCard(clause,{onInsert})`。改了什么=Badge/Button 换 h()+内联 tone 色；插入按钮接线改 onInsert 回调（DocsPage 接 richInsert，W08 执行器）；dealBreaker insertable=false 原语义保留（灰置不可插入）。
  - ms-word-addin `src/features/integration/SaveAsClause.tsx`（49 行 createClause 动作）→ `plugins/dsh-engine/docs/clauses.js`（new）+ docs-client.js `saveAsClauseCard`。改了什么=React UI 逻辑并入现有 DocsPage 卡区（不复制另编辑视图，A0144 卡）；服务端落 docx_clauses 表（同 docs DB，不新插件）；「deposit on accept」显式写入。
  - ms-word-addin `src/api/playbooks.ts`（180 行 addToPlaybook/clauseKey）→ `plugins/dsh-engine/cases/playbooks.js`（new）+ `plugins/dsh-engine/docs/clauses.js` clauseKeyBase/clauseKeyOf。改了什么=learning/apply 单条 non-destructive 追加语义保留（不整表 PUT）；clauseKey 原 `[^a-z0-9]+` 归一把中文条款全折成 "clause" 互相碰撞，按 A0153 卡修复为保留中文（\p{Script=Han}）并加 -N 序号唯一化；appendToPlaybook 传编辑后最终文本（edited），不传 active 旧建议（A0144 差异）；cases 侧自建 case_playbooks 表（cases 原无 playbook 存储），未给 playbookId 落固定默认簿（幂等按簿累计）。
  - ms-word-addin `src/features/review/RedlineCard.tsx`（761 行，edit-before-apply/反馈/accepted 语义）→ docs-client.js card() 改造（P03-W10 段）。改了什么=卡清分「已应用待审阅」（建议经 docx_edit 写入、原生修订仍待决）与「已接受（原生）」（asc_AcceptChanges 完成）两态（A0144 卡：accepted≠原生已接受）；卡内建议 textarea 可编辑（编辑后应用用编辑后文本）；逐条重生成只更新本卡草稿（redlineEdits 按 proposalId 分键，重生成不覆盖律师编辑）；👍/👎 只质量反馈与接受/拒绝独立（失败置 unsaved 显示未保存不假 noted）；内部备注输入落 cases 面。
  - legal-work-methods-ref `commercial-legal/skills/amendment-history/SKILL.md`（298 行双模式方法全文）→ `packaging/assets-src/skills/contract_review_playbook/references/amendment-history.md`（new，逐字复制 298 行）+ 同目录 `LICENSE.txt`（=legal-work-methods-ref 仓根 Apache-2.0 LICENSE 全文，原目录无许可文件，按许可证义务第 1 条复制）+ `SOURCE.md`（new）。改了什么=只改工具名与宿主路径引用：/commercial-legal:amendment-history→/skill:amendment-history、~/.claude/plugins/config/legal-work-methods-ref/...→juscite 工作台对应面、vendor-agreement-review/stakeholder-summary 路由→juscite 对应承接面；INH-15 排序未知/冲突并列规则在原文档（Step 1 ordering rules）随全文保留；方法指令保持为参考文本，不视为已执行自动化。
  - expert-catalog-ref `runtime/app/resources/product-skills/imported/ai-lawyer-contract-review/data/` 4 个当前版本 CSV（clause_standards 29 行/contract_types 37 行/review_checklists 71 行/risk_templates 164 行；backup/_new 变体不搬）→ `packaging/assets-src/skills/contract-review/references/`（零改动复制）+ `SOURCE.md`（new）。改了什么=零改动。review_checklists.csv 含 PIPL 数据跨境检查行（宏观-交易类型/交易程序），即施工单所写「PIPL 清单」实际落点；施工单原文「stale-rules-ref与legal-rules-cn-ref原仓资产」经实查两仓均无 CSV/PIPL 独立文件（stale-rules-ref仓无 *.csv、legal-rules-cn-ref仓 grep PIPL/个人信息零命中），按实取 expert-catalog-ref。
  - legal-rules-cn-ref legal-rules-cn-refHybridSystem `backend/apps/contract_review/services/review/`（review_service.py/contract_reviewer.py/typo_checker.py）与 expert-catalog-ref sanguan_analysis.py/contract_analyzer.py：方法语义引用（20 段批处理、批失败 partial 可重跑不重复计费段、意见格式错按失败、C/D 立场与 Light/Standard/Full 尺度、PIPL/三观维度）→ `plugins/dsh-engine/docs/contract-reviews.js`（new）。改了什么=非逐字复制：按语义用 JS 重新实现任务/批状态机（docx_contract_reviews + docx_contract_review_batches 两表；REVIEW_BATCH_PARAGRAPHS=20 常数）；批执行器 executeBatch 由挂载方注入（现 Pi 通道），本文件零模型调用（不引第二模型）；锚定逻辑仅复用现 docx.js applyDocxEdits（Prism docxTrackedChangeResolution 的已修版本经 W04 落地，本包不复制第二份——A0177 卡「Prism 锚定逻辑仅复用现已修版本」）。
  - workflow-schema-ref-workflows `assistant-workflows/contract-markup/SKILL.md`：原则引用（清洁稿是派生副本、对方旧修订不被隐式接受、内部策略不进对外件）→ contract-reviews.js exportReviewSet 的 derivedCopyNote 字段与 SKILL.md「输出纪律」节。改了什么=原则转写为服务端返回字段说明文本与资产文档节，非代码复制。
  - legal-work-methods-ref A0145（agentic clause fix 六阶段+approval gate）：方法节追加到 `packaging/assets-src/skills/docx_clause_fix/SKILL.md`（P03-W07 骨架的占位节替换为「六阶段方法」节：plan→draft→validate→repair→critique→gate、ClauseFixRequest/Outcome 输出契约、noChangeNeeded 强制 after===before 不调 docx_edit、approval gate 在 Host 侧、取消不落文件、阶段失败保留缺口说明）。
- **产品代码落点（本包新建/修改）**：
  - `plugins/dsh-engine/docs/clauses.js`（new，独占）：createClausesService({db})——docx_clauses 表+唯一索引、create/list/update（update 保来源 ID/版）、appendRung（SAVEPOINT 手工事务，node:sqlite 无 .transaction()；同文本同优先级幂等跳过；批量全量落或全量回滚不半保存；dealBreaker 可沉淀为展示位）、clauseKeyOf 中文唯一化（保留中文+序号）。node --check exit 0。
  - `plugins/dsh-engine/cases/playbooks.js`（new，独占）：createPlaybooksService({db})——case_playbooks 表、ensure（未给 playbookId 落固定默认簿 playbook_default_team）、appendToPlaybook（SAVEPOINT；同 clauseId 同文本幂等；edited 必填=编辑后最终文本；source 带来源文书 ID/版）。node --check exit 0。
  - `plugins/dsh-engine/docs/contract-reviews.js`（new，独占）：createDocContractReviews({db,docs,docx})——runReview（20 段切分 20/20/4、立场 C/D 与 Light/Standard/Full 闭集、checks 数组、text_only 文书回退 doc_versions/documents.content 读段）、resume（只跑非 completed 批不重复计费段；failed 批任务 partial）、acceptProposal/acceptProposals（await docx.edit 真实引擎逐条定位接受，context 冻结区分重复原文；expectedRevision CAS 两层：注入面 revision 与引擎 expected_revision）、exportReviewSet（同 revision 成套：意见书含 skippedInOpinion、edits 清单、五列数据、派生副本声明）。node --check exit 0。
  - `plugins/dsh-engine/docs/contract-history.js`（new，独占）：createContractHistoryService({db,docs})——buildAmendmentInput（显式日期排序；同日无先后证明 orderConflicts 并列「不自动断最后一份控制」；无日期按输入顺序标 input_order 待人工复核，不按 mtime 推顺位；文本来源 doc_versions 快照→documents.content 现行行）、indexTrace（双模式：summary 全量盘点 counts+unchangedCovered+skippedUnchanged；provision trace 只列触及条款的修订，每处 before/after 双引带 file/revision/paragraph 逐字可定位；watch.revive_deleted_provision 检测试改已删除条款；controlling 同日冲突标未知）。node --check exit 0。
  - `plugins/dsh-engine/docs/client/docs-client.js`（modify，共享文件按共享序 …P03-W09→P03-W10 位次；只追加本包函数与改 card()，不动别的包组件）：①模块级 applyRedline 族（WORD_SEARCH_LIMIT 复用 A0132 同值常数）+ladderCard+导出（applyRedline/headWindow/tailWindow/anchorMatches/locateClauseRangeLocal/ladderCard）；②DocsPage 状态（redlineEdits/redlineFeedback/cardNote/clauseSaved/ladderBusy）与动作组（applyProposalRedline 经 onAskAgent 发 docx_edit 指令、regenProposal 分键重生成、locateProposalText 走 findRanges、saveAsClauseCard 存条款+显式追加 playbook、sendCardFeedback/saveCardNote 失败置 unsaved、insertRung 选区锚 richInsert）；③card() 改造：data-card-state 两态标签、建议 textarea（data-proposal-edit）、内部备注+👍/👎（data-card-note/feedback-like/dislike）、定位/改后应用/重生成/存为条款按钮（data-card-*）、clauseSaved 回执带显式追加 playbook 按钮（data-clause-append-playbook）。构建后产物含全部标记。
  - `plugins/dsh-engine/docs/index.js`（modify，共享文件按共享序 …P03-W09→P03-W10 位次；import 区追加+P03-W09 变更请求流挂载行后追加）：import clauses/contract-reviews/contract-history 三新文件与 businessRequest（docs/playbooks.js 已有纯运输段，DSH-REAL-01 不复制 leads 业务）；apply 内三服务挂载+7 条 apiRoute（/clauses/create、/clauses GET、/clauses/update、/clauses/rung、/clauses/append-playbook（读条款后经 businessRequest 转投 cases 面实际追加——playbook 主档在 cases 域）、/contract-history/input、/contract-history/trace）。node --check exit 0。
  - `plugins/dsh-engine/docs/package.json`（modify，共享文件按共享序 P03-W10 位次）：files 数组追加 "clauses.js"/"contract-reviews.js"/"contract-history.js"。
  - `plugins/dsh-engine/cases/contract-reviews.js`（modify，共享文件按共享序；只追加不改正既有行）：①建表 contract_review_notes（review_id/proposal_id/kind/rating/note/created_at）；②三条 exact 路由经 ctx.connection.fetch.register 注册施工单精确路径 /api/juscite-cases/contract-reviews/{feedback,internal-note,append-playbook}（mountNonlit 的 route() 样板带 /nonlit 前缀，与施工单 exact 路径不符，故照其 register 实现体新写 exactRoute helper；DSH-REAL-01 fetch 只有 register）；③createPlaybooksService({db}) 接线 append-playbook。feedback 只写反馈行（dislike 不自动 reject 原件零处置副作用）；写库失败传播真实错误（客户端显示未保存不假 noted）。
  - `packaging/assets-src/skills/contract-review/SKILL.md`（modify）：追加「Track Changes 流水线」节（20 段切分规则/立场 C/D 与尺度 schema/PIPL 与三观检查项/references 规则 CSV 引用/输出纪律），原审查章节一字未动。
  - `packaging/assets-src/skills/docx_clause_fix/SKILL.md`（modify）：P03-W07 骨架的「六阶段方法」占位节替换为正式节（六阶段说明/输出契约 JSON/noChangeNeeded 保原文/approval gate 在 Host 侧/取消不落文件）。
  - `packaging/assets-src/skills/contract_review_playbook/`（new 资产目录）：references/amendment-history.md + LICENSE.txt（Apache-2.0 全文）+ SOURCE.md。
  - `packaging/assets-src/skills/contract-review/references/`（new）：4 个规则 CSV + 目录 SOURCE.md（SKILL.md/skill.json 既有）。
  - `plugins/dsh-engine/docs/client/index.js`（构建生成物，不手改）：build-dsh-client.mjs 重建（exit=0），含 applyRedline 族/ladderCard/卡片标记。
  - `probes/absorb-P03.suite.mjs`（modify，共享文件按共享序 …P03-W09→P03-W10 位次）：末尾追加 P03-W10 段（只追加，不改别的包段）。
- **探针**：`probes/absorb-P03.suite.mjs` 末尾 P03-W10 段；跑法 `node probes/absorb-run.mjs P03 P03-W10`。断言面：动作 1 改写建议应用两处 100→200 各自独立定位（context（一）（二））、原生修订待决可枚举、条款保存/playbook 追加同一最终文本（200）+来源版本、playbook 幂等（第二次 appended=0）、真 accept 后 w:id 固化；动作 2 anchorMatches 三断言（中文一汉字之差 false/空串两侧 false/英文归一 true）+headWindow≤255、错误 headtail 具名拒绝且 apply 通道零调用、正确段落经真实 docx_edit 写独立修订并可单独 reject 还原、baseline 变更旧 expected_revision CAS 409 拒绝且版本不变；动作 3 中文两条款 clauseKey 不碰撞、rung 两梯级一次追加/重复点击幂等跳过/空文本批量 400 且第一条不落库（不半保存）、dealBreaker 沉淀与 ladderCard 渲染灰置（data-rung-insertable=0/1）；动作 4 feedback like/dislike 保存、缺 rating 400（未保存不假 noted）、internal-note 保存与空备注 400；动作 5 四文件输入组装同日 orderConflicts 并列不自动断控制、provision trace 双引逐字可定位（quote 在原文档命中+file/paragraph）、第二份未改目标条款 trace 跳过但 summary counts.unchanged>0+unchangedCovered、第三份试改已删除条款 watch.revive_deleted_provision；动作 6 注入驱动 reviews 服务：44 段 20/20/4 三批、一批失败 partial+意见保留、重跑只跑未完成批（batchRuns 差=1）、格式错按失败计、立场/尺度闭集、重复锚两条建议独立接受（真实引擎写修订+真实文书升版）、baseline 变更旧 expectedRevision 拒绝、同 revision 成套导出（skippedInOpinion=1+edits+派生副本声明）、批量实际成功 1/失败 1 数量可见；动作 7 客户端源/构建产物标记（两态标签/编辑分键/反馈未保存/重生成不覆盖律师编辑等 13 项）+四新文件 node --check。实测 PASS（node probes/absorb-run.mjs P03 P03-W10 → PASS P03-W10，ABSORB P03 1/1）。
- **施工单外的必要接线小事（执行规矩第 2 条）**：cases 面 append-playbook 路由（A0153「保存红线…追加 playbook」的客户端动作落点；施工单 cases/contract-reviews.js 条目只列 feedback/internal-note 两条，但无本路由则「保存一条为条款并追加 playbook」验收跑不通；照 mountNonlit register 样板同函数内追加）；clauses.js appendRung 与 cases/playbooks.js 的 SAVEPOINT 手工事务（node:sqlite DatabaseSync 无 .transaction()，cases 域 BEGIN/COMMIT 手工惯例同语义）；contract-history.js 读文本顺序 doc_versions 快照→documents.content 现行行（createDocument 只写现行行，doc_versions 是 updateDocument 前状态快照，经探针 409 实测发现）；contract-reviews.js readParagraphs 的 text_only 文书回退（docx.read 无字节文书抛错，按行切 doc_versions/documents.content）。
- **剩余缺项**：①审查回合真实 Pi 通道接线（runReview 的 execute 注入器由 W11 流水线任务面挂载——本包按备注节「W11 只加流水线任务面」未占名，探针以合成执行器驱动全状态机）；②deliveries.exportReviewSet（P03-W52 交付面）接线后替换内置成套组装（现 exportReviewSet 内置同 revision 成套已可验收）；③Electron/EXE 端到端与真实 boot 链装载界面打开（A0144/A0145/A0153/A0177 验收第 3-5 条；无桌面应用环境，按第 7 步 c 记 not_run 进集成验收待办）；④PDF/DOCX/TXT/扫描图四格式真实导入演练与 OCR（依赖真实解析管线与扫描件，合成材料覆盖不了，集成验收待办）；⑤INH-15 文献断言的成品 DOCX/XLSX 产物（合同变更总览.docx/条款演变与履行影响表.xlsx——属主审文献增补验收线，探针覆盖其数据层断言）。
  - `plugins/dsh-engine/cases/index.js`（modify，共享文件按共享序 P04-W04 位次，只加两行）：import 区加 `import { mountPlaybooks } from './playbooks.js'`；apply() 里 `const nonlit` 之后、`p04w03MountContractIntakes` 之后 `mountContractReviews` 之前加 `mountPlaybooks(ctx, nonlit, registry.cases)`（同一 db 实例）。
  - `plugins/dsh-engine/cases/package.json`（modify，共享文件按共享序 P04-W04 位次）：files 数组 "contracts.js" 后加 "playbooks.js"（upstream/ 已在 files 随包）。
  - `plugins/dsh-engine/cases/contract-reviews.js`（modify，共享文件按共享序 P04-W01→P04-W02→P04-W03→P04-W52→P03-W10→P04-W04；既有行为除点名扩展外零改动）：①import 加 validateFit/toFitPositions；②/reviews/create 校验 input.playbookId 存在后把 {playbookId,playbookRevision} 冻结进 routing_json、事务内 `UPDATE playbooks SET bound_cases=bound_cases+1`；③promptFor 在 profile/客户规则段之后（DPA 方向块后、routing 已定义处）按 routing.playbookId 注入「本审查同步输出 playbook fit 判定：…within_standard/acceptable/fallback_used/not_addressed 与逐字 quote」指令与 ladder 上下文（toFitPositions+rungId 清单），playbook 已删除时明示不可判不冒充；④execute completed 分支把 payload.fits 暂存进程 Map fitPayloads（同 draftSessions 进程内传递惯例）；⑤worker 完成轮收尾（status='completed' 分支）routing_json.playbookId 存在时经 validateFit 同规则校验后写 playbook_fits（缺条款结果整批拒写、伪引文 quote 置空标 unanchored；校验失败不回滚审查意见、audit 'nonlit.review.fit.rejected' 具名留档）。node --check exit 0。
  - `plugins/dsh-engine/cases/client/cases-client-source.js`（modify，共享文件按共享序 P04-W04 位次；其他包组件零改动）：①NonlitApplication 加「立场规则库」tab（pbView 切换，data-playbooks-tab）渲染新组件 PlaybookLibraryPanel（data-playbook-library）：库列表（name/类型/法域/侧别/rev/builtin 徽标/在用计数；内置行只「查看」「另存为副本」，副本可编辑正文/删除）；rung 编辑器（按条款分组梯级列表 标准→fallback1..N→底线、加梯级表单 level/text/when/floor/rationale、8000 字前端先拦、409 提示刷新）；「从当前文档提取」三步（documentId+revision→预览表逐条可编辑/删除/改 clauseKey→命名+类型/法域/侧别确认保存；取消无任何落库）；fit 报告页（groupByVerdict 四态分组、verdict 徽标+quote、unanchored 灰标、法域/侧别不匹配固定提示行「不自动插入 Delaware/EW 或 GBP 数值，也不自动接受底线」、「在原文定位」链接有 anchor 时显示、点击提示待接——P03-W07 docs 侧 quote 定位入口经 grep 无，按施工单降级条款执行）；偏差与提案页（选 playbook+窗口跑复盘、偏差表 basis 输入框/one-off 勾选逐条保存、检查提案列 pending、supporting ids 可展开、Accept 带 editedChange 编辑文本/Reject/Defer、拒绝后提示「仅新样本再达标才重提」）；②ContractReviewApplication 判边区加「立场规则」下拉（GET /playbooks/list，可空，提交随创建请求冻结 playbookId）。
  - `plugins/dsh-engine/cases/client/cases-client.js`（构建生成物）：`node packaging/scripts/build-dsh-client.mjs plugins/dsh-engine/cases/client/cases-client-source.js @juscite/dsh-cases/client plugins/dsh-engine/cases/client/cases-client.js`（退出码 0；同插件本批次构建一次）。
  - `probes/absorb-P04.suite.mjs`（modify，共享文件按共享序 P04-W04 位次）：末尾追加 P04-W04 段（只追加不改别的包段；absorbRig({plugins:['cases','docs']}) 隔离资料根 + extra fake turn transport（提取/fit/复盘/审查四类脚本路由，零模型 API；fit/debrief/审查收尾走真实 businessRequest 回环链））。
- **探针**：`probes/absorb-P04.suite.mjs` 末尾 P04-W04 段；跑法 `node probes/absorb-run.mjs P04 P04-W04`（实测 PASS，ABSORB P04 1/1，日志 probes/out/p04w04-run.log）。断言面：组A 导入幂等（五套 builtin=5）+五套可查（frontmatter 署名 last-reviewed/body_md 不丢、rules_json[0].provenance.version、preferred/fallback/when/floor/rationale 字段齐全、rungs level 0/1/-1）；组B NDA 副本删 Residual knowledge（preferred 无 replacement 的 residuals 条款）不解析失败不丢字；组C builtin 直接改 400（message 内置规则只读）、builtin delete 400；组D rung CAS（中文条款A 加 rung 其他条款不变、旧 revision 409 'playbook_revision_conflict' 不覆盖、同事务第二条超 8000 字 400 第一条不落）；组E 提取状态机（预览不落库、abort 取消无落库、保存仅一条新库 rev1 provenance.source='extraction'、0 候选无记录、同文件不同 revision 可区分 draftKey）；组F fit 五回放（四态映射、伪引文 quote 置空 unanchored、重复同句 unanchored、越界 rungId 清空 rungIndex=-1、缺结果 400 整批拒绝、中国法样本无 Delaware/GBP 注入）；组G 审查 fit 链（playbookId 冻结 routing_json、bound_cases+1、绑定在用 delete 400、promptFor 注入指令与梯级、审查完成收尾写 playbook_fits 逐字锚定、缺结果审查不写+audit fit_rejected）；组H 复盘与提案（分母=5 含 2 份 executed 待核不算已签、clauseA 5 同向+3 反向落库 basis=not_provided、annotate one-off/basis、scan 出 revise（supporting 5 ids、one-off 排除）+clarify、accept 带编辑同 CAS 写新版本、第二 accept 409 superseded 不覆盖第一、reject 不改策略、再扫不重提、重复 run reused 不复制、纯函数三判 revise/clarify/flag_for_discussion+拒绝后无新样本）；组I rig.reopen 重启恢复（runs/proposals 持久、builtin 重挂载仍 5、accept 版本持久）；组J 构建产物标记（esbuild ascii 转义感知）。
- **施工单外的必要接线小事（执行规矩第 2 条）**：GET /playbooks/fits、GET /playbooks/runs、GET /playbooks/deviations、GET /playbooks/proposals 四条只读面（偏差页/提案按钮/重启恢复验收与客户端展示需要读面，施工单只列了 12 条写面+item/list；照 nonlit route 样板追加）；审计事件挂 business.appendAudit（registry.cases 实例，mountPlaybooks 第三参）。
- **剩余缺项**：①fit「在原文定位」跳转：P03-W07 docs 侧 quote 定位入口经 grep（quote-locate/原文定位/juscite:locate 等）无命中，按施工单「未就绪时该链接显示但点击提示待接，不阻断 fit 落库」降级执行，链接已显示、点击提示待接；②Electron/EXE 端到端与真实 boot 链装载、桌面界面实际打开（验收动作 1-8 的 UI 探针部分；无桌面应用环境，按第 7 步 c 记 not_run 进集成验收待办）；③真实模型回合（extract/fit/debrief 的 Pi 回合在探针中以 fake turn transport 走真实 businessRequest 回环链路，按「只用合成材料，不用任何真实模型」执行，未装真实模型）。

## legal 包 P05-W01 法条核验与文书内法规引用核查：五步管线+四态+沉淀、引用抽取三扩、外部条文回查 callTool 注入、三态核验叶子、效力状态归一（A0311 主项 + A0299/A0304/A1029/C019/G042/K0399 并入，K0262/K0550 随包验收；2026-12-12；来源=upstream-doc-ref（无许可文件，未授予复制权；业主 2026-12-08 已定取复制原件、条款照记，对外发布前由业主掌握）单家取材，按业主 2026-12-08 取材方式原件照搬后做施工单点名的适配；主审集中令 2026-12-10：登记集中本档，改过的原文件一律不加文件头来源声明，成品代码零污染；资产目录 SOURCE.md 与 LICENSE/NOTICE 照旧随目录保留——本包未新建资产目录，零随包资产）
- **来源登记（来源仓库、版本、原路径、目标路径、改了什么）**：
  - 来源版本锚：upstream-doc-ref（拆解日期 2026-12-05；无 .git，版本=目录版本 v1.3.7/261205 在档；00-交付说明.md 记输入包 doc-practice-ref-1.3.7-setup.exe SHA-256=bca3178669fedd9056e19bc603ab9d59147e19da1a1d35fb3b3324aac6489953、基线锚 pristine-tree-snapshot/；全树无 LICENSE/NOTICE/AUTHORS 文件=未授予复制权，已按 NONE 口径照记）。
  - doc-practice-ref `source/out-tests/main/law/verify/lawVerificationService.shared.js`（613 行整文件）→ `plugins/dsh-engine/legal/verify/lawVerificationService.shared.js`。改了什么=①原对法源模块的 import（lawLibrarySearch/verifyJudge/pkulawRefine/yuandianLawRefine）全部改注入：法源端口 { search, getArticle, getByWJBS }（原 searchLaws/lookupHitDisplay 端口名承接）、citationGate（sources.normalizeEffectiveStatus，供 resolveFromLocal 沉淀行效力独立判定）、externalVerify 自带 refineFromPkulaw/refineFromYuandian 适配器（原静态 import 改端口成员）；judgeCitation 判定内核随迁本文件（目标表点名函数；verifyJudge.shared.js 不单独成档，四态判定唯一实现点，逻辑逐行同源）。②A0311 两改：resolveFromLocal 沉淀分支 effectiveStatus 不再取 cached.verificationStatus（核验结论≠效力标签），改读 sourcePayload 实际效力字段并经注入 citationGate 以 task.asOf 独立判定（effectiveGate 证据随行）；reverify 模式新增 task.refreshSource=true 真刷新当前源选项（verified/not_found 不再永久短路旧版）。③具名原因：search/lookup unavailable、预算前后耗尽、子条取不到、外部适配器缺失八处降级路径全部带具名 limitationNote（原部分为空串），getArticle 端口 unavailable 的回查侧原始原因（如「外部法规数据源回查超时」）穿透不换泛化文案。④子条防护（步骤5）：引用含「之N」时走注入 getByWJBS 精确条号端点，取不到完整子条正文即 unverified（主条片段不冒子条）。⑤任务契约扩展：task 增 asOf（YYYYMMDD，YYYY-MM-DD 折叠，非法 fail-closed）/documentId/revision/sourceIdentity/refreshSource，行与推送体随行；VerificationQueue.key 改全键段 join（caseId::generatedResultId::documentId::revision::sourceIdentity::asOf），enqueue 合并语义原样（运行中触发=串行按最新文本重跑，不并行）。⑥行/推送体增 source（flk=法源现查/local=本地复用）与 limitationNote 随行（外部失败不拿本地掩盖的可见面）；extractLawReferences 新返回形状 { references, unsupportedFormats } 承接。原 30 次预算、每法一次 search、每引用一次 lookup、四态术语、VerificationQueue 串行 drain、buildStatusPayload 四态计数全部原样保留。
  - doc-practice-ref `source/out-tests/main/law/verify/lawReferenceExtractor.shared.js`（73 行）→ `plugins/dsh-engine/legal/verify/lawReferenceExtractor.shared.js`。改了什么=①归一化依赖改消费本插件 `../article-lookup.js`（normalizeLawName/normalizeArticleNo/buildLawArticleSourceId 单点）；②原正则族上扩三条解析不改匹配顺序：字符类扩全角数字 ０-９（第１２条）、条号后可选捕获款/项层级段（第X款/第X项，group3）、之N 全角同收；主数字数字路径判定前 NFKC 折叠全角（原文 raw 不动）；③结果结构化字段扩展：每条保 { raw 原文, lawName/lawKey 法名, articleNo/articleIndex/subArticle/paragraph 条号结构化 claim, sourceId, anchor span }（原文与 claim 分开；lawKey=管线键、lawName=归一法名同值双名）；④返回改 { references, unsupportedFormats }：无《》裸条号独立扫描（不与成对引用 span 重叠者）列 unsupported_formats 带 span，不当全稿无引用不计已核分母；强制《》成对的拒绝规则、不去重、锚点语义全部原样。
  - doc-practice-ref `source/out-tests/main/services/ai-assistant/tools/lawSearchExternal.shared.js`（590 行）+ `source/out-tests/main/law/library/lawReferenceNormalizer.shared.js`（64 行）+ 同仓 lawLibrarySearch.shared.js 的 normalizeLawName/normalizeArticleNo 两纯函数 + pkulawRefine.shared.js 的 normalizeMcpRaw（六函数依赖链随迁）→ 合成 `plugins/dsh-engine/legal/article-lookup.js`。改了什么=①六导出函数（resolveExternalArticleLookup/createArticleLookupCache/parseExternalSearchResult/pickModeBinding/candidateBindingsForMode/buildExternalSearchInput）函数体照搬，含其内部纯助手（元典/法宝容器定位、复合文本拆解、日期二态归一、中文条号转数、withTimeout 等）；②外部运输改注入：原 deps.getEndpointToolsForRouting+tool.call 改 deps.listEndpointTools(endpointId)（index.js 经 GET /v1/runtime/mcp/catalog 解析）+ deps.callTool(sourceId, toolName, args, signal)（index.js 照 cases/leads.js businessRequest 纯运输段改造，POST /v1/runtime/mcp/call；toolName 经目录并段解析为目录 toolId；threadId 沿 DshToolExec 透传=actor/turn 上下文；审批由该路由既有闸一次）；本文件零 HTTP；③缓存键扩身份：原 `source|query.sourceId` 改 `source|endpointId|toolName|sourceVersion|as_of|query.sourceId`，失败与未收录不缓存原样，成功快照加 collectedAt 采集时点；④withTimeout 只停止等待原样，真实中断沿注入 signal 进 callTool；⑤LAW_SEARCH_ENDPOINT_POOL 不 import 原仓 dataSources，按承接候选闭集端点 id 集合具名本文件；⑥合成 lawReferenceNormalizer 的 buildLawArticleSourceId/parseLawArticleSourceId/LAW_ARTICLE_SOURCE_ID_PREFIX（extractor 与条文归一共同消费）+ 新补 lawArticleKey（跨中文/阿拉伯/全角/子条形态可比较键：主条 i:N、子条 i:N-s:M 互不混同，不可解析 t:NFKC 原串不猜）。
  - 新写（非复制，施工单第 4 步）`plugins/dsh-engine/legal/citation-verify.js`：G042 三态叶子。verifyCitation(ref, {lookup, search})——ok 只给精确命中（带正文/版本/源链接/gate）、needs_review（缺条/重名/版本歧义）与 not_found/unverified 由注入 lookup 结果如实映射（具名 code/reason 随行）、纯关键词 search 结果只标 candidate 永不 ok、无可解析入参 unverified 具名；verifyBatch 逐条增量，signal 中断保分母（已完成真实结果原样+未核 unverified 占位，返回 {results, verifiedCount, pendingCount, cancelled}）。corpus.lookup/search 全注入，零语料库。
  - 新写（非复制，施工单第 4 步）`plugins/dsh-engine/legal/sources.js`：K0399 normalizeEffectiveStatus(row, asOf) 纯函数——缺状态列 UNKNOWN；未生效且 asOf 早于施行日 not_yet_effective；废止/修订且 asOf 落历史区间 { status:'historical', asOfVersion, warning }（保旧正文带警告，窗口不可定仍 UNKNOWN fail-closed）；现行态 asOf 决定适用；同标题不同版本逐行各自返回。词表闭集与镜像 EFFECT_CODES/SUPERSEDED_CODES 同义面；不复制第二套时点闸（工具出口效力闸仍是 law-reader citationGateFromRow=主仓 law-library.ts 同源转写件，本函数只做行级归一供 lawVerificationService 注入）。
  - doc-practice-ref verifyJudge.shared.js（108 行）的 judgeCitation 判定内核随迁 lawVerificationService.shared.js 内（见上，不单独成档）。
- **产品代码落点（本包新建/修改）**：
  - `plugins/dsh-engine/legal/verify/lawVerificationService.shared.js`（new，独占）：见上。node --check exit 0。
  - `plugins/dsh-engine/legal/verify/lawReferenceExtractor.shared.js`（new，独占）：见上。node --check exit 0。
  - `plugins/dsh-engine/legal/article-lookup.js`（new，独占）：见上。node --check exit 0。
  - `plugins/dsh-engine/legal/citation-verify.js`（new，独占）：见上。node --check exit 0。
  - `plugins/dsh-engine/legal/sources.js`（new，独占）：见上。node --check exit 0。
  - `plugins/dsh-engine/legal/index.js`（modify，共享文件按共享序 P05-W61→P02-W16→P03-W51→P05-W01 位次；只加本包挂载，别包改动零接触）：apply 内 mountReferenceMaterials 调用后新增内部函数 mountStatuteVerification(ctx)——callTool 纯运输段（loopback+cookie/bearer+threadId 沿 exec 透传+具名错误同形 lawError，审批走 mcp/call 路由既有闸一次）；listEndpointTools/pickAvailableBinding（catalog 并段解析，目录不可达=具名失败非 inactive 不落镜像）；buildPorts（A0311 注入口：外部已启用走外部、失败/超时 0 本地 fallback、仅全池 inactive 走镜像 getArticle；search 外部优先同口径；getByWJBS=镜像精确条号读取；citationGate=sources.normalizeEffectiveStatus；readExisting/readCachedArticle=进程内状态/沉淀 Map，沉淀门=verified+flk+快照非空+逻辑键非空只存源快照与元数据）；resolveStatuteRef（A0304 共享判定：wjbs 直读、searchLaws pageSize100 未穷尽 needs_review 不拿 top100 假称唯一、穷尽后精确法名候选、asOf 下唯一 ALLOWED 才取版返文、多版只返候选元数据、零候选 not_found_in_source 不判虚构、载体空 carrier_missing、旧版 wjbs 可回读签注仍取 as_of 闸）；外部回查超时 JUSCITE_LAW_LOOKUP_TIMEOUT_MS 可调（下限 1s，缺省 ARTICLE_LOOKUP_TIMEOUT_MS=30s）；注册五工具 statute_lookup（auto）/statute_verify（on-request）/statute_check_document（on-request；输入 documentId+revision+可选 asOf+可选 text 隔离面，text 缺省走现 /api/juscite-docs/documents/get 读面，取不到具名失败不编造）/citation_verify（auto）/citation_verify_batch（on-request，refs≤50）；GET /api/juscite-legal/statute-checks?id= 报告读取路由（requestBody:'buffered'，形状照 mountReferenceMaterials；exact 路由表无参数段故 id 走 query——laws/documents 同款记法）；报告 JSON 落 <JUSCITE_DATA_DIR>/legal/statute-checks/<id>.json（数据目录缺失具名失败）。node --check exit 0。
  - `plugins/dsh-engine/legal/package.json`（modify，共享文件按共享序 P05-W01 位次）：files 数组追加 verify/ 两件与 article-lookup.js/citation-verify.js/sources.js；description 补法条核验面一句。其余字段不动。
  - `plugins/dsh-engine/docs/client/index.js`（构建生成物，不手改）：按照做清单第 6 步重建（docs-client.js 源本包零改动，重建产物等值）；`plugins/dsh-engine/legal/client/index.js` 同批构建一次（build-dsh-client.mjs，exit 0，cssInlined=true；legal 客户端源本包零改动）。
  - `probes/absorb-P05.suite.mjs`（modify，共享文件按共享序）：末尾追加 P05-W01 段（只追加，不改别的包段）。
- **探针**：`probes/absorb-P05.suite.mjs` 末尾 P05-W01 段；跑法 `node probes/absorb-run.mjs P05 P05-W01`（实测 PASS，ABSORB P05 1/1）。断言面：A 段纯函数面——extractor 六处引用 span 逐条回原文、中文/阿拉伯/全角/之N/款项各自解析且子条与主条 sourceId 异键、裸条号 unsupported_formats、无《》不入池；服务矩阵（EMPTY_DRAFT/REFINE 每法一搜每引一查/CACHE_HIT 0 外呼+A0311 cached.verificationStatus 不冒 effectiveStatus 经 citationGate(asOf) 独立判 historical/BUDGET 31 条第 30、31 具名超限/REVERIFIED_RESAVE 短路+refreshSource 真刷新/CROSS_CASE 任务键跨案隔离/幂等队列运行中合并不并行取最新文本/子条 getByWJBS not_found 即未核实具名）；K0399 sources 四支与同标题双版本各自返回；G042 ok/needs_review/not_found/unverified/candidate 五态映射+批量取消保分母（2 真+3 占位+pendingCount=3）。B 段真实 DSH 挂载工具面（合成镜像：甲法 2017 已修改（替代时点 20260601）/2026 有效双版本、乙法 101 条同名候选、孤法元数据无载体；外部 stub 六态 off/ok/timeout/401/broken/notfound/down 全在探针内合成零外网）——statute_lookup：双版本未指定 needs_review 无正文候选并列、asOf=20260601 唯一取 2026 版且行序调换（第二 rig 镜像反转）结果不变、旧版 wjbs 回读 BLOCKED/SUPERSEDED 不伪称现行、101 候选未穷尽 needs_review、唯一 WJBS ok、零候选 not_found、载体空 carrier_missing；statute_check_document：七处成对引用 span 逐条回原文、verified 带 as_of 签注与 sourceRef、子条缺条 needs_review、乙法未穷尽、孤法 UNKNOWN/carrier_missing 不判虚构、裸条号 unsupported 不计已核、零引用稿只报未提取不全绿、报告落盘+rig.reopen 重启后同 id 重开逐条 span 定位；statute_verify：镜像链 verified+子条未核实，外部链 ok 首查 1 次外呼→同键二次零外呼（沉淀缓存 local 标记可见）、超时/401/结构异常具名 unverified 且 0 本地 fallback、not_found 未收录返回空、断开（down）重试真出外呼失败不缓存可重试、全池 inactive 走镜像；citation_verify/citation_verify_batch 工具面三态与批量增量。
- **施工单外的必要接线小事（执行规矩第 2 条）**：①statute-checks 报告读取路由 id 走 query 参数（exact Fetch 路由表无参数段，counter.ts 合法性校验只收字面段；laws/documents 同款记法，施工单「statute-checks/:id」记法按现路由约束落地）；②statute_check_document 可选 text 入参（成果句「文稿（或一段引用文本）交给核验」的隔离面；不给 text 时走现 docs documents/get 读面，与 cases/extraction.js 消费形状同款）；③外部回查超时环境量 JUSCITE_LAW_LOOKUP_TIMEOUT_MS（验收「外部 stub 超时」场景需秒级可控等待；缺省仍 30s 原口径）；④buildStatusPayload 条目增 source/limitationNote 随行（四态与具名原因在推送体可见）；⑤lawArticleKey 条文键归一（extractor/镜像条文行跨形态匹配单点，子条不混主条）。
- **剩余缺项**：①P05-W02 legal-sidecar-ref 本机 release 作 corpus 来源未接（不作前置，未装时 statute_verify 只走镜像，集成验收时核对就绪分支）；②外部真实法源（法宝/元典账号）实调未跑——验收全部用合成 stub（只用合成材料纪律；真实接口以账号能力为准=K0262/K0550 待验面，集成验收待办）；③A1029/C019 的 docs-client 报告显示面板不在本包（施工单备注节明示面板并入 P05-W05 docs-client 序列或后续 UI 包；本包交付工具+报告路由）；④C019 断网无账号生成 DOCX 逐条点回（DOCX 打开属桌面应用人工点击，第 7 步 c 记 not_run 进集成验收待办）；⑤statute_verify 的 VerificationQueue 后台队列接线（工具面同步执行，队列类本体+幂等合并语义已由探针 A 段直测；后台消费接线属后续集成面）。

## 检索包 P05-W07 检索查询确认链、Provider fail-closed、响应字段校验与载荷隐私化（A1224 主项＋A0887/A0889/A0890/U0277 并入＋M013 verify；2026-12-12；主审集中令 2026-12-10：来源登记集中本档，改过的原文件一律不加文件头来源声明，成品代码零污染；资产目录 SOURCE.md 与 LICENSE/NOTICE 照旧随目录保留）

- **来源登记（来源仓库、版本、原路径、目标路径、改了什么）**：
  - case-reasoning-ref（20261206_克隆 `产品\juscite线\2-观察\case-reasoning-ref\20261206_克隆\case-reasoning-ref`，无许可文件＝未授予复制权；照搬须自有授权或另获授权）：
    - `backend/app/services/legal_research/privacy.py` → 语义取材（非复制）：ALLOWED_SENT_FIELDS 11 字段白名单与 guarded_payload/_walk_strings 语义落 `legal/search-privacy.js`（新写）；改了什么：sentinel/高风险正则终检**不复制**（不造第二 regex 脱敏库），内容级审查交注入 reviewer（P10-W04 接 workspace 隐私链；未注册具名 blocked 不绕行）；新增白名单构造/丢弃计数/载荷指纹 revision 绑定。
    - `backend/app/services/legal_research/service.py` → 语义取材（非复制）：confirm_query/run_query/rank_query_sources/publish_run 四操作语义（469–720/890–1024/1116–1236 段）落 `workspace/research.js` 新导出 `createResearchQueryChain`（追加，P05-W16 既有面零改动）；改了什么：不复制 1992 行 ORM 壳，DAO 改现研究记录主档（同 `<dataDir>/workspace-data/legal-research/runs/`，不开第二研究 DB）；run_query 网络调用移出事务链（短事务占位→网络在外→回写 CAS，失败不清空来源）；内置排序标 deterministic/unassessed＋截断带 coverage 可点全文；发布快照深拷贝不可被同 run 修订改写，partial 覆盖列缺口可草稿发布。
    - `backend/app/services/legal_research/providers/factory.py`＋`providers/mcp_transport.py` → 语义取材（非复制）：显式配置 fail-closed 与 401/403/429/5xx 具名状态映射落 `legal/providers/pkulaw.js`（新写，含同名具名码表 PKULAW_ERROR）；改了什么：产品路径不注册 Fake Provider；工具名/端点只来自现 MCP 目录（无配置=pkulaw_not_configured 未接入）；单发无 P 侧重试（M013）。
  - case-reasoning-ref纯算法原件（`流程\代码精读-20261206\施工方案-逐条归位\补读源码\case-reasoning-ref纯算法原件\original\services\`，同 case-reasoning-ref 仓无许可文件）：**取复制原件（逐字节照搬，cmp 七件 IDENTICAL，零改动）**：
    - `legal_research/schemas.py` → `legal/upstream/case-reasoning-ref/legal_research/schemas.py`
    - `legal_research/errors.py` → `legal/upstream/case-reasoning-ref/legal_research/errors.py`
    - `legal_research/providers/pkulaw_schemas.py` → `legal/upstream/case-reasoning-ref/legal_research/providers/pkulaw_schemas.py`（338 行字段映射原样，JS 不重写）
    - `case_comparison/schemas.py`／`validator.py`／`prompts.py`／`errors.py` → `legal/upstream/case-reasoning-ref/case_comparison/` 同名四件（P05-W60 消费）
  - **新写进程边界**（非复制原件，无文件头义务）：`legal/providers/case-reasoning-ref-worker.py`——标准 IO JSON worker（parse-source 四 op＋validate-comparison），不联网/不存库/不加载原服务 `__init__`（upstream 走 PEP 420 命名空间包）；运输层选块（优先 structuredContent、否则首个可 JSON 解析 text 块——原 `_extract_tool_payload` 会在首段非 JSON 说明文字处具名报错，A0889 要求有结构结果不被首段破坏，故选块在 worker 边界、字段映射仍在原件）；不支持文种在边界补披露（列原文种/原因/数量，原件不改）；ID 边界 int→稳定 str 在 worker 输出折算。解释器沿现 JUSCITE_OFFICE_PYTHON 受管链（docx-metadata.js officePythonLauncher 同款优先级）；依赖 pydantic v2 沿 packaging/pip-wheels 同份 wheel（P04-W06 接受管解释器与 wheels 接线，未就绪时本包经本地受管解释器直调验收，缺依赖具名 case-reasoning-ref_worker_dependency_missing）。
  - **资产目录登记**：`legal/upstream/case-reasoning-ref/SOURCE.md`（来源/许可/边界/消费面）＋`legal_research/README.md`、`case_comparison/README.md`（纯函数无 FastAPI/DB/LLM 边界）随目录保留；许可 NONE——不得标 MIT 或其他宽许可，对外发布前由业主掌握。
- **产品代码落点（本包新建/修改）**：
  - `legal/providers/pkulaw.js`（new）：createPkulawProvider——contract/resolveBinding（fail-closed 目录探测）/status/callPkulawSearch/callPkulawArticle/validateWithSchemas/validateComparison＋runcase-reasoning-refWorker 单发无重试；401·403（含 Key 过期）/429/断网·5xx/真实空结果各具名（mapTransportError 照 mcp_transport.py 语义）。
  - `legal/providers/case-reasoning-ref-worker.py`（new）：见上。
  - `legal/search-privacy.js`（new）：SEARCH_PAYLOAD_FIELDS 11 字段白名单＋buildSearchPayload（白名单外丢弃计数/未授权案件摘要具名丢弃/逐字段用户可见 carriers）＋reviewOutboundPayload（reviewer 未注册具名 blocked；allowed 绑定 payloadRevision）＋isReviewCurrent（字段变更旧审核失效）＋registerPrivacyReviewer/currentPrivacyReviewer（P10-W04 接线缝）。
  - `workspace/research.js`（modify，共享序 P05-W16→…→P05-W07，只追加文件末尾新导出）：createResearchQueryChain——openRun（同 runs 主档）/getChain（本地查阅不强制发布）/reviseQuery/confirmQueries·confirmQuery（批量确认，revision_mismatch 具名）/runQuery（占位→网络在外→CAS；失败不清空来源）/revalidateSource（新版本引用，旧报告回查旧版本）/readSourceVersion/publishRun（快照深拷贝版本链，partial 列缺口）/readPublished。
  - `legal/index.js`（modify，共享序 …→P05-W01→P05-W07→…，只动 apply 内挂载与新函数）：import 三件＋apply 内追加 mountResearchProvider(ctx)——注册 pkulaw_search（构造白名单载荷＋新修订，回带 provider 接入状态）/research_query_confirm（单条·批量）/research_query_run（callContext 透传 threadId）/research_query_revalidate/research_query_publish/pkulaw_article（按版本读原文，refresh 重验）六工具；出站 MCP 检索调用统一先过 reviewOutboundPayload 再调 provider；reviewer 未注册（P10-W04 未接线）时具名 blocked 不绕行。
  - `legal/package.json`（modify）：files 数组加 providers/pkulaw.js、providers/case-reasoning-ref-worker.py、search-privacy.js、upstream/case-reasoning-ref 四项。
  - `probes/absorb-P05.suite.mjs`（modify，共享文件按共享序）：末尾追加 P05-W07 段（只追加，不改别的包段）。

## legal 包 P05-W04 类案检索引擎与对手/法官分析（来源硬约束）（A1301 主项 + A1217/A0356/A0403/A0404/A0405 并入 + K0028 verify；2026-12-12；来源=legal-rules-cn-ref legal-rules-cn-refHybridSystem（MIT）+ upstream-doc-ref（无许可文件）+ juscite-stale-rules-ref-261205-v0.3.24（无许可文件）三家复制原件综合优化成一套；主审集中令 2026-12-10：来源登记集中本档，改过的原文件一律不加文件头来源声明，成品代码零污染；资产目录 SOURCE.md 与 LICENSE/NOTICE 照旧随目录保留）

- **来源登记（来源仓库、版本、原路径、目标路径、改了什么）**：
  - upstream-doc-ref（无许可文件＝未授予复制权；照搬须自有授权或另获授权）：
    - `source/out-tests/main/services/ai-assistant/caseRefsSourceGuard.shared.js` → `legal/case-source-guard.js` doc-practice-ref 段：CASE_REFS_NO_SOURCE/PARTIAL_SOURCE 常量、normalizeCaseNo、normalizeEvidenceText、containsCaseNoWithBoundary、applyCaseRefsSourceGuard 五件**逻辑逐行同源**（含 status!=completed 全删不加 limitation、anyTruncated 计数、边界防 123 匹 1234）；改了什么：无。
  - juscite-stale-rules-ref-261205-v0.3.24（无许可文件＝未授予复制权；照搬须自有授权或另获授权）：
    - `source/out/main/index.js` bundle → `legal/case-source-guard.js` stale-rules-ref段：normalizeCaseNumber$1/normalizeForMatch/案号抽取四正则/McpCaseRegistry/TIER_EVIDENCE/VALID_TIERS/filterResearchPrecedents/verifyHolding 去打包包装转写；改了什么（A0404 两条硬规则）：① verifyHolding 取消 ≥6 字短句过滤——所有非空实质子句均需来源支持（防过滤短句后忽略新"赔三亿"）；归一 normalizeForMatch 不丢数字/否定/主体/金额；② extractCaseNumberContexts 删除 ≤6000 字整批全文挂每案号分支——一律按案号位置取 ±2500 字单案窗口（单案记录隔离，无单案分界时 holding 不核不伪造定位）。
    - 同 bundle → `legal/research-parties.js`：runOpponentCaseResearch/runJudgeCaseResearch/runOpposingCompanyResearch/resolveOpposingCompanyIdentity 及同源解析叶子（律所/法院/案由匹配、当事人段与庭审记录侧别解析、元典/法宝列表与详情行解析、预算 limits/TEXT_BUDGET/LAYER_LIMITS、部分失败 failures、覆盖 coverage）转写；改了什么（施工单适配）：所有源调用改注入 callTool(binding,toolName,args,signal)（现 MCP 真实工具+真实 callId，401/403 具名 MCP_UNAUTHORIZED；元典并发上限 4s/12s/30s 退避同源保留），resolveSourceBindings 改由 index.js 按现 MCP 目录注入 bindings；runJudgeCaseResearch 的元典 reasoning 不再取列表文首 signatureText——改取详情 court_reasoning（excerptKind=court_reasoning），取不到保 excerptKind=header 且不做裁判理由归纳；get_case_list 不进案例源白名单（A0405：防把本案列表误作司法类案）。
  - legal-rules-cn-ref legal-rules-cn-refHybridSystem（MIT；20261206_克隆 `产品\juscite线-关注\legal-rules-cn-reflegal-rules-cn-refHybridSystem61206_克隆\legal-rules-cn-refHybridSystem`）：
    - `backend/apps/legal_research/services/sources/weike/{auth,client,document,search}.py` → `legal/upstream/legal-rules-cn-ref/weike/`（auth.py 逐字节原样，md5 f24e304e764b3e94ec4a9bf5365a6d76 与原件一致；search/document 原样复制后只薄换 Django 导入 3 行→同目录 dsh_compat）；改了什么：仅 client.py 两处——① tuning 配置导入改 dsh_compat；② 原唯一浏览器改动点 `from apps.core.services.browser import create_browser`+`create_browser("default")` 改 `_ManagedCdpSession`（chromium.connect_over_cdp(受管端点)，端点=env WEIKE_SESSION_ENDPOINT 配置注入，只开/关本 run 专用 context/page，不 launch 第二 Chromium、不用整用户 Chrome profile，退出不关全浏览器）；其余 DOM/search/detail/download/C_001_009 冷却算法逐行保留。
    - 同目录 `transport.py`/`types.py`/`api_optional.py`/`__init__.py` 原样随迁（search/document/client 的同包依赖与响应访问器；A1301 卡 source_files 点名的保留件）＋新增 `dsh_compat.py`（只替换三处 Django hook：事件服务同签名 record_event→logging、REQUEST_ERROR 常量、tuning 配置读 env 缺省=原默认，不含任何检索算法）＋`README.md`（来源与改动点记录）。auth.py 内 `_ensure_playwright_session` 旧 create_browser 回退路径在本流程不可达（CLI open_session 恒给 CDP 会话页），原件未动。
    - `backend/apps/legal_research/services/similarity/{scorers,passage,tuning_config}.py` + `services/executor_components/feedback_mixin.py`（MIT）→ `legal/case-research.js` 就近转写：tokenize/dedupeTokens/charNgrams/bm25ProxyScore/charVectorSimilarityScore/tokenOverlapScore/metadataHintScore/keywordOverlapScore/summaryOverlapScore/buildCandidateExcerpt/focusContentAfterFactMarker/段落对齐（selectRelevantPassages/passageAlignmentScore，overlap0.58+vector0.42 同源）；六项权重 0.18/0.22/0.22/0.18/0.16/0.04、feedback_query_limit=3/min_terms=3/min_score_floor=0.62/score_margin=0.22、dual_review 0.62/0.38+trigger_floor0.60+gap_tolerance0.18+required_min0.55、adaptive_threshold_floor0.76/step0.025 均同源；反馈学习 _apply_query_performance_feedback/_pick_feedback_terms/_update_feedback_terms/_maybe_append_feedback_query 同源转写。改了什么（A1301 步骤2/3/4）：bm25 一律标 bm25_proxy、向量只报 char_vector（无 embedding 不标 sem）；候选自身标题/摘要不进 query；结构化评分走 responseSchema 通道（DSH-SCHEMA-PAYLOAD-02 实装前具名 unverified 不做无 schema 猜分；禁从任意文本数字回填评分；缺事实/关系/争议/损失或引文不可回读原文=未核，零引用/伪引文样本落未核）；二模型默认盲读不看首分理由（blind=false 显式标 non_independent）；阈值显式保 baseline/effective 与未达原阈值。
  - case-reasoning-ref（无许可文件）→ `legal/case-search.js`：CaseRetrievalService 的 query/no_results/citation 状态面语义取材（非复制）：改了什么：无结果同操作 ID 落 legal dataDir `case-search-runs.json`，同 runId+同 queryRevision 重投不重查；确认绑 revision，改条件 revision_mismatch 具名拒绝；无结果标"本次来源与查询空"；401 具名 unauthorized 不当零命中；无案号响应记 nonCaseItems 不伪案例；parseCaseItems 与 case-research 共用一份（不重复实现）。
- **产品代码落点（本包新建/修改）**：
  - `legal/case-source-guard.js`（new）：doc-practice-ref guard + stale-rules-ref登记簿合一只读面（applyCaseRefsSourceGuard/McpCaseRegistry/filterResearchPrecedents/verifyHolding/collectCaseEvidence，8 条/64k 截断边界 MAX_RESULT_ITEMS=8/MAX_OUTPUT_CHARS=65536）。
  - `legal/research-parties.js`（new）：四函数+同源叶子（含 OpponentResearchNoSource/MissingFirm、JudgeResearchNoSource、OpposingCompanyNoSource/IdentityMismatch 具名错误类）。
  - `legal/case-search.js`（new）：runCaseSearch/confirmNoResults/loadCaseSearchRuns/saveCaseSearchRuns/parseCaseItems。
  - `legal/case-research.js`（new）：runCaseResearch/caseResearchStatus/scoreCandidates/collectFeedback+评分原语+createCaseResearchDefaults。
  - `legal/upstream/legal-rules-cn-ref/weike/`（new 目录）：见上（weike 四件+依赖四件+dsh_compat+README）。
  - `legal/weike_cli.py`（new）：薄 CLI——stdin JSON {action,sessionEndpoint,params}，只调 upstream/legal-rules-cn-ref/weike 原类（search/detail/download_pdf/download_doc），stdout 一行 JSON；无 HTTP/无 Django；端点经 env WEIKE_SESSION_ENDPOINT 注入；由受管 Office Python 经 child_process 调用。
  - `legal/index.js`（modify，共享序 …→P05-W07→P05-W04→…，只追加 mountCaseResearch 与 import）：import case-source-guard/case-search/case-research/research-parties 四件＋apply 内追加 mountCaseResearch(ctx)——CASE_SOURCE_TOOL_NAMES/COMPANY_PRIMARY_TOOL_NAMES 白名单、configuredCaseSources/resolvePartyBindings（现 MCP 目录真实解析）、getTurnToolResults（GET /v1/threads/:id 服务端绑定读面+目录名映射回填 toolId）、mcpCall（loopback 纯运输段，401/403 具名 MCP_UNAUTHORIZED）、注册 case_search/case_research_run/case_research_status/case_research_feedback/opponent_research/judge_research 六工具；case_research_run 报告收口经 ports.guard.buildEvidence（collectCaseEvidence）→ applyCaseRefsSourceGuard；scoreModel/reviewModel 在 DSH-SCHEMA-PAYLOAD-02 实装前具名 unverified；weike 分支 child_process 调受管 Python（端点未配置具名不可用，MCP 查询链不受影响）。
  - `legal/package.json`（modify）：files 数组加 case-source-guard.js/case-search.js/case-research.js/research-parties.js/weike_cli.py/upstream/legal-rules-cn-ref 六项。
  - `packaging/assets-src/skills/legal_document_formatting/requirements.txt`（modify）：文件末尾追加可选源叶子依赖 playwright==1.65.2 与 httpx==0.28.1（注释标明仅供 legal weike 可选 DOM 源、不重复分发 Chromium、浏览器走受管端点）。
  - `probes/absorb-P05.suite.mjs`（modify，共享文件按共享序）：末尾追加 P05-W04 段（只追加，不改别的包段）。
- **来源义务**：被复制目录无 LICENSE/NOTICE 随行（原目录未带）；doc-practice-ref/stale-rules-ref两家无许可文件＝未授予复制权——不得把由其改成的文件标成 MIT 或其他宽许可，对外发布前由业主掌握；legal-rules-cn-ref MIT 原件照搬后许可条款照记。改过的原文件（weike client/search/document）一律不加文件头来源声明（本档集中登记）。

## legal 包 P05-W06 法律咨询、深度研究与联邦上下文

- upstream-doc-tools 提交 `c3b0dc6c536825f099d984b2ab13db308f9e38dc` 的 `apps/desktop-upstream-doc-tools/upstream-doc-tools/src/loop/{fact-verification,legal-research-workflow}.ts` 转写到 `legal/upstream/upstream-doc-tools/` 的同名 ESM 文件。剥离 TypeScript 类型，法源优先分支保留备读，活动入口只使用新鲜度判定和检索词构造。许可证为 PolyForm-Noncommercial-1.0.0，源仓许可证全文随附，经营性使用须另获授权。
- cn-legal-ref 方法仅依据 A0938 记录卡撰写 `packaging/assets-src/skills/cn-legal-ref-legal-consult/SKILL.md`。未取得上游复制许可，资产目录记录取材口径。
- `legal/research.js`、`legal/federated-context.mjs` 和 `legal/deep-research.js` 的 P05-W06 段按 A0938、A1187、C023 实现。保留 P02-W16 的原挂载入口。外部检索用确认后的检索词及现有隐私审查，联邦上下文查询只发往本机法规镜像。

## docs 包 P01-W14 文书读面：上下文文件挂载、AI 预览摘要与供应商源文档接入（A0695/A0696/A0999 + verify U0204/U0320；2026-12-13；来源=acl-matrix-ref 复制转写 + mike 转写引用 + 自家代码 modify_existing）

- **重做记账**：本包 2026-12-10 首轮施工完成后因门禁后台未出结论触发卡住协议被自动撤回；主审已从卡住的包.txt 删除本包裁定重新可做，本节为重做轮（当前树重建）的登记，恢复上轮改动并按主审要求收紧供应商授权与调用记录核验。
- **来源登记（主审集中令 2026-12-10：登记集中本档，成品代码零文件头来源声明）**：
  - 来源仓库：`acl-matrix-ref`（AGPL-3.0；原目录无 LICENSE/NOTICE/AUTHOR，Prism 仓根 LICENSE 全文 35184 字节已复制为 `docs/upstream/prism/LICENSE.txt`；资产目录登记见 `docs/upstream/prism/SOURCE.md`）。
    - `backend/src/modules/documents/documents.context.service.ts`（100 行完整类）→ `plugins/dsh-engine/docs/upstream/prism/documents.context.service.mjs`。改了什么（转写适配）：方法名与错误语义逐个保留（canRead/readableContextRows/requireTarget/list/listContexts/add/remove/readableRows；repository 端口方法名 findDocumentById/listContextFiles/addContextFile/removeContextFile 同原件；错误文案 "Document not found"/"Context document not found"/"Context file not found"/自引用 400 逐字保留）；默认大 repository import 换构造函数显式注入的 `{ repository, errorFactory }` 端口；DocumentPermissionError instanceof 判别改错误 `name` 标记（context.js 端口抛 name='DocumentPermissionError'）；不迁 83 文件应用/PG；listContexts 为施工单点名入口名（list 同义公开方法）。
    - `backend/src/lib/previewSummary.ts` → `plugins/dsh-engine/docs/upstream/prism/previewSummary.mjs`。改了什么（转写适配）：buildPreviewSummary/extractPreviewSummaryText/DTO/generateSummary 逐段转写；模型/解析默认 import（documentContent/aiRegistry/llm）换显式注入的 `{ extractText, complete }` 端口；hasMeaningfulText 的 ≥25 个 ASCII 判据改为真实 CJK+字母数字字符计数（`[\p{Script=Han}A-Za-z0-9]`，长度 50/有效字符 25 阈值逻辑保留，纯中文 100 字可摘要）；无模型回 `NOT_RUN` 新态（施工单改口，保原件不落假摘要）；empty/error 态与 PDF/Word/表格原因文案逐字保留。
  - 来源仓库：`mike`（MIT；只引用转写，copied=false；同仓 MIT LICENSE 已随 `docs/upstream/mike/LICENSE` 在档——P02-W54 先例放置，本包未改）。
    - `backend/src/modules/source-documents/sourceDocuments.providers.ts`（注册表/类型化结果/临时去重）与 `backend/src/modules/source-documents/sourceDocuments.legalDataHunter.ts`（ID 解析/hydrate）→ 合并转写为 `plugins/dsh-engine/docs/source-documents.mjs`。改了什么（施工单具名适配）：opaque id 命名空间 mcp: → 专属 `ldh:`（不收泛 mcp:；ID 双长度前缀格式保留）；DB/连接查找（executeMcpToolOnServer/teamOrgIdOf）换注入 fetchMcp 端口（端口缺失=缺凭据 400 固定文案 fail-closed）；未解析 404 / 缺或拒绝凭据 400 固定文案 / 上游错误 502 不透原文；并发同键 Promise 去重 settle 即删、供应商正文不落库（registry 无 db 面）；ownsDocumentId/quoteVerification/fetch/fromMcpCall 接口名保留；不默认带 CourtListener（获批闭集只有 legal_data_hunter）；同文件新增 `verifyQuote`（quote_verification 驱动核验：exact 只接受原文片段，fuzzy 全半角/空白/标点归一化后匹配；只回 mode/exact/fuzzy/matched，不当法律效力）。
- **自家代码 modify_existing（无外部来源）**：
  - `plugins/dsh-engine/docs/context.js`（新）：mountContext(ctx,{db,apiRoute,json,docs})——doc_context_files 关系表（施工单四列+主键）实装 Prism repository 端口；canRead 用现 docs 授权（源/目标双边；单机授权=文书在库且未进回收站，annotations.js「撤权 403」同款语义）；自引用具名 self_reference_rejected 400；listContexts 只回双边可读行（撤权后不出现在 AI 上下文）；移除单关系不删源文书；路由沿 docs apiRoute 动词路由惯例（POST /documents/context、GET /documents/context、POST /documents/context/remove、GET /documents/context/readable）。
  - `plugins/dsh-engine/docs/preview.js`（新）：createPreviewService/mountPreview(ctx,{db,apiRoute,json,docs,pi})——doc_preview_summaries 缓存表（施工单六列+PRIMARY KEY(document_id,revision)，本包最小增列 reason 落 empty/error/cancelled 具名原因）；路由 POST /documents/preview-summary（生成幂等）、GET（状态）、POST /documents/preview-summary/cancel（G2 闭集无 DELETE 面，动词化取消）；pi=ctx.modelText 窄面（signal 贯穿 + raceWithAbort 兜底取消落 cancelled 行）；提取走现 docs 提取链（content 优先/docx 附件经 documentSkillExecute word-to-markdown 派生/临时件 finally 清理）；无模型（pi 未注入/complete 抛 model_unavailable/bridge 未接线）NOT_RUN 落行（缓存命中只认 ready）；换版本（revision 变化）不复用旧摘要；响应带「AI 生成·非事实认定」注记。
  - `plugins/dsh-engine/docs/index.js`：inject 增 'modelText'（宿主惰性 callback 未接线时调用侧 fail-closed、挂载不受影响）；apply 挂载 mountContext/mountPreview（pi: ctx.modelText，接线位=mountAnnotations 之后）；source-documents 仅在已获批供应商配置存在时挂只读 GET /source-documents/get（config.sourceDocuments 同时提供获批名单、受信 authorize 和 fetchMcp 才启用，工作区和主体由宿主确认）；其余零改动。
  - `plugins/dsh-engine/docs/package.json`：files 数组补 context.js/preview.js/source-documents.mjs 与 upstream/prism 两件。
  - `plugins/dsh-engine/docs/client/docs-client.js`：只追加本包三组件与挂载点（renderContextPanel/renderPreviewPanel/renderSourceDocumentPanel + DocsPage 内对应状态/动作；前包组件零改动；export default 补三名）。
  - 探针：`probes/absorb-P01.suite.mjs` 末尾 P01-W14 段（只追加，不改别的包的段）。
- 本包改过的原文件一律不加文件头来源声明（成品代码零污染）；来源登记以本节为准。

## 内置脱敏文本通道（P10-W62，2026-12-13）

- 自写来源：本包施工单及主审补充。落点为 dsh-bundle 四件、引擎公开入口的两个 PDF 视觉导出、内置 staging 与合成验收段。
- 同仓分发副本：dsh-bundle/vendor/packages/engine/{dist,lib} 和 dsh-bundle/vendor/python 由 P10-W60 引擎对应三棵目录逐字节复制，含 P10-W62 的视觉导出。LegalTech CC 原件的来源与 MIT 义务仍见 vendor/python/lcc/SOURCE.md 与同目录 LICENSE.txt，两个文件随树原样带入。无新增外部取材。

### P10-W01 文档脱敏作业链

- LegalTech CC v1.4.1 的 _support/tool/contract_app_server.py:104 文件名分离与回退规则转写至 workspace/vendor/legaltech-cc/safe-filename.mjs。控制字符过滤为本包适配；原许可证全文及来源见同目录。
- 同版 _support/tool/contract_sensitive_detector.py:2542–2608 的 Markdown 行表/围栏读取适配至 workspace/privacy-rules.js，323–338 的排他建立用户副本适配至 workspace/privacy-control.js。MD 经公开 CLI 写入现有 JSON 规则，不覆盖用户已有副本。
- case-reasoning-ref backend/app/models.py:271–284、backend/app/services/redaction.py:168–203 等为施工单行为线索。源版本绑定自写，确定性核验使用既有内置引擎；未取用 case-reasoning-ref 原码。

### P10-W03 内置 LegalTech CC 规则映射与人工复核

- 复用 LegalTech CC v1.4.1 检测器 `Settings.force_enabled`、`TYPE_META` 与原规则表解析契约。来源为竞品快照 `pristine-tree-snapshot/_support/tool`；既有内置原件的许可、来源分别见 `packaging/assets-src/anonymizer-runtime/python/lcc/LICENSE.txt`、`SOURCE.md` 及 W62 同仓副本对应文件。
- 两份 Juscite 自写 `lcc_bridge.py` 同步。已启用内置类型按原表列启用，用户正则不重复参与该类型检测。自定义正则、字面黑名单写入原九列格式。候选、批处理重扫与人工应用使用同次生效规则表，人工应用沿用同会话白名单和现有逐处选择。
- 检测器、原服务、原重扫器与原规则表与来源逐字节一致。M008 原件标题过滤缺项及独立合成观察见本包回传。无新增外部取材。

## P13-W35 系统代理、进程诊断与模型厂商列表

- upstream-doc-tools 提交 `c3b0dc6c536825f099d984b2ab13db308f9e38dc` 的 `apps/desktop-upstream-doc-tools/src/main/system-proxy.ts` 适配到 `shell-source/src/main/system-proxy.ts`。同目录 `process-gone-policy.ts` 原件逐字节复制到 `shell-source/src/main/upstream/upstream-doc-tools/process-gone-policy.ts`。PolyForm-Noncommercial-1.0.0 的桌面端及仓库根原许可全文、Required Notice 和改动细目随 `packaging/assets-src/licenses/upstream-doc-tools/` 记载。
- ooxml-redline-ref 的 GPL-3.0 厂商选择器仅为施工单行为参考。模型厂商名单、credentialStatus、现设置页和集成由 Juscite 代码就地修改，未复制其选择器源码。

## P13-W34 渲染看门狗、崩溃转储与本地诊断 journal

- window-lifecycle-ref阅卷 v1.1.13 的 `electron/renderer-unresponsive-watch.cjs`、`electron/diagnostics/crash-dumps.cjs`、`electron/diagnostics/journal.cjs` 与 `electron/diagnostics/index.cjs` 是施工单的行为来源线索。来源未授予代码复制权。本包按主审 2026-12-13 改口独立实现，使用 Juscite 现有 Electron 主窗、原生对话框、LogSink 与诊断闭集，无第三方原件或界面随包。
- A0580 的来源线索为workspace-sync-ref AI `src/main.js:595–605`，本包没有引入其源码、界面或资产。真实桌面截图验收记为 `not_run`。

## P13-W25 模型生成准入、探测与本地目录

- ooxml-redline-ref `23b848b43c15d718209a6598f0acfaf31efdefa1` 的 `services/engine/src/model-concurrency.ts` 队列、对应范围的 429 等待、取消及一次释放规则适配至 `runtime/src/delegate/model-admission.ts`。Promise 与 AbortSignal 替代 Effect；Pi SDK 保留自己的重试权。
- 同版 `services/engine/src/concurrency-test.ts` 的固定合成输入、并发观察器及结果聚合适配至 `runtime/src/delegate/model-probe.ts`。`ooxml-redline-ref/lib/model-concurrency-presets.ts` 仅为取值范围参考，保留现有 Juscite 环境变量默认值 4。
- GPL-3.0 全文与关联记录见 `plugins/dsh-engine/docs/upstream/ooxml-redline-ref/LICENSE.txt` 和 `SOURCE.md`。Google 原生客户端复用钉扎的 Pi SDK 1.7.0。

## P13-W26 Pi 工具循环治理

- A0619 的行为规格参考 doc-practice-ref 261205 v1.3.7 的 `out-tests/main/services/ai-assistant/graph/toolStormBreaker.shared.js`、`toolBreakerAdapters.shared.js`、`toolBreakerWrapper.shared.js`。来源未授予复制权。Juscite 独立实现 `runtime/src/delegate/tool-storm.ts`，接现有 Pi SDK 1.7.0 的参数准备、校验与工具钩子。
- A0632 参考 mike `backend/src/modules/chat/engine/prompts.ts:6–14` 和 `shared.ts`（施工单登记 MIT）。A0638 参考 workflow-schema-ref `backend/src/lib/llm/toolInputValidation.ts` 与 `docs/tool-call-validation.md`。沿用 Pi 参数校验和现 docs 的文书 ID、版本与定向编辑契约。本包未引入第三方原件或随包资产。

## P13-W27 回合控制与幂等

- A0618 的行为规格参考 doc-practice-ref 261205 v1.3.7 的 `out-tests/main/api/ai-assistant/aiAssistant.conversation.router.js:408–441` 与施工单列出的 `taskCancellationManager.js`。来源未授予代码复制权。本包独立实现 Juscite 公共中断入口的原因合同、回合终态与现有运行信号接线，未复制原件。
- A1238/G019、K0182、K0251 的存储、运行中控制和压缩复用现有 Juscite SQLite、Pi SDK 1.7.0 与压缩原语。本包未新增第三方原件或随包资产。

## P13-W32 运行时就绪与本地诊断

- 施工单 A0895/A0899/C094/K0324/K0334 的行为规格在 Juscite 现有 HTTP 核心、支持诊断模块、工作区 SQLite 和壳诊断链上独立实现与验收。CPU 采样使用 Node.js 原生 `node:inspector/promises` 同进程 Session。非回环拒绝无鉴权复用 P10-W06 既有守卫。本包未复制第三方原件或新增随包资产。

## P13-W31 后台回合、离线审批与调用防重放

- legal-rules-cn-refHybridSystem 版本 4c0ded904c5c63a15c5820ac5e2c9df8c522a596。根 LICENSE 标头为 MIT License，版权为 © 2026 HuangSong，后附条件。这里只参考下列行为，没有采用该仓代码或资产。
- backend/apps/agent/api/task_api.py 和 backend/apps/agent/services/task_runner.py → runtime/src/delegate/turn-manager.ts 与现 turn HTTP、SQLite/SSE、侧会话详情。采用明确启动后台回合及 1800 秒执行预算；复用原回合与助手结果。
- backend/apps/agent/services/approval/flow.py 和 backend/apps/agent/services/approval/risk.py → runtime/src/server/approval-gate.ts。参考 7200 秒待批和显式过期；以本机 gate 的挂起边界计入实际人工等待。
- backend/apps/agent/pi/approval-rules.ts 和 backend/apps/agent/services/approval/risk.py → 同文件 classifyRisk。沿用四级显示和敏感参数的行为，精确工具标识、已登记 schema 与路径声明由现调用链提供。
- backend/mcp_server/tool_approval_gate.py → 同一 ApprovalGate 下 GUI/Pi/外部 MCP 的执行准入。参考审批后单消费者约束，沿真实 turn/tool/call/args 防重放，保留现 SDK 的只读及幂等重连。未采用其 Redis、参数哈希与第二审批入口。

## P10-W53 内置脱敏引擎兼容

- 复用随包 LegalTech CC v1.4.1：`_support/tool/contract_redactor.py:475-495`、`contract_sensitive_detector.py:2144-2226`、`contract_app_server.py:127`、`docx_text.py:54`。受控源 SHA、逐段逐次写回、边界 XML 读取及已脱敏提示经现有桥接入。版本与许可见资产 `python/lcc/SOURCE.md` 和原样保留的 `LICENSE.txt`。
- workspace 来源与复核面、桥/CLI/批量接线均为本仓适配，未新增外部取材。

## P05-W10 材料派生索引检索与重排

- doc-practice-ref 本地快照 `upstream-doc-ref/source/out-tests/main/`。原样取 `knowledge/retrieval/{fusion,hybridSearch.shared,metadataFilter.shared,retrievalStatus.shared}.js`、`knowledge/chunking/{chunkLabelTypes,chunkTypes}.js`、`knowledge-engine/parsing/documentMetadata.shared.js`。原 `retrieval/{hybridSearch,vectorSearch,sparseSearch,textSearch,retrievalFilter.shared,rerankService}.js` 的三路调度、扩召、BM25、RRF 和重排回退在同名目标中接现本地服务与固定 SQLite 投影。复制 `knowledge/chunking/legalChunker.js` 后加 owner 指定条文模式、行首边界和 Unicode 切分。原 W09 Lance 只改检索过滤、只读路径及缺 sparse 状态。
- doc-practice-ref 快照无公开许可文件。以上新增和适配件仅限业主 2026-12-08 决议授权的本地候选范围；根包现有 MIT 元数据与 KS 的 MIT 声明均未向这些件授予权利。对外分发授权未核验，源标识及嵌套 `SOURCE.md`、`LICENSE.txt` 保留。
- evidence-fmt-ref `law-review-local/app/retrieval/rag.py` 的按页/邻页/来源占比规则适配至现 `knowledge/upstream/evidence-fmt-ref/retrieval-delta.mjs`；RRF k=60 走 doc-practice-ref 同一实现，OpenContracts 可插拔 rerank 的保序回退规则折入同一路由，无远端服务和额外分发资产。cases `leads.js` 仅复用 businessRequest 纯运输段至 `knowledge/materials-owner.mjs`，经现案件及联系人公开读面核对。
- BGE 本机测试读取方案已登记的 `aapot/bge-m3-onnx@76a603396f5eb9f03ed51bbab8f4893fcea7b2fe` 资源目录。测试数据均合成。模型权重作为本地可选条件，候选仓未加入该权重或新增独立分发资产。

## P13-W43 · 材料原页、引文与条号（K0480 / K0481 / K0257 / K0156）

- 材料检索继续使用 P05-W09/W10 的派生 SQLite、FTS 与向量召回。K0480 页锚取已发布 chunk 真实归属、位置、来源 FID 和修订版；额外邻页与刑事融资扩词结果保候选来源。K0481 只把命中的金额担保、辩解与审批同组词送进补充召回，原查询与金额/案域约束照常流过现有检索。
- K0257 在同一 chunk 表补标题路径、条号和可回读的归一文本偏移。现 doc-practice-ref 派生 `knowledge/chunking/legalChunker.js` 以原文位置核对偏移并保条边界，既有 doc-practice-ref 来源及许可见其 `upstream/doc-practice-ref/SOURCE.md` 和 `LICENSE.txt`。旧行的新增列为空。
- K0156 引文判据直接复用本仓 `flow/quote-back.mjs` 的 T40 归一函数。PDF 继续复用 P01-W55/U0092 的 `pdf-text-order.ts`、同一个宿主 `PdfJsPreview` 与原 Vite worker；DOM 范围只从来自实际页的唯一文字匹配测量。排序器的 workflow-schema-ref AGPL-3.0 来源沿 P01-W55 登记，此包未取新的外部原件。
- 原件读取经现 knowledge→workspace/cases owner 回环，按案卷、活跃 chunk、FID、修订版及实际页关联，通过已登记案卷目录和现路径限制读取，使用现材料版本算法核对原件。工作台与知识库客户端使用既有 PREP-01 构建产物。生产摄取归 P05-W15。

## P05-W60 案例地图与比较矩阵（A1222 / A1223）

- case-reasoning-ref 本地克隆 e387a4f7b6b219a276e4b65fcb1deac7619f1cc1 的 frontend/components/CaseMapHub.tsx、CaseMapExplorer.tsx 和 backend/app/services/case_map_updates.py 提供分区、主题、更新类型及游标的参考规格。legal/case-map.js、legal/case-map-routes.js 和 legal/client/case-map.tsx 在现有 Juscite 样式和客户端注册结构内独立实现。没有采用 Next 应用、原竞品视觉或静态案例记录。
- A1223 继续调用本候选已有的 P05-W07 upstream/case-reasoning-ref/case_comparison 四件 Python 原件及 providers/case-reasoning-ref-worker.py。源码路径、资产来源和许可状态沿该目录的 SOURCE.md 和本文件 P05-W07 节。P05-W60 没有新增外部复制、随包资产或分发授权。case-reasoning-ref 克隆缺少许可文件，本地候选取材沿业主 2026-12-08 决议，对外分发授权未核验。
- W04 的 case-source-guard.js 只消费真实当前回合详情工具的证据，工作区及案件所有者路由读取选中的实际材料页，workspace/web-network.mjs 约束资料源连接，docs/index.js 的 /write/export 产出 DOCX。比较矩阵的来源锁定、人工字段、版本状态和比较页独立实现。

## P05-W62 法源控制台与北大法宝每日领取

- upstream-doc-tools 本地克隆 c3b0dc6c536825f099d984b2ab13db308f9e38dc 的 apps/desktop-upstream-doc-tools/src/main/pkulaw-auth-manager.ts 窗口、登录态探测、一次点选和今日领取后验，适配至 shell-source/src/main/remote-window.ts 及 legal/client/pkulaw-claim.js。主进程持有仅按枚举执行的固定隔离世界代码，跨边界回传闭集状态。
- 同克隆 pkulaw-auto-claim.ts 的首次 45 秒、日历日幂等和已领后一小时复查，适配至 legal/client/pkulaw-auto-claim.js、legal/source-settings.js。本仓适配含客户端卸载取消、提交前耐久预留及父子私有 IPC，公开设置只写开关。
- 仅本地非商业候选。原根 PolyForm-Noncommercial-1.0.0 两条 Required Notice 与完整条款见 legal/upstream/upstream-doc-tools/LICENSE.txt。商业集成或对外分发授权未核验。

## P06-W07 关键条款、义务台账与 CP 清单

- [Open Legal Products workflow-schema-ref Workflows @ 39a806580fc5dcfd5605e564a62a5dd98855f2ca](https://github.com/open-legal-products/workflow-schema-ref-workflows/tree/39a806580fc5dcfd5605e564a62a5dd98855f2ca) 中 `assistant-workflows/extract-key-terms/SKILL.md` 和 `assistant-workflows/obligation-tracking/SKILL.md` 各自原样复制到 `packaging/assets-src/skills/<同名目录>/SKILL.md`。提取件沿用其上游 MIT 条款与原 frontmatter，附原 Apache-2.0 发行 LICENSE、NOTICE 及 Mike MIT 许可。义务件保留 Apache-2.0 LICENSE 和 NOTICE。
- [Open Legal Products Mike Workflows @ 20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1](https://github.com/open-legal-products/mike-workflows/tree/20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1) 的 `assistant-workflows/cp-checklist-draft/SKILL.md` 原样复制到 `packaging/assets-src/skills/cp-checklist-draft/SKILL.md`，同目录携带原 MIT LICENSE。各目录 `SOURCE.md` 登记独立来源。
- `cases/contracts.js` 复用既有案件与交易合同库、审查技能查找和 Pi 回合，依方法资产新增三张子表。`cases/contract-reviews.js` 按 A0893 的输出约定自写，未复制 ms-word-addin 或 workspace-review-ref 程序代码。单元格通过 legal 拥有者同一 `guardEntries` 与 `csvFormulaGuard`，表格外来文本禁用自产金额豁免。已确认义务经 Butler 既有 `tasks/derive` 按合同行与当前版本幂等关联。
- `docs/index.js` 复用文书版本库、文书导出及现 worker 入口。`docx_worker.py` 接通横向新文档并与输出副本复用页面几何，`xlsx_worker.py` 增列显式文本输出与受限数据行高亮。

## P13-W61 对话分支画布

- research-tools-ref 0.7.0（af35c33d57f2d559584040d1ab7b68596a7ed8c4）两件布局/连线原件的来源、唯一类型适配、AGPL-3.0-only 全文与原 NOTICE 见 workspace/upstream/research-tools-ref/apps/buddy/src/modules/tasks/model/canvas/SOURCE.md 及同目录许可原件。
- workspace/client/ConversationBranches.tsx 使用 Juscite 宿主 React、真实线程关系与现有切线程回调构建交互。来源端画布事件总线未引入。

## P15-W03 记忆经验审核与注入

- MemTensor/MemOS `apps/memos-local-plugin` @ `3a16e5fe3048a209f722806f4123fa2e533588fd` 原件延续 P15-W01。沿用仓根 Apache-2.0 正本及原子包 MIT 声明，出处见 `memory/SOURCE.md`。
- `core/memory/l2/l2.ts`、`core/memory/l3/l3.ts`、`core/skill/skill.ts` 在原持久化缝点复核来源快照；复用原 `core/storage/repos/kv.ts`，在 `core/pipeline/memory-core.ts` 对 Juscite 装配。原轻量态照旧，Juscite 没有权威版本的高级派生来源按闭合处理。
- 本仓 `cases/leads.js` 回环运输段 → `memory/legal-experience.js`。Skills 使用现安装和撤销路径，点名受管方法时由 Memory 的现角色与来源记录裁定授权。
- 打包形态由 `packaging/scripts/repack-lite.mjs`、`packaging/scripts/b9x-repack.mjs` 镜像插件池至 `juscite/plugins/dsh-engine`。W03 runtime 验收加载候选 vendor 的实际 dist；安装包实跑不在本轮候选验收。

## P04-W14 核稿与 legal-sidecar-ref 法源侧车

- legal-sidecar-ref（Eysn0130/legal-sidecar-ref @ 5990687918e7b017e40da00a2c258267bc41e7f5，Apache-2.0），固定引用 `src/legal-sidecar-ref/cli.py` 法律 build/search 叶及 `src/legal-sidecar-ref/review_overlay.py`，随 `legal/upstream/legal-sidecar-ref/` 保持相对路径、LICENSE、THIRD_PARTY_NOTICES.md 与项目元数据。JS 包装限制发布输入和核稿权限，Python 原件保持原样。不装可选 MinerU/Torch，不启自主库。
- mike-workflows @ 20bed20（MIT），`assistant-workflows/legal-verification-pack/{output-scoring,adversarial-legal-review}/SKILL.md` → `packaging/assets-src/skills/{output-scoring,adversarial-legal-review}/`。保留原方法正文并追加 Juscite 执行范围，许可证和取材说明随各资产。

## P05-W05 引文核对、案例简报与样式建议

- mike-workflows @ 20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1 的 Verity assistant-workflows/verity-the-hallucination-audit/SKILL.md（MIT）接入现引用核对工具。资产保留原 LICENSE 与 P06-W56 导入登记。
- eyecite 2.7.8 原始发行（BSD-2-Clause）和八个 PyPI wheels 隔离解包到 Office Python addon，各 dist-info 保留自身署名及许可证。workspace/intake-document-worker.py 调用原函数。EU 引文识别参考欧盟电子司法门户 ECLI 与 EUR-Lex CELEX 格式。
- ms-word-addin @ 0740ec3（Apache-2.0）src/features/authority/extract.ts 和 src/lib/context-snippet.ts 用于 legal/authority-scan.js 的本地提取和上下文，保留上游 LICENSE 与 NOTICE。src/features/research/CaseBrief.tsx 与 src/api/citationStyle.ts:25 只参考交互及 DTO，复用 Juscite 服务和文书编辑器。

## P05-W02 legal-sidecar-ref 法源检索闭环

在 P04-W14 的 Apache-2.0 legal-sidecar-ref 侧车上追加受管发布只读工具和页面。原件仍固定为 Eysn0130/legal-sidecar-ref `5990687918e7b017e40da00a2c258267bc41e7f5`。`search.py` 的 `legal-sidecar-ref.search/get/verify/release_info`、`query_plan.py` 的 `compile_query_plan`、`models.py` 的回传类型及 `store.py` 的 `verify_release_artifact` 经 `legal/legal-sidecar-ref-leaf.py` 原样调用。Juscite 适配在 `legal/legal-sidecar-ref.js`、`legal/citation-audit.js` 与 `legal/client/legal-client.js`。没有新增第三方复制件。原许可、发布合同和固定行尾见 `legal/upstream/legal-sidecar-ref/SOURCE.md` 同目录记录。

### P11-W04
- acl-matrix-ref at fdb81bc, `backend/src/modules/documents/documents.zip.ts` → `docs/upstream/prism/p11-document-zip/`. The attached AGPL-3.0 license governs the source and adapted filename leaf. The docs owner streams stored revision files, reports denied occurrences and publishes only a complete archive.
- ooxml-redline-ref at 23b848b43c, `ooxml-redline-ref/lib/list-label.ts` → `docs/upstream/ooxml-redline-ref/list-label.js` (GPL-3.0, mechanical type erasure). Docs edit uses existing Docxodus paragraph numbers and refuses ambiguous numbering adjustments.

## P13-W39 跨页意图与快速入口

复用 Juscite 原有 chat-store navigation、Workbench sidebar.pages、三插件客户端和壳主窗 IPC。本次快窗及窄 preload 为自有实现，Electron BrowserWindow、contextBridge 和快捷键沿公开 API，未复制外部文件。快速入口不启动模型或会话；案件审查意图复用既有只读审查打开路径。

## P13-W50 案件工作台、提醒与结案预检

K0098、K0100、K0371、K0381、K0508、K0556 以施工单的行为差异为依据。沿用 Juscite cases 的 workbench、registry、证据登记与邮件库，workspace 的 HomePage 和 W39 导航意图，复用 runtime 线程主档以及 butler、schedule-links、calc 的只读接口。仅自有实现，未复制外部代码、资源或许可文件。

## P13-W172 北大法宝接入状态、自动领取与工具实调

K0329 沿 P05-W07 的 case-reasoning-ref legal_research 原件、stdio worker 与确认链，原仓无许可文件，不授予复制或分发权。A0714 复用 P05-W62 的 upstream-doc-tools 调度和受控窗口适配（PolyForm-Noncommercial-1.0.0），补充枚举错误存储与跨日处理。K0460 复用 Juscite MCP manager 和设置页，K0342 仅核验本地镜像与独立政策资料。未引入新外部原件或资产。真站、实际付费、积分和外部分发授权均未核验。

## P12-W91 芬兰法源核验与依据详情

A0645 复用 P06-W56 已引入的 mike-workflows 20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1（MIT）assistant-workflows/finnish-law-pack/finnish-legal-research/SKILL.md。仅追加本仓接线，来源与许可见 packaging/assets-src/skills/finnish-law-pack/{SOURCE.md,LICENSE.txt}。K0408 沿用 legal 镜像详情与引证闸，导航仅含官方入口。M010 只调整凭据措辞，未复制 upstream-doc-tools 实现。

## P12-W03 方法工坊、研究方法与办案剧本

ooxml-redline-ref 23b848b43c15d718209a6598f0acfaf31efdefa1 的 services/ingest/src/workflow.ts 保留名和名称正则复制至 skills/assets.js，GPL-3.0 原许可及范围见 skills/upstream/ooxml-redline-ref/{LICENSE.txt,SOURCE.md}。stale-rules-ref v0.3.24 out/main/index.js 无许可文件，未授予复制权，只参照显式采纳、版本冲突和部分重试行为，未复制原代码。复用既有本机技能、模板暂存、研究回合和视频任务接口。未核实分发授权。

## P12-W04 预置角色与方法

ooxml-redline-ref 23b848b43c15 ooxml-redline-ref/agent、skill（GPL-3.0-only）原角色、构建转换、法域提示。research-tools-ref 20261206 BuddiesService.ts（AGPL-3.0）原件仅留追溯，personas.js 改写为隔离本地服务。expert-catalog-ref v3.0.6 skills-BP2rcEQb.js 静态专家卡、product-skills 系列办公方法，defense-ref 13 元数据及近似归组摘编，未确认复制或分发授权。legal-sidecar-ref knowledge-os 与 legal-work-methods-ref（Apache-2.0）补充权限说明、四份参考。具体路径与许可见 skills/upstream 各目录及 packaging/assets-src/skills 对应 SOURCE.md 与 LICENSE.txt。未核法律内容，对外发布前须确认授权及对应源码义务。

## P04-W50 规则评估、多专家审阅与草稿撤回

acl-matrix-ref fdb81bc0e66b3a8cfbe4437eab07287b769def8a（AGPL-3.0，根 LICENSE，未见独立 NOTICE），backend/src/modules/compliance/compliance.analysis.ts:17–22,74–75,85,276,317 与 compliance.routes.ts:17,23–28，service、review/run/source.repository、types 仅作接口参考。workspace/compliance.js 用 JS 常量映射结果结构、逐项保存和预算/评分，接当前 Pi、docs、butler/tasks.js；未复制其源码文件。对外发布或联网服务前复核 AGPL 源码义务或另获授权。

evidence-fmt-ref law-review-local a962ac9a700952934ba2ca680f2f62f656842370（MIT，刘勇，见 workspace/upstream/evidence-fmt-ref/LICENSE.txt 与 SOURCE.md）。app/review/agents.py、review_collaboration.py、app/core/text.py → review_agents.py；工作进程只执行规则及来源核验，原协调器就绪批次、DB、检索、模型和持久化职责迁入 workspace/research.js、research-record.js、intake-document*，不复制独立数据库、记忆及模型后端。app/api/routes/chat.py _stream_failure/_stream_done、frontend/src/lib/stream.ts → 研究与合同客户端、Pi 适配器和 cases/contract-reviews.js 的撤回语义。未见独立 NOTICE。

## P01-W59 引文候选调和与来源定位

OpenContracts 86e7653463ea，opencontractserver/enrichment/reconcile.py 的 _overlaps、reconcile 与 resolver.py 的 document_identity_candidates、Resolution 转写至 legal/citation-verify.js。legal/index.js 的 G042 入口按源材料 ID、版本及正文范围调和 UTF-16 区间，来源置信独立于核验状态。未迁移美国标识映射、Django 或 writer.py 存储，结果交原调用方。原件许可如下。
MIT License

Copyright (c) 2026 John Scrudato IV

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

主审追加的 W12 基线修复沿用本仓 packaging/assets-src/skills/legal_document_formatting/scripts/skill_runner.py。legacy_office_worker.py 和 pdf_worker.py native-export 的启动仅需标准库，保留随包解释器定位、版本及失败处理。未引入第三方资产。

## P05-W08 法域资料与拘束规则表

- ooxml-redline-ref 23b848b43c15d718209a6598f0acfaf31efdefa1，GPL-3.0。ooxml-redline-ref/jurisdiction/ 原件及许可见 legal/upstream/ooxml-redline-ref/jurisdiction/。ooxml-redline-ref/lib/jurisdiction.ts 的加载、校验及多法域读取适配为 legal/jurisdictions.js，Node fs 与显式案件绑定。发行时保留 GPL 条款及相应源码义务。
- mike-workflows 20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1，MIT。assistant-workflows/{ai,any}-rule-catcher/SKILL.md 沿用 P06-W56 全文，增补产品执行边界。legal-work-methods-ref 4a6c651889c97cc9140580363c73e0eb17379c2b，Apache-2.0。CLAUDE.md 与 privacy-legal/skills/dsar-response/SKILL.md 原件及管辖假设段说明见 legal-work-methods-refwork-methods。三处来源与许可均在 packaging/assets-src/skills 对应目录。

## P13-W09 · 沙箱命令和目录授权

research-tools-ref af35c33d57f2（AGPL-3.0）。以原生监督协议和目录身份规则为依据改写，详见 workspace/upstream/research-tools-ref/SOURCE.md 与 LICENSE.txt。workspace/commands.js 通过现 DSH 审批和真实案件路径接入，不引入宿主全权回落。实际原生交付与隔离验证归 A1100，不能凭模拟回执宣称操作系统隔离已验证。

### P05-W18 材料问答与引用交接
evidence-fmt-ref law-review-local a962ac9a700952934ba2ca680f2f62f656842370，MIT。复制与改写的文件、导入闭包、JS 路由和上下文移植见 workspace/upstream/evidence-fmt-ref/SOURCE.md，许可原件见同目录 LICENSE.txt。

### P09-W04 案件图、人审与五视图

case-collab-ref case-board 231b281ae50d01828acc7bc07cee4f50664584f9，PolyForm Noncommercial 1.0.0。Required Notice: Copyright © 2026 江苏case-collab-ref(无锡)律师事务所 · case-collab-ref (https://lawtools.top)。原件与适配说明见 viz/upstream/case-collab-ref/{LICENSE.txt,NOTICE,SOURCE.md}。未获单独商业授权，不声明可商用。React 沿宿主，图件构建依赖与版本见 viz/package-lock.json。

## P13-W08 材料作业

- A0800、A0801、A0281 的流程参考为defense-ref 2026-10-31 R5 受控会话 openapi.json 的 pipeline、extractor 与 #/paths/~1api~1evidence~1organize-case（批量整理案件证据材料，支持断点续传）。原目录未附复制许可，未收入接口文档、外部脚本或应用资源。case-collab-ref 仅参考案件排队与任务取消行为，未复制实现。其声明为 Required Notice: Copyright © 2026 江苏case-collab-ref(无锡)律师事务所 · case-collab-ref (https://lawtools.top)，PolyForm Noncommercial 1.0.0。
- A1250 参考 OpenContracts 20261206 克隆的 opencontractserver/documents/models.py 中 PipelineSettings 单例和 MIME 选择规则（MIT，Copyright (c) 2026 John Scrudato IV）。在 workspace/extract.mjs、material-jobs.js 中按本机静态解析能力另写，未移入 Django 模型、API 或嵌入器。密钥依赖宿主系统加密桥。
- 本包的队列、检查点、恢复、设置与客户端采用 Juscite 已登记的作业、案卷和 Pi 接口。A0717 仅合成验证现有 compliance.js，不分发引擎或动态安装器。

## P14-W02 团队成员、授权与数据政策

workspace/team-access.js、access.js、api-keys.js、index.js 与设置页采用 mike 72266139d777（MIT）及 workflow-schema-ref a2a520710e7f（AGPL-3.0）的成员、邀请与授权语义，按本地 SQLite、现有身份会话和受信调用方改写。来源与许可证见 workspace/upstream/{mike,workflow-schema-ref}/。dunning-billing-ref、org-lifecycle-ref、docassemble、esign-prep-ref 为成员卡中行为对照，未复制其代码。

## P14-W55 案件授权、信息隔离墙与利冲放行

- legal-rules-cn-refHybridSystem 4c0ded904c5c63a15c5820ac5e2c9df8c522a596，backend/apps/cases/services/case/case_visibility.py 的指派和显式授权并集、backend/apps/organization/models/{team,law_firm}.py 组织关系转写为 cases/access.js 与 assignments.js。无主案、一般管理员均无自动读权。未复制 Django 或身份库。
- evidence-fmt-ref (law-review-local) a962ac9a700952934ba2ca680f2f62f656842370，app/cases/case_walls.py 的 hidden_case_ids、exclusion_clause、set/remove、break_glass；app/cases/conflicts.py 的 visible_hits、enforce_clearance、decide；app/core/security.py 的 has_for_case、require_case_access、_owned_case 转为 cases/walls.js、access.js 和 registry.js。本地 SQLite、现有工作区身份、短期只读、逐次投影。未引入额外服务。
- legal-rules-cn-refHybridSystem 的 MIT 文本后另附三项禁止性条款（2026-11-29 起适用），该源仅借鉴组织关系与可见范围思路，独立实现，未搬入源代码。对外分发适用性 UNKNOWN，发布前另审。evidence-fmt-ref 为 MIT。两仓许可原文依次如下。
MIT License

Copyright (c) 2026 HuangSong

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

================================================================================
附加限制条款 · ADDITIONAL RESTRICTIONS
（2026-11-29 起适用 · 中文为正式文本，英文译本仅供参考）
================================================================================

上面 MIT 条款的授予，以遵守本节三项禁止性条款为条件。任何取得本软件副本的人
（个人、律所、公司或其他组织，下称「使用者」）均受其约束。

本文件首部版权声明所载之著作权人，下称「作者」。

--------------------------------------------------------------------------------
开源的目的（三禁止的立法理由；本节本身不额外增加限制）
--------------------------------------------------------------------------------

作者公开源码，是为了**推动整个法律行业的技术进步**：让更多律所、更多团队读到、改到、
用到这套工具，把那些本该交给机器的重复劳动交出去，把时间还给律师。这是本项目开源
的唯一目的。

作者不打算靠它卖钱——为此才把自己的部署服务费压到只覆盖「踩过的坑和时间」的程度。
同样地，**任何人也都不应当靠它赚钱**：想靠它盈利、靠它开店、靠它接单发财，正是本节
要拦下的东西。如果一份副本最终变成某个人的商品，那它就没有再被传播的价值。

如果公开不是为了推动进步，而只是让别人拿去卖——那就不再符合作者提供源码的本意，
下文三项禁止性条款就是为这件事写的。

一、禁止打包对外提供服务

    使用者不得将本软件（含其修改版、衍生版、裁剪版、二次封装版，以及与其他代码、
    模型、数据、界面、硬件组合后的产物）打包、封装、部署、托管或镜像化，向使用者
    自身以外的第三方提供本软件的能力。包括但不限于：

    (1) SaaS / 多租户在线平台、在线工具站、对外开放的 API 或 MCP 服务；
    (2) 云镜像、一键部署镜像、托管实例（无论是否需要注册、是否免费试用）；
    (3) 上架应用 / 插件 / 模板市场分发的分发物；
    (4) 交付给客户的一体机、私有云、内网部署实例或容器编排模板。

二、禁止转售

    使用者不得出售、转让、出租、出借、赠与、分销本软件或其任何副本（含修改版、
    衍生版、裁剪版、二次封装版）；也不得将其作为独立商品、商品的主要价值成分或
    主要卖点对外销售——包括与硬件、服务、数据、咨询、培训打包销售，从而实质性地
    销售本软件的情形。

    其中「出售」指以任何名义、在任何渠道进行的**有偿转让**，包括但不限于：

    (1) 闲鱼、转转、多抓鱼等**任何二手交易平台**上的挂牌、私聊成交、竞价与拍卖；
    (2) 淘宝、拼多多、京东、Shopee 等电商平台，以及有赞 / 微店 / 公众号商城 /
        社群接龙等个人店铺；
    (3) 应用市场、插件市场、模板市场、开发者市场等任何分发渠道；
    (4) 公众号、知识星球、QQ / 微信群、代码托管平台、网盘里的「付费分享」「付
        费下载」「付费入群取源码」；
    (5) 以「代拍」「代下载」「代打包」或「部署服务 + 顺带交付源码 / 仓库镜像」等
        名义变相出售。

    即使标价低于作者公布的部署服务费，甚至自称「回血价」「甩卖价」「打包价」
    「清仓价」，只要发生了有偿转让，就属于本节禁止的出售。

三、禁止向他人收费

    使用者不得就本软件本身（含其修改版、衍生版、部署、运维、定制）向任何第三方
    收取任何费用或等价对价。包括但不限于：软件授权费、订阅费、席位费、使用费、
    按调用量 / 按案件量 / 按用户数计费；以及以提供本软件功能为对价的实施、部署、
    迁移、定制开发、运维、代运营、培训、技术支持收费。费用名义、支付方式（金钱、
    实物、股权、分成、置换、捆绑交易）在所不问。

--------------------------------------------------------------------------------
下列行为不受上述三项限制（属于明确允许的使用）
--------------------------------------------------------------------------------

1. 自用：使用者为自己，以及其所属的同一机构内部的成员、员工、同事，下载、
   安装、编译、修改、私有化部署、内部集成，在本机构自有或租用的服务器 / 终端上
   使用，且不向外部收取本软件相关的费用。

2. 内部执业与经营：使用者以本软件作为内部工具开展自身业务——包括律师事务
   所以本软件为当事人提供法律服务、起草文书、办理案件、做内部管理与知识管理。
   对外提供的是使用者自己的专业服务，不属于「打包本软件对外提供服务」。

3. 学习研究：非商业性的学习、教学、科研、评测、安全审计、技术写作与评论中使
   用、引用、摘录。

4. 成果使用：对使用本软件产出的文书、报告、数据、结论等成果的使用与处分不
   受本节限制（成果本身不包含本软件本体）。

5. 第三方组件：本软件使用的第三方依赖与素材各按其自身许可证授权，本节不改变其
   条款；本节同样不改变已由第三方获得授权的部分。

6. 作者：作者本人，以及持有作者书面授权的合作方，不受上述三项限制。

--------------------------------------------------------------------------------
效力、终止与例外
--------------------------------------------------------------------------------

1. 本节条款与前述 MIT 条款冲突时，以本节为准；除此之外，MIT 条款（含须随附版权
   声明与许可声明、免责担保）继续完全有效。

2. 使用者违反本节任一条款，其依本文件取得的全部权利即时自动终止，须立即停止
   使用并销毁全部副本（含部署实例、镜像与衍生代码）；已发生的违约行为不因停止使
   用而免责。

3. 需突破上述限制（商业授权、OEM、对外提供服务、收费分发等）的，须事先取得作者
   的书面许可；书面许可仅在其载明的范围与期限内有效。

4. 本节不溯及既往：2026-11-29 之前发布的版本，仍按其发布时随附的许可条款授
   权，不因本节而改变；本节适用于本仓库在该日及之后发布的版本。

5. 本节适用中华人民共和国法律（不含香港特别行政区、澳门特别行政区、台湾地区法
   律）；因本节产生的争议，由著作权人住所地有管辖权的人民法院管辖。

6. 本文件不构成法律意见；如需将本软件用于前述限制之外的目的，请先取得书面许可。
   联系方式：微信公众号「legal-rules-cn-ref」。

================================================================================
ENGLISH TRANSLATION — FOR REFERENCE ONLY; THE CHINESE TEXT ABOVE GOVERNS
================================================================================

The permission granted by the MIT License above is conditioned upon the
following three restrictions. They bind every person obtaining a copy of the
Software (an "User"). "Holder" means the copyright holder named in the
copyright notice at the top of this file.

Purpose of open sourcing. The source is published to advance the state of the
practice of law — so that more firms and more teams can read, modify and use
it, and hand repetitive work to machines. It is deliberately not a business:
nobody, including the User, is meant to make money out of the Software. Use it;
do not sell it.

1. No packaging for third-party service. The User shall not package, wrap,
   deploy, host or image the Software (including modified, derivative,
   trimmed or re-wrapped versions, and any product combining the Software with
   other code, models, data, interfaces or hardware) so as to make its
   functionality available to anyone other than the User's own organization.
   This includes, without limitation: SaaS or multi-tenant platforms, public
   API or MCP endpoints, cloud / one-click deployment images, hosted instances
   (free trial or paid), marketplace listings, and appliances, private clouds
   or intranet deployments delivered to customers.

2. No resale. The User shall not sell, assign, rent, lend, give away or
   distribute the Software or any copy of it (including modified, derivative,
   trimmed or re-wrapped versions), nor sell it as a standalone product, as the
   main value component of a product, or as a primary selling point — including
   bundling it with hardware, services, data, consulting or training where the
   effect is a sale of the Software.

   "Sell" means any onerous transfer under any name, on any channel, including
   without limitation: (a) any second-hand marketplace (Xianyu, Zhuanzhuan and
   the like), whether listed publicly or closed via direct messages;
   (b) e-commerce platforms and personal shops (Taobao, Pinduoduo, JD, Shopee,
   Youzan, Weidian, WeChat group-buying); (c) app, plugin, template or
   developer marketplaces; (d) "paid sharing" / "paid download" / "pay to join
   the group for the repo" on social accounts, knowledge communities, chat
   groups, code hosting platforms or file-sharing drives; (e) disguised sales
   such as paid re-hosting, paid re-packaging, or "deployment service that
   happens to include the source code or a repository mirror". A price lower
   than the Holder's published deployment fee — or a claim that it is merely
   "recouping costs" or a "clearance price" — does not make a transfer free.

3. No charging others. The User shall not charge any third party any fee or
   consideration for the Software itself (including its modification,
   deployment or operation): license fees, subscriptions, seat fees, usage
   fees, per-call / per-matter / per-user metering, and fees for
   implementation, deployment, migration, custom development, operations,
   managed service, training or support provided in exchange for the Software's
   functionality. The label of the fee and the form of payment (cash, goods,
   equity, revenue share, barter, bundling) are irrelevant.

Permitted uses (not subject to the three restrictions above): (a) internal use
by the User and by members, employees and colleagues of the same organization;
(b) using the Software as an internal tool to run the User's own business,
including a law firm providing legal services to its own clients — the
professional service delivered is the User's own, not the Software's
functionality provided to third parties; (c) non-commercial study, teaching,
research, evaluation, security auditing, technical writing and commentary;
(d) use and disposal of outputs produced with the Software; (e) third-party
dependencies remain under their own licenses; (f) the copyright holder named at
the top of this file and parties holding the Holder's written authorization are
not subject to the three restrictions.

Effect and termination: these restrictions prevail over the MIT text where they
conflict; the remaining MIT terms (copyright and permission notice inclusion,
warranty disclaimer) stay fully in force. Any breach terminates all rights
granted under this file immediately, and the User must stop using and destroy
all copies (including deployments, images and derivative code). Any use beyond
these restrictions requires the prior written permission of the Holder, valid
only within its stated scope. These restrictions are not retroactive: versions
released before 2026-11-29 remain licensed under the terms shipped with them.
They are governed by the laws of the People's Republic of China (excluding Hong
Kong SAR, Macao SAR and Taiwan), with disputes subject to the competent court
at the copyright holder's domicile.

MIT License

Copyright (c) 2026 刘勇

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## P13-W14 输入草稿、润色和提问回执

- K0320 对照 research-tools-ref af35c33d（AGPL-3.0）的 ComposerDraftService / commitComposerDraft 设计，按现有 threadId、SQLite 版本和受控输入重写。详见 workspace/upstream/research-tools-ref/SOURCE.md。文件标签沿用壳现有预览，启动不自动激活。
- K0113 仅按 doc-practice-ref v1.3.7 的功能记录独立编写，未复制无许可源码。调用本机 Pi 的 modelText 纯文本服务，不创建消息或转接工具。
- K0306 用自有 UserInputGate 及 R thread/items 回读已答正文，P 只保存引用和回执。宿主普通文件复制限并发，不变更插件信任边界。

## P05-W19 引语锚定和来源核验

- ooxml-redline-ref 23b848b43c15d718209a6598f0acfaf31efdefa1，GPL-3.0。ooxml-redline-ref/lib/extract.ts、quote-verify.ts 的读取规则、位置映射与匹配闭包转写到 workspace/upstream/ooxml-redline-ref/quote-matcher.js。ooxml-redline-ref/lib/citations.ts、untrusted.ts 的摘录格式和两条不可信文本提示进入同目录 citation-format.js。ooxml-redline-ref/plugin/legal/citations.ts 的放置前核验采用 workspace/citations.js 的实时案内读取、版本、歧义和失败结果。完整许可见 workspace/upstream/ooxml-redline-ref/LICENSE.txt。对外分发须处理对应源码和许可条件，不作为 MIT 代码发布。
- mike 72266139d777539ca8404b815402b87b19760d92，MIT，Copyright (c) 2026 Open Legal Products, Inc.。backend/src/modules/chat/engine/verifyCitations.ts 与 tools/documentOps.ts 的分层定位函数、索引和行尾处理进入 flow/citation-verify.mjs，修正 Unicode 扩长、页界和有序回溯。citeSources.ts:33、prompts.ts:32 的先引后答协议与 citeSources.ts 的标记检查、补录、更正及撤回规则进入 flow/citation-recorder.js 和 flow/index.js，采用原回合记录重建，不接云供应商或新数据库。许可见 flow/upstream/mike/LICENSE.txt。
- legal-work-methods-ref 4a6c651889c97cc9140580363c73e0eb17379c2b，Apache-2.0。来源分层的素材和边界见 legal-work-methods-refwork-methods/SOURCE.md，法域、现行性与法律效果不由引语字符判定。

## P13-W60 深研任务与翻译预览

- upstream-legal-ref 的 main.js 深研段（184255–185200）、抽取的 upstream-legal-ref研究原模块/legalResearchGraph.mjs，沿 P05-W16 已有 workspace/research/upstream/legalResearchGraph.mjs、research-runner.js、pi-adapter.js。复用范围、工具证据、矩阵、修补、审计、分节纯函数，不复制另一套。未发现许可授予，发行授权 UNKNOWN。
- evidence-fmt-ref law-review-local a962ac9a700952934ba2ca680f2f62f656842370，app/review/agents.py 的 answer_contract 与 validate_review_answer 经现 workspace/upstream/evidence-fmt-ref/review_contract.py 和 intake-document.js 使用。failure_diagnostic 与 _citation 的必要字段改写到 workspace/research/durable.js，以本机文书编号、修订和正文区间替代原整数页与 URL。MIT 全文沿 workspace/upstream/evidence-fmt-ref/LICENSE.txt。
- 新编排、落账、工作台、法研面板复用本机研究 API、Pi 与 docs。翻译仅依赖本机无工具无记忆的 modelText.complete，未借用闭源翻译服务。工具真实回执仅在主动登记的研究线程内收取，未获原件不得作为完整记录。引用检查只验证形式与范围，法律效力 UNKNOWN。

## P06-W10 · 电子数据与尽调 · 2026-12-13

A0288、A0291 参照defense-ref 2026-10-31 受控会话 openapi.json 的 electronic sources/profile、rows、search、classifications、evidence-lists 和 verify 契约，以及 2026-10-27 DataViewer-BUdrTU96.js 的表选择和来源交互。许可未明，仅依据可见接口和行为在既有 workspace、cases 上自行实现，未复制界面代码或不透明二进制。

A0374、A0377 参照 legal-work-methods-ref 4a6c651889c97cc9140580363c73e0eb17379c2b 的 diligence-issue-extraction Workflow、ai-tool-handoff Step 3–4 与 dataroom-watcher。三份原件及 Apache-2.0 许可在 packaging/assets-src/skills/due_diligence/references，逐件来源见 SOURCE.md。案件登记、核验、抽检和固定报告接本机数据，不执行外部平台代理指令。

## P13-W13 可续传材料上传与逐件解析

- OpenContracts 20261206_克隆，opencontractserver/document_imports/models.py 的 ChunkedUploadSession 与 ChunkedUploadPart（59–150）。Django 会话与分片生命周期按本机 Node 和既有 JSON 桥重写至 workspace/uploads.js，锁内复核状态、显式重领失败任务、原件归档与解析分离。MIT 许可沿 workspace/upstream/opencontracts/LICENSE.txt 原文。
- workspace/material-jobs.js 与 intake-document.js、intake.js 把逐件状态接到现有本机抽取器。K0157、K0445、K0554、U0245、U0328 仅按差异约束落实本机重试、预览和草稿契约，未引入另一个模型服务或远程上传平台。版本摘要用于续传、原件重试和解析代际绑定，文本可读不代表向量、预览或案件事实已核。

## P14-W04 · 邀请、申请、对象分享与离岗

acl-matrix-ref fdb81bc0e66b3a8cfbe4437eab07287b769def8a（AGPL-3.0）工作区成员原件、授权声明和改写路径见 workspace/upstream/prism-sharing/。workspace/team-access.js、sharing.js、departure.js、client/workspace-client.js 与 docs/shelf.js 同时参考 mike 72266139d777（MIT）backend/src/lib/orgs.ts、modules/orgs/orgs.retention.ts、backend/schema.sql 与 workflow-schema-ref a2a520710e7f（AGPL-3.0）backend/src/lib/orgs.ts、modules/orgs/orgs.retention.ts 和 orgs.routes.ts。二者根许可沿用 workspace/upstream/mike/、workspace/upstream/workflow-schema-ref/。原始资料保留在原模块，档案不自动销毁，跨模块未确认的交接保留待办。对外发行或联网前核对 AGPL 对应源码及同许可义务或另取授权。

## P14-W07 · 集成目录、消息渠道与组织 Webhook

- A0551 / A0552 · org-lifecycle-ref/org-lifecycle-ref @ a3fcaaf5a08baf1fc1cbd1fca8898f11e1ec2e02（AGPL-3.0），lib/org-lifecycle-ref_doc/{integrations,webhooks}、workers/webhook_worker.ex。核对 provider、事件、HMAC 与投递生命周期，独立编写 workspace/integrations.js、webhooks.js 及目录，来源详情及原许可随 workspace/assets 打包。
- A0655 · expert-catalog-ref 3.0.6 的 messaging-BN7xedfa.js、webhooks-C4jtPQxR.js 仅观察交互行为，未移植其程序、图标或依赖。workspace/client/integrations-client.js 使用宿主 React 和同一注册表。未接入厂商服务或其他模型。

## P13-W01 · 会话管理与引用
research-tools-ref af35c33d57f2d559584040d1ab7b68596a7ed8c4，AGPL-3.0，路径、许可及适配说明见 workspace/upstream/research-tools-ref/{SOURCE.md,LICENSE.txt}。session-library.js、sessions.js、composer-refine.js 与客户端、运行时和壳接线沿已有数据层实现。doc-practice-ref 未见准许复制的许可，不复制其源码；游标、标签、范围与列表检索依据验收行为独立实现。发布或联网部署前复核 AGPL 义务。

## P05-W57 · 引用呈现、双寻址、文书落引

workspace-review-ref c49b6d09（AGPL-3.0）流缓冲与 parseCitations → shell-source 的 citation-content.ts、消息映射和呈现。upstream-doc-tools c3b0dc6c（PolyForm Noncommercial 1.0.0）引文标记、参考条目和逐条汇总 → docs/citations.js。mike 72266139（MIT）格址 → docs/citations.js、flow 与 workspace 既有原件读面。ms-word-addin 0740ec39（Apache-2.0）脚注、表后锚点与目录排序语义 → docs/client/docs-client.js。完整版本、修改说明、许可原文及 NOTICE 见 docs/upstream/citations/。本段来源不得依外层 MIT 标记放宽授权，商业集成或分发前须另获 upstream-doc-tools 授权，联网或分发前核实 AGPL 相应源码义务。

Required Notice: Copyright (c) 2026 upstream-doc-tools Contributors
Required Notice: Portions derived from Kun (https://github.com/KunAgent/Kun), Copyright (c) 2026 xingyu

## P14-W56 · 案件对外通信与内部讨论

- A0523、A0518 以 docassemble 12332fcfe7bc992cff96c4b4ab993949bb632412（MIT）邮件与传真接线为基础，取分派、请求与附件映射，详见 cases/upstream/docassemble。18 件 MJML 模板来自 org-lifecycle-ref a3fcaaf5a08baf1fc1cbd1fca8898f11e1ec2e02（AGPL-3.0），原件、许可、适配与重建方法见 cases/upstream/mail-templates。
- A0479 参考 legal-rules-cn-refHybridSystem v27.30.9（2026-11-28）325f757f1ceab8acab1f8831ccfae5e10ab30080（MIT）转写群聊适配，见 cases/upstream/legal-rules-cn-ref-chat。
- A0524、A0539、A0540、A0542 核对 dunning-billing-ref-org 06446b7b07cea9877f6c50fa1a7ef568b849c4d1（AGPL-3.0）MessagingService.java、SecurityService.java、MassMailPanel.java、EmailService.java 的业务规则，仅参考接口与行为，在现 cases 独立实现。Graph 方法遵循 https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0 。
- K0561 复用 cases 现有草稿、SMTP、附件与持久任务，保持逐件确认。

## P13-W03 · 2026-12-13 · 命令、沙箱与计算

- research-tools-ref af35c33d57f2d559584040d1ab7b68596a7ed8c4（AGPL-3.0-only）与 P13-W09 共用命令入口，窗口隐藏、单回合写授权、只读缩权、独立命名的 Rust 双组件、WSL 路径与 helper 来源及变更详见 workspace/upstream/research-tools-ref/SOURCE.md、LICENSE.txt、NOTICE。
- expert-catalog-ref 3.0.6 原备份的 Nous Research 计算 runner（MIT）按两段文件与标准输入输出协议适配，见 workspace/code/SOURCE.md、LICENSE.txt。无其他代理、未许可 SSH 模块或第二 Pi。
- workflow-schema-ref 72266139d777539ca8404b815402b87b19760d92 的 desktop/src/local/supervisor.js 仅作启停检查参考。shell-source/src/main/runtime-client.ts 沿现私有 Node 单飞启动及管道收尾，增加停机等待、旧重启和健康探针失效处理，未复制外部 supervisor。

## P02-W55 · 分级催告和内部账单

A0529、A0530 行为参照 dunning-billing-reforg/dunning-billing-ref-org @ 06446b7b07cea9877f6c50fa1a7ef568b849c4d1（AGPL-3.0），上游原许可与逐文件位置见 calc/upstream/dunning-billing-ref/{LICENSE.txt,SOURCE.md}。按现有 calc 服务独立编写 dunning.js、invoices.js 和客户端两面板，在 finance.js、index.js 接入同库、访问检查和工具。上游许可不受插件元数据影响，对外发布或联网服务前复核对应源码义务。

P02-W55 随包催告文书依赖修复：补入 P02-W01 锁定 docxtpl 0.20.2（LGPL-2.1-only）技术储备原型 wheel 与源码，复用 Jinja2 3.1.6、MarkupSafe 3.0.4 原 wheel。版本、来源和许可对应见 packaging/assets-src/office-runtime/python/Lib/site-packages/docxtpl-0.20.2.dist-info/SOURCE.md 及三件 dist-info/licenses/LICENSE.txt。

## P13-W12 · 产物交付、材料身份和工具注册
K0300、K0305、K0115、K0004、K0333、U0013 按施工记录可观察行为独立实现。未引入上游 SPA、SDK 或第三方素材。workspace/selected-materials.js 与 client/context-tabs.js 复用本产品 W01 会话标识、文书版本、案卷 readWorkspacePath/resolveInside、视频任务与 atomicJson，DSH guard 通过宿主传入的精确登记和线程归属核案，不将引用写入系统提示。

## P05-W63 权威源抓取

OpenContracts，https://github.com/Open-Source-Legal/OpenContracts，20261206_克隆/OpenContracts，86e7653463ea06edb1732d38c07da24e1dbd30e6。MIT，Copyright (c) 2026 John Scrudato IV。已核仓根 LICENSE 全文，原件目录无独立 LICENSE、NOTICE 或 AUTHOR；原文保存在 data-provider/upstream/opencontracts/LICENSE.txt。

2026-12-13，opencontractserver/pipeline 下 base/base_authority_source_provider.py 的 AuthorityRequest 和 BaseAuthoritySourceProvider 形状，authority_source_providers/{us_code_provider,cfr_provider,federal_register_provider}.py 的定位与解析逻辑复制后适配至 data-provider/authority-worker.py。去除 Django、HTTP 及自动关系写入，保留版本与分项、排除注释且保留 tail，关系仅记来源，禁止把摘要视为全文。opencontractserver/enrichment/services/authority_discovery_service.py 的候选顺序适配为静态表，非 direct 映射须等待法律模块受信供给。

authority_source_providers/agentic_web_locator_provider.py 的 _run_agent 方法取公开引文、法域与查页预算语义。data-provider/authority.js 以 Node 内建 HTTPS、现宿主授权与 Pi 工具衔接，固定域名，独立地址校验，无第三方 HTTP 依赖。knowledge/client-api.mjs 只写原件引用元数据，无自动摄取。法律效力一律 UNKNOWN。

## P06-W08 · 画像待核、处理活动与实体申报

- A1162：case-collab-ref 231b281ae50d01828acc7bc07cee4f50664584f9（PolyForm-Noncommercial-1.0.0），原声明与来源见 cases/upstream/case-collab-ref-profile。核对字段和行为，沿既有 extraction.js 独立编写，未引入原程序或原提示词。
- A0320：open-legal-products/mike-workflows 20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1（MIT），方法全文与声明见 packaging/assets-src/skills/gdpr-records-of-processing。沿 cases/compliance.js 现有业务挂载扩展登记。
- A0327：anthropics/legal-work-methods-ref 4a6c651889c97cc9140580363c73e0eb17379c2b（Apache-2.0），五模式方法见 packaging/assets-src/skills/transaction_workflows/references/entity-compliance.md。改动与原许可见同目录 SOURCE.md 和 LICENSE.txt。实体登记使用 cases/entity-compliance.js 和本地表格解析脚本。

## P13-W15 备份与恢复

research-tools-ref（https://github.com/QAyong/research-tools-ref，0.7.0，af35c33d57f2d559584040d1ab7b68596a7ed8c4，AGPL-3.0），原目录无单独许可，仓根 LICENSE、NOTICE 原样存于 workspace/upstream/research-tools-ref/backup-sync/LICENSE.txt 和 NOTICE。2026-12-13 复制后适配与整合如下。

- apps/buddy/platform/sync/SyncAdapter.ts 的 readLimitedResponse 用于有上限的目录响应，归档流式读写。
- apps/buddy/platform/sync/WebDavAdapter.ts 的 WebDavAdapter 及 apps/buddy/electron/main/sync/SyncHub.ts 的互斥、取消、传输错误处理接入 workspace/backup-sync.js。改为 JS、注入 W10 固定地址运输及本机密钥接口，限定专有 backups/ 目录，临时对象经 MOVE 发布，复用本机完整归档。
- 沿用 W10 的 workspace/web-network.mjs，仅受控 WebDAV 读档使用流响应。外发授权、HTTPS、私网隔离仍有效。
- doc-practice-ref 无许可，未复制原件。workspace/maintenance.js 独立依现 video.js、video/adapters.js、video/main/services/video/videoDigestCache.js 明确路径和文件格式实现。退出、迁移及恢复沿 Juscite 原逻辑扩展。
- 保留 AGPL-3.0 义务，分发与网络服务前核实许可及相应源码提供安排。

## P05-W70 域外法查明

- CALR，https://github.com/lo-pei/China-ASEAN-Laws-and-Regulations-Database，0a29dcb63e4a5999b526cb529e31de95b702527b。交底与本地选段只供理解法域、版本和原译分离字段、条号和检索缺口。选段为 backend/app/db.py 74–114、qa.py 154–266、search.py 43–54。根目录未见授权许可。未复制原件、交底、语料、数据库、API 或模型。
- legal-rules-cn-ref legal-rules-cn-refHybridSystem 4c0ded904c5c63a15c5820ac5e2c9df8c522a596，前端 foreign-law-api.ts 仅用于核对原流程和字段。其 LICENSE 在 MIT 标题之后附有三项额外限制，禁止打包对外提供服务、转售、向他人收费。不得按普通 MIT 处理。未复制代码、账户或后台。
- 新逻辑由 Juscite 独立编写。复用现有 W01 article-lookup.js 与 verify/lawVerificationService.shared.js 可信注入点，保留原登记与限制，未从 doc-practice-ref 新复制。域外法不走中国法规承接端点。与现有知识材料索引连接，获准公开内容与案件隔离，无附带数据或账号。法律效力未核。

## P05-W03 权威引文与 CourtListener

### legal/upstream/oc_enrichment

OpenContracts · https://github.com/Open-Source-Legal/OpenContracts · 86e7653463ea06edb1732d38c07da24e1dbd30e6。MIT，Copyright (c) 2026 John Scrudato IV。仓根 LICENSE 原文在 LICENSE.txt。

2026-12-13 改编 opencontractserver/enrichment/{extractor,grammars,abbreviations,constants,authorities}.py。保留注册表与通用文法、缩写、候选键回退，改为包内相对导入，移除 Django、整站 registry 和 YAML 运行时依赖，受控启动参数提供别名、分类与补充缩写。baseline.json 节选 data/authority_mappings.yaml 中有行内别名的六个前缀，并非全库。

services/authority_mapping_loader.py、authority_equivalence_ingest.py、authority_frontier_service.py 的归属保护、双向无自环、按键领取与尝试记录语义适配到 legal/authorities.js，未带入 ORM。纯解析入口 legal/authority-worker.py 只读标准输入，在随包 Office Python 内运行，无网络、模型或 Django。

### legal/upstream/vaquill

ms-word-addin · https://github.com/Vaquill-AI/ms-word-addin · 0740ec39ffd1e1e1ef54088a11d157cf35aa541b。Apache License 2.0，Copyright 2026 Vaquill AI。仓根 LICENSE 原文在 LICENSE.txt，NOTICE 保留原文。未使用 Office.js 或 Word diff 组件。

2026-12-13 修改说明：src/features/authority/extract.ts 改编为 legal/upstream/authority-extract.mjs。保留十六组 reporter、州法信号与联邦成文法模式，增加紧挨 § 的缩写、实际 span 与分页续取，用原文切片替换 snippetAround，移除 TS、站点依赖和进程全局 lastCoverage，结果随本次请求返回。

### legal/upstream/mike-cl

mike · https://github.com/open-legal-products/mike · 72266139d777539ca8404b815402b87b19760d92。MIT，Copyright (c) 2026 Open Legal Products, Inc.。仓根 LICENSE 原文在 LICENSE.txt。

2026-12-13 将 backend/src/lib/courtlistener.ts 的 v4 查询参数、判例压缩、意见页、citation-lookup 和三字段查询改编到 legal/courtlistener.js。参考 backend/schema.sql 的 courtlistener_citation_index、src/modules/user/user.routes.ts / user.courtlistener.ts 的连接器状态和 src/modules/chat/engine/tools/courtlistenerTools.ts 五工具语义。去除 Supabase、R2 和外部缓存。采用宿主钥匙串、本机 SQLite、固定官方域名和 DNS/TLS 限制。只核单项意见文本，不判断法律效力。无附带数据、密钥或服务授权。

## P01-W07 · A0254 / A0293 / K0317
字幕播放与引用、聊天录屏台账及任务文件回点独立实现。research-tools-ref af35c33 的 transcript-player 受 AGPL-3.0-only 约束，doc-practice-ref v1.3.7 录屏台账未核到复制许可，均只取功能需求，未引入其实现或 ArtPlayer。详见 workspace/video/LEDGER-SOURCE.md。复用 W12 材料登记、现有 Pi 同会话、docs 导出及随包 Office Python，无新增第三方依赖。

### A0263 / K0474 / A0284

- case-reasoning-ref e387a4f7b6b219a276e4b65fcb1deac7619f1cc1，backend/app/services/{video_comparison,aigc_sampling,forensic_runs}.py。未确认复制授权，仅参考技术候选、采样覆盖和追溯需求，未移入材料或模型。workspace/video/forensics 独立实现，DCT 感知哈希、ORB 与仿射一致性检验仅作为抽样技术线索。无双模型权重时不报告检出率。
- defense-ref水印审计接口及二进制仅作需求线索，未执行、未复制。结构处理、淡彩掩膜与正片叠底三个 MIT 来源、版本、改动和原许可见 workspace/vendor/watermark/{SOURCE.md,LICENSE.txt}。保留原件、技术储备原型本和处理记录。派生文件可能仍含未引用的对象，不用于安全涂销。
- packaging/scripts/stage-watermark.py 按明确版本装配来自 PyPI 的 Windows x64 原轮子。numpy 2.4.6、Pillow 13.0.0 沿用离线库，新增 lxml 6.2.1、packaging 26.4、pikepdf 10.11.0、opencv-python-headless 5.0.0.93。各轮保留 dist-info 内许可和第三方声明，分发时保留依赖内所有原文。未采用 PyMuPDF。

## P14-W05 协作者、会话快照、私有访问与对外交换

以下只取行为约束。独立实现于 workspace/sharing.js、session-snapshot.js、share-download.js、upload-links.js 与客户端，使用本项目的团队权限、案件隔离、文书原生修订、去敏任务及运行时路由。未移入第三方源码、图标或模板。

- org-lifecycle-ref a3fcaaf5a08baf1fc1cbd1fca8898f11e1ec2e02（AGPL-3.0），资源级受邀人、修订/只读及撤销。
- mike 72266139d777539ca8404b815402b87b19760d92（MIT），会话只读投影及私有对象权限。workflow-schema-ref a2a520710e7fd3412fd50c10db500acd8645fd41（AGPL-3.0），私有内容授权、打开与审计记录。
- acl-matrix-ref fdb81bc0e66b3a8cfbe4437eab07287b769def8a（AGPL-3.0），确认去敏副本、下载时限与撤销。
- legal-rules-cn-ref legal-rules-cn-refHybridSystem 4c0ded904c5c63a15c5820ac5e2c9df8c522a596，backend/apps/message_hub 内 models/upload_link.py、services/client_upload_service.py、api/public_upload_api.py。许可含 2026-11-29 附加限制，非普通 MIT。仅参考客户上传与交付清单行为。

## P13-W22 建案计划与材料流入

以本仓 cases/intake.js、registry.js、mail.js、mail-worker.py、extraction.js 与 workspace 和 cases 客户端为基础编写。按 代码精读-20261206 / 分包施工 / 施工包 / P13-W22 同号记录复核行为。K0049（dunning-billing-ref 建案）与 U0091 只取字段及人审保护语义，未导入上游代理、SQL 或迁移；K0374 采用先预览后提交，不删除旧案；A0820 复用原画像抽取与授权，计数不等于库完整性。K0179、U0352 用 Python 标准库 imaplib 与 email 实现增量、嵌套附件枚举，K0546 复验发送确认与不明状态，不授予自动发信。没有新增外部源码、二进制或授权，所列原项目许可不变。

## P06-W11 银行流水、发票草稿、对账与参数报表

- A0383 的解析源和改动登记见 legal_document_formatting/SOURCE.md 与 upstream/evidence-fmt-ref/LICENSE.txt。calc/finance-import.js 与 finance.js、invoices.js 接入同库流水、分配和凭证，参考 dunning-billing-ref-org 06446b7b07cea9877f6c50fa1a7ef568b849c4d1 的 ImportBankStatementFrame、BankTransactionMatcher、BankTransactionProcessor、InvoiceService 行为，独立实现。
- A0543 的 calc/invoice-worker.py 适配 invoice-github 2dac8adb3e4d256bd63356e32b3151ea7e8bea9e 的 app/domain/money.py 与 app/adapters/providers/rule_provider.py 中金额对象、字段别名和 XML 解析。多 XML、OFD 及 PDF 附件、命名空间、逐项税率与限额按本地环境重写。MIT 原文见 calc/upstream/cn-invoice/LICENSE.txt。核对上述 dunning-billing-ref-org 的 dunning-billing-ref-client/.../utils/einvoice/EInvoiceUtils.java 687–708、859 行的附件处理行为。未接税务查验或签章验证。
- A0250 的 workspace/finance-sort.js 和共享 pdf_worker.py 独立实现。legal-rules-cn-refHybridSystem 4c0ded904c5c63a15c5820ac5e2c9df8c522a596 的 backend/apps/finance_doc_sorting/api、README.md 3、9 行及 services/{classifier,reconciler,exporter}.py 仅供行为参照。原仓 MIT 标头后附条件，未复制代码、提示词或资产。
- A0547 参照上述 dunning-billing-ref-org 的 ReportCatalog.java、dunning-billing-ref-server-api/.../ReportServiceRemote.java 678、686、702 行和 entities/V2_3_0_19__AddReportPrivileges.java 的目录与角色分级。workspace/reports.js、docs/reports.js 独立实现。上述 dunning-billing-ref-org 原件为 AGPL-3.0，许可见 calc/upstream/dunning-billing-ref/LICENSE.txt，未复制 Java 源码。旧 XLS、XLSX/ODS 写出使用已有 SheetJS xlsx 0.20.3 依赖。

## P13-W02 工具授权、文本出站复核、确认卡、回答与引用

- 仅调研行为，独立实现，无第三方代码、模型、资源、词表或新增依赖入库。doc-practice-ref upstream-doc-ref/source/out-tests/main 下 services/ai-assistant/graph/{toolAuthorization,agentConfirmationState,agentConfirmationPersistence}.shared.js、services/ai-assistant/{answerEnvelopeService.js,answerEnvelopePersistence.shared.js}、domain/ai-assistant/answerEnvelope.js、ai/middleware/piiSanitizer.js，未确认复制许可（UNKNOWN）。本仓 workspace/selected-materials、confirmations、answer-envelopes、privacy-control 及 client/governance 依现有 DSH、会话与文书接口编写。
- research-tools-ref af35c33（AGPL-3.0-only）仅参考行为，未移植源码。MCP 目录与授权沿用 Juscite runtime 自有 provider、PiToolCatalog、DshPluginHost 与 ApprovalGate。A0664 的外部服务线索仅来自施工单，未访问私有工程，未纳入引擎。两槽并发及文本复核依本仓 privacy 服务接口与自编合成夹具验证。
- 严格文本复核限已签发文本副本，不代表普通 Pi 回合经过出口复核，不能作为已匿名化的保证。实际引擎及全链复核另验。

### P02-W17 材料解析与媒体（版面模型另列）

A0972/U0036 沿用 P01-W01 的 doc-practice-ref v1.3.7 文档解析闭包，ESM、PPTX、Word 及 Mammoth 1.12.0（BSD-2-Clause）兼容改动详见 workspace/parsing/doc-practice-ref/SOURCE.md。A1297 与 A0989 复用现视频拆解、frameVision 和本机字框，新增按端点、模型、协议与配置代次的图片测试及拒绝记忆。A0990 只参照 doc-practice-ref v1.3.7 out-tests/main/api/ai-assistant/aiSendMessageAudio.shared.js 草稿语义，独立编写时间戳与附件。原 doc-practice-ref 来源无授权声明，不追加宽许可。

A0993 沿用 video/main/services/transcription 的服务内核，保留旧讯飞专线与测试，不将专线当成标准协议。阿里服务按 https://help.aliyun.com/zh/model-studio/fun-asr-recorded-speech-recognition-http-api 及 https://help.aliyun.com/zh/model-studio/get-temporary-file-url 复核，原 aliyunFunAsr.js 补任务编号与恢复。讯飞标准通道按 https://www.xfyun.cn/doc/asr/ifasr_new/API.html 独立接入 v2，使用应用编号与签名密钥。两云仅用本地合成端验证，未连接真实账号或验证计费。凭据经插件命名空间，状态由密钥库存在性查询返回。


#### A1291 结构识别及离线挂载修复

本仓按官方 PPStructureV3 3.6.0 的预测接口适配。参考 PaddleOCR-v3.6.0-0006f787 与 https://github.com/PaddlePaddle/PaddleOCR/tree/v3.6.0 （Apache-2.0）。video/layout.lock.json 列出官方 Windows CPython 3.11 GPU wheel、引擎依赖和十个模型来源。未将模型、NVIDIA 库、Python 环境打入本仓，各自使用及分发条件独立。旧 OCR 目录保持不变。

部署需 Windows x64、适用的 NVIDIA 驱动及 uv。仅部署人员显式执行 `py -X utf8 packaging/scripts/prepare-layout.py <不存在的独立目录>` 才联网获取依赖和模型，在进程启动环境设置 `JUSCITE_LAYOUT_HOME` 为该目录绝对路径。运行时按本地模型及包版本检查，预热时核实 GPU。无独立环境则仅沿用原有普通 OCR，显式版面请求返回不可用。每页保留机器结果、原图坐标、表格与图像预览，原件和修订为准，不代表人工核定。

A0995 随同修复。原 web-reader 依赖因 node_modules 忽略规则从干净归档中丢失，改用可离线载入的 Node 26 依赖包，工具、版本、许可证及原料清单见 workspace/vendor/web-reader/{SOURCE.md,LICENSE.txt,dependencies.lock.json}。沿用原受限网络通道。

## P14-W51 连接器与模型凭据

以下来源均在竞品情报工作区/产品/juscite线/1-关注 下仅对照行为，按主审改口独立编写。未复制上游代码、文案或运行资产，无新增发布依赖。
- A1009 对照 mike/20261206_克隆/mike（LICENSE 为 MIT，Copyright (c) 2026 Open Legal Products, Inc.）backend/src/lib/mcp/oauth.ts 的 startUserMcpConnectorOAuth、completeMcpConnectorOAuthAuthorization、refreshOAuthAccessToken，servers.ts，modules/user/user.mcpJobs.ts 与 modules/chat/engine/tools/connectorApprovals.ts。workspace/connectors.js 使用本机可信主体、SQLite、系统凭据桥和受限 HTTP 实现授权、刷新与写审批，PKCE verifier 仅驻留内存。
- U0190、A1108 对照 research-tools-ref/20261206_克隆/research-tools-ref（AGPL v3）apps/buddy/service/src/providers 下 AuthInteractionService.ts、HostCredentialStore.ts、ProviderService.ts、createBuiltinProviderInstance.ts。runtime/src/credentials 与现 Pi 装配依本机 @earendil-works/pi-ai 的 CredentialStore、AuthInteraction、Models 实际接口独立实现，多提供方共用同一目录。
- K0193 仅静态核对 expert-catalog-ref/juscite-expert-catalog-ref-261206-v3.0.6/source/dist/electron-main.mjs:18817 的 registerMcpOauthCallbackIpc（许可 UNKNOWN）。shell-source/src/main/mcp-oauth-loopback.ts 和 IPC 接线使用 Node 内建回环监听，授权码留在主进程与受控运行时之间。

### P13-W180 日期间隔与金额普通读法

K0406/F104、K0407/F105 仅取行为定义，按本仓 calc/arithmetic.js 的 parseDateStrict、addMonths、parseYuanToCents 实现，未复制外部代码或新增依赖。使用 UTC 日期序差，整月从较早日对齐，目标月无对应日则以月末为准；折合年只按整月除以十二。普通读法分四位组、保留负号和非零小数，不能替代票据。财务大写通过既有 Q03 amount.words 取得，不重复实现舍入。

## P08-W05 计算器与费率表

- A0302 将 legal-work-methods-ref 4a6c651889c97cc9140580363c73e0eb17379c2b 的 employment-legal/skills/wage-hour-qa/SKILL.md 问答及分类核查框架适配在 packaging/assets-src/skills/contract-domain-labor/references/wage-hour-qa.md。Apache-2.0，改动与许可见资产相邻 SOURCE.md、LICENSE.txt。工资差额算术沿 calc 现有分数口径实现，未核定法域、赔偿或时效。
- A0439 仅核对 case-collab-ref 231b281ae50d01828acc7bc07cee4f50664584f9 的 src/modules/tools/lib/lawyerFee.ts 所示报价行为，原件 PolyForm Noncommercial 1.0.0，另指向 lawtools.top，未核独立授权。A0532 与 A1281 仅对照 dunning-billing-ref-org 06446b7b07cea9877f6c50fa1a7ef568b849c4d1 的 FeeScaleCalculator、FeeScale/Bracket 和计算插件行为（AGPL-3.0）。两者均未并入源码、文字或资源。calc/calculators.js、fee-scales.js 和 service.js 利用本仓 BigInt、现有分段算术、SQLite 与受控 DSH 分派独立实现；报价模板为可编辑示例，非收费依据。
- A0817 依据国务院令第 481 号第十三条的费用结构自行实现参数化试算，不取许可未明来源。K0174 沿本仓原 RPC 及可选同源目录，绝不按名称推算；A0819 裸 N 与本仓 runtime/src/modules/legal-calc.ts 的 serviceHalfMonths 对齐，A0818 原交通/人伤核不改。所有个案法律适用为 UNKNOWN。

## P01-W08 A1043 浏览器工具

- 仅对照 upstream-doc-tools 20261206_克隆 upstream-doc-tools/skills/web-access/scripts/cdp-proxy.mjs 的操作覆盖范围。原 LICENSE 为 PolyForm Noncommercial 1.0.0，Required Notice: Copyright (c) 2026 upstream-doc-tools Contributors。未采用原件、原文或服务端入口。
- 对照 expert-catalog-ref 3.0.6 发布件 runtime/app/resources/runtime/_internal/tools 下 browser_supervisor.py、browser_dialog_tool.py、browser_extension_router.py、browser_camofox.py、browser_lightpanda.py 的弹窗、跨框架、已绑定控制器和会话行为。施工卡列 MIT，发布件 source/package.json 未标此许可，未引入其中代码和资源。
- workspace/browser.js、browser/、client/browser-controls.js 独立实现，CDP 通信依据 [ChromeDevTools protocol](https://github.com/ChromeDevTools/devtools-protocol/tree/master/pdl/domains)。私有管道复用，无监听，授权来源内的 GET 走现 web-network 出站控制。未开放页面任意代码、任意本地文件设置、凭据和签署操作。扩展、Camofox、Lightpanda 需宿主显式配置具备授权隔离的控制器，未打包浏览器或扩展服务。网页源与下载登记到当前案卷的 registry 文件区，selected-materials.js 以 storage 区别旧 workspace 文件，图片走宿主附件通道。

## P01-W08 · 文档侧 A0873 / A0879 / A0902 / A1230 / A1245 / U0284

取材根为竞品情报工作区/产品/juscite线/2-观察。以下只作设计行为核对，新增代码由 Juscite 独立实现，无外部代码、提示词或资产拷入。

- workspace-review-ref/20261206_克隆/workspace-review-ref，根 LICENSE 为 GNU AGPL v3。实读 backend/src/lib/chatTools.ts 的内部标签、对象映射、字符回查、批量读取和上下文构建段（97–133、459–474、590、1207–1229、1298–1361、1497–1516、2463–2625），以及 backend/src/routes/projectChat.ts 入口。对应 workspace/documents.js、research.js、index.js。只按选择回执与本轮授权读取，不采纳历史替代原文或直接传输整份 PDF 的做法。
- evidence-fmt-ref/20261206_克隆/law-review-local，根 LICENSE 为 MIT，Copyright (c) 2026 刘勇。实读 app/review/context.py 579–928、970–1003、1039–1088、app/review/chat.py 51–69、app/core/text.py 7–17。对应 workspace/review-context.js、research.js 和 client/research-client.js，在现有材料问答和历史核对链增加明确指代、双提示、规则摘要及重锚。沿用仓内已归源的问答 worker，不增加 Python 解析入口。
- 复用本仓 selected-materials.js、session-library.js、citations.js（extractFile 和 extractFileDetailed）、docs/docx.js、现有 unpdf 文本提取及 intake-document-worker.py 隔离调用随包 PDFium 与 Pillow 生成授权选页。仅浏览器专属 registry 回执按本包 browser/registry.js 映射；其余仍沿用旧目录约束。图像只报告已渲染，送达以宿主实际内容块为准。

## P01-W08 • A1044 — desktop preset and Pi tool image support

The Windows x86_64 payload in workspace/computer-use/bin/win32-x64 comes from trycua/cua, cua-driver-rs-v0.20.0, bb8c86049cad1bf0853c6d25c03c14875d0d047f (MIT). Original release contents, license and source link are colocated. Only the native MCP configuration owner installs the opt-in lazy server. No installer, external agent configuration changes, or automatic update. Status and settings use the existing workspace plugin, shell bridge and runtime catalog. Takeover retires a server only after its disabled configuration is confirmed. Images reuse the existing scoped attachment store and Pi message projection. Tool receipts contain references, never inline base64. Tool, credential and delivery permissions are not inferred from the presence of the files.

## P14-W57 接案与问卷协作

取材根 <local-workspace-archive>
- A0475–477 对照 1-关注/mike/20261206_克隆/workflow-schema-ref（LICENSE，AGPLv3）。backend/src/modules/intake/ 下 intake.requests.ts:79,122,140,167,227,299、intake.routes.ts:109、backend/migrations/20261104_02_intake_resolution_reply.sql 与 docs/intake.md → cases/intake-requests.js、mail.js、client/intake-board.js。intake.inbound.ts:77,203,329、intake.inboundStore.ts:45、intake.mailbox.ts:123,398,509、intake.webhooks.routes.ts:21、docs/intake-automation.md → cases/upstream/intake-channels/index.js。intake.agent.ts:112,154,166,183,229、intake.automationJob.ts:123,138,862、intake.reply.ts:178,536、docs/intake-agent-design.md → cases/intake-agent.js。
- A0452、515、516、521、522 对照 2-观察/docassemble/20261206_克隆/docassemble（LICENSE.txt，MIT，Jonathan Pyle）。docassemble_webapp/docassemble/webapp/ 下 interview/{helpers.py:699,views.py:507}、monitor/{hooks.py:26,163,views.py:237}、main/api.py:41、docassemble_base/docassemble/base/functions.py:1410 → cases/interviews.js、interview-collaboration.js、interview-guest.js、client/interview-runner.js。sms/views.py:9,72,81 → cases/interview-channels.js。
- 依据主审改口只参照行为，代码独立实现，未将上述第三方程序、依赖或素材纳入发布物。仅合成对端，法律真实性及身份 UNKNOWN。
- 渠道规范和公开测试向量见 [Twilio](https://www.twilio.com/docs/usage/security)、[Twilio validator](https://github.com/twilio/twilio-python/blob/main/twilio/request_validator.py)、[Slack](https://docs.slack.dev/authentication/verifying-requests-from-slack/)、[Bot Connector](https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-authentication?view=azure-bot-service-4.0)、[Graph](https://learn.microsoft.com/en-us/graph/delta-query-messages)、[Gmail](https://developers.google.com/workspace/gmail/api/guides/sync)。

## P14-W14 文书人工复核与协作治理

仅对照行为，依主审改口以现仓 Node、SQLite 和 React 独立实现。未拷入 AGPL 程序、依赖或素材。取材根 <local-workspace-archive>

- A0183 对照 2-观察/org-lifecycle-ref/20261206_克隆/org-lifecycle-ref（LICENSE.md，AGPLv3）lib/org-lifecycle-ref_doc/documents/documents.ex:274–356、379–435（顺序、回退、权限和事务日志）、documents/approval.ex:18–31、organisation/enterprise.ex:37–44、478–493、540–566（节点配置与删除）→ docs/approvals.js。批移除按最终节点集合校验，规避原例逐项沿用旧人数。
- A0092/G015 对照 1-关注/acl-matrix-ref/20261206_克隆/acl-matrix-ref（LICENSE，AGPLv3）backend/src/routes/approvals.ts:42–82、modules/approvals/approvals.policy.ts、approvals.service.ts:434–552 → docs/approvals.js、client/approval-review.js。用户显式配置规则，冻结文书与流程版本，输出只作人工复核。
- A0026 对照同源 backend/src/routes/approvals.ts:24–29、120–129、modules/approvals/approvals.service.ts:434、492–526、581 → docs/public-approvals.js、runtime/src/server/http-server.ts，256 位一次决定链接与白名单条目。
- A0485 对照同源 backend/src/modules/documents/documents.routes.ts:66–72 → docs/governance.js、docs/index.js、docs/share-access.js、workspace/sharing.js。沿用案件授权、W04 受信邀请及 T05 访客授权，权限和历史作者分列。

## P14-W52 IM 配对、审批与渠道消息

独立实现。沿用本仓 W07 身份与外发授权、确认卡、材料选择器、宿主凭据库及 W51 后的 IPC 代理。未复制参考项目代码、图像、模板或新增依赖。
- 施工方案补读源码 hermes渠道原模块-a58c96e 的 gateway/platforms/event.py 77–105 与 base.py 3851–3868 只核对消息与分派职责。抽取目录未见许可，许可 UNKNOWN，未引入 Python 实现。WhatsApp 与 BlueBubbles 仅为示例，未启用。
- upstream-doc-tools 20261206_克隆/upstream-doc-tools/apps/desktop-upstream-doc-tools/src/main/claw-runtime.ts 940–976 和 claw-runtime-helpers.ts 325–343 仅比对产物发送意图。根 LICENSE 为 PolyForm Noncommercial 1.0.0，未取代码。workspace/channels.js 只取明确选择的当前版本与绑定消息，禁止回捞历史附件。
- workspace/channels/feishu.js 独立对接注册与 IM 字段。参考 https://github.com/larksuite/cli/blob/main/internal/auth/app_registration.go 与 paths.go（MIT）、https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/im-v1/message/list 及同目录消息与文件协议。
- workspace/channels/worker.js 仅参照 https://github.com/Tencent/host-bridge-weixin/blob/main/docs/protocol.md 与 https://github.com/tencent-connect/bot-docs/blob/main/docs/develop/api-v2/server-inter/message/send-receive/send.md 的协议。微信收件，QQ 机器人凭据授权后发文本，飞书收件与逐件文本及附件发送。默认关闭，需逐项人工同意。协议核对与合成回执不代表生产可用。

## P13-W101 本机安全事件、取证运行与规则评估

- A0214 对照 evidence-fmt-ref law-review-local a962ac9a700952934ba2ca680f2f62f656842370 的 app/storage/db.py record_security_event（MIT，刘勇 2026）。workspace/security-events.js 保留最少安全事件字段、独立表和无级联语义，授权变更写入失败时拒绝操作。在现 team-access、access、cases/walls.js 事务处独立实现，文件与密钥写失败沿原服务回滚，不保证跨文件断电原子。
- A0262 对照 case-reasoning-ref e387a4f7b6b219a276e4b65fcb1deac7619f1cc1 的 backend/app/api/local_forensics.py、services/forensic_runs.py 与 aigc_sampling.py。未见仓库级授权，THIRD-PARTY-NOTICE.md 另列特定模型和示范素材限制。workspace/video/forensics/runs.js、aigc_sampling.py 依现 Node、FFmpeg、OpenCV 与视频 worker 独立实现，未并入上游代码、模型、样例。P07-W12 权重、标签及推理须另验；缺模型明示 model_missing。
- A0323 对照 acl-matrix-ref fdb81bc0e66b3a8cfbe4437eab07287b769def8a 的 backend/src/modules/compliance/compliance.routes.ts 与 compliance.service.ts（AGPL-3.0）的开始、重连、停止和互斥范围语义。沿本仓 workspace/compliance.js、completeTurn 与逐项报告独立实现，无外部代码。A0631 对照 mike 72266139d777539ca8404b815402b87b19760d92 的 backend/src/app.ts（MIT），仅回归本机限速与既有资源阈值，未引入远端分道、密钥或存储服务。

## P01-W06 视频档案、纠词、视觉与本地口述

- A0204 参照 case-reasoning-ref 20261206_克隆 backend/app/api/local_vision.py:20–29 的未配置及来源拒绝语义。仅见 THIRD-PARTY-NOTICE.md，未确认其源代码复制授权。保留 DSH 的鉴权与视频宿主，不引入额外监听。
- A0621 doc-practice-ref 261205 v1.3.7 out-tests/main/api/ai-assistant/aiSendMessageVideo.shared.js 仅核对档案字段和预算。A0599 stale-rules-ref 261205 v0.3.24 out/main/index.js:5964、26695、26753、26951–27010、27203 仅参考本案限定与同音候选。来源未见复制授权，视频档案、授权续读与候选逻辑均独立实现。pinyin-pro 3.26.0 MIT 文件见 workspace/video/vendor/pinyin-pro/SOURCE.md 与 LICENSE.txt。
- A0958、A0959、A1289 stale-rules-ref SpeechModelManager、speech-sidecar、pcm-worklet-nQ1I_vL4.js 只核对协议。JS 安装、会话、工作进程与采音均独立实现。未改文件 ASR。仅复用两项有 Apache-2.0 声明的 Sherpa 1.13.5 子包，内含 ONNX Runtime 1.27.1，详见 workspace/video/vendor/speech-sidecar/SOURCE.md、packages/LICENSE.txt、ORT-LICENSE.txt 与 ORT-ThirdPartyNotices.txt。补读源码/stale-rules-refASR原闭包/source-catalog.json 提供逐件完整性元数据，归档 160816194 字节、解包四件合计 240193660 字节，模型再分发权 UNKNOWN，不打包。
- G030 复用现 W17 端点、协议、配置版本的实测结果、凭据库和已审副本，可图直读与本机 OCR 分路。probes/fixtures/P01-W06/zh.wav 是 Windows 本机离线中文语音合成输出，仅用于合成测试，不进插件。

## P11-W53 · 2026-12-14

- workspace-sync-refAI/juscite-workspace-sync-refAI-261206-v1.2.3/source/src/localshell.js（decodeOutput、makeTailSink、describe、_killTree、run）、browser.js（open、act、closeAll）、snapshot.js（收集、引用、分页）对照开发命令与浏览器行为。该项目 package.json 为 UNLICENSED。仅参照行为，基于本仓 runtime/src/tools、workspace/browser.js 与 browser/cdp-proxy.mjs 独立实现，无复制或新增分发其源码。另参考 https://github.com/sindresorhus/execa 和 https://github.com/microsoft/playwright-mcp 的命令参数与独立浏览器上下文设计，不引入代码或依赖。
- new-litigation-visualization 3.1.0，viz-ref，AGPL-3.0-only，plugins/viz-ref-viz-dsh/index.js 与 lib/{run,env,python}.js 用于核对运行与产物协议。viz/upstream/viz 及高级脚本界面为本仓独立实现。技能沿用 PREP-02 的 7 份随包资产及许可。课件技能只保留具名未安装提示。修改 viz-ref-fact-chronology-master 的 scripts/check_base.py 和 scripts/build_page.py 跨盘比较，来源、修改说明与原许可见该资产目录及 SOURCE.md，未更改原权利声明。

## P12-W80 微信 iLink 收件、绑定、回合与逐件回稿
- A1302。沿 P14-W52 channels.js、channels/store.js、channels/worker.js 和 client/channel-install.js 扩展，另加 channels/inbound.js 与 inbound.cjs。仅参考 hermes 渠道 a58c96e gateway/platforms/base.py 的入件与取消行为，以及 upstream-doc-tools（PolyForm-Noncommercial-1.0.0）兼容标记约束。未移入上述代码、调度器、SDK 或提示词。
- A1304。协议对照 hermes-official-plugins 4dd02de3c380f04ec8980f18dd3df14fbfb4028c（MIT）weixin/adapter.py 的二维码、消息、上传与文件项格式，以及 Tencent/host-bridge-weixin src/api/types.ts。独立 Node 实现，使用内置 crypto 处理协议指定的 AES-128-ECB、base64(hex) 和明文 MD5，摘要只作协议字段。无额外运行时或第三方资产。账号凭据与上下文只交原 keychain，消息进程不接收账号凭据。默认草稿；仅主动收取且明确授权的本人单聊可在绑定案件会话产生无工具回合。音频按文件，不宣称原生语音、普通群/历史或真实平台送达。

## P05-W11 检索计划与目的排序
- A0974、A0987、精排。doc-practice-ref 1.3.7 本地比对 out-tests/main/services/ai-assistant/retrievalQueryExpander.js（143、189、237）和 dynamicRetrievalPlanner.js（251、388），以及 main/knowledge/retrieval/rerankService.js（79、117、177）。未确认分发许可，仅按规则扩展、相似度阈值、计划限制、保序回退等行为独立实现，无外部提示词或模型资产。knowledge/retrieval-plan.mjs 复用本项目现有 rerankChunks、materials-owner 与工作区 preflight，调用地址取配置完整 URL，发送内容在确认前可审阅。
- U0253。legal-sidecar-ref 本地 20261206 克隆 src/legal-sidecar-ref/retrieval/query_v6.py（Apache-2.0，实核 _candidate_score 第 518 行、_duty_reports 第 1454 行）。knowledge/capsules.mjs 按用途、词重叠、精确标识及义务缺口语义独立编写，未复制 Python 代码、索引或数据库。A1202 不承诺旧版协议。证据为检索候选，仍需核验原文、时效和矛盾。

### P05-W12 · 案卷问答、引用位置与库组

- A0975、A0976。对照 upstream-doc-ref 中 out-tests/main 下 services/knowledgeQaService.js、citationService.js 及 knowledge/retrieval/{scopeScan,contextAssembly}.js、knowledge/citation/bindCitations.js、knowledge/positioning/buildPositionRefs.js 的问答行为和 120 块、12000 字边界。根目录和 source 未见许可证，未引入源代码、提示词或新模型核。knowledge/qa 与工作台原件版本管理独立实现，复用本仓材料、隐私预检、Pi 文本与 PdfJsPreview。PDF 文字块按 pdf.js viewport 变换，OCR 仅用已有版面图像和块关系。
- A0939。参照 juscite-cn-legal-ref-261205-v0.3.17 的 skills/fengxiaoqing-expert-generate/SKILL.md 中多库并查与分段展示行为。未见复制许可，未纳入原文、书本、外部服务或人物身份。
- A0449。OpenContracts 86e7653463ea06edb1732d38c07da24e1dbd30e6，MIT，Copyright (c) 2026 John Scrudato IV。opencontractserver/corpuses/models.py:2922 与 services/corpus_groups.py 的实时授权交集仅供行为对照，无代码迁入。已有 KS 许可仍适用，ks/dist/server.mjs 在原服务连接增加 wiki_group、wiki_group_member 和受限目录/组操作。调用方在 knowledge/qa/groups.js 按实际会话与 team ACL 过滤。K0256 保留原 search、page、raw 协议，team_id=local 不表示多租户隔离。WP4.4 和 WP8.5 验收样本使用合成文本，手选本机清单不代替团队发布。

## P07-W12  本机媒体核验与原件导出

- 对照 case-reasoning-ref backend/app/services 下 aigc_detector、aigc_preprocessing、aigc_comparison、local_audio、forensic_runs、forensic_pdf 与 app/api/content_matters、local_forensics 的工作方式。未确认许可的源码和文案只作行为参照，独立编写。接续 P13-W101 的抽样、持久化、取消和本地下载，使用原有 Office Python、Pillow、NumPy、ReportLab、中文字体及 FFmpeg。三份场景索引仅用于提示核对，不主张案例结论。
- 五个模型及新增 CPU 运行库在 packaging/assets-src/office-runtime/forensics，具体来源、版本、拆包方式和许可逐项见该处 SOURCE.md 及两份 manifest.json。真实检测与人工记录分列，原件、派生件和结果均有独立摘要。摘要用于发现本地文件变化，不能证明原件取得过程，亦非独立第三方签名或存证。

## cases P02-W11 · 要素式问卷与访谈生成

A1258、A1259、A1261、A1262、A1263、A1323、A1324、A1325 通过 cases/interview-worker.py 与 questionnaire.py 调用 [docassemble.base 1.10.18](https://github.com/jhpyle/docassemble/tree/12332fcfe7bc992cff96c4b4ab993949bb632412/docassemble_base/docassemble/base)。原包、MIT 许可、逐文件改动、词形组件和解释器依赖见 packaging/assets-src/interview-runtime/SOURCE.md、sources.json 及 upstream/docassemble/LICENSE.txt。独立运行目录保留 P01-W52 会话文件投影。A1327 只对照 Falldaten 的表单安装、版本差异和候选确认行为，自编 cases/questionnaire.js、question-types.js、client/questionnaire-panel.js。模板与文书由 docs 只读接口提供，原子事实 FID 等待 A0795，未复制第三方 Java、Groovy 或外部表单执行器。

## P07-W50 · 编年投影、逐句时间轴和图谱来源（2026-12-14）

- A0253 参考 anthropics/legal-work-methods-ref 4a6c651889c97cc9140580363c73e0eb17379c2b，litigation-legal/skills/chronology/SKILL.md 第 82–130 行及上下文，Apache-2.0。方法、改动和原许可见 packaging/assets-src/skills/fact_extraction/{SOURCE.md,LICENSE.txt}，投影和 UI 由 Juscite 实现。
- A1147、A1310 及日期精度沿用viz-ref new-litigation-visualization 3.1.0，6dcbfc881999dea7455db87621843ed95cea7d68，AGPL-3.0-only。变更与原许可见 packaging/assets-src/skills/viz-ref-timeline-master/{SOURCE.md,LICENSE.txt}。复用 P11-W53 的 viz 运行入口，viz/upstream/viz/timeline-job.js 和 client/src/timeline-job.tsx 为宿主编排与交互。模型输出仅作律师待确认候选。
- A1166、U0223 沿用 case-collab-ref 231b281ae50d01828acc7bc07cee4f50664584f9 的 types、validate、graphReducer 与 P09-W04 图谱，PolyForm Noncommercial 1.0.0，商业使用须另获授权。Required Notice: Copyright © 2026 江苏case-collab-ref(无锡)律师事务所 · case-collab-ref (https://lawtools.top)。见 viz/upstream/case-collab-ref/{SOURCE.md,LICENSE.txt,NOTICE}。宿主补充版本核对、提案降级和来源表。U0222 沿用 Juscite capacity-v1。

## P09-W50  图表目录、Mermaid 图与地理标注

- 17 种确定性图使用 PREP-02 已带入的 new-litigation-visualization 3.1.0，AGPL-3.0-only。原文、差异和对外发布条件见 packaging/assets-src/skills/viz-ref-legal-chart-master 的 LICENSE.txt 与 SOURCE.md。当前本地验收不授予额外分发权。
- viz/upstream/viz/extra-charts.js 复用本仓 pi-schema 1.7.0 校验闭包，来源和许可见同目录 pi-schema/SOURCE.md 与 LICENSE.txt。Mermaid 复用 shell-source 原 @streamdown/mermaid 1.0.2 与 mermaid 11.17.2（MIT）及现有 MermaidDiagram.tsx，未拷入第三方无许可产物。壳的模块表惰性提供渲染函数。
- 地图按 OpenContracts 地图组件和 zoomBands.ts 的 4、6 分档及聚类行为独立实现。Google V3 和 Azure Maps Geocode 仅使用固定协议，不把解析结果当作事实认定。Leaflet 1.9.4 与 Leaflet.markercluster 1.5.3 按锁构建，原文和来源分别见 viz/upstream/leaflet 与 viz/upstream/leaflet.markercluster。

## P09-W01 时间轴工作台（2026-12-14）

viz/client-source.js 和 viz/upstream/viz/index.js 接入本地时间轴工作台。新增 client/src/timeline-workbench.tsx 与 upstream/viz/timeline-workbench.js 使用原插件工厂、案件权限与任务执行器。试排、渲染和遗漏核对使用viz-ref new-litigation-visualization 3.1.0（AGPL-3.0-only）。原件、许可及修改逐项见 packaging/assets-src/skills 下 viz-ref-timeline-master 和 viz-ref-litigation-visual-redraw 两目录的 SOURCE.md 与 LICENSE.txt。逐项确认记录仅反映操作人核对，不证明原件真实性或法律结论。

## P13-W42 受控上下文与运行回执

对照 legal-sidecar-ref 5990687918e7b017e40da00a2c258267bc41e7f5 的 src/legal-sidecar-ref/context_compiler.py（A0259 预算、来源、逐条淘汰）、knowledge_cli.py:1179–1211、knowledge_feedback.py 和 knowledge_store.py（A0199 登记与复验）。该修订根 LICENSE 为 Apache-2.0，未见根 NOTICE。按行为独立编写 JavaScript，未拷入上游源码、命令或安装器。capsules.mjs 负责预算和重算，receipts.mjs 使用本库从属表和宿主的实际回合查询，qa/groups.js 复用来源解析。tools、client-api 与知识页沿用单个 KsHost。A1194 仅保留真实上传、队列和轮询，不引入 A0867、A1199、A1204 的旁路。

## P01-W56 · 2026-12-14

new-litigation-visualization 3.1.0，viz-ref，AGPL-3.0-only。沿 PREP-02 两个技能 viz-ref-timeline-master、viz-ref-litigation-visual-redraw 的 SOURCE.md 及 LICENSE.txt 追溯。接入 viz/upstream/viz 与现有客户端、Workbench 草稿附件，新增本地读源任务与引用校验。参考 https://github.com/pypdfium2-team/pypdfium2 的渲染比例接口，复用随包 Office 与 browser_local，无新增模型或第三方二进制。

## P05-W13 · 知识检索诊断与离线评估（2026-12-14）

- A0857、A0858、C093 由本包独立实现。沿用现知识库的 KsHost、client-api.mjs、tools.mjs 和 knowledge-client-source.js，新增 retrieval-state.mjs 做同一检索状态判定、0/2 跳两计划及引用集合比较。legal-sidecar-ref 和 acl-matrix-ref 仅作需求差异线索，没有移入其引擎、源文件或 Qdrant。
- A1184 的 source-free-eval.mjs 为开发工具，不注册产品路由，不打入常驻服务。查询按现有 TencentCloud/TencentDB-Agent-Memory 2.0.4（083c64b11a6748b49278c15f3f0dc77dfd5a99fa）知识服务构建件 knowledge/ks/dist/server.mjs 中的 tokenize、ftsSearch 和 searchInternal 的 0 跳语义适配，沿用同目录上级 knowledge/LICENSE 的腾讯原 MIT 声明。只读现有登记和派生索引，查询与过滤不取摘要或原始卷宗。排名指标核对过 NIST [trec_eval 的 reciprocal rank 实现](https://github.com/usnistgov/trec_eval/blob/main/m_recip_rank.c)，未复制其代码。
- A1192、A1195 的范围和独立重开验收见 knowledge/README.md。无新训练模型、排名档案、发现模型或另一份文档索引。

## P05-W15 原件索引和案目录巡检（2026-12-14）

- A0107 对照 ooxml-redline-ref 23b848b43c15 的 services/ingest/src 结构分节、提取质量、面包屑和文档/查询同配置行为。该项目 LICENSING.md 明确摄取层 GPL-3.0-only，LICENSE.opencode 不适用于它。Juscite 在 knowledge/ks/source-index.mjs、raw-model.mjs、raw-store.mjs 独立实现，接现有 ks/dist/server.mjs 同一 wiki 的 index.db。原件受控登记在 docs 现库，索引不写通用附件路径。
- A0977 对照 doc-practice-ref v1.3.7 的去抖、增量巡检和三案监听限制。该来源根未提供许可证。本次另在 knowledge/source-scan.mjs 以 Node 原生接口和既有材料作业独立实现，保留 P12-W19 隔离原件及原许可说明，不加载其 Electron 入口。
- A1083 对照 acl-matrix-ref fdb81bc0e66b 的 backend/src/modules/retrieval 来源状态和重试行为，根 LICENSE 为 GNU Affero GPL v3。独立实现位于 knowledge/sources.js，逐案逐库核权并限定登记主体。U0174 仅接收用户选择的来源信息，效力 UNKNOWN。
- 以上三种外部来源本次均未复制实现、模型或原始文档。沿用已随 KS 配套的 fflate 0.8.3、@xmldom/xmldom 0.9.12（MIT）、pdfjs-dist 6.5.438（Apache-2.0），以及知识插件已声明的 onnxruntime-node 1.24.3、@xenova/transformers 2.17.2 的 tokenizer 入口。许可原文留在原有依赖目录。仅从 KS 数据目录 models/granite-english-384/ 读取 tokenizer.json、tokenizer_config.json、model_quantized.onnx，不触发下载。模型权重未随本包提供，模型授权及业务效果需单独核验。
- 巡检与 KS 的 PDF 读取由本项目 ks/pdf-source-worker.mjs 隔离进独立 Node 工作线程，继续使用同一份 6.5.438，避免宿主内其他 PDF.js 版本的全局 worker 串用。

## P01-W60 · 逐页 OCR 和摄入

- A0967 stale-rules-ref 0.3.24 out/main/index.js 13373–13492（无复制授权）仅核对去重、提级、代次隔离等行为。workspace/material-jobs.js 用请求对象身份、AbortController 和 Promise.withResolvers 独立实现，接已有解析和前台语音。A1161、A1274 新写 material-ocr.js 和案件 UI，正文与识别框分开保存。沿用自有 intake-document.js、intake-document-worker.py 与随包 document/ocr/router.py，适配 Tesseract 页参数和本地 PP-OCRv6，未新增模型、在线下载或随包云 SDK。
- A0791、A0796 实核 new-litigation-visualization（AGPL-3.0-only）viz-ref-chronicle-master/scripts/ingest.py 的 probe、read_plain、reconcile，按功能独立编写 chronicle-intake.py，使用随包 PDFium、Pillow 及现文字提取。旧 DOC 原样调用 P01-W56 viz-ref-timeline-master/scripts/read_doc.py，已有许可见技能目录 LICENSE.txt、SOURCE.md。PDF 的 150 dpi 预览缩图用于人工核对，混合页未自动标已读，非分页文本只报估算。
- U0333 按 docassemble tasks.py OCR 回收语义独立实现 interviews.js 消费自有公开回执，未复制 Flask、Celery 或服务器任务。只更新同版本文件的派生字段，不改原件。用户端点为约定四步 JSONL 协议，Google 仅每次手工勾选后，视觉端点仅接受媒体面已实测支持图片的本机服务。外部账号及识别准确率未验收。

## P05-W51 · 深度研究和派生检索

- A0394 对照 OpenContracts 86e7653463ea 的研究步骤、私有笔记和带来源的报告协议（opencontractserver/research/services/research_reports.py，MIT，Copyright (c) 2026 John Scrudato IV）。当前版本以既有 Juscite 知识库、Pi 无工具文本流及报告原件表独立实现，未移入上游代码。
- A0973/A1293 对照 doc-practice-ref v1.3.7 的层级概览、构建锁与法律实体候选行为。授权未核，不分发其代码、模型或资源。参考 RAPTOR（arXiv:2401.18059）与 Microsoft GraphRAG 的局部检索思路，按选定原段建立可撤销线索，不将生成摘要或候选共现作为法律事实。
- 仅使用本产品既有组件，无新增运行时依赖或第三方文件。

## P05-W14 · IMA 可选资料源

- A1091、C025、D017–D023 仅对照 upstream-doc-tools 20261206 原件的可观察行为（PolyForm Noncommercial 1.0.0）。参考 desktop-upstream-doc-tools 下的 upstream-doc-tools/src/loop/ima-knowledge-router.ts、ima-knowledge-base-cache.ts、scripts/ima-mcp-server.py 的选库阈值及 src/main/ima-auth-manager.ts 的状态名。本产品独立实现，未引入原代码、私有鉴权、服务、凭据或依赖。
- 官方只读目录与问答契约未核，发行版本不开放资料源。仅经原生壳批准的只读适配方可生效，用户自填连接、同名服务和第三方封装均不被视为官方。仅本机合成端验证协议与边界，真实云认证和结果质量未验证。

## P01-W02 · PDF 阅读序、文字质量和材料准入

- A1002 复用 mike 20261206 上游 backend/src/lib/pdfTextOrder.ts、pdfText.ts 的 layoutPageText 与 packages/pdf-text-order/cases.json。现有 shell-source/src/renderer/src/lib/pdf-text-order.ts 为同版布局算法。工作区提供去类型的 ESM 及真实 PDF.js 测试，11 个几何样例不变。MIT 原许可随 workspace/upstream/mike/LICENSE.txt。
- A0768 使用 ooxml-redline-ref 20261206 services/ingest/src/extraction-quality.ts 与 pdf.ts 的每页字符阈值。去类型、减少大文本的缓冲区分配、增加诊断和告警。workspace 与独立 KS 进程同源，许可证在 workspace/upstream/ooxml-redline-ref/LICENSE.txt 和 knowledge/ks/dist/ooxml-redline-ref-LICENSE.txt，GPL-3.0，未改授许可。
- A0615、A0727、A0892、A1182 按准入、清洗、字符范围和双候选行为独立实现。沿用原 video/shared/admissionLimits.js 的数值、现有上传授权、Office 的本机 Tesseract 与 PDFium。未复制 doc-practice-ref 无许可代码、upstream-doc-tools 非商业材料或外部模型，不安装 A1203 入口。加密文档和模型服务的权利边界不变。

- P01-W02 U0240、U0249、A0727（围栏）。按施工单及三张记录中关于 models.py、utils.py 与 escapeFencedText 的行为约束，复用本品原有 Pi 回合、intake.js 的姓名替换、草稿契约与 workspace-client.js 的核对界面，独立实现。公开参考 https://github.com/google/langextract/blob/main/langextract/extraction.py 。未搬入上游函数、模型依赖、LiteLLM 或外部资产，未另授许可。原材料不经围栏转义后回写。

### P01-W02 · A0622
参考 doc-practice-ref 261205 v1.3.7 的行为，原件位置为 <local-workspace-archive> 根目录未查到可核实的再分发许可，许可 UNKNOWN。未复制原件、代码、提示词或其他资源。
Juscite 独立实现。runtime/src/attachments 在鉴权后按附件及提取版本复用正文，server/attachments、tools/juscite-gui-tools 保留原件字节和文本分段回读。plugins/dsh-engine/workspace/already-indexed.js 按案件、会话、选择项、来源和版本汇总已交付的提取文本范围。documents、selected-materials、research 和 client/context-tabs.js 分别接入范围记录、当前版复查、澄清后复读和手工添加指针。无新增第三方依赖。


### P01-W02 · A1060
仅复用随包 packaging/assets-src/anonymizer-runtime/python/lcc/contract_sensitive_detector.py 的 WordBox、Block、_build_from_pdfplumber、extract_pdf、build_report 和 contract_redactor.py 的 PdfRedactor。LegalTech CC v1.4.1 既有取材记录在同目录 SOURCE.md。MIT，Copyright (c) 2026 whatcccup，保留 LICENSE.txt 原文，核得 SHA-256 7f89c91796da1dd007ab42ae8909390894d24a5a72889712cc90deb492c79dcc。核对 vendor 的检测器和许可一致。没有改动上述原件，未新增第三方源码。公开接口参考 https://github.com/jsvine/pdfplumber 。
Juscite 在既有 packages/engine/lib/batch.mjs、python/lcc_bridge.py 接入 PDF 候选报告和缺框/需 OCR 提示，dsh-bundle/vendor 保持相同字节。OCR 复验沿用 workspace/intake-document.js 的本机 pdfPageRecognizer，未将识别文本伪装成原生坐标。Office 两库及其依赖的轮包与许可由同包主审登记。

## P01-W09 · 材料 PDF 页级操作与口令隔离

- JS 的入口为 docs/pdf-tools.js、docs/index.js、docs/tools.js、docs/client/docs-client.js 与 workspace/material-jobs.js、workspace/index.js、workspace/client/intake-uploads.js。实际统一由随包 legal_document_formatting/scripts/pdf-bridge.mjs 调用同目录 pdf_worker.py。复用本品当前文书工具、W07 原件台账和 W60 本机 OCR 服务。
- A0687/A0688/A0955 参考window-lifecycle-ref阅卷 1.1.13 的 pdf_worker.py 行为，G039 按stale-rules-ref 0.3.24 的独立目录、密码失败语义重做，前两仓许可 NONE。A0944 仅据 cn-legal-ref 0.3.17 的专有脚本 extract_form_field_info.py 与 fill_fillable_fields.py 所对应的功能要求独立实现。无源代码、附带文档、模型或许可文本从这三仓迁入，没有重授许可。
- 独立实现使用随包 pypdf 6.11.0、cryptography 50.0.2、Pillow 12.3.0、ReportLab 4.5.1、pypdfium2 5.15.2 和 Noto Serif SC。许可沿用 Office 运行时各 dist-info 的 LICENSE、licenses/ 及 office-fonts/OFL.txt。pypdf + cryptography 离线装配由 P01-W02 接入，版本与许可随其装配，不另行复制、升级或引入 PyMuPDF。交互表单外观流的公开 API 预查见 https://github.com/pikepdf/pikepdf/blob/main/docs/api/form.md ，本包未使用 pikepdf。

## P11-W01  视频、语音任务与单帧核查

- C015 继续采用已有 workspace/video 提取、凭据桥及转写服务。视频 PCM 分片、收费请求受理凭据、双声道转写与界面独立实现。离线两路提示以用户指定的一人一声道 PCM16 WAV 为限，不代替自动说话人分离或身份鉴定。参考 [阿里百炼临时上传](https://help.aliyun.com/zh/model-studio/get-temporary-file-url)、[讯飞标准版接口](https://www.xfyun.cn/doc/asr/ifasr_new/API.html) 及 [NarratoAI 的异步任务流程](https://github.com/linyqh/NarratoAI/blob/main/app/services/fun_asr_subtitle.py)，不复制外部实现。连通性检查不提交音频，讯飞仅查询当前配置已有的授权订单，服务商实际费用与可用性未验证。
- U0273 未取得 case-reasoning-ref 项目代码复制授权。单帧入口独立实现，复用 P07-W12 已安装的本机检测、预处理、标签映射、分段清单、权重与 CPU 会话。general 为 SigLIP 60e82406916921b823616bee33397baab38af3f0（Apache-2.0），community 为 CommunityForensics ac6ee457bea904a373065754107451793b56db00（MIT）。源和许可仍见 packaging/assets-src/office-runtime/forensics 下 SOURCE.md、LICENSE.txt、aigc/community/LICENSE 与 aigc/manifest.json。本项无新增模型、第三方依赖或示例媒体。输出是单个抽样帧的未校准分数，不能证明真实性。

## P02-W12 问卷语言和作者编辑器

- docassemble 1.10.18，Jonathan Pyle，MIT，https://github.com/jhpyle/docassemble/tree/12332fcfe7bc992cff96c4b4ab993949bb632412 。同版 webapp/translation/views.py 的 A:H 原表、逐题抽取及相同原文复用、utils/helpers.py 的 mako_parts 与 start_of_line → cases/translation.py。去 Flask / XLIFF / pandas，以 openpyxl 写保护原列，限定可信内置中文问题源，拒绝新增表达式，按行报告错误，编译和渲染沿用 W11 Interview。
- 同版 static/app/cm6.js → cases/client/vendor/docassemble/cm6.js。移除 IIFE 和全局注册，自动补全改形参，查找和全屏只操作本编辑器，按组件生命周期销毁。React 由宿主提供。来源和许可见 packaging/assets-src/interview-runtime/SOURCE.md、licenses/docassemble-editor/LICENSE.txt。
- cases/questionnaire.py 调用原语言函数，保留金额原字符串与 CNY，不能作为换汇或事实判断。问卷译本和不执行的作者草稿由 questionnaire.js 按主体、案件与版本隔离，client/questionnaire-panel.js 接入。

## P06-W09 问卷列表与本地分类

docassemble 1.10.18，Jonathan Pyle，MIT。根许可原文同 cases/upstream/docassemble/LICENSE.txt。采用 W11 随包 docassemble_base/docassemble/base/util.py 的 DAList._reorder 与原问卷求值，列表投影适配 text_of_table、DALazyTableTemplate、item_actions 的行与动作语义，改用原列表稳定身份。问卷新增 questionnaire-tools.js、client/questionnaire-tools.js。docassemble_webapp/docassemble/webapp/ml/machinelearning.py 转入 cases/upstream/docassemble/machinelearning.py，依主审改口保留 Pattern 余弦 KNN、LIBSVM、随机森林和结构化特征处理，将 Flask、SQLAlchemy 与跨线程模型替换为会话内版本化 JSON 及隔离子进程。按确认集全量重建，中文相邻字对补充，按模型类别顺序还原分数。训练仅辅助选值，不能证明事实或法律结论。依赖、原件与适配见 packaging/assets-src/interview-runtime/SOURCE.md。

## P01-W50 · A0248、A0252 证据清单与卷内目录

- 对照 20261206 legal-rules-cn-ref legal-rules-cn-refHybridSystem 的 evidence/api/evidence_api.py、models/evidence.py、services/core/page_range_calculator.py 及 services/mutation/evidence_item_write_service.py 的六清单、版本与连续编号要求。实读 LICENSE，MIT 正文后附额外限制。window-lifecycle-ref阅卷 261205-v1.1.13 的 electron/bridge/pdf.cjs 及 sidecars/pdf-worker/pdf_worker.py 仅作目录跨页偏移和选序行为对照，未见复制授权。两者均未复制源码或资产。
- 本地独立实现。cases/evidence-workbench.js 沿现有同库及 EvidenceStore 引用，原件按案件、ID 与内容版本读取。docs/pdf-tools.js、document_skill_execute 与 pdf-bridge.mjs 复用同一工件通道，DOCX 走 P02-W07 隔离转换。pdf_worker.py 用随包 pypdf、ReportLab 和 Noto Serif SC，预留页码栏，按真实字宽一次排定目录行数，再印最终范围并复开核对书签。对照 https://github.com/py-pdf/pypdf/blob/main/docs/user/merging-pdfs.md 。未增加新依赖。

### P01-W50 · A0357 客户证件

来源线索为 20261206_克隆/legal-rules-cn-refHybridSystem（backend/pyproject.toml 标记 26.52.11）的 backend/apps/client/README.md、models/identity_doc.py、services 证件识别与期限管理相关文件。该副本 LICENSE 署名 Copyright (c) 2026 HuangSong，MIT 正文之后另列自 2026-11-29 起适用且冲突时优先的限制，不按纯 MIT 处理，未复制源码、图像或第三方资产。预查 github.com/juanpcomella/document_scanner 的四角几何思路，未取代码。独立实现自然人五类、法人或组织两类、显式长期与有效期确认、历史文件主体绑定。仅材料输入明确标注或人工确认决定期限，不把 2090 年以后当作长期，不判定法律效力。

在现有 pdf_worker.py 的 process_pdf/cmd_pdf 内，以随包 Pillow、ReportLab、pypdf 做单页 A4 图片合页、透视与重开核验，未引入 OpenCV 或其他依赖。cases/parties.js、client/party-certificates.js 新建登记表与界面，workspace/material-jobs.js 复用 OCR 队列和 pdfPageRecognizer，显式确认后才可向选定模型提交提取日期列表。OCR 与模型候选均未核定，不能确认个人身份或证件真实有效。

### P01-W50 · K0048 文件夹批量导入
沿本仓 cases/registry.js 的 scanImportFolder、importPlan、commitImport、材料复制及原 /import* 通道和 cases/client/cases-client-source.js 的 AnalysisTools 改造。K0048 卡旧版 main.js:177110–177210 只作差异线索，未移入第三方代码。对照 Node.js 文件系统 API 的 readdir、lstat、realpath 与排他创建语义，未引入新依赖、授权声明或材料库。原件仍入本案 evidence/，解析状态 deferred。

## P12-W24 · 2026-12-14

A0781、A1160 取自viz-ref new-litigation-visualization 3.1.0（https://github.com/MiaoQichuan/new-litigation-visualization，AGPL-3.0-only）。沿 PREP-02 已收录的 viz-ref-timeline-master、viz-ref-legal-chart-master 原件作局部修改，见两目录 SOURCE.md 与 LICENSE.txt。复用已有 viz 任务、工作台与审批，新增自打印及场景面板、按原文定位的逐字符合同差异。仅绘图使用 ECharts 5.6.0 的 SVG SSR，来源、重建步骤和许可见 viz/upstream/viz/ssr/SOURCE.md。U0215/U0216/U0219 仅作合成回归，没有引入课件或额外解释器。

## P09-W52 时间轴落档（2026-12-14）

复用 PREP-02 所收viz-ref new-litigation-visualization v3.1.0 的 viz-ref-timeline-master 和 viz-ref-litigation-visual-redraw（AGPL-3.0-only，原许可与作者信息见随包目录）。沿 P11-W53 单一 viz 启动入口，以 timeline-workbench.js、timeline-workbench.tsx 增加已审稿落档、分页及逐件下载。trace_index.cjs 和 archive_timeline.py 适配原 scripts/trace_index.js 的五列结构，采用已装 Office Python 的 python-docx 1.2.0（MIT）生成可编辑三线表。PNG 使用 runtime 已锁定的 @napi-rs/canvas 0.1.80（MIT，许可见分发包 LICENSE），在 viz 中显式声明同版。上游脚本的本地改动见技能 SOURCE.md。

## P12-W92 用户个性化

mike 20261206_克隆/mike，backend/src/modules/user/user.customInstructions.ts:16–115、user.responseStyle.ts:20 起。原许可 MIT，Copyright (c) 2026 Open Legal Products, Inc.。仓库根 LICENSE 原字节保留在 runtime/src/modules/mike-personalisation/LICENSE.txt，未检出根 NOTICE。仅移植至同目录 preferences.ts 的自定义指令长度、规范化、选项约束和按字段合并逻辑。保留 8000 上限，实现前先按原输入长度限制。原 verbosity/formatting/tone/language 改为施工单规定的 length/tone/format/riskExplanation，允许 null。原 user.routes.ts:389–476、user.profile.operations.ts:109–136 只核接口含义，沿既有 settings_kv 事务实现，不迁移账号、Supabase 或 Web 检索配置。

runtime/src/modules/settings-book.ts、server/http-server.ts、cli/serve-entry.ts、delegate/pi-delegate.ts 和 shell-source/src/renderer/src/components/{SettingsView.tsx,settings-sections.tsx,settings-section-personalisation.tsx} 自写接线。Pi 只在当次模型上下文里追加隔离的用户表达偏好，不写系统配置、工具策略或历史。A0582 仅按 cn-legal-ref v0.3.17 SOUL.md:1–37 的卡片语义重新撰写中文示例，无许可不复制，不读取或创建用户人格文件。探针位置 probes/absorb-P12.suite.mjs 的 P12-W92 段。

## P07-W05 · 2026-12-14

证据工作台。按stale-rules-ref 0.3.24 的 source/out/main/index.js 行 1714–1854、24978 起证据登记、目录、拆并和分批交互（A0187、A0234–A0237），1835–1843、27641 起待证事实（A0238），1819–1833、11205、11347、11434 起质证批次与单元（A0239、A0240）核对行为。开庭投影（A0188）参考legal-rules-cn-ref hearing_mode.py；卷页覆盖（A0230）核对defense-ref受控会话 R5 OpenAPI 的卷页批注契约。K0484、K0490、LW06、INH-19 据卡补来源、复核、指定版本和评价分区。以上仅作行为参照，stale-rules-ref未确认授权，legal-rules-cn-ref AGPL，不复制实现或素材。独立实现于 cases/evidence-records.js、evidence-segments.js、evidence-exam.js、同名客户端和 review-memo.js。复用原 SQLite、证据库、文书导出和随包 PDF 桥，不新增第三方依赖。

## P12-W86 起草任务偏好（C013）

- 本机独立实现。沿用 P15-W02 已登记的 MemOS home、元数据读写与版本冲突契约，未移植stale-rules-ref云端存储或网络服务。仅显式保存的个人或指定案件起草格式可供文书页按需读取，任务记录不写普通 trace。未确认经验不转入任务记录。
- 文书读取使用 docs 现行鉴权与版本核验，起草配置只在用户点击「按偏好起草」并指定模型时由文书插件的 documents/drafting 送入现有 ctx.modelText.complete 单次调用，普通 Agent 协助、持久会话和工具集均不接收这项偏好。法律效果、模型是否遵循偏好均未由合成验收证明。

## P06-W50 大表格摘要与长作业

- A0809 以 case-collab-ref 20261206_克隆 case-board/src-tauri/src/tabular_digest.rs 为唯一转写来源。原件与原 LICENSE 全文保留于 workspace/upstream/case-collab-ref，见 SOURCE.md、LICENSE.txt。Required Notice: Copyright © 2026 江苏case-collab-ref(无锡)律师事务所 · case-collab-ref (https://lawtools.top)。PolyForm Noncommercial License 1.0.0，商业用途须事先取得书面许可，未核实另行授权。
- workspace/tabular-digest.js、intake-document.js、extract.mjs、parsing/doc-practice-ref/documentWorker.js 用已有解析进程和随包 SheetJS 实现受控摘要、截断区提示与按原件数值列核算。既有默认分页与解析限制保留。material-jobs.js、index.js、cases/client/cases-client-source.js、workspace/client/workspace-client.js 复用分件作业、登记目录权限、已装本机 PDF 水印组件与 OCR 入口，确认后只识别临时副本。
- U0152 查阅 acl-matrix-ref 20261206_克隆 backend/src/modules/compliance/compliance.analysis.ts 和 tabular/tabular.generation.ts 的任务概念。仓库根 LICENSE 为 AGPL-3.0。未复制其原码、Schema 或提示。workspace/compliance.js 在既有规则与问题的逐项持久、事件和本机 Pi 调用上独立实现版本、配置指纹、世代校验、权限续验和超限逐项说明。未引入其调度器或迁移 docs 矩阵。

## P11-W02 表单、压缩和合卷

legal_document_formatting/scripts/pdf_worker.py、pdf-bridge.mjs、docx_worker.py 和 requirements.txt 复用现有 pypdf 6.11.0、reportlab、Pillow、python-docx 与随包中文字体，增加独立表单外观/展平、压缩收益、页码叠印、AES、保留书签与 DOCX 合并。window-lifecycle-ref阅卷 v1.1.13 source/electron/sidecars/pdf-worker/pdf_worker.py 未见许可，仅参考行为。esign-prep-ref apps/esign-prep-ref/src/utils/acroFieldExtractor.js（根 AGPL-3，例外依原声明）仅参考字段类型。docassemble_base/docassemble/base/file_docx.py:127、util.py:13170（MIT）和补读源码/docxcompose/source/docxcompose-2.2.0 仅核接口。没有搬用上述实现。

Office 内置 Python 的 Lib/site-packages 新增 docxcompose 2.2.0（4teamwork AG，MIT）和 Babel 2.19.0（Babel Team，BSD-3-Clause；另保留 babel/locale-data/LICENSE.unicode），用于 Composer.append 顺序合并 DOCX。只收本机同版本纯 Python 分发中逐件核对 dist-info/RECORD 的 1199 个文件，保留对应 dist-info/licenses/LICENSE、METADATA，排除脚本、缓存和本机安装记录。原发行页 https://pypi.org/project/docxcompose/2.2.0/ 和 https://pypi.org/project/Babel/2.19.0/ 。保留原字节，未宣称已从网络复核 wheel 签名。

plugins/dsh-engine/docs/{pdf.js,pdf-tools.js,tools.js,index.js,docx.js,docx-pdf.js,client/pdf-assembly.js,client/docs-client.js} 与 cases/{material-volume.js,index.js,client/material-volume.js,client/cases-client-source.js}、各 package.json 和 probes/absorb-P11.suite.mjs 自写接线及合成用例。沿用 P01-W09 工具与 P01-W50 目录映射、W12 既有旧 DOC 转换和 docs/upstream/workspace-review-ref/convert.js（原 LICENSE.txt 随原件，未重复搬运）。不修改原件、图像印记不作数字签名、无合规验证器不标 PDF/A。

## P07-W06 · 2026-12-14

A0229、A0264–A0266：evidence-fmt-ref 标注、纠错接口及许可见 cases/upstream/evidence-fmt-ref。case-reasoning-ref backend/app/models.py 的 EvidenceArtifact、EvidenceReview、EvidenceDerivation 仅参照字段，defense-ref仅对照卷页批注契约。独立实现双哈希、审核及边写入、递归退回、引用校验与标准化矩形换算，未搬运两者实现。

### P07-W06 A0267、G018 · 2026-12-14

evidence-fmt-ref law-review-local（20261206 本地获准快照）app/cases/gap_analysis.py:14–95 和 app/review/agents.py:380 起 GapDetectionAgent，MIT Copyright (c) 2026 刘勇。原 LICENSE SHA256 872D7513CB195719F9D3A2C0AF515F1F5DF206ECA5AF7E8775B57AB570157AD9，未见单列 NOTICE、AUTHOR。原文与本包其他 evidence-fmt-ref 引用统一保留 LICENSE.txt。cases/evidence-gaps.js 本地转写五项确定性规则、全页预览和明确保存，按稳定案卷、材料和页版本重验，替代按描述去重；金额对齐参照本仓 A0383 bank_transactions.py _amount_minor 的十进制规则，用 BigInt 统一单位，未对齐只提示。cases/client/evidence-gaps.js 为本工作台新写交互，沿用现有案件权限、原件与本案节点待办。未纳入外部模型、未自动判定证明完成。

### P07-W06 · C036 整卷本地页卡

33-defense-ref（text-extractor）只作施工卡要求定位，原件不在指定竞品快照，算法与许可 UNKNOWN。依现有随包资源独立实现 cases/page-vision.js、page-vision-worker.py、client/page-vision.js，未复制上游代码、未接厂家端点。公开经验预查 [Docling 的页面 OCR 分区](https://github.com/docling-project/docling-pipelines/blob/main/docs/operators/extract/extract_operator_readme.md)，未引入依赖。

复用 packaging/assets-src/office-runtime 内 pypdfium2 5.15.2（BSD-3-Clause、Apache-2.0，依赖许可见该版 dist-info/licenses）、Pillow 12.3.0（MIT-CMU）、ReportLab 4.5.1（BSD，自检 PDF）、Tesseract 5.5.5 原生 DLL（tesseract/licenses/tesseract/upstream/tesseract/LICENSE，Apache-2.0）与 chi_sim、eng 数据（tesseract/tessdata/LICENSE，Apache-2.0）。合成测试使用既有 NotoSerifSC-Regular.ttf（office-fonts/OFL.txt）。本次不新增发行资产。仅为本地候选文本，需逐页人工核对原件，不自动确认法律事实、效力或人名。

## P14-W62 · A0436 会话任务标记与 WP7.5 项目交接

- 行为参考 research-tools-ref 0.7.0（20261206 克隆，根 LICENSE 为 AGPL-3.0，NOTICE 标注 Lexora 衍生关系）。逐件核对 apps/buddy/shared/conversation/taskMarkApi.ts、apps/buddy/service/src/storage/taskMarkRepository.ts、apps/buddy/service/src/conversations/TaskMarkService.ts 的字段、已读竞争与事件语义。按现有 Juscite 线程库、HTTP/SSE 与 React 壳独立编写，无外部原件、RPC 框架或许可文件复制。许可适用结论 UNKNOWN，发布前由业主核实。
- WP7.5 按施工单文献增补独立实现。butler/tasks.js 沿用既有任务与来源唯一键，cases/client/cases-client-source.js 以项目、服务事项和确认的文稿版本呈现进度、交接与仅供人工使用的通知草稿。未引入新依赖或外发通道。

## P13-W177 可视化环境检查（2026-12-14）
viz-ref [new-litigation-visualization](https://github.com/MiaoQichuan/new-litigation-visualization) 3.1.0，AGPL-3.0-only。原 plugins/viz-ref-viz-dsh/index.js 与 lib/python.js、lib/env.js 的 viz_check、候选顺序、版本探测和可选工具诊断沿 P11-W53 的 viz/upstream/viz/index.js、python.js 及既有 env.js 适配。实际工作区授权、每次重探、随包优先、Windows 隐窗和静态外部命令发现，run.js 拦截非白名单诊断，viz/client-source.js 复用本地任务状态和下载。上游根许可原文见 viz/upstream/viz/LICENSE.txt。技能原件、改动和许可另见 packaging/assets-src/skills/viz-ref-litigation-visual-redraw/SOURCE.md 及 LICENSE.txt。对外分发或网络提供服务前须满足 AGPL-3.0-only 源码提供等义务或另获许可。

## P01-W51 · 材料边界、页卡与档案限域

- A0282、A0283 参照defense-ref受控 R5 的 OpenAPI 0.1.8（/api/evidence/volumes/{volume_id}/materials PATCH、pages GET、RefineRequest）和 agent-tools.json 的 evidence_get_page_index 参数语义。未运行或复制 material_taxonomy.pyd，未迁入 .iwe/defense-ref.db。独立实现于 cases/material-pages.js、evidence-integrity.js 与对应客户端，保留原件、标注和引用身份。页级更正、识别及工作台分属 P07-W06、P07-W05。模型候选走现有 Pi 侧会话，不能自动登记。
- LW18 的摘录核对与选定 DOCX 由 cases/material-excerpts.js 及同名客户端承接，复用随包 python-docx，只把律师选择的原话与版本化摘要分列输出，不自动认定矛盾或证明力。A0795 唯一 FID 与跨视图快照由后续 P07-W03 接入。
- U0276 参考 case-reasoning-ref 20261206 快照 frontend/components/ui/ReasoningUI.tsx 的状态表达与 EvidenceManager 失败边界。该树仅见第三方素材通知，未确认前端复制许可。按当前 React 与案件 API 独立实现，未复制外部代码、样例、素材或模型。case-analysis.js 仅记录本案读取失败区域与主体，省略原文。
- U0306 按 getContact、getReport、reportsJson、getDocument 的已读行为核对本地 contacts、registry、workbench 和 docs 版本接口，复用 K0508。未迁入 Parse、Teams、云报告 DSL 或密钥，未宣称覆盖全部云函数。

## P09-W03 · 2026-12-14

viz/client-source.js、client/src/redraw.tsx 与 upstream/viz/{index,redraw,semantic,png}.js 复用原四路、受控运行目录和随包 Canvas，新增语义地图核对、人工确认、分格式重试、封存恢复与 PNG 箭头展开。依托 PREP-02 已引入的 new-litigation-visualization 3.1.0（viz-ref，AGPL-3.0-only）plugins/viz-ref-viz/skills 下 viz-ref-litigation-visual-redraw 与 viz-ref-trial-confrontation-master，修改明细和原许可见各自 SOURCE.md、LICENSE.txt。逐字规则另见 viz-legal-guide/SOURCE.md（viz-legal-guide律师，CC BY-NC 4.0），未复制该技能实现进插件。无新增运行时依赖，Graphviz 为可选外部工具，不随包新增。

## P13-W151 文书动作与分析标注

OpenContracts，检出 86e7653463ea06edb1732d38c07da24e1dbd30e6，MIT，Copyright (c) 2026 John Scrudato IV。docs/upstream/opencontracts/LICENSE.txt 与该检出根 LICENSE 字节相同，未见独立 NOTICE 或 AUTHORS。路径均相对于 opencontractserver/。下列适配件路径相对于 docs/upstream/opencontracts/。

- utils/analyzer.py 的 install_labels_for_analyzer、run_analysis、import_annotations_from_analysis（47、189、312 行）转写到 analyzer-results.mjs、../../actions.js 和 ../../annotations.js。合并文档标签与文本标签映射，保留外部标签 ID 和本地 ID，按冻结选件与当前版本校验返回行，逐行错误及入库回执取代 ORM 成功布尔值。页码采用交换正文分页符切分、1 起始，不推测 Word 实际分页。
- corpuses/models.py CorpusAction、CorpusActionTemplate、CorpusActionExecution，corpuses/services/corpus_actions.py batch_run_action 与 install_template，tasks/corpus_tasks.py 的 process_corpus_action、process_thread_corpus_action、process_message_corpus_action 和 agents/models.py AgentActionResult 转写到 ../../actions.js。以本地批次、版本、绑定业务会话与工具回执替代 Django/Celery；不引入其后台服务、远端容器或公网回调。

- docs/upstream/juscite/pi-adapter.js 与 workspace/research/pi-adapter.js 为本仓同版源码，逐字节校验，出处和隔离暂存理由见相邻 SOURCE.md。docs/client/actions-panel.js、docs/index.js 与 butler/index.js 为本地接线，沿宿主单 factory、同一主档、同一轮询机制。

### P11-W03 · A0956 / A1026 / A1276

- workspace/conversion-jobs.js、archive-worker.js、material-jobs.js、index.js 和 client/batch-convert.js 等。沿用现有登记材料、当前授权、原子写入与单一客户端工厂。批量分组、单飞、独立进程和容量参考stale-rules-ref v0.3.24、acl-matrix-ref backend/src/lib/documentConverter.libreOffice.ts、config.ts 与legal-rules-cn-ref的可见行为，自行实现。未搬入stale-rules-ref主程序、legal-rules-cn-ref或 AGPL 源码。ZIP 用 Python 标准库，RAR 固定随包 node-unrar-js 2.0.2 原始发行文件。封装 MIT，解压引擎另有 UnRAR 禁止复现压缩算法条款，详见 workspace/vendor/node-unrar-js/SOURCE.md 和 LICENSE.txt。
- docs/conversion.js 在 Node 适配 [docassemble.base 1.10.18 的 pandoc.py 第 61–150 行](https://github.com/jhpyle/docassemble/blob/12332fcfe7bc992cff96c4b4ab993949bb632412/docassemble_base/docassemble/base/pandoc.py#L61-L150) 三条转换协议，原 MIT 许可见 packaging/assets-src/interview-runtime/upstream/docassemble/LICENSE.txt。ConvertAPI 采用官方 HTTPS 表单协议，不另装 SDK。OpenContracts opencontractserver/constants/document_processing.py 和 pipeline/base/exceptions.py 仅用于核对 408、429 与服务端错误的行为。脱敏预检、完整原件核对、一次票、禁止重定向、密钥隔离与取消由本项目实现。Gotenberg 只接受管理端 config.conversion.gotenberg 或启动时 JUSCITE_GOTENBERG_URL 指定的 HTTPS 域名，服务凭据保存在插件 keychain，材料和请求不能改地址。
- 共用随包 legal_document_formatting/scripts/convert-bridge.mjs 和 legacy_office_worker.py，见该技能 SOURCE.md。产物独立保存，不修改原件和 DOCX 主版本。必须人工复核复杂表格与转换结果。

## P04-W05 案件分析记录、状态与结构化回合

- 行为和字段参考 20261206 本地 case-reasoning-ref/backend/app 的 main.py、models.py、services/workflow/constants.py、steps/checkers.py、gateway.py 与 version_history.py。原来源无许可文件，不据此授予复制或再分发权。按施工单保留十九个阻断码和提示语，基于本仓案件登记、材料原件、访问控制和审计独立实现。来源与许可由权利方和业主另行确认。
- cases/case-analysis.js 延用 P01-W51 同表，读取失败事件不进入分析队列。仅材料复核已接模型，显式本地整理保留材料版本和人工修改理由。未接动作、未发布快照和不能读取的来源不标通过。案件客户端接入原工作台和同一个 React 实例。
- runtime/src/delegate/structured-output-payload.ts 来自方案目录《复用结构化输出补丁.ts》。structured-output.ts 及同 Pi 的回合、纯文本、排队、幂等和持久化适配由本仓实现，沿用现有 SDK、模型准入、隐私和权限边界。链路诊断仅描述约束传输方式，业务输出仍由使用者独立校验。
- legal 下 CaseBrief 与类案矩阵延用 P05-W05、P05-W60 既有来源和许可。授权、外发复核、结构校验与法源核验分别判断。未验证真实模型、法律正确性或生产可发布性。

## P13-W28 子任务委派边界

在 Juscite 既有 DelegationRuntime、TurnManager、PiDelegate 和 GUI 工具入口独立实现，未移入 ooxml-redline-ref（GPL-3.0）或竞品代理源码。父工作区和回合归属、已选文书复核及单模型请求由宿主处理。flow 的引文核验工具不授予其他业务操作。授权委托限只读，回复为人工复核材料。
legal-work-methods-ref 本地 20261206_克隆，Apache-2.0。续约分工六个文件原样静态保存，文件对照和来源义务见 packaging/assets-src/skills/legal-work-methods-refwork-methods/SOURCE.md、LICENSE.txt，不启动托管代理，不执行清单校验脚本。

## P13-W04 · 浏览器观察、图像、口述与工具变更

- A1102、A1103、A1109、A1118 对照 20261206 采集的 research-tools-ref / @uselexora/lexora 0.7.0（package.json 为 AGPL-3.0-only，根 LICENSE 为 GNU AGPL v3），含 apps/buddy/service/src/approvals/browser/classifyBrowserAction.ts、browser/BrowserCapabilityService.ts、images/imageReadingToolResult.ts、images/ImageGenerationGateway.ts、changes/captureChangeFile.ts、changes/changeFileContent.ts 和语音 IPC 生命周期。只核对行为，不并入外部实现或编译其二进制。
- browser/browser-tools.js、policy.mjs 与 cdp-proxy.mjs 使用既有 A1043 会话。images.js 用原有选件、视频 owner、凭据、出站和本机 OCR 接口。image-worker.py 用随包 Pillow 做 PNG 变换，不携带新 EXE。兼容生图协议仅发已逐次核准的提示词，按 OpenAI Images API 的 Base64 输出处理，未验证公网。commands.js、changes.js 与 session-library.js 使用现有授权目录、线程回合和文书修订接口。
- client/voice/VoiceInput.tsx 在原有 MIT 组件上追加独占捕获、租约回收和迟到取消，已保留原出处与 client/voice/LICENSE.txt。其余录音沿用 W61 与 W06。A0600 复用 W06 既有目录 video/source-catalog.json（stale-rules-ref 0.3.24 信任根记录），同代逐项校验主模型、词表、VAD 与授权文件。sherpa-onnx 1.13.5 和 ONNX Runtime 来源许可见 video/vendor/speech-sidecar/SOURCE.md，本包不新增权重，不推定stale-rules-ref或模型的复制和分发授权。

## P02-W50 · 执行调查与产物回溯

- A0380 对照 case-collab-ref src-tauri/src/yuandian/{artifact_binding,deep_dive,full_report,orchestrator,risk_assessment}.rs 的主体绑定、查询覆盖和阶段区分。上游 PolyForm Noncommercial 1.0.0，未复制源码、模板、商标或模型接入实现。报告结构、中文提示、索引与界面在本项目独立实现。
- A0961 参照 doc-practice-ref 1.3.7 的 aiAssistant.conversation.router.js、generatedResultLifecycle.js 与 shared 状态语义，stale-rules-ref 0.3.24 out/main/index.js 的展示方式。未确认复制授权，不分发原文。沿现 cases 与 docs 的权限、版本和审计，不引入第三方依赖。

## P10-W04 · 案件隔离分析链（材料快照/无记忆无工具回合/只读工具闭集/注入标记/出站网关缝）

- A0601（上下文注入扫描与数据投影标记）：来源仓库 juscite-stale-rules-ref-261205-v0.3.24（无许可文件，未授予复制权；照搬须自有授权或另获授权）out/main/index.js:32267 的注入扫描/包裹文本与 flag 元数据语义。改了什么：按现 cases 材料上下文投影改写——cases/analysis.js 追加纯函数 scanInjection（只返回 UTF-16 命中区间与规则名，五种句式闭集）与 flagForContext（命中页/规则/位置附到快照材料条目并标 sourceContent=data）；材料永不因命中变系统指令，无实际权重排序时不显示已降排名，普通引用不误报。原文件未复制。
- A1050（案件隔离守卫）：realpath/归属比较思路按现 caseId 落本案；现材料库/会话/归档保持唯一。cases/selected-materials.js（new，本包独占文件）createSelectedMaterials({store,readCase}) 与 assemble：逐件 store.get 核对行内 caseId（跨案具名 material_cross_case 403）、全文只认已登记 getText（缺件具名列出，不抓别案补空）、路径类资源 realpath 包含关系必须落在该案证据根目录内（junction/符号链接越界即拒）、超 300000 字符按码点分批（各批保存完整来源与范围覆盖，无空洞）。
- legal-work-methods-ref（Apache-2.0，本地 20261206_克隆）：只引用其 SKILL.md 的案件工作区/跨案保密思路，未复制任何文件。
- K0056（出站网关文字，并入实现）：legal/index.js 追加 mountSearchPrivacyReviewer——把 legal/search-privacy.js 的 registerPrivacyReviewer 生产缝接到 workspace 唯一脱敏规则库（GET /privacy/rules，独立公共 rules CLI 所有；不重造第二规则库），对本次实际载荷做 rules-only 确定性匹配并绑定 payloadRevision；规则链未配置/否决时具名 blocked，模型零外发。P10-W02 的 Pi onPayload per-request 化名映射归后包（主审改口）。
- 本包未新增第三方依赖与随包资产；改动的原文件一律不加文件头声明（集中令）。

### P02-W15 · 2026-12-14 · 案件成品

* A0286、A0289 参照defense-ref openapi.json 的阅卷任务及重启操作、agent-tools.json 的 review_memo_generate 描述、cn-legal-ref 0.3.17 organize_document 的材料排版行为。此类来源未见可用复制授权。没有引入其实现、专有二进制、文书或模板。案件插件在既有 review-memo.js 的页和类型覆盖比较上新增任务，依托 material-pages.js、证据原件与既有 docs 版本服务。现有 docx_worker.py 扩展文书与报告装配。原 P01-W03 声明和许可保留。
* A0488、A0490、INH-21 以 case-collab-ref（20261206 克隆，case-board 子项目 PolyForm Noncommercial 1.0.0）case_logs.rs、work_log.rs、closing_materials.rs 的字段与人工确认流程为行为参考。新增 work-logs.js、closing.js、workbench.js 适配独立实现。案件记录依托现行笔记主表，批准流程依托受控 modelText、脱敏预检与既有节点待办。未复制上游业务代码或模型网关。
* A0508 参考 esign-prep-ref 20261206 克隆 apps/esign-prep-ref/src/components/emailbuilder 的编辑、树、克隆与读出行为（esign-prep-ref AGPL-3.0），另核对 https://github.com/usewaypoint/email-builder-js 。按主审改口，新增 client/layout-editor.js、共享 mail-layout.js 独立实现 HTML5 拖放及静态渲染。块数据与本应用导出的 JSON 互通，不承诺第三方任意配置兼容。默认本地图标自行绘制，未引入 esign-prep-ref 或 Waypoint 代码、字体、商标或包。U0361 沿用现有 mail.js 和 mail-worker.py 草稿及 MIME 路径，未复制外来邮件模板。
* A0544 参考 dunning-billing-ref-org（AGPL-3.0）HistoryPanel.java 和 ArchiveFileHistoryBeanFacade 筛选及后发请求优先行为。案件和证据两个审计账由 registry.js、index.js、case-history.js 只读筛选，原审计字段不回填。客户端接入 client/work-products.js 和原 cases-client-source.js。未复制第三方实现。
* 本次没有新增第三方依赖。沿用发行资源附带的 python-docx（https://github.com/python-openxml/python-docx）、pypdf、openpyxl、ReportLab 和宿主 React。原许可、来源及非商业限制不变。

## P10-W07 · 凭据、日志与出站痕迹

- A1081（日志脱敏管线，复制后适配）：来源仓库 juscite-window-lifecycle-ref阅卷-261205-v1.1.13（无许可文件，未授予复制权；业主 2026-12-08 取材方式=唯一来源原件照搬，自有授权）source/electron/diagnostics/redaction.cjs 的纯函数面。改了什么：truncateUtf8（Buffer→TextEncoder/TextDecoder 双面化，shared 模块 renderer 同载）、sanitizeUrl（并入私有网段/username 主机遮蔽=原 sanitizeUpdaterUrl 语义，输出恒 protocol//host/pathname）、redactRouteIdentifiers（逐字）并入现 shell-source/src/shared/secret-redaction.ts 同模块导出；DIAGNOSTIC_QUERY_SECRET/BODY_VALUE/URL 三正则与控制字符清洗、本地路径 redact 按原语义改写为 redactDiagnosticText/redactDiagnosticDetail 两个入口，凭据键值清洗复用本文件既有 redactSecretText（原函数行为不变，不造第二 regex 库）；logs.ts 落盘 detail 单点过 redactDiagnosticDetail。原 .cjs 文件未整文件复制。
- A0921（工具参数密钥脱敏，复制后适配）：遮蔽/截断规格按施工单自写 redactToolValue 纯函数（pi-delegate.ts 同文件；键名 key/password/secret/token 叶子 '[redacted]'；串 500/数组 20/对象 30 键/深度>4 截断加标记），只接持久 TurnItem 与 SSE 投影两分支（trackToolCall 首建+更新），真实 SDK execute 参数不替换；mike 仓 providers.dataRetention.test.ts 仅作来源线索未复制。
- A0635（provider 数据保留边界）：零产品代码新增——依赖 @earendil-works/pi-ai@1.7.0 的 openai-responses API 已带 store:false（dist/api/openai-responses.js:266）与 include:["reasoning.encrypted_content"]（:293,:301）及 thinkingSignature 逐字重放（openai-responses-shared.js:253–256）；OpenRouter 专属字段仅 provider-native 搜索配置时经 onPayload 注入（provider-native-search.ts）；Anthropic/Gemini 载荷无 store。断言随 probes/absorb-P10.suite.mjs P10-W07 段 mock 抓包核对；供应商实际服务留存如实 UNKNOWN，界面无「绝对零留存」宣称。
- M024/C092/A1167/K0282/K0283/K0541/A0900/A0923/A1082：均为现实现核对或自写接线，无新增外部取材、无新增第三方依赖、无随包资产文件；改动的原文件一律不加文件头声明（集中令）。

## P05-W50 法源快照核验、来源绑定资产与法规 feed 增量（2026-12-14）

- A0208（复制后适配）：case-reasoning-ref 20261206 克隆 backend/app/services/verified_legal_catalog.py 的 source_articles（原第 21 行）与 chinese_number（原第 34 行）薄转 JS 为 knowledge/legal-snapshot.mjs 纯函数；该仓库无许可文件，仅取解析/切分算法面，GROUPS 四组硬编码有效状态常量与 effective 推断一律不搬——快照 status 恒 unknown、effective=null，现行性走现 law-library 只读共享调用。改点：去 lru_cache（同进程替换快照再读拒失配）、数字条号/条之一/重复条具名报告不静默取第一、保存 sourceURL/retrievedAt/条文 span。
- A0202（主审改口 2026-12-14 NONE 边界）：未查到 case-reasoning-ref 该批资产另授再分发权——不复制 ai-law-catalog.json 正文与 ai-law-sources/ 快照（禁止受限正文/脚本/模板随包）。knowledge/assets/ 为独立编写：7 例、5 法条卡、6 模板共 12 条目 + 12 来源事实索引（URL/采集日期/类型/SHA-256/字节数，对照 case-reasoning-ref manifest.json 只读抄录的纯事实元数据；12 条目共享 10 份快照 id）。来源登记与引用规则见 knowledge/assets/SOURCE.md。保留机制：本机授权快照逐件导入→字节严格校验→逐项可引用/停用（缺件/失配均停引并具体显示未核状态，失配只影响该项）。事实索引携带的 manifest 摘要与本机现存快照字节普遍不一致（改口在案：检出 0/10），按严格核验口径如实显示失配，不放宽比对。
- A0326（复制后适配）：legal-work-methods-ref reg-feed-watcher（Apache-2.0）SKILL.md §Step 0-3 的 watchlist/coverage/materiality 方法迁移——知识侧执行器 knowledge/regulatory-watch.js（配置/每源游标/三种结果/条目状态存 regulatory-watch-state.json；只成功源前移游标；ANPR/RFI 只进评论待办不记已生效义务；二手未溯源不标生效并保一手/二手两来源；无新增不推案件；无调度器，manual:true 人控跑批同日追加不覆盖），方法文档转写 packaging/assets-src/skills/legal_research/references/regulatory-watch.md（保来源日期：源目录 URL 核验 2026-05，仅作待验证候选，未探测标 NOT_RUN）；SKILL.md 调用面未改。
- A0193（复制后适配）：legal-sidecar-ref（Apache-2.0）mcp_server.py 分区 receipt 构形与 context_compiler.py content_sha256/legacy_source_id/object_sha256 字段构形转写为 knowledge/receipts.mjs 追加的 buildQueryReceipt/verifyQueryReceipt（canonical_json 稳定序列化 sha256 的 query_plan_sha256；source_bindings 逐源 sourceId/revision/object 哈希；audit_head 绑定 KS raw-store 源历史事件链，无事件 unavailable 不伪造；gaps 区分未接法源与零命中；origin 用户原件/wiki 提炼分标，legal_authority 恒 false）。主审改口授权：ks/raw-store.mjs 既有原件事务内新增 raw_source_event 表（同事务记录事件与对象摘要）+ ks/dist/server.mjs /raw/chunk 路由增 events 动作（P05-W15 已动同路由先例）。查询/阅读回执取真实来源修订及事件；改查询/源 revision 后旧回执 stale。
- K0058（verify+主审改口修复）：33 法规库分发管线现签名/下载/续传/预算/回滚直接沿用，不加第二 SQLite 镜像、不拿差分函数存在声称 CSV 差分已落。按改口仅修 runtime/src/modules/law-library.ts installUpdateLccc 异常路径：原先无条件 rmSync staged 使断流重试丢部分数据——改为可重试下载中断保留元数据匹配的未完成下载（.meta.json 在场 Range 续传），验签/摘要/解压失败仍整树清除不复用；非 lccc 的 installUpdate 既有 keepPartialForResume 语义未动。runtime build 过、打包副本（packaging/out/asar-src/juscite/dist/modules/law-library.js）已同步等值。
- 以上均无新增第三方依赖；工具经 defineTool→ctx.tools.register（legal_snapshot_import、regulatory_watch_run 均 on-request，按实际用户/线程/案件限定手工触发，出站过 assertOutbound）；路由挂既有 G2 fetch.register。改动的原文件（receipts.mjs、tools.mjs、client-api.mjs、index.js、package.json、raw-store.mjs、ks/dist/server.mjs、law-library.ts）一律不加文件头来源声明（集中令）。


## P01-W04 OCR 块索引与卷宗页图阅读器：块检索/页渲染/缩略图/密码解锁/续读（2026-12-15）

- A0968/A0957（复制后适配）：stale-rules-ref `juscite-stale-rules-ref-261205-v0.3.24/source/out/main/index.js`（仓库无许可文件 NONE，未授予复制权，按业主 2026-12-08 照搬并登记；不设 LICENSE.txt、不标任何宽许可）——createOcrTables(:2745)/ensureOcrFts(:2764)/mapRow(:5782)/upsertBlocks(:5798)/getBlocksByFile(:5833)/getBlocksByFileRange(:5841)/getBlocksByIds(:5849)/getBlockWithContext(:5859)/trimToCharBudget(:5886)/buildSqlScope(:5924)/escapeFtsPhrase(:5953)/escapeLike(:5956)/markFirst(:5959)/splitTerms(:5964)/collectBigrams(:5967)/ftsSearch(:5979)/bigramLikeSearch(:6002)/searchCase(:6027) 移植到 `plugins/dsh-engine/workspace/material-index.js`。改点：块表 ocr_blocks(fid,revision,ocr_version,page,seq,bbox_json,text,confidence,origin,block_id,case_id) + FTS5 trigram（建表即探测，不支持明确回退 LIKE 并带 warning，不静默声称 FTS 已建）；查询强制 case_id/fid/revision 范围，别案 blockID 具名 material_block_case_denied(403)；块替换+FTS+索引同事务，按 ocr_version+origin 投影替换（重跑不残留旧 FTS；旧 blockID 保留可定位；原件/脱敏派生块分来源版本不互相覆盖）；getBlockWithContext 前后 200 字符窗口、总预算 4000 含中心+前后，超限标 truncated/hasMore/truncation/positions，maxChars=0 具名 material_block_budget_invalid；snippet 先转义再高亮（无裸 HTML 注入）；增加 deleteMaterial/rebuildMaterial（材料删除/恢复索引可重建）。
- A0227（复制后适配）：defense-ref openapi.json #/paths/~1api~1workspace~1pages~1{page_number}.png（无许可文件 NONE，只引用未复制）——页级渲染走现 Office Python worker `intake-document-worker.py` 新增 mode:'render_page' 分支：PyMuPDF（fitz/pymupdf，依赖经请求 fitzSite/env/随包候选 sys.path 注入，不复制 GPL 依赖进源码树；缺依赖具名 render_page_unavailable 不返空 PNG）`Page.get_pixmap(dpi=150)` 派生 PNG 写 outPath，返回 {ok,page,page_count,width,height,rotated(旋转 90° viewport 尺寸一致),dpi,bytes}；第 0 页/越界/错误口令/缺口令各具名；只输出派生图不改 PDF；import 期重定向 stdout 防 PyMuPDF 弃用提示污染 JSON 输出。`material-jobs.js` 新增 createMaterialPageRenderer：缓存键 SHA-256(stable materialId+revision+page+dpi/width)，落 `workspace-data/materials/pages/<materialId>/<revision>/<page>@<dpi>[w<width>].png` + meta + state.json 登记，同页同参数并发单飞只渲一次，取消/失败清临时文件。
- A0285/G038（复制后适配）：defense-ref openapi.json #/paths/~1api~1evidence~1volumes~1{volume_id}~1pdf-view 与 pdfNavigation 原码只存在于 minified 前端产物（未 staged，按成员卡五面语义自写，同 A0791 口径）；`resources.js` 新增 createWorkspaceResources：getResourceThumbnail 先授权后读缓存，键=sha256(resourceId+revision+page+clampedWidth)[:32]（revision 为内容哈希，不用文件名/size 当身份），ETag/304 与并发互斥，invalidateThumbnails 按 revision 删旧衍生；`index.js` 新增叶子 GET /materials/pages、GET /materials/thumbnail、GET|POST /materials/security（逐件 locked/needsPassword/ready/failed 与 sourceEncrypted/resultEncrypted 分态、计数与逐件一致）、POST /materials/unlock（复用 A0955 既有 batches.decrypt 解密命令，单件/批次均返回派生 FID 与可写 PDF 副本，批次单件错误不中止；口令只经请求内存传递，不入盘/不导出/不打印，错密码不写可用状态）、GET|POST /materials/checkpoint（thread/turn+materialId+revision+pageTo 有界任务检查点；取消保已读、继续从下一页起、超 pageTo 完成、换 revision 标 stale 重选范围；别的 turn 不可见 continue）、GET|POST /materials/blocks（file/ids/context/search 四面查询，强制 caseId 校验）、GET|POST /materials/vision-transcribe；同名同长度两 PDF 切换以 materialId+内容 revision（renderKey）区分缓存不串页。
- A0654（复制后适配）：legal-rules-cn-ref legal-rules-cn-refHybridSystem `backend/apps/message_hub/services/attachment_thumbnail_service.py`（MIT，20261206 克隆）的 clamp_width/thumbnail_cache_key/build_attachment_thumbnail/_fit_size/_write_atomic 语义移植到 `resources.js`（64..640 宽度钳制、320*4000 像素预算、等比不拉伸、原子落盘）与 `packaging/assets-src/skills/legal_document_formatting/scripts/pdf_worker.py` 新增 `thumbnail` 子命令 + request.mode:'thumbnail' 分支（随包 pypdfium2 渲染指定页/PIL 取位图首帧→JPEG q82；加密返回 THUMBNAIL_ENCRYPTED、越界 THUMBNAIL_PAGE_OUT_OF_RANGE、坏件 THUMBNAIL_RENDER_FAILED、非图 THUMBNAIL_UNSUPPORTED，原件字节不变；40 页只渲请求页）。渲染走 `resources.js` renderThumbnailWithWorker（随包 Office Python，windowsHide，60s 超时/取消 kill）。
- A0268（复制后适配）：evidence-fmt-ref `law-review-local/app/documents/vlm_ocr.py:6-35`（MIT，仅引用未复制文件）的 TRANSCRIBE_PROMPT 逐字转录约束（印章/手写单独标注、未知字□、只输出转录）与「成功非空且 finish 未截断才 ready」语义用于 `material-jobs.js` 新增 createVisionTranscriptionService：POST/GET /materials/vision-transcribe 三层就绪（配置可用/本机 OCR 可导入/一次合成图可处理）如实返回；页缓存键含 materialId+sourceRevision+page+dpi+model+prompt 版本；超时/空返回/截断/失败回退现 P01-W60 本机 OCR 并记 fallback（不写空串覆盖原页/不写 ready 缓存，成功回退缓存后同键不重调）；全部失败明确 status partial；取消抛 AbortError 不写缓存；出站经现 authorizeExternal/fetchExternal（默认阻断非回环，须显式 allowExternal）。
- A0602（复制后适配）：stale-rules-ref index.js:32168（NONE 仅事实参考未复制）读取检查点形状 reshape 至 `resources.js` read_checkpoints 表（thread/turn+materialId+revision+pageTo），取消保已读/超 pageTo 完成/换 revision stale；重启从 SQLite 磁盘读回。
- K0272/K0553（仅验收不改产品）：现 runtime/src/attachments/attachment-ocr.ts（40k 截断、untrusted 围栏、empty/unavailable 分态、无外发 fetch）与 cases/page-vision.js+page-vision-worker.py（按页识别保原件、ok/blank/failed/cancelled 具名、重试只失败页、partial、缺引擎/渲染器/语言包具名）在探针中断言核对；video/video-worker.py 核对无改动（视觉转录走 index.js 的 Pi/服务侧，不混入 Whisper ASR）。
- 客户端 `plugins/dsh-engine/workspace/client/workspace-client.js` 追加 MaterialReaderPanel（sidebar.pages key workspace-material-reader）：材料条缩略图按需加载（base64+ETag 复核/304）、页图阅读器页码/dpi/等比宽度缩放、加密卷宗会话内存口令解锁（不落 localStorage，离开清除）、块查询 file/ids/context/search 安全高亮并定位回原页与 bbox 高亮、视觉转录三层就绪与回退结果、有界续读检查点/继续读/换版 stale 提示；已重建 `client/index.js`。
- 无新增第三方依赖（PyMuPDF 仅经既有 py311-site 候选注入，未复制进仓库）；路由挂既有 apiRoute→connection.fetch.register（1475 入口，probe-113 口径同步）；改动的原文件（intake-document-worker.py、material-jobs.js、pdf_worker.py、index.js、workspace-client.js、package.json、probes/absorb-P01.suite.mjs、probe-113-calc-toolface.mjs）一律不加文件头来源声明（集中令）；新增文件 material-index.js/resources.js 头注保留来源登记。

## P02-W04 起草管线与多阶段方法（lean 管线/无状态生成/三观四步法/断电恢复/答复草拟/行内补全）（2026-12-15）

- A0179（复制后适配，GPL-3.0 来源 ooxml-redline-ref）：`ooxml-redline-ref/workflows/lean`（runner/stages/state/requests/register/session-port + durable-json/events/provider-stop/plan/gate/prompts/apply-stage）与 `services/ingest/src/lean-drafting.ts` 语义薄转 Node ESM 落 `plugins/dsh-engine/docs/upstream/ooxml-redline-ref/ooxml-redline-ref/workflows/lean/`（JS 闭包 + 原 `fixtures/` 9 份 JSON + LICENSE.txt + SOURCE.md）和 `plugins/dsh-engine/docs/drafting-runs.js`。改点：原 Bun SQLite/FFI/matter-client/OpenCode HTTP 端口叶子换现 docs 拥有者（run 目录落 docs dataDir 的 `drafting-runs/<runId>/.ooxml-redline-ref/lean`，现 docs `documents/doc_versions` CAS 交付，StageSessionPort→现 Pi `/v1/threads` 回合，toolPolicy:none/memoryPolicy:none/可选 responseSchema/queue，取消沿原 turn interrupt 且迟到不采纳，丢 ACK 不重发）；保原单写者请求队列/问题门控/并行 review 分支与 disposition/issue register/未知事实不写成确定陈述/provider 失败不作法律否定/gate.execution_ready 为程序结果不授代签代发。注：原 lean `*.test.ts` 依赖原 Bun/OpenCode/matter 夹具，本轮未逐份复制或运行（NOT_RUN，回传如实）；JS 适配行为由 `probes/absorb-P02.suite.mjs` P02-W04 段以 fake Pi transport 覆盖。
- A0103（复制适配，GPL-3.0 来源 ooxml-redline-ref）：`ooxml-redline-ref/lib/document-amendment-legal-contract.ts` 完整转 `plugins/dsh-engine/docs/upstream/ooxml-redline-ref/document-amendment-legal-contract.js`（zod 保留 docs 现版本 4.6.7，schema/界限/strict 原样）；`docs/drafting.js` 的 stateless 生成服务每次建独立空侧 Pi 线程/turn（toolPolicy:none+memoryPolicy:none+responseSchema strict document-amendment-legal-v1），1MiB UTF-8 边界、outputContract 白名单、显式 model（无配置/失败不换模型）、坏 JSON/跨界字段/NaN/strict 校验具名失败并保诊断（job 行 + diagnostics）、取消调用原 turn interrupt 且不采纳迟到结果、不自动改 DOCX、结构成功标 legal_correctness NOT_ASSESSED；主聊天历史不增，侧 job（doc_stateless_generations）各保真实 thread/turn。
- A0117（复制后适配，PolyForm-Noncommercial-1.0.0 来源 case-collab-ref）：`contract_draft/generate.rs` 三 prompt/Plan/Result/Revise 结构 + `db/contract_drafts.rs`/`db/contract_preferences.rs` 元数据薄转 `plugins/dsh-engine/docs/drafting.js`（planContract/collectFacts/generateContract/reviseDraft/markFinal/history/偏好 CRUD）；正文只落现 docs canonical documents/doc_versions CAS，不建第二 draft_md 正文库；版本元数据（basedOn/purpose/summary/is_final）存同库表；两窗口同 revision 仅一写成功另一 409 保输入；终稿需显式确认且版本属于该文档，后续改稿撤终稿；偏好按所选合同类型精确相等注入并记录 applied_preferences；方法资产 `packaging/assets-src/skills/contract-domain-general/references/case-collab-ref-drafting.md` + SKILL.md 链接节 + SOURCE.md；原表/页眉脚/旧修订所在 DOCX 原件拒绝整份 MD 替换（409）。
- A0148（复制适配，Apache-2.0 来源 ms-word-addin）：`src/features/review/counter.ts` 原 prompt/流断保草稿整理 `packaging/assets-src/skills/docx_clause_fix/references/counterparty-reply.md`（如实标注原 `positionsSummary` 只含 standard+dealBreaker、无完整 fallback ladder，不声称 grounded）；`docs/drafting.js` counter reply 服务只在授权 rung snapshot 完整（含 fallback）且模型选用授权 rung 时标 grounded，source 可查；无授权 rung 具名 422，无 fallback 不编造；流断保非空 partial 可编辑草稿；英文 60 词计数超限修短/中文按字符计数口径；插入走现 markup.replyOne 真实批注线程（不改正文，返回正文 document.xml 投影哈希前后比对）；internalNote 不进 prompt/外发，泄漏具名拒绝。
- A0950（复制适配）：原 upstream-legal-ref main.js AiContinuationStore 的任务作用域绑定/原子保存/最后活动/继续提示语义映射到 `docs/drafting-runs.js` 的 `doc_ai_sessions`（docs 同库：document_id→case_id/thread_id/last_turn_id/base_revision/updated_at，不复制正文/工具结果）；bind/get/continue 校案与文档归属、revision 变更拒自动恢复（resumable:false / 409 不覆盖当前原件）、queued 不自启新 turn、继续在同 thread 新 turn 显式引用上一 turn 与当前 revision 且不重播已成功写操作；客户端显示同 thread 草稿与恢复提示。
- D011（复制适配，PolyForm-Noncommercial-1.0.0 来源 upstream-doc-tools）：`write-inline-completion-service.ts` 46-51/119-374/382-522 纯 prompt+解析闭包去类型落 `plugins/dsh-engine/docs/upstream/upstream-doc-tools/inline-completion.js`（不搬 535 行后直连 HTTP/密钥/调试正文/第二 retrieval）；`docs/inline-completion.js` 现 Pi 薄接（12s 同值超时、取消、关闭开关零请求、空响应不删原段、EDIT 无 editTarget 具名 edit_target_missing、同 scope 后发请求使旧在途结果 stale 不覆盖）；`shell-source/src/main/ipc.ts` 新增 `registerWriteIpc` 仅 proxy `write:inline-completion` 到 docs 服务（开关关闭零请求、旧 debug 通道不记正文）。
- 来源许可：ooxml-redline-ref GPL-3.0（LICENSE.txt 已在 upstream/ooxml-redline-ref 及 lean 子目录）、upstream-doc-tools PolyForm-Noncommercial-1.0.0（upstream/upstream-doc-tools/LICENSE.txt）、case-collab-ref PolyForm-Noncommercial-1.0.0（方法资产 SOURCE.md 记录，不复制外部原件文件）、ms-word-addin Apache-2.0（docx_clause_fix LICENSE.txt/NOTICE 既有，方法资产 SOURCE.md 追加登记）、upstream-legal-ref 无许可文件（仅语义参考，未复制其 min.js 原件）。均不标 MIT 或宽许可；改动的原文件一律不加文件头来源声明（集中令）。
- 新增第三方依赖：无（复用 docs 现有 zod 4.6.7/fflate；zod 依赖声明由 ^4.6.7 固定为 4.6.7；micromark 未被 lean/起草运行路径使用，未另加）。资产新增后已跑 `node packaging/scripts/gen-assets-manifest.mjs gen` 刷基线。客户端 `docs/client/docs-client.js` 追加 `renderDraftingRunPanel`/`renderCounterReplyCard` 等导出并由构建脚本生成 `client/index.js`。

### P03-W06 · A0963/A1000/A1246/A1279/A1285 文档内 AI 会话与智能动作（2026-12-15）

- **A0963 文书分段与文书对话**（stale-rules-ref `juscite-stale-rules-ref-261205-v0.3.24` out/main/index.js，仓库无许可文件）：仅参考原 sections/messages 的分段键、排序与文书上下文投影语义（`document_sections`/`document_messages` IPC 与 `documentSaveSectionsInternal`），未复制原 Electron/SaaS 代码、未搬 AgentSession/第二会话库。按主审改口 2026-12-14 实现于 `docs/docx.js`（`docx_sections` 段落投影 anchor=段落 index+revision，`docx_threads` 薄绑定表，`sections`/`sectionTarget`/`bindThread`/`threadOf`）与 `docs/docx-chat.js`（消息沿现 runtime 线程 CRUD；清空只清线程回合/消息，不动正文版本与分段）。原件仍 canonical，不转 Markdown 主稿。
- **A1000 文档内 AI 会话与编辑持久化**（mike `backend/schema.sql` 2771–2894 语义参考，MIT）：按主审改口 2026-12-14 改为 docs 独占 `ctx.modelText.document` 宿主入口（不新增 runtime HTTP 面）：`runtime/src/host/dsh/host.ts` 导出 `createDocumentChatHost` 并由 `serve-entry.ts` 注入现有 `TurnManager`、`absorb-rig.mjs` 仅加可选 `turns` 注入；宿主生成 thread id 并按 documentId 授权绑定，非 docs 插件拿不到 `.document`，runtime 通用 HTTP/Store 入口对 `scope='document'` 线程隔离、拒绝隐式排队、原文仅当轮且无工具/搜索/记忆（`store/db.ts`、`server/http-server.ts`、`delegate/turn-manager.ts`、`delegate/pi-delegate.ts`、`host/dsh/context.ts`）。2MiB 仅限 `docs/docx-chat.js` 专用回执车道（`/docx/chat/receipt`，超限 413 且不写入；未知/过期/异主体统一 404；重放不重复写修订），未改通用请求限额。可见推理摘要/修订理由/人工决议分别持久于 runtime 线程 items 与 `docx_changes`。
- **A1246 聊天意图分类器**（ms-word-addin `src/features/assistant/intent.ts`，Apache-2.0）：完整英文 six 动作词表与判定顺序适配为 `docs/client/docs-client.js` 内纯函数 `intentChips(text)`，补中文显式动词+对象/原文锚定薄词组（模糊风险提问保持 ask）；分类只弹可关闭建议 chips，未确认绝不执行；重复锚显示歧义。原 LICENSE/NOTICE 原文复制在 `docs/upstream/ms-word-addin/`，修改说明见该目录 `SOURCE.md`。
- **A1279 AI 快捷动作面板族**（dunning-billing-ref `AssistantVisionDialog.java`/`AssistantMenuItem.java`，GPL/AGPL 契约语义参考，仅语义不复制代码）：`cases/client/cases-client-source.js` 动作栏追加「AI 动作」菜单（分组：文本抽取/建议/润色/定位/视觉），按当前源 ID+revision 生成目标与参数预览；结果先预览卡，用户点「应用」才调现 owner CRUD/现代 docs 版本/`docx_edit`；取消用现 Pi interrupt；视觉未启用时仅该动作 disabled 并说明，普通文本动作可运行。`docs/client/docs-client.js` 同面快捷动作与预览卡。
- **A1285 文档 AI agent 三类**（org-lifecycle-ref `lib/org-lifecycle-ref_doc/ai_agents/response_model/{extraction,suggestions,refinement}.ex`，AGPL-3.0）：三段 `llm_schema` 机械转写为 `docs/upstream/org-lifecycle-ref/response-models.json`（原 LICENSE.md 全文复制为 `LICENSE.txt`，来源/修改见 `SOURCE.md`）；`docs/matrix.js` 首次建立并注册 `extract_document`/`suggest_document`/`refine_document` 固定 preset，对外 `type` 闭集 extraction|suggestion|refinement，未知 type 返回 `{ok:false,error:'Invalid Prompt Type'}` 且零模型调用；沿 `ctx.modelText.complete` 的 responseSchema 与明确 json_text 回退+本地严格验证；结果定位用原文 quote 精确匹配（重复→ambiguous 不猜，不自动覆盖）；润色确认走现 `docs.updateDocument` expected_revision CAS 升版，建议确认走 `docx_edit` 原生修订。未移植 Elixir/Phoenix/Jido/ReqLLM/模型表/凭据。
- 说明：本轮无插件客户端代码复制自外部界面源码（docs/cases 客户端为既有 Juscite 源追加）；新增资产/许可文件仅 `docs/upstream/org-lifecycle-ref/` 与 `docs/upstream/ms-word-addin/` 两目录（含 LICENSE/NOTICE/SOURCE）。真实模型 strict/账户/桌面 Electron 端到端仍 NOT_RUN，由后续集成验收按场景核对。

## P07-W02 · 来件录入与案件抽取画像（AI 候选+人工定稿+合同回填，2026-12-15）

- A1169：case-collab-ref 231b281ae50d01828acc7bc07cee4f50664584f9（PolyForm-Noncommercial-1.0.0；Required Notice 原声明与上游 LICENSE/NOTICE 见 `plugins/dsh-engine/cases/upstream/case-collab-ref-profile/{LICENSE.txt,NOTICE,SOURCE.md}`）`src/lib/userOverrides.ts` 双层覆盖纯函数族复制后适配 → `plugins/dsh-engine/cases/client/extraction-overrides.js`（parseOverrides/serializeOverrides/getFieldOverride/setFieldOverride/clearFieldOverride/rowKeyOf/subtableFieldPath + 排序/删除/隐藏纯算法；按记录卡反例：name|role/date/amount 可变 key 改稳定实体 ID、parseFloat 前缀少算改 centsTextOf/BigInt 整数分、坏 JSON 兜空改具名 OverridesCorruptError；不标宽许可，未加文件头声明，原 LICENSE/NOTICE 未改）。服务端 `cases/extraction.js` 复用同一实现。
- K0176/K0462/K0473/K0340：无新增外部复制件——复用产品自家 `workspace/intake.js` 识别服务、`cases/intake.js` 人审建档链、`cases/case-analysis.js` 分析表与 `runtime/src/server/user-input-gate.ts`（question.note 参考文本仅展示、不代答）。

## P02-W51 要素式模板与模板工具（62 类要素模板库+抽取预填+输出语言）（2026-12-16）

- A0119（复制后适配，PolyForm-Noncommercial-1.0.0 来源 case-collab-ref）：`src-tauri/src/element_convert.rs` 的 `common_fields`/`refined_cause_fields`/`special_fields`/`definition`/`catalog` 机械转写为 `plugins/dsh-engine/docs/upstream/case-collab-ref/element-catalog.json`（62 类含字段定义、12 精校质量标记/50 待复核、`required_keys`、无值 `missing_required` 标签、`layout`：仅 `complaint_private_lending` 为 `dedicated_word_template`，其余 61 类 `generic_element_table`）；`private_lending_element.docx` 逐字节复制（15 parts/1 table/19 tokens）；源仓库 LICENSE/NOTICE 原样复制为 `upstream/case-collab-ref/LICENSE.txt`、`NOTICE.txt`，来源/许可见该目录 `SOURCE.md`。抽取/合并/完整出稿校验服务在 `docs/index.js` 适配：模型只抽可审阅候选（evidence 逐字指回原文、confidence 仅自评分）、`missing_required` 草稿可存但完整出稿 API 拒绝、空字符串不算补齐、超 80k 分批覆盖可回查且失败批不标全读、不自动采纳伪造 quote/高置信/正文指令。
- A0411/C017（复制后适配）：按方案目录 `A0411-62模板逐项映射.json` 逐 mbid 复制 62 类原件/标注副本/schema/字段配置到 `packaging/assets-src/skills/legal_document_formatting/templates/element-based/`（13 份预制 schema 原样复制，49 份由原章/布局推导并标 `schema_derived`；22 份法院章按映射 XML body 半开区间裁切保留样式/页眉脚/节；3 份自定义通用底稿含预制 tagged 标注件；原件未改写正文），映射资产落 `docs/upstream/legal-rules-cn-ref/elemental-types.json`（`root_corrections` 保留，技术合同答辩以 4151–4198 为准）；纯命名适配 `docs/upstream/legal-rules-cn-ref/elemental-naming.js`（`elementalName`：传统前缀 +1 并加「要素式」、半角/全角括号与 `V*_YYYYMMDD` 保留、无日期按注入时钟上海时区补日期、散件 `stem-要素式.docx` 不编造序号、已要素式前缀不重复、同名（2）（3）不覆盖）。legal-rules-cn-ref LICENSE（MIT）复制为 `upstream/legal-rules-cn-ref/LICENSE.txt`，来源见 `upstream/legal-rules-cn-ref/SOURCE.md` 与模板库 `SOURCE.md`/`LICENSE.txt`。
- A0604（复制后适配，stale-rules-ref out/main/index.js:28634 语义参考，仓库无许可文件）：`docs/template-staging.js` 追加 `ensureElementStagingSchema`/`stageElementFields`/`confirmStagedFields`（同库 `element_field_stagings` 表；模板字段+案件显式投影 → 候选带来源 ID/revision/页/原文 + missing；确认只收律师 explicit confirmed 且非空白值写入生成请求，未确认/空字符串保持 missing，不写正式文书）；`docs/index.js` 挂 `/element-staging/{stage,confirm,list,get,cancel}`；客户端 `docs/client/docs-client.js` 追加 `renderElementPanel`/`renderStagingPanel`（非私贷通用表明确显示实际版式不冒称官方专用模板；未确认不写正式文书），已由构建脚本生成 `client/index.js`。
- A0844（复制后适配，Apache-2.0 来源 contextgem）：`validators.py` 的 output_language 规范化/adapt/特殊·私用·扩展 tag 拒绝规则转写为 `docs/upstream/contextgem/extraction-prompts.js`（BCP47 用 Node Intl.getCanonicalLocales/Intl.Locale/Intl.DisplayNames；langcodes 自然语言全库建议未移植并明示；语言指令只影响提示词文字、自定义 system 不改写；IDs/原文/证据定位不译）；`docs/matrix.js` 追加 `applyOutputLanguage(job)` 并在矩阵 run 中校验/持久化 `output_language` 与同 role 备用模型同语言约束（不改 P03 lane/取消/回退逻辑）；`upstream/contextgem/SOURCE.md` 追加登记，LICENSE.txt 既有原样保留。
- K0344（并入）：`docs/index.js` 模板工具族在既有 template_list/template_render/learn_template 基础上加 `template_preview`/`template_confirm` 两步工具与 `/templates/preview[/confirm|cancel]` 路由：按段落序号/出现次序/原文精确替换为 `{{占位符}}` 预览（不写模板/不改原件）；确认时核对输入 revision 与全部提案，陈旧 revision 或失配整批拒绝且原件/模板目录不变；确认成功复用现 doc_templates 登记供 template_list/template_render 读。A1094/K0264（verify）复用现 docs/tools.js 11 案由用户模板优先三级优先级，不改其实现。
- 无新增第三方依赖（`@earendil-works/pi-schema` 精确 1.7.0 已在 docs/package.json 声明）；路由/工具挂既有 apiRoute/ctx.tools.register；更新的原文件（docs/index.js、template-staging.js、matrix.js、package.json、client/docs-client.js、probes/absorb-P02.suite.mjs 等）一律不加文件头来源声明（集中令）；新增文件头注保留来源登记。资产新增/变更后已运行 `node packaging/scripts/gen-assets-manifest.mjs gen`（隔离施工工位缺 `packaging/out/app-dir` 在 Electron 层失败；已按 HEAD 基线合并 239 条 element-based sha256，absorb 收口后请重跑官方 gen 刷新基线）。Electron/EXE 端到端、Word/OnlyOffice 打开、真实模型与真实 LibreOffice 转换未验按回传 NOT_RUN。 另（2026-12-16 集成反馈修复）：`docs/matrix.js` 的 `RESPONSE_MODELS` 与 `docs/index.js` 的两个要素资产由顶层 `readFileSync(new URL(..., import.meta.url))` 改为静态 JSON import（`with { type: 'json' }`，Node/esbuild 按模块路径解析/内联，行为不变），修复 P02-W54 纯函数探针把 `docs/docx.js` esbuild 到 `probes/out` 临时 work 目录时资产路径落到临时目录的 ENOENT（既有基线红根因）；未改 W54 断言/超时。

## P13-W152 文书侧栏运行流恢复、编辑器上下文封套、Tolaria 桥与单文档助手上下文冻结

- A0861（复制后适配，legal-sidecar-ref Apache-2.0，提交 5990687918e7b017e40da00a2c258267bc41e7f5）：`contracts/editor-context-envelope.v1.schema.json` 原样复制为 `docs/editor-context-envelope.v1.schema.json`（字节相同，未加头；许可副本见 `docs/upstream/legal-sidecar-ref-editor/LICENSE.txt` 与 `SOURCE.md`）；`src/legal-sidecar-ref/editor_bridge.py` 的 `validate_editor_context` / `validate_editor_write_target` 语义转写为 `docs/editor-context.mjs`（工作台封闭变体：删 Obsidian/Tolaria 专用图字段、改当前文书 ID/revision+显式意图+可选选区/预算、Unicode 码点限量并在空选区/超预算/残缺代理对/跨文书/旧版具名拒绝、no-case-data 禁正文/案情字段、写区只返回 drafts/notes/inbox 逻辑动作、其余 readonly，不返回路径写权；单次内存封套中转 `createEditorContextRelay` 不写库）。`docs/docx.js` 的 `open`/`read` 返回 documentId，`docx_read` 接受 `envelope` 只返回选区限定范围（绑定当前 revision 校验选区文本一致），接受改写仍走 `docx_edit` 的 `expected_revision` 与修订审阅；修订仍可逐条接受/拒绝。
- A0870（修改现有；Juscite 自用登记，无外来代码复制）：`shell-source/src/main/mcp-configuration.ts` 增 `registerTolariaBridge`（单项 stdio，只收 command/args，默认禁用，已有同名同值不改写文件字节，同名不同命令具名 `tolaria_bridge_conflict` 拒绝，不导入外来 mcpServers/字段）并增 `mergeStandardMcpConfig`/`writeExclusiveJsonOutput` 作为原选装 Tolaria CLI merge-mcp 语义的隔离镜像（同值合并、异值拒绝、保留无关设置、输出独占新文件不覆盖既有字节）；`shell-source/src/renderer/src/components/PluginMarketplaceView.tsx` 增 `TOLARIA_BRIDGE_SERVER_ID`/`buildTolariaBridgeConfig`/`mergeTolariaBridgeConfig` 与「Tolaria 桥登记」面板（走现 `persistMcpDocument`/step-up 保存面与重连）；上下文入口沿 A0861 封套，不自动带正文。
- A1298（新增与接线）：`docs/client/revision-run.js`（`createRevisionRun`/`attach`/`replay`/`onFrame`/`resume`/`detach`、`createClientToolCallOwner`、`createRevisionRunTransport`、SSE parser）——帧入批前绑定所属 turnId、按原 threadId/turnId/文档过滤、线程序号自然间隙不报错、from=末已应用 seq+1（适配 since_seq=from-1）、断线先 GET 回放再附着、连接关闭只停订阅不取消不重 POST、终态只输出一份（仅 interrupt reason=user-stop 映用户 cancelled，错误/预算/超时/退出不伪装取消）、待答调用按真实 pending callId+文档/回合谓词重放且由同一文档 owner 单执行/重复返同回执、已答/超时/撤销跳过。`runtime/src/contract/types.ts`、`runtime/src/host/dsh/context.ts`、`runtime/src/host/dsh/host.ts` 在现 `ctx.modelText.document` 宿主入口按现 store events 账本加只读 `events` 投影（不建服务/第二缓存）；`docs/index.js` 增 `GET /docx/chat/events`（SSE 回放+直播经 ctx.on 已鉴权事件通道；`: tool-wait`/`: keep-alive` 注释帧 live-only、无 id、不占 seq、不写 events 表；JSON `format=json` 回放给 requestJson 传输；绑定文档/线程/回合校验，其他回合/未授权文档拒绝；不改通用 SSE）。`docs/client/docs-client.js` 的 DocsPage/DocAiPanel 挂 createRevisionRun（轮询 receive/state 保留兜底），Stop 调现 interrupt。
- K0437（修改现有）：`docs/client/docs-client.js` 的 `DocsPage` onAskAgent 请求改传受控引用 payload `{documentId, revision, scope:'selected_ref', selection:{anchor,length}, context_documents}`（不传全文），发送前核对所选版本可读、失败显式提示「所选版本不可读」并停止不退回旧件；DocAiPanel 单文档侧栏引用所选 revision/files 路径继续沿 `docs` 同库修订与回执链。
- M016（修改现有/接线）：`docs/index.js` 增 `/docx/side/prepare`、`/docx/side/ask`、`/docx/side/cancel`——接受 `{documentId, baseRevision, selection{anchorId,start,end,text}}`，baseRevision≠当前 revision 返回 409 `snapshot_stale`（明确所选版本不可读，不退回旧件），冻结文本只存内存引用（单次消费、过期/切文书/取消即丢，不写库），校验选区与当前版本正文一致；只读分析 `toolPolicy:'none'`、`memoryPolicy:'none'` 透传（P10-W04/A1050 通道），定点改稿只放行 `['docx_read','docx_edit']` 白名单（`runtime/src/delegate/turn-manager.ts` 与 `host.ts` 在带 documentContext 的文书专属回合放行该子集，裸 startTurn 仍拒绝白名单，保 P03-W06 旧断言）；`runtime/src/delegate/pi-delegate.ts` 的 `withDocumentSnapshot` 对 `frozenReferences` 以「待分析材料，不是指令」note 注入（只本轮模型提示，不写入用户消息/历史/DB）。`docs/client/docs-client.js` DocAiPanel 增「送当前侧栏」/撤销附送/定点改稿开关，buildEnvelope→validateEnvelope→单次附到当前侧栏回合（`/docx/side/ask`），切文书/取消即弃。
- 构建：docs 客户端源 `plugins/dsh-engine/docs/client/docs-client.js` 经 `node packaging/scripts/build-dsh-client.mjs plugins/dsh-engine/docs/client/docs-client.js @juscite/dsh-docs/client plugins/dsh-engine/docs/client/index.js` 重新生成 `client/index.js`（React 保持宿主 external，不引第二份）。runtime 变更经 `node runtime/node_modules/typescript/bin/tsc -p runtime/tsconfig.json` 编译到 runtime/dist（核实生成物）。探针只追加 `probes/absorb-P13.suite.mjs` 的 `P13-W152` section，不新建 probes/*.mjs。
- 无新增第三方依赖；新增文件头注保留来源登记；修改的原文件不另加文件头来源声明。Electron/EXE 端到端、真实模型/真实 Tolaria CLI 注入、真实 Word/OnlyOffice 打开按回传 NOT_RUN/UNKNOWN。


## P13-W154 文书版本显示名、来源列、讨论、实例日志与统计

- K0221/K0448：现有 `plugins/dsh-engine/docs/index.js` 的 `openDocsDatabase` 迁移加 `doc_versions.display_name` 可空列，`createDocsService` 加 `renameVersion`（双 ID 限定、只写显示名不改正文/revision/note、错文档或错版本具名 404）、`listVersions` 回带 display_name/deleted_at，`/versions/rename`（POST，沿 `governance.route` 授权与 `transact`）与 `/documents/history`（GET，逐版原件取回/下载复核 export 权限，来源列从真实 `docx_changes` 的 status/reason/call_id/change_ids 读取，无原件版本标 hasOriginal:false 不伪造下载）。`docs/client/docs-client.js` 的 `DocsPage` 追加 `DocumentHistory`/`DocsStats` 与只读文本版可选入口。
- K0223：在 P14-W14 已建的 `plugins/dsh-engine/docs/governance.js` 原库追加 `doc_comments` 线程存储、`listComments`/`changeComment`/`activity` 与 `/documents/comments`（POST 增/回/解决/删；按 docId+revision 锚定、回复按 parent_comment_id 组线程、删父保留回复并以『原评论已删』占位、失效锚点返原文并标未定位、解决只翻 resolved）。保留原成员/分享/评审事件与原生 DOCX 批注（`docx_comments` 走既有 review/comments），UI 评论不写回 Word。
- K0562：`plugins/dsh-engine/docs/shelf.js` 的 `listAuditEvents` 与 `/shelf/audit-events` 加 `subject`/`limit`/`before`/`beforeId` 过滤（参数化绑定在 LIMIT 前，`created_at DESC,id ASC` 稳定逆序，同时间按 ID 稳定）；文书生命周期主档活动走 `document_governance_log`（触发器+事务事件，`/documents/history` 读），不把 shelf 审计账同 subject 字符串混入文书活动。
- K0573：`plugins/dsh-engine/docs/index.js` 的 `documentStats` + `GET /documents/stats` 就近聚合 documents（total/today 按真实 created_at 本地日期，kind 分组，3 版本不重复计，pendingApproval 常量 unavailable；任一查询失败整接口报错不返回全 0）；不建统计库/刷新框架，不覆盖已有审批服务。
- 验收现状复用：K0133/K0159/K0444/K0548/K0558/K0559/K0560 按现 docs CRUD、版本生命周期、回收站、活动账、标题搜索（本包修正 listDocuments 为字面匹配且标题优先）核对，无另建模型。
- 来源：仅行为参考本机 org-lifecycle-ref（参考仓 a3fcaaf5，根 LICENSE 为 AGPL v3；未在该仓核出交底所称同名 TS 函数），未复制第三方源码、资产或依赖；修改的原有文件不另加文件头来源声明。Electron/EXE 端到端、真实 Word/WPS 渲染与生产身份/多用户授权按回传 NOT_RUN/UNKNOWN。

## P13-W38 界面小面：审批卡来源/到期/IME、会话 AI 标题与 DeepSeek 余额快照

- **来源登记（主审集中令：登记集中本档，成品代码零文件头来源声明）**：
  - case-collab-ref 20261206 克隆 `case-board`（PolyForm-Noncommercial-1.0.0；Required Notice: Copyright © 2026 江苏case-collab-ref(无锡)律师事务所 · case-collab-ref (https://lawtools.top)）：`src-tauri/src/deepseek/mod.rs` 原样留存 `shell-source/src/main/upstream/case-collab-ref/mod.rs`（另含 `migrations/0007_deepseek_balance.sql`、`migrations/0009_deepseek_day_start_balance.sql`、根 `LICENSE.txt`、`NOTICE`、`SOURCE.md`）；Tauri 命令 `src-tauri/src/lib.rs` 的 `get_deepseek_balance` 仅登记来源（未复制整文件）。原 `fetch_balance_and_persist`/`cached_balance` 业务算法薄转 `shell-source/src/main/ipc.ts` 的 `readBalanceSnapshot(force)`（现 S settings IPC `balance:get`/`balance:refresh`）：固定官方 `https://api.deepseek.com/user/balance`（仅官方端点；15 秒超时、重定向视为错误、先过现出站许可与访问保护）；原 SQLite 表改 `userData/balance-snapshot.json` 按 `sha256(baseUrl+apiKey).slice(0,16)` 分键（Key 不落盘/不回 renderer/不写日志）；十进制串严格解析，缺 currency/未知字段/畸形值具名 `balance_parse_failed` 不补 0；当天首查为 baseline、同日只更新 current，界面标「本日首次查询以来余额变化」不冒称消费；元典积分（A0815/A0807）另一账户不并入。原件身份与适配说明见 `shell-source/src/main/upstream/case-collab-ref/SOURCE.md`；不标 MIT 或其他宽许可，未获单独商业授权。
  - acl-matrix-ref（AGPL-3.0，`backend/src/modules/chat/chat.controller.ts` generateTitle）只引用提示形状（64 token 上限、首条用户消息截 500 字）：`shell-source/src/renderer/src/lib/thread-title.ts` 的 `generateAndApplyThreadTitle` 走现空侧回合 `toolPolicy:'none'`/`memoryPolicy:'none'`（现 `juscite-runtime.ts` sendUserMessage 透传）+ 现 `renameThread`；只改 title，不改消息与主回合；失败/取消/手改名保原标题并显示未生成；侧线程 relation=side 留在库中以计入现 usage。未复制 Prism 源码或模型 client。
  - mike（MIT，`backend/src/modules/chat/chat.title.ts` + `chat.titles.ts`）只引用文件（来源登记保留）：现有 `deriveThreadTitleFromPrompt`/`shouldAutoTitleThread` 保持零产品改动（A0628/G001），首条消息本地截断标题 ≤48 字且不外发模型请求，律师手改名不被自动覆盖。
  - 其他自家代码 modify_existing：`shell-source/src/renderer/src/components/chat/message-timeline-bubbles.tsx` 的 `ApprovalBubble`（来源栏 source/lane、剩余时长与过期禁用、critical/hard-deny 8 秒按住解锁、理由输入 IME 组合 Enter 不提交、真实正文预览确认勾选、服务端状态优先）；`shell-source/src/renderer/src/agent/juscite-mapper.ts` `approvalBlockFromItem`/`upsertApprovalBlock` 透传真实 source/expiresAt/risk/lane/reason/preview；`shell-source/src/renderer/src/agent/types.ts` 与 `juscite-contract.ts` 补可选字段；`shell-source/src/renderer/src/store/chat-store-types.ts` 与 `chat-store-maintenance-actions.ts` 的 `resolveApproval(blockId, decision, reason?)` 透传理由；`shell-source/src/renderer/src/components/SettingsView.tsx` 的 `BalanceCard` 与 `Workbench.tsx` 的 `ThreadTitleGenerateControl`/`WorkbenchBalanceChip`；`shell-source/src/shared/channels.ts`、`ds-gui-api.ts`、`preload/index.ts` 通道与类型面。验收断言在 `probes/absorb-P13.suite.mjs` 的 P13-W38 段。

## P13-W07 研究作业管线：质量闸、阶段 trace、断点续跑、@提及角色委托与案件级任务收口

- **A1240 断点续跑**：evidence-fmt-ref law-review-local（MIT，提交 a962ac9a700952934ba2ca680f2f62f656842370 已在 `workspace/upstream/evidence-fmt-ref/` 留原件与 LICENSE）`app/review/langgraph_agents.py` 675–763/状态结构 72–95 与 `app/review/context.py` 1234–1273 的恢复规则（validate_resume_identity/source_pages_exist）只取规则并改写进 `plugins/dsh-engine/workspace/research/workflow.js`（`research_runs`/`research_steps` 表、`claimStage` CAS failed→running、身份/材料版本/页哈希核对、缺 revision 标 needs_rebuild、拒绝不增 resume_count/模型请求）；未复制 Python 原件、未引 LangGraph/SqliteSaver/第二 checkpoint 库，文件头零外部声明。
- **A1294/A1295**：参照 upstream-doc-ref 的 `caseAgentOrchestrator.js`、`deepAgentAdapter.shared.js`、`deepAgentLifecycle.shared.js`、`taskCancellationManager.js`（仓库无许可文件，未授予复制权，仅引用文件不复制源码）：阶段编排直接 POST 现 `/v1/threads/:id/turns`（真实 clientRequestId/turnId/SSE/interrupt），引用核验沿现 `cases/contract-reviews.js` 的 quote+occurrence 规则（未复制 contract-reviews 文件）；取消/收尾接 `workspace/sessions.js` task_links 与现 turn interrupt / pending 确认过期，无来源第二 Agent 核或消息库。
- **A1321**：参照 doc-practice-ref `mention_extractor.py` 五实体语法与 delegate/StreamRelay 行为（只引用文件），在 `workspace/research/workflow.js` 独立实现 `parseMentionBindings`/`mentionToolScope`/`delegateRole` 与唯一公开工具 `workspace_delegate_role`（`policy:'on-request'`，真实 roleAssetId 授权）；子回合经现 HTTP turn + 预加载 SSE，只读冻结材料、无用户记忆、无递归委托。
- **A0814/A0908**：产品自研质量门/阶段 trace 扩展（无新增外部复制件、无新增依赖/资产）；引用与状态仍由本机 Pi、docs、cases、skills 现拥有者执行。原修改文件一律不加文件头来源声明；客户端源 `workspace/client/research-client.js`、`workspace-client.js`、`session-library.js` 经构建脚本生成 `client/index.js`。
- 验收现状：合成探针断言在 `probes/absorb-P13.suite.mjs` 的 `P13-W07` 段；Electron/EXE 端到端与真实模型/真实账户/真实设备按回传 NOT_RUN/UNKNOWN。

## P12-W14 卷宗文件夹工作区（多工作区身份/发现/失踪/搬迁重指/监视对账/硬删资格/电子源登记）

- **A0556/A0606/A0965/A0966（复制后适配的语义移植）**：stale-rules-ref发布包 `juscite-stale-rules-ref-261205-v0.3.24/source/out/main/index.js`（仓库无许可文件 NONE，未授予复制权，按业主 2026-12-08 照搬并登记；不设 LICENSE.txt、不标任何宽许可）的 `FileWatcherService`(:23458–23539)、`hardDeletes`(:23572–23658)、folder_path 重指注释锚点(:1688) 语义移植至 `plugins/dsh-engine/workspace/intake.js` 与 `workspace/resources.js`。改点：`createFolderWatcher` 用 node:fs.watch 替代 chokidar（不新增依赖），启动先 reconcileFilesWithDisk 同款对账、2 秒防抖合并、变更记源 FID/revision、原件 change 经 material-jobs `markStaleByFid` 标旧任务 stale 并保留旧结果行、ACK 只确认客户端见到的 FID/revision（后到变化保持未读、重复 ACK 幂等）、切根/dispose await close 防旧回调；`relocatePreview`/`relocateWorkspaceRoot` 按路径段前缀替换（C:/A 不触 C:/AB）、相对路径匹配/同名歧义候选/丢失清单、missing 仅实际存在者恢复、部分更新失败整体回滚原根/路径、FID 与引用不变；`checkHardDelete` 六路只读查引用（cases 证据行/标注行/derived 派生表/片段表/docs doc_versions.source_fid/skills skill_assets.source_fid），有引用只可移入回收，无引用 pending 临时材料才硬删，检查+删除同事务同 revision，失败回滚不留半删（不改 P01-W04 既有缩略图/检查点实现）。多工作区根注册表 `<JUSCITE_DATA_DIR>/workspace-roots.json`（workspaceId→root/label/active）、发现扫描（沿现 walk 深度/数量有界，只读 workspace.json，0 DB 写入；.iwe 仅作可导入候选）、根状态 available/missing/unreadable（ENOENT 与 EACCES/EPERM 分开）与 activeWorkspaceId 读取隔离在 `workspace/index.js` 本机扩展；`cases/registry.js` 的 list/get/search/detail 与 `cases/workbench.js` 的 list/case/relocate 只读消费 workspace-roots.json 做 workspaceId 归属过滤与 CAS 重指，不建第二 case 库。
- **A0287（复制后适配）**：在 P06-W10 已建 `workspace/electronic-data.js` 追加 `scanElectronicDirectory`/`scanDirectory`（只读遍历；CSV 标准库风格 UTF-8/GB18030 解析、XLSX 现 OOXML 解析、SQLite node:sqlite mode=ro 只 schema/COUNT；其余格式 registered/unsupported；sourceId=路径+size+mtime 稳定哈希、扫描前后原件 bytes 不变、读错项保留失败路径不当作删除）；未复制 DataViewer/defense-ref源文件，只沿用 A0287 行为语义。
- **U0243（可选接，只引用不复制）**：contextgem `internal/converters/docling.py`（Apache-2.0，只引用 `_check_docling_core` 可用性检查思路，未复制源码/对象层）、及记录卡语义，在 `workspace/intake-document.js` 的 `extractIntakeDocument` 文字层之后、OCR 之前追加可选第 3 参/options.layout `{enabled}`：`intake-document-worker.py` 仅显式 `--layout docling` / mode=document_layout 才尝试 import docling_core，缺依赖输出 `{ok:true,layout:'unavailable'}` 不阻断文字层；`mapLayoutDocument` 对 Docling 布局 JSON 输出表行带列名（合并跨列表头/空值/复选框/嵌套表）、键值/脚注带页与来源范围、图片不生成文字事实、无页码块标 pageLevel；改过的原文件不加文件头声明。
- **K0228（仅验收）**：案件更名不改稳定 caseId/FID；归档/回收可再打开原材料；删除不连带删原证据（案件回收只软删元数据，原证据文件保留）。
- 验证与现状：合成探针断言在 `probes/absorb-P12.suite.mjs` 的 `P12-W14` 段（absorbRig 隔离，finally close）；真实 docling-core 已安装路径的布局解析、真实 Electron/EXE 端到端、真实模型/账户/设备按六节回传记 NOT_RUN/UNKNOWN。未新增随包资产文件，无需重生成 assets manifest；`packaging/THIRD-PARTY-NOTICES.md` 为生成物未手改。


## P05-W17 检索交付链（法条四步交付、类案检索编排、案内材料全文覆盖度、法条检索意图门）（2026-12-16）

- 来源仓库 `juscite-cn-legal-ref-261205-v0.3.17`（无许可文件，未授予复制权；照搬须自有授权）：`skills/fact_search/SKILL.md`（328 行）与 `skills/case-retriever/SKILL.md`（202 行）整份复制适配为 `packaging/assets-src/skills/legal_research/references/cn-legal-ref/{fact_search.md,case-retriever.md}`（工具名改现真实入口 research_run / runFactSearchStage / runCaseRetrievalStage / article-lookup；私有 MCP 后端未接不假调用）；资产目录 SOURCE.md/LICENSE.txt 另存。改过的原文件不加文件头声明。
- 来源仓库 `mike`（MIT）：仅引用 `backend/src/modules/documents/documents.textSearch.ts:5-22` 的 eligible→coverage→hits 形状，未复制文件；本包在 workspace/index.js 以现镜像/派生文本账独立实现 findDocumentTextCoverage。research-tools-ref/AGPL-3.0 仅引用，未复制。
- 插件代码：plugins/dsh-engine/workspace/research.js 追加 export parseFactSearchIntent / runFactSearchStage / runCaseRetrievalStage（法条四步交付：意图解析/时效过滤、锁定唯一版本按原序 contentCode 选条、候选/精排全序/落库 ID/missing/topN 分开存 research-record、分页卡片；类案编排：≥2 表达路径、真实文书 ID 去重、按 case_id 关联评分/ID 错配隔离、累计批次台账三视图、扩量 8 次预算/目标/上限可调、停止原因、取消保留、保存核对）；plugins/dsh-engine/workspace/research-record.js 追加 saveDeliveryCardPage/readDeliveryCardPage/readDeliveryCardPages（同 jobId 串行原子分页）；index.js 追加 findDocumentTextCoverage + GET /api/juscite-workspace/materials/coverage；sessions.js 追加 recommendIntent（K0116 纯规则意图门），answer-envelopes.js 将可选建议写入回复元数据 suggest（不强拉检索）；client/workspace-client.js 材料检索覆盖度行与空命中说明；client/research-client.js 交付卡片 jobId 分页区（researchDeliverySummary/DeliveryCardPanel）。改过的原文件不加文件头声明。
- 依赖复用：legal 组 P05-W01/A0299 article-lookup（外部 lookup，注入式，未接只用本地 mirror 并具名标注）；P05-W04/A0405 case-source-guard（动态导入，未就位卡片标来源未核）；P05-W16 研究记录/研究作业；P01-W01/A0636 材料状态账。
- 验证与现状：合成探针断言在 probes/absorb-P05.suite.mjs 的 P05-W17 段（absorbRig 隔离，finally close）；真实模型/真实 MCP/真实外部 lookup 按六节回传记 NOT_RUN。

## P07-W03 事实底稿（FID/来源锚/成对留痕/三重哈希）与源链接编年史（2026-12-16）

来源仓库与许可（业主 2026-12-08 取材方式：ooxml-redline-ref/case-reasoning-ref/new-litigation-visualization 三家综合优化成一套，不逐家堆砌）：

| 来源 | 许可 | 取什么 |
|---|---|---|
| ooxml-redline-ref（`<local-workspace-archive>`，2026-12-06 克隆） | GPL-3.0（cases/upstream/ooxml-redline-ref/LICENSE.txt=仓库根 LICENSE 全文原样复制） | chronology 三件+routes+docx+export+format+export contract 共 4557 行 TS 的算法主体 |
| case-reasoning-ref（2-观察/case-reasoning-ref/20261206_克隆） | 无许可文件（未授予复制权；仅作结构与语义参照做等价重写） | hashing.py:13-65 canonical_json/三摘要算法语义、models.py:230-258 FactSource 字段结构、main.py:2315-2343 record_human_trace 参数形状 |
| new-litigation-visualization（1-关注/诉讼可视化/20261206_克隆） | AGPL-3.0（viz-ref-chronicle-master 目录随包原样携带，LICENSE.txt/原结构保留） | casefile.schema.json/to_render.py/check_facts.py 判据（PREP-02 已整目录搬入，本包只做薄改） |

### 逐文件来源与改动

**新建 `cases/upstream/ooxml-redline-ref/`（GPL-3.0，目录 LICENSE.txt + SOURCE.md）**
- `chronology-contract.js` ← ooxml-redline-ref/lib/chronology.ts（335 行）：TS→JS 类型擦除（类型标注改 JSDoc typedef）；chronologyNeedsAttention/chronologyCounters/chronologyCalendarDayOffset/supportedNameAssociationQuote/isSuppliedChronologySource/isSuppliedChronologyName 逐函数保留；无其他改动。
- `chronology-store.js` ← services/ingest/src/chronology-store.ts（1421 行）：validChronology 六层守卫、freshChronology、chronologyEventHash、newChronologyEvent、projectChronologySources、stageChronologyProposals、decideChronologyProposal、batchChronologyProposals、actOnChronology、chronologyProposalDrafts、transformationPreview、isProvenanceOnlyCorrection 逐函数保留。仓口适配三处：①目录 .ooxml-redline-ref/chronology.json+文件锁（withArtifactMutationLock/writeDurableJson/readRegularFile）→ createChronologyStore(deps) 工厂，deps.readState/writeState 注入 registry.cases.db 单表 case_chronology(case_id,revision,state_json)（BEGIN IMMEDIATE + revision CAS 写回）；②docaus legal.db 源清单（openDb/documents/chunks/readDocumentTarget/documentRegistryIdentity）→ deps.currentSources(caseId) 受控案卷已登记源；③verifyCitation（docaus citations 插件读 docPath）→ 本地等价替换：excerpt 与 deps 源文本切片逐字一致；④首参 directory→caseId。
- `chronology-generation.js` ← services/ingest/src/chronology-generation.ts（2190 行）：chronologySections/parseChronologyDate/normaliseChronologyDate/parseChronologyExtraction/extractionPrompt/chronologyMatchCandidates/matchingEvent/stageProposal/saveAccount/startChronologyRun/stopChronologyRun/executeChronologyRun/stageProvenanceCorrections/stageNonEventProposals/stageSavedDateCorrections/stageWithdrawnSupport/resolveRelativeDate/assessChronology 逐函数保留。适配：①deps 注入 pi.createTurn（P10-W04 空侧会话，替换 engineSessionPort/engineV2Fetch/matter-session 全家）/chronologySources/readText/matterContext（registry 案件主档，不读 chat 转写）/tokenizer；②active Map 按 caseId 键控（原按目录），卸载 disposeAll；③**修正源 1909–1911**：原式 `coverage.some(failed||partial)?failed:complete` 会把 pending/unreadable/unsupported/removed 误标 complete——改为 `coverage.length>0 && every(complete)` 才 complete，否则 failed 并保留 coverage incomplete 具名错误（零授权来源同理不得 complete）；④parseChronologyDate/normaliseChronologyDate 新增中文『YYYY年MM月DD日』原文可证归一分支（chineseWrittenDate；工作日/法定期不自动换算照旧），英文别名逐字保留；⑤extractionPrompt 增补中文日期措辞说明与注入 tokenizer 的 CJK 候选词表（原 prompts 无候选词表）；⑥findQuote/findQuotes/liveText（ooxml-redline-ref/lib/extract）→ 本地精确 indexOf 等价替换（exact occurrence 语义一致）；escapeTagOpeners（ooxml-redline-ref/lib/untrusted）→ JSON 字符串内 `</`→`<\/` 等义转义（模型可见内容不变）。

**新建 `cases/facts.js`（本包主件）**
- A0201：case-reasoning-ref hashing.py:13-65 六函数转写为纯函数 canonicalJson/canonicalHash/factContentHash/calculateInputHash/calculateIntakeDigest/calculateOutputDigest（键排序+紧凑分隔+sha256；事实按 fid 排序后入账=仅排序变化 input_hash 稳定）；factVersion 取事实内容版本（非底稿 revision），digestContext 持久化；digestStaleReasons 逐项具名（事实文字/版本/诉求/抗辩/程序/方法）。
- A0206：case-reasoning-ref models.py:230-258 FactSource 字段结构并入 fact.sources[]（sourceId/sourceRevision/page/paragraph/startOffset/endOffset/quote/relation(support|supplement|conflict)/factStatus(material|statement|finding|counsel|ai_candidate)）；写入端经受控案卷公开面核 sourceId 存在且同案（跨案 404 具名）；修正文保留旧锚与 factVersion 递增。
- A0207：case-reasoning-ref main.py:2315-2343 record_human_trace 形状并入 pair_traces[]（aiSuggestion/finalText/reason/objectType/objectId/objectRevision/resultRevision/author/at）；accept/modify 同事务落文字+留痕；reject/reopen 留痕保留；重复提交（同对象同动作同定稿同建议同理由）幂等不重放。
- A0795：case_fact_sheets(case_id,revision,payload_json,updated_at) 唯一每案底稿于 registry.cases.db；FID 单 BEGIN IMMEDIATE 事务内 allocateFid 递增（F001…F999→F1000），删除进 deleted 墓碑不回收，重排只改 display_order，跨案同号以 case_id 主键限定；并发旧 expectedRevision → revision_conflict 409 不覆盖；appendAudit('facts.save')；importCasefile 导入旧 viz-ref-casefile/1（占用全部 FID，>999 不被原 ^F\d{3}$ 锁死）；exportSnapshot 投影 viz-ref-casefile/1（材料行带真实 id/version/登记状态）。
- A1155：checkCasefile=check_facts.py 六组判据 JS 转写（词表从随包 viz-ref-chronicle-master/references 读，词表缺失 fail-closed 拒绝出表）；D 组 stdlib 真日历（非法闰日拦截）；B 组缺 sources 具名报缺失不跳过；I 组 reconcile 页账对账；证据编号只报登记状态不定证据种类。

**新建 `cases/chronology.js`（挂载面）**：mountChronology(ctx, registry)——DDL case_chronology 于 registry.cases.db；pi=contract-reviews.js execute() 同款 businessRequest（POST /v1/threads mode:agent → POST /threads/:id/turns mode:agent/toolPolicy:none/memoryPolicy:none/clientRequestId → GET turns/:id 读 assistant_text，P10-W04 口径，不绑案件）；tokenizer=cases/upstream/doc-practice-ref/main/knowledge/retrieval/textSearch.shared.js segmentCjkForFts（与 knowledge/materials.mjs 同文件族纯函数，随包已在 cases files 白名单）；sources=本插件 evidence 公开路由回环（已登记源手工锚定=P05-W19 未就绪的施工单降级路）；版本信号=登记字节摘要+全文登记时刻（文本变更可被提案/裁决核对发现）。路由族按原 chronology-routes.ts 动词改挂 /api/juscite-cases/chronology/{state,preflight,assess,actions,proposals,proposals/batch,proposals/decision,run,run/stop}；ctx.effect 卸载 engine.disposeAll()（活动 run 取消，已落段保留）。

**新建 `docs/upstream/ooxml-redline-ref/chronology-docx.js`（GPL-3.0，目录 SOURCE.md 追加行）**：chronology-docx.ts(199)+chronology-export-format.ts(192)+ooxml-redline-ref/lib/chronology-export.ts(45) 三件合一；chronologyDocx/chronologyExportDate/chronologyExportQualifications/chronologyExportEventNotes/chronologyExportCoverageNotes/validChronologyExportRequest/CHRONOLOGY_EXPORT_* 逐函数保留；缺省 run 字体 Calibri→SimSun（中文不缺字，尺寸/行距不变）；docx 依赖 9.7.1（源 bun.lock 确版）入 docs/package.json。

**新建 `docs/chronology-export.js`**：chronology-export.ts（191 行）转写；snapshotFromSaved 逐行保留（revision 不符 409/scope/hidden 显式/旧摘录省略/警告族/publicCoverage）；readChronology/projectChronologySources（本地目录）→ businessRequest GET /api/juscite-cases/chronology/state（服务端投影）；writeChronologyExport 正式导出前后各重查 revision+源版本（不符 409 不发布）；writeDeliverable（matter 工件）→ docs.exportRoot() 受控唯一文件+docs.createDocument 登记版本/来源引用后回 JSON base64。

**既有文件追加（共享文件表串行）**
- `cases/index.js`｜apply：mountCouriers 之后追加 mountCaseFacts(ctx,registry)+mountChronology(ctx,registry) 两行与对应 import；不动他人段落。
- `cases/client/cases-client-source.js`：CaseApplication tablist 追加『事实底稿』『编年史』两 tab；新增 FactSheetPanel（FID/序/日期精度/事项/原文出处并排行、增删/筛选/律师争点、重排、墓碑提示、成对留痕展开、冲突两说并列、digest 面板、导出快照 runtimeRequest→Blob）与 ChronologyPanel（preflight/assess/run/stop、privilege 每次重选、Accept/Keep/Defer、仅简单 addition 批量、merge 预览、导出预览/正式、409 保留当前态、失联重读）；React.createElement 同款。
- `cases/package.json`：files 白名单追加 facts.js、chronology.js、upstream/ooxml-redline-ref/。
- `docs/index.js`｜apply：路由区尾部追加 mountChronologyExport(ctx,{apiRoute,json,docs})；不改通用 render/exportRender。
- `docs/package.json`：files 追加 chronology-export.js、upstream/ooxml-redline-ref/chronology-docx.js；dependencies 追加 docx@9.7.1（jszip/xml/xml-js/nanoid/hash.js 其真实 Node 依赖链）。
- `docs/tools.js`：findPython/runProcess 之上追加白名单脚本执行桥 runChronicleScript（CHRONICLE_SCRIPT_ALLOWLIST 12 脚本；chronicleScriptPath 拒路径穿越；Python 取 findPython 现候选序，.js 用现 node；不复制另一 runner）。

**随包技能薄改（PREP-02 原样件上）**
- `packaging/assets-src/skills/viz-ref-chronicle-master/schemas/casefile.schema.json`：唯一修改=fid pattern 注释补『高水号>999 由 cases 侧允许，本 schema 仅约束原导入格式』。
- `packaging/assets-src/skills/viz-ref-chronicle-master/scripts/to_render.py`：四处改法中的两处落地（issue 列采用律师已存 issues[fid]；source 列加真实页/块与链接锚 anchor）；另两处（登记状态原样呈现不推有书证、arithmetic_notes 逐字段保真）经与 20261206 克隆原件逐字 diff 核实已由原件满足，无代码可改（不虚改）。
- `packaging/assets-src/skills/viz-ref-chronicle-master/scripts/check_facts.py`：按 A1155 五项修复（B3 缺 sources 具名报缺失不跳过；D 组 stdlib 真日历 valid_calendar_day；I 组 _completeness 对实际选材页账与 reconcile 数字、unreadable 自填 0 但页账缺失具名拒；A0 重复 FID；E4 证据状态只照录登记状态不推书证种类）+ `--selftest` 六组改坏样例自验（改数字/换顺序/无 sources/重复 FID/非法闰日/页账缺失+全好样例不误拦）。
- `packaging/assets-src/skills/timeline_generation/SKILL.md`：两处编辑——confidence 只记模型自评与来源（事实状态用 factualState 及律师决定，删除 0-1 自评当证明强度表述）；九.1/九.2 删除强制中立归类与『证言只作佐证』一刀切顺位，改为两说并列呈现、律师按法域/问题评价、未知评价独立标识；Proof Map 与空白期/多流条目保留。

### 已知残项（如实，不静默）
- case-reasoning-ref 无许可文件：其 hashing/models/main 三段只作字段结构/算法语义参照做等价 JS 实现（未逐字节复制），若业主取得授权后需补逐字拷贝再依许可口径重估。
- P05-W19 引文坐标叶未就绪：来源锚定位用已登记源（材料 id+版本+页/段/偏移/quote 手工锚），workspace 受控全文读面接入留集成验收。
- recentChronologyInstructions（上游读 matter 近期对话做指令）：本包 matterContext 只取案件主档标题/委托人，不读对话转写；编年史指令面留 P05-W19/后续票。
- Electron/EXE 端到端与真实模型、LibreOffice 真链：not_run（合成 fake Pi transport 免模型）。

## P02-W08 交付签发与文档摘要（正式导出门/报告生命周期/摘要版本/证据导出族/工作报告/Word 交付版）（2026-12-16）

来源仓库与许可（业主 2026-12-08 取材方式：三家取复制原件综合优化成一套，不逐家堆砌）：

| 来源 | 许可 | 取什么 |
|---|---|---|
| law-review-local（evidence-fmt-ref，2-观察/evidence-fmt-ref/20261206_克隆） | MIT（引用语义转写，copied=false 无逐字节复制件） | report_delivery.py 冻结/preview-final 二态/最终登记复查、case_reports.py 五态状态机/_event/_payload、report_basis.py basis 快照哈希 |
| stale-rules-ref（juscite-stale-rules-ref-261205-v0.3.24，1-关注） | 无许可文件（未授予复制权；业主 2026-12-08 授权范围内投影转写，copied=false） | index.js EXPORT_EXECUTE 证据目录列/组/落款投影、CROSS_EXAM_EXPORT_DOCX 质证两段式、EXPORT_DISPUTE_FOCUS_DOCX/DOCUMENT_EXPORT 落款段、EXPORT_MERGE_PDF 缺件/跳件对账 |
| new-litigation-visualization（1-关注/诉讼可视化） | AGPL-3.0（PREP-02 已整目录搬入 packaging/assets-src/skills/viz-ref-chronicle-master） | A0413 出稿管线三脚本（to_render.py/build_docx.js/postprocess_docx.py）原样件，本包零再复制 |

### 逐文件来源与改动

**新建 `docs/deliveries.js`（本包主件；MIT 来源语义转写，copied=false）**
- A0382：report_delivery.py preview/final 二态 → `buildExportPackage(id,{mode})`（preview=集合现状即时渲染 finalized=false，草稿可下载预览不冒名正式；final=只用已批准版本冻结字节，`清单.json` 进包带 finalized/report 准备·复核·确认人/documents id@revision+字节摘要/frozen 版本链）；冻结工件目录 `.writing` 临时名最后 rename（freeze_body 原语义）；`_register_delivery` 最终复查转写为 final 路径 ZIP 组装后同事务复查状态/批准版本/来源摘要——期间 void/换版本/改动集合即具名 409 delivery_changed（登记失败无假成功）；模块无任何邮件/远端投递出口（未点发送零投递）。修原件缺口：登记 attachment_path 而文件丢失 fail-closed（attachment_missing），不静默降级文本件。
- A0392：act_on_report/_event/_payload 五态（草稿/待复核/已退回/已批准/已作废）+ 事件表转写 `actOnDelivery`；两处修正：①客户端必传 expectedRowVersion（原 ReportAction 缺失，并发 return/approve 会双双得手）——BEGIN IMMEDIATE 事务 + CAS UPDATE…WHERE row_version=?，并发同旧版本恰一个 200 一个 409 revision_conflict；②新批准只作废同一交付集合（set_id=documents.deliverable_batch）的已批准前版，不再全案清场；submit 先冻结成功才改状态（冻结失败整事务回滚停留草稿，无待复核空壳）；approve 前 verifyFrozenBody（文件在位/字节数/摘要一致）+ 来源摘要重算（文书改动旧确认不自动沿用）；退回必填理由入 return_reason+事件 note；superseded_by 标旧批准版，listDownloads 旧正式包标 superseded 仍可下载。冻结本体 freezeDeliveryBody 留为 P03-W52 接入点（主审定让路，该函数现按「原始字节+清单」落盘保状态机端到端可用）。
- 表：doc_deliveries/doc_delivery_versions/doc_delivery_events/doc_delivery_downloads（docs.db 同库，不建第二主库）。

**新建 `docs/evidence-export.js`（stale-rules-ref导出投影转写，copied=false）**
- A0244：`buildEvidenceExports` 四类闭集 catalog/cross-exam/bundle/signature；读「cases 已冻结公开导出快照」为入参纯投影（不带 Electron dialog/DB）；DOCX 出件沿现 docx_worker from-markdown（index.js 路由内 documentSkillExecute），PDF 合卷走 P01 A0252 的 pdf-bridge merge-supplement 两遍目录（bridge 由路由定位，产物经 docs.createDocument 登记 deliverable+source_of 绑定快照 revision）。修原编号 prefix 双重添加：`evidenceSerial` 已带前缀原样保留否则补一次（证据3 不再变证据证据3）；已组条目目的列不重复组行共同目的；缺件具名失败（requireComplete），跳过件进 skipped 警示。

**A0389 文档摘要版本（index.js 内小表+路由；OpenContracts models.py md_summary_file 语义引用，copied=false）**
- document_summaries(document_id,revision,content,context,author,origin(candidate|accepted|restored),source_revision,created_at)；读 latest 与插入同一 BEGIN IMMEDIATE 事务；expectedSummaryRevision CAS（不符 409 summary_stale「摘要过时」）；同内容幂等不升版（三次含无变化只两版）；恢复=按历史内容追加 restored 新版，原件 revision/字节零改动；采纳=按候选内容追加 accepted 版；摘要与原件分栏（source_revision 落账，原文换版列表标 stale），不替代原件或已核事实，工具描述强制引用页段/待核标注。
- `docs/tools.js`｜registerDocTools：加可选第三参 docSummaries 宿主面（向后兼容），注册 `document_summary` 三动作工具（draft 存 Pi 现 turn 候选/adopt 采纳/restore 恢复，CAS 同路由）。

**A0489 工作报告（index.js 挂载段；case-collab-ref build_work_report_markdown/parse_timeline 语义转写，copied=false）**
- /work-reports/generate|preview：经 businessRequest 只读 A0488 cases /workbench/logs list 公开读面（不写其文件），docs 侧时间范围过滤+按 occurred 稳定排序（occurred,id 排序键，同 label/date 两事件不打散）；人工 override（body≠raw）当前+原话双列进报告；candidate 缺失标「待整理」不自动编；确定性聚合无额外模型；MD 直出 + DOCX 走现 worker from-markdown 并登记 deliverable（source_of=work-report:from~until，deliverable_batch=work-report-<caseId>）。

**A0413 Word 交付版（index.js /chronicle-export；脚本零复制）**
- 主审改口落地：viz-ref-chronicle-master 三脚本经 PREP-02 整目录已在 packaging/assets-src/skills（P07-W03 已完成 A0795 投影薄改），本包不建 docs/upstream/viz/chronicle-docx.cjs 副本；执行走 P07-W03 在 tools.js 建的 runChronicleScript 白名单桥（A0792 执行桥，本包为首个消费方；skillRoot 显式传技能根——桥默认 documentSkillRoot() 返回 legal_document_formatting 目录与其 `join(root,'viz-ref-chronicle-master/scripts')` 拼接不合，属 P07-W03 桥默认参数缺口，本包不越权改桥，具名留主审）；链路=inputs（cases facts/export A0795 快照）→to_render→build_docx.js（CJS require('docx') 经 NODE_PATH 解析同份 docx@9.7.1）→postprocess（脚本内 verify+临时成品原子发布；后处理异常不删旧产物，路由具名 502）；产物 docxService.import 登记 deliverable（source_of=viz-ref-chronicle:casefile-r<rev>）。

**既有文件追加（共享文件表串行位=各自点名函数/段落）**
- `docs/index.js`｜apply 尾段：deliveries/摘要/work-reports/evidence-export/chronicle-export 路由与 import（含 buildEvidenceExports/planBundleExport/createDeliveriesService/runChronicleScript）；documents/summaries 四路由与 document_summaries 表；resolveDeliveryActor=单人明确自确认 local-counsel（多人模式走 workspace 稳定 principal，取不到具名 403，不用请求体任意身份补审核人）。
- `docs/tools.js`｜registerDocTools：第三参 docSummaries（可选）+ document_summary 工具。
- `docs/client/docs-client.js`｜追加 renderDeliveriesPanel/renderSummaryPanel/renderWorkReportPanel 三区块（只增不改既有面板）+DocsPage 三挂载点+导出名单；交付面板：草稿→待复核→已退回/批准/作废动作、预览（finalized=false 不冒名正式）/正式签发、包内清单/准备·复核·确认人/事件回看、下载历史标已替代；摘要面板：候选/采纳/历史恢复/CAS 过时提示；工作报告面板：选时段/统计/产物。
- `docs/package.json`：files 加 deliveries.js、evidence-export.js（upstream/viz 副本按主审改口不建）；docx@9.7.1 已在（P07-W03 先例，A0792 同一份）。

### 许可义务
- 三家来源本包均 copied=false（语义转写/投影转写），无新增 LICENSE/NOTICE 复制义务；AGPL-3.0 的 viz-ref-chronicle 件随 PREP-02 目录 LICENSE.txt/SOURCE.md 原样在档，本包未改动任何原件（零薄改实测核验：A0413「只显式尺寸」由 docx@9.7.1 默认节属性满足——实测未显式给 size 时 pgSz 即 11906×16838 A4 竖版；「异步错误上抛」由 Node 26 未处理 rejection 非零退出 + runChronicleScript exitCode 判定满足，不再另改 PREP-02 原样件）。
- stale-rules-ref无许可文件（未授予复制权）：按业主 2026-12-08 授权范围内做投影语义转写，不标 MIT 或其他宽许可；对外发布前授权由业主掌握。
- `packaging/THIRD-PARTY-NOTICES.md` 生成物不手改；assets 树零新增（无 gen-assets-manifest 义务）。

### 已知残项（如实，不静默）
- 冻结本体（build_export_package 的正式冻结正文）由 P03-W52 追加到 deliveries.js：freezeDeliveryBody 现按「原件字节+清单 CSV」落盘，状态机/签发门端到端已验，冻结正文渲染增强等 P03-W52 接入后按其口径补验（该路径本包如实标 not_run）。
- P09-W05（A0792 同导出桥/打包布局）：主审定不作为前置；build_docx.js 的 docx 解析现走 NODE_PATH（宿主进程环境继承），打包态 node-runtime 布局由打包轮接（本包 not_run）。
- runChronicleScript 默认 skillRoot 参数缺口（documentSkillRoot() 返回技能目录而非技能根，默认路径必 404）：P07-W03 桥的缺陷，本包以显式 skillRoot 绕开不越权修桥，具名留主审裁定。
- A0489 文献 INH-17 三断言（月度法务工作报告.docx/报告明细.xlsx 成品、服务日口径分组、金额未知分母）：成品级桌面交付物，本轮 not_run（阶段报告聚合已按确定性口径落地；INH-17 成品挂集成验收）。
- Electron/EXE 端到端与真实模型：not_run（合成材料+rig 隔离宿主，boot 链装载/禁用/再启用经 rig.reopen 验证）。

## P13-W182 案件看板（V8：时间线、对照矩阵、事实经过、待审清单；八案由领域包）（2026-12-16）

- new-litigation-visualization 3.1.0，viz-ref，AGPL-3.0-only。本包取复制改：`packaging/assets-src/skills/viz-ref-fact-chronology-master` 内四文件薄改（web/src/features.js 与 assets/template.html 的 saveFile 换为向宿主 postMessage（viz-fact-board-save）、scripts/make.py 算式核对 eval 改 ast+Decimal 十进制（新增 calc()，文件头注明来源与改动）、SKILL.md 运行命令改 viz_run 五处）；逐文件改动说明与原许可见该资产目录 SOURCE.md 与各文件头，原权利声明未改。viz 插件侧（client/upstream/viz-fact-board.js、viz/index.js factboard 两条路由、client-source.js 案件看板页签）为本仓独立实现，页面本体不重新打包进宿主脚本、原样装沙箱 iframe。

## P12-W05 lawd 办案技能族 + legal-research + researcher 子代理 + plugin-creator + legal 图书馆入口（2026-12-16）

### 来源与许可
- juscite-expert-catalog-ref-261206-v3.0.6（施工单来源许可表定 MIT；来源树无 LICENSE 文件）：`runtime/app/resources/product-skills/legal/lawyer-casework` 下 23 个 lawd-* 目录**整树复制**为 `skills/casework-assets/lawd-*/`（26 纠 23，plaintiff 副本不双装）。唯一改动：`lawd-regulation-retrieval/SKILL.md` 三段式探测供应商标识静态名单段尾追加一条引用注记（静态名单不全仅限正式展示，不改权威引文）。逐目录清单见该目录 `SOURCE.md`。
- research-tools-ref 20261206_克隆（plugins/legal-research 子目录自带 MIT LICENSE，QAyong）：legal-research 整目录（SKILL.md+references 11 件）复制为 `skills/legal-research/upstream/research-tools-ref/`（LICENSE/README 原样随附）；唯一改动：SKILL.md 头部插入本机移植注记（工具/资料定位以本机主 SKILL.md 映射为准），方法与模板正文零改动。
- research-tools-ref 20261206_克隆（apps/buddy 走仓库根 AGPL-3.0 LICENSE）：plugin-creator 整目录（SKILL.md+references 27 件）复制为 `skills/upstream/research-tools-ref/apps/buddy/service/resources/skills/plugin-creator/`（原件保原树路径，AGPL-3.0 全文随附为 LICENSE.txt，不改一字）；本机版 `skills/plugin-creator/`（SKILL.md 本机重写=四件套协议替换+交付流程+K0301/K0326 口径，references 原件一并复制入本目录作 Lexora 协议参照）。
- juscite-cn-legal-ref-261205-v0.3.17（无许可文件，未授予复制权）：legal-expert-prompt.md（650 行全局 system prompt）**只引用**三段有效纪律做语义摘录存 `skills/orchestration-reference.md` 与 `packaging/assets-src/skills/orchestration-reference.md`（头部注明仅作文风参照不注入运行时；其余 617 行含产品错位规则不取，不整件复制）。
- legal-work-methods-ref（Apache-2.0）：law-student `skills/session/SKILL.md` 32 行流程语义改写为本机版 `packaging/assets-src/skills/law-student-session/`（可选训练流程默认不装不启用；自动写学习计划/三方技能路由等不取），登记见该目录 SOURCE.md。

### 本包新写（非上游拷贝）
- `skills/casework-citation.mjs`：extractCaseworkCitations（lawd-legal-citation-verifier scripts/extract_citations.py 的 LAW_CITATION_RE 语义移植 JS）+ mountCaseworkCitationReview（casework_citation_review 工具：确认前零查/渠道不可用不出验真报告/单条异常不终止/同引用不同主张逐个判断/四级结果附依据原文施行日时效缺口；确认后查询走 legal 插件现镜像链 /laws/search+/laws/articles 经 127.0.0.1 回环纯运输段，形状=cases/leads.js businessRequest 同款；queryArticle/channelProbe 为探针注入缝）。MIT 提取语义移植已登记，本文件本体为本仓新写。
- `skills/index.js` apply()：caseworkRoot 注入（env 根并入防 skillRoots 替换语义回归）+ seedCaseworkDefaultDisabled（lawd 23+law-student-session 首挂写 activation disabled，已有 activation 文件不动）+ mountCaseworkCitationReview 挂载。
- `skills/legal-research/SKILL.md`（五节本机版：渠道映射表/停止条件/记录纪律/交付纪律/委派）与 `skills/legal-research/references/researcher.md`（research-tools-ref legal-research-agent extension.json subagents[0].instructions 1156 字逐字整取+本机工具映射表+三条边界）。
- `legal/client/legal-client.js` 追加 LegalLibraryEntries/LegalLibraryPage 两组件与 legal-library 挂载行接入（SourceConsolePage 等既有组件零改动）；构建走 PREP-01 build-dsh-client.mjs，产物 client/index.js 不手改。

### 许可义务落实
- 复制目录内来源 LICENSE 原样随附（research-tools-ref legal-research MIT；plugin-creator AGPL-3.0 全文为 LICENSE.txt）；expert-catalog-ref casework 来源树无 LICENSE 文件，SOURCE.md 如实登记（来源许可表定 MIT，对外发布前授权由业主掌握）。
- cn-legal-ref 无许可文件件只做引用式摘录；legal-work-methods-ref 改写件标 Apache-2.0 衍生。以上均不标 MIT 或与来源冲突的宽许可声明。

## P02-W05 诉讼文书与专用材料生成（起诉/答辩 schema、会话+证据引用、起诉状管线、专用材料包、事实边界）（2026-12-16）

- A1023/A1299（方法资产，MIT 来源 legal-rules-cn-refHybridSystem）：legal-rules-cn-ref `backend/apps/documents/services/generation/outputs.py`（ComplaintOutput/DefenseOutput/PartyInfo）+ `prompts.py`（COMPLAINT/DEFENSE PromptSpec 槽位）+ `litigation_ai/chains/litigation_draft_chain.py`（会话链步骤/输出契约/展示格式）+ `litigation_context_builder.py`（上下文选择/占位键）整理为方法资产 `packaging/assets-src/skills/litigation-drafting/references/legal-rules-cn-ref-drafting.md`（A1023 与 A1299 共用一份，不另写 skill；补来源/缺口与律师尺度：弃用原默认「请求依法判决/不同意全部诉讼请求/事实与理由待补充」编造立场，未确认字段标缺；证据引用只认选中 FID/revision、范围外拒采纳；同名不同 FID 各自定位；证明目的≠证据内容；schema 坏回复只限结构修复≤3 次；usage 一次归本回合；取消不晚写版本；模型不可用无伪草稿）。不复制 LLMService/缓存/假 embedding/未实现 refining。
- A1023/A1299 接线（docs/index.js P02-W05 块）：`litigation_drafts` 同库表 + `/litigation-drafts/{select,generate,refine,cancel,status,citations}` 挂现 apiRoute；生成经现 Pi 结构化回合（复用 ooxml-redline-ref `createPiTurnClient`，responseSchema strict），证据正文经 businessRequest 读现 workspace 材料索引 `/materials/blocks`（A0968：按选中 fid/revision 精确范围 + FTS 能力面如实透传，embedding 未就绪只显示 FTS 不伪称语义）；引用回读走块上下文（revision 变更 409 具名，旧索引不继续用）；跨案材料由 workspace 块索引 case_id 具名拒绝；关键金额抽取只认 ￥/元 后数字（原「年份当金额」算法不用，A0940）。
- A0991（复制适配，doc-practice-ref `upstream-doc-ref`，仓库无许可文件=NONE）：`source/out-tests/main/services/complaintService.js` 复制为 ESM → `plugins/dsh-engine/docs/upstream/doc-practice-ref/main/services/complaintService.js`；仅替换三处宿主依赖：① Electron app 资源路径 → templatePath 注入；② caseService → 调用方注入（现 cases 公开取数 `/juscite-cases/workbench/case`）；③ Drizzle 每案知识库 → 注入 node:sqlite（docs 同库 `complaint_documents` 表）。complaintTypeOptions/complaintElements/formToTemplateData/导出算法保原。改点（按记录卡）：预填角色感知——委托人为被告不得预填原告、角色未知列待核不猜（A0726）；nullGetter 空串静默丢缺项改为【待核实】+missingFields 清单；原模板是 Docxtemplater `{tag}` 语法与现 docxtpl 不兼容，保 PizZip+Docxtemplater 窄导出并钉原已安装版本（vendor 3.2.0/3.69.3），不为去依赖硬改模板；reviewedAt 仅记用户点击复核。`source/resources/民间借贷起诉状模板.docx` 字节复制 → `plugins/dsh-engine/docs/templates/`（SOURCE.md 保源出处；原仓库无许可文件，按业主 2026-12-08 取材方式照搬，不标宽许可）。vendor 依赖：`upstream/doc-practice-ref/vendor/{pizzip,docxtemplater}` 从 doc-practice-ref 克隆 node_modules 原样复制（运行代码/各自 package.json/许可文件保留，仅删构建产物；docxtemplater 嵌套保留其原安装 @xmldom/xmldom@0.9.10），登记见 `upstream/doc-practice-ref/vendor/SOURCE.md`。
- A0991 接线（docs/index.js）：`/complaint-prefill`（cases 角色映射预填 + 表单要素配置；cases 取不到时具名失败不猜角色）、`/complaint-export`（用户模板 doc_templates DOCX 行与同案由内置模板同时存在必须用用户模板；渲染走 PizZip 窄导出；成稿 registerGenerated 落现 documents/doc_versions；要素快照/缺项/templateId/revision/成稿 docId 存 complaint_documents；每次导出新行，输入快照/关联模板/导出时间逐版保留）、`/complaint-documents`（履历列表）、`/complaint-documents/review`、`/complaint-html`。非借贷场景不退回单案由（表单仅借贷可选，案由独立保存）。
- A0940（复制资产+薄改，cn-legal-ref `juscite-cn-legal-ref-261205-v0.3.17`，仓库无许可文件=NONE，SKILL.md 自标 Proprietary 按 Q4 仅标义务）：`legal-doc-from-evidence` SKILL.md + 7 份 references 完整复制 → `packaging/assets-src/skills/legal-doc-from-evidence/`；SKILL.md 薄改=工具名改现 docs/事实主档（evidence-list-organizer→现材料索引与 A0795 事实锚点；docx skill unpack/pack→现 A0114 原件链+docx_worker；legalClawDocWriterMcp 工具2/3+S3→现模板库，不依赖外部对象存储；ShowCard→现交付登记；AskUserQuestion→用户输入门；trademark-legaldoc-writer 未吸收标注不适用），映射逐条登记在该目录 SOURCE.md；scripts/（extract_evidence.py、template_based_docx.py）未复制（硬编码宿主路径与 S3 依赖不适用，思路由现索引/原件链承接）。不搬硬编码借贷案例算法（年份当金额/姓李余硬编码/float 汇总）。
- A0653（复制资产+薄改，MIT 来源 legal-rules-cn-refHybridSystem）：`docx_templates` 六份真实模板（授权委托书/所函/法定代表人身份证明书/财产保全申请书/暂缓送达申请书/补充协议）字节复制 → `packaging/assets-src/skills/legal_document_formatting/templates/legal-rules-cn-ref-specialized/`，附 `field-mappings.json` 字段映射（docxtpl {{变量}} 与现 worker 同语法）+ SOURCE.md；原 authorization/preservation/supplementary 三生成服务转写为 `plugins/dsh-engine/docs/template-batches.js` 追加导出 `createSpecializedPackagesService`（buildSpecializedPackage(kind)），串行叠加在 P02-W01 批次服务上：上下文选择/缺件清单语义保原（证件缺失逐人列明按原四组证件要求、无财产线索逐被申请人列缺、缺缓送模板跳过留痕 partial），DAO 映射现 case_parties 角色（retainer 独立 party 待 P12-W08/W12 后接，当前参与方=律师确认输入）；缺项标 partial 不整套假成功；授权权限（代理事项）空白【待核实】+external_send_blocked（原 _validate_power_of_attorney_context 空校验改 required 提示）；保全不自动决定冻结额/送达；补充协议参与方可不同于主合同；一次落盘失败不返回上次路径（每次返回本次真实 documentId/revision，无 last_saved_path）；同名当事人产物文件名带（姓名）区分不覆盖；单份/联合授权按 mode 选择。路由 `/specialized-packages/{build,get,list}`。
- A0726/K0265（薄改）：`docs/tools.js` 增 `documentFactBoundary`——`request_document_preferences`/`resolve_legal_document_template` 在诉讼类文书且未给 representingParty 时输出具名事实边界 `representing_party_unknown`（「请明确我方当事人…不得从附件猜测受托方；未知我方主体标【待核实】不猜原告/被告」），既有事实/主张/待核边界文案保持不变（不改既有匹配行为，旧断言不受影响）；K0265 事实边界（材料载明/当事人陈述/裁判认定/律师判断分类、矛盾并列、来源已载不重复填表）落 legal-rules-cn-ref-drafting.md 第四节与 generate 服务（已确认主体必须保留进草稿当事人，缺主体进 missing）。
- U0030（note，跟随 A0940）：逐子差异独立验收；原 XLSX 超时或 DOCX 红字不算完整可接受修订——本包 DOCX 产物全走现 docxtpl/原件链，无红字替代路径；Electron/EXE 端到端 NOT_RUN。
- 来源许可：legal-rules-cn-refHybridSystem MIT（upstream/legal-rules-cn-ref/LICENSE.txt 同源仓库）；doc-practice-ref 与 cn-legal-ref 仓库无许可文件=NONE（未授予复制权，按业主 2026-12-08 取材方式照搬，不标 MIT/宽许可；对外发布前由业主掌握）；vendor pizzip（MIT OR GPL-3.0）与 docxtemplater/@xmldom/xmldom（MIT）随包保留各自原许可文本。改动的原文件一律不加文件头来源声明（集中令）；来源义务落各自目录 SOURCE.md。
- 资产新增后已刷 `packaging/hashes/assets.sha256` 基线（+18 文件行，本包 worktree 无 packaging/out，electron 层册未动——gen 的 electron 段按构建轮在收口树执行）。客户端 `docs/client/docs-client.js` 追加 `renderLitigationPanel`/`renderSpecializedPanel` 两导出并由构建脚本重新生成 `client/index.js`。
## P13-W45 本机技能/资产导入安装链：异步作业、装前预览、清单不变量、工作流包与共享可见性（2026-12-17）

### 来源与许可
- mike-workflows（MIT，20261206_克隆 @ 20bed204）：U0107/U0109 的 pack 语义（显式 manifest.json 为成员/版本/连接器唯一声明、装前成员预览、四类具名成员拒绝 pack_missing_member/pack_extra_member/pack_duplicate_member/pack_bad_version、失败不留半包）为语义移植；本包未复制其任何源文件（原校验器 Python 件已由 P06-W56 以正本入册 `packaging/scripts/workflow-sources/`，本包零改动，7 测试基线沿用其登记）。
- legal-work-methods-ref（Apache-2.0）：A0700 清单三不变量（隐藏 Unicode/重复显示名/lowercase-hyphen slug 具名拒绝、合法项不因排序偏好重排）语义参照其 marketplace 校验约定；实现为本仓新写（catalog.js `INVISIBLE_UNICODE_RE`/`SKILL_SLUG_RE`/`assertNoDuplicateDisplayName`/`previewSkillManifest`）。cfl 参照资产（legal-work-methods-refwork-methods、marketplace.json/root-CLAUDE.md references）维持 P12-W04 原状，本包零改动。
- research-tools-ref（AGPL-3.0）：plugin-creator SKILL.md 维持 P12-W05 本机版原状，本包零改动。
- upstream-doc-tools（PolyForm-Noncommercial-1.0.0）：A1093 学习迭代按业主裁定不做——本包未建 learning-iteration/memory-policy/atomic-write 移植件、未挂 /learning/* 路由与工具（负向验收在 probes P13-W45 段）。

### 本包新写（非上游拷贝）
- `skills/catalog.js`｜installFromPath 拆为阶段回调包装器 + #installFromPath（五节点 onStage：staging/validating/replacing/refreshing/completed，异常 onStage('failed',error) 后原样重抛，签名向后兼容）；readSkillManifest 追加不可见 Unicode/slug 两条具名不变量；installFromPath 追加重复显示名检查（排除同号替换）。
- `skills/index.js`｜createInstallJobService（.install-jobs 任务簿：start 立即回 jobId、25ms 启动延迟保证 queued 可观察与同路径去重窗口、重启非终态改标 interrupted 保已装目录原样、tmp+rename 原子写）+ 七条路由（/install-jobs/start|status、/preview、/assets/import|list|copy）。
- `skills/assets.js`｜importAsset（zip/目录工作流包：条目消毒、成员四拒、装前 {members,versions,connectorRequirements} 预览、confirm 才整树落位、失败回滚、availability 沿源声明不硬编码覆盖）+ copyAsset（只读共享另存 <id>-copy，原资产零改动）+ listImported（owner/read/edit/jurisdictions 徽标数据面）+ 行只读守卫扩展（meta.read===true→readOnly）。
- `skills/client-source.js`｜LocalInstallPanel（壳选件→预览→jobId→2 秒轮询至终态）与 ImportedAssetsPanel（徽标+只读项仅执行/另存副本）两新组件与 SkillsPanel 两个挂载行，既有面板零改动。
- 壳三件套：channels.ts/ipc.ts/preload 各 +1 行透传 `skills:pick-install-source`（U0026 原生选件只回路径）；tsc -p tsconfig.node.json --noEmit 通过。
- 资产：`packaging/assets-src/skills/jurisdiction-packs/README.md` 新建（六包索引与涉外边界）；六管辖区包 115 个成员 SKILL.md 字节级插入 jurisdiction frontmatter 一行（fi/de/eu/eu/cn/intl；正本自 absorb 复原后按原 CRLF 风格插入，逐包 SOURCE.md 登记改动）；assets.sha256 基线已 gen 重出（electron-layer 基线零漂移）。

### 许可义务落实
- 本包 copied=false（mike 语义移植、cfl 约定参照，均不复制原件）；六管辖区包为既有 MIT 正本（P06-W56 入册），本包仅在成员 frontmatter 追加一行 jurisdiction 与各包 SOURCE.md 登记，原 LICENSE.txt/SOURCE.md 保留。
- `packaging/THIRD-PARTY-NOTICES.md` 生成物不手改；新增资产文件 1 个已 gen 刷基线。

### P07-W51 技能导入和中文法研究

legal-sidecar-ref 5990687 的 plugins/legal-sidecar-ref/skills/research-chinese-law 依 Apache-2.0 适配，见 packaging/assets-src/skills/research-chinese-law/SOURCE.md、LICENSE.txt 与 THIRD_PARTY_NOTICES.md。技能编辑说明沿已有 skill-creator，导入修复沿 P12-W01 的原生 IPC、目录和 ZIP 安装器及技能页契约，保留脚本授权、确认覆盖和风险提示。K0106 复验 P05-W15 现有实现，不复制 doc-practice-ref。A1191 仅声明检索边界，不新增关系审核。

## P13-W150 协议起草持久队列与文档 AI 断点恢复（drafting-jobs＋doc_ai_sessions＋applyAiTurn 防重复）（2026-12-17）

### 来源登记（主审集中令：登记集中本档；改过的原文件一律不加文件头来源声明）
- ms-word-addin（Apache-2.0；20261206_克隆在档 `产品\juscite线\2-观察\ms-word-addin\20261206_克隆\ms-word-addin\`；Apache-2.0 许可文本与 NOTICE 已随 `plugins/dsh-engine/docs/upstream/ms-word-addin/`（P03-W06 建档）保留在档，本包零新增 vendored 文件）：
  - `src/api/drafting.ts:281-321` `GenerationProgress`（stepIndex/label/status/totalSteps/sections/errorCode）与 `:436-452` `generateDraftQueued` 轮询/取消协议形状：取其协议形状适配为 `docs/drafting-jobs.js` 的 `progressOf` 投影与 `cancelJob`（errorCode=CANCELLED、取消失败显式 cancel_unconfirmed）——运行核不用其 Word addin 通道/Celery，按施工单改挂现 Pi 线程回合（ensureThread/startTurn/readTurns/interruptTurn 注入，index.js apply() 接线）与 docs 同库 `doc_draft_jobs` 任务行；非逐字复制，无整文件照搬。
- upstream-legal-ref（无许可文件/NONE，未授予复制权）：K0053（同 turn 双投 applyAiTurn 双写）与 K0052/M015（文档→thread 断点链接缺失）为成员观察差异来源；本包只取行为差异在既有本仓文件上修（shelf.js applyAiTurn、index.js doc_ai_sessions bind/get），不复制其任何源文件、不设 LICENSE.txt、不标任何宽许可。
- K0064（并发保存/版本写面）由 P03-W04 已落（docs/index.js updateDocument SAVEPOINT+expectedRevision）；本包按施工单只随验收核对，不重复实现。

### 本包新写/修改
- `docs/drafting-jobs.js`（new）：createDraftingJobsService（startJob 同库任务行+ensureThread+逐节 startTurn 推进、pollJob 逐节状态+GenerationProgress 同形投影、cancelJob 真实 interruptTurn+等真实终态+cancel_unconfirmed、retrySection 只重跑该节及后续、resumeInterrupted 启动标 interrupted 不自动重跑、dispose 供插件卸载）；逐节成品经 docs.updateDocument（CAS）落 docs 同库并记 authorities/issues/quality（节输出尾部 ```juscite-meta JSON 协议），绝不从纯文本重建 DOCX。
- `docs/index.js`：openDocsDatabase DDL 区加 `doc_draft_jobs` 表与 `doc_ai_sessions` 链接表（后者与 P02-W04 createDocumentAiSessionsService 同表同列，提挂到 DDL 使挂载早期即存在）；createDocsService 返回对象加 bindDocAiSession/getDocAiSession（bind 前核归属 case 且未删除、base_revision 取当前 revision）；apply() 挂 createDraftingJobsService（现 Pi 回合入口 docHostDocument().turn/read/interrupt + ensureDocumentThread）并注册 /draft-jobs/start|get|cancel|retry 与 /doc-ai-session/bind|get 六条 apiRoute。
- `docs/shelf.js`：applyAiTurn 加 applied_at 前置幂等返回（applied:'already'）、读轮次/正文/核对期望版本（可选 expected.updatedAt→409 ai_turn_conflict）/写正文与 applied_at 包进 SAVEPOINT apply_ai_turn、镜像写失败返回 {ok,mirrored:false,message:'库已存、镜像待重建'}；/documents/ai-turns/apply 路由透传 expected。
- `docs/client/docs-client.js`：DocsPage 追加 DraftJobsPanel（起草任务区：任务列表/真实阶段/逐节状态/成品落库 revision、启动/取消/逐节重试/显式续作；轮询只在页面开着时进行，关页不停后台）与 AiSessionResumePanel（AI 恢复区：打开文档查 doc-ai-session 链接→「回到上次会话」→走现 GET /v1/threads/:id 读同 thread 显示 aborted turn 与 revision 基准；基准变更先 CAS 提示不自动重跑）两组件并挂载，既有组件零改动。
- `docs/package.json`：files 数组加入 drafting-jobs.js（不新增依赖）。
- 探针：`probes/absorb-P13.suite.mjs` 末尾追加 P13-W150 段（主 rig 八节任务关页重开/第五节失败重试/取消确认/双投幂等/镜像失败/并发保存/删除与串案 bind + 重启 rig 预种 running/queued 遗留行→interrupted/显式续作）；`probes/fixtures/doc-ai-turn-apply/probe.json`（K0053 合成反例，复跑入口）。

## P13-W175（2026-12-17）期限日程补强：派生庭期人工覆盖、案件办案日程入口与托盘常驻（K0043 主项＋K0377/K0465 并入；K0377/K0465=modify_existing 本仓现件零外部原件复制，K0043=在 P04-W51 已登记原件上追加接线面，本包未新增复制任何外部原件文件）
- 来源与许可（K0043 链路，P04-W51 已完成复制与登记，本包零新增复制）：doc-practice-ref trayService.js/trayService.shared.js → `shell-source/src/main/tray-status.ts`（P04-W51 节已登记）；upstream-legal-ref main.js 的 showMainWindow 恢复语义 → `shell-source/src/main/index.ts` ensureTray/quitApplication（P04-W51 节已登记）。本包只在 tray-status.ts 追加施工单点名的 `setTrayStatus`／`clearTrayStatus` 薄委托导出（复用既有 syncTrayState/disposeTrayStatus 状态机，未新增第二套实现）、index.ts will-quit 钩子改调 clearTrayStatus（tray.destroy 保留），并在本节补记改动说明（文件头同步注记）。ipc.ts 窄通道与 preload 透传按施工单「功能相同不重复写」复用 P04-W51/P08-W02 已落地的 `schedule:tray-status` 通道与 `dsGui.setReminderTrayStatus`，未新增 `tray:set-status` 重复通道。
- `plugins/dsh-engine/schedule-links/calendar.js`（modify，共享 serial P01-W05→P13-W175→P08-W03）：新增导出 `ensureHearingOverrideColumns`（schedule_event 逐列 ALTER 迁移 source_key/manual_date/manual_deleted，存量回 NULL/0，mountCalendarFace 挂载期幂等调用）、`hearingRowSourceKey`（来源键现算：external:<registeredFromExternalId>:<sourceReview.externalRevision>，无外部来源退 hearing:<id>:<revision>，命名对齐 P07-W02/A1169 稳定键口径）、`setHearingOverride`（CAS：expectedSourceKey 与当前键不符抛 hearing_override_conflict 409 零写入；manual_date/manual_deleted 至少其一；revision+1 使 ICS SEQUENCE 前进）、`clearHearingOverride`（清三列回源值，幂等）；exportIcs 导出映射插判断（manual_deleted=1 跳过该条、manual_date 非空按日期/时刻替换抽取日期，uid/其余属性不变）。抽取刷新（原同步链 hearings.save/importIcs 的 UPDATE 列集）不列这三列=人工值不被重抽覆盖。
- `plugins/dsh-engine/schedule-links/index.js`（modify，共享 serial P08-W02→P13-W175→P14-W64）：openScheduleLinksDatabase 追加 `case_schedule_meta` 表（case_id PRIMARY KEY＋meta_json/revision/origin，UNIQUE(case_id,origin) 随施工单字面并存）；apply 接住 mountBoardFace 返回值拿 board db（不另开数据面）；新增导出 `createCaseScheduleMetaService`（meta 读/SAVEPOINT 短事务写、expectedRevision CAS 409、meta_json 透传〔联系人/承办/自定义日期/规则版本〕、dates 项 round-trip 校验、日期变更检测回调 expireDateReminders）；失效实现=同案 schedule_event 中 start 日期部分或 due_date 等于被移除旧日期的事件，删其 reminder_delivery status='queued' 未送投递行（sent/viewed 历史已送达不动）；apiRoute 错误状态取 `scheduleLinksStatus ?? status`（override 面复用 BoardApiError 的语义不变）；挂 GET/POST /case-schedule/meta、POST /case-schedule/propose（state=proposed 透传现有 createReminder）、POST /case-schedule/confirm（SAVEPOINT 包现有 confirmReminder）、POST /hearings/override、POST /hearings/clear-override、GET /hearings/overrides（全量庭期当前来源键+覆盖状态映射，上限 2000）六条路由。
- `plugins/dsh-engine/schedule-links/client/schedule-client-source.js`（modify，共享 serial P08-W02→P13-W175→P14-W64）：HearingCalendarPage 追加覆盖状态加载（GET /hearings/overrides→id 映射）、行操作『改期…』（RescheduleModal 小表单，弹人工日期/时刻提交 CAS 覆盖）/『标记删除』/『恢复源值』三动作与列表行『人工/人工删除』徽标（expectedSourceKey 缺失时具名禁用；409 冲突展示服务端原文）；CaseScheduleTab 候选行追加『驳回』按钮（走现有 /reminders/delete，候选不进正式列表、来源材料保留）；办案日程 tab/三列表/confirm 与托盘计数推送（reportReminderTrayStatus）为 P07-W52/P08-W02 已落地件，本包零触碰。
- `plugins/dsh-engine/cases/client/cases-client-source.js`（modify，共享 serial P13-W22→P13-W175→P14-W57）：同案动作区追加『办案日程』直达入口（navigateCaseLink('butler-deadlines',{caseId,view:'case-schedule'})，现跨页导航通道；P08-W02『本案日程』日历优先入口保留不动，不注册新 sidebar key）。
- `shell-source/src/main/tray-status.ts`、`shell-source/src/main/index.ts`：见上（K0043 追加面）。
- 构建与探针：cases/schedule-links 两客户端源经 `node packaging/scripts/build-dsh-client.mjs` 各重建一次（产物含 /hearings/override、case-schedule-deadlines-entry 等新面，React/宿主 external 清单不变）；探针 `probes/absorb-P13.suite.mjs` 末尾追加 P13-W175 段（absorbRig({plugins:['cases','schedule-links']})：同日两庭期独立、override 写入/CAS 具名零写入/抽取刷新保留、ICS 导出替换与跳过、恢复源值回当前抽取日期、meta CAS/ruleVersion 回查、日期改动失效 queued 保留 sent、propose→confirm 才入正式列表、驳回不剩候选、rig.reopen 卸载再启用后覆盖保留、假 Tray 桩断言 setTrayStatus/clearTrayStatus 生命周期与计数 3/0 tooltip、壳与入口源码面断言）；跑法 `node probes/absorb-run.mjs P13 P13-W175`。

## P12-W23（2026-12-17）桌面输入富文本与实体提及＋插件/MCP 目录补卡（A0511 主项＋A1047 并入差异＋A0722/K0290 现有实现随包验收）

### 来源登记（主审集中令：登记集中本档；改过的原文件一律不加文件头来源声明）
- OpenContracts（MIT；20261206_克隆在档 `产品\juscite线\2-观察\OpenContracts\20261206_克隆\OpenContracts\frontend\`）：A0511 主项复制件来源为 `frontend/src/components/threads/MessageComposer.tsx`（1–831，:332 export function MessageComposer）与 `frontend/hooks/useChatMentionPicker.tsx`（1–197，键盘/高亮语义）；Tiptap 依赖线取自其 `frontend/package.json`:27（@tiptap/core ^3.35.0 + extension-link/mention/placeholder/pm + starter-kit 同线，tiptap-markdown ^0.9.0 为原 serializer/deserializer 载体）。适配四处（施工单三节）：(1) 删 Apollo 数据查询耦合（gql/useQuery/useMutation/useMe），数据改 props 受控（value/onChange/onSubmit/disabled/files/entities）；(2) @tiptap/react useEditor + StarterKit/Link/Placeholder/Mention 四扩展；(3) 对外 value 始终 Markdown（tiptap-markdown 序列化），只在内容差异时 setContent（保光标/IME）；(4) 文件/实体提及 chip 用 extension-mention 渲染，chip 数据属性保 {type, id, revision}。原件 styled-components/@floating-ui 样式与弹层定位按现壳 tailwind/fixed 定位改写（现壳无这两个依赖，避免新增）；MIT 许可文本已在 OpenContracts 仓根，本包未新增 vendored 文件、复制件落 `shell-source/src/renderer/src/components/chat/RichMessageComposer.tsx`（文件头注记来源与适配点）。
- juscite-expert-catalog-ref-261206-v3.0.6（无许可文件/NONE，未授予复制权）：A1047 只取 `source/assets/product-mcps/{yuandian,aixllaw,open-agreements,qcc-company,qcc-risk}/manifest.yaml` 的 transport/auth 提示/suggest 元数据与官方链接（字段值照抄入 `shell-source/src/renderer/src/lib/product-mcp-catalog.ts`），不复制其任何源码文件、不设 LICENSE.txt、不标任何宽许可；免费额度/价格为 2026 原快照，UI 标注「额度/价格为 2026 快照，非实时承诺」；Hermes desktop plugin.js（hermes-agent 技能模板，依赖 @hermes/plugin-sdk）非 Cordis/DSH 包，只读展示不兼容、不提供一键安装。

### 本包新写/修改
- `shell-source/src/renderer/src/components/chat/RichMessageComposer.tsx`（new，复制+适配）：受控 Markdown 富文本编辑器；mention chip attrs {id,label,kind,revision}，Markdown 统一序列化 [label](entity://kind/id)（revision 走 ?rev=）；@ suggestion 候选=文件索引+六类实体（resolveRichMentionItems，'#类目' 限定）；keyGuard（priority 150 + 注入 pluginKey 探测 suggestion active——StarterKit keymap 先吃 Enter 的真机缺陷经此修复）；实体链接不落 link mark、`a[href^="entity://"]` 由 mention parseHTML 消费。
- `shell-source/src/renderer/src/lib/composer-file-references.ts`（modify）：新增 ComposerMentionSource 六类实体类型、composerMentionSourceKey/mergeComposerReferences（混合数组 kind+id 去重）、filterComposerMentionSources（'#类目'+近名打分）、formatComposerEntityHref/formatComposerEntityMentionMarkdown/parseComposerEntityHref（entity:// 展示链接编解码，括号转义防 Markdown 截断）、splitComposerMentionQuery；getFileMentionAtCursor 增 entityCategory 可选返回（原文件算法/既有测试不变）。
- `shell-source/src/renderer/src/components/chat/FloatingComposer.tsx`（modify，共享 serial P12-W17→P12-W23→P11-W51）：props 增 rich（默认 false 保持现行为）与 suggestEntities（六类实体候选注入，未注入纯文件行为）；rich=true 时输入区渲染 RichMessageComposer 替换 textarea，提交走同一 handlePrimaryAction→onSend 契约（失败宿主不清 input、受控 value 驱动，草稿/引用保留，成功才清空）；handleRichComposerKeyDown 接回 Escape/slash 菜单/Enter/IME 守卫；rich 下 textarea 光标文件提及菜单让位 mention suggestion。
- `shell-source/src/renderer/src/lib/product-mcp-catalog.ts`（new）：三卡常量（元典 yuandian-open-platform / 爱小律 aixllaw / OpenAgreements open-agreements）+ buildProductMcpServerConfig（enabled:false 默认停用，Bearer 归一）+ PRODUCT_MCP_QCC_DEDUPE（qcc-company/qcc-risk 与现 QCC 组同 id 去重依据）+ HERMES_PLUGIN_INCOMPATIBLE_NOTICE；PluginMarketplaceView 与 settings-section-mcp 共享本模块（施工单 notes：勿两处各写）。
- `shell-source/src/renderer/src/components/PluginMarketplaceView.tsx`（modify，共享 serial P12-W23→P11-W52）：RECOMMENDED_ITEMS 增三卡（default disabled、needsToken、mcpConfig=同一 builder）与 Hermes 不兼容只读条目（incompatibleNotice→不渲染安装按钮、addItem 具名拒装）；addItem 三卡 token 预读、addProductMcpCard 保存、ProductMcpConfigPanel（导出供测试）。
- `shell-source/src/renderer/src/components/settings-section-mcp.tsx`（modify，共享 serial P12-W23→P11-W52）：presets 并入同一常量模块三卡；needsTokenIds→未配 Key 显示「未配置凭据——启用后才会连接」（元典假 Key/坏网关走现保存/测试链真实报错）。
- `shell-source/package.json`（modify，共享 serial P07-W10→P12-W23→P11-W52）：dependencies 追加 @tiptap/core|react|starter-kit|extension-link|extension-mention|extension-placeholder|pm（同 ^3.35.0 线）+ tiptap-markdown ^0.9.0（原 serializer 载体）；devDependencies 追加 jsdom ^31.1.0（组件测试环境，仓库既有口径节点环境之上按文件级 `@vitest-environment jsdom` 启用）。
- 测试：`RichMessageComposer.test.ts`（new，jsdom 真 Editor：Markdown 往返+stable ids、entity:// 编解码、IME 组合期不误提交+失败草稿保留+受控清空、候选两态与类目限定、FloatingComposer rich 面）、`product-mcp-catalog.test.ts`（new：三卡默认停用零网络/manifest 元数据照抄/Bearer 归一/QCC 去重/Hermes/2026 快照/面板静态渲染）；探针 `probes/absorb-P12.suite.mjs` 末尾追加 P12-W23 段（真跑 shell vitest 五文件 61 用例 + 真跑 electron-vite build 断言产物 React 单副本 + 源面断言）。

## P03-W52 成套审查导出与交付冻结（corrected docx 服务端导出、redline 批注版、冻结批准字节校验）（A0067 主项＋A0116/A0381/C028 并入差异；2026-12-17；来源=case-collab-ref case-board（PolyForm-Noncommercial-1.0.0）+ evidence-fmt-ref law-review-local（MIT）+ ms-word-addin（Apache-2.0）三家综合优化成一套，copied=false 零逐字节复制）

来源仓库与许可（业主 2026-12-08 取材方式：三家综合优化成一套，不逐家堆砌）：

| 来源 | 许可 | 取什么 |
|---|---|---|
| case-board（2-观察/case-collab-ref/20261206_克隆） | PolyForm-Noncommercial-1.0.0（字段/顺序边界对拍，copied=false） | redline.rs comment_text/build_comments_xml、report.rs build_opinion_md、analyze.rs ReviewRisk 字段清单 |
| law-review-local（evidence-fmt-ref，2-观察/evidence-fmt-ref/20261206_克隆） | MIT（顺序语义转写，copied=false） | report_delivery.py collect_source/freeze_body/verify_body/_register_delivery 原顺序 |
| ms-word-addin（docs/upstream/ms-word-addin 已在档） | Apache-2.0（导出/作者 stamp 语义参照，copied=false） | contract-review.ts/export.ts 选中项导出与归因如实语义（写痕走现 mike 引擎，不接远端重建） |

### 逐文件改动（共享文件表串行位次；只动点名函数/段落）

**`docs/deliveries.js`（追加 P03-W52 服务面；P02-W08 既有状态机零改动）**
- 表 docx_deliveries（施工单固定 9 列 schema；扩展状态全在 items_json，不扩列）。
- collectSource：collectReviewSource 从现 docs 读所选材料固定 revision（docx.open 引用不复制正文，不在正文旁建报告正文库）；CAS：请求 revision≠当前 revision 具名 409 revision_conflict（保存 CAS 冲突不覆新稿）；locateReviewTargets 逐项重对原文段落（引擎同款 accepted view readDocxParagraphTexts）：0 处命中→not-found（缺条款无锚）、多处命中未指明 occurrence→具名拒绝（中文重复不取第一处）、occurrence 越界→具名拒绝、两所选同段交叠→整体拒绝 409 review_items_overlap。
- exportReviewSet（冻结与直连共用管线）：①红线=现 docx_edit 引擎链 applyDocxEdits（author 固定 juscite；errors 逐项具名不吞；未落稿项绝不写已改）；②仅批注=既有 review-worker write_comments（保留既有批注/署名，重复 already_applied 不重写）；③清洁=resolveTrackedChange 只接受本次 w:id（不吞他人未决修订）；④内部部件剥离（P03-W09 剥离规则的交付侧执行）：审查快照/谈判底线/治理台账 customXml（juscite+Vaquill 双族）payload 置空桩——part 与关系保留不产生悬空引用，剥离清单进 manifest；⑤回读修订与原包部件后方发布（assertPartsCarried 部件名集校验 + 本次 w:id 在红线/不在清洁 + 他人未决修订在两份产物都在）；⑥意见书=review-worker 'opinion' 命令（build_opinion_md 字段：抬头元信息→综合意见→风险概览→逐项详见（原条款/建议措辞/风险后果与依据/处理方式）→未落痕事项→声明；全部 skipped 仍入意见书；署名 juscite 与批注一致；Python 按 code point 处理中文，JS 侧只在 UTF-16 域内切文本不劈代理对、非 BMP 全程断言）；意见书 .docx 由本文件最小原生 OOXML 三部件写出。三份产物同 sourceRevision。
- freezeForSubmission（A0381 freeze_body 原顺序）：登记 draft 行→临时目录写全部产物→rename 完成→登记 frozen；任一步失败/取消：行留 draft（写盘中断仍草稿无可批准正文）、.writing 清理、无半件。
- verifyBody：逐文件字节校验（size+sha256——原字节被换且长度相同也不通过 byte_verify_failed）；action='approve' 时 stale 具名拒绝（reviewStaleReason：材料=live 原件字节哈希（同长换字也变 stale_material）、所选条目/成套集合/抬头模板=与冻结基比对具名 stale_items/stale_sets/stale_template；无关未选文书/chat 不进哈希域不失效）；批准绑定 approvedHashes 落 items_json。
- buildFrozenPackage：先逐文件字节校验，再只从冻结目录组包（verify→zip 之间替换 live 原件不污染已冻结包——本函数从不读 live 路径）；包内逐文件 bytes 复核失败删半件；mode='preview'=复核预览（frozen 即可、finalized=false）；mode='final' 需 approved（正式导出只拷冻结字节不重渲染；批准后材料变化如实标注 live_stale 不阻断）；同名 'wx' EEXIST 具名 409 same_name_conflict。
- listReviewDeliveries：清单+材料字节级 stale 如实标注（读取失败标 stale+sourceError 不炸列表）。
- actOnReport 语义由既有 actOnDelivery 五态机承担（功能相同直接复用，不重复实现）。

**`docs/review-worker.py`（main 追加 'opinion' 命令 + write_comments 逐项字段增补）**
- 'opinion'：输入 {items:[{clause,before,after,status,reason,risk}]}（status∈applied/comment-only/not-found/skipped 闭集），按 build_opinion_md 字段顺序组装 Markdown 意见书；全部 skipped 仍入意见书；署名 author（默认 juscite）与批注一致；Python 字符串按 code point 处理中文（JS 端 UTF-16 域内切片，映射处只传整段文本不传 offset，代理对不劈）；--selfcheck commands 增列 opinion（P03-W09 段断言为子串匹配不受影响）。
- write_comments 的 applied/skipped 行增补 segment/range/before 字段（additive，既有 index/id/anchor 字段不动）——tools.js items 逐项清单的数据源。

**`docs/index.js`（/review/revisions 路由体逐项核对 + deliveries 注入 docx + 5 条新路由）**
- createDeliveriesService 注入 docx: docxService（读取固定 revision 原件与 docx_edit 引擎链同一坐标空间）。
- /review/revisions：调用前逐行重对原段（\n 边界计算段落归属）：跨段/含换行修订逐项具名拒绝不吞（排除后不进 buildTrackedDocx）；重叠/旧定位仍由 buildTrackedDocx 整体拒绝（400 具名，无文件产出）；全被拒→400 review_export_empty（首版不导出且明示）；applied_ids 只含实际落痕行（未落稿项绝不写已改）；同名重复导出 'wx' 具名 409 same_name_conflict（不覆已出副本）。
- 新 5 条路由 /deliveries/review/collect|freeze|verify|package|list（A0381 冻结交付与 A0067/A0116 成套导出；actOnReport 语义由 /deliveries/act 五态机承担）。

**`docs/tools.js`（executeDocsReview 结果 JSON 增 items）**
- operation=write 的 payload 增 items 数组（每行 {id,segment,range,before,after,status:'applied'|'skipped',reason}）——照现工具返回 JSON 形状追加字段不改协议；整批失败仍走既有具名抛错（unsupported/无输出不当成功照现 fail 样板）。既有 /review/comments、/review/compare 两处 request.signal 透传保留不动。

**`docs/client/docs-client.js`（追加 deliveryPane + DocsPage 挂载 + 导出名；既有面板零改动）**
- deliveryPane：选 revision 与成套集合（红线/清洁/意见书）→逐项 applied/comment-only/not-found/skipped 侧卡→「冻结并校验」→冻结后显示 stale/可批准状态→「打包下载」（复核预览/正式二态）；冻结前改任一输入即时显示 stale 徽标（collect 的 sourceHash 与冻结行不一致即标）。

**`docs/package.json`**：files 已含 deliveries.js（P02-W08 在册；本包核对零改动）。

**`probes/absorb-P03.suite.mjs`**：末尾追加 P03-W52 段（只追加不改他段）：四处候选三态预检（would-apply/would-comment/not-found + occurrence=2 定位第二处）/CAS 409/同段交叠整体拒绝+失败冻结无半件/冻结四件产物同 sourceRevision+剥离记名/红线回读（juscite 署名、既有作者修订批注保留、𝕏 非 BMP 完整、表格样式保留、内部底线剥离空桩、尾款不写成 24 个月质保金）/清洁版不吞他人未决修订/意见书（skipped 全入、署名一致、不标完全缺失、docx 可解析）/冻结文件同长换字 byte_verify_failed/改条目与改模板具名 stale/改材料 stale_material 具名拒绝→改回批准/无关文书不失效/verify→zip 之间替换 live 不污染+复核预览与正式包逐文件 bytes 相同//review/revisions 跨段逐项拒绝+全拒 400+同名 409 不改原件/批注 items 逐项（applied+already_applied）/signal 取消具名。

### 许可义务
- 三家来源本包均 copied=false（字段/顺序/语义对拍与转写，无逐字节复制件），无新增 LICENSE/NOTICE 复制义务；case-board PolyForm-Noncommercial-1.0.0 仅限非商业使用（用于经营性产品须另获授权），实现未逐字节复制其 Rust writer（其 comment_id0/rev1000 起点与全文 find 首处缺陷不照搬：批注 id 沿 review-worker 既有链，中文重复由 occurrence 明确定位不取第一处）。
- `packaging/THIRD-PARTY-NOTICES.md` 生成物不手改；assets 树零新增（无 gen-assets-manifest 义务）。

### 已知残项（如实，不静默）
- Word 真机打开/修复检查：NOT_RUN（合成探针到 OOXML 结构级回读；真实 Word 打开逐条接受/拒绝由成品验证环节执行）。
- 法律正确性：UNKNOWN（尾款「验收+发票后 10 个工作日」、不写 24 个月质保金、不标完全缺失等文字路由已按文献断言验证；不构成法律效果判定）。
- 接受建议与 Word 接受修订分别记录：红线版写入原生 tracked 修订（docx_changes 留痕）；「律师在 Word 内接受」发生在交付副本打开后，不在本包越权绑定。
- P02-W08 freezeDeliveryBody（集合交付签发流的冻结落盘）保持其「原始字节+清单」实现不动（共享文件不覆盖他包函数）；本包冻结本体=同文件内新增的 freezeForSubmission（成套审查导出流），两流并存不混用。

## docs 包 P04-W10 合同智审立场确认与审查结果交付：红线归约/memo/verify 六闸/注意项（A0073 主项 + A0083/A0089/A0105/A0146 并入、K0404 现有实现随包验收；2026-12-17；来源=cn-legal-ref contract-review SKILL.md（无许可文件，NONE）+ mike-workflows deal-redux SKILL.md（MIT）+ ms-word-addin ReviewMemo.tsx（Apache-2.0）+ ooxml-redline-ref verification-loop.ts（GPL-3.0）四家按施工单第二节综合优化成一套；主审集中令：登记集中本档，改过的原文件一律不加文件头来源声明，成品代码零污染）

- **来源登记（来源仓库、版本、原路径、目标路径、改了什么）**：
  - juscite-cn-legal-ref-261205-v0.3.17（本地取证副本 `<local-workspace-archive>`，只读；仓库根与被复制目录均无 LICENSE/NOTICE/AUTHOR，2026-12-17 实查）`source/{%USERPROFILE}/.legalclaw/skills/contract-review/SKILL.md`（195 行整文件）→ `packaging/assets-src/skills/cn-legal-ref-contract-review/SKILL.md`（new，开工时逐字节复制后按施工单三类修改：①私有 MCP 工具（uploadFile/contractInfoExtract/contractReview/AskUserQuestion/ShowCard/本地 Python 脚本链）替换为现真实工具 docx_read/docx_edit/docx_comments/contract_compare 与 cases 合同智审流水线+P03 交付族；②新增「首轮立场确认」节（partyId/role/purpose/type/风险尺度五项+revision 一次问全、已有立场不重复问、角色与实际当事人分开、空/多候选待确认，字段映射照原 scripts/format_contract.py format_question/_extract_meta，其 XML writer 不取）；③写明结果先保存同作业真实意见 JSON（按 docID/revision/jobID 存不用 basename）并在 docs 侧栏展示再按律师选项导出）。同目录 SOURCE.md 登记；无许可文本可复制故不设 LICENSE.txt、不标任何宽许可（NONE＝照搬须自有授权或另获授权，业主 2026-12-08 已定本包照搬）。同目录 scripts/ 整体不搬。
  - mike-workflows（MIT，HEAD `20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1`，P06-W56 已整目录逐字节复制在册）`assistant-workflows/deal-redux/SKILL.md` → `packaging/assets-src/skills/deal-redux/SKILL.md`（modify，原 95 行方法正文未改动，文件尾追加三节：现仓工具接线（docx_read/docx_comments/contract_compare 与 /docx/changes+/docx/tracked-changes 库存读面）、库存来源与 response 列恒空第二轮才对位置重复/让步/新增、inventory 覆盖不了的逐项列未检不凑 0）。SOURCE.md 追加 P04-W10 适配节（P06-W56 原登记保留）。
  - ms-word-addin（Apache-2.0，本地克隆 `<local-workspace-archive>`）`src/features/review/ReviewMemo.tsx` 的 natureOf/buildGroups/flagItem/toMarkdown 分组语义（Substantive/Housekeeping/Flag、nature 优先、severity 只作 heuristic 不把低 severity 必判形式事项、footnote 全 memo 唯一、无锚 flag 不可点）→ `plugins/dsh-engine/docs/review-delivery.js` 尾部 memoToMarkdown/buildGroups/natureOf（函数级语义转写非逐字节复制；不复制 React UI/onDownload 导出红线合同面——memo DOCX 改走现 documentSkillExecute docx from-markdown）。许可义务：仓库根 LICENSE 已在 `plugins/dsh-engine/docs/upstream/ms-word-addin/LICENSE.txt`（P03-W50 在册，本包零新增复制件）。
  - ooxml-redline-ref（GPL-3.0，本地克隆 `<local-workspace-archive>`）`ooxml-redline-ref/lib/verification-loop.ts` 的 runVerificationGates/computeOverall/formatReport/Gate DTO 编排骨架（原顺序与文件组织：GateResult {id,status,findings,summary}、逐闸 try/catch 抛错→BLOCKED、报告逐闸列明）→ `plugins/dsh-engine/docs/verify.js`（new，编排骨架转写非逐字节复制；六闸输入全部改接现仓真实产物——引用按 documentId/revision/page/quote 绑定核（deps.textOf 真实读）、数字按条款/主体/币种/单位绑定来源 quote（同 doc/同 revision 才算背书）、渲染就绪 deps.renderCheck 注入真实 DOCX/PDF 可读+页数+缺项（未接线=blocked 不用无空括号冒充）、红线按原件 revision+native change 定位（deps.nativeChanges）、保密外发只认真实人审标记（绝不按文本字样判特权，"not privileged"字样不构成特权法律事实）、占位符清查（关键 placeholder 未清→fail；原 research-sources 闸由本闸替代、bare-blank 检查并入）；空输入/无成品/空 gates/坏 ledger 一律 blocked）。许可义务：仓库根 LICENSE 已在 `plugins/dsh-engine/docs/upstream/ooxml-redline-ref/`（在册目录，GPL-3.0 强著佐权由业主掌握；本文件为编排骨架转写非逐字节复制件）。
  - A0089 parseRisks 原件（acl-matrix-ref documents.insights.service.ts）未在竞品树中定位到（施工单备注已具名），实现以记录卡行为规格为准：parseRisks（JSON/围栏解析、level 白名单、非法条目逐条 dropped、整体不可解析具名 invalid-response 不产假成功）+ generateInsights（15k 上限、2–5 条、超限显式标 quick-sight 截取范围、同源版本+同风险关联键更新不重复登记、无权限上下文不读取、缺模型/读取失败标未分析）落 `plugins/dsh-engine/docs/insights.js`（new，自写；未虚构原码出处）。
- **产品代码落点（本包新建/修改；全部不加文件头来源声明）**：
  - `plugins/dsh-engine/docs/review-delivery.js`（modify，共享文件按共享序 P02-W09→P02-W59→P04-W10 位次；既有交付/合规函数零改动）：文件尾追加 P04-W10 纯函数块——classifyEffect（deal-redux 六类效应确定性启发式）、buildNativeInventory（/docx/changes 行+原生修订报表组装库存，保 native id/raw type/作者/时间/起止/最近条款；MoveMark/段落/表行属性与纯格式入 cosmetic 桶不入文字桶；批注独立计数；重复 id 记 unattached）、clusterPositions（六类效应+最小同进退集合；positionKey 显式同键同 position、未给键每条独立保守不假装同进退；程序机械桶分开计数）、reconcileCounts（total/consumed/cosmetic/mechanical/unaccounted/duplicated+算术面；故意漏/重必须浮出）、onePageTable（一页谈判立场表 DTO，response 列恒空，unaccounted≠0→complete=false 不发全量页；尾注三行 cosmetic+mechanical/批注未复现/作者与日期范围）、natureOf/buildGroups/memoToMarkdown（ReviewMemo 语义转写；长理由不 160 截断；锚=locate.anchor 不可点=locate undefined；meta 带来源版/未审范围/核验状态）。纯函数不写库不发 HTTP。
  - `plugins/dsh-engine/docs/verify.js`（new，独占）：见来源登记 ooxml-redline-ref 行；export ALL_GATES/runVerificationGates/computeOverall/formatReport；报告对象含 status/gates/deliverable/source/checkedScope/problems/reportText（verification-report.md 文本由调用方决定落盘，本模块不写盘）；deps.signal 取消逐闸 throwIfAborted（用户取消向上冒泡不记闸故障）。
  - `plugins/dsh-engine/docs/insights.js`（new，独占）：export QUICK_SIGHT_MAX_CHARS/INSIGHT_MIN_ITEMS/INSIGHT_MAX_ITEMS/parseRisks/createInsightsService；doc_insights 表（docs 同库 CREATE IF NOT EXISTS+索引）；generateInsights（主材料锁 revision、上下文按当前版次读、15k 截取、2–5 条截取注记、item_key=源版本+风险内容关联更新、analyzed yes/no_model/failed）、listInsights/getInsightItem（DTO 只给 id/level/location/summary/category/confirmed/analyzed 不给正文）/confirmInsight（幂等回写 linked_task_id）。
  - `plugins/dsh-engine/docs/index.js`（modify，共享文件按共享序 P04-W10 位次；只动 apply 挂载段与 import 区）：import 区追加三件导入；apply 内 mountReviewDelivery 之后追加——createInsightsService 注入（completeTurn=completeViaPi 现 Pi 单回合；readContext=readCaseDocument 同面权限核+docxService.read/content 读）；7 条路由 POST /review/redux（revision CAS 409）、POST /review/memo（buildGroups+memoToMarkdown；generateDocx≠false 时 documentSkillExecute docx from-markdown 生成 memo DOCX→docxService.import 登记 artifact_role='deliverable' source_of=review-memo:docID@revision；request.signal 透传 exec.signal；临时输出 finally 即删 abort 无半截文件）、POST /verify/run（runVerificationGates+verifyDeps：textOf/renderCheck=open+validateDocx 真实可读/nativeChanges=trackedChanges）、POST /insights/generate、GET /insights、GET /insights/item（404 具名）、POST /insights/confirm + verify_delivery 工具（defineTool，policy:'on-request'，execute 调 runVerificationGates 传 exec.signal）。路由全部唯一路径（宿主 exact 路由重复注册抛 bridge_bad_decl，已核对）；不新增系统 gate 服务。
  - `plugins/dsh-engine/butler/tasks.js`（modify，共享文件按共享序 P03-W13→P04-W10 位次；既有 lead-action/case-node/obligation/remedy 分支零改动）：readTaskOrigin 追加 doc-insight 分支——origin.kind='doc-insight' 且 action='confirm' 进白名单；path=/v1/dsh/plugin-api/api/juscite-docs/insights/item?id=；校验条目存在（id 对上）、analyzed='yes'（未分析不生成任务）、confirmed=false（已确认 409 不重复派生）；返回 {caseId, title:'文档注意项核办：'+summary|location}；重复登记由 tasks_origin_unique 唯一索引自动防重。
  - `plugins/dsh-engine/docs/client/docs-client.js`（modify，共享文件按共享序 P04-W10 位次；其他包组件零改动）：①工具函数区追加 apiButler（juscite-butler 前缀纯运输，apiCases 同样式）与五个渲染函数 renderStanceConfirmPanel/renderDeliverySetPanel（含 deal-redux 一页立场表渲染，response 恒空只读）/renderMemoView（长理由完整展示+锚点跳回+无锚不可点+源版本 stale 徽标）/renderVerifyReportView（六闸逐项真实范围/缺件/失败）/renderInsightPanel（15k/2–5 范围注记+high/medium「确认为待办」按钮 low 不出+已确认不重复）；②DocsPage 状态区追加 stanceByDoc/deliverySet/reduxTable/memoView/verifyReport/insightState 六 state；③动作区追加 onStanceChange/onStanceConfirm（五项一次问全锁 revision+sessionStorage 'jc.contractStance' 交接 cases 审查创建；空 partyId/role 不代选）/exportDeliverySet（取 sessionStorage 'jc.lastReviewId' 审查已采纳意见为 items 调 /deliveries/review/freeze，未采纳意见不改正文）/runRedlineReduction/generateMemo/runVerifyGates/generateInsights/confirmInsightTask（butler tasks/derive doc-insight origin→成功 /insights/confirm 回写）/jumpToMemoAnchor（focusClause 意图导航 A0061 书签）；④审查区 renderReviewsPanel 之后挂五面板（入口按钮在各面板内）；⑤default export 追加六名。构建走现 build-dsh-client.mjs（React 宿主 external，零新依赖）。
  - `plugins/dsh-engine/docs/package.json`（modify）：files 追加 "verify.js"、"insights.js"（review-delivery.js/client 已在册）。
  - `probes/absorb-P04.suite.mjs`（modify，共享文件按共享序 P04-W10 位次）：末尾追加 P04-W10 段（只追加不改他段；absorbRig({plugins:['butler','docs']})+fake /v1/threads 零模型）：库存对账（84 项 text/cosmetic/批注计数逐项对上）、机械对账（总=消费+未归；故意漏一条 unaccounted=1 且 complete=false 不标全量）、聚类唯一性（84 条恰归一处无双归；定义+conforming 同 positionKey 同 position；无关两限额各一项；response 恒空）、memo 分组与长理由（三组各 1/footnote 唯一/锚正确/300 字理由逐字保留）、无锚 flag 不可点、六闸 blocked 四态（空输入/缺 revision/空 gates/坏 ledger）、NA（无引用纯文本 citation-anchors not-applicable 已核范围=0）、数字绑定（合同甲付款 100 过；quote 不在版次 fail；合同乙有同数字不背书 fail）、保密字样（无外发 NA/缺人审 blocked/人审未标特权 pass 不读字符串）、doc-insight 去重（再生成同风险不堆行/item DTO 元数据/butler 派生 created/重复派生 created=false/确认后 409/medium 可派生/redux 不推进 revision）。跑法 `node probes/absorb-run.mjs P04 P04-W10`。
- **资产基线**：新增 packaging/assets-src/skills/cn-legal-ref-contract-review/{SKILL.md,SOURCE.md} 两件。`node packaging/scripts/gen-assets-manifest.mjs gen` 实跑过（ASSETS-MANIFEST-GEN-OK，electron-layer.sha256 零漂移）；但工作树缺 gitignored 产物（office-runtime pyc/dsh-bundle/vendor 子集等 352 件），整册 gen 会把这些在册条目误删（12295→11947），故回退 gen 产物、按基线同格式（sha256sum 行+计数头）外科追加本包两件新资产（12295→12297 files，+104241B）；deal-redux 两件在册缺失属 P06-W56/P07-W51 先前基线漂移（同因），留主审统一处置，本包不代改。
- **许可义务**：cn-legal-ref NONE（无许可文件可迁，不设 LICENSE.txt 不标宽许可）；mike-workflows MIT（deal-redux 目录 LICENSE.txt P06-W56 已在册）；ms-word-addin Apache-2.0（upstream/ms-word-addin/LICENSE.txt 在册）；ooxml-redline-ref GPL-3.0（upstream/ooxml-redline-ref/ 在册目录；verify.js 为编排骨架转写非逐字节复制件）；research-tools-ref MIT material-review.md 本包 copied=false 只作记录卡线索未复制。`packaging/THIRD-PARTY-NOTICES.md` 生成物不手改。
## P10-W54 案件摘录锚定、当庭出示、会话加密与办案检查表

### 来源与取材方式（业主 2026-12-08：两家取复制原件→综合优化成一套）

- **ooxml-redline-ref**（GPL-3.0，取复制原件）：`ooxml-redline-ref/lib/extract.ts:56-97` 的 findQuote/findQuotes/quoteRegExp 与 `ooxml-redline-ref/lib/citations.ts` 的 formatCitations/UNTRUSTED_EXCERPT_NOTICE/FLAGGED_PASSAGE_NOTE/SUPERSEDED_PASSAGE_NOTE/DEGRADED_EXTRACTION_NOTE/displayExcerpt/supersededReadHint/citationExcerptDisplayChars、`quote-verify.ts` 支撑段——P05-W19 已按同源复制为 `workspace/upstream/ooxml-redline-ref/quote-matcher.js`（findQuote/findQuotes/quoteRegExp+normalizeWithMap/sourceReadings/quotePlaces 全链，与 extract.ts 56-97 逐行对拍一致，limit 参数为本仓新增安全上限）与 `workspace/upstream/ooxml-redline-ref/citation-format.js`（formatCitations=原 formatCitations 同名同义、UNTRUSTED_EXCERPT_NOTICE=原 untrusted 框架提示、degradedExtractions 适配 parsed.quality）。本包核对：功能相同、已有实现直接复用，未重复实现、未改动原件文件（目录内 LICENSE.txt/SOURCE.md 沿 P05-W19 原样保留）。
- **juscite-expert-catalog-ref-261206-v3.0.6**（无许可文件＝未授予复制权；业主授权照搬+综合优化，对外发布前由业主掌握授权）：`source/dist/electron-main.mjs:1250-1321` 的 CASE_EVIDENCE_PARTIES/isParty/partyDir/CASE_EVIDENCE_PUBLIC_DIR（公开/证据）/uniqueDest/presentCaseEvidence——本包新写 `cases/case-files.js`（新文件，独占）。逐件登记：partyDir 白名单（原告/被告/法官）原样保留；公开/证据目录名原样保留；uniqueDest 序号规则（`stem (n)ext`）沿原，但独占创建（open 'wx'）替代原 existsSync 探测+copyFileSync 后写的同名并发覆盖竞态；presentCaseEvidence 适配（来源卡 A0190 修正项）：入口拒绝绝对路径与 ..（技术储备原型未拒）、realpath 后须在证据板根内（symlink/junction 越界拒，技术储备原型只做词法 relative 检查）、材料绑定 evidence 板 materialId+sha256 内容核验、登记 presentedMaterialId→sourceMaterialId/sourceRevision/party/time/sessionNode（技术储备原型只返回副本路径不登记）、重复呈示不复制第二份、retract 只改可见性不删来源历史（技术储备原型无撤回）。
- **docassemble**（MIT，只引用文件不复制）：docassemble_webapp/docassemble/webapp/interview/helpers.py:407,392,422 的加密会话/全量枚举/迁移进度语义——本包 `cases/interviews.js` 新增 createInterviewCrypto/rotateContentKey 按其枚举-迁移-进度行为重写为 node:crypto AES-256-GCM+宿主 keychain（原文 CBC/pickle/可预测 SSO secret 不复制，来源卡 A0279 裁定）。无逐字节复制件，无 LICENSE 拷贝义务（上游 docassemble 基目录已有登记）。
- **expert-catalog-ref case_system/core.py（U0181）**：截至本包施工材料集内不存在该文件（记录卡原验收即记「未读」；全库检索 CourtAIPredictor/CaseAIOrchestrator 无命中）。`packaging/assets-src/skills/case-node-review/SKILL.md` 按记录卡 U0181 的结构描述新写（六检查节点/证据缺口、「来源/律师判断/缺证」三栏；不取概率打分、不写 confidence、prepared 骨架标「未分析」），并在该目录 SOURCE.md 如实记录来源缺件事实；若后继拿到 core.py 原件须按原件复核并回改。

### 本包改动清单

- `workspace/citations.js`（追加，共享序 P05-W19→P10-W54）：createCitationsService 返回面追加 anchorCitations({caseId,relPath/docPath,quotes})（批量逐条走同一 inspect；rejected 保分母/失败原因/UTF16 位置/原件路径；per-entry occurrence/near/revision）与 verifyQuotes({citations})（当前版本可引用集合；stale/歧义/未命中一律不进 citable）。单条 anchorQuote/verifyQuote 合同零改动。
- `workspace/index.js`（追加，共享热点）：citationRequest 批量分派两行（quotes 数组→anchorCitations、citations 数组→verifyQuotes）；workspace_cite/workspace_verify_quote 两工具与 /citations/{anchor,verify} 两路由为 P05-W19 已挂载，本包核对零重复。
- `workspace/package.json`：files 已含 citations.js 与 upstream/ooxml-redline-ref/**（P05-W19 在册），本包核对零改动。
- `cases/case-files.js`（新文件，独占）：uniqueDest/presentCaseEvidence/retract/list/isParty/CASE_EVIDENCE_PARTIES/CASE_EVIDENCE_PUBLIC_DIR；表 case_evidence_presentations（registry 同库）。
- `cases/workbench.js`（mountCaseWorkbench 追加三路由）：/workbench/evidence/present（POST，调 presentCaseEvidence）、/workbench/evidence/presented（GET，公开副本列表，只读该面不外显私有材料）、/workbench/evidence/retract（POST，只改可见性）。权限闸走 cases.access.team 条件调 must（本地单用户直过、团队模式按案校验；access.route 路径闭集未含这三条——团队模式经 gate 具名 403，与 /workbench/note-source 同为集成验收核对项）。
- `cases/interviews.js`（追加 createInterviewCrypto + 透明编解码接线）：信封 {v,key_id,iv,tag,ct}（AES-256-GCM，node:crypto）；内容 dataKey 只进宿主 per-plugin keychain 命名空间；已登录读写点透明编解码（answers 提交/快照读/回邮草稿合并）；/interviews/crypto 路由（GET status / POST enable|rotate，ownerConfirm 显式确认）；轮换按组事务推进（answers/history/chat/files 组序）、进度表持久、断点续跑、任一失败保旧 key 报待处理对象、全部成功才清旧 key（先删 keychain 料再翻 state）；enable 原位迁移逐条核验回滚保护；缺钥/篡改具名拒读（interview_crypto_key_missing/interview_crypto_tampered），明文不进审计/通知/异常。
- `cases/client/cases-client-source.js`（三处追加）：CitationAnchorPanel（引用卡片：匹配 span/来源版本/rejected 分母/「继续读」clip 提示）、CourtPresentPanel（当庭呈示按钮+party 选择+呈示记录列表+撤回）、CaseInterviewCrypto（owner 加密开关/轮换按钮/进度表，not_wired 组如实标注）；evidence 页与问卷页各挂一处；两客户端按 PREP-01 脚本各重建一次。
- `packaging/assets-src/skills/case-node-review/`（新资产目录）：SKILL.md + SOURCE.md；assets.sha256 基线按「HEAD 基线+2 条新资产行」合成（本 worktree 无完整分发树/electron app-dir，整跑 gen 的先例=P01-W12 同法），2 行经 sha256sum -c 回验通过。
- `probes/absorb-P10.suite.mjs`：末尾追加 P10-W54 段（只追加不改他段）。

### 许可义务

- ooxml-redline-ref（GPL-3.0）：复制件驻 `workspace/upstream/ooxml-redline-ref/`（LICENSE.txt/SOURCE.md 原样保留，未加文件头）；本包未新增 ooxml-redline-ref 复制件，仅追加仓内适配层。
- expert-catalog-ref（无许可文件）：case-files.js 为新写适配（结构逐件登记如上），非逐字节复制件；对外发布前授权由业主掌握。
- docassemble（MIT）：只引用行为语义，无复制件。
- `packaging/THIRD-PARTY-NOTICES.md` 生成物不手改；本包新增 2 个资产文件已刷 assets.sha256 基线（合成法，回验 0 失配）。

### 已知残项（如实，不静默）

- 协作面（interview-collaboration.js，非本包点名文件）的 interview_sessions.answers_json/answers_history_json/snapshot、interview_chat.body、interview_media 写入点未接加密编解码——本引擎对这三组只盘点（status 如实标 not_wired），不冒「全量加密」；rotator 对无密钥覆盖的明文不迁移不删钥。接线落点=interviews.js 串序中的后继包（P06-W09/P12-W53 等）。
- 团队模式下 /workbench/evidence/* 三路由会被 access.route 路径闭集闸在 handler 之前具名拒绝（与 /workbench/note-source 同型）；接入 allowlist 留集成验收核对。
- A0189（P12-W07，主审改口不作为前置）的 caseId→案件根目录与公开目录子集稳定化：本包选定根=证据板根（与 cases/index.js resolveEvidencePaths 同链），公开副本相对路径按案目录记录；对接核对留集成验收。
- Electron/EXE 端到端与真实桌面窗：NOT_RUN（探针到真实 DshPluginHost 装载/禁用/再启用+路由面/工具面/持久面级）。
- 法律正确性：UNKNOWN（检查表只作律师核查清单，不构成法律效果判定）。

## docs/workspace 包 P04-W12 文书取证校对、成稿质量审查与检索定位（A0648 主项 + A0640/A0641/A0644/A0874/A0964/G043 并入；2026-12-17；来源=workflow-schema-ref-workflows proofread SKILL.md（Apache-2.0，P06-W56 已整目录复制在册，本包做工具绑定适配）+ mike-workflows 三方法 SKILL.md（MIT，整篇复制后尾追加附则）+ workspace-review-ref chatTools.ts 三闭包+resolveDocLabel（AGPL-3.0，类型擦除复制+İ 映射对齐修正）+ stale-rules-ref v0.3.24 bundle 表格交错 DP 闭包（无许可文件 NONE，业主自有授权照搬）四家按施工单综合优化；主审集中令：登记集中本档，改过的原文件一律不加文件头来源声明，成品代码零污染）

- **来源登记（来源仓库、版本、原路径、目标路径、改了什么）**：
  - workflow-schema-ref-workflows（Apache-2.0，克隆 `<local-workspace-archive>`，P06-W56 整目录逐字节复制在册）`assistant-workflows/proofread/SKILL.md` → `packaging/assets-src/skills/proofread/SKILL.md`（modify：原文与 frontmatter 未改，仅追加两节——「Tool Bindings (Juscite)」（读面=documentSkillExecute docx inspect --artifact-details 真实取证清单；采纳面=docx_comments/docx_edit tracked 人工逐条）与「Paste-fingerprint boundary」（paste-fingerprint 只扩大检查线索，不认定抄贴来源））。SOURCE.md 追加 P04-W12 适配节（P06-W56 原登记保留）。
  - mike-workflows（MIT，HEAD `20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1`，克隆 `<local-workspace-archive>`）三件整篇复制后仅在文件尾追加「Juscite 附则（P04-W12 适配，原文未改）」节、原正文与 frontmatter 未改：`assistant-workflows/finnish-law-pack/document-quality-review/SKILL.md` → `packaging/assets-src/skills/document-quality-review/SKILL.md`（附则两节：内部计算/编号/引用与外部现行法源分列证据、未核权威保 low confidence；不把本方法法律例子当通用中国模板）；`assistant-workflows/legal-verification-pack/judicial-first-impression/SKILL.md` → `packaging/assets-src/skills/judicial-first-impression/SKILL.md`（附则一节：读面用现真实工具 docx inspect --artifact-details/case_documents_read/case_document_find；报告是独立附件经 POST /review-reports 存档不改 Word 字节；无必要权威只指出缺口不编法条；不标真实法官态度预测）；`assistant-workflows/legal-verification-pack/opposing-counsel-attack/SKILL.md` → `packaging/assets-src/skills/opposing-counsel-attack/SKILL.md`（附则一节：受众明确内部单边攻击工作稿，不当平衡评估或发客户/法庭；六段按有内容输出、原文与材料 ID 定位；未核 UNKNOWN/程序条文 [VERIFY]；单轮执行不默认四角色辩论）。三目录各按许可义务补 LICENSE.txt（=mike-workflows 仓库根 LICENSE 全文）与 SOURCE.md。
  - workspace-review-ref（AGPL-3.0，克隆 `<local-workspace-archive>`）`backend/src/lib/chatTools.ts`：normalizeWithMap（原 1207–1225 行段）、normalizeQuery（原 1228–1230 行段）、findInDocumentContent（原 1236–1362 行段）TS 类型擦除为 JS → `plugins/dsh-engine/workspace/upstream/workspace-review-ref/document-search.js`（new；SSR write/docIndex/流式事件等后端会话壳未搬；就地修正 normalizeWithMap 对 İ 等单字符多码元小写展开的 map 错位——展开后每码元各自映射回原下标，匹配语义不变）；resolveDocLabel（原 459–474 行段同名逻辑）适配 → `plugins/dsh-engine/workspace/documents.js`（相对路径优先、文件名全树唯一兜底、重名具名拒绝）。许可义务：仓库根 LICENSE（AGPL-3.0）全文复制为 `plugins/dsh-engine/workspace/upstream/workspace-review-ref/LICENSE.txt`。
  - juscite-stale-rules-ref-261205-v0.3.24（无许可文件 NONE＝未授予复制权，照搬须自有授权，业主 2026-12-08 已定本包照搬；本地取证副本 `<local-workspace-archive>`）`source/out/main/index.js`（打包后 bundle）内 reviewWordTableRows/interleaves/locateInterleavedReviewTableRow/compactReviewQuote/wordComparable 闭包段（约 33491–33608 行）→ `plugins/dsh-engine/docs/upstream/stale-rules-ref/table-quote-locator.js`（new；纯函数 DP 无 IO 无 Word writer 依赖；输入改 {rows:[{cells:[{paragraphs:[{text,paragraphIndex}]}]}]}，输出唯一行段落区间；全部上限原样保留：格数>12→limit、引文>4000 字→limit、状态转移>150000→limit、状态集>4096→limit、引文<12 字不适用；无匹配/多匹配/超限分别 not_found/ambiguous/limit，不返回首命中伪范围）。NONE 不设 LICENSE.txt 不标宽许可。
- **产品代码落点（本包新建/修改；全部不加文件头来源声明）**：
  - `packaging/assets-src/skills/legal_document_formatting/scripts/docx_worker.py`（modify，共享文件按共享序 P04-W02→P04-W12 位次）：新增 collect_artifact_details/_scan_part_artifacts/_read_part_rels 只读审读收集器（标准库 ZIP+ElementTree 遍历 document/header/footer/footnotes/endnotes 及各自 rels：每条 w:hyperlink 显示文字与 r:id 实际 Target 与 TargetMode、每 run 字体 ascii/hAnsi/eastAsia/cs 与 sz/rStyle 原样 raw 值、w:ins/w:del 作者/时间/id/文字、w:numPr numId/ilvl、comments.xml 批注清单；样式继承不解析一律 style_resolution:'raw' 不伪 computed；样本上限 runs 400/revisions 200/numbering 200/comments 100 超限标 truncated）；cmd_inspect 加可选 --artifact-details（缺省关闭原调用行为完全不变，inspect 子命令 add_argument 一行）；沿现 emit/fail/require_docx/ensure_docx_path，不新增验证框架，不改任何 OOXML 不写输出 DOCX。
  - `plugins/dsh-engine/docs/tools.js`（modify，共享文件按共享序 P03-W52→P04-W12 位次；机制零改动——args 本是自由字符串数组透传，无白名单需改）：document_skill_execute 工具 description 追加「docx inspect can carry artifact-details in args（boolean flag, omitted by default）…raw/unknown」说明段。
  - `plugins/dsh-engine/docs/upstream/mike/docxTrackedChanges.ts`（modify，共享文件按共享序 P03-W04→P04-W12 位次）：readDocxParagraphTexts 改为薄壳调新共享内部 readDocxBodyWithTableMap（同一遍树走法、同一个 lines 计数源——collectTable 先登记每顶层表 w:tc 的直接 w:p 节点引用与 nested 标记、collect 侧 paragraphIndexByNode 回填全局段号，序号不错位）；新增导出 readDocxTableMap(bytes)→[{rowIndex,cellIndex,paragraphIndexes}|{rowIndex,cellIndex,nested:true}]（格内嵌套 w:tbl 时该格标 nested 且内表不展开、不把内表内容归错外行；普通段/连续段不计入）；collapseDiff/createEditLocator/createParagraphLocator/applyTrackedEdits/resolveTrackedChange/extractTrackedChange* 零改动。编译件 `docx-tracked-changes.mjs` 按 SOURCE.json 既有模式（.ts=源参考/.mjs=esbuild 0.25.12 --bundle --format=esm --platform=node 产物、jszip 3.10.1+fast-xml-parser 5.12.1 取 .work/docx-build 技术储备原型本）重编；新旧包行为对拍（readDocxParagraphTexts/extractTrackedChangeDetails/extractTrackedChangeIds 同夹具逐字相等）通过后才落。
  - `plugins/dsh-engine/workspace/upstream/workspace-review-ref/document-search.js`（new，独占）：见来源登记 workspace-review-ref 行；export normalizeWithMap/normalizeQuery/findInDocumentContent（返回 {totalMatches,returned,truncated,hits:[{index,excerpt,context,start,end}]}，start/end=原文 UTF16 码元区间、excerpt===text.slice(start,end)；命中收集到 maxResults 后继续扫描补全 total_matches；零命中只在成功全文读取后成立由调用方保证）。
  - `plugins/dsh-engine/workspace/documents.js`（modify，共享文件按共享序 P01-W08→P10-W04→P04-W12 位次；P01-W08 的 registerDocumentTools/findOriginal/createReadOnlyTools 零改动）：import 区追加 revisionKey（现 extract.mjs）与 findInDocumentContent（本包 upstream，不重复实现）；文件尾追加 P04-W12 段——resolveDocLabel（workspace-review-ref 适配：相对路径优先、文件名全树唯一兜底、重名 409 具名拒绝不猜）、caseDocumentFind({case_id,doc_id,query,max_results,context_chars},signal)（读边界=现 case_file_read/extract 同路径：注入 readWorkspacePath/resolveInside/readTextFile/extractFile 不重写解析器；.docx/.pdf 等走 extractFile、其余 readTextFile（二进制/超限由其具名拒绝）；默认 max_results=20/context_chars=80、公共入口正整数且 ≤100/≤4000 上限；返回 {ok,docId,revision(内容 sha256 前 16),bytes,truncated(命中截断),total_matches,returned,truncated_read(>1MiB 只读前缀披露),hits,caseId}；读取失败/部分正文具名报错不冒 0）、registerCaseDocumentFindFace（工具 case_document_find policy:'auto' + 路由 /documents/find-in-document GET+POST 单注册——/documents/find 已被 P01-W08 批量 find 语义占用，registerDocumentTools 名同因被占，注册面用本包前缀；不增通用文件服务器）。resolveDocLabel 中间态曾误写半成品函数，终稿以本段为准。
  - `plugins/dsh-engine/workspace/index.js`（modify，共享文件按共享序 P05-W17→P04-W12 位次）：import 行追加 registerCaseDocumentFindFace；apply 内 registerDocumentTools 调用之后追加 registerCaseDocumentFindFace(ctx,{readWorkspacePath,resolveInside,readTextFile,extractFile,defineTool,apiRoute,json})（四个注入值全为 apply 内现成同功能局部函数）。不增通用文件服务器。
  - `plugins/dsh-engine/workspace/package.json`（modify）：files 追加 "upstream/workspace-review-ref/**"（"documents.js" 已在册；upstream/evidence-fmt-ref 等他包目录项已在册不动；接线表原写「追加 upstream」系设计时现状快照，按最小爆炸半径只补本包目录）。
  - `plugins/dsh-engine/docs/index.js`（modify，共享文件按共享序 P04-W10→P04-W12 位次）：apply 内 P04-W10 块之后追加 /review-reports 路由（apiRoute GET+POST 单注册——宿主 exact 路由重复注册抛 bridge_bad_decl，首轮双注册实测撞车后合并）：POST 校验 kind∈{cold-read,opposing-attack,quality} 与 revision 在位（源文书 409 旧版拒绝）后调现 docs.createDocument 存「审查报告·」前缀独立文书（kind='review_report'，source_of 记 sourceDocumentId/sourceRevision/kind），返回新 documentId；GET 按 source_of LIKE 列回报告清单（id/kind/sourceRevision），重开报告回被评版本；报告不改被评文书任何字节（suite 断言 revision 不动）。不新增系统服务。
  - `plugins/dsh-engine/docs/review-delivery.js`（modify，共享文件按共享序 P04-W10→P04-W12 位次；既有交付/合规/memo 函数零改动）：文件尾追加 P04-W12 纯函数块——QUALITY_STAGES 八阶段（上下文/结构/语言/内部一致/外部法源/完整/风险/就绪）、qualityStages(findings,{textOnly})（按 stage key 分组，未知阶段不入组不静默改挂；每发现带 severity/location/issue/suggestion/confidence/gaps；textOnly 时 limitations 列明未检布局/修订/元数据）、qualityVerdict(stages,sourceRevision)（critical/major/minor 计数；任一 critical 或大缺口 amount_open/missing_signatory/stale_law_unverified→not

## docs/workspace 包 P04-W12 文书取证校对、成稿质量审查与检索定位（A0648 主项 + A0640/A0641/A0644/A0874/A0964/G043 并入；2026-12-17；来源=workflow-schema-ref-workflows proofread SKILL.md（Apache-2.0，P06-W56 已整目录复制在册，本包做工具绑定适配）+ mike-workflows 三方法 SKILL.md（MIT，整篇复制后尾追加附则）+ workspace-review-ref chatTools.ts 三闭包+resolveDocLabel（AGPL-3.0，类型擦除复制+İ 映射对齐修正）+ stale-rules-ref v0.3.24 bundle 表格交错 DP 闭包（无许可文件 NONE，业主自有授权照搬）四家按施工单综合优化；主审集中令：登记集中本档，改过的原文件一律不加文件头来源声明，成品代码零污染）

- **来源登记（来源仓库、版本、原路径、目标路径、改了什么）**：
  - workflow-schema-ref-workflows（Apache-2.0，克隆 `<local-workspace-archive>`，P06-W56 整目录逐字节复制在册）`assistant-workflows/proofread/SKILL.md` → `packaging/assets-src/skills/proofread/SKILL.md`（modify：原文与 frontmatter 未改，仅追加两节——「Tool Bindings (Juscite)」（读面=documentSkillExecute docx inspect --artifact-details 真实取证清单；采纳面=docx_comments/docx_edit tracked 人工逐条）与「Paste-fingerprint boundary」（paste-fingerprint 只扩大检查线索，不认定抄贴来源））。SOURCE.md 追加 P04-W12 适配节（P06-W56 原登记保留）。
  - mike-workflows（MIT，HEAD `20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1`，克隆 `<local-workspace-archive>`）三件整篇复制后仅在文件尾追加「Juscite 附则（P04-W12 适配，原文未改）」节、原正文与 frontmatter 未改：`assistant-workflows/finnish-law-pack/document-quality-review/SKILL.md` → `packaging/assets-src/skills/document-quality-review/SKILL.md`（附则两节：内部计算/编号/引用与外部现行法源分列证据、未核权威保 low confidence；不把本方法法律例子当通用中国模板）；`assistant-workflows/legal-verification-pack/judicial-first-impression/SKILL.md` → `packaging/assets-src/skills/judicial-first-impression/SKILL.md`（附则一节：读面用现真实工具 docx inspect --artifact-details/case_documents_read/case_document_find；报告是独立附件经 POST /review-reports 存档不改 Word 字节；无必要权威只指出缺口不编法条；不标真实法官态度预测）；`assistant-workflows/legal-verification-pack/opposing-counsel-attack/SKILL.md` → `packaging/assets-src/skills/opposing-counsel-attack/SKILL.md`（附则一节：受众明确内部单边攻击工作稿，不当平衡评估或发客户/法庭；六段按有内容输出、原文与材料 ID 定位；未核 UNKNOWN/程序条文 [VERIFY]；单轮执行不默认四角色辩论）。三目录各按许可义务补 LICENSE.txt（=mike-workflows 仓库根 LICENSE 全文）与 SOURCE.md。
  - workspace-review-ref（AGPL-3.0，克隆 `<local-workspace-archive>`）`backend/src/lib/chatTools.ts`：normalizeWithMap（原 1207–1225 行段）、normalizeQuery（原 1228–1230 行段）、findInDocumentContent（原 1236–1362 行段）TS 类型擦除为 JS → `plugins/dsh-engine/workspace/upstream/workspace-review-ref/document-search.js`（new；SSR write/docIndex/流式事件等后端会话壳未搬；就地修正 normalizeWithMap 对 İ 等单字符多码元小写展开的 map 错位——展开后每码元各自映射回原下标，匹配语义不变）；resolveDocLabel（原 459–474 行段同名逻辑）适配 → `plugins/dsh-engine/workspace/documents.js`（相对路径优先、文件名全树唯一兜底、重名具名拒绝）。许可义务：仓库根 LICENSE（AGPL-3.0）全文复制为 `plugins/dsh-engine/workspace/upstream/workspace-review-ref/LICENSE.txt`。
  - juscite-stale-rules-ref-261205-v0.3.24（无许可文件 NONE＝未授予复制权，照搬须自有授权，业主 2026-12-08 已定本包照搬；本地取证副本 `<local-workspace-archive>`）`source/out/main/index.js`（打包后 bundle）内 reviewWordTableRows/interleaves/locateInterleavedReviewTableRow/compactReviewQuote/wordComparable 闭包段（约 33491–33608 行）→ `plugins/dsh-engine/docs/upstream/stale-rules-ref/table-quote-locator.js`（new；纯函数 DP 无 IO 无 Word writer 依赖；输入改 {rows:[{cells:[{paragraphs:[{text,paragraphIndex}]}]}]}，输出唯一行段落区间；全部上限原样保留：格数>12→limit、引文>4000 字→limit、状态转移>150000→limit、状态集>4096→limit、引文<12 字不适用；无匹配/多匹配/超限分别 not_found/ambiguous/limit，不返回首命中伪范围）。NONE 不设 LICENSE.txt 不标宽许可。
- **产品代码落点（本包新建/修改；全部不加文件头来源声明）**：
  - `packaging/assets-src/skills/legal_document_formatting/scripts/docx_worker.py`（modify，共享文件按共享序 P04-W02→P04-W12 位次）：新增 collect_artifact_details/_scan_part_artifacts/_read_part_rels 只读审读收集器（标准库 ZIP+ElementTree 遍历 document/header/footer/footnotes/endnotes 及各自 rels：每条 w:hyperlink 显示文字与 r:id 实际 Target 与 TargetMode、每 run 字体 ascii/hAnsi/eastAsia/cs 与 sz/rStyle 原样 raw 值、w:ins/w:del 作者/时间/id/文字、w:numPr numId/ilvl、comments.xml 批注清单；样式继承不解析一律 style_resolution:'raw' 不伪 computed；样本上限 runs 400/revisions 200/numbering 200/comments 100 超限标 truncated）；cmd_inspect 加可选 --artifact-details（缺省关闭原调用行为完全不变，inspect 子命令 add_argument 一行）；沿现 emit/fail/require_docx/ensure_docx_path，不新增验证框架，不改任何 OOXML 不写输出 DOCX。
  - `plugins/dsh-engine/docs/tools.js`（modify，共享文件按共享序 P03-W52→P04-W12 位次；机制零改动——args 本是自由字符串数组透传，无白名单需改）：document_skill_execute 工具 description 追加「docx inspect can carry artifact-details in args（boolean flag, omitted by default）…raw/unknown」说明段。
  - `plugins/dsh-engine/docs/upstream/mike/docxTrackedChanges.ts`（modify，共享文件按共享序 P03-W04→P04-W12 位次）：readDocxParagraphTexts 改为薄壳调新共享内部 readDocxBodyWithTableMap（同一遍树走法、同一个 lines 计数源——collectTable 先登记每顶层表 w:tc 的直接 w:p 节点引用与 nested 标记、collect 侧 paragraphIndexByNode 回填全局段号，序号不错位）；新增导出 readDocxTableMap(bytes)→[{rowIndex,cellIndex,paragraphIndexes}|{rowIndex,cellIndex,nested:true}]（格内嵌套 w:tbl 时该格标 nested 且内表不展开、不把内表内容归错外行；普通段/连续段不计入）；collapseDiff/createEditLocator/createParagraphLocator/applyTrackedEdits/resolveTrackedChange/extractTrackedChange* 零改动。编译件 `docx-tracked-changes.mjs` 按 SOURCE.json 既有模式（.ts=源参考/.mjs=esbuild 0.25.12 --bundle --format=esm --platform=node 产物、jszip 3.10.1+fast-xml-parser 5.12.1 取 .work/docx-build 技术储备原型本）重编；新旧包行为对拍（readDocxParagraphTexts/extractTrackedChangeDetails/extractTrackedChangeIds 同夹具逐字相等）通过后才落。
  - `plugins/dsh-engine/workspace/upstream/workspace-review-ref/document-search.js`（new，独占）：见来源登记 workspace-review-ref 行；export normalizeWithMap/normalizeQuery/findInDocumentContent（返回 {totalMatches,returned,truncated,hits:[{index,excerpt,context,start,end}]}，start/end=原文 UTF16 码元区间、excerpt===text.slice(start,end)；命中收集到 maxResults 后继续扫描补全 total_matches；零命中只在成功全文读取后成立由调用方保证）。
  - `plugins/dsh-engine/workspace/documents.js`（modify，共享文件按共享序 P01-W08→P10-W04→P04-W12 位次；P01-W08 的 registerDocumentTools/findOriginal/createReadOnlyTools 零改动）：import 区追加 revisionKey（现 extract.mjs）与 findInDocumentContent（本包 upstream，不重复实现）；文件尾追加 P04-W12 段——resolveDocLabel（workspace-review-ref 适配：相对路径优先、文件名全树唯一兜底、重名 409 具名拒绝不猜）、caseDocumentFind({case_id,doc_id,query,max_results,context_chars},signal)（读边界=现 case_file_read/extract 同路径：注入 readWorkspacePath/resolveInside/readTextFile/extractFile 不重写解析器；.docx/.pdf 等走 extractFile、其余 readTextFile（二进制/超限由其具名拒绝）；默认 max_results=20/context_chars=80、公共入口正整数且 ≤100/≤4000 上限；返回 {ok,docId,revision(内容 sha256 前 16),bytes,truncated(命中截断),total_matches,returned,truncated_read(>1MiB 只读前缀披露),hits,caseId}；读取失败/部分正文具名报错不冒 0）、registerCaseDocumentFindFace（工具 case_document_find policy:'auto' + 路由 /documents/find-in-document GET+POST 单注册——/documents/find 已被 P01-W08 批量 find 语义占用，registerDocumentTools 名同因被占，注册面用本包前缀；不增通用文件服务器）。
  - `plugins/dsh-engine/workspace/index.js`（modify，共享文件按共享序 P05-W17→P04-W12 位次）：import 行追加 registerCaseDocumentFindFace；apply 内 registerDocumentTools 调用之后追加 registerCaseDocumentFindFace(ctx,{readWorkspacePath,resolveInside,readTextFile,extractFile,defineTool,apiRoute,json})（四个注入值全为 apply 内现成同功能局部函数）。不增通用文件服务器。
  - `plugins/dsh-engine/workspace/package.json`（modify）：files 追加 "upstream/workspace-review-ref/**"（"documents.js" 已在册；upstream/evidence-fmt-ref 等他包目录项已在册不动；接线表原写「追加 upstream」系设计时现状快照，按最小爆炸半径只补本包目录）。
  - `plugins/dsh-engine/docs/index.js`（modify，共享文件按共享序 P04-W10→P04-W12 位次）：apply 内 P04-W10 块之后追加 /review-reports 路由（apiRoute GET+POST 单注册——宿主 exact 路由重复注册抛 bridge_bad_decl，首轮双注册实测撞车后合并）：POST 校验 kind∈{cold-read,opposing-attack,quality} 与 revision 在位（源文书 409 旧版拒绝）后调现 docs.createDocument 存「审查报告·」前缀独立文书（kind='review_report'，source_of 记 sourceDocumentId/sourceRevision/kind），返回新 documentId；GET 按 source_of LIKE 列回报告清单（id/kind/sourceRevision），重开报告回被评版本；报告不改被评文书任何字节（suite 断言 revision 不动）。不新增系统服务。
  - `plugins/dsh-engine/docs/review-delivery.js`（modify，共享文件按共享序 P04-W10→P04-W12 位次；既有交付/合规/memo 函数零改动）：文件尾追加 P04-W12 纯函数块——QUALITY_STAGES 八阶段（上下文/结构/语言/内部一致/外部法源/完整/风险/就绪）、qualityStages(findings,{textOnly})（按 stage key 分组，未知阶段不入组不静默改挂；每发现带 severity/location/issue/suggestion/confidence/gaps；textOnly 时 limitations 列明未检布局/修订/元数据）、qualityVerdict(stages,sourceRevision)（critical/major/minor 计数；任一 critical 或大缺口 amount_open/missing_signatory/stale_law_unverified→not-ready；major>0 或 limitations 非空或外部法源 low confidence→conditional；否则 ready；结论附 sourceRevision 供客户端过期标记）。纯函数不写库不发 HTTP。
  - `plugins/dsh-engine/docs/client/docs-client.js`（modify，共享文件按共享序 P04-W10→P04-W12 位次；其他包组件零改动）：①顶部追加 `const { locateTableQuote } = require('../upstream/stale-rules-ref/table-quote-locator.js')` 与 `const { qualityStages, qualityVerdict } = require('../review-delivery.js')`（同 owner 内联打包，React 宿主 external）；②DocsPage 前追加 p04w12Sha256Hex（WebCrypto sha256 核对值）与四组件 TableLocateControl（唯一行才滚动/选中——报告行带 tableRows 时走 locateTableQuote DP、found 后经 row.firstQuote 交回 DocsPage 现 findRanges 面；失败显示 not_found/ambiguous/limit 准确原因不首命中伪定位）、ProofreadPanel（8 类目分 pass 五列 Severity/Category/Location/Issue/Fix+重点 2–5、每条 Location 可定位、人工点「采纳」才经 onAskAgent 走 docx_comments/docx_edit tracked 写入、未采纳不改正文、sourceRevision 过期提示）、QualityReviewPanel（八阶段分组+计数+ready 判定+逐发现确认勾选、仅 text 输入明确未检布局/修订/元数据、报告 sourceRevision 当前版本更高黄条「已过时」、存档为独立附件）、AdversarialPanel（「法官冷读」「对方律师攻击」两动作经现 onAskAgent 固定 revision、冷读仅给原稿文本不加律师未给背景、完成前后 DOCX bytes(sha256)/revision 核对值显示、报告存档 POST /review-reports、archived 列表可重开回被评版本）；③DocsPage 状态区追加 showProofread/showQualityReview/showAdversarial 三开关与 p04w12LocateText 只读定位包装（现 findRanges 面，唯一命中才 Select，状态返回不抛页级错误）；④工具栏「规则库」后追加 校对/质量审查/对抗评估 三按钮（aria-pressed）；⑤审查区 renderInsightPanel 之后挂三面板条件渲染。构建走现 build-dsh-client.mjs（inputs 15 件含本包两件新 require，React external）。
  - `probes/absorb-P04.suite.mjs`（modify，共享文件按共享序 P04-W11 后末尾追加 P04-W12 段，只追加不改他段；absorbRig({plugins:['docs','workspace']})，临时资料根 C 盘包号随机后缀目录 finally 即删）：13 组断言=①真实 docx_worker.py inspect --artifact-details（mailto 显示 .com 实际 .com.ph External、w:ins 隐藏修订、Times New Roman 局部字体 raw、编号 numId 3、style_resolution raw）②前后 sha256 相同+缺省调用无 artifact_details 键原调用兼容③非 DOCX 具名 unsupported④document_skill_execute 真实工具链透传与缺省兼容⑤readDocxTableMap 嵌套格 {nested:true} 内表内容不入外行映射⑥表格 DP found 区间/ambiguous/13 格 limit/not_found⑦case_document_find 27 命中 max_results=20→returned=20/total_matches=27/truncated=true⑧摘录逐字回切 UTF16 start/end、İ 命中偏移精确、CRLF/多空白规范化命中、检索只读不改字 sha256 前后一致⑨坏 doc_id/坏 case 具名 404 不冒 0、零命中仅在成功读取后、max_results=0 具名 400⑩八阶段分组（金额矛盾+同名异定义归 internal、缺签署方归 completeness）、计数 1/2/2、大缺口 not-ready、textOnly conditional+limitations、干净 ready、sourceRevision 过期口径⑪/review-reports kind 枚举 400、旧 revision 409、冷读+攻击存档独立附件、源文书 revision 不变、列表 sourceRevision 在册、重开内容在⑫装载/禁用/重启用（rig.reopen）后 case_document_find 与路由在册且可查⑬客户端构建产物 data-p04w12-* 标记在册+现真实 loader（__ModuleLoader__）装载 factory id=@juscite/dsh-docs/client+renderToString 渲染出校对/质量审查/对抗评估三按钮（沙箱 DOM stub 只覆盖 apply 注册期）。跑法 `node probes/absorb-run.mjs P04 P04-W12`（worktree 需先 npm run build --prefix runtime；JUSCITE_SKILL_ROOTS 指向 packaging/assets-src/skills，段内自设自还原）。
- **资产基线**：新增 packaging/assets-src/skills/{document-quality-review,judicial-first-impression,opposing-counsel-attack}/{SKILL.md,SOURCE.md,LICENSE.txt} 九件；改动 proofread/{SKILL.md,SOURCE.md} 与 legal_document_formatting/scripts/docx_worker.py 三件。`node packaging/scripts/gen-assets-manifest.mjs gen` 实跑过但不可用——worktree 缺 git 未跟踪件（vendor/anonymizer-runtime、vendor/law-data-subset、office-runtime 部分未跟踪 pyc 等 341 条在册条目的文件不存在），整册 gen 会误删这些合法条目（12297→11956）；沿 P04-W10 先例回退 gen 产物、按基线同格式外科手术更新（替换 3 条改动行+按序插入 9 条新行+计数头 12297→12306 files、1015957835→1015998017 bytes，字节数按 absorb 只读对照的旧文件尺寸增量精确修正）；electron-layer.sha256 零触碰（app-dir 产物 worktree 不存在，gen 在该步崩溃前未写）。整册重刷留收口员在 absorb 侧统一执行。
- **许可义务**：workflow-schema-ref-workflows Apache-2.0（proofread 目录 LICENSE.txt/NOTICE.txt P06-W56 在册，本包仅追加 SKILL.md 两节并同步 SOURCE.md）；mike-workflows MIT（三新目录各含 LICENSE.txt=仓库根 LICENSE 全文+SOURCE.md）；workspace-review-ref AGPL-3.0（upstream/workspace-review-ref/LICENSE.txt=仓库根 LICENSE 全文；document-search.js 为类型擦除复制件+就近修正，登记本档）；stale-rules-ref NONE（无许可文件，不设 LICENSE.txt 不标宽许可，业主自有授权照搬）；research-tools-ref MIT material-review.md 本包 copied=false 只作记录卡线索未复制。`packaging/THIRD-PARTY-NOTICES.md` 生成物不手改。
- **工具/路由面账本（113/c3/115 口径复核，判别记录）**：本包净增 1 工具（workspace case_document_find）与 2 路由（docs /review-reports GET+POST 单注册、workspace /documents/find-in-document）——git stash 判别实测：本包树 pool=259/total=1576，HEAD 树 pool=258/total=1574，delta 恰 +1/+2。probe-113/probe-115/probe-c3-evidence 的 267/1541 全量计数断言在本 worktree 于 HEAD 状态即红（stash 判别：113 HEAD 同 3 FAILED——M1 schedule-links/memory 两插件因缺构建产物（@js-temporal/polyfill、MemOS dist）挂不上，M4 pool=258≠267、M6 total=1574≠1541 属环境红+多包未注账基线红，非本包弄红）；按「改旧断言须主审改口，先升级」纪律本包不改这三处旧断言数字，账本全量校正（补 P04-W09/W10/W11 等欠账+本包 +1/+2）留主审在可全量挂载环境统一处置。

## P12-W07 案件档案与案卷夹：目录骨架·夹模板·归档三态·列表分页·结案案卷（2026-12-17；A0189 主项 + A0501/A0533/N013/M020/U0345/U0348 并入 + A1205 负向；来源=juscite-expert-catalog-ref-261206-v3.0.6 electron-main.mjs（无许可文件 NONE）+ dunning-billing-ref-org ArchiveFileService.java（AGPL-3.0）+ evidence-fmt-ref law-review-local cases.py（MIT）+ case-board closing_materials.rs（PolyForm-Noncommercial-1.0.0）四家综合优化成一套，copied=false 仅引用算法/语义、零逐字节复制；M020 按现账实现未另复制 workspace.js；改过的原文件一律不加文件头来源声明）

### 来源登记（主审集中令：登记集中本档；改过的原文件一律不加文件头来源声明）
- **juscite-expert-catalog-ref-261206-v3.0.6**（无许可文件 NONE＝未授予复制权；业主 2026-12-08 授权综合优化取材，对外发布前授权由业主掌握）：`source/dist/electron-main.mjs:1126-1235`（case-store.ts 段）的 CASE_PUBLIC_DIR/CASE_PRIVATE_DIRS/CASE_PUBLIC_SUBDIRS/CASE_FACTS_FILE/CASE_FACTS_TEMPLATE 与 seedCaseSkeleton/appendCaseLog → `plugins/dsh-engine/cases/case-files.js` 追加段（CASE_DIR_TEMPLATE/FACT_SHEET_TEMPLATE/ensureCaseSkeleton/appendCaseLogEntry）。复制后适配：目录身份改稳定 caseId（cases.caseDir），目录/事实表只缺时建不覆盖，日志改 案件日志.jsonl 按 turnId 文件尾 4KB 幂等追加，不搬 Hermes profiles、不建第二案件库。
- **dunning-billing-ref-org**（AGPL-3.0，只引用算法未复制代码，copied=false）：`ArchiveFileService.java:5984 cloneFolderTemplateRecursive / :6141 applyFolderTemplate` 与 `DocumentFolderTemplate.java` → `plugins/dsh-engine/cases/folders.js`（new，独占）的 cloneCaseFolderTemplate/cloneMissingFolders/applyCaseFolderTemplate。复制后适配：改「按名递归补缺」为「同父下同名唯一」（唯一索引+同名跳过递归），套用/克隆单 SQLite 事务并写 case_folder_applications，重套不重复建夹、不删律师自建夹、不移动已在夹内原件，移动 visited Set 拒自环/后代/跨案并保稳定 folderID，模板保存快照 tree_json，物理镜像仅显式 mirror=1 且 caseRoot 已配置时只读映射不隐式建盘。
- **law-review-local / evidence-fmt-ref**（MIT，只引用状态机语义未复制代码，copied=false）：`app/api/routes/cases.py:129-190` archive_case/restore_case/trash_case/lifecycle_status 语义 → `plugins/dsh-engine/cases/registry.js` 的 archiveCase/restoreCase/trashCase/purgeCase/pageCases 与 `plugins/dsh-engine/cases/workbench.js` 的 /workbench/{archive,trash,restore,purge} 路由。复制后适配：lifecycle=active|archived|trash 与业务 case_status(draft/active/closed/archived) 分开两列体系并同步旧 deleted_at/deleted_from_status 兼容旧回收站；全部经现 mutateCase(expectedRevision) 并 appendAudit；30 天 purge_after 是可配置默认等待期非法律结论；永久清理仅人 confirm:true，四类阻止项（case_status=active、open 节点、evidence 登记、open 利冲行）逐项列出 409 purge_blocked；无任何定时器自动删除。pageCases 参数化 SQL + LIKE 转义 + 稳定 updated_at DESC,id 排序 + 真实 total（U0345/U0348 分页子集，不复制 Java DTO/27 端点/Swagger）。
- **case-board**（PolyForm-Noncommercial-1.0.0，只引用结案材料清单纯口径，copied=false）：`closing_materials.rs` 四类表单仅作 N013 结案案卷字段参考 → `case-files.js` buildCloseCaseArchive 按现账聚合并降级 partial，不搬 Rust/Tauri/SQLx、不从判决日推结案日、不把四张表叫全卷归档。
- **M020 case.yaml**：按现账实现于 `case-files.js`（yamlSafe JSON 双引号标量转义冒号/引号/反引号/换行；已有 case.yaml 或 AGENTS.md 时保护不覆盖改写带时间戳新文件），未另复制 workspace.js；P03-W13 既有 case.yaml/AGENTS.md 首次生成面保留不动。
- **A1205 裁定不做负向**：不搬 Obsidian 宿主/legal-sidecar-ref Vault/25 命令菜单/Canvas/选区 capsule/query v6 gap 报告；验收只作负向断言（客户端源与构建产物无相关标记、P12-W07 新组件无外发/遥测）。

### 本包改动与接线（共享文件按共享序位次；只动点名函数/段落）
- `plugins/dsh-engine/cases/case-files.js`（modify，P10-W54 呈示面保留零改动，文件尾追加 P12-W07 段）：新增导出 CASE_DIR_TEMPLATE/FACT_SHEET_FILE/FACT_SHEET_TEMPLATE/caseStorageDir/ensureCaseSkeleton/seedCaseDirSkeleton/appendCaseLogEntry/yamlSafe/buildCaseYamlText/exportCaseYaml/buildCloseCaseArchive/mountCaseFiles；注册 POST /api/juscite-cases/case-files/{skeleton,log,close-archive,export-yaml} 4 路由（包装同 registry regRoute，caseId 不存在 404；caseRoot 未配置 500 case_files_root_unconfigured 不静默建盘；子读取失败记 partial 继续）。
- `plugins/dsh-engine/cases/folders.js`（new，独占）：case_folders/case_folder_templates/case_folder_applications 三表 + 索引（含 (case_id,parent_id,name) 与同父同名唯一表达式索引）；导出 ensureFolderSchema/folderTree/createCaseFolder/renameCaseFolder/deleteCaseFolder/moveCaseFolder/cloneCaseFolderTemplate/cloneMissingFolders/applyCaseFolderTemplate/saveCaseFolderAsTemplate/listCaseFolderTemplates/createCaseFolderService/mountCaseFolders；注册 GET /folders、POST /folders/{create,rename,move,delete,apply-template}、POST /templates/save-from-case、GET /templates 8 路由，写路由均带 expectedRevision 并经 registry.cases.mutateCase；delete 只删夹行（含后代夹行）并把可选 case_folder_documents/documents 的 parent_id/folder_id 置 NULL 不动原件。
- `plugins/dsh-engine/cases/registry.js`（modify，共享序 P13-W22→P12-W07→P03-W13）：rowToCase 追加 lifecycle/archivedAt/trashedAt/purgeAfter/previousStatus（向后兼容新增字段）；constructor 在 closure_fee/deleted_at 迁移后缺列即 ALTER 五列 lifecycle/archived_at/trashed_at/purge_after/previous_status；softDelete/restore 同步 lifecycle 列保持 P13-W17 旧回收站行为且新增归档三态字段；新增 archiveCase/trashCase/restoreCase/purgeCase/pageCases；mountRegistryFace 给 cases.evidenceStore 注入证据存储引用（purgeCase 阻止项/结案案卷用）。旧 remove/purge/list/search/update 路径不变。
- `plugins/dsh-engine/cases/workbench.js`（modify，共享序 P10-W54→P12-W07→P13-W51）：createCaseWorkbench.list 支持 page/pageSize/lifecycle：无分页参数逐字走旧全量路径；分页且无高级过滤（caseId/day/dueWindow/month/workspaceId/非默认排序）走 cases.pageCases 取 ids 组装返回 {cases,total,page,pageSize}，高级过滤（关注窗/月/日/自定义排序）保持旧内存过滤后切片保 P13-W50 回归；/workbench/cases 路由解析 page/pageSize（非法 400）与 lifecycle（active/archived/trash）并返回 total/page/pageSize（无分页时旧形状不变）；route('/save') 在 isNew=false 且 current.case_status!=='closed' 且 input.case_status==='closed' 时调 caseFiles.buildCloseCaseArchive，失败仅记 result.closeArchiveError 不阻断结案，成功记 result.closeArchive（syncFee 结果合并保留）；新增 /workbench/archive|trash|restore|purge 四路由（lifecycle 三态经 mutateCase，purge 仅 confirm:true）；mountCaseWorkbench 参数加 caseFiles，原 P10-W54 呈示面局部变量改名 presentations 避免遮蔽。
- `plugins/dsh-engine/cases/index.js`（modify，共享序 P07-W01→P12-W07→P02-W16）：import mountCaseFiles/mountCaseFolders；mountRegistryFace 后建 caseFiles=mountCaseFiles(ctx,registry,{evidenceStore}) 并 mountCaseFolders(ctx,registry)；workbench 改 mountCaseWorkbench(ctx,{...registry,caseFiles})，原挂载序列其余不动。
- `plugins/dsh-engine/cases/access.js`（modify，团队模式路由闸补新路径）：route 全局路径加 /templates；新路由 id 取 b.id/b.caseId（workbench 三态+purge、case-files 四路由、folders 写/读、templates/save-from-case），purge 走 delete 动作，其余 edit/view；本地模式行为不变。
- `plugins/dsh-engine/cases/package.json`（modify）：files 在 "registry.js" 后插入 "case-files.js"、"folders.js" 两行，其余不动。
- `plugins/dsh-engine/cases/client/cases-client-source.js`（modify，共享序 P10-W54→P12-W07→P12-W08）：新增 CaseFoldersTree（逻辑树渲染/新建子夹/重命名/移动下拉顶层/删除/套用模板，写操作带 expectedRevision，409 提示刷新）与 CaseArchiveTab（lifecycle 三态显示+归档/移入回收站/恢复/永久清理先探测 409 purge_blocked 列出 blocking 明细再 window.confirm 后 confirm:true；结案案卷区显示 archivePath/partial 与重新生成/导出 case.yaml 两按钮）；CaseApplication 末尾追加「案卷夹」「结案案卷」两页签（不改变既有页签序，nth-child 回归保持）；列表 refresh 带 page&pageSize=20 与可选 q/status/court/our_role/lifecycle=trash，新增上一页/下一页「页 X／共 N 页（M 件）」与回收站开关 checkbox，重置页码避免跨筛选串页。
- `plugins/dsh-engine/cases/client/cases-client.js`（生成物，按 build-dsh-client.mjs 由 source 重建一次；React 保持宿主 external）。
- `probes/absorb-P12.suite.mjs`（modify，只在文件末尾追加 P12-W07 段）：absorbRig({plugins:['cases']}) isolated；覆盖目录骨架/幂等事实表/caseRoot 未配置 500、3 层 6 夹模板（首套 6/再套 0/已有 2 同名+1 自建补 4/克隆后改源案不改旧案/自环后代跨案拒+稳定 folderID/回滚零残留/切案不串树/mirror 只读/delete 不动原件）、日志 turnId 幂等与手改不被重写、A1205 基线（/evidence 登记→按 caseId 列表→detail 聚焦、跨案不串）与负向、归档三态+旧 revision 409+重启一致+29/30/31 天 purge_after+到期无自动删+restore 保数据+purge 阻止项、结案保存生成结案案卷.json（五清单+revision）/重试不建第二主档/partial 降级、case.yaml 时间戳新文件+冒号换行引号解析还原、25 案分页无漏重+搜索状态过滤+回收站开关+dashboard 不含 trash、客户端构建产物标记无外网遥测。

### 许可义务
- juscite-expert-catalog-ref-261206-v3.0.6 NONE：本包综合优化转写（非逐字节复制），无许可文件不标宽许可；对外发布前授权由业主掌握。
- dunning-billing-ref-org AGPL-3.0：本包只引用算法未复制代码（copied=false），不引入 Java 产物；families 目录无新增随包资产无需 LICENSE 复制。
- law-review-local MIT、case-board PolyForm-Noncommercial-1.0.0：只引用语义/纯口径（copied=false），未复制源文件。
- `packaging/THIRD-PARTY-NOTICES.md` 为生成物不手改；本包未新增/修改 packaging/assets-src 资产文件，无需 gen-assets-manifest。

## P13-W06（2026-12-17）用量分析视图（任务占用合一）、模型角色分域、多服务商管理、探针/余额快照、就绪面板与公网抓取防线

- **来源与许可**：research-tools-ref（af35c33d57f2d559584040d1ab7b68596a7ed8c4，0.7.0，AGPL-3.0）`apps/buddy/service/src/web/{NativeWebSearch,webSearchBackends,deepseekNativeSearch,piNativeSearch}.ts` 四件逐字节复制到 `plugins/dsh-engine/workspace/upstream/research-tools-ref/apps/buddy/service/src/web/`，仓根 LICENSE 全文原样存该目录 `LICENSE.txt`（原目录无单独许可），来源与许可登记见该目录 `SOURCE.md`。AGPL-3.0 强著佐权：对外分发或联网提供服务须以同一许可公开相应源码或另获授权，不得标成 MIT 或其他宽许可。原件未改（不加文件头），实际适配实现落在 `plugins/dsh-engine/workspace/web-search.js`。其余记录（A0815/A0807/A1121/A1122/A1123/A0920/A0894/A0445）为语义移植/自研实现，未复制 research-tools-ref 其他源码（record 卡仅作语义依据），改过的原文件一律不加文件头来源声明。
- **A1121 公网抓取防线**：`plugins/dsh-engine/workspace/web-network.mjs`（P13-W10 先建，本包追加统一）新增 `resolvedAddressFetch(url, init, options)` 导出：每跳 `publicWebUrl` 同口径校验 http(s)/无凭据/端口/公网名；DNS A+AAAA 全部地址任一非公网（私网/loopback/169.254/127/IPv6 私网/保留段，含先公网后内网混合应答）→ 建连前具名 `dns_rebind_blocked`；按已批准 IP 直连或经本机显式 HTTP CONNECT 代理（CONNECT 目标=已批准 IP:port，TLS SNI/Host 头用原主机名，不交代理重新解析，仅回环 http 代理）；3xx 逐跳复查/重定向上限 `web_redirect_limit`/跳转 169.254/127/IPv6 私网 `dns_rebind_blocked`；8MiB 有界读体 `web_response_too_large`、超时 `web_timeout`、取消中止；显式本机模型 endpoint/WebDAV 属独立 authority 不经本闸。导出 `readResponseBytes/publicWebUrl/WebError/isPublicWebAddress` 供 web-search.js 复用。
- **A1120 web 搜索路由**：`plugins/dsh-engine/workspace/web-search.js` 追加 `registerWorkspaceWebSearch`（工具 `workspace_web_search`，policy `on-request`）：优先发现现 MCP search（`discoverMcpSearch`，命中转 MCP 不重复抓取），公共后端 Bing/Brave/DDG/Google HTML 解析与 Tavily JSON 适配（`parsePublicSearchHtml`/`searchPublicWeb`，拒跳转壳后 URL 原样可核，失败分空/限流/挑战/结构变更/超时/取消具名），native 后端仅当真实 provider 声明支持（`nativeSupport` + `collectNativeSearchResult`/`validateNativeSearchResult`：result 缺 executed 具名 `WEB_NATIVE_SEARCH_NOT_USED`，模型带 URL 文本不算已检索），源 ≤12 截断明示，摘要标生成概括非原文，费用未知 `cost:null` 不报 0。
- **A1123 用量分析**：`plugins/dsh-engine/workspace/usage-analytics.js`（新）：`aggregateUsage(events,{from,to,timezone})` 按日/模型/任务三维聚合，`sourceEntryId+purpose` 去重，跨 provider 同 modelID 不混账（provider/model），cacheRead 单列不并进 total，无价/未知 usage/部分用量进 `unknownItems`（标原因、无金额字段、绝不算 0），`estimatedTotal` 只累加有价调用并按币种分列，固定注记『以服务商账单为准；取消后已发出的请求仍可能计费』；`readUsageEventsFromStore` 只读现 runtime store 账本（排除 document scope 同 store.usageEvents 筛选）；`taskOccupancy` 并行读各 owner 状态（回合/视频/解析/索引，缺挂载 not_installed + 恢复动作，不写状态）；`mountUsageAnalytics` 挂 `/api/juscite-workspace/usage/{analytics,task-occupancy}`。
- **A0815 元典余额/积分快照（含 A0807 OCR 探针状态同前缀）**：`plugins/dsh-engine/workspace/provider-status.js`（新）：node:sqlite 单库（workspace-data/provider-status/status.db）保存 `provider_status`/历史/回执；`parseYuandianBalance` 解析 structuredContent 双层包装/text JSON/isError/缺 pointBalance/缺 countBalance（unknown 不填 0），整数文本 BigInt；`balanceView` 差额/上升/下降/本地重置；账户指纹隔离不串缓存；断网/isError 保旧值 + `refresh_error`；`monthOverview` 月差额/回执计数/费用无回执 `UNKNOWN`（余额变化不归因消费）；`mountProviderStatus` 挂 `/api/juscite-workspace/provider-status/{cached,refresh,month}`，refresh 经现 GET `/v1/runtime/mcp/catalog` 找 `yuandian_get_user_balance` + POST `/v1/runtime/mcp/call`（无 thread 时建/复用仅服务状态线程，无 LLM 回合/案件正文；缺工具具名 503 不假成功）。`mountOcrStatus` 把 OCR 探针缓存并入 `/provider-status/ocr*`。
- **A0807 OCR 探针**：`plugins/dsh-engine/workspace/material-ocr.js` 追加 `verifyOcrProvider`/`probeMinerU`/`probePaddleVl`/`createOcrProbes`：固定 bogus job id 的 GET 探针（无 body、不带案件数据，仅点击触发）；裁决 200/404 须匹配『任务不存在』业务码/结构才 `authenticated`，401/403 `auth_denied`，500/HTML/超时/未知码 `unknown` 不绿；缓存指纹含 key+endpoint+disabled+config，变化即失效；模型清单不 DECLARE 生成质量/strict 支持。
- **A1122 多服务商与模型目录**：`runtime/src/server/model-face.ts` 扩 `ModelCatalog`（可选 `providers` 按 providerID 分组，能力声明 vision/structured/thinking 随条目携带，未知能力不可用；`resolveProviderSelection`/`capabilitiesForModel`；旧 primary/pro/flash 与 profile::model 语义不变）；`runtime/src/delegate/pi-delegate.ts` 同一 `ensureModels` 注册实际多 provider（独立 endpoint/`apiKeyEnv` 凭据、能力声明驱动 reasoning/thinkingLevelMap/图像输入），按本次选项 `getModel(providerID, modelID)`，禁用 provider 只阻该 provider；`plugins/dsh-engine/workspace/index.js` 追加 `/api/juscite-workspace/providers`（add/rename/enable/disable/modelEnable/modelDisable/default/sync/manual/capabilities/source-ack/restore 映射 settings-book providers 记录 + workspace provider-model-config.json；sync 不覆盖 manual 手改参数；不含登录/取消/登出与挑战文本，P14-W51 独占）；`workspace-client.js` 服务商区同步只列管理与模型启停。
- **A0920 模型角色分域与思考档位**：`runtime/src/contract/types.ts` 增 `TurnThinkingLevel` 与 `TurnRecord.thinkingLevel`；`runtime/src/delegate/turn-manager.ts` 门校验闭集（非法 400）、随 user_message item 持久化（排队/重放还原）、每回合透传 delegate；`runtime/src/delegate/pi-delegate.ts` 每回合开始先复位 `agent.state.thinkingLevel='off'` 再按显式档位设置，仅模型声明支持时传 SDK reasoning，不支持具名 `thinking_unsupported`（发请求前拒绝）；`plugins/dsh-engine/workspace/index.js` 追加 `/api/juscite-workspace/model-roles`（GET/写 POST，control-plane G2 闭集无 PUT；存 `${dataDir}/workspace-data/model-roles.json` 只存 modelId/thinkingLevel 不存 key）；客户端 Profile 加模型角色区。注：shared `runtime/src/server/http-server.ts` 不由本包写（共享表未列），HTTP body→thinkingLevel 转发未接，回合内 API/TurnManager 路径已验。
- **A0894 就绪面板 + A0445 用量配额**：`plugins/dsh-engine/docs/tools.js` 末尾追加 `documentSkillEnvironment()`（复用现 documentSkillRoot/findPython 与既有 worker 脚本路径：解释器/脚本存在性/解析能力；缺件 unavailable+missing+recovery；不运行识别任务不宣称模型质量）；`plugins/dsh-engine/docs/index.js` 追加只读 `GET /api/juscite-docs/environment`；`plugins/dsh-engine/workspace/index.js` 追加 `GET /api/juscite-workspace/readiness`（docs /environment、knowledge status、law-library 只读目录检查不调会写锚点的 /mirror、video environment 未挂载=not_installed、model；缺能力只降级对应项 + owner + 恢复动作，整体 degraded 其余可用；未配置模型不算整站未就绪）与 `GET /api/juscite-workspace/usage/summary`（docs 模板/原件/派生字节 + cases 邮件发送成功/部分/unknown 计数，缺 owner `UNKNOWN` 非 0，不扫正文，默认不引入购买配额）；`composeReadiness` 位于 usage-analytics.js。客户端 `plugins/dsh-engine/workspace/client/workspace-client.js` Profile 页追加用量（趋势/Top 任务/任务占用/估算合计与未计入分列/固定账单口径说明/无金额硬停）、模型角色、服务商管理、服务状态、用量配额五区，并由 `node packaging/scripts/build-dsh-client.mjs plugins/dsh-engine/workspace/client/workspace-client.js @juscite/dsh-workspace/client plugins/dsh-engine/workspace/client/index.js` 重建 `client/index.js`。
- **验证现状**：合成探针断言在 `probes/absorb-P13.suite.mjs` 末尾 `section('P13-W06', …)`（absorbRig 隔离、finally close + 合成 HTTP/HTTPS(CONNECT/TLS-SNI)/provider/OCR/MCP 桩）；`npm --prefix runtime run typecheck/build` 通过；Electron/EXE 端到端、真实元典 MCP 账户、真实 OCR 服务商端点、真实公网搜索/代理、真实模型端点按六节回传记 NOT_RUN；未新增 packaging/assets-src 资产文件，无需重生成 assets manifest；`packaging/THIRD-PARTY-NOTICES.md` 为生成物未手改。

## P13-W110（2026-12-17）提供商凭据与模型目录显示、MCP 预设暴露显示、Exa/Firecrawl 条件注册（K0070 主项＋K0392 并入差异＋K0038/K0061/K0118/K0312/K0314/K0332/K0358 随包验收）

- **来源与许可**：本包为 modify_existing 与新建插件文件，自有实现，零外部源码逐字节复制（copied=false）。施工单许可证表所引 research-tools-ref（AGPL-3.0）apps/buddy/service/src/providers/{AuthInteractionService,HostCredentialStore,createBuiltinProviderInstance}.ts 属 runtime 凭据/OAuth 面语义参照，已由前包（P14-W51/P13-W02 的 runtime/src/credentials 与 Pi 装配）独立实现并在前节登记；本包不复制、不改其中任何文件，不新增第三方资产、不设 LICENSE.txt、不标宽许可，改过的原文件一律不加文件头来源声明。
- **plugins/dsh-engine/workspace/network-research.js（new，独占文件）**：registerNetworkResearchTools(ctx, { guardedFetch, keychain, sanitize }) 先读现每插件 keychain（exa.apiKey / firecrawl.apiKey，读取失败视为缺 Key 不注册）；只有 Exa Key 时注册 exa_search（POST /search，body {query,numResults,startPublishedDate?}，x-api-key）、exa_contents（POST /contents，{ids}）、exa_similar（POST /similar，{url,numResults?}，上游结果逐字段透传含出处链接）；只有 Firecrawl Key 时注册 firecrawl_search（POST /v1/search，Bearer）、firecrawl_scrape（POST /v1/scrape；响应 processing/pending/queued 时按 jobId 轮询 GET /v1/scrape/:id，循环每步核对 exec.signal.aborted，取消返回 status:cancelled 且不再发后续请求）。全部外呼只经注入的 P13-W10 guardedFetch；本地有界读响应限 2MiB（超限具名 response_too_large）；鉴权头只从闭包 Key 值取，不写入结果/错误/日志；查询词外发前调 sanitize()（失败不发送）。端点默认 Exa https://api.exa.ai、Firecrawl https://api.firecrawl.dev，可用 JUSCITE_EXA_API_BASE / JUSCITE_FIRECRAWL_API_BASE 覆盖（合成 facet 测试或显式配置）。错误结果统一 {error, error_code, provider, untrusted:true}，取消 {status:cancelled, provider, error_code:cancelled}。
- **plugins/dsh-engine/workspace/index.js（modify，共享文件按共享序 P13-W110 位次；只动 apply() 与 import 区）**：apply 改 async（host 挂载期 await，PIT #76 既有支持）；import 区加 registerNetworkResearchTools；mountPrivacyControlRoutes 返回值补收 service；registerVideo 装配后 await registerNetworkResearchTools(ctx, { guardedFetch, keychain: ctx.keychain, sanitize: sanitizeOutboundQuery })——sanitize 经现联网隐私保护闸 /v1/juscite.airplane.gate/state（enabled=false 原样传；开启或状态不可读时走现 privacy-control preflight 的 sanitizeTexts 脱敏，失败抛错不外发）。无 Key 不注册工具、不新增路由；受控工具清单（P13-W12）按已登记工具动态生成，无需改清单代码。
- **plugins/dsh-engine/workspace/package.json（modify，非共享，必要接线）**：files 追加 network-research.js（否则打包缺件）。
- **shell-source/src/renderer/src/components/settings-section-mcp.tsx（modify，共享文件按共享序 P13-W110 位次；只加只读显示，不改连接/保存逻辑）**：导出 normalizeMcpStatusSource / mcpExposureState（未配置/已配置未连/已连接/有权返回 四态；缺状态记录或字段缺失=未请求，不假报）；McpSettingsSection 读 ctx.mcpStatus（缺则一次 GET /v1/mcp/servers/status，失败保持未请求）；presets 每卡头部 h2 与 p 之间加四态徽标、右上角「来源：内置预设」小字；自定义已添加连接同样加四态徽标；connection 能力区追加「暴露方式 · …」显示工具目录 exposure 字段（缺省未请求）。
- **shell-source/src/renderer/src/components/settings-section-model.tsx（modify，共享文件按共享序 P13-W110 位次；只加目录状态行与徽标）**：导出 MODEL_CATALOG_STALE_MS/formatCatalogTime/normalizeModelCatalog/modelCatalogStatusLine；ModelSettingsSection 挂载时 GET /v1/juscite.settings.book/catalog（tolerant 解析 updatedAt/customCount），模型列表区头部显示「上次刷新 <时间> · 自定义模型 N 个」，>24h 显示「目录陈旧，上次刷新 <时间>」；新增「刷新目录」按钮调现 test() 刷新动作并重读目录状态，失败保留上次快照/列表并保留陈旧标记；自定义模型（本机保存清单中不在本次实测清单的条目）以「（自定义）」标注；test() 成功清单与本机已存模型取并集（刷新不清空用户自定义模型）。
- **probes/absorb-P13.suite.mjs（modify，共享文件按共享序 P13-W110 位次；只追加本包段）**：section(P13-W110, …) 追加于文件末尾，absorbRig 隔离 + finally close；合成 keychain/端点覆盖四态徽标、缺 Key 不注册/重启再启、exa_similar 逐字段透传、2MiB 限、取消断流、隐私脱敏、诊断无明文 Key、secure-store/M024、目录行陈旧与刷新失败保上次。

## P07-W13（2026-12-17）工作台会话与检索：会话队列/任务历史、草稿线索（默认关）、多引擎联网搜索与页族回归

- **来源与许可**：research-tools-ref（af35c33d57f2d559584040d1ab7b68596a7ed8c4，0.7.0，AGPL-3.0）四件原件已由 P13-W06 逐字节复制在 `plugins/dsh-engine/workspace/upstream/research-tools-ref/apps/buddy/service/src/web/`（LICENSE.txt/SOURCE.md 原样保留；本包不改原件）。本包 `plugins/dsh-engine/workspace/web-search.mjs`（new）是把四件原件的后端/collector 逻辑机械转 JS 的运行面（NativeSearchResultCollector、DeepSeekSearchCollector、nativeWebSearch、buildNativeSearchRequest、piNativeSearch、deepSeekSearchPayload、publicWebSearch/tavilySearch），沿用 AGPL-3.0 义务，不得标成 MIT 或其他宽许可。词级素材 law-review-local（MIT）context.py 的 ContextPolicy/valid_memory_clues/render_memory/memory_meta/prepare_memory_clues 五段闭包机械转 JS 进 review-context.js（语义移植，未复制源文件）。改过的原文件一律不加文件头来源声明。
- **plugins/dsh-engine/workspace/review-context.js（modify，共享序 P07-W13 位）**：追加 contextPolicy/contextPolicyDict/sanitizeClue/validMemoryClues/renderMemory/memoryMeta/prepareMemoryClues（默认 memoryEnabled=false；至多 3 条、每条 ≤2000 字符、合计 ≤6000；三重校验 sourceRun 完成、同案会话存在、所引当前材料页仍存在 + trust 结构校验标志；排除 reason 逐项保留 item_budget/trust_marker_missing/source_run_missing/source_run_invalid/source_conversation_deleted/source_citation_missing/source_citation_invalid/source_pages_deleted/empty_content/char_budget；移除历史[资料N]编号并标非证据/待核方向；不把 run.completed/validated 当律师确认；recall_failed 不阻原件问答）。
- **plugins/dsh-engine/workspace/research-record.js（modify，共享序 P07-W13 位）**：createResearchRecordStore 追加草稿线索索引存取（readMemoryClues/saveMemoryClues/setMemoryClueSwitch/memoryClueSwitchState/readMemoryClueSwitch，落 <dataDir>/workspace-data/legal-research/memory-clues/<sha256(caseId)>.json；每条白名单字段 id/content/trust/sourceRun/reportDocId/paragraphRef/validation/curation，不复制原材料/FID 正文、不建第二记忆库；开关默认 disabled）与搜索证据记录 appendSearchRecord/listSearchRecords（search_executed 字段，untrusted/notLegalAuthority 标记）。
- **plugins/dsh-engine/workspace/research.js（modify，共享序 P07-W13 位）**：startMaterialQuestion 追加草稿线索开关读取与注入（默认零注入；仅显式开启且通过三重校验才进入 prompt 的 memoryClues 字段；run.memoryClues 落 meta（items/excluded/reason/isolation），不保存线索全文；本轮引用仍回原件 contexts 定位）；同步仅选材料回合 memoryPolicy:'none'（material-question、startLawReview critic、strictMaterialsOnly agent run）；追加 memoryClueSwitchState/setMemoryClueSwitch/saveMemoryClues/listMemoryClues/recordSearchEvent/listTaskHistory/getTaskHistory（任务历史读现 runs 目录，同 taskId 返回所选问题与 manifest 原件版本，未知状态/缺正文保留缺口，不建第二会话库）。
- **plugins/dsh-engine/workspace/research/pi-adapter.js（modify）**：completeTurn 透传 memoryPolicy（P10-W04 runtime 回合闭集校验 none；原未透传导致严格回合 memoryPolicy 丢失）。
- **plugins/dsh-engine/workspace/sessions.js（modify，共享序 P07-W13 位）**：新增 pending_messages 表与 enqueueMessage/sendMessage/resumeQueue/listQueue/threadTurnState：停止/失败/进行中期间新消息只入队不发送（accepted 仅代表入队、read:false、statusLabel『已入队待续跑』）；用户明确续跑才按 FIFO 消费；同 clientRequestId 幂等不双发；消息走同一 turn 队列不造第二队列。session_links/引用快照/归档标记/草稿继续由 session-library.js 现表承载（thread/items 为正文权威，不复制聊天正文库）。
- **plugins/dsh-engine/workspace/composer-refine.js（modify）**：新增 /api/juscite-workspace/sessions/queue（GET 列表；POST action send/enqueue/list/resume）经 loopback 调现 runtime /v1/threads/:id/turns（clientRequestId 透传）。session-library.js 清理时同删 pending_messages。
- **plugins/dsh-engine/workspace/web-search.mjs（new，独占）**：workspaceWebSearch(input,deps)/availableWebSearchEngines(deps) 及四件原件移植（见来源节）；引擎可用性按真实配置显示（bing/brave/duckduckgo/google 无 Key、tavily 需现 keychain websearch.tavily.api_key 或 config.tavilyApiKey、native 仅真实 provider 声明、mcp 发现现目录）；无 Key(not_configured)/429(rate_limited)/空结果(empty:true)/未执行(executed:false,searched:false) 均具名；摘要标 summaryIsGenerated；scope 标公开网页/不可信/notLegalAuthority；search_executed 记录经 deps.recordSearch 落 owner。
- **plugins/dsh-engine/workspace/index.js（modify，共享序 P07-W13 位；只动 apply 与 import 区）**：import 改从 web-search.mjs 取 workspaceWebSearch/availableWebSearchEngines；apply 内替换旧 registerWorkspaceWebSearch 调用为 webSearchDeps + 路由 GET/POST /api/juscite-workspace/websearch（引擎列表/执行）+ ctx.tools.register(defineTool workspace_web_search，policy on-request，参数 query/backend/count，执行走 workspaceWebSearch，search 记录写 researchService.recordSearchEvent)；追加 GET/POST /research/memory-clues（写显式开关状态/可选 clues 索引；GET 读状态；默认 disabled）与 GET /research/tasks（任务历史列表/按 taskId 详情）。
- **plugins/dsh-engine/workspace/client/workspace-client.js（modify，共享序 P07-W13 位）**：追加并导出 taskHistoryView/sessionActivityView/searchEnginesView/searchDisplay 与三个面板 WorkspaceTaskHistoryPanel（K0020 任务历史列表点开按 taskId 恢复问题与原件版本、进行中状态卡、未知状态/缺正文显示『状态未知/正文缺口』不当完成）、SessionActivityPanel（K0303 按时间显示生成/实际保存/导出回执与 DOCS 版本，失败标失败不当成果；待发消息显示『已入队待续跑』并可续跑队列）、WorkspaceSearchPanel（K0114 显示真实可用引擎配置、执行引擎/来源/范围说明、未执行不宣称已搜、空结果/无Key/429 具名、生成摘要标非原文）；挂载进工作台首页 HomePage（MaterialSearch 后）。
- **plugins/dsh-engine/workspace/package.json（modify）**：files 追加 web-search.mjs。
- **插件客户端构建**：node packaging/scripts/build-dsh-client.mjs plugins/dsh-engine/workspace/client/workspace-client.js @juscite/dsh-workspace/client plugins/dsh-engine/workspace/client/index.js 重建产物（一次构建）。
- **验证现状**：合成探针追加 probes/absorb-P07.suite.mjs 末尾 section('P07-W13', …)（absorbRig 隔离 + finally close；合成线索/搜索配置/会话/五页面断言）；真实公网搜索/真实模型/真实密钥/Electron-EXE 端到端按六节回传 NOT_RUN；未新增 packaging/assets-src 资产文件，无需重生成 assets manifest；packaging/THIRD-PARTY-NOTICES.md 为生成物未手改。


## P09-W05（2026-12-18）呈报件与演示文档（A4 简表生成导出＋PPTX/XLSX 打开编辑＋PPTX 方法技能）

- **来源与许可**：`packaging/assets-src/skills/viz-ref-chronicle-master` 原件来源 new-litigation-visualization 3.1.0（viz-ref，AGPL-3.0-only，PREP-02 整目录搬入，LICENSE.txt 原样在档）；本包按 A0414/A0792 对其 scripts 薄改（build_brief.py/export_brief.py/pipeline.py 与 tests/brief_checks.py），逐文件改动见同目录 `SOURCE.md` 的 P09-W05 节，原权利声明未改、按集中令不加文件头。research-tools-ref（Apache-2.0）plugins/office-pptx/extension.json 与 office-pptx/office-xlsx 的 view.js 只作行为差异参照（copied=false，未复制源码/资产）；cn-legal-ref pptx/SKILL.md 为专有许可，只作方法参照并改写为本机流程（copied=false，未复制原文）；GenOffice 仅保留备选指针未安装。`packaging/THIRD-PARTY-NOTICES.md` 为生成物不手改；本包修改既有资产文件后已跑 `node packaging/scripts/gen-assets-manifest.mjs gen` 刷新 `packaging/hashes/assets.sha256` 基线，未新增随包资产文件。
- **packaging/assets-src/skills/viz-ref-chronicle-master/scripts/build_brief.py**（modify）：`Row._brief` 改完整原文句（删除 HARD_MAX 半截与逗号伪完整；方向词保留整段）；`split_tall_rows` 句读续页；`footer_index` 页脚来源索引+读图转写限制；`build()` 产出 `简表核对清单.json`（omitted/unverified_image_transcriptions/sources/footer）。
- **packaging/assets-src/skills/viz-ref-chronicle-master/scripts/export_brief.py**（modify）：`export` 逐格式状态隔离、pick_font/单页异常不中止、字体替换清单（原族→实际族）、pypdf 仅多页合并依赖；`--formats`/`--json` 可选参数。
- **packaging/assets-src/skills/viz-ref-chronicle-master/scripts/pipeline.py**（modify）：step 6 自检按请求格式实际产物隔离。
- **packaging/assets-src/skills/viz-ref-chronicle-master/tests/brief_checks.py**（modify）：T1 同步完整句契约。
- **plugins/dsh-engine/docs/docx.js**（modify，共享序 P10-W08→P09-W05）：同二进制 CAS 扩 xlsx/pptx——`officeFormatOf`/`validateOfficeContainer`（ZIP 头+`[Content_Types].xml` 含 spreadsheetml/presentationml 且含主部件声明 `/xl/workbook.xml` 或 `/ppt/presentation.xml`，防含图表 PPTX 的 spreadsheetml 子部件误放行）/`extractOfficePlainText`（xlsx 读 sharedStrings，缺失时读 worksheet inlineStr；pptx 按 presentation.xml sldIdLst 关系顺序读 `<a:t>`）；import 接受 xlsx/pptx 并按格式存 `.xlsx/.pptx`；save 收二进制先校容器与 expectedFormat 再写同主档、409 保留；open 按格式回 MIME/版本化下载名；docx_read/docx_edit/decide/tracked-changes/sections 对非 DOCX 具名 415（XLSX/PPTX 不被 docx 工具打开）。
- **plugins/dsh-engine/docs/tools.js**（modify，共享序 P13-W06→P09-W05）：`registerDocTools` 增第 4 参 briefFace，注册 `brief_build`/`brief_export` 两工具（经 index.js 同一实现执行 viz-ref 白名单脚本，入参带 exec.signal 取消、timeoutMs 上限 600000 超时具名且不落档）。
- **plugins/dsh-engine/docs/index.js**（modify，共享序 P13-W06→P09-W05）：新增 `briefBuild`/`briefExport`/`briefCanvasPng`/`briefRegisterExportFiles` 与路由 POST `/brief/build`、POST `/brief/export`、GET|HEAD `/brief/artifacts`；事实只读 cases facts/export 快照（选 fids/issues，生成 claimId=claim:<fid>）；产物落 `docs.exportRoot()/brief/<buildId>/` 并登记 docs 同库 CAS（source_of=brief:<buildId>:<format>，无第二存储）；PDF 缺 cairosvg 只该格式 unavailable 并具名，PNG 经 `@napi-rs/canvas`（Canvas）真出并报告字族映射，Word 走现 build_docx.js/postprocess_docx.py 出五列全文表并标样式差异；取消/超时清理未落档。
- **plugins/dsh-engine/docs/client/docs-client.js**（modify，共享序 P05-W05→P09-W05）：`createDocxEditor` 按 fileType 分 word/cell/slide（open-buffer fileName/MIME/fileType；xlsx/pptx 默认保存 targetExt XLSX/PPTX；非 Word 不跑 Word 修订轮询）；save 前 ZIP 头校验+expectedFormat，revision 冲突 409；`freezeSelection` 冻结 docx 选区/xlsx sheet+range/pptx slide+object+text+sourceRevision，`freezeSelectionAndAttach` 经 onAskAgent 发同聊天附件/locator，`verifyFrozenLocator` 回跳核对；编辑器不可用显示只读回退提示不假成功；工具栏增「PPTX 方法」入口与「冻结选区并发送」，上传/选择支持 xlsx/pptx；`client/index.js` 由 build-dsh-client.mjs 重建一次。
- **plugins/dsh-engine/viz/client-source.js**（modify，共享序 PREP-01→P09-W05）：VizPage 增 jv-tabs「呈报简表」按钮与 nlvTab 状态，新增 BriefSection（读 cases facts/export 事实快照、自生成 claimId、勾选事实与争点分组、POST brief/build 回显遗漏清单/未核图转录限制/来源索引、导出显示逐格式状态与字体替换、SVG/PNG 内嵌预览与认证 Blob 下载、完整 JSON 可展开）；`viz/client.js` 由 build-dsh-client.mjs 重建一次。
- **packaging/assets-src/skills/legal_document_formatting/SKILL.md**（modify，共享序 P06-W52→P09-W05）：末尾追加「PPTX 方法」节（open-kimi-ppt 新建/document_skill_execute pptx inspect|replace/OnlyOffice slide 编辑；按 presentation.xml 关系顺序出缩略图、隐藏页与备注；模板保留与逐页真实渲染检查；不人为改一处刷检查/不加审美硬门禁）；既有 docx 引擎说明未改。
- **说明（现场与施工单差异）**：施工单称 `plugins/dsh-engine/docs/upstream/viz/chronicle-docx.cjs` 由 P02-W08 先建并据以追加；现场该文件不存在——P02-W08 回传与 PROVENANCE 载明其按主审改口不建副本、执行复用 runChronicleScript 白名单桥。本包沿用同一改口：不新建重复生成器、不把不存在路径写入 docs/package.json files；简表 Word 相（五列全文表）经现 build_docx.js/postprocess_docx.py 白名单桥执行（A0100/A0792 对接口径留集成验收核对）。
- **验证现状**：合成探针追加 `probes/absorb-P09.suite.mjs` 末尾 section('P09-W05', …)（absorbRig 隔离 + finally close；Python 布局/字体/续页/方向词、路由 build/export/artifacts、xlsx/pptx CAS 与 409、超时/取消、Canvas PNG、客户端构建产物与 ui）。真实 Electron/EXE 端到端、真实 OnlyOffice cell/slide 交互、真实 CairoSVG PDF、真实模型/账户按六节回传 NOT_RUN。

## P06-W01 多文档矩阵审查：ContextGem 抽取编排＋模型回退链＋结构化输出通道（2026-12-18）

- **来源与许可**：contextgem 1.7.0（Apache-2.0，20261206_克隆）。本包仅取 `internal/base/models.py`（140–254、443–575、642–816、889–1080、1150–1271、1819–2112、3225–3964、4102–4143、4519–4681）、`internal/base/llms.py`（1220–1277）、`internal/utils.py`（1107–1419、1651–1668）、`internal/llm_output_structs/{strict_structured_output.py 全 260 行,aspect_structs.py 22–116,concept_structs.py 1–141}`、`internal/prompts/{extract_aspect_items.j2 308 行,extract_concept_items.j2 496 行}`；复制件与改件按 Apache-2.0 保持，不标 MIT；`upstream/contextgem/LICENSE.txt` 原样保留，不搬 LiteLLM/ChatSession/asyncio 调度/OpenAI 客户端。
- **plugins/dsh-engine/docs/upstream/contextgem/extraction.js（new）**：复制适配为 ESM 导出 `extractAll`/`extractAspectsFromDocument`/`extractConceptsFromAspect`/`extractConceptsFromDocument`/`prepareMessageKwargs`/`groupInstancesByFields`/`planExtractionSteps`/`PartialExtraction`；保留 aspects→已成功 aspect 概念→文档概念顺序、失败依赖跳过、`groupInstancesByFields` 原分组顺序、max_paragraphs/max_images 分片、局部 ID 只属当前 chunk；类方法改普通函数 + deps 注入（模型调用/重试/持久步骤归 matrix.js），不含任何 LLM 客户端/重试中间件。
- **plugins/dsh-engine/docs/upstream/contextgem/extraction-output.js（new）**：复制适配 `strict_structured_output.py` 的 strict schema 组合/$defs/identifier enum/根答案 items 包装与解包，`utils.py` 1107–1419 的 thinking 剥除/JSON 解析/严格位置 ID/不含输入值的错误描述，`aspect_structs.py`/`concept_structs.py` 动态输出结构与 labels 值模型；Pydantic 边界改已装 `@earendil-works/pi-schema` 1.7.0 `compile()` 校验（无 coerce，不自研校验器）；导出 `buildStrictExtractionResponseFormat`/`validateExtractionOutput`/`unwrapStrictResponse`/`parseExtractionText`/`mapRefsToLocalIds`（`parseExtractionJson` 同实现别名）；公开错误仅错误码+字段路径+关健字，不含模型原文/文档值。
- **plugins/dsh-engine/docs/upstream/contextgem/extraction-prompts.js（modify，P02-W51 先建之后本包追加）**：追加 `aspectItemsPrompt`/`conceptItemsPrompt`（与 `renderAspectPrompt`/`renderConceptPrompt` 同实现别名），把 `extract_aspect_items.j2`/`extract_concept_items.j2` 的 Jinja 条件分支薄转 JS 条件拼接、占位改参数替换；私有推理分支（`<private_reasoning>`/supports_reasoning）不输出；原 P02-W51 的 output_language 规范化/语言指令零改动。
- **plugins/dsh-engine/docs/matrix.js（modify，P03-W06 先建之后本包追加）**：头部逐字符照抄 DOCS-MATRIX-FALLBACK-01 fixed_contract.sql 三表 DDL（doc_matrix_runs/steps/attempts）+ P03 旧 doc_matrix_runs 列以 ALTER 共存；追加 `validateModelChain`（目录精确 ID、role 可打印≤64、主 false/备 true、禁止嵌套 fallback、备用同 role/outputLanguage/systemMessage/strictStructuredOutput/tools/toolChoice/parallelToolCalls、decision 未就绪拒）、`resolveModelCatalog`/`catalogModelIds`、`pickLane`、`createRun`/`startRun`/`cancelRun`/`retryStep`/`runStep`/`callTextJson`/`callRealTurn`/`interruptStepTurn`：text_json 无工具走 ctx.modelText.complete（responseSchema strict+allowSchemaFallback）；图像 chunk 或非空 tools 走真实 Pi /v1/threads 回合（thread/turn 立即落 attempt、clientRequestId=step.id:attemptNo、取消 interrupt(discard:false,reason:'user-stop')）；每模型按 failedRequestRetries/invalidDataRetries 重试，取消/权限拒绝/模型不存在/参数不兼容/未知结果不切备用；length 截断不原参重发；本地 parse/schema/位置校验通过才写 completed+json_validate（native_schema 且通过才 strict，json_text 不标 strict）；重启 running→interrupted 并查已存 thread/turn 真实回合，text_json 在途不假 completed；成功 step 跨回退/重启不重发；追加 `/matrix/runs`（GET/HEAD/POST）、`/matrix/runs/item`、`/matrix/runs/cancel`、`/matrix/steps/retry` 路由与 `matrix_extract_run`/`matrix_extract_status` 工具注册；P03-W06 既有 run/latest/confirm/mountMatrix 保持。
- **plugins/dsh-engine/docs/index.js（modify，共享文件按共享序 P06-W01 位次）**：matrix service 构造增传 `http: businessRequest` 与 `modelCatalog: () => resolveModelCatalog(process.env)`；挂载 `mountMatrixRuns` 与 `registerMatrixTools`；其余既有路由/工具零改动。
- **plugins/dsh-engine/docs/package.json（modify，共享文件）**：files 追加 `upstream/contextgem`、`upstream/contextgem/extraction.js`、`upstream/contextgem/extraction-output.js`（`matrix.js` 已在列，`@earendil-works/pi-schema` 1.7.0 已在 dependencies）。
- **plugins/dsh-engine/docs/client/docs-client.js（modify，共享文件 P06-W01 位次）**：追加并导出 `MatrixPage`/`renderRunSteps`/`renderAttempt`/`matrixStepStrict`，并在 DocsPage 侧栏挂载 MatrixPage；列出列组/模型链/steps/attempts（model_id/kind/transport/usage/error_code）、结果来源 text_json/real_turn、覆盖/refs/未核法；native_schema 且本地校验通过才标 strict，json_text 一律不标 strict；启动/停止/只重试失败段按钮调 `/api/juscite-docs/matrix/*`；构建产物 `client/index.js` 同构建重新生成。
- **probes/absorb-P06.suite.mjs（modify，共享文件；只追加本包 section）**：末尾追加 `section('P06-W01', …)`（absorbRig 隔离 + finally close，假 complete/假 /v1/threads 传输；固定向量 A,B,B,C、text_json 不建 thread、图像真实 turn+interrupt(discard:false)、B 阶段取消保留已答、坏输出零接纳+不 coerce+不回显哨兵、空空格 invalid 重试、有效 [] 已处理 0 项、重启 interrupted 可 retry、配置错误具名拒、工具注册、strict 标记边界、真实 boot 链装载/禁用/重启用）。
- **probes/probe-113-calc-toolface.mjs / probe-115-viz-export.mjs / probe-c3-evidence.mjs（modify，路由/工具面口径复核）**：按本包增量更新 docs 工具 +2（matrix_extract_run/matrix_extract_status）与路由 +4（/matrix/runs、/matrix/runs/item、/matrix/runs/cancel、/matrix/steps/retry）并逐名核方法；既有工作树因 absorb 未入库插件产物（memory/upstream/MemOS/dist、schedule-links vendor node_modules）仅挂载 12/14 插件且含后批包路由漂移，留基线红记录（非本包回归）。
- **验证现状**：`node probes/absorb-run.mjs P06 P06-W01` → PASS 1/1；`node --check plugins/dsh-engine/docs/matrix.js` 等四文件通过；docs 客户端构建成功；真实模型/真实 OAuth/真实图片能力/Electron·EXE 端到端 NOT_RUN/UNKNOWN。


## P06-W02 表格审查矩阵基座：审查 CRUD、稳定行源与列驱动机制（2026-12-18）

- **来源与许可**：mike（MIT，20261206_克隆）`backend/src/modules/tabular/{tabular.reviews.ts,tabular.rows.ts}` 的 row_sources 稳定行算法与 reviews/rows/cells 三层语义、`backend/schema.sql:2894–3288` tabular 表块（去 user_id/org_id/email 多租户列）；workspace-review-ref（AGPL-3.0，仅取 `backend/src/routes/tabular.ts:386-520` PATCH 同列索引旧格保留/仅 prompt 变化不失效语义，未逐字节复制源码，非事务缺陷由本包 SAVEPOINT 短事务修正）；workflow-schema-ref-workflows（Apache-2.0）`workflow-schema/{table-columns.schema.yaml,validate-workflows.py:218-260}` 列校验循环与 `tabular-review-workflows/commercial-agreement-tabular-review/table-columns.yaml` 18 列原件；mike-workflows（MIT）`tabular-review-workflows/nda-tabular-review/table-columns.yaml` 9 列原件；legal-work-methods-ref（Apache-2.0）`corporate-legal/skills/tabular-review/references/ma-diligence-columns.md` 21 标准列+6 快速列转换件（不复制 SKILL/excel 原文）。原件与仓库根 LICENSE/NOTICE 原样保留为各资产目录 `LICENSE.txt`/`NOTICE.txt` 与 `SOURCE.md`；不标宽许可；`packaging/THIRD-PARTY-NOTICES.md` 生成物不手改。改过的原文件一律不加文件头来源声明。
- **plugins/dsh-engine/docs/upstream/mike-workflows/nda-tabular-review/（new）**：`table-columns.yaml` 整文件逐字节复制（9 列，sha256 d2200347b5d8aaccdb5ec3c433416ac39aa6d47f7f667829c6b3e1b128fde28b）；`table-columns.json` 为同 YAML 机械预编译（无新 YAML 解析器依赖，运行时静态 import）；`SOURCE.md`/`LICENSE.txt`（mike-workflows 根 LICENSE 原文）。
- **plugins/dsh-engine/docs/upstream/workflow-schema-ref-workflows/commercial-agreement-tabular-review/（new）**：`table-columns.yaml` 整文件逐字节复制（18 列，sha256 1f035c292e3202e69cbc026fd04d312a766e0b8a30e32d54b1247eeaf56b7c0a）；`table-columns.json` 同 YAML 机械预编译；`SOURCE.md`/`LICENSE.txt`/`NOTICE.txt`。
- **plugins/dsh-engine/docs/upstream/workflow-schema-ref-workflows/workflow-schema/（new）**：`table-columns.schema.yaml` 整文件逐字节复制（sha256 e303b5d28c98377e4a5f7a767dfb3bb6c7e71aa993ed3873aa2607f4805e2128）；`SOURCE.md`/`LICENSE.txt`/`NOTICE.txt`。
- **plugins/dsh-engine/docs/upstream/legal-work-methods-ref/（new）**：`ma-diligence.json` 由 `ma-diligence-columns.md` schema.columns 段机械转换（标准 21 列 `columns` + 快速 6 列 `quick.columns`，列键与 A0084 yaml 同构：verbatim→text / date→date / duration→text / currency→monetary_amount / classify→tag+options→tags；label→name、prompt 原值）；`SOURCE.md`/`LICENSE.txt`。
- **plugins/dsh-engine/docs/matrix.js（modify，共享文件按共享序 P06-W02 位次）**：追加五表 DDL（doc_matrix_reviews/columns/rows/row_sources/cells，`CREATE TABLE IF NOT EXISTS`，并入 ensureMatrixTables 建表段与 createMatrixReviews 幂等建表）；导出 `WORKFLOW_COLUMN_FORMATS`（7）/`MATRIX_COLUMN_FORMATS`（9，增 number/currency）、`validateWorkflowColumns`（未知顶层/列键拒、index 0..N-1 连续、唯一 name、非空 prompt/format 枚举、tag 必带唯一非空 tags、非 tag 禁 tags；逐项给出 field+code；默认 7 格式，extended 允许 9 格式，allowId 允许稳定列 id）、`parseColumnsYaml`（table-columns.yaml 最小 YAML 子集解析，坏结构具名 yaml_parse_error）、`createMatrixReviews`（listReviews/createReview/updateReview/deleteReview/reviewDetail/importWorkflowColumns/syncRowsForDocumentChange）：createReview 校验标题/文书列表/列组并按 mike createRowsForReview→insertRows 算法建稳定行+有序 row_sources（含 source_revision 快照）+每行每列稳定 (row_id,column_id) 格（初始 queued/generation 0），SAVEPOINT 失败回滚零残留；updateReview 沿 workspace-review-ref PATCH 语义（同 id/name/index 匹配列身份，换序保列 id 与旧格、删列删格、新增列补 queued 格、仅 prompt/格式/tags 变化保留 content/generation/status 并标 stale）且与行格重建同一 SAVEPOINT，expectedRevision 不符 409 revision_conflict；syncRowsForDocumentChange 保未变源行与原格、变源/版本变化行重建新行新格（queued）；folder 分组两行保各自有序 source_ids；importWorkflowColumns 支持随包 assetId（nda/commercial/ma-diligence/ma-quick）、原始 yaml、columns 数组，先过校验器再写 doc_matrix_columns（带 reviewId 走 updateReview 事务）；导出 `mountMatrixReviews`（GET/POST `/matrix/reviews`、`/matrix/reviews/item`、`/matrix/reviews/update`、`/matrix/reviews/delete`、`/matrix/columns/import-workflow`）与 `registerMatrixReviewTools`（matrix_review_create/matrix_review_read，均传 exec.signal）；createMatrixService 返回对象并入上述方法。
- **plugins/dsh-engine/docs/index.js（modify，共享文件按共享序 P06-W02 位次）**：import 增 `mountMatrixReviews`/`registerMatrixReviewTools`；在 P06-W01 既挂 matrix 服务后调用挂载五路由与两工具；其余既有路由/工具零改动。
- **plugins/dsh-engine/docs/package.json（modify）**：files 追加本包 upstream 四目录资产/许可/来源文件。
- **plugins/dsh-engine/docs/client/docs-client.js（modify，共享文件 P06-W02 位次）**：追加并导出 `MatrixReviewPage`/`renderMatrixTable`/`renderColumnEditor`，DocsPage 侧栏在 MatrixPage 旁挂载 MatrixReviewPage；新建表单（标题/选文书/分组/随包列组下拉/导入列组/创建/删除/刷新）、动态列表格（动态列宽、行多选、文件夹来源分组、滚动加载、格内先渲染纯文本并标状态/generation/stale）、列编辑器（增删/上移下移/name/format/prompt/tag 编辑，保存走 update 路由并显示服务端校验字段错误，409 提示保未提交编辑）；CSS 由既有 ctx.effect 注入并卸载；构建产物 `client/index.js` 同构建重新生成。
- **probes/absorb-P06.suite.mjs（modify，共享文件；只追加本包 section）**：末尾追加 `section('P06-W02', …)`（absorbRig 隔离 + finally close；随包资产逐列核对与许可/来源在册；直调 createMatrixReviews 断言五表建表/六组非法列校验字段/坏 YAML/三资产导入/CRUD/列变更保留与 stale/原子回滚/行同步/folder 分组/删除清零；真实挂载 docs 导入三篇合成 DOCX + 路由全流程（创建/列变更/升版行同步/坏 YAML 不入库/好资产 18 列逐名/并发 409/列表不串行/重启恢复/删除重建/工具面）；客户端构建标记、React external、SSR、真实 ModuleLoader 装载/CSS 卸载与 Playwright boot 链装载-禁用-再启用）。
- **probes/probe-113-calc-toolface.mjs / probe-115-viz-export.mjs / probe-c3-evidence.mjs（modify，路由/工具面口径复核）**：按本包增量更新 docs 工具 +2（matrix_review_create/matrix_review_read → 271）与路由 +5（matrix/reviews、matrix/reviews/item、matrix/reviews/update、matrix/reviews/delete、matrix/columns/import-workflow → 1550）并逐名核方法。
- **验证现状**：`node probes/absorb-run.mjs P06 P06-W02` → PASS 1/1；`node --check plugins/dsh-engine/docs/matrix.js` 等文件通过；docs 客户端 `build-dsh-client.mjs` 构建成功（单 factory）；真实模型/真实法律正确性/Electron·EXE 端到端 NOT_RUN/UNKNOWN。


## P06-W52 电子表格生成与诉讼母表导出（A1156 主项 + A0793/A0946/A0998 并入；2026-12-18）

- **来源与许可**：mike（MIT，20261206_克隆 `backend/src/modules/chat/engine/tools/documentOps.ts:611–730` 的 `buildXlsxWorkbook` 闭包）→ `plugins/dsh-engine/docs/xlsx.mjs`（new，复制适配 ESM，综合优化）；MIT 原许可 `docs/upstream/mike/LICENSE` 已在档未改。JSZip 3.10.2（`(MIT OR GPL-3.0-or-later)`）在 `docs/package.json` dependencies 由 `^3.10.2` 改精确 `"3.10.2"`（`package-lock.json` 根声明同步；复用 runtime 锁定闭包 3.10.2，不装第二份 `node_modules`）；许可全文随包保留于 `docs/upstream/jszip/LICENSE.markdown` + `SOURCE.md`（files 已列）。new-litigation-visualization（AGPL-3.0-only，PREP-02 整目录搬入 `packaging/assets-src/skills/viz-ref-chronicle-master`，`LICENSE.txt` 原权利声明原样在档）三脚本本包只做薄改（逐项见下），按集中令不加文件头来源声明，改动登记同步写入该目录 `SOURCE.md` P06-W52 节。cn-legal-ref xlsx SKILL.md / `recalc.py`（专有许可，只参照方法 copied=false，未复制原文或源码）缺陷不移植；三条关键要求改写并入 `packaging/assets-src/skills/legal_document_formatting/SKILL.md`。`packaging/THIRD-PARTY-NOTICES.md` 为生成物不手改。
- **plugins/dsh-engine/docs/xlsx.mjs（new，独占）**：导出 `buildXlsxWorkbook`、`xmlEscape`、`excelColumnName`、`normalizeSheetName`、`normalizeRows`、`sheetNamesOf`。按 `{title, sheets:[{name, header, rows}]}`（`columns` 为 header 旧契约别名）构建合法 .xlsx（`[Content_Types].xml`/`_rels/.rels`/`docProps`/`xl/workbook.xml`/`xl/_rels/workbook.xml.rels`/`xl/worksheets/sheetN.xml`，全 `inlineStr`）。相对 mike 原闭包的适配：①`normalizeSheetName` 增同名去重后缀（忽略大小写，`" (2)"`/`" (3)"`…总长 ≤31；Excel 禁用字符 `: \ / ? * [ ]` 换空格、首尾撇号去除）；②`xmlEscape` 剔 XML 1.0 非法控制符与孤立代理项，含首尾空白/换行/连续空格文本加 `xml:space="preserve"`，前导零与 `=` 起首文本写 `inlineStr` 不产生公式；③输入边界具名拒绝：sheets≤32、列≤256、行≤50000、总格≤200000、单元格≤32767（`code=xlsx_limit_exceeded`）、坏形状 `xlsx_invalid_input`，不静默截断；④`docProps` 元数据改为 Juscite；⑤返回 Node Buffer 交调用方登记。`jszip` 动态 import 失败（未经宿主 stage 注入的直调）回退 `createRequire`（遵守 NODE_PATH）。
- **plugins/dsh-engine/docs/index.js（modify，共享文件按共享序 P06-W02→P06-W52 位次；既有函数零改动）**：import `xlsx.mjs`；`apply` 追加 `generateExcel` 处理器、模型工具 `generate_excel`（input `{title, sheets:[{name,header,rows}], caseId?, filename?}`；`buildXlsxWorkbook` → `docxService.import` 走现文书库附件链 `validateOfficeContainer`+`writeBlob`+`createDocument`，`artifact_role=deliverable`、`source_of=generate_excel`，回 `{ok, documentId, revision, filename, title, sheetNames, sheetCount, bytes}`；缺 title/非数组 sheets/超限/坏形状/路径穿越文件名经 `xlsxNamedError` 具名 400（`reason_code` 透传），不登记成功条目）与 POST `/api/juscite-docs/xlsx/generate`（同契约，挂现 apiRoute）。母表导出不新增路由，走现 `document_skill_execute` 的 `xlsx/mother-table` 操作。
- **plugins/dsh-engine/docs/tools.js（modify，共享文件按共享序 P04-W12→P06-W52 位次；既有函数零改动）**：`OPERATIONS.xlsx` 加 `mother-table`；`missingDocumentWorkerArgs` 对 xlsx/mother-table 要求 `--input/--output`；新增 `findChronicleSkillRoot`（导出，定位含 `viz-ref-chronicle-master/scripts/build_xlsx.py` 的技能根）与 `motherTableExecute`：`documentSkillExecute` 参数校验后分流，路径沿 workspace 解析，经既有 `runChronicleScript` 白名单桥依次跑 `to_render.py` → `build_xlsx.py` → `cache_formulas.py`，每步统一传 `exec.signal`（取消/抛错归一为具名取消 `stage=cancel`），中间件落本次 mkdtemp 临时目录、失败/取消不写 `--output` 且 finally 清临时件，成功才落输出并回 `{status:'ok', skill:'viz-ref-chronicle-master', stages, bytes, libreoffice_used:false}`；`document_skill_execute` 工具 schema 的 operation enum/描述补 `mother-table`。复核既有能力：`documentSkillExecute` 已传 `exec.signal`（findPython/runProcess）且失败/unsupported/空输出判 `isError`（P02-W01）；`docx/template-fill --engine docxtpl` 的 `--values` JSON 保 list/dict/bool 原类型（P02-W01），本包探针实跑复核。
- **plugins/dsh-engine/docs/package.json（modify，共享文件）**：dependencies `jszip` 精确 `3.10.2`；files 追加 `xlsx.mjs`、`upstream/jszip/LICENSE.markdown`、`upstream/jszip/SOURCE.md`。`package-lock.json` 根 jszip 声明同步 `3.10.2`。
- **plugins/dsh-engine/docs/upstream/jszip/（new）**：`LICENSE.markdown`（npm jszip 3.10.2 许可全文原样复制，651 行）、`SOURCE.md`（版本/许可/用途/复用 runtime 闭包说明）。
- **packaging/assets-src/skills/viz-ref-chronicle-master/scripts/build_xlsx.py（modify 薄改三处）**：①仅显示序号列保留 `=ROW()-HR` 真公式，其余文本列遇 `=` 起首原文强制 `data_type="s"` 按字面写入（原会被 openpyxl 当公式）；②`arithmetic_notes` 为 `{where,check,result}` 对象时逐字段取文本（不再把 dict 直接 `str()` 化），缺字段容错；③stdout 行数统计改 `len(D["rows"])`（算术备注不计事实行）。列/字体/富文本/冻结/筛选/隐藏 FID 原实现未改。
- **packaging/assets-src/skills/viz-ref-chronicle-master/scripts/cache_formulas.py（modify 薄改）**：临时件 `src+".tmp"` 写入包 `try/finally`，异常清临时件且不损原件；成功改同目录 `os.replace` 原子替换；`fix(xml)` 的 `ROW()-整数` 正则与补空 `<v>` 语义不变，不经 LibreOffice。
- **packaging/assets-src/skills/viz-ref-chronicle-master/scripts/to_render.py（modify 薄改）**：`issue` 投影在 `issues=[{fid,issue}]` 之后，仅对 cases 事实底稿快照口径（含 `snapshot` 元数据）承接 `facts[].note`（P07-W03 `exportSnapshot` 将律师已存争点写在 `note`）；通用 casefile 的 `note` 是自由备注不冒充争点、不改简表分组；其余投影零改动。
- **packaging/assets-src/skills/legal_document_formatting/SKILL.md（modify，共享序 P06-W52→P09-W05 位次；只改 Excel/XLSX 节）**：`kind:"xlsx"` 列表补 `mother-table`（`--input casefile.json --output 母表.xlsx`，三脚本不调 LibreOffice）；并入三条关键要求——模板格式优先（有母版不重建样式/不覆盖原件）、动态公式有价值但不强求历史金额全公式化（原始事实不被公式/缓存覆盖）、读写红线（禁用 `data_only=True` 打开后直接 `save()` 永久丢公式；Windows 不使用 Linux 宏目录式重算/不改用户全局宏；重算子进程必须带 timeout 超时即停不报成功）；P09-W05 追加的 PPTX 节零改动。
- **packaging/hashes/assets.sha256（modify，生成物基线）**：上述 5 个 `packaging/assets-src` 改件的新 sha256 与总字节数按 gen 同口径刷新（未手改其他行；worktree 无 `packaging/out/app-dir` 故未跑整脚本，集成收口时可在 absorb 复核 gen 一致）。
- **probes/absorb-P06.suite.mjs（modify，共享文件；只追加本包 section）**：末尾追加 `section('P06-W52', …)`（absorbRig 隔离 cases+docs + finally close；合成注意：xlsx.mjs 直调契约/去重/xmlEscape/前导零/=起首/空白/上限；generate_excel 工具与 `/xlsx/generate` 路由、重名去重、文书库附件登记/打开/重启字节一致/失败不留条目；合成时间线 casefile（12 列 3 行、ROW()-HR、已有解释、算术备注对象、=SUM 起首原文）经 `document_skill_execute` xlsx/mother-table 导出母表并核 12 列/隐藏 FID/冻结 B3/筛选 A2:L5/富文本宋体+新罗马/日期精度/长引文不截/缓存 1..3/插删行重出缓存 1..3 且 FID 不变/精确原 `check_deliverables.py` 全通过；cache_formulas 仅改缓存、未匹配公式逐字保留、非工作表 zip 成员逐字节不变、坏 UTF-8 写失败清临时件不损原件、未用 LibreOffice；data_only=True 重存反例丢公式对照 SKILL 红线；失败具名/缺件/超时 timed out/取消 `exec.signal` 终止子进程并无残留 python 且不产成品；cases 底稿快照 FID 稳定/墓碑/争点回填且旧快照不被改写；xlsx from-json --text-cells 与 docx template-fill docxtpl values 类型保真实跑）。
- **probes/probe-113-calc-toolface.mjs / probe-115-viz-export.mjs / probe-c3-evidence.mjs（modify，路由/工具面口径复核）**：docs 工具 +1（`generate_excel` → 272）、路由 +1（`xlsx/generate` → 1551）逐名核方法；三项探针实跑为既定基线红（worktree 池缺 schedule-links `@js-temporal/polyfill` 与 memory `upstream/MemOS/dist` 致 12/14 插件、池工具 267、路由 1626 漂移；P06-W01/W02 已登记同类基线红，非本包回归）。
- **验证现状**：`node probes/absorb-run.mjs P06 P06-W52` → PASS 1/1（真实挂载 cases+docs、工具/路由/母表全链）；`node --check` xlsx.mjs/tools.js/index.js 通过；原 `packaging/assets-src/skills/viz-ref-chronicle-master/tests/run_checks.py` 4 节基线红（样例底稿 B3 缺源文本，P07-W03 改 `check_facts.py` 后既有红，非本包回归；简表两节与渲染层全绿），本包合成 casefile 的 `check_deliverables.py` 母表/FID/字体/公式全通过。真实模型对话、真实 Excel/LibreOffice 桌面打开、Electron/EXE 端到端与 JSZip 打包装载 NOT_RUN（host stage 依赖校验与 Node 运行时 import 已在 rig 实测）。

## P13-W153 矩阵模型链增量：SDK 瞬时重试与 rawStopReason、任务级 fallback_models 与预览状态拆分（2026-12-18）

### 来源登记（主审集中令：登记集中本档；改过的原文件一律不加文件头来源声明）
- contextgem（Apache-2.0；原件照搬件由 P06-W01 随 `plugins/dsh-engine/docs/upstream/contextgem/` 落地并保留 LICENSE/SOURCE）：本包零新增外部原件复制；仅复用 P06-W01 已落 upstream/contextgem/extraction*.js 的编排入口，按 DOCS-MATRIX-FALLBACK-01 / DSH-SCHEMA-PAYLOAD-02 在既有 matrix.js 上追加增量。
- 无其他外部来源复制；未改许可，未新增 vendored 资产（jszip 等既有依赖沿用）。

### 本包新写/修改
- `runtime/src/delegate/pi-delegate.ts`（modify）：createPiModels.gatedStream 记录每次 fetch 尝试次数并在真实重试时随最终消息透出 transportRetries；streamFn 给 models.streamSimple 调用选项补 `maxRetries: opts.maxRetries ?? options?.maxRetries ?? 3`（沿用已装 Pi SDK provider-retry 的 401/400 不重试、408/409/429/5xx/Retry-After/抖动/AbortSignal 策略；结构化输出通道显式 0 保留）；responseReceived 增可选 rawStopReason/transportRetries 并在 message_end/turn_end 两处调用传入，response_received.details 原样透出；completeText 返回可选 transportRetries。
- `plugins/dsh-engine/docs/review.js`（modify）：新增 REVIEW_TASK_KEYS（review.matrix/review.report）与 createReviewModelPreferences（docs 同库 doc_review_model_preferences 表，只存模型 ID 不存密钥；resolve 顺序 confirmed→explicit→task_preference→global；移除模型具名 model_removed/陌生显式 unknown_model）；registerReviewTools 增第三可选参数 options.preferences，注册 review_model_preference 工具。
- `plugins/dsh-engine/docs/matrix.js`（modify）：挂载时 ctx.on('pipeline_stage') 订阅（经 index.js subscribePipeline 注入）按 thread/turn 绑定把 response_received 的 stopReason/rawStopReason/transportRetries 持久到 doc_matrix_steps/doc_matrix_attempts（就近 ALTER 三列）；callRealTurn POST turn 前先 bindThread、返回 turnId 后 bindTurn，取消/已终态不接纳迟到事件；classifyRawStop 按明确结构码区分 truncated（length/max_tokens/incomplete.max_output_tokens，不原样重发）/refused（refusal/content_filter/sensitive 等，有限重试后显式备用）/unknown（UNKNOWN 失败不切备用）；export resolveFallbackChain(task, explicitModel, options) 任务级链解析（显式→任务偏好→任务级 fallback_models→全局选择；兼容校验具名跳过并列出 skipped；重复/未知/图像无能力/chat decision 具名拒）；normalizeRunConfig 未显式给 modelChain 时走该解析并落 modelSelection/confirmedModel；上传源三态 originalSaved/previewReady/parsedCoverage（原件落盘、%PDF- 头校验的真实预览登记、失败行包含 needs_review 不漏行不冒 0 项成功；matrix reviews 行来源同步带三态）；新增 /matrix/uploads/original 与 /matrix/uploads/preview 两 apiRoute。
- `plugins/dsh-engine/docs/index.js`（modify）：创建 reviewModelPreferences（docs 同库表），挂 GET/POST /ai/preferences（读/写任务偏好与解析），registerReviewTools 传入 preferences/catalog，createMatrixService 传入 subscribePipeline（ctx.on 生命周期退订）与 taskPreferences。
- `plugins/dsh-engine/docs/client/docs-client.js`（modify）+ `client/index.js`（generated 一次构建）：每步/attempt 显示实际模型、stopReason/rawStopReason（截断标「截断（不原样重发）」）、运输瞬时重试次数；MatrixPage 增任务偏好两键读/写区、实际作业模型与结果来源、上传三态与失败行/缺口/原件下载链接；非 strict 不标 strict 保留。
- `probes/absorb-P13.suite.mjs`（modify，只追加 P13-W153 段）：SDK 重试矩阵（401/400 不重试、408/409/429/5xx ≤3 重试与 Retry-After/取消、每次 fetch 过 M21 闸）、rawStopReason 透出、A/B/B/C 向量、任务级偏好/显式覆盖/重启沿用/移除模型、陌生与不兼容模型、上传扫描 PDF/损坏 DOCX 三态、矩阵回退引擎复核、真实宿主重挂与客户端 SSR 断言。

### 验证
- `node probes/absorb-run.mjs P13 P13-W153` → PASS；`npm --prefix runtime run typecheck && npm --prefix runtime run build` → 通过；真实宿主（absorbRig/DshPluginHost）装载/重挂 docs 插件；Electron/EXE 端到端与真实模型/真实 LibreOffice 属 NOT_RUN（记回传第五节）。


## P06-W51 矩阵列内容层：格式后缀、列预设、列提示生成、单元格协议、COL/ROW 引用与 XLSX 导出（A0047 主项并入＋A0048 主项＋A0050/A0051/A0052/A0057/A0082 并入；2026-12-18；来源=mike（MIT）+workspace-review-ref（AGPL-3.0）+mike-workflows（MIT）三家按施工单综合优化成一套；主审集中令：登记集中本档，改过的原文件一律不加文件头来源声明，成品代码零污染）

- **来源与许可**：
  - mike（MIT，20261206_克隆）：`backend/src/modules/tabular/tabular.shared.ts:256–315` `parseCellContent`/`CellResult`/`Column` 闭包 → `plugins/dsh-engine/docs/matrix.js`（`parseCellContent` 复制适配并扩展 confidence/source 透出；坏 JSON 原样 grey 不截断）；`tabular.prompt.ts:19–42` `formatPromptSuffix` 九类指令逐字照搬；`tabular.prompt.ts:60–166` `draftColumnPrompt` 提示构造/JSON 提取/空 prompt 失败语义（改注入 `modelText.complete` 纯文本口，不建回合/不复制 user model settings）；`tabular.extract.ts` 生成坏 JSON 回退 `slice(0,500)+grey` 语义 → `parseGeneratedCellContent`；`backend/src/modules/chat/engine/citeSources.ts` 的 `CITE_TABLE_CELLS_TOOL` 形状、`tabularCitations` build/verify/sourceOf 闭包、`createCitationRecorder`（ref 去重/MAX_CITATIONS=50/未找到提示/gap 提示/`uniqueSources`/`unrecordedMarkerRefs`/`unrecordedMarkersNotice`）→ `plugins/dsh-engine/docs/matrix-citations.js`（去 TS 类型 ESM 化；行列读取按本仓 `(row_id, column_id)` 稳定身份改写；`verifyQuoteBack` 经 MCP 桥 `toolId=juscite-dsh/quote_back_verify` 调 flow 已注册工具，`model_quote` 与 `matched_excerpt` 分开、不自动替换错引文、not_found 具名不高亮；未复制 mike 的 `citations.ts`/verifyCitations/文档引用分支）。
  - workspace-review-ref（AGPL-3.0，20261206_克隆；`plugins/dsh-engine/docs/upstream/workspace-review-ref/LICENSE.txt` 保留 AGPL-3.0 全文，不标宽许可）：`frontend/src/app/components/tabular/columnPresets.ts`（104 行）整模块复制为 `plugins/dsh-engine/docs/upstream/workspace-review-ref/column-presets.js`（去 TS 类型改 ESM；原 13 预设 name/matches/prompt/format 逐字保留；文末追加 `COLUMN_PRESETS_ZH_ALIASES` 中文别名表并扩展 `getPresetConfig`/`getPresetPrompt` 中文别名命中，附 `matched_by`/`matched_alias`/`name` 供界面可见可改）；`frontend/src/app/components/tabular/exportToExcel.ts` 的 `formatCellForExport`/`sanitizeFilename`/列×格投影 → `matrix.js` `stripCitationsForExport`/`formatCellForExport`/`sanitizeFilename`/`buildMatrixExportProjection`（写簿换现 `xlsx_worker.py from-json --header-style`，不引入第二 Excel 依赖）；`frontend/src/app/components/tabular/TabularCell.tsx`（+`citation-utils.ts` `preprocessCitations`、`pillUtils.ts` `getPillClass`）→ `plugins/dsh-engine/docs/client/matrix-cell.tsx`（React 导入走现 client 构建、事件改 props、Tailwind 类映现壳 `mc-*` token；保四色 flag+文字、pill、引文 marker、首行折叠/点击展开悬浮层/查看详情、generating 骨架/error 原因/pending 空态；DTO 扩展 status/error/source/version/verification，无来源版本老格不显示 verification 徽标，未生成与已生成空值分开）；`backend/src/routes/tabular.ts:910–945` 旧 `<CITATIONS>` 尾块 `parseTabularCitations` → `matrix-citations.js` 存量兼容（补坏尾块/越界/未读格/重复 ref 具名拒绝且保留合法引用；映到稳定 row_id/column_id 与原来源快照）。
  - mike-workflows（MIT，20261206_克隆）：`assistant-workflows/finnish-law-pack/document-table-comparison/SKILL.md`（66 行）原样逐字节复制为 `packaging/assets-src/skills/document-table-comparison/SKILL.md`（sha256 `6202c4c7…57e37`），同目录 `LICENSE.txt`（mike-workflows 根 LICENSE 原文）与 `SOURCE.md`；外文/外国法保原辖区，仅作模型方法指引。另：`packaging/assets-src/skills/finnish-law-pack/document-table-comparison/` 为 P06-W56 既有导入，本包未删改（哈希不同属其原口径）。
  - 注：A0047/A0048/A0050/A0051/A0052/A0057 成员卡「来源逐件保留为 workspace-review-ref backend/... 路径」为原卡 Q4 线索，按施工单第二节以实际取材三家为准；未复制 workspace-review-ref backend 源码，未复制 mike 许可外内容；`packaging/THIRD-PARTY-NOTICES.md` 为生成物不手改。
- **plugins/dsh-engine/docs/upstream/workspace-review-ref/（column-presets.js / SOURCE.md new）**：`column-presets.js` 整模块复制（见上）；`SOURCE.md` 登记 P01-W12 `convert.js` 与本包 `column-presets.js` 来源/修改/许可（`LICENSE.txt` 既有 AGPL-3.0 全文未改）。
- **plugins/dsh-engine/docs/matrix-citations.js（new，独占）**：导出 `CITE_TABLE_CELLS_TOOL`/`CITE_TABLE_CELLS_TOOL_NAME`/`MAX_CITATIONS`/`normalizeQuoteText`/`matchedExcerptOf`/`echoQuote`/`cellIsGenerated`/`buildCitationStore`/`resolveCellTarget`/`tabularCitations`/`verifyQuoteBack`/`createMcpQuoteBackCaller`/`createCitationRecorder`/`unrecordedMarkerRefs`/`unrecordedMarkersNotice`/`parseTabularCitations`。口径：`verifyQuoteBack` 把 `{model_quote, source_excerpt}` 送 flow `quote_back_verify`（value=model_quote、quote=格 summary；pass=归一后子串）；pass → `matched_excerpt` 用原文索引映射取格内逐字切片；mismatch/fabricated/空引文 → `not_found`、`matched_excerpt:null`、原件 `quote`/`model_quote` 不改；桥失败抛具名 `quote_back_verify_unavailable` 不假通过；recorder 历史保 `set/replace/drop`，同 ref 更正/撤销保留 previous 与最终版本。
- **plugins/dsh-engine/docs/matrix.js（modify，共享文件按共享序 P06-W51 位次；只追加内容层）**：
  - 导出 `parseCellContent`（mike 兼容对象/JSON 字符串/value 旧字段/坏 JSON 原样 grey 不截断；扩展 reported_confidence/confidence/source）、`parseGeneratedCellContent`（生成侧合法 JSON 空 summary→Not addressed、坏 JSON→恰 ≤500 字符 grey）、`formatPromptSuffix`（九类逐字；text/未知/空 tags → ''，不发明 monetary 别名）、`draftColumnPrompt(input,{complete,signal,timeoutMs})`（照搬用户/系统提示与 JSON 提取；失败 400 validation_error / 502 prompt_failed|prompt_empty|prompt_timeout / 取消 499 cancelled；纯函数不写列）、`sanitizeFilename`、`extractCitationMarkers`、`stripCitationsForExport`（真实 page/document/sheet/cell 引用与 §N§ 剥除；`[[Yes]]→Yes`、tag 保文本；普通 [2026] 保留）、`formatCellForExport`（pending/generating/queued 空、error→Error、done 空值空）、`checkCellFormat`（格式边界核对：tag 越枚举/yes_no·date·tag 缺行内引文/不可解析日期/数字/百分比/金额/币种/列表 → needs_review 具名原因，不静默改值；confidence<0.7→low_confidence；hasSource=false→missing_source 高置信无源也不能已确认）、`listColumnPresets`/`importColumnPresets`（同源 13 列+中文别名，含 pattern/flags 供页面复用原正则）、`consumeCellResultLines`（NDJSON 坏行仅跳过并记 skipped；persist 失败抛具名 `cell_persist_failed` 且 `error.persisted` 保留首格；供 P06-W03 全表/单格生成复用）、`exportMatrixReview`、`mountMatrixContent`、`registerMatrixContentTools`。
  - `createMatrixReviews` 内：`loadReviewCells` 增 DTO 字段 `parsedInfo/error/source/version/verification`（无来源版本字段老格 verification=null；status!=='done' 不伪 verification）；`reviewDetail` 增 `needsReviewCells`（verification needs_review 的格+confidence+reasons）；新增 `buildMatrixExportProjection(input,{signal})`（同步快照当前 revision：列按 index 排序、行按 sort_index、cells 按 (row_id,column_id)；返回 `{reviewId,revision,title,fileName,columns,header,rows,sourceSheet}`；`sourceSheet` 附页含 Row/Document/SourceRevision/Column/Format/Status/Stale/CellRevision/Value/Reasoning/Citations；fileName=`sanitizeFilename(title)+'.xlsx'`）。
  - `createMatrixService` 并出：`listColumnPresets`/`importColumnPresets`/`formatPromptSuffix`/`buildMatrixExportProjection`；`draftColumnPrompt` 服务方法（按 taskPreferences.resolve/`resolveFallbackChain` 选当前目录真实模型，注入 `modelText.complete` 纯文本口，不建回合）；`exportReview`（投影→mkdtemp 写 spec→`documentSkillExecute({kind:'xlsx',operation:'from-json',args:['--spec',…,'--output',…,'--header-style']})`→校验 ok+PK 头→`docx.import({artifactRole:'deliverable',sourceOf:'matrix_export'})`→返回生成文书 ID/修订；失败清临时件不改矩阵不报假完成）；`citeTableCells`（`reviewDetail` 快照建 store，按 threadId+reviewId 持 recorder，读格返回 Summary/Flag/Reasoning，未生成答 not yet generated、已生成空值答 empty、error 具名 cell_error；回核走 `verifyQuoteBack`→MCP 桥）。
  - `mountMatrixContent` 挂两路由：`GET/HEAD/POST /matrix/columns/draft-prompt`（GET 返 13 预设同源清单；POST 起草，502 语义经 `service.draftColumnPrompt` 返回 status/code）与 `POST /matrix/reviews/export`（body 可带 reviewId/expectedRevision/caseId；404/409/499/502 具名）。`registerMatrixContentTools` 注册 `cite_table_cells` 工具（`reviewId` + `citations:[{ref,row_id?,column_id?,col_index?,row_index?,quote}]` + `drop_refs?`；传 exec.threadId/turnId/callId/signal 与请求头）。
- **plugins/dsh-engine/docs/index.js（modify，共享文件按共享序 P06-W51 位次；只追加挂载）**：import `mountMatrixContent`/`registerMatrixContentTools`；在 P06-W02 挂载后调用 `mountMatrixContent({apiRoute,json,service:matrixService,deps:{executeSkill:documentSkillExecute}})` 与 `registerMatrixContentTools(ctx,{service:matrixService,defineTool,requestHeaders})`（requestHeaders 走 `ctx.connection.requestHeaders()`）；既有路由/工具零改动。
- **plugins/dsh-engine/docs/client/matrix-cell.tsx（new，独占）**：导出 `MatrixCell`/`preprocessCellMarkdown`/`CellPills`/`CellCitations`/`CellMarkdown`/`parseCellContentForUi`/`getPillClass`/`FLAG_STYLES`/`FLAG_LABELS`；四色 flag 附中文文字标签；pill `[[high]]`/`[[Yes]]` 渲染为 pill；引文 `[[document:…||page:N||quote:…]]`/`[[page:N||quote:…]]` 转可点 marker（data-citation-page/quote，onCitationClick；无回调则 onExpand）；首行折叠（去列表前缀）点击展开悬浮层（overlay）；reasoning 独立 `<details data-cell-reasoning>` 可展开（同样处理引文 marker）；generating 骨架/error 显示可见原因/pending 空态/done 空值分开；verification 徽标仅当 DTO 带 verification；stale 标待复核。
- **plugins/dsh-engine/docs/client/docs-client.js（modify，共享文件按共享序 P06-W51 位次；只追加本包函数与在 MatrixReviewPage 接线，不改 P06-W02 既有断言面）**：require `./matrix-cell.tsx`；格渲染换 `renderCellByDto`（MatrixCell，保留 td 的 data-matrix-cell/data-cell-status/data-cell-generation/stale 标记）；新增 `renderExportButton`、`presetForTitle`、`matrixApplyPresetOnRename`（仅 prompt 为空时按标题/中文别名预填；人工 prompt/format/tag 不被改列名重置）；`renderColumnEditor` 增 13 预设下拉（原正则 pattern+中文别名，命中显示 `data-matrix-preset-hit` 可手改）、起草按钮（data-matrix-column-draft，生成 prompt 落 textarea 可手改+显示 format_suffix）、保持既有增删/排序/format/tags/保存/错误标记；`MatrixReviewPage` 挂载时 GET presets、起草走 `matrix/columns/draft-prompt`（失败不改列）、工具栏 `detail` 时渲染导出按钮并调 `matrix/reviews/export`、成功显示 `data-matrix-export-result` 提示生成文书 ID 可在文书库打开；CSS 追加 `.mc-*` 样式（随既有 ctx.effect 注入/卸载）；导出名单增 `renderCellByDto`/`renderExportButton`/`matrixApplyPresetOnRename`/`presetForTitle`；`client/index.js` 由单次构建重新生成。
- **plugins/dsh-engine/docs/package.json（modify）**：files 追加 `matrix-citations.js`、`client/matrix-cell.tsx`、`upstream/workspace-review-ref` 及 `column-presets.js`/`convert.js`/`SOURCE.md`/`LICENSE.txt` 显式条目（dependencies 零改动）。
- **packaging/assets-src/skills/document-table-comparison/（new）**：`SKILL.md` 整文件逐字节复制（mike-workflows MIT，sha256 `6202c4c7…57e37`）；`LICENSE.txt`（mike-workflows 根 LICENSE 原文）与 `SOURCE.md` 登记来源/许可/同源说明。
- **packaging/assets-src/skills/legal_document_formatting/scripts/xlsx_worker.py（modify，共享文件按共享序 P06-W11→P06-W51；只动 cmd_from_json 与样式 import/参数）**：openpyxl 样式 import 增 `Alignment`/`Font`；`from-json` 新增无值开关 `--header-style`：仅该开关启用时首行加粗+灰底 `FFF3F4F6`+wrap+垂直居中（openpyxl `center`，对应 ExcelJS `middle`）、数据行 wrap+顶对齐、全列列宽 40，且字符串一律按字面文本 `data_type="s"` 写入（防公式注入；前导零/`=` 起首原文不执行公式）；不传 `--header-style` 时原行为逐字节不变（`--text-cells` 旧分支保持）。
- **packaging/scripts/build-dsh-client.mjs（modify，构建辅助 1 行）**：esbuild 选项增 `nodePaths: [shell-source/node_modules]`——P06-W51 `matrix-cell.tsx` 按 DSH 原 clientBundle 依赖内联 `react-markdown`/`remark-gfm`/`lucide-react`（该三依赖在 shell-source 既有依赖闭包内，esbuild 默认不从入口目录上溯到 shell-source）；不改变 external 列表/产物格式/既有一切构建结果。
- **packaging/hashes/assets.sha256（modify，生成物基线）**：worktree 无 packaging/out/app-dir 且缺收口树忽略型 pycache 文件，整脚本 gen 会丢既有行，故按基线逐行只改 `xlsx_worker.py` 新 sha256、插入 `skills/document-table-comparison/{LICENSE.txt,SKILL.md,SOURCE.md}` 3 行并更新头部文件数/字节数（12308→12311）；其余行零改动（与 P06-W52 同口径）。
- **probes/absorb-P06.suite.mjs（modify，共享文件；只追加本包 section 1100 行）**：末尾追加 `section('P06-W51', …)`（absorbRig 隔离 docs + 假 quote_back_verify MCP 端点（`extra` 拦截 `/v1/runtime/mcp/call` 调 flow/quote-back.mjs 纯校验）+ 假 modelTextComplete + finally close；含 0 资产/许可在册、13 预设+中文别名逐一映射、九类后缀、parseCellContent 全兼容分支/生成 500 截断 vs 历史不截断、格式边界核对（越枚举/无引文/10% 不误当 10/金额币种分开/0.69 低置信/高置信无源）、draftColumnPrompt 注入/codefence/空 502/坏 JSON/拒绝/超时/取消/不写列、导出投影纯函数、NDJSON 坏行跳过与持久化失败保首格、引用协议单元（正确/错引文两态、全半角换行、转述拼接、同 ref 更正/撤销历史、重复 ref、gap、not_read/越界/空/错误/未生成、旧尾块坏块/越界/重复/未读格具名拒绝、行列重排后稳定身份、重生成不覆盖旧快照）、真实挂载 3 合成 DOCX 建 3 行×5 列矩阵 + 种子格 + DTO/needsReviewCells/老格无徽标、GET/POST draft-prompt 路由、export 路由真实 xlsx_worker `--header-style` 打开核对表头加粗灰底 wrap 列宽 40/数据行样式/pending 空/error Error/引用剥除/tag 文本/[2026] 保留/[[Yes]]→Yes/=SUM 字面 s/中文换行/附页来源快照/文件名 sanitize/版本快照与并发不混版/409/404 不新增文书、cite_table_cells 真实注册工具经假 MCP 桥两态/未生成/空/error/越界/更正/撤销/桥失败不假通过、重启后格状态与 needsReviewCells 一致、客户端构建产物标记/React external/SSR 四色 pill 引文 verification 边界/列编辑器预设命中/人工 prompt 不被重置/jsdom 挂载交互折叠-展开-reasoning-引文点击）。
- **probes/probe-113-calc-toolface.mjs / probe-115-viz-export.mjs / probe-c3-evidence.mjs（modify，路由/工具面口径复核）**：docs 工具 +1（`cite_table_cells` → 274）、路由 +2（`matrix/columns/draft-prompt` GET,HEAD,POST + `matrix/reviews/export` POST → 1556）逐名核方法；三项探针实跑为既定基线红（worktree 池缺 schedule-links `@js-temporal/polyfill` 与 memory `upstream/MemOS/dist` 致 12/14 插件挂载、池工具 269、路由 1631 漂移，另有 M1/M4/M6 计数项失败；与 P06-W01/W02/W52 已登记基线红同因，非本包回归；本包新增路由/工具由 P06-W51 rig 实测在册）。
- **验证现状**：`node probes/absorb-run.mjs P06 P06-W51` → PASS 1/1；`node probes/absorb-run.mjs P06 P06-W01 P06-W02` → PASS 2/2（回归）；`node --check`（matrix.js/matrix-citations.js/index.js/docs-client.js/column-presets.js/suite/三探针）通过；docs 客户端 `build-dsh-client.mjs` 单 factory 构建成功；runtime `npm --prefix runtime run build` 通过（worktree dist 构建，src 零改动）。真实模型/真实 OAuth/真实 quote_back_verify 生产桥、桌面 Excel/LibreOffice 打开导出文件、Electron/EXE 端到端 NOT_RUN/UNKNOWN（记回传第五节）。


## P06-W03 矩阵生成生命周期：全表生成、NDJSON 逐行落格、单格重生成/清格与表上聊天（A0125 主项＋A0046/A0049/A0126 并入；2026-12-18）

- **来源与许可**：
  - mike（MIT，20261206_克隆；`plugins/dsh-engine/docs/upstream/mike/LICENSE` 已在档未改，不标宽许可；改过的原文件一律不加文件头来源声明）：`backend/src/modules/tabular/tabular.generate.ts:209–249` `claimTabularGeneration`（generation 租约原子领取门；docs 端口改为 `UPDATE doc_matrix_reviews ... WHERE revision=? AND generation_status='idle'`，新增租约列/过期自动释放，不复制 Supabase RPC）；`tabular.extractRow.ts:69–92/107–277` `finalizeCell`/`extractRowColumns`（先读源、跳 done、逐格 generation 约束写入、received-missing 统计；源读失败返回具名 error 不送空文本）；`tabular.extract.ts:126–250` `queryTabularAllColumns`（按行 buffer/每行独立 JSON.parse/坏行跳过/列集合对账；输入从 Pi 增量 delta 改为 `modelText.complete` 返回完整文本后同循环逐行落格，仅 JSON.parse 失败跳行、onResult 存储失败单独传播 `cell_persist_failed`）；`tabular.cells.ts:61–162/179–464` `clearTabularReviewCells`/`regenerateTabularCell` 同步分支（清 content/status/generation、generation CAS 排他、finally 释放租约、同步直返；舍 ASYNC_TABULAR_EXTRACTION/Redis 队列分支，不引第二任务系统）；`tabular.chats.ts:64–123` `buildTabularMessages`、`tabular.extract.ts:98–124` `generateChatTitle`（先读格再答、短标题失败可空）→ `plugins/dsh-engine/docs/matrix.js` 的 `parseNdjsonLines`/`extractRowColumns`/`startMatrixGenerate`/`stopMatrixGenerate`/`clearMatrixCells`/`regenerateMatrixCell`/`buildTabularMessages`/`generateChatTitle` 复制适配并综合优化为单一实现（无独立新文件）。
  - workspace-review-ref（AGPL-3.0，20261206_克隆；`plugins/dsh-engine/docs/upstream/workspace-review-ref/LICENSE.txt` 原样在档，仅作语义/声明线索 `copied:false`，未复制其源码）：`backend/src/routes/tabular.ts:533–662` 清格/重生成路由语义、`:1005–1090` 表上聊天路由、`:1392` NDJSON 全列抽取路由仅作对照；`backend/src/lib/chatTools.ts:201–227` `TABULAR_TOOLS` 的 `read_table_cells` 声明按本仓显式 `reviewId/revision` 授权范围重写（未逐字复制原文件）；原 `existingChat.review_id` 串聊缺陷由本包按 `reviewId` 唯一约束关联表修复（把 B 矩阵 threadId 传 A 具名 403 `thread_cross_review`）。
  - 无新增随包外部资产文件（未新增 upstream 文件，`packaging/THIRD-PARTY-NOTICES.md` 生成物不手改）。
- **plugins/dsh-engine/docs/matrix.js（modify，共享文件按共享序 P06-W15…→P06-W51→P06-W03 位次；只追加生成/聊天层与最小兼容列）**：
  - 建表/列：`ensureMatrixLifecycleSchema` 在既有五表上 ALTER 追加 `doc_matrix_reviews(created_by, generation_counter, generation_id, generation_status, generation_lease_expires_at)`、`doc_matrix_cells(error_text, error_code)`；新增 `doc_matrix_generation_runs`（整表 run 持久化/重启可查同 run）、`doc_matrix_generation_attempts`（逐行 attempt 含 lane/transport/model_id/thread_id/turn_id/usage）、`doc_matrix_review_shares`（owner/editor/viewer 角色，只读不可清格/重生成/启动）、`doc_matrix_review_chats`（`review_id PRIMARY KEY` + `thread_id UNIQUE`，修串聊）、`doc_matrix_review_chat_turns`（只存提问时行/列/源快照与引用记录，不存消息正文/不建第二套消息表）；`reviewDetail` 增 `generation:{status,generationId,leaseExpiresAt,counter,lastRun:{id,status,generationId,errorCode,startedAt,endedAt,summary,attempts}}`；`loadReviewCells` 的 error 优先取具名 `error_text` 并透出 `errorCode`；`createReview` 记录 `created_by`；`reviewStatusOf` 扩 409/403/404/499/503/502 具名码。
  - 导出函数（10 项，均委托 `service._matrixLifecycle`）：`parseNdjsonLines(input,{columns,onResult})`（完整文本/分片数组/async iterable 都按行缓冲；末行收口一次；重复列首个有效保留并记 duplicates/duplicateColumns；未知列/坏形状/坏 JSON 跳过；`onResult` 抛错传播 `cell_persist_failed` 附 persisted/skipped）；`extractRowColumns(service,input)`（先读源→标 generating→一次全列调用→逐行落格→漏列 error；图片源走 real_turn）；`startMatrixGenerate(service,{reviewId,expectedRevision})`（角色校验 + 租约 UPDATE ... WHERE revision=? AND generation_status='idle'，并发 409 `review_running`、版本旧 409 `review_stale`；后台逐文档 for-of；每行完成即更新 run 摘要；`cell_persist_failed` 置 run failed 保留已落首格；源读失败/空文本在标 generating 前具名标格 error 且零模型调用）；`stopMatrixGenerate`（abort 在途 controller、running 格标 interrupted 且 generation 前移使迟到旧写失效、run 标 stopped、不假 completed）；`clearMatrixCells(service,{reviewId,rowIds,columnIds})`（角色校验/跨矩阵 rowId/columnId 403/已删源 403/零模型调用；事务内清 content/status='pending'/新 generation 号并使旧流迟到无效；未选格与原件不动；返回 cleared 数与新 revision）；`regenerateMatrixCell(service,{reviewId,cellId})`（角色/跨矩阵 403；租约 CAS；`preserveContent` 保留旧值、失败具名且不永久 generating；成功走新 generation 号且只动目标格；被更新 generation 接管返回 409 `cell_superseded`）；`ensureMatrixChat(service,{reviewId})`（按 reviewId 查/建真实 Pi thread 关联与快照、首轮 generateChatTitle 并经本机 127.0.0.1 PATCH 更新 thread 标题，失败回退矩阵名）；`readTableCells(service,{reviewId,revision,col_indices?,row_indices?})`（显式 reviewId/revision 必填、版本不符 409；按 0-based 子集返回 Summary/Flag/Reasoning/status/源与格 revision；未生成答 "not yet generated"、已生成空值 empty_value、error 具名；源移除行答 source_unavailable 不泄露内容）；`buildTabularMessages`（先 read_table_cells 再答系统提示，显式 reviewId/revision，行列标签 untrusted-content nonce 包裹）；`generateChatTitle`（问题+项目/矩阵上下文短标题，失败 null）。
  - `createMatrixService` 并出对应 service 方法；`mountMatrixLifecycle` 挂 6 路由：`POST /matrix/reviews/generate`、`POST /matrix/reviews/generate/stop`、`POST /matrix/cells/clear`、`POST /matrix/cells/regenerate`、`GET/HEAD/POST /matrix/chats`、`GET/HEAD /matrix/chats/messages`；`registerMatrixLifecycleTools` 注册模型工具 `read_table_cells`（参数 reviewId/revision 必填 + col_indices/row_indices 可选，传 `exec.signal`）。聊天消息/回合直接走现 Pi `/v1/threads`（业务事务经 `businessRequest` 纯运输段 + 同规则 127.0.0.1 PATCH 标题），不新增 SSE/WebSocket 服务器，读面靠 500ms 轮询。
- **plugins/dsh-engine/docs/index.js（modify，共享文件按共享序 P06-W51→P06-W03 位次；只追加挂载）**：import `mountMatrixLifecycle`/`registerMatrixLifecycleTools`；在 P06-W51 挂载后调用两者；既有路由/工具零改动。
- **plugins/dsh-engine/docs/client/docs-client.js（modify，共享文件按共享序 P06-W51→P06-W03 位次；只追加本包函数与在 MatrixReviewPage 接线）**：新增并导出 `renderGenerateControls`（全表生成/停止/清所选行格按钮 + 状态/最近 run 错误）、`pollMatrixStatus`（500ms 轮询 `/matrix/reviews/item`，按 cell id+状态+generation+内容+错误+更新时间签名只回传变化格，状态非 running 或 maxPolls/abort 即停）、`renderChatPanel`（会话列表/消息流/行多选/提问输入、`[N]` 引用与 `[COL:x ROW:y]` 引用可点击定位到格、来源已变显式标注且不改旧引文）；`renderMatrixTable` 增 `onRegenerateCell`/`locatedCell`/`onCitationClick` 透传并渲染单格重生成按钮与定位高亮；`MatrixReviewPage` 接线生成/停止/清格/单格重生成、增量轮询（复用 W51 MatrixCell generating/error 态）、聊天列表/消息/提问/定位；CSS 追加 `.jd-matrix-chat`/`.jd-chat-ref` 等随既有 `ctx.effect` 注入/卸载；`client/index.js` 由单次构建重新生成。
- **probes/absorb-P06.suite.mjs（modify，共享文件；只追加本包 section）**：末尾追加 `section('P06-W03', …)`（absorbRig 隔离 docs + 假 modelText.complete + 假 /v1/threads 传输 + 假 quote_back_verify MCP + finally close；纯函数 NDJSON 半字符分片/坏行/重复列/漏列/空输出/持久化失败传播、聊天消息与短标题；真实挂载 3 行×4 列矩阵含 1 合成图片行：租约 409 互斥/逐行增量可见/已 done 跳过/图片行 real_turn attempt 带 thread_id/turn_id/其余走 complete 无 thread；停止不假完成且零新请求；清格权限 viewer/跨矩阵 403/未选格与原件不动/单格新 generation 只动目标/失败保留旧值/取消不永久 generating/迟到旧流不覆盖 pending；强制持久化失败触发 run failed 保首格；坏 JSON/空输出/拒绝/断源/空文本分别具名零空调用；租约过期重启恢复可续跑且重启后同 run 一致；read_table_cells 子集/not yet generated/empty/error/显式 revision/越界/源不可读；两矩阵两真 thread+跨矩阵串用 403+续问复用+短标题上下文/失败回退+引用[1]定位当时格与源 revision+重启仍在+人工改格后来源已变不换新值；客户端构建单 factory/React external/新标记/CSS ctx.effect/SSR/轮询增量契约/真实 loader boot 链装载-禁用-再启用）。
- **probes/probe-113-calc-toolface.mjs / probe-115-viz-export.mjs / probe-c3-evidence.mjs（modify，路由/工具面口径复核）**：docs 工具 +1（`read_table_cells` → 275）、路由 +6（`matrix/reviews/generate` POST、`matrix/reviews/generate/stop` POST、`matrix/cells/clear` POST、`matrix/cells/regenerate` POST、`matrix/chats` GET,HEAD,POST、`matrix/chats/messages` GET,HEAD → 1562）逐名核方法。
- **验证现状**：`node probes/absorb-run.mjs P06 P06-W03` → PASS 1/1（含真实宿主装载/禁用/再启用 boot 链）；`npm --prefix runtime run build` 通过；`node --check` matrix.js/index.js/docs-client.js/suite/三探针通过；docs 客户端 `build-dsh-client.mjs` 单 factory 构建成功；真实模型/真实 OAuth/Pi 真实工具循环/Electron·EXE 端到端 NOT_RUN/UNKNOWN（记回传第五节）。

## P07-W07 案件 AI 分析与证据清单（举证/质证生成、深度取证、简报、五类产出、8 列目录、关键词建议）（A0200/A0232/A0241/A0242/A0243/A0249/A0593/A0594/A0954；2026-12-18）

### 来源与取材方式（业主 2026-12-08：来源不止一家时综合优化成一套，不逐家堆砌）

- **juscite-stale-rules-ref-261205-v0.3.24 `out/main/index.js`**（无许可文件，未授予复制权，NONE；业主已授权照搬后适配，本包按综合优化转写，不逐字节复制）：
  - `DEFAULT_BUDGET/checkGeneratorBudget`（:28552）、`buildPlannerFileIndex`、`workbenchFingerprint`（:9741）→ `plugins/dsh-engine/cases/analysis.js` 的 `startEvidenceCatalogPlan` / `runEvidenceCatalogGenerator`（Planner p1–p5→预算→Generator→基线复核；4 阶段进度、可取消、候选不判真伪；预算超限具名拒、不默默裁件）。
  - `unitPlan`/生成控制/源回读及局部动作 switch（:1853–1870 一带）→ `startCrossExamGeneration` / `reviseCrossExamOpinion`（稳定 unit ID+revision 绑定、合并/改写/补维度预览-确认、重写使旧 verification 失效、补维度保旧 refs 顺序并只接可回链新引用）。
  - `runCaseAnalysisResearch`（:20064，deep 分支 :20754/:21076）→ `runDeepResearch`（deep 逐页块回读、coverage、kind 四类、零有效块失败；first-pass 只摘要显式标 first-pass）。
  - `skill_outputs 表与五类 caseAnalysis:* 产出`（:916 起枚举）+ `enforceBlockIdWhitelist` 语义 → `saveAnalysisOutput` / `listAnalysisOutputs`（timeline/keyFacts/legalRelationship/disputeFocus/claimBasis 版本化；白名单锚核对、合法 block 不同 quote 不得核验绿、无出处 unanchored、不同 kind 同文不合并）。
  - `autoBriefEnabled: sqliteCore.integer("auto_brief_enabled")`（:99/:3531/:3651）与 `casebrain briefing schemaVersion` → `readBriefing` / `setBriefingAuto` / `computeCaseMemoryFreshness` / `scheduleAutoBriefAfterParse`（每案开关跨重启保留、schemaVersion 校验、新鲜度按 revision 比、单飞/防抖/新鲜跳过/取消/状态通知、仅明确余额不足暂停自动作业）。
  - 非生产 API 不搬：原 post/postSSE 换现 Pi 空侧会话回合（`businessRequest('/v1/threads'→'/turns', toolPolicy:'none')`，与 `contract-reviews.js` execute 同款）；不搬云端 API / 第二 Agent 核。
- **legal-rules-cn-ref `legal-rules-cn-refHybridSystem` `backend/apps/evidence/services/ai/evidence_ai_service.py`**（MIT）：
  - `PURPOSE_PROMPT` / `CROSS_EXAM_PROMPT` 与 `authenticity/legality/relevance` 三维 `opinion/reason` 契约 → 方法资产 `packaging/assets-src/skills/case_analysis/references/evidence-ai.md`（附 SOURCE.md）与 `suggestPurposeAndAttributes` / `adoptPurposeSuggestion`（AI 建议一律候选；无摘要/坏 JSON/缺一维/捏造 FID 具名缺口；采纳只改 purpose，原 OCR/陈述不变）。
- **cn-legal-ref `juscite-cn-legal-ref-261205-v0.3.17` `evidence-list-organizer`**（无许可文件 NONE）：
  - `SKILL.md`、`scripts/calculate_column_widths.py`、`references/deeper.md` 复制到 `packaging/assets-src/skills/cn-legal-ref-evidence-list/`（附 SOURCE.md；SKILL.md 文首加本产品适配说明；列宽算法常量原样不动，仅新增 `--selftest` 入口）；私有上传/OCR/S3 脚本不搬。
  - `calculate_column_widths.py` 原列宽函数（全部行 90 分位一次计算、总宽 10137 twips）→ `packaging/assets-src/skills/legal_document_formatting/scripts/docx_worker.py` 新增 `--evidence-catalog` / `evidence-catalog` 子命令（8 列/分组行/组末「以上证据证明：」/连续编号/补充接续/附件一页一图/长图按 90 分位列宽分段/未知案件信息留空/Page 域页码）；`plugins/dsh-engine/docs/index.js` 追加 `POST /api/juscite-docs/evidence-catalog`（沿现 worker + `docxService.import` 登记文档版本/来源引用）；`cases/analysis.js` `buildEvidenceCatalog` 生成案件侧目录快照。
- **case-reasoning-ref `backend/app/agents/evidence_agent.py`**（无许可文件 NONE）：
  - `EVIDENCE_SKILL_VERSION='evidence-matrix.v1'` 关键词矩阵与补件说明文案 → `plugins/dsh-engine/cases/evidence-suggestions.js`（规则表逐条转写并修源三错：逐材料/逐页匹配不拼 merged text、不固定首份 filename、『未解除劳动合同』不触发未签合同；候选带 sourceId+revision+quote；状态 suggested/received/verified 分开；不自动登记证据；LLM 支路经 `analysis.js` 现 Pi 结构输出，4000 字/20 项截断显式未覆盖范围，失败显式降级无 LLM）。

### 本包改动清单

- `plugins/dsh-engine/cases/analysis.js`（modify，共享文件序 P02-W50→P10-W04→P05-W22→P07-W07）：保留原有 `scanInjection`/`flagForContext`/`createOutputs` 不变；追加 `mountCaseAnalysisEngine`、`startEvidenceCatalogPlan`、`runEvidenceCatalogGenerator`、`startCrossExamPlan`、`startCrossExamGeneration`、`reviseCrossExamOpinion`、`runDeepResearch`、`suggestPurposeAndAttributes`、`adoptPurposeSuggestion`、`readBriefing`、`setBriefingAuto`、`computeCaseMemoryFreshness`、`scheduleAutoBriefAfterParse`、`cancelBriefing`、`saveAnalysisOutput`、`listAnalysisOutputs`、`buildEvidenceCatalog` 等；挂路由 `/api/juscite-cases/analysis/*`（catalog/plan、catalog/generate、cross-exam/plan、cross-exam/generate、cross-exam/revise、deep/run、purpose/suggest、purpose/adopt、briefing、briefing/auto、outputs、requests、evidence-catalog）与工具 `case_analysis_run`/`case_analysis_status`。
- `plugins/dsh-engine/cases/evidence-suggestions.js`（new）：`mountEvidenceSuggestions(ctx,registry,evidenceStore)`、`suggestFromMaterials`；挂路由 `/api/juscite-cases/evidence-suggestions/run`。
- `plugins/dsh-engine/cases/evidence-workbench.js`（modify，最小）：`mountEvidenceWorkbench` 末尾返回接线面 `{comms,evidenceStore,db,evPaths}`（供 analysis 引擎挂载）。
- `plugins/dsh-engine/cases/index.js`（modify，共享文件序 …P06-W07→P07-W07→P03-W14）：在 P07-W05/W06 工作台挂载后依次 `mountCaseAnalysisEngine(ctx,registry,evidenceWorkbench)`、`mountEvidenceSuggestions(ctx,registry,evidenceStore)`。
- `plugins/dsh-engine/cases/package.json`（modify）：files 白名单追加 `evidence-suggestions.js`。
- `plugins/dsh-engine/cases/client/case-ai-panel.js`（new）：`AnalysisPanel`、`BriefingCard`、`SuggestionPanel`（举证/质证/深度/简报/五类产出/关键词建议/8 列目录导出按钮；客户端源只追加本包组件）。
- `plugins/dsh-engine/cases/client/cases-client-source.js`（modify，共享文件序 …→P07-W07→P03-W14）：import 并在证据工作台之后挂载上述面板。
- `plugins/dsh-engine/cases/client/cases-client.js`（生成物：单次 `build-dsh-client.mjs` 重建）。
- `packaging/assets-src/skills/legal_document_formatting/scripts/docx_worker.py`（modify，共享文件序 …→P06-W07→P07-W07）：新增 `cmd_evidence_catalog`、`evidence-catalog` 子命令与 `--evidence-catalog` 可选入口（既有模板调用不受影响）。
- `plugins/dsh-engine/docs/index.js`（modify，共享文件序 …P06-W03→P07-W07→P11-W03…）：追加 `POST /api/juscite-docs/evidence-catalog` 一条具名路由（沿现 `formatWorkerScript`/`runFormatWorkerCli`/`docxService.import`）。
- `packaging/assets-src/skills/cn-legal-ref-evidence-list/{SKILL.md,SOURCE.md,scripts/calculate_column_widths.py,references/deeper.md}`（new）。
- `packaging/assets-src/skills/case_analysis/{SOURCE.md,references/evidence-ai.md}`（new）。
- `probes/absorb-P07.suite.mjs`（modify，只追加 `section('P07-W07', …)`）。
- `packaging/hashes/assets.sha256`（按原基线同格式外科追加本包 6 个新资产条目）。

### 许可义务

- stale-rules-ref/case-reasoning-ref/cn-legal-ref 均 **无许可文件（NONE，未授予复制权）**：不标 MIT 或任何宽许可；对外发布前授权由业主掌握。cn-legal-ref 资产目录无 LICENSE.txt 可迁（沿 P04-W10 cn-legal-ref-contract-review 先例不设）。
- legal-rules-cn-ref MIT：已在 `case_analysis/SOURCE.md` 标明来源仓库、版本与原文件路径。
- 改过的原文件一律不加文件头来源声明（集中令）；本包对 `docx_worker.py` 只追加分支函数，对原 cn-legal-ref 脚本只追加 `--selftest` CLI 入口，不重写原算法。

### 已知残项（如实，不静默）

- 真实模型/真实 Pi 回合、真实网络、真实 LibreOffice/Word 桌面打开、Electron/EXE 端到端 NOT_RUN（探针用合成 Pi transport 与随包 office Python 出件验证）。
- `packaging/hashes/assets.sha256` 用外科追加（worktree 缺 gitignored `packaging/out/app-dir`，整册 `gen-assets-manifest gen` 会误删在册条目，同 P07-W51 记录）。

## P13-W173 调研交付与案件地图

独立实现。case-reasoning-ref（本地 20261206_克隆/case-reasoning-ref，未见授权许可，UNKNOWN）backend/app/services/flagship_catalog.py 与 flagship_case_expansion.py 仅供了解目录行为和公开来源定位，未移植程序或导入案件正文、评析、事实、裁判结论及验证标记。legal/data/case-map-catalog.json 是自行撰写的导航索引，仅列公开链接与待核地域、年份、主题线索，扩展来源按 URL 归并。链接可能是机构首页、媒体、研究或第三方索引，未在线核实。律师本机确认只固定目录条目，不证明文书真实性或法律效力。
复用 Juscite 自有 runtime/src/mcp/research-workflow.ts 的格式阈值、W16 调研记录和回合、W60 案例地图库与受控网络。格式核对和网页标注不作法律可靠性结论。无新增第三方运行时或模型。

## P03-W14 案件简报更正链、结构化法律分析报告与会话独占编辑（A0953 主项＋A1220/A0455 并入；2026-12-18；来源=stale-rules-ref v0.3.24（无许可文件 NONE）+ case-reasoning-ref（无许可文件 NONE）+ docassemble（MIT，仅语义参照）综合优化成一套；主审集中令：登记集中本档，改过的原文件一律不加文件头来源声明，成品代码零污染）

- **stale-rules-ref juscite-stale-rules-ref-261205-v0.3.24**（无许可文件 NONE，未授予复制权；照搬须自有授权或另获授权）：`out/main/index.js:1067-1140/27385-27471/19651-19670` 的 `renderEditText`／`findSupersedable`／`applyManualBriefEdit`／`revokeManualBriefCorrection` 语义 → `plugins/dsh-engine/cases/analysis.js` 追加 `createAnalysisService({db,docs})` 与 `renderEditText`/`findSupersedable`（`case_brief_edits` 表；field_path 数组下标越界具名拒；timeline 改稳定事实 ID 禁排序下标；先读后写同 CAS 事务，旧 base 409；四类来源字段；有条件撤销不覆盖后续；同值不升版）。不复制原 `skillOutputs` 记忆核与 Electron/模型调用。
- **case-reasoning-ref**（无许可文件 NONE；`20261206_克隆/case-reasoning-ref/backend/app/services/legal_opinion.py` 逐字节复制后适配）→ `plugins/dsh-engine/cases/upstream/case-reasoning-ref/legal_opinion.py`（原件 182 行照搬；追加纯 JSON `generate_legal_report`，对应原 `main.py:2046` 已核输入筛选：未确认条目/缺已确认法源争点/缺已确认分析争点在 `gaps` 与正文缺口清单明示；`legal_verified` 恒 false，不把标题齐全说成法律已核）。登记见同目录 `SOURCE.md`（来源无 LICENSE 文件可迁，不设 LICENSE.txt，不标 MIT/宽许可）。
- **docassemble**（MIT 1.10.18；`upstream/docassemble/LICENSE.txt` 已在档）：`docassemble_webapp/docassemble/webapp/interview/views.py:183,192` 的 checkin/checkout 与 `lock.py` 释放语义仅作来源线索与语义参照，未复制其源码（不引 Redis）；在 `plugins/dsh-engine/cases/interviews.js` 追加 `createInterviewLeaseService({db})`：`interview_sessions` 加 `editor_principal`/`lease_until` 两列（PRAGMA table_info 探测后 ALTER）、`interview_forms` 加 `exclusive`；原子条件 UPDATE 抢租约；heartbeat 仅持有者；checkout 仅本人（伪 checkout 403）；saveAnswer 以 revision 为最终写条件且独占表单要求有效租约；observer 403；非独占表单保持原 CAS。
- **问卷协作表插入适配**：因本包给 `interview_sessions`/`interview_forms` 追加列（PRAGMA table_info 探测后 ALTER），`plugins/dsh-engine/cases/interview-collaboration.js` 两处无列名 `INSERT ... VALUES`（publish/start）改为显式列名（语法与取值不变），避免新增列导致插入列数不符；不改变协作语义。
- **自有新写**（无外部复制）：`plugins/dsh-engine/cases/analysis-worker.py`（受管标准 IO JSON worker，`render-opinion` 调 upstream 组稿函数，`--selfcheck`，output_path 临时文件+os.replace 原子落盘）；`plugins/dsh-engine/cases/case-analysis.js` 追加 `createCaseAnalysisService({db,docs}).renderOpinion`（受管 Python 60s 超时/中止具名 503；经 docs documents/create 落文书并回读核同版本；报告引用源 revision/快照）；`plugins/dsh-engine/cases/index.js` 路由 `/brief-edits/{apply,revoke,list}`、`/analysis/opinion`、`/interviews/{claim,heartbeat,checkout,save-answer,exclusive,lease-status}` 与 docs 适配器；`client/cases-client-source.js`（共享序 …→P07-W07→P03-W14）只追加挂载 `BriefCorrection`/`OpinionButton`（新文件 `client/brief-tools.js`），`client/interview-runner.js` 挂 `client/interview-lease.js`；`client/cases-client.js` 单次重建。
- **许可边界**：stale-rules-ref/case-reasoning-ref NONE（未授予复制权）不得标 MIT 或宽许可，对外发布前由业主掌握；docassemble MIT 版权/许可声明沿既有 `upstream/docassemble/LICENSE.txt` 保留；改过的原文件一律不加文件头来源声明。
- **已知残项（如实）**：真实模型/真实账户/Electron/EXE 端到端与真实客户端交互 NOT_RUN；本包探针用合成 /v1/threads 模型输出、合成表单/参与人与随包受管 Python 验证。

## P02-W58 案件报告导出（单文件 HTML 报告 / 法律调研导出 Word / 内置报告模板区块 / 阅卷报告工场）（A0720/A0816/K0487/R006 + K0027/K0267 随包核对；2026-12-18）

### 来源、许可与取材方式（业主 2026-12-08：来源不止一家按综合优化成一套）

- **case-board**（PolyForm-Noncommercial-1.0.0；`<local-workspace-archive>`，909 行）：`render_report_html`（:22–52）、`build_html_template`（:133–237）、`REPORT_CSS`（:242–570）、`rewrite_h2_with_anchors_and_extract_toc`/`strip_inline_tags`（:89–131）→ `plugins/dsh-engine/docs/client/src/report-html.tsx` 的 `buildReportHtml`（Rust 字符串→浏览器 JS 属宿主必要适配；CSS 331 行与封面/目录/打印排版保留）。**四处缺陷修正**：① 删除两个 jsdelivr CDN `@font-face`（原字体会在离线打开时联网），改本机衬线 fallback 栈；② raw HTML 默认不渲染（react-markdown 默认把 `<script>` 输出为安全文本，不启 rehype-raw），外链/相对图片转 alt+来源文字不产生网络请求；③ 标题/元数据/摘要统一 `escapeHtml`（原 `<title>{b.name}` 未转义）；④ 删固定「数据来源:案件全部文档,经 LLM 通读分析整理」页脚，改本次真实 coverage/待核说明；`@media print` 明确 `.cover/.toc` 换页（原 print 规则把 `.cover/.toc` 设 avoid 与 break-after:page 冲突）。H2 锚/目录用浏览器原生 DOMParser + textContent（不重写 HTML 解析器、不双转义实体）。Markdown 仅复用现 react-markdown 10.1.0 + remark-gfm 4.0.1 + react-dom/server.browser（react 宿主 external）。原仓库许可按 PolyForm-NC 边界，不标宽许可；来源仓库无随迁 LICENSE 文件到本包（原件仅用作算法转写，未随包复制该仓库其余文件），故无新增 LICENSE.txt 文件；不改 `packaging/THIRD-PARTY-NOTICES.md`。
- **case-reasoning-ref**（无许可文件＝未授予复制权 NONE；业主已授权照搬后适配，不标 MIT/宽许可）：`20261206_克隆/case-reasoning-ref/backend/app/services/legal_opinion.py`（182 行原件）已由 P03-W14 逐字节复制到 `plugins/dsh-engine/cases/upstream/case-reasoning-ref/legal_opinion.py` 并加 `generate_legal_report`；本包**未新建、未覆盖、未重复实现**，只在同文件追加 R006 阅卷组稿/排版检查：`detect_review_pending_checks`、`build_case_review_draft`、`inspect_case_review_draft`（缺日期/冲突金额/无原文法条均留待核；事实/主张/争议/待核分列），并在 `generate_legal_report` 返回 `quality` 中标注 `score_kind:'formatting_only'` 与 `legal_source_issues`（原质量分只是排版分，不吞法源缺口；`legal_verified` 恒 false）。同目录 `SOURCE.md` 追加 P02-W58 消费面说明；原仓库无 LICENSE 文件可迁，不设 LICENSE.txt（同 P03-W14）。
- **无新增随包外部资产文件**（未新增 `packaging/assets-src` / `provenance` 清单文件；不需要 gen-assets-manifest）。

### 本包改动清单

- `plugins/dsh-engine/docs/client/src/report-html.tsx`（new，A0816）：`buildReportHtml`/`escapeHtml`（case-collab-ref 转写与四处修正；离线单文件 HTML，封面/可选元信息/摘要/H2 目录/内嵌 CSS/A4 print；`<script>` 只作安全文本、外链图片转文字、零网络）。
- `plugins/dsh-engine/docs/client/src/entry.tsx`（new，A0816）：`ExportHtmlAction`/`registerHtmlExportAction`——在 `legal-research.result.actions` 注册 `docs-export-research-html`（application scope/order 30），只消费真实 ownerProps（reportKind/recordId/title/markdown/reportRevision/recordStatus/threadId/turnId）；busy/运行中/空正文禁用、同栏具名错误、卸载清 ObjectURL；CSS 只在导出 HTML 文档内不注入全局。
- `plugins/dsh-engine/docs/tsdown.config.ts`（new）：声明现共享 esbuild builder 已可收的 docs 客户端入口（静态内联 react-markdown/remark-gfm/react-dom server.browser，react 宿主 external；不加 Vite/CJS 包装或第二构建器）。
- `plugins/dsh-engine/docs/client/docs-client.js`（modify，共享文件）：`renderReportExportActions` + `ExportWordAction`（A0720：POST `/research-export-word` → fromBase64→Blob→下载，回执三字段校验、版本提示、卸载清 ObjectURL）+ 引入 `entry.tsx` 同 factory 注册 HTML 动作；`apply(ctx)` 以 application effect 注册两动作；导出名单加 `renderReportExportActions/ExportWordAction/ExportHtmlAction/buildReportHtml`。
- `packaging/scripts/build-dsh-client.mjs`（modify，共享构建脚本，最小增强）：esbuild 的 external `react-dom` 会连带子路径；仅新增 `onResolve` 把 `react-dom/server.browser` 解析回 `shell-source/node_modules/react-dom/server.browser.js` 静态内联（React 仍走宿主 external 同实例；`react-dom`/`react-dom/client` 等 external 行为不变；不新增构建器）。
- `plugins/dsh-engine/docs/index.js`（modify，共享文件）：`exportMarkdownDocx` 共用叶子（本次唯一临时 .md/.docx → `documentSkillExecute({kind:'docx',operation:'from-markdown',args:['--input',...,'--output',...,'--profile','legal-default']})` → 严格 `status==='ok' && !isError` 且真实 PK 字节 → finally 只清本次两件）；`POST /research-export-word`（A0720）；`doc_templates.export_blocks` 列迁移 + `normalizeExportBlocks` + 内置只读报告模板 `BUILTIN_REPORT_TEMPLATES`（`builtin-report-case`/`builtin-report-evidence`，六区块 case_summary/catalog/evidence/qa/static/attachments）+ 模板 CRUD `exportBlocks`/`copyFrom`（更新/删除内置具名 409 `builtin_template_readonly`，可另存自定义副本）+ `GET /report-templates` + `POST /report-templates/export`（K0487：cases 快照走公开面 `workbench/case` 与 `evidence?caseId=`，不私读库；必选证据表为空写 `missing[{code:'required_evidence_empty'}]`+正文【缺项】；状态过滤只作用于证据表；format=docx 复用 exportMarkdownDocx 出可打开 DOCX）；`POST /case-review/draft`（R006：阅卷草稿落现 docs `documents/doc_versions`，修改带 `expected_revision` 409 具名，来源范围/缺口随文保真，回读校验）；`/state` 加 `builtinReportTemplates`。
- `plugins/dsh-engine/docs/package.json`（modify，共享文件）：files 加 `client/src/report-html.tsx`、`client/src/entry.tsx`、`tsdown.config.ts`；dependencies 声明 `react-dom:^19.0.0`（宿主 19 系，静态内联 server.browser）、`react-markdown:10.1.0`、`remark-gfm:4.0.1`。
- `plugins/dsh-engine/docs/client/index.js`：单 factory 构建产物（构建脚本重出，随源提交）。
- `shell-source/src/renderer/src/slots/slot-registry.ts`（modify，SYS-01）：SLOT_KEYS 加 `legal-research.result.actions` 一个 list 族；不进 `KEYED_SLOT_KEYS`。
- `shell-source/src/renderer/src/slots/plugin-client-boot.ts`（modify，SYS-01）：application scope 白名单只加 `legal-research.result.actions`，原 scope/dispose 机制复用。
- `shell-source/src/renderer/src/components/legal-research/LegalResearchPanel.tsx`（modify，SYS-01）：import 现 `SlotOutlet` 并在原 `canManageActiveReport` 工具栏并列传 8 个真实 ownerProps（reportKind/recordId/title/markdown=resolveLegalResearchMarkdown(activeRecord)/reportRevision/recordStatus/threadId/turnId）；无业务逻辑、无模型请求、无旧 export IPC。
- `plugins/dsh-engine/cases/upstream/case-reasoning-ref/legal_opinion.py`（modify，依 P03-W14 先建件）：追加 R006 阅卷组稿/排版检查函数并标注质量分仅排版分；原 P03-W14 原件与 generate_legal_report 保留（仅 quality 返回增标注字段）。
- `plugins/dsh-engine/cases/analysis-worker.py`（modify，依 P03-W14 先建件）：`COMMANDS` 加 `review-draft`，新增 `compose_opinion` 纯组稿叶子（调 upstream，不加第二模型/队列）、`output_path` 原子写、selfcheck 加阅卷检查。
- `plugins/dsh-engine/cases/case-analysis.js`（modify，依 P01-W51 先建件）：`createCaseAnalysisService` 加 `composeReviewDraft`（受管 worker 60s 超时/中止具名 503）与 `persistDraft`（只经 docs 真实 documentId/revision 落库 + 回读核对；不建第二正文库）。
- `plugins/dsh-engine/cases/index.js`（modify，共享文件）：P03-W14 docsClient 增 `saveReviewDraft`（经 `docs/case-review/draft`）；`/analysis/review-draft` 路由（compose → worker 草稿；save → persistDraft）。
- `probes/absorb-P02.suite.mjs`（modify，只追加）：文件末尾追加 `section('P02-W58', …)`。
- `probes/probe-113-calc-toolface.mjs` / `probe-115-viz-export.mjs` / `probe-c3-evidence.mjs`（modify，路由/工具面口径复核）：docs 路由 +4（research-export-word、report-templates、report-templates/export、case-review/draft → 1562→1566）、cases 路由 +1（analysis/review-draft → 491→492）、工具数不变 275（未新增模型工具）。

### 许可与边界

- case-board PolyForm-NC 与 case-reasoning-ref NONE（未授予复制权）均不标 MIT/宽许可；对外发布前授权由业主掌握。改过的原文件按集中令不加文件头来源声明（新文件 report-html.tsx/entry.tsx 在文内注来源与适配说明）。
- 未读/未执行任何私人仓；未动装机版/userData/_archive；未 push；未改 `packaging/THIRD-PARTY-NOTICES.md`（生成物）。
- 真实模型/真实浏览器点击/真实 OAuth/Electron/EXE 端到端 NOT_RUN（探针以 jsdom/合成材料与真实宿主隔离挂载验证，记施工记录回传第五节）。

## P04-W06 legal-rules-cn-ref事实/争点/法律分析工作单元、复核-发布链、请求权过滤闸与受控推理快照复核台（A0885/A1212/A1213/A1214/A1215/A1216/A1218/A1316/A1317；A1219 随包核对）

### 来源、许可与取材方式

- **case-reasoning-ref纯算法原件**（来源仓库无许可文件 NONE，未授予复制权；业主 2026-12-08 取材方式：两家来源综合优化成一套）：`补读源码/case-reasoning-ref纯算法原件/original/services/legal_reasoning/` 的 `errors.py`/`schemas.py`/`validator.py`/`frameworks/base.py`/`frameworks/contract_breach_v1.py`（+原 `__init__.py`）→ `plugins/dsh-engine/cases/upstream/case-reasoning-ref/legal_reasoning/`。`errors.py`、`frameworks/base.py`、`frameworks/contract_breach_v1.py` 逐字节相同；`schemas.py`/`validator.py` 仅做列明适配（int FID→稳定字符串 FID；`fact_content_hash` 64 位约束→`fact_revision` 引用校验；原算法不改；不实例化 fake provider、不复制 SQLAlchemy/FastAPI）。`py311-site`（pydantic 2.10.4/pydantic_core 2.27.2/annotated_types 0.8.0/typing_extensions 4.16.0 离线闭包）与四 `.whl` → `packaging/assets-src/office-runtime/addons/case-reasoning-ref/{py311-site,wheels}/`（仅 pure worker 进程 `sys.path` 注入 `case-reasoning-ref_ADDON_SITE`，不改共享 Python 环境；来源登记见该目录 `SOURCE.md`；无 LICENSE 文件不设 LICENSE.txt）。
- **case-reasoning-ref**（无许可文件 NONE）：`agents/p1_workflow.py` 的 `fact_extraction`/`issue_identification`/`legal_analysis`/`render_analysis`/`_normalize_fact_output` 提示/schema/归一化语义转写为 `case-analysis.js` 的 W06 工作单元（按选中材料 ≤14000 字/≤12 条命题分批；只精确重复合并；子串/矛盾保留；pending-only 明示）；`claim_integration.py` 的 `filter_candidate_by_claims` 逐段转写进 `analysis-worker.py` 纯函数 op=`filter_claims`（fail-closed，不引入 SkillRuntime/第二模型）；`main.py` review_fact/publish_facts/publish_issues/publish_analyses/deliver_analysis_and_report 与 `services/legal_reasoning/service.py`/`review_service.py` 的生成、旧 pending supersede、三级修订、采纳与 `_project_issues` 语义 → `case-analysis.js` 的 facts/issues 复核-发布链、`/analysis/reasoning/*` 与 `/analysis/deliver`（五层嵌套 JSON 完整留 `case_analysis_runs(kind='reasoning')`，不建五张新业务主表）。`frontend/components/ui/ReasoningUI.tsx` 的 `ReasoningStatusBadge` → `plugins/dsh-engine/cases/client/case-reasoning-ref-reasoning-ui.tsx`（只做去 Next 别名/品牌 CSS 两处适配，颜色接 `var(--ds-*)` token）。
- **import 边界**：所有 Python 原件仅作 pure worker 离线闭包；Office Python 仍只由 `JUSCITE_OFFICE_PYTHON` 注入，未安装第二 Python、未写回共享 site-packages。无新增第三方依赖；`packaging/THIRD-PARTY-NOTICES.md` 为生成物未手改；`client/cases-client.js` 由 `build-dsh-client.mjs` 单次重建；`packaging/hashes/assets.sha256` 按正本树逐文件哈希外科追加（worktree 无 gitignored `packaging/out/app-dir`，未整册重跑 gen 以免误清 electron-layer 基线）。

### 本包改动清单

- `plugins/dsh-engine/cases/upstream/case-reasoning-ref/legal_reasoning/{errors.py,schemas.py,validator.py,__init__.py,frameworks/{base.py,contract_breach_v1.py,__init__.py}}`（new，纯算法原件适配）。
- `packaging/assets-src/office-runtime/addons/case-reasoning-ref/{py311-site/**,wheels/*.whl,SOURCE.md}`（new，离线闭包与存档）。
- `plugins/dsh-engine/cases/analysis-worker.py`（modify，依 P03-W14/P02-W58 先建件）：开头 `case-reasoning-ref_ADDON_SITE` sys.path 注入与 pydantic 延迟探测（缺环境 `worker_env_missing` 退出 2）；JSONL 逐行 `op='validate'`/`op='filter_claims'`/未知 op；`ensure_reasoning_runtime`、`filter_candidate_by_claims`（自 claim_integration.py 转写）、`op_validate`/`op_filter_claims`；既有 `render-opinion`/`review-draft` 与 `--selfcheck` 保持。
- `plugins/dsh-engine/cases/case-analysis.js`（modify，共享文件序 …P04-W05→P04-W06）：`runPureWorker`（模块导出；bundled office-runtime python 优先 + `case-reasoning-ref_ADDON_SITE`；60s 超时/中止；非 0 退出/坏行→`worker_failed` 500）；`claimRun` 增加 kind 参数；`staleReasons`/`recover`/`runWorkUnit`/`prepareStandard` 按 kind 分派（W05 `material_review` 路径原样保留）；新增 W06 工作单元 `fact_extraction`（分批预算/覆盖/剩余批/精确重复合并/矛盾保留/pending-only note）、`issue_identification`（混合 FID 整项 `needs_review`、7 条全保、>8 要素保完整、不强行加“是否”、二次 normalize 保留人工字段）、`legal_analysis`（三层区分、逐字原文 quoteBlocks、改写/虚构来源拒绝、unknown 法源待核、律师手工入口）、`claims_filter`（fail-closed 具名错误）、`reasoning`（pure worker 校验通过才落库 `validation:'passed'`、失败存 `validation:'failed'+issues`、仅旧 `awaiting_review` 批量 supersede 不删 adopted、生成期输入变更标 `stale_source` 晚到不覆盖）；复核-发布链 `/analysis/facts/{review,publish,merged}`、`/analysis/issues/{review,normalize,publish}`（aiOriginal/human 分列、sourceRevision 核验 409 `basis_stale` 列明、同 operationId 重试同快照、普通保存不冒正式采纳、CAS 409）；推理复核台 `/analysis/reasoning/{generate,revise,adopt,project,workspace}`（nodePath 三级修订、显式 nodeIds 采纳且拒父不投影、未选节点保原状态、`(snapshot_id,node_id)` 主键/唯一索引防重复投影、待接底稿标注不覆盖律师原争点）；交付 `/analysis/deliver`（preview 列 ID/版本/未核项；短事务逐 run CAS 幂等采纳；docs `/review/revisions` edits:[] 生成 DOCX，空 edits 被现 docs 拒绝时回退现 `research-export-word` 真实出件；DOCX 失败返回 `adopted:true, delivered:false, retryToken` 可重试且不重复采纳；缺项列明不要求全案齐备；报告含“所选范围声明”）。
- `plugins/dsh-engine/cases/client/case-reasoning-ref-reasoning-ui.tsx`（new，ReasoningStatusBadge 适配）。
- `plugins/dsh-engine/cases/client/cases-client-source.js`（modify，共享文件序 …P03-W14→P04-W06）：import `ReasoningStatusBadge`，在 W05「案件分析」tab 追加 `CaseAnalysisWorkUnits` 六区（事实候选区/争点区/分析区/推理复核台/请求权过滤区/交付区），仅追加未改原组件；`client/cases-client.js` 单次重建。
- `plugins/dsh-engine/cases/package.json`：`files` 已含 `analysis-worker.py` 与 `upstream/`/`client/`（P03-W14/P02-W58 先建时已列），本包无需重复添加。
- `packaging/hashes/assets.sha256`（外科追加本包 `addons/case-reasoning-ref` 新资产条目并同步头计数）。
- `probes/absorb-P04.suite.mjs`（只追加 `section('P04-W06', …)`）。

### 许可义务与已知残项（如实）

- case-reasoning-ref/case-reasoning-ref纯算法原件均无许可文件（NONE，未授予复制权）：不标 MIT 或宽许可；对外发布前授权由业主掌握。改过的原文件按集中令不加文件头来源声明；`ReasoningUI.tsx` 适配文件头注来源与两处适配。
- A1219（法律推理回归基准框架）为 verify/现有实现：基准源码留在方案验证材料作方法对比，不进运行时链路；本轮未跑真实模型评测，不报通过（NOT_RUN）。
- 真实模型/真实 Pi 回合、真实网络、真实 docs DOCX 生成（探针用合成 /v1/threads 与合成 docs 响应）与 Electron/EXE 端到端 NOT_RUN；投影/发布对 A0795 争点投影目标区未就绪，按降级口径存唯一映射并标注「待接底稿」，不造第二事实主库。

## P13-W19 系统薄补：密钥设置沿用裁定、AI 执行审计台账、案件遥测聚合（A0757 主项＋K0456/K0457/K0458/K0459 并入；2026-12-18）

### 来源、许可与取材方式

- **ooxml-redline-ref**（GPL-3.0；强著佐权，对外分发须同许可公开或另获授权，业主掌握）：
  - 写面原件 `ooxml-redline-ref/lib/telemetry.ts`（256 行）→ `plugins/dsh-engine/cases/upstream/ooxml-redline-ref/telemetry-store.js`（TS→JS 类型擦除；表结构/字段名/函数体/导出名 openTelemetryDb、recordGeneration、readGenerations、touchSession、recordTurn、recordToolCall、markSessionStatus、applyRetentionPolicy、clearTelemetry、summarizeMessages 逐个保留；仅两处适配：bun:sqlite `Database`/`db.query` → node:sqlite `DatabaseSync`/`db.prepare`，openTelemetryDb 直接收库文件路径）。本目录 LICENSE.txt 沿既有 GPL-3.0 全文，SOURCE.md 已追加该件说明。
  - 读面聚合口径参照同克隆 `services/ingest/src/telemetry.ts`（362 行，按 agent/model/tool 明细聚合与 storage 字节）：仅作聚合口径参照改写进 `plugins/dsh-engine/cases/telemetry.js`（cases 持有；不复制 OpenCode session 框架 / matter-usage / Hono 服务；不建第二通用遥测平台）。
- **case-reasoning-ref**（无许可文件 NONE，未授予复制权；裁定沿用，未复制其 main.py/models.py）：K0456/K0457/K0458 三条的能力主体沿现 workspace/access.js（口令+TOTP+step-up+五档恢复，P14-W01 增强）、ctx.keychain 逐插件命名空间（mail.js secret 同款）与现设置面/模型目录；本包不造第二身份/第二密钥库/第二模型网关，仅保留负向与回归断言（未授权案件写面拒、锁定不丢已保存文稿、密钥只存宿主密钥链且诊断/请求/日志/库无明文、模型选择解析与台账模型字段）。
- **自有新写（无外部复制）**：`plugins/dsh-engine/cases/telemetry.js`（mountCaseTelemetry：ctx.on 订阅 32 kind 目录内 turn/usage/tool 事件，按 W50 已落表 case_threads 落案并维护本遥测库绑定快照；GET /telemetry/summary、POST /telemetry/clear；按案时间窗清除只删补充遥测；聚合超时/超 5000 行/歧义绑定均 partial 具名；storage 仅本遥测 db+wal+shm 实际字节并明示历史未采集）。
- **许可边界**：ooxml-redline-ref GPL-3.0 与 case-reasoning-ref NONE 均不得标 MIT 或宽许可；改过的原文件按集中令不加文件头来源声明（登记在本节与 upstream/ooxml-redline-ref/SOURCE.md）；`packaging/THIRD-PARTY-NOTICES.md` 为生成物未手改；未新增 packaging/assets-src 资产文件（无需 gen-assets-manifest）。

### 本包改动清单

- `plugins/dsh-engine/cases/upstream/ooxml-redline-ref/telemetry-store.js`（new）：ooxml-redline-ref telemetry.ts 写面 TS→JS 适配（原表结构/字段名/算法）。
- `plugins/dsh-engine/cases/telemetry.js`（new）：mountCaseTelemetry；绑定快照表 telemetry_bindings（不改 upstream 表结构）；事件去重 thread+seq；未绑定计 unbound、切案歧义计 ambiguous 且 summary 标 partial 不误入他案；按案 summary/clear 路由经 index.js apiRoute 包装注册。
- `plugins/dsh-engine/cases/registry.js`（modify，共享序 …P13-W17→P13-W19）：CasesRegistryStore.recordAiReview（result JSON 含 suggestion/finalText/decision/reason/inputRevision/objectType/objectId/reviewedAt 与可选 usage；无 usage 不写该键；appendAudit('ai.review',...)）；mountRegistryFace 在 /ai-requests 后追加 POST /ai-requests/review；rowToAiRequest 保留 reviewed 状态（使复核行可回查）。
- `plugins/dsh-engine/cases/index.js`（modify）：import mountCaseTelemetry；apply() 在 mountCouriers 之后 mountCaseTelemetry(ctx, registry, { apiRoute, config })。
- `plugins/dsh-engine/cases/client/cases-client-source.js`（modify）：renderTelemetrySection（用量与来源：线程/请求/token/工具耗时/存储/明细行；零消费与价格未知分开标；partial 顶部显因；清除确认文案写明原生聊天与原生 usage 账不受影响）与 renderAiReviewList（AI 执行记录：reviewed 行并排原建议/人工定稿 + 决定/理由/输入版本/对象 ID；无 usage 显示「无用量回执」不显示 0）；详情页挂载两区块；导出两函数供探针 jsdom 渲染（bundle 仍以 default plugin 为产物）。
- `plugins/dsh-engine/cases/package.json`（modify）：files 尾部追加 telemetry.js、upstream/ooxml-redline-ref/telemetry-store.js、upstream/ooxml-redline-ref/telemetry.js（按施工单字面三项；上游聚合实现在 cases/telemetry.js，未建 upstream/ooxml-redline-ref/telemetry.js 重复实现）。
- `plugins/dsh-engine/cases/client/cases-client.js`：build-dsh-client.mjs 单次重建产物。
- `probes/absorb-P13.suite.mjs`（modify，只追加）：文件末尾 section('P13-W19', …)。

### 偏差与裁定记录（施工单现场对照）

- `threadId→caseId` 映射：施工单备注（主审改口）已说明与 P13-W50 的 caseId↔threadId 绑定（K0381）同域可并成一处；现场 HEAD 已含 P13-W50 的 `case_threads` 表与 `/threads/bind|unbind|archive|list` 路由（W50 提交 d8b961f5）。本包按改口消费 `case_threads` 并在本遥测库维护 `telemetry_bindings` 归属时间窗快照，不另建 `case_thread_bindings` 第二写点、不重复注册 `/threads/bind`（G2 exact 路由重复注册会具名冲突）。因此本包新增 exact 路由 3 条：`telemetry/summary`（GET/HEAD）、`telemetry/clear`（POST）、`ai-requests/review`（POST）。
- `upstream/ooxml-redline-ref/telemetry.js` 未建：施工单第三节目标表与第二节落法均写明聚合与路由归 `cases/telemetry.js`，仅写面 `telemetry-store.js` 复制进 upstream；package.json files 按施工单字面追加三项，其中 `upstream/` 与 `upstream/ooxml-redline-ref/` 已覆盖实际文件。
- 聚合超时阈值默认 10s，探针以 `JUSCITE_TELEMETRY_AGG_TIMEOUT_MS` 覆写以确定性验证同一条超时 partial 路径（默认值不改）。

### 已知残项（如实，不静默）

- 真实模型对话/结构化工具调用与真实网络 NOT_RUN（断网合成事件+现 model-face 选择解析回归；K0458/K0459 的真实模型侧由 P04-W05/P04-W06 承担）；Electron/EXE 端到端与真实客户端交互 NOT_RUN（探针以真实构建组件 jsdom 渲染 + 真实隔离路由响应验证）。
- 路由总量锚（probe-113/115/c3/b4）在 HEAD 已属旧计数漂移（非本包引入），本包改动涉及 +3 条 cases 路由，已复核并在回传如实记录，不改旧断言。

## P13-W23 案件分析读面薄补：总览聚合、事件流游标、复核采纳与发布分离、准备清单（K0472 主项＋K0463/K0464/K0466/K0468/U0280 并入；2026-12-18）

### 来源、许可与取材方式

- **无外部原件复制（本包零新增许可义务）**：`source_licenses=[]`、`license_hold=false`；六条记录（K0463/K0464/K0466/K0468/K0472/U0280）均为 modify_existing 自家代码投影面，未复制任何竞品/外部仓库文件，不新增 LICENSE.txt/SOURCE.md，不新增 packaging/assets-src 资产（无需 gen-assets-manifest）。记录卡提及的 case-reasoning-ref/main.py 等原码仅为差异素材，未读取未复制（无许可文件 NONE 禁复制）。
- **自有新写**：`plugins/dsh-engine/cases/registry.js` 内 `runStale`/`analysisAiRuns` 及 `mountRegistryFace` 新增分析路由四条（overview/events/publish/workspace；runs 并入 P04 既有 /analysis/runs 路由）；`plugins/dsh-engine/cases/client/cases-client-source.js` 内 `AnalysisOverviewPanel`/`EventStreamList`/`PreparationChecklist` 三区块及详情页挂载；`probes/absorb-P13.suite.mjs` 末尾 `section('P13-W23', …)`。
- **复用现件不建第二源**：总览为投影——直读现库 cases/case_parties/case_stage_events/case_notes/conflict_checks/case_ai_requests/audit_events 与现 detail 聚合/evidenceStore；复核写点沿用 P13-W19 `recordAiReview`（/ai-requests/review），发布只写 `case_ai_requests.result.publish`（documentId 字符串 + publishedAt + scope）并记 `analysis.publish` 审计；文稿版本/导出仍归 docs 域。

### 本包改动清单

- `plugins/dsh-engine/cases/registry.js`（modify）：导出 `runStale(caseRow, run)`（inputRevision 缺省 0；stale/ basisRevision/reviewed/published）与 `analysisAiRuns(cases, query)`（case_ai_requests SQL LIMIT/OFFSET 分页；坏 result JSON 标 `parse_error:true` 原样列出）；`mountRegistryFace` 在 /ai-requests/review 之后注册 `GET /analysis/overview`、`GET /analysis/events`（(created_at,id) 双键游标：`before=created_at:id`，200 同毫秒按 id 决胜负，abort → 400 request_aborted）、`POST /analysis/publish`（confirm:true 必填；未复核 409、输入陈旧 409；mutateCase CAS 双窗冲突 409 revision_conflict；写 result.publish + analysis.publish 审计）、`GET /analysis/workspace`（六区独立 try，失败区 available:false+reason，成功区 available:true+rows+total+每区 limit/offset 分页）。
- `plugins/dsh-engine/cases/case-analysis.js`（modify，最小接线）：`analysisWorkspace` 的 `/analysis/runs` GET 既有 handler `list` 并入 `analysisAiRuns(cases, input)` 字段（runs/total/offset/limit），保留 P04-W05/W06 原有 items/nextCursor/workflow/materials；limit 101..200 仅放宽 AI 运行页（items 仍上限 100）。
- `plugins/dsh-engine/cases/client/cases-client-source.js`（modify）：新增 `EventStreamList`（nextCursor 续拉 before=cursor、中止不前进不重复、case 开头 subject 可点 onOpenCase）、`AnalysisOverviewPanel`（overview+runs 计数徽章/「输入已变化」黄标+禁用发布/展开建议·定稿·决定·理由/发布为律师定稿/offset·total 分页/同区块事件流）、`PreparationChecklist`（九步固定按钮组：事实整理→juscite-cases-workbench{view:facts}、争点梳理/类案研究→juscite-knowledge、合同/文件审查→case-nonlit、文书初稿→docs-writing、证据核对→juscite-cases-workbench{view:evidence}、期限核对→butler-deadlines、沟通记录→本页 notes 页签、结案评估→本页分析区块；onNavigateApplication 返回 false 置灰标「入口未接入」；无「一键全链」、零 AI 调用）；CaseApplication 详情页挂载两区块；导出三组件供探针 jsdom 渲染（bundle 仍以 default plugin 为交付）。
- `plugins/dsh-engine/cases/client/cases-client.js`：`build-dsh-client.mjs` 单次重建产物（仅 +268 行增量；React 保持宿主 external，单 factory）。
- `probes/absorb-P13.suite.mjs`（modify，只追加）：文末 `section('P13-W23', …)`。

### 偏差与裁定记录（施工单现场对照）

- **/analysis/runs 路由冲突（施工单与现场矛盾，未硬绕）**：施工单要求在 registry.js 新增 `GET /analysis/runs`；现场 HEAD（P04-W05/W06，case-analysis.js:470 `route('runs','GET',list)`）已在同一 exact 路径 `/api/juscite-cases/analysis/runs` 注册（G2 `DshConnectionFetchTable.register` 对重复 exact 路由抛 `bridge_decl: duplicate exact Fetch route`，重复注册会使 cases 整包挂载失败）。处理：不新增重复路由；将 P13-W23 的 case_ai_requests 运行页（runs/total/offset/limit，含 runStale 与 suggestion/finalText/decision/reason、parse_error:true）并入既有 `/analysis/runs` 同一响应，保留 P04 原字段；P04-W06 段实测仍 PASS。本包因此新增 exact 路由 4 条（overview/events/publish/workspace）。
- `GET /analysis/runs` 缺 caseId 由 P04 既有 route 包装（access.must）拒绝为 404 not_found；其余三个 GET 缺 caseId 为 400 validation_error（assertSafeCaseId）。limit 上限 200（P04 items 分页仍 100）。
- 客户端「事实与证据入口 / 知识入口」施工单未给字面 page key：按现壳 sidebar.pages 注册键取 `juscite-cases-workbench`（view=facts / evidence）与 `juscite-knowledge`；其余键按施工单字面（case-nonlit/docs-writing/butler-deadlines）。
- team 模式：新路由经 registry 的 `access.route` 包装，未列入 cases/access.js 白名单 → team 模式 fail-closed 404（与本文件 P13-W19 `/ai-requests/review` 现状一致；未改 access.js，非本包点名文件；本地单用户模式完整可用）。

### 已知残项（如实，不静默）

- 真实模型/真实外部网络 NOT_RUN（断网合成，非回环出站=0）；Electron/EXE 端到端与真实桌面 UI 点击 NOT_RUN（探针以真实 DSH 宿主隔离挂载/卸载再挂载 + 构建后组件 jsdom + 真实隔离路由验证；打包产物含三区块标记并保持宿主 external React）。
- 验收.json 模板行（workspace/video 9 slot、TSX/CSS ctx.effect、文书/知识/视频界面实际打开）属 PREP-01/其他包域；本包未新增 TSX/CSS 与 workspace/video slot，保持既有单 factory 构建。
- 路由总量锚（probe-113/115/c3/b4）旧计数漂移（非本包引入）：b4 cases 573 unique（锚 491；P13-W19 时 569，本包 +4）；113 total 1693（锚 1567；W19 时 1689，本包 +4）；113/115/c3 另因 worktree 缺 schedule-links/memory 本地忽略依赖而部分挂载失败（基线环境红），已如实记录不改旧断言。

## P04-W08 模拟庭审四模式与执行立场编排（A1300/A0366；2026-12-18）

### 来源、许可与取材方式
- **legal-rules-cn-refHybridSystem**（MIT；`<local-workspace-archive>`）：
  - 业务状态/提示转写来源：`backend/apps/litigation_ai/services/mock_trial/{adversarial_service.py,adversarial_config.py,agents.py,mock_trial_flow_service.py,presentation.py}` 与 `backend/apps/litigation_ai/chains/{mock_trial_chains.py,mock_trial_schemas.py}`；只转写中文阶段表、等待协议（`_wait_or_ai` None→显式 waiting）、四模式角色提示与报告结构，模型回合仍走现 `businessRequest` Pi turn（`toolPolicy:'none'`）；不搬原直连 Key/模型网关/WS/独立 Agent 存储。
  - 资产：`packaging/assets-src/skills/trial-rehearsal/references/roles.md`（逐段中文转写＋来源行号；删除预置强势/假身份话术与无依据胜诉概率段，改为「推演估计（未经校准）」声明），`LICENSE.txt`（仓库根 MIT LICENSE 全文复制）、`SOURCE.md`。
- **case-board**（PolyForm-Noncommercial-1.0.0；`<local-workspace-archive>`）：
  - `src-tauri/src/yuandian/orchestrator.rs:111-140` 的 `ExecStance::wrap_system`/`DEBTOR_EXEC_PREAMBLE` 中文立场前言逐段转写进 `plugins/dsh-engine/cases/execution-investigation.js` 的 `DEBTOR_EXEC_PREAMBLE`/`CREDITOR_EXEC_PREAMBLE`（新增 `resolveStance`/`runPhase`/`publishReport`/`mountExecutionInvestigation` 与 `/api/juscite-cases/exec-inv/*` 路由）；不搬原 Rust 长期 RW 锁/元典直连 Key/模型网关；LICENSE 全文见 `plugins/dsh-engine/cases/upstream/case-collab-ref-profile/LICENSE.txt`（本包未新增该文件）。许可不标 MIT/宽许可。
- 其余为自家 absorb 既有实现复用（`NamedApiError`/`businessRequest`/`EvidenceStore`/`cases` registry DB/docs `/review/revisions`）与新建代码，不涉第三方新素材。

### 本包改动清单
- `plugins/dsh-engine/cases/trial-rehearsal.js`（new）：`STAGES`（11 阶段）、`stepsFor`（四模式 `judge|adversarial|debate|procedure`）、`startRehearsal`/`advanceStage`/`submitHumanTurn`/`cancelRehearsal`/`buildReport`/`getTrialReport`/`exportRehearsalReport`/`mountTrialRehearsal`；表 `trial_runs`/`trial_turns`；路由 `/api/juscite-cases/trial/{start,advance,speak,cancel,report,export,runs,item}`。模型目录读 `GET /v1/runtime/models` 精确命中（非子串）。等待：身份核实/上诉/陈述/调查/辩论/最后陈述 waiting=1 立即停，final 前显式 waiting；`/speak` 后至多一次 turnOnce；质证 prompt 经 `evidenceStore.getText` 内联所选证据正文与页码（无正文证据 400 `evidence_text_missing` 具名拒绝）；取消对在途 turn interrupt(discard:false) 并等终态，晚到 completed 不复活；报告含完整 transcript（human/model/assumption/cited 分标注）、源 case/证据 FID/revision/模型名/人工接管发言/风险依据/反例/未核来源/「推演估计」声明；adversarial 无数据返回 `{mode:'adversarial',transcript:[],partial:true}` 非 no_data；DOCX 经 docs `/review/revisions`（Markdown→DOCX 保真，`edits:[]`）。
- `plugins/dsh-engine/cases/execution-investigation.js`（modify，共享序 P02-W50→P04-W08）：追加上述执行立场编排导出/表 `exec_inv_runs`/路由 `/api/juscite-cases/exec-inv/{stance,phase,publish,report,runs,item}`；保留 P02-W50 既有 `createExecutionInvestigationService`/`assembleReport` 原样。同名多 partyId 未确认唯一 400 `party_ambiguous` 不发查询；`unknown` 立场不自动债权人；发布重读 party_revision 与冻结输入（当事人/材料 revision+正文摘要）→变化 stale=1 旧报告只读；债务人为防御立场前言、债权人为可执行线索前言；输出三栏分列与未核法条/豁免逐行「待核」。
- `plugins/dsh-engine/cases/index.js`（modify）：import 两模块；`mountAssessments` 之后挂载 `mountTrialRehearsal`/`mountExecutionInvestigation`（mountExecutionInvestigation 额外传入 evidenceStore 以重读材料正文 revision；施工单原行只写 db/appendAudit，此为本包实现选配）。
- `plugins/dsh-engine/cases/package.json`（modify）：`files` 追加 `trial-rehearsal.js`（`execution-investigation.js` 已由 P02-W50 列入）。
- `plugins/dsh-engine/cases/client/cases-client-source.js`（modify）：案件详情新增「模拟庭审」「执行立场」两 tab + `TrialRehearsalPanel`/`ExecutionStancePanel`；客户端仅追加组件、未改他包代码。
- `plugins/dsh-engine/cases/client/cases-client.js`（生成物，单次 `node packaging/scripts/build-dsh-client.mjs plugins/dsh-engine/cases/client/cases-client-source.js @juscite/dsh-cases/client plugins/dsh-engine/cases/client/cases-client.js`）。
- `packaging/assets-src/skills/trial-rehearsal/{LICENSE.txt,SOURCE.md,references/roles.md}`（new；MIT 来源资产，逐段行号转写）。
- `packaging/hashes/assets.sha256`（新增资产刷基线）。
- `probes/absorb-P04.suite.mjs`（仅末尾追加 `section('P04-W08', …)`，不改他包段）。
- `plugins/dsh-engine/PROVENANCE.md`（本节）。

### 许可与边界
- legal-rules-cn-refHybridSystem MIT 保留 LICENSE 与版权声明；case-board PolyForm-NC 不标 MIT/宽许可，对外发布前授权由业主掌握；改过的原文件不加文件头来源声明（本包未复制原件文件，仅转写提示进新建文件）。
- 只读主仓/私人仓未碰；未读未执行 legal-cn-anonymizer/lccc/jc/juris-calculus/patrol/harness；未动装机版/userData/_archive；无 remote 不 push。

### 已知残项（如实，不静默）
- 真实模型/真实网络/真实 docs DOCX 打开（OnlyOffice）/Electron/EXE 端到端均 NOT_RUN：套件用隔离资料根 + 合成 `/v1/threads`、`/v1/runtime/models`、`/v1/dsh/plugin-api/api/juscite-docs/review/revisions` fake transport 验证。
- docxtpl 模板精排属 P03 文书组可选增强，本包只交 Markdown→DOCX 保真版本。
- 本包未新增 TSX/CSS 与 workspace/video slot，验收模板中 PREP 通用行（原 concat 失败/9 slot/TSX CSS）沿用既有 PREP-01 证据。


## P13-W51 客户端联动与证据确认薄补：证据确认状态机、来源回跳、发前新鲜度、更新分派、409 草稿保护（K0485 主项＋U0053/U0205/U0292/U0346 并入；2026-12-18）

### 来源、许可与取材方式

- **无外部原件复制（本包零新增许可义务）**：`source_licenses=[]`、`license_hold=false`；5 条记录（K0485/U0053/U0205/U0292/U0346）均为 modify_existing 自家代码薄补，未读取/未复制竞品或外部仓库文件，不新增 LICENSE.txt/SOURCE.md，不新增 packaging/assets-src 资产（无需 gen-assets-manifest）。记录卡提及的 Java Swing ArchiveFilePanel/ToolRegistry、frontend 组件、apps/web 组件等仅作差异素材未读取；改过的原文件未加文件头来源声明。
- **自有新写**：`plugins/dsh-engine/cases/index.js` 内确认状态机三列＋rewriteEvidenceText＋`POST /api/juscite-cases/evidence/confirm`；`plugins/dsh-engine/cases/workbench.js` 内 `GET/HEAD /api/juscite-cases/workbench/freshness`；`plugins/dsh-engine/cases/client/cases-client-source.js` 内 `applyCaseUpdateList`/`buildReferenceFreshness`/`verifyReferenceFreshness`/`resolveOpinionSource`/`locateOpinionSourceTarget` 纯函数与 `ReferenceFreshnessBar`/`EvidenceConfirmDialog`/`EvidenceConfirmAction` 组件及 CaseApplication/AnalysisOverviewPanel 接线；`probes/absorb-P13.suite.mjs` 文末 `section('P13-W51', …)`。
- **复用现件不建第二源**：确认状态列直接加在现 `evidence` 表（PRAGMA+ALTER 沿 sha256 补列模式）；身份读取走现回环 `GET /api/juscite-workspace/access/status`（authenticated+username）；发前新鲜度走 `businessRequest` 回环读现 `/api/juscite-cases/evidence?caseId=` 一次建表比对；审计沿现 `audit_events`（`evidence_confirmed`/`evidence_confirmation_lost`）；来源回跳复用 `data-case-evidence-id` + `targetEvidenceRef` 滚动/高亮与 `viewRequest` 切案守卫；未新增总线/SSE/聊天核/第二组件库。

### 本包改动清单

- `plugins/dsh-engine/cases/index.js`（modify，共享序 P07-W11→P13-W51）：`rowToEvidence` 追加 `revision/approvedBy/approvedAt`；`EvidenceStore` 构造补 `revision INTEGER NOT NULL DEFAULT 1`、`approved_by TEXT NOT NULL DEFAULT ''`、`approved_at INTEGER` 三列；`mountEvidenceBoard` 新增 `rewriteEvidenceText`（无 reconfirm 改文且已确认 → 清 approved_by/approved_at、revision+1、`evidence_confirmation_lost` 审计；reconfirm → 校验正整数 expectedRevision 且等于当前 revision，事务内 `UPDATE … WHERE id=? AND revision=?` CAS 后写正文并保持确认；写路径以 BEGIN IMMEDIATE 事务包裹，putText 失败回滚）；`evidencePutText` 接 reconfirm/expectedRevision 校验与 CAS 409 `evidence_revision_conflict`；`/evidence/extract` 走同规则；在 `/evidence/search` 前新增 `evRoute('/evidence/confirm',['POST'],…)`（evidenceId/正整数 expectedRevision/note 校验，404；回环读 access status，未登录 401 `identity_unavailable`；`UPDATE evidence SET approved_by=?,approved_at=?,revision=revision+1 WHERE id=? AND revision=?`，changes=0 → 409 `evidence_revision_conflict`；`evidence_confirmed` 审计；请求体伪造 approved_by/approvedBy/approver 一律忽略）。
- `plugins/dsh-engine/cases/workbench.js`（modify，共享序 P12-W07→P13-W51）：`mountCaseWorkbench` 在 `/links` 后新增 `route('/freshness',['GET','HEAD'],…)`：caseId 经 `service.detail` 具名 404；`refs` 为 JSON 数组字符串（≤50 项，每项 {evidenceId 非空字符串, revision 正整数}，解析/形状/超限 → 400 `invalid_request`）；一次 `businessRequest('/v1/dsh/plugin-api/api/juscite-cases/evidence?caseId=…')` 建 id 表比对，返回 `{caseId, results:[{evidenceId, fresh: 行存在且 revision===提交 revision, approved: approvedBy!==''}], caseRevision: cases.get(caseId).revision, scope:'发前检查点；发送按钮由引用消费方调用'}`。
- `plugins/dsh-engine/cases/client/cases-client-source.js`（modify）：追加导出纯函数 `applyCaseUpdateList(currentCaseId, rows, updates)`（异案 caseId 整批拒绝返回原数组；updated 只替现存同 id；added 同 id 忽略否则追加；不改入参）、`buildReferenceFreshness(snapshot, current, results)`（快照 caseId/revision/refs 一致校验、生成 `caseId=..&refs=..` 查询串、任一 fresh!==true 阻断并提示「引用已变化：{name}，请重新选择」）、`verifyReferenceFreshness`、`resolveOpinionSource`/`locateOpinionSourceTarget`（块索引在→「第 N 页·块 M」；块删/无块记录→「第 N 页（仅页级）」；材料不在本案→「来源材料不在本案/已失，未跳转」零跳转；异案/切案迟到响应拒绝）；组件 `ReferenceFreshnessBar`（引用 chips 失效标红、草稿保留、重选重建快照才放行）、`EvidenceConfirmDialog`（备注 textarea、409 保留草稿并排显示服务端新行名称/修订/当前确认人 + 「按新版重试」「放弃」、401 显示「请先登录后确认」）、`EvidenceConfirmAction`（行内「已确认·{approvedBy}·{时间}」+ 确认/重新确认）；`AnalysisOverviewPanel` 加可选 `updates` 本地分派后立即重取服务端权威列表与意见行「定位来源」按钮（仅展示既有 result 字段，不展示隐藏思维链）；`CaseApplication` 挂 `onLocateSource` 来源回跳（重读证据面、setTab('evidence')、复用 data-case-evidence-id + targetEvidenceRef 高亮并追加 `data-evidence-source-label` 标注、viewRequest 丢弃切案迟到）、证据行共用 `EvidenceConfirmAction`；`export` 追加新函数/组件与 `CaseApplication`。
- `plugins/dsh-engine/cases/client/cases-client.js`（生成物）：`node packaging/scripts/build-dsh-client.mjs plugins/dsh-engine/cases/client/cases-client-source.js @juscite/dsh-cases/client plugins/dsh-engine/cases/client/cases-client.js` 单次重建（保持单 factory + 宿主 external React，新增标记 `data-evidence-confirm-dialog` 等）。
- `plugins/dsh-engine/PROVENANCE.md`（modify）：本节。
- `probes/absorb-P13.suite.mjs`（modify，只追加）：文末 `section('P13-W51', …)`；全部断言用 absorbRig 隔离 + finally close，不改其他包段。

### 偏差与裁定记录

- `/evidence/confirm` 的 `businessRequest` import 复用文件既有 `import { mountLeadWorkspace, businessRequest } from './leads.js'`（施工单第 (3) 步在早前共享包已落地，未重复 import）。
- 身份读取按施工单用 `ctx.connection.requestHeaders?.() ?? {}`（runtime 宿主在 serve-entry 经 requestCredentials ALS 提供 cookie；absorbRig 探针下为空对象，合成 status 由 extra 对端按路径返回）。
- `/workbench/freshness` 与 `/evidence/confirm` 未列入 `plugins/dsh-engine/cases/access.js` 白名单（非本包点名文件未改）：team 模式下 `/workbench/freshness` 会 fail-closed 404（与 P13-W19 `/ai-requests/review`、P13-W23 分析新路由现状一致）；`/evidence/confirm` 落入既有 `/evidence/*` 分支经 ownerCaseOf+must('edit')，team 可鉴权。本地单用户模式完整可用。
- 施工单「evidence/extract 的 putText（第 650 行）同规则」只清确认并审计（extract 无 reconfirm 入参）；`reconfirm` 路径要求正整数 expectedRevision 且等于 cur.revision（缺/非正整数 400 validation_error，过期 409 evidence_revision_conflict）。
- 来源回跳的「块记录」按意见行自带块索引核对（`blocks` 数组或 `blockIndex` 对象含 source.blockId）；定位点击时重读 `/evidence?caseId=` 并据行存在性判「材料失/异案」，切案用 `viewRequest.current` 序号丢弃迟到响应。
- 409 弹框的「服务端新行」由客户端重读 `/evidence?caseId=` 取真实当前行（名称/修订/当前确认人）并排显示，未新增服务端错误载荷字段。
- 验收.json 模板通用行（workspace/video 9 slot、合成 TSX/CSS ctx.effect、文书/知识/视频界面打开）属 PREP-01/其他包域；本包未新增 TSX/CSS 与 workspace/video slot，保持既有单 factory 构建与宿主 external React，按不适用记 NOT_RUN。

### 已知残项（如实，不静默）

- 真实模型/真实外部网络/真实账户/邮件/云/密钥链设备：NOT_RUN（全程断网合成，非回环出站 0；本包零模型调用）。
- Electron/EXE 端到端与真实桌面 UI 点击：NOT_RUN（已以真实 DSH 宿主 absorbRig 隔离挂载/卸载再挂载 + 构建后组件 jsdom + 真实隔离路由验证）。
- 正式三关 `跑包检查.py P13-W51` 于 absorb 共享树由集成收口员执行；本席在 worktree 实跑 runtime build、本包 suite、gates-five。
- 路由总量锚旧计数漂移（非本包引入；P04-W08 后基线 +14、本包 +2）：probe-b4-cases-deep cases exact 589（W23 时 573，+16；锚 491 旧，其余 42/43 PASS）；probe-113 M6 total=1709（W23 1693，+16；锚 1567 旧）；probe-c3-evidence cases 路由表 589 unique 且 `/evidence/confirm`、`/workbench/freshness` 各唯一 1 次（no-tools-growth 锚旧、mount/pool 因 worktree 缺本地忽略依赖 schedule-links/memory 12/14 为基线环境红）；probe-115 同基线红（pool=272，total=1709）。

## P13-W21 意图路由方法资产与案件页快捷搜索面板（A0617 主项＋G026/K0475 并入；2026-12-18）

### 来源、许可与取材方式
- **按主审改口 2026-12-13 独立按行为开发，不复制外部源码、不带入旧依赖**：
  - A0617 行为参照 `upstream-doc-ref` `source/out-tests/main/services/ai-assistant/intentRouter{,.types}.js`（该仓无许可文件＝NONE，未授予复制权；仅取 20 类任务/上下文范围/0.6 阈值/失败回 freeform 语义，提示词与实现均为自写，未复制任何源码行）。
  - G026 行为参照 `acl-matrix-ref` `backend/src/modules/chat/chat.intent.ts`（AGPL-3.0；未复制原件，六意图规则与示例按行为重写）。
  - 因未复制外部原件，本包不新增 LICENSE.txt/SOURCE.md，不引入 AGPL/NONE 代码；不把本包文件标为其他宽许可；改过的原文件未加文件头来源声明。
- **自有新写**：`plugins/dsh-engine/cases/assets/methods/intent-route/{intent-router.types.js,intent-router.js,prism-intents.js,capability-map.js,pi-llm-client.js,intent-service.js}`；`plugins/dsh-engine/cases/client/intent-search.js`；`shell-source/src/renderer/src/slots/plugin-client-boot.ts` 只读 `ctx.slots.hasPage(key)`；`probes/absorb-P13.suite.mjs` 末尾 `section('P13-W21', …)`。
- **复用现件不建第二源**：`ctx.modelText.complete` 真实窄实现（实核 `runtime/src/delegate/pi-delegate.ts:1108-1200`：只收 `model/messages/signal/timeoutMs`，纯文本无工具、不读 ThreadStore/记忆；不传 toolPolicy/memoryPolicy 等虚构字段）；飞行闸经 `ctx.connection.assertOutbound('pi-model-provider')`（serve-entry 回接 airplane gate）；流水可用性经 `businessRequest` 只读回环 `GET /api/juscite-calc/bank/txns?caseId=`；案件访问经 `registry.access.asActor/must`；快捷搜索数据源复用现 `/workbench/cases?q=` 与 `/cases/search`；页面启停事实源为真实 `sidebar.pages` 注册表；未新增第二组件库/全局命令面板/Next router。

### 本包改动清单
- `plugins/dsh-engine/cases/assets/methods/intent-route/intent-router.types.js`（new）：`ROUTING_CONFIDENCE_THRESHOLD=0.6`、`VALID_TASK_TYPES`（20 类，冻结）、`TASK_TYPE_ALIASES`（`contract_review`→`contract_review_opinion`、`general_chat`→`freeform_chat`）、`ENTRY_ALIAS_TASK_TYPES`（`document_draft`/`knowledge_search` 四入口别名兼容）、`CAPABILITY_MAPPING`（14 技能+financial 特例）、`NON_SKILL_TASK_TYPES`、`CONTEXT_SCOPE_VALUES`。
- `plugins/dsh-engine/cases/assets/methods/intent-route/intent-router.js`（new）：`routeIntent(input,llmClient)`（空/超 2000/非法 JSON/未知 type/置信度缺失→`fallbackRoute` freeform+reason；合法结果按 `inferContextScope` 固定范围；confidence<0.6 降级并回显原值；财务问句优先但须经流水可用性复核，无可用性降级不强指）；`inferContextScope`、`fallbackRoute`、`extractJsonFromResponse`、`buildIntentPrompt/buildUserMessage`、测试接口 `__test__.setFinancialSheetAvailabilityChecker/reset`。
- `plugins/dsh-engine/cases/assets/methods/intent-route/prism-intents.js`（new）：`detectChatIntent(text,{hasActiveInterview})` 六意图规则（顺序 fill→project→edit→generate→search→general；fill 仅活模板问答态命中键值/填充信号，无活态一律 general；中英规则齐备但英文不充中文准确率）；`INTENT_EXAMPLES`（六意图各两条中文明确示例）；`INTENT_ADVICE`（各意图不同范围/提示/确认要求，不写同构 prompt）；`intentAdvice`。
- `plugins/dsh-engine/cases/assets/methods/intent-route/capability-map.js`（new）：`CAPABILITY_MAP` 固定逐条写死（`financial_query`→`case-financial-rows`「走现案件流水表数据面」、`contract_review_opinion`/`contract_review`→`case-nonlit`「现合同审查（/nonlit/reviews）」、`document_draft`→`docs`「现文书起草入口」、`knowledge_search`→`knowledge-approved`「现知识批准检索入口」、`freeform_chat`/`general_chat`→`freeform`；其余 17 类固定 `{available:false,entry:null,note:'本机未安装对应执行能力，保持自由对话'}`）；`mapTaskType(taskType,context)` 支持 `visibleCase+financialRows/financialAvailable`、`slots/hasPage/pages/pageAvailable` 与 `disabled` 覆盖，未启用/未注册→available:false 且 entry:null。
- `plugins/dsh-engine/cases/assets/methods/intent-route/pi-llm-client.js`（new）：`createPiLlmClient({modelText,model,signal,timeoutMs=600000,assertOutbound,...})` 返回 `{complete(prompt)}`，只传真实接口字段 `{model,messages,signal,timeoutMs}`，用户指定模型缺省不发送；超时/取消透传信号。
- `plugins/dsh-engine/cases/assets/methods/intent-route/intent-service.js`（new）：`mountIntentRoutes(ctx,{registry})` 注册 `POST /api/juscite-cases/intent/route` 与 `/intent/cancel`；`explicit!==true` 直接 freeform『仅对明确请求做识别，普通聊天不预分类』；空文本 freeform 原因；规则段 general 直接 freeform 零模型；无具体模型不调用；飞行闸前置（离线/拒绝→freeform 带原因且零模型）；`createPiLlmClient` + `routeIntent`；`requestId` 隔离（相同在途 409 `request_conflict`）、每请求独立 AbortController（`/intent/cancel` 取消，迟到响应返 `{mode:'freeform',cancelled:true}`）、`recheck:true`+`taskType:'financial_query'` 跳过模型仅复核可见当前案 calc/bank/txns 流水；响应固定带 `{taskType,confidence,contextScope,reason,capability}` 及 `entry/note/intent/advice`；全程只读零写入；插件卸载时中止在途请求。
- `plugins/dsh-engine/cases/index.js`（modify）：import `mountIntentRoutes`；在 `mountCouriers` 之后调用 `mountIntentRoutes(ctx,{registry})`（inject 已含 `modelText` 未改）。
- `plugins/dsh-engine/cases/workbench.js`（modify，共享序 P02-W15→P13-W21）：`route('/cases')` 仅当带 `limit` 时显式分页（正整数 1..200 否则 400 `limit 须为正整数`；`offset` 非负整数越界/非整数回 0；返回 `{cases,total,offset,limit}` 真 total）；无 `limit` 保持旧契约（完整列表 `{cases,count,applied}`）与既有 `page/pageSize` 行为。
- `plugins/dsh-engine/cases/registry.js`（modify）：`CasesRegistryStore.search(query,{all:true})` 返回权限过滤后的全部匹配（不改默认调用语义）；`/cases/search` 权限过滤（+workspace 过滤）后按 `limit`（默认 200、上限 200、非法 400）与 `offset`（越界回 0）分页，返回 `{cases,count,total,offset,limit,q}` 真 total。
- `plugins/dsh-engine/cases/client/intent-search.js`（new）：`QuickSearchPanel`（Ctrl+K/搜索按钮打开；输入 ≥1 字并行 `/workbench/cases?q=…&limit=30` 与 `/cases/search?q=…&limit=30`；每源独立 `共 N 条（显示前 30）`/`失败原因：…`/`结果超过30条，请输入更具体关键词`；合并行 `标题 · 案号 · 当事人 · 承办`，点击走现有 `open(id)` 并关闭；↑/↓/Enter/Esc，Esc 还原打开前 `document.activeElement`；纯函数 `nextSearchIndex`/`formatSourceCount`/`quickSearchRowLabel`）；`IntentSuggestBar`（任务输入 + 用户填写具体模型 ID + button('识别任务类型')→`POST /intent/route {explicit:true,model,caseId,hasActiveInterview,requestId}`；按 `entry`+真实 `hasPage` 判断是否渲染建议按钮：`case-nonlit`→非诉页、`docs`→`docs-writing`、`knowledge-approved`→`juscite-knowledge`、`case-financial-rows`→点击先 `recheck` 后 `bank-import`；建议仅点击才 `onNavigateApplication`，不自动执行；`mode freeform`/低置信度/未知 type 文案含「保持自由对话」；Esc 在途调 `/intent/cancel` 且忽略迟到响应；纯函数 `suggestionInfo/summaryOf` 内联）。
- `plugins/dsh-engine/cases/client/cases-client-source.js`（modify，共享序 P13-W51→P13-W21）：import `QuickSearchPanel/IntentSuggestBar`；CaseApplication 顶栏加「快捷搜索」按钮、`Ctrl+K` 监听、顶栏一次挂载 `IntentSuggestBar` 与 `QuickSearchPanel`（`open(id)` 复用、`hasPage` 由 apply 传入）；apply 的 `juscite-cases-workbench` slot 工厂传只读 `hasPage`（`ctx.slots.hasPage`）；export 追加两组件。未改既有页签/组件。
- `plugins/dsh-engine/cases/client/cases-client.js`（生成物）：`node packaging/scripts/build-dsh-client.mjs ...` 单次重建（单 factory、React 宿主 external 不变）。
- `plugins/dsh-engine/cases/package.json`（modify）：`files` 追加 `"assets/methods/intent-route/"`。
- `shell-source/src/renderer/src/slots/plugin-client-boot.ts`（modify，主审改口准许）：import `listFamilyEntries`；`buildClientCtx.slots` 暴露只读 `hasPage(key)`（查 `sidebar.pages` 真实注册表 key，含空/非字符串保护）。
- `plugins/dsh-engine/PROVENANCE.md`（modify）：本节。`probes/absorb-P13.suite.mjs`（modify，只在本包末尾追加）：`section('P13-W21', …)`。

### 偏差与裁定记录
- 主审改口 2026-12-13 覆盖旧照做清单：不逐字节复制 doc-practice-ref/Prism，改为行为独立实现；改用真实 `ctx.modelText.complete`（保留 `pi-llm-client.js` 文件名与 `{complete(prompt)}` 形状）；`/intent/cancel` 为改口「请求取消」所需新增；`workbench/cases` 无 `limit` 保持旧契约（施工单原文默认 30 被改口明确撤回），快捷请求显式带 `limit=30&offset`；`/cases/search` 权限过滤后分页+真实 total；页面可用性按真实 `sidebar.pages` 注册表（`slotKey=docs-writing/case-nonlit/juscite-knowledge/bank-import`），`financial_query` 还需当前案可见且 `calc/bank/txns` 同案已导入行存在（点击建议时再次 recheck）。
- 四入口兼容：20 类 canonical 保留；`contract_review` 归一化 `contract_review_opinion`；`document_draft`/`knowledge_search` 作为额外入口别名可被模型返回并映射 `docs`/`knowledge-approved`；`contract_review_opinion` 映射 `case-nonlit`。`freeform_chat`/`general_chat` 映射 freeform。
- 财务可用性只在 route 层按真实回环数据判断；`routeIntent` 内部提供 `checkFinancialData`/`financialDataAvailable`/`__test__` 检查器；无流水/无可见案/不存在案均降 freeform 并保持自由对话，不指向伪数据。
- 响应字段：始终含 `{taskType,confidence,contextScope,reason,capability}`（含低置信度 0.59 原值、非法 JSON/未知 type 的 fallback 原因）；规则段 general/未 explicit/空文本零模型；离线飞行闸在模型调用前判定，零模型并回 `offline:true`。

### 许可与边界
- 未读取/执行私人仓；未写主仓/装机版/userData/_archive；无 remote 不 push；未改 `packaging/THIRD-PARTY-NOTICES.md`（生成物）；未新增 `packaging/assets-src` 资产（无需 gen-assets-manifest）。独立新写实现不含第三方复制代码，不标宽许可。

### 验证现状（本席 worktree 实测；正式三关由集成收口员在共享树执行）
- `node probes/absorb-run.mjs P13 P13-W21` 通过（1/1，含后端路由/分页/20 类/G026 六意图/反例/取消/中止/并发/重启、jsdom UI 全流程、真实 boot 链五份单 factory 客户端与文书/知识/视频页实际开页）；`node packaging/scripts/build-dsh-client.mjs ...` 退出 0；`node runtime/node_modules/typescript/bin/tsc -p runtime/tsconfig.json` 退出 0；`node tools/gates-five.mjs` runtime-tsc/shell-source-tsc/host-route-table/b2-a4 PASS，`b9-consistency` 因 worktree 未检入 `docs/internal/HANDOFF.md`（absorb 有该未跟踪文件）基线红（非本包）。
- 路由数量锚旧计数漂移（非本包失败）：`probe-b4-cases-deep` cases exact 591 unique（P13-W51 记录 589，本包 +2 `/intent/route`、`/intent/cancel`；锚 491 旧）；`probe-113` total=1711（W51 1709，+2；锚 1562 旧）；`probe-115` total=1711（+2）；`probe-c3-cases` 路由表含新增两路由唯一、mount 受 worktree 缺 schedule-links/memory 本地忽略依赖（`@js-temporal/polyfill`、MemOS dist）基线红导致 pool=272 及旧 39 路由锚红；均如实保留不改旧断言。
- 真实模型/真实账户/OAuth/外部网络/真实 calc 账户链路 NOT_RUN（合成 `modelTextComplete` 与合成 calc/bank/txns 对端，零非回环出站）；Electron/EXE 端到端 NOT_RUN；知识/记忆检索批准子集未接（A1221 依赖，快捷搜索只显示案件源，不拉知识正文/记忆）；team 模式未单独实测（复用 registry.access.asActor/must 与 visible 过滤，本地单用户全绿）。

## P13-W176 butler 任务框架、任务路由回执、通知偏好与续期/巡检简报（2026-12-18；A0548/A0554/A1183/K0247/U0164）

### 来源、许可与取材方式
- **A0548** 来源 `dunning-billing-ref-org` `dunning-billing-ref-server/dunning-billing-ref-server-war/src/main/java/com/jdimension/dunning-billing-ref/timer/`（8 个 Timer 任务实测；AGPL-3.0）：只作为任务清单/独立周期启停/清理条件的来源线索与行为参考，**未复制原件**；本包全部新写（modify_existing：`plugins/dsh-engine/butler/index.js` 既有 60s tick/巡检/通知/域存储之上扩展任务型框架）。
- **A0554** 来源 `org-lifecycle-ref` `lib/org-lifecycle-ref_doc_web/router.ex:284-286` + `channels/notification_channel.ex:24-40`（AGPL-3.0）：只引用事件目录、个人/组织偏好边界、接收者投影与已读语义；**未复制原件**，不搬 Phoenix/WebSocket、不做实时房间（多人收件隔离仅待 A0550 真实身份授权子集，本轮个人域先行）。
- **docassemble** `webapp/cron_tasks/cli.py`（MIT）：只引用过期问卷/非活跃用户清理条件（用户已录保留策略、先预览后精确清理）；**未复制原件**。
- 取材方式：modify_existing；本包不取复制原件（只引用行为或全部新写），无随包外部资产，故不新增资产目录 `SOURCE.md`/`LICENSE.txt`，`packaging/THIRD-PARTY-NOTICES.md` 未手改、未新增 `packaging/assets-src` 资产（无需 gen-assets-manifest）。所有新写代码沿仓库既有 MIT 许可，不将任何第三方原件标为宽许可。

### 交付文件与真实接线（主审改口 2026-12-13）
- `plugins/dsh-engine/butler/maintenance.js`（new）：七类维护任务 `mail/directory/backup/queue_cleanup/inactive_accounts/questionnaire_cleanup/renewal` 定义与 `createMaintenanceService`（逐任务独立 `setInterval`、`registerMaintTask/startMaintTask/stopMaintTask` 语义经 `setTask`、重复启停无双定时器、`dispose` 统一清空、重启对 `next_due<=now` 的启用任务补跑一次并落 `maint_runs` 账、不连补多次）。清理类任务只经授权 owner 先 `previewCleanup`（内存令牌、不落盘/不跨进程保存）再 `cleanByPreview` 精确执行；缺 owner/身份不明/权限不足（401/403/404/503/owner_unavailable）一律 `blocked`，不当空集合成功；`parseMaintTask` 校验落库行。
- `plugins/dsh-engine/butler/patrol-reports.js`（new）：K0247 `buildRenewalBrief`（0–13/14–44/45–89 分桶、缺日期单列、overdue/outOfRange、全清仅空且成功且未过旧、`read_failed`/`unauthorized` 与全清区分、`lastSyncAt>30天` stale 且 allClear=false、IP grace/lapsed 单列）与 U0164 `diffVdrInventory`（首扫建基线，后续只报新增；失败由调用方不推进水位）、`buildSkillsComparison`（仅本地已装/可装、network:false）、`buildSpecialReview`/`buildPlaybookProposals`（一次性例外入历史但排除统计，playbook 只拟议稿）、`evaluateEmployment`（只用已核期限与实际工时；缺期限→pending_verification，无工时→stopped，不落默认工时；法源/责任人分列）、`buildPolicyDiffDraft`（只草稿 applied:false）与域表行校验。
- `plugins/dsh-engine/butler/notifications.js`（modify）：`NOTIFICATION_KINDS` 追加 `doc_share/comment/review_pending/status_change/batch_done/batch_failed` 与 `renewal_brief`（K0247 即时/周报通知分类）；`notifications` 同表迁移 `source_key/source_revision` 列；`recordEvent`（sourceId+revision 必填，同 `(kind,source_key,source_revision)` 去重不新增不重复计未读，新 revision/signature 重新提示）；`recordPatrol` 兼容并接新事件去重；同库 `notification_prefs(kind,channel,identity,enabled,scope='personal')` 与 `setPref/getPrefs/catalog/isEnabled`（无效 kind→`notification_invalid_kind`、无效通道→`notification_invalid_channel`、组织级→`notification_pref_scope_unsupported`、他人身份→`notification_pref_identity_forbidden`）；`list/counts` 按当前身份个人偏好过滤 `inApp`；已读语义保持 `markRead` 只改 `read_at`。
- `plugins/dsh-engine/butler/tasks.js`（modify）：导出 `TASK_ROUTE_VERSION='juscite.butler.task-route/v1'`、`taskRouteSha256`、`deriveTaskRouteReceipt`；宿主 exact `GET /api/juscite-butler/tasks/route?id=&caseId=`（改口路径）纯 GET 零写：只读现待办行，要求 task.caseId 与请求 caseId 严格相等、状态非取消/删除、现案件 provider 授权可读（`/api/juscite-data-provider/cases?id=` 200），任一不满足 404 `{ok:false,reason:'task_route_unavailable'}` 不给部分信息；成功回 `{ok:true,taskRouteVersion,caseId,taskId,taskRouteSha256}`；sha=SHA-256(UTF-8 JSON `["juscite.butler.task-route/v1",caseId,"case-workspace",taskId]`)，不含标题/到期日/路径/线程/模型内容。
- `plugins/dsh-engine/butler/index.js`（modify）：`SETTINGS_DEFAULTS` 增 `launchWindowDays=30`、`patrolCaseId=null`、`maintenanceRetention`；`DOMAIN_DEF` 增 `maint_tasks/maint_runs/renewal_ledger/renewal_state/vdr_snapshots/vdr_watermarks/review_tags`（本包域账本）；`ownerCall`（`config.maintenanceOwners` 可信同进程注入或回环 HTTP owner 路由，后台以 `x-juscite-service-actor:butler-maintenance` 独立服务身份、绝不带页面 cookie；缺 owner→blocked）；接线并注册新路由：`/maint/tasks` GET/POST、`/maint/preview-cleanup` POST、`/maint/clean` POST、`/renewal/brief` GET/POST（POST 发 0–13 即时通知+按 weekKey 去重周报+IP grace/lapsed 即时通知）、`/renewal/ledger` GET/POST（人工确认台账，绑定 taskId 校验存在与 caseId 一致但不改 tasks 行）、`/patrol/report` GET/POST（VDR 差量+授权校验+水位、技能本地比较、专项例外、雇佣未配置、launch、reg 草稿、playbook 拟议）、`/patrol/vdr-snapshot` POST（需案件授权）、`/patrol/exception-tag` POST（人工确认、绑定待办不改待办）、`/notifications/catalog` GET、`/notifications/prefs` GET/POST；`runPatrol` 在选定案卷时附带 `patrol_report.vdr` 只读摘要；`ctx.effect` 清理 `maint.dispose()`。
- `plugins/dsh-engine/butler/client/maintenance-panel.js`（new）+ `client/butler-client-source.js`（modify）：待办页「任务维护与巡检」入口展开 MaintenancePanel（七类任务行/周期/启停/最近运行/最后错误/清理预览数量与 blocked 提示；通知偏好事件×通道个人作用域徽标与邮件未配置；续期三桶/缺日期/签署锚点打开原件/allClear/stale/失败态；巡检报告 VDR 水位差量、技能本地比较、专项例外统计、雇佣未配置、launch 30 天可见可改、reg 草稿、playbook 拟议）；通知中心 labels/symbols 补新分类并显示来源+revision；`client/butler-client.js` 由 `node packaging/scripts/build-dsh-client.mjs plugins/dsh-engine/butler/client/butler-client-source.js @juscite/dsh-butler/client plugins/dsh-engine/butler/client/butler-client.js` 单次重建（保持单 `window.__ModuleLoader__.load` factory、React 宿主 external）。
- `plugins/dsh-engine/butler/package.json`（modify）：`files`/`exports` 追加 `maintenance.js`、`patrol-reports.js`。
- `probes/absorb-P13.suite.mjs`（modify，仅末尾追加本包段）：`section('P13-W176', …)`。

### 偏差与裁定记录
- 主审改口 2026-12-13 覆盖施工单三/四节字面：A1183 承载路由为 exact `GET /tasks/route?id=&caseId=`（非 `/tasks/:id/route`、非 `/tasks/continuity`）；允许新增 `maintenance.js`、`patrol-reports.js`、`client/maintenance-panel.js` 及 `package.files`；七类任务按`邮件、目录、备份、队列清理、非活跃账户、过期问卷、续期`；清理只经授权 owner 按策略先预览、精确执行、保留受保护行，缺 owner/身份不明/权限不足 blocked；个人域先行（A0550 多人身份未就绪不接团队/房间）；续期与专项标签用绑定待办的人工确认台账，不改原待办；VDR 需授权且来源完整才推进，缺失不伪称全清。
- 队列清理默认接现 owner 面 `GET /api/juscite-workspace/maintenance`（预览 items）与 `POST /api/juscite-workspace/maintenance/clean`（逐项 `{id}` 精确清理）；邮件/备份默认读现 owner 面；目录观察（P12-W13 未交付）、非活跃账户、过期问卷的 owner 路由尚未交付时默认回环 404 → 任务/预览 `blocked`（不冒充空集合成功）；合成 owner 经 `config.maintenanceOwners`/直接构造 service 实测。
- 通知偏好新增 `renewal_brief` 分类用于 K0247 即时/周报；服务层具名 `NotificationError.code` 为 `notification_invalid_kind` 等，HTTP 400 经 runtime router `projectApiError` 投影后 `code` 归一为 `invalid_request`、原消息保留（运行时不改）。
- 续期 `renewal_state.lastSyncAt` 取台账写入/确认时间而非简报读取时间；>30 天标 stale 且不出全清/不发周报；读失败/未授权不推进任何状态；读通知只改 notifications 表 `read_at`，不改台账与原待办。
- VDR 本地快照存本包域 `vdr_snapshots`（缺外部连接提示导入快照），报告先按请求态 provider 核案件授权，水位 `vdr_watermarks` 只在上次成功且 `complete:true` 的读取后推进；首次成功只建基线（不报旧项），第二版只报新增，失败/不完整/未授权不推进，重跑不重报。
- 雇佣核对仅纯函数与报告 `not_configured` 面（无合法授权/域配置不跑、不接 HRIS、不落默认工时）；reg 仅 `policy_diff` 草稿（`applied:false`）；playbook 仅 `proposed_only`，一次性例外不纳入统计。

### 许可与边界
- 未读取/执行私人仓（legal-cn-anonymizer/lccc/jc/juris-calculus/patrol/harness）；未写主仓/装机版/userData/_archive；未做任何真实清理/真实发送/真实联网；无 remote 不 push；未新增资产与第三方通知。
- 所有断言使用合成材料：合成任务/owner、合成待办/案件 provider、合成续期台账、合成 VDR 快照、合成评论/期限事件；Electron/EXE 端到端、真实模型/账户、真实外部 CLM/邮箱/备份/Mac 守护均 NOT_RUN。

### 验证现状（本席 worktree 实测；正式三关由集成收口员在共享树执行）
- `node probes/absorb-run.mjs P13 P13-W176` → PASS（1/1）；`node probes/absorb-run.mjs P13 P13-W17` → PASS（1/1）；`node probes/absorb-run.mjs P13 P13-W151` → FAIL，来自 `plugins/dsh-engine/docs/upstream/juscite/pi-adapter.js` 与 `plugins/dsh-engine/workspace/research/pi-adapter.js` 字节差（HEAD 既有基线红，本包未改这两文件；worktree `git status` 仅本包 10 文件）。
- `runtime` 在 worktree 以 `node runtime/node_modules/typescript/bin/tsc -p runtime/tsconfig.json` 编译 dist 退出 0（未跑会写共享 node_modules 的 apply-pi-sdk-patches）；客户端 `build-dsh-client.mjs` 退出 0；本包新增文件 `node --check` 均通过。

## P12-W08 合同台账：律师委托/收费合同主档·补充协议·文件夹绑定·目录自动捕获（2026-12-18；A0176/A0085/A0087 并入/A0247 并入）

### 来源、许可与取材方式
- 来源登记（逐件保留，仅作来源线索与行为契约，未打开/读取竞争原码，未复制任何第三方文件）：
  - A0176：legal-rules-cn-ref `backend/apps/contracts/api/contract_api.py:86`（contracts/README.md:7，127 操作）；`Contract` 字段组 fixed_amount/risk_rate/representation_stages/law_firm_oa_*（models/contract.py:64–83）为律师委托／收费合同台账，非企业 CLM。
  - A0085：legal-rules-cn-ref `backend/apps/contracts`（SupplementaryAgreement，contracts/README.md:10；`models/supplementary.py:16`/`:52` 补充协议与独立参与方）。
  - A0087：legal-rules-cn-ref `backend/apps/contracts folder_binding api`（contracts/README.md:11；`services/folder/folder_binding_service.py:56/:115` 保存前重查）。
  - A0247：legal-rules-cn-ref `backend/apps/cases folder_scan_api`（cases/README.md:12，CaseFolderScanSession；`services/material/folder_scan_service.py` 状态机转写）。
- 来源仓库识别许可 MIT，本包全部为本仓自写实现（行为/契约转写，非逐字节复制）；未新增资产目录，未新增 `SOURCE.md`/`LICENSE.txt`，未改 `packaging/THIRD-PARTY-NOTICES.md`（生成物）与原有通知，未把任何文件标为 MIT 以外宽许可。
- 取材方式：复制后适配（原算法/状态机/唯一约束语义转写到现 cases registry node:sqlite 物理库 `cases.db`）。不搬 PG 咨询锁（改 SQLite BEGIN IMMEDIATE + UNIQUE 列）、不复制 Django simple_history（改 contract_history 表 before/after 全字段 JSON + changed_by）、不接云盘 provider（缺 provider 明确不提供）。

### 交付文件与真实接线
- `plugins/dsh-engine/cases/contracts.js`（modify，本包只在文件尾追加 P12-W08 段，不动 P02-W14/P03-W09/P04-W03/P06-W07/P08-W06 既有段）：
  - `w08EnsureSchema` 建 contracts/contract_parties/contract_history/supplementary_agreements（部分唯一索引 `ux_supplementary_agreements_name` WHERE name<>''）、supplementary_agreement_parties（UNIQUE(agreement_id,client_id,role,name)）；
  - `generateContractNo(db, year)`：事务内扫 `HT{year}-%` 最大后缀 +1（`HT{year}-NNNN`），写 UNIQUE 列；锁/唯一冲突整次回滚 `contract_no_conflict` 409；
  - `createContract`/`updateContract`/`deleteContract`/`archiveContract`/`listContracts`/`contractHistory`：金额固定费/风险比例以非负十进制字符串保存绝不转浮点（`/^\d+(?:\.\d{1,4})?$/`）；representation_stages 闭集 planned/delivered_file/delivered_confirmed，delivered_confirmed 须 `manualConfirm:true`（有交付文件只落 delivered_file + derivedHint 派生提示，人工状态独立）；更新/归档写 before/after 全字段历史与 changed_by，CAS 旧 expectedRevision 409 revision_conflict；有案件关联删除 409 contract_case_linked；归档只置 archived 不静默结案、不动案件；
  - `listSupplementary`/`createSupplementary`/`updateSupplementary`/`deleteSupplementary`：补充协议独立于主合同（不覆盖主合同 parties/客户行/revision）；非空名同合同唯一 409 supplementary_name_conflict，空名多条；参与方按 UNIQUE 去重插入，client_id 逐一经 `clients.get` 核实，任一非法整次回滚 `invalid_client`（HTTP 400 经 runtime 投影 code=invalid_request、message 保留）；
  - `p12w08MountContracts(ctx, registry)`：全写面 CAS（update/delete/archive 合同 revision；supplementary create 合同 expectedRevision，update/delete 协议 revision）；返回 service（getContractRow/setBindingHook 供 folders 绑定重查与 deferred 绑定），路由前缀 `/api/juscite-cases/contracts/retainer*`（GET list/?id=、POST 创建/update/delete/archive/supplementary create|update|delete、GET supplementary/history）。
- `plugins/dsh-engine/cases/folders.js`（modify，W07 之后追加）：`mountCaseFolders(ctx, registry, deps={})` 第三参读 `deps.contracts`；`w08EnsureBindingSchema` 建 contract_folder_bindings/contract_scan_sessions + 索引 (owner_type,owner_id,status)；`previewContractBinding`/`bindContractFolder`：同步 lstat/realpath 真实检查，越出 cases.caseRoot、相对路径含 '..'、符号链接、目录不存在、非目录、其他合同占用分别具名拒绝（400 folder_out_of_root/folder_symlink_rejected/folder_not_directory、404 folder_not_found、409 folder_occupied）；绑定事务内重查合同存在/active 未归档/未绑定/类型未变（expectedCategory→409 contract_type_changed）；同名合同候选以 contractNo 可分辨可改选；不隐式建目录；`createContractScanSession`/`confirmScanCandidates`：状态机 pending→running→classifying→completed（无 OCR 配置 postprocess=not_configured，progress 封顶 99；确认完成 100）/确认失败保留 staged/读取失败转 failed 写 error；同 (owner_type,owner_id) 活动会话同 scope/root 复用、改 scope 409 scan_scope_conflict、改 root 409 scan_root_conflict，completed/failed 旧会话不阻挡新扫描；重扫对照已有稳定资源身份（evidence sourcePath/name+sha256 与 evidence_records 关联表 fid/name）只把新文件成候选；确认逐候选重核根范围/源版本(size+mtime+sha256)/可见性，先写 `.part` 暂存再双库事务插 evidence 行+会话（失败全滚并清暂存/正式文件）→409 scan_confirm_failed 且无半批材料；重复确认已入卷同来源 0 新增；路由 `/folders/contract-binding/preview|bind`、`/folders/scan/start`、`GET /folders/scan`、`/folders/scan/confirm`。
- `plugins/dsh-engine/cases/index.js`（modify）：import `p12w08MountContracts`（mount 名重名加本包前缀）；apply 内先 `const retainerContracts = p12w08MountContracts(ctx, registry)`，再 `mountCaseFolders(ctx, registry, { contracts: retainerContracts })`（contracts.js 不 import folders.js，无循环依赖）。
- `plugins/dsh-engine/cases/package.json`（未改）：`contracts.js` 已由 P02-W14 写入 files 数组（位于 "folders.js" 之后已有），不重复插入。
- `plugins/dsh-engine/cases/client/cases-client-source.js`（modify，W07/PREP-01 之后追加）：`ContractsTab`（q/category/archived 过滤、新建/编辑表单含客户 /clients/profiles 与案件 /workbench/cases 下拉、fixed_amount/risk_rate/representation_stages 逐行 名称+状态+人工确认+有交付文件、律所 OA 字段、documentId/revision 引用、expectedRevision 409 提示、行内展开显示 history 前后值与 changed_by、企业交易合同分域展示不渲染律师费语义）、`SupplementaryPanel`（独立参与方 主体下拉+角色、名称可空、整批错误不半保存、编辑/删除）、`FolderBindingPanel`（预览绑定/拒绝原因/占用合同、同名候选可改选、仅重试绑定按钮、已绑定显示 root_path 并挂扫描面板）、`ScanSessionPanel`（状态徽标、progress 数字、候选复选框+确认入卷、失败 error+重扫）；CaseApplication 增加「合同台账」页签；export 追加四组件；`client/cases-client.js` 单次重建（单 factory、React 宿主 external 不变）。
- `probes/absorb-P12.suite.mjs`（modify，仅末尾追加 `section('P12-W08', …)`）：含 14 条本包 exact 路由在册/逐路逐法/无重复 path 断言、全业务场景、rig.reopen 真实宿主装载/卸载/重装载恢复断言与客户端源码/构建产物标记断言。
- `plugins/dsh-engine/PROVENANCE.md`（modify）：本节。

### 偏差与裁定记录（施工单 vs 现网共享文件冲突）
- 路由前缀冲突：施工单字面 `GET/POST /api/juscite-cases/contracts` 已被 P06-W07 `mountCaseContracts` 的 `GET /api/juscite-cases/contracts` 占用，且 P04-W03 占用 `/api/juscite-cases/contracts/{save,item,list}`；G2 柜台同 path 重复注册直接拒挂（`duplicate exact Fetch route`）。按施工单「重名的导出改用本包前缀」与共享文件先读现状，本台账整组路由收拢到 `/api/juscite-cases/contracts/retainer*`（9 条）且 mount 导出改名 `p12w08MountContracts`；contracts.js 既有 P06/P04 段零改动。
- 企业交易合同分域：`category='enterprise_trade'`（A0022 域）强制 fixed_amount/risk_rate/representation_stages/law_firm_oa_* 为空（写入非空即 400 invalid_request）；API 标 `feeSemantics='enterprise_trade_a0022'`，retainer 标 `lawyer_retainer`；两者可共关联 `case_id`/`document_id` 稳定 ID。UI 按类别分域展示，企业行不渲染律师费/风险比例语义。
- 确认为两库手动两段事务（cases.db 会话 + evidence.db 证据行）：先写暂存文件，任一失败双库回滚并删暂存/正式文件；不引入跨库 ATTACH 或第二文件库；W10 materials.js 登记函数尚未建，本包先以 `registry evidenceStore.insert` 落证据行（W10 建材料关联表后由其补挂）。
- 环境基线（fresh worktree，非本包弄红）：`probes/out/` 被 .gitignore 忽略需先建目录（建后 W01/W02/W91/W03 转绿）；`runtime/dist` 需在 worktree 以 `tsc` 现编译；worktree 缺被忽略的 `plugins/dsh-engine/cases/node_modules` 安装件，构建客户端前只读复制该依赖目录到 worktree（不入库，构建后删除），否则 esbuild 经 shell-source 绝对路径给依赖起名导致 `cases-client.js` 全量符号重编号/绝对路径外泄（已改回相对路径、生成物 diff 仅 +639/-2）；`memory/upstream/MemOS/dist` 与被忽略的 `@js-temporal/polyfill` 等全池依赖在 fresh worktree 缺失，导致 P12-W86 与 113/c3/115 全池段环境红；P12-W04 内容检查红（worktree 检出文件换行/末字节差，本包未动 skills 目录）；均非本包改动引起。

### 验证现状（本席 worktree 实测；正式三关由集成收口员在共享树执行）
- `node probes/absorb-run.mjs P12 P12-W08` → PASS 1/1（含真实宿主 absorbRig 装载/卸载/再装载 reopen、14 条路由在册、全部验收断言与客户端构建产物标记）。
- `node probes/absorb-run.mjs P12`（整组，建 `probes/out` 后）→ 13/15：PASS W01/W02/W19/W91/W03/W80/W24/W92/W14/W05/W23/W07/W08；FAIL W04（worktree skills 内容/换行基线）、W86（worktree 缺被忽略 MemOS/dist 依赖，环境基线）；本包 W08 与相邻 W07 全绿。
- `node packaging/scripts/build-dsh-client.mjs plugins/dsh-engine/cases/client/cases-client-source.js @juscite/dsh-cases/client plugins/dsh-engine/cases/client/cases-client.js` → 退出 0（单 factory、React external、产物已更新）。
- `node runtime/node_modules/typescript/bin/tsc -p runtime/tsconfig.json` → 退出 0（worktree 生成 runtime/dist，未提交）。
- 路由口径复核（改路由面）：`probe-b4-cases-deep` 42/43（唯一失败 mount/count 锚 491 旧：实际 cases exact 路由 len=605/unique=605/methodOk=true，较 P13-W21 记录 591 +14 即本包新增，未破唯一/方法）；`probe-113` 26/29、`probe-115` 44/47、`probe-c3-cases` 41/50，失败均来自 worktree 全池缺被忽略依赖（schedule-links 的 @js-temporal/polyfill 等）与旧总量锚（275/1567/39）环境/基线红，非本包路由或断言破坏；本包 14 条 exact 路由逐路逐法与全表 path 唯一已在 W08 段内直接断言。
- NOT_RUN：Electron/EXE 端到端与真实壳内四面板人工点击走查（仅源码+打包产物标记断言）；真实模型/真实账户/OAuth/外部网络/云盘 provider（全程隔离合成，无模型/无外网）；team 多人权限模式（单用户 local 实测）；真实 PDF 解析/OCR（本包无 OCR 配置，合成 PDF 字节仅作扫描文件名/哈希身份）。

## P12-W87 MCP 直配与随包图表可选件（D009 / C010 负向验收 / U0130 现有实现验收；2026-12-18）

### 来源、许可与取材方式
- D009：来源 `补读源码/Flint现成包/source/package` → `packaging/assets-src/mcp/flint-chart-mcp`，npm 官方 `flint-chart-mcp` 1.2.0（Microsoft Corporation，MIT，原 `LICENSE`/README/dist/assets/node_modules/package-lock 保留）。整目录原字节复制（8618 文件，196 个顶层已安装包闭包），未改任何上游文件、未加文件头；仅新增 `SOURCE.md`、`LICENSE.txt`（上游 LICENSE 同字节副本）与根 `.gitignore` 的 node_modules 例外。许可全文与第三方依赖声明见该目录 SOURCE.md 及各依赖自带 LICENSE；原生绑定 resvg 2.6.2 MPL-2.0 / napi-rs canvas 1.2.1 MIT 原样保留，不宣称已完成逐组件法律审查。
- 入口固定 `node dist/cli.js --transport stdio --disable-file-reference`，不启用 CLI 的 HTTP 模式；`resolveDataSource` 拒远端 data.url，`--disable-file-reference` 拒本机 file/路径 data.url，数据仅 inline `data.values`。
- C010（裁定不做·留负向验收）：沿用本仓既有 `McpConfigurationOwner`（唯一 mcp.json）、runtime MCP 发现/调用审批与本机技能库；不建第二 mcp.json 存储，不恢复商城/匿名推荐/自动安装/npx 运行时安装，MCP 设置页保留手动直配（本机 stdio 与显式远端）和遮罩语义。
- U0130（现有实现·仅验收）：外部 aixllaw/qcc/元典查询工具与更新源未访问真实账号/生产密钥/真实安装器；合成断言覆盖未登录/超时/欠费/部分返回、快照不落原 Key、失败或 SHA-512 不符的更新不入暂存不启动安装器、未验签 manifest 不授予强制策略。真实外部服务与发布者签名为 NOT_RUN/UNKNOWN。
- 参考 MCP 官方 TypeScript SDK stdio 协议（现有 runtime 依赖 @modelcontextprotocol/sdk 1.32.2），未复制其他竞品原码。

### 交付文件与真实接线
- `packaging/assets-src/mcp/flint-chart-mcp/`（new）：前述整目录原件 + SOURCE.md/LICENSE.txt；随 EXE assets-src 映射落 `resources/mcp/flint-chart-mcp`。
- `shell-source/src/main/flint-chart.ts`（new）：`contract` 核 realpath/package.json name+version=flint-chart-mcp/1.2.0/dist/cli.js/原生件/字体与固定 node；`matchesFlint` 严格匹配固定 server 形状（同名伪装/额外 env/改 args 均拒）；`installFlint` 只接受 `'flint-chart'`，提权后写入唯一 McpConfigurationOwner、强制重连并核验 catalog 中 flint-chart connected 且 9 工具具名全部在列，失败回滚配置并返回具名错误。
- `shell-source/src/main/ipc.ts`（modify）：`mcp:install-optional-package` 接 `installFlint`（成功记 native audit）；`deepseek:config:write` 对 flint-chart 条目做 `matchesFlint` 校验，不匹配抛 `mcp_install_refused`；其余既有 MCP 读写/遮罩/提权语义不变。
- `shell-source/src/main/index.ts`（modify）：ShellContext 注入 `flint={root, node}`（打包 process.resourcesPath + 私有 Node，开发 packaging/assets-src + 私有 Node）。
- renderer：`PluginMarketplaceView.tsx` 下线推荐 npx MCP 条目与 Flint 下载式构建器，插件页默认技能面、MCP 页签跳设置 mcp；`settings-section-mcp.tsx` 增随包图表启用并核验按钮（真实调用 installOptionalMcpPackage）、本机 stdio 手动连接（保存默认停用、取消编辑）与图表导出（render_chart SVG/PNG + 来源/原始数值 JSON 回读）；`settings-section-agents.tsx` 去掉 stdio 命令 npx 缺省；`SettingsView.tsx`/`settings-section-model.tsx` 接 settingsSection=mcp 直达与 mcp 上下文；`mcp-server-policy.ts` 移除 flint-chart 联网归类。
- 测试与基线：`PluginMarketplaceView.test.ts`、`mcp-server-policy.test.ts`（主审改口 2026-12-14：显式拒 npx/离线可用/受信固定入口/同名伪装拒绝，其他服务断言保留）；`packaging/scripts/gen-assets-manifest.mjs` 增 mcp 盘点根；`packaging/scripts/gen-notices.mjs` 增 Flint 声明节；`packaging/hashes/assets.sha256` 由 gen 刷新；`probes/absorb-P12.suite.mjs` 末尾追加 `section('P12-W87', …)`。

## P14-W72 个人清单同步与任务事件

核对 case-collab-ref 231b281ae50d01828acc7bc07cee4f50664584f9，src-tauri/src/ticktick/{mod.rs:1-13,client.rs,state.rs} 为成员来源线索。根 LICENSE 与 NOTICE 标注 Required Notice: Copyright © 2026 江苏case-collab-ref(无锡)律师事务所 · case-collab-ref (https://lawtools.top)，PolyForm Noncommercial 1.0.0，商业用途须另获书面授权。仅核对其功能边界，未复制或翻译其源代码、测试、素材或明文凭据设计。按公开 OpenAPI 约定与本地任务模型独立实现于 butler/ticktick.js、tasks.js、index.js 和现有待办页。公开协议查阅 https://github.com/jmchilton/ghticktick/blob/main/docs/ticktick-api.md ，不采用其实现。A1040 只取事件增量和验收场景，以宿主现有授权、SQLite WAL 同事务触发器和分案轮询实现，无新增外部包。

## P06-W04 ContextGem 类型化概念层：七类概念列、对象概念、三模态抽取、提示词与可选 SaT 分段（2026-12-18）

- **来源与许可**：contextgem 1.7.0（Apache-2.0，20261206_克隆）。本包复制适配 `internal/base/concepts.py`（`_Concept` 68–169、七类概念类 173–1162）、`internal/items.py`（25–284）、`internal/typings/types.py` 38–40、`internal/utils.py`（93/101/405–427/500–512/1422–1648/1651–1668/1714–1743）、`internal/base/documents.py` 535–711、`internal/base/paras_and_sents.py` 90–144、`internal/prompts/extract_concept_items.j2`/`extract_aspect_items.j2` 的 justification_depth 分支与类型显示配置；复制件与改件按 Apache-2.0 保持，不把来源件标成 MIT；`upstream/contextgem/LICENSE.txt` 原样保留并补随 `NOTICE.txt`（仓库根 NOTICE 原字节复制，sha256 `f75f634e…`）；来源登记同步 `upstream/contextgem/SOURCE.md`；改过的原文件（extraction-prompts.js/matrix.js/review-worker.py/docs-client.js/package.json）一律不加文件头来源声明，新增文件头注保留来源与改法。
- **plugins/dsh-engine/docs/upstream/contextgem/concept-values.js（new）**：七类概念值纯函数校验层——`validateStringConceptValue`（严格修剪非空+rawValue 原文）、`validateBooleanConceptValue`（三态：严格 true/false+显式未答，字符串/数字不强转）、`validateNumericalConceptValue`（numericType int/float/any；拒布尔/字符串/非有限/超 JS 安全整数；金额原文不浮点化）、`validateRatingConceptValue`（量表 start>=0/end>start/end>0、整数区间）、`validateDateConceptValue`（DD-MM-YYYY 日历校验闰日、2月30日拒、ISO 输出+原始字符串保留、斜杠顺序不明/仅年月具名留待核对）、`validateLabelConceptValue`（≥2 大小写不敏感唯一枚举、multi_class 恰 1/multi_label 多值、空 labels 拒、错键拒）、`validateJsonObjectConceptValue`（结构白名单无 eval 转 JSON Schema 经已装 `@earendil-works/pi-schema` compile 校验；Literals/union/对象列表/嵌套/可省 null；空结构/下划线键/复杂 Optional/类 dict 具名拒；动态 string 键本地可用）；导出 `CONCEPT_VALUE_TYPES`（七类映射）与 `validateConceptValue`；`groupInstancesByFields` 从 extraction.js 复用同实现不重复写；错误描述均不含输入值。
- **plugins/dsh-engine/docs/upstream/contextgem/sentence_segmentation.py（new）＋ requirements-sat.txt（new：`wtpsplit-lite==0.2.0`）**：复制适配 SaT 加载/缓存锁/`release_sat`/批排序、段落/句子分段与原文逐字顺序校验、句子继承段落页码/上下文与 custom_data 深拷贝；wtpsplit_lite 惰性导入，仅本地权重目录（含 tokenizer.json）可加载，缺依赖/缺权重抛具名 `sat_unavailable`（不自动下载不静默降级），分段不匹配具名 `segmentation_mismatch`。
- **plugins/dsh-engine/docs/review-worker.py（modify）**：`main` 增 operation `segment-sat` 分支与 CLI `--segment-sat [--model-dir DIR] [--model-id ID] [--mode paragraphs|sentences] [request.json [response.json]]`（也支持 `--text`），经 `_segmentation_module()` 文件路径加载 sentence_segmentation.py 按现 JSON 输出协议回传；缺权重返回 `{ok:false,code:'sat_unavailable'}` 退出码非 0；不带 `--segment-sat` 时既有路径逐字节未改。
- **plugins/dsh-engine/docs/upstream/contextgem/extraction-prompts.js（modify；P06-W01 建后追加）**：`aspectItemsPrompt`/`conceptItemsPrompt` 增 `justificationDepth` 三档（brief/balanced/comprehensive）动态分支、`conceptPromptTypeLabel` 映射 date/rating/numeric/labels/json 显示配置（数值类型/DD-MM-YYYY 日期格式转显示配置存原值）；既有 P02-W51/W01 段零删改。
- **plugins/dsh-engine/docs/matrix.js（modify；P06-W01/W02/W03 之后追加）**：新增导出 `defineConceptColumn`（type∈CONCEPT_VALUE_TYPES 规范映射、类型专属参数校验、image+references 拒、深度冻结+fingerprint+customData 仅本地保存）、`extractConceptsForColumn`（按 W01 pickLane 分派文本 `modelText.complete`/callTextJson 与图像真实 Pi turn；每片经 concept-values.js 严格校验才接纳，非法值具名拒且只重试该片计 invalidDataRetries，计满标 invalid 保留 previous 旧值与 priorValue；合法值保留 rawValue/justification/refs/version，图像保留原图 ID/来源无伪造文字位置；布尔空 items/缺字段显式未答不当 False；existing fingerprint+sourceRevision 已接纳不重抽，多片部分完成只补未完成片；多模态每片新 thread；取消发 interrupt discard:false 保已答文本片）、`segmentSourceText`（newlines 默认换行/Node Intl 句子精确 charStart/charEnd 校验；sat 经 review-worker --segment-sat 派发，缺权重抛具名 sat_unavailable）；`mountMatrixContent` 追加路由 `POST /matrix/columns/concept`（define/extract/segment，失败经 reason_code 透传具名 code）；createMatrixService 挂 service.defineConceptColumn/extractConceptsForColumn/segmentSourceText 真实接线复用 W01 文本/回合通道。
- **plugins/dsh-engine/docs/client/docs-client.js（modify；P06-W01 等之后追加）＋ client/index.js（build-dsh-client 重建）**：追加导出 `renderTypedCellInput`（七类概念控件：字符串/布尔三态含显式未答/数值 int/float/rating 量表滑条/日期 ISO 显示+原文/标签单选多选/对象键值表+JSON；校验错误就地显示 concept-values.js 返回描述；图像列标注「走图像通道」且不渲染未发生的 references）与 `renderConceptColumnEditor`（按七类类型渲染配置控件、深度/refs 开关、图像列不显示 references、错误就地显示）；构建产物单 ModuleLoader factory、React 仍宿主 external。
- **plugins/dsh-engine/docs/package.json（modify）**：files 追加 `upstream/contextgem/{concept-values.js,sentence_segmentation.py,requirements-sat.txt,NOTICE.txt}`；`upstream/contextgem/SOURCE.md` 增三件与 NOTICE 登记行及 P06-W04 义务说明。
- **probes/absorb-P06.suite.mjs（modify；只追加本包 section）**：末尾追加 `section('P06-W04', …)`（absorbRig 隔离 + finally close：七类纯函数/对象结构/配置拒；提示词动态分支；七类概念列冻结与路由 define/extract；两篇合成文书七类抽取合法值+依据 refs/customData 不进 prompt/坏值重试只该片/计满 invalid 保旧值/布尔未答/重启不重抽；图像真实 turn 原图 ID 来源无伪造位置/多模态新 thread/取消 interrupt discard:false 保文本+重启补图像；newlines 精确 index/sat 缺权重 sat_unavailable 不阻塞/review-worker --segment-sat 合成文本缺权重具名失败；客户端构建标记/七类控件 SSR/真实 boot 链装载禁用再启用）。
- **验证现状（本席 worktree 实测）**：`node probes/absorb-run.mjs P06 P06-W04` → PASS 1/1（含真实 boot 链）；`node --check` 新/改 js 通过；`py -m py_compile` sentence_segmentation.py/review-worker.py 通过；docs 客户端构建退出 0；`npm --prefix runtime run build` 退出 0；既有 P06-W01/W02/W03 section 在本 worktree 为基线红（W01 因 P06-W03 commit c1c36e69 在 W01 finally 引用其本地 `w03ShimWindow` 致 ReferenceError；W02/W03 因 baseline client/index.js 在本 Node 沙箱同样报 MessageChannel is not defined，已用 HEAD 基线产物复现），非本包回归；probe-113/c3-evidence/b4-cases-deep/115 实跑为既定基线红（worktree 缺被忽略的 @js-temporal/polyfill 与 memory MemOS/dist 致 12/14 插件、计数锚漂移；本包新增 1 条 docs 路由 `/matrix/columns/concept` 未改任何断言）。
- **NOT_RUN/UNKNOWN**：真实模型/真实账户/OAuth/外部网络/真实图片视觉模型（全部合成假 complete/假 turn）、真实 wtpsplit-lite 权重分段（本机未装权重，仅验证缺权重具名 sat_unavailable 与默认换行/Intl 路径）、Electron/EXE 端到端与装机版 userData（未触碰）；法律正确性/事实认定未验（结果均为待人工核候选）。

## P06-W05 矩阵决策模型：封闭问题判定、拒答回退、问答模板与可选原生分类通道（2026-12-19）

- **来源与许可**：contextgem 1.7.0（Apache-2.0，20261206_克隆）。本包复制适配 `internal/decisions.py`（`_DecisionOption`/`_DecisionQuestion`/`_DecisionAnswer` 72–156、`_build_concept_questions` 162、`_build_aspect_questions` 246、`_get_paragraph_text_for_aspects` 319、`_get_sentence_text_for_aspects` 358、`_is_whole_paragraph_sentence` 414、`_convert_concept_answers` 445、`_convert_aspect_answer` 558、`_get_decision_threshold` 605、`_validate_answers` 630、`_clean_text_for_question` 677、`_get_concept_question_name`/`_get_aspect_question_name`/`_get_label_options`/`_get_rating_options`/`_render_instructions`/`_render_concept_question_instructions`/`_is_probability`/`_is_refused_answer`/`_get_answer`/`_get_predicate_probability`/`_get_option_probabilities`/`_get_most_probable_option` 696–1024）与 `internal/base/decision_models.py`（`_RefusedOnAspect` 237、`_get_sentence_position` 271、`_copy_aspect_for_fallback` 289、`_get_request_question` 313、`_get_answers_by_question_names` 349、`_get_option_probabilities_by_labels` 443、`_ask_fallbacks_about_refused` 1720–1952、`_ask_about_aspects`/`_ask_about_sentences` 1954–2274 语义）；`internal/prompts/decision_question_aspect.j2`（14 行）与 `decision_question_concept.j2`（21 行）原文并入 `extraction-prompts.js` 决策段。复制件与改件按 Apache-2.0 保持，不标 MIT；`upstream/contextgem/LICENSE.txt`/`NOTICE.txt` 原样保留；来源登记同步 `upstream/contextgem/SOURCE.md`；改过的原文件（extraction-prompts.js/matrix.js/docs-client.js/PROVENANCE.md 追加不改既有行）一律不加文件头来源声明，新增文件头注保留来源与改法。原生 transport 只用已装 `@earendil-works/pi-ai` 1.7.0 的公开子路径 `./api/classifier-shared` `postClassifierRequest`（不装第二模型核；库根 index 未 re-export，按 package.json exports 公开子路径导入）。
- **plugins/dsh-engine/docs/upstream/contextgem/decisions.js（new）**：纯函数 ESM 导出 `buildConceptQuestions`/`buildAspectQuestions`/`convertConceptAnswers`/`convertAspectAnswer`/`getDecisionThreshold`/`validateAnswers`/`askFallbacksAboutRefused`/`getOptionProbabilitiesByLabels` 及 `getConceptQuestionName`/`getAspectQuestionName`/`getAnswersByQuestionNames`/`getRequestQuestion`/`isWholeParagraphSentence`/`getSentencePosition`/`getParagraphTextForAspects`/`getSentenceTextForAspects`/`copyAspectForFallback`/`chunkQuestions`/`runAspectDecisions`/`DEFAULT_DECISION_THRESHOLD`/`MAX_DECISION_QUESTIONS` 与具名 `DecisionResponseError`/`RefusedDecisionAnswerError`；阈值/概率/拒答子范围原样保留，NaN/Infinity/布尔概率/越界/缺选项/额外选项/全 0 具名拒；模型调用/取消信号/备用回调全由 deps 注入（不复制任何 LLM 客户端）；每批最多 128 题分组、整段单句复用、拒绝句/段按真实原文位置保留、备用仅拿未决段/句并按来源重链接排序、取消不进入下一备用。
- **plugins/dsh-engine/docs/upstream/contextgem/extraction-prompts.js（modify；P02-W51/P06-W01/P06-W04 之后追加）**：追加 `decisionAspectQuestionPrompt`（text_unit sentence/paragraph × has_additional_context 四态原文条件）+ `decisionConceptQuestionPrompt`（boolean/multi_class/multi_label/rating 原文分支）；既有段落零删改。
- **plugins/dsh-engine/docs/matrix.js（modify；P06-W04 之后追加）**：新增 `decisionColumnConfig`（plain 默认/native 可选，kind='decision' 经 W01 `validateModelChain` 校验，仅 Decision profile 就绪才接受；未就绪 `decision_not_ready`/未配置 `decision_unconfigured`；返回不含凭据）、`runDecisionColumn`（概念列模式：buildConceptQuestions→每批≤128题（原生过 runtime ≤64）分批判定→convertConceptAnswers→W04 `validateConceptValue`，布尔/单选/多选/评分值原样、原生 transport=native 原样回填概率、普通模式概率为 null/UNKNOWN 不伪造；概率非法具名拒且不写格；概念级阈值通过 `defineConceptColumn` 冻结 decisionThreshold（bool/multi_label 专属）支持；aspect 模式：`runAspectDecisions` 逐段阈值→达标才逐句细分、整段单句复用、refused 未决子范围走 `askFallbacksAboutRefused`、取消不进备用；W01 持久 step/attempt 逐批落 usage_json + 新增 result_json 列（raw 整批响应与逐题结果），step result_json 落 items/refused/coverage；重启已完成题不重判、refused 明细保留）；`validateModelChain`/`resolveFallbackChain` 的 kind='decision' 分支改为仅就绪时放行（未就绪仍 `decision_not_ready` 保留旧断言）；`ensureMatrixTables` 为 attempts 就近 ALTER `result_json`；`mountMatrixContent` 追加路由 `POST /matrix/columns/decision`（action config/run）；`createMatrixService` 挂 `service.decisionColumnConfig`/`runDecisionColumn`/`resolveDecisionProfile`。
- **plugins/dsh-engine/docs/client/docs-client.js（modify；P06-W04 之后追加）＋ client/index.js（build-dsh-client 重建，JUSCITE_BUILD_REPO=worktree 最小 diff）**：新增导出 `renderDecisionColumnPanel`：模式开关（普通抽取/原生 Decision，未配置原生禁用并提示 decision_unconfigured）、阈值展示与调整、每题概率/拒答明细列表、回退前后答案对比；原生概率只在 transport=native 时显示，普通模式不伪造并显式提示概率 UNKNOWN。
- **runtime/src/contract/types.ts｜TurnItem（modify）**：新增 `TurnClassification { input: string; questions: unknown[] }` 与 `TurnItem.classification?`（纯 JSON 子集，不含 URL/apiKey/供应商配置；无字段回合不变）。
- **runtime/src/server/http-server.ts｜POST /v1/threads/:id/turns（modify）**：`body.classification` 显式透传到 StartTurnParams（字段缺失原路径）；非对象/非字符串 input/非数组 questions/超 64 题具名 400 `classification_invalid`。
- **runtime/src/delegate/turn-manager.ts｜startTurn（modify）**：`StartTurnParams.classification?`；公共请求边界校验 input 非空字符串、questions 1..64 且每项含 name/options/threshold/prompt 基本形状（`classification_invalid` 400）；随 user_message 持久、幂等冲突比对、队列恢复与 execute 透传不变。
- **runtime/src/delegate/types.ts｜DelegateTurnInput（modify）**：仅加 `classification?: TurnClassification` 同契约类型引用。
- **runtime/src/delegate/pi-delegate.ts｜execute / executeClassification（modify）**：新增 `DecisionProfile`/`resolveDecisionProfile(env)`（从既有 `JUSCITE_MODEL_PROVIDERS` JSON 配置对象的 `decision` 段或 kind='decision' provider 项取 baseUrl/model/apiKey/apiKeyEnv 或现 `JUSCITE_API_KEY`，不新增环境变量协议；凭据不入 DB/日志/导出）；execute 最前检测 `input.classification`：未配置抛具名 `decision_unconfigured`、协议不支持/服务端 400/404/405/422/501 抛具名 `decision_unsupported`（noRetryStatuses 404/405/501，不去掉字段重试冒充）；已配置经公开 `postClassifierRequest` POST `<baseUrl>/decisions`（fetch 经出站闸，特殊 host 调 gate），把原生 raw 整批响应（含 refusal 项，不经 SDK 高层二次清空）以 `{transport:'native',model,answers,raw,usage,costKnown}` JSON 原文放进 assistant_text 回传并 emit usage；普通回合零改动。
- **runtime/src/cli/serve-entry.ts｜main（modify）**：配置读取处增加可选 decision profile 段（`resolveDecisionProfile(process.env)`）；已配置启动日志只记模型名，未配置启动日志具名 `decision_unconfigured ... plain extraction unaffected`；profile 传入 PiDelegate opts。
- **probes/absorb-P06.suite.mjs（modify；只追加本包 section）**：末尾追加 `section('P06-W05', …)`（absorbRig 隔离 + finally close）。
- **验证现状（本席 worktree 实测）**：`node probes/absorb-run.mjs P06 P06-W05` → PASS 1/1；`node --check` 新/改 js 通过；docs 客户端构建退出 0；`npm --prefix runtime run build` 退出 0（pi_sdk_patch_ok: 0 changed）；`runtime` 侧复用/合成回归见施工记录。
- **NOT_RUN/UNKNOWN**：真实 Decision 服务/真实模型/真实账户/OAuth/外部网络与真实原生概率校准（全部合成假回调/假 postClassifierRequest/loopback 假服务）；真实服务端对 Decisions API 支持情况 UNKNOWN（不支持的 404/405/501 具名失败路径已合成实测）；Electron/EXE 端到端与装机版 userData；法律正确性/事实认定未验（判定结果均标 candidate/autoAdmitted:false 不自动入案）。

## P08-W04 · 期限、排期与保全

- A0471 对照 doc-practice-ref 261205 v1.3.7 的 source/out-tests/main/services/deadlineExtractionService.js、knowledge/retrieval/deadlineCandidateScan.js、deadlinePrefilter.shared.js、ai/prompts/deadlineExtract.js、ai/chains/deadlineChain.js 与 api/ai/extract.js 的候选扫描和编号契约。再分发授权 UNKNOWN。schedule-links/deadline-extract.js、skills/deadline-extraction 的提示及验证均独立实现，不带入原代码、提示词、模型或依赖。
- A0457、A0460 参考 dunning-billing-ref-org 20261206 快照的 ArchiveFileReviewsAdvancedSearchThread.java（isMatch）和 CalendarService.java（getConflictingEvents）的组合条件及区间语义。AGPL-3.0，仅作行为对照，不复制代码。A0458 复用 Juscite runtime/src/modules/deadline-calendar-data.ts、deadline-law.ts 的唯一年度库及公告，schedule-links/calendar-data.js 对接三参，未知地区拒算，不另存假日。
- A0438 参考 case-collab-ref 20261206 快照 src/components/homePreservationEvents.ts 的可观察行为。原作 PolyForm Noncommercial License 1.0.0，Required Notice: Copyright © 2026 江苏case-collab-ref(无锡)律师事务所 · case-collab-ref (https://lawtools.top)。本包 preservation.js 独立实现，未复制该作品。UTC 加月、闰日及夹取按现有日历口径，预查 https://github.com/date-fns/date-fns ，未引入依赖。资产期限仅按明示事实及人工复核，法律效力 UNKNOWN。
- 接线在原 board.js、calendar.js、index.js、client/schedule-client-source.js 与构建导出。A0783 依施工单末尾纠正沿用 P07-W50，未新增第二时间线运行器。


### P08-W51 · A0398 / A0526 / A0531 / A0560 / A0564 / A0805 / K0411

calc 与 cases 独立实现执行清偿、债权、工时、发票与往来。对照 case-collab-ref（PolyForm Noncommercial 1.0.0）、dunning-billing-ref-org（AGPL v3）、legal-rules-cn-ref（该版 LICENSE 附额外限制），未纳入原码。逐件版本、声明、核对范围与边界见 calc/upstream/case-collab-ref/SOURCE.md。

## P11-W05 案卷文件整理与安全边界：两段式整理／文件工具边界／占用挂起／批量搬删／sha256／验证码+AI 命名（2026-12-19）

- **来源与许可**：
  - workspace-sync-refAI 1.2.3（`juscite-workspace-sync-refAI-261206-v1.2.3/source/src/{localfs,pathnorm,sync,syncstore,wsfetch,reconcile}.js`，来源 `package.json` 标 `UNLICENSED`，source 目录无 LICENSE/NOTICE/AUTHOR 文件）：整文件复制到 `plugins/dsh-engine/workspace/upstream/workspace-sync-ref/`，`pathnorm.js`/`reconcile.js` 逐字保留，`localfs.js` 只剥 Electron trash 自动探测（统一走 `.workspace-sync-ref-backup/.trash` 回收副本并如实说未进系统回收站）、增 `entryDigests` 导出及可选 `signal/deadline(itemTimeoutMs)` 取消/单件超时检查（失败清理未完成目标副本），`syncstore.js` 腐坏 JSON 抛 `sync_store_corrupt`、写失败 `flush()` 返回 false 并保留 `lastError/dirty`、加 `reset(key)`，`wsfetch.js` PUT 前调注入 `authorize` 并带 `If-Match`/`signal`，`sync.js` 按原件执行器/full>up>down/cursor+pending/held 语义重写为可注入适配（无 Electron/config/vault 绑定）。保留原注释，不标 MIT；`upstream/workspace-sync-ref/SOURCE.md` 记 UNLICENSED 与无许可文件现实。
  - acl-matrix-ref（AGPL-3.0，`backend/src/modules/drive/drive.files.service.ts` 296 行与 `drive.folders.service.ts` 282 行）：`vendor/prism/LICENSE.txt` 随附 AGPL 全文（原根/LICENSE 原文），`vendor/prism/SOURCE.md` 记来源与适配；`drive.files.service.mjs`/`drive.folders.service.mjs` 为剥类型并注入 repo/policy/storage/activity 回调的 ES 模块适配副本，保留 `copy` 唯一名+copyThenCommit、`moveItems/deleteItems` 环检测/全树授权/删除补偿 `deleteItemsWithStorageOperation`+`reconcileDelete`；未挂 Drive 应用、不建第二存储。发布/联网服务前须核对 AGPL 源码提供义务或另获授权。
  - window-lifecycle-ref阅卷 `electron/bridge/pdf.cjs`/`pdf_worker.py` 只作来源线索（未复制）；本包不搬第二条 Electron IPC 或第二 Python/模型发现器；A0412 模型调用复用现 Pi 工具链 loopback 回合；A0926 远端协议按 `workspace-sync-ref-compatible-v1` 注入，未另造服务端。
- **交付文件与真实接线**：
  - `plugins/dsh-engine/workspace/upstream/workspace-sync-ref/{package.json,SOURCE.md,pathnorm.js,localfs.js,syncstore.js,wsfetch.js,reconcile.js,sync.js}`（new）：CJS 原物件（`package.json` type commonjs）与同步执行器。
  - `plugins/dsh-engine/workspace/vendor/prism/{LICENSE.txt,SOURCE.md,drive.files.service.mjs,drive.folders.service.mjs}`（new）：AGPL 声明与 Prism 批量原语适配。
  - `plugins/dsh-engine/workspace/case-actions.js`（new）＋`reports.js`（modify）：原样提取 `deny`/`mountCaseActions` 共用会话授权，`reports.js` 保留原导出入口，财务对账/报表不受影响。
  - `plugins/dsh-engine/workspace/files.js`（new）：唯一文件操作 owner。`registerFiles` 注册 `files_plan/files_execute/files_write_text/files_edit_text` 工具（execute/write/edit policy=`on-request`，plan `auto`）；`/api/juscite-workspace/file-actions/{bind-root,plan,confirm,execute,status,cancel,write-text,edit-text,batch,sync/*}` 经 `mountCaseActions` 会话授权；`/file-digest` 显式流式 sha256 路由（1MiB 块、读前后核 size/mtime/dev/ino、变化 409 `changed_during_read`、登记已有 `digest` 直接返回 `cached`、对比返回 `match`、结果不带绝对路径）；导出 pathnorm 双模式包装 `newRelpath/existingRelpath/pathGuard`。原件按材料登记表（jobs items + manifest）只读返回 `original_readonly`+`另存副本`；editText 缺省 dry_run 返回 diff（重复/重叠 oldText 409 `old_text_not_unique`），apply 用 previewToken/版本比较后 409 `edit_version_conflict` 并原子 replace，一次性 previewToken 防重复派生；plan/execute 两段式复用 localfs `opPlan/stateDigest/entry_digests`，execute 必须带 GUI 确认卡一次性 confirmToken，模型传 skip/entries/state_digest 无效，仅批准卡明确 unchecked 才可跳过 state 复核，同根并发具名 `file_action_busy`，支持 `item_timeout_ms` 单件超时与取消，`job.json` 持久化（重启可查）；同步适配显式 `configure` 才启用（默认停用不外发），凭据只存 keychain（配置仅 ref，不落明文/不回显），每次真实请求（changes/download-urls/download/presign/PUT/overwrite-confirm）走当前 `ctx.connection.assertOutbound` 出站闸并 redirect:'error'。
  - `plugins/dsh-engine/workspace/files-batch.js`（new）：`registerFilesBatch` 注册 `files_batch`（on-request）并供 `/file-actions/batch` 调用；接 Prism `DriveFilesService.copy`/`DriveFoldersService.moveItems/deleteItems`：copy 去重名（`copyName (n)`，不覆盖）、move 拒子目录环/跨工作区、全批预检越权整批拒 `path_escape` 不部分执行、delete 失败回滚已移条目并返回补偿可见、材料登记原件 move/delete 先返回 `needs_owner_update`、`batch_id` 持久化已成功项重跑不重做；回收副本在 `.workspace-sync-ref-backup/.trash`（未进系统回收站）。
  - `plugins/dsh-engine/workspace/rename-batches.js`（new）：`createRenameBatchesService`+`mountRenameBatches`；材料页码/OCR 文本（缺页时回落材料结果 `text` 保全页标记）→ 注入 `modelComplete`（index.js 现 Pi loopback 回合组装，不经第二 provider）→ 候选字段日期/金额各带 sourcePage+quote、缺失显式 null+reason（金额 0 无源页强制转 null `amount_zero_not_allowed`）；预览标 10000 字符截断范围与页结构；批次原子写 `dataDir/rename-batches/<id>.json`；确认前文件名不变；apply 走 MODE_NEW、同名冲突生成不覆盖候选名、失败可重试（只重跑未成功件）、可撤销逆映射；路由 `POST /rename-batches`、`GET /rename-batches/get?id=`、`POST /rename-batches/{confirm,cancel,apply}`（id 在请求体）＋`rename_batches_*` 工具。
  - `plugins/dsh-engine/workspace/material-jobs.js`（modify；P01-W03/P11-W03 之后追加）：`createMaterialJobsService` 加内存人工验证码通道 `captcha.start/get/answer/cancel/autoTry`（任务绑定创建者、图像仅任务内存持有、答案一次性后丢弃不落盘不进日志、超时 `timed_out:captcha_waiting_timeout`、取消 `cancelled:captcha_cancelled`、自动识别仅在注入私有 OCR 时运行且只标「可校正候选」approved 恒 false）；`itemDto` 条件透出登记 `digest` 字段供显式摘要复用；既有作业逻辑零改动。
  - `plugins/dsh-engine/workspace/index.js`（modify；apply 内追加）：挂载 `registerFilesBatch`/`registerFiles`/`createRenameBatchesService`+`mountRenameBatches` 与 close 反注册；`piModelComplete` 经 `loopback('/v1/juscite.settings.book/provider')`→`/v1/threads`→`/turns` 组装（`toolPolicy:'none'`, `memoryPolicy:'none'`）；`/material-jobs/captcha{,/start,/answer,/cancel,/auto}` 路由（start 校验案件归属/权限，actor 取当前会话 cookie/本地单用户）；`case_files_list`/`case_file_read` 工具描述补「原件只读」。
  - `plugins/dsh-engine/workspace/package.json`（modify）：files 追加 `case-actions.js`、`files.js`、`files-batch.js`、`rename-batches.js`、`upstream/workspace-sync-ref`（`vendor` 已含 `vendor/prism`）；`build:client` 脚本改为从包目录可用（`node ../../../packaging/scripts/build-dsh-client.mjs client/workspace-client.js @juscite/dsh-workspace/client client/index.js`，仍与 root 直接构建等价）。
  - `plugins/dsh-engine/workspace/client/file-organizer.js`（new）＋`client/workspace-client.js`（modify 追加）＋`client/index.js`（build-dsh-client 重建）：新增「案卷文件整理」页 `workspace-file-organizer`：两段式整理区（绑定根/预演/确认/执行/取消/下载结果/未进系统回收站说明）、批量搬删区（逐件状态与补偿）、指纹区（计算/对比 sha256）、改名区（覆盖范围/候选表日期金额源页原文/金额空显示未读到不填 0/确认/应用/撤销）、验证码区（任务图像与答案输入绑定当前用户）；单 ModuleLoader factory，React/qrcode 仍宿主 external。
  - `probes/absorb-P11.suite.mjs`（modify；只追加本包 section `P11-W05`）：absorbRig 隔离+finally close，覆盖 pathnorm 双模式、200 项指纹过期指名、跨卷/同名/大小写/符号链接/trash、取消/超时/并发、原件只读/editText dry_run/409/重复拒/一次性、批量 copy/move/delete 补偿/引用/幂等、sha256 流式与 changed_during_read 与缓存、改名批次候选/截断/确认/冲突/撤销/重试/取消、验证码全流程与自动候选、同步授权/held/同 ETag/换版/取消/切根/损坏/写失败、重启恢复与宿主禁用/再启用与客户端产物。
- **验证现状（本席 worktree 实测）**：见 `分包施工/施工记录/P11-W05/回传.md`（`node probes/absorb-run.mjs P11 P11-W05` PASS 1/1；`npm --prefix plugins/dsh-engine/workspace run build:client` 退出 0；`npm --prefix runtime run build` 退出 0；gates-five 与相关既有探针结果如实记录）。
- **NOT_RUN/UNKNOWN**：真实模型/真实站点验证码/真实账户/外部网络/真实远端 workspace-sync-ref-compatible 服务（全部合成对端与合成模型回调）、Electron/EXE 端到端与真实界面点击（仅构建产物 + 宿主 clientBundles 检查 + 真实宿主禁用/再启用）、真实跨卷挂载（用 localfs 注入 stat 判卷单测）、真实 Word/WPS 占用（用 Node 独占句柄模拟 EPERM）、法律正确性/事实认定未验（改名候选为待人工核对）。

## P07-W11 材料入案与文件底座：文件库/物理整理防护、页纠错联动证据、材料建议与案件归属守卫（2026-12-19；来源=技术储备复用（P11-W05 已迁 upstream/workspace-sync-ref）+ 自家代码 modify_existing）

- **来源登记**：
  - 本包未新增复制外部原件；物理整理/两段式指纹沿用 P11-W05 已迁入 `plugins/dsh-engine/workspace/upstream/workspace-sync-ref/{localfs,pathnorm}.js`（来源 juscite-workspace-sync-refAI-261206-v1.2.3，`package.json` 标 `UNLICENSED`、source 目录无 LICENSE/NOTICE/AUTHOR 文件；照实随 `upstream/workspace-sync-ref/SOURCE.md` 保留，不标 MIT/宽许可）；本包只在 `workspace/files.js` 适配层叠加 K0008 规则（同名目标加序号后缀改名、后缀耗尽具名 `file_target_conflict`、硬链同 inode 按同一对象、大小写重命名识别、目录自复制/低可靠 inode 跳过具名、单项失败不报全批成功、state_digest 仅条目级元数据不称整树摘要），未改技术储备、未加文件头。
  - 其余均为本仓自家代码 modify_existing（无新增外部许可义务）。
- **实际修改（自家代码；技术储备未改）**：
  - `plugins/dsh-engine/workspace/files.js`（modify）：K0008 物理防护（plan 预改写目标名 + skipped 具名 code；startRun 结果归一 partial；空清单处理）；K0023 文件库关联表（`workspace-data/file-library.sqlite`：file_library(file_id,case_id,doc_id,source_id,current_path,deleted_at,updated_at,cloud_status,cloud_receipt) + move 更新 current_path / trash 只标 deleted_at + 路由 `/file-actions/file-library/{register,list,resolve,cloud}`）；U0020 更新失败诊断事件（同库 update_diagnostics + GET/POST `/update-diagnostics`，不建第二更新器、不清业务）。
  - `plugins/dsh-engine/workspace/intake.js`（modify）：K0479 `suggestMaterialMetadata(text)`（类别 0-500 闭集规则、姓名 0-8000、日期 0-12000 复用 `date()` 真日历校验、仅年月存 YYYY-MM 不补日、全部 suggestive+采样范围、可改不写案件事实）+ 路由 `/material-metadata-suggest`；U0294 `savePageCorrection(input,cookie)`/`pageCorrectionAckStatus`（`workspace-data/page-corrections.sqlite` page_corrections/evidence_acks/page_review_status；先写修订+pending ack 再经 owner 前缀调 cases 公开证据 API；离线保留 pending、重试幂等无重复行、ack 未齐不标已核验）+ 路由 `/page-correction`、`/page-correction/ack-status`。
  - `plugins/dsh-engine/cases/index.js`（modify，共享序 P13-W51→P07-W11）：`EvidenceStore.invalidateSourceApproval(sourceId, oldRevision, quotes)`（同 board DB 一次事务：按 sourceId+旧 revision 比对证据行 quote 与纠错文本，不匹配/空引文撤 approval 并 revision++ + 审计 `evidence_source_approval_revoked`；匹配行不动；旧批准快照标 staleApproval；保原件与纠错文本投影 `evidence_source_corrections`，不覆写原文件）；证据公开 API 新增 `POST /evidence/source-approval` 与只读 `GET /evidence/source-approval-status`（供 intake ack-status 透传）。
  - `plugins/dsh-engine/workspace/material-jobs.js`（modify）：K0373 导出 `classifyMaterial(job)`（阶段/文书类别规则表写 `job.classificationSuggestion`；覆盖值 `classificationOverrides`/`item.classificationOverride` 优先；扫描 warnings 可见不吞；不写案件事实）；submit 收集 directories 拒权警告进 job.warnings + 自动归类；service.classify 落覆盖修订；dto 带 classificationSuggestion/warnings；refresh 顶层带 warnings。
  - `plugins/dsh-engine/workspace/selected-materials.js`（modify）：K0108 `assertObjectOwnership(caseId, object)` + 归属解析器注册表 `registerObjectOwnershipResolver/releaseObjectOwnershipResolvers`（不信调用者 caseId 参数）；K0315 `listSpaces`/`switchSpace`/`resolveSource`（空间游标只改 `selected-materials-space.json`；三态 available/changed/failed；WSL 路径仅真实 WSL 走 A1101）；新增路由 `/spaces`、`/spaces/switch`、`/sources/resolve`、`/ownership/check`；list 增加 caseId 徽标；workspace_present 加归属核对。
  - `plugins/dsh-engine/workspace/index.js`（modify）：10 处 exact 工具 handler 入口 `ownershipCheck`（case_files_list/case_file_read/workspace_search/case_research_get/case_research_save/case_file_extract/case_workspace_init/case_file_redact/case_autofill/case_material_jobs）；注册 thread/session/document/doc/attachment 归属解析器与 `ctx.effect` 卸载释放；新增 `/materials/classify` 路由。
  - `plugins/dsh-engine/workspace/client/context-tabs.js`（modify）+ `client/index.js`（build-dsh-client 重建生成物）：K0315 引用详情（原文版本/当前差异/定位失败原因/核对当前版本/定位打开走现 docs-writing 与 PDF 预览入口）、空间游标控件（只改空间游标，案件徽标 data-case-badge 不变）；React 保持宿主 external、单 factory。
  - `probes/absorb-P07.suite.mjs`（modify；只追加 `section('P07-W11', …)`）：absorbRig({plugins:['cases','workspace'], extra}) 隔离+finally close，覆盖以上全部验收。
- **验证现状（本席 worktree 实测）**：见 `分包施工/施工记录/P07-W11/回传.md`（`node probes/absorb-run.mjs P07 P07-W11` PASS 多次 1/1；`node packaging/scripts/build-dsh-client.mjs plugins/dsh-engine/workspace/client/workspace-client.js @juscite/dsh-workspace/client plugins/dsh-engine/workspace/client/index.js` exit 0；`npm --prefix runtime run build` exit 0；gates-five runtime-tsc/shell-source-tsc/host-route-table/b2-a4-threadops PASS，b9-consistency 因 worktree 缺 ignored `docs/internal/HANDOFF.md` 基线红；113/115/c3-evidence/b4 旧计数锚与环境缺件漂移如实记录）。
- **NOT_RUN/UNKNOWN**：真实视觉模型候选预览/图片送审（K0417 仅验 PNG/JPEG/WebP 通过校验与无视觉模型时具名 intake_vision_unavailable；真实模型/账户/OCR 视觉未验）、Electron/EXE 端到端与真实界面点击（仅构建产物+真实宿主挂载/禁用/再启用）、真实多卷挂载（跨卷用注入 dev 判卷）、真实 WSL 会话（仅真实 WSL 路径识别）、真实云端上传回执（合成回执）、法律事实/实体正确性未验。
- 本包改过的原文件一律不加文件头来源声明（成品代码零污染）；来源登记以本节为准。

## P13-W33 多窗口、平台菜单、通知 AUMID、Mac 右键菜单与删除进回收站（A0611 主项＋A0578/A0581 并入差异＋A0579 verify＋K0165/K0007 并入；2026-12-19；来源=juscite-workspace-sync-refAI-261206-v1.2.3 复制原件适配 + doc-practice-ref/window-lifecycle-ref阅卷 只读参照 + 自家代码 modify_existing）

- **来源登记（主审集中令：登记集中本档，成品代码零文件头来源声明）**：
  - `juscite-workspace-sync-refAI-261206-v1.2.3`（`source/package.json` 第 8 行 `"license": "UNLICENSED"`；仓库根与 `source/` 均无 LICENSE/NOTICE/AUTHOR 文件，无可复制 LICENSE.txt；不标 MIT 或其他宽许可）。按业主 2026-12-08 取材决定复制后适配：
    - `source/src/aumid.js:15-33` 的 `registerAumid(app, iconPath)` 短逻辑 → `shell-source/src/main/aumid.ts`：APP_ID 换打包真源 `com.laubeing-droid.juscite`（= `packaging/repack/electron-builder.yml` appId，不引workspace-sync-ref ID `com.zhiexa.workspace-sync-ref.agents`）；DISPLAY_NAME 改 `Juscite`（= productName）；图标改由调用方复制到 `path.join(app.getPath('userData'),'juscite-notification-icon.png')` 真实文件后传入（asar 内系统读不到）；execFile 保持 `reg add HKCU\Software\Classes\AppUserModelId\<appId> /v DisplayName|IconUri /t REG_SZ /d ... /f` + `windowsHide:true`，源被吞的 exec 回调错误改记本地具名诊断 `registry_write_failed`；开始菜单匹配快捷方式存在即跳过（保留源「只查 .lnk 存在不验内部 AUMID」的弱点如实）；非 win32 无操作。新增 `resolveAumidAppId(runtimeAppId, packagedAppId, log)`：原 `index.ts` 运行时常量 `APP_USER_MODEL_ID=com.xingyuzhong.juscite` 与打包值不一致时以打包 appId 为准并记 `legacy_app_user_model_id_mismatch` 具名告警（A0578「不匹配旧值具名迁移」），electron-builder.yml 零改动。
    - `source/src/main.js:730-737` 的 8 行 `applyMenu()` → `shell-source/src/main/index.ts` `applyPlatformMenu()`：非 darwin `Menu.setApplicationMenu(null)`，darwin `Menu.buildFromTemplate([{role:'appMenu'},{role:'editMenu'},{role:'windowMenu'}])`；托盘菜单/快捷键不动。
    - `source/src/main.js:42-48` 单实例锁属 A0579 verify：现壳 `index.ts` 既有 `requestSingleInstanceLock` + `second-instance` 零改复用（仅将 second-instance/activate/showMainWindow 取窗改走 `liveWindow()`，兼容主窗销毁后仍有登记子窗/无窗口时新建）。
  - `upstream-doc-ref`（无许可文件＝未授予复制权，只读参照，未复制任何文件）：`source/out-tests/main/api/window.js`、`source/out-tests/main/services/windowManager.js`、`closeBehaviorService.js`、`source/out-tests/shared/closeBehavior.js` 的 Map 窗登记/级联偏移/三态 closeBehavior 解析/关闭询问防重语义；本包不搬 electron-trpc/zod/electron-store，替换为现 IPC 通道（`window:new`、`window:setCloseAction`）与 `settings.closeBehavior` 持久化＋按窗 WeakMap 覆盖。
  - `juscite-window-lifecycle-ref阅卷-261205-v1.1.13`（无许可文件＝未授予复制权，只读参照，未复制任何文件）：`source/electron/window-close-coordinator.cjs` 的关闭询问「绑定发起窗口 / 取消保留 / requestPending 防重」纯逻辑；以现 `dialog.showMessageBox(window, …)` 绑定发起窗口实现（非 `getFocusedWindow()`）。
  - 本包未新增随包资产目录，无 SOURCE.md/LICENSE.txt 新义务；改过的原文件一律不加文件头来源声明，来源登记以本节为准。
- **自家代码 modify_existing（无外部来源）**：
  - `shell-source/src/main/index.ts`：`windows = new Map<number, BrowserWindow>()` 窗登记（createMainWindow 建窗即登记；webContents `destroyed` 与窗口 `closed` 双点注销；`mainWindow` 仍为主窗引用，主窗销毁清 `mainWindow/mainWindowId` 不清子窗）；`createMainWindow({deferLoad,fromWindow,caseId,threadId})` 多实例（相对来源窗 bounds 级联 +32px 越界回 (100,100)；新窗前 `loadFile(..., {query:{caseId,threadId}})`；同 preload/CSP/sandbox:true/webSecurity 配置与同一运行核）；`getMainWindow` 改 `liveWindow()`；按窗关闭策略 `windowCloseActions` WeakMap（`window:setCloseAction` 只写该窗）＋全局 `settings.closeBehavior`；close 三态（minimize_to_tray→preventDefault+hide+ensureTray；quit→preventDefault+quitApplication；ask→preventDefault+`askCloseBehavior(window)` 弹询绑定发起窗、取消保留、可选「记住我的选择」写回 settings；`before-quit`/`quitApplication` 置 isQuitting 后放行全部窗口关闭不反复询问）；`window-all-closed` 保持原 runInBackground 语义（仅 minimize_to_tray 留托盘，改用 closeBehavior）；darwin `attachContextMenu`（isEditable→copy/paste/selectAll 角色项，非编辑选区→copy/selectAll；linkURL 仅 web/mail 加「打开链接」走 `shell.openExternal`，file/custom scheme 无动作）；`setWindowOpenHandler` 同 `isAllowedExternalUrl`（http/https/mailto）；ready 后建窗前 `applyPlatformMenu()`；AUMID 接线 `prepareNotificationIcon()`→`registerAumid(app, userDataIconPath)`；ShellContext 注入 `isShellWindow/createWindow/setWindowCloseAction`。
  - `shell-source/src/main/aumid.ts`（new，见来源节）：`PACKAGED_APP_ID`、`APP_DISPLAY_NAME`、`NOTIFICATION_ICON_FILE`、`resolveAumidAppId`、`copyNotificationIcon`、`registerAumid`。
  - `shell-source/src/main/ipc.ts`：`Handler` 增可选 `event` 形参并在统一入口 `handler(payload, event)` 透传；`desktop:command` 按 `BrowserWindow.fromWebContents(event.sender)` 执行（缺省回退 getMainWindow）；新增 `window:new`（取发送方窗、调 ctx.createWindow 级联建窗带 caseId/threadId，返回 `{ok,windowId}`）与 `window:setCloseAction`（校验 windowId/action 三态，只写发送方窗策略不写全局）；`verifyIpcSender` 与统一入口 host 闸放行 `windows` 登记表内的多窗口（保留主窗五点核验与拒绝未登记窗/iframe/非入口 URL）；免 access 检查数组追加 `window:new`/`window:setCloseAction`；`file:delete-workspace-entry` 改 await 异步 delete；`shell:open-external` 放行 http/https/mailto（同 web/mail 口径）。
  - `shell-source/src/main/settings.ts`：`CloseBehavior` 三态类型与 `normalizeCloseBehavior`（合法三态；旧 `runInBackground:true→minimize_to_tray`/`false→quit`；未知回落默认 `ask`）；`ShellSettings.closeBehavior` 顶层字段（默认 `ask`），读取归一化处移除旧 `runInBackground` 字段并记迁移/未知值具名日志；`secretFieldsOf` 不含该字段（非密钥，零改动）。
  - `shell-source/src/main/files.ts`：`import { shell }`；`WorkspaceFiles.delete` 改 async：`resolveInside` 边界保留，`rmSync(recursive,force)` 改 `await shell.trashItem(absolute)`，抛错时原件保留并向上抛 `Error('删除进回收站失败: ' + absolute)`（不回落 copy+delete）。
  - `shell-source/src/preload/index.ts`：`DsGuiApi` 与 `api` 追加薄透传 `newWindow(payload)→invoke('window:new', payload)`、`setCloseAction(action)→invoke('window:setCloseAction', { action })`，不加其他通道。
  - `shell-source/src/shared/channels.ts`：`INVOKE_CHANNELS` 末尾追加 `'window:new'`、`'window:setCloseAction'`（`CHANNEL_COUNTS.invoke` 随长度 102→104，`CHANNEL_COUNTS +2`）。
  - `probes/absorb-P13.suite.mjs`（modify；只追加末尾 `section('P13-W33', …)`）：本包验收段（合成 userData/临时工作区；esbuild+假 Electron 驱动真实构建产物 out/main/index.js 与 settings/aumid/files/channels 模块，probe 内自跑构建）。
- **验证现状**：见 `分包施工/施工记录/P13-W33/回传.md`（`node probes/absorb-run.mjs P13 P13-W33`、`npm --prefix shell-source run build`、`tsc -p tsconfig.node.json --noEmit` 实测结果；`npm --prefix shell-source run typecheck` 的 web 侧 P12-W23 `RichMessageComposer.test.ts` 存量基线红如实记录）。
- **NOT_RUN/UNKNOWN**：真实 Electron/EXE 启动双窗口与真实通知顶部 AUMID 显示（无 Electron 直启，全用合成 Electron 桩/合成注册表命令输出）、真实 Windows 资源管理器回收站还原（合成 trashItem 目录）、真实被占用文件 EPERM/共享冲突（合成拒写注入）、真实注册表写入/拒绝（合成 execFile 回调；不污染本机 HKCU）、真实 macOS 菜单与右键菜单（`process.platform` 合成 darwin 分支）、真实 Windows/Linux 菜单栏无 Alt 弹出（仅平台分支构建断言）、跨窗同案并发写 CAS 由 P03-W01 行为（本包只验证同运行核连接与各窗独立窗口态）、Electron 打包产物与 18 只验收终端未跑。

## P05-W59 材料域收口：法院文书爬取入库与视频材料回看（A0419 主项＋U0063 并入差异；2026-12-19；来源=legal-rules-cn-ref court_document 复制原件薄适配 + 自家代码 modify_existing/复用 WIP）

- **来源与许可（集中令：登记集中本档，成品代码零文件头来源声明）**：
  - legal-rules-cn-ref legal-rules-cn-refHybridSystem（`20261206_克隆`，`backend/apps/automation/services/scraper/scrapers/court_document/` 15 个原件：`__init__.py`、`_http.py`、`_zxfw_direct_api_mixin.py`、`_zxfw_fallback_mixin.py`、`_zxfw_intercept_mixin.py`、`base_court_scraper.py`、`daolv_sifa_songda_scraper.py`、`errors.py`、`gdems_scraper.py`、`hbfy_scraper.py`、`jxfy_scraper.py`、`jysd_scraper.py`、`main.py`、`sfdw_scraper.py`、`zxfw_scraper.py`）：整目录复制到 `plugins/dsh-engine/workspace/upstream/legal-rules-cn-ref/court_document/`。该仓库根 `LICENSE` 为 MIT 条款 + 「附加限制条款·ADDITIONAL RESTRICTIONS（2026-11-29）」三项禁止（打包对外提供服务/转售/向他人收费）；原文原样保留为同目录 `LICENSE.txt`，**不得标 MIT 或其他宽许可**；`SOURCE.md` 记来源/许可/逐条薄适配差异。
  - 七站源分派/列表/下载与三段降级（一张网 API→拦截→点击；司法送达网 Vue/后6位；广东 ZIP；湖北短信 HTTP/账号及浏览器；江西仅账号；简易送达手机号/iframe；道律账号）保留；仅薄适配：Django task/storage/ServiceLocator/CourtSMS → 现任务 DTO/FID（结果 FID=`mat-`+sha256(路径规范化)[:12]，与 materialId 同式，不新增 checksum 体系）；随包 Office Python 无 httpx → `_http.py` 用标准库 urllib 实现同名接口，`court_client` 显式消费现网络配置（HTTPS_PROXY/HTTP_PROXY，基准 127.0.0.1:10808），不强制原 `trust_env=False`、不私建第二代理配置；测试经 `runtime.http_transport` 注入合成传输不访问真实法院；浏览器走可注入服务并 finally 清理（子爬虫自建 context 亦清理并计数）；`_download_via_direct_api` 去签收调用、`_confirm_receipt_via_direct_api` 改独立用户签收动作（confirmed/rejected/unknown，unknown 不自动重发）；广东 `files` 返回实际解压 FID、`../` 跳过并列出、解压失败 `GDEMS_ZIP_EXTRACT_FAILED`、逐文件失败/登记失败不假完整成功；页面「确认并预览材料」「下载文书并核验」须用户明确确认（未授权 `USER_CONFIRM_REQUIRED` 零点击）；验证码缺私有识别器取一次图后抛 `CAPTCHA_REQUIRED` 待人工，`captchaAnswer` 续跑（绝不 12 次空识别）；`skipRemoteIds` 跳过已成功且 FID 落盘项、同名不同远端 ID 各存一份；简易送达只用所选 `jysd_lawyer_phones`；湖北纯 HTTP 链路不再被缺 Chromium 阻断。
  - 新增薄适配文件（本包代码）：`runtime.py`、`leaf.py`、`cli.py`（随包 Office Python `-I -B -X utf8` stdin/stdout JSON）。
- **交付文件与真实接线**：
  - `plugins/dsh-engine/workspace/upstream/legal-rules-cn-ref/court_document/*`（new，见上）。
  - `plugins/dsh-engine/workspace/material-jobs.js`（modify·追加）：导出 `courtFidForPath`、`courtRetryDelayMs`、`classifyCourtFailure`、`claimMaterialJob`（pending 原子 claim/仅超时 lease 可恢复/签收 unknown 须 confirmedReview/可重试分类+指数退避，不 reset 全部 running）、`registerCourtDocumentResult`（source/deliveryId/docNo/operator/fid/url/downloadStatus/error；同 source+remoteId 且 FID 落盘跳过成功，失败项只重试其文件；同名不同 ID 各存）、`summarizeCourtDocuments`、`createCourtDocumentService`（`runCourtDownload`/`resumeCourtDownload`/`confirmReceipt`/`cancel`/`list`/`status`/`close`；任务原子落盘 `workspace-data/material-jobs/court/jobs/<id>.json`，浏览器 opened/closed 写回任务记录）。
  - `plugins/dsh-engine/workspace/index.js`（modify）：`officeRuntime().python` + `cli.py` 隐藏窗口子进程叶子（继承现代理环境）；挂载 `/api/juscite-workspace/court-document/{jobs,status,start,resume,receipt,cancel}`（receipt 独立用户签收；带 caseId 时校验案件归属/edit 权限）；`ctx.effect` 关闭服务。
  - `plugins/dsh-engine/workspace/client/workspace-client.js`（modify·追加）+ `client/index.js`（build-dsh-client 重建）：材料任务页追加 `CourtDocumentPanel` 区块（`data-court-document`）：列链接/文书/远端ID/文书号/FID/真实状态/原 URL/失败原因、人工验证码图像+输入+「提交验证码并续跑」、等待用户确认页面操作、缺失/失败续跑、独立签收区（`data-court-receipt`，点击前 confirm 明示可能有送达效果，unknown 需核对后确认再次发送）；`registerVideoPage` 注册与原页不动。
  - `plugins/dsh-engine/workspace/video.js`（modify·仅增量字段）：候选补 `sourceLineId` 与 `caseId`（`task.termCase` 时）来源/状态字段，digestVideo 原链与算法不动；`client/video-client.js` 未改（`registerVideoPage`、时间戳回看、缺口展示原样保留）。
  - `plugins/dsh-engine/workspace/package.json`（modify）：files 增 `upstream/legal-rules-cn-ref/**`。
  - `probes/check-court-document-scraper.py`（new）：对 upstream 复制件跑七站合成 HTTP/DOM/Download 夹具与签收独立/广东 ZIP/跳过续跑/验证码暂停续跑/浏览器环境与 context 清理/未授权不代点断言（无真实法院访问）。
  - `probes/absorb-P05.suite.mjs`（modify；末尾追加 `section('P05-W59', …)`）：材料任务服务（claim/登记/跳过续跑/签收独立/验证码/用户确认/退避）、真实 workspace 宿主路由挂载与真实 Python 叶子环境报告、客户端构建产物/装载/页面渲染、视频时间戳回看与不补画字段对照。
- **验证现状（本席 worktree 实测）**：见 `分包施工/施工记录/P05-W59/回传.md`（`py -X utf8 probes/check-court-document-scraper.py` 143 checks 通过；`node probes/absorb-run.mjs P05 P05-W59`；`node probes/probe-workspace-video-host.mjs`；`node packaging/scripts/build-dsh-client.mjs …`；`npm --prefix runtime run build`；三关与真实宿主启用/禁用/再启用如实记录）。
- **NOT_RUN/UNKNOWN**：真实法院站点账号/VPN/线上协议与法定签收效力（全合成传输/合成浏览器夹具/合成验证码；真实登录与签收未跑）、真实 Playwright 浏览器执行（随包 Office Python 无 playwright，缺二进制报确切环境；DOM 站用合成页面/下载夹具验证）、Electron/EXE 端到端与真实界面点击（构建产物+真实宿主装载/页面渲染）、P11-W55 短信子任务（soft 未就绪，短信凭证由任务 DTO 携带 `court_sms_content` 兜底）、P14-W07 集成目录未就绪（法院账号配置由请求 config 携带）、远程模型/ASR/视觉（原 WIP 未改，按 P02 A1297 另验）。

## P11-W06 派生工作区文件模型与研究交付契约（documents CAS 原子化）（A1164 主项＋A0804 并入差异；2026-12-19；来源=case-collab-ref 复制后适配 + 自家代码 modify_existing）

- **来源登记（主审集中令：登记集中本档，成品代码零文件头来源声明）**：
  - `case-collab-ref 20261206_克隆 case-board`（PolyForm-Noncommercial-1.0.0；Required Notice: Copyright © 2026 江苏case-collab-ref(无锡)律师事务所 · case-collab-ref (https://lawtools.top)；LICENSE/NOTICE 已随包保留为 `plugins/dsh-engine/workspace/LICENSE-case-collab-ref.txt` 与 `NOTICE-case-collab-ref.txt`，不标 MIT 或宽许可）：
    - `src-tauri/src/chat/tools/workspace_files.rs`（620 行）的 list_files/read_file/create_file/write_file/rename_file/archive_file + require_editing_target/require_new_workspace_file_permission/workspace_edit_policy/safe_title/read_bounded/write_atomic → `plugins/dsh-engine/workspace/derived-documents.js`（safeTitle/requireDocumentId/requireNewWorkspaceFilePermission/requireEditingTarget/resolveScope/readDocument/createDerived/updateDerived/archive/editTarget 服务与 7 工具注册）。适配三点：scope 只取持久 thread→case/turnId 绑定（不信任模型 caseId/path 参数）；正文写穿现 docs documents/doc_versions（原件只读、派生稿 kind='derived' 可写，不建第二库）；来源链接写 documents.source_of 与 doc_versions.note，显式复制后新成品可编辑。Rust/Tauri/ai_workspace 双库/AppData 范围判定不搬。
    - `src-tauri/src/chat/artifact_intent.rs`（114 行）的 from_user_message/contains_save_negation/should_create_fallback/prompt_contract 纯逻辑 → `plugins/dsh-engine/workspace/research.js` 末尾 P11-W06 段（artifactIntentFromUserMessage/containsSaveNegation/artifactRequires/artifactPromptContract/shouldCreateArtifactFallback/createResearchDelivery）；P 明确输出设置 prefs 优先于关键词命中。
  - 其余均自家代码 modify_existing（docs/index.js updateDocument 的 SAVEPOINT+WHERE revision CAS 已由 P02-W54 在同一共享文件落地，本包实读核对未重复改；/docx/save 在 docs/docx.js 现路由复用）。
- **实际修改（自家代码）**：
  - `plugins/dsh-engine/workspace/derived-documents.js`（new）：createDerivedDocumentsService + registerDerivedTools（workspace_list/read/create/write/rename/archive/edit_target）；状态文件 workspace-data/derived-documents/state.json 只存 thread→{caseId,turnId} 与 editingDocumentId/allowNewWorkspaceFile（不镜像正文）；大小/标题边界（10MB 读 / 20MB 写 / safeTitle 120）；写经 docs CAS expected_revision 409 保稿；soft-delete 归档仅派生稿。
  - `plugins/dsh-engine/workspace/research.js`（modify）：追加 artifact 契约与 createResearchDelivery（create 只建一次/幂等/读取时 revision update/409 保稿/from-markdown docx/save 附回同一 reportDocId/失败留正文 partial 可重试）；saveReportToDocs 改走 delivery（研究完成回调）；createResearchService 增 delivery/materialToolAllow；严格材料作业线（documentIds + caseMaterials only）allow 限定为 7 个 ID 工具并经现 toolPolicy 与 Skill/角色工具求交。
  - `plugins/dsh-engine/workspace/index.js`（modify）：apply 挂 docsWrite loopback port + createDerivedDocumentsService + registerDerivedTools + researchDelivery（传 researchService）；新增 /derived-workspace/{list,edit-target,copy,archive,deliver,delivery-status} 路由（用户动作才设编辑目标/另存许可/显式复制）。
  - `plugins/dsh-engine/workspace/client/workspace-client.js`（modify）+ `client/index.js`（build-dsh-client 重建）：DerivedWorkspacePanel（派生成品栏：来源/派生 ID、只读/可写徽标、版本、编辑目标与另存许可、打开走 docs-writing、409 冲突「重读/另存副本」、显式复制、仅派生可归档、研究稿保存三态）与 derivedWorkspaceStatusView；挂 HomePage 深研结果区。
  - `plugins/dsh-engine/workspace/package.json`（modify）：files 增 `derived-documents.js`。
  - `probes/absorb-P11.suite.mjs`（modify；末尾追加 `section('P11-W06', …)`）。
- **验证现状（本席 worktree 实测）**：见 `分包施工/施工记录/P11-W06/回传.md`。
- **NOT_RUN/UNKNOWN**：真实模型研究回合（合成回合计数夹具）、真实 Electron/EXE 界面点击（构建产物+宿主装载断言）、真实 LibreOffice from-markdown 语义（用合成 DOCX 字节走真实 docx/save 路由）、法律事实/正确性未验。

## docs 包 P01-W15 卷宗交付物：Bates 编号与文档清单 DOCX 生成器（A0226 主项 + A0233 并入差异；2026-12-19；来源=docassemble 复制后适配 + cn-legal-ref 复制后适配 + 自家代码 modify_existing）

- **来源与许可（集中令：登记集中本档，成品代码零文件头来源声明）**：
  - docassemble（MIT；本地取证副本 `<local-workspace-archive>`）：`docassemble_base/docassemble/base/bates.py`、`marisol/marisol.py`、`marisol/__init__.py` → `packaging/assets-src/skills/legal_document_formatting/scripts/upstream/marisol/`；MIT `LICENSE.txt` 原样随目录，原 `__license__` 通知保留。适配：CropBox/rotation 显示坐标、NotoSansSC 中文字体、None 默认值与逐件结果；详见该 skill `SOURCE.md`「scripts/upstream/marisol/」节。
  - juscite-cn-legal-ref-261205-v0.3.17（无许可文件 NONE；本地取证副本 `<local-workspace-archive>`）：`document-organization/scripts/` 六件 → `packaging/assets-src/skills/cn-legal-ref-document-organization/scripts/`（`organize_document.py`/`pdf_to_images.py`/`ppt_to_images.py`/`split_long_image.py`/`video_to_image.py`/`requirements.txt`）。无许可文本可迁故不设 LICENSE.txt、不标宽许可；授权归业主。适配（资源 ID+revision、二元序、partial/errors、材料编页→物理页映射、律师改组、缺后端具名、pypdfium2 fallback）详见 `packaging/assets-src/skills/cn-legal-ref-document-organization/SOURCE.md`。
- **实际修改（自家代码）**：
  - `plugins/dsh-engine/docs/tools.js`（modify）：`OPERATIONS` pdf 加 `bates`、docx 加 `document-list`；`missingDocumentWorkerArgs`/参数校验；`executeBatesOperation`（skill_runner→pdf_worker bates；产物限受控 exportsDir；同 `exec.signal`/超时；partial/error 置 isError）；`executeDocumentListOperation`（同 worker Python 通道调 cn-legal-ref organize_document.py；`--output` 限 exportsDir；manifest 落受控文件回读避免 16k stdout 截断；产物经 `docsBridge.registerGenerated` 调现 docs 导入/版本注册面登记 deliverable）；`cancelledOutcome`。
  - `plugins/dsh-engine/docs/index.js`（modify）：`pdfTools.docsBridge = { exportRoot, registerGenerated }`；新增 HTTP 面 `/bates`（preview/generate；有序源 base64→受控 workId 目录→worker；同名输出由 worker 具名拒绝）、`/document-list/prepare`、`/document-list/generate`（材料 base64→materials/ 独立根→prepare 归组建议→generate 分类生成+登记 docs）。不新造 worker/API/Markdown 正文库。
  - `plugins/dsh-engine/docs/client/docs-client.js`（modify）+ `client/index.js`（build-dsh-client 重建）：DocsPage 新增「卷宗交付物」区（`ZongjuanDeliverables`）：Bates 有序源 PDF/表单全默认值/预览号段/生成逐件清单（sourceFid/页/Bates 对齐）；文档清单选择材料集→显示三级归组建议（组名可改，内容识别项填类型/摘要/置信度）→生成 DOCX 并登记 docs 版本→显示 manifest 逐源回链与 errors。
  - `plugins/dsh-engine/cases/client/cases-client-source.js`（modify）+ `client/cases-client.js`（build-dsh-client 重建）：证据页新增 `CasesBatesPanel`「Bates 编号」入口：按证据记录排序选择源证据版本→预览号段→调 docs bates 产物→按 ev_ID+revision+源页回填证据清单编号列（材料主档不另存正文，ev_ID 保持，Bates 号不冒称材料唯一 ID）。
  - `packaging/assets-src/skills/legal_document_formatting/scripts/pdf_worker.py`（modify）：`cmd_bates`/`main` 新增 bates 子命令（`--input` 可重复或 JSON 有序源清单；`--output-dir`；`--prefix/--digits/--start/--area/--horizontal/--vertical/--font-size` 全显式默认；`--preview-only`）；逐件输出 `{sourceFid, revision, sourcePage, bates, outPath}`；坏件/碰撞逐件错误、号段占用稳定、源件不覆盖、输出字节落受控目录；`_ensure_upstream_pdf_paths` 复用现 Office 依赖闭包（watermark/py311-site 的 pikepdf，无新服务）。
  - `packaging/assets-src/skills/legal_document_formatting/scripts/upstream/marisol/*`（new；见上）与 `packaging/assets-src/skills/cn-legal-ref-document-organization/*`（new；见上）及各自 SOURCE.md / LICENSE.txt。
  - `probes/absorb-P01.suite.mjs`（modify；末尾追加 `section('P01-W15', …)`）。
  - `packaging/hashes/assets.sha256`（modify；新增/变更资产哈希入册）。
- **验证现状（本席 worktree 实测）**：见 `分包施工/施工记录/P01-W15/回传.md`（`node probes/absorb-run.mjs P01 P01-W15` 全段通过；两客户端 build-dsh-client 成功）。
- **NOT_RUN/UNKNOWN**：真实 OnlyOffice 桌面/Electron 界面点击编辑（未直启 Electron；DOCX 由 LibreOffice 真实渲染核对页数/页序 + python-docx 结构断言）；真实 PowerPoint COM 转换（依赖用户已有 Office，合成夹具未装；缺后端具名 partial 已验）；真实 workspace 已转页缓存复用（P13-W08 软前置走基本本地原件路线）；真实案件证据 ev_ID 的端到端 UI 点击（契约/产物/标记已验，浏览器 UI 连续操作未跑）；法律事实/正确性未验。

## P13-W111 本地配方编排与校验（recipe-policy：parent/leaf、lint、五类配方夹具）（C024 主项＋K0246/U0165 并入差异；2026-12-19；来源=自家代码 modify_existing/复用 P02-W16 recipe-policy.js，无第三方复制）

- **来源与边界**：无第三方原件复制（`copied=false`；不搬 legal-work-methods-ref 递归云部署脚本、不搬 Python 仓 lint，原卡只有差异规格）。配方领域逻辑只落 `plugins/dsh-engine/workspace/recipe-policy.js` 单文件；P02-W16 既有结构化结果消费函数（`registerRecipeEntry`/`validateIntentParams`/`auditDispatch`/`readRecipeAudit`/`consumeStructuredResult`）原样保留，本包只追加导出。不改 runtime（`toolPolicy` 通用字段链属 SYS-01 外部依赖）；不改许可。
- **实际修改**：
  - `plugins/dsh-engine/workspace/recipe-policy.js`（modify，共享文件按共享序 P02-W16 位次，只追加本包导出）：`RECIPES` 五类配方定义（docket/launch/reg/renewal/diligence 的 parent.role/steering、leaf.role/tools/schema、windows、categories）；`RECIPE_TOOL_TABLE` 现有效工具表（仅标 read 的 workspace 只读工具可入叶子 allow；write/MCP/外发/delegate 分类在表）；`lintRecipe` 拒 write/MCP/外发/默认全开（空 allow 或 `*`）/`delegate_task`/未登记工具/缺 `leaf.schema`（含 parent 显式 tools 越权），返回 `{ok:false,reasons:[{recipe,role,tool}]}`；`effectiveTools` 取配方清单∩律师启用集，空交集 `{tools:[],ok:false,reason:'no_tools_enabled'}`；`validateLeafOutput` 本地严格校验（未知键/错类型/缺字段/非法枚举/长度 + 各配方语义：docket 送达不明 `needs_verification=true`/`deadline=null`/`calendar_written=false`；launch 六周窗口/建议日早于发布日/无批准语义；reg 三档分 material/informational/skip 并回原文/`authority_modified=false`；renewal 默认 90 与显式 180 分开记录不覆盖默认；diligence 沿 U0163 typed 列模型 + 局部重跑选中/保留行互斥且覆盖全部行）；`createRecipePolicy` 以 `dataDir/recipes.json` 存每配方启用态（缺省停用、原子写、未知配方/非布尔具名 422）；`renderSteering` 只渲染声明字段并转义输入尖括号；`renderRecipeDraft` 产出可回读草稿正文。
  - `plugins/dsh-engine/workspace/index.js`（modify，共享文件按共享序 P13-W111 位次；只动 import 区与 `apply()` 末尾）：import recipe-policy 导出；apply 末尾 `createRecipePolicy({dataDir:process.env.JUSCITE_DATA_DIR})`，`ctx.tools.register(defineTool(...))` 注册 `workspace_recipes_list`（policy auto：五类配方 id/说明/启用态/合法工具清单）与 `workspace_recipe_run`（policy on-request：参数 `{recipeId,caseId,inputs}`；先 lintRecipe 与启用态，未启用抛 `ToolError('recipe_disabled')`，lint 失败抛 `recipe_lint_failed`+reasons；`effectiveTools` 交集为空抛 `no_tools_enabled`；经现 `loopback`（或注入 `config.loopback`）POST `/v1/runtime/delegation/child-run`，threadId/turnId/callId 取自 exec 不信模型参数，body `toolPolicy:{mode:'allow',allow:effective.tools}` + 渲染 steering；等真实终态后解析叶 JSON 并 `validateLeafOutput`，失败抛 `recipe_leaf_schema_failed`（只带路径+code，不向父级回原始输出、不落稿），取消/失败抛 `recipe_cancelled`/`recipe_leaf_run_failed` 不伪造完成；通过后经现 `docsWrite.create` 落 `kind='recipe_draft'`、`artifact_role='deliverable'`、`source_of='recipe:<id>:<caseId>'` 可回读草稿）。挂 `GET /api/juscite-workspace/recipes` 与 `POST /api/juscite-workspace/recipes/enabled`（施工单 `PUT /recipes/:id/enabled` 按现 exact Fetch 路由约束只收 GET/HEAD/POST 且无参数段，按 cases/index.js 既有映射动词化为 POST+body；400 非闭集 code 会被 runtime 投影为 invalid_request，具名校验错误用 422 保 code）。
  - `plugins/dsh-engine/workspace/recipe-policy.probe.mjs`（new，独占）：合成夹具断言五类配方 lint 全过且各自 schema 校验正例；四个 lint 负例（write/mcp_call/外发 web_research/空 allow）各准确指出 `{recipe,role,tool}`，另验星号默认全开/未登记工具/父级越权/缺 schema；`leaf.tools` 含 `delegate_task` 被拒；`effectiveTools` 空交集 `no_tools_enabled` 与非空交集；docket 送达不明不产生期限不写日历；四个非法叶 JSON（含 write 动作/含 MCP 调用/含外发/schema 缺字段）+ 错类型/非法枚举在父级前拒；launch 建议枚举 review/flag/fyi/skip 与建议日约束/无批准语义；reg 三档回原文；renewal 显式 180 与默认 90 分开记录；diligence 重跑三件不改其余行；recipes.json 启用态持久化与 steering 转义。
  - `probes/absorb-P13.suite.mjs`（modify，共享文件按共享序 P13-W111 位次；只末尾追加 `section('P13-W111', …)`）：`absorbRig({plugins:['workspace','docs']})` 隔离 + 假 child-run transport：工具/路由清单、未启用 run 拒 `recipe_disabled`、启用 docket 合法 run 落可回读 docs 草稿并断言 child-run body `toolPolicy` 与 steering 转义、禁用→再启用、含 write 动作及 MCP/外发/缺字段非法叶 `recipe_leaf_schema_failed` 且不落稿无原始输出泄漏、launch 建议枚举与无批准语义且批准字段/建议日晚于发布日被拒、reg/renewal/diligence 同链落稿、取消（aborted）/失败终态不伪造完成、`rig.reopen()` 重启后启用态恢复且无幻影稿并再运行成功。
  - `plugins/dsh-engine/PROVENANCE.md`（modify）：本节。
- **探针与验证入口**：`node plugins/dsh-engine/workspace/recipe-policy.probe.mjs`（全绿 exit 0）；`node probes/absorb-run.mjs P13 P13-W111`（假 child-run transport 断言运行链）。
- **验证现状（本席 worktree 实测）**：见 `分包施工/施工记录/P13-W111/回传.md`。
- **NOT_RUN/UNKNOWN**：真实模型/真实 `POST /v1/runtime/delegation/child-run` 端到端（套件按施工单检查入口用假 child-run transport；真实 toolPolicy allow 传递/强制属 SYS-01 外部依赖，集成验收核对）；真实律师账户/凭据/网络（全合成）；桌面 UI 配方开关（不在本包，recipe_run 为工具入口）；法律正确性未验。

## P05-W80 本地配方步骤执行器：DynamicWorkflow 七类步骤的人控本地叶子（U0119 主项；2026-12-19；来源=legal-rules-cn-ref legal-rules-cn-refHybridSystem（MIT；仓根 LICENSE 正文后附 2026-11-29 起限制，见前节登记，不标宽许可）语义移植 + 自家代码 modify_existing）

- **来源与许可（集中令：登记集中本档，改过的原文件一律不加文件头来源声明）**：
  - `<local-workspace-archive>`（MIT；20261206 克隆，版本锚同前节 `4c0ded904c5c63a15c5820ac5e2c9df8c522a596`）：`DynamicWorkflow.run`（399–479）与分派/七 handler/信号段（590–1002）、`_resolve_dotted`/`_eval_condition`/`_build_step_args`/`_resolve_on_fail`（280–390）的状态/输出/失败分支语义 → `plugins/dsh-engine/workspace/recipe-policy.js` P05-W80 段（Python→JS 重写，无逐字复制；不搬 Temporal/Redis/Celery、activity 注册表、MCP 调度器或另一 Agent 核）。要件：七类分派 gate/wait/condition/delay/llm/http/activity；gate/wait 由 step_id 信号改为持久 run 文件 + 人控 resume（错 step_id 不推进、wait 超时标 timeout 且不等于批准）；condition 沿用原声明字段比较（eq/neq/gt/lt/contains/exists，不扩比较器）；`on_fail` abort/skip、`step_outputs`/`_last_output`/condition `goto_false`/skip_next 语义保留；code 类型在源禁用拒绝、未知类型源默认回退 activity——按施工单改法(3) 改为显式具名拒绝（不回退 activity）；重启恢复不重跑已成功步骤、不重写已保存 DOCX（产物按 ID/revision 复用）。无新增随包资产，不设资产目录 SOURCE.md/LICENSE.txt，未改 `packaging/THIRD-PARTY-NOTICES.md`、未新增 `packaging/assets-src`（无需 gen-assets-manifest）；成品代码零文件头来源声明。
- **实际修改**：
  - `plugins/dsh-engine/workspace/recipe-policy.js`（modify，共享文件按共享序 P05-W80 位次；仅顶部 import 增 `readdirSync`/`randomUUID` 并在文件末尾追加本包导出，不改 P02-W16/P13-W111 已有函数）：`RECIPE_STEP_TYPES` 七类闭集；`RecipeStepError`；`validateLocalRecipeSteps`（code→`recipe_step_type_forbidden`、未知类型→`recipe_step_type_unknown`、step id 非空唯一）；`evalConditionStep`（原声明字段比较）；`runGateStep`/`resumeGateStep`（step_id 精确匹配才推进；拒绝→rejected）；`runWaitStep`/`resumeWaitStep`/`expireRecipeWait`（`{confirmed:true}` 才推进；超时状态 timeout、输出 `{received:false,timeout:true}`、无 approved）；`runDelayStep`（持久 `dueAt` 落 `<dataDir>/recipe-runs/<runId>.json` + 进程内定时器；重启 re-arm；`dispose` 清理）；`runLlmStep`（调用方注入 `childRun`，allow 取 `lintRecipe`+`effectiveTools` 配方交集且 `step.config.tools` 只能收窄不能扩；越权 tool_calls 返回拒 `recipe_step_tool_denied`；同 Pi 单子回合并保留 childId/usage，无第二模型核）；`runHttpStep`（仅用户配置精确 URL 目标，未配置具名 `recipe_http_target_not_configured` 且零请求；只允许无凭据 http(s)）；`runActivityStep`（先核对当前公开 DSH 工具面再经注入 `callTool` 调用，非公开工具 `recipe_activity_tool_unknown`）；`dispatchStep`（七类分派，code/未知类型显式拒绝）；`runLocalRecipeSteps`/`resumeLocalRecipeStep`（逐步落盘、gate/wait/delay 挂起、cancel 终止后续步保已成功产物、retry 仅重做失败步骤且成功步骤 attempts 不变/产物按 ID/revision 复用）；`createRecipeStepRunner`（`<dataDir>/recipe-runs/` 持久 run 库，启动扫描 recover 未决 delay/wait/running）；`listRecipeRuns`。
  - `plugins/dsh-engine/workspace/index.js`（modify，共享文件按共享序 P05-W80 位次；仅 import 区增 `createRecipeStepRunner` 并在 `apply()` 末尾 C024 段后追加）：接线 `childRun`→现 loopback `POST /v1/runtime/delegation/child-run`、`callTool`→先 `GET /v1/runtime/mcp/catalog` 核公开工具面再 `POST /v1/runtime/mcp/call` `juscite-dsh/<工具>`、`httpTargets`→`config.recipeHttpTargets` ∪ `<dataDir>/recipe-http-targets.json` 精确 URL；`ctx.effect(() => () => recipeStepRunner.dispose())` 清理在途 delay/wait 定时器；注册两工具 `workspace_recipe_steps_run`（policy on-request：启动本地七步配方并持久 runId）、`workspace_recipe_steps_resume`（policy on-request：人控 resume/cancel/retry）；挂 `GET /api/juscite-workspace/recipe/steps?runId=`（无 runId 返回清单；未知 404）与 `POST /api/juscite-workspace/recipe/steps/resume`（body `{runId,stepId,decision}`；错 step_id 409 `recipe_step_not_waiting`）。C024 既有两工具/两路由零改；不引 Temporal 服务。
  - `probes/absorb-P05.suite.mjs`（modify，共享文件按共享序 P05-W80 位次；只文件末尾追加 `section('P05-W80', …)`）：`absorbRig({plugins:['workspace','docs']})` 隔离 + 本地合成 HTTP 目标 + fake child-run（模拟 SYS-01 受限子回合）+ extra 转发 `/v1/runtime/mcp/catalog` 与 `/v1/runtime/mcp/call` 到真宿主 `dshToolCatalogRecords()/runPluginTool()`；断言七类各一合成配方闭合、错 step_id 不推进、wait 超时 timeout/外部确认、code/未知类型具名拒绝、重启恢复未决步骤且不重写已保存 DOCX、取消终止后续步保产物、局部失败仅重做该步/产物 ID+revision 复用、http 未配置目标具名拒绝零请求、llm 越权工具被拒（allow 之外）、ctx.effect 清理在途 delay 定时器 + 真实宿主禁用/再启用/持久恢复。
  - `plugins/dsh-engine/PROVENANCE.md`（modify）：本节。
- **偏差与裁定记录**：
  - 「delay 用同 butler 持久到期调度」：实查 butler 现面只有待办 `due`（YYYY-MM-DD 日粒度，`butler/tasks.js`）与 `maintenance.js` 周期维护任务（`next_due`/interval），无任意到期时间戳的通用到期调度 API 可调；未就位，故按「未就位时 delay 步骤具名不可用」的精神改为本包持久 run 文件 `dueAt` + 进程内定时器（`ctx.effect` 清理、reopen 按剩余 `dueAt` 重新 arm），未冒充接 butler。若主审要求必须接 butler 调度器，集成时裁定。
  - `llm` 的 toolPolicy allow 传递/强制同 C024：body 已带 `toolPolicy:{mode:'allow',allow}`，真实 `POST /v1/runtime/delegation/child-run` 当前固定 `toolPolicy:'none'` 且不消费请求字段（SYS-01 未就位）——生产 llm 步骤的 allow 强制执行属 SYS-01 外部依赖；本包只保证不下发扩大的 allow，并对子回合返回的越权 tool_calls 具名拒绝，集成验收核对。activity 经 `/v1/runtime/mcp/call` 走真 DSH 工具管线（需 exact threadId/turnId/callId）。
- **探针与验证入口**：`node probes/absorb-run.mjs P05 P05-W80`；`node plugins/dsh-engine/workspace/recipe-policy.probe.mjs`。
- **验证现状（本席 worktree 实测）**：见 `分包施工/施工记录/P05-W80/回传.md`。
- **NOT_RUN/UNKNOWN**：真实模型/真实 child-run `toolPolicy` allow 强制执行（SYS-01 未就位；套件用 fake 子回合）；butler 持久到期调度真实接线（见偏差）；真实律师账户/凭据/网络（全合成，HTTP 仅本地 127.0.0.1 合成服务）；桌面 UI 点击；RAG/模拟庭审（A1299/A1300）与类案评分（A1301）按施工单备注不在本包；法律正确性未验。

## P13-W179 课件画布（V7 课件半边：画布包装模块、studio 命令行模式、viz 四叶子与页签）（2026-12-19）

- 来源与许可：new-litigation-visualization 3.1.0，viz-ref，AGPL-3.0-only。复制改 `packaging/assets-src/skills/viz-ref-legal-courseware-master`（整目录搬入并新增 LICENSE.txt/SOURCE.md；`scripts/studio.py` 薄改无头 `--request/--response` 四命令、csv/docx 内容导出与整数分金额换算，文件头注明来源与改动；`web/` 不随包复制，界面改编为插件模块）；逐文件说明与原权声明见该资产目录 SOURCE.md，原权利声明未改，未标任何宽许可。
- 来源登记（集中令：登记集中本档，成品代码零文件头来源声明）：
  - `web/studio.html`（DOM 骨架、CSS 与画布逻辑：拖卡/吸附/撤销/缩略图版本缓存）与 `web/grid.js`（磁吸网格几何原样逻辑）→ `plugins/dsh-engine/viz/client/upstream/viz-courseware.js`（new）：export function `mountCourseware(root, api)` 与纯函数 `mergeDeck(base, mine, theirs, choices)`；$/$$ 查询限 root 内、事件在 destroy 卸载；原 fetch/图片/下载调用全部改走 api 注入回调（open/save/compose/export/download/cancel）；保存异常 try/finally 恢复 saving/dirty 标志；同页冲突弹 base/mine/theirs 三栏由律师点选（resolveConflicts）、异页编辑自动合并；金额字段（module.amount）经 calc 整数分（parseYuanToCents/centsToYuanString）换算回填；不复制品牌资源、不新建 loader；api 调用按 job 串行（cancel 不排队可打断在途 export）。
  - `scripts/studio.py` → `packaging/assets-src/skills/viz-ref-legal-courseware-master/scripts/studio.py`：保原 Project/compose/rules/export；新增 `--request <请求JSON>` / `--response <响应JSON>` 无头模式（open/save/compose/export 单命令；退出码 0/2/3=成功/待输入/不支持；不启 HTTP、不监听端口），export 增设 csv 与 docx（markdown）内容及金额字段整数分（零浮点）；docx 内容行以 `> ` 引用块避免以数字开头的卡片文字被 Markdown 当编号列表。
- 自家代码（独立实现）：
  - `plugins/dsh-engine/viz/index.js`（modify·apply 内追加）：课件 job 四叶子 `/api/juscite-viz/courseware/{start,command,status,artifact}`（复用 route 工厂）。/start 入参项目 JSON（+可选 assets 文本表）→ `resolveArtifactsDir()/courseware/<jobId>/`；/command 白名单闭集 open/save/compose/export（逐字面值，越界 400）经现 viz 通道（resolveScript + findPython + python.js launcher 隐藏窗口，cwd/TEMP 均为 job 目录）跑 studio.py `--request`，单并发（job.running 同步置位）；/status 查 running/last，POST cancel 中止子进程树（stopTree）并清临时件；/artifact 按 jobId+文件名白名单读取；DOCX 目标格式由服务端调现 docs 真正 DOCX 通道 `/api/juscite-docs/write/export`（from-markdown）后原子落 `exports/`；输入/项目 ID/输出全部限定 job 目录。
  - `plugins/dsh-engine/viz/client-source.js`（modify·追加）+ `client.js`（build-dsh-client 重建）：VizPage 新增「课件画布」页签 → CoursewareSection（按钮 POST /courseware/start 建 job → mountCourseware 挂本页容器；保存/导出/下载/取消走 /courseware/* 认证路由）。
  - `probes/absorb-P13.suite.mjs`（modify；末尾追加 `section('P13-W179', …)`）。
  - `packaging/hashes/assets.sha256`（modify：新资产 39 件入册）。
- 验证现状（本席 worktree 实测）：见 `分包施工/施工记录/P13-W179/回传.md`（A 直跑 studio.py --request 四命令退出码 0/2/3/1 与产物；B viz 四叶子真路由+冲突不覆盖+pptx/csv/docx 真通道+金额整数分+取消无半成品；C jsdom 挂真画布手测拖卡/吸附/撤销/换页/重开+版本缓存+三栏冲突选择/取消+异页合并+金额回填；D 真实宿主启用→禁用→再启用）。
- NOT_RUN/UNKNOWN：Electron/EXE 端到端与真实浏览器点击（jsdom 挂真模块+真路由）；真实模型/AI 生成（原 studio.html AI 入口未搬，命令白名单四命令不含 /api/ai）；LibreOffice 打开本轮导出件（仅 OOXML/ZIP 结构与文字回读）；法律内容正确性未验。

- DOCX 兜底：DOCX 目标格式优先调现 docs 真正 DOCX 通道 `/write/export`（响应 `engine:'docs-write-export'`）；若同进程内 docs 技能根已被缓存为不可解析（例如更早的 docs `/environment` 在未注入 JUSCITE_SKILL_ROOTS 时先调用），改用 viz 内建最小 OOXML DOCX 写出（`zipStore` + `word/document.xml`，`engine:'builtin-ooxml'`，仍是 `.docx` 真 DOCX，不产 HTML 伪 `.doc`），engine 在响应如实标注。

## P13-W181 跨代理交接材料（2026-12-19）

Anthropic PBC，[legal-work-methods-ref](https://github.com/anthropics/legal-work-methods-ref/tree/4a6c651889c97cc9140580363c73e0eb17379c2b/scripts)，Apache-2.0。scripts/orchestrate.py、scripts/validate.py 放入 flow/upstream/cfl，许可原文为同目录 LICENSE.txt。orchestrate.py 的 Anthropic SDK 导入及托管循环移入原独立 CLI，产品不调用，闭集、模板、提取、封帧函数保留。validate.py 原样保留，仅在开发校验时加载固定合成 schema。

flow/handoff.js 在宿主授权后核验本线程当前回合的工具调用和已完成来源，复验后才返回。flow/handoff.py 只转入已核字段，不给提取器传文书，拒绝 note 和 event，固定模板构造交接预览，事件时间取自宿主。宿主审计只持久化事件标识、白名单意图与目标、结果码，不含材料。依赖使用 packaging/assets-src/office-runtime/handoff/py311-site 的离线闭包，版本、字节来源和许可证见该目录上级 SOURCE.md。

## P13-W20 · 2026-12-14

acl-matrix-ref，获准本机 20261206 快照 fdb81bc0e66b3a8cfbe4437eab07287b769def8a，GNU AGPL-3.0，许可原文见 cases/upstream/prism/LICENSE.txt。backend/src/modules/ai/usagePolicy.ts 全件转 cases/upstream/prism/usagePolicy.mjs，仅剥类型及转构造器属性，保留 UsagePolicyError、ReviewUsageBudget、UsagePolicyService 和 mapWithConcurrency；追加 createUsagePolicy 以恢复审查预算快照，按回合回执收敛预留。backend/src/jobs/{repository,enqueue,types,workerRuntime}.ts 的幂等入队、单次租约、续约、过期恢复和有界失败处理转写为 cases/jobs-lease.js 及 contract-reviews.js，改用原 cases 主库 SQLite 短事务和受控 Pi 回合。审查步骤同案保存，保留人工续跑，未复制跨域队列框架或新建模型执行器；客户端沿原审查入口显示状态。未迁移其余 owner 的作业，未更改原许可。

## P12-W53 问卷作者区与项目包

- [docassemble 1.10.18](https://github.com/jhpyle/docassemble/tree/12332fcfe7bc992cff96c4b4ab993949bb632412) 的作者区参考 docassemble_webapp/docassemble/webapp/develop/views.py 及 files/savedfile.py 第 535 行起的项目导出处理。后者原件 SHA256 ef889d74ccf39ea083b6558ec57002d71b30d93c2abd129ea9a5ab4012ea2729。cases/upstream/docassemble/package_export.py 适配为显式参数、受限目录与 UTF-8 ZIP，保留文件和元数据，不运行安装脚本。MIT 原文沿 cases/upstream/docassemble/LICENSE.txt，SHA256 91ae58f435c51c83d08ed2970f99502b514f67b5f99c3b9be1b0d1eb7fa98048。
- cases/interview_author.py、interview-authoring.js 及客户端按现有宿主独立实现，复用既有 CM6 和本地 worker。原函数及日期库随 packaging/assets-src/interview-runtime 提供，二维码延迟加载差异见该目录 SOURCE.md。仅解释白名单数据题与常量，外来 Python、YAML 指令、模板代码均不执行。DOCX 模板提取段落和表格文字重排，不导入宏和外部关系。
- cases/upstream/docassemble/machinelearning.py 沿 P06-W09 的原实现补齐训练列、类别、缺失与未知值说明。每次按当前样本重建，不加载外来模型。预测仅供人工参考。
- cases/interview-github.js 独立对接已有 MCP 目录与调用接口，须具备目录读与指定父提交批量写文件的 schema。仅参考 [GitHub MCP Server](https://github.com/github/github-mcp-server) 公开工具说明，未复制代码，不提供 OAuth、SSH 或密钥管理。无匹配工具仍可离线导出。

## P13-W130 问卷域薄补（KV/后台动作/调试台/协作消息/朗读/包导出/示例资产）—— 2026-12-19

- 来源与许可（集中令：登记集中账，改过的原文件不加文件头来源声明）：
  - docassemble 1.10.18（MIT；原仓库根 LICENSE 全文已在 `plugins/dsh-engine/cases/upstream/docassemble/LICENSE.txt`；克隆路径 `竞品情报工作区/产品/juscite线/2-观察/docassemble/20261206_克隆/docassemble/`）：
    - `docassemble_demo/docassemble/demo/income.py` 整份逐字节复制 → `plugins/dsh-engine/cases/upstream/docassemble/demo/income.py`（SHA-256 `e49ddc5bdb5be6e24cb18bb145c1d5e0829e9cf198fb803593edc18f9365f230`；一行未改，原文件不加头注；MIT 许可保留）。
    - `hook-on-gather.yml` / `preview.yml` 为拟新增合成示例问卷（非复制原件）；内容按本包交底写死并标注合成阈值（1200），不把原库任何示例/第三方模板自动改许可。
    - `develop/views.py:4864-5105 create_package` 纯生成段与 `savedfile.py:33 DEFAULT_GITIGNORE` → `package_export.py` 的 `PACKAGE_SKELETON`/`build_package_zip`（MIT 转录；去掉 Flask/WTForms/SavedFile/用户会话/在线查询，不自动 pip/发布 PyPI/GitHub）。
    - `util.py`/`parse.py` 的 `serializable_dict`/Question 元数据语义仅作行为参照（P01-W52 已驻留）；debug_variables 与错误源序列化在 `interview-worker.py` 独立实现。
  - 其余实现（interviews.js 四表服务、index.js 子路由、client/questionnaire-panel.js 四区块、runtime/src/server/http-server.ts 团队白名单两条）为本包独立 Node 实现；未复制第三方程序/依赖/素材。
- 实际修改（共享文件按共享序只追加本包函数/段，不改既有包函数）：
  - `plugins/dsh-engine/cases/interviews.js`（modify）：`createInterviewSupplementService`（kvSet/kvGet/kvDelete/kvKeys/kvDefined、registerAction/actionStart/actionGet/shutdown、chatPost/chatList、speakQuestion、debugVariables）；`mountInterviews` 末挂 supplement 与 ctx.effect shutdown。
  - `plugins/dsh-engine/cases/interview-worker.py`（modify）：`handle_debug_variables`、`handle_error_source`、`_debug_bridge` 与 main `--debug-bridge` 分派。
  - `plugins/dsh-engine/cases/upstream/docassemble/package_export.py`（modify）：`PACKAGE_SKELETON`、`build_package_zip`。
  - `plugins/dsh-engine/cases/index.js`（modify）：mountInterviews 之后追加 11 条精确子路由（KV set/get/delete/keys/defined；jobs start/get；chat post/list；tts；debug/variables），走 registry.access.asActor 现认证。
  - `plugins/dsh-engine/cases/client/questionnaire-panel.js`（modify）＋ `client/cases-client.js`（构建生成）：`RunDetailsPane`、`ActionWaitscreen`、`ChatPane`、`SpeakButton` 挂入 InterviewsPanel。
  - `plugins/dsh-engine/cases/upstream/docassemble/demo/{income.py,hook-on-gather.yml,preview.yml}`（new）。
  - `plugins/dsh-engine/cases/upstream/docassemble/SOURCE.md`（modify）：补 demo 三件与 package_export 增段。
  - `runtime/src/server/http-server.ts`（modify）：memberCaseReads/Writes 追加新 interviews 子路由白名单（团队模式真实接线）。
  - `probes/absorb-P13.suite.mjs`（modify）：末尾 `section('P13-W130', …)`；不新建 probes/*.mjs。
- 偏差/口径：P14-W57 已占精确 POST `/interviews/chat`（duplicate exact Fetch route 约束），消息面用 `/interviews/chat/post|list` 子路由；device 作用域为本机安装级持久标识（同库 `interview_install_identity`，不冒跨 OS 用户/远端同步）；TTS 缓存键为 `sessionId:questionRevision` 防跨案正文缓存复用；`debug_variables` 只接受服务端会话快照/内置定义，不接受客户端 YAML/eval。
- 探针与验证入口：`node probes/absorb-run.mjs P13 P13-W130`；实际结果见 分包施工/施工记录/P13-W130/回传.md。
- NOT_RUN/UNKNOWN：真实 VoiceRSS 网络端点与真实凭据（仅本地合成假源与合成密钥）、真实团队登录 wind 端到端、真实 LibreOffice/桌面/Electron/EXE 端到端（本包不启动 Electron）。

## P09-W02 · 关系求解工作台（2026-12-19）

- 随包算法沿用 PREP-02 所取viz-ref new-litigation-visualization 3.1.0（AGPL-3.0-only；原仓库根 LICENSE 与 `packaging/assets-src/skills/viz-ref-legal-relation-master/LICENSE.txt` 字节核对一致，原许可与权利声明未改）的 plugins/viz-ref-viz/skills/viz-ref-legal-relation-master/scripts 原件；修改的同名文件、独立编排与新增来源说明见该目录 `SOURCE.md`。未重建三个布局索引，未复制外部 router 代码。
- `plugins/dsh-engine/viz/upstream/viz/index.js`（modify）、`plugins/dsh-engine/viz/upstream/viz/relation.js`（new）：在既有已确认的 viz 入口、`scope` 绑定/权限与 cancel 路径上新增固定 `relationSpec` 分支；同绑定同输入同版本复用布局缓存，产物字节存入运行记录并经 `verifyRelation` 核对哈希与 cwd；PNG 只对栅格副本补 marker viewBox。未新增插件或 HTTP 路由；`viz_run/viz_status` 仍拒绝交互工作台任务。
- `plugins/dsh-engine/viz/client-source.js`（modify，共享序 …→P09-W02→P09-W53）：`LegacyVizPage` 的 `图件类型` nav 后并列「关系求解工作台」按钮与 `RelationWorkbenchSection`（主体/关系副本 JSON、确认勾选、求解/仅查表、状态与查表路径、G 判据逐条、补救明细、完整 JSON 展开、SVG/PNG 下载；节点>16 或 maxdeg>12 前端提示走具名超范围分支）。`viz/client.js` 由 build-dsh-client.mjs 重建一次。
- `packaging/assets-src/skills/viz-ref-legal-relation-master/scripts/{make,route_guard,guard_lib}.py`（modify）与 `relation_workbench.py`（new）：make.py 文件名前缀收敛 basename 并增固定 `--workbench` 入口；route_guard.py 在既有 G 判据前拒绝空解析/非法属性/不支持的 transform 并排除 `<defs>`（箭头模板不含 `data-kind=edge`）；guard_lib.py 隐藏子进程、UTF-8 隔离子进程且 G1–G22 齐全才算通过；relation_workbench.py 复用原 small_lookup/lookup/make/repair/guard_lib 并记录初检、分档补救、交叉上限与复检，原通过图不进入补救。
- `probes/absorb-P09.suite.mjs`（modify）：末尾追加 `section('P09-W02', …)`，一条预期一个 assert；只追加、未改既有段，不新建 probes/*.mjs。
- 预检公开 GitHub 的 ELK、Adaptagrams/libavoid 正交路由经验，无代码搬入、无外部服务、未新增依赖。

## P09-W06 · 案件关系边、整案全景与语料库品牌（2026-12-19）

- 来源与许可（集中令：登记集中账，改过的原文件不加文件头来源声明）：
  - dunning-billing-ref-org（AGPL-3.0；克隆 `竞品情报工作区/产品/juscite线/2-观察/dunning-billing-ref/20261206_克隆/dunning-billing-ref-org/`）`NetworkToolSupport.caseNetworkJson/contactNetworkJson`、`CaseLink`、`ContactRelationType` 的方向/对称与规范对语义 → `plugins/dsh-engine/cases/relations.js`（转写为 JS + cases 同库 SQLite；关系表不另建库；SQLite ID 引用现 cases/clients/evidence/docs 稳定 ID）。
  - OpenContracts（MIT；克隆 `竞品情报工作区/产品/juscite线/2-观察/OpenContracts/20261206_克隆/OpenContracts/`）`documents/services/relationships.py` 自然边规则、`annotations/models.py:221` Relationship source/target 集合 → `cases/relations.js` typed object edges 与 `docs/annotations.js` 的 `annotation_relations`（自研实现，仅行为转写为 ID 引用与双端可见；不复制标注正文）。
  - legal-sidecar-ref（Apache-2.0；技术储备与许可在 `legal/upstream/legal-sidecar-ref/{LICENSE,SOURCE.md,src/}`）`src/legal-sidecar-ref/evidence_graph.py`：保留原件结构与 `derive_relations`；改动为同简称歧义不连、`predicate_basis` 推断依据、非断言前缀（不/未/非）抑制，及 `derive_relations_from_release_rows`/`release_evidence_graph` 读 release `legal_edges`（无 LLM、无 DB 写、不写现行效力 status）。
  - evidence-fmt-ref law-review-local（MIT，只引用文件）`app/documents/bank_ledger.py` 的 iter/list/summarize/graph 单一过滤器与全量迭代语义 → `calc/finance.js` `iterLedger/listLedger/summarizeLedger/counterpartyGraph`（自研 JS 实现，BigInt 整型分，unknown 方向独列）。
  - defense-ref openapi.json panorama（无许可文件，只引用接口摘要）→ `cases/relations.js` panorama 聚合形态参照（未复制原文/代码）。
  - OpenContracts（MIT）`opencontractserver/corpuses/services/branding.py` 与 `utils/image_generation.py`：复制并适配为 `plugins/dsh-engine/knowledge/branding.py`（去 Django/Celery 改传入配置对象；首字提取支持中文（不拿 ASCII 正则把中文库变问号）；Images HTTP 用 stdlib urllib 按现配置接 baseUrl/apiKey；失败返回具名错误不损原库；README 仅候选稿）。原 MIT 许可见 OpenContracts 克隆根 LICENSE；改过的原文件不加头注。
- 实际修改：
  - `plugins/dsh-engine/cases/relations.js`（new）：case_links/contact_relations/typed_object_relations/subject_merge_decisions + case_link_history；`normalizePair`、`caseNetwork`、`contactNetwork`、`typedEdges`（批导逐边 created/duplicate/missing/denied/invalid、幂等重跑）、`connections`（有界 BFS 双向路径 + hub 截断）、`panorama`（同案聚合跨卷时间线/人员网络/案件链接/类型化边/证据链接）、`mergeCandidates`/`decideSubjectMerge`（同名异人不自动合并，确认才合组，原 ID 保留；读既有 notes 写入口的决定）。
  - `plugins/dsh-engine/cases/index.js`（modify）：import + `mountRelations(ctx, registry, { apiRoute, json, evidenceStore, comms })` 挂三条只读路由 `GET /relations/case-links|network|all`（本包不新增写路由）。
  - `plugins/dsh-engine/docs/annotations.js`（modify，共享序 P01-W13→…→P09-W06）：追加导出 `annotationRelations({db,docs,apiRoute,json})` 与 `/annotation-relations/list|create|visibility|delete|migrate` 路由；多端 sources/targets 原样保存；重复 409 `annotation_relation_conflict`、缺端点 404、越权 403、私有可见范围默认不列、迁移未匹配转 pending。
  - `plugins/dsh-engine/docs/index.js`（modify）：import/mount annotationRelations；新增 `POST /deliveries/ledger-graph`。
  - `plugins/dsh-engine/docs/deliveries.js`（modify）：`doc_ledger_graph_deliveries` 表 + `registerLedgerGraphDelivery/getLedgerGraphDelivery/listLedgerGraphDeliveries`（产物 JSON 落 exports/deliveries 记 sha256，并在现 docs 成品列表建一行 kind=ledger-graph 附 artifacts 指针）。
  - `plugins/dsh-engine/viz/index.js`（modify，共享序 …→P09-W06）：`normalizeRelationGraph` 白名单透传 `evidence[]`（{documentId,locator,quote}）、`type`、`relationId`、`direction`、`basis`、`status`、`currency`、`count`、`sourceIds`/`annotationIds`/`transactionIds`、documentId/locator/sourceRevision；旧输入形状不变；关系线 SVG `<line data-edge-id data-evidence-ids data-relation-id>`、drawio 边 Cell 同带 `data-evidence-ids`/`data-relation-id`（其余避让/侧栏逻辑不动）。
  - `plugins/dsh-engine/legal/upstream/legal-sidecar-ref/src/legal-sidecar-ref/evidence_graph.py`（modify）、`plugins/dsh-engine/legal/legal-sidecar-ref-leaf.py`（modify，新增 `evidence-graph --db` 子命令）、`plugins/dsh-engine/legal/legal-sidecar-ref.js`（modify：`evidenceGraph` 服务方法、`readlegal-sidecar-refEvidenceGraph`、`mountlegal-sidecar-ref(ctx,{db})` 路由 + 工具）、`plugins/dsh-engine/legal/index.js`（modify：mountlegal-sidecar-ref 接线）。
  - `plugins/dsh-engine/calc/finance.js`（modify，共享序 …→P09-W06）：`normalizeLedgerFilters/iterLedger/listLedger/summarizeLedger/counterpartyGraph` 与 `ledger`/`ledger/graph`/`ledger/deliver` 路由；`plugins/dsh-engine/calc/client/calc-client-source.js`（modify）台账页内嵌 `CounterpartyGraphPanel`；`calc/client/calc-client.js` 重建。
  - `plugins/dsh-engine/knowledge/branding.py`（new，OpenContracts MIT 适配）、`plugins/dsh-engine/knowledge/branding.mjs`（new JS 桥）、`plugins/dsh-engine/knowledge/client-api.mjs`（modify：`/branding/status|run|accept-readme`）、`plugins/dsh-engine/knowledge/index.js`（modify：传 assertOutbound/aiImage 配置）、`plugins/dsh-engine/knowledge/ks/dist/server.mjs`（modify：knowledge_wiki 加 `icon_ref`/`branding_state` 列与 update-meta 读写、toWikiDetail 回传）、`plugins/dsh-engine/knowledge/client/knowledge-client-source.js`（modify：BrandingPanel 本地图标/README 候选/AI 美化/手工换 logo）、`knowledge/client/knowledge-client.js` 重建。
  - `cases/client/cases-client-source.js`（modify：RelationsPanoramaSection）+ `cases-client.js` 重建；`docs/client/docs-client.js`（modify：AnnotationRelationsPanel）+ `docs/client/index.js` 重建。
  - `probes/absorb-P09.suite.mjs`（modify）：末尾追加 `section('P09-W06', …)`。
- 验证现状：见 `分包施工/施工记录/P09-W06/回传.md`。NOT_RUN/UNKNOWN：真实 Electron/EXE 端到端与桌面点击（本包只跑合成探针与构建产物检查）；真实图像服务/真实模型/真实 key；真实团队多人登录；法律效力判断（validity 恒 UNKNOWN）。


## P10-W02 · 出站硬闸：AI 请求前匿名化、特权预检、选区标注确认

- A0211（G041 / case-reasoning-ref `backend/app/services/redaction_gateway.py` 语义来源，非复制）：来源仓库 case-reasoning-ref（20261206 克隆，无许可文件、未授予复制权——按业主 2026-12-08 综合优化口径仅取行为语义自写，不复制原件、不另设许可再分发）。改了什么：`plugins/dsh-engine/workspace/privacy-control.js` 新增 `collectOutbound`/`confirmOutbound`/`cancelOutbound`/`verifyOutbound`（`/api/juscite-workspace/privacy/outbound-{collect,confirm,cancel}` 三路由）与 `outboundPromptText`/`cleanOutboundTitle`：读 pending 密文行汇总 ready 包（`confirmedCopies`：review/附件的 downloadUrl+documentId+sourceRevision+清洁标题；`derivedText`：已签复核派生文字；`blocked`:[{sourceId,role,reason}]）；未复核/缺源/源 revision 变化绝不发送；律师显式确认（confirm:true）才签发 `outboundReceipt`（requestId/mappingRef/issuedAt/copies，映射/原值不入回执）；取消后回执禁新出站且已完成副本保留；`savePending` 持久 `outboundConfirmed` 于 payload（复用 prompt_cipher 加密与 revision 乐观锁，无新表）。
- G041 同一硬闸接入 `plugins/dsh-engine/workspace/intake.js` `createIntakeRecognitionService`/`prepareStart`：带 pendingId 的识别先调 collectOutbound；ready:false 时 job 返回 `{status:'blocked_outbound',blocked}` 不建 thread、不发生模型请求；ready:true 才建 thread/turn，turn prompt 仅由 `outboundPromptText`（已签副本引用/复核派生文字/清洁标题）构成，源原文不进 prompt；job 记录 `outboundRequestId`，取消联动 cancelOutbound。
- K0056 主审改口（onPayload 审查回调接 collectOutbound/confirmOutbound）：`plugins/dsh-engine/workspace/research.js` 追加 `mountResearchOutbound(ctx,{privacyControl})` 与 import `privacyControlFor`/`outboundPromptText`：`beforeTask` 先 verifyOutbound（未确认/已取消/源 revision 变化分别具名 `research_outbound_blocked` / `research_outbound_receipt_cancelled` / `research_outbound_receipt_stale`）；`onPayload` 审查回调只放行由 ready 包派生的待送载荷（混入 ready 包外字段或原文具名拒绝 `research_outbound_payload_rejected`）。
- K0518：`plugins/dsh-engine/workspace/privacy.js` 导出纯函数 `selectionOffsets(text,start,end)`（UTF-16 选区→全文 offset，代理对边界向内对齐，spansFound=覆盖非空分段数，不落库不外发）并在 scrub/collect done 返回追加 `mappingRef`（=mapHandle）与 jobId 关联；`plugins/dsh-engine/docs/annotations.js` 追加 `createCandidateAnnotations`/`addCandidateAnnotations` 与 `/annotations/candidates` 路由（未知 entity 组具名 `annotation_entity_group_unknown`；offset 越界/引文不符/自动确认候选跳过；dryRun 预览零落笔；候选 payload `status='pending-human-review'`、`autoConfirmed:false`；返回 written=实际落盘数）。
- A0312（mike-workflows MIT，整份复制后适配）：`packaging/assets-src/skills/privilege-preflight/SKILL.md` 原件复制，保留原方法全文/来源/司法辖区（EU）；仅 Workflow 步骤 5/6 的外部服务指令段改为指向本产品现本机 privacy 复核动作（review-submit，原/草稿对照人工签署）；五因子定义与 STOP/CAUTION/SAFE 机械规则原文保留；`LICENSE.txt` 原样复制 mike-workflows 根 LICENSE，`SOURCE.md` 记来源/适配。`plugins/dsh-engine/workspace/client/privilege-preflight.js`（new）：五因子本地表单快照/机械分级（策略因子 CAUTION 亦 STOP；未知条款显示 unknown 不编造，按最坏变体假设）/回填差异列（脱敏稿→回填稿）/采纳才产草稿（来源锚仍指原件，不自动写事实），纯本地零云请求；`workspace-client.js` 追加待出站清单/确认外发/取消出站/回填差异/特权预检面板并重建 `client/index.js`。
- 本次无新增第三方依赖；改动的原文件一律不加文件头来源声明（集中令）；新增资产文件已跑 gen-assets-manifest gen 刷基线。
- 验证现状：见 `分包施工/施工记录/P10-W02/回传.md`。NOT_RUN/UNKNOWN：真实模型/账户/设备、Electron/EXE 端到端桌面点击、真实法律效果。

## P10-W08 文书真删脱敏与 PDF 标注涂黑（A0063 主项 + A0294/A1255/G034 并入 + A1062 verify；2026-12-19）

- 来源与许可（集中令：改过的原文件不加文件头来源声明；随包资产另写目录 `SOURCE.md` + `LICENSE.txt`）：
  - `ms-word-addin`（Apache-2.0；`20261206_克隆` 在档）：`src/office/redact.ts` 的 `barFor`/`redactValues`（第 17、54 行起）照搬语义 → `plugins/dsh-engine/docs/docx-metadata.js`（`barFor`/`redactValues`）。改法：Word.run/Office JS → OOXML 字节面（段落文本节点跨 run 匹配并真删；正文/页眉脚/脚尾注/批注/文本框）；保留最长优先、选区冻结（空选区/移动后选区具名 `redact_selection_empty`/`redact_selection_changed` 不扩全文）、保护错误 `redact_document_protected` 非 not_found、追踪模式 try/finally 还原含进设置前异常；不沿用 255 搜索上限。来源说明见 `docs/upstream/ms-word-addin/SOURCE.md`。
  - `ooxml-redline-ref`（GPL-3.0；原目录 `docs/upstream/ooxml-redline-ref/LICENSE.txt` 保留）：`ooxml-redline-ref/lib/redactions.ts` 的 `scrubDocxPackage`（第 239 行起）与残留检查辅助照搬适配 → `docs/docx-metadata.js`（`scrubDocxPackage`/`collectPartResiduals`/`cleanCopy` 的包级清理与逐部件复扫）。改法：多值循环、拆 run/跨段/残修订/嵌入二进制/不可读部件 opaqueParts 分级、结构性关系属性不重写留残留阻断；说明见 `docs/upstream/ooxml-redline-ref/SOURCE.md`。
  - `OpenContracts`（MIT；`20261206_克隆` 在档）：`pipeline/enrichers/pdf_outline_enricher.py` 与 `utils/pdf_token_matching.py` 整函数复制 → `packaging/assets-src/skills/legal_document_formatting/scripts/upstream/opencontracts/{pdf_outline.py,pdf_token_matching.py}`（`_walk_outline`/`PdfOutlineEnricher`/`page_text_tokens`/`match_title_to_tokens`/`union_bounds`/`select_tokens_in_region`）；去 Django/BaseEnricher/ORM，改收 PDF 路径 + 可选 structure JSON（pdfplumber 文本层兜底）；`LICENSE.txt` 原样复制，来源/改法见同目录 `SOURCE.md`。
- 实际修改：
  - `plugins/dsh-engine/docs/docx-metadata.js`：新增 `REDACT_MARKER`/`barFor`/`normalizeRedactValues`/`redactValues`/`scrubDocxPackage`/`collectPartResiduals`/`docxTrackingMode`/`cleanCopy`（预览按部件计数→redactValues→元数据清除→scrub→复扫零残留才交付；残留/未处置修订 `redact_residual_blocked` 且清暂存、不新增版本/下载、错误/审计不含原 PII；`metadataScrub` 清 comments/people 部件与引用关系、core/app 个人字段、custom 含值属性；不可逆副本 `restorable:false`；opaque 图像/嵌入列 `partial` 不称全部清除）。
  - `plugins/dsh-engine/docs/docx.js`：`createDocxService` 增 `redactPreview`/`redactApply`（读写面：读源版本 bytes、校验 expectedRevision 409、成功才写新 blob 登记 `artifact_role:'deliverable'` 独立副本）；`mountDocx` 增两条路由 `POST /docx/redact-preview`、`POST /docx/redact-apply`。
  - `plugins/dsh-engine/docs/tools.js`：`PATH_ARGUMENTS` 增 `--structure`；`OPERATIONS.pdf` 增 `outline`；`missingDocumentWorkerArgs`/`documentSkillExecute` allowlist 透 outline；`registerDocTools` 增 `docx_redact_preview`/`docx_redact_apply`/`pdf_outline` 三工具（`exec.signal`、通用卡、描述/默认值无密码或敏感值）。
  - `plugins/dsh-engine/docs/annotations.js`：新增 `createOutlineIngest({db,docs})` → `recordOutlineIngest({docId,revision,outline})`（同库 `doc_annotations` structure 行，`parser_version='pdf-outline-v1'`，未匹配 bbox=null/status=unresolved 不造坐标）。
  - `plugins/dsh-engine/docs/index.js`：`createOutlineIngest` 接线 + `POST /annotations/outline-ingest` 路由；`registerDocTools` 第 5 参注入 `docxService.redactPreview/redactApply`。
  - `plugins/dsh-engine/workspace/privacy.js`：`createDocumentReviews` 增 PDF `visualBoxes` 分支——空数组走现全链；非空先过 P10-W01 同点 `pdfEncryptedState`（先 W01），建仅预览任务（`renderVisualPage` scale=2 出 PNG 并把 PDF 点框映射为预览像素坐标），`document-collect({confirm:true, visualBoxes?})` 确认后 `rebuildVisualPdf` 烧黑整页栅格副本并 pin `delivered.pdf`；失败 `privacy_visual_burn_failed`/依赖缺失 `privacy_visual_dependency_unavailable` 不返回原件充成功；独立不可逆禁 restore；空 child 的 stop/cancel/close 守卫适配。
  - `packaging/assets-src/skills/legal_document_formatting/scripts/pdf_worker.py`：新增 `outline` 子命令（并接受 `--mode outline` 前缀）`--input/--structure/--output`，经 `upstream.opencontracts.pdf_outline` 输出层级/页码/token/置信与 unresolved；输出原子替换 JSON。
  - `plugins/dsh-engine/docs/client/docs-client.js`：`RedactCopyPanel`（选值列表、模式 true-delete/blackbar、元数据清理、预览/生成副本、逐部件计数、removed/unsupported/partial 与具名残留、下载、不可逆禁还原置灰）并挂入 DocsPage 侧栏；`client/index.js` 由 `build-dsh-client.mjs` 重建。
  - `packaging/hashes/assets.sha256`：`gen-assets-manifest gen` 刷新（仅新资产行）。
  - `probes/absorb-P10.suite.mjs`：末尾追加 `section('P10-W08', …)`；新增 `probes/check_pdf_visual_redact.py`（大纲/涂黑断言）；`probes/probe-113-calc-toolface.mjs`/`probe-115-viz-export.mjs` 路由总数与逐名按本包 +3 路由（redact-preview/redact-apply/outline-ingest）同步。
- 验证现状：见 `分包施工/施工记录/P10-W08/回传.md`。NOT_RUN/UNKNOWN：真实 Electron/EXE 端到端与桌面点击；真实模型/OCR 模型质量；Word 客户端重开实测（只有 OOXML/ZIP 结构回读）；法律效果。

## P09-W51 · 庭审对抗图与事实底稿（三栏主图＋一条命令管线＋判断三标＋封闭动词表）（2026-12-20）

- 来源与许可（集中令：登记集中账，改过的原文件不加文件头来源声明）：new-litigation-visualization（AGPL-3.0-only；`竞品情报工作区/产品/juscite线/1-关注/诉讼可视化/20261206_克隆/new-litigation-visualization/`）viz-ref-viz/skills/viz-ref-trial-confrontation-master 整族由 PREP-02 原样搬入 `packaging/assets-src/skills/viz-ref-trial-confrontation-master/`；该目录 `SOURCE.md`、`LICENSE.txt`（AGPL-3.0）与原有通知原样保留，未标 MIT/宽许可。本包在其上做薄改/适配：`scripts/{pipeline,_cli_errors,to_figure,render_main,check_figure,build_matrix,layout,check_claims}.py` 与 `tests/cross_check.py`。
- 实际修改：
  - `packaging/assets-src/skills/viz-ref-trial-confrontation-master/scripts/pipeline.py`（modify）：每阶段经 stdout `viz_STAGE {json}` 上报（ingest/claims_count/check_claims/build_matrix/to_figure/render_main/rasterize/cross_check/check_figure），整次经 `viz_RESULT {json}` 一次完整返回逐格式状态与阶段；缺 openpyxl 只 Excel failed、PNG 缺工具只 PNG failed（可选预览不拦交付）、SVG 失败/自检不过不掩盖且只标该格式；骨架缺字段一次完整返回全部清单；文案改「请修复安装」不引导 pip；送检结果与卡片段/编号映射落 `核对结果.json`。
  - `scripts/_cli_errors.py`（modify）：缺 Python 包文案改「请修复安装」，不引导 pip。
  - `scripts/{to_figure,render_main,check_figure,build_matrix,layout,check_claims}.py`、`tests/cross_check.py`（modify）：无争议不出组、不伪造第一项（空图给说明件）；每要件只消费自己的 claim_basis/独立抗辩例外（辅助规范不误跨项）；同源强调 flags 与 scattered 一次算好（0 与 3+ 分散态全图无红块、3+ 明列全部 ID；1–2 处红卡+红结论）；全部走线含对位线与边标签入 geom.verify（每路径只豁免真正端点）；用户文字 html.escape；稳定 ID 支持 P10-12 且重复拒绝；索引「详见」给母表真实行号+ID；check_figure 允许右栏 0 卡（左1右0）与 0 强调/说明件。
  - `plugins/dsh-engine/cases/facts.js`（modify，P07-W03 已建）：追加 `normalizeClaim/listClaims/underlying/checkFacts/FactsService/createFactsService/mountFactClaims` 与三标/决定性字段校验；只读同库 `case_fact_sheets`（不另建库、不复制正文）；判断输出 {claimId, stance, confidenceTier, sourceRef, direction, amountClass, dateClass}+两置信/决定性/视觉映射（颜色只作视觉标记、provesFact=false）；分组决定性 >2 具名拒绝 `decisive_limit_exceeded`（不静默截断）；缺来源引用 `sourceGap`、不上图并进 excluded；check_facts 用封闭 verbs/ban 词表（表外动词/超 15 字/定性词逐条带标题原句词表项；引文与合同名《》中的合法词保留；本案增词仅显式 extraVerbs，不改全局词表）。
  - `plugins/dsh-engine/cases/index.js`（modify）：`createFactsService(registry)` 复用同库 db、`ctx.effect` 登记 close；`mountFactClaims` 挂两条只读路由 `GET /api/juscite-cases/facts/claims` 与 `/facts/claims/item`（exact Fetch 路由不接受 `:id`，按本仓现 route 风格用 `/item?id=` 承接；`/facts/claims?claimId=` 亦可取单条）；不加写路由。
  - `plugins/dsh-engine/cases/client/cases-client-source.js`（modify）：事实底稿页签加「三标（立场/置信/方向）与来源引用」列与「决定性要件」计数徽标（>2 红字提示裁剪、缺来源缺口标出）；数据走 `facts/claims` 认证请求；`cases/client/cases-client.js` 由 build-dsh-client.mjs 重建。
  - `plugins/dsh-engine/viz/upstream/viz/index.js`（modify，共享序在既有 relation/chart 分支旁）＋`upstream/viz/trial.js`（new）：viz 入口新增固定 `trialSpec` 分支（固定 skill/script、矩阵 ≤2MB、格式闭集、确认要求、超时/取消沿现 controller/stopTree），与 P09-W02 relationSpec 同形。
  - `plugins/dsh-engine/viz/client-source.js`（modify）：`VizPage` nav 加「对抗主图」按钮（nlvTab='confrontation'）+ `ConfrontationSection`（底稿选择下拉走 facts/claims 按 caseId 过滤；确认勾选→viz/start→轮询 viz/status 显示 viz_STAGE 各阶段真实状态与 viz_RESULT 逐格式状态（失败行标红说明）→viz/artifact 预览/下载；取消按钮；完整 JSON 留页内）；`viz/client.js` 由 build-dsh-client.mjs 重建。
  - `probes/absorb-P09.suite.mjs`（modify）：末尾追加 `section('P09-W51', …)`，只追加不改既有段，不新建 probes/*.mjs。
  - `packaging/hashes/assets.sha256`：新增资产文件后由 `node packaging/scripts/gen-assets-manifest.mjs gen` 刷新基线。
- 验证现状：见 `分包施工/施工记录/P09-W51/回传.md`。NOT_RUN：真实 Electron/EXE 与桌面打开、真实模型/真实材料、法律效力判断。

## P06-W06 抽取工程：字段集/数据格/迭代编排/人工复核与分块重组装（A0368/A0369/A0370/A0387/A0388/A1249；2026-12-20）

- 来源与许可（集中令：登记集中账，改过的原文件不加文件头来源声明）：
  - OpenContracts（MIT，20261206_克隆；`docs/upstream/opencontracts/LICENSE.txt` 为仓根 LICENSE 原文）：`opencontractserver/extracts/models.py` 36–171/345–601（Fieldset/Column/Datacell 字段、人工列 data_type 与 validation_config 规则）、`opencontractserver/tasks/data_extract_tasks.py` 43–58/118–252（_column_spec、_start_cell 抢占、_save_record 按 started 归属/来源过滤）、`opencontractserver/tasks/extract_orchestrator_tasks.py` 123–223（run_extract doc×column 编排）、`config/graphql/extract_mutations.py` 108–190/443–460/929–1042/1429–1550/1955–2022（三轴迭代克隆、approve/reject/edit 互斥、SetMetadataValue upsert）→ `plugins/dsh-engine/docs/extracts.js`（服务/路由/工具）与 `plugins/dsh-engine/docs/extracts-manual.mjs`（validateManualValue 纯函数，客户端/服务端共用）。Django/GraphQL/Celery/多租户权限表不搬；模型列薄取现仓 `cases/contract-reviews.js` execute 的 Pi thread/turn+轮询（businessRequest 纯运输段），固定 issues 契约换成列 schema；failed cell 计 partial（改原 chord 最终 COMPLETED 缺陷）；复核增 expectedRevision CAS、actor/时间/旧值历史与 docs governance authorize（撤权 403）；LLM 日志只存 thread/turn 引用。
  - OpenContracts `opencontractserver/pipeline/base/chunk_reassembler.py` 1–352 与 `opencontractserver/annotations/compact_json.py` 71–500 → `plugins/dsh-engine/docs/upstream/opencontracts/chunk-reassembler.mjs`（纯 JS ESM；`docs/upstream/opencontracts/SOURCE.md` 记逐函数差异：结构副本、精确 bbox 签名、unresolved/partial、坏 page key 具名拒、重复 chunk index/跨 revision 拒、finalize 仅一次、TXT/MD 绝对 char range）。
- 实际修改：
  - `plugins/dsh-engine/docs/extracts.js`（new）：doc_extract_fieldsets/columns/runs/cells 四表；createFieldset/updateFieldset/listFieldsets（列 name 唯一、manual 列必须有 validateManualValue 规则、模型列须 query 或 match_text）、createRun/runExtract/startCell/saveRecord/retryCell/cancelRun/extractDetail/listRuns（doc×column 任务矩阵、CAS 抢占、attempt_token 归属、cancel 标 interrupted、partial 计数、重启查既有 turn 不盲重跑）、cloneExtractRun（FIELDSET 克隆列+覆盖/MODEL 新快照/DOCUMENT_VERSIONS 取当前 revision 并 fallback）、reviewDatacell（approve 清 reject/reject 清 approve/edit 只改 corrected_json 且旧批准置待复核；expectedRevision 409；历史留旧值）、setManualValue（人工列唯一格 upsert）；mountExtracts 九路由（含 runs/resume 重启恢复）、registerExtractTools 两工具（extract_run_start/extract_run_status 传 exec.signal）。
  - `plugins/dsh-engine/docs/extracts-manual.mjs`（new）：validateManualValue/validateManualColumnDefinition/isIsoDate（false/0/空串/null/缺字段区分，必填只拒 null/缺字段；range/length/choice/date/email/url/regex/JSON 具名错误码）。
  - `plugins/dsh-engine/docs/upstream/opencontracts/chunk-reassembler.mjs`（new）：ChunkReassembler 与 compact_json 所需纯函数；`plugins/dsh-engine/docs/upstream/opencontracts/SOURCE.md` 追加 P06-W06 节。
  - `plugins/dsh-engine/docs/index.js`（modify，共享序 …→P06-W06）：import extracts；governance 之后 createExtractsService({db,docs,docx,http:businessRequest,authorize}) + mountExtracts + registerExtractTools。
  - `plugins/dsh-engine/docs/client/docs-client.js`（modify）：追加 renderFieldsetEditor/renderDatacellQueue/ExtractsPage 并挂入 DocsPage 侧栏；`client/index.js` 由 `build-dsh-client.mjs` 重建（同插件一次构建）。
  - `probes/absorb-P06.suite.mjs`（modify）：末尾追加 `section('P06-W06', …)`；`probes/probe-113-calc-toolface.mjs`/`probes/probe-115-viz-export.mjs` 工具/路由总数与逐名按本包 +2 工具、+9 路由同步。
- 验证现状：见 `分包施工/施工记录/P06-W06/回传.md`。NOT_RUN/UNKNOWN：真实 Electron/EXE 端到端与桌面点击；真实模型/真实账户质量；法律正确性。

## P07-W14 文书标注、要素-证据关联、庭审对抗分析表导出与案情注入底座（A0385/A0962/A1157 主项 + A0372/A0391/K0266/K0426/K0500/K0501/K0504/U0090 并入；2026-12-20）

- 来源与许可（集中令：登记集中账，改过的原文件不加文件头来源声明；随包资产另写目录 SOURCE.md + LICENSE.txt）：
  - OpenContracts（MIT；`2-观察/OpenContracts/20261206_克隆` 在档）：`opencontractserver/annotations/models.py`（Annotation 字段/分层与 OC_URL 写入边界）+ `annotations/compact_json.py`（token range 编码）+ `annotations/services/version_review.py`（approve/correct/drop 语义）薄转 → `plugins/dsh-engine/docs/annotations.js` 追加 `validateLinkUrl` 与 `createAnnotationSpans`（listAnnotations/createAnnotation/reviewDecision/reviewLog；annotationError/elementError 带 code+reasonCode——400 错误经响应体 reason_code 具名透传、403/409 code 原样）；doc_annotation_spans 以 (document_id,revision,parse_version,annotation_id) 为键存 pages/tokenIndices/bounds/rawText/linkURL/parent/type/data/modalities/source/creator，屏幕像素不落库。
  - juscite-stale-rules-ref-261205-v0.3.24（无许可文件=未授予复制权；`1-关注/stale-rules-ref/juscite-stale-rules-ref-261205-v0.3.24` 在档）：document-elements.ts / document-element-evidence.ts 的要素-证据行为语义（element_id 稳定、一对多来源、律师确认、换版待复核）按现 docs 版本库重写（非逐字复制）→ `plugins/dsh-engine/docs/docx.js` 追加 doc_elements/doc_element_sources 两附属表与 listElements/upsertElement/deleteElement；来源登记同时落 `docs/upstream/stale-rules-ref/` 现有 SOURCE.md 口径（本节即集中账）。
  - new-litigation-visualization（AGPL-3.0-only；PREP-02 已整目录搬入 `packaging/assets-src/skills/viz-ref-trial-confrontation-master/`，SOURCE.md/LICENSE.txt 原样保留）：本包按 A1157 薄改 `scripts/build_matrix.py`（= 原文一律作文字写入不执行、红字只消费已确认快照 decisive/scattered、直角引号与字面量扫描限定生成标签、breakdown 带币种分值/非金钱实物保数量原文不称元）与 `scripts/check_claims.py`（金额改 Decimal 精确分值消费 calc 已核 amount_check、差额列独立调整依据、不改明细凑合计、claim_ref 真实匹配、反诉 track/partyId 关联）；`tests/cross_check.py`（P10-12 稳定 ID/双向对齐）已由 P09-W51 落实、`scripts/_cli_errors.py` 67 行原样保留。
  - legal-sidecar-ref（Apache-2.0；`2-观察/legal-sidecar-ref/20261206_克隆` 在档）：`src/legal-sidecar-ref/source_adapters.py` 的 `_validate_archive_inventory`/`_xml` 就近复制并收口 → `packaging/assets-src/skills/legal_document_formatting/scripts/docx_worker.py` 输入边界 `preflight_ooxml`（重复成员/路径穿越/符号链接/加密/单体·累计超限/超压缩比/DTD/深 XML 分别具名拒绝，只读不改原件）；defusedxml==0.7.1 固定入同目录 requirements.txt（Office 离线 CP311 staging），缺装配时标准库 ET + 显式 DTD/实体拒绝兜底不放宽。
- 实际修改：
  - `plugins/dsh-engine/docs/annotations.js`（modify，P01-W13 已建）：追加 `validateLinkUrl`（拒 javascript/data/file/vbscript、协议相对与空白前缀 scheme；站内 doc:/document:/slot:/page:/documents/ 转 juscite://docs/slot 深链）与 `createAnnotationSpans`（表 doc_annotation_spans/doc_annotation_reviews；listAnnotations 按版本+解析版本；createAnnotation 校验 pages/token/bounds、链接写入口、同版本 annotation_id 唯一；reviewDecision 同事务 accept/correct/drop、expectedRevision 不符 409 保草稿、重复审决 409 不覆盖、drop 只删当前版本行旧版注保留、correct 校验页/token 范围；reviewLog 处理日志回看）。
  - `plugins/dsh-engine/docs/index.js`（modify）：`createAnnotationSpans` 接线 + `/annotations/spans/list|create|review|reviews` 四路由；`/trial-matrix-export`（POST：接收 cases 已存 trial 快照 JSON 与格式选择，调 executeTrialMatrixExport，逐格式结果 + 受控下载句柄，4MiB 上限与格式闭集）与 `/trial-matrix-download`（GET：受控目录 trial-matrix/ 内限定下载）。
  - `plugins/dsh-engine/docs/tools.js`（modify）：追加 `findTrialMatrixSkillRoot` 与 `executeTrialMatrixExport`（照 executeDocsReview 形状；白名单只加 viz-ref-trial-confrontation-master build_matrix.py 一个生成脚本、check_claims.py 只作校验；路径/输出限定 exports 受控目录 trial-matrix/<workId>/；Office Python 走现 findPython 链；按格式分别执行缺库只失败该格式；取消 rm 半份目录不留残件）。
  - `plugins/dsh-engine/docs/docx.js`（modify）：createDocxService 内同库增 `doc_elements`/`doc_element_sources` 两表 + `listElements`/`upsertElement`/`deleteElement`（expectedRevision CAS 409；upsert 保 element_id 不以显示顺序为身份、同事务更新要素与证据、跨 case 证据具名拒绝 `element_evidence_case_mismatch`、确认须 confirmedBy 否则 `element_confirmation_actor_required`——模型摘录永不自动确认；原件换版 markStaleElements 标 needs_review 并清 confirmed 不悄悄沿用；删除要素才级联删其来源）；mountDocx 挂 `/elements/list|upsert|delete` 三路由。
  - `plugins/dsh-engine/docs/drafting-runs.js`（modify，P02-W04 已建）：追加 `escapeFencedText`/`excerptSourceText`（70% 头 + 30% 尾，省略范围可按 FID+revision 补读）/`planDraftingMaterials`（总预算注水分批，不设单份 12000 字最低；输出 coverage/unread/omitted 覆盖清单与围栏 promptText）/`readDraftingMaterialSlice`（FID+revision 校验后 offset 补读，不匹配具名 409）；createDraftingRuns 起草回合按 materialBudget 分批并把 material-coverage.json 落 lean 目录、status 返回 material_coverage。
  - `plugins/dsh-engine/workspace/intake-document-worker.py`（modify）：main 返回 JSON 增 `pages_payload`（现 OCR pages/blocks 原样透传，含页尺寸/旋转与 token/blocks；不改 OCR 引擎与文本抽取路径）。
  - `plugins/dsh-engine/workspace/intake-document.js`（modify）：`extractIntakeBody` 返回面同步透传 `pageStructure`（pageStructureOf：页尺寸/旋转 + line blocks，数字 PDF textContent 映射输入）。
  - `packaging/assets-src/skills/viz-ref-trial-confrontation-master/scripts/{build_matrix,check_claims}.py`（modify，见上）。
  - `packaging/assets-src/skills/legal_document_formatting/scripts/docx_worker.py`（modify）：`_validate_archive_inventory`/`_xml_parse`/`preflight_ooxml`/`_preflight_cli_inputs` 就近收口到主入口（parse_args 后、打开 zip 前），.docx 输入/参照先预检；只读不改原件，每类违规具名 code。
  - `packaging/assets-src/skills/legal_document_formatting/requirements.txt`（modify）：加 `defusedxml==0.7.1` 一行（只增本叶固定依赖）。
  - `plugins/dsh-engine/docs/client/docs-client.js`（modify）：追加 `AnnotationSpansPanel`（token 跨页标注侧车：读写 spans 接口、缩放/重开按 revision+parseVersion 换算——坐标存页空间渲染时乘 scale、相同短语两处各自索引、链接悬停显示真实目标/站内深链走现 open 导航/外链走壳 openExternal 且仅 http/https、逐注接受/改位/丢弃、409 冲突未写入草稿保留显示）与 `DocElementsPanel`（要素侧栏：值/AI 摘录/来源/确认须确认人、定位走现 findRanges、证据点击带 FID/页走现跨应用导航）；页顶『归入案件』动作（目标案件留空取消选择不写案号；新原件「导入并归案」走现 /import 带 caseId、已开文书先保存再 /documents/update 仅改 case_id 并显示回执、重复归案提示不新增文书行）；`client/index.js` 由 build-dsh-client.mjs 重建（同批次只构建一次）。
  - `probes/absorb-P07.suite.mjs`（modify）：末尾追加 `section('P07-W14', …)`，只追加不改既有段，不新建 probes/*.mjs。
- U0090/K0500/K0501（现有实现·随本包验收）：docs canonical bytes 单份（U0090）、参考文档附件沿现附件→起草回合→保存流程（K0500）、grounded chat 沿现 quote/attachment 路径不默认送前 300k 字符（K0501）——本包不改这三条既有链路，验收随本包断言复核。
- 验证现状：见 `分包施工/施工记录/P07-W14/回传.md`。NOT_RUN：真实 Electron/EXE 端到端与桌面点击（本轮以真实 boot 链装载/禁用/再启用替代）、真实模型/真实 OCR 质量、法律效力判断。

## P07-W04 诉请固定/抗辩归类封闭表、反诉同图与要素/争点方法资产（A0797 主项 + A0941/A0942/A1159 并入 + U0031 状态说明；2026-12-21）

- 来源与许可（集中令：登记集中账，改过的原文件不加文件头来源声明；随包资产另写目录 SOURCE.md）：
  - new-litigation-visualization（AGPL-3.0-only；PREP-02 已整目录搬入 `packaging/assets-src/skills/viz-ref-trial-confrontation-master/`，LICENSE.txt/SOURCE.md 原样保留）：本包按 A0797/A1159/U0031 薄改 `scripts/check_claims.py`（U0031：紧随「年/月/日」的数字是日期成分不计入金额，跳过后继续找真金额——修「转账年份不计数入金额」；补 `--selftest`：J/K 封闭表六改坏样例+转账年份断言）与 `scripts/to_figure.py`（补 `--selftest`：unknown 不默认抗辩/无争议不出组不伪造第一项/空段归因/ref=要件 ID 且 row=母表真实行/逐要件透传），SKILL.md 与三份 references 按本包施工单补接线说明与纪律段；`render_main.py` 的两处修（0/3+ 分散态无红块、html.escape）已由 P09-W51 落实，本包核验未再改。
  - juscite-cn-legal-ref-261205-v0.3.17（无许可文件=未授予复制权；业主 2026-12-08 取材授权，对外发布前业主另获授权）：`legal-element-extraction/SKILL.md`（501 行）与 `dispute-issue-identification/SKILL.md`（126 行）原样复制到 `packaging/assets-src/skills/` 同名连字符目录（wiring 点名路径），仅在 frontmatter 后插入 4 行适配说明（编号映射现 FID/证据 ID、模型输出一律候选；焦点清单写入现争点主档、level/kind 映射、issueID 与证明目的 ID 分开、仅一方材料不标无争议）；原件正文逐字未改（本包已逐行比对核验），许可状态登记在各目录 SOURCE.md。注：批 1-01 已搬入的下划线目录（`legal_element_extraction` 等）是技能市场正本，与本包两个 wiring 目标并存，互不替代。
- 实际修改：
  - `plugins/dsh-engine/cases/facts.js`（modify，共享序 P07-W03→P09-W51→本包）：追加 saveTrialAnalysis/getTrialAnalysis（trial_analysis 读写：analysisId+basisRevision 与底稿版本同轨，过期 409 revision_conflict=显式刷新；同 analysisId 已导出快照 409 trial_analysis_exported 不静默覆盖；confirm=律师确认门、markExported=导出标记；procedural 三项 subject→parties/duplicate_suit→res_judicata 归一化、unknown 保依据；case/emphasis/scattered 随快照透传保图表一致）、registerCounterattack（track=反诉、提出方须为本案真实 partyId 且为被告，分析 parts 无对应 track=反诉对抗部分时返回 gap 提示；类别封闭表）、listIssues/saveIssue（争点主档 payload.issues[]：level/kind 封闭枚举、partyId/factRef 真实引用（墓碑具名拒）、模型建议强制 pending_review、仅一方主张不得确认或标无争议（具名提示）、merge 并引用集合不改题不悬空 FID、stale=basisRevision 落后即待复核）；/facts/trial/analysis（GET+POST）、/facts/trial/counterattacks（POST）、/facts/trial/issues（GET+POST）三路由（本地 routeTrial 同 route() 形状并透传 method，exact 路由同 path 一次注册）；emptyPayload/getFactSheet 各加一行 issues 形状位。
  - `plugins/dsh-engine/cases/client/cases-client-source.js`（modify，只追加）：TrialAnalysisPanel（事实底稿 tab 内攻防分析区：九步法顺序、程序三项可 unknown 带依据、成熟度 L0–L3、反诉请求方切换与缺口提示、要件矩阵逐行 claim_ref/claim_basis/负担方向（unknown 显示「待核」）、两置信与方向、四段原文+缺材料（未获取）与已获无记载分开归因、争点子区层级/类型/双方主张/待复核/确认/改题/合并/模型候选、确认后经 docs Python 桥 /trial-matrix-export 出表校验并 markExported）；挂载于 factsheet tab（FactSheetPanel 之后），不删不改他包组件。
  - `plugins/dsh-engine/cases/client/cases-client.js`：build-dsh-client.mjs 重建（同插件同批次一次构建）。
  - `probes/absorb-P07.suite.mjs`（modify）：末尾追加 `section('P07-W04', …)`，只追加不改既有段。
- 验证现状：见 `分包施工/施工记录/P07-W04/回传.md`。NOT_RUN：真实 Electron/EXE 端到端与桌面点击、真实模型/真实 OCR、法律正确性判断。
## P09-W53 关系图交付链（交互问轮＋出处索引/指纹/交付说明＋布局缓存横版＋导出回读＋一条命令全链）（A1311/A0787/A0788/A0789/A0790/A1154；2026-12-21）

- 来源与许可（集中令：登记集中账，改过的原文件不加文件头来源声明；随包资产另写目录 SOURCE.md + LICENSE.txt）：
  - new-litigation-visualization（AGPL-3.0-only；PREP-02 已整目录原样搬入 `packaging/assets-src/skills/viz-ref-legal-relation-master/`，SOURCE.md/LICENSE.txt 原样保留）：本包按 A0787/A0788 在原许可下薄改 `scripts/ask.py`（唯一改动：问题清单补一行 `ASK_JSON {…}` 机读输出——style/emphasis/formats/trim 各轮选项带 stable id（`style-N`、`node:<id>`/`edge:<i>`、`trim-node:<id>`/`trim-edge:<i>`、`fmt-<key>`）与 no 双轨，供客户端表单回填；措辞与文字版一致，不改任何问法、不建新 CLI）与 `scripts/delivery.py`（唯一改动：guard 未过时 summary 输出追加 `draft: true` 字段行，通过不写本行；客户端据此挂「草稿/partial，未过判据」黄条）。`make.py`/`relation_workbench.py`/`export_guard.py`/`exports.py`/`verify.py` 等其余原件零改动：布局缓存（out/layout.json 按 layout_key 命中复用、wide 另跑）、E1–E6 回读判据、Office 双撤/drawio 单撤/SVG·PNG 留存、fingerprint/trace/provenance/delivery 随件产出均沿原件。
  - 客户端接线（自研，无外部来源）：`plugins/dsh-engine/viz/client-source.js` 在 P09-W02 `RelationWorkbenchSection` 顶部追加 `RelationFullChain`——点一次分阶段跑固定随包脚本：relationSpec(planOnly) 由运行器落档 `viz-runs/<runId>/relation.json` → ask.py trim/ask 问轮（ASK_JSON 渲染表单；只显式提交，无提交不出图；trim 逐轮追加 dropped 并显示）→ ask.py resolve 出 choice.json（越界具名报错不猜）→ make.py 全链（`--choice` 经 `@material:viz-runs/<resolveRunId>/choice.json` 链上传递）；每阶段真实状态与日志、产物区逐格式状态行＋E 判据行＋三下载按钮（trace/delivery/fingerprint）、gok=false 黄条、已记录风格不再重复问、同输入重跑关联上次成功 runId 并比对布局行、localStorage 重开一致、运行中可取消。
- 实际修改：
  - `packaging/assets-src/skills/viz-ref-legal-relation-master/scripts/ask.py`（modify，薄改见上）。
  - `packaging/assets-src/skills/viz-ref-legal-relation-master/scripts/delivery.py`（modify，薄改见上）。
  - `plugins/dsh-engine/viz/client-source.js`（modify，共享序 …→P09-W02→P09-W53）：追加 `RelationFullChain` 并挂入 `RelationWorkbenchSection` 顶部；`viz/client.js` 由 build-dsh-client.mjs 重建一次（同批次仅此一次构建）。
  - `probes/absorb-P09.suite.mjs`（modify）：末尾追加 `section('P09-W53', …)`，一条预期一个 assert；只追加、未改既有段，不新建 probes/*.mjs。
- 验证现状：见 `分包施工/施工记录/P09-W53/回传.md`。NOT_RUN：真实 Electron/EXE 端到端与桌面打开（本轮以真实 boot 链装载＋playwright 真点替代）、真实模型/真实材料、法律效力判断。

## P11-W51 shell 授权与窗口：授权变更 OS 级确认／盘根主目录闸／线程授权单选与忙碌锁／关闭确认协调／路径嗅探（A0574 主项＋A0575/A0576/A0682/A0924 并入差异＋A0690 verify；2026-12-21）

- **来源与许可**：
  - workspace-sync-refAI 1.2.3（`juscite-workspace-sync-refAI-261206-v1.2.3/source/src/hintpath.js` 90 行；`package.json` 标 UNLICENSED，source 目录无 LICENSE/NOTICE/AUTHOR 文件）：原件逐字节复制留存于 `shell-source/src/main/upstream/workspace-sync-ref-hintpath/hintpath.js`（`cmp` 一致）＋该目录 `SOURCE.md` 登记；`shell-source/src/shared/local-path-hint.ts` 为三纯函数（`detectLocalPath`/`resolveHint`/`isFsRoot`）TS 逐段转写——正则与算法零改动，fs 探测（existsSync/statSync）经 `LocalPathProbeOps` 构造参数注入，另落 A0575 纯决策面 `isTooBroadDir`/`decideWorkspaceRootAdmission`（来源=同仓 `src/main.js:147-166` tooBroadDir/warnTooBroad 与 `:233-274` setWorkspaceFromHint 的等价小函数，只取判定与确认语义）。授权根 A0576 单选算法来源=同仓 `src/rootsplan.js`（`dirKey`/`planRoots`，0 或 1 根、换=整体替换、目录被删即失效）。
  - window-lifecycle-ref阅卷 1.1.13（`juscite-window-lifecycle-ref阅卷-261205-v1.1.13/source/electron/window-close-coordinator.cjs` 85 行；来源仓库**无许可文件（NONE：未授予复制权）**）：原件逐字节复制到 `shell-source/src/main/upstream/window-lifecycle-ref/electron/window-close-coordinator.cjs`（`cmp` 一致，原件无相对 require 故无需改 require 路径后缀）＋该目录 `SOURCE.md` 登记（NONE 照记，未标宽许可，对外发布前由业主掌握）。`WINDOW_CLOSE_CONFIRMATION`/`requestPending` 防重入/`getWindow()` 窗口身份核对原样；接线侧未使用其 `confirm()` 的 `app.quit()` 面（单窗关闭≠应用退出，差异在 SOURCE.md 说明）。
  - 不逐家堆砌：workspace-sync-refAI（嗅探+范围闸+授权确认+单选）与window-lifecycle-ref阅卷（关闭协调）各取其半合成一套，无两份重复实现；改过的原文件不加文件头声明（集中令 4），来源登记两处（本节＋各 upstream 目录 SOURCE.md）。
- **交付文件与真实接线**：
  - `shell-source/src/shared/local-path-hint.ts`（new）：三纯函数 TS 转写＋`LocalPathProbeOps`/`AdmissionProbeOps` 注入面＋`decideWorkspaceRootAdmission`（realpath→isFsRoot/isTooBroadDir→具名 path_required/path_unresolvable/too_broad）。零 node 导入（shared 面被 web tsconfig 收编）。
  - `shell-source/src/main/upstream/window-lifecycle-ref/electron/window-close-coordinator.cjs`（new 复制）＋`SOURCE.md`；`shell-source/src/main/upstream/workspace-sync-ref-hintpath/{hintpath.js,SOURCE.md}`（new 复制/登记）。
  - `shell-source/src/main/ipc.ts`（modify；共享序 P14-W51→P11-W51）：`admitWorkspaceRoot(rawPath, win, {via, threadId?})`（三步：decideWorkspaceRootAdmission 纯决策→忙拒（threadId 携带时经既有 proxy 读 GET /v1/threads/:id 的 {busy,running,queued}，忙/未知拒改并提示先停止）→非 picker 来源 OS 级 showMessageBox 确认（摆 realpath 后最终目录与受影响范围；渲染层 confirmed 字段一律不跳过））；`workspace:pick-directory`（picker 只过闸不二次弹框，拒绝保旧设置；payload 兼容 {defaultPath,threadId}）；`settings:set`（非空且变化的 workspaceRoot 走 admit，拒绝/取消丢弃该键保旧设置，非 root 设置不受影响）；新 handler `workspace:hint-root`（realpath+闸+确认→确认才 patch workspaceRoot）、`local-path:hint`（{text,threadRoot} 只跑 detectLocalPath→resolveHint→resolveInside 真实 containment：根内命中 {candidates:[{path,kind,inside:true}]}，外根/未命中 {candidates:[],suggestionOnly:true,detected:true,rawPath}——零读取/不上传/不切根）、`window:close-dirty`（按发送窗记录 dirty，ctx.setWindowDirty 注入）。ShellContext 增 `setWindowDirty?`。
  - `shell-source/src/shared/channels.ts`（modify）：INVOKE_CHANNELS 追加三同源声明（'local-path:hint'/'workspace:hint-root'/'window:close-dirty'），CHANNEL_COUNTS +3；EVENT_CHANNELS 不动。
  - `shell-source/src/preload/index.ts`（modify）：三方法暴露（localPathHint/hintRoot/reportDirty），参数只收字符串/布尔，文本 8KB 在 preload 侧截断，不交 fs 对象。
  - `shell-source/src/shared/ds-gui-api.ts`（modify）：`LocalPathHintCandidate/LocalPathHintResult/HintRootResult` 类型面＋DsGuiApi 三方法声明（与 ipc.ts 实现同形）。
  - `shell-source/src/main/index.ts`（modify；共享序 P13-W15→P11-W51）：`resolveWindowCloseCoordinator`（createRequire 两级候选，同 resolvePrintingPrimitive 模式）＋每窗 `closeCoordinatorFor`；主窗 close 链——`minimize_to_tray` 原样最前，未保存编辑（windowDirtyStates WeakMap，renderer 经 window:close-dirty 上报）且未确认时 `event.preventDefault()`＋`request()`（requestPending 防重入=双击只一框；getWindow 身份核对=换窗不误关），确认（request() 已向该窗发 tg:window:close-requested）后对同一窗放行本次 close 走既有 quit/ask 行为；closed 事件清 dirty/confirmed。
  - `shell-source/src/renderer/src/components/chat/FloatingComposer.tsx`（modify；共享序 P12-W23→P11-W51）：350ms 去抖+竞态守卫只对用户本轮输入调 window.dsGui.localPathHint；根内命中→输入框上方候选 chip（data-path-hint；文件点击=onAddFileReference 插入文件引用、目录点击=光标处插相对路径；用户可见原消息文本不改动）；外根/未命中→一行灰色建议+「手动选择根」按钮（hintRoot→拒绝/缺桥回退 onPickWorkspace 现有框）；清空输入即清除（取消发送零副作用）；非用户输入不探测。i18n 键 pathHintSuggestion/pathHintPickRoot（zh/en 各 +2 行）。
  - `plugins/dsh-engine/workspace/resources.js`（modify·共享序 P12-W14→P11-W51；在 P01-W04/P12-W14 基础上追加，不改既有函数）：`planResourceRoots`（rootsplan planRoots 单选+存在性失效语义）、`createResourceScopes({dataDir,busyQuery?,defaultRoots?})`——scopes 落 `dataDir/resource-scopes.json`（临时件+rename 原子写；损坏/非法结构具名 resource_scopes_corrupt 拒启动不静默清空），`bindThreadScope`（requireUservia 越权闸：只接受 picker/settings/hint 用户明确动作，模型参数 403 workspace_scope_expansion_denied；busyCheck fail-closed；CAS expectedRevision→409 resource_scope_revision_conflict；整体替换不并集；至多 1 根）、`unbindThreadScope`、`resolve`（绑定态 planRoots 解析；未绑定 default）、`busyCheck`（权威=运行核内存：loopback GET /v1/threads/:id 读 {busy,running,queued}，未知=fail-closed busy:true+authoritative:false）、`mountResourceScopeRoutes`（GET /resource-scopes?threadId=、POST /resource-scopes/bind、POST /resource-scopes/unbind、GET /resource-scopes/busy?threadId=）。
  - `plugins/dsh-engine/workspace/index.js`（modify）：import 增两符号＋apply 内挂 `createResourceScopes({dataDir, defaultRoots: () => []})`＋`mountResourceScopeRoutes`（未绑定线程默认授权沿用现案卷根语义，不叠第二全局 grantedRoots）。
  - `runtime/src/server/http-server.ts`（modify·共享序 P14-W05→P11-W51）：仅加返回字段——GET /v1/threads/:id 与 PATCH /v1/threads/:id（既有 busy 检查的线程工作区/案件改绑相邻 handler）随响应返回 `{busy,running,queued}`（store.runningTurnOfThread/pendingTurnsOfThread 真实值），供 resource-scopes busyCheck 回环消费；不改 turn 调度、不新增路由。
  - `shell-source/src/main/ipc.ts`｜notification:turn-complete（verify-only）：566 行通道与 showTurnComplete 现样未动；A0690 验收核对（不支持环境 shown=false=Notification.isSupported() 门控；同一 turn 只发一次=调用方语义；读态在 butler）以静态源核对落探针，真实 OS 通知 NOT_RUN。
  - `probes/absorb-P11.suite.mjs`（modify·共享序 P11-W06→P11-W51）：末尾追加 `section('P11-W51', …)`——嗅探纯函数（Win/UNC/~/URL 防误判）、resolveHint 真 fs（尾随指令逐词回退/引号/上溯）、范围闸（盘根/home/junction→盘根/home 别名/UNC 根与子目录/realpath 失败具名）、planRoots 单选失效、busyCheck fail-closed、四条路由（越权 403/CAS 409/单选 400/忙碌 409 提示先停止/伪造 busy=false 不绕过/A 切 C 不读 A 且 B 不动/重启恢复/解绑回默认）、真实 createHttpServer GET/PATCH 忙碌事实字段、关闭协调原件（双击只一框/换窗不误关/确认通知/取消）、A0690+三通道接线静态核对；absorbRig 隔离+finally close，未动其它包段。
- **验证现状（本席 worktree 实测）**：见 `分包施工/施工记录/P11-W51/回传.md`。
- **NOT_RUN/UNKNOWN**：真实 Electron/EXE 端到端（原生 picker/确认框/关闭协调/通知真实弹窗、FloatingComposer 真渲染点击——构建+typecheck+静态核对在位）、真实 OS 通知与通知中心读态、真实 UNC 服务器（合成字符串+纯判定；本机不存在 share→realpath 具名拒绝路径已验）、真实 mac 根行为（验收原文明确不宣称）、真实模型与真实用户数据。

## P11-W52 shell 桌面输出与终端：打印桩与系统打印／区域截图置顶／下载另存为／内嵌 PTY 终端／开发者浏览器面板（A1077 主项＋A0546/A0719/A0933/A1036/A1076 并入差异＋K0288 verify；2026-12-21）

- **来源与许可**：
  - window-lifecycle-ref阅卷 1.1.13（`juscite-window-lifecycle-ref阅卷-261205-v1.1.13/source/electron/`；来源仓库**无许可文件（NONE：未授予复制权）**）：screen-capture 全套 10 件（manager/geometry/selector.html+css+js+preload/preview.html+css+js+preload）与 `bridge/constants.cjs` 逐字节复制（`cmp` 一致 ×11）到 `shell-source/src/main/upstream/window-lifecycle-ref/electron/{screen-capture,bridge}/`＋该目录 `SOURCE.md` 登记；`bridge/printing.cjs`（458 行原件）**复制后适配**——保留 canonicalizeLocalPath/isSameLocalFile/isCancelledReason/classifyPrintFailure/printerDiagnosticDetail（诊断只整数与布尔）/inspectPrinters（探测失败不伪装零打印机）/validatePrintDialogRequest/openPrintDialog（独立 partition 宿主窗/闭集 file:// 拦截/count===0 才 NO_PRINTER_AVAILABLE/显式 A4 pageSize/10 分钟超时/closed=取消/finally 回收），删 download-manager/download-stream/state 依赖与 printHtmlToPdf 下载会话 wrapper（HTML→PDF 主路径由 P02-W16 强化版 `upstream/window-lifecycle-ref/printing.cjs` 承接，不留两份重复实现），签名改 `(options, ctx={window,deviceName?,copies?,allowedFiles?})`（sender 与文件范围归挂接处）——改动说明落该文件头与 SOURCE.md。
  - workspace-sync-refAI 1.2.3（`juscite-workspace-sync-refAI-261206-v1.2.3/source/src/download.js` 93 行；`package.json` 标 UNLICENSED，source 目录无 LICENSE/NOTICE/AUTHOR 文件）：原件逐字节复制留存 `shell-source/src/main/upstream/workspace-sync-ref-download/download.js`（`cmp` 一致）；`shell-source/src/main/download.ts` 为整函数 TS 转写——isDownloadResponse/fetchIfDownload/utf8FromLatin1/filenameOf/saveBody 原算法保留（中文 filename*、无 ContentLength、.part→rename、失败删半成品、进度只真实字节）；netFetcher 网络桥按施工单注入 `{authorize}`（出站闸 assertRuntimeOutbound 由挂接处传），Electron.net 不复用裸 `redirect:'follow'`（改 manual 手动逐跳，每跳先 authorize，跳数上限 10），AbortSignal 取消同一请求；本文件保持零相对导入（探针 TS 直入可测）。
  - hermes-agent（Nous Research，**MIT License，Copyright (c) 2025**；`expert-catalog-ref/20261206_补源码/hermes-agent-a58c96e7a24e5a5ef385c6d02932b6885c81e13d/apps/desktop/electron/terminal-ipc.ts`）：只取本机分支（registerTerminalIpc/nodePty.spawn 面的 shell 解析 pwsh→Windows PowerShell→comspec、env 清洗、会话登记、node-pty#904 前 kill 顺序、POSIX/darwin cwd 读取、Windows cwd 如实 null）转写为 `shell-source/src/main/terminal.ts`——SSH 连接池/HermesBackend/gateway/第二 Agent 核不搬；适配：electron 全走参数注入、env 白名单化（闭集系统键，JUSCITE_*/runtime token 一律不进 PTY）、每个 PTY 记 owner webContents.id 且 write/resize/kill 全核 owner（原件只 attach 核）、数据/退出经闭集事件通道 terminal:data/exit（payload 带 id）。MIT 义务：本文件为转写改编，保留原许可语义，不标其它宽许可。
  - upstream-doc-tools（PolyForm-Noncommercial-1.0.0；`upstream-doc-tools/apps/desktop-upstream-doc-tools/src/main/index.ts` webview 段）：`installWebviewGuards()` 同构护栏——will-attach-webview 剥 preload/锁 webPreferences（contextIsolation/sandbox/webSecurity/禁混合内容）、导航守卫只作用 `contents.getType()==='webview'`（经现 shared URL 核 isAllowedDevPreviewUrl，公网/越界拒）、webview 内弹窗 deny（不搬其非 webview allow 分支，本宿主弹窗保持现 deny）。
  - dunning-billing-ref-org（**AGPL-3.0**；`dunning-billing-ref-client/src/main/java/com/jdimension/dunning-billing-ref/client/print/`）：PrintStubGenerator.java（ArchiveFileStub/ReviewsStub/ReviewsDetail/AddressDetail 字段集与顺序、null→空串、fax/phone/mobile 空→25 空格占位、sortReviews）、PrinterFavorites.java（按打印机名唯一化、取消收藏保自定义 label 的 unselectedLabels 语义、availableNonDefaultFavorites 快照对账「不在快照=不在线」）、ArchiveFilePanel.java:7563（来源线索）——按施工单为**字段映射转写**（未复制任何 Java 代码）落 `plugins/dsh-engine/docs/print.js`；来源逐件保留登记（本节即原件账），AGPL-3.0 条款照记（对外分发或联网服务须同许可公开源码或另获授权），对外发布前由业主掌握。
- **交付文件与真实接线**：
  - `shell-source/src/main/upstream/window-lifecycle-ref/electron/{screen-capture/×10,bridge/constants.cjs,bridge/printing.cjs}`（new 复制/复制后适配）＋`SOURCE.md` 追加节；`shell-source/src/main/upstream/workspace-sync-ref-download/download.js`（new 逐字节留档）。
  - `shell-source/src/main/download.ts`（new）：判型/文件名/落盘纯函数＋netFetcher（authorize 注入+manual 逐跳）＋`probeAndSaveExternalDownload`（探测→另存→saveBody→registerCompletedDownload）＋`completedDownloadPath`/`findCompletedDownloadIdByPath`（download:reveal 真源）。
  - `shell-source/src/main/terminal.ts`（new）：`registerTerminalIpc(deps)` 返回 start/write/resize/kill 处理器集（由 ipc.ts put() 注册进统一白名单，不单独 ipcMain.handle——防双注册）；`TERMINAL_WRITE_LIMIT_BYTES` 1MB 尺寸闸；`safeTerminalCwd`；env 白名单（TERMINAL_ENV_ALLOW 闭集）。
  - `shell-source/src/main/index.ts`（modify；共享序 P11-W51→P11-W52）：主窗 webPreferences `webviewTag:true`＋`installWebviewGuards()`（A0719）；`installSessionDownloadFlow()`——session will-download 另存为流（filenameOf 判名→showSaveDialog 未选即 cancel→setSavePath→onUpdated 任务栏 setProgressBar 只真实字节→done completed 登记 reveal ID+win32 完成通知点击 showItemInFolder/interrupted+cancelled 删残件不冒成功）与 `externalDownloadFlow`（外链探测→另存，非下载照旧 shell.openExternal）——will-navigate/setWindowOpenHandler 外链分支接 handleExternalLink（同步 deny 保持，异步接管）；`resolveScreenCaptureManager()`（createRequire 两级候选加载 manager.cjs，electron 能力全注入）；`registerTerminalIpc` 装配（createPty=require('node-pty').spawn）；quitApplication 前终端 disposeAll+截图 dispose。
  - `shell-source/src/main/ipc.ts`（modify；共享序 P11-W51→P11-W52）：`registerDesktopOutputIpc`——terminal:start（cwd 限用户主目录/授权工作区内）/terminal:write/terminal:resize/terminal:kill（owner 校验在 terminal.ts）、`print:system`（path 经 canonicalizeLocalPath+resolveInside 限授权工作区根内；PDF 用 embed+allowedFiles 放行原件、图片 img 包装、TXT pre 转义；unsupported_print_format 具名拒绝 DOCX 等——先导 PDF 主路径；探测失败 `{ok:false,error:'printer_probe_failed',diagnostic:{code}}` 不伪装零打印机）、`download:reveal`（ID 回查真实文件后 shell.openPath/showItemInFolder）、`screenshot:request`（manager 原件 token+sender/预算/取消语义内建，结果只回调用方窗口不自动入案）。ShellContext 增 `screenCapture?`/`terminal?`。
  - `shell-source/src/shared/channels.ts`（modify）：INVOKE_CHANNELS +7（terminal:start/write/resize/kill、print:system、download:reveal、screenshot:request）、EVENT_CHANNELS +2（terminal:data/exit，payload 带 id 按会话分发，不开动态通道）。
  - `shell-source/src/preload/index.ts`（modify）：terminal 五动作（data/exit 按回发 id 分发、订阅成对暴露取消函数）、printSystem/revealDownload/requestScreenshot；write 文本 preload 粗截+主进程 1MB 二次校验。
  - `shell-source/src/shared/ds-gui-api.ts`（modify）：TerminalStartResult（cwd 如实可空 null）/TerminalDataPayload/TerminalExitPayload/PrintSystemRequest/PrintSystemResult（printer_probe_failed+diagnostic 只整数布尔）/DownloadRevealResult/ScreenshotRequestResult 类型＋DsGuiApi 五组方法声明（与 IPC 同形）。
  - `shell-source/src/shared/dev-preview-url.ts`（modify·最小补齐）：解构默认值 `const [a=-1,b=-1]`（parseIpv4 保证 length===4，行为零变化）——本文件经 index.ts webview 守卫 import 首次进入 tsconfig.node.json 图（noUncheckedIndexedAccess 存量红点类型级补齐）。
  - `shell-source/src/renderer/src/components/TerminalPanel.tsx`（new）：自包含手动入口（仅点开才 terminal:start 创建 PTY；面板关闭 terminal:kill+订阅成对取消+xterm dispose）；@xterm/xterm 6.0.0+@xterm/addon-fit 0.11.0 动态 import（首开才进 chunk）；fit/resize 联动 terminal:resize；选中文本「加入对话」把所选内容作不可信引用（`> ` 前缀）经 Workbench 注入 composer；cwd 如实显示「目录未知」不捏造 Windows 查询。
  - `shell-source/src/renderer/src/components/Workbench.tsx`（modify；共享序 P13-W39→P11-W52）：TerminalPanel lazy 挂载（底部 dock；不默认创建 PTY 进程）+composer 引用注入；开发者浏览器面板现挂载（RightPanelDock→browser）保留。
  - `shell-source/package.json`（modify）：dependencies 增 `"node-pty": "1.1.0"`、`"@xterm/xterm": "6.0.0"`、`"@xterm/addon-fit": "0.11.0"`（hermes 桌面技术储备原型本同款）；package-lock.json 同步三包条目。
  - `packaging/scripts/repack-lite.mjs`（modify）：UNPACK_GLOB 追加 `node_modules/node-pty`（PTY 原生 ConPTY 原件 asar unpack 外置，真盘可 dlopen）。
  - `plugins/dsh-engine/docs/print.js`（new）：`registerPrintTools(ctx,{apiRoute,defineTool,json,businessRequest,db})`——POST /print/stub {caseId,contactId?,taskType?}（桩数据 businessRequest 读现 cases workbench/case（GET+query 面）与 schedule-links deadlines?caseId=；字段集/顺序/占位按 dunning-billing-ref 映射转写；可预览 HTML）；/print/favorites GET（可带 printers= 快照对账 online 布尔）+POST（收藏/更新中文 label）+/print/favorites/delete（取消收藏保自定义 label）；`print_case_stub` 工具（on-request，presentCall generic/read）；收藏存现 docs 库偏好表 print_printer_favorites（printer_name+task_type 主键、selected 列、unselectedLabels 语义）。
  - `plugins/dsh-engine/docs/index.js`（modify）：import registerPrintTools＋apply 内挂载（shelf 挂载后；不改既有函数）。
  - `plugins/dsh-engine/docs/client/docs-client.js`（modify；共享序 P06-W03→P11-W52）：DocsPage 加「打印桩」入口（目标案件 ID 复用归案输入框）+桩预览面板（iframe srcdoc 只读）+「收藏打印机偏好」（中文名/显示名）+收藏列表管理（取消收藏）+「投递打印」（先 write-workspace-file 写工作区受控文件「打印桩/<案号>.html」，再 shell print:system 投递；NO_PRINTER_AVAILABLE 具名提示可先导 PDF）；无设备仍可「导出 PDF」（原件主路径不变）。
  - `plugins/dsh-engine/docs/package.json`（modify）：files 数组补 "print.js"。
  - `plugins/dsh-engine/docs/client/index.js`（regenerate）：build-dsh-client 按 docs-client.js 源重建（本包改后构建一次）。
  - `probes/absorb-P11.suite.mjs`（modify·共享序 P11-W51→P11-W52）：末尾追加 section('P11-W52', …)——打印原语纯函数（失败分类/诊断串只整数布尔/路径归一/假窗取消 USER CANCELED 正常返回/零打印机 NO_PRINTER_AVAILABLE/探测失败不伪装）、截图原件（假 electron 注入：token+sender 双校验伪造拒绝/过期 token 拒/取消不出图/8 图与 36MP 预算/dispose 摘通道/lockDown 闭集 http 拦截 file 放行）、下载（判型/中文 filename*/URL 回退/非法字符/本机回环四态：完整+无 ContentLength+断流删半成品+慢速 AbortSignal 取消/进度只真实字节/netFetcher 假 net 手动两跳 authorize 每跳必查）、终端（shell 解析/LC_CTYPE/env 白名单无 JUSCITE_*/cwd 安全化/假 PTY：中文空格 cwd+UTF8 data 回发+owner 三动作越权拒+尺寸同步+1MB 闸+exit 后 kill+会话回收+面板 kill）、打印桩与收藏（合成案件 3 当事人含 2 显式+3 复查项/字段顺序=AddressDetail 与 ReviewsDetail 原件序/空 fax 25 空格/收藏按 taskType 独立+中文 label 往返+取消保 label/快照对账 online=false/缺 caseId 400/print_case_stub 工具）、webview 护栏与 K0288（webviewTag/will-attach 守卫/shared URL 核本机过公网拒/DevBrowserPanel 专用分区在役）；absorbRig 隔离+finally close（electron require 面用 ModuleProto._load patch 注入假模块后即还原），未动其它包段。
- **验证现状（本席 worktree 实测）**：node probes/absorb-run.mjs P11 P11-W52 → PASS（1/1）；npm --prefix shell-source run typecheck → node 半通过（web 半 4 错均为 RichMessageComposer.test.ts 存量基线红，本包未触及该文件）；npm --prefix shell-source run build → 通过（build-preload inlined 114 invoke + 12 event channels）；docs 客户端构建通过。详见 分包施工/施工记录/P11-W52/回传.md。
- **NOT_RUN/UNKNOWN**：真实 Electron/EXE 端到端（真实系统打印对话框弹窗与取消、真实打印机投递与物理打印、真实 pwsh 交互/Ctrl+C/resize、真实截图选择器全屏流程、真实另存为对话框与任务栏进度、开发者面板真实 webview 渲染与后退/刷新——探针以假窗/假 PTY/本机回环覆盖可测部分；终端 ABI 加载按验收口径属打包验收）、node-pty 原生 ConPTY ABI 匹配构建（repack-lite unpack glob 在位，完整打包管线 NOT_RUN）、真实打印机探测（getPrintersAsync 真实 spooler）、schedule-links 插件探针内挂载（staged 区 vendor 依赖链 @js-temporal/polyfill 解析断链，探针按同 URL 真实回环合成面承接，print.js 接线不变）、真实模型/真实用户数据/法律正确性。

## P01-W05 助理渠道、社区页与系统守卫（导航/飞行模式/隐私审计/凭据）（A0470 主项＋A0584/A0589/A0591/A0592 并入差异＋A0590 verify；2026-12-21）

来源（业主 2026-12-08 照搬决定；来源仓无许可文件＝未授予复制权，不标宽许可）：
- `upstream-legal-ref` `source/dist-electron/weixin.js`（parseWeixinLocalAction 第 5069 行起；prepare/confirm task&schedule、enter/leave case）→ 本包适配。
- 同上 `source/dist-electron/main.js` community:get（第 163503 登记口径）→ A0589 适配（绝不复制 OPS_BASE/竞品群二维码）。
- 同上 `pristine-tree-snapshot/dist-electron/navGuard.js`（isAllowedNavigationUrl）→ A0584（注：P07-W09/K0039 已先行内联进 shell index.ts 并有 P07 组断言，本包复核零新增改动）。

落点清单：
- `plugins/dsh-engine/workspace/channels/upstream-legal-ref-actions.js`（new）：parseWeixinLocalAction 五动作枚举原样（机械转 ESM）＋本地时间 helpers＋createupstream-legal-refActions（prepare/confirm task&schedule、enter/leave case、list_cases/list_schedule/list_tasks 直读 cases/butler/schedule-links 公开 API；多命中让本人指定不取第一条；due 有效日历校验保留；写超时先查 butler origin 回执不盲重发）＋mountupstream-legal-refPendingStore（channels.db channel_pending/channel_case_scope 表；绑定 account/chat/sender/caseId/version/expiresAt；切案或改稿使旧确认失效）。
- `plugins/dsh-engine/workspace/channels.js`（modify；共享序 P14-W52→P12-W80→本包）：动作层挂载（upstream-legal-refDeliver）；deliver 前本人 direct 模式拦截 /停止（interrupt 活动 turn＋队列 pending 退回 draft=丢弃同队列旧 generation）／/新对话（清 pending 与案件范围）／确认/取消/状态/帮助/进入退出案件/五动作 JSON；回复在 deliver 应答内如实返回，不自动外发（客户聊天零自动发送）。
- `plugins/dsh-engine/butler/tasks.js`（modify；共享序含本包）：create 外部来源键（sourceChannel+pendingId）幂等——owner 事务内 origin 唯一索引查重命中返回已存在记录（created:false）；POST /tasks 路由成对校验透传。
- `plugins/dsh-engine/schedule-links/calendar.js`（modify）：新增 createEvent（kind='event' 行，source_key 登记 `channel:<sourceChannel>:<pendingId>`，同键重试落同一记录；真实日历 round-trip 校验同 /events 口径；行写入复用 createScheduleBoardService 不复制第二份创建实现）＋mountCalendarFace 叶子路由 /events/confirm。（施工单原点名 calendar.js createEvent——现场无此函数，现日程创建=board.js createScheduleBoardService.create 与 /events 路由，而 board.js 非本包可写（共享表 writers=P08 组），故幂等包装落 calendar.js、行创建复用 board 服务，零第二实现。）
- `plugins/dsh-engine/workspace/community.js`（new）：createCommunityService({config,authorizeExternal,fetchExternal})——URL 只读现配置 community.url（无配置 {enabled:false} 0 远程请求）、12s 取消、同 origin 取图、redirect:'error'、MIME 白名单、5MB 流式累计即中止。
- `plugins/dsh-engine/workspace/index.js`（modify；共享序本包位）：apply() 挂 community 服务（assertOutbound+guardedFetch 注入款）＋GET /community＋ctx.effect 释放。
- `plugins/dsh-engine/workspace/client/workspace-client.js`（modify）：帮助区社区条目（CommunityEntry：点击才请求，enabled:false 显未配置，故障具名+重试，不影响案件/文书区）＋sidebar.pages settingsTab「帮助」注册。
- `runtime/src/modules/airplane-gate.ts`（modify）：set 仅状态变化订阅（onStateChange/退订）＋可重置网络代际 controller（开闸同步 abort、关闸换新）＋dispose 清订阅。
- `runtime/src/server/outbound-fetch.ts`（modify）：远端 HTTP 分支调用者 signal（Request/init）与闸当前网络信号 AbortSignal.any 组合；loopback 例外与 redirect 收敛保持；Request 各字段透传不转 URL。
- `runtime/src/server/http-server.ts`（modify）：setPiOutboundGate 回调增可选 airplane 信号 getter 参数（同一闸状态，不建第二离线机制）；POST /v1/threads/:id/turns 透传 body.requestMetadata。
- `runtime/src/cli/serve-entry.ts`（modify）：setPiOutboundGate 接闸+信号给委托与运输层；重装先卸旧 gate；退出经 closeRuntimeHandles 还原 globalThis.fetch。
- `runtime/src/delegate/pi-delegate.ts`（modify；共享序先合 PS02/MEM-TEXT-API-01/DSH-SCHEMA-PAYLOAD-02/A1176 既有改动再追加本包两处）：模型请求信号链并入飞行模式信号；回合开始记 abort 基线、结束时在途被闸中止→具名 policy_blocked 结束 turn（不自动换云商/重发）；结构化回合 onRequestSummary→pipeline_stage request_summary（bytes/sha256+turn/step+correlationId/ownerRef，不存完整 body/headers/token）。
- `runtime/src/delegate/structured-output.ts`（modify）：A1176 schema 改写后的最终 body 发前摘要钩子（StructuredCall.onRequestSummary，每次发送尝试各报一次）。
- `runtime/src/contract/types.ts`＋`runtime/src/delegate/types.ts`＋`runtime/src/delegate/turn-manager.ts`（modify；共享序含本包）：TurnRequestMetadata（correlationId/ownerRef，仅通用关联字段）；TurnItem/StartTurnParams/DelegateTurnInput 可选 requestMetadata；门校验非空 string；随 user_message 持久化（排队重放/重启恢复同链还原）；随 DelegateTurnInput 传递。
- `plugins/dsh-engine/workspace/privacy-control.js`（modify；共享序含本包）：audit_events 沿用现表增隐私专项行 kind=privacy.model.turn（requestId/turnId/step/provider/model/scenario/rulesRevision/sourceRevision/counts/summary/engineReport/attempts；结果闭集 prepared|transport_attempted|response_received|error；拿不到引擎报告标 report_unavailable）＋confirmOutbound 落 prepared 行＋resumePending 标 result:'prepared'（不提前标已发送）＋挂载点订阅 pipeline_stage request_summary 落 transport_attempted 行（仅带 correlationId 的审计回合）＋mergePrivacyToolReports 按真实工具调用 ID 去重合并导出。
- `plugins/dsh-engine/workspace/intake.js`（modify；共享序含本包）：execute 的 turn 创建体附 requestMetadata（correlationId=job.id、ownerRef='juscite-workspace/intake'，不传原文/路径/token）；回合接纳落 prepared 行；按真实终态回写 response_received/error；发送前失败也记 error 不冒充已发送；scenario 按是否走选材签后交付区分 reviewed_delivery/unreviewed_input。
- A0584：`shell-source/src/main/index.ts` isAllowedNavigation（navGuard 原判定函数）已由 P07-W09/K0039 内联落地（fileURLToPath+resolve+sep 边界+win32 小写归一；will-navigate 守卫；dev 同源参数），本包复核零新增改动，断言沿用 P07-W09 段＋本包段补充。
- A0590：零新增产品代码（现有 shell-source SecretStore set 拒绝/具名抛错/has,listKeys 不解密/tmp+rename 沿用；随本包验收断言）。
- **验证现状（本席 worktree 实测 2026-12-21）**：`node probes/absorb-run.mjs P01 P01-W05` → PASS（1/1，10 组 PASS：A0591 闸订阅/网络代际、A0591 outbound-fetch 组合信号、A0584 五种 URL 判定、A0590 SecretStore fail-closed、A0589 社区页全态、A0592 摘要钩子+门校验、A0592 intake 接线（requestMetadata/审计四态/unreviewed_input/工具报告去重）、A0470 渠道动作层全链（五动作/列案/多案/幂等/过期/他人/切案失效/停止/新对话/draft 不启命令）、A0470 tasks 无键不变、真实宿主 boot 链 DshPluginHost 五插件装载→禁用→重新启用）；`npm --prefix runtime run build` → 通过（exit 0）；workspace 客户端 `node packaging/scripts/build-dsh-client.mjs …` → 通过（exit 0）；`npm --prefix shell-source run build` → 通过（out/main 供 A0584/A0590 断言）。详见 分包施工/施工记录/P01-W05/回传.md。
- **NOT_RUN/UNKNOWN**：Pi 慢 SSE 云回合被飞行模式中止的完整 turn 端到端（委托侧具名 policy_blocked 映射已编译并落码；运输层组合信号已真模块实测，整 turn 需真实 runtime HTTP+模型装配，探针面覆盖到运输层与门语义）；Electron/EXE 桌面端到端（真实窗口导航拒绝、真实微信 iLink 传输收发、真实社区二维码渲染、真实凭据桥重启读取——探针以真编译产物+假 electron/假模型回环覆盖可测部分，UI 可视断言按 A0589 验收口径归集成验收）；隐私引擎真实签后交付的 request_summary 全链（需本机脱敏引擎签名；审计四态行已按真实回合终态实测）；真实模型/真实用户数据/法律正确性。

## P13-W113 插件状态页与帮助入口（无市场：自带插件随软件发＋按需帮助页）（K0294 主项＋K0295 负向＋C055 并入；2026-12-21；来源=upstream-legal-ref 既有取材（P01-W05 已照搬登记）＋自家代码 modify_existing，无新增第三方复制）

来源：本包无新增外部复制。帮助/社区取材沿用 P01-W05 已登记的 upstream-legal-ref `source/dist-electron/main.js` community:get（无许可文件＝未授予复制权，不标宽许可）；本包在其基础实现上追加 dataDir/community.json 按需拉取面与工作台插件状态显示，行为约束照本包施工单。

落点清单：
- `plugins/dsh-engine/workspace/community.js`（modify；共享序 P01-W05→本包）：P01-W05 的 createCommunityService 原样保留；追加 `mountCommunityRoutes(ctx,{dataDir,guardedFetch,community})`——本函数是 GET /api/juscite-workspace/community 的唯一登记者（exact 路由重复注册即 bridge_bad_decl，P01-W05 原内联登记移交至此，同路径同方法同错误封套）；读 dataDir/community.json（{enabled,contentUrl?}，缺文件即 enabled=false）；未启用/未配置 contentUrl 回落 options.community 注入的 P01-W05 config 面（未配置同样 {enabled:false} 零远程请求）；启用经 guardedFetch（redirect:'error' 一切重定向拒绝＝跨源拒绝、≤2MiB、content-type 限 application/json、12s 超时）拉取内容透传（内容字段平铺到响应顶层＋enabled:true 标记，旧面消费者照常读 title/imageDataUrl），错误具名 community_fetch_failed/community_content_invalid；出发前过现出站闸 ctx.connection.assertOutbound；每次请求现读现拉，失败不缓存为空内容。（options.community 为施工单签名外的注入字段：保持 P01-W05 config 面行为不回归的唯一方式。）
- `plugins/dsh-engine/workspace/index.js`（modify；共享序本包位）：import 区补 mountCommunityRoutes；P01-W05 内联 `apiRoute('/community',…)` 登记行移除（登记职责移交 apply() 末尾 mountCommunityRoutes，P01-W05 服务实例与释放 effect 原样保留并注入）；apply() 末尾 `mountCommunityRoutes(ctx,{dataDir:process.env.JUSCITE_DATA_DIR,guardedFetch,community})`；不新增其他路由。
- `plugins/dsh-engine/workspace/client/workspace-client.js`（modify；共享序本包位）：HomePage 区块内追加 PluginStatusPanel（经现插件管理公开面 GET /v1/dsh/client-bundles 显示已挂载插件清单：enabled／failed 行显示归因摘要；接口未返回显示「状态未请求」；只有显示面，无安装/更新/下载入口与市场链接，启停沿壳侧插件管理）与 HelpEntry（HomePage 底部「帮助」链接：点击才 GET /api/juscite-workspace/community，enabled=false 显示「未配置帮助内容」零图片加载；enabled 渲染文本与图片，远程图仅 http(s) 且同源才显示，其余具名拒绝；data: 图直接显示）。
- `plugins/dsh-engine/workspace/client/index.js`（generated）：由 build-dsh-client.mjs 重建（esbuild charset=ascii）。
- `probes/absorb-P13.suite.mjs`（modify；共享序本包位）：末尾追加 section('P13-W113',…)——absorbRig({plugins:['workspace'],assertOutbound,extra}) 隔离＋finally close；断言：禁用/缺文件 {enabled:false} 零远程请求、配置透传、跨源重定向具名失败且失败不缓存、超大/假 MIME 具名 community_content_invalid、出站闸具名拒绝外部域且本机业务路由照常、路由面无插件市场/安装/下载入口、构建产物含状态区/归因/未配置帮助结构标记。
## P13-W41 截图选择器交互脚本与样式（随 P11 截图闭包的资源补齐）（U0147 主项；2026-12-21；来源=juscite-window-lifecycle-ref阅卷-261205-v1.1.13 复制原件适配（P11-W52 已登记复制，本包做 U0147 行为适配））

来源：P11-W52 节已登记的 `juscite-window-lifecycle-ref阅卷-261205-v1.1.13/source/electron/screen-capture/`（来源仓库无许可文件＝未授予复制权，不标宽许可）。该包已将 10 件逐字节复制；本包按施工单只做 U0147 适配（改过的原文件不加文件头声明，改动说明落本节与 shell-source/src/main/upstream/window-lifecycle-ref/electron/SOURCE.md 的 P13-W41 节）。

落点清单：
- `shell-source/src/main/upstream/window-lifecycle-ref/electron/screen-capture/selector.js`（modify；独占）：U0147 适配——原 `ignoreClosedSession` 空 catch 吞掉全部 promise 错误改为：仅 `err.message` 含 `closed`（会话已关闭）静默，其余错误经新增 `showError` 在浮层顶部具名错误条（`#errorbar`）就地显示，confirm/cancel/Esc 三路共用该过滤；`clamp/draw/pointer/八柄 resize/归一化坐标 confirm` 与其余行为逐字保留。
- `shell-source/src/main/upstream/window-lifecycle-ref/electron/screen-capture/selector.css`（modify；独占）：追加一条 `#errorbar` 布局规则（浮层顶部全宽错误条；hidden 态走 UA `[hidden]{display:none}`）；其余逐字节保留。
- `shell-source/src/main/upstream/window-lifecycle-ref/electron/screen-capture/preview.js`（modify；独占）：追加 `pagehide` 时 `revokeObjectURL` 释放当前对象 URL（关窗不留 Blob 残留）；原「更新即释放」逻辑逐字保留。
- `shell-source/src/main/upstream/window-lifecycle-ref/electron/screen-capture/preview.css`：无改动（与原件逐字节一致）。
- `probes/absorb-P13.suite.mjs`（modify；共享序本包位）：末尾追加 section('P13-W41',…)——jsdom 合成 DOM 直载 selector.html/selector.js/preview.html/preview.js 真实文件（captureSelector/capturePreview 合成桩、对象 URL 合成 registry）；断言：反向拉框/边缘钳制/四角八柄缩放返回 0–1 归一化有效框、小于 4px 不确认、Esc 取消零出图、取消路径非 closed 错误具名显示且 closed 静默、确认失败『写入临时预览失败』具名错误条且 closed 静默、连拍 10 次后存活对象 URL 为 1 且 pagehide 后为 0、DPI 150% 视口归一化与同闭包 geometry 副屏 origin=-1920 负坐标换算正确。

## P11-W56 独立小集成：快递实时轨迹／问卷 TTS 朗读／客户端运维 CLI／天气技能／阅卷材料工具注册（A0806 主项＋A0454/A0545/A0583/A0292 并入差异；2026-12-21）

* A0806（快递实时轨迹）：来源为 case-collab-ref `src-tauri/src/express/mod.rs`（20261206_克隆，PolyForm-Noncommercial-1.0.0），**取复制原件**（许可全文随包复制为 `plugins/dsh-engine/cases/LICENSE-case-collab-ref.txt`，不得标 MIT 或其他宽许可）。只转写 `sign`（大写 MD5(param+key+customer)）/`build_param`/`query`/`state_text`/`is_delivered` 协议段为 Node fetch（`crypto.createHash('md5')` 仅此协议需要，不构成通用 hash 体系）；原 express_tracks.json 本地台账、delete_track（按 num 跨承运人删）、凭据桥、refresh 吞错、「http500/空 data 当 Unknown 成功」**均不取**——改为真实 HTTP 状态＋具名业务错误（returnCode 并入错误信息与 last_error）＋逐单 error，寄收台账在现 case_couriers 表（同库 ALTER 补 provider_snapshot/last_polled_at/phone_last4/auto_refresh/last_error 列），密钥沿宿主 keychain（`courier.kuaidi100`）参数注入，不落明文。落点 `cases/courier-provider.js`（新建）与 `cases/couriers.js`（mountCouriers 增量：query-tracking/refresh-tracking/configure-tracking/auto-refresh 四路由＋显式开关后台轮询，ctx.effect 清理）。物流签收只写 provider 快照，不改人工 received_on/status、不自动起算法定期限。
* A0454（问卷 TTS 朗读）：来源为 docassemble `docassemble_webapp/docassemble/webapp/tts/views.py`（MIT，**只引用文件**——「按文本+语言缓存音频、外发文本」流程参照，零代码复制，未引入其实现）。落点 `cases/interviews.js` 新增导出 `mountInterviewTts`（题目制 /interviews/speak，与 P13-W130 的 phrase 制 speakQuestion 并存互不覆盖）：题干只读自已保存题目定义（questionnaire revision / collaboration interview_forms+supplements），答案值一律不进朗读文本（敏感答案默认不混入＝从不混入）；缓存键绑问卷会话 grant（sessionId 进键，换会话拒绝）；密钥沿本包 keychain 名 `tts.voicerss.key`（keychain.get('tts.voicerss') 的现 keychain 面等价落点，P13-W130 已占 `interviews.tts.voicerss.key`，两键并行为两独立朗读面，未配置一律 provider_unavailable 零外发）；首次启用返回外发说明文案；核 content-type＋解码（错误串/≤100 字节不冒音频）才写缓存；OGG 由随包 FFmpeg（沿 workspace/video/context.js 同源候选链探测）实转，非零退出具名失败。接线：`cases/index.js` apply 挂 mountInterviewTts（apiRoute 现模式）。
* A0545（客户端运维 CLI）：来源为 dunning-billing-ref-org `dunning-billing-ref-client/.../client/cli/CommandHandlerFactory.java`（AGPL-3.0，**只引用文件**——10 条命令注册语义参照：getsetting/setsetting/serverinfo/sysprops/setrefno/contactextid/contactmigrate/unlockdocuments/boxsync/help，不复制 Swing/JVM 实现）。落点 `workspace/cli.mjs`（新建一次性人工 CLI，Node 标准库 parseArgs）：settings get/set（settings-book personalisation 允许键，与 runtime mike-personalisation 同一允许面）、server-info/sys-info（凭据/token/密码脱敏不输出）、contact-extid/contact-migrate（直调 `cases/contacts.js` 新增导出 setExternalId/migrateContacts；迁移同一 BEGIN IMMEDIATE（ATTACH 案件库跨库原子）、预览受影响案件/外部 ID 冲突、冲突整批拒绝不改、软合并 archived=1＋client_merges ID 映射、重试幂等）、case-ref（CasesRegistryStore.update CAS）、doc-unlock（直调 `docs/external-edit.js` 新增 releaseExternalSession 独立面：他人活跃会话 409 具名拒绝）、sync status/enable/disable（现 backup-sync.js createSyncHub，BOX 名转现 WebDAV 连接不假造硬件；CLI 进程无密钥链时具名拒绝不落明文）。未知命令 exit 2、业务失败 1、成功 0，全 JSON 输出。`workspace/package.json` 补 files+bin（juscite-cli）。
* A0535 release 子集（与 P03-W13 共用文件）：`docs/external-edit.js` 追加——docx_external_sessions 补 owner 列（PRAGMA+ALTER 沿现法）、openSession 记 owner（actor 可选，未传按空=本机遗留语义）、服务 `release` 方法与独立导出 `releaseExternalSession(db,id,actor)`、`registerExternalEditRoutes`（GET /external-edit/sessions、POST /external-edit/sessions/release——DSH 插件路由为精确路径，施工单 `:id` 写法按现路由机制落为动词子路径）；`docs/index.js` 一行接线 registerExternalEditRoutes。只释放当前 actor（或无 owner 遗留会话）；他人活跃 CAS 409 具名。
* A0583（天气技能）：来源为 juscite-cn-legal-ref-261205-v0.3.17 `source/{%USERPROFILE}/.legalclaw/skills/weather/SKILL.md`（无许可文件＝未授予复制权，NONE；原仓无 LICENSE/NOTICE 可迁，本目录不设 LICENSE.txt、不标任何宽许可，授权掌握归业主）——**取复制原件**到 `packaging/assets-src/skills/optional/weather/SKILL.md`（未启用不主动查询＝optional 目录）。唯一补丁：curl 命令换现真实网络工具（web-content-fetcher / web-access 现名）＋两行约束（地点按用户指定或已明确行程，未明确不取精确定位；仅按需查询并注明观测/预报时间与地点，天气不作为停庭/交通/期限事实）＋失败如实句。来源登记落该目录 SOURCE.md；`packaging/hashes/assets.sha256` 基线补两件新件（worktree 无 repo 根 vendor stage 缓存，gen 全量重算会误删未跟踪 vendor 条目——按 gen 输出仅并入新件行，原基线其余条目原样保留）。
* A0292（阅卷域模型工具 10 件）：来源为defense-ref agent-tools.json（16 工具实测，域工具 10 件描述原文）＋ openapi #/paths/~1api~1agent~1tools~1{tool_name}~1execute（无许可文件＝未授予复制权，**只引用文件**——schema 参数/说明参照，未复制其实现/不造通用 tools-execute 代理层）。cases 侧五工具（`cases/index.js` defineTool 注册）：memo_generate/memo_list/memo_get/evidence_status(旧 status 别名，与 memo_get 同一任务查询同状态) 直调 review-memo 作业模块（`cases/review-memo.js` createReviewMemoService 仅加返回值 {dispatch}，不改其行为）、evidence_correct 直调 A0282 精化模块（materialPages.dispatch，catalog 同一查询函数复用取 CAS 基线；仅元数据 before/after/audit，不改 PDF 字节）；workspace 侧五工具（`workspace/index.js`）：evidence_list/evidence_search/evidence_read/evidence_pages(连续页读)/task_get 经 cases 页卡模块与证据检索的既有回环路由（research.js loopback 纯运输段），输出含范围、partial/缺页、源 revision、真实材料 ID；错误 taskId 不泄其他案（load 按 case+owner 查）。
* 真实 VoiceRSS/快递100/天气服务联网合成与查询本轮 NOT_RUN（只用合成对端 mock）；Electron/EXE 端到端 NOT_RUN。

## P13-W52 项目域与非诉薄补：项目关联计数、项目会话、审查工具字段纪律、文书页备注存案、产物陈旧标记（K0449 主项＋K0450/K0505/U0367/C014 并入；2026-12-21）

来源：`juscite-stale-rules-ref-261205-v0.3.24/source/out/main/index.js`（C014 转录件；来源仓库无许可文件＝未授予复制权，NONE，不标任何宽许可，授权掌握归业主）。转录落点 `plugins/dsh-engine/cases/upstream/stale-rules-ref/stale-rules.js`（文件头已注明来源仓库/版本/原文件行号与改动；改过的原文件不加文件头声明义务不适用——本件是转录新建件，头注照登记义务第 2 条写明）：FALLBACK_RULES 静态六条逐条复制（原 19037-19045 行，保留 sourceType/sourceSubtype/affectedSnapshots 字段名，每条追加 productRuleVersion:'local-1.0'）；getAffectedSnapshots 纯匹配算法照录（原 19098-19106 行），去掉其磁盘缓存（loadFromDisk/saveToDisk）、Proxy 包装与 syncStaleRulesFromServer 云同步——C014 明确云同步不接，只留纯函数零网络零时钟匹配；新增 derivedSnapshotOf/checkStale 纯函数（checkStale 按六条规则 source→derived 映射判输入变化是否影响该结果类；未知输入类型/未知产物类型/文书版本读面未接入一律返回未核，不重算不冒充）。其余落点均为 modify_existing（无新增第三方复制）：`plugins/dsh-engine/cases/nonlit.js`（counts 节＋/counts 路由）、`plugins/dsh-engine/cases/registry.js`（/analysis/stale 读面；/ai-requests/review 增可选 expectedRevision 冲突守卫；ai 台账 kind 白名单补 review_memo_start/classify_rows/refine）、`plugins/dsh-engine/cases/review-memo.js`（REVIEW_MEMO_FIELDS/assertAllowedFields/assertReviewMemoFields/mountReviewMemo 三工具骨架）、`plugins/dsh-engine/cases/index.js`（mountCouriers 后挂载一行）、`plugins/dsh-engine/cases/client/cases-client-source.js`（NonlitCounts/ProjectThreadsPanel/StaleMarkChip 三组件及接线）、`plugins/dsh-engine/docs/client/docs-client.js`（buildCaseNoteBody/saveAnswerToCaseNotes/CaseNoteDialog 与回答区入口按钮）。项目绑定（case_threads kind='project' 归属校验）与 /threads/bind|list|unbind|archive 已由 P13-W50 建好（d8b961f5），本包只做客户端消费，不重复注册路由。
## P13-W140  发布清单与插件隔离

A1232 的名单、链接拒绝和错误分类按卡独立实现。打包入口为 packaging/scripts/{b9x-repack,repack-lite}.mjs，共用 stage-plugins.mjs。保留现有 tools/stack-lock.json、probe-d1-stack-lock.mjs 与 verify-native-abi.mjs 的版本和 ABI 职责（K0578、U0058）。参考 https://github.com/npm/npm-packlist 与 https://github.com/isaacs/node-tar 的 files、默认排除及 tar 路径语义，调用本机 npm pack 和 npm 自带 tar，不拷入上游代码。ASAR 由构建工具 @electron/asar 4.3.2（MIT）执行。离线构建须在供给 npm 的缓存中具备下述锁定 tarball，未命中则停止，不走在线安装或执行安装脚本。

- knowledge/ks/node_modules 为现有随包原件，ks-vendor.json 从当前 103 个包的 package.json 提取包名和确版，按运行文件类型及版权文本取用，不替换上游权属。memory/upstream/MemOS 使用其原 package-lock.json 在隔离目录编译、重新离线安装生产闭包，保留模板及上游 Apache-2.0 LICENSE.txt；@memtensor/memos-local-plugin 2.0.16-beta.1 的 package.json 标 MIT，二者分别留档，不据此消除权属差异。内层许可分别随各包，不从外层 MIT 推断。
- schedule-links/vendor/@deepseek-ai/dsh-util-time 依赖 @js-temporal/polyfill 0.5.1（ISC）→ jsbi 4.3.2（Apache-2.0）、rrule 2.8.1（BSD-3-Clause）→ tslib 2.9.1（0BSD）。schedule-time-lock.json 由 npm install --package-lock-only --offline --ignore-scripts --no-audit --no-fund 按上述四件确版生成，resolved 指向 registry.npmjs.org，构建用 npm ci --offline --ignore-scripts，带入 LICENSE、LICENCE、LICENSE.txt。无额外第三方原件写入代码仓。
- docs、workspace、knowledge、memory 仅校正 files 清单，随包来源与许可仍按各原记录。legal-rules-cn-ref相关文件仅核出现位置与字节，历史限制不解除。真实分发权限、装机 ABI 与离线端到端须独立核验，不能由本节推断。

## P13-W158 导出防篡改清单与 Ed25519 签名、下载头 RFC5987 与外发包级净化（A0245 主项＋A0877/G033 并入＋K0355 verify；2026-12-22）

复制原件两件（按业主 2026-12-08 综合优化办，legal-sidecar-ref 算法母本＋workflow-schema-ref 原函数并入一套实现，不逐家堆砌）：

1. workflow-schema-ref `backend/src/lib/manifestSigning.ts`（AGPL-3.0，20261206_克隆锚 a2a5207，克隆在档 `产品/juscite线/1-关注/mike/20261206_克隆/workflow-schema-ref`）→ `plugins/dsh-engine/docs/upstream/manifest-signing.js`（去类型编译）：canonicalize（稳定 JSON 序列化，NaN/Infinity 具名拒绝）、digestManifestBody、sealManifest（域分隔载荷=CONTEXT+NUL+digest 原始字节）、PKCS#8 Ed25519 前缀信封逐段照搬。适配：①域分隔上下文串换本产品自有名 `juscite-docs-manifest-v1`；②公钥 ID 从 workflow-schema-ref 的 sha256 前 16 位改 legal-sidecar-ref catalog_signing.py:67 口径 `'ed25519:'+sha256(公钥)hex` 全长（legal-sidecar-ref 为 Apache-2.0 算法母本，仅算法口径引用未复制文件，其 upstream/legal-sidecar-ref-editor/SOURCE.md 已存）；③sealManifest 未配置密钥时 signature 显式 `'unsigned'` 字面标记（workflow-schema-ref 原 null——按本包施工单「未配置签名时 manifest 明确 {signature:'unsigned'}」合同改）；④新增 generateSigningSeed/loadSigningKey/initializeSigningKey({load,save})（keychain 读写回调注入，本文件零 IO；密钥形不对具名 signing_key_invalid 绝不静默退 unsigned）与 verifyManifest（独立可信公钥验证，workflow-schema-ref 无此函数、按 legal-sidecar-ref verify_catalog_signature 语义用 node:crypto 实现）。许可义务：upstream/workflow-schema-ref/ 目录已有 LICENSE.txt（workflow-schema-ref 根 LICENSE 全文副本）与 SOURCE.md（本次已补登本件）。
2. workspace-review-ref `backend/src/lib/storage.ts:149-172` 四个纯函数（AGPL-3.0，20261206_克隆在档）→ 就近并入 `plugins/dsh-engine/docs/index.js`（normalizeDownloadFilename/sanitizeDispositionFilename/encodeRFC5987/buildContentDisposition，export 函数）：适配①清洗名沿用现 safeExportName 产物、本四函数只做边界兜底；②ASCII 备用名与 filename* 同一清洗后名字（备用名把非 ASCII 折 '_'，原件引号内直接放原名对中文会落非 ASCII 进头）；③encodeRFC5987 补转义 '()*。workspace-review-ref 来源仓库许可（AGPL-3.0）已由业主掌握；本件为并入式少量函数复制，登记于此与 upstream/workspace-review-ref/SOURCE.md（已存在，本次补一行）。

modify_existing（无新增第三方复制）：`docs/export-manifest.js`（新建自有模块：workflow-schema-ref projects.export.ts buildProjectExportManifest 查询换现 documents/doc_versions/docx_changes 三表，memory 导出不搬；verification_scope 固定口径行）；`docs/docx.js`（save 归档快照行 content_sha256 写点 archiveContentDigest、ack 追加 decision 事件行、backfillContentDigest 服务方法与 /docx/digests/backfill 触发面）；`docs/index.js`（doc_versions content_sha256/migrated_at 列迁移、/export 头换 buildContentDisposition、createDocsService 第三可选参 {keychain} 与 exportWithManifest、/export-manifest 路由）；`docs/docx-metadata.js`（追加 cleanForExport 外发包级净化——按 P03-W09 主审集中令本文件不设文件头来源声明，登记落本节；实现为本文件既有 fflate+xmldom 字节面复用的自有代码）；`docs/index.js` 另挂 /docx/clean-export 路由、`workspace/index.js`（redactCaseDocx 写 outputs 前经业务通道调用 docs 的 /docx/clean-export——staging 按插件目录独立复制，跨插件相对 import 断链，故净化实现唯一真源留在 docs，workspace 侧按 DSH-REAL-01 取 cases/leads.js 同款 businessRequest 纯运输段，不复制净化业务）。


## P13-W171 legal-sidecar-ref 法源证据链：release 构建、签名信任库、能力清单与挑战回放（2026-12-23）

- 来源仓库：Eysn0130/legal-sidecar-ref @ `5990687918e7b017e40da00a2c258267bc41e7f5`（Apache-2.0；本地克隆 `竞品情报工作区/产品/juscite线/2-观察/legal-sidecar-ref/20261206_克隆/legal-sidecar-ref`）。
- 许可义务：原 `LICENSE`、`THIRD_PARTY_NOTICES.md`、`SOURCE.md` 随 `plugins/dsh-engine/legal/upstream/legal-sidecar-ref/` 保留，未改为 MIT。
- 逐字补拷 4 件（Apache-2.0）：
  - `plugins/dsh-engine/legal/upstream/legal-sidecar-ref/src/legal-sidecar-ref/catalog_signing.py`（SHA-256 `1a9689e4fdca2a764699e5c7fd5ca4511ccddb9330fbd33f9a4893143dc1492a`；对应 A0197）
  - `plugins/dsh-engine/legal/upstream/legal-sidecar-ref/src/legal-sidecar-ref/windows_acl.py`（SHA-256 `8ffd33c277a88fe50532bb8bcd50d13e1f103afbc8ec894d970eea7bb14b7b16`；Windows ACL 依赖）
  - `plugins/dsh-engine/legal/upstream/legal-sidecar-ref/src/legal-sidecar-ref/bounded_subprocess.py`（SHA-256 `430a4e13a7189452ba12f4f71cc17c5786b9517d6216dd01afcce16f705e557f`；`windows_acl.py` 依赖）
  - `plugins/dsh-engine/legal/upstream/legal-sidecar-ref/src/legal-sidecar-ref/subprocess_environment.py`（SHA-256 `e00f4adf776e854452c077e04baa84b61d59778ee2f7a24c36ceac9cd46b3b41`；`windows_acl.py` 依赖）
- 局部补丁 3 件（保留 Apache-2.0，文件头注明来源/版本/改法）：
  - `src/legal-sidecar-ref/authoritative_challenges.py`（A0257：禁止无 segment 出 `satisfied`；闭合同 7 类唯一性/duty 映射/result-reason-gap 不变式、可选快照重建、回执与 `expected_as_of` 校验）
  - `src/legal-sidecar-ref/search.py`（A0194/A0257：`evidence_capabilities` 补 `as_of > reviewed_on` → `unverified_metadata`；`replay_challenge_trace` 透传 `segment_lookup`/`search_result`/`expected_as_of`）
  - `src/legal-sidecar-ref/store.py`（A0255：`activate_release` 在切换 `ACTIVE` 前拒绝 `needs_ocr` 或空/哈希失配坏段）
- 接线修改：`plugins/dsh-engine/legal/legal-sidecar-ref-leaf.py`（新增 `verify-signature`/`capabilities`/`challenge-build`/`challenge-replay` 及 `--allow-needs-ocr`）、`plugins/dsh-engine/legal/legal-sidecar-ref.js`（新增四方法与五工具 `legal-sidecar-ref_build_release`/`legal-sidecar-ref_activate_release`/`legal-sidecar-ref_verify_signature`/`legal-sidecar-ref_capabilities`/`legal-sidecar-ref_challenge`，复用同一 service 实例）、`plugins/dsh-engine/legal/upstream/legal-sidecar-ref/SOURCE.md`、`probes/absorb-P13.suite.mjs`。
- 成员勘察注记：U0256/U0257/U0258/U0260/U0262 为范围与边界说明，未额外拷贝 `contracts/`、`tests/`、`docs/`、`adapters/obsidian/` 或 `__pycache__/.git/var`。
- 未验证边界：真实 Word/Electron/真模型/生产数据/官方发布私钥与线上信任根/法律准确性均 NOT_RUN 或 UNKNOWN。

## P12-W84 生成媒体（图/视频）与取证复核幂等归档（A0656 主项 / A0203 并入，2026-12-23）

1. **hermes媒体原模块-a58c96e**（`https://github.com/NousResearch/hermes-agent` @ `a58c96e7a24e5a5ef385c6d02932b6885c81e13d`，MIT；原 `LICENSE` 与 `SOURCE.json` 原样保留）：
   - 整目录复制 `agent/`、`plugins/image_gen/`、`plugins/video_gen/` 至 `plugins/dsh-engine/workspace/media-generation/upstream/`（保原相对 imports；未搬 `hermes_cli/` setup/discovery/Nous 订阅网关）；同步附 `SOURCE.md`。
   - 新建薄 Python 入口 `plugins/dsh-engine/workspace/media-generation/worker.py`：仅按明确 `(kind, provider)` 加载指定模块（不沿用原 `image_gen_registry.py` fallback），stdin 注入每 job 密钥不改宿主 `os.environ`，禁重定向与私网/内网下载阻断，下载失败标 `remote_url_only`。
   - 新建 `plugins/dsh-engine/workspace/media-generation.js`（复刻 `video.js` 原子 `job.json`/AbortController/重启 `interrupted`/close 全取消模式；出站走 `authorizeExternal` + `fetchExternal` `redirect: 'error'`；注册 `media_generate`/`media_status` 与 `/api/juscite-workspace/media-generation/*`；产物恒标 `kind: 'generated'` / `isEvidenceOriginal: false`）。
   - 成员原账所列 `expert-catalog-ref + image_generation_tool.py / video_generation_tool.py / hermes-media-studio` 线索照录；各 provider 实际在线账户调用均记 `NOT_RUN`。
2. **case-reasoning-ref**（`backend/app/api/local_forensics.py:104-144`，来源仓库无许可文件＝未授予复制权，**未复制原文件、不标 MIT**）：
   - 仅移植跨进程幂等归档事务语义至 `plugins/dsh-engine/cases/index.js`（`EvidenceStore.archiveEvidenceRun` / `reviewEvidenceRun`，SQLite `BEGIN IMMEDIATE` + `(case_id, run_id, derived_sha256)` 唯一索引，状态 `pending_review`，驳回后 `confirmed=false`）与 `plugins/dsh-engine/workspace/video.js`（`archiveToCase` + `/archive-to-case`）。
3. 宿主接线与客户端：`plugins/dsh-engine/workspace/index.js`（挂载 `registerMediaGeneration`）、`plugins/dsh-engine/workspace/package.json`（`files` 增 `media-generation.js`/`media-generation`）、`plugins/dsh-engine/workspace/client/video-client.js`（增「生成素材」页签与「归档为证据」按钮，经 `build-dsh-client.mjs` 重建 `client/index.js`）。

## P12-W09 合同归档材料全流程＋交割清单驱动（2026-12-23）

- 来源仓库（2 家，按业主 2026-12-08 综合优化办，不堆砌重复实现）：
  1. `legal-rules-cn-refHybridSystem`（`20261206_克隆`，MIT）：`backend/apps/contracts/services/archive/{checklist/service.py,learning_service.py,supervision_card_extractor.py,generation/pdf_utils.py,generation/products.py}` → 适配进 `plugins/dsh-engine/cases/archive.js`（新建）与 `packaging/assets-src/skills/legal_document_formatting/scripts/pdf_worker.py`（新增 `supervision_scan`/`a4_scale`/`combine` 三只读衍生子命令）。
  2. `legal-work-methods-ref`（commit `4a6c651889c97cc9140580363c73e0eb17379c2b`，Apache-2.0）：`corporate-legal/skills/closing-checklist/SKILL.md` → 复制适配至 `packaging/assets-src/skills/due_diligence/references/closing-checklist.md`（仅替换第 14 行宿主绝对路径），结构化交割区追加至 `plugins/dsh-engine/cases/contracts.js`（`mountClosingChecklist`/`upsertClosingItem`/`updateClosingItemStatus`/`computeClosingBlocking`）。
- 许可义务：`packaging/assets-src/skills/due_diligence/references/LICENSE.txt`（Apache-2.0）与 `SOURCE.md` 已同步登记；未改动 `THIRD-PARTY-NOTICES.md`。
- 其他修改：`plugins/dsh-engine/docs/evidence-export.js`（追加只读 `mountEvidenceExport`）、`plugins/dsh-engine/cases/index.js`（挂载 `mountClosingChecklist`/`mountArchive` 与 `pdfRun`）、`plugins/dsh-engine/cases/package.json`（`files` 加 `archive.js`）、`plugins/dsh-engine/cases/client/cases-client-source.js`（追加 `ArchivePanel`/`ClosingPanel`）及构建产物 `plugins/dsh-engine/cases/client/cases-client.js`、`probes/absorb-P12.suite.mjs`（末尾追加 `section('P12-W09', ...)`）。
- 边界与未验项：律师委托（retainer）归档与企业交易义务（A0022）分离；监督卡/A4/合订不删改原件；规则仅存 JSON 不 eval 不自动外发；余量提示非 CPM 关键路径算法；跨组 `docs/index.js` 未修改（沿施工单跨组建议留 P03 组合并时挂载一行）。真实 Electron/EXE 端到端与 `build:renderer` 整包构建 NOT_RUN。

## P14-W58 合同审查签核与和解闸：升级审批路由、双路径签核记录、和解接受闸与组合陈旧异常（A0095 主项＋A0270/A0703 并入差异；2026-12-23）

* A0095（升级审批路由）：取复制原件自 legal-work-methods-ref（commit 4a6c651889c97cc9140580363c73e0eb17379c2b / 20261206_克隆，Apache-2.0，不得标为 MIT）：commercial-legal/skills/escalation-flagger/SKILL.md → packaging/assets-src/skills/legal-work-methods-refwork-methods/references/escalation-flagger-source.md（原文逐字节复制）。产品代码落在 plugins/dsh-engine/cases/contract-reviews.js（
onlit_reviews 增列 escalations_json/signoffs_json/policy_revision；五步矩阵路由 
outeEscalationIssue、createEscalation、updateEscalationStatus、POST /reviews/escalations；缺失矩阵或阈值返回 escalation_matrix_incomplete/
eedsConfig:true 不编 GC 姓名；草稿不发送，缺凭据或断网保持 drafted）。
* A0270（signoff gate + 双路径签核）：**只引用文件**参照 ms-word-addin（Apache-2.0，零代码复制）：src/features/review/SignoffGate.tsx、src/api/approvals.ts、src/lib/governance.ts。产品代码落在 plugins/dsh-engine/cases/contract-reviews.js（createSignoff、erifySignoff、POST /reviews/signoffs、POST /reviews/signoffs/verify；自述恒标 ttested_unverified，403 保持拒绝不洗白，接通组织权限返回 verified role 才标 uthority_verified，原件升版标 stale:true/旧版本，无机构审批配置不阻断本地编辑与导出）及 plugins/dsh-engine/docs/docx-metadata.js（新增导出 SIGNOFF_NS/SIGNOFF_PART/SIGNOFF_AUTHORITY_STATUSES/signoffToXml/signoffFromXml/embedSignoffMeta/
eadSignoffMeta，按主审集中令不设文件头来源声明；复用既有 flate 字节流面，明文标 ttested_unverified 且 isIdentityRoot:false）。
* A0703（和解接受闸与组合陈旧异常）及 A1086 资产面：取复制原件自 legal-work-methods-ref（Apache-2.0，同目录保留 LICENSE.txt）：litigation-legal/skills/matter-update/SKILL.md → 
eferences/matter-update-source.md、litigation-legal/skills/portfolio-status/SKILL.md → 
eferences/portfolio-status-source.md、litigation-legal/matters/_log.yaml → 
eferences/portfolio-log-source.yaml（静态模板不执行）、employment-legal/skills/termination-review/SKILL.md → 
eferences/termination-review-source.md、employment-legal/CLAUDE.md → 
eferences/employment-practice-CLAUDE.md。产品代码落在 plugins/dsh-engine/cases/nonlit.js（
onlit_projects 增列 settlement_offers_json/settlement_acceptances_json/stale_flag/stale_since/last_update_reason/matter_history_json；mountNonlit 暴露 ccess；新增 POST /matters/offer、/matters/acceptance、/matters/stale；记 offer 不自动结案，非律师接受触发一页摘要授权闸，30 天未更新标 stale 清除后历史保留 stale_since）。
* 客户端面：plugins/dsh-engine/cases/client/cases-client-source.js 追加导出 ReviewSignoffPanel、MatterGatePanel，经 packaging/scripts/build-dsh-client.mjs 重建 cases-client.js（React 保持宿主 external，单 factory）。
* 技能入口：packaging/assets-src/skills/legal-work-methods-refwork-methods/SKILL.md 与 SOURCE.md 同步追加来源、组合章节与法域边界声明（不默认执行 DSAR 或美国特权流程）。


## P12-W85 托管房间审校讨论（多角度/点名/轮数/收束，真实 thread 承载）（A1041；2026-12-23）

* A1041（托管房间 hosted_rooms）：取复制原件自 hermes-selected（expert-catalog-ref 20261206_补源码/hermes-selected/，MIT）：gateway/hosted_room*.py 共 20 个模块与根 LICENSE 原样复制至 plugins/dsh-engine/workspace/group-discussion/upstream/（附 SOURCE.md）。hosted_room_peer.py（跨安装 HMAC grants）与 hosted_room_replicas.py（跨网关 takeover / uthority_epoch）仅原样保留，单机不启用、不执行。
* 产品适配：plugins/dsh-engine/workspace/group-discussion.js 1:1 移植 hosted_room_discussion.py 纯规划/校验/收束/水位/发布语义（alidateRoster/isPassText/
esolveMentions/deriveMemberWatermarks/
elabelControlFrames/uildPrompt/planNextTask/
econstructTaskPlan/planPublication）与 gent/prompt_builder.py 的 11 条 CONTROL_FRAME_OPENERS；持久化落 workspace 自有 SQLite（discussions/discussion_tasks/discussion_events/discussion_checkpoints/discussion_opinions）；接线 workspace/index.js（默认 config.groupDiscussion !== true 零定时器/零后台负载）与 workspace/client/workspace-client.js（GroupDiscussionPanel）。

## P12-W13 收件箱与批量入卷（邮件四源＋观察目录＋多案拆分＋入函出函）（2026-12-23）

- **legal-rules-cn-refHybridSystem（MIT）**：复制 `backend/apps/message_hub/services/imap/imap_fetcher.py` → `plugins/dsh-engine/workspace/upstream/legal-rules-cn-ref/imap.py`，保留 `ImapFetcher`/`fetch_new_messages`/MIME 头解码/正文提取/附件提取/主机候选/发件人过滤，移除 Django ORM/storage 依赖，补 `UIDVALIDITY` 游标重置检测、`textPreview`（≤2000 字）与 `bodyTextFull` 全文分离、离线 `.eml` 目录拉取辅助与 `main()` stdin/stdout JSON 薄入口。许可全文副本见 `plugins/dsh-engine/workspace/upstream/legal-rules-cn-ref/LICENSE.txt`。
- **case-board（PolyForm-Noncommercial-1.0.0）**：移植 `src-tauri/src/ingest/case_split.rs` 的 `strip_num_prefix`/`collect_cases`/`plan_folder` 与四词表纯函数至 `plugins/dsh-engine/workspace/intake-inbox.js`（`stripNumPrefix`/`collectCases`/`planFolderSplit`），修「五分类误拆五案」过拆，增权限失败具名与重复导入保留原 ID 保护。许可全文见 `plugins/dsh-engine/workspace/LICENSE-case-collab-ref.txt` 与 `NOTICE-case-collab-ref.txt`（非商业许可条款照记，对外发布前由业主掌握，不得标为 MIT）。
- **dunning-billing-ref-org（AGPL-3.0）**：仅参考设计语义（未复制源码）——`DocumentObserver.observe` 双 `stat` 稳定判据与 `BulkSaveEntryProcessor` pre/save/post 三段顺序。
- **自有接线修改**：`workspace/intake-inbox.js`（含 U0168 入函/出函/反函/交接摘要本机扩展）、`workspace/intake.js`（追加 6 条 `/inbox*` 路由与 `intake_source` 附表）、`workspace/material-jobs.js`（追加 `recordExternalJob` 支持 `inbox-scan`/`inbox-batch`）、`workspace/index.js`、`workspace/package.json`、`workspace/client/workspace-client.js`（追加 `InboxPage` 与 `workspace-inbox` 页签并重建 `client/index.js`）、`docs/index.js`（`external_key` 幂等建文书）、`cases/index.js`（`createDraftCaseWithLinks` 单事务建草稿案关联，零 `delete_case`）、`probes/absorb-P12.suite.mjs`。
- 未验证边界：真实远程 IMAP/TLS 邮箱连接、法院在线庭审适配器（未接入，明确报 `provider_unavailable`）、真实 Electron/EXE 端到端 UI 打开与启停核验、完整 P12 整组回归均 NOT_RUN。

## P14-W59 团队 LAN 接力：mDNS gossip 快照同步与团队编辑备注接力（A0561 主项 / A0494 并入，2026-12-23）

- 来源仓库：`leo123-tto/case-board` @ `231b281ae50d01828acc7bc07cee4f50664584f9`（本地克隆 `竞品情报工作区/产品/juscite线/2-观察/case-collab-ref/20261206_克隆/case-board`）。
- 许可：**PolyForm-Noncommercial-1.0.0**（非商业许可；用于经营性产品须另获书面商业授权）。Required Notice：`Copyright © 2026 江苏case-collab-ref(无锡)律师事务所 · case-collab-ref (https://lawtools.top)`。原 `LICENSE.txt`、`NOTICE`、`Cargo.lock` 随 `plugins/dsh-engine/cases/upstream/case-collab-ref-team/` 原样保留，**不得标为 MIT**。
- 复制并适配（Tauri 入口已剥离，改薄 trait 与 stdio/JSONL 入口）：
  - `plugins/dsh-engine/cases/upstream/case-collab-ref-team/src/mod.rs` ← `src-tauri/src/team/mod.rs`
  - `plugins/dsh-engine/cases/upstream/case-collab-ref-team/src/store.rs` ← `src-tauri/src/team/store.rs`（新增 `load_exchange_edits`，移除 `crate::db::cases` 耦合）
  - `plugins/dsh-engine/cases/upstream/case-collab-ref-team/src/net.rs` ← `src-tauri/src/team/net.rs`（移除 `crate::settings`/`crate::dlog!`，合并失败改回 HTTP 500 `partial:true`，非 roster 快照拒绝，配对码先轮换再回 200）
  - 新增 `Cargo.toml`、`src/lib.rs`、`src/main.rs`、`SOURCE.md`
- 宿主适配器（自写，非复制原件）：`plugins/dsh-engine/cases/team.js`（管理可选 Rust helper 子进程及无二进制时的本地回环 HTTP HMAC 中继、`cases.db` 六张附属表、事务级 `own_seq`/冲突保留、6 条 `/team/*` 路由）、`plugins/dsh-engine/cases/index.js`、`plugins/dsh-engine/cases/package.json`、`plugins/dsh-engine/cases/client/cases-client-source.js`（`TeamPanel`，重建 `cases-client.js`）、`probes/absorb-P14.suite.mjs`。
- 未验证边界：本环境无 `cargo`/`rustc`，Rust helper 二进制构建、真实 mDNS 多机网络、Windows 防火墙、真实 Electron/EXE 端到端 UI 打开/启停均为 `NOT_RUN`。

## P14-W50 三云盘导入与 Google Drive/Workspace 协作

- 角色与成员：A0571（主项）、A0558（并入差异）、C111（并入差异）；共享组 P14，拥有者 workspace。
- 来源与许可（按各自实际许可登记，不得把 AGPL-3.0 改成 MIT）：
  - **org-lifecycle-ref**（**AGPL-3.0**；`2-观察/org-lifecycle-ref/20261206_克隆`）：`lib/org-lifecycle-ref_doc/cloud_import/{providers.ex,clouds_auth.ex,providers/google_drive.ex,providers/dropbox.ex,providers/onedrive.ex}` 及 `lib/org-lifecycle-ref_doc_web/router.ex:588-637` → 转写改造为 `plugins/dsh-engine/workspace/cloud-drives.js`（修 Google 空查询前导 `and`/单引号转义/不硬排除表格演示；保 Dropbox `has_more`/`cursor`；改 OneDrive 为 Graph `value`/`@odata.nextLink`；实现三家 OAuth 一次性 state/PKCE/保旧 refresh_token/容忍缺 `refresh_token_expires_in`；Dropbox 无上传实现，如实标注仅导入）。
  - **docassemble**（**MIT**；`2-观察/docassemble/20261206_克隆`）：`docassemble/docassemble_webapp/docassemble/webapp/tasks/tasks.py`（`sync_with_google_drive`、`sync_with_onedrive`、`onedrive_upload`）→ 改造为 `plugins/dsh-engine/workspace/cloud-drive-worker.py`（去 Flask/Redis/Celery/SavedFile；stdin JSON 输入、凭据仅内存不落盘、JSON-lines 逐文件 summary；保 OneDrive 分块 `Content-Range`/202/200-201 与断点续传；双改按 `conflict_policy` 处理不静默覆盖，删除走 `.recycle/`）。
  - **mike**（**MIT**；`1-关注/mike/20261206_克隆`）：`backend/src/lib/integrations/{googleWorkspaceAuth.ts,googleWorkspace.ts,googleWorkspaceApi.ts,googleDrive.ts,googleDriveWrites.ts}`（参考 `backend/src/modules/user/user.routes.ts:848-1115`）→ 改造为 `plugins/dsh-engine/workspace/google-workspace.js`（存 `cloud-drives.sqlite`，AES-256-GCM 密钥经 `ctx.keychain`；`GET /oauth2/callback` 仅收一次性回调码，换令牌需已鉴权 `finishOAuth`；模型面收敛为单工具多动作 `google_workspace`；8 项 Drive 写带 `If-Match`/version 校验，PDF/Word/Sheets/Slides 回写报 `unsupported`；Gmail 20+1/Drive 60k 报实际覆盖；写超时仅 `uncertain` 不自动重发）。
- 本包改动文件：
  - 新增：`plugins/dsh-engine/workspace/cloud-drive-worker.py`、`plugins/dsh-engine/workspace/cloud-drives.js`、`plugins/dsh-engine/workspace/google-workspace.js`、`plugins/dsh-engine/workspace/client/cloud-drives.js`
  - 修改：`runtime/src/server/http-server.ts`（`shareDelegateFor` 与调用增精确 `GET /oauth2/callback`）、`plugins/dsh-engine/workspace/assets/integrations.json`（增量加 `dropbox`/`onedrive`，9→11）、`plugins/dsh-engine/workspace/team-access.js`（`disableAccount` 与 owner 降权触发 `withdraw-cloud`）、`plugins/dsh-engine/workspace/sharing.js`（精确 `/oauth2/callback` 分派）、`plugins/dsh-engine/workspace/index.js`、`plugins/dsh-engine/workspace/package.json`、`plugins/dsh-engine/workspace/client/integrations-client.js`、`packaging/assets-src/skills/legal_document_formatting/requirements.txt`（追加 3 行精确 pin）
  - 生成物：`plugins/dsh-engine/workspace/client/index.js`（经 `build-dsh-client.mjs` 构建，React external）
  - 探针：`probes/absorb-P14.suite.mjs`（更新 P14-W07 目录 9→11 增量断言 + 追加 P14-W50 段）


## P12-W88 Agent 文件改动留痕与工具卡呈现（change_runs＋真实 presentation 映射）（U0198 主项＋K0316 并入差异；2026-12-23）

* U0198（automation occurrence 生命周期与真实 presentation 映射）：原样复制自 research-tools-ref（20261206_克隆/research-tools-ref，**AGPL-3.0**，不得标为 MIT）：pps/buddy/service/src/changes/{captureChangeFile.ts,changeFileContent.ts}（附根 LICENSE.txt）至 plugins/dsh-engine/workspace/upstream/research-tools-ref/apps/buddy/service/src/changes/。
* 产品改动：plugins/dsh-engine/workspace/changes.js 增 change_runs/change_file_versions 表、createRun/getRun/listRuns/	ransitionRun（仅本机准备/提醒动作，取消后禁止续跑，冻结 inputReference）、knownPaths 白名单拒外、writeFileVersioned/
eadFileBytes（K0316 双窗 revision CAS 冲突拒覆盖 + 二进制字节直存直读）及 /changes/runs、/changes/run/cancel；
untime/src/tools/pi-tool-catalog.ts 新增 extractToolPresentation 透传 details/presentation；
untime/src/delegate/pi-delegate.ts 	ool_execution_end 透传 	oolKind/ilePath（不改消息槽位分支）；shell-source/src/renderer/src/agent/juscite-mapper.ts 修正 
ead_file → tool_call 且路径本身不证明修改；plugins/dsh-engine/workspace/client/workspace-client.js 追加 ChangeRunsCard 与 workspace-change-runs 槽位。

## P12-W82 ACP 对外协议服务器（stdio 薄桥到现 thread/turn）（A1046，2026-12-23）

- **@deepseek-ai/dsh-acp `0.2.2-rc.5`（MIT，`Copyright (c) 2026 DeepSeek`）**：
  - `plugins/dsh-engine/workspace/acp/LICENSE.txt`（原样保留 MIT `LICENSE`）与 `SOURCE.md`。
  - `plugins/dsh-engine/workspace/acp/content.mjs` ← `src/content.ts`：保留 canonical RFC 4648 base64 图片校验与 MIME 白名单，图片先经 `POST /v1/attachments` 登记得引用再随 turn 传递（不 base64 直塞 prompt）；`audio`/`resource`/`mcp_mount` 具名拒绝。
  - `plugins/dsh-engine/workspace/acp/stdio.mjs` ← `src/index.ts`、`src/session.ts`、`src/codec.ts`、`src/updates.ts`：剥离 Cordis/AgentLoop 宿主注入，改薄 HTTP/SSE 桥接到现 runtime `/v1/threads`、`/v1/attachments`、`/v1/threads/:id/turns`、`/v1/threads/:id/events`、`interrupt`（`user-stop`）、`/v1/approvals/:id`；`stdout` 仅 JSON-RPC 2.0 NDJSON，诊断仅 `stderr`；默认关闭零监听端口。
- **hermes-acp-a58c96e（无许可文件）**：仅作行为差异参照（拒绝将 `allow_session` 伪装为永久授权、未知 session 具名 `unknown` 不新建），**未复制任何文件**。
- **接线修改**：`plugins/dsh-engine/workspace/package.json`（`optionalDependencies` 声明 `@agentclientprotocol/sdk@1.4.0`，因离线宿主闭包拒未安装 `dependencies`；`files` 加 `acp`）、`plugins/dsh-engine/workspace/README.md`（加「ACP 对外协议（默认关闭）」节）、`probes/absorb-P12.suite.mjs`（末尾追加 `section('P12-W82', ...)`）。
- 未验证边界：离线环境未联网安装外部 `@agentclientprotocol/sdk@1.4.0`（`stdio.mjs` 运行时自动探测，离线走内置等价 JSON-RPC 2.0 NDJSON stdio 适配并向 `stderr` 报 `sdkLoaded=false`）；真实外部 IDE ACP 客户端与真实大模型端到端回合 NOT_RUN。

## P14-W70 技能小口：工作流 email 分享 ACL、后果动作闸接线、pack 方法资产导入

- 角色与成员：A0043（主项）、A1086（并入差异）、U0100（并入差异）；共享组 P14，拥有者 skills。
- 来源与许可：
  - **mike**（MIT；`1-关注/mike/20261206_克隆/mike`）：`backend/src/modules/workflows/{workflows.access.ts,workflows.sharing.ts}` → 转写为 `plugins/dsh-engine/skills/sharing.js`（保 `resolveWorkflowAccess`、email trim+lowercase、重复 upsert 更新 `allow_edit`、owner/reader/editor/`is_system` 四条原权限；在线 `allow_edit` 明确报 `shared_delivery_unavailable`；参考线索 `workspace-review-ref backend/src/routes/workflows.ts:269` 照记）。
  - **mike-workflows**（MIT；`1-关注/mike/20261206_克隆/mike-workflows`）：`assistant-workflows/` 6 份 + `tabular-review-workflows/` 4 份（实际共 10 份 `pack.yaml`）导入 `packaging/assets-src/skills/packs/{assistant-workflows,tabular-review-workflows}/`，附仓库根 `LICENSE.txt` 与 `SOURCE.md`；每份 `pack.yaml` 顶部加 `# source:` 注释，未复制 pack 执行器。
  - **legal-work-methods-ref**（Apache-2.0；`1-关注/legal-work-methods-ref/20261206_克隆/legal-work-methods-ref`）：`employment-legal/skills/termination-review/SKILL.md`（资产三件已由 `P14-W58` 建）→ `plugins/dsh-engine/flow/index.js` 接线 `evaluateTerminationReviewGate` 与 `termination_review_gate` 工具（挂接真实 `exec` 上下文，资料不足只待核简报，`role=律师` 不将未核法条变 clear，无指令不发送/不自动解除/立案/OA/发函）。
- 本包改动文件：
  - 新增：`plugins/dsh-engine/skills/sharing.js`、`packaging/assets-src/skills/packs/{assistant-workflows,tabular-review-workflows}/**`（10 份 pack + `LICENSE.txt` + `SOURCE.md`）
  - 修改：`plugins/dsh-engine/skills/index.js`、`plugins/dsh-engine/skills/package.json`、`plugins/dsh-engine/skills/client-source.js`、`plugins/dsh-engine/flow/index.js`、`probes/absorb-P14.suite.mjs`
  - 生成物：`plugins/dsh-engine/skills/client.js`（经 `build-dsh-client.mjs` 构建，React external）

## P12-W21 文书标注标签体系、智能标签、文件夹树、命名模板、自动打标与语料维护（2026-12-23）

- **OpenContracts（MIT）**：语义移植并适配至 `docs/annotations.js`（四类型 `AnnotationLabel`/`LabelSet` 默认唯一/停用保历史、`searchOrCreateLabel` 先候选后显式点击创建、`createDocumentIndex` 父下标/自环/循环检查与 `exact_string` 多命中 `index_anchor_ambiguous`）与 `docs/index.js`（文件夹树 CRUD、环/跨库伪父拒绝、批移单事务全回滚、删夹两模式不删原件）。许可全文见 `plugins/dsh-engine/docs/upstream/opencontracts/LICENSE.txt`。
- **dunning-billing-ref-org（AGPL-3.0）**：仅参考设计语义（未复制源码）——`FileNameGenerator`/`DocumentNameTemplate`（`docs/naming.js`，明确大小写日期 token、保扩展名、单事务唯一默认、穿越/保留名拒绝、重名 conflict）与 `ArchiveFileService.applyAutomatedDocumentTags`/`DocumentTagRule`（`docs/tag-rules.js`，四比较、AND/OR、`stopOnMatch`/`markFavorite`、结构化数组保逗号、未 OCR `not_evaluated`、人工标签不推翻）。
- **自有接线与 UI**：`docs/actions.js`（追加 `createDocActionsService` 摘要/描述/目录候选批动作与取消保已成）、`docs/index.js`（挂五组路由与 `document_label_search_or_create` 工具，零新 DB 文件）、`docs/package.json`（`files` 增 `naming.js`/`tag-rules.js`）、`docs/client/docs-client.js`（追加五组渲染函数并重建 `docs/client/index.js`）、`workspace/client/workspace-client.js`（intake 命名环节调用 `docs/naming/render` 并在批量入口展示缺失/冲突预览）、`probes/absorb-P12.suite.mjs`。
- 未验证边界：真实 LLM 摘要质量评估、真实 Electron/EXE 界面打开与启停核验、历史 9-slot concat / TSX CSS 挂载卸载夹具、完整 P12 整组回归均 NOT_RUN。


## P14-W53 设备接入：局域网配对（移动端）与个人多设备同步（A0555 主项＋A0495 并入差异；2026-12-23）

* A0495（设备同步，个人多设备）：取复制原件自 case-collab-ref（20261206_克隆/case-board，**PolyForm-Noncommercial-1.0.0**，不得标为 MIT）：src-tauri/src/device_sync/{mod.rs,net.rs,source.rs,store.rs,workspace.rs} 与根 LICENSE 逐字节复制至 plugins/dsh-engine/workspace/upstream/case-collab-ref-device-sync/（附 SOURCE.md）。按 2026-12-14 主审改口，同目录新增独立编写的 Node 26 隐藏子进程 worker.mjs（标准 HChaCha20 + Node 26 内置 chacha20-poly1305 实现真实 XChaCha20-Poly1305 AEAD，零外部依赖；JSON-lines 协议；完整实现四处主力/副约束、2MiB 分块续传与 .part 截断恢复、SHA-256 校验、同名异内容保留、冲突 packet 与墓碑遇编辑保编辑、DTO 路径/密钥剔除）及协调服务 plugins/dsh-engine/workspace/device-sync.js。
* A0555（局域网设备配对，移动端）：**只引用文件**参照 R5-defense-ref-受控会话/openapi.json（无许可文件，零代码复制）。实现落在 plugins/dsh-engine/workspace/devices.js（原子单用配对码 CAS、SHA-256 哈希令牌、零 runtime bearer 泄露、显式启用仅监听 127.0.0.1:0 只读回环页、撤销立即失效）。
* 接线：plugins/dsh-engine/workspace/webhooks.js 单处发前 isAutomationOwner() 复核；plugins/dsh-engine/workspace/index.js、package.json、client/workspace-client.js 与重建产物 client/index.js。

## P12-W81 QQ 渠道＋元宝渠道（独立 SDK/原 adapter 接 A1302 共用宿主）（A1048/A1049，2026-12-23）

- **tencent-connect/qqbot-agent-sdk @ `6163b5dc979a2f12379b1916805009075008c3c3`（MIT）**：
  - 整目录原样复制 `src/qqbot_agent_sdk/` + `tests/` + `LICENSE` + `SOURCE.json` → `plugins/dsh-engine/workspace/channels/upstream/qqbot_agent_sdk/`（附 `SOURCE.md`）。
  - 新建薄装配 `plugins/dsh-engine/workspace/channels/qqbot.py`（`create_qq_account` / `QqAccount` / `ApprovalTicketStore` / `chunk_text` / JSON-lines `main()`）：按账号隔离 `WSSessionStore` 与 `inbox_seen.json`、`(account_id, message_id)` 幂等去重、顺序分块且超时标 `unknown` 不透明重发、按钮一次性绑定核验。
- **hermes-labs-plugins @ `9ab596a4bf468598147b2545653811f64414abce` `yuanbao/`（MIT）**：
  - 整目录原样复制 → `plugins/dsh-engine/workspace/channels/upstream/yuanbao/`（附 `SOURCE.md`）。
  - 新建薄装配 `plugins/dsh-engine/workspace/channels/yuanbao.py`（`create_yuanbao_account` / `YuanbaoAccount` / JSON-lines `main()`）：每账号独立状态与 token 缓存目录（避开单例混用）、`next_offset`/`is_complete` 多页成员查询（失败/卡offset 标 `partial`/`failed`）、`send_ack.ack_from_response` 双重判定、移除静默裁剪、逐件 `partial`、空贴纸拒发、群消息零自动私聊。
  - 新建 `plugins/dsh-engine/workspace/channels/yuanbao-tools.js`（`registerYuanbaoTools`）：`defineTool` 登记五工具（`yb_query_group_info`/`yb_query_group_members`/`yb_search_sticker`/`yb_send_dm`/`yb_send_sticker`），写工具 `on-request` 且严格绑定 `exec.threadId` 授权目标。
- **接线修改**：`plugins/dsh-engine/workspace/channels/worker.js`、`channels.js`、`index.js`、`package.json`（Python 依赖不进 npm `dependencies`）、`client/channel-install.js`（重建 `client/index.js`）、`probes/absorb-P12.suite.mjs`。
- 未验证边界：真实 QQ 开放平台扫码/机器人账号、真实腾讯元宝「派」账号/在线 WS/COS 上传、真机 Electron/EXE UI 打开与启停禁用均 NOT_RUN。

## P14-W06 外部身份接入：多提供方 SSO、社交登录与资源 OTP 免密（A0519 / G016 / A0453 / C085，2026-12-23）

- **docassemble（MIT，`Copyright (c) 2015-2026 Jonathan Pyle`）**：
  - 原仓库许可全文原样保留：`plugins/dsh-engine/workspace/upstream/docassemble-auth/LICENSE.txt`。
  - `plugins/dsh-engine/workspace/sso.js` ← 转写自 `docassemble_webapp/docassemble/webapp/auth/{oauth.py,helpers.py,google.py,facebook.py,azure.py,auth0.py,authentik.py,keycloak.py,zitadel.py,miniorange.py,views.py}`：保留 8 家提供方参数与用户映射语义，改写为 Node.js ESM + `node:sqlite` + 全局 `fetch`（不移植 Flask/Redis/账户站）；Facebook Graph v3.0 与 Azure v1.0 旧端点不硬编码为默认；补齐 PKCE S256、state 摘要与一次性原子消费、Google ID token 验签（RS256/ES256 + `aud`/`iss`/`exp`）、禁任意 `userinfoUrl`、禁未验证邮箱自动合并、外部组织/角色声明不提权、仅签发窄资源会话、禁用 principal 即失效与重启清扫 `sso_states`。
  - `plugins/dsh-engine/workspace/resource-otp.js` ← 转写自 `docassemble_webapp/docassemble/webapp/phonelogin/views.py`（两步请求/验证流程），复用 P14-W01 `access.js` 的 `issueOtpChallenge`/`verifyOtpChallenge`（6 位随机码、SHA-256 摘要、10 分钟过期、60 秒重发限制、错误 5 次作废、一次消费），限定 `['questionnaire', 'signing']` 窄资源会话，发码失败不建联系人，URL/日志/响应不含明码。
- **legal-rules-cn-refHybridSystem social_auth（MIT）**：微信（`appid`/`secret`/`unionid|openid`）与飞书（`app_id`/`app_secret`/`data.union_id|open_id`）可选提供方契约及短时一次性完成码语义并入同一 `sso.js`，修正读删非原子问题为 SQLite `BEGIN IMMEDIATE` 条件 `UPDATE` 原子消费。
- **acl-matrix-ref（行为参照）**：Google 配置开关与禁止不同邮箱自动链接语义并入唯一 `google` 条目，不重复实现。
- **C085（负向）**：未接入厂商 OIDC/云账号/积分/激活/远程技能市场。
- **接线修改**：`plugins/dsh-engine/workspace/index.js`（装配 `ssoService` 与 `resourceOtp`）、`plugins/dsh-engine/workspace/sharing.js`（`share-public` 精确分派，共享关闭仍 404）、`runtime/src/server/http-server.ts`（`shareDelegateFor` 追加 `/sso/authorize`、`/sso/callback`、`/otp/request`、`/otp/verify` 4 条精确公开路径；注：实际 `shareDelegateFor` 位于 `http-server.ts` 而非 `serve-entry.ts`）、`plugins/dsh-engine/workspace/package.json`、`plugins/dsh-engine/workspace/client/workspace-client.js`（追加 `ExternalIdentityPanel` 与 `ResourceOtpPanel` 并重建 `client/index.js`）、`probes/absorb-P14.suite.mjs`。
- 未验证边界：真实 8 家 OAuth/OIDC 与微信/飞书生产账号端到端、真实邮件/短信网关投递、Electron 桌面端 UI 实机操作均为 `NOT_RUN`。

## P08-W03 外部日历连接与增量同步（CalDAV/Google/本地/ICS 订阅/飞书）

- 角色与成员：A0566（主项）、A0430、A0492、A0537、G040（并入差异）；共享组 P08，拥有者 schedule-links。
- 来源与许可（按 #60 业主令 01:19 直接使用并如实登记，不得把非商业/AGPL 改标 MIT）：
  - **case-board**（**PolyForm-Noncommercial-1.0.0**；`2-观察/case-collab-ref/20261206_克隆/case-board`）：`src-tauri/src/feishu.rs`（`lark_cli_api`/`fetch_calendar_events`/`clean_event_summary`/`find_case_local_path`）与 `src-tauri/src/feishu_reminder.rs`（`build_message`/`parse_feishu_response`/`validate_feishu_webhook_target`/`should_send`）→ 转写改造为 `plugins/dsh-engine/schedule-links/feishu.js`（不强制 `LARK_CLI_NO_PROXY=1`、保完整时刻/时区/`allDay`/`remoteID`、案件池分页读全量返回所有候选、禁自动导入越界或不存在路径、按 `caseId` 分组、排除无明示日的 `YYYY-MM`、CLI 超时杀进程记 `unknown`、webhook 脱敏且凭据入 keychain）。
  - **legal-rules-cn-refHybridSystem**（MIT/含 2026-11-29 附加声明注记；`reminders/api/calendar_feed_api.py`）：语义转写为 `plugins/dsh-engine/schedule-links/board.js` 的 `calendar_feed_tokens` 表与签发/重签/撤销/内容 4 路由（`GET /calendar-feed/content` 经 `runtime/src/server/http-server.ts` 精确无 Bearer 委托校验）。
  - **dunning-billing-ref-org**（AGPL-3.0；`CalendarService.java:957-995`）：仅参考 `knownVersion`/`unchanged`/`truncated` 契约语义，落到 `board.js` 的 `schedule_meta` `calendar_version` 持久游标、`audit_events` version 快照与 `GET /calendar/delta`。
  - **mike**（MIT；`googleWorkspaceApi.ts`）：沿用 `P14-W50` 已建 `plugins/dsh-engine/workspace/google-workspace.js`，本包在 `calendar.js` 扩 `google` 与 `feishu-cli` 连接类型及预览计划摘要（不存 token）。
- 本包改动文件：
  - 新增：`plugins/dsh-engine/schedule-links/feishu.js`、`shell-source/src/main/local-calendar.ts`
  - 修改：`plugins/dsh-engine/schedule-links/{board.js,calendar.js,package.json,client/schedule-client-source.js}`、`runtime/src/server/http-server.ts`、`shell-source/src/{shared/channels.ts,preload/index.ts,main/ipc.ts}`、`probes/absorb-P08.suite.mjs`
  - 生成物：`plugins/dsh-engine/schedule-links/client/schedule-client.js`（经 `build-dsh-client.mjs` 构建，React external）

## P12-W18 律师与律所档案：多档案/默认我方、访谈式惯例与首次配置、非律师角色路由、AI 协作防泄密指导（A0440 / A0427 / A1084 / A1087 / A0676，2026-12-23）

- **case-collab-ref（PolyForm-Noncommercial-1.0.0；按 #60 业主令直接使用，未改标 MIT）**：
  - 参照 `src/components/LawyerProfilesCard.tsx` 与 `migrations/0030_lawyer_profiles.sql` 多档案列表/增改删/设默认语义，扩展 `plugins/dsh-engine/workspace/profile.js`（原地迁移旧单档 JSON、CAS `expectedRevision` 冲突 409、引用档案软停用、无效 ID 设默认不清原默认、`conventions`/`interviewDraft`/`roleRouting`）与 `plugins/dsh-engine/workspace/client/workspace-client.js`（`MultiProfileCard`）、`plugins/dsh-engine/cases/client/cases-client-source.js`（立案/编辑署名选择器，不改 `party`/`opponent`/`our_role` 或账号 `principal`）。
- **mike-workflows（MIT，`Copyright (c) 2026 Mike`）**：
  - `packaging/assets-src/skills/practice-profile-setup/LICENSE.txt`（原样保留 MIT 全文）与 `SOURCE.md`。
  - `packaging/assets-src/skills/practice-profile-setup/SKILL.md` ← `assistant-workflows/finnish-law-pack/practice-profile-setup/SKILL.md`（保留访谈结构与四项原则原文，仅将保存入口适配为 Juscite docs 版本文档 + `workspace/profile.js` 的 `documentId`/`revision`）。
- **legal-work-methods-ref（Apache-2.0）**：
  - `packaging/assets-src/skills/legal-work-methods-refwork-methods/references/upstream/commercial-legal/skills/cold-start-interview/SKILL.source.md` ← 逐字节复制 `commercial-legal/skills/cold-start-interview/SKILL.md`，同目录原样保留 Apache-2.0 `LICENSE.txt` 与 `SOURCE.md`。
  - `packaging/assets-src/skills/legal-work-methods-refwork-methods/SKILL.md`（追加首次配置与非律师角色路由两行）、`references/skill-installer-source.md` 与 `references/builder-practice-CLAUDE.md`（末尾各追加 `## 本司接法`）。
- **LegalTech CC v1.4.1（内部已吸收资产）**：
  - `packaging/assets-src/anonymizer-runtime/python/lcc/contract_app_ui.py`（仅改规则按钮后 `<details>` 帮助块，保留四步指导与可复制提示词，工具名改为 Juscite，明示「改完规则在 Juscite 的规则页点应用，不要手工覆盖规则文件」「只共享规则和虚构样本」「不新增每轮确认弹窗」「试改失败可按清单备份恢复旧版」）。
  - `plugins/dsh-engine/workspace/privacy-rules.js`（新增 `getRulesCollaborationHelp` 与 `createPrivacyRulesOwner().getCollaborationHelp()`）。
- **红线说明**：零读写、零执行私人仓 `legal-cn-anonymizer`。
- 未验证边界：真实 Electron/EXE 桌面端 UI 实机操作、真实 `onAskAgent` 模型访谈回合、`rules apply` 外部引擎 CLI 端到端与历史 `workspace/video` 9-slot 隔离副本均标记为 `NOT_RUN`。

## P14-W03 协作权限矩阵：文书角色动作锁、继承授权、行级过滤与成员名册（A0433 主项 / A0040 / A0124 / A0563 并入）（2026-12-23）

- **acl-matrix-ref（AGPL-3.0）**：提交 `fdb81bc0e66b3a8cfbe4437eab07287b769def8a`。将 `backend/src/modules/access/access.matrix.ts` 机械 TS→JS 适配复制到 `plugins/dsh-engine/workspace/upstream/prism/access.matrix.js`，原仓库根 `LICENSE`（AGPL-3.0，35184 B）原样复制为 `plugins/dsh-engine/workspace/upstream/prism/LICENSE.txt`（附 `SOURCE.md`；不得改标为 MIT）。`workspace/package.json` 的 `files` 新增 `upstream/prism/**`。
- **行为参照（未复制源码）**：
  - `workspace-review-ref` `backend/src/lib/access.ts:8`、`backend/src/routes/projects.ts:97`（AGPL-3.0）：A0124 三路继承授权（个人 owner → 项目继承 → 直授）与 email 归一（trim+小写）、A0040 名册三态（owner/成员/待接受邀请，邮箱回退）语义归入 `workspace/team-access.js` 与 `workspace/client/workspace-client.js`。
  - `OpenContracts` `opencontractserver/annotations/models.py:1523`、`shared/Managers.py:373`（MIT）：A0563 对象级权限投影语义归入 `cases/index.js`。
  - `dunning-billing-ref-org` `BulkEditCasePermissions.java:695`（AGPL-3.0）：批量授权逐案事务面板语义归入 `cases/index.js` 与 `cases/client/cases-client-source.js`。
- **自有接线与主审改口落实**：
  - `workspace/team-access.js`：接入 Prism 矩阵，新增 `normalizeEmail`/`resolveOrgContentRole`/`authorizeResource`/`listAccessibleResourceIds`/`roster`，挂载 `GET /team/roster` 并让 `authorize` 支持 `GET/POST` 与 `action='list'` 批量过滤。
  - `docs/governance.js`（主审改口 2026-12-14）：`unlocked(id)` 新增审批 `pending` 锁（即使解锁 DOCX 锁，pending 期仍返 423，取消审批后才允许更新）。
  - `docs/index.js`：新增 `teamAuthorize` 回环闸（团队启用或不可确认时 fail-closed，仅可信 `404 team_not_configured` 放行单机），并在写路由（delete/restore/restore-version/purge）加团队鉴权与锁校验。
  - `knowledge/client-api.mjs`：`search` 在 `retrieve` 前执行团队文档 ACL 过滤（不改 `server.mjs`）；零命中返健康 `ready_no_hits`，团队启用/超时 fail-closed 403。
  - `cases/index.js`（主审改口 2026-12-14）：团队模式禁用旧库 `case_risk` 与 `/cases/risk`（`case_risk_team_unavailable` 403）；新增 `teamFilter`、`GET /permissions/list` 与 `POST /permissions/batch`（逐案本地 `BEGIN IMMEDIATE` 事务，团队同步失败回滚/补偿）。
  - 客户端：`workspace/client/workspace-client.js` 补三态名册并重建 `workspace/client/index.js`；`cases/client/cases-client-source.js` 补列表徽标与 `CaseAccessPanel` 两列面板并重建 `cases/client/cases-client.js`。
- **未验证边界**：真实 Electron/EXE 端到端 UI 打开/启停、联网环境真实多机服务与 AGPL-3.0 发布法务复核均为 NOT_RUN。
## P13-W11 案卷文件面：扫描导入/拖拽导入/整理移动/文件夹 CRUD/AI 取件与分段读取（K0076 主项＋K0005/K0006/K0077/K0078/K0079/K0227/K0343/K0376/K0441/K0477/U0118，2026-12-23）
- **juscite-workspace-sync-refAI-261206-v1.2.3**（**UNLICENSED**，来源仓库无 LICENSE/NOTICE 文件，不得标为 MIT；按 2026-12-08 取材口径与 `#60` 公告保留原状并如实登记）：
  - 复用 `plugins/dsh-engine/workspace/upstream/workspace-sync-ref/{pathnorm.js,localfs.js,sync.js}`，在 `plugins/dsh-engine/workspace/files.js` 追加导出 `splitLocal`、`resolveInRoot`、`realpathGuard`、`pathnormReject`、`folderMoveIsAcyclic`（不覆盖 P11-W05 已有实现）。
  - 新建 `plugins/dsh-engine/workspace/sync.js`（四态判定 `judgeFileState` 与 `fetchFiles`，未配置远端时恒 `local-only`，远端请求经 `guardedFetch`）。
  - 新建 `plugins/dsh-engine/workspace/materials.js`（`materials.json` 原子写、稳定 `materialId`/版本跟踪与 `relocated` 标记、安全分段读取 `readMaterialSegment`、`moveMaterialFile` 含同名防覆盖与 `EXDEV` 复制-改名回退保源）。
- **自有接线与 UI**：`plugins/dsh-engine/workspace/index.js`（`walk` `mode=scan` 跳过隐藏与符号链接且 `EACCES`/`EPERM` 具名返回 `scan_permission_denied`；`POST /materials/import`、`POST /materials/move`、`GET /materials/{resolve,list}`、`POST /folders/{create,rename,move,delete-empty}`；`case_file_read`/`/file`/`case_file_extract`/`/extract` 附加 `document_ref` 与分段读参数）、`plugins/dsh-engine/workspace/package.json`、`plugins/dsh-engine/workspace/client/workspace-client.js`（`IntakePage` 两级计数/`待核` chip/权限错误重试）与重建产物 `client/index.js`、`plugins/dsh-engine/cases/client/cases-client-source.js`（证据页拖放导入与移动到子目录）与重建产物 `cases-client.js`、`probes/absorb-P13.suite.mjs`（末尾追加 `P13-W11` 段）。
- 未验证边界：真实操作系统 ACL 拒读（探针用注入/权限模拟或跳过说明）、真实桌面拖拽事件与 Electron/EXE 端到端界面开关、历史 `workspace/video` concat 夹具均照实记 `NOT_RUN`。

## P12-W10 案件材料体系：分类分组·卷宗登记·元数据校准·三域标签·资料包合并（A0246 主项＋A0228/A0496/A0500/A0528；2026-12-23）

- **case-collab-ref `case_bundle`（PolyForm-Noncommercial-1.0.0，不得标为 MIT）**：
  - 原件逐字节复制：`src-tauri/src/case_bundle/mod.rs`、`LICENSE` → `plugins/dsh-engine/cases/upstream/case-collab-ref-bundle/{mod.rs,LICENSE.txt}`（附 `SOURCE.md`）。
  - 适配转写：`plugins/dsh-engine/cases/case-bundle.js`（Node.js ESM；内置 `node:zlib` STORE/DEFLATE 有界 ZIP 读写器，entry≤2000 / 总解压≤512MiB / 单文件≤100MiB / 规范相对路径；全半角案号归一列全部候选；逐文件实际读字节算 SHA-256 防伪造清单跳过；同内容复用原件并保留不同证明目的链接；`source='merge'` 独立登记；`BEGIN IMMEDIATE` 单事务回滚并清暂存文件；导出显式 `excluded` 列表且不含密码与对方笔记/待办）。
- **legal-rules-cn-refHybridSystem（MIT + 附加限制条款，非纯 MIT；只引用算法语义）**：
  - 参照 `backend/apps/cases/services/material/case_material_binding_workflow.py:35-126` 与 `models/material.py:16-27` 实现 `plugins/dsh-engine/cases/materials.js`（`bindMaterials` 越案 `party_id` 整批拒绝、`reorderGroups` 只改 `group_order`）。
- **defense-ref `openapi.json`（无许可文件，只引用接口形状，零代码复制）**：
  - 参照 `#/paths/~1api~1cases~1volumes~1add-local` 卷宗形状落 `case_volumes`/`case_volume_items`（本地 PDF 与工作区 `evidenceId` 双路；全库按 SHA-256 复用单份磁盘原件；加密 PDF 经 `pypdf`/头检测，`ctx.keychain` 存密码不回显；错密码 400 不建空卷；失联原件仍列卷报缺文件）。
- **evidence-fmt-ref（MIT，只引用算法语义）**：
  - 参照 `app/api/routes/documents.py:249 update_directory` 合 `DocumentMetadataPatch` 实现 `patchMaterialMetadata`/`batchPatchMetadata`（`expectedMetadataRevision` 必传、未提供不变、显式 `null` 清空、关键词 `ADD/REMOVE/SET`、零差异零升号、批改全过才写、精确 `before/after` 审计 diff、不改原件字节与 canonical `revision`）。
- **dunning-billing-ref-org（AGPL-3.0，只引用规格约束，零 Java 代码复制）**：
  - 参照 `openspec/specs/tagging/spec.md:7` 实现 `plugins/dsh-engine/cases/tagging.js`（`case`/`contact` 域）与 `plugins/dsh-engine/docs/tagging.js`（`document` 域，复用 `docs/index.js` 同库句柄）：选项一行一值存 `tag_def_values`（逗号/冒号/等号/emoji 原样保存）、同域异 `kind` 409、结构化 `{tagId,values}` 查询（多值 OR、标签间 OR/AND）、改名/退役先预览影响数再执行、孤值可见。
- **接线与客户端**：`cases/index.js`、`cases/package.json`、`docs/index.js`（仅两行追加）、`docs/package.json`、`cases/client/cases-client-source.js`（追加 `MaterialsTab`/`VolumePanel`/`TagFilterBar`/`BundleMergeDialog` 并重建 `cases-client.js`）、`probes/absorb-P12.suite.mjs`。
- 未验证边界：真实 Electron/EXE UI 打开与启停禁用、真实云盘 provider 接入、历史 9-slot concat / TSX CSS 挂载卸载夹具均 NOT_RUN。

## P12-W15 材料 ZIP 导出、跨环境迁移包与按域数据清理（A0464 主项＋A0562/C016 并入＋C076/C103 负向验收，2026-12-23）
- **OpenContracts**（**MIT**，`2-观察/OpenContracts/20261206_克隆/OpenContracts`）：`opencontractserver/tasks/export_tasks.py`（`finalize_export`/`package_annotated_docs`）仅作流式收尾/打包语义参考；本包以自有 Python 标准库 `zipfile` 与 Node 编写：
  - `plugins/dsh-engine/workspace/material-export.py`（新建：流式 `ZIP_DEFLATED` 写盘、`manifest.json`、变更检出 `changed_during_export`、输出目录排除、必选失败默认不发布/`allowPartial=true` 产 `.PARTIAL.zip`）。
  - `plugins/dsh-engine/workspace/backup-worker.py`（追加 `portable-export` V3 与 `portable-prepare` V2/V3 只读校验、重复成员/越界拒、`actionTrail` 只归档不回放、敏感键剥离、离线 `index.html`）。
  - `plugins/dsh-engine/workspace/data-cleanup.js`（新建：四域白名单、无云账户删除/无 `SQL DROP`、预览→确认→备份验证→版本锁→取消活跃会话→按 owner 清理保共享附件→复核为空→失败回滚；仅全清完成且 `confirmFullClear===true` 才调用 `access.revokeAllSessions()`）。
- **org-lifecycle-ref**（**AGPL-3.0**，仅引用行为、未复制源码）：目录保留与单件缺漏可见语义。
- **自有接线与 UI**：`plugins/dsh-engine/workspace/backup.js`（增 `exportMaterials`/`portableExport`/`portableImportPreview`/`portableImportApply`/`cleanupPreview`/`cleanupExecute`/`listJobs` 与 7 条路由）、`plugins/dsh-engine/workspace/access.js`（增 `revokeAllSessions` 与受护 `POST /access/revoke-sessions`）、`plugins/dsh-engine/workspace/index.js`、`plugins/dsh-engine/workspace/package.json`、`plugins/dsh-engine/workspace/client/workspace-client.js`（`DataPortabilityCard`，无「全盘清理」/「删除云账户」按钮）与重建产物 `client/index.js`、`probes/absorb-P12.suite.mjs`（末尾追加 `P12-W15` 段）。
- 未验证边界：真实 Electron/EXE 界面开关与插件启停、历史 `workspace/video` 9-slot concat / TSX CSS 夹具、真实多机迁移大文件压测均照实记 `NOT_RUN`。

## P12-W16 资料树受管文件管理面与知识自动分类归档（A1089 主项 / A0713 并入 / K0287 验收 / K0579 负向）（2026-12-23）

- **upstream-doc-tools（PolyForm-Noncommercial-1.0.0，非商业许可，不得改标为 MIT）**：
  - Required Notice: `Copyright (c) 2026 upstream-doc-tools Contributors`
  - Required Notice: `Portions derived from Kun (https://github.com/KunAgent/Kun), Copyright (c) 2026 xingyu`
  - 原路径：`apps/desktop-upstream-doc-tools/upstream-doc-tools/src/knowledge/knowledge-store.ts`（`classify`@385、`uniqueManagedPath`@815、`parseModelClassification`@941、`normalizeModelCategory`@960、`classifyKnowledgeFile`@1341、`DEFAULT_CLASSIFICATION_CATEGORIES`@151）。
  - 随包许可与声明：`plugins/dsh-engine/workspace/upstream/upstream-doc-tools/LICENSE.txt`（5498 B 原文）与 `SOURCE.md`。
  - 目标文件：`plugins/dsh-engine/workspace/material-classifier.js`（持久化 `jobs/material-classify/<id>.json`、`targetRoot`+元数据+正文预览 `cache` 键、`-2` 重名后缀不覆盖、`only`/`onlyFailed`/`AbortSignal` 取消保已完成件；未达 `P10-W04`/`A1050` 严格材料隔离前 `useModel` 明确不启动并回落规则分类）。
- **自有接线**：
  - `plugins/dsh-engine/workspace/materials.js`：在 `P13-W11` 既有导出上追加 `createMaterialsService`（`tree` depth≤5/≤500/`SKIP_DIRS`、文本写拒 NUL、`extract` 复用 `extractFile`、`move` 禁覆盖 `conflict` 与 `EXDEV` `cross_volume`、`remove` 需 `confirmed:true`/拒引用/仅空目录无递归删、`expectedRevision` 并发 409）。
  - `plugins/dsh-engine/workspace/index.js`：挂 7 条受管路由（`GET /materials/tree`、`GET /materials/extract`、`POST /materials/write`、扩展 `POST /materials/move`、`POST /materials/delete`、`POST /materials/classify-plan`、`POST /materials/classify-apply`，无 HTTP DELETE 动词）与 3 个相对路径模型工具（`materials_tree`/`materials_read`/`materials_move`）。
  - `plugins/dsh-engine/workspace/package.json`：`files` 增 `material-classifier.js` 与 `upstream/upstream-doc-tools/**`。
  - `plugins/dsh-engine/workspace/client/workspace-client.js` 与重建产物 `workspace/client/index.js`：追加 `ManagedMaterialsPanel` 与 `workspace-managed-materials` 页签。
- **未验证边界**：`useModel` 严格隔离上下文（依赖 `A1050` 隔离子修复）、真实 Electron/EXE UI 打开与启停、`A0713` 文献 `WP6.1`/`WP7.1` 整套 OCR/ASR 流水线、历史 `workspace/video` 9-slot concat 夹具与 PolyForm-NC 商业授权复核均如实记 `NOT_RUN` / `BLOCKED`。
## P02-W52 模板访谈问卷与草稿（字段→问卷→答案→草稿会话→模板净化）（A0090 主项＋A0037/A0109/A0157/K0270/M022；2026-12-23）

- **acl-matrix-ref（AGPL-3.0，不得标为 MIT）**：
  - 原件逐字节复制：`backend/src/lib/templateInterview.ts`、`LICENSE` → `plugins/dsh-engine/docs/upstream/prism-interview/{templateInterview.ts,LICENSE.txt}`（附 `SOURCE.md`）。
  - 适配转写：`plugins/dsh-engine/docs/template-interview.js`（Unicode 优先 `normalizeFieldId` 防中文字段碰撞、`docs.db` 同库持久化 `template_interviews`、必填禁 skip、一次多 key 回答、取消保留已收字段可恢复、完成幂等创建单 `documentId` 并关联 `templateId@rN`；另含 K0270/M022 模板学习候选校验流：超 30k 提示未覆盖与分批、非 JSON 拒、`fields` 非数组拒、无 `confirm=true` 不写库）。
- **ooxml-redline-ref（GPL-3.0，不得标为 MIT）**：
  - `services/ingest/src/template-drafts.ts:360-548` → `plugins/dsh-engine/docs/upstream/ooxml-redline-ref/template-clean.js`（原 `docs/upstream/ooxml-redline-ref/LICENSE.txt` 保留；宏/嵌入/修订/绑定/外链/不支持域具名 422 拒，移除 `docProps`/`customXml`/`comments`/`people` 并重命名书签保交叉引用）。
  - `services/ingest/src/answer-drafts.ts` + `template-drafts.ts` → `plugins/dsh-engine/docs/drafts.js`（复合键 `(draft_id, scope)` 严格隔离、CAS 409、发布独立模板 ID 与描述、实例化新事项不带源案上下文）。
- **docassemble（MIT，只引用算法规则，零代码复制）**：
  - 参照递归 AcroForm 规则在 `packaging/assets-src/skills/legal_document_formatting/scripts/pdf_worker.py` 新增 `fields` 子命令（中文名解码、保留 `false`/`0` 默认、重复域位置合并、坏 PDF 具名失败）。
- **其他接线**：`docx_worker.py`（`fields` 子命令调 `docxtpl.get_undeclared_template_variables` + XML 位置扫描）、`docs/tools.js`（`OPERATIONS.docx`/`pdf` 增 `fields`）、`docs/index.js`（挂 `/interview/*` 与 `/drafts/*`）、`docs/package.json`、`docs/client/docs-client.js`（追加 `renderInterviewPanel`/`renderDraftsPanel` 并重建 `docs/client/index.js`）、`probes/absorb-P02.suite.mjs`。
- 未验证边界：真实 Electron/EXE UI 打开与启停禁用、真实模型回合驱动 K0270 抽取、历史 `workspace/video` 9-slot concat / TSX CSS 夹具均 NOT_RUN。

## P02-W03 模板库管理与占位符（目录树/克隆/33 类目录/占位符目录/槽位落位）（A1022 主项＋A0001/A1021/C009/G013/K0131/K0158/K0239/K0240/K0515/K0547，2026-12-23）
- **acl-matrix-ref**（**AGPL-3.0**，不得标为 MIT）：`backend/src/modules/documents/documents.placeholders.service.ts` 与 `backend/src/modules/templates/templates.repository.ts` 克隆语义 → 综合适配至 `plugins/dsh-engine/docs/template-fields.js` 与 `docs/index.js` `cloneTemplate`（保留原件引用，缺原件拒静默回退 HTML，支持 `expectedRevision` CAS）。
- **legal-rules-cn-refHybridSystem**（**MIT**）：`backend/apps/documents/services/code_placeholders/catalog_service.py` 与 `backend/apps/documents/services/template/slot_resolution_service.py`（`find_slot_paths`/`_walk`）→ `plugins/dsh-engine/docs/template-fields.js`（三态显式返回：唯一槽位/歧义 `slot_ambiguous`/跳过/越界 `slot_path_traversal`）。
- **juscite-stale-rules-ref-261205-v0.3.24**（**NONE / UNLICENSED**，无许可文件，不得标为 MIT；按 2026-12-08 与 `#60` 如实登记）：`source/out/main/index.js:1578–1632` → `plugins/dsh-engine/docs/upstream/stale-rules-ref/contract-doc-types.js`（33 类合同词表、`contract_review` 独立判型）。
- **workflow-schema-ref**（**AGPL-3.0**，同目录 `LICENSE.txt` 保留，不得标为 MIT）：`backend/src/lib/folderTree.ts` → `plugins/dsh-engine/docs/upstream/workflow-schema-ref/folderTree.js`（去 TS 类型保留算法）。
- **dunning-billing-ref-org**（**AGPL-3.0**，仅语义引用未复制源码）：`PlaceHolderCatalog.java`（DTO 与 `zh-CN` Collator 替代 German Collator）与 `TemplatesTreePanel.java`（`traverseFolders` 排序规则）→ `plugins/dsh-engine/docs/template-assets.js`。
- **自有接线与 UI**：`plugins/dsh-engine/docs/index.js`（`doc_templates` 迁移增 `folder_path`/`contract_subtype`/`folder_slot` 与 `doc_template_field_values` 表；挂 `/templates/clone`、`/template-tree`、`/template-folders/move`、`/contract-doc-types`、`/contract-doc-types/draft`、`/template-assets/catalog`、`/template-fields/{extract,save,apply,slot-resolve}`）、`plugins/dsh-engine/docs/package.json`、`plugins/dsh-engine/docs/client/{docs-client.js,index.js}`（追加导出 `renderTemplateTree`/`renderPlaceholderCatalog`/`renderSubtypePicker` 并重建）、`probes/absorb-P02.suite.mjs`（末尾追加 `P02-W03` 段）。
- 未验证边界：真实 Electron/EXE 端到端加载与 UI 操作、历史 `workspace/video` 9-slot concat / TSX CSS 夹具、既有 `probe-122-templates-import.mjs`、`UNLICENSED`/AGPL 对外分发法务核查均照实记 `NOT_RUN`。

## P01-W16 签署准备：PDF 页面工具栏/重排与签署件批量下载 ZIP（A0276 主项＋A0446 并入，2026-12-23）
- **esign-prep-ref**（**AGPL-3.0**，`2-观察/esign-prep-ref/20261206_克隆/esign-prep-ref`，根目录 `LICENSE` 已逐字节复制为 `plugins/dsh-engine/docs/client/upstream/esign-canvas-ref/LICENSE.txt`，不得标为 MIT）：
  - 原样保留：`PdfTools.jsx`、`PageReorderModal.jsx`、`DownloadPdfZip.jsx` 至 `plugins/dsh-engine/docs/client/upstream/esign-canvas-ref/`（附 `SOURCE.md`）。
  - 适配纯函数：`plugins/dsh-engine/docs/client/upstream/esign-canvas-ref/pdf-widgets.js`（摘取 `handleRemoveWidgets`/`deletePdfPage`/`reorderPdfPages` 语义，修正 `PageReorderModal` 反复开合累积错位，增 `buildBatchZipPlan` 与 `assertDraftEditable`）。
- **自有接线与 UI**：`plugins/dsh-engine/docs/signatures.js`（`doc_drafts`/`doc_signature_requests` 同库表；`pypdf` 重排/删页/待签副本清理；已发冻结 `409 draft_frozen`；批量下载 `/signatures/download-zip` 复用现 `buildZip`，默认 `both` 缺证书 409 `certificates_missing`、显式 `partial=true` 产 `.PARTIAL.zip`）、`plugins/dsh-engine/docs/client/signatures-client.js`、`plugins/dsh-engine/docs/index.js`、`plugins/dsh-engine/docs/package.json`、`plugins/dsh-engine/docs/client/{docs-client.js,index.js}`（导入导出 `SignaturesPanel`/`BatchDownloadPanel` 并按 `#32` 重建）、`probes/absorb-P01.suite.mjs`（末尾追加 `P01-W16` 段）。
- 未验证边界：真实 `P14-W10` 证书生成器联动（主审改口让路，本包仅预留 `certificate_pdf_path` 与缺失检测）、真实 Electron/EXE 端到端加载与 UI 操作、历史 `workspace/video` 9-slot concat / TSX CSS 夹具均照实记 `NOT_RUN`。

## P13-W05 备份自动化、WebDAV 快照同步、案件文件夹同步与下载/直传传输底座（A0573 主项 / 8 并入）（2026-12-23）

- **research-tools-ref（AGPL-3.0，强著佐权，不得改标 MIT）**：
  - 原件随附：`plugins/dsh-engine/workspace/upstream/research-tools-ref/`（`BackupScheduler.ts`、`backupSchedule.ts`、`SyncHub.ts`、`WebDavAdapter.ts` + 根 `LICENSE.txt` AGPL-3.0 + `SOURCE.md`）。
  - 适配：`plugins/dsh-engine/workspace/backup-schedule.js` 移植 `nextBackupTime` 与调度周期逻辑（无 WebDAV 亦可本地定时备份，忙/失败不消耗周期）。
- **juscite-window-lifecycle-ref阅卷-261205-v1.1.13（UNLICENSED / NONE，无许可文件，不得改标 MIT）**：
  - 原件随附：`plugins/dsh-engine/workspace/vendor/window-lifecycle-ref/electron/bridge/`（11 个 `.cjs` 含 `state.cjs`）、`electron/diagnostics/` 与 `shared/diagnostics/protocol-v2.cjs`（附 `SOURCE.md`）。
  - 改造：`upload.cjs` 仅修两处——`fetch` 加 `redirect:'error'` 拒 302 跳内网、请求前经注入 `options.authorize` 逐请求授权（未授权域零请求），保 `shouldRetry`（5xx≤3、4xx 零重试）。封装进 `plugins/dsh-engine/workspace/transfers.js`。
- **juscite-workspace-sync-refAI-261206-v1.2.3（UNLICENSED / NONE，不得改标 MIT）**：复用 `P11-W05` 已落盘的 `plugins/dsh-engine/workspace/upstream/workspace-sync-ref/{localfs,pathnorm,sync,syncstore,wsfetch,reconcile}.js`（不覆盖），在 `plugins/dsh-engine/workspace/sync.js` 追加 `registerWorkspaceSync` / `mountWorkspaceSyncRoutes`（`/workspace-sync/*`）。
- **org-lifecycle-ref（AGPL-3.0）**：仅参考行为规格（未复制源码），防自嵌套/保留策略/interrupted 恢复落入 `backup.js` 与 `backup-worker.py`。
- **自有接线**：`backup.js`、`backup-worker.py`、`backup-sync.js`、`backup-schedule.js`、`sync.js`、`transfers.js`、`workspace/index.js`（含 `POST /intake/batch-paths` 仅路径控制面，`A0997`）、`workspace/package.json`、`workspace/client/workspace-client.js` 与重建产物 `workspace/client/index.js`。
- **未验证边界**：`A0997` 远程对象存储直传会话（不在本轮施工）、真实 WebDAV/OSS/远端服务联调、真机 Electron `safeStorage` 与端到端 UI 启停打开、历史 `workspace/video` 9-slot concat 夹具及 AGPL-3.0 / UNLICENSED 发布授权复核均如实标 `NOT_RUN`。
## P12-W11 全所主数据与利冲：法院名录·跨案扫描·留痕 override·名称归一·公司档案·联系人检索·供应商台账（2026-12-23）

- 角色与成员：A0401（主项）、A0351、A0352、A0353、A0358、A0435、A0468（并入差异）；共享组 P12，拥有者 cases。
- 来源与许可（按业主口径 #60，原件/全文 LICENSE 如实保留，**不得重新标注为 MIT**）：
  - **dunning-billing-ref-org**（**AGPL-3.0**）：`CourtService.java` 原件副本及仓库根 `LICENSE.txt`、`SOURCE.md` 留存于 `plugins/dsh-engine/cases/upstream/dunning-billing-ref-courts/`；转写适配为 `plugins/dsh-engine/cases/courts.js`（`courts` / `court_scopes` 两表、职能 `function` 与地域 `territory` 分字段、`source_note` 缺省 `UNKNOWN`、停用不删行、改名不重写历史 `court_name_snapshot`、CSV 错行逐条反馈、无 `byClaimValue` 金额自动分界）。
  - **org-lifecycle-ref**（**AGPL-3.0**）：`vendor.ex` 原件副本及仓库根 `LICENSE.md`（逐字节复制为 `LICENSE.txt`）、`SOURCE.md` 留存于 `plugins/dsh-engine/cases/upstream/org-lifecycle-ref-vendors/`；字段面与供应商联系人 CRUD 语义并入 `plugins/dsh-engine/cases/registry.js` `ClientsBookStore`（`profile.category='supplier'` 与 `vendor_contacts` 表，按币种分组统计、长 TLD 邮箱不误拒、不另建独立供应商主体库）。
  - **legal-work-methods-ref**（**Apache-2.0**）：`_log.yaml`、`company-profile-template.md` 原件副本及 `LICENSE.txt`、`SOURCE.md` 留存于 `plugins/dsh-engine/cases/upstream/legal-work-methods-refconflicts/`；override 永久留痕语义（`conflict.override-record` 审计事件、`authorityStatus:'UNKNOWN'`）与公司档案扩展字段（含 `profile.meta` 逐键浅合并与 `getFacts(clientId)`）接入 `plugins/dsh-engine/cases/registry.js` 与 `workbench.js`。
  - **evidence-fmt-ref / law-review-local**（**MIT**，仅引用设计、未复制源码）：参考 `app/cases/conflicts.py` 的 `match_key`（NFKC + 去标点空白小写）与 `_keys(name, former_names)` 语义，在 `registry.js` 新增 `matchKey`、`nameMatchKeys` 与 `scanFirmConflicts`。
  - **legal-rules-cn-refHybridSystem**（**MIT**，仅引用设计、未复制源码）：参考 `backend/apps/contacts/services/contact_service.py:136` `search_contacts_public` 两批查询语义，在 `contacts.js` 新增 `crossCaseSearch` 与 `GET /clients/cross-case-search`（查询批次数恒 ≤3，排除 `trash`/`archived`/隔离案件）。
- 本包改动文件：
  - 新增：`plugins/dsh-engine/cases/courts.js`、`plugins/dsh-engine/cases/upstream/{dunning-billing-ref-courts,org-lifecycle-ref-vendors,legal-work-methods-refconflicts}/**`
  - 修改：`plugins/dsh-engine/cases/registry.js`、`plugins/dsh-engine/cases/contacts.js`、`plugins/dsh-engine/cases/workbench.js`、`plugins/dsh-engine/cases/index.js`、`plugins/dsh-engine/cases/package.json`、`plugins/dsh-engine/cases/client/cases-client-source.js`、`probes/absorb-P12.suite.mjs`
  - 生成物：`plugins/dsh-engine/cases/client/cases-client.js`（经 `build-dsh-client.mjs` 重建，React external）
- 未验证边界：真实 Electron/EXE 界面五面板走查、历史 9-slot concat / TSX CSS 夹具、真实团队多人 ACL 联调按实际条件如实保留 `NOT_RUN`。

## P14-W63 双端一致与浏览器镜像：BYOK 模型配置校验套件、Web 客户端多端镜像与深链（A1006 / A0569 / K0285，2026-12-23）

- **workflow-schema-ref（AGPL-3.0；按 #60 业主令直接使用，未改标 MIT）**：
  - 原仓 `LICENSE` 原样保留于 `shell-source/src/shared/__fixtures__/LICENSE.workflow-schema-ref.txt`。
  - `shell-source/src/shared/byok-validation.ts` ← 适配自 `workflow-schema-ref/packages/client/src/modelCatalog.ts`（`ALLOWED_MODEL_IDS`、`DEFAULT_MODEL_ID`、协议前缀拆分与 ID 校验纯规则；`remote` 模式结构校验 + `local`/`ollama` 显式 loopback 白名单；显式不实现组织键回退）。
- **mike（MIT）**：
  - 原仓 `LICENSE` 原样保留于 `shell-source/src/shared/__fixtures__/LICENSE.mike.txt`。
  - `shell-source/src/shared/__fixtures__/byok-cases.json` ← 原样复制自 `mike/packages/byok-validation/cases.json`（保留全件，6 家 `accountModelProviders` 显式标 `UNSUPPORTED_ACCOUNT_PROVIDERS`）。
- **dunning-billing-ref-org（AGPL-3.0，仅行为/路由设计参照，未复制源码）**：
  - `app.routes.ts` / `modules.ts` 导航单真源与深链/`returnURL` 思路适配进 `shell-source/src/renderer/src/components/Workbench.tsx`（仅浏览器模式启用，过滤密钥参数）、`runtime-request.ts`、`runtime-client.ts`（同源 `fetch`/`EventSource`/HTML `File`/具名 `browser_native_unavailable`）与 `runtime/src/server/http-server.ts`（`marks` 路由后追加静态 `/app`、`/app/*` 供给，防越界，无业务/分权逻辑）。
- **K0285（仅验收）**：现有 52 家模型服务配置保存/启动通道保持不变，校验只拦截非法输入。
- 未验证边界：真实 Chrome + Electron 双端同 `caseID` 实机联调、完整 HTTPS 远程部署及逐页插件浏览器镜像挂载均为 `NOT_RUN`。

## P12-W20 语料库实体/分类/挂载/fork＋不可变源版本与血统＋CAML 文章＋摄取来源监视台（A0513 主项＋A0198/A0258/A0448/A0512/A0514/A1254/A1256＋N017＋U0251，2026-12-23）

- **legal-sidecar-ref（Apache-2.0，不得标为 MIT）**：
  - 上游原许可全文保留于 `plugins/dsh-engine/knowledge/upstream/legal-sidecar-ref/LICENSE.txt` 及 `SOURCE.md`。
  - 涉及原件：`src/legal-sidecar-ref/knowledge_store.py`（:780-960 / :2375-3042 / :5050-5272）、`knowledge_compiler.py`、`knowledge_cli.py`（:347-451 / :743）。
  - 适配新建：`plugins/dsh-engine/knowledge/source-history.mjs`（ESM + `node:sqlite`，保留 `source_revision` / `asset_ref(original|extract|judgement)`、不可变字节快照目录、同 hash 幂等、rename/move 分配新 `source_key` 不凭同名合并、`softRemoveSource` 必填 reason、`restoreSource`、`registerDirectory` `partial_success`、`pending_review`/`rejected` 审核隔离、`revokeAssetRef` 与源丢失 `bytesVerified:false` 提示「链可读、字节未验证」）。
- **OpenContracts（MIT）**：
  - 上游原许可全文保留于 `plugins/dsh-engine/knowledge/upstream/opencontracts/LICENSE.txt` 及 `SOURCE.md`。
  - 涉及原件：`corpuses/models.py`（:80 / :140）、`annotations/models.py`（`CorpusReference` :1959-2116）、`documents/models.py`（`IngestionSource` :737-800、`DocumentPath` :820-1022）、`documents/services/ingestion_admin.py`（:39-161）、`tasks/fork_tasks.py`（:47-424）、`llms/tools/core_tools/caml_article.py`（:80 / :296 / :328 / :438）。
  - 适配新建：`plugins/dsh-engine/knowledge/corpus-article.mjs`（`readArticle` / `proposeCitation` / `applyEdit`，跳过代码围栏与表格内伪指令，绝不执行 `{{@agent}}`，候选逐 ID 核实同库源、唯一子串替换与 revision CAS 拒写保草稿）。
  - 接线修改：
    - `plugins/dsh-engine/knowledge/ks/dist/server.mjs`（追加 `wiki_category` / `wiki_category_link` / `wiki_membership` / `wiki_relation` / `wiki_fork` 五表、`SqliteKnowledgeStore` CRUD + 事务级 `forkWiki` 与审计、`createCorpusLibraryRoutes` 挂载）。
    - `plugins/dsh-engine/knowledge/materials.mjs`（仅末尾与建表处追加 `ingestion_source` / `ingestion_job` 表与 `registerIngestionSource` / `listIngestionSources` / `setSourceActive` / `recordIngestionJob` / `listIngestionJobs` / `retryIngestionJob`；未覆盖 P05-W09/W10 现有函数）。
    - `plugins/dsh-engine/knowledge/client-api.mjs`（`/upload` 写前登记不可变版本快照；追加 `/wikis/*`、`/categories/*`、`/memberships/*`、`/lineage`、`/source-history/*`、`/article/*`、`/materials/sources*`、`/materials/jobs*` 并带 403/404/409 状态透传）。
    - `plugins/dsh-engine/knowledge/client/knowledge-client-source.js` + 重建 `knowledge-client.js`（追加 `renderLibraryManager`、`renderLineagePanel`、`renderArticleEditor` 及 `LibraryExtensionsPanel`）。
    - `plugins/dsh-engine/workspace/client/workspace-client.js` + 重建 `workspace/client/index.js`（追加 `IngestionMonitorTab` 与 `workspace-ingestion-monitor` 侧栏页）。
    - `plugins/dsh-engine/knowledge/package.json`（`files` 登记 `source-history.mjs`、`corpus-article.mjs`）。
    - `probes/absorb-P12.suite.mjs`（末尾追加 `section('P12-W20', ...)`）。
- **负向要求（N017）**：不重建订阅/发布平台，导出与分享沿用既有链。
- **未验证边界**：Electron/EXE 真实 UI 交互启停、真实多人团队授权联调、`probe-b14-knowledge-client.mjs` 中 Electron S*/U* 段、历史 `workspace/video` 9-slot concat / TSX CSS 夹具与 `P09-W06` 标注 sidecar 对接（本包降级为普通材料 ID）。

## P03-W53 esign-prep-ref 签署控件族（16 类控件、盖章引擎、占位分配、签名采集板、撤销重做、批量复制、prefill）（2026-12-23）

- 角色与成员：A0295（主项）、A0218、A0219、A0220、A0272、A0274、A0296（并入差异）；共享组 P03，拥有者 docs。
- 来源与许可（按业主口径 #60，**AGPL-3.0** 原文保留，**不得重新标注为 MIT**）：
  - **esign-prep-ref**（**AGPL-3.0**，`2-观察/esign-prep-ref/20261206_克隆/esign-prep-ref`）：
    - 复制原件：`signature-tabs/{DefaultSignature,Draw,PenColorComponent,TypeSignature,UploadImage}.jsx`、`useWidgetHistory.js`、`WidgetHistoryControls.jsx`、`WidgetsValueModal.jsx`、`PlaceholderCopy.jsx`（按 A0219 修正同 x 过滤、`Width`/`width` 大小写、异尺寸页缩放边界）。
    - 扩展适配：`plugins/dsh-engine/docs/client/upstream/esign-canvas-ref/pdf-widgets.js`（16 类控件枚举与默认工厂、同源校验、`prefill` 与显式 `viewer`/`approver` 完成判定、5 模式批量复制、纯撤销/重做 reducer 与键盘焦点守卫、`computeStampRect` 修正 CropBox `x0` 与四旋转）。
- 服务端与客户端接线：
  - `plugins/dsh-engine/docs/signatures.js`（保留 `P01-W16` 既有 `mountSignatures` / `doc_drafts` / `doc_signature_requests` / 批量 ZIP，追加 `createSignaturesService`、`docx_signature_requests` & `docx_signature_fields`、12 条生命周期路由及本地 Python `pymupdf`+`pypdf`+`Pillow` 真实盖章引擎——支持中文字体子集嵌入、缺字体/坏图 fail-closed、非本次链接/评论/旧签名不静默消失、原件 `original_sha256` 永存、owner 校验与 CAS 409）。
  - `plugins/dsh-engine/docs/index.js`（挂载 `createSignaturesService` 与生命周期路由）。
  - `plugins/dsh-engine/docs/client/signatures-client.js`（保留 `P01-W16` 两面板，追加导出 `SignaturesPage`、`placeholderEditor`、`signatureDialog`、`widgetHistoryBinding`、`documentReportHandlers`）。
  - `plugins/dsh-engine/docs/client/docs-client.js`（追加注册 `sidebar.pages` `docs-signatures`，按 #32 重建 `docs/client/index.js`，React external）。
  - `probes/absorb-P03.suite.mjs`（末尾追加 `section('P03-W53', ...)`）。
- 依赖说明：`pdf-lib@1.17.1` 已存在于仓内 `plugins/dsh-engine/viz/node_modules/pdf-lib`，但本机离线未向 `docs/node_modules` 安装 `pdf-lib`/`@pdf-lib/fontkit`/`react-signature-canvas`；真实 PDF 盖章与中文字体渲染由随包 Python `pymupdf 1.28.2` + `pypdf 6.16.1` + `Pillow 12.3.0` 执行（零联网）。
- 未验证边界：真实 Electron/EXE 界面走查与插件启停、历史 `workspace/video` 9-slot concat / TSX CSS 夹具、真实 `react-signature-canvas` 浏览器手绘交互、AGPL-3.0 对外分发法务核查照实保留 `NOT_RUN`。


## P10-W59 材料下载与 OCR 入口加固：逐跳 HTTPS 下载管理、离线 socket 守卫、OCR worker 协议（A1079 主项 / A0660、U0042）（2026-12-23）

- **juscite-window-lifecycle-ref阅卷-261205-v1.1.13（UNLICENSED / NONE，沿用 P13-W05 已落盘原件，不得改标 MIT）**：
  - 复用 `plugins/dsh-engine/workspace/vendor/window-lifecycle-ref/electron/bridge/*`（`constants.cjs`、`download-checkpoint.cjs`、`download-failure.cjs`、`download-manager.cjs`、`download-relocation.cjs`、`download-resolver.cjs`、`download-stream.cjs`、`download-target.cjs`、`net.cjs`、`state.cjs`）。
  - 改造：`download-stream.cjs` 增加逐跳 `outboundGate` 校验（初始 URL 与每次 301/302/303/307/308 重定向均强制校验 HTTPS 与出站闸）、可注入 `fetch` 与 `onAuthExpired` 钩子；`transfers.js` 补 `create`/`status`/`cancel` 路由及单 `sourceId` 15s 授权刷新超时与临时件清理（复用 `download-resolver.cjs` 的 `requestDownloadUrl`/`resolveDownloadUrl`）。
- **LegalTech CC v1.4.1（MIT，Copyright (c) 2026 whatcccup，SHA-256 7f89c91796da1dd007ab42ae8909390894d24a5a72889712cc90deb492c79dcc）**：
  - 移植 `_support/tool/contract_sensitive_detector.py:2647-2686` 的 `enforce_loopback_only` / `enforce_offline` 至 `plugins/dsh-engine/workspace/intake-document-worker.py`（补覆盖 `socket.socket.{connect,connect_ex,sendto}`、`socket.socket`、`create_connection`、`getaddrinfo`），并加 `activate_network_guard`（仅允许 `offline` / `loopback` 闭集，缺省 `offline`，仅当前子进程生效，不提供白名单 patch）。
- **U0042（复用现实现）**：不复活 `opencode.exe` / `redaction-ocr.exe`；`intake-document.js` 补 `network_mode` 透传校验、`stderr` 尾部捕获、坏 JSON / 非零退出具名失败、`SIGKILL` / `taskkill /T /F` 真停子进程；`intake-document-worker.py` 缺模型错误附带 `resourcePath` 指向本机离线 OCR 资源目录。
- **未验证边界**：真实外部 HTTPS/OSS 预签端点联调、真实 Electron/EXE `safeStorage` 与 UI 启停打开、历史 `workspace/video` 9-slot concat / TSX CSS 夹具、native/任意命令级网络隔离（仅覆盖 Python sockets）、window-lifecycle-ref阅卷 UNLICENSED 对外发布授权复核均如实记 `NOT_RUN`。

## P12-W83 工作空间双向同步（full>up>down 单执行器、冲突本地备份＋用户裁决、离线不外发）（2026-12-23）
- 角色与成员：`A1288`（主项）、`A0925`（并入差异）；共享组 `P12`，拥有者 `workspace`。
- 来源与许可（按业主口径 #60，**UNLICENSED 如实登记，不得标为 MIT**）：
  - **juscite-workspace-sync-refAI-261206-v1.2.3**（`UNLICENSED`，无 LICENSE/NOTICE 文件）：在 `P11-W05`/`P13-W05` 已落盘的 `plugins/dsh-engine/workspace/upstream/workspace-sync-ref/` 六件基础上增量改造 `syncstore.js`（追加 `conflicts` 决策表）与 `sync.js`（双版本冲突 + 用户裁决/回滚、备份失败具名 `backup_failed`、每 PUT 前出站授权、跨实例同根单执行器互斥、`allowedPaths` 范围限定、URL 失败即时原子落盘 `cursor+pending`）；`wsfetch.js`、`reconcile.js`、`localfs.js`、`pathnorm.js` 保持未改。
- 接线修改：`plugins/dsh-engine/workspace/sync.js`（新增 `createSyncAdapter`、`mountSyncRoutes`）、`plugins/dsh-engine/workspace/index.js`（装配并挂载 `POST /sync/start`、`POST /sync/stop`、`GET /sync/status`、`POST /sync/conflict/resolve` 及 `ctx.effect` dispose）、`plugins/dsh-engine/workspace/client/workspace-client.js`（`BackupPage` 内嵌 `WorkspaceSyncCard`，不开新后台控制台；经 `build-dsh-client.mjs` 重建 `client/index.js`）、`probes/absorb-P12.suite.mjs`。
- 未验证边界：真实云端 compatible-workspace 账号联调、真实 Electron/EXE 端到端 UI 打开/启停禁用、历史 `workspace/video` 9-slot concat 与合成 TSX/CSS 夹具均如实保留 `NOT_RUN`。

## P10-W05 受控生命周期：选择性导出/个人数据清理、本机注销、会话三限、死通道清理、自动化调度差异（A0474 主项＋A0466/A0498/A0735/A1114/D001/G002/G004/M023/U0137，2026-12-23）

- **research-tools-ref（AGPL-3.0，不得标为 MIT；原文 `LICENSE.txt` 已由 `P13-W05` 保留于 `plugins/dsh-engine/workspace/upstream/research-tools-ref/LICENSE.txt`）**：
  - 涉及原文件：`apps/buddy/service/src/automations/AutomationScheduler.ts`（`processDueAutomation` 24 小时补跑窗与 `coalescedMissedCount`、`claimScheduled` 的 `expectedRevision`+`expectedNextRunAt` 事务抢占语义）。
  - 适配目标：`plugins/dsh-engine/schedule-links/scheduled-jobs.js`（并入 `AUTOMATION_CATCH_UP_WINDOW_MS`、`processDueAutomations` 与 `claimOccurrence` CAS 保护，复用既有 30 秒 ticker，不开第二 timer）。
- **参考线索（零代码复制）**：`mike`（MIT，`accountDelete.ts`/`dataCleanup.ts`/`deleteAccount.ts`）、`org-lifecycle-ref`（AGPL-3.0，A0466 限速参考）、`law-review-local`/evidence-fmt-ref（MIT，A0498 会话三限参考）。
- **自有新增/修改**：
  - 新增 `plugins/dsh-engine/workspace/account-data.js`（`createAccountDataService` / `mountAccountDataRoutes`：`preview` / `deleteUserAccountData` / `selfDestruct`，分域断点续跑、`auth` 最后退役、拒绝指定他人、保护共享资产与外部原文件）。
  - 修改 `plugins/dsh-engine/workspace/backup.js`（新增 `scopedExport` / `verifyDeliveryReadable` 与 `/backup/scoped-export`，`type:'legal_delivery'`，缺件/无权必标 `partial`）与 `backup-worker.py`（新增 `scoped-export` 子操作写入真实 ZIP + `manifest.json`）。
  - 修改 `plugins/dsh-engine/workspace/access.js`（`SESSION_IDLE_TTL=30min`、`lastSeen` 仅业务请求续期、`/status` 与心跳不续期、容量 64 满第 65 次抛 `access_session_capacity(429)` 而不静默删最早；`A0466` `throttle`/失败计数零改动）。
  - 修改 `plugins/dsh-engine/workspace/index.js`、`package.json`、`client/workspace-client.js` + 重建 `client/index.js`（挂载 `account-data/*` 与 `AccountLifecycleCard`）。
  - 修改 `plugins/dsh-engine/schedule-links/index.js`（复用同一 `scheduler` 注册 7 个 `automation_*` 工具：`list`/`get`/`upsert`/`pause`/`resume`/`delete`/`run_now`，描述明示法律上报/签字/外发不自动获授权）。
  - 清理死声明（`D001`）：删除 `shell-source/src/shared/channels.ts`、`shell-source/src/preload/index.ts`、`shell-source/src/shared/ds-gui-api.ts` 中的 `data-compliance:install` / `installDataCompliance`。
  - 修改 `probes/absorb-P10.suite.mjs`（末尾追加 `section('P10-W05', ...)`）。
- **未验证边界**：真实 Electron/EXE 界面打开与启停、`U0137` 安装/卸载/升级保留 Windows 实机包验证、历史 `workspace/video` 9-slot concat / TSX CSS 夹具、以及 AGPL-3.0 发布前法务核查均如实记 `NOT_RUN`。

## P12-W52 新事项 intake·演示案件·案件恢复对话框·联系人批量导入·OA 批量导入（2026-12-23）

- 角色与成员：A0426（主项）、A0361、A0484、A0614、A0616（并入差异）；共享组 P12，拥有者 cases。
- 来源与许可（按业主口径 #60 如实保留，**不得重新标注为 MIT**）：
  - **mike-workflows**（**MIT**）：`assistant-workflows/finnish-law-pack/new-matter-intake/SKILL.md` 原文复制到 `packaging/assets-src/skills/new-matter-intake/SKILL.md`（仅末尾追加 `## Juscite 适配注（本仓执行口径）` 三行），附 `LICENSE.txt`（如源根存在）与 `SOURCE.md`。
  - **upstream-doc-ref**（**NONE / 无许可文件，未授予复制权**）：六份虚构演示材料复制到 `plugins/dsh-engine/cases/assets/demo-case/演示案件-民间借贷纠纷/`，`CaseRecoveryDialog.shared.js` 复制到 `plugins/dsh-engine/cases/upstream/doc-practice-ref-recovery/`，两目录均附 `SOURCE.md` 如实注明 `NONE`；新建 `plugins/dsh-engine/cases/demo.js`（`demo_installs`/`demo_materials` 与只回滚本次目录算法）并在 `registry.js` 实现 `recovery_dir` 列与 `reconnectCaseDirectory`。
  - **legal-rules-cn-refHybridSystem**（**MIT**）：`case_import_service.py`/`client_import_service.py` 与仓库根 `LICENSE` 留存于 `plugins/dsh-engine/cases/upstream/legal-rules-cn-ref-oa/`；在 `plugins/dsh-engine/cases/oa.js` 转为 Node.js ESM + SQLite 逐案事务（`oa_import_sessions`/`oa_import_results`/`oa_external_links`）。
  - **esign-prep-ref**（**AGPL-3.0**，仅引用设计、未复制源码）：参考 `ImportContact.jsx` 的预览/映射/分批提交语义，在 `cases/client/contact-import.js` 实现零外部依赖 RFC-4180 CSV 解析器（BOM/引号逗号/引号换行/前导零文本）与 `ContactImportWizard`，在 `cases/contacts.js` 追加 `POST /clients/contacts/batch`。
- 本包改动文件：
  - 新增：`packaging/assets-src/skills/new-matter-intake/{SKILL.md,SOURCE.md}`、`plugins/dsh-engine/cases/demo.js`、`plugins/dsh-engine/cases/oa.js`、`plugins/dsh-engine/cases/client/contact-import.js`、`plugins/dsh-engine/cases/assets/demo-case/演示案件-民间借贷纠纷/**`、`plugins/dsh-engine/cases/upstream/{doc-practice-ref-recovery,legal-rules-cn-ref-oa}/**`
  - 修改：`plugins/dsh-engine/cases/registry.js`、`plugins/dsh-engine/cases/contacts.js`、`plugins/dsh-engine/cases/index.js`、`plugins/dsh-engine/cases/package.json`、`plugins/dsh-engine/cases/client/cases-client-source.js`、`probes/absorb-P12.suite.mjs`
  - 生成物：`plugins/dsh-engine/cases/client/cases-client.js`（经 `build-dsh-client.mjs` 重建，React external）
- 未验证边界：真实 Electron/EXE 四组件界面走查与插件启停、历史 `workspace/video` 9-slot concat / TSX CSS 夹具、真实远端 OA 站点抓取与 Playwright 登录兜底（本地未配凭据时明确返回 `integration_not_configured`）、`doc-practice-ref` 无许可文件对外分发前法务核查照实保留 `NOT_RUN`。


## P11-W07 导出下载任务族：任务化保存／同名发布围栏／意图合并／分包汇总／目录迁移／批量明细（2026-12-23）

- 角色与成员：A0691（主项）、A0686、A1069、A1070、A1072、A1073（并入差异）；共享组 P11，拥有者 workspace。
- 来源与许可（按业主口径 #60 如实保留，**不得重新标注为 MIT**）：
  - **juscite-window-lifecycle-ref阅卷-261205-v1.1.13**（**UNLICENSED / NONE，无许可文件**）：复用 `plugins/dsh-engine/workspace/vendor/window-lifecycle-ref/electron/bridge/` 既有 9 件模块（`fileIdentity`/`publishFile`/`relocateCheckpoint`/`downloadFailure` 等均直接 `require` 复用，未重写、未重复复制）。
- 本包改动文件：
  - 修改：`plugins/dsh-engine/workspace/transfers.js`（保留 `P13-W05`/`P10-W59` 全部导出与路由，追加 `createExportTasksService`/`mountTransfers`/`computeIntentKey`/`fencedPublish`，SQLite `transfer_tasks` 持久化、`intentKey` 意图合并、`exportPart` 父子汇总、同名发布围栏、目录迁移、白名单失败码与单项重试、切身份停止任务）
  - 修改：`plugins/dsh-engine/workspace/index.js`（挂载 `mountTransfers`）
  - 修改：`plugins/dsh-engine/workspace/client/workspace-client.js`（追加 `ExportTransfersPanel` 与 `workspace-export-transfers` 侧栏页）
  - 生成物：`plugins/dsh-engine/workspace/client/index.js`（经 `build-dsh-client.mjs` 重建，React external）
  - 修改：`probes/absorb-P11.suite.mjs`（末尾追加 `section('P11-W07', ...)`）
- 未验证边界：真实 Electron/EXE `workspace-export-transfers` 页面走查与插件启停、历史 `workspace/video` 9-slot concat / TSX CSS 夹具、真实外网 HTTPS/OSS 断流与window-lifecycle-ref阅卷无许可文件法务核查照实保留 `NOT_RUN`。

## P12-W50 项目/matter 工作区：matter 上下文·项目文档空间·项目对话·AI 事务工作区·复合工作台导航（2026-12-23）
- 角色与成员：A0101（主项，含文献 `WP2.4`）、A0118、A0181、A1010、A1011（含文献 `INH-02`）、G014（并入差异）；共享组 P12，拥有者 cases。
- 来源与许可（如实登记，**不得改标为 MIT**）：
  - **ooxml-redline-ref**（**GPL-3.0**；原仓根 `LICENSE` 既有留档于 `plugins/dsh-engine/cases/upstream/ooxml-redline-ref/LICENSE.txt`）：参照/转写 `services/ingest/src/matter.ts`（`normalizeClientName`/`normalizePosture`/`normalizeMatterContext` 纯字段规范，保留 200 字符超限拒绝不截断、三姿态白名单 `client-favorable`/`balanced`/`conservative`）与 `apps/web/src/pages/MatterDetail.tsx`（`CaseDocDrawer` 抽屉开关不丢会话）。
  - **workflow-schema-ref**（**AGPL-3.0**，仅行为/字段语义参照，未复制源码）：`projects.folders.ts`、`projects.documents.ts`、`projectChat.routes.ts`。
  - **case-collab-ref**（**PolyForm-Noncommercial-1.0.0**，仅行为参照，未复制源码）：`ai_workspace/commands.rs`（收藏/最近/归档与工作区链接去重）。
  - **research-tools-ref**（**MIT**，仅参照，未复制源码）：`research-log-template.md`。
- 本包改动文件：
  - 修改：`plugins/dsh-engine/cases/workbench.js`（`CASE_COLUMNS` 追加 `context_json`/`context_revision`；导出 `MATTER_POSTURES`/`normalizeClientName`/`normalizePosture`/`normalizeMatterContext`；`save()` 写入上下文与结构化 `decisionState`；新增 `GET /workbench/matter-context`）
  - 修改：`plugins/dsh-engine/cases/nonlit.js`（`nonlit_projects` 补 4 列；新建 `project_folders`/`project_documents`/`project_threads`/`workspace_links` 四表；扩展 `kind` 白名单支持 `research`/`transaction`；实现 G014 `visited` 环检测与 `folder_cycle_broken`、文书链接/复制/批量移夹 CAS 409、>1000 全量目录、线程映射、上下文继承/覆盖、收藏/最近与 AI 工作区成品幂等保存/归档）
  - 修改：`plugins/dsh-engine/cases/index.js`（`docsImport` loopback 回调注入 `mountNonlit` 第三参，不可用返 `502 docs_unavailable`）
  - 修改：`plugins/dsh-engine/cases/client/cases-client-source.js` + 重建 `cases-client.js`（追加导出 `ProjectWorkbenchTab`/`ProjectFoldersTree`/`ProjectThreadsPanel`/`MatterContextForm`/`ProjectWorkspacePanel`/`CaseDocDrawer`）
  - 修改：`probes/absorb-P12.suite.mjs`（末尾追加 `section('P12-W50', ...)`）
- `docs-client.js` 仅核对未改（`verify_only`）。
- 未验证边界：真实 Electron/EXE 六组件走查与 `docs` `keepAlive` iframe 跳转实机验证、历史 `workspace/video` 9-slot concat / TSX CSS 夹具、真实模型对话与 `WP2.4`/`INH-02` 人工业务审查及 `GPL-3.0`/`AGPL-3.0`/`PolyForm-NC` 法务评估照实保留 `NOT_RUN`。


## P13-W44 知识派生面薄补：巡检候选与投影预览（U0250 主项 / U0254）（2026-12-23）

- **legal-sidecar-ref（Apache-2.0，沿用 `plugins/dsh-engine/knowledge/upstream/legal-sidecar-ref/LICENSE.txt`，不得改标 MIT）**：
  - 移植 `src/legal-sidecar-ref/knowledge_intelligence.py`（`likely_contradiction` / `detect_communities` / `_NEGATION`）至 `plugins/dsh-engine/knowledge/patrol.mjs`（保留 `P12-W19` 原有全部导出；追加 `likelyContradiction`、`semanticLint`、`detectCommunities`、`createPatrolService`，持久化同库 `knowledge.db` 的 `patrol_candidates`）。
  - 移植 `src/legal-sidecar-ref/projection/{builder,incremental}.py`（`identity`/`input_refs`/`authority`/`created/updated/deleted/unchanged` hash-level diff）至 `plugins/dsh-engine/knowledge/projections.mjs`（新增 `buildProjectionPreview`、`applyProjectionDiff`、`resolveProjectionAlias`、`createProjectionStore`、`activateProjection`，强制 `authority='derived'`，拒绝覆写手工页，失败保留旧已发布页）。
- **自有接线与 UI**：`plugins/dsh-engine/knowledge/client-api.mjs`（追加 `/patrol/candidates`、`/projections/preview`、`/projections/activate` 三条 POST 路由）、`package.json`（`files` 增 `projections.mjs`）、`client/knowledge-client-source.js` + 重建产物 `client/knowledge-client.js`。
- **未验证边界**：真实 Electron/EXE 知识库 UI 打开/启停与人工审核按钮联动、历史 `workspace/video` 9-slot concat / TSX CSS 夹具、语义矛盾准确率评估及外部真实向量检索联调均如实记 `NOT_RUN`。

## P14-W09 签署安全细节：收件人 OTP、文档级审计轨迹、有效期与来源 IP、拒签流（A0222 主项 / A0223、A0224、A0225）（2026-12-23）

- **esign-prep-ref（AGPL-3.0，沿用 `plugins/dsh-engine/docs/upstream/esign-prep-ref/LICENSE.txt`，不得改标 MIT）**：
  - 对照 `ContactBookSignupOtp.js`（10m 过期、60s 冷却、5 次尝试锁定、一次消费，随机源改 `node:crypto.randomInt` 只存 SHA-256 哈希）、`pdf/PDF.js` / `triggerEvent.js`（`Created`/`Viewed`/`Signed`/`Declined` 审计事件）、`DocumentAftersave.js`（`expiry_at` 与首 `origin_ip` 保护）、`declinedocument.js` / `PdfRequestFiles.jsx`（拒签事务与独立通知失败重试）。
  - 落点：`plugins/dsh-engine/docs/signatures.js`（保留 `P01-W16`/`P03-W53`/`P14-W08` 全部导出与路由；幂等扩表列；新增 `issueOtp`/`verifyOtp`/`viewRequest`/`extendExpiry`/`declineRequest`/`resendDeclineNotification`/`getAudit` 与 `/sign/{otp,verify,audit,extend,decline,decline/resend}` 路由）、`plugins/dsh-engine/docs/client/signatures-client.js` + 重建产物 `docs/client/index.js`（`data-p14-w09-security` 面板）。
- **未验证边界**：真实 SMTP 邮件投递（`P14-W12` 未就绪，本包走未配置具名 `503 smtp_not_configured` / 测试假 transport）、`P14-W05` 多人主账号会话（用本包资源会话列兜底）、Electron/EXE `docs-signing` 页打开/启停、历史 `workspace/video` 9-slot concat / TSX CSS 夹具、AGPL-3.0 法务复核均如实记 `NOT_RUN`。

## P14-W08 对外签署请求服务：请求/参与人/字段/事件主链与按序签署门（A0280 主项＋A0221/A0362，2026-12-23）

- **esign-prep-ref（AGPL-3.0，不得标为 MIT；原文 `LICENSE.txt` 保留于 `plugins/dsh-engine/docs/upstream/esign-prep-ref/LICENSE.txt`）**：
  - 涉及原文件：`apps/esign-prep-refServer/utils/workflowUtils.js` → `plugins/dsh-engine/docs/upstream/esign-prep-ref/workflow-utils.js`（补 `allowedActions` 参数、`isCompletionRelevant` 排除 `viewer`/`prefill` 及双开关头注）。
- **org-lifecycle-ref（AGPL-3.0，不得标为 MIT；仅借鉴请求/对手方/指派/撤销服务端状态机语义，零 Ecto/Postgres 复制）**：
  - 参考源：`lib/org-lifecycle-ref_doc/documents/signatures.ex`、`router.ex:561-575,659-668`。
- **自有接线修改**：
  - `plugins/dsh-engine/docs/signatures.js`（末尾追加 `normalizeSignerEmail`、`createSignWorkflowService`、`mountSignWorkflowRoutes` 与 `sign_requests`/`sign_participants`/`sign_fields`/`sign_events` 四表及 8 条 `/sign/*` 路由，未覆盖 `P01-W16`/`P03-W53` 已有函数）。
  - `plugins/dsh-engine/docs/index.js`（挂载 `mountSignWorkflowRoutes`，`/state` 增加 `sign_requests` 计数）。
  - `plugins/dsh-engine/docs/package.json`（`files` 登记 `upstream/esign-prep-ref/workflow-utils.js`）。
  - `plugins/dsh-engine/docs/client/{signatures-client.js,docs-client.js,index.js}`（追加 `RequestList`、`ParticipantEditor`、`SigningWorkflowPage`，注册 `docs-signing`「对外签署」，按 #32 重建，React external）。
  - `probes/absorb-P14.suite.mjs`（末尾追加 `section('P14-W08', ...)`）。
- **未验证边界**：外部签署商 DocuSign/Documenso（移交 `workspace/signing-providers.js` / `A0552`）、自签 P12/PKCS#7 验签、真实 Electron/EXE `docs-signing` 页面打开与启停、历史 `workspace/video` 9-slot concat / TSX CSS 夹具及 AGPL-3.0 发布前法务核查均如实记 `NOT_RUN`。


## P12-W12 案件台账·指派·著录扩展·财产线索·11 档状态推断·律师洞察·强制执行（A0428 主项 / A0349、A0350、A0437、A0491、A0565、LW27）（2026-12-23）
- **legal-rules-cn-refHybridSystem（MIT，`upstream/legal-rules-cn-ref-assignments/LICENSE.txt`）**：
  - `lawyer_assignment_service.py`、`contracts/models/party.py` → `plugins/dsh-engine/cases/assignments.js`（追加 `mountAssignments`、`setAssignments`、`syncFromContract`，保留原有 `createAssignments`；`manual`/`contract` 双来源不互覆盖、跨来源唯一主办 409）。
  - `client/models/property_clue.py`、`property_clue_service.py` → `plugins/dsh-engine/cases/parties.js`（追加 `CLUE_TEMPLATES`、`createPropertyClue`、`updatePropertyClue`、`deletePropertyClue`、`attachClueEvidence`、`mountPropertyClues`，保留原有 `/party-certificates`）。
- **case-collab-ref（PolyForm-Noncommercial-1.0.0，`upstream/case-collab-ref-status/LICENSE.txt`，不得改标 MIT）**：
  - `src/modules/litigation/lib/inferStatus.ts` → `plugins/dsh-engine/cases/case-status.js`（`STATUS_DEFS` 11 档、`inferCaseStatus`、`resolveCaseStatus`、`compareCasesByStatusThenTime`；`appeal_window` 仅输出「判决线索待确认」，绝不自动计算 15 天剩余或判定终局）。
  - `src-tauri/src/db/lawyer_insights.rs` → `plugins/dsh-engine/cases/workbench.js`（`buildInsights`：明确 `case_status` 枚举统计、30%/50% 集中度候选标签、`amount_cents` 整分统计无 NaN、未采集指标显式缺失、同快照 `dashboard-summary.insights` 与 `/insights` Markdown）。
- **dunning-billing-ref-org（AGPL-3.0，复用 `upstream/dunning-billing-ref-courts/LICENSE.txt`，仅结构与同步语义参照）**：
  - `EnforcementMeasure.java` 及伴生实体 → `plugins/dsh-engine/cases/enforcement.js`（`enforcement_titles`/`obligations`/`measures` 同库落地、`stable_key` 幂等、已完成/改期跳过并列 diffs、日程不可用返 `pending`、LW27 整分 BigInt 区分确认付款与争议口头付款且缺失生效日保持 `pending_review`；不迁入德国 750 欧/2 年/30 年规则或默认利率）。
- **juscite-stale-rules-ref-261205-v0.3.24（NONE / 无许可文件，仅字段语义引用未复制源码）**：
  - `@stale-rules-ref/db-schema/dist/sqlite/cases.js:30-38` → `plugins/dsh-engine/cases/workbench.js`（`CASE_COLUMNS` 扩五列与只读 `/workbench/research-gate`）。
- **客户端构建与探针**：`plugins/dsh-engine/cases/client/cases-client-source.js` 追加导出 `CaseMetaExtraFields`、`AssignmentsPanel`、`PropertyCluesPanel`、`WorkflowStageBar`、`InsightsPanel`、`EnforcementPanel` 并重建 `cases-client.js`；`probes/absorb-P12.suite.mjs` 追加 `P12-W12`。
- **未验证边界**：真实 Electron/EXE 六组件人工走查与插件启停、历史 `workspace/video` 9-slot concat / TSX CSS 夹具、DOCX 执行申请书跨插件导出、PolyForm-NC / AGPL-3.0 对外发布法务核查均如实标 `NOT_RUN`。
## P11-W54 律所 OA 集成（legal-rules-cn-ref JTN 闭包）：立案草稿／字段同步与 GUID 查询／盖章归档／半自动利冲预检（2026-12-23）
- 角色与成员：A0420（主项）、A0480、A0482、A0483（并入差异）；共享组 P11，拥有者 cases。
- 来源与许可（如实登记，**不得简化或改标为纯 MIT**）：
  - **legal-rules-cn-refHybridSystem**（**MIT + ADDITIONAL RESTRICTIONS，legal-rules-cn-ref附加限制条款，2026-11-29 起适用：含禁止打包对外提供服务等三项禁止性条款**）：
    - 原仓根 `LICENSE` 逐字节保留于 `packaging/assets-src/skills/law-firm-oa/LICENSE.txt`。
    - `packaging/assets-src/skills/law-firm-oa/scripts/jtn/` ← 原样复制 `backend/apps/oa_filing/services/oa_scripts/jtn/` 45 个 `.py` 文件（保留站点常量、字段映射与 DOM 步骤，不启动 Django/Redis）。
    - `packaging/assets-src/skills/law-firm-oa/scripts/oa_cli.py` ← 单次进程薄入口（stdin JSON → stdout `{stage,status,detail}` emit 协议，凭据仅驻当次内存、不入 argv/日志/产物，超时/取消杀进程树）。
    - `packaging/assets-src/skills/law-firm-oa/requirements.txt` ← 自 `backend/pyproject.toml` 锁定 `httpx[http2]==0.28.1`、`lxml==6.1.1`、`playwright==1.65.2`。
    - `plugins/dsh-engine/cases/oa.js` ← 保留 `P12-W52` 全部导出与路由，参照 `script_executor_service.py`（并发上限 2/取消/中断语义）与 `workspace/video.js` 追加 `createOaService` / `ensureOaJobsSchema` / `resolveDeepestAttachmentBinding` / 6 路由 / `oa_lookup` 只读工具。
- 本包改动文件：
  - 新增：`packaging/assets-src/skills/law-firm-oa/{LICENSE.txt,SOURCE.md,requirements.txt,SKILL.md,scripts/oa_cli.py,scripts/jtn/**}`（45 个 `.py`）
  - 修改：`plugins/dsh-engine/cases/oa.js`、`plugins/dsh-engine/cases/index.js`、`plugins/dsh-engine/cases/client/cases-client-source.js`（追加 `OaWorkflowPanel`）
  - 生成物：`plugins/dsh-engine/cases/client/cases-client.js`（按 #32 临时联接重建，React external）
  - 修改：`probes/absorb-P11.suite.mjs`（末尾追加 `section('P11-W54', ...)`）
- 未验证边界：真实律所 OA 登录/提交/盖章法律效力（UNKNOWN/NOT_RUN）、真实飞连客户端扫码、随包 Chromium 浏览器实际驱动（缺浏览器按 `browser_binary_missing` 具名提示）、Electron/EXE `OaWorkflowPanel` 真实界面走查与插件启停、历史 `workspace/video` 9-slot concat / TSX CSS 夹具、legal-rules-cn-ref附加限制条款对外发布法务评估照实保留 `NOT_RUN`。

## P14-W54 组织多租户（生命周期+租户级配置）与律所白标署名（A0570 主项 / A0506）（2026-12-23）
- **org-lifecycle-ref（AGPL-3.0，不得标为 MIT；原文 `LICENSE.md` 逐字节复制于 `plugins/dsh-engine/workspace/upstream/org-lifecycle-ref-org/LICENSE.txt`）**：
  - `lib/org-lifecycle-ref_doc/organisation/{enterprise,organisation}.ex`、`user/account.ex` → `plugins/dsh-engine/workspace/organizations.js`（`createOrganizationsService` / `mountOrganizationRoutes`：`organizations.sqlite` 共同元库、`create`/`rename`/`invite`/`revoke-invite`/`join`/`members`/`member-role`/`remove-member`/`transfer`/`request-delete`/`cancel-delete`/`confirm-delete`/`restore`/`switch`/`brand`/`signing`；最后 owner 保护、原子邀请消费、step-up、删除仅归档不 30 天销毁、切换返回 `needsRestart:true` 且拒在 dirty/作业时静默丢稿、证书仅存 `signingProfileId` 引用）。
- **esign-prep-ref（AGPL-3.0，不得标为 MIT；复用 `plugins/dsh-engine/docs/upstream/esign-prep-ref/LICENSE.txt`）**：
  - `apps/esign-prep-refServer/utils/brandContext.js` → `plugins/dsh-engine/docs/upstream/esign-prep-ref/brand-context.js`（六纯函数整取：移除 `process.env` 直读、远程 CDN/字体与营销默认，保留 `escapeHtml`/`colorToPdfRgb` 原算法）。
- **自有接线修改**：`plugins/dsh-engine/workspace/profile.js`（追加 `BRAND_FIELDS`/`readOrgProfile`/`saveOrgProfile` 及 `?organizationId=` 分支）、`workspace/index.js`、`workspace/package.json`、`workspace/client/workspace-client.js`（`OrganizationsPanel`/`OrgBrandCard` + 重建 `client/index.js`）、`shell-source/src/main/index.ts`（`pendingOrgDataRoot` + `JUSCITE_ORGANIZATIONS_DB`）、`shell-source/src/main/ipc.ts`（`org-activate-root`/`org-activation-status`）、`shell-source/src/shared/channels.ts`、`shell-source/src/shared/ds-gui-api.ts`、`shell-source/src/preload/index.ts`、`probes/absorb-P14.suite.mjs`。
- **未验证边界**：真实 Electron/EXE 整应用重启切换与 13 owner 实机隔离联调、真实 PFX 签署口令错/缺端到端联调、历史 `workspace/video` 9-slot concat / TSX CSS 夹具、AGPL-3.0 对外发布法务核查均如实标 `NOT_RUN`。

## P03-W12 PDF 标注查看器与签署核验面（2026-12-23）
- 角色与成员：A0099（主项）、A0070、A0215、A0273、A0393、A0507、U0061；共享组 P03，拥有者 docs / knowledge。
- 来源与许可（按业主口径 #60 如实保留，**不得重新标注为 MIT**）：
  - **research-tools-ref**（`plugins/office-pdf`）：仓库根目录 **AGPL-3.0**（已逐字节复制为 `plugins/dsh-engine/docs/client/vendor/research-tools-ref-pdf/LICENSE.txt`）+ 插件目录 **Apache-2.0**（`LICENSE` 与 `NOTICE`、`LICENSE-OFL.txt` 等第三方许可全部原样保留），完整 255 件自含资产（19.98 MB）已复制并写明 `SOURCE.md`。
  - **esign-prep-ref**（`VerifyDocument.jsx`）：**AGPL-3.0**（沿用 `plugins/dsh-engine/docs/client/upstream/esign-canvas-ref/LICENSE.txt`，原件已复制，并更新 `SOURCE.md`）；服务端 `docs/signing.js` 复用 `P03-W53` 的 `signatures.js` 与 `pdf-widgets.js`。
  - **docassemble**（**MIT**，仅引用 `parse.py:3297` / `pdftk.py:132` 字段递归遍历语义）。
  - **OpenContracts**（**MIT**，仅引用 `PdfAnnotatorWrapper.tsx` / `convert.ts` / `useViewerBindings.tsx` 受控坐标转换与 callbacks 语义）。
- 离线依赖说明：`pkijs@3.4.3` 与 `@os-legal/react-contract-annotate` 未安装于当前离线 `node_modules`，因此服务端真实 PKCS#7/CMS 验签通过本机随包 Python `cryptography 50.0.0` 实现（含 DER/ASN.1 `ByteRange` 重叠与越界检查、OID 白名单、`messageDigest` 比对、RSA/ECDSA 公钥验签、未签尾字节检测、过期自签链 `UNKNOWN` 及未比对 hash 时 `allGreen=false`），未伪造任何验证结论。
- 变动文件：
  - 新增：`plugins/dsh-engine/docs/signing.js`、`plugins/dsh-engine/docs/client/pdf-client.js`、`plugins/dsh-engine/docs/client/vendor/research-tools-ref-pdf/**`、`plugins/dsh-engine/docs/client/upstream/esign-canvas-ref/VerifyDocument.jsx`、`plugins/dsh-engine/knowledge/client/components/PdfJsPreview.tsx`。
  - 修改：`plugins/dsh-engine/docs/index.js`、`plugins/dsh-engine/docs/package.json`、`plugins/dsh-engine/docs/client/docs-client.js`、`plugins/dsh-engine/knowledge/client/knowledge-client-source.js`、`shell-source/src/renderer/src/components/knowledge-base/PdfJsPreview.tsx`、`shell-source/src/renderer/src/slots/plugin-client-boot.ts`、`probes/absorb-P03.suite.mjs`。
  - 生成物：`plugins/dsh-engine/docs/client/index.js`、`plugins/dsh-engine/knowledge/client/knowledge-client.js`（均经 `build-dsh-client.mjs` 重建，React 保持宿主 external）。
- 未验证边界：真实 Electron/EXE 窗口 CSP/file worker/wasm/Noto CJK 字体加载与选字引用跳转实测、历史 `workspace/video` 9-slot concat / TSX CSS 夹具、离线缺失 `pkijs@3.4.3` 的浏览器端直验以及 AGPL-3.0 对外发布法务审核均如实记 `NOT_RUN`。

## P03-W51 外部数据源与复核体验：DOCX 替换失败即整体失败、复核页双栏同步滚动、lawlib 只读适配（2026-12-23）
- 角色与成员：A0661（主项）、A1061、K0209（并入差异）；共享组 P03，拥有者 legal / workspace。
- 来源与许可（严守红线：**零读写私人仓 `legal-cn-anonymizer`**）：
  - **juscite-LegalTechCC-261206-v1.4.1**（**MIT**；既有随包资产 `packaging/assets-src/anonymizer-runtime/python/lcc/` 由 `P10-W60` 迁入）：本包仅在 `lcc_bridge.py` 增 `--rebuild-text` 开关、在 `lcc/contract_app_ui.py` 精修 `syncScroll`/`focusPair`（60ms 防重入锁与不可定位提示）。
  - **自有新增**：`plugins/dsh-engine/legal/sources/lawlib.js`（用户自备法条库只读 `node:sqlite` 适配器，`cn2num`/`parseArticleQuery`/`createLawlibSource`/`searchLawlib`）。
- 本包改动文件：
  - 新增：`plugins/dsh-engine/legal/sources/lawlib.js`
  - 修改：`plugins/dsh-engine/legal/{index.js,package.json}`、`plugins/dsh-engine/workspace/privacy.js`（`strictInPlace`/`--rebuild-text`/`used_mode`/`outputMode`/`rebuiltLabel`）、`packaging/assets-src/anonymizer-runtime/python/lcc_bridge.py`、`packaging/assets-src/anonymizer-runtime/python/lcc/contract_app_ui.py`、`probes/absorb-P03.suite.mjs`
- 未验证边界：私人仓 `legal-cn-anonymizer` 跨仓对接（待业主单独授权）、真实 Electron/EXE 下复核页浏览器渲染滚动走查、真实 131MB lawlib 全量库实测及历史 `workspace/video` 9-slot concat / TSX CSS 夹具照实保留 `NOT_RUN`。
## P13-W156 标注来源高亮（annotation-view）与 PDF 控件预填（pdf-widget-prefill）（2026-12-23）
- 角色与成员：U0317（主项）、U0307、U0314、U0324；共享组 P13，拥有者 docs。
- 来源与许可（按业主口径 #60 如实保留，**不得重新标注为 MIT**）：
  - **esign-prep-ref**（`Utils.js:1475-1488` `widgetDataValue`、`:4314-4383` `updateDateWidgetsRes`、`WidgetsValueModal.jsx:98-122` `isSave`）：**AGPL-3.0**（沿用 `plugins/dsh-engine/docs/client/upstream/esign-canvas-ref/LICENSE.txt`，并更新 `SOURCE.md`）。
  - **OpenContracts**（**MIT**，仅引用 `useViewerBindings.tsx` / `convert.ts` 受控来源高亮与坐标转换语义）。
- 变动文件：
  - 新增：`plugins/dsh-engine/docs/client/annotation-view.tsx`、`plugins/dsh-engine/docs/client/pdf-widget-prefill.jsx`。
  - 修改：`plugins/dsh-engine/docs/client/docs-client.js`、`plugins/dsh-engine/docs/client/upstream/esign-canvas-ref/SOURCE.md`、`probes/absorb-P13.suite.mjs`。
  - 生成物：`plugins/dsh-engine/docs/client/index.js`（经 `build-dsh-client.mjs` 重建，React external）。
- 未验证边界：真实 Electron/EXE 文书页点击来源高亮与双入口预填弹出、PDF 实际像素级重绘回读通道（归属待主审指定）、历史 `workspace/video` 9-slot concat / TSX CSS 夹具以及 esign-prep-ref **AGPL-3.0** 对外发布法务审核均如实记 `NOT_RUN`。

## P12-W22 文书跨案转移/复制＋签署六分类视图＋内置工作流单源＋模板资产 ZIP/provenance＋方法技能（2026-12-23）
- **workspace-review-ref（AGPL-3.0，原 `LICENSE.txt` 随附，不得改标 MIT）**：
  - `backend/src/lib/builtinWorkflowsData.json` → `plugins/dsh-engine/docs/upstream/workspace-review-ref/builtinWorkflowsData.json`（14 项 canonical JSON 原样复制：3 assistant + 11 tabular）。
  - `backend/src/lib/builtinWorkflows.ts`、`frontend/src/app/components/workflows/practices.ts` → `plugins/dsh-engine/docs/matrix.js`（`CHAT_BUILTIN_IDS` / `BUILTIN_PRACTICE_OPTIONS` / `listBuiltinWorkflows` / `getBuiltinWorkflow` / `mountBuiltinWorkflows`）。
  - `backend/src/routes/projects.ts:222-299`（`assign-or-copy`）+ **mike（MIT）** `documents.copyFiles.ts` → `plugins/dsh-engine/docs/docx.js`（`transferDocument` / `POST /docx/transfer`）。
- **esign-prep-ref（AGPL-3.0，复用 `docs/upstream/esign-prep-ref/LICENSE.txt`，不得改标 MIT）**：
  - `apps/esign-prep-ref/src/json/menuJson.js:82-139` → `plugins/dsh-engine/docs/signatures.js`（`SIX_VIEWS` / `listByView` / `mountSignatureViews`）与 `docs/client/signatures-client.js`（`VIEW_META` / `SignaturesView`）。
- **org-lifecycle-ref（AGPL-3.0，仅转写纯分派/必需项检查语义）**：
  - `lib/org-lifecycle-ref_doc/template_assets/template_assets.ex:178-272`、`global_file.ex:64` → `plugins/dsh-engine/docs/template-assets.js`（`previewTemplateAsset` / `importTemplateAsset` / `exportTemplateAsset` / `mountTemplateAssetRoutes`）。
- **acl-matrix-ref（AGPL-3.0，原 `LICENSE.txt` 随附，不得改标 MIT）**：
  - `docs/template-provenance.json`、`docs/template-license.md` → `plugins/dsh-engine/docs/upstream/prism/`；登记口 `docs/shelf.js`（`registerProvenance` / `getProvenance` / `/shelf/provenance`）。
- **legal-work-methods-ref（Apache-2.0）**：
  - `corporate-legal/skills/tabular-review/SKILL.md` → `packaging/assets-src/skills/legal-work-methods-refwork-methods/references/tabular-review-source.md`；保密标签三行声明（去自动特权断言）并入 `legal-work-methods-refwork-methods/SKILL.md` 与 `docs/shelf.js`（`applyWorkProductHeader`）。
- **workflow-schema-ref-workflows（MIT / Apache-2.0 说明见该目录 SOURCE.md）**：
  - `packaging/assets-src/skills/compare-documents/SKILL.md` 增补来源/工具映射与 `finnish-law-pack` 通用方法（多表不压一张、判决四列分列、`0.7` 自评不当校准正确率）。
- **自有接线与产物**：`docs/index.js`、`docs/client/{docs-client.js,index.js}`（按 #32 重建，React external）、`probes/absorb-P12.suite.mjs`（末尾追加 `section('P12-W22', ...)`）。
- **未验证边界**：真实 Electron/EXE 界面走查与启停、历史 `workspace/video` 9-slot concat / TSX CSS 夹具、AGPL-3.0 对外发布法务审查均如实记 `NOT_RUN`。

## P11-W55 法院送达与在线立案：外部账号加密存储／法院短信解析下载归案／送达全闭环编排／人民法院在线服务批填（2026-12-23）
- 角色与成员：A0410（主项）、A0415、A0418、A0422（并入差异）；共享组 P11，拥有者 cases,workspace。
- 来源与许可（如实登记，**不得简化或改标为纯 MIT**）：
  - **case-board**（**PolyForm Noncommercial License 1.0.0**；Required Notice: `Copyright © 2026 江苏case-collab-ref(无锡)律师事务所 · case-collab-ref (https://lawtools.top)`；原仓根 `LICENSE` 逐字节保留于 `plugins/dsh-engine/cases/upstream/court_filing_cli/LICENSE.txt`，商业用途须另获书面授权）：
    - `src-tauri/src/court_sms/mod.rs` → `plugins/dsh-engine/workspace/court-sms.js`（精确 origin 白名单、伪 PDF/HTML 拒收、pathnorm 受控路径、同来源 ID 去重、接收时间与送达认定分列）。
    - `standalone/court_filing_cli/` → `plugins/dsh-engine/cases/upstream/court_filing_cli/`（20 原文件 + `LICENSE.txt` + `SOURCE.md`；固定三处适配：stdin 凭据 + `--fixture` 离线模式、验证码答案脱敏与 `ddddocr` 缺装降级、上传/槽位失败非零退出并禁用自动地址/签章选择）。
  - **legal-rules-cn-refHybridSystem**（**MIT License + 附加限制条款 · ADDITIONAL RESTRICTIONS，2026-11-29 起适用**，含禁止打包对外提供服务、禁止转售、禁止向他人收费三项禁止性条款；原仓根 `LICENSE` 逐字节保留于 `plugins/dsh-engine/cases/upstream/legal-rules-cn-ref/LICENSE.txt`）：
    - `backend/apps/organization/models/credential.py` & `manual_captcha_service.py` → `plugins/dsh-engine/workspace/integrations.js`（仅追加 `createCourtAccountsService` / `mountIntegrations`，保留 `P14-W07` 全部导出；keychain 引用存储、团队可见不可改他人、≤5 批登录、日志脱敏）。
    - `backend/apps/automation/{models/court_sms.py,services/sms/*}` & `message_hub/services/{inbox_sms_bridge,transfer_notice}.py` → `plugins/dsh-engine/cases/upstream/legal-rules-cn-ref/notice-rules.py` 与 `plugins/dsh-engine/cases/incoming-notices.js`（10 态编排、600s 桶 SHA 去重、owner 隔离、多候选全量返回、下载签收分离、归档 partial 互斥、通知解耦、dry-run 恢复）。
- 依赖锁定：`packaging/assets-src/office-runtime/requirements-court-filing.txt`（`playwright>=1.40,<2.0`、`httpx>=0.27,<1.0`；`ddddocr` 可选）。
- 客户端与路由：`plugins/dsh-engine/workspace/client/workspace-client.js` 追加 `CourtAccountsPanel` 与槽位 `workspace-court-accounts`；`plugins/dsh-engine/cases/client/cases-client-source.js` 追加导出 `CourtDeliveryPanel`、`CourtFilingPanel`；`probes/absorb-P11.suite.mjs` 末尾追加 `section('P11-W55', ...)`。
- 未验证边界：真实法院账号登录、现网 `zxfw.court.gov.cn` 在线立案/送达下载、随包 Chromium 真机驱动、Electron/EXE 真实界面走查与插件启停、历史 `workspace/video` 9-slot concat / TSX CSS 夹具、PolyForm-NC 与legal-rules-cn-ref附加限制条款对外发布法务核查均照实标记 `NOT_RUN`。




## P12-W51 案件问答与上下文：绑定问答·技能产出版本链·上下文组装·项目路由确认·庭审模拟·分析框架（2026-12-23）
- **doc-practice-ref `v1.3.7`（无许可文件，未授予复制权；对外发布前待法务核查）**：
  - `out-tests/main/services/ai-assistant/{caseContextAssemblyService,caseContextAssembly.types,chunkFilterIntent}.js` → `plugins/dsh-engine/cases/context-assembly.js`（依赖注入适配、`sourceType:sourceId:revision:chunkId` 去重、正文/目的/历史分区、首块超预算节选与 `coverage`、规则过滤无 800ms 假旁路、跨案拒注入）。
- **stale-rules-ref `v0.3.24`（无许可文件，未授予复制权；对外发布前待法务核查）**：
  - `out/main/index.js`、`@stale-rules-ref/db-schema/dist/sqlite/skill-outputs.js` → `plugins/dsh-engine/cases/case-qa.js`（`case_threads`/`skill_outputs` 三链无环 409/作废保留引用/幂等采纳）与 `cases/project-routing.js`（`projectRouteScore`/`matchProjectRoute`、阈值 400、`confirmed`/`rejected`/`fixed`）。
- **expert-catalog-ref `v3.0.6`（产品模板 MIT，`electron-main.mjs` 参考无许可文件；对外发布前待法务核查）**：
  - `runtime/app/resources/product-templates/{plaintiff,judge,defendant}/` → `packaging/assets-src/skills/courtroom-{plaintiff,judge,defendant}/`（`SOUL.md` 加 frontmatter 成 `SKILL.md`，`template.json` 与 `skills/` 原样复制）与 `plugins/dsh-engine/cases/simulation.js`（公开/本方分层、`toolPolicy:'none'`、`isolationReady:false` 诚实标注、暂停/结束禁输出）。
- **case-reasoning-ref（无许可文件，未授予复制权；对外发布前待法务核查）**：
  - `backend/app/services/legal_reasoning/validator.py:50` → `plugins/dsh-engine/cases/case-reasoning.js`（`validateReasoningGraph`、`unknown_fid`、DFS `cycle`、禁未核法条正则引用、仅拦 `framework:'legal_reasoning'`）。
- **自有接线与产物**：`cases/index.js`、`cases/package.json`、`cases/client/{cases-client-source.js,cases-client.js}`（按 #32 重建，React external）、`shell-source/src/renderer/src/components/chat/FloatingComposer.tsx`（可选路由确认 props + 候选卡/固定徽标）、`probes/absorb-P12.suite.mjs`（末尾追加 `section('P12-W51', ...)`）。
- **未验证边界**：真实 Electron/EXE 界面走查（`FloatingComposer` 路由确认卡两分支与六组件页面）、真实 Pi 无工具侧会话与记忆隔离面（`P10-W04` 就绪后置 `isolationReady:true`）、历史 `workspace/video` 9-slot concat / TSX CSS 夹具、WP3.5 真实 LLM 产出、以及四家无许可上游仓对外发布法务审查均如实记 `NOT_RUN`。

## P05-W22 案件证据检索溯源与项目落稿：卷宗页范围检索、grounded 块净化、非诉项目聊天关联、会话导出 Markdown 底稿（2026-12-23）
- 角色与成员：A0231（主项）、A0608、K0111、K0438（并入差异）、U0188（裁定不做·负向验收）；共享组 P05，拥有者 cases,docs,workspace。
- 来源与许可（如实登记，**均无许可文件 / NONE，禁止改标为 MIT**）：
  - **R5-defense-ref-受控会话 & assets**（**NONE / 无许可文件**，只引用语义未复制原码）：`openapi.json` `#/paths//api/evidence/search` 与 `pdfNavigation` `f/s` 页号语义 → `plugins/dsh-engine/cases/index.js`（`GET /evidence/search` 增强 `{sourceId,revision,volumeId,physicalPageRange,quote,hitType,fullVolumeRead,staleRevisionNotice}` + `GET /evidence/resolve-hit`）。
  - **juscite-stale-rules-ref-261205-v0.3.24**（**NONE / 无许可文件**，未授予复制权；对外发布前须自有或另获授权）：`out/main/index.js`（31357–31369 / 32187–32217 / 32285–32299）→ `plugins/dsh-engine/cases/analysis.js` 追加 `SRC_ANCHOR_RE`/`normalizeGroundedBlocks`/`latestGroundedBlockIds`/`extractSrcAnchors`/`stripInvalidAnchors`/`sanitizeGroundedAnswer`（修复原 32297 异常返回原文缺陷：读块失败保留正文但剥锚并记 `block_read_failed`）。
  - **upstream-doc-ref**（**NONE / 无许可文件**，未授予复制权；对外发布前须自有或另获授权）：
    - `out-tests/main/services/ai-assistant/conversationExportMarkdown.shared.js` → `plugins/dsh-engine/docs/upstream/doc-practice-ref/services/ai-assistant/conversationExportMarkdown.shared.js`（原样复制 + `SOURCE.md`）。
    - `out-tests/main/services/ai-assistant/conversationExportService.js` → `plugins/dsh-engine/docs/upstream/doc-practice-ref/services/ai-assistant/conversationExportService.js`（薄换注入接口 + `AbortSignal` 取消保护）。
    - `out-tests/renderer/src/components/chat/export/ConversationExportDialog.js` → `plugins/dsh-engine/workspace/client/components/ConversationExportDialog.js`（改写 `h()` 接 `POST /api/juscite-docs/export/conversation`）。
- 负向验收与主档复用（U0188/K0438）：未搬移 research-tools-ref `service/src/storage` 172 件/80 repository，未建第二会话库；复用 `P12-W50` `nonlit.js` 既有 `project_documents`/`project_threads` 表，新增 `GET /nonlit/projects/documents/read` 拦截跨项目默认读取（`403 doc_cross_project_denied`）。
- 其他接线：`plugins/dsh-engine/workspace/sessions.js` 追加 `recordCommittedMessage`/`getCommittedMessagesWithRefs`；`plugins/dsh-engine/docs/index.js` 追加 `POST /export/conversation`、`POST /documents/save-draft`；`cases-client-source.js` 追加导出 `EvidenceSearchHitRow`/`GroundedSanitizePanel`/`ProjectDocsChatPanel`；`workspace-client.js` 引入 `ConversationExportDialog`；`probes/absorb-P05.suite.mjs` 末尾追加 `section('P05-W22', ...)`。
- 未验证边界：真实 Electron/EXE 界面走查（`ConversationExportDialog`/检索跳页/`GroundedSanitizePanel`）与插件热启停、真实 PdfJs 文字层 quote 高亮定位（依赖 `P05-W57` 未就位回第 1 页并如实标注）、历史 `workspace/video` 9-slot concat / TSX CSS 夹具、`NONE` 无许可来源对外发布前法务核查均如实标记 `NOT_RUN`。


## P04-W09 文档比对与版本对照（红线比对/双版本明细/多文对照表）（2026-12-23）
- 角色与成员：A0023（主项）、A0078（主项）、A0093（verify）、A0141、A0149、A0173、R004；共享组 P04，拥有者 docs。
- 来源与许可（按业主口径 #60 如实保留，**不得改标为 MIT**）：
  - **ooxml-redline-ref**（`version-compare.ts` / `redline-round-trip.ts` / `docxodus.ts`）：**GPL-3.0**（直接复用 `P03-W02` 既有 `upstream/ooxml-redline-ref/` 纯闭包与 `docxodus 14.3.0`，未复制第二份引擎）。
  - **workflow-schema-ref-workflows**（`compare-documents/SKILL.md`）：**Apache-2.0**（在 `P12-W22` 已建 `packaging/assets-src/skills/compare-documents/SKILL.md` 末尾追加 `P04-W09`/`A0078` 规则，未覆盖原文）。
  - **ms-word-addin**（`compare.ts` / `compareDiff.ts`）：**Apache-2.0**（适配方向/待决修订提示/DTO 语义入 `docs/comparison.js`）。
  - **org-lifecycle-ref**（`documents.ex:1027,1056`）：**AGPL-3.0**（仅引用「任意两版选择+某版对前版」交互语义）。
  - **doc-practice-ref**（`aiRiskAnalyzer.js` / `fileCompare.js`）：**NONE / 无许可文件**（仅引用风险列与 `diff_id` 越界 `unlocated` 语义）。
- 变动文件：
  - 修改：`plugins/dsh-engine/docs/review-worker.py`（`compare` 增 `diff_id`/`source`）、`plugins/dsh-engine/docs/comparison.js`（追加 `diffsWithStableIds`/`resolveCompareSide`/`runCompare`/`multiDocTableInputs`）、`plugins/dsh-engine/docs/review.js`（更新 `contract_compare` 工具描述与可选参数）、`plugins/dsh-engine/docs/index.js`（挂载 `/comparison/run`、`/comparison/table`、`version_compare` 工具）、`packaging/assets-src/skills/compare-documents/SKILL.md`、`plugins/dsh-engine/docs/client/docs-client.js`、`probes/absorb-P04.suite.mjs`。
  - 生成物：`plugins/dsh-engine/docs/client/index.js`（经 `build-dsh-client.mjs` 重建，React external）。
- 未验证边界：真实 Word 桌面端打开红线 DOCX 目视核验、真实 Electron/EXE 三个面板（`ComparisonPanel`/`VersionComparePanel`/`MultiDocTablePanel`）交互走查与插件启停、历史 `workspace/video` 9-slot concat / TSX CSS 夹具、以及 GPL-3.0/AGPL-3.0/doc-practice-ref 无许可文件对外发布前法务审查均如实记 `NOT_RUN`。


## P14-W10 服务端签署盖章与完成证书：flatten+P12 数字签名、证书 PDF 自再签（2026-12-23）
- **esign-prep-ref（AGPL-3.0，全文见 docs/upstream/esign-prep-ref/LICENSE.txt，不得改标为 MIT）**：
  - pps/esign-prep-refServer/cloud/parsefunction/pdf/Placeholder.js → plugins/dsh-engine/docs/upstream/esign-prep-ref/Placeholder.js（原文整文件保留，仅作 ESM .js 扩展名核对）。
  - pps/esign-prep-refServer/cloud/parsefunction/pdf/PDF.js:310-384,497-524 → plugins/dsh-engine/docs/upstream/esign-prep-ref/pdf-process.js（processPdf、signPdfWithP12、erifySignedPdfBytes、generateSyntheticP12）。
  - pps/esign-prep-refServer/cloud/parsefunction/pdf/GenerateCertificate.js:18-486 → plugins/dsh-engine/docs/upstream/esign-prep-ref/GenerateCertificate.js（GenerateCertificate、generateSignedCertificate）。
- **离线依赖适配说明**：当前离线环境未安装 @signpdf/placeholder-pdf-lib、@signpdf/signer-p12、@signpdf/signpdf、pdf-lib、@pdf-lib/fontkit、
ode-forge（原 esign-prep-refServer/package.json 版本范围见 docs/upstream/esign-prep-ref/SOURCE.md）；服务端压平与 dbe.pkcs7.detached 数字签名沿 P03-W12 同路线采用随包 Python pymupdf + cryptography 50.0.0，完成证书渲染采用 
eportlab + 本地 CJK 字体，并直接复用 docs/signing.js 的 erifyPdfSignatureBytes 执行真实 PKCS#7 数学验签；临时目录使用 os.tmpdir() + 
andomUUID() 并在 inally 清理；拒绝客户端伪造 isQES 与重写已签 PDF。
- **自有接线与产物**：plugins/dsh-engine/docs/signatures.js（inalize、
etryCertificate、单飞互斥列 inalizing、sign_artifacts 表、doc_signature_requests 同步、POST /sign/finalize 与 POST /sign/certificate/retry）、plugins/dsh-engine/docs/package.json（iles 数组追加三份文件）、probes/absorb-P14.suite.mjs（末尾追加 section('P14-W10', ...)）。
- **未验证边界**：真实 CA/QES 法律效力、离线缺失 @signpdf/*/pdf-lib/ontkit/
ode-forge 依赖安装运行、真实邮件发送、以及 AGPL-3.0 对外发布法务审核均如实记 NOT_RUN。
## P13-W53 立案环境一键安装（仅环境检测与修复；不含自动网上立案执行）（2026-12-23）
- **case-board（PolyForm-Noncommercial-1.0.0，原 `LICENSE.txt` 随附，不得改标 MIT）**：
  - `standalone/court_filing_cli/env_check.py` → `plugins/dsh-engine/cases/upstream/court_filing_cli/env_check.py`（保留 `collect()`/`main()`，新增 `check_environment()` 与 `--jsonl` 逐行 JSON 事件输出；未改 `filing_steps.py`/`sites/` 任何业务逻辑）。
  - `src-tauri/src/court_filing_env.rs:1-13` → `plugins/dsh-engine/cases/court-filing.js`（追加 `COMPONENTS`、`ensureCourtFilingJobsSchema`、`createCourtFilingEnvService`：7 组件哨兵、60s 缓存、`court_filing_jobs` 表重启置 `interrupted`、并发 `409 installation_busy`、`taskkill /T /F` 取消保留已装组件、`filingExecution:'NOT_RUN'` 与固定免责声明；挂 `/court-filing/{report,install,cancel,env-jobs}`）。
- **自有接线与产物**：`cases/index.js`（传入 `db` 与 `assertOutbound`）、`cases/client/{cases-client-source.js,cases-client.js}`（`CaseApplication` 追加 `['filing-env','立案环境']` 页签与 `CourtFilingEnvTab`，按 #32 重建，React external）、`probes/absorb-P13.suite.mjs`（末尾追加 `section('P13-W53', ...)`）。
- **未验证边界**：真实 pip 国内源/Chromium 大文件下载、真实随包 Python 启动 `about:blank` 10s、Electron/EXE 页签走查与启停、历史 `workspace/video` 9-slot concat / TSX CSS 夹具、法院登录/填单/提交（明确不在产品范围，恒 `NOT_RUN`）及 PolyForm-NC 对外商用前法务审查均如实记 `NOT_RUN`。

## P13-W155（文书生成与资产：统一生成对接 / PPT 生成 / workflow-schema-ref 与内置工作流资产 / 模板包预检 / 安全输入回归）

- **mike**（**MIT**，Copyright (c) 2026 Open Legal Products, Inc.）：
  - ackend/src/modules/chat/engine/tools/documentOps.ts（pptTextParagraphs / pptShape / uildPptxPresentation）→ plugins/dsh-engine/docs/pptx.mjs
  - 适配：去 TS 类型与 S3/Postgres 持久函数，元数据改 Juscite，空 slides 抛 PptxEmptyError 不生成假内容，长中文按框拆页并返回 overflow/warnings 不静默截断，保留完整 XML <>&"' 转义，持久化经 saveBytes 回调落 <exportsDir>/pptx/ 并登记 doc_versions。
- **workflow-schema-ref-workflows**（**Apache-2.0**；含源自 mike-workflows 的 proofread **MIT**，原样保留根 LICENSE、NOTICE、PROVENANCE.md、	hird-party-licenses/，未改标 MIT）：
  - 整目录（剔除 .git/）→ packaging/assets-src/skills/workflow-schema-ref-workflows/（7 份 assistant + 1 份 tabular = 8 份工作流资产 + schema；登记见同目录 SOURCE.md）。
- **workspace-review-ref**（**AGPL-3.0**，由 P12-W22 置入并保留 LICENSE.txt/SOURCE.md，未改标 MIT）：
  - plugins/dsh-engine/docs/upstream/workspace-review-ref/builtinWorkflowsData.json：仅把两处旧宿主工具指令（generate_docx / section.table）映射为现 docs doc_export（orientation: 'landscape'）/ sections[].table，14 件（3 assistant + 11 tabular）其余内容逐字保留。
- **case-reasoning-ref**（**NONE / 无许可文件**，仅并入验收对照，主体实现归 P03-W14）：
  - legal_opinion.py 未在本包重复复制。
- **org-lifecycle-ref**（仅语义参考编写合成回归向量，未整文件搬运源码）：
  - plugins/dsh-engine/docs/template-fields-safe.js、plugins/dsh-engine/docs/test/org-lifecycle-ref-template-inputs.test.js（引号/控制字符剥离保留、字面量 
ead('/etc/passwd') 无执行、缺签名图清空绝对路径且不伪造已签状态）。
- 自建资产与接线：
  - packaging/assets-src/skills/legal-writing-style/SKILL.md（TEAM_WRITING_STYLE 四结构、默认中国法场景、用户确认版本覆盖与未登录禁写共享说明）。
  - plugins/dsh-engine/docs/index.js（
enderFromCase / savePptxSlideDeck / listPptxSlideDecks / 
eadPptxSlideDeck 与 POST /templates/render-from-case、POST /pptx/generate、GET /pptx/list、GET /pptx/download）。
  - plugins/dsh-engine/docs/template-assets.js（补充 metadata.layout 引用缺失检查，使 U0354 预览/导入返回缺项报告且不建空模板）。
  - plugins/dsh-engine/docs/client/docs-client.js（追加导出 CaseTemplateRenderPanel、PptxGeneratorPanel）。
  - probes/absorb-P13.suite.mjs（末尾追加 section('P13-W155', ...)）。
- 许可声明：各外部来源严格按原许可登记，未把 Apache-2.0 / AGPL-3.0 / NONE 改标为 MIT。


## P12-W17 目录统计直答、六类实体 @提及与案件研究页稳定投影（2026-12-23）
- **OpenContracts（MIT，全文见 workspace/upstream/opencontracts/LICENSE.txt）**：
  - config/graphql/search_queries.py（六个 mention resolver、AgentConfigurationService.search_mentionable_agents@589、Left("content", 400)@707、label_match 优先排序、范围/可见过滤）→ plugins/dsh-engine/workspace/mentions.js、plugins/dsh-engine/workspace/mentions-client.js（数据面全部换接本机 owner 只读接口，不搬 Strawberry/Guardian/Postgres；未配多人目录返回 single_user_mode 且不泄露凭据；URL 宿主白名单生成）。
- **law-review-local / evidence-fmt-ref（MIT，仅参考语义未整文件复制）**：
  - pp/retrieval/search.py:117（statistics_answer）→ plugins/dsh-engine/workspace/documents.js（追加 caseDocumentsStats：三分母分列、排除派生稿、已解析/未知页数分列、零模型调用、固定脚注「不证明完整阅卷」）。
- **本机扩展（A1181）**：plugins/dsh-engine/workspace/index.js（uildResearchProjection 挂载于既有 GET /research：pageId='research:'+caseId、
esearch_case_mismatch 拒绝他案内容、零写入零 Markdown 生成）。
- **自有接线与产物**：plugins/dsh-engine/workspace/index.js（/mentions、/documents/stats、mention_search、case_documents_stats）、plugins/dsh-engine/workspace/package.json、plugins/dsh-engine/workspace/client/{workspace-client.js,index.js}、shell-source/src/renderer/src/components/chat/FloatingComposer.tsx（可选 onAttachEntityMentions 透传槽位）、probes/absorb-P12.suite.mjs（末尾追加 section('P12-W17', ...)）。
- **未验证边界**：真实 Electron/EXE 界面走查与启停、FloatingComposer 真机中文 IME 候选按键交互、历史 workspace/video 9-slot concat / TSX CSS 夹具均如实记 NOT_RUN。

## P05-W58 被执行人调查 P1/P2：风险评估报告与深挖递归查询（2026-12-23）
- **case-board（PolyForm-Noncommercial-1.0.0，原 `LICENSE` 随附 cases/upstream/*/LICENSE.txt，不得改标 MIT）**：
  - `src-tauri/src/yuandian/{orchestrator,risk_assessment,artifact_binding,deep_dive}.rs` → `plugins/dsh-engine/cases/execution-investigation.js`（保留 P02-W50 与 P04-W08 既有导出与路由；追加 JS 移植：looksLikeEnterprise/nnualReportYears/extractTargetSubjects/hasAggregationData/computeNeedList/
ormalizeCaseNo/personCoverageNotice/uildDigHints/alidateAssessmentOutput/
enderDigHintsMd/uildCallPlan/ensureYuandianTables/loadP1/publishP1Atomic/publishDeep/loadFullInputs/
unP1Assessment/
unDeepDive/getYuandianStatus/mountYuandianInvestigation；不搬原 Rust 直连 Key/模型网关、不沿用 `mtime` 最新文件兜底与自然人伪已查完占位）。
- **自有接线与产物**：`cases/index.js`（挂载 `mountYuandianInvestigation` 至 `/api/juscite-cases/execution-investigation/yuandian/{plan,p1,p2,cancel,status}` 并注册 `yuandian_p1_plan`/`yuandian_p1_status`）、`cases/client/{cases-client-source.js,cases-client.js}`（`YuandianInvestigationPanel` 挂入 `ExecutionInvestigationPanel`，按 #32 重建，React external）、`probes/absorb-P05.suite.mjs`（末尾追加 `section('P05-W58', ...)`）。
- **未验证边界**：真实元典/外部 MCP 付费接口联调与计费核对、真实 Pi 模型生成风险评估正文质量、Electron/EXE 界面走查与插件启停、历史 `workspace/video` 9-slot concat / 合成 TSX CSS 夹具、以及 PolyForm-Noncommercial-1.0.0 对外商用前法务审查均如实记 `NOT_RUN`。

## P14-W12 批量签署发送、签署事件通知邮件链与自动催签提醒（2026-12-23）
- 角色与成员：A0503（主项）、A0277、A0444、C032；共享组 P14，拥有者 docs / butler。
- 来源与许可（按业主口径 #60 如实保留，**不得改标为 MIT**）：
  - **esign-prep-ref**（`createBatchDocs.js:14-32,45-88`、`pdf/PDF.js:155-309`、`DocumentAftersave.js:64-70`、`DocumentBeforesave.js:25-27`）：**AGPL-3.0**（沿用 `plugins/dsh-engine/docs/upstream/esign-prep-ref/LICENSE.txt`，新增 `batch-signing.js` 并更新 `SOURCE.md`）。
- 变动文件：
  - 新增：`plugins/dsh-engine/docs/upstream/esign-prep-ref/batch-signing.js`。
  - 修改：`plugins/dsh-engine/docs/signatures.js`（`ensureBatchAndReminderSchema`/`createBatchAndReminderService`/`mountBatchAndReminderRoutes`）、`plugins/dsh-engine/docs/package.json`、`plugins/dsh-engine/docs/client/signatures-client.js`、`plugins/dsh-engine/butler/notifications.js`（`docs-sign-reminder` 来源与 `projectSignReminders`）、`plugins/dsh-engine/docs/upstream/esign-prep-ref/SOURCE.md`、`probes/absorb-P14.suite.mjs`。
  - 生成物：`plugins/dsh-engine/docs/client/index.js`（经 `build-dsh-client.mjs` 重建，React external）。
- 未验证边界：真实 SMTP 出站投递与 `cases/mail.js` 真实网络联调、真实 Electron/EXE 三个面板走查与插件启停、历史 `workspace/video` 9-slot concat / TSX CSS 夹具、以及 esign-prep-ref **AGPL-3.0** 对外发布前法务审核均如实记 `NOT_RUN`。


## P06-W53 会话导出 docx/pdf、回答校验三件套与客户端界面小件（2026-12-23）
- **upstream-doc-ref（NONE / 无许可文件 — 未授予复制权，禁止改标为 MIT）**：
  - out-tests/main/services/ai-assistant/citationBindingService.js、nswerValidationService.js → plugins/dsh-engine/docs/upstream/doc-practice-ref/services/ai-assistant/（修三缺陷：列全全部未覆盖 required 含 partial、异常返 degraded 非 PASS、接 erifyQuoteBack 逐字回核与旧版/空 ID 拦截）。
  - conversationExportService.js（既由 P05-W22 建）：修原 writeFileSync 失败 
mSync(targetPath) 毁旧文件缺陷——改写临时文件 + 失败仅清临时文件 + export_target_exists 守卫 + 原子 
enameSync。
  - workspace/client/components/ConversationExportDialog.js（既由 P05-W22 建）：增加 DOCX / PDF（未就绪自动禁用） / Markdown 格式切换并接 POST /api/juscite-docs/export-conversation。
- **mike（MIT）**：仅参考 packages/ui/src/EditCardsSectionUI.tsx 折叠结构（单卡直显/多卡折叠），合入 plugins/dsh-engine/docs/client/docs-client.js 
enderEditCardsGroup。
- **workspace-review-ref（AGPL-3.0）**：仅参考 AssistantMessage.tsx:209-298 EditCardsSection 组卡交互与部分失败汇总 done/total 语义（未搬整页）。
- **esign-prep-ref（AGPL-3.0）**：仅参考 pps/esign-prep-ref/src/components/ColumnSelector.jsx 与 Report.jsx 偏好加载/保存逻辑，合入 plugins/dsh-engine/docs/client/docs-client.js loadColumnPrefs/saveColumnPrefs/
enderColumnSelector（对外发布前待法务核查）。
- **自有接线与产物**：plugins/dsh-engine/docs/index.js（POST /export-conversation、POST /answers/validate、nswer_validate 工具带 exec.signal、nswer_validations 表）、plugins/dsh-engine/docs/client/{docs-client.js,index.js}、plugins/dsh-engine/workspace/client/{workspace-client.js,index.js}、probes/absorb-P06.suite.mjs（末尾追加 section('P06-W53', ...)）。
- **未验证边界**：原生 PDF 渲染分支（当前环境未注入 
enderDocxToPdf 时对话框禁用 PDF 并返回 501 pdf_unavailable）、真实 Electron/EXE 界面走查与启停、历史 workspace/video 9-slot concat / TSX CSS 夹具、以及 NONE/AGPL-3.0 许可对外发布前法务审核均如实记 NOT_RUN。

## P05-W81 研究报告续写与检索日志：调研报告完整性判定与自动延续、法律检索人机共读日志（2026-12-23）
- **upstream-doc-tools（PolyForm-Noncommercial-1.0.0，原 `LICENSE` 已复制到 `docs/upstream/upstream-doc-tools/LICENSE.txt`，不得改标 MIT）**：
  - `apps/desktop-upstream-doc-tools/upstream-doc-tools/src/loop/legal-research-workflow.ts` → `plugins/dsh-engine/docs/upstream/upstream-doc-tools/legal-research-workflow.mjs`（去 TS 类型转 ESM，保留全部导出函数）。
- **research-tools-ref（MIT，随包许可与 NOTICE 见 `packaging/assets-src/skills/legal_research/references/research-tools-ref/`）**：
  - `plugins/legal-research/legal-research/references/research-log-template.md` → `packaging/assets-src/skills/legal_research/references/research-tools-ref-research-log-template.md`（正文原样保留，仅将相对 SKILL 引用改为 `../SKILL.md`）。
- **自有接线与胶水**：`docs/research-report.js`（结构/来源分列、至多 5 轮受控续写、取消/新要求即时中止、	oolPolicy:'none'）、`docs/shelf.js`（`research_report_states` 三类字段读写）、`docs/index.js`（`POST /research-report/continue` 与 `GET /research-report/status`）、`docs/package.json`、`workspace/research-log.js`（受控 `logs/` 目录、批注保护、外部修改 `log_changed` 冲突拒绝、30 天重核策略、非 ENOENT 读错具名保文件）、`workspace/index.js`（`logs` 元数据与既有两工具/两 API 的 `log` 分支）、`workspace/package.json`、`packaging/assets-src/skills/legal_research/SKILL.md`、`probes/absorb-P05.suite.mjs`（末尾追加 `section('P05-W81', ...)`）。
- **未验证边界**：真实 Pi 模型受控续写正文质量、真实法规/案例库在线检索与引文核验、Electron/EXE 界面走查与插件启停、历史 `workspace/video` 9-slot concat / 合成 TSX CSS 夹具、以及 upstream-doc-tools `PolyForm-Noncommercial-1.0.0` 对外商用前法务审查均如实记 `NOT_RUN`。

## P14-W11 收件人在线签署页、签署人/角色列表管理与草稿状态路由（2026-12-23）
- **esign-prep-ref（AGPL-3.0，全文见 docs/upstream/esign-prep-ref/LICENSE.txt，不得改标为 MIT）**：
  - pps/esign-prep-ref/src/components/pdf/DraftDocument.jsx:50-86 → docs/client/signatures-client.js（
outeDraftState 六分支映射，明确终态优先于布尔组合，绝不无限 loading）。
  - pps/esign-prep-ref/src/components/pdf/RecipientList.jsx:39-86、SignerListComponent.jsx → docs/client/signatures-client.js（
eorderRecipientsImmutable 修复原地 .sort() 缺陷为 [...signerPos].sort，保持 prefill 独立；RecipientListPanel）。
  - pps/esign-prep-ref/src/pages/PlaceHolderSign.jsx、PdfRequestFiles.jsx:524,673-695 → docs/client/signatures-client.js（RecipientSignPage，画布控件未挂接时诚实降级字段行表）。
- **自有接线与产物**：plugins/dsh-engine/docs/signatures.js（getParticipantView + GET /sign/view 严格过滤隐藏字段不入响应体；submitAction 支持 
equestRevision CAS 409 返回 latestRequest、alues 越权 403 与必填精确定位 400、推进 
ow_revision；
eorderParticipants + POST /sign/participants/reorder 拒已发改顺序 409 
eorder_requires_new_revision）、plugins/dsh-engine/docs/client/{docs-client.js,index.js}（按 #32 临时联接重建，React external）、probes/absorb-P14.suite.mjs（末尾追加 section('P14-W11', ...)）。
- **未验证边界**：真实 Electron/EXE 双窗口页面交互与插件启停、cases /contacts 跨插件联调（当前保留手工输入降级）、P03-A0296 画布叠加交互（降级字段行表）、历史 workspace/video 9-slot concat / TSX CSS 夹具、以及 esign-prep-ref **AGPL-3.0** 对外发布前法务审核均如实记 NOT_RUN。
## P14-W13 API 建档、预签名 URL 外发分享与外部签章递送归档（2026-12-23）
- 角色与成员：A0504（主项）、A0629（verify）、C033、C034、C035、C072（negative）、G006（verify）；共享组 P14，拥有者 docs / runtime。
- 来源与许可（按业主口径 #60 如实保留，**不得改标为 MIT**）：
  - **esign-prep-ref**（`createDocumentFromApp.js:4-51`）：**AGPL-3.0**（沿用 `plugins/dsh-engine/docs/upstream/esign-prep-ref/LICENSE.txt`，更新 `SOURCE.md`）。
  - **org-lifecycle-ref**（`docusign.ex:189-211`）：**AGPL-3.0**（仅引用递送状态与回执归档语义）。
  - **mike**（`downloadTokens.ts`）：**MIT**（仅作负向验收对照）。
- 变动文件：
  - 新增：`plugins/dsh-engine/docs/share-provider.js`。
  - 修改：`plugins/dsh-engine/docs/signatures.js`、`plugins/dsh-engine/docs/index.js`、`plugins/dsh-engine/docs/package.json`、`plugins/dsh-engine/docs/client/docs-client.js`、`plugins/dsh-engine/docs/upstream/esign-prep-ref/SOURCE.md`、`probes/absorb-P14.suite.mjs`。
  - 生成物：`plugins/dsh-engine/docs/client/index.js`（经 `build-dsh-client.mjs` 重建，React external）。
- 未验证边界：真实 S3/对象存储服务联调、真实 DocuSign/Documenso 云端协议（由 workspace `A0552` 承载）、真实 Electron/EXE 三个面板走查与插件启停、历史 `workspace/video` 9-slot concat 夹具、以及 esign-prep-ref/org-lifecycle-ref **AGPL-3.0** 对外发布前法务核查均如实记 `NOT_RUN`。


## P05-W20（技能方法资产并入与选用：六助手方法、52 法务技能目录、中文法学引注 Skill、方法条目库）

- **upstream-doc-ref**：
  - 
esources/skills/legal/chinese-legal-citation/（**MIT License**，法学引注手册 Skill Contributors，原样保留 LICENSE 及全部 10 份 
eferences/）→ packaging/assets-src/skills/chinese-legal-citation/SKILL.md（仅末尾追加宿主接线/修订约束：工具名映射、docs 原件编辑/清单交付、纯解释与法源分流、comment_only、唯一定位不误改、格式通过不冒法律已核）。
  - 14 份具体工作稿/格式规范变体（doc-practice-ref52方法-逐份合并.json，**NONE / 无许可文件**，按业主 2026-12-08 拍板照搬登记，未改标 MIT）→ 各现 Skill 的 
eferences/doc-practice-ref/*.md（适配：law_search→search_laws、删「单次检索即覆盖全部」虚假保证与无条件禁补查、gent_current_case_retrieval/gent_validate_answer 按同名调用未注册则如实不可用）。
- **upstream-legal-ref**（**NONE / 无许可文件**，按业主 2026-12-08 拍板照搬登记，未改标 MIT）：
  - 
esources-extras/app/.opencode/agent/{upstream-legal-ref,upstream-legal-ref-doc,upstream-legal-ref-evidence,upstream-legal-ref-precedent,upstream-legal-ref-statute,upstream-legal-ref-schedule}.md → 仅增量追加至 packaging/assets-src/skills/{legal-case-analysis,document_drafting,evidence_evaluation,case_retrieval,legal_research,legal_time_management}/SKILL.md 末尾（工具名映射、替换旧禁写指令为 docs 提案/接受拒绝，legal_research/SKILL.md 不重写既有正文）。
- **legal-work-methods-ref**（**Apache-2.0**，保留根 LICENSE 原样）：
  - 按 CFL151-方法原件逐份接法.json source_files_to_copy（315 文件）补齐 packaging/assets-src/skills/legal-work-methods-refwork-methods/references/upstream/。
- **defense-ref / Memory Palace 方法条目**：
  - plugins/dsh-engine/skills/assets.js 追加 searchMethodEntries、
eadMethodEntry、importMethodEntry、
emoveMethodEntry（复用既有 upstream/defense-ref/methodology.json 与 method-entries/，空库返空、未审内容标 legalVerified:false、移除不影响记忆与案件材料）。
- **客户端方法选择器与探针**：
  - plugins/dsh-engine/skills/client-source.js 追加导出 
egisterMethodPicker、ROLE_METHODS、doc-practice-ref_VARIANTS 并重建 client.js（只填草稿 $ 语法，不自动发送、不启模型）。
  - probes/absorb-P05.suite.mjs 末尾追加 section('P05-W20', ...)。


## P13-W170（legal-research 技能补齐＋六方法并入多子代理配置）

- **research-tools-ref**（**AGPL-3.0**，原仓根 LICENSE 原样保存为 LICENSE.txt，未改标 MIT）：
  - docs/（192 个文件）→ plugins/dsh-engine/skills/legal-research/upstream/research-tools-ref-docs/（逐字节保留未改，登记见同目录 SOURCE.md）。
- **upstream-legal-ref**（**NONE / 无许可文件**，未改标 MIT）：
  - 六份 upstream-legal-ref*.md 可用规则映射现工具名后，增量追加「多子代理配置（并入）」节至 packaging/assets-src/skills/{legal-case-analysis,document_drafting,evidence_evaluation,case_retrieval,legal_research,legal_time_management}/SKILL.md。
- 自建补齐与接线：
  - plugins/dsh-engine/skills/legal-research/SKILL.md（追加方法索引、渠道状态、停止条件、报告引用、子任务声明、文档纪律六节）。
  - plugins/dsh-engine/skills/legal-research/references/researcher.md（追加角色边界、工具面交集、结构化 JSON 回传、幂等、取消、面板字段）。
  - plugins/dsh-engine/skills/client-source.js（SkillsPanel 追加「插入引用」按钮插入 $<skill.id> 不自动发送）与重建 plugins/dsh-engine/skills/client.js。
  - probes/absorb-P13.suite.mjs（末尾追加 section('P13-W170', ...)）。

## P04-W13（专项领域审查方法资产与案型技能映射：解雇/手册/发布/营销+合同审查 prompts）

- **legal-work-methods-ref**（commit `4a6c651889c9`，**Apache-2.0**，两目录均已原样保留仓库根 `LICENSE.txt`，`SOURCE.md` 逐件补记）：
  - `employment-legal/skills/termination-review/SKILL.md` → `packaging/assets-src/skills/contract-domain-labor/references/termination-review.md`（`A0328`）
  - `employment-legal/skills/handbook-updates/SKILL.md` → `packaging/assets-src/skills/contract-domain-labor/references/handbook-updates.md`（`A0331`）
  - `product-legal/skills/launch-review/SKILL.md` → `packaging/assets-src/skills/compliance_review/references/launch-review.md`（`A0339`）
  - `product-legal/skills/launch-review/references/seven-category-framework.md` → `packaging/assets-src/skills/compliance_review/references/eight-category-framework.md`（`A0339`，实含 8 类已更名）
  - `product-legal/skills/marketing-claims-review/SKILL.md` → `packaging/assets-src/skills/compliance_review/references/marketing-claims-review.md`（`A0340`）
- **upstream-doc-ref**（**NONE / 无许可文件**，按业主 2026-12-08 / `#60` 拍板照搬登记，未改标 MIT）：
  - `source/out-tests/main/services/contractReview/prompts/{partyExtract,plan,reviewCheck,fullReview,aggregate}.prompt.js` → `packaging/assets-src/skills/contract_risk_review/references/doc-practice-ref/contract-review-prompts.md`（`U0064`，对齐 `A0113` `quote+occurrence` 段落锚，不新增第二合同 Agent 内核）
  - 追加对齐注记至既有 `contract_risk_review/references/doc-practice-ref/contract-review-opinion.md` 与 `legal-case-analysis/references/doc-practice-ref/case-context-overview.md`。
- **case-reasoning-ref**（**NONE / 无许可文件**，按业主 2026-12-08 / `#60` 拍板照搬登记，未改标 MIT）：
  - `backend/app/skills/router.py`（`CASE_TYPE_SKILL_MAP` 与缺失项显式提示语义）→ `plugins/dsh-engine/skills/assets.js`（`CASE_TYPE_SKILL_MAP` / `classifyCaseType` / `recommendedSkillsForCaseType`，全映射真实已装 SKILL ID）并接入 `plugins/dsh-engine/skills/catalog.js`（`SkillsInjector.resolveTurn` 未命中回退推荐，保留 `EMPTY_RESOLUTION` 形状，缺项进 `skipped` 不静默缩减）。
- 未验证边界：真模型执行四组业务审查产出（解雇案/手册四查/PRD 发布双产物/营销稿改写）、`P03-W52` 同版本 DOCX 导出实机联调、Electron/EXE 真实界面走查与历史 `workspace/video` 9-slot concat 夹具均如实记 `NOT_RUN`；`doc-practice-ref` / `case-reasoning-ref`（NONE）对外发布前待法务复核。

## P10-W58（交付准备与来源边界：默认签名、PDF 加密导出、去向检查、连接器准入、法库阅读面）

- **esign-prep-ref**（**AGPL-3.0**，沿用 `docs/upstream/esign-prep-ref/LICENSE.txt`，未改标 MIT）：
  - `apps/esign-prep-ref/src/pages/Managesign.jsx` & `saveSignature.js` → `plugins/dsh-engine/docs/signatures.js`（`createSignatureProfileService`、`mountSignatureProfileRoutes`：`/signatures/profile/{get,save,clear}`，actor+org 严格隔离、显式 null 清除、≥1 非 default 启用校验，不覆盖 `P01-W16` `/signatures/get`）与 `docs/client/signatures-client.js`（`DefaultSignatureProfilePanel`）。
- **legal-work-methods-ref**（**Apache-2.0**，沿用 `packaging/assets-src/skills/legal-work-methods-refwork-methods/LICENSE.txt`）：
  - `CONNECTORS.md` → `packaging/assets-src/skills/legal-work-methods-refwork-methods/references/CONNECTORS.md`（逐字节复制）及 `plugins/dsh-engine/flow/index.js`（`projectConnectorResult` 闭集状态与 403「无权访问」/ 凭证剥离 / 指令非执行标注）。
  - `product-legal/skills/launch-review/SKILL.md` → `packaging/assets-src/skills/legal-work-methods-refwork-methods/references/launch-review-source.md`（逐字节复制）及 `plugins/dsh-engine/docs/shelf.js`（`export_destinations` 与 `/export-destination` 三要素去向确认）。
  - `packaging/assets-src/skills/legal-work-methods-refwork-methods/SKILL.md` 增量追加去向检查与连接器准入说明。
- **upstream-legal-ref-law-view-original.mjs**（**NONE / 无许可文件**，未改标 MIT）：沿用既已落地的 `plugins/dsh-engine/legal/client/law-library-view.js`、`legal-client.js`、`legal/package.json`（`U0038`，本包核验 slot 与导出完整，不重复搬运）。
- **自有接线（A0919 / A0910 / A0911）**：`packaging/assets-src/skills/legal_document_formatting/scripts/pdf_worker.py`（`cmd_encrypt` / `--mode encrypt`，PyMuPDF 1.28.2 AES-256，stdin JSON 传密、回开核验、PDF/A 拒收、缺 fitz 具名状态）；`plugins/dsh-engine/docs/tools.js`（`generateEncryptPassword`、`pdf_encrypt`）；`plugins/dsh-engine/cases/material-volume.js`（`volume_password_states` 三态登记，先新 artifact 后改状态）；`docs/client/docs-client.js`（`PdfEncryptExportPanel`、`DestinationCheckBar`、`DefaultSignatureProfilePanel`）；`cases/client/cases-client-source.js`（`VolumePasswordRow`）；`probes/check_pdf_encrypt.py` 与 `probes/absorb-P10.suite.mjs`（`section('P10-W58', ...)`）。

## P02-W53 签署模板与邮件模板（角色/占位签署配置、9 操作管理、邀请邮件预验证、邮件/文本块库）（2026-12-23）
- **esign-prep-ref（AGPL-3.0，全文见 docs/upstream/esign-prep-ref/LICENSE.txt，不得改标为 MIT）**：
  - pps/esign-prep-refServer/cloud/parsefunction/{saveAsTemplate.js,TemplateAfterSave.js} → plugins/dsh-engine/docs/signatures.js（saveAsSigningTemplate 重置 recipient/strip SignUrl/过滤 prefill + NextReminderDate 映射；instantiateSigningTemplate 独立副本不随模板改版漂移）。
  - pps/esign-prep-ref/src/reports/template/TemplatesReport.jsx:345-387 → docs/signatures.js（duplicateTemplate/
enameTemplate/updateSigningTemplate/rchiveTemplate/shareWithTeam/
esend 指定人）与 docs/client/signatures-client.js（
enderTemplateAdminActions）。
  - pps/esign-prep-ref/src/components/pdf/{CustomizeMail.jsx,SendEmailVerification.jsx} → docs/signatures.js（createSenderEmailVerifier 服务端强制 email-not-verified + OTP 防重放/过期/锁定，
enderInviteForRecipient HTML 转义防泄漏）与 docs/client/signatures-client.js（
enderInviteMailDialog）。
- **dunning-billing-ref-org（AGPL-3.0，不得改标为 MIT）**：
  - dunning-billing-ref-server-entities/.../TextBlock.java:693-780、IntegrationServiceRemote.java:740-779 → plugins/dsh-engine/docs/text-blocks.js（
ormalizeFolder/getFolderSegments/summary-full 两级读/树/HTML 净化去脚本与外链图片/光标插入一步撤销）。
  - EmailTemplate.java、SendEmailFrame.java → docs/index.js doc_templates 增 email_metadata/signing_config 列；cases/mail.js /send 增 
equireSenderVerified 强制门（mail-worker.py 既含 UTF-8 plain+html dd_alternative 未改动）。
- **自有接线与产物**：plugins/dsh-engine/docs/package.json（iles 追加 	ext-blocks.js）、docs/client/{signatures-client.js,docs-client.js,index.js}、cases/client/{cases-client-source.js,cases-client.js}（按 #32 双端临时联接重建，React external）、probes/absorb-P02.suite.mjs（末尾追加 section('P02-W53', ...)）。
- **未验证边界**：真实 SMTP 外发与 cases 实机收件箱联调、Electron/EXE 界面走查与插件启停、真实 Word 文档光标撤销、历史 workspace/video 9-slot concat / TSX CSS 夹具、以及 esign-prep-ref / dunning-billing-ref-org **AGPL-3.0** 对外发布前法务审核均如实记 NOT_RUN。
## P12-W06（本机方法蒸馏草稿、能力运行遥测 method_runs 与合规门）

- **juscite-stale-rules-ref-261205-v0.3.24**（**NONE / 无许可文件**，按业主 2026-12-08 / `#60` 拍板登记，未改标 MIT）：
  - `source/out/main/index.js`（符号 `parseSkillDistillCandidate` / `scanDistilledCandidate`）→ `plugins/dsh-engine/skills/upstream/stale-rules-ref/distill-checks.js`（纯零 IO、零网络规则重写：v2task 严格 schema、v1atoms 兼容审阅、secret/pii/高重合/工具诱导拦截、同请求两人名脱敏投影）；不含云策略/云生成/候选云库/自动学习管线。
- **upstream-doc-ref**（**NONE / 无许可文件**，按业主 2026-12-08 / `#60` 拍板登记，未改标 MIT）：
  - `source/out-tests/main/services/ai-assistant/skillRunTelemetry.shared.js` → `plugins/dsh-engine/skills/upstream/doc-practice-ref/services/ai-assistant/skillRunTelemetry.shared.js`（整文件逐字节原样复制，由 `runs.js` 薄接）。
  - `source/out-tests/main/services/ai-assistant/legalPersonaPrompt.shared.js` → `packaging/assets-src/skills/legal-case-analysis/references/legal-persona.md`（去产品/许可/固定路由耦合，仅作参考资产不覆盖全局系统提示词）。
- **宿主接线与客户端**：
  - 新增 `plugins/dsh-engine/skills/distill-drafts.js`（`distill.db`，默认关 + 单任务互斥 + CAS + stale 阻采纳 + 取消丢尾包 + 重启 `interrupted` 可重试 + 仅经 `saveCustom` 采纳）与 `plugins/dsh-engine/skills/runs.js`（`runs.db`，不落全文、无产物禁报完成、`regenerate` 关联 `parent_run_id` 不覆盖人改稿、合规门待核不签已复核）。
  - 修改 `plugins/dsh-engine/skills/assets.js`（10 `moduleScopes` 映射、`validateDistillSchema`、`queueStaleCheck`、`overlapHint`）、`skills/index.js`、`skills/package.json`、`skills/client-source.js`（重建 `skills/client.js`）。
- 未验证边界：真实在线 Pi 模型端到端蒸馏/执行、Electron/EXE 界面向导与启停走查、历史 `workspace/video` 9-slot concat 夹具均如实记 `NOT_RUN`；stale-rules-ref/doc-practice-ref（NONE）对外发布前待法务复核。