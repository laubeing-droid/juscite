/**
 * DSH 插件宿主侧（批2-01 架-1 + 架-3 审批兼容面 + 架-4 manifest 声明式装配；
 * 批7-03 hub 柜台全开 + wire 边界具名化）。
 *
 * 职责链（issue #1 范围句逐件对应 + issue #21 业主令）：
 *   1. cordis 运行时（本目录 context.ts hub）+ DSH 服务键 shim 子集
 *      （tools/approval/commands/events 四键 + contract §3.2 直映键 + 批7-03
 *      G 族柜台键 webServer/connection/storageDomain/workingDirectory——插件面
 *      唯一入口=ctx，铁律 3⑤）；
 *   2. `dsh` manifest 读取 + patch 行翻译为 ModuleHost 注册（wire/manifest.ts +
 *      wire/patch-dialect.ts；每个 patch 行 → 一个 juscite.bridge.<名>
 *      RuntimeModule 四件套）——wire 边界具名化：协议升级只改 wire/ 一处；
 *   3. defineTool → ToolDecl 翻译（wire/translate.ts）+ 执行管线：tools/pre-execute
 *      waterfall → I-3 审批门（askToolApproval，同一 parking/TTL，fail-closed）
 *      → tools.guard 单调拒绝终审（G6，批7-03）→ execute（架-3；DSH approval
 *      闭集 allowed-once|rejected|cancelled|unavailable 映射，只 allowed-once 放行）；
 *   4. 声明式装配清单（plugins.json；架-4，原 #23 并入）+ serve-entry 接线；
 *   5. 批7-03：柜台背书面（counter.ts：路由表/连接表/域存储/工作目录/审计簿）
 *      + 每键审计日志点（audit 闭包注入 hub）。
 *
 * 装配语义（DSH profile/bundle 层对照，官方 architecture/boot 文档口径）：
 *   - 清单缺失 = 不挂任何插件（面休眠，与 MCP config 同姿态）；清单坏 = 具名
 *     失败；单插件失败 = 具名报告该插件 failed，其余继续（module-contract §2.2
 *     同构）；
 *   - 随包插件：装配时预置普通 shim 文件，本 runtime 资源根的直接子包就地加载；
 *     声明依赖仍验当前锁闭包。代码资源不进入退役时删除的 stagedDirs。
 *   - 外部插件 staging：拷贝包目录 + junction 进驻 vendor-name shim 包
 *     （@deepseek-ai/dsh-tools / schemastery / dsh-user-questions）→ 裸名 import
 *     可解析（宿主不携带 DeepSeek 私有包；P1-HOST-API §5.4 路线 A「复制」同构）；
 *   - 行 config 校验：插件自带 schemastery Config（本仓 shim 构建图）→
 *     Config.parse；无 Config → 原样传递。ModuleHost 的 JSON Schema Config 面
 *     不承载 DSH config（载体差异，module-contract §1.7；adapted module 声明
 *     无 Config、行 config 走闭包——不是静默绕过，是显式分层）。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { copyFile as copyFileAsync, readdir as readdirAsync } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { setImmediate } from 'node:timers/promises';
import type { EventBus } from '../../server/events.js';
import type { Store } from '../../store/db.js';
import { RuntimeApiError } from '../../contract/types.js';
import type { ApprovalGate } from '../../server/approval-gate.js';
import { askToolApproval, assertToolApprovalOwner } from '../../server/approval-gate.js';
import type { UserInputGate } from '../../server/user-input-gate.js';
import { askUserInput } from '../../server/user-input-gate.js';
import { Router } from '../../server/router.js';
import { requestCredentials } from '../../server/request-context.js';
import { ModuleHost, ServiceRegistry } from '../registry.js';
import type { ModuleContext, RuntimeModule, ServiceKey } from '../module.js';
import { DshBridgeError, bridgeCodeOf } from './errors.js';
import { DshPluginContext, type DshApprovalOutcome, type DshCommandRecord, type DshContextServices, type DshDocumentChatFace, type DshDocumentSnapshot, type DshPreExecuteDecision, type DshQuestionsAnswer, type DshToolGuard, type WaterfallEntry } from './context.js';
import { randomUUID } from 'node:crypto';
import { clientEntryOf, patchPathsOf, platformSupported, readBundleManifest, readPatchRows, type DshPackageManifestLite } from './wire/manifest.js';
import type { PatchRow } from './wire/patch-dialect.js';
import { buildExec, dshToolPolicyOf, translateDefineTool, type DshToolDefinition } from './wire/translate.js';
import { createDshPluginContext, mappedServiceKeys } from './wire/ctx-factory.js';
import { DshAuditLog, DshConnectionFetchTable, DshStorageDomains, DshWebServerTable, DshWorkingDirectoryStore, type DshConnectionFetchRouteRecord, type DshWebRouteRecord } from './counter.js';

// ---------------------------------------------------------------------------
// 类型（挂载报告面）
// ---------------------------------------------------------------------------

export interface DshToolReport {
  name: string;
  module: string;
  notes: string[];
}

/** #122 步4（验收③=U-02 收口）：模型目录面的插件工具记录（dshToolCatalogRecords
 * 投影；http-server /v1/runtime/mcp/catalog 并段时补 serverId/toolId/
 * normalizedName 三个目录面字段——工具名即 EXACT-NAME 已登记名）。 */
export interface DshCatalogToolRecord {
  /** 归属模块 id（`juscite.bridge.<行id>`）。 */
  module: string;
  /** 工具名（EXACT-NAME，与 registerExternalToolNames 登记名精确一致）。 */
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  policy: 'auto' | 'on-request' | 'never';
}

export interface DshPluginReport {
  /** `juscite.bridge.<名>`（§1.4 第三方命名空间；ModuleHost 内的稳定 id）。 */
  module: string;
  /** 插件自报名（如 tool-ask-user）与来源行。 */
  plugin: string;
  rowId?: string;
  sourceDir: string;
  status: 'started' | 'failed' | 'skipped';
  reason?: string;
  tools: DshToolReport[];
  commands: DshCommandRecord[];
  /** shim 级注记（有损项/残项；具名不静默）。 */
  notes: string[];
}

export interface DshMountReport {
  started: DshPluginReport[];
  failed: DshPluginReport[];
  skipped: DshPluginReport[];
}

/** 批4-01（issue #4 项 1，L2 壳 slots）：client 半端清单项（与
 * http-server DshClientBundleEntry 同形；宿主侧定义避免 server↔host 互相 import）。 */
export interface DshClientBundleEntry {
  plugin: string;
  file: string;
  platform?: string;
}

// ---------------------------------------------------------------------------
// 装配清单（架-4；原 #23 并入本票）
// ---------------------------------------------------------------------------

export interface DshPluginManifestEntry {
  /** 插件包目录（绝对路径，或相对清单文件所在目录）。 */
  source: string;
  /** 行 config 的清单层覆盖（DSH 同 id 整行替换语义：给即整行替换）。 */
  config?: Record<string, unknown>;
  disabled?: boolean;
}

export interface DshPluginsManifest {
  version: 1;
  plugins: DshPluginManifestEntry[];
}

/** 缺省清单路径：<dataDir>/dsh-plugins/plugins.json。 */
export function defaultPluginsManifestPath(dataDir: string): string {
  return join(dataDir, 'dsh-plugins', 'plugins.json');
}

/**
 * 读装配清单（架-4）。缺失 = 空清单（面休眠；与 MCP config 同姿态）；
 * 坏 = 具名失败（fail closed，不静默跳过）。
 */
