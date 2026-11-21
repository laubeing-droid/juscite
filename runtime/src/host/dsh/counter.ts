/**
 * DSH hub 柜台件（批7-03/issue #21「hub 柜台全开」业主令的落地背书面）。
 *
 * 职责：给 hub 插件侧新开四键（G1 webServer / G2 connection / G5 storageDomain /
 * G8 workingDirectory）提供宿主侧表格与服务实现——全部在宿主体内（runtime/src/
 * host/dsh/），零新机制：每件都是「验证 + 封闭集合 + 表 + disposer」的柜台表格，
 * 插件永远只经 DshPluginContext（ctx）访问它们（铁律 3⑤：插件面唯一入口=ctx），
 * 真实 HTTP/进程外面接线不在本票（挂载前提件；对账表具名残项）。
 *
 * 每键审计日志点（业主令②，与 I-2 事件目录、I-3 审批门同一治理级别）：审计在
 * hub（context.ts）逐服务调用包裹，本件提供 DshAuditLog 存储簿（谁/哪个键/何时/
 * 结果；环形封顶防无界增长）。
 *
 * 上游合同出处（P1-HOST-API/P1-CLIENT-API 词典 + 上游源码只读参照，均为
 * DSH 0.2.2-rc.1=fcc0ad4 基线；#32 评估报告：G1/G2/G3/G5/G7/G8 合同面
 * rc.1→rc.5 零 diff）：
 *   - G1 webserver：packages/host/webserver/src/index.ts（exact/prefix、最长
 *     前缀、重复 (kind,path) 抛错、resource 只 GET/HEAD 其余 405）；
 *   - G2 connection：packages/client/connection/src/rpc-host.ts（/api 下路径
 *     段合法、methods 非空不重复仅 GET/HEAD/POST、requestRejection 401/403/
 *     undefined 栅栏）；
 *   - G5 storage-domain：packages/storage/storage-domain/src/domain.ts（KvTable
 *     同步读/持久写/写链/domain/changed；错误码 already-open/facet-unsupported/
 *     invalid-record/missing-key/closed）；
 *   - G8 working-directory：packages/session/working-directory/src/index.ts
 *     （get/ensure/set；default=Config.defaultDirectory ?? process.cwd()）。
 */
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, statSync, writeFileSync, fsyncSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { DshBridgeError } from './errors.js';

// ---------------------------------------------------------------------------
// 审计日志簿（每键审计日志点的存储面）
// ---------------------------------------------------------------------------

export interface DshCounterAuditEntry {
  seq: number;
  /** ISO 时间戳（何时）。 */
  at: string;
  /** 谁（pluginId）。 */
  pluginId: string;
  /** 哪个键 + 哪个操作（webServer.register / tools.guard / ...）。 */
  key: string;
  op: string;
  /** 结果：ok / error。 */
  outcome: 'ok' | 'error';
  /** 结果摘要（ok=关键返回面；error=错误消息）。 */
  detail?: string;
}

/** 审计点（hub 每次服务调用回调一次）。 */
export type DshCounterAuditPoint = (key: string, op: string, outcome: 'ok' | 'error', detail?: string) => void;

/** 环形封顶审计簿（柜台治理面；探针经 host.auditLogList() 断言）。 */
export class DshAuditLog {
  private readonly entries: DshCounterAuditEntry[] = [];
  private seq = 0;
  constructor(private readonly cap = 1000) {}

  push(e: Omit<DshCounterAuditEntry, 'seq' | 'at'>): DshCounterAuditEntry {
    const entry: DshCounterAuditEntry = { ...e, seq: ++this.seq, at: new Date().toISOString() };
    this.entries.push(entry);
    if (this.entries.length > this.cap) this.entries.splice(0, this.entries.length - this.cap);
    return entry;
  }

  list(): DshCounterAuditEntry[] {
    return [...this.entries];
  }
}

