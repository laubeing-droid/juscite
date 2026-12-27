/**
 * C1 ModuleHost 服务注册表与模块装配（declare → preflight → apply → reverse dispose）。
 */
import type { Router, RouteHandle } from '../server/router.js';
import {
  MODULE_NAME_PATTERN, SERVICE_KEYS, routePrefixOf,
  type CapabilityDecl, type EventDecl, type ModuleContext, type ModuleRouteMethod,
  type RouteDecl, type RuntimeModule, type ServiceKey, type ToolDecl,
} from './module.js';
import { validateModuleConfig, type ConfigIssue } from './config-validate.js';
import { errorMessage } from '../shared/runtime-utils.js';

export type ModuleHostErrorCode =
  | 'module_bad_name' | 'module_name_conflict' | 'module_unknown_service' | 'capability_unavailable'
  | 'capability_conflict' | 'module_route_prefix' | 'module_bad_decl' | 'module_config_invalid';

export class ModuleHostError extends Error {
  constructor(readonly code: ModuleHostErrorCode, message: string) {
    super(`[${code}] ${message}`);
    this.name = 'ModuleHostError';
  }
}

const FACE_KEYS: ReadonlySet<ServiceKey> = new Set<ServiceKey>(['routes', 'tools', 'capabilities']);

export class ServiceRegistry {
  private impls = new Map<ServiceKey, unknown>();
  provide(key: ServiceKey, impl: unknown): void { this.impls.set(key, impl); }
  available(key: ServiceKey): boolean { return FACE_KEYS.has(key) || this.impls.has(key); }
  get(key: ServiceKey): unknown { return this.impls.get(key); }
}

export type ModuleLifecycleStatus = 'registered' | 'started' | 'failed' | 'disposed';
export interface ModuleStatus { id: string; status: ModuleLifecycleStatus; order: number; error?: string }
export interface ModuleStartReport { started: string[]; failed: { id: string; error: string }[] }
interface DisposerEntry { face: 'routes' | 'tools' | 'capabilities' | 'events'; label: string; fn: () => void }
export interface ModuleHostOptions {
  services: ServiceRegistry; router: Router;
  logger?: { info(msg: string): void; warn(msg: string): void; error(msg: string, err?: unknown): void };
}

const formatIssues = (issues: ConfigIssue[]): string => issues.map((i) => `${i.path || '<root>'}: ${i.message}`).join('; ');

