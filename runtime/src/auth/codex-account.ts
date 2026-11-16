/**
 * Codex account mode (K3, ROADMAP B7) - the ChatGPT login flow over the codex
 * app-server RPC.
 *
 * Original reference: juscite-Kun版 out/main/index.cjs CodexAuthManager
 * (logic rewritten, not copied). Two credential sources, exactly like the
 * original: the user's own local Codex/ChatGPT app login (default CODEX_HOME,
 * source 'local', shared read-only) and a juscite-scoped login (CODEX_HOME
 * under <dataDir>/codex-auth, source 'juscite'). Account/read status, hosted
 * ChatGPT login (account/login/start -> authUrl -> account/login/completed),
 * cancel and logout are all implemented here - no stub, no downgrade.
 *
 * Headless translation (the one architectural difference from the original):
 * the original opened the authUrl in an Electron BrowserWindow and settled on
 * the window close / notification. The runtime owns no window (壳 out/ 永不
 * 改), so login() returns the hosted authUrl for the owner/browser to open and
 * the SAME account/login/completed notification settles the flow (a pending
 * login is observable on the status face; POST cancel replaces the window
 * close). Timeout/cancel semantics match the original 5-minute window.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { CodexAppServerRpc, type CodexServerRequest } from './codex-rpc.js';

/** How long a hosted login may stay pending before it cancels itself (the
 * original openLoginWindow timer, 5 * 60s). */
const LOGIN_TIMEOUT_MS = 5 * 60_000;

type CredentialSource = 'local' | 'juscite' | 'none';

export interface CodexModelSummary {
  id: string;
  displayName: string;
  description: string;
  isDefault: boolean;
}

export interface CodexQuotaWindow {
  usedPercent: number;
  windowDurationMins: number;
  resetsAt: number | null;
}

export interface CodexQuotaBucket {
  limitId: string;
  limitName: string | null;
  planType: string | null;
  primary: CodexQuotaWindow | null;
  secondary: CodexQuotaWindow | null;
  credits: {
    hasCredits: boolean;
    unlimited: boolean;
    balance: string | null;
  } | null;
  rateLimitReachedType: string | null;
}

export interface CodexQuota {
  buckets: CodexQuotaBucket[];
  resetCreditsAvailable: number;
}

/** The status face shape (original CodexAuthManager.status object + the
 * headless-flow additions loginPending/loginId - additive fields). */
export interface CodexAuthStatus {
  available: boolean;
  loggedIn: boolean;
  authMode: 'chatgpt' | 'none';
  email: string | null;
  planType: string | null;
  credentialSource: CredentialSource;
  binaryPath: string;
  models: CodexModelSummary[];
  quota: CodexQuota | null;
  message?: string;
  loginPending?: boolean;
  loginId?: string;
}

export interface CodexLoginResult {
  ok: boolean;
  message?: string;
  status?: CodexAuthStatus;
  /** fresh-start fields (wait:false): the hosted URL the owner must open */
  loginId?: string;
  authUrl?: string;
  pending?: boolean;
}

function asObject(value: unknown): Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {};
}

function finiteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

/** Probe a PATH-style candidate the way the original resolveExecutableCandidate
 * does: explicit paths must exist, bare command names must execute --version. */
function resolveExecutableCandidate(candidate: string): string | null {
  const trimmed = candidate.trim();
  if (!trimmed) return null;
  if (trimmed.includes('/') || trimmed.includes('\\')) {
    return existsSync(trimmed) ? trimmed : null;
  }
  const probe = spawnSync(trimmed, ['--version'], { encoding: 'utf8', timeout: 5_000, windowsHide: true });
  return probe.status === 0 ? trimmed : null;
}

/** Binary resolution, translated from the original resolveCodexBinaryPath: the
 * Electron appRoot/ChatGPT.app candidates are shell-owned knowledge - the
 * runtime receives the binary via --codex-binary / JUSCITE_CODEX_BINARY
 * (serve-entry passes it) and falls back to a bare `codex` on PATH. */
export function resolveCodexBinaryPath(explicitPath?: string): string | null {
  const candidates = [explicitPath ?? '', process.env.JUSCITE_CODEX_BINARY ?? '', 'codex'];
  for (const candidate of candidates) {
    const resolved = resolveExecutableCandidate(candidate);
    if (resolved) return resolved;
  }
  return null;
}

