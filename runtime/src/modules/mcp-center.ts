/**
 * M14 MCP Center module (juscite.mcp.center): registry, third-party plugins,
 * custom MCP servers, case-search readiness, projection seam, and OAuth actions.
 */
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHost, ModuleHostError, ServiceRegistry } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';
import type { McpToolProvider } from '../mcp/provider.js';
import {
  MCP_PLUGINS, defaultSelection, makeRemotePlugin, validateSelection,
  type McpBuiltPluginServer, type McpPluginAuthMode, type McpPluginField,
  type McpPluginServerTpl, type McpRemotePluginDef,
} from './mcp-plugins-catalog.js';
import {
  FIRST_PARTY_MCPS, LEGACY_SECRET_KEYS, MCP_CENTER_MODULE_NAME, McpCenterStore, REMOTE_SLOT_MAP,
  customEnvName, customSecretKey, getPluginDef, parseCommandLine, parseCustomConfig, parsePluginConfig,
  pluginEnvName, pluginRowId, pluginSecretKey,
  type CustomConfig, type FirstPartyMcpDef, type KvSpec, type McpCenterAuditAppend,
  type McpCenterModuleHandle, type McpCenterOauthActions, type McpHealthEntry, type McpHealthLookup,
  type McpKeychain, type McpOauthActionResult, type McpProjectionDiagnostic, type McpProjectionResult,
  type McpRegistryChangedHook, type McpRegistryRow, type PluginConfig,
} from './mcp-center-store.js';
import { getCaseSearchReadiness, type CaseSearchReadiness } from './mcp-center-readiness.js';
import { projectEnabledMcpServers, projectPluginToMcpServers } from './mcp-center-projection.js';
import { createMcpCenterOauth } from './mcp-center-oauth.js';
import {
  createMcpCenterCtx, isKeylessPluginOp, registerMcpCenterRoutes, resolveCustomPatchFields,
  type McpCenterCtx,
} from './mcp-center-routes.js';

export {
  FIRST_PARTY_MCPS, LEGACY_SECRET_KEYS, MCP_CENTER_MODULE_NAME, MCP_PLUGINS, McpCenterStore, REMOTE_SLOT_MAP,
  customEnvName, customSecretKey, defaultSelection, getPluginDef, makeRemotePlugin, parseCommandLine,
  parseCustomConfig, parsePluginConfig, pluginEnvName, pluginRowId, pluginSecretKey, projectPluginToMcpServers,
  validateSelection, type CaseSearchReadiness, type CustomConfig, type FirstPartyMcpDef, type KvSpec,
  type McpBuiltPluginServer, type McpCenterAuditAppend, type McpCenterModuleHandle, type McpCenterOauthActions,
  type McpHealthEntry, type McpHealthLookup, type McpKeychain, type McpOauthActionResult, type McpPluginAuthMode,
  type McpPluginField, type McpPluginServerTpl, type McpProjectionDiagnostic, type McpProjectionResult,
  type McpRegistryChangedHook, type McpRegistryRow, type McpRemotePluginDef, type PluginConfig,
};

type KvIdSource = { taken: ReadonlySet<string>; seq: number };
type NormalizedKv = { specs: KvSpec[]; secretValues: Record<string, string>; plainValues: Record<string, string> };

function normalizeKv(input: unknown, label: string, reuse: KvSpec[] | undefined, shared: KvIdSource): NormalizedKv {
  const specs: KvSpec[] = [];
  const secretValues: Record<string, string> = {};
  const plainValues: Record<string, string> = {};
  if (input === undefined) return { specs, secretValues, plainValues };
  if (!Array.isArray(input)) throw new RuntimeApiError('validation_error', `${label}格式不正确`, 400);
  if (input.length > 16) throw new RuntimeApiError('validation_error', `${label}最多 16 组`, 400);
  const bucket = Date.now().toString(36);
  input.forEach((raw, i) => {
    const item = (raw ?? {}) as Record<string, unknown>;
    const key = typeof item.key === 'string' ? item.key.trim() : '';
    if (!key) throw new RuntimeApiError('validation_error', `${label}第 ${i + 1} 组键名不能为空`, 400);
    const value = typeof item.value === 'string' ? item.value.trim() : '';
    const secret = item.secret === true;
    const reused = secret && !value && reuse?.find((r) => r.secret && r.key === key);
    let id = reused ? reused.id : `f${bucket}${shared.seq++}`;
    if (!reused) while (shared.taken.has(id)) id = `f${bucket}${shared.seq++}`;
    specs.push({ id, key, secret });
    if (secret) { if (value) secretValues[id] = value; } else { plainValues[id] = value; }
  });
  return { specs, secretValues, plainValues };
}

