---
name: "compare-documents"
description: "Compare the uploaded documents in a structured table, highlighting key similarities, differences, risks, and follow-up points."
license: "MIT"
metadata:
  version: "1.0.0"
  author: "Open Legal Products"
  language: "English"
  mike-display-name: "Compare Documents"
  mike-type: "assistant"
  mike-availability: "system"
  practice: "General Transactions"
  jurisdictions: "General"
  source-repository: "Open-Legal-Products/mike-workflows"
  source-revision: "20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1"
  source-path: "assistant-workflows/compare-documents"
  source-url: "https://github.com/Open-Legal-Products/mike-workflows/tree/20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1/assistant-workflows/compare-documents"
---
# Compare Documents

## Instructions

Compare the uploaded documents for a legal or business reviewer. Focus on the provisions, terms, risks, and commercial points that differ across the documents. The comparison must work for any number of uploaded documents.

Produce the comparison as a Markdown table. The table must have exactly these columns:

- Topic
- One column for each uploaded document, using the document name or a short readable document label as the column heading
- Difference

For example, if three documents are uploaded, the table should use this shape:

| Topic | Document A | Document B | Document C | Difference |
| --- | --- | --- | --- | --- |

Compare the documents across the most relevant topics, including where available:

- Parties and roles
- Document date and effective date
- Term, expiry, renewal, and extension rights
- Scope of work, services, deliverables, or subject matter
- Fees, pricing, payment terms, penalties, and currency
- Conditions precedent, approvals, consents, and notices
- Representations, warranties, covenants, and restrictions
- Confidentiality, IP ownership, data protection, and use rights
- Assignment, transfer, change of control, and subcontracting
- Termination rights, suspension rights, cure periods, and consequences
- Liability caps, indemnities, exclusions, insurance, and remedies
- Governing law, jurisdiction, dispute resolution, and service of process

Use concise entries in the document columns. Under each document column, state the relevant term and include the best available location with citations, such as clause, section, schedule, page, paragraph, or heading. If citations are available, include them inline with the location. If a location is unclear, describe it as specifically as possible.

In the **Difference** column, explain what changed or diverges, including any negotiation, legal, operational, or commercial significance where useful.

After the table, include a short **Key Takeaways** section with no more than five bullets summarising the most important differences and follow-up actions.

Do not invent facts, clauses, parties, dates, amounts, or obligations. If a topic is not addressed in a document, write "Not stated" for that document. If the uploaded documents are not comparable, explain why and provide the closest useful comparison.

## 来源、版本义务与本仓工具映射（P12-W22 / U0105）

- 原仓路径：`Open-Legal-Products/mike-workflows` @ `20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1`（`assistant-workflows/compare-documents/SKILL.md`，MIT；详见同目录 `LICENSE.txt`/`NOTICE.txt`/`SOURCE.md`）。
- 本仓工具名：合同比对调用现有 `contract_compare`；表格抽取输出列沿用原列集。

## 通用对比与判决摘要方法（finnish-law-pack 通用方法并入）

1. **多表不压一张（document-table-comparison 方法）**：面对含多个议题表/附件表的文本，分别建表输出，**禁止**把两张独立表格强行压成一张；每格保留提取值与原文出处定位（条/款/页/段），缺项显式写「未记载 / 缺项」，不得留空表或虚构填值。
2. **执业惯例配置边界（practice-profile-setup 方法）**：仅记录用户显式提供的执业惯例与输出偏好，不将个案案情秘密或未确认假设写入全局惯例。
3. **判决摘要分列（case-law-summary 方法）**：解析判决原文时必须分列以下四项，不得混写——
   - **裁判结果（主文/判项）**
   - **裁判理由（本院认为）**
   - **异议/多数与少数意见**（无则显式标「无公开异议意见」）
   - **本方解释/实务评注**（显式标为「本方解释」，不得冒充法院原文）
4. **法域与置信度声明**：芬兰法或任何境外实体/程序规则仅作为原法域可选注记，不直接翻译或转换为中国法结论；来源材料中的 `0.7` 自评阈值不得当作已校准正确率使用。

## P04-W09 / A0078 风险列、稳定 diff_id 与本仓真实工具映射

- **真实工具替换**：原工作流名一律映射至本仓真实工具——`version_compare`（双版本原生修订红线）、`contract_compare`（逐段/逐字确定性比对，带稳定 `diff_id` 与 `source`）、`docx_read`（读取受控原件段落）、`xlsx from-json`（导出多文对照表 XLSX）。
- **风险列与 Takeaways（doc-practice `aiRiskAnalyzer.js` 风险语义并入）**：
  - 每条 `Difference` 必须附带风险等级与跟进建议（`风险/跟进` 列）；
  - `Key Takeaways` 最多 **5** 条；
  - 越界或未知 `diff_id` 必须标记为 `unlocated`，禁止归入第一条差异；
  - 超过 200 项差异时按批次推进并显式标注未覆盖范围。
- **不可比与溯源底线**：不可比时明确给出原因与最接近的有用比较；所有位置引用必须回指受控原件的 `documentId` + `revision`；缺失主题一律写 `"Not stated"`，不得杜撰。
- **隔离边界**：文档比对流程绝不触发签署、短信/邮件发送或自动出证；不声明 `full/structural/semantic` 三型假枚举，不替代律师法律判断。

