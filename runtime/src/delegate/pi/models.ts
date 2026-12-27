/**
 * Pi provider 注册、出站过闸流包装与加密推理 payload 补丁。
 */
import type { StreamFn } from '@earendil-works/pi-agent-core';
import type {
  Api, AssistantMessage, AssistantMessageEventStream, AuthResult, CredentialStore, Model,
  MutableModels, SimpleStreamOptions, TranscriptContext,
} from '@earendil-works/pi-ai';
import type { ModelCatalog } from '../../server/model-face.js';
import { createModelAdmission, type ModelAdmissionObserver } from '../model-admission.js';
import { createProviderNativeSearch, PROVIDER_MAX_SEARCHES, type NativeTurnToolEvent } from '../provider-native-search.js';
import { structuredStream, type StructuredCall } from '../structured-output.js';
import { errorMessage } from '../../shared/runtime-utils.js';
import { nativeSearchKindFor, normalizeEndpointFormat, piApiForEndpointFormat, piCatalogModels, thinkingModelFields, type PiEndpointFormat, type PiModelSettings } from './settings-prompts.js';

export type PiNativeSearchSink = (frame: NativeTurnToolEvent) => void;
export type PiOutboundGate = (domain: string) => void;
export type ModelUsageMessage = Pick<AssistantMessage, 'responseModel' | 'provider' | 'model' | 'stopReason' | 'usage'>;

export interface PiModelsBundle {
  catalogModels: readonly Model<Api>[];
  ensureModels(): Promise<MutableModels>;
  streamFn: (model: Model<Api>, context: TranscriptContext, options?: SimpleStreamOptions & StructuredCall & { admissionObserver?: ModelAdmissionObserver }) => ReturnType<StreamFn>;
  providerId: string;
  setOutboundGate(gate: PiOutboundGate | undefined): void;
  setNativeSearchSink(sink: PiNativeSearchSink | undefined): void;
}

async function loadApiImpl(format: PiEndpointFormat) {
  if (format === 'responses') return (await import('@earendil-works/pi-ai/api/openai-responses.lazy')).openAIResponsesApi();
  if (format === 'messages') return (await import('@earendil-works/pi-ai/api/anthropic-messages.lazy')).anthropicMessagesApi();
  if (format === 'google') return (await import('@earendil-works/pi-ai/api/google-generative-ai.lazy')).googleGenerativeAIApi();
  return (await import('@earendil-works/pi-ai/api/openai-completions.lazy')).openAICompletionsApi();
}

function isLoopbackEndpoint(value: string): boolean {
  const url = new URL(value);
  return ['http:', 'https:'].includes(url.protocol) && ['127.0.0.1', '[::1]'].includes(url.hostname);
}

function makeGatedStream(
  createStream: () => AssistantMessageEventStream,
  getOutboundGate: () => PiOutboundGate | undefined,
  onDefer429: (model: Model<Api>, retryAfter: string | null) => void,
) {
  return (gateProviderId: string, format: PiEndpointFormat, model: Model<Api>, call: (f: typeof globalThis.fetch) => AssistantMessageEventStream): AssistantMessageEventStream => {
    try {
      if (!isLoopbackEndpoint(model.baseUrl)) getOutboundGate()?.(`model:${gateProviderId}:${format}`);
    } catch (err) {
      const stream = createStream();
      const blocked: AssistantMessage = {
        role: 'assistant', content: [{ type: 'text', text: '' }], api: piApiForEndpointFormat(format), provider: gateProviderId, model: model.id,
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'error', errorMessage: errorMessage(err), timestamp: Date.now(),
      };
      stream.push({ type: 'error', reason: 'error', error: blocked });
      stream.end(blocked);
      return stream;
    }
    let transportAttempts = 0;
    const stream = call(async (input, init) => {
      transportAttempts += 1;
      const url = input instanceof Request ? input.url : String(input);
      if (!isLoopbackEndpoint(url)) getOutboundGate()?.(`model:${gateProviderId}:${format}`);
      const response = await globalThis.fetch(input, { ...init, redirect: 'error' });
      if (response.status === 429) onDefer429(model, response.headers.get('retry-after'));
      return response;
    });
    const originalPush = stream.push.bind(stream);
    stream.push = (event: Parameters<typeof stream.push>[0]) => {
      const target = event && (event.type === 'done' ? event.message : event.type === 'error' ? event.error : undefined);
      if (target && typeof target === 'object' && transportAttempts > 1) {
        (target as AssistantMessage & { transportRetries?: number }).transportRetries = transportAttempts - 1;
      }
      return originalPush(event);
    };
    return stream;
  };
}

