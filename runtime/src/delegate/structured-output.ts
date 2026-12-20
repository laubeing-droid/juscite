import type { Api, Model, SimpleStreamOptions, AssistantMessageEventStream } from '@earendil-works/pi-ai';
import { createHash } from 'node:crypto';
import { RuntimeApiError } from '../contract/types.js';
import { applyResponseSchema, type ResponseSchemaSpec, type SchemaEndpointFormat } from './structured-output-payload.js';

export interface StructuredRequest {
  responseSchema?: ResponseSchemaSpec;
  allowSchemaFallback?: boolean;
}
export interface StructuredOutput {
  requested: 'strict';
  transport: 'native_schema' | 'json_text' | 'none';
  validationOwner: 'caller';
  fallbackReason?: 'unsupported_protocol' | 'provider_unsupported';
}
export interface StructuredCall extends StructuredRequest {
  disableNativeSearch?: boolean;
  reportStructuredOutput?: (value: StructuredOutput) => void;
  /** P01-W05（A0592）：发前 body 摘要观察（A1176 schema 改写后的最终 JSON body
   * 的 bytes/sha256）。只交摘要、无原文留存；非结构化请求不挂此钩子（审计摘要
   * 是该明确功能的必要字段，其余请求不加自审中间件）。每次发送尝试各报一次。 */
  onRequestSummary?: (summary: { bytes: number; sha256: string }) => void;
}

function invalid(): never {
  throw new RuntimeApiError('validation_error', 'invalid_response_schema', 400);
}
export function structuredRequest(input: StructuredRequest): StructuredRequest {
  const { responseSchema: spec, allowSchemaFallback } = input;
  if (spec === undefined && allowSchemaFallback === undefined) return {};
  if (!spec || spec.strict !== true || typeof spec.name !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(spec.name)
    || Object.keys(spec).some(k => !['strict','name','schema'].includes(k))
    || (allowSchemaFallback !== undefined && typeof allowSchemaFallback !== 'boolean')) invalid();
  const record = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
  if (!record(spec.schema) || Buffer.byteLength(JSON.stringify(spec.schema)) > 128 * 1024) invalid();
  function check(node: unknown, depth = 0) {
    if (!record(node) || depth > 48) invalid();
    if (node.$ref !== undefined && (typeof node.$ref !== 'string' || !node.$ref.startsWith('#/'))) invalid();
    if (node.type === 'object' || (Array.isArray(node.type) && node.type.includes('object')) ||
        node.properties || node.additionalProperties !== undefined || node.patternProperties !== undefined) {
      if (node.additionalProperties !== false || !record(node.properties) || node.patternProperties !== undefined) invalid();
    }
    for (const field of ['properties', '$defs', 'definitions']) {
      const group = node[field];
      if (group !== undefined) {
        if (!record(group)) invalid();
        for (const child of Object.values(group)) check(child, depth + 1);
      }
    }
    for (const field of ['anyOf','oneOf','allOf','prefixItems']) {
      const group = node[field];
      if (group !== undefined) {
        if (!Array.isArray(group)) invalid();
        for (const child of group) check(child, depth + 1);
      }
    }
    if (node.items !== undefined) check(node.items, depth + 1);
  }
  if (spec.schema.type !== 'array' && spec.schema.type !== 'object' && !spec.schema.$ref) invalid();
  if (spec.schema.type === 'array' && !spec.schema.items) invalid();
  check(spec.schema);
  return { responseSchema: structuredClone(spec), allowSchemaFallback: allowSchemaFallback === true };
}

function failure(code: string) {
  return Object.assign(new Error(code), { code });
}

