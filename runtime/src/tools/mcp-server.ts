/**
 * juscite-gui MCP local server (A4/B3 minimal seed).
 *
 * The kernel (opencode 1.19.5) spawns this from the opencode.json `mcp`
 * section (opencode-runtime.ts writeConfig) and exposes its tools to the
 * model as `<server-id>_<tool>`. It is the architectural translation of the
 * original in-process GUI tool providers (juscite-Kun版
 * adapters/tool/goal-tools.js / todo-tools.js / create-plan-tool.js):
 * the original runtime injected context.threadId per turn; an MCP server has
 * no session identity, so each call first resolves the owning thread through
 * the runtime HTTP face (GET /v1/runtime/gui-tool-context - see
 * server/gui-tools.ts for the resolution ladder).
 *
 * Tool surface (names + input schemas mirror the original exactly):
 *   get_goal / create_goal / update_goal   (goal trio)
 *   todo_list / todo_write                 (todo pair)
 *   create_plan                            (plan-mode file change)
 *   search_skills / load_skill / refresh_skills / install_skill
 *                                          (B3 skill quartet; data source =
 *                                          read-only resources/skills tree +
 *                                          ~/.juscite/skills user root)
 *   data_compliance / fact_verification_finalize / compress_context
 *                                          (B3-4 合规与上下文 trio; see the
 *                                          per-tool modules and audit §B1)
 *   knowledge_search / _list_tree / _read_file / _write_file / _create_folder /
 *   _move / _classify / _delete / _sync / _diagnostics / _auto_retrieve /
 *   _legal_external_sources / _citation_verify / _writing_style
 *                                          (C2 knowledge 14; ROADMAP B5,
 *                                          audit named-caliber-2.md §1; all
 *          executors go through the runtime /v1/knowledge/* HTTP face -
 *          single store writer lives there; auto_retrieve rides the SPEC §11
 *          limitRetrievalInjection ≤2000-token hard bound)
 *   memory_search / memory_create / memory_update / memory_delete
 *                                          (C1 memory four; ROADMAP B5, audit
 *          named-caliber-1.md §C1 模型工具行; executors go through the runtime
 *          /v1/memory/* HTTP face; policies auto/auto/on-request/on-request
 *          like the original memory-tool-provider.js defineTool tables)
 *   learning_iteration_status / _list / _get / _queue / _cancel / _rollback
 *                                          (F2 学习迭代六命令; ROADMAP B5,
 *          feature-checklist §F2; the six commands the original exposed as
 *          shell IPC - executors go through the runtime
 *          /v1/learning-iteration/* HTTP face; read trio policy auto,
 *          mutating trio on-request)
 *   attachment_get / attachment_read_content / attachment_diagnostics
 *                                          (C4 附件三工具; ROADMAP B6, audit
 *          named-caliber-2.md §3; executors go through the runtime
 *          /v1/attachments/* HTTP face with the thread/workspace scope; all
 *          policy auto - read-only, uploads are user-side GUI actions)
 *   delegate_task                         (A8 子代理委派; ROADMAP B7, original
 *          delegation-tool-provider.js; the executor waits on the runtime
 *          /v1/runtime/delegation/child-run face - the child thread + turn
 *          run through the runtime's TurnManager, child events carry the
 *          renderer chip payload; policy auto like the original)
 *   codex_auth_status / _login / _logout  (K3 Codex 账号模式; ROADMAP B7, the
 *          original shell IPC codex:auth-* trio over the runtime
 *          /v1/runtime/auth/* face; status auto, login/logout on-request)
 *   first-party 24 (批3-01; issue #3①/#3④): the original firstPartyServer.js
 *          六 server 24 工具的 EXACT 名（search_laws 族/list_cases 族/…）——
 *          定义与执行器在 tools/firstparty-tools.ts，执行面 = runtime 各模块
 *          HTTP face；具名放行与 policy 劈分在 server/tool-allowlist.ts
 *          FIRST_PARTY_FAMILY_TOOL_NAMES + AUTO_POLICY_TOOL_NAMES。
 *
 * Effects are all visible through the A4 endpoints: goal/todo calls hit
 * GET/POST/DELETE /v1/threads/{id}/goal|todos (events goal_updated /
 * todos_updated flow to the shell), create_plan writes the plan artifact
 * under <workspace>/.juscitesdd/plan (A9 ground).
 *
 * Protocol: MCP stdio transport - newline-delimited JSON-RPC 2.0. Logs go to
 * stderr only (stdout is the protocol channel).
 */
