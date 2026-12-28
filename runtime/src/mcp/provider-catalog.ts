import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  MCP_PROXY_TOOL_NAMES, clampTopK, normalizeMcpToolName, searchMcpTools, shouldUseMcpSearch,
  type McpCatalogRecord, type McpSearchResult,
} from './tool-search.js';
import { registerExternalToolNames, registerExternalToolPolicies } from '../server/tool-allowlist.js';
import { registerExternalContextToolNames } from '../server/gui-tools.js';
import {
  catalogFingerprint, policyForMcpTool,
  type ConnectedState, type McpCatalogSnapshot, type McpProviderSnapshot, type McpSearchDiagnostic, type ProviderState,
} from './provider-types.js';
import { IMA_SERVER, authorizedIma } from './provider-security.js';

export function bindExposureFile(s: ProviderState, dataDir: string): void {
  const file = join(dataDir, 'mcp-tool-exposure.json');
  const rows = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
  if (
    !Array.isArray(rows) ||
    rows.some((row) => !Array.isArray(row) || typeof row[0] !== 'string' || !['direct', 'on_demand', 'hidden'].includes(row[1]))
  ) throw new Error('invalid_mcp_exposure');
  s.exposureFile = file;
  s.exposure = new Map(rows);
}

export function exposureOf(s: ProviderState, record: McpCatalogRecord) {
  return s.exposure.get(JSON.stringify([record.serverId, record.toolName]));
}

export function getExposureSettings(s: ProviderState) {
  const search = isDefaultSearch(s);
  return s.records.map((record) => ({
    serverId: record.serverId, toolName: record.toolName, policy: record.policy,
    exposure: exposureOf(s, record) ?? (search ? 'on_demand' : 'direct'),
  }));
}

export function setToolExposure(s: ProviderState, server: string, tool: string, value: unknown): boolean {
  const file = s.exposureFile;
  if (
    !file || (value !== 'direct' && value !== 'on_demand' && value !== 'hidden') ||
    !s.records.some((r) => r.serverId === server && r.toolName === tool)
  ) return false;
  const updated = new Map(s.exposure);
  updated.set(JSON.stringify([server, tool]), value);
  writeFileSync(file + '.tmp', JSON.stringify([...updated]), { mode: 0o600 });
  renameSync(file + '.tmp', file);
  s.exposure = updated;
  s.onCatalogChanged?.({ reason: 'refresh', serverId: server });
  return true;
}

export function recordsForState(state: ConnectedState): McpCatalogRecord[] {
  return state.listed.map((descriptor) => ({
    toolId: `${state.serverId}/${descriptor.name}`,
    serverId: state.serverId,
    toolName: descriptor.name,
    normalizedName: normalizeMcpToolName(state.serverId, descriptor.name),
    ...(typeof descriptor.title === 'string' ? { title: descriptor.title } : {}),
    description: typeof descriptor.description === 'string' ? descriptor.description : `MCP tool ${descriptor.name} from ${state.serverId}`,
    inputSchema: descriptor.inputSchema ?? { type: 'object' },
    ...(descriptor.annotations ? { annotations: descriptor.annotations } : {}),
    policy: policyForMcpTool(descriptor),
    transport: state.server.transport,
    trustScope: state.server.trustScope,
  }));
}

export function publishCatalogNames(s: ProviderState): void {
  const names = s.records.map((record) => record.normalizedName);
  if (s.onToolNamesChanged) { s.onToolNamesChanged(names); return; }
  registerExternalToolNames(names);
  registerExternalToolPolicies(new Map(s.records.map((record) => [record.normalizedName, record.policy])));
  registerExternalContextToolNames(names);
}

export function rebuildAndPublishRecords(s: ProviderState): void {
  s.records = [...s.states.values()].flatMap((connected) => recordsForState(connected));
  publishCatalogNames(s);
}

