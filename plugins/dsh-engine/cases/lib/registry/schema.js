/** SQLite DDL & additive migrations for CasesRegistryStore. */
import { CASE_COLUMNS } from '../../workbench.js'

function createCoreTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cases (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, case_no TEXT, party TEXT, owner TEXT,
      stage TEXT NOT NULL DEFAULT 'intake', summary TEXT, strategies TEXT, risk TEXT,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS case_parties (
      id TEXT PRIMARY KEY, case_id TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL,
      client_name TEXT, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS case_stage_events (
      id TEXT PRIMARY KEY, case_id TEXT NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open',
      due_date TEXT, completed_at INTEGER, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS case_notes (
      id TEXT PRIMARY KEY, case_id TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS conflict_checks (
      id TEXT PRIMARY KEY, query_name TEXT NOT NULL, hit_party TEXT, hit_case_id TEXT, hit_source TEXT,
      status TEXT NOT NULL DEFAULT 'open', created_at INTEGER NOT NULL, resolved_at INTEGER, hit_detail TEXT
    );
    CREATE TABLE IF NOT EXISTS case_ai_requests (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, case_id TEXT, target_path TEXT,
      status TEXT NOT NULL DEFAULT 'pending', error_code TEXT, result TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS case_material_manifests (
      id TEXT PRIMARY KEY, case_id TEXT NOT NULL UNIQUE, manifest_json TEXT NOT NULL,
      manifest_hash TEXT NOT NULL, created_at INTEGER NOT NULL
    );
  `)
}

function createAuxiliaryTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS case_contract_terms (
      id TEXT PRIMARY KEY, case_id TEXT NOT NULL, request_id TEXT NOT NULL DEFAULT '',
      source_path TEXT NOT NULL DEFAULT '', source_sha256 TEXT NOT NULL DEFAULT '',
      source_revision TEXT NOT NULL DEFAULT '', party_name TEXT NOT NULL DEFAULT '',
      parties_json TEXT NOT NULL DEFAULT '[]', signed_on TEXT NOT NULL DEFAULT '',
      amount_cents TEXT NOT NULL DEFAULT '', currency TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL DEFAULT '', fields_json TEXT NOT NULL DEFAULT '{}',
      source_refs_json TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS case_contract_terms_source ON case_contract_terms(case_id, source_sha256);
    CREATE TABLE IF NOT EXISTS case_threads (
      id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT NOT NULL, case_id TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT 'case', title TEXT NOT NULL DEFAULT '', archived INTEGER NOT NULL DEFAULT 0,
      revision INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(thread_id, case_id)
    );
    CREATE TABLE IF NOT EXISTS case_audit_actors(event_id TEXT PRIMARY KEY, principal TEXT);
    CREATE TABLE IF NOT EXISTS audit_events (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, subject TEXT, payload_json TEXT, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS case_note_versions (note_id TEXT NOT NULL, seq INTEGER NOT NULL, body TEXT NOT NULL, edited_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS case_note_materials (note_id TEXT NOT NULL, material_id TEXT NOT NULL, bound_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS case_import_batches(token TEXT PRIMARY KEY, actor TEXT, source TEXT, mode TEXT, case_id TEXT, digest TEXT, previous TEXT, saved TEXT, response TEXT);
    CREATE INDEX IF NOT EXISTS case_import_source ON case_import_batches(actor, source, mode);
  `)
}

function applyColumnMigrations(db) {
  const colsOf = (table) => new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name))
  if (!colsOf('conflict_checks').has('hit_detail')) db.exec('ALTER TABLE conflict_checks ADD COLUMN hit_detail TEXT')
  if (!colsOf('case_parties').has('client_id')) db.exec("ALTER TABLE case_parties ADD COLUMN client_id TEXT NOT NULL DEFAULT ''")
  const caseCols = colsOf('cases')
  const extraCaseCols = {
    revision: 'INTEGER NOT NULL DEFAULT 1',
    ...CASE_COLUMNS,
    closure_fee_id: "TEXT NOT NULL DEFAULT ''",
    closure_fee_sync: "TEXT NOT NULL DEFAULT ''",
    closure_fee_error: "TEXT NOT NULL DEFAULT ''",
    deleted_at: "TEXT NOT NULL DEFAULT ''",
    deleted_from_status: "TEXT NOT NULL DEFAULT ''",
    lifecycle: "TEXT NOT NULL DEFAULT 'active'",
    archived_at: 'INTEGER',
    trashed_at: 'INTEGER',
    purge_after: 'INTEGER',
    previous_status: "TEXT NOT NULL DEFAULT ''",
    recovery_dir: 'TEXT',
  }
  for (const [col, ddl] of Object.entries(extraCaseCols)) {
    if (!caseCols.has(col)) db.exec(`ALTER TABLE cases ADD COLUMN ${col} ${ddl}`)
  }
  const stageCols = colsOf('case_stage_events')
  if (!stageCols.has('position')) db.exec('ALTER TABLE case_stage_events ADD COLUMN position INTEGER NOT NULL DEFAULT 0')
  if (!stageCols.has('template_key')) db.exec("ALTER TABLE case_stage_events ADD COLUMN template_key TEXT NOT NULL DEFAULT ''")
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS case_stage_template_unique ON case_stage_events(case_id,template_key) WHERE template_key<>''")
}

export function initCasesRegistrySchema(db) {
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA synchronous = NORMAL')
  db.exec('PRAGMA busy_timeout = 5000')
  createCoreTables(db)
  createAuxiliaryTables(db)
  applyColumnMigrations(db)
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_cases_deleted_lifecycle_updated ON cases(deleted_at, lifecycle, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_case_stage_events_case_status ON case_stage_events(case_id, status);
    CREATE INDEX IF NOT EXISTS idx_case_stage_events_status ON case_stage_events(status, case_id);
    CREATE INDEX IF NOT EXISTS idx_case_parties_case ON case_parties(case_id);
  `)
}
