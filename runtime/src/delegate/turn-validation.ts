/**
 * TurnManager 输入校验、文档回合约束、幂等对账与队列重放参数还原。
 */
import { isDeepStrictEqual } from 'node:util';
import type { Store } from '../store/db.js';
import type {
  GuiPlanTurnContext, ThreadRecord, TurnClassification, TurnItem, TurnRecord, TurnThinkingLevel,
} from '../contract/types.js';
import { RuntimeApiError } from '../contract/types.js';
import { validateGuiPlanContext } from '../shared/gui-plan.js';
import { validateQuotedRefs, type QuotedRef } from '../shared/quoted-ref.js';
import { structuredRequest, type StructuredRequest } from './structured-output.js';
import type { StartTurnOptions, StartTurnParams } from './turn-manager.js';
import { sha256Hex } from '../shared/runtime-utils.js';

export function parseTurnGuiPlan(turn: TurnRecord): GuiPlanTurnContext | undefined {
  if (!turn.gui_plan) return undefined;
  try {
    const parsed = JSON.parse(turn.gui_plan) as GuiPlanTurnContext;
    return parsed && typeof parsed === 'object' && parsed.planId && parsed.relativePath ? parsed : undefined;
  } catch { return undefined; }
}

export function validateTurnClassification(value: unknown): { ok: true; classification: TurnClassification } | { ok: false; error: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: 'classification must be an object' };
  const raw = value as Record<string, unknown>;
  if (typeof raw.input !== 'string' || !raw.input.trim()) return { ok: false, error: 'classification.input must be a non-empty string' };
  if (!Array.isArray(raw.questions)) return { ok: false, error: 'classification.questions must be an array' };
  if (!raw.questions.length) return { ok: false, error: 'classification.questions must not be empty' };
  if (raw.questions.length > 64) return { ok: false, error: 'classification.questions must contain at most 64 questions' };
  for (let i = 0; i < raw.questions.length; i++) {
    const q = raw.questions[i] as Record<string, unknown> | null;
    if (!q || typeof q !== 'object' || Array.isArray(q)) return { ok: false, error: `classification.questions[${i}] must be an object` };
    if (typeof q.name !== 'string' || !q.name.trim()) return { ok: false, error: `classification.questions[${i}].name must be a non-empty string` };
    if (!Array.isArray(q.options)) return { ok: false, error: `classification.questions[${i}].options must be an array` };
    if (typeof q.threshold !== 'number' || !Number.isFinite(q.threshold) || q.threshold <= 0 || q.threshold > 1) return { ok: false, error: `classification.questions[${i}].threshold must be a number in (0, 1]` };
    if (typeof q.prompt !== 'string' || !q.prompt.trim()) return { ok: false, error: `classification.questions[${i}].prompt must be a non-empty string` };
  }
  return { ok: true, classification: { input: raw.input, questions: raw.questions.slice() } };
}

export function normalizeDocumentScopeParams(thread: ThreadRecord, params: StartTurnParams, options: StartTurnOptions): StartTurnParams {
  if (options.queue === true) throw new RuntimeApiError('conflict', 'document_turn_no_queue: 文书专属会话拒绝隐式排队', 409);
  if (params.background === true || params.guiPlan !== undefined || params.delegated !== undefined
    || params.quoted?.length || params.attachmentIds?.length || params.attachments?.length) {
    throw new RuntimeApiError('policy_blocked', 'document_turn_restricted', 403);
  }
  const allow = params.toolPolicy !== undefined && params.toolPolicy !== 'none' ? (params.toolPolicy as { allow?: unknown })?.allow : undefined;
  const subset = params.documentContext !== undefined && Array.isArray(allow) && allow.length > 0 && allow.every((n) => n === 'docx_read' || n === 'docx_edit');
  if (params.toolPolicy !== undefined && params.toolPolicy !== 'none' && !subset) throw new RuntimeApiError('validation_error', 'document_turn_tools_forbidden', 400);
  if (params.memoryPolicy !== undefined && params.memoryPolicy !== 'none') throw new RuntimeApiError('validation_error', 'document_turn_memory_forbidden', 400);
  if (params.mode !== undefined && params.mode !== 'agent') throw new RuntimeApiError('validation_error', 'document_turn_mode_restricted', 400);
  const snap = params.documentContext;
  if (snap !== undefined) {
    if (!snap || typeof snap !== 'object' || typeof snap.documentId !== 'string' || !snap.documentId.trim() || !Number.isSafeInteger(snap.revision) || snap.revision < 1 || typeof snap.text !== 'string') {
      throw new RuntimeApiError('validation_error', 'invalid_document_context', 400);
    }
    if (snap.frozenReferences !== undefined) {
      if (!Array.isArray(snap.frozenReferences) || snap.frozenReferences.length > 8) throw new RuntimeApiError('validation_error', 'invalid_document_context_frozen_references', 400);
      let total = 0;
      for (const ref of snap.frozenReferences) {
        if (!ref || typeof ref !== 'object' || typeof ref.text !== 'string' || !ref.text || !Number.isSafeInteger(ref.start) || !Number.isSafeInteger(ref.end)
          || ref.start < 0 || ref.end <= ref.start || (ref.anchorId !== undefined && (typeof ref.anchorId !== 'string' || !ref.anchorId.trim()))) {
          throw new RuntimeApiError('validation_error', 'invalid_frozen_reference', 400);
        }
        total += ref.text.length;
      }
      if (total > 200000) throw new RuntimeApiError('validation_error', 'invalid_document_context_frozen_references', 400);
    }
    if (thread.document_id && snap.documentId !== thread.document_id) throw new RuntimeApiError('forbidden', 'document_thread_binding_mismatch', 403);
  }
  return { ...params, toolPolicy: subset ? { allow: [...(allow as string[])] } : 'none', memoryPolicy: 'none', mode: 'agent' };
}

