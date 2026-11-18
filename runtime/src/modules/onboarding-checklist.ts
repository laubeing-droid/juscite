/**
 * C3 首批 · M20 引导（ROADMAP 线C 第三批；port-plan-modular-20261117.md
 * §5.3 M20 + §5.7：无自有仓覆盖，新写）。
 *
 * 数据对象 = 首启引导步骤完成状态（固定枚举清单 + Config.steps 可换清单，
 * 契约 §1.3：凡「同一能力的不同行为」必须由 Config 表达——清单属行为变体，
 * 故走 Config 而非写死 if）。
 *
 * 语义：complete 幂等（引导步骤重复完成 = 幂等回执 200，非审批裁决——与
 * M10 的 409 语义有意区分）；不在清单的 stepId → 404 not_found（fail-closed，
 * 不静默造新步骤）。
 *
 * 数据面（§5.4.2 第三层）：<dataDir>/modules/juscite.onboarding.checklist.db。
 * 契约四件套：name / Config / inject / apply。路由 I-1 前缀
 * /v1/juscite.onboarding.checklist/。
 */
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHostError, ModuleHost, ServiceRegistry } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';

export const ONBOARDING_MODULE_NAME = 'juscite.onboarding.checklist';

/** 默认引导清单（port-plan §5.3 M20 的 3 项 opencode 通道对齐的最小集）。 */
export const DEFAULT_ONBOARDING_STEPS = ['workspace', 'first-case', 'law-library'] as const;

export interface StepState {
  stepId: string;
  done: boolean;
  doneAt: number | null;
}

interface StepDbRow {
  step_id: string;
  done: number;
  done_at: number | null;
}

/** 引导状态（模块自有 DB 的唯一写者）。 */
export class OnboardingStore {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS steps (
        step_id TEXT PRIMARY KEY,
        done INTEGER NOT NULL DEFAULT 0,
        done_at INTEGER
      );
    `);
  }

  /** 清单登记（Config 变体重启生效：新清单里缺席的步骤行保留不动——
   * 历史完成状态不因清单改版而丢）。 */
  ensureSteps(stepIds: readonly string[]): void {
    for (const id of stepIds) {
      this.db.prepare('INSERT OR IGNORE INTO steps (step_id, done, done_at) VALUES (?, 0, NULL)').run(id);
    }
  }

  state(): StepState[] {
    const rows = this.db.prepare('SELECT * FROM steps ORDER BY rowid').all() as StepDbRow[];
    return rows.map((r) => ({ stepId: r.step_id, done: r.done === 1, doneAt: r.done_at }));
  }

  /** 幂等完成：已完成再 complete 仍 200 同形（引导语义，非审批）。 */
  complete(stepId: string): StepState | undefined {
    const cur = this.db.prepare('SELECT * FROM steps WHERE step_id = ?').get(stepId) as StepDbRow | undefined;
    if (!cur) return undefined;
    if (cur.done !== 1) {
      this.db.prepare('UPDATE steps SET done = 1, done_at = ? WHERE step_id = ?').run(Date.now(), stepId);
    }
    const after = this.db.prepare('SELECT * FROM steps WHERE step_id = ?').get(stepId) as StepDbRow;
    return { stepId: after.step_id, done: after.done === 1, doneAt: after.done_at };
  }

  close(): void {
    this.db.close();
  }
}

// ---------------------------------------------------------------------------
// 模块四件套（Cordis 形状：name / Config / inject / apply）
// ---------------------------------------------------------------------------

export interface OnboardingModuleHandle {
  module: RuntimeModule;
  store: OnboardingStore;
}

/** 工厂：宿主装配路径。 */
export function createOnboardingChecklistModule(deps: { dbPath: string }): OnboardingModuleHandle {
  const store = new OnboardingStore(deps.dbPath);

  const module: RuntimeModule<{ steps?: string[] }> = {
    name: ONBOARDING_MODULE_NAME,
    Config: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          description: '引导清单（string 数组，非空；缺省 = 默认 3 步）。改变 state 面的步骤集与 completed 收敛条件',
        },
      },
    },
    inject: [],
    apply(ctx: ModuleContext, config: { steps?: string[] }): void {
      // Config 校验器对 array 只验 type；元素合法性在此收口（非法清单 =
      // 启动失败，不静默回落默认——静默会改变行为而账面看不出来）
      const steps =
        config.steps === undefined
          ? [...DEFAULT_ONBOARDING_STEPS]
          : Array.isArray(config.steps) && config.steps.length > 0 && config.steps.every((s) => typeof s === 'string' && s.trim() !== '')
            ? [...config.steps]
            : undefined;
      if (!steps) {
        throw new ModuleHostError('module_config_invalid', `${ONBOARDING_MODULE_NAME}: steps must be a non-empty array of non-empty strings when present`);
      }
      store.ensureSteps(steps);

      ctx.capabilities.register({
        id: 'juscite.onboarding.checklist.state',
        title: 'Onboarding checklist',
        executor: 'runtime',
        scope: 'ui',
        policy: 'auto',
        state: { status: 'available', enabled: true },
      });
      // GET /state —— 清单状态（completed = 全部 done）
      ctx.routes.register({
        method: 'GET',
        path: '/v1/juscite.onboarding.checklist/state',
        handler: () => {
          const all = store.state();
          return {
            steps: all,
            completed: all.length > 0 && all.every((s) => s.done),
          };
        },
      });
      // POST /steps/:stepId/complete —— 幂等完成（不在清单 → 404）
      ctx.routes.register({
        method: 'POST',
        path: '/v1/juscite.onboarding.checklist/steps/:stepId/complete',
        handler: (_req, match) => {
          const stepId = match.params.stepId ?? '';
          const step = store.complete(stepId);
          if (!step) throw new RuntimeApiError('not_found', `onboarding step not in checklist: ${stepId}`, 404);
          return step;
        },
      });
    },
  };

  return { module: module as RuntimeModule, store };
}

// ---------------------------------------------------------------------------
// 装配 helper（http-server / 探针共用）
// ---------------------------------------------------------------------------

/** 宿主装配：C3 前三位模块之后调用（I-1 追加）。失败即抛。 */
export function mountOnboardingChecklistModule(
  router: Router,
  deps: { dbPath: string },
): { host: ModuleHost; store: OnboardingStore } {
  const services = new ServiceRegistry();
  const handle = createOnboardingChecklistModule(deps);
  const host = new ModuleHost({ services, router });
  host.register(handle.module);
  const report = host.startSync({});
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `onboarding checklist module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return { host, store: handle.store };
}
