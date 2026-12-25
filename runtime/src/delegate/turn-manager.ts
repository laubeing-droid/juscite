/**
 * Turn lifecycle manager - single write entry, per-thread serialization.
 * Mirrors original semantics: docs/archaeology/01 §2.4.
 *
 * #165 S4.1（方案 §3.4 ①②④⑤⑦）：一线程一活跃回合 + SQLite 持久排队——
 *  - 队列 = turns.status='queued'（存提交时的请求标识/模型选择/计划/附件/引用
 *    最少状态），服务端接纳并按 FIFO 调度；未明确排队（queue:true 缺席）的
 *    POST 对忙线程保留 409 语义。
 *  - 严格活跃查询 / FIFO pending 列表 / 终态收敛分道（db.ts 拆分）；
 *    queued→running 原子领取；turn_started 只在实际开始发出。
 *  - 稳定 clientRequestId 幂等接纳（重复 POST 返回原接纳记录）；前轮 run 的
 *    订阅/工具/终态收尾（runTurn 返回）才按 FIFO 发下一条给委托。
 */
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { EventBus } from '../server/events.js';
import type { ApprovalGate } from '../server/approval-gate.js';
import type { Store } from '../store/db.js';
import type { DocumentTurnContext, GuiPlanTurnContext, StartTurnResponse, TurnClassification, TurnItem, TurnRecord, TurnRequestMetadata, TurnThinkingLevel } from '../contract/types.js';
import { RuntimeApiError } from '../contract/types.js';
import { requestCredentials, type RequestCredentials } from '../server/request-context.js';
import type { DelegateTurnInput, TurnBudget, TurnDelegate } from './types.js';
import { validateGuiPlanContext, type GuiPlanContext } from '../shared/gui-plan.js';
import { validateQuotedRefs, type QuotedRef } from '../shared/quoted-ref.js';
import { effectiveAttachmentIds, type TurnAttachmentsResolution } from '../attachments/attachment-turn.js';

import { structuredRequest, type StructuredRequest } from './structured-output.js';
export interface StartTurnParams extends StructuredRequest {
  delegated?: import('./types.js').DelegateTurnInput['delegated'];
  budget?: TurnBudget;
  background?: boolean;
  prompt: string;
  /** P05-W16: 'none' 之外新增 allow 白名单形态——allow 为本回合可用的真实
   * toolId 白名单；形状在此门校验（非空 string 数组），排队/重开按持久化
   * JSON 还原同一 allow，不接受扩大。 */
  toolPolicy?: 'none' | { allow: string[] };
  /** P10-W04（A1050）：闭集仅 'none'——严格分析回合跳过记忆召回；校验门
   * 闭集外值具名 400，持久化/排队重放/重启恢复照 toolPolicy 四点平移。 */
  memoryPolicy?: 'none';
  /** P06-W05（A1177）：可选原生 Decision 分类请求（公共边界校验 input/questions 基本形状）。 */
  classification?: TurnClassification;
  /** P01-W05（A0592）：通用请求关联元数据（仅 correlationId/ownerRef；门校验
   * 均为非空 string），随 user_message 持久化、随回合传递给委托。 */
  requestMetadata?: TurnRequestMetadata;
  /** P03-W06：文书专属回合的当轮快照（仅宿主文档入口注入；不来自 HTTP body，
   * 不写进用户消息/侧栏历史；持久化只留 document_meta 摘要）。 */
  documentContext?: DocumentTurnContext;
  displayText?: string;
  model?: string;
  /** P13-W06（A0920）：本回合思考强度档位（闭集 off/low/high/max）；缺省沿上一
   * 角色配置（未设按 off；每回合开始复位，不跨回合残留）。 */
  thinkingLevel?: TurnThinkingLevel;
  /** A9 计划模式: per-turn mode override ('agent' | 'plan') - overrides the
   * thread mode for this turn (original StartTurnRequest.mode). */
  mode?: string;
  /** A9: the renderer-advertised reserved plan context
   * (original StartTurnRequest.guiPlan) - advertised with the turn so
   * create_plan writes only the reserved path. Persisted on the turn row. */
  guiPlan?: GuiPlanContext;
  /** #101 会话引用批注: the renderer-advertised quote blocks
   * (quoted: [{sourceThread, sourceSeq, text, comment}]). Validated at this
   * door (invalid = named 400) and persisted on the user_message item; the
   * delegates inject them into the kernel prompt at session assembly. */
  quoted?: QuotedRef[];
  attachmentIds?: string[];
  attachments?: unknown[];
}

/** C4 (ROADMAP B6): per-turn attachment resolution (scope-checked store reads
 * -> image parts / textFallbacks / documentMap+OCR). Serve-entry closes this
 * over the FileAttachmentStore + the served model; absent (store disabled) =
 * referenced ids fail the turn with the named store-unavailable error. */
export type AttachmentTurnResolver = (input: {
  attachmentIds: string[];
  threadId: string;
  workspace?: string;
  model?: string;
}) => Promise<TurnAttachmentsResolution>;

/** SPEC §11 guardrail knobs. Defaults fixed (silence 150s / hard cap 30min /
 * event cap 10k); the two time knobs carry env overrides (probe seams, B2 §11
 * 盘点批次起 silence 同样可调——生产不设 env 时行为与原实现逐位一致). */
const SILENCE_MS = Number(process.env.JUSCITE_TURN_SILENCE_MS) || 150_000;
const HARD_CAP_MS = Number(process.env.JUSCITE_TURN_HARD_CAP_MS) || 30 * 60_000;
const EVENT_CAP = 10_000;
/** startTurn 排队/幂等接纳选项（#165 S4.1 ①）。 */
export type InterruptReason = 'user-stop' | 'disposed' | 'guardrail-timeout' | 'replaced';
export type TurnControlMode = 'steer' | 'follow_up' | 'clear_queue';

export interface StartTurnOptions {
  /** 桌面忙时普通发送显式申请排队：忙线程不再 409 而是落 queued 接纳。 */
  queue?: boolean;
  /** 合成稳定请求 ID：同 (thread, id) 重复 POST 返回原接纳记录（幂等）。 */
  clientRequestId?: string;
  inlineAttachments?: unknown[];
  publicModelSelection?: string | null;
}

export class TurnManager {
  private aborts = new Map<string, AbortController>();
  /** In-flight turn lifetimes used for shutdown and cancellation. */
  private readonly activeRuns = new Set<string>();
  /** FIFO 调度重入守卫（同线程并发 finish 只触发一次派发扫描）。 */
  private readonly dispatching = new Set<string>();
  /** steer 幂等：每回合最近一次追加载荷摘要（重复追加返回幂等回执不再入队）。 */
  private readonly steerDigests = new Map<string, string>();
  private readonly queuedCookies = new Map<string, RequestCredentials>();
  /** P14-W61 (A1035): optional live authorization verifier (checks revocation/disabled user before queued/running turn execution). */
  private identityVerifier?: (creds: RequestCredentials) => Promise<{ ok: true; principalId?: string } | { ok: false; error: string }>;

  setIdentityVerifier(fn: TurnManager['identityVerifier']): void {
    this.identityVerifier = fn;
  }

