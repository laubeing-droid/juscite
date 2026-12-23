---
name: legal-doc-from-evidence
builtin: true
description: 从证据材料（聊天记录截图、转账流水、聊天记录文件）提取关键事实，根据案由、代理方与案情判断文书类型并生成法律文书。用户明确指定只要某一种文书时，仅生成并交付该种文书，不得自动补齐证据清单、起诉状、答辩状或法律意见书等其他文书；只有用户未限定文书范围，或明确要求自动判断并准备完整诉讼材料时，才按默认组合处理：代理原告为民事起诉状+证据清单+法律意见书，代理被告为答辩状+证据清单+法律意见书。根据判决书（裁判文书）生成专家法律意见书。指定目录有用户提供的 .docx 模板时走 XML 精准替换、完整保留页眉（logo）、页脚（页码）、字体等所有格式资源；指定目录没有任何 .docx 模板时，改为取现模板库（Juscite docs 用户模板与同案由内置模板，不依赖任何外部对象存储）中的模板正文以其为骨架新建起草。商标侵权民事诉讼仍适用本 Skill；商标申请、异议、无效、撤三、复审等行政程序文书：原专有 skill 未吸收，此类任务不适用本 Skill。触发关键词：根据证据材料生成文书、生成授权委托书、根据材料写起诉状、根据案由代理方与案情自动判断文书类型并生成、生成专家法律意见书。
agent_created: true
license: Proprietary
---

# 证据材料生成法律文书

## 与其他 skill 的关系

- `legal-doc-from-evidence` **专用于**：证据整理（现 docs/workspace 材料索引与 A0795 事实锚点）→ 事实提取 → **文书类型判定** → 模板填充 → 生成法律文书
- 证据解析依赖=**现材料索引与事实锚点面**：材料 FID/revision/页码/正文块（OCR 块索引与 FTS 检索）负责扫描证据、逐个解析、结合案情判断有效证据，并产出结构化证据清单
- 底层工具依赖=**现原件编辑链**：正文修改沿现 OnlyOffice/native 修订方案（严格同 documentId/baseRevision），DOCX 打包走现 docx_worker；原 header/media/rels 不经纯文本重建丢失
- **无本地模板时的模板正文来源=现模板库**：指定目录没有任何 `.docx` 模板时，取现模板库（用户模板与同案由内置模板）的模板纯文本 `template_text`（详见「模板来源判定 · 路径 B」）；只取 `template_text`，**不弹选择题**；不依赖任何外部对象存储
- 商标申请、驳回复审、异议、无效宣告、撤三、复审答辩、质证等行政申请与授权确权文书：原专有 skill 未吸收，此类任务不适用本 Skill；普通商标侵权民事诉讼仍由本 Skill 处理
- 当用户需要**从证据材料生成法律文书**时，使用 `legal-doc-from-evidence`

## 交付范围优先级（强制）

1. **用户明确指定的文书和数量优先于默认组合。** 用户说“写一份起诉状”“只生成法律意见书”“根据这些材料写答辩状”时，最终交付范围只包含其点名的文书；不得以“代理原告通常需要三件套”或“代理被告通常需要三件套”为由追加文书。
2. **证据清单是案件事实来源，不当然成为交付物。** 单份文书任务仍可先使用 现材料索引与事实锚点面 扫描、解析和核验证据；但用户未要求在最终结果中交付证据清单时，不得将其展示为最终成果、不得为其调用 `交付卡（现交付登记）`，也不得在摘要中宣称同时交付了证据清单。
3. **默认组合只用于范围未明确的任务。** 仅当用户未指定具体文书，或明确表达“自动判断文书类型”“准备完整诉讼材料”“按代理方生成整套文书”等意图时，才进入 Step 1.5 的默认组合判断。
4. **已经明确的单份文书不可被“策略优化”扩项。** 法律意见书可以提示是否存在补强证据或诉讼配套文书的需要，但没有新的明确请求时，不得实际生成或展示这些附加文书。

例如：

- “根据这些证据帮我写一份民事起诉状” → 只交付《民事起诉状》。
- “根据这些材料出一份法律意见书” → 只交付相应版本《法律意见书》。
- “根据证据判断该准备哪些材料，并生成完整诉讼文书” → 才可按原告/被告身份套用默认组合。

## 引号使用规范

- 中文正文、证据名称、证明内容和备注中的双引号统一使用中文全角引号 `“……”`。
- 双引号内部的嵌套引用使用中文单引号 `‘……’`。
- 英文、代码、接口参数、商标或产品的原始英文名称，以及证据原文中的英文引号 `"..."` 必须保留，不得机械替换。
- 录入证据原文时以原文为准；只有新增或改写的中文说明才执行本规范。

---

## 完整流程

```
Step 1: 调用 现材料索引与事实锚点面 整理证据
    → 证据清单文档（output/证据目录.docx）+ 结构化案情要素
    ↓
Step 1.5: 交付范围判定
    ├─ 用户已明确指定单份文书 → 仅该份；证据清单仅作内部事实来源
    └─ 用户未限定范围 → 根据代理方身份确定默认组合
         ├─ 代理原告 → 民事起诉状 + 证据清单 + 法律意见书
         └─ 代理被告 → 答辩状 + 证据清单 + 法律意见书
    ↓
Step 2: 事实梳理 + 模板来源判定
    ├─ 路径 A（指定目录有用户提供的 .docx 模板）
    │     模板分析 → XML精准替换 → split(含sectPr修复) → 打包(复用docx) → 验证 → 交付卡（现交付登记）
    │     （完整保留页眉 logo / 页脚页码 / 字体等所有格式资源）
    └─ 路径 B（指定目录无任何 .docx 模板）
          从现模板库选取同案由模板并取模板正文（不弹选择题）→ 以 template_text 为骨架新建起草
          → 保存 output/ → 验证 → 交付卡（现交付登记）
          （template_text 为纯文本正文，无排版/无 logo 页眉页脚，按法律文书规范重新排版）
    ↓
Step 3: 逐份生成文书（按 Step 1.5 确定的交付清单，逐份走路径 A 或路径 B）
    ├─ 证据清单 → 仅在用户要求时作为交付物 交付卡（现交付登记）
    ├─ 民事起诉状 / 答辩状 → 按路径 A 或 B 生成
    └─ 法律意见书 → 按路径 A 或 B 生成
    ↓
Step 4: 验证 + 清理 + 交付卡（现交付登记）（每份文书一张卡片）
```

