# #104 竞品计算域吸收底稿（域4：计算器族+利率库+期限日历提醒+公式速查 227）

> 票面：laubeing-droid/juscite#104（业主 2026-11-23 拍板「全都要」）。
> 本目录 = 票面 DoD 的**纯底稿产出**（DoD3）：Juscite 仓**零代码变更**（本文档/JSON/CSV
> 全部为非代码交付物），蒸馏区**全程只读**，源件**零进产品仓**（🔴禁通道直搬——
> 所有吸收均为「参照」：做法/算法描述/公开数值事实；本体规则经 **JC 侧流程**入包，
> 对拍基准经 calc 包 `calc_crosscheck` runner 逐例复验，均不在本票施工）。
> 施工日 2026-11-25；工具面基线 = #113 calc 包（`juscite.bridge.juscite-calc`，本地 commit 未推）。

## 验收摘要（本票实际执行）

| 项 | 命令/方法 | 结果 |
|---|---|---|
| 227/139/88 计数复核 | `py -3 -I` 读 `route3-2049-skills-final-v1/workbench/all_records.jsonl` 按 `record.asset_type` 计数 | calculation_candidate=**227**（held=139 / 活跃=**88**，与票面「活跃 88」吻合）；test_case=**28**（held 24） |
| 对拍基准（DoD2） | 构建器以 Decimal/整型分独立推导 23 例期望值（不读任何运行时输出）→ `hermes node run_baseline.mjs`（临时目录 harness，`import { apply } from plugins/dsh-engine/calc/index.js` 直驱真插件，repo 零改动）复跑 2 轮 | **23/23 PASS，两轮逐字节一致，exit 0**；覆盖补偿 6 / 利息 6 / 加班 4 / 期限（日）3 / 期限（月）7——票面三类全覆盖。首轮 22/23：bc-104-17 起算日口径分歧（我把「start=送达日」误作「已调整首日」），经 runner basis 文字 + probe-113 `prd-001` 同型样例（2026-11-20+15=2026-12-05）核对后修正输入约定，分歧与修正过程在案（`对拍基准-v1.json` meta.derivation 尾注） |
| 利率库转录（B 节） | 程序化正则抽取 `RATE_DATABASE`（零手抄）→ `利率参照表-2006-2026.csv` 63 行 | 63 条 RateRecord（2006-08-19→2026-06-22）×5 档；4 节点联网抽验全部吻合（见 §B.4） |
| 门禁/探针 | probe-113 **未复跑**（零代码变更=无新面无漂移；对拍复验已经真插件 `apply()` 完成等价覆盖） | NOT_RUN（如实记；非本票门禁票） |
| 只读纪律 | 蒸馏区全部经 Read/python 只读；构建器/harness 均落系统临时目录（`%TEMP%\...\104-scratch/`），归档树零写入零移动 | 合规 |

## 一、口径对账（兑现 AUDIT-CONSISTENCY-20261123 L6「补口径」）

| 数字 | 口径 | 本次复核 |
|---|---|---|
| 227 | `all_records.jsonl` 内 `asset_type=calculation_candidate` 总数 | ✓ 227 |
| 139 | 其中带 `hold_reasons`（SOURCE_BOUND_CANDIDATE 态） | ✓ 139（RETIRED 73 / SOURCE_SUPPORT_REVIEW_PENDING_OR_REVISION 74 / RESERVE_BY_DESIGN 59 / JURISDICTION_ADAPTATION_REQUIRED 51，一条可多因） |
| 88 | 其中无 `hold_reasons`（活跃） | ✓ 88，与票面「活跃 88」吻合 |
| 82 中国法 | 盘查 run（dwfrun-69b9b0ad）的法域分类口径 | 本次未复算出同一数字：按标题+正文中立法域标记词粗分类得 cn-ish 143 / cn∧活跃 72——**差异=口径差异（粗分类含仅正文提及中国法者）**；本文一律以盘查 82 为权威口径引用，粗分类仅作量级佐证，不入账 |
| 28 / 24 | test_case 总数 / held | ✓ 28 / 24 |
| 112 mayihr | 票面计数 | 本次 `ls skills/ | grep -c ^mayihr` 实测 **115**（115/115 含同构 `scripts/run.py`）；差异 3 件=计数时点或前缀口径，如实记 |
| 37 laborpilot | 票面计数 | ✓ yuanli/laborpilot 37 个 `.py`（全树 88 文件；wave3 快照 `w3-laborpilot` 另 28 文件） |

