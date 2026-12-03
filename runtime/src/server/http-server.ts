/**
 * HTTP server: router + Bearer auth + P0 routes + SSE endpoint.
 * Contract: docs/spec-shim-runtime.md §1-§3 (facts from docs/archaeology/01).
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { Router, readJsonBody, readRawBody, projectApiError, type RouteMatch } from './router.js';
import { initSseResponse, writeSseEvent } from './sse.js';
import { EventBus } from './events.js';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { requestCredentials } from './request-context.js';
import { toContractThread, toContractTurn, type Store } from '../store/db.js';
import { RuntimeApiError, type RuntimeInfoResponse } from '../contract/types.js';
import { STATUS_OF_CODE } from '../contract/types.js';
import { clearGoal, clearTodos, compactThread, forkThread, getGoal, getTodos, resumeThread, setGoal, setTodos, type CompactionSummarizer } from './thread-ops.js';
import { GuiToolContext, mcpContextToolNameOf, ATTACHMENT_TOOL_NAMES, FIRST_PARTY_TOOL_NAMES, GUI_TOOL_NAMES, KNOWLEDGE_TOOL_NAMES, MEMORY_TOOL_NAMES } from './gui-tools.js';
import { LEGAL_TOOL_NAMES, OFFICECLI_TOOL_IDS, externalToolNames } from './tool-allowlist.js';
import { McpFaceMonitor, stubMcpFace } from './mcp-face.js';
import { MCP_PROXY_TOOL_NAMES } from '../mcp/tool-search.js';
import type { McpToolProvider } from '../mcp/provider.js';
import type { ApprovalGate } from './approval-gate.js';
import { askToolApproval } from './approval-gate.js';
import type { HostCallGate } from './host-call-gate.js';
import { mountHostCapabilitiesModule } from '../modules/host-capabilities.js';
import { AUDIT_MODULE_NAME, mountAuditLedgerModule } from '../modules/audit-ledger.js';
import { LAW_MODULE_NAME, mountLawLibraryModule } from '../modules/law-library.js';
// 日程待办域搬迁退役注记（2026-11-25，主-5 小木作搬迁·登记单规则 4）：M10
// juscite.tasks.board（C3 首批+批6，6 条路由）与 M09 juscite.schedule.board
// （C3 续批，6 条路由）两过渡件随搬迁退役——模块文件撤除，承接面=butler 包
// tasks 承接面（G2 exact 动词路由；tasks CRUD/AGENTS.md 同步/插件域审计账）
// 与 schedule-links 包 board 承接面（events/update/delete/remind/deadline；
// 存储零数据迁移=node:sqlite 直读直写既有模块库文件，路径不变）。runtime 残
// 余消费点（firstparty list_schedule/list_tasks、data-provider /schedule、
// cases detail tasks 域回环）重锚插件分派行；support 诊断 tasks 计数经
// cases-bridge-read 缝（node:sqlite 直读同路径库）。复建保障=git 历史。
import { ONBOARDING_MODULE_NAME, mountOnboardingChecklistModule } from '../modules/onboarding-checklist.js';
import { REDACTION_MODULE_NAME, mountRedactionAnonymizerModule } from '../modules/redaction-anonymizer.js';
import { PRIVACY_MODULE_NAME, mountPrivacyVaultModule } from '../modules/privacy-vault.js';
import { JC_MODULE_NAME, mountMcpJcModule } from '../modules/mcp-jc.js';
import { AIRPLANE_MODULE_NAME, mountAirplaneGateModule } from '../modules/airplane-gate.js';
import { CASES_MODULE_NAME, CLIENTS_MODULE_NAME, TASKS_MODULE_NAME, openCasesBridgeRead, type CasesBridgeRead } from './cases-bridge-read.js';


import { SUPPORT_MODULE_NAME, mountSupportDiagnosticsModule } from '../modules/support-diagnostics.js';
// 技能域搬迁退役注记（2026-11-25，主-5 小木作搬迁）：juscite.skills.custombin
// 模块与 /v1/skills* 四路 HTTP 面随过渡件退役——承接=skills DSH 插件
// /api/juscite-skills-catalog/*（G2 exact 动词路由；技能根/自定义箱磁盘路径
// 不变=零数据迁移；注入/目录/工具四件面=插件 EXACT-NAME 出线）。runtime 残余
// 消费点（capabilities.skills / runtime tools skills 块 / tool-catalog changed）
// 经 skills-bridge 插件投影重锚。复建保障=git 历史。
import { DOCUMENTS_MODULE_NAME, openDocumentsBridgeRead, type DocumentsBridgeRead } from './documents-bridge-read.js';
import { mountChatsBridgeModule } from '../modules/chats-bridge.js';
import { SETTINGS_MODULE_NAME, mountSettingsBookModule } from '../modules/settings-book.js';
import { MCP_CENTER_MODULE_NAME, mountMcpCenterModule } from '../modules/mcp-center.js';
import { mountDeadlineLawModule } from '../modules/deadline-law.js';
import { mountLegalCalcModule } from '../modules/legal-calc.js';
import { defaultPythonLauncher } from './python-subprocess.js';
import { toolUpdateFace, type ToolStreamUpdate } from './tool-stream.js';
import type { UserInputGate } from './user-input-gate.js';
import { askUserInput, parseUserInputResolveBody } from './user-input-gate.js';
import { OfficeFallbackRegistry } from './office-fallback.js';
import type { DelegationRuntime } from '../delegation/delegation-runtime.js';
import { delegationCapabilityFace } from '../delegation/delegation-runtime.js';
import { skillsCapabilityFace, skillsCatalogRecords, skillsCatalogRescan, skillsToolDiagnosticsFace } from './skills-bridge.js';
import { oneShotToolCatalogFace, TOOL_CATALOG_TRIGGERS, type ToolCatalogMonitor, type ToolCatalogTrigger } from './tool-catalog.js';
import {
  DataComplianceTaskService,
  complianceDownloadContentType,
  parseCreateTaskRequest,
} from './data-compliance.js';
import { estimateInputTokenCost } from './model-pricing.js';
import { resolveModelCatalog, resolveSelectionModel, threadModelFace, type ModelCatalog } from './model-face.js';
import { modelImageInput } from '../attachments/attachment-turn.js';
import {
  createMemoryFace,
  deleteMemoryFace,
  listMemoriesFace,
  memoryCapabilityFace,
  memoryDiagnosticsFace,
  updateMemoryFace,
  type FileMemoryStore,
} from './memory.js';
import {
  attachmentDiagnosticsFace,
  attachmentsCapabilityFace,
  getAttachmentContentFace,
  getAttachmentMetaFace,
  uploadAttachmentFace,
  uploadAttachmentFromFileFace,
  validateTurnAttachmentIds,
  type FileAttachmentStore,
} from './attachments.js';

export interface ServerConfig {
  host: string;
  port: number;
  dataDir: string;
  /** #165 S2 退役注记：authMode（K3 'chatgpt' 档）随 codex 执行器通道退役，
   * 字段移除；认证方式设置项随 #100 登录面砍除时已不在壳设置载荷。 */
  /** C3 (ROADMAP 线C): lccc 镜像根（M08 法规库唯一镜像入口；serve-entry 从
   * JUSCITE_LAW_MIRROR_ROOT 聚合）。缺省 = 模块起但面 fail-closed unavailable。 */
  lawMirrorRoot?: string;
  /** 批6：远端法规更新链出口（M08 #97/#98；serve-entry 从 JUSCITE_LAW_OPS_BASE
   * 聚合）。缺省 = update 三面 503 fail-closed（lccc 唯一镜像不依赖远端链）。 */
  lawOpsBase?: string;
  /** 批5-03（issue #10 Part B）：lccc 公库 dataset-latest Release 基址（serve-entry
   * 从 JUSCITE_LCCC_RELEASE_BASE 聚合）——update/check+install 走公库发布件
   * 路径（四层哈希链核对，具名降级注记见 law-library 模块）。 */
  lawLcccReleaseBase?: string;
  /** C3 续批：自有仓公开面根（M06/M07 anonymizer 仓根、M14 juris-calculus
   * 仓根；serve-entry 分别从 JUSCITE_ANONYMIZER_ROOT / JUSCITE_JC_ROOT 聚合）。
   * 缺省 = 模块起但面 fail-closed unavailable。 */
  anonymizerRoot?: string;
  jcRoot?: string;
  /** C3 续批：Python 启动器命令行（如 "py -3"；缺省按平台取默认）。 */
  pythonLauncher?: string;
  model?: string;
  approvalPolicy?: string;
  sandboxMode?: string;
  tokenEconomyMode?: boolean;
  insecure: boolean;
  token: string;
  startedAt: Date;
}

export interface RuntimeContext {
  /** Optional owner policy, after transport authentication and before business/SSE dispatch. */
  authorizeRequest?: (request: IncomingMessage) => Promise<Response | undefined>;
  config: ServerConfig;
  /** The one model this runtime actually serves (resolved provider model). */
  servedModel: string;
  store: Store;
  bus: EventBus;
  turns: import('../delegate/turn-manager.js').TurnManager;
  /** #165 S4.2/§6.1 行3：旧 KernelSessionOps（fork/compact 旧 session 联动）
   * 随旧核清退——续聊/分叉/压缩/查找全部切 Juscite 持久历史。压缩摘要经
   * compaction 缝（同一 Pi 供应商流 summarizer + 忙时接纳调度；缺省 = 本地
   * 文摘回退，具名 summarySource）。 */
  compaction?: { summarizer?: CompactionSummarizer; schedule(threadId: string): void };
  /** A4: GUI tool (goal/todo/create_plan) live-thread resolution (MCP server callback). */
  guiTools?: GuiToolContext;
  /** A6: approval gate - the POST /v1/approvals/{id} face parks/resolves here. */
  gate: ApprovalGate;
  /** C2 (ROADMAP 线C): 宿主调用门——六能力 executor:'host' 的触发/裁决 parking
   * 实例（审批门 A6 / 追问门 A7 范式的第三实例）。createHttpServer 装配产物
   * 引用；B1 executor:'host' 工具接线以 askHostCapability(gate, ...) 触发。 */
  hostCallGate?: HostCallGate;
  /** A7: user-input gate - the POST /v1/user-inputs/{id} face parks/resolves here. */
  userInputGate: UserInputGate;
  /** B3: kernel MCP face monitor (capabilities.mcp + /v1/runtime/tools).
   * Absent on the stub delegate - the honest stub face applies then. */
  mcpFace?: McpFaceMonitor;
  /** B5: runtime-side external MCP provider (pkulaw etc.). Its SDK clients
   * live in this process; tools/mcp-server.ts reaches it through the internal
   * /v1/runtime/mcp/* routes (token never enters kernel config). */
  mcpProvider?: McpToolProvider;
  /** B3-3: document_skill_execute structural-limitation eligibility +
   * request_office_fallback turn-scoped grants. Optional so existing
   * in-process probes keep their face; createHttpServer supplies one. */
  officeFallback?: OfficeFallbackRegistry;
  /** I1: /data-compliance/* task service (worker lifecycle, downloads,
   * progress SSE). Optional for in-process callers; createHttpServer builds
   * one from config.dataDir + the current resource tree. */
  dataCompliance?: DataComplianceTaskService;
  /** C1 (ROADMAP B5): the FileMemoryStore lives in THIS process (one JSON
   * file per record under <dataDir>/memory); the juscite-gui MCP memory tools
   * reach it through the /v1/memory/* routes. Absent/disabled
   * (JUSCITE_MEMORY=off) -> the memory routes answer 503 (diagnostics keeps
   * the original all-zero 200) and capabilities.memory reports disabled. */
  memoryStore?: FileMemoryStore;
  /** C4 (ROADMAP B6): the FileAttachmentStore lives in THIS process
   * (content-addressed files under <dataDir>/attachments). Absent/disabled
   * (JUSCITE_ATTACHMENTS=off) -> the attachment routes answer 503
   * capability_unavailable (diagnostics keeps the all-zero 200) and
   * capabilities.attachments reports the disabled shape. */
  attachmentStore?: FileAttachmentStore;
  /** A3+K1 (ROADMAP B7): the served-model catalog (primary + pro + flash).
   * Optional for pre-B7 in-process rigs - createHttpServer defaults it from
   * servedModel so every route sees a catalog. */
  modelCatalog?: ModelCatalog;
  /** A3+K1: live provider list (GET /v1/runtime/models). #165 S2：真源 = Pi
   * 供应商集合（PiDelegate.providersFace）；旧内核 GET /config/providers 与
   * codexModels 投影随旧核退役。缺省（stub/未配置）= 路由报诚实空面，绝不
   * 伪造清单。 */
  modelsProviders?: () => Promise<unknown>;
  /** #165 S2：Pi 模型出站飞行模式闸回接缝（airplane 模块宿主装配后注入；
   * 摘要请求同走供应商流入口=同一闸）。 */
  setPiOutboundGate?: (gate: (domain: string) => void) => void;
  /** A8 子代理委派 (ROADMAP B7): the delegation runtime (child runs + budgets
   * + the renderer child payload). Absent on stub rigs that never wire it -
   * the capability face and both /v1/runtime/delegation/* routes answer the
   * named unavailable face, and capabilities.delegation reports it honestly. */
  delegation?: DelegationRuntime;
  /** B7 工具目录变更 (ROADMAP B7): the toolCatalogFingerprint monitor -
   * sync() emits tool_catalog_changed at each trigger point (refresh_skills /
   * install_skill / MCP server connection changes). Optional so pre-B7
   * in-process rigs keep their face (GET /v1/runtime/tool-catalog falls back
   * to a one-shot computation; the changed-face answers 503 without one). */
  toolCatalog?: ToolCatalogMonitor;
  /** 批2-03（issue #14）：壳↔runtime 密文桥 face（stdio IPC RPC，见
   * server/keychain-bridge.ts）。在位时宿主装配注入 settings(M16)/
   * privacy(M07)/mcp(M14) 三模块密文域（503 → positive）；缺省（standalone
   * 直跑 serve-entry、无壳父子通道）= 不注入，三模块密文写面维持具名 503
   * fail-closed 不留明文退路（既有负向断言不动）。 */
  hostKeychain?: import('./keychain-bridge.js').HostKeychainFace;
  /** 批4-01（issue #4 项 1，L2 壳 slots）：DSH 插件 client 半端出线面——
   * DshPluginHost 挂载时从各 bundle manifest 的 `exports["./client"]` 收集的
   * client 入口文件。GET /v1/dsh/client-bundles 经它把 client bundle 源码
   * （window.__ModuleLoader__.load 形态，见 notes-plugin-ui.md §3 形态 A）
   * 交给壳渲染端；缺省（未接 face/清单缺失）= 空表，面休眠。 */
  dshClientBundles?: () => DshClientBundleEntry[];
  /** #165 S1 首屏插件 client 就绪语义：挂载两态——'mounting'（清单装配仍在
   * 进行，空/部分集不构成终结）| 'final'（挂载完成或装配失败，空集也是终结）。
   * serve-entry 在 mountFromManifest settle 处翻 final；缺省（in-process rig
   * 未接 face）= 'final'（面休眠的既有空表语义即终结，向后兼容）。 */
  dshClientBundlesPhase?: () => 'mounting' | 'final';
  /** #122 步3/步4（验收②/③，2026-11-24）：DSH 插件宿主分派面——
   * 真实 HTTP 分派（/v1/dsh/plugin-api/* 表尾分派行）+ 模型工具目录/调用
   * 出口（/v1/runtime/mcp/catalog 并段 + mcp/call juscite-dsh 分支）。
   * serve-entry 注入 DshPluginHost 的窄投影；缺省（in-process stub rig 未接
   * face/清单缺失）= 分派 404、目录无插件段（既有形状零漂移）。 */
  dshPluginApi?: DshPluginApiFace;
}

/** #122 步3/步4：DSH 插件宿主分派面（结构同形定义；G1/G2 记录形状 =
 * host/dsh/counter.ts DshWebRouteRecord/DshConnectionFetchRouteRecord 投影，
 * 类型上不 import 宿主内部——server↔host 互相只认结构，同 DshClientBundleEntry
 * 既有姿态）。 */
