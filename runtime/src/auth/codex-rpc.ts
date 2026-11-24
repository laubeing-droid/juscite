/**
 * Codex account mode (K3, ROADMAP B7) - JSONL client for the official
 * `codex app-server --listen stdio://` protocol.
 *
 * Original reference: juscite-Kun版 dist/adapters/model/codex-app-server-rpc.js
 * (logic rewritten, not copied). Authentication storage and token refresh stay
 * owned by Codex - this client never sees a token, it only shuttles JSON-RPC
 * frames to/from the codex binary and answers server->client requests with a
 * named unsupported error (the auth manager registers no dynamic-tool face).
 *
 * Original translated: in the shell the binary spawns under Electron with the
 * system proxy mirrored into env; here the runtime is a plain node process -
 * the ambient process.env (HTTP(S)_PROXY etc. the operator already set) is
 * inherited as-is, explicit option env overrides on top (CODEX_HOME for the
 * juscite-scoped credential source).
 *
 * 2026-11-24 (#100): the login-flow consumer (CodexAuthManager, auth/
 * codex-account.ts) retired with the A04 ChatGPT/Codex login face; this
 * transport stays as the ISSUES-05 codex turn executor's channel
 * (delegate/codex-delegate.ts - binary resolution lives there now).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdirSync } from 'node:fs';
import { extname } from 'node:path';

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const STDERR_TAIL_LIMIT = 4_000;

/** Credential-shaped material never survives into an error face (same
 * discipline as delegate/opencode-runtime.ts redact). */