## 二、四族逐文件摸底（file:line 证据）

### A. 计算器族

**A1. labor-fee-calculator（hub 源，4 子计算器，共 3,441 行 py）—— Decimal 实现族（票面「Decimal 实现」实证吻合）**

| 子件 | 证据（hub_e8eb5f18/legal-skillhub-e8eb5f18…/skills/labor-fee-calculator/…） | 关键点 |
|---|---|---|
| compensation-damages-calculator | `scripts/calc_engine.py` 848 行 / 35,061B；`from decimal import Decimal, ROUND_HALF_UP, getcontext`（:12）、`getcontext().prec = 28`（:22）、`money()=quantize(0.01, ROUND_HALF_UP)`（:108-109）；`Decimal`×47、`float()`×0 | 劳动争议二倍工资/补偿 N/N+1/2N/竞业限制六式；`LAW_BASIS`（:38-48）锚劳动合同法 10/47/40/46/82/87/23/24 条+实施条例 6/7/20/25/27 条+**法释〔2025〕12 号**（劳动争议解释二）6/7/9/13/14/15 条；三倍封顶函数 `apply_triple_cap` |
| overtime-pay-calculator | `scripts/calc_engine.py` 937 行 / 36,502B；同框架 `Decimal`×59、`float()`×0 | 标准工时/综合/不定时/计件四类加班费；月计薪天数与小时工资折算参数化（`monthly_paid_days`/`daily_hours` 入参） |
| unused-annual-leave-calculator | `scripts/calc_engine.py` 644 行 / 26,979B；`Decimal`×52、`float()`×1（唯一一处 float=`int_days` 附近年数折算） | 新入职/离职/在职三分支折算（实施办法 5 条/12 条）；`references/formulas.md` 锚 514 号令+人社部令第 1 号（:3,19,33,58），worked example「292÷365×5=4.0→取整 4 天」（:48-52）——已直接采为对拍样例素材（JC-分册清单.md 册五） |
| work-injury-compensation-calculator | `scripts/calc_engine.py` 1,008 行 / 45,484B；`Decimal`×60、`float()`×0 | 伤残补助月数表 27/25/23/21/18/16/13/11/9/7（:44）、伤残津贴 0.90-0.60（:45-52）、护理费 0.50/0.40/0.30（:53-60）；`LAW_BASIS`（:61-70）锚工伤保险条例 33/34/35/36/37/39/64 条+渐进式延迟退休决定 |

⚠ 渠道红旗（四子件共用 `scripts/policy_data.py`）：区域政策数据（最低工资/社平工资/节假日规则）经
`https://platform.delilegal.com/api/v1/skill/calculator/resource` 私有 API 取数（overtime 件 policy_data.py :20
`DEFAULT_POLICY_API_URL`）——**禁直搬通道**；主仓对应做法=「区域数值一律调用方具名提供」（Q03 三倍封顶
`avg_wage_yuan` 参数、calc 包 `rate_source` 必填同纪律），吸收的只是「政策数据解析面与 inline 兜底」的**做法**。

**A2. mayihr 族（hub 源，115 包）——「一个引擎+N 份规格」形态（float 不合规族）**

- 同构四件：`agents/openai.yaml` + `references/implementation-spec.json` + `scripts/run.py`（150 行，样例 mayihr-city-arbitration-201）+ `SKILL.md`；115/115 含 scripts（扫描实证）。
- float 实证：`run.py:13-17`（`float(value)`）、`:30-37`（annuity 等额本息 float 幂运算）——票面「float 不合规须 Decimal 重写」命中。
- 吸收价值=**形态参照**（一引擎+规格 JSON 分离 ↔ JC 规则包 manifest.yaml+rules 分离同构）；数值面禁参照（float）。归宿=JC 侧结构惯例引用，不新立。

