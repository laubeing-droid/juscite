/**
 * juscite-gui 工具执行层（#165 S3 从 tools/mcp-server.ts 提炼；方案 §3.3
 * 「外部 MCP 及静态工具从现有接口提炼可复用的应用内执行入口……将既有工具
 * 处理函数从会立即读 stdin/退出进程的入口提取，彼此复用」）。
 *
 * 本模块是**纯执行层**：工具处理函数（goal/todo/create_plan/user_input/
 * request_office_fallback/data_compliance/fact_verification_finalize/
 * compress_context/knowledge 对/记忆四件/附件三件/delegate_task + 一方 24）
 * 逐字节同族自 mcp-server.ts 迁入（迁移动作=原样搬运+runtime-face 惰性读取
 * 适配），零副作用、零 stdin/零 process.exit——runtime 进程内（Pi 工具目录
 * pi-tool-catalog）与 stdio 执行进程（mcp-server.ts 旧面，非引擎访问保留）
 * 共同消费。
 *
 * 上下文归属（#165 S3 入口归属）：`GuiToolRunContext` 由调用方绑定精确
 * threadId/turnId/workspace/mode/callId/guiPlan——Pi 路径在回合执行时绑定
 * 服务端回合身份（不再走按工具名求归属的 gui-tool-context 旧查找）；stdio
 * 旧面继续经 resolveThreadContext 解析（mcp-server.ts 保留）。审批由调用方
 * 的现有链执行一次（stdio 面=approvalAsk 回环；Pi 面=askToolApproval 直驱
 * 绑定回合），本层不重复设门。
 *
 * 出站闸/结果截断/流式通道复用现行规则：出站只在 knowledge_legal_external_
 * sources（airplaneOutboundBlocked 过闸）与 delegate/loopback 消费方；§11
 * 截断由调用方收口（boundToolPayloadText）；B6 流式经 /v1/runtime/tool-updates
 * 回环面（tool-stream.ts 同一权威）。
 */
