# #106 竞品法规域吸收底稿（域3：法源检索连接层+法源清单 26+规则表 21+引文核验）

> 票面：laubeing-droid/juscite#106（业主 2026-11-23 拍板「全都要」；🔴红线=元典只收做法禁通道）。
> 本目录 = 票面 DoD 的**纯底稿产出**（DoD1+DoD2）：Juscite 仓**零代码变更**（本目录全部为
> 文档/CSV 交付物），蒸馏区**全程只读**，源件**零进产品仓**。所有吸收均为「参照」：
> 做法/落盘 schema/校验逻辑/结构化数值事实；本体面（law-library 检索面、citation-verifier
> 重建、lccc 消费面）不在本票施工——施工归宿 = **legal 检索插件扩容票**（功能模块登记单
> 「legal 检索插件（既有扩容；功能点=法源检索/法条转换工具面，#106）」行）。
> 施工日 2026-11-25；#104（aedb1e61）/#105（e9d5330e）同日先例同口径。
> 🔴元典红线执行方式：元典（华宇元典门户）直连件**算法/落盘结构/校验逻辑**可参照，
> **API 通道与凭据形态零进产品**——本底稿全文零端点/零参数码/零凭据形态（DoD2 负向
> 检查见《红线断言-元典零通道.md》实跑记录）。

## 验收摘要（本票实际执行）

