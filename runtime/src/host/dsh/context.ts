/**
 * DSH 插件运行时上下文（cordis 形状子集；批2-01 架-1/3；批7-03「hub 柜台全开」）。
 *
 * DSH 持久插件拿到的 ctx 是全量进程内 Cordis Context（DSH 参照笔记 §5.1，2026-11-19：
 * 服务键开放 + ctx.on/effect/inject 等框架继承面）。本仓**只收子集**（形状
 * 对齐、语义收紧是 module-contract §7.1 乙案的既定取向）：
 *   - 服务键四键先行（批2-01 范围句）：tools / approval / commands / events；
 *     另带 contract §3.2 映射表的两条「✅ 强」直映：userQuestions→userInputGate、
 *     attachments→attachments（映射表是封闭、可枚举、逐条带质量标注的唯一扩展入口）；
 *   - 批7-03（issue #21 业主令「hub 柜台全开」）：G 族差口全以 ctx 键形态补齐——
 *     webServer（G1 路由表）/ connection（G2 fetch 路由+栅栏）/ storageDomain
 *     （G5 域存储）/ workingDirectory（G8 每线程 cwd）为柜台自持键
 *     （serviceKey=null，背书面=dsh/counter.ts）；tools 键增 guard 面（G6 单调
 *     拒绝终审）；exec 增 parent/rootCallId（G7，wire/translate.ts）。插件面
 *     唯一入口=ctx（铁律 3⑤）：柜台背书不经 ctx 一概不可达；
 *   - **每键带审计日志点**（业主令②）：柜台每次服务调用经 audit 点留痕
 *     （谁/哪个键/何时/结果；存储簿=dsh/counter.ts DshAuditLog；与 I-2 事件
 *     目录、I-3 审批门同一治理级别）；
 *   - 表外键访问 = Proxy 具名抛错 bridge_unsupported_service（不静默 undefined，
 *     §3.2：静默缺失比加载失败危险）；
 *   - ctx.on：目录内 kind → EventBus 进程级旁听（架-2：插件可订阅不可私造）；
 *     'tools/pre-execute' → 本 shim 的工具前置 waterfall（架-3 审批兼容面）；
 *     其余（'llm/stream' 等 DSH 域事件）→ 具名失败 bridge_unsupported_event；
 *   - ctx.effect(setup)：setup() 返回函数即 disposer（Cordis effect 语义子集）；
 *   - ctx.commands：登记面（斜杠命令的调用面在 Juscite 壳侧尚未成形——具名残项，
 *     登记可观测不静默）。
 *
 * #134 adds injected emit/keychain. emit is limited to the plugin-owned
 * pipeline_stage directory event; lifecycle/approval event forgery is refused.
 * 不提供（Proxy 拒绝）：ctx.plugin/
 * loader/get/set/extend/isolate/intercept/timer（Cordis 框架内部面）。
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { EventBus } from '../../server/events.js';
import { assertDirectoryKind } from '../event-directory.js';
import { DshBridgeError } from './errors.js';
import type { DshDomainHandle } from './counter.js';
import type { DshToolExec } from './wire/translate.js';
import type { HostKeychainFace } from '../../server/keychain-bridge.js';

/** DSH 侧服务键 → Juscite ServiceKey 映射（封闭、可枚举、逐条带质量标注；
 * module-contract §3.2 表的 shim 实装）。serviceKey=null = shim 自持面（不经
 * ServiceKey 注入）。批7-03 增 G 族四键（G1/G2/G5/G8，柜台自持=counter.ts
 * 背书；G6=tools 键 guard 面；G3=挂载期 compat 预检非 ctx 键；G7=exec 字段；
 * G4=Client 半整面 FREEZE 不搬）。runtime 侧直映单一真源（host.ts 不再抄第二份）。 */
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

/** inject 白名单 = 映射表的键集合。 */
export const DSH_INJECTABLE_KEYS: ReadonlySet<string> = new Set(Object.keys(DSH_SERVICE_KEY_MAP));

/** DSH approval 闭集（DSH 官方 approval 子系统文档口径：fail-closed）。 */
export type DshApprovalOutcome = 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable';

/** 工具前置 waterfall 决策（P1-HOST-API §2.5：tools/pre-execute 返回空间）。 */
export type DshPreExecuteDecision =
  | { kind: 'allow' }
  | { kind: 'deny'; reason?: string }
  | { kind: 'cancel'; reason?: string }
  | { kind: 'ask'; reason?: string; displayReason?: unknown };

export interface DshCommandRecord {
  name: string;
  /** 其余字段原样保留（DSH human command 的确切定义形状标 UNKNOWN 残项）。 */
  [key: string]: unknown;
}

