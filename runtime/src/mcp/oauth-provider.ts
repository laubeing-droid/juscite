/**
 * P14-W61 (K0204): MCP client OAuthClientProvider adapter backed by host.keychain.
 *
 * Contract source: @modelcontextprotocol/sdk 1.32.2 (MIT)
 *   runtime/node_modules/@modelcontextprotocol/sdk/dist/esm/client/auth.d.ts:15
 *   (`export interface OAuthClientProvider`).
 *
 * Design rules:
 *   - Tokens, client registration metadata, discovery state, and PKCE verifier
 *     are persisted exclusively through `HostKeychainFace` (never written to
 *     mcp.json, logs, or HTTP DTOs).
 *   - Key layout:
 *       single-user: mcp.oauth.<serverId>.<issuerHash>.{tokens,verifier,client,discovery}
 *       multi-user:  mcp.oauth.<principalId>.<serverId>.<issuerHash>.{tokens,verifier,client,discovery}
 *   - Pending OAuth `state` values live only in an in-memory Map bound to the
 *     (principalId, serverId, issuer, clientId) tuple with a bounded TTL.
 *   - Validation before `finishAuth` is single-use: wrong state, wrong issuer,
 *     wrong clientId, replay, cancel, or timeout rejects and clears the flow
 *     (and deletes the stored PKCE verifier).
 *   - Changing `clientId` invalidates/clears stored tokens (and verifier) so old
 *     tokens are never reused with a different client registration.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { OAuthClientProvider, OAuthDiscoveryState } from '@modelcontextprotocol/sdk/client/auth.js';
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js';
import type { HostKeychainFace } from '../server/keychain-bridge.js';

export const DEFAULT_OAUTH_FLOW_TIMEOUT_MS = 120_000;

export class McpOauthFlowError extends Error {
  readonly code:
    | 'oauth_state_invalid_or_replayed'
    | 'oauth_state_mismatch'
    | 'oauth_issuer_mismatch'
    | 'oauth_client_mismatch'
    | 'oauth_timeout'
    | 'oauth_cancelled'
    | 'oauth_denied'
    | 'oauth_verifier_missing'
    | 'oauth_redirect_missing'
    | 'oauth_keychain_unavailable';
  constructor(code: McpOauthFlowError['code'], message?: string) {
    super(message ?? code);
    this.name = 'McpOauthFlowError';
    this.code = code;
  }
}

export function normalizeOauthIssuer(issuer: string): string {
  const trimmed = issuer.trim();
  try {
    const parsed = new URL(trimmed);
    const href = parsed.href;
    return href.endsWith('/') ? href.slice(0, -1) : href;
  } catch {
    return trimmed.endsWith('/') ? trimmed.slice(0, -1) : trimmed;
  }
}

export function oauthIssuerHash(issuer: string): string {
  return createHash('sha256').update(normalizeOauthIssuer(issuer), 'utf8').digest('hex').slice(0, 16);
}

export function mcpOauthKeyBase(serverId: string, issuer: string, principalId?: string): string {
  const sid = encodeURIComponent(serverId);
  const ih = oauthIssuerHash(issuer);
  if (principalId && principalId.trim()) {
    return `mcp.oauth.${encodeURIComponent(principalId.trim())}.${sid}.${ih}`;
  }
  return `mcp.oauth.${sid}.${ih}`;
}

function safeEqualString(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

interface StoredTokens extends OAuthTokens {
  issuer?: string;
  clientId?: string;
  savedAt?: number;
  expiresAt?: number;
}

export interface PendingOAuthFlow {
  state: string;
  serverId: string;
  issuer: string;
  clientId: string;
  principalId?: string;
  redirectUri: string;
  createdAt: number;
  expiresAt: number;
  authorizationUrl?: string;
}

/** Shared in-memory store for pending OAuth states, keyed by (principal, server).
 * Each entry binds the exact (principalId, serverId, issuer, clientId) tuple. */
export class PendingOAuthStateStore {
  private readonly byScope = new Map<string, PendingOAuthFlow>();

  private scopeKey(serverId: string, principalId?: string): string {
    return `${principalId?.trim() || ''}\0${serverId}`;
  }

  private tupleKey(serverId: string, issuer: string, clientId: string, principalId?: string): string {
    return `${principalId?.trim() || ''}\0${serverId}\0${normalizeOauthIssuer(issuer)}\0${clientId}`;
  }

  set(flow: PendingOAuthFlow): void {
    this.byScope.set(this.scopeKey(flow.serverId, flow.principalId), flow);
  }

  get(serverId: string, principalId?: string): PendingOAuthFlow | undefined {
    return this.byScope.get(this.scopeKey(serverId, principalId));
  }

