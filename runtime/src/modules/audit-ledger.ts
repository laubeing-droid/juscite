/**
 * M19 审计链：模块自有 DB 哈希链（PIT #50 v2 JSON 数组单射编码，v1 旧行只读复算），
 * 全链 verify 与 fail-closed markdown 镜像导出。路由 I-1 前缀 /v1/juscite.audit.ledger/。
 */
import type Database from 'better-sqlite3';
import { RuntimeApiError } from '../contract/types.js';
import type { ModuleHost } from '../host/registry.js';
import type { Router } from '../server/router.js';
import type { ModuleContext, RuntimeModule } from '../host/module.js';
import { mountRouteTable, mountSingleModule, openModuleSqlite, sha256Hex } from '../shared/runtime-utils.js';

export const AUDIT_MODULE_NAME = 'juscite.audit.ledger';
const GENESIS = '0'.repeat(64);
const AUDIT_HASH_VERSION_V2 = 2;
const V2_PREIMAGE_TAG = 'juscite.audit-ledger.v2';

export class AuditChainBrokenError extends Error {
  readonly brokenAt: number;
  readonly count: number;
  constructor(brokenAt: number, count: number) {
    super(`audit_chain_broken at id ${brokenAt} of ${count}`);
    this.name = 'AuditChainBrokenError';
    this.brokenAt = brokenAt;
    this.count = count;
  }
}

export interface AuditAppendResult {
  id: number; kind: string; subject: string | null; threadId: string | null;
  hash: string; prevHash: string; createdAt: number;
}
export interface AuditEntryRow extends AuditAppendResult { payload: unknown }
interface AuditDbRow {
  id: number; thread_id: string | null; kind: string; subject: string | null;
  payload: string; prev_hash: string; hash: string; created_at: number; hash_version: number | null;
}

const AUDIT_SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS audit_events (
  id INTEGER PRIMARY KEY, thread_id TEXT, kind TEXT NOT NULL, subject TEXT,
  payload TEXT NOT NULL DEFAULT '{}', prev_hash TEXT NOT NULL, hash TEXT NOT NULL,
  created_at INTEGER NOT NULL, hash_version INTEGER);`;

export class AuditLedgerStore {
  private readonly db: Database.Database;

  constructor(dbPath: string) {
    this.db = openModuleSqlite(dbPath, AUDIT_SCHEMA_SQL);
    const cols = this.db.pragma('table_info(audit_events)') as Array<{ name: string }>;
    if (!cols.some((c) => c.name === 'hash_version')) this.db.exec('ALTER TABLE audit_events ADD COLUMN hash_version INTEGER');
  }

  append(input: { threadId?: string; kind: string; subject?: string; payload?: unknown }): AuditAppendResult {
    const { kind } = input, subject = input.subject ?? null, threadId = input.threadId ?? null;
    const payloadJson = JSON.stringify(input.payload ?? {}), createdAt = Date.now();
    return this.db.transaction((): AuditAppendResult => {
      const tail = this.db.prepare('SELECT hash FROM audit_events ORDER BY id DESC LIMIT 1').get() as { hash: string } | undefined;
      const prevHash = tail?.hash ?? GENESIS;
      const hash = chainHashV2(prevHash, kind, subject, createdAt, payloadJson);
      const info = this.db.prepare('INSERT INTO audit_events (thread_id, kind, subject, payload, prev_hash, hash, created_at, hash_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(threadId, kind, subject, payloadJson, prevHash, hash, createdAt, AUDIT_HASH_VERSION_V2);
      return { id: Number(info.lastInsertRowid), kind, subject, threadId, hash, prevHash, createdAt };
    })();
  }

  list(opts: { threadId?: string; limit?: number } = {}): AuditEntryRow[] {
    const n = Number(opts.limit);
    const limit = !Number.isFinite(n) || n <= 0 ? 50 : Math.min(Math.floor(n), 500);
    const rows = (opts.threadId
      ? this.db.prepare('SELECT * FROM audit_events WHERE thread_id = ? ORDER BY id DESC LIMIT ?').all(opts.threadId, limit)
      : this.db.prepare('SELECT * FROM audit_events ORDER BY id DESC LIMIT ?').all(limit)) as AuditDbRow[];
    return rows.map(rowToEntry);
  }

  count(): number { // PIT #73: fast COUNT(*) for diagnostics without full-chain verify
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM audit_events').get() as { n: number }).n);
  }

  verify(): { ok: boolean; count: number; brokenAt?: number } {
    const rows = this.db.prepare('SELECT * FROM audit_events ORDER BY id').all() as AuditDbRow[];
    let prev = GENESIS;
    for (const r of rows) {
      if (r.prev_hash !== prev || r.hash !== chainHashFor(r, prev)) return { ok: false, count: rows.length, brokenAt: r.id };
      prev = r.hash;
    }
    return { ok: true, count: rows.length };
  }

  exportMirror(): { count: number; head: string; markdown: string } {
    const rows = this.db.prepare('SELECT * FROM audit_events ORDER BY id').all() as AuditDbRow[];
    let prev = GENESIS;
    const lines: string[] = ['# Juscite 审计镜像\n'];
    for (const r of rows) {
      if (r.prev_hash !== prev || r.hash !== chainHashFor(r, prev)) throw new AuditChainBrokenError(r.id, rows.length);
      prev = r.hash;
      lines.push(
        `\n## ${r.id}\n`,
        `\nkind: \`${r.kind}\` · subject: \`${r.subject ?? ''}\` · createdAt: \`${r.created_at}\` · hashEncoding: ${r.hash_version === AUDIT_HASH_VERSION_V2 ? 'v2(json-array)' : 'v1(pipe-join)'}\n`,
        `\nprevious: \`${r.prev_hash}\`\n`, `\nsha256: \`${r.hash}\`\n`, `\n\`\`\`json\n${r.payload}\n\`\`\`\n`,
      );
    }
    return { count: rows.length, head: prev, markdown: lines.join('') };
  }

  close(): void { this.db.close(); }
}

