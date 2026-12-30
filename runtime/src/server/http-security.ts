/**
 * HTTP security guards, JSON/plugin response writers, error projection, and memory plugin forwarder.
 */
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { projectApiError } from './router.js';
import { STATUS_OF_CODE } from '../contract/types.js';
import type { MemoryPluginForwarder } from './memory.js';
import type { RuntimeContext } from './http-types.js';

const JSON_SECURITY_HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
} as const;

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const projected = projectApiError(status, body);
  const buf = Buffer.from(JSON.stringify(projected.body));
  const headers: OutgoingHttpHeaders = { 'content-type': 'application/json; charset=utf-8', 'content-length': buf.length };
  for (const [key, value] of Object.entries(JSON_SECURITY_HEADERS)) {
    if (res.getHeader(key) === undefined) headers[key] = value;
  }
  res.writeHead(projected.status, headers);
  const req = res.req;
  if (status === 413 && res.getHeader('connection') === 'close' &&
      req?.headers['content-length'] && !req.complete && !req.destroyed) {
    // A large POST may still be in flight. Ending the socket immediately can
    // turn the rejection into EPIPE before the client receives the 413.
    // Send the complete, length-delimited error now. Discard unread bytes
    // without buffering, with a hard deadline even for a stalled sender.
    const finish = () => {
      clearTimeout(deadline);
      req.off('end', finish);
      req.off('close', finish);
      if (!res.destroyed) res.end();
    };
    const deadline = setTimeout(finish, 1000).unref();
    req.once('end', finish);
    req.once('close', finish);
    res.write(buf);
    req.resume();
    return;
  }
  res.end(buf);
}

async function streamPluginResponse(
  res: ServerResponse,
  response: Response,
  headers: Record<string, string>,
  audit?: (outcome: 'ok' | 'error') => void,
): Promise<void> {
  res.writeHead(response.status, headers);
  res.flushHeaders();
  try {
    if (response.body && res.req.method !== 'HEAD') {
      await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream), res);
    } else {
      await response.body?.cancel();
      res.end();
    }
    audit?.('ok');
  } catch (err) {
    audit?.('error');
    res.destroy(err instanceof Error ? err : new Error('plugin stream failed'));
  }
}

async function sendBufferedPluginResponse(res: ServerResponse, response: Response, headers: Record<string, string>): Promise<void> {
  let payload: Buffer;
  try {
    payload = Buffer.from(await response.arrayBuffer());
  } catch (err) {
    if (!res.headersSent) sendJson(res, 502, { code: 'bridge_plugin_failed', message: `dsh plugin response body read failed: ${String((err as Error)?.message ?? err)}` });
    else res.end();
    return;
  }
  const contentType = response.headers.get('content-type') ?? '';
  if (response.status >= 400 && /^application\/json\b/i.test(contentType)) {
    let errorBody: unknown;
    try {
      errorBody = JSON.parse(payload.toString('utf8'));
    } catch {
      sendJson(res, 502, { code: 'bridge_plugin_failed', message: '插件返回了无法解析的错误响应' });
      return;
    }
    for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
    sendJson(res, response.status, errorBody);
    return;
  }
  if (/^application\/json\b/i.test(contentType)) {
    for (const [key, value] of Object.entries(JSON_SECURITY_HEADERS)) {
      if (headers[key] === undefined) headers[key] = value;
    }
  }
  headers['content-length'] = String(payload.length);
  res.writeHead(response.status, headers);
  res.end(payload);
}

export async function sendDshPluginResponse(
  res: ServerResponse,
  response: unknown,
  audit?: (outcome: 'ok' | 'error') => void,
  zipAttachment = false,
): Promise<void> {
  if (!(response instanceof Response)) {
    sendJson(res, 502, { code: 'bridge_plugin_failed', message: 'dsh plugin route did not return a Response (upstream contract: fetch(request) => Response)' });
    return;
  }
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    if (key !== 'content-length' && !(key === 'x-request-id' && res.hasHeader('x-request-id'))) headers[key] = value;
  });
  const contentType = response.headers.get('content-type') ?? '';
  const isZipAttachment = zipAttachment && /^application\/zip(?:;|$)/i.test(contentType)
    && /^attachment(?:;|$)/i.test(response.headers.get('content-disposition') ?? '');
  if (/^(text\/event-stream|application\/(?:x-)?ndjson)\b/i.test(contentType) || isZipAttachment) {
    await streamPluginResponse(res, response, headers, audit);
    return;
  }
  await sendBufferedPluginResponse(res, response, headers);
}

