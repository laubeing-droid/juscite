# #107 竞品脱敏域吸收底稿（域5：脱敏/还原成对脚本=anonymizer 做法参照）

> 票面：laubeing-droid/juscite#107（业主 2026-11-23 拍板「全都要」；🔴红线=**不得成为 anonymizer
> 之外的第二条脱敏通道**，工作区红线「原件与身份映射不出 anonymizer」）。
> 本目录 = 票面 DoD 的**纯底稿产出**（DoD1 做法参照清单 + DoD2 零代码变更/蒸馏区只读）：
> Juscite 仓**零脱敏代码、零代码变更**（本目录四件全部为文档），蒸馏区**全程只读**
> （Read/只读扫描，零写入零移动），源件**零进产品仓**。所有吸收均为「参照」：
> 替换字典结构/词表-原文映射协议/成对还原流程/复核交互形态。
> 施工落点（铁律③）：**anonymizer 唯一家**——①工作区层 = legal-cn-anonymizer 仓
> （vault-engine 现役 docx 管线/还原链施工时引用本底稿）；②juscite 层 = 功能模块登记单
> 「anonymizer 脱敏插件（既有；功能点=V 族参照面，#107，🔴唯一通道）」行，插件侧动作
> 归属**待业主裁定**（一致性查账 M2 在案：anonymizer 不在七包池内，无对应插件票）。
> 施工日 2026-11-25；#104（aedb1e61）/#105（e9d5330e）/#106（53a57e4f）先例同口径。
> 本票产物构成：README.md（本件，摸底总账）+《做法底稿-成对脱敏还原.md》（DoD1 三节）
> +《UI参照-引导式涂抹.md》（落点列2：V04 人工复核面候选，供业主另裁）
> +《红线断言-anonymizer零第二通道.md》（DoD2 负向检查实跑记录）。

## 验收摘要（本票实际执行）

| 项 | 命令/方法 | 结果 |
|---|---|---|
| zhihe-003 逐件摸底 | Read 全 5 件（word_desensitize.py 281 行/word_restore.py 120 行/INSTRUCTION.md 377 行/README.md 47 行/skill.json 26 行=851 行全读） | 机制八条全量落《做法底稿-成对脱敏还原.md》§一/§二/§三，全部带 file:line |
| yangyc03 插件逐件摸底 | 票面点名 5 件全读（batch_redactor.py 158/guided_redactor.py 624/docx_clean_copy.py 756/docx_redaction_profile.py 853/local_cleaning_selector.py 139 行）+同包构成件 SKILL.md 149/references/docx-redaction-policy.md 176/configs 3 件 316/README.md 56/THIRD_PARTY_NOTICES.md 30/tools bat 78 行全读 + 其余 7 py 结构扫描（awk 函数清单；local_redactor.py 5,030 行未逐行读，具名如实记） | 交互四件形态落《UI参照-引导式涂抹.md》；候选引擎/字节级补丁/残留审计落《做法底稿》§四 |
| 克隆去重 | `find` 全归档区按 8 个关键文件名（word_desensitize/word_restore/batch_redactor/guided_redactor/docx_clean_copy/docx_redaction_profile/local_cleaning_selector/local_redactor） | **8 名各恰 1 份=零克隆**（zhihe-003 独占 external_pull 树、插件独占 wave3 sources 树；PRE_WAVE4 快照侧仅 harness 蒸馏体非源码副本） |
| 许可核对 | Read `yangyc03--yangyc-legalai-skills/LICENSE`（头部）+`CITATION.cff`（头部）+插件 SKILL.md:15+THIRD_PARTY_NOTICES.md；zhihe-003 目录 5 文件清单（无 LICENSE） | yangyc03 仓=**Apache-2.0 实证**（作者杨颖超律师）；插件第三方依赖 PyMuPDF=AGPL/Artifex 商业双许可（notices 实读）；zhihe-003=**未标许可**（skill.json:6 author=智合AI，零 LICENSE 文件）→ 只收做法零转录 |
| 上游台账对照 | Read 竞品区《zhihe-深挖台账v2.md》§4.5+§六.1 | zhihe-003 上游已有行为级八条+吸收清单+边界+命名矛盾（§六.1）在册——本底稿承接并逐条以 file:line 实证吻合；**yangyc03 侧上游无深挖台账**（本票摸底=该源首次逐件细读；wave3 盘查仅 1 行具名，归档区_可执行件盘点_20261123.md:205） |
| 红线断言（DoD2） | 本目录 4 件正文对「脱敏执行件转录」marker 扫描（见《红线断言-anonymizer零第二通道.md》） | 见该文件实跑记录（exit 码与 hit 数在案） |
| 门禁/探针 | probe-* 未复跑（零代码变更=无新面无漂移；非门禁票，#104/#105/#106 先例同口径） | NOT_RUN（如实记） |
| 只读纪律 | 蒸馏区/竞品区全部经 Read/find/wc/sed/awk/grep 只读；辅助脚本零落盘（本次全部用只读命令行，未建 scratch 目录） | 合规（归档树零写入零移动） |