export function getRecordsSnapshot(s: ProviderState): McpCatalogRecord[] {
  return s.records.flatMap((record) => {
    const exposure = exposureOf(s, record);
    return exposure === 'hidden' ? [] : [{ ...record, ...(exposure ? { exposure } : {}) }];
  });
}

export function isDefaultSearch(s: ProviderState): boolean {
  return shouldUseMcpSearch(s.config.search, s.records.length) && s.states.size > 0;
}

export function isSearchActive(s: ProviderState): boolean {
  return isDefaultSearch(s) || s.records.some((record) => exposureOf(s, record) === 'on_demand');
}

export function searchCatalog(
  s: ProviderState,
  query: string,
  topK?: number,
  serverId?: string,
): { query: string; totalIndexed: number; searchedTools: number; results: McpSearchResult[] } {
  const visible = getRecordsSnapshot(s);
  const records = serverId ? visible.filter((record) => record.serverId === serverId) : visible;
  return {
    query,
    totalIndexed: visible.length,
    searchedTools: records.length,
    results: searchMcpTools(records, query, clampTopK(topK, s.config.search), s.config.search),
  };
}

export function buildSearchDiagnostic(s: ProviderState): McpSearchDiagnostic {
  const active = isSearchActive(s);
  const visible = getRecordsSnapshot(s);
  return {
    enabled: s.config.search.enabled,
    mode: s.config.search.mode,
    active,
    indexedToolCount: visible.length,
    advertisedToolCount: active
      ? MCP_PROXY_TOOL_NAMES.length + visible.filter((r) => r.exposure === 'direct' || (!r.exposure && !isDefaultSearch(s))).length
      : visible.length,
    topKDefault: s.config.search.topKDefault,
    topKMax: s.config.search.topKMax,
    minScore: s.config.search.minScore,
    ...(s.lastRefreshedAt ? { lastRefreshedAt: s.lastRefreshedAt } : {}),
    ...(s.records.length > 0 ? { catalogFingerprint: catalogFingerprint(s.records.map((r) => r.toolId)) } : {}),
    ...(s.catalogDriftFlag ? { catalogDrift: true } : {}),
    ...(s.lastSearchError ? { lastError: s.lastSearchError } : {}),
  };
}

export function buildProviderSnapshot(s: ProviderState): McpProviderSnapshot {
  const servers = [...s.diagnostics.values()].filter((d) => s.config.servers[d.id] !== undefined);
  return {
    enabled: s.config.enabled,
    configuredServers: Object.keys(s.config.servers).length,
    connectedServers: servers.filter((d) => d.status === 'connected').length,
    toolCount: s.records.length,
    search: buildSearchDiagnostic(s),
    servers,
    ...(s.lastProviderError ? { lastError: s.lastProviderError } : {}),
  };
}

export function buildCatalogSnapshot(s: ProviderState): McpCatalogSnapshot {
  const snapshot = buildProviderSnapshot(s);
  const source = s.states.get(IMA_SERVER)?.server;
  const binding = source && authorizedIma(source);
  return {
    ...(binding ? { ima: { generation: binding.generation } } : {}),
    enabled: s.config.enabled,
    initialized: s.initialized,
    primaryLegalSource: s.config.primaryLegalSource ?? null,
    search: snapshot.search,
    servers: snapshot.servers,
    tools: getRecordsSnapshot(s).map((record) => ({
      ...(record.exposure ? { exposure: record.exposure }
        : snapshot.search.active && !isDefaultSearch(s) ? { exposure: 'direct' as const } : {}),
      toolId: record.toolId,
      serverId: record.serverId,
      toolName: record.toolName,
      lastCall: s.states.get(record.serverId)?.lastCalls?.get(record.toolName)?.outcome,
      normalizedName: record.normalizedName,
      ...(record.title ? { title: record.title } : {}),
      description: record.description,
      inputSchema: record.inputSchema,
      ...(record.annotations ? { annotations: record.annotations } : {}),
      policy: record.policy,
      transport: record.transport,
      trustScope: record.trustScope,
    })),
  };
}
