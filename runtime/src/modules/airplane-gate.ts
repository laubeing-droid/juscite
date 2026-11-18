/**
 * C3 剩余·甲批 · M21 离线闸（ROADMAP 线C 第三批收尾；port-plan-modular-20261117.md
 * §5.3 M21 + §5.7：无自有仓覆盖，新写——但离线闸必须覆盖自有仓出站（jc MCP、
 * lccc 更新拉取、legal-cn-cases 检索），否则穿透。C3 首批注记「M21 具名顺延
 * （放行门专属重探针）」，本批为该顺位的落地批次。
 *
 * 数据面（§5.4.2 第三层）：模块自有 DB <dataDir>/modules/juscite.airplane.gate.db，
 * 单表单行开关（离线状态是配置，不是业务数据——port-plan §5.3 M21 数据边界）。
 * 原版（opencode 0.1.0）落 JSON `airplane.json`，迁移后收敛进模块库，零双写（R3）。
 *
 * 出站过闸（本批形态边界，具名）：
 *   - store.assertOutboundAllowed(domain) 是全 runtime 出站调用点的唯一过闸
 *     原语：离线时抛 policy_blocked（既有错误码，零契约变更），不静默降级、
 *     不假成功（port-plan §5.3 M21 探针草案「不得静默降级为缓存假成功」）。
 *   - 既有出站点（mcp/provider 出站、model-face 模型面、knowledge 同步、
 *     law-library 远端更新）的逐点接线与穷举验收落 B7 收口批次——port-plan
 *     §5.3 M21 风险行「穷举出站调用点，漏一处即穿透」属全量放行门，本批
 *     交付 = 状态面 + 过闸原语 + 审计联动，供 B7 逐点接入。
 *
 * 审计联动（原版 airplane:set 写 audit_log 的迁移语义）：状态变更经宿主装配
 * 注入 auditAppend 回调落 M19 哈希链（跨模块审计只走 host 装配注入，模块不
 * 自建 audit 表——§5.4.2 第三层）。
 *
 * 契约四件套：name / Config / inject / apply。无行为变体 → 无 Config。
 * 路由 I-1 前缀 /v1/juscite.airplane.gate/。
 */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHostError, ModuleHost, ServiceRegistry } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';

export const AIRPLANE_MODULE_NAME = 'juscite.airplane.gate';

export interface AirplaneState {
  enabled: boolean;
  reason: string | null;
  updatedAt: number;
}

/** 宿主装配注入的审计联动（M19 哈希链 append；缺失 = 变更不落链，模块照常启动）。 */
export type AirplaneAuditAppend = (input: { kind: string; subject?: string; payload?: unknown }) => unknown;