## 一、口径对账（票面/盘查数字 → 本次复核）

| 数字 | 口径 | 本次复核 |
|---|---|---|
| 「zhihe-003 word_desensitize/word_restore」 | 票面点名（2 py） | ✓ 2 py 在证（281+120=401 行），**同包另有 3 件文档**（INSTRUCTION.md 377 行=主指令、README.md 47、skill.json 26）——机制主体在 INSTRUCTION.md，只读 2 py 会漏「替换字典生成规则」全貌，5 件一并摸底 |
| 「yangyc03 local-redaction-assistant 五件」 | 票面点名（盘查 §5.1⑤ 关键词命中 5 名） | ✓ 点名 5 件（batch_redactor/guided_redactor/docx_clean_copy/docx_redaction_profile/local_cleaning_selector）全在证；**scripts/ 实有 12 py 共 10,133 行**——其余 7 件（local_redactor.py 5,030/web_app.py 942/word_native_validator.py 509/local_region_selector.py 418/local_term_selector.py 411/review_book.py 88/package_runtime.py 74）为同包构成件，本票按「整包摸底」一并清点（5,030 行核心件未逐行细读=具名边界，非逐字全读） |
| 全插件树 | — | 实测 34 文件 / 517,251 B（skills+assets web-ui/双 selector+configs 3+references+tests+tools 启动件×2+.codex-plugin 元数据） |
| 「仅 1 来源：智合 zhihe-003 …2 件」（管线出口扫描 20261123:97） | 管线出口面口径 | ✓ 该口径只扫管线 output/exit 面；与归档区口径不冲突 |
| 「3 源至少 4 个包」（归档区可执行件盘点 20261123:205） | 归档区全口径 | ✓ 3 源=zhihe-003+wave3 yangyc03+hub `contract-desensitization`（另 wave1 held 1 条「临床文本 PII/PHI」工具描述）；**本票=业主点名 2 源**；hub 件按盘查原文「按包名，未读内容」维持未读未收（见 §五 残项） |
| 「带码」 | zhihe-44-归类台账.md:7 | ✓ 实证 2 py 可执行件在包；「未标」=无许可标记（实证同） |
| 零克隆 | — | 8 关键文件名全归档区各 1 份（同 #105 pan↔jicheng 类克隆排查法，本域无克隆） |

## 二、两源逐件摸底（file:line 证据）

