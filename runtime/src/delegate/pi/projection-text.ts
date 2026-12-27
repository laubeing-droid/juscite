/**
 * Pi 历史投影、工具图片恢复、压缩摘要、直连 completeText 与原生 Decision 分类通道。
 */
import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { AssistantMessage, ClassifierApi, ClassifierModel, ToolResultMessage } from '@earendil-works/pi-ai';
import { postClassifierRequest } from '@earendil-works/pi-ai/api/classifier-shared';
import { detectImage, type FileAttachmentStore } from '../../attachments/attachment-store.js';
import { modelImageInput } from '../../attachments/attachment-turn.js';
import type { TurnItem } from '../../contract/types.js';
import type { ModelCatalog } from '../../server/model-face.js';
import { itemText } from '../../server/thread-ops.js';
import type { Store } from '../../store/db.js';
import { errorMessage, isoNow, sha256Hex } from '../../shared/runtime-utils.js';
import { structuredRequest, type StructuredOutput, type StructuredRequest } from '../structured-output.js';
import type { DelegateTurnInput } from '../types.js';
import type { PiModelsBundle, PiOutboundGate } from './models.js';
import { PIPELINE_STAGE_LABELS, piApiForEndpointFormat, type DecisionProfile, type PiModelSettings } from './settings-prompts.js';

export function committedThreadItemsOf(store: Store | undefined, threadId: string, excludeTurnId?: string): TurnItem[] {
  if (!store) return [];
  return store.listTurnsOfThread(threadId)
    .filter((t) => t.status !== 'queued' && t.status !== 'running' && t.id !== excludeTurnId)
    .flatMap((t) => store.listItemsOfTurn(t.id));
}

function makeAssistantShell(api: AssistantMessage['api'], provider: string, model: string, content: AssistantMessage['content']): AgentMessage {
  return {
    role: 'assistant', content, api, provider, model, stopReason: 'stop', timestamp: Date.now(),
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  } as AssistantMessage as AgentMessage;
}

const tsOf = (iso: string | undefined): number => { const n = iso ? Date.parse(iso) : NaN; return Number.isFinite(n) ? n : Date.now(); };

function projectToolCallPair(item: TurnItem, items: TurnItem[], emitted: Set<string>, mkAsst: (c: AssistantMessage['content']) => AgentMessage, out: AgentMessage[]): void {
  const result = items.find((r) => r.kind === 'tool_result' && r.callId === item.callId && !emitted.has(r.id));
  if (!result) return;
  emitted.add(result.id);
  const callId = item.callId ?? `call_${item.id}`, toolName = item.toolName ?? 'tool';
  out.push(mkAsst([{ type: 'toolCall', id: callId, name: toolName, arguments: (item.arguments ?? {}) as import('@earendil-works/pi-ai').JsonObject }]));
  const img = result.output as { text?: string; imageAttachmentIds?: string[] } | undefined;
  const hasImages = Array.isArray(img?.imageAttachmentIds) && typeof img.text === 'string';
  const outputText = hasImages ? img.text! : typeof result.output === 'string' ? result.output : JSON.stringify(result.output ?? '');
  const toolResult: ToolResultMessage = {
    role: 'toolResult', toolCallId: callId, toolName, content: [{ type: 'text', text: outputText }],
    ...(hasImages ? { details: img } : {}), isError: result.isError === true, timestamp: tsOf(result.createdAt),
  };
  out.push(toolResult as AgentMessage);
}

