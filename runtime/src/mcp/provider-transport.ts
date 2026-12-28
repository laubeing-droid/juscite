import { delimiter } from 'node:path';
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import type { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import type { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { McpServerConfig } from './config.js';
import { resolveStdioSpawn } from './bundled-stdio-rewrite.js';
import {
  DEFAULT_MCP_MAX_RESPONSE_BYTES,
  closeMcpClient,
  type McpClientLike,
  type McpListedTool,
  type McpOauthTransport,
} from './provider-types.js';
import { IMA_SERVER, authorizedIma } from './provider-security.js';

const COMMON_EXEC_PATHS = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'];
const STDIOMCP_ENV_KEEP_KEYS = [
  'SystemRoot', 'windir', 'COMSPEC', 'TEMP', 'TMP', 'PATH', 'PATHEXT',
  'LANG', 'LANGUAGE', 'LC_ALL', 'LC_CTYPE', 'LC_MESSAGES',
] as const;

function mergeExecutablePath(pathValue: string | undefined): string {
  const raw = pathValue?.includes('\0') ? undefined : pathValue;
  const seen = new Set<string>();
  const parts: string[] = [];
  const fold = (part: string): string => (process.platform === 'win32' ? part.toLowerCase() : part);
  for (const part of [...(raw ?? '').split(delimiter), ...COMMON_EXEC_PATHS]) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = fold(trimmed);
    if (seen.has(key)) continue;
    seen.add(key);
    parts.push(trimmed);
  }
  return parts.join(delimiter);
}

/** Whitelist-only stdio child env construction with normalized PATH. */
export function stdioMcpEnv(extra: Record<string, string>): Record<string, string> {
  const want = new Set(STDIOMCP_ENV_KEEP_KEYS.map((key) => key.toUpperCase()));
  const inherited = new Map<string, [string, string]>();
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value !== 'string' || value.includes('\0')) continue;
    const lower = key.toUpperCase();
    if (!want.has(lower) || inherited.has(lower)) continue;
    inherited.set(lower, [key, value]);
  }
  const merged: Record<string, string> = {};
  for (const [actualKey, value] of inherited.values()) merged[actualKey] = value;
  for (const [key, value] of Object.entries(extra)) {
    const lower = key.toUpperCase();
    if (lower !== 'PATH') {
      const shadowed = inherited.get(lower);
      if (shadowed && shadowed[0] !== key) delete merged[shadowed[0]];
    }
    merged[key] = value;
  }
  return { ...merged, PATH: mergeExecutablePath(extra.PATH ?? process.env.PATH) };
}

export class McpResponseTooLargeError extends Error {
  readonly code = 'mcp_response_too_large';
  constructor(readonly actualBytes: number, readonly limitBytes: number, scope: 'body' | 'sse_event' = 'body') {
    super(`mcp_response_too_large: ${scope} exceeded limit (${actualBytes} > ${limitBytes} bytes)`);
    this.name = 'McpResponseTooLargeError';
  }
}

interface ByteBudgetState { totalBytes: number; eventBytes: number; nlState: number; }

function checkChunkBudget(value: Uint8Array, isEventStream: boolean, limit: number, state: ByteBudgetState): McpResponseTooLargeError | undefined {
  if (!isEventStream) {
    state.totalBytes += value.byteLength;
    return state.totalBytes > limit ? new McpResponseTooLargeError(state.totalBytes, limit, 'body') : undefined;
  }
  for (let i = 0; i < value.byteLength; i++) {
    const b = value[i];
    state.eventBytes += 1;
    if (state.eventBytes > limit) return new McpResponseTooLargeError(state.eventBytes, limit, 'sse_event');
    if (b === 0x0d) state.nlState = state.nlState === 2 ? 3 : 1;
    else if (b === 0x0a) {
      if (state.nlState === 2 || state.nlState === 3) { state.eventBytes = 0; state.nlState = 0; }
      else state.nlState = 2;
    } else state.nlState = 0;
  }
  return undefined;
}