export interface DshPluginApiFace {
  auditResponse?(pluginId: string, outcome: 'ok' | 'error'): void;
  /** G2 connection 柜台 exact Fetch 路由分派查询。 */
  connectionResolve(pathname: string):
    | { pluginId: string; path: string; methods: string[]; requestBody: 'buffered' | 'streaming'; fetch: (request: unknown) => Promise<unknown> }
    | undefined;
  /** G2 requestRejection Host 栅栏（loopback 放行 / rebinding 名 403）。 */
  requestRejection(headers: unknown): 403 | 401 | undefined;
  /** G1 webServer 柜台路由匹配（exact 优先→最长前缀；resource 只 GET/HEAD）。 */
  webServerResolve(method: string, pathname: string):
    | { kind: 'match'; route: { pluginId: string; kind: 'exact' | 'prefix'; path: string; handler?: (req: unknown, res: unknown) => void | Promise<void>; resource?: (request: unknown, peer?: unknown) => Promise<unknown> } }
    | { kind: 'method-not-allowed'; allow: 'GET, HEAD' }
    | undefined;
  /** 步4（U-02 收口）：插件工具目录记录（activeCtx 在册模块的 ToolDecl 投影）。 */
  toolCatalogRecords(): Array<{ module: string; name: string; description: string; inputSchema: Record<string, unknown>; policy: 'auto' | 'on-request' | 'never' }>;
  /** 步4（U-02 收口）：`moduleHost().toolsOf(...).run(args, jctx)` 生产消费
   * （ToolDecl.run=shimExecPipeline 全管线：waterfall→I-3 审批→guard→execute）。
   * #165 S3：jctx.signal=绑定回合信号（Pi 进程内臂；宿主接口合并 exec.signal，
   * 取消贯通；回环 HTTP 面不传=undefined 零变化）。 */
  runTool(toolName: string, args: Record<string, unknown>, jctx: { threadId: string; mode: string; turnId?: string; callId?: string; workspace?: string; signal?: AbortSignal }): Promise<{ module: string; result: Record<string, unknown> }>;
}

/** 批4-01：DSH 插件 client 半端清单项（源包目录内的 client 入口文件）。 */
export interface DshClientBundleEntry {
  plugin: string;
  file: string;
  platform?: string;
}

/** #122 步3（验收②）：插件 Response → ServerResponse 投影（G2 fetch / G1
 * resource 的上游契约返回 WHATWG Response；status/headers 原样透传，body 按
 * 实际字节落线、content-length 由本服重算；非 Response 返回值=具名 502，不做
 * 形状猜测）。HEAD 请求 Node http 自带 body 抑制（写头不写体，既有语义）。 */
export async function sendDshPluginResponse(res: ServerResponse, response: unknown, audit?: (outcome: 'ok' | 'error') => void): Promise<void> {
  if (!(response instanceof Response)) {
    sendJson(res, 502, { code: 'bridge_plugin_failed', message: 'dsh plugin route did not return a Response (upstream contract: fetch(request) => Response)' });
    return;
  }
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    if (key !== 'content-length') headers[key] = value;
  });
  // #134: only declared SSE/NDJSON streams take the streaming path; ordinary
  // plugin responses retain the existing buffered contract. pipeline carries
  // backpressure and cancels the Web reader when the client disconnects.
  if (/^(text\/event-stream|application\/(?:x-)?ndjson)\b/i.test(response.headers.get('content-type') ?? '')) {
    res.writeHead(response.status, headers);
    res.flushHeaders();
    try {
      if (response.body && res.req.method !== 'HEAD') {
        await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream), res);
      } else {
        await response.body?.cancel();
        res.end();
      }
      audit?.('ok');
    } catch (err) {
      audit?.('error');
      res.destroy(err instanceof Error ? err : new Error('plugin stream failed'));
    }
    return;
  }
  let payload: Buffer;
  try {
    payload = Buffer.from(await response.arrayBuffer());
  } catch (err) {
    if (!res.headersSent) sendJson(res, 502, { code: 'bridge_plugin_failed', message: `dsh plugin response body read failed: ${String((err as Error)?.message ?? err)}` });
    else res.end();
    return;
  }
  if (response.status >= 400 && /^application\/json\b/i.test(response.headers.get('content-type') ?? '')) {
    let errorBody: unknown;
    try {
      errorBody = JSON.parse(payload.toString('utf8'));
    } catch {
      sendJson(res, 502, { code: 'bridge_plugin_failed', message: '插件返回了无法解析的错误响应' });
      return;
    }
    for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
    sendJson(res, response.status, errorBody);
    return;
  }
  res.writeHead(response.status, headers);
  res.end(payload);
}

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const projected = projectApiError(status, body);
  const buf = Buffer.from(JSON.stringify(projected.body));
  res.writeHead(projected.status, { 'content-type': 'application/json; charset=utf-8', 'content-length': buf.length });
  res.end(buf);
}

export function bearerToken(headers: IncomingMessage['headers']): string | undefined {
  const h = headers['authorization'];
  if (typeof h !== 'string') return undefined;
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m?.[1];
}

export function isAuthorized(ctx: RuntimeContext, headers: IncomingMessage['headers']): boolean {
  if (ctx.config.insecure) return true;
  const expected = ctx.config.token;
  if (!expected) return true;
  // B10 安全审计: comparison is timing-safe (a token mismatch must not leak
  // its prefix length byte-by-byte over the loopback). serve-entry now always
  // configures a non-empty token unless --insecure is passed explicitly; an
  // in-process rig that sets neither still keeps the honest allow (its threat
  // model is the probe harness itself).
  const provided = bearerToken(headers);
  if (typeof provided !== 'string') return false;
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  return expectedBuf.length === providedBuf.length && timingSafeEqual(expectedBuf, providedBuf);
}

// ---------------------------------------------------------------------------
// B10 安全审计 - DNS rebinding guard (Host header allow-list)
// ---------------------------------------------------------------------------
// A browser page can point a rebound DNS name (or any crafted fetch) at
// 127.0.0.1:<port>; the browser then sends `Host: <attacker-name>:<port>`,
// and SOP is bypassed because the page's origin IS that name. The server's
// true names are the loopback set (+ config.host + an explicit escape-hatch
// env), so an off-list Host is refused before auth routing happens - this
// also covers /health and SSE. The shell, the MCP executor (juscite-gui) and
// every probe address the runtime by 127.0.0.1 / localhost and stay allowed.

const HOST_ALLOW_BASE = new Set(['127.0.0.1', 'localhost', '::1', '[::1]', '0.0.0.0']);

/** Hostname portion of a Host header value (port stripped, IPv6 brackets
 * normalized, trailing FQDN dot ignored), or '' when the header is absent. */
function hostHeaderName(host: string | undefined): string {
  if (typeof host !== 'string' || !host.trim()) return '';
  let value = host.trim().toLowerCase();
  if (value.startsWith('[')) {
    const end = value.indexOf(']');
    return end > 0 ? value.slice(1, end) : value;
  }
  const colon = value.lastIndexOf(':');
  if (colon > 0 && /^\d+$/.test(value.slice(colon + 1))) value = value.slice(0, colon);
  return value.replace(/\.+$/, '');
}

/** True when the request's Host header names this runtime. DNS rebinding
 * (attacker name -> 127.0.0.1) always presents an off-list Host -> refused.
 * `JUSCITE_ALLOW_HOSTS` (comma-separated) adds explicit names for non-loopback
 * deployments (LAN binds); everything else stays fail-closed. */
export function isAllowedHost(ctx: RuntimeContext, headers: IncomingMessage['headers']): boolean {
  const name = hostHeaderName(headers['host']);
  if (!name) return false;
  const allowed = new Set(HOST_ALLOW_BASE);
  for (const extra of [ctx.config.host, ...String(process.env.JUSCITE_ALLOW_HOSTS ?? '').split(',')]) {
    const normalized = hostHeaderName(extra.trim());
    if (normalized) allowed.add(normalized);
  }
  return allowed.has(name);
}

const SSE_RE = /^\/v1\/threads\/([^/]+)\/events$/;

