/**
 * Runtime-side MCP tool provider (audit named-caliber-1.md §B5 ①②③⑤).
 *
 * Architecture translation of the original in-process provider
 * (juscite-Kun版 dist/adapters/tool/mcp-tool-provider.js) onto this kernel-
 * managed runtime:
 *   - the OFFICIAL @modelcontextprotocol/sdk Client connects to external legal
 *     sources over all three transports (stdio / SSE / streamable-http);
 *   - MCP_STARTUP_TIMEOUT=30s for network transports, STDIO=60s;
 *   - every server settles independently (Promise.allSettled): one dead source
 *     yields a named diagnostic, never a broken main flow;
 *   - initialization is scheduled 250ms after boot with setTimeout().unref()
 *     (startup never blocks) and registers each server's tools as it settles;
 *   - 批7-10 P4 首字延迟处置（issue #28）：server 可配置 prewarm:false 退出
 *     预热白名单（懒连接）——启动不建连（诊断诚实标 deferred），连接时机
 *     延后到首次调用：callTool 按具名 toolId（serverId/toolName）解析到
 *     懒 server 时建连后复解析、refreshCatalog 显式重列时补建连、pkulaw
 *     研究提示等待时按需建连。注册链形状不变（connectOne → records →
 *     publishCatalogNames → 目录事件，逐点原样）；缺省（prewarm 非 false）
 *     沿既有冷启动全预热行为；
 *   - a research prompt mentioning 北大法宝/PKULaw/法律调研/多源调研 AND an
 *     enabled pkulaw* server waits for that source at most 30s;
 *   - the catalog is BM25-searchable (auto threshold 24 / topK 5..10 /
 *     minScore 0.15);
 *   - the pkulaw fallback token is applied ONLY to the 9 official endpoints
 *     and never appears in diagnostics, payloads, or logs;
 *   - M21 离线闸（批6 出站穷举 O4）：本 provider 是全 runtime 的 MCP 远程
 *     连接原语（sse/streamable-http 网络 transport + stdio spawn；批5
 *     mcp-center 三方插件远程槽位的 go-live 唯一连接点也在此）。四个出站
 *     触点全部过闸：connectOne/reconnect 建连候选、refreshCatalog 已连
 *     重列、callTool 远程调用——出站前经宿主装配注入的 assertOutbound
 *     闭链（http-server 装配段绑定 airplane store）。离线 → 闭链抛
 *     policy_blocked 具名拒绝，经既有 named-error 通道收敛（connectOne →
 *     diagnostics.lastError、callTool → provider_unavailable 503、
 *     refreshCatalog → lastError），绝不静默降级；未接线（undefined，进程
 *     内探针既有形态）→ 放行。闸开 = 逐点放行记录（建连结算 lastConnectedAt
 *     /调用回执），闸关 = 逐点具名拒绝（domain 具名到 serverId+transport）。
 *
 * P13-W29 (A0865 封闭启动环境): stdioMcpEnv no longer copies the whole
 * process.env - whitelist construction (necessary system + encoding keys
 * ∩ parent env + explicit server.env; Windows case-insensitive variable-name
 * merge) and PATH normalization (dedupe, NUL rejection, Windows case folding).
 * The SDK's default-environment inheritance is additionally dropped at the
 * transport boundary in createTransport (stdio branch). Verified end-to-end
 * with a real stdio child (probes/absorb-P13.suite.mjs).
 */
import { createHash } from 'node:crypto';
import { delimiter, join } from 'node:path';
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import type { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import type { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { McpCapabilityConfig, McpServerConfig } from './config.js';
import { currentRequestPrincipal } from '../server/request-context.js';
import {
  createPkulawConnectionCandidates,
  mcpServerSecretValues,
  redactKnownSecretText,
  resolveBundledPkulawToken,
} from './pkulaw-fallback-auth.js';
import { resolveStdioSpawn } from './bundled-stdio-rewrite.js';
import { isMcpAuthQuotaErrorText } from './research-workflow.js';
import {
  MCP_PROXY_TOOL_NAMES,
  clampTopK,
  normalizeMcpToolName,
  searchMcpTools,
  shouldUseMcpSearch,
  type McpCatalogRecord,
  type McpSearchResult,
  type McpToolAnnotations,
} from './tool-search.js';
import { registerExternalToolNames, registerExternalToolPolicies } from '../server/tool-allowlist.js';
import { registerExternalContextToolNames } from '../server/gui-tools.js';

const IMA_SERVER='ima-knowledge-base';
type NativeBinding = {generation:string;command:string;args:string[];marker:string};
const nativeIma=(()=>{
  const binding=process.env.JUSCITE_IMA_BINDING;
  const cookie=process.env.JUSCITE_SECRET_IMA_COOKIE,bkn=process.env.JUSCITE_SECRET_IMA_BKN;
  for(const key of Object.keys(process.env))if(/^JUSCITE_(SECRET_IMA_|IMA_BINDING$)/i.test(key))delete process.env[key];
  if(!binding||!cookie||!bkn)return;
  try{return {...JSON.parse(binding) as NativeBinding,cookie,bkn}}
  catch{return undefined}
})();
function authorizedIma(server:McpServerConfig){
  const session=nativeIma;
  if(!session||!session.generation||server.transport!=='stdio'||!server.enabled||server.trustScope!=='user'||
    server.command!==session.command||JSON.stringify(server.args)!==JSON.stringify(session.args)||
    Object.keys(server.env).length!==2||server.env.IMA_COOKIE!=='${JUSCITE_SECRET_IMA_COOKIE}'||
    server.env.IMA_BKN!=='${JUSCITE_SECRET_IMA_BKN}')return;
  try{if(readFileSync(session.marker,'utf8')===session.generation)return session}
  catch{return undefined}
}

export const MCP_STARTUP_TIMEOUT_MS = 30_000;
export const STDIO_STARTUP_TIMEOUT_MS = 60_000;
export const MCP_PKULAW_AWAIT_TIMEOUT_MS = 30_000;
/** Registration delay after runtime boot (original runtime-factory.js:330). */
export const MCP_REGISTRATION_DELAY_MS = 250;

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
  options?: {
    principalId?: string;
    authProvider?: OAuthClientProvider;
    onTransport?: (transport: McpOauthTransport) => void;
  },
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
  ima?: { generation:string };
  enabled: boolean;
  initialized: boolean;
  primaryLegalSource: string | null;
  search: McpSearchDiagnostic;
  servers: McpServerDiagnostic[];
  tools: McpCatalogRecord[];
}

interface ConnectedState {
  lastCalls?: Map<string, { outcome?: 'success' | 'error' | 'cancelled' }>;
  serverId: string;
  /** P14-W61 (A1035): present only for per-principal isolated external MCP connections. */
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
  /** #165 S3（方案 §3.3 外部连接隔离）：客户端代——每次成功 reconnect 递增。
   * 在途调用记录发起时的代；重连按代区分在途（旧代调用不得被新代的读重试
   * 无记录地掐断）。 */
  generation: number;
  /** 本代在途调用登记（callTool 进入登记、finally 摘除）。reconnect 关旧
   * client 前对旧代在途做**有界**排水等待——排不干也关闭（那些调用走 PIT #61
   * 具名 MCP_WRITE_RESULT_UNKNOWN 收口，真实或未知终态二选一，绝不悬挂）。 */
  inFlight: Set<Promise<unknown>>;
}

/** B7 工具目录变更 hook payload: the connection-settlement point that just
 * (re)shaped the catalog records. `connected` = one server settled with its
 * listed tools; `refresh` = refreshCatalog re-list drifted; `reconnect` =
 * callTool retry re-listed. Unchanged re-lists never fire (指纹不变→不发射). */
export interface McpCatalogChangeInfo {
  reason: 'connected' | 'refresh' | 'reconnect';
  serverId?: string;
}

/** M21 离线闸出站过闸闭链形状（宿主装配注入；抛 policy_blocked = 离线拒绝）。 */
export type McpOutboundGate = (domain: string) => void;

/** 过闸 domain 具名：serverId + transport（同一 server 的每个连接点可归因）。 */
export function mcpOutboundDomain(serverId: string, transport: string): string {
  return `mcp:${serverId}:${transport}`;
}

export interface McpProviderOptions {
  config: McpCapabilityConfig;
  clientFactory?: McpClientFactory;
  resolvePkulawFallbackToken?: () => string | undefined;
  nowIso?: () => string;
  /** M21 离线闸出站过闸（批6 出站穷举 O4）；缺省 undefined = 未接线放行
   * （进程内探针既有形态），生产装配经 setAssertOutbound 两段式回接。 */
  assertOutbound?: McpOutboundGate;
  /** Test hook: external named-list publication is skipped when supplied. */
  onToolNamesChanged?: (names: readonly string[]) => void;
  /** B7 工具目录变更 (ROADMAP B7): fires at each catalog-shaping settlement
   * point; the receiver (server/tool-catalog.ts ToolCatalogMonitor) recomputes
   * the whole-catalog fingerprint and emits tool_catalog_changed. */
  onCatalogChanged?: (info: McpCatalogChangeInfo) => void;
  /** P14-W61 (K0204): optional SDK OAuthClientProvider factory bound to (serverId, server, principalId?). */
  oauthProviderFactory?: (serverId: string, server: McpServerConfig, principalId?: string) => OAuthClientProvider | undefined;
  /** P14-W61 (A1035): optional per-principal credential headers lookup for shared external MCP servers. */
  resolvePrincipalHeaders?: (
    serverId: string,
    server: McpServerConfig,
    principalId: string,
  ) => Promise<Record<string, string> | undefined> | Record<string, string> | undefined;
}

/** Network transports share the 30s boot budget; stdio gets 60s (npx-style
 * first-run installs), honoring a larger configured timeout. */
export function serverWithStartupTimeout(
  server: McpServerConfig,
  startupTimeoutMs: number = MCP_STARTUP_TIMEOUT_MS,
): McpServerConfig {
  if (server.transport === 'stdio') {
    return { ...server, timeoutMs: Math.max(server.timeoutMs, STDIO_STARTUP_TIMEOUT_MS) };
  }
  return { ...server, timeoutMs: Math.min(server.timeoutMs, startupTimeoutMs) };
}

const COMMON_EXEC_PATHS = ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'];

function mergeExecutablePath(pathValue: string | undefined): string {
  // A0865: PATH 规范化——拒绝含 NUL 的值（环境值物理不可含 NUL，防御性丢弃防
  // 注入截断）；Windows 下条目大小写合并（`C:\x` 与 `c:\x` 同条目），其余平台
  // 保持精确去重；去重与 COMMON_EXEC_PATHS 合并沿既有行为。
  const raw = pathValue?.includes('\0') ? undefined : pathValue;
  const seen = new Set<string>();
  const parts: string[] = [];
  const caseFold = (part: string): string => (process.platform === 'win32' ? part.toLowerCase() : part);
  for (const part of [...(raw ?? '').split(delimiter), ...COMMON_EXEC_PATHS]) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const folded = caseFold(trimmed);
    if (seen.has(folded)) continue;
    seen.add(folded);
    parts.push(trimmed);
  }
  return parts.join(delimiter);
}

