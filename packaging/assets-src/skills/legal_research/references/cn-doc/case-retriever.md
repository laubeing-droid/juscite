---
name: case-retriever
builtin: true
description: 类案检索并入库展示。当需要为法律问题检索相关裁判文书、入库产出 fetch_id 并在前端展示时使用。触发词：类案检索、案例搜索、相似案例、检索入库、展示案例。
---

# 类案检索 + 入库 + 展示

> **现工具目录适配（Juscite，P05-W17）**：本方法资产并入现研究作业：`research_run` 的类案编排阶段
> （`runCaseRetrievalStage`）＋现 MCP case 工具目录（`conceptSearch` / `searchMilvus` / `countPhrase` /
> `expandTerms` / `evaluateCases` / `getCaseDetails` / `saveResults`，**实际工具名以现 `tools/list` 为准**）。
> 原私有 `.case-retriever/<id>/candidates|final|saved.json` 本地三文件改为同 research-record 的
> `candidates` / `final` / `saved` 三阶段视图（不另建第二库），交付卡片按 `jobId` 分页。
> 某通道未接入时如实记「该通道不可用」，不用返回 `len` 冒充总数；评分是模型相关性意见，不是裁判原文。

单 query 输入，输出 `fetch_id` + 分页卡片。**分阶段 + 阶段内自由**：你看每步观察结果决定下一个工具调用，不需要固定按步骤走。

## 数量与质量约定

- 默认入库目标 **30 条**，本轮最多 **50 条**；这是经过审查的相关案例目标，不是保底数量，不得降低相关性标准或放宽用户明确约束来凑数。
- 用户明确限定结果数量时优先遵从，目标不超过本轮 50 条上限；要求超过上限时说明本轮限制。仅要求“正文介绍 5 篇”不等于只入库 5 条。
- 分开维护 `featured_case_ids`（正文介绍的精选列表）与 `accepted_case_ids`（全部已审查合格列表，包含精选）。按真实文书 ID 去重，记录案号、来源路径、评分及 reason/dims/gap、约束核验与候选状态；不要只保留每批前几名；同案号不同文书分开记录。
- 最终 `case_ids` = 精选列表 + 其余合格结果，去重保序并遵守本轮数量上限。扩量不改变精选顺序；发现精选本身错误时仍须修正或剔除，不能为保序保留错误。

## 本地案件台账（必须维护 → research-record 三阶段视图）

检索过程状态保存在**同一 research-record**（`runCaseRetrievalStage` 经 `appendResearchEvent` 落盘），不另建第二份数据库；每轮创建独立任务标识 `jobId`，不得覆盖其他轮次；所有文书 ID 必须使用字符串，避免大整数精度丢失。

- **candidates 视图**：保存原始 `query`、用户明确约束、数量目标，以及按真实文书 ID 索引的累计案件记录。每项记录案号、来源路径及参数、召回元数据、完整评分返回（含 `input_id/case_id/score/reason/dims/gap/sections`）、评分参数（原始 query、use_content、max_chars）、约束核验、状态、精选标记、调整理由与历史。状态区分 `pending`（待核实）、`accepted`（合格）、`rejected`（拒绝）；未解析出 `case_id` 的失败项单独按 `input_id` 记录，不能伪造文书 ID。
- **final 视图**：集中审查后的固定入库清单，保存原始 query、`featured_case_ids`、有序 `case_ids`、未入选原因及审查统计。数量截断不改变案件的合格状态，超额未入选须记录原因。
- **saved 视图**：完整保存 `saveResults` 的实际响应（包括 error/missing），用于最终核对和答复。