export function createHttpServer(ctx: RuntimeContext): Server {
  const router = new Router();
  const effectiveCtx: RuntimeContext = {
    ...ctx,
    officeFallback: ctx.officeFallback ?? new OfficeFallbackRegistry(),
    dataCompliance: ctx.dataCompliance ?? new DataComplianceTaskService({ dataDir: ctx.config.dataDir }),
    // A3+K1: pre-B7 in-process rigs build createHttpServer without a catalog -
    // default it from the served model so the routes never see undefined
    modelCatalog: ctx.modelCatalog ?? resolveModelCatalog(ctx.servedModel),
  };
  registerRoutes(router, effectiveCtx);

  // C2 (ROADMAP 线C C2): 六能力 capability 注册落地（juscite.host.capabilities
  // 模块，executor:'host'）。2 条新路由（声明面 /capabilities + 裁决面
  // /calls/:callId）按 I-1 追加在 core 99 条之后（probe-host-route-table 表尾
  // 追加段钉住）；装配失败即启动失败（§2.2 fail loud）。装配在 registerRoutes
  // 之后 = 宿主装配「先 core 后模块」顺序（契约 §5.1.3）。
  effectiveCtx.hostCallGate = mountHostCapabilitiesModule(router, effectiveCtx).gate;

  // C3 (ROADMAP 线C 第三批): 首批 4 业务模块（B3 顺位 M19→M08→M10→M20，
  // port-plan §6 B3「M19 审计链必须最先」）。11 条模块路由按装配序追加在
  // core 99 + C2 2 之后（I-1；probe-host-route-table 表尾追加段逐位钉住）：
  //   audit 3（entries POST/GET + verify）→ law-library 3（mirror/documents/
  //   documents/:id）→ tasks 3（tasks POST/GET + complete）→ onboarding 2
  //   （state + steps/:id/complete）。装配失败即启动失败（§2.2 fail loud）。
  // 模块自有 DB 落 <dataDir>/modules/<moduleId>.db（§5.4.2 第三层；WAL 模式，
  // 进程退出由 SQLite 崩溃安全语义兜底，与 store.db 同底座）。
  const c3ModuleDb = (id: string): string => join(effectiveCtx.config.dataDir, 'modules', `${id}.db`);
  const auditMounted = mountAuditLedgerModule(router, { dbPath: c3ModuleDb(AUDIT_MODULE_NAME) });
  const lawMounted = mountLawLibraryModule(router, {
    dbPath: c3ModuleDb(LAW_MODULE_NAME),
    mirrorRoot: effectiveCtx.config.lawMirrorRoot,
    opsBase: effectiveCtx.config.lawOpsBase,
    lcccReleaseBase: effectiveCtx.config.lawLcccReleaseBase,
  });
  // 【日程待办域搬迁退役注记（2026-11-25）：tasks 6 条（M10 juscite.tasks.board
  // ：C3 首批 3 + 批6 残余 3）随主-5 小木作搬迁退役——模块文件撤除，承接面
  // =butler 包 tasks 承接面（G2 exact 动词路由；库文件
  // <dataDir>/modules/juscite.tasks.board.db 不变=零数据迁移；审计随迁插件域
  // audit_events 账[M19 链不再收 task.* 事件=具名记账]；AGENTS.md 同步随迁包
  // 内）。复建保障=git 历史。】
  mountOnboardingChecklistModule(router, { dbPath: c3ModuleDb(ONBOARDING_MODULE_NAME) });

  // C3 续批（第二批 4 模块，2026-11-18）：15 条模块路由按装配序追加在首批
  // 11 条之后（I-1；probe-host-route-table 表尾追加段逐位钉住）：
  //   schedule 6（events POST/GET + events/:id PATCH/DELETE + remind + deadline）
  //   → redaction 3（jobs POST/GET + jobs/:id）→ privacy 4（restore-text POST +
  //   maps GET + maps/:id + profiles）→ mcp.jc 2（registry GET +
  //   tools/:name/invoke POST）。自有仓公开面：anonymizer（M06/M07 强适配）
  //   与 juris-calculus（M14 强适配）经 server/python-subprocess 公开 CLI/stdio
  //   通道调用，原件与身份映射不出 anonymizer 侧。缺仓根 = 面不可用（模块照
  // 常启动，fail-closed）；装配失败即启动失败（§2.2 fail loud）。
  const pythonLauncher = effectiveCtx.config.pythonLauncher ?? defaultPythonLauncher();
  const vaultDir = join(effectiveCtx.config.dataDir, 'modules', 'juscite.vault');
  // 【日程待办域搬迁退役注记（2026-11-25）：schedule 6 条（M09
  // juscite.schedule.board：events POST/GET + PATCH/DELETE/:id + remind +
  // deadline）随主-5 小木作搬迁退役——模块文件撤除，承接面=schedule-links DSH
  // 插件 /api/juscite-schedule-links/events*（双面）+ /events/update +
  // /events/delete + /events/remind + /deadline（G2 exact 动词路由；库文件
  // <dataDir>/modules/juscite.schedule.board.db 不变=零数据迁移；提醒去重账与
  // reminder interval 定时器[缺省 off]随迁包内）。复建保障=git 历史。】
  // B5 批4（2026-11-19）：M06 重资产 14 通道落在 redaction 模块段尾（I-1 追加；
  // probe-host-route-table [121..134] 逐位钉住）。进程治理面：引擎入口预检 +
  // 来源快照 sha256 逐任务复核 + AbortSignal 取消（kill 子进程）+ 超时注入 +
  // 临时件清理；审计经 auditMounted.store.append 落 M19 哈希链；pipeline_stage
  // 进度经 emitPipelineStage → 真实 bus（threadId 由调用方随任务传入）；
  // documents 内容钩子两段式回接（documents 后挂，clients.setCaseRefsLookup 同款）。
  const redactionMounted = mountRedactionAnonymizerModule(router, {
    dbPath: c3ModuleDb(REDACTION_MODULE_NAME),
    vaultDir,
    packageRoot: effectiveCtx.config.anonymizerRoot,
    pythonLauncher,
    controlledRoot: join(effectiveCtx.config.dataDir, 'modules', REDACTION_MODULE_NAME),
    auditAppend: (input) => auditMounted.store.append(input),
    emitPipelineStage: (input) => {
      if (!input.threadId) return;
      effectiveCtx.bus.emit(input.threadId, 'pipeline_stage', {
        stage: input.stage,
        label: `redaction:${input.stage}`,
        details: {
          jobId: input.jobId,
          status: input.status,
          current: input.current,
          total: input.total,
          message: input.message,
        },
      });
    },
  });
  // B5 批4b（2026-11-19）：M07 规则/密文投递 12 通道落在 privacy 模块段尾
  // （I-1 追加；probe-host-route-table [139..150] 逐位钉住）。密文域：数据密钥
  // 经 host.keychain 既有 capability 注册面（六能力之 keychain），宿主装配
  // setKeychain 两段式注入（settings-book 同款）；缺省不可达 = 密文写面 503
  // fail-closed 不留明文退路（「读 DB 无明文」由 probe-b4b-privacy-vault
  // 字节级负向断言钉住）。审计经 auditMounted.store.append 落 M19 哈希链；
  // redaction 先挂 → setRedactionLookup 回接 preflight/pending 的源状态与
  // 派生完整性只读投影（模块不 import 模块，§5.4.2）。
  const privacyMounted = mountPrivacyVaultModule(router, {
    vaultDir,
    dbPath: c3ModuleDb(PRIVACY_MODULE_NAME),
    packageRoot: effectiveCtx.config.anonymizerRoot,
    pythonLauncher,
    auditAppend: (input) => auditMounted.store.append(input),
  });
  privacyMounted.setRedactionLookup((sourceId) => {
    const src = redactionMounted.store.getSource(sourceId);
    if (!src) return null;
    const derivative = src.latestDerivativeId ? redactionMounted.store.getDerivative(src.latestDerivativeId) : undefined;
    return {
      id: src.id,
      displayName: src.displayName,
      status: src.status,
      caseId: src.caseId,
      documentId: src.documentId,
      sourceSha256: src.sha256,
      latestDerivativeId: src.latestDerivativeId,
      derivative: derivative
        ? { status: derivative.status, sourceSha256: derivative.sourceSha256, sha256: derivative.sha256, path: derivative.path }
        : null,
    };
  });
  // 批1-04（#12）：M06 review:decision 规则沉淀回接（scope=source|context|global
  // → privacy_rule；setRedactionLookup 反向同款两段式注入，模块不 import 模块
  // §5.4.2；词表换算经 contract/redaction-vocabulary，零新增路由）。
  redactionMounted.setReviewRuleSink((input) => privacyMounted.appendReviewRule(input));
  mountMcpJcModule(router, { repoRoot: effectiveCtx.config.jcRoot, pythonLauncher });

  // C3 剩余·甲批（第三批 5 模块，2026-11-18；B4 后续 2026-11-19 cases +8）：
  // 44 条模块路由按装配序追加在续批 15 条之后（I-1；probe-host-route-table
  // 表尾追加段逐位钉住）：
  //   airplane 3（state GET/POST + outbound-check POST，M21 顺延落地）→
  //   clients 5（clients POST/GET + :id PATCH/DELETE + :id/cases，M03 新写）
  //   → cases 28（M01 核心 CRUD/detail 聚合/setSummary 等三域 + M02 子资源
  //   parties/stages/notes/conflicts——port-plan §5.3 M02「不单开模块」；
  //   B4 后续 8 条 = 目录导入四通道 #11/#13/#14/#16（import 家族 + default-
  //   folder）+ 内核三通道数据面 #12/#15/#17（autofill/analyze/recognize-
  //   contract，执行面具名 501 随 B5 M07 + 批6a M12）+ ai-requests 台账）→
  //   support 4（diagnostics GET + upload POST + tickets POST/GET，M18）→
  //   skills.custombin 4（skills POST/GET + :id DELETE + :id/restore，M13
  //   差异点）。软引用两段式接线：clients 先 mount，cases 后 mount 注入
  //   clientNames 回调，随后 setCaseRefsLookup 回接删除保护（§5.3 M03）；
  //   审计联动：airplane 状态变更与 cases 目录导入两通道（case.importFolder/
  //   case.create）经 auditMounted.store.append 落 M19 哈希链；support 表
  //   计数/离线态经宿主装配回调（模块不 import 模块，§5.4.2）。
  // 装配失败即启动失败（§2.2 fail loud）。
  const airplaneMounted = mountAirplaneGateModule(router, {
    dbPath: c3ModuleDb(AIRPLANE_MODULE_NAME),
    auditAppend: (input) => auditMounted.store.append(input),
  });
  // 批6 M21 出站穷举 O4：mcp/provider 远程连接原语统一过闸（两段式回接；
  // 断言闭链抛 policy_blocked）。批5 mcp-center 三方插件远程槽位（登记/启停
  // 面，零 fetch 零 spawn）go-live 唯一连接点 = 本原语——槽位侧无独立出站
  // 点需接线。stub 装配态（进程内探针）provider 缺席时零影响（optional-call）。
  effectiveCtx.mcpProvider?.setAssertOutbound?.((domain) => airplaneMounted.store.assertOutboundAllowed(domain));
  // #165 S2（方案 §3.2 第 4 条）：Pi 模型出站从供应商流入口接同一飞行模式
  // 闸（对话流与摘要请求同入口=同闸；离线 policy_blocked 具名拒绝，错误流
  // 收敛 turn failed——绝不静默降级）。stub 装配态缺 setter 零影响。
  effectiveCtx.setPiOutboundGate?.((domain) => airplaneMounted.store.assertOutboundAllowed(domain));
  // 批6 M08：law-library 远端更新链出站的离线闸回接（law 先挂于 airplane，
  // settings-book setIsOffline 同款两段式）
  lawMounted.handle.setIsOffline(() => airplaneMounted.store.isOffline());
  // 【#124 案件域搬迁批1b（2026-11-25）：clients 5（M03 juscite.clients.book）与
  // cases 38（M01/M02 juscite.cases.registry + 批7-06 判定核 + B4 后续 8 + 批5-02
  // manifest 2）随主-5 小木作搬迁退役——两模块文件撤除，承接面=cases DSH 插件
  // /api/juscite-cases/*（G2 exact 动词路由形状；库文件/案件文件区路径不变=零
  // 数据迁移；审计随迁插件域 audit_events；跨模块软引用[clientNames/clientOfCase/
  // 删除保护]随迁包内化）。复建保障=git 历史；票据 #124。】
  // 只读桥接缝：support 诊断 clients/cases（+tasks）计数仍需插件侧读面——
  // node:sqlite 直读插件侧同路径库文件（模块契约零改动；插件未挂载/库未建 =
  // 缝不可用，support 缺键）。tasks 键=日程待办域搬迁起直读 butler 插件侧
  // tasks 库（原 tasksMounted.store.count() 随模块退役经缝重锚，库文件路径不
  // 变=零数据迁移；tasks 关联校验/文件区定位消费面已随迁 butler 包=提供方
  // 标准接口，runtime 侧不再回接）。缝懒开：support 装配早于插件挂载
  // （mountFromManifest 异步后到），库文件由插件首次挂载建立——缝在首次成功
  // 打开前逐调用重试，打开后持有复用。
  let casesBridge: CasesBridgeRead | null = null;
  const casesBridgeNow = (): CasesBridgeRead | null => {
    if (!casesBridge) {
      casesBridge = openCasesBridgeRead({
        cases: c3ModuleDb(CASES_MODULE_NAME),
        clients: c3ModuleDb(CLIENTS_MODULE_NAME),
        tasks: c3ModuleDb(TASKS_MODULE_NAME),
      });
    }
    return casesBridge;
  };
  mountSupportDiagnosticsModule(router, {
    tableCounts: () => ({
      // PIT #73（RV-26）：诊断只要行数 → COUNT(*)（count()），不再同步读取并
      // 重算整条审计链；verify 全链重算只留给显式核验面（GET /verify、export）。
      audit: auditMounted.store.count(),
      // 日程待办域搬迁（2026-11-25）：tasks 计数随模块退役经桥接缝直读插件侧
      // 同路径库；缝不可用（插件未挂载/库未建/打包态 node:sqlite 缺口）=缺键
      // fail-closed 不冒充 0。
      ...(casesBridgeNow()?.counts() ?? {}),
    }),
    isOffline: () => airplaneMounted.store.isOffline(),
  });
  // 【技能域搬迁退役注记（2026-11-25）：skills.custombin 4（M13 juscite.skills.
  // custombin：自定义技能箱+回收站）随主-5 小木作搬迁退役——模块文件撤除，
  // 承接=skills DSH 插件 /api/juscite-skills-catalog/custombin/*（G2 动词路由
  // 形状：无路径参数 → body 传 id；磁盘目录 <dataDir>/skills/custom 与
  // /skills/.trash 不变=零数据迁移）。复建保障=git 历史。】

  // C3 剩余·乙批（第四批 5 模块，2026-11-18）：模块路由按装配序追加在
  // 甲批 36 条之后（I-1；probe-host-route-table 表尾追加段逐位钉住）：
  //   【#124 案件域搬迁批1a（2026-11-25）：evidence 8（M05 juscite.evidence.board
  //   登记/列表/全文/提取/检索/标记/删除+全文读）随主-5 小木作搬迁退役——模块
  //   与 8 条路由已撤，承接面=cases DSH 插件 /api/juscite-cases/evidence*（G2
  //   exact 动词路由形状；库文件/副本工作区路径不变=零数据迁移；审计随迁插件域
  //   audit_events 账）。复建保障=git 历史；票据 #124。】→
  //   【文书域搬迁退役注记：documents 21（M04 juscite.documents.shelf：CRUD/
  //   search/trash 三态/版本三通道/AI 轮次四通道/证据目录三通道 + 批5-02
  //   delivery-check；export 两通道具名不落——壳侧 ✅ 不双写 R3）随主-5 小木作
  //   搬迁退役——模块与 21 条路由已撤，承接面=docs DSH 插件
  //   /api/juscite-docs/shelf/*（G2 动词路由形状；库文件/镜像路径不变=零数据
  //   迁移；审计随迁插件域 audit_events 账）。复建保障=git 历史。】→
  //   chats 1（M11：append 具名拒绝面，M4 红线；setCase = core PATCH threads
  //   可选字段 caseId 薄适配，threads.case_id 列幂等迁移）→
  //   【批6-04（issue #18）退役注记：weixin 5（M15 juscite.weixin.link）原在本
  //   位（chats 与 settings 之间），业主圈定砍（issue #7 评论 7046307247 二次
  //   改判），模块与 5 条路由已退役，复建保障=git 历史+跑路版三处在档；微信
  //   场景走生态 iLink 插件承接】→
  //   settings 13（M16：providers 元数据 CRUD + primary + 远端模型探测；
  //   secrets 经 host.keychain 缺省 503 fail-closed，明文密钥字段具名拒绝落库）。
  // 跨模块接线（模块不 import 模块，§5.4.2）：审计统一经
  // auditMounted.store.append；settings 的出站探测过 airplaneMounted 离线闸。
  // 装配失败即启动失败（§2.2 fail loud）。
  // 【文书域搬迁退役注记（主-5 小木作搬迁；登记单规则 4）：M04
  // juscite.documents.shelf（21 路由：CRUD/search/trash 三态/版本三通道/AI 轮次
  // 四通道/证据目录三通道 + 批5-02 delivery-check）→ docs DSH 插件承接
  // （/api/juscite-docs/shelf/* G2 动词路由；存储零数据迁移=node:sqlite 直读直写
  // 既有库文件 <dataDir>/modules/juscite.documents.shelf.db，路径不变；审计随迁
  // 插件域 audit_events 账，M19 链不再收文书域事件=具名记账非静默）。
  // 复建保障=git 历史；票据=文书域搬迁。】
  // 只读桥接缝：redaction #67 document:start 的文书内容读取钩子仍需文书读面
  // （原「documents 后挂于 redaction」两段式回接取消）——node:sqlite 直读插件侧
  // 同路径库文件（回收站文书 deleted_at IS NULL 拒返同口径；插件未挂载/库未建 =
  // 缝不可用，M06 #67 既有「查无此件」404 诚实语义，fail-closed 不冒充）。
  // 缝懒开：redaction 装配早于插件挂载（mountFromManifest 异步后到），库文件由
  // 插件首次挂载建立——缝在首次成功打开前逐调用重试，打开后持有复用
  // （cases-bridge-read 批1b 同款）。
  let documentsBridge: DocumentsBridgeRead | null = null;
  const documentsBridgeNow = (): DocumentsBridgeRead | null => {
    if (!documentsBridge) {
      documentsBridge = openDocumentsBridgeRead(c3ModuleDb(DOCUMENTS_MODULE_NAME));
    }
    return documentsBridge;
  };
  redactionMounted.setDocumentContent((documentId) => documentsBridgeNow()?.documentContent(documentId) ?? null);
  mountChatsBridgeModule(router);
  // 【批6-04（issue #18）E5 退役：mountWeixinLinkModule（M15 juscite.weixin.link，
  // 原挂本位 chats 与 settings 之间）已撤——业主圈定砍（issue #7 评论
  // 7046307247），复建保障=git 历史+跑路版三处在档；生态 iLink 插件承接。】
  const settingsMounted = mountSettingsBookModule(router, { dbPath: c3ModuleDb(SETTINGS_MODULE_NAME) });
  settingsMounted.setAuditAppend((input) => auditMounted.store.append(input));
  settingsMounted.setIsOffline(() => airplaneMounted.store.isOffline());

  // B5 批5（2026-11-19）：M14 三方插件族 13 通道落在 mcp.center 模块段尾
  // （I-1 追加；probe-host-route-table [243..255] 逐位钉住）。红线：远程插件
  // 槽位只做登记/配置/启停面（零外部连通，探针断网可测）；凭据域 = host.keychain
  // 既有 capability 注册面（settings/privacy 同款 setKeychain 两段式注入，
  // get/set/delete 三操作最小面），缺省不可达 = 凭据写面 503 fail-closed 不留
  // 明文退路；legacy 导入 = keychain 内键复制（pkulaw.token EXACT，原值不删）。
  // #147 全量清单语义（FIRST_PARTY_MCPS + REMOTE_SLOT_MAP + 三方 + 自定义）
  // 落 GET /center（ER-C4-k 消解）。健康面只读投影 ctx.mcpProvider 快照
  // （缺省 provider 不在 = {ready:false} 具名空表）；审计经
  // auditMounted.store.append 落 M19 哈希链。内核侧工具名 EXACT 接线与
  // opencode.json 生成属 delegate/工具域，本批不接（业主未圈，头注具名）。
  const mcpCenterMounted = mountMcpCenterModule(router, { dbPath: c3ModuleDb(MCP_CENTER_MODULE_NAME) });
  mcpCenterMounted.setAuditAppend((input) => auditMounted.store.append(input));
  mcpCenterMounted.setHealth(async () => {
    const provider = effectiveCtx.mcpProvider;
    if (!provider) return null;
    const snapshot = provider.snapshot();
    return Object.fromEntries(
      snapshot.servers.map((s) => [
        s.id,
        { status: s.status === 'connected' ? 'connected' : s.status === 'error' ? 'failed' : s.status, ...(s.lastError ? { error: s.lastError } : {}) },
      ]),
    );
  });

  // 批2-03（issue #14）keychain 密文桥：三模块密文域宿主装配注入（seam 缺省
  // null = 503 fail-closed 不变）。face 在位（壳 spawn 的父子 ipc 通道）时，
  // 密钥经桥落壳侧 safeStorage（SecretStore/secrets.json）；缺省（探针 rig
  // standalone 直跑）不注入，写面维持具名 503。三个缝同用一个 face（结构化
  // 兼容：M16 get/set、M07 get/set、M14 get/set/delete）。
  if (effectiveCtx.hostKeychain) {
    settingsMounted.setKeychain(effectiveCtx.hostKeychain);
    privacyMounted.setKeychain(effectiveCtx.hostKeychain);
    mcpCenterMounted.setKeychain(effectiveCtx.hostKeychain);
  }

  // 批5-01（issue #8，2026-11-21）：zcode 三件吸收的两个新模块——期限规则引擎
  // （M09 具名缺口补位：14 JC 槽位+S 前缀补位预设，RULE_MAPPED 才算、冻结态具名
  // 拒算；起算事件字段化 schema=第二层引擎输入，枚举以 zcode 槽位体系为准）与
  // 费用利息计算器族（主仓零等价物：BigInt 整数分+481 号令族规则源具名）。6 条
  // 模块路由追加在 mcp.center 模块段尾之后（I-1 新模块段；probe-host-route-table
  // B5A_APPEND_TAIL 逐位钉住）。三层过渡架构：M09 日历（schedule.board generic
  // 面原样）→ 本批 zcode 规则引擎 → JC 未来切换（回执 jc-deadline-preset-binding/1
  // 同形即插拔位，换后端不换数据）。法条效力判定不在此（law-library 模块段尾
  // 效力 face 2 条，批5-01 注记见 law-library.ts 头注）。
  mountDeadlineLawModule(router);
  mountLegalCalcModule(router);

  // 批4-01（issue #4 项 1，L2 壳 slots）：DSH 插件 client 半端出线——GET
  // /v1/dsh/client-bundles（I-1 追加在真表尾：core 99 + 模块装配段全部之后；
  // probe-host-route-table B4_CLIENT_BUNDLES_APPEND_TAIL 逐位钉住第 272 位，
  // 总长 271→272）。face 缺省（standalone rig 未接 face）= 空表面休眠（清单
  // 缺失同姿态）；在位时逐 bundle 读 `exports["./client"]` 文件，读取失败 =
  // 该条具名 error 不拦其余（§2.2 同构）。渲染端经壳 IPC 代理取源码后以
  // blob script 物化（window.__ModuleLoader__ 懒 CJS 表，DSH 同构）。
  // #165 S1：响应增 phase——'mounting'（清单装配仍在进行，空/部分集只是中间
  // 快照，渲染端不得据此停止等候）| 'final'（挂载完成/装配失败，空集也是终
  // 结；face 缺省='final' 保兼容）。单插件故障照实落 error 行，其余插件继续。
  router.get('/v1/dsh/client-bundles', async () => {
    const entries = effectiveCtx.dshClientBundles?.() ?? [];
    const bundles = await Promise.all(
      entries.map(async (entry) => {
        try {
          const code = await readFile(entry.file, 'utf8');
          return { plugin: entry.plugin, platform: entry.platform ?? null, code, error: null as string | null };
        } catch (err) {
          return {
            plugin: entry.plugin,
            platform: entry.platform ?? null,
            code: null as string | null,
            error: `cannot read client entry ${entry.file}: ${String((err as Error)?.message ?? err)}`,
          };
        }
      }),
    );
    return { bundles, phase: effectiveCtx.dshClientBundlesPhase?.() ?? 'final' };
  });

  // #122 步3（验收②，2026-11-24）：DSH 插件路由真实 HTTP 分派——I-1 表尾追加
  // 行 /v1/dsh/plugin-api/*（catch-all；Router 末段 `*` + method `*` 通配两条
  // 纯增量支持）。G1 webServer 表/G2 connection 表登记后的真实分派面（#21
  // 「真实 HTTP 分派=serve-entry 接线残项」接通；serve-entry 经 dshPluginApi
  // 注入，counter.ts 两柜台表既有，零新注册面/装载器）。分派序：G2 Host 栅栏
  // （requestRejection 照表执行：loopback 放行/rebinding 名 403，比全局
  // isAllowedHost 更严）→ G2 connection exact 表（方法闭集外 405 → Request 进/
  // Response 出）→ G1 webServer 表（resource GET/HEAD → handler 自持线材）→
  // 未命中=具名 404。路径合法性沿用 G1/G2 注册期闭集校验（counter.ts 既有），
  // 分派层不二次发明规则。已知具名边界：body 走本服既有的 JSON 解析（POST
  // 以解析后 JSON 重建 Request body；requestBody:'streaming'/非 JSON 载荷=具名
  // 不支持面，池内七包全 'buffered' JSON——上游 buffered JSON 总量上限语义同源）。
  router.add('*', '/v1/dsh/plugin-api/*', async (req, _match, body: unknown, res) => {
    const dshApi = effectiveCtx.dshPluginApi;
    if (!dshApi) throw new RuntimeApiError('not_found', 'dsh plugin dispatch face not wired (manifest absent)', 404);
    const url = new URL(req.url ?? '/', 'http://juscite.invalid');
    const suffix = url.pathname.slice('/v1/dsh/plugin-api'.length) || '/';
    const method = (req.method ?? 'GET').toUpperCase();
    const rejection = dshApi.requestRejection(req.headers);
    if (rejection) {
      sendJson(res, rejection, { code: rejection === 403 ? 'forbidden' : 'unauthorized', message: 'dsh plugin api: host rejected (loopback-only face)' });
      return;
    }
    const g2 = dshApi.connectionResolve(suffix);
    if (g2) {
      if (!g2.methods.includes(method)) {
        sendJson(res, 405, { code: 'validation_error', message: `dsh plugin api: method ${method} not declared for ${suffix} (declared: ${g2.methods.join(', ')})` });
        return;
      }
      const response = await g2.fetch(new Request(new URL(`${url.pathname}${url.search}`, `http://${String(req.headers.host ?? '127.0.0.1')}`).href, {
        method,
        headers: Object.fromEntries(Object.entries(req.headers as Record<string, string | string[] | undefined>).filter(([k]) => k !== 'host' && k !== 'connection' && k !== 'content-length').map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v ?? '')])),
        ...(method === 'GET' || method === 'HEAD' || body === undefined ? {} : { body: JSON.stringify(body) }),
      }));
      await sendDshPluginResponse(res, response, (outcome) => dshApi.auditResponse?.(g2.pluginId, outcome));
      return;
    }
    const g1 = dshApi.webServerResolve(method, suffix);
    if (g1?.kind === 'method-not-allowed') {
      sendJson(res, 405, { code: 'validation_error', message: `dsh plugin api: resource ${suffix} allows ${g1.allow} only` });
      return;
    }
    if (g1?.kind === 'match') {
      if (g1.route.resource) {
        const response = await g1.route.resource(new Request(new URL(`${url.pathname}${url.search}`, `http://${String(req.headers.host ?? '127.0.0.1')}`).href, { method, headers: {} }));
        await sendDshPluginResponse(res, response, (outcome) => dshApi.auditResponse?.(g1.route.pluginId, outcome));
        return;
      }
      if (g1.route.handler) {
        // Node 风格 (req,res) 自持线材；url 投影为插件相对路径（注册期以
        // 插件根为参照；零 G1 登记现态=池内七包全 G2，此臂为协议完备性在位）
        const reqLike = Object.create(req) as IncomingMessage;
        reqLike.url = suffix;
        await g1.route.handler(reqLike, res);
        if (!res.headersSent) sendJson(res, 200, {});
        return;
      }
    }
    throw new RuntimeApiError('not_found', `no dsh plugin route ${suffix}`, 404);
  });

  return createServer((req, res) => {
    void requestCredentials.run({ cookie: req.headers.cookie || '' }, () => handle(effectiveCtx, router, req, res)).catch((err) => {
      if (!res.headersSent) sendJson(res, 500, { code: 'internal_error', message: String(err?.message ?? err) });
      else res.end();
    });
  });
}

