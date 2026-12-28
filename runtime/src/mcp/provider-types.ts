import { createHash } from 'node:crypto';
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import type { McpCapabilityConfig, McpServerConfig } from './config.js';
import type { McpCatalogRecord, McpToolAnnotations } from './tool-search.js';

export const MCP_STARTUP_TIMEOUT_MS = 30_000;
export const STDIO_STARTUP_TIMEOUT_MS = 60_000;
export const MCP_PKULAW_AWAIT_TIMEOUT_MS = 30_000;
export const MCP_REGISTRATION_DELAY_MS = 250;
export const DEFAULT_MCP_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

export interface McpListedTool {
  exposure?: McpCatalogRecord['exposure'];
  name: string;
  title?: string;
  description?: string;
  inputSchema?: unknown;
  annotations?: McpToolAnnotations;
  [key: string]: unknown;
}

export interface McpClientLike {
  listTools(params?: { cursor?: string }, options?: { timeout?: number; signal?: AbortSignal }): Promise<{ tools: McpListedTool[]; nextCursor?: string }>;
  callTool(params: { name: string; arguments?: Record<string, unknown> }, options?: { timeout?: number; signal?: AbortSignal }): Promise<unknown>;
  close(): Promise<void>;
}

export interface McpOauthTransport {
  finishAuth(authorizationCode: string): Promise<void>;
  close(): Promise<void>;
}

export type McpClientFactory = (
  serverId: string,
  server: McpServerConfig,
  options?: { principalId?: string; authProvider?: OAuthClientProvider; onTransport?: (transport: McpOauthTransport) => void },
) => Promise<McpClientLike>;

export type McpServerStatus = 'connecting' | 'connected' | 'error' | 'disabled' | 'deferred';

export interface McpServerDiagnostic {
  id: string;
  enabled: boolean;
  transport: string;
  trustScope: string;
  available: boolean;
  status: McpServerStatus;
  toolCount: number;
  catalogFingerprint?: string;
  catalogDrift?: boolean;
  lastConnectedAt?: string;
  lastError?: string;
}

export interface McpSearchDiagnostic {
  enabled: boolean;
  mode: string;
  active: boolean;
  indexedToolCount: number;
  advertisedToolCount: number;
  topKDefault: number;
  topKMax: number;
  minScore: number;
  lastRefreshedAt?: string;
  catalogFingerprint?: string;
  catalogDrift?: boolean;
  lastError?: string;
}

export interface McpProviderSnapshot {
  enabled: boolean;
  configuredServers: number;
  connectedServers: number;
  toolCount: number;
  search: McpSearchDiagnostic;
  servers: McpServerDiagnostic[];
  lastError?: string;
}

export interface McpCatalogSnapshot {
  ima?: { generation: string };
  enabled: boolean;
  initialized: boolean;
  primaryLegalSource: string | null;
  search: McpSearchDiagnostic;
  servers: McpServerDiagnostic[];
  tools: McpCatalogRecord[];
}

export interface ConnectedState {
  lastCalls?: Map<string, { outcome?: 'success' | 'error' | 'cancelled' }>;
  serverId: string;
  principalId?: string;
  candidates: McpServerConfig[];
  activeCandidateIndex: number;
  server: McpServerConfig;
  client: McpClientLike;
  listed: McpListedTool[];
  catalogFingerprint?: string;
  catalogDrift?: boolean;
  lastConnectedAt: string;
  lastError?: string;
  generation: number;
  inFlight: Set<Promise<unknown>>;
}

export interface McpCatalogChangeInfo {
  reason: 'connected' | 'refresh' | 'reconnect';
  serverId?: string;
}

export type McpOutboundGate = (domain: string) => void;

export interface McpProviderOptions {
  config: McpCapabilityConfig;
  clientFactory?: McpClientFactory;
  resolvePkulawFallbackToken?: () => string | undefined;
  nowIso?: () => string;
  assertOutbound?: McpOutboundGate;
  onToolNamesChanged?: (names: readonly string[]) => void;
  onCatalogChanged?: (info: McpCatalogChangeInfo) => void;
  oauthProviderFactory?: (serverId: string, server: McpServerConfig, principalId?: string) => OAuthClientProvider | undefined;
  resolvePrincipalHeaders?: (
    serverId: string,
    server: McpServerConfig,
    principalId: string,
  ) => Promise<Record<string, string> | undefined> | Record<string, string> | undefined;
}

export interface McpSyncProjectedOptions {
  awaitConnect?: boolean;
  secretValues?: readonly string[];
}

export interface McpProjectionSyncResult {
  added: string[];
  updated: string[];
  removed: string[];
  skippedCollisions: string[];
}

