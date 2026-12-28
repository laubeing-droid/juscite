import type { McpServerConfig } from './config.js';
import { resolveBundledPkulawToken } from './pkulaw-fallback-auth.js';
import {
  MCP_PKULAW_AWAIT_TIMEOUT_MS, candidateSecrets, catalogFingerprint, closeMcpClient,
  identityScopeKey, isLazyServer, projectedConfigSignature, waitForAtMost,
  type ConnectedState, type McpClientFactory, type McpClientLike, type McpProjectionSyncResult,
  type McpProviderOptions, type McpServerDiagnostic, type McpSyncProjectedOptions, type ProviderState,
} from './provider-types.js';
import { gateOutbound, redactMcpErrorMessage } from './provider-security.js';
import { createSdkMcpClient, listAllTools } from './provider-transport.js';
import { publishCatalogNames, rebuildAndPublishRecords } from './provider-catalog.js';
import { ensureServerConnected } from './provider-connection.js';

function createDefaultClientFactory(getState: () => ProviderState): McpClientFactory {
  return async (serverId, server, factoryOpts) => {
    const state = getState();
    let connecting: McpClientLike | undefined;
    try {
      return await createSdkMcpClient(serverId, server, (client) => {
        if (state.closing) throw new Error('MCP provider is closing');
        gateOutbound(state, serverId, server.transport);
        connecting = client;
        state.connectingClients.add(client);
      }, state.lifecycle.signal, factoryOpts);
    } catch (error) {
      if (connecting) state.connectingClients.delete(connecting);
      throw error;
    }
  };
}

function seedInitialDiagnostics(state: ProviderState): void {
  for (const [serverId, server] of Object.entries(state.config.servers)) {
    state.diagnostics.set(serverId, {
      id: serverId, enabled: server.enabled, transport: server.transport, trustScope: server.trustScope,
      available: false, status: !server.enabled ? 'disabled' : isLazyServer(state, serverId) ? 'deferred' : 'connecting', toolCount: 0,
    });
  }
}

export function createProviderState(options: McpProviderOptions): ProviderState {
  let resolvePkulaw!: () => void;
  const pkulawInitializationPromise = new Promise<void>((resolve) => { resolvePkulaw = resolve; });
  const pendingPkulawServerIds = new Set(
    Object.entries(options.config.servers).filter(([id, srv]) => srv.enabled && /^pkulaw/i.test(id)).map(([id]) => id),
  );
  const state: ProviderState = {
    config: options.config, initialConfigEnabled: options.config.enabled,
    fileServerIds: new Set(Object.keys(options.config.servers)),
    projectedServerIds: new Set(), projectedSignatures: new Map(), projectedSecretValues: [],
    projectionQueue: Promise.resolve(), lastProjectedConnects: Promise.resolve(),
    clientFactory: options.clientFactory ?? createDefaultClientFactory(() => state),
    resolveFallbackToken: options.resolvePkulawFallbackToken ?? (() => resolveBundledPkulawToken()),
    nowIso: options.nowIso ?? (() => new Date().toISOString()),
    onToolNamesChanged: options.onToolNamesChanged, onCatalogChanged: options.onCatalogChanged,
    assertOutbound: options.assertOutbound, oauthProviderFactory: options.oauthProviderFactory,
    resolvePrincipalHeaders: options.resolvePrincipalHeaders,
    states: new Map(), principalStates: new Map(), pendingTransports: new Map(), principalConnects: new Map(),
    diagnostics: new Map(), records: [], initialized: !options.config.enabled, closing: false,
    lifecycle: new AbortController(), connectingClients: new Set(), catalogDriftFlag: false,
    pendingPkulawServerIds, pkulawInitializationPromise, resolvePkulawInitialization: resolvePkulaw,
    lazyConnects: new Map(), reconnectsInFlight: new Map(), exposure: new Map(),
  };
  if (pendingPkulawServerIds.size === 0 || !options.config.enabled) resolvePkulaw();
  seedInitialDiagnostics(state);
  return state;
}

