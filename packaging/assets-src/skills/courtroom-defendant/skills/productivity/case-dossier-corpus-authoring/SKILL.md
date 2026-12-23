---
name: case-dossier-corpus-authoring
description: "Use when generating a fictitious case dossier corpus."
version: 1.0.0
author: Case Orchestrator + Hermes curator
license: MIT
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [rag, corpus, synthetic-data, dossier, fact-baseline, consistency, delegation, verification, docx, legal]
    related_skills: [knowledge-base-faq-authoring, docx, grounded-citations, document-to-action-items]
---

# Authoring a Fictitious Case Dossier (Multi-Document RAG Corpus)

Produce a **large, internally consistent set of realistic-looking documents** — a legal
case file, a project record, an audit trail — that will be chunked into a knowledge base
or used as a RAG/agent test corpus. The deliverable is not prose: it is a corpus where
the *same* figure, date, code and party name appear identically across every document,
because that is exactly what RAG retrieval is scored on.

## When to use

- 「帮我生成一个律师案例，用来做 RAG 知识库的，要具体，要模拟真实场景下的文件资料」, 「新建一个目录单独存放」.
- Building a synthetic dossier / case file / audit file for KB ingestion, prompt evaluation, or professional training.
- Producing a **multi-document** corpus with cross-document dependencies (a judgement quoting a contract quoting a payment ledger).

Not for: a single document (write it directly), or authoring the FAQ pairs themselves —
that is `knowledge-base-faq-authoring`; this skill produces the source corpus the FAQ draws on.

## Deliverable shape

```
<Case name>/
├── 00-总览/           README, 事实基准表(canonical facts), 时间线, 当事人表, 文件清单(manifest)
├── 01..09-<各卷宗目录>/  the dossier itself, organised by real-world workflow stage
├── 10-RAG问答对/      FAQ pairs in 4 formats (JSON/JSONL/CSV/MD) + generator script
├── _Word版本/         核心文书 .docx (realistic document form)
├── _扫描件版本/        影印件风格 PDF + 无文本层图像版 (OCR / parsing tests)
└── _tools/            checker / verifier / converter / manifest scripts
```

Delivery forms from one content set: Markdown (KB ingestion), Word (realistic document form,
for parsing tests and printing), **scan-style PDF** (facsimile for realism, plus an
image-only raster twin with *no text layer* — the only variant that genuinely tests OCR /
layout extraction), FAQ pairs (FAQ-import KB platforms).

Keep each form in its own folder and say in the README that importing more than one
double-indexes the same content — pick one. The raster twins exist only as parser test
input; never ingest them into the KB alongside their text-layer counterparts.

## Phase 1 — Write the canonical fact baseline FIRST

One file (`00-总览/案件事实设定表（内部基准）.md`) is the **single source of truth**. Every
later document must copy its numbers, dates, codes and names verbatim. Skeleton:
`templates/fact-baseline.md`. It must pin down at minimum:

| Block | Contents |
|---|---|
| Disclaimer | Fictitious-case banner, "anything resembling a real entity is coincidental" |
| Parties | Full identity blocks, reps, ID codes, accounts, contact details, capacity of each signatory |
| Engagement / contract | Identifiers, amounts, rates, term, penalty caps, special clauses quoted verbatim |
| **Money chain** | Every amount, its formula, and how it rolls into totals — make each derived number reproducible |
| Evidence list | Fixed numbering (证 1 … 证 N) with source and purpose, reused by every document |
| Procedural timeline | Every dated step, in order, with the document that records it |
| Operative text | Judgement/decision text to be quoted verbatim by later documents |
| Legal citations | The list of statutes that may be cited, with their 主旨; **never invent article numbers** |
| Writing rules | Style, amount/date formats, length bands, banned content, closing disclaimer line |

Design the money chain so a reader can verify it: `A − B = C`, `C + D = E`, `E × 70% = F`.
Also fix the **causal order of dates** (see pitfalls) — the baseline is where that gets decided.

## Phase 2 — Parallel authoring by subagents (delegation contract)

Fan out 3 subagents per batch (see `delegate_task`), one per 卷宗 group, each writing 3–5 files.

