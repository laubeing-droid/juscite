/**
 * Turn lifecycle manager - single write entry, per-thread serialization, SQLite FIFO queue & guardrails.
 */
import { randomUUID } from 'node:crypto';
import type { EventBus } from '../server/events.js';
import type { ApprovalGate } from '../server/approval-gate.js';
import type { Store } from '../store/db.js';
import type {
  DocumentTurnContext, StartTurnResponse, TurnClassification, TurnItem, TurnRecord, TurnRequestMetadata, TurnThinkingLevel,
} from '../contract/types.js';
import { RuntimeApiError } from '../contract/types.js';
import { requestCredentials, type RequestCredentials } from '../server/request-context.js';
import type { DelegateTurnInput, TurnBudget, TurnDelegate } from './types.js';
import type { GuiPlanContext } from '../shared/gui-plan.js';
import type { QuotedRef } from '../shared/quoted-ref.js';
import { effectiveAttachmentIds, type TurnAttachmentsResolution } from '../attachments/attachment-turn.js';
import { structuredRequest, type StructuredRequest } from './structured-output.js';
import { assertExistingTurnMatches, buildQueuedTurnParams, parseTurnGuiPlan, validateStartTurnInputs } from './turn-validation.js';
import { isoNow, sha256Hex } from '../shared/runtime-utils.js';

export interface StartTurnParams extends StructuredRequest {
  delegated?: DelegateTurnInput['delegated'];
  budget?: TurnBudget; background?: boolean; prompt: string;
  toolPolicy?: 'none' | { allow: string[] }; memoryPolicy?: 'none';
  classification?: TurnClassification; requestMetadata?: TurnRequestMetadata;
  documentContext?: DocumentTurnContext; displayText?: string; model?: string;
  thinkingLevel?: TurnThinkingLevel; mode?: string; guiPlan?: GuiPlanContext;
  quoted?: QuotedRef[]; attachmentIds?: string[]; attachments?: unknown[];
}

export type AttachmentTurnResolver = (input: { attachmentIds: string[]; threadId: string; workspace?: string; model?: string }) => Promise<TurnAttachmentsResolution>;
export type InterruptReason = 'user-stop' | 'disposed' | 'guardrail-timeout' | 'replaced';
export type TurnControlMode = 'steer' | 'follow_up' | 'clear_queue';
export interface StartTurnOptions { queue?: boolean; clientRequestId?: string; inlineAttachments?: unknown[]; publicModelSelection?: string | null }

const SILENCE_MS = Number(process.env.JUSCITE_TURN_SILENCE_MS) || 150_000;
const HARD_CAP_MS = Number(process.env.JUSCITE_TURN_HARD_CAP_MS) || 30 * 60_000;
const EVENT_CAP = 10_000;

type GuardKind = 'silence' | 'hardcap' | 'eventstorm';
type LastToolCtx = { toolName: string; callId: string; itemId?: string };

export class TurnManager {
  private aborts = new Map<string, AbortController>();
  private readonly activeRuns = new Set<string>();
  private readonly dispatching = new Set<string>();
  private readonly steerDigests = new Map<string, string>();
  private readonly queuedCookies = new Map<string, RequestCredentials>();
  private identityVerifier?: (creds: RequestCredentials) => Promise<{ ok: true; principalId?: string } | { ok: false; error: string }>;

  setIdentityVerifier(fn: TurnManager['identityVerifier']): void { this.identityVerifier = fn; }

  constructor(
    private store: Store, private bus: EventBus, private delegate: TurnDelegate,
    private approvalPolicy: string = 'auto',
    private userInputGate?: { pendingOfTurn(turnId: string): boolean },
    private attachments?: AttachmentTurnResolver,
    private delegation?: { pendingOfTurn(turnId: string): boolean },
    private approvalGate?: ApprovalGate,
  ) {}

