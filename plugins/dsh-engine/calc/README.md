# @juscite/dsh-calc（#113 calc 计算插件建包）

「算钱/算期」功能点的**模型工具面**（插件整合矩阵 v3 calc 行；跨业务域汇集）。
**本体不在本包**：计算规则本体 = Q03 九族十件计算器（runtime `juscite.legal.calc`
模块，存量不动）与 JC 规则包经桥（`juscite.mcp.jc`，juris-calculus）；
#104 移交底稿（JC 分册清单+对拍基准 ≥20 条）就绪后本体规则经 JC 侧流程入包。
本包只做工具面（速查查询 / 对拍 runner / 换算）——票面铁律「本包只做工具面」。

## 工具面（3，全部 ctx.tools.register → EXACT-NAME → 审批门既有链）

| 工具 | 面 | 说明 |
|---|---|---|
| `formula_lookup` | 速查查询 | 闭集公式/期限/费用条目簿 18 条（六类别：补偿赔偿/加班工资/利息/期限时效/诉讼费用/收费与大写）。每条带法条锚+口径性质标注+`calc.q03_method` 指针（指回本体计算器）。id 精确查（404）/category 闭集过滤/query 关键词子串/无参总览。确定性。 |
| `calc_crosscheck` | 对拍 runner | 基准用例（{id,target,input,expected}，1..200）逐例过确定性算术核比对期望值 → 逐例 pass/fail+汇总。规则闭集 target 五件：`interest.simple`/`labor.severance_n`/`labor.overtime_tier`/`period.add_days`/`period.add_months`。同输入两次运行逐字节同产出。#104 对拍基准底稿就绪后经此逐例复验。 |
| `calc_convert` | 换算 | kind=rate：利率年/月/日比例换算（month=年/12、day=年/365；精确分数 num/den + 定点串，12 位内不能精确表示给四舍五入并具名）；kind=money：元→分/万/亿精确换算（BigInt 整型分域）。 |

## 纪律与边界

- **Decimal 铁律**：金额一律整型分（BigInt），输入输出均元字符串（≤2 位小数）；
  比率用分数（num/den）传递；单次舍入四舍五入到分；零浮点。对拍算术核=独立
  第二实现侧（对拍语义），期望值侧来自基准底稿/本体既有输出。
- **诚实边界（不代判）**：是否构成违法解除、违约金酌减、起算日认定等属法律判断
  ——条目 notes 具名不代判（与 Q03 同纪律）；三倍社平封顶判断在 Q03 本体
  （avg_wage_yuan 参数），本包 runner 核只做年限折算算术。
- **利率数值不内置（fail-closed）**：2006-2026 利率数值库（基准→LPR）=
  #104 移交底稿就绪后进包；当前所有利息类计算一律要求调用方提供
  `rate_source`（来源具名），缺省=具名拒。
- **法条锚两档性质**（index.js 头注同文）：`法源仓逐字核验（2026-11-24）`=
  建包日对 legal-cn-core-codices corpus 有效版本逐字检索核对条号与规则文字
  （民法典 188/201/202/585、劳动合同法 40/47/82/87、劳动法 44、
  劳动争议调解仲裁法 27、民诉法 171/216/250）；`转述口径（Q03 同源）`=
  沿承 runtime juscite.legal.calc SOURCES 的既有转述口径与其自身核验注记
  （481 号令 13/14 条、法释〔2014〕8 号、司发通〔2021〕五档、21.75 折算、
  F108 大写），本包未另做逐字核验，如实标注。
- **节假日顺延不内置**：期间末日为法定节假日的顺延需法定节假日历
  （#99 管家底座范围）；本包日历核=纯日历算术（民法典 201 当日不计入、
  202 对应日/月末日口径），条目具名此边界。
- **零 HTTP 面**（inject 仅 tools）；零存储；零凭据；runtime `src/` 零改动
  （I-1 路由表不动，插件不进路由表）。
- **首批边界具名**：补偿/工伤/赔偿的完整计算（含封顶/地区数据依赖）、利率
  数值库、节假日历=#104/#99 底稿就绪后随本体面扩容进包；大写金额→数字
  解析暂不在 calc_convert（Q03 `amount.words` 有数字→大写；docs 包合同审查
  内部有解析器——避免第三份实现，待 #104 底稿定对拍口径后随批扩容）。

## 形态

- 四件套：`index.js` + `package.json` + `cordis.patch.yml` + `README.md`；
  模块 id `juscite.bridge.juscite-calc`（patch 行 id `juscite-calc`）。
- 来源=**本仓新写**（#113 施工票；非上游拷贝，SHA 随 git 提交自证）——
  见 `plugins/dsh-engine/PROVENANCE.md` calc 节。
- 探针：`probes/probe-113-calc-toolface.mjs`（挂载/工具/对拍样例三段）。