// ---------------------------------------------------------------------------
// G1 webServer 柜台路由表（exact/prefix、最长前缀、重复抛错、resource 405）
// ---------------------------------------------------------------------------

export type DshWebRouteKind = 'exact' | 'prefix';

/** 形态 A：Node handler 路由（任意方法）；形态 B：resource（只 GET/HEAD）。
 * req/res/request 面本柜台只存函数不触线（真实 HTTP 接线=挂载票的 serve-entry
 * 适配，本票具名残项）。 */
export interface DshWebRoute {
  kind: DshWebRouteKind;
  path: string;
  handler?: (req: unknown, res: unknown) => void | Promise<void>;
  resource?: (request: unknown, peer?: unknown) => Promise<unknown>;
}

export interface DshWebRouteRecord extends DshWebRoute {
  pluginId: string;
}

export type DshWebRouteResolution =
  | { kind: 'match'; route: DshWebRouteRecord }
  | { kind: 'method-not-allowed'; allow: 'GET, HEAD' };

const RESOURCE_METHODS = 'GET, HEAD' as const;

export class DshWebServerTable {
  private readonly routes: DshWebRouteRecord[] = [];

  /** 注册（上游 :439-452：重复 (kind,path) 直接抛；返回调用方持有的 disposer）。 */
  register(pluginId: string, route: unknown): () => void {
    const r = route as Partial<DshWebRoute> | null;
    if (typeof r !== 'object' || r === null) {
      throw new DshBridgeError('bridge_bad_decl', `webserver: register needs a route object {kind, path, handler|resource}`);
    }
    if (r.kind !== 'exact' && r.kind !== 'prefix') {
      throw new DshBridgeError('bridge_bad_decl', `webserver: route kind must be 'exact' | 'prefix', got ${JSON.stringify(r.kind)}`);
    }
    if (typeof r.path !== 'string' || !r.path.startsWith('/')) {
      throw new DshBridgeError('bridge_bad_decl', `webserver: route path must be an absolute path starting with '/', got ${JSON.stringify(r.path)}`);
    }
    const hasHandler = typeof r.handler === 'function';
    const hasResource = typeof r.resource === 'function';
    if (hasHandler === hasResource) {
      throw new DshBridgeError('bridge_bad_decl', `webserver: route ${JSON.stringify(r.path)} needs exactly one of handler (any method) or resource (GET/HEAD only)`);
    }
    if (this.routes.some((x) => x.kind === r.kind && x.path === r.path)) {
      // 上游错误文案同形：webserver: duplicate <kind> route "<path>"
      throw new DshBridgeError('bridge_bad_decl', `webserver: duplicate ${r.kind} route "${r.path}"`);
    }
    const record: DshWebRouteRecord = { pluginId, kind: r.kind, path: r.path, ...(hasHandler ? { handler: r.handler } : {}), ...(hasResource ? { resource: r.resource } : {}) };
    this.routes.push(record);
    return () => {
      const i = this.routes.indexOf(record);
      if (i >= 0) this.routes.splice(i, 1);
    };
  }

  /**
   * 路由匹配（上游 :650-664：exact 优先，其次最长 prefix；prefix p 匹配 p 和
   * p/<anything>）。resource 形态命中时非 GET/HEAD → method-not-allowed（上游
   * 405 且不读 body；HTTP 状态映射=serve-entry 接线面）。
   */
  resolve(method: string, pathname: string): DshWebRouteResolution | undefined {
    const exact = this.routes.find((r) => r.kind === 'exact' && r.path === pathname);
    if (exact) return this.resolveRoute(method, exact);
    let best: DshWebRouteRecord | undefined;
    for (const r of this.routes) {
      if (r.kind !== 'prefix') continue;
      const base = r.path.endsWith('/') ? r.path : `${r.path}/`;
      if (r.path === pathname || pathname.startsWith(base)) {
        if (best === undefined || r.path.length > best.path.length) best = r;
      }
    }
    return best ? this.resolveRoute(method, best) : undefined;
  }

