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

/** Original UserInputAnswerSchema (server/routes/user-inputs.js:5-9).
 * A0634 value 编码扩充：多选=JSON 数组字符串（保 Other 文本）；documents=
 * JSON 数组字符串的 immutable attachmentID 列表（label=文件名串，只展示）。
 * values/attachments 是提交侧原始形状（parse 后 value 始终是 JSON 编码串）。 */
export interface UserInputAnswer {
  id: string;
  label: string;
  value: string;
  values?: string[];
  attachments?: UserInputAnswerAttachment[];
}

/** A0634 四型（原 mike ask_inputs kind 枚举）。可选：归一层对无 kind 的
 * legacy 题按 options 有无归 choice/text，渲染面与原单选/文本不变。 */
export type UserInputQuestionKind = 'choice' | 'multi_choice' | 'text' | 'documents';

/** A0634 documents 项提交的附件引用：attachmentID 必填（immutable），文件名
 * 只展示不作为凭据（上传失败时仅有 filename 的提交在解析面拒绝）。 */
export interface UserInputAnswerAttachment {
  attachmentId: string;
  name?: string;
}

export type UserInputResolution =
  | { status: 'submitted'; answers: UserInputAnswer[]; skipped?: string[] }
  | { status: 'cancelled' };

/** Original UserInputQuestionSchema (contracts/items.js:23-30) - the shell
 * form renders exactly these fields (renderer questionsFromCore).
 * A0634 扩充：kind 四型 + documents 的 accept 类别（原 mike document_types）。 */
export interface UserInputQuestion {
  header: string;
  id: string;
  question: string;
  options: { label: string; description: string }[];
  kind?: UserInputQuestionKind;
  accept?: string[];
  /** P07-W02 / K0340：模型建议或证据反馈只作为随问题展示的参考文本（不代答），
   * 绝不进入 answers 已答字段；resolution 为 cancelled 时建议一并丢弃。 */
  note?: string;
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
  /** A0634 逐项 skip：提交时用户跳过的 question ID 列表（单项 skip 保门状态
   * 不变，只在最终提交的答案流里落具名占位）。 */
  skipped?: string[];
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

  /** HTTP adjudication: false = unknown id OR already resolved (409 face).
   * A0634 逐项 skip：提交时 skipped 列表记账到 entry，并为跳过的题补具名
   * 占位答案（模型读到 "[skipped]" 即不再循环追问该字段）；门状态/取消/回合
   * 归属语义不变（一次提交仍然一次 resolve）。 */
  resolve(inputId: string, resolution: UserInputResolution): boolean {
    const record = this.entries.get(inputId);
    if (!record || record.entry.status !== 'pending') return false;
    const entry = record.entry;
    entry.status = resolution.status;
    entry.resolvedAt = new Date().toISOString();
    if (resolution.status === 'submitted') {
      entry.answers = resolution.answers;
      const skippedIds = [...new Set(resolution.skipped ?? [])];
      if (skippedIds.length > 0) {
        entry.skipped = skippedIds;
        const answered = new Set(resolution.answers.map((a) => a.id));
        for (const id of skippedIds) {
          if (answered.has(id)) continue;
          const question = entry.questions.find((q) => q.id === id);
          resolution.answers.push({ id, label: question?.question ?? id, value: '[skipped]' });
        }
      }
    }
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

const USER_INPUT_QUESTION_KINDS: readonly UserInputQuestionKind[] = ['choice', 'multi_choice', 'text', 'documents'];

/** documents 项无 question 字段时的题干兜底（原 mike AskInputPopup 的
 * DocumentPrompt 固定文案语义）。 */
const DOCUMENTS_QUESTION_FALLBACK = 'Add the following documents if available:';

function normalizeOption(value: unknown): { label: string; description: string } | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const label = typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : null;
  if (!label) return null;
  return { label, description: typeof raw.description === 'string' ? raw.description : '' };
}

/** A0634 documents 项 accept 类别归一（原 mike document_types：字符串 trim
 * 非空、逐条 ≤300 字、至多 8 条）。 */
function normalizeAccept(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => (typeof entry === 'string' ? entry.trim().slice(0, 300) : ''))
    .filter((entry) => entry.length > 0)
    .slice(0, 8);
}

