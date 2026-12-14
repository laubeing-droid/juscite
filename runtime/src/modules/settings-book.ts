/**
 * C3 剩余·乙批 · M16 设置 / 凭据 / 提供方（port-plan §5.3 M16：13 通道 ◐13；
 * 目标落点「settings 模块 + host.keychain（密文真源）」）。
 *
 * 通道映射（§3.2 M16 #152-164 → 本模块 13 条路由）：
 *   settings:secrets:set            → POST   /secrets/:name
 *   settings:secrets:get            → GET    /secrets/:name
 *   settings:secrets:list           → GET    /secrets
 *   settings:provider:get           → GET    /provider
 *   settings:provider:set           → POST   /provider
 *   settings:provider:added:list    → GET    /providers/added
 *   settings:provider:added:add     → POST   /providers/added
 *   settings:provider:added:remove  → DELETE /providers/added/:id
 *   settings:provider:custom:list   → GET    /providers/custom
 *   settings:provider:custom:models → GET    /providers/custom/:id/models
 *   settings:provider:custom:add    → POST   /providers/custom
 *   settings:provider:custom:update → PATCH  /providers/custom/:id
 *   settings:provider:custom:remove → DELETE /providers/custom/:id
 *
 * 密钥语义（port-plan M16 数据边界原文「密钥密文经 host.keychain」）：
 *   runtime 单进程内没有壳的 safeStorage——host.keychain capability 不可达时
 *   secrets set/get 具名 503 fail-closed（「明文凭据」是发现 2 的还债项，
 *   本模块绝不提供明文落库的退路）；secrets:list 不抛——回 {items:[],
 *   keychain:'unavailable'} 具名空表（has/status 不解密语义的关闭态投影）。
 *   请求携带 apiKey 字段的 provider 行同样具名拒绝落库（密钥面只属于
 *   host.keychain / K2 env，DB 无明文是探针字节级负向断言）。
 *   批2-03（issue #14）：宿主装配经 setKeychain 注入壳↔runtime 密文桥 face
 *   （stdio IPC RPC → 壳 safeStorage SecretStore，server/keychain-bridge.ts）
 *   后，secrets set = keychain.set 真存、secrets get = keychain.get 存在性
 *   投影（值永不出本面）；缺省（无壳 standalone）仍 503 fail-closed。
 *
 * 出站过闸（§5.3 M16 复用行 + M21 回写「出站点全量过闸」）：custom:models
 * 的远端探测（GET <baseUrl>/models）经宿主装配 isOffline 回调——离线具名
 * 503 拒绝；fetcher 经工厂注入（探针用 stub，不发起真实外呼）。
 *
 * R3 边界：provider 元数据唯一真源 = 本模块 DB（无明文密钥）；旧内核配置文件
 * （opencode.json）单写面已随 #165 S2 清退退役（Pi 单核无内核配置文件——模型/
 * 凭据经设置权威快照与宿主装配注入；原 port-plan M16「opencode.json 由 runtime
 * 生成」迁移事项随之了结）。本模块不写任何内核配置文件（原防误用口径保留）。
 *
 * 契约四件套：name / Config / inject / apply。路由 I-1 前缀
 * /v1/juscite.settings.book/。
 */
import { defaults, mergePreferences, type Personalisation } from './mike-personalisation/preferences.js';
import { randomUUID } from 'node:crypto';
import { MODEL_STREAM_CONCURRENCY } from '../delegate/model-admission.js';
import { MODEL_PROBE_TIMEOUT_MS, type ModelProbeResult } from '../delegate/model-probe.js';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHostError, ModuleHost, ServiceRegistry } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';

export const SETTINGS_MODULE_NAME = 'juscite.settings.book';

/** 远端模型探测超时（外边界防御；探测失败具名，不假成功）。 */
export const SETTINGS_MODELS_PROBE_TIMEOUT_MS = 8_000;

export interface ProviderAddedRow {
  id: string;
  label: string;
  baseUrl: string;
  enabled: boolean;
  createdAt: number;
}

