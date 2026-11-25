# #111 竞品专利域吸收摸底成册（域外摸底：专利 194 件脚本/方法分流 + 归家提案——新域 vs 域2 扩展）

> 票面：laubeing-droid/juscite#111（业主 2026-11-23 盘查「全都要」拍板收，域外分册先行；净新候选→再拍，**不开施工**）。
> 本目录 = 票面 DoD 的**纯摸底产出**：Juscite 仓**零代码变更**（本文档/CSV/MD 全部为非代码交付物），
> 蒸馏区**全程只读**（`ls/find/wc/grep/head/Read/py -3 -I`；盘点器落 `%TEMP%\111-scratch\`，不在被盘树），
> 源件**零进产品仓**（🔴禁通道直搬——所有吸收均为「参照：做法/纪律/公开数值事实」）。
> 摸底日 2026-11-25。distill-scan 详单锚：`juscite工作区/.tmp-cli-20261120/distill-scan/`（zone-scan §5.3⑨/§附录 github 28 仓行）。

## 验收摘要（本票实际执行）

| 项 | 命令/方法 | 结果 |
|---|---|---|
| 194 件计数与逐件盘点 | `py -3 -I` + `\\?\` 长路径前缀遍历 wave3 源仓全树（445 文件），按扩展名/子技能/角色分类 | **py=194** ✓（tools 141 + tests 52 + repo 脚本 1）；md=144；8 个子技能目录（7 个含 py + patent-exam-policy 纯文本 12 件）→ 与盘查「194 件（7 个子技能）」吻合（盘查口径=含 py 的 7 个） |
| 票面方法主题三组数 | 同一脚本读三波 `workbench/all_records.jsonl`（5,678+485+447=6,612 行，shape 2,794 issue_key 口径复现） | `cn-patent-disclosure`=**12 条/4 源**、`patent-prior-art-search`=**4 条/3 源**、`cn-trademark-registration`=**9 条/3 源**——与票面「专利披露 4 源/12 条、现有技术检索 3 源、商标注册 3 源/9 条」**逐项吻合**（源=引文路径内源技能目录；条=全件型） |
| hub patent-* 族（票面「未计」） | `os.listdir` + 逐包 walk 计数 | **77 包 / py 153 / md 主导**；LICENSE 文件仅 12/77（65 无）→ 附件B |
| 重复检测 | 全仓 194 py 逐件 sha256 + 同名分组 | 精确重复组 3 组 9 件（stdio_utf8.py×5 + `__init__.py`×2 组）；同名共享基建 10 组 39 件；**独立内容 188 件** |
| #110 联动 | 读 `held-review-round1-20261125/held_review_round1_20261125.jsonl`（942 行）+ `held_records.jsonl` 回源 | 专利味放行 3 行具名（§五）；2 条计算候选 body+引文全文取回（官费/滞纳金表 + 五维估值模型） |
| 通道/凭据/float 红旗扫描 | `py -3 -I` 正则扫 236 个 py/yaml | URL 域清单（§六）；**零硬编码凭据**（api_key 全走 env 名引用）；`float(` 18 处全在向量坐标/渲染/等待秒数，**无金额计算件**（decimal 0 处=无钱可算） |
| 门禁/探针 | — | **NOT_RUN（如实记）**：零代码变更非门禁票，#104–#110 先例同口径 |
| 只读纪律 | 蒸馏区全部经 ls/find/wc/grep/head/Read/py -3 -I | 合规；Juscite 仓仅 docs 非代码交付物 |

## 〇、一句话结论（归家提案预览，详§七）

**建议不新立第八域**：知产办案按既有八域「域2 案件扩展（知产子域）」归组，承载形态=**净新 DSH 插件**（知产办案包，甲栏功能），方法文本出口=#109 手册线知产/涉外分册，2 条已放行计算候选经 JC 侧流程入包（对拍复验），脚本面=做法底稿喂后续插件票。五项拍板点呈业主（§七 4 项+§九 新增杨卫薪预设处置 1 项）。

## 一、口径对账（票面每个数字 vs 本次实测）

| 票面/盘查口径 | 本次实测 | 判定 |
|---|---|---|
| 「专利脚本 194 件（七子技能）」 | 194 py = 7 子技能 193（tools 141+tests 52）+ 仓级 `scripts/generate-star-history.py` 1；另有第 8 个目录 `patent-exam-policy`（12 件，**0 py**，纯方法/政策面） | ✓（「7 个子技能」=含 py 口径；8 目录全貌如实记） |
| 「专利挖掘/检索/撰写/申请文件审计/审查意见答复/专利地图」 | 六能力对号：挖掘=patent-disclosure、检索=patent-search、撰写=patent-application、审计=application tools（audit_claims/check_support/check_numeral_register/material_gate）、审查答复=patent-oa、地图=patent-map；另有 docket（案卷会稿）/reader（通俗解读）/exam-policy（政策简报）=票面未列的 3 个能力面 | ✓ 且补全 |
| 「hub patent-* 多包未计」 | 77 包名含 patent（hub 总 2,049 包）；py 153；12/77 有 LICENSE 文件 | ✓ 具名成册（附件B） |
| 「专利披露 4 源/12 条」 | 12 条全件型/4 源技能目录（patent-mining-disclosure-skill、patent-disclosure-builder、patent-writer-cn、patent-disclosure-skill） | ✓ |
| 「现有技术检索 3 源」 | patent-prior-art-search 4 条/3 源（patent-assistant、patent-professional-agents、code-patent-validator） | ✓ |
| 「商标注册 3 源/9 条」 | 9 条/3 源（trademark-registration-assistant、trademark-prescreen、opc-ip-toolkit） | ✓ |
| 盘查「知产办案方法（专利/商标/版权）2 来源：skillhub L2（patent 487+trademark 57+copyright 57，L2 已蒸 1,587）」 | 未复算（L2 粮仓属 #109 移交口径）；本票 Annex C 以 issue_key 维度补全 111 条/88 键 | 口径分层如实记：#109 管 L2 粮仓整册，本票 Annex 管 wave1–3 台账 method 件型具名 |
| #110「专利 2→#111 联动[1 条与计算集重叠，20+2−1=21 对账闭合]」 | 放行集里专利味行 3 行：`cn-patent-application`（官费/减缴/滞纳金计算基准及关键期限表，r3-bb9b1966）、`patent-value-assessment`（五维估值，r3-dc6fb8ee）、`cn-patent-disclosure`（官方交底书模板 2026VT1.0，r3-6eb23b47，件型=template 归模板 18 口径）；排期表具名两条=前两条（record 内 `cn-patent-application`/`patent-value-assessment`），排期表行内 `valuation-model-rules`/`patent-fees-deadline-calc` 为行文别名非台账 issue_key | ✓ 对账闭合 |

## 二、主吸收对象：handsomestWei--patent-disclosure-skill（「中国专利.skill」）

**锚**：`route3-wave3-full-v1/sources/wave3-20260918/github/handsomestWei--patent-disclosure-skill/`（wave3 快照 2026-09-18；`SKILL.md:4` version **4.10.0**）。
**许可**：`LICENSE:1` = **MIT**（Copyright (c) 2026 handsomestWei）——本域唯一 MIT 全仓脚本源，直收候选资格最高（做法/代码均可参照，仍按「只收做法、独立重写」保守纪律）。
**栈**：Python 3.9+、Playwright（mermaid 渲染 + CNIPA 抓取共用 `browser.py`）、python-docx/latex2mathml/PyYAML/mammoth/python-pptx（`requirements.txt:1-17`）；依赖全部声明，无隐藏二进制。

### 2.1 八子技能全貌（SKILL.md 头 frontmatter 逐个读过）

| 子技能 | 定位（SKILL.md description） | py | md | 角色 |
|---|---|---|---|---|
| patent-disclosure | 中国专利交底书：发明/实用/外观专利点挖掘、轻量查新与成文、保护型 1+N 布局 | 63 | 50 | 挖掘+成文主力（tools 39：CAD/线稿/公式/md_to_docx） |
| patent-application | 已有交底→权利要求书/说明书/摘要/附图四件套，问题清单不阻塞主文件 | 20 | 20 | 撰写+审计（audit_claims/check_support/material_gate） |
| patent-docket | 交底+申请一条龙案卷：阶段表、缺口最多改三轮、缺事实问人不编 | 9 | 19 | 案卷状态机 |
| patent-oa | 审查意见问答与草稿；案例库 sqlite+向量可选，案例脱敏入库 | 22 | 17 | 审查答复 |
| patent-reader | 公开号/PDF→通俗笔记、图谱、Obsidian 入库 | 50 | 16 | 解读+抓取 |
| patent-search | 国知局公布公告著录检索（发明人/申请人/分类号/名称/摘要） | 12 | 4 | 著录检索 |
| patent-map | 基于已入库解读的专利地图五种图，bge-small-zh 向量摊开 | 17 | 5 | 图谱/可视化 |
| patent-exam-policy | 对照国知局近期口径出交底用政策简报（**0 py**，纯方法面） | 0 | 10 | 手册线+检索面参照 |

### 2.2 194 件三态分流（附件A 逐件）

| 态 | 件数 | 说明 |
|---|---|---|
| **脚本（tools，做法底稿候选）** | **141** | 全部 `skills/*/tools/`，中英文 docstring 齐全；代表件见 §2.3 |
| **测试件（tests）** | 52 | 期望行为规格=确定性检查器的对拍参照价值（同 #104 以测试当规格的用法） |
| **仓级杂件（repo-script）** | 1 | `scripts/generate-star-history.py`（451L，GitHub star 图生成）——无吸收价值，登记即可 |
| **重复** | 9 件/3 组 | stdio_utf8.py×5（Windows UTF-8 终端垫片，40L，跨技能复制）+ `tests/__init__.py`×2 组（2L 占位）——「重复」态计入但不单独吸收；**独立内容 188 件** |
| （旁证）方法文本 md | 144 | prompts 80 + references/docs/examples/assets/root 64——**手册线出口**（§四）；另有 docx 1（外观示例）+ pptx 1（专利示例 deck，zone-scan §5.4 件型）+ go 4（lineart WLS 校验器）/js 14（地图前端）等 |

### 2.3 代表件做法摘要（吸收价值排序）

**A. 权利要求结构审计（确定性检查器族）——`patent-application/tools/`**
- `audit_claims.py:1-10` 权要编号/引用/过渡语/宣传措辞正则检查（`CLAIM_START`/`REFERENCE`/`TERM_INTRO`/`PROMO` 四正则 `:23-29`，`split_claims` 状态机 `:37-44`）——与工作区「案号/法条/文档分块用正则、AST、状态机确定性解析」纪律同构，可直接作 docs 包 contract_review 式 runner 的专利版底稿。
- `check_support.py`（249L）权要↔说明书↔附图机械对照，「语义是否写够仍靠 prompts/consistency.md」——**机械面归脚本、语义面归模型**的分工线，与 math-to-system 判定器哲学同构。
- `material_gate.py`（301L）材料门禁「缺则 exit 2，勿空写申请」=fail-closed 先例。

**B. 公式受限代算——`patent-disclosure/tools/formula_eval.py`（299L）**
「只允许 + - * / min max 与简单分式，禁止任意代码」——工作区金额 Decimal 纪律在非金额公式域的同型护栏；`formula_chem.py` 元素符号合法+原子守恒、`check_formula_plan.py`（308L）来源标记/禁装饰音/数值例校验=公式面 DSL 治理先例。

**C. md→docx 可编辑公式引擎——`md_to_docx.py`（1,404-1,416L）+ `math_to_omml.py`（288-289L）**
LaTeX→MathML→OMML 可编辑 Word 公式，「失败回退保留源文本」（requirements.txt:3-4）——域1 文书 doc_export 的公式能力缺口底稿（#116 扩容候选参照，防重复：已有承接面=doc_export(format=docx)，本件是**公式面**增量）。

**D. CNIPA 检索与分页纪律——`patent-search/tools/cnipa_search.py:1-11`**
「默认只翻 max_pages（默认 3 页）；`--complete` 显式穷举；分页未完成时 `complete=false`，**禁止称为全部**」+「读到总页数才能说已翻完」——穷举诚实纪律，可作任何检索面（法源/案例检索）的参照条款。爬虫 `cnipa_crawler.py`（984L）=公布站高级查询独立实现；epub 站族（epub.cnipa.gov.cn）14 文件用于交底查新/解读取件——🔴通道不做直搬（§六）。

**E. 本地向量图谱——`patent-map/tools/`**
`embed_layout.py` fastembed+PCA 摊开、「向量不进前端 JSON」（`:1` docstring）；`model_store.py`（434L）只装 ONNX 不依赖 PyTorch、固定用户目录；`serve_map.py` 只绑 127.0.0.1 随机端口；`map_cache.py` 按 path+mtime+size 失效的 SQLite 加速副本——viz 域 (#115) 本地检索/图谱参照，零云依赖形态。

**F. 案例库+轻脱敏入库——`patent-oa/tools/`**
`store.py`（444L）sqlite 案例库「元数据始终可用；向量（sqlite-vec）可选」=降级可用分级；`redact.py`（62L）规则型轻脱敏+「入库前仍须人审」；`ingest_case.py`（372L）写 Obsidian 笔记并更新向量——知产办案知识库形态参照；脱敏面**只经 anonymizer 唯一通道**（#107 红线，此处仅记做法）。

**G. 案卷状态机——`patent-docket/tools/`**
`docket_spec.py` 阶段表与枚举（与 references/phases.yaml 对齐）+`init_docket`/`validate_docket`/`emit_tracker`——cases 域案件阶段追踪的现成形态参照（#94 data-provider / cases 包扩展点候选，防重复：已有承接面=cases 包，本件是阶段表**做法**参照）。

**H. 政策简报源分层——`patent-exam-policy/references/sources.yaml:1-7`**
「给人打开，不是爬虫清单；优先栏目首页；**WAF 挡住就记失败，不要假装读过**；layer A=可进主表/B=官方但不得单独作为改技能依据」——法源域 fail-closed 引用纪律的同类表述，喂 #106 参照。

## 三、hub patent-* 族（77 包，附件B）

- 构成：**md 方法卡主导**（多数包 py=0）；py 较重的=checking-cn-patent-format 24、patent-disclosure-skill 31、patent-invalidation 14、patent-mining-disclosure-skill 14、patent-pdf-to-md 12、zeelin-patent-retriever 5、patent-search 6、patseek-patent-search 6。
- **同源异版判定**：hub `patent-disclosure-skill`（`SKILL.md:4` version 2.0.0）与 wave3 主对象（4.10.0）同项目；64 件中仅 8 件 sha 与 wave3 重合 → **旧版快照，非独立来源**。防重复提案：本域按 wave3 v4.10.0 一件吸收对象计，hub 旧版不另立。
- 通道族：linkfox-eureka/zhihuiya（智慧芽）/佰腾/9235/PatSeek/USPTO PatentsView/EPO OPS/Google Patents = **商业或境外数据通道**——🔴一律禁通道直搬，只收「检索式构造/结果呈现纪律」做法（#106 元典先例同口径）。
- 许可：仅 12/77 有 LICENSE 文件（84.4% 无）——**默认只收做法零转录**（#107 对 zhihe 同口径）；逐包许可复核留待施工票。

## 四、方法主题分流（手册线出口 → #109 联动）

- 票面三组数（12/4/9 条）对账吻合（§一）；**全件型 12 条里 method 件型仅 3 条**——census §5.2「M 条」不滤件型，Annex C 以 method 件型为准并扩到三波全量。
- **附件C**：三波 all_records 中 issue_key 含 patent/trademark/prior-art/ip 的 method 件型实测 **111 条 / 88 个主题键**（cn-* 中国法可入知产分册正文；us-* 美国法域=涉外分册参考，即 #110 口径的法域前置族）。
- #109 票面移交对象句已含「另有：专利商标、广告合规、咨询六步法、美国法域与欧盟专题（涉外分册参考）」——**本 Annex 即该句的具名清单**，移交清单正本仍归 #109 产出（双票不重复施工：#109 产清单，#111 供名册）。
- wave3 主对象仓在台账里有 **3 条记录**（readable `w3g-github-20260918--handsomestWei--patent-disclosure-skill.md` 标题行「3 条 record」实测吻合）：`patent-disclosure--disclosure-workflow`（workflow）、`--application-four-piece`（workflow）、`--suite-capability`（tool_capability）——**双出口铁律判定：workflow/tool_capability=工作台线候选（归本域插件票底稿），不进手册线**。
- 另：wave3 `agent-for-legal-cn` 3 条中国专利 rule_candidate（侵权判定框架/绝对新颖性宽限/客体适格三要素）+ `claude-for-legal` IP 族 rule_candidates——rule 面走 #110 批3–5 排期线，不属本票施工。

## 五、#110 联动：已放行 3 行 + 跨票记 1 项

| record_id（held_review_round1_20261125.jsonl 行号） | issue_key | 标题 | 判定 | 本票接法 |
|---|---|---|---|---|
| r3-bb9b1966（:724） | cn-patent-application | 专利官费、减缴与年费滞纳金计算基准及关键期限表 | 放行（复核通过） | 计算候选：官费基准（申请 900/500/500、实审 2500、附加权要 11 项起 150/页 31 起 50、滞纳金 5%/月×6 月封顶、减缴 85%/70%、关键期限表）——**2024-08 口径，激活时须对国知局当期公告复验**；经 JC 侧流程入包+对拍复验（#104 先例），禁直搬 |
| r3-dc6fb8ee（:829） | patent-value-assessment | 专利估值五维权重（技术/法律/市场 25%+经济 15%+战略 10%）+法律稳固性四因素+TRL 九档+收益法 | 放行（复核通过） | 记录体已自带告诫「权重/渗透率/许可费率/折现率原文无取值来源…作者自建非法定准则」——激活须补参数假设+敏感性说明；同经 JC 流程 |
| r3-6eb23b47（:431） | cn-patent-disclosure | 官方专利交底书模板结构（2026VT1.0）与两份官方填写范例 | 放行（复核通过） | template 件型（#110 归模板 18 口径）→ #102/#116 模板库线具名联动 |
| （跨票记）r3-1e7eb3e9（:106） | us-patent-claim-mapping | Jaccard 权利要求映射启发式（非法律标准） | **UNKNOWN（待业主一句话）** | #110 README:38 已呈；本票仅知产视角补记：内容法域中性，若放行归本域涉外分册/做法底稿 |

维持（法域前置）的美国专利族（侵权分析八节模板/Markman 简报/起诉状九节/claim-drafting 六表等 10+ 条）=#110 批3–5 排期，涉外分册参考，本票不展开。

## 六、渠道与许可红旗（🔴汇总）

1. **网络通道不直搬**：epub.cnipa.gov.cn（14 文件，交底查新/公布检索/解读取件）、patents.google.com+patentimages（PDF 取件）、ipcpub/cdn.wipo.int（IPC 表，另有「Browser never fetches WIPO」离线化先例 `ipc_titles.py`）、api.minimaxi.com/api.openai.com/dashscope/open.bigmodel.cn（embedding 多厂商适配，**api_key 全走 env 名引用** `patent-oa/tools/config.py:35-71`，零硬编码凭据实证）、hf-mirror/huggingface/modelscope（模型下载）。吸收姿势=做法/解析器/门禁纪律参照，通道一律换调用方具名提供（#104 政策 API 红旗同判例）。
2. **许可**：主仓 MIT（唯一全仓脚本 MIT 源）；hub 族 65/77 无 LICENSE——零转录纪律；`.github` CI token=上游自身 CI 件不吸收。
3. **金额纪律**：decimal 0 处=本域无金额计算件；官费/年费表是**数据表**不是计算代码，入 JC 须 Decimal/整型分重写+对拍（浮点禁令自动合规）。`float(` 18 处全在坐标/渲染/等待秒数，不属金额管辖。
4. **实践口径时效**：官费基准 2024-08、滞纳金/减缴规则、政策栏目（sources.yaml 指向 cnipa.gov.cn 现行栏目页）——激活前一律对当期官方公告复验（fail-closed）。

## 七、归家提案（DoD2——呈业主拍板，本票不施工）

**三问对照（准入闸，铁律⑤）**：
1. **主仓既有面**：八域无专利对口（盘查实证+本票 §2.1 能力对号复核=净新能力，非既有功能点扩容）；但**归组面**都在——文书产出（docs 包）/案件分析（cases 包）/法源检索（law-library/#106）/计算（calc 包/#104 线）/可视化（viz/#115）。
2. **生态现成件**：无中国专利代理 DSH 插件/官方 MCP（票面对照列已实证，本票 hub 77 包亦无现成 DSH 件，均为技能包形态）。
3. **净新成立** → 按两个家纪律落位：业务能力=DSH bundle/plugin（进 runtime 模块不合适——知产办案是客户功能面非平台内脏）。

**两案对比**：

| | 案一：新立「知产域」（第八域） | 案二（**推荐**）：域2 案件扩展·知产子域 |
|---|---|---|
| 甲栏归组 | 新域=文档/案件/法规/计算/脱敏/对话/桌面/主动服务之外再加一栏 | 归域2（案件），与劳动/建工/执行等业务线同级并列 |
| 与清单归组纪律的关系 | 新域须改甲栏八大域框架本身 | 零框架改动，按域×落家归组即可 |
| 客户叙事 | 「专利业务线」独立卖点 | 「案件办理多业务线之一」 |
| 施工形态 | （两案相同）**净新 DSH 插件**：知产办案包（交底/申请/OA/检索四能力先行，reader/map/docket 二期），工具出线走 ctx hub→tool-allowlist→审批门既有链；检索数据面经 data-provider 标准接口（#94 第六节）；不新造注册面/装载器/审批路径 | 同左 |
| 计算面 | （两案相同）官费/年费/期限 2 条已放行候选经 JC 规则包流程（对拍复验后入包），不进插件本地算 | 同左 |
| 方法文本 | （两案相同）#109 手册线知产分册（Annex C 88 键）+涉外分册（us-* 族）；**书与技能不混装** | 同左 |

**推荐理由**：八域按客户能力动作切分（文书/案件/法规/计算/脱敏/对话资产/桌面体验/主动服务），知产办案是「案件办理」的一种业务线而非新的客户动作类型；新域碎甲栏归组且迫使登记单框架变更。案二零框架改动+承载形态照样容纳全部吸收物。

**呈拍板点**：
1. 归组：域2 扩展·知产子域（推荐） vs 新立知产域；
2. 施工票形态（拍板归组后另开票）：净新 DSH 插件「知产办案包」一期四能力（交底/申请/审查答复/著录检索），MIT 主仓做法底稿为施工输入；
3. 2 条计算候选是否随首期进 JC（对拍基准需先对 2024-08 费率口径做当期复验）；
4. `us-patent-claim-mapping` UNKNOWN 一句话（#110 遗留）。

## 八、残项与 UNKNOWN（如实记；第 1 行已经 §九 改口更正）

| 项 | 状态 |
|---|---|
| ~~本仓 108 预设映射表中具名的 4 件盘内未定位~~ → **已改口（见 §九）**：4 件已定位 `packaging/assets-src/skills/`；首轮误报原因=git grep 只搜文件内容（且被 head -20 截断）+find 输出被 head 截断未及浅层目录 | 已闭 |
| Harvey-labs 语料（awesome-legal-aiagent-skills）**无许可证文件**（根仅 `.gitignore`+`README.md`） | UNKNOWN：论文伴随语料+HF 数据备份自述，许可未标——**零转录**，涉外对照素材（§九） |
| hub 77 包逐包许可/通道复核 | 未做（默认零转录已按纪律兜底），留施工票 |
| skillhub L2 patent 487/trademark 57/copyright 57 卡 | 未复算（#109 移交口径） |
| 主仓源码未逐行精读 | 194 py 读到 docstring/头 40–60 行层级+代表件 8 组深读；「能力描述来自目录名/文件名/文档字符串/少量文件头」=zone-scan 同口径如实记 |
| wave2 patent-agents 4 条（蒸馏手册线记账表具名） | 未逐条展开（wave2 归 #109/#110 排期） |

## DoD 对照

| DoD | 结果 |
|---|---|
| 1. 194 件逐件分流清单（脚本/方法/重复三态+代表件做法摘要） | **达成**：附件A（194 行逐件 CSV，含 sha/重复态/行数/首 docstring）+ §2.2 三态表 + §2.3 八组做法摘要 |
| 2. 归家提案（新域 vs 域 2 扩展）呈业主拍板 | **达成**：§七两案对比+推荐+4 拍板点 |
| 3. 全程只读；Juscite 仓零代码变更 | **达成**：蒸馏区零写入（盘点器在 %TEMP%\111-scratch\）；仓内仅 docs 非代码交付物；门禁 NOT_RUN 如实记 |
| （联动）商标/专利方法主题并入手册线移交清单（落点列3） | **达成**：附件C 111 条/88 键具名清单交 #109（#109 产正本，本票供名册） |

## 九、改口补记（2026-11-25 第二轮——首轮「预设未定位」误报更正+两族新发现）

**为何改口**：首轮我以「`git grep -i patent` 仅命中 docs」断言预设 4 件未定位——两个错误：①`git grep` 只搜**文件内容**不搜目录名（且输出被 head -20 截断，packaging 段未见）；②后台 `find` 命中后被 head 截断，未及浅层的 `packaging/assets-src/skills/patent-analysis` 等目录。第二轮用全量 `ls packaging/assets-src/skills`（恰 **108 项**=登记单「随包技能预设 108 个」的物理位置）+逐目录 `find` 复核，4 件全部在位。改口依据=实测命令输出，位置/内容/原因均已记。

**新发现一：登记单 4 件预设全部在位且带许可声明**（`packaging/assets-src/skills/<名>/LICENSE.txt` 首部逐个读过）：

| 预设 | 许可 | 作者 | 定位（SKILL.md description） | 件数 |
|---|---|---|---|---|
| patent-analysis | **CC BY-NC 4.0** | © 2025 杨卫薪律师（微信ywxlaw） | 中国发明/实用新型专利结构化初步分析：权要拆解/保护范围比对/侵权比对/等同分析/稳定性与无效风险/FTO/规避设计/专利价值评估（references 00-08 八册） | 24 |
| trademark-assistant | **CC BY-NC 4.0** | 同上 | 中国商标申请：类别规划/可注册性初筛/申请材料准备；基于尼斯分类（references 内置 nice-classification-v13-2026 全 45 类+商标侵权判断标准解读） | 106 |
| code2patent | **CC BY-NC 4.0** | 同上 | 代码项目→技术实现证据→算法/软件类说明书式交底书→「权利要求布局卡→发明专利初稿」两步法（hub 同名族的中国法对应物，references+templates 4 模板） | 16 |
| patent-download | **MIT** | 同上 | 专利 PDF 批量下载：Google Patents 优先，多平台（platforms/：epub[CNIPA]/google_patents/gpic/patentstar[+browser]/pss/uyanip） | 21 |

🔴**红旗（跨票联动）**：三件 CC BY-NC=**非商业许可**，与 #108 已砍出的 legal-visualization 预设副本**同一作者同一许可**（#108 QUARANTINE：杨卫薪 CC BY-NC 处置待业主一句话）——**杨卫薪系 4 件预设的处置问题并入同一句话拍板**；解除前禁止对照吸收（做法参照除外，同 #108 口径）。patent-download 虽 MIT 但同作者，处置随同一句话。凭据面已查：`patent-download` 账号全走 env（`_creds.py:49` `os.environ.get`）+`.env` gitignore 自检脚本，零硬编码实证。
**对归家提案影响**：无方向性改变——4 件预设=**甲栏知产功能的在库种子参照件**（中国法内容，比 hub 族更贴），但 NC 许可使它们只能当「做法参照/结构参照」，不可转录进产品包；§七推荐案不变，**拍板点加第 5 项**（见下）。

**新发现二：`packaging/assets-src/skills/awesome-legal-aiagent-skills/`（Harvey-labs/Parthenon 语料，仓内 tracked、登记单未单列）**

- 自述（README:1-19）：Parthenon 论文（Geng & Liu）伴随技能语料，**1,251 skills / 24 practice areas**（实测顶层任务目录 **1,182**；多情景嵌套 119）、每任务 SKILL.md+v0/v1 两代存档。
- 知产面：`intellectual-property/` **146 任务**，其中专利题名 **11**（compare-asserted-patent-claims-against-accused-product / draft-complaint-for-patent-infringement / draft-claim-construction-brief / identify-prior-art-deficiencies…）、商标/版权题名 0——**美国法域实务方法卡**（Harvey LAB 任务类）。
- 许可：根目录无 LICENSE 文件（仅 README+.gitignore）→ UNKNOWN，零转录；涉外分册（#109）与判例面（#110 us-* 族）的对照素材候选。
- 登记：本语料此前未在登记单/盘查台账具名（本票首记）；是否单独立账归业主。

**拍板点修订**（§七原 4 项+新增 1 项）：
5. 杨卫薪系 4 件预设（3×CC BY-NC+1×MIT）处置一句话——与 #108 legal-visualization 副本同一裁决；解除前只做法参照。

**本节修正亦回写登记单预设映射行**（docs/internal，不入 commit）。
