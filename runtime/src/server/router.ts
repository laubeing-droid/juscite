/**
 * Minimal path router with `:param` segments; first registered match wins
 * (same semantics as the original runtime router, docs/archaeology/01 §2.1).
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ERROR_CODES } from '../contract/types.js';
import { redactSecretText } from '../mcp/pkulaw-fallback-auth.js';

/** #162: one projection shared by core errors and plugin JSON responses.
 * Legacy named codes/message stay available to the shell; the actionable
 * request/error fields are additive. Conflict payloads remain independent.
 */
export function projectApiError(status: number, input: unknown): { status: number; body: unknown } {
  if (status < 400) return { status, body: input };
  const body = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const nested = body.error && typeof body.error === 'object' ? body.error as Record<string, unknown> : {};
  const original = typeof body.error === 'string' ? body.error : String(nested.message ?? body.message ?? '请求未完成');
  const scrubbed = redactSecretText(original.split(/\r?\n\s*at\s/)[0]!)
    .replace(/(?:[A-Za-z]:[\\/]|\\\\)[^\s"'<>]+/g, '[内部路径]')
    .replace(/\/(?:home|Users|tmp|var|opt|srv|etc)\/[^\s"'<>]+/g, '[内部路径]');
  // Unknown-route messages echo a caller-supplied URL path, not a file path.
  const message = status === 404 && original.startsWith('未注册的请求：') ? original : scrubbed;
  const safe: Record<string, unknown> = status === 500 || status === 502
    ? { ...(typeof body.code === 'string' ? { code: body.code } : {}), message }
    : { ...body, ...(typeof body.message === 'string' ? { message } : {}) };
  delete safe.stack;
  if (status === 400) {
    const code = typeof body.code === 'string' && (ERROR_CODES as readonly string[]).includes(body.code) ? body.code : 'invalid_request';
    return { status, body: { ...safe, ok: false, error: message, code, retryable: false, action: 'check_request' } };
  }
  if (status === 401) return { status, body: { ...safe, ok: false, error: message } };
  if (status === 404) return { status, body: { ...safe, error: { message } } };
  if (status === 500 || status === 502) return { status: 502, body: { ...safe, error: { message: `处理引擎失败：${message}` } } };
  return { status, body: input };
}

export interface RouteMatch {
  params: Record<string, string>;
  query: URLSearchParams;
}

/** The response object is passed through for the small set of routes that own
 * their wire (SSE progress stream, 201/404 raw bodies, file downloads). Every
 * ordinary handler returns a JSON value and the shared dispatcher sends it. */
export type Handler = (
  req: IncomingMessage,
  match: RouteMatch,
  body: unknown,
  res: ServerResponse,
) => Promise<unknown> | unknown;

interface RouteDef {
  method: string;
  /** The registered pattern (kept verbatim for snapshot(); segments drive resolve). */
  path: string;
  segments: string[];
  handler: Handler;
  handle: RouteHandle;
}

/** C1 ModuleHost (docs/module-contract-20261117.md §5.1): identity returned by
 * `add`, consumed by `remove`. Existing callers that ignore it are unaffected. */
export interface RouteHandle {
  readonly id: number;
}

export class Router {
  private routes: RouteDef[] = [];
  private nextHandleId = 0;

  /** Returns a handle for remove(). Registration is always APPEND-ONLY
   * (invariant I-1: first-match-wins order is never reordered). */
  add(method: string, path: string, handler: Handler): RouteHandle {
    const segments = path.split('/').filter((s) => s.length > 0);
    const handle: RouteHandle = { id: ++this.nextHandleId };
    this.routes.push({ method: method.toUpperCase(), path, segments, handler, handle });
    return handle;
  }

  /** C1 ModuleHost: removes exactly this registration (module uninstall =
   * remove own routes only); never reorders or touches any other entry. */
  remove(handle: RouteHandle): boolean {
    const i = this.routes.findIndex((r) => r.handle === handle);
    if (i < 0) return false;
    this.routes.splice(i, 1);
    return true;
  }

  /** C1 route-snapshot gate (port-plan §5.1.4): ordered [{method, path}] of
   * every registration, path = the REGISTERED pattern (`:param` kept). */
  snapshot(): { method: string; path: string }[] {
    return this.routes.map((r) => ({ method: r.method, path: r.path }));
  }

  get(path: string, h: Handler) { this.add('GET', path, h); }
  post(path: string, h: Handler) { this.add('POST', path, h); }
  patch(path: string, h: Handler) { this.add('PATCH', path, h); }
  delete(path: string, h: Handler) { this.add('DELETE', path, h); }

  /** Returns null when nothing matches. Special value 'method_mismatch' when path matched with another verb.
   *
   * #122 步3（验收②）：追加段通配两条（纯增量；既有 252 行零触碰，I-1 逐位不变）：
   *   1. 末段 `*` catch-all——注册模式最后一段为 `*` 时，命中「前缀逐段一致且
   *      后续还有 ≥1 段」的请求；剩余路径整体（decode 后以 `/` 连接）进
   *      `params['*']`。表尾唯一使用者 = /v1/dsh/plugin-api/* 分派行。
   *   2. method `*` 通配——add('*'|'*'.toLowerCase(), ...) 的行匹配任意方法
   *      （分派行体内自管方法闭集；G1/G2 两柜台各按自己的注册方法集拒 405）。 */
  resolve(method: string, pathname: string): { handler: Handler; params: Record<string, string> } | null | 'method_mismatch' {
    const parts = pathname.split('/').filter((s) => s.length > 0);
    let pathMatched = false;
    for (const r of this.routes) {
      const catchAll = r.segments.length > 0 && r.segments[r.segments.length - 1] === '*';
      if (catchAll) {
        if (parts.length < r.segments.length) continue; // '*' 段至少吃 1 段（/v1/dsh/plugin-api 本身不命中）
        const params: Record<string, string> = {};
        let ok = true;
        for (let i = 0; i < r.segments.length - 1; i++) {
          const seg = r.segments[i]!;
          const actual = parts[i]!;
          if (seg.startsWith(':')) {
            try {
              params[seg.slice(1)] = decodeURIComponent(actual);
            } catch {
              ok = false;
              break;
            }
          } else if (seg !== actual) { ok = false; break; }
        }
        if (!ok) continue;
        pathMatched = true;
        if (r.method === '*' || r.method === method.toUpperCase()) {
          params['*'] = parts.slice(r.segments.length - 1).join('/');
          return { handler: r.handler, params };
        }
        continue;
      }
      if (r.segments.length !== parts.length) continue;
      const params: Record<string, string> = {};
      let ok = true;
      for (let i = 0; i < r.segments.length; i++) {
        const seg = r.segments[i]!;
        const actual = parts[i]!;
        if (seg.startsWith(':')) {
          // BH-17/FIX-16: bad percent-encoding is a caller error - treat the
          // route as unmatched (caller sees 404), never a 500 "URI malformed"
          try {
            params[seg.slice(1)] = decodeURIComponent(actual);
          } catch {
            ok = false;
            break;
          }
        } else if (seg !== actual) { ok = false; break; }
      }
      if (!ok) continue;
      pathMatched = true;
      if (r.method === '*' || r.method === method.toUpperCase()) return { handler: r.handler, params };
    }
    return pathMatched ? 'method_mismatch' : null;
  }
}

export async function readJsonBody(req: IncomingMessage, maxBytes = 64 * 1024 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    // BH-16/FIX-16: oversized/malformed bodies are caller errors - 400
    // validation_error (SPEC §2), never 500 internal_error
    if (size > maxBytes) throw Object.assign(new Error('body too large'), { code: 'validation_error' });
    chunks.push(c as Buffer);
  }
  if (chunks.length === 0) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (err: any) {
    throw Object.assign(err, { code: 'validation_error' });
  }
}

/** Raw request bytes for the multipart protocol (I1 task creation). The
 * caller owns decoding; this only enforces the same body cap contract. */
export async function readRawBody(req: IncomingMessage, maxBytes = 128 * 1024 * 1024): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > maxBytes) throw Object.assign(new Error('body too large'), { code: 'validation_error' });
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}
