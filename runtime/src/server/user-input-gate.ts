/**
 * A7 用户输入追问 - in-memory user-input gate + ask/resolve flows.
 *
 * Semantics ported from the original runtime (juscite-Kun版):
 *  - gate: adapters/in-memory-user-input-gate.js (request/get/resolve/pending;
 *    reset rejects every parked promise on shutdown)
 *  - model-side tool pair `user_input` / `request_user_input` (same
 *    implementation, dual name): free question via {prompt|question|message}
 *    + optional structured questions[] - adapters/tool/local-tool-host.js:258-338
 *  - loop flow: makeUserInputItem → item 落库 → user_input_requested
 *    {inputId,status:'pending',prompt,questions} → waitForUserInput (abort →
 *    resolve cancelled) → item status update → user_input_resolved (same
 *    fields) - loop/agent-loop.js:4018-4085 + domain/item.js:95-108
 *  - wire shapes: contracts/items.js UserInputTurnItem (kind:'user_input'
 *    {inputId,prompt,questions,status:pending/submitted/cancelled}, role
 *    'tool') + contracts/events.js UserInputEvent
 *
 * Deviations from the original (named):
 *  - resolved entries STAY addressable (bounded FIFO, approval-gate
 *    precedent): a re-adjudication answers 409 "already resolved" - the
 *    original gate deleted on resolve, so a repeat POST fell to 404. The
 *    audit acceptance (named-caliber-1.md §A7 ③) pins the error family as
 *    "404 not found / 409 already resolved / 400 validation" - the residency
 *    keeps the 409 face reachable.
 *  - the ask parks in the runtime HTTP face (the executor-side gate this
 *    kernel needs - same architecture translation as A6, audit §A6 ②-1):
 *    the kernel model calls the MCP tool, the tool long-polls
 *    POST /v1/runtime/user-inputs/ask, the resolution returns as the tool
 *    output so the kernel conversation continues in the SAME turn
 *    (turn 不失上下文); cancelled resolutions surface as isError tool
 *    output (original local-tool-host execute: isError = status==='cancelled').
 *  - NO idle TTL (original had none; the renderer form waits indefinitely -
 *    consumer code wins). Park duration is bounded by the turn hard cap
 *    (§11) and the silence guardrail skips turns with a pending input
 *    (waiting-for-user is not kernel silence; the original's 150s applied to
 *    model.stream() only - agent-loop.js:169-178).
 */
import type { EventBus } from './events.js';
import type { Store } from '../store/db.js';
import type { TurnItem } from '../contract/types.js';
import { RuntimeApiError } from '../contract/types.js';

/** Original UserInputAnswerSchema (server/routes/user-inputs.js:5-9). */
export interface UserInputAnswer {
  id: string;
  label: string;
  value: string;
}

export type UserInputResolution = { status: 'submitted'; answers: UserInputAnswer[] } | { status: 'cancelled' };

/** Original UserInputQuestionSchema (contracts/items.js:23-30) - the shell
 * form renders exactly these fields (renderer questionsFromCore). */
export interface UserInputQuestion {
  header: string;
  id: string;
  question: string;
  options: { label: string; description: string }[];
}

export interface UserInputEntry {
  /** Wire id: `in_{random}` (original format). */
  id: string;
  itemId: string;
  threadId: string;
  turnId: string;
  prompt: string;
  questions: UserInputQuestion[];
  status: 'pending' | 'submitted' | 'cancelled';
  createdAt: string;
  resolvedAt?: string;
  answers?: UserInputAnswer[];
}

interface PendingRecord {
  entry: UserInputEntry;
  resolve: (resolution: UserInputResolution) => void;
}

export class UserInputGate {
  private entries = new Map<string, PendingRecord>();
  private resolvedOrder: string[] = [];

  /** Park a pending user input. Resolves when adjudicated or turn-cancelled. */
  request(entry: UserInputEntry): Promise<UserInputResolution> {
    return new Promise<UserInputResolution>((resolve) => {
      this.entries.set(entry.id, { entry, resolve });
    });
  }

  get(inputId: string): UserInputEntry | undefined {
    return this.entries.get(inputId)?.entry;
  }