  constructor(
    private store: Store,
    private bus: EventBus,
    private delegate: TurnDelegate,
    /** A6: runtime-level approval policy (CLI --approval-policy /
     * JUSCITE_APPROVAL_POLICY, default 'auto'). Asking policies arm the
     * delegate's permission interception; auto/never keep the SPEC §6
     * whitelist fallback face. */
    private approvalPolicy: string = 'auto',
    /** A7: user-input gate - a turn parked on a pending user input is waiting
     * for a human, not silent (the original's 150s silence applied to
     * model.stream() only, agent-loop.js:169-178; parked inputs sit outside
     * it). The hard cap below still bounds the turn. */
    private userInputGate?: { pendingOfTurn(turnId: string): boolean },
    /** C4 (ROADMAP B6): attachment turn resolver (FileAttachmentStore-backed).
     * Absent on probes/rigs that never reference attachments. */
    private attachments?: AttachmentTurnResolver,
    /** A8 (ROADMAP B7): delegation runtime - a turn with an active child run
     * is waiting on its own child agent (the kernel is parked in the MCP
     * call), not silent. Same exemption shape as the A7 gate; the hard cap
     * still bounds the wait. */
    private delegation?: { pendingOfTurn(turnId: string): boolean },
    private approvalGate?: ApprovalGate,
  ) {}

  signalOfRun(turnId: string | undefined): AbortSignal | undefined {
    return turnId ? this.aborts.get(turnId)?.signal : undefined;
  }

  /** P13-W37 (A1038): atomic idle check for parent-child IPC shutdown decision.
   * Any running, in-flight, or queued turn (including recovered queued rows and
   * document-scoped threads) blocks shutdown. */
  hasActiveOrQueuedTurns(): boolean {
    if (this.activeRuns.size > 0 || this.aborts.size > 0 || this.queuedCookies.size > 0) return true;
    if (this.store.listRunningTurns().length > 0) return true;
    for (const thread of this.store.listThreads(100_000, undefined, true)) {
      if (this.store.pendingTurnsOfThread(thread.id).length > 0) return true;
    }
    return false;
  }