function normalizeQuestion(value: unknown, index: number, fallbackId: string): UserInputQuestion | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const options = Array.isArray(raw.options) ? raw.options.map(normalizeOption).filter((o): o is { label: string; description: string } => o !== null) : [];
  const rawKind = typeof raw.kind === 'string' && (USER_INPUT_QUESTION_KINDS as readonly string[]).includes(raw.kind)
    ? (raw.kind as UserInputQuestionKind)
    : undefined;
  // 缺 kind 归 text；带有效 options 的 legacy 题仍归单选（legacy 无 kind 仍原
  // 单选/文本渲染不变）。
  const kind: UserInputQuestionKind = rawKind ?? (options.length > 0 ? 'choice' : 'text');
  // 多选校验 options 数组：空缺时沿原 mike 兜底一个 Continue 选项
  //（multi_choice 没有可选面就不成立）。
  const effectiveOptions = kind === 'multi_choice' && options.length === 0 ? [{ label: 'Continue', description: '' }] : options;
  const question = typeof raw.question === 'string' && raw.question.trim()
    ? raw.question.trim()
    : kind === 'documents'
      ? DOCUMENTS_QUESTION_FALLBACK
      : null;
  if (!question) return null;
  // 文件项记录 accept 类别（所需文件类别，文件名只展示）
  const accept = kind === 'documents' ? normalizeAccept(raw.accept) : [];
  // P07-W02 / K0340：参考文本只随题展示（question.note），不作为答案预填。
  const note = typeof raw.note === 'string' ? raw.note.trim().slice(0, 4000) : '';
  return {
    header: typeof raw.header === 'string' && raw.header.trim() ? raw.header.trim() : `Question ${index + 1}`,
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `${fallbackId}_${index + 1}`,
    question,
    options: effectiveOptions,
    kind,
    ...(accept.length > 0 ? { accept } : {}),
    ...(note.length > 0 ? { note } : {}),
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
  store.updateItem(itemId, {
    status: resolution.status,
    finishedAt: new Date().toISOString(),
    // A0634：skipped 列表与提交答案随 item 持久化（刷新历史后映射面仍可透传）
    ...(resolution.status === 'submitted' ? { answers: resolution.answers, skipped: resolution.skipped } : {}),
  });
  bus.emit(input.threadId, 'user_input_resolved', { inputId, status: resolution.status, prompt, questions }, { turnId: turn.id, itemId: item.id });
  return { inputId, ...resolution };
}

// ---------------------------------------------------------------------------
// HTTP adjudication body validation (original UserInputResolveRequest zod,
// server/routes/user-inputs.js:5-13 - same issue shape the approval route
// answers with)
// ---------------------------------------------------------------------------

/**
 * A0634 扩充后的提交体解析：逐题答案支持 values 数组（多选，保 Other 文本）
 * 与 attachments（documents 项的 immutable attachmentID+只展示的文件名），
 * 支持 skipped 列表；同一 question ID 既重复作答、或既作答又跳过，在入口拒绝。
 * 上传失败的文件只有 filename 没有 attachmentID —— 不得凭 filename 提交成功。
 */
