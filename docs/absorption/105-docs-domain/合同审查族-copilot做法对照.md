# #125 增件·contract-copilot 三副本做法摸底（对照《合同审查族-做法底稿.md》三段）

> 票面：laubeing-droid/juscite#125（业主 2026-11-25 确认杨卫薪授权，解除隔离后的补摸底）。
> 许可口径：contract-copilot = CC-BY-NC（`SKILL.md` frontmatter `license: CC-BY-NC`）；
> NC 限制由**作者本人授权**覆盖（内部律师工具用途；授权依据=业主转述 2026-11-25，#125 票面已记）。
> 素材源：竞品情报蒸馏区既有源只读（零新增克隆、零运行，纯静态读码）：
> - `hub\` = `legal-cn-distill-skills\4.归档区\20260925\route3-2049-skills-final-v1\sources\hub_e8eb5f18\legal-skillhub-e8eb5f18d94b6adb6a0aae92d3ba641376dff62d\skills\contract-copilot\`
> - `w3\`  = `…\20260925\route3-wave3-full-v1\sources\wave3-20260918\contract-copilot\`
> - `yl\`  = `…\20260925\external_pull_20260911_20260917\yuanli-20260917\contract-copilot\`
> 对照正本：同目录《合同审查族-做法底稿.md》（pan/jicheng/cleaner，Apache-2.0）三段逐段对照；
> 对照列防重复（铁律⑤）见 §〇；本文件零代码搬运，只有做法描述与 file:line 锚。

## §〇 披露与对账（先读）

1. **三副本一致性实测（2026-11-25，md5 全表）**：三副本各 **100 文件 / 19 py**；
   `w3` 与 `yl` **全部 100 文件逐字节相同**；`hub` 与 w3/yl 差 **2 件**、其余 98 件逐字节同：
   - `SKILL.md`：hub 版**截断损坏**——16,223 B 处 UTF-8 尾字节残缺（`decode` 于 byte 16,222 报错），仅 261 行；w3/yl 版完整 24,797 B / 384 行（md5 hub `b303b8b8` vs w3/yl `de0a2523`）。
   - `scripts/report/report_docx.py`：hub 版**截断损坏**——止于 395 行且断在字符串字面量中段；w3/yl 版完整 731 行（md5 hub `a3cbaefe` vs w3/yl `5355aa16`）。
   - **对去重清单的一处订正**：《合同审查族-去重清单.md》§三记「wave3 版 19 py 与 hub 版逐字节全同」——实测 **report_docx.py 一件不同**（hub 截断件），其余 18 py 全同成立；引用本增件时以本节实测为准。
   - 计数口径差异（UNKNOWN，不影响做法摸底）：去重清单 §一 记 hub「全文件 41」；本次实测三副本各 100 文件（76 md + 19 py + 5 杂项）。差异=当时计数口径未具名，本增件一律用本次实测口径。
2. **版本锚**：`SKILL.md` frontmatter `version: "1.5.3"`；正文 §十二 却记「当前版本 1.5.2 / 更新日期 2026-06-04」（w3 `SKILL.md:383-384`）；CHANGELOG.md 最新条目 `## [1.5.3] - 2026-06-13`。内部版本记法不一，仅记账。
3. **对照列（铁律⑤防重复）**：主仓既有面 = D02/D07/#20/#91/#102/#116 全链 + 装机 docx_cn 五件套（批注模型）+ doc_export 管线（#20）+ learn_template（#116）+ docs 插件 `contract_review`（#116，`plugins/dsh-engine/docs/index.js:2052`）。凡与底稿已记面重叠，本文一律「已有，不重复吸收」；净新增候选只在 §五单列（走准入闸，本票不开票）。
4. 红线遵守：零进产品代码、零进 runtime/plugins；未运行任何源件；未引用真实案件材料。

## §一 审查计划段（对照底稿 §一）

### 1.1 copilot 的计划契约（findings 谱系）

