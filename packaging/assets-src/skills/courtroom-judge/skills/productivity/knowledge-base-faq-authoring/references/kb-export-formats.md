# KB export formats — schema contract, plain text, and sanitizer rules

Companion to Phases 7–8 of `knowledge-base-faq-authoring`. Two export targets beyond
Markdown/JSONL/JSON/CSV:

1. a **platform FAQ-pair schema** (the user sends a sample; it is the contract), and
2. **plain TXT** with no markup and no special symbols, in three encodings.

---

## 1. FAQ-pair schema contract

```json
[
  {
    "standard_question": "合同审查它能做什么、不能做什么？",
    "answers": [
      "能做：提取全部条款并按类型归集，包括主体、标的、价款、履行、违约、争议解决和生效条件等。",
      "不能做：判断商业上是否可接受、评估对方履约能力、决定要不要签约。"
    ],
    "similar_questions": ["合同能自动审查吗？", "能帮我审合同吗？", "合同风险点能自动识别吗？"],
    "negative_questions": [],
    "tag_name": "非诉场景"
  }
]
```

| Field | Shape | Rule |
|---|---|---|
| `standard_question` | str | Short canonical question. Long/compound source headings go to `similar_questions`. |
| `answers` | list[str] | Display sentences, each readable alone. Rewritten, not parsed. |
| `similar_questions` | list[str] | 3–4 colloquial variants the reader would type. |
| `negative_questions` | list[str] | Sparsity is correct. `[]` is valid (the user's own sample had one). 0–2 per entry. |
| `tag_name` | str | Business vocabulary, not doc ordinals. |

Field **names and order** must equal the sample's. Verify mechanically:

```python
sample = json.load(open("sample.json", encoding="utf-8"))
out    = json.load(open("out.json",    encoding="utf-8"))
assert all(list(i.keys()) == list(sample[0].keys()) for i in out)
```

### Rewriting a table answer into sentence lists

Source (Markdown, table form) — mechanical splitting yields **nothing**:

```
**它能做**：… 
| 律师的真实痛点 | 它具体怎么做 |
|---|---|
| 卷宗、证据材料堆积如山 | 批量 OCR 转可检索文本、拆分/合并 PDF… |
```

Target (sentences, one per row group, no dangling lead-ins):

```
卷宗与证据材料方面：可批量 OCR 扫描件、拆分合并 PDF、按规则重命名、按当事人分文件夹。
目录编制方面：可自动生成带序号、页码、文件名的证据目录和卷宗目录，律师只需补证明目的。
```

Two failure modes to avoid: (a) rows starting with `|` are skipped, so a table-only
answer ships as one orphan line about the tool "not being a replacement"; (b) paragraph
splitting emits lead-ins (`它能做：`, `重要纪律：`) as standalone answers.

### Authoring pattern (edit-and-rerun, not hand-edited JSON)

```
partA.py  partB.py  partC.py     # DATA = [ {...}, ... ] — ~18 entries each
merge_faq.py                     # concat + project onto the schema + dump
verify_faq.py                    # re-load + structural checks
```

`scripts/pairs_to_faq_schema.py` replaces the last two:
`--parts partA.py partB.py partC.py --out out.json --example sample.json --expect 54`.

Stats to report after a successful run (measured, not estimated):

```
entries: 54
  tag 产品定位: 5      tag 保密合规: 8
  tag 能力概览: 4      tag 使用指南: 5
answers total: 255 | similar: 163 | negative: 7 (entries carrying negative: 6)
answers per entry: min 3 / max 8
validation: OK
```

---

## 2. Plain-TXT export

### Skeleton

```
Case Orchestrator 律师工作场景常见问题解答

文档用途：律师事务所内部知识库问答、新人培训、客户答疑
适用对象：执业律师、实习律师、律师助理、法务人员
重要提示：本工具是效率工具，不是法律意见来源，不能替代律师的专业判断与执业责任。

一、产品定位

1. Case Orchestrator 是什么？
答：
（1）Case Orchestrator 是部署在本机、专门给律师使用的智能体工具（Agent），不只是聊天问答。
（2）它能直接在电脑上动手干活：整理卷宗、OCR 扫描件、比对合同…

2. Case Orchestrator 和法规案例检索数据库有什么区别？
答：
（1）两者不是替代关系，而是互补关系…

十、术语说明

Agent（智能体）：能自主调用工具、多步骤完成任务的 AI，不只是聊天
技能（Skill）：可复用的操作流程文档，把所内固定做法固化下来

十一、常用指令模板（可直接改用）

1. 把 D:/案件材料/XX案 下所有扫描件 OCR 成文本，按 日期、材料类型、序号 重命名…
```

`（）、。：；` are ordinary punctuation and must survive — they are not "special
symbols". Chapters use 中文序号; questions use `N.`; answer sentences use `（k）`.

### Encoding matrix

| File | Encoding | For |
|---|---|---|
| `<base>.txt` | UTF-8, no BOM | default; modern systems, KB ingestion, code |
| `<base>-UTF8BOM.txt` | UTF-8 with BOM | Windows Notepad double-click |
| `<base>-GBK.txt` | GBK, `errors="replace"` | legacy / domestic help-desk and ticketing systems |

Line endings `\r\n`. Ship all three — the user cannot tell them apart by looking, so
name each one and what it is for in the reply.

### Sanitizer decision table

| Input | Action | Why |
|---|---|---|
| `**bold**`, `*em*` | unwrap to plain text | markup has no meaning in TXT |
| `` `code` `` | unwrap | same |
| `#`, `>`, `-` list markers | remove | heading/quote/bullet syntax |
| `\|` table pipes | remove (rows already flattened upstream) | pipes render as garbage |
| `---` rules | remove | separator syntax; the converter treats them as answer terminators |
| `<`, `>`, `~`, `【】`, `「」` | remove | decoration / placeholders |
| ASCII `"` `'` | remove | western quotes; Chinese text reads fine without them |
| table **header row** | drop when flattening | otherwise `术语：含义` ships as data |
| `_` | → `、` | `日期_当事人_材料类型` must not glue into `日期当事人材料类型` |
| ` + ` | → `、` | `配置 + 技能 + 记忆` → `配置、技能、记忆` |
| `——`, `--` | → `，` / `-` | Chinese dash reads as a clause break |
| version dots/dashes, paths, `/commands` | **keep** | `v0.20.0`, `0.20.0-cn.9`, `deepseek-flash`, `C:/Users/…`, `/help`, `/steer` |

Never run a blunt "delete every non-alphanumeric" pass — map each symbol to what it
means first.

### Audit output to expect

```
blacklist residue: none
residual ASCII punctuation (expected: version dots/dashes, paths, /commands):
    {'.': 76, '-': 5, ':': 3, '/': 41}
```

Report that residual set to the user, explain the four legitimate categories, and
offer a stricter variant (slashes to 或, commands without the slash, backslash paths)
instead of applying it unasked — that variant costs machine-usable command syntax.

### Extraction from the Markdown (glossary + appendix only)

Read the Q&A body from the schema JSON, but pull the glossary (2-column table) and the
appendix (numbered list) from the Markdown by heading prefix:

```python
md_section(md, "## 十一", "## 附一")     # glossary block
md_section(md, "## 附二", "")            # appendix block
```

Then flatten tables to `第一列：其余列` and drop the header row.