**A3. laborpilot（yuanli 源，37 py）—— Decimal 实现族 + 审计步进回执形态**

- `scripts/claims_engine.py` 250 行：`from decimal import Decimal`（:12）；`FORMULA_TYPES` 12 式（:17-30：经济补偿/N+1/违法解除 2N/加班三档/工伤四式/竞业限制/sum）；输入每值强制带来源（:2-5「调用方必须先完成事实、证据和法源核验，并把每个输入的来源写入计算记录」；:67-76 `_input` 校验）；`_step(label, expression, raw)` 可复核中间步骤（:89-90）；「只执行已经选定的公式，不判断请求权基础是否成立」（:2）——与 Q03/calc 包「不代判」纪律同构。
- `scripts/calculate_claims.py` 650 行（请求权组合面）；其余 35 件=文书生成/时间线/证据链（域1/域2，不在本票展开，具名防跨票）。
- 吸收价值：12 式清单=**JC 劳动册扩容候选**（工伤四式+竞业限制=Q03 未有面）；步进回执=JC 侧回执增强参照。

**A4. traffic-accident-calculator（hub 源）—— float 族，交通事故赔偿册候选**

- `scripts/calculator.py` 503 行：float 实证 :139/:145/:175/:277/:291/:295/:332/:362；交强险限额 2020-09-19 新标准 `JQX_WITH_FAULT=18万/1.8万/2000`、`JQX_NO_FAULT=1.8万/1800/100`（:43-45，与交强险责任限额公开事实一致）；分层算法（docstring :17-20「交强险在责任限额内不按责任比例分摊，先行全额赔付；超出部分才按责任比例」=:273-277 实现）。
- `MENTAL_REF` 精神抚慰金「常见中位」表（:48-50）=地方性参考值 **UNKNOWN 不内置**。
- 对拍样例素材：test_case `r3-0a4d7b90`（三档案例，全数字链可复核，见 D 节）。

**A5. divorce-asset-calculator（hub 源）**：`scripts/calculator.py` 470 行（float 族）——离婚财产折价算术，JC 家事册候选（低优先，票面未点名，只登记不展开）。

### B. 利率库（2006-2026 基准→LPR）

**B1. 正本与复本**：唯一数据正本 = `hub/…/skills/execution-docs-generator/scripts/generate_execution_interest.py`（602 行）：`RATE_DATABASE` :57-123 共 **63 条 RateRecord**（生效日 2006-08-19→2026-06-22）×5 档（6M/1Y/1-3Y/3-5Y/5Y+）；`LPR_START_DATE=2019-08-20`（:134）。复本 3 份：`litigation-docs-generator(-tencent)/scripts/generate_interest_calc.py`（hub×2+yuanli×1）**md5 全同 `f0468153a6d2d129b53b37a57170c12a`**，rate 段与正本逐值相同（diff 实证只差类型注记/注释/排序位置三处包装行）。全树 LPR 关键词命中 135 文件，其中真正内置利率**数据库**的 py 仅上述 4 件（其余为指南/知识库散文提及，附录 B 检索+全树扫描双路印证）。

**B2. 三种利率模式设计**（算法参照）：fixed（判决书定率）/ LPR（按 LPR 变化节点自动分段）/ benchmark（同期银行贷款利率自动分段）；`split_periods`（:171-217）按利率变化节点分段+相邻同利率段合并；执行标的「一般债务利息+加倍部分利息」双段（加倍=日万分之一点七五定值，与 Q03 `interest.delay` 同源）。

**B3. float 不合规与重写要点**（票面 Decimal 铁律）：
1. `RateRecord` 五列 `float`（:50-54）+ `get_rate/applicable_rate/auto_select_term` float 运算（:139-168）——重写一律 Decimal/整型分（比率走 `num/den` 精确分数，与 calc 包 `percentToRational` 同语义）。
2. **LPR 两档模型**：LPR 时期官方只公布 1Y/5Y+，源件把 1Y 值填入 6M/1Y/1-3Y/3-5Y 四列——重写必须改两档模型+档位口径具名。
3. **未来月填充**：2026 各月行=常量沿用（本次联网核验该段维持 3.00/3.50 属实，但「未来月=上月沿用」的假设形态须改为「最后公布日+coverage 边界」fail-closed——与 JC `deadline_rules_cn.v1.yaml` `calendar_coverage_missing` 同纪律）。
4. **无逐值来源锚**：仅 Excel sheet 内「人民银行公布链接」占位（:277）——逐值入包前须对央行/全国银行间同业拆借中心公布值核验。