/** 离线闸（模块自有 DB 的唯一写者）。 */
export class AirplaneGateStore {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS airplane_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        enabled INTEGER NOT NULL DEFAULT 0,
        reason TEXT,
        updated_at INTEGER NOT NULL
      );
    `);
    // 单行初始化（默认在线）
    this.db
      .prepare('INSERT OR IGNORE INTO airplane_state (id, enabled, reason, updated_at) VALUES (1, 0, NULL, ?)')
      .run(Date.now());
  }

  get(): AirplaneState {
    const r = this.db.prepare('SELECT enabled, reason, updated_at FROM airplane_state WHERE id = 1').get() as {
      enabled: number;
      reason: string | null;
      updated_at: number;
    };
    return { enabled: r.enabled === 1, reason: r.reason, updatedAt: r.updated_at };
  }

  set(input: { enabled: boolean; reason?: string }): AirplaneState {
    this.db
      .prepare('UPDATE airplane_state SET enabled = ?, reason = ?, updated_at = ? WHERE id = 1')
      .run(input.enabled ? 1 : 0, input.reason ?? null, Date.now());
    return this.get();
  }

  isOffline(): boolean {
    return this.get().enabled;
  }

  /**
   * 出站过闸原语（B7 全量接线的唯一入口）：离线 → policy_blocked 具名拒绝
   * （status 503，语义「具名可用性降级」，绝不静默降级为缓存假成功）；
   * 在线 → 放行。
   */
  assertOutboundAllowed(domain: string): { allowed: true } {
    if (this.isOffline()) {
      // status 缺省——HTTP 面按 STATUS_OF_CODE[policy_blocked]=403 收敛（既有
      // 契约面语义：策略拒绝属 forbidden 族），进程内只认具名 code。
      throw new RuntimeApiError('policy_blocked', `airplane mode: outbound blocked (${domain})`);
    }
    return { allowed: true };
  }

  close(): void {
    this.db.close();
  }
}

// ---------------------------------------------------------------------------
// 模块四件套（Cordis 形状：name / Config / inject / apply）
// ---------------------------------------------------------------------------

export interface AirplaneGateModuleHandle {
  module: RuntimeModule;
  store: AirplaneGateStore;
}

/** 工厂：宿主装配路径（dataDir 属宿主知识）；auditAppend 可选注入（M19 链）。 */
export function createAirplaneGateModule(deps: { dbPath: string; auditAppend?: AirplaneAuditAppend }): AirplaneGateModuleHandle {
  const store = new AirplaneGateStore(deps.dbPath);

  const module: RuntimeModule = {
    name: AIRPLANE_MODULE_NAME,
    inject: [],
    apply(ctx: ModuleContext): void {
      ctx.capabilities.register({
        id: 'juscite.airplane.gate.mode',
        title: 'Airplane mode (runtime-side outbound gate)',
        executor: 'runtime',
        scope: 'ui',
        policy: 'auto',
        state: { status: 'available', enabled: true },
      });
      // GET /state —— 当前离线状态（外边界只读）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.airplane.gate/state',
        handler: () => store.get(),
      });
      // POST /state —— 切换离线闸（外边界防御：enabled 必填 boolean）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.airplane.gate/state',
        handler: (_req, _match, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object' || typeof b.enabled !== 'boolean') {
            throw new RuntimeApiError('validation_error', 'airplane state needs a boolean enabled', 400);
          }
          if (b.reason !== undefined && b.reason !== null && typeof b.reason !== 'string') {
            throw new RuntimeApiError('validation_error', 'airplane state reason must be a string', 400);
          }
          const state = store.set({
            enabled: b.enabled,
            ...(typeof b.reason === 'string' ? { reason: b.reason } : {}),
          });
          // 审计联动（M19 链；注入缺失时变更仍生效、不落链——宿主装配保证注入）
          deps.auditAppend?.({
            kind: 'airplane.state.changed',
            subject: state.enabled ? 'offline' : 'online',
            payload: { enabled: state.enabled, reason: state.reason },
          });
          return state;
        },
      });
      // POST /outbound-check —— 过闸原语的自证面（B7 接线前的可观测形态）：
      // body {domain} → 在线 {allowed:true}；离线 policy_blocked 503 具名拒绝。
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.airplane.gate/outbound-check',
        handler: (_req, _match, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object' || typeof b.domain !== 'string' || !b.domain.trim()) {
            throw new RuntimeApiError('validation_error', 'outbound-check needs a non-empty string domain', 400);
          }
          return store.assertOutboundAllowed(b.domain);
        },
      });
    },
  };

  return { module, store };
}

// ---------------------------------------------------------------------------
// 装配 helper（http-server / 探针共用）
// ---------------------------------------------------------------------------

/** 宿主装配：C3 续批四模块之后调用（I-1 追加）。失败即抛 ModuleHostError。 */
export function mountAirplaneGateModule(
  router: Router,
  deps: { dbPath: string; auditAppend?: AirplaneAuditAppend },
): { host: ModuleHost; store: AirplaneGateStore } {
  const services = new ServiceRegistry();
  const handle = createAirplaneGateModule(deps);
  const host = new ModuleHost({ services, router });
  host.register(handle.module);
  const report = host.startSync({});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `airplane gate module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return { host, store: handle.store };
}
