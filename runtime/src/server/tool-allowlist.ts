/**
 * B3 MCP foundation: the NAMED tool allow-list (audit
 * docs/audit/named-caliber-1.md §B1 ②-3/③) + kernel tool
 * classification for the diagnostics face (GET /v1/runtime/tools).
 *
 * B3 flip (2026-11-15): the allow decision is an EXACT-NAME list - the
 * pkulaw-/yuandian/qcc-legal- prefix regexes it replaces were allow-on-sight
 * guessing that matched NONE of the legal-domain tool names (a registered tool
 * stayed denied at the kernel = 注册了但被拒=白干). External legal-source
 * servers (B5) must ADD their exact tool names here when they land; until
 * then they stay fail-closed.
 *
 * List composition (work order B3 MCP 地基 ①):
 *  - the 11 legal-domain tool names (audit §B1 per-tool shape table);
 *  - the B2-registered juscite-gui GUI tool names (goal trio / todo pair /
 *    create_plan / the A7 user-input pair, server/gui-tools.ts);
 *  - the approval-policy-allowed KERNEL face: the EMPTY set. The 1.19.5 serve
 *    binary executes its own built-ins without asking (live forensics
 *    2026-11-15) and the kernel gives MCP calls no permission gate, so no
 *    kernel built-in is allow-listed under ANY policy (B2-2/A6
 *    guardrail-inversion ruling). Interactive approval governs juscite-gui
 *    MCP tools at the executor gate only (approval-gate.ts askToolApproval).
 *
 * Name matching: the kernel prefixes MCP tool ids with the server id
 * (`<server>_<tool>`, e.g. `juscite-gui_create_goal`). One such prefix may be
 * stripped before the exact-name match - the server id is transport detail
 * we configured ourselves (writeConfig mcp section); the TOOL NAME is the
 * decision key. A bare id that already names an allowed tool matches as-is
 * (kernels that forward MCP ids unprefixed).
 */
import { ATTACHMENT_TOOL_NAMES, CODEX_AUTH_TOOL_NAMES, DELEGATION_TOOL_NAMES, FIRST_PARTY_TOOL_NAMES, GUI_TOOL_NAMES, KNOWLEDGE_TOOL_NAMES, LEARNING_TOOL_NAMES, MEMORY_TOOL_NAMES, USER_INPUT_TOOL_NAMES } from './gui-tools.js';
import { ASKING_APPROVAL_POLICIES } from './approval-gate.js';
import { MCP_PROXY_TOOL_NAMES } from '../mcp/tool-search.js';

/** The 11 legal-domain tools (audit §B1: "18 工具名单"=7 通用+11 法律特有;
 * ROADMAP B3/B1. The skill quartet's executors live in tools/skill-catalog.ts +
 * tools/mcp-server.ts (B3-2), the document quartet in tools/document-*.ts
 * (B3-3), and the compliance/context trio in tools/{data-compliance-tool,
 * fact-verification,compress-context-tool}.ts (B3-4). The names are pinned
 * HERE first so registration and allow-list can never drift apart). */
export const LEGAL_TOOL_NAMES = [
  'data_compliance',
  'search_skills',
  'load_skill',
  'refresh_skills',
  'install_skill',
  'document_skill_execute',
  'request_document_preferences',
  'resolve_legal_document_template',
  'request_office_fallback',
  'fact_verification_finalize',
  'compress_context',
] as const;
export type LegalToolName = (typeof LEGAL_TOOL_NAMES)[number];

/** C2 知识库 14 工具 (ROADMAP B5, 2026-11-16; audit named-caliber-2.md §1 模型
 * 工具行): the exact names the original knowledge-tool-provider.js registered.
 * Executors live in tools/mcp-server.ts (HTTP-face backed) + tools/knowledge-
 * tool-output.ts; every definition carries policy:'auto' like the original,
 * so the whole family rides the approval gate per the auto semantics below. */
export const KNOWLEDGE_FAMILY_TOOL_NAMES = KNOWLEDGE_TOOL_NAMES;

/** C1 记忆四工具 (ROADMAP B5, 2026-11-16; audit named-caliber-1.md §C1 模型工具
 * 行): the exact names the original memory-tool-provider.js registered.
 * Executors live in tools/mcp-server.ts (HTTP-face backed over /v1/memory/*);
 * search/create carry the original policy:'auto' (whitelist-fallback under
 * asking policies), update/delete carry 'on-request' (park under every asking
 * policy) - the split is encoded in AUTO_POLICY_TOOL_NAMES below. */
export const MEMORY_FAMILY_TOOL_NAMES = MEMORY_TOOL_NAMES;