function createBoundedStream(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  isEventStream: boolean,
  limit: number,
  controller: AbortController,
): ReadableStream<Uint8Array> {
  const state: ByteBudgetState = { totalBytes: 0, eventBytes: 0, nlState: 0 };
  return new ReadableStream<Uint8Array>({
    async pull(streamController) {
      try {
        const { done, value } = await reader.read();
        if (done) { streamController.close(); return; }
        const err = checkChunkBudget(value, isEventStream, limit, state);
        if (err) {
          controller.abort(err);
          await reader.cancel(err).catch(() => {});
          streamController.error(err);
          return;
        }
        streamController.enqueue(value);
      } catch (err) {
        streamController.error(err);
      }
    },
    async cancel(reason) {
      controller.abort(reason);
      await reader.cancel(reason).catch(() => {});
    },
  });
}

/** Bounded response reader for MCP HTTP/SSE transports (per-body or per-SSE-event). */
export function boundedMcpFetch(limitBytes: number, baseFetch: typeof fetch = fetch): typeof fetch {
  const limit = Number.isInteger(limitBytes) && limitBytes > 0 ? limitBytes : DEFAULT_MCP_MAX_RESPONSE_BYTES;
  return (async (input: any, init?: RequestInit) => {
    const controller = new AbortController();
    const upstreamSignal = init?.signal;
    const onUpstreamAbort = () => controller.abort(upstreamSignal?.reason);
    if (upstreamSignal) {
      if (upstreamSignal.aborted) controller.abort(upstreamSignal.reason);
      else upstreamSignal.addEventListener('abort', onUpstreamAbort, { once: true });
    }
    try {
      const response = await baseFetch(input, { ...init, signal: controller.signal });
      if (!response.body) return response;
      const isEventStream = (response.headers.get('content-type') ?? '').toLowerCase().includes('text/event-stream');
      const stream = createBoundedStream(response.body.getReader(), isEventStream, limit, controller);
      return new Response(stream, { status: response.status, statusText: response.statusText, headers: response.headers });
    } finally {
      if (upstreamSignal) upstreamSignal.removeEventListener('abort', onUpstreamAbort);
    }
  }) as typeof fetch;
}

function fetchWithHeaders(headers: Record<string, string>, maxResponseBytes?: number, preserveCallerAuth: boolean = false): typeof fetch {
  const limit = maxResponseBytes ?? DEFAULT_MCP_MAX_RESPONSE_BYTES;
  const headerFetch = ((input: any, init?: RequestInit) => {
    const merged = new Headers(init?.headers);
    const hasCallerAuth = preserveCallerAuth && merged.has('authorization');
    for (const [key, value] of Object.entries(headers)) {
      if (hasCallerAuth && key.toLowerCase() === 'authorization') continue;
      merged.set(key, value);
    }
    return fetch(input, { ...init, headers: merged });
  }) as typeof fetch;
  return boundedMcpFetch(limit, headerFetch);
}

async function createStdioTransport(serverId: string, server: McpServerConfig): Promise<StdioClientTransport> {
  const { StdioClientTransport, DEFAULT_INHERITED_ENV_VARS } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const session = serverId === IMA_SERVER ? authorizedIma(server) : undefined;
  if (serverId === IMA_SERVER && !session) throw Error('ima_not_authorized');
  const spawnSpec = resolveStdioSpawn(server);
  const env = stdioMcpEnv({
    ...(session ? { IMA_COOKIE: session.cookie, IMA_BKN: session.bkn } : server.env),
    ...spawnSpec.extraEnv,
  });
  const sanitized: Record<string, string | undefined> = { ...env };
  const envKeysLower = new Set(Object.keys(env).map((key) => key.toUpperCase()));
  for (const key of DEFAULT_INHERITED_ENV_VARS) {
    if (!envKeysLower.has(key.toUpperCase())) sanitized[key] = undefined;
  }
  return new StdioClientTransport({
    command: spawnSpec.command,
    args: spawnSpec.args,
    env: sanitized as unknown as Record<string, string>,
    stderr: 'pipe',
  });
}