const chainHash = (prev: string, kind: string, subject: string | null, ts: number, payload: string): string =>
  sha256Hex(`${prev}|${kind}|${subject ?? ''}|${ts}|${payload}`);
const chainHashV2 = (prev: string, kind: string, subject: string | null, ts: number, payload: string): string =>
  sha256Hex(JSON.stringify([V2_PREIMAGE_TAG, prev, kind, subject, ts, payload]));
const chainHashFor = (r: AuditDbRow, prev: string): string =>
  r.hash_version === AUDIT_HASH_VERSION_V2 ? chainHashV2(prev, r.kind, r.subject, r.created_at, r.payload) : chainHash(prev, r.kind, r.subject, r.created_at, r.payload);

function rowToEntry(r: AuditDbRow): AuditEntryRow {
  let payload: unknown;
  try { payload = JSON.parse(r.payload); } catch { payload = { _unparseable: r.payload }; }
  return { id: r.id, kind: r.kind, subject: r.subject, threadId: r.thread_id, payload, prevHash: r.prev_hash, hash: r.hash, createdAt: r.created_at };
}

export interface AuditLedgerModuleHandle { module: RuntimeModule; store: AuditLedgerStore }

function appendAuditFromBody(store: AuditLedgerStore, body: unknown): AuditAppendResult {
  const b = body as Record<string, unknown> | undefined;
  if (!b || typeof b !== 'object' || typeof b.kind !== 'string' || !b.kind.trim()) {
    throw new RuntimeApiError('validation_error', 'audit entry needs a non-empty string kind', 400);
  }
  if (b.threadId !== undefined && typeof b.threadId !== 'string') throw new RuntimeApiError('validation_error', 'audit entry threadId must be a string', 400);
  if (b.subject !== undefined && b.subject !== null && typeof b.subject !== 'string') throw new RuntimeApiError('validation_error', 'audit entry subject must be a string', 400);
  return store.append({
    kind: b.kind,
    ...(typeof b.threadId === 'string' ? { threadId: b.threadId } : {}),
    ...(typeof b.subject === 'string' ? { subject: b.subject } : {}),
    ...(b.payload !== undefined ? { payload: b.payload } : {}),
  });
}

export function createAuditLedgerModule(deps: { dbPath: string }): AuditLedgerModuleHandle {
  const store = new AuditLedgerStore(deps.dbPath);
  const p = '/v1/juscite.audit.ledger';
  const module: RuntimeModule = {
    name: AUDIT_MODULE_NAME, inject: [],
    apply(ctx: ModuleContext): void {
      ctx.capabilities.register({ id: 'juscite.audit.ledger.chain', title: 'Audit chain (hash-linked ledger)', executor: 'runtime', scope: 'ui', policy: 'auto', state: { status: 'available', enabled: true } });
      mountRouteTable(ctx, [
        ['POST', `${p}/entries`, (_req, _m, body) => appendAuditFromBody(store, body)],
        ['GET', `${p}/entries`, (_req, match) => {
          const threadId = match.query.get('threadId') ?? undefined;
          const entries = store.list({ ...(threadId ? { threadId } : {}), ...(match.query.get('limit') !== null ? { limit: Number(match.query.get('limit')) } : {}) });
          return { entries, count: entries.length };
        }],
        ['GET', `${p}/verify`, () => store.verify()],
        ['GET', `${p}/export`, () => {
          try { const m = store.exportMirror(); return { ok: true, count: m.count, head: m.head, markdown: m.markdown }; }
          catch (err) {
            if (err instanceof AuditChainBrokenError) {
              throw new RuntimeApiError('internal_error', `audit_chain_broken at id ${err.brokenAt} of ${err.count} — export refused (preserve the scene, never silently overwrite)`, 503);
            }
            throw err;
          }
        }],
      ]);
    },
  };
  return { module, store };
}

export function mountAuditLedgerModule(router: Router, deps: { dbPath: string }): { host: ModuleHost; store: AuditLedgerStore } {
  const handle = createAuditLedgerModule(deps);
  return { host: mountSingleModule(router, handle.module, 'audit ledger'), store: handle.store };
}