function modelSummaries(value: unknown): CodexModelSummary[] {
  const list = asObject(value).data;
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry) => {
    const model = asObject(entry);
    const id = typeof model.model === 'string' ? model.model : typeof model.id === 'string' ? model.id : '';
    if (!id || model.hidden === true) return [];
    return [
      {
        id,
        displayName: typeof model.displayName === 'string' ? model.displayName : id,
        description: typeof model.description === 'string' ? model.description : '',
        isDefault: model.isDefault === true,
      },
    ];
  });
}

function quotaWindow(value: unknown): CodexQuotaWindow | null {
  const window = asObject(value);
  const usedPercent = finiteNumber(window.usedPercent);
  const windowDurationMins = finiteNumber(window.windowDurationMins);
  if (usedPercent === null || windowDurationMins === null) return null;
  return {
    usedPercent: Math.max(0, Math.min(100, usedPercent)),
    windowDurationMins: Math.max(0, windowDurationMins),
    resetsAt: finiteNumber(window.resetsAt),
  };
}

function quotaBucket(value: unknown, fallbackId = ''): CodexQuotaBucket | null {
  const bucket = asObject(value);
  const limitId = typeof bucket.limitId === 'string' ? bucket.limitId : fallbackId;
  if (!limitId) return null;
  const credits = asObject(bucket.credits);
  const hasCreditShape = Object.keys(credits).length > 0;
  return {
    limitId,
    limitName: typeof bucket.limitName === 'string' ? bucket.limitName : null,
    planType: typeof bucket.planType === 'string' ? bucket.planType : null,
    primary: quotaWindow(bucket.primary),
    secondary: quotaWindow(bucket.secondary),
    credits: hasCreditShape
      ? {
          hasCredits: credits.hasCredits === true,
          unlimited: credits.unlimited === true,
          balance: typeof credits.balance === 'string' ? credits.balance : (finiteNumber(credits.balance)?.toString() ?? null),
        }
      : null,
    rateLimitReachedType: typeof bucket.rateLimitReachedType === 'string' ? bucket.rateLimitReachedType : null,
  };
}

function parseCodexQuota(value: unknown): CodexQuota | null {
  const result = asObject(value);
  const byId = asObject(result.rateLimitsByLimitId);
  const buckets = Object.entries(byId)
    .map(([id, entry]) => quotaBucket(entry, id))
    .filter((entry): entry is CodexQuotaBucket => entry !== null);
  if (buckets.length === 0) {
    const fallback = quotaBucket(result.rateLimits);
    if (fallback) buckets.push(fallback);
  }
  if (buckets.length === 0) return null;
  const resetCredits = asObject(result.rateLimitResetCredits);
  return {
    buckets,
    resetCreditsAvailable: Math.max(0, finiteNumber(resetCredits.availableCount) ?? 0),
  };
}

/** Original friendlyChatgptErrorMessage markers (network vs account wording
 * split, so a proxy hiccup does not read like a banned account). */
const NETWORK_ERROR_MARKERS = [
  'fetch failed',
  'network',
  'timeout',
  'econnrefused',
  'econnreset',
  'enotfound',
  'etimedout',
  'socket hang up',
  'proxy',
  'certificate',
  'tls',
  'dns',
];
const ACCOUNT_ERROR_MARKERS = ['unauthorized', 'forbidden', 'authentication failed', 'login failed', 'account locked', 'rate limit'];

function friendlyChatgptErrorMessage(raw: string): string {
  const message = raw.trim();
  const lower = message.toLowerCase();
  const isNetwork = NETWORK_ERROR_MARKERS.some((marker) => lower.includes(marker));
  const isAccount = ACCOUNT_ERROR_MARKERS.some((marker) => lower.includes(marker));
  if (isNetwork && !isAccount) {
    return '无法连接到 OpenAI 服务器，请检查网络或代理设置后重试。';
  }
  return message;
}

interface PendingLogin {
  loginId: string;
  authUrl: string;
  startedAt: number;
  settle: (result: { ok: boolean; message?: string }) => void;
  settled: boolean;
  timer: NodeJS.Timeout;
}

export interface CodexAuthManagerOptions {
  dataDir: string;
  /** --codex-binary / JUSCITE_CODEX_BINARY (resolution also tries bare codex). */
  binaryPath?: string;
  requestTimeoutMs?: number;
  /** Probe seam only (tests inject a stub rpc factory); never set in production. */
  rpcFactory?: (binaryPath: string, source: CredentialSource) => CodexAppServerRpc;
}

