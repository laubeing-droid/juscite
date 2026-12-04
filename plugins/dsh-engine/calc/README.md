# @juscite/dsh-calc

现有 calc 插件承接计算器、来源查询与本机计算底稿。存量 Q03 十个计算器仍通过既有 RPC 调用，JC 保持独立仓及原桥合同；新增业务只在本插件。#126/#144 按当前用户授权扩展了 #113 原来的三工具、无 HTTP 范围。

## 工具（五件）

均沿 `ctx.tools.register` → EXACT-NAME → 既有审批链，缺省 `on-request`。

| 名称 | 输入与用途 |
|---|---|
| `formula_lookup` | 保留原18条公式/期限锚、类别/id/关键词查询。原锚的历史核验档不提升为本次法律适用验收。 |
| `calc_crosscheck` | `{cases:[{id,target,input,expected}]}`，1至200例。原五个target、纯计算、Q03和完整目录适配均可对拍且不写历史。期望值须来自独立底稿；空expected具名失败。 |
| `calc_convert` | 原利率年/月/日、元/分/万/亿换算。 |
| `calc_calculate` | `{method,params,case_id?}`，按方法目录执行并保存本机底稿；返回 `{ok,result,history_id,created_at}`。 |
| `rate_lookup` | `{era?,date?,tenor?,candidate?}`。LPR 两档，历史基准按当日实际公布档映射。未获发行方核验的行默认拒绝；显式 `candidate:true` 只供审阅，返回 `effective:false`。 |

金额输入为元十进制串、最多两位小数，输出元串。内部为 BigInt 整数分与精确分数；各结果注明舍入位置。纯结果同输入确定；历史 UUID、保存时间及刷新时间属于记录元数据。

## 十三组目录

`GET catalog` 返回 `groups[].methods` 与 `methods[].fields`，供正常工作台表单消费。字段含 key、label、type、example；空可选字段不发送，数字/布尔/JSON 按类型传递。

| 组 | 实际方法 |
|---|---|
| 诉讼费用 | 原受理费/保全费、两项分摊；执行、支付令、公示催告只计算不分摊。支付令复用原受理费再除以三。 |
| 民间借贷 | 原裸分段、具名固定单利、参考利率逐公布节点分段、合同日一年期LPR四倍算术。 |
| 交通事故与人身损害 | 年龄/统计数/系数、具名损失、被扶养人年度上限，交强险三类限额与超额部分责任比例。 |
| 违约金与逾期利息 | 原违约金与具名固定单利；不判酌减。 |
| 迟延履行 | 原日万分之一点七五加倍部分，不替代一般债务利息。 |
| 律师费 | 原风险代理上限/禁止案型；调用方具名属地分段报价与上浮。 |
| 工伤与劳动报酬 | 伤残/津贴/护理/停工/工亡/具名地方补助，原N/N+1/2N及欠薪，二倍工资、竞业补偿、参数化标准/特殊工时及计件、年休假。 |
| 期间 | 既有 schedule-links 通用期间 POST、原加日/月。 |
| 个人所得税 | 已核居民综合所得年度税基七档，非当月预扣。 |
| 房贷 | 等额本息/等额本金，逐期本金/利息/余额，末期结清分差。 |
| 存款 | 所给年利率、日数及年化分母单利。 |
| 刑期 | 所给月日数、已核折抵的日期算术，必须具名起算依据，不自动判断刑满日期。 |
| 日期与金额 | UTC日差/含首尾日数、原金额大写。 |

特殊工时按所给周期实际/标准/节假日小时比较，倍率与制度依据必须提供，不自动套标准工时；地方最低工资、社平、统计数、工伤地方月数与退休折算均由调用方具名。工亡抚恤超生前工资时提示须依法分配，不擅自生成个人分配权利。

## HTTP 与存储

均在既有 `/v1/dsh/plugin-api` 通道下，由本插件注册；不新增 runtime 业务模块。

| 后缀（统一 `/api/juscite-calc/`） | 动词 | 合同 |
|---|---|---|
| `catalog` | GET/HEAD | 十三组、闭集方法及表单字段、利率状态。 |
| `calculate` | POST | 同 `calc_calculate`。既有十方法走 `/v1/juscite.legal.calc/rpc`；通用期限走 schedule-links 原插件通道。 |
| `rates` | GET/HEAD | 最新已知报价/来源/公布日/核验与覆盖状态；`refresh=auto` 缓存超过24小时刷新。`date/era/tenor/candidate` 可查历史。 |
| `rates-refresh` | POST | 只向发行方固定公开数字接口 POST，不发送案卷、输入或凭据；失败保留上一快照。 |
| `history` | GET/HEAD | 最近100条；`case_id` 精确筛选。 |
| `history-clear` | POST | `{confirm:true,case_id?}`；仅清计算底稿，不动费用/利率；指定案件时不清其他案件。 |
| `export?id=...` | GET/HEAD | 历史底稿 XLSX，含输入、完整结果、步骤、来源与限制；`format=base64`供现有文本IPC下载，默认仍二进制。字符串不当公式执行，长文本拆续行。 |

