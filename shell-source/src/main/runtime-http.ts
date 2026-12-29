import { lstatSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';

export interface RuntimeRequestResult {
  ok: boolean;
  status: number;
  body: string;
}

export interface SseHandlers {
  onEvent(frame: { id?: string; event?: string; data: string }): void;
  onEnd(): void;
  onError(error: Error & { code: string }): void;
}

export interface HttpRequestOptions {
  port: number;
  path: string;
  method: string;
  headers?: Record<string, string>;
  body?: string | Buffer;
  timeoutMs: number;
  signal?: AbortSignal;
  bodyEncoding?: 'base64';
  freshConnection?: boolean;
  onSetCookie?: (cookies: string[]) => void;
}

export interface HttpResponseResult {
  ok: boolean;
  status: number;
  body: string;
  contentType?: string;
  filename?: string;
}

function prepareRequestHeaders(
  rawHeaders: Record<string, string> | undefined,
  payload: Buffer | undefined
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (rawHeaders) {
    for (const [key, value] of Object.entries(rawHeaders)) {
      const lower = key.toLowerCase();
      if (payload !== undefined && (lower === 'content-length' || lower === 'transfer-encoding')) continue;
      headers[key] = value;
    }
  }
  if (payload !== undefined) {
    // Explicit UTF-8 byte length avoids node:http chunked transfer-encoding (413 on strict JSON routes).
    headers['content-length'] = String(payload.byteLength);
  }
  return headers;
}

/** Minimal loopback HTTP client on `node:http` with deterministic socket timeouts. */
export function httpRequest(options: HttpRequestOptions): Promise<HttpResponseResult> {
  const payload = options.body !== undefined
    ? (Buffer.isBuffer(options.body) ? options.body : Buffer.from(options.body, 'utf8'))
    : undefined;
  const headers = prepareRequestHeaders(options.headers, payload);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1', port: options.port, path: options.path, method: options.method,
        headers, signal: options.signal, ...(options.freshConnection ? { agent: false } : {})
      },
      (res) => {
        if (res.headers['set-cookie']) options.onSetCookie?.(res.headers['set-cookie']);
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const status = res.statusCode ?? 0;
          const bytes = Buffer.concat(chunks);
          resolve({
            ok: status >= 200 && status < 300,
            status,
            body: bytes.toString(options.bodyEncoding || 'utf8'),
            ...(options.bodyEncoding
              ? {
                  contentType: res.headers['content-type'] || 'application/octet-stream',
                  filename: /filename="([^"]+)"/.exec(res.headers['content-disposition'] || '')?.[1]
                }
              : {})
          });
        });
        res.on('error', reject);
      }
    );
    req.setTimeout(options.timeoutMs, () => {
      req.destroy(new Error(`loopback request timed out after ${options.timeoutMs}ms: ${options.method} ${options.path}`));
    });
    req.on('error', reject);
    if (payload !== undefined) req.end(payload);
    else req.end();
  });
}

