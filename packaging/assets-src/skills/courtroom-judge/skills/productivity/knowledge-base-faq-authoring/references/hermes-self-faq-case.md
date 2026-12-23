# Worked example — the "Case Orchestrator" self-FAQ

Task: *"帮我做一份你自己的文档，常见问题，FAQ，用于知识库问答"* — a FAQ **about the agent
itself** (its capabilities, limits, data flow, config), structured for knowledge-base
ingestion. Delivered as two files into a dedicated folder:

| File | Shape |
|---|---|
| `Case-Orchestrator-FAQ.md` | 343 lines / ~17 KB, 10 H2 sections, 33 `### Qn.` blocks |
| `Case-Orchestrator-FAQ.jsonl` | 33 pairs, fields `id / section / question / answer / source` |

Folder convention used: `C:/Users/<user>/Documents/Case-Orchestrator-FAQ/`, both files
delivered with `MEDIA:` links plus a file table and verified counts.

## Evidence gathered before writing (all non-interactive)

| Fact written into the doc | Where it came from |
|---|---|
| Product + version + build (`v0.20.0`, build `0.20.0-cn.9`), install dir, Python version | `<cli> --version` |
| Current model/provider (`deepseek-flash` / DeepSeek), configured credentials, auth state | `<cli> status` |
| Config home path, profiles present (`default`, `civillawyer`, `office`, `test1`) | listing the app home dir; `profiles/` |
| Skill/library inventory and counts (79 skills, 14 categories) | `find <home>/skills -name SKILL.md`, grouped and counted in Python — never eyeballed |
| Enabled vs disabled feature switches (19/27 on this platform) | the tool-config picker's list, read once |
| Slash commands / flags quoted in the doc | the bundled `hermes-agent` skill's `references/slash-commands.md` |

Interaction pitfalls seen while gathering:

- The tool-config picker is an **interactive menu**: invoked without a PTY it printed
  the menu, waited for input, and died at the 120 s timeout. Read the config source
  instead of re-running it.
- A bare `config` parent command printed usage and exited non-zero
  (`invalid choice: 'list'` → the subcommand is `config show`).

## Writing the file when no file-writing tool is in the toolset

The session had only `terminal` (no write/patch tool), so the Markdown was written
with quoted heredocs. The first attempt sent the whole ~14 KB document in a single
`cat > file << 'MDEOF'` call and bash failed with:

```
/usr/bin/bash: -c: line 4: unexpected EOF while looking for matching `''
```

The heredoc syntax was fine — a 1-line heredoc test passed immediately afterwards.
The trigger is **payload length**, not quoting. The working pattern:

1. `mkdir -p <dir>` + `cat > <dir>/File.md << 'PART1'` … `PART1`  (~5 KB chunk)
2. `cat >> <dir>/File.md << 'PART2'` … `PART2`, then `PART3`, `PART4`
3. After each chunk: `wc -c <file>` and `tail -2 <file>` to confirm it landed
4. Final check: `wc -l -c`, `grep -c '^### Q'`, `grep -c '^## '`

Keep the delimiter single-quoted so backticks and `$(…)` in the content stay literal.

## The converter bug this skill's script fixes

v1 of the parser appended every line after the last `### Q33.` heading, so Q33's answer
absorbed the troubleshooting table, the glossary, the tool appendix **and** the footer.
It slipped past a first inspection because the leak markers tested for
(`故障速查表`, `术语表`) were themselves section *headings* — which were skipped — while
the tables and prose underneath them were not.

Fix: gate appending on state — set `in_answer = True` on a question heading and
`in_answer = False` on **any** `## ` heading or non-question `### ` heading; also treat a
`---` rule as an answer terminator. Then verify with markers that appear only in the
*body* of trailing sections (`未启用（可按需开启）`, glossary rows), not their headings.

Verification that caught it and confirmed the fix:

```python
rows = [json.loads(l) for l in io.open("FAQ.jsonl", encoding="utf-8")]
assert len(rows) == 33
assert not any("未启用（可按需开启）" in r["answer"] for r in rows)   # no leakage
assert not io.open("FAQ.md", encoding="utf-8").read().startswith("\ufeff")  # no BOM
```

## Reusable section skeleton that worked

1 基本认知 · 2 能力范围 · 3 使用方式 · 4 技能系统 · 5 记忆与上下文 · 6 数据与安全 ·
7 配置与运维 · 8 限制与边界 · 9 故障速查表 · 10 术语表 · 附：已启用的工具集

Sections 6–8 carried the highest value for a KB bot (data flow to the model vendor,
secret placement in `.env` vs `config.yaml`, confirmation prompts, backup/restore,
profile isolation) and were the ones the FAQ would not have had without explicit
grounding commands. The "限制与边界" section deliberately separates *unable to do*,
*may hallucinate*, and *verify before shipping output*.

## Deliverable-message shape the user got

File table (name / what it is / size or count) → trimmed section outline → "质量说明"
bullet list naming the evidence commands and the fixed defect → 2–4 concrete offers
(Word/PDF export, domain-specific variant, save pipeline as skill). Verified numbers
were quoted from tool output (`33` pairs, `17 KB`, `79` skills/`14` categories), never
estimated.
