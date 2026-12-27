/**
 * M16 设置/提供方存储层与输入校验辅助（DB 无明文密钥）。
 */
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { defaults, mergePreferences, type Personalisation } from './mike-personalisation/preferences.js';
import { RuntimeApiError } from '../contract/types.js';
import { openModuleSqlite } from '../shared/runtime-utils.js';

export interface ProviderAddedRow { id: string; label: string; baseUrl: string; enabled: boolean; createdAt: number }
export interface ProviderCustomRow extends ProviderAddedRow { updatedAt: number }
export interface SettingsPrimary { providerId: string | null; updatedAt: number | null }

const SETTINGS_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS provider_added (id TEXT PRIMARY KEY, label TEXT NOT NULL, base_url TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS provider_custom (id TEXT PRIMARY KEY, label TEXT NOT NULL, base_url TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS settings_kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

const rowToAdded = (r: any): ProviderAddedRow => ({ id: r.id, label: r.label, baseUrl: r.base_url, enabled: r.enabled === 1, createdAt: r.created_at });
const rowToCustom = (r: any): ProviderCustomRow => ({ ...rowToAdded(r), updatedAt: r.updated_at });

export class SettingsStore {
  private readonly db: Database.Database;
  constructor(dbPath: string) { this.db = openModuleSqlite(dbPath, SETTINGS_SCHEMA_SQL); }

  addAdded(input: { label: string; baseUrl: string; enabled?: boolean }): ProviderAddedRow {
    const row: ProviderAddedRow = { id: `prov_${randomUUID()}`, label: input.label, baseUrl: input.baseUrl, enabled: input.enabled ?? true, createdAt: Date.now() };
    this.db.prepare('INSERT INTO provider_added (id, label, base_url, enabled, created_at) VALUES (?, ?, ?, ?, ?)').run(row.id, row.label, row.baseUrl, row.enabled ? 1 : 0, row.createdAt);
    return row;
  }
  listAdded(): ProviderAddedRow[] { return (this.db.prepare('SELECT * FROM provider_added ORDER BY created_at DESC, id').all() as any[]).map(rowToAdded); }
  getAdded(id: string): ProviderAddedRow | undefined { const r = this.db.prepare('SELECT * FROM provider_added WHERE id = ?').get(id) as any; return r ? rowToAdded(r) : undefined; }
  removeAdded(id: string): boolean { return Number(this.db.prepare('DELETE FROM provider_added WHERE id = ?').run(id).changes) > 0; }

  addCustom(input: { label: string; baseUrl: string; enabled?: boolean }): ProviderCustomRow {
    const now = Date.now();
    const row: ProviderCustomRow = { id: `cprov_${randomUUID()}`, label: input.label, baseUrl: input.baseUrl, enabled: input.enabled ?? true, createdAt: now, updatedAt: now };
    this.db.prepare('INSERT INTO provider_custom (id, label, base_url, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(row.id, row.label, row.baseUrl, row.enabled ? 1 : 0, row.createdAt, row.updatedAt);
    return row;
  }
  listCustom(): ProviderCustomRow[] { return (this.db.prepare('SELECT * FROM provider_custom ORDER BY created_at DESC, id').all() as any[]).map(rowToCustom); }
  getCustom(id: string): ProviderCustomRow | undefined { const r = this.db.prepare('SELECT * FROM provider_custom WHERE id = ?').get(id) as any; return r ? rowToCustom(r) : undefined; }
  updateCustom(id: string, patch: { label?: string; baseUrl?: string; enabled?: boolean }): ProviderCustomRow | undefined {
    const cur = this.getCustom(id);
    if (!cur) return undefined;
    this.db.prepare('UPDATE provider_custom SET label = ?, base_url = ?, enabled = ?, updated_at = ? WHERE id = ?')
      .run(patch.label ?? cur.label, patch.baseUrl ?? cur.baseUrl, (patch.enabled ?? cur.enabled) ? 1 : 0, Date.now(), id);
    return this.getCustom(id);
  }
  removeCustom(id: string): boolean { return Number(this.db.prepare('DELETE FROM provider_custom WHERE id = ?').run(id).changes) > 0; }

  getPersonalisation(): Personalisation {
    const row = this.db.prepare("SELECT value FROM settings_kv WHERE key='personalisation'").get() as { value: string } | undefined;
    return row ? JSON.parse(row.value) : defaults();
  }
  patchPersonalisation(patch: unknown, expectedRevision?: number): Personalisation {
    return this.db.transaction(() => {
      const current = this.getPersonalisation();
      if (expectedRevision !== undefined && expectedRevision !== current.revision) throw new RuntimeApiError('conflict', 'personalisation_changed', 409);
      const next = mergePreferences(current, patch);
      this.db.prepare("INSERT INTO settings_kv(key,value) VALUES ('personalisation',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(next));
      return this.getPersonalisation();
    }).immediate();
  }

  getPrimary(): SettingsPrimary {
    const r = this.db.prepare("SELECT value FROM settings_kv WHERE key = 'primary'").get() as { value: string } | undefined;
    return { providerId: r ? r.value : null, updatedAt: null };
  }
  setPrimary(providerId: string | null): void {
    this.db.prepare("INSERT INTO settings_kv (key, value) VALUES ('primary', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(providerId);
  }
  counts(): { added: number; custom: number } {
    return {
      added: Number((this.db.prepare('SELECT COUNT(*) AS n FROM provider_added').get() as { n: number }).n),
      custom: Number((this.db.prepare('SELECT COUNT(*) AS n FROM provider_custom').get() as { n: number }).n),
    };
  }
  close(): void { this.db.close(); }
}

export function rejectPlaintextSecret(b: Record<string, unknown>): void {
  for (const k of ['apiKey', 'api_key', 'apikey', 'secret', 'token']) {
    if (b[k] !== undefined && b[k] !== null && String(b[k]).length > 0) {
      throw new RuntimeApiError('capability_unavailable', `provider rows never carry plaintext credential fields ("${k}"); secrets go through host.keychain (shell safeStorage, B0-R3) or provider env - plaintext storage is the debt being repaid, not a fallback`, 503);
    }
  }
}

export function requireBaseUrl(b: Record<string, unknown>): string {
  const raw = typeof b.baseUrl === 'string' ? b.baseUrl.trim() : '';
  if (!raw || !/^https?:\/\//i.test(raw)) throw new RuntimeApiError('validation_error', 'provider needs a http(s) baseUrl', 400);
  return raw;
}
