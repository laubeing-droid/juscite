/**
 * C1 ModuleHost 服务注册表与模块装配（docs/module-contract-20261117.md §2）。
 *
 * 生命周期（§2.2）：declare(inject) → validate(白名单 + 可用性) → apply(ctx,
 * config) → collect(disposers) → dispose(逆序)。
 *
 * 失败行为（§2.2 表，逐行对应）：
 *   - 声明未知键          → 启动失败 module_unknown_service（打印键名，不忽略）；
 *   - 声明了却不可用       → 启动失败 capability_unavailable（具名，模块名+键名）；
 *   - name 冲突 / 非法     → 启动失败 module_name_conflict / module_bad_name（§1.4）；
 *   - 路由前缀不符         → 该模块失败 module_route_prefix（/v1/<moduleId>/ 前缀，I-1）；
 *   - apply 抛错           → 该模块 failed，其 disposer 全部回滚，其它模块继续（§2.2）；
 *   - dispose             → 逆序执行（跨模块按注册逆序，模块内按注册逆序）。
 *
 * I-1：模块路由只能追加在 core 之后——宿主只调 Router.add（append-only），
 *      卸载只 remove 自己的 handle，绝不重排（server/router.ts C1 增量）。
 * I-2：events 声明在类型层锁定 EventKind（32 kind，module.ts EventDecl）。
 * I-3：审批面只有 services.approvalGate.askToolApproval（module.ts 窄接口）。
 * I-4：六能力即 CapabilityDecl（executor:'host'），走 ctx.capabilities.register。
 *
 * C1-a 批次（契约先行）：本文件不接线 serve-entry/http-server（B1 批次迁移
 * core 路由时接线）；tools/capabilities/events 三面在此只做「声明簿记 +
 * disposer」，与 allowlist/catalog/EventBus 的宿主对接同样落在 B1（§5.1 表）。
 */
import type { Router, RouteHandle } from '../server/router.js';
import {
  MODULE_NAME_PATTERN,
  SERVICE_KEYS,
  routePrefixOf,
  type CapabilityDecl,
  type EventDecl,
  type ModuleContext,
  type ModuleRouteMethod,
  type RouteDecl,
  type RuntimeModule,
  type ServiceKey,
  type ToolDecl,
} from './module.js';
import { validateModuleConfig, type ConfigIssue } from './config-validate.js';

// ---------------------------------------------------------------------------
// 启动失败错误族（§2.2：失败即启动失败，绝不静默降级）
// ---------------------------------------------------------------------------

export type ModuleHostErrorCode =
  | 'module_bad_name'
  | 'module_name_conflict'
  | 'module_unknown_service'
  | 'capability_unavailable'
  | 'capability_conflict'
  | 'module_route_prefix'
  | 'module_bad_decl'
  | 'module_config_invalid';

/** 启动失败（§1.4/§2.2）：宿主装配时抛出，进程拒绝启动，不静默取后者。 */
export class ModuleHostError extends Error {
  constructor(
    readonly code: ModuleHostErrorCode,
    message: string,
  ) {
    super(`[${code}] ${message}`);
    this.name = 'ModuleHostError';
  }
}

// ---------------------------------------------------------------------------
// ServiceRegistry：18 键窄服务供给（§2.1）
// ---------------------------------------------------------------------------

/** 注册面三键（§2.1 表：routes/tools/capabilities 的窄接口 = 注册面本身）。
 * 它们不在 ServiceRegistry 供给，由宿主在每个模块的 ctx 上现挂（路由前缀
 * 校验按模块绑定），但可被 inject 声明（Cordis `inject:['tools']` 同形）。 */
const FACE_KEYS: ReadonlySet<ServiceKey> = new Set<ServiceKey>(['routes', 'tools', 'capabilities']);

export class ServiceRegistry {
  private impls = new Map<ServiceKey, unknown>();

  /** 宿主供给一个窄服务实现（18 键；同一键重复供给 = 覆盖，宿主装配期一次性动作）。 */
  provide(key: ServiceKey, impl: unknown): void {
    this.impls.set(key, impl);
  }