  private resolveRoute(method: string, route: DshWebRouteRecord): DshWebRouteResolution {
    if (route.resource && method.toUpperCase() !== 'GET' && method.toUpperCase() !== 'HEAD') {
      return { kind: 'method-not-allowed', allow: RESOURCE_METHODS };
    }
    return { kind: 'match', route };
  }

  list(): DshWebRouteRecord[] {
    return [...this.routes];
  }

  removePlugin(pluginId: string): void {
    for (let i = this.routes.length - 1; i >= 0; i--) {
      if (this.routes[i]!.pluginId === pluginId) this.routes.splice(i, 1);
    }
  }

  clear(): void {
    this.routes.length = 0;
  }
}

// ---------------------------------------------------------------------------
// G2 connection 柜台（fetch.register exact 路由 + requestRejection 栅栏）
// ---------------------------------------------------------------------------

const API_PATH = '/api';
/** 上游 ENDPOINT_SEGMENT_PATTERN 原样（rpc-host.ts:38）。 */
const ENDPOINT_SEGMENT_PATTERN = /^[A-Za-z0-9_$.-]+$/;
const FETCH_METHODS = new Set(['GET', 'HEAD', 'POST']);

export interface DshConnectionFetchRoute {
  path: string;
  methods: string[];
  /** 缺省 'buffered'（上游默认 JSON 总量上限面=serve-entry 接线残项）。 */
  requestBody?: 'buffered' | 'streaming';
  fetch: (request: unknown) => Promise<unknown>;
}

export interface DshConnectionFetchRouteRecord {
  pluginId: string;
  path: string;
  methods: string[];
  requestBody: 'buffered' | 'streaming';
  fetch: (request: unknown) => Promise<unknown>;
}

/** loopback 主机名集（与 http-server HOST_ALLOW_BASE 同值；config.host/
 * JUSCITE_ALLOW_HOSTS 扩展面=serve-entry 接线残项——柜台进程内只知 loopback）。 */
const COUNTER_HOST_ALLOW = new Set(['127.0.0.1', 'localhost', '::1', '0.0.0.0']);

