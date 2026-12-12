/**
 * A8 子代理委派 (ROADMAP B7; feature-checklist §A8) - the child-agent runtime.
 *
 * Semantics ported from the original runtime (juscite-Kun版, logic rewritten
 * for this architecture):
 *  - delegation/delegation-runtime.js: ChildRunRecord shape, budget gates
 *    (enabled / maxParallel / maxChildRuns-per-parent-thread), FileDelegationStore
 *    (<dataDir>/child-runs, one JSON per run), child status lifecycle
 *    (running -> completed|failed|aborted), aggregateChildRuns;
 *  - delegation/child-agent-executor.js: the child run IS a real thread + a
 *    real turn (original: in-memory thread id === childId, title
 *    `Child agent: ${label || childId}`, one startTurn through the loop),
 *    summarized from the turn items (assistant text -> errors -> last
 *    tool_result -> named default);
 *  - adapters/tool/delegation-tool-provider.js: the delegate_task tool output
 *    shape {childId, status, summary, error?, usage, spawn warning>1} and
 *    isError on failed|aborted.
 *
 * Architecture translation (the one real difference): the original executed
 * the child on an in-process AgentLoop; here the child turn runs through THIS
 * process's TurnManager (the same delegate/guardrails/approval policy as any
 * turn) on a PERSISTED child thread row - which is what makes 子会话在 UI 可见:
 *   - childThread: a real thread row (id === childId, parent_thread_id set,
 *     thread_created emitted on the child topic) - GET /v1/threads lists it,
 *     GET /v1/threads/{childId} reads its turns[];
 *   - childTurn: a real turn (turn_started/turn_completed on the child topic);
 *   - parent-side child payload: every frame this runtime emits about the run
 *     carries `child: {parentThreadId, parentTurnId, childId, childLabel?,
 *     childStatus, childSeq}` - EXACTLY the object the packaged shell renderer
 *     reads (AppShell normalizeChildMetadata: requires childId+parentThreadId+
 *     parentTurnId; spreads childLabel/childStatus/childSeq onto meta.child,
 *     Workbench renders the child chip from childLabel||childId). The original
 *     attached the payload to turn_started/turn_completed frames on the parent
 *     thread; THIS shell handles those kinds as real turn lifecycle (no
 *     childRuns projection), so the payload rides the frames the renderer
 *     actually reads: item_updated (the parent's delegate_task streaming
 *     item, the B6 tool-stream discipline) plus the delegate's completion
 *     frames (tool_call_finished / tool_result item_created - wired in
 *     delegate/pi-delegate.ts via childOfCall; 旧 opencode-delegate 接线随
 *     #165 S2 清退退役).
 *
 * Budget semantics mirror the original gates verbatim (named errors):
 *   disabled -> "delegation is disabled by config"  (403 policy_blocked)
 *   parallel -> "delegation parallel budget exhausted" (409 conflict)
 *   per-parent-thread child-run cap -> "delegation child-run budget exhausted"
 *
 * Parent-turn watchdog exemption: while a child run of a turn is active the
 * parent turn emits nothing (the kernel is parked in the MCP call), which the
 * silence guardrail would kill after 150s - TurnManager consults
 * pendingOfTurn() like its A7 user-input exemption; the hard cap still bounds.
 * If the parent turn dies first, the wait loop interrupts the child turn
 * (original: the parent's abort signal flowed into runChild -> 'aborted').
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { EventBus } from '../server/events.js';
import type { Store } from '../store/db.js';
import type { TurnManager } from '../delegate/turn-manager.js';
import type { TurnItem } from '../contract/types.js';
import { RuntimeApiError } from '../contract/types.js';

// ---------------------------------------------------------------------------
// record shapes (original ChildRunRecord fields; callId added for the
// renderer chip correlation - the exact gui-tool-context call this run serves)
// ---------------------------------------------------------------------------

export interface ChildRunUsage {
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  cachedTokens?: number;
  costUsd?: number;
  turns: number;
}

export type ChildRunStatus = 'running' | 'completed' | 'failed' | 'aborted';

export interface ChildRunRecord {
  id: string;
  parentThreadId: string;
  parentTurnId: string;
  label?: string;
  prompt: string;
  workspace?: string;
  model?: string;
  status: ChildRunStatus;
  summary?: string;
  error?: string;
  usage: ChildRunUsage;
  createdAt: string;
  updatedAt: string;
  /** The kernel tool part id of the parent's delegate_task call (chip correlation). */
  callId?: string;
  /** The persisted child thread row (=== id, original child-thread identity). */
  childThreadId: string;
  childTurnId: string;
}