  /** 声明可用性预检（§2.2）：face 三键恒可用（ctx 自带），其余看供给。 */
  available(key: ServiceKey): boolean {
    return FACE_KEYS.has(key) || this.impls.has(key);
  }

  get(key: ServiceKey): unknown {
    return this.impls.get(key);
  }
}

// ---------------------------------------------------------------------------
// ModuleHost：注册 → 排序（注册序）→ apply → 逆序 dispose
// ---------------------------------------------------------------------------

export type ModuleLifecycleStatus = 'registered' | 'started' | 'failed' | 'disposed';

export interface ModuleStatus {
  id: string;
  status: ModuleLifecycleStatus;
  /** 注册序（0 起）；启动顺序的可观测性基元（§2.2，B1 接 /v1/runtime/info）。 */
  order: number;
  error?: string;
}

export interface ModuleStartReport {
  started: string[];
  failed: { id: string; error: string }[];
}

/** 注册面句柄簿记条目（disposer 载体）。 */
interface DisposerEntry {
  face: 'routes' | 'tools' | 'capabilities' | 'events';
  label: string;
  fn: () => void;
}

export interface ModuleHostOptions {
  services: ServiceRegistry;
  /** 模块路由只能追加在既有（core）路由之后——I-1。宿主只经 ctx.routes.register
   * 进入 router.add，绝不重排。 */
  router: Router;
  logger?: { info(msg: string): void; warn(msg: string): void; error(msg: string, err?: unknown): void };
}

export class ModuleHost {
  private readonly modules = new Map<string, RuntimeModule>();
  private readonly disposers = new Map<string, DisposerEntry[]>();
  private readonly statuses = new Map<string, ModuleStatus>();
  private readonly tools = new Map<string, ToolDecl[]>();
  private readonly capabilities = new Map<string, CapabilityDecl[]>();
  private readonly events = new Map<string, EventDecl[]>();
  private startedAll = false;

  constructor(private readonly opts: ModuleHostOptions) {}

  // ---- 声明阶段（§2.2「声明」行：失败即启动失败） ----

  /** 注册一个模块。校验：name 命名空间（§1.4）+ 全局唯一 + inject ⊆ ServiceKey。 */
  register(mod: RuntimeModule): void {
    if (typeof mod.name !== 'string' || !MODULE_NAME_PATTERN.test(mod.name)) {
      throw new ModuleHostError('module_bad_name', `module name ${JSON.stringify(mod.name)} violates juscite.<域名>.<名> namespace (§1.4)`);
    }
    if (this.modules.has(mod.name)) {
      throw new ModuleHostError('module_name_conflict', `module id ${mod.name} already registered - conflict is a startup failure (§1.4)`);
    }
    for (const key of mod.inject ?? []) {
      if (!SERVICE_KEYS.includes(key)) {
        throw new ModuleHostError('module_unknown_service', `module ${mod.name} declares unknown service key ${JSON.stringify(key)} - whitelist is ServiceKey (§2.2)`);
      }
    }
    this.modules.set(mod.name, mod);
    this.disposers.set(mod.name, []);
    this.statuses.set(mod.name, { id: mod.name, status: 'registered', order: this.modules.size - 1 });
  }

  // ---- 装配阶段（§2.2「实例化/执行」行） ----