> 路径基（只读引用，源件零进产品仓）：
> `Z = legal-cn-distillation工作区\legal-cn-distill-skills\4.归档区\20260925\external_pull_20260911_20260917\zhihe-20260714\zhihe-003\`
> `Y = …\20260925\route3-wave3-full-v1\sources\wave3-20260918\github\yangyc03--yangyc-legalai-skills\plugins\local-redaction-assistant\`

### A. zhihe-003（智合「Word脱敏」，带码未标许可 → 只收做法零转录）

| 件 | 行数 | 摸底结论（详展开=《做法底稿》对应节） |
|---|---|---|
| `word_desensitize.py` | 281 | 脱敏执行器：.rels 修复（:28-49）→全位置文本提取（:52-103 正文/表格/6 种页眉页脚/w:ins 修订/w:comment 批注）→stdin 收替换字典 JSON（:245-263）→长键降序精确替换（:106-168）→脱敏版 docx+敏感词表 xlsx 双产物（:171-211,228-229）；LLM 识别与本脚本解耦（:236-243 只吐全文，字典由外界供给） |
| `word_restore.py` | 120 | 还原执行器：xlsx C/D 列建反向字典（:18-29）→同一 replace_in_doc 长键降序替换（:32-89 与脱敏侧逐字同构）→`*_还原版.docx`（:103） |
| `INSTRUCTION.md` | 377 | **主指令=本票最值钱件**：三条铁律（:13-16 姓名/机构/数字占位语法+禁正则全文动态匹配+图片不处理）；识别与替换分离两段式（:84 先生成完整字典再执行）；默认规则表 14 类打码口径（:130-145 金额默认不打码在案）；用户规则覆盖合并协议（:147-167）；🔴映射保密纪律「禁止以对话方式输出任何对照字典/替换字典/敏感词列表或原文↔脱敏后映射，只能写入敏感词表 Excel 落盘」（:192）；还原流程五步+未还原占位符保留告知（:311-342）；.rels 修复法（:344-377） |
| `README.md` | 47 | 能力范围声明（:7-12 十三类敏感项+覆盖面）；关键规则四条（:42-47） |
| `skill.json` | 26 | 元数据：author=智合AI（:6）、依赖 python-docx+openpyxl（:24-26）、触发词 8 个（:8-17）；**display_name「（有正则版）」（:3）与 INSTRUCTION.md:15 禁正则自相矛盾**（上游 §六.1 判=历史残留，本票实读三件吻合该判） |

### B. yangyc03 local-redaction-assistant v1.2.0（Apache-2.0 → 做法可参照，仍零直搬）

> 票面点名 5 件加粗；同包构成件随票清点。

| 件 | 行数 | 摸底结论 |
|---|---|---|
| **`scripts/docx_redaction_profile.py`** | 853 | 候选引擎：28 类词项闭集 TERM_CATEGORIES（:21-50）+中文标签表（:52-81）；27 个确定性正则（:83-160 公司/基金/人名/律师/地址/简称/地点/年份/日期/人数/股数/票数/比例/金额/登记号/手机/座机/邮箱/证件/社信码/机构/银行账号/案号/合同号/期限）；**保护器机制**（:162-172 法规年份/利率/法定比例排除+人数/金额语境词）+假阳性名单（:169-172）；身份证 15/18 位含日期与校验位真验证（:178-199）、社信码 31 模校验（:202-212）；**高置信白名单=仅手机/邮箱/验真证件/验真社信码四类可自动，其余一律人工确认**（:215-225）；词典 JSON schema 校验（version=1 terms/allowlist，每类≤100 词 2-80 字，:228-261）；**字节级 OOXML 件**：XmlTextSlice 不序列化 document.xml 的安全文本切片（:407-527）、带表格行列坐标的文本单元（:530-660）、补丁式字节替换+重叠校验（:663-671）、docProps 元数据净化（:674-751）、lexical QName/关系目标/content-types 全量 OOXML 包校验（:754-853） |
| **`scripts/docx_clean_copy.py`** | 756 | 确定性映射与成稿：Occurrence 数据类（:73-100 occurrence_id/category/display/raw/part/paragraph/start/end/auto_eligible）+public() 只出安全字段；支持面正则 document/header*/footer*/footnotes/endnotes/comments（:35-37）；排除祖先=修订/域/文本框/图形（:38-49）；跨 run 区段恢复替换（:522-596 逻辑文本定位→run 偏移交错→首末 run 内嵌占位+中段清空→仅改相关 w:t 字节）；表格 T0001 编号+行引用+合计行识别（:103-135）+clear-detail-rows 清明细保表头合计（:506-519,584-593）；残留审计九族（:599-646 已确认原值/电话/邮箱/证件长号码正则+修订节点+文本框+宏+嵌入+外部关系+元数据）；成稿主管道 create_template_copy（:649-756 原件 hash 前置→OOXML 校验→残留审计→Word 原生闸→失败即删临时件 fail-closed） |
| **`scripts/guided_redactor.py`** | 624 | 单文件引导入口：--input/--input-manifest 互斥（:56-61）；ai-share 与 legal-template 双 profile（:62-87）；**legal-template 流程编排**（:244-358 预检→宏/嵌入阻断→修订批注本地确认→Word 清洁临时副本→清洁后复审→occurrence 扫描→浏览器逐处确认→手工补词回挂→成稿→引导报告）；ai-share 主文档面流程（:361-507）；PDF/图片区域流（:510-578）；报告零原值纪律字段族 raw_values_recorded=false 等（:157-186）；云同步目录警示（onedrive/icloud/dropbox 检出 :46,142-143）；确认词表临时文件 0600+退出即焚（:194-200） |
| **`scripts/batch_redactor.py`** | 158 | 受控批量（≤30 份）：manifest owner-only 权限校验（:29-30 stat 0o077）+safe_id 闭集（:19）+绝对路径非符号链接（:50）；**逐份处理前 hash+mtime 双留痕、处理后复查原件未动**（:88-99 batch_original_changed）；逐份 Word 原生 PDF+集中复核册（:106-124）；summary 十一字段零原值+三个 recorded:false 显式声明（:136-153）+0600 落盘（:157） |
| **`scripts/local_cleaning_selector.py`** | 139 | 回环浏览器修订/批注清洁确认页：127.0.0.1 绑定（:26-31）+token 恒时比较（:51 secrets.compare_digest）+安全头五件（:57-60 CSP/frame-options/nosniff）+Origin 校验（:86）+有修订未确认拒执行（:108-113） |
| `SKILL.md` | 149 | 八条强制安全边界（:31-40 原件不动/本地运行/人工确认/报告不泄密/映射短生命周期/Word 失败关闭/宏默认阻断/律师终复核）；Codex 读取边界两清单（:42-54 可读 skill+reports/无原值 JSON+授权副本；不可读正文/候选映射/坐标）；v1.2.0 表格扫描边界（:67 正文表格安全 w:t，文本框/图片/OLE/域=人工复核）；成功条件七条（:133-143） |
| `references/docx-redaction-policy.md` | 176 | 策略正本 v1.0：occurrence ID 协议（§5 O000001 内存绑定 part/段落序/起止/原值/run 区段，「原值、坐标和映射不得落盘」:60）；候选类别全表（§6 主体/姓名/地点/通讯/证件/年份/人数/股数/金额/期限/登记号）；敏感表格逐表两动作（§7 term-only/clear-detail-rows，清空不删行列格式）；元数据固定值策略（§8 creator=yangyc/时间固定 2000-01-01/revision=1）；残留审计清单（§9）；Word 原生闸门（§10 LibreOffice 不能替代）；批量 manifest 契约（§11）；安全报告允许字段（§13） |
| `scripts/local_redactor.py` | 5,030 | 核心 CLI 引擎（**结构扫描未逐行细读=具名边界**）：版本 1.2.0（:51）、探测器配置装载/词典合并/profile 应用（:579-708）、输出路径守卫（:709-823）、掩码函数族 mask_middle/email/url（:961-1006）、检测引擎（:1008-1113）、docx/xlsx 文本抽取与候选预检（:1115-1408+1722-1960）、OCR 预检 tesseract 本地（:1996-2470）、PyMuPDF 视觉脱敏（:2471 起）——**ai-share 旧链与 legal-template 新链并存形态**（guided_redactor.py:425-456 兼容注释实证） |
| `scripts/web_app.py` | 942 | 引导式涂抹网页服务端：127.0.0.1 绑定（:71-81,914-917,924）、上传multipart 安全解析+文件名规范化（:379-474）、DOCX 候选会话与视觉会话双流程（:257-343）、子进程隔离跑引擎（:475-488）、会话状态机（:146-255） |
| `scripts/local_term_selector.py` | 411 | occurrence 级逐处确认页：请求 256KB 上限+每类 100 词上限（:20-21）、occurrence_id/table_id 闭集格式校验（:22-24）、选择校验函数族（:82-182）、状态机（:184-263）、回环服务（:265-355） |
| `scripts/local_region_selector.py` | 418 | PDF/图片人工区域选择页：PyMuPDF 可选装载（:49）、区域校验（:89）、原子写 regions JSON（:57）、生成前二次确认 generation_confirmation_required（guided_redactor.py:524 实参） |
| `scripts/word_native_validator.py` | 509 | Mac Word 原生闸（JXA SaveAs PDF FileFormat=17 等，policy §10）；**Windows Word 自动化不宣称**（SKILL.md:65/README.md:45） |
| `scripts/review_book.py`+`package_runtime.py` | 88+74 | 集中复核册组装（pypdf+reportlab 缺失即失败不自动装）；runtime 打包边界 |
| `assets/{web-ui,term-selector,region-selector}` | 802 | 网页前端三面（上传/确认/生成/下载主面；occurrence 勾选面；区域框选面）——纯原生 HTML/CSS/JS 零框架（THIRD_PARTY_NOTICES.md:3） |
| `configs/redaction_config.example.yml` | 260 | 全量配置基线：默认 dry-run+不覆盖原件+报告掩码（:6-16）；探测器开关 10 类（:60-70）；review_rules 22 旗标（:110-140）；PDF 视觉脱敏四不做（no_ocr/no_auto_detection/no_true_pdf_redaction/never_overlay :189-193）；docx 兼容性策略「minimal_w_t_text_patches_only」（:216-221） |
| `configs/redaction_dictionary.example.json`+`redaction_terms.example.json` | 14+42 | 两代词典格式并存量（version:1 terms/allowlist 新 schema；schema_version:1.0 custom_terms 全 28 类旧 schema，示例值全合成「北京测试科技有限公司/张三」） |
| `tools/启动本地脱敏网页.bat/.command` | 78+55 | 双击入口：runtime 优先回退仓内源（bat:10-21）；Python 四级选择（bundled→PDF 专用 venv→py launcher→system python，bat:23-36）；`--port 0` 随机端口 |
| `tests/test_public_package.py` | 70 | 公开包边界测试（runtime 打包清单不含 tests/review/本地件） |
| `.codex-plugin/plugin.json`+`agents/openai.yaml` | — | 插件元数据（宿主形态参照，非本票吸收面） |

## 三、许可与可吸收性判定

| 源 | 许可 | 证据 | 判定 |
|---|---|---|---|
| zhihe-003（智合AI） | **未标** | 目录恰 5 文件无 LICENSE（§二.A 清单）；skill.json:6 仅 author；上游《zhihe-深挖台账v2.md》§4.5 边界行同判 | **做法参照，零转录零直搬**——本底稿全部为行为/结构/协议描述+file:line 引用，无任何源码段落转录 |
| yangyc03--yangyc-legalai-skills | **Apache-2.0** | 仓根 LICENSE 头部「Apache License Version 2.0」+CITATION.cff（作者 Yang Yingchao 杨颖超，repository-code=github.com/yangyc03/yangyc-legalai-skills）+插件 SKILL.md:15 自declare Apache-2.0+THIRD_PARTY_NOTICES.md | **做法+结构可参照**；🔴仍不进 Juscite 仓（本票红线）；未来 anonymizer 侧施工若要引用其代码，须走 anonymizer 仓许可合规（Apache-2.0 带 NOTICE/作者声明保留义务，SKILL.md:16「复制、迁移或衍生使用时保留作者、版本、日期和许可声明」） |
| PyMuPDF（插件可选依赖） | **AGPL / Artifex 商业双许可** | THIRD_PARTY_NOTICES.md:5-10 实读（「不重新分发、不对第三方依赖授予额外许可」） | anonymizer 侧如引 PDF 视觉脱敏路线，须过许可闸后另议（AGPL 传染性与产品分发形态冲突风险在案，待业主） |

## 四、吸收分类表

| # | 做法点 | 源 | 分类 | 落点 |
|---|---|---|---|---|
| 1 | 全位置文本收集（正文/表格/6 种页眉页脚变体/修订 w:ins w:del/批注 w:comment） | zhihe INSTRUCTION.md:20-78+word_desensitize.py:52-103 | 参照 | anonymizer docx 链（现态 parser.py:22-30 TEXT_PARTS 已覆盖同面+textboxes——**对照列：已有，防重复**；增量=收集覆盖面对拍表，见《做法底稿》§五） |
| 2 | 识别与执行分离（识别产字典、执行做精确替换、禁正则全文动态替换） | zhihe INSTRUCTION.md:13-16,84 | 参照（口径修正后） | anonymizer 侧识别分层规格：**确定性正则识别（证件/案号/电话/邮箱/社信码等闭集类）+LLM 只兜底开放实体（人名/机构名）**——工作区「确定性解析禁大模型猜」红线与源件「禁正则执行」语义调和（源件禁的是执行面动态替换，不是识别面正则；详见《做法底稿》§六） |
| 3 | 替换字典结构（默认规则+用户规则覆盖合并；占位符语法族） | zhihe INSTRUCTION.md:84-178 | 参照 | 《做法底稿》§一 全量在案 |
| 4 | 敏感词表四列 schema+同类合并+反向还原 | zhihe INSTRUCTION.md:264-307+word_restore.py:18-29 | 参照 | 《做法底稿》§二/§三——「脱敏版+词表」双产物成对往返协议=anonymizer 现面**没有的增量点**（现态映射在 MatterState 私域内闭合，无独立词表导出/导入通道） |
| 5 | 映射保密纪律（字典/映射禁进对话，只落盘） | zhihe INSTRUCTION.md:192,337 | 参照（与工作区红线同向印证） | anonymizer 既有红线表述补强材料 |
| 6 | occurrence ID 内存映射协议（原值/坐标/run 区段不落盘） | yangyc03 docx-redaction-policy.md:49-62+docx_clean_copy.py:73-100 | 参照 | 《做法底稿》§四——与 anonymizer EntityVault 现态（vault.add_mention+MatterState 私域）同向，对拍点=生命周期（源件=进程内存即焚 vs 我方=按 matter 持久私域） |
| 7 | 跨 run 字节级补丁替换（不整体序列化 XML+重叠校验+残留审计九族+OOXML 包校验） | yangyc03 docx_clean_copy.py:522-596,599-646+docx_redaction_profile.py:663-853 | 参照（anonymizer 现态已有同层机制——对照列防重复：adapters/documents/docx/sanitizer.py 面） | 对拍表见《做法底稿》§五 |
| 8 | 候选引擎 28 类闭集+保护器+高置信四类白名单 | yangyc03 docx_redaction_profile.py:21-225 | 参照 | 闭集词类划分与保护器思路可入 anonymizer 识别规格讨论；**假阳性/保护器词表不照抄**（领域词表须按我方案件域重建） |
| 9 | 受控批量契约（manifest owner-only/≤30/绝对路径/逐份 hash+mtime 原件不动断言/失败继续） | yangyc03 batch_redactor.py:18-54,88-99+policy §11 | 参照 | anonymizer 批量面（现态 ingest/scan 链）对拍点 |
| 10 | 引导式涂抹交互四件（上传→occurrence 逐处确认→区域框选→生成下载） | yangyc03 web_app/term_selector/region_selector/cleaning_selector+assets | **UI 参照（V04 候选，供业主另裁）** | 《UI参照-引导式涂抹.md》；juscite 本票零施工 |
| 11 | 报告零原值纪律（recorded:false 显式字段族+safe ID 闭集+0600 落盘） | yangyc03 guided_redactor.py:157-186+batch_redactor.py:136-157 | 参照（与 anonymizer 现态 verify_no_private_artifacts 同向印证） | 对照列防重复：anonymizer tools/verify_no_private_artifacts.py 既有 |
| 12 | 元数据净化固定值策略 | yangyc03 policy §8+docx_redaction_profile.py:674-751 | 参照（**creator 固定值「yangyc」不可照搬**，产品化须换我方归一值） | anonymizer docx 链对拍点 |

## 五、对照列（铁律⑤）与落点列（铁律③）

**① 主仓既有面（防重复）**：
- 工作区层唯一通道 = **legal-cn-anonymizer 仓**（vault-engine）。其 docx 现态已覆盖：文本件清单 document/headers/footers/footnotes/endnotes/comments/textboxes（`adapters/documents/docx/parser.py:22-30` TEXT_PARTS）；隐藏内容决策面 REVIEW/BLOCK/DROP_WITH_RECEIPT/KEEP_AND_SANITIZE/FLATTEN_CURRENT_VIEW（`application/docx_pipeline.py:78-124`）；身份金库 EntityVault+一致性别名（docx_pipeline.py:131-160 一带）；还原链 RehydrateService 精确别名+最长优先+空白膨胀变体、拒绝模糊匹配（`application/rehydrate_service.py:1-9,30-36`）。→ 本票做法点 1/6/7/11 与现态**同向或已有**，吸收价值在对拍表与增量点（词表双产物成对协议、占位符编号语法、批量契约），不在机制重立。
- juscite 层 = 功能模块登记单「**anonymizer 脱敏插件（既有；功能点=V 族参照面，#107，🔴唯一通道）**」行（FEATURE-MODULE-REGISTRY.md:159）+本机资产表「redaction / presidio-data-compliance → #107 参照」行（:185）。**插件侧动作归属待业主裁定**（一致性查账 M2：anonymizer 不在七包池内、无对应插件票，与 #104-#106「零代码变更」DoD 相抵的模板评论问题已在查账在案）。

**② 生态件**：源件非 DSH 生态插件，红线禁直装直搬——本票零安装零转录（DoD2）。

**③ 零新通道**：本票不新增任何脱敏执行面/注册面/装载面；Juscite 仓变更=仅 docs/absorption/107-anonymizer-domain/ 四件文档（git status 可证）。

## 六、诚实边界与残项（待业主/待后续）

1. **hub `contract-desensitization` 未读**：按盘查原文「按包名，未读内容」维持未读未收——若业主要点收，另开补票（读后补判读行，不动本底稿结论结构）。
2. **wave1 held 1 条「临床文本 PII/PHI 检测与去标识化工具」**：held 复核属 #110 票（按域倒排），本票不抢。
3. **local_redactor.py 5,030 行未逐行细读**：结构扫描（函数清单+关键段实读）在案；ai-share 旧链细节（OCR 预检/xlsx 面）若业主需要另补。**本票吸收点全部落在已逐行细读的 5 件具名件+policy/SKILL/configs 上，不受此边界影响**。
4. **源件行为未实跑**：本票纯静态摸底（未执行任何源件脚本——蒸馏区只读+零执行纪律），行为结论全部以源码 file:line 为证；运行时偏差 UNKNOWN。
5. **金额默认不脱敏**（zhihe INSTRUCTION.md:145）与我方案件口径是否一致=**待业主一句话**；yangyc03 侧金额默认进候选人工确认（policy §6），两源口径不同，吸收规格须业主选向。
6. **Windows Word 原生验证**：源件不宣称 Windows Word 自动化（SKILL.md:65）——anonymizer 侧若引「Word 原生打开闸」做法，Windows 等价物=UNKNOWN，须另设计（COM/openxml 验证层）。
7. **一致性问题在案**：#107-#113 七票同文「落点勘误」评论（含本票 comment 7101113121）与票面 DoD 相抵，已由一致性查账 M2 收口（逐票补具名归宿；anonymizer 侧动作归属请业主裁定）——本 README §五 即本票的具名归宿行。

## 七、零 push 零 PR 声明

本票全部工作本地 commit（具名票号+内容），不推远端；蒸馏区/竞品区/源件零写入零移动零执行；
Juscite 仓变更仅本目录四件文档；门禁/探针 NOT_RUN 如实记（零代码变更非门禁票，#104/#105/#106
先例同口径）。票 open 待推送授权。