export async function buildPiMutableModels(
  providerId: string, settings: PiModelSettings, catalog: ModelCatalog, chatModels: Model<Api>[],
  credentials: CredentialStore | undefined, getOutboundGate: () => PiOutboundGate | undefined,
  onDefer429: (model: Model<Api>, retryAfter: string | null) => void,
): Promise<MutableModels> {
  const { createModels, createProvider, createAssistantMessageEventStream } = await import('@earendil-works/pi-ai');
  const extraProviders = (catalog.providers ?? []).filter((e) => e.providerID !== providerId && e.enabled !== false && (e.models ?? []).some((m) => m.enabled !== false));
  const impls = new Map<PiEndpointFormat, Awaited<ReturnType<typeof loadApiImpl>>>();
  impls.set(settings.endpointFormat, await loadApiImpl(settings.endpointFormat));
  for (const entry of extraProviders) {
    const fmt = entry.endpointFormat ? normalizeEndpointFormat(entry.endpointFormat) : settings.endpointFormat;
    if (!impls.has(fmt)) impls.set(fmt, await loadApiImpl(fmt));
  }
  const gatedStream = makeGatedStream(createAssistantMessageEventStream, getOutboundGate, onDefer429);
  const impl = impls.get(settings.endpointFormat)!;
  const models = createModels(credentials ? { credentials } : undefined);
  models.setProvider(createProvider({
    id: providerId, name: 'Juscite (Pi)', baseUrl: settings.baseUrl, models: chatModels,
    auth: { apiKey: { name: 'Juscite model API key', resolve: async (): Promise<AuthResult | undefined> => (settings.apiKey ? { auth: { apiKey: settings.apiKey } } : undefined) } },
    api: {
      stream: (m, ctx, o) => gatedStream(providerId, settings.endpointFormat, m, (f) => impl.stream(m, ctx, { ...o, fetch: f })),
      streamSimple: (m, ctx, o) => gatedStream(providerId, settings.endpointFormat, m, (f) => impl.streamSimple(m, ctx, { ...o, fetch: f })),
    },
  }));
  for (const entry of extraProviders) {
    const fmt = entry.endpointFormat ? normalizeEndpointFormat(entry.endpointFormat) : settings.endpointFormat;
    const entryImpl = impls.get(fmt)!, baseUrl = entry.baseUrl || settings.baseUrl, keyEnv = entry.apiKeyEnv;
    const entryModels = (entry.models ?? []).filter((m) => m.enabled !== false).map((m): Model<Api> => ({
      id: m.modelID, name: m.modelID, api: piApiForEndpointFormat(fmt), provider: entry.providerID, baseUrl,
      ...thinkingModelFields(m.capabilities), input: m.capabilities?.vision === true ? ['text', 'image'] : ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 200_000, maxTokens: 32_768,
    }));
    models.setProvider(createProvider({
      id: entry.providerID, name: entry.label ?? entry.providerID, baseUrl, models: entryModels,
      auth: { apiKey: { name: `${entry.providerID} API key`, resolve: async () => { const k = keyEnv ? process.env[keyEnv] : undefined; return k ? { auth: { apiKey: k } } : undefined; } } },
      api: {
        stream: (m, ctx, o) => gatedStream(entry.providerID, fmt, m, (f) => entryImpl.stream(m, ctx, { ...o, fetch: f })),
        streamSimple: (m, ctx, o) => gatedStream(entry.providerID, fmt, m, (f) => entryImpl.streamSimple(m, ctx, { ...o, fetch: f })),
      },
    }));
  }
  if (credentials) {
    const { githubCopilotProvider } = await import('@earendil-works/pi-ai/providers/github-copilot');
    const { openaiCodexProvider } = await import('@earendil-works/pi-ai/providers/openai-codex');
    for (const p of [githubCopilotProvider(), openaiCodexProvider()]) models.setProvider({ ...p, auth: { oauth: p.auth.oauth } });
  }
  return models;
}

export function withEncryptedReasoningPayload(model: Model<Api>, opts: SimpleStreamOptions): SimpleStreamOptions {
  if (model.api !== 'openai-responses' || !model.reasoning) return opts;
  const prior = opts.onPayload;
  return {
    ...opts,
    onPayload: (payload, streamModel) => {
      const next = prior?.(payload, streamModel) ?? payload;
      const record = next as Record<string, unknown>;
      if (record.store === false) {
        const include = Array.isArray(record.include) ? record.include.map((i) => String(i)) : [];
        if (!include.includes('reasoning.encrypted_content')) include.push('reasoning.encrypted_content');
        record.include = include;
      }
      return next;
    },
  };
}