export function projectThreadMessagesImpl(
  store: Store | undefined, settings: PiModelSettings | undefined, providerId: string,
  systemGuidance: string[] | undefined, threadId: string, excludeTurnId?: string,
): AgentMessage[] {
  const guidance = [...(systemGuidance ?? []), 'Use tools within the turn budget. Combine independent reads where possible. Reuse a full document read while its revision stays unchanged. Describe what remains when work is incomplete.'];
  const systemMessages: AgentMessage[] = [{ role: 'system', content: guidance.join('\n'), timestamp: 0 }];
  if (!store) return systemMessages;
  const api = piApiForEndpointFormat(settings?.endpointFormat ?? 'chat_completions'), modelId = settings?.model ?? 'unknown';
  const items = committedThreadItemsOf(store, threadId, excludeTurnId);
  let lastCompIdx = -1;
  for (let i = items.length - 1; i >= 0; i--) if (items[i]!.kind === 'compaction') { lastCompIdx = i; break; }
  const covered = new Set<string>(lastCompIdx >= 0 ? (((items[lastCompIdx] as unknown as Record<string, unknown>).sourceItemIds as string[] | undefined) ?? []) : []);
  const out: AgentMessage[] = [], emitted = new Set<string>();
  const mkAsst = (c: AssistantMessage['content']) => makeAssistantShell(api, providerId, modelId, c);
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (item.kind === 'compaction') {
      if (i === lastCompIdx) out.unshift({ role: 'user', content: `[上下文压缩摘要 source=${(item as unknown as Record<string, unknown>).summarySource ?? 'unknown'}]\n${item.summary ?? ''}`, timestamp: tsOf(item.createdAt) } as AgentMessage);
      continue;
    }
    if (covered.has(item.id)) continue;
    if (item.kind === 'user_message') {
      const note = item.attachmentIds?.length ? `\n[附件引用: ${item.attachmentIds.join(', ')}]` : '';
      out.push({ role: 'user', content: `${item.text ?? ''}${note}`, timestamp: tsOf(item.createdAt) } as AgentMessage);
    } else if (item.kind === 'assistant_text') out.push(mkAsst([{ type: 'text', text: item.text ?? '' }]));
    else if (item.kind === 'tool_call') projectToolCallPair(item, items, emitted, mkAsst, out);
  }
  return [...systemMessages, ...out];
}

export async function restoreToolImagesImpl(store: FileAttachmentStore | undefined, messages: AgentMessage[], threadId: string, modelId: string): Promise<void> {
  for (const message of messages) {
    if (message.role !== 'toolResult') continue;
    const details = message.details as { text?: string; imageAttachmentIds?: string[] } | undefined;
    if (!details?.imageAttachmentIds?.length || typeof details.text !== 'string') continue;
    message.content = details.text ? [{ type: 'text', text: details.text }] : [];
    for (const id of details.imageAttachmentIds) {
      if (!store || !modelImageInput(modelId)) { message.content.push({ type: 'text', text: store ? '[model_image_input_unavailable]' : '[attachments_disabled]' }); continue; }
      try {
        const file = await store.resolveContent(id, { threadId });
        if (!file.threadIds.includes(threadId) || file.data.length > store.config.maxImageBytes || detectImage(file.data)?.mimeType !== file.mimeType || sha256Hex(file.data) !== file.hash) throw new Error();
        message.content.push({ type: 'image', mimeType: file.mimeType, data: file.data.toString('base64') });
      } catch { message.content.push({ type: 'text', text: '[tool_image_unavailable]' }); }
    }
  }
}