/** waterfall 监听器注册项。 */
export interface WaterfallEntry {
  pluginId: string;
  event: string;
  handler: (exec: Partial<DshToolExec>, next: () => Promise<'next'>) => Promise<unknown> | unknown;
}

/** G6 tools.guard（上游 ToolGuard 同形：contracts.ts:391）——单调拒绝终审：
 * 返回拒绝理由字符串=拒（后续监听器/审批无法翻案），undefined=放行。宿主管线
 * 在 pre-execute waterfall 与审批解决之后、execute 之前逐个求值（首个理由即拒）。 */
export type DshToolGuard = (exec: Readonly<DshToolExec>, origin: Readonly<{
  module: string; name: string; registered: boolean; caseId?: string; policy: 'auto' | 'on-request' | 'never'
}>) => string | undefined;

/** 审计点（柜台每键每次服务调用回调一次；存储簿=DshAuditLog）。 */
export type DshCounterAudit = (key: string, op: string, outcome: 'ok' | 'error', detail?: string) => void;

export interface DshQuestionsAnswer {
  id: string;
  selected: string[];
  custom?: string;
}

/** P03-W06：文书专属会话快照（当轮注入的文书材料；主机侧来自 docs 读原件快照）。 */
export interface DshDocumentSnapshot {
  documentId: string;
  revision: number;
  title?: string;
  text: string;
  contentComplete?: boolean;
  frozenReferences?: Array<{ anchorId?: string; start: number; end: number; text: string }>;
}

/** P03-W06：docs 独占 `ctx.modelText.document` 宿主入口——宿主生成线程并按
 * documentId 授权绑定（外部不得指定/猜测线程 ID 取得权限）；普通线程 HTTP/Store
 * 入口默认隔离文书线程。 */
export interface DshDocumentChatFace {
  createThread(input: { documentId: string; title?: string }): Promise<{ ok: true; threadId: string }>;
  read(input: { documentId: string; threadId: string }): Promise<{
    ok: true; threadId: string; documentId: string; status: string;
    turns: Array<{ id: string; status: string; error?: string; mode?: string;
      document?: { documentId: string; revision: number; title?: string; contentComplete: boolean };
      items: Array<{ id: string; turnId: string; kind: string; role?: string; status?: string; text?: string; displayText?: string; message?: string }> }>;
  }>;
  turn(input: { documentId: string; threadId: string; prompt: string; displayText?: string; documentContext?: DshDocumentSnapshot; toolPolicy?: 'none' | { allow: string[] }; memoryPolicy?: 'none' }): Promise<{ ok: true; turnId: string }>;
  interrupt(input: { documentId: string; threadId: string; turnId: string; reason?: string }): Promise<{ ok: true }>;
  clear(input: { documentId: string; threadId: string }): Promise<{ ok: true; cleared: number }>;
  /** P13-W152 A1298：按现账本读取文书专属线程事件（只读投影，不建新服务）。 */
  events(input: { documentId: string; threadId: string; sinceSeq?: number }): Promise<{ ok: true; threadId: string; documentId: string; events: Array<Record<string, unknown>> }>;
}

/** 宿主装配的服务实现闭包（threadId 由 ctx.callScope 绑定后随调用传入）。 */
type ShareCase = (actor: { principalId: string; organizationId: string }, id: string, purpose: 'export' | 'private') => object;
interface ThreadRead {
  getThread(id: string): { id: string; status: string; case_id?: string | null } | undefined;
  listItemsOfThread(id: string): { id: string; turnId: string; kind: string; text: string;
    quoted?: Array<{ sourceThread: string; sourceSeq: number; text: string }> }[];
}

