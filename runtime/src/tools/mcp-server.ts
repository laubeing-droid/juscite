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
 * Tool surface (names + input schemas mirror the original six exactly):
 *   get_goal / create_goal / update_goal   (goal trio)
 *   todo_list / todo_write                 (todo pair)
 *   create_plan                            (plan-mode file change)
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
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { boundToolPayloadText } from './output-guard.js';
import { resolveUnderRoot } from '../server/path-guard.js';

const RUNTIME_URL = process.env.JUSCITE_RUNTIME_URL ?? '';
const RUNTIME_TOKEN = process.env.JUSCITE_RUNTIME_TOKEN ?? '';
const GUI_PLAN_RELATIVE_DIR = '.juscitesdd/plan';
/** A6: how long the approval long-poll may hang (mirrors the runtime gate's
 * TTL, JUSCITE_APPROVAL_TIMEOUT_MS / default 120s; +15s client margin). */
const APPROVAL_ASK_TIMEOUT_MS = (Number(process.env.JUSCITE_APPROVAL_TIMEOUT_MS) || 120_000) + 15_000;
/** A7: how long the user-input long-poll may hang. The park has NO idle TTL
 * (original semantics; the renderer form waits indefinitely) - its bound is
 * the turn hard cap (turn-manager, JUSCITE_TURN_HARD_CAP_MS / default 30min)
 * + 60s client margin. */
const USER_INPUT_ASK_TIMEOUT_MS = (Number(process.env.JUSCITE_TURN_HARD_CAP_MS) || 30 * 60_000) + 60_000;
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

async function runtimeFetch(path: string, init?: { method?: string; body?: unknown }): Promise<{ status: number; body: any }> {
  const res = await fetch(`${RUNTIME_URL}${path}`, {
    method: init?.method ?? 'GET',
    headers: {
      ...(RUNTIME_TOKEN ? { authorization: `Bearer ${RUNTIME_TOKEN}` } : {}),
      ...(init?.body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

/** Resolve the thread this tool call operates on (see server/gui-tools.ts). */
async function resolveThreadContext(tool: string): Promise<{ threadId: string; workspace?: string; mode: string }> {
  const r = await runtimeFetch(`/v1/runtime/gui-tool-context?tool=${encodeURIComponent(tool)}`);
  if (r.status !== 200 || !r.body?.threadId) {
    throw new ToolError(`no active thread context for ${tool} (start a turn first)`);
  }
  return r.body;
}

class ToolError extends Error {}

/** A7: a tool result that must surface as MCP isError while still carrying a
 * structured output (cancelled user inputs keep their {status:'cancelled'}
 * resolution as the tool output the model reads - original local-tool-host
 * execute: isError = resolution.status === 'cancelled'). */
class ToolResultIsError {
  constructor(readonly output: Record<string, unknown>) {}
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
  const res = await fetch(`${RUNTIME_URL}/v1/runtime/user-inputs/ask`, {
    method: 'POST',
    headers: {
      ...(RUNTIME_TOKEN ? { authorization: `Bearer ${RUNTIME_TOKEN}` } : {}),
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(USER_INPUT_ASK_TIMEOUT_MS),
  });
  const resolution = (await res.json().catch(() => null)) as { inputId?: string; status?: string; answers?: unknown; message?: string } | null;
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
async function approvalAsk(threadId: string, tool: string, args: Record<string, unknown>): Promise<{ approvalId: string; decision: string } | null> {
  const res = await fetch(`${RUNTIME_URL}/v1/runtime/approvals/ask`, {
    method: 'POST',
    headers: {
      ...(RUNTIME_TOKEN ? { authorization: `Bearer ${RUNTIME_TOKEN}` } : {}),
      'content-type': 'application/json',
    },
    body: JSON.stringify({ threadId, tool, args }),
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
// MCP stdio protocol (JSON-RPC 2.0, newline-delimited)
// ---------------------------------------------------------------------------

interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  run: (args: Record<string, unknown>, ctx: { threadId: string; workspace?: string; mode: string }) => Promise<Record<string, unknown> | ToolResultIsError>;
}

const string = (description: string) => ({ type: 'string', description });
const TOOLS: ToolDef[] = [
  {
    name: 'get_goal',
    description: 'Get the current goal for this thread, including status, budgets, usage, and remaining token budget.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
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
    run: (args, ctx) => updateGoal(args, ctx),
  },
  {
    name: 'todo_list',
    description: 'Return the current thread todo list. Use this to inspect structured progress state.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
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
    run: (args, ctx) => userInputAsk(args, ctx),
  },
];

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
      case 'tools/list':
        send({
          jsonrpc: '2.0',
          id: msg.id,
          result: { tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) },
        });
        return;
      case 'tools/call': {
        const name = String(msg.params?.name ?? '');
        const tool = TOOLS.find((t) => t.name === name);
        if (!tool) {
          send({ jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: `unknown tool: ${name}` } });
          return;
        }
        const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
        try {
          const ctx = await resolveThreadContext(tool.name);
          // A6: park the call for adjudication first - allow runs the tool,
          // anything else refuses without executing. A7: the interactive
          // user-input pair is a GUI gate tool - it never enters the approval
          // gate (original policy auto + isInteractiveGuiGateTool exemption,
          // local-tool-host.js:190-196)
          const approval = USER_INPUT_TOOL_NAMES.has(tool.name) ? null : await approvalAsk(ctx.threadId, tool.name, args);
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
