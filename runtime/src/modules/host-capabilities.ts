/**
 * C2 六能力模块（ROADMAP 线C C2；v2 port-plan §5.2 统一 capability 注册 +
 * docs/module-contract-20261117.md 不变量 I-4）。
 *
 * 六能力即 6 个 CapabilityDecl（executor:'host'——执行体在壳进程 Electron
 * 原语，落点 shell-source/；本模块只做注册面 + 触发/裁决 parking 往返，
 * 不重造执行逻辑），走同一 ctx.capabilities.register（I-4）。
 *
 * 路由（契约设计的 2 条新路由，I-1 追加式挂在 core 99 条之后，宿主校验
 * /v1/<moduleId>/ 前缀）：
 *   1. POST /v1/juscite.host.capabilities/capabilities —— 声明面：壳启动时
 *      一次性声明其支持的能力表（v2 §5.2.3 路径 B），校验 CapabilityDecl
 *      wire 形状后幂等记入声明簿记（最后声明为准，壳重启重声明即覆盖）；
 *   2. POST /v1/juscite.host.capabilities/calls/:callId —— 裁决面：壳执行
 *      完 Electron 原语后回填 {ok, output?, isError?}，parking 语义照抄审批
 *      门（I-3：unknown→404 not_found / 已裁决→409 conflict / TTL→expired）。
 *
 * 【spec erratum candidate】v2 §5.2.3 表记路由为 POST /v1/host/capabilities
 * 与 POST /v1/host/calls/:callId；C1 已入库的前缀校验（module.ts
 * routePrefixOf + registry module_route_prefix）要求模块路由必须以
 * /v1/<moduleId>/ 开头，且 §1.4 命名空间强制三段 juscite.<域名>.<名>——
 * 故落地路径带全名前缀。语义（声明面+裁决面、形状、收敛路径）与 v2 设计
 * 一致，仅字面前缀随 C1 实际代码形状适配（以已入库代码为准）。
 *
 * Config（契约 §1.3：可变量走 Config，不写死）：hostCalls.timeoutMs 改变
 * 宿主调用 park 的 TTL（超时收敛 fail-closed）。
 */
import type { Router } from '../server/router.js';
import { RuntimeApiError, type EventKind } from '../contract/types.js';
import {
  ServiceRegistry,
  ModuleHost,
  ModuleHostError,
} from '../host/registry.js';
import type { CapabilityDecl, ModuleContext, RuntimeModule } from '../host/module.js';
import {
  HostCallGate,
  HOST_CALL_DEFAULT_TIMEOUT_MS,
  type HostCallOutcome,
} from '../server/host-call-gate.js';

// ---------------------------------------------------------------------------
// 六能力登记表（v2 §5.2.2，executor:'host' 全员）
// ---------------------------------------------------------------------------

/** 六能力 CapabilityDecl。scope 取 'turn'（模型/回合可触发面——本批唯一有
 * 触发/裁决机电路径的面；'turn + ui' 复合 scope 是 v2 登记表口径与 C1 已入库
 * CapabilityDecl 单值形状的偏差，erratum candidate：ui 侧经声明面登记）。
 * state 即 /v1/runtime/info capabilities 的既有形状（{status, enabled}）。 */
export const HOST_CAPABILITIES: readonly CapabilityDecl[] = [
  { id: 'host.tray', title: 'System tray', executor: 'host', scope: 'ui', primitive: 'Tray+Menu', policy: 'auto', state: { status: 'available', enabled: true } },
  { id: 'host.notification', title: 'Desktop notifications', executor: 'host', scope: 'turn', primitive: 'Notification', policy: 'auto', state: { status: 'available', enabled: true } },
  { id: 'host.print-pdf', title: 'Print to PDF', executor: 'host', scope: 'turn', primitive: 'webContents.printToPDF', policy: 'on-request', state: { status: 'available', enabled: true } },
  { id: 'host.keychain', title: 'Keychain (safeStorage)', executor: 'host', scope: 'turn', primitive: 'safeStorage', policy: 'on-request', state: { status: 'available', enabled: true } },
  { id: 'host.updater', title: 'Auto update', executor: 'host', scope: 'ui', primitive: 'autoUpdater', policy: 'on-request', state: { status: 'available', enabled: true } },
  { id: 'host.file-dialog', title: 'File dialogs', executor: 'host', scope: 'ui', primitive: 'dialog.showOpenDialog/showSaveDialog', policy: 'auto', state: { status: 'available', enabled: true } },
];

export const HOST_MODULE_NAME = 'juscite.host.capabilities';

// ---------------------------------------------------------------------------
// 模块四件套（Cordis 形状：name / Config / inject / apply）
// ---------------------------------------------------------------------------

