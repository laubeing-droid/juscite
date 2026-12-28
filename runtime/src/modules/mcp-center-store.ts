import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { RuntimeApiError } from '../contract/types.js';
import type { RuntimeModule } from '../host/module.js';
import type { McpServerConfig } from '../mcp/config.js';
import type { KeychainOAuthProviderHandle } from '../mcp/oauth-provider.js';
import type { McpToolProvider } from '../mcp/provider.js';
import { MCP_PLUGINS, type McpRemotePluginDef } from './mcp-plugins-catalog.js';

export const MCP_CENTER_MODULE_NAME = 'juscite.mcp.center';

export interface FirstPartyMcpDef {
  id: string;
  name: string;
  description: string;
  transport: 'stdio';
  enabled: boolean;
  caps: string[];
}

export const FIRST_PARTY_MCPS: readonly FirstPartyMcpDef[] = [
  { id: 'mcp-legal-data', name: '法规库', description: '检索 Juscite 本机官方法规库，读取并核验法规、具体条文、效力状态与历史沿革。', transport: 'stdio', enabled: true, caps: ['legal.statute.search'] },
  { id: 'mcp-case', name: '案件库', description: '查询案件列表，读取案件详情、当事人、节点、任务和证据清单。', transport: 'stdio', enabled: true, caps: [] },
  { id: 'mcp-workspace', name: '工作区检索', description: '浏览、检索并读取案件材料，以及已安装 Skill 的配套资源。', transport: 'stdio', enabled: true, caps: [] },
  { id: 'mcp-doc', name: '文书', description: '查询和检索本机文书，读取文书正文及附件内容。', transport: 'stdio', enabled: true, caps: ['legal.doc.annotate'] },
  { id: 'mcp-schedule', name: '日程', description: '查询日程安排与案件待办任务。', transport: 'stdio', enabled: true, caps: [] },
  { id: 'mcp-compliance', name: '合规', description: '检索当事人关联案件，辅助核查利益冲突。', transport: 'stdio', enabled: true, caps: [] },
] as const;

export const REMOTE_SLOT_MAP: Readonly<Record<string, { provider: string; tool: string }>> = {
  'legal.statute.search': { provider: 'Juscite 本地法规库', tool: '法规检索' },
  'legal.case.search': { provider: '北大法宝 MCP', tool: '案例检索' },
  'legal.citation.verify': { provider: '北大法宝 MCP', tool: '案号溯源' },
  'legal.doc.annotate': { provider: '北大法宝 MCP', tool: '法条幻觉修正' },
} as const;

export const LEGACY_SECRET_KEYS: Readonly<Record<string, string>> = { pkulaw: 'pkulaw.token' } as const;

export interface McpProjectionDiagnostic {
  sourceKind: 'plugin' | 'custom';
  sourceId: string;
  code: 'keychain_unavailable' | 'missing_secret' | 'unknown_plugin' | 'invalid_config';
  message: string;
}

export interface McpProjectionResult {
  servers: Record<string, McpServerConfig>;
  diagnostics: McpProjectionDiagnostic[];
  secretValues: string[];
}

export type McpKeychain = {
  has(name: string): Promise<boolean>;
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  delete(name: string): Promise<void>;
};

export type McpHealthEntry = { status: string; error?: string };
export type McpHealthLookup = () => Promise<Record<string, McpHealthEntry> | null>;
export type McpCenterAuditAppend = (input: { threadId?: string; kind: string; subject?: string; payload?: unknown }) => unknown;
export type McpRegistryChangedHook = () => Promise<void> | void;

export interface McpOauthActionResult {
  status: 'connected' | 'needs_auth' | 'pending' | 'cancelled' | 'error';
  serverId: string;
  issuer?: string;
  state?: string;
  authorizationUrl?: string;
  redirectUri?: string;
  error?: string;
}

export interface McpCenterOauthActions {
  start(input: { serverId: string; redirectUri?: string; principalId?: string }): Promise<McpOauthActionResult>;
  callback(input: {
    serverId: string; state: string; code?: string; issuer?: string;
    clientId?: string; error?: string; principalId?: string;
  }): Promise<McpOauthActionResult>;
  cancel(input: { serverId: string; principalId?: string }): Promise<McpOauthActionResult>;
  providerFor(serverId: string, server: McpServerConfig, principalId?: string): KeychainOAuthProviderHandle | undefined;
}

