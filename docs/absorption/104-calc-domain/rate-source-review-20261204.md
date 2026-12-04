# #126 原63行利率数值来源核验档

核验日期：2026-12-04。性质：**发行方官方数值逐值核验**，不是法规规范文字、正式JC规则包、作者签署或个案法律适用认证。适用性字段继续为 `legal_applicability_verified:false`。

## 来源、对象与产物

- 原对象：[104底稿README](README.md) B3–B5及[利率参照表63行](利率参照表-2006-2026.csv)，历史底稿的 `per_value_verify:PENDING` 和LPR五列填充缺陷原样保留。
- 当前入包对象：[rate-data.json](../../../plugins/dsh-engine/calc/rate-data.json) 的 `intake.rows` 63行及其按era、effective_on/published_on连接的 `records`。原CSV日期/era与intake 63/63同序一致；保留candidate_date和后续明确纠正，不静改原底稿。
- 本档逐行记录：[rate-source-review-63.csv](rate-source-review-63.csv)，63行=25条基准+38条原intake LPR。字段列原行号、原日期、现日期键、官方日期列、当前/官方实际档值、核验性质及官方来源。
- 扩展库113行=25条基准+88次LPR公布；不能把113行与基准113个实际期限档混用。当前全部实际数值格289=113基准格+176 LPR格。本档不新造运行时数据表或法源。

## 核验方法与结果

| 对象 | 第一方依据与具体定位 | 本档结果 |
|---|---|---|
| 原25条基准及实际取值日期 | [人民银行货币政策司官方历史表](https://www.pbc.gov.cn/zhengcehuobisi/125207/125213/125440/125838/125888/2968985/index.html)“调整时间”行及各期限列；2014-11-22注释简并为三档。[发行方自编读本](https://guiyang.pbc.gov.cn/guiyang/113337/114084/3540759/2018051811593716305.pdf)PDF44/45（印刷37/38）为既有互证 | 25/25行，113/113实际格；effective_on取官方调整日，不以该网页发布日期代替 |
| 原38条LPR及扩展88条 | [全国银行间同业拆借中心](https://www.chinamoney.com.cn/chinese/bklpr/)页面实际脚本所指 `POST /ags/ms/cm-u-bk-currency/LprHis`，按2019–2026年度窗口；留存原始JSON `records.showDateCN/1Y/5Y` | 原38/38行；扩展88/88日期及两档。LPR仅两档，不把1Y复制填为其他期限档 |
| 已显式纠正的日期 | 原候选2026-02-20→官方2026-02-24；银行汇总2021-02-22→官方2021-02-20。后者[发行方原公告](https://www.chinamoney.com.cn/chinese/rdgz/20210220/1894573.html)明确该日3.85%/4.65%、下次发布前有效 | 原候选/银行来源保留，实际按已取得的官方日期取值 |
| 当前取值、覆盖与性质 | [rates.js](../../../plugins/dsh-engine/calc/rates.js) `rateDate`、`lookupRate`；[README来源与覆盖](../../../plugins/dsh-engine/calc/README.md) | 基准按effective_on、LPR按published_on；未核验拒有效查询、候选明确无效；超过已获取覆盖拒绝外推。个案法律适用始终false |

本轮将既有留存PBC原HTML的tr/td与产品逐值核对，再将8份留存NIFC原JSON与产品核对，原63行全部一一对应。数字是证据对象分母，不是新增加的运行测试数。本轮没有启动产品/R/CLI/GUI。已有独立专项仍分别为30/30（含113基准格）与79/79，本档不重跑、不相加异质内层分母。

原始材料索引：既有 `p126-issuer-acceptance.md`、`p126-160-168-facts-acceptance.md`、`p144-issuer-benchmark/issuer-audit.{json,md}`、`source-manifest.json`、官方历史HTML与PDF，以及 `rate-sources/issuer-lpr-2019.json` 至 `issuer-lpr-2026.json` 和逐行comparison。它们是施工原始收据；本档只把当前P来源状态与104历史底稿连接起来，不复写原日志。

## “JC侧核验档流程”的证据解释

104明确区分：README B4/B5及后续工单2要求63×官方逐值核验；《JC-分册清单》96要求法条引文按既有SOURCES先例核原文后升档，97又要求数值具名来源/coverage fail-closed，98的YAML规则规格是另一动作。`calc/index.js`19–24及插件池PROVENANCE502–506把核验档解释为来源、核验文字与性质，未规定额外业主签字或某个独立审核人。

现有63行的官方来源、逐值核对、日期/覆盖和数据实际入包已具备；此前缺的是104历史PENDING→126当前核验结果的集中对应档。本档补其可审查证据，不生成新的信任凭证。

**没有声称已运行JC正式规则包流程。** 只读核到juris-calculus当前 `configs/packs/cn-official/manifest.yaml` 仍blocked、rule_files/source_files为空；其 `docs/contracts/RULE_PACKS.md` 的签名/晋级针对RuleV4推理规则包，不是本利率事实CSV的既定专用核验格式。其当前local接口还明确LOCAL-RECORD、signature_status=not_used。不能拿同仓另一正式规则包制度新增本票外部签署门禁，也不能将这份P事实档伪称为JC签发产物。

现P归属下，本档可作#126率值入包核验的对应收据；历史“JC侧”到当前P承接的工程归属由主集成在现有台账明确登记，属于内部可完成的口径连接，不是等待独立业主批准/外部法务的阻塞。完整#126其它DoD仍分别按其实现/测试证据判断。

## 保留的UNKNOWN

25条基准首次公布日仍UNKNOWN（published_on:null）；同时代原始公告仅1/25另取得、24份UNKNOWN。官方调整日/实际数值已有依据，这两项不改写成未知数值，也不新增为本票逐值核验的门禁。任何给定日期下该选何法律利率、哪些规则适用于个案仍未认证。
