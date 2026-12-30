/**
 * M21 离线闸：全 runtime 出站唯一过闸原语（离线抛 policy_blocked，状态变化同步 abort
 * 当前网络代际 controller 并通知监听方与审计链）。路由 I-1 前缀 /v1/juscite.airplane.gate/。
 */
import type Database from 'better-sqlite3';
import { RuntimeApiError } from '../contract/types.js';
import type { ModuleHost } from '../host/registry.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import type { Router } from '../server/router.js';
import { errorMessage, mountRouteTable, mountSingleModule, openModuleSqlite } from '../shared/runtime-utils.js';

export const AIRPLANE_MODULE_NAME = 'juscite.airplane.gate';
export interface AirplaneState { enabled: boolean; reason: string | null; updatedAt: number }
export type AirplaneAuditAppend = (input: { kind: string; subject?: string; payload?: unknown }) => unknown;
export type AirplaneStateListener = (state: AirplaneState) => void;
export interface AirplaneGateModuleHandle { module: RuntimeModule; store: AirplaneGateStore }

export class AirplaneGateStore {
  private readonly db: Database.Database;
  private networkController = new AbortController();
  private readonly listeners = new Set<AirplaneStateListener>();

  constructor(dbPath: string) {
    this.db = openModuleSqlite(dbPath, `CREATE TABLE IF NOT EXISTS airplane_state (
      id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL DEFAULT 0, reason TEXT, updated_at INTEGER NOT NULL);`);
    this.db.prepare('INSERT OR IGNORE INTO airplane_state (id, enabled, reason, updated_at) VALUES (1, 0, NULL, ?)').run(Date.now());
    if (this.isOffline()) this.networkController.abort();
  }

  get(): AirplaneState {
    const r = this.db.prepare('SELECT enabled, reason, updated_at FROM airplane_state WHERE id = 1').get() as { enabled: number; reason: string | null; updated_at: number };
    return { enabled: r.enabled === 1, reason: r.reason, updatedAt: r.updated_at };
  }

  set(input: { enabled: boolean; reason?: string }): AirplaneState {
    const previous = this.get().enabled;
    this.db.prepare('UPDATE airplane_state SET enabled = ?, reason = ?, updated_at = ? WHERE id = 1').run(input.enabled ? 1 : 0, input.reason ?? null, Date.now());
    const state = this.get();
    if (state.enabled !== previous) {
      if (state.enabled) this.networkController.abort(); else this.networkController = new AbortController();
      for (const listener of this.listeners) {
        try { listener(state); }
        catch (error) { process.stderr.write(`[juscite runtime] airplane state listener failed: ${errorMessage(error)}\n`); }
      }
    }
    return state;
  }

  isOffline(): boolean { return this.get().enabled; }
  onStateChange(listener: AirplaneStateListener): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  networkSignal(): AbortSignal { return this.networkController.signal; }

  assertOutboundAllowed(domain: string): { allowed: true } {
    if (this.isOffline()) throw new RuntimeApiError('policy_blocked', `airplane mode: outbound blocked (${domain})`);
    return { allowed: true };
  }

  dispose(): void {
    this.listeners.clear();
    if (!this.networkController.signal.aborted) this.networkController.abort();
  }
  close(): void { this.dispose(); this.db.close(); }
}

export function createAirplaneGateModule(deps: { dbPath: string; auditAppend?: AirplaneAuditAppend }): AirplaneGateModuleHandle {
  const store = new AirplaneGateStore(deps.dbPath);
  const p = '/v1/juscite.airplane.gate';
  const module: RuntimeModule = {
    name: AIRPLANE_MODULE_NAME, inject: [],
    apply(ctx: ModuleContext): void {
      ctx.capabilities.register({ id: 'juscite.airplane.gate.mode', title: 'Airplane mode (runtime-side outbound gate)', executor: 'runtime', scope: 'ui', policy: 'auto', state: { status: 'available', enabled: true } });
      mountRouteTable(ctx, [
        ['GET', `${p}/state`, () => store.get()],
        ['POST', `${p}/state`, (_req, _m, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object' || typeof b.enabled !== 'boolean') throw new RuntimeApiError('validation_error', 'airplane state needs a boolean enabled', 400);
          if (b.reason !== undefined && b.reason !== null && typeof b.reason !== 'string') throw new RuntimeApiError('validation_error', 'airplane state reason must be a string', 400);
          const state = store.set({ enabled: b.enabled, ...(typeof b.reason === 'string' ? { reason: b.reason } : {}) });
          deps.auditAppend?.({ kind: 'airplane.state.changed', subject: state.enabled ? 'offline' : 'online', payload: { enabled: state.enabled, reason: state.reason } });
          return state;
        }],
        ['POST', `${p}/outbound-check`, (_req, _m, body) => {
          const b = body as Record<string, unknown> | undefined;
          if (!b || typeof b !== 'object' || typeof b.domain !== 'string' || !b.domain.trim()) throw new RuntimeApiError('validation_error', 'outbound-check needs a non-empty string domain', 400);
          return store.assertOutboundAllowed(b.domain);
        }],
      ]);
    },
  };
  return { module, store };
}

export function mountAirplaneGateModule(router: Router, deps: { dbPath: string; auditAppend?: AirplaneAuditAppend }): { host: ModuleHost; store: AirplaneGateStore } {
  const handle = createAirplaneGateModule(deps);
  return { host: mountSingleModule(router, handle.module, 'airplane gate'), store: handle.store };
}