export interface DshContextServices {
  bindShareCase?: (read: ShareCase) => () => void;
  shareCase?: ShareCase;
  bindSharedDocuments?: (owner: object) => () => void;
  sharedDocuments?: () => object | undefined;
  threadRead?: ThreadRead;
  keychain?: HostKeychainFace;
  emitProgress?: (threadId: string, fields: Record<string, unknown>) => void;
  toolsRegister: (definition: unknown) => () => void;
  /** G6（批7-03）：单调拒绝终审登记（宿主管线审批后 execute 前求值）。 */
  guardRegister: (guard: DshToolGuard) => () => void;
  approvalRequest: (req: { threadId: string; tool?: string; args?: Record<string, unknown> }) => Promise<DshApprovalOutcome>;
  /** userQuestions.ask（A7 gate 真流：item + 事件对 + parking）。 */
  questionsAsk: (input: { threadId: string; questions?: unknown; prompt?: unknown }) => Promise<{ answers: DshQuestionsAnswer[] }>;
  /** userQuestions.askTimed（DSH 语义：超时返回 {pending, callId, message}）。 */
  questionsAskTimed: (input: { threadId: string; questions?: unknown; prompt?: unknown }, callId: unknown, timeoutMs: number) => Promise<Record<string, unknown>>;
  attachmentsPut: ((input: unknown) => Promise<unknown>) | undefined;
  attachmentsGetMeta: ((id: string) => Promise<unknown>) | undefined;
  attachmentsReadContent: ((id: string) => Promise<unknown>) | undefined;
  /** G1（批7-03）：webServer 柜台路由表（counter.ts DshWebServerTable）。 */
  webServerRegister: (route: unknown) => () => void;
  /** G2（批7-03）：connection 柜台（fetch exact 路由 + Host 栅栏）。 */
  connectionFetchRegister: (route: unknown) => () => void;
  connectionRequestRejection: (headers: unknown) => 403 | 401 | undefined;
  connectionRequestHeaders?: () => Record<string, string>;
  connectionAssertOutbound?: (domain: string) => void;
  /** G5（批7-03）：storageDomain 柜台（域存储单例注册表）。 */
  storageDomainOpen: (def: unknown) => Promise<DshDomainHandle>;
  /** G8（批7-03）：workingDirectory 柜台（threadId 由 hub callScope 解析后传入）。 */
  workingDirectoryGet: (threadId: string) => string;
  workingDirectoryEnsure: (threadId: string) => Promise<string>;
  workingDirectorySet: (threadId: string, path: string) => Promise<string>;
  /** P03-W06：docs 独占文书会话宿主入口（仅 docs 插件装配时提供；缺省不可得）。 */
  modelTextDocument?: DshDocumentChatFace;
  /** P15-W01 modelText（MEM-TEXT-API-01）：宿主惰性 callback；缺省时调用侧具名 fail-closed。 */
  modelTextComplete?: (input: import('../../delegate/structured-output.js').StructuredRequest & {
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
    model: string;
    temperature?: number;
    maxTokens?: number;
    timeoutMs?: number;
    signal?: AbortSignal;
  }) => Promise<{ text: string; model: string; usage: { promptTokens: number; completionTokens: number; totalTokens: number; costUsd?: number }; durationMs: number; structuredOutput?: import('../../delegate/structured-output.js').StructuredOutput }>;
}

export interface DshPluginContextOptions {
  pluginId: string;
  inject: readonly string[];
  bus: EventBus;
  services: DshContextServices;
  /** shim 级 disposer 收集（bus 旁听 tap 等；ModuleHost 不知的资源面）。 */
  collectDisposer: (fn: () => void) => void;
  /** waterfall 登记处（DshPluginHost 持有全局表）。 */
  registerWaterfall: (entry: WaterfallEntry) => () => void;
  /** 命令登记处（DshPluginHost 持有全局表）。 */
  registerCommand: (record: DshCommandRecord) => () => void;
  /** 每键审计日志点（批7-03 业主令②；宿主供 DshAuditLog 落簿闭包）。 */
  audit: DshCounterAudit;
}

/** 一次工具调用期的服务绑定（宿主管线构造；ctx.services 闭包经
 * AsyncLocalStorage 作用域读取——#165 S3 异步隔离）。 */
export interface DshCallScope {
  threadId: string;
  /** 本次调用的关联键（Pi 面=Pi toolCallId；缺省由 hub 生成）。 */
  callId?: string;
}

/** ALS 作用域内的活调用资格（进入时 open；runInCallScope finally 关闭）。
 * 派生异步回调在 run 返回后仍能经 ALS 读到本对象——`closed` 标志即「调用
 * 资格已结算/取消」，迟到的审批/提问/写入/进度入口先核对它再继续。 */
interface LiveCall {
  threadId: string;
  callId: string;
  closed: boolean;
}

export class DshPluginContext {
  readonly pluginId: string;
  /** 插件面：本上下文以 Proxy 呈现（属性访问 = 服务键；表外键具名抛错）。
   * 宿主把 face（不是 this 本体）交给插件 apply。 */
  readonly face: DshServiceAccess;
  private readonly opts: DshPluginContextOptions;
  /**
   * #165 S3 异步隔离（方案 §3.3；§2 缺口表「宿主每插件一个 DshPluginContext，
   * 用单个可覆盖的 callScope 保存线程」）：私有单值 callScope 换成 Node 原生
   * AsyncLocalStorage 绑定的调用上下文——并发工具调用各持 ALS 作用域（串案
   * 同名工具并发不再共享/互覆线程归属），waterfall、审批等待、执行链全部
   * 覆盖；派生异步回调退出后仍能读到本作用域，`closed` 资格标志供迟到入口
   * 具名拒绝。公开 ctx 形状零变化（face 一次构造；ALS 只影响内部归属解析）。
   */
  private readonly callScopes = new AsyncLocalStorage<LiveCall>();
  private liveCallSeq = 0;
  /** 斜杠命令登记面（四键先行；调用面=具名残项）。 */
  readonly commands: { register: (cmd: DshCommandRecord) => () => void };