export async function summarizeItemsImpl(bundle: PiModelsBundle | undefined, settings: PiModelSettings, catalog: ModelCatalog, head: TurnItem[], signal?: AbortSignal) {
  if (!bundle) throw new Error('compaction summarizer requires a configured Pi provider (model not configured)');
  signal?.throwIfAborted();
  const models = await bundle.ensureModels();
  signal?.throwIfAborted();
  const { normalizeContext } = await import('@earendil-works/pi-ai');
  signal?.throwIfAborted();
  const primary = catalog.entries.includes(settings.model) ? settings.model : catalog.primary;
  const model = models.getModel(bundle.providerId, primary) ?? models.getModels(bundle.providerId)[0]!;
  const transcript = head.map((item, i) => `[${i + 1}] (${item.kind}) ${itemText(item).slice(0, 4_000)}`).join('\n');
  const instruction = '你是会话压缩助手。把以下已提交会话前缀压成一份供后续模型请求使用的摘要（简体中文）：\n- 保留硬性用户约束、未完成待办、已有证据及其可回查定位（条目编号）。\n- 不新增事实、不推测；对话与工作按时间顺序归纳；保留关键数字/案号/文件名。\n- 只输出摘要正文，不要寒暄。';
  const stream = await bundle.streamFn(model, normalizeContext({ messages: [{ role: 'user', content: `${instruction}\n\n<transcript>\n${transcript}\n</transcript>`, timestamp: Date.now() }] }), { signal });
  const final = await stream.result();
  if (final.stopReason === 'aborted') throw new Error('compaction summary aborted');
  if (final.stopReason === 'error') throw new Error(final.errorMessage || 'compaction summary request failed (stopReason=error)');
  const text = final.content.filter((c): c is { type: 'text'; text: string } => c.type === 'text').map((c) => c.text).join('\n').trim();
  return { summary: text, usage: { input: final.usage.input, output: final.usage.output } };
}

function assertCompleteTextFinish(final: AssistantMessage, hasSchema: boolean, isOauth: boolean): string {
  const extracted = final.content.filter((c): c is { type: 'text'; text: string } => c.type === 'text').map((c) => c.text).join('\n').trim();
  if (final.stopReason === 'aborted') throw new Error('model_text_aborted');
  if (final.stopReason !== 'stop') {
    const reasons: Record<string, string> = { length: 'model_text_length', toolUse: 'model_text_tool_use', pending: 'model_text_pending', deferred: 'model_text_deferred' };
    if (reasons[final.stopReason]) throw new Error(reasons[final.stopReason]);
    if (hasSchema && final.errorMessage) throw Object.assign(new Error(final.errorMessage), { code: final.errorMessage });
    throw new Error(!isOauth && final.errorMessage ? `model_text_error: ${final.errorMessage}` : 'model_text_error');
  }
  if (!extracted) throw new Error('model_text_empty');
  return extracted;
}

export async function completeTextImpl(
  bundle: PiModelsBundle | undefined, settings: PiModelSettings | undefined, catalog: ModelCatalog,
  input: StructuredRequest & { messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>; model: string; temperature?: number; maxTokens?: number; timeoutMs?: number; signal?: AbortSignal },
) {
  const spec = structuredRequest(input);
  let structuredOutput: StructuredOutput | undefined;
  if (!bundle) throw new Error('model_unavailable');
  const startedAt = Date.now();
  input.signal?.throwIfAborted();
  const models = await bundle.ensureModels();
  input.signal?.throwIfAborted();
  const oauth = /^oauth:(openai-codex|github-copilot):(.+)$/.exec(input.model);
  if (!oauth && !catalog.entries.includes(input.model)) throw new Error('model_unavailable');
  const model = oauth ? (await models.getAvailable(oauth[1]!)).find((m) => m.id === oauth[2]) : models.getModel(bundle.providerId, input.model);
  if (!model) throw new Error('model_unavailable');
  const { normalizeContext } = await import('@earendil-works/pi-ai');
  input.signal?.throwIfAborted();
  const systemItems = input.messages.filter((m) => m.role === 'system').map((m) => m.content);
  const api = piApiForEndpointFormat(settings?.endpointFormat ?? 'chat_completions');
  const messages = input.messages.filter((m) => m.role !== 'system').map((m): AgentMessage =>
    m.role === 'user' ? ({ role: 'user', content: m.content, timestamp: Date.now() } as AgentMessage) : makeAssistantShell(api, bundle.providerId, input.model, [{ type: 'text', text: m.content }]),
  );
  let timeoutTimer: ReturnType<typeof setTimeout> | null = null, composed = input.signal;
  if (input.timeoutMs !== undefined && Number.isFinite(input.timeoutMs) && input.timeoutMs > 0) {
    const tc = new AbortController();
    timeoutTimer = setTimeout(() => tc.abort(new Error('model_text_timeout')), input.timeoutMs);
    composed = input.signal ? AbortSignal.any([input.signal, tc.signal]) : tc.signal;
  }
  try {
    const stream = await bundle.streamFn(model, normalizeContext({ ...(systemItems.length ? { systemPrompt: systemItems.join('\n') } : {}), messages }), {
      signal: composed, ...spec,
      ...(spec.responseSchema ? { disableNativeSearch: true, reportStructuredOutput: (v: StructuredOutput) => { structuredOutput = v; } } : {}),
      ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
      ...(input.maxTokens !== undefined ? { maxTokens: input.maxTokens } : {}),
    });
    const final = await stream.result();
    const text = assertCompleteTextFinish(final, Boolean(spec.responseSchema), Boolean(oauth));
    const transportRetries = (final as AssistantMessage & { transportRetries?: number }).transportRetries;
    return {
      text, model: input.model, durationMs: Date.now() - startedAt,
      usage: { promptTokens: final.usage.input, completionTokens: final.usage.output, totalTokens: final.usage.totalTokens || final.usage.input + final.usage.output, costUsd: final.usage.cost?.total },
      ...(structuredOutput ? { structuredOutput } : {}), ...(typeof transportRetries === 'number' ? { transportRetries } : {}),
    };
  } finally { if (timeoutTimer !== null) clearTimeout(timeoutTimer); }
}