  delete(serverId: string, principalId?: string): PendingOAuthFlow | undefined {
    const key = this.scopeKey(serverId, principalId);
    const existing = this.byScope.get(key);
    this.byScope.delete(key);
    return existing;
  }

  /** Tuple key exposed for diagnostics/tests (never includes secrets). */
  bindingKey(flow: Pick<PendingOAuthFlow, 'serverId' | 'issuer' | 'clientId' | 'principalId'>): string {
    return this.tupleKey(flow.serverId, flow.issuer, flow.clientId, flow.principalId);
  }

  size(): number {
    return this.byScope.size;
  }
}

export interface KeychainOAuthProviderOptions {
  serverId: string;
  issuer: string;
  keychain: HostKeychainFace;
  principalId?: string;
  redirectUrl?: string;
  clientId?: string;
  scopes?: string[];
  clientName?: string;
  flowTimeoutMs?: number;
  now?: () => number;
  pendingStates?: PendingOAuthStateStore;
  onRedirect?: (authorizationUrl: URL) => void | Promise<void>;
}

export interface KeychainOAuthProviderHandle extends OAuthClientProvider {
  readonly serverId: string;
  readonly issuer: string;
  readonly principalId?: string;
  readonly keyBase: string;
  /** Latest authorization URL captured from SDK `redirectToAuthorization`. */
  lastAuthorizationUrl(): string | undefined;
  /** Current pending flow metadata (credential-free) if one is active. */
  pendingFlow(): PendingOAuthFlow | undefined;
  /**
   * Begin or inspect state for an interactive flow and record redirect URI.
   * Ensures a single pending state bound to (principalId, serverId, issuer, clientId).
   */
  beginFlow(redirectUri?: string): Promise<PendingOAuthFlow>;
  /**
   * Validate and atomically consume the pending flow for a callback.
   * On ANY failure (wrong state, wrong issuer, wrong clientId, replay, timeout,
   * authorization error), clears the pending flow and deletes the PKCE verifier.
   */
  consumeCallback(input: {
    state: string;
    issuer?: string;
    clientId?: string;
    error?: string;
  }): Promise<PendingOAuthFlow>;
  /** Cancel the active flow and clear both in-memory state and PKCE verifier. */
  cancelFlow(): Promise<void>;
  /** Clear stored tokens and verifier when client_id has changed. */
  clearStoredTokensIfClientChanged(nextClientId?: string): Promise<boolean>;
  /** Returns true if a stored token exists and appears expired based on savedAt + expires_in. */
  isTokenExpired(skewMs?: number): Promise<boolean>;
}

function parseJsonObject<T>(raw: string | null): T | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as T) : undefined;
  } catch {
    return undefined;
  }
}