async function handle(ctx: RuntimeContext, router: Router, req: IncomingMessage, res: ServerResponse): Promise<void> {
  // B10 安全审计 - DNS rebinding guard: off-list Host headers are refused
  // before any routing (including /health and SSE). A missing Host (HTTP/1.0
  // style) is equally off-list.
  if (!isAllowedHost(ctx, req.headers)) {
    sendJson(res, 403, { code: 'forbidden', message: 'host header not allowed (dns rebinding guard)' });
    return;
  }

  const url = new URL(req.url ?? '/', `http://${ctx.config.host}`);

  // /health is unauthenticated; body shape is asserted by the shell
  if (url.pathname === '/health') {
    sendJson(res, 200, { status: 'ok', service: 'juscite', mode: 'serve' });
    return;
  }

  if (ctx.authorizeRequest && isAuthorized(ctx, req.headers)) {
    const denial = await ctx.authorizeRequest(req);
    if (denial) { await sendDshPluginResponse(res, denial); return; }
  }

  // SSE endpoint (takes over the response; must run before generic auth flow
  // uses its own auth semantics identical to the generic one)
  const sseMatch = SSE_RE.exec(url.pathname);
  if (sseMatch) {
    if (!isAuthorized(ctx, req.headers)) {
      sendJson(res, 401, { code: 'unauthorized', message: 'bearer token required' });
      return;
    }
    // BH-17/FIX-16: bad percent-encoding in the thread id is a caller error -
    // answer 404 (no such thread), never a 500 "URI malformed"
    let threadId: string;
    try {
      threadId = decodeURIComponent(sseMatch[1]!);
    } catch {
      sendJson(res, 404, { code: 'not_found', message: `thread ${sseMatch[1]} not found` });
      return;
    }
    handleSse(ctx, req, res, threadId, url.searchParams);
    return;
  }

  try {
    if (!isAuthorized(ctx, req.headers)) {
      // shell detects this message via /bearer token required/i
      sendJson(res, 401, { code: 'unauthorized', message: 'bearer token required' });
      return;
    }

    const resolved = router.resolve(req.method ?? 'GET', url.pathname);
    if (resolved === null) {
      sendJson(res, 404, { code: 'not_found', message: `未注册的请求：${req.method ?? 'GET'} ${url.pathname}` });
      return;
    }
    if (resolved === 'method_mismatch') {
      sendJson(res, 400, { code: 'validation_error', message: 'method not allowed for this route' });
      return;
    }

    // I1 task creation accepts the original JSON *and* multipart protocols;
    // multipart needs the raw bytes (JSON routes keep the shared parser).
    const contentType = String(req.headers['content-type'] ?? '');
    let body: unknown;
    try {
      body =
        req.method === 'GET' || req.method === 'DELETE'
          ? undefined
          : /^multipart\/form-data/i.test(contentType)
            ? await readRawBody(req)
            : await readJsonBody(req);
    } catch (err) {
      // original createDataComplianceTask answers 400 {error} for a bad body;
      // the original skills install route answers 400 {error:'Invalid JSON body'}
      if (url.pathname.startsWith('/data-compliance/')) {
        sendJson(res, 400, { error: String((err as Error)?.message ?? err) });
        return;
      }
      if (url.pathname === '/v1/skills/install') {
        sendJson(res, 400, { error: 'Invalid JSON body' });
        return;
      }
      throw err;
    }
    const result = await resolved.handler(req, { params: resolved.params, query: url.searchParams }, body, res);
    if (!res.headersSent) sendJson(res, 200, result ?? {});
  } catch (err: any) {
    if (res.headersSent) {
      res.end();
      return;
    }
    if (err?.code && typeof err.code === 'string' && STATUS_OF_CODE[err.code as keyof typeof STATUS_OF_CODE]) {
      const code = err.code as keyof typeof STATUS_OF_CODE;
      sendJson(res, STATUS_OF_CODE[code], {
        code,
        message: String(err.message ?? ''),
        ...(err.details !== undefined ? { details: err.details } : {}),
      });
      return;
    }
    sendJson(res, 500, { code: 'internal_error', message: String(err?.message ?? err) });
  }
}

function handleSse(
  ctx: RuntimeContext,
  req: IncomingMessage,
  res: ServerResponse,
  threadId: string,
  query: URLSearchParams,
): void {
  if (!ctx.store.getThread(threadId)) {
    sendJson(res, 404, { code: 'not_found', message: `thread ${threadId} not found` });
    return;
  }
  const sinceHeader = req.headers['last-event-id'];
  const raw = query.get('since_seq') ?? (typeof sinceHeader === 'string' ? sinceHeader : '0');
  const sinceSeq = Number(raw) || 0;

  // replay persisted events first, then live events with seq > last replayed.
  // BH-10/FIX-10: map the whole replay batch BEFORE the SSE headers go out -
  // if reading/parsing ever throws again, the request must die as a normal
  // JSON error via the catch face, never a 200 that opens and closes with
  // zero frames (which the shell proxy retries 60 times into a dead loop).
  const replayed = ctx.store.eventsSince(threadId, sinceSeq);
  initSseResponse(res);
  for (const ev of replayed) writeSseEvent(res, ev);
  const liveFrom = replayed.at(-1)?.seq ?? sinceSeq;
  const unsubscribe = ctx.bus.subscribe(threadId, (ev) => {
    if (ev.seq > liveFrom) writeSseEvent(res, ev);
  });
  // heartbeat = full event frame (kind=heartbeat) - the shell proxy only
  // counts parsed data frames as connection liveness, comments never mark it
  const heartbeat = setInterval(() => {
    try {
      res.write(ctx.bus.heartbeatFrame(threadId));
    } catch {
      clearInterval(heartbeat);
    }
  }, 15_000);
  heartbeat.unref?.();
  req.on('close', () => {
    unsubscribe();
    clearInterval(heartbeat);
  });
}