  startTurn(threadId: string, params: StartTurnParams, options: StartTurnOptions = {}): StartTurnResponse {
    const thread = this.store.getThread(threadId);
    if (!thread) throw new RuntimeApiError('not_found', `thread ${threadId} not found`, 404);
    if (thread.parent_thread_id && thread.id.startsWith('child_') &&
        (!params.delegated || params.toolPolicy !== 'none' || this.store.listTurnsOfThread(threadId).length))
      throw new RuntimeApiError('policy_blocked', 'delegation_child_isolated', 403);
    if (thread.status === 'archived') throw new RuntimeApiError('conflict', 'restore the archived thread before sending a message', 409);
    // P03-W06：文书专属会话（scope='document'）——宿主入口生成的线程，只接受
    // 宿主文档回合：拒绝隐式排队/后台/引用/附件/计划/子代理，强制无工具、无搜索、
    // 无记忆；正文快照只作为本轮 documentContext 注入（不落用户消息/历史）。
    if (thread.scope === 'document') {
      if (options.queue === true) throw new RuntimeApiError('conflict', 'document_turn_no_queue: 文书专属会话拒绝隐式排队', 409);
      if (params.background === true || params.guiPlan !== undefined || params.delegated !== undefined
        || (params.quoted && params.quoted.length > 0) || (params.attachmentIds && params.attachmentIds.length > 0)
        || (params.attachments && params.attachments.length > 0)) {
        throw new RuntimeApiError('policy_blocked', 'document_turn_restricted', 403);
      }
      // P13-W152 M016：定点改稿只放开当前文档动作白名单（docx_read/docx_edit），且必须
      // 同时携带当轮 documentContext（冻结/快照）；裸 startTurn 仍禁止工具白名单（P03-W06）。
      const documentToolAllow = params.toolPolicy !== undefined && params.toolPolicy !== 'none'
        ? (params.toolPolicy as { allow?: unknown })?.allow : undefined;
      const documentToolSubset = params.documentContext !== undefined && Array.isArray(documentToolAllow)
        && documentToolAllow.length > 0 && documentToolAllow.every(name => name === 'docx_read' || name === 'docx_edit');
      if (params.toolPolicy !== undefined && params.toolPolicy !== 'none' && !documentToolSubset) {
        throw new RuntimeApiError('validation_error', 'document_turn_tools_forbidden', 400);
      }
      if (params.memoryPolicy !== undefined && params.memoryPolicy !== 'none') {
        throw new RuntimeApiError('validation_error', 'document_turn_memory_forbidden', 400);
      }
      if (params.mode !== undefined && params.mode !== 'agent') {
        throw new RuntimeApiError('validation_error', 'document_turn_mode_restricted', 400);
      }
      const snapshot = params.documentContext;
      if (snapshot !== undefined) {
        if (!snapshot || typeof snapshot !== 'object' || typeof snapshot.documentId !== 'string' || !snapshot.documentId.trim()
          || !Number.isSafeInteger(snapshot.revision) || snapshot.revision < 1 || typeof snapshot.text !== 'string') {
          throw new RuntimeApiError('validation_error', 'invalid_document_context', 400);
        }
        if (snapshot.frozenReferences !== undefined) {
          if (!Array.isArray(snapshot.frozenReferences) || snapshot.frozenReferences.length > 8) {
            throw new RuntimeApiError('validation_error', 'invalid_document_context_frozen_references', 400);
          }
          let total = 0;
          for (const ref of snapshot.frozenReferences) {
            if (!ref || typeof ref !== 'object' || typeof ref.text !== 'string' || !ref.text
              || !Number.isSafeInteger(ref.start) || !Number.isSafeInteger(ref.end)
              || ref.start < 0 || ref.end <= ref.start
              || (ref.anchorId !== undefined && (typeof ref.anchorId !== 'string' || !ref.anchorId.trim()))) {
              throw new RuntimeApiError('validation_error', 'invalid_frozen_reference', 400);
            }
            total += ref.text.length;
          }
          if (total > 200000) throw new RuntimeApiError('validation_error', 'invalid_document_context_frozen_references', 400);
        }
        if (thread.document_id && snapshot.documentId !== thread.document_id) {
          throw new RuntimeApiError('forbidden', 'document_thread_binding_mismatch', 403);
        }
      }
      params = {
        ...params,
        toolPolicy: documentToolSubset ? { allow: [...(documentToolAllow as string[])] } : 'none',
        memoryPolicy: 'none', mode: 'agent',
      };
    }
    if (!params.prompt || typeof params.prompt !== 'string') {
      throw new RuntimeApiError('validation_error', 'prompt is required', 400);
    }
    if (params.mode !== undefined && params.mode !== 'agent' && params.mode !== 'plan') {
      throw new RuntimeApiError('validation_error', `unsupported turn mode: ${String(params.mode)}`, 400);
    }
    // P05-W16：toolPolicy 扩为 'none' | {allow:[真实toolId]}。none 照旧；
    // 对象形态校验 allow 为非空 string 数组且成员均为真实 toolId 形状
    //（非空、无空白），非法同一 RuntimeApiError 400 拒绝，不回退全工具。
    if (params.toolPolicy !== undefined && params.toolPolicy !== 'none') {
      const allow = (params.toolPolicy as { allow?: unknown })?.allow;
      const valid =
        Array.isArray(allow) &&
        allow.length > 0 &&
        allow.every((id) => typeof id === 'string' && id.trim() !== '' && !/\s/.test(id));
      if (!valid) throw new RuntimeApiError('validation_error', 'unsupported toolPolicy', 400);
    }
    // P10-W04（A1050）：memoryPolicy 是闭集 {'none'}；闭集外值照 toolPolicy
    // 同一报错样式具名 400，不静默忽略。
    if (params.memoryPolicy !== undefined && params.memoryPolicy !== 'none') {
      throw new RuntimeApiError('validation_error', 'unsupported memoryPolicy', 400);
    }
    // P13-W06（A0920）：thinkingLevel 闭集枚举，闭集外值具名 400（不静默忽略）。
    if (params.thinkingLevel !== undefined && !['off', 'low', 'high', 'max'].includes(params.thinkingLevel)) {
      throw new RuntimeApiError('validation_error', 'unsupported thinkingLevel', 400);
    }
    // P06-W05（A1177）：可选原生 Decision 分类请求在公共请求边界校验基本形状（不校验法律语义）。
    if (params.classification !== undefined) {
      const verdict = validateTurnClassification(params.classification);
      if (!verdict.ok) throw new RuntimeApiError('validation_error', `classification_invalid: ${verdict.error}`, 400);
      params = { ...params, classification: verdict.classification };
    }
    // P01-W05（A0592）：通用请求关联元数据门校验——两个字段都必须是非空 string；
    // 形状不符具名 400，不静默忽略（FIX-20 红线同款）。不含任何隐私业务字段。
    if (params.requestMetadata !== undefined) {
      const meta = params.requestMetadata;
      if (!meta || typeof meta !== 'object' || Array.isArray(meta)
        || typeof meta.correlationId !== 'string' || !meta.correlationId.trim()
        || typeof meta.ownerRef !== 'string' || !meta.ownerRef.trim()) {
        throw new RuntimeApiError('validation_error', 'requestMetadata needs non-empty string correlationId and ownerRef', 400);
      }
      params = { ...params, requestMetadata: { correlationId: meta.correlationId.trim(), ownerRef: meta.ownerRef.trim() } };
    }
    if (params.background !== undefined && typeof params.background !== 'boolean') {
      throw new RuntimeApiError('validation_error', 'background must be a boolean', 400);
    }
    const budget = params.budget;
    if (budget !== undefined && (
      !budget || typeof budget !== 'object' || Array.isArray(budget)
      || !Object.entries(budget).every(([key, value]) =>
        ['maxModelSteps', 'maxReasoningTokens', 'maxSameArguments', 'maxToolCalls'].includes(key)
        && Number.isSafeInteger(value) && value > 0)
    )) throw new RuntimeApiError('validation_error', 'budget fields must be positive safe integers', 400);
    if (params.toolPolicy === 'none' && ((params.mode ?? thread.mode) === 'plan' || params.guiPlan)) throw new RuntimeApiError('validation_error', 'toolPolicy none requires an agent turn without a plan context', 400);
    // A9: the reserved plan context validates at the door (original
    // GuiPlanContextSchema on StartTurnRequest) - an invalid context is a 400,
    // never a silently ignored field (the FIX-20 red line)
    let guiPlan: GuiPlanTurnContext | undefined;
    if (params.guiPlan !== undefined) {
      const verdict = validateGuiPlanContext(params.guiPlan);
      if (!verdict.ok) throw new RuntimeApiError('validation_error', `invalid guiPlan: ${verdict.issues.join('; ')}`, 400);
      guiPlan = verdict.context;
    }
    // #101: the quote blocks validate at the door too (same discipline as
    // guiPlan above) - an invalid quoted entry is a named 400, never a
    // silently dropped field.
    let quoted: QuotedRef[] | undefined;
    if (params.quoted !== undefined) {
      const verdict = validateQuotedRefs(params.quoted);
      if (!verdict.ok) throw new RuntimeApiError('validation_error', `invalid quoted: ${verdict.issues.join('; ')}`, 400);
      quoted = verdict.refs.length > 0 ? verdict.refs : undefined;
    }
    // #165 S4.1 ③：办案线程只允许同案上下文——引用批注的源线程与办案线程
    // 案件归属冲突时具名拒绝（跨案用新空对话与新范围，accept 门即拦）。
    if (thread.case_id && quoted?.length) {
      for (const ref of quoted) {
        const source = this.store.getThread(ref.sourceThread);
        if (source?.case_id && source.case_id !== thread.case_id) {
          throw new RuntimeApiError(
            'validation_error',
            `quoted source thread ${ref.sourceThread} belongs to case ${source.case_id}, thread is bound to case ${thread.case_id} (cross-case context requires a new conversation)`,
            400,
          );
        }
      }
    }
    const turnId = `turn_${randomUUID()}`;
    const structured = structuredRequest(params);
    if (structured.responseSchema) params = { ...params, ...structured };
    const draft: Parameters<Store['createTurn']>[0] = {
      id: turnId,
      thread_id: threadId,
      status: 'running',
      mode: params.mode ?? thread.mode,
      client_request_id: options.clientRequestId,
      model: params.model,
      ...(structured.responseSchema ? { structured_request: JSON.stringify(structured) } : {}),
      gui_plan: guiPlan ? JSON.stringify(guiPlan) : undefined,
      // P03-W06：只存绑定摘要（不含正文），供重启后回合↔文书/版本核对。
      ...(params.documentContext ? { document_meta: JSON.stringify({
        documentId: params.documentContext.documentId, revision: params.documentContext.revision,
        ...(params.documentContext.title ? { title: params.documentContext.title } : {}),
        contentComplete: params.documentContext.contentComplete !== false,
      }) } : {}),
    };
    const userItem: TurnItem & { inlineRequestDigest?: string; acceptedModelSelection?: string | null; thinkingLevel?: TurnThinkingLevel } = {
        id: `item_${turnId}_user`,
        turnId,
        threadId,
        role: 'user',
        status: 'completed',
        createdAt: new Date().toISOString(),
        kind: 'user_message',
        text: params.prompt,
        displayText: params.displayText ?? params.prompt,
        ...(params.thinkingLevel !== undefined ? { thinkingLevel: params.thinkingLevel } : {}),
        ...(params.toolPolicy ? { toolPolicy: params.toolPolicy } : {}),
        ...(params.memoryPolicy ? { memoryPolicy: params.memoryPolicy } : {}),
        ...(params.classification ? { classification: params.classification } : {}),
        // P01-W05（A0592）：最少通用关联数据随 user_message 持久化（排队重放/
        // 重启恢复经同一 item 还原后随回合传递），不另存 PII 策略。
        ...(params.requestMetadata ? { requestMetadata: params.requestMetadata } : {}),
        ...(budget ? { budget } : {}),
        ...(params.background === true ? { background: true } : {}),
        // #101: quote blocks persist on the item (single truth - what the
        // door validated is what the wire face echoes and what the delegates
        // inject at session assembly).
        ...(quoted ? { quoted } : {}),
        // C4 继承通道（技术储备原型 attachmentIdsForTurn 的 persisted 面）: the
        // reference ids persist on the user_message item - later turns in
        // this thread inherit them regardless of prompt wording.
        ...(params.attachmentIds && params.attachmentIds.length > 0 ? { attachmentIds: params.attachmentIds } : {}),
    };
    if (options.publicModelSelection !== undefined) userItem.acceptedModelSelection = options.publicModelSelection;
    if (options.inlineAttachments?.length) {
      userItem.inlineRequestDigest = createHash('sha256').update(JSON.stringify(options.inlineAttachments)).digest('hex');
    }
    const { turn, duplicate } = this.store.createTurnWithItem(draft, userItem, options);
    if (duplicate) {
      const inlineCount = options.inlineAttachments?.length ?? 0;
      return this.existingTurnResponse(turn, inlineCount ? {
        ...params, attachmentIds: params.attachmentIds?.slice(0, -inlineCount),
      } : params, options);
    }
    try {
      // #165 S4.1 ②：启动事件只在实际开始发出——queued 接纳只发 item_created
      // （多窗口/tab/SSE 侧排队输入即时可见），turn_started 留给 FIFO 领取时刻。
      this.bus.emit(threadId, 'item_created', { item: userItem }, { turnId: turn.id, itemId: userItem.id });
      if (turn.status === 'queued') {
        const current = requestCredentials.getStore();
        const creds: RequestCredentials = current
          ? {
              cookie: current.cookie || '',
              ...(current.principalId ? { principalId: current.principalId } : {}),
              ...(current.identityRequired !== undefined ? { identityRequired: current.identityRequired } : {}),
            }
          : { cookie: '' };
        this.queuedCookies.set(turn.id, creds);
        // Explicit continuation may also authorize the restored FIFO prefix;
        // unrelated recovered queues remain dormant until their owner acts.
        // P14-W61 (A1035): under identity mode, a new request must NEVER inherit
        // or overwrite another request's queued turn credentials.
        if (!creds.identityRequired && !this.store.runningTurnOfThread(threadId)) {
          for (const queued of this.store.pendingTurnsOfThread(threadId)) {
            if (!this.queuedCookies.has(queued.id)) this.queuedCookies.set(queued.id, creds);
          }
        }
        queueMicrotask(() => this.dispatchNextQueued());
        return { threadId, turnId: turn.id, userMessageItemId: userItem.id, queued: true };
      }
      this.bus.emit(threadId, 'turn_started', { status: 'running' }, { turnId: turn.id });

      // async execution - POST returns immediately (original contract)
      const ac = new AbortController();
      this.aborts.set(turn.id, ac);
      void this.runTurn(turn, params, ac, quoted).finally(() => this.aborts.delete(turn.id));

      return { threadId, turnId: turn.id, userMessageItemId: userItem.id };
    } catch (err: any) {
      // never leave a zombie 'running' row behind: a throw between createTurn
      // and runTurn would block the thread forever (owner-visible 2026-11-15)
      this.finishTurn(turn.id, 'failed', err?.message ?? String(err));
      this.dispatchNextQueued();
      throw err;
    }
  }