function hostHeaderName(host: unknown): string {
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

export class DshConnectionFetchTable {
  private readonly routes: DshConnectionFetchRouteRecord[] = [];

  /** exact Fetch 路由注册（上游 assertFetchRoute 同判：/api 下、段合法、
   * methods 非空不重复、闭集 GET/HEAD/POST；requestBody buffered|streaming）。 */
  register(pluginId: string, route: unknown): () => void {
    const r = route as Partial<DshConnectionFetchRoute> | null;
    if (typeof r !== 'object' || r === null) {
      throw new DshBridgeError('bridge_bad_decl', `connection: fetch.register needs a route {path, methods, requestBody?, fetch}`);
    }
    const endpoint = endpointFromPath(r.path);
    if (endpoint === undefined) {
      // 上游错误文案同形：connection: invalid exact Fetch route "<path>"
      throw new DshBridgeError('bridge_bad_decl', `connection: invalid exact Fetch route ${JSON.stringify(r.path)} (must be an absolute path under ${API_PATH}/ with legal segments)`);
    }
    if (!Array.isArray(r.methods) || r.methods.length === 0) {
      throw new DshBridgeError('bridge_bad_decl', `connection: exact Fetch route ${JSON.stringify(r.path)} declares no methods`);
    }
    const methods = r.methods.map((m) => String(m).toUpperCase());
    if (new Set(methods).size !== methods.length) {
      throw new DshBridgeError('bridge_bad_decl', `connection: exact Fetch route ${JSON.stringify(r.path)} repeats a method`);
    }
    for (const m of methods) {
      if (!FETCH_METHODS.has(m)) {
        throw new DshBridgeError('bridge_bad_decl', `connection: exact Fetch route ${JSON.stringify(r.path)} method ${JSON.stringify(m)} is outside the closed set GET/HEAD/POST`);
      }
    }
    if (r.requestBody !== undefined && r.requestBody !== 'buffered' && r.requestBody !== 'streaming') {
      throw new DshBridgeError('bridge_bad_decl', `connection: exact Fetch route ${JSON.stringify(r.path)} requestBody must be 'buffered' | 'streaming'`);
    }
    if (typeof r.fetch !== 'function') {
      throw new DshBridgeError('bridge_bad_decl', `connection: exact Fetch route ${JSON.stringify(r.path)} needs a fetch(request) handler`);
    }
    if (this.routes.some((x) => x.path === r.path)) {
      throw new DshBridgeError('bridge_bad_decl', `connection: duplicate exact Fetch route ${JSON.stringify(r.path)}`);
    }
    const record: DshConnectionFetchRouteRecord = { pluginId, path: r.path!, methods, requestBody: r.requestBody ?? 'buffered', fetch: r.fetch };
    this.routes.push(record);
    return () => {
      const i = this.routes.indexOf(record);
      if (i >= 0) this.routes.splice(i, 1);
    };
  }

  /** 路由分派查询（exact 唯一命中；无 → undefined）。 */
  resolve(pathname: string): DshConnectionFetchRouteRecord | undefined {
    return this.routes.find((r) => r.path === pathname);
  }

  /**
   * Host/Origin 栅栏的柜台侧（上游 requestRejection 返回 401/403/undefined）：
   * 本柜台进程内可判=Host 头 loopback 栅栏（DNS rebinding 名恒 403）。401 认证
   * 面（上游 cookie/主仓 bearer）不可进程内判定 → 具名残项（serve-entry 接线
   * 时并入 http-server isAllowedHost/isAuthorized 同源栅栏）。入参收 request
   * 形（{headers}，上游 ConnectionTrustRequest 同形）或裸 headers 表。
   */
  requestRejection(request: unknown): 403 | 401 | undefined {
    const headers = ((request as { headers?: unknown } | null | undefined)?.headers ?? request) as { host?: unknown } | undefined;
    const host = headers?.host;
    const name = hostHeaderName(host);
    if (!name || !COUNTER_HOST_ALLOW.has(name)) return 403;
    return undefined;
  }

  list(): DshConnectionFetchRouteRecord[] {
    return [...this.routes];
  }

  removePlugin(pluginId: string): void {
    for (let i = this.routes.length - 1; i >= 0; i--) {
      if (this.routes[i]!.pluginId === pluginId) this.routes.splice(i, 1);
    }
  }

  clear(): void {
    this.routes.length = 0;
  }
}

/** 上游 endpointFromPath 转写（rpc-host.ts:361-370；API_PATH='/api'）。 */
function endpointFromPath(path: unknown): string | undefined {
  if (typeof path !== 'string' || !path.startsWith(`${API_PATH}/`)) return undefined;
  const endpoint = path.slice(API_PATH.length + 1);
  const segments = endpoint.split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..' || !ENDPOINT_SEGMENT_PATTERN.test(segment))) {
    return undefined;
  }
  return endpoint;
}

// ---------------------------------------------------------------------------
// G5 storageDomain 柜台（domain 打开/KvTable/写链/原子落盘/changed 回调）
// ---------------------------------------------------------------------------

export type DshStorageErrorCode = 'already-open' | 'facet-unsupported' | 'invalid-record' | 'missing-key' | 'closed';

/** 稳定错误码（上游 README 错误码闭集）。 */
export class DshStorageError extends Error {
  constructor(
    readonly code: DshStorageErrorCode,
    message: string,
  ) {
    super(`[${code}] ${message}`);
    this.name = 'DshStorageError';
  }
}

