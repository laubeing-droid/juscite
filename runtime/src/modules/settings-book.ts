/**
 * M16 设置 / 凭据 / 提供方模块：13 条设置路由 + 个人偏好 + 模型并发探测 + model-auth。
 * 路由 I-1 前缀 /v1/juscite.settings.book/。
 */
import type { ServerResponse } from 'node:http';
import { MODEL_STREAM_CONCURRENCY } from '../delegate/model-admission.js';
import { MODEL_PROBE_TIMEOUT_MS, type ModelProbeResult } from '../delegate/model-probe.js';
import { RuntimeApiError } from '../contract/types.js';
import type { ModuleHost } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';
import {
  SettingsStore, rejectPlaintextSecret, requireBaseUrl,
  type ProviderAddedRow, type ProviderCustomRow, type SettingsPrimary,
} from './settings-book-store.js';
import { errorMessage, mountRouteTable, mountSingleModule } from '../shared/runtime-utils.js';

export { SettingsStore, type ProviderAddedRow, type ProviderCustomRow, type SettingsPrimary };
export const SETTINGS_MODULE_NAME = 'juscite.settings.book';
export const SETTINGS_MODELS_PROBE_TIMEOUT_MS = 8_000;

export type SettingsAuditAppend = (input: { threadId?: string; kind: string; subject?: string; payload?: unknown }) => unknown;
export type SettingsIsOffline = () => boolean;
export type SettingsFetcher = (url: string, init?: { timeoutMs: number }) => Promise<{ status: number; bodyText: string }>;
export type SettingsKeychain = { get(name: string): Promise<string | null>; set(name: string, value: string): Promise<void> };
export interface SettingsModuleHandle {
  module: RuntimeModule; store: SettingsStore;
  setAuditAppend(fn: SettingsAuditAppend): void; setIsOffline(fn: SettingsIsOffline): void;
  setFetcher(fn: SettingsFetcher): void; setKeychain(fn: SettingsKeychain | null): void;
}
type SettingsBookDeps = { modelAuth?: import('../credentials/auth-interaction-service.js').AuthInteractionService; dbPath: string; probe?: (count: number, signal: AbortSignal) => Promise<ModelProbeResult> };
interface BookState {
  store: SettingsStore; deps: SettingsBookDeps; running: boolean; lastResult: ModelProbeResult | null;
  auditAppend: SettingsAuditAppend | null; isOffline: SettingsIsOffline; fetcher: SettingsFetcher; keychain: SettingsKeychain | null;
}

function requireKeychain(st: BookState): SettingsKeychain {
  if (!st.keychain) {
    throw new RuntimeApiError('capability_unavailable', 'host.keychain is not reachable from this runtime process (shell safeStorage owns the ciphertext; B0-R3); secrets set/get stays fail-closed instead of storing plaintext', 503);
  }
  return st.keychain;
}

async function runConcurrencyProbe(st: BookState, body: unknown, res: ServerResponse) {
  const count = (body as { count?: number } | undefined)?.count;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > 100) throw new RuntimeApiError('validation_error', 'count must be an integer from 1 to 100', 400);
  if (count !== MODEL_STREAM_CONCURRENCY || st.running) throw new RuntimeApiError('conflict', st.running ? 'model_probe_running' : 'model_probe_limit_mismatch', 409);
  if (!st.deps.probe) throw new RuntimeApiError('capability_unavailable', 'model_not_configured', 503);
  if (st.isOffline()) throw new RuntimeApiError('capability_unavailable', 'model_probe_offline', 503);
  const cancellation = new AbortController();
  const onClose = () => cancellation.abort();
  res.once('close', onClose);
  st.running = true;
  try {
    st.lastResult = await st.deps.probe(count, AbortSignal.any([cancellation.signal, AbortSignal.timeout(MODEL_PROBE_TIMEOUT_MS)]));
    return st.lastResult;
  } finally {
    res.off('close', onClose);
    st.running = false;
  }
}

async function probeCustomProviderModels(st: BookState, id: string) {
  const row = st.store.getCustom(id);
  if (!row) throw new RuntimeApiError('not_found', `custom provider not found: ${id}`, 404);
  if (st.isOffline()) throw new RuntimeApiError('capability_unavailable', 'airplane mode is on - outbound provider model probe is refused (M21 gate)', 503);
  try {
    const out = await st.fetcher(`${row.baseUrl.replace(/\/+$/, '')}/models`, { timeoutMs: SETTINGS_MODELS_PROBE_TIMEOUT_MS });
    if (out.status !== 200) throw new RuntimeApiError('conflict', `model probe returned ${out.status} from ${row.baseUrl}`, 502, { upstreamStatus: out.status });
    try {
      const parsed = JSON.parse(out.bodyText) as { data?: unknown; models?: unknown };
      const models = Array.isArray(parsed.data) ? parsed.data : Array.isArray(parsed.models) ? parsed.models : parsed;
      return { providerId: row.id, baseUrl: row.baseUrl, models };
    } catch { throw new RuntimeApiError('conflict', 'model probe returned non-JSON payload', 502); }
  } catch (err) {
    if (err instanceof RuntimeApiError) throw err;
    throw new RuntimeApiError('conflict', `model probe failed: ${errorMessage(err).slice(0, 200)}`, 502);
  }
}