export async function waitForPkulawReady(
  s: ProviderState,
  startInit: () => Promise<void>,
  timeoutMs: number = MCP_PKULAW_AWAIT_TIMEOUT_MS,
): Promise<'ready' | 'timeout'> {
  const activeProjectedPkulaw = Object.entries(s.config.servers)
    .filter(([id, srv]) => srv.enabled && /^pkulaw/i.test(id) && !s.states.has(id) && s.diagnostics.get(id)?.status !== 'error')
    .map(([id]) => id);
  if (s.pendingPkulawServerIds.size === 0 && activeProjectedPkulaw.length === 0) return 'ready';
  void startInit();
  const extraConnects: Promise<void>[] = [];
  for (const id of s.pendingPkulawServerIds) {
    if (isLazyServer(s, id) && !s.states.has(id)) void ensureServerConnected(s, id);
  }
  for (const id of activeProjectedPkulaw) {
    if (!s.pendingPkulawServerIds.has(id) && !s.states.has(id)) extraConnects.push(ensureServerConnected(s, id));
  }
  const waitTarget: Promise<void> = extraConnects.length > 0
    ? Promise.all([s.pendingPkulawServerIds.size > 0 ? s.pkulawInitializationPromise : Promise.resolve(), ...extraConnects]).then(() => undefined)
    : s.pkulawInitializationPromise;
  return waitForAtMost(waitTarget, timeoutMs);
}

async function refreshSingleState(s: ProviderState, state: ConnectedState): Promise<void> {
  try {
    gateOutbound(s, state.serverId, state.server.transport);
    const listed = await listAllTools(state.client, state.server.timeoutMs);
    if (!s.states.has(state.serverId)) return;
    state.listed = listed;
    if (state.lastCalls?.size) {
      const names = new Set(listed.map((tool) => tool.name));
      for (const name of state.lastCalls.keys()) if (!names.has(name)) state.lastCalls.delete(name);
    }
    state.lastError = undefined;
    state.catalogFingerprint = catalogFingerprint(listed.map((tool) => tool.name));
    s.diagnostics.set(state.serverId, {
      ...(s.diagnostics.get(state.serverId) as McpServerDiagnostic),
      lastError: undefined, toolCount: listed.length, catalogFingerprint: state.catalogFingerprint, available: true, status: 'connected',
    });
  } catch (error) {
    state.lastError = redactMcpErrorMessage(error, [...state.candidates, ...candidateSecrets(s)]);
    s.lastSearchError = state.lastError;
    s.diagnostics.set(state.serverId, { ...(s.diagnostics.get(state.serverId) as McpServerDiagnostic), lastError: state.lastError });
  }
}

export async function refreshProviderCatalog(s: ProviderState): Promise<{
  refreshedAt: string; totalIndexed: number; catalogFingerprint?: string; catalogDrift: boolean;
}> {
  const previous = catalogFingerprint(s.records.map((record) => record.toolId));
  await Promise.allSettled(
    Object.entries(s.config.servers)
      .filter(([id, srv]) => srv.enabled && isLazyServer(s, id) && !s.states.has(id))
      .map(([id]) => ensureServerConnected(s, id)),
  );
  for (const state of [...s.states.values()]) await refreshSingleState(s, state);
  rebuildAndPublishRecords(s);
  const next = catalogFingerprint(s.records.map((record) => record.toolId));
  s.catalogDriftFlag = Boolean(previous && previous !== next);
  s.lastRefreshedAt = s.nowIso();
  if (previous !== next) s.onCatalogChanged?.({ reason: 'refresh' });
  return {
    refreshedAt: s.lastRefreshedAt,
    totalIndexed: s.records.length,
    ...(s.records.length > 0 ? { catalogFingerprint: next } : {}),
    catalogDrift: s.catalogDriftFlag,
  };
}

export async function teardownServerState(s: ProviderState, serverId: string, options: { deleteConfig: boolean }): Promise<void> {
  const server = s.config.servers[serverId];
  if (!Object.hasOwn(s.config.servers, serverId) || !server) return;
  server.enabled = false;
  const state = s.states.get(serverId);
  s.states.delete(serverId);
  const matchingPrincipalKeys = [...s.principalStates.keys()].filter((k) => k.endsWith(`\0${serverId}`));
  const matchingPrincipalClients = matchingPrincipalKeys.map((k) => s.principalStates.get(k)!.client);
  for (const k of matchingPrincipalKeys) s.principalStates.delete(k);
  for (const k of [...s.pendingTransports.keys()]) {
    if (k.endsWith(`\0${serverId}`)) { await closeMcpClient(s.pendingTransports.get(k)); s.pendingTransports.delete(k); }
  }
  s.records = s.records.filter((record) => record.serverId !== serverId);
  if (options.deleteConfig) {
    delete s.config.servers[serverId];
    s.diagnostics.delete(serverId);
    s.projectedServerIds.delete(serverId);
    s.projectedSignatures.delete(serverId);
  } else {
    s.diagnostics.set(serverId, {
      id: serverId, transport: server.transport, trustScope: server.trustScope,
      enabled: false, status: 'disabled', available: false, toolCount: 0,
    });
    s.projectedSignatures.delete(serverId);
  }
  publishCatalogNames(s);
  s.onCatalogChanged?.({ reason: 'refresh', serverId });
  const reconnect = s.reconnectsInFlight.get(identityScopeKey(serverId));
  if (reconnect) {
    const [attempt] = await Promise.allSettled([reconnect]);
    if (attempt.status === 'fulfilled') await closeMcpClient(attempt.value);
  } else if (state) await closeMcpClient(state.client);
  await Promise.all(matchingPrincipalClients.map(closeMcpClient));
  await s.lazyConnects.get(serverId);
}

