---
name: legal-article-search
builtin: true
description: 智能法条检索。使用场景：(1) 根据用户 query 检索相关法律条文 (2) 支持「关键词式」（主题/罪名/行为/权利义务）与「条号式」（法律名+条号）两类查询 (3) 召回→精排→入库的分阶段可观测流程 (4) 可按时效状态（有效/已修改/已废止/尚未生效/未知）过滤 (5) 最终输出 Top_N 法条并交付分页卡片。触发关键词：法条检索、查法条、找法条、法律条文、法条搜索、某法第X条、适用法条、相关法条。
agent_created: true
---

# 智能法条检索

> **现工具目录适配（Juscite，P05-W17）**：原方法资产里的私有 MCP 后端（`factorSearchCommon` /
> `articleRetrieve` / `articleRank` / `articlePersist` / `articleGetByEsIds`）**未接入且不应假调用**，
> 本包真实入口为：
> - 法条四步交付阶段：`research_run`（workspace 法条阶段 `runFactSearchStage`），基础读面走现
>   mirror/WJBS 版本读法（`/api/juscite-legal/laws/search` + `/laws/documents`，按该版完整有序
>   articles 原序的 `contentCode` 选条），私有 BGE 精排未接时用现 mirror 确定性筛选，不声称精排已运行；
> - 外部条号回查：legal 组 A0299 `article-lookup` 工具（`statute_lookup` 同源）；未接入时只用本地
>   mirror 并如实标注，不伪造 taskId；
> - 交付卡片：research-run 返回 `jobId` 的分页交付卡片（`saveDeliveryCardPage`），正文来自实际法条
>   字段 + 来源版本，缺正文 / 未核效力分别标。
> 本节以下阶段、交付与效力规则保留原文；工具名以现 `tools/list` 为准。

## 触发条件

### 显式关键词（完整写法）
法条检索、查法条、找法条、法律条文、法条搜索、某法第X条、适用法条、相关法条

### 简化触发条件（等效写法，等同于触发上述关键词）
- 任何包含「民法典/刑法/劳动合同法/…第X条」的查询，如「民法典102条」「刑法第234条」
- 任何包含「检索」「查询」「查一下」「找一下」+ 法律相关词的查询
- 任何直接给出条号的法律查询，如「合同编第500条」「担保法第几条」

> **重要**：当用户 query 匹配上述任意条件时，必须先加载本 skill，然后按「完整工作流」执行完整的 4 步流程（召回→精排→入库→展示卡片），不可跳过任意步骤。

### 适用边界 / 何时不触发本 skill

本 skill 只在「**法条本身就是要直接端给用户看的最终交付物**」时生效——即用户的诉求就是「查 / 找 / 列出法律条文」，结果要渲染成可交互卡片。

判定标准（litmus test）：**这次检索出来的法条，是直接展示给用户的最终产物，还是喂给后续步骤的中间材料？**

- **直接端给用户看** → 属于本 skill → 走完整 4 步（召回 → 精排 → 入库 → 分页交付卡片）。
- **只是幕后素材**（用于法律咨询、文书起草、案情分析等**其他任务**的依据）→ **不**走本 skill 的完整链路，而是遵循那些业务**各自的 skill**，由它们决定调哪些工具（起草素材场景只取原文上下文：`research_run` 法条阶段 `mode=draft`，**不入库、不出卡片**）。

> 即使用户话里带「检索 / 查」等词，只要法条只是为「咨询意见 / 文书」等最终产物服务的中间依据，就应遵循当前业务自身的 skill，而非本 skill。法条阶段与外部 lookup 是原子能力，「该走哪几步、是否入库出卡片」始终由当前驱动的 skill 决定。

## 快速开始

本 skill 指引你使用现法条阶段（`research_run` 法条阶段 / `runFactSearchStage`）完成一次完整法条检索；外部条号回查经 legal 组 `article-lookup`（未接时只用本地 mirror 并标注），不发私有后端请求。