**写入时机与规则**：
1. 每批召回后记录新候选及来源；每批 `evaluateCases` 返回后，必须先将实际返回逐项落盘，再决定下一轮补搜。完成相关性及约束审查后立即更新状态，不能只在上下文中口头确认。
2. 按返回的 `case_id` 关联评分，不按返回位置、相邻案例或仅凭案号猜测；与输入 ID 不一致时隔离核实（不把该评分算给任何候选）。同案号不同文书分开记录。返回缺失、失败、正文评分不足及约束无法确认的项保持 pending，不直接入选。
3. 多批结果累计合并，不用新一批覆盖旧记录；重复召回合并来源，不重复评分。新证据推翻旧结论时保留原记录并写明变更理由，不能静默丢弃已确认案件。评分始终使用本轮原始 query，不用补搜词替换评分问题。
4. 文件更新后读回确认 JSON 可解析、已有案件仍在；可用脚本合并并通过同目录临时文件原子替换。一个台账只由一个写入者更新。上下文压缩或恢复后先读台账，不凭记忆重建。
5. 台账记录是工作台账，不是证据替代品：不得补造工具返回或评分。写入失败先修复，不能继续检索后声称已经缓存；本地文件工具不可用时说明流程受阻。

## 工具

检索、评估和入库走**现 MCP 工具目录**（`tools/list` 为准），均输出 JSON；过程台账由 research-record 维护。台账读写和核对不计入检索调用预算。

**① countPhrase** — 短语存在性计数（数据存在性诊断）
```
countPhrase(
  phrase?: str,            # 单短语路径（向后兼容，field=None 跨全字段并集）
  field?: str,             # 默认 content
  must?: list[str],        # 多短语合取路径：AND 必含
  should?: list[str],      # OR 至少 1
  court_level?: list[str], province?: list[str], year?: list[str],  # 结构化过滤
  judgment_only?: bool     # 多短语路径默认 true；单短语路径不支持，传了会报错
)
→ 单短语: {count, phrase, field} | 多短语: {ok, count, must, should, field, filters, document_type_judgment}
```
通道缺失/失败时记「count 通道不可用」，不把其它返回条数当总数。

**② conceptSearch** — 概念短语跨字段检索
```
conceptSearch(
  must: list[str],         # 必含短语（AND 跨短语，每短语命中至少一字段）
  should?: list[str],      # 加分短语（不设 min，纯 boost）
  fields?: list[str],      # 默认 ["case_name","overview","content"]（boost 50/35/30）
  court_level?: list[str], province?: list[str], year?: list[str],
  judgment_only?: bool,    # 默认 true
  size?: int               # 默认 10
)
→ {ok, hits:[{case_id,case_code,case_name,court_level,province,year,document_type,overview}], total, must, should, fields, filters}
```
`total` 是本次返回条数（`len(hits)`），不是匹配总量。

**③ searchMilvus** — Milvus 语义召回 + 回查
```
searchMilvus(
  query: str, top_k?: int=5, use_rerank?: bool=true,
  threshold?: float=0.2,   # 诊断时传 0.0 取满 top_k 看原始相似度分布
  return_scores?: bool=false  # use_rerank=false 时附每项 score（原始相似度）
)
→ {total, case_ids:[...], sample:[{case_code, case_name, overview_snippet, rerank_score?|score?}]}
```
通道缺失/失败时记「语义通道不可用」，不拿返回 `len` 冒总数。

**④ expandTerms** — LLM 术语归一 + ES count 验证
```
expandTerms(concept: str, verify_field?: str="content")
→ {ok, concept, raw_candidates:[...], candidates:[{term,count,has_data}], verified:[...], verify_field}
```

**⑤ getCaseDetails** — 按 case_id 取文书详情（正式回复按需读取）
```
getCaseDetails(case_ids: list[str], top_k?: int=5,
               fields?: list[str], max_length?: int)
→ {cases:[{case_id,case_code,case_name,court_name,reason,overview,content,parties,casecause}], total}
```
谨慎调用：一般信任 `evaluateCases(use_content=true)` 基于正文的评分，不为扩量候选逐条重复拉取正文。仅在正式回复前，为准备具体介绍的少量案例（通常 3～5 篇）读取所需字段；显式设置 `top_k`、按需使用 `max_length`，关键理由截断时再补查。评分失败、疑似错配等候选先隔离，只有确有必要澄清时才额外查详情。**原文理由未取全不得在报告伪造引句**；`originalExcerpt` 只能逐字取自实际返回 `content`。