`hub\scripts\README.md:163-258` 给出 review-plan.json 全契约：顶层 `meta`（客户/立场/口径/edit_policy/审查人）+ `summary`（合同概况键值）+ `findings[]`。finding 字段谱系（证据：README 示例 `:194-235` + `action_executor.py` 字段读取）：

- 风险等级 **P0/P1/P2**（`action_executor.py:210-211`，缺省 P2；`reporting.py:20-28` 把「高/中」归一为 P0/P1/P2）。
- 定位：`target_text`/`search` + 可选 `selector{tag,attrs,line_number,contains}` + `occurrence`（`action_executor.py:426-476`）。
- 改文载荷：`replacement_text`/`insert_text`/`recommended_text`（`action_executor.py:285-299`；`revise-first` 下 recommended_text 可提升为替换文本）。
- 动作 `action`：`comment / report-only / delete / insert / replace / auto / none / skip`，中英别名表（`批注/意见书/修订/修改/插入/删除/自动`，`plan_loader.py:48-69`）。
- 策略旗：`needs_negotiation` / `deterministic_edit`（缺省由补全器推断）。

对照底稿 §1.1（pan 批注数组 `{search, comment, risk_level}` 三字段）：copilot 契约为其**超集**；pan 的「90% 精准匹配率闸」（底稿 §1.1 `:451-469`）copilot 无对应量化闸，改为「失败项非零退出码」（§1.3）。

### 1.2 计划补全器（enrich）与动作分流

- `hub\scripts\review\enrich_review_plan.py`（50 行 CLI）调 `plan_loader.enrich_plan`（`:228-247`）：deepcopy 后逐条 `setdefault` 补旗，不覆盖显式字段。
- 策略推断闭集（`plan_loader.py`）：谈判关键词 8 词（`:11-20`）、占位符关键词 11 词+形态识别（`____`/`【`/`】`，`:22-35, :127-137`）、确定性关键词 8 词（`:37-46`）；推断优先级=显式旗→占位符形态→动作→关键词→载荷（`:160-201`）。
- **edit_policy 与审查口径分离**：`edit_policy ∈ {revise-first, balanced, comment-first}`（`plan_loader.py:71, :100-106`）只管落痕；`review_intensity ∈ {克制, 常规, 强势}`（`review_runtime.py:70-86` 别名表）只管识别与表达强弱——`SKILL.md:244` 明文「不再直接映射正文落痕策略」。三档策略常量缺省 `revise-first`（`review_runtime.py:53`）。
- 分流决策链（`action_executor.resolve_delivery_action :369-409`）：report-only 旗/关键词 → 占位符降级（`:412-423`）→ 显式直改授权旗 `force_edit/direct_edit/allow_substantive_rewrite`（`:246-250`）→ 文书级小改（`:235-243`，目标+替换最长 ≤40 字）→ 结构性冲突关键词 → P0/P1 批注旗 → P2 实质重写判定（`:261-282`，长度阈值 80/长度差 25/≥40 带理由）→ 软优化关键词 report-only。判定输入全部是**字段与关键词闭集**，零模型调用。

### 1.3 失败登记与归档

- 逐条 try/except 进 `applied_results`，异常转 `status=failed` 不中断批次（`apply_review_plan.py:285-298`）；统计 applied/failed/skipped/report_only 四态（`:90-93`）。**失败项不静默**：产物保留但 `failed>0` 时退出码 1 并 stderr 提示（`:371-376`）——与 pan `comments_failed`（底稿 §1.1）同型，且多出「产物+非零码」双信号。
- 归档服务（`archive_service.py:47-114`）：`archive/<时间戳_合同名>/` run 目录（重名自动 `_01` 递增 `:26-33`）+ `manifest.json` 文件清单+三态统计（`:93-113`），输入 DOCX 副本可关（`--archive-no-input`）。
- 执行日志 `*_执行日志.json`：命中率/失败项只进归档不进对外报告（`apply_review_plan.py:305-334`；`SKILL.md:246`）——对外报告与内部统计分离的交付口径。

