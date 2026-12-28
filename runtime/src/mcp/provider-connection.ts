import type { McpServerConfig } from './config.js';
import { createPkulawConnectionCandidates } from './pkulaw-fallback-auth.js';
import {
  MCP_STARTUP_TIMEOUT_MS, candidateSecrets, catalogFingerprint, closeMcpClient,
  identityScopeKey, serverWithStartupTimeout,
  type ConnectedState, type McpClientLike, type McpListedTool, type McpServerDiagnostic, type ProviderState,
} from './provider-types.js';
import { gateOutbound, redactMcpErrorMessage, redactedMcpError } from './provider-security.js';
import { listAllTools } from './provider-transport.js';
import { rebuildAndPublishRecords } from './provider-catalog.js';

export function usesPrincipalIsolation(s: ProviderState, serverId: string, server: McpServerConfig, principalId?: string): boolean {
  if (!principalId || !principalId.trim()) return false;
  if (s.principalStates.has(identityScopeKey(serverId, principalId))) return true;
  if (s.resolvePrincipalHeaders) return true;
  return Boolean(server.oauth && s.oauthProviderFactory);
}

async function openCandidateClient(
  s: ProviderState,
  serverId: string,
  candidate: McpServerConfig,
  principalId?: string,
): Promise<McpClientLike> {
  const authProvider = candidate.oauth && s.oauthProviderFactory
    ? s.oauthProviderFactory(serverId, candidate, principalId)
    : undefined;
  const transportKey = identityScopeKey(serverId, principalId);
  gateOutbound(s, serverId, candidate.transport);
  const client = await s.clientFactory(serverId, candidate, {
    ...(principalId ? { principalId } : {}),
    ...(authProvider ? { authProvider } : {}),
    onTransport: (transport) => { s.pendingTransports.set(transportKey, transport); },
  });
  s.pendingTransports.delete(transportKey);
  return client;
}

export function settlePkulaw(s: ProviderState, serverId: string): void {
  s.pendingPkulawServerIds.delete(serverId);
  if (s.pendingPkulawServerIds.size === 0) s.resolvePkulawInitialization();
}

export function ensureServerConnected(s: ProviderState, serverId: string): Promise<void> {
  if (s.closing) return Promise.resolve();
  const server = s.config.servers[serverId];
  if (!server || !server.enabled || s.states.has(serverId)) return Promise.resolve();
  const inFlight = s.lazyConnects.get(serverId);
  if (inFlight) return inFlight;
  const connect = connectOne(s, serverId, server).finally(() => { s.lazyConnects.delete(serverId); });
  s.lazyConnects.set(serverId, connect);
  return connect;
}

async function tryConnectCandidate(
  s: ProviderState,
  serverId: string,
  server: McpServerConfig,
  candidates: McpServerConfig[],
  index: number,
): Promise<'connected' | 'aborted' | { error: string }> {
  const candidate = serverWithStartupTimeout(candidates[index]!, MCP_STARTUP_TIMEOUT_MS);
  let client: McpClientLike | undefined;
  try {
    client = await openCandidateClient(s, serverId, candidate);
    if (s.closing || !server.enabled) { await closeMcpClient(client); return 'aborted'; }
    s.connectingClients.add(client);
    const listed = await listAllTools(client, candidate.timeoutMs);
    if (s.closing || !server.enabled) { await closeMcpClient(client); return 'aborted'; }
    const fingerprint = catalogFingerprint(listed.map((tool) => tool.name));
    const lastConnectedAt = s.nowIso();
    s.states.set(serverId, {
      serverId, candidates, activeCandidateIndex: index, server: candidate, client, listed,
      catalogFingerprint: fingerprint, lastConnectedAt, generation: 1, inFlight: new Set(),
    });
    s.diagnostics.set(serverId, {
      id: serverId, enabled: true, transport: server.transport, trustScope: server.trustScope,
      available: true, status: 'connected', toolCount: listed.length, catalogFingerprint: fingerprint, lastConnectedAt,
    });
    rebuildAndPublishRecords(s);
    s.onCatalogChanged?.({ reason: 'connected', serverId });
    settlePkulaw(s, serverId);
    return 'connected';
  } catch (error) {
    await closeMcpClient(client);
    return { error: redactMcpErrorMessage(error, [...candidates, ...candidateSecrets(s)], s.projectedSecretValues) };
  } finally {
    if (client) s.connectingClients.delete(client);
  }
}

