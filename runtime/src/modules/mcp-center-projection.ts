import { DEFAULT_MCP_SERVER_TIMEOUT_MS, normalizeMcpServer, type McpServerConfig } from '../mcp/config.js';
import { stripBearerPrefix, type McpPluginAuthMode, type McpPluginField, type McpRemotePluginDef } from './mcp-plugins-catalog.js';
import {
  customSecretKey, parseCommandLine, parseCustomConfig, parsePluginConfig, pluginSecretKey,
  type KvSpec, type McpCenterStore, type McpKeychain, type McpProjectionDiagnostic,
  type McpProjectionResult, type McpRegistryRow, type PluginConfig,
} from './mcp-center-store.js';

export function projectPluginToMcpServers(
  def: McpRemotePluginDef,
  cfg: Pick<PluginConfig, 'servers' | 'values'>,
  resolvedSecrets: Readonly<Record<string, string>>,
): { servers: Record<string, McpServerConfig>; diagnostics: McpProjectionDiagnostic[] } {
  const servers: Record<string, McpServerConfig> = {};
  const diagnostics: McpProjectionDiagnostic[] = [];
  const built = def.buildServers(cfg.servers, (fieldKey) => resolvedSecrets[fieldKey] ?? cfg.values[fieldKey] ?? '');
  for (const item of built) {
    const transport = item.transport ?? def.transport ?? 'streamable-http';
    const raw: Record<string, unknown> = {
      enabled: true,
      transport,
      ...(transport === 'stdio'
        ? { command: item.command, args: item.args ?? [], env: item.env ?? {} }
        : { url: item.url, headers: item.headers ?? {}, env: item.env ?? {} }),
      trustScope: 'user',
      trustedWorkspaceRoots: [],
      timeoutMs: DEFAULT_MCP_SERVER_TIMEOUT_MS,
      ...(item.prewarm === false ? { prewarm: false } : {}),
      ...(item.oauth ? { oauth: item.oauth } : {}),
    };
    try {
      servers[item.regName] = normalizeMcpServer(item.regName, raw);
    } catch (err) {
      diagnostics.push({
        sourceKind: 'plugin',
        sourceId: `${def.id}:${item.regName}`,
        code: 'invalid_config',
        message: `projected server ${item.regName} rejected by config normalizer: ${err instanceof Error ? err.name : 'invalid_config'}`,
      });
    }
  }
  return { servers, diagnostics };
}

async function resolvePluginSecrets(
  def: McpRemotePluginDef, secretFields: readonly McpPluginField[], keychain: McpKeychain | null, secretSet: Set<string>,
): Promise<{ resolved: Record<string, string>; missingRequired: string[] }> {
  const resolved: Record<string, string> = {};
  const missingRequired: string[] = [];
  for (const field of secretFields) {
    if (!keychain) {
      if (field.required) missingRequired.push(field.key);
      continue;
    }
    const value = await keychain.get(pluginSecretKey(def.id, field.key));
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (trimmed) {
      resolved[field.key] = trimmed;
      secretSet.add(trimmed);
      const stripped = stripBearerPrefix(trimmed);
      if (stripped) secretSet.add(stripped);
    } else if (field.required) {
      missingRequired.push(field.key);
    }
  }
  return { resolved, missingRequired };
}

async function projectPluginRow(
  row: McpRegistryRow, findPluginDef: (id: string) => McpRemotePluginDef | undefined, keychain: McpKeychain | null,
  servers: Record<string, McpServerConfig>, diagnostics: McpProjectionDiagnostic[], secretSet: Set<string>,
): Promise<void> {
  const pluginId = row.id.startsWith('plugin:') ? row.id.slice('plugin:'.length) : row.id;
  const def = findPluginDef(pluginId);
  if (!def) {
    diagnostics.push({ sourceKind: 'plugin', sourceId: pluginId, code: 'unknown_plugin', message: `enabled plugin row ${row.id} has no matching definition` });
    return;
  }
  const cfg = parsePluginConfig(row.configJson);
  const authMode: McpPluginAuthMode = def.authMode ?? 'bearer';
  const secretFields = def.fields.filter((f) => f.secret);
  if ((secretFields.some((f) => f.required) || authMode === 'oauth') && !keychain) {
    diagnostics.push({ sourceKind: 'plugin', sourceId: def.id, code: 'keychain_unavailable', message: `host.keychain unavailable; plugin ${def.id} projection skipped fail-closed` });
    return;
  }
  const { resolved, missingRequired } = await resolvePluginSecrets(def, secretFields, keychain, secretSet);
  if (missingRequired.length > 0) {
    diagnostics.push({ sourceKind: 'plugin', sourceId: def.id, code: 'missing_secret', message: `plugin ${def.id} missing required secret fields in host.keychain: ${missingRequired.join(', ')}` });
    return;
  }
  const projected = projectPluginToMcpServers(def, cfg, resolved);
  Object.assign(servers, projected.servers);
  diagnostics.push(...projected.diagnostics);
}

