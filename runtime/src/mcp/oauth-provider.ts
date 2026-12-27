/**
 * P14-W61 (K0204): MCP client OAuthClientProvider adapter backed by host.keychain.
 *
 * Tokens, client registration metadata, discovery state, and PKCE verifier are
 * persisted exclusively through HostKeychainFace (never written to mcp.json,
 * logs, or HTTP DTOs). Pending OAuth states live only in memory with a bounded
 * TTL and single-use fail-closed consumption.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { OAuthClientProvider, OAuthDiscoveryState } from '@modelcontextprotocol/sdk/client/auth.js';
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import type { HostKeychainFace } from '../server/keychain-bridge.js';

export const DEFAULT_OAUTH_FLOW_TIMEOUT_MS = 120_000;

export class McpOauthFlowError extends Error {
  readonly code:
    | 'oauth_state_invalid_or_replayed' | 'oauth_state_mismatch' | 'oauth_issuer_mismatch'
    | 'oauth_client_mismatch' | 'oauth_timeout' | 'oauth_cancelled' | 'oauth_denied'
    | 'oauth_verifier_missing' | 'oauth_redirect_missing' | 'oauth_keychain_unavailable';
  constructor(code: McpOauthFlowError['code'], message?: string) {
    super(message ?? code);
    this.name = 'McpOauthFlowError';
    this.code = code;
  }
}

export function normalizeOauthIssuer(issuer: string): string {
  const trimmed = issuer.trim();
  try {
    const href = new URL(trimmed).href;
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
  return principalId && principalId.trim()
    ? `mcp.oauth.${encodeURIComponent(principalId.trim())}.${sid}.${ih}`
    : `mcp.oauth.${sid}.${ih}`;
}

function safeEqualString(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8'), right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

function parseJsonObject<T>(raw: string | null): T | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as T) : undefined;
  } catch { return undefined; }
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

/** Shared in-memory store for pending OAuth states, keyed by (principal, server). */
export class PendingOAuthStateStore {
  private readonly byScope = new Map<string, PendingOAuthFlow>();
  private scopeKey(serverId: string, principalId?: string): string { return `${principalId?.trim() || ''}\0${serverId}`; }
  private tupleKey(serverId: string, issuer: string, clientId: string, principalId?: string): string {
    return `${principalId?.trim() || ''}\0${serverId}\0${normalizeOauthIssuer(issuer)}\0${clientId}`;
  }
  set(flow: PendingOAuthFlow): void { this.byScope.set(this.scopeKey(flow.serverId, flow.principalId), flow); }
  get(serverId: string, principalId?: string): PendingOAuthFlow | undefined { return this.byScope.get(this.scopeKey(serverId, principalId)); }
  delete(serverId: string, principalId?: string): PendingOAuthFlow | undefined {
    const key = this.scopeKey(serverId, principalId), existing = this.byScope.get(key);
    this.byScope.delete(key);
    return existing;
  }
  bindingKey(flow: Pick<PendingOAuthFlow, 'serverId' | 'issuer' | 'clientId' | 'principalId'>): string {
    return this.tupleKey(flow.serverId, flow.issuer, flow.clientId, flow.principalId);
  }
  size(): number { return this.byScope.size; }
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
  lastAuthorizationUrl(): string | undefined;
  pendingFlow(): PendingOAuthFlow | undefined;
  beginFlow(redirectUri?: string): Promise<PendingOAuthFlow>;
  consumeCallback(input: { state: string; issuer?: string; clientId?: string; error?: string }): Promise<PendingOAuthFlow>;
  cancelFlow(): Promise<void>;
  clearStoredTokensIfClientChanged(nextClientId?: string): Promise<boolean>;
  isTokenExpired(skewMs?: number): Promise<boolean>;
}