### 1.4 审查上下文与审查人身份（runtime）

- `review_memory.json` 同名合同/客户记忆：命中沿用客户名/立场/口径（`review_runtime.py:362-513`，归一化键 `:268-270`）；客户名可从 `summary.parties` 按立场推断（`:301-343`）；非交互缺省=「未提及/待补充」+立场「其他」+口径「强势」（`:456-468`）。
- 审查人配置确认闸：非交互环境缺 author/organization **直接 raise**（`:546-550`，fail-closed）；交互环境已配置但未确认也要确认一次（`:551-563`）。
- `ReviewTimeline` 两层错峰时间线：同意见内批次 1-2 分钟、意见间 5-10 分钟随机错开（`:591-678`；random `:615-622`；`SKILL.md:259-260`）——把批量写入的 `w:date` 伪装成人工审阅节奏。**非确定性来源具名**：`random.Random`（`:610`）；且文档里自述目的即「避免……回写到运行前的时间戳」与「看起来像律师真的一条条改过」（`SKILL.md:259`、`references/revision-strategy.md:118`）。

### 1.5 逐段结论（计划段）

| copilot 做法 | 判定 | 依据与归宿 |
|---|---|---|
| findings 契约（P0-P2/定位/载荷/动作/策略旗） | **取强**（字段谱系参照） | 底稿 §四 #2 已立「findings 追加动作字段」后续票——本文补该票的字段谱系证据（README.md:163-258） |
| 动作中英别名表归一 | **取强** | plan_loader.py:48-69；属计划解析细节，随上项 |
| enrich 策略旗自动补全（关键词闭集+占位符形态） | **净新增候选**（§五 N2） | plan_loader.py:11-46,160-201 |
| edit_policy 三档×report-only 通道分流 | **净新增候选**（§五 N3） | plan_loader.py:71 / action_executor.py:369-409 |
| 失败项产物保留+非零退出码 | 已有（同型确认） | pan comments_failed 同型（底稿 §1.1）；做法一致不重复吸收 |
| 归档 run 目录+manifest.json | 已有（同型确认） | 主仓账本=harness 记账守门；产物级归档做法与 harness 不冲突，无需立项 |
| 审查人配置确认闸（fail-closed） | 取强（做法参照） | review_runtime.py:546-550；归宿=D02 审查人面既有票参照，不单立 |
| review_memory 客户记忆 | 不吸收（域外做法） | 本地明文记忆文件形态；主仓会话资产另有治理，做法不引用 |
| ReviewTimeline 随机错峰 | reject（非确定性） | review_runtime.py:610-622；主仓确定性纪律（底稿 §三 时间戳纪律同型）下重写须调用方定值或删除伪装 |

## §二 解析段（对照底稿 §二）

### 2.1 copilot 的解析面=「零代码解析」

与 pan（pandoc 抽文本+4 类计分+8 字段探测，底稿 §2.1）不同，copilot **代码侧零合同解析**：无合同类型计分、无字段探测、无条款结构处理；识别/路由全部由模型+references 散文承担——12 类固定合同类型映射表（`references/contract-routing.md:16-282`，含混合交易「主合同类型+配套协议类型」双标签 `:11`）、宏观/中观/微观三层九字段风险表（`references/review-framework.md:52-86`）、12 类优先审查条款顺序（`references/priority-clauses.md:15-31`）。

代码侧仅存的「解析」是 OOXML 层：

- 解包即重排（`apply_review_plan.unpack_docx :68-76`）：`extractall` 后把全部 `.xml/.rels` **pretty-print 重排并以 ascii 编码写回**（`toprettyxml(indent="  ", encoding="ascii")`）——后续所有行号锚都基于重排后的 XML。做法差异点：pan 的 unpack 只解包不重排（底稿 §2.2）；重排改写了原文档 XML 字节形态（差异面=时间戳之外的第二处「原件字节不动」破口），登记为做法差异（红线纪律在主仓侧由解包副本泳道承担，pan/copilot 均在临时目录解包：`apply_review_plan.py:260-262`）。
- 文本提取（`reviewer.py:832-847, :849-861`）：`get_full_text` 串联全部 `w:t` 首子节点；`get_paragraphs` 返回 `w:p` 节点列表。仅此而已——供模型读，不做结构化。

