/**
 * A4/B3 GUI local tools (goal / todo / create_plan) - shared definitions and
 * the live-turn context registry.
 *
 * Original architecture (juscite-Kun版): goal/todo/create_plan were in-process
 * local tool providers registered straight into the runtime's tool registry
 * (dist/server/runtime-factory.js:311-320 -> adapters/tool/goal-tools.js /
 * todo-tools.js / create-plan-tool.js) with context.threadId injected per turn.
 * This runtime's kernel is opencode: tools reach the model through a kernel-
 * managed MCP local server (tools/mcp-server.ts, seeded by this work as the
 * B3 foundation), so the per-turn context has to be reconstructed instead of
 * injected:
 *
 *  1. The delegate sees the kernel's message.part.updated (tool part) for a
 *     GUI tool BEFORE the kernel executes the MCP call, and knows both the
 *     kernel session and the owning runtime thread -> record() here.
 *  2. The MCP server asks GET /v1/runtime/gui-tool-context which resolves the
 *     freshest EXACT-tool record (no cross-tool, no latest-thread fallback -
 *     B2-1/A4: guessing a thread can misattribute writes; no record = named
 *     refusal, fail closed).
 */
import type { Store } from '../store/db.js';

/** GUI tool names (original surface: 3 goal + 2 todo + 1 plan + the A7
 * user-input pair). */
export const GOAL_TOOL_NAMES = ['get_goal', 'create_goal', 'update_goal'] as const;
export const TODO_TOOL_NAMES = ['todo_list', 'todo_write'] as const;
export const PLAN_TOOL_NAMES = ['create_plan'] as const;
/** A7 user-input tool pair (same implementation, dual name - original
 * local-tool-host.js:291-292 createUserInputTool('user_input') /
 * ('request_user_input')). Interactive GUI gate tools: they SUSPEND the turn
 * on purpose, so they ride the same context ladder and the kernel tool
 * whitelist, and never enter the approval gate. */
export const USER_INPUT_TOOL_NAMES = ['user_input', 'request_user_input'] as const;
export const GUI_TOOL_NAMES = [...GOAL_TOOL_NAMES, ...TODO_TOOL_NAMES, ...PLAN_TOOL_NAMES, ...USER_INPUT_TOOL_NAMES] as const;
export type GuiToolName = (typeof GUI_TOOL_NAMES)[number];

/** B3 skill tools: legal-domain MCP tools that also need the per-turn thread
 * context (approval gate attribution + workspace), even though they are not
 * GUI tools. They ride the same exact-tool record ladder (no fallback). */
export const SKILL_TOOL_NAMES = ['search_skills', 'load_skill', 'refresh_skills', 'install_skill'] as const;
export type SkillToolName = (typeof SKILL_TOOL_NAMES)[number];

/** B3-3 文书四工具: document_skill_execute needs the thread workspace, the
 * preferences ask needs the owning thread, and request_office_fallback needs
 * the exact (threadId, turnId) key of the eligibility registry. Same ladder. */
export const DOC_TOOL_NAMES = [
  'document_skill_execute',
  'request_document_preferences',
  'resolve_legal_document_template',
  'request_office_fallback',
] as const;
export type DocToolName = (typeof DOC_TOOL_NAMES)[number];

/** B3-4 合规与上下文 trio: data_compliance needs the thread workspace for
 * relative file paths / default desensitize output; fact_verification_finalize
 * and compress_context need the owning thread for the approval gate and the
 * internal compress chain. Same exact-tool record ladder. */
export const LEGAL_CONTEXT_TOOL_NAMES = ['data_compliance', 'fact_verification_finalize', 'compress_context'] as const;
export type LegalContextToolName = (typeof LEGAL_CONTEXT_TOOL_NAMES)[number];

/** C2 知识库 14 工具 (ROADMAP B5; original adapters/tool/knowledge-tool-provider.js
 * surface): every knowledge tool rides the approval gate with the owning turn
 * (policy=auto like the original), so all 14 resolve thread context through the
 * same exact-tool record ladder. */