export async function connectOne(s: ProviderState, serverId: string, server: McpServerConfig): Promise<void> {
  if (!server.enabled) { settlePkulaw(s, serverId); return; }
  const candidates = createPkulawConnectionCandidates(server, s.resolveFallbackToken());
  let lastError: string | undefined;
  for (let index = 0; index < candidates.length; index += 1) {
    const outcome = await tryConnectCandidate(s, serverId, server, candidates, index);
    if (outcome === 'connected' || outcome === 'aborted') return;
    lastError = outcome.error;
  }
  s.lastProviderError = lastError ?? `MCP server ${serverId} has no usable connection candidate`;
  if (!server.enabled) return;
  s.diagnostics.set(serverId, {
    id: serverId, enabled: true, transport: server.transport, trustScope: server.trustScope,
    available: false, status: 'error', toolCount: 0, lastError: s.lastProviderError,
  });
  settlePkulaw(s, serverId);
}

async function connectPrincipal(
  s: ProviderState,
  serverId: string,
  server: McpServerConfig,
  principalId: string,
  key: string,
): Promise<ConnectedState> {
  const extraHeaders = s.resolvePrincipalHeaders ? await s.resolvePrincipalHeaders(serverId, server, principalId) : undefined;
  const mergedServer: McpServerConfig = extraHeaders ? { ...server, headers: { ...server.headers, ...extraHeaders } } : server;
  const candidate = serverWithStartupTimeout(mergedServer, MCP_STARTUP_TIMEOUT_MS);
  let client: McpClientLike | undefined;
  try {
    client = await openCandidateClient(s, serverId, candidate, principalId);
    if (s.closing || !server.enabled) { await closeMcpClient(client); throw new Error('MCP provider is closing'); }
    const listed = await listAllTools(client, candidate.timeoutMs);
    const state: ConnectedState = {
      serverId, principalId, candidates: [candidate], activeCandidateIndex: 0, server: candidate, client, listed,
      catalogFingerprint: catalogFingerprint(listed.map((tool) => tool.name)),
      lastConnectedAt: s.nowIso(), generation: 1, inFlight: new Set(),
    };
    s.principalStates.set(key, state);
    return state;
  } catch (error) {
    await closeMcpClient(client);
    throw redactedMcpError(error, [candidate, ...candidateSecrets(s)]);
  }
}

export async function ensurePrincipalConnected(s: ProviderState, serverId: string, principalId: string): Promise<ConnectedState> {
  if (s.closing) throw new Error('MCP provider is closing');
  const server = s.config.servers[serverId];
  if (!server || !server.enabled) throw new Error(`MCP server ${serverId} is disabled`);
  const key = identityScopeKey(serverId, principalId);
  const existing = s.principalStates.get(key);
  if (existing) return existing;
  const inFlight = s.principalConnects.get(key);
  if (inFlight) return inFlight;
  const connect = connectPrincipal(s, serverId, server, principalId, key).finally(() => { s.principalConnects.delete(key); });
  s.principalConnects.set(key, connect);
  return connect;
}

export async function reconnectOAuthServer(s: ProviderState, serverId: string, principalId?: string): Promise<void> {
  const server = s.config.servers[serverId];
  if (!server || !server.enabled) return;
  if (principalId && principalId.trim()) {
    const key = identityScopeKey(serverId, principalId);
    const old = s.principalStates.get(key);
    if (old) { s.principalStates.delete(key); await closeMcpClient(old.client); }
    await ensurePrincipalConnected(s, serverId, principalId.trim());
    return;
  }
  const old = s.states.get(serverId);
  if (old) { s.states.delete(serverId); await closeMcpClient(old.client); }
  await ensureServerConnected(s, serverId);
}

export async function completeOAuth(s: ProviderState, serverId: string, authorizationCode: string, principalId?: string): Promise<void> {
  const key = identityScopeKey(serverId, principalId);
  const transport = s.pendingTransports.get(key);
  s.pendingTransports.delete(key);
  if (!transport) throw new Error(`MCP server ${serverId}: no pending OAuth transport`);
  try { await transport.finishAuth(authorizationCode); } finally { await closeMcpClient(transport); }
  await reconnectOAuthServer(s, serverId, principalId);
}