### 2.2 定位器（本文唯一解析段「取强」点）

`hub\scripts\docx\utilities.py:77-193` `XMLEditor.get_node`：`tag` × `attrs` × `line_number`(int/range) × `contains`（HTML 实体归一 `:139-145`）× `occurrence` 组合过滤；行号来自 SAX 解析期逐元素记录的 `parse_position`（`_create_line_tracking_parser :358-386`）。**fail-closed 语义**：0 匹配或「>1 匹配且未给 occurrence」一律 `ValueError`（`:150-193`），错误消息带过滤器复述与 hint（`:151-180`）。多匹配拒绝在调用面再包一层：跨段文本多匹配无 occurrence 同样 raise（`reviewer.py:567-571, :615-619`）。

对照底稿 §三：pan `find_paragraph_by_text` 失败回退前 20 段/首段（fail-open，底稿已判「重写要点=改 fail-closed」）——copilot 定位器即该要点的**现成同型实现**，证据锚直接可引。

### 2.3 合同类型与条款结构（对照列）

- 底稿 §2.1 已判：条款结构 AST=净自研面（pan 无）；本摸底证据强化——**copilot 同样无条/款/项层级解析**（19 py 零编号状态机），源件族整体无现成实现这一结论维持不变。
- copilot 的 12 类中国法域路由表（民法典典型合同体系）vs pan 美式 4 类计分（底稿 §四 #6 已 reject）：路由表内容属领域素材，归宿与底稿 §四 #1 的 8 字段同义词组同路——作 `contract_review` 规则闭集/审查计划模板扩容素材候选（§五 N7 登记，不开票）。

### 2.4 逐段结论（解析段）

| copilot 做法 | 判定 | 依据与归宿 |
|---|---|---|
| get_node 组合定位器（fail-closed 多匹配拒绝） | **取强→净新增候选**（§五 N4） | utilities.py:77-193；配底稿 §四 #4 docx 批注面后续票 |
| 解包即 pretty-print 重排 | reject（改写原件 XML 字节形态） | apply_review_plan.py:72-76；主仓重写按解包副本+不重排（pan 式 unpack）办 |
| 零代码解析（全靠模型+散文） | 不适用（法域与确定性纪律均不合） | 主仓 LegalTech 约束第 1 条；不做判词，仅记差异 |
| 12 类路由表/三层风险表/修订策略散文 | 登记为领域素材候选（§五 N7） | contract-routing.md / review-framework.md / revision-strategy.md |

## §三 批注修订段（对照底稿 §三）

### 3.1 现代五件套批注模型（重叠确认+补强细节）

- 五件套内嵌模板自动建件：`document.py:68-97`（people/comments/commentsEx/commentsIds/commentsExtensible 内嵌 XML 常量）+ `:1206-1271` 五件写入 + `:1345-1418` rels/Content-Types 缺件确保。
- **回复链**：`reply_to_comment`（`document.py:910-976`）经 commentsExtended `paraIdParent` 挂父批注；启动时 `_load_existing_comments` 读存量 paraId 支撑回复（`:1042-1067`）。
- 对照底稿 §三 末条：docx_cn 五件套已装机且判为「参照正本」——**五件套本体=已有，不重复吸收**；copilot 补强细节=「现有文档缺件时自动补建四件」（`_ensure_comment_relationships/_ensure_comment_content_types :1345-1418`，save 前置 `:1007-1010`）与「回复链写法」，归 §五 N6 参照（不单立票，随 docx 批注面票）。

### 3.2 修订痕迹（tracked changes）引擎——相对 pan 的净新增面