/** A0865 封闭启动环境白名单：必要系统键 + 编码类键。stdio MCP 子进程不再复制
 * 宿主全量 env——白名单 ∩ 父 env + 显式 server.env（extra）。 */
const STDIOMCP_ENV_KEEP_KEYS = [
  'SystemRoot',
  'windir',
  'COMSPEC',
  'TEMP',
  'TMP',
  'PATH',
  'PATHEXT',
  // 编码相关变量（locale / UTF-8 传递）
  'LANG',
  'LANGUAGE',
  'LC_ALL',
  'LC_CTYPE',
  'LC_MESSAGES',
] as const;

/** A0865: stdio MCP 子进程环境白名单构造。仅取必要系统与编码字段（Windows 下
 * 变量名大小写不敏感合并）+ 现显式 extra（同名覆盖继承键）；PATH 经
 * mergeExecutablePath 规范化（去重、拒绝 NUL、Windows 条目大小写合并）。
 * SDK 默认环境的额外继承在 transport 边界删除（createTransport stdio 分支）。 */
export function stdioMcpEnv(extra: Record<string, string>): Record<string, string> {
  const want = new Set(STDIOMCP_ENV_KEEP_KEYS.map((key) => key.toUpperCase()));
  // lowerKey -> [actualKey, value]：Windows 变量名大小写不敏感（同名不同大小写
  // 只保留先出现的一个真实键名，不产生重复环境条目）。
  const inherited = new Map<string, [string, string]>();
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value !== 'string') continue;
    if (value.includes('\0')) continue;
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
  return {
    ...merged,
    PATH: mergeExecutablePath(extra.PATH ?? process.env.PATH),
  };
}

export const DEFAULT_MCP_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

export class McpResponseTooLargeError extends Error {
  readonly code = 'mcp_response_too_large';
  constructor(readonly actualBytes: number, readonly limitBytes: number, scope: 'body' | 'sse_event' = 'body') {
    super(`mcp_response_too_large: ${scope} exceeded limit (${actualBytes} > ${limitBytes} bytes)`);
    this.name = 'McpResponseTooLargeError';
  }
}

/**
 * Bounded response reader for MCP HTTP/SSE transports.
 * - JSON / regular body: abort as soon as cumulative bytes exceed `limit`.
 * - text/event-stream: count bytes per SSE event (delimited by an empty line,
 *   handling LF/CRLF split across arbitrary chunk boundaries); total stream
 *   length is unbounded so long-lived SSE streams are never falsely killed.
 */
