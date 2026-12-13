---
name: legal-sidecar-navigate-wiki
description: "Use when the user explicitly asks to browse or navigate a configured legal-sidecar Living Wiki, read a derived page, inspect links, or browse a kind; trigger for Wiki navigation, not evidence citation or mutation."
---

需用户已有该系统并经现 MCP 显式配置，技能自身不创建权限。以下外部配置仅供参考，禁止 shell 绕写。导航不是证据。源版本变更标 stale。写入仅提案，须当前用户明确确认，memory 仅经 MEM-01，未接入不可用。

# Navigate the Living Wiki

Use `knowledge_support` with `operation=wiki` and one explicit action: `page`, `backlinks`,
`outlinks`, `local_graph`, `browse_kind`, or `recent_changes`.

1. Resolve exactly one admitted `wiki_path` or `knowledge_id` for page and link actions. Use a
   bounded `limit`, cursor, scope, and maximum sensitivity.
2. Treat pages, links, Canvas views, and rankings as derived navigation only. Follow canonical
   revision IDs and call `operation=verify` before relying on a claim.
3. Keep source-derived evidence, autonomous knowledge, and Wiki navigation distinct. Do not mix
   read planes by default or write files.
