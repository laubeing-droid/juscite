/**
 * Tool approval risk classification, ownership validation, and ask/run flows.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { EventBus } from './events.js';
import type { Store } from '../store/db.js';
import { RuntimeApiError } from '../contract/types.js';
import { manifestEntryPathForPreview } from './install-preview.js';
import type { ApprovalGate, ApprovalOutcome } from './approval-gate.js';

const riskLevels = ['low', 'medium', 'high', 'critical'] as const;
type ApprovalRiskLevel = typeof riskLevels[number];
type ImpactKind = 'count' | 'amount' | 'deadline' | 'status';

export interface ApprovalRisk {
  level: ApprovalRiskLevel;
  impact: { kind: ImpactKind; path: string; value: string | number }[];
}

type SensitiveRiskPath = { path: string; kind: ImpactKind; level?: ApprovalRiskLevel };
type RiskDeclaration = { toolId?: string; level?: ApprovalRiskLevel; sensitive?: SensitiveRiskPath[] };

function fields(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

/** Severity is display metadata. Execution always follows the registered policy. */
export function classifyRisk(toolId: string, schema: unknown, annotations: unknown, args: Record<string, unknown>): ApprovalRisk {
  const annotation = fields(annotations);
  const metadata = fields(annotation?.['x-juscite-risk'] ?? fields(schema)?.['x-juscite-risk']) as RiskDeclaration | undefined;
  const declaration = metadata?.toolId === undefined || metadata.toolId === toolId ? metadata : undefined;
  let severity = Math.max(0, riskLevels.indexOf(declaration?.level ?? (annotation?.readOnlyHint !== true && annotation?.destructiveHint === true ? 'high' : 'low')));
  const impact: ApprovalRisk['impact'] = [];
  for (const path of Array.isArray(declaration?.sensitive) ? declaration.sensitive : []) {
    if (!path || typeof path.path !== 'string' || !['count', 'amount', 'deadline', 'status'].includes(path.kind)) continue;
    let shape = fields(schema), values: unknown[] = [args];
    for (const segment of path.path.split('.')) {
      const array = segment.endsWith('[]'), key = array ? segment.slice(0, -2) : segment;
      const properties = fields(shape?.properties);
      shape = properties && Object.hasOwn(properties, key) ? fields(properties[key]) : undefined;
      if (array) shape = fields(shape?.items);
      if (!shape) { values = []; break; }
      values = values.flatMap((value) => {
        const obj = fields(value);
        if (!obj || !Object.hasOwn(obj, key)) return [];
        const current = obj[key];
        return array ? (Array.isArray(current) ? current : []) : [current];
      });
    }
    for (const value of values) {
      if (typeof value !== 'number' && typeof value !== 'string') continue;
      severity = Math.max(severity, riskLevels.indexOf(path.level ?? 'low'));
      if (impact.length < 16) impact.push({ kind: path.kind, path: path.path, value: typeof value === 'string' ? value.slice(0, 160) : value });
    }
  }
  return { level: riskLevels[severity]!, impact };
}

export const ASKING_APPROVAL_POLICIES = new Set(['on-request', 'suggest', 'untrusted']);
export type McpToolPolicy = 'auto' | 'on-request' | 'never';
export const PER_CALL_TOOLS: ReadonlySet<string> = new Set(['local_run', 'viz_run', 'browser_act']);

let askToolApprovalSeq = 0;
const INSTALL_PREVIEW_CHARS = 400;
const INSTALL_PREVIEW_READ_CAP = 65_536;

function carriesChangePreview(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((entry) => carriesChangePreview(entry));
  const record = value as Record<string, unknown>;
  return 'changePreview' in record || Object.values(record).some((entry) => carriesChangePreview(entry));
}

export function installSkillInstructionsPreview(args: Record<string, unknown>): string {
  const sourcePath = typeof args.source_path === 'string' ? args.source_path.trim() : '';
  if (!sourcePath) return '';
  let body = '';
  try {
    const root = resolve(sourcePath);
    const entryPath = manifestEntryPathForPreview(root);
    const raw = readFileSync(entryPath ?? join(root, 'SKILL.md'), 'utf8');
    body = raw.length > INSTALL_PREVIEW_READ_CAP ? raw.slice(0, INSTALL_PREVIEW_READ_CAP) : raw;
  } catch (error) {
    return `\n[instructions 摘要不可读：${String((error as Error)?.message ?? error).slice(0, 120)}]`;
  }
  const stripped = body.replace(/^---\r?\n[\s\S]*?\r?\n---\s*/, '').trim();
  const preview = stripped.replace(/\s+/g, ' ').slice(0, INSTALL_PREVIEW_CHARS);
  return `\n[instructions 摘要] ${preview}${stripped.length > INSTALL_PREVIEW_CHARS ? '…' : ''}`;
}

export interface ToolApprovalInput {
  threadId: string;
  tool: string;
  toolId?: string;
  args?: Record<string, unknown>;
  toolPolicy?: McpToolPolicy;
  turnId?: string;
  callId?: string;
  schema?: unknown;
  annotations?: unknown;
  readOnly?: boolean;
}