输入错误返回400五字段 `{ok:false,error,code:"invalid_request",retryable:false,action:"check_request"}`。既有 RPC 内部令牌仅按现有进程注入方式使用，不记录/外发；未接线返回503。计算取消不保存历史。

SQLite 路径依次为插件 `dbPath`、`JUSCITE_CALC_DB`、`DSH_HOME/data/juscite-calc/calc.db`，存计算历史、公开利率缓存和唯一费用台账。案件、任务、提醒账不在本包建立。

## 正常计算器页面（#144）

包的 web client 经现有 `sidebar.pages` 注册应用级“法律计算器”，分类为期限与金额，跨会话保留入口。依赖既有应用页面 scope 合同（#143/#167），不改顶层壳。

十三组以正常字段、分段/分摊增行、期间口径选择与日期控件输入；JSON只作内部传输。LPR条、逐笔四倍试算共用本包同一报价源。结果显示金额、步骤、依据与限制；法条按钮读取现有 laws 域 `/v1/juscite.law.library/documents/WJBS/articles?codes=...`，不建立第二份法条库。无法读取本机法源时显示真实错误，官方来源链接仍具名；法规镜像真实性和个案适用不能由界面连通测试代证。

具体条文以 `sources.json.local_articles` 的镜像 WJBS 和实际段落编码定位，再调用同一 laws 域 `documents/WJBS/articles?codes=...`。引用同时显示实际镜像的公布/施行日期，不按计算日期自动择法。读取缺码、空结果或截断会具名报错；没有确证编码时不请求该文件前50行。旧历史中未登记精确版本的引用提示重新试算，原底稿与公式不改。

2026-12-04 随包五文件镜像的全部具名条文引用盘点如下。数字是实际段落行数，不是法条数；合计13份文件、138行。三个缺文仍须由既有 laws 资产拥有者补齐，不当作外部依赖或已完成回链。

| 引用文件 | 固定镜像公布日 | 所引目标 / 段落行 |
|---|---|---|
| 诉讼费用交纳办法 | 2006-12-19 | 13/14条，23/17行 |
| 工伤保险条例 | 2010-12-20 | 33–39、64条，26行 |
| 职工带薪年休假条例 | 2007-12-14 | 3/5条，5行 |
| 企业职工带薪年休假实施办法 | 本机缺文 | 5/10/11/12条未收录 |
| 人身损害赔偿司法解释 | 2022-04-24 | 12/15/17/18条，7行 |
| 劳动争议司法解释（二） | 2025-07-31 | 6/7/9条，6行 |
| 企业实施竞业限制合规指引 | 本机缺文 | 13条未收录 |
| 个人所得税法 | 2018-08-31 | 6条及税率表一，14行 |
| 民间借贷司法解释 | 2020-12-29 | 25/28/31条，9行 |
| 迟延履行债务利息司法解释 | 2014-07-07 | 1–4条，8行 |
| 关于进一步规范律师服务收费的意见 | 本机缺文 | 原引用仅给风险代理条款，未伪造条号 |
| 劳动合同法 | 2012-12-28 | 40/47/87条，8行 |
| 劳动合同法实施条例 | 2008-09-18 | 20/25/27条，3行 |
| 劳动法 | 2018-12-29 | 44条，4行 |
| 民法典 | 2020-05-28 | 585条3行、202条1行 |
| 民事诉讼法 | 2023-09-01 | 85条，4行 |