  /**
   * 顺序启动全部已注册模块：注册声明顺序（确定性：同一输入集合 → 同一顺序）。
   * 四件套形状无 requires 字段（§8.3：v2 草案的 requires 已被 §1.2 形状替换），
   * 故无跨模块拓扑序；确定性顺序 = 注册序，逆序 dispose 与之互逆。
   *
   * 预检先行：任一模块「声明了却不可用」（capability_unavailable）→ 整体启动
   * 失败，**在任何 apply 之前**抛出（§2.2，fail closed，不做部分启动）。
   * apply 抛错 → 该模块 failed 并回滚自己的 disposer，其它模块继续（§2.2）。
   */
  async start(configs?: Readonly<Record<string, unknown>>): Promise<ModuleStartReport> {
    this.preflight();
    const report: ModuleStartReport = { started: [], failed: [] };
    for (const [id, mod] of this.modules) {
      if (this.statuses.get(id)?.status !== 'registered') continue; // 已 started/failed/disposed 不重入
      const st = this.statuses.get(id)!;
      const ctx = this.buildContext(id);
      try {
        const { ok, value, issues } = validateModuleConfig(mod.Config, configs?.[id]);
        if (!ok) {
          throw new ModuleHostError('module_config_invalid', `config invalid for ${id}: ${formatIssues(issues)}`);
        }
        st.status = 'started';
        await mod.apply(ctx, value as Record<string, unknown>);
        report.started.push(id);
        this.opts.logger?.info(`[module-host] ${id} started (${this.disposers.get(id)!.length} registrations)`);
      } catch (err) {
        // §2.2：该模块标记 failed，其 disposer 全部回滚（逆序），其它模块继续
        this.rollbackModule(id);
        st.status = 'failed';
        st.error = String((err as Error)?.message ?? err);
        report.failed.push({ id, error: st.error });
        this.opts.logger?.error(`[module-host] ${id} failed during apply: ${st.error}`, err);
      }
    }
    this.startedAll = true;
    return report;
  }

  /**
   * 同步启动（C2 增量，语义与 start 逐行同构）：createHttpServer 是同步函数，
   * 全同步 apply 的模块（如 juscite.host.capabilities）经此在 listen 前完成
   * 装配。任一模块 apply 返回 Promise 即该模块 failed（异步模块请走 start）。
   * 预检 / Config 校验 / 失败回滚语义与 start 完全一致。
   */
  startSync(configs?: Readonly<Record<string, unknown>>): ModuleStartReport {
    this.preflight();
    const report: ModuleStartReport = { started: [], failed: [] };
    for (const [id, mod] of this.modules) {
      if (this.statuses.get(id)?.status !== 'registered') continue; // 已 started/failed/disposed 不重入
      const st = this.statuses.get(id)!;
      const ctx = this.buildContext(id);
      try {
        const { ok, value, issues } = validateModuleConfig(mod.Config, configs?.[id]);
        if (!ok) {
          throw new ModuleHostError('module_config_invalid', `config invalid for ${id}: ${formatIssues(issues)}`);
        }
        const applied = mod.apply(ctx, value as Record<string, unknown>);
        if (applied instanceof Promise) {
          throw new ModuleHostError('module_bad_decl', `module ${id} returned a promise from apply - startSync only supports synchronous modules (use start)`);
        }
        st.status = 'started';
        report.started.push(id);
        this.opts.logger?.info(`[module-host] ${id} started (${this.disposers.get(id)!.length} registrations)`);
      } catch (err) {
        // §2.2：该模块标记 failed，其 disposer 全部回滚（逆序），其它模块继续
        this.rollbackModule(id);
        st.status = 'failed';
        st.error = String((err as Error)?.message ?? err);
        report.failed.push({ id, error: st.error });
        this.opts.logger?.error(`[module-host] ${id} failed during apply: ${st.error}`, err);
      }
    }
    this.startedAll = true;
    return report;
  }

  /** 预检：声明键可用性（在一切 apply 之前，避免部分启动后的回滚链）。 */
  private preflight(): void {
    for (const [id, mod] of this.modules) {
      for (const key of mod.inject ?? []) {
        if (!this.opts.services.available(key)) {
          throw new ModuleHostError('capability_unavailable', `module ${id} declares service ${key} but the host has no implementation wired for it (§2.2 capability_unavailable)`);
        }
      }
    }
  }

  // ---- 退役阶段（§2.2「卸载」行 / §5.1.3：dispose 逆序） ----

  /** 全量退役：跨模块按注册逆序，模块内按注册逆序。返回实际退役顺序（可观测性）。 */
  disposeAll(): string[] {
    const ids = [...this.modules.keys()].reverse();
    for (const id of ids) this.disposeModule(id);
    return ids;
  }