> **路径判定见 Step 2 之后的「模板来源判定」节。** 下方 **路径 A 的 Step 2A ~ Step 5A** 属于路径 A（本地已有模板、XML 精准替换）；**路径 B 的 Step 2B ~ Step 3B** 属于路径 B（无本地模板、从现模板库取 `template_text` 新建起草）。两条路径在 **Step 6（验证）** 和 **Step 7（清理 + 交付卡（现交付登记））** 汇合。

---

## Step 1：整理证据材料（调用 现材料索引与事实锚点面 skill）

### 1.1 调用 现材料索引与事实锚点面

调用 skill 现材料索引与事实锚点面 完成证据扫描、解析、有效性和证明内容判断（其内部流程为：了解案情 → 扫描图片 → 逐个解析 → 结合案情判断有效证据 → 生成证据清单 Word 文档）。若用户只要求单份起诉状、答辩状或法律意见书，只将证据清单及其结构数据作为内部事实来源，**不执行其面向最终交付的展示和 交付卡（现交付登记） 步骤**；如该依赖默认生成了证据目录文件，也不得将其列为本次交付物。

### 1.2 获取整理结果

现材料索引与事实锚点面 执行完成后，可得到以下用于后续文书生成的产物：

- **证据清单文档**：`output/证据目录.docx`（含标题、5 列证据表格、原图附件）
- **结构化证据信息**：每条证据的「证据名称 / 证据内容 / 页码 / 备注」
- **案情要素**（由该 skill 阶段 1 向用户确认得到）：原告名称、被告名称、案由、本方身份、核心诉求、大致经过

### 1.3 汇总为文书事实（供后续填充模板）

基于 现材料索引与事实锚点面 返回的案情要素与证据清单，整理出结构化摘要，作为后续模板填充的事实来源：

```
原告：李四（男，汉族，住浙江省桐乡市，身份证：330483...）
被告：余*（微信号 fei10252***，电话 18823349***）
案由：民间借贷纠纷
原始借款：100,000元，分24期，每期4,846.90元
违约情况：多次逾期，尚欠本金+利息约96,938元
证据：见 现材料索引与事实锚点面 生成的证据清单（output/证据目录.docx）
```

---

## Step 1.5：交付范围与文书类型判定（必须先做！）

> **本步骤是 现材料索引与事实锚点面 完成后、进入文书生成前的必经步骤。** 首先检查用户原始请求是否明确指定了文书类型和数量：若用户明确只要一份起诉状、答辩状、法律意见书或其他特定文书，交付清单就是该份文书，不得按默认组合扩项。只有用户未限定范围时，才根据案情要素中的「案件性质」（诉讼 / 非诉）与「本方身份」两个字段套用 1.5.1 的默认清单。案件性质由 Step 1 的 现材料索引与事实锚点面 阶段 3.1 取得；若该字段缺失，先判断一次：已有/拟提起诉讼、仲裁 → 诉讼；合规、公司治理、合同审核等非争议解决事项 → 非诉，判断不出时用用户输入门二选一确认，不得默认按诉讼处理。

### 1.5.1 默认组合判定规则（仅在用户未限定交付范围时使用）

| 案件性质 | 本方身份 | 生成文书清单 | 说明 |
|----------|---------|-------------|------|
| 诉讼 | **代理原告** | ① 民事起诉状 ② 证据清单 ③ 法律意见书（诉讼用） | 证据清单已由 Step 1 生成，无需重新生成 |
| 诉讼 | **代理被告** | ① 民事答辩状 ② 证据清单 ③ 法律意见书（诉讼用） | 证据清单已由 Step 1 生成，无需重新生成 |
| 非诉 | 委托方 | ① 证据清单 ② 法律意见书（非诉用） | 非诉不出具起诉状/答辩状 |
| 判决书场景 | —— | ① 专家法律意见书 | 输入是已生效判决书/裁判文书时走此路 |

### 1.5.2 各文书的内容来源

| 文书 | 内容来源 | 格式规范（唯一排版依据） |
|------|---------|---------|
| **证据清单** | Step 1 的 现材料索引与事实锚点面 产出，**无需重新生成** | 已由 现材料索引与事实锚点面 按规范生成 |
| **民事起诉状** | Step 1.3 的文书事实 + 证据引用 | `references/民事起诉状格式规范.md` |
| **民事答辩状** | Step 1.3 的文书事实 + 答辩理由 + 证据引用 | `references/民事答辩状格式规范.md` |
| **法律意见书（诉讼用）** | Step 1.3 的文书事实 + 法律分析 + 诉讼策略建议 | `references/法律意见书（诉讼用）格式规范.md` |
| **法律意见书（非诉用）** | Step 1.3 的文书事实 + 法律分析 + 论证意见 | `references/法律意见书（非诉用）格式规范.md` |
| **专家法律意见书** | 判决书/裁判文书 + 专家观点 | `references/知识产权专家法律意见书格式规范.md` |

### 1.5.3 证据清单的 交付卡（现交付登记）（仅限用户要求交付证据清单时）