  signalOfRun(turnId: string | undefined): AbortSignal | undefined { return turnId ? this.aborts.get(turnId)?.signal : undefined; }

  hasActiveOrQueuedTurns(): boolean {
    if (this.activeRuns.size > 0 || this.aborts.size > 0 || this.queuedCookies.size > 0) return true;
    if (this.store.listRunningTurns().length > 0) return true;
    return this.store.listThreads(100_000, undefined, true).some((t) => this.store.pendingTurnsOfThread(t.id).length > 0);
  }

  startTurn(threadId: string, rawParams: StartTurnParams, options: StartTurnOptions = {}): StartTurnResponse {
    const thread = this.store.getThread(threadId);
    if (!thread) throw new RuntimeApiError('not_found', `thread ${threadId} not found`, 404);
    if (thread.parent_thread_id && thread.id.startsWith('child_') && (!rawParams.delegated || rawParams.toolPolicy !== 'none' || this.store.listTurnsOfThread(threadId).length)) {
      throw new RuntimeApiError('policy_blocked', 'delegation_child_isolated', 403);
    }
    if (thread.status === 'archived') throw new RuntimeApiError('conflict', 'restore the archived thread before sending a message', 409);
    const { params, guiPlan, quoted, structured } = validateStartTurnInputs(this.store, thread, rawParams, options);
    const turnId = `turn_${randomUUID()}`;
    const draft: Parameters<Store['createTurn']>[0] = {
      id: turnId, thread_id: threadId, status: 'running', mode: params.mode ?? thread.mode,
      client_request_id: options.clientRequestId, model: params.model,
      ...(structured.responseSchema ? { structured_request: JSON.stringify(structured) } : {}),
      gui_plan: guiPlan ? JSON.stringify(guiPlan) : undefined,
      ...(params.documentContext ? { document_meta: JSON.stringify({ documentId: params.documentContext.documentId, revision: params.documentContext.revision, ...(params.documentContext.title ? { title: params.documentContext.title } : {}), contentComplete: params.documentContext.contentComplete !== false }) } : {}),
    };
    const userItem: TurnItem & { inlineRequestDigest?: string; acceptedModelSelection?: string | null; thinkingLevel?: TurnThinkingLevel } = {
      id: `item_${turnId}_user`, turnId, threadId, role: 'user', status: 'completed', createdAt: isoNow(), kind: 'user_message',
      text: params.prompt, displayText: params.displayText ?? params.prompt,
      ...(params.thinkingLevel !== undefined ? { thinkingLevel: params.thinkingLevel } : {}),
      ...(params.toolPolicy ? { toolPolicy: params.toolPolicy } : {}), ...(params.memoryPolicy ? { memoryPolicy: params.memoryPolicy } : {}),
      ...(params.classification ? { classification: params.classification } : {}), ...(params.requestMetadata ? { requestMetadata: params.requestMetadata } : {}),
      ...(params.budget ? { budget: params.budget } : {}), ...(params.background === true ? { background: true } : {}),
      ...(quoted ? { quoted } : {}), ...(params.attachmentIds?.length ? { attachmentIds: params.attachmentIds } : {}),
      ...(options.publicModelSelection !== undefined ? { acceptedModelSelection: options.publicModelSelection } : {}),
      ...(options.inlineAttachments?.length ? { inlineRequestDigest: sha256Hex(JSON.stringify(options.inlineAttachments)) } : {}),
    };
    const { turn, duplicate } = this.store.createTurnWithItem(draft, userItem, options);
    if (duplicate) {
      const inlineCount = options.inlineAttachments?.length ?? 0;
      return this.existingTurnResponse(turn, inlineCount ? { ...params, attachmentIds: params.attachmentIds?.slice(0, -inlineCount) } : params, options);
    }
    try {
      this.bus.emit(threadId, 'item_created', { item: userItem }, { turnId: turn.id, itemId: userItem.id });
      if (turn.status === 'queued') return this.enqueueAcceptedTurn(threadId, turn.id, userItem.id);
      this.bus.emit(threadId, 'turn_started', { status: 'running' }, { turnId: turn.id });
      const ac = new AbortController();
      this.aborts.set(turn.id, ac);
      void this.runTurn(turn, params, ac, quoted).finally(() => this.aborts.delete(turn.id));
      return { threadId, turnId: turn.id, userMessageItemId: userItem.id };
    } catch (err: any) {
      this.finishTurn(turn.id, 'failed', err?.message ?? String(err));
      this.dispatchNextQueued();
      throw err;
    }
  }

