---
name: knowledge-base-faq-authoring
description: "Use when authoring FAQ / KB docs, incl. industry-specific."
version: 1.2.0
author: Case Orchestrator + Hermes curator
license: MIT
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [faq, knowledge-base, rag, documentation, jsonl, json-export, grounded, chunking, domain-faq, compliance, faq-schema, weknora, plain-text, encoding]
    related_skills: [grounded-citations, docx, pdf, case-dossier-corpus-authoring]
---

# Authoring FAQ / Knowledge-Base Documents

Produce a FAQ or knowledge-base document **about a real system** (an app, an agent,
an internal tool, a service) that will be ingested into a knowledge base for Q&A
(RAG, help-desk bot, internal training). The deliverable is not prose — it is a
retrieval-ready artifact with verified facts and a machine-readable export.

## When to use

- "帮我做一份 XX 的文档 / FAQ / 常见问题，用于知识库问答"
- "write a FAQ for our product / for yourself, for the knowledge base"
- A support doc, onboarding doc, or help-center article that will be chunked and
  embedded rather than read cover-to-cover.
- Refreshing an existing KB doc after the system changed (version bump, new model,
  new skills/tools).
- Retargeting an existing FAQ at a **KB platform's own import schema** — the user
  attaches a sample entry and says 「按这个文件的格式整理」 (see Phase 7).
- Producing a **plain-TXT cut with no markup or special symbols**, or the same text in
  a specific encoding for a legacy system (see Phase 8).

Not for: one-off explainers, blog posts, or free-form narrative docs.

## Hard rules

1. **Every factual claim is grounded in observed evidence.** Run the version/status
   commands, read the real config, count the real items. Never write a spec sheet
   from memory or from upstream marketing. If you cannot verify it, either omit it
   or label it explicitly as unverified.
2. **Mark volatile values as volatile.** Version numbers, model names, item counts,
   and feature switches change. Put them in one "environment" table with a note like
   "counts drift with use; trust the live environment", and add a footer telling the
   reader to update those entries on change.
3. **One answer per question, fully self-contained.** No "as mentioned above". A
   chunk pulled alone must answer its question completely. No pronouns pointing at
   other chunks.
4. **Human doc + machine exports, one source of truth.** Markdown for humans, plus
   the machine-readable exports (`.jsonl` and `.json` and `.csv` — see Phase 5) generated
   *from* the Markdown. Never hand-maintain parallel copies that can diverge.
5. **State scope and limits in the doc itself.** Include "what it cannot do", the
   accuracy caveat, and — for any professional domain (legal, medical, financial) —
   an explicit "does not replace a licensed professional" line. Never let the doc
   imply a credential the system does not have.
6. **Write in the user's language.** For a Chinese-speaking user the doc, headings,
   and delivered summaries are Chinese; keep identifiers, commands, and API names in
   their original form.

## Workflow

### Phase 1 — Ground the facts (do this first, never skip)

Collect evidence with non-interactive commands only, then keep it beside you while
writing. Typical evidence for a software system:

| Need | Command / source |
|---|---|
| Product + version + build | `<cli> --version`, `<cli> version` |
| Provider / model / credentials configured | `<cli> status` |
| Config settings | `<cli> config show` (read the config file directly if allowed) |
| Installed capabilities + counts | list the skills/plugins/modules directories and count |
| Enabled vs disabled feature switches | the feature/tool config file or a `--help`-visible list |
| Paths (config home, data, logs, sessions) | the status/config output |

Pitfalls when gathering:
- Interactive wizards hang a non-PTY call and burn the timeout. If a command shows a
  picker/menu instead of printing, read its config file or `--help` output instead —
  do not re-run it hoping for a different result.
- A bare parent command may just print usage and exit non-zero; use the explicit
  subcommand (`config show` rather than `config`).
- Count items programmatically (glob/find + count), then quote the number in the doc;
  do not eyeball a directory listing.

### Phase 2 — Outline before writing

Default skeleton for a system FAQ (rename/extend to fit, keep it at class level):