export interface HostCapabilitiesModuleHandle {
  module: RuntimeModule;
  /** apply 成功后的门实例；apply 失败/未启动为 undefined（宿主回滚语义）。 */
  getGate(): HostCallGate | undefined;
  /** 声明面簿记快照（探针自证用；壳声明的能力条目，最后声明为准）。 */
  declarations(): CapabilityDecl[];
}

/**
 * 工厂：每次装配新建门/簿记（createHttpServer 每实例独立，进程内多 router
 * 探针互不串扰）。宿主须先 provide 'store'/'events' 窄服务（模块 inject）。
 */
export function createHostCapabilitiesModule(): HostCapabilitiesModuleHandle {
  let gate: HostCallGate | undefined;
  let declarations: CapabilityDecl[] = [];

  const module: RuntimeModule<{ hostCalls?: { timeoutMs?: number } }> = {
    name: HOST_MODULE_NAME,
    Config: {
      type: 'object',
      properties: {
        hostCalls: {
          type: 'object',
          description: '宿主调用 park 的 TTL；timeoutMs 改变超时收敛（fail-closed）行为',
          properties: {
            timeoutMs: { type: 'number', minimum: 100, maximum: 600_000, default: HOST_CALL_DEFAULT_TIMEOUT_MS },
          },
        },
      },
    },
    inject: ['store', 'events'],
    apply(ctx: ModuleContext, config: { hostCalls?: { timeoutMs?: number } }): void {
      const events = ctx.services.events;
      const store = ctx.services.store;
      if (!events || !store) {
        // inject 声明过且宿主预检过——此处仅锁契约（§1.5 fail closed），不兜底
        throw new ModuleHostError('capability_unavailable', `module ${HOST_MODULE_NAME} requires services store+events (§2.2)`);
      }
      gate = new HostCallGate(
        (threadId, kind, fields, opts) => events.emit(threadId, kind, fields, opts),
        { timeoutMs: config.hostCalls?.timeoutMs ?? HOST_CALL_DEFAULT_TIMEOUT_MS },
      );
      for (const cap of HOST_CAPABILITIES) ctx.capabilities.register({ ...cap });
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.host.capabilities/capabilities',
        handler: (_req, _match, body) => declareCapabilitiesFace(body, (next) => { declarations = next; }),
      });
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.host.capabilities/calls/:callId',
        handler: (_req, match, body) => resolveHostCallFace(gate!, match.params.callId ?? '', body),
      });
    },
  };

  return {
    module: module as RuntimeModule,
    getGate: () => gate,
    declarations: () => declarations,
  };
}

// ---------------------------------------------------------------------------
// 声明面（壳 → runtime，v2 §5.2.3 路径 B）
// ---------------------------------------------------------------------------

const CAP_SCOPE_VALUES = new Set(['turn', 'ui']);
const CAP_POLICY_VALUES = new Set(['auto', 'on-request', 'never']);
const CAP_STATUS_VALUES = new Set(['available', 'disabled', 'unavailable']);

/** 校验壳声明的一条能力 wire 形状；返回具名 issues（外边界防御，400 带 issues）。 */
function validateDeclaredCapability(raw: unknown, index: number): { issues: string[]; decl?: CapabilityDecl } {
  const issues: string[] = [];
  if (raw === null || typeof raw !== 'object') return { issues: [`capabilities[${index}]: must be an object`] };
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id.trim()) issues.push(`capabilities[${index}].id: required non-empty string`);
  if (typeof r.title !== 'string' || !r.title.trim()) issues.push(`capabilities[${index}].title: required non-empty string`);
  if (r.executor !== 'host') issues.push(`capabilities[${index}].executor: must be 'host' (shell declares host-executed capabilities only)`);
  if (typeof r.scope !== 'string' || !CAP_SCOPE_VALUES.has(r.scope)) issues.push(`capabilities[${index}].scope: must be 'turn' | 'ui'`);
  if (typeof r.policy !== 'string' || !CAP_POLICY_VALUES.has(r.policy)) issues.push(`capabilities[${index}].policy: must be 'auto' | 'on-request' | 'never'`);
  const state = r.state;
  if (state === null || typeof state !== 'object') {
    issues.push(`capabilities[${index}].state: required {status, enabled}`);
  } else {
    const s = state as Record<string, unknown>;
    if (typeof s.status !== 'string' || !CAP_STATUS_VALUES.has(s.status)) issues.push(`capabilities[${index}].state.status: must be 'available' | 'disabled' | 'unavailable'`);
    if (typeof s.enabled !== 'boolean') issues.push(`capabilities[${index}].state.enabled: must be a boolean`);
  }
  if (r.title !== undefined && typeof r.title !== 'string') issues.push(`capabilities[${index}].title: must be a string`);
  if (r.primitive !== undefined && typeof r.primitive !== 'string') issues.push(`capabilities[${index}].primitive: must be a string`);
  if (issues.length > 0) return { issues };
  return {
    issues,
    decl: {
      id: r.id as string,
      title: r.title as string,
      executor: 'host',
      scope: r.scope as CapabilityDecl['scope'],
      ...(typeof r.primitive === 'string' ? { primitive: r.primitive } : {}),
      policy: r.policy as CapabilityDecl['policy'],
      state: (state as { status: CapabilityDecl['state']['status']; enabled: boolean }),
    },
  };
}