export function isTurnInterruptRequest(verb: string, path: string): boolean {
  return verb === 'POST' && /^\/v1\/threads\/[^/?#]+\/turns\/[^/?#]+\/interrupt(?:[?#]|$)/.test(path);
}

export function resolveRuntimeRequestTimeout(verb: string, path: string): number {
  if (isTurnInterruptRequest(verb, path)) return 10_000;
  if (verb === 'POST' && path === '/v1/juscite.settings.book/model-concurrency-test') return 100_000;
  if (verb === 'POST' && /^\/v1\/dsh\/plugin-api\/api\/juscite-workspace\/backup\/sync\/(list|upload|download)$/.test(path)) {
    return 130_000;
  }
  return verb === 'POST' ? 60_000 : 15_000;
}

export function isProtectionConfigured(dataDir: string): boolean {
  try { lstatSync(join(dataDir, 'access-protection', 'account.json')); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code !== 'ENOENT'; }
}

export async function checkRuntimeAccess(
  dataDir: string,
  ready: boolean,
  port: number,
  authHeaders: Record<string, string>,
  stepUp: boolean
): Promise<{ ok: boolean; error?: string }> {
  if (!isProtectionConfigured(dataDir)) return { ok: true };
  if (!ready) return { ok: false, error: 'access_protection_unavailable' };
  try {
    const response = await httpRequest({
      port,
      path: '/v1/dsh/plugin-api/api/juscite-workspace/access/authorize',
      method: 'GET',
      timeoutMs: 15000,
      headers: { ...authHeaders, ...(stepUp ? { 'x-juscite-step-up': '1' } : {}) }
    });
    const result = JSON.parse(response.body) as { ok?: boolean; error?: string };
    return response.ok && result.ok === true
      ? { ok: true }
      : { ok: false, error: result.error || 'access_protection_unavailable' };
  } catch {
    return { ok: false, error: 'access_protection_unavailable' };
  }
}

export async function sendRuntimeHttpRequest(params: {
  port: number;
  path: string;
  method: string;
  body?: string;
  signal?: AbortSignal;
  authHeaders: Record<string, string>;
  onAccessCookie: (cookie: string) => void;
}): Promise<RuntimeRequestResult> {
  const verb = (params.method || 'GET').toUpperCase();
  const hasBody = params.body !== undefined && params.body !== null && params.body !== '';
  const headers: Record<string, string> = {
    accept: 'application/json',
    ...params.authHeaders,
    ...(hasBody ? { 'content-type': 'application/json' } : {})
  };
  const send = (): Promise<RuntimeRequestResult> =>
    httpRequest({
      port: params.port, path: params.path, method: verb, headers, signal: params.signal,
      ...(hasBody ? { body: params.body as string } : {}),
      timeoutMs: resolveRuntimeRequestTimeout(verb, params.path),
      freshConnection: isTurnInterruptRequest(verb, params.path),
      onSetCookie: (cookies) => {
        for (const cookie of cookies) {
          const pair = cookie.split(';')[0] || '';
          if (pair.startsWith('juscite_access=')) params.onAccessCookie(pair === 'juscite_access=' ? '' : pair);
        }
      }
    });
  try { return await send(); }
  catch (error) {
    if (params.signal || !['GET', 'HEAD', 'OPTIONS'].includes(verb)) throw error;
    return send();
  }
}

export function fetchRuntimeDocumentZip(
  port: number,
  caseId: string,
  downloadId: string,
  signal: AbortSignal,
  authHeaders: Record<string, string>
): Promise<Response> {
  const url = new URL('/v1/dsh/plugin-api/api/juscite-docs/zip/download', `http://127.0.0.1:${port}`);
  url.search = new URLSearchParams({ caseId, id: downloadId }).toString();
  return fetch(url, { signal, redirect: 'error', headers: authHeaders });
}

export async function probeHealthyRuntimeForReconnect(
  port: number,
  generation: number,
  onLog: (line: string) => void
): Promise<{ ok: boolean; probe: { ok: boolean; at: string; code?: string } }> {
  try {
    const res = await httpRequest({ port, path: '/health', method: 'GET', timeoutMs: 4_000 });
    if (res.ok) {
      onLog(`runtime reconnect: healthy runtime kept (generation ${generation}, port ${port}); no restart`);
      return { ok: true, probe: { ok: true, at: new Date().toISOString() } };
    }
    onLog(`runtime reconnect: /health answered HTTP ${res.status}; keeping the process (watchdog owns a stuck-but-alive child)`);
    return { ok: false, probe: { ok: false, at: new Date().toISOString(), code: `http_${res.status}` } };
  } catch (error) {
    onLog(`runtime reconnect: health probe failed on a live child (${error instanceof Error ? error.message : String(error)}); watchdog owns recovery`);
    return { ok: false, probe: { ok: false, at: new Date().toISOString(), code: 'probe_error' } };
  }
}

export function buildSsePathAndHeaders(
  threadId: string,
  sinceSeq: number | undefined,
  token: string,
  accessCookie: string
): { path: string; headers: Record<string, string> } {
  const query = sinceSeq !== undefined && Number.isFinite(sinceSeq) ? `?since_seq=${Math.trunc(sinceSeq)}` : '';
  const headers: Record<string, string> = { accept: 'text/event-stream' };
  if (token) headers['authorization'] = `Bearer ${token}`;
  if (accessCookie) headers['cookie'] = accessCookie;
  return { path: `/v1/threads/${encodeURIComponent(threadId)}/events${query}`, headers };
}

export function createSseChunkFeeder(
  onEvent: (frame: { id?: string; event?: string; data: string }) => void
): (chunk: string) => void {
  let buffer = '';
  return (chunk: string) => {
    buffer += chunk;
    let separator = /\r?\n\r?\n/.exec(buffer);
    while (separator) {
      const rawFrame = buffer.slice(0, separator.index);
      buffer = buffer.slice(separator.index + separator[0].length);
      const frame = parseSseFrame(rawFrame);
      if (frame) onEvent(frame);
      separator = /\r?\n\r?\n/.exec(buffer);
    }
  };
}

/** Parse one SSE frame (`id:` / `event:` / `data:` lines); null when dataless. */
export function parseSseFrame(raw: string): { id?: string; event?: string; data: string } | null {
  let id: string | undefined;
  let event: string | undefined;
  const dataParts: string[] = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.replace(/\r$/, '');
    if (!line || line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
    if (field === 'id') id = value;
    else if (field === 'event') event = value;
    else if (field === 'data') dataParts.push(value);
  }
  if (dataParts.length === 0) return null;
  return { ...(id === undefined ? {} : { id }), ...(event === undefined ? {} : { event }), data: dataParts.join('\n') };
}