export const KNOWLEDGE_TOOL_NAMES = [
  'knowledge_search',
  'knowledge_list_tree',
  'knowledge_read_file',
  'knowledge_write_file',
  'knowledge_create_folder',
  'knowledge_move',
  'knowledge_classify',
  'knowledge_delete',
  'knowledge_sync',
  'knowledge_diagnostics',
  'knowledge_auto_retrieve',
  'knowledge_legal_external_sources',
  'knowledge_citation_verify',
  'knowledge_writing_style',
] as const;
export type KnowledgeToolName = (typeof KNOWLEDGE_TOOL_NAMES)[number];

/** C1 记忆四工具 (ROADMAP B5; original adapters/tool/memory-tool-provider.js
 * surface): memory_search/_create ride policy 'auto', memory_update/_delete
 * 'on-request' (original defineTool tables) - the allow-list policy split lives
 * in tool-allowlist.ts. All four resolve the owning turn through the same
 * exact-tool record ladder (workspace + approval-gate attribution). */
export const MEMORY_TOOL_NAMES = ['memory_search', 'memory_create', 'memory_update', 'memory_delete'] as const;
export type MemoryToolName = (typeof MEMORY_TOOL_NAMES)[number];

/** F2 学习迭代六命令 (ROADMAP B5, feature-checklist §F2): the six commands the
 * original exposed as shell IPC (learning-iteration:status/list/get/queue/
 * cancel/rollback) surface here as model-callable management tools over the
 * runtime /v1/learning-iteration/* HTTP face. There is no original provider
 * table to mirror - the policy split (read trio auto, mutating trio
 * on-request) follows the same original defineTool discipline as the memory
 * quartet and lives in tool-allowlist.ts. All six resolve the owning turn
 * through the same exact-tool record ladder (approval-gate attribution). */
export const LEARNING_TOOL_NAMES = [
  'learning_iteration_status',
  'learning_iteration_list',
  'learning_iteration_get',
  'learning_iteration_queue',
  'learning_iteration_cancel',
  'learning_iteration_rollback',
] as const;
export type LearningToolName = (typeof LEARNING_TOOL_NAMES)[number];

/** C4 附件三工具 (ROADMAP B6, audit named-caliber-2.md §3 ② turn 集成 +
 * 工单 B6-C4): the attachment read face the model needs once attachments are
 * real - get (metadata), read_content (scope-checked content/text, the
 * documentMap's per-segment reading tool), diagnostics. No original provider
 * table existed (the original injected attachments at the model-request
 * layer); the naming follows the knowledge-/memory- family convention and
 * the policy discipline: all three are read-only -> policy auto (the
 * split lives in tool-allowlist.ts). All three resolve the owning turn
 * through the same exact-tool record ladder (thread scope for the content
 * read + approval-gate attribution). */
export const ATTACHMENT_TOOL_NAMES = ['attachment_get', 'attachment_read_content', 'attachment_diagnostics'] as const;
export type AttachmentToolName = (typeof ATTACHMENT_TOOL_NAMES)[number];

/** A8 子代理委派 (ROADMAP B7; original adapters/tool/delegation-tool-provider.js
 * registered exactly one tool: delegate_task, policy auto). The executor needs
 * the owning (threadId, turnId, callId) - the child run attributes its budget
 * and its renderer chip payload to that exact call - so it rides the same
 * exact-tool record ladder (NOT a GUI tool: the original registered it as its
 * own 'delegation' provider, so it stays out of GUI_TOOL_NAMES). */
export const DELEGATION_TOOL_NAMES = ['delegate_task'] as const;
export type DelegationToolName = (typeof DELEGATION_TOOL_NAMES)[number];

/** K3 Codex 账号模式 (ROADMAP B7, 2026-11-16): the model-callable face of the
 * codex account login flow (executors go through the runtime
 * /v1/runtime/auth/* HTTP face - the CodexAuthManager and the codex app-server
 * RPC live in the runtime process). status is read-only; login/logout mutate
 * the shared account state (policy split lives in tool-allowlist.ts). The
 * original exposed this family as shell IPC only (codex:auth-*); it rides the
 * same exact-tool record ladder for approval-gate attribution. */
