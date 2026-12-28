/**
 * Runtime-side MCP tool provider: lazy-loaded @modelcontextprotocol/sdk
 * transports, per-server settlement, lazy/deferred connect, principal
 * isolation, outbound gating, and write-replay protection.
 */
import type { McpCapabilityConfig, McpServerConfig } from './config.js';
import { currentRequestPrincipal } from '../server/request-context.js';
import { isMcpAuthQuotaErrorText } from './research-workflow.js';
import type { McpCatalogRecord, McpSearchResult } from './tool-search.js';
import {
  MCP_PKULAW_AWAIT_TIMEOUT_MS, MCP_REGISTRATION_DELAY_MS,
  candidateSecrets, identityScopeKey, isLazyServer, shouldAwaitPkulawMcpInitialization, waitForAtMost,
  type ConnectedState, type McpCatalogSnapshot, type McpClientLike, type McpOauthTransport,
  type McpOutboundGate, type McpProjectionSyncResult, type McpProviderOptions,
  type McpProviderSnapshot, type McpSearchDiagnostic, type McpSyncProjectedOptions, type ProviderState,
} from './provider-types.js';
import {
  IMA_SERVER, authorizedIma, gateOutbound, redactMcpErrorMessage, redactMcpPayload, redactedMcpError,
} from './provider-security.js';
import {
  bindExposureFile, buildCatalogSnapshot, buildProviderSnapshot, buildSearchDiagnostic,
  getExposureSettings, getRecordsSnapshot, isSearchActive, rebuildAndPublishRecords,
  recordsForState, searchCatalog, setToolExposure,
} from './provider-catalog.js';
import {
  completeOAuth, ensurePrincipalConnected, ensureServerConnected,
  reconnectOAuthServer, reconnectOnce, usesPrincipalIsolation,
} from './provider-connection.js';
import {
  closeProvider, createProviderState, refreshProviderCatalog,
  syncProjectedServers, teardownServerState, waitForPkulawReady,
} from './provider-lifecycle.js';

export {
  DEFAULT_MCP_MAX_RESPONSE_BYTES, MCP_PKULAW_AWAIT_TIMEOUT_MS, MCP_REGISTRATION_DELAY_MS,
  MCP_STARTUP_TIMEOUT_MS, STDIO_STARTUP_TIMEOUT_MS,
  closeMcpClient, mcpOutboundDomain, policyForMcpTool, serverWithStartupTimeout,
  shouldAwaitPkulawMcpInitialization, waitForAtMost,
  type McpCatalogChangeInfo, type McpCatalogSnapshot, type McpClientFactory, type McpClientLike,
  type McpListedTool, type McpOauthTransport, type McpOutboundGate, type McpProjectionSyncResult,
  type McpProviderOptions, type McpProviderSnapshot, type McpSearchDiagnostic,
  type McpServerDiagnostic, type McpServerStatus, type McpSyncProjectedOptions,
} from './provider-types.js';
export { McpResponseTooLargeError, boundedMcpFetch, createSdkMcpClient, stdioMcpEnv } from './provider-transport.js';

export class McpToolProvider {
  private readonly s: ProviderState;

  constructor(options: McpProviderOptions) {
    this.s = createProviderState(options);
  }

  getConfig(): McpCapabilityConfig { return this.s.config; }
  setOauthProviderFactory(fn: McpProviderOptions['oauthProviderFactory']): void { this.s.oauthProviderFactory = fn; }
  setResolvePrincipalHeaders(fn: McpProviderOptions['resolvePrincipalHeaders']): void { this.s.resolvePrincipalHeaders = fn; }
  setAssertOutbound(fn: McpOutboundGate | undefined): void { this.s.assertOutbound = fn; }
  isInitialized(): boolean { return this.s.initialized; }
  serverIds(): string[] { return Object.keys(this.s.config.servers); }
  projectedIds(): string[] { return [...this.s.projectedServerIds]; }
  awaitProjectedConnections(): Promise<void> { return this.s.lastProjectedConnects; }