class KeychainOAuthProvider implements KeychainOAuthProviderHandle {
  readonly serverId: string;
  readonly issuer: string;
  readonly principalId?: string;
  readonly keyBase: string;
  private readonly keychain: HostKeychainFace;
  private readonly tokensKey: string;
  private readonly verifierKey: string;
  private readonly clientKey: string;
  private readonly discoveryKey: string;
  private readonly now: () => number;
  private readonly flowTimeoutMs: number;
  private readonly pendingStates: PendingOAuthStateStore;
  private readonly onRedirect?: (authorizationUrl: URL) => void | Promise<void>;
  private readonly baseClientMetadata: OAuthClientMetadata;
  private activeRedirectUrl?: string;
  private configuredClientId?: string;
  private capturedAuthUrl?: string;

  constructor(options: KeychainOAuthProviderOptions) {
    this.serverId = options.serverId;
    this.keychain = options.keychain;
    this.issuer = normalizeOauthIssuer(options.issuer);
    this.principalId = options.principalId?.trim() || undefined;
    this.keyBase = mcpOauthKeyBase(this.serverId, this.issuer, this.principalId);
    this.tokensKey = `${this.keyBase}.tokens`;
    this.verifierKey = `${this.keyBase}.verifier`;
    this.clientKey = `${this.keyBase}.client`;
    this.discoveryKey = `${this.keyBase}.discovery`;
    this.now = options.now ?? Date.now;
    this.flowTimeoutMs = options.flowTimeoutMs ?? DEFAULT_OAUTH_FLOW_TIMEOUT_MS;
    this.pendingStates = options.pendingStates ?? new PendingOAuthStateStore();
    this.activeRedirectUrl = options.redirectUrl;
    this.configuredClientId = options.clientId?.trim() || undefined;
    this.onRedirect = options.onRedirect;
    this.baseClientMetadata = {
      client_name: options.clientName ?? `Juscite MCP (${this.serverId})`,
      redirect_uris: this.activeRedirectUrl ? [this.activeRedirectUrl] : [],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      ...(options.scopes?.length ? { scope: options.scopes.join(' ') } : {}),
    };
  }

  get redirectUrl(): string | URL | undefined { return this.activeRedirectUrl; }
  get clientMetadata(): OAuthClientMetadata {
    return { ...this.baseClientMetadata, redirect_uris: this.activeRedirectUrl ? [this.activeRedirectUrl] : this.baseClientMetadata.redirect_uris };
  }
  lastAuthorizationUrl(): string | undefined { return this.capturedAuthUrl; }
  pendingFlow(): PendingOAuthFlow | undefined { return this.pendingStates.get(this.serverId, this.principalId); }

  private async effectiveClientId(): Promise<string> {
    if (this.configuredClientId) return this.configuredClientId;
    return parseJsonObject<OAuthClientInformationMixed>(await this.keychain.get(this.clientKey))?.client_id ?? '';
  }

  private async clearVerifier(): Promise<void> {
    try { await this.keychain.delete(this.verifierKey); } catch { /* best-effort */ }
  }

  private async clearTokensAndVerifier(): Promise<void> {
    await this.keychain.delete(this.tokensKey);
    await this.clearVerifier();
  }

  private async ensurePendingFlow(redirectUri?: string): Promise<PendingOAuthFlow> {
    if (redirectUri) this.activeRedirectUrl = redirectUri;
    const clientId = await this.effectiveClientId(), createdAt = this.now();
    const flow: PendingOAuthFlow = {
      state: randomBytes(32).toString('base64url'),
      serverId: this.serverId,
      issuer: this.issuer,
      clientId,
      ...(this.principalId ? { principalId: this.principalId } : {}),
      redirectUri: this.activeRedirectUrl ?? '',
      createdAt,
      expiresAt: createdAt + this.flowTimeoutMs,
    };
    this.pendingStates.set(flow);
    return flow;
  }

