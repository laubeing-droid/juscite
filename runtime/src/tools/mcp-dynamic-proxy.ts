/**
 * B5 外部 MCP 动态目录拉取、BM25 发现四件套与代理调用辅助（供 tools/mcp-server.ts 使用）。
 */
import { BACKGROUND_APPROVAL_TTL_MS } from '../server/approval-gate.js';
import { DEFAULT_MCP_SEARCH, type McpSearchConfig } from '../mcp/config.js';
import {
  MCP_CALL_TOOL_NAME, MCP_DESCRIBE_TOOL_NAME, MCP_REFRESH_CATALOG_TOOL_NAME, MCP_SEARCH_TOOL_NAME,
  clampTopK, describeCatalogRecord, searchMcpTools, validateMcpArguments, validateSearchArguments,
  type McpCatalogRecord,
} from '../mcp/tool-search.js';
import { runtimeFetch } from './runtime-face.js';
import { ToolError, ToolResultIsError } from './tool-result.js';

export interface McpCatalogSnapshot {
  enabled: boolean; initialized: boolean; primaryLegalSource: string | null;
  search: { enabled: boolean; mode: string; active: boolean; indexedToolCount: number; advertisedToolCount: number; topKDefault: number; topKMax: number; minScore: number };
  servers: Array<Record<string, unknown>>; tools: McpCatalogRecord[];
}
export interface DynamicTool {
  name: string; description: string; inputSchema: Record<string, unknown>;
  policy: 'auto' | 'on-request' | 'never'; kind: 'search' | 'describe' | 'call' | 'refresh' | 'external'; toolId?: string;
}

const EMPTY_CATALOG: McpCatalogSnapshot = {
  enabled: false, initialized: true, primaryLegalSource: null,
  search: { enabled: false, mode: 'auto', active: false, indexedToolCount: 0, advertisedToolCount: 0, topKDefault: DEFAULT_MCP_SEARCH.topKDefault, topKMax: DEFAULT_MCP_SEARCH.topKMax, minScore: DEFAULT_MCP_SEARCH.minScore },
  servers: [], tools: [],
};
let catalogCache: { at: number; value: McpCatalogSnapshot } | undefined;

export async function fetchMcpCatalog(force = false): Promise<McpCatalogSnapshot> {
  if (!force && catalogCache && Date.now() - catalogCache.at < 1_500) return catalogCache.value;
  try {
    const res = await runtimeFetch('/v1/runtime/mcp/catalog', { timeoutMs: 5_000 });
    const value = res.status === 200 && res.body && typeof res.body === 'object' ? (res.body as McpCatalogSnapshot) : EMPTY_CATALOG;
    catalogCache = { at: Date.now(), value };
    return value;
  } catch {
    catalogCache = { at: Date.now(), value: EMPTY_CATALOG };
    return EMPTY_CATALOG;
  }
}

export function buildDynamicTools(catalog: McpCatalogSnapshot): DynamicTool[] {
  if (!catalog.enabled || !catalog.tools.length) return [];
  const proxies: DynamicTool[] = catalog.search.active ? [
    { name: MCP_SEARCH_TOOL_NAME, description: 'Search connected MCP tools by natural-language intent, server, action, and parameter names.', inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'The user intent or task to find MCP tools for.' }, topK: { type: 'number', description: 'Maximum number of matching tools to return.' }, serverId: { type: 'string', description: 'Optional MCP server id to search within.' } }, required: ['query'] }, policy: 'auto', kind: 'search' },
    { name: MCP_DESCRIBE_TOOL_NAME, description: 'Return the full schema and metadata for a connected MCP tool found by mcp_search.', inputSchema: { type: 'object', properties: { toolId: { type: 'string', description: 'Canonical MCP tool id in the form serverId/toolName.' } }, required: ['toolId'] }, policy: 'auto', kind: 'describe' },
    { name: MCP_CALL_TOOL_NAME, description: 'Call a connected MCP tool by canonical tool id with JSON arguments.', inputSchema: { type: 'object', properties: { toolId: { type: 'string', description: 'Canonical MCP tool id in the form serverId/toolName.' }, arguments: { type: 'object', description: 'Arguments matching the MCP tool input schema.' } }, required: ['toolId', 'arguments'] }, policy: 'on-request', kind: 'call' },
    { name: MCP_REFRESH_CATALOG_TOOL_NAME, description: 'Refresh the MCP tool catalog and rebuild the local search index.', inputSchema: { type: 'object', properties: {} }, policy: 'auto', kind: 'refresh' },
  ] : [];
  return proxies.concat(catalog.tools.filter((r) => r.exposure === 'direct' || (!catalog.search.active && !r.exposure)).map((r) => ({
    name: r.normalizedName, description: r.description || `MCP tool ${r.toolName} from ${r.serverId}`,
    inputSchema: (r.inputSchema as Record<string, unknown>) ?? { type: 'object' }, policy: r.policy, kind: 'external' as const, toolId: r.toolId,
  })));
}