**B4. 抽验（2026-11-25 联网，4 节点全吻合）**：2019-08-20 首报 LPR 1Y 4.25/5Y+ 4.85 ✓；2020-04-20 3.85/4.65 ✓；2025-04-21 3.10/3.60 ✓；2025-05-20 3.00/3.50 ✓，且 2025-06 至 2026-11 LPR 维持 3.0/3.5（源件常量填充段因此属实）。来源：中国银行 LPR 历史数据页、人民网 2025-12 LPR 报道（抽验记录已写入 CSV `spot_verify` 列；**表级可信、逐值仍 PENDING**——63×核验=JC 侧入包前工序）。

**B5. 转录产物**：`利率参照表-2006-2026.csv`（63 行，程序化转录零手抄，utf-8-sig；`era`=BENCHMARK/LPR 两期，`lpr_fill_note` 具名四列填充缺陷，`per_value_verify`=PENDING 默认）。

### C. 期限日历提醒 —— ~~🔴砍出冲突待业主裁定~~ **已解除（2026-11-25 业主确认杨卫薪授权；原 QUARANTINE 标记留痕于此）**，补摸底增件=同目录《期限日历做法对照.md》

**C1. 砍出件（2026-11-25 业主确认杨卫薪授权→解除隔离，补摸底=#125，增件见同目录《期限日历做法对照.md》；原 QUARANTINED 记录留痕）**：票面点名的 `court_calendar.py`（752 行）/`court_deadline_reminder.py`（503/506 行）/`holiday_utils.py`（125 行）×（litigation-hub 与 litigation-hub-tencent 两套）= **杨卫薪衍生砍出件**——业主 2026-10-28 终裁「只按作者元数据定位、只计数，不读其正文」（`归档区_可执行件盘点_20261123.md` :30、:264-269：litigation-hub 系 3 包 63 件为「衍生（original_author 为其人，现作者另有人，版本 2.x）」）。#104 票面（2026-11-23）虽点名，但**砍出终裁未被解除**——本底稿只记元数据未读正文，此三件处置**待业主一句话**（解除砍出走参照吸收，或改用 C2 他源做法参照）。〔增件实测修订：wc -l 口径 751/505·502/124 行；court_deadline_reminder.py 两套仅 3 行差（tencent 版少「始终生成 .ics 备份」块）；两套 china-holidays.json/deadline-rules.json 逐字节同。〕

**C2. 非砍出做法参照（可收，归宿=#114 butler/#99 底座，本票零施工）**：
| 件 | 证据 | 参照价值 |
|---|---|---|
| litigation-deadline-calendar（hub；author=Dave Marcus，MIT，v2026-05-12） | `scripts/compute_deadlines.py` 901 行（向后期限计算）+`generate_ics.py` 367 行（.ics 生成）；SKILL.md 四段工作流（解析排期令→核验规则现行→计算→日历文件交付；「无法确定辖区→明确询问，绝不猜测」） | #99 管家提醒件四段形态参照（美法域规则内容不吸收） |
| qwertyzhu--openlawkit（wave3 github 源） | `skills/legal-deadline-extractor/scripts/calculate_deadlines.py` 570 行（票面第 4 件；「Deterministic …deliberately does not extra…」=确定性期限抽取） | 确定性期限抽取参照 |
| cuplgjln-afk--government-procurement-skills（wave3 github 源） | `gp-challenge-complaint/scripts/deadline.py` 274 行：中国**政府采购工作日**时限计算器，纯标准库；「中国实行调休，部分周末为工作日、部分工作日为假期，不能简单按跳过周六周日计算」 | 调休处理参照（#99 法定节假日历缺失域的 fail-closed+调休表做法） |
| smart-calendar（yuanli 源） | `SKILL.md`（macOS Calendar/Reminders 提醒；本地任务库 `~/.smart-calendar/tasks.json` 单机形态） | 提醒 UX 参照（平台绑定，不施工） |

