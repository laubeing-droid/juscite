// Docs SQLite database open, DDL schema, additive migrations, and default template seeding.
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { ensureSignatureViewsSchema } from '../signatures.js'
import { nowIso } from '../shared/utils.js'
import { DEFAULT_TEMPLATES, extractPlaceholders, newDocsId } from './schemas.js'

const nonEmpty = (value) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : '')

export function resolveDbPath(config) {
  const explicit = nonEmpty(config?.dbPath)
  if (explicit) return explicit
  const envDb = nonEmpty(process.env.JUSCITE_DOCS_DB)
  if (envDb) return envDb
  const dshHome = nonEmpty(process.env.DSH_HOME)
  if (dshHome) return join(dshHome, 'data', 'juscite-docs', 'docs.db')
  const dataDir = nonEmpty(config?.dataDir) || nonEmpty(process.env.JUSCITE_DATA_DIR) || nonEmpty(process.env.JUSCITE_USER_DATA_DIR)
  if (dataDir) return join(dataDir, 'dsh', 'juscite-docs', 'docs.db')
  return join(homedir(), '.dsh', 'data', 'juscite-docs', 'docs.db')
}

const CORE_TABLES_DDL = `
  CREATE TABLE IF NOT EXISTS doc_templates (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '', placeholders TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, export_blocks TEXT NOT NULL DEFAULT '{}'
  );
  CREATE TABLE IF NOT EXISTS doc_renders (
    id TEXT PRIMARY KEY, template_id TEXT NOT NULL, case_id TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '', content TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT '',
    case_id TEXT NOT NULL DEFAULT '', content TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'manual', render_id TEXT NOT NULL DEFAULT '',
    attachment_path TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL DEFAULT 1,
    deleted_at TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    artifact_role TEXT NOT NULL DEFAULT 'unknown', source_of TEXT NOT NULL DEFAULT '',
    deliverable_batch TEXT NOT NULL DEFAULT '', display_no TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS doc_type_sequences (
    kind TEXT PRIMARY KEY, prefix TEXT NOT NULL DEFAULT '', seq INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS doc_versions (
    id TEXT PRIMARY KEY, document_id TEXT NOT NULL, revision INTEGER NOT NULL,
    title TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS doc_draft_jobs (
    id TEXT PRIMARY KEY, document_id TEXT NOT NULL, case_id TEXT NOT NULL DEFAULT '',
    thread_id TEXT NOT NULL DEFAULT '', turn_id TEXT NOT NULL DEFAULT '',
    input_json TEXT NOT NULL DEFAULT '{}', sections_json TEXT NOT NULL DEFAULT '[]',
    phase TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'queued',
    error TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS doc_ai_sessions (
    document_id TEXT PRIMARY KEY, case_id TEXT NOT NULL DEFAULT '', thread_id TEXT NOT NULL,
    last_turn_id TEXT NOT NULL DEFAULT '', base_revision INTEGER NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS doc_template_field_values (
    template_id TEXT NOT NULL, field_key TEXT NOT NULL, value TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL, PRIMARY KEY (template_id, field_key)
  );
`

const CORE_INDEXES_DDL = `
  CREATE INDEX IF NOT EXISTS idx_doc_templates_kind ON doc_templates(kind);
  CREATE INDEX IF NOT EXISTS idx_doc_renders_template ON doc_renders(template_id);
  CREATE INDEX IF NOT EXISTS idx_doc_renders_case ON doc_renders(case_id);
  CREATE INDEX IF NOT EXISTS idx_doc_renders_created ON doc_renders(created_at);
  CREATE INDEX IF NOT EXISTS idx_documents_case ON documents(case_id);
  CREATE INDEX IF NOT EXISTS idx_documents_created ON documents(created_at);
  CREATE INDEX IF NOT EXISTS idx_doc_versions_document ON doc_versions(document_id, revision);
  CREATE INDEX IF NOT EXISTS idx_doc_draft_jobs_document ON doc_draft_jobs(document_id);
`

function addMissingColumns(db, table, specs) {
  const existing = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name))
  for (const [col, def, postSql] of specs) {
    if (!existing.has(col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`)
      if (postSql) db.exec(postSql)
    }
  }
}

function migrateDocumentsSchema(db) {
  addMissingColumns(db, 'documents', [
    ['revision', 'INTEGER NOT NULL DEFAULT 1'],
    ['deleted_at', "TEXT NOT NULL DEFAULT ''"],
    ['artifact_role', "TEXT NOT NULL DEFAULT 'unknown'"],
    ['external_key', "TEXT NOT NULL DEFAULT ''", "CREATE UNIQUE INDEX IF NOT EXISTS ux_documents_external_key ON documents(external_key) WHERE external_key != ''"],
    ['source_of', "TEXT NOT NULL DEFAULT ''"],
    ['deliverable_batch', "TEXT NOT NULL DEFAULT ''"],
    ['display_no', "TEXT NOT NULL DEFAULT ''"],
  ])
  addMissingColumns(db, 'doc_versions', [
    ['display_name', 'TEXT'],
    ['attachment_path', "TEXT NOT NULL DEFAULT ''"],
    ['content_sha256', 'TEXT'],
    ['migrated_at', 'TEXT'],
  ])
  addMissingColumns(db, 'doc_templates', [
    ['export_blocks', "TEXT NOT NULL DEFAULT '{}'"],
    ['folder_path', "TEXT NOT NULL DEFAULT ''"],
    ['contract_subtype', "TEXT NOT NULL DEFAULT ''"],
    ['folder_slot', "TEXT NOT NULL DEFAULT ''"],
    ['signing_config', "TEXT NOT NULL DEFAULT '{}'"],
    ['email_metadata', "TEXT NOT NULL DEFAULT '{}'"],
  ])
}

function seedDefaultTemplates(db) {
  db.exec('BEGIN IMMEDIATE')
  try {
    if (Number(db.prepare('SELECT COUNT(*) AS n FROM doc_templates').get().n) === 0) {
      const ts = nowIso()
      const insert = db.prepare('INSERT INTO doc_templates (id, name, kind, body, placeholders, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      for (const t of DEFAULT_TEMPLATES) {
        insert.run(newDocsId('template'), t.name, t.kind, t.body, JSON.stringify(extractPlaceholders(t.body)), ts, ts)
      }
    }
    db.exec('COMMIT')
  } catch (error) {
    try { db.exec('ROLLBACK') } catch {}
    throw error
  }
}

export function openDocsDatabase(dbPath) {
  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec(CORE_TABLES_DDL)
  db.exec(CORE_INDEXES_DDL)
  seedDefaultTemplates(db)
  migrateDocumentsSchema(db)
  ensureSignatureViewsSchema(db)
  return db
}