| 项 | 命令/方法 | 结果 |
|---|---|---|
| 26 副本同源复核 | `find` 全档区 `authority-sources.json` → md5sum 26 件 | **26 件 md5 全同 `2f94a86366709197c89377dea66fb7c5`**（17 份 yuanli-20260917 + 9 份 wave3），单唯一文件、7 源/份 |
| 21 套规则表复核 | `os.walk`（长路径 `\\?\` 前缀）逐套 json 解析 | **21 文件 21 目录**（含「供用电、水、气、热力合同」），规则条目 EC+SR+PP 共 **143** 条，`legal_basis` 引文串 172 处 → **去重 152 串 → 具名 authority 28 个** |
| 28 authority lccc 定位 | 镜像 40,873 文件名全量比对（`os.walk` 镜像树） | **28/28 定位命中（27 全 HIT + CISG=PARTIAL 转引面：lccc 有最高法转发通知非条约本体），0 MISS**；⚠freshness 发现：建设工程施工合同解释(二) 2018 版**已废止**、2026-06-29 新版**有效**（规则表引用必须接效力核对） |
| mcp_client.py 30 包复核 | `find` hub skills maxdepth 3 → md5sum 30 件 → 服务端点提取 | **30 件/29 唯一 md5，全部指向同一外部财税 MCP 服务**（单服务多包复用形态；域名不录）；做法=薄客户端形态参照，非法源检索件 |
| 引文核验三件细读 | Read `verify_citations.py`(501)/`audit_citations.py`(467)/`audit_claims.py`(226) | 判定分档/提取正则/校验纪律全量落《引文核验-参照清单.md》；`audit_claims` 纯标准库零通道 |
| 红线断言（DoD2） | 对 5 件底稿正文（断言文档自身为 marker 定义载体豁免）grep 元典通道形态 marker **30 种七族**（端点 host×2 族/连接器命令/参数码/凭据 env/直连调用入口/端点路径片段） | **30 marker × 5 文件 0 hit，exit 0**（实跑记录含首轮 4 处域名词改口披露，见《红线断言-元典零通道.md》） |
| 门禁/探针 | probe-* **未复跑**（零代码变更=无新面无漂移；非门禁票，#104 先例同口径） | NOT_RUN（如实记） |
| 只读纪律 | 蒸馏区/codices 区全部经 Read/py 只读；脚本落 `%TEMP%\106-scratch\`（`\\?\` 长路径前缀绕 260 限制） | 合规（归档树零写入零移动） |

## 一、口径对账（盘查数字 → 本次复核）

| 数字 | 口径 | 本次复核 |
|---|---|---|
| 26 | `authority-sources.json` 副本数（盘查附录C「法源清单 26→域3」） | ✓ 26（17 yuanli + 9 wave3），**md5 全同**——「清单 26」实为副本计数，唯一内容=**7 源/份**，判读按 7 源逐件做 |
| 21 | `legal_rules.json` 套数（盘查附录C「规则数据 21→域3」） | ✓ 21 文件全部在 `contract-review-3/references/rule-packs/<合同类型>/`（**合同审查包的结构化规则数据**，盘查归域3=按「法条引文数据」口径；21 套 143 条规则，本体归宿具名见 §四判读） |
| 30 | hub `mcp_client.py` 包数 | ✓ 30 包（29 唯一 md5，1 对同 md5），**全部指向同一财税服务**——盘查归入域3「连接层」的实为**税域薄客户端复用形态**；法源检索连接层本体=元典系+legal-review+agent-for-legal-cn connectors |
| 3 | 「法条转 markdown 3 包」 | ✓ **1 包 3 脚本**（盘查原文「jicheng-law-to-markdown 3（cn_law_normalizer/law_to_markdown/stage3_checker）」=3 脚本）：308+833+430 行 |
| 三件 | 引文核验脚本（盘查管线出口扫描「audit_citations/verify_citations/audit_claims」） | ✓ `dist/core-audit-case-citation/scripts/audit_citations.py`(467 行) + `dist/core-verify-statute-validity/scripts/verify_citations.py`(501 行) + `dist/core-claim-evidence-audit/scripts/audit_claims.py`(226 行) |
| 26–27 | `yuandian.mcp.example.json`/`intake-manifest.schema.json`/`bundle.json`/`EXPORT-MANIFEST.json` | ✓ 实测 26/27/26/26（连接器配置样例=通道形态，判读 reject，样例内容零转录） |

## 二、四族逐件摸底（file:line 证据）

### A. 法源检索连接层

**A1. 元典系（🔴红线件：只收做法，通道零进产品）**

| 件 | 证据 | 可参照做法（通道形态一律不录） |
|---|---|---|
| yuandian-law-search（元力源） | `SKILL.md` 498 行；`endpoints/` 19+ 端点档；`templates/legal-research-report.md` 82 行；`references/03-report-consolidation.md` 134 行 | **检索调用纪律**：①何时必须检索四条（引具体条号/时效确认/案例检索/模型对自身记忆不确定——SKILL.md:104-111）；②成本三档策略 balanced/economical/aggressive（:113-155，确认级别随成本分层）；③接口分层 核心/扩展/附属/专项（按积分与敏感度）；④两阶段取数（案例摘要→用户选择→详情）；⑤关键词扩展（上位概念/并列概念/程序-实体关联，:156-164）；⑥归档缓存 + per-call 报告落盘 +「禁止复制到目标目录」硬规则。**结果结构化落地**：检索报告模板（一句话定性/依据速查表/风险与不确定性/后续行动/检索范围/分类型结果六段，report-template.md:1-82） |
| yuandian-legal-search（legal-kb bundle 内） | `legal-kb-yuandian-bundle/skills/legal/yuandian-legal-search/`（scripts/yd_ref.py + references/api-reference.md + assets 两模板） | 工作纸模板/report 模板双产物形态；batch-download 做法档 |
| connectors ×9（`yuandian.mcp.example.json`） | `agent-for-legal-cn/*/connectors/` 26 份（实测） | **判读=reject**：连接器配置样例=通道形态（stdio 包装命令+命名空间说明），零转录进产品；其「本地 stdio 子进程绕流式超时」属通道工程做法，随通道一并禁 |
| prc-legal-research（元力源，4 py） | `scripts/yuandian_api.py`/`yuandian_mcp.py`/`tavily_search.py`/`config.example.py` | 判读=通道件；唯一可参照=「引用格式要求.md」（法学引注五类格式：法律/案例/网络文章/刊发文章/书籍——书名号/条款项序数/文号六角括号〔〕/修正年份括注），**引文格式规范=纯公开方法，收录** |
| legal-review（元力源，5 py 311 行） | `scripts/verify_provision.py` 94 行 / `verify_case.py` 72 / `verify_regulation.py` 70 / `semantic_search.py` 75 / `util.py` | 核验做法参照（通道参数码不录）：①法名+条号→权威文本回取；②生成文本 vs 权威文本清洗（去空白/全角空格）后**宽口径两档比对：exact（逐字相等或任一向为子串——摘录与超集均宽容判 exact，:55-64）/ different→incorrect（:65-68）**；③带 refer_date 时点效力入参；④回取结构含 有效性/效力等级/公布日/施行日 字段族（=定位与效力核对字段面，与 lccc GB 编码+日期契约同构） |

**A2. agent-for-legal-cn 法源清单（结构化数据本体，判读→《lccc候选清单-v1.md》）**

- `legal-skillpack-*/jurisdictions/cn/authority-sources.json` 26 副本同 md5（`:2-127`）：
  顶层七键 `schema_version/jurisdiction/status/last_reviewed/source_tiers/sources/citation_rules/review_policy`；
  **source 条目字段**：id/title/tier(三档 primary/secondary/user_provided)/source_tag(引文标签)/capabilities/connector_id/status(configured|planned)/notes；
  **citation_rules 五条**（:115-121）：`require_retrieved_text_before_characterizing_law`（先回取原文再转述法律）/`require_effective_status_for_deadline_or_obligation`（期限义务必带现行效力）/`require_source_tag_on_every_legal_authority`（每条权威必带来源标签）/`model_knowledge_tag`（模型知识=需核验 标签）/`unverified_status_tag`（未核验状态标签）；
  **review_policy**（:122-127）：draft 状态禁止对外使用须法审/stable 须 reviewer+日期/审字段(reviewer/reviewed_at/source_versions/open_questions)。
  → **七键结构+五条引用纪律=高价值做法参照**（与 juscite 引文闸 /citation-gate 与 manuals 信任管线同构）；两件元典 connector 条目=通道禁（判读见候选清单）。

**A3. hub mcp_client.py 30 包**

- 全部 `config/mcp_client.py` → 单一外部财税 MCP 服务（域名不录）薄客户端（样例 824 行：china-tax-guidance）。**做法参照**：①服务端白名单工具子集客户端收敛（「已彻底移除被服务端下线的危险端点对应客户端函数」样例 :4-9）；②API Key 仅记前缀不落明细日志；③本地随机匿名标识不采集主机指纹；④纯标准库/不禁用 TLS 校验/无 eval·exec·动态导入；⑤降级超时/反馈队列/健康缓存三件套。→ 与 juscite「工具出线走既有链 tools→allowlist→审批门」纪律同构，登记为**薄客户端收敛纪律参照**（归宿=legal 插件扩容票的工具面设计节，不在本票施工）。

**A4. 法条转 markdown（jicheng 源，1 包 3 脚本）**

| 脚本 | 证据 | 做法 |
|---|---|---|
| cn_law_normalizer.py（308 行） | 编/分编→章→节→条正则层级（:6-19）；条内 项（一）（二）/目 1. 拆行不改正文（:35-50）；GB/DB/ISO/行标关键词=非法律件排除（:18-19,:91-104）；标题层级提升 #~#####（:213-266，条旨【】整行为标题 :243-246） | **preserve_check 内容守恒闸**（:272）：规范化前后「去格式归一文本」逐字符相等才出件，否则 **fail-closed 返回原文+preserve_check_passed=false**（:273-289）——与工作区「解析确定性/不破坏版面」红线同构，**高价值** |
| stage3_checker.py（430 行） | `_canonical_text` 归一比对（:33-40）；`_first_mismatch` 首差异±上下文（:42-56）；逐 stage 报告落盘 | 三阶段产物链（stage1 OCR→stage2 归一→stage3 核验报告）+差异定位输出形态 |
| law_to_markdown.py（833 行） | pdf/docx 入口（pdfplumber/python-docx）；`MINERU_OCR_INSTALL_URL` :16 指向 `cat-xierluo/legal-skills`（**杨卫薪仓**） | 🔴**砍出缠连（同 #104 C1/#105 copilot 形态）**：本包本体 jicheng 产（SKILL.md 无砍出 frontmatter），但其 **OCR 阶段依赖安装自杨卫薪砍出域**——OCR 阶段做法（mineru-ocr）**未读未收**，处置待业主一句话（§五待业主①）；归一化/核验两脚本（纯本地）不受影响可参照 |

### B. 结构化数据业务件 → 《lccc候选清单-v1.md》+ `lccc候选判读-v1.csv`

- 法源清单 26 副本（7 源/份）+ 规则表 21 套（143 条规则/152 串/28 authority）逐件判读、lccc 文件名级定位证据、freshness 发现（建设工程解释(二) 新旧版）全部落候选清单与 CSV（每行带 `条文级核验=PENDING`——文件名级 HIT 只是定位面初判，条号/条文逐字核对=经 lccc 公开入口的后续工序，fail-closed 不越级）。
- **防重复提案（对照列①）**：contract-review-3 规则包**未入** #105 去重清单（grep「合同智囊/知恒/contract-review-3/rule-pack/legal_rules」于 105-docs-domain/ 两件=0 hit，实测）；规则包本体=审查规则数据，其吸收归宿若走「审查检查清单」属 docs 域 #116 contract_review 面邻接——本票只收其**法条引文面→lccc 候选**（票面落点列2 原文），本体面不越域。

### C. 引文核验脚本 → 《引文核验-参照清单.md》

- 管线 dist 三件（audit_citations 467 / verify_citations 501 / audit_claims 226）判定分档/提取正则/确定性初筛/边界纪律全量落参照清单；**归宿=既有 citation-verifier/citation-engine 停泊资产的重建点**（两件源码头注自钉「Rebuild home for citation verification = #106 引文核验 against 法源」，`runtime/src/knowledge/citation-verifier.ts:9-11`、`citation-engine.ts:9-10`），接线面=law-library 既有 `/effectivity`+`/citation-gate`（`runtime/src/modules/law-library.ts:2389-2420`）。

### D. 主仓既有面对照（铁律⑤对照列，防重复施工）

| 既有面 | 证据 | 本票关系 |
|---|---|---|
| lccc 唯一镜像 | `legal-cn-core-codices工作区/legal-cn-core-codices/`（40,873 md 实测；01_宪法…10_纪要+80-82/89 案例类） | **镜像=lccc 不变**；吸收的是「检索结果结构化」做法不是第二镜像（票面铁律原文）；候选清单全部经 lccc 公开入口 |
| law-library.ts M08 | `runtime/src/modules/law-library.ts`（2477 行；#94 facets/#95 search 流式确定性/批5-01 效力面） | 检索做法的承接面（本体在役，不动）；候选清单=给它的消费面扩容底料 |
| /effectivity + /citation-gate | `law-library.ts:2389-2420`（lccc_consumer.resolve_effectivity 判定骨架转写，:1109-1127 注记） | 引文核验接线的既有闸（ALLOWED/BLOCKED 分档已在役） |
| citation-verifier/engine（停泊） | `runtime/src/knowledge/citation-verifier.ts`(878)/`citation-engine.ts`(218)；probe-b5-c3-citation 7 checks + probe-b7-07 F70 35 checks 探针保活（#120 清退注记） | 引文核验做法并入的**既有容器**（#25 交付面/批7-07 资产）；本票产出参照清单喂其重建票 |
| 附件链 A15 / legal-external-search | 工具面幸存 2 件（#120 知识库清退后） | local-user-documents 源判读=不新立（对照既有面）；元典系检索件=生态检索件受红线不装（对照列②） |
| 零新镜像零新通道 | 对照列③ | 全程遵守：候选清单只指向 lccc 既有入口；未记录任何外部检索通道形态 |

## 三、吸收分类表（逐件归宿）

| # | 资产 | 分类 | 归宿 |
|---|---|---|---|
| 1 | authority-sources.json 结构（七键+五条引用纪律+review_policy） | reuse_reference | legal 插件扩容票：法源工具面 schema 设计参照；citation_rules 与 /citation-gate 同构接线 |
| 2 | authority-sources 7 源中的 2 件元典 connector | **reject（通道）** | 零进产品；分层/标签/核验纪律部分已拆出参照（#1） |
| 3 | authority-sources 5 源（国家法规库/npc/spc/监管官网/本地材料） | reuse_reference（源候选） | 《lccc候选清单-v1.md》七源判读表；经 lccc 公开入口，零直灌 |
| 4 | legal_rules.json 21 套 143 条规则本体 | reuse_reference（引文面）/本体不越域 | 引文 28 authority→lccc 候选清单+CSV；审查规则本体=docs 域邻接（具名防重复，见 §二B） |
| 5 | 引文核验三件判定分档+提取正则+初筛纪律 | reuse_reference | 《引文核验-参照清单.md》→citation-verifier/engine 重建票参照（#25 交付面扩容） |
| 6 | cn_law_normalizer/stage3_checker 归一化+守恒闸 | reuse_reference | lccc 镜像更新闸/条文定位做法参照（mirror 更新链面） |
| 7 | law_to_markdown OCR 阶段（mineru-ocr=杨卫薪砍出域依赖） | **quarantine** | 待业主一句话（§五①）；本票零读取零吸收 |
| 8 | hub mcp_client.py 30 包薄客户端 | reuse_reference（形态） | legal 插件工具面设计节参照（白名单收敛/键前缀日志/标准库纪律）；外部财税通道=reject（域名不录） |
| 9 | yuandian SKILL.md 检索调用纪律+report 模板 | reuse_reference | 《检索连接层-做法底稿.md》A/B 节（零通道形态） |
| 10 | prc-legal-research 引用格式要求.md | reuse_reference（公开方法） | 引文格式规范（五类格式）进参照清单附录 |
| 11 | legal-review 三件核验脚本 | reuse_reference（做法） | exact/摘录/不符三档比对+refer_date 时点效力→参照清单；通道参数码零录 |
| 12 | yuandian.mcp.example.json ×26 / intake/bundle/EXPORT manifest ×26-27 | reject（通道/装载体） | 零转录；仅计数入账（§一） |

## 四、票面 DoD 兑现

| DoD | 兑现 |
|---|---|
| 1. 做法+清单底稿（检索结构化/引文核验/lccc 候选清单） | 本目录五件：《检索连接层-做法底稿.md》（检索结构化做法）+《引文核验-参照清单.md》（引文核验）+《lccc候选清单-v1.md》+`lccc候选判读-v1.csv`（lccc 候选清单）+《红线断言-元典零通道.md》+本 README |
| 2. 红线断言：底稿零元典 API 形态残留（负向检查） | 《红线断言-元典零通道.md》：30 marker 七族 × 5 件底稿正文实跑 grep 全 0 hit exit 0（首轮 4 处服务域名词改口已披露） |
| 3. 全程只读；Juscite 仓零代码变更 | 蒸馏区/档区/lccc 镜像全程只读（py 只读脚本落 %TEMP%）；本仓改动=仅 docs/absorption/106-law-domain/ 文档新增，零代码文件 |

## 五、待业主事项

1. **jicheng-law-to-markdown OCR 阶段砍出缠连**：`law_to_markdown.py:16` 安装地址指向 `cat-xierluo/legal-skills`（杨卫薪仓，2026-10-28 终裁砍出域）。本包本体（归一化+核验两脚本）jicheng 产、无砍出标记，已按做法参照收录；**OCR 阶段（mineru-ocr）未读未收**。解除砍出则 OCR 阶段做法可另行参照，不解除则法条转 md 管线参照以「txt 入口+归一化+守恒闸」为界（一句话即可，不阻塞本票底稿）。
2. **规则表本体的域归属**：21 套 legal_rules.json 系合同审查规则数据（盘查归域3=按引文数据口径）。其「审查检查清单」本体若吸收，落点应在 docs 域 #116 contract_review 面——请业主确认是否在 #116 增补该来源（本票只收法条引文面，未越域施工）。
3. **lccc 候选清单条号级核验排期**：28 authority 文件名级全 HIT，但条文级（条号存在性+条文逐字）核对未做（fail-closed 全标 PENDING）——建议与 legal 插件扩容票同批，经 lccc_consumer 公开入口批量核验后升档。
4. **簿客户端纪律的落地归属**：hub mcp_client.py 的白名单收敛/键前缀日志等纪律，登记进 legal 插件扩容票工具面设计节（是否采纳由该票施工时对照既有 ctx→hub 链裁决，本票不预设计）。

## 六、诚实边界

- lccc 候选清单的定位证据=**文件名级**（2026-11-25 镜像 40,873 文件实测）；条号/条文级核验未做，全部 PENDING——文件名命中≠条文可引，逐字比对前不得作引文依据（与 verify_citations「初筛不代终审」同一纪律）。
- 建设工程解释(二) 新旧版 freshness 发现来自 lccc 文件名（`…(二)_2018-12-30_已废止_…` 与 `…(二)_2026-06-29_有效_…`），规则表内具体条号是否落在新版/旧版未核（PENDING）。
- 本票门禁/探针 NOT_RUN（零代码变更非门禁票；#104 先例同口径），产品面验证留 legal 插件扩容票施工时做。
- 引文核验三件来源为管线 dist 证据快照（`output/skills-legal-agent-g0009/evidence/sources/repo/dist/`），读的是快照文件本身；其上游源仓版本演进不在本票范围。

## 七、版本

- 2026-11-25：#106 底稿产出（五件+CSV）。零 push 零 PR，票 open 待推送授权。