  async clearStoredTokensIfClientChanged(nextClientId?: string): Promise<boolean> {
    const targetClientId = nextClientId?.trim() || this.configuredClientId;
    if (!targetClientId) return false;
    const stored = parseJsonObject<StoredTokens>(await this.keychain.get(this.tokensKey));
    if (!stored || typeof stored.clientId !== 'string' || stored.clientId === targetClientId) return false;
    await this.clearTokensAndVerifier();
    this.pendingStates.delete(this.serverId, this.principalId);
    return true;
  }

  async beginFlow(redirectUri?: string): Promise<PendingOAuthFlow> {
    await this.clearStoredTokensIfClientChanged(this.configuredClientId);
    this.capturedAuthUrl = undefined;
    return this.ensurePendingFlow(redirectUri);
  }

  async state(): Promise<string> {
    const existing = this.pendingStates.get(this.serverId, this.principalId);
    if (existing && existing.expiresAt > this.now() && existing.issuer === this.issuer) return existing.state;
    return (await this.ensurePendingFlow(this.activeRedirectUrl)).state;
  }

  async clientInformation(): Promise<OAuthClientInformationMixed | undefined> {
    const stored = parseJsonObject<OAuthClientInformationMixed>(await this.keychain.get(this.clientKey));
    if (!this.configuredClientId) return stored;
    if (stored && stored.client_id !== this.configuredClientId) {
      await this.clearTokensAndVerifier();
      await this.keychain.delete(this.clientKey);
      this.pendingStates.delete(this.serverId, this.principalId);
    }
    return { client_id: this.configuredClientId, issuer: this.issuer };
  }

  async saveClientInformation(info: OAuthClientInformationMixed): Promise<void> {
    const previous = parseJsonObject<OAuthClientInformationMixed>(await this.keychain.get(this.clientKey));
    if (previous?.client_id && previous.client_id !== info.client_id) {
      await this.clearTokensAndVerifier();
      this.pendingStates.delete(this.serverId, this.principalId);
    }
    await this.keychain.set(this.clientKey, JSON.stringify({ ...info, issuer: info.issuer ? normalizeOauthIssuer(info.issuer) : this.issuer }));
    if (!this.configuredClientId && info.client_id) this.configuredClientId = info.client_id;
  }

  async tokens(): Promise<OAuthTokens | undefined> {
    const stored = parseJsonObject<StoredTokens>(await this.keychain.get(this.tokensKey));
    if (!stored) return undefined;
    if (typeof stored.issuer === 'string' && normalizeOauthIssuer(stored.issuer) !== this.issuer) {
      await this.clearTokensAndVerifier();
      return undefined;
    }
    const expectedClientId = this.configuredClientId ?? parseJsonObject<OAuthClientInformationMixed>(await this.keychain.get(this.clientKey))?.client_id;
    if (expectedClientId && typeof stored.clientId === 'string' && stored.clientId !== expectedClientId) {
      await this.clearTokensAndVerifier();
      this.pendingStates.delete(this.serverId, this.principalId);
      return undefined;
    }
    const { savedAt: _savedAt, expiresAt: _expiresAt, clientId: _clientId, ...oauthTokens } = stored;
    return oauthTokens;
  }

  async saveTokens(tokens: OAuthTokens): Promise<void> {
    const cid = await this.effectiveClientId(), savedAt = this.now();
    const stored: StoredTokens = {
      ...tokens,
      issuer: tokens.issuer ? normalizeOauthIssuer(tokens.issuer) : this.issuer,
      ...(cid ? { clientId: cid } : {}),
      savedAt,
      ...(typeof tokens.expires_in === 'number' && Number.isFinite(tokens.expires_in) ? { expiresAt: savedAt + tokens.expires_in * 1000 } : {}),
    };
    await this.keychain.set(this.tokensKey, JSON.stringify(stored));
  }