function registerRoutes(router: Router, ctx: RuntimeContext): void {
  const { store, bus, turns, config } = ctx;

  router.get('/v1/runtime/info', async () => {
    const info: RuntimeInfoResponse = {
      host: config.host,
      port: config.port,
      dataDir: config.dataDir,
      model: config.model,
      // A3+K1 (ROADMAP B7 DoD "runtime/info 回显一致"): the served catalog the
      // runtime resolves selections against. `model` above stays the raw
      // config mirror (the shell's runtimeModelMatches compares it with its
      // own JUSCITE_MODEL env - untouched); this block is the truthful face
      // (primary = servedModel chain resolution, pro/flash the /model targets).
      models: {
        primary: ctx.modelCatalog!.primary,
        pro: ctx.modelCatalog!.pro,
        flash: ctx.modelCatalog!.flash,
        entries: ctx.modelCatalog!.entries,
      },
      approvalPolicy: config.approvalPolicy,
      sandboxMode: config.sandboxMode,
      tokenEconomyMode: config.tokenEconomyMode,
      insecure: config.insecure,
      startedAt: config.startedAt.toISOString(),
      pid: process.pid,
      capabilities: {
        // Shell Workbench reads capabilities.web.{fetch,search}.available
        // unguarded (missing key crashes the renderer - visual probe
        // 2026-11-14). The runtime implements neither web feature: both
        // honestly false.
        web: { fetch: { available: false }, search: { available: false } },
        chat: { status: 'available', enabled: true },
        tools: { status: 'available', enabled: true },
        // B3: capabilities.mcp is the REAL face (live tool enumeration
        // - server/mcp-face.ts) on the delegate (Pi in production since #165 S2;
        // stub = the explicit probe seam, JUSCITE_DELEGATE=stub): the stub
        // honestly reports unavailable+disabled (probe-approvals guards that
        // stub face). Shape mirrors the original contracts/capabilities.js
        // mcp block (configuredServers/connectedServers/toolCount/lastError).
        mcp: ctx.mcpFace ? await ctx.mcpFace.capability() : stubMcpFace(),
        // decision #9 (NEXT-SESSION-PROMPT): these endpoints are not in this
        // build - report honestly instead of advertising routes that 404
        // D2: skills graduated to the REAL face (ROADMAP B4, 2026-11-16) -
        // original contracts/capabilities.js skillsCapabilityState shape.
        // 技能域搬迁（2026-11-25）：真值面改 skills DSH 插件承接——capabilities
        // 块经 skills-bridge 插件投影重锚（/state 非阻塞同姿态；挂载前具名
        // unavailable）；guarded by probes/probe-b4-d2-skills.mjs（承接门重写）
        skills: await skillsCapabilityFace(() => ctx.dshPluginApi),
        // C4 (ROADMAP B6, 2026-11-16): attachments graduated to the REAL face -
        // five routes below; the decision-#9 unavailable stub is retired and
        // guarded by probes/probe-b6-c4-attachments.mjs. Shape = the original
        // RuntimeCapabilityState.attachments (contracts/capabilities.js:225-232).
        attachments: await attachmentsCapabilityFace(ctx.attachmentStore),
        // C1 (ROADMAP B5, 2026-11-16): memory graduated to the REAL face -
        // five routes below; the decision-#9 unavailable stub is retired and
        // guarded by probes/probe-b5-c1-memory.mjs
        memory: await memoryCapabilityFace(ctx.memoryStore),
        // A8 (ROADMAP B7, 2026-11-16): delegation graduated to the REAL face -
        // the runtime service (child runs + budgets + the renderer child
        // payload) lives behind the /v1/runtime/delegation/* routes and the
        // delegate_task MCP tool; guarded by probes/probe-b7-delegation.mjs.
        // Shape = the original subagents capability state
        // (RuntimeCapabilityState.extend({maxParallel, maxChildRuns}),
        // contracts/capabilities.js:221-227).
        delegation: delegationCapabilityFace(ctx.delegation),
        // T08（#103）退役注记：capabilities.review 键（诚实 unavailable 桩面）
        // 随 /v1/threads/:id/review 三桩路由同批移除——键面只为该桩族存在，
        // 承接=独立评审代理（不经本键）。
      },
      // #165 S2 退役注记：chatgptRouting 面（A1/ISSUES-05 codex 执行器通
      // 道）随生产 CLI 只有 Pi 一并退役——authMode 'chatgpt' 档已不存在，
      // RuntimeInfoResponse.chatgptRouting 字段同步移除。
    };
    // shell compares `model` against its expectation -> mismatch means runtime_config_mismatch
    return info;
  });

  router.get('/v1/threads', (_req, m) => {
    const limit = Number(m.query.get('limit') ?? 100);
    // A3+K1 (ROADMAP B7): the SAME face function as the detail endpoint -
    // a catalog-member row reports its member, a legacy/pre-pin row clamps to
    // the primary (BH-15/FIX-15: 两面一致 invariant, upgraded to the catalog)
    return { threads: store.listThreads(Number.isFinite(limit) ? limit : 100).map((t) => ({ ...toContractThread(t), model: threadModelFace(t.model, ctx.modelCatalog!) })) };
  });

  router.post('/v1/threads', (_req, _m, body: any) => {
    const selection = typeof body?.model === 'string' ? body.model.trim() : '';
    // A3+K1: the persisted thread model is the RESOLVED concrete entry for a
    // concrete selection (pro/flash token or a served catalog id); the "auto"
    // SELECTION persists as "auto" (original thread-service stores
    // request.model verbatim, Kun dist/services/thread-service.js:51) so each
    // turn keeps routing independently; unknown shell preset ids
    // (glm-4.5/glm-4-air/kimi-k2...) clamp to the primary - the kernel never
    // receives an id outside the catalog (FIX-15/BH-15 caliber).
    const resolvedModel =
      selection.toLowerCase() === 'auto'
        ? 'auto'
        : resolveSelectionModel(selection || undefined, ctx.modelCatalog!);
    const rec = store.createThread({
      id: `thread_${randomUUID()}`,
      title: typeof body?.title === 'string' && body.title ? body.title : '新会话',
      status: 'idle',
      mode: body?.mode === 'plan' ? 'plan' : 'agent',
      workspace: typeof body?.workspace === 'string' ? body.workspace : undefined,
      model: resolvedModel,
    });
    bus.emit(rec.id, 'thread_created', { title: rec.title, status: rec.status });
    return { ...toContractThread(rec), model: threadModelFace(rec.model, ctx.modelCatalog!) };
  });

  router.get('/v1/threads/:id', (_req, m) => {
    const thread = store.getThread(m.params.id!);
    if (!thread) throw { code: 'not_found', message: `thread ${m.params.id} not found` } as any;
    // #165 S4.1 ②：严格活跃查询 + FIFO pending 分道——详情面报严格 running；
    // 无 running 但有 queued = 状态 'queued'（重启后排队卡仍可见，桌面 busy
    // 语义照常成立；恢复由用户主动继续）
    const running = store.runningTurnOfThread(thread.id);
    const pending = store.pendingTurnsOfThread(thread.id);
    // turns[] with hydrated items (original getThread semantics: ThreadSchema
    // turns[] + per-turn items, dist/server/routes/threads.js) - the shell IM
    // poll loop (waitForAssistantResult) finds its target turn here and the
    // renderer builds history blocks from turns[].items (BH-01/FIX-01)
    const turns = store.listTurnsOfThread(thread.id).map((t) => toContractTurn(t, store.listItemsOfTurn(t.id)));
    // SSE resume watermark: shells subscribe since_seq=latestSeq instead of
    // replaying the whole ledger from 0 (renderer thread.latestSeq ?? 0)
    const latestSeq = store.maxSeqOf(thread.id);
    // shell IM polls this endpoint (1.5s cadence) for result status + latest text
    return {
      ...toContractThread(thread),
      // A3+K1: same face function as the list endpoint (BH-15/FIX-15 两面
      // 一致) - catalog-member rows report their member, legacy rows and the
      // persisted "auto" selection report the primary
      model: threadModelFace(thread.model, ctx.modelCatalog!),
      status: running ? 'running' : pending.length > 0 ? 'queued' : thread.status,
      turns,
      latestSeq,
      runningTurnId: running?.id,
      // #165 S4.1 ④：展示快照面——FIFO 排队条目 id（多窗口/tab 切换/SSE 恢复
      // 显示同一事实）
      pendingTurnIds: pending.map((t) => t.id),
      latestAssistantText: store.latestAssistantText(thread.id),
    };
  });

  router.patch('/v1/threads/:id', (_req, m, body: any) => {
    // #98 侧边会话（壳原生）：可选字段 relation——'side' 标记旁支（侧栏列表不收，
    // 升入 A05 会话列表=转正 PATCH {relation:'primary'}），校验同 fork 面的
    // THREAD_RELATIONS 闭集；旧字段语义零变化（probe-b2-a4 66 checks 兜底）
    const THREAD_RELATIONS_PATCH = ['primary', 'fork', 'side'];
    if (body?.relation !== undefined && !THREAD_RELATIONS_PATCH.includes(body.relation)) {
      throw new RuntimeApiError('validation_error', `invalid thread relation: ${String(body.relation)}`, 400);
    }
    // #165 S4.1 ③：阻断仍有待执行工作的换案——strict running 或 FIFO pending
    // 在场时案件改绑具名 409（跨案用新空对话与新范围；办案线程只允许同案上下文）
    const caseChange = body?.caseId !== undefined;
    if (caseChange) {
      const busy = store.runningTurnOfThread(m.params.id!) || store.pendingTurnsOfThread(m.params.id!).length > 0;
      if (busy) {
        throw new RuntimeApiError('turn_in_progress', `thread ${m.params.id} has active or queued turns - case rebinding is blocked until they finish (use a new conversation for another case)`, 409);
      }
    }
    const updated = store.updateThread(m.params.id!, {
      ...(typeof body?.title === 'string' ? { title: body.title } : {}),
      ...(body?.status === 'idle' || body?.status === 'archived' ? { status: body.status } : {}),
      ...(body?.mode === 'agent' || body?.mode === 'plan' ? { mode: body.mode } : {}),
      // C3 剩余·乙批 M11 chats:setCase（port-plan §5.3 M11）：可选字段 caseId，
      // string 关联 / null 清除；旧字段语义零变化（probe-b2-a4 66 checks 兜底）
      ...(body?.caseId === null || typeof body?.caseId === 'string' ? { case_id: body.caseId === null ? null : body.caseId.trim() || null } : {}),
      // #98：relation 直改（壳转正/旁支标记的唯一面；既有 PATCH 路由零新路由）
      ...(body?.relation !== undefined ? { relation: body.relation } : {}),
    });
    if (!updated) throw { code: 'not_found', message: 'thread not found' } as any;
    bus.emit(updated.id, 'thread_updated', { title: updated.title, status: updated.status });
    return toContractThread(updated);
  });

  router.delete('/v1/threads/:id', (_req, m) => {
    if (!store.getThread(m.params.id!)) throw { code: 'not_found', message: 'thread not found' } as any;
    // #165 S4.1 ③：阻断仍有待执行工作的删除（strict running ∪ queued）
    const busy = store.runningTurnOfThread(m.params.id!) || store.pendingTurnsOfThread(m.params.id!).length > 0;
    if (busy) {
      throw new RuntimeApiError('turn_in_progress', `thread ${m.params.id} has active or queued turns - deletion is blocked until they finish`, 409);
    }
    store.deleteThread(m.params.id!);
    return { ok: true };
  });

  router.post('/v1/threads/:id/turns', async (_req, m, body: any) => {
    // C4 (ROADMAP B6, 2026-11-16): BOTH attachment channels are real now -
    // `attachmentIds` (reference) and `attachments` (the original
    // StartTurnRequest inline channel, contracts/turns.js:85-89: [{path,name}]).
    // The BH-21/FIX-20 named 501 is retired WITH the work order that owns the
    // attachment family (C4): content is no longer refused, it is carried.
    //   inline channel: each {path,name} ingests into the attachment store
    //   (from-file face, path-guarded) scoped to THIS thread; the produced
    //   ids join the reference channel.
    //   reference channel: every id must exist -> named 400
    //   attachment_validation_failed (never a silent drop). Scope
    //   authorization happens at turn execution (original loop semantics).
    const thread = store.getThread(m.params.id!);
    if (!thread) throw { code: 'not_found', message: `thread ${m.params.id} not found` } as any;
    // #165 S4.1 ①：稳定请求 ID 幂等接纳——重复 POST 返回原接纳记录；该键检查
    // **先于** inline 附件上传（有副作用的动作不被重试重复消费）。桌面忙时
    // 普通发送显式申请排队（queue:true）；未明确排队保留 409 语义（TurnManager）。
    const clientRequestId =
      typeof body?.clientRequestId === 'string' && body.clientRequestId.trim() ? body.clientRequestId.trim() : undefined;
    const wantsQueue = body?.queue === true;
    if (clientRequestId) {
      const existing = store.findTurnByClientRequest(m.params.id!, clientRequestId);
      if (existing) {
        const existingItem = store.listItemsOfTurn(existing.id).find((i) => i.kind === 'user_message');
        return {
          threadId: m.params.id!,
          turnId: existing.id,
          userMessageItemId: existingItem?.id ?? `item_${existing.id}_user`,
          ...(existing.status === 'queued' ? { queued: true } : {}),
          duplicate: true,
        };
      }
    }
    const inline = Array.isArray(body?.attachments) ? body.attachments : [];
    const attachmentIds: string[] = Array.isArray(body?.attachmentIds)
      ? body.attachmentIds.map((v: unknown) => String(v)).filter((v: string) => v.trim())
      : [];
    const uploadedOrphanIds: string[] = [];
    try {
      for (const entry of inline) {
        if (entry === null || typeof entry !== 'object' || typeof (entry as any).path !== 'string' || !(entry as any).path.trim()) {
          throw new RuntimeApiError('attachment_validation_failed', 'inline attachments entries must be {path,name}', 400);
        }
        const name = typeof (entry as any).name === 'string' && (entry as any).name.trim() ? (entry as any).name : (entry as any).path.split(/[\\/]/).at(-1) ?? 'attachment';
        // #165 S4.1 ①：校验授权工作区后再上传（workspace 参数/线程工作区先定，
        // 路径护栏在 upload face 内执行）
        const uploaded = await uploadAttachmentFromFileFace(ctx.attachmentStore, store, {
          name,
          sourcePath: String((entry as any).path),
          ...(typeof (entry as any).mimeType === 'string' ? { mimeType: (entry as any).mimeType } : {}),
          threadId: m.params.id!,
          ...(typeof body?.workspace === 'string' && body.workspace ? { workspace: body.workspace } : thread.workspace ? { workspace: thread.workspace } : {}),
        });
        attachmentIds.push(uploaded.id);
        uploadedOrphanIds.push(uploaded.id);
      }
      await validateTurnAttachmentIds(ctx.attachmentStore, attachmentIds);
      // A3+K1 (ROADMAP B7): the shell composer/IM command sends the model
      // selection on the turn body (AppShell sendUserMessage body.model,
      // out/renderer AppShell:4762; shell main runPrompt turnBody.model).
      // Concrete selections resolve to the catalog entry NOW (the turn row /
      // delegate see a kernel-runnable id); "auto" stays "auto" - the delegate
      // routes it per turn over the actual prompt (original resolveTurnModel
      // semantics). Absent selection -> undefined -> TurnManager falls back to
      // the thread row (its persisted resolved model / "auto" selection).
      const turnSelection = typeof body?.model === 'string' && body.model.trim() ? body.model : undefined;
      const turnModel = turnSelection === undefined
        ? undefined
        : turnSelection.trim().toLowerCase() === 'auto'
          ? 'auto'
          : resolveSelectionModel(turnSelection, ctx.modelCatalog!);
      return turns.startTurn(
        m.params.id!,
        {
          prompt: String(body?.prompt ?? ''),
          displayText: typeof body?.displayText === 'string' ? body.displayText : undefined,
          model: turnModel,
          mode: typeof body?.mode === 'string' ? body.mode : undefined,
          ...(body?.toolPolicy !== undefined ? { toolPolicy: body.toolPolicy } : {}),
          // A9 计划模式 (ROADMAP B7): the shell composer sends the reserved plan
          // context on the turn body (AppShell startTurn body.guiPlan: operation/
          // workspaceRoot/relativePath/planId/sourceRequest?/title?). Validated at
          // the TurnManager door (original GuiPlanContextSchema) - an invalid
          // context is a named 400, never a silently ignored field.
          ...(body?.guiPlan !== undefined && body?.guiPlan !== null ? { guiPlan: body.guiPlan } : {}),
          // #101 会话引用批注: the shell composer sends the quote blocks on the
          // turn body (quoted: [{sourceThread, sourceSeq, text, comment}]) -
          // validated at the TurnManager door (validateQuotedRefs), persisted on
          // the user_message item; zero new routes (I-1 untouched).
          ...(body?.quoted !== undefined && body?.quoted !== null ? { quoted: body.quoted } : {}),
          attachmentIds: attachmentIds.length > 0 ? attachmentIds : undefined,
        },
        { ...(wantsQueue ? { queue: true } : {}), ...(clientRequestId ? { clientRequestId } : {}) },
      );
    } catch (err) {
      // #165 S4.1 ①：接纳失败/重复请求清理无主临时件——本轮刚上传、未被任何
      // 接纳回合引用的 inline 附件按孤儿具名清理（引用已存在的 id 不动）。
      if (uploadedOrphanIds.length > 0) {
        const storeAny = ctx.attachmentStore as { discard?: (id: string) => Promise<unknown> } | undefined;
        let discarded = 0;
        for (const id of uploadedOrphanIds) {
          try {
            await storeAny?.discard?.(id);
            discarded += 1;
          } catch {
            /* 清理失败不掩盖原始错误；孤儿件具名留痕 */
          }
        }
        if (discarded < uploadedOrphanIds.length) {
          process.stderr.write(`[juscite runtime] ${uploadedOrphanIds.length - discarded} orphaned inline attachment(s) could not be discarded (ids: ${uploadedOrphanIds.join(',')})\n`);
        }
      }
      throw err;
    }
  });

  router.get('/v1/threads/:id/turns/:turnId', (_req, m) => {
    const turn = store.getTurn(m.params.turnId!);
    if (!turn || turn.thread_id !== m.params.id) throw { code: 'not_found', message: 'turn not found' } as any;
    // same wire shape as thread-detail turns[] entries (TurnSchema + hydrate)
    return toContractTurn(turn, store.listItemsOfTurn(turn.id));
  });

  router.post('/v1/threads/:id/turns/:turnId/interrupt', (_req, m, body: any) => {
    const discard = body?.discard === true;
    turns.interruptTurn(m.params.id!, m.params.turnId!, discard);
    return { ok: true, discard };
  });

  router.post('/v1/threads/:id/turns/:turnId/steer', (_req, m, body: any) => {
    // #165 S4.1 ⑤：绑定运行中同一回合（Pi Agent.steer 安全步边界纳入）；重复
    // 追加（同回合同载荷）幂等回执 duplicate=true 不再入队
    return turns.steerTurn(m.params.id!, m.params.turnId!, body ?? {});
  });

  // GET /v1/usage - minimal aggregate over persisted usage events (A10; the
  // events themselves are emitted per turn since the SPEC §11 usage guardrail).
  // FIX-11 last mile: ?group_by=thread must answer the ORIGINAL wire shape
  // {group_by, buckets[], totals} with snake_case fields (thread_id,
  // input_tokens, ...) - the composer usage footer + Settings token-economy
  // summary read exactly that (renderer chunk use-thread-usage-s-7Tv2Z3.js:
  // parsed.buckets.find(thread_id|key|id|label) then input_tokens/...;
  // aggregation semantics ported from the original buildThreadUsageResponse,
  // juscite-Kun版/juscite/dist/services/usage-service.js:318-347). The earlier
  // alignment-table grep missed these lazy chunks (recorded "no consumer") and
  // the shim answered its own {threads,total} camelCase shape -> parsed.buckets
  // undefined -> footer permanently 「暂无用量」.
  router.get('/v1/usage', (_req, m) => {
    const groupBy = m.query.get('group_by');
    if (groupBy && groupBy !== 'thread' && groupBy !== 'runtime') {
      // named refusal, not silent garbage - the original 400s unknown groupings
      // (usage.js:48-49); day/model are not in this build (no shell consumer)
      throw new RuntimeApiError('validation_error', `unsupported usage grouping: ${groupBy}`, 400);
    }
    if (groupBy === 'thread') {
      return buildThreadUsageGrouping(store.usageEvents());
    }
    const threadId = m.query.get('threadId') ?? undefined;
    const events = store.usageEvents(threadId ?? undefined);
    const sum = (list: typeof events) => {
      const acc = { inputTokens: 0, outputTokens: 0, reasoningTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, cost: 0, turns: 0 };
      for (const ev of list) {
        const t = (ev as any).tokens ?? {};
        acc.inputTokens += Number(t.input ?? 0);
        acc.outputTokens += Number(t.output ?? 0);
        acc.reasoningTokens += Number(t.reasoning ?? 0);
        acc.cacheReadTokens += Number(t.cache?.read ?? 0);
        acc.cacheWriteTokens += Number(t.cache?.write ?? 0);
        acc.cost += Number((ev as any).cost ?? 0);
        acc.turns += 1;
      }
      return acc;
    };
    const byThread = new Map<string, typeof events>();
    for (const ev of events) {
      const list = byThread.get(ev.threadId) ?? [];
      list.push(ev);
      byThread.set(ev.threadId, list);
    }
    return {
      threads: [...byThread.entries()].map(([id, list]) => ({ threadId: id, ...sum(list) })),
      total: sum(events),
    };
  });

  // 【批6-04（issue #18）H3 退役注记：GET /v1/workspace/status 原在本位
  // （H3 Git 集成，feature-checklist §H），业主新裁砍（issue #7 评论
  // 7046232837）——runtime 侧 git 服务（server/workspace.ts LocalWorkspace-
  // Inspector 移植）连同本路由一并退役；改稿留痕需求走文档历史形态（G6 族），
  // 不走 git。】

  // P1/P2 named stubs - decision #9 (NEXT-SESSION-PROMPT): P1 memory/
  // attachments are not in this build (skills graduated to the REAL face, D2/
  // ROADMAP B4, see the route family below); every unimplemented route answers
  // 501 not_implemented so callers never see a bare 404 (spec §2 P2 纪律)
  const stub501 = (what: string) => () => {
    throw { code: 'not_implemented', message: `${what}: implemented in a later build (named stub, spec §2/decision #9)` } as any;
  };

  // ---- A4 会话管理 (B2, ROADMAP A4 DoD): fork / goal / todos / compact /
  // resume-thread are REAL implementations. Semantics: server/thread-ops.ts
  // (ported from the original routes/threads.js + turns.js compactTurn +
  // sessions.js resumeSession). The renderer calls GET+POST+DELETE on
  // goal/todos (AppShell get/set/clearThreadGoal/Todos) - POST is the original
  // "PUT"-style mutator verb.
  // #165 S4.2 ⑩：fork 支持可选 beforeTurnId（编辑后重发分支锚——源回合之前
  // 的已提交历史建分支）；在途（queued/running）输入不入分支历史。
  router.post('/v1/threads/:id/fork', async (_req, m, body: any) =>
    forkThread(store, bus, m.params.id!, { relation: body?.relation, title: body?.title, beforeTurnId: body?.beforeTurnId }, ctx.servedModel, ctx.modelCatalog),
  );
  router.get('/v1/threads/:id/goal', (_req, m) => ({ goal: getGoal(store, m.params.id!) }));
  router.post('/v1/threads/:id/goal', (_req, m, body: any) =>
    ({ goal: setGoal(store, bus, m.params.id!, { objective: body?.objective, status: body?.status, tokenBudget: body?.tokenBudget }) }),
  );
  router.delete('/v1/threads/:id/goal', (_req, m) => ({ cleared: clearGoal(store, bus, m.params.id!) }));
  router.get('/v1/threads/:id/todos', (_req, m) => ({ todos: getTodos(store, m.params.id!) }));
  router.post('/v1/threads/:id/todos', (_req, m, body: any) => ({ todos: setTodos(store, bus, m.params.id!, { todos: body?.todos }) }));
  router.delete('/v1/threads/:id/todos', (_req, m) => ({ cleared: clearTodos(store, bus, m.params.id!) }));
  // #165 S4.2 ⑪：真实压缩原语（摘要经 compaction.summarizer = 同一 Pi 供应商
  // 流；未接缝/stub = 本地文摘回退具名）。忙线程（strict running）只记意图
  // 立即回 scheduled 接纳回执（零已实现节省），实际压缩在下一模型请求安全
  // 边界执行后另发 compaction_started/completed。
  router.post('/v1/threads/:id/compact', async (_req, m, body: any) => {
    if (store.runningTurnOfThread(m.params.id!)) {
      ctx.compaction?.schedule(m.params.id!);
      return {
        threadId: m.params.id!,
        replacedTokens: 0,
        summary: '',
        pinnedConstraints: [],
        scheduled: true,
        message: '线程有进行中的回合：压缩已接纳待处理，将在下一模型请求安全边界执行（当前零已实现节省）。',
      };
    }
    return compactThread(store, bus, m.params.id!, {
      reason: body?.reason,
      budgetTokens: body?.budgetTokens,
      ...(ctx.compaction?.summarizer ? { summarizer: ctx.compaction.summarizer } : {}),
    });
  });
  router.post('/v1/sessions/:id/resume-thread', async (_req, m, body: any) =>
    resumeThread(store, bus, m.params.id!, { workspace: body?.workspace, model: body?.model, mode: body?.mode }, ctx.servedModel, ctx.modelCatalog),
  );

  // A4/B3: local MCP tool (GUI goal/todo/create_plan/user_input + the skill
  // quartet) context resolution - the MCP local server (tools/mcp-server.ts)
  // asks here which thread a model tool call should operate on (the kernel
  // gives MCP calls no session identity).
  router.get('/v1/runtime/gui-tool-context', (_req, m) => {
    const asked = m.query.get('tool') ?? '';
    const tool = mcpContextToolNameOf(asked);
    const resolved = tool ? ctx.guiTools?.resolve(tool, store) : undefined;
    if (!resolved) throw { code: 'conflict', message: `no thread context for gui tool ${asked}` } as any;
    return resolved;
  });

  // B3-3 (internal, called by tools/mcp-server.ts): office fallback
  // eligibility. document_skill_execute marks a turn only after the trusted
  // worker reported a genuine structural limitation; request_office_fallback
  // consumes it once and grants scope:'turn'. tools/list advertises the tool
  // only while any eligibility is live (original shouldAdvertise).
  router.post('/v1/runtime/office-fallback/mark', (_req, _m, body: any) => {
    const threadId = typeof body?.threadId === 'string' ? body.threadId.trim() : '';
    const turnId = typeof body?.turnId === 'string' ? body.turnId.trim() : '';
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
    const operation = typeof body?.operation === 'string' ? body.operation.trim() : '';
    if (!threadId || !turnId || !reason) {
      throw new RuntimeApiError('validation_error', 'office fallback mark requires threadId, turnId, reason', 400);
    }
    const turn = store.getTurn(turnId);
    if (!turn || turn.thread_id !== threadId) {
      throw new RuntimeApiError('not_found', `turn ${turnId} not found on thread ${threadId}`, 404);
    }
    ctx.officeFallback!.mark(threadId, turnId, { reason, operation });
    return { marked: true, scope: 'turn' };
  });

  router.post('/v1/runtime/office-fallback/consume', (_req, _m, body: any) => {
    const threadId = typeof body?.threadId === 'string' ? body.threadId.trim() : '';
    const turnId = typeof body?.turnId === 'string' ? body.turnId.trim() : '';
    if (!threadId || !turnId) {
      throw new RuntimeApiError('validation_error', 'office fallback consume requires threadId, turnId', 400);
    }
    const turn = store.getTurn(turnId);
    if (!turn || turn.thread_id !== threadId) {
      throw new RuntimeApiError('not_found', `turn ${turnId} not found on thread ${threadId}`, 404);
    }
    const evidence = ctx.officeFallback!.consume(threadId, turnId);
    if (!evidence) return { eligible: false };
    ctx.officeFallback!.grant(threadId, turnId);
    return { eligible: true, scope: 'turn', ...evidence };
  });

  router.get('/v1/runtime/office-fallback/status', () => ({ eligible: ctx.officeFallback!.hasAnyEligible() }));

  // A6 (internal, called by tools/mcp-server.ts): the MCP executor's approval
  // interception. Asks BEFORE a tool runs under an asking policy, long-polls
  // until the shell adjudicates (POST /v1/approvals/{id}) or the TTL expires.
  // `policy` is the tool definition's own policy (auto / on-request / never):
  // auto skill tools bypass the human park under on-request/suggest, while
  // install_skill (on-request) and every never tool go through the gate.
  // The shell renderer never calls this route.
  router.post('/v1/runtime/approvals/ask', (_req, _m, body: any) =>
    askToolApproval(ctx.gate, store, bus, ctx.config.approvalPolicy ?? 'auto', {
      threadId: String(body?.threadId ?? ''),
      tool: String(body?.tool ?? ''),
      ...(body?.args !== undefined && typeof body.args === 'object' ? { args: body.args as Record<string, unknown> } : {}),
      ...(typeof body?.policy === 'string' ? { toolPolicy: body.policy } : {}),
    }),
  );

  // B6 工具结果流式 (ROADMAP B6; internal, called by tools/mcp-server.ts):
  // the executor's onUpdate callback posts here - one frame per accumulated
  // snapshot, the last one with phase:'final'. Each frame is correlated to the
  // running tool_call item by the kernel part id (callId), bounded through the
  // §11 output guard (final frame included), persisted as a streaming
  // tool_result item, and emitted as `item_updated` on the owning thread
  // (SSE live + replay; the renderer upserts tool blocks by callId). The
  // shell renderer never calls this route.
  router.post('/v1/runtime/tool-updates', (_req, _m, body: any) => toolUpdateFace(store, bus, body as ToolStreamUpdate));

  // A6 审批裁决 (ROADMAP B2/A6; semantics ported from the original
  // server/routes/approvals.js + contracts/approvals.js):
  //   body {decision:'allow'|'deny', reason?} -> 200 {approvalId,decision,status}
  //   invalid body -> 400 validation_error (zod issues carry the same fields)
  //   unknown id -> 404 not_found; already decided/expired -> 409 conflict.
  // Resolving emits approval_resolved on the owning thread (SSE replay
  // reconstructs card state) and, on deny, persists the kind:'approval' item;
  // allow releases the parked kernel tool call ('once').
  router.post('/v1/approvals/:id', (_req, m, body: any) => {
    if (body === null || typeof body !== 'object' || (body.decision !== 'allow' && body.decision !== 'deny')) {
      throw new RuntimeApiError(
        'validation_error',
        `invalid approval body: decision must be 'allow' or 'deny'`,
        400,
        [{ path: ['decision'], message: "required, one of 'allow' | 'deny'" }],
      );
    }
    const reason = body.reason !== undefined ? (typeof body.reason === 'string' ? body.reason : undefined) : undefined;
    if (body.reason !== undefined && reason === undefined) {
      throw new RuntimeApiError('validation_error', 'approval reason must be a string', 400, [{ path: ['reason'], message: 'must be a string' }]);
    }
    const approvalId = m.params.id!;
    const approval = ctx.gate.get(approvalId);
    if (!approval) throw new RuntimeApiError('not_found', `approval not found: ${approvalId}`, 404);
    if (!ctx.gate.decide(approvalId, body.decision, reason)) {
      throw new RuntimeApiError('conflict', `approval already decided: ${approvalId}`, 409);
    }
    return { approvalId, decision: body.decision, status: body.decision === 'allow' ? 'allowed' : 'denied' };
  });
  // A7 用户输入追问 (ROADMAP B2/A7; semantics ported from the original
  // server/routes/user-inputs.js + in-memory-user-input-gate.js):
  //   body {answers?:[{id,label,value}], cancelled?:boolean} ->
  //     200 {inputId, status:'submitted', answers} | {inputId, status:'cancelled'}
  //   invalid body -> 400 validation_error; unknown id -> 404 not_found;
  //   already resolved/cancelled -> 409 conflict.
  // Resolving emits user_input_resolved on the owning thread (SSE replay
  // reconstructs the form state) and releases the parked MCP tool call - the
  // kernel conversation continues in the same turn with the answers as the
  // tool output.
  const resolveUserInputRoute = (_req: any, m: any, body: any) => {
    const parsed = parseUserInputResolveBody(body);
    if (!parsed.ok) {
      throw new RuntimeApiError('validation_error', 'invalid user input body', 400, parsed.issues);
    }
    const inputId = m.params.id!;
    const pending = ctx.userInputGate.get(inputId);
    if (!pending) throw new RuntimeApiError('not_found', `user input not found: ${inputId}`, 404);
    if (!ctx.userInputGate.resolve(inputId, parsed.resolution)) {
      throw new RuntimeApiError('conflict', `user input already resolved: ${inputId}`, 409);
    }
    return {
      inputId,
      status: parsed.resolution.status,
      ...(parsed.resolution.status === 'submitted' ? { answers: parsed.resolution.answers } : {}),
    };
  };
  router.post('/v1/user-inputs/:id', resolveUserInputRoute);
  // legacy spelling (original routes/index.js:334 registered both)
  router.post('/v1/user-input/:id', resolveUserInputRoute);

  // A7 (internal, called by tools/mcp-server.ts): the MCP executor's
  // user_input / request_user_input ask. Parks a pending input on the
  // running turn (event pair + kind:'user_input' item), long-polls until the
  // shell adjudicates or the turn ends (→ cancelled). The shell renderer
  // never calls this route.
  router.post('/v1/runtime/user-inputs/ask', (_req, _m, body: any) =>
    askUserInput(ctx.userInputGate, store, bus, {
      threadId: String(body?.threadId ?? ''),
      ...(body?.prompt !== undefined ? { prompt: body.prompt } : {}),
      ...(body?.question !== undefined ? { question: body.question } : {}),
      ...(body?.message !== undefined ? { message: body.message } : {}),
      ...(body?.questions !== undefined ? { questions: body.questions } : {}),
    }),
  );
  // ---- C4 附件 (ROADMAP B6, audit named-caliber-2.md §3): the five REAL
  // attachment routes replace the decision-#9 501 stubs (original
  // routes/attachments.js wire shapes). Registration order matters (first
  // match wins): the COLLECTION-level diagnostics route registers BEFORE the
  // :id param route or `id='diagnostics'` swallows it (BH-18/FIX-17
  // discipline; the audit §3① misaligned `/v1/attachments/:id/diagnostics`
  // stub shape is retired with the family). Error semantics: no store -> 503
  // capability_unavailable; bad body / MIME mismatch / guard refusal -> 400
  // attachment_validation_failed; unknown id -> 404; scope miss -> 403
  // forbidden (/not authorized/). The original contract has NO GET list face
  // (routes/index.js registers exactly the five below) - the pre-existing
  // GET /v1/attachments stub keeps the named-501 discipline for that
  // never-contracted route.
  const attachments = () => ctx.attachmentStore;
  router.get('/v1/attachments', stub501('attachments list (not in the original attachment contract - see /v1/attachments/diagnostics)'));
  router.post('/v1/attachments', async (_req, _m, body: unknown, res) => {
    const attachment = await uploadAttachmentFace(attachments(), body);
    sendJson(res, 201, { attachment });
    return undefined;
  });
  router.post('/v1/attachments/from-file', async (_req, _m, body: unknown, res) => {
    const attachment = await uploadAttachmentFromFileFace(attachments(), store, body);
    sendJson(res, 201, { attachment });
    return undefined;
  });
  // BH-18/FIX-17: static diagnostics route must register BEFORE /v1/attachments/:id
  // (first registered match wins) or the :id param swallows it with the wrong message
  router.get('/v1/attachments/diagnostics', async () => attachmentDiagnosticsFace(attachments()));
  router.get('/v1/attachments/:id', async (_req, m) => getAttachmentMetaFace(attachments(), m.params.id!));
  router.get('/v1/attachments/:id/content', async (_req, m, _body, _res) => getAttachmentContentFace(attachments(), m.params.id!, m.query));
  // ---- C1 记忆 (ROADMAP B5): the 5 REAL memory routes replace the
  // decision-#9 501 stubs (original routes/memory.js semantics). Error
  // mapping lives in server/memory.ts: no store -> 503
  // capability_unavailable; secret content -> 400 validation_error;
  // automatic policy + low confidence/sensitive identifier -> 409 conflict
  // (confirmation_required); purge before soft delete -> 409; unknown id ->
  // 404; POST answers 201 {memory} like the original jsonResponse(..., 201).
  // GET /v1/memory/diagnostics registers before nothing that could shadow it
  // (there is no GET /v1/memory/:id face), PATCH/DELETE own their verbs.
  router.get('/v1/memory', async (_req, m) => listMemoriesFace(ctx.memoryStore, m.query));
  router.post('/v1/memory', async (_req, _m, body: unknown, res) => {
    const memory = await createMemoryFace(ctx.memoryStore, body);
    sendJson(res, 201, { memory });
    return undefined;
  });
  router.get('/v1/memory/diagnostics', async () => memoryDiagnosticsFace(ctx.memoryStore));
  router.patch('/v1/memory/:id', async (_req, m, body: unknown) => ({
    memory: await updateMemoryFace(ctx.memoryStore, m.params.id!, body),
  }));
  router.delete('/v1/memory/:id', async (_req, m) => {
    // original wire shapes: soft delete -> {memory}; ?permanent=true purge
    // -> {id, purged:true} (routes/memory.js:68-71)
    const permanent = m.query.get('permanent') === 'true';
    if (permanent) {
      return await deleteMemoryFace(ctx.memoryStore, m.params.id!, true);
    }
    return { memory: await deleteMemoryFace(ctx.memoryStore, m.params.id!, false) };
  });
  // ---- C2 知识库: retired 2026-11-24 (#120, 业主「knowledge 也要砍」) — the 14
  // REAL knowledge routes + the 6 unknown-action 501 stubs left with the
  // knowledge base (probes/probe-b5-c2-knowledge.mjs retired with them).
  // ---- D2 技能管理退役注记（技能域搬迁，2026-11-25，主-5 小木作搬迁）：
  // /v1/skills（GET）/v1/skills/refresh（POST）/v1/skills/install（POST）/
  // /v1/skills/:id（GET）四路 REAL face 随过渡件 server/skills.ts 退役——承接=
  // skills DSH 插件 /api/juscite-skills-catalog/{list,refresh,install,detail}
  // （G2 exact 路由，响应 JSON 逐字段保持 runtime 版；技能根/用户根磁盘路径
  // 不变=零数据迁移）；旧路由 404=退役实证（probe-b4-d2-skills 承接门守卫）。
  // 复建保障=git 历史。壳侧消费（Workbench skillCommands）随承接面路径重锚
  // （shared/juscite-endpoints.ts JUSCITE_SKILLS_PATH 改指插件分派行）。
  // B3: REAL tools diagnostics (was a decision-#9 501 stub). Lists the
  // kernel-registered tool ids with name/source/policy (named allow-list
  // decision), the configured MCP servers, and the live mcp capability face.
  // Under the stub delegate there is no kernel: an honest empty tool list +
  // the stub mcp face (never a fake enumeration).
  router.get('/v1/runtime/tools', async () => {
    // D3 技能注入 observability: the original toolDiagnostics() carries a
    // `skills` block (runtime-factory.js `skills: skillRuntime.diagnostics()`)
    // with lastActivations/lastInjection - the audit-named D3 face
    // (docs/audit/named-caliber-2.md §4 ③-7). 技能域搬迁（2026-11-25）：真值面
    // 改 skills DSH 插件承接——skills-bridge 插件投影（/diagnostics；挂载前
    // 诚实空形状）。
    const skills = await skillsToolDiagnosticsFace(() => ctx.dshPluginApi);
    return ctx.mcpFace
      ? { ...(await ctx.mcpFace.toolsDiagnostics()), skills }
      : {
          delegate: 'stub' as const,
          approvalPolicy: config.approvalPolicy,
          enumerated: false,
          mcp: stubMcpFace(),
          servers: [],
          allowList: {
            kind: 'named-exact' as const,
            legal: [...LEGAL_TOOL_NAMES],
            gui: [...GUI_TOOL_NAMES],
            proxy: [...MCP_PROXY_TOOL_NAMES],
            external: externalToolNames(),
            knowledge: [...KNOWLEDGE_TOOL_NAMES],
            memory: [...MEMORY_TOOL_NAMES],
            attachments: [...ATTACHMENT_TOOL_NAMES],
            firstParty: [...FIRST_PARTY_TOOL_NAMES],
            officecli: [...OFFICECLI_TOOL_IDS],
          },
          tools: [],
          skills,
        };
  });
  // ---- A3+K1 (ROADMAP B7): model face ----
  // GET /v1/runtime/models - the live upstream model list (K1 "providers:live"
  // caliber): providers as the RUNTIME's own Pi collection sees them (#165 S2
  // 换核：真源 = PiDelegate.providersFace——服务目录全条目；旧内核
  // GET /config/providers 与 codexModels 投影随旧核退役), plus the runtime
  // catalog and the /model selection mapping. Stub/未配置 -> honest empty
  // live face.
  router.get('/v1/runtime/models', async () => {
    const catalog = ctx.modelCatalog!;
    const base = {
      servedModel: ctx.servedModel,
      imageInput: modelImageInput(ctx.servedModel),
      catalog: { primary: catalog.primary, pro: catalog.pro, flash: catalog.flash, entries: catalog.entries },
      selection: { auto: 'per-turn route', pro: catalog.pro, flash: catalog.flash },
    };
    if (!ctx.modelsProviders) {
      return { ...base, configured: false, delegate: 'stub' as const, source: 'unavailable' as const, providers: [] };
    }
    try {
      const body = (await ctx.modelsProviders()) as { configured?: boolean; providers?: Array<Record<string, any>> };
      const providers = Array.isArray(body?.providers)
        ? body.providers.map((p) => ({
            id: String(p?.id ?? ''),
            name: String(p?.name ?? ''),
            models: Array.isArray(p?.models) ? p.models.map((m: unknown) => String(m)) : Object.keys(p?.models ?? {}),
          }))
        : [];
      return { ...base, configured: body?.configured === true, delegate: 'pi' as const, source: 'pi-models' as const, providers };
    } catch (err: any) {
      return {
        ...base,
        configured: false,
        delegate: 'pi' as const,
        source: 'unavailable' as const,
        providers: [],
        lastError: String(err?.message ?? err).slice(0, 300),
      };
    }
  });

  // ---- B5 external MCP face (internal; tools/mcp-server.ts calls these) ----
  // The SDK clients and their credentials live HERE, never in the kernel
  // config or the local-server environment. Catalog snapshots are sanitized
  // (no headers/env); call results pass the same approval gate as the other
  // MCP executors (policy comes from the catalog record, never the caller).
  // #122 步4（验收③=U-02 收口，2026-11-24）：目录并段——juscite-dsh 插件工具
  // 记录（dshPluginApi.toolCatalogRecords()，serverId='juscite-dsh'、
  // toolId=`juscite-dsh/<工具名>`、normalizedName=工具名=EXACT-NAME 已登记名）
  // 并入 tools 数组（provider 有/无两分支都并；响应体并段=零新路由行，I-1 零
  // 漂移）。插件工具独立于外部 MCP 配置：有插件记录时 enabled 翻 true——
  // mcp-server dynamicTools(catalog) 以 catalog.enabled+tools 为广告面，
  // tools/list 经此自然流出发零改动。
  router.get('/v1/runtime/mcp/catalog', async () => {
    const dshTools = (ctx.dshPluginApi?.toolCatalogRecords() ?? []).map((record) => ({
      toolId: `juscite-dsh/${record.name}`,
      serverId: 'juscite-dsh',
      toolName: record.name,
      normalizedName: record.name,
      description: record.description,
      inputSchema: record.inputSchema,
      policy: record.policy,
      transport: 'plugin',
      trustScope: 'juscite-plugin',
    }));
    if (!ctx.mcpProvider) {
      if (dshTools.length > 0) {
        return {
          enabled: true,
          initialized: true,
          primaryLegalSource: null,
          search: {
            enabled: false,
            mode: 'auto',
            active: false,
            indexedToolCount: dshTools.length,
            advertisedToolCount: dshTools.length,
            topKDefault: 5,
            topKMax: 10,
            minScore: 0.15,
          },
          servers: [],
          tools: dshTools,
        };
      }
      return {
        enabled: false,
        initialized: true,
        primaryLegalSource: null,
        search: {
          enabled: false,
          mode: 'auto',
          active: false,
          indexedToolCount: 0,
          advertisedToolCount: 0,
          topKDefault: 5,
          topKMax: 10,
          minScore: 0.15,
        },
        servers: [],
        tools: [],
      };
    }
    const snap = ctx.mcpProvider.catalogSnapshot();
    return dshTools.length > 0 ? { ...snap, enabled: true, tools: [...snap.tools, ...dshTools] } : snap;
  });

  router.post('/v1/runtime/mcp/call', async (_req, _m, body: any) => {
    const toolId = typeof body?.toolId === 'string' ? body.toolId.trim() : '';
    const threadId = typeof body?.threadId === 'string' ? body.threadId.trim() : '';
    const args = body?.arguments && typeof body.arguments === 'object' && !Array.isArray(body.arguments)
      ? (body.arguments as Record<string, unknown>)
      : {};
    if (!toolId) throw new RuntimeApiError('validation_error', 'mcp/call requires toolId', 400);
    if (!threadId) throw new RuntimeApiError('validation_error', 'mcp/call requires threadId', 400);
    // #122 步4（验收③=U-02 收口，2026-11-24）：juscite-dsh 前缀=插件工具分派
    // 分支——跳过 provider.ensureToolRecord（只管外部 SDK 源）与路由级前置审批
    // （防双停 U-d：ToolDecl.run=shimExecPipeline 全管线 waterfall→I-3 审批
    // park→guard→execute，审批参数取 ToolDecl.policy；路由级再 park 会产生
    // 两个 pending）→ dshHost toolsOf(...).find(name).run(args, {threadId,
    // mode:'mcp-proxy'})=U-02 生产消费证据；返回值沿用既有响应形状（output-
    // guard 截断在 mcp-server 收口侧，boundToolPayloadText）。
    if (toolId.startsWith('juscite-dsh/')) {
      const dshApi = ctx.dshPluginApi;
      if (!dshApi) throw new RuntimeApiError('not_found', `unknown MCP tool: ${toolId}`, 404);
      if (!store.getThread(threadId)) throw new RuntimeApiError('not_found', `thread ${threadId} not found`, 404);
      const toolName = toolId.slice('juscite-dsh/'.length);
      // 文书域搬迁（2026-11-25）：turnId/workspace/callId 随体透传（stdio 链
      // proxyExternalCall 从 gui-tool-context 解析的完整上下文不再在 dsh 分支
      // 截断；线程 scoped 插件工具——A7 门回环/workspace 基准/office fallback
      // 资格键——经 shimExecPipeline 进 exec）。缺省 undefined=无上下文，工具
      // 自身具名报错。
      const bodyTurnId = typeof body?.turnId === 'string' && body.turnId.trim() ? body.turnId.trim() : undefined;
      const bodyWorkspace = typeof body?.workspace === 'string' && body.workspace.trim() ? body.workspace.trim() : undefined;
      const bodyCallId = typeof body?.callId === 'string' && body.callId.trim() ? body.callId.trim() : undefined;
      const { module: dshModule, result } = await dshApi.runTool(toolName, args, {
        threadId,
        mode: 'mcp-proxy',
        ...(bodyTurnId !== undefined ? { turnId: bodyTurnId } : {}),
        ...(bodyWorkspace !== undefined ? { workspace: bodyWorkspace } : {}),
        ...(bodyCallId !== undefined ? { callId: bodyCallId } : {}),
      });
      return {
        serverId: 'juscite-dsh',
        toolName,
        toolId,
        module: dshModule,
        result,
        isError: Boolean(result && typeof result === 'object' && (result as any).isError === true),
      };
    }
    const provider = ctx.mcpProvider;
    if (!provider) {
      throw new RuntimeApiError('validation_error', 'MCP is not configured', 400);
    }
    // 批7-10 懒连接：记录缺席且 toolId 前缀恰为懒 server → 按需建连后复解析
    // （审批/调用沿同一 record，形状不变）；其余未知记录仍具名 404。
    const record = await provider.ensureToolRecord(toolId);
    if (!record) throw new RuntimeApiError('not_found', `unknown MCP tool: ${toolId}`, 404);
    if (!store.getThread(threadId)) throw new RuntimeApiError('not_found', `thread ${threadId} not found`, 404);
    const approval = await askToolApproval(ctx.gate, store, bus, config.approvalPolicy ?? 'auto', {
      threadId,
      tool: record.normalizedName,
      args,
      toolPolicy: record.policy,
    });
    if (approval.required && approval.decision !== 'allow') {
      throw new RuntimeApiError(
        'forbidden',
        `tool ${record.normalizedName} not approved (${approval.decision}) - approval ${approval.approvalId}`,
        403,
      );
    }
    let result: unknown;
    try {
      result = await provider.callTool(toolId, args);
    } catch (err) {
      // provider errors are already secret-redacted; surface as a named
      // upstream failure rather than a generic 500 with a raw message
      throw new RuntimeApiError('provider_unavailable', String((err as Error)?.message ?? err), 503);
    }
    return {
      serverId: record.serverId,
      toolName: record.toolName,
      toolId,
      result,
      isError: Boolean(result && typeof result === 'object' && (result as any).isError === true),
    };
  });

  router.post('/v1/runtime/mcp/refresh', async () => {
    if (!ctx.mcpProvider) {
      throw new RuntimeApiError('validation_error', 'MCP is not configured', 400);
    }
    return ctx.mcpProvider.refreshCatalog();
  });

  // ---- B7 工具目录变更 (ROADMAP B7 "B4: tool_catalog_changed +
  // toolCatalogFingerprint"; DoD ROADMAP.md:59; audit named-caliber-1.md §B1
  // ②-6) ---- GET /v1/runtime/tool-catalog is the fingerprint diagnostics face
  // (live union: static allow-list names + external MCP records + skills).
  // POST /v1/runtime/tool-catalog/changed is the INTERNAL face the juscite-gui
  // MCP executors (tools/mcp-server.ts, a separate process) call after their
  // refresh_skills/install_skill run - the runtime rescans ITS shared catalog
  // (cross-process same-source: the on-disk user root is the truth) then
  // syncs, carrying the executor's thread/turn attribution on the event.
  router.get('/v1/runtime/tool-catalog', async () => {
    if (ctx.toolCatalog) return ctx.toolCatalog.face();
    // 技能域搬迁（2026-11-25）：skills 段真值面改 skills DSH 插件投影
    // （skills-bridge；挂载前=空段不假发）。
    return oneShotToolCatalogFace(() => ctx.mcpProvider, () => skillsCatalogRecords(() => ctx.dshPluginApi));
  });
  router.post('/v1/runtime/tool-catalog/changed', async (_req, _m, body: any) => {
    const monitor = ctx.toolCatalog;
    if (!monitor) throw new RuntimeApiError('capability_unavailable', 'tool catalog monitor not wired', 503);
    const trigger = typeof body?.trigger === 'string' ? body.trigger.trim() : '';
    if (!(TOOL_CATALOG_TRIGGERS as readonly string[]).includes(trigger)) {
      throw new RuntimeApiError('validation_error', `changed requires trigger in ${TOOL_CATALOG_TRIGGERS.join('|')}`, 400);
    }
    const threadId = typeof body?.threadId === 'string' ? body.threadId.trim() : '';
    const turnId = typeof body?.turnId === 'string' ? body.turnId.trim() : '';
    if (threadId && !store.getThread(threadId)) throw new RuntimeApiError('not_found', `thread ${threadId} not found`, 404);
    // 技能域搬迁（2026-11-25）：refresh_skills/install_skill 的重扫面随
    // sharedSkillCatalog 退役——同语义经 skills-bridge 投影打插件 /refresh
    // （目录单例在插件；外部变更者写盘后通知，插件重扫盘上真值再入指纹）。
    // 插件未挂载=跳过重扫（指纹读现态不假发，缝懒语义同 cases/documents 桥）。
    if (trigger === 'refresh_skills' || trigger === 'install_skill') {
      const rescanned = await skillsCatalogRescan(() => ctx.dshPluginApi);
      if (!rescanned) process.stderr.write('[juscite runtime] tool-catalog changed: skills plugin rescan unavailable (face not mounted; fingerprint reads current state)\n');
    }
    return monitor.sync(trigger as ToolCatalogTrigger, {
      ...(threadId ? { threadId } : {}),
      ...(turnId ? { turnId } : {}),
    });
  });

  // ---- A8 子代理委派 (ROADMAP B7; internal, tools/mcp-server.ts calls these;
  // the renderer never does) ----
  // child-run: the delegate_task executor hands the parent attribution over
  // and WAITS for the child turn to converge. The runtime creates the child
  // thread (id === childId, parent_thread_id set, thread_created on the child
  // topic), starts the child turn through the SAME TurnManager (guardrails /
  // approval policy / skill+memory injection ride along), emits the renderer
  // child payload frames on the parent thread, and resolves with the final
  // record {childId, status, summary?, error?, usage}. Budget gates answer
  // the original named errors (403 policy_blocked disabled / 409 conflict
  // parallel or per-thread child-run cap).
  router.post('/v1/runtime/delegation/child-run', async (_req, _m, body: any) => {
    const delegation = ctx.delegation;
    if (!delegation) throw new RuntimeApiError('capability_unavailable', 'delegation runtime not wired', 503);
    const threadId = typeof body?.threadId === 'string' ? body.threadId.trim() : '';
    const prompt = typeof body?.prompt === 'string' ? body.prompt.trim() : '';
    if (!threadId || !prompt) {
      throw new RuntimeApiError('validation_error', 'child-run requires threadId and prompt', 400);
    }
    if (!store.getThread(threadId)) throw new RuntimeApiError('not_found', `thread ${threadId} not found`, 404);
    // attribution check (same discipline as approvals/ask): the run parks
    // under a RUNNING parent turn; body.turnId must be that turn
    const running = store.runningTurnOfThread(threadId);
    const turnId = typeof body?.turnId === 'string' && body.turnId.trim() ? body.turnId.trim() : running?.id;
    if (!turnId) {
      throw new RuntimeApiError('turn_not_running', `no running turn on thread ${threadId} to run a child agent for`, 409);
    }
    if (!running || running.id !== turnId) {
      throw new RuntimeApiError('turn_not_running', `turn ${turnId} is not the running turn of thread ${threadId}`, 409);
    }
    const record = await delegation.runChild({
      parentThreadId: threadId,
      parentTurnId: turnId,
      ...(typeof body?.callId === 'string' && body.callId.trim() ? { callId: body.callId } : {}),
      ...(typeof body?.label === 'string' && body.label.trim() ? { label: body.label } : {}),
      prompt,
      ...(typeof body?.workspace === 'string' && body.workspace.trim() ? { workspace: body.workspace } : {}),
      ...(typeof body?.model === 'string' && body.model.trim() ? { model: body.model } : {}),
    });
    // the executor (and the original tool provider) reads childId - the
    // record's own key is `id`; both faces carry it
    return { ...record, childId: record.id };
  });

  // diagnostics: the original DelegationRuntime.diagnostics shape
  // {enabled, active, childRuns, aggregates} (delegation-runtime.js:130-138);
  // the executor reads childRuns.length for the spawn warning, probes assert
  // the ledger.
  router.get('/v1/runtime/delegation/diagnostics', async (_req, m) => {
    if (!ctx.delegation) throw new RuntimeApiError('capability_unavailable', 'delegation runtime not wired', 503);
    const threadId = m.query.get('threadId') ?? undefined;
    return ctx.delegation.diagnostics(threadId && threadId.trim() ? threadId.trim() : undefined);
  });

  // ---- K3 Codex 账号模式退役注记（2026-11-24，业主终裁「A04 ChatGPT/Codex
  // 登录、刷新与退出——不要」，#100）：/v1/runtime/auth/* 四路由（status/
  // login/cancel/logout）随 CodexAuthManager 整体退役移除（原在第 66-69 位，
  // core 72→68）。登录面=壳 UI/壳 IPC/工具三件三通道同步砍；承接=无（纯砍除，
  // ISSUES-05 codex 回合执行器与 --auth-mode 开关不属登录面，原样保留）。

  router.post('/v1/model/generate', stub501('model generate'));
  // ---- T08 模型直调 review 退役注记（2026-11-24，业主终裁「review 职能已由
  // 独立评审代理承担」，#103）：/v1/threads/:id/review 三条 501 调试桩路由
  // （GET/POST/DELETE，spec §2 P2 具名残面）整体退役移除（原在 core 第 66-68
  // 位）。承接=无（review 职能由独立评审代理承担；壳侧 /review 命令链同批
  // 清退=同票落点列 1「通道清理」；POST /v1/model/generate 桩非本票范围原样
  // 保留）。capabilities.review 键同撤（键集 9→8）。
  // ---- I1 合规任务 (9-endpoint family, original routes/data-compliance.js) ----
  // All REAL implementations - the old wildcard 501 stubs (which also left
  // 4/5-segment paths as bare 404 and DELETE as 400) are gone. Task state and
  // worker lifecycle live in server/data-compliance.ts; the route shapes are
  // the original ones (201 create, snake_case list, SSE progress, streamed
  // download/input, Chinese 404 bodies).
  const compliance = () => ctx.dataCompliance!;

  router.get('/data-compliance/environment', async (_req, _m, _body, res) => {
    const check = await compliance().checkEnvironment();
    if (check.ok) return { ok: true, python: check.python };
    sendJson(res, 503, {
      ok: false,
      error: check.reason,
      ...(check.fix ? { fix: check.fix } : {}),
      installing: check.installing === true,
    });
    return undefined;
  });

  router.post('/data-compliance/tasks', async (req, _m, body, res) => {
    try {
      const input = await parseCreateTaskRequest(body, String(req.headers['content-type'] ?? ''));
      const created = await compliance().createTask(input);
      sendJson(res, 201, { task_id: created.taskId });
    } catch (err) {
      // original createDataComplianceTask: any refusal is 400 {error}
      sendJson(res, 400, { error: String((err as Error)?.message ?? err) });
    }
    return undefined;
  });

  router.get('/data-compliance/tasks', async () => {
    const tasks = await compliance().listTasks();
    return {
      items: tasks.map((task) => ({
        id: task.id,
        task_id: task.id,
        document_name: task.document_name,
        status: task.status,
        product_type: task.product_type,
        review_type: task.review_type,
        created_at: task.created_at,
        completed_at: task.completed_at,
        message: task.progress?.message || '',
      })),
    };
  });

  router.get('/data-compliance/tasks/:id', async (_req, m, _body, res) => {
    const task = await compliance().getTask(m.params.id!);
    if (!task) {
      sendJson(res, 404, { error: '任务不存在' });
      return undefined;
    }
    return compliance().createResultResponse(task);
  });

  router.delete('/data-compliance/tasks/:id', async (_req, m, _body, res) => {
    const ok = await compliance().deleteTask(m.params.id!);
    if (!ok) {
      sendJson(res, 404, { error: '任务不存在或无法删除' });
      return undefined;
    }
    return { ok: true };
  });

  router.get('/data-compliance/tasks/:id/progress', (req, m, _body, res) => {
    // SSE takeover: original streamProgress sends {status,progress} frames
    // every 500ms and closes on completed/failed (missing task -> one error
    // frame, then close - never a hanging connection).
    initSseResponse(res);
    const stream = compliance().streamProgress(m.params.id!);
    res.on('close', () => stream.destroy());
    stream.pipe(res);
    return undefined;
  });

  router.get('/data-compliance/tasks/:id/files/:fileKey', (_req, m, _body, res) => {
    const mapping = compliance().resolveFilePath(m.params.id!, m.params.fileKey!);
    if (!mapping) {
      sendJson(res, 404, { error: '文件不存在' });
      return undefined;
    }
    res.writeHead(200, {
      'content-type': complianceDownloadContentType(mapping.path),
      'content-disposition': `attachment; filename="${encodeURIComponent(mapping.filename)}"`,
    });
    createReadStream(mapping.path).on('error', () => res.destroy()).pipe(res);
    return undefined;
  });

  router.get('/data-compliance/tasks/:id/input', (_req, m, _body, res) => {
    const info = compliance().getInputFileReadStream(m.params.id!);
    if (!info) {
      sendJson(res, 404, { error: '文件不存在' });
      return undefined;
    }
    res.writeHead(200, {
      'content-type': info.contentType,
      'content-disposition': `inline; filename="${encodeURIComponent(info.filename)}"`,
    });
    info.stream.on('error', () => res.destroy()).pipe(res);
    return undefined;
  });

  // Internal raw task-state face for tools/data-compliance-tool.ts (the public
  // GET above intentionally returns the original createResultResponse shape,
  // which does not carry result file paths; the MCP executor needs them to
  // report downloadable artifacts exactly like the original in-process tool).
  router.get('/v1/runtime/data-compliance/tasks/:id', async (_req, m) => ({
    task: await compliance().getTask(m.params.id!),
  }));

  // B3-4 compress_context (internal, called by tools/mcp-server.ts): the
  // model-facing tool's carrier. #165 S4.2 ⑪：共用同一应用压缩原语
  // （compactThread；摘要经 compaction.summarizer = 同一 Pi 供应商流）。忙时
  // 工具只记意图立即回 scheduled（零已实现节省；实际压缩在下一模型请求安全
  // 边界执行——避免同一回合等自身 idle）；兼容面保留 mode/keep_recent/数字型
  // replaced_tokens；kernel_folded 随旧核清退（§6.1 行3）。The renderer never
  // calls this route.
  router.post('/v1/runtime/compress-context', async (_req, _m, body: any) => {
    const threadId = typeof body?.threadId === 'string' ? body.threadId.trim() : '';
    if (!threadId) throw new RuntimeApiError('validation_error', 'compress-context requires threadId', 400);
    if (!store.getThread(threadId)) throw new RuntimeApiError('not_found', `thread ${threadId} not found`, 404);
    const mode = body?.mode === 'aggressive' || body?.mode === 'force' || body?.mode === 'normal' ? body.mode : 'normal';
    const rawKeepRecent = body?.keep_recent ?? body?.keepRecent;
    let keepRecent: number;
    if (rawKeepRecent !== undefined) {
      if (typeof rawKeepRecent !== 'number' || !Number.isFinite(rawKeepRecent)) {
        throw new RuntimeApiError('validation_error', 'keep_recent must be a number', 400);
      }
      keepRecent = Math.max(1, Math.min(20, Math.floor(rawKeepRecent)));
    } else {
      keepRecent = mode === 'aggressive' ? 2 : mode === 'force' ? 1 : 4;
    }
    // 忙时（本回合运行中调用自身）只记意图立即回 scheduled——不等待自身 idle
    if (store.runningTurnOfThread(threadId)) {
      ctx.compaction?.schedule(threadId);
      return {
        replaced_tokens: 0,
        estimated_cost_savings_usd: 0,
        estimated_cost_savings_cny: 0,
        mode_used: mode,
        items_compacted: 0,
        message: '本回合仍在进行：压缩意图已接纳，将在下一模型请求安全边界用已提交前缀执行（当前零已实现节省）。',
        scheduled: true,
      };
    }
    const compacted = await compactThread(store, bus, threadId, {
      reason: `compress_context tool invoked by agent (mode=${mode}, keepRecent=${keepRecent})`,
      keepRecent,
      ...(ctx.compaction?.summarizer ? { summarizer: ctx.compaction.summarizer } : {}),
    });
    const itemsCompacted = compacted.sourceItemIds?.length ?? 0;
    if (compacted.replacedTokens <= 0) {
      return {
        replaced_tokens: 0,
        estimated_cost_savings_usd: 0,
        estimated_cost_savings_cny: 0,
        mode_used: mode,
        items_compacted: 0,
        message: '上下文较短，无需压缩。',
      };
    }
    const cost = estimateInputTokenCost(ctx.servedModel, compacted.replacedTokens);
    return {
      replaced_tokens: compacted.replacedTokens,
      estimated_cost_savings_usd: cost?.costUsd ?? 0,
      estimated_cost_savings_cny: cost?.costCny ?? 0,
      mode_used: mode,
      items_compacted: itemsCompacted,
      message:
        `已完成压缩：${itemsCompacted} 条对话记录被替换为摘要，节省约 ${compacted.replacedTokens} 个输入 token，` +
        `预估节省 $${(cost?.costUsd ?? 0).toFixed(6)} USD / ¥${(cost?.costCny ?? 0).toFixed(4)} CNY。` +
        (cost ? '' : '（未配置该模型的价目表，成本节省按 0 计）'),
    };
  });
}