**⑥ evaluateCases** — LLM 多维打分（用来给候选定序；原私有 11 维未暴露，按现 `case_retrieval§3.1` 明确要素逐维核对并保存 dimension labels，不冒称原 11 维复刻）
```
evaluateCases(query: str, case_ids: list[str],
              use_content?: bool=true, max_chars?: int=6000)
→ {evaluations:[{input_id, case_id, case_code, score, relevance, reason, dims, gap, sections}],
   summary:{high_count, total_evaluated, avg_score, score_dist, dim_stats, content_used}}
```
`score` 1~5（5=典型类案，4=高度相似，3=相关，≤2 弱相关/无关），`relevance` 由 score 派生。`dims` 是各维度的 `match`/`miss`/`na`（na = Query 未对该维度提要求），`dim_stats` 按 miss 数降序，直接指出召回缺口。`case_ids` 收文书 ID 或案号；返回的 `input_id` 是原始入参，`case_id` 是实际解析出的文书 ID（未找到时为空字符串），`case_code` 是**案号**。台账使用 `case_id` 关联评分；评分失败时即使有 ID 也不代表案件合格。要读正文，比检索类工具慢，一次送 10~20 条为宜。评分是模型相关性意见，不是司法原文或相关性证明。

**⑦ saveResults** — 检索结果入库，产出 fetch_id
```
saveResults(query, case_ids)
→ {fetch_id, total, case_ids, top_case_ids, missing?, error?}
```
- `case_ids` 是 agent 验证过的真实文书 ID 列表，**顺序即展示顺序**
- 不重跑检索，直接写入数据库；入库条数 = `len(case_ids)` 中实际查得到的有效数
- 成功时 `case_ids` 是完整的实际入库文书 ID 列表，顺序与入库一致；`total == len(case_ids)`，`top_case_ids == case_ids[:5]`。失败响应的空列表不代表可以盲目重试状态不明的写库
- 实际查不到的 id 进 `missing`，不影响其余入库；未返回完整 `case_ids` 时只报实际 `total` 与 `top_case_ids`，不能拿前 5 条推断其余

**⑧ 分页卡片** — 前端卡片（原 ShowCard → research-run 返回 jobId 分页）
```
show_delivery_card(jobId=job_id, card_type="case_search", title="类案检索",
         summary="本轮检索共入库 {total} 条相关类案",
         detail={"job_id": job_id, "fetch_id": fetch_id})
```
- `card_type` 固定 `"case_search"`
- `summary` 用 `saveResults` 返回的实际 `total` 填充
- `detail` 只带 `job_id`/`fetch_id`，前端据此分页展示入库结果

## 阶段 ① 要素拆解（无工具）
拆成原子法律要素并分类：
- **过滤型**：只使用用户明确提出的地区、法院层级、时间、文书类型；不得自行加"近十年"等限制。工具未提供的过滤参数不能杜撰。
- **概念型**：拆开主体身份、标的物、行为、效力障碍、诉求。身份事实不等于原文措辞：不能因用户描述某种身份特征，就要求正文必须字面出现该特征词。
- **表达路径**：规划至少两条独立路径：一条贴近用户表达，一条从标的物实际属性、法律依据或障碍角度重构。不得让全部路径共享同一个未经验证的必含词。扩展争议对象时保留不同合同阶段或文书类型的区别，留待正文判定。

## 阶段 ② 数据存在性诊断（count 优先）
优先用 1~2 次 `countPhrase` 检查有区分度的短概念或组合，避免为每个宽泛词消耗预算。
- 单个表述 count < 5 只说明该表述稀少，不能直接宣布法律问题无数据；至少换一种独立表达或用语义召回验证。
- 宽泛词 count 大不等于核心事实有数据。存在性自评以命中的事实和裁判理由为准。
- `conceptSearch.total` 是本次返回条数（`len(hits)`），不是匹配总量。结果达到 `size` 上限时不能当作已穷尽。可用相同口径的正文 count 辅助诊断；正文计数不能冒充跨字段精确总量。