流程是**线性的三步主链**（召回 → 精排 → 入库），入库后**必须展示分页交付卡片**；外加一个随时回查的辅助入口（按 WJBS / contentCode 取完整条文）。

```python
# 示例：完整检索流程（工具名以现 tools/list 为准）
r1 = research_run({"query": "合同诈骗的构成要件", "stage": "fact_search", "state": "有效", "num": 100})
# → 返回 jobId、candidates、ranked（全序 sourceID=wjbs#contentCode）、ids（实际落库）、missing、topN 分开存
job_id = r1["jobId"]

r2 = research_run({"resume_job": job_id, "top_N": 5})   # 精排/展示介绍 5 条（不把 5 当全库）

r3 = research_run({"resume_job": job_id, "stage": "persist"})
# → 实际落库全序 ids + missing 落研究记录与 jobId 分页交付卡片；仅成功落库才置 SUCCEEDED

# ⚠️ 强制：入库后立即展示分页交付卡片（数据来自 research_run 返回的 jobId）
show_delivery_card(jobId=job_id)   # detail.jobId 是前端拉取分页卡片、渲染交互卡片的唯一凭据
```

## 核心概念

- **`sourceID`（单条法条句柄）**：稳定标识为 `{wjbs}#{contentCode}`（WJBS 法律版本 + 该版原序 `contentCode`），唯一定位**单条法条**。各阶段之间用 sourceID 串联；`wjbs` / 法律标题是法律级别，粒度太粗，不能当单条句柄。新增子条（如第 n 条之一）按 contentCode 稳定键定位，不跨版按显示数字拼。
- **`jobId`（阶段状态句柄）**：法条阶段按 `jobId` 在研究记录（research-record）暂存候选、精排全序与实际落库 ID/missing/topN（分开存），所以后续阶段只传 `jobId` 即可拿到上一阶段全量数据，无需在工具间搬运正文。落库成功后分页交付卡片按 `jobId` 原子保存；前端凭 `jobId` 分页渲染卡片。
- **`mode`（召回模式，确定性解析）**：`fuzzy`（关键词式）/ `exact`（法律名+单条号）/ `intent`（条号式：多条号/区间/前后 N 条）；起草素材为 `draft`（只返原文上下文）。条号式先锁**唯一法律版本**（wjbs / version / asOf / 时效），同名多版本未锁定时返回待选版本，不在多版之间拼条。

## 工具清单（真实入口对应）

### 1. 法条召回（原 articleRetrieve → 现 mirror/WJBS 确定性检索）
**输入**:
- `query`（必填，中文检索语句，全空白/空字符串报错）
- `state`（可选，时效过滤，默认 `null` 不限定，取值见「决策规则」；缺日期不装现行有效）
- `num`（可选，召回/入库最大条数，默认 `100`，必须 `>= 1`）

**输出**:
- `candidates`：召回到的候选 sourceID 列表（真实版本 + contentCode）
- `{jobId, total, mode, notes}`；**来源版本、行序与 contentCode 均来自本地 mirror 实际字段，不编造**

**何时调用**: 检索流程的第一步，只做召回（不精排），拿到 `jobId` 与候选 sourceID。

### 2. 法条排序（原 articleRank → 现确定性筛选/排序）
**输入**:
- `jobId`（必填，召回阶段返回的 jobId）
- `top_N`（可选，直接返回用于展示/总结的条数，默认 `5`，必须 `>= 1`）

**输出**:
- 前 `top_N` 条命中的投影 `{sourceID, lawTitle, contentCode, content, effectivity}`
- `ranked`：精排后**全量有序** sourceID 列表，传给入库阶段；`total` 为精排后全量条数
  - 私有 BGE rerank 未接入时用现 mirror 确定性筛选（原序/相关度权重），**不声称精排模型已运行**