/** F2 学习迭代六命令 (ROADMAP B5, 2026-11-16; feature-checklist §F2): the six
 * commands the original exposed as shell IPC, now model-callable over the
 * runtime /v1/learning-iteration/* HTTP face (executors in
 * tools/mcp-server.ts). status/list/get are read-only (policy auto); queue/
 * cancel/rollback mutate the shared pipeline (policy on-request) - the split
 * is encoded in AUTO_POLICY_TOOL_NAMES below. */
export const LEARNING_FAMILY_TOOL_NAMES = LEARNING_TOOL_NAMES;

/** C4 附件三工具 (ROADMAP B6, 2026-11-16; audit named-caliber-2.md §3): the
 * attachment read face (get / read_content / diagnostics) - executors go
 * through the runtime /v1/attachments/* HTTP face; ALL THREE are read-only
 * with policy auto (no mutating attachment tool exists - uploads are user-side
 * GUI actions), so the whole family rides whitelist-fallback under asking
 * policies and parks under untrusted, like the knowledge family. */
export const ATTACHMENT_FAMILY_TOOL_NAMES = ATTACHMENT_TOOL_NAMES;

/** A8 子代理委派 (ROADMAP B7, 2026-11-16; original
 * adapters/tool/delegation-tool-provider.js): exactly one tool - delegate_task,
 * policy 'auto' (original defineTool table), executor through the runtime
 * /v1/runtime/delegation/* HTTP face. Named in the allow-list FIRST (the B3
 * lesson: registration and allow-list can never drift apart). */
export const DELEGATION_FAMILY_TOOL_NAMES = DELEGATION_TOOL_NAMES;

/** K3 Codex 账号模式 (ROADMAP B7, 2026-11-16): the codex account login flow
 * as model-callable tools - executors go through the runtime /v1/runtime/auth/*
 * HTTP face (the CodexAuthManager + codex app-server RPC live there). status
 * is read-only (policy auto, rides AUTO_POLICY_TOOL_NAMES below); login/logout
 * mutate the shared account state and carry NO auto entry - they park under
 * every asking policy (same discipline as memory_update/delete and the F2
 * mutating trio). Named in the allow-list FIRST (B3 lesson: registration and
 * allow-list can never drift apart). */
export const CODEX_AUTH_FAMILY_TOOL_NAMES = CODEX_AUTH_TOOL_NAMES;

/** 批3-01 一方 24 工具 (issue #3① EXACT-NAME 注册面): the original
 * firstPartyServer.js 六 server / 24 工具的 EXACT 名（清单与执行面归属见
 * gui-tools.ts FIRST_PARTY_TOOL_NAMES 注）。executors = tools/
 * firstparty-tools.ts（juscite-gui 同一 stdio server），全部经既有链注册：
 * 本表具名放行 + AUTO_POLICY_TOOL_NAMES 劈分 + approval-gate policy 面。
 * policy 劈分：23 个只读面 auto（清单/读取/检索/分页/池内重排）；
 * update_research_record 持久化研究记录 = on-request（记忆 update/delete、
 * F2 变更三元同款——park under every asking policy）。 */
export const FIRST_PARTY_FAMILY_TOOL_NAMES = FIRST_PARTY_TOOL_NAMES;

/** 批3-01 officecli 直连注入 (issue #3③; opencode.json mcp 段
 * `officecli` 条目, 原版 buildOfficeCliJusciteMcpServer 同款二进制 `mcp`
 * 子命令): the binary's model-facing tool id as the kernel prefixes it
 * (`<server>_<tool>` = `officecli_officecli`; SKILL.md 证据链 mcp_officecli_
 * officecli 同名) plus the bare unprefixed form (kernels that forward MCP
 * ids unprefixed - header 口径). Named HERE first (B3 lesson: registration
 * and allow-list can never drift apart). NOT in AUTO_POLICY_TOOL_NAMES:
 * officecli 写 Office 文档（开世界操作），asking policies 下永远过审批门。 */
export const OFFICECLI_TOOL_IDS = ['officecli_officecli', 'officecli'] as const;

/**
 * B5: external MCP sources are exposed through the runtime's own local MCP
 * server (tools/mcp-server.ts). Their tool names are added here as EXACT names
 * at catalog-settlement time (`registerExternalToolNames`) - the named-list
 * discipline stays: no prefix or shape guessing, only names the provider
 * actually listed from a configured server. The BM25 meta tools are static
 * exact names (they exist whenever the catalog face exists).
 */
const EXTERNAL_TOOL_NAMES = new Set<string>();
/** policy carried by each catalog tool definition (auto|on-request|never). */
const EXTERNAL_TOOL_POLICIES = new Map<string, 'auto' | 'on-request' | 'never'>();