  getPendingTransport(serverId: string, principalId?: string): McpOauthTransport | undefined {
    return this.s.pendingTransports.get(identityScopeKey(serverId, principalId));
  }

  registerPendingTransport(serverId: string, transport: McpOauthTransport, principalId?: string): void {
    this.s.pendingTransports.set(identityScopeKey(serverId, principalId), transport);
  }

  clearPendingTransport(serverId: string, principalId?: string): McpOauthTransport | undefined {
    const key = identityScopeKey(serverId, principalId);
    const existing = this.s.pendingTransports.get(key);
    this.s.pendingTransports.delete(key);
    return existing;
  }

  reconnectOAuthServer(serverId: string, principalId?: string): Promise<void> {
    return reconnectOAuthServer(this.s, serverId, principalId);
  }

  completeOAuth(serverId: string, authorizationCode: string, principalId?: string): Promise<void> {
    return completeOAuth(this.s, serverId, authorizationCode, principalId);
  }

  /** Async registration entrypoint. Idempotent; never rejects. */
  startInitialization(): Promise<void> {
    if (this.s.initPromise) return this.s.initPromise;
    if (!this.s.config.enabled || this.s.closing) {
      this.s.initialized = true;
      this.s.resolvePkulawInitialization();
      return (this.s.initPromise = Promise.resolve());
    }
    this.s.initPromise = (async () => {
      const entries = Object.entries(this.s.config.servers).filter(
        ([serverId, server]) => (server.enabled ? !isLazyServer(this.s, serverId) : true),
      );
      const outcomes = await Promise.allSettled(entries.map(([serverId]) => ensureServerConnected(this.s, serverId)));
      if (!this.s.closing) {
        this.s.lastRefreshedAt = this.s.nowIso();
        rebuildAndPublishRecords(this.s);
      }
      for (const outcome of outcomes) {
        if (outcome.status === 'rejected') {
          this.s.lastProviderError = redactMcpErrorMessage(outcome.reason, candidateSecrets(this.s));
        }
      }
      this.s.initialized = true;
    })();
    return this.s.initPromise;
  }

  async ensureToolRecord(toolId: string): Promise<McpCatalogRecord | undefined> {
    const known = this.getRecord(toolId);
    if (known) return known;
    const slash = toolId.indexOf('/');
    if (slash <= 0) return undefined;
    const serverId = toolId.slice(0, slash);
    const server = this.s.config.servers[serverId];
    if (!server || !server.enabled) return undefined;
    if (!this.s.states.has(serverId)) await ensureServerConnected(this.s, serverId);
    return this.getRecord(toolId);
  }

  bindExposure(dataDir: string): void { bindExposureFile(this.s, dataDir); }
  exposureSettings() { return getExposureSettings(this.s); }
  setExposure(server: string, tool: string, value: unknown): boolean { return setToolExposure(this.s, server, tool, value); }
  shouldAwaitForPrompt(prompt: string): boolean { return shouldAwaitPkulawMcpInitialization(prompt, this.s.config); }
  recordsSnapshot(): McpCatalogRecord[] { return getRecordsSnapshot(this.s); }
  getRecord(toolId: string): McpCatalogRecord | undefined { return this.s.records.find((r) => r.toolId === toolId); }
  getRecordByNormalizedName(name: string): McpCatalogRecord | undefined { return this.s.records.find((r) => r.normalizedName === name); }
  searchActive(): boolean { return isSearchActive(this.s); }
  searchDiagnostic(): McpSearchDiagnostic { return buildSearchDiagnostic(this.s); }
  snapshot(): McpProviderSnapshot { return buildProviderSnapshot(this.s); }
  catalogSnapshot(): McpCatalogSnapshot { return buildCatalogSnapshot(this.s); }
  refreshCatalog() { return refreshProviderCatalog(this.s); }
  stopDisabledServer(serverId: string): Promise<void> { return teardownServerState(this.s, serverId, { deleteConfig: false }); }
  close(): Promise<void> { return closeProvider(this.s); }