export function validateStartTurnInputs(
  store: Store, thread: ThreadRecord, rawParams: StartTurnParams, options: StartTurnOptions,
): { params: StartTurnParams; guiPlan?: GuiPlanTurnContext; quoted?: QuotedRef[]; structured: StructuredRequest } {
  let params = thread.scope === 'document' ? normalizeDocumentScopeParams(thread, rawParams, options) : rawParams;
  if (!params.prompt || typeof params.prompt !== 'string') throw new RuntimeApiError('validation_error', 'prompt is required', 400);
  if (params.mode !== undefined && params.mode !== 'agent' && params.mode !== 'plan') throw new RuntimeApiError('validation_error', `unsupported turn mode: ${String(params.mode)}`, 400);
  if (params.toolPolicy !== undefined && params.toolPolicy !== 'none') {
    const allow = (params.toolPolicy as { allow?: unknown })?.allow;
    if (!Array.isArray(allow) || !allow.length || !allow.every((id) => typeof id === 'string' && id.trim() !== '' && !/\s/.test(id))) {
      throw new RuntimeApiError('validation_error', 'unsupported toolPolicy', 400);
    }
  }
  if (params.memoryPolicy !== undefined && params.memoryPolicy !== 'none') throw new RuntimeApiError('validation_error', 'unsupported memoryPolicy', 400);
  if (params.thinkingLevel !== undefined && !['off', 'low', 'high', 'max'].includes(params.thinkingLevel)) throw new RuntimeApiError('validation_error', 'unsupported thinkingLevel', 400);
  if (params.classification !== undefined) {
    const v = validateTurnClassification(params.classification);
    if (!v.ok) throw new RuntimeApiError('validation_error', `classification_invalid: ${v.error}`, 400);
    params = { ...params, classification: v.classification };
  }
  if (params.requestMetadata !== undefined) {
    const m = params.requestMetadata;
    if (!m || typeof m !== 'object' || Array.isArray(m) || typeof m.correlationId !== 'string' || !m.correlationId.trim() || typeof m.ownerRef !== 'string' || !m.ownerRef.trim()) {
      throw new RuntimeApiError('validation_error', 'requestMetadata needs non-empty string correlationId and ownerRef', 400);
    }
    params = { ...params, requestMetadata: { correlationId: m.correlationId.trim(), ownerRef: m.ownerRef.trim() } };
  }
  if (params.background !== undefined && typeof params.background !== 'boolean') throw new RuntimeApiError('validation_error', 'background must be a boolean', 400);
  if (params.budget !== undefined && (!params.budget || typeof params.budget !== 'object' || Array.isArray(params.budget)
    || !Object.entries(params.budget).every(([k, v]) => ['maxModelSteps', 'maxReasoningTokens', 'maxSameArguments', 'maxToolCalls'].includes(k) && Number.isSafeInteger(v) && (v as number) > 0))) {
    throw new RuntimeApiError('validation_error', 'budget fields must be positive safe integers', 400);
  }
  if (params.toolPolicy === 'none' && ((params.mode ?? thread.mode) === 'plan' || params.guiPlan)) {
    throw new RuntimeApiError('validation_error', 'toolPolicy none requires an agent turn without a plan context', 400);
  }
  let guiPlan: GuiPlanTurnContext | undefined;
  if (params.guiPlan !== undefined) {
    const v = validateGuiPlanContext(params.guiPlan);
    if (!v.ok) throw new RuntimeApiError('validation_error', `invalid guiPlan: ${v.issues.join('; ')}`, 400);
    guiPlan = v.context;
  }
  let quoted: QuotedRef[] | undefined;
  if (params.quoted !== undefined) {
    const v = validateQuotedRefs(params.quoted);
    if (!v.ok) throw new RuntimeApiError('validation_error', `invalid quoted: ${v.issues.join('; ')}`, 400);
    quoted = v.refs.length ? v.refs : undefined;
  }
  if (thread.case_id && quoted?.length) {
    for (const ref of quoted) {
      const source = store.getThread(ref.sourceThread);
      if (source?.case_id && source.case_id !== thread.case_id) {
        throw new RuntimeApiError('validation_error', `quoted source thread ${ref.sourceThread} belongs to case ${source.case_id}, thread is bound to case ${thread.case_id} (cross-case context requires a new conversation)`, 400);
      }
    }
  }
  const structured = structuredRequest(params);
  if (structured.responseSchema) params = { ...params, ...structured };
  return { params, guiPlan, quoted, structured };
}

