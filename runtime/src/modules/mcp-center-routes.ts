import { RuntimeApiError } from '../contract/types.js';
import type { ModuleContext } from '../host/module.js';
import { validateSelection, type McpRemotePluginDef } from './mcp-plugins-catalog.js';
import {
  FIRST_PARTY_MCPS, REMOTE_SLOT_MAP, assertCustomEndpoint, customSecretKey, parseCustomConfig,
  pluginRowId, pluginSecretKey, type KvSpec, type McpCenterAuditAppend, type McpCenterStore,
  type McpHealthLookup, type McpKeychain, type McpRegistryChangedHook, type McpRegistryRow,
} from './mcp-center-store.js';

export interface McpCenterCtx {
  store: McpCenterStore;
  pluginDefs: readonly McpRemotePluginDef[];
  getKeychain: () => McpKeychain | null;
  requireKeychain: () => McpKeychain;
  getHealth: () => McpHealthLookup | null;
  findPluginDef: (id: string) => McpRemotePluginDef | undefined;
  requirePluginDef: (id: string) => McpRemotePluginDef;
  pluginRowOf: (id: string) => McpRegistryRow | undefined;
  customRowOf: (id: string) => McpRegistryRow;
  audit: (kind: string, subject: string, payload: unknown) => void;
  notifyRegistryChanged: () => Promise<void>;
}

type NormalizedKv = { specs: KvSpec[]; plainValues: Record<string, string>; secretValues: Record<string, string> };

export interface McpPinnedRouteHandlers {
  pluginView: (def: McpRemotePluginDef, row: McpRegistryRow | undefined) => Promise<Record<string, unknown>>;
  customView: (row: McpRegistryRow) => Promise<Record<string, unknown>>;
  readiness: () => Promise<unknown>;
  importLegacy: (body: unknown) => Promise<unknown>;
  registerPluginConfigure: (ctx: ModuleContext) => void;
  normalizeAddCustom: (b: Record<string, unknown>) => { headers: NormalizedKv; env: NormalizedKv };
  assertAddCustomSecrets: (headers: NormalizedKv, env: NormalizedKv, secrets: McpKeychain, id: string) => Promise<void>;
  updateCustom: (matchId: string | undefined, body: unknown) => Promise<unknown>;
}

export function createMcpCenterCtx(deps: {
  store: McpCenterStore;
  pluginDefs: readonly McpRemotePluginDef[];
  getKeychain: () => McpKeychain | null;
  getHealth: () => McpHealthLookup | null;
  getAuditAppend: () => McpCenterAuditAppend;
  getOnRegistryChanged: () => McpRegistryChangedHook | null;
}): McpCenterCtx {
  const findPluginDef = (id: string): McpRemotePluginDef | undefined => deps.pluginDefs.find((p) => p.id === id);
  return {
    store: deps.store,
    pluginDefs: deps.pluginDefs,
    getKeychain: deps.getKeychain,
    requireKeychain: () => {
      const kc = deps.getKeychain();
      if (!kc) {
        throw new RuntimeApiError(
          'capability_unavailable',
          'host.keychain is not reachable from this runtime process (shell safeStorage owns the ciphertext; B0-R3); MCP credentials stay fail-closed instead of storing plaintext in mcp_registry',
          503,
        );
      }
      return kc;
    },
    getHealth: deps.getHealth,
    findPluginDef,
    requirePluginDef: (id) => {
      const def = findPluginDef(id ?? '');
      if (!def) throw new RuntimeApiError('not_found', `未知插件：${id}`, 404);
      return def;
    },
    pluginRowOf: (id) => deps.store.get(pluginRowId(id), 'plugin'),
    customRowOf: (id) => {
      const row = deps.store.get(id, 'custom');
      if (!row) throw new RuntimeApiError('not_found', `未知自接 MCP：${id}`, 404);
      return row;
    },
    audit: (kind, subject, payload) => { deps.getAuditAppend()({ kind, subject, payload }); },
    notifyRegistryChanged: async () => { const fn = deps.getOnRegistryChanged(); if (fn) await fn(); },
  };
}

export function isKeylessPluginOp(def: McpRemotePluginDef | undefined, fields: Record<string, unknown>, checkRequired: boolean): boolean {
  if (!def || (def.authMode !== 'none' && def.authMode !== 'optional-bearer')) return false;
  return !def.fields.some((f) => {
    if (!f.secret) return false;
    if (checkRequired && f.required) return true;
    const raw = fields[f.key];
    return typeof raw === 'string' && raw.trim().length > 0;
  });
}