  existingTurnResponse(turn: TurnRecord, params: StartTurnParams, options: StartTurnOptions): StartTurnResponse {
    const item = this.store.listItemsOfTurn(turn.id).find(i => i.kind === 'user_message') as
      (TurnItem & { inlineRequestDigest?: string; acceptedModelSelection?: string | null; thinkingLevel?: TurnThinkingLevel }) | undefined;
    if (!item) {
      throw new RuntimeApiError('turn_request_incomplete', 'existing request has no saved user message', 409);
    }
    const inlineCount = options.inlineAttachments?.length ?? 0;
    const digest = inlineCount
      ? createHash('sha256').update(JSON.stringify(options.inlineAttachments)).digest('hex')
      : undefined;
    const ids = item.attachmentIds ?? [];
    const suppliedIds = params.attachmentIds ?? [];
    const sameModel = options.publicModelSelection === undefined
      ? (params.model ?? null) === (turn.model ?? null)
      : options.publicModelSelection === (item.acceptedModelSelection !== undefined ? item.acceptedModelSelection : turn.model ?? null);
    const normalizedPlan = params.guiPlan === undefined ? undefined : validateGuiPlanContext(params.guiPlan);
    const normalizedQuotes = params.quoted === undefined ? undefined : validateQuotedRefs(params.quoted);
    if (params.prompt !== item.text || (params.displayText ?? params.prompt) !== (item.displayText ?? item.text)
      || !sameModel
      || (params.mode !== undefined && params.mode !== turn.mode)
      || (normalizedPlan && !normalizedPlan.ok) || (normalizedQuotes && !normalizedQuotes.ok)
      || !isDeepStrictEqual((normalizedPlan?.ok ? normalizedPlan.context : undefined), parseTurnGuiPlan(turn))
      || !isDeepStrictEqual((normalizedQuotes?.ok ? normalizedQuotes.refs : []), item.quoted ?? [])
      || !isDeepStrictEqual(structuredRequest(params), turn.structured_request ? JSON.parse(turn.structured_request) : {})
      || !isDeepStrictEqual(params.toolPolicy, item.toolPolicy)
      || !isDeepStrictEqual(params.memoryPolicy, item.memoryPolicy)
      || !isDeepStrictEqual(params.classification, item.classification)
      || !isDeepStrictEqual(params.thinkingLevel, item.thinkingLevel)
      || !isDeepStrictEqual(params.budget, item.budget)
      || (params.background === true) !== (item.background === true)
      || digest !== item.inlineRequestDigest
      || !isDeepStrictEqual(suppliedIds, ids.slice(0, ids.length - inlineCount))) {
      throw new RuntimeApiError('turn_request_conflict', 'clientRequestId was already used for a different request', 409);
    }
    return {
      threadId: turn.thread_id,
      turnId: turn.id,
      userMessageItemId: item.id,
      ...(turn.status === 'queued' ? { queued: true } : {}),
      duplicate: true,
    };
  }

