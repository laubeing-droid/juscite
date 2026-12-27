/**
 * DSH hub 柜台件：审计簿、G1 webServer 路由表、G2 connection Fetch 路由表，
 * 并转导出 G5 storageDomain 与 G8 workingDirectory。
 */
import { isoNow } from '../../shared/runtime-utils.js';
import { DshBridgeError } from './errors.js';
import {
  DshStorageDomains, DshStorageError, DshWorkingDirectoryStore,
  type DshDomainChangedEvent, type DshDomainDef, type DshDomainHandle, type DshDomainTable, type DshStorageErrorCode,
} from './counter-storage.js';

export {
  DshStorageDomains, DshStorageError, DshWorkingDirectoryStore,
  type DshDomainChangedEvent, type DshDomainDef, type DshDomainHandle, type DshDomainTable, type DshStorageErrorCode,
};

export interface DshCounterAuditEntry {
  seq: number; at: string; pluginId: string; key: string; op: string; outcome: 'ok' | 'error'; detail?: string;
}
export type DshCounterAuditPoint = (key: string, op: string, outcome: 'ok' | 'error', detail?: string) => void;

export class DshAuditLog {
  private readonly entries: DshCounterAuditEntry[] = [];
  private seq = 0;
  constructor(private readonly cap = 1000) {}

  push(e: Omit<DshCounterAuditEntry, 'seq' | 'at'>): DshCounterAuditEntry {
    const entry: DshCounterAuditEntry = { ...e, seq: ++this.seq, at: isoNow() };
    this.entries.push(entry);
    if (this.entries.length > this.cap) this.entries.splice(0, this.entries.length - this.cap);
    return entry;
  }
  list(): DshCounterAuditEntry[] { return [...this.entries]; }
}

export type DshWebRouteKind = 'exact' | 'prefix';
export interface DshWebRoute {
  kind: DshWebRouteKind; path: string;
  handler?: (req: unknown, res: unknown) => void | Promise<void>;
  resource?: (request: unknown, peer?: unknown) => Promise<unknown>;
}
export interface DshWebRouteRecord extends DshWebRoute { pluginId: string }
export type DshWebRouteResolution = { kind: 'match'; route: DshWebRouteRecord } | { kind: 'method-not-allowed'; allow: 'GET, HEAD' };

export class DshWebServerTable {
  private readonly routes: DshWebRouteRecord[] = [];

  register(pluginId: string, route: unknown): () => void {
    const r = route as Partial<DshWebRoute> | null;
    if (typeof r !== 'object' || r === null) throw new DshBridgeError('bridge_bad_decl', 'webserver: register needs a route object {kind, path, handler|resource}');
    if (r.kind !== 'exact' && r.kind !== 'prefix') throw new DshBridgeError('bridge_bad_decl', `webserver: route kind must be 'exact' | 'prefix', got ${JSON.stringify(r.kind)}`);
    if (typeof r.path !== 'string' || !r.path.startsWith('/')) throw new DshBridgeError('bridge_bad_decl', `webserver: route path must be an absolute path starting with '/', got ${JSON.stringify(r.path)}`);
    const hasHandler = typeof r.handler === 'function', hasResource = typeof r.resource === 'function';
    if (hasHandler === hasResource) throw new DshBridgeError('bridge_bad_decl', `webserver: route ${JSON.stringify(r.path)} needs exactly one of handler (any method) or resource (GET/HEAD only)`);
    if (this.routes.some((x) => x.kind === r.kind && x.path === r.path)) throw new DshBridgeError('bridge_bad_decl', `webserver: duplicate ${r.kind} route "${r.path}"`);
    const record: DshWebRouteRecord = { pluginId, kind: r.kind, path: r.path, ...(hasHandler ? { handler: r.handler } : {}), ...(hasResource ? { resource: r.resource } : {}) };
    this.routes.push(record);
    return () => { const i = this.routes.indexOf(record); if (i >= 0) this.routes.splice(i, 1); };
  }

  resolve(method: string, pathname: string): DshWebRouteResolution | undefined {
    const exact = this.routes.find((r) => r.kind === 'exact' && r.path === pathname);
    if (exact) return this.resolveRoute(method, exact);
    let best: DshWebRouteRecord | undefined;
    for (const r of this.routes) {
      if (r.kind !== 'prefix') continue;
      const base = r.path.endsWith('/') ? r.path : `${r.path}/`;
      if ((r.path === pathname || pathname.startsWith(base)) && (!best || r.path.length > best.path.length)) best = r;
    }
    return best ? this.resolveRoute(method, best) : undefined;
  }

  private resolveRoute(method: string, route: DshWebRouteRecord): DshWebRouteResolution {
    return route.resource && method.toUpperCase() !== 'GET' && method.toUpperCase() !== 'HEAD'
      ? { kind: 'method-not-allowed', allow: 'GET, HEAD' } : { kind: 'match', route };
  }
  list(): DshWebRouteRecord[] { return [...this.routes]; }
  removePlugin(pluginId: string): void { for (let i = this.routes.length - 1; i >= 0; i--) if (this.routes[i]!.pluginId === pluginId) this.routes.splice(i, 1); }
  clear(): void { this.routes.length = 0; }
}