async function installPlugin(rt: McpCenterCtx, body: unknown): Promise<{ ok: true; servers: string[] }> {
  const b = (body ?? {}) as Record<string, unknown>;
  const pluginId = typeof b.pluginId === 'string' ? b.pluginId : '';
  const fields = (b.fields ?? {}) as Record<string, unknown>;
  const secrets = isKeylessPluginOp(rt.findPluginDef(pluginId), fields, true) ? rt.getKeychain() : rt.requireKeychain();
  const def = rt.requirePluginDef(pluginId);
  const values: Record<string, string> = {};
  for (const f of def.fields) {
    const raw = fields[f.key];
    const v = typeof raw === 'string' ? raw.trim() : '';
    if (f.required && !v && !(secrets && (await secrets.has(pluginSecretKey(def.id, f.key))))) {
      throw new RuntimeApiError('validation_error', `请输入${f.label}`, 400);
    }
    if (v) {
      if (f.secret) await rt.requireKeychain().set(pluginSecretKey(def.id, f.key), v);
      else values[f.key] = v;
    }
  }
  const servers = validateSelection(def, b.servers);
  const rowTransport = def.transport === 'stdio' ? 'local' : 'remote';
  rt.store.upsert({ id: pluginRowId(def.id), name: def.name, transport: rowTransport, endpoint: def.urlTemplate, enabled: true, kind: 'plugin', configJson: JSON.stringify({ servers, values }) });
  rt.audit('mcp.plugin.install', def.id, { servers });
  await rt.notifyRegistryChanged();
  return { ok: true, servers };
}

async function uninstallPlugin(rt: McpCenterCtx, pluginId: string): Promise<{ ok: true }> {
  const maybeDef = rt.findPluginDef(pluginId);
  const hasSecrets = !maybeDef || maybeDef.fields.some((f) => f.secret) || maybeDef.authMode === 'oauth';
  const secrets = hasSecrets ? rt.requireKeychain() : rt.getKeychain();
  const def = rt.requirePluginDef(pluginId);
  if (!rt.pluginRowOf(def.id)) throw new RuntimeApiError('conflict', '该插件尚未安装', 409);
  if (secrets) {
    for (const f of def.fields) if (f.secret) await secrets.delete(pluginSecretKey(def.id, f.key));
  }
  rt.store.remove(pluginRowId(def.id));
  rt.audit('mcp.plugin.uninstall', def.id, { detail: '已卸载并清除凭据' });
  await rt.notifyRegistryChanged();
  return { ok: true };
}

async function togglePlugin(rt: McpCenterCtx, pluginId: string, body: unknown): Promise<{ ok: true; enabled: boolean }> {
  const b = (body ?? {}) as Record<string, unknown>;
  const def = rt.requirePluginDef(pluginId);
  if (!rt.pluginRowOf(def.id)) throw new RuntimeApiError('conflict', '该插件尚未安装', 409);
  const enabled = b.enabled === true;
  if (enabled && (def.fields.some((f) => f.secret && f.required) || def.authMode === 'oauth')) rt.requireKeychain();
  rt.store.update(pluginRowId(def.id), { enabled });
  rt.audit('mcp.plugin.toggle', def.id, { detail: enabled ? '启用' : '停用' });
  await rt.notifyRegistryChanged();
  return { ok: true, enabled };
}