export interface ProviderState {
  readonly config: McpCapabilityConfig;
  readonly initialConfigEnabled: boolean;
  readonly fileServerIds: ReadonlySet<string>;
  readonly projectedServerIds: Set<string>;
  readonly projectedSignatures: Map<string, string>;
  projectedSecretValues: string[];
  projectionQueue: Promise<void>;
  lastProjectedConnects: Promise<void>;
  readonly clientFactory: McpClientFactory;
  readonly resolveFallbackToken: () => string | undefined;
  readonly nowIso: () => string;
  readonly onToolNamesChanged?: (names: readonly string[]) => void;
  readonly onCatalogChanged?: (info: McpCatalogChangeInfo) => void;
  assertOutbound?: McpOutboundGate;
  readonly states: Map<string, ConnectedState>;
  readonly principalStates: Map<string, ConnectedState>;
  readonly pendingTransports: Map<string, McpOauthTransport>;
  readonly principalConnects: Map<string, Promise<ConnectedState>>;
  oauthProviderFactory?: McpProviderOptions['oauthProviderFactory'];
  resolvePrincipalHeaders?: McpProviderOptions['resolvePrincipalHeaders'];
  readonly diagnostics: Map<string, McpServerDiagnostic>;
  records: McpCatalogRecord[];
  initPromise?: Promise<void>;
  initialized: boolean;
  closing: boolean;
  readonly lifecycle: AbortController;
  readonly connectingClients: Set<McpClientLike>;
  catalogDriftFlag: boolean;
  lastRefreshedAt?: string;
  lastSearchError?: string;
  lastProviderError?: string;
  readonly pendingPkulawServerIds: Set<string>;
  readonly pkulawInitializationPromise: Promise<void>;
  resolvePkulawInitialization: () => void;
  readonly lazyConnects: Map<string, Promise<void>>;
  readonly reconnectsInFlight: Map<string, Promise<McpClientLike>>;
  exposureFile?: string;
  exposure: Map<string, NonNullable<McpCatalogRecord['exposure']>>;
}

export function mcpOutboundDomain(serverId: string, transport: string): string {
  return `mcp:${serverId}:${transport}`;
}

export function serverWithStartupTimeout(server: McpServerConfig, startupTimeoutMs: number = MCP_STARTUP_TIMEOUT_MS): McpServerConfig {
  return server.transport === 'stdio'
    ? { ...server, timeoutMs: Math.max(server.timeoutMs, STDIO_STARTUP_TIMEOUT_MS) }
    : { ...server, timeoutMs: Math.min(server.timeoutMs, startupTimeoutMs) };
}

export function policyForMcpTool(descriptor: McpListedTool): 'auto' | 'on-request' {
  const a = descriptor.annotations;
  return a?.readOnlyHint === true && !a.openWorldHint && !a.destructiveHint ? 'auto' : 'on-request';
}

export async function closeMcpClient(client: { close(): Promise<void> } | undefined): Promise<void> {
  try { await client?.close(); } catch { /* closing a half-broken transport must never affect the main flow */ }
}

export async function waitForAtMost<T>(promise: Promise<T> | undefined, timeoutMs: number): Promise<'ready' | 'timeout'> {
  if (!promise) return 'ready';
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise.then(() => 'ready' as const),
      new Promise<'timeout'>((resolve) => { timer = setTimeout(() => resolve('timeout'), Math.max(0, timeoutMs)); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function shouldAwaitPkulawMcpInitialization(prompt: string, config: McpCapabilityConfig | undefined): boolean {
  if (!config?.enabled) return false;
  const hasEnabled = Object.entries(config.servers).some(([id, srv]) => srv.enabled && /^pkulaw/i.test(id));
  return hasEnabled && /北大法宝|PKULaw|法律调研|多源调研/i.test(prompt);
}

export function identityScopeKey(serverId: string, principalId?: string): string {
  return `${principalId?.trim() || ''}\0${serverId}`;
}

export function catalogFingerprint(values: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify([...values].sort())).digest('hex').slice(0, 16);
}

export function projectedConfigSignature(server: McpServerConfig): string {
  return createHash('sha256').update(JSON.stringify(server)).digest('hex');
}

export function isLazyServer(s: ProviderState, serverId: string): boolean {
  return s.config.servers[serverId]?.prewarm === false;
}

export function candidateSecrets(s: ProviderState): McpServerConfig[] {
  const all: McpServerConfig[] = [];
  for (const server of Object.values(s.config.servers)) all.push(server);
  for (const state of s.states.values()) all.push(...state.candidates);
  for (const state of s.principalStates.values()) all.push(...state.candidates);
  return all;
}