async function assertSecretValues(
  normalized: { specs: KvSpec[]; secretValues: Record<string, string> },
  secrets: McpKeychain, customId: string, label: string,
): Promise<void> {
  for (const spec of normalized.specs) {
    if (!spec.secret) continue;
    if (!normalized.secretValues[spec.id] && !(await secrets.has(customSecretKey(customId, spec.id)))) {
      throw new RuntimeApiError('validation_error', `${label}“${spec.key}”已勾选加密，请填写值`, 400);
    }
  }
}

function secretView(configured: boolean): { configured: boolean; masked: string | null } {
  return { configured, masked: configured ? '••••••' : null };
}

async function findMissingPluginFields(def: McpRemotePluginDef, secrets: McpKeychain): Promise<McpPluginField[]> {
  const missingFields: McpPluginField[] = [];
  for (const field of def.fields) {
    if (field.required && field.secret && !(await secrets.has(pluginSecretKey(def.id, field.key)))) missingFields.push(field);
  }
  return missingFields;
}

function sweepStaleCustomValues(store: McpCenterStore): void {
  for (const r of store.listCustom()) {
    let raw: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(r.configJson ?? '{}');
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      raw = parsed as Record<string, unknown>;
    } catch { continue; }
    const cfg = parseCustomConfig(r.configJson);
    const liveIds = new Set([...cfg.headers, ...cfg.env].filter((s) => !s.secret).map((s) => s.id));
    const stale = Object.keys(raw.values ?? {}).filter((fid) => typeof fid === 'string' && !liveIds.has(fid));
    if (stale.length === 0) continue;
    const values: Record<string, string> = {};
    for (const [fid, v] of Object.entries(cfg.values)) if (liveIds.has(fid)) values[fid] = v;
    raw.values = values;
    store.update(r.id, { configJson: JSON.stringify(raw) });
  }
}

async function buildPluginView(def: McpRemotePluginDef, row: McpRegistryRow | undefined, keychain: McpKeychain | null): Promise<Record<string, unknown>> {
  const cfg = parsePluginConfig(row?.configJson);
  const secretViews: Record<string, { configured: boolean; masked: string | null }> = {};
  for (const f of def.fields) {
    if (f.secret) {
      const present = keychain ? await keychain.has(pluginSecretKey(def.id, f.key)) : false;
      secretViews[f.key] = secretView(present);
    }
  }
  return {
    id: def.id, name: def.name, tagline: def.tagline, homepage: def.homepage, fields: def.fields, servers: def.servers,
    installed: Boolean(row), enabled: row?.enabled === true, selected: row ? cfg.servers : defaultSelection(def),
    secrets: secretViews, legacyImport: !row && Boolean(LEGACY_SECRET_KEYS[def.id]),
  };
}

async function buildCustomView(row: McpRegistryRow, keychain: McpKeychain | null): Promise<Record<string, unknown>> {
  const cfg = parseCustomConfig(row.configJson);
  const kvView = async (specs: KvSpec[]): Promise<Record<string, unknown>[]> =>
    Promise.all(specs.map(async (s) => {
      if (!s.secret) return { ...s, secret: false, value: cfg.values[s.id] ?? '' };
      const present = keychain ? await keychain.has(customSecretKey(row.id, s.id)) : false;
      return { ...s, secret: true, ...secretView(present) };
    }));
  return {
    id: row.id, name: row.name, transport: row.transport, endpoint: row.endpoint, enabled: row.enabled,
    headers: await kvView(cfg.headers), env: await kvView(cfg.env),
  };
}