pan document.py=纯批注引擎（底稿 §三「只批注不改文本」）；copilot `document.py` 增加完整 **w:ins/w:del 修订痕迹层**：

- `suggest_deletion`（`:580-691`）：w:r 态（w:t→w:delText、w:rsidR→w:rsidDel、包 `w:del`）与 w:p 态（非 pPr 子节点全包 `w:del`；**编号列表在 pPr/rPr 加 `w:del` 标记** `:637-656`）。
- `revert_insertion`/`revert_deletion`（`:362-529`）：拒绝/恢复修订（delText↔t 互转、rsidDel↔rsidR 互换，全子节点搬移防实体丢失 `:420-426`）。
- `suggest_paragraph`（`:531-578`）：插入段落包 `w:ins` + pPr/rPr 加 `w:ins` 标记。
- 属性自动注入（`:206-336`）：新元素按 OOXML 语义自动补 `w:id/w:author/w:date/w16du:dateUtc`（w:ins/w:del）、`w:initials`（w:comment）、RSID（w:p/w:r，del 内 rsidDel `:252-259`）、`w14:paraId/w14:textId`（`:244-250`）、`xml:space="preserve"`（`:294-303`）。
- settings.xml `trackRevisions` 开关按 schema 位序插入（`:1126-1202`）。

### 3.3 最小差异修订算法（reviewer.py，净新增候选主件）

- difflib 切段：`_build_revision_segments`（`reviewer.py:434-447`）`SequenceMatcher` old/new → equal/delete/insert 段序列。
- 碎修订收敛：`MAX_VISIBLE_CHANGE_SEGMENTS=6` + 可合并 equal 段（单字符或纯标点串，`:37-41`）+ `_compact_revision_segments`（`:396-432`）——把单字级/标点级碎修订并成 ≤6 组核心修订块（`revision-strategy.md:122` 为其口径来源）。
- 三级 fallback：同 run 内局部（`_replace_within_run :500-533`，fallback="run_fragment"）→ 段落内片段（`replace_text_via_paragraph :602-660`，fallback="paragraph_fragment"，保留 pPr 与模板 run 的 rPr `:641, :488-498`）→ 段落整段重写（`replace_text_via_paragraph_rewrite :554-600`，删旧段+插新段）；w:r 未命中自动降段（`:698-706`）。fallback 类型写进执行结果（`action_executor.py:597-603, :653-659`）。
- 已有跟踪修改的 run 拒绝再改（`_replace_within_run :508-509`、`suggest_deletion :598-599, :634-635`）——幂等/冲突保护。

### 3.4 时间戳与确定性（对照底稿 §三 时间戳缺陷）

- **时间戳 provider 注入**：`set_operation_timestamp`（`document.py:815-856`）调用方供给时间值；`w:date` 本地时区 + `w16du:dateUtc`/`w16cex:dateUtc` 同点 UTC 双写（`:147-159, :261-276`）。回归测试锁定「逐条消费一个时间戳」行为（`tests/test_runtime_regressions.py:142-188`）。底稿 §三 记 pan `:94 datetime.now` 缺陷——copilot 已给出「调用方提供」形态的同型实现，**取强**。
- **非确定性残留具名**（重写时替换）：随机 RSID/paraId/durableId（`document.py:694-707`）、`ReviewTimeline` 随机错峰（`review_runtime.py:610-622`）、缺省 fallback `datetime.now`（`document.py:151`）、zip 成员 mtime 随源（`pack.py:40-43`，与底稿 §2.2 缺陷同型）。归档时间戳目录 `datetime.now`（`archive_service.py:53`）同记。

### 3.5 结构校验与原件保护（同型确认）

- 写前快照：Document 初始化 copytree 到临时目录（`document.py:737-740`），save 才回拷（`:1020-1022`）——与 pan workflow step0 复制原件（底稿 §1.1）同型，不重复吸收。
- 双层校验：save 前结构校验（`document.py:983-996` + `validation.py:11-57` 必需件+XML 可解析）+ 打包校验（`pack.py:45-48` 失败删产物返回 False；`apply_review_plan.py:301-303` 打包失败 raise）——与底稿 §2.2「打包即校验」同型。
- `--no-validate` 逃生门存在（`apply_review_plan.py:150-153`），默认开。