具名对照：提醒/巡检面归宿=#114 butler 插件内 scheduler（已施工：定时自持+三巡检规则只读零动作+butler_patrol_now）——本票不另施工任何提醒面（票面落点列 3 原文）。

**C3. 披露（诚实边界）**：施工过程中曾打开 `yuanli court-sms/SKILL.md` 头部约 40 行（**杨卫薪本人著砍出件**——SKILL.md frontmatter `author: 杨卫薪律师`；`cat-xierluo/legal-skills`）；发现砍出标记后即停读，其内容未进入本底稿任何产物。另：227 候选中 8 条的 citations 指向 court-sms——该 8 条随源带砍出标记，分册清单内降级 quarantine（册表内具名），处置并入 C1 待裁。〔2026-11-25 解除后重审=同目录《court-sms重审表.md》：all_records 全量复扫命中 9 条（含 citations 指向 court-sms 技能路径 5 条；与「8 条」的计数口径差如实记 UNKNOWN，重审表全量覆盖防漏）；court-sms 许可实证=MIT（LICENSE.txt，Copyright 杨卫薪）+ATTRIBUTION.md 自述参考法穿 FachuanHybridSystem（PolyForm NC）设计思路未复制代码。〕

### D. 公式速查（calculation_candidate 227 + test_case 28）

- **形态**：227 条全部为蒸馏源绑方法卡（`SOURCE_BOUND_CANDIDATE`、`origin=source_quote`），非可执行件；每条带 citations 路径+引文 quote——「公式速查 227」在蒸馏区不以文件存在，**以记录存在**（`workbench/all_records.jsonl` 逐行）。
- **源分布**：引文落点 165 个源包；计算核心包 citing 榜：labor-fee-calculator×61、china-tax-law×45、opc-allinone×32、legalbot×26、**traffic-accident-calculator×24**、ip-operations×23、labor-company-tax-compliance×20、bankruptcy-interest-calculation×18（美联邦域，reject）、criminal-sentencing-prediction×18、labor-arbitration×16、litigation-fee-calculator×16、divorce-asset-calculator×14、execution-docs-generator×14。
- **test_case 28 口径追记**（AUDIT L6 追加）：仅 **1 条**为计算域回归样例（`r3-0a4d7b90` 交通事故三档测算：十级主责 70% 损失合计 217,466 元→交强险层 184,366 元不打折+超限额 33,100×70%→实际可获 207,536 元；错按总额×70%=152,226 元，差额 55,310 元=交强险不打折层——数字链与 A4 分层算法互证可复核）；其余 27 条属原技能域（TREC 交割/国际刑审陷阱/退款代理演示等），票面「test_case 28 回归用例」入域4 的口径如实在此收窄为 1 条。
- **具名对照（防重复提案）**：公式速查 18 条六类别已由 #113 `formula_lookup` 落地（闭集条目簿）；227 候选中与 18 条重叠面（经济补偿折算/诉讼费分段/单利计息/时效期间）=**已有，不重复吸收**；净新增=工伤（条例 33-39）/年休假折算（514 号令）/交通事故分层/律师费分段报价/专利年费滞纳金/税负速查 → 进 JC 分册清单（未核验档）。

## 三、吸收分类表（逐族归宿）