export function loadPluginsManifest(manifestPath: string): DshPluginsManifest {
  if (!existsSync(manifestPath)) {
    return { version: 1, plugins: [] };
  }
  let raw: string;
  try {
    raw = readFileSync(manifestPath, 'utf8');
  } catch (err) {
    throw new DshBridgeError('bridge_bad_manifest', `cannot read plugins manifest ${manifestPath}: ${String((err as Error)?.message ?? err)}`);
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (err) {
    throw new DshBridgeError('bridge_bad_manifest', `plugins manifest ${manifestPath} is not valid JSON: ${String((err as Error)?.message ?? err)}`);
  }
  const m = json as DshPluginsManifest;
  if (m?.version !== 1 || !Array.isArray(m?.plugins)) {
    throw new DshBridgeError('bridge_bad_manifest', `plugins manifest ${manifestPath} must be {version:1, plugins:[...]}`);
  }
  for (const entry of m.plugins) {
    if (typeof entry?.source !== 'string' || !entry.source.trim()) {
      throw new DshBridgeError('bridge_bad_manifest', `plugins manifest ${manifestPath}: every entry needs a source`);
    }
  }
  return m;
}

// ---------------------------------------------------------------------------
// DshPluginHost
// ---------------------------------------------------------------------------

/** P03-W06：宿主文档会话只需要的 TurnManager 窄口（复用现有 TurnManager 与授权）。 */
export interface DocumentTurnPort {
  startTurn(threadId: string, params: Parameters<import('../../delegate/turn-manager.js').TurnManager['startTurn']>[1], options?: Parameters<import('../../delegate/turn-manager.js').TurnManager['startTurn']>[2]): { turnId: string };
  interruptTurn(threadId: string, turnId: string, discard?: boolean, reason?: import('../../delegate/turn-manager.js').InterruptReason): void;
}

/** P03-W06：文书专属会话宿主入口实现（host.ts 导出，serve-entry 与 absorb-rig
 * 共用同一实现；宿主生成 thread id 并按 documentId 授权绑定；通用入口隔离）。 */
export function createDocumentChatHost(deps: { store: Store; turns: DocumentTurnPort }): DshDocumentChatFace {
  const { store, turns } = deps;
  const fail: (code: string, message: string, status: number) => never = (code, message, status) => {
    const error = Object.assign(new Error(message), { code, status, docsStatus: status });
    throw error;
  };
  const documentIdOf = (value: unknown): string => {
    if (typeof value !== 'string' || !value.trim() || value.length > 200) fail('validation_error', 'documentId is required', 400);
    return value.trim();
  };
  const threadIdOf = (value: unknown): string => {
    if (typeof value !== 'string' || !value.trim() || value.length > 200) fail('validation_error', 'threadId is required', 400);
    return value.trim();
  };
  const boundThread = (documentId: string, threadId: string) => {
    const thread = store.getThread(threadId);
    if (!thread) fail('not_found', 'document thread not found', 404);
    if (thread.scope !== 'document') fail('forbidden', 'document_thread_forbidden: 目标不是文书专属会话', 403);
    if (thread.document_id !== documentId) fail('forbidden', 'document_thread_forbidden: 会话与文书绑定不匹配', 403);
    return thread;
  };
  const snapshotOf = (documentId: string, input: unknown): DshDocumentSnapshot | undefined => {
    if (input === undefined || input === null) return undefined;
    if (typeof input !== 'object' || Array.isArray(input)) fail('validation_error', 'invalid_document_context', 400);
    const value = input as Record<string, unknown>;
    if (typeof value.documentId !== 'string' || value.documentId !== documentId) fail('forbidden', 'document_context_binding_mismatch', 403);
    if (!Number.isSafeInteger(value.revision) || Number(value.revision) < 1) fail('validation_error', 'invalid_document_context_revision', 400);
    if (typeof value.text !== 'string') fail('validation_error', 'invalid_document_context_text', 400);
    if (value.title !== undefined && typeof value.title !== 'string') fail('validation_error', 'invalid_document_context_title', 400);
    let frozenReferences: Array<{ anchorId?: string; start: number; end: number; text: string }> | undefined;
    if ((value as { frozenReferences?: unknown }).frozenReferences !== undefined) {
      const rawRefs = (value as { frozenReferences?: unknown }).frozenReferences;
      if (!Array.isArray(rawRefs) || rawRefs.length > 8) fail('validation_error', 'invalid_document_context_frozen_references', 400);
      let total = 0;
      frozenReferences = rawRefs.map((raw) => {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('validation_error', 'invalid_frozen_reference', 400);
        const ref = raw as { anchorId?: unknown; start?: unknown; end?: unknown; text?: unknown };
        if (typeof ref.text !== 'string' || !ref.text || ref.text.length > 24000) fail('validation_error', 'invalid_frozen_reference_text', 400);
        if (!Number.isSafeInteger(ref.start) || !Number.isSafeInteger(ref.end) || Number(ref.start) < 0 || Number(ref.end) <= Number(ref.start)) fail('validation_error', 'invalid_frozen_reference_range', 400);
        if (ref.anchorId !== undefined && (typeof ref.anchorId !== 'string' || !ref.anchorId.trim() || ref.anchorId.length > 200)) fail('validation_error', 'invalid_frozen_reference_anchor', 400);
        total += ref.text.length;
        if (total > 200000) fail('validation_error', 'invalid_document_context_frozen_references', 400);
        return { ...(typeof ref.anchorId === 'string' ? { anchorId: ref.anchorId.trim() } : {}), start: Number(ref.start), end: Number(ref.end), text: ref.text };
      });
    }
    return {
      documentId, revision: Number(value.revision), text: value.text,
      ...(typeof value.title === 'string' ? { title: value.title } : {}),
      ...(value.contentComplete === false ? { contentComplete: false } : {}),
      ...(frozenReferences ? { frozenReferences } : {}),
    };
  };
  return {
    async createThread(input) {
      if (!input || typeof input !== 'object') fail('validation_error', 'input required', 400);
      const documentId = documentIdOf((input as { documentId?: unknown }).documentId);
      const id = `thread_${randomUUID()}`;
      const title = typeof (input as { title?: unknown }).title === 'string' && String((input as { title?: unknown }).title).trim()
        ? String((input as { title?: unknown }).title).trim().slice(0, 120) : '文书对话';
      store.createThread({ id, title, status: 'idle', mode: 'agent', scope: 'document', document_id: documentId } as Parameters<Store['createThread']>[0]);
      return { ok: true as const, threadId: id };
    },
    async read(input) {
      if (!input || typeof input !== 'object') fail('validation_error', 'input required', 400);
      const documentId = documentIdOf((input as { documentId?: unknown }).documentId);
      const threadId = threadIdOf((input as { threadId?: unknown }).threadId);
      const thread = boundThread(documentId, threadId);
      const running = store.runningTurnOfThread(thread.id);
      const pending = store.pendingTurnsOfThread(thread.id);
      const turns = store.listTurnsOfThread(thread.id).map((turn) => {
        let document: { documentId: string; revision: number; title?: string; contentComplete: boolean } | undefined;
        if (turn.document_meta) {
          try {
            const meta = JSON.parse(turn.document_meta) as Record<string, unknown>;
            if (typeof meta.documentId === 'string' && typeof meta.revision === 'number') {
              document = { documentId: meta.documentId, revision: meta.revision,
                ...(typeof meta.title === 'string' ? { title: meta.title } : {}),
                contentComplete: meta.contentComplete !== false };
            }
          } catch { /* corrupt meta degrades to absent */ }
        }
        const items = store.listItemsOfTurn(turn.id).map((item) => ({
          id: item.id, turnId: item.turnId, kind: item.kind,
          ...(item.role ? { role: item.role } : {}),
          ...(item.status ? { status: item.status } : {}),
          ...(typeof item.text === 'string' ? { text: item.text } : {}),
          ...(typeof item.displayText === 'string' ? { displayText: item.displayText } : {}),
          ...(typeof item.message === 'string' ? { message: item.message } : {}),
        }));
        return { id: turn.id, status: turn.status, ...(turn.error ? { error: turn.error } : {}),
          ...(turn.mode ? { mode: turn.mode } : {}), ...(document ? { document } : {}), items };
      });
      return { ok: true as const, threadId: thread.id, documentId, status: running ? 'running' : pending.length > 0 ? 'queued' : thread.status, turns };
    },
    async turn(input) {
      if (!input || typeof input !== 'object') fail('validation_error', 'input required', 400);
      const documentId = documentIdOf((input as { documentId?: unknown }).documentId);
      const threadId = threadIdOf((input as { threadId?: unknown }).threadId);
      boundThread(documentId, threadId);
      const prompt = (input as { prompt?: unknown }).prompt;
      if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 20_000) fail('validation_error', 'prompt is required (<=20,000 chars)', 400);
      const displayText = typeof (input as { displayText?: unknown }).displayText === 'string' ? (input as { displayText: string }).displayText : prompt;
      const snapshot = snapshotOf(documentId, (input as { documentContext?: unknown }).documentContext);
      // P13-W152 M016：定点改稿只允许当前文档动作的真实工具子集；其他情况固定 none。
      const requestedPolicy = (input as { toolPolicy?: unknown }).toolPolicy;
      if (requestedPolicy !== undefined && requestedPolicy !== 'none') {
        const allow = (requestedPolicy as { allow?: unknown })?.allow;
        if (!snapshot || !Array.isArray(allow) || !allow.length || allow.some(name => name !== 'docx_read' && name !== 'docx_edit')) {
          fail('validation_error', 'document_turn_tools_forbidden', 400);
        }
      }
      const toolPolicy = requestedPolicy === undefined ? 'none' : requestedPolicy as 'none' | { allow: string[] };
      try {
        const started = turns.startTurn(threadId, {
          prompt, displayText, mode: 'agent', toolPolicy, memoryPolicy: 'none',
          ...(snapshot ? { documentContext: snapshot } : {}),
        }, { queue: false });
        return { ok: true as const, turnId: started.turnId };
      } catch (error) {
        const err = error as { status?: number; message?: string; code?: string };
        if (typeof err.status === 'number') {
          throw Object.assign(new Error(err.message ?? 'document turn rejected'), { code: err.code, status: err.status, docsStatus: err.status });
        }
        throw error;
      }
    },
    async interrupt(input) {
      if (!input || typeof input !== 'object') fail('validation_error', 'input required', 400);
      const documentId = documentIdOf((input as { documentId?: unknown }).documentId);
      const threadId = threadIdOf((input as { threadId?: unknown }).threadId);
      boundThread(documentId, threadId);
      const turnId = typeof (input as { turnId?: unknown }).turnId === 'string' ? (input as { turnId: string }).turnId.trim() : '';
      if (!turnId) fail('validation_error', 'turnId is required', 400);
      const turn = store.getTurn(turnId);
      if (!turn || turn.thread_id !== threadId) fail('not_found', 'turn not found on document thread', 404);
      const allowed = new Set(['user-stop', 'disposed', 'guardrail-timeout', 'replaced']);
      const reason = typeof (input as { reason?: unknown }).reason === 'string' && allowed.has((input as { reason: string }).reason)
        ? (input as { reason: 'user-stop' | 'disposed' | 'guardrail-timeout' | 'replaced' }).reason : 'user-stop';
      try {
        turns.interruptTurn(threadId, turnId, false, reason);
      } catch (error) {
        const err = error as { status?: number; message?: string; code?: string };
        if (typeof err.status === 'number') {
          throw Object.assign(new Error(err.message ?? 'document turn interrupt rejected'), { code: err.code, status: err.status, docsStatus: err.status });
        }
        throw error;
      }
      return { ok: true as const };
    },
    async clear(input) {
      if (!input || typeof input !== 'object') fail('validation_error', 'input required', 400);
      const documentId = documentIdOf((input as { documentId?: unknown }).documentId);
      const threadId = threadIdOf((input as { threadId?: unknown }).threadId);
      boundThread(documentId, threadId);
      if (store.runningTurnOfThread(threadId) || store.pendingTurnsOfThread(threadId).length > 0) {
        fail('conflict', 'document_thread_busy: 有进行中回合时不能清空对话', 409);
      }
      const cleared = store.listTurnsOfThread(threadId).length;
      store.clearThreadConversation(threadId);
      return { ok: true as const, cleared };
    },
    async events(input) {
      if (!input || typeof input !== 'object') fail('validation_error', 'input required', 400);
      const documentId = documentIdOf((input as { documentId?: unknown }).documentId);
      const threadId = threadIdOf((input as { threadId?: unknown }).threadId);
      const thread = boundThread(documentId, threadId);
      const rawSince = (input as { sinceSeq?: unknown }).sinceSeq;
      const sinceSeq = rawSince === undefined || rawSince === null ? 0 : Number(rawSince);
      if (!Number.isSafeInteger(sinceSeq) || sinceSeq < 0) fail('validation_error', 'sinceSeq must be a non-negative integer', 400);
      const events = store.eventsSince(thread.id, sinceSeq) as unknown as Array<Record<string, unknown>>;
      return { ok: true as const, threadId: thread.id, documentId, events };
    },
  };
}