**何时调用**: 召回之后，对候选做确定性排序（条号 `intent` 模式按该版原序取范围/邻接），得到展示用 Top_N 与全量有序列表。

### 3. 法条入库（原 articlePersist → 现 research-record 落库，强制末步）
**输入**:
- `jobId`（必填）
- `ids`（可选，显式指定入库 sourceID 顺序/子集，一般传全量有序 `ranked`；缺省时沿用已有顺序；缺失项进 `missing` 如实记录）

**输出**:
- 入库摘要（如 `已入库 18 条法条，missing 2，jobId=...`）
- `{jobId, status, total, missing, topN}`；`status=SUCCEEDED` 仅当实际落库与研究记录写入成功；工具失败/缓存失联/记录写失败不推进 SUCCEEDED

**何时调用**: 检索流程的最后一步，把排好序的全量法条按 `jobId` 落库并分页保存交付卡片。**每次检索（除起草素材）都必须入库**，入库后立即展示分页交付卡片。

### 4. 按 WJBS/contentCode 取完整条文（原 articleGetByEsIds → 现条文回查）
**输入**:
- `sourceIds` / `wjbs` + `codes`（必填，sourceID 列表或 WJBS+条号列表，非空）

**输出**:
- 命中法条的 JSON 数组，字段为镜像实际字段：`wjbs, title, status/statusLabel, documentNumber, publicationDate, effectiveDate, contentCode, content, sourceUrl` 等

**何时调用**: 任意阶段拿到 sourceID 后，需要回查某些法条的**完整字段**（如时效状态、发布/实施时间）时调用。命中不到的 sourceID 静默跳过并计入 missing，不补造。

## 完整工作流

```python
# === 第 1 步：召回 ===
# state / num 仅在对话里有涉及时从用户输入解析后传入；没提到就不传，走默认值
# （state 默认 null 检索所有状态，num 默认 100）。
retrieve_args = {"query": user_query, "stage": "fact_search"}
if user_specified_state:                       # 对话提到时效诉求时，见「决策规则」
    retrieve_args["state"] = user_specified_state
if user_specified_num:                         # 对话提到数量诉求时，见「决策规则」
    retrieve_args["num"] = user_specified_num
r1 = research_run(retrieve_args)
job_id = r1["jobId"]
total_recall = r1["total"]

# 召回为空：直接走分页卡片兜底，提示无结果（未索引/待核不等于不存在）
if total_recall == 0:
    show_delivery_card(jobId=job_id, summary="本次检索未找到相关法条")
    # 同时向用户说明未命中
else:
    # === 第 2 步：排序（取 Top_N 用于展示）===
    r2 = research_run({"resume_job": job_id, "top_N": 5})
    top_items = r2["topN"]                               # [{sourceID, lawTitle, contentCode, content}, ...]
    ranked_ids = r2["ranked"]                            # 全量有序 sourceID

    # === 第 3 步：入库（强制；起草素材 mode=draft 跳过入库与卡片）===
    r3 = research_run({"resume_job": job_id, "stage": "persist", "ids": ranked_ids})
    persisted_total = r3["total"]
    missing = r3["missing"]

    # === 第 4 步：展示分页交付卡片（强制）===
    show_delivery_card(jobId=job_id,
        summary=f"本次检索共入库 {persisted_total} 条相关法条（缺 {len(missing)} 条）")

    # === 第 5 步：向用户输出 Top_N（见「输出格式规范」）===
    # 用 top_items 渲染表格 + 法条正文原文
    # 如需时效状态/发布实施时间等完整字段，可对 ranked_ids[:top_N] 回查完整条文
```

## 输出格式规范

检索完成后，按以下顺序向用户展示结果。

### 1. Top_N 表格（按相关度/原序排序）

```
| 排名 | 法律名称 | 条号 | 内容摘要 |
|------|----------|------|----------|
| 1 | 中华人民共和国刑法 | 第二百二十四条 | ... |
| 2 | ... | ... | ... |
```