/** The parent-side child payload - the exact renderer read shape
 * (AppShell normalizeChildMetadata). */
export interface ChildRunWire {
  parentThreadId: string;
  parentTurnId: string;
  childId: string;
  childLabel?: string;
  childStatus: ChildRunStatus;
  childSeq: number;
}

export interface DelegationConfig {
  enabled: boolean;
  maxParallel: number;
  maxChildRuns: number;
}

export const DEFAULT_DELEGATION_CONFIG: DelegationConfig = {
  enabled: true,
  maxParallel: 2,
  maxChildRuns: 8,
};

/** Config from env (the runtime's capability-flag discipline: off/0/false
 * disables; budgets overridable). Enabled by default - A8 全量口径. */
export function delegationConfigFromEnv(): DelegationConfig {
  const off = ['off', '0', 'false'].includes(String(process.env.JUSCITE_SUBAGENTS ?? '').trim().toLowerCase());
  const num = (name: string, fallback: number): number => {
    const raw = Number(process.env[name]);
    return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : fallback;
  };
  return {
    enabled: !off,
    maxParallel: num('JUSCITE_SUBAGENTS_MAX_PARALLEL', DEFAULT_DELEGATION_CONFIG.maxParallel),
    maxChildRuns: num('JUSCITE_SUBAGENTS_MAX_CHILD_RUNS', DEFAULT_DELEGATION_CONFIG.maxChildRuns),
  };
}

// ---------------------------------------------------------------------------
// FileDelegationStore (original: one JSON per run under <dataDir>/child-runs)
// ---------------------------------------------------------------------------

export class FileDelegationStore {
  constructor(readonly rootDir: string) {}

  async upsert(record: ChildRunRecord): Promise<void> {
    await mkdir(this.rootDir, { recursive: true });
    await writeFile(join(this.rootDir, `${record.id}.json`), JSON.stringify(record, null, 2), 'utf8');
  }