  async redirectToAuthorization(authorizationUrl: URL): Promise<void> {
    this.capturedAuthUrl = authorizationUrl.href;
    const active = this.pendingStates.get(this.serverId, this.principalId);
    if (active) {
      active.authorizationUrl = authorizationUrl.href;
      const cid = await this.effectiveClientId();
      if (cid && !active.clientId) active.clientId = cid;
      const urlState = authorizationUrl.searchParams.get('state');
      if (urlState && active.state !== urlState) active.state = urlState;
    }
    await this.onRedirect?.(authorizationUrl);
  }

  async saveCodeVerifier(codeVerifier: string): Promise<void> { await this.keychain.set(this.verifierKey, codeVerifier); }

  async codeVerifier(): Promise<string> {
    const value = await this.keychain.get(this.verifierKey);
    if (!value) throw new McpOauthFlowError('oauth_verifier_missing');
    return value;
  }

  async invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery'): Promise<void> {
    if (scope === 'all' || scope === 'tokens') await this.keychain.delete(this.tokensKey);
    if (scope === 'all' || scope === 'verifier') await this.clearVerifier();
    if (scope === 'all' || scope === 'client') await this.keychain.delete(this.clientKey);
    if (scope === 'all' || scope === 'discovery') await this.keychain.delete(this.discoveryKey);
    if (scope === 'all' || scope === 'verifier') {
      this.pendingStates.delete(this.serverId, this.principalId);
      this.capturedAuthUrl = undefined;
    }
  }

  async saveDiscoveryState(state: OAuthDiscoveryState): Promise<void> { await this.keychain.set(this.discoveryKey, JSON.stringify(state)); }
  async discoveryState(): Promise<OAuthDiscoveryState | undefined> { return parseJsonObject<OAuthDiscoveryState>(await this.keychain.get(this.discoveryKey)); }

  async consumeCallback(input: { state: string; issuer?: string; clientId?: string; error?: string }): Promise<PendingOAuthFlow> {
    const flow = this.pendingStates.delete(this.serverId, this.principalId);
    this.capturedAuthUrl = undefined;
    if (!flow) { await this.clearVerifier(); throw new McpOauthFlowError('oauth_state_invalid_or_replayed'); }
    if (this.now() >= flow.expiresAt) { await this.clearVerifier(); throw new McpOauthFlowError('oauth_timeout'); }
    if (input.error) { await this.clearVerifier(); throw new McpOauthFlowError('oauth_denied', `oauth_denied: ${String(input.error).slice(0, 120)}`); }
    if (typeof input.state !== 'string' || !input.state || !safeEqualString(flow.state, input.state)) { await this.clearVerifier(); throw new McpOauthFlowError('oauth_state_mismatch'); }
    if (input.issuer !== undefined && normalizeOauthIssuer(input.issuer) !== flow.issuer) { await this.clearVerifier(); throw new McpOauthFlowError('oauth_issuer_mismatch'); }
    if (input.clientId !== undefined && input.clientId !== flow.clientId) { await this.clearVerifier(); throw new McpOauthFlowError('oauth_client_mismatch'); }
    const currentClientId = await this.effectiveClientId();
    if (flow.clientId && currentClientId && flow.clientId !== currentClientId) {
      await this.clearTokensAndVerifier();
      throw new McpOauthFlowError('oauth_client_mismatch');
    }
    return flow;
  }

  async cancelFlow(): Promise<void> {
    this.pendingStates.delete(this.serverId, this.principalId);
    this.capturedAuthUrl = undefined;
    await this.clearVerifier();
  }

  async isTokenExpired(skewMs = 30_000): Promise<boolean> {
    const stored = parseJsonObject<StoredTokens>(await this.keychain.get(this.tokensKey));
    if (!stored) return true;
    return typeof stored.expiresAt === 'number' && this.now() + skewMs >= stored.expiresAt;
  }
}

export function createKeychainOAuthProvider(options: KeychainOAuthProviderOptions): KeychainOAuthProviderHandle {
  return new KeychainOAuthProvider(options);
}
