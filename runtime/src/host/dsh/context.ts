/**
 * DSH 插件运行时上下文（cordis 形状子集；批2-01 架-1/3）。
 *
 * DSH 持久插件拿到的 ctx 是全量进程内 Cordis Context（notes-plugin-spec §5.1：
 * 服务键开放 + ctx.on/effect/inject 等框架继承面）。本仓**只收子集**（形状
 * 对齐、语义收紧是 module-contract §7.1 乙案的既定取向）：
 *   - 服务键四键先行（本票范围句）：tools / approval / commands / events；
 *     另带 contract §3.2 映射表的两条「✅ 强」直映：userQuestions→userInputGate、
 *     attachments→attachments（验收载荷 @deepseek-ai/dsh-tool-ask-user 需要
 *     userQuestions；映射表是封闭、可枚举、逐条带质量标注的唯一扩展入口）；
 *   - 表外键访问 = Proxy 具名抛错 bridge_unsupported_service（不静默 undefined，
 *     §3.2：静默缺失比加载失败危险）；
 *   - ctx.on：目录内 kind → EventBus 进程级旁听（架-2：插件可订阅不可私造）；
 *     'tools/pre-execute' → 本 shim 的工具前置 waterfall（架-3 审批兼容面）；
 *     其余（'llm/stream' 等 DSH 域事件）→ 具名失败 bridge_unsupported_event；
 *   - ctx.effect(setup)：setup() 返回函数即 disposer（Cordis effect 语义子集）；
 *   - ctx.commands：登记面（斜杠命令的调用面在 Juscite 壳侧尚未成形——具名残项，
 *     登记可观测不静默）。
 *
 * 不提供（Proxy 拒绝）：ctx.emit（架-2 口径：插件可订阅不可私造）、ctx.plugin/
 * loader/get/set/extend/isolate/intercept/timer（Cordis 框架内部面）。
 */
import type { EventBus } from '../../server/events.js';
import { assertDirectoryKind } from '../event-directory.js';
import { DshBridgeError } from './errors.js';
import type { DshToolExec } from './translate.js';

/** DSH 侧服务键 → Juscite ServiceKey 映射（封闭、可枚举、逐条带质量标注；
 * module-contract §3.2 表的 shim 实装）。serviceKey=null = shim 自持面（不经
 * ServiceKey 注入）。 */
export const DSH_SERVICE_KEY_MAP = {
  tools: { serviceKey: 'tools', quality: 'direct（注册面本身）' },
  approval: { serviceKey: 'approvalGate', quality: 'strong（同为 parking + 裁决；本票架-3）' },
  userQuestions: { serviceKey: 'userInputGate', quality: 'strong（§3.3）' },
  attachments: { serviceKey: 'attachments', quality: 'strong' },
  events: { serviceKey: 'events', quality: 'direct（32 kind 目录订阅面，架-2）' },
  commands: { serviceKey: null, quality: 'shim-local registry（调用面=具名残项）' },
} as const;

export type DshServiceKeyName = keyof typeof DSH_SERVICE_KEY_MAP;

/** inject 白名单 = 映射表的键集合。 */
export const DSH_INJECTABLE_KEYS: ReadonlySet<string> = new Set(Object.keys(DSH_SERVICE_KEY_MAP));

/** DSH approval 闭集（notes-plugin-spec §7.2 / approval.md：fail-closed）。 */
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

export interface DshQuestionsAnswer {
  id: string;
  selected: string[];
  custom?: string;
}

/** 宿主装配的服务实现闭包（threadId 由 ctx.callScope 绑定后随调用传入）。 */
export interface DshContextServices {
  toolsRegister: (definition: unknown) => () => void;
  approvalRequest: (req: { threadId: string; tool?: string; args?: Record<string, unknown> }) => Promise<DshApprovalOutcome>;
  /** userQuestions.ask（A7 gate 真流：item + 事件对 + parking）。 */
  questionsAsk: (input: { threadId: string; questions?: unknown; prompt?: unknown }) => Promise<{ answers: DshQuestionsAnswer[] }>;
  /** userQuestions.askTimed（DSH 语义：超时返回 {pending, callId, message}）。 */
  questionsAskTimed: (input: { threadId: string; questions?: unknown; prompt?: unknown }, callId: unknown, timeoutMs: number) => Promise<Record<string, unknown>>;
  attachmentsPut: ((input: unknown) => Promise<unknown>) | undefined;
  attachmentsGetMeta: ((id: string) => Promise<unknown>) | undefined;
  attachmentsReadContent: ((id: string) => Promise<unknown>) | undefined;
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
}

/** 一次工具调用期的服务绑定（宿主管线构造；ctx.services 闭包读它）。 */
export interface DshCallScope {
  threadId: string;
}

export class DshPluginContext {
  readonly pluginId: string;
  /** 插件面：本上下文以 Proxy 呈现（属性访问 = 服务键；表外键具名抛错）。
   * 宿主把 face（不是 this 本体）交给插件 apply。 */
  readonly face: DshServiceAccess;
  private readonly opts: DshPluginContextOptions;
  /** 当前工具调用期（宿主管线 set/unset；ask 的线程归属来源）。 */
  private callScope: DshCallScope | undefined;
  /** 斜杠命令登记面（四键先行；调用面=具名残项）。 */
  readonly commands: { register: (cmd: DshCommandRecord) => () => void };