export const CODEX_AUTH_TOOL_NAMES = ['codex_auth_status', 'codex_auth_login', 'codex_auth_logout'] as const;
export type CodexAuthToolName = (typeof CODEX_AUTH_TOOL_NAMES)[number];

/** 批3-01 一方 24 工具 (issue #3① EXACT-NAME 注册面; 原版
 * dist-electron/mcp/firstPartyServer.js 六 server 24 工具的 EXACT 名清点,
 * docs/internal/research/2026-11-19-DSH-compat-and-absorb/absorb-opencode-line.md:76
 * + docs/internal/port-plan-modular-20261117.md:520 双源一致):
 *   mcp-legal-data(9) mcp-case(2) mcp-workspace(6) mcp-doc(4)
 *   mcp-schedule(2) mcp-compliance(1)。
 * 执行面归属（port-plan:1436 行内具名）: cases/evidence/skills/documents/
 * attachments/schedule/tasks 七面已承载（17 项已承载功能的"嘴"）+ law-library
 * 检索面（search_laws/get_law）+ 批3-01 新建条文全文/沿革/研究记录三面
 * （runtime/src/modules/law-library.ts 模块段尾 6 条路由）。
 * 全部 24 个都走 exact-tool record ladder（审批归属 + B6 流式 callId）。
 * officecli 是内核直连注入的二进制 MCP server（不经过本 MCP server 进程），
 * 不在本清单、不走本 ladder。 */
export const FIRST_PARTY_TOOL_NAMES = [
  // mcp-legal-data(9) —— 法规/研究域
  'search_laws',
  'search_laws_batch',
  'get_law_articles_batch',
  'get_law',
  'get_law_article',
  'get_law_history',
  'refine_research_candidates',
  'read_research_record',
  'update_research_record',
  // mcp-case(2)
  'list_cases',
  'get_case',
  // mcp-workspace(6)
  'list_case_files',
  'search_workspace',
  'read_case_material',
  'list_skill_resources',
  'read_skill_resource',
  'search_skill_resources',
  // mcp-doc(4)
  'list_documents',
  'get_document',
  'search_documents',
  'read_document_attachment',
  // mcp-schedule(2)
  'list_schedule',
  'list_tasks',
  // mcp-compliance(1)
  'check_party_conflict',
] as const;
export type FirstPartyToolName = (typeof FIRST_PARTY_TOOL_NAMES)[number];

/** B5: the BM25 meta tool that EXECUTES an external tool (`mcp_call`) needs
 * turn attribution for the runtime approval gate; the read-only discovery
 * trio does not. */
export const MCP_PROXY_CONTEXT_TOOL_NAMES = ['mcp_call'] as const;

/** Every local MCP tool that resolves a thread through the exact-tool record
 * ladder: GUI surface + the B3 skill quartet + the B3-3 document quartet +
 * the B3-4 compliance/context trio + the B5 executing meta tool + the C2
 * knowledge 14 + the C1 memory four + the F2 learning-iteration six + the C4
 * attachment trio + the A8 delegation tool + the K3 codex-auth trio + the
 * 批3-01 first-party 24 (they need the owning turn for the approval gate and
 * the thread/workspace scope context). */
export const MCP_CONTEXT_TOOL_NAMES = [
  ...GUI_TOOL_NAMES,
  ...SKILL_TOOL_NAMES,
  ...DOC_TOOL_NAMES,
  ...LEGAL_CONTEXT_TOOL_NAMES,
  ...MCP_PROXY_CONTEXT_TOOL_NAMES,
  ...KNOWLEDGE_TOOL_NAMES,
  ...MEMORY_TOOL_NAMES,
  ...LEARNING_TOOL_NAMES,
  ...ATTACHMENT_TOOL_NAMES,
  ...DELEGATION_TOOL_NAMES,
  ...CODEX_AUTH_TOOL_NAMES,
  ...FIRST_PARTY_TOOL_NAMES,
] as const;
export type McpContextToolName = (typeof MCP_CONTEXT_TOOL_NAMES)[number];