  private enqueueAcceptedTurn(threadId: string, turnId: string, userMessageItemId: string): StartTurnResponse {
    const cur = requestCredentials.getStore();
    const creds: RequestCredentials = cur
      ? { cookie: cur.cookie || '', ...(cur.principalId ? { principalId: cur.principalId } : {}), ...(cur.identityRequired !== undefined ? { identityRequired: cur.identityRequired } : {}) }
      : { cookie: '' };
    this.queuedCookies.set(turnId, creds);
    if (!creds.identityRequired && !this.store.runningTurnOfThread(threadId)) {
      for (const queued of this.store.pendingTurnsOfThread(threadId)) if (!this.queuedCookies.has(queued.id)) this.queuedCookies.set(queued.id, creds);
    }
    queueMicrotask(() => this.dispatchNextQueued());
    return { threadId, turnId, userMessageItemId, queued: true };
  }

  existingTurnResponse(turn: TurnRecord, params: StartTurnParams, options: StartTurnOptions): StartTurnResponse {
    const item = this.store.listItemsOfTurn(turn.id).find((i) => i.kind === 'user_message') as
      (TurnItem & { inlineRequestDigest?: string; acceptedModelSelection?: string | null; thinkingLevel?: TurnThinkingLevel }) | undefined;
    if (!item) throw new RuntimeApiError('turn_request_incomplete', 'existing request has no saved user message', 409);
    assertExistingTurnMatches(turn, item, params, options);
    return { threadId: turn.thread_id, turnId: turn.id, userMessageItemId: item.id, ...(turn.status === 'queued' ? { queued: true } : {}), duplicate: true };
  }

  private dispatchNextQueued(): void {
    for (const turnId of this.queuedCookies.keys()) {
      const next = this.store.getTurn(turnId);
      if (!next || next.status !== 'queued') { this.queuedCookies.delete(turnId); continue; }
      const threadId = next.thread_id;
      if (this.dispatching.has(threadId) || [...this.activeRuns].some((id) => this.store.getTurn(id)?.thread_id === threadId)) continue;
      if (this.store.pendingTurnsOfThread(threadId)[0]?.id !== next.id) continue;
      this.dispatching.add(threadId);
      try { this.launchClaimedTurn(next, threadId); } finally { this.dispatching.delete(threadId); }
    }
  }

  private launchClaimedTurn(next: TurnRecord, threadId: string): void {
    const queuedThread = this.store.getThread(threadId);
    if (!queuedThread) return this.finishTurn(next.id, 'aborted', 'thread deleted while turn was queued');
    if (queuedThread.scope === 'document') return this.finishTurn(next.id, 'aborted', 'document_turn_no_queue');
    if (!this.store.claimQueuedTurn(next.id)) return;
    const userItem = this.store.listItemsOfTurn(next.id).find((i) => i.kind === 'user_message');
    if (!userItem) return this.finishTurn(next.id, 'failed', 'queued turn lost its user message');
    let structured: StructuredRequest = {};
    if (next.structured_request != null) {
      try { structured = structuredRequest(JSON.parse(next.structured_request)); if (!structured.responseSchema) throw new Error(); }
      catch { return this.finishTurn(next.id, 'failed', 'invalid_response_schema'); }
    }
    const creds = this.queuedCookies.get(next.id);
    this.queuedCookies.delete(next.id);
    if (!creds || (creds.identityRequired && (!creds.cookie || !creds.principalId))) {
      return this.finishTurn(next.id, 'failed', 'principal_authorization_missing: 身份模式下排队回合缺少原发起授权');
    }
    this.bus.emit(threadId, 'turn_started', { status: 'running' }, { turnId: next.id });
    const params = buildQueuedTurnParams(next, userItem, structured);
    const ac = new AbortController();
    this.aborts.set(next.id, ac);
    void requestCredentials.run(creds, () => this.runTurn(next, params, ac, userItem.quoted)).finally(() => this.aborts.delete(next.id));
  }