Every task's context MUST contain:
1. **The absolute path of the baseline file** and an instruction to `read_file` it first — children know nothing of your chat. Also pass the **paths of the specialist / third-party documents the new files must not contradict** (`08-第三方专业意见/`: 鉴定意见书、监理月报摘录、结算审核报告). A child adding a 证据材料 pack from the baseline alone restates specialist conclusions from memory and drifts (a 15-day delay restated as 12, a 1,520,000.00 修复费用 as 1,500,000). Cheapest preventive: require it to build a 「必须对齐的数字」 table from the specialist docs *before* drafting and to quote that table in its report.
2. "All amounts/dates/IDs/names must be copied verbatim; do not rewrite or invent; anything not covered may be filled in plausibly but must not contradict."
3. Exact output directory + file names, length bands, style rules (体裁、术语、金额两位小数+大写、日期格式).
4. The closing disclaimer line to append to every file.
5. Anti-fabrication rules: no real firms/judges/entities; no invented statute numbers.
6. A completion contract: `ls -l`/`wc -c` the files, then report **absolute paths + byte counts**. Also require the child to **paste the raw tool output** of its verification run — a summary like "checked, all consistent" is not evidence (see Pitfalls).
7. **The governing drafting skill by name, plus its verifier command by absolute path.** Say, e.g., "follow `legal-casefile-drafting` (05/06 卷宗骨架见 `references/appellate-stage-filings.md`); before reporting, run `python <skills>/legal/legal-casefile-drafting/scripts/verify_casefile_consistency.py <file> --blacklist 泽信,正衡`". A child that is not told this hand-rolls an ad-hoc inline check — this session's appeal-stage children did exactly that, and so skipped the CJK word-count band, the 大写金额 check, the missing-two-decimals WARN and the blacklist scan. State the length band in **CJK characters** and say outright that `wc -c` is ~3× inflated for Chinese, or the child will report bytes as 字数.
8. **Which document types are new vs. already on disk**, and one line of 镜像关系 (who attacks/defends each 争点). Children otherwise re-derive the case posture and produce filings that argue the wrong side.

Children's self-reports ("all values verified consistent") are **claims, not evidence** — they
routinely miss a mismatch. Always re-check on disk yourself (Phase 3).

## Phase 3 — Consistency gates (the part that actually makes it usable)

Run `scripts/consistency_check.py <root>` and fix what it surfaces:

- **Money distribution** — list every amount and where it appears. Amounts appearing in only one file are usually invented detail; a *critical* amount appearing in 1–2 files means it was not propagated.
- **Identifier lexicon** — case numbers, contract codes, evidence numbers, bank accounts, names, law-firm names. Each must have exactly one spelling.
- **Arithmetic closure** — recompute every stated total/derivation. See pitfalls: a figure that cannot be reproduced from its own stated period and rate is the single most common defect.
- **Date-chain causality** — every dated step must be possible after its precondition.
- **Banned-content scan** — real institutions, real case-number prefixes, placeholder residue.

Then read back the **critical documents** (judgement, contract summary, ledger, execution papers) and confirm their key figures match the baseline character-for-character.

## Phase 4 — Multi-format export

- **FAQ pairs**: hand off to `knowledge-base-faq-authoring` (WeKnora-style schema, part-module
  authoring, three-format export, its own validation).
- **Word**: `scripts/md2docx.py <md ...>` (or its built-in file list). Requires `python-docx`
  (`pip install python-docx typing_extensions`). Chinese text needs the eastAsia font element set
  per run, otherwise the font silently falls back.
- **Manifest**: generate `资料集文件清单.md` from the real tree so counts/sizes in the README can
  never drift from reality.

## Phase 5 — Final verification

`scripts/verify_all.py <root>` — assertion groups with a **non-zero exit code**, so the corpus
can be re-verified after every edit: arithmetic closure, date chain, distribution of key figures
across documents, compliance spot-checks. Add project-specific assertions at the marked section.

**Regenerate every derived artifact after any upstream edit** (FAQ four formats, Word, manifest),
then re-run the verifier. Hand-patching an export is how a corpus acquires its first silent split.

## Pitfalls