/**
 * B5: external MCP tools proxied through the runtime's local server also need
 * per-turn thread context (approval attribution + workspace). The provider
 * registers the EXACT catalog names here as they settle - again, no prefix
 * guessing. `mcp_search`/`mcp_describe`/`mcp_refresh_catalog` deliberately do
 * NOT need a turn (read-only discovery), so they stay out of this registry.
 */
const EXTERNAL_CONTEXT_TOOL_NAMES = new Set<string>();

export function registerExternalContextToolNames(names: readonly string[]): void {
  for (const name of names) {
    if (typeof name === 'string' && name) EXTERNAL_CONTEXT_TOOL_NAMES.add(name);
  }
}

export function isExternalContextToolName(name: string): boolean {
  return EXTERNAL_CONTEXT_TOOL_NAMES.has(name);
}

/** Strip the known own-server prefixes and match the context tool surface.
 * Exact-name matching only (no prefix guessing): a foreign id carrying a
 * listed name without our `juscite-gui_`/`juscite_gui_` prefix stays
 * unresolved. External catalog names match only after registration. */
export function mcpContextToolNameOf(kernelToolId: string): string | undefined {
  const bare = kernelToolId.replace(/^juscite[-_]gui_/, '');
  if ((MCP_CONTEXT_TOOL_NAMES as readonly string[]).includes(bare)) return bare;
  return EXTERNAL_CONTEXT_TOOL_NAMES.has(bare) ? bare : undefined;
}

/** GUI-only view of the same resolver (goal/todo/create_plan/user_input). */
export function guiToolNameOf(kernelToolId: string): GuiToolName | undefined {
  const bare = mcpContextToolNameOf(kernelToolId);
  return bare && (GUI_TOOL_NAMES as readonly string[]).includes(bare) ? (bare as GuiToolName) : undefined;
}

/** Per-tool freshness window: a record older than this is stale (the kernel
 * executes the MCP call right after the tool part appears; 120s is generous
 * even for cold model turns, and bounds cross-thread bleed). */
const RECORD_TTL_MS = 120_000;

interface GuiRecord {
  threadId: string;
  /** Owning turn at sighting time (request_office_fallback's scope:'turn'
   * eligibility key; optional for callers that predate B3-3). */
  turnId?: string;
  sessionId: string;
  /** static context tool name or a registered external catalog name */
  tool: string;
  /** B6 工具结果流式: the kernel tool part id (the tool_call item's callId).
   * The MCP executor's streaming updates (POST /v1/runtime/tool-updates)
   * correlate by THIS key - exact frame->call attribution, no name heuristics. */
  callId?: string;
  at: number;
}

export class GuiToolContext {
  private records: GuiRecord[] = [];

  /**
   * Active turns, registered by the delegate at turn start - BEFORE the kernel
   * prompt fires (V6 2026-11-16). Why this exists: on a real kernel the MCP
   * tool executor can issue its context request in the SAME millisecond the
   * tool part is streamed (live evidence: part sighting 14:11:03.894, tool
   * failure 14:11:03.895) - the part-sighting record loses that race, so every
   * first call of a knowledge/skill tool in a turn failed with "no active
   * thread context" while API-direct检索 worked. The turn record is known
   * before prompt_async returns, so it cannot race.
   */
  private activeTurns: { threadId: string; sessionId: string; turnId: string; at: number }[] = [];

  /** Register the owning turn (delegate, before the kernel prompt fires). */
  beginTurn(threadId: string, sessionId: string, turnId: string): void {
    this.activeTurns = this.activeTurns.filter((t) => t.turnId !== turnId);
    this.activeTurns.push({ threadId, sessionId, turnId, at: Date.now() });
    if (this.activeTurns.length > 64) this.activeTurns.splice(0, this.activeTurns.length - 64);
  }

