import { auth as mcpSdkAuth } from '@modelcontextprotocol/sdk/client/auth.js';
import { RuntimeApiError } from '../contract/types.js';
import type { McpServerConfig } from '../mcp/config.js';
import { McpOauthFlowError, PendingOAuthStateStore, createKeychainOAuthProvider, type KeychainOAuthProviderHandle } from '../mcp/oauth-provider.js';
import type { McpOauthTransport, McpToolProvider } from '../mcp/provider.js';
import type { McpCenterOauthActions, McpKeychain, McpOauthActionResult } from './mcp-center-store.js';

export interface McpOauthOrchestratorDeps {
  getKeychain: () => McpKeychain | null;
  requireKeychain: () => McpKeychain;
  getMcpProvider: () => McpToolProvider | null;
  auditAppend: (input: { threadId?: string; kind: string; subject?: string; payload?: unknown }) => unknown;
}

interface OauthState {
  deps: McpOauthOrchestratorDeps;
  pendingStates: PendingOAuthStateStore;
  providers: Map<string, KeychainOAuthProviderHandle>;
}

function oauthErrorStatus(code: McpOauthFlowError['code']): number {
  if (code === 'oauth_timeout') return 408;
  if (code === 'oauth_keychain_unavailable') return 503;
  if (
    code === 'oauth_state_invalid_or_replayed' || code === 'oauth_state_mismatch'
    || code === 'oauth_issuer_mismatch' || code === 'oauth_client_mismatch' || code === 'oauth_denied'
  ) return 401;
  return 400;
}

const oauthScopeKey = (serverId: string, principalId?: string): string => `${principalId?.trim() || ''}\0${serverId}`;

function requireOauthServer(getMcpProvider: () => McpToolProvider | null, serverId: string): McpServerConfig {
  const mcpProvider = getMcpProvider();
  if (!mcpProvider) throw new RuntimeApiError('capability_unavailable', 'MCP provider is not configured', 503);
  const server = mcpProvider.getConfig().servers[serverId];
  if (!server) throw new RuntimeApiError('not_found', `未知 MCP 服务：${serverId}`, 404);
  if (server.transport === 'stdio' || !server.url || !server.oauth?.issuer) {
    throw new RuntimeApiError('validation_error', `MCP 服务 ${serverId} 未配置 OAuth issuer 或非网络传输`, 400);
  }
  return server;
}

function getOrCreateProvider(
  st: OauthState, serverId: string, server: McpServerConfig, principalId?: string,
): KeychainOAuthProviderHandle | undefined {
  const keychain = st.deps.getKeychain();
  if (!keychain || !server.oauth?.issuer) return undefined;
  const key = oauthScopeKey(serverId, principalId);
  const existing = st.providers.get(key);
  if (existing && existing.issuer === server.oauth.issuer.replace(/\/$/, '')) return existing;
  const created = createKeychainOAuthProvider({
    serverId, issuer: server.oauth.issuer, clientId: server.oauth.clientId, scopes: server.oauth.scopes,
    keychain, principalId, pendingStates: st.pendingStates,
  });
  st.providers.set(key, created);
  return created;
}

async function startOauth(
  st: OauthState, { serverId, redirectUri, principalId }: { serverId: string; redirectUri?: string; principalId?: string },
): Promise<McpOauthActionResult> {
  const secrets = st.deps.requireKeychain();
  const server = requireOauthServer(st.deps.getMcpProvider, serverId);
  await st.deps.getMcpProvider()?.clearPendingTransport(serverId, principalId)?.close().catch(() => {});
  const provider = createKeychainOAuthProvider({
    serverId, issuer: server.oauth!.issuer!, clientId: server.oauth!.clientId, scopes: server.oauth!.scopes,
    redirectUrl: redirectUri, keychain: secrets, principalId, pendingStates: st.pendingStates,
  });
  st.providers.set(oauthScopeKey(serverId, principalId), provider);
  const flow = await provider.beginFlow(redirectUri);
  const authResult = await mcpSdkAuth(provider, { serverUrl: server.url! });
  const actor = principalId ? { actor: principalId } : {};
  if (authResult === 'AUTHORIZED') {
    await provider.cancelFlow();
    st.deps.auditAppend({ kind: 'mcp.oauth.start', subject: serverId, payload: { status: 'connected', issuer: provider.issuer, ...actor } });
    return { status: 'connected', serverId, issuer: provider.issuer };
  }
  const authorizationUrl = provider.lastAuthorizationUrl();
  const active = provider.pendingFlow() ?? flow;
  st.deps.auditAppend({ kind: 'mcp.oauth.start', subject: serverId, payload: { status: 'pending', issuer: provider.issuer, ...actor } });
  return {
    status: 'pending', serverId, issuer: provider.issuer, state: active.state,
    ...(authorizationUrl ? { authorizationUrl } : {}),
    ...(active.redirectUri ? { redirectUri: active.redirectUri } : {}),
  };
}