const API_PATH = '/api';
const ENDPOINT_SEGMENT_PATTERN = /^[A-Za-z0-9_$.-]+$/;
const FETCH_METHODS = new Set(['GET', 'HEAD', 'POST']);
const COUNTER_HOST_ALLOW = new Set(['127.0.0.1', 'localhost', '::1', '0.0.0.0']);

export interface DshConnectionFetchRoute {
  path: string; methods: string[]; requestBody?: 'buffered' | 'streaming'; fetch: (request: unknown) => Promise<unknown>;
}
export interface DshConnectionFetchRouteRecord {
  pluginId: string; path: string; methods: string[]; requestBody: 'buffered' | 'streaming'; fetch: (request: unknown) => Promise<unknown>;
}

function hostHeaderName(host: unknown): string {
  if (typeof host !== 'string' || !host.trim()) return '';
  let value = host.trim().toLowerCase();
  if (value.startsWith('[')) { const end = value.indexOf(']'); return end > 0 ? value.slice(1, end) : value; }
  const colon = value.lastIndexOf(':');
  if (colon > 0 && /^\d+$/.test(value.slice(colon + 1))) value = value.slice(0, colon);
  return value.replace(/\.+$/, '');
}

function endpointFromPath(path: unknown): string | undefined {
  if (typeof path !== 'string' || !path.startsWith(`${API_PATH}/`)) return undefined;
  const endpoint = path.slice(API_PATH.length + 1);
  return endpoint.split('/').some((s) => !s || s === '.' || s === '..' || !ENDPOINT_SEGMENT_PATTERN.test(s)) ? undefined : endpoint;
}

export class DshConnectionFetchTable {
  private readonly routes: DshConnectionFetchRouteRecord[] = [];

  register(pluginId: string, route: unknown): () => void {
    const r = route as Partial<DshConnectionFetchRoute> | null;
    if (typeof r !== 'object' || r === null) throw new DshBridgeError('bridge_bad_decl', 'connection: fetch.register needs a route {path, methods, requestBody?, fetch}');
    if (endpointFromPath(r.path) === undefined) throw new DshBridgeError('bridge_bad_decl', `connection: invalid exact Fetch route ${JSON.stringify(r.path)} (must be an absolute path under ${API_PATH}/ with legal segments)`);
    if (!Array.isArray(r.methods) || !r.methods.length) throw new DshBridgeError('bridge_bad_decl', `connection: exact Fetch route ${JSON.stringify(r.path)} declares no methods`);
    const methods = r.methods.map((m) => String(m).toUpperCase());
    if (new Set(methods).size !== methods.length) throw new DshBridgeError('bridge_bad_decl', `connection: exact Fetch route ${JSON.stringify(r.path)} repeats a method`);
    for (const m of methods) if (!FETCH_METHODS.has(m)) throw new DshBridgeError('bridge_bad_decl', `connection: exact Fetch route ${JSON.stringify(r.path)} method ${JSON.stringify(m)} is outside the closed set GET/HEAD/POST`);
    if (r.requestBody !== undefined && r.requestBody !== 'buffered' && r.requestBody !== 'streaming') throw new DshBridgeError('bridge_bad_decl', `connection: exact Fetch route ${JSON.stringify(r.path)} requestBody must be 'buffered' | 'streaming'`);
    if (typeof r.fetch !== 'function') throw new DshBridgeError('bridge_bad_decl', `connection: exact Fetch route ${JSON.stringify(r.path)} needs a fetch(request) handler`);
    if (this.routes.some((x) => x.path === r.path)) throw new DshBridgeError('bridge_bad_decl', `connection: duplicate exact Fetch route ${JSON.stringify(r.path)}`);
    const record: DshConnectionFetchRouteRecord = { pluginId, path: r.path!, methods, requestBody: r.requestBody ?? 'buffered', fetch: r.fetch };
    this.routes.push(record);
    return () => { const i = this.routes.indexOf(record); if (i >= 0) this.routes.splice(i, 1); };
  }

  resolve(pathname: string): DshConnectionFetchRouteRecord | undefined { return this.routes.find((r) => r.path === pathname); }
  requestRejection(request: unknown): 403 | 401 | undefined {
    const headers = ((request as { headers?: unknown } | null | undefined)?.headers ?? request) as { host?: unknown } | undefined;
    const name = hostHeaderName(headers?.host);
    return !name || !COUNTER_HOST_ALLOW.has(name) ? 403 : undefined;
  }
  list(): DshConnectionFetchRouteRecord[] { return [...this.routes]; }
  removePlugin(pluginId: string): void { for (let i = this.routes.length - 1; i >= 0; i--) if (this.routes[i]!.pluginId === pluginId) this.routes.splice(i, 1); }
  clear(): void { this.routes.length = 0; }
}