async function importLegacyPlugin(rt: McpCenterCtx, body: unknown): Promise<{ ok: true }> {
  const b = (body ?? {}) as Record<string, unknown>;
  const secrets = rt.requireKeychain();
  const def = rt.requirePluginDef(typeof b.pluginId === 'string' ? b.pluginId : '');
  if (rt.pluginRowOf(def.id)) throw new RuntimeApiError('conflict', '该插件已安装', 409);
  const legacyKey = LEGACY_SECRET_KEYS[def.id];
  if (!legacyKey) throw new RuntimeApiError('conflict', '该插件没有可导入的历史凭据', 409);
  const legacy = await secrets.get(legacyKey);
  if (!legacy) throw new RuntimeApiError('conflict', '未检测到历史凭据，请直接输入', 409);
  const field = def.fields.find((f) => f.secret);
  if (!field) throw new RuntimeApiError('conflict', '插件缺少凭据字段', 409);
  await secrets.set(pluginSecretKey(def.id, field.key), legacy);
  const config = JSON.stringify({ servers: defaultSelection(def), values: {} });
  rt.store.insert({ id: pluginRowId(def.id), name: def.name, transport: 'remote', endpoint: def.urlTemplate, enabled: true, kind: 'plugin', configJson: config });
  rt.audit('mcp.plugin.import-legacy', def.id, { source: legacyKey });
  await rt.notifyRegistryChanged();
  return { ok: true };
}

function makePluginConfigureRegistrar(rt: McpCenterCtx): { register(ctx: ModuleContext): void } {
  return {
    register(ctx: ModuleContext): void {
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.mcp.center/plugins/:id/configure',
        handler: async (_req, match, body) => {
          const b = (body ?? {}) as Record<string, unknown>;
          const pluginId = match.params.id ?? '';
          const fields = (b.fields ?? {}) as Record<string, unknown>;
          const secrets = isKeylessPluginOp(rt.findPluginDef(pluginId), fields, false) ? rt.getKeychain() : rt.requireKeychain();
          const def = rt.requirePluginDef(pluginId);
          const row = rt.pluginRowOf(def.id);
          if (!row) throw new RuntimeApiError('conflict', '该插件尚未安装', 409);
          const cur = parsePluginConfig(row.configJson);
          const values = { ...cur.values };
          let changed = false;
          for (const f of def.fields) {
            const raw = fields[f.key];
            const v = typeof raw === 'string' ? raw.trim() : '';
            if (!v) continue;
            if (f.secret) await (secrets ?? rt.requireKeychain()).set(pluginSecretKey(def.id, f.key), v);
            else values[f.key] = v;
            changed = true;
          }
          const servers = b.servers !== undefined ? validateSelection(def, b.servers) : cur.servers;
          if (JSON.stringify(servers) !== JSON.stringify(cur.servers)) changed = true;
          if (changed) {
            rt.store.update(pluginRowId(def.id), { configJson: JSON.stringify({ servers, values }) });
            rt.audit('mcp.plugin.configure', def.id, { servers });
            await rt.notifyRegistryChanged();
          }
          return { ok: true, servers };
        },
      });
    },
  };
}

async function updateCustom(rt: McpCenterCtx, matchId: string | undefined, body: unknown): Promise<{ ok: true }> {
  const b = (body ?? {}) as Record<string, unknown>;
  const secrets = rt.requireKeychain();
  const id = typeof b.id === 'string' && b.id ? b.id : (matchId ?? '');
  const row = rt.customRowOf(id);
  const { name, endpoint, transport } = resolveCustomPatchFields(b, row);
  const cur = parseCustomConfig(row.configJson);
  const idSource: KvIdSource = { taken: new Set([...cur.headers, ...cur.env].map((s) => s.id)), seq: 0 };
  const nextHeaders = b.headers !== undefined ? normalizeKv(b.headers, '请求头', cur.headers, idSource) : undefined;
  const nextEnv = b.env !== undefined ? normalizeKv(b.env, '环境变量', cur.env, idSource) : undefined;
  const headers = nextHeaders ? nextHeaders.specs : cur.headers;
  const env = nextEnv ? nextEnv.specs : cur.env;
  const livePlainIds = new Set([...headers, ...env].filter((s) => !s.secret).map((s) => s.id));
  const values: Record<string, string> = {};
  for (const [fid, v] of Object.entries(cur.values)) {
    if (livePlainIds.has(fid)) values[fid] = v;
  }
  if (nextHeaders) Object.assign(values, nextHeaders.plainValues);
  if (nextEnv) Object.assign(values, nextEnv.plainValues);
  const keepIds = new Set([...headers, ...env].filter((s) => s.secret).map((s) => s.id));
  for (const s of [...cur.headers, ...cur.env]) if (s.secret && !keepIds.has(s.id)) await secrets.delete(customSecretKey(id, s.id));
  for (const [fid, v] of Object.entries({ ...(nextHeaders?.secretValues ?? {}), ...(nextEnv?.secretValues ?? {}) })) {
    await secrets.set(customSecretKey(id, fid), v);
  }
  rt.store.rewrite(id, { name, transport, endpoint });
  rt.store.update(id, { configJson: JSON.stringify({ headers, env, values }) });
  rt.audit('mcp.custom.update', id, { detail: name });
  await rt.notifyRegistryChanged();
  return { ok: true };
}