export interface ProviderCustomRow {
  id: string;
  label: string;
  baseUrl: string;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface SettingsPrimary {
  providerId: string | null;
  updatedAt: number | null;
}

export type SettingsAuditAppend = (input: { threadId?: string; kind: string; subject?: string; payload?: unknown }) => unknown;
export type SettingsIsOffline = () => boolean;
export type SettingsFetcher = (url: string, init?: { timeoutMs: number }) => Promise<{ status: number; bodyText: string }>;

export class SettingsStore {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS provider_added (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        base_url TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS provider_custom (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        base_url TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS settings_kv (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
  }

  // ---- added ----

  addAdded(input: { label: string; baseUrl: string; enabled?: boolean }): ProviderAddedRow {
    const row: ProviderAddedRow = {
      id: `prov_${randomUUID()}`,
      label: input.label,
      baseUrl: input.baseUrl,
      enabled: input.enabled ?? true,
      createdAt: Date.now(),
    };
    this.db
      .prepare('INSERT INTO provider_added (id, label, base_url, enabled, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(row.id, row.label, row.baseUrl, row.enabled ? 1 : 0, row.createdAt);
    return row;
  }

  listAdded(): ProviderAddedRow[] {
    return (this.db.prepare('SELECT * FROM provider_added ORDER BY created_at DESC, id').all() as any[]).map(rowToAdded);
  }

  getAdded(id: string): ProviderAddedRow | undefined {
    const r = this.db.prepare('SELECT * FROM provider_added WHERE id = ?').get(id) as any;
    return r ? rowToAdded(r) : undefined;
  }

  removeAdded(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM provider_added WHERE id = ?').run(id).changes) > 0;
  }

  // ---- custom ----

  addCustom(input: { label: string; baseUrl: string; enabled?: boolean }): ProviderCustomRow {
    const now = Date.now();
    const row: ProviderCustomRow = {
      id: `cprov_${randomUUID()}`,
      label: input.label,
      baseUrl: input.baseUrl,
      enabled: input.enabled ?? true,
      createdAt: now,
      updatedAt: now,
    };
    this.db
      .prepare('INSERT INTO provider_custom (id, label, base_url, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(row.id, row.label, row.baseUrl, row.enabled ? 1 : 0, row.createdAt, row.updatedAt);
    return row;
  }

  listCustom(): ProviderCustomRow[] {
    return (this.db.prepare('SELECT * FROM provider_custom ORDER BY created_at DESC, id').all() as any[]).map(rowToCustom);
  }

  getCustom(id: string): ProviderCustomRow | undefined {
    const r = this.db.prepare('SELECT * FROM provider_custom WHERE id = ?').get(id) as any;
    return r ? rowToCustom(r) : undefined;
  }

  updateCustom(id: string, patch: { label?: string; baseUrl?: string; enabled?: boolean }): ProviderCustomRow | undefined {
    const cur = this.getCustom(id);
    if (!cur) return undefined;
    const next = {
      label: patch.label ?? cur.label,
      baseUrl: patch.baseUrl ?? cur.baseUrl,
      enabled: patch.enabled ?? cur.enabled,
    };
    this.db
      .prepare('UPDATE provider_custom SET label = ?, base_url = ?, enabled = ?, updated_at = ? WHERE id = ?')
      .run(next.label, next.baseUrl, next.enabled ? 1 : 0, Date.now(), id);
    return this.getCustom(id);
  }

  removeCustom(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM provider_custom WHERE id = ?').run(id).changes) > 0;
  }

  getPersonalisation(): Personalisation {
    const row = this.db.prepare("SELECT value FROM settings_kv WHERE key='personalisation'").get() as { value: string } | undefined;
    return row ? JSON.parse(row.value) : defaults();
  }

  patchPersonalisation(patch: unknown, expectedRevision?: number): Personalisation {
    return this.db.transaction(() => {
      const current = this.getPersonalisation();
      if (expectedRevision !== undefined && expectedRevision !== current.revision) {
        throw new RuntimeApiError('conflict', 'personalisation_changed', 409);
      }
      const next = mergePreferences(current, patch);
      this.db.prepare("INSERT INTO settings_kv(key,value) VALUES ('personalisation',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(next));
      return this.getPersonalisation();
    }).immediate();
  }

  // ---- primary KV ----

  getPrimary(): SettingsPrimary {
    const r = this.db.prepare(`SELECT value FROM settings_kv WHERE key = 'primary'`).get() as { value: string } | undefined;
    return { providerId: r ? r.value : null, updatedAt: null };
  }

  setPrimary(providerId: string | null): void {
    this.db
      .prepare(`INSERT INTO settings_kv (key, value) VALUES ('primary', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
      .run(providerId);
  }

  counts(): { added: number; custom: number } {
    return {
      added: Number((this.db.prepare('SELECT COUNT(*) AS n FROM provider_added').get() as { n: number }).n),
      custom: Number((this.db.prepare('SELECT COUNT(*) AS n FROM provider_custom').get() as { n: number }).n),
    };
  }

  close(): void {
    this.db.close();
  }
}

function rowToAdded(r: any): ProviderAddedRow {
  return { id: r.id, label: r.label, baseUrl: r.base_url, enabled: r.enabled === 1, createdAt: r.created_at };
}

function rowToCustom(r: any): ProviderCustomRow {
  return { id: r.id, label: r.label, baseUrl: r.base_url, enabled: r.enabled === 1, createdAt: r.created_at, updatedAt: r.updated_at };
}

/** 明文密钥字段拒绝面：请求体出现 apiKey/api_key/key 且非空 → 具名 503
 * （keychain 不可达，密钥永不落本库——发现 2 还债的负向防线）。 */
function rejectPlaintextSecret(b: Record<string, unknown>): void {
  for (const k of ['apiKey', 'api_key', 'apikey', 'secret', 'token']) {
    if (b[k] !== undefined && b[k] !== null && String(b[k]).length > 0) {
      throw new RuntimeApiError(
        'capability_unavailable',
        `provider rows never carry plaintext credential fields ("${k}"); secrets go through host.keychain (shell safeStorage, B0-R3) or provider env - plaintext storage is the debt being repaid, not a fallback`,
        503,
      );
    }
  }
}

function requireBaseUrl(b: Record<string, unknown>): string {
  const raw = typeof b.baseUrl === 'string' ? b.baseUrl.trim() : '';
  if (!raw || !/^https?:\/\//i.test(raw)) {
    throw new RuntimeApiError('validation_error', 'provider needs a http(s) baseUrl', 400);
  }
  return raw;
}

// ---------------------------------------------------------------------------
// 模块四件套（Cordis 形状：name / Config / inject / apply）
// ---------------------------------------------------------------------------

export interface SettingsModuleHandle {
  module: RuntimeModule;
  store: SettingsStore;
  setAuditAppend(fn: SettingsAuditAppend): void;
  setIsOffline(fn: SettingsIsOffline): void;
  setFetcher(fn: SettingsFetcher): void;
  /** keychain 达席（B0-R3 壳链可达时由宿主装配注入；缺省 null = 关闭态）。
   * 批2-03：缝升级为真存取两操作（原 `(name)=>string|null` 只能探在、
   * POST secrets 存值会被丢弃——positive 化必须真写壳侧 safeStorage）。 */
  setKeychain(fn: SettingsKeychain | null): void;
}

/** host.keychain 达席形状（宿主装配注入；生产实现 = 密文桥 face
 * server/keychain-bridge.ts 的结构化子集）。get/set = secrets 面的最小存取
 * 语义（值只在壳侧 safeStorage 密文落盘，本面只回存在性投影）。 */
export type SettingsKeychain = {
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
};

type SettingsBookDeps = { modelAuth?: import('../credentials/auth-interaction-service.js').AuthInteractionService; dbPath: string; probe?: (count: number, signal: AbortSignal) => Promise<ModelProbeResult> };

export function createSettingsBookModule(deps: SettingsBookDeps): SettingsModuleHandle {
  let running = false;
  let lastResult: ModelProbeResult | null = null;
  const store = new SettingsStore(deps.dbPath);
  let auditAppend: SettingsAuditAppend | null = null;
  let isOffline: SettingsIsOffline = () => false;
  let fetcher: SettingsFetcher = async (url, init) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(init?.timeoutMs ?? SETTINGS_MODELS_PROBE_TIMEOUT_MS) });
    return { status: res.status, bodyText: await res.text() };
  };
  let keychain: SettingsKeychain | null = null;

  const module: RuntimeModule = {
    name: SETTINGS_MODULE_NAME,
    inject: [],
    apply(ctx: ModuleContext): void {
      ctx.capabilities.register({
        id: 'juscite.settings.book.providers',
        title: 'Provider registry (metadata only; secrets via host.keychain)',
        executor: 'runtime',
        scope: 'ui',
        policy: 'auto',
        state: { status: 'available', enabled: true },
      });

      const preferences = '/v1/juscite.settings.book/personalisation';
      ctx.routes.register({
        method: 'GET', path: preferences,
        handler: async (_req, _match, _body, res) => {
          res.setHeader('Cache-Control', 'no-store');
          return store.getPersonalisation();
        },
      });
      ctx.routes.register({
        method: 'PATCH', path: preferences,
        handler: async (_req, _match, body, res) => {
          res.setHeader('Cache-Control', 'no-store');
          const input = body as { patch?: unknown; expectedRevision?: number } | undefined;
          return store.patchPersonalisation(input?.patch, input?.expectedRevision);
        },
      });

      const probePath = '/v1/juscite.settings.book/model-concurrency-test';
      ctx.routes.register({
        method: 'GET',
        path: probePath,
        handler: () => ({ limit: MODEL_STREAM_CONCURRENCY, running, lastResult }),
      });
      ctx.routes.register({
        method: 'POST',
        path: probePath,
        handler: async (_req, _match, body, res) => {
          const count = (body as { count?: number } | undefined)?.count;
          if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > 100) {
            throw new RuntimeApiError('validation_error', 'count must be an integer from 1 to 100', 400);
          }
          if (count !== MODEL_STREAM_CONCURRENCY || running) {
            throw new RuntimeApiError('conflict', running ? 'model_probe_running' : 'model_probe_limit_mismatch', 409);
          }
          if (!deps.probe) throw new RuntimeApiError('capability_unavailable', 'model_not_configured', 503);
          if (isOffline()) throw new RuntimeApiError('capability_unavailable', 'model_probe_offline', 503);
          const cancellation = new AbortController();
          const onClose = (): void => cancellation.abort();
          res.once('close', onClose);
          running = true;
          try {
            lastResult = await deps.probe(count, AbortSignal.any([cancellation.signal, AbortSignal.timeout(MODEL_PROBE_TIMEOUT_MS)]));
            return lastResult;
          } finally {
            res.off('close', onClose);
            running = false;
          }
        },
      });

      const requireKeychain = (): void => {
        if (!keychain) {
          throw new RuntimeApiError(
            'capability_unavailable',
            'host.keychain is not reachable from this runtime process (shell safeStorage owns the ciphertext; B0-R3); secrets set/get stays fail-closed instead of storing plaintext',
            503,
          );
        }
      };

      // ---- secrets（keychain 不可达 = 具名 503；list = 具名空表；
      // 批2-03 注入后 set = keychain.set 真存壳侧 safeStorage） ----
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.settings.book/secrets/:name',
        handler: async (_req, match, body) => {
          requireKeychain();
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b.value !== 'string' || !b.value) {
            throw new RuntimeApiError('validation_error', 'secret needs a non-empty string value', 400);
          }
          if (/^(modelAuth\.|plugins\.juscite\.bridge\.juscite-workspace\.workspace\.connectors\.)/.test(match.params.name ?? ''))
            throw new RuntimeApiError('validation_error', 'reserved_credential', 400);
          await keychain!.set(match.params.name ?? '', b.value);
          return { name: match.params.name, stored: true, keychain: 'available' };
        },
      });
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.settings.book/secrets/:name',
        handler: async (_req, match) => {
          requireKeychain();
          const v = await keychain!.get(match.params.name ?? '');
          return { name: match.params.name, present: v !== null, keychain: 'available' };
        },
      });
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.settings.book/secrets',
        handler: () => ({ items: [], keychain: keychain ? 'available' : 'unavailable', note: 'has/status only - values never decrypt through this face' }),
      });

      // ---- provider 聚合（settings:provider:get / set） ----
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.settings.book/provider',
        handler: () => {
          const primary = store.getPrimary();
          const counts = store.counts();
          return { primary, counts, keychain: keychain ? 'available' : 'unavailable' };
        },
      });
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.settings.book/provider',
        handler: (_req, _match, body) => {
          const b = (body ?? {}) as Record<string, unknown>;
          if (typeof b.providerId !== 'string' || !b.providerId.trim()) {
            throw new RuntimeApiError('validation_error', 'provider set needs a non-empty string providerId', 400);
          }
          const known = store.getAdded(b.providerId.trim()) ?? store.getCustom(b.providerId.trim());
          if (!known) throw new RuntimeApiError('not_found', `provider not in registry: ${b.providerId}`, 404);
          store.setPrimary(b.providerId.trim());
          auditAppend?.({ kind: 'settings_primary_provider_set', subject: b.providerId.trim(), payload: {} });
          return { primary: { providerId: b.providerId.trim(), updatedAt: Date.now() } };
        },
      });

      // ---- providers/added ----
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.settings.book/providers/added',
        handler: () => ({ providers: store.listAdded(), count: store.counts().added }),
      });
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.settings.book/providers/added',
        handler: (_req, _match, body) => {
          const b = (body ?? {}) as Record<string, unknown>;
          rejectPlaintextSecret(b);
          if (typeof b.label !== 'string' || !b.label.trim()) {
            throw new RuntimeApiError('validation_error', 'provider needs a non-empty string label', 400);
          }
          const row = store.addAdded({ label: b.label.trim(), baseUrl: requireBaseUrl(b), ...(b.enabled === false ? { enabled: false } : {}) });
          auditAppend?.({ kind: 'settings_provider_added', subject: row.id, payload: { label: row.label } });
          return row;
        },
      });
      ctx.routes.register({
        method: 'DELETE',
        path: '/v1/juscite.settings.book/providers/added/:id',
        handler: (_req, match) => {
          const ok = store.removeAdded(match.params.id ?? '');
          if (!ok) throw new RuntimeApiError('not_found', `added provider not found: ${match.params.id}`, 404);
          auditAppend?.({ kind: 'settings_provider_added_removed', subject: match.params.id ?? '', payload: {} });
          return { removed: true, id: match.params.id };
        },
      });

      // ---- providers/custom ----
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.settings.book/providers/custom',
        handler: () => ({ providers: store.listCustom(), count: store.counts().custom }),
      });
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.settings.book/providers/custom',
        handler: (_req, _match, body) => {
          const b = (body ?? {}) as Record<string, unknown>;
          rejectPlaintextSecret(b);
          if (typeof b.label !== 'string' || !b.label.trim()) {
            throw new RuntimeApiError('validation_error', 'provider needs a non-empty string label', 400);
          }
          const row = store.addCustom({ label: b.label.trim(), baseUrl: requireBaseUrl(b), ...(b.enabled === false ? { enabled: false } : {}) });
          auditAppend?.({ kind: 'settings_provider_custom_added', subject: row.id, payload: { label: row.label } });
          return row;
        },
      });
      ctx.routes.register({
        method: 'PATCH',
        path: '/v1/juscite.settings.book/providers/custom/:id',
        handler: (_req, match, body) => {
          const b = (body ?? {}) as Record<string, unknown>;
          rejectPlaintextSecret(b);
          const updated = store.updateCustom(match.params.id ?? '', {
            ...(typeof b.label === 'string' && b.label.trim() ? { label: b.label.trim() } : {}),
            ...(typeof b.baseUrl === 'string' ? { baseUrl: requireBaseUrl(b) } : {}),
            ...(b.enabled === true || b.enabled === false ? { enabled: b.enabled } : {}),
          });
          if (!updated) throw new RuntimeApiError('not_found', `custom provider not found: ${match.params.id}`, 404);
          auditAppend?.({ kind: 'settings_provider_custom_updated', subject: updated.id, payload: {} });
          return updated;
        },
      });
      ctx.routes.register({
        method: 'DELETE',
        path: '/v1/juscite.settings.book/providers/custom/:id',
        handler: (_req, match) => {
          const ok = store.removeCustom(match.params.id ?? '');
          if (!ok) throw new RuntimeApiError('not_found', `custom provider not found: ${match.params.id}`, 404);
          auditAppend?.({ kind: 'settings_provider_custom_removed', subject: match.params.id ?? '', payload: {} });
          return { removed: true, id: match.params.id };
        },
      });

      // GET /providers/custom/:id/models —— 远端探测（出站过闸 + fetcher 注入；
      // 探测失败/非 200/非 JSON 均具名，不假成功）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.settings.book/providers/custom/:id/models',
        handler: async (_req, match) => {
          const row = store.getCustom(match.params.id ?? '');
          if (!row) throw new RuntimeApiError('not_found', `custom provider not found: ${match.params.id}`, 404);
          if (isOffline()) {
            throw new RuntimeApiError('capability_unavailable', 'airplane mode is on - outbound provider model probe is refused (M21 gate)', 503);
          }
          try {
            const out = await fetcher(`${row.baseUrl.replace(/\/+$/, '')}/models`, { timeoutMs: SETTINGS_MODELS_PROBE_TIMEOUT_MS });
            if (out.status !== 200) {
              throw new RuntimeApiError('conflict', `model probe returned ${out.status} from ${row.baseUrl}`, 502, { upstreamStatus: out.status });
            }
            let models: unknown = null;
            try {
              const parsed = JSON.parse(out.bodyText) as { data?: unknown; models?: unknown };
              models = Array.isArray(parsed.data) ? parsed.data : Array.isArray(parsed.models) ? parsed.models : parsed;
            } catch {
              throw new RuntimeApiError('conflict', 'model probe returned non-JSON payload', 502);
            }
            return { providerId: row.id, baseUrl: row.baseUrl, models };
          } catch (err) {
            if (err instanceof RuntimeApiError) throw err;
            throw new RuntimeApiError('conflict', `model probe failed: ${String((err as Error)?.message ?? err).slice(0, 200)}`, 502);
          }
        },
      });
    },
  };

  return {
    module,
    store,
    setAuditAppend(fn: SettingsAuditAppend): void {
      auditAppend = fn;
    },
    setIsOffline(fn: SettingsIsOffline): void {
      isOffline = fn;
    },
    setFetcher(fn: SettingsFetcher): void {
      fetcher = fn;
    },
    setKeychain(fn: SettingsKeychain | null): void {
      keychain = fn;
    },
  };
}

// ---------------------------------------------------------------------------
// 装配 helper（http-server / 探针共用）
// ---------------------------------------------------------------------------

/** 宿主装配：追加序由 http-server 装配段决定（I-1 追加）。失败即抛。 */
export function mountSettingsBookModule(
  router: Router,
  deps: SettingsBookDeps,
): {
  host: ModuleHost;
  store: SettingsStore;
  setAuditAppend(fn: SettingsAuditAppend): void;
  setIsOffline(fn: SettingsIsOffline): void;
  setFetcher(fn: SettingsFetcher): void;
  setKeychain(fn: SettingsKeychain | null): void;
} {
  const services = new ServiceRegistry();
  const handle = createSettingsBookModule(deps);
  let offline = () => false;
  for (const action of ['begin','respond','cancel','logout','status','test']) {
    router.add(action==='status'?'GET':'POST','/v1/settings/model-auth/'+action,async(req,_match,body,res)=>{
      res.setHeader('Cache-Control','no-store');
      const auth = deps.modelAuth;
      if (!auth) throw new RuntimeApiError('capability_unavailable','model_auth_unavailable',503);
      if (offline() && ['begin','respond','test'].includes(action)) throw new RuntimeApiError('capability_unavailable','model_auth_offline',503);
      const input = (body ?? {}) as Record<string,string>;
      try {
        switch(action) {
          case 'status': return await auth.status(new URL(req.url!,'http://localhost').searchParams.get('providerId') || undefined);
          case 'begin': return auth.beginLogin(input.providerId!);
          case 'respond': return auth.respond(input.challengeId!,input.value!);
          case 'cancel': return auth.cancelLogin(input.challengeId!);
          case 'logout': return await auth.logout(input.providerId!);
          case 'test': return await auth.test(input.providerId!,input.model!);
        }
      } catch { throw new RuntimeApiError('conflict','model_auth_failed',409); }
    });
  }
  const host = new ModuleHost({ services, router });
  host.register(handle.module);
  const report = host.startSync({});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `settings book module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return {
    host,
    store: handle.store,
    setAuditAppend: handle.setAuditAppend,
    setIsOffline: fn=>{ offline=fn;handle.setIsOffline(fn); },
    setFetcher: handle.setFetcher,
    setKeychain: handle.setKeychain,
  };
}
