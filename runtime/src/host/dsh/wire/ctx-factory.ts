/**
 * DSH 插件 ctx 工厂（wire 边界具名件之三，批7-03/issue #21 业主令：协议升级
 * 只改 wire/ 一处）。
 *
 * 职责（挂载期一次性装配的唯一收口）：
 *   1. createDshPluginContext：把 manifest/patch 行解出的插件形状（name/inject）
 *      绑到 hub（DshPluginContext）上——inject 白名单校验在此收口（表外键=
 *      bridge_unsupported_service 具名拒），宿主把返回的 face（不是 ctx 本体）
 *      交给插件 apply；
 *   2. mappedServiceKeys：DSH 服务键 → 运行时 ServiceKey 直映（runtime 侧
 *      ModuleHost 注入预检用）。单一真源=context.ts DSH_SERVICE_KEY_MAP 的
 *      serviceKey 列（禁止再抄第二份映射表——协议升级只改 wire/ + 键表一处）。
 */
import type { ServiceKey } from '../../module.js';
import { DSH_SERVICE_KEY_MAP, DshPluginContext, type DshPluginContextOptions } from '../context.js';

export interface DshPluginContextWire {
  ctx: DshPluginContext;
  /** 插件面（Proxy；表外键具名抛错）。宿主 shape.apply 只拿它，绝不交 ctx 本体。 */
  face: Record<string, unknown>;
}

/** ctx 工厂：构造 hub 上下文 + inject 白名单挂载期校验（原来散在 host.ts
 * mountRow 的两步，收口为 wire 单点）。 */
export function createDshPluginContext(opts: DshPluginContextOptions): DshPluginContextWire {
  const ctx = new DshPluginContext(opts);
  for (const key of opts.inject) ctx.requireServiceKey(key, 'inject');
  return { ctx, face: ctx.face };
}

/** DSH 键 → ServiceKey（shim 自持面=null 的键跳过；commands/新四键等柜台
 * 自持面不进 ModuleHost 注入面）。 */
export function mappedServiceKeys(inject: readonly string[]): ServiceKey[] {
  const out: ServiceKey[] = [];
  for (const key of inject) {
    const mapped = DSH_SERVICE_KEY_MAP[key as keyof typeof DSH_SERVICE_KEY_MAP]?.serviceKey;
    if (mapped !== null && mapped !== undefined) out.push(mapped as ServiceKey);
  }
  return out;
}