  async list(parentThreadId?: string): Promise<ChildRunRecord[]> {
    await mkdir(this.rootDir, { recursive: true });
    const entries = await readdir(this.rootDir).catch(() => []);
    const records = await Promise.all(
      entries
        .filter((entry) => entry.endsWith('.json'))
        .map((entry) =>
          readFile(join(this.rootDir, entry), 'utf8')
            .then((text) => JSON.parse(text) as ChildRunRecord)
            .catch(() => null),
        ),
    );
    return records
      .filter((record): record is ChildRunRecord => Boolean(record?.id && record?.status))
      .filter((record) => !parentThreadId || record.parentThreadId === parentThreadId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
}

// ---------------------------------------------------------------------------
// aggregates (original aggregateChildRuns, label:model buckets)
// ---------------------------------------------------------------------------

export interface ChildRunAggregate {
  key: string;
  label?: string;
  model?: string;
  runs: number;
  completed: number;
  failed: number;
  aborted: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  averageTotalTokens: number;
  costUsd?: number;
  averageCostUsd?: number;
}

export function aggregateChildRuns(records: ChildRunRecord[]): ChildRunAggregate[] {
  const buckets = new Map<string, ChildRunAggregate>();
  for (const record of records) {
    const label = record.label?.trim() || undefined;
    const model = record.model?.trim() || undefined;
    const key = `${label ?? 'unlabeled'}:${model ?? 'default'}`;
    const bucket = buckets.get(key) ?? {
      key,
      ...(label ? { label } : {}),
      ...(model ? { model } : {}),
      runs: 0,
      completed: 0,
      failed: 0,
      aborted: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      averageTotalTokens: 0,
    };
    bucket.runs += 1;
    if (record.status === 'completed') bucket.completed += 1;
    else if (record.status === 'failed') bucket.failed += 1;
    else if (record.status === 'aborted') bucket.aborted += 1;
    bucket.promptTokens += record.usage.promptTokens;
    bucket.completionTokens += record.usage.completionTokens;
    bucket.totalTokens += record.usage.totalTokens;
    if (record.usage.costUsd !== undefined) bucket.costUsd = (bucket.costUsd ?? 0) + record.usage.costUsd;
    bucket.averageTotalTokens = bucket.runs > 0 ? bucket.totalTokens / bucket.runs : 0;
    if (bucket.costUsd !== undefined && bucket.runs > 0) bucket.averageCostUsd = bucket.costUsd / bucket.runs;
    buckets.set(key, bucket);
  }
  return [...buckets.values()].sort(
    (a, b) => b.runs - a.runs || b.totalTokens - a.totalTokens || a.key.localeCompare(b.key),
  );
}

// ---------------------------------------------------------------------------
// DelegationRuntime
// ---------------------------------------------------------------------------

export interface DelegationDiagnostics {
  enabled: boolean;
  active: number;
  childRuns: ChildRunRecord[];
  aggregates: ChildRunAggregate[];
}

/** Runtime-side delegation config error (named, the original gate messages). */
function budgetRefusal(message: string): RuntimeApiError {
  const code = message.includes('disabled') ? 'policy_blocked' : 'conflict';
  return new RuntimeApiError(code, message, code === 'policy_blocked' ? 403 : 409);
}

export class DelegationRuntime {
  private active = 0;
  private childSeq = 0;
  /** `<parentTurnId>|<callId>` -> record（chip correlation for the delegate's
   * completion frames）。#165 S3（方案 §3.3 召集子任务）：键=父回合×工具调用键
   * ——供应商原始工具 ID 只在同一次模型请求上下文配对，跨回合同名 callId 不
   * 再可能串chip。 */
  private callIndex = new Map<string, ChildRunRecord>();
  private readonly fileStore: FileDelegationStore;

  constructor(
    private opts: {
      store: Store;
      bus: EventBus;
      /** The child turn runs through the SAME TurnManager as any turn. */
      turns: TurnManager;
      config: DelegationConfig;
      dataDir: string;
    },
  ) {
    this.fileStore = new FileDelegationStore(join(opts.dataDir, 'child-runs'));
    // crash recovery: a record left 'running' by a killed process belongs to a
    // turn the startup sweep already converged to aborted - converge the
    // record too (the ledger never advertises a live run that cannot finish).
    // Advisory sweep: a store failure here never blocks boot - runChild's own
    // file writes surface real store errors.
    void this.fileStore.list().then((records) => {
      for (const record of records) {
        if (record.status === 'running') {
          const turn = opts.store.getTurn(record.childTurnId);
          record.status = turn && (turn.status === 'completed' || turn.status === 'failed' || turn.status === 'aborted')
            ? (turn.status === 'completed' ? 'completed' : turn.status === 'failed' ? 'failed' : 'aborted')
            : 'aborted';
          record.updatedAt = new Date().toISOString();
          void this.fileStore.upsert(record).catch(() => {});
        }
      }
    }).catch(() => {});
  }

  get config(): DelegationConfig {
    return this.opts.config;
  }

  /** TurnManager silence-watchdog exemption: a turn with an active child run
   * is waiting on its child, not silent (hard cap still bounds it). */
  pendingOfTurn(parentTurnId: string): boolean {
    for (const record of this.callIndex.values()) {
      if (record.parentTurnId === parentTurnId && record.status === 'running') return true;
    }
    return false;
  }

  /** callIndex 复合键（父回合×调用键）。 */
  private callKey(parentTurnId: string, callId: string): string {
    return `${parentTurnId}|${callId}`;
  }

  /** The renderer chip payload for a delegate_task call's completion frames
   * (delegate wires this; undefined before/without a child run).
   * #165 S3：`parentTurnId` 在场时按复合键精确查找；缺席时按调用键回溯扫描
   * （兼容旧调用面形状）。 */
  childOfCall(callId: string, parentTurnId?: string): ChildRunWire | undefined {
    const record = parentTurnId
      ? this.callIndex.get(this.callKey(parentTurnId, callId))
      : [...this.callIndex.values()].reverse().find((entry) => entry.callId === callId);
    return record ? this.childWire(record) : undefined;
  }

  /** The full record face for the internal HTTP route response. */
  recordOfCall(callId: string): ChildRunRecord | undefined {
    return [...this.callIndex.values()].reverse().find((entry) => entry.callId === callId);
  }

  childWire(record: ChildRunRecord): ChildRunWire {
    return {
      parentThreadId: record.parentThreadId,
      parentTurnId: record.parentTurnId,
      childId: record.id,
      ...(record.label?.trim() ? { childLabel: record.label.trim() } : {}),
      childStatus: record.status,
      childSeq: ++this.childSeq,
    };
  }

  /** Run one bounded child agent task (original DelegationRuntime.runChild,
   * translated: the executor is this process's TurnManager). Resolves with the
   * final record; budget refusals throw the named RuntimeApiError.
   * #165 S3（方案 §3.3 召集子任务）：
   *  - 并发额度在**首次 await 前预留**（旧序在 fileStore.list/upsert 两次
   *    await 之后才 +1，窗口内并发 runChild 可双过闸），所有失败路线经
   *    finally 归还（额度不漏）；
   *  - 按（父回合×工具调用键）去重：同键 running 记录在册时幂等返回原 run，
   *    不再派生重复子任务（供应商重试/同响应重复调用同键收敛）。 */
  async runChild(input: {
    parentThreadId: string;
    parentTurnId: string;
    callId?: string;
    label?: string;
    prompt: string;
    workspace?: string;
    model?: string;
  }): Promise<ChildRunRecord> {
    const { store, turns, config } = this.opts;
    if (!config.enabled) throw budgetRefusal('delegation is disabled by config');
    // 同键去重（先于额度预留——幂等命中不占新额度）
    const callId = input.callId?.trim();
    if (callId) {
      const dupe = this.callIndex.get(this.callKey(input.parentTurnId, callId));
      if (dupe && dupe.status === 'running') return dupe;
    }
    if (this.active >= config.maxParallel) throw budgetRefusal('delegation parallel budget exhausted');
    this.active += 1;
    let record: ChildRunRecord | undefined;
    let childThreadId = '';
    try {
      const existing = await this.fileStore.list(input.parentThreadId);
      if (existing.length >= config.maxChildRuns) throw budgetRefusal('delegation child-run budget exhausted');

      const parent = store.getThread(input.parentThreadId);
      if (!parent) throw new RuntimeApiError('not_found', `parent thread ${input.parentThreadId} not found`, 404);
      const parentTurn = store.getTurn(input.parentTurnId);
      if (!parentTurn || parentTurn.thread_id !== input.parentThreadId) {
        throw new RuntimeApiError('not_found', `parent turn ${input.parentTurnId} not found on thread ${input.parentThreadId}`, 404);
      }

      const now = new Date().toISOString();
      // original child-thread identity: the child thread row's id IS the childId
      const id = `child_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      childThreadId = id;
      const workspace = input.workspace?.trim() || parent.workspace || undefined;
      const model = input.model?.trim() || parent.model || undefined;
      const childTitle = `Child agent: ${input.label?.trim() || id}`;
      store.createThread({
        id: childThreadId,
        title: childTitle,
        status: 'idle',
        mode: 'agent',
        workspace,
        model,
        opencode_session: null,
        relation: null,
        parent_thread_id: input.parentThreadId,
        forked_from_thread_id: null,
        forked_from_title: null,
        forked_at: null,
        forked_from_message_count: null,
        forked_from_turn_count: null,
        goal: null,
        todos: null,
      });
      // thread_created on the child topic (same frame the POST /v1/threads route
      // emits - the sidebar/thread list picks the child session up like any one)
      this.opts.bus.emit(childThreadId, 'thread_created', { title: childTitle, status: 'idle' });

      record = {
        id,
        parentThreadId: input.parentThreadId,
        parentTurnId: input.parentTurnId,
        ...(input.label?.trim() ? { label: input.label.trim() } : {}),
        prompt: input.prompt,
        ...(workspace ? { workspace } : {}),
        ...(model ? { model } : {}),
        status: 'running',
        usage: { promptTokens: 0, completionTokens: 0, reasoningTokens: 0, totalTokens: 0, turns: 0 },
        createdAt: now,
        updatedAt: now,
        ...(callId ? { callId } : {}),
        childThreadId,
        childTurnId: '',
      };
      await this.fileStore.upsert(record);
      if (record.callId) this.callIndex.set(this.callKey(record.parentTurnId, record.callId), record);
      // parent-side milestone frame #1: the renderer chip goes live while the
      // child runs (streaming item discipline, B6 tool-stream channel)
      this.emitMilestone(record, 'running', {
        phase: 'running',
        childId: record.id,
        childThreadId,
        prompt: record.prompt,
      });
      // the child turn IS a real turn (guardrails / approval policy / skill +
      // memory injection ride the same TurnManager path as any turn)
      const started = turns.startTurn(childThreadId, { prompt: input.prompt, model });
      record = { ...record, childTurnId: started.turnId, updatedAt: this.now() };
      await this.fileStore.upsert(record);
      if (record.callId) this.callIndex.set(this.callKey(record.parentTurnId, record.callId), record);

      const final = await this.awaitChildTurn(record);
      record = {
        ...record,
        status: final.status,
        ...(final.summary ? { summary: final.summary } : {}),
        ...(final.error ? { error: final.error } : {}),
        usage: final.usage,
        updatedAt: this.now(),
      };
      await this.fileStore.upsert(record);
      if (record.callId) this.callIndex.set(this.callKey(record.parentTurnId, record.callId), record);
      // parent-side milestone frame #2 (final): summary + usage + chip final state
      this.emitMilestone(record, 'final', {
        phase: 'final',
        childId: record.id,
        childThreadId,
        status: record.status,
        ...(record.summary ? { summary: record.summary } : {}),
        ...(record.error ? { error: record.error } : {}),
        usage: record.usage,
      });
      // original recordExternalUsage: the child's token spend lands on the
      // parent thread's usage ledger (renderer usage UI + /v1/usage aggregate)
      if (record.status === 'completed' && (record.usage.totalTokens > 0 || (record.usage.costUsd ?? 0) > 0)) {
        this.emitParentUsage(record);
      }
      return record;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!record) throw err; // budget/validation refusal before any ledger row - the refusal IS the named terminal
      record = { ...record, status: 'failed', error: message, updatedAt: this.now() };
      await this.fileStore.upsert(record);
      if (record.callId) this.callIndex.set(this.callKey(record.parentTurnId, record.callId), record);
      this.emitMilestone(record, 'final', {
        phase: 'final',
        childId: record.id,
        childThreadId,
        status: record.status,
        error: message,
        usage: record.usage,
      });
      return record;
    } finally {
      // 所有失败路线归还（含预算拒绝/回合创建抛错/父取消收尾）
      this.active -= 1;
    }
  }

  async diagnostics(parentThreadId?: string): Promise<DelegationDiagnostics> {
    const childRuns = await this.fileStore.list(parentThreadId);
    return {
      enabled: this.opts.config.enabled,
      active: this.active,
      childRuns,
      aggregates: aggregateChildRuns(childRuns),
    };
  }

  /** Poll the child turn to its terminal status; if the PARENT turn dies
   * first, interrupt the child (original: parent abort -> child 'aborted').
   * The TurnManager hard cap guarantees the child converges on its own. */
  private async awaitChildTurn(record: ChildRunRecord): Promise<{
    status: ChildRunStatus;
    summary?: string;
    error?: string;
    usage: ChildRunUsage;
  }> {
    for (;;) {
      await this.sleep(150);
      const childTurn = this.opts.store.getTurn(record.childTurnId);
      const childStatus = childTurn?.status;
      if (childStatus === 'completed' || childStatus === 'failed' || childStatus === 'aborted') {
        const summary = childStatus === 'completed' ? this.summarizeChildTurn(record.childTurnId) : undefined;
        return {
          status: childStatus === 'completed' ? 'completed' : childStatus === 'failed' ? 'failed' : 'aborted',
          ...(summary ? { summary } : {}),
          ...(!summary && childTurn?.error ? { error: childTurn.error } : {}),
          usage: this.childUsage(record.childThreadId),
        };
      }
      const parentTurn = this.opts.store.getTurn(record.parentTurnId);
      if (parentTurn && parentTurn.status !== 'running') {
        // parent converged first (interrupt/guardrail/completion race): abort
        // the child so no orphan kernel session keeps burning
        try {
          this.opts.turns.interruptTurn(record.childThreadId, record.childTurnId, false, 'disposed');
        } catch {
          // already terminal - fine
        }
        return {
          status: 'aborted',
          error: 'parent turn ended before the child agent finished',
          usage: this.childUsage(record.childThreadId),
        };
      }
    }
  }

  /** Original summarizeChildTurn: assistant text -> error items -> last
   * tool_result output -> named default. */
  private summarizeChildTurn(childTurnId: string): string {
    const items = this.opts.store.listItemsOfTurn(childTurnId);
    const assistantText = items
      .filter((item) => item.kind === 'assistant_text')
      .map((item) => String(item.text ?? '').trim())
      .filter(Boolean)
      .join('\n\n')
      .trim();
    if (assistantText) return assistantText;
    const errors = items
      .filter((item) => item.kind === 'error')
      .map((item) => String(item.message ?? '').trim())
      .filter(Boolean)
      .join('\n')
      .trim();
    if (errors) return errors;
    const toolResult = [...items].reverse().find((item) => item.kind === 'tool_result');
    if (toolResult) return stringifySummary(toolResult.output);
    return 'Child agent completed without a text response.';
  }

  /** The child thread's usage ledger summed (original usage.forThread). */
  private childUsage(childThreadId: string): ChildRunUsage {
    const usage: ChildRunUsage = { promptTokens: 0, completionTokens: 0, reasoningTokens: 0, totalTokens: 0, turns: 0 };
    let costUsd = 0;
    let cached = 0;
    for (const ev of this.opts.store.usageEvents(childThreadId)) {
      const tokens = (ev as Record<string, any>).tokens ?? {};
      const input = Number(tokens.input ?? 0);
      const output = Number(tokens.output ?? 0);
      usage.promptTokens += input;
      usage.completionTokens += output;
      usage.reasoningTokens += Number(tokens.reasoning ?? 0);
      usage.totalTokens += input + output;
      cached += Number(tokens.cache?.read ?? 0) + Number(tokens.cache?.write ?? 0);
      costUsd += Number((ev as Record<string, any>).cost ?? 0);
      usage.turns += 1;
    }
    if (cached > 0) usage.cachedTokens = cached;
    if (costUsd > 0) usage.costUsd = costUsd;
    return usage;
  }

  /** The parent's delegate_task streaming item frame (B6 tool-stream item
   * discipline: item_stream_<callId>, renderer upserts the tool block by
   * callId). The frame carries the `child` wire payload - the renderer read
   * point (AppShell normalizeChildMetadata). Fail-soft: without a callId or
   * with the parent turn already converged there is no channel - skipped. */
  private emitMilestone(record: ChildRunRecord, phase: 'running' | 'final', output: Record<string, unknown>): void {
    if (!record.callId) return;
    const parentTurn = this.opts.store.getTurn(record.parentTurnId);
    if (!parentTurn || parentTurn.status !== 'running') return;
    const id = `item_stream_${record.callId}`;
    const now = this.now();
    const isError = record.status === 'failed' || record.status === 'aborted';
    const status = phase === 'running' ? 'running' : isError ? 'failed' : 'completed';
    let item: TurnItem | undefined = this.opts.store.getItem(id);
    if (!item) {
      item = {
        id,
        turnId: record.parentTurnId,
        threadId: record.parentThreadId,
        role: 'tool',
        status,
        createdAt: now,
        ...(phase === 'final' ? { finishedAt: now } : {}),
        kind: 'tool_result',
        toolName: 'delegate_task',
        callId: record.callId,
        toolKind: 'tool_call',
        output,
        isError,
      };
      this.opts.store.createItem(item);
    } else {
      item = {
        ...item,
        status,
        output,
        isError,
        ...(phase === 'final' ? { finishedAt: now } : {}),
      };
      this.opts.store.updateItem(id, item);
    }
    this.opts.bus.emit(record.parentThreadId, 'item_updated', { item, child: this.childWire(record) }, {
      turnId: record.parentTurnId,
      itemId: id,
    });
  }

  /** Original recordExternalUsage: the child's usage snapshot on the parent
   * thread (usage event shape = the delegate's FIX-11 face; /v1/usage reads
   * the flat tokens/cost mirror). */
  private emitParentUsage(record: ChildRunRecord): void {
    const parentTurn = this.opts.store.getTurn(record.parentTurnId);
    if (!parentTurn || parentTurn.status !== 'running') return;
    this.opts.bus.emit(
      record.parentThreadId,
      'usage',
      {
        model: record.model ?? '',
        usage: {
          promptTokens: record.usage.promptTokens,
          completionTokens: record.usage.completionTokens,
          reasoningTokens: record.usage.reasoningTokens,
          totalTokens: record.usage.totalTokens,
          cachedTokens: record.usage.cachedTokens ?? 0,
          cacheHitTokens: record.usage.cachedTokens ?? 0,
          cacheMissTokens: 0,
          cacheHitRate: null,
          turns: record.usage.turns,
          ...(record.usage.costUsd !== undefined ? { costUsd: record.usage.costUsd } : {}),
        },
        tokens: {
          input: record.usage.promptTokens,
          output: record.usage.completionTokens,
          reasoning: record.usage.reasoningTokens,
          cache: { read: record.usage.cachedTokens ?? 0, write: 0 },
        },
        cost: record.usage.costUsd ?? 0,
        child: { childId: record.id, childStatus: record.status },
      },
      { turnId: record.parentTurnId },
    );
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private now(): string {
    return new Date().toISOString();
  }
}

function stringifySummary(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (value == null) return '';
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

// ---------------------------------------------------------------------------
// capability face (original RuntimeCapabilityState.extend({maxParallel,
// maxChildRuns}) + subagents capability state; the packaged tree's lie
// {status:'available', enabled:true} with no runtime behind it is retired)
// ---------------------------------------------------------------------------

export function delegationCapabilityFace(delegation: DelegationRuntime | undefined): {
  status: 'available' | 'disabled' | 'unavailable';
  enabled: boolean;
  available?: boolean;
  reason?: string;
  maxParallel: number;
  maxChildRuns: number;
} {
  if (!delegation) {
    return {
      status: 'unavailable',
      enabled: false,
      reason: 'delegation runtime not wired (stub/pre-B7 rig)',
      maxParallel: 0,
      maxChildRuns: 0,
    };
  }
  const { enabled, maxParallel, maxChildRuns } = delegation.config;
  return enabled
    ? { status: 'available', enabled: true, available: true, maxParallel, maxChildRuns }
    : { status: 'disabled', enabled: false, maxParallel, maxChildRuns };
}