  private armGuardrails(turn: TurnRecord, params: StartTurnParams, ac: AbortController) {
    let eventCount = 0, lastActivity = Date.now(), waitingForApproval = false;
    let lastToolCtx: LastToolCtx | undefined, guard: GuardKind | undefined;
    let guardErr: (Error & { guardrail: GuardKind }) | undefined;
    let rejectGuard: ((err: Error) => void) | undefined;
    const guardFailure = new Promise<never>((_, reject) => { rejectGuard = reject; });
    guardFailure.catch(() => {});
    const trip = (reason: GuardKind) => {
      if (guard) return;
      guard = reason;
      guardErr = Object.assign(new Error(`turn guardrail: ${reason}`), { guardrail: reason });
      ac.abort(Object.assign(new DOMException(`turn guardrail: ${reason}`, 'AbortError'), { reason: reason === 'eventstorm' ? 'eventstorm' : 'guardrail-timeout' }));
      void this.delegate.abort(turn);
      rejectGuard?.(guardErr);
    };
    const emit = (kind: any, fields: Record<string, unknown>, itemId?: string) => {
      if (ac.signal.aborted) {
        if (kind === 'usage' && fields.accountCancelledModelStep === true) {
          const { accountCancelledModelStep: _i, ...acc } = fields;
          return this.bus.emit(turn.thread_id, kind, acc, { turnId: turn.id });
        }
        return;
      }
      eventCount += 1; lastActivity = Date.now();
      const c = fields as { toolName?: unknown; callId?: unknown; item?: { toolName?: unknown; callId?: unknown; id?: string } };
      const tn = c.toolName ?? c.item?.toolName, ci = c.callId ?? c.item?.callId;
      if (typeof tn === 'string' && tn && typeof ci === 'string' && ci) lastToolCtx = { toolName: tn, callId: ci, itemId: itemId ?? c.item?.id };
      if (eventCount > EVENT_CAP) trip('eventstorm');
      if (kind === 'item_updated') { const item = (fields as { item?: TurnItem }).item; if (item?.id) this.store.updateItem(item.id, item); }
      return this.bus.emit(turn.thread_id, kind, fields, { turnId: turn.id, itemId });
    };
    const watchdog = setInterval(() => {
      if (waitingForApproval || this.userInputGate?.pendingOfTurn(turn.id) || this.delegation?.pendingOfTurn(turn.id)) return;
      if (Date.now() - lastActivity > SILENCE_MS) trip('silence');
    }, Math.min(5_000, Math.max(50, Math.round(SILENCE_MS / 10))));
    let budgetRemaining = HARD_CAP_MS, budgetStarted = Date.now();
    let hardcap = setTimeout(() => trip('hardcap'), budgetRemaining);
    const stopApproval = params.background && this.approvalGate?.watchTurnWait(turn.id, (pending) => {
      waitingForApproval = pending;
      const now = Date.now();
      if (pending) { clearTimeout(hardcap); budgetRemaining -= now - budgetStarted; if (budgetRemaining <= 0) trip('hardcap'); }
      else { lastActivity = now; budgetStarted = now; hardcap = setTimeout(() => trip('hardcap'), Math.max(0, budgetRemaining)); }
    });
    return {
      emit, guardFailure, getGuard: () => guard, getGuardErr: () => guardErr, getLastTool: () => lastToolCtx,
      dispose: () => { clearInterval(watchdog); if (stopApproval) stopApproval(); clearTimeout(hardcap); },
    };
  }