function mergeProjectedSecrets(s: ProviderState, secretValues?: readonly string[]): void {
  if (!secretValues) return;
  const merged = new Set<string>(s.projectedSecretValues);
  for (const value of secretValues) {
    const trimmed = value.trim();
    if (trimmed.length >= 8) merged.add(trimmed);
  }
  s.projectedSecretValues = [...merged];
}

function diffProjectedServers(s: ProviderState, projected: Record<string, McpServerConfig>) {
  const desired = new Map<string, McpServerConfig>();
  const skippedCollisions: string[] = [];
  for (const [serverId, server] of Object.entries(projected)) {
    if (s.fileServerIds.has(serverId)) { skippedCollisions.push(serverId); continue; }
    if (!server || !server.enabled) continue;
    desired.set(serverId, server);
  }
  const removed = [...s.projectedServerIds].filter((id) => !desired.has(id));
  const added: string[] = [];
  const updated: string[] = [];
  for (const [serverId, server] of desired.entries()) {
    const nextSig = projectedConfigSignature(server);
    if (!s.projectedServerIds.has(serverId)) added.push(serverId);
    else if (s.projectedSignatures.get(serverId) !== nextSig || s.config.servers[serverId]?.enabled === false) updated.push(serverId);
  }
  return { desired, added, updated, removed, skippedCollisions };
}

async function applyProjectedStep(
  s: ProviderState,
  projected: Record<string, McpServerConfig>,
  options: McpSyncProjectedOptions,
): Promise<{ result: McpProjectionSyncResult; connectWait: Promise<void> }> {
  mergeProjectedSecrets(s, options.secretValues);
  const { desired, added, updated, removed, skippedCollisions } = diffProjectedServers(s, projected);
  for (const serverId of [...removed, ...updated]) await teardownServerState(s, serverId, { deleteConfig: true });
  const toConnect: string[] = [];
  for (const serverId of [...added, ...updated]) {
    const server = desired.get(serverId)!;
    s.config.servers[serverId] = server;
    s.projectedServerIds.add(serverId);
    s.projectedSignatures.set(serverId, projectedConfigSignature(server));
    const lazy = isLazyServer(s, serverId);
    s.diagnostics.set(serverId, {
      id: serverId, enabled: true, transport: server.transport, trustScope: server.trustScope,
      available: false, status: lazy ? 'deferred' : 'connecting', toolCount: 0,
    });
    if (!lazy) toConnect.push(serverId);
  }
  s.config.enabled = s.initialConfigEnabled || s.projectedServerIds.size > 0;
  const connectWait = toConnect.length > 0 && !s.closing
    ? (s.lastProjectedConnects = Promise.allSettled(toConnect.map((id) => ensureServerConnected(s, id))).then(() => undefined))
    : Promise.resolve();
  return { result: { added, updated, removed, skippedCollisions }, connectWait };
}

export async function syncProjectedServers(
  s: ProviderState,
  projected: Record<string, McpServerConfig>,
  options: McpSyncProjectedOptions = {},
): Promise<McpProjectionSyncResult> {
  if (s.closing) return { added: [], updated: [], removed: [], skippedCollisions: [] };
  const awaitConnect = options.awaitConnect !== false;
  let connectWait: Promise<void> = Promise.resolve();
  let result: McpProjectionSyncResult = { added: [], updated: [], removed: [], skippedCollisions: [] };
  const step = s.projectionQueue.then(async () => {
    if (s.closing) return;
    const applied = await applyProjectedStep(s, projected, options);
    result = applied.result;
    connectWait = applied.connectWait;
  });
  s.projectionQueue = step.catch(() => {});
  await step;
  if (awaitConnect) await connectWait;
  return result;
}

export async function closeProvider(s: ProviderState): Promise<void> {
  s.closing = true;
  s.lifecycle.abort(new Error('MCP provider is closing'));
  const clients = new Set([
    ...s.connectingClients,
    ...[...s.states.values()].map((state) => state.client),
    ...[...s.principalStates.values()].map((state) => state.client),
    ...s.pendingTransports.values(),
  ]);
  await Promise.all([...clients].map(closeMcpClient));
  s.states.clear();
  s.principalStates.clear();
  s.pendingTransports.clear();
}