export interface DshPluginHostOptions {
  assertOutbound?: (domain: string) => void;
  keychain?: import('../../server/keychain-bridge.js').HostKeychainFace;
  dataDir: string;
  store: Store;
  bus: EventBus;
  gate: ApprovalGate;
  userInputGate: UserInputGate;
  /** 运行时审批策略（A6 口径：auto/on-request/suggest/untrusted）。 */
  approvalPolicy: string;
  /** 平台判定（缺省按 process.platform）。 */
  platform?: string;
  /** G8 缺省工作目录（缺省 process.cwd()；上游 Config.defaultDirectory 同款）。 */
  defaultWorkingDirectory?: string;
  /** 工具名/策略出线（serve-entry 传 registerExternalToolNames 系；探针可传 spy）。 */
  registerToolNames?: (names: readonly string[]) => void;
  registerToolPolicies?: (policies: ReadonlyMap<string, 'auto' | 'on-request' | 'never'>) => void;
  /** P03-W06：可选 turns 注入（复用现有 TurnManager）；提供时 docs 独占
   * ctx.modelText.document 宿主入口可用，旧行为（未注入）不变。 */
  documentTurns?: DocumentTurnPort;
  /** P15-W01 modelText（MEM-TEXT-API-01）：serve-entry 传 () => piDelegate.completeText 形式的
   * 惰性 callback（不是启动即取）；未提供时 ctx.modelText.complete 调用具名 fail-closed，挂载不受影响。 */
  modelTextComplete?: (input: import('../../delegate/structured-output.js').StructuredRequest & {
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
    model: string;
    temperature?: number;
    maxTokens?: number;
    timeoutMs?: number;
    signal?: AbortSignal;
  }) => Promise<{ text: string; model: string; usage: { promptTokens: number; completionTokens: number; totalTokens: number; costUsd?: number }; durationMs: number; structuredOutput?: import('../../delegate/structured-output.js').StructuredOutput }>;
  /** P14-W61 (A1035): optional live principal revocation check executed immediately before plugin tool dispatch. */
  assertIdentity?: () => Promise<string | undefined>;
  logger?: { info(msg: string): void; warn(msg: string): void; error(msg: string, err?: unknown): void };
}

/** timed 询问的超时回帧文案（ask-user pendingNotice 的 Juscite 适配版：语义
 * 保持「pending 不是跳过」，迟到答复通道改具名为 A7 正常裁决面——本仓无
 * answer_to_pending_question 通道，残项具名）。 */
const TIMED_PENDING_NOTICE =
  'No answer batch arrived before the timeout. This is pending, not a skipped answer. Continue useful independent work. The user can still answer; their reply will arrive as a normal user-input resolution on this thread (Juscite A7 face, no answer_to_pending_question channel). Do not treat this as permission.';

export class DshPluginHost {
  private toolAudit?: (event: { kind: string; threadId: string; subject: string; payload: { tool: string; phase: 'returned' | 'threw'; actor?: string } }) => void;
  private readonly opts: DshPluginHostOptions;
  private readonly services: ServiceRegistry;
  private sharedDocuments?: object;
  private sharedCase?: DshContextServices['shareCase'];
  private readonly host: ModuleHost;
  /** 每模块的 shim 级 disposer（bus 旁听 tap 等；ModuleHost 不知的资源面）。 */
  private readonly shimDisposers = new Map<string, Array<() => void>>();
  /** tools/pre-execute waterfall 登记表（架-3；跨插件、按登记序）。 */
  private readonly waterfall: WaterfallEntry[] = [];
  /** 命令登记表（四键先行；调用面=具名残项）。 */
  private readonly commands = new Map<string, DshCommandRecord>();
  private readonly reports: DshPluginReport[] = [];
  /** 已启动模块的运行时柄（toolsRegister/管线闭包经它找回 ModuleContext）。 */
  private readonly activeCtx = new Map<string, { module: ModuleContext; dsh: DshPluginContext }>();
  private stagedDirs: string[] = [];
  private stageCounter = 0;
  /** 批4-01（issue #4 项 1，L2 壳 slots）：client 半端清单——挂载时从各 bundle
   * manifest 的 `exports["./client"]` 收集（同插件名重复挂载以最新一次为准；
   * disposeAll 清空）。GET /v1/dsh/client-bundles 经 serve-entry 注入的 face 读它。 */
  private clientBundlesList: DshClientBundleEntry[] = [];
  /** 批7-03 柜台背书面（hub 柜台全开；插件面唯一入口=ctx，此处仅宿主侧持有）。 */
  private readonly counterAudit = new DshAuditLog();
  private readonly webServerTable = new DshWebServerTable();
  private readonly connectionFetchTable = new DshConnectionFetchTable();
  private readonly documentChat?: DshDocumentChatFace;
  private readonly storageDomains: DshStorageDomains;
  private readonly workingDirs: DshWorkingDirectoryStore;
  /** G6 单调拒绝终审表（ctx.tools.guard 登记；跨插件、按登记序，首个理由即拒）。 */
  private readonly guards: Array<{ pluginId: string; guard: DshToolGuard }> = [];

  constructor(opts: DshPluginHostOptions) {
    this.opts = opts;
    this.services = new ServiceRegistry();
    this.storageDomains = new DshStorageDomains(opts.dataDir);
    this.workingDirs = new DshWorkingDirectoryStore(opts.dataDir, opts.defaultWorkingDirectory);
    // P03-W06：可选的 turns 注入 → docs 独占文书会话宿主入口（未注入则不可得，旧行为不变）。
    this.documentChat = opts.documentTurns ? createDocumentChatHost({ store: opts.store, turns: opts.documentTurns }) : undefined;
    // ModuleHost 预检要求 inject 键有供给：映射后的 ServiceKey 窄实现由宿主
    // 装配（与 http-server RuntimeContext 同源形状；I-3 同一审批门）。
    this.services.provide('approvalGate', {
      askToolApproval: async (input: { threadId: string; tool: string; args?: Record<string, unknown>; toolPolicy?: 'auto' | 'on-request' | 'never' }) =>
        askToolApproval(opts.gate, opts.store, opts.bus, opts.approvalPolicy, input),
    });
    this.services.provide('userInputGate', {
      ask: (input: { threadId: string; questions?: unknown; prompt?: unknown }) =>
        askUserInput(opts.userInputGate, opts.store, opts.bus, input),
    });
    this.services.provide('events', {
      emit: (threadId: string, kind: Parameters<EventBus['emit']>[1], fields?: Record<string, unknown>, o?: { turnId?: string; itemId?: string }) => opts.bus.emit(threadId, kind, fields, o),
    });
    this.services.provide('attachments', { put: async () => { throw new RuntimeApiError('capability_unavailable', 'attachments narrow service not wired for DSH plugins in this batch', 501); } });
    this.services.provide('store', {
      getThread(id: string) {
        const record = opts.store.getThread(id);
        // P03-W06：通用只读投影隔离文书专属会话（仅 docs 宿主 document 入口可读）。
        if (record && record.scope === 'document') return undefined;
        if (record) return { id: record.id, case_id: record.case_id, status: record.status };
        return undefined;
      },
      listItemsOfThread(id: string) {
        if (opts.store.getThread(id)?.scope === 'document') return [];
        return opts.store.listItemsOfThread(id)
          .filter(item => item.threadId === id && item.status === 'completed' && !item.background &&
            ((item.kind === 'user_message' && item.role === 'user') ||
             (item.kind === 'assistant_text' && item.role === 'assistant')))
          .map(({ id, turnId, kind, text, displayText, quoted }) => ({
            id, turnId, kind, text: displayText ?? text ?? '',
            quoted: quoted?.map(({ sourceThread, sourceSeq, text }) => ({ sourceThread, sourceSeq, text })),
          }));
      },
    } satisfies NonNullable<DshContextServices['threadRead']>);
    // P15-W01（MEM-TEXT-API-01）：modelText 窄实现=serve-entry 惰性 callback；
    // callback 未提供时调用侧具名 fail-closed（preflight 只要 available 即可，挂载不受影响）。
    this.services.provide('modelText', {
      complete: async (input: Parameters<NonNullable<NonNullable<typeof opts.modelTextComplete>>>[0]) => {
        if (!opts.modelTextComplete) {
          throw new DshBridgeError('bridge_unsupported_service', 'modelText service not wired (serve-entry lazy callback missing)');
        }
        return opts.modelTextComplete(input);
      },
    });
    // #165 S4.2/§6.1 行3：原 provide('kernel', {})（旧内核会话窄面空壳）随旧
    // 核退役移除——'kernel' 服务键已从 SERVICE_KEYS 封闭清单撤除（module.ts），
    // 模块声明该键 = 未知键 fail-closed；历史读取走只读迁移映射
    // （store/opencode-legacy.ts）。
    // DSH 插件专用 ModuleHost：自带独立 Router（DSH 插件无路由面——webServer
    // 表外具名拒；Router 仅满足 ModuleHost 构造契约，绝不接入真实 HTTP 面）。
    this.host = new ModuleHost({ services: this.services, router: new Router(), logger: opts.logger });
  }

  /** 报告面（探针/观测用）。 */
  reportsList(): DshPluginReport[] {
    return [...this.reports];
  }

  moduleHost(): ModuleHost {
    return this.host;
  }

  commandsList(): DshCommandRecord[] {
    return [...this.commands.values()];
  }

  /** 批4-01：client 半端清单（只读快照）。 */
  clientBundles(): DshClientBundleEntry[] {
    return [...this.clientBundlesList];
  }

  waterfallEntries(event?: string): WaterfallEntry[] {
    return event ? this.waterfall.filter((e) => e.event === event) : [...this.waterfall];
  }

  // ---- 批7-03 柜台观测面（探针/观测用；插件侧仍只经 ctx） ----

  /** 每键审计日志簿快照（业主令②治理面）。 */
  auditLogList(): ReturnType<DshAuditLog['list']> {
    return this.counterAudit.list();
  }

  /** G1 webServer 柜台路由表快照。 */
  webServerRoutesList(): DshWebRouteRecord[] {
    return this.webServerTable.list();
  }

  /** G1 柜台路由匹配（serve-entry 接线前的进程内分派面）。 */
  webServerResolve(method: string, pathname: string): ReturnType<DshWebServerTable['resolve']> {
    return this.webServerTable.resolve(method, pathname);
  }

  /** G2 connection 柜台 exact Fetch 路由表快照。 */
  connectionFetchRoutesList(): DshConnectionFetchRouteRecord[] {
    return this.connectionFetchTable.list();
  }