function decisionWireQuestion(raw: unknown, index: number): Record<string, unknown> {
  const q = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const name = typeof q.name === 'string' && q.name.trim() ? q.name.trim() : `Q${index}`;
  const kindRaw = String(q.kind ?? q.type ?? 'predicate').toLowerCase();
  const kind = kindRaw === 'choice' ? 'choice' : kindRaw === 'score' ? 'score' : 'predicate';
  const instructions = String(q.instructions ?? q.prompt ?? ''), options = Array.isArray(q.options) ? q.options as Array<Record<string, unknown>> : [];
  if (kind === 'predicate') return { type: 'predicate', name, instructions };
  if (kind === 'choice') {
    const choices = Array.isArray(q.choices) ? q.choices as Array<{ value?: unknown; description?: unknown }> : options.map((o) => ({ value: String(o?.value ?? o?.label ?? ''), ...(typeof o?.description === 'string' && o.description ? { description: o.description } : {}) }));
    return { type: 'choice', name, instructions, choices: choices.map((c) => ({ value: String(c?.value ?? ''), ...(typeof c?.description === 'string' && c.description ? { description: c.description } : {}) })) };
  }
  const levels: Array<{ label?: unknown; description?: unknown }> = Array.isArray(q.levels) ? q.levels as Array<{ label?: unknown; description?: unknown }> : options.map((o) => ({ label: String(o?.label ?? o?.value ?? '') }));
  return { type: 'score', name, instructions, levels: levels.map((l) => ({ label: String(l?.label ?? ''), ...(typeof l?.description === 'string' && l.description ? { description: l.description } : {}) })) };
}