证据清单已在 Step 1 由 现材料索引与事实锚点面 生成。**仅当用户明确要求交付证据清单，或明确要求完整诉讼文书组合时**，此处为其调用一次 交付卡（现交付登记）；如果用户只要求起诉状、答辩状或法律意见书，证据整理结果只作为后续文书的事实来源，不展示、不列为交付物、不调用 交付卡（现交付登记）。

```python
交付卡（现交付登记）(
    card_type="written_records",
    title="证据清单已生成",
    summary=f"点击查看证据清单全文，共{evidence_count}条证据",
    detail={path: "output/证据目录.docx"}
)
```

### 1.5.4 判定输出

判定完成后，得到一个**待生成文书列表**，供 Step 2 ~ Step 7 逐份处理：

```python
# 用户明确只要一份文书：仅生成用户点名的文书，不追加任何默认文书
documents_to_generate = [
    {"type": "<用户明确指定的文书>", "template_ref": "<该文书对应格式规范>"},
]

# 以下默认组合仅在用户未限定交付范围时使用
# 代理原告
# 诉讼 · 代理原告
documents_to_generate = [
    {"type": "民事起诉状", "template_ref": "民事起诉状格式规范.md"},
    {"type": "法律意见书（诉讼用）", "template_ref": "法律意见书（诉讼用）格式规范.md"},
]
# 诉讼 · 代理被告
documents_to_generate = [
    {"type": "民事答辩状", "template_ref": "民事答辩状格式规范.md"},
    {"type": "法律意见书（诉讼用）", "template_ref": "法律意见书（诉讼用）格式规范.md"},
]
# 非诉
documents_to_generate = [
    {"type": "法律意见书（非诉用）", "template_ref": "法律意见书（非诉用）格式规范.md"},
]
# 判决书场景
documents_to_generate = [
    {"type": "专家法律意见书", "template_ref": "知识产权专家法律意见书格式规范.md"},
]
# 证据清单由 Step 1 生成；仅当用户要求交付证据清单时才调用 交付卡（现交付登记）
```

---

## Step 2：模板来源判定 + 事实梳理

整理完证据、判定完文书类型后，**对 Step 1.5 确定的每份文书**，分别判定模板从哪来，再决定走哪条生成路径：

```
指定目录下是否存在与该文书类型对应的 .docx 模板？
   ├─ 有  → 路径 A：用该本地模板做 XML 精准替换（Step 2A ~ Step 5A），完整保留页眉 logo / 页脚 / 字体
   └─ 没有 → 路径 B：从现模板库取模板正文 template_text，以其为骨架新建起草
```

- **判定依据**：扫描本次任务的工作目录里有没有与目标文书类型对应的 `.docx` 模板文件。**只要有一份用户提供的** `.docx` **就走路径 A**；**一份都没有才走路径 B**。
- **多文书场景**：不同文书可能走不同路径。例如目录里只有「民事起诉状模板.docx」但没有「法律意见书模板.docx」，则起诉状走路径 A、法律意见书走路径 B。**逐份判定、逐份生成**。
- 两条路径**证据整理（Step 1）和文书类型判定（Step 1.5）完全一致**，只是"模板正文/格式的来源"不同。

---

## 路径 B：无本地模板 → 从现模板库取模板正文

> **对 Step 1.5 确定的每份文书，如果没有对应的本地 .docx 模板，就走本路径。** 逐份从现模板库取模板正文 `template_text`，然后以 `template_text` 为骨架新建起草。

本路径从现模板库（用户模板与同案由内置模板）选取模板并读模板正文，不弹选择题；不依赖任何外部对象存储。

### B-1. 从现模板库选取同案由模板 —— 拿模板记录

```text
入参：
{
  "user_query": "<针对该文书的诉求，如「根据这些证据帮我写一份民事起诉状」或「根据这些证据帮我写一份答辩状」或「根据这些证据帮我写一份法律意见书」>",
  "history_data": [
    {"role":"user","content":"<用户原始诉求，与 user_query 一致>"},
    {"role":"user","content":"<可选：Step 1 得到的案情要素摘要，帮助更准地选模板>"}
  ]
}
出参：模板记录（模板 ID/版本定位符），不是模板正文
```

- 模板记录是**内部定位信息，不是模板正文**，仅供内部传给下一步，**严禁朗读给用户**。

### B-2. 读模板正文 —— 只取 `template_text`

```text
入参：
{
  "user_query": "<与 B-1 一致>",
  "history_data": [ ...与 B-1 一致... ],
  "template_ref": "<B-1 返回的模板记录（模板 ID/版本）>"
}
出参（JSON，本 skill 只用其中的 template_text）：
{
  "need_question": true/false,     // ← 本路径一律忽略
  "questions": [...],              // ← 本路径一律忽略，不弹窗
  "raw_questions": [...],          // ← 本路径一律忽略
  "template_text": "<模板纯文本正文，≤12000字，可能截断>"   // ← 只用这个
}
```

- 🔴 **本 skill 明确不出题、不弹窗**：无论模板正文读取返回的 `need_question` 是 true 还是 false，都**不调用户输入门、不弹任何选择题**，直接**只取** `template_text` 交给后续起草。缺失的具体字段不靠弹窗补，而是由 Step 1 的证据事实填充、仍缺的用**真实下划线占位**（Ctrl+U 作用在空格上，不是 `_` 字符）。
- ⚠️ `template_text` **只有文字、没有排版格式**（无字体/字号/表格、无页眉 logo、无页脚页码）。因此路径 B 是"按法律文书规范**重新排版的新文书**"，**无法保留 logo/页眉/页脚**。若用户明确要保留 logo 等格式资源，请其提供本地 `.docx` 模板改走路径 A。

### B-3. 以 `template_text` 为骨架新建起草

把 `template_text` 当作**语义骨架 + 写作参考**，结合 Step 1 的案情要素与证据事实，用现 docs 文书生成链（docx_worker from-markdown/原件编辑）生成新文书：