  /** #165 S4.1 ②④：FIFO 派发——前轮 run 的订阅/工具/终态已收尾（runTurn 返回）
   * 才领取下一条 queued；取出时再验有权（线程在、附件/引用随解析收敛具名失败）；
   * queued→running 原子领取，turn_started 只在领取成功时发出。 */
  private dispatchNextQueued(): void {
    // The existing credential map contains only this process's accepted work.
    // Wake every eligible thread when a global slot frees; never auto-run a
    // recovered queue just because a different thread completed.
    for (const turnId of this.queuedCookies.keys()) {
      const next = this.store.getTurn(turnId);
      if (!next || next.status !== 'queued') { this.queuedCookies.delete(turnId); continue; }
      const threadId = next.thread_id;
      if (this.dispatching.has(threadId) || [...this.activeRuns].some(id => this.store.getTurn(id)?.thread_id === threadId)) continue;
      if (this.store.pendingTurnsOfThread(threadId)[0]?.id !== next.id) continue;
      this.dispatching.add(threadId);
      try {
        // 取出再验：线程仍在（有权案件/工作区校验——线程被删则该条目具名收敛）
        const queuedThread = this.store.getThread(threadId);
        if (!queuedThread) {
          this.finishTurn(next.id, 'aborted', 'thread deleted while turn was queued');
          continue;
        }
        // P03-W06：文书专属会话拒绝隐式排队——历史残留 queued 条目具名收敛，绝不派发。
        if (queuedThread.scope === 'document') {
          this.finishTurn(next.id, 'aborted', 'document_turn_no_queue');
          continue;
        }
        // SQLite queued→running 原子领取（并发派发恰一次）
        if (!this.store.claimQueuedTurn(next.id)) continue;
        const items = this.store.listItemsOfTurn(next.id);
        const userItem = items.find((i) => i.kind === 'user_message');
        if (!userItem) {
          this.finishTurn(next.id, 'failed', 'queued turn lost its user message');
          continue;
        }
        let structured: StructuredRequest = {};
        if (next.structured_request != null) {
          try {
            structured = structuredRequest(JSON.parse(next.structured_request));
            if (!structured.responseSchema) throw new Error('invalid_response_schema');
          } catch {
            this.finishTurn(next.id, 'failed', 'invalid_response_schema');
            continue;
          }
        }
        this.bus.emit(threadId, 'turn_started', { status: 'running' }, { turnId: next.id });
        const params: StartTurnParams = {
          ...structured,
          prompt: userItem.text ?? '',
          ...(userItem.toolPolicy ? { toolPolicy: userItem.toolPolicy } : {}),
          ...(userItem.memoryPolicy ? { memoryPolicy: userItem.memoryPolicy } : {}),
          ...(userItem.classification ? { classification: userItem.classification } : {}),
          // P01-W05（A0592）：队列重放经持久化 user_item 还原同一关联元数据。
          ...(userItem.requestMetadata ? { requestMetadata: userItem.requestMetadata } : {}),
          ...(userItem.budget ? { budget: userItem.budget } : {}),
          ...(userItem.background === true ? { background: true } : {}),
          ...(userItem.displayText ? { displayText: userItem.displayText } : {}),
          ...(userItem.attachmentIds?.length ? { attachmentIds: userItem.attachmentIds } : {}),
          ...(userItem.quoted?.length ? { quoted: userItem.quoted } : {}),
          ...((userItem as TurnItem & { thinkingLevel?: TurnThinkingLevel }).thinkingLevel ? { thinkingLevel: (userItem as TurnItem & { thinkingLevel?: TurnThinkingLevel }).thinkingLevel } : {}),
          ...(next.model ? { model: next.model } : {}),
          ...(next.mode ? { mode: next.mode } : {}),
          ...(parseTurnGuiPlan(next) ? { guiPlan: parseTurnGuiPlan(next) } : {}),
        };
        const ac = new AbortController();
        this.aborts.set(next.id, ac);
        const creds = this.queuedCookies.get(next.id);
        this.queuedCookies.delete(next.id);
        if (!creds || (creds.identityRequired && (!creds.cookie || !creds.principalId))) {
          this.aborts.delete(next.id);
          this.finishTurn(next.id, 'failed', 'principal_authorization_missing: 身份模式下排队回合缺少原发起授权');
          continue;
        }
        void requestCredentials.run(creds, () => this.runTurn(next, params, ac, userItem.quoted)).finally(() => this.aborts.delete(next.id));
        // runTurn reserves the slot synchronously; continue across threads.
      } finally {
        this.dispatching.delete(threadId);
      }
    }
  }