export async function createAbortedStream(model: Model<Api>): Promise<AssistantMessageEventStream> {
  const { createAssistantMessageEventStream } = await import('@earendil-works/pi-ai');
  const stream = createAssistantMessageEventStream();
  const aborted: AssistantMessage = {
    role: 'assistant', content: [], api: model.api, provider: model.provider, model: model.id,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason: 'aborted', timestamp: Date.now(),
  };
  stream.push({ type: 'error', reason: 'aborted', error: aborted });
  stream.end(aborted);
  return stream;
}

export function createPiModels(settings: PiModelSettings, catalog: ModelCatalog, credentials?: CredentialStore): PiModelsBundle {
  const providerId = 'juscite-pi', chatModels = piCatalogModels(settings, catalog), admission = createModelAdmission();
  const admissionScope = (m: Model<Api>) => JSON.stringify([settings.profileId ?? m.provider ?? providerId, m.id, settings.endpointFormat]);
  let outboundGate: PiOutboundGate | undefined, nativeSearchSink: PiNativeSearchSink | undefined, modelsPromise: Promise<MutableModels> | undefined;
  const ensureModels = () => modelsPromise ??= buildPiMutableModels(providerId, settings, catalog, chatModels, credentials, () => outboundGate, (m, ra) => admission.defer(admissionScope(m), ra));
  const nativeKind = settings.searchMode === 'provider-native' ? nativeSearchKindFor(settings.endpointFormat) : undefined;

  const admittedStream = async (model: Model<Api>, context: TranscriptContext, options: SimpleStreamOptions, models: MutableModels, call: StructuredCall) => {
    const withRetries = (o: SimpleStreamOptions): SimpleStreamOptions => ({ ...o, maxRetries: o.maxRetries ?? options?.maxRetries ?? 3 });
    const send = (o: SimpleStreamOptions) => {
      const patched = withEncryptedReasoningPayload(model, withRetries(o));
      return call.responseSchema ? structuredStream(model, patched, call, async (next) => models.streamSimple(model, context, withRetries(next))) : models.streamSimple(model, context, patched);
    };
    if (model.provider !== providerId && credentials) { outboundGate?.(`model:${model.provider}:oauth`); return models.streamSimple(model, context, withRetries(options)); }
    if (!nativeKind || call.disableNativeSearch) return send(options);
    const native = createProviderNativeSearch({ kind: nativeKind, maxSearches: PROVIDER_MAX_SEARCHES, stored: false });
    const stream = await send({
      ...options,
      onPayload: call.responseSchema
        ? async (p, sm) => { const prior = await options?.onPayload?.(p, sm) ?? p; return native.onPayload(prior) ?? prior; }
        : (p, sm) => native.onPayload(p) ?? options?.onPayload?.(p, sm),
      onProviderStreamEvent: (ev, sm) => { options?.onProviderStreamEvent?.(ev, sm); for (const f of native.onProviderStreamEvent(ev)) nativeSearchSink?.(f); },
    });
    void stream.result().then((final) => {
      try { if (final.stopReason === 'error' && !native.searched) native.markDeclined(); for (const f of native.finishStep(final)) nativeSearchSink?.(f); }
      finally { native.release(); }
    }, () => native.release());
    return stream;
  };

  const streamFn: PiModelsBundle['streamFn'] = async (model, context, options) => {
    const models = await ensureModels();
    const { admissionObserver, responseSchema, allowSchemaFallback, reportStructuredOutput, disableNativeSearch, ...sdkOptions } = options ?? {};
    let release: (() => void) | undefined;
    try { release = await admission.acquire(admissionScope(model), sdkOptions.signal, admissionObserver); }
    catch (err) { if (!sdkOptions.signal?.aborted) throw err; return createAbortedStream(model); }
    try {
      const stream = await admittedStream(model, context, sdkOptions, models, { responseSchema, allowSchemaFallback, reportStructuredOutput, disableNativeSearch });
      void stream.result().then(release, release);
      return stream;
    } catch (err) { release(); throw err; }
  };

  return { catalogModels: chatModels, ensureModels, streamFn, providerId, setOutboundGate: (g) => { outboundGate = g; }, setNativeSearchSink: (s) => { nativeSearchSink = s; } };
}