import { run as localRun, describe as describeLocal } from './local-command.js';
import { createHash } from 'node:crypto';
import { mkdir, readdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { boundToolPayloadText } from './output-guard.js';
import { resolveUnderRoot } from '../server/path-guard.js';
import { legalExternalSearch } from '../knowledge/legal-external-search.js';
import { buildWritingStyleInstruction } from '../knowledge/writing-style.js';
import { runtimeFetch, runtimeToken, runtimeUrl, runtimeUserInputAsk } from './runtime-face.js';
import { requestOfficeFallback } from './office-fallback-client.js';
import { FIRST_PARTY_TOOL_DEFS } from './firstparty-tools.js';
import { ToolError, ToolResultIsError } from './tool-result.js';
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

// ---------------------------------------------------------------------------
// B6 工具结果流式 (ROADMAP B6; feature-checklist §B6): the onUpdate channel.
// (逐字节自 mcp-server.ts 迁入；通道真值=runtime /v1/runtime/tool-updates 面，
// tool-stream.ts 关联键=callId。)
// ---------------------------------------------------------------------------

/** Executor-side streaming callback (original execute(args,ctx,onUpdate)
 * third parameter shape: {output, isError}). */
export type ToolUpdateFn = (update: { output: unknown; isError?: boolean }) => Promise<void>;

/** Original bash throttle: at most one partial frame per 100ms
 * (builtin-bash-tool.js scheduleUpdate). */
const STREAM_MIN_INTERVAL_MS = 100;
const STREAM_POST_TIMEOUT_MS = 5_000;

async function postToolUpdate(frame: Record<string, unknown>): Promise<void> {
  const res = await fetch(`${runtimeUrl()}/v1/runtime/tool-updates`, {
    method: 'POST',
    headers: {
      ...(runtimeToken() ? { authorization: `Bearer ${runtimeToken()}` } : {}),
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
 * context yields a no-op - tools never fail because streaming is unavailable.
 * Failures are fail-soft observability: one named stderr line, then the
 * channel is disabled for the rest of this call.
 */
export function createToolStream(tool: string, ctx: { threadId: string; turnId?: string; callId?: string }): ToolUpdateFn {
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
export function finalizeToolStream(tool: string, ctx: { threadId: string; turnId?: string; callId?: string }, output: unknown, isError: boolean): Promise<void> {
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
export function outcome<T extends object>(value: { output: T; isError?: boolean }): Record<string, unknown> | ToolResultIsError {
  return value.isError ? new ToolResultIsError(value.output) : (value.output as unknown as Record<string, unknown>);
}

// ---------------------------------------------------------------------------
// A7 user-input ask (executor-side; original local-tool-host createUserInputTool
// + agent-loop awaitUserInput, executed over the runtime HTTP face)
// ---------------------------------------------------------------------------

/**
 * Park a structured question for the GUI user and wait for the answer.
 * (stdio 执行面回环通道；Pi 进程内面由 pi-tool-catalog 直驱 UserInputGate
 * 绑定回合——同一 gate、同一裁决面，审批/提问都只执行一次。)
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
// A0626 create_text_card 只读复制卡（原 mike TEXT_CARD_TOOL/textCardEvent 的
// schema 与边界迁入；mike MIT，来源登记见 plugins/dsh-engine/PROVENANCE.md）。
// 结果按现工具结果持久化（Pi 面 tool_result item，call_id=toolCallId 即稳定
// card ID）；不新造 message kind/SSE 协议；正式文书仍走 docs 文件链接。
// ---------------------------------------------------------------------------

/** 原 textCard.ts 边界：title≤200、text≤100000，首尾去空白；正文内部换行/
 * 括号/尖括号原样保留（渲染端按纯文本，不执行 HTML/Markdown 脚本）。 */
const TEXT_CARD_TITLE_MAX = 200;
const TEXT_CARD_TEXT_MAX = 100_000;

async function createTextCard(args: Record<string, unknown>, ctx: GuiToolRunContext): Promise<Record<string, unknown> | ToolResultIsError> {
  const title = typeof args.title === 'string' ? args.title.trim() : '';
  const text = typeof args.text === 'string' ? args.text.trim() : '';
  const titleInvalid = args.title !== undefined && (!title || title.length > TEXT_CARD_TITLE_MAX);
  const textInvalid = !text || text.length > TEXT_CARD_TEXT_MAX;
  if (titleInvalid || textInvalid) {
    // 原 dispatcher 同文案的具名工具错误（超 100000 字在这里拒绝，不落卡）
    return new ToolResultIsError({ error: `Provide a non-empty title (up to ${TEXT_CARD_TITLE_MAX} characters) and text (up to ${TEXT_CARD_TEXT_MAX} characters).` });
  }
  return {
    card_id: ctx.callId || `card_${Math.random().toString(36).slice(2, 10)}`,
    ...(title ? { title } : {}),
    text,
    displayed: true,
  };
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
//   - Reserved (the turn carries a renderer-advertised guiPlan context): write
//     ONLY the reserved path, with parity checks on operation, workspace, id
//     and explicit path overrides (original resolveReservedTarget; legacy
//     .deepseekgui/plan paths refine-only).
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
  // UNC/../ 链统一拒绝）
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

/**
 * M21 离线闸出站过闸（批6 出站穷举 O5）：本工具是执行臂进程内唯一的真出网点
 * （flk.npc.gov.cn）。闸真源 = runtime 侧 juscite.airplane.gate（经既有
 * loopback 读状态面）。enabled=true → ToolResultIsError 具名 policy_blocked
 * 拒绝；状态面不可达 → 维持既有 fail-soft 语义放行。
 */
async function airplaneOutboundBlocked(): Promise<boolean> {
  if (!runtimeUrl()) return false;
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
  const result = await legalExternalSearch(query);
  return result as unknown as Record<string, unknown>;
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
// C1 memory four (ROADMAP B5) - runtime /v1/memory/* HTTP face
// ---------------------------------------------------------------------------

/** Memory face fetch with named-error mapping: 409 confirmation_required /
 * 400 secret_rejected surface as isError tool outputs the model can act on,
 * everything else throws ToolError. */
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
  // P15-W01：补传本回合 threadId（P 侧按绑定定位案件 home 与绑定快照）。
  qs.set('threadId', ctx.threadId);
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
    recallPolicy: memoryStringArg(args.recall_policy) || 'relevant',
    captureSource,
    // P15-W01：补传本回合 threadId。
    threadId: ctx.threadId,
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
  // P15-W01：补传本回合 threadId 与 CAS expectedRevision（P 侧编辑必带版本）。
  body.threadId = ctx.threadId;
  if (typeof args.expectedRevision === 'number' && Number.isFinite(args.expectedRevision)) {
    body.expectedRevision = args.expectedRevision;
  }
  if (memoryStringArg(args.content)) body.content = memoryStringArg(args.content);
  if (scope) body.scope = scope;
  if (memoryStringArg(args.category)) body.category = memoryStringArg(args.category);
  if (memoryStringArg(args.recall_policy)) body.recallPolicy = memoryStringArg(args.recall_policy);
  if (Array.isArray(args.tags)) body.tags = memoryStringArrayArg(args.tags);
  if (typeof args.confidence === 'number' && Number.isFinite(args.confidence)) body.confidence = args.confidence;
  if (typeof args.disabled === 'boolean') body.disabled = args.disabled;
  if (args.restore === true) body.restore = true;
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

async function memoryDelete(args: Record<string, unknown>, ctx: { threadId: string; workspace?: string }): Promise<Record<string, unknown> | ToolResultIsError> {
  if (typeof args.id !== 'string' || !args.id.trim()) {
    return new ToolResultIsError({ error: 'id is required' });
  }
  // P15-W01：签名补 ctx，DELETE 带本回合 threadId 与可选 expectedRevision（查询串透传）。
  const qs = new URLSearchParams({ threadId: ctx.threadId });
  if (typeof args.expectedRevision === 'number' && Number.isFinite(args.expectedRevision)) {
    qs.set('expectedRevision', String(Math.floor(args.expectedRevision)));
  }
  const result = await memoryFace(`/v1/memory/${encodeURIComponent(args.id.trim())}?${qs.toString()}`, { method: 'DELETE' });
  if (result.status === 200) return { memory: result.body?.memory };
  throw new ToolError(`memory_delete failed (${result.status}: ${result.body?.message ?? 'no message'})`);
}

// ---------------------------------------------------------------------------
// C4 attachment trio (ROADMAP B6) - runtime /v1/attachments/* HTTP face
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
  if (mode !== 'base64') qs.set('extract', 'text');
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
  const extracted = typeof res.body?.extractedText === 'string';
  const text: string = extracted ? res.body.extractedText : data.toString('utf8');
  if (!extracted && !attachmentMimeLooksTextual(String(attachment.mimeType ?? '')) && data.subarray(0, 4096).includes(0)) {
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
      ...(extracted ? { coverage: 'matched_lines_only' } : {}),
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
    ...(extracted ? { coverage: offset === 1 && !truncated ? 'all_extracted_lines' : 'partial_extracted_lines' } : {}),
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
// A8 子代理委派 (ROADMAP B7) - delegate_task, policy 'auto'. The child turn
// runs through the runtime's TurnManager (POST /v1/runtime/delegation/child-run,
// attribution = the bound thread/turn/call keys) and this call WAITS for the
// final record - the parent turn parks in the tool execution the whole time
// (no model stream held while waiting; Pi 工具批 sequential 面).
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
      documentIds: args.documentIds,
      continueChildId: args.continueChildId,
      ...(args.workspace !== undefined ? { workspace: args.workspace } : {}),
      ...(args.model !== undefined ? { model: args.model } : {}),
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
// 工具定义表（逐字节自 mcp-server.ts TOOLS 迁入；「B3-2 技能四工具」与
// 「B3-3 文书三件」的退役注记随表原样保留）
// ---------------------------------------------------------------------------

export interface GuiToolRunContext {
  sandboxMode?: string;
  signal?: AbortSignal;
  threadId: string;
  turnId?: string;
  workspace?: string;
  mode: string;
  callId?: string;
  guiPlan?: GuiPlanContext;
}

export interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Original defineTool policy space. Drives the executor's approval ask
   * (approval-gate.ts askToolApproval); omitted = pre-B3 on-request face. */
  policy: 'auto' | 'on-request' | 'never';
  readOnly?: boolean;
  /** B6: the third parameter is the original execute(args,ctx,onUpdate)
   * streaming callback (built per call by createToolStream; no-op when the
   * context carries no turnId/callId). */
  run: (args: Record<string, unknown>, ctx: GuiToolRunContext, onUpdate?: ToolUpdateFn) => Promise<Record<string, unknown> | ToolResultIsError>;
}

const string = (description: string) => ({ type: 'string', description });

/** 完整静态工具表（一方 24 + GUI 面 + 合规上下文三件 + knowledge 对 + 记忆
 * 四件 + 附件三件 + request_office_fallback + delegate_task）。 */
export const JUSCITE_GUI_TOOL_DEFS: ToolDef[] = [
  // 批3-01 一方 24 工具（issue #3① EXACT-NAME 注册面 + #3④ 法规/研究域 8 项
  // 执行面；定义与政策面见 tools/firstparty-tools.ts 头注 + server/tool-
  // allowlist.ts FIRST_PARTY 家族劈分）。
  ...FIRST_PARTY_TOOL_DEFS,
  {
    name:'local_run', description:describeLocal, policy:'on-request',
    inputSchema:{type:'object',properties:{
      argv:{type:'array',items:{type:'string'},minItems:1},
      cwd:{type:'string',description:'当前工作区内的相对目录'},
      timeoutMs:{type:'integer',minimum:1,maximum:1800000},
    },required:['argv'],additionalProperties:false},
    run:localRun,
  },
  {
    name: 'get_goal',
    description: 'Get the current goal for this thread, including status, budgets, usage, and remaining token budget.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    policy: 'on-request',
    readOnly: true,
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
    readOnly: true,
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
          description: 'Optional structured questions; each becomes one form field. The user may skip individual fields; skipped fields arrive as "[skipped]" placeholder answers - never re-ask them.',
          items: {
            type: 'object',
            properties: {
              header: string('Section header (default "Question N").'),
              id: string('Answer key (default "{inputId}_{n}").'),
              question: string('Required. The question text.'),
              kind: {
                type: 'string',
                enum: ['choice', 'multi_choice', 'text', 'documents'],
                description: 'Optional question type: choice = single select (default when options are present), multi_choice = one or more selections, text = free-form answer, documents = file upload. Omit for the legacy single-select/text behavior.',
              },
              accept: {
                type: 'array',
                description: 'For kind="documents": readable labels of the document categories needed (at most 8).',
                items: string('Document category label.'),
              },
              options: {
                type: 'array',
                description: 'Selectable options; empty = free-text field. With kind="multi_choice" the user may select several (answers arrive as one JSON array in the answer value).',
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
          description: 'Optional structured questions; each becomes one form field. The user may skip individual fields; skipped fields arrive as "[skipped]" placeholder answers - never re-ask them.',
          items: {
            type: 'object',
            properties: {
              header: string('Section header (default "Question N").'),
              id: string('Answer key (default "{inputId}_{n}").'),
              question: string('Required. The question text.'),
              kind: {
                type: 'string',
                enum: ['choice', 'multi_choice', 'text', 'documents'],
                description: 'Optional question type: choice = single select (default when options are present), multi_choice = one or more selections, text = free-form answer, documents = file upload. Omit for the legacy single-select/text behavior.',
              },
              accept: {
                type: 'array',
                description: 'For kind="documents": readable labels of the document categories needed (at most 8).',
                items: string('Document category label.'),
              },
              options: {
                type: 'array',
                description: 'Selectable options; empty = free-text field. With kind="multi_choice" the user may select several (answers arrive as one JSON array in the answer value).',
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
  // ---- A0626 create_text_card 只读复制卡（原 mike TEXT_CARD_TOOL schema 沿
  // 用；title 可选 + text 必填，边界 title≤200/text≤100000；call_id 为稳定
  // card ID，结果按现 tool_result 持久化；不新造 message kind/SSE 协议）----
  {
    name: 'create_text_card',
    description:
      "Display copy-ready text in a read-only card inline at this point in the response. Use for drafted clauses, emails, letters, or other text the user will copy and paste. Supply only the intended text, preserving paragraphs and line breaks; put explanations and citations outside the card. This does not create a file or modify a document. Do not repeat the card's text in the surrounding response.",
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', minLength: 1, maxLength: 200, description: 'Short descriptive card title.' },
        text: { type: 'string', minLength: 1, maxLength: 100_000, description: 'Complete plain text to copy, without code fences or commentary.' },
      },
      required: ['text'],
      additionalProperties: false,
    },
    policy: 'on-request',
    run: (args, ctx) => createTextCard(args, ctx),
  },
  // ---- B3 skill quartet 退役注记（技能域搬迁，2026-11-25）：四件 → skills DSH
  // 插件 EXACT-NAME 承接（动态广告面=probe-122-model-outlet 守卫；审批 policy
  // 随插件 defineTool 出线：auto 三件+install on-request，I-3 同表）。

  // ---- B3-3 文书四工具退役注记（文书域搬迁，2026-11-25）：
  // document_skill_execute / request_document_preferences /
  // resolve_legal_document_template 三件 → docs DSH 插件承接（EXACT-NAME
  // 出线，工具名/参数/语义逐字段同形；A7 门与 office fallback 资格标记经
  // JUSCITE_RUNTIME_URL 回环打 runtime 既有面）。复建保障=git 历史。
  // 第四件 request_office_fallback 不属本票搬迁面，留执行器原位。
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
  // #175 data_compliance now belongs to the existing workspace P package.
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
  // ---- C2 knowledge survivor pair (#120 knowledge-base retirement 2026-11-24) ----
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
  // ---- C1 memory four (ROADMAP B5; policies auto/auto/on-request/on-request
  // like the original tables) ----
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
    description: 'Update or disable an existing long-term memory. Pass expectedRevision from the latest memory_search read; a stale value returns memory_revision_conflict (409) and the draft is kept.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        expectedRevision: { type: 'number', description: 'Revision read from the latest memory_search/list (CAS guard).' },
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
      properties: {
        id: { type: 'string' },
        expectedRevision: { type: 'number', description: 'Revision read from the latest memory_search/list (CAS guard; optional - server deletes at the current revision when omitted).' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    policy: 'on-request',
    run: (args, ctx) => memoryDelete(args, ctx),
  },
  // ---- C4 attachment trio (ROADMAP B6): the read face for user-uploaded
  // attachments. policy auto on all three (read-only). ----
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
    description: 'Read-only child task in the current workspace and model. No tools or user questions. Only selected document IDs are available. Recheck the summary before relying on it.',
    inputSchema: {
      type: 'object',
      properties: {
        label: string('Short label for the child run; it names the child session (renderer chip + thread title).'),
        documentIds: { type: 'array', items: { type: 'string' }, description: 'Selected documents of this case. Empty means no documents.' },
        continueChildId: string('Prior child id of this parent thread. Rechecks scope and counts as another run.'),
        prompt: string('Required. The complete task for the child agent; it runs in its own session and returns a summary.'),
        workspace: string('Only the canonical equivalent of this thread\'s workspace.'),
        model: string('Only the current turn model or inherited thread\'s model.'),
      },
      required: ['prompt'],
      additionalProperties: false,
    },
    policy: 'auto',
    run: (args, ctx) => delegateTask(args, ctx),
  },
  // K3 codex-auth 三件退役注记（2026-11-24，#100）：codex_auth_status/
  // _login/_logout 随登录面出册（壳 IPC 三通道+runtime auth 路由同步砍）。
];

/** 工具输出截断（§11）：调用方（stdio 面 / Pi 进程内面）对最终线材统一收口。 */
export { boundToolPayloadText };
export { ToolError, ToolResultIsError };