  private async runTurn(turn: TurnRecord, params: StartTurnParams, ac: AbortController, quoted: QuotedRef[] | undefined): Promise<void> {
    const signal = ac.signal;
    // #165 S4.1 ⑦：本回合占用一路模型流名额（按实际供应商请求/流占用计）
    this.activeRuns.add(turn.id);
    // A9: the reserved plan context reads back from the persisted turn row
    // (single truth - what startTurn validated and stored is what runs)
    const turnGuiPlan = parseTurnGuiPlan(turn);
    let eventCount = 0;
    let lastActivity = Date.now();
    // P1 tool_storm_suppressed: identity of the tool call the event stream was
    // last carrying (item/tool frames carry toolName+callId, flat or on item).
    // When the §11 event-storm breaker trips, the suppression event attributes
    // the cut to that tool - the original emits it from its dispatch-level
    // repeat-loop guard (persistSuppressedToolCall, agent-loop.js:3974-4004);
    // this runtime owns no dispatch layer (the kernel runs tools itself), so
    // the honest mapping is the storm breaker WE own (FIX-19/BH-20). A storm
    // with no tool identity (pure text/delta flood) emits none - the contract
    // requires non-empty toolName+callId (contracts/events.js:134-139) and the
    // renderer drops callId/toolName-less frames anyway (AppShell runtimeStatus
    // FromEvent), so a placeholder identity would be a dead, lying frame.
    let lastToolCtx: { toolName: string; callId: string; itemId?: string } | undefined;
    let guard: 'silence' | 'hardcap' | 'eventstorm' | undefined;
    let guardErr: (Error & { guardrail: NonNullable<typeof guard> }) | undefined;
    const trip = (reason: NonNullable<typeof guard>) => {
      if (guard) return;
      guard = reason;
      // BH-20/FIX-19: record the failure synchronously in the emit-count path -
      // see the race-site note below for why the queued rejection alone loses.
      guardErr = Object.assign(new Error(`turn guardrail: ${reason}`), { guardrail: reason });
      ac.abort(Object.assign(new DOMException(`turn guardrail: ${reason}`, 'AbortError'), {
        reason: reason === 'eventstorm' ? 'eventstorm' : 'guardrail-timeout',
      }));
      void this.delegate.abort(turn);
      tripGuard.rejectWith(guardErr);
    };
    const emit = (kind: any, fields: Record<string, unknown>, itemId?: string) => {
      // BH-03/FIX-03 + BH-07/FIX-07 shared exit: after an interrupt (or a
      // guardrail abort) late delegate frames - finish flushes, completions,
      // usage - are discarded. Pi may still account once for the cancelled model step.
      // content would otherwise keep streaming and replay after reconnect
      // (EventBus.emit persists + fans out in one path, so one guard closes
      // both). Turn terminal events never pass through this wrapper
      // (finishTurn / interruptTurn / guardrail errors emit on the bus
      // directly), so turn_aborted & co. always flow.
      if (signal.aborted) {
        if (kind === 'usage' && fields.accountCancelledModelStep === true) {
          const { accountCancelledModelStep: _internal, ...accounting } = fields;
          return this.bus.emit(turn.thread_id, kind, accounting, { turnId: turn.id });
        }
        return;
      }
      eventCount += 1;
      lastActivity = Date.now();
      // remember the tool identity riding the stream (flat toolName/callId on
      // tool_call_started/finished, or nested on tool item_created/updated)
      const carried = fields as { toolName?: unknown; callId?: unknown; item?: { toolName?: unknown; callId?: unknown; id?: string } };
      const tn = carried.toolName ?? carried.item?.toolName;
      const ci = carried.callId ?? carried.item?.callId;
      if (typeof tn === 'string' && tn && typeof ci === 'string' && ci) {
        lastToolCtx = { toolName: tn, callId: ci, itemId: itemId ?? carried.item?.id };
      }
      if (eventCount > EVENT_CAP) trip('eventstorm');
      // BH-12/FIX-12: item_updated is the contract channel for in-place item
      // mutations - mirror the carried item into the store so the events ledger
      // and the items table stay one truth. Aborted turns never reach here:
      // the guard above already swallowed their late frames (convergence ran,
      // a late frame must not resurrect pre-convergence state).
      if (kind === 'item_updated') {
        const item = (fields as { item?: TurnItem }).item;
        if (item?.id) this.store.updateItem(item.id, item);
      }
      return this.bus.emit(turn.thread_id, kind, fields, { turnId: turn.id, itemId });
    };
    // arrivals after an interrupt/guardrail abort must not resurrect items the
    // discard path just removed (or persist into an aborted turn at all)
    const createItem = (item: TurnItem) => (signal.aborted ? item : this.store.createItem(item));

    // SPEC §11 guardrails: no turn may run forever - a hung kernel previously
    // locked its thread behind 409 turn_in_progress with no self-heal (arch05 §3).
    // Watchdog tick: 5s at the 150s default; an env-override (probe) silence
    // budget scales the tick down proportionally so short budgets actually trip.
    const watchdogTickMs = Math.min(5_000, Math.max(50, Math.round(SILENCE_MS / 10)));
    let waitingForApproval = false;
    const watchdog = setInterval(() => {
      if (waitingForApproval) return;
      // A7: a turn parked on a pending user input waits for a HUMAN - that is
      // not kernel silence (original: the 150s covered model.stream() only;
      // awaitUserInput parked outside it). The hard cap still bounds the wait.
      if (this.userInputGate?.pendingOfTurn(turn.id)) return;
      // A8: a turn whose child agent is still running is the same shape - the
      // kernel sits parked in the delegate_task MCP call while the child turn
      // works; killing the parent would orphan the child mid-flight.
      if (this.delegation?.pendingOfTurn(turn.id)) return;
      if (Date.now() - lastActivity > SILENCE_MS) trip('silence');
    }, watchdogTickMs);
    let budgetRemaining = HARD_CAP_MS;
    let budgetStarted = Date.now();
    let hardcap = setTimeout(() => trip('hardcap'), budgetRemaining);
    const stopWatchingApproval = params.background && this.approvalGate?.watchTurnWait(turn.id, (pending) => {
      waitingForApproval = pending;
      const now = Date.now();
      if (pending) {
        clearTimeout(hardcap);
        budgetRemaining -= now - budgetStarted;
        if (budgetRemaining <= 0) trip('hardcap');
      } else {
        // Human wait includes even a short park between two watchdog ticks.
        lastActivity = now;
        budgetStarted = now;
        hardcap = setTimeout(() => trip('hardcap'), Math.max(0, budgetRemaining));
      }
    });

    // rejecting this promise wins the race when a guardrail trips, so the turn
    // converges promptly even while the delegate promise is still pending
    const tripGuard = (() => {
      let rejectGuard: ((err: Error) => void) | undefined;
      const guardFailure = new Promise<never>((_, reject) => {
        rejectGuard = reject;
      });
      guardFailure.catch(() => {}); // racing a losing rejection would surface as unhandled
      const rejectWith = (err: Error) => {
        rejectGuard?.(err);
      };
      return { guardFailure, rejectWith };
    })();

    try {
      // C4 附件解析 (ROADMAP B6, original agent-loop.js:1903-1914): effective
      // ids = the thread's persisted user_message attachmentIds (inheritance)
      // merged with this turn's reference channel, then scope-checked store
      // reads. A resolution failure (unknown id / scope miss / store down)
      // converges the turn with the named error below - content is never
      // silently dropped (BH-21 red line).
      let attachments: TurnAttachmentsResolution | undefined;
      if (!params.delegated && this.attachments) {
        // #60（RV-13）: the attachment phase converges with the same terminal
        // channels as the delegate race below - a guardrail trip rejects
        // guardFailure, a user interrupt aborts the signal - so a cancelled
        // turn stops waiting here (hard cap no longer bypassed: the turn used
        // to stay 'running' past the cap and delegate.execute was still
        // entered after release). A resolution failure still rejects through
        // to the named BH-21 error path below, unchanged.
        const abortFailure = new Promise<never>((_, reject) => {
          const onAbort = (): void => {
            // trip() aborts ac BEFORE rejecting guardFailure - when a guardrail
            // is the aborter, let guardFailure carry its named rejection (the
            // hard-cap error event), not this plain abort code.
            if (guard) return;
            reject(Object.assign(new Error('turn aborted during attachment resolution'), { code: 'aborted' }));
          };
          if (signal.aborted) onAbort();
          else signal.addEventListener('abort', onAbort, { once: true });
        });
        abortFailure.catch(() => {}); // a losing rejection would surface as unhandled
        const thread = this.store.getThread(turn.thread_id);
        attachments = await Promise.race([
          this.attachments({
            // #165 S4.1 ③：继承只读该轮开始时认可的已提交前缀（终态且先于本
            // 回合的回合内的 user 项）——排在本回合之后的输入/附件在未来回合
            // 才可见（旧整线程遍历会把后入队条目的附件提前取进来）
            attachmentIds: effectiveAttachmentIds(this.committedPrefixItems(turn), params.attachmentIds),
            threadId: turn.thread_id,
            workspace: thread?.workspace,
            model: params.model ?? thread?.model,
          }),
          tripGuard.guardFailure,
          abortFailure,
        ]);
        if (attachments.ids.length === 0) attachments = undefined;
      }
      const delegateInput = {
        threadId: turn.thread_id,
        turnId: turn.id,
        prompt: params.prompt,
        ...(params.responseSchema ? {
          responseSchema: params.responseSchema, allowSchemaFallback: params.allowSchemaFallback,
          reportStructuredOutput: value => {
            if (!signal.aborted && this.store.getTurn(turn.id)?.status === 'running') {
              this.store.updateTurn(turn.id, { structured_result: JSON.stringify(value) });
            }
          },
        } : {}),
        ...(params.delegated ? { delegated: params.delegated } : {}),
        ...(params.budget ? { budget: params.budget } : {}),
        ...(params.toolPolicy ? { toolPolicy: params.toolPolicy } : {}),
        ...(params.memoryPolicy ? { memoryPolicy: params.memoryPolicy } : {}),
        ...(params.classification ? { classification: params.classification } : {}),
        // P01-W05（A0592）：最少通用请求关联数据随 turn 传递（委托只用于
        // request_summary 元数据发布，不进模型提示词、不另存 PII 策略）。
        ...(params.requestMetadata ? { requestMetadata: params.requestMetadata } : {}),
        ...(params.documentContext ? { documentContext: params.documentContext } : {}),
        ...(params.thinkingLevel !== undefined ? { thinkingLevel: params.thinkingLevel } : {}),
        model: params.model ?? this.store.getThread(turn.thread_id)?.model,
        // A9 计划模式: the effective mode (per-turn override, else thread) +
        // the reserved plan context ride the delegate so the kernel prompt
        // carries the plan-mode instruction (original modeInstruction channel)
        mode: params.mode ?? this.store.getThread(turn.thread_id)?.mode,
        ...(turnGuiPlan ? { guiPlan: turnGuiPlan } : {}),
        // #101: the door-validated quote blocks ride to the delegate so the
        // kernel prompt carries them at session assembly (zero new channel).
        ...(quoted ? { quoted } : {}),
        approvalPolicy: this.approvalPolicy,
        workspace: this.store.getThread(turn.thread_id)?.workspace,
        ...(attachments ? { attachments } : {}),
        emit,
        createItem,
        signal,
      } as DelegateTurnInput & { thinkingLevel?: TurnThinkingLevel };
      // P14-W61 (A1035): verify live principal authorization/revocation BEFORE
      // invoking the delegate (0 tool executions and named failure if revoked/disabled/missing).
      const activeCreds = requestCredentials.getStore();
      if (activeCreds?.identityRequired && (!activeCreds.cookie || !activeCreds.principalId)) {
        throw new RuntimeApiError('unauthorized', 'principal_authorization_missing: 缺少有效律师身份，拒绝执行回合', 401);
      }
      if (this.identityVerifier) {
        const verdict = await this.identityVerifier(activeCreds ?? { cookie: '' });
        if (!verdict.ok) {
          throw new RuntimeApiError('unauthorized', verdict.error || 'principal_revoked_or_unauthorized', 401);
        }
        if (activeCreds?.principalId && verdict.principalId && activeCreds.principalId !== verdict.principalId) {
          throw new RuntimeApiError('unauthorized', 'principal_identity_mismatch', 401);
        }
      }
      const run = this.delegate.execute(delegateInput);
      run.catch(() => {}); // the race may already be lost to a guardrail - keep the loser handled
      await Promise.race([run, tripGuard.guardFailure]);
      // BH-20/FIX-19: a delegate that emits past EVENT_CAP in its synchronous
      // segment settles both race entries before Promise.race even attaches
      // handlers - race() then settles with run (array slot 0) and drops the
      // queued guardrail rejection, so the turn would land 'completed'. A
      // guardrail that tripped must win regardless of microtask ordering:
      // consult the synchronously-set flag, don't wait for the rejection.
      if (guardErr) throw guardErr;
      this.finishTurn(turn.id, 'completed');
    } catch (err: any) {
      if (err?.guardrail) {
        const capLabel = HARD_CAP_MS >= 60_000 ? `${Math.round(HARD_CAP_MS / 60_000)}min` : `${HARD_CAP_MS}ms`;
        const message =
          err.guardrail === 'silence'
            ? `event stream silent for over ${Math.round(SILENCE_MS / 1000)}s - turn finalized by guardrail`
            : err.guardrail === 'hardcap'
              ? `turn exceeded its ${capLabel} hard cap (JUSCITE_TURN_HARD_CAP_MS)`
              : `event count exceeded ${EVENT_CAP} - event storm breaker`;
        // P1 tool_storm_suppressed (B2 事件族): the storm breaker used to only
        // cut the flow - now the cut is also an event, attributed to the tool
        // the stream died on (payload per ToolStormSuppressedEvent,
        // contracts/events.js:134-139: toolName/callId/message; renderer shows
        // the suppression card only when callId+toolName are non-empty).
        // Emitted on the bus directly like the error below: the signal is
        // already aborted, the delegate-frame guard must not swallow it.
        if (err.guardrail === 'eventstorm' && lastToolCtx) {
          this.bus.emit(
            turn.thread_id,
            'tool_storm_suppressed',
            {
              toolName: lastToolCtx.toolName,
              callId: lastToolCtx.callId,
              message: `event count exceeded ${EVENT_CAP} - tool storm suppressed while streaming ${lastToolCtx.toolName}`,
            },
            { turnId: turn.id, ...(lastToolCtx.itemId ? { itemId: lastToolCtx.itemId } : {}) },
          );
        }
        const reason = err.guardrail === 'eventstorm' ? 'eventstorm' : 'guardrail-timeout';
        this.bus.emit(turn.thread_id, 'error', { message, guardrail: err.guardrail, reason }, { turnId: turn.id });
        this.finishTurn(turn.id, 'failed', message, { guardrail: err.guardrail, reason });
        return;
      }
      if (signal.aborted || err?.code === 'aborted') {
        this.finishTurn(turn.id, 'aborted');
        return;
      }
      const message = err?.message ?? String(err);
      const item: TurnItem = {
        id: `item_${randomUUID()}`,
        turnId: turn.id,
        threadId: turn.thread_id,
        role: 'system',
        status: 'failed',
        createdAt: new Date().toISOString(),
        kind: 'error',
        message,
      };
      this.store.createItem(item);
      emit('item_created', { item }, item.id);
      this.bus.emit(turn.thread_id, 'error', { message }, { turnId: turn.id });
      this.finishTurn(turn.id, 'failed', message);
    } finally {
      clearInterval(watchdog);
      if (stopWatchingApproval) stopWatchingApproval();
      clearTimeout(hardcap);
      this.approvalGate?.expireTurn(turn.id, signal.aborted ? 'cancelled' : 'expired');
      // #165 S4.1 ④⑦：本回合释放模型流名额；此时委托的订阅/工具/终态已收尾
      // （runTurn 返回 = delegate.execute 已 resolve）——此后才按 FIFO 派发下
      // 一条 queued（「前轮结束且 Pi 上一 run 收尾才发 Pi」的结构性落点）。
      this.activeRuns.delete(turn.id);
      this.dispatchNextQueued();
    }
  }