function registerProviderRoutes(ctx: ModuleContext, st: BookState): void {
  const p = '/v1/juscite.settings.book';
  const parseNewProvider = (body: unknown) => {
    const b = (body ?? {}) as Record<string, unknown>;
    rejectPlaintextSecret(b);
    if (typeof b.label !== 'string' || !b.label.trim()) throw new RuntimeApiError('validation_error', 'provider needs a non-empty string label', 400);
    return { label: b.label.trim(), baseUrl: requireBaseUrl(b), ...(b.enabled === false ? { enabled: false } : {}) };
  };
  mountRouteTable(ctx, [
    ['GET', `${p}/provider`, () => ({ primary: st.store.getPrimary(), counts: st.store.counts(), keychain: st.keychain ? 'available' : 'unavailable' })],
    ['POST', `${p}/provider`, (_r, _m, body) => {
      const pid = typeof (body as any)?.providerId === 'string' ? (body as any).providerId.trim() : '';
      if (!pid) throw new RuntimeApiError('validation_error', 'provider set needs a non-empty string providerId', 400);
      if (!st.store.getAdded(pid) && !st.store.getCustom(pid)) throw new RuntimeApiError('not_found', `provider not in registry: ${(body as any)?.providerId}`, 404);
      st.store.setPrimary(pid);
      st.auditAppend?.({ kind: 'settings_primary_provider_set', subject: pid, payload: {} });
      return { primary: { providerId: pid, updatedAt: Date.now() } };
    }],
    ['GET', `${p}/providers/added`, () => ({ providers: st.store.listAdded(), count: st.store.counts().added })],
    ['POST', `${p}/providers/added`, (_r, _m, body) => {
      const row = st.store.addAdded(parseNewProvider(body));
      st.auditAppend?.({ kind: 'settings_provider_added', subject: row.id, payload: { label: row.label } });
      return row;
    }],
    ['DELETE', `${p}/providers/added/:id`, (_r, match) => {
      if (!st.store.removeAdded(match.params.id ?? '')) throw new RuntimeApiError('not_found', `added provider not found: ${match.params.id}`, 404);
      st.auditAppend?.({ kind: 'settings_provider_added_removed', subject: match.params.id ?? '', payload: {} });
      return { removed: true, id: match.params.id };
    }],
    ['GET', `${p}/providers/custom`, () => ({ providers: st.store.listCustom(), count: st.store.counts().custom })],
    ['POST', `${p}/providers/custom`, (_r, _m, body) => {
      const row = st.store.addCustom(parseNewProvider(body));
      st.auditAppend?.({ kind: 'settings_provider_custom_added', subject: row.id, payload: { label: row.label } });
      return row;
    }],
    ['PATCH', `${p}/providers/custom/:id`, (_r, match, body) => {
      const b = (body ?? {}) as Record<string, unknown>;
      rejectPlaintextSecret(b);
      const updated = st.store.updateCustom(match.params.id ?? '', {
        ...(typeof b.label === 'string' && b.label.trim() ? { label: b.label.trim() } : {}),
        ...(typeof b.baseUrl === 'string' ? { baseUrl: requireBaseUrl(b) } : {}),
        ...(b.enabled === true || b.enabled === false ? { enabled: b.enabled } : {}),
      });
      if (!updated) throw new RuntimeApiError('not_found', `custom provider not found: ${match.params.id}`, 404);
      st.auditAppend?.({ kind: 'settings_provider_custom_updated', subject: updated.id, payload: {} });
      return updated;
    }],
    ['DELETE', `${p}/providers/custom/:id`, (_r, match) => {
      if (!st.store.removeCustom(match.params.id ?? '')) throw new RuntimeApiError('not_found', `custom provider not found: ${match.params.id}`, 404);
      st.auditAppend?.({ kind: 'settings_provider_custom_removed', subject: match.params.id ?? '', payload: {} });
      return { removed: true, id: match.params.id };
    }],
    ['GET', `${p}/providers/custom/:id/models`, (_r, match) => probeCustomProviderModels(st, match.params.id ?? '')],
  ]);
}

