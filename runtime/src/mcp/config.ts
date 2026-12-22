/**
 * B5 MCP provider configuration (audit named-caliber-1.md §B5 全量目标深度).
 *
 * The original runtime (juscite-Kun版) received an `McpCapabilityConfig`
 * through its capability manifest (contracts/capabilities.js:76-137):
 *   {enabled, servers{<id>: McpServerConfig}, search{...}, primaryLegalSource?}
 *
 * This runtime has no in-process plugin marketplace yet, so the landing
 * channel for the same shape is a JSON file:
 *   JUSCITE_MCP_CONFIG env var  >  <dataDir>/mcp.json
 * (env wins; a malformed/missing file is a named diagnostic, never a boot
 * failure - MCP disconnection must not take the main flow down, §B5 ①).
 *
 * Defaults mirror the original schema exactly (probe-b3-pkulaw guards them):
 *   search.enabled=true, mode='auto', autoThresholdToolCount=24,
 *   topKDefault=5, topKMax=10, minScore=0.15, bm25={k1:1.2,b:0.75};
 *   server.timeoutMs=30000; transport ∈ stdio|sse|streamable-http;
 *   trustScope ∈ user|workspace.
 *
 * P13-W29 (U0005 响应体上限): explicit-but-illegal maxResponseBytes (0/negative/
 * non-integer) falls back to the default (2MiB, enforced by the provider) and
 * leaves a named stderr diagnostic (normalizeMcpServer); the contract itself
 * (maxResponseBytes?: number) was landed with the P04-W51 transport guard.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export type McpTransportKind = 'stdio' | 'sse' | 'streamable-http';
export type McpTrustScope = 'user' | 'workspace';
export type McpToolDiscoveryMode = 'direct' | 'search' | 'auto';
export type LegalResearchPrimarySource = 'pkulaw' | 'yuandian' | 'wk';

/** P14-W61 (K0204): non-secret OAuth metadata for an MCP server.
 * Secrets (client_secret, access/refresh tokens, PKCE verifier) NEVER belong
 * in mcp.json and are stripped by normalizeMcpServer. */
export interface McpOauthConfig {
  issuer?: string;
  clientId?: string;
  scopes?: string[];
}

export interface McpServerConfig {
  enabled: boolean;
  transport: McpTransportKind;
  command?: string;
  args: string[];
  url?: string;
  headers: Record<string, string>;
  env: Record<string, string>;
  trustScope: McpTrustScope;
  trustedWorkspaceRoots: string[];
  timeoutMs: number;
  /** 批7-10 P4 首字延迟处置（issue #28）：预热白名单成员开关。
   * absent/true = 冷启动即连接（既有行为，默认）；false = 懒连接——
   * 启动不建连（诊断 deferred），连接时机延后到首次调用
   * （mcp_call 按具名 toolId / mcp_refresh 显式重列 / pkulaw 研究提示等待）。 */
  prewarm?: boolean;
  /** HTTP/SSE 响应体积上限（字节）；未配置或非法值回退默认 2MiB。 */
  maxResponseBytes?: number;
  /** Optional non-secret OAuth client metadata (whitelist-sanitized). */
  oauth?: McpOauthConfig;
}

export interface McpSearchConfig {
  enabled: boolean;
  mode: McpToolDiscoveryMode;
  autoThresholdToolCount: number;
  topKDefault: number;
  topKMax: number;
  minScore: number;
  bm25: { k1: number; b: number };
}

export interface McpCapabilityConfig {
  enabled: boolean;
  servers: Record<string, McpServerConfig>;
  search: McpSearchConfig;
  primaryLegalSource?: LegalResearchPrimarySource;
}

export const DEFAULT_MCP_SEARCH: Readonly<McpSearchConfig> = Object.freeze({
  enabled: true,
  mode: 'auto',
  autoThresholdToolCount: 24,
  topKDefault: 5,
  topKMax: 10,
  minScore: 0.15,
  bm25: { k1: 1.2, b: 0.75 },
});