async function createTransport(
  serverId: string,
  server: McpServerConfig,
  authProvider?: OAuthClientProvider,
): Promise<StdioClientTransport | SSEClientTransport | StreamableHTTPClientTransport> {
  if (server.transport === 'stdio') return createStdioTransport(serverId, server);
  const limit = server.maxResponseBytes ?? DEFAULT_MCP_MAX_RESPONSE_BYTES;
  const boundedFetch = fetchWithHeaders(server.headers, limit, Boolean(authProvider));
  if (server.transport === 'sse') {
    const { SSEClientTransport } = await import('@modelcontextprotocol/sdk/client/sse.js');
    return new SSEClientTransport(new URL(server.url ?? ''), {
      ...(authProvider ? { authProvider } : {}),
      requestInit: { headers: server.headers },
      ...(authProvider ? {} : { eventSourceInit: { fetch: boundedFetch } }),
      fetch: boundedFetch,
    });
  }
  const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
  return new StreamableHTTPClientTransport(new URL(server.url ?? ''), {
    ...(authProvider ? { authProvider } : {}),
    requestInit: { headers: server.headers },
    fetch: boundedFetch,
  });
}

function createDeadlineRace(serverId: string, timeoutMs: number, signal?: AbortSignal) {
  const deadline = Date.now() + timeoutMs;
  const timeoutError = () => new Error(`MCP server ${serverId}: startup timed out after ${timeoutMs}ms`);
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(timeoutError()), timeoutMs); });
  let onAbort: (() => void) | undefined;
  const aborted = signal ? new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  }) : undefined;
  return {
    deadline,
    checkDeadline: () => { signal?.throwIfAborted(); if (Date.now() >= deadline) throw timeoutError(); },
    wait: <T>(op: Promise<T>): Promise<T> => Promise.race(aborted ? [op, aborted, timedOut] : [op, timedOut]),
    cleanup: () => { clearTimeout(timer); if (onAbort) signal?.removeEventListener('abort', onAbort); },
  };
}

/** Default factory: official SDK Client over the configured transport (lazy-imported). */
export async function createSdkMcpClient(
  serverId: string,
  server: McpServerConfig,
  beforeConnect?: (client: McpClientLike) => void,
  signal?: AbortSignal,
  options?: { authProvider?: OAuthClientProvider; onTransport?: (transport: McpOauthTransport) => void },
): Promise<McpClientLike> {
  signal?.throwIfAborted();
  const race = createDeadlineRace(serverId, server.timeoutMs, signal);
  let bridge: McpClientLike | undefined;
  try {
    const { Client } = await race.wait(import('@modelcontextprotocol/sdk/client/index.js'));
    race.checkDeadline();
    const transport = await race.wait(createTransport(serverId, server, options?.authProvider));
    race.checkDeadline();
    if (options?.authProvider && 'finishAuth' in transport && typeof transport.finishAuth === 'function') {
      options.onTransport?.(transport as McpOauthTransport);
    }
    const client = new Client({ name: `juscite-${serverId}`, version: '0.1.0' });
    const close = client.close.bind(client);
    let closePromise: Promise<void> | undefined;
    client.close = () => (closePromise ??= close());
    bridge = {
      listTools: (params, opts) => client.listTools(params, opts),
      callTool: (params, opts) => client.callTool(params, undefined, opts),
      close: () => client.close(),
    };
    race.checkDeadline();
    beforeConnect?.(bridge);
    race.checkDeadline();
    await race.wait(client.connect(transport, { timeout: Math.max(1, race.deadline - Date.now()), signal }));
    race.checkDeadline();
    return bridge;
  } catch (error) {
    await closeMcpClient(bridge);
    throw error;
  } finally {
    race.cleanup();
  }
}

export async function listAllTools(client: McpClientLike, timeout: number): Promise<McpListedTool[]> {
  const tools: McpListedTool[] = [];
  let cursor: string | undefined;
  do {
    const listed = await client.listTools(cursor ? { cursor } : undefined, { timeout });
    tools.push(...listed.tools);
    cursor = listed.nextCursor;
  } while (cursor);
  return tools;
}
