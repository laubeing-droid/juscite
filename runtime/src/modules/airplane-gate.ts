/**
 * C3 剩余·甲批 · M21 离线闸（ROADMAP 线C 第三批收尾；port-plan-modular-20261117.md
 * §5.3 M21 + §5.7：无自有仓覆盖，新写——但离线闸必须覆盖自有仓出站（jc MCP、
 * lccc 更新拉取、legal-cn-cases 检索），否则穿透。C3 首批注记「M21 具名顺延
 * （放行门专属重探针）」，本批为该顺位的落地批次。
 *
 * 数据面（§5.4.2 第三层）：模块自有 DB <dataDir>/modules/juscite.airplane.gate.db，
 * 单表单行开关（离线状态是配置，不是业务数据——port-plan §5.3 M21 数据边界）。
 * 技术储备原型（opencode 0.1.0）落 JSON `airplane.json`，迁移后收敛进模块库，零双写（R3）。
 *
 * 出站过闸（批6 出站穷举收口——原「具名落 B7 收口」顺延已消账）：
 *   - store.assertOutboundAllowed(domain) 是全 runtime 出站调用点的唯一过闸
 *     原语：离线时抛 policy_blocked（既有错误码，零契约变更），不静默降级、
 *     不假成功（port-plan §5.3 M21 探针草案「不得静默降级为缓存假成功」）。
 *     闸关=全出站具名拒绝，闸开=逐点放行记录；穷举探针=probes/
 *     probe-m21-outbound-gate.mjs。
 *
 * 出站点全量清单（2026-11-19 代码实测穷举；编号跨模块引用，逐点接线态）：
 *   O1 law-library 远端更新链（modules/law-library.ts 清单 fetch + 包下载
 *      fetch，技术储备原型 legalData.js 移植）→ ✅ 批6 M08 残余批接线（setIsOffline
 *      两段式 → policy_blocked 403；probe-m08-search-facets 离线 403 在案）。
 *   O2 settings-book 远端模型探测（modules/settings-book.ts provider models
 *      probe fetch）→ ✅ C3 乙批接线（setIsOffline 两段式；probe-c3-settings）。
 *   O3 support-diagnostics 工单/上传出口（modules/support-diagnostics.ts
 *      diagnostics/tickets 三 fetch，Config.outboundUrl 统一出口）→ ✅ C3
 *      甲批接线（assertOutboundReady：isOffline → policy_blocked + 未配置
 *      具名拒绝；probe-c3-support）。
 *   O4 mcp/provider 远程连接原语（mcp/provider.ts：sse/streamable-http 网络
 *      transport + stdio spawn；connectOne/reconnect 建连候选、refreshCatalog
 *      重列、callTool 远程调用四触点）→ ✅ 本批接线（http-server 装配段
 *      setAssertOutbound 两段式回接；批5 mcp-center 三方插件远程槽位——
 *      qcc/pkulaw/yuandian urlTemplate + custom remote，登记/启停面零 fetch
 *      零 spawn（红线）——go-live 唯一连接点 = 本原语，槽位侧无独立出站点）。
 *   O5 knowledge 外部法源检索（knowledge/legal-external-search.ts
 *      flk.npc.gov.cn fetchJson/fetchArrayBuffer；唯一调用面 = juscite-gui
 *      MCP 执行器 knowledge_legal_external_sources 工具，tools/mcp-server.ts，
 *      独立 stdio 进程）→ ✅ 本批接线（进程内读 runtime 闸状态面 loopback，
 *      enabled=true → ToolResultIsError 具名 policy_blocked；闸真源不可达
 *      = 维持既有 fail-soft——离线态不可设立，具名不冒充 fail-closed）。
 *   O6 应用级更新检查 → 壳侧 host.updater 壳自持（#191-195 B0-R1b 行为等价
 *      兜底；session.webRequest 层壳自持 #210）——非 runtime 面，具名归类。
 *   O7 遥测/analytics → 代码实测零出站点（runtime/src grep fetch/telemetry/
 *      analytics 全量核对，2026-11-19）——无此出站面，具名「不存在」。
 *   O8 weixin iLink → 【批6-04（issue #18）退役注记：原 M15 juscite.weixin.link
 *      （transport 缺省未注入 = login 面具名 503 fail-closed）随 E5 圈定砍
 *      （issue #7 评论 7046307247），模块已退役；微信场景走生态 iLink 插件
 *      承接，插件侧出站闸联动属插件宿主装配责任。】
 *   非出站归类（loopback 127.0.0.1 本机自进程，不出网，不过闸）：
 *   tools/mcp-server.ts + tools/runtime-face.ts → RUNTIME_URL（本机 runtime
 *   HTTP 面，O5 的闸状态读取同走此 loopback）、python 子进程 spawn（mcp-jc/
 *   redaction/privacy，本机进程零网络）。模型 provider 出站（#165 S2 起生产执行
 *   核=PiDelegate/pi-ai 供应商流）：从供应商流入口接本闸（http-server 装配后
 *   setPiOutboundGate 两段式回接；闸拒=具名 policy_blocked）。旧内核形态注记
 *   （opencode/codex 二进制自有 HTTP 出站、runtime 仅下发配置无逐点拦截点）
 *   随 #165 S2 清退退役，该形态已不存在。
 *
 * 审计联动（技术储备原型 airplane:set 写 audit_log 的迁移语义）：状态变更经宿主装配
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

/** P01-W05（A0591）：仅状态变化的订阅回调（状态重复写入不通知）。 */
export type AirplaneStateListener = (state: AirplaneState) => void;

/** 离线闸（模块自有 DB 的唯一写者）。 */
export class AirplaneGateStore {
  private readonly db: Database.Database;
  /** A0591：当前网络代际 controller——开闸同步 abort（在途远端请求及时取消），
   * 关闸换新（新请求不再拿到已 abort 的旧信号）。DB 仍是唯一状态正本。 */
  private networkController = new AbortController();
  private readonly listeners = new Set<AirplaneStateListener>();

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
    const previous = this.get().enabled;
    this.db
      .prepare('UPDATE airplane_state SET enabled = ?, reason = ?, updated_at = ? WHERE id = 1')
      .run(input.enabled ? 1 : 0, input.reason ?? null, Date.now());
    const state = this.get();
    // A0591：仅状态变化才通知/换代——重复写同状态不通知、不 abort、不换代。
    if (state.enabled !== previous) {
      if (state.enabled) {
        // 开闸：同步 abort 当前网络 controller（在途远端 HTTP 立即可取消）。
        this.networkController.abort();
      } else {
        // 关闸：换新 controller——未来在线请求拿未 abort 的新信号。
        this.networkController = new AbortController();
      }
      for (const listener of this.listeners) {
        try {
          listener(state);
        } catch (error) {
          process.stderr.write(`[juscite runtime] airplane state listener failed: ${error instanceof Error ? error.message : String(error)}\n`);
        }
      }
    }
    return state;
  }

  isOffline(): boolean {
    return this.get().enabled;
  }

  /** A0591：仅状态变化订阅（重复状态写入不回调）；返回退订函数。 */
  onStateChange(listener: AirplaneStateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** A0591：当前网络代际信号——运输层用 AbortSignal.any 与调用者 signal 组合。 */
  networkSignal(): AbortSignal {
    return this.networkController.signal;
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

  /** A0591：dispose 清订阅并 abort 网络 controller（宿主关闭路径）。 */
  dispose(): void {
    this.listeners.clear();
    if (!this.networkController.signal.aborted) this.networkController.abort();
  }

  close(): void {
    this.dispose();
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