1. **填充事实**：原告 / 被告 / 案由 / 诉讼请求 / 事实与理由 / 证据引用（引用 `output/证据目录.docx` 中的证据）等，按 `template_text` 的结构逐段落地。**⚠️ 必须显式引用证据中提取到的所有关键数据**（金额、日期、凭证号、身份证号、合同编号、利率等），不得只写公式不写结果数字、不得遗漏已提取的具体数据。证据解析拿到的数据是文书事实的唯一来源，不编造、不省略。
2. **仍缺字段用真实下划线占位**（短字段约 16 个空格、长字段约 32 个，靠 `<w:u w:val="single"/>`/`underline` 画线，不用 `_` 字符）。
3. **排版规范**：**一律以 `references/` 下对应文书的规范为准**——民事起诉状、民事答辩状、法律意见书（诉讼用 / 非诉用）、专家法律意见书各自规定了纸张、页边距、字体、字号、加粗与行距（例如法律意见书为仿宋 16pt、页边距上 2.19cm / 下 2.02cm / 左右 3.17cm、一级标题居中加粗，与起诉状的宋体小四口径不同）。只在 `references/` 确实没有对应文书规范时，才回退到本条通用兜底：主标题居中、章节编号连续、正文宋体 12pt、首行缩进 2 字符、行距 1.5。
4. **直接复用** `template_text`**，不落地再读回**：拿到就在生成上下文里当参考，**不要**先写成 `.txt`/`.docx` 再读回，**不要**因某步读到空就放弃参考改成凭空生成。

### B-4. 各文书的特有内容指引

#### B-4a. 民事起诉状（代理原告时生成）

按 `references/民事起诉状格式规范.md` 的八段式骨架生成：
1. 标题：`民事起诉状`
2. 当事人信息（原告 / 被告，按自然人与法人分别填写）
3. 案由
4. 诉讼请求（分条列明，含诉讼费用负担）
5. 事实与理由（按时间线陈述 + 援引法律条文）
6. 致送法院
7. 具状人及日期
8. AI 免责声明（文末）

#### B-4b. 答辩状（代理被告时生成）

按 `references/民事答辩状格式规范.md` 的七段式骨架生成：
1. 标题：`民事答辩状`
2. 当事人基本信息（答辩人 / 被答辩人；法人另列法定代表人）
3. 案由与答辩引言
4. 总体答辩意见（概括性总领答辩主张）
5. 分点答辩理由（以"一、""二、""三、"分点展开具体反驳与事实理由）
6. 结论（以"综上所述"收束，提出具体答辩请求）
7. 结尾敬语与落款（"此致 / ×××人民法院" + 答辩人 + 日期）
8. AI 免责声明（文末）

**答辩状内容要点**：
- 针对原告的每一项诉讼请求逐项答辩
- 援引证据清单中的证据编号和证明内容
- 引用相关法律条文支持答辩理由
- 如有反诉请求，在答辩状中注明或另行提起

#### B-4c. 法律意见书（诉讼用 / 非诉用）

**先定版本**：涉及诉讼/争议解决 → `references/法律意见书（诉讼用）格式规范.md`；非诉事务（合规、公司治理、合同审核等）→ `references/法律意见书（非诉用）格式规范.md`。两份规范排版口径一致，结构同为 0~9 模块，差异在模块名称与措辞。

按规范里的 **0 ~ 9 模块顺序**生成（这是唯一骨架，**不要再按"八区块 / 律师声明 5 条"生成**）：

| 顺序 | 写入文书的区块 | 必选 | 要点 |
|---|---|---|---|
| 0 | 封面：事务所名称 / 「关于{事项}的」/「法律意见书」/ 年 月 | 必选 | 居中；封面只写年月，不写日 |
| 1 | 内页完整标题：`{事务所名称}关于{事项}的` + `法律意见书` | 必选 | 与封面、签署页全称一致 |
| 2 | 致送对象：`致：{委托人名称}` | 必选 | 顶格、加粗 |
| 3 | 出具依据与查阅文件引言（固定句式 + 查阅文件 1. 2. 3.） | 必选 | 法条名称须真实；未提供的文件禁止编造 |
| 4 | 一、释义（三列表格：简称｜指｜全称） | 必选 | 正文用到的简称必须全部入表 |
| 5 | 二、声明（**六条**固定原文） | 必选 | ⚠️ 是六条，不是旧版的 5 条，不得改写；非诉用仅替换第（六）条中的公司名称 |
| 6 | 三、基本法律事实：（一）事实依据（二）核查验证过程（三）必要资料和文件 | 必选 | 缺核查材料时写「待用户补充相关资料」，并对结论设限定条件 |
| 7 | 四、法律分析（按争议焦点分（一）（二）…） | 必选 | 分析、事实、结论三者相互对应 |
| 8 | 五、潜在的法律风险及建议 | **视情况** | 无保留意见、无风险时**整节省略（含一级标题）** |
| 9 | 六、结论性意见 | 必选 | 不得用"基本属实""原则上"等含糊措辞 |
| 10 | 正本份数声明 + 「（以下无正文）」+ 签署页（盖章、负责人、经办律师、年月日） | 必选 | 经办律师行数按实际人数增减 |
| —— | AI 免责声明（文末） | 必选 | 本 skill 固定要求，追加在签署页之后 |

**内容要点**：
- 诉讼用代理原告：胜诉概率、诉讼请求合理性、证据充分性、诉讼风险；代理被告：败诉概率、答辩策略、抗辩充分性、反诉可能性
- 非诉用：模块 7 标题为「四、法律分析及论证意见」，模块 8 为「五、潜在的法律风险及建议（如有）」
- 引用证据清单中的证据编号；法条必须准确，不确定时标注"需核实"
- **生成后逐条过一遍规范末尾的「五、生成自检」清单**，并确保最终文书**不含 `{...}` 占位符、不含指引原文与示例标注**