async function consumeOauthCallback(
  st: OauthState, provider: KeychainOAuthProviderHandle,
  input: { serverId: string; state: string; issuer?: string; clientId?: string; error?: string; principalId?: string },
): Promise<void> {
  try {
    await provider.consumeCallback({ state: input.state, issuer: input.issuer, clientId: input.clientId, error: input.error });
  } catch (err) {
    await st.deps.getMcpProvider()?.clearPendingTransport(input.serverId, input.principalId)?.close().catch(() => {});
    if (err instanceof McpOauthFlowError) {
      const actor = input.principalId ? { actor: input.principalId } : {};
      st.deps.auditAppend({ kind: 'mcp.oauth.callback', subject: input.serverId, payload: { status: 'error', error: err.code, ...actor } });
      throw new RuntimeApiError('unauthorized', err.code, oauthErrorStatus(err.code));
    }
    throw err;
  }
}

async function completeOauthCallback(
  st: OauthState, input: Parameters<McpCenterOauthActions['callback']>[0],
): Promise<McpOauthActionResult> {
  const { serverId, code, principalId } = input;
  st.deps.requireKeychain();
  const server = requireOauthServer(st.deps.getMcpProvider, serverId);
  const provider = st.providers.get(oauthScopeKey(serverId, principalId)) ?? getOrCreateProvider(st, serverId, server, principalId);
  if (!provider) throw new RuntimeApiError('capability_unavailable', 'host.keychain unavailable', 503);
  await consumeOauthCallback(st, provider, input);
  if (!code || !code.trim()) {
    await provider.cancelFlow();
    await st.deps.getMcpProvider()?.clearPendingTransport(serverId, principalId)?.close().catch(() => {});
    throw new RuntimeApiError('validation_error', 'oauth_code_required', 400);
  }
  const actor = principalId ? { actor: principalId } : {};
  try {
    const mcpProvider = st.deps.getMcpProvider();
    const pendingTransport: McpOauthTransport | undefined = mcpProvider?.getPendingTransport(serverId, principalId);
    if (pendingTransport) {
      await mcpProvider!.completeOAuth(serverId, code.trim(), principalId);
    } else {
      await mcpSdkAuth(provider, { serverUrl: server.url!, authorizationCode: code.trim() });
      await mcpProvider?.reconnectOAuthServer(serverId, principalId).catch(() => {});
    }
    await provider.invalidateCredentials?.('verifier');
  } catch {
    await provider.cancelFlow();
    st.deps.auditAppend({ kind: 'mcp.oauth.callback', subject: serverId, payload: { status: 'error', error: 'oauth_exchange_failed', ...actor } });
    throw new RuntimeApiError('unauthorized', 'oauth_exchange_failed', 401);
  }
  st.deps.auditAppend({ kind: 'mcp.oauth.callback', subject: serverId, payload: { status: 'connected', issuer: provider.issuer, ...actor } });
  return { status: 'connected', serverId, issuer: provider.issuer };
}

async function cancelOauth(st: OauthState, { serverId, principalId }: { serverId: string; principalId?: string }): Promise<McpOauthActionResult> {
  const provider = st.providers.get(oauthScopeKey(serverId, principalId));
  if (provider) await provider.cancelFlow();
  else st.pendingStates.delete(serverId, principalId);
  const pendingTransport = st.deps.getMcpProvider()?.clearPendingTransport(serverId, principalId);
  if (pendingTransport) await pendingTransport.close().catch(() => {});
  const actor = principalId ? { actor: principalId } : {};
  st.deps.auditAppend({ kind: 'mcp.oauth.cancel', subject: serverId, payload: { status: 'cancelled', ...actor } });
  return { status: 'cancelled', serverId };
}

export function createMcpCenterOauth(deps: McpOauthOrchestratorDeps): McpCenterOauthActions {
  const st: OauthState = { deps, pendingStates: new PendingOAuthStateStore(), providers: new Map() };
  return {
    providerFor: (serverId, server, principalId) => getOrCreateProvider(st, serverId, server, principalId),
    start: (input) => startOauth(st, input),
    callback: (input) => completeOauthCallback(st, input),
    cancel: (input) => cancelOauth(st, input),
  };
}