export const DEFAULT_MCP_SERVER_TIMEOUT_MS = 30_000;

export function defaultMcpConfig(): McpCapabilityConfig {
  return {
    enabled: false,
    servers: {},
    search: { ...DEFAULT_MCP_SEARCH, bm25: { ...DEFAULT_MCP_SEARCH.bm25 } },
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function stringRecord(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  );
}

function positiveInt(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function nonNegative(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

export function normalizeMcpSearch(raw: unknown): McpSearchConfig {
  const value = isRecord(raw) ? raw : {};
  const bm25 = isRecord(value.bm25) ? value.bm25 : {};
  const topKMax = positiveInt(value.topKMax, DEFAULT_MCP_SEARCH.topKMax);
  let topKDefault = positiveInt(value.topKDefault, DEFAULT_MCP_SEARCH.topKDefault);
  if (topKDefault > topKMax) topKDefault = topKMax; // original superRefine rejects; we clamp and keep serving
  return {
    enabled: value.enabled !== false,
    mode: value.mode === 'direct' || value.mode === 'search' || value.mode === 'auto' ? value.mode : 'auto',
    autoThresholdToolCount: positiveInt(value.autoThresholdToolCount, DEFAULT_MCP_SEARCH.autoThresholdToolCount),
    topKDefault,
    topKMax,
    minScore: nonNegative(value.minScore, DEFAULT_MCP_SEARCH.minScore),
    bm25: {
      k1: nonNegative(bm25.k1, DEFAULT_MCP_SEARCH.bm25.k1) || DEFAULT_MCP_SEARCH.bm25.k1,
      b: Math.min(1, nonNegative(bm25.b, DEFAULT_MCP_SEARCH.bm25.b)),
    },
  };
}

function normalizeMcpOauth(serverId: string, raw: unknown): McpOauthConfig | undefined {
  if (!isRecord(raw)) return undefined;
  const out: McpOauthConfig = {};
  if (typeof raw.issuer === 'string' && raw.issuer.trim()) {
    const trimmed = raw.issuer.trim();
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new Error(`MCP server ${serverId}: oauth.issuer must be a valid http or https URL`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`MCP server ${serverId}: oauth.issuer must use http or https`);
    }
    out.issuer = parsed.href.endsWith('/') ? parsed.href.slice(0, -1) : parsed.href;
  }
  if (typeof raw.clientId === 'string' && raw.clientId.trim()) {
    out.clientId = raw.clientId.trim();
  }
  if (Array.isArray(raw.scopes)) {
    const scopes = [...new Set(raw.scopes.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).map((s) => s.trim()))];
    if (scopes.length > 0) out.scopes = scopes;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function normalizeMcpServer(serverId: string, raw: unknown): McpServerConfig {
  if (!isRecord(raw)) throw new Error(`MCP server ${serverId}: config must be an object`);
  const transport = raw.transport;
  if (transport !== 'stdio' && transport !== 'sse' && transport !== 'streamable-http') {
    throw new Error(`MCP server ${serverId}: transport must be stdio|sse|streamable-http`);
  }
  const command = typeof raw.command === 'string' && raw.command.trim() ? raw.command.trim() : undefined;
  const url = typeof raw.url === 'string' && raw.url.trim() ? raw.url.trim() : undefined;
  if (transport === 'stdio' && !command) throw new Error(`MCP server ${serverId}: stdio requires command`);
  if (transport !== 'stdio') {
    if (!url) throw new Error(`MCP server ${serverId}: ${transport} requires url`);
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`MCP server ${serverId}: url must use http or https`);
    }
  }
  // U0005: 显式给出的非法 maxResponseBytes（0/负/非整数/非数字）回落缺省并记
  // 具名诊断（stderr；缺省 2MiB=2097152 由 provider DEFAULT_MCP_MAX_RESPONSE_
  // BYTES 收口——本文件不 import provider，避免循环依赖）。缺省（undefined）
  // 不诊断。
  if (raw.maxResponseBytes !== undefined
      && !(typeof raw.maxResponseBytes === 'number' && Number.isInteger(raw.maxResponseBytes) && raw.maxResponseBytes > 0)) {
    process.stderr.write(`[mcp] MCP server ${serverId}: invalid maxResponseBytes ${JSON.stringify(raw.maxResponseBytes)} - falling back to the default 2097152 bytes\n`);
  }
  const oauth = raw.oauth !== undefined ? normalizeMcpOauth(serverId, raw.oauth) : undefined;
  return {
    enabled: raw.enabled !== false,
    transport,
    ...(command ? { command } : {}),
    args: Array.isArray(raw.args) ? raw.args.filter((a): a is string => typeof a === 'string') : [],
    ...(url ? { url } : {}),
    headers: stringRecord(raw.headers),
    env: stringRecord(raw.env),
    trustScope: raw.trustScope === 'user' ? 'user' : 'workspace',
    trustedWorkspaceRoots: Array.isArray(raw.trustedWorkspaceRoots)
      ? raw.trustedWorkspaceRoots.filter((v): v is string => typeof v === 'string')
      : [],
    timeoutMs: positiveInt(raw.timeoutMs, DEFAULT_MCP_SERVER_TIMEOUT_MS),
    // 只有显式 false 才入懒连接；缺省/其他值一律沿既有预热行为（fail toward current）
    ...(raw.prewarm === false ? { prewarm: false } : {}),
    ...(typeof raw.maxResponseBytes === 'number' && Number.isInteger(raw.maxResponseBytes) && raw.maxResponseBytes > 0
      ? { maxResponseBytes: raw.maxResponseBytes }
      : {}),
    ...(oauth ? { oauth } : {}),
  };
}

/** Parse the capability JSON shape. Throws on invalid server entries (the
 * loader turns that into a named diagnostic; the provider is never built
 * half-configured). */
export function parseMcpConfig(raw: unknown): McpCapabilityConfig {
  if (!isRecord(raw)) throw new Error('MCP config must be an object');
  const serversRaw = isRecord(raw.servers) ? raw.servers : {};
  const servers: Record<string, McpServerConfig> = {};
  for (const [serverId, server] of Object.entries(serversRaw)) {
    servers[serverId] = normalizeMcpServer(serverId, server);
  }
  const primary = raw.primaryLegalSource;
  return {
    enabled: raw.enabled === true,
    servers,
    search: normalizeMcpSearch(raw.search),
    ...(primary === 'pkulaw' || primary === 'yuandian' || primary === 'wk'
      ? { primaryLegalSource: primary }
      : {}),
  };
}

/** Config file source: explicit env path first, then <dataDir>/mcp.json. */
export function mcpConfigPath(dataDir: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const explicit = env.JUSCITE_MCP_CONFIG?.trim();
  if (explicit) return explicit;
  const candidate = join(dataDir, 'mcp.json');
  return existsSync(candidate) ? candidate : undefined;
}

export interface McpConfigLoadResult {
  config: McpCapabilityConfig;
  path?: string;
  /** Named, credential-free load error (stderr + diagnostics only). */
  error?: string;
}

export function loadMcpConfig(options: { dataDir: string; env?: NodeJS.ProcessEnv }): McpConfigLoadResult {
  const env = options.env ?? process.env;
  const path = mcpConfigPath(options.dataDir, env);
  if (!path) return { config: defaultMcpConfig() };
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    return { config: parseMcpConfig(parsed), path };
  } catch (err) {
    return {
      config: defaultMcpConfig(),
      path,
      error: `MCP config load failed (${path}): ${String((err as Error)?.message ?? err).slice(0, 300)}`,
    };
  }
}