  /** 单模块退役（`JUSCITE_MODULES=off:<id>` 的宿主动作，§2.2）：只回收自己的
   * disposer——路由面只 remove 自己的 handle，不重排其它条目（I-1）。 */
  disposeModule(id: string): void {
    const list = this.disposers.get(id);
    if (!list) return;
    for (let i = list.length - 1; i >= 0; i--) {
      try {
        list[i]!.fn();
      } catch (err) {
        this.opts.logger?.warn(`[module-host] disposer of ${id} (${list[i]!.face}:${list[i]!.label}) threw: ${String((err as Error)?.message ?? err)}`);
      }
    }
    list.length = 0;
    this.tools.delete(id);
    this.capabilities.delete(id);
    this.events.delete(id);
    const st = this.statuses.get(id);
    if (st) st.status = 'disposed';
  }

  // ---- 观测面（B1 接 /v1/runtime/info 用；探针自证用） ----

  statusesList(): ModuleStatus[] {
    return [...this.statuses.values()];
  }

  toolsOf(id: string): ToolDecl[] {
    return this.tools.get(id) ?? [];
  }

  capabilitiesOf(id: string): CapabilityDecl[] {
    return this.capabilities.get(id) ?? [];
  }

  eventsOf(id: string): EventDecl[] {
    return this.events.get(id) ?? [];
  }

  get isStarted(): boolean {
    return this.startedAll;
  }

  // ---- 内部：ctx 构造（§1.6 四面注册的精确语义） ----

  private buildContext(id: string): ModuleContext {
    const mod = this.modules.get(id)!;
    const declared = new Set<ServiceKey>(mod.inject ?? []);
    const services: Record<string, unknown> = {};
    for (const key of declared) {
      // face 三键注入 = 本模块自己的注册面（§2.1：注册面本身），faces 在下方挂
      if (!FACE_KEYS.has(key)) services[key] = this.opts.services.get(key);
    }

    const routesFace = {
      register: (decl: RouteDecl): (() => void) => this.registerRoute(id, decl),
    };
    const toolsFace = {
      register: (decl: ToolDecl): (() => void) => this.registerTool(id, decl),
    };
    const capabilitiesFace = {
      register: (decl: CapabilityDecl): (() => void) => this.registerCapability(id, decl),
    };
    const eventsFace = {
      register: (decl: EventDecl): (() => void) => this.registerEvent(id, decl),
    };

    if (declared.has('routes')) services.routes = routesFace;
    if (declared.has('tools')) services.tools = toolsFace;
    if (declared.has('capabilities')) services.capabilities = capabilitiesFace;

    return {
      name: id,
      services: services as ModuleContext['services'],
      routes: routesFace,
      tools: toolsFace,
      capabilities: capabilitiesFace,
      events: eventsFace,
      logger: this.opts.logger ?? defaultLogger(id),
    };
  }

  /** I-1 落点：path 必须 `/v1/<moduleId>/` 前缀；只经 Router.add 追加；
   * disposer = Router.remove(handle)（只移除自己，不重排）。 */
  private registerRoute(id: string, decl: RouteDecl): () => void {
    const methods: ModuleRouteMethod[] = ['GET', 'POST', 'PATCH', 'DELETE'];
    if (!methods.includes(decl.method)) {
      throw new ModuleHostError('module_bad_decl', `route method ${JSON.stringify(decl.method)} of ${id} is not one of GET|POST|PATCH|DELETE`);
    }
    const prefix = routePrefixOf(id);
    if (typeof decl.path !== 'string' || !decl.path.startsWith(prefix)) {
      throw new ModuleHostError('module_route_prefix', `route ${JSON.stringify(decl.path)} of ${id} must start with ${JSON.stringify(prefix)} (I-1 module route namespace)`);
    }
    if (typeof decl.handler !== 'function') {
      throw new ModuleHostError('module_bad_decl', `route ${decl.path} of ${id} needs a handler function`);
    }
    const handle: RouteHandle = this.opts.router.add(decl.method, decl.path, decl.handler);
    const entry: DisposerEntry = { face: 'routes', label: `${decl.method} ${decl.path}`, fn: () => this.opts.router.remove(handle) };
    this.disposers.get(id)!.push(entry);
    return entry.fn;
  }

