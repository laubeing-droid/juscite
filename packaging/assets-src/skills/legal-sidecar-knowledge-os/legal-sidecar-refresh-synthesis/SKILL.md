---
name: legal-sidecar-refresh-synthesis
description: "Use only when the user explicitly asks to refresh a stale or invalidated legal-sidecar Synthesis after source, knowledge, or relation changes; trigger for governed synthesis refresh, not ordinary query or automatic learning."
---

需用户已有该系统并经现 MCP 显式配置，技能自身不创建权限。以下外部配置仅供参考，禁止 shell 绕写。导航不是证据。源版本变更标 stale。写入仅提案，须当前用户明确确认，memory 仅经 MEM-01，未接入不可用。

# Refresh a Governed Synthesis

Require explicit user direction, `confirm_no_case_data=true`, and the exact stale task.

1. Read `knowledge_support` with `operation=synthesis` and `synthesis_action=list_stale`, then
   inspect status, coverage, source revisions, and verification gaps.
2. Require a separately owner-created Grant for `knowledge_sink` (or an explicit owner CLI
   action) covering only this refresh and its scope. Never create, widen, inspect, or copy it.
3. Run `begin_synthesis_refresh`, stage a closed plan with exact revision and relation evidence,
   then `validate_synthesis_refresh`, `commit_synthesis_refresh`, and `resume_synthesis_refresh`.
   Use fresh idempotency keys and preserve unresolved duties.
4. Do not invoke a model automatically, invent provenance, write Markdown directly, or promote a
   draft. Report committed, pending, partial, or blocked status exactly.