export function assertExistingTurnMatches(
  turn: TurnRecord, item: TurnItem & { inlineRequestDigest?: string; acceptedModelSelection?: string | null; thinkingLevel?: TurnThinkingLevel },
  params: StartTurnParams, options: StartTurnOptions,
): void {
  const inlineCount = options.inlineAttachments?.length ?? 0;
  const digest = inlineCount ? sha256Hex(JSON.stringify(options.inlineAttachments)) : undefined;
  const ids = item.attachmentIds ?? [], suppliedIds = params.attachmentIds ?? [];
  const sameModel = options.publicModelSelection === undefined
    ? (params.model ?? null) === (turn.model ?? null)
    : options.publicModelSelection === (item.acceptedModelSelection !== undefined ? item.acceptedModelSelection : turn.model ?? null);
  const normalizedPlan = params.guiPlan === undefined ? undefined : validateGuiPlanContext(params.guiPlan);
  const normalizedQuotes = params.quoted === undefined ? undefined : validateQuotedRefs(params.quoted);
  if (params.prompt !== item.text || (params.displayText ?? params.prompt) !== (item.displayText ?? item.text)
    || !sameModel || (params.mode !== undefined && params.mode !== turn.mode)
    || (normalizedPlan && !normalizedPlan.ok) || (normalizedQuotes && !normalizedQuotes.ok)
    || !isDeepStrictEqual(normalizedPlan?.ok ? normalizedPlan.context : undefined, parseTurnGuiPlan(turn))
    || !isDeepStrictEqual(normalizedQuotes?.ok ? normalizedQuotes.refs : [], item.quoted ?? [])
    || !isDeepStrictEqual(structuredRequest(params), turn.structured_request ? JSON.parse(turn.structured_request) : {})
    || !isDeepStrictEqual(params.toolPolicy, item.toolPolicy) || !isDeepStrictEqual(params.memoryPolicy, item.memoryPolicy)
    || !isDeepStrictEqual(params.classification, item.classification) || !isDeepStrictEqual(params.thinkingLevel, item.thinkingLevel)
    || !isDeepStrictEqual(params.budget, item.budget) || (params.background === true) !== (item.background === true)
    || digest !== item.inlineRequestDigest || !isDeepStrictEqual(suppliedIds, ids.slice(0, ids.length - inlineCount))) {
    throw new RuntimeApiError('turn_request_conflict', 'clientRequestId was already used for a different request', 409);
  }
}

export function buildQueuedTurnParams(next: TurnRecord, userItem: TurnItem, structured: StructuredRequest): StartTurnParams {
  const thinkingLevel = (userItem as TurnItem & { thinkingLevel?: TurnThinkingLevel }).thinkingLevel;
  const guiPlan = parseTurnGuiPlan(next);
  return {
    ...structured, prompt: userItem.text ?? '',
    ...(userItem.toolPolicy ? { toolPolicy: userItem.toolPolicy } : {}),
    ...(userItem.memoryPolicy ? { memoryPolicy: userItem.memoryPolicy } : {}),
    ...(userItem.classification ? { classification: userItem.classification } : {}),
    ...(userItem.requestMetadata ? { requestMetadata: userItem.requestMetadata } : {}),
    ...(userItem.budget ? { budget: userItem.budget } : {}),
    ...(userItem.background === true ? { background: true } : {}),
    ...(userItem.displayText ? { displayText: userItem.displayText } : {}),
    ...(userItem.attachmentIds?.length ? { attachmentIds: userItem.attachmentIds } : {}),
    ...(userItem.quoted?.length ? { quoted: userItem.quoted } : {}),
    ...(thinkingLevel ? { thinkingLevel } : {}),
    ...(next.model ? { model: next.model } : {}),
    ...(next.mode ? { mode: next.mode } : {}),
    ...(guiPlan ? { guiPlan } : {}),
  };
}