import { createHash } from 'node:crypto';
import { mkdir, readdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { boundToolPayloadText } from './output-guard.js';
import { resolveUnderRoot } from '../server/path-guard.js';
import { sharedSkillCatalog } from './skill-catalog.js';
import { limitRetrievalInjection, estimateTokens } from '../server/retrieval-limit.js';
import {
  compactKnowledgeAutoRetrieveToolOutput,
  compactKnowledgeSearchToolOutput,
  compactKnowledgeTreeToolOutput,
  KNOWLEDGE_TREE_DEFAULT_LIMIT,
  KNOWLEDGE_TREE_MAX_LIMIT,
} from './knowledge-tool-output.js';
import { legalExternalSearch } from '../knowledge/legal-external-search.js';
import {
  citationReferenceSearchQueries,
  extractReferenceEntries,
  verifyPaperCitations,
  type VerifyDocument,
} from '../knowledge/citation-verifier.js';
import { buildWritingStyleInstruction } from '../knowledge/writing-style.js';
import { KNOWLEDGE_SYNC_MAX_FILES } from '../knowledge/contracts.js';
import { DEFAULT_KNOWLEDGE_SYNC_MAX_FILES } from '../knowledge/knowledge-store.js';
import { RUNTIME_URL, runtimeFetch, runtimeUserInputAsk } from './runtime-face.js';
import { documentSkillExecute } from './document-skill.js';
import { requestDocumentPreferences } from './document-preferences.js';
import { resolveLegalDocumentTemplateTool } from './legal-templates.js';
import { officeFallbackEligible, requestOfficeFallback } from './office-fallback-client.js';
import { FIRST_PARTY_TOOL_DEFS } from './firstparty-tools.js';
import { ToolError, ToolResultIsError } from './tool-result.js';
import { dataComplianceTool } from './data-compliance-tool.js';
import { factVerificationFinalize } from './fact-verification.js';
import { compressContextTool } from './compress-context-tool.js';
import {
  GUI_PLAN_RELATIVE_DIR,
  buildGuiPlanId,
  guiPlanWorkspaceMatches,
  isGuiPlanCurrentRelativePath,
  isGuiPlanRelativePath,
  nextAvailablePlanRelativePath,
  toGuiPlanRelativePath,
  type GuiPlanContext,
  type GuiPlanOperation,
} from '../shared/gui-plan.js';
import { DEFAULT_MCP_SEARCH, type McpSearchConfig } from '../mcp/config.js';
import {
  MCP_CALL_TOOL_NAME,
  MCP_DESCRIBE_TOOL_NAME,
  MCP_REFRESH_CATALOG_TOOL_NAME,
  MCP_SEARCH_TOOL_NAME,
  clampTopK,
  describeCatalogRecord,
  searchMcpTools,
  validateMcpArguments,
  validateSearchArguments,
  type McpCatalogRecord,
} from '../mcp/tool-search.js';

const RUNTIME_TOKEN = process.env.JUSCITE_RUNTIME_TOKEN ?? '';
// A9: the reserved plan dir comes from the shared contract (shared/gui-plan.ts
// - the same value the renderer and the original runtime pin).

/** A6: how long the approval long-poll may hang (mirrors the runtime gate's
 * TTL, JUSCITE_APPROVAL_TIMEOUT_MS / default 120s; +15s client margin). */
const APPROVAL_ASK_TIMEOUT_MS = (Number(process.env.JUSCITE_APPROVAL_TIMEOUT_MS) || 120_000) + 15_000;
/** A7: the interactive GUI gate tool pair (original local-tool-host.js:291-292
 * built the same implementation under both names). They intentionally suspend
 * the turn awaiting the user and never enter the approval gate. */
const USER_INPUT_TOOL_NAMES = new Set(['user_input', 'request_user_input']);

if (!RUNTIME_URL) {
  process.stderr.write('[juscite-gui] JUSCITE_RUNTIME_URL not set - tools will fail until the runtime config carries it\n');
}

// ---------------------------------------------------------------------------
// runtime HTTP face
// ---------------------------------------------------------------------------

/** Resolve the thread this tool call operates on (see server/gui-tools.ts).
 * `callId` = the kernel tool part id recorded at part sighting - the exact
 * correlation key for the B6 streaming channel (tool-stream.ts).
 * A9: the resolved context also carries the turn's effective mode and its
 * reserved plan context (gui_plan row) for create_plan. */
async function resolveThreadContext(tool: string): Promise<{ threadId: string; turnId?: string; workspace?: string; mode: string; callId?: string; guiPlan?: GuiPlanContext }> {
  const r = await runtimeFetch(`/v1/runtime/gui-tool-context?tool=${encodeURIComponent(tool)}`);
  if (r.status !== 200 || !r.body?.threadId) {
    throw new ToolError(`no active thread context for ${tool} (start a turn first)`);
  }
  return r.body;
}

// ---------------------------------------------------------------------------
// B6 工具结果流式 (ROADMAP B6; feature-checklist §B6): the onUpdate channel.
//
// Original semantics (translated): the tool host handed every tool an onUpdate
// callback; update payloads are ACCUMULATED SNAPSHOTS of the output so far
// (original bash marked them `partial: true` and throttled to one frame per
// 100ms, builtin-bash-tool.js:43-56,101-118), each persisted as a running
// tool_result item (local-tool-host.js:113-126). Here the executor posts each
// snapshot to the runtime face (/v1/runtime/tool-updates -> tool-stream.ts),
// which correlates by the kernel callId, bounds the payload (§11 output
// guard - the final frame included) and emits `item_updated` on the owning
// thread so the shell's tool block grows in real time.
// ---------------------------------------------------------------------------

/** Executor-side streaming callback (original execute(args,ctx,onUpdate)
 * third parameter shape: {output, isError}). */
type ToolUpdateFn = (update: { output: unknown; isError?: boolean }) => Promise<void>;

/** Original bash throttle: at most one partial frame per 100ms
 * (builtin-bash-tool.js scheduleUpdate). */
const STREAM_MIN_INTERVAL_MS = 100;
const STREAM_POST_TIMEOUT_MS = 5_000;

async function postToolUpdate(frame: Record<string, unknown>): Promise<void> {
  const res = await fetch(`${RUNTIME_URL}/v1/runtime/tool-updates`, {
    method: 'POST',
    headers: {
      ...(RUNTIME_TOKEN ? { authorization: `Bearer ${RUNTIME_TOKEN}` } : {}),
      'content-type': 'application/json',
    },
    body: JSON.stringify(frame),
    signal: AbortSignal.timeout(STREAM_POST_TIMEOUT_MS),
  });
  if (res.status !== 200) {
    const body = await res.json().catch(() => null) as { message?: string } | null;
    throw new Error(`tool stream frame refused (${res.status}: ${body?.message ?? 'no message'})`);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Build the onUpdate callback for one tool call. No turnId/callId in the
 * context (a kernel without part sighting, or a pre-B6 runtime face) yields a
 * no-op - tools never fail because streaming is unavailable. Failures are
 * fail-soft observability: one named stderr line, then the channel is
 * disabled for the rest of this call (the tool's own runtime faces stay the
 * fail-hard paths; precedent: B5 MCP init / D3 skill injection fail-open).
 */
function createToolStream(tool: string, ctx: { threadId: string; turnId?: string; callId?: string }): ToolUpdateFn {
  if (!ctx.turnId || !ctx.callId) return async () => {};
  let disabled = false;
  let lastAt = 0;
  let chain: Promise<void> = Promise.resolve();
  return (update) => {
    if (disabled) return chain;
    // ≥100ms between partial frames (original bash cadence); the payload is
    // an accumulated snapshot, so a small delay never drops content
    const wait = Math.max(0, STREAM_MIN_INTERVAL_MS - (Date.now() - lastAt));
    lastAt = Date.now() + wait;
    chain = chain.then(async () => {
      if (wait > 0) await sleep(wait);
      if (disabled) return;
      try {
        await postToolUpdate({
          threadId: ctx.threadId,
          turnId: ctx.turnId,
          callId: ctx.callId,
          tool,
          output: update.output,
          isError: update.isError === true,
          phase: 'partial',
        });
      } catch (err) {
        disabled = true;
        process.stderr.write(`[juscite-gui] tool stream disabled for ${tool} (${err instanceof Error ? err.message : String(err)})\n`);
      }
    });
    return chain;
  };
}

/** Converge the stream with the executor's final output (phase 'final' - the
 * runtime bounds it and completes the streaming item). Fail-soft like the
 * partial channel. */
function finalizeToolStream(tool: string, ctx: { threadId: string; turnId?: string; callId?: string }, output: unknown, isError: boolean): Promise<void> {
  if (!ctx.turnId || !ctx.callId) return Promise.resolve();
  return postToolUpdate({
    threadId: ctx.threadId,
    turnId: ctx.turnId,
    callId: ctx.callId,
    tool,
    output,
    isError,
    phase: 'final',
  }).catch((err: unknown) => {
    process.stderr.write(`[juscite-gui] tool stream final frame skipped for ${tool} (${err instanceof Error ? err.message : String(err)})\n`);
  });
}

/** B3-3 document tools return {output,isError} (the original execute contract)
 * instead of throwing for expected refusals; adapt to the MCP convention. */
function outcome<T extends object>(value: { output: T; isError?: boolean }): Record<string, unknown> | ToolResultIsError {
  return value.isError ? new ToolResultIsError(value.output) : (value.output as unknown as Record<string, unknown>);
}

// ---------------------------------------------------------------------------
// A7 user-input ask (executor-side; original local-tool-host createUserInputTool
// + agent-loop awaitUserInput, executed over the runtime HTTP face)
// ---------------------------------------------------------------------------

/**
 * Park a structured question for the GUI user and wait for the answer.
 * The runtime emits user_input_requested (shell form), the adjudication
 * (POST /v1/user-inputs/{id}) releases the park, and the resolution returns
 * as this tool's output - the kernel conversation continues in the same turn.
 */
async function userInputAsk(args: Record<string, unknown>, ctx: { threadId: string }): Promise<Record<string, unknown> | ToolResultIsError> {
  const body: Record<string, unknown> = { threadId: ctx.threadId };
  if (args.prompt !== undefined) body.prompt = args.prompt;
  if (args.question !== undefined) body.question = args.question;
  if (args.message !== undefined) body.message = args.message;
  if (args.questions !== undefined) body.questions = args.questions;
  const res = await runtimeUserInputAsk(body);
  const resolution = res.body as { inputId?: string; status?: string; answers?: unknown; message?: string } | null;
  if (res.status !== 200) {
    throw new ToolError(`user input ask failed (${res.status}: ${resolution?.message ?? 'no message'})`);
  }
  const output = { ...(resolution ?? {}) } as Record<string, unknown>;
  // original execute semantics: a cancelled ask is an isError tool output
  // (the model sees the user declined and wraps up; the turn never hangs)
  if (output.status === 'cancelled') return new ToolResultIsError(output);
  return output;
}

// ---------------------------------------------------------------------------
// A6 approval interception (the executor-side gate)
// ---------------------------------------------------------------------------

/**
 * Ask the runtime whether this tool call may run BEFORE executing it. The
 * kernel gives MCP calls no permission gate, and the 1.19.5 serve binary asks
 * nothing for its own built-ins either (live forensics 2026-11-15: bash ran
 * straight through `permission:{bash:'ask'}`) - so THIS executor is the
 * interception point that actually suspends tool calls on this kernel.
 * Under an asking runtime approval policy the call parks an approval
 * (approval_requested -> shell card) and long-polls the adjudication:
 *   allow                -> null-ish pass-through, the tool runs
 *   deny / expired (TTL) -> ToolError (named isError refusal, tool never runs)
 * Non-asking policies answer {required:false} immediately (whitelist
 * fallback mode - SPEC §6: 未配置审批时的兜底).
 */
async function approvalAsk(
  threadId: string,
  tool: string,
  args: Record<string, unknown>,
  toolPolicy: 'auto' | 'on-request' | 'never',
): Promise<{ approvalId: string; decision: string } | null> {
  const res = await fetch(`${RUNTIME_URL}/v1/runtime/approvals/ask`, {
    method: 'POST',
    headers: {
      ...(RUNTIME_TOKEN ? { authorization: `Bearer ${RUNTIME_TOKEN}` } : {}),
      'content-type': 'application/json',
    },
    body: JSON.stringify({ threadId, tool, args, policy: toolPolicy }),
    signal: AbortSignal.timeout(APPROVAL_ASK_TIMEOUT_MS),
  });
  const body = (await res.json().catch(() => null)) as { required?: boolean; approvalId?: string; decision?: string; message?: string } | null;
  if (res.status === 200) {
    if (body?.required !== true) return null; // gate not armed (policy not asking)
    return { approvalId: String(body.approvalId ?? ''), decision: String(body.decision ?? '') };
  }
  // 409 no running turn / double-park, 5xx runtime trouble: fail closed
  throw new ToolError(`approval gate refused ${tool} (${res.status}: ${body?.message ?? 'no message'})`);
}

// ---------------------------------------------------------------------------
// goal tools (original adapters/tool/goal-tools.js)
// ---------------------------------------------------------------------------

function goalResponse(goal: any, completionBudgetReport?: string): Record<string, unknown> {
  const remainingTokens = goal?.tokenBudget == null ? null : Math.max(0, goal.tokenBudget - goal.tokensUsed);
  return {
    goal,
    remainingTokens,
    ...(completionBudgetReport && goal?.status === 'complete' ? { completionBudgetReport } : {}),
  };
}

async function getGoal(ctx: { threadId: string }): Promise<Record<string, unknown>> {
  const r = await runtimeFetch(`/v1/threads/${encodeURIComponent(ctx.threadId)}/goal`);
  if (r.status !== 200) throw new ToolError(`get_goal failed: ${r.body?.message ?? r.status}`);
  return goalResponse(r.body.goal ?? null);
}

async function createGoal(args: Record<string, unknown>, ctx: { threadId: string }): Promise<Record<string, unknown>> {
  const objective = typeof args.objective === 'string' ? args.objective.trim() : '';
  if (!objective) throw new ToolError('objective is required');
  const tokenBudget = args.token_budget;
  if (tokenBudget !== undefined && tokenBudget !== null && (typeof tokenBudget !== 'number' || !Number.isInteger(tokenBudget) || tokenBudget <= 0)) {
    throw new ToolError('token_budget must be a positive integer');
  }
  const existing = await runtimeFetch(`/v1/threads/${encodeURIComponent(ctx.threadId)}/goal`);
  if (existing.body?.goal) {
    throw new ToolError('cannot create a new goal because this thread already has a goal; use update_goal only when the existing goal is complete');
  }
  const r = await runtimeFetch(`/v1/threads/${encodeURIComponent(ctx.threadId)}/goal`, {
    method: 'POST',
    body: { objective, status: 'active', ...(tokenBudget != null ? { tokenBudget } : {}) },
  });
  if (r.status !== 200) throw new ToolError(`create_goal failed: ${r.body?.message ?? r.status}`);
  return goalResponse(r.body.goal);
}

async function updateGoal(args: Record<string, unknown>, ctx: { threadId: string }): Promise<Record<string, unknown>> {
  const status = args.status;
  if (status !== 'complete' && status !== 'blocked') {
    throw new ToolError('update_goal can only mark the existing goal complete or blocked; pause, resume, budget-limited, and usage-limited status changes are controlled by the user or system');
  }
  const existing = await runtimeFetch(`/v1/threads/${encodeURIComponent(ctx.threadId)}/goal`);
  if (!existing.body?.goal) throw new ToolError('cannot update goal because this thread does not have a goal');
  const r = await runtimeFetch(`/v1/threads/${encodeURIComponent(ctx.threadId)}/goal`, {
    method: 'POST',
    body: { status },
  });
  if (r.status !== 200) throw new ToolError(`update_goal failed: ${r.body?.message ?? r.status}`);
  return goalResponse(r.body.goal, status === 'complete' ? 'Goal achieved. Report final usage from this tool result if relevant.' : undefined);
}

// ---------------------------------------------------------------------------
// todo tools (original adapters/tool/todo-tools.js)
// ---------------------------------------------------------------------------

async function todoList(ctx: { threadId: string }): Promise<Record<string, unknown>> {
  const r = await runtimeFetch(`/v1/threads/${encodeURIComponent(ctx.threadId)}/todos`);
  if (r.status !== 200) throw new ToolError(`todo_list failed: ${r.body?.message ?? r.status}`);
  return { todos: r.body.todos ?? null };
}

async function todoWrite(args: Record<string, unknown>, ctx: { threadId: string }): Promise<Record<string, unknown>> {
  if (!Array.isArray(args.todos)) throw new ToolError('todos must be an array');
  // original normalizeToolTodos: at most one in_progress - the first stays
  // active, the rest demote to pending
  let activeSeen = false;
  const todos = args.todos.map((todo: Record<string, unknown>) => {
    if (todo?.status !== 'in_progress') return todo;
    if (!activeSeen) {
      activeSeen = true;
      return todo;
    }
    return { ...todo, status: 'pending' };
  });
  const r = await runtimeFetch(`/v1/threads/${encodeURIComponent(ctx.threadId)}/todos`, { method: 'POST', body: { todos } });
  if (r.status !== 200) throw new ToolError(`todo_write failed: ${r.body?.message ?? r.status}`);
  return { todos: r.body.todos };
}

// ---------------------------------------------------------------------------
// create_plan (A9 计划模式; original adapters/tool/create-plan-tool.js full
// semantics). Two resolution tiers, exactly like the original:
//   - Reserved (the turn carries a renderer-advertised guiPlan context,
//     persisted on the turn row and served through the gui-tool-context
//     face): write ONLY the reserved path, with parity checks on operation,
//     workspace, id and explicit path overrides (original
//     resolveReservedTarget; legacy .deepseekgui/plan paths refine-only).
//   - Free-form (plan-mode turn without a reserved context): honor an explicit
//     plan_relative_path, else allocate a fresh non-colliding
//     .juscitesdd/plan/<feature>.md under the active workspace.
// Mode gate (original isPlanToolContextActive): active plan context OR
// effective plan mode, else the named refusal.
// ---------------------------------------------------------------------------

function deriveFeatureName(seed: string | undefined): string {
  const raw = (seed ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .split('')
    .map((char) => (char.charCodeAt(0) < 32 ? ' ' : char))
    .join('')
    .replace(/[<>:"|?*\\/]+/g, ' ')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[.\-\s]+/, '')
    .replace(/[.\-\s]+$/, '');
  const safe = raw.slice(0, 96).replace(/[.\-\s]+$/, '');
  return safe || 'plan';
}

async function listExistingPlanRelativePaths(workspaceRoot: string): Promise<string[]> {
  try {
    const entries = await readdir(join(workspaceRoot, GUI_PLAN_RELATIVE_DIR));
    return entries.filter((name) => name.toLowerCase().endsWith('.md')).map((name) => `${GUI_PLAN_RELATIVE_DIR}/${name}`);
  } catch {
    return [];
  }
}

/** Reserved-context resolution (original resolveReservedTarget). Returns the
 * write target or the named error. */
function resolveReservedTarget(
  input: { operation: GuiPlanOperation; plan_id?: string; plan_relative_path?: string; source_request?: string; title?: string },
  ctx: { threadId: string; workspace?: string },
  contextPlan: GuiPlanContext,
): { error: string } | { workspaceRoot: string; relativePath: string; planId: string; operation: GuiPlanOperation; sourceRequest?: string; title?: string } {
  if (input.operation !== contextPlan.operation) {
    return { error: 'operation does not match the active juscite plan operation' };
  }
  if (!guiPlanWorkspaceMatches(ctx.workspace, contextPlan.workspaceRoot)) {
    return { error: 'tool workspace does not match the active juscite plan workspace' };
  }
  const relativePath = toGuiPlanRelativePath(contextPlan.relativePath);
  if (!relativePath || !isGuiPlanRelativePath(relativePath)) {
    return { error: 'plan_relative_path must be a direct Markdown file under .juscitesdd/plan' };
  }
  if (input.operation === 'draft' && !isGuiPlanCurrentRelativePath(relativePath)) {
    return { error: 'legacy .deepseekgui/plan paths can only be refined' };
  }
  if (input.plan_relative_path && toGuiPlanRelativePath(input.plan_relative_path) !== contextPlan.relativePath) {
    return { error: 'plan_relative_path does not match the reserved juscite plan path' };
  }
  if (input.plan_id && input.plan_id !== contextPlan.planId) {
    return { error: 'plan_id does not match the reserved juscite plan id' };
  }
  const workspaceRoot = contextPlan.workspaceRoot || ctx.workspace || '';
  if (!workspaceRoot) {
    return { error: 'workspace root is required' };
  }
  return {
    workspaceRoot,
    relativePath,
    planId: contextPlan.planId || input.plan_id || buildGuiPlanId(workspaceRoot, relativePath),
    operation: input.operation,
    ...(contextPlan.sourceRequest ? { sourceRequest: contextPlan.sourceRequest } : {}),
    ...(contextPlan.title ? { title: contextPlan.title } : {}),
  };
}

/** Free-form resolution (original resolveFreeFormTarget). */
async function resolveFreeFormTarget(
  input: { operation: GuiPlanOperation; plan_id?: string; plan_relative_path?: string; source_request?: string; title?: string },
  workspace?: string,
): Promise<{ error: string } | { workspaceRoot: string; relativePath: string; planId: string; operation: GuiPlanOperation; sourceRequest?: string; title?: string }> {
  const workspaceRoot = workspace?.trim() || '';
  if (!workspaceRoot) {
    return { error: 'workspace root is required' };
  }
  let relativePath: string;
  if (input.plan_relative_path) {
    const candidate = toGuiPlanRelativePath(input.plan_relative_path);
    if (!candidate || !isGuiPlanCurrentRelativePath(candidate)) {
      return { error: 'plan_relative_path must be a direct Markdown file under .juscitesdd/plan' };
    }
    relativePath = candidate;
  } else {
    const featureName = deriveFeatureName(input.title ?? input.source_request);
    const existing = new Set(await listExistingPlanRelativePaths(workspaceRoot));
    relativePath = nextAvailablePlanRelativePath(featureName, existing);
  }
  return {
    workspaceRoot,
    relativePath,
    planId: buildGuiPlanId(workspaceRoot, relativePath),
    operation: input.operation,
  };
}

async function createPlan(
  args: Record<string, unknown>,
  ctx: { threadId: string; workspace?: string; mode: string; guiPlan?: GuiPlanContext },
): Promise<Record<string, unknown>> {
  // mode gate (original isPlanToolContextActive): a reserved context activates
  // the tool even inside an agent-mode thread (renderer-advertised plan turn)
  if (ctx.mode !== 'plan' && !ctx.guiPlan) {
    throw new ToolError('create_plan requires Plan mode or an active juscite plan context');
  }
  const operation = args.operation;
  if (operation !== 'draft' && operation !== 'refine') throw new ToolError('operation must be "draft" or "refine"');
  const markdown = typeof args.markdown === 'string' ? args.markdown : '';
  if (!markdown.trim()) throw new ToolError('markdown is required and must be non-empty');
  const input: {
    operation: GuiPlanOperation;
    plan_id?: string;
    plan_relative_path?: string;
    source_request?: string;
    title?: string;
  } = {
    operation,
    ...(typeof args.plan_id === 'string' && args.plan_id ? { plan_id: args.plan_id } : {}),
    ...(typeof args.plan_relative_path === 'string' && args.plan_relative_path.trim() ? { plan_relative_path: args.plan_relative_path } : {}),
    ...(typeof args.source_request === 'string' ? { source_request: args.source_request } : {}),
    ...(typeof args.title === 'string' ? { title: args.title } : {}),
  };
  const resolved = ctx.guiPlan
    ? resolveReservedTarget(input, ctx, ctx.guiPlan)
    : await resolveFreeFormTarget(input, ctx.workspace);
  if ('error' in resolved) throw new ToolError(resolved.error);
  const { workspaceRoot, relativePath, planId, operation: resolvedOperation } = resolved;
  // §11 危险路径防护（guardrail ⑦）：计划写入必须落在受管 workspace 根内
  // ——共享守卫 resolveUnderRoot（词法规范化 + containment，win32 盘符切换/
  // UNC/../ 链统一拒绝；mcp-server 侧此前是就地双行实现，本批并入共享模块）
  const guarded = resolveUnderRoot(workspaceRoot, relativePath);
  if (!guarded.ok) throw new ToolError(`plan write escaped the configured workspace root (${guarded.reason})`);
  const absolutePath = guarded.abs;
  // atomic write: sibling temp file + rename (a mid-write crash keeps the
  // previous plan intact - original defaultWritePlan)
  await mkdir(dirname(absolutePath), { recursive: true });
  const tempPath = `${absolutePath}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tempPath, markdown, 'utf8');
  await rename(tempPath, absolutePath);
  const hash = createHash('sha256').update(markdown, 'utf8').digest('hex').slice(0, 16);
  return {
    summary: `${resolvedOperation === 'refine' ? 'Refined' : 'Created'} juscite plan at ${toGuiPlanRelativePath(relativePath)}.`,
    plan_id: planId,
    workspace_root: workspaceRoot,
    relative_path: toGuiPlanRelativePath(relativePath),
    absolute_path: absolutePath,
    source_request: input.source_request ?? resolved.sourceRequest,
    title: input.title ?? resolved.title,
    operation: resolvedOperation,
    saved_at: new Date().toISOString(),
    content_hash: hash,
    byte_size: Buffer.byteLength(markdown, 'utf8'),
  };
}

// ---------------------------------------------------------------------------
// B3 skill quartet (original adapters/tool/builtin-skill-tools.js)
//
// Data source: the packaged resources/skills tree (read-only native root,
// 93 top-level packages discovered to depth 5 exactly like the original) plus
// ~/.juscite/skills (supplemental user root, written only by install_skill).
// Output shapes follow the audit §B1 per-tool table field by field.
// ---------------------------------------------------------------------------

// D2 same-source contract (ROADMAP B4): the HTTP /v1/skills face and THIS
// tool quartet go through ONE shared accessor - same roots resolution, same
// discovery, same validation errors (server/skills.ts shares the instance in
// the runtime process; across processes both sides resolve the same config).
const skillCatalog = sharedSkillCatalog();

/** Executor context (ToolDef.run's ctx); the B7 catalog notification only
 * needs its optional thread/turn attribution. */
interface ToolContext {
  threadId?: string;
  turnId?: string;
  workspace?: string;
  mode?: string;
  callId?: string;
  guiPlan?: GuiPlanContext;
}

/**
 * B7 工具目录变更 (ROADMAP B7): after a skill refresh/install mutates THIS
 * process's catalog instance, tell the runtime through its internal face -
 * it rescans its own shared catalog (the on-disk user root is the shared
 * truth) and emits tool_catalog_changed with the carried thread attribution.
 * Fail-soft observability (the skill change is durable on disk either way;
 * the tool's own result must not fail because the notification hiccups -
 * same posture as the B6 stream channel): one named stderr line.
 */
async function notifyCatalogChanged(trigger: 'refresh_skills' | 'install_skill', ctx: ToolContext = {}): Promise<void> {
  try {
    const res = await runtimeFetch('/v1/runtime/tool-catalog/changed', {
      method: 'POST',
      body: {
        trigger,
        ...(ctx.threadId ? { threadId: ctx.threadId } : {}),
        ...(ctx.turnId ? { turnId: ctx.turnId } : {}),
      },
      timeoutMs: 10_000,
    });
    if (res.status !== 200) {
      process.stderr.write(`[juscite-gui] tool-catalog changed notification refused for ${trigger} (${res.status}: ${(res.body as { message?: string } | null)?.message ?? 'no message'})\n`);
    }
  } catch (err) {
    process.stderr.write(`[juscite-gui] tool-catalog changed notification skipped for ${trigger} (${err instanceof Error ? err.message : String(err)})\n`);
  }
}

/** search_skills: concise candidates only; the model reads one with load_skill. */
async function searchSkills(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  await skillCatalog.ensureLoaded();
  const query = typeof args.query === 'string' ? args.query : '';
  const limit = typeof args.limit === 'number' ? args.limit : undefined;
  const diagnostics = skillCatalog.diagnostics();
  return {
    enabled: diagnostics.enabled,
    discoveredSkills: diagnostics.skills.length,
    matches: skillCatalog.search({ query, limit }).map((skill) => ({
      id: skill.id,
      name: skill.name,
      ...(skill.description ? { description: skill.description } : {}),
      source: skill.source,
      legacy: skill.legacy,
      score: skill.score,
      reason: skill.reason,
      triggers: skill.triggers,
    })),
    validationErrors: diagnostics.validationErrors,
  };
}

/** load_skill: exactly one skill; a miss returns suggestions (≤5), not isError. */
async function loadSkill(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  await skillCatalog.ensureLoaded();
  const skillId = typeof args.skill_id === 'string' ? args.skill_id.trim() : '';
  if (!skillId) throw new ToolError('skill_id is required');
  const skill = skillCatalog.load(skillId);
  if (!skill) {
    const suggestions = skillCatalog.search({ query: skillId, limit: 5 }).map((candidate) => ({ id: candidate.id, name: candidate.name }));
    return {
      found: false,
      requestedSkillId: skillId,
      message:
        suggestions.length > 0
          ? 'The requested skill is not installed under that exact id. Use one of the returned ids or continue without it.'
          : 'The requested skill is not installed. Continue with the currently advertised tools instead of retrying the same id.',
      suggestions,
    };
  }
  return {
    id: skill.id,
    name: skill.name,
    ...(skill.description ? { description: skill.description } : {}),
    source: skill.source,
    legacy: skill.legacy,
    allowedTools: skill.allowedTools,
    instructions: skillCatalog.instructionsOf(skill),
  };
}

/** refresh_skills: rescan every configured root. */
async function refreshSkills(ctx: ToolContext = {}): Promise<Record<string, unknown>> {
  const diagnostics = await skillCatalog.refresh();
  // B7 工具目录变更: report the change to the runtime (it rescans its own
  // shared catalog - cross-process same-source - then emits
  // tool_catalog_changed with THIS thread attribution)
  await notifyCatalogChanged('refresh_skills', ctx);
  return {
    refreshed: true,
    enabled: diagnostics.enabled,
    roots: diagnostics.roots,
    discoveredSkills: diagnostics.skills.length,
    skillNames: diagnostics.skills.map((skill) => skill.name),
    validationErrors: diagnostics.validationErrors,
  };
}

/** install_skill: copy a local skill package into ~/.juscite/skills. */
async function installSkill(args: Record<string, unknown>, ctx: ToolContext = {}): Promise<Record<string, unknown>> {
  const rawPath = typeof args.source_path === 'string' ? args.source_path.trim() : '';
  if (!rawPath) throw new ToolError('source_path is required');
  let installed;
  try {
    installed = await skillCatalog.installFromPath(resolve(rawPath), args.overwrite === true);
  } catch (err) {
    throw new ToolError(String((err as Error)?.message ?? err));
  }
  const diagnostics = skillCatalog.diagnostics();
  // B7 工具目录变更: the install just grew the skill set - same notification
  // discipline as refresh_skills above
  await notifyCatalogChanged('install_skill', ctx);
  return {
    installed: true,
    skillName: installed.skillName,
    sourcePath: installed.sourcePath,
    targetPath: installed.targetPath,
    userSkillRoot: installed.userSkillRoot,
    discoveredSkills: diagnostics.skills.length,
    roots: diagnostics.roots,
  };
}

// ---------------------------------------------------------------------------
// C2 knowledge 14 (ROADMAP B5; original adapters/tool/knowledge-tool-provider.js
// executed in-process against the store - this process holds no store, so every
// executor goes through the runtime /v1/knowledge/* HTTP face, the same
// single-writer discipline as the goal/todo tools). Model-facing retrieval
// output rides the SPEC §11 limitRetrievalInjection hard bound (≤2000 tokens,
// top-8) - retrieval-limit.ts names knowledge as the C 类面 that MUST pass
// through it, and knowledge_auto_retrieve is exactly that injection point.
// ---------------------------------------------------------------------------

/** Knowledge face fetch with the named-error convention (face 503 -> ToolError). */
async function knowledgeFace(path: string, init: { method?: string; body?: unknown; timeoutMs?: number } = {}): Promise<any> {
  const res = await runtimeFetch(path, { timeoutMs: 20_000, ...init });
  if (res.status !== 200) {
    throw new ToolError(`knowledge face ${path} failed (${res.status}: ${res.body?.message ?? res.body?.error ?? 'no message'})`);
  }
  return res.body;
}

/** Binary office/PDF/image shapes read through the extraction face, everything
 * else as UTF-8 (same split as the original readKnowledgeFileText). */
const EXTRACTED_DOCUMENT_RE = /\.(?:pdf|docx?|pptx?|xlsx?|png|jpe?g|webp|bmp|tiff?)$/i;
const MODEL_LINE_MAX_CHARS = 240;

function modelKnowledgeTextLines(content: string): string[] {
  return content.split('\n').flatMap((line) => {
    if (line.length <= MODEL_LINE_MAX_CHARS) return [line];
    const chunks: string[] = [];
    for (let offset = 0; offset < line.length; offset += MODEL_LINE_MAX_CHARS) {
      chunks.push(line.slice(offset, offset + MODEL_LINE_MAX_CHARS));
    }
    return chunks;
  });
}

async function readKnowledgeFileText(filePath: string): Promise<{ path: string; content: string; extractionMethod: 'document-text' | 'utf8-read' }> {
  if (EXTRACTED_DOCUMENT_RE.test(filePath)) {
    const extracted = await knowledgeFace(`/v1/knowledge/file/extract-text?path=${encodeURIComponent(filePath)}`);
    const content = extracted?.text ?? '';
    if (!String(content).trim()) {
      throw new ToolError(`no extractable text found in ${filePath}`);
    }
    return { path: String(extracted.path ?? filePath), content: String(content), extractionMethod: 'document-text' };
  }
  const result = await knowledgeFace(`/v1/knowledge/file?path=${encodeURIComponent(filePath)}&encoding=utf8`);
  return { path: String(result.path ?? filePath), content: String(result.content ?? ''), extractionMethod: 'utf8-read' };
}

async function knowledgeSearch(args: Record<string, unknown>): Promise<Record<string, unknown> | ToolResultIsError> {
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  if (!query) return new ToolResultIsError({ error: 'query is required' });
  const limit = typeof args.limit === 'number' && Number.isFinite(args.limit)
    ? Math.max(1, Math.min(20, Math.floor(args.limit)))
    : 8;
  const layer = ['principle', 'architecture', 'standard', 'implementation', 'experience'].includes(String(args.layer))
    ? String(args.layer)
    : undefined;
  const body = await knowledgeFace(
    `/v1/knowledge/search?q=${encodeURIComponent(query)}&top_k=${limit}&include_content=false${layer ? `&layer=${layer}` : ''}`,
  );
  return compactKnowledgeSearchToolOutput({ query, layer: layer ?? 'all', sources: body?.hits ?? [] });
}

async function knowledgeListTree(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const prefix = typeof args.prefix === 'string' && args.prefix.trim() ? args.prefix.trim() : undefined;
  const offset = Math.max(0, Math.floor(Number(args.offset) || 0));
  const limit = Math.max(1, Math.min(KNOWLEDGE_TREE_MAX_LIMIT, Math.floor(Number(args.limit) || KNOWLEDGE_TREE_DEFAULT_LIMIT)));
  const body = await knowledgeFace(`/v1/knowledge/tree${prefix ? `?prefix=${encodeURIComponent(prefix)}` : ''}`);
  return compactKnowledgeTreeToolOutput(body?.nodes ?? [], offset, limit);
}

async function knowledgeReadFile(args: Record<string, unknown>): Promise<Record<string, unknown> | ToolResultIsError> {
  const filePath = typeof args.path === 'string' ? args.path.trim() : '';
  if (!filePath) return new ToolResultIsError({ error: 'path is required' });
  try {
    const result = await readKnowledgeFileText(filePath);
    const allLines = modelKnowledgeTextLines(result.content);
    const offset = Math.max(1, Math.floor(Number(args.offset) || 1));
    const limit = Math.max(1, Math.min(500, Math.floor(Number(args.limit) || 200)));
    if (offset > allLines.length) {
      return new ToolResultIsError({
        path: result.path,
        error: `offset ${offset} is beyond the file's ${allLines.length} lines; use offset=${Math.max(1, allLines.length)} or lower.`,
        total_lines: allLines.length,
      });
    }
    const selected = allLines.slice(offset - 1, offset - 1 + limit);
    const content = selected.join('\n');
    const endLine = Math.min(allLines.length, offset - 1 + selected.length);
    const truncated = endLine < allLines.length;
    return {
      path: result.path,
      extraction_method: result.extractionMethod,
      content,
      start_line: offset,
      end_line: endLine,
      total_lines: allLines.length,
      truncated,
      ...(truncated
        ? { note: `[showing lines ${offset}-${endLine} of ${allLines.length}. Use offset=${endLine + 1} to continue reading.]` }
        : {}),
    };
  } catch (err) {
    return new ToolResultIsError({ error: `failed to read file: ${String((err as Error)?.message ?? err)}` });
  }
}

async function knowledgeWriteFile(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const filePath = typeof args.path === 'string' ? args.path.trim() : '';
  const content = typeof args.content === 'string' ? args.content : '';
  if (!filePath) throw new ToolError('path is required');
  return knowledgeFace('/v1/knowledge/file', { method: 'POST', body: { path: filePath, content, encoding: 'utf8' } });
}

async function knowledgeCreateFolder(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const folderPath = typeof args.path === 'string' && args.path.trim() ? args.path.trim() : '';
  if (!folderPath) throw new ToolError('path is required');
  return knowledgeFace('/v1/knowledge/folder', { method: 'POST', body: { path: folderPath } });
}

async function knowledgeMove(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const sourcePath = typeof args.sourcePath === 'string' ? args.sourcePath.trim() : '';
  const destPath = typeof args.destPath === 'string' ? args.destPath.trim() : '';
  if (!sourcePath || !destPath) throw new ToolError('sourcePath and destPath are required');
  return knowledgeFace('/v1/knowledge/move', { method: 'POST', body: { sourcePath, destPath } });
}

async function knowledgeClassify(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const paths = Array.isArray(args.paths)
    ? args.paths.filter((path): path is string => typeof path === 'string' && path.trim().length > 0)
    : undefined;
  const targetRoot = typeof args.targetRoot === 'string' ? args.targetRoot.trim() : undefined;
  const dryRun = args.dryRun === true;
  return knowledgeFace('/v1/knowledge/classify', {
    method: 'POST',
    body: { ...(paths ? { paths } : {}), ...(targetRoot ? { targetRoot } : {}), dryRun },
    timeoutMs: 120_000,
  });
}

async function knowledgeDelete(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const filePath = typeof args.path === 'string' ? args.path.trim() : '';
  if (!filePath) throw new ToolError('path is required');
  return knowledgeFace(`/v1/knowledge/file?path=${encodeURIComponent(filePath)}`, { method: 'DELETE' });
}

async function knowledgeSync(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const maxFiles = typeof args.maxFiles === 'number' && Number.isFinite(args.maxFiles)
    ? Math.max(1, Math.min(KNOWLEDGE_SYNC_MAX_FILES, Math.floor(args.maxFiles)))
    : DEFAULT_KNOWLEDGE_SYNC_MAX_FILES;
  return knowledgeFace('/v1/knowledge/sync', { method: 'POST', body: { maxFiles }, timeoutMs: 120_000 });
}

async function knowledgeDiagnostics(): Promise<Record<string, unknown>> {
  const body = await knowledgeFace('/v1/knowledge/diagnostics');
  return body?.knowledge ?? body ?? {};
}

async function knowledgeAutoRetrieve(args: Record<string, unknown>): Promise<Record<string, unknown> | ToolResultIsError> {
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  if (!query) return new ToolResultIsError({ error: 'query is required' });
  const excludeExpired = args.excludeExpired !== false;
  const layer = ['principle', 'architecture', 'standard', 'implementation', 'experience'].includes(String(args.layer))
    ? String(args.layer)
    : undefined;
  const qs = new URLSearchParams({ q: query, exclude_expired: String(excludeExpired) });
  if (layer) qs.set('layer', layer);
  const result = await knowledgeFace(`/v1/knowledge/retrieve?${qs.toString()}`, { timeoutMs: 60_000 });
  // SPEC §11 强制收口：进入内核上下文的检索结果必须经 limitRetrievalInjection
  // （≤2000 token / top-8 精要 / 原文引用化）—— B2-5 预埋件的强制实现。
  const limited = limitRetrievalInjection(
    (result?.sources ?? []).map((source: { path?: string; title?: string; excerpt?: string }) => ({
      path: String(source.path ?? ''),
      title: source.title ? String(source.title) : undefined,
      excerpt: String(source.excerpt ?? ''),
    })),
  );
  const output = compactKnowledgeAutoRetrieveToolOutput({
    contextText: limited.text,
    sources: result?.sources ?? [],
    consultedExternal: result?.consultedExternal === true,
    latencyMs: Number(result?.latencyMs ?? 0),
    bibliography: String(result?.bibliography ?? ''),
    citations: Array.isArray(result?.citations) ? result.citations.map(String) : [],
  });
  return {
    ...output,
    _injection: {
      tokenEstimate: limited.tokenEstimate,
      budgetTokens: 2000,
      includedCount: limited.includedCount,
      totalSources: limited.totalSources,
      truncated: limited.truncated,
      reestimated: estimateTokens(limited.text),
    },
  };
}

/**
 * M21 离线闸出站过闸（批6 出站穷举 O5）：本工具是 juscite-gui 执行器进程内
 * 唯一的真出网点（flk.npc.gov.cn，legal-external-search.ts fetchJson/
 * fetchArrayBuffer）。闸真源 = runtime 侧 juscite.airplane.gate（经既有
 * RUNTIME_URL loopback 读状态面）。enabled=true → ToolResultIsError 具名
 * policy_blocked 拒绝（绝不静默降级为缓存假成功）；状态面不可达（RUNTIME_URL
 * 未设 / runtime 未起）→ 维持既有 fail-soft 语义放行——闸真源不可达时离线态
 * 本身不可设立（开关就在 runtime 里，runtime 消亡即会话消亡），具名不冒充
 * fail-closed。在线 → 放行（放行记录 = 工具真跑的 records/summary 回执）。
 */
async function airplaneOutboundBlocked(): Promise<boolean> {
  if (!RUNTIME_URL) return false;
  try {
    const { status, body } = await runtimeFetch('/v1/juscite.airplane.gate/state', { timeoutMs: 5000 });
    return status === 200 && body?.enabled === true;
  } catch {
    return false;
  }
}

async function knowledgeLegalExternalSources(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  if (!query) return { error: 'query is required' } as Record<string, unknown>;
  // M21 O5：出站前过闸（离线 → 具名拒绝，fetch 不发生）
  if (await airplaneOutboundBlocked()) {
    return new ToolResultIsError({
      error: 'airplane mode: outbound blocked (flk.npc.gov.cn) - offline gate is on; knowledge_legal_external_sources is unavailable',
      code: 'policy_blocked',
    }) as unknown as Record<string, unknown>;
  }
  // Network happens in THIS process (same as the original in-process tool);
  // failures are honest fail-soft records=[] + guidance summary.
  const result = await legalExternalSearch(query);
  return result as unknown as Record<string, unknown>;
}

async function flattenKnowledgeFiles(nodes: Array<{ kind: 'file' | 'folder'; name: string; path: string; children?: unknown[] }>, out: VerifyDocument[] = []): Promise<VerifyDocument[]> {
  for (const node of nodes) {
    if (node.kind === 'file') out.push({ title: node.name, relativePath: node.path });
    if (Array.isArray(node.children)) await flattenKnowledgeFiles(node.children as never, out);
  }
  return out;
}

async function knowledgeCitationVerify(args: Record<string, unknown>): Promise<Record<string, unknown> | ToolResultIsError> {
  const draft = typeof args.draft === 'string' ? args.draft : '';
  if (!draft) return new ToolResultIsError({ error: 'draft is required' });
  const diagnostics = await knowledgeDiagnostics();
  if (Number(diagnostics.documentCount ?? 0) === 0) {
    return new ToolResultIsError({
      verificationPassed: false,
      documentStats: { totalCitations: 0, verified: 0, notFound: 0, contentMismatch: 0, suspicious: 0 },
      checks: [],
      recommendations: ['知识库为空，无法核验引用。请先同步知识库。'],
    });
  }
  const references = extractReferenceEntries(draft);
  const tree = await knowledgeFace('/v1/knowledge/tree');
  const allDocs = await flattenKnowledgeFiles(tree?.nodes ?? []);
  let result = verifyPaperCitations(draft, { documents: allDocs, chunks: [] });
  // Filename pass unresolved -> focused search per reference (original two-pass).
  if (result.documentStats.notFound > 0 || result.documentStats.contentMismatch > 0) {
    for (const reference of references.slice(0, 50)) {
      for (const query of citationReferenceSearchQueries(reference.text)) {
        const hits = await knowledgeFace(`/v1/knowledge/search?q=${encodeURIComponent(query.slice(0, 500))}&top_k=5`);
        for (const hit of hits?.hits ?? []) {
          if (!allDocs.some((d) => d.relativePath === hit.relativePath)) {
            allDocs.push({ title: hit.title, relativePath: hit.relativePath, keywords: hit.keywords });
          }
        }
        if ((hits?.hits ?? []).length > 0) break;
      }
    }
    result = verifyPaperCitations(draft, { documents: allDocs, chunks: [] });
  }
  const hasCitations = result.documentStats.totalCitations > 0;
  const hasVerificationErrors = result.documentStats.notFound > 0 || result.documentStats.contentMismatch > 0;
  const recommendations = hasCitations
    ? result.recommendations
    : ['未发现 [N] 格式的正文引用标记，不能视为已完成引用核验。'];
  const payload = {
    ...result,
    recommendations,
    verificationPassed: hasCitations && !hasVerificationErrors,
  };
  return new ToolResultIsError(payload);
}

function knowledgeWritingStyle(args: Record<string, unknown>): Record<string, unknown> {
  const documentType = typeof args.documentType === 'string' ? args.documentType.trim() : undefined;
  return {
    documentType: documentType ?? 'generic',
    instruction: buildWritingStyleInstruction(documentType),
    principles: [
      '法律三段论结构（大前提→小前提→结论）',
      '请求权基础分析方法',
      '每个论点必须有法律依据或案例支撑',
    ],
  };
}

// ---------------------------------------------------------------------------
// C1 memory four (ROADMAP B5; original adapters/tool/memory-tool-provider.js
// executed in-process against the store - this process holds no store, so
// every executor goes through the runtime /v1/memory/* HTTP face, the same
// single-writer discipline as the knowledge tools). Schema keys keep the
// original snake_case (recall_policy / capture_source / include_deleted);
// policy auto (search/create) vs on-request (update/delete) per the original
// defineTool tables - the split lives in tool-allowlist.ts AUTO_POLICY faces.
// ---------------------------------------------------------------------------

/** Memory face fetch with named-error mapping: 409 confirmation_required /
 * 400 secret_rejected surface as isError tool outputs the model can act on
 * (original execute() catch semantics), everything else throws ToolError. */
async function memoryFace(path: string, init: { method?: string; body?: unknown } = {}): Promise<{ status: number; body: any }> {
  return runtimeFetch(path, { timeoutMs: 20_000, ...init });
}

function memoryStringArg(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function memoryStringArrayArg(value: unknown): string[] {
  return Array.isArray(value) ? value.map(memoryStringArg).filter(Boolean) : [];
}

async function memorySearch(args: Record<string, unknown>, ctx: { threadId: string; workspace?: string }): Promise<Record<string, unknown> | ToolResultIsError> {
  const query = memoryStringArg(args.query);
  if (!query) return new ToolResultIsError({ error: 'query is required' });
  const qs = new URLSearchParams({ query });
  if (memoryStringArg(args.scope)) qs.set('scope', memoryStringArg(args.scope));
  if (memoryStringArg(args.category)) qs.set('category', memoryStringArg(args.category));
  if (args.include_deleted === true) qs.set('include_deleted', 'true');
  if (ctx.workspace) qs.set('workspace', ctx.workspace);
  const limit = typeof args.limit === 'number' && Number.isFinite(args.limit)
    ? Math.min(50, Math.max(1, Math.floor(args.limit)))
    : 10;
  qs.set('limit', String(limit));
  const result = await memoryFace(`/v1/memory?${qs.toString()}`);
  if (result.status !== 200) throw new ToolError(`memory_search failed (${result.status}: ${result.body?.message ?? 'no message'})`);
  return { total: Number(result.body?.total ?? 0), memories: result.body?.memories ?? [] };
}

async function memoryCreate(args: Record<string, unknown>, ctx: { threadId: string; turnId?: string; workspace?: string }): Promise<Record<string, unknown> | ToolResultIsError> {
  const content = memoryStringArg(args.content);
  if (!content) return new ToolResultIsError({ error: 'content is required' });
  const captureSource = ['automatic', 'explicit', 'confirmed', 'manual'].includes(memoryStringArg(args.capture_source))
    ? memoryStringArg(args.capture_source)
    : 'automatic';
  const scope = ['user', 'workspace', 'project'].includes(memoryStringArg(args.scope)) ? memoryStringArg(args.scope) : 'workspace';
  const body: Record<string, unknown> = {
    content,
    scope,
    category: memoryStringArg(args.category) || 'other',
    // model-facing schema keys stay snake_case (original); the REST body is
    // the runtime's camelCase MemoryCreateRequest (original executor mapped
    // args->store.create the same way)
    recallPolicy: memoryStringArg(args.recall_policy) || 'relevant',
    captureSource,
    confidence:
      typeof args.confidence === 'number' && Number.isFinite(args.confidence)
        ? args.confidence
        : captureSource === 'automatic'
          ? 0.8
          : 1,
    workspace: memoryStringArg(args.workspace) || ctx.workspace || undefined,
    project: scope === 'project' ? ctx.workspace || undefined : undefined,
    sourceThreadId: ctx.threadId,
    ...(ctx.turnId ? { sourceTurnId: ctx.turnId } : {}),
    tags: memoryStringArrayArg(args.tags),
  };
  const result = await memoryFace('/v1/memory', { method: 'POST', body });
  if (result.status === 201) return { memory: result.body?.memory };
  // policy surface (original execute() catch): 409 = confirmation_required
  // (the model may ask the user to confirm and retry with
  // capture_source:'confirmed'); 400 + "Secrets such as" = secret_rejected.
  const message = String(result.body?.message ?? 'no message');
  if (result.status === 409) {
    return new ToolResultIsError({ error: message, code: 'confirmation_required', confirmationRequired: true });
  }
  if (result.status === 400 && message.includes('Secrets such as')) {
    return new ToolResultIsError({ error: message, code: 'secret_rejected', confirmationRequired: false });
  }
  throw new ToolError(`memory_create failed (${result.status}: ${message})`);
}

async function memoryUpdate(args: Record<string, unknown>, ctx: { threadId: string; workspace?: string }): Promise<Record<string, unknown> | ToolResultIsError> {
  const id = memoryStringArg(args.id);
  if (!id) return new ToolResultIsError({ error: 'id is required' });
  const scope = memoryStringArg(args.scope);
  const body: Record<string, unknown> = {};
  if (memoryStringArg(args.content)) body.content = memoryStringArg(args.content);
  if (scope) body.scope = scope;
  if (memoryStringArg(args.category)) body.category = memoryStringArg(args.category);
  if (memoryStringArg(args.recall_policy)) body.recallPolicy = memoryStringArg(args.recall_policy);
  if (Array.isArray(args.tags)) body.tags = memoryStringArrayArg(args.tags);
  if (typeof args.confidence === 'number' && Number.isFinite(args.confidence)) body.confidence = args.confidence;
  if (typeof args.disabled === 'boolean') body.disabled = args.disabled;
  if (args.restore === true) body.restore = true;
  // original update path re-scopes workspace context for non-user scopes
  if (scope && scope !== 'user') {
    body.workspace = ctx.workspace || undefined;
    if (scope === 'project') body.project = ctx.workspace || undefined;
  }
  const result = await memoryFace(`/v1/memory/${encodeURIComponent(id)}`, { method: 'PATCH', body });
  if (result.status === 200) return { memory: result.body?.memory };
  const message = String(result.body?.message ?? 'no message');
  if (result.status === 409) {
    return new ToolResultIsError({ error: message, code: 'confirmation_required', confirmationRequired: true });
  }
  if (result.status === 400 && message.includes('Secrets such as')) {
    return new ToolResultIsError({ error: message, code: 'secret_rejected', confirmationRequired: false });
  }
  throw new ToolError(`memory_update failed (${result.status}: ${message})`);
}

async function memoryDelete(args: Record<string, unknown>): Promise<Record<string, unknown> | ToolResultIsError> {
  if (typeof args.id !== 'string' || !args.id.trim()) {
    return new ToolResultIsError({ error: 'id is required' });
  }
  const result = await memoryFace(`/v1/memory/${encodeURIComponent(args.id.trim())}`, { method: 'DELETE' });
  if (result.status === 200) return { memory: result.body?.memory };
  throw new ToolError(`memory_delete failed (${result.status}: ${result.body?.message ?? 'no message'})`);
}

// ---------------------------------------------------------------------------
// F2 learning-iteration six (ROADMAP B5; feature-checklist §F2). Executors go
// through the runtime /v1/learning-iteration/* HTTP face - the single writer
// (server-side LearningIterationRuntime service) lives there. These are
// runtime-global management commands: no workspace scoping, no thread
// context beyond the approval-gate attribution the executor gate already did.
// ---------------------------------------------------------------------------

/** Command face fetch: {ok:false,message} envelopes stay 200 (the shell IPC
 * contract the six commands answer with); transport failures throw ToolError
 * with the named status. */
async function learningFace(path: string, init: { method?: string; body?: unknown } = {}): Promise<Record<string, unknown>> {
  const res = await runtimeFetch(path, { timeoutMs: 20_000, ...init });
  if (res.status === 200) {
    return (res.body ?? {}) as Record<string, unknown>;
  }
  throw new ToolError(`learning iteration command failed (${res.status}: ${(res.body as { message?: string } | null)?.message ?? 'no message'})`);
}

function learningIdArg(args: Record<string, unknown>): string {
  const id = typeof args.id === 'string' ? args.id.trim() : '';
  if (!id) throw new ToolError('id is required');
  return id;
}

// ---------------------------------------------------------------------------
// C4 attachment trio (ROADMAP B6; audit named-caliber-2.md §3). Executors go
// through the runtime /v1/attachments/* HTTP face - the single store writer
// lives there (same discipline as the knowledge/memory tools). All three are
// read-only (policy auto); the scope check happens at the face (403 on a
// thread/workspace miss). read_content is the per-segment reading tool the
// <uploaded_document_map> instruction names: text mode honors line
// offset/limit, grep mode returns matching line numbers + previews,
// base64 mode returns the raw bytes bounded.
// ---------------------------------------------------------------------------

async function attachmentFace(path: string, init: { method?: string; body?: unknown } = {}): Promise<{ status: number; body: any }> {
  return runtimeFetch(path, { timeoutMs: 20_000, ...init });
}

const ATTACHMENT_TEXT_MIME_RE = /^text\//i;

function attachmentMimeLooksTextual(mimeType: string): boolean {
  return ATTACHMENT_TEXT_MIME_RE.test(mimeType) || /(?:json|xml|yaml|markdown|csv|javascript|html)/i.test(mimeType);
}

async function attachmentGet(args: Record<string, unknown>): Promise<Record<string, unknown> | ToolResultIsError> {
  const id = typeof args.id === 'string' ? args.id.trim() : '';
  if (!id) return new ToolResultIsError({ error: 'id is required' });
  const res = await attachmentFace(`/v1/attachments/${encodeURIComponent(id)}`);
  if (res.status === 200) return { attachment: res.body?.attachment };
  if (res.status === 404) return new ToolResultIsError({ error: String(res.body?.message ?? `attachment not found: ${id}`) });
  throw new ToolError(`attachment_get failed (${res.status}: ${res.body?.message ?? 'no message'})`);
}

async function attachmentReadContent(args: Record<string, unknown>, ctx: { threadId: string; workspace?: string }): Promise<Record<string, unknown> | ToolResultIsError> {
  const id = typeof args.id === 'string' ? args.id.trim() : '';
  if (!id) return new ToolResultIsError({ error: 'id is required' });
  const mode = ['text', 'grep', 'base64'].includes(String(args.mode)) ? String(args.mode) : 'text';
  const qs = new URLSearchParams();
  if (ctx.threadId) qs.set('thread_id', ctx.threadId);
  if (ctx.workspace) qs.set('workspace', ctx.workspace);
  const res = await attachmentFace(`/v1/attachments/${encodeURIComponent(id)}/content?${qs.toString()}`);
  if (res.status === 403) {
    // scope miss - the model can name it, but the bytes never leave the store
    return new ToolResultIsError({ error: String(res.body?.message ?? 'attachment is not authorized for this turn'), code: 'not_authorized' });
  }
  if (res.status === 404) {
    return new ToolResultIsError({ error: String(res.body?.message ?? `attachment not found: ${id}`) });
  }
  if (res.status !== 200) {
    throw new ToolError(`attachment_read_content failed (${res.status}: ${res.body?.message ?? 'no message'})`);
  }
  const attachment = res.body?.attachment ?? {};
  const dataBase64 = String(res.body?.dataBase64 ?? '');
  const data = Buffer.from(dataBase64, 'base64');
  if (mode === 'base64') {
    const maxBase64 = 512 * 1024;
    if (dataBase64.length > maxBase64) {
      return new ToolResultIsError({
        error: `attachment bytes exceed the base64 read budget (${data.byteLength} bytes > ${Math.floor(maxBase64 * 3 / 4)}); read the document map segments with mode="text" instead.`,
        byteSize: data.byteLength,
      });
    }
    return { attachment: { id: attachment.id, name: attachment.name, mimeType: attachment.mimeType, byteSize: attachment.byteSize }, mode, dataBase64 };
  }
  const text = data.toString('utf8');
  if (!attachmentMimeLooksTextual(String(attachment.mimeType ?? '')) && data.subarray(0, 4096).includes(0)) {
    return new ToolResultIsError({
      error: `attachment ${attachment.name} is binary (${attachment.mimeType}); use mode="base64" for the raw bytes (bounded) or the document map for extracted text.`,
      mimeType: attachment.mimeType,
      byteSize: attachment.byteSize,
    });
  }
  if (mode === 'grep') {
    const query = typeof args.query === 'string' ? args.query : '';
    if (!query.trim()) return new ToolResultIsError({ error: 'query is required with mode="grep"' });
    const allLines = text.split('\n');
    const matches: { line: number; preview: string }[] = [];
    for (let i = 0; i < allLines.length && matches.length < 50; i++) {
      if (allLines[i]!.includes(query)) matches.push({ line: i + 1, preview: allLines[i]!.trim().slice(0, 240) });
    }
    return {
      attachment: { id: attachment.id, name: attachment.name, mimeType: attachment.mimeType, byteSize: attachment.byteSize },
      mode,
      query,
      totalLines: allLines.length,
      matches,
      truncated: allLines.length > 0 && matches.length >= 50,
    };
  }
  // text mode: 1-based line offset/limit (the <uploaded_document_map> rules)
  const allLines = text.split('\n');
  const offset = Math.max(1, Math.floor(Number(args.offset) || 1));
  const limit = Math.max(1, Math.min(2000, Math.floor(Number(args.limit) || 200)));
  if (offset > allLines.length) {
    return new ToolResultIsError({
      path: attachment.name,
      error: `offset ${offset} is beyond the attachment's ${allLines.length} lines; use offset=${Math.max(1, allLines.length)} or lower.`,
      total_lines: allLines.length,
    });
  }
  const selected = allLines.slice(offset - 1, offset - 1 + limit);
  const content = selected.join('\n');
  const endLine = Math.min(allLines.length, offset - 1 + selected.length);
  const truncated = endLine < allLines.length;
  return {
    attachment: { id: attachment.id, name: attachment.name, mimeType: attachment.mimeType, byteSize: attachment.byteSize },
    mode,
    content,
    start_line: offset,
    end_line: endLine,
    total_lines: allLines.length,
    truncated,
    ...(truncated ? { note: `[showing lines ${offset}-${endLine} of ${allLines.length}. Use offset=${endLine + 1} to continue reading.]` } : {}),
  };
}

async function attachmentDiagnostics(): Promise<Record<string, unknown>> {
  const res = await attachmentFace('/v1/attachments/diagnostics');
  if (res.status !== 200) {
    throw new ToolError(`attachment_diagnostics failed (${res.status}: ${res.body?.message ?? 'no message'})`);
  }
  return res.body ?? {};
}

// ---------------------------------------------------------------------------
// A8 子代理委派 (ROADMAP B7; original adapters/tool/delegation-tool-provider.js
// - logic rewritten, not copied). Exactly one tool: delegate_task, policy
// 'auto'. The original executed the child on an in-process AgentLoop; here the
// runtime face (POST /v1/runtime/delegation/child-run) runs the child thread +
// turn through the runtime's TurnManager and this call WAITS for the final
// record - the kernel stays parked on the MCP call the whole time, exactly
// like any tool execution. Output shape mirrors the original execute() result
// field by field: {childId, status, summary?, error?, usage?, warning?} with
// isError on failed|aborted (the childId IS the persisted child thread id,
// so 子会话在 UI 可见 through the thread list + the parent tool-block chip).
// ---------------------------------------------------------------------------

/** The child turn inherits the TurnManager guardrails (hard cap converges
 * it), so this wait bound = the turn hard cap + a client margin (the A7
 * user-input park pattern). */
const DELEGATION_RUN_TIMEOUT_MS = (Number(process.env.JUSCITE_TURN_HARD_CAP_MS) || 30 * 60_000) + 60_000;

async function delegateTask(args: Record<string, unknown>, ctx: { threadId: string; turnId?: string; workspace?: string; callId?: string }): Promise<Record<string, unknown> | ToolResultIsError> {
  const prompt = typeof args.prompt === 'string' ? args.prompt.trim() : '';
  if (!prompt) return new ToolResultIsError({ error: 'prompt is required' });
  // original spawn warning source: the thread's child-run count + 1
  // (delegation-tool-provider.js:30 diagnostics probe); advisory only
  let spawnIndex = 1;
  try {
    const diag = await runtimeFetch(`/v1/runtime/delegation/diagnostics?threadId=${encodeURIComponent(ctx.threadId)}`, { timeoutMs: 5_000 });
    if (diag.status === 200 && Array.isArray(diag.body?.childRuns)) spawnIndex = diag.body.childRuns.length + 1;
  } catch {
    // diagnostics unavailable -> no warning, never a failure
  }
  const res = await runtimeFetch('/v1/runtime/delegation/child-run', {
    method: 'POST',
    body: {
      threadId: ctx.threadId,
      ...(ctx.turnId ? { turnId: ctx.turnId } : {}),
      ...(ctx.callId ? { callId: ctx.callId } : {}),
      ...(typeof args.label === 'string' && args.label.trim() ? { label: args.label } : {}),
      prompt,
      // workspace/model: explicit arg > the thread context (original
      // executor semantics, delegation-tool-provider.js:36-37)
      ...(typeof args.workspace === 'string' && args.workspace.trim() ? { workspace: args.workspace } : ctx.workspace ? { workspace: ctx.workspace } : {}),
      ...(typeof args.model === 'string' && args.model.trim() ? { model: args.model } : {}),
    },
    timeoutMs: DELEGATION_RUN_TIMEOUT_MS,
  });
  const body = res.body as { childId?: string; status?: string; summary?: string; error?: string; usage?: Record<string, unknown>; message?: string } | null;
  if (res.status !== 200 || !body?.childId) {
    // budget gates / validation - named refusal (the original threw plain
    // Errors into the tool isError channel with the same messages)
    throw new ToolError(`delegate_task failed (${res.status}: ${body?.message ?? 'no message'})`);
  }
  const output: Record<string, unknown> = {
    childId: body.childId,
    status: body.status,
    ...(body.summary ? { summary: body.summary } : {}),
    ...(body.error ? { error: body.error } : {}),
    ...(body.usage ? { usage: body.usage } : {}),
    ...(spawnIndex > 1
      ? { warning: `This is child agent spawn #${spawnIndex} for the thread. Spawn only when the extra prefix/cache cost is worth it.` }
      : {}),
  };
  // original execute semantics: failed|aborted is an isError tool output
  return body.status === 'failed' || body.status === 'aborted' ? new ToolResultIsError(output) : output;
}

// ---------------------------------------------------------------------------
// K3 Codex 账号模式 (ROADMAP B7; original CodexAuthManager face, exposed as
// shell IPC codex:auth-* in the Kun shell). The manager and the codex
// app-server RPC live in the runtime process - executors go through the
// runtime /v1/runtime/auth/* HTTP face (same single-writer discipline as the
// knowledge/memory/attachment families). codex_auth_status is read-only
// (policy auto); login/logout mutate the shared account state (policy
// on-request - they park under every asking policy, tool-allowlist.ts).
// ---------------------------------------------------------------------------

async function codexAuthStatus(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const refresh = args.refresh === true || args.refresh_token === true;
  const res = await runtimeFetch(`/v1/runtime/auth/status${refresh ? '?refresh=true' : ''}`, { timeoutMs: 30_000 });
  if (res.status !== 200) {
    throw new ToolError(`codex_auth_status failed (${res.status}: ${(res.body as { message?: string } | null)?.message ?? 'no message'})`);
  }
  return res.body as Record<string, unknown>;
}

async function codexAuthLogin(): Promise<Record<string, unknown> | ToolResultIsError> {
  // wait:false - return the hosted authUrl for the user to open in a browser;
  // completion lands via the codex notification and shows up on
  // codex_auth_status (a 5-minute hold inside a tool call would just park the
  // conversation on a page the model cannot open itself).
  const res = await runtimeFetch('/v1/runtime/auth/login', { method: 'POST', body: { wait: false }, timeoutMs: 60_000 });
  const body = res.body as { ok?: boolean; message?: string; loginId?: string; authUrl?: string; pending?: boolean; status?: Record<string, unknown> } | null;
  if (res.status === 503) {
    return new ToolResultIsError({ error: String(body?.message ?? 'codex account auth is not enabled (auth-mode=api_key)'), code: 'capability_unavailable' });
  }
  if (res.status !== 200) {
    throw new ToolError(`codex_auth_login failed (${res.status}: ${body?.message ?? 'no message'})`);
  }
  if (body?.ok !== true) {
    return new ToolResultIsError({ error: String(body?.message ?? 'ChatGPT login failed.') });
  }
  if (body.pending && body.authUrl) {
    return {
      status: 'pending',
      loginId: body.loginId,
      authUrl: body.authUrl,
      message: '已发起 ChatGPT 账号登录。请让用户在浏览器中打开 authUrl 完成登录；登录完成后 codex_auth_status 会显示已登录状态。',
    };
  }
  return { status: 'logged_in', ...(body.status ?? {}) };
}

async function codexAuthLogout(): Promise<Record<string, unknown> | ToolResultIsError> {
  const res = await runtimeFetch('/v1/runtime/auth/logout', { method: 'POST', body: {}, timeoutMs: 60_000 });
  const body = res.body as { ok?: boolean; message?: string; status?: Record<string, unknown> } | null;
  if (res.status === 503) {
    return new ToolResultIsError({ error: String(body?.message ?? 'codex account auth is not enabled (auth-mode=api_key)'), code: 'capability_unavailable' });
  }
  if (res.status !== 200) {
    throw new ToolError(`codex_auth_logout failed (${res.status}: ${body?.message ?? 'no message'})`);
  }
  if (body?.ok !== true) {
    // named refusal (e.g. the login is shared from the local Codex app) -
    // honest isError output, the model can explain it instead of retrying
    return new ToolResultIsError({ error: String(body?.message ?? 'ChatGPT logout failed.') });
  }
  return { ok: true, ...(body.status ? { status: body.status } : {}) };
}

// ---------------------------------------------------------------------------
// MCP stdio protocol (JSON-RPC 2.0, newline-delimited)
// ---------------------------------------------------------------------------

export interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Original defineTool policy space. Drives the executor's approval ask
   * (approval-gate.ts askToolApproval); omitted = pre-B3 on-request face. */
  policy: 'auto' | 'on-request' | 'never';
  /** B6: the third parameter is the original execute(args,ctx,onUpdate)
   * streaming callback (built per call by createToolStream; no-op when the
   * context carries no turnId/callId). */
  run: (args: Record<string, unknown>, ctx: { threadId: string; turnId?: string; workspace?: string; mode: string; callId?: string; guiPlan?: GuiPlanContext }, onUpdate?: ToolUpdateFn) => Promise<Record<string, unknown> | ToolResultIsError>;
}

const string = (description: string) => ({ type: 'string', description });
const TOOLS: ToolDef[] = [
  // 批3-01 一方 24 工具（issue #3① EXACT-NAME 注册面 + #3④ 法规/研究域 8 项
  // 执行面；原版 firstPartyServer.js 六 server 24 工具的架构翻译——执行器经
  // runtime HTTP 面调各模块，定义与政策面见 tools/firstparty-tools.ts 头注 +
  // server/tool-allowlist.ts FIRST_PARTY 家族劈分）。
  ...FIRST_PARTY_TOOL_DEFS,
  {
    name: 'get_goal',
    description: 'Get the current goal for this thread, including status, budgets, usage, and remaining token budget.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    policy: 'on-request',
    run: (_args, ctx) => getGoal(ctx),
  },
  {
    name: 'create_goal',
    description:
      'Create a goal only when explicitly requested by the user or system/developer instructions; do not infer goals from ordinary tasks. Set token_budget only when an explicit token budget is requested. Fails if a goal exists; use update_goal only for status.',
    inputSchema: {
      type: 'object',
      properties: {
        objective: string('Required. The concrete objective to start pursuing. This starts a new active goal only when no goal is currently defined.'),
        token_budget: { type: 'integer', description: 'Optional positive token budget for the new active goal.' },
      },
      required: ['objective'],
      additionalProperties: false,
    },
    policy: 'on-request',
    run: (args, ctx) => createGoal(args, ctx),
  },
  {
    name: 'update_goal',
    description:
      'Update the existing goal. Use this tool only to mark the goal achieved or blocked. Set status to complete only when the objective has actually been achieved and no required work remains. Set status to blocked only when the goal cannot currently proceed until something external changes. Do not mark a goal complete merely because the budget is nearly exhausted or because you are stopping work. You cannot use this tool to pause, resume, or budget-limit a goal; those status changes are controlled by the user or system.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['complete', 'blocked'], description: 'Required. Set to complete only when achieved; set to blocked only when externally blocked.' },
      },
      required: ['status'],
      additionalProperties: false,
    },
    policy: 'on-request',
    run: (args, ctx) => updateGoal(args, ctx),
  },
  {
    name: 'todo_list',
    description: 'Return the current thread todo list. Use this to inspect structured progress state.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    policy: 'on-request',
    run: (_args, ctx) => todoList(ctx),
  },
  {
    name: 'todo_write',
    description:
      'Replace the current thread todo list with the supplied full list. Use it for visible task tracking in both Agent and Plan modes. At most one item may be in_progress; if more than one is supplied, only the first in_progress item is kept active. Plan mode must still save the plan with create_plan; todo_write does not replace create_plan.',
    inputSchema: {
      type: 'object',
      properties: {
        todos: {
          type: 'array',
          description: 'Complete replacement todo table for this thread.',
          maxItems: 200,
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              content: { type: 'string' },
              status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
              source: {
                type: 'object',
                properties: {
                  kind: { type: 'string', enum: ['plan'] },
                  planId: { type: 'string' },
                  relativePath: { type: 'string' },
                  ordinal: { type: 'integer', minimum: 0 },
                  contentHash: { type: 'string' },
                },
                required: ['kind', 'planId', 'relativePath', 'ordinal', 'contentHash'],
                additionalProperties: false,
              },
            },
            required: ['content', 'status'],
            additionalProperties: false,
          },
        },
      },
      required: ['todos'],
      additionalProperties: false,
    },
    policy: 'on-request',
    run: (args, ctx) => todoWrite(args, ctx),
  },
  {
    name: 'create_plan',
    description:
      'Create or replace a juscite-owned implementation plan. Available in Plan mode: investigate first, then call this once you understand the task to save the full Markdown plan. Writes the supplied Markdown to a reserved plan artifact under .juscitesdd/plan and returns structured metadata. Call again to revise.',
    inputSchema: {
      type: 'object',
      properties: {
        markdown: string('Complete Markdown plan content to save.'),
        source_request: string('Original user request that this plan answers.'),
        title: string('Short display title for the plan.'),
        operation: { type: 'string', enum: ['draft', 'refine'], description: 'Use "draft" for a new plan, "refine" when revising an existing one.' },
        plan_id: string('Optional reserved plan id; when supplied, must match the juscite plan context.'),
        plan_relative_path: string('Optional reserved relative path; must live directly under .juscitesdd/plan.'),
      },
      required: ['markdown', 'operation'],
      additionalProperties: false,
    },
    policy: 'on-request',
    run: (args, ctx) => createPlan(args, ctx),
  },
  // A7 用户输入追问 - same implementation under both names (original
  // local-tool-host.js:258-292). inputSchema mirrors the original's
  // {prompt|question|message} free-question surface plus the structured
  // questions[] the original executor accepted (declared here so strict
  // schema validation forwards it - the original schema omitted it, audit
  // §A7 "可选 questions[] 结构问").
  {
    name: 'user_input',
    description:
      'Ask the GUI user a structured question and wait for the answer. Use questions[] for structured fields (each {question, options?[{label,description}], header?, id?}); without it the free-text prompt/question/message becomes one text field. The tool suspends until the user answers or cancels; a cancelled ask returns isError.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: string('Free-text question shown when no questions[] is given.'),
        question: string('Alias of prompt.'),
        message: string('Alias of prompt.'),
        questions: {
          type: 'array',
          description: 'Optional structured questions; each becomes one form field.',
          items: {
            type: 'object',
            properties: {
              header: string('Section header (default "Question N").'),
              id: string('Answer key (default "{inputId}_{n}").'),
              question: string('Required. The question text.'),
              options: {
                type: 'array',
                description: 'Selectable options; empty = free-text field.',
                items: {
                  type: 'object',
                  properties: {
                    label: string('Required. Option label.'),
                    description: string('Option explanation shown under the label.'),
                  },
                  required: ['label'],
                },
              },
            },
            required: ['question'],
          },
        },
      },
      required: [],
    },
    policy: 'on-request',
    run: (args, ctx) => userInputAsk(args, ctx),
  },
  {
    name: 'request_user_input',
    description: 'Ask the GUI user a structured question and wait for the answer (legacy alias of user_input - identical behavior).',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: string('Free-text question shown when no questions[] is given.'),
        question: string('Alias of prompt.'),
        message: string('Alias of prompt.'),
        questions: {
          type: 'array',
          description: 'Optional structured questions; each becomes one form field.',
          items: {
            type: 'object',
            properties: {
              header: string('Section header (default "Question N").'),
              id: string('Answer key (default "{inputId}_{n}").'),
              question: string('Required. The question text.'),
              options: {
                type: 'array',
                description: 'Selectable options; empty = free-text field.',
                items: {
                  type: 'object',
                  properties: {
                    label: string('Required. Option label.'),
                    description: string('Option explanation shown under the label.'),
                  },
                  required: ['label'],
                },
              },
            },
            required: ['question'],
          },
        },
      },
      required: [],
    },
    policy: 'on-request',
    run: (args, ctx) => userInputAsk(args, ctx),
  },
  // ---- B3 skill quartet (original builtin-skill-tools.js) ----
  {
    name: 'search_skills',
    description:
      'Search the skill catalog only after checking Juscite native tools, workflows, and packaged skills and identifying a capability gap. Native skills are preferred; user/project/plugin skills are supplemental fallbacks. Returns concise candidates only; use load_skill to read one selected skill.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Short description of the current legal or office task.' },
        limit: { type: 'number', description: 'Maximum number of candidate skills to return. Defaults to 20, maximum 100.' },
      },
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => searchSkills(args),
  },
  {
    name: 'load_skill',
    description:
      'Load exactly one selected skill. Prefer a Juscite-native skill; load a supplemental user/project/plugin skill only for a concrete gap the native path cannot satisfy or when the user explicitly requires that named skill.',
    inputSchema: {
      type: 'object',
      properties: {
        skill_id: { type: 'string', description: 'Exact skill id returned by search_skills.' },
      },
      required: ['skill_id'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => loadSkill(args),
  },
  {
    name: 'refresh_skills',
    description: 'Rescan all configured skill roots and refresh the available skills list. Use after installing or modifying skills manually.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    policy: 'auto',
    run: (_args, ctx) => refreshSkills(ctx),
  },
  {
    name: 'install_skill',
    description:
      'Install a skill from a local directory into the Juscite user skills folder (~/.juscite/skills) and make it available immediately. The source directory must contain a SKILL.md or skill.json file.',
    inputSchema: {
      type: 'object',
      properties: {
        source_path: { type: 'string', description: 'Absolute path to a directory containing a skill package (with SKILL.md or skill.json).' },
        overwrite: { type: 'boolean', description: 'If true, overwrite an existing skill with the same name.' },
      },
      required: ['source_path'],
      additionalProperties: false,
    },
    policy: 'on-request',
    run: (args, ctx) => installSkill(args, ctx),
  },
  // ---- B3-3 文书四工具 (original builtin-document-*.js) ----
  {
    name: 'document_skill_execute',
    description:
      "Create or edit Word/PDF/Excel files with Juscite's local document Skill instead of bash or Office MCP. Word uses docx/from-markdown: complete Markdown in content, outputPath=.docx. PDF from an existing Word file uses pdf/from-docx: args=[\"--input\",\"report.docx\",\"--output\",\"report.pdf\"] and is rendered only by Juscite's bundled runtime/fonts, never by user-installed LibreOffice, Office, WPS, Acrobat, Preview, or system fonts. New PPT/PPTX creation is intentionally unsupported here and must use the unified open-kimi-ppt Skill. content must be complete final source; never pass cache-hygiene text, previews, ellipses, omitted/truncated markers, or placeholders. Valid pairs: docx=inspect|normalize|page|replace|from-markdown|template-fill; pdf=from-docx; xlsx=inspect|from-json|replace; pptx=inspect|replace; reference=inspect|apply; profile=profiles|apply; legacy=convert. Do not probe with help/list or search for another PDF/PPT tool.",
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['docx', 'pdf', 'xlsx', 'pptx', 'reference', 'profile', 'legacy'] },
        operation: {
          type: 'string',
          enum: ['inspect', 'normalize', 'page', 'replace', 'from-markdown', 'from-docx', 'template-fill', 'from-json', 'apply', 'profiles', 'convert'],
          description: 'Operation must match kind. For new Word documents use docx/from-markdown; legacy/convert is only for old .doc/.xls/.ppt files.',
        },
        content: {
          type: 'string',
          description: 'Complete final inline Markdown for docx/from-markdown. Never use a preview, ellipsis, cache-hygiene/history marker, omitted/truncated note, or placeholder.',
        },
        outputPath: {
          type: 'string',
          description: 'Destination .docx path for inline document creation. Relative paths resolve inside the thread workspace.',
        },
        profile: {
          type: 'string',
          enum: ['legal-default', 'academic', 'litigation'],
          description: 'Optional Word formatting profile for inline docx/from-markdown.',
        },
        args: {
          type: 'array',
          items: { type: 'string' },
          description: 'Advanced worker arguments after the operation, e.g. ["--input","a.docx","--output","b.docx"]. Paths may be relative to the thread workspace.',
        },
      },
      required: ['kind', 'operation'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: async (args, ctx) => outcome(await documentSkillExecute(args, ctx)),
  },
  {
    name: 'request_document_preferences',
    description:
      'Request document drafting preferences from the user before generating a legal document. Given a document type (complaint, answer, agency_opinion, legal_opinion, lawyer_letter, contract, judgment) and an optional case summary, this tool presents document-type-specific Chinese preference questions and returns the user selections. Always call this tool before drafting any legal document when a document-drafting skill is active.',
    inputSchema: {
      type: 'object',
      properties: {
        documentType: {
          type: 'string',
          description: 'Type of legal document to draft. Use one of: complaint, answer, agency_opinion, legal_opinion, lawyer_letter, contract, judgment. Use "unknown" if uncertain.',
        },
        caseSummary: { type: 'string', description: 'Optional brief summary of the case or document context, used to personalize the prompt.' },
      },
      required: ['documentType'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: async (args, ctx) => outcome(await requestDocumentPreferences(args, ctx)),
  },
  {
    name: 'resolve_legal_document_template',
    description:
      'Resolve a hidden built-in legal document template by document type and case context. Use this before autonomously drafting a civil complaint or civil answer when the user has not supplied or selected a custom template. A user-uploaded or explicitly supplied custom template always has higher priority and must not be overridden. If a matching embedded template is returned, follow its structure before creating a structure from scratch.',
    inputSchema: {
      type: 'object',
      properties: {
        documentType: { type: 'string', enum: ['complaint', 'answer'], description: 'Use complaint for 民事起诉状 and answer for 民事答辩状.' },
        query: { type: 'string', description: 'Case cause and concise task context. Include the exact or likely案由, such as 民间借贷纠纷、物业服务合同纠纷.' },
      },
      required: ['documentType', 'query'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: async (args) => outcome(resolveLegalDocumentTemplateTool(args)),
  },
  {
    name: 'request_office_fallback',
    description:
      "Unlock Office MCP for the current turn only after Juscite's trusted document_skill_execute tool recorded a genuine structural limitation. Model-created tickets/files cannot unlock it.",
    inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
    policy: 'auto',
    run: async (_args, ctx) => outcome(await requestOfficeFallback(ctx)),
  },
  // ---- B3-4 合规与上下文三工具 (original builtin-data-compliance-tool.js /
  // builtin-fact-verification-tool.js / builtin-compress-context-tool.js) ----
  {
    name: 'data_compliance',
    description:
      'Submit a data compliance review or desensitization task. ' +
      'Use action="review" for compliance checks on documents or code. ' +
      'Use action="desensitize" to remove personal/sensitive information. ' +
      'Use action="poll" with task_id to check an existing task. ' +
      'When the user mentions sensitive personal information or asks to desensitize, use action="desensitize". ' +
      'When the user asks to review a contract, privacy policy, or code for compliance risks, use action="review".',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['review', 'desensitize', 'poll'],
          description: 'review=合规审查, desensitize=脱敏, poll=查询已有任务状态',
        },
        mode: { type: 'string', enum: ['text', 'file'], description: '输入方式：text 直接传文本，file 通过文件路径读取' },
        text: { type: 'string', description: '待审查/脱敏的文本，mode=text 时必填' },
        file_path: {
          type: 'string',
          description: '待审查/脱敏的文件路径，可使用绝对路径或当前案件工作区的相对路径，mode=file 时必填',
        },
        document_name: { type: 'string', description: '任务名称，可选' },
        review_type: { type: 'string', enum: ['document', 'code'], description: '审查类型，仅 action=review 时有效，默认 document' },
        output_dir: { type: 'string', description: '脱敏输出目录，仅 action=desensitize 且 mode=file 时可选' },
        output_format: { type: 'string', enum: ['md', 'docx', 'txt'], description: '脱敏输出格式，仅 action=desensitize 且 mode=file 时可选' },
        task_id: { type: 'string', description: '已有任务编号，仅 action=poll 时必填' },
      },
      required: ['action'],
      additionalProperties: false,
    },
    policy: 'on-request',
    // B6: long-running compliance tasks stream their per-poll progress as
    // accumulated snapshots (pollTaskUntilDone -> onUpdate) - the shell's
    // tool block grows while the worker runs; the final shape stays exactly
    // the audit §B1 per-tool table row.
    run: (args, ctx, onUpdate) => dataComplianceTool(args, ctx, onUpdate),
  },
  {
    name: 'fact_verification_finalize',
    description:
      'Finalize a fact-checking task as a structured claim-by-claim evidence ledger. Every non-unverified conclusion needs source titles and URLs actually returned by prior research tools.',
    inputSchema: {
      type: 'object',
      properties: {
        claims: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              statement: { type: 'string' },
              verdict: { type: 'string', enum: ['verified', 'contradicted', 'mixed', 'unverified'] },
              rationale: { type: 'string' },
              evidence: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    title: { type: 'string' },
                    url: { type: 'string' },
                    support: { type: 'string' },
                  },
                  required: ['title', 'url'],
                  additionalProperties: false,
                },
              },
            },
            required: ['statement', 'verdict', 'rationale', 'evidence'],
            additionalProperties: false,
          },
        },
        unresolved: { type: 'array', items: { type: 'string' } },
      },
      required: ['claims'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: async (args) => factVerificationFinalize(args),
  },
  {
    name: 'compress_context',
    description: [
      '当对话历史较长、token 消耗较大时，显式压缩上下文以降低后续请求的费用。',
      '压缩后旧的对话记录会被替换为一段摘要，减少后续请求的输入 token 数量。',
      '',
      '建议在以下时机调用：',
      '- 完成一个重要子任务后',
      '- 开始新的工作阶段前',
      '- 你觉得上下文已较为庞大时',
      '',
      '参数说明：',
      '- `keep_recent`：保留最近多少条完整的对话记录，默认 4。',
      '- `mode`：压缩模式，"normal"=普通（保留最近 4 条）、"aggressive"=激进（保留最近 2 条）、"force"=强制（只保留最近 1 条）。',
      '',
      '调用后会返回节省的 token 数量和预估费用。',
    ].join('\n'),
    inputSchema: {
      type: 'object',
      properties: {
        keep_recent: { type: 'number', description: '保留最近多少条完整的对话记录（默认 4）', default: 4 },
        mode: {
          type: 'string',
          enum: ['normal', 'aggressive', 'force'],
          description: '压缩模式：normal=普通(保留4条), aggressive=激进(保留2条), force=强制(保留1条)',
        },
      },
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args, ctx) => compressContextTool(args, ctx),
  },
  // ---- C2 knowledge 14 (ROADMAP B5; original knowledge-tool-provider.js,
  // policy:'auto' on ALL 14 like the original defineTool tables) ----
  {
    name: 'knowledge_search',
    description:
      'Search the local legal knowledge base for relevant source files and compact excerpts by semantic keyword query. Returns ranked source references and snippets; use knowledge_read_file only when the exact full passage is needed. Supports pyramid layer filtering — pass a layer (principle, architecture, standard, implementation, experience) to narrow results. Do not call this again for the same question when knowledge_auto_retrieve already returned usable local evidence.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query for legal terms, clauses, case names, or keywords' },
        limit: { type: 'number', minimum: 1, maximum: 20, description: 'Max results considered by retrieval (default 8, max 20); model-facing output is compacted further' },
        layer: { type: 'string', enum: ['principle', 'architecture', 'standard', 'implementation', 'experience'], description: 'Optional: restrict to a specific knowledge layer. The knowledge base has 5 layers: L1原则, L2架构, L3规范, L4实现, L5经验. Use this when you know what abstraction level you need.' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => knowledgeSearch(args),
  },
  {
    name: 'knowledge_list_tree',
    description:
      'List one bounded page of the managed knowledge-base folder. Folder entries include childCount but do not recursively embed every descendant; pass prefix to open a folder and offset to continue. Prefer knowledge_search when looking for content.',
    inputSchema: {
      type: 'object',
      properties: {
        prefix: { type: 'string', description: 'Optional subfolder path to list. Omit to list the root.' },
        offset: { type: 'number', minimum: 0, description: 'Zero-based page offset. Default 0.' },
        limit: { type: 'number', minimum: 1, maximum: KNOWLEDGE_TREE_MAX_LIMIT, description: `Page size. Default ${KNOWLEDGE_TREE_DEFAULT_LIMIT}, max ${KNOWLEDGE_TREE_MAX_LIMIT}.` },
      },
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => knowledgeListTree(args),
  },
  {
    name: 'knowledge_read_file',
    description:
      'Read model-consumable text from a specific file in the managed knowledge base by relative path. Text files are read as UTF-8; PDF/Office/image documents use the same extraction/OCR pipeline as indexing. Returns at most the first 200 lines (or a page via offset/limit) to bound token cost; use offset to continue reading a large document page by page.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative file path within the knowledge base (e.g. "contracts/NDA.md" or "法规/民法典.pdf")' },
        offset: { type: 'number', description: '1-based starting line. Default 1.' },
        limit: { type: 'number', description: 'Max lines to return. Default 200, max 500.' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => knowledgeReadFile(args),
  },
  {
    name: 'knowledge_write_file',
    description:
      'Create or overwrite a file in the managed knowledge base. The content is plain text (UTF-8). Use this to save generated documents, legal memos, research notes, or any text content into the knowledge base for future reference.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative file path within the knowledge base (e.g. "memos/分析报告.md" or "合同审查/2024-供应商合同.md"). Parent folders are auto-created.' },
        content: { type: 'string', description: 'File content as plain UTF-8 text' },
      },
      required: ['path', 'content'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => knowledgeWriteFile(args),
  },
  {
    name: 'knowledge_create_folder',
    description:
      'Create a new folder under managed root. Use this to organize documents into categories (e.g. "合同审查", "法规汇编", "案例研究"). Parent folders are auto-created.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative folder path (e.g. "项目文档/2024")' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => knowledgeCreateFolder(args),
  },
  {
    name: 'knowledge_move',
    description:
      'Move or rename a file or folder within the managed knowledge base. Use this to reorganize documents, fix naming, or move files between folders. Works for both files and folders.',
    inputSchema: {
      type: 'object',
      properties: {
        sourcePath: { type: 'string', description: 'Current relative path of the file or folder' },
        destPath: { type: 'string', description: 'New relative path (can include different parent folder for move, or just new name for rename)' },
      },
      required: ['sourcePath', 'destPath'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => knowledgeMove(args),
  },
  {
    name: 'knowledge_classify',
    description:
      'Automatically classify managed knowledge-base files into practical category folders such as 法规规范, 合同协议, 诉讼仲裁, 案例判例, 调研报告, 模板范本, 音视频, 图片资料, 表格数据, and 其他资料. Use this after uploading mixed files or when the user asks to整理/分类 the knowledge base.',
    inputSchema: {
      type: 'object',
      properties: {
        paths: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional selected relative file/folder paths. Omit to classify all managed files.',
        },
        targetRoot: { type: 'string', description: 'Optional root folder under which category folders should be created.' },
        dryRun: { type: 'boolean', description: 'Preview planned moves without changing files.' },
      },
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => knowledgeClassify(args),
  },
  {
    name: 'knowledge_delete',
    description:
      'Delete a file or folder from the managed knowledge base. Folder deletion is recursive. Use this to clean up outdated or incorrect documents. Cannot be undone.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative path of the file or folder' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => knowledgeDelete(args),
  },
  {
    name: 'knowledge_sync',
    description:
      'Trigger a full sync of the knowledge base. Scans source directories, ingests new/modified text files, chunks them, and rebuilds the search index. Use this after adding files externally (e.g. via the file system) to make them searchable.',
    inputSchema: {
      type: 'object',
      properties: {
        maxFiles: {
          type: 'number',
          minimum: 1,
          maximum: KNOWLEDGE_SYNC_MAX_FILES,
          description: `Max files to process (default ${DEFAULT_KNOWLEDGE_SYNC_MAX_FILES}, max ${KNOWLEDGE_SYNC_MAX_FILES}). This changes local indexing coverage, not model-visible result size.`,
        },
      },
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => knowledgeSync(args),
  },
  {
    name: 'knowledge_diagnostics',
    description:
      'Get the current status and statistics of the knowledge base. Returns document count, chunk count, sync timestamp, enabled state, and source roots. Use this to check whether the knowledge base is ready before searching.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    policy: 'auto',
    run: () => knowledgeDiagnostics(),
  },
  {
    name: 'knowledge_auto_retrieve',
    description:
      'One-step compact local knowledge retrieval for a user question or task. Returns one bounded context block plus lightweight source references; call knowledge_read_file only when an exact full passage is required. Choose this OR knowledge_search for the initial local retrieval instead of calling both with near-identical queries. Supports pyramid layer routing — optionally specify principle, architecture, standard, implementation, or experience.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'The user question or task that needs knowledge context' },
        excludeExpired: { type: 'boolean', description: 'Whether to filter out expired/deprecated content (default true)' },
        layer: { type: 'string', enum: ['principle', 'architecture', 'standard', 'implementation', 'experience'], description: 'Optional: restrict search to a specific pyramid knowledge layer (L1-L5). Auto-detected from query when omitted.' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => knowledgeAutoRetrieve(args),
  },
  {
    name: 'knowledge_legal_external_sources',
    description:
      'Search authoritative legal external sources for current regulations, cases, and legal interpretations. For National Laws and Regulations Database citations, use the verified canonical records.path returned by this tool; never cite flk.npc.gov.cn/index?... as a statute detail page.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'The legal topic to search for externally' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => knowledgeLegalExternalSources(args),
  },
  {
    name: 'knowledge_citation_verify',
    description:
      'Verify all citations in a completed paper draft against the knowledge base index. Extracts citation markers ([1], [2,3], [1-3]), cross-references each one against stored documents, and reports any unverifiable or misattributed citations. Use this AFTER drafting a paper or legal document and BEFORE delivering it. Only works on drafts that use [N] format citation markers.',
    inputSchema: {
      type: 'object',
      properties: {
        draft: { type: 'string', description: 'The complete paper or document draft text containing [N] format citation markers' },
      },
      required: ['draft'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => knowledgeCitationVerify(args),
  },
  {
    name: 'knowledge_writing_style',
    description:
      'Get the team writing style guide including legal syllogism structure, argumentation rhythm, citation requirements, document type templates (complaint, defense, legal opinion, agency opinion), and risk warning templates. Use this when drafting any legal document to ensure consistent team style.',
    inputSchema: {
      type: 'object',
      properties: {
        documentType: { type: 'string', description: 'Optional document type: "complaint", "defense", "legalOpinion", "agencyOpinion"' },
      },
      additionalProperties: false,
    },
    policy: 'auto',
    run: async (args) => knowledgeWritingStyle(args),
  },
  // ---- C1 memory four (ROADMAP B5; original memory-tool-provider.js,
  // policies auto/auto/on-request/on-request like the original tables) ----
  {
    name: 'memory_search',
    description: 'Search active long-term memories before creating, updating, or forgetting one.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        scope: { type: 'string', enum: ['user', 'workspace', 'project'] },
        category: { type: 'string', enum: ['profile', 'preference', 'workflow', 'project', 'interest', 'matter', 'other'] },
        include_deleted: { type: 'boolean' },
        limit: { type: 'number', minimum: 1, maximum: 50 },
      },
      required: ['query'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args, ctx) => memorySearch(args, ctx),
  },
  {
    name: 'memory_create',
    description: 'Create or deduplicate a long-term memory. Automatic captures are policy-checked and may require confirmation.',
    inputSchema: {
      type: 'object',
      properties: {
        content: { type: 'string' },
        scope: { type: 'string', enum: ['user', 'workspace', 'project'] },
        category: { type: 'string', enum: ['profile', 'preference', 'workflow', 'project', 'interest', 'matter', 'other'] },
        recall_policy: { type: 'string', enum: ['always', 'relevant'] },
        capture_source: {
          type: 'string',
          enum: ['automatic', 'explicit', 'confirmed', 'manual'],
        },
        confidence: { type: 'number', minimum: 0, maximum: 1 },
        workspace: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
      },
      required: ['content'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args, ctx) => memoryCreate(args, ctx),
  },
  {
    name: 'memory_update',
    description: 'Update or disable an existing long-term memory.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        content: { type: 'string' },
        scope: { type: 'string', enum: ['user', 'workspace', 'project'] },
        category: { type: 'string', enum: ['profile', 'preference', 'workflow', 'project', 'interest', 'matter', 'other'] },
        recall_policy: { type: 'string', enum: ['always', 'relevant'] },
        tags: { type: 'array', items: { type: 'string' } },
        confidence: { type: 'number', minimum: 0, maximum: 1 },
        disabled: { type: 'boolean' },
        restore: { type: 'boolean' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    policy: 'on-request',
    run: (args, ctx) => memoryUpdate(args, ctx),
  },
  {
    name: 'memory_delete',
    description: 'Delete a long-term memory by writing a tombstone.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
      additionalProperties: false,
    },
    policy: 'on-request',
    run: (args) => memoryDelete(args),
  },
  // ---------------------------------------------------------------------------
  // F2 学习迭代六命令 (ROADMAP B5; feature-checklist §F2). The original exposed
  // these as shell IPC only (learning-iteration:status/list/get/queue/cancel/
  // rollback) - the runtime hosts the same commands now (server/learning
  // iteration service over the real C2 knowledge base + memory store), and
  // this tool face proxies them through the /v1/learning-iteration/* HTTP
  // routes (same single-writer discipline as the knowledge/memory tools).
  // Read trio (status/list/get) is policy auto; the mutating trio (queue/
  // cancel/rollback) is on-request and parks under every asking policy.
  // ---------------------------------------------------------------------------
  {
    name: 'learning_iteration_status',
    description: 'Report the learning-iteration pipeline state: idle/running/waiting/disabled, last run summary, eligibility, and pending source count.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    policy: 'auto',
    run: () => learningFace('/v1/learning-iteration/status'),
  },
  {
    name: 'learning_iteration_list',
    description: 'List learning-iteration run records (most recent first): id, title, status, counts, canRollback.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    policy: 'auto',
    run: () => learningFace('/v1/learning-iteration/list'),
  },
  {
    name: 'learning_iteration_get',
    description: 'Read one learning-iteration run record: summary counts, full REPORT.md, and the user-facing report.',
    inputSchema: {
      type: 'object',
      properties: { id: string('Required. The run record id (learning_iteration_list returns them).') },
      required: ['id'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => learningFace(`/v1/learning-iteration/${encodeURIComponent(learningIdArg(args))}`),
  },
  {
    name: 'learning_iteration_queue',
    description: 'Queue a learning iteration run for the next idle slot (or start it immediately when idle). It analyzes recent interactions and publishes validated memories, skills, and knowledge notes with rollback protection.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    policy: 'on-request',
    run: () => learningFace('/v1/learning-iteration/queue', { method: 'POST', body: {} }),
  },
  {
    name: 'learning_iteration_cancel',
    description: 'Cancel a waiting or running learning iteration. The current stage finishes; nothing publishes afterwards.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    policy: 'on-request',
    run: () => learningFace('/v1/learning-iteration/cancel', { method: 'POST', body: {} }),
  },
  {
    name: 'learning_iteration_rollback',
    description: 'Roll back one completed learning iteration: removes memories it created, restores knowledge notes and skills it changed, and marks the record rolled_back. Refuses when anything changed since the run.',
    inputSchema: {
      type: 'object',
      properties: { id: string('Required. The run record id to roll back.') },
      required: ['id'],
      additionalProperties: false,
    },
    policy: 'on-request',
    run: (args) => learningFace(`/v1/learning-iteration/${encodeURIComponent(learningIdArg(args))}/rollback`, { method: 'POST', body: {} }),
  },
  // ---- C4 attachment trio (ROADMAP B6; audit named-caliber-2.md §3): the
  // read face for user-uploaded attachments. policy auto on all three
  // (read-only; uploads are user-side GUI actions) - the attachment scope
  // check lives at the runtime face (403 on a thread/workspace miss).
  {
    name: 'attachment_get',
    description: 'Read an attachment metadata record by id (name, MIME type, byte size, sha256 hash, image dimensions when present, thread/workspace scope). Use attachment_read_content for the bytes or extracted text.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Attachment id (att_…, from the user message context or attachment diagnostics).' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => attachmentGet(args),
  },
  {
    name: 'attachment_read_content',
    description:
      'Read a user-uploaded attachment this thread is scoped for. mode="text" (default) reads UTF-8 text by 1-based line offset/limit; mode="grep" returns matching line numbers + previews for a query (use this first to locate a clause/案号 in a large document); mode="base64" returns the raw bytes bounded. This is the reading tool the <uploaded_document_map> block references.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Attachment id (att_…).' },
        mode: { type: 'string', enum: ['text', 'grep', 'base64'], description: 'text (default): line window; grep: locate lines by query; base64: raw bytes.' },
        query: { type: 'string', description: 'Required with mode="grep".' },
        offset: { type: 'number', description: '1-based start line for mode="text". Default 1.' },
        limit: { type: 'number', description: 'Max lines for mode="text". Default 200, max 2000.' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args, ctx) => attachmentReadContent(args, ctx),
  },
  {
    name: 'attachment_diagnostics',
    description: 'Report the attachment store face: enabled, rootDir, count, totalBytes. Use this to check which attachments exist before referencing ids.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    policy: 'auto',
    run: () => attachmentDiagnostics(),
  },
  // ---- A8 delegation (ROADMAP B7; original delegation-tool-provider.js
  // inputSchema verbatim: {label?, prompt, workspace?, model?}, required
  // [prompt], policy auto) ----
  {
    name: 'delegate_task',
    description: 'Run a bounded child agent task and return its summary.',
    inputSchema: {
      type: 'object',
      properties: {
        label: string('Short label for the child run; it names the child session (renderer chip + thread title).'),
        prompt: string('Required. The complete task for the child agent; it runs in its own session and returns a summary.'),
        workspace: string('Optional workspace for the child turn; defaults to this thread\'s workspace.'),
        model: string('Optional model for the child turn; defaults to this thread\'s model.'),
      },
      required: ['prompt'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args, ctx) => delegateTask(args, ctx),
  },
  // ---- K3 Codex 账号模式 (ROADMAP B7; runtime /v1/runtime/auth/* face) ----
  {
    name: 'codex_auth_status',
    description:
      'Check the ChatGPT (Codex) account login state: loggedIn, email, planType, credentialSource ("local" = the user\'s own Codex app login, "juscite" = signed in inside Juscite), available models and quota windows. Use this before Codex-account work or to verify whether a login completed.',
    inputSchema: {
      type: 'object',
      properties: {
        refresh: { type: 'boolean', description: 'Force a token refresh check on the codex side. Default false (cached read).' },
      },
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args) => codexAuthStatus(args),
  },
  {
    name: 'codex_auth_login',
    description:
      'Start the hosted ChatGPT account login. Returns authUrl for the USER to open in a browser; the flow completes in the background and codex_auth_status then reports loggedIn. Only when the user explicitly asks to connect their ChatGPT account.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    policy: 'on-request',
    run: () => codexAuthLogin(),
  },
  {
    name: 'codex_auth_logout',
    description:
      'Sign out of the ChatGPT account that was connected inside Juscite. Refuses (isError) when the login is shared from the user\'s own local Codex/ChatGPT app - it must be signed out there. Only when the user explicitly asks to disconnect.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    policy: 'on-request',
    run: () => codexAuthLogout(),
  },
];

// ---------------------------------------------------------------------------
// B5 external MCP catalog (runtime holds the SDK clients; this process is a
// thin protocol face). Direct mode below the auto threshold exposes every
// catalog tool as `mcp_<server>_<tool>`; at/above 24 tools (or mode=search)
// only the BM25 discovery quartet is advertised, exactly like the original.
// ---------------------------------------------------------------------------

interface McpCatalogSnapshot {
  enabled: boolean;
  initialized: boolean;
  primaryLegalSource: string | null;
  search: {
    enabled: boolean;
    mode: string;
    active: boolean;
    indexedToolCount: number;
    advertisedToolCount: number;
    topKDefault: number;
    topKMax: number;
    minScore: number;
  };
  servers: Array<Record<string, unknown>>;
  tools: McpCatalogRecord[];
}

const EMPTY_CATALOG: McpCatalogSnapshot = {
  enabled: false,
  initialized: true,
  primaryLegalSource: null,
  search: {
    enabled: false,
    mode: 'auto',
    active: false,
    indexedToolCount: 0,
    advertisedToolCount: 0,
    topKDefault: DEFAULT_MCP_SEARCH.topKDefault,
    topKMax: DEFAULT_MCP_SEARCH.topKMax,
    minScore: DEFAULT_MCP_SEARCH.minScore,
  },
  servers: [],
  tools: [],
};

let catalogCache: { at: number; value: McpCatalogSnapshot } | undefined;
const CATALOG_TTL_MS = 1_500;

/** Fetch the sanitized catalog from the runtime face. Failure is honest: an
 * empty catalog (static tools keep working), never a fabricated entry. */
async function fetchCatalog(force = false): Promise<McpCatalogSnapshot> {
  if (!force && catalogCache && Date.now() - catalogCache.at < CATALOG_TTL_MS) return catalogCache.value;
  try {
    const res = await runtimeFetch('/v1/runtime/mcp/catalog', { timeoutMs: 5_000 });
    const value = res.status === 200 && res.body && typeof res.body === 'object'
      ? (res.body as McpCatalogSnapshot)
      : EMPTY_CATALOG;
    catalogCache = { at: Date.now(), value };
    return value;
  } catch {
    catalogCache = { at: Date.now(), value: EMPTY_CATALOG };
    return EMPTY_CATALOG;
  }
}

function searchConfigOf(catalog: McpCatalogSnapshot): McpSearchConfig {
  return {
    ...DEFAULT_MCP_SEARCH,
    enabled: true,
    mode: catalog.search.mode as McpSearchConfig['mode'],
    autoThresholdToolCount: DEFAULT_MCP_SEARCH.autoThresholdToolCount,
    topKDefault: catalog.search.topKDefault,
    topKMax: catalog.search.topKMax,
    minScore: catalog.search.minScore,
  };
}

interface DynamicTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  policy: 'auto' | 'on-request' | 'never';
  kind: 'search' | 'describe' | 'call' | 'refresh' | 'external';
  toolId?: string;
}

function dynamicTools(catalog: McpCatalogSnapshot): DynamicTool[] {
  if (!catalog.enabled || catalog.tools.length === 0) return [];
  if (catalog.search.active) {
    return [
      {
        name: MCP_SEARCH_TOOL_NAME,
        description: 'Search connected MCP tools by natural-language intent, server, action, and parameter names.',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'The user intent or task to find MCP tools for.' },
            topK: { type: 'number', description: 'Maximum number of matching tools to return.' },
            serverId: { type: 'string', description: 'Optional MCP server id to search within.' },
          },
          required: ['query'],
        },
        policy: 'auto',
        kind: 'search',
      },
      {
        name: MCP_DESCRIBE_TOOL_NAME,
        description: 'Return the full schema and metadata for a connected MCP tool found by mcp_search.',
        inputSchema: {
          type: 'object',
          properties: { toolId: { type: 'string', description: 'Canonical MCP tool id in the form serverId/toolName.' } },
          required: ['toolId'],
        },
        policy: 'auto',
        kind: 'describe',
      },
      {
        name: MCP_CALL_TOOL_NAME,
        description: 'Call a connected MCP tool by canonical tool id with JSON arguments.',
        inputSchema: {
          type: 'object',
          properties: {
            toolId: { type: 'string', description: 'Canonical MCP tool id in the form serverId/toolName.' },
            arguments: { type: 'object', description: 'Arguments matching the MCP tool input schema.' },
          },
          required: ['toolId', 'arguments'],
        },
        policy: 'on-request',
        kind: 'call',
      },
      {
        name: MCP_REFRESH_CATALOG_TOOL_NAME,
        description: 'Refresh the MCP tool catalog and rebuild the local search index.',
        inputSchema: { type: 'object', properties: {} },
        policy: 'auto',
        kind: 'refresh',
      },
    ];
  }
  return catalog.tools.map((record) => ({
    name: record.normalizedName,
    description: record.description || `MCP tool ${record.toolName} from ${record.serverId}`,
    inputSchema: (record.inputSchema as Record<string, unknown>) ?? { type: 'object' },
    policy: record.policy,
    kind: 'external' as const,
    toolId: record.toolId,
  }));
}

function hasHardArgumentIssues(issues: string[]): string[] {
  return issues.filter((issue) => !issue.startsWith('[soft]'));
}

/** Proxy one external MCP call through the runtime (approval gate + SDK client
 * live there; this process never holds a token). */
async function proxyExternalCall(toolId: string, args: Record<string, unknown>, ctx: { threadId: string }): Promise<Record<string, unknown> | ToolResultIsError> {
  const res = await runtimeFetch('/v1/runtime/mcp/call', {
    method: 'POST',
    body: { toolId, arguments: args, threadId: ctx.threadId },
    timeoutMs: 180_000,
  });
  if (res.status !== 200 || !res.body || typeof res.body !== 'object') {
    throw new ToolError(`MCP tool ${toolId} failed (${res.status}: ${res.body?.message ?? 'no message'})`);
  }
  return res.body.isError === true ? new ToolResultIsError(res.body) : (res.body as Record<string, unknown>);
}

async function runDynamicTool(tool: DynamicTool, args: Record<string, unknown>): Promise<Record<string, unknown> | ToolResultIsError> {
  const catalog = await fetchCatalog(tool.kind === 'refresh');
  if (tool.kind === 'search') {
    const query = typeof args.query === 'string' ? args.query.trim() : '';
    if (!query) return new ToolResultIsError({ error: 'query is required' });
    const serverId = typeof args.serverId === 'string' ? args.serverId.trim() : '';
    const config = searchConfigOf(catalog);
    const records = serverId ? catalog.tools.filter((record) => record.serverId === serverId) : catalog.tools;
    const results = searchMcpTools(records, query, clampTopK(args.topK, config), config);
    return {
      query,
      totalIndexed: catalog.tools.length,
      searchedTools: records.length,
      results,
    };
  }
  if (tool.kind === 'describe') {
    const toolId = typeof args.toolId === 'string' ? args.toolId.trim() : '';
    const record = catalog.tools.find((entry) => entry.toolId === toolId);
    if (!record) return new ToolResultIsError({ error: `unknown MCP tool: ${toolId || '(missing toolId)'}` });
    return describeCatalogRecord(record);
  }
  if (tool.kind === 'refresh') {
    const res = await runtimeFetch('/v1/runtime/mcp/refresh', { method: 'POST', body: {}, timeoutMs: 120_000 });
    if (res.status !== 200 || !res.body) {
      throw new ToolError(`MCP catalog refresh failed (${res.status}: ${res.body?.message ?? 'no message'})`);
    }
    return res.body as Record<string, unknown>;
  }
  // direct external tool or mcp_call: resolve the owning turn first (the
  // runtime approval gate attributes the park to that thread), then proxy.
  const ctx = await resolveThreadContext(tool.kind === 'call' ? MCP_CALL_TOOL_NAME : tool.name);
  const toolId = tool.kind === 'call'
    ? (typeof args.toolId === 'string' ? args.toolId.trim() : '')
    : (tool.toolId ?? '');
  const callArgs = tool.kind === 'call'
    ? (args.arguments && typeof args.arguments === 'object' && !Array.isArray(args.arguments)
        ? (args.arguments as Record<string, unknown>)
        : {})
    : args;
  const record = catalog.tools.find((entry) => entry.toolId === toolId);
  if (!record) return new ToolResultIsError({ error: `unknown MCP tool: ${toolId || '(missing toolId)'}` });
  const issues = [
    ...validateMcpArguments(callArgs, record.inputSchema),
    ...validateSearchArguments(record.toolName, callArgs),
  ];
  const hardIssues = hasHardArgumentIssues(issues);
  if (hardIssues.length > 0) {
    return new ToolResultIsError({
      error: `MCP arguments do not match the schema for ${toolId}`,
      code: 'mcp_argument_validation_failed',
      issues: hardIssues,
      inputSchema: record.inputSchema ?? { type: 'object' },
    });
  }
  return proxyExternalCall(toolId, callArgs, ctx);
}

const send = (msg: unknown) => process.stdout.write(`${JSON.stringify(msg)}\n`);

async function handleRpc(msg: any): Promise<void> {
  if (msg?.jsonrpc !== '2.0' || typeof msg.method !== 'string') return; // not a request/notification we know
  const isNotification = msg.id === undefined || msg.id === null;
  try {
    switch (msg.method) {
      case 'initialize':
        send({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            protocolVersion: typeof msg.params?.protocolVersion === 'string' ? msg.params.protocolVersion : '2024-11-05',
            capabilities: { tools: {} },
            serverInfo: { name: 'juscite-gui', version: '0.3.0' },
          },
        });
        return;
      case 'ping':
        send({ jsonrpc: '2.0', id: msg.id, result: {} });
        return;
      case 'tools/list': {
        // B3-3: original shouldAdvertise(context) for request_office_fallback -
        // visible only while a document_skill_execute structural limitation is
        // still eligible. The status call fails closed to "not advertised".
        // Each listing re-reads the runtime registry (cheap local call), so a
        // kernel that refreshes tools per turn sees the tool appear right after
        // the structural result; kernel cache cadence itself is kernel-side.
        const advertiseOfficeFallback = await officeFallbackEligible();
        const staticVisible = TOOLS.filter((tool) => tool.name !== 'request_office_fallback' || advertiseOfficeFallback);
        const catalog = await fetchCatalog();
        const dynamic = dynamicTools(catalog).filter(
          (tool) => !staticVisible.some((staticTool) => staticTool.name === tool.name),
        );
        const visible = [
          ...staticVisible.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
          ...dynamic.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
        ];
        send({
          jsonrpc: '2.0',
          id: msg.id,
          result: { tools: visible },
        });
        return;
      }
      case 'tools/call': {
        const name = String(msg.params?.name ?? '');
        const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
        const tool = TOOLS.find((t) => t.name === name);
        if (!tool) {
          // B5: external catalog tools (direct mode) and the BM25 discovery
          // quartet. The runtime endpoint owns the approval gate for calls.
          const catalog = await fetchCatalog();
          const dynamic = dynamicTools(catalog).find((entry) => entry.name === name);
          if (!dynamic) {
            send({ jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: `unknown tool: ${name}` } });
            return;
          }
          try {
            const output = await runDynamicTool(dynamic, args);
            if (output instanceof ToolResultIsError) {
              send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: boundToolPayloadText(output.output) }], isError: true } });
            } else {
              send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: boundToolPayloadText(output) }] } });
            }
          } catch (err) {
            const message = err instanceof ToolError ? err.message : String((err as Error)?.message ?? err);
            send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: boundToolPayloadText({ error: message }) }], isError: true } });
          }
          return;
        }
        try {
          const ctx = await resolveThreadContext(tool.name);
          // A6: park the call for adjudication first - allow runs the tool,
          // anything else refuses without executing. A7: the interactive
          // user-input pair is a GUI gate tool - it never enters the approval
          // gate (original policy auto + isInteractiveGuiGateTool exemption,
          // local-tool-host.js:190-196)
          const approval = USER_INPUT_TOOL_NAMES.has(tool.name) ? null : await approvalAsk(ctx.threadId, tool.name, args, tool.policy);
          if (approval !== null && approval.decision !== 'allow') {
            throw new ToolError(`tool ${tool.name} not approved (${approval.decision}) - approval ${approval.approvalId}`);
          }
          // B6: per-call streaming callback - partial snapshots post to the
          // runtime face (tool-stream.ts) while the tool runs; the final frame
          // converges the stream BEFORE the kernel result returns, so the
          // ledger order is partials -> final -> the kernel completion frame.
          const onUpdate = createToolStream(tool.name, ctx);
          const output = await tool.run(args, ctx, onUpdate);
          await finalizeToolStream(
            tool.name,
            ctx,
            output instanceof ToolResultIsError ? output.output : output,
            output instanceof ToolResultIsError,
          );
          // §11 工具输出截断（guardrail ①）：模型读到的线材文本必经收口
          // ——清单 >100KB 先降级计数摘要，序列化 >8000 字符再截为
          // 头 4000+尾 1000+省略标注（1.7MB 灌爆上下文的防线，output-guard.ts）
          if (output instanceof ToolResultIsError) {
            // tool-level failure with a structured payload (cancelled user
            // input): MCP convention = result.isError, output stays readable
            send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: boundToolPayloadText(output.output) }], isError: true } });
          } else {
            send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: boundToolPayloadText(output) }] } });
          }
        } catch (err) {
          const message = err instanceof ToolError ? err.message : String((err as Error)?.message ?? err);
          // tool-level failure: MCP convention = result.isError, not a protocol error
          send({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: boundToolPayloadText({ error: message }) }], isError: true } });
        }
        return;
      }
      default:
        if (!isNotification) {
          send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `method not found: ${msg.method}` } });
        }
        return; // notifications (initialized/cancelled/...) need no reply
    }
  } catch (err) {
    if (!isNotification) {
      send({ jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: String((err as Error)?.message ?? err) } });
    }
  }
}

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg: unknown;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    process.stderr.write('[juscite-gui] unparseable stdin line skipped\n');
    return;
  }
  void handleRpc(msg);
});
rl.on('close', () => process.exit(0));
process.stderr.write('[juscite-gui] mcp server up (stdio)\n');