export function bearerToken(headers: IncomingMessage['headers']): string | undefined {
  const h = headers['authorization'];
  if (typeof h !== 'string') return undefined;
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m?.[1];
}

export function isAuthorized(ctx: RuntimeContext, headers: IncomingMessage['headers']): boolean {
  if (ctx.config.insecure) return true;
  const expected = ctx.config.token;
  if (!expected) return true;
  const provided = bearerToken(headers);
  if (typeof provided !== 'string') return false;
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  return expectedBuf.length === providedBuf.length && timingSafeEqual(expectedBuf, providedBuf);
}

const HOST_ALLOW_BASE = new Set(['127.0.0.1', 'localhost', '::1', '[::1]', '0.0.0.0']);

function hostHeaderName(host: string | undefined): string {
  if (typeof host !== 'string' || !host.trim()) return '';
  let value = host.trim().toLowerCase();
  if (value.startsWith('[')) {
    const end = value.indexOf(']');
    return end > 0 ? value.slice(1, end) : value;
  }
  const colon = value.lastIndexOf(':');
  if (colon > 0 && /^\d+$/.test(value.slice(colon + 1))) value = value.slice(0, colon);
  return value.replace(/\.+$/, '');
}

export function isAllowedHost(ctx: RuntimeContext, headers: IncomingMessage['headers']): boolean {
  const name = hostHeaderName(headers['host']);
  if (!name) return false;
  const allowed = new Set(HOST_ALLOW_BASE);
  for (const extra of [ctx.config.host, ...String(process.env.JUSCITE_ALLOW_HOSTS ?? '').split(',')]) {
    const normalized = hostHeaderName(extra.trim());
    if (normalized) allowed.add(normalized);
  }
  return allowed.has(name);
}

export function handleRequestError(res: ServerResponse, err: any): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  if (err?.httpStatus === 413 || err?.code === 'body_too_large') {
    res.setHeader('connection', 'close');
    sendJson(res, 413, { code: 'body_too_large', message: String(err?.message ?? err) });
    return;
  }
  if (err?.httpStatus === 408 || err?.code === 'request_timeout') {
    res.setHeader('connection', 'close');
    sendJson(res, 408, { code: 'request_timeout', message: String(err?.message ?? err) });
    return;
  }
  if (err?.code && typeof err.code === 'string' && STATUS_OF_CODE[err.code as keyof typeof STATUS_OF_CODE]) {
    const code = err.code as keyof typeof STATUS_OF_CODE;
    sendJson(res, STATUS_OF_CODE[code], {
      code,
      message: String(err.message ?? ''),
      ...(err.details !== undefined ? { details: err.details } : {}),
    });
    return;
  }
  sendJson(res, 500, { code: 'internal_error', message: String(err?.message ?? err) });
}

export function memoryPluginForwarderOf(ctx: RuntimeContext, cookie?: string): MemoryPluginForwarder | undefined {
  const resolve = ctx.dshPluginApi?.connectionResolve.bind(ctx.dshPluginApi);
  if (!resolve) return undefined;
  return {
    async forward(path, init) {
      const url = new URL(`/api/juscite-memory/${path}`, 'http://127.0.0.1');
      const route = resolve(url.pathname);
      if (!route) return null;
      const method = init.method ?? 'GET';
      let body = init.body;
      let wireMethod = method;
      if ((method === 'PATCH' || method === 'DELETE') && body !== undefined && typeof body === 'object') {
        wireMethod = 'POST';
        body = { ...(body as Record<string, unknown>), _override: method };
      }
      if (!route.methods.includes(wireMethod)) {
        return { status: 405, body: { code: 'validation_error', message: `memory plugin route ${path} allows ${route.methods.join(', ')} only` } };
      }
      const response = await route.fetch(new Request(url.href, {
        method: wireMethod,
        headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      }));
      const responseBody = await (response as Response).json().catch(() => null);
      return { status: (response as Response).status, body: responseBody };
    },
  };
}