export class CodexAuthManager {
  private rpc: CodexAppServerRpc | null = null;
  private binaryPath = '';
  private credentialSource: CredentialSource = 'none';
  private pending: PendingLogin | null = null;
  private readonly options: CodexAuthManagerOptions;
  private readonly rpcFactory: (binaryPath: string, source: CredentialSource) => CodexAppServerRpc;

  constructor(options: CodexAuthManagerOptions) {
    this.options = options;
    this.rpcFactory =
      options.rpcFactory ??
      ((binaryPath, source) =>
        new CodexAppServerRpc({
          binaryPath,
          requestTimeoutMs: options.requestTimeoutMs,
          ...(source === 'juscite' ? { env: { CODEX_HOME: this.jusciteCodexHome() } } : {}),
        }));
  }

  /** juscite-scoped CODEX_HOME (original ensureJusciteCodexHome: userData/
   * codex-auth + a file credential-store config.toml) - here under the
   * runtime dataDir, the same XDG-quarantine discipline as the kernel dirs. */
  private jusciteCodexHome(): string {
    const codexHome = join(this.options.dataDir, 'codex-auth');
    mkdirSync(codexHome, { recursive: true });
    try {
      writeFileSync(join(codexHome, 'config.toml'), 'cli_auth_credentials_store = "file"\n', {
        encoding: 'utf8',
        flag: 'wx',
        mode: 0o600,
      });
    } catch (error) {
      const code = error !== null && typeof error === 'object' && 'code' in error ? String((error as any).code) : '';
      if (code !== 'EEXIST') throw error;
    }
    return codexHome;
  }

  /** Pending-login observable for the status face (headless flow addition). */
  get loginPending(): boolean {
    return this.pending !== null;
  }

  private bindRpc(rpc: CodexAppServerRpc): void {
    rpc.onNotification((method, params) => this.handleNotification(method, params));
    rpc.onServerRequest((request) => this.handleServerRequest(request));
  }

  private async client(binaryPath: string, source: CredentialSource): Promise<CodexAppServerRpc> {
    if (this.rpc && this.binaryPath === binaryPath && this.credentialSource === source) {
      await this.rpc.start();
      return this.rpc;
    }
    await this.close();
    const rpc = this.rpcFactory(binaryPath, source);
    this.bindRpc(rpc);
    await rpc.start();
    this.rpc = rpc;
    this.binaryPath = binaryPath;
    this.credentialSource = source;
    return rpc;
  }

  async status(refreshToken = false): Promise<CodexAuthStatus> {
    const pendingFields = this.pending
      ? { loginPending: true, loginId: this.pending.loginId }
      : { loginPending: false };
    const binaryPath = resolveCodexBinaryPath(this.options.binaryPath);
    if (!binaryPath) {
      return {
        available: false,
        loggedIn: false,
        authMode: 'none',
        email: null,
        planType: null,
        credentialSource: 'none',
        binaryPath: '',
        models: [],
        quota: null,
        message: 'Codex executable was not found.',
        ...pendingFields,
      };
    }
    let lastError = '';
    for (const source of ['local', 'juscite'] as const) {
      try {
        const rpc = await this.client(binaryPath, source);
        const result = await rpc.request('account/read', { refreshToken });
        const account = asObject(asObject(result).account);
        if (account.type !== 'chatgpt') continue;
        const [models, quota] = await Promise.all([
          rpc.request('model/list', { includeHidden: false, limit: 100 }).then(modelSummaries),
          rpc
            .request('account/rateLimits/read', {})
            .then(parseCodexQuota)
            .catch(() => null),
        ]);
        return {
          available: true,
          loggedIn: true,
          authMode: 'chatgpt',
          email: typeof account.email === 'string' ? account.email : null,
          planType: typeof account.planType === 'string' ? account.planType : null,
          credentialSource: source,
          binaryPath,
          models,
          quota,
          ...pendingFields,
        };
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }
    }
    return {
      available: true,
      loggedIn: false,
      authMode: 'none',
      email: null,
      planType: null,
      credentialSource: 'none',
      binaryPath,
      models: [],
      quota: null,
      ...(lastError ? { message: lastError } : {}),
      ...pendingFields,
    };
  }