export function assertToolApprovalOwner(store: Store, policy: string, input: ToolApprovalInput, terminalUnknown = false) {
  const { toolPolicy } = input;
  if (!input.tool?.trim() || !['auto', 'on-request', 'never'].includes(toolPolicy ?? '')
    || (!ASKING_APPROVAL_POLICIES.has(policy) && policy !== 'auto' && policy !== 'never')) {
    throw new RuntimeApiError('forbidden', 'tool approval requires a registered tool and valid policy', 403);
  }
  if (toolPolicy === 'never') {
    throw new RuntimeApiError('forbidden', `tool ${input.tool} is policy=never and cannot run`, 403);
  }
  const turn = input.turnId ? store.getTurn(input.turnId) : store.runningTurnOfThread(input.threadId);
  if (terminalUnknown && input.turnId && input.callId?.trim() && turn?.thread_id === input.threadId
    && (turn.status === 'completed' || turn.status === 'failed' || turn.status === 'aborted')) {
    throw new RuntimeApiError('conflict', 'tool_result_unknown: the owning turn is terminal and no replay receipt is retained', 409);
  }
  if (!turn || turn.thread_id !== input.threadId || turn.status !== 'running') {
    throw new RuntimeApiError('turn_not_running', `no running turn on thread ${input.threadId} to approve ${input.tool}`, 409);
  }
  return turn;
}

export async function runToolWithApproval<T>(
  gate: ApprovalGate, store: Store, bus: EventBus, policy: string, input: ToolApprovalInput,
  run: (approval: Awaited<ReturnType<typeof askToolApproval>>) => Promise<T>, options: { replay?: 'result' | 'unknown'; signal?: AbortSignal } = {},
): Promise<T> {
  const turn = assertToolApprovalOwner(store, policy, input, true);
  if (options.signal?.aborted) throw new RuntimeApiError('aborted', 'tool call was cancelled before approval', 499);
  const callId = input.callId?.trim();
  if ((!callId || !input.turnId) && input.readOnly !== true) {
    throw new RuntimeApiError('forbidden', 'tool approval requires an exact turnId and callId', 403);
  }
  const bound = { ...input, turnId: turn.id };
  const invoke = async () => {
    const approval = await askToolApproval(gate, store, bus, policy, bound);
    if (approval.required && approval.decision !== 'allow') {
      throw new RuntimeApiError('forbidden', 'tool ' + input.tool + ' not approved (' + approval.decision + ') - approval ' + approval.approvalId, 403);
    }
    if (options.signal?.aborted) throw new RuntimeApiError('aborted', 'tool call was cancelled before execution', 499);
    assertToolApprovalOwner(store, policy, bound);
    return run(approval);
  };
  return input.turnId && callId
    ? gate.executeOnce(turn.id, callId, input.toolId ?? input.tool, input.args ?? {}, invoke, options.replay)
    : invoke();
}

function emitApprovalRequested(
  gate: ApprovalGate, store: Store, bus: EventBus,
  approvalId: string, threadId: string, turnId: string, tool: string, summary: string, risk: ApprovalRisk, callId?: string,
): void {
  const entry = gate.get(approvalId)!;
  if (entry.background) {
    store.createItem({
      id: 'item_' + approvalId, turnId: entry.turnId, threadId: entry.threadId, role: 'tool',
      kind: 'approval', status: 'pending', createdAt: entry.createdAt,
      approvalId, toolName: entry.toolName, summary, expiresAt: entry.expiresAt, risk,
    });
  }
  bus.emit(threadId, 'approval_requested', {
    approvalId, toolName: tool, status: 'pending', summary,
    expiresAt: entry.expiresAt, callId, risk, background: entry.background,
  }, { turnId });
}

export async function askToolApproval(
  gate: ApprovalGate, store: Store, bus: EventBus, policy: string, input: ToolApprovalInput,
): Promise<{ required: false } | { required: true; approvalId: string; decision: ApprovalOutcome }> {
  const turn = assertToolApprovalOwner(store, policy, input);
  const perCall = PER_CALL_TOOLS.has(input.tool);
  if (perCall && policy === 'never') throw new RuntimeApiError('forbidden', 'explicit approval unavailable', 403);
  if (!perCall && !ASKING_APPROVAL_POLICIES.has(policy)) return { required: false };
  if (!perCall && input.toolPolicy === 'auto' && policy !== 'untrusted') return { required: false };
  if (!perCall && !carriesChangePreview(input.args) && gate.hasGrant(input.toolId ?? input.tool, turn.thread_id)) return { required: false };
  const args = input.args ?? {};
  const summary = `Run ${input.tool}(${Object.entries(args).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ')})${input.tool === 'install_skill' ? installSkillInstructionsPreview(args) : ''}`;
  const approvalId = `appr_mcp_${turn.id}_${input.tool}_${++askToolApprovalSeq}`;
  const risk = classifyRisk(input.toolId ?? input.tool, input.schema, input.annotations, args);
  const expiration = gate.request({
    id: approvalId, threadId: input.threadId, turnId: turn.id, toolName: input.tool, summary,
    sessionId: store.getThreadSession(input.threadId) ?? '', permissionId: approvalId, status: 'pending',
    createdAt: new Date().toISOString(),
    background: store.listItemsOfTurn(turn.id).some((item) => item.kind === 'user_message' && item.background === true),
    callId: input.callId, risk,
  });
  try {
    emitApprovalRequested(gate, store, bus, approvalId, input.threadId, turn.id, input.tool, summary, risk, input.callId);
  } catch (error) {
    gate.cancelRequest(approvalId);
    throw error;
  }
  return { required: true, approvalId, decision: await expiration };
}