export interface DshDomainDef {
  name: string;
  version: number;
  /** 表名 → 表描述（{schema: {parse}} 或裸 {parse}；parse=zod 同款校验函数，
   * 插件侧 zod 对象经 shim 原样透传，宿主只调用 parse——不引 zod 依赖）。 */
  tables: Record<string, unknown>;
}

export interface DshDomainChangedEvent {
  domain: string;
  table: string;
  op: 'put' | 'delete' | 'deleteMany' | 'update';
  keys: string[];
}

export interface DshDomainTable {
  get(key: string): unknown;
  entries(): IterableIterator<[string, unknown]>;
  keys(): IterableIterator<string>;
  readonly size: number;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<boolean>;
  deleteMany(keys: readonly string[]): Promise<number>;
  update(key: string, fn: (current: unknown) => unknown): Promise<unknown>;
}

export interface DshDomainHandle {
  readonly name: string;
  table(name: string): DshDomainTable;
  /** 进程内 changed 回调（上游 domain/changed 只在进程内可见；不入 32 kind
   * 总线目录——I-2 收紧，具名残项）。 */
  onChanged(cb: (ev: DshDomainChangedEvent) => void): () => void;
  /** 关闭：拒新写、排空写链、释放单例（上游调用方持有句柄必须自己关）。 */
  close(): Promise<void>;
}

const DOMAIN_NAME_PATTERN = /^[a-z][a-z0-9_]*$/;
/** 落盘文件格式版本（与 domain spec version 分离）。 */
const FILE_FORMAT_VERSION = 1;

interface DshStoredFile {
  fileFormat: number;
  domain: string;
  domainVersion: number;
  tables: Record<string, Record<string, unknown>>;
}

function atomicWriteJson(file: string, data: unknown): void {
  const tmp = `${file}.tmp-${process.pid}-${++atomicWriteSeq}`;
  const text = JSON.stringify(data, null, 2);
  const fd = openSync(tmp, 'w');
  try {
    writeFileSync(fd, text, 'utf8');
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, file);
}
let atomicWriteSeq = 0;

class OpenDomain implements DshDomainHandle {
  readonly name: string;
  private readonly tables = new Map<string, { validator: (v: unknown) => unknown; rows: Map<string, unknown>; handle: DshDomainTable }>();
  private readonly listeners: Array<(ev: DshDomainChangedEvent) => void> = [];
  private chain: Promise<void> = Promise.resolve();
  private closed = false;
  private readonly file: string;
  private readonly domainVersion: number;