  constructor(opts: DshPluginContextOptions) {
    this.opts = opts;
    this.pluginId = opts.pluginId;
    this.commands = {
      register: (cmd: DshCommandRecord) => {
        if (typeof cmd?.name !== 'string' || !cmd.name.trim()) {
          throw new DshBridgeError('bridge_bad_decl', `${opts.pluginId}: ctx.commands.register needs a command name`);
        }
        return opts.registerCommand({ ...cmd });
      },
    };
    this.face = this.buildFace();
  }

  /** 宿主管线在每次工具调用进入/离开时绑定线程归属。 */
  enterCallScope(scope: DshCallScope): void {
    this.callScope = scope;
  }

  exitCallScope(): void {
    this.callScope = undefined;
  }

  private requireCallScope(at: string): string {
    const threadId = this.callScope?.threadId;
    if (!threadId) {
      throw new DshBridgeError('bridge_bad_decl', `${this.pluginId}: ${at} outside a tool-call scope has no thread ownership (asks ride the running turn, I-3/A7 semantics)`);
    }
    return threadId;
  }

  /** Cordis inject 语义子集：服务已就绪（静态装配）→ 立即回调（P1 §3.2 同款）。 */
  inject(keys: readonly string[], cb: (ctx: DshPluginContext) => void): void {
    for (const key of keys) this.requireServiceKey(key, 'ctx.inject');
    cb(this);
  }

  /**
   * 事件订阅（cordis ctx.on 子集）：
   *   - 32 kind 目录内 → EventBus 进程级旁听（架-2 目录机检，I-2 不放宽）；
   *   - 'tools/pre-execute' → shim waterfall（架-3 审批兼容面）；
   *   - 其余 → 具名失败（目录外 kind 不存在「私造」，DSH 域事件无本仓等价）。
   */
  on(event: string, handler: (arg0: unknown, arg1?: unknown) => unknown): () => void {
    if (typeof event !== 'string' || typeof handler !== 'function') {
      throw new DshBridgeError('bridge_bad_decl', `${this.opts.pluginId}: ctx.on(event, handler) needs both arguments`);
    }
    if (event === 'tools/pre-execute') {
      return this.opts.registerWaterfall({
        pluginId: this.pluginId,
        event,
        handler: handler as WaterfallEntry['handler'],
      });
    }
    assertDirectoryKind(event, 'subscribe');
    const dispose = this.opts.bus.subscribeAll((threadId, ev) => {
      handler(ev, threadId);
    });
    this.opts.collectDisposer(dispose);
    return dispose;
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
    holder.inject = (keys: readonly string[], cb: (ctx: unknown) => void) => this.inject(keys, cb as (ctx: DshPluginContext) => void);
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
    if (injected.has('tools')) {
      holder.tools = {
        register: (definition: unknown) => o.services.toolsRegister(definition),
      };
    }
    if (injected.has('approval')) {
      holder.approval = {
        request: (req?: { threadId?: string; tool?: string; args?: Record<string, unknown> }) =>
          o.services.approvalRequest({ threadId: req?.threadId ?? this.callScope?.threadId ?? '', tool: req?.tool, args: req?.args }),
      };
    }
    if (injected.has('userQuestions')) {
      holder.userQuestions = {
        ask: (request?: { questions?: unknown; prompt?: unknown } & Record<string, unknown>) => {
          const threadId = this.requireCallScope('userQuestions.ask');
          return o.services.questionsAsk({ threadId, questions: request?.questions, prompt: request?.prompt });
        },
        askTimed: (request: Record<string, unknown> = {}, callId?: unknown, timeoutMs: number = 120_000) => {
          const threadId = this.requireCallScope('userQuestions.askTimed');
          return o.services.questionsAskTimed({ threadId, questions: request.questions, prompt: request.prompt }, callId, timeoutMs);
        },
      };
    }
    if (injected.has('attachments')) {
      holder.attachments = {
        put: o.services.attachmentsPut,
        getMeta: o.services.attachmentsGetMeta,
        readContent: o.services.attachmentsReadContent,
      };
    }
    if (injected.has('events')) {
      holder.events = {
        on: (event: string, handler: (arg0: unknown, arg1?: unknown) => unknown) => this.on(event, handler),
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
  tools?: { register: (definition: unknown) => () => void };
  approval?: { request: (req?: { threadId?: string; tool?: string; args?: Record<string, unknown> }) => Promise<DshApprovalOutcome> };
  userQuestions?: {
    ask: (request?: Record<string, unknown>) => Promise<{ answers: DshQuestionsAnswer[] }>;
    askTimed: (request?: Record<string, unknown>, callId?: unknown, timeoutMs?: number) => Promise<Record<string, unknown>>;
  };
  attachments?: { put?: (input: unknown) => Promise<unknown>; getMeta?: (id: string) => Promise<unknown>; readContent?: (id: string) => Promise<unknown> };
  /** events 键面 = ctx.on 同一订阅机检（目录内 kind / tools/pre-execute）。 */
  events?: { on: (event: string, handler: (arg0: unknown, arg1?: unknown) => unknown) => () => void };
  [key: string]: unknown;
}

type DshServiceAccess = Record<string, unknown>;