function registerSettingsCoreRoutes(ctx: ModuleContext, st: BookState): void {
  const p = '/v1/juscite.settings.book';
  mountRouteTable(ctx, [
    ['GET', `${p}/personalisation`, async (_r, _m, _b, res) => { res.setHeader('Cache-Control', 'no-store'); return st.store.getPersonalisation(); }],
    ['PATCH', `${p}/personalisation`, async (_r, _m, body, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const input = body as { patch?: unknown; expectedRevision?: number } | undefined;
      return st.store.patchPersonalisation(input?.patch, input?.expectedRevision);
    }],
    ['GET', `${p}/model-concurrency-test`, () => ({ limit: MODEL_STREAM_CONCURRENCY, running: st.running, lastResult: st.lastResult })],
    ['POST', `${p}/model-concurrency-test`, (_r, _m, body, res) => runConcurrencyProbe(st, body, res)],
    ['POST', `${p}/secrets/:name`, async (_r, match, body) => {
      const kc = requireKeychain(st);
      const b = body as Record<string, unknown> | undefined;
      if (!b || typeof b.value !== 'string' || !b.value) throw new RuntimeApiError('validation_error', 'secret needs a non-empty string value', 400);
      if (/^(modelAuth\.|plugins\.juscite\.bridge\.juscite-workspace\.workspace\.connectors\.)/.test(match.params.name ?? '')) throw new RuntimeApiError('validation_error', 'reserved_credential', 400);
      await kc.set(match.params.name ?? '', b.value);
      return { name: match.params.name, stored: true, keychain: 'available' };
    }],
    ['GET', `${p}/secrets/:name`, async (_r, match) => {
      const v = await requireKeychain(st).get(match.params.name ?? '');
      return { name: match.params.name, present: v !== null, keychain: 'available' };
    }],
    ['GET', `${p}/secrets`, () => ({ items: [], keychain: st.keychain ? 'available' : 'unavailable', note: 'has/status only - values never decrypt through this face' })],
  ]);
}

export function createSettingsBookModule(deps: SettingsBookDeps): SettingsModuleHandle {
  const st: BookState = {
    store: new SettingsStore(deps.dbPath), deps, running: false, lastResult: null, auditAppend: null, isOffline: () => false, keychain: null,
    fetcher: async (url, init) => {
      const res = await fetch(url, { signal: AbortSignal.timeout(init?.timeoutMs ?? SETTINGS_MODELS_PROBE_TIMEOUT_MS) });
      return { status: res.status, bodyText: await res.text() };
    },
  };
  const module: RuntimeModule = {
    name: SETTINGS_MODULE_NAME, inject: [],
    apply(ctx: ModuleContext): void {
      ctx.capabilities.register({ id: 'juscite.settings.book.providers', title: 'Provider registry (metadata only; secrets via host.keychain)', executor: 'runtime', scope: 'ui', policy: 'auto', state: { status: 'available', enabled: true } });
      registerSettingsCoreRoutes(ctx, st);
      registerProviderRoutes(ctx, st);
    },
  };
  return {
    module, store: st.store,
    setAuditAppend: (fn) => { st.auditAppend = fn; }, setIsOffline: (fn) => { st.isOffline = fn; },
    setFetcher: (fn) => { st.fetcher = fn; }, setKeychain: (fn) => { st.keychain = fn; },
  };
}

export function mountSettingsBookModule(router: Router, deps: SettingsBookDeps) {
  const handle = createSettingsBookModule(deps);
  let offline = () => false;
  for (const action of ['begin', 'respond', 'cancel', 'logout', 'status', 'test']) {
    router.add(action === 'status' ? 'GET' : 'POST', `/v1/settings/model-auth/${action}`, async (req, _m, body, res) => {
      res.setHeader('Cache-Control', 'no-store');
      const auth = deps.modelAuth;
      if (!auth) throw new RuntimeApiError('capability_unavailable', 'model_auth_unavailable', 503);
      if (offline() && ['begin', 'respond', 'test'].includes(action)) throw new RuntimeApiError('capability_unavailable', 'model_auth_offline', 503);
      const input = (body ?? {}) as Record<string, string>;
      try {
        switch (action) {
          case 'status': return await auth.status(new URL(req.url!, 'http://localhost').searchParams.get('providerId') || undefined);
          case 'begin': return auth.beginLogin(input.providerId!);
          case 'respond': return auth.respond(input.challengeId!, input.value!);
          case 'cancel': return auth.cancelLogin(input.challengeId!);
          case 'logout': return await auth.logout(input.providerId!);
          case 'test': return await auth.test(input.providerId!, input.model!);
        }
      } catch { throw new RuntimeApiError('conflict', 'model_auth_failed', 409); }
    });
  }
  const host = mountSingleModule(router, handle.module, 'settings book');
  return {
    host, store: handle.store, setAuditAppend: handle.setAuditAppend,
    setIsOffline: (fn: SettingsIsOffline) => { offline = fn; handle.setIsOffline(fn); },
    setFetcher: handle.setFetcher, setKeychain: handle.setKeychain,
  };
}