- **A derived number that cannot be reproduced.** A subagent wrote "interest 428,650.32, calculated to 2024-12-01" while the period implied roughly twice that. Nobody notices until a reader multiplies. **Rule: every computed figure must be reconstructible from the stated base, rate and period — pick round periods (whole days) and verify with the checker.** Fix by changing the figure *and* the whole downstream chain (execution target, receipts, fee calculations), not just the one cell.
- **A procedural date that precedes its own precondition.** Applying for enforcement 16 days before the performance deadline expired. Decide the order once in the baseline (judgement → service → deadline → penalty interest start → enforcement filing) and propagate.
- **Category coverage gaps in the baseline.** A spec saying "12 items in 4 categories" but listing only 10 IDs → the subagent quietly invents the remaining ones, and now two documents disagree on membership. Make the categories sum to the stated total in the baseline, and check the sum after writing.
- **Two competing dates for the same document class** (a reminder letter dated 11-08 in one place, 11-20 in another). Reconcile in the baseline and add the exception as explicit prose ("a first notice was emailed without a signed receipt; the formal date is 11-20"), instead of leaving both versions live.
- **Naive placeholder scanners cry wolf.** Flagging `1202 xxxx xxxx 886` (redacted account) or 「（略）」 (legitimate brevity in an extract) as unfilled placeholders. Scope the pattern — skip x-runs adjacent to digits — and keep a reviewed allowlist rather than deleting real redaction.
- **Trusting a child's "verified" summary.** Re-stat the files and re-run the arithmetic yourself; a batch report can claim consistency and still be wrong (this session's report was right about the files and wrong about a number's verifiability).
- **Fabricating statutory citations.** Cite a statute by name + 主旨 and say so in the README ("verify article numbers against the current consolidated text") rather than guessing numbers.
- **Double-indexing the same content** by shipping Markdown and Word into the same KB import. Separate folders, explicit note in the README.
- **Letting the README carry counts/sizes typed by hand** — generate the manifest from the tree, and reference it from the README.
- **Treating 补全 / 扩展 as content-only.** It is three axes at once: missing content files
  (grep the corpus' own index — evidence list, 证据目录, ToC — and diff it against the files
  that exist, so the gap list is measured rather than guessed), additional **formats**
  (Word, image-only PDFs), and additional **FAQ entries** covering the new material. Deliver
  all three and say which axis you did not cover, if any.
- **Revising the taxonomy after documents exist.** Fixing a category in the baseline (a
  2-item sub-range inside a 12-item set) leaves the *already written* documents carrying the
  stale scope, and any document that enumerates the set no longer sums to the stated total.
  The repair is a global sweep, not a spot fix: grep the old form corpus-wide, fix every hit,
  **fix the derived sentences too** (a "依据 BG-004" must become
  "依据 BG-003、BG-004、BG-005" once the mapping changes), add an authoritative mapping table
  to the baseline ("if any document disagrees, this table wins"), and then add an assertion
  that the old form is absent. One revision like this touched 19 files / 32 places.
- **Improvising mass replacements.** Write a re-entrant fixer script instead of editing files
  one by one: explicit old/new pairs, `--dry-run` first, per-file hit counts printed, a
  "file not matched" warning so silent no-ops surface, and the tooling directory excluded so
  the fixer cannot rewrite itself. Then regenerate every derived artifact and re-run the
  verifier — a sweep that fixes text but leaves stale `.docx`/JSON behind has fixed nothing.
- **Losing a regeneration step to an open file.** Word/WPS holds a lock and `doc.save()`
  raises `PermissionError`; catch, skip, list the locked file, and state whether its source
  changed (if not, the existing artefact is still current). Export-stage API gotchas
  (reportlab `setCharSpace`, CJK font registration, pymupdf rasterisation) are collected in
  `references/scan-pdf-and-ocr-variants.md`.

## Support files

- `templates/fact-baseline.md` — skeleton of the canonical fact baseline (all nine blocks, with the money-chain and date-chain sections called out).
- `references/legal-case-dossier-layout.md` — the 11-folder legal dossier layout, per-folder document lists, content conventions, and the worked example's exact defect list and repairs.
- `references/scan-pdf-and-ocr-variants.md` — the fourth delivery form: when to ship a scan-style facsimile vs. an image-only (no text layer) raster twin, which documents deserve each, the reportlab/CJK/pymupdf gotchas, and how to verify the raster variant really has no text layer.
- `scripts/consistency_check.py` — money-frequency / identifier / banned-word / placeholder scan over a corpus tree, with the false-positive handling built in.
- `scripts/verify_all.py` — assertion harness with exit code: arithmetic closure, date chain, figure distribution, compliance; project facts go in a marked section.
- `scripts/md2docx.py` — Markdown → Word converter (headings, tables, bold, eastAsia fonts) for the realistic-document delivery form.
- `scripts/make_scan_pdfs.py` — JSON-spec → facsimile PDF renderer (paper tint + noise, micro-rotation, grid tables, red seals, handwritten signatures) with `--raster` producing the no-text-layer OCR twin.
