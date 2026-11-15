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
import { RUNTIME_URL, runtimeFetch, runtimeUserInputAsk } from './runtime-face.js';
import { documentSkillExecute } from './document-skill.js';
import { requestDocumentPreferences } from './document-preferences.js';
import { resolveLegalDocumentTemplateTool } from './legal-templates.js';
import { officeFallbackEligible, requestOfficeFallback } from './office-fallback-client.js';
import { ToolError, ToolResultIsError } from './tool-result.js';
import { dataComplianceTool } from './data-compliance-tool.js';
import { factVerificationFinalize } from './fact-verification.js';
import { compressContextTool } from './compress-context-tool.js';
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
const GUI_PLAN_RELATIVE_DIR = '.juscitesdd/plan';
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

/** Resolve the thread this tool call operates on (see server/gui-tools.ts). */
async function resolveThreadContext(tool: string): Promise<{ threadId: string; turnId?: string; workspace?: string; mode: string }> {
  const r = await runtimeFetch(`/v1/runtime/gui-tool-context?tool=${encodeURIComponent(tool)}`);
  if (r.status !== 200 || !r.body?.threadId) {
    throw new ToolError(`no active thread context for ${tool} (start a turn first)`);
  }
  return r.body;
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
// create_plan (original adapters/tool/create-plan-tool.js, reduced free-form
// tier: no renderer-reserved guiPlan context exists in this architecture yet)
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

function toRelativePath(raw: string): string {
  return raw.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '');
}

function isGuiPlanRelativePath(value: string): boolean {
  const normalized = toRelativePath(value).toLowerCase();
  if (!normalized.endsWith('.md')) return false;
  if (!normalized.startsWith(`${GUI_PLAN_RELATIVE_DIR}/`)) return false;
  const rest = normalized.slice(GUI_PLAN_RELATIVE_DIR.length + 1);
  if (!rest || rest.includes('/')) return false;
  return !rest.split('/').some((part) => part === '..');
}

function buildGuiPlanId(workspaceRoot: string, relativePath: string): string {
  return `${workspaceRoot.replaceAll('\\', '/').replace(/\/+$/, '')}:${toRelativePath(relativePath).toLowerCase()}`;
}

async function createPlan(args: Record<string, unknown>, ctx: { threadId: string; workspace?: string; mode: string }): Promise<Record<string, unknown>> {
  if (ctx.mode !== 'plan') {
    throw new ToolError('create_plan requires Plan mode or an active juscite plan context');
  }
  const operation = args.operation;
  if (operation !== 'draft' && operation !== 'refine') throw new ToolError('operation must be "draft" or "refine"');
  const markdown = typeof args.markdown === 'string' ? args.markdown : '';
  if (!markdown.trim()) throw new ToolError('markdown is required and must be non-empty');
  const workspaceRoot = ctx.workspace?.trim();
  if (!workspaceRoot) throw new ToolError('workspace root is required');
  let relativePath: string;
  if (typeof args.plan_relative_path === 'string' && args.plan_relative_path.trim()) {
    const candidate = toRelativePath(args.plan_relative_path);
    if (!isGuiPlanRelativePath(candidate)) {
      throw new ToolError('plan_relative_path must be a direct Markdown file under .juscitesdd/plan');
    }
    relativePath = candidate;
  } else {
    const featureName = deriveFeatureName(
      typeof args.title === 'string' && args.title.trim() ? args.title : typeof args.source_request === 'string' ? args.source_request : undefined,
    );
    const existing = new Set(await listExistingPlanRelativePaths(workspaceRoot));
    // original nextAvailablePlanRelativePath: first collision takes suffix -2
    let attempt = 1;
    relativePath = `${GUI_PLAN_RELATIVE_DIR}/${featureName}.md`;
    while (existing.has(relativePath) && attempt < 50) {
      attempt += 1;
      relativePath = `${GUI_PLAN_RELATIVE_DIR}/${featureName}-${attempt}.md`;
    }
    if (existing.has(relativePath)) relativePath = `${GUI_PLAN_RELATIVE_DIR}/${featureName}-${Date.now()}.md`;
  }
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
    summary: `${operation === 'refine' ? 'Refined' : 'Created'} juscite plan at ${toRelativePath(relativePath)}.`,
    plan_id: buildGuiPlanId(workspaceRoot, relativePath),
    workspace_root: workspaceRoot,
    relative_path: toRelativePath(relativePath),
    absolute_path: absolutePath,
    source_request: typeof args.source_request === 'string' ? args.source_request : undefined,
    title: typeof args.title === 'string' ? args.title : undefined,
    operation,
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
async function refreshSkills(): Promise<Record<string, unknown>> {
  const diagnostics = await skillCatalog.refresh();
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
async function installSkill(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const rawPath = typeof args.source_path === 'string' ? args.source_path.trim() : '';
  if (!rawPath) throw new ToolError('source_path is required');
  let installed;
  try {
    installed = await skillCatalog.installFromPath(resolve(rawPath), args.overwrite === true);
  } catch (err) {
    throw new ToolError(String((err as Error)?.message ?? err));
  }
  const diagnostics = skillCatalog.diagnostics();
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
// MCP stdio protocol (JSON-RPC 2.0, newline-delimited)
// ---------------------------------------------------------------------------

interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Original defineTool policy space. Drives the executor's approval ask
   * (approval-gate.ts askToolApproval); omitted = pre-B3 on-request face. */
  policy: 'auto' | 'on-request' | 'never';
  run: (args: Record<string, unknown>, ctx: { threadId: string; turnId?: string; workspace?: string; mode: string }) => Promise<Record<string, unknown> | ToolResultIsError>;
}

const string = (description: string) => ({ type: 'string', description });
const TOOLS: ToolDef[] = [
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
    run: () => refreshSkills(),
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
    run: (args) => installSkill(args),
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
    run: (args, ctx) => dataComplianceTool(args, ctx),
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
          const output = await tool.run(args, ctx);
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