  waitForPkulawReady(timeoutMs: number = MCP_PKULAW_AWAIT_TIMEOUT_MS): Promise<'ready' | 'timeout'> {
    return waitForPkulawReady(this.s, () => this.startInitialization(), timeoutMs);
  }

  async prepareForPrompt(prompt: string, timeoutMs: number = MCP_PKULAW_AWAIT_TIMEOUT_MS): Promise<'ready' | 'timeout' | 'skipped'> {
    if (!this.shouldAwaitForPrompt(prompt)) return 'skipped';
    return this.waitForPkulawReady(timeoutMs);
  }

  async awaitInitialization(timeoutMs: number): Promise<'ready' | 'timeout'> {
    void this.startInitialization();
    return waitForAtMost(this.s.initPromise, timeoutMs);
  }

  search(query: string, topK?: number, serverId?: string): {
    query: string; totalIndexed: number; searchedTools: number; results: McpSearchResult[];
  } {
    return searchCatalog(this.s, query, topK, serverId);
  }

  syncProjectedServers(projected: Record<string, McpServerConfig>, options: McpSyncProjectedOptions = {}): Promise<McpProjectionSyncResult> {
    return syncProjectedServers(this.s, projected, options);
  }

  assertToolOutbound(record: McpCatalogRecord): void {
    const state = this.s.states.get(record.serverId);
    if (!state || this.s.closing) throw new Error('MCP server ' + record.serverId + ' is not connected');
    gateOutbound(this.s, record.serverId, state.server.transport);
  }

  async callTool(
    toolId: string,
    args: Record<string, unknown>,
    options: { signal?: AbortSignal; timeoutMs?: number; imaGeneration?: string; principalId?: string } = {},
  ): Promise<unknown> {
    if (this.s.closing) throw new Error('MCP provider is closing');
    const principalId = options.principalId?.trim() || currentRequestPrincipal();
    const slash = toolId.indexOf('/');
    const targetServerId = slash > 0 ? toolId.slice(0, slash) : undefined;
    const targetServer = targetServerId ? this.s.config.servers[targetServerId] : undefined;
    if (principalId && targetServerId && targetServer && usesPrincipalIsolation(this.s, targetServerId, targetServer, principalId)) {
      if (!targetServer.enabled) throw new Error(`MCP server ${targetServerId} is disabled`);
      const pState = await ensurePrincipalConnected(this.s, targetServerId, principalId);
      const toolName = toolId.slice(slash + 1);
      const pRecord = recordsForState(pState).find((r) => r.toolId === toolId || r.toolName === toolName);
      if (!pRecord) throw new Error(`unknown MCP tool: ${toolId}`);
      const servers = [...pState.candidates, ...candidateSecrets(this.s)];
      return this.callToolOnce(pState, pRecord, args, options, servers, options.timeoutMs ?? pState.server.timeoutMs);
    }
    const record = await this.ensureToolRecord(toolId);
    if (!record) throw new Error(`unknown MCP tool: ${toolId}`);
    const state = this.s.states.get(record.serverId);
    if (!state) throw new Error(`MCP server ${record.serverId} is not connected`);
    if (record.serverId === IMA_SERVER) {
      const binding = authorizedIma(state.server);
      if (!binding || binding.generation !== options.imaGeneration || !record.annotations?.readOnlyHint ||
        !['list_available_knowledge_bases', 'research_ima'].includes(record.toolName)) throw Error('ima_consent_required');
    }
    const servers = [...state.candidates, ...candidateSecrets(this.s)];
    return this.callToolOnce(state, record, args, options, servers, options.timeoutMs ?? state.server.timeoutMs);
  }