/** One usage event = one finished assistant message (delegate emits under the
 * message.updated finish guard), so each event contributes turns:1 - same
 * counting the original UsageCounter applies per record. */
interface UsageBucketCounters {
  thread_id: string;
  input_tokens: number;
  output_tokens: number;
  reasoning_tokens: number;
  cached_tokens: number;
  cache_miss_tokens: number;
  total_tokens: number;
  cost_usd: number;
  cost_cny: number;
  cache_savings_usd: number;
  cache_savings_cny: number;
  token_economy_savings_tokens: number;
  token_economy_savings_usd: number;
  token_economy_savings_cny: number;
  turns: number;
}

function emptyUsageBucket(threadId: string): UsageBucketCounters {
  return {
    thread_id: threadId,
    input_tokens: 0,
    output_tokens: 0,
    reasoning_tokens: 0,
    cached_tokens: 0,
    cache_miss_tokens: 0,
    total_tokens: 0,
    cost_usd: 0,
    cost_cny: 0,
    cache_savings_usd: 0,
    cache_savings_cny: 0,
    token_economy_savings_tokens: 0,
    token_economy_savings_usd: 0,
    token_economy_savings_cny: 0,
    turns: 0,
  };
}

/** FIX-11: original GET /v1/usage?group_by=thread wire shape over the persisted
 * kind='usage' events (each carries the flat tokens/cost mirror). Events carry
 * no CNY/savings sources in this build -> those counters stay honest 0 (the
 * renderer treats 0 as absent; cost falls back to USD*7.2 client-side). */
