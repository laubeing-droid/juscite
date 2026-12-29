/**
 * Turn guardrail timers (silence hint + hard silence cutoff + hard cap + event storm breaker).
 */
import type { EventBus } from '../server/events.js';
import type { ApprovalGate } from '../server/approval-gate.js';
import type { Store } from '../store/db.js';
import type { TurnItem, TurnRecord } from '../contract/types.js';
import type { StartTurnParams } from './turn-manager.js';
import type { TurnDelegate } from './types.js';

export type GuardKind = 'silence' | 'hardcap' | 'eventstorm';
export type LastToolCtx = { toolName: string; callId: string; itemId?: string };

export const EVENT_CAP = 10_000;
export const DEFAULT_SILENCE_MS = 150_000;
export const DEFAULT_SILENCE_HINT_MS = 15_000;
export const DEFAULT_HARD_CAP_MS = 30 * 60_000;
export const UPSTREAM_SILENT_HINT_CODE = 'upstream_silent_waiting';
export const UPSTREAM_SILENT_HINT_MESSAGE = '上游模型服务暂未响应，仍在等待中，可随时点击停止';

export function resolveSilenceMs(): number {
  const raw = Number(process.env.JUSCITE_TURN_SILENCE_MS || process.env.JUSCITE_SILENCE_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_SILENCE_MS;
}

export function resolveSilenceHintMs(silenceMs: number): number {
  const envRaw = process.env.JUSCITE_SILENCE_HINT_MS;
  if (envRaw !== undefined && envRaw.trim() !== '') {
    const parsed = Number(envRaw);
    if (!Number.isFinite(parsed) || parsed <= 0) return 0;
    return parsed < silenceMs ? parsed : 0;
  }
  return DEFAULT_SILENCE_HINT_MS < silenceMs ? DEFAULT_SILENCE_HINT_MS : 0;
}

export function resolveHardCapMs(): number {
  const raw = Number(process.env.JUSCITE_TURN_HARD_CAP_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_HARD_CAP_MS;
}

export function formatGuardrailMessage(guardrail: GuardKind, silenceMs: number, hardCapMs: number): string {
  if (guardrail === 'silence') {
    return `event stream silent for over ${Math.round(silenceMs / 1000)}s - turn finalized by guardrail`;
  }
  if (guardrail === 'hardcap') {
    const capLabel = hardCapMs >= 60_000 ? `${Math.round(hardCapMs / 60_000)}min` : `${hardCapMs}ms`;
    return `turn exceeded its ${capLabel} hard cap (JUSCITE_TURN_HARD_CAP_MS)`;
  }
  return `event count exceeded ${EVENT_CAP} - event storm breaker`;
}

export interface GuardrailDeps {
  store: Store;
  bus: EventBus;
  delegate: TurnDelegate;
  userInputGate?: { pendingOfTurn(turnId: string): boolean };
  delegation?: { pendingOfTurn(turnId: string): boolean };
  approvalGate?: ApprovalGate;
}

function createGuardEmitter(
  deps: GuardrailDeps,
  turn: TurnRecord,
  ac: AbortController,
  onActivity: (kind: string, fields: Record<string, unknown>, itemId?: string) => void,
) {
  return (kind: any, fields: Record<string, unknown>, itemId?: string) => {
    if (ac.signal.aborted) {
      if (kind === 'usage' && fields.accountCancelledModelStep === true) {
        const { accountCancelledModelStep: _i, ...acc } = fields;
        return deps.bus.emit(turn.thread_id, kind, acc, { turnId: turn.id });
      }
      return;
    }
    onActivity(String(kind), fields, itemId);
    if (kind === 'item_updated') {
      const item = (fields as { item?: TurnItem }).item;
      if (item?.id) deps.store.updateItem(item.id, item);
    }
    return deps.bus.emit(turn.thread_id, kind, fields, { turnId: turn.id, itemId });
  };
}

function startSilenceWatchdog(
  deps: GuardrailDeps,
  turn: TurnRecord,
  ac: AbortController,
  silenceMs: number,
  silenceHintMs: number,
  state: { getLastActivity(): number; isWaiting(): boolean; getGuard(): GuardKind | undefined; getHintEmitted(): boolean; setHintEmitted(v: boolean): void },
  trip: (reason: GuardKind) => void,
) {
  const minThreshold = silenceHintMs > 0 ? Math.min(silenceMs, silenceHintMs) : silenceMs;
  const pollMs = Math.min(5_000, Math.max(25, Math.round(minThreshold / 4)));
  const timer = setInterval(() => {
    if (ac.signal.aborted || state.getGuard()) return;
    if (state.isWaiting() || deps.userInputGate?.pendingOfTurn(turn.id) || deps.delegation?.pendingOfTurn(turn.id)) return;
    const silentMs = Date.now() - state.getLastActivity();
    if (silentMs > silenceMs) { trip('silence'); return; }
    if (silenceHintMs > 0 && !state.getHintEmitted() && silentMs >= silenceHintMs) {
      state.setHintEmitted(true);
      deps.bus.emit(turn.thread_id, 'pipeline_stage', {
        stage: UPSTREAM_SILENT_HINT_CODE,
        code: UPSTREAM_SILENT_HINT_CODE,
        label: UPSTREAM_SILENT_HINT_MESSAGE,
        message: UPSTREAM_SILENT_HINT_MESSAGE,
        details: { code: UPSTREAM_SILENT_HINT_CODE, silentMs, silenceLimitMs: silenceMs, message: UPSTREAM_SILENT_HINT_MESSAGE },
      }, { turnId: turn.id });
    }
  }, pollMs);
  timer.unref?.();
  return timer;
}

export function armTurnGuardrails(deps: GuardrailDeps, turn: TurnRecord, params: StartTurnParams, ac: AbortController) {
  const silenceMs = resolveSilenceMs(), silenceHintMs = resolveSilenceHintMs(silenceMs), hardCapMs = resolveHardCapMs();
  let eventCount = 0, lastActivity = Date.now(), waitingForApproval = false, silenceHintEmitted = false;
  let lastToolCtx: LastToolCtx | undefined, guard: GuardKind | undefined;
  let guardErr: (Error & { guardrail: GuardKind }) | undefined, rejectGuard: ((err: Error) => void) | undefined;
  const guardFailure = new Promise<never>((_, reject) => { rejectGuard = reject; });
  guardFailure.catch(() => {});

  const trip = (reason: GuardKind) => {
    if (guard) return;
    guard = reason;
    guardErr = Object.assign(new Error(`turn guardrail: ${reason}`), { guardrail: reason });
    ac.abort(Object.assign(new DOMException(`turn guardrail: ${reason}`, 'AbortError'), { reason: reason === 'eventstorm' ? 'eventstorm' : 'guardrail-timeout' }));
    void Promise.resolve(deps.delegate.abort(turn)).catch(() => {});
    rejectGuard?.(guardErr);
  };

  const emit = createGuardEmitter(deps, turn, ac, (_kind, fields, itemId) => {
    eventCount += 1;
    lastActivity = Date.now();
    silenceHintEmitted = false;
    const c = fields as { toolName?: unknown; callId?: unknown; item?: { toolName?: unknown; callId?: unknown; id?: string } };
    const tn = c.toolName ?? c.item?.toolName, ci = c.callId ?? c.item?.callId;
    if (typeof tn === 'string' && tn && typeof ci === 'string' && ci) lastToolCtx = { toolName: tn, callId: ci, itemId: itemId ?? c.item?.id };
    if (eventCount > EVENT_CAP) trip('eventstorm');
  });

  const watchdog = startSilenceWatchdog(deps, turn, ac, silenceMs, silenceHintMs, {
    getLastActivity: () => lastActivity, isWaiting: () => waitingForApproval, getGuard: () => guard,
    getHintEmitted: () => silenceHintEmitted, setHintEmitted: (v) => { silenceHintEmitted = v; },
  }, trip);

  let budgetRemaining = hardCapMs, budgetStarted = Date.now();
  let hardcap = setTimeout(() => trip('hardcap'), budgetRemaining);
  hardcap.unref?.();
  const stopApproval = params.background && deps.approvalGate?.watchTurnWait(turn.id, (pending) => {
    waitingForApproval = pending;
    const now = Date.now();
    if (pending) { clearTimeout(hardcap); budgetRemaining -= now - budgetStarted; if (budgetRemaining <= 0) trip('hardcap'); }
    else { lastActivity = now; silenceHintEmitted = false; budgetStarted = now; hardcap = setTimeout(() => trip('hardcap'), Math.max(0, budgetRemaining)); hardcap.unref?.(); }
  });

  return {
    emit, guardFailure, silenceMs, hardCapMs,
    getGuard: () => guard, getGuardErr: () => guardErr, getLastTool: () => lastToolCtx,
    dispose: () => { clearInterval(watchdog); if (stopApproval) stopApproval(); clearTimeout(hardcap); },
  };
}