### B-5. 保存 / 验证 / 交付卡（现交付登记）

保存到 `output/`、按 **Step 6** 验证（XML valid + 关键文本命中）、按 **Step 7** 清理临时文件并调 `交付卡（现交付登记）`（字数用脚本统计真实中文字符数，不许估）。

> **路径不外显**：模板库记录、模板 ID、工具名等**一律不说给用户**；对用户只说业务结果，如「好的，我来根据这些证据为您撰写《民事起诉状》」「文书已生成」。

---

## Step 2A：分析模板结构（路径 A，必须先做！）

> **Step 2A ~ Step 5A 是「路径 A」（本地已有 `.docx` 模板 → XML 精准替换，完整保留格式）的做法。** 若走「路径 B」（无本地模板、从现模板库取 `template_text` 新建起草），跳过 Step 2A ~ Step 5A，起草完成后复用 Step 6 验证与 Step 7 交付卡（现交付登记）。

```python
import zipfile, re
from pathlib import Path

# 对每份有本地模板的文书，分别分析
TMPL = Path("<workspace>/授权委托书及民事起诉状模板.docx")
with zipfile.ZipFile(TMPL, 'r') as z:
    doc_xml = z.read('word/document.xml').decode('utf-8')

# 1. 所有段落及其 paraId
print("=== 段落列表 ===")
for m in re.finditer(r'w14:paraId="([0-9A-Fa-f]+)"', doc_xml):
    pid = m.group(1)
    chunk = doc_xml[m.end():m.end()+300]
    texts = re.findall(r'<w:t[^>]*>([^<]+)</w:t>', chunk)
    print(f"  {pid}: {''.join(texts)[:50]}")

# 2. 所有 sectPr 的 header/footer 引用
print("\n=== sectPr 分析 ===")
for i, m in enumerate(re.finditer(r'<w:sectPr.*?</w:sectPr>', doc_xml, re.DOTALL)):
    sp = m.group(0)
    hdrs = re.findall(r'<w:headerReference[^/]*/>', sp)
    ftrs = re.findall(r'<w:footerReference[^/]*/>', sp)
    print(f"  sectPr[{i}]: headers={hdrs}, footers={ftrs}")
```

**⚠️ 关键：每个 sectPr 的 header/footer 配置可能不同。拆分时必须保留正确的引用。**

**多文书模板场景**：如果本地有多个 `.docx` 模板文件（如「民事起诉状模板.docx」+「法律意见书模板.docx」），对每个模板分别执行 Step 2A ~ Step 5A。

---

## Step 3A：XML 精准替换（通过 template_based_docx.py）

### 3A.1 解包模板

```python
import subprocess, sys
from pathlib import Path

DOCX_SCRIPTS = Path("<现 docx_worker/skills 脚本目录>")  # 走现 docx_worker 与原件编辑链

subprocess.run([
    sys.executable,
    str(DOCX_SCRIPTS / "unpack.py"),
    str(TMPL), str(".temp/tmpl"),
    "--merge-runs", "false",
    "--simplify-redlines", "false"
], check=True)
```

### 3A.2 替换函数（详见 template_based_docx.py）

```python
from template_based_docx import mkr, mkp, patch_runs, replace_full, insert_after

# 保留 pPr，只替换 runs
raw = patch_runs(raw, '1F392C65', mkr('原告：', bold=True) + mkr('李四，男，...'))

# 完全替换整段
raw = replace_full(raw, '49D634E0', mkp('49D634E0', mkr('1、判令被告...'), fi='560'))

# 在指定段落后插入新段落
raw = insert_after(raw, '54E2B5F6', mkp('NEWID', mkr('3、诉讼费由被告承担。'), fi='560'))
```

### 3A.3 各文书的替换要点

#### 民事起诉状

| 段落内容 | 替换操作 |
|----------|---------|
| 原告/被告/案由 | `patch_runs` 追加内容，保留原 label（原告：） |
| 诉讼请求（"1、"） | `replace_full` 替换为实际请求内容 |
| 事实与理由 | `replace_full` 或 `insert_after` 逐段填充 |
| 具状人/年/月/日 | `replace_full` 填充真实信息 |

#### 答辩状

| 段落内容 | 替换操作 |
|----------|---------|
| 答辩人/被答辩人 | `patch_runs` 追加内容，保留原 label（答辩人：） |
| 案由与答辩引言 | `replace_full` 填充实际案由 |
| 总体答辩意见 | `replace_full` 填充概括性答辩主张 |
| 分点答辩理由 | `insert_after` 逐点插入，每点一个段落 |
| 结论 | `replace_full` 填充"综上所述"段落 |
| 答辩人/年/月/日 | `replace_full` 填充真实信息 |

#### 法律意见书（诉讼用 / 非诉用）

| 段落内容 | 替换操作 |
|----------|---------|
| 封面：事务所名称 / 事项 / 年 月 | `replace_full` 逐段填充 |
| 内页完整标题 | `replace_full` |
| 致送对象 | `patch_runs` 填充委托人名称，保留「致：」 |
| 出具依据引言 | `replace_full` 填充引言；查阅文件用 `insert_after` 逐条插 `1.` `2.` `3.` |
| 一、释义 | 表体按三列（简称｜指｜全称）逐行填充：行数够就 `replace_full` 逐行替换，行数不够复制整行 `<w:tr>` 后改文本 |
| 二、声明（六条） | **固定原文，一律不改动**；非诉用仅第（六）条公司名用 `patch_runs` 替换 |
| 三、基本法律事实 | `replace_full` 三款分别填充；缺料时写「待用户补充相关资料」 |
| 四、法律分析 | 焦点标题 + 分析用 `insert_after` 逐节插入 |
| 五、潜在的法律风险及建议 | 有则 `insert_after` 插入整节；无则**删除该节及其标题** |
| 六、结论性意见 | `replace_full` 填充结论段 |
| 正本份数 / 签署页 | `replace_full` 填充正本份数、意见书全称、所名、经办律师、日期 |