  /** G2 requestRejection 栅栏（进程内 Host 栅栏面）。 */
  connectionRequestRejection(headers: unknown): 403 | 401 | undefined {
    return this.connectionFetchTable.requestRejection(headers);
  }

  /** #122 步3（验收②）：G2 connection 柜台 exact 分派查询——真实 HTTP 分派
   * （/v1/dsh/plugin-api/* 分派行）的 resolve 面（挂载报告/柜台观测面之外的
   * 第一个生产端消费者；serve-entry 经 dshPluginApi 注入 http-server）。 */
  connectionFetchResolve(pathname: string): DshConnectionFetchRouteRecord | undefined {
    return this.connectionFetchTable.resolve(pathname);
  }

  auditResponse(pluginId: string, outcome: 'ok' | 'error'): void {
    this.counterAudit.push({ pluginId, key: 'connection', op: 'response.stream', outcome });
    this.opts.logger?.info?.(`[dsh-counter] ${pluginId} connection.response.stream -> ${outcome}`);
  }

  /** The assembled M19 owner supplies this callback; the host owns no second log. */
  setToolAudit(append: NonNullable<DshPluginHost['toolAudit']>): void { this.toolAudit = append; }

  /** #122 步4（验收③=U-02 收口）：插件工具目录记录——activeCtx 在册模块的
   * ToolDecl 投影（serverId='juscite-dsh'，toolId=`juscite-dsh/<工具名>`，
   * normalizedName=工具名=EXACT-NAME 已登记名精确一致）。GET
   * /v1/runtime/mcp/catalog 并段消费（http-server）。 */
  dshToolCatalogRecords(): DshCatalogToolRecord[] {
    const out: DshCatalogToolRecord[] = [];
    for (const [pluginId] of this.activeCtx) {
      for (const decl of this.host.toolsOf(pluginId)) {
        out.push({
          module: pluginId,
          name: decl.name,
          description: decl.description,
          inputSchema: decl.inputSchema,
          policy: decl.policy,
        });
      }
    }
    return out;
  }

  /** #122 步4（验收③=U-02 收口）：模型工具调用出口的生产端消费——
   * `moduleHost().toolsOf(...).find(name).run(args, jctx)`。ToolDecl.run =
   * shimExecPipeline 全管线（waterfall → I-3 审批 park → guard → execute，
   * host.ts shimExecPipeline），审批参数取 ToolDecl.policy；路由级不再前置
   * 审批（防双停）。POST /v1/runtime/mcp/call juscite-dsh 分支消费。 */
  async runPluginTool(toolName: string, args: Record<string, unknown>, jctx: { threadId: string; mode: string; turnId?: string; callId?: string; workspace?: string; signal?: AbortSignal; assertAdmission?: () => void }): Promise<{ module: string; result: Record<string, unknown> }> {
    for (const [pluginId] of this.activeCtx) {
      const decl = this.host.toolsOf(pluginId).find((t) => t.name === toolName);
      if (decl) {
        // P14-W61 (A1035): audit actor comes strictly from verified ALS principalId, never from model args (e.g. args.userId).
        const creds = requestCredentials.getStore();
        const actor = creds?.principalId;
        if (creds?.identityRequired && !actor) {
          this.toolAudit?.({ kind: 'plugin.tool.operation', threadId: jctx.threadId, subject: pluginId, payload: { tool: decl.name, phase: 'threw' } });
          throw new RuntimeApiError('unauthorized', 'principal_identity_required: 缺少有效律师身份，拒绝执行工具', 401);
        }
        let result: unknown;
        try {
          result = await decl.run(args, jctx);
          if (typeof result !== 'object' || result === null) {
            throw new DshBridgeError('bridge_plugin_failed', `tool ${toolName} (${pluginId}) returned a non-object result`);
          }
        } catch (error) {
          this.toolAudit?.({
            kind: 'plugin.tool.operation',
            threadId: jctx.threadId,
            subject: pluginId,
            payload: { tool: decl.name, phase: 'threw', ...(actor ? { actor } : {}) },
          });
          throw error;
        }
        this.toolAudit?.({
          kind: 'plugin.tool.operation',
          threadId: jctx.threadId,
          subject: pluginId,
          payload: { tool: decl.name, phase: 'returned', ...(actor ? { actor } : {}) },
        });
        return { module: pluginId, result: result as Record<string, unknown> };
      }
    }
    throw new RuntimeApiError('not_found', `unknown DSH plugin tool: ${toolName}`, 404);
  }

  /** G5 已打开 domain 名清单。 */
  openStorageDomains(): string[] {
    return this.storageDomains.openNames();
  }

  /** G6 已登记 guard 清单（按登记序）。 */
  guardsList(): Array<{ pluginId: string; guard: DshToolGuard }> {
    return [...this.guards];
  }

  /** G8 某线程当前生效目录（观测面）。 */
  workingDirectoryOf(threadId: string): string {
    return this.workingDirs.get(threadId);
  }

  /**
   * 挂载一个 DSH bundle 包（架-1 主入口）：manifest → patch 行 → 逐行
   * staging+import+adapt → ModuleHost 注册。行 disabled 或平台不符 = skipped。
   * 单行失败 = 具名 failed，其余行继续。
   */
  async mountPackage(pkgSourceDir: string, opts?: { config?: Record<string, unknown> }): Promise<DshPluginReport[]> {
    const { manifest, pkgDir } = readBundleManifest(pkgSourceDir);
    if (!platformSupported(manifest, this.opts.platform ?? process.platform)) {
      return [this.recordReport({ module: moduleNameFor(manifest.name, undefined), plugin: manifest.name, sourceDir: pkgDir, status: 'skipped', reason: `platform ${this.opts.platform ?? process.platform} not in dsh.bundle.platforms`, tools: [], commands: [], notes: [] })];
    }
    // 批4-01（L2 壳 slots）：client 半端登记——bundle manifest 声明
    // `exports["./client"]` 即收录（文件存在性在读面 GET /v1/dsh/client-bundles
    // 时具名上报，登记面不 read，挂载链零新增失败点）。
    const clientEntryRel = clientEntryOf(manifest);
    if (clientEntryRel) {
      const entry: DshClientBundleEntry = {
        plugin: manifest.name,
        file: join(pkgDir, clientEntryRel),
        ...(manifest.dsh?.client?.platform ? { platform: manifest.dsh.client.platform } : {}),
      };
      const existing = this.clientBundlesList.findIndex((b) => b.plugin === entry.plugin);
      if (existing >= 0) this.clientBundlesList.splice(existing, 1);
      this.clientBundlesList.push(entry);
    }
    const out: DshPluginReport[] = [];
    for (const patchPath of patchPathsOf(manifest)) {
      const rows = readPatchRows(pkgDir, patchPath);
      for (const row of rows) {
        if (row.disabled === true) {
          out.push(this.recordReport({ module: moduleNameFor(manifest.name, row.id), plugin: manifest.name, rowId: row.id, sourceDir: pkgDir, status: 'skipped', reason: 'patch row disabled:true', tools: [], commands: [], notes: [] }));
          continue;
        }
        try {
          out.push(await this.mountRow(pkgDir, manifest, row, opts?.config));
        } catch (err) {
          out.push(this.recordReport({ module: moduleNameFor(manifest.name, row.id), plugin: manifest.name, rowId: row.id, sourceDir: pkgDir, status: 'failed', reason: `${bridgeCodeOf(err) ?? 'bridge_plugin_failed'}: ${String((err as Error)?.message ?? err)}`, tools: [], commands: [], notes: [] }));
          this.opts.logger?.error?.(`[dsh-host] row ${row.id ?? manifest.name} failed: ${String((err as Error)?.message ?? err)}`, err);
        }
      }
    }
    return out;
  }

  /**
   * 清单装配入口（架-4）：清单 → 逐插件 mountPackage。单插件失败不拦其余。
   * #165 S2：可选 configForSource 注入缝——宿主装配方（serve-entry）按插件
   * source 提供装配期内存行 config（知识库 llm 填充：凭据不落 manifest 文
   * 件）。优先级不变：清单显式 entry.config 整行优先，注入仅在清单未覆盖时
   * 生效（DSH 同 id 整行替换语义零变化）。
   */
  async mountFromManifest(
    manifestPath: string,
    opts?: { configForSource?: (source: string) => Record<string, unknown> | undefined; signal?: AbortSignal },
  ): Promise<DshMountReport> {
    const manifest = loadPluginsManifest(manifestPath);
    const report: DshMountReport = { started: [], failed: [], skipped: [] };
    for (const entry of manifest.plugins) {
      // Keep HTTP and shutdown messages serviceable between serial package starts.
      await setImmediate();
      if (opts?.signal?.aborted) break;
      if (entry.disabled === true) {
        report.skipped.push({ module: '', plugin: entry.source, sourceDir: entry.source, status: 'skipped', reason: 'manifest entry disabled:true', tools: [], commands: [], notes: [] });
        continue;
      }
      const sourceDir = resolve(dirname(manifestPath), entry.source);
      try {
        const rowConfig = entry.config ?? opts?.configForSource?.(entry.source);
        const rows = await this.mountPackage(sourceDir, rowConfig ? { config: rowConfig } : undefined);
        for (const r of rows) (r.status === 'failed' ? report.failed : r.status === 'skipped' ? report.skipped : report.started).push(r);
      } catch (err) {
        report.failed.push({ module: '', plugin: entry.source, sourceDir, status: 'failed', reason: `${bridgeCodeOf(err) ?? 'bridge_plugin_failed'}: ${String((err as Error)?.message ?? err)}`, tools: [], commands: [], notes: [] });
        this.opts.logger?.error?.(`[dsh-host] plugin ${entry.source} failed: ${String((err as Error)?.message ?? err)}`, err);
      }
    }
    return report;
  }

  /** 退役：ModuleHost 逆序 dispose + shim 级 disposer + staging 清理 + 柜台表清空。 */
  async disposeAllAsync(): Promise<string[]> {
    const failures: unknown[] = [];
    // Keep staged code available until foreign services have actually closed.
    for (const id of [...this.shimDisposers.keys()].reverse()) {
      failures.push(...await this.runShimDisposersAsync(id));
    }
    const order = this.disposeAll();
    if (failures.length) throw new AggregateError(failures, 'bridge_cleanup_failed: plugin shutdown did not complete cleanly');
    return order;
  }