  constructor(
    def: DshDomainDef,
    readonly pluginId: string,
    private readonly registry: DshStorageDomains,
  ) {
    this.name = def.name;
    this.domainVersion = def.version;
    this.file = join(registry.root, `${def.name}.json`);
    // 已落盘状态加载（内存权威从介质恢复；坏文件=具名失败不静默重置）
    let rowsByTable: Record<string, Record<string, unknown>> = {};
    if (existsSync(this.file)) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(readFileSync(this.file, 'utf8'));
      } catch (err) {
        throw new Error(`storage: domain file ${this.file} is not valid JSON: ${String((err as Error)?.message ?? err)}`);
      }
      const f = parsed as DshStoredFile;
      if (typeof f !== 'object' || f === null || f.fileFormat !== FILE_FORMAT_VERSION || f.domain !== def.name || typeof f.tables !== 'object' || f.tables === null) {
        throw new Error(`storage: domain file ${this.file} does not match the expected {fileFormat:${FILE_FORMAT_VERSION}, domain, domainVersion, tables} shape (named refusal, not silent reset)`);
      }
      rowsByTable = f.tables;
    }
    for (const [t, desc] of Object.entries(def.tables)) {
      const validator = extractValidator(desc);
      if (validator === undefined) {
        throw new DshBridgeError('bridge_bad_decl', `domain ${def.name} table ${t}: schema without a parse() function is not supported (upstream validates records via zod parse; declare tables as {schema: zodObject} or {parse})`);
      }
      const rows = new Map<string, unknown>(Object.entries(rowsByTable[t] ?? {}));
      const self = this;
      const handle: DshDomainTable = {
        get(key) {
          self.assertOpen();
          return rows.get(key);
        },
        entries() {
          self.assertOpen();
          return rows.entries();
        },
        keys() {
          self.assertOpen();
          return rows.keys();
        },
        get size() {
          self.assertOpen();
          return rows.size;
        },
        put: (key, value) =>
          // 校验在写链槽位求值（拒绝=异步 rejected，稳定错误码 invalid-record）
          self.write(t, 'put', [key], (draft) => {
            draft[key] = self.validate(t, validator, value);
            return true;
          }).then(() => undefined),
        delete: (key) =>
          self.write(t, 'delete', [key], (draft) => {
            if (!(key in draft)) return null; // 缺席=false：不写盘不发事件（上游 :66-73）
            delete draft[key];
            return true;
          }).then((applied) => applied !== null),
        deleteMany: (keys) =>
          self.write(t, 'deleteMany', [...keys], (draft) => {
            const present = keys.filter((k) => k in draft);
            if (present.length === 0) return null; // 一个写槽批量删；全缺席=无写无事件
            for (const k of present) delete draft[k];
            return present.length;
          }).then((n) => (n === null ? 0 : n)),
        update: (key, fn) =>
          self.write(t, 'update', [key], (draft) => {
            if (!(key in draft)) {
              throw new DshStorageError('missing-key', `domain ${self.name} table ${t}: update of missing key ${JSON.stringify(key)}`);
            }
            const next = self.validate(t, validator, fn(draft[key]));
            draft[key] = next;
            return next;
          }),
      };
      this.tables.set(t, { validator, rows, handle });
    }
  }

  table(name: string): DshDomainTable {
    this.assertOpen();
    const t = this.tables.get(name);
    if (!t) {
      // 未声明表名（上游类型面阻止；运行时具名拒，归 facet 闭集）
      throw new DshStorageError('facet-unsupported', `table ${JSON.stringify(name)} is not declared in domain ${this.name}`);
    }
    return t.handle;
  }

  onChanged(cb: (ev: DshDomainChangedEvent) => void): () => void {
    if (typeof cb !== 'function') {
      throw new DshBridgeError('bridge_bad_decl', `domain ${this.name}: onChanged needs a callback`);
    }
    this.listeners.push(cb);
    return () => {
      const i = this.listeners.indexOf(cb);
      if (i >= 0) this.listeners.splice(i, 1);
    };
  }

  async close(): Promise<void> {
    this.markClosed();
    await this.chain; // 排空已排队写（其事件仍发）
    this.registry.forget(this.name);
  }

  /** disposeAll 用的即时退役（不 await 排空；已排队写自行完成）。 */
  markClosed(): void {
    this.closed = true;
    this.listeners.length = 0;
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new DshStorageError('closed', `domain ${this.name} is closed`);
    }
  }

  private validate(t: string, validator: (v: unknown) => unknown, value: unknown): unknown {
    let parsed: unknown;
    try {
      parsed = validator(value);
    } catch (err) {
      throw new DshStorageError('invalid-record', `domain ${this.name} table ${t}: record rejected by schema: ${String((err as Error)?.message ?? err)}`);
    }
    return this.assertRecord(t, parsed);
  }

  private assertRecord(t: string, parsed: unknown): unknown {
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new DshStorageError('invalid-record', `domain ${this.name} table ${t}: records are plain objects, schema parse produced ${typeof parsed}`);
    }
    return parsed;
  }

  /** 写链唯一入口：mutate 在队列槽位读当前 draft（并发更新不交错），落盘
   * 成功先于内存变异（写失败内存不动，上游 durability-first 同序），然后发
   * changed。mutate 返回 null=无操作（delete 缺席/deleteMany 全缺席：不写盘
   * 不发事件）；返回值=调用方结果（delete:boolean / deleteMany:number /
   * update:next record）。 */
  private write<R>(t: string, op: DshDomainChangedEvent['op'], keys: string[], mutate: (draft: Record<string, unknown>) => R | null): Promise<R> {
    this.assertOpen();
    const job = async (): Promise<R> => {
      const table = this.tables.get(t)!;
      const draft: Record<string, unknown> = Object.fromEntries(table.rows);
      const result = mutate(draft);
      if (result === null) return null as R;
      const stored: DshStoredFile = { fileFormat: FILE_FORMAT_VERSION, domain: this.name, domainVersion: this.domainVersion, tables: {} };
      for (const [name, entry] of this.tables) stored.tables[name] = Object.fromEntries(entry.rows);
      stored.tables[t] = draft;
      atomicWriteJson(this.file, stored); // durability first
      table.rows.clear();
      for (const [k, v] of Object.entries(draft)) table.rows.set(k, v);
      this.emit({ domain: this.name, table: t, op, keys });
      return result;
    };
    const run = this.chain.then(job);
    this.chain = run.then(() => undefined, () => undefined); // 单条失败不堵后续写
    return run;
  }

  private emit(ev: DshDomainChangedEvent): void {
    for (const cb of [...this.listeners]) {
      try {
        cb(ev);
      } catch (err) {
        // 监听器异常不回滚已提交状态（上游 commit 后 notice 失败仅告警同序）
        console.warn(`[dsh-counter] domain ${this.name} changed listener threw: ${String((err as Error)?.message ?? err)}`);
      }
    }
  }
}

