import type { Api, Model, SimpleStreamOptions, AssistantMessageEventStream } from '@earendil-works/pi-ai';
import { RuntimeApiError } from '../contract/types.js';
import { applyResponseSchema, type ResponseSchemaSpec, type SchemaEndpointFormat } from './structured-output-payload.js';
import { asRecord, sha256Hex } from '../shared/runtime-utils.js';

export interface StructuredRequest { responseSchema?: ResponseSchemaSpec; allowSchemaFallback?: boolean }
export interface StructuredOutput {
  requested: 'strict';
  transport: 'native_schema' | 'json_text' | 'none';
  validationOwner: 'caller';
  fallbackReason?: 'unsupported_protocol' | 'provider_unsupported';
}
export interface StructuredCall extends StructuredRequest {
  disableNativeSearch?: boolean;
  reportStructuredOutput?: (value: StructuredOutput) => void;
  onRequestSummary?: (summary: { bytes: number; sha256: string }) => void;
}

function invalid(): never { throw new RuntimeApiError('validation_error', 'invalid_response_schema', 400); }
const failure = (code: string) => Object.assign(new Error(code), { code });

function validateSchemaNode(node: unknown, depth = 0): void {
  const rec = asRecord(node);
  if (!rec || depth > 48) invalid();
  const n = rec!;
  if (n.$ref !== undefined && (typeof n.$ref !== 'string' || !n.$ref.startsWith('#/'))) invalid();
  if (n.type === 'object' || (Array.isArray(n.type) && n.type.includes('object')) ||
      n.properties || n.additionalProperties !== undefined || n.patternProperties !== undefined) {
    if (n.additionalProperties !== false || !asRecord(n.properties) || n.patternProperties !== undefined) invalid();
  }
  for (const field of ['properties', '$defs', 'definitions']) {
    const group = n[field];
    if (group !== undefined) {
      const g = asRecord(group);
      if (!g) invalid();
      for (const child of Object.values(g!)) validateSchemaNode(child, depth + 1);
    }
  }
  for (const field of ['anyOf', 'oneOf', 'allOf', 'prefixItems']) {
    const group = n[field];
    if (group !== undefined) {
      if (!Array.isArray(group)) invalid();
      for (const child of group) validateSchemaNode(child, depth + 1);
    }
  }
  if (n.items !== undefined) validateSchemaNode(n.items, depth + 1);
}

export function structuredRequest(input: StructuredRequest): StructuredRequest {
  const { responseSchema: spec, allowSchemaFallback } = input;
  if (spec === undefined && allowSchemaFallback === undefined) return {};
  if (!spec || spec.strict !== true || typeof spec.name !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(spec.name)
    || Object.keys(spec).some((k) => !['strict', 'name', 'schema'].includes(k))
    || (allowSchemaFallback !== undefined && typeof allowSchemaFallback !== 'boolean')) invalid();
  if (!asRecord(spec.schema) || Buffer.byteLength(JSON.stringify(spec.schema)) > 128 * 1024) invalid();
  if (spec.schema.type !== 'array' && spec.schema.type !== 'object' && !spec.schema.$ref) invalid();
  if (spec.schema.type === 'array' && !spec.schema.items) invalid();
  validateSchemaNode(spec.schema);
  return { responseSchema: structuredClone(spec), allowSchemaFallback: allowSchemaFallback === true };
}

function classify(message: string): string {
  const status = /(?:^|\bHTTP(?: status)?[ :]+|\bstatus[ :=]+)([45]\d\d)\b/i.exec(message)?.[1];
  if (/^policy_blocked\b/.test(message)) return 'policy_blocked';
  if ((!status || ['400', '422'].includes(status))
    && !/invalid schema|unsupported (?:keyword|property)|(?:keyword|property) .*not supported/i.test(message)
    && /response_format|json_schema|structured outputs?|output_config\.format|text\.format/i.test(message)
    && /\b(?:unsupported|does not support|not supported|unknown parameter|unrecognized (?:request )?(?:argument|parameter))\b/i.test(message)) {
    return 'structured_output_unavailable';
  }
  if (status) return 'provider_http_' + status;
  if (/timeout|timed out|ETIMEDOUT/i.test(message)) return 'provider_timeout';
  if (/ECONN|ENOTFOUND|fetch failed|connection error|network/i.test(message)) return 'provider_network';
  return 'provider_error';
}