## 阶段 ③ 多策略检索（按观察自选）
- **独立路径并集**：首轮用 2~3 个不同法律角度，每路 `size=15~20`。优先选择每路新增且事实贴近的候选，同项目/同系列不要占满评分池。建立 case_id→案号→来源路径→候选状态记录。
- **证据驱动补搜**：优先从摘要与评分返回的 reason/dims/gap 提取标的物名称、法律障碍和缺失要素，发起下一轮；不能只在原词之间重组。已有详情可复用，但不为常规补搜预先批量读取正文；仅在重要歧义无法解决时针对性查详情。
- **截断与同质结果**：满额返回且同系列占多数，必须计数、换独立路径或扩容之一；优先换路径，不重复请求相同前 10 条。
- **语义通道**：先原始 query（`use_rerank=false, threshold=0.0, return_scores=true`）；只有出现新法律角度才再改写。`top_k` 控制 sample 长度，实际召回至少 200 个 ID；不能将未展示摘要的 ID 视为已审查或不存在。若需筛选较大池，可先 rerank 排优先级，再分批调用 `evaluateCases`，明确记录已评分范围；rerank 不替代相关性评分。
- **术语归一**：`expandTerms` 每次只输入一个短概念，不输入整句复杂问题。`verified=[]` 说明扩展无效，转向短词或已读正文词汇，不能据此宣布无数据。
- **字段/过滤调整**：标题噪声时限定 `fields=["content"]`；用户明确指定的层级等被语义击穿时用结构化过滤。若范围内无数据，先报告缺口，放宽后的结果单列，不冒充满足用户范围。
- **文书类型**：程序争议可用 `judgment_only=false` 诊断和补搜，输出标明裁定书。不要只因案由不同排除实质论述同一争点的文书。
- **评分与补缺口**：约第 8~10 次调用，对 10~20 个去重候选 `evaluateCases(use_content=true)`。评分后读 reason/dims/gap 和 dim_stats，至少预留一次针对最大缺口的检索；补入新候选后继续分批评分。评分是自动化筛选依据，不是可直接引用的裁判原文。
- **high_count=0 不硬凑**：`evaluateCases.summary.high_count=0` 时不要为凑满 5 条入库弱相关文书。宁可少交或标无数据，也不能用 score<3 的案例填充（score=4 为强相关，可以入库）。有 k_cap 时应凑满 k_cap 或明确写缺口再停，不要第一批 high>0 就入库。
- **结论覆盖**：效力争议分别检查无效、不支持无效、解除/履行障碍等实际出现的路径；不能将解除当成无效，也不能强凑对立观点。先相关度，再考虑法院层级与终审状态。

## 阶段 ④ 精选结果 + 自评
- 主输出：`featured_case_ids`（去重保序）+ 案号、法院、争议焦点、裁判结论及与 query 的差异；同时累计保留 `accepted_case_ids`，不要将正文篇幅限制当成入库数量限制。不同合同阶段（预约/本约）、不同裁判路径（无效/解除/有效）分别说明。
- 本阶段先按评分确定精选，正式回复前再对实际介绍或引用的少量案例调用 `getCaseDetails`，核对案号、法院、当事人和判项；不要求其余入库案例读取详情。扩量完成后再读取可避免重复。ID 错配或关键理由截断时针对性补查；未解决则隔离，不拼接引用。使用召回的文书 ID 取详情，不把评分 reason 冒充裁判原文。
- 全部入库候选须完成评分，按 score 降序，同分按事实贴合度、独立性及法院层级定序；如正文推翻评分，明确说明人工调整理由。同系列判决不冒充跨地区独立支持。
- 自评：`data_status` / `effective_strategy` / `confidence`（多策略收敛→高）/ `notes`（如"规范术语 X 替换用户原词 Y"）。
- 无数据时：输出语义最近邻 + 标 `基本无数据`，不硬凑无关结果。

