---
name: faq-knowledge-base-pipeline
description: "Use when turning docs into FAQ knowledge-base imports."
version: 1.0.0
author: Hermes Agent + Case Orchestrator
license: MIT
metadata:
  hermes:
    tags: [faq, knowledge-base, rag, weknora, xlsx, txt, jsonl, import, chinese]
---

# FAQ 知识库多格式交付流水线

把一份内容（Markdown 文档、既有 FAQ）转成**可导入知识库问答系统**的多种格式，并同时给人工阅读版。

## 何时使用（When to Use）

- 用户说「做成 FAQ / 常见问题 / 知识库问答」「参考这个模板再做一份」
- 用户提供了导入模板（`.json` 问答对、`.xlsx` 表头）要求对齐格式
- 用户要「纯 TXT、没有特殊符号」的版本
- 用户反复要同一份内容的不同格式

## 交付原则（用户偏好，已确认）

1. **保留所有既有文件与历史版本**——新增格式时绝不删除或覆盖旧文件
2. **一次给全**：人读版 + 机读版 + 目标平台导入版，并说明每种格式的用途
3. 交付后要明确写出**每个文件的完整绝对路径、格式、条数**
4. 生成后**必须读回校验**（条数一致、表头逐字一致、无残留标记），报告实测结果

## 输出格式清单

| 用途 | 扩展名 | 要点 |
|---|---|---|
| 人读文档 | `.md` | 章节 + `### Q编号. 问题`，答案块自包含（便于切 chunk） |
| 纯文本 | `.txt` | 无任何 Markdown 符号、无表格；同时出 UTF-8、UTF-8-BOM、GBK 三编码 |
| 程序读取 | `.jsonl` | 一行一条 JSON（LangChain/LlamaIndex/Dify 标准） |
| 平台上传 | `.json` | 标准 JSON 数组，字段顺序与用户模板一致 |
| 人工校对 | `.csv` | UTF-8 **BOM**（Excel 才能正确显示中文），一行一条 |
| 知识库导入 | `-weknora.json` | FAQ 问答对格式，见下 |
| 知识库导入 | `.xlsx` | 8 列模板格式，见下 |

**先看用户给的模板**：用 `openpyxl`（xlsx）或 `json.load`（json）读出真实表头/字段，**逐字符复制**表头文字，不要凭记忆写。

## WeKnora FAQ JSON 规范

```json
[
  {"standard_question": "…",
   "answers": ["答案句1", "答案句2"],
   "similar_questions": ["同义问1", "同义问2"],
   "negative_questions": ["易混淆但不该命中的问法"],
   "tag_name": "业务标签"}
]
```
- 字段名与顺序固定为上面 5 个
- `negative_questions` **宁缺勿滥**，无真的易混问法就留 `[]`（模板示例中也有空数组）
- `tag_name` 用业务标签（如 产品定位/诉讼场景/保密合规），不要用「第一章」这类结构词

## WeKnora FAQ xlsx 规范

Sheet 名 `FAQ`，第 1 行 8 个表头**逐字照抄**（含括号内说明）：

```
标签(必填) | 问题(必填) | 相似问题(选填-多个用##分隔) | 反例问题(选填-多个用##分隔) | 机器人回答(必填-多个用##分隔) | 是否全部回复(选填-默认FALSE) | 是否停用(选填-默认FALSE) | 是否禁止被推荐(选填-默认False 可被推荐)
```

- 多值列用 `##` 连接；**单句内绝不能含 `##`**（会被拆成多条），也不能含换行 `\r\n`
- 反例为空时**留空单元格**（`None`），不要写空字符串占位
- 后三列写字符串 `FALSE`（与模板一致，不要写布尔值）
- 可加列宽/表头加粗/自动换行/冻结首行（不影响导入），但要在交付说明里如实告知
- 单元格长度上限 32767；避免以 `= + - @` 开头（Excel 会当公式）

## CSV 的两副面孔：校对版 vs 导入版

同一批问答对外交付时 CSV 会出现两次，**用途不同、结构必须不同** —— 不要用一份顶两件事：

| 版本 | 结构 | 用途 | 命名 |
|---|---|---|---|
| 校对版 | 一个条目的多条答案放在**同一单元格内**、以换行分隔（RFC4180 引号包裹） | Excel 里逐条通读校对 | `faq-…案例.csv` |
| 导入版 | **每条占一行**，多值字段用分隔符（`\|`）连接 | 交给按行解析的导入器 | `faq-…案例-weknora导入.csv` |