export function parseUserInputResolveBody(
  body: unknown,
): { ok: true; resolution: UserInputResolution } | { ok: false; issues: { path: (string | number)[]; message: string }[] } {
  if (body === null || body === undefined || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, issues: [{ path: [], message: 'body must be a JSON object {answers?, skipped?, cancelled?}' }] };
  }
  const raw = body as Record<string, unknown>;
  const issues: { path: (string | number)[]; message: string }[] = [];
  if (raw.cancelled !== undefined && typeof raw.cancelled !== 'boolean') {
    issues.push({ path: ['cancelled'], message: 'must be a boolean' });
  }
  let answers: UserInputAnswer[] | undefined;
  if (raw.answers !== undefined) {
    if (!Array.isArray(raw.answers)) {
      issues.push({ path: ['answers'], message: 'must be an array of {id,label,value?}' });
    } else {
      answers = [];
      const seenIds = new Set<string>();
      raw.answers.forEach((entry, i) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          issues.push({ path: ['answers', i], message: 'must be an object {id,label,value?}' });
          return;
        }
        const a = entry as Record<string, unknown>;
        const id = typeof a.id === 'string' ? a.id.trim() : '';
        const idOk = id.length > 0;
        const labelOk = typeof a.label === 'string' && a.label.trim().length > 0;
        if (!idOk) issues.push({ path: ['answers', i, 'id'], message: 'required non-empty string' });
        if (!labelOk) issues.push({ path: ['answers', i, 'label'], message: 'required non-empty string' });
        if (idOk && seenIds.has(id)) {
          // 重复 question ID 入口拒绝
          issues.push({ path: ['answers', i, 'id'], message: `duplicate answer for question id "${id}"` });
          return;
        }
        if (!idOk) return;
        seenIds.add(id);
        // 多选答案数组（选中 label 列表，含 Other 的自由文本）
        let values: string[] | undefined;
        if (a.values !== undefined) {
          if (!Array.isArray(a.values) || !a.values.every((v) => typeof v === 'string')) {
            issues.push({ path: ['answers', i, 'values'], message: 'must be an array of strings' });
          } else if (a.values.length > 0) {
            values = (a.values as string[]).map((v) => v.trim()).filter((v) => v.length > 0);
          }
        }
        // documents 项附件引用：attachmentID 必填；只有文件名不得提交成功
        let attachments: UserInputAnswerAttachment[] | undefined;
        if (a.attachments !== undefined) {
          if (!Array.isArray(a.attachments)) {
            issues.push({ path: ['answers', i, 'attachments'], message: 'must be an array of {attachmentId, name?}' });
          } else {
            attachments = [];
            a.attachments.forEach((upload, j) => {
              if (!upload || typeof upload !== 'object' || Array.isArray(upload)) {
                issues.push({ path: ['answers', i, 'attachments', j], message: 'must be an object {attachmentId, name?}' });
                return;
              }
              const uploadRecord = upload as Record<string, unknown>;
              const attachmentId = typeof uploadRecord.attachmentId === 'string' ? uploadRecord.attachmentId.trim() : '';
              if (!attachmentId) {
                issues.push({ path: ['answers', i, 'attachments', j, 'attachmentId'], message: 'required non-empty string (a filename alone cannot be submitted; upload the file first)' });
                return;
              }
              attachments!.push({ attachmentId, ...(typeof uploadRecord.name === 'string' && uploadRecord.name.trim() ? { name: uploadRecord.name.trim() } : {}) });
            });
          }
        }
        if (!labelOk) return;
        if (attachments && attachments.length > 0) {
          const names = attachments.map((upload) => upload.name ?? upload.attachmentId);
          answers!.push({
            id,
            label: labelOk ? (a.label as string).trim() : names.join(', '),
            value: JSON.stringify(attachments.map((upload) => upload.attachmentId)),
            attachments,
          });
        } else if (values && values.length > 0) {
          answers!.push({
            id,
            label: (a.label as string).trim(),
            value: JSON.stringify(values),
            values,
          });
        } else {
          answers!.push({ id, label: (a.label as string).trim(), value: typeof a.value === 'string' ? a.value : '' });
        }
      });
    }
  }
  // 逐题 skip 列表（A0634：单项 skip 与整次取消区分；skip 的题不再出现在
  // answers 里，同一题既作答又跳过在入口拒绝）
  let skipped: string[] | undefined;
  if (raw.skipped !== undefined) {
    if (!Array.isArray(raw.skipped) || !raw.skipped.every((id) => typeof id === 'string')) {
      issues.push({ path: ['skipped'], message: 'must be an array of question id strings' });
    } else {
      skipped = [...new Set((raw.skipped as string[]).map((id) => id.trim()).filter((id) => id.length > 0))];
      if (answers) {
        const answered = new Set(answers.map((a) => a.id));
        skipped.forEach((id, i) => {
          if (answered.has(id)) issues.push({ path: ['skipped', i], message: `question "${id}" is both answered and skipped` });
        });
      }
    }
  }
  if (issues.length > 0) return { ok: false, issues };
  if (raw.cancelled === true) return { ok: true, resolution: { status: 'cancelled' } };
  return { ok: true, resolution: { status: 'submitted', answers: answers ?? [], ...(skipped && skipped.length > 0 ? { skipped } : {}) } };
}