  /** HTTP adjudication: false = unknown id OR already resolved (409 face). */
  resolve(inputId: string, resolution: UserInputResolution): boolean {
    const record = this.entries.get(inputId);
    if (!record || record.entry.status !== 'pending') return false;
    const entry = record.entry;
    entry.status = resolution.status;
    entry.resolvedAt = new Date().toISOString();
    if (resolution.status === 'submitted') entry.answers = resolution.answers;
    // resolved entries STAY (bounded FIFO - see module note) so a repeat
    // adjudication hits the 409 "already resolved" face, never a fresh 404
    this.resolvedOrder.push(inputId);
    while (this.resolvedOrder.length > 256) {
      const oldest = this.resolvedOrder.shift()!;
      const oldestRecord = this.entries.get(oldest);
      if (oldestRecord && oldestRecord.entry.status !== 'pending') this.entries.delete(oldest);
    }
    record.resolve(resolution);
    return true;
  }

  /** Turn ended (interrupt / guardrail / completion): every still-pending
   * input of the turn converges cancelled (audit §A7 ②-4 防僵尸挂起; the
   * original resolves cancelled on abort - agent-loop.js:4073-4085). */
  cancelTurn(turnId: string): void {
    for (const { entry } of this.entries.values()) {
      if (entry.turnId === turnId && entry.status === 'pending') this.resolve(entry.id, { status: 'cancelled' });
    }
  }

  /** Silence-guardrail seam (turn-manager): a turn parked on a user input is
   * waiting for a human, not silent. */
  pendingOfTurn(turnId: string): boolean {
    for (const { entry } of this.entries.values()) {
      if (entry.turnId === turnId && entry.status === 'pending') return true;
    }
    return false;
  }
}

// ---------------------------------------------------------------------------
// questions normalization (original local-tool-host.js:300-350, verbatim
// semantics: valid structured questions win, else one default free question)
// ---------------------------------------------------------------------------

function normalizeOption(value: unknown): { label: string; description: string } | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : null;
  if (!label) return null;
  return { label, description: typeof raw.description === 'string' ? raw.description : '' };
}

function normalizeQuestion(value: unknown, index: number, fallbackId: string): UserInputQuestion | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const question = typeof raw.question === 'string' && raw.question.trim() ? raw.question.trim() : null;
  if (!question) return null;
  const options = Array.isArray(raw.options) ? raw.options.map(normalizeOption).filter((o): o is { label: string; description: string } => o !== null) : [];
  return {
    header: typeof raw.header === 'string' && raw.header.trim() ? raw.header.trim() : `Question ${index + 1}`,
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `${fallbackId}_${index + 1}`,
    question,
    options,
  };
}

export function normalizeUserInputQuestions(
  args: { questions?: unknown; id?: unknown },
  fallbackId: string,
  fallbackPrompt: string,
): UserInputQuestion[] {
  const rawQuestions = Array.isArray(args.questions) ? args.questions : null;
  if (rawQuestions && rawQuestions.length > 0) {
    const questions = rawQuestions
      .map((q, index) => normalizeQuestion(q, index, fallbackId))
      .filter((q): q is UserInputQuestion => q !== null);
    if (questions.length > 0) return questions;
  }
  return [{ header: 'Input', id: String(args.id ?? fallbackId), question: fallbackPrompt, options: [] }];
}

// ---------------------------------------------------------------------------
// the ask flow (executor-side; original agent-loop awaitUserInput + the
// local-tool-host execute merged into the runtime HTTP face)
// ---------------------------------------------------------------------------

/**
 * A7 MCP-executor ask: park a user input for the running turn of a thread,
 * emit the event pair, and long-poll until the shell adjudicates (POST
 * /v1/user-inputs/{id}) or the turn ends (→ cancelled). The resolution is
 * the tool output the kernel conversation continues with.
 *
 * #165 S3（方案 §3.3 入口归属）：`input.turnId` 在场时归属走**显式绑定回合**
 * （Pi 进程内执行臂在回合执行时已绑定精确 threadId/turnId——不再按「当前活
 * 跃回合」反查；同 askToolApproval 同款 fail-closed 校验）。缺席=旧反查。
 */