function classify(message: string): string {
  const status = /(?:^|\bHTTP(?: status)?[ :]+|\bstatus[ :=]+)([45]\d\d)\b/i.exec(message)?.[1];
  if (/^policy_blocked\b/.test(message)) return 'policy_blocked';
  if ((!status || ['400','422'].includes(status))
    && !/invalid schema|unsupported (?:keyword|property)|(?:keyword|property) .*not supported/i.test(message)
    && /response_format|json_schema|structured outputs?|output_config\.format|text\.format/i.test(message)
    && /\b(?:unsupported|does not support|not supported|unknown parameter|unrecognized (?:request )?(?:argument|parameter))\b/i.test(message))
    return 'structured_output_unavailable';
  if (status) return 'provider_http_' + status;
  if (/timeout|timed out|ETIMEDOUT/i.test(message)) return 'provider_timeout';
  if (/ECONN|ENOTFOUND|fetch failed|connection error|network/i.test(message)) return 'provider_network';
  return 'provider_error';
}

// A successful HTTP handshake releases the original SDK event stream immediately.
// A rejected request is classified before it can reach Agent or any event log.
export async function structuredStream(
  model: Model<Api>, options: SimpleStreamOptions, call: StructuredCall,
  send: (opts: SimpleStreamOptions) => Promise<AssistantMessageEventStream>,
) {
  const format: SchemaEndpointFormat | undefined = model.api === 'openai-completions' ? 'chat_completions'
    : model.api === 'openai-responses' ? 'responses'
    : model.api === 'anthropic-messages' ? 'messages' : undefined;
  let reason: StructuredOutput['fallbackReason'] = format ? undefined : 'unsupported_protocol';
  const report = (transport: StructuredOutput['transport']) => call.reportStructuredOutput?.({
    requested: 'strict', transport, validationOwner: 'caller', ...(reason ? { fallbackReason: reason } : {}),
  });
  if (!format && (!call.allowSchemaFallback || model.api !== 'google-generative-ai')) {
    report('none');
    throw failure('structured_output_unavailable');
  }
  for (;;) {
    options.signal?.throwIfAborted();
    let applied = false;
    const strict = !reason && format;
    let stream: AssistantMessageEventStream;
    let accept!: () => void;
    const accepted = new Promise<void>(resolve => { accept = resolve; });
    let status: number | undefined;
    const ordinary = { ...options, maxRetries: 0, onResponse: async (response: {status:number; headers:Record<string,string>}, provider: Model<Api>) => {
      await options.onResponse?.(response, provider);
      status = response.status;
      if (status >= 200 && status < 300 && (!strict || applied)) accept();
    }};
    try {
      stream = await send(strict ? { ...ordinary, async onPayload(payload, streamModel) {
        const value = await options.onPayload?.(payload, streamModel) ?? payload;
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw failure('structured_output_unavailable');
        const next = applyResponseSchema(value as Record<string, unknown>, strict, call.responseSchema);
        applied = true;
        // P01-W05（A0592）：schema 改写后的最终 body 发前摘要（bytes/sha256）；
        // 这是发前观察面，不等于网络已送达——对账由 response_received/error 完成。
        if (call.onRequestSummary) {
          const encoded = Buffer.from(JSON.stringify(next), 'utf8');
          call.onRequestSummary({ bytes: encoded.byteLength, sha256: createHash('sha256').update(encoded).digest('hex') });
        }
        return next;
      }} : ordinary);
    } catch (error) {
      options.signal?.throwIfAborted();
      throw failure(classify(error instanceof Error ? error.message : ''));
    }
    const outcome = stream.result().then(message => {
      if (message.stopReason === 'error') {
        message.errorMessage = classify((status && status >= 400 ? status + ': ' : '') + (message.errorMessage ?? ''));
      }
      return message;
    });
    const final = await Promise.race([accepted, outcome]);
    if (!final) { report(reason ? 'json_text' : 'native_schema'); return stream; }
    if (final.stopReason === 'aborted') return stream;
    if (final.stopReason === 'error') {
      const code = final.errorMessage ?? 'provider_error';
      if (code === 'structured_output_unavailable' && strict && applied && call.allowSchemaFallback
        && !final.content.length && !final.usage.output) {
        reason = 'provider_unsupported';
        continue;
      }
      report('none');
      throw failure(code);
    }
    if (strict && !applied) { report('none'); throw failure('structured_output_unavailable'); }
    report(reason ? 'json_text' : 'native_schema');
    return stream;
  }
}