function createCenterRuntimeModule(rt: McpCenterCtx): RuntimeModule {
  const configureRoute = makePluginConfigureRegistrar(rt);
  return {
    name: MCP_CENTER_MODULE_NAME,
    inject: [],
    apply(ctx: ModuleContext): void {
      ctx.capabilities.register({
        id: 'juscite.mcp.center.registry',
        title: 'MCP center registry (plugins/customs catalog + toggles; credentials via host.keychain, remote slots registry-only - no outbound connection)',
        executor: 'runtime', scope: 'ui', policy: 'auto', state: { status: 'available', enabled: true },
      });
      sweepStaleCustomValues(rt.store);
      registerMcpCenterRoutes(ctx, rt, {
        pluginView: (def, row) => buildPluginView(def, row, rt.getKeychain()),
        customView: (row) => buildCustomView(row, rt.getKeychain()),
        readiness: () => getCaseSearchReadiness(rt.store, rt.getKeychain(), rt.getHealth(), rt.pluginDefs, findMissingPluginFields),
        importLegacy: (body) => importLegacyPlugin(rt, body),
        registerPluginConfigure: (c) => configureRoute.register(c),
        normalizeAddCustom: (b) => {
          const idSource: KvIdSource = { taken: new Set(), seq: 0 };
          return { headers: normalizeKv(b.headers, '请求头', undefined, idSource), env: normalizeKv(b.env, '环境变量', undefined, idSource) };
        },
        assertAddCustomSecrets: async (headers, env, secrets, id) => {
          await assertSecretValues(headers, secrets, id, '请求头');
          await assertSecretValues(env, secrets, id, '环境变量');
        },
        updateCustom: (matchId, body) => updateCustom(rt, matchId, body),
      });
    },
  };
}

export function createMcpCenterModule(deps: { dbPath: string; plugins?: readonly McpRemotePluginDef[] }): McpCenterModuleHandle {
  const store = new McpCenterStore(deps.dbPath);
  const pluginDefs = deps.plugins ?? MCP_PLUGINS;
  let keychain: McpKeychain | null = null;
  let getHealth: McpHealthLookup | null = null;
  let auditAppend: McpCenterAuditAppend = () => undefined;
  let mcpProvider: McpToolProvider | null = null;
  let onRegistryChanged: McpRegistryChangedHook | null = null;
  let lastDiagnostics: McpProjectionDiagnostic[] = [];
  const rt = createMcpCenterCtx({
    store, pluginDefs,
    getKeychain: () => keychain, getHealth: () => getHealth,
    getAuditAppend: () => auditAppend, getOnRegistryChanged: () => onRegistryChanged,
  });
  const oauth = createMcpCenterOauth({
    getKeychain: () => keychain, requireKeychain: rt.requireKeychain,
    getMcpProvider: () => mcpProvider, auditAppend: (input) => auditAppend(input),
  });
  return {
    module: createCenterRuntimeModule(rt),
    store,
    setKeychain(fn) { keychain = fn; },
    setHealth(fn) { getHealth = fn; },
    setAuditAppend(fn) { auditAppend = fn; },
    setOauthProvider(fn) {
      mcpProvider = fn;
      fn?.setOauthProviderFactory((serverId, server, principalId) => oauth.providerFor(serverId, server, principalId));
    },
    setOnRegistryChanged(fn) { onRegistryChanged = fn; },
    async projectEnabledServers() {
      const res = await projectEnabledMcpServers({ store, findPluginDef: rt.findPluginDef, keychain });
      lastDiagnostics = res.diagnostics;
      return res;
    },
    lastProjectionDiagnostics: () => lastDiagnostics,
    oauth,
  };
}

export function mountMcpCenterModule(
  router: Router,
  deps: { dbPath: string; plugins?: readonly McpRemotePluginDef[] },
): Omit<McpCenterModuleHandle, 'module'> & { host: ModuleHost } {
  const services = new ServiceRegistry();
  const handle = createMcpCenterModule(deps);
  const host = new ModuleHost({ services, router });
  host.register(handle.module);
  const report = host.startSync({});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `mcp center module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  const { module: _module, ...rest } = handle;
  return { host, ...rest };
}