export async function askUserInput(
  gate: UserInputGate,
  store: Store,
  bus: EventBus,
  input: { threadId: string; prompt?: unknown; question?: unknown; message?: unknown; questions?: unknown; turnId?: string },
): Promise<UserInputResolution & { inputId: string }> {
  const turn = input.turnId ? store.getTurn(input.turnId) : store.runningTurnOfThread(input.threadId);
  if (!turn || turn.thread_id !== input.threadId || (input.turnId !== undefined && turn.status !== 'running')) {
    // a parked ask with no owning running turn is orphaned - fail closed
    // (same face as the A6 approval ask)
    throw new RuntimeApiError('turn_not_running', `no running turn on thread ${input.threadId} to ask user input`, 409);
  }
  // original id format (local-tool-host.js:268): in_<random 8>
  const inputId = `in_${Math.random().toString(36).slice(2, 10)}`;
  const itemId = `item_${inputId}`;
  const prompt = String(input.prompt ?? input.question ?? input.message ?? 'Input requested');
  const questions = normalizeUserInputQuestions(input as { questions?: unknown; id?: unknown }, inputId, prompt);
  const item: TurnItem = {
    id: itemId,
    turnId: turn.id,
    threadId: input.threadId,
    role: 'tool',
    status: 'pending',
    createdAt: new Date().toISOString(),
    kind: 'user_input',
    inputId,
    prompt,
    questions,
  };
  store.createItem(item);
  bus.emit(input.threadId, 'item_created', { item }, { turnId: turn.id, itemId: item.id });
  bus.emit(input.threadId, 'user_input_requested', { inputId, status: 'pending', prompt, questions }, { turnId: turn.id, itemId: item.id });
  const resolution = await gate.request({
    id: inputId,
    itemId,
    threadId: input.threadId,
    turnId: turn.id,
    prompt,
    questions,
    status: 'pending',
    createdAt: item.createdAt,
  });
  store.updateItem(itemId, { status: resolution.status, finishedAt: new Date().toISOString() });
  bus.emit(input.threadId, 'user_input_resolved', { inputId, status: resolution.status, prompt, questions }, { turnId: turn.id, itemId: item.id });
  return { inputId, ...resolution };
}

// ---------------------------------------------------------------------------
// HTTP adjudication body validation (original UserInputResolveRequest zod,
// server/routes/user-inputs.js:5-13 - same issue shape the approval route
// answers with)
// ---------------------------------------------------------------------------

export function parseUserInputResolveBody(
  body: unknown,
): { ok: true; resolution: UserInputResolution } | { ok: false; issues: { path: (string | number)[]; message: string }[] } {
  if (body === null || body === undefined || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, issues: [{ path: [], message: 'body must be a JSON object {answers?, cancelled?}' }] };
  }
  const raw = body as Record<string, unknown>;
  const issues: { path: (string | number)[]; message: string }[] = [];
  if (raw.cancelled !== undefined && typeof raw.cancelled !== 'boolean') {
    issues.push({ path: ['cancelled'], message: 'must be a boolean' });
  }
  let answers: UserInputAnswer[] | undefined;
  if (raw.answers !== undefined) {
    if (!Array.isArray(raw.answers)) {
      issues.push({ path: ['answers'], message: 'must be an array of {id,label,value}' });
    } else {
      answers = [];
      raw.answers.forEach((entry, i) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          issues.push({ path: ['answers', i], message: 'must be an object {id,label,value}' });
          return;
        }
        const a = entry as Record<string, unknown>;
        const idOk = typeof a.id === 'string' && a.id.trim().length > 0;
        const labelOk = typeof a.label === 'string' && a.label.trim().length > 0;
        if (!idOk) issues.push({ path: ['answers', i, 'id'], message: 'required non-empty string' });
        if (!labelOk) issues.push({ path: ['answers', i, 'label'], message: 'required non-empty string' });
        if (idOk && labelOk) {
          answers!.push({ id: (a.id as string).trim(), label: (a.label as string).trim(), value: typeof a.value === 'string' ? a.value : '' });
        }
      });
    }
  }
  if (issues.length > 0) return { ok: false, issues };
  if (raw.cancelled === true) return { ok: true, resolution: { status: 'cancelled' } };
  return { ok: true, resolution: { status: 'submitted', answers: answers ?? [] } };
}
