/**
 * A6 审批交互 - in-memory approval gate, scoped session/always grants, and idempotent adjudication.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { EventBus } from './events.js';
import type { Store } from '../store/db.js';
import type { TurnItem } from '../contract/types.js';
import { RuntimeApiError } from '../contract/types.js';
import {
  ASKING_APPROVAL_POLICIES, PER_CALL_TOOLS, askToolApproval, assertToolApprovalOwner,
  classifyRisk, installSkillInstructionsPreview, runToolWithApproval,
  type ApprovalRisk, type McpToolPolicy, type ToolApprovalInput,
} from './approval-flow.js';

export {
  ASKING_APPROVAL_POLICIES, PER_CALL_TOOLS, askToolApproval, assertToolApprovalOwner,
  classifyRisk, installSkillInstructionsPreview, runToolWithApproval,
  type ApprovalRisk, type McpToolPolicy, type ToolApprovalInput,
};

export type ApprovalOutcome = 'allow' | 'deny' | 'expired' | 'cancelled';
export type ApprovalStatus = 'pending' | 'allowed' | 'denied' | 'expired' | 'cancelled';
export const BACKGROUND_APPROVAL_TTL_MS = 7_200_000;

export interface ApprovalGrant {
  scope: 'session' | 'always';
  toolName: string;
  threadId?: string;
  grantedAt: string;
}

export interface ApprovalEntry {
  id: string;
  threadId: string;
  turnId: string;
  toolName: string;
  summary: string;
  sessionId: string;
  permissionId: string;
  status: ApprovalStatus;
  reason?: string;
  createdAt: string;
  decidedAt?: string;
  background?: boolean;
  expiresAt?: number;
  callId?: string;
  risk?: ApprovalRisk;
}

interface PendingRecord {
  entry: ApprovalEntry;
  resolve: (outcome: ApprovalOutcome) => void;
  timer?: NodeJS.Timeout;
}

export class ApprovalGate {
  private entries = new Map<string, PendingRecord>();
  private resolvedOrder: string[] = [];
  private readonly waiting = new Map<string, { count: number; onChange?: (pending: boolean) => void }>();
  private readonly calls = new Map<string, Map<string, { toolId: string; args: Record<string, unknown>; result: Promise<unknown>; replay: 'result' | 'unknown' }>>();
  private adjudicated = new Map<string, { outcome: ApprovalOutcome; status: ApprovalStatus; decidedAt: string }>();
  private sessionGrants = new Map<string, string>();
  private alwaysGrants = new Map<string, string>();
  private readonly grantsPath?: string;
  private opts: { timeoutMs: number };
  private deps: { store: Store; bus: EventBus };

  constructor(store: Store, bus: EventBus, opts: { timeoutMs: number }) {
    this.deps = { store, bus };
    this.opts = opts;
    const dataDir = process.env.JUSCITE_DATA_DIR;
    this.grantsPath = dataDir ? join(dataDir, 'approval-grants.json') : undefined;
    this.loadAlwaysGrants();
  }

  watchTurnWait(turnId: string, onChange: (pending: boolean) => void): () => void {
    const state = this.waiting.get(turnId) ?? { count: 0 };
    state.onChange = onChange;
    this.waiting.set(turnId, state);
    if (state.count > 0) onChange(true);
    return () => {
      state.onChange = undefined;
      if (!state.count) this.waiting.delete(turnId);
    };
  }

  pendingEntriesOfTurn(turnId: string): ApprovalEntry[] {
    return [...this.entries.values()].map(({ entry }) => entry).filter((entry) => entry.turnId === turnId && entry.status === 'pending');
  }

  private changeWait(turnId: string, delta: 1 | -1): void {
    const state = this.waiting.get(turnId) ?? { count: 0 };
    const wasPending = state.count > 0;
    state.count += delta;
    const pending = state.count > 0;
    if (pending || state.onChange) this.waiting.set(turnId, state);
    else this.waiting.delete(turnId);
    if (wasPending !== pending) state.onChange?.(pending);
  }

  executeOnce<T>(turnId: string, callId: string, toolId: string, args: Record<string, unknown>, run: () => Promise<T>, replay: 'result' | 'unknown' = 'result'): Promise<T> {
    const calls = this.calls.get(turnId) ?? new Map();
    const prior = calls.get(callId);
    if (prior) {
      if (prior.toolId !== toolId || !isDeepStrictEqual(prior.args, args)) {
        throw new RuntimeApiError('conflict', 'tool call identity already has different tool or arguments', 409);
      }
      if (replay === 'unknown' || prior.replay === 'unknown') {
        throw new RuntimeApiError('conflict', 'tool_result_unknown: execution permission belongs to the original request', 409);
      }
      return prior.result as Promise<T>;
    }
    const result = Promise.resolve().then(run);
    calls.set(callId, { toolId, args: structuredClone(args), result, replay });
    this.calls.set(turnId, calls);
    return result;
  }

  private loadAlwaysGrants(): void {
    if (!this.grantsPath) return;
    try {
      const parsed = JSON.parse(readFileSync(this.grantsPath, 'utf8')) as { always?: Record<string, string> };
      for (const [toolName, grantedAt] of Object.entries(parsed?.always ?? {})) {
        if (typeof grantedAt === 'string') this.alwaysGrants.set(toolName, grantedAt);
      }
    } catch { /* missing/corrupt file starts empty (fail-closed) */ }
  }

  private saveAlwaysGrants(): void {
    if (!this.grantsPath) return;
    try {
      mkdirSync(dirname(this.grantsPath), { recursive: true });
      const always: Record<string, string> = {};
      for (const [toolName, grantedAt] of this.alwaysGrants) always[toolName] = grantedAt;
      const staged = `${this.grantsPath}.${process.pid}.staging`;
      writeFileSync(staged, JSON.stringify({ always }, null, 2), 'utf8');
      renameSync(staged, this.grantsPath);
    } catch (error) {
      console.error(`[approval-gate] failed to persist always grants to ${this.grantsPath}: ${String((error as Error)?.message ?? error)}`);
    }
  }

  grantScope(toolName: string, scope: 'session' | 'always', threadId?: string): ApprovalGrant {
    const grantedAt = new Date().toISOString();
    if (scope === 'session') {
      if (!threadId) throw new Error('session grant needs a threadId (session grants never cross threads)');
      this.sessionGrants.set(`${threadId}\u0000${toolName}`, grantedAt);
    } else {
      this.alwaysGrants.set(toolName, grantedAt);
      this.saveAlwaysGrants();
    }
    return { scope, toolName, ...(scope === 'session' ? { threadId } : {}), grantedAt };
  }

  revokeGrant(toolName: string, scope: 'session' | 'always', threadId?: string): boolean {
    if (scope === 'session') {
      if (!threadId) throw new Error('revoking a session grant needs a threadId');
      return this.sessionGrants.delete(`${threadId}\u0000${toolName}`);
    }
    const existed = this.alwaysGrants.delete(toolName);
    if (existed) this.saveAlwaysGrants();
    return existed;
  }

  hasGrant(toolName: string, threadId?: string): 'session' | 'always' | undefined {
    if (this.alwaysGrants.has(toolName)) return 'always';
    if (threadId && this.sessionGrants.has(`${threadId}\u0000${toolName}`)) return 'session';
    return undefined;
  }

  request(entry: ApprovalEntry): Promise<ApprovalOutcome> {
    return new Promise<ApprovalOutcome>((resolve) => {
      const record: PendingRecord = { entry, resolve };
      const timeoutMs = entry.background ? BACKGROUND_APPROVAL_TTL_MS : this.opts.timeoutMs;
      entry.expiresAt = Date.now() + timeoutMs;
      record.timer = setTimeout(() => this.finalize(entry.id, 'expired'), timeoutMs);
      record.timer.unref?.();
      this.entries.set(entry.id, record);
      this.changeWait(entry.turnId, 1);
    });
  }

  get(approvalId: string): ApprovalEntry | undefined { return this.entries.get(approvalId)?.entry; }

  decide(approvalId: string, decision: 'allow' | 'deny', reason?: string): boolean {
    const record = this.entries.get(approvalId);
    if (record && record.entry.status === 'pending') {
      if (record.entry.expiresAt !== undefined && Date.now() >= record.entry.expiresAt) {
        this.finalize(approvalId, 'expired');
        return false;
      }
      record.entry.reason = reason;
      this.finalize(approvalId, decision);
      return true;
    }
    const settled = this.adjudicated.get(approvalId);
    return settled ? settled.status === (decision === 'allow' ? 'allowed' : 'denied') : false;
  }

  cancelRequest(approvalId: string): void { this.finalize(approvalId, 'cancelled'); }

  expireTurn(turnId: string, outcome: 'expired' | 'cancelled' = 'expired'): void {
    this.calls.delete(turnId);
    for (const entry of this.pendingEntriesOfTurn(turnId)) this.finalize(entry.id, outcome);
  }

  private trimResolvedCaches(approvalId: string): void {
    while (this.adjudicated.size > 1024) {
      const oldest = this.adjudicated.keys().next().value;
      if (oldest === undefined) break;
      this.adjudicated.delete(oldest);
    }
    this.resolvedOrder.push(approvalId);
    while (this.resolvedOrder.length > 256) {
      const oldest = this.resolvedOrder.shift()!;
      const oldestRecord = this.entries.get(oldest);
      if (oldestRecord && oldestRecord.entry.status !== 'pending') this.entries.delete(oldest);
    }
  }

  private persistResolvedItem(entry: ApprovalEntry): void {
    const item: TurnItem = {
      id: `item_${entry.id}`, turnId: entry.turnId, threadId: entry.threadId, role: 'tool',
      status: entry.status, createdAt: entry.createdAt, finishedAt: entry.decidedAt,
      kind: 'approval', approvalId: entry.id, toolName: entry.toolName, summary: entry.summary,
      ...(entry.risk ? { risk: entry.risk } : {}),
      ...(entry.expiresAt ? { expiresAt: entry.expiresAt } : {}),
    };
    if (entry.background && this.deps.store.getItem(item.id)) {
      this.deps.store.updateItem(item.id, item);
      this.deps.bus.emit(entry.threadId, 'item_updated', { item }, { turnId: entry.turnId, itemId: item.id });
    } else {
      this.deps.store.createItem(item);
      this.deps.bus.emit(entry.threadId, 'item_created', { item }, { turnId: entry.turnId, itemId: item.id });
    }
  }

  private finalize(approvalId: string, outcome: ApprovalOutcome): void {
    const record = this.entries.get(approvalId);
    if (!record || record.entry.status !== 'pending') return;
    clearTimeout(record.timer);
    const entry = record.entry;
    entry.status = outcome === 'allow' ? 'allowed' : outcome === 'deny' ? 'denied' : outcome;
    entry.decidedAt = new Date().toISOString();
    this.changeWait(entry.turnId, -1);
    this.adjudicated.set(approvalId, { outcome, status: entry.status, decidedAt: entry.decidedAt });
    this.trimResolvedCaches(approvalId);
    try {
      this.deps.bus.emit(entry.threadId, 'approval_resolved', {
        approvalId: entry.id, toolName: entry.toolName, status: entry.status, summary: entry.summary,
        expiresAt: entry.expiresAt, callId: entry.callId, risk: entry.risk, background: entry.background,
      }, { turnId: entry.turnId });
    } catch (error) {
      console.error(`[approval-gate] approval ${approvalId} finalized '${entry.status}' but its notification/persistence side effects failed (parked promise still converges): ${String((error as Error)?.message ?? error)}`);
    }
    if (entry.background || outcome !== 'allow') {
      try { this.persistResolvedItem(entry); }
      catch (error) { console.error(`[approval-gate] approval ${approvalId} finalized '${entry.status}' but its notification/persistence side effects failed (parked promise still converges): ${String((error as Error)?.message ?? error)}`); }
    }
    record.resolve(outcome);
  }
}