function defaultLogger(id: string) {
  const p = `[module:${id}]`;
  return { info: (m: string) => console.log(`${p} ${m}`), warn: (m: string) => console.warn(`${p} ${m}`), error: (m: string, e?: unknown) => console.error(`${p} ${m}`, e ?? '') };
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

  register(mod: RuntimeModule): void {
    if (typeof mod.name !== 'string' || !MODULE_NAME_PATTERN.test(mod.name)) throw new ModuleHostError('module_bad_name', `module name ${JSON.stringify(mod.name)} violates juscite.<域名>.<名> namespace (§1.4)`);
    if (this.modules.has(mod.name)) throw new ModuleHostError('module_name_conflict', `module id ${mod.name} already registered - conflict is a startup failure (§1.4)`);
    for (const key of mod.inject ?? []) {
      if (!SERVICE_KEYS.includes(key)) throw new ModuleHostError('module_unknown_service', `module ${mod.name} declares unknown service key ${JSON.stringify(key)} - whitelist is ServiceKey (§2.2)`);
    }
    this.modules.set(mod.name, mod);
    this.disposers.set(mod.name, []);
    this.statuses.set(mod.name, { id: mod.name, status: 'registered', order: this.modules.size - 1 });
  }

  private validateForStart(id: string, mod: RuntimeModule, configs?: Readonly<Record<string, unknown>>): Record<string, unknown> {
    const { ok, value, issues } = validateModuleConfig(mod.Config, configs?.[id]);
    if (!ok) throw new ModuleHostError('module_config_invalid', `config invalid for ${id}: ${formatIssues(issues)}`);
    return value as Record<string, unknown>;
  }

  private recordApplyFailure(id: string, st: ModuleStatus, report: ModuleStartReport, err: unknown): void {
    this.rollbackModule(id);
    st.status = 'failed';
    st.error = errorMessage(err);
    report.failed.push({ id, error: st.error });
    this.opts.logger?.error(`[module-host] ${id} failed during apply: ${st.error}`, err);
  }

  async start(configs?: Readonly<Record<string, unknown>>): Promise<ModuleStartReport> {
    this.preflight();
    const report: ModuleStartReport = { started: [], failed: [] };
    for (const [id, mod] of this.modules) {
      const st = this.statuses.get(id)!;
      if (st.status !== 'registered') continue;
      try {
        const value = this.validateForStart(id, mod, configs);
        st.status = 'started';
        await mod.apply(this.buildContext(id), value);
        report.started.push(id);
        this.opts.logger?.info(`[module-host] ${id} started (${this.disposers.get(id)!.length} registrations)`);
      } catch (err) { this.recordApplyFailure(id, st, report, err); }
    }
    this.startedAll = true;
    return report;
  }

  startSync(configs?: Readonly<Record<string, unknown>>): ModuleStartReport {
    this.preflight();
    const report: ModuleStartReport = { started: [], failed: [] };
    for (const [id, mod] of this.modules) {
      const st = this.statuses.get(id)!;
      if (st.status !== 'registered') continue;
      try {
        const applied = mod.apply(this.buildContext(id), this.validateForStart(id, mod, configs));
        if (applied instanceof Promise) throw new ModuleHostError('module_bad_decl', `module ${id} returned a promise from apply - startSync only supports synchronous modules (use start)`);
        st.status = 'started';
        report.started.push(id);
        this.opts.logger?.info(`[module-host] ${id} started (${this.disposers.get(id)!.length} registrations)`);
      } catch (err) { this.recordApplyFailure(id, st, report, err); }
    }
    this.startedAll = true;
    return report;
  }

  private preflight(): void {
    for (const [id, mod] of this.modules) {
      for (const key of mod.inject ?? []) {
        if (!this.opts.services.available(key)) throw new ModuleHostError('capability_unavailable', `module ${id} declares service ${key} but the host has no implementation wired for it (§2.2 capability_unavailable)`);
      }
    }
  }

  disposeAll(): string[] {
    const ids = [...this.modules.keys()].reverse();
    for (const id of ids) this.disposeModule(id);
    return ids;
  }

  disposeModule(id: string): void {
    const list = this.disposers.get(id);
    if (!list) return;
    for (let i = list.length - 1; i >= 0; i--) {
      try { list[i]!.fn(); }
      catch (err) { this.opts.logger?.warn(`[module-host] disposer of ${id} (${list[i]!.face}:${list[i]!.label}) threw: ${errorMessage(err)}`); }
    }
    list.length = 0; this.tools.delete(id); this.capabilities.delete(id); this.events.delete(id);
    const st = this.statuses.get(id);
    if (st) st.status = 'disposed';
  }

  statusesList(): ModuleStatus[] { return [...this.statuses.values()]; }
  toolsOf(id: string): ToolDecl[] { return this.tools.get(id) ?? []; }
  capabilitiesOf(id: string): CapabilityDecl[] { return this.capabilities.get(id) ?? []; }
  eventsOf(id: string): EventDecl[] { return this.events.get(id) ?? []; }
  get isStarted(): boolean { return this.startedAll; }

  private buildContext(id: string): ModuleContext {
    const declared = new Set<ServiceKey>(this.modules.get(id)!.inject ?? []), services: Record<string, unknown> = {};
    for (const key of declared) if (!FACE_KEYS.has(key)) services[key] = this.opts.services.get(key);
    const routes = { register: (d: RouteDecl) => this.registerRoute(id, d) };
    const tools = { register: (d: ToolDecl) => this.registerTool(id, d) };
    const capabilities = { register: (d: CapabilityDecl) => this.registerCapability(id, d) };
    const events = { register: (d: EventDecl) => this.registerEvent(id, d) };
    if (declared.has('routes')) services.routes = routes;
    if (declared.has('tools')) services.tools = tools;
    if (declared.has('capabilities')) services.capabilities = capabilities;
    return { name: id, services: services as ModuleContext['services'], routes, tools, capabilities, events, logger: this.opts.logger ?? defaultLogger(id) };
  }

  private registerListItem<T>(map: Map<string, T[]>, face: DisposerEntry['face'], id: string, label: string, item: T): () => void {
    const list = map.get(id) ?? [];
    list.push(item);
    map.set(id, list);
    let removed = false;
    const fn = () => { if (removed) return; removed = true; const cur = map.get(id); if (cur) map.set(id, cur.filter((x) => x !== item)); };
    this.disposers.get(id)!.push({ face, label, fn });
    return fn;
  }

  private registerRoute(id: string, decl: RouteDecl): () => void {
    const methods: ModuleRouteMethod[] = ['GET', 'POST', 'PATCH', 'DELETE'];
    if (!methods.includes(decl.method)) throw new ModuleHostError('module_bad_decl', `route method ${JSON.stringify(decl.method)} of ${id} is not one of GET|POST|PATCH|DELETE`);
    const prefix = routePrefixOf(id);
    if (typeof decl.path !== 'string' || !decl.path.startsWith(prefix)) throw new ModuleHostError('module_route_prefix', `route ${JSON.stringify(decl.path)} of ${id} must start with ${JSON.stringify(prefix)} (I-1 module route namespace)`);
    if (typeof decl.handler !== 'function') throw new ModuleHostError('module_bad_decl', `route ${decl.path} of ${id} needs a handler function`);
    const handle: RouteHandle = this.opts.router.add(decl.method, decl.path, decl.handler);
    const fn = () => this.opts.router.remove(handle);
    this.disposers.get(id)!.push({ face: 'routes', label: `${decl.method} ${decl.path}`, fn });
    return fn;
  }

  private registerTool(id: string, decl: ToolDecl): () => void {
    if (typeof decl.name !== 'string' || !decl.name.trim()) throw new ModuleHostError('module_bad_decl', `tool decl of ${id} needs a non-empty EXACT name`);
    if (typeof decl.run !== 'function') throw new ModuleHostError('module_bad_decl', `tool ${decl.name} of ${id} needs a run function`);
    return this.registerListItem(this.tools, 'tools', id, decl.name, decl);
  }

  private registerCapability(id: string, decl: CapabilityDecl): () => void {
    if (typeof decl.id !== 'string' || !decl.id.trim()) throw new ModuleHostError('module_bad_decl', `capability decl of ${id} needs a non-empty id`);
    for (const list of this.capabilities.values()) {
      if (list.some((c) => c.id === decl.id)) throw new ModuleHostError('capability_conflict', `capability id ${decl.id} already registered - conflict is rejected (§5.1.3)`);
    }
    return this.registerListItem(this.capabilities, 'capabilities', id, decl.id, decl);
  }

  private registerEvent(id: string, decl: EventDecl): () => void {
    if (typeof decl.kind !== 'string' || !decl.kind || typeof decl.handler !== 'function') throw new ModuleHostError('module_bad_decl', `event decl of ${id} needs kind + handler`);
    return this.registerListItem(this.events, 'events', id, decl.kind, decl);
  }

  private rollbackModule(id: string): void {
    const list = this.disposers.get(id);
    if (!list) return;
    for (let i = list.length - 1; i >= 0; i--) { try { list[i]!.fn(); } catch {} }
    list.length = 0; this.tools.delete(id); this.capabilities.delete(id); this.events.delete(id);
  }
}
