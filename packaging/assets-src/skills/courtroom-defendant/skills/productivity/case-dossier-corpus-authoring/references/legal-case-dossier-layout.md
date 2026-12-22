# Legal Case Dossier Layout and Worked Defects

Companion to `case-dossier-corpus-authoring`. Two parts: the layout that worked for a
construction-contract dispute, and the exact defects found in that run (so the next run
checks for them deliberately).

## 1. Eleven folders that mirror a real case file

| Folder | Documents | Purpose in the corpus |
|---|---|---|
| `00-案件总览` | README, 案件事实设定表(canonical facts), 案件时间线, 当事人及代理人信息表, 文件清单 | The baseline & manifest;时间线 also states the legal significance of each node |
| `01-委托与授权` | 委托代理协议, 授权委托书, 首次访谈记录, 利益冲突审查表, 律师服务收费确认书 | Engagement stage; carries fee structure, risk warnings, conflict-check procedure |
| `02-起诉材料` | 民事起诉状, 证据目录, 起诉材料清单及送达信息 | Pleading + evidence index that every later document reuses; include the fee-calculation table (分段累计, see §3) |
| `03-证据材料` | Contract clause extract, variation-order ledger, correspondence & demand letters, payment ledger + bank statement, chat records & meeting minutes | The factual backbone; leads to the richest retrieval questions |
| `04-答辩与质证` | 答辩状及反诉状, 原告质证意见, 被告质证意见 | Adversarial positions on the same facts (good for testing retrieval neutrality) |
| `05-庭审与代理词` | Two hearing transcripts, both sides' closing submissions | Testimony +鉴定人 examination |
| `06-裁判文书` | First-instance judgement, appeal petition, appellate judgement | Operative text quoted by execution documents |
| `07-律师内部文件` | 法律意见书, 风险分析与诉讼策略报告, 办案日志, 结案报告, 费用清单与开票记录 | Lawyer's own documents; carry quantified win-probability judgements and hours |
| `08-第三方专业意见` | Cost-audit report, quality judicial-appraisal opinion, supervision monthly reports | Neutral third-party findings (percentage attribution, repair cost) |
| `09-执行阶段` | 强制执行申请书, 执行标的计算表, 执行和解协议, 收款凭证与结案通知 | Enforcement: the money chain's final closure |
| `10-RAG问答对` | FAQ pairs in JSON/JSONL/CSV/MD + generator | KB import (see `knowledge-base-faq-authoring`) |

Also: `_Word版本/` (docx of the core documents) and `_tools/` (checker, verifier, converter, manifest generator).

## 2. Content conventions that made it read as real

- **Amounts** carry two decimals plus Chinese capitalisation on first appearance (`19,266,000.00 元（壹仟玖佰贰拾陆万陆仟元整）`).
- **Dates** in `2023 年 9 月 9 日` prose form, `2023-09-09` in tables; signatures use the Chinese-numeral form `二〇二四年六月二十八日`.
- **Case numbers** one format only: `(2023)浙0108民初4321号` / `(2024)浙01民终7891号` / `(2024)浙0108执4587号`.
- **Persuasion in pairs**: the same variation orders, delay and leakage are argued oppositely in the plaintiff's and defendant's documents — keeps retrieval results balanced instead of echoing one side.
- **Quantified judgements** in the internal risk report (e.g. "无争议款项 95%、争议签证 65%、材料调差 20%") make the file feel like a working practice rather than a story.
- **Fictitious markers everywhere**: one law-firm name per side, one court per instance, no real judge or entity names, and a closing disclaimer on every file.

## 3. Ten-point fee-calculation table (worth reproducing verbatim)

Statutory sliding scale for property-case acceptance fees: ≤10,000 → 50 per case; 10k–100k → 2.5%;
100k–200k → 2%; 200k–500k → 1.5%; 500k–1M → 1%; 1M–2M → 0.9%; 2M–5M → 0.8%; 5M–10M → 0.7%;
10M–20M → 0.6%; >20M → 0.5%. A claim of 24,068,742.65 computes to 162,143.71, charged as
162,143 — stating the rounding convention ("计算至元，尾数不计收") is what makes the number
look professional rather than arbitrary.

## 4. Defects found in the worked run (check for each of these)

| # | Defect | Repair |
|---|---|---|
| 1 | **Unreproducible interest**: 428,650.32 attributed to a 449-day period that implies ~817,000 | Recomputed on a whole-day basis: `19,266,000 × 3.45% ÷ 365 × 235 = 427,942.73` (2023-09-09 → 2024-04-30, inclusive); period recast to match, "利息依法继续计算" for the remainder |
| 2 | **Propagated totals** (enforcement target, receipts, counterparty-ledger item, lawyer fee, net recovery) | Re-derived every downstream figure from the new interest, then re-ran the generator for FAQ/Word/manifest |
| 3 | **Impossible date chain**: enforcement filed 12-05 while the performance deadline (12-20) had not expired, and penalty interest was set to start 12-21 | Fixed the chain: judgement 11-20 → served 12-10 → 10-day deadline 12-20 → penalty interest 12-21 → filing **12-23**; enforcement duration recalculated |
| 4 | **Category coverage gap**: "12 disputed variation orders in 4 categories" listed only 10 IDs | Backfilled the baseline to `QZ-009~QZ-012` so 2+4+4+2 = 12 and the four amounts still sum to 4,800,000 |
| 5 | **Two dates for one document class**: a demand letter dated 11-08 in one place and 11-20 in another | Baseline now states: 11-08 emailed without a signed receipt; 11-20 by EMS is the formal date |
| 6 | **Checker false positives**: redacted accounts (`1202 xxxx xxxx 886`) and 「（略）」 flagged as placeholders | Pattern scoped (skip x-runs with a digit within ±12 chars); 「（略）」 dropped from the banned list, kept as legitimate extract brevity |
| 7 | **A 1,000-unit gap** between the receipts breakdown and the total | Found by the arithmetic closure check; corrected the residual line, not the total |

## 5. Verification cadence that caught all of the above

1. `consistency_check.py` after every authoring batch (money frequency, IDs, banned words, placeholders).
2. `verify_all.py` after any edit (arithmetic closure, date chain, figure distribution, compliance) — non-zero exit means the corpus is broken.
3. Regenerate FAQ four formats + Word + manifest from source after each fix, then re-run (2).