export async function executeClassificationImpl(
  input: DelegateTurnInput, profile: DecisionProfile | undefined, outboundGate: PiOutboundGate | undefined, decisionFetch?: typeof fetch,
): Promise<void> {
  if (!profile) throw Object.assign(new Error('decision_unconfigured: 未配置 Decision 兼容服务/模型（原生判定不可用；普通抽取与手工填格完全不受影响）'), { code: 'decision_unconfigured' });
  if ((profile.api ?? 'openai-decisions').trim() !== 'openai-decisions') throw Object.assign(new Error(`decision_unsupported: 不支持的 Decision 服务协议 ${String(profile.api)}`), { code: 'decision_unsupported' });
  if (input.signal.aborted) return;
  input.emit('pipeline_stage', { stage: 'setup', label: PIPELINE_STAGE_LABELS.setup });
  input.emit('pipeline_stage', { stage: 'pre_send', label: PIPELINE_STAGE_LABELS.pre_send });
  const c = input.classification!, url = new URL('decisions', `${profile.baseUrl.replace(/\/+$/u, '')}/`);
  const model = { id: profile.model, name: profile.model, api: 'openai-decisions', provider: 'juscite-decision', baseUrl: profile.baseUrl, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 200_000, type: 'classifier' as const } as unknown as ClassifierModel<ClassifierApi>;
  const fetchImpl: typeof fetch = decisionFetch ?? ((urlIn, init) => {
    try {
      const href = typeof urlIn === 'string' ? urlIn : urlIn instanceof URL ? urlIn.href : String((urlIn as { url?: string })?.url ?? urlIn);
      if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(new URL(href).hostname)) outboundGate?.(`decision:${profile.model}`);
    } catch {}
    return globalThis.fetch(urlIn, init);
  });
  let raw: unknown;
  try {
    raw = await postClassifierRequest('Juscite Decision', url, model, { model: profile.model, input: c.input, questions: c.questions.map(decisionWireQuestion) }, { apiKey: profile.apiKey, signal: input.signal, fetch: fetchImpl }, [404, 405, 501]);
  } catch (err) {
    if (input.signal.aborted) throw Object.assign(new Error('aborted'), { code: 'aborted' });
    const status = Number((err as any)?.status ?? (err as any)?.statusCode ?? 0), msg = errorMessage(err);
    const code = [400, 404, 405, 422, 501].includes(status) || /Unsupported classifier API|unsupported|not supported/i.test(msg) ? 'decision_unsupported' : 'decision_failed';
    throw Object.assign(new Error(`${code}: ${msg.slice(0, 240)}`), { code, status });
  }
  const rawRec = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : { value: raw };
  const usage = rawRec.usage && typeof rawRec.usage === 'object' ? rawRec.usage as Record<string, unknown> : null;
  const usageCost = usage?.cost && typeof usage.cost === 'object' ? usage.cost as Record<string, unknown> : null;
  const costKnown = Boolean(usage && (usage.costUsd !== undefined || usage.cost !== undefined || usageCost?.total !== undefined));
  input.emit('pipeline_stage', { stage: 'post_send', label: PIPELINE_STAGE_LABELS.post_send });
  input.emit('pipeline_stage', { stage: 'response_received', label: PIPELINE_STAGE_LABELS.response_received, details: { stopReason: 'stop', toolCallCount: 0 } });
  const now = isoNow();
  const item: TurnItem = { id: `item_${input.turnId}_text`, turnId: input.turnId, threadId: input.threadId, role: 'assistant', status: 'completed', createdAt: now, finishedAt: now, kind: 'assistant_text', text: JSON.stringify({ transport: 'native', model: profile.model, answers: rawRec.answers ?? null, raw: rawRec, usage, costKnown }) };
  input.emit('item_completed', { item }, item.id);
  input.createItem(item);
  const promptTokens = Number(usage?.input ?? usage?.promptTokens ?? 0) || 0, completionTokens = Number(usage?.output ?? usage?.completionTokens ?? 0) || 0;
  const totalTokens = Number(usage?.totalTokens ?? (promptTokens + completionTokens)) || (promptTokens + completionTokens);
  const costUsd = Number(usage?.costUsd ?? usageCost?.total ?? 0) || 0;
  input.emit('usage', {
    model: profile.model,
    usage: { promptTokens, completionTokens, reasoningTokens: 0, totalTokens, cachedTokens: 0, cacheHitTokens: 0, cacheMissTokens: 0, cacheHitRate: null, turns: 1, costUsd },
    tokens: { input: promptTokens, output: completionTokens, reasoning: 0, cache: { read: 0, write: 0 } },
    cost: costUsd,
  });
}