1. 基本认知 / What it is — identity, how it differs from the obvious alternative
2. Environment / deployment reality table (version, paths, model, counts)
3. Capabilities — what it can do, each answer concrete with examples
4. How to use it — start, configure, common commands table, interrupt/redirect
5. Extension system (skills/plugins) — what it is, what's installed, how to add
6. Memory / state / context — what is kept, where, how to inspect and delete
7. Data & security — where data goes, secrets handling, confirmation prompts
8. Configuration & operations — file map, backup/restore, isolation, updates
9. Limits & boundaries — what it cannot do, accuracy caveats
10. Troubleshooting table + glossary

Sections 7–9 are the ones users actually need and the ones a writer is tempted to
omit. Never drop them.

### Phase 2b — Domain / audience re-orientation (doc is for one profession)

Triggers: 「我需要在 FAQ 中强调他是给律师（医生／财务／教师）用的工具，要结合行业
特点和痛点设置问答」, "rewrite it for our team", "make it about *our* work, not the
tool's features", or any request to swap the organising axis.

Recognise the signal correctly: **the existing doc is not wrong, it is
audience-agnostic.** The user does not want answers edited — they want a different
organising axis. So this is a restructure, not a copy-edit. Do not sprinkle the
profession's name through the feature outline; rebuild the outline around their work.

What changes:

| | General version | Domain version |
|---|---|---|
| Axis | the system's features | the reader's daily pain points |
| Opens with | "what it is / how it differs" | "what it is *for them* / what it is not" |
| New chapters | — | 痛点→能力映射、分场景问答（按业务线）、行业合规与责任 |
| Red lines | a line inside "limits" | **its own chapter** |
| Length | baseline | roughly 1.5× |

Outline that worked (adapt the middle, keep the ends):

1. 定位与适用对象 — who it is for; how it differs from the two things the reader
   already uses (their licensed database / a plain chatbot); **"cannot replace the
   professional" answered head-on**
2. 痛点与能力映射 — one wide table, left column = real complaint, right = concrete act
3. 场景问答 A — the reader's main workstream (for legal: 诉讼与争议解决)
4. 场景问答 B — the second workstream (非诉/合同/顾问)
5. 能力详解 — what an Agent is, one fully narrated end-to-end task, memory, skill
   capture, scheduling, parallelism, system integrations (say what needs custom work)
6. 行业合规与职业责任 — see below
7. 上手与使用 — entry points, "make it follow our templates", commands, interrupt
8. 配置与运维 — file map, backup, isolation, updates, troubleshooting pointer
9–11. 边界 / 故障速查 / 术语 + appendices

Non-negotiables for this pass:

- **Every pain-point answer cuts the same line**: what the tool does (machine labour)
  / what the professional still must do (judgement) / what stays their responsibility.
  Repeat it per answer — never let one answer imply the tool decides something of
  professional consequence.
- **A dedicated compliance chapter** whenever the profession is regulated (legal,
  medical, financial): confidentiality, where data actually goes vs where it is
  processed, a de-identification checklist, client/team isolation, who carries
  responsibility for output, fabrication risk and its counter-measures, and an
  explicit red-lines list (no un-de-identified material to a cloud model, no forged
  evidence or documents, no bypassing access controls/paywalls, no fabricated
  citations, nothing outbound without professional review).
- **Answer the adjacent question the reader will ask next** — "can it query the
  licensed database we pay for?" The honest answer is no (no bypassing login /
  subscription / paywall), and connecting it is custom work, not out of the box.
  Saying this builds more trust than implying capability.
- **Do not promise savings.** Batch mechanical work = real savings; judgement-heavy
  drafting = an editable first draft. Say which is which.
- Append a **"ten commands you can copy"** appendix and a **"which of our existing
  capabilities map to your scenarios"** table — these are what get used after the
  first read.
- **Write the domain version as a new file** next to the general one, with a
  distinguishing stem (e.g. `…-律师场景FAQ.md`). Tell the user both exist and offer to
  prune the older one; never silently overwrite work they already shipped.

Worked example, with the mapping table rows, the compliance chapter's question order,
and the honesty lines that must appear: `references/lawyer-domain-faq-case.md`.

### Phase 3 — Write the Markdown