function extractValidator(desc: unknown): ((v: unknown) => unknown) | undefined {
  if (typeof desc !== 'object' || desc === null) return undefined;
  const d = desc as { parse?: unknown; schema?: { parse?: unknown } };
  if (typeof d.parse === 'function') return d.parse as (v: unknown) => unknown;
  if (d.schema && typeof d.schema === 'object' && typeof d.schema.parse === 'function') return d.schema.parse as (v: unknown) => unknown;
  return undefined;
}

/** domain 全局单例注册表（同 name 二次 open=already-open；close 后可再开）。 */
export class DshStorageDomains {
  readonly root: string;
  private readonly openMap = new Map<string, OpenDomain>();

  constructor(dataDir: string) {
    this.root = join(dataDir, 'dsh-plugins', 'storages');
    mkdirSync(this.root, { recursive: true });
  }

  async open(pluginId: string, def: unknown): Promise<DshDomainHandle> {
    const d = def as Partial<DshDomainDef> | null;
    if (typeof d !== 'object' || d === null) {
      throw new DshBridgeError('bridge_bad_decl', `storageDomain.open needs a domain definition {name, version, tables}`);
    }
    if (typeof d.name !== 'string' || !DOMAIN_NAME_PATTERN.test(d.name)) {
      throw new DshBridgeError('bridge_bad_decl', `domain name ${JSON.stringify(d?.name)} must match ^[a-z][a-z0-9_]*$ (upstream unit-name rule)`);
    }
    if (typeof d.version !== 'number' || !Number.isFinite(d.version)) {
      throw new DshBridgeError('bridge_bad_decl', `domain ${d.name}: version must be a number`);
    }
    if (typeof d.tables !== 'object' || d.tables === null || Array.isArray(d.tables)) {
      throw new DshBridgeError('bridge_bad_decl', `domain ${d.name}: tables must be a map of table descriptors`);
    }
    const existing = this.openMap.get(d.name);
    if (existing) {
      throw new DshStorageError('already-open', `domain ${d.name} is already open (opened by ${existing.pluginId})`);
    }
    const domain = new OpenDomain(d as DshDomainDef, pluginId, this);
    this.openMap.set(d.name, domain);
    return domain;
  }

  forget(name: string): void {
    this.openMap.delete(name);
  }