### 3.6 审查意见书 DOCX 直出（对照底稿 §四 #9）

`report\report_docx.py`（以完整 731 行版为准，hub 件截断）：零模板引擎 OOXML 直写——Content_Types/rels/styles/numbering/footer 全部内嵌常量（`:52-171`）；Markdown→OOXML 转换器（`_markdown_to_paragraphs :581-639`）；「详细审查意见」逐项表格（`_finding_table_xml :507-555`，标签列 1800/值列 7560 dxa、表头深蓝、隔行浅底）；PAGE/NUMPAGES 域字段页码（`_field_run_xml :233-248`、`_footer_xml :642-671`）；仿宋_GB2312/微软雅黑版式常量（`:42-50`）。对照底稿 §四 #9：md→docx 报告面=已有承接（doc_export #20 + learn_template #116），**不重复吸收**；其中「OOXML 原生编号体系替代普通段落模拟列表」（numbering.xml 原生 bullet/decimal 多级表，`:115-171`）与「逐项意见表格」作为 doc_export 既有票的细节参照登记（不立项）。

### 3.7 逐段结论（批注修订段）

| copilot 做法 | 判定 | 依据与归宿 |
|---|---|---|
| 五件套批注模型本体 | **已有，不重复吸收** | docx_cn 装机五件（底稿 §三）；重叠面零立项 |
| 批注缺件自动补建 + 回复链写法 | 取强（细节参照） | document.py:910-976, :1345-1418；随 docx 批注面票（底稿 §四 #4） |
| w:ins/w:del 修订痕迹引擎 | **净新增候选**（§五 N1，最大件） | document.py:362-691；pan/docx_cn 侧无对应实现证据（docx_cn 是否含修订面=UNKNOWN，见 §五） |
| 最小差异修订算法+碎修订收敛+三级 fallback | **净新增候选**（§五 N1 附属） | reviewer.py:37-41, :396-447, :500-706 |
| get_node 组合定位器 | **净新增候选**（§五 N4） | utilities.py:77-193 |
| 时间戳 provider 注入（w:date+dateUtc 双写） | **取强**（纪律实现参照） | document.py:815-856；底稿 §三 时间戳纪律的实现同型 |
| 占位符降级保护（留空项不代填） | **净新增候选**（§五 N3 附属） | action_executor.py:412-423, :91-103 |
| 随机 RSID/paraId/错峰时间线 | reject（非确定性） | document.py:694-707 / review_runtime.py:610-622；按主仓确定性纪律替换 |
| Word 意见书直出引擎 | 已有（doc_export/learn_template 承接）+细节参照 | report_docx.py:52-171, :507-639；不单立项 |
| PowerShell 中文路径包装器 | 不吸收 | run_apply_review_plan.ps1；主仓已有自身中文 cwd 环境方案 |

## §四 与底稿已有结论的对表（增量修正/强化）

| 底稿既有条 | 本摸底增量 |
|---|---|
| §〇.1「三段做法在源件族内部已可完整成立」 | 维持；且 pan 缺的三面（修订痕迹/定位器/分流策略）在 copilot 侧均有现成做法同型，源件族覆盖面比底稿记录时更大 |
| §三 pan fail-open 回退「重写要点=改 fail-closed」 | copilot `utilities.get_node`/`reviewer` 多匹配拒绝=该要点现成同型（utilities.py:150-193） |
| §三 pan `datetime.now` 时间戳缺陷 | copilot provider 注入=该纪律实现同型（document.py:815-856），重写直接按此形态 |
| §四 #8「contract-copilot 全部做法面 QUARANTINE 待裁」 | 本增件即解除后补摸底；该行处置=改为「见《合同审查族-copilot做法对照.md》」由后续票收口 |
| §四 #1/#2/#4/#9 归宿 | 全部维持；本文只供字段谱系与做法同型证据，不新立对应面 |