  /** Single call with write-replay guard and single-flight reconnect for replay-safe tools. */
  private async callToolOnce(
    state: ConnectedState,
    record: McpCatalogRecord,
    args: Record<string, unknown>,
    options: { signal?: AbortSignal; timeoutMs?: number },
    servers: McpServerConfig[],
    timeout: number,
  ): Promise<unknown> {
    try {
      gateOutbound(this.s, record.serverId, state.server.transport);
      const result = await this.callTracked(state, state.client, { name: record.toolName, arguments: args }, { signal: options.signal, timeout });
      return redactMcpPayload(result, servers, this.s.projectedSecretValues);
    } catch (error) {
      if (options.signal?.aborted) throw error;
      if (record.serverId === IMA_SERVER) throw redactedMcpError(error, servers, this.s.projectedSecretValues);
      const safeMessage = redactMcpErrorMessage(error, servers, this.s.projectedSecretValues);
      if (isMcpAuthQuotaErrorText(safeMessage)) throw redactedMcpError(error, servers, this.s.projectedSecretValues);
      const annotations = record.annotations;
      const replaySafe = annotations?.readOnlyHint === true || annotations?.idempotentHint === true;
      if (!replaySafe) {
        const unknown = new Error(
          `MCP_WRITE_RESULT_UNKNOWN: 工具 ${record.toolId} 首次调用失败且远端结果未知（可能已生效），`
          + `为防重复提交未自动重试；请先核实远端状态再决定是否重发。原始错误：${safeMessage}`,
        );
        throw redactedMcpError(unknown, servers, this.s.projectedSecretValues);
      }
      try {
        const client = await this.reconnect(state);
        gateOutbound(this.s, record.serverId, state.server.transport);
        const retried = await this.callTracked(state, client, { name: record.toolName, arguments: args }, { signal: options.signal, timeout });
        return redactMcpPayload(retried, servers, this.s.projectedSecretValues);
      } catch (retryError) {
        throw redactedMcpError(retryError, servers, this.s.projectedSecretValues);
      }
    }
  }

  private callTracked(
    state: ConnectedState,
    client: McpClientLike,
    params: { name: string; arguments?: Record<string, unknown> },
    callOptions: { signal?: AbortSignal; timeout: number },
  ): Promise<unknown> {
    const receipt: { outcome?: 'success' | 'error' | 'cancelled' } = {};
    (state.lastCalls ??= new Map()).set(params.name, receipt);
    const attempt = client.callTool(params, { signal: callOptions.signal, timeout: callOptions.timeout });
    void attempt.then((result) => {
      const failed = result && typeof result === 'object' && 'isError' in result && result.isError === true;
      receipt.outcome = callOptions.signal?.aborted ? 'cancelled' : failed ? 'error' : 'success';
    }, () => { receipt.outcome = callOptions.signal?.aborted ? 'cancelled' : 'error'; });
    state.inFlight.add(attempt);
    void attempt.catch(() => {}).finally(() => { state.inFlight.delete(attempt); });
    return attempt;
  }

  private async reconnect(state: ConnectedState): Promise<McpClientLike> {
    const flightKey = identityScopeKey(state.serverId, state.principalId);
    const inFlightReconnect = this.s.reconnectsInFlight.get(flightKey);
    if (inFlightReconnect) return inFlightReconnect;
    const attempt = reconnectOnce(this.s, state).finally(() => { this.s.reconnectsInFlight.delete(flightKey); });
    this.s.reconnectsInFlight.set(flightKey, attempt);
    return attempt;
  }
}

export function scheduleMcpInitialization(
  provider: McpToolProvider,
  options: { delayMs?: number; onSettled?: () => void } = {},
): NodeJS.Timeout {
  const timer = setTimeout(() => {
    void provider.startInitialization().finally(() => options.onSettled?.());
  }, options.delayMs ?? MCP_REGISTRATION_DELAY_MS);
  timer.unref?.();
  return timer;
}