  disposeAll(): string[] {
    const order = this.host.disposeAll();
    // PIT #90（RV-43）：shim 级 disposer 跨插件按挂载逆序退役（与 ModuleHost
    // 逆序同构，module-contract §2「一次性启动 → 逆序 dispose」契约）——原实现
    // Map 按首次插入序迭代，列表内倒序只覆盖插件内部，跨插件仍 A→B 正序。
    const shimIds = [...this.shimDisposers.keys()].reverse();
    for (const id of shimIds) {
      const list = this.shimDisposers.get(id)!;
      for (let i = list.length - 1; i >= 0; i--) {
        try {
          list[i]!();
        } catch (err) {
          this.opts.logger?.warn?.(`[dsh-host] shim disposer of ${id} threw: ${String((err as Error)?.message ?? err)}`);
        }
      }
    }
    this.shimDisposers.clear();
    this.waterfall.length = 0;
    this.commands.clear();
    this.activeCtx.clear();
    this.clientBundlesList = [];
    // 批7-03 柜台退役（路由/连接/guards 清空；domain 即时闭面、已排队写自行
    // 完成；working directory 落盘保留、内存簿清空）
    this.webServerTable.clear();
    this.connectionFetchTable.clear();
    this.storageDomains.closeAll();
    this.guards.length = 0;
    this.workingDirs.clear();
    for (const dir of this.stagedDirs) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch (err) {
        this.opts.logger?.warn?.(`[dsh-host] cannot remove staging ${dir}: ${String((err as Error)?.message ?? err)}`);
      }
    }
    this.stagedDirs = [];
    return order;
  }

  // ---- 行挂载（staging → import → adapt → ModuleHost） ----

  private async mountRow(pkgDir: string, manifest: DshPackageManifestLite, row: PatchRow, manifestConfig?: Record<string, unknown>): Promise<DshPluginReport> {
    const notes: string[] = [];
    // 1) staging（拷贝 + junction shim）
    this.opts.logger?.info?.(`[dsh-host-phase] stage-before plugin=${manifest.name} at_ms=${Date.now()}`);
    const stageDir = await this.stage(pkgDir, manifest.name, manifest.dependencies);
    this.opts.logger?.info?.(`[dsh-host-phase] stage-after plugin=${manifest.name} at_ms=${Date.now()}`);
    // 2) 入口解析（main/exports['.']；index.js 兜底）
    const entryRel = entryOf(manifest, stageDir);
    const entryAbs = join(stageDir, entryRel);
    // 3) 动态 import
    let mod: Record<string, unknown>;
    try {
      mod = (await import(pathToFileURL(entryAbs).href)) as Record<string, unknown>;
      this.opts.logger?.info?.(`[dsh-host-phase] import-after plugin=${manifest.name} at_ms=${Date.now()}`);
    } catch (err) {
      throw new DshBridgeError('bridge_plugin_failed', `import of ${manifest.name} (entry ${entryRel}) failed: ${String((err as Error)?.message ?? err)}`);
    }
    // 4) 形状判定（函数四件套 / 对象插件 / 默认导出 service class）
    const shape = detectShape(mod);
    if (!shape) {
      throw new DshBridgeError('bridge_plugin_failed', `${manifest.name} exports neither {name, apply} nor a default service - not a mountable DSH plugin shape`);
    }
    const dshName = shape.name ?? row.id ?? manifest.name;
    const pluginId = `juscite.bridge.${sanitizeSegment(dshName)}`;
    const inject = shape.inject ?? [];
    // 本行运行时柄（toolsRegister/执行管线的**精确归属**——评审 F1：多插件
    // 挂载不得共享「取 Map 第一个条目」的软归属；toolsRegister 闭包捕获本行
    // rowState.module，执行管线按 pluginId 查 activeCtx）
    const rowState: { module?: ModuleContext } = {};
    // 5) inject 白名单（挂载期一次性；§3.2 表外 = bridge_unsupported_service）。
    // 批7-03：ctx 构造收口 wire/ctx-factory.ts（wire 边界具名化），每键审计点
    // 随构造注入（业主令②：谁/哪个键/何时/结果）。
    const { ctx: dshCtx, face } = createDshPluginContext({
      pluginId,
      inject,
      bus: this.opts.bus,
      services: this.buildServices(pluginId, notes, rowState),
      collectDisposer: (fn) => this.collectShimDisposer(pluginId, fn),
      registerWaterfall: (entry) => {
        this.waterfall.push(entry);
        // PIT #77（RV-30）：登记闭包收集进本插件 shimDisposers——失败回滚时随
        // runShimDisposers 摘除（原实现闭包只交插件自持，失败后 waterfall 局部
        // 登记残留到 disposeAll）；返回闭包幂等（重复调用/回滚后再调=无操作）。
        const dispose = () => {
          const i = this.waterfall.indexOf(entry);
          if (i >= 0) this.waterfall.splice(i, 1);
        };
        this.collectShimDisposer(pluginId, dispose);
        return dispose;
      },
      registerCommand: (record) => {
        this.commands.set(`${pluginId}:${record.name}`, record);
        // PIT #77（RV-30）：同 waterfall——命令删除闭包入回滚集，幂等。
        const dispose = () => {
          this.commands.delete(`${pluginId}:${record.name}`);
        };
        this.collectShimDisposer(pluginId, dispose);
        return dispose;
      },
      audit: (key, op, outcome, detail) => {
        const entry = this.counterAudit.push({ pluginId, key, op, outcome, detail });
        this.opts.logger?.info?.(`[dsh-counter] ${pluginId} ${key}.${op} -> ${outcome}${detail ? ` :: ${detail}` : ''} (seq=${entry.seq})`);
      },
    });
    // 6) 行 config：清单层覆盖（DSH 同 id 整行替换）→ 插件 Config.parse（有则）
    const rowConfig = manifestConfig ?? row.config ?? {};
    const config = this.validatePluginConfig(shape, rowConfig, notes);
    // 7) adapt 为 RuntimeModule 四件套（映射后的 ServiceKey 注入面）
    // PIT #76（RV-29）：挂载走 async start()——registry.start 逐模块 await
    // apply（registry.ts:182），合法 async apply 被收束到挂载窗口内（原
    // startSync 对 Promise 返回直接判 module_bad_decl failed，而异步体并未
    // 被同步失败流程停止：await 后的迟到注册绕过已回滚簿记、拒绝落成
    // unhandled rejection）；拒绝=start 内 rollbackModule 后 failed 具名
    // 上报，挂载报告不虚报 started。apply 可以是 async 且挂载期被 await
    // （上游同语义，P1 §4.2 引擎内先例）。
    const runtimeModule: RuntimeModule = {
      name: pluginId,
      inject: this.mappedServiceKeys(inject),
      apply: (ctxModule) => {
        // DSH config 不走 ModuleHost 的 JSON Schema Config 面（载体差异，
        // module-contract §1.7；ModuleHost start 传 {} 即可——行 config 走闭包）
        // 先登记再 apply：插件 apply 内 ctx.tools.register 需要找回 ModuleContext
        // （activeCtx=执行期按 pluginId 查询的常驻柄；rowState.module=挂载期
        // toolsRegister 的精确归属——本行 apply 内设置，绝不串行到其它插件）
        this.activeCtx.set(pluginId, { module: ctxModule, dsh: dshCtx });
        rowState.module = ctxModule;
        return shape.apply(ctxModule, config, face) as void | Promise<void>;
      },
    };
    this.host.register(runtimeModule);
    const report: DshPluginReport = { module: pluginId, plugin: dshName, rowId: row.id, sourceDir: pkgDir, status: 'failed', tools: [], commands: [], notes };
    try {
      this.opts.logger?.info?.(`[dsh-host-phase] start-before plugin=${manifest.name} at_ms=${Date.now()}`);
      const started = await this.host.start({});
      const fail = started.failed.find((f) => f.id === pluginId);
      if (fail) {
        throw new DshBridgeError('bridge_plugin_failed', fail.error);
      }
      if (!started.started.includes(pluginId)) {
        throw new DshBridgeError('bridge_plugin_failed', `module ${pluginId} did not start`);
      }
      report.status = 'started';
      // service class 形态（detectShape ③）的退役 disposer 挂进 shim 级回收
      // （评审 F2：dispose/stop 绑定必须被消费——disposeAll/失败回滚都会走）
      if (shape.disposer) this.collectShimDisposer(pluginId, shape.disposer);
      // 8) 工具/命令出线登记（动态工具名侧 + 策略面；A6 同语义）
      const toolDecls = this.host.toolsOf(pluginId);
      report.tools = toolDecls.map((t) => ({ name: t.name, module: pluginId, notes: [] }));
      report.commands = [...this.commands.entries()].filter(([key]) => key.startsWith(`${pluginId}:`)).map(([, v]) => v);
      if (toolDecls.length > 0) {
        this.opts.registerToolNames?.(toolDecls.map((t) => t.name));
        this.opts.registerToolPolicies?.(new Map(toolDecls.map((t) => [t.name, t.policy] as const)));
      }
      this.opts.logger?.info?.(`[dsh-host] ${pluginId} mounted (${toolDecls.length} tool(s), inject: ${inject.join('+') || 'none'})`);
    } catch (err) {
      // 失败回滚：ModuleHost 已回滚自己的簿记；shim 级资源（bus tap 等）补刀；
      // 批7-03 柜台面（路由/连接/guards/domain）按插件回收
      this.host.disposeModule(pluginId);
      const cleanupFailures = await this.runShimDisposersAsync(pluginId);
      if (cleanupFailures.length) notes.push(`bridge_cleanup_failed: ${cleanupFailures.length} disposer(s) failed during mount rollback`);
      this.activeCtx.delete(pluginId);
      this.releasePluginCounters(pluginId);
      report.reason = `${bridgeCodeOf(err) ?? 'bridge_plugin_failed'}: ${String((err as Error)?.message ?? err)}`;
      this.opts.logger?.error?.(`[dsh-host] ${pluginId} failed: ${report.reason}`, err);
    }
    return this.recordReport(report);
  }

  /** 批7-03：单插件的柜台面回收（挂载失败回滚用；disposeAll 走清空路径）。 */
  private releasePluginCounters(pluginId: string): void {
    this.webServerTable.removePlugin(pluginId);
    this.connectionFetchTable.removePlugin(pluginId);
    this.storageDomains.closePlugin(pluginId);
    for (let i = this.guards.length - 1; i >= 0; i--) {
      if (this.guards[i]!.pluginId === pluginId) this.guards.splice(i, 1);
    }
  }

  // ---- 架-3：执行管线（waterfall → I-3 审批 → execute） ----

  private buildServices(pluginId: string, notes: string[], rowState: { module?: ModuleContext }): DshContextServices {
    const host = this;
    return {
      bindShareCase: pluginId === 'juscite.bridge.juscite-cases' ? read => {
        this.sharedCase = read;
        return () => { if (this.sharedCase === read) this.sharedCase = undefined; };
      } : undefined,
      shareCase: pluginId === 'juscite.bridge.juscite-workspace' ? (actor, id, purpose) => {
        if (!this.sharedCase) throw new DshBridgeError('bridge_unsupported_service', 'case sharing unavailable');
        return this.sharedCase(actor, id, purpose);
      } : undefined,
      bindSharedDocuments: pluginId === 'juscite.bridge.juscite-docs' ? owner => {
        this.sharedDocuments = owner;
        return () => { if (this.sharedDocuments === owner) this.sharedDocuments = undefined; };
      } : undefined,
      sharedDocuments: pluginId === 'juscite.bridge.juscite-workspace' ? () => this.sharedDocuments : undefined,
      threadRead: pluginId === 'juscite.bridge.juscite-workspace'
        ? this.services.get('store') as DshContextServices['threadRead'] : undefined,
      keychain: this.opts.keychain,
      emitProgress: (threadId, fields) => {
        if (!this.opts.store.getThread(threadId)) throw new DshBridgeError('bridge_bad_decl', 'event target thread does not exist');
        this.opts.bus.emit(threadId, 'pipeline_stage', fields);
      },
      toolsRegister: (definition: unknown) => {
        // 精确归属（评审 F1）：rowState.module 只在本行 apply 内赋值——插件 B
        // 的工具绝不登记到插件 A 的 ModuleContext 名下
        const module = rowState.module;
        if (!module) {
          throw new DshBridgeError('bridge_plugin_failed', `ctx.tools.register outside module apply - registrations must happen inside apply (host-plugin.md:65)`);
        }
        const { decl, notes: toolNotes } = translateDefineTool(pluginId, definition as DshToolDefinition, (d, args, jctx) => host.shimExecPipeline(pluginId, d, args, jctx));
        for (const n of toolNotes) notes.push(`tool ${n.tool}: ${n.note}`);
        // 注册进 ModuleHost 四面簿记（disposer 由宿主统一回收；I-3 同一面）
        return module.tools.register(decl);
      },
      approvalRequest: async (req) => {
        if (!req?.threadId) {
          throw new DshBridgeError('bridge_bad_decl', `approval.request needs threadId (or run inside a tool-call scope)`);
        }
        const r = await askToolApproval(this.opts.gate, this.opts.store, this.opts.bus, this.opts.approvalPolicy, {
          threadId: req.threadId,
          tool: req.tool ?? 'plugin-approval',
          args: req.args,
          toolPolicy: 'on-request',
        });
        return mapApprovalOutcome(r);
      },
      questionsAsk: (input) => askUserInput(this.opts.userInputGate, this.opts.store, this.opts.bus, input).then(mapUserInputResolution),
      questionsAskTimed: (input, callId, timeoutMs) => {
        // DSH askTimed 语义子集：超时返 {pending, callId, message}；迟到答复
        // 走 A7 正常裁决面（无 answer_to_pending_question 通道，残项具名）
        return new Promise<Record<string, unknown>>((resolvePromise, reject) => {
          const timer = setTimeout(() => resolvePromise({ pending: true, callId: callId ?? null, message: TIMED_PENDING_NOTICE }), Math.max(1, timeoutMs));
          timer.unref?.();
          askUserInput(this.opts.userInputGate, this.opts.store, this.opts.bus, input).then(
            (resolution) => {
              clearTimeout(timer);
              resolvePromise(mapUserInputResolution(resolution) as Record<string, unknown>);
            },
            (err) => {
              clearTimeout(timer);
              reject(err);
            },
          );
        });
      },
      attachmentsPut: undefined,
      attachmentsGetMeta: undefined,
      attachmentsReadContent: undefined,
      // ---- 批7-03 G 族柜台背书面（插件只经 ctx 到这里；直连无路径） ----
      // G1：webServer 柜台路由表（真实 HTTP 分派=serve-entry 接线残项）
      webServerRegister: (route) => this.webServerTable.register(pluginId, route),
      // G2：connection exact Fetch 路由 + Host 栅栏（认证面=serve-entry 接线残项）
      connectionFetchRegister: (route) => this.connectionFetchTable.register(pluginId, route),
      connectionRequestRejection: (headers) => this.connectionFetchTable.requestRejection(headers),
      connectionAssertOutbound: (domain) => {
        if (!this.opts.assertOutbound) throw new DshBridgeError('bridge_unsupported_service', 'outbound policy unavailable');
        this.opts.assertOutbound(domain);
      },
      connectionRequestHeaders: (): Record<string, string> => {
        const cookie = requestCredentials.getStore()?.cookie;
        return cookie ? { cookie } : {};
      },
      // G5：storageDomain 域存储（单例注册表；落盘 <dataDir>/dsh-plugins/storages/）
      storageDomainOpen: (def) => this.storageDomains.open(pluginId, def),
      // G8：workingDirectory（threadId 由 hub callScope 解析后传入）
      workingDirectoryGet: (threadId) => this.workingDirs.get(threadId),
      workingDirectoryEnsure: (threadId) => Promise.resolve(this.workingDirs.ensure(threadId)),
      workingDirectorySet: (threadId, path) => Promise.resolve(this.workingDirs.set(threadId, path)),
      // P15-W01：modelText 惰性 callback（serve-entry 传 () => piDelegate.completeText；
      // 未提供时调用侧具名 fail-closed，插件挂载与手工 CRUD 不依赖它）。
      modelTextComplete: this.opts.modelTextComplete,
      // P03-W06：document 面只对 docs 插件提供（非 docs 插件拿不到回调）。
      modelTextDocument: pluginId === 'juscite.bridge.juscite-docs' ? this.documentChat : undefined,
      // G6：tools.guard 单调拒绝终审登记表
      guardRegister: (guard) => {
        this.guards.push({ pluginId, guard });
        return () => {
          const i = this.guards.findIndex((g) => g.pluginId === pluginId && g.guard === guard);
          if (i >= 0) this.guards.splice(i, 1);
        };
      },
    };
  }

  private async shimExecPipeline(
    pluginId: string,
    definition: DshToolDefinition,
    args: Record<string, unknown>,
    jctx: Parameters<DshPluginHost['runPluginTool']>[2],
  ): Promise<Record<string, unknown>> {
    // 精确归属（评审 F1）：按工具所属插件查柄——多插件挂载互不串行
    const dshCtx = this.activeCtx.get(pluginId)?.dsh;
    const toolPolicy = dshToolPolicyOf(definition);
    if (definition.policy !== undefined && definition.policy !== toolPolicy) {
      throw new RuntimeApiError('forbidden', 'DSH tool approval requires a valid policy', 403);
    }
    const schema = this.host.toolsOf(pluginId).find((tool) => tool.name === definition.name)?.inputSchema;
    const approvalInput = {
      threadId: jctx.threadId,
      turnId: jctx.turnId,
      callId: jctx.callId,
      tool: definition.name,
      args,
      toolPolicy,
      schema,
      annotations: definition.annotations,
    };
    const turn = assertToolApprovalOwner(this.opts.store, this.opts.approvalPolicy, approvalInput, true);
    const annotations = definition.annotations as { readOnlyHint?: boolean } | undefined;
    if ((!jctx.turnId || !jctx.callId) && annotations?.readOnlyHint !== true) {
      throw new RuntimeApiError('forbidden', 'DSH tool approval requires an exact turnId and callId', 403);
    }
    // #165 S3 异步隔离（方案 §3.3）：callScope 单值换 ALS——整条管线
    // （waterfall→审批等待→guard→execute）在 runInCallScope 作用域内执行，
    // 并发调用各持归属；退出（结算/取消/抛错）即关闭调用资格，派生异步回调
    // 的迟到入口经 ctx.currentCall() 具名拒绝。
    const run = async (): Promise<Record<string, unknown>> => {
      // 取消贯通核对（方案 §3.3「在等待审批之前、等待返回和最终准入前检查
      // 该调用仍有效」）：合并信号已中止 → 具名取消，不再 park/execute。
      const assertCallAlive = (at: string): void => {
        if (jctx.signal?.aborted) {
          throw new RuntimeApiError('aborted', `tool ${definition.name} call ${jctx.callId ?? ''} on thread ${jctx.threadId} was cancelled before ${at} (turn signal bound at the host interface)`, 499);
        }
      };
      // 架-3 ①: tools/pre-execute waterfall（DSH 串行语义：首个不调 next 的
      // 监听器定夺；next() 放行到下一监听器；无监听器 = allow）
      let decision: DshPreExecuteDecision = { kind: 'allow' };
      for (const entry of this.waterfallEntries('tools/pre-execute')) {
        let advanced = false;
        const exec = buildExec(definition.name, args, jctx);
        const result = await entry.handler(exec, async () => {
          advanced = true;
          return 'next' as const;
        });
        if (!advanced) {
          decision = normalizeDecision(result, entry.pluginId);
          break;
        }
      }
      if (decision.kind === 'deny' || decision.kind === 'cancel') {
        throw new RuntimeApiError('forbidden', `tool ${definition.name} refused by tools/pre-execute (${decision.kind}${decision.reason ? `: ${decision.reason}` : ''})`, 403);
      }
      // 架-3 ②: waterfall 'ask' → I-3 parking（同一 gate、同一 TTL fail-closed；
      // 闭集映射：allow→allowed-once（放行）/deny→rejected/expired→unavailable）。
      // #165 S3：审批归属走显式绑定回合（jctx.turnId；askToolApproval S3 缝）
      // ——不再按「当前活跃回合」反查。
      let parked = false;
      if (decision.kind === 'ask') {
        assertCallAlive('the approval park');
        const r = await askToolApproval(this.opts.gate, this.opts.store, this.opts.bus, this.opts.approvalPolicy, {
          ...approvalInput,
          toolPolicy: 'on-request',
        });
        // 最终准入前再核对（等待窗内回合可能已被取消/护栏收敛）
        assertCallAlive('final admission (after the waterfall ask)');
        if (r.required && r.decision !== 'allow') {
          throw new RuntimeApiError('forbidden', `tool ${definition.name} not approved (decision=${r.decision}; DSH closed-set: rejected/cancelled/unavailable all refuse)`, 403);
        }
        parked = r.required;
      }
      // 架-3 ③: 部署策略兜底 park（A6 一致：asking 策略才问；per-tool policy
      // #121 批3 起=definition.policy 闭集（dshToolPolicyOf，与 ToolDecl 出线同源）：
      // auto 读面 = {required:false} 直行、on-request 写面 park、never 具名拒
      // （askToolApproval 既有语义，与既有 MCP 执行器门同表）
      if (!parked) {
        assertCallAlive('the policy park');
        const r = await askToolApproval(this.opts.gate, this.opts.store, this.opts.bus, this.opts.approvalPolicy, {
          ...approvalInput,
        });
        assertCallAlive('final admission (after the policy park)');
        if (r.required && r.decision !== 'allow') {
          throw new RuntimeApiError('forbidden', `tool ${definition.name} not approved (decision=${r.decision})`, 403);
        }
      }
      // execute（exec 形状映射见 translate.buildExec；execute 必有已由
      // translateDefineTool 在注册期校验，此处双查为 TS 收窄）
      if (typeof definition.execute !== 'function') {
        throw new DshBridgeError('bridge_bad_decl', `tool ${definition.name}: execute(args, exec) is required`);
      }
      const exec = buildExec(definition.name, args, jctx);
      // 架-3 ④: tools.guard 单调拒绝终审（G6，批7-03；上游同序：guard 在
      // pre-execute policy 与审批解决之后、dispatch 之前求值，首个理由即拒，
      // 后续监听器/审批无法翻案——单调）
      const origin = Object.freeze({
        module: pluginId, name: definition.name, policy: toolPolicy,
        registered: this.activeCtx.get(pluginId)?.dsh === dshCtx &&
          this.host.toolsOf(pluginId).some(tool => tool.name === definition.name),
        caseId: this.opts.store.getThread(jctx.threadId)?.case_id ?? undefined,
      });
      for (const g of this.guards) {
        const reason = g.guard(exec, origin);
        if (reason !== undefined) {
          throw new RuntimeApiError('forbidden', `tool ${definition.name} denied by tools.guard (monotonic; registered by ${g.pluginId}): ${reason}`, 403);
        }
      }
      assertCallAlive('dispatch');
      assertToolApprovalOwner(this.opts.store, this.opts.approvalPolicy, { ...approvalInput, turnId: turn.id });
      const activeCreds = requestCredentials.getStore();
      if (activeCreds?.identityRequired && !activeCreds.principalId) {
        throw new RuntimeApiError('unauthorized', 'principal_identity_required: 缺少有效律师身份，拒绝执行工具', 401);
      }
      if (this.opts.assertIdentity) await this.opts.assertIdentity();
      jctx.assertAdmission?.();
      const result = await definition.execute(args, exec);
      if (typeof result !== 'object' || result === null || Array.isArray(result)) {
        throw new DshBridgeError('bridge_bad_decl', `tool ${definition.name}: execute must return a canonical JSON object (DSH ToolDefinition contract)`);
      }
      return result as Record<string, unknown>;
    };
    if (jctx.signal?.aborted) throw new RuntimeApiError('aborted', 'DSH tool call was cancelled before approval', 499);
    const invoke = () => dshCtx
      ? dshCtx.runInCallScope({ threadId: jctx.threadId, ...(jctx.callId !== undefined ? { callId: jctx.callId } : {}) }, run)
      : run();
    const result = jctx.turnId && jctx.callId
      ? await this.opts.gate.executeOnce(turn.id, jctx.callId, definition.name, args, invoke)
      : await invoke();
    jctx.assertAdmission?.();
    return result;
  }

  // ---- 杂项 ----

  private async stage(pkgDir: string, pkgName: string, dependencies?: Record<string, string>): Promise<string> {
    // The packer supplies ordinary shim files beside our bundled plugins. Only
    // direct children of this runtime's own packaged root may use them in place;
    // a plugin-local dependency tree still requires the normal staging filter.
    const bundledRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../plugins/dsh-engine');
    const bundled = existsSync(join(bundledRoot, 'node_modules/@deepseek-ai/dsh-tools/package.json'))
      && dirname(realpathSync(pkgDir)) === realpathSync(bundledRoot)
      && !existsSync(join(pkgDir, 'node_modules'));
    const stageDir = bundled ? pkgDir : join(this.opts.dataDir, 'dsh-plugins', 'staged', `${sanitizeSegment(pkgName)}-${process.pid}-${++this.stageCounter}`);
    const shims = ['dsh-tools', 'schemastery', 'dsh-user-questions'];
    if (!bundled) {
      mkdirSync(stageDir, { recursive: true });
      this.stagedDirs.push(stageDir);
      await copyDirRecursive(pkgDir, stageDir);
      const scopedDir = join(stageDir, 'node_modules', '@deepseek-ai');
      mkdirSync(scopedDir, { recursive: true });
      for (const shim of shims) {
        symlinkSync(join(dshShimsRoot(), '@deepseek-ai', shim), join(scopedDir, shim), 'junction');
      }
    }
    // Ordinary imports use only the already locked host closure, never npm/network or plugin dev node_modules.
    if (dependencies !== undefined) {
      if (!dependencies || typeof dependencies !== 'object' || Array.isArray(dependencies)) throw new DshBridgeError('bridge_bad_manifest', 'dependencies must be an object');
      const installedRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..', 'node_modules');
      const semver = createRequire(import.meta.url)('semver') as { satisfies(version: string, range: string): boolean };
      for (const [name, range] of Object.entries(dependencies)) {
        if (!/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(name) || typeof range !== 'string') throw new DshBridgeError('bridge_bad_manifest', 'invalid dependency declaration');
        if (name.startsWith('@deepseek-ai/') && shims.includes(name.slice('@deepseek-ai/'.length))) continue;
        const source = join(installedRoot, name), manifestPath = join(source, 'package.json');
        if (!existsSync(manifestPath) || !semver.satisfies(JSON.parse(readFileSync(manifestPath, 'utf8')).version, range)) throw new DshBridgeError('bridge_bad_manifest', `declared dependency ${name} is unavailable or incompatible with the locked host closure`);
        if (!bundled) {
          const destination = join(stageDir, 'node_modules', name); mkdirSync(dirname(destination), { recursive: true });
          symlinkSync(source, destination, 'junction');
        }
      }
    }
    return stageDir;
  }

  private mappedServiceKeys(inject: readonly string[]): ServiceKey[] {
    // 批7-03：映射单一真源=context.ts DSH_SERVICE_KEY_MAP（wire/ctx-factory
    // 派生）——协议升级不再需要改宿主侧第二份映射表
    return mappedServiceKeys(inject);
  }

  private validatePluginConfig(shape: DetectedShape, rowConfig: Record<string, unknown>, notes: string[]): Record<string, unknown> {
    const configSchema = shape.config;
    if (configSchema && typeof (configSchema as { parse?: unknown }).parse === 'function') {
      // 插件自带 schemastery Config（本仓 shim 构建图）→ 真校验 + default 回填
      try {
        return (configSchema as { parse: (data: unknown) => Record<string, unknown> }).parse(rowConfig) ?? {};
      } catch (err) {
        throw new DshBridgeError('bridge_unsupported_config', `plugin config rejected by its own Config schema: ${String((err as Error)?.message ?? err)}`);
      }
    }
    if (configSchema) {
      // Config 形状不可识别（非 shim 构建图）→ 不做静默近似校验，具名注记放行
      notes.push('Config export is not a recognizable schemastery-shim graph - config passed through unvalidated (named residual)');
    }
    return rowConfig;
  }

  private collectShimDisposer(pluginId: string, fn: () => void): void {
    const list = this.shimDisposers.get(pluginId) ?? [];
    list.push(fn);
    this.shimDisposers.set(pluginId, list);
  }

  private async runShimDisposersAsync(pluginId: string): Promise<unknown[]> {
    const list = this.shimDisposers.get(pluginId) ?? [];
    this.shimDisposers.delete(pluginId);
    const failures: unknown[] = [];
    for (let i = list.length - 1; i >= 0; i--) {
      try { await list[i]!(); } catch (error) {
        failures.push(error);
        this.opts.logger?.warn?.(`[dsh-host] async disposer of ${pluginId} failed: ${String((error as Error)?.message ?? error)}`);
      }
    }
    return failures;
  }

  private recordReport(report: DshPluginReport): DshPluginReport {
    this.reports.push(report);
    return report;
  }
}