export function createKeychainOAuthProvider(
  options: KeychainOAuthProviderOptions,
): KeychainOAuthProviderHandle {
  const { serverId, keychain } = options;
  const issuer = normalizeOauthIssuer(options.issuer);
  const principalId = options.principalId?.trim() || undefined;
  const keyBase = mcpOauthKeyBase(serverId, issuer, principalId);
  const tokensKey = `${keyBase}.tokens`;
  const verifierKey = `${keyBase}.verifier`;
  const clientKey = `${keyBase}.client`;
  const discoveryKey = `${keyBase}.discovery`;
  const now = options.now ?? Date.now;
  const flowTimeoutMs = options.flowTimeoutMs ?? DEFAULT_OAUTH_FLOW_TIMEOUT_MS;
  const pendingStates = options.pendingStates ?? new PendingOAuthStateStore();
  let activeRedirectUrl = options.redirectUrl;
  let configuredClientId = options.clientId?.trim() || undefined;
  let capturedAuthUrl: string | undefined;

  const clientMetadata: OAuthClientMetadata = {
    client_name: options.clientName ?? `Juscite MCP (${serverId})`,
    redirect_uris: activeRedirectUrl ? [activeRedirectUrl] : [],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    ...(options.scopes?.length ? { scope: options.scopes.join(' ') } : {}),
  };

  async function effectiveClientId(): Promise<string> {
    if (configuredClientId) return configuredClientId;
    const stored = parseJsonObject<OAuthClientInformationMixed>(await keychain.get(clientKey));
    return stored?.client_id ?? '';
  }

  async function clearVerifier(): Promise<void> {
    try {
      await keychain.delete(verifierKey);
    } catch {
      // Best-effort cleanup of ephemeral verifier.
    }
  }

  async function clearTokensAndVerifier(): Promise<void> {
    await keychain.delete(tokensKey);
    await clearVerifier();
  }

  async function clearStoredTokensIfClientChanged(nextClientId?: string): Promise<boolean> {
    const targetClientId = nextClientId?.trim() || configuredClientId;
    if (!targetClientId) return false;
    const stored = parseJsonObject<StoredTokens>(await keychain.get(tokensKey));
    if (!stored) return false;
    if (typeof stored.clientId === 'string' && stored.clientId !== targetClientId) {
      await clearTokensAndVerifier();
      pendingStates.delete(serverId, principalId);
      return true;
    }
    return false;
  }

  async function ensurePendingFlow(redirectUri?: string): Promise<PendingOAuthFlow> {
    if (redirectUri) activeRedirectUrl = redirectUri;
    const cid = await effectiveClientId();
    const state = randomBytes(32).toString('base64url');
    const createdAt = now();
    const flow: PendingOAuthFlow = {
      state,
      serverId,
      issuer,
      clientId: cid,
      ...(principalId ? { principalId } : {}),
      redirectUri: activeRedirectUrl ?? '',
      createdAt,
      expiresAt: createdAt + flowTimeoutMs,
    };
    pendingStates.set(flow);
    return flow;
  }

  const provider: KeychainOAuthProviderHandle = {
    serverId,
    issuer,
    principalId,
    keyBase,

    get redirectUrl(): string | URL | undefined {
      return activeRedirectUrl;
    },

    get clientMetadata(): OAuthClientMetadata {
      return {
        ...clientMetadata,
        redirect_uris: activeRedirectUrl ? [activeRedirectUrl] : clientMetadata.redirect_uris,
      };
    },

    lastAuthorizationUrl(): string | undefined {
      return capturedAuthUrl;
    },

    pendingFlow(): PendingOAuthFlow | undefined {
      return pendingStates.get(serverId, principalId);
    },

    async beginFlow(redirectUri?: string): Promise<PendingOAuthFlow> {
      await clearStoredTokensIfClientChanged(configuredClientId);
      capturedAuthUrl = undefined;
      return ensurePendingFlow(redirectUri);
    },

    async state(): Promise<string> {
      const existing = pendingStates.get(serverId, principalId);
      if (existing && existing.expiresAt > now() && existing.issuer === issuer) {
        return existing.state;
      }
      const created = await ensurePendingFlow(activeRedirectUrl);
      return created.state;
    },

    async clientInformation(): Promise<OAuthClientInformationMixed | undefined> {
      const stored = parseJsonObject<OAuthClientInformationMixed>(await keychain.get(clientKey));
      if (configuredClientId) {
        if (stored && stored.client_id !== configuredClientId) {
          await clearTokensAndVerifier();
          await keychain.delete(clientKey);
          pendingStates.delete(serverId, principalId);
        }
        return {
          client_id: configuredClientId,
          issuer,
        };
      }
      return stored;
    },

    async saveClientInformation(info: OAuthClientInformationMixed): Promise<void> {
      const previous = parseJsonObject<OAuthClientInformationMixed>(await keychain.get(clientKey));
      if (previous && previous.client_id && previous.client_id !== info.client_id) {
        await clearTokensAndVerifier();
        pendingStates.delete(serverId, principalId);
      }
      const stamped = {
        ...info,
        issuer: info.issuer ? normalizeOauthIssuer(info.issuer) : issuer,
      };
      await keychain.set(clientKey, JSON.stringify(stamped));
      if (!configuredClientId && info.client_id) {
        configuredClientId = info.client_id;
      }
    },

    async tokens(): Promise<OAuthTokens | undefined> {
      const stored = parseJsonObject<StoredTokens>(await keychain.get(tokensKey));
      if (!stored) return undefined;
      // Enforce issuer binding.
      if (typeof stored.issuer === 'string' && normalizeOauthIssuer(stored.issuer) !== issuer) {
        await clearTokensAndVerifier();
        return undefined;
      }
      // Enforce client_id binding: changing client_id clears old tokens.
      const expectedClientId = configuredClientId ?? (parseJsonObject<OAuthClientInformationMixed>(await keychain.get(clientKey)))?.client_id;
      if (expectedClientId && typeof stored.clientId === 'string' && stored.clientId !== expectedClientId) {
        await clearTokensAndVerifier();
        pendingStates.delete(serverId, principalId);
        return undefined;
      }
      const { savedAt: _savedAt, expiresAt: _expiresAt, clientId: _clientId, ...oauthTokens } = stored;
      return oauthTokens;
    },

    async saveTokens(tokens: OAuthTokens): Promise<void> {
      const cid = await effectiveClientId();
      const savedAt = now();
      const tokenIssuer = tokens.issuer ? normalizeOauthIssuer(tokens.issuer) : issuer;
      const stored: StoredTokens = {
        ...tokens,
        issuer: tokenIssuer,
        ...(cid ? { clientId: cid } : {}),
        savedAt,
        ...(typeof tokens.expires_in === 'number' && Number.isFinite(tokens.expires_in)
          ? { expiresAt: savedAt + tokens.expires_in * 1000 }
          : {}),
      };
      await keychain.set(tokensKey, JSON.stringify(stored));
    },

    async redirectToAuthorization(authorizationUrl: URL): Promise<void> {
      capturedAuthUrl = authorizationUrl.href;
      const active = pendingStates.get(serverId, principalId);
      if (active) {
        active.authorizationUrl = authorizationUrl.href;
        // Also ensure state/clientId stay synced if DCR populated client_id during auth().
        const cid = await effectiveClientId();
        if (cid && !active.clientId) active.clientId = cid;
        const urlState = authorizationUrl.searchParams.get('state');
        if (urlState && active.state !== urlState) {
          active.state = urlState;
        }
      }
      await options.onRedirect?.(authorizationUrl);
    },

    async saveCodeVerifier(codeVerifier: string): Promise<void> {
      await keychain.set(verifierKey, codeVerifier);
    },

    async codeVerifier(): Promise<string> {
      const value = await keychain.get(verifierKey);
      if (!value) throw new McpOauthFlowError('oauth_verifier_missing');
      return value;
    },

    async invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery'): Promise<void> {
      if (scope === 'all' || scope === 'tokens') await keychain.delete(tokensKey);
      if (scope === 'all' || scope === 'verifier') await clearVerifier();
      if (scope === 'all' || scope === 'client') await keychain.delete(clientKey);
      if (scope === 'all' || scope === 'discovery') await keychain.delete(discoveryKey);
      if (scope === 'all' || scope === 'verifier') {
        pendingStates.delete(serverId, principalId);
        capturedAuthUrl = undefined;
      }
    },

    async saveDiscoveryState(state: OAuthDiscoveryState): Promise<void> {
      await keychain.set(discoveryKey, JSON.stringify(state));
    },

    async discoveryState(): Promise<OAuthDiscoveryState | undefined> {
      return parseJsonObject<OAuthDiscoveryState>(await keychain.get(discoveryKey));
    },

    async consumeCallback(input): Promise<PendingOAuthFlow> {
      // Single-use & fail-closed: remove pending flow on EVERY outcome (success, mismatch, replay, expiry, denial).
      const flow = pendingStates.delete(serverId, principalId);
      capturedAuthUrl = undefined;
      if (!flow) {
        await clearVerifier();
        throw new McpOauthFlowError('oauth_state_invalid_or_replayed');
      }
      if (now() >= flow.expiresAt) {
        await clearVerifier();
        throw new McpOauthFlowError('oauth_timeout');
      }
      if (input.error) {
        await clearVerifier();
        throw new McpOauthFlowError('oauth_denied', `oauth_denied: ${String(input.error).slice(0, 120)}`);
      }
      if (typeof input.state !== 'string' || !input.state || !safeEqualString(flow.state, input.state)) {
        await clearVerifier();
        throw new McpOauthFlowError('oauth_state_mismatch');
      }
      if (input.issuer !== undefined && normalizeOauthIssuer(input.issuer) !== flow.issuer) {
        await clearVerifier();
        throw new McpOauthFlowError('oauth_issuer_mismatch');
      }
      if (input.clientId !== undefined && input.clientId !== flow.clientId) {
        await clearVerifier();
        throw new McpOauthFlowError('oauth_client_mismatch');
      }
      const currentClientId = await effectiveClientId();
      if (flow.clientId && currentClientId && flow.clientId !== currentClientId) {
        await clearTokensAndVerifier();
        throw new McpOauthFlowError('oauth_client_mismatch');
      }
      return flow;
    },

    async cancelFlow(): Promise<void> {
      pendingStates.delete(serverId, principalId);
      capturedAuthUrl = undefined;
      await clearVerifier();
    },

    async clearStoredTokensIfClientChanged(nextClientId?: string): Promise<boolean> {
      return clearStoredTokensIfClientChanged(nextClientId);
    },

    async isTokenExpired(skewMs: number = 30_000): Promise<boolean> {
      const stored = parseJsonObject<StoredTokens>(await keychain.get(tokensKey));
      if (!stored) return true;
      if (typeof stored.expiresAt !== 'number') return false;
      return now() + skewMs >= stored.expiresAt;
    },
  };

  return provider;
}
