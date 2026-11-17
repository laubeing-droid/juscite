/**
 * Minimal path router with `:param` segments; first registered match wins
 * (same semantics as the original runtime router, docs/archaeology/01 §2.1).
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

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

  /** Returns null when nothing matches. Special value 'method_mismatch' when path matched with another verb. */
  resolve(method: string, pathname: string): { handler: Handler; params: Record<string, string> } | null | 'method_mismatch' {
    const parts = pathname.split('/').filter((s) => s.length > 0);
    let pathMatched = false;
    for (const r of this.routes) {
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
      if (r.method === method.toUpperCase()) return { handler: r.handler, params };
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