// ---------------------------------------------------------------------------
// 形状判定与辅助
// ---------------------------------------------------------------------------

interface DetectedShape {
  name?: string;
  inject?: string[];
  config?: unknown;
  apply: (ctxModule: unknown, config: Record<string, unknown>, dshFace: unknown) => unknown;
  /** shape ③ service class 构造出的退役 disposer（apply 执行后填充；挂载成功
   * 即收集进 shimDisposers——评审 F2：声明必须接线，退役真正被调用）。 */
  disposer?: () => void;
}

function detectShape(mod: Record<string, unknown>): DetectedShape | undefined {
  // ① 函数四件套：named exports {name, Config?, inject?, apply}
  if (typeof mod.apply === 'function') {
    return {
      name: typeof mod.name === 'string' ? mod.name : undefined,
      inject: Array.isArray(mod.inject) ? (mod.inject as string[]) : [],
      config: mod.Config,
      apply: (ctxModule, config, dshFace) => (mod.apply as (ctx: unknown, config: unknown) => unknown)(dshFace, config),
    };
  }
  // ② 对象插件：default {name, apply}
  const dflt = mod.default as Record<string, unknown> | undefined;
  if (dflt && typeof dflt === 'object' && typeof dflt.apply === 'function') {
    return {
      name: typeof dflt.name === 'string' ? dflt.name : undefined,
      inject: Array.isArray(dflt.inject) ? (dflt.inject as string[]) : [],
      config: dflt.Config,
      apply: (ctxModule, config, dshFace) => (dflt.apply as (ctx: unknown, config: unknown) => unknown)(dshFace, config),
    };
  }
  // ③ service class / 工厂函数默认导出（module-contract §3.5 限制形态：构造期
  // 只可用 shim 子集面；深入 Context 内部 = Proxy 具名失败）
  if (typeof mod.default === 'function') {
    const shape3: DetectedShape = {
      name: undefined,
      inject: [],
      apply: (ctxModule, config, dshFace) => {
        void ctxModule;
        const fn = mod.default as abstract new (...args: unknown[]) => unknown;
        const isClass = /^class\s/.test(Function.prototype.toString.call(mod.default as () => unknown));
        let instance: unknown;
        if (isClass) {
          instance = new (fn as new (...args: unknown[]) => unknown)(dshFace, config);
        } else {
          instance = (mod.default as (...args: unknown[]) => unknown)(dshFace, config);
        }
        // dispose/stop 方法 = 退役 disposer（§3.5；实例的登记资源随其自持）——
        // 评审 F2：写入 shape.disposer，由 mountRow 在挂载成功后收集进
        // shimDisposers（disposeAll/失败回滚真正调用，不再挂空）
        const candidate = instance as { dispose?: unknown; stop?: unknown } | undefined;
        if (candidate && typeof candidate.dispose === 'function') {
          shape3.disposer = (candidate.dispose as () => void).bind(instance);
        } else if (candidate && typeof candidate.stop === 'function') {
          shape3.disposer = (candidate.stop as () => void).bind(instance);
        }
        return instance;
      },
    };
    return shape3;
  }
  return undefined;
}