  private async resolveAttachmentsBounded(turn: TurnRecord, params: StartTurnParams, signal: AbortSignal, guardFailure: Promise<never>, getGuard: () => GuardKind | undefined) {
    if (params.delegated || !this.attachments) return undefined;
    const abortFailure = new Promise<never>((_, reject) => {
      const onAbort = () => { if (!getGuard()) reject(Object.assign(new Error('turn aborted during attachment resolution'), { code: 'aborted' })); };
      if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true });
    });
    abortFailure.catch(() => {});
    const thread = this.store.getThread(turn.thread_id);
    const resolved = await Promise.race([
      this.attachments({ attachmentIds: effectiveAttachmentIds(this.committedPrefixItems(turn), params.attachmentIds), threadId: turn.thread_id, workspace: thread?.workspace, model: params.model ?? thread?.model }),
      guardFailure, abortFailure,
    ]);
    return resolved.ids.length > 0 ? resolved : undefined;
  }

  private async verifyLivePrincipal(): Promise<void> {
    const activeCreds = requestCredentials.getStore();
    if (activeCreds?.identityRequired && (!activeCreds.cookie || !activeCreds.principalId)) {
      throw new RuntimeApiError('unauthorized', 'principal_authorization_missing: 缺少有效律师身份，拒绝执行回合', 401);
    }
    if (!this.identityVerifier) return;
    const verdict = await this.identityVerifier(activeCreds ?? { cookie: '' });
    if (!verdict.ok) throw new RuntimeApiError('unauthorized', verdict.error || 'principal_revoked_or_unauthorized', 401);
    if (activeCreds?.principalId && verdict.principalId && activeCreds.principalId !== verdict.principalId) {
      throw new RuntimeApiError('unauthorized', 'principal_identity_mismatch', 401);
    }
  }

  private handleRunTurnError(turn: TurnRecord, err: any, signal: AbortSignal, lastToolCtx: LastToolCtx | undefined, emit: DelegateTurnInput['emit']): void {
    if (err?.guardrail) {
      const capLabel = HARD_CAP_MS >= 60_000 ? `${Math.round(HARD_CAP_MS / 60_000)}min` : `${HARD_CAP_MS}ms`;
      const message = err.guardrail === 'silence' ? `event stream silent for over ${Math.round(SILENCE_MS / 1000)}s - turn finalized by guardrail`
        : err.guardrail === 'hardcap' ? `turn exceeded its ${capLabel} hard cap (JUSCITE_TURN_HARD_CAP_MS)` : `event count exceeded ${EVENT_CAP} - event storm breaker`;
      if (err.guardrail === 'eventstorm' && lastToolCtx) {
        this.bus.emit(turn.thread_id, 'tool_storm_suppressed', { toolName: lastToolCtx.toolName, callId: lastToolCtx.callId, message: `event count exceeded ${EVENT_CAP} - tool storm suppressed while streaming ${lastToolCtx.toolName}` }, { turnId: turn.id, ...(lastToolCtx.itemId ? { itemId: lastToolCtx.itemId } : {}) });
      }
      const reason = err.guardrail === 'eventstorm' ? 'eventstorm' : 'guardrail-timeout';
      this.bus.emit(turn.thread_id, 'error', { message, guardrail: err.guardrail, reason }, { turnId: turn.id });
      this.finishTurn(turn.id, 'failed', message, { guardrail: err.guardrail, reason });
      return;
    }
    if (signal.aborted || err?.code === 'aborted') return this.finishTurn(turn.id, 'aborted');
    const message = err?.message ?? String(err);
    const item: TurnItem = { id: `item_${randomUUID()}`, turnId: turn.id, threadId: turn.thread_id, role: 'system', status: 'failed', createdAt: isoNow(), kind: 'error', message };
    this.store.createItem(item);
    emit('item_created', { item }, item.id);
    this.bus.emit(turn.thread_id, 'error', { message }, { turnId: turn.id });
    this.finishTurn(turn.id, 'failed', message);
  }

  private async runTurn(turn: TurnRecord, params: StartTurnParams, ac: AbortController, quoted: QuotedRef[] | undefined): Promise<void> {
    const signal = ac.signal;
    this.activeRuns.add(turn.id);
    const turnGuiPlan = parseTurnGuiPlan(turn);
    const g = this.armGuardrails(turn, params, ac);
    const createItem = (item: TurnItem) => (signal.aborted ? item : this.store.createItem(item));
    try {
      const attachments = await this.resolveAttachmentsBounded(turn, params, signal, g.guardFailure, g.getGuard);
      const thread = this.store.getThread(turn.thread_id);
      const delegateInput = {
        threadId: turn.thread_id, turnId: turn.id, prompt: params.prompt,
        ...(params.responseSchema ? {
          responseSchema: params.responseSchema, allowSchemaFallback: params.allowSchemaFallback,
          reportStructuredOutput: (value: unknown) => { if (!signal.aborted && this.store.getTurn(turn.id)?.status === 'running') this.store.updateTurn(turn.id, { structured_result: JSON.stringify(value) }); },
        } : {}),
        ...(params.delegated ? { delegated: params.delegated } : {}), ...(params.budget ? { budget: params.budget } : {}),
        ...(params.toolPolicy ? { toolPolicy: params.toolPolicy } : {}), ...(params.memoryPolicy ? { memoryPolicy: params.memoryPolicy } : {}),
        ...(params.classification ? { classification: params.classification } : {}), ...(params.requestMetadata ? { requestMetadata: params.requestMetadata } : {}),
        ...(params.documentContext ? { documentContext: params.documentContext } : {}), ...(params.thinkingLevel !== undefined ? { thinkingLevel: params.thinkingLevel } : {}),
        model: params.model ?? thread?.model, mode: params.mode ?? thread?.mode,
        ...(turnGuiPlan ? { guiPlan: turnGuiPlan } : {}), ...(quoted ? { quoted } : {}),
        approvalPolicy: this.approvalPolicy, workspace: thread?.workspace, ...(attachments ? { attachments } : {}),
        emit: g.emit, createItem, signal,
      } as DelegateTurnInput & { thinkingLevel?: TurnThinkingLevel };
      await this.verifyLivePrincipal();
      const run = this.delegate.execute(delegateInput);
      run.catch(() => {});
      await Promise.race([run, g.guardFailure]);
      if (g.getGuardErr()) throw g.getGuardErr();
      this.finishTurn(turn.id, 'completed');
    } catch (err: any) {
      this.handleRunTurnError(turn, err, signal, g.getLastTool(), g.emit);
    } finally {
      g.dispose();
      this.approvalGate?.expireTurn(turn.id, signal.aborted ? 'cancelled' : 'expired');
      this.activeRuns.delete(turn.id);
      this.dispatchNextQueued();
    }
  }

  private committedPrefixItems(turn: TurnRecord): TurnItem[] {
    const out: TurnItem[] = [];
    for (const t of this.store.listTurnsOfThread(turn.thread_id)) {
      if (t.id === turn.id || t.status === 'queued' || t.status === 'running' || t.created_at > turn.created_at) continue;
      out.push(...this.store.listItemsOfTurn(t.id));
    }
    return out;
  }

  private finishTurn(turnId: string, status: 'completed' | 'failed' | 'aborted', error?: string, details?: Record<string, unknown>): void {
    this.queuedCookies.delete(turnId);
    const turn = this.store.getTurn(turnId);
    if (!turn || (turn.status !== 'running' && turn.status !== 'queued')) return;
    this.store.updateTurn(turnId, { status, error });
    this.convergeOpenItems(turnId, status);
    this.steerDigests.delete(turnId);
    const kind = status === 'completed' ? 'turn_completed' : status === 'failed' ? 'turn_failed' : 'turn_aborted';
    this.bus.emit(turn.thread_id, kind, { status, text: status === 'completed' ? undefined : error, message: error, ...details }, { turnId });
  }

  private convergeOpenItems(turnId: string, status: 'completed' | 'failed' | 'aborted'): void {
    for (const item of this.store.listItemsOfTurn(turnId)) {
      if (item.status === 'pending' || item.status === 'running') this.store.updateItem(item.id, { status, finishedAt: isoNow() });
    }
  }

  interruptTurn(threadId: string, turnId: string, discard = false, reason: InterruptReason = 'user-stop'): void {
    const turn = this.store.getTurn(turnId);
    if (!turn || turn.thread_id !== threadId) throw new RuntimeApiError('not_found', 'turn not found', 404);
    if (turn.status !== 'running' && turn.status !== 'queued') throw new RuntimeApiError('turn_not_running', 'turn is not running', 409);
    const wasQueued = turn.status === 'queued';
    this.store.updateTurn(turnId, { status: 'aborted', error: `interrupt:${reason}` });
    this.approvalGate?.expireTurn(turnId, 'cancelled');
    this.steerDigests.delete(turnId);
    this.queuedCookies.delete(turnId);
    if (discard && !wasQueued) this.discardTurnItems(threadId, turnId);
    this.convergeOpenItems(turnId, 'aborted');
    this.bus.emit(threadId, 'turn_aborted', { status: 'aborted', reason }, { turnId });
    if (wasQueued) return;
    this.aborts.get(turnId)?.abort(Object.assign(new DOMException(reason, 'AbortError'), { reason }));
    void this.delegate.abort(turn);
  }

  private discardTurnItems(threadId: string, turnId: string): void {
    const items = this.store.listItemsOfTurn(turnId);
    const keep = items.find((item) => item.kind === 'user_message')?.id ?? `item_${turnId}_user`;
    for (const item of items) {
      if (item.id !== keep) this.bus.emit(threadId, 'item_removed', { itemId: item.id, turnId, discarded: true }, { turnId, itemId: item.id });
    }
    this.store.deleteTurnItemsExcept(turnId, keep);
  }

  async steerTurn(threadId: string, turnId: string, payload: Record<string, unknown>, mode: TurnControlMode = 'steer') {
    const turn = this.store.getTurn(turnId);
    if (!turn || turn.thread_id !== threadId) throw new RuntimeApiError('not_found', 'turn not found', 404);
    if (turn.status !== 'running') throw new RuntimeApiError('turn_not_running', 'turn is not running', 409);
    const digest = sha256Hex(JSON.stringify({ mode, payload }));
    if (mode !== 'clear_queue' && this.steerDigests.get(turnId) === digest) return { ok: true, duplicate: true };
    if (!this.delegate.steer) {
      if (mode !== 'steer') throw new RuntimeApiError('turn_not_running', 'active delegate has no message queue', 409);
      this.steerDigests.set(turnId, digest);
      this.bus.emit(threadId, 'turn_steered', payload, { turnId });
      return { ok: true };
    }
    if (mode !== 'clear_queue') this.steerDigests.set(turnId, digest);
    try {
      const receipt = await this.delegate.steer(turn, payload, mode);
      if (mode === 'clear_queue') { this.steerDigests.delete(turnId); return { ok: true, cleared: receipt?.cleared ?? 0 }; }
      this.bus.emit(threadId, 'turn_steered', { ...payload, mode, queued: true }, { turnId });
      return { ok: true, queued: true };
    } catch (error) {
      if (this.steerDigests.get(turnId) === digest) this.steerDigests.delete(turnId);
      throw error;
    }
  }
}