  constructor(opts: DshPluginContextOptions) {
    this.opts = opts;
    this.pluginId = opts.pluginId;
    this.commands = {
      register: (cmd: DshCommandRecord) => {
        if (typeof cmd?.name !== 'string' || !cmd.name.trim()) {
          return this.auditSync('commands', 'register', () => {
            throw new DshBridgeError('bridge_bad_decl', `${opts.pluginId}: ctx.commands.register needs a command name`);
          });
        }
        return this.auditSync('commands', 'register', () => opts.registerCommand({ ...cmd }), () => cmd.name);
      },
    };
    this.face = this.buildFace();
  }

  // ---- 每键审计日志点（批7-03 业主令②：谁/哪个键/何时/结果） ----

  /** 同步服务调用包裹：结果（含错误）落审计簿后原样透传/重抛。 */
  private auditSync<T>(key: string, op: string, fn: () => T, okDetail?: (r: T) => string | undefined): T {
    try {
      const r = fn();
      this.opts.audit(key, op, 'ok', okDetail?.(r));
      return r;
    } catch (err) {
      this.opts.audit(key, op, 'error', String((err as Error)?.message ?? err));
      throw err;
    }
  }

  /** 异步服务调用包裹（拒绝也落审计簿）。 */
  private auditAsync<T>(key: string, op: string, fn: () => Promise<T>, okDetail?: (r: T) => string | undefined): Promise<T> {
    return fn().then(
      (r) => {
        this.opts.audit(key, op, 'ok', okDetail?.(r));
        return r;
      },
      (err) => {
        this.opts.audit(key, op, 'error', String((err as Error)?.message ?? err));
        throw err;
      },
    );
  }

  /**
   * 宿主管线在每次工具调用进入时绑定线程归属，覆盖完整 waterfall、等待和
   * 执行链（host.ts shimExecPipeline 的 async 体整体入 run）。返回时（正常
   * 结算/取消/抛错）关闭调用资格：迟到的审批/提问/写入/进度入口读到
   * `closed=true` 具名拒绝，不进活动回合。
   */
  runInCallScope<T>(scope: DshCallScope, fn: () => Promise<T>): Promise<T> {
    const live: LiveCall = {
      threadId: scope.threadId,
      callId: scope.callId?.trim() || `call_${++this.liveCallSeq}`,
      closed: false,
    };
    return this.callScopes.run(live, fn).finally(() => {
      live.closed = true;
    });
  }

  /**
   * 作用域归属解析（审批/提问/workingDirectory/存储/事件依赖同一作用域）：
   * 无作用域（脱离工具调用的独立管理入口）→ undefined（调用方沿用现有权限
   * 规则）；作用域在场但已关闭（派生异步回调迟到）→ 具名拒绝。
   */
  currentCall(): LiveCall | undefined {
    const live = this.callScopes.getStore();
    if (!live) return undefined;
    if (live.closed) {
      throw new DshBridgeError('bridge_call_scope_closed', `${this.pluginId}: tool call ${live.callId} (thread ${live.threadId}) has already settled - late approval/question/progress entry refused (named, fail closed)`);
    }
    return live;
  }

  private requireCallScope(at: string): string {
    const live = this.currentCall();
    if (!live) {
      throw new DshBridgeError('bridge_bad_decl', `${this.pluginId}: ${at} outside a tool-call scope has no thread ownership (asks ride the running turn, I-3/A7 semantics)`);
    }
    return live.threadId;
  }

  /** Cordis inject 语义子集：服务已就绪（静态装配）→ 立即回调（P1 §3.2 同款）。
   * PIT #78（RV-31）：回调收到与 apply 同一插件 face（受 inject 白名单约束的
   * 服务键全在 face holder 上）——传内部实例 this 的话 services 键（tools 等）
   * 全 undefined，嵌套 inject 写法在回调里 TypeError。 */
  inject(keys: readonly string[], cb: (ctx: DshServiceAccess) => void): void {
    for (const key of keys) this.requireServiceKey(key, 'ctx.inject');
    cb(this.face);
  }