/** DSH approval 闭集映射（notes §7.2：只 allowed-once 放行；fail-closed）。 */
function mapApprovalOutcome(r: Awaited<ReturnType<typeof askToolApproval>>): DshApprovalOutcome {
  if (!r.required) return 'allowed-once'; // 非询问策略直行（policy master）
  return r.decision === 'allow' ? 'allowed-once' : r.decision === 'deny' ? 'rejected' : 'unavailable';
}

/** A7 resolution → DSH ask 返回形状（有损映射，具名残项）：
 * {status:'submitted', answers:[{id,label,value}]} → {answers:[{id, selected:[value],
 * custom?:label}]}；cancelled → {answers:[]}（全跳过语义——DSH「空 selected 无
 * custom = 跳过」）。单选 value→selected[] 的形状差是 A7 面既定约束（无多选
 * 表单），残项在挂载注记与报告层具名。 */
function mapUserInputResolution(resolution: { status: string; answers?: { id: string; label: string; value: string }[] }): { answers: DshQuestionsAnswer[] } {
  if (resolution.status !== 'submitted' || !Array.isArray(resolution.answers)) {
    return { answers: [] };
  }
  return {
    answers: resolution.answers.map((a) => ({
      id: a.id,
      selected: [a.value],
      ...(a.label && a.label !== a.value ? { custom: a.label } : {}),
    })),
  };
}

