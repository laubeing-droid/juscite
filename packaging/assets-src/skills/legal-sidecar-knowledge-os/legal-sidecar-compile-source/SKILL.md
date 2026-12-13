---
name: legal-sidecar-compile-source
description: "Use only when the user explicitly asks to compile an admitted legal-sidecar Source Revision into governed Knowledge Objects or a Living Wiki; trigger for source compilation and semantic ingestion, not ordinary retrieval or background learning."
---

需用户已有该系统并经现 MCP 显式配置，技能自身不创建权限。以下外部配置仅供参考，禁止 shell 绕写。导航不是证据。源版本变更标 stale。写入仅提案，须当前用户明确确认，memory 仅经 MEM-01，未接入不可用。

# Compile an Admitted Source

Require a user-selected Source Revision and `confirm_no_case_data=true`.

1. Ask the owner to obtain the read-only handoff with `legal-sidecar knowledge compile handoff
   --source-revision-id <exact-id>`. Verify that it names `knowledge_support` and
   `knowledge_sink`, includes no grant, performed no write, and reports the exact Source status.
   Then read with `knowledge_support`: use `operation=source` to identify the exact revision and
   `operation=compilation` with `compilation_action=list_uncompiled` or `profile`.
2. Require a separately owner-created, scope-bound Grant for `knowledge_sink`. Never create,
   widen, inspect, or copy a Grant.
3. Use the explicit sink lifecycle: `begin_compilation`, `stage_semantic_observations`,
   `freeze_semantic_inventory`, `finalize_semantic_compilation`, `validate_compilation`,
   `commit_compilation`, then `resume_compilation` with projection requested. Supply fresh
   idempotency keys.
4. Let legal-sidecar validate identity, source binding, provenance, lifecycle, and authority. Never
   write Markdown or databases directly, invoke a model automatically, or promote a draft.
5. Verify the committed revision and report partial status, gaps, conflicts, and projection state.