  /**
   * Hosted ChatGPT login flow. wait:false (default) starts the flow and
   * returns the authUrl immediately - the owner (or shell, in a later build)
   * opens it in a browser; completion arrives via the account/login/completed
   * notification and is observable on the status face. wait:true holds the
   * call until completion/timeout exactly like the original window flow.
   */
  async login({ wait = false, timeoutMs = LOGIN_TIMEOUT_MS } = {}): Promise<CodexLoginResult> {
    const binaryPath = resolveCodexBinaryPath(this.options.binaryPath);
    if (!binaryPath) return { ok: false, message: 'Codex executable was not found.' };
    try {
      const existing = await this.status(false);
      if (existing.loggedIn) return { ok: true, status: existing };
      if (this.pending) {
        return {
          ok: false,
          message: 'ChatGPT login is already in progress.',
          loginId: this.pending.loginId,
          authUrl: this.pending.authUrl,
          pending: true,
        };
      }
      const rpc = await this.client(binaryPath, 'juscite');
      const started = await rpc.request('account/login/start', {
        type: 'chatgpt',
        useHostedLoginSuccessPage: true,
        appBrand: 'codex',
      });
      const loginId = typeof asObject(started).loginId === 'string' ? String(asObject(started).loginId) : '';
      const authUrl = typeof asObject(started).authUrl === 'string' ? String(asObject(started).authUrl) : '';
      if (!loginId || !authUrl) throw new Error('Codex did not return a login URL.');
      const completion = new Promise<{ ok: boolean; message?: string }>((resolve) => {
        const timer = setTimeout(() => {
          void rpc.request('account/login/cancel', { loginId }).catch(() => undefined);
          resolve({ ok: false, message: 'ChatGPT login timed out.' });
        }, Math.max(0, timeoutMs));
        this.pending = {
          loginId,
          authUrl,
          startedAt: Date.now(),
          settled: false,
          timer,
          settle: (result) => {
            if (this.pending && this.pending.settled) return;
            if (this.pending) clearTimeout(this.pending.timer);
            if (this.pending) this.pending.settled = true;
            resolve(result);
          },
        };
      });
      if (!wait) {
        return { ok: true, loginId, authUrl, pending: true };
      }
      const result = await completion;
      this.pending = null;
      if (!result.ok) return { ok: false, message: friendlyChatgptErrorMessage(result.message ?? 'ChatGPT login failed.') };
      return { ok: true, status: await this.status(true) };
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error);
      return { ok: false, message: friendlyChatgptErrorMessage(raw) };
    }
  }

  /** Explicit cancel of a pending hosted login (headless replacement for the
   * original's window-close settle path). */
  async cancelLogin(): Promise<{ ok: boolean; cancelled: boolean; message?: string }> {
    const pending = this.pending;
    if (!pending) return { ok: true, cancelled: false };
    const rpc = this.rpc;
    try {
      if (rpc) await rpc.request('account/login/cancel', { loginId: pending.loginId });
    } catch {
      // the cancel request is best-effort - the pending state clears either way
    }
    pending.settle({ ok: false, message: 'ChatGPT login was cancelled.' });
    this.pending = null;
    return { ok: true, cancelled: true };
  }

  async logout(): Promise<CodexLoginResult> {
    const binaryPath = resolveCodexBinaryPath(this.options.binaryPath);
    if (!binaryPath) return { ok: false, message: 'Codex executable was not found.' };
    try {
      const current = await this.status(false);
      if (current.credentialSource === 'local') {
        return {
          ok: false,
          message: 'This login is shared from the local Codex/ChatGPT app. Sign out there if you want to remove it.',
        };
      }
      const rpc = await this.client(binaryPath, 'juscite');
      await rpc.request('account/logout', {});
      return { ok: true, status: await this.status(false) };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  }

  private handleNotification(method: string, params: Record<string, any>): void {
    if (method !== 'account/login/completed' || !this.pending) return;
    if (params.loginId !== this.pending.loginId) return;
    if (params.success === true) {
      this.pending.settle({ ok: true });
    } else {
      this.pending.settle({
        ok: false,
        message: typeof params.error === 'string' ? params.error : 'ChatGPT login failed.',
      });
    }
    this.pending = null;
  }

  /** The auth manager answers no server->client request (no dynamic tools on
   * this connection) - undefined falls through to the transport's named
   * -32601 unsupported reply. */
  private async handleServerRequest(_request: CodexServerRequest): Promise<undefined> {
    return undefined;
  }

  /** Reap the codex child; settles a pending login as cancelled. */
  async close(): Promise<void> {
    if (this.pending) {
      this.pending.settle({ ok: false, message: 'ChatGPT login was cancelled.' });
      this.pending = null;
    }
    const rpc = this.rpc;
    this.rpc = null;
    this.binaryPath = '';
    this.credentialSource = 'none';
    await rpc?.stop();
  }
}