  /**
   * 事件订阅（cordis ctx.on 子集）：
   *   - 32 kind 目录内 → EventBus 进程级旁听，**只投递与订阅名同 kind 的事件**
   *     （PIT #75：bus 旁听是全量扇出，闭包按 kind 过滤后才是命名订阅）；
   *   - 'tools/pre-execute' → shim waterfall（架-3 审批兼容面）；
   *   - 其余 → 具名失败（目录外 kind 不存在「私造」，DSH 域事件无本仓等价）。
   */
  on(event: string, handler: (arg0: unknown, arg1?: unknown) => unknown): () => void {
    if (typeof event !== 'string' || typeof handler !== 'function') {
      throw new DshBridgeError('bridge_bad_decl', `${this.opts.pluginId}: ctx.on(event, handler) needs both arguments`);
    }
    if (event === 'tools/pre-execute') {
      return this.auditSync('events', 'on', () =>
        this.opts.registerWaterfall({
          pluginId: this.pluginId,
          event,
          handler: handler as WaterfallEntry['handler'],
        }), () => event);
    }
    assertDirectoryKind(event, 'subscribe');
    return this.auditSync('events', 'on', () => {
      const dispose = this.opts.bus.subscribeAll((threadId, ev) => {
        // PIT #75（RV-28）：命名订阅按订阅名过滤 kind——bus 旁听面是全量扇出，
        // 不比较 kind 会把无关事件（如 turn_started）喂进 usage 订阅者。
        if (ev.kind !== event) return;
        handler(ev, threadId);
      });
      this.opts.collectDisposer(dispose);
      return dispose;
    }, () => event);
  }

  /** Cordis effect 子集：setup 返回函数即 disposer（host-plugin.md:65 口径）。 */
  effect(setup: () => unknown): () => void {
    const result = setup();
    if (typeof result === 'function') {
      this.opts.collectDisposer(result as () => void);
      return result as () => void;
    }
    return () => undefined;
  }

  /** 插件面（挂载期构造一次）：框架动词（on/effect/inject/name）+ 注入服务键
   * 全在 holder 上（属性访问直取）；Proxy 具名抛错替代 undefined（§3.2 fail-closed）。 */
  private buildFace(): DshServiceAccess {
    const holder = this.createServiceHolder() as DshServiceHolder & Record<string, unknown>;
    holder.name = this.pluginId;
    holder.on = (event: string, handler: (arg0: unknown, arg1?: unknown) => unknown) => this.on(event, handler);
    holder.effect = (setup: () => unknown) => this.effect(setup);
    holder.inject = (keys: readonly string[], cb: (ctx: unknown) => void) => this.inject(keys, cb as (ctx: DshServiceAccess) => void);
    holder.commands = this.commands;
    const known = new Set<string>(DSH_INJECTABLE_KEYS);
    return new Proxy(holder, {
      get: (h, prop) => {
        if (typeof prop !== 'string' || typeof prop === 'symbol') return undefined;
        if (prop in h) return h[prop];
        if (known.has(prop)) {
          throw new DshBridgeError('bridge_unsupported_service', `${this.opts.pluginId}: service ${JSON.stringify(prop)} is in the DSH mapping table but was not injected by this plugin (declare it in inject)`);
        }
        throw new DshBridgeError('bridge_unsupported_service', `${this.opts.pluginId}: service ${JSON.stringify(prop)} has no Juscite shim equivalent (subset: ${[...DSH_INJECTABLE_KEYS].join(', ')}) - named refusal, not silent absence`);
      },
    }) as DshServiceAccess;
  }