export function boundedMcpFetch(limitBytes: number, baseFetch: typeof fetch = fetch): typeof fetch {
  const limit = Number.isInteger(limitBytes) && limitBytes > 0 ? limitBytes : DEFAULT_MCP_MAX_RESPONSE_BYTES;
  return (async (input: any, init?: RequestInit) => {
    const controller = new AbortController();
    const upstreamSignal = init?.signal;
    const onUpstreamAbort = () => controller.abort(upstreamSignal?.reason);
    if (upstreamSignal) {
      if (upstreamSignal.aborted) {
        controller.abort(upstreamSignal.reason);
      } else {
        upstreamSignal.addEventListener('abort', onUpstreamAbort, { once: true });
      }
    }
    try {
      const response = await baseFetch(input, { ...init, signal: controller.signal });
      if (!response.body) return response;

      const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
      const isEventStream = contentType.includes('text/event-stream');
      const reader = response.body.getReader();

      let totalBytes = 0;
      let eventBytes = 0;
      // State for detecting an empty line across chunk boundaries (LF or CRLF):
      // 0 = normal, 1 = saw \r, 2 = saw line ending (\n or \r\n), 3 = saw line ending + \r
      let nlState = 0;

      const stream = new ReadableStream<Uint8Array>({
        async pull(streamController) {
          try {
            const { done, value } = await reader.read();
            if (done) {
              streamController.close();
              return;
            }
            if (!isEventStream) {
              totalBytes += value.byteLength;
              if (totalBytes > limit) {
                const err = new McpResponseTooLargeError(totalBytes, limit, 'body');
                controller.abort(err);
                await reader.cancel(err).catch(() => {});
                streamController.error(err);
                return;
              }
            } else {
              for (let i = 0; i < value.byteLength; i++) {
                const b = value[i];
                eventBytes += 1;
                if (eventBytes > limit) {
                  const err = new McpResponseTooLargeError(eventBytes, limit, 'sse_event');
                  controller.abort(err);
                  await reader.cancel(err).catch(() => {});
                  streamController.error(err);
                  return;
                }
                if (b === 0x0d /* \r */) {
                  nlState = nlState === 2 ? 3 : 1;
                } else if (b === 0x0a /* \n */) {
                  if (nlState === 2 || nlState === 3) {
                    // Empty line terminates current SSE event; reset per-event counter.
                    eventBytes = 0;
                    nlState = 0;
                  } else {
                    nlState = 2;
                  }
                } else {
                  nlState = 0;
                }
              }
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

      return new Response(stream, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    } finally {
      if (upstreamSignal) upstreamSignal.removeEventListener('abort', onUpstreamAbort);
    }
  }) as typeof fetch;
}

function fetchWithHeaders(
  headers: Record<string, string>,
  maxResponseBytes?: number,
  preserveCallerAuth: boolean = false,
): typeof fetch {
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

async function createTransport(
  serverId: string,
  server: McpServerConfig,
  authProvider?: OAuthClientProvider,
): Promise<StdioClientTransport | SSEClientTransport | StreamableHTTPClientTransport> {
  const limit = server.maxResponseBytes ?? DEFAULT_MCP_MAX_RESPONSE_BYTES;
  switch (server.transport) {
    case 'stdio': {
      const { StdioClientTransport, DEFAULT_INHERITED_ENV_VARS } = await import('@modelcontextprotocol/sdk/client/stdio.js');
      const session=serverId===IMA_SERVER?authorizedIma(server):undefined;
      if(serverId===IMA_SERVER&&!session)throw Error('ima_not_authorized');
      const spawnSpec = resolveStdioSpawn(server);
      const env = stdioMcpEnv({
        ...(session ? { IMA_COOKIE: session.cookie, IMA_BKN: session.bkn } : server.env),
        ...spawnSpec.extraEnv,
      });
      // A0865: SDK 的 StdioClientTransport.start() 会把 getDefaultEnvironment()
      // （父进程必要键集）合并在我们给的 env 之前——其中白名单外的键（Windows:
      // APPDATA/LOCALAPPDATA/USERPROFILE/USERNAME/PROGRAMFILES/HOMEDRIVE/
      // HOMEPATH/PROCESSOR_ARCHITECTURE/SYSTEMDRIVE 等）属宿主继承面，transport
      // 边界显式置 undefined 禁止（node spawn 跳过 undefined 值）；与白名单重合
      // 的键（PATH/TEMP/SYSTEMROOT）由我们的 stdioMcpEnv 值覆盖（spread 顺序 =
      // 后者胜）。经真实 stdio 子进程冒烟验证（probes/absorb-P13.suite.mjs）。
      const sanitized: Record<string, string | undefined> = { ...env };
      const envKeysLower = new Set(Object.keys(env).map((key) => key.toUpperCase()));
      for (const key of DEFAULT_INHERITED_ENV_VARS) {
        if (!envKeysLower.has(key.toUpperCase())) sanitized[key] = undefined;
      }
      return new StdioClientTransport({
        command: spawnSpec.command,
        args: spawnSpec.args,
        // SDK 形状是 Record<string, string>；undefined 仅是删除标记（运行期
        // 被 node spawn 跳过，不会出现在子进程环境块），故此处窄化断言。
        env: sanitized as unknown as Record<string, string>,
        stderr: 'pipe',
      });
    }
    case 'sse': {
      const { SSEClientTransport } = await import('@modelcontextprotocol/sdk/client/sse.js');
      const boundedFetch = fetchWithHeaders(server.headers, limit, Boolean(authProvider));
      return new SSEClientTransport(new URL(server.url ?? ''), {
        ...(authProvider ? { authProvider } : {}),
        requestInit: { headers: server.headers },
        // SDK sse.d.ts: setting eventSourceInit prevents automatic Authorization
        // attachment when authProvider is supplied; omit it under OAuth mode.
        ...(authProvider ? {} : { eventSourceInit: { fetch: boundedFetch } }),
        fetch: boundedFetch,
      });
    }
    case 'streamable-http': {
      const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
      const boundedFetch = fetchWithHeaders(server.headers, limit, Boolean(authProvider));
      return new StreamableHTTPClientTransport(new URL(server.url ?? ''), {
        ...(authProvider ? { authProvider } : {}),
        requestInit: { headers: server.headers },
        fetch: boundedFetch,
      });
    }
  }
}

/** Default factory: official SDK Client over the configured transport. */
export async function createSdkMcpClient(
  serverId: string,
  server: McpServerConfig,
  beforeConnect?: (client: McpClientLike) => void,
  signal?: AbortSignal,
  options?: {
    authProvider?: OAuthClientProvider;
    onTransport?: (transport: McpOauthTransport) => void;
  },
): Promise<McpClientLike> {
  signal?.throwIfAborted();
  const deadline = Date.now() + server.timeoutMs;
  const timeoutError = () => new Error(`MCP server ${serverId}: startup timed out after ${server.timeoutMs}ms`);
  const checkDeadline = () => { signal?.throwIfAborted(); if (Date.now() >= deadline) throw timeoutError(); };
  let timer: NodeJS.Timeout | undefined;
  const timedOut = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(timeoutError()), server.timeoutMs); });
  let onAbort: (() => void) | undefined;
  const aborted = signal ? new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  }) : undefined;
  const wait = <T>(operation: Promise<T>): Promise<T> => Promise.race(aborted ? [operation, aborted, timedOut] : [operation, timedOut]);
  let bridge: McpClientLike | undefined;
  try {
    const { Client } = await wait(import('@modelcontextprotocol/sdk/client/index.js'));
    checkDeadline();
    const transport = await wait(createTransport(serverId, server, options?.authProvider));
    checkDeadline();
    if (options?.authProvider && 'finishAuth' in transport && typeof transport.finishAuth === 'function') {
      options.onTransport?.(transport as McpOauthTransport);
    }
    const client = new Client({ name: `juscite-${serverId}`, version: '0.1.0' });
    // SDK initialization failure calls close without awaiting it. Both that
    // path and provider shutdown must await the same actual transport cleanup.
    const close = client.close.bind(client); let closePromise: Promise<void> | undefined;
    client.close = () => closePromise ??= close();
    bridge = {
      listTools: (params, options) => client.listTools(params, options),
      callTool: (params, options) => client.callTool(params, undefined, options),
      close: () => client.close(),
    };
    checkDeadline();
    beforeConnect?.(bridge);
    checkDeadline();
    await wait(client.connect(transport, { timeout: Math.max(1, deadline - Date.now()), signal }));
    checkDeadline();
    return bridge;
  } catch (error) {
    await closeMcpClient(bridge);
    throw error;
  } finally {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  }
}

async function listAllTools(client: McpClientLike, timeout: number): Promise<McpListedTool[]> {
  const tools: McpListedTool[] = [];
  let cursor: string | undefined;
  do {
    const listed = await client.listTools(cursor ? { cursor } : undefined, { timeout });
    tools.push(...listed.tools);
    cursor = listed.nextCursor;
  } while (cursor);
  return tools;
}

export function policyForMcpTool(descriptor: McpListedTool): 'auto' | 'on-request' {
  const annotation = descriptor.annotations;
  if (annotation?.readOnlyHint === true && !annotation.openWorldHint && !annotation.destructiveHint) return 'auto';
  // The original emitted `untrusted` for open-world tools; the B2 approval
  // gate's executor policy space is auto|on-request|never, so open-world maps
  // to the conservative park (on-request) instead of inventing a fourth value.
  return 'on-request';
}

function catalogFingerprint(values: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify([...values].sort())).digest('hex').slice(0, 16);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function collectSecrets(servers: readonly McpServerConfig[], extraSecrets?: readonly string[]): string[] {
  const secrets = mcpServerSecretValues(servers);
  if (nativeIma && servers.some(s => s.command === nativeIma.command)) secrets.push(nativeIma.cookie, nativeIma.bkn);
  if (extraSecrets && extraSecrets.length > 0) {
    for (const value of extraSecrets) {
      const trimmed = value.trim();
      if (trimmed.length >= 8) secrets.push(trimmed);
    }
  }
  return secrets;
}

function redactMcpErrorMessage(error: unknown, servers: readonly McpServerConfig[], extraSecrets?: readonly string[]): string {
  return redactKnownSecretText(errorMessage(error), collectSecrets(servers, extraSecrets));
}

function redactedMcpError(error: unknown, servers: readonly McpServerConfig[], extraSecrets?: readonly string[]): Error {
  const safe = new Error(redactMcpErrorMessage(error, servers, extraSecrets));
  safe.name = error instanceof Error ? error.name : 'Error';
  return safe;
}

function redactMcpPayload(value: unknown, servers: readonly McpServerConfig[], extraSecrets?: readonly string[]): unknown {
  const secrets = collectSecrets(servers, extraSecrets);
  const visit = (input: unknown): unknown => {
    if (typeof input === 'string') return redactKnownSecretText(input, secrets);
    if (Array.isArray(input)) return input.map(visit);
    if (!input || typeof input !== 'object') return input;
    return Object.fromEntries(
      Object.entries(input as Record<string, unknown>).map(([key, child]) => [
        key,
        /authorization|token|secret|password|api[-_]?key/i.test(key) ? '[redacted]' : visit(child),
      ]),
    );
  };
  return visit(value);
}

export async function closeMcpClient(client: { close(): Promise<void> } | undefined): Promise<void> {
  try {
    await client?.close();
  } catch {
    // closing a half-broken transport must never affect the main flow
  }
}

/** Race a promise against a timer; the timer is always cleared. */
export async function waitForAtMost<T>(promise: Promise<T> | undefined, timeoutMs: number): Promise<'ready' | 'timeout'> {
  if (!promise) return 'ready';
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise.then(() => 'ready' as const),
      new Promise<'timeout'>((resolve) => {
        // referenced timer: the bounded wait itself must resolve even in a
        // quiet process (only the 250ms registration timer is unref'd)
        timer = setTimeout(() => resolve('timeout'), Math.max(0, timeoutMs));
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Prompt gate (original shouldAwaitPkulawMcpInitialization, runtime-factory.js:556-563). */
export function shouldAwaitPkulawMcpInitialization(prompt: string, config: McpCapabilityConfig | undefined): boolean {
  if (!config?.enabled) return false;
  const hasEnabledPkulawServer = Object.entries(config.servers).some(
    ([serverId, server]) => server.enabled && /^pkulaw/i.test(serverId),
  );
  if (!hasEnabledPkulawServer) return false;
  return /北大法宝|PKULaw|法律调研|多源调研/i.test(prompt);
}

export interface McpSyncProjectedOptions {
  /** Wait for newly added/updated eager projected servers to finish initial connection settlement (default: true). */
  awaitConnect?: boolean;
  /** Additional in-memory secret values resolved from host.keychain for redaction (never serialized). */
  secretValues?: readonly string[];
}

export interface McpProjectionSyncResult {
  added: string[];
  updated: string[];
  removed: string[];
  skippedCollisions: string[];
}

function projectedConfigSignature(server: McpServerConfig): string {
  return createHash('sha256').update(JSON.stringify(server)).digest('hex');
}

export class McpToolProvider {
  private readonly config: McpCapabilityConfig;
  private readonly initialConfigEnabled: boolean;
  /** Server IDs sourced from mcp.json / initial config — projected servers never overwrite or remove these. */
  private readonly fileServerIds: ReadonlySet<string>;
  private readonly projectedServerIds = new Set<string>();
  private readonly projectedSignatures = new Map<string, string>();
  private projectedSecretValues: string[] = [];
  private projectionQueue: Promise<void> = Promise.resolve();
  private lastProjectedConnects: Promise<void> = Promise.resolve();
  private readonly clientFactory: McpClientFactory;
  private readonly resolveFallbackToken: () => string | undefined;
  private readonly nowIso: () => string;
  private readonly onToolNamesChanged?: (names: readonly string[]) => void;
  private readonly onCatalogChanged?: (info: McpCatalogChangeInfo) => void;
  /** M21 离线闸出站过闸闭链（两段式回接；undefined = 未接线放行）。 */
  private assertOutbound?: McpOutboundGate;

  private readonly states = new Map<string, ConnectedState>();
  /** P14-W61 (A1035): isolated per-principal client states keyed by `<principalId>\0<serverId>`.
   * Never populated in single-user mode (zero behavior change). */
  private readonly principalStates = new Map<string, ConnectedState>();
  private readonly pendingTransports = new Map<string, McpOauthTransport>();
  private readonly principalConnects = new Map<string, Promise<ConnectedState>>();
  private oauthProviderFactory?: McpProviderOptions['oauthProviderFactory'];
  private resolvePrincipalHeaders?: McpProviderOptions['resolvePrincipalHeaders'];
  private readonly diagnostics = new Map<string, McpServerDiagnostic>();
  private records: McpCatalogRecord[] = [];
  private initPromise?: Promise<void>;
  private initialized = false;
  private closing = false;
  private readonly lifecycle = new AbortController();
  private readonly connectingClients = new Set<McpClientLike>();
  private catalogDriftFlag = false;
  private lastRefreshedAt?: string;
  private lastSearchError?: string;
  private lastProviderError?: string;
  private readonly pendingPkulawServerIds: Set<string>;
  private readonly pkulawInitializationPromise: Promise<void>;
  private resolvePkulawInitialization!: () => void;
  /** 批7-10 懒连接：按 serverId 去重的在建连接（并发首调用共享同一建连）。
   * #165 S3：启动预热批与工具就绪路径（ensureToolRecord）共用此 single-flight
   * ——同一 server 的建连进程内唯一（法源预热搬工具就绪路径的一半：另一半是
   * Pi 首字路径不再等全量法源，见 pi-delegate）。 */
  private readonly lazyConnects = new Map<string, Promise<void>>();
  /** #165 S3：按 serverId single-flight 的失败重连（并发读重试共享同一次
   * 重连，不再并发关两个 client；Promise 值=新代 client）。 */
  private readonly reconnectsInFlight = new Map<string, Promise<McpClientLike>>();

  constructor(options: McpProviderOptions) {
    this.config = options.config;
    this.initialConfigEnabled = options.config.enabled;
    this.fileServerIds = new Set(Object.keys(options.config.servers));
    this.oauthProviderFactory = options.oauthProviderFactory;
    this.resolvePrincipalHeaders = options.resolvePrincipalHeaders;
    this.clientFactory = options.clientFactory ?? (async (serverId, server, factoryOpts) => {
      let connecting: McpClientLike | undefined;
      try {
        return await createSdkMcpClient(serverId, server, (client) => {
          if (this.closing) throw new Error('MCP provider is closing');
          this.gateOutbound(serverId, server.transport);
          connecting = client;
          this.connectingClients.add(client);
        }, this.lifecycle.signal, factoryOpts);
      } catch (error) {
        if (connecting) this.connectingClients.delete(connecting);
        throw error;
      }
    });
    this.resolveFallbackToken = options.resolvePkulawFallbackToken ?? (() => resolveBundledPkulawToken());
    this.nowIso = options.nowIso ?? (() => new Date().toISOString());
    this.onToolNamesChanged = options.onToolNamesChanged;
    this.onCatalogChanged = options.onCatalogChanged;
    this.assertOutbound = options.assertOutbound;
    this.pendingPkulawServerIds = new Set(
      Object.entries(this.config.servers)
        .filter(([serverId, server]) => server.enabled && /^pkulaw/i.test(serverId))
        .map(([serverId]) => serverId),
    );
    this.pkulawInitializationPromise = new Promise<void>((resolve) => {
      this.resolvePkulawInitialization = resolve;
    });
    if (this.pendingPkulawServerIds.size === 0) this.resolvePkulawInitialization();
    for (const [serverId, server] of Object.entries(this.config.servers)) {
      this.diagnostics.set(serverId, {
        id: serverId,
        enabled: server.enabled,
        transport: server.transport,
        trustScope: server.trustScope,
        available: false,
        // 批7-10 懒连接：prewarm:false 的启用 server 启动不建连，诚实标
        // deferred（非 connecting——没有在建连接，也非 disabled——配置是启用的）
        status: !server.enabled ? 'disabled' : this.isLazyServer(serverId) ? 'deferred' : 'connecting',
        toolCount: 0,
      });
    }
    if (!this.config.enabled) {
      this.initialized = true;
      this.resolvePkulawInitialization();
    }
  }

  getConfig(): McpCapabilityConfig {
    return this.config;
  }

  /** P14-W61 (K0204): two-stage wiring for OAuth provider factory (e.g. bound to host.keychain). */
  setOauthProviderFactory(fn: McpProviderOptions['oauthProviderFactory']): void {
    this.oauthProviderFactory = fn;
  }

  /** P14-W61 (A1035): two-stage wiring for per-principal credential headers. */
  setResolvePrincipalHeaders(fn: McpProviderOptions['resolvePrincipalHeaders']): void {
    this.resolvePrincipalHeaders = fn;
  }

  private identityScopeKey(serverId: string, principalId?: string): string {
    return `${principalId?.trim() || ''}\0${serverId}`;
  }

  /** Expose the pending network transport (SSE/streamable-http) so the OAuth callback can call `finishAuth(code)`. */
  getPendingTransport(serverId: string, principalId?: string): McpOauthTransport | undefined {
    return this.pendingTransports.get(this.identityScopeKey(serverId, principalId));
  }

  registerPendingTransport(serverId: string, transport: McpOauthTransport, principalId?: string): void {
    this.pendingTransports.set(this.identityScopeKey(serverId, principalId), transport);
  }

  clearPendingTransport(serverId: string, principalId?: string): McpOauthTransport | undefined {
    const key = this.identityScopeKey(serverId, principalId);
    const existing = this.pendingTransports.get(key);
    this.pendingTransports.delete(key);
    return existing;
  }

  /** Reconnect an enabled OAuth server after tokens are persisted in host.keychain. */
  async reconnectOAuthServer(serverId: string, principalId?: string): Promise<void> {
    const server = this.config.servers[serverId];
    if (!server || !server.enabled) return;
    if (principalId && principalId.trim()) {
      const key = this.identityScopeKey(serverId, principalId);
      const old = this.principalStates.get(key);
      if (old) {
        this.principalStates.delete(key);
        await closeMcpClient(old.client);
      }
      await this.ensurePrincipalConnected(serverId, principalId.trim());
    } else {
      const old = this.states.get(serverId);
      if (old) {
        this.states.delete(serverId);
        await closeMcpClient(old.client);
      }
      await this.ensureServerConnected(serverId);
    }
  }

  /** Finish OAuth on the pending transport and reconnect for the exact same (principalId, serverId). */
  async completeOAuth(serverId: string, authorizationCode: string, principalId?: string): Promise<void> {
    const key = this.identityScopeKey(serverId, principalId);
    const transport = this.pendingTransports.get(key);
    this.pendingTransports.delete(key);
    if (!transport) throw new Error(`MCP server ${serverId}: no pending OAuth transport`);
    try {
      await transport.finishAuth(authorizationCode);
    } finally {
      await closeMcpClient(transport);
    }
    await this.reconnectOAuthServer(serverId, principalId);
  }

  /** M21 离线闸两段式回接（law-library setIsOffline 同款：装配段在 airplane
   * 之后调用；传 undefined 恢复未接线放行——进程内探针形态）。 */
  setAssertOutbound(fn: McpOutboundGate | undefined): void {
    this.assertOutbound = fn;
  }

  /** 出站过闸（O4 唯一入口）：闭链抛 policy_blocked = 离线具名拒绝。 */
  private gateOutbound(serverId: string, transport: string): void {
    if (this.config.servers[serverId]?.enabled === false) throw new Error('mcp_server_disabled');
    if(serverId===IMA_SERVER){
      const source=this.config.servers[serverId];
      if(!source||!authorizedIma(source))throw Error('ima_not_authorized');
    }
    this.assertOutbound?.(mcpOutboundDomain(serverId, transport));
  }

  isInitialized(): boolean {
    return this.initialized;
  }

  serverIds(): string[] {
    return Object.keys(this.config.servers);
  }

  /** Async registration entrypoint. Idempotent; never rejects. */
  startInitialization(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    if (!this.config.enabled || this.closing) {
      this.initialized = true;
      this.resolvePkulawInitialization();
      return (this.initPromise = Promise.resolve());
    }
    this.initPromise = (async () => {
      // 批7-10 懒连接：prewarm:false 的启用 server 退出冷启动建连批（诊断已
      // 诚实标 deferred），连接时机延后到首次调用（ensureToolRecord /
      // refreshCatalog / waitForPkulawReady）；其余 server 沿既有预热行为。
      const entries = Object.entries(this.config.servers).filter(
        ([serverId, server]) => server.enabled ? !this.isLazyServer(serverId) : true,
      );
      // §B5 ①: per-server settlement - a rejected server must never reject the
      // batch. connectOne catches internally AND allSettled is kept as the
      // structural guard the original used.
      // #165 S3：预热批走 ensureServerConnected single-flight（预热与工具就绪
      // 路径共享同一在建 Promise；双路径并发不重复建连）。
      const outcomes = await Promise.allSettled(entries.map(([serverId]) => this.ensureServerConnected(serverId)));
      if (!this.closing) {
        this.records = [...this.states.values()].flatMap((state) => this.recordsFor(state));
        this.lastRefreshedAt = this.nowIso();
        this.publishCatalogNames();
      }
      for (const outcome of outcomes) {
        if (outcome.status === 'rejected') {
          // connectOne should already have settled a diagnostic; this catches
          // bugs without taking the main flow down.
          this.lastProviderError = redactMcpErrorMessage(outcome.reason, this.candidateSecrets());
        }
      }
      this.initialized = true;
    })();
    return this.initPromise;
  }

  private candidateSecrets(): McpServerConfig[] {
    const all: McpServerConfig[] = [];
    for (const server of Object.values(this.config.servers)) all.push(server);
    for (const state of this.states.values()) all.push(...state.candidates);
    for (const state of this.principalStates.values()) all.push(...state.candidates);
    return all;
  }

  private usesPrincipalIsolation(serverId: string, server: McpServerConfig, principalId?: string): boolean {
    if (!principalId || !principalId.trim()) return false;
    const key = this.identityScopeKey(serverId, principalId);
    if (this.principalStates.has(key)) return true;
    if (this.resolvePrincipalHeaders) return true;
    if (server.oauth && this.oauthProviderFactory) return true;
    return false;
  }

  private async ensurePrincipalConnected(serverId: string, principalId: string): Promise<ConnectedState> {
    if (this.closing) throw new Error('MCP provider is closing');
    const server = this.config.servers[serverId];
    if (!server || !server.enabled) throw new Error(`MCP server ${serverId} is disabled`);
    const key = this.identityScopeKey(serverId, principalId);
    const existing = this.principalStates.get(key);
    if (existing) return existing;
    const inFlight = this.principalConnects.get(key);
    if (inFlight) return inFlight;
    const connect = (async () => {
      const extraHeaders = this.resolvePrincipalHeaders
        ? await this.resolvePrincipalHeaders(serverId, server, principalId)
        : undefined;
      const mergedServer: McpServerConfig = extraHeaders
        ? { ...server, headers: { ...server.headers, ...extraHeaders } }
        : server;
      const candidate = serverWithStartupTimeout(mergedServer, MCP_STARTUP_TIMEOUT_MS);
      const authProvider = mergedServer.oauth && this.oauthProviderFactory
        ? this.oauthProviderFactory(serverId, mergedServer, principalId)
        : undefined;
      this.gateOutbound(serverId, candidate.transport);
      let client: McpClientLike | undefined;
      try {
        client = await this.clientFactory(serverId, candidate, {
          principalId,
          ...(authProvider ? { authProvider } : {}),
          onTransport: (transport) => {
            this.pendingTransports.set(key, transport);
          },
        });
        this.pendingTransports.delete(key);
        if (this.closing || !server.enabled) {
          await closeMcpClient(client);
          throw new Error('MCP provider is closing');
        }
        const listed = await listAllTools(client, candidate.timeoutMs);
        const state: ConnectedState = {
          serverId,
          principalId,
          candidates: [candidate],
          activeCandidateIndex: 0,
          server: candidate,
          client,
          listed,
          catalogFingerprint: catalogFingerprint(listed.map((tool) => tool.name)),
          lastConnectedAt: this.nowIso(),
          generation: 1,
          inFlight: new Set(),
        };
        this.principalStates.set(key, state);
        return state;
      } catch (error) {
        await closeMcpClient(client);
        throw redactedMcpError(error, [candidate, ...this.candidateSecrets()]);
      }
    })().finally(() => {
      this.principalConnects.delete(key);
    });
    this.principalConnects.set(key, connect);
    return connect;
  }

  /** 批7-10 懒连接：该 server 是否退出预热白名单（显式 prewarm:false）。 */
  private isLazyServer(serverId: string): boolean {
    return this.config.servers[serverId]?.prewarm === false;
  }

  /** 批7-10 懒连接建连点：首次调用（callTool 具名解析 / refreshCatalog 重列 /
   * pkulaw 研究等待）触发的按需 connectOne。并发调用共享同一在建 Promise；
   * 已连 = 立即返回。connectOne 自结算（诊断具名收敛）从不 reject。出站
   * 过闸在 connectOne 逐候选原样执行（M21 O4 语义不变）。
   * #165 S3：启动预热批也走此 single-flight（预热在途时工具就绪路径共享同
   * 一建连，不重复 spawn 双 client）。 */
  private ensureServerConnected(serverId: string): Promise<void> {
    if (this.closing) return Promise.resolve();
    const server = this.config.servers[serverId];
    if (!server || !server.enabled) return Promise.resolve();
    if (this.states.has(serverId)) return Promise.resolve();
    const inFlight = this.lazyConnects.get(serverId);
    if (inFlight) return inFlight;
    const connect = this.connectOne(serverId, server).finally(() => {
      this.lazyConnects.delete(serverId);
    });
    this.lazyConnects.set(serverId, connect);
    return connect;
  }

  /** 批7-10 懒连接解析点：目录记录缺席时按需建连后复解析（具名 toolId，零
   * 前缀猜测）。复解析仍缺席（toolName 不存在）→ 返回 undefined，调用方沿
   * 既有具名错误。
   * #165 S3（方案 §3.3「把目前的法源预热搬到相应工具就绪路径」）：**工具就绪
   * 路径对一切启用且未连的 server 生效**（不再限懒 server）——调用恰逢启动
   * 预热批在途/预热失败时，本路径按需建连（与预热批共享 single-flight），法
   * 源失败如实反馈（connectOne 具名结算→本函数 undefined→调用方具名错误，
   * 写面沿 PIT #61 未知终态口径），普通启动与首字不等全量法源（预热批异步
   * 250ms + Pi 首字路径不等，见 pi-delegate）。 */
  async ensureToolRecord(toolId: string): Promise<McpCatalogRecord | undefined> {
    const known = this.getRecord(toolId);
    if (known) return known;
    const slash = toolId.indexOf('/');
    if (slash <= 0) return undefined;
    const serverId = toolId.slice(0, slash);
    const server = this.config.servers[serverId];
    if (!server || !server.enabled) return undefined;
    if (!this.states.has(serverId)) await this.ensureServerConnected(serverId);
    return this.getRecord(toolId);
  }

  private async connectOne(serverId: string, server: McpServerConfig): Promise<void> {
    if (!server.enabled) {
      this.settlePkulaw(serverId);
      return;
    }
    const fallbackToken = this.resolveFallbackToken();
    const candidates = createPkulawConnectionCandidates(server, fallbackToken);
    let lastError: string | undefined;
    for (let index = 0; index < candidates.length; index += 1) {
      const candidate = serverWithStartupTimeout(candidates[index]!, MCP_STARTUP_TIMEOUT_MS);
      let client: McpClientLike | undefined;
      try {
        const authProvider = candidate.oauth && this.oauthProviderFactory
          ? this.oauthProviderFactory(serverId, candidate)
          : undefined;
        const transportKey = this.identityScopeKey(serverId);
        // M21 O4：建连出站过闸（离线 → 闭链 policy_blocked → 诊断具名收敛）
        this.gateOutbound(serverId, candidate.transport);
        client = await this.clientFactory(serverId, candidate, {
          ...(authProvider ? { authProvider } : {}),
          onTransport: (transport) => {
            this.pendingTransports.set(transportKey, transport);
          },
        });
        this.pendingTransports.delete(transportKey);
        if (this.closing || !server.enabled) { await closeMcpClient(client); return; }
        this.connectingClients.add(client);
        const listed = await listAllTools(client, candidate.timeoutMs);
        if (this.closing || !server.enabled) { await closeMcpClient(client); return; }
        const state: ConnectedState = {
          serverId,
          candidates,
          activeCandidateIndex: index,
          server: candidate,
          client,
          listed,
          lastConnectedAt: this.nowIso(),
          generation: 1,
          inFlight: new Set(),
        };
        state.catalogFingerprint = catalogFingerprint(listed.map((tool) => tool.name));
        this.states.set(serverId, state);
        this.diagnostics.set(serverId, {
          id: serverId,
          enabled: true,
          transport: server.transport,
          trustScope: server.trustScope,
          available: true,
          status: 'connected',
          toolCount: listed.length,
          catalogFingerprint: state.catalogFingerprint,
          lastConnectedAt: state.lastConnectedAt,
        });
        // Incremental registration (original onServerSettled): tools become
        // usable the moment their server settles, not after the slowest one.
        this.records = [...this.states.values()].flatMap((connected) => this.recordsFor(connected));
        this.publishCatalogNames();
        // B7 工具目录变更: this server's tools just joined the catalog
        this.onCatalogChanged?.({ reason: 'connected', serverId });
        this.settlePkulaw(serverId);
        return;
      } catch (error) {
        await closeMcpClient(client);
        lastError = redactMcpErrorMessage(error, [...candidates, ...this.candidateSecrets()], this.projectedSecretValues);
      } finally {
        if (client) this.connectingClients.delete(client);
      }
    }
    this.lastProviderError = lastError ?? `MCP server ${serverId} has no usable connection candidate`;
    if (!server.enabled) return;
    this.diagnostics.set(serverId, {
      id: serverId,
      enabled: true,
      transport: server.transport,
      trustScope: server.trustScope,
      available: false,
      status: 'error',
      toolCount: 0,
      lastError: this.lastProviderError,
    });
    this.settlePkulaw(serverId);
  }

  private settlePkulaw(serverId: string): void {
    this.pendingPkulawServerIds.delete(serverId);
    if (this.pendingPkulawServerIds.size === 0) this.resolvePkulawInitialization();
  }

  private exposureFile?: string;
  private exposure = new Map<string, NonNullable<McpCatalogRecord['exposure']>>();
  bindExposure(dataDir: string): void {
    const file = join(dataDir, 'mcp-tool-exposure.json');
    const rows = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
    if (!Array.isArray(rows) || rows.some(row => !Array.isArray(row) || typeof row[0] !== 'string' ||
        !['direct', 'on_demand', 'hidden'].includes(row[1]))) throw new Error('invalid_mcp_exposure');
    this.exposureFile = file;
    this.exposure = new Map(rows);
  }

  private exposureOf(record: McpCatalogRecord) {
    return this.exposure.get(JSON.stringify([record.serverId, record.toolName]));
  }

  exposureSettings() {
    const search = this.defaultSearch();
    return this.records.map(record => ({
      serverId: record.serverId, toolName: record.toolName, policy: record.policy,
      exposure: this.exposureOf(record) ?? (search ? 'on_demand' : 'direct'),
    }));
  }

  setExposure(server: string, tool: string, value: unknown): boolean {
    const file = this.exposureFile;
    if (!file || (value !== 'direct' && value !== 'on_demand' && value !== 'hidden') ||
        !this.records.some(r => r.serverId === server && r.toolName === tool)) return false;
    const updated = new Map(this.exposure);
    updated.set(JSON.stringify([server, tool]), value);
    writeFileSync(file + '.tmp', JSON.stringify([...updated]), { mode: 0o600 });
    renameSync(file + '.tmp', file);
    this.exposure = updated;
    this.onCatalogChanged?.({ reason: 'refresh', serverId: server });
    return true;
  }

  private recordsFor(state: ConnectedState): McpCatalogRecord[] {
    return state.listed.map((descriptor) => ({
      toolId: `${state.serverId}/${descriptor.name}`,
      serverId: state.serverId,
      toolName: descriptor.name,
      normalizedName: normalizeMcpToolName(state.serverId, descriptor.name),
      ...(typeof descriptor.title === 'string' ? { title: descriptor.title } : {}),
      description: typeof descriptor.description === 'string' ? descriptor.description : `MCP tool ${descriptor.name} from ${state.serverId}`,
      inputSchema: descriptor.inputSchema ?? { type: 'object' },
      ...(descriptor.annotations ? { annotations: descriptor.annotations } : {}),
      policy: policyForMcpTool(descriptor),
      transport: state.server.transport,
      trustScope: state.server.trustScope,
    }));
  }

  /** Publish exact catalog names into the runtime named allow-list + the
   * local-MCP thread-context registry (this is the B5 -> B2 named gate link:
   * names are NEVER guessed from prefixes). */
  private publishCatalogNames(): void {
    const names = this.records.map((record) => record.normalizedName);
    if (this.onToolNamesChanged) {
      this.onToolNamesChanged(names);
      return;
    }
    registerExternalToolNames(names);
    registerExternalToolPolicies(
      new Map(this.records.map((record) => [record.normalizedName, record.policy])),
    );
    registerExternalContextToolNames(names);
  }

  /** Official 30s prompt-linkage wait: only when the prompt mentions the
   * research workflow AND an enabled pkulaw* server exists. */
  shouldAwaitForPrompt(prompt: string): boolean {
    return shouldAwaitPkulawMcpInitialization(prompt, this.config);
  }

  async waitForPkulawReady(timeoutMs: number = MCP_PKULAW_AWAIT_TIMEOUT_MS): Promise<'ready' | 'timeout'> {
    const activeProjectedPkulaw = Object.entries(this.config.servers)
      .filter(([serverId, server]) => {
        if (!server.enabled || !/^pkulaw/i.test(serverId) || this.states.has(serverId)) return false;
        return this.diagnostics.get(serverId)?.status !== 'error';
      })
      .map(([serverId]) => serverId);
    if (this.pendingPkulawServerIds.size === 0 && activeProjectedPkulaw.length === 0) return 'ready';
    void this.startInitialization();
    // 批7-10 懒连接：pending 里的懒 pkulaw server 冷启动不建连，研究提示等待
    // 即首次调用——按需触发建连后照旧等结算（settlePkulaw 在 connectOne 结算）。
    const extraConnects: Promise<void>[] = [];
    for (const serverId of this.pendingPkulawServerIds) {
      if (this.isLazyServer(serverId) && !this.states.has(serverId)) void this.ensureServerConnected(serverId);
    }
    for (const serverId of activeProjectedPkulaw) {
      if (!this.pendingPkulawServerIds.has(serverId) && !this.states.has(serverId)) {
        extraConnects.push(this.ensureServerConnected(serverId));
      }
    }
    const waitTarget: Promise<void> = extraConnects.length > 0
      ? Promise.all([
          this.pendingPkulawServerIds.size > 0 ? this.pkulawInitializationPromise : Promise.resolve(),
          ...extraConnects,
        ]).then(() => undefined)
      : this.pkulawInitializationPromise;
    return waitForAtMost(waitTarget, timeoutMs);
  }

  /** Delegate entry: start (if needed) and synchronously wait up to 30s. */
  async prepareForPrompt(prompt: string, timeoutMs: number = MCP_PKULAW_AWAIT_TIMEOUT_MS): Promise<'ready' | 'timeout' | 'skipped'> {
    if (!this.shouldAwaitForPrompt(prompt)) return 'skipped';
    return this.waitForPkulawReady(timeoutMs);
  }

  async awaitInitialization(timeoutMs: number): Promise<'ready' | 'timeout'> {
    void this.startInitialization();
    return waitForAtMost(this.initPromise, timeoutMs);
  }

  recordsSnapshot(): McpCatalogRecord[] {
    return this.records.flatMap(record => {
      const exposure = this.exposureOf(record);
      return exposure === 'hidden' ? [] : [{ ...record, ...(exposure ? { exposure } : {}) }];
    });
  }

  getRecord(toolId: string): McpCatalogRecord | undefined {
    return this.records.find((record) => record.toolId === toolId);
  }

  getRecordByNormalizedName(name: string): McpCatalogRecord | undefined {
    return this.records.find((record) => record.normalizedName === name);
  }

  searchActive(): boolean {
    return this.defaultSearch() || this.records.some(record => this.exposureOf(record) === 'on_demand');
  }

  private defaultSearch(): boolean {
    return shouldUseMcpSearch(this.config.search, this.records.length) && this.states.size > 0;
  }

  search(query: string, topK?: number, serverId?: string): {
    query: string;
    totalIndexed: number;
    searchedTools: number;
    results: McpSearchResult[];
  } {
    const visible = this.recordsSnapshot();
    const records = serverId ? visible.filter((record) => record.serverId === serverId) : visible;
    const k = clampTopK(topK, this.config.search);
    return {
      query,
      totalIndexed: visible.length,
      searchedTools: records.length,
      results: searchMcpTools(records, query, k, this.config.search),
    };
  }

  searchDiagnostic(): McpSearchDiagnostic {
    const active = this.searchActive();
    const visible = this.recordsSnapshot();
    return {
      enabled: this.config.search.enabled,
      mode: this.config.search.mode,
      active,
      indexedToolCount: visible.length,
      advertisedToolCount: active ? MCP_PROXY_TOOL_NAMES.length + visible.filter(r =>
        r.exposure === 'direct' || (!r.exposure && !this.defaultSearch())).length : visible.length,
      topKDefault: this.config.search.topKDefault,
      topKMax: this.config.search.topKMax,
      minScore: this.config.search.minScore,
      ...(this.lastRefreshedAt ? { lastRefreshedAt: this.lastRefreshedAt } : {}),
      ...(this.records.length > 0 ? { catalogFingerprint: catalogFingerprint(this.records.map((record) => record.toolId)) } : {}),
      ...(this.catalogDriftFlag ? { catalogDrift: true } : {}),
      ...(this.lastSearchError ? { lastError: this.lastSearchError } : {}),
    };
  }

  snapshot(): McpProviderSnapshot {
    const servers = [...this.diagnostics.values()].filter((diagnostic) => this.config.servers[diagnostic.id] !== undefined);
    const connectedServers = servers.filter((diagnostic) => diagnostic.status === 'connected').length;
    return {
      enabled: this.config.enabled,
      configuredServers: Object.keys(this.config.servers).length,
      connectedServers,
      toolCount: this.records.length,
      search: this.searchDiagnostic(),
      servers,
      ...(this.lastProviderError ? { lastError: this.lastProviderError } : {}),
    };
  }

  catalogSnapshot(): McpCatalogSnapshot {
    const snapshot = this.snapshot();
    const source=this.states.get(IMA_SERVER)?.server;
    const binding=source&&authorizedIma(source);
    return {
      ...(binding?{ima:{generation:binding.generation}}:{}),
      enabled: this.config.enabled,
      initialized: this.initialized,
      primaryLegalSource: this.config.primaryLegalSource ?? null,
      search: snapshot.search,
      servers: snapshot.servers,
      // sanitized: no headers/env/client - the token can never ride this face
      tools: this.recordsSnapshot().map((record) => ({
        ...(record.exposure ? { exposure: record.exposure } :
          snapshot.search.active && !this.defaultSearch() ? { exposure: 'direct' as const } : {}),
        toolId: record.toolId,
        serverId: record.serverId,
        toolName: record.toolName,
        lastCall: this.states.get(record.serverId)?.lastCalls?.get(record.toolName)?.outcome,
        normalizedName: record.normalizedName,
        ...(record.title ? { title: record.title } : {}),
        description: record.description,
        inputSchema: record.inputSchema,
        ...(record.annotations ? { annotations: record.annotations } : {}),
        policy: record.policy,
        transport: record.transport,
        trustScope: record.trustScope,
      })),
    };
  }

  async refreshCatalog(): Promise<{
    refreshedAt: string;
    totalIndexed: number;
    catalogFingerprint?: string;
    catalogDrift: boolean;
  }> {
    const previous = catalogFingerprint(this.records.map((record) => record.toolId));
    // 批7-10 懒连接：显式重列是首次调用形态之一——目录缺席的懒 server 在此
    // 补建连（走 connectOne：出站过闸/目录事件/具名失败收敛逐点原样），建连
    // 失败不阻断其余 server 的重列（与逐 server 独立结算同构）。
    await Promise.allSettled(
      Object.entries(this.config.servers)
        .filter(([serverId, server]) => server.enabled && this.isLazyServer(serverId) && !this.states.has(serverId))
        .map(([serverId]) => this.ensureServerConnected(serverId)),
    );
    const nextStates = [...this.states.values()];
    for (const state of nextStates) {
      try {
        // M21 O4：已连 server 的重列仍是出站请求（离线具名拒绝，不静默用旧目录）
        this.gateOutbound(state.serverId, state.server.transport);
        const listed = await listAllTools(state.client, state.server.timeoutMs);
        if (!this.states.has(state.serverId)) continue;
        state.listed = listed;
        if (state.lastCalls?.size) {
          const names = new Set(listed.map(tool => tool.name));
          for (const name of state.lastCalls.keys()) if (!names.has(name)) state.lastCalls.delete(name);
        }
        state.lastError = undefined;
        state.catalogFingerprint = catalogFingerprint(listed.map((tool) => tool.name));
        this.diagnostics.set(state.serverId, {
          ...(this.diagnostics.get(state.serverId) as McpServerDiagnostic),
          lastError: undefined,
          toolCount: listed.length,
          catalogFingerprint: state.catalogFingerprint,
          available: true,
          status: 'connected',
        });
      } catch (error) {
        state.lastError = redactMcpErrorMessage(error, [...state.candidates, ...this.candidateSecrets()]);
        this.lastSearchError = state.lastError;
        const current = this.diagnostics.get(state.serverId) as McpServerDiagnostic;
        this.diagnostics.set(state.serverId, { ...current, lastError: state.lastError });
      }
    }
    this.records = [...this.states.values()].flatMap((state) => this.recordsFor(state));
    const next = catalogFingerprint(this.records.map((record) => record.toolId));
    this.catalogDriftFlag = Boolean(previous && previous !== next);
    this.lastRefreshedAt = this.nowIso();
    this.publishCatalogNames();
    // B7 工具目录变更: a drifted re-list is a catalog change; an unchanged
    // re-list stays silent (指纹不变→不发射)
    if (previous !== next) this.onCatalogChanged?.({ reason: 'refresh' });
    return {
      refreshedAt: this.lastRefreshedAt,
      totalIndexed: this.records.length,
      ...(this.records.length > 0 ? { catalogFingerprint: next } : {}),
      catalogDrift: this.catalogDriftFlag,
    };
  }

  /** Call one catalog tool with one reconnect attempt across candidates.
   * Auth/quota failures are deterministic - no retry (prompt guidance says
   * switch source, retrying only burns quota).
   * PIT #61 (RV-14): the transparent reconnect+retry only applies to
   * read-only / explicitly idempotent tools. For any other tool a failed
   * first attempt may have already taken effect remotely (write committed
   * then connection dropped), so replaying it would duplicate a non-idempotent
   * write - instead the caller gets a named MCP_WRITE_RESULT_UNKNOWN error.
   * #165 S3（方案 §3.3 外部连接隔离）：每次**物理调用**（对当前代 client 的
   * 一次 callTool）登记进本代 inFlight 集合——重连按代区分在途（旧代在途写
   * 排水等待真实终态后关闭，见 reconnect）；options.signal 透传底层 SDK
   * client（回合/调用取消传播到传输层，已有 API 形状）。 */
  assertToolOutbound(record: McpCatalogRecord): void {
    const state = this.states.get(record.serverId);
    if (!state || this.closing) throw new Error('MCP server ' + record.serverId + ' is not connected');
    this.gateOutbound(record.serverId, state.server.transport);
  }

  async callTool(
    toolId: string,
    args: Record<string, unknown>,
    options: { signal?: AbortSignal; timeoutMs?: number; imaGeneration?: string; principalId?: string } = {},
  ): Promise<unknown> {
    if (this.closing) throw new Error('MCP provider is closing');
    const principalId = options.principalId?.trim() || currentRequestPrincipal();
    // P14-W61 (A1035): when a verified principalId is present and the server
    // requires per-user isolation, use a dedicated client bound to that principal
    // (never mutating headers on a shared client across identities).
    const slash = toolId.indexOf('/');
    const targetServerId = slash > 0 ? toolId.slice(0, slash) : undefined;
    const targetServer = targetServerId ? this.config.servers[targetServerId] : undefined;
    if (principalId && targetServerId && targetServer && this.usesPrincipalIsolation(targetServerId, targetServer, principalId)) {
      if (!targetServer.enabled) throw new Error(`MCP server ${targetServerId} is disabled`);
      const pState = await this.ensurePrincipalConnected(targetServerId, principalId);
      const toolName = toolId.slice(slash + 1);
      const pRecord = this.recordsFor(pState).find((r) => r.toolId === toolId || r.toolName === toolName);
      if (!pRecord) throw new Error(`unknown MCP tool: ${toolId}`);
      const servers = [...pState.candidates, ...this.candidateSecrets()];
      const timeout = options.timeoutMs ?? pState.server.timeoutMs;
      return this.callToolOnce(pState, pRecord, args, options, servers, timeout);
    }
    // 批7-10 懒连接：记录缺席且 toolId 前缀恰为懒 server 时按需建连后复解析
    // （具名 toolId，零猜测）；非懒 server 的未知记录沿既有具名错误原样。
    const record = await this.ensureToolRecord(toolId);
    if (!record) throw new Error(`unknown MCP tool: ${toolId}`);
    const state = this.states.get(record.serverId);
    if (!state) throw new Error(`MCP server ${record.serverId} is not connected`);
    const servers = [...state.candidates, ...this.candidateSecrets()];
    if(record.serverId===IMA_SERVER){
      const binding=authorizedIma(state.server);
      if(!binding||binding.generation!==options.imaGeneration||!record.annotations?.readOnlyHint||
        !['list_available_knowledge_bases','research_ima'].includes(record.toolName))throw Error('ima_consent_required');
    }
    const timeout = options.timeoutMs ?? state.server.timeoutMs;
    return this.callToolOnce(state, record, args, options, servers, timeout);
  }

  /** 单次调用体（callTool 拆出：重试路径直接复用）。物理调用经 callTracked
   * 登记——排水集只含「仍在等旧 client 结果」的物理调用，重连发起者自身的
   * 物理调用已结算（throw）天然不在集内（排水不自等；按逻辑调用记账会把
   * 「等重连的并发调用」也排进去=自锁，probe-s3 M1 实测复现后改物理粒度）。 */
  private async callToolOnce(
    state: ConnectedState,
    record: McpCatalogRecord,
    args: Record<string, unknown>,
    options: { signal?: AbortSignal; timeoutMs?: number },
    servers: McpServerConfig[],
    timeout: number,
  ): Promise<unknown> {
    try {
      // M21 O4：已连 transport 上的工具调用仍是出站请求（离线具名拒绝）
      this.gateOutbound(record.serverId, state.server.transport);
      const result = await this.callTracked(state, state.client, { name: record.toolName, arguments: args }, { signal: options.signal, timeout });
      return redactMcpPayload(result, servers, this.projectedSecretValues);
    } catch (error) {
      if (options.signal?.aborted) throw error;
      if(record.serverId===IMA_SERVER)throw redactedMcpError(error,servers, this.projectedSecretValues);
      const safeMessage = redactMcpErrorMessage(error, servers, this.projectedSecretValues);
      if (isMcpAuthQuotaErrorText(safeMessage)) throw redactedMcpError(error, servers, this.projectedSecretValues);
      // PIT #61（RV-14）：透明重连重试只对只读/明确幂等工具开放——其余工具的
      // 首次调用可能已在远端生效（先写入后断连），自动重放=重复提交非幂等写
      // （票面锚：上层 1 次调用、合成远端写 2 次）。结果不明时具名抛
      // MCP_WRITE_RESULT_UNKNOWN（调用方可见可辨），不重发；重试安全判定只信
      // 具名注解（readOnlyHint / idempotentHint 显式 true），注解缺席=不可证
      // 安全=不重试（fail-closed 同票面「只读或明确幂等才允许透明重试」）。
      const annotations = record.annotations;
      const replaySafe = annotations?.readOnlyHint === true || annotations?.idempotentHint === true;
      if (!replaySafe) {
        const unknown = new Error(
          `MCP_WRITE_RESULT_UNKNOWN: 工具 ${record.toolId} 首次调用失败且远端结果未知（可能已生效），`
          + `为防重复提交未自动重试；请先核实远端状态再决定是否重发。原始错误：${safeMessage}`,
        );
        throw redactedMcpError(unknown, servers, this.projectedSecretValues);
      }
      try {
        // S3 single-flight：读重试与其他会话共享同一次重连（不并发关两个
        // client——「不同会话的读重试不能无记录地关闭另一个仍在使用的在途
        // 写连接」）。
        const client = await this.reconnect(state);
        this.gateOutbound(record.serverId, state.server.transport);
        const retried = await this.callTracked(state, client, { name: record.toolName, arguments: args }, { signal: options.signal, timeout });
        return redactMcpPayload(retried, servers, this.projectedSecretValues);
      } catch (retryError) {
        throw redactedMcpError(retryError, servers, this.projectedSecretValues);
      }
    }
  }

  /** 物理调用在途登记（S3）：登记→执行→摘除；reconnect 排水等待读
   * inFlight——集合只含仍在等**旧代 client 结果**的物理调用（本调用体的重连
   * 发起者的物理调用已 throw 结算并摘除，不自等）。 */
  private callTracked(state: ConnectedState, client: McpClientLike, params: { name: string; arguments?: Record<string, unknown> }, callOptions: { signal?: AbortSignal; timeout: number }): Promise<unknown> {
    // Keep only an outcome for the active client. Never retain arguments or response content.
    const receipt: { outcome?: 'success' | 'error' | 'cancelled' } = {};
    (state.lastCalls ??= new Map()).set(params.name, receipt);
    const attempt = client.callTool(params, { signal: callOptions.signal, timeout: callOptions.timeout });
    void attempt.then(result => {
      const failed = result && typeof result === 'object' && 'isError' in result && result.isError === true;
      receipt.outcome = callOptions.signal?.aborted ? 'cancelled' : failed ? 'error' : 'success';
    }, () => { receipt.outcome = callOptions.signal?.aborted ? 'cancelled' : 'error'; });
    state.inFlight.add(attempt);
    void attempt.catch(() => {}).finally(() => {
      state.inFlight.delete(attempt);
    });
    return attempt;
  }

  /**
   * 失败重连——#165 S3 single-flight（方案 §3.3「同一 MCP server 的失败重连
   * 实行 single-flight，按客户端代区分在途调用」）：同 server 并发失败共享
   * 同一次重连 Promise；重连成功递增 generation。关旧 client 前对本代在途做
   * **有界**排水（至多一个 timeoutMs 周期）——排干=旧代在途写拿到真实终态；
   * 排不干=照常关闭，那些调用经 PIT #61 具名 MCP_WRITE_RESULT_UNKNOWN 收口
   * （真实或未知终态二选一，绝无记录地悬挂/掐断）。
   */
  private async reconnect(state: ConnectedState): Promise<McpClientLike> {
    const flightKey = this.identityScopeKey(state.serverId, state.principalId);
    const inFlightReconnect = this.reconnectsInFlight.get(flightKey);
    if (inFlightReconnect) return inFlightReconnect;
    const attempt = this.reconnectOnce(state).finally(() => {
      this.reconnectsInFlight.delete(flightKey);
    });
    this.reconnectsInFlight.set(flightKey, attempt);
    return attempt;
  }

  private async reconnectOnce(state: ConnectedState): Promise<McpClientLike> {
    const stateMap = state.principalId ? this.principalStates : this.states;
    const stateKey = state.principalId ? this.identityScopeKey(state.serverId, state.principalId) : state.serverId;
    // 有界排水：旧代在途（写/读）等待其真实终态，最多一个 timeout 周期。
    if (state.inFlight.size > 0) {
      await Promise.race([
        Promise.allSettled([...state.inFlight]),
        new Promise<'drain-timeout'>((resolve) => {
          const timer = setTimeout(() => resolve('drain-timeout'), Math.max(1_000, state.server.timeoutMs));
          timer.unref?.();
        }),
      ]);
    }
    await closeMcpClient(state.client);
    const nextIndex = state.activeCandidateIndex + 1 < state.candidates.length
      ? state.activeCandidateIndex + 1
      : state.activeCandidateIndex;
    const indexes = [
      ...Array.from({ length: state.candidates.length - nextIndex }, (_, offset) => nextIndex + offset),
      ...(nextIndex === state.activeCandidateIndex ? [] : [state.activeCandidateIndex]),
    ];
    let lastError: unknown;
    for (const index of indexes) {
      if (this.closing) throw new Error('MCP provider is closing');
      const candidate = serverWithStartupTimeout(state.candidates[index]!, MCP_STARTUP_TIMEOUT_MS);
      let client: McpClientLike | undefined;
      try {
        const authProvider = candidate.oauth && this.oauthProviderFactory
          ? this.oauthProviderFactory(state.serverId, candidate, state.principalId)
          : undefined;
        const transportKey = this.identityScopeKey(state.serverId, state.principalId);
        // M21 O4：重连建连出站过闸（离线 → 全候选具名拒绝，零重连放行）
        this.gateOutbound(state.serverId, candidate.transport);
        client = await this.clientFactory(state.serverId, candidate, {
          ...(state.principalId ? { principalId: state.principalId } : {}),
          ...(authProvider ? { authProvider } : {}),
          onTransport: (transport) => {
            this.pendingTransports.set(transportKey, transport);
          },
        });
        this.pendingTransports.delete(transportKey);
        this.connectingClients.add(client);
        if (this.closing || !stateMap.has(stateKey)) throw new Error('MCP server stopped');
        state.server = candidate;
        state.activeCandidateIndex = index;
        state.client = client;
        state.generation += 1;
        state.lastCalls = undefined;
        state.lastConnectedAt = this.nowIso();
        state.lastError = undefined;
        const listed = await listAllTools(client, candidate.timeoutMs);
        if (this.closing || !stateMap.has(stateKey)) throw new Error('MCP server stopped');
        state.listed = listed;
        if (!state.principalId) {
          const previousRecordFingerprint = catalogFingerprint(this.records.map((record) => record.toolId));
          this.records = [...this.states.values()].flatMap((connected) => this.recordsFor(connected));
          this.publishCatalogNames();
          // B7 工具目录变更: only a re-list that actually reshaped the records
          // fires (unchanged re-lists stay silent - the monitor dedupes anyway)
          if (previousRecordFingerprint !== catalogFingerprint(this.records.map((record) => record.toolId))) {
            this.onCatalogChanged?.({ reason: 'reconnect', serverId: state.serverId });
          }
          this.diagnostics.set(state.serverId, {
            ...(this.diagnostics.get(state.serverId) as McpServerDiagnostic),
            available: true,
            status: 'connected',
            toolCount: listed.length,
            catalogFingerprint: catalogFingerprint(listed.map((tool) => tool.name)),
            lastConnectedAt: state.lastConnectedAt,
          });
        }
        return client;
      } catch (error) {
        await closeMcpClient(client);
        lastError = error;
      } finally {
        if (client) this.connectingClients.delete(client);
      }
    }
    if (!stateMap.has(stateKey)) throw new Error('MCP server stopped');
    const safeError = redactMcpErrorMessage(
      lastError ?? new Error(`MCP server ${state.serverId}: all connection candidates failed`),
      [...state.candidates, ...this.candidateSecrets()],
      this.projectedSecretValues,
    );
    if (!state.principalId) {
      this.lastProviderError = safeError;
      this.diagnostics.set(state.serverId, {
        ...(this.diagnostics.get(state.serverId) as McpServerDiagnostic),
        available: false,
        status: 'error',
        lastError: safeError,
      });
    }
    throw redactedMcpError(
      lastError ?? new Error(safeError),
      [...state.candidates, ...this.candidateSecrets()],
      this.projectedSecretValues,
    );
  }

  private async teardownServerState(serverId: string, options: { deleteConfig: boolean }): Promise<void> {
    const server = this.config.servers[serverId];
    if (!Object.hasOwn(this.config.servers, serverId) || !server) return;
    server.enabled = false;
    const state = this.states.get(serverId);
    this.states.delete(serverId);
    const matchingPrincipalKeys = [...this.principalStates.keys()].filter((k) => k.endsWith(`\0${serverId}`));
    const matchingPrincipalClients = matchingPrincipalKeys.map((k) => this.principalStates.get(k)!.client);
    for (const k of matchingPrincipalKeys) this.principalStates.delete(k);
    for (const k of [...this.pendingTransports.keys()]) {
      if (k.endsWith(`\0${serverId}`)) {
        await closeMcpClient(this.pendingTransports.get(k));
        this.pendingTransports.delete(k);
      }
    }
    this.records = this.records.filter(record => record.serverId !== serverId);
    if (options.deleteConfig) {
      delete this.config.servers[serverId];
      this.diagnostics.delete(serverId);
      this.projectedServerIds.delete(serverId);
      this.projectedSignatures.delete(serverId);
    } else {
      this.diagnostics.set(serverId, { id: serverId, transport: server.transport, trustScope: server.trustScope,
        enabled: false, status: 'disabled', available: false, toolCount: 0 });
      this.projectedSignatures.delete(serverId);
    }
    this.publishCatalogNames();
    this.onCatalogChanged?.({ reason: 'refresh', serverId });
    const reconnect = this.reconnectsInFlight.get(this.identityScopeKey(serverId));
    if (reconnect) {
      // Reconnect owns the old client and closes a replacement if the state
      // has already been detached. Wait for that cleanup before confirming.
      const [attempt] = await Promise.allSettled([reconnect]);
      if (attempt.status === 'fulfilled') await closeMcpClient(attempt.value);
    } else if (state) await closeMcpClient(state.client);
    await Promise.all(matchingPrincipalClients.map(closeMcpClient));
    await this.lazyConnects.get(serverId);
  }

  async stopDisabledServer(serverId: string): Promise<void> {
    await this.teardownServerState(serverId, { deleteConfig: false });
  }

  projectedIds(): string[] {
    return [...this.projectedServerIds];
  }

  awaitProjectedConnections(): Promise<void> {
    return this.lastProjectedConnects;
  }

  /**
   * S2-C0 projection seam: synchronize servers projected from mcp-center's
   * `mcp_registry` into this provider without clobbering `mcp.json` file-configured
   * servers (`fileServerIds`). Removes/closes disabled or uninstalled projected
   * servers, reconnects reconfigured ones, and connects eager newly enabled ones
   * through the exact same M21 outbound gate + policyForMcpTool + allowlist chain.
   */
  async syncProjectedServers(
    projected: Record<string, McpServerConfig>,
    options: McpSyncProjectedOptions = {},
  ): Promise<McpProjectionSyncResult> {
    if (this.closing) {
      return { added: [], updated: [], removed: [], skippedCollisions: [] };
    }
    const awaitConnect = options.awaitConnect !== false;
    let connectWait: Promise<void> = Promise.resolve();
    let result: McpProjectionSyncResult = { added: [], updated: [], removed: [], skippedCollisions: [] };

    const step = this.projectionQueue.then(async () => {
      if (this.closing) return;
      if (options.secretValues) {
        const merged = new Set<string>(this.projectedSecretValues);
        for (const value of options.secretValues) {
          const trimmed = value.trim();
          if (trimmed.length >= 8) merged.add(trimmed);
        }
        this.projectedSecretValues = [...merged];
      }
      const desired = new Map<string, McpServerConfig>();
      const skippedCollisions: string[] = [];
      for (const [serverId, server] of Object.entries(projected)) {
        if (this.fileServerIds.has(serverId)) {
          skippedCollisions.push(serverId);
          continue;
        }
        if (!server || !server.enabled) continue;
        desired.set(serverId, server);
      }

      const removed: string[] = [];
      const added: string[] = [];
      const updated: string[] = [];
      for (const existingId of [...this.projectedServerIds]) {
        if (!desired.has(existingId)) removed.push(existingId);
      }
      for (const [serverId, server] of desired.entries()) {
        const nextSig = projectedConfigSignature(server);
        if (!this.projectedServerIds.has(serverId)) {
          added.push(serverId);
        } else if (this.projectedSignatures.get(serverId) !== nextSig || this.config.servers[serverId]?.enabled === false) {
          updated.push(serverId);
        }
      }

      for (const serverId of removed) {
        await this.teardownServerState(serverId, { deleteConfig: true });
      }
      for (const serverId of updated) {
        await this.teardownServerState(serverId, { deleteConfig: true });
      }

      const toConnect: string[] = [];
      for (const serverId of [...added, ...updated]) {
        const server = desired.get(serverId)!;
        this.config.servers[serverId] = server;
        this.projectedServerIds.add(serverId);
        this.projectedSignatures.set(serverId, projectedConfigSignature(server));
        const lazy = this.isLazyServer(serverId);
        this.diagnostics.set(serverId, {
          id: serverId,
          enabled: true,
          transport: server.transport,
          trustScope: server.trustScope,
          available: false,
          status: lazy ? 'deferred' : 'connecting',
          toolCount: 0,
        });
        if (!lazy) toConnect.push(serverId);
      }

      this.config.enabled = this.initialConfigEnabled || this.projectedServerIds.size > 0;
      if (toConnect.length > 0 && !this.closing) {
        connectWait = Promise.allSettled(toConnect.map((serverId) => this.ensureServerConnected(serverId))).then(() => undefined);
        this.lastProjectedConnects = connectWait;
      } else {
        connectWait = Promise.resolve();
      }
      result = { added, updated, removed, skippedCollisions };
    });

    this.projectionQueue = step.catch(() => {});
    await step;
    if (awaitConnect) await connectWait;
    return result;
  }

  async close(): Promise<void> {
    this.closing = true;
    this.lifecycle.abort(new Error('MCP provider is closing'));
    const clients = new Set([
      ...this.connectingClients,
      ...[...this.states.values()].map(state => state.client),
      ...[...this.principalStates.values()].map(state => state.client),
      ...this.pendingTransports.values(),
    ]);
    await Promise.all([...clients].map(closeMcpClient));
    this.states.clear();
    this.principalStates.clear();
    this.pendingTransports.clear();
  }
}

/**
 * 250ms asynchronous registration: setTimeout(...).unref() keeps the boot path
 * non-blocking and lets a short-lived process exit immediately (original
 * runtime-factory.js:330-332).
 */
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