## 阶段 ④补充 已验证结果扩量

完成原有探索、最大缺口处理与精选初选后，在入库前检查 `accepted_case_ids`。未达到数量目标时必须进入本阶段；已经达到目标则直接组装入库列表。

- **独立预算**：额外最多 8 次工具调用，不挤占原有约 16 次探索与回复准备预算。扩量预算主要用于召回和评分，不固定预留详情调用；并行子调用逐次计数。预算不足以完成评分时不要继续扩大候选池（已评分候选保留，未评分保持 pending）。
- **同口径扩容**：优先对已验证有效的 `conceptSearch` 路径扩大 `size`（如 20→50→100），保持 must/should/fields/过滤条件不变，只处理新增 ID。或分批审查已召回的语义候选；不是重复请求同一批头部结果。扩容返回仍满额不代表已穷尽。
- **分批审查**：每批 10～20 个尚未审查的去重候选调用 `evaluateCases(use_content=true)`，累计保留全部合格项。未展示摘要的语义 ID、向量相似度和 rerank 分数都不是已审查证据，不能直接入库。
- **评分与约束核验**：信任 `evaluateCases(use_content=true)` 的正文评分及 reason/dims/gap 作为入库筛选依据，无需逐条读取详情。结合召回元数据、明确的过滤条件与评分结果核对用户指定的地区、时间、法院层级、文书类型等约束；明确不符或无法确认满足时先隔离，不因总分高就收录。评分失败、无有效正文或已发现 ID 错配的候选也先隔离。`sections` 只是段落标签，不是可直接引用的证据；但未调用详情本身不是淘汰理由。
- **质量底线**：score>=3 只是必要条件，不是充分条件。score<3、评分失败、未审查、核心事实矛盾或违反明确约束的候选不得补入；score=3 仅作为有相关裁判论述的补充，不冒称强相关或典型类案。同系列不冒充独立裁判支持，放宽范围的近邻不混入合格列表。
- **停止扩量**：达到目标即停止主动扩量；最后一批的其他合格项可保留，但不超过本轮上限（默认 50 条，用户明确限制更少时取更少）。不足目标时，仅在可用候选与有效路径已审查完、扩量预算用尽或连续两批审查均无新增合格结果时停止，记录实际原因；不能以已有 5 条或第一批 high>0 提前结束。取消时保留已评分候选，停止原因记 `cancelled`。
- **提交前逐 ID 核对评分记录**：读取本轮 candidates 视图，每个拟入库文书 ID 须能通过返回的 `case_id` 直接关联到实际 `evaluateCases` 返回项，有成功的正文评分且 score>=3，并已排除明确约束冲突。未评分、返回缺失、映射不确定的一律补评分或剔除，不能用邻近案例分数替代，也不能为达到 30 条口头声称已验证。
- **组装结果**：精选保持在前，其余合格项按 score 降序，同分按事实贴合度、独立性及法院层级排序，按文书 ID 去重后截至本轮上限。记录审查数、合格数、拒绝/待核实数、扩量调用数与不足目标的原因。不得用未完成审查的候选填满剩余名额。

## 阶段 ⑤ 入库 + 展示

**先集中审查本地台账，再入库**：
- 读取完整 candidates 视图，复用已确认的有效评分及约束核验，不默认重新调用 LLM 评估全部案件；仅对缺失、冲突或新证据涉及的项补评/核实并回写。
- 逐项核对所有 accepted 案件的去向：入选、因数量上限未入选，或因新证据被剔除（须有理由），不得仅从最后一批或上下文记忆选取。
- 按既定排序和数量上限生成 final 视图，确认 `featured_case_ids` 是 `case_ids` 的子集且保持在前，所有入选 ID 唯一、有成功正文评分、score>=3、符合用户明确约束。
- 读回 final 视图，直接取其中原始 query 和完整 case_ids 作为入库参数，不重新手工拼接另一份清单。修改入选结果必须先更新并重新核对。