export async function runDynamicMcpTool(
  tool: DynamicTool, args: Record<string, unknown>,
  resolveThread: (toolName: string) => Promise<{ threadId: string; turnId?: string; workspace?: string; callId?: string; background?: boolean }>,
): Promise<Record<string, unknown> | ToolResultIsError> {
  const catalog = await fetchMcpCatalog(tool.kind === 'refresh');
  if (tool.kind === 'search') {
    const query = typeof args.query === 'string' ? args.query.trim() : '';
    if (!query) return new ToolResultIsError({ error: 'query is required' });
    const serverId = typeof args.serverId === 'string' ? args.serverId.trim() : '';
    const cfg: McpSearchConfig = { ...DEFAULT_MCP_SEARCH, enabled: true, mode: catalog.search.mode as McpSearchConfig['mode'], topKDefault: catalog.search.topKDefault, topKMax: catalog.search.topKMax, minScore: catalog.search.minScore };
    const records = serverId ? catalog.tools.filter((r) => r.serverId === serverId) : catalog.tools;
    return { query, totalIndexed: catalog.tools.length, searchedTools: records.length, results: searchMcpTools(records, query, clampTopK(args.topK, cfg), cfg) };
  }
  if (tool.kind === 'describe') {
    const tid = typeof args.toolId === 'string' ? args.toolId.trim() : '';
    const rec = catalog.tools.find((e) => e.toolId === tid);
    return rec ? describeCatalogRecord(rec) : new ToolResultIsError({ error: `unknown MCP tool: ${tid || '(missing toolId)'}` });
  }
  if (tool.kind === 'refresh') {
    const res = await runtimeFetch('/v1/runtime/mcp/refresh', { method: 'POST', body: {}, timeoutMs: 120_000 });
    if (res.status !== 200 || !res.body) throw new ToolError(`MCP catalog refresh failed (${res.status}: ${res.body?.message ?? 'no message'})`);
    return res.body as Record<string, unknown>;
  }
  const ctx = await resolveThread(tool.kind === 'call' ? MCP_CALL_TOOL_NAME : tool.name);
  const toolId = tool.kind === 'call' ? (typeof args.toolId === 'string' ? args.toolId.trim() : '') : (tool.toolId ?? '');
  const callArgs = tool.kind === 'call' ? (args.arguments && typeof args.arguments === 'object' && !Array.isArray(args.arguments) ? (args.arguments as Record<string, unknown>) : {}) : args;
  const record = catalog.tools.find((e) => e.toolId === toolId);
  if (!record) return new ToolResultIsError({ error: `unknown MCP tool: ${toolId || '(missing toolId)'}` });
  const hard = [...validateMcpArguments(callArgs, record.inputSchema), ...validateSearchArguments(record.toolName, callArgs)].filter((i) => !i.startsWith('[soft]'));
  if (hard.length) return new ToolResultIsError({ error: `MCP arguments do not match the schema for ${toolId}`, code: 'mcp_argument_validation_failed', issues: hard, inputSchema: record.inputSchema ?? { type: 'object' } });
  const res = await runtimeFetch('/v1/runtime/mcp/call', {
    method: 'POST', timeoutMs: ctx.background ? BACKGROUND_APPROVAL_TTL_MS + 180_000 : 180_000,
    body: { toolId, arguments: callArgs, threadId: ctx.threadId, ...(ctx.turnId !== undefined ? { turnId: ctx.turnId } : {}), ...(ctx.workspace !== undefined ? { workspace: ctx.workspace } : {}), ...(ctx.callId !== undefined ? { callId: ctx.callId } : {}) },
  });
  if (res.status !== 200 || !res.body || typeof res.body !== 'object') throw new ToolError(`MCP tool ${toolId} failed (${res.status}: ${res.body?.message ?? 'no message'})`);
  return res.body.isError === true ? new ToolResultIsError(res.body) : (res.body as Record<string, unknown>);
}