function allocateCustomId(store: McpCenterStore): string {
  let id = `mcp-custom-${Date.now().toString(36)}`;
  for (let attempt = 0; store.get(id, 'custom') !== undefined; attempt += 1) {
    if (attempt >= 5) throw new RuntimeApiError('conflict', '自接 MCP id 生成冲突，请重试', 409);
    id = `mcp-custom-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  }
  return id;
}

async function addCustom(rt: McpCenterCtx, body: unknown, h: McpPinnedRouteHandlers): Promise<{ id: string; name: string; transport: 'local' | 'remote'; endpoint: string; enabled: 1 }> {
  const b = (body ?? {}) as Record<string, unknown>;
  const secrets = rt.requireKeychain();
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  const endpoint = typeof b.endpoint === 'string' ? b.endpoint.trim() : '';
  if (!name || !endpoint) throw new RuntimeApiError('validation_error', '名称与端点不能为空', 400);
  const transport = b.transport === undefined || b.transport === 'local' ? 'local' : b.transport === 'remote' ? 'remote' : null;
  if (!transport) throw new RuntimeApiError('validation_error', '类型仅支持 remote 或 local', 400);
  assertCustomEndpoint(transport, endpoint);
  const { headers, env } = h.normalizeAddCustom(b);
  const id = allocateCustomId(rt.store);
  await h.assertAddCustomSecrets(headers, env, secrets, id);
  const config = JSON.stringify({ headers: headers.specs, env: env.specs, values: { ...headers.plainValues, ...env.plainValues } });
  rt.store.insert({ id, name, transport, endpoint, enabled: true, kind: 'custom', configJson: config });
  for (const [fid, v] of Object.entries({ ...headers.secretValues, ...env.secretValues })) {
    await secrets.set(customSecretKey(id, fid), v);
  }
  rt.audit('mcp.custom.add', id, { detail: `${name}（${transport}）` });
  await rt.notifyRegistryChanged();
  return { id, name, transport, endpoint, enabled: 1 };
}

async function removeCustom(rt: McpCenterCtx, id: string): Promise<{ ok: true }> {
  const secrets = rt.requireKeychain();
  const row = rt.customRowOf(id);
  const cfg = parseCustomConfig(row.configJson);
  for (const s of [...cfg.headers, ...cfg.env]) if (s.secret) await secrets.delete(customSecretKey(id, s.id));
  rt.store.remove(id);
  rt.audit('mcp.custom.remove', id, { detail: row.name });
  await rt.notifyRegistryChanged();
  return { ok: true };
}

async function toggleCustom(rt: McpCenterCtx, id: string, body: unknown): Promise<{ ok: true; enabled: boolean }> {
  const b = (body ?? {}) as Record<string, unknown>;
  const row = rt.customRowOf(id);
  const enabled = b.enabled === true;
  if (enabled) {
    const cfg = parseCustomConfig(row.configJson);
    if ([...cfg.headers, ...cfg.env].some((s) => s.secret)) rt.requireKeychain();
  }
  rt.store.update(id, { enabled });
  rt.audit('mcp.custom.toggle', id, { detail: enabled ? '启用' : '停用' });
  await rt.notifyRegistryChanged();
  return { ok: true, enabled };
}

export function resolveCustomPatchFields(b: Record<string, unknown>, row: McpRegistryRow): { name: string; endpoint: string; transport: 'local' | 'remote' } {
  const name = b.name !== undefined ? String(b.name).trim() : row.name;
  if (!name) throw new RuntimeApiError('validation_error', '名称不能为空', 400);
  const endpoint = b.endpoint !== undefined ? String(b.endpoint).trim() : row.endpoint ?? '';
  if (!endpoint) throw new RuntimeApiError('validation_error', '端点不能为空', 400);
  const transport = b.transport !== undefined
    ? (b.transport === 'remote' ? 'remote' : b.transport === 'local' ? 'local' : null)
    : row.transport === 'remote' ? 'remote' : 'local';
  if (!transport) throw new RuntimeApiError('validation_error', '类型仅支持 remote 或 local', 400);
  assertCustomEndpoint(transport, endpoint);
  return { name, endpoint, transport };
}

export function registerMcpCenterRoutes(ctx: ModuleContext, rt: McpCenterCtx, h: McpPinnedRouteHandlers): void {
  const P = '/v1/juscite.mcp.center';
  ctx.routes.register({
    method: 'GET',
    path: `${P}/center`,
    handler: async () => ({
      firstParty: FIRST_PARTY_MCPS,
      remoteSlots: REMOTE_SLOT_MAP,
      plugins: await Promise.all(rt.pluginDefs.map((def) => h.pluginView(def, rt.pluginRowOf(def.id)))),
      customs: await Promise.all(rt.store.listCustom().map((r) => h.customView(r))),
      keychain: rt.getKeychain() ? 'available' : 'unavailable',
    }),
  });
  ctx.routes.register({
    method: 'GET',
    path: `${P}/health`,
    handler: async () => {
      const getHealth = rt.getHealth();
      if (!getHealth) return { ready: false, servers: {} };
      const servers = await getHealth();
      return { ready: servers !== null, servers: servers ?? {} };
    },
  });
  ctx.routes.register({ method: 'GET', path: `${P}/readiness`, handler: async () => h.readiness() });
  ctx.routes.register({ method: 'POST', path: `${P}/plugins`, handler: async (_r, _m, b) => installPlugin(rt, b) });
  ctx.routes.register({ method: 'POST', path: `${P}/plugins/import-legacy`, handler: async (_r, _m, b) => h.importLegacy(b) });
  ctx.routes.register({ method: 'POST', path: `${P}/plugins/:id/uninstall`, handler: async (_r, m) => uninstallPlugin(rt, m.params.id ?? '') });
  h.registerPluginConfigure(ctx);
  ctx.routes.register({ method: 'POST', path: `${P}/plugins/:id/toggle`, handler: async (_r, m, b) => togglePlugin(rt, m.params.id ?? '', b) });
  ctx.routes.register({ method: 'GET', path: `${P}/custom`, handler: async () => Promise.all(rt.store.listCustom().map((r) => h.customView(r))) });
  ctx.routes.register({ method: 'POST', path: `${P}/custom`, handler: async (_r, _m, b) => addCustom(rt, b, h) });
  ctx.routes.register({ method: 'PATCH', path: `${P}/custom/:id`, handler: async (_r, m, b) => h.updateCustom(m.params.id, b) });
  ctx.routes.register({ method: 'DELETE', path: `${P}/custom/:id`, handler: async (_r, m) => removeCustom(rt, m.params.id ?? '') });
  ctx.routes.register({ method: 'POST', path: `${P}/custom/:id/toggle`, handler: async (_r, m, b) => toggleCustom(rt, m.params.id ?? '', b) });
}