- 触发场景：用户说「你把它转换成 csv 格式吧」，而你已经交付过一份 CSV —— **先说明已有一份及其结构**，
  再另存新文件。用户要求保留全部历史版本，绝不覆盖。
- 表头用**平台字段名**（`standard_question, answers, similar_questions, negative_questions, tag_name`），
  不要塞「序号」这类自造列。
- 转换前先扫字段内容是否含所选分隔符，命中就换一个（实测 61 条全部无 `|`）。
- 转换后**读回校验**：`csv.DictReader` 逐行取回，按分隔符 split 统计，答案句总数 / 相似问总数应与源 JSONL
  相等（实测 61 条 / 270 句 / 183 条），并打印标签分布（实测 10 类）。
- 编码 `utf-8-sig`（BOM），Excel 双击不乱码；交付时给一句退路顺序："导入接口不支持 `.csv` 就改用 `.jsonl`"。
- **别假设平台会按你自造的分隔符拆多值（实测教训）。** 用 `\|` 连接的扁平 CSV 在 WeKnora **不会被拆**：
  183 条相似问被存成 61 个"相似问"（每条是含 `|` 的整串）、270 句答案压成 61 段，接口仍返回 `success`、
  `failed_count=0`，而用户选的"分别索引"随之失效（每条只剩 1 个相似问参与索引）。平台自有 xlsx 模板用的是
  `##` 而不是 `|`；跨格式导入最稳的是 **JSON 数组走批量导入 API**（`answers` / `similar_questions` 传真数组）。
  **判据**：导入后回读统计 `sum(len(answers))` / `sum(len(similar_questions))`，必须等于源总数（实测
  270 / 183）——每条恰好 1 个就是没拆开。重导前先导出备份、`dry_run=true` 预检，再 `mode=replace` 正式导入。

## 步骤

1. **读模板**：`python -c "import openpyxl; ws=openpyxl.load_workbook('模板.xlsx').active; print([c.value for c in ws[1]])"`（openpyxl 未装先 `python -m pip install openpyxl`）
2. **拆分问答数据**：按 15–18 题一段写成 `partA.py / partB.py / partC.py`，每个文件是 `DATA = [ {...}, ... ]`，字符串统一用单引号包裹（内部可含中文引号）
3. **合并**：`merge_faq.py` 用 `exec(io.open(fn).read(), ns)` 依次取 `ns["DATA"]`，按目标字段顺序输出 `-weknora.json`
4. **多格式**：`md2kb.py`（md → jsonl/json/csv）、`txt_convert.py`（纯文本三编码）、`excel_convert.py`（xlsx）
5. **校验**：`verify_faq.py`（字段/类型/重复/残留标记）+ `verify_excel.py`（表头逐字比对 + 与源数据逐条比对）
6. 报告实测输出（条数、错误列表、最长单元格等）

## 答案句写法

- `answers` 是**检索命中后直接展示的文本**：把原文档的表格改写成陈述句，删除 `**`、`|`、标题符号、「」等
- 每题 3–8 句，每句自成一句完整话；避免「它能做：」这种残句单独成条
- `similar_questions` 每题 3–4 条，用目标用户的**口语问法**
- 中文正文里不要出现 ASCII 双引号，统一用中文引号或直接去掉

## 坑

- **heredoc 位置**：写文件时把 `<< 'EOF'` 块放在命令**最后**，后面不再接其他命令，否则会返回 exit 2 并报 `syntax error: unexpected end of file` 的伪错误（文件其实已写入成功）
- **下划线**：纯 TXT 清理符号时不要直接删 `_`，会把「日期_当事人_材料类型」变成粘连文字；应替换为顿号
- **BOM**：`.csv` 用 `utf-8-sig`（Excel 友好）；`.json/.jsonl/.md` 用 `utf-8` 无 BOM；纯 TXT 三种编码都给
- **GBK**：写 GBK 时用 `errors="replace"`，避免个别字符抛异常
- **校验要有真凭据**：用 openpyxl/json 把生成文件**读回**与源数据逐条比对，不要只检查生成脚本打印的计数
