---
name: law-firm-oa
description: Law-firm OA filing, contract three-field GUID sync, stamping/archiving preflight, and semi-automated OA/conflict-check runner (element-templatesHybridSystem JTN closure).
---

# Law-Firm OA Skill (`law-firm-oa`)

- Entry: `scripts/oa_cli.py` (single-process runner reading stdin JSON `{action, payload, credentials, timeoutMs}` and emitting JSON progress lines `{stage, status, detail}`).
- Actions: `lookup-case-guid`, `sync-fields`, `create-draft`, `stamp-archive`, `open-oa`, `conflict-check`.
- Reference closure: `scripts/jtn/` (verbatim copy from `element-templatesHybridSystem`, licensed under **MIT + Additional Restrictions** — see `LICENSE.txt` and `SOURCE.md`).
- Credentials are injected strictly through stdin JSON for the current invocation only and must never appear in argv, stdout, stderr, or artifacts.
- External court/official submissions must always be performed manually by the lawyer.