async function drainInFlight(state: ConnectedState): Promise<void> {
  if (state.inFlight.size === 0) return;
  await Promise.race([
    Promise.allSettled([...state.inFlight]),
    new Promise<'drain-timeout'>((resolve) => {
      const timer = setTimeout(() => resolve('drain-timeout'), Math.max(1_000, state.server.timeoutMs));
      timer.unref?.();
    }),
  ]);
}

function reconnectCandidateIndexes(state: ConnectedState): number[] {
  const nextIndex = state.activeCandidateIndex + 1 < state.candidates.length
    ? state.activeCandidateIndex + 1
    : state.activeCandidateIndex;
  return [
    ...Array.from({ length: state.candidates.length - nextIndex }, (_, offset) => nextIndex + offset),
    ...(nextIndex === state.activeCandidateIndex ? [] : [state.activeCandidateIndex]),
  ];
}

function publishReconnectedCatalog(s: ProviderState, state: ConnectedState, listed: McpListedTool[]): void {
  const previousFingerprint = catalogFingerprint(s.records.map((record) => record.toolId));
  rebuildAndPublishRecords(s);
  if (previousFingerprint !== catalogFingerprint(s.records.map((record) => record.toolId))) {
    s.onCatalogChanged?.({ reason: 'reconnect', serverId: state.serverId });
  }
  s.diagnostics.set(state.serverId, {
    ...(s.diagnostics.get(state.serverId) as McpServerDiagnostic),
    available: true, status: 'connected', toolCount: listed.length,
    catalogFingerprint: catalogFingerprint(listed.map((tool) => tool.name)), lastConnectedAt: state.lastConnectedAt,
  });
}

async function tryReconnectCandidate(
  s: ProviderState,
  state: ConnectedState,
  stateMap: Map<string, ConnectedState>,
  stateKey: string,
  index: number,
): Promise<{ ok: true; client: McpClientLike } | { ok: false; error: unknown }> {
  const candidate = serverWithStartupTimeout(state.candidates[index]!, MCP_STARTUP_TIMEOUT_MS);
  let client: McpClientLike | undefined;
  try {
    client = await openCandidateClient(s, state.serverId, candidate, state.principalId);
    s.connectingClients.add(client);
    if (s.closing || !stateMap.has(stateKey)) throw new Error('MCP server stopped');
    state.server = candidate;
    state.activeCandidateIndex = index;
    state.client = client;
    state.generation += 1;
    state.lastCalls = undefined;
    state.lastConnectedAt = s.nowIso();
    state.lastError = undefined;
    const listed = await listAllTools(client, candidate.timeoutMs);
    if (s.closing || !stateMap.has(stateKey)) throw new Error('MCP server stopped');
    state.listed = listed;
    if (!state.principalId) publishReconnectedCatalog(s, state, listed);
    return { ok: true, client };
  } catch (error) {
    await closeMcpClient(client);
    return { ok: false, error };
  } finally {
    if (client) s.connectingClients.delete(client);
  }
}

export async function reconnectOnce(s: ProviderState, state: ConnectedState): Promise<McpClientLike> {
  const stateMap = state.principalId ? s.principalStates : s.states;
  const stateKey = state.principalId ? identityScopeKey(state.serverId, state.principalId) : state.serverId;
  await drainInFlight(state);
  await closeMcpClient(state.client);
  let lastError: unknown;
  for (const index of reconnectCandidateIndexes(state)) {
    if (s.closing) throw new Error('MCP provider is closing');
    const attempt = await tryReconnectCandidate(s, state, stateMap, stateKey, index);
    if (attempt.ok) return attempt.client;
    lastError = attempt.error;
  }
  if (!stateMap.has(stateKey)) throw new Error('MCP server stopped');
  const secrets = [...state.candidates, ...candidateSecrets(s)];
  const safeError = redactMcpErrorMessage(
    lastError ?? new Error(`MCP server ${state.serverId}: all connection candidates failed`),
    secrets,
    s.projectedSecretValues,
  );
  if (!state.principalId) {
    s.lastProviderError = safeError;
    s.diagnostics.set(state.serverId, {
      ...(s.diagnostics.get(state.serverId) as McpServerDiagnostic),
      available: false, status: 'error', lastError: safeError,
    });
  }
  throw redactedMcpError(lastError ?? new Error(safeError), secrets, s.projectedSecretValues);
}