export function registerExternalToolNames(names: readonly string[]): void {
  for (const name of names) {
    if (typeof name === 'string' && name) EXTERNAL_TOOL_NAMES.add(name);
  }
}

export function registerExternalToolPolicies(policies: ReadonlyMap<string, 'auto' | 'on-request' | 'never'>): void {
  for (const [name, policy] of policies) EXTERNAL_TOOL_POLICIES.set(name, policy);
}

export function externalToolNames(): string[] {
  return [...EXTERNAL_TOOL_NAMES];
}

/** The named allow-list - exact names, never prefix guessing. */
export const ALLOWED_TOOL_NAMES: ReadonlySet<string> = new Set<string>([
  ...LEGAL_TOOL_NAMES,
  ...GUI_TOOL_NAMES,
  ...MCP_PROXY_TOOL_NAMES,
  ...KNOWLEDGE_TOOL_NAMES,
  ...MEMORY_TOOL_NAMES,
  ...LEARNING_TOOL_NAMES,
  ...ATTACHMENT_TOOL_NAMES,
  ...DELEGATION_TOOL_NAMES,
  ...CODEX_AUTH_TOOL_NAMES,
  ...FIRST_PARTY_TOOL_NAMES,
  ...OFFICECLI_TOOL_IDS,
]);

/**
 * OUR MCP server namespace: writeConfig names every server we register with a
 * `juscite-` id (today `juscite-gui`; B3-4's legal-tool server joins the same
 * namespace). The prefix strip below is bounded to THIS namespace - it is
 * transport normalization for our own servers, NOT tool-name guessing: an id
 * like `evil_load_skill` or `pkulaw-load_skill` carries no juscite- server
 * prefix and stays denied (fail-closed against unknown servers).
 */
const JUSCITE_MCP_SERVER_PREFIX_RE = /^juscite-[a-z0-9-]+_/;

/** Strip ONE own-namespace server prefix (`juscite-gui_create_goal` ->
 * `create_goal`); anything else passes through unchanged. Names containing
 * underscores themselves (`data_compliance`) match exactly BEFORE any
 * stripping, so the strip can never smuggle a foreign id in. */
export function bareToolName(kernelToolId: string): string {
  return kernelToolId.replace(JUSCITE_MCP_SERVER_PREFIX_RE, '');
}

/** Exact name after the own-server prefix strip (static or catalog names). */
export function isAllowedBareName(name: string): boolean {
  return ALLOWED_TOOL_NAMES.has(name) || EXTERNAL_TOOL_NAMES.has(name);
}

/** The per-request restrictedTools allow decision (SPEC §5). */
export function isAllowedToolId(kernelToolId: string): boolean {
  return isAllowedBareName(kernelToolId) || isAllowedBareName(bareToolName(kernelToolId));
}

/** Per-tool policy face for the diagnostics endpoint:
 *  - denied: not on the named allow-list (kernel built-ins and unknown ids -
 *    fail-closed for EVERY approval policy, see header);
 *  - gui-gate: the interactive user-input pair - suspends the turn on
 *    purpose, never enters the approval gate (original GUI-gate exemption);
 *  - approval-gate: allowed MCP tool whose definition policy parks it under
 *    the current runtime policy (install_skill on-request under an asking
 *    policy; auto tools under untrusted; every tool under untrusted);
 *  - whitelist-fallback: allowed MCP tool that runs without a human park
 *    (non-asking runtime policy, or an auto-policy skill tool under
 *    on-request/suggest - original defineTool policy semantics). */
export type ToolPolicyFace = 'denied' | 'gui-gate' | 'approval-gate' | 'whitelist-fallback';

/** Original defineTool policies for the B3 skill quartet + B3-3 document
 * quartet + B3-4 compliance/context trio (builtin-*.js per-tool tables):
 * search/load/refresh and all four document tools are auto, install is
 * on-request; fact_verification_finalize and compress_context are auto;
 * data_compliance is on-request (a task submission still parks under an
 * asking policy - see toolPolicyFace). */