function redact(s: string): string {
  return s
    .replace(/("(?:api_?key|apikey|key|token|password|secret)"\s*:\s*")[^"]+/gi, '$1[redacted]')
    .replace(/\b(?:sk|key|token)[_-][A-Za-z0-9._-]{12,}\b/gi, '[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9._-]{12,}/gi, 'Bearer [redacted]')
    .replace(/(?:api_?key|apikey|key|token|secret)[=:]\s*[^\s"',]{8,}/gi, '[redacted]')
    .replace(/\b[0-9a-f]{16,}\.[A-Za-z0-9]{12,}\b/g, '[redacted]');
}

function asObject(value: unknown): Record<string, any> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, any>)
    : {};
}

function rpcErrorMessage(error: unknown): string {
  const record = asObject(error);
  const message = typeof record.message === 'string' ? record.message : '';
  const code = typeof record.code === 'number' || typeof record.code === 'string' ? ` (${record.code})` : '';
  return message ? `${message}${code}` : 'Codex app-server request failed';
}

export interface CodexRpcOptions {
  binaryPath: string;
  /** Extra env for the codex process (CODEX_HOME for the juscite source). */
  env?: Record<string, string>;
  requestTimeoutMs?: number;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export interface CodexServerRequest {
  id: string | number;
  method: string;
  params: Record<string, any>;
}

/**
 * One JSONL JSON-RPC connection to one codex app-server process. Binary
 * resolution lives in the delegate (codex-delegate.ts); this class is the
 * transport only.
 */
export class CodexAppServerRpc {
  private readonly options: CodexRpcOptions;
  private pending = new Map<string | number, PendingRequest>();
  private notificationHandlers = new Set<(method: string, params: Record<string, any>) => void>();
  private serverRequestHandlers = new Set<(request: CodexServerRequest) => Promise<unknown> | undefined>();
  private child: ChildProcess | null = null;
  private startPromise: Promise<void> | null = null;
  private nextId = 1;
  private stderrTail = '';

  constructor(options: CodexRpcOptions) {
    this.options = options;
  }

  onNotification(handler: (method: string, params: Record<string, any>) => void): () => void {
    this.notificationHandlers.add(handler);
    return () => this.notificationHandlers.delete(handler);
  }

  onServerRequest(handler: (request: CodexServerRequest) => Promise<unknown> | undefined): () => void {
    this.serverRequestHandlers.add(handler);
    return () => this.serverRequestHandlers.delete(handler);
  }

  request<T = any>(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<T> {
    return this.start().then(() => this.rawRequest<T>(method, params, timeoutMs));
  }

  async start(): Promise<void> {
    const child = this.child;
    if (child && child.exitCode === null && !child.killed) return;
    if (this.startPromise) return this.startPromise;
    const task = this.startOnce();
    this.startPromise = task;
    try {
      await task;
    } finally {
      if (this.startPromise === task) this.startPromise = null;
    }
  }

  async stop(): Promise<void> {
    const child = this.child;
    this.child = null;
    if (!child || child.exitCode !== null || child.killed) return;
    child.kill();
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 1_000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    if (child.exitCode === null && !child.killed) child.kill('SIGKILL');
  }

  private async startOnce(): Promise<void> {
    this.stderrTail = '';
    const codexHome = this.options.env?.CODEX_HOME?.trim();
    if (codexHome) mkdirSync(codexHome, { recursive: true });
    // a .js/.cjs/.mjs entry (npm layout, e.g. @openai/codex/bin/codex.js) runs
    // under our own node; a native binary path spawns directly
    const isNodeEntrypoint = ['.js', '.cjs', '.mjs'].includes(extname(this.options.binaryPath).toLowerCase());
    const command = isNodeEntrypoint ? process.execPath : this.options.binaryPath;
    const args = [...(isNodeEntrypoint ? [this.options.binaryPath] : []), 'app-server', '--listen', 'stdio://'];
    const child = spawn(command, args, {
      env: {
        ...process.env,
        ...(isNodeEntrypoint && process.env.ELECTRON_RUN_AS_NODE === '1' ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
        ...(this.options.env ?? {}),
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.child = child;
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk) => {
      // rolling tail, redacted before it can ever reach an error face
      this.stderrTail = `${this.stderrTail}${redact(String(chunk))}`.slice(-STDERR_TAIL_LIMIT);
    });
    const lines = createInterface({ input: child.stdout! });
    lines.on('line', (line) => this.handleLine(line));
    // the runtime died or closed our stdin: reap the codex child instead of
    // leaving an orphaned app-server behind (headless shutdown hygiene)
    lines.on('close', () => {
      if (this.child === child && child.exitCode === null) child.kill();
    });
    child.on('error', (error) => this.failAll(error));
    child.on('exit', (code, signal) => {
      const suffix = this.stderrTail.trim() ? `: ${this.stderrTail.trim()}` : '';
      this.failAll(
        new Error(
          signal
            ? `Codex app-server exited with signal ${signal}${suffix}`
            : `Codex app-server exited with code ${code ?? 'unknown'}${suffix}`,
        ),
      );
      if (this.child === child) this.child = null;
    });
    await new Promise<void>((resolve, reject) => {
      const onSpawn = () => {
        child.off('error', onError);
        resolve();
      };
      const onError = (error: Error) => {
        child.off('spawn', onSpawn);
        reject(error);
      };
      child.once('spawn', onSpawn);
      child.once('error', onError);
    });
    await this.rawRequest('initialize', {
      clientInfo: { name: 'juscite', title: 'Juscite', version: '0.3.0' },
      capabilities: { experimentalApi: true, requestAttestation: false },
    });
    this.write({ method: 'initialized', params: {} });
  }

  private rawRequest<T = any>(method: string, params?: Record<string, unknown>, timeoutMs?: number): Promise<T> {
    const id = this.nextId++;
    const timeout = timeoutMs ?? this.options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Codex app-server request timed out: ${method}`));
      }, timeout);
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      });
      try {
        this.write({ method, id, params: params ?? {} });
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  write(message: unknown): void {
    const child = this.child;
    if (!child || child.exitCode !== null || child.killed) {
      throw new Error('Codex app-server is not running');
    }
    child.stdin!.write(`${JSON.stringify(message)}\n`);
  }

  private handleLine(line: string): void {
    let message: Record<string, any>;
    try {
      message = asObject(JSON.parse(line));
    } catch {
      return;
    }
    const id = typeof message.id === 'string' || typeof message.id === 'number' ? message.id : undefined;
    if (id !== undefined && ('result' in message || 'error' in message)) {
      const pending = this.pending.get(id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(id);
      if (message.error !== undefined && message.error !== null) {
        pending.reject(new Error(rpcErrorMessage(message.error)));
      } else {
        pending.resolve(message.result);
      }
      return;
    }
    const method = typeof message.method === 'string' ? message.method : '';
    if (!method) return;
    const params = asObject(message.params);
    if (id !== undefined) {
      void this.handleServerRequest({ id, method, params });
      return;
    }
    for (const handler of this.notificationHandlers) handler(method, params);
  }

  private async handleServerRequest(request: CodexServerRequest): Promise<void> {
    for (const handler of this.serverRequestHandlers) {
      try {
        const result = await handler(request);
        if (result !== undefined) {
          this.write({ id: request.id, result });
          return;
        }
      } catch (error) {
        this.write({
          id: request.id,
          error: { code: -32_000, message: error instanceof Error ? error.message : String(error) },
        });
        return;
      }
    }
    // the auth manager registers no dynamic-tool face: every server->client
    // request (item/tool/call ...) is named-unsupported, never a silent hang
    this.write({
      id: request.id,
      error: { code: -32_601, message: `Unsupported server request: ${request.method}` },
    });
  }

  private failAll(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }
}
