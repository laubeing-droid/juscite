/**
 * M20 引导清单：首启引导步骤完成状态（Config.steps 可换清单，complete 幂等）。
 * 路由 I-1 前缀 /v1/juscite.onboarding.checklist/。
 */
import type Database from 'better-sqlite3';
import { RuntimeApiError } from '../contract/types.js';
import { ModuleHost, ModuleHostError } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';
import { mountRouteTable, mountSingleModule, openModuleSqlite } from '../shared/runtime-utils.js';

export const ONBOARDING_MODULE_NAME = 'juscite.onboarding.checklist';
export const DEFAULT_ONBOARDING_STEPS = ['workspace', 'first-case', 'law-library'] as const;

export interface StepState { stepId: string; done: boolean; doneAt: number | null }
interface StepDbRow { step_id: string; done: number; done_at: number | null }
export interface OnboardingModuleHandle { module: RuntimeModule; store: OnboardingStore }

export class OnboardingStore {
  private readonly db: Database.Database;
  constructor(dbPath: string) {
    this.db = openModuleSqlite(dbPath, 'CREATE TABLE IF NOT EXISTS steps (step_id TEXT PRIMARY KEY, done INTEGER NOT NULL DEFAULT 0, done_at INTEGER);');
  }
  ensureSteps(stepIds: readonly string[]): void {
    const stmt = this.db.prepare('INSERT OR IGNORE INTO steps (step_id, done, done_at) VALUES (?, 0, NULL)');
    for (const id of stepIds) stmt.run(id);
  }
  state(): StepState[] {
    return (this.db.prepare('SELECT * FROM steps ORDER BY rowid').all() as StepDbRow[]).map((r) => ({ stepId: r.step_id, done: r.done === 1, doneAt: r.done_at }));
  }
  complete(stepId: string): StepState | undefined {
    const cur = this.db.prepare('SELECT * FROM steps WHERE step_id = ?').get(stepId) as StepDbRow | undefined;
    if (!cur) return undefined;
    if (cur.done !== 1) this.db.prepare('UPDATE steps SET done = 1, done_at = ? WHERE step_id = ?').run(Date.now(), stepId);
    const after = this.db.prepare('SELECT * FROM steps WHERE step_id = ?').get(stepId) as StepDbRow;
    return { stepId: after.step_id, done: after.done === 1, doneAt: after.done_at };
  }
  close(): void { this.db.close(); }
}

export function createOnboardingChecklistModule(deps: { dbPath: string }): OnboardingModuleHandle {
  const store = new OnboardingStore(deps.dbPath);
  const module: RuntimeModule<{ steps?: string[] }> = {
    name: ONBOARDING_MODULE_NAME,
    Config: { type: 'object', properties: { steps: { type: 'array', description: '引导清单（string 数组，非空；缺省 = 默认 3 步）。改变 state 面的步骤集与 completed 收敛条件' } } },
    inject: [],
    apply(ctx: ModuleContext, config: { steps?: string[] }): void {
      const steps = config.steps === undefined
        ? [...DEFAULT_ONBOARDING_STEPS]
        : Array.isArray(config.steps) && config.steps.length > 0 && config.steps.every((s) => typeof s === 'string' && s.trim() !== '')
          ? [...config.steps] : undefined;
      if (!steps) throw new ModuleHostError('module_config_invalid', `${ONBOARDING_MODULE_NAME}: steps must be a non-empty array of non-empty strings when present`);
      store.ensureSteps(steps);
      ctx.capabilities.register({ id: 'juscite.onboarding.checklist.state', title: 'Onboarding checklist', executor: 'runtime', scope: 'ui', policy: 'auto', state: { status: 'available', enabled: true } });
      mountRouteTable(ctx, [
        ['GET', '/v1/juscite.onboarding.checklist/state', () => {
          const all = store.state();
          return { steps: all, completed: all.length > 0 && all.every((s) => s.done) };
        }],
        ['POST', '/v1/juscite.onboarding.checklist/steps/:stepId/complete', (_req, match) => {
          const stepId = match.params.stepId ?? '';
          const step = store.complete(stepId);
          if (!step) throw new RuntimeApiError('not_found', `onboarding step not in checklist: ${stepId}`, 404);
          return step;
        }],
      ]);
    },
  };
  return { module: module as RuntimeModule, store };
}

export function mountOnboardingChecklistModule(router: Router, deps: { dbPath: string }): { host: ModuleHost; store: OnboardingStore } {
  const handle = createOnboardingChecklistModule(deps);
  return { host: mountSingleModule(router, handle.module, 'onboarding checklist'), store: handle.store };
}