#### 授权委托书（如有）

| 段落内容 | 替换操作 |
|----------|---------|
| 授权委托书委托人 | `replace_full` 填入委托人信息 |

---

## Step 4A：拆分（正确处理多 sectPr）

> **仅当一份模板含多个 sectPr（如"民事起诉状+授权委托书"合并在一个 .docx 中）时才需要拆分。** 如果每份文书有独立的模板文件，跳过本步。

模板通常含 2 个 sectPr：

- `sectPr[0]`：民事起诉状（通常有 headerReference + footerReference）
- `sectPr[1]`：授权委托书（可能只有 footerReference，无 header！）

```python
sectprs = list(re.finditer(r'<w:sectPr.*?</w:sectPr>', raw, re.DOTALL))
sp0_end = sectprs[0].end()
sp1_end = sectprs[1].end()

# 民事起诉状
p_close = raw.find('</w:p>', sp0_end)
complaint_xml = raw[:p_close + 6] + '</w:body></w:document>'

# 授权委托书
first_auth_p = raw.find('<w:p ', sp0_end)
auth_body = raw[first_auth_p:sp1_end]
auth_xml = f'<?xml version="1.0" encoding="UTF-8"?>' \
    f'<w:document ...完整命名空间>...' \
    f'<w:body>{auth_body}</w:body></w:document>'

# ⚠️ 如果 auth sectPr 缺少 headerReference，从 sectPr[0] 补
auth_sectprs = list(re.finditer(r'<w:sectPr.*?</w:sectPr>', auth_xml, re.DOTALL))
for m in auth_sectprs:
    sp = m.group(0)
    if 'headerReference' not in sp and 'footerReference' in sp:
        sp_new = sp.replace('<w:pgSz',
            '<w:headerReference r:id="rId3" w:type="default"/><w:pgSz', 1)
        auth_xml = auth_xml[:m.start()] + sp_new + auth_xml[m.end():]
        print('  ✓ Added headerReference to auth sectPr')
```

**多文书拆分场景**：如果模板含 3 个或更多 sectPr（如"民事起诉状+授权委托书+法律意见书"合并），按相同逻辑逐个拆分，每个 sectPr 独立处理 header/footer 引用。

---

## Step 5A：打包（通过 docx pack.py）

```python
import subprocess, sys
from pathlib import Path

DOCX_SCRIPTS = Path("<现 docx_worker/skills 脚本目录>")  # 走现 docx_worker 与原件编辑链

# 对每份文书分别打包
# 民事起诉状
subprocess.run([
    sys.executable, str(DOCX_SCRIPTS / "pack.py"),
    ".temp/tmpl", "output/民事起诉状.docx",
    "--original", str(TMPL), "--validate", "false"
], check=True)

# 民事答辩状（如有独立模板）
subprocess.run([
    sys.executable, str(DOCX_SCRIPTS / "pack.py"),
    ".temp/tmpl_defense", "output/民事答辩状.docx",
    "--original", str(TMPL_DEFENSE), "--validate", "false"
], check=True)

# 法律意见书（诉讼用）（如有独立模板）
subprocess.run([
    sys.executable, str(DOCX_SCRIPTS / "pack.py"),
    ".temp/tmpl_opinion", "output/法律意见书（诉讼用）.docx",
    "--original", str(TMPL_OPINION), "--validate", "false"
], check=True)

# 法律意见书（非诉用）（如有独立模板）
subprocess.run([
    sys.executable, str(DOCX_SCRIPTS / "pack.py"),
    ".temp/tmpl_opinion_nonlit", "output/法律意见书（非诉用）.docx",
    "--original", str(TMPL_OPINION_NONLIT), "--validate", "false"
], check=True)
```

---

## Step 6：验证

> **对 `output/` 目录下的每份文书逐一验证。**