function normalizeDecision(result: unknown, pluginId: string): DshPreExecuteDecision {
  if (typeof result === 'object' && result !== null && typeof (result as DshPreExecuteDecision).kind === 'string') {
    const kind = (result as DshPreExecuteDecision).kind;
    if (kind === 'allow' || kind === 'deny' || kind === 'cancel' || kind === 'ask') return result as DshPreExecuteDecision;
  }
  throw new DshBridgeError('bridge_bad_decl', `${pluginId}: a tools/pre-execute listener must call next() or return {kind: allow|deny|cancel|ask} - got ${JSON.stringify(result)}`);
}

/** `juscite.bridge.<名>`（§1.4 第三方命名空间；名 = 插件自报名优先，行 id 兜底）。 */
function moduleNameFor(pkgName: string, rowId: string | undefined): string {
  return `juscite.bridge.${sanitizeSegment(rowId ?? pkgName)}`;
}

function sanitizeSegment(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'plugin';
}

/** 逐目录 readdir + 标量 copyFile（不用 fs.cp/cpSync）：hermes node22 实测
 * cpSync 遇中文路径**原生崩溃**（exit 127 无异常输出；2026-11-20 dbg5 复现，
 * 本仓工作区路径含中文为常态）——statSync/readdir/readFile/writeFile/
 * symlink(junction)/rmSync 同路径族全部正常，故逐文件手搓。
 * #165 S1 门禁修复：拷贝链 promises 化（node:fs/promises 同 API 族异步形态，
 * 走线程池调度不阻塞 event loop——同步版在 12 包冷启连成 ~13s 同步串，listen
 * 先绑定后 READY 秒出，首个 /v1 请求会被同步段饿死到超时，host-route-table/
 * b2-a4-threadops 门禁同因挂红）。仍不用 fs.cp/promises.cp：cpSync 中文路径
 * 崩溃的 C++ 递归实现面不碰；目录检查仍在 JS 逐项完成，只有普通文件交给
 * 标量 copyFile，避免每件都读入 JS 再打开写出；
 * 排除与具名拒装不变，同目录普通文件限并发，失败等在途结束再退出，不调用有中文路径崩溃记录的递归 cp。
 * 符号链接/特殊项 = 具名拒绝（评审 F3：不做静默跳过——插件包内软链会让
 * staging 静默缺文件，比挂载失败更危险）。 */
async function copyDirRecursive(src: string, dest: string, isPkgRoot = true): Promise<void> {
  const filePairs: Array<[string, string]> = [];
  let queue: Array<{ s: string; d: string; root: boolean }> = [{ s: src, d: dest, root: isPkgRoot }];
  while (queue.length > 0) {
    const nextQueue: Array<{ s: string; d: string; root: boolean }> = [];
    for (let i = 0; i < queue.length; i += 16) {
      const slice = queue.slice(i, i + 16);
      const listed = await Promise.allSettled(slice.map(async (item) => ({
        item,
        entries: await readdirAsync(item.s, { withFileTypes: true }),
      })));
      for (const res of listed) {
        if (res.status === 'rejected') throw res.reason;
        const { item, entries } = res.value;
        for (const entry of entries) {
          const s = join(item.s, entry.name);
          const d = join(item.d, entry.name);
          if (item.root && entry.isDirectory() && entry.name === 'node_modules') {
            // 缺口③修补（TICKET-DSH-WIRE-GAPS-20261128）：包根 node_modules = 插件
            // 自带依赖树（npm 形态体积污染+与宿主双副本风险），不随包拷入 staging；
            // shim junction 注入在拷贝之后落 stageDir/node_modules，不受此排除影响。
            // 排除只落包根一级：深层 vendor 闭包（knowledge 池包 ks/node_modules，
            // ks-host.mjs「外置闭包相对解析」= 必需载荷，宿主依赖树不供给）原样随包
            // 拷——只排真目录，名为 node_modules 的软链仍走下方具名拒装分支。
            continue;
          }
          if (entry.isDirectory()) {
            mkdirSync(d, { recursive: true });
            nextQueue.push({ s, d, root: false });
          } else if (entry.isFile()) {
            filePairs.push([s, d]);
          } else {
            throw new DshBridgeError('bridge_bad_manifest', `package entry ${JSON.stringify(entry.name)} under ${item.s} is a ${entry.isSymbolicLink() ? 'symlink' : 'special file'} - staging copies regular files only (named refusal, not silent absence)`);
          }
        }
      }
    }
    queue = nextQueue;
  }
  let cursor = 0;
  let firstError: unknown = undefined;
  const workerCount = Math.min(8, filePairs.length);
  const copyWithRetry = async (s: string, d: string): Promise<void> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await copyFileAsync(s, d);
        return;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (attempt < 2 && (code === 'UNKNOWN' || code === 'EBUSY' || code === 'EAGAIN' || code === 'EMFILE')) {
          await new Promise((r) => setTimeout(r, 30 * (attempt + 1)));
          continue;
        }
        throw err;
      }
    }
  };
  const workers = Array.from({ length: workerCount }, async () => {
    while (firstError === undefined) {
      const idx = cursor++;
      if (idx >= filePairs.length) break;
      const [s, d] = filePairs[idx]!;
      try {
        await copyWithRetry(s, d);
      } catch (err) {
        if (firstError === undefined) firstError = err;
      }
    }
  });
  await Promise.allSettled(workers);
  if (firstError !== undefined) throw firstError;
}

/** 包入口（exports['./dsh'] 优先 / main / exports['.'] / index.js 兜底；相对
 * staged 包根）。缺口②修补（TICKET-DSH-WIRE-GAPS-20261128）：显式 dsh 出口
 * （字符串或 {default} 形态，'./client' 先例同构）= 宿主装载插件引擎面，优先级
 * 高于 main——旧式包（仅 main）不受影响，向后兼容。 */
function entryOf(manifest: DshPackageManifestLite, stageDir: string): string {
  const candidates: string[] = [];
  const exportsField = (manifest as { exports?: Record<string, unknown> }).exports;
  if (exportsField && typeof exportsField === 'object') {
    const dsh = exportsField['./dsh'];
    if (typeof dsh === 'string') candidates.push(dsh);
    else if (dsh && typeof dsh === 'object' && typeof (dsh as { default?: unknown }).default === 'string') candidates.push((dsh as { default: string }).default);
  }
  if (typeof manifest.main === 'string' && manifest.main.trim()) candidates.push(manifest.main);
  if (exportsField && typeof exportsField === 'object') {
    const dot = exportsField['.'];
    if (typeof dot === 'string') candidates.push(dot);
    else if (dot && typeof dot === 'object' && typeof (dot as { default?: unknown }).default === 'string') candidates.push((dot as { default: string }).default);
  }
  candidates.push('index.js');
  for (const candidate of candidates) {
    if (existsSync(join(stageDir, candidate))) return candidate;
  }
  throw new DshBridgeError('bridge_bad_manifest', `package ${manifest.name}: no resolvable entry (exports['./dsh']/main/exports['.']/index.js) in staged ${stageDir}`);
}

/** vendor shim 包根（runtime/dsh-shims）。编译态 dist/host/dsh → 上四级 =
 * runtime/；源码态 src/host/dsh → 上三级。两级探测，取含 dsh-shims 的那级。 */
export function dshShimsRoot(): string {
  const here = fileURLToPath(import.meta.url);
  for (const up of [4, 3]) {
    const root = resolve(here, ...Array.from({ length: up }, () => '..'), 'dsh-shims');
    if (existsSync(root)) return root;
  }
  throw new DshBridgeError('bridge_bad_manifest', `cannot locate runtime/dsh-shims from ${here} (expected vendor shim packages for DSH plugin mounting)`);
}