  private registerTool(id: string, decl: ToolDecl): () => void {
    if (typeof decl.name !== 'string' || !decl.name.trim()) {
      throw new ModuleHostError('module_bad_decl', `tool decl of ${id} needs a non-empty EXACT name`);
    }
    if (typeof decl.run !== 'function') {
      throw new ModuleHostError('module_bad_decl', `tool ${decl.name} of ${id} needs a run function`);
    }
    const list = this.tools.get(id) ?? [];
    list.push(decl);
    this.tools.set(id, list);
    let removed = false;
    const fn = () => {
      if (removed) return;
      removed = true;
      const cur = this.tools.get(id);
      if (cur) this.tools.set(id, cur.filter((t) => t !== decl));
    };
    this.disposers.get(id)!.push({ face: 'tools', label: decl.name, fn });
    return fn;
  }

  /** I-4 落点：能力（含六能力的 executor:'host' 条目）统一簿记；键冲突即拒。 */
  private registerCapability(id: string, decl: CapabilityDecl): () => void {
    if (typeof decl.id !== 'string' || !decl.id.trim()) {
      throw new ModuleHostError('module_bad_decl', `capability decl of ${id} needs a non-empty id`);
    }
    for (const list of this.capabilities.values()) {
      if (list.some((c) => c.id === decl.id)) {
        throw new ModuleHostError('capability_conflict', `capability id ${decl.id} already registered - conflict is rejected (§5.1.3)`);
      }
    }
    const list = this.capabilities.get(id) ?? [];
    list.push(decl);
    this.capabilities.set(id, list);
    let removed = false;
    const fn = () => {
      if (removed) return;
      removed = true;
      const cur = this.capabilities.get(id);
      if (cur) this.capabilities.set(id, cur.filter((c) => c !== decl));
    };
    this.disposers.get(id)!.push({ face: 'capabilities', label: decl.id, fn });
    return fn;
  }

  /** C1-a 簿记：kind 类型层锁定 EventKind（I-2）；与 EventBus.subscribe 的
   * 实接线（kind 过滤订阅 + 真 disposer）落 B1（§5.1：EventBus 无需改动）。 */
  private registerEvent(id: string, decl: EventDecl): () => void {
    if (typeof decl.kind !== 'string' || !decl.kind || typeof decl.handler !== 'function') {
      throw new ModuleHostError('module_bad_decl', `event decl of ${id} needs kind + handler`);
    }
    const list = this.events.get(id) ?? [];
    list.push(decl);
    this.events.set(id, list);
    let removed = false;
    const fn = () => {
      if (removed) return;
      removed = true;
      const cur = this.events.get(id);
      if (cur) this.events.set(id, cur.filter((e) => e !== decl));
    };
    this.disposers.get(id)!.push({ face: 'events', label: decl.kind, fn });
    return fn;
  }

  private rollbackModule(id: string): void {
    const list = this.disposers.get(id);
    if (!list) return;
    for (let i = list.length - 1; i >= 0; i--) {
      try {
        list[i]!.fn();
      } catch {
        // 回滚期间二次异常不再放大：模块已判 failed，簿记照常清空
      }
    }
    list.length = 0;
    this.tools.delete(id);
    this.capabilities.delete(id);
    this.events.delete(id);
  }
}

function formatIssues(issues: ConfigIssue[]): string {
  return issues.map((i) => `${i.path || '<root>'}: ${i.message}`).join('; ');
}

function defaultLogger(id: string): { info(msg: string): void; warn(msg: string): void; error(msg: string, err?: unknown): void } {
  const prefix = `[module:${id}]`;
  return {
    info: (msg) => console.log(`${prefix} ${msg}`),
    warn: (msg) => console.warn(`${prefix} ${msg}`),
    error: (msg, err) => console.error(`${prefix} ${msg}`, err ?? ''),
  };
}