  /** #165 S4.1 ③：本回合开始时认可的已提交前缀 items——终态（completed/
   * failed/aborted）且先于本回合的回合内全部 items（工具请求与结果、附件
   * 继承、引用同源；queued/running 及后至回合一律排除）。 */
  private committedPrefixItems(turn: TurnRecord): TurnItem[] {
    const out: TurnItem[] = [];
    for (const t of this.store.listTurnsOfThread(turn.thread_id)) {
      if (t.id === turn.id) continue;
      if (t.status === 'queued' || t.status === 'running') continue;
      if (t.created_at > turn.created_at) continue;
      out.push(...this.store.listItemsOfTurn(t.id));
    }
    return out;
  }

  /** Converge open items then emit the terminal event (original semantics). */
  private finishTurn(turnId: string, status: 'completed' | 'failed' | 'aborted', error?: string, details?: Record<string, unknown>): void {
    this.queuedCookies.delete(turnId);
    const turn = this.store.getTurn(turnId);
    if (!turn) return;
    if (turn.status !== 'running' && turn.status !== 'queued') return;
    this.store.updateTurn(turnId, { status, error });
    this.convergeOpenItems(turnId, status);
    this.steerDigests.delete(turnId);
    const kind = status === 'completed' ? 'turn_completed' : status === 'failed' ? 'turn_failed' : 'turn_aborted';
    this.bus.emit(turn.thread_id, kind, { status, text: status === 'completed' ? undefined : error, message: error, ...details }, {
      turnId,
    });
  }

  /**
   * Converge items still pending/running when their turn ends (BH-12/FIX-12;
   * original finalizeOpenItems semantics, turn-service: open items take the
   * turn's terminal status + finishedAt). Store-only - the convergence is not
   * an event, the terminal turn event already carries the outcome.
   */
  private convergeOpenItems(turnId: string, status: 'completed' | 'failed' | 'aborted'): void {
    for (const item of this.store.listItemsOfTurn(turnId)) {
      if (item.status !== 'pending' && item.status !== 'running') continue;
      this.store.updateItem(item.id, { status, finishedAt: new Date().toISOString() });
    }
  }

