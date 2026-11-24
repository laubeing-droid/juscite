# #108 竞品案件可视化与证据工具吸收底稿（域2/7：可视化 66+证据清单+判决书要素抽取+案件分析 ~300）

> 票面：laubeing-droid/juscite#108（业主 2026-11-23 拍板「全都要」；2026-11-23 勘误评论转
> **需求源票**，施工归并 #113/#114/#115/#116 插件票，本票只产底稿）。
> 本目录 = 票面 DoD1 的**四类底稿**（渲染/证据清单/要素抽取/案件分析）+候选归域清单的
> **纯底稿产出**：Juscite 仓**零代码变更**（本文档全部为非代码交付物），蒸馏区**全程只读**，
> 源件**零进产品仓**（🔴零源码转录——所有吸收均为「参照」：做法/算法描述/闭集纪律；
> 本体施工经 #115 viz 包扩容票 / #116 docs 包扩容票 / cases 模块后续票走）。
> 施工日 2026-11-25；对照基线 = #115 viz 包 + #116 docs 包（均本地 commit 未推）。

## 验收摘要（本票实际执行）

| 项 | 命令/方法 | 结果 |
|---|---|---|
| 66 计数复核 | `find <族> -name "*.py" \| wc -l` 逐族实测 | nlv 42 + legal-visualization 5 + jicheng-risk-viz 3 + pptx 16 = **66** ✓（nlv 元力树与 wave3 树各 42，SKILL.md 抽样 md5 全同 `6c4e74d6…` = 一源两存法，不重复计数） |
| ~300 计数复核 | 同法逐仓实测 | weiquan-agent 211 + legal-kb-builder 32 + case-type-guide 26 + china-lawyer-analyst 25 + opc-legal-counsel 1（砍出）+ case-board 1 + legal-due-diligence 2 = **298 ≈ ~300** ✓ |
| 票面四件源定位 | `find -name "*judgment*"` / `find -name "*证据*"` / `_units_index.json` 索引检索 | judgment_parser.py=kb-builder:scripts:1-460 ✓；证据清单与质证提纲生成器=zhihe-034（6 文件）✓；template-证据清单.docx=laborpilot/assets（16,035B，AGPL 件未解包只登记）✓ |
| 预设池对照 | packaging/assets-src/skills/ 110+ 目实录 + 抽读 6 预设头部 | evidence-catalog/evidence_argument_chain/zheng-ju-cai-liao-zheng-li/timeline_generation/legal_element_extraction/structured_element_extraction 在案；**legal-visualization 预设 LICENSE.txt:1-2 具名 CC BY-NC © 杨卫薪律师=砍出域**（见 §四.Q1） |
| 只读纪律 | 蒸馏区全部 ls/find/wc/grep/head/Read/py -3 -I 只读；盘点器落 `%TEMP%\108-scratch\`（不在被盘树内）；归档树零写入零执行 | 合规（一处误开即停已披露，见 §四.披露） |
| 门禁/探针 | probe-115/116 **未复跑**（零代码变更=无新面无漂移；对照均为读态比对） | NOT_RUN（如实记；纯底稿票非门禁票，#104/#105/#106/#107 先例同口径） |

## 一、口径对账

| 数字 | 口径 | 本次复核 |
|---|---|---|
| 66 | 诉讼可视化渲染四族 py 件数（盘查 §5.3⑥） | ✓ 42+5+3+16=66；**其中直收候选仅 nlv 42（MIT）**：5=legal-visualization（砍出域，Q1）、16=pptx（©Anthropic，同 #105 装插件判）、3=jicheng-risk-viz（无许可 UNKNOWN） |
| ~300 | 案件分析与知识库脚本（盘查 §5.3⑧） | ✓ 298（明细见验收摘要行 2）；票面点名两仓（weiquan-agent 211/kb-builder 32）实数吻合 |
| 42 nlv | 元力 new-litigation-visualization | ✓ 元力树 42；wave3 树同 42（同源两存法） |
| 211 weiquan-agent | github xyl0729 仓 | ✓ 211（tests 63 + app/ 148 全 Web 应用件） |
| 32 kb-builder | github Youchu-lawhub 仓 | ✓ 32（scripts/ 30 + eval/ 1 + 根 1） |
| 砍出件 | 杨卫薪域（业主 2026-10-28 终裁未解除） | 本票新增砍出接触面三处：legal-visualization（元力+仓内预设两副本，Q1）/ yang-litigation-analysis 整包（Q2）/ opc-legal-counsel（Q3，票面 298 计数内）——正文均未读未收，处置待业主一句话 |

## 二、四族逐件摸底（file:line 证据）

### A. 可视化渲染 66（→ 底稿①`可视化渲染-做法底稿.md`，喂 #115 viz 扩容）

| 件 | 证据 | 许可 | 分类 |
|---|---|---|---|
| **mqc-nlv 插件两技能**（元力树 42 py；wave3 树同源） | `new-litigation-visualization/plugins/mqc-nlv/`：mqc-litigation-visual-redraw（v1.0.2，重画七布局）+ mqc-timeline-master（v2.0.1，从材料还原时间轴）；plugin.json license=MIT；LICENSE:1-2 © 2026 缪奇川 MIT | **MIT** ✓ | **reuse_reference（本票唯一 MIT 直收候选）**——几何驱动确定性渲染/子序列忠实判据/容量握手/五格式导出/溯源索引全套做法，详底稿① |
| legal-visualization（元力 5 py + 仓内预设副本） | 元力树无 LICENSE；仓内预设 `packaging/assets-src/skills/legal-visualization/LICENSE.txt:1-2`=CC BY-NC 4.0 © 杨卫薪 | 🔴砍出域（Q1） | quarantine——正文未收（误开披露见 §四） |
| jicheng-legal-risk-visualization（元力 3 py） | SKILL.md:1-80：五步风险抽取→四层输出（雷达/矩阵/影响路径/决策树），matplotlib+mmdc；SKILL.md:17「影响路径图为唯一数据源头，其余三层派生」 | 无 LICENSE=UNKNOWN | reuse_reference（做法：单源派生四层；mmdc 依赖与 #115 对照结论冲突不引入） |
| pptx（元力 16 py） | LICENSE.txt:1「© 2025 Anthropic, PBC. All rights reserved」+ office/ 目录布局=Anthropic 官方 document skills 同构 | ©ToS 非开源 | **装公开插件不自养**（#105 已裁同款，非本票施工面） |

### B. 证据清单生成（→ 底稿②`证据清单生成-做法底稿.md`，喂 #116 docs 扩容）

| 件 | 证据 | 许可 | 分类 |
|---|---|---|---|
| zhihe-034 证据清单与质证提纲生成器（智合，6 文件） | INSTRUCTION.md:1-280 全读：要件事实分组法六步（:36-46）+证据目录分组格式（:57-74）+三性标注（:83-88）+质证四步法（:96-102）+质证预判/回应预案（:132-183）+证据规则速查（:226-233）；templates/ 四模板在案 | skill.json 无 LICENSE 字段=UNKNOWN | reuse_reference（做法：要件分组×质证四步×三模式交付矩阵） |
| hub 证据模板三族 | labor-dispute-simulator/templates/证据清单模板.md:9-23（13 行劳动证据清单{{占位}}形态）；recovery-right-litigation/templates/markdown/02-证据目录.md:7-16（组号×六列真实示例）；sales-contract-litigation-gaoyao 同款 02-证据目录.md | labor-dispute=无 LICENSE UNKNOWN；recovery-right=**GPL-3.0**（LICENSE.md:3 李时瑀律师）；gaoyao 未逐核 | reuse_reference（表式做法）/GPL 件零转录只登记 |
| kai-civil-litigation-master-lite 05_证据目录写作与证据册生成_SKILL.md；lawyer-assistant-qilinbashe 文书模板/证据清单模板.md | 文件在案（find -name "*证据*" 实测） | kai=谢凯版权保留（#105 已判禁改编）；qilinbashe=版权所有禁改（LICENSE.md:3-4） | 只登记不展开（版权保留族，同 #105 口径） |
| laborpilot assets/evidence-list.md + template-证据清单.docx | evidence-list.md:1-6：八列表头（序号/名称/形成时间/来源持有人/原件情况/证明目的/**对应要件**/**律师复核提示**）+「律师复核初稿不可直接提交」纪律 | laborpilot=**AGPL-3.0**（LICENSE:1-2） | reuse_reference（列式做法）/零转录 |

### C. 判决书要素抽取（→ 底稿③`判决书要素抽取-做法底稿.md`，喂 #116 扩容+cases C09 参照）

| 件 | 证据 | 许可 | 分类 |
|---|---|---|---|
| **kb-builder judgment_parser.py（460 行）+ element-patterns.yaml（83）+ judgment-fields.yaml（93）** | parser:43-68 JudgmentElements 十三字段 dataclass；:139-153 案号（前 20 行）；:164-180 程序三段降级（案号→header[:2000]→默认一审）；:200-237 当事人（前 80 行 role 前缀+下一行代理人）；:279-322 段落 start/end markers 三段抽取；:324-340 法条引注去重；:360-383 加权置信度（court_reasoning 权重 3.0 最高）；patterns YAML 外置 :40 | kb-builder=**CC BY-NC-ND 4.0+6 附加限制**（LICENSE:5-9 王琛鑫/Youchu） | reuse_reference（确定性抽取做法，零转录零改编分发——ND 最严档） |
| judgment-reader-skill（元力，3 文件 0 py） | SKILL.md:24-45 三原则（全文阅读/审级区分/结论先行）；:186-199 审级边界关键词双表；references/judgment_patterns.md:5-60 案号模式表+段落起始关键词索引+：62-123 知产争点/法条/赔偿公式索引；output_template.md 七部分结构化模板 | 无 LICENSE=UNKNOWN | reuse_reference（审级区分判据+字段模板做法；**票面点名 judgment_parser 之外的同族补充源，施工中发现具名入账**） |
| case-type-guide judgment_analyzer.py | :14-24 JudgmentExtractor patterns dict（案号旧式「字第X号」形态:16） | 无 LICENSE=UNKNOWN | reuse_reference（对照档：旧案号格式兼容面） |

### D. 案件分析 ~300（→ 底稿④`案件分析-摸底归类清单.md`，域2 候选归域清单）

| 件 | 证据 | 许可 | 分类 |
|---|---|---|---|
| weiquan-agent（github xyl0729，211 py） | README.md:1-44：确定性流水线哲学（法条 100% 人工录入/verdict+时效只由本地规则产出/「模型不能生成、也不能覆盖任何一条法律依据」:18）；app/ 22 子域全栈 | **MIT** ✓（LICENSE:1-2） | **reuse_reference（本族唯一 MIT 直收候选；完整 Web 应用形态=做法参照不搬装）** |
| legal-kb-builder 其余 31 py（RAG 工厂） | hybrid_search.py:1-25 v2.1 三路融合（索引+BM25+向量→RRF→Cross-Encoder 重排，未装依赖自动降级）；judgment_kb.py/graph_rag.py 等 | CC BY-NC-ND（同上） | reuse_reference（检索管线形态）/NC-ND 禁转录 |
| case-type-guide（github CSlawyer1985，26 py） | case_identifier.py:1-50 两阶段识别（关键词+语义相似度 numpy）；core/advisor/gap_identifier.py 在案（争点缺口面，票面「争点/缺口」落点之一） | 无 LICENSE=UNKNOWN | reuse_reference（做法）/UNKNOWN fail-closed |
| china-lawyer-analyst（github CSlawyer1985，25 py） | SKILL.md:1-40 混合架构 v3.3：两级路由（静态核心+动态司法解释索引）；SKILL-v1.md 3,870 行 | 无 LICENSE=UNKNOWN | reuse_reference（路由形态）/UNKNOWN fail-closed |
| laborpilot 案件面三件（AGPL，#104 具名防跨票移交本票） | build_timeline.py:3-9「自动提取一律标 to_verify…supported 只能由显式输入提供」+:22-27 日期三档正则+:44 PII 隐去；build_evidence_chain.py:3-9「缺证要件也必须以缺口链写明负担主体/转移条件/补证行动」；build_issue_matrix.py:3-6「候选不自动进 issues[]，复核输入才成矩阵」 | AGPL-3.0 | reuse_reference（纪律形态：to_verify 闭集/缺口链/复核闸）/零转录 |
| case-board（元力，1 py+Tauri 全栈 276 文件） | README.md:1-24「本地优先不动源文件」+LICENSE:1-4 PolyForm Noncommercial 1.0.0 © 2026 江苏漫修(无锡)律师事务所·刘成律师 | PolyForm NC | reject（非商业许可禁产品使用）/看板 UX 只登记 |
| legal-due-diligence（元力，2 py） | SKILL.md:1-35 十大板块 200+ 检查项/底稿→报告两阶段/三级风险 | 无 LICENSE=UNKNOWN | reuse_reference（尽调结构做法，域2 低优先登记） |
| opc-legal-counsel（github cat-xierluo，1 py） | 文件在案（find 实测） | 🔴cat-xierluo=杨卫薪域 | quarantine（Q3） |

## 三、吸收分类表（逐族归宿）

| # | 资产 | 分类 | 归宿 |
|---|---|---|---|
| 1 | mqc-nlv 两技能（MIT，42 py） | reuse_reference | #115 viz 扩容票：期间型/日期型布局、泳道/横带、容量握手、子序列忠实守卫、溯源索引、pptx/vsdx 逐元素转写（底稿①§四缺口对照） |
| 2 | jicheng-risk-viz（UNKNOWN） | reuse_reference（做法） | #115 扩容候选：风险四层单源派生形态；matplotlib/mmdc 依赖不引入 |
| 3 | pptx 16 py（©Anthropic） | 装插件不自养 | 同 #105 Office 判，非本票面 |
| 4 | zhihe-034+hub 模板+laborpilot 表头 | reuse_reference（做法） | #116 docs 扩容票：evidence_list 要件分组/复核提示列扩容+目录生成变体；质证面=域2 候选（底稿②§五） |
| 5 | judgment_parser+judgment-reader+JudgmentExtractor | reuse_reference（做法） | #116 扩容候选工具点（judgment_extract）+cases C09 全文登记参照（底稿③§五） |
| 6 | weiquan-agent（MIT，211 py） | reuse_reference | cases 域候选清单（底稿④§四）：确定性决策流水线/材料逐页确认/时效本地规则三形态 |
| 7 | kb-builder 检索管线/case-type-guide 两阶段/china-lawyer-analyst 两级路由 | reuse_reference（做法） | cases 域候选清单（登记档，UNKNOWN 许可零转录） |
| 8 | laborpilot 案件三件（AGPL） | reuse_reference（纪律） | cases 域纪律参照：to_verify 闭集/缺口链/复核闸（底稿④§三） |
| 9 | legal-visualization 两副本 | 🔴quarantine（Q1） | 待业主裁定；#115 预设映射行改记砍出红旗 |
| 10 | yang-litigation-analysis 整包 | 🔴quarantine（Q2） | 待业主裁定（判决书抽取 references 四件文件名在案正文未读） |
| 11 | opc-legal-counsel | 🔴quarantine（Q3） | 待业主裁定（同 #104 C1 形态） |
| 12 | case-board（PolyForm NC） | reject | 非商业许可禁产品使用；看板 UX 只登记 |

## 四、待业主（全部具名）

1. **Q1 legal-visualization 双副本处置**：仓内预设副本 LICENSE.txt 具名 CC BY-NC © 杨卫薪（砍出域铁证）；元力副本无许可但目录结构同构（drawio+excalidraw 子技能+2 validate 脚本）疑同源——解除=按 CC BY-NC 只收做法补摸底；不解除=从预设池标记隔离（现池内在役，**登记单 108 预设映射行须随之改记**）。
2. **Q2 yang-litigation-analysis（杨卫薪本人著 CC BY-NC，元力树 13 文件）**：票面未点名，施工中 find 同族时命中；references 四件（一/二审要素抽取/被告证据/庭审笔录）文件名在案。解除=补做法摸底；不解除=维持只记元数据。
3. **Q3 opc-legal-counsel（cat-xierluo 仓，298 计数内 1 py）**：砍出域在票面计数内，是否从 300 口径中剔除待一句话。
4. **#115 扩容排序**：底稿①§四缺口对照七项（期间型/泳道/容量握手/子序列守卫/溯源索引/pptx-vsdx 逐元素转写/纵向分页）属 viz 扩容票施工面，先后待排。
5. **#116 扩容排序**：底稿②§五+底稿③§五（evidence_list 要件列扩容/目录变体/质证面/judgment_extract 工具点）属 docs 扩容票施工面，先后待排。

**披露（诚实边界，同 #104 C3 口径）**：施工中曾打开元力 `legal-visualization/SKILL.md` 头 60 行（当时未知砍出标记；其后查预设副本 LICENSE 具名杨卫薪即停，**已读内容零进入本底稿任何产物**——A 族表中该行只记元数据与许可证据）。盘点器（%TEMP%\108-scratch\inventory.py）对 Q2 砍出树做过程序化行数统计（同 #104 盘查「只计数」口径），正文零人读、零转录、零引用。

## 五、文件清单（本目录）

| 文件 | 内容 |
|---|---|
| `README.md` | 本文件（口径对账+四族摸底总账+分类表+待业主+披露） |
| `可视化渲染-做法底稿.md` | DoD 四类之一：mqc-nlv 深读（三图种/几何/容量/忠实判据/五格式/溯源）+缺口对照 #115 现态 |
| `证据清单生成-做法底稿.md` | DoD 四类之二：要件事实分组法+三性/质证四步+模板五源对照+evidence_list 扩容落点 |
| `判决书要素抽取-做法底稿.md` | DoD 四类之三：judgment_parser 逐段 file:line+审级区分判据+字段模板+重写要点 |
| `案件分析-摸底归类清单.md` | DoD 四类之四：298 py 逐包归类+许可图谱+域2 候选归域清单（票面 DoD1「候选归域清单」） |