/** POST /v1/juscite.host.capabilities/capabilities：
 * body {capabilities: [...]} → 200 {acknowledged, count, declaredIds}；
 * 非法条目 → 400 validation_error（具名 issues，不部分收下）。 */
export function declareCapabilitiesFace(
  body: unknown,
  accept: (next: CapabilityDecl[]) => void,
): { acknowledged: boolean; count: number; declaredIds: string[] } {
  if (body === null || typeof body !== 'object' || !Array.isArray((body as Record<string, unknown>).capabilities)) {
    throw new RuntimeApiError('validation_error', "invalid declaration body: capabilities must be an array", 400);
  }
  const rawList = (body as Record<string, unknown>).capabilities as unknown[];
  const decls: CapabilityDecl[] = [];
  const issues: string[] = [];
  for (let i = 0; i < rawList.length; i++) {
    const { issues: one, decl } = validateDeclaredCapability(rawList[i], i);
    issues.push(...one);
    if (decl) decls.push(decl);
  }
  if (issues.length > 0) {
    throw new RuntimeApiError('validation_error', `invalid capability declaration: ${issues.length} issue(s)`, 400,
      issues.map((message, i) => ({ path: [String(i)], message })));
  }
  // 幂等（壳重启重新声明）：以最后声明为准，整表替换
  accept(decls);
  return { acknowledged: true, count: decls.length, declaredIds: decls.map((d) => d.id) };
}

// ---------------------------------------------------------------------------
// 裁决面（壳 → runtime，v2 §5.2.3 路径 A 收敛腿）
// ---------------------------------------------------------------------------

/** POST /v1/juscite.host.capabilities/calls/:callId：
 * body {ok, output?, isError?} → 200 {callId, status}；
 * unknown callId → 404 not_found；已裁决/已过期 → 409 conflict（审批门同款）。 */
export function resolveHostCallFace(gate: HostCallGate, callId: string, body: unknown): { callId: string; status: string } {
  if (body === null || typeof body !== 'object' || typeof (body as Record<string, unknown>).ok !== 'boolean') {
    throw new RuntimeApiError('validation_error', "invalid host call body: ok must be a boolean", 400);
  }
  const b = body as { ok: boolean; output?: unknown; isError?: boolean };
  const pending = gate.get(callId);
  if (!pending) throw new RuntimeApiError('not_found', `host call not found: ${callId}`, 404);
  if (!gate.decide(callId, { ok: b.ok, ...(b.output !== undefined ? { output: b.output } : {}), ...(b.isError !== undefined ? { isError: b.isError } : {}) })) {
    throw new RuntimeApiError('conflict', `host call already decided: ${callId}`, 409);
  }
  return { callId, status: b.ok ? 'ok' : 'error' };
}

// ---------------------------------------------------------------------------
// 装配 helper（http-server / 探针共用）：provide 窄服务 → register → startSync
// ---------------------------------------------------------------------------

/** 宿主装配：core 路由已挂之后调用（I-1：模块路由只追加在 core 之后）。
 * startSync 失败（failed）即抛 ModuleHostError——启动失败语义（§2.2 fail loud）。 */
export function mountHostCapabilitiesModule(
  router: Router,
  ctx: {
    store: { getThread(id: string): unknown; getTurn(id: string): unknown; listItemsOfTurn(turnId: string): unknown[] };
    bus: { emit(threadId: string, kind: EventKind, fields?: Record<string, unknown>, opts?: { turnId?: string; itemId?: string }): unknown };
  },
): { host: ModuleHost; gate: HostCallGate; declarations(): CapabilityDecl[] } {
  const services = new ServiceRegistry();
  services.provide('store', {
    getThread: (id: string) => ctx.store.getThread(id),
    getTurn: (id: string) => ctx.store.getTurn(id),
    listItemsOfTurn: (turnId: string) => ctx.store.listItemsOfTurn(turnId),
  });
  services.provide('events', {
    emit: (threadId: string, kind: EventKind, fields?: Record<string, unknown>, opts?: { turnId?: string; itemId?: string }) =>
      ctx.bus.emit(threadId, kind, fields, opts),
  });
  const handle = createHostCapabilitiesModule();
  const host = new ModuleHost({ services, router });
  host.register(handle.module);
  const report = host.startSync({});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `host capabilities module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return { host, gate: handle.getGate()!, declarations: handle.declarations };
}