  /** SPEC §4: abort the kernel turn, emit turn_aborted, optional item discard.
   * #165 S4.1 ⑦：queued（不活跃）也可停止——排队卡直接收敛 aborted，无委托
   * 可停；剩余队列按 FIFO 由派发链继续。running 停止后，中止回合的 runTurn
   * 收尾返回时派发下一条（订阅/工具已收尾）。 */
  interruptTurn(threadId: string, turnId: string, discard = false, reason: InterruptReason = 'user-stop'): void {
    const turn = this.store.getTurn(turnId);
    if (!turn || turn.thread_id !== threadId) throw new RuntimeApiError('not_found', 'turn not found', 404);
    if (turn.status !== 'running' && turn.status !== 'queued') {
      throw new RuntimeApiError('turn_not_running', 'turn is not running', 409);
    }
    const wasQueued = turn.status === 'queued';
    // mark aborted FIRST so the still-running runTurn converging later cannot
    // flip the terminal event to turn_completed (original semantics: interrupt
    // ends the turn with turn_aborted, arch01 §2.4)
    this.store.updateTurn(turnId, { status: 'aborted', error: `interrupt:${reason}` });
    this.approvalGate?.expireTurn(turnId, 'cancelled');
    this.steerDigests.delete(turnId);
    this.queuedCookies.delete(turnId);
    if (discard && !wasQueued) this.discardTurnItems(threadId, turnId);
    // converge open items here: the runTurn-side finishTurn no-ops on this path
    // (turn row already terminal) - the original interruptTurn also finalizes
    // open items with 'aborted' (turn-service finalizeOpenItems)
    this.convergeOpenItems(turnId, 'aborted');
    this.bus.emit(threadId, 'turn_aborted', { status: 'aborted', reason }, { turnId });
    if (wasQueued) {
      // queued 停止：无在途委托；同线程还有别的 queued（无 running 时不会自动
      // 派发）——维持「恢复由用户主动继续」语义，不越权自动启动。
      return;
    }
    this.aborts.get(turnId)?.abort(Object.assign(new DOMException(reason, 'AbortError'), { reason }));
    void this.delegate.abort(turn);
  }

  /** #165 S4.1 ⑤「停止并丢弃」的持久撤销面：丢弃项从 items 表摘除（审计留在
   * events 账本），并按序补发 item_removed 墓碑事件——SSE 从零重放/刷新后的
   * 二次投影以墓碑收口，被丢弃块不再复活；已发生效果与审计仍可核对。 */
  private discardTurnItems(threadId: string, turnId: string): void {
    const keep = this.store.listItemsOfTurn(turnId).find(item => item.kind === 'user_message')?.id ?? `item_${turnId}_user`;
    for (const item of this.store.listItemsOfTurn(turnId)) {
      if (item.id === keep) continue;
      this.bus.emit(threadId, 'item_removed', { itemId: item.id, turnId, discarded: true }, { turnId, itemId: item.id });
    }
    this.store.deleteTurnItemsExcept(turnId, keep);
  }

  /** #165 S4.1 ⑤：/steer 绑定运行中同一回合，适配 Agent.steer()（Pi 安全步
   * 边界纳入）；重复追加（同回合同载荷）幂等回执不再入队；queued/终态回合
   * 具名拒绝。返回接纳回执供路由透传。 */
  async steerTurn(threadId: string, turnId: string, payload: Record<string, unknown>, mode: TurnControlMode = 'steer') {
    const turn = this.store.getTurn(turnId);
    if (!turn || turn.thread_id !== threadId) throw new RuntimeApiError('not_found', 'turn not found', 404);
    if (turn.status !== 'running') throw new RuntimeApiError('turn_not_running', 'turn is not running', 409);
    const digest = createHash('sha256').update(JSON.stringify({ mode, payload })).digest('hex');
    if (mode !== 'clear_queue' && this.steerDigests.get(turnId) === digest) {
      return { ok: true, duplicate: true };
    }
    if (!this.delegate.steer) {
      // Keep the stub's legacy receipt for ordinary steering.
      if (mode !== 'steer') throw new RuntimeApiError('turn_not_running', 'active delegate has no message queue', 409);
      this.steerDigests.set(turnId, digest);
      this.bus.emit(threadId, 'turn_steered', payload, { turnId });
      return { ok: true };
    }
    if (mode !== 'clear_queue') this.steerDigests.set(turnId, digest);
    try {
      const receipt = await this.delegate.steer(turn, payload, mode);
      if (mode === 'clear_queue') {
        this.steerDigests.delete(turnId);
        return { ok: true, cleared: receipt?.cleared ?? 0 };
      }
      this.bus.emit(threadId, 'turn_steered', { ...payload, mode, queued: true }, { turnId });
      return { ok: true, queued: true };
    } catch (error) {
      if (this.steerDigests.get(turnId) === digest) this.steerDigests.delete(turnId);
      throw error;
    }
  }
}

/** P06-W05（A1177）：原生 Decision 分类请求公共边界校验（input 非空字符串 + questions
 * 数组且每项含 name/options/threshold/prompt 基本形状；不校验法律语义；上限 64 题）。 */
function validateTurnClassification(value: unknown): { ok: true; classification: TurnClassification } | { ok: false; error: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: 'classification must be an object' };
  const raw = value as Record<string, unknown>;
  if (typeof raw.input !== 'string' || !raw.input.trim()) return { ok: false, error: 'classification.input must be a non-empty string' };
  if (!Array.isArray(raw.questions)) return { ok: false, error: 'classification.questions must be an array' };
  if (raw.questions.length === 0) return { ok: false, error: 'classification.questions must not be empty' };
  if (raw.questions.length > 64) return { ok: false, error: 'classification.questions must contain at most 64 questions' };
  for (let index = 0; index < raw.questions.length; index += 1) {
    const question = raw.questions[index] as Record<string, unknown> | null;
    if (!question || typeof question !== 'object' || Array.isArray(question)) return { ok: false, error: `classification.questions[${index}] must be an object` };
    if (typeof question.name !== 'string' || !question.name.trim()) return { ok: false, error: `classification.questions[${index}].name must be a non-empty string` };
    if (!Array.isArray(question.options)) return { ok: false, error: `classification.questions[${index}].options must be an array` };
    if (typeof question.threshold !== 'number' || !Number.isFinite(question.threshold) || question.threshold <= 0 || question.threshold > 1) {
      return { ok: false, error: `classification.questions[${index}].threshold must be a number in (0, 1]` };
    }
    if (typeof question.prompt !== 'string' || !question.prompt.trim()) return { ok: false, error: `classification.questions[${index}].prompt must be a non-empty string` };
  }
  return { ok: true, classification: { input: raw.input, questions: raw.questions.slice() } };
}

/** A9: parse the persisted plan context off a turn row (corrupt JSON degrades
 * to absent - the field is optional on the original TurnSchema). */
function parseTurnGuiPlan(turn: TurnRecord): GuiPlanTurnContext | undefined {
  if (!turn.gui_plan) return undefined;
  try {
    const parsed = JSON.parse(turn.gui_plan) as GuiPlanTurnContext;
    return parsed && typeof parsed === 'object' && parsed.planId && parsed.relativePath ? parsed : undefined;
  } catch {
    return undefined;
  }
}