  private createServiceHolder(): DshServiceHolder {
    const o = this.opts;
    const holder: DshServiceHolder = {};
    const injected = new Set(o.inject);
    if (injected.has('emit')) {
      holder.emit = (event: string, fields: Record<string, unknown> = {}, threadId?: string) =>
        this.auditSync('emit', 'pipeline_stage', () => {
          const eventName = `${this.pluginId}.pipeline_stage`;
          // Plugins cannot forge lifecycle/approval events or another module's
          // namespace. Keep kind=pipeline_stage for existing shell consumers;
          // eventName carries the directory-qualified plugin event identity.
          if (event !== 'pipeline_stage' && event !== eventName) {
            throw new DshBridgeError('bridge_unsupported_event', 'only the plugin-owned pipeline_stage event is declared');
          }
          assertDirectoryKind('pipeline_stage', 'emit');
          const live = this.currentCall();
          if (threadId !== undefined && live && threadId !== live.threadId) {
            throw new DshBridgeError('bridge_bad_decl', 'event thread conflicts with the active tool-call scope');
          }
          const owner = threadId ?? this.requireCallScope('emit');
          if (!o.services.emitProgress) throw new DshBridgeError('bridge_unsupported_service', 'event emission is not wired');
          const { kind: _kind, seq: _seq, timestamp: _timestamp, threadId: _thread, turnId: _turn, itemId: _item, ...payload } = fields;
          o.services.emitProgress(owner, { ...payload, pluginId: this.pluginId, eventName });
        }, () => `${this.pluginId}.pipeline_stage`);
    }
    if (injected.has('keychain')) {
      const call = async (op: 'get' | 'has' | 'set' | 'delete', name: string, value?: string): Promise<string | null | boolean | void> => {
        try {
          this.currentCall(); // reject late calls after the owning tool settled
          if (typeof name !== 'string' || !/^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,127}$/.test(name) || name.includes('..')) {
            throw new DshBridgeError('bridge_bad_decl', 'invalid plugin keychain key');
          }
          const bridge = o.services.keychain;
          if (!bridge) throw new DshBridgeError('bridge_unsupported_service', 'host keychain bridge unavailable');
          const key = `plugins.${this.pluginId}.${name}`;
          let result: string | null | boolean | void = undefined;
          if (op === 'get') result = await bridge.get(key);
          else if (op === 'has') {
            if (!bridge.has) throw new DshBridgeError('bridge_unsupported_service', 'keychain presence unavailable');
            result = await bridge.has(key);
          }
          else if (op === 'delete') await bridge.delete(key);
          else {
            if (typeof value !== 'string') throw new DshBridgeError('bridge_bad_decl', 'keychain value must be a string');
            await bridge.set(key, value);
          }
          o.audit('keychain', op, 'ok');
          return result;
        } catch (err) {
          // Never log keys, values, or a downstream message that may echo them.
          o.audit('keychain', op, 'error');
          throw err;
        }
      };
      holder.keychain = {
        has: (name: string) => call('has', name),
        get: (name: string) => call('get', name),
        set: (name: string, value: string) => call('set', name, value),
        delete: (name: string) => call('delete', name),
      };
    }
    if (injected.has('tools')) {
      holder.tools = {
        register: (definition: unknown) =>
          this.auditSync('tools', 'register', () => o.services.toolsRegister(definition), () => typeof (definition as { name?: unknown })?.name === 'string' ? (definition as { name: string }).name : undefined),
        // G6（批7-03）：单调拒绝终审登记（上游 ctx.tools.guard 同面）
        guard: (guard: unknown) => {
          if (typeof guard !== 'function') {
            return this.auditSync('tools', 'guard', () => {
              throw new DshBridgeError('bridge_bad_decl', `${o.pluginId}: ctx.tools.guard(fn) needs a guard function (execution) => string|undefined`);
            });
          }
          return this.auditSync('tools', 'guard', () => o.services.guardRegister(guard as DshToolGuard));
        },
      };
    }
    if (injected.has('approval')) {
      holder.approval = {
        request: (req?: { threadId?: string; tool?: string; args?: Record<string, unknown> }) =>
          this.auditAsync('approval', 'request', () => {
            // #165 S3（方案 §3.3）：插件显式填写 thread 与 ALS 作用域冲突 =
            // 具名拒绝（不静默改写归属；§2 缺口表「插件主动审批支持显式填写
            // thread」）。无显式 thread 时沿用作用域归属（requireCallScope 同
            // 判：作用域缺席=具名拒绝，关闭=具名拒绝）。
            const explicit = req?.threadId;
            if (explicit !== undefined && explicit !== '') {
              const live = this.currentCall();
              if (live && live.threadId !== explicit) {
                throw new DshBridgeError('bridge_bad_decl', `${o.pluginId}: explicit approval threadId ${JSON.stringify(explicit)} conflicts with the tool-call scope thread ${live.threadId} (named refusal, I-3/A7 attribution)`);
              }
            }
            return o.services.approvalRequest({ threadId: explicit ?? this.requireCallScope('approval.request'), tool: req?.tool, args: req?.args });
          }, (r) => r),
      };
    }
    if (injected.has('userQuestions')) {
      holder.userQuestions = {
        ask: (request?: { questions?: unknown; prompt?: unknown } & Record<string, unknown>) => {
          const threadId = this.requireCallScope('userQuestions.ask');
          return this.auditAsync('userQuestions', 'ask', () => o.services.questionsAsk({ threadId, questions: request?.questions, prompt: request?.prompt }), (r) => `answers=${r.answers.length}`);
        },
        askTimed: (request: Record<string, unknown> = {}, callId?: unknown, timeoutMs: number = 120_000) => {
          const threadId = this.requireCallScope('userQuestions.askTimed');
          return this.auditAsync('userQuestions', 'askTimed', () => o.services.questionsAskTimed({ threadId, questions: request.questions, prompt: request.prompt }, callId, timeoutMs));
        },
      };
    }
    if (injected.has('attachments')) {
      holder.attachments = {
        put: o.services.attachmentsPut && ((input: unknown) => this.auditAsync('attachments', 'put', () => o.services.attachmentsPut!(input))),
        getMeta: o.services.attachmentsGetMeta && ((id: string) => this.auditAsync('attachments', 'getMeta', () => o.services.attachmentsGetMeta!(id), () => id)),
        readContent: o.services.attachmentsReadContent && ((id: string) => this.auditAsync('attachments', 'readContent', () => o.services.attachmentsReadContent!(id), () => id)),
      };
    }
    if (injected.has('events')) {
      holder.events = {
        on: (event: string, handler: (arg0: unknown, arg1?: unknown) => unknown) => this.on(event, handler),
      };
    }
    // ---- 批7-03 G 族柜台键（hub 柜台全开；背书面=counter.ts） ----
    if (injected.has('webServer')) {
      holder.webServer = {
        register: (route: unknown) =>
          this.auditSync('webServer', 'register', () => o.services.webServerRegister(route), () => typeof (route as { path?: unknown })?.path === 'string' ? (route as { path: string }).path : undefined),
      };
    }
    if (injected.has('threadRead')) {
      const reader = o.services.threadRead;
      if (!reader) throw new DshBridgeError('bridge_unsupported_service', 'threadRead requires the workspace owner');
      holder.threadRead = {
        getThread: (id: string) => this.auditSync('threadRead', 'getThread', () => reader.getThread(id)),
        listItemsOfThread: (id: string) => this.auditSync('threadRead', 'listItemsOfThread', () => reader.listItemsOfThread(id)),
      };
    }
    if (injected.has('connection')) {
      holder.connection = {
        ...(o.services.bindShareCase && { bindShareCase: o.services.bindShareCase }),
        ...(o.services.shareCase && { shareCase: o.services.shareCase }),
        ...(o.services.bindSharedDocuments && { bindSharedDocuments: o.services.bindSharedDocuments }),
        ...(o.services.sharedDocuments && { sharedDocuments: o.services.sharedDocuments }),
        fetch: {
          register: (route: unknown) =>
            this.auditSync('connection', 'fetch.register', () => o.services.connectionFetchRegister(route), () => typeof (route as { path?: unknown })?.path === 'string' ? (route as { path: string }).path : undefined),
        },
        requestRejection: (headers: unknown) =>
          this.auditSync('connection', 'requestRejection', () => o.services.connectionRequestRejection(headers), (r) => String(r ?? 'admitted')),
        requestHeaders: () => this.auditSync('connection', 'requestHeaders', () => {
          this.currentCall();
          return o.services.connectionRequestHeaders?.() ?? {};
        }),
        assertOutbound: (domain: string) => this.auditSync('connection', 'assertOutbound', () => {
          if (!o.services.connectionAssertOutbound) throw new DshBridgeError('bridge_unsupported_service', 'outbound policy unavailable');
          o.services.connectionAssertOutbound(domain);
        }),
      };
    }
    if (injected.has('storageDomain')) {
      holder.storageDomain = {
        open: (def: unknown) =>
          this.auditAsync('storageDomain', 'open', () => o.services.storageDomainOpen(def), (d) => d.name),
      };
    }
    if (injected.has('workingDirectory')) {
      holder.workingDirectory = {
        get: () => this.auditSync('workingDirectory', 'get', () => o.services.workingDirectoryGet(this.requireCallScope('workingDirectory.get')), (r) => r),
        ensure: () => this.auditAsync('workingDirectory', 'ensure', () => o.services.workingDirectoryEnsure(this.requireCallScope('workingDirectory.ensure')), (r) => r),
        set: (path: unknown) =>
          this.auditAsync('workingDirectory', 'set', () => {
            if (typeof path !== 'string') {
              throw new DshBridgeError('bridge_bad_decl', `${o.pluginId}: workingDirectory.set(path) needs a path string`);
            }
            return o.services.workingDirectorySet(this.requireCallScope('workingDirectory.set'), path);
          }, (r) => r),
      };
    }
    if (injected.has('modelText')) {
      // P03-W06：document 面仅 docs 插件可得（宿主侧也只对 docs 提供；双重
      // 守卫：非 docs 插件 ctx.modelText.document 恒 undefined，不能取得该回调）。
      const documentFace = o.pluginId === 'juscite.bridge.juscite-docs' && o.services.modelTextDocument
        ? {
            createThread: (input: unknown) => this.auditAsync('modelText', 'document.createThread',
              () => o.services.modelTextDocument!.createThread(input as Parameters<DshDocumentChatFace['createThread']>[0]),
              (r) => r.threadId),
            read: (input: unknown) => this.auditAsync('modelText', 'document.read',
              () => o.services.modelTextDocument!.read(input as Parameters<DshDocumentChatFace['read']>[0]),
              (r) => `turns=${r.turns.length}`),
            turn: (input: unknown) => this.auditAsync('modelText', 'document.turn',
              () => o.services.modelTextDocument!.turn(input as Parameters<DshDocumentChatFace['turn']>[0]),
              (r) => r.turnId),
            interrupt: (input: unknown) => this.auditAsync('modelText', 'document.interrupt',
              () => o.services.modelTextDocument!.interrupt(input as Parameters<DshDocumentChatFace['interrupt']>[0]),
              () => 'ok'),
            clear: (input: unknown) => this.auditAsync('modelText', 'document.clear',
              () => o.services.modelTextDocument!.clear(input as Parameters<DshDocumentChatFace['clear']>[0]),
              (r) => `cleared=${r.cleared}`),
            events: (input: unknown) => this.auditAsync('modelText', 'document.events',
              () => o.services.modelTextDocument!.events(input as Parameters<DshDocumentChatFace['events']>[0]),
              (r) => `events=${r.events.length}`),
          }
        : undefined;
      holder.modelText = {
        get available() { return typeof o.services.modelTextComplete === 'function'; },
        ...(documentFace ? { document: documentFace } : {}),
        // MEM-TEXT-API-01：只暴露 complete(input)；callback 未接线时调用具名 fail-closed
        // （插件手工 CRUD 不依赖 modelText，挂载不受影响）。
        complete: (input: unknown) =>
          this.auditAsync('modelText', 'complete', () => {
            if (!o.services.modelTextComplete) {
              throw new DshBridgeError('bridge_unsupported_service', `${o.pluginId}: modelText service not wired (serve-entry lazy callback missing)`);
            }
            return o.services.modelTextComplete(input as Parameters<NonNullable<DshContextServices['modelTextComplete']>>[0]);
          }, () => 'complete'),
      };
    }
    return holder;
  }

  /** inject 校验（挂载期一次性；表外键 → 具名失败）。 */
  requireServiceKey(key: string, at: string): void {
    if (!DSH_INJECTABLE_KEYS.has(key)) {
      throw new DshBridgeError('bridge_unsupported_service', `${this.pluginId}: inject ${JSON.stringify(key)} at ${at} has no Juscite shim equivalent (subset: ${[...DSH_INJECTABLE_KEYS].join(', ')}) - named refusal, not silent absence`);
    }
  }
}