- 数据来自排序阶段的 `topN`（`lawTitle` / `contentCode` / `content`）
- 「内容摘要」每条 100 字以内
- 如需展示「时效状态、发布时间、实施时间」等字段，对 `ranked[:top_N]` 回查完整条文取完整字段后再补列

### 2. 法条正文原文（强制）

**【强制要求】Top_N 命中法条的 `content` 原文必须完整输出，不能只给摘要。**

**【严禁编造】法律名称、条号、条文正文一律照抄实际返回字段（`lawTitle` / `contentCode` / `content` / `wjbs`），严禁用模型自身知识补全、改写、推测或「凭印象」生成；工具没返回的法条不得出现在回复里。**

```
### 法条正文

**【1】中华人民共和国刑法 第二百二十四条**
> [content 原文]

**【2】……**
> [content 原文]
```

### 3. 分页交付卡片（强制）

**调用入库阶段完成落库后，必须立即展示分页交付卡片，不可跳过。** `jobId` 是前端拉取已存全量、渲染可交互分页卡片的唯一凭据；卡片只分页显示**已存 ID**，候选数与正文介绍 Top_N 数分开显示，不把 5 当全库、不把候选 20 当已存。

```json
{
  "card_type": "fact_search",
  "title": "法条检索完成",
  "summary": "本次检索共入库 {total} 条相关法条（缺 {missing} 条）",
  "detail": { "job_id": "<入库返回的 jobId>" }
}
```

- `summary` 的数量来自入库阶段实际 `total`（不是召回总数）
- `detail.job_id` 来自法条阶段返回的 `jobId`
- 即使召回为空（无结果），仍需展示卡片，`summary` 改为 `"本次检索未找到相关法条"`
- 调用顺序：先入库，再展示卡片，两者紧邻

## 决策规则

### query 怎么写（两类写法，无需手动选 mode）

- **关键词式**：主题 / 罪名 / 行为 / 权利义务描述，如「合同诈骗的构成要件」「居住权如何设立」。
- **条号式**：法律名 + 条号及其变体，如「民法典第一千零二十三条」「刑法第二百六十六条到第二百七十条」「治安管理处罚法最后三条」。

> 条号式尽量保留「法律名 + 条号」原貌；解析器自动判定 `exact` / `intent`。

### 何时设置 `state`（时效过滤）

仅当用户**明确**表达时效诉求时才传 `state`，否则省略（默认 `null` 检索所有状态）：

| 取值 | 含义 |
|------|------|
| `"有效"` | 仅现行有效的法条 |
| `"已修改"` | 仅已被修改的版本 |
| `"已废止"` | 仅已废止的版本 |
| `"尚未生效"` | 仅尚未生效的版本 |
| `"未知"` | 时效字段缺失或字面值为「未知」的法条 |
| `null`（默认） | 不限定时效，检索所有状态 |

- 用户说「现行有效的」「目前还有效吗」→ `state="有效"`（询问式「第8条是否现行有效」只查该条状态、不作过滤）
- 用户说「被废止的」「失效的」→ `state="已废止"`
- 没提时效 → 不传 `state`
- **缺日期不装现行有效**：未给适用日期（asOf）时不认定「现行有效」，效力按来源字段标 `未知` 并标未核

### num / top_N 怎么设

**`state` 与 `num` 都遵循「对话提到才解析传入，没提到就不传、用默认值」的原则。** 不要凭空臆造或强行设置。

- `num`（召回/入库上限）默认 `100`。**仅当对话中用户对数量有明确表达时**才从对话解析后传入：
  - 「全量」「尽可能多」「越多越好」→ 调大（如 `num=500`）
  - 「少量」「给我几条就行」「最多 N 条」→ 按用户数量设置（如 `num=20`）
  - 用户没提数量 → **不传 `num`**，用默认 100