将扩量后完整的 `case_ids` 传入 `saveResults`，不是只传 `featured_case_ids`，再展示分页卡片。不重跑检索，不改用自动补齐接口。

**入库**：
```
saveResults(query, case_ids)  # 完整合格列表：精选在前，其余合格结果追加
```
- 工具接受文书 ID 和案号，优先传已核实的文书 ID，避免同案号不同文书混淆。
- 入库响应立即完整写入 saved 视图，读回并与 final 视图逐 ID、逐顺序核对；成功时要求 `total == len(case_ids)`、`top_case_ids == case_ids[:5]`，实际清单应等于计划清单去掉 missing 后的列表。额外 ID、无解释的遗漏或顺序差异必须报告，不能宣称完全一致。旧服务未返回完整 `case_ids` 时不能用前 5 条推断其余已入库，须说明无法完整核对。
- 最终答复及卡片的数量、fetch_id、已入库案件以 saved 视图为准。精选入库缺失时明确说明“已评估但未入库”，不冒充卡片中已有该文书；其他未入库近邻也单独标明。
- 入库后检查 `total`、`fetch_id` 与 `error`；`total > 0` 仅说明有结果入库，不代表覆盖充分或达到目标。
- `missing` 非空时记录有效 ID 损失，以返回 `total` 为准；不为凑数反复创建任务。失败重试仅用于明确失败且原因已修正的请求，不盲目重试状态不明的写库。

**展示**：
```
show_delivery_card(card_type="case_search", title="类案检索",
         summary="本轮检索共入库 {total} 条相关类案",
         detail={"job_id": job_id, "fetch_id": fetch_id})
```
- `total` 和 `fetch_id` 取自 `saveResults` 返回值
- 此调用后前端据 `job_id`/`fetch_id` 分页展示入库结果

## 终止条件
- 阶段①~③至少两条独立路径已探索，全部拟入库候选已有有效评分，已处理最大争点缺口或明确说明无法补足；正式回复中具体介绍/引用的案例已按需读取详情。
- 必须满足扩量停止条件，之后阶段⑤入库成功（`total > 0`、拿到 `fetch_id` 且无 error）并完成分页卡片才结束交付；零合格结果走不入库的缺口说明分支。
- 原有约 16 次探索与回复准备调用不足时，不跳过拟入库评分或用弱相关结果凑数；按扩量阶段规则使用独立预算，最终报告已证实结果和未决缺口，不能以"至少找到一篇"宣称覆盖充分。
- 记录每次调用的策略、参数、关键返回、下一步依据。复测不得把已知案号/姓名注入召回查询；已见历史结果的同会话复测应标为回归复测，不宣称盲测或整体提升。

## 预算与错误
- 工具返回 `{ok: false, error}`（`conceptSearch`/`expandTerms`/`countPhrase` 多短语路径）→ 报错并换策略或重试。
- `expandTerms` 失败 → 回退到你自己改写术语，notes 标 `expandTerms=failed`。
- `searchMilvus` 返回空 sample → 检查是否 threshold 过高，降到 0.0 重试。
- `saveResults` 返回 `{total:0, error}` → 核对失败原因，只有明确失败且原因已修正时重试；无合格 ID 时停止，不用未审查 ID 替补。
- 卡片展示失败 → 向用户报告 `fetch_id`，手动展示。
- 原有探索与回复准备约 16 次：计数 1~2 次、独立召回及证据驱动补搜 5~7 次、分批评分与评分后补搜；正式回复通常只需 1 次批量详情读取（3～5 篇），异常时再针对性补查，不设详情调用配额。另有最多 8 次独立扩量调用，主要用于召回和评分；两阶段合计最多约 24 次。并行子调用逐次计数，不以一个批次算一次。`saveResults` 和卡片展示不计入上述预算。