```python
import zipfile, re
from pathlib import Path
from xml.etree import ElementTree as ET

# 验证所有生成的文书
output_files = list(Path("output").glob("*.docx"))
# 排除证据目录（已由 现材料索引与事实锚点面 验证）
output_files = [f for f in output_files if f.name != "证据目录.docx"]

for fname in output_files:
    print(f"\n=== 验证: {fname.name} ===")
    with zipfile.ZipFile(fname) as z:
        doc = z.read('word/document.xml').decode('utf-8')
        texts = re.findall(r'<w:t[^>]*>([^<]+)</w:t>', doc)
        full = ''.join(texts)

    # 1. sectPr 完整性
    sectprs = list(re.finditer(r'<w:sectPr.*?</w:sectPr>', doc, re.DOTALL))
    for i, m in enumerate(sectprs):
        sp = m.group(0)
        print(f"  Section{i+1}: "
              f"header={'✓' if 'headerReference' in sp else '✗'}, "
              f"footer={'✓' if 'footerReference' in sp else '✗'}")

    # 2. 关键文本命中（根据文书类型检查不同关键字段）
    doc_name = fname.stem
    if "起诉状" in doc_name:
        checks = {"原告": "原告" in full, "被告": "被告" in full, "诉讼请求": "诉讼请求" in full, "此致": "此致" in full}
    elif "答辩状" in doc_name:
        checks = {"答辩人": "答辩人" in full, "被答辩人": "被答辩人" in full, "答辩": "答辩" in full}
    elif "法律意见" in doc_name:
        # v2.0 意见书必选区块（诉讼用 / 非诉用共用）
        checks = {
            "致送对象": "致：" in full,
            "一、释义": "一、释义" in full,
            "二、声明": "二、声明" in full,
            "三、基本法律事实": "三、基本法律事实" in full,
            "四、法律分析": "四、法律分析" in full,
            "结论性意见": "结论性意见" in full,
            "正本份数": "正本份数" in full,
            "签署页": "签署页" in full or "以下无正文" in full,
        }
    elif "专家法律意见" in doc_name:
        checks = {"引言": "引言" in full, "法律依据": "法律依据" in full, "要点分析": "要点分析" in full, "声明": "声明" in full}
    else:
        checks = {}
    for k, v in checks.items():
        print(f"  关键文本 {k}: {'✓' if v else '✗'}")

    # 3. XML 合法性
    try:
        ET.fromstring(doc.encode())
        print(f"  XML valid ✓")
    except:
        print(f"  XML invalid ✗")

    # 4. AI 免责声明
    has_disclaimer = "本文书由AI辅助生成" in full
    print(f"  AI免责声明: {'✓' if has_disclaimer else '✗'}")

    # 5. 占位符格式检查（禁止用 _ 字符冒充下划线）
    # 5.1 skill 要求用真实下划线（<w:u w:val="single"/>），不用 ______ 字符
    bad_placeholders = re.findall(r'_{3,}', full)
    if bad_placeholders:
        print(f"  [WARNING] 发现 {len(bad_placeholders)} 处下划线字符占位（应改用真实下划线）: {set(bad_placeholders)}")
    else:
        print(f"  占位符格式: ✓（无 _ 字符占位）")

    # 5.2 规范硬要求：不得残留 {...} 占位符或指引原文    
    braces = re.findall(r'\{[^{}]{1,30}\}', full)
    if braces:
        print(f"  [WARNING] 残留 {len(braces)} 处 {{...}} 占位符: {set(braces)}")
    leaked = [s for s in ("生成指引", "本文件中的规则", "仅说明表格结构", "示例形态") if s in full]
    if leaked:
        print(f"  [WARNING] 文书混入规范/指引原文: {leaked}")

    # 6. 证据数据完整性检查（核心！防止证据已提取但文书未回填）
    #    原理：从 现材料索引与事实锚点面 解析结果中提取关键数据点（金额、日期、
    #    凭证号、身份证号等），逐一检查是否出现在文书全文中。
    #    这里的 evidence_key_data 应从 Step 1 的证据解析结果中收集。
    #
    # evidence_key_data 示例（由 Step 1 解析证据时记录）:
    # evidence_key_data = {
    #     "借款金额": "500,000",
    #     "月利率": "1.5%",
    #     "借款日期": "2024年3月15日",
    #     "到期日期": "2025年3月14日",
    #     "已还本金": "200,000",
    #     "剩余本金": "300,000",
    #     "借期内利息": "90,000",
    #     "逾期利息": "16,500",
    #     "出借凭证号": "20240315000892",
    #     "还款凭证号": "20250314000561",
    #     "原告身份证": "310101199003150617",
    #     "被告身份证": "310104199207223415",
    #     "合同编号": "JK-2024-0357",
    # }
    #
    # missing = []
    # for label, value in evidence_key_data.items():
    #     if value and value not in full:
    #         missing.append(f"{label}={value}")
    # if missing:
    #     print(f"  [WARNING] 证据数据未回填 ({len(missing)} 项): {missing}")
    #     print(f"  → 必须修复：将这些证据中已提取的数据回填到文书中")
    # else:
    #     print(f"  证据数据完整性: ✓（全部回填）")
    #
    # ⚠️ 上述检查在路径 B（新建起草）时尤为重要：
    #    路径 B 是从零用 python-docx 生成，不经过模板 XML 替换，
    #    最容易遗漏证据数据。必须在生成脚本中显式引用证据中的关键数据。
    #    路径 A（XML 精准替换）同样需要此检查，确保替换内容包含证据数据。
```

---

## Step 7：清理 + 交付卡（现交付登记）

### 清理规则

| 时机 | 清理内容 |
|------|---------|
| 调试脚本执行完 | 删除该脚本 |
| split/repack 验证通过 | 删除 `.temp/` 目录 |
| 每轮重新生成前 | 先删旧的 `.temp/` |
| 最终完成后 | 只保留 `output/` + 证据材料 |

```python
import shutil
from pathlib import Path

shutil.rmtree('.temp', ignore_errors=True)
shutil.rmtree('template_unpack', ignore_errors=True)
# 验证输出目录：工作目录下不应残留临时 .py 脚本
for p in Path('.').iterdir():
    if p.suffix == '.py':
        p.unlink(missing_ok=True)
```

### 交付卡（现交付登记）

**只对 Step 1.5 交付清单中的每份文书调用一次 交付卡（现交付登记）。** 用户只要求单份文书时，不为内部生成或仅作事实来源的证据目录出卡；证据清单的 交付卡（现交付登记） 已按 1.5.3 的条件处理，此处不重复。

**同一份文书只出一次卡，不得因参数形态疑虑重试第二次。**

四个参数严格照抄，不许自由发挥：

| 参数 | 类型 | 取值 |
| --- | --- | --- |
| `card_type` | string | 固定 `"written_records"` |
| `title` | string |  `"<对应的文书类型>已生成"`，如"民事起诉状已生成" |
| `summary` | string | 含真实篇幅字数（脚本统计的中文字符数），如 `"点击查看生成的文书全文,约1537字"` |
| `detail` | object | **必须是对象**，形如 `{ "path": "output/<文件名>.docx" }`；`path` 为相对路径。**禁止**把路径当纯字符串直接赋给 `detail` |

正确示例：

# 诉讼 · 代理原告
```json
{
  "card_type": "written_records",
  "title": "民事起诉状已生成",
  "summary": "点击查看生成的文书全文,约2800字",
  "detail": {
    "path": "output/民事起诉状.docx"
  }
}

{
  "card_type": "written_records",
  "title": "法律意见书已生成",
  "summary": "点击查看生成的文书全文,约3500字",
  "detail": {
    "path": "output/法律意见书（诉讼用）.docx"
  }
}
```


