/**
 * Shared runtime primitives and single-source-of-truth constants.
 */
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import type { ModuleContext, RouteDecl, RuntimeModule } from '../host/module.js';
import { ModuleHost, ModuleHostError, ServiceRegistry } from '../host/registry.js';
import type { Router } from '../server/router.js';

export const DATE8_RE = /^\d{8}$/;
export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const SUPERSEDED_LAW_STATUS_CODES = new Set(['03', '04', '05']);
export const TURN_HARD_CAP_TIMEOUT_MS = (Number(process.env.JUSCITE_TURN_HARD_CAP_MS) || 30 * 60_000) + 60_000;

export const CN_DIGITS: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};
export const CN_UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 万: 10000 };

export const isoNow = (): string => new Date().toISOString();
export const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));
export const sha256Hex = (input: string | Buffer | Uint8Array): string => createHash('sha256').update(input).digest('hex');
export const asRecord = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

export const readNonEmptyString = (obj: Record<string, unknown>, key: string): string | undefined => {
  const v = obj[key];
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
};

export function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : fallback;
}

export function safeJsonParse<T = unknown>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}

/** Parse Chinese or Arabic numeral string (e.g. "一百二十三" or "123") into a positive integer. */
export function parseCnOrArabicInt(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) return Number(s);
  let total = 0, section = 0, num = 0;
  for (const ch of s) {
    if (ch in CN_DIGITS) { num = CN_DIGITS[ch]!; continue; }
    const u = CN_UNITS[ch];
    if (!u) return null;
    if (u === 10000) { section = (section + (num || 1)) * u; total += section; section = 0; num = 0; }
    else { section += (num || 1) * u; num = 0; }
  }
  const out = total + section + num;
  return out > 0 ? out : null;
}

export type RouteTuple = readonly [RouteDecl['method'], string, RouteDecl['handler']];

/** Declaratively mount a table of HTTP routes onto a ModuleContext. */
export function mountRouteTable(ctx: ModuleContext, routes: readonly RouteTuple[]): void {
  for (const [method, path, handler] of routes) ctx.routes.register({ method, path, handler });
}

/** Open a WAL-mode better-sqlite3 database, creating parent directories if needed. */
export function openModuleSqlite(dbPath: string, schemaSql?: string): Database.Database {
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('busy_timeout = 5000');
  if (schemaSql) db.exec(schemaSql);
  return db;
}

/** Standard single-module host mount helper shared across runtime modules. */
export function mountSingleModule(
  router: Router,
  mod: RuntimeModule,
  label: string,
  configs: Record<string, unknown> = {},
): ModuleHost {
  const host = new ModuleHost({ services: new ServiceRegistry(), router });
  host.register(mod);
  const report = host.startSync(configs);
  if (report.failed.length > 0) {
    throw new ModuleHostError('module_bad_decl', `${label} module failed to start: ${report.failed.map((f) => f.error).join('; ')}`);
  }
  return host;
}