interface DshServiceHolder {
  tools?: {
    register: (definition: unknown) => () => void;
    /** G6（批7-03）：单调拒绝终审（上游 ctx.tools.guard 同面）。 */
    guard: (guard: unknown) => () => void;
  };
  approval?: { request: (req?: { threadId?: string; tool?: string; args?: Record<string, unknown> }) => Promise<DshApprovalOutcome> };
  userQuestions?: {
    ask: (request?: Record<string, unknown>) => Promise<{ answers: DshQuestionsAnswer[] }>;
    askTimed: (request?: Record<string, unknown>, callId?: unknown, timeoutMs?: number) => Promise<Record<string, unknown>>;
  };
  attachments?: { put?: (input: unknown) => Promise<unknown>; getMeta?: (id: string) => Promise<unknown>; readContent?: (id: string) => Promise<unknown> };
  /** events 键面 = ctx.on 同一订阅机检（目录内 kind / tools/pre-execute）。 */
  events?: { on: (event: string, handler: (arg0: unknown, arg1?: unknown) => unknown) => () => void };
  /** G1（批7-03）：webServer 柜台（register 返回调用方持有的 disposer；上游
   * 惯例 ctx.effect(() => ctx.webServer.register(...)) 自带退役）。 */
  webServer?: { register: (route: unknown) => () => void };
  /** G2（批7-03）：connection 柜台（fetch.register exact 路由 + requestRejection
   * 栅栏；上游 open-in-app 官方范式=webServer 路由开头先 requestRejection）。 */
  threadRead?: ThreadRead;
  connection?: {
    bindShareCase?: (read: ShareCase) => () => void;
    shareCase?: ShareCase;
    bindSharedDocuments?: (owner: object) => () => void;
    sharedDocuments?: () => object | undefined;
    fetch: { register: (route: unknown) => () => void };
    requestRejection: (headers: unknown) => 403 | 401 | undefined;
    requestHeaders: () => Record<string, string>;
    /** Juscite host extension: consult the same M21 authority for a managed child/socket. */
    assertOutbound: (domain: string) => void;
  };
  /** G5（批7-03）：storageDomain 柜台（open 异步；domain 句柄调用方持有，须 close）。 */
  storageDomain?: { open: (def: unknown) => Promise<DshDomainHandle> };
  /** G8（批7-03）：workingDirectory 柜台（线程归属=callScope，同 userQuestions）。 */
  workingDirectory?: {
    get: () => string;
    ensure: () => Promise<string>;
    set: (path: string) => Promise<string>;
  };
  /** P15-W01：modelText 柜台（MEM-TEXT-API-01，只暴露 complete；P03-W06 增 docs 独占 document）。 */
  modelText?: { readonly available: boolean; document?: DshDocumentChatFace; complete: (input: unknown) => Promise<{ text: string; model: string; usage: { promptTokens: number; completionTokens: number; totalTokens: number; costUsd?: number }; durationMs: number; structuredOutput?: import('../../delegate/structured-output.js').StructuredOutput }> };
  [key: string]: unknown;
}

type DshServiceAccess = Record<string, unknown>;

