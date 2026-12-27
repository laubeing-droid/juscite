/**
 * DSH 插件运行时上下文（cordis 形状子集 + ALS 异步调用作用域 + 每键审计点）。
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { EventBus } from '../../server/events.js';
import type { HostKeychainFace } from '../../server/keychain-bridge.js';
import { errorMessage } from '../../shared/runtime-utils.js';
import { assertDirectoryKind } from '../event-directory.js';
import type { DshDomainHandle } from './counter.js';
import { DshBridgeError } from './errors.js';
import type { DshToolExec } from './wire/translate.js';
import { buildDshServiceHolder } from './context-services.js';

export const DSH_SERVICE_KEY_MAP = {
  tools: { serviceKey: 'tools', quality: 'direct（注册面本身；批7-03 增 guard 单调拒绝终审=G6）' },
  approval: { serviceKey: 'approvalGate', quality: 'strong（同为 parking + 裁决；本票架-3）' },
  userQuestions: { serviceKey: 'userInputGate', quality: 'strong（§3.3）' },
  attachments: { serviceKey: 'attachments', quality: 'strong' },
  events: { serviceKey: 'events', quality: 'direct（32 kind 目录订阅面，架-2）' },
  emit: { serviceKey: null, quality: 'hub namespaced progress emission projected through the existing event directory (#134)' },
  keychain: { serviceKey: null, quality: 'host keychain bridge; per-plugin namespace; unavailable bridge fails closed (#134)' },
  commands: { serviceKey: null, quality: 'shim-local registry（调用面=具名残项）' },
  webServer: { serviceKey: null, quality: '柜台自持（G1 路由表 exact/prefix/最长前缀/405；counter.ts；真实 HTTP 接线=挂载票残项）' },
  threadRead: { serviceKey: 'store', quality: 'workspace 只读会话投影' },
  connection: { serviceKey: null, quality: '柜台自持（G2 fetch.register exact 路由 + requestRejection Host 栅栏；counter.ts；认证面=serve-entry 接线残项）' },
  storageDomain: { serviceKey: null, quality: '柜台自持（G5 域存储 KvTable/写链/原子落盘/changed 回调；counter.ts）' },
  workingDirectory: { serviceKey: null, quality: '柜台自持（G8 每线程 cwd get/ensure/set；counter.ts；原始项目目录字段=具名残项）' },
  modelText: { serviceKey: 'modelText', quality: 'Juscite 扩展（拟新增；只暴露 complete(input) 与 docs 独占 document 文书会话入口，不是上游 DSH llm 全 API；缺模型调用时抛 model_unavailable，不阻插件挂载）' },
} as const;

export type DshServiceKeyName = keyof typeof DSH_SERVICE_KEY_MAP;
export const DSH_INJECTABLE_KEYS: ReadonlySet<string> = new Set(Object.keys(DSH_SERVICE_KEY_MAP));

export type DshApprovalOutcome = 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable';
export type DshPreExecuteDecision = { kind: 'allow' } | { kind: 'deny'; reason?: string } | { kind: 'cancel'; reason?: string } | { kind: 'ask'; reason?: string; displayReason?: unknown };
export interface DshCommandRecord { name: string; [key: string]: unknown }
export interface WaterfallEntry { pluginId: string; event: string; handler: (exec: Partial<DshToolExec>, next: () => Promise<'next'>) => Promise<unknown> | unknown }
export type DshToolGuard = (exec: Readonly<DshToolExec>, origin: Readonly<{ module: string; name: string; registered: boolean; caseId?: string; policy: 'auto' | 'on-request' | 'never' }>) => string | undefined;
export type DshCounterAudit = (key: string, op: string, outcome: 'ok' | 'error', detail?: string) => void;
export interface DshQuestionsAnswer { id: string; selected: string[]; custom?: string }
export interface DshDocumentSnapshot {
  documentId: string; revision: number; title?: string; text: string; contentComplete?: boolean;
  frozenReferences?: Array<{ anchorId?: string; start: number; end: number; text: string }>;
}
export interface DshDocumentChatFace {
  createThread(input: { documentId: string; title?: string }): Promise<{ ok: true; threadId: string }>;
  read(input: { documentId: string; threadId: string }): Promise<{ ok: true; threadId: string; documentId: string; status: string; turns: Array<{ id: string; status: string; error?: string; mode?: string; document?: { documentId: string; revision: number; title?: string; contentComplete: boolean }; items: Array<{ id: string; turnId: string; kind: string; role?: string; status?: string; text?: string; displayText?: string; message?: string }> }> }>;
  turn(input: { documentId: string; threadId: string; prompt: string; displayText?: string; documentContext?: DshDocumentSnapshot; toolPolicy?: 'none' | { allow: string[] }; memoryPolicy?: 'none' }): Promise<{ ok: true; turnId: string }>;
  interrupt(input: { documentId: string; threadId: string; turnId: string; reason?: string }): Promise<{ ok: true }>;
  clear(input: { documentId: string; threadId: string }): Promise<{ ok: true; cleared: number }>;
  events(input: { documentId: string; threadId: string; sinceSeq?: number }): Promise<{ ok: true; threadId: string; documentId: string; events: Array<Record<string, unknown>> }>;
}

type ShareCase = (actor: { principalId: string; organizationId: string }, id: string, purpose: 'export' | 'private') => object;
interface ThreadRead {
  getThread(id: string): { id: string; status: string; case_id?: string | null } | undefined;
  listItemsOfThread(id: string): { id: string; turnId: string; kind: string; text: string; quoted?: Array<{ sourceThread: string; sourceSeq: number; text: string }> }[];
}

export interface DshContextServices {
  bindShareCase?: (read: ShareCase) => () => void; shareCase?: ShareCase;
  bindSharedDocuments?: (owner: object) => () => void; sharedDocuments?: () => object | undefined;
  threadRead?: ThreadRead; keychain?: HostKeychainFace;
  emitProgress?: (threadId: string, fields: Record<string, unknown>) => void;
  toolsRegister: (definition: unknown) => () => void; guardRegister: (guard: DshToolGuard) => () => void;
  approvalRequest: (req: { threadId: string; tool?: string; args?: Record<string, unknown> }) => Promise<DshApprovalOutcome>;
  questionsAsk: (input: { threadId: string; questions?: unknown; prompt?: unknown }) => Promise<{ answers: DshQuestionsAnswer[] }>;
  questionsAskTimed: (input: { threadId: string; questions?: unknown; prompt?: unknown }, callId: unknown, timeoutMs: number) => Promise<Record<string, unknown>>;
  attachmentsPut: ((input: unknown) => Promise<unknown>) | undefined;
  attachmentsGetMeta: ((id: string) => Promise<unknown>) | undefined;
  attachmentsReadContent: ((id: string) => Promise<unknown>) | undefined;
  webServerRegister: (route: unknown) => () => void;
  connectionFetchRegister: (route: unknown) => () => void;
  connectionRequestRejection: (headers: unknown) => 403 | 401 | undefined;
  connectionRequestHeaders?: () => Record<string, string>;
  connectionAssertOutbound?: (domain: string) => void;
  storageDomainOpen: (def: unknown) => Promise<DshDomainHandle>;
  workingDirectoryGet: (threadId: string) => string;
  workingDirectoryEnsure: (threadId: string) => Promise<string>;
  workingDirectorySet: (threadId: string, path: string) => Promise<string>;
  modelTextDocument?: DshDocumentChatFace;
  modelTextComplete?: (input: import('../../delegate/structured-output.js').StructuredRequest & {
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
    model: string; temperature?: number; maxTokens?: number; timeoutMs?: number; signal?: AbortSignal;
  }) => Promise<{ text: string; model: string; usage: { promptTokens: number; completionTokens: number; totalTokens: number; costUsd?: number }; durationMs: number; structuredOutput?: import('../../delegate/structured-output.js').StructuredOutput }>;
}

export interface DshPluginContextOptions {
  pluginId: string; inject: readonly string[]; bus: EventBus; services: DshContextServices;
  collectDisposer: (fn: () => void) => void; registerWaterfall: (entry: WaterfallEntry) => () => void;
  registerCommand: (record: DshCommandRecord) => () => void; audit: DshCounterAudit;
}
export interface DshCallScope { threadId: string; callId?: string }
interface LiveCall { threadId: string; callId: string; closed: boolean }
type DshServiceAccess = Record<string, unknown>;

export class DshPluginContext {
  readonly pluginId: string;
  readonly face: DshServiceAccess;
  private readonly opts: DshPluginContextOptions;
  private readonly callScopes = new AsyncLocalStorage<LiveCall>();
  private liveCallSeq = 0;
  readonly commands: { register: (cmd: DshCommandRecord) => () => void };

  constructor(opts: DshPluginContextOptions) {
    this.opts = opts; this.pluginId = opts.pluginId;
    this.commands = {
      register: (cmd: DshCommandRecord) => typeof cmd?.name !== 'string' || !cmd.name.trim()
        ? this.auditSync('commands', 'register', () => { throw new DshBridgeError('bridge_bad_decl', `${opts.pluginId}: ctx.commands.register needs a command name`); })
        : this.auditSync('commands', 'register', () => opts.registerCommand({ ...cmd }), () => cmd.name),
    };
    this.face = this.buildFace();
  }

  private auditSync<T>(key: string, op: string, fn: () => T, okDetail?: (r: T) => string | undefined): T {
    try { const r = fn(); this.opts.audit(key, op, 'ok', okDetail?.(r)); return r; }
    catch (err) { this.opts.audit(key, op, 'error', errorMessage(err)); throw err; }
  }

  private auditAsync<T>(key: string, op: string, fn: () => Promise<T>, okDetail?: (r: T) => string | undefined): Promise<T> {
    return fn().then((r) => { this.opts.audit(key, op, 'ok', okDetail?.(r)); return r; }, (err) => { this.opts.audit(key, op, 'error', errorMessage(err)); throw err; });
  }

  runInCallScope<T>(scope: DshCallScope, fn: () => Promise<T>): Promise<T> {
    const live: LiveCall = { threadId: scope.threadId, callId: scope.callId?.trim() || `call_${++this.liveCallSeq}`, closed: false };
    return this.callScopes.run(live, fn).finally(() => { live.closed = true; });
  }

  currentCall(): LiveCall | undefined {
    const live = this.callScopes.getStore();
    if (!live) return undefined;
    if (live.closed) throw new DshBridgeError('bridge_call_scope_closed', `${this.pluginId}: tool call ${live.callId} (thread ${live.threadId}) has already settled - late approval/question/progress entry refused (named, fail closed)`);
    return live;
  }

  private requireCallScope(at: string): string {
    const live = this.currentCall();
    if (!live) throw new DshBridgeError('bridge_bad_decl', `${this.pluginId}: ${at} outside a tool-call scope has no thread ownership (asks ride the running turn, I-3/A7 semantics)`);
    return live.threadId;
  }

  inject(keys: readonly string[], cb: (ctx: DshServiceAccess) => void): void {
    for (const key of keys) this.requireServiceKey(key, 'ctx.inject');
    cb(this.face);
  }

  on(event: string, handler: (arg0: unknown, arg1?: unknown) => unknown): () => void {
    if (typeof event !== 'string' || typeof handler !== 'function') throw new DshBridgeError('bridge_bad_decl', `${this.opts.pluginId}: ctx.on(event, handler) needs both arguments`);
    if (event === 'tools/pre-execute') {
      return this.auditSync('events', 'on', () => this.opts.registerWaterfall({ pluginId: this.pluginId, event, handler: handler as WaterfallEntry['handler'] }), () => event);
    }
    assertDirectoryKind(event, 'subscribe');
    return this.auditSync('events', 'on', () => {
      const dispose = this.opts.bus.subscribeAll((threadId, ev) => { if (ev.kind === event) handler(ev, threadId); });
      this.opts.collectDisposer(dispose);
      return dispose;
    }, () => event);
  }

  effect(setup: () => unknown): () => void {
    const result = setup();
    if (typeof result === 'function') { this.opts.collectDisposer(result as () => void); return result as () => void; }
    return () => undefined;
  }

  private buildFace(): DshServiceAccess {
    const holder = buildDshServiceHolder({
      pluginId: this.pluginId, opts: this.opts,
      auditSync: (k, op, fn, d) => this.auditSync(k, op, fn, d),
      auditAsync: (k, op, fn, d) => this.auditAsync(k, op, fn, d),
      currentCall: () => this.currentCall(), requireCallScope: (at) => this.requireCallScope(at),
      on: (e, h) => this.on(e, h),
    });
    holder.name = this.pluginId;
    holder.on = (e: string, h: (a: unknown, b?: unknown) => unknown) => this.on(e, h);
    holder.effect = (s: () => unknown) => this.effect(s);
    holder.inject = (ks: readonly string[], cb: (c: unknown) => void) => this.inject(ks, cb as (c: DshServiceAccess) => void);
    holder.commands = this.commands;
    return new Proxy(holder, {
      get: (h, prop) => {
        if (typeof prop !== 'string') return undefined;
        if (prop in h) return h[prop];
        if (DSH_INJECTABLE_KEYS.has(prop)) throw new DshBridgeError('bridge_unsupported_service', `${this.opts.pluginId}: service ${JSON.stringify(prop)} is in the DSH mapping table but was not injected by this plugin (declare it in inject)`);
        throw new DshBridgeError('bridge_unsupported_service', `${this.opts.pluginId}: service ${JSON.stringify(prop)} has no Juscite shim equivalent (subset: ${[...DSH_INJECTABLE_KEYS].join(', ')}) - named refusal, not silent absence`);
      },
    });
  }

  requireServiceKey(key: string, at: string): void {
    if (!DSH_INJECTABLE_KEYS.has(key)) throw new DshBridgeError('bridge_unsupported_service', `${this.pluginId}: inject ${JSON.stringify(key)} at ${at} has no Juscite shim equivalent (subset: ${[...DSH_INJECTABLE_KEYS].join(', ')}) - named refusal, not silent absence`);
  }
}