民间借贷的原官方引用 [CICC/12844](https://cicc.court.gov.cn/html/1/380/385/12844.html)明确为2020年第二次修正，25/28条的四倍LPR及31条过渡文字与所绑定镜像相符；不误指同名2015年文本。人损引用沿原 `2022修正` 声明；民诉85条定位到上表所示期间条文，避免同名旧版送达条文。以上只确证所引文本定位，`legal_applicability_verified:false`继续保留。其他仅按调用方数值/依据做的参数算术未新造法律引用。

本机历史按案件过滤，支持重开、整页刷新保留、确认清空及 XLSX 下载。深浅主题使用现行 `--ds-*` 变量，含实际 `--ds-accent-foreground`。取消未提交表单不生成底稿；逐笔计算可停止后续笔，已完成笔保留并告知。

## 营收、费用与业务统计（#144）

同一 client 另注册“营收分析”和“业务统计”两个应用页面。现行仓库无既有费用表，`fees` 是本产品唯一费用台账，仍在上述 calc.db，备份归属 `calculations-db`。金额为整型分字符串；汇总全部 BigInt，不使用浮点或 SQLite REAL 求和。案件及程序名称从既有 cases workbench 读面消费，不复制案件库或另造程序账。

| 路由后缀 | 动词 | 合同 |
|---|---|---|
| `fees` | GET/HEAD | 费用行，`case_id`精确筛选。 |
| `fees/save` | POST | `name/amount_cents/kind/status`，日期及来源；编辑须`id/expected_revision`。`kind=income/expense/advance`；收入/垫付为`pending/received`，支出为`pending/paid`。 |
| `fees/state` | POST | `id/expected_revision/status`；已收须`received_on`，已付须`paid_on`；改回待收会清到账日，垫付付款日仍保留。 |
| `fees/delete` | POST | `id/expected_revision`；移出台账及统计，保留删除标记供同源幂等。 |
| `fees/source-close` | POST | 来源实际持久结案后调用：`source_type=case/consultation,source_id,name,amount_cents,closed_on,received_on?,case_id?,notes?`。`source_key`原子唯一防重。案件核状态/结案日及独立`agency_fee_cents`，拒用标的额代替；咨询核实际持久化的状态/结案日/报价，并从来源确定案件和初始到账日。删除后重复事件不复活。 |
| `revenue` | GET/HEAD | 当前四卡及12个月实收趋势，同源供首页；可按`case_id`筛选，`year`仅选趋势范围。 |
| `statistics` | GET/HEAD | 五维页面消费，`year/case_id`；年度四卡/表/折线、案件结构和当前在办承办人负荷。 |
| `notification-sources` | GET/HEAD | 同一台账已实际支付、未回收且具名填入`due_on`的垫付记录，供既有提醒消费；缺期/缺付款日给`partial.advance`精确计数。 |

费用`due_on`是调用方填写的约定收付日期；垫付款界面明确标为“约定垫付回收日”，不拿发生日/付款日推算。旧表升级只加可空日期列（空串），旧记录不猜测补期。提醒源回`{ok:true,available:{advance:true},advance:[{id,title,due,caseId,direction:'advance',paid:true,recovered:false,route:'juscite-revenue'}],partial:{advance:{status,missing_due_on,missing_paid_on,note}}}`；已回收、已删除和尚未实际付款不返回。`available:true`表示唯一费用源已接通，`partial`仍单独报告记录缺期；通知域应保留该提示。

营收页消费`navigationTarget.sourceId`定位真实费用行；经核source-key的咨询/案件行提供“查看咨询/案件”，使用唯一壳导航反查具体来源。普通手动分类标签不会伪装成已经核验的业务链接。

本月/本年实收只计律师费等收入的到账日，垫付收回不算收入。待收包含已发生未收回的收入和垫付，分项同时显示。已付为累计实际支出及垫付款，按付款日。年度待收按发生年展示当前余额，不是历史年末快照；未标日期不猜测归年，页面列缺失提示。年份筛选同时作用于卡、折线及明细。案源转化现消费cases唯一`leads/statistics`实际分母，按线索登记年及关联案件筛选，真实转换并建案者计入分子；零分母显示无可计算比例。案源接口失败才显示具体UNKNOWN原因，不拿收案数替代。其他尚未接通的结案入账/首页/最终包验收仍按原票保留。

每个 G2/工具入口复制一次已准入 `ctx.connection.requestHeaders?.()`，沿参数传至 Q03/案件/期间回环。仅透传 cookie 白名单，最终目标限 `http://127.0.0.1`，`redirect:'error'`，不读全局 cookie、不存审计/历史。缺该 face 的旧测试上下文返回空头兼容；真实账户保护由平台准入，不设裸 bearer 绕过。发行方利率 fetch 不接收账户 headers。

## 来源与覆盖

`rate-data.json` 保留原63行逐行银行对照、原日期与纠正注记。LPR补齐2019-08-20至2026-11-20全部88次公布值，逐日两档与[全国银行间同业拆借中心](https://www.chinamoney.com.cn/chinese/bklpr/)公开历史接口（POST，按一年窗口）匹配。25条历史基准的实际113档（19×5＋6×3）逐值匹配[人民银行货币政策司官方历史表](https://www.pbc.gov.cn/zhengcehuobisi/125207/125213/125440/125838/125888/2968985/index.html)，并与[发行方自编读本](https://guiyang.pbc.gov.cn/guiyang/113337/114084/3540759/2018051811593716305.pdf)PDF第44/45页（印刷37/38页）互证，`issuer_primary_check:VERIFIED`，可用于所选参考序列算术。原63条的发行方数值现为63/63，扩展LPR后总计113行。

官方历史表不是25条各自的当日公告。`issuer_source_kind:ISSUER_OFFICIAL_HISTORY_TABLE`明确来源；原始当日公告仅2007-09-15另获原件，其余24条`issuer_original_check:UNKNOWN`。25条首次公布日期均UNKNOWN：基准记录`published_on:null`、`effective_on`为官表调整日，查询另回`reference_on/date_basis`；LPR仍按`published_on`。历史表网页日期2015-10-24不充当各次公布日。未知来源的合成负例仍验证默认拒算、显式候选`effective:false`；不把数值核验称为个案法律适用验收。

两项日期纠正均留字段与原来源：原候选2026-02-20应为2026-02-24；银行汇总页2021-02-22应为2021-02-20，后者同时核[发行方原始公告](https://www.chinamoney.com.cn/chinese/rdgz/20210220/1894573.html)。公布日之后超过最后已获取节点拒绝外推；不以“上月不变”填未来行。刷新只取公开发行方接口，再与已存历史按公布日合并，保留历史。

`sources.json` 列本次查阅的官方文本及自身表述；无外部源码、竞品表达或模板原件。其核验不代表律师对个案适用作出结论，结果 `basis.legal_applicability_verified:false`。

原104底稿工伤八级示例“9个月”与其月数表及[现行《工伤保险条例》第三十七条](https://rsj.sh.gov.cn/tgwyxzfgwj_17255/20200617/t0035_1388264.html)不符；本实现八级按11个月，九级9个月，未改原始23条基准期望。年休假离职折算支持当年在本单位起始日，不能把入职前天数纳入；一至六级津贴需具名最低工资兜底。

劳动补偿沿既有Q03的年限、三倍封顶与12年计算，仅在P适配层补参数：`minimum_wage_yuan`先做实施条例第二十七条最低工资兜底；该值及`avg_wage_yuan`须有对应`_source`具名。未提供最低工资只做所给月工资试算并明确提示未核兜底。`multiple:n+1/n1`必须提供独立`notice_wage_yuan`与`notice_wage_yuan_source`，依据实施条例第二十条核上一个月工资及适用口径，不自动套用N的平均或封顶基数；适用第四十条前提由律师确认。N、2N、N+1均返回`total_yuan`，底稿主要结果可直接复核；输入原值和依据随历史保存。

## 定向验证

`calc_crosscheck`现覆盖目录全部37个不同计算项目，并保留原五个算术target及既有Q03加班入口。Q03/费用/期间适配通过同一个实际计算执行器的内部无持久模式运行，复制当前准入cookie后只发本机回环，不写计算历史、不增第二公式。验收保留原23例和新增纯计算30例，另补15个适配独立例，共68例逐条对拍、两轮确定性一致；目录37项均有期望值断言，不以表单请求成功代替数值对拍。

- `node probes/probe-113-calc-toolface.mjs`：真实挂载、五工具、十四插件API、审批、原算术/负向/退役。全池数量由集成人独立重锚。
- `node probes/probe-126-calculators.mjs`：读取原104的23条未改基准过真实runner、30例独立新增期望、360期等额本息逐行对Python Decimal、真实DSH/Q03适配、13组表单、历史/XLSX、来源拒绝与刷新恢复。只用合成隔离根。
- `node probes/probe-160-generic-period.mjs`：通用期间行为与原预设冻结状态。
- `node probes/probe-144-calculator-ui.mjs`：真实 AppDrawer/SlotOutlet、实际插件挂载/Q03 RPC/laws域合成镜像，走13组入口、表单、逐笔LPR、回链、下载、刷新、跨案件、取消/清空、错误及深浅主题；不启动生产账户或安装包。

- `node probes/probe-144-finance.mjs`：独立四卡/年度对账、精确整数分、状态机、同源并发幂等、删除/重开、来源和调用头合同。
- `node probes/probe-144-finance-ui.mjs`：正常应用入口走咨询费500到账/回退、垫付/支出、跨案件、刷新、五tab/年份、图表/明细及删除取消。
- `node probes/probe-144-calc-transport.mjs`：合成账户 cookie 白名单、并发上下文隔离、无上下文不取 cookie、外部目标/重定向拒绝；不代证平台实际账户准入。
- `node probes/probe-144-article-links.mjs --runtime-dir <已编译dist绝对路径> --mirror-root <实际默认五文件镜像>`：真实Calc HTTP、同一laws reader、非诉费585高条号与13份文件的实际段码/版本，及三类具名缺文；不启动产品/浏览器、不修改镜像或公式。

法律适用、地区数据真实性、最终候选正常UI/Office打开、整包门禁与清洁系统安装不是这些专项探针的通过结论。原63行官方数值及选率日期已逐行核验，历史核验工序到当前P的对应见[来源核验档](../../../docs/absorption/104-calc-domain/rate-source-review-20261204.md)；24份同时代原公告和25个首次公布日期仍UNKNOWN，不代证个案法律适用。