# 诉讼 · 代理被告
```json
{
  "card_type": "written_records",
  "title": "民事答辩状已生成",
  "summary": "点击查看生成的文书全文,约2600字",
  "detail": {
    "path": "output/民事答辩状.docx"
  }
}

{
  "card_type": "written_records",
  "title": "法律意见书已生成",
  "summary": "点击查看生成的文书全文,约3700字",
  "detail": {
    "path": "output/法律意见书（诉讼用）.docx"
  }
}
```

# 非诉（只有意见书，无起诉状/答辩状）
```json
{
  "card_type": "written_records",
  "title": "法律意见书已生成",
  "summary": "点击查看生成的文书全文,约3600字",
  "detail": {
    "path": "output/法律意见书（非诉用）.docx"
  }
}
```


# 判决书场景
```json
{
  "card_type": "written_records",
  "title": "专家法律意见书已生成",
  "summary": "点击查看生成的文书全文,约4000字",
  "detail": {
    "path": "output/专家法律意见书.docx"
  }
}
```

**字数统计**：summary 中的"约N字"必须由脚本统计真实中文字符数，禁止估算：

```python
import zipfile, re
from pathlib import Path

def count_chinese_chars(docx_path):
    """统计 docx 文件中的中文字符数。"""
    with zipfile.ZipFile(docx_path) as z:
        doc = z.read('word/document.xml').decode('utf-8')
        texts = re.findall(r'<w:t[^>]*>([^<]+)</w:t>', doc)
        full = ''.join(texts)
        # 统计中文字符
        chinese_chars = len(re.findall(r'[\u4e00-\u9fff]', full))
        return chinese_chars
```

---

## 常见错误与修复

| 问题 | 原因 | 修复 |
|------|------|------|
| 授权委托书无页眉 | split 选了无 headerReference 的 sectPr | 手动在 sectPr 中补 `<w:headerReference r:id="rId3" w:type="default"/>` |
| python-docx 丢失格式 | 从零创建，丢失页眉页脚 | 永远用模板 XML 替换 |
| 精确字符串替换失败 | XML 空格/属性顺序差异 | 用正则按 `paraId` 匹配整段 |
| auth XML 无效 | 截取边界不完整 | 确保有完整 `</w:p></w:body></w:document>` |
| 调试脚本堆积 | 迭代过程未即时清理 | 每轮完成后立即删除该脚本 |
| 路径 B 生成的文书没有 logo/页眉页脚 | 模板库的 `template_text` 是纯文本、无格式资源 | 属预期行为；要保留 logo/页眉需用户提供本地 `.docx` 模板改走路径 A |
| 路径 B 误弹了选择题 | 错误处理了模板正文读取返回的 `need_question`/`questions` | 路径 B 一律忽略这些字段、不调用户输入门，只取 `template_text` |
| 路径 B 找不到模板记录 | 未先选模板 / 未把模板记录传给正文读取 | 先从现模板库选模板拿模板记录，再作为 `template_ref` 传入正文读取 |
| **未判定交付范围就开始生成** | 跳过了 Step 1.5 | 先尊重用户明确点名的文书；仅当范围未限定时，才根据代理方身份确定默认组合 |
| **用户只要一份却生成三份** | 把默认组合误当成所有任务都必须执行 | 单份请求只生成并交付点名文书；证据目录可内部使用，但未经要求不展示、不单独出卡 |
| **答辩状内容写成起诉状** | 未查阅 `references/民事答辩状格式规范.md` | 答辩状按七段式骨架生成，注意是"答辩人/被答辩人"而非"原告/被告" |
| **法律意见书声明条数写错** | 沿用旧版"律师声明 5 条" | v2.0 是「二、声明」**六条固定原文**不得改写（非诉用仅换第（六）条公司名） |
| **意见书漏掉释义表 / 正本份数 / 签署页** | 只按旧版八区块生成 | 按 `references/法律意见书（诉讼用 / 非诉用）格式规范.md` 的 0~9 模块生成，并过一遍文末「生成自检」 |
| **文书残留 `{...}` 占位符或指引原文** | 直接照抄规范里的字段写法 | 生成后检查：不得出现 `{...}`、不得出现"生成指引/示例标注"原文 |
| **非诉事项错用诉讼用意见书** | 未判断案件性质 | 涉诉/争议 → 诉讼用；非诉事务 → 非诉用（见 Step 1.5.1） |
| **多文书未逐份验证** | 只验证了第一份就跳过 | Step 6 遍历 `output/` 下所有 .docx 逐一验证 |
| **交付卡（现交付登记） 数量与交付清单不一致** | 遗漏已请求文书的 交付卡（现交付登记），或为未请求文书出卡 | 交付清单中的每份文书各一张；未请求的证据清单和附加文书不出卡 |
| **交付卡（现交付登记） 的 `detail` 传了字符串** | 写成 `detail="output/x.docx"` 或绝对路径字符串 | 必须传 object `{ "path": "output/<文件名>.docx" }`，`path` 用相对路径且指向实际落盘的文件名 |
| **答辩状引用法条不准确** | 凭记忆编造法条 | 法条引用必须准确，不确定时标注"需核实" |
| **法律意见书败诉概率评估无依据** | 凭感觉给概率 | 必须基于证据分析、法律依据给出判断，附理由 |
| **证据数据未回填到文书** | 证据解析成功但生成脚本未引用具体数据（金额、日期、凭证号等） | Step 6 验证增加证据数据完整性检查：收集证据中的关键数据点（金额、日期、凭证号、身份证号、合同编号等），逐一检查是否出现在文书全文中 |
| **用 `_` 字符冒充下划线占位** | 直接在文本中写 `____` | 用真实下划线：`<w:u w:val="single"/>` 作用在空格上，不用 `_` 字符 |