export interface McpCenterModuleHandle {
  module: RuntimeModule;
  store: McpCenterStore;
  setKeychain(fn: McpKeychain | null): void;
  setHealth(fn: McpHealthLookup | null): void;
  setAuditAppend(fn: McpCenterAuditAppend): void;
  setOauthProvider(fn: McpToolProvider | null): void;
  setOnRegistryChanged(fn: McpRegistryChangedHook | null): void;
  projectEnabledServers(): Promise<McpProjectionResult>;
  lastProjectionDiagnostics(): readonly McpProjectionDiagnostic[];
  oauth: McpCenterOauthActions;
}

export interface McpRegistryRow {
  id: string; name: string; transport: string | null; endpoint: string | null;
  enabled: boolean; kind: string; configJson: string; updatedAt: string | null;
}

export interface PluginConfig { servers: string[]; values: Record<string, string>; }
export interface KvSpec { id: string; key: string; secret: boolean; }
export interface CustomConfig { headers: KvSpec[]; env: KvSpec[]; values: Record<string, string>; }

const sanitizeEnvToken = (s: string): string => s.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
export const pluginRowId = (pluginId: string): string => `plugin:${pluginId}`;
export const pluginSecretKey = (pluginId: string, fieldKey: string): string => `mcp.plugin.${pluginId}.${fieldKey}`;
export const customSecretKey = (customId: string, fieldId: string): string => `mcp.custom.${customId}.${fieldId}`;
export const pluginEnvName = (pluginId: string, fieldKey: string): string => `JUSCITE_MCP_${sanitizeEnvToken(pluginId)}_${sanitizeEnvToken(fieldKey)}`;
export const customEnvName = (customId: string, fieldKey: string): string => `JUSCITE_MCP_CUSTOM_${sanitizeEnvToken(customId)}_${sanitizeEnvToken(fieldKey)}`;
export const getPluginDef = (id: string): McpRemotePluginDef | undefined => MCP_PLUGINS.find((p) => p.id === id);

export function parseCommandLine(input: string): string[] {
  const text = input.trim();
  if (!text) return [];
  const out: string[] = [];
  let token = '';
  let quote: string | null = null;
  let started = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quote) {
      if (ch === quote) { quote = null; started = true; continue; }
      if (ch === '\\' && quote === '"' && text[i + 1] === '"') { token += '"'; i += 1; started = true; continue; }
      token += ch; started = true; continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; started = true; continue; }
    if (/\s/.test(ch)) {
      if (started) { out.push(token); token = ''; started = false; }
      continue;
    }
    if (ch === '\\') {
      const next = text[i + 1];
      if (next && (/\s/.test(next) || next === "'" || next === '"')) { token += next; i += 1; started = true; continue; }
    }
    token += ch; started = true;
  }
  if (quote) throw new RuntimeApiError('validation_error', '启动命令存在未闭合的引号', 400);
  if (started) out.push(token);
  return out;
}

type StoreWriteRow = { id: string; name: string; transport: string; endpoint: string | null; enabled: boolean; kind: string; configJson: string };

