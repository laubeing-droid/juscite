/**
 * juscite-gui 静态工具纯执行器（流式通道、用户提问、复制卡、目标、待办、计划、知识、记忆、附件、子代理委派）。
 */
import { mkdir, readdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { resolveUnderRoot } from '../server/path-guard.js';
import { legalExternalSearch } from '../knowledge/legal-external-search.js';
import { buildWritingStyleInstruction } from '../knowledge/writing-style.js';
import { runtimeFetch, runtimeToken, runtimeUrl, runtimeUserInputAsk } from './runtime-face.js';
import { ToolError, ToolResultIsError } from './tool-result.js';
import {
  GUI_PLAN_RELATIVE_DIR, buildGuiPlanId, guiPlanWorkspaceMatches, isGuiPlanCurrentRelativePath,
  isGuiPlanRelativePath, nextAvailablePlanRelativePath, toGuiPlanRelativePath,
  type GuiPlanContext, type GuiPlanOperation,
} from '../shared/gui-plan.js';
import { errorMessage, isoNow, sha256Hex } from '../shared/runtime-utils.js';
import type { GuiToolRunContext } from './juscite-gui-tools.js';

export type ToolUpdateFn = (update: { output: unknown; isError?: boolean }) => Promise<void>;
const STREAM_MIN_INTERVAL_MS = 100;
const STREAM_POST_TIMEOUT_MS = 5_000;

async function postToolUpdate(frame: Record<string, unknown>): Promise<void> {
  const res = await fetch(`${runtimeUrl()}/v1/runtime/tool-updates`, {
    method: 'POST',
    headers: { ...(runtimeToken() ? { authorization: `Bearer ${runtimeToken()}` } : {}), 'content-type': 'application/json' },
    body: JSON.stringify(frame), signal: AbortSignal.timeout(STREAM_POST_TIMEOUT_MS),
  });
  if (res.status !== 200) {
    const body = await res.json().catch(() => null) as { message?: string } | null;
    throw new Error(`tool stream frame refused (${res.status}: ${body?.message ?? 'no message'})`);
  }
}

export function createToolStream(tool: string, ctx: { threadId: string; turnId?: string; callId?: string }): ToolUpdateFn {
  if (!ctx.turnId || !ctx.callId) return async () => {};
  let disabled = false, lastAt = 0, chain: Promise<void> = Promise.resolve();
  return (update) => {
    if (disabled) return chain;
    const wait = Math.max(0, STREAM_MIN_INTERVAL_MS - (Date.now() - lastAt));
    lastAt = Date.now() + wait;
    chain = chain.then(async () => {
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      if (disabled) return;
      try { await postToolUpdate({ threadId: ctx.threadId, turnId: ctx.turnId, callId: ctx.callId, tool, output: update.output, isError: update.isError === true, phase: 'partial' }); }
      catch (err) { disabled = true; process.stderr.write(`[juscite-gui] tool stream disabled for ${tool} (${errorMessage(err)})\n`); }
    });
    return chain;
  };
}

export function finalizeToolStream(tool: string, ctx: { threadId: string; turnId?: string; callId?: string }, output: unknown, isError: boolean): Promise<void> {
  if (!ctx.turnId || !ctx.callId) return Promise.resolve();
  return postToolUpdate({ threadId: ctx.threadId, turnId: ctx.turnId, callId: ctx.callId, tool, output, isError, phase: 'final' })
    .catch((err) => { process.stderr.write(`[juscite-gui] tool stream final frame skipped for ${tool} (${errorMessage(err)})\n`); });
}

export const outcome = <T extends object>(value: { output: T; isError?: boolean }): Record<string, unknown> | ToolResultIsError =>
  value.isError ? new ToolResultIsError(value.output) : (value.output as unknown as Record<string, unknown>);

export async function userInputAsk(args: Record<string, unknown>, ctx: { threadId: string }): Promise<Record<string, unknown> | ToolResultIsError> {
  const body: Record<string, unknown> = { threadId: ctx.threadId };
  for (const k of ['prompt', 'question', 'message', 'questions']) if (args[k] !== undefined) body[k] = args[k];
  const res = await runtimeUserInputAsk(body);
  const resolution = res.body as { status?: string; message?: string } | null;
  if (res.status !== 200) throw new ToolError(`user input ask failed (${res.status}: ${resolution?.message ?? 'no message'})`);
  const output = { ...(resolution ?? {}) } as Record<string, unknown>;
  return output.status === 'cancelled' ? new ToolResultIsError(output) : output;
}

export async function createTextCard(args: Record<string, unknown>, ctx: GuiToolRunContext): Promise<Record<string, unknown> | ToolResultIsError> {
  const title = typeof args.title === 'string' ? args.title.trim() : '', text = typeof args.text === 'string' ? args.text.trim() : '';
  if ((args.title !== undefined && (!title || title.length > 200)) || !text || text.length > 100_000) {
    return new ToolResultIsError({ error: 'Provide a non-empty title (up to 200 characters) and text (up to 100000 characters).' });
  }
  return { card_id: ctx.callId || `card_${Math.random().toString(36).slice(2, 10)}`, ...(title ? { title } : {}), text, displayed: true };
}

const goalResp = (goal: any, completionBudgetReport?: string): Record<string, unknown> => ({
  goal, remainingTokens: goal?.tokenBudget == null ? null : Math.max(0, goal.tokenBudget - goal.tokensUsed),
  ...(completionBudgetReport && goal?.status === 'complete' ? { completionBudgetReport } : {}),
});

export async function getGoal(ctx: { threadId: string }): Promise<Record<string, unknown>> {
  const r = await runtimeFetch(`/v1/threads/${encodeURIComponent(ctx.threadId)}/goal`);
  if (r.status !== 200) throw new ToolError(`get_goal failed: ${r.body?.message ?? r.status}`);
  return goalResp(r.body.goal ?? null);
}

export async function createGoal(args: Record<string, unknown>, ctx: { threadId: string }): Promise<Record<string, unknown>> {
  const objective = typeof args.objective === 'string' ? args.objective.trim() : '';
  if (!objective) throw new ToolError('objective is required');
  const tb = args.token_budget;
  if (tb !== undefined && tb !== null && (typeof tb !== 'number' || !Number.isInteger(tb) || tb <= 0)) throw new ToolError('token_budget must be a positive integer');
  const path = `/v1/threads/${encodeURIComponent(ctx.threadId)}/goal`;
  if ((await runtimeFetch(path)).body?.goal) throw new ToolError('cannot create a new goal because this thread already has a goal; use update_goal only when the existing goal is complete');
  const r = await runtimeFetch(path, { method: 'POST', body: { objective, status: 'active', ...(tb != null ? { tokenBudget: tb } : {}) } });
  if (r.status !== 200) throw new ToolError(`create_goal failed: ${r.body?.message ?? r.status}`);
  return goalResp(r.body.goal);
}

export async function updateGoal(args: Record<string, unknown>, ctx: { threadId: string }): Promise<Record<string, unknown>> {
  const status = args.status;
  if (status !== 'complete' && status !== 'blocked') throw new ToolError('update_goal can only mark the existing goal complete or blocked; pause, resume, budget-limited, and usage-limited status changes are controlled by the user or system');
  const path = `/v1/threads/${encodeURIComponent(ctx.threadId)}/goal`;
  if (!(await runtimeFetch(path)).body?.goal) throw new ToolError('cannot update goal because this thread does not have a goal');
  const r = await runtimeFetch(path, { method: 'POST', body: { status } });
  if (r.status !== 200) throw new ToolError(`update_goal failed: ${r.body?.message ?? r.status}`);
  return goalResp(r.body.goal, status === 'complete' ? 'Goal achieved. Report final usage from this tool result if relevant.' : undefined);
}

export async function todoList(ctx: { threadId: string }): Promise<Record<string, unknown>> {
  const r = await runtimeFetch(`/v1/threads/${encodeURIComponent(ctx.threadId)}/todos`);
  if (r.status !== 200) throw new ToolError(`todo_list failed: ${r.body?.message ?? r.status}`);
  return { todos: r.body.todos ?? null };
}

export async function todoWrite(args: Record<string, unknown>, ctx: { threadId: string }): Promise<Record<string, unknown>> {
  if (!Array.isArray(args.todos)) throw new ToolError('todos must be an array');
  let activeSeen = false;
  const todos = args.todos.map((t: Record<string, unknown>) => (t?.status !== 'in_progress' ? t : !activeSeen ? (activeSeen = true, t) : { ...t, status: 'pending' }));
  const r = await runtimeFetch(`/v1/threads/${encodeURIComponent(ctx.threadId)}/todos`, { method: 'POST', body: { todos } });
  if (r.status !== 200) throw new ToolError(`todo_write failed: ${r.body?.message ?? r.status}`);
  return { todos: r.body.todos };
}

function deriveFeatureName(seed: string | undefined): string {
  const raw = (seed ?? '').normalize('NFKC').toLowerCase().split('').map((c) => (c.charCodeAt(0) < 32 ? ' ' : c)).join('')
    .replace(/[<>:"|?*\\/]+/g, ' ').replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^[.\-\s]+/, '').replace(/[.\-\s]+$/, '');
  return raw.slice(0, 96).replace(/[.\-\s]+$/, '') || 'plan';
}

type PlanInput = { operation: GuiPlanOperation; plan_id?: string; plan_relative_path?: string; source_request?: string; title?: string };
type PlanTarget = { error: string } | { workspaceRoot: string; relativePath: string; planId: string; operation: GuiPlanOperation; sourceRequest?: string; title?: string };

function resolveReservedTarget(input: PlanInput, ctx: { workspace?: string }, cp: GuiPlanContext): PlanTarget {
  if (input.operation !== cp.operation) return { error: 'operation does not match the active juscite plan operation' };
  if (!guiPlanWorkspaceMatches(ctx.workspace, cp.workspaceRoot)) return { error: 'tool workspace does not match the active juscite plan workspace' };
  const relativePath = toGuiPlanRelativePath(cp.relativePath);
  if (!relativePath || !isGuiPlanRelativePath(relativePath)) return { error: 'plan_relative_path must be a direct Markdown file under .juscitesdd/plan' };
  if (input.operation === 'draft' && !isGuiPlanCurrentRelativePath(relativePath)) return { error: 'legacy .deepseekgui/plan paths can only be refined' };
  if (input.plan_relative_path && toGuiPlanRelativePath(input.plan_relative_path) !== cp.relativePath) return { error: 'plan_relative_path does not match the reserved juscite plan path' };
  if (input.plan_id && input.plan_id !== cp.planId) return { error: 'plan_id does not match the reserved juscite plan id' };
  const workspaceRoot = cp.workspaceRoot || ctx.workspace || '';
  if (!workspaceRoot) return { error: 'workspace root is required' };
  return { workspaceRoot, relativePath, planId: cp.planId || input.plan_id || buildGuiPlanId(workspaceRoot, relativePath), operation: input.operation, ...(cp.sourceRequest ? { sourceRequest: cp.sourceRequest } : {}), ...(cp.title ? { title: cp.title } : {}) };
}

async function resolveFreeFormTarget(input: PlanInput, workspace?: string): Promise<PlanTarget> {
  const workspaceRoot = workspace?.trim() || '';
  if (!workspaceRoot) return { error: 'workspace root is required' };
  let relativePath: string;
  if (input.plan_relative_path) {
    const candidate = toGuiPlanRelativePath(input.plan_relative_path);
    if (!candidate || !isGuiPlanCurrentRelativePath(candidate)) return { error: 'plan_relative_path must be a direct Markdown file under .juscitesdd/plan' };
    relativePath = candidate;
  } else {
    let existing: string[] = [];
    try { existing = (await readdir(join(workspaceRoot, GUI_PLAN_RELATIVE_DIR))).filter((n) => n.toLowerCase().endsWith('.md')).map((n) => `${GUI_PLAN_RELATIVE_DIR}/${n}`); } catch {}
    relativePath = nextAvailablePlanRelativePath(deriveFeatureName(input.title ?? input.source_request), new Set(existing));
  }
  return { workspaceRoot, relativePath, planId: buildGuiPlanId(workspaceRoot, relativePath), operation: input.operation };
}

export async function createPlan(args: Record<string, unknown>, ctx: { threadId: string; workspace?: string; mode: string; guiPlan?: GuiPlanContext }): Promise<Record<string, unknown>> {
  if (ctx.mode !== 'plan' && !ctx.guiPlan) throw new ToolError('create_plan requires Plan mode or an active juscite plan context');
  const operation = args.operation;
  if (operation !== 'draft' && operation !== 'refine') throw new ToolError('operation must be "draft" or "refine"');
  const markdown = typeof args.markdown === 'string' ? args.markdown : '';
  if (!markdown.trim()) throw new ToolError('markdown is required and must be non-empty');
  const input: PlanInput = {
    operation, ...(typeof args.plan_id === 'string' && args.plan_id ? { plan_id: args.plan_id } : {}),
    ...(typeof args.plan_relative_path === 'string' && args.plan_relative_path.trim() ? { plan_relative_path: args.plan_relative_path } : {}),
    ...(typeof args.source_request === 'string' ? { source_request: args.source_request } : {}),
    ...(typeof args.title === 'string' ? { title: args.title } : {}),
  };
  const resolved = ctx.guiPlan ? resolveReservedTarget(input, ctx, ctx.guiPlan) : await resolveFreeFormTarget(input, ctx.workspace);
  if ('error' in resolved) throw new ToolError(resolved.error);
  const guarded = resolveUnderRoot(resolved.workspaceRoot, resolved.relativePath);
  if (!guarded.ok) throw new ToolError(`plan write escaped the configured workspace root (${guarded.reason})`);
  await mkdir(dirname(guarded.abs), { recursive: true });
  const tempPath = `${guarded.abs}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tempPath, markdown, 'utf8');
  await rename(tempPath, guarded.abs);
  return {
    summary: `${resolved.operation === 'refine' ? 'Refined' : 'Created'} juscite plan at ${toGuiPlanRelativePath(resolved.relativePath)}.`,
    plan_id: resolved.planId, workspace_root: resolved.workspaceRoot, relative_path: toGuiPlanRelativePath(resolved.relativePath),
    absolute_path: guarded.abs, source_request: input.source_request ?? resolved.sourceRequest, title: input.title ?? resolved.title,
    operation: resolved.operation, saved_at: isoNow(), content_hash: sha256Hex(markdown).slice(0, 16), byte_size: Buffer.byteLength(markdown, 'utf8'),
  };
}

export async function knowledgeLegalExternalSources(args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  if (!query) return { error: 'query is required' };
  let blocked = false;
  if (runtimeUrl()) {
    try { const r = await runtimeFetch('/v1/juscite.airplane.gate/state', { timeoutMs: 5000 }); blocked = r.status === 200 && r.body?.enabled === true; } catch {}
  }
  if (blocked) return new ToolResultIsError({ error: 'airplane mode: outbound blocked (flk.npc.gov.cn) - offline gate is on; knowledge_legal_external_sources is unavailable', code: 'policy_blocked' }) as unknown as Record<string, unknown>;
  return (await legalExternalSearch(query)) as unknown as Record<string, unknown>;
}

export function knowledgeWritingStyle(args: Record<string, unknown>): Record<string, unknown> {
  const documentType = typeof args.documentType === 'string' ? args.documentType.trim() : undefined;
  return { documentType: documentType ?? 'generic', instruction: buildWritingStyleInstruction(documentType), principles: ['法律三段论结构（大前提→小前提→结论）', '请求权基础分析方法', '每个论点必须有法律依据或案例支撑'] };
}

const memStr = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const memArr = (v: unknown) => (Array.isArray(v) ? v.map(memStr).filter(Boolean) : []);
const memFace = (p: string, init: { method?: string; body?: unknown } = {}) => runtimeFetch(p, { timeoutMs: 20_000, ...init });

function mapMemoryMutationError(tool: string, status: number, body: any): ToolResultIsError {
  const message = String(body?.message ?? 'no message');
  if (status === 409) return new ToolResultIsError({ error: message, code: 'confirmation_required', confirmationRequired: true });
  if (status === 400 && message.includes('Secrets such as')) return new ToolResultIsError({ error: message, code: 'secret_rejected', confirmationRequired: false });
  throw new ToolError(`${tool} failed (${status}: ${message})`);
}

export async function memorySearch(args: Record<string, unknown>, ctx: { threadId: string; workspace?: string }): Promise<Record<string, unknown> | ToolResultIsError> {
  const query = memStr(args.query);
  if (!query) return new ToolResultIsError({ error: 'query is required' });
  const qs = new URLSearchParams({ query, threadId: ctx.threadId, limit: String(typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.min(50, Math.max(1, Math.floor(args.limit))) : 10) });
  if (memStr(args.scope)) qs.set('scope', memStr(args.scope));
  if (memStr(args.category)) qs.set('category', memStr(args.category));
  if (args.include_deleted === true) qs.set('include_deleted', 'true');
  if (ctx.workspace) qs.set('workspace', ctx.workspace);
  const res = await memFace(`/v1/memory?${qs.toString()}`);
  if (res.status !== 200) throw new ToolError(`memory_search failed (${res.status}: ${res.body?.message ?? 'no message'})`);
  return { total: Number(res.body?.total ?? 0), memories: res.body?.memories ?? [] };
}

export async function memoryCreate(args: Record<string, unknown>, ctx: { threadId: string; turnId?: string; workspace?: string }): Promise<Record<string, unknown> | ToolResultIsError> {
  const content = memStr(args.content);
  if (!content) return new ToolResultIsError({ error: 'content is required' });
  const captureSource = ['automatic', 'explicit', 'confirmed', 'manual'].includes(memStr(args.capture_source)) ? memStr(args.capture_source) : 'automatic';
  const scope = ['user', 'workspace', 'project'].includes(memStr(args.scope)) ? memStr(args.scope) : 'workspace';
  const res = await memFace('/v1/memory', { method: 'POST', body: {
    content, scope, category: memStr(args.category) || 'other', recallPolicy: memStr(args.recall_policy) || 'relevant', captureSource, threadId: ctx.threadId,
    confidence: typeof args.confidence === 'number' && Number.isFinite(args.confidence) ? args.confidence : captureSource === 'automatic' ? 0.8 : 1,
    workspace: memStr(args.workspace) || ctx.workspace || undefined, project: scope === 'project' ? ctx.workspace || undefined : undefined,
    sourceThreadId: ctx.threadId, ...(ctx.turnId ? { sourceTurnId: ctx.turnId } : {}), tags: memArr(args.tags),
  } });
  return res.status === 201 ? { memory: res.body?.memory } : mapMemoryMutationError('memory_create', res.status, res.body);
}

export async function memoryUpdate(args: Record<string, unknown>, ctx: { threadId: string; workspace?: string }): Promise<Record<string, unknown> | ToolResultIsError> {
  const id = memStr(args.id);
  if (!id) return new ToolResultIsError({ error: 'id is required' });
  const scope = memStr(args.scope), body: Record<string, unknown> = { threadId: ctx.threadId };
  if (typeof args.expectedRevision === 'number' && Number.isFinite(args.expectedRevision)) body.expectedRevision = args.expectedRevision;
  if (memStr(args.content)) body.content = memStr(args.content);
  if (scope) { body.scope = scope; if (scope !== 'user') { body.workspace = ctx.workspace || undefined; if (scope === 'project') body.project = ctx.workspace || undefined; } }
  if (memStr(args.category)) body.category = memStr(args.category);
  if (memStr(args.recall_policy)) body.recallPolicy = memStr(args.recall_policy);
  if (Array.isArray(args.tags)) body.tags = memArr(args.tags);
  if (typeof args.confidence === 'number' && Number.isFinite(args.confidence)) body.confidence = args.confidence;
  if (typeof args.disabled === 'boolean') body.disabled = args.disabled;
  if (args.restore === true) body.restore = true;
  const res = await memFace(`/v1/memory/${encodeURIComponent(id)}`, { method: 'PATCH', body });
  return res.status === 200 ? { memory: res.body?.memory } : mapMemoryMutationError('memory_update', res.status, res.body);
}

export async function memoryDelete(args: Record<string, unknown>, ctx: { threadId: string; workspace?: string }): Promise<Record<string, unknown> | ToolResultIsError> {
  const id = memStr(args.id);
  if (!id) return new ToolResultIsError({ error: 'id is required' });
  const qs = new URLSearchParams({ threadId: ctx.threadId });
  if (typeof args.expectedRevision === 'number' && Number.isFinite(args.expectedRevision)) qs.set('expectedRevision', String(Math.floor(args.expectedRevision)));
  const res = await memFace(`/v1/memory/${encodeURIComponent(id)}?${qs.toString()}`, { method: 'DELETE' });
  if (res.status === 200) return { memory: res.body?.memory };
  throw new ToolError(`memory_delete failed (${res.status}: ${res.body?.message ?? 'no message'})`);
}

export async function attachmentGet(args: Record<string, unknown>): Promise<Record<string, unknown> | ToolResultIsError> {
  const id = memStr(args.id);
  if (!id) return new ToolResultIsError({ error: 'id is required' });
  const res = await memFace(`/v1/attachments/${encodeURIComponent(id)}`);
  if (res.status === 200) return { attachment: res.body?.attachment };
  if (res.status === 404) return new ToolResultIsError({ error: String(res.body?.message ?? `attachment not found: ${id}`) });
  throw new ToolError(`attachment_get failed (${res.status}: ${res.body?.message ?? 'no message'})`);
}

function readAttachmentTextOrGrep(attachment: any, mode: string, text: string, extracted: boolean, args: Record<string, unknown>): Record<string, unknown> | ToolResultIsError {
  const meta = { id: attachment.id, name: attachment.name, mimeType: attachment.mimeType, byteSize: attachment.byteSize };
  const allLines = text.split('\n');
  if (mode === 'grep') {
    const query = typeof args.query === 'string' ? args.query : '';
    if (!query.trim()) return new ToolResultIsError({ error: 'query is required with mode="grep"' });
    const matches: { line: number; preview: string }[] = [];
    for (let i = 0; i < allLines.length && matches.length < 50; i++) if (allLines[i]!.includes(query)) matches.push({ line: i + 1, preview: allLines[i]!.trim().slice(0, 240) });
    return { attachment: meta, mode, query, totalLines: allLines.length, matches, ...(extracted ? { coverage: 'matched_lines_only' } : {}), truncated: allLines.length > 0 && matches.length >= 50 };
  }
  const offset = Math.max(1, Math.floor(Number(args.offset) || 1)), limit = Math.max(1, Math.min(2000, Math.floor(Number(args.limit) || 200)));
  if (offset > allLines.length) return new ToolResultIsError({ path: attachment.name, error: `offset ${offset} is beyond the attachment's ${allLines.length} lines; use offset=${Math.max(1, allLines.length)} or lower.`, total_lines: allLines.length });
  const selected = allLines.slice(offset - 1, offset - 1 + limit), endLine = Math.min(allLines.length, offset - 1 + selected.length), truncated = endLine < allLines.length;
  return {
    attachment: meta, mode, content: selected.join('\n'), start_line: offset, end_line: endLine, total_lines: allLines.length, truncated,
    ...(extracted ? { coverage: offset === 1 && !truncated ? 'all_extracted_lines' : 'partial_extracted_lines' } : {}),
    ...(truncated ? { note: `[showing lines ${offset}-${endLine} of ${allLines.length}. Use offset=${endLine + 1} to continue reading.]` } : {}),
  };
}

export async function attachmentReadContent(args: Record<string, unknown>, ctx: { threadId: string; workspace?: string }): Promise<Record<string, unknown> | ToolResultIsError> {
  const id = memStr(args.id);
  if (!id) return new ToolResultIsError({ error: 'id is required' });
  const mode = ['text', 'grep', 'base64'].includes(String(args.mode)) ? String(args.mode) : 'text';
  const qs = new URLSearchParams();
  if (ctx.threadId) qs.set('thread_id', ctx.threadId);
  if (ctx.workspace) qs.set('workspace', ctx.workspace);
  if (mode !== 'base64') qs.set('extract', 'text');
  const res = await memFace(`/v1/attachments/${encodeURIComponent(id)}/content?${qs.toString()}`);
  if (res.status === 403) return new ToolResultIsError({ error: String(res.body?.message ?? 'attachment is not authorized for this turn'), code: 'not_authorized' });
  if (res.status === 404) return new ToolResultIsError({ error: String(res.body?.message ?? `attachment not found: ${id}`) });
  if (res.status !== 200) throw new ToolError(`attachment_read_content failed (${res.status}: ${res.body?.message ?? 'no message'})`);
  const attachment = res.body?.attachment ?? {}, dataBase64 = String(res.body?.dataBase64 ?? ''), data = Buffer.from(dataBase64, 'base64');
  if (mode === 'base64') {
    const maxB64 = 512 * 1024;
    if (dataBase64.length > maxB64) return new ToolResultIsError({ error: `attachment bytes exceed the base64 read budget (${data.byteLength} bytes > ${Math.floor(maxB64 * 3 / 4)}); read the document map segments with mode="text" instead.`, byteSize: data.byteLength });
    return { attachment: { id: attachment.id, name: attachment.name, mimeType: attachment.mimeType, byteSize: attachment.byteSize }, mode, dataBase64 };
  }
  const extracted = typeof res.body?.extractedText === 'string', text = extracted ? res.body.extractedText : data.toString('utf8');
  const mime = String(attachment.mimeType ?? '');
  if (!extracted && !/^text\//i.test(mime) && !/(?:json|xml|yaml|markdown|csv|javascript|html)/i.test(mime) && data.subarray(0, 4096).includes(0)) {
    return new ToolResultIsError({ error: `attachment ${attachment.name} is binary (${attachment.mimeType}); use mode="base64" for the raw bytes (bounded) or the document map for extracted text.`, mimeType: attachment.mimeType, byteSize: attachment.byteSize });
  }
  return readAttachmentTextOrGrep(attachment, mode, text, extracted, args);
}

export async function attachmentDiagnostics(): Promise<Record<string, unknown>> {
  const res = await memFace('/v1/attachments/diagnostics');
  if (res.status !== 200) throw new ToolError(`attachment_diagnostics failed (${res.status}: ${res.body?.message ?? 'no message'})`);
  return res.body ?? {};
}

const DELEGATION_RUN_TIMEOUT_MS = (Number(process.env.JUSCITE_TURN_HARD_CAP_MS) || 30 * 60_000) + 60_000;

export async function delegateTask(args: Record<string, unknown>, ctx: { threadId: string; turnId?: string; workspace?: string; callId?: string }): Promise<Record<string, unknown> | ToolResultIsError> {
  const prompt = typeof args.prompt === 'string' ? args.prompt.trim() : '';
  if (!prompt) return new ToolResultIsError({ error: 'prompt is required' });
  let spawnIndex = 1;
  try {
    const diag = await runtimeFetch(`/v1/runtime/delegation/diagnostics?threadId=${encodeURIComponent(ctx.threadId)}`, { timeoutMs: 5_000 });
    if (diag.status === 200 && Array.isArray(diag.body?.childRuns)) spawnIndex = diag.body.childRuns.length + 1;
  } catch {}
  const res = await runtimeFetch('/v1/runtime/delegation/child-run', {
    method: 'POST', timeoutMs: DELEGATION_RUN_TIMEOUT_MS,
    body: {
      threadId: ctx.threadId, ...(ctx.turnId ? { turnId: ctx.turnId } : {}), ...(ctx.callId ? { callId: ctx.callId } : {}),
      ...(typeof args.label === 'string' && args.label.trim() ? { label: args.label } : {}), prompt,
      documentIds: args.documentIds, continueChildId: args.continueChildId,
      ...(args.workspace !== undefined ? { workspace: args.workspace } : {}), ...(args.model !== undefined ? { model: args.model } : {}),
    },
  });
  const body = res.body as { childId?: string; status?: string; summary?: string; error?: string; usage?: Record<string, unknown>; message?: string } | null;
  if (res.status !== 200 || !body?.childId) throw new ToolError(`delegate_task failed (${res.status}: ${body?.message ?? 'no message'})`);
  const output: Record<string, unknown> = {
    childId: body.childId, status: body.status, ...(body.summary ? { summary: body.summary } : {}),
    ...(body.error ? { error: body.error } : {}), ...(body.usage ? { usage: body.usage } : {}),
    ...(spawnIndex > 1 ? { warning: `This is child agent spawn #${spawnIndex} for the thread. Spawn only when the extra prefix/cache cost is worth it.` } : {}),
  };
  return body.status === 'failed' || body.status === 'aborted' ? new ToolResultIsError(output) : output;
}