| # | 资产 | 分类 | 归宿 | Decimal/重写要点 |
|---|---|---|---|---|
| 1 | labor-fee-calculator 四引擎（Decimal 族） | reuse_reference | JC 分册清单册一（补偿）、册三（加班）、册五（年休假）、册六（工伤）；policy API 通道=reject | 已 Decimal；区域数值入包仍须调用方具名提供（delilegal API 通道禁用） |
| 2 | mayihr 115 包引擎+规格 | reuse_reference（形态）/reject（数值） | JC 规则包 manifest+rules 分离惯例引用 | float→整型分；数值面零参照 |
| 3 | laborpilot claims_engine 12 式 | reuse_reference | JC 册一扩容候选（工伤四式+竞业限制）+回执步进形态 | 已 Decimal；工地区域津贴数值=PENDING |
| 4 | traffic-accident-calculator | reuse_reference | JC 册七（交通事故分层）+对拍样例 r3-0a4d7b90 | float→Decimal；交强险限额=公开事实（2020-09-19 公告）可入；精神抚慰金表=UNKNOWN 不内置 |
| 5 | divorce-asset-calculator | reuse_reference（低优先） | JC 家事册候选（只登记） | float→Decimal |
| 6 | 利率库 63 条（4 件同源） | reuse_reference（数值事实）+数据底稿 | **本目录 `利率参照表-2006-2026.csv`**→逐值核验后经 JC 侧流程进 calc 包利率面（解除 `interest.simple` UNKNOWN fail-closed） | float→精确分数 num/den；LPR 两档模型；coverage 边界 fail-closed |
| 7 | court_calendar/court_deadline_reminder/holiday_utils | ~~quarantine~~ **已解除（2026-11-25 授权，摸底增件=同目录《期限日历做法对照.md》）** | 原注：待业主裁定（C1）；提醒面归宿=#114/#99。增件结论：规则库/调休双集=同型已有；取强=reminders 分级阵列+调度工程形态（增件 §五 N-L1/L2，候选不开票于此）；reject=fail-open 三处+.ics 时区做法 |
| 8 | litigation-deadline-calendar/openlawkit deadline/procurement deadline/smart-calendar | reuse_reference（做法） | #99 底座施工票引用（票面落点列 3） | — |
| 9 | calculation_candidate 227 | reuse_reference（方法卡） | 与 18 条重叠=已有；净新增进 JC 分册清单（未核验档）；court-sms 系 8 条=~~quarantine~~ **已解除（2026-11-25 授权，重审=同目录《court-sms重审表.md》：逐条判定 9 条全量覆盖，全部拒收入册——已有/域外归属两类理由）** | 按册各列 |
| 10 | test_case 28（计算域 1 条） | reuse_reference | 册七对拍样例素材 | — |
| 11 | bankruptcy-interest-calculation 等域外件 | reject | 美联邦/印度等域外法域，JC=中国法域 | — |

## 四、残项与待业主（全部具名）

1. ~~**C1 砍出三件是否解除**~~ **已解除（2026-11-25 授权）**——补做法参照摸底已落：同目录《期限日历做法对照.md》（原记录留痕；C2 替代参照表维持）。
2. **利率表逐值核验**（63×官方公布值）——JC 侧入包前工序；本票只完成 4 节点抽验+转录。
3. **分册清单引文核验**——册一/五/六/七各条引文现档「竞品转述（未核验）」，JC 侧流程须对 legal-cn-core-codices corpus 逐字核验后升「法源仓逐字核验」档（#113 两档性质同构）。
4. ~~**court-sms 系 8 条候选**处置~~ **已解除并重审（2026-11-25 授权）**——逐条判定表=同目录《court-sms重审表.md》（全部拒收入册；与原「8 条」计数的口径差 UNKNOWN 如实记录）。
5. **对拍基准 23 例入 runner**——calc 包扩容票将 `对拍基准-v1.json` 挂为基准底稿（本票零代码变更，不入包）。

## 五、文件清单（本目录）

| 文件 | 内容 |
|---|---|
| `README.md` | 本文件（摸底总账+分类表+验收记录） |
| `JC-分册清单.md` | DoD1：移交 JC 的规则包分册清单（每规则：来源包+算法描述+引文+Decimal 重写要点+对拍样例） |
| `对拍基准-v1.json` | DoD2：对拍基准 23 例（Decimal 独立推导+真 runner 复验 23/23×2 逐字节同） |
| `利率参照表-2006-2026.csv` | 利率库转录（63 行×5 档+era/lpr_fill_note/spot_verify/per_value_verify 列） |
| `期限日历做法对照.md` | #125 增件：C1 三件（litigation-hub 两套）解除隔离后做法摸底，与 C2 参照/ JC 既有面对表取强 |
| `court-sms重审表.md` | #125 增件：court-sms 系候选解除隔离后重审（逐条吸收/拒收判定表+副本对账） |