const AUTO_POLICY_TOOL_NAMES: ReadonlySet<string> = new Set([
  'search_skills',
  'load_skill',
  'refresh_skills',
  'document_skill_execute',
  'request_document_preferences',
  'resolve_legal_document_template',
  'request_office_fallback',
  'fact_verification_finalize',
  'compress_context',
  // B5 BM25 catalog meta tools: read-only discovery is auto; mcp_call stays
  // on-request (it executes an external tool and rides the approval gate).
  'mcp_search',
  'mcp_describe',
  'mcp_refresh_catalog',
  // C2 knowledge 14 (ROADMAP B5): the original provider carried policy:'auto'
  // on ALL 14 definitions - the whole family is whitelist-fallback under
  // on-request/suggest and still parks under untrusted (same line as skills).
  ...KNOWLEDGE_TOOL_NAMES,
  // C1 memory four (ROADMAP B5): ONLY search/create are auto in the original
  // memory-tool-provider.js; update/delete are 'on-request' and stay OUT of
  // this set - they park under every asking policy (original defineTool
  // tables, audit named-caliber-1.md §C1 模型工具行).
  'memory_search',
  'memory_create',
  // F2 learning-iteration six (ROADMAP B5): the READ trio is auto; queue/
  // cancel/rollback mutate the shared pipeline (quota + published artifacts)
  // and stay OUT of this set - they park under every asking policy.
  'learning_iteration_status',
  'learning_iteration_list',
  'learning_iteration_get',
  // C4 attachment trio (ROADMAP B6): all read-only -> auto (no mutating
  // attachment tool; uploads are user-side GUI actions).
  ...ATTACHMENT_TOOL_NAMES,
  // A8 delegation tool (ROADMAP B7): policy 'auto' (original
  // delegation-tool-provider.js defineTool table) - whitelist-fallback under
  // on-request/suggest, parks under untrusted (the child run spends real
  // quota, so the most conservative asking policy still asks).
  ...DELEGATION_TOOL_NAMES,
  // K3 codex-auth trio (ROADMAP B7): ONLY codex_auth_status is auto (read-only
  // account face). login/logout mutate the shared account state and stay OUT
  // of this set - they park under every asking policy.
  'codex_auth_status',
  // 批3-01 一方 24 工具: 23 个只读面 auto（清单/读取/检索/分页/池内重排——
  // refine_research_candidates 只在已存结果池内重排，不回写记录）；
  // update_research_record 持久化研究记录，stay OUT（on-request，记忆
  // update/delete 同款）。officecli 双 id 也不在此集合（写 Office 文档）。
  ...(FIRST_PARTY_TOOL_NAMES.filter((name) => name !== 'update_research_record')),
]);

export function toolPolicyFace(kernelToolId: string, approvalPolicy: string): ToolPolicyFace {
  if (!isAllowedToolId(kernelToolId)) return 'denied';
  const bare = isAllowedBareName(kernelToolId) ? kernelToolId : bareToolName(kernelToolId);
  if ((USER_INPUT_TOOL_NAMES as readonly string[]).includes(bare)) return 'gui-gate';
  if (!ASKING_APPROVAL_POLICIES.has(approvalPolicy)) return 'whitelist-fallback';
  // auto tools skip the park under on-request/suggest (untrusted still asks)
  if (AUTO_POLICY_TOOL_NAMES.has(bare) && approvalPolicy !== 'untrusted') return 'whitelist-fallback';
  const externalPolicy = EXTERNAL_TOOL_POLICIES.get(bare);
  if (externalPolicy === 'auto' && approvalPolicy !== 'untrusted') return 'whitelist-fallback';
  return 'approval-gate';
}

/** Kernel built-in face observed in tool.ids() enumeration (improvement-log
 * 2026-11-15 实测 14 工具; underscore carriers MUST be listed here or the
 * `<server>_<tool>` shape heuristic would mislabel them). */
export const KERNEL_BUILTIN_IDS = new Set([
  'bash',
  'edit',
  'write',
  'apply_patch',
  'read',
  'grep',
  'glob',
  'list',
  'ls',
  'task',
  'webfetch',
  'websearch',
]);

/** Source classification for the diagnostics face: `mcp:<server-id>` for our
 * own namespace servers (writeConfig), `mcp:unprefixed` for an allowed bare
 * name (kernels that forward MCP ids unprefixed), `kernel-builtin` for the
 * known kernel face, `unknown` for anything else (denied by the named list
 * regardless of label - observation only). */
export function describeKernelTool(kernelToolId: string, approvalPolicy: string): {
  id: string;
  name: string;
  source: string;
  allowed: boolean;
  policy: ToolPolicyFace;
} {
  const allowed = isAllowedToolId(kernelToolId);
  const bare = isAllowedBareName(kernelToolId) ? kernelToolId : bareToolName(kernelToolId);
  const serverMatch = /^(juscite-[a-z0-9-]+)_(.+)$/.exec(kernelToolId);
  const source = serverMatch
    ? `mcp:${serverMatch[1]}`
    : allowed
      ? 'mcp:unprefixed'
      : KERNEL_BUILTIN_IDS.has(kernelToolId)
        ? 'kernel-builtin'
        : 'unknown';
  return { id: kernelToolId, name: allowed ? bare : kernelToolId, source, allowed, policy: toolPolicyFace(kernelToolId, approvalPolicy) };
}