function buildStrictPayloadHook(
  options: SimpleStreamOptions, strict: SchemaEndpointFormat, call: StructuredCall, onApplied: () => void,
): NonNullable<SimpleStreamOptions['onPayload']> {
  return async (payload, streamModel) => {
    const value = await options.onPayload?.(payload, streamModel) ?? payload;
    if (!asRecord(value)) throw failure('structured_output_unavailable');
    const next = applyResponseSchema(value as Record<string, unknown>, strict, call.responseSchema);
    onApplied();
    if (call.onRequestSummary) {
      const encoded = Buffer.from(JSON.stringify(next), 'utf8');
      call.onRequestSummary({ bytes: encoded.byteLength, sha256: sha256Hex(encoded) });
    }
    return next;
  };
}

export async function structuredStream(
  model: Model<Api>, options: SimpleStreamOptions, call: StructuredCall,
  send: (opts: SimpleStreamOptions) => Promise<AssistantMessageEventStream>,
) {
  const format: SchemaEndpointFormat | undefined = model.api === 'openai-completions' ? 'chat_completions'
    : model.api === 'openai-responses' ? 'responses' : model.api === 'anthropic-messages' ? 'messages' : undefined;
  let reason: StructuredOutput['fallbackReason'] = format ? undefined : 'unsupported_protocol';
  const report = (transport: StructuredOutput['transport']) => call.reportStructuredOutput?.({
    requested: 'strict', transport, validationOwner: 'caller', ...(reason ? { fallbackReason: reason } : {}),
  });
  if (!format && (!call.allowSchemaFallback || model.api !== 'google-generative-ai')) {
    report('none'); throw failure('structured_output_unavailable');
  }
  for (;;) {
    options.signal?.throwIfAborted();
    let applied = false, status: number | undefined;
    const strict = !reason && format;
    let accept!: () => void;
    const accepted = new Promise<void>((resolve) => { accept = resolve; });
    const ordinary: SimpleStreamOptions = {
      ...options, maxRetries: 0,
      onResponse: async (response: { status: number; headers: Record<string, string> }, provider: Model<Api>) => {
        await options.onResponse?.(response, provider);
        status = response.status;
        if (status >= 200 && status < 300 && (!strict || applied)) accept();
      },
    };
    let stream: AssistantMessageEventStream;
    try {
      stream = await send(strict ? { ...ordinary, onPayload: buildStrictPayloadHook(options, strict, call, () => { applied = true; }) } : ordinary);
    } catch (error) {
      options.signal?.throwIfAborted();
      throw failure(classify(error instanceof Error ? error.message : ''));
    }
    const outcome = stream.result().then((m) => {
      if (m.stopReason === 'error') m.errorMessage = classify((status && status >= 400 ? `${status}: ` : '') + (m.errorMessage ?? ''));
      return m;
    });
    const final = await Promise.race([accepted, outcome]);
    if (!final) { report(reason ? 'json_text' : 'native_schema'); return stream; }
    if (final.stopReason === 'aborted') return stream;
    if (final.stopReason === 'error') {
      const code = final.errorMessage ?? 'provider_error';
      if (code === 'structured_output_unavailable' && strict && applied && call.allowSchemaFallback && !final.content.length && !final.usage.output) {
        reason = 'provider_unsupported'; continue;
      }
      report('none'); throw failure(code);
    }
    if (strict && !applied) { report('none'); throw failure('structured_output_unavailable'); }
    report(reason ? 'json_text' : 'native_schema');
    return stream;
  }
}