- `top_N`（直接展示条数）默认 `5`；用户指定「前 10 条」则设 `top_N=10`，没提就用默认 5。

> 同理，`state` 也是仅当对话中用户对时效性有明确诉求时才解析传入（见上一节），否则不传。

## 示例场景

### 场景 1：关键词式检索

```python
query = "合同诈骗的构成要件"

# 对话未提时效 / 数量，state、num 都不传，走默认（state=null，num=100）
r1 = research_run({"query": query, "stage": "fact_search"})
# → mode="fuzzy"
job_id = r1["jobId"]

r2 = research_run({"resume_job": job_id, "top_N": 5})
ranked = r2["ranked"]

r3 = research_run({"resume_job": job_id, "stage": "persist", "ids": ranked})

show_delivery_card(jobId=job_id,
    summary=f"本次检索共入库 {r3['total']} 条相关法条")
# 再输出 Top5 表格 + 法条正文原文
```

### 场景 2：条号式 + 时效过滤

```python
# 用户原话：「民法典第一千零二十三条，要现行有效的，最多给我 20 条」
query = "民法典第一千零二十三条"

# 对话明确提到「现行有效」「最多 20 条」→ 解析出 state、num 一并传入
r1 = research_run({"query": query, "stage": "fact_search", "state": "有效", "num": 20})
# → mode="exact" 或 "intent"
job_id = r1["jobId"]

r2 = research_run({"resume_job": job_id, "top_N": 5})
ranked = r2["ranked"]

r3 = research_run({"resume_job": job_id, "stage": "persist", "ids": ranked})
show_delivery_card(jobId=job_id,
    summary=f"本次检索共入库 {r3['total']} 条相关法条")
```

### 场景 3：回查完整字段（含时效状态/时间）

```python
# 已有一批 sourceID（来自排序阶段的 ranked，或卡片交互回传）
details = research_run({"stage": "fact_get", "sourceIds": ranked[:5]})
# details 每条含 wjbs/contentCode/status/statusLabel/publicationDate/effectiveDate 等实际字段
```

## 注意事项

1. **入库 + 展示是强制末步**：每次检索都必须入库（`stage=persist`）并紧接着展示分页交付卡片（`card_type="fact_search"`，`detail.job_id` 传 `jobId`）。无结果时也要展示卡片。起草素材场景（`mode=draft`）只取原文上下文，不入库不出卡片。
2. **job_id 的使用**：`jobId` 是贯穿四个阶段与前端卡片的唯一凭据，必须透传给分页卡片，否则用户在聊天界面看不到可交互卡片。
3. **不要手动选 mode / 不要做迭代回路**：召回模式由意图解析确定性判定；本流程为线性单轮（召回→排序→入库），无评估/改写迭代工具。如对结果不满意，可微调 `query` 重新从召回走一遍（新 `jobId`）。
4. **state / num 按需解析**：两者都只在对话中用户有明确表达时，才从对话解析后传入；没提到就**不传**，分别走默认（`state=null` 检索所有状态、`num=100`）。不要凭空臆造取值。
5. **正文原文必须完整输出**：表格里的「内容摘要」≤100 字，但下方「法条正文」必须给出每条 Top_N 命中的完整 `content` 原文。
6. **完整字段按需取**：排序阶段精简投影只含 `{sourceID, lawTitle, contentCode, content}`；需要时效状态、发布/实施时间等字段时，回查完整条文。
7. **错误处理**：工具级失败/缓存失联/研究记录写入失败时不推进 `SUCCEEDED`；向用户说明失败原因，不继续声称已入库。外部 lookup 不可用时回本地 mirror 并具名标注，不假调用。
8. **严禁编造法条**：法律名称、条号、条文正文、时效状态等**一切事实，只能取自真实返回的数据**，**严禁**用模型自身知识补充、改写、推测或「凭印象」生成；工具未返回的法条不得出现在回复中。检索无结果时如实告知用户，**不得**自行「补」一条凑数。