function buildThreadUsageGrouping(events: { threadId: string }[]) {
  const buckets = new Map<string, UsageBucketCounters>();
  for (const ev of events) {
    const bucket = buckets.get(ev.threadId) ?? emptyUsageBucket(ev.threadId);
    const t = ((ev as { tokens?: unknown }).tokens ?? {}) as { input?: unknown; output?: unknown; reasoning?: unknown; cache?: { read?: unknown; write?: unknown } };
    const input = Number(t.input ?? 0);
    const output = Number(t.output ?? 0);
    bucket.input_tokens += input;
    bucket.output_tokens += output;
    bucket.reasoning_tokens += Number(t.reasoning ?? 0);
    bucket.cached_tokens += Number(t.cache?.read ?? 0);
    bucket.cache_miss_tokens += Number(t.cache?.write ?? 0);
    bucket.total_tokens += input + output;
    bucket.cost_usd += Number((ev as { cost?: unknown }).cost ?? 0);
    bucket.turns += 1;
    buckets.set(ev.threadId, bucket);
  }
  // original finalizeCacheRate: events always report numeric cache read/write
  // (hasCacheTelemetry), rate null when there was no cache traffic at all
  const finalize = (b: UsageBucketCounters) => {
    const cacheTotal = b.cached_tokens + b.cache_miss_tokens;
    return { ...b, cache_hit_rate: cacheTotal > 0 ? b.cached_tokens / cacheTotal : null };
  };
  const finalized = [...buckets.values()]
    .map(finalize)
    .sort((a, b) => b.total_tokens - a.total_tokens || a.thread_id.localeCompare(b.thread_id));
  const totals = finalized.reduce<UsageBucketCounters & { cache_hit_rate: number | null; thread_count: number }>((acc, b) => {
    acc.input_tokens += b.input_tokens;
    acc.output_tokens += b.output_tokens;
    acc.reasoning_tokens += b.reasoning_tokens;
    acc.cached_tokens += b.cached_tokens;
    acc.cache_miss_tokens += b.cache_miss_tokens;
    acc.total_tokens += b.total_tokens;
    acc.cost_usd += b.cost_usd;
    acc.cost_cny += b.cost_cny;
    acc.cache_savings_usd += b.cache_savings_usd;
    acc.cache_savings_cny += b.cache_savings_cny;
    acc.token_economy_savings_tokens += b.token_economy_savings_tokens;
    acc.token_economy_savings_usd += b.token_economy_savings_usd;
    acc.token_economy_savings_cny += b.token_economy_savings_cny;
    acc.turns += b.turns;
    return acc;
  }, { ...finalize(emptyUsageBucket('')), thread_count: finalized.length });
  return { group_by: 'thread', buckets: finalized, totals };
}