async function resolveCustomBucket(
  rowId: string, specs: readonly KvSpec[], plainValues: Readonly<Record<string, string>>,
  keychain: McpKeychain | null, secretSet: Set<string>, stripBearer: boolean,
): Promise<{ out: Record<string, string>; missing: boolean }> {
  const out: Record<string, string> = {};
  for (const spec of specs) {
    if (!spec.secret) { out[spec.key] = plainValues[spec.id] ?? ''; continue; }
    const val = await keychain!.get(customSecretKey(rowId, spec.id));
    const trimmed = typeof val === 'string' ? val.trim() : '';
    if (!trimmed) return { out, missing: true };
    out[spec.key] = trimmed;
    secretSet.add(trimmed);
    if (stripBearer) {
      const stripped = stripBearerPrefix(trimmed);
      if (stripped) secretSet.add(stripped);
    }
  }
  return { out, missing: false };
}

function normalizeCustomRow(row: McpRegistryRow, headers: Record<string, string>, env: Record<string, string>): McpServerConfig {
  if (row.transport === 'remote') {
    return normalizeMcpServer(row.id, {
      enabled: true, transport: 'streamable-http', url: row.endpoint ?? '', headers, env,
      trustScope: 'user', trustedWorkspaceRoots: [], timeoutMs: DEFAULT_MCP_SERVER_TIMEOUT_MS,
    });
  }
  const argv = parseCommandLine(row.endpoint ?? '');
  if (argv.length === 0) throw new Error('empty stdio command');
  return normalizeMcpServer(row.id, {
    enabled: true, transport: 'stdio', command: argv[0], args: argv.slice(1), headers, env,
    trustScope: 'workspace', trustedWorkspaceRoots: [], timeoutMs: DEFAULT_MCP_SERVER_TIMEOUT_MS,
  });
}

async function projectCustomRow(
  row: McpRegistryRow, keychain: McpKeychain | null,
  servers: Record<string, McpServerConfig>, diagnostics: McpProjectionDiagnostic[], secretSet: Set<string>,
): Promise<void> {
  const cfg = parseCustomConfig(row.configJson);
  if ([...cfg.headers, ...cfg.env].some((s) => s.secret) && !keychain) {
    diagnostics.push({ sourceKind: 'custom', sourceId: row.id, code: 'keychain_unavailable', message: `host.keychain unavailable; custom MCP ${row.id} projection skipped fail-closed` });
    return;
  }
  const hdr = await resolveCustomBucket(row.id, cfg.headers, cfg.values, keychain, secretSet, true);
  const envRes = hdr.missing ? { out: {}, missing: true } : await resolveCustomBucket(row.id, cfg.env, cfg.values, keychain, secretSet, false);
  if (hdr.missing || envRes.missing) {
    diagnostics.push({ sourceKind: 'custom', sourceId: row.id, code: 'missing_secret', message: `custom MCP ${row.id} missing required secret value in host.keychain` });
    return;
  }
  try {
    servers[row.id] = normalizeCustomRow(row, hdr.out, envRes.out);
  } catch (err) {
    diagnostics.push({
      sourceKind: 'custom', sourceId: row.id, code: 'invalid_config',
      message: `custom MCP ${row.id} rejected by config normalizer: ${err instanceof Error ? err.name : 'invalid_config'}`,
    });
  }
}

export async function projectEnabledMcpServers(deps: {
  store: McpCenterStore;
  findPluginDef: (id: string) => McpRemotePluginDef | undefined;
  keychain: McpKeychain | null;
}): Promise<McpProjectionResult> {
  const servers: Record<string, McpServerConfig> = {};
  const diagnostics: McpProjectionDiagnostic[] = [];
  const secretSet = new Set<string>();
  for (const row of deps.store.listPlugins()) {
    if (row.enabled) await projectPluginRow(row, deps.findPluginDef, deps.keychain, servers, diagnostics, secretSet);
  }
  for (const row of deps.store.listCustom()) {
    if (row.enabled) await projectCustomRow(row, deps.keychain, servers, diagnostics, secretSet);
  }
  return { servers, diagnostics, secretValues: [...secretSet] };
}