  /** Drop the turn registration (delegate finally - completion/abort/guardrail). */
  endTurn(_threadId: string, turnId: string): void {
    this.activeTurns = this.activeTurns.filter((t) => t.turnId !== turnId);
  }

  /** Called by the delegate on every local MCP tool part sighting (kernel
   * event). Despite the historical class name this registry covers the GUI
   * surface AND the B3 skill/document quartets - both resolve through the same
   * exact-tool record ladder. `callId` = the kernel part id (B6 streaming
   * correlation; optional for callers that predate B6). */
  record(threadId: string, sessionId: string, tool: string, turnId?: string, callId?: string): void {
    this.records.push({ threadId, ...(turnId ? { turnId } : {}), sessionId, tool, ...(callId ? { callId } : {}), at: Date.now() });
    if (this.records.length > 64) this.records.splice(0, this.records.length - 64);
  }

  /**
   * Resolve the thread a local MCP tool call should operate on.
   *
   * B2-1/A4 线程亲和性修复 (2026-11-15): the earlier fallback ladder (any
   * fresh GUI record → most-recently-updated thread) could attribute a tool
   * call to a thread that has nothing to do with the running turn - the
   * original injects context.threadId per turn, exactly. Exact-tool records
   * remain the primary source.
   *
   * V6 (2026-11-16): exact-tool records alone lost the real-kernel race (the
   * executor asks before the part SSE frame lands), so a turn registered by
   * `beginTurn` resolves when it is the ONLY turn still running. Two or more
   * concurrent running turns stay ambiguous -> undefined (fail closed): a
   * named refusal beats writing to the wrong thread. No "latest thread"
   * guessing is reintroduced - a running turn is the turn whose prompt called
   * the tool.
   *
   * A9 计划模式: when the owning turn is resolvable, the context carries the
   * TURN's effective mode (per-turn override, else thread mode - the original
   * context.threadMode) and its persisted reserved plan context (gui_plan row;
   * original context.guiPlan) so create_plan's reserved-path parity checks
   * work exactly like the original per-turn injected context.
   */
  resolve(tool: string, store: Store): {
    threadId: string;
    turnId?: string;
    workspace?: string;
    mode: string;
    callId?: string;
    /** A9: the turn's reserved plan context (GuiPlanContext; absent = free-form). */
    guiPlan?: import('../shared/gui-plan.js').GuiPlanContext;
  } | undefined {
    const fresh = this.records.filter((r) => Date.now() - r.at < RECORD_TTL_MS && r.tool === tool);
    const hit: Pick<GuiRecord, 'threadId' | 'turnId' | 'callId'> | undefined =
      fresh.at(-1) ??
      (() => {
        const running = this.activeTurns.filter((t) => store.getTurn(t.turnId)?.status === 'running');
        const only = running.length === 1 ? running[0] : undefined;
        return only ? { threadId: only.threadId, turnId: only.turnId } : undefined;
      })();
    const thread = hit ? store.getThread(hit.threadId) : undefined;
    if (!thread) return undefined;
    const turn = hit?.turnId ? store.getTurn(hit.turnId) : undefined;
    // effective mode: the turn row's persisted override, else the thread row
    let mode = turn?.mode ?? thread.mode;
    let guiPlan: import('../shared/gui-plan.js').GuiPlanContext | undefined;
    if (turn?.gui_plan) {
      try {
        const parsed = JSON.parse(turn.gui_plan) as import('../shared/gui-plan.js').GuiPlanContext;
        if (parsed && typeof parsed === 'object' && parsed.planId && parsed.relativePath) guiPlan = parsed;
      } catch {
        /* corrupt row - free-form face (never a fabricated context) */
      }
    }
    if (!mode) mode = 'agent';
    return {
      threadId: thread.id,
      ...(hit?.turnId ? { turnId: hit.turnId } : {}),
      workspace: thread.workspace,
      mode,
      ...(hit?.callId ? { callId: hit.callId } : {}),
      ...(guiPlan ? { guiPlan } : {}),
    };
  }
}