## §五 净新增候选单列（只登记；将来逐项走准入闸开票，本票不开票）

| # | 候选 | 一句话 | 主要证据 | 前置对照（准入闸三问之①②） |
|---|---|---|---|---|
| N1 | DOCX 修订痕迹引擎（w:ins/w:del+delText/rsidDel+编号列表删除标记+revert 双向）+最小差异修订算法（difflib 切段、碎修订收敛≤6 块、run→段内片段→段落三级 fallback） | 律师可接受的「一条条改过」落痕层 | document.py:362-691；reviewer.py:37-41,396-447,500-706 | 主仓 runtime/壳现无 docx 批注/修订工具（底稿 §四 #4 同口径）；**UNKNOWN：装机 docx_cn 是否含 tracked changes 面**（本摸底未读 docx_cn 源码，开票前须先读，若已有则本候选收窄为「算法层参照」） |
| N2 | 审查计划策略旗自动补全（needs_negotiation/deterministic_edit 关键词闭集+占位符形态识别） | findings 从模型侧进入执行侧前的确定性闸 | plan_loader.py:11-46,127-201 | contract_review findings 扩展面（底稿 §四 #2 票）的子项 |
| N3 | 动作分流策略（action 中英归一、edit_policy 三档、report-only 三通道、占位符误标 replace 自动降 comment、P0/P1 修订保留解释批注） | 「什么进正文/什么只进意见书」的确定性判定链 | action_executor.py:14-171,369-423 | 同上，随 findings 扩展面票 |
| N4 | OOXML 组合定位器（tag/attrs/line_number/contains/occurrence，fail-closed 多匹配拒绝，SAX 行号锚） | 批注/修订落点的确定性寻址 | utilities.py:77-193,358-386 | 随 docx 批注面票（底稿 §四 #4）；pan fail-open 的反向同型 |
| N5 | 时间戳 provider 注入（w:date 本地时区+dateUtc 同点 UTC 双写，逐操作供给） | 确定性纪律在 docx 批注面的落地形态 | document.py:147-159,261-276,815-856；tests:142-188 | 同上；底稿 §三 时间戳纪律的实现同型 |
| N6 | 批注五件套缺件自动补建+回复链（paraIdParent） | 改批注存量文档时的补件面 | document.py:910-976,1042-1067,1345-1418 | docx_cn 五件套已有（重叠不立项）；本项只作该票细节参照 |
| N7 | 领域素材：12 类合同路由表 / 宏中微三层九字段风险表 / 修订策略默认动作表 | contract_review 规则闭集与审查计划模板的扩容素材 | contract-routing.md:16-282；review-framework.md:52-86；revision-strategy.md:70-84 | 底稿 §四 #1 同路（8 字段同义词组已记）；内容入闭集前须经业主与法源核验工序 |

（无新增 reject 之外的处置；§一/§三各表内已逐项给判定。）

## §六 残项与 UNKNOWN（全部具名）

1. **docx_cn 是否含修订痕迹（tracked changes）能力**——UNKNOWN；N1 候选开票前须读 `docx_cn` 的 `comment.py` 与 templates 五件核实（本摸底按红线未涉产品仓源码读证）。
2. **去重清单「hub 全文件 41」计数口径**——UNKNOWN（本次实测三副本各 100 文件）；不影响做法结论。
3. **hub 副本两件截断的成因**（SKILL.md 16,223B 断尾 / report_docx.py 395 行断在字面量中段）——UNKNOWN（归档损伤时点/机制未考）；做法引用一律以 w3/yl 完整版为准。
4. `scripts/tests/test_apply_review_plan_integration.py` 在 scripts/README.md:292 被引用，但三副本 `scripts/tests/` 实测仅 `test_runtime_regressions.py` 一件——该集成测试件在源件族中不存在（UNKNOWN：未随副本入库），如实记。