export class McpCenterStore {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`CREATE TABLE IF NOT EXISTS mcp_registry (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, transport TEXT, endpoint TEXT,
      enabled INTEGER NOT NULL DEFAULT 1, kind TEXT NOT NULL DEFAULT 'custom',
      config_json TEXT NOT NULL DEFAULT '{}', updated_at TEXT
    );`);
  }

  upsert(row: StoreWriteRow): void {
    this.db.prepare(
      `INSERT INTO mcp_registry (id, name, transport, endpoint, enabled, kind, config_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, transport = excluded.transport, endpoint = excluded.endpoint,
         enabled = excluded.enabled, config_json = excluded.config_json, updated_at = datetime('now')`,
    ).run(row.id, row.name, row.transport, row.endpoint, row.enabled ? 1 : 0, row.kind, row.configJson);
  }

  insert(row: StoreWriteRow): void {
    this.db.prepare(
      `INSERT INTO mcp_registry (id, name, transport, endpoint, enabled, kind, config_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
    ).run(row.id, row.name, row.transport, row.endpoint, row.enabled ? 1 : 0, row.kind, row.configJson);
  }

  get(id: string, kind: string): McpRegistryRow | undefined {
    const r = this.db.prepare('SELECT * FROM mcp_registry WHERE id = ? AND kind = ?').get(id, kind) as any;
    return r ? rowToRegistry(r) : undefined;
  }

  update(id: string, patch: { enabled?: boolean; configJson?: string }): void {
    const cur = this.get(id, 'custom') ?? this.get(id, 'plugin');
    if (!cur) return;
    this.db.prepare(`UPDATE mcp_registry SET enabled = ?, config_json = ?, updated_at = datetime('now') WHERE id = ?`)
      .run((patch.enabled ?? cur.enabled) ? 1 : 0, patch.configJson ?? cur.configJson, id);
  }

  rewrite(id: string, cols: { name: string; transport: string; endpoint: string }): void {
    this.db.prepare(`UPDATE mcp_registry SET name = ?, transport = ?, endpoint = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(cols.name, cols.transport, cols.endpoint, id);
  }

  remove(id: string): boolean {
    return Number(this.db.prepare('DELETE FROM mcp_registry WHERE id = ?').run(id).changes) > 0;
  }

  listCustom(): McpRegistryRow[] {
    return (this.db.prepare(`SELECT * FROM mcp_registry WHERE kind = 'custom' ORDER BY rowid`).all() as any[]).map(rowToRegistry);
  }

  listPlugins(): McpRegistryRow[] {
    return (this.db.prepare(`SELECT * FROM mcp_registry WHERE kind = 'plugin' ORDER BY rowid`).all() as any[]).map(rowToRegistry);
  }

  listAll(): McpRegistryRow[] {
    return (this.db.prepare(`SELECT * FROM mcp_registry ORDER BY rowid`).all() as any[]).map(rowToRegistry);
  }

  close(): void { this.db.close(); }
}

function rowToRegistry(r: any): McpRegistryRow {
  return { id: r.id, name: r.name, transport: r.transport ?? null, endpoint: r.endpoint ?? null, enabled: r.enabled === 1, kind: r.kind, configJson: r.config_json ?? '{}', updatedAt: r.updated_at ?? null };
}

function parseJsonObj(raw: string | null | undefined): Record<string, unknown> {
  try {
    const v = JSON.parse(raw ?? '{}') as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function parsePluginConfig(raw: string | null | undefined): PluginConfig {
  const v = parseJsonObj(raw);
  return {
    servers: Array.isArray(v.servers) ? v.servers.filter((s): s is string => typeof s === 'string') : [],
    values: v.values && typeof v.values === 'object' && !Array.isArray(v.values) ? (v.values as Record<string, string>) : {},
  };
}

export function parseCustomConfig(raw: string | null | undefined): CustomConfig {
  const v = parseJsonObj(raw);
  const specs = (x: unknown): KvSpec[] =>
    Array.isArray(x)
      ? x.filter((s): s is KvSpec => Boolean(s) && typeof s === 'object' && !Array.isArray(s) && typeof (s as KvSpec).id === 'string' && typeof (s as KvSpec).key === 'string')
      : [];
  return {
    headers: specs(v.headers),
    env: specs(v.env),
    values: v.values && typeof v.values === 'object' && !Array.isArray(v.values) ? (v.values as Record<string, string>) : {},
  };
}

export function assertCustomEndpoint(transport: 'local' | 'remote', endpoint: string): void {
  if (transport === 'remote' && !/^https?:\/\//i.test(endpoint)) {
    throw new RuntimeApiError('validation_error', '远程端点需以 http(s):// 开头', 400);
  }
  if (transport === 'local' && parseCommandLine(endpoint).length === 0) {
    throw new RuntimeApiError('validation_error', '本地启动命令不能为空', 400);
  }
}