- Header blockquote stating: purpose, subject, **evidence source** ("facts taken from
  the live environment, not marketing"), version basis, and recommended chunking
  granularity.
- Each question is an H3 with a stable id: `### Q1. <question>` — consecutive
  numbering across the document, so the JSONL export has stable ids.
- Answers use short paragraphs, tables for anything comparative, and fenced or inline
  code for commands. Tables are fine as answers and survive chunking.
- Separate sections with `---` and no other horizontal rules inside answers; the
  converter treats `---` as an answer terminator.

### Phase 4 — Write the file

If the session has a dedicated file-writing tool, use it. If not, write through the
terminal with quoted heredocs, **in chunks**:

- First call: `mkdir -p dir` then `cat > dir/File.md << 'PART1'`, then append with
  `cat >> dir/File.md << 'PART2'`, `PART3`, … Each chunk ~3–5 KB.
- Keep the delimiter quoted (`<< 'PART1'`), otherwise backticks and `$(…)` inside the
  content get executed by the shell.
- Very long single heredocs can be truncated mid-command, which bash reports
  misleadingly as `unexpected EOF while looking for matching '` — the symptom is
  length, not a quoting mistake. Split into smaller appends and carry on.
- After each chunk, cheaply confirm progress: `wc -c <file>` and `tail -2 <file>`.
- Avoid backslash Windows paths in prose; use forward slashes (`D:/soft/...`).

### Phase 5 — Export the machine-readable version, then verify

Run the bundled converter instead of hand-writing the pairs. **It emits three formats
from the one Markdown — do not pick one:**

```
python scripts/md_qa_to_jsonl.py FAQ.md            # writes .jsonl + .json + .csv
python scripts/md_qa_to_jsonl.py FAQ.md --check    # validate only, no files written
python scripts/md_qa_to_jsonl.py FAQ.md --formats jsonl
```

| Format | Shape | Who consumes it |
|---|---|---|
| `.jsonl` | one JSON object per line, no enclosing array | default import format for LangChain / LlamaIndex / Dify / FastGPT and most RAG pipelines |
| `.json` | single JSON array, indented | platforms whose upload box only accepts a whole array |
| `.csv` | table, UTF-8 **with** BOM | humans proof-reading in Excel (BOM is what makes Chinese render) |

**Never rename between them.** `mv FAQ.jsonl FAQ.json` fails with an "Extra data" parse
error — JSONL is not a JSON array with a different extension. Ship the formats and say
which is which in the reply; the user's follow-up question 「是让我改成 .json 吗」
means the delivery message under-explained it. Also copy the converter into the
deliverable folder so content edits are one command to re-export.

The converter is leakage-safe (an answer ends at the next heading, so troubleshooting
tables, glossaries, and appendices can never bleed into the last question's answer),
re-reads every file it wrote and cross-checks that the three record counts agree, and
flags a BOM where one does not belong.

Then verify and report real numbers — never say "33 questions" unless a command said so:

- pair count from the script output; question count in the Markdown (`grep -c '^### Q'`);
  section count (`grep -c '^## '`) — the three must agree.
- encoding: UTF-8 **without BOM** for `.md`/`.jsonl`/`.json` (a BOM breaks KB ingestion
  and some CLIs); the `.csv` is the one file that *should* have a BOM.
- no answer contains a section heading or a glossary/troubleshooting row.
- every answer non-empty; ids unique and consecutive; JSONL parses line by line when
  read back.

### Phase 6 — Deliver

- Save to a dedicated folder, not loose in the home directory: `<docs>/<Subject>-FAQ/`
  with the `.md` and every export side by side.
- Reply with: a **format table** (file / format / when to use it), the section outline,
  the regeneration command, and 2–4 concrete offers (Word/PDF export, domain-specific
  variant, save the pipeline as a skill).
- Ask which KB platform they actually use and offer to reshape the schema to it
  (e.g. `{"instruction":…,"output":…}`, Q/A columns, chunk-size tweaks). Doing this
  unprompted prevents a second round-trip.
- Report the verification numbers explicitly; if something failed, say what the tool
  actually returned.

### Phase 7 — Convert to the platform's own FAQ-pair schema (user supplied a sample)

Trigger: the user attaches an example file — 「你能不能把文档按照这个文件的格式整理」.
**Treat the sample as the contract**: same field names, same field order, same shapes.

The shape that shows up in the field (WeKnora-style FAQ import):

```json
[
  {"standard_question": "什么是 …？",
   "answers": ["答案句 1", "答案句 2"],
   "similar_questions": ["同义问法 1", "同义问法 2"],
   "negative_questions": [],
   "tag_name": "产品介绍"}
]
```

| Field | Shape | Authoring rule |
|---|---|---|
| `standard_question` | str | One crisp canonical question. Move the source heading's long/compound wording into `similar_questions`. |
| `answers` | list[str] | Standalone display sentences — **rewritten, never mechanically split** (see below). |
| `similar_questions` | list[str] | 3–4 colloquial phrasings the reader would actually type (`能帮我审合同吗？`). |
| `negative_questions` | list[str] | **Sparse by design.** `[]` is legitimate and often correct. 0–2, only for genuinely confusable questions. |
| `tag_name` | str | The reader's business vocabulary (`产品定位 / 诉讼场景 / 保密合规`), not doc section ordinals. |

Hard rules:

1. **Diff the key order against the sample mechanically** before delivering — load both
   files and compare `list(item.keys())`. Humans cannot eyeball this reliably.
2. **Rewrite `answers` sentence by sentence.** Splitting paragraphs on blank lines
   produces dangling lead-ins (`它能做：`, `重要纪律：`) and **silently drops tables** —
   rows starting with `|` yield nothing, so table-based answers ship as a single orphan
   line. Tables must become declarative sentences (`能做：提取全部条款并按类型归集…`).
   Reuse the same rewritten sentences for the plain-TXT pass (Phase 8) so both artifacts
   share one text.
3. **Author the pairs as numbered part modules, not as one giant JSON**: `partA.py` /
   `partB.py` / `partC.py` (~18 entries each, a `DATA = [...]` list per file), plus a
   merge script and a verify script. Editing a Python list and re-running beats hand-
   maintaining a 2 000-line JSON. `scripts/pairs_to_faq_schema.py` does the assembly,
   field projection, and validation (`--example` for the contract, `--check` to validate
   an existing file, `--expect N` to assert the count).
4. Report the stats you can actually measure: entry count, tag distribution, total
   answer sentences, similar/negative totals, and the residue check result.

Verification before delivery: key order/type per entry, no duplicate
`standard_question`, no Markdown residue (`**`, `|---`, `<br>`, tab, leading `|`),
every `answers` non-empty, and the tag distribution printed.

Detail, mapping worked example, and the sanitizer decision table:
`references/kb-export-formats.md`.

### Phase 8 — Plain-TXT export (no markup, no special symbols)

Trigger: 「再转换一份纯 TXT 文档，没有特殊符号的」, or any target system that only
accepts plain text (legacy help-desk, ticketing, an old CMS).

- **Source the body from the rewritten answer sentences (Phase 7's JSON), not from the
  Markdown.** The Markdown is full of tables and `**`; the sentence list is already
  plain — the TXT is then clean by construction instead of depending on a de-markup pass
  over complex text. Pull only the glossary/appendix (2-column tables and numbered
  lists) from the Markdown.
- Layout: title → purpose / audience / subject / important-notice lines → chapters as
  中文序号 headings (`一、产品定位`) → per question `N. 问题` then `答：` then one line per
  sentence as `（1）…`. `（）` `、` `：` `。` are ordinary punctuation — they are not
  "special symbols" and must survive.
- Sanitize with a **reviewed list**, and never a blunt character sweep (next bullet).
  Strip `*`, `` ` ``, `#`, `|`, `>`, `<`, `~`, ASCII `"`/`'`, `【】「」`; unwrap
  `**bold**`; drop blockquote markers, list bullets and `---` rules.
- **Never blind-delete `_`.** A naming rule like `日期_当事人_材料类型_序号` glues into
  `日期当事人材料类型序号` and loses its meaning. Replace `_` with `、`, and ` + ` with `、`.
- **Drop the table header row** when flattening a two-column table, or `术语：含义`
  ships as a data line.
- **Keep the ASCII that carries meaning**: version numbers (`v0.20.0`, `0.20.0-cn.9`,
  `deepseek-flash`), file paths, and slash-command names (`/help`, `/steer`). Audit what
  is left (a `Counter` of ASCII non-alphanumerics), state it in the reply, and offer a
  stricter variant only if they ask for one.
- Ship three encodings of the identical text: **UTF-8 (no BOM, default)**,
  **UTF-8 with BOM** (Windows Notepad), **GBK** (legacy/domestic systems) — use
  `errors="replace"` for the GBK copy so it cannot crash, and `\r\n` line endings.
- `scripts/plain_text_export.py` implements all of the above and audits its own output.
- Verify: assert zero blacklist characters, print the residual ASCII punctuation set,
  and eyeball the flattened glossary (that is exactly where the header-row bug shows).
- Say which encodings you shipped and what each is for; the user cannot tell them apart
  by looking.

## Pitfalls

- **Writing the doc before gathering evidence** → a plausible spec sheet with wrong
  versions and counts. Gather first; the FAQ is a report, not a proposal.
- **Hardcoding today's counts into multiple places.** One environment table, one
  footer reminder.
- **Hand-rolling the JSONL.** Duplicated content drifts immediately. Convert.
- **Skipping the `## `-heading gate in the converter** → the last question's answer
  absorbs everything after it (tables, glossary, footer). This bug is real and was
  shipped once; the bundled script fixes it, and its validation catches regressions.
- **Answers that depend on neighbors** — chunked retrieval returns them alone.
- **Covering a professional domain without the disclaimer**, or letting the subject's
  name imply a credential it does not hold.
- **Presenting feature switches as universal.** Enabled/disabled tools differ per
  platform and per profile; say "on this deployment / for this platform".
- **Treating a domain re-orientation request as a copy-edit.** Renaming the outline's
  nouns to the profession ("给律师的基本认知") produces a feature catalogue wearing a
  costume. Rebuild the axis: pain points → capability, workstream-by-workstream.
- **Shipping only `.jsonl` and leaving the format unexplained.** Expect 「是让我改成
  .json 吗」. Ship all three formats and name them in the reply (Phase 5/6).
- **Implying access the tool cannot legitimately have.** If the reader asks whether it
  can query their paid database, the answer is no — not "with a bit of setup, maybe".
  Paid/logged-in/paywalled content is off-limits; connecting an internal system is
  custom integration work that needs interface docs and authorisation. Say so.
- **Overwriting the general version with the domain version.** Write the domain cut as
  a sibling file; keep the general one until the user says to prune.
- **A compliance chapter without an actionable checklist.** "注意保密" is decoration;
  a concrete de-identification list (what to replace, with what) plus a
  three-stage review pipeline is what gets used.
- **Letting the "cannot replace a professional" line crowd out the useful answers.**
  The reader already knows it is a tool; lead with what it *does* take off their plate,
  then draw the judgement line per answer.
- **Converting to a platform schema without diffing the sample's key order.** Field names
  are easy to guess right and order is easy to get wrong; the importer may reject or
  silently mis-map. Load both files and compare `list(item.keys())`.
- **Mechanically splitting `answers` out of the Markdown.** Table answers vanish (rows
  starting with `|` yield nothing) and fragments like `它能做：` ship as standalone
  answers. Rewrite sentence by sentence — this is authoring, not parsing.
- **Padding `negative_questions`.** An empty array is legitimate and common; a padded
  near-miss list pollutes the matcher. Fill it only for genuinely confusable questions.
- **Blunt symbol sweeps in the plain-TXT export.** Deleting every non-letter character
  turns the naming rule `日期_当事人_材料类型_序号` into glued nonsense. Map each symbol
  to what it means (`_` → `、`, ` + ` → `、`) and strip only real markup.
- **Flattening a table without dropping its header row** → `术语：含义` ships as content.
- **Over-stripping meaningful ASCII.** Version numbers, file paths and slash-command
  names must survive; audit what remains and offer a stricter variant only on request.
- **Treating "keep the old files" as implicit.** Every new representation is additive —
  never overwrite or delete a previously delivered artifact, and when the user says
  「原来的文件继续保留」 re-state the full file inventory (each format, its size, what it
  is for) at the end so they can see nothing was lost.
- **Chapters numbered by a computed ordinal that runs past the numeral table.** A
  `CN_NUM[len(list) + 1]` style lookup throws `IndexError` once the chapters outnumber
  the table — hardcode the tail headings or clamp the helper.
- **Hand-patching an export after its source text changed.** When the FAQ is derived
  from an upstream corpus (see `case-dossier-corpus-authoring`), one correction there —
  a recomputed interest figure, a shifted date — invalidates every answer quoting it.
  Re-run the generator and re-validate; never edit `.json`/`.jsonl`/`.csv` by hand, or
  the formats silently diverge and one of them ships a stale figure to the KB.
- **Assuming the Markdown must be authored first.** Writing the pairs as Python part
  modules and generating **both** the schema JSON and a human-readable Markdown from
  them is a sound variant of Phase 7 — one source, two artefacts is the actual goal of
  Hard rule 4. Whichever direction you pick, the generator must self-validate: re-read
  every file it wrote, assert field order/types, check the three record counts agree
  with the Markdown question count, and fail loudly on Markdown residue or a duplicate
  `standard_question`. Re-run it (and any downstream Word/manifest regeneration) after
  every source edit.
- **ASCII quotes inside Chinese answer strings.** An ASCII `"` inside a Chinese sentence
  closes the Python literal early, and the failure surfaces on a *later* line as the
  baffling `SyntaxError: invalid character '、' (U+3001)` — the reported line is never the
  broken one. Use 「」/（）inside the sentence, and expect this on any long part module.
- **Extending a set by editing the artefact instead of the source.** Adding 15–20 entries to
  an existing FAQ means adding a **new part module** (`partE_*.py`) and re-running the
  generator so all four formats move together; editing the generated `.json`/`.jsonl`/`.csv`,
  or the human-readable Markdown, splits the set and ships a stale figure to the KB.
- **Flagging redacted IDs as unfilled placeholders.** `1202 xxxx xxxx 886`, `D1330201xx` and
  editorial「（略）」are correct content, not residue. Whitelist the pattern in the scanner
  (skip x-runs adjacent to digits) rather than "fixing" the source.

## Support files

- `scripts/md_qa_to_jsonl.py` — leakage-safe Markdown-Q&A → KB converter. Writes all
  three formats (`.jsonl` + `.json` + `.csv`) by default, re-reads what it wrote,
  cross-checks the record counts, and validates structure (`--check` for CI-style use,
  `--expect N` to assert the pair count, `--formats` to narrow the output).
- `references/hermes-self-faq-case.md` — worked example: the Case Orchestrator /
  Hermes self-FAQ (10 sections, 33 pairs), the evidence commands used, the observed
  heredoc truncation symptom, and the parser leakage bug that was found and fixed.
- `references/lawyer-domain-faq-case.md` — worked example of the Phase-2b domain
  re-orientation: the 11-section lawyer outline (54 pairs), the pain-point mapping
  table rows, the compliance chapter's question order, the honesty lines that must
  appear, and the three-format delivery layout.
- `scripts/pairs_to_faq_schema.py` — Phase 7 assembly + validation. Projects part
  modules onto the sample's schema/field order, then checks key order, list shapes,
  Markdown residue, duplicate standard questions and empty answers; `--check` validates
  an existing file, `--expect N` asserts the count, non-zero exit on any failure.
- `scripts/plain_text_export.py` — Phase 8 plain-TXT export. Builds the body from the
  schema's rewritten answer sentences, flattens the Markdown glossary/appendix, applies
  the reviewed sanitizer, writes the three encodings, and audits its own output for
  blacklist characters plus residual ASCII punctuation.
- `references/kb-export-formats.md` — the FAQ-pair schema contract (field-by-field
  authoring rules), a worked table-answer → sentence-list rewrite, the plain-TXT
  skeleton, the encoding matrix, and the sanitizer decision table with the observed
  ASCII audit output.