  closePlugin(pluginId: string): void {
    for (const [name, domain] of [...this.openMap]) {
      if (domain.pluginId === pluginId) {
        domain.markClosed();
        this.openMap.delete(name);
      }
    }
  }

  closeAll(): void {
    for (const domain of this.openMap.values()) domain.markClosed();
    this.openMap.clear();
  }

  openNames(): string[] {
    return [...this.openMap.keys()];
  }
}

// ---------------------------------------------------------------------------
// G8 workingDirectory 柜台（每线程 cwd：get/ensure/set + 落盘）
// ---------------------------------------------------------------------------

interface DshWorkingDirectoryFile {
  fileFormat: number;
  threads: Record<string, string>;
}

export class DshWorkingDirectoryStore {
  private readonly threads = new Map<string, string>();
  private readonly file: string;
  readonly defaultDirectory: string;

  constructor(dataDir: string, defaultDirectory?: string) {
    this.defaultDirectory = defaultDirectory ?? process.cwd();
    if (!isAbsolute(this.defaultDirectory)) {
      throw new Error(`working-directory: defaultDirectory must be absolute, got ${this.defaultDirectory}`);
    }
    this.file = join(dataDir, 'dsh-plugins', 'working-directory.json');
    mkdirSync(join(dataDir, 'dsh-plugins'), { recursive: true });
    if (existsSync(this.file)) {
      try {
        const f = JSON.parse(readFileSync(this.file, 'utf8')) as DshWorkingDirectoryFile;
        if (typeof f === 'object' && f !== null && f.fileFormat === 1 && typeof f.threads === 'object' && f.threads !== null) {
          for (const [id, cwd] of Object.entries(f.threads)) this.threads.set(id, cwd);
        }
      } catch {
        // 落盘恢复失败 → 回落缺省（内存权威重建），不拦启动
      }
    }
  }

  /** 只读当前值（上游 get(session)：无 I/O；未提交线程回落 default）。 */
  get(threadId: string): string {
    return this.threads.get(threadId) ?? this.defaultDirectory;
  }

  /** 校验当前目录并在消失时回退（上游 ensure：校验/回退并记录变更）。
   * 回退目标=缺省目录（主仓无 session.header.cwd 等价「原始项目目录」字段——
   * 具名残项，对账表 G8 注记）。 */
  ensure(threadId: string): string {
    const current = this.get(threadId);
    if (this.isDirectory(current)) return current;
    if (!this.isDirectory(this.defaultDirectory)) {
      throw new Error(`working-directory: committed directory ${current} disappeared and the default directory ${this.defaultDirectory} is not available`);
    }
    this.commit(threadId, this.defaultDirectory);
    return this.defaultDirectory;
  }

  /** 变更一线程目录（绝对路径或相对当前；必须存在且为目录——上游语义）。
   * working-directory/change 事件面不入 32 kind 目录（I-2），记录走柜台审计。 */
  set(threadId: string, path: string): string {
    if (typeof path !== 'string' || !path.trim()) {
      throw new DshBridgeError('bridge_bad_decl', `workingDirectory.set needs a non-empty path string`);
    }
    const current = this.get(threadId);
    const resolved = isAbsolute(path) ? path : resolve(current, path);
    if (!this.isDirectory(resolved)) {
      throw new Error(`working-directory: ${resolved} is not a directory (cwd unchanged)`);
    }
    this.commit(threadId, resolved);
    return resolved;
  }

  private isDirectory(path: string): boolean {
    try {
      return statSync(path).isDirectory();
    } catch {
      return false;
    }
  }

  private commit(threadId: string, cwd: string): void {
    this.threads.set(threadId, cwd);
    const f: DshWorkingDirectoryFile = { fileFormat: 1, threads: Object.fromEntries(this.threads) };
    atomicWriteJson(this.file, f);
  }

  clear(): void {
    this.threads.clear();
  }
}
