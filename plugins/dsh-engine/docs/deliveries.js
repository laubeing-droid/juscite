/**
 * 交付签发与报告生命周期（P02-W08 + P03-W52 + P09-W06）。
 * 集合生命周期见 deliveries/set-lifecycle.js，成套审查导出见 deliveries/review-set-export.js，
 * 审查冻结与流水图谱见 deliveries/review-freeze.js。
 * @module @juscite/dsh-docs/deliveries
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { transact } from './governance.js'
import { docsError, nowIso, parseJsonObject } from './shared/utils.js'
import { collectSetSource, currentSourceHash, doActOnDelivery, doBuildExportPackage, STATUS } from './deliveries/set-lifecycle.js'
import { createReviewFreezeOps } from './deliveries/review-freeze.js'

const deliveryError = (msg, status = 400, code = '') => docsError(msg, status, code)
const rawStr = (v, fb = '') => (typeof v === 'string' ? v : fb)

function initDeliveriesSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS doc_deliveries (
      id TEXT PRIMARY KEY, set_id TEXT NOT NULL, version INTEGER NOT NULL, title TEXT NOT NULL DEFAULT '',
      template TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '草稿', frozen_version_id TEXT, approved_version_id TEXT,
      content_hash TEXT NOT NULL DEFAULT '', source_hash TEXT NOT NULL DEFAULT '', basis_json TEXT NOT NULL DEFAULT '{}',
      row_version INTEGER NOT NULL DEFAULT 1, prepared_by TEXT NOT NULL DEFAULT '', reviewed_by TEXT NOT NULL DEFAULT '',
      approved_by TEXT NOT NULL DEFAULT '', return_reason TEXT NOT NULL DEFAULT '', superseded_by TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, submitted_at TEXT, approved_at TEXT, voided_at TEXT
    );
    CREATE TABLE IF NOT EXISTS doc_delivery_versions (
      id TEXT PRIMARY KEY, delivery_id TEXT NOT NULL, seq INTEGER NOT NULL, delivery_version INTEGER NOT NULL,
      template TEXT NOT NULL DEFAULT '', renderer_version TEXT NOT NULL DEFAULT '', source_json TEXT NOT NULL,
      source_hash TEXT NOT NULL, content_json TEXT NOT NULL, content_hash TEXT NOT NULL, artifact_dir TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'frozen', frozen_by TEXT NOT NULL DEFAULT '', frozen_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS doc_delivery_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, delivery_id TEXT NOT NULL, action TEXT NOT NULL, actor TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '', from_status TEXT NOT NULL DEFAULT '', to_status TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS doc_delivery_downloads (
      id TEXT PRIMARY KEY, delivery_id TEXT NOT NULL, delivery_version INTEGER NOT NULL, frozen_version_id TEXT NOT NULL DEFAULT '',
      package_sha TEXT NOT NULL DEFAULT '', filename TEXT NOT NULL DEFAULT '', finalized INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS docx_deliveries (
      id TEXT PRIMARY KEY, document_id TEXT NOT NULL, revision INTEGER NOT NULL, items_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft', frozen_at TEXT, verified_at TEXT, created_at TEXT, updated_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_docx_deliveries_document ON docx_deliveries(document_id, created_at);
    CREATE TABLE IF NOT EXISTS doc_ledger_graph_deliveries (
      id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', type TEXT NOT NULL DEFAULT 'ledger-graph',
      source_revision TEXT NOT NULL DEFAULT '', artifact_filename TEXT NOT NULL DEFAULT '', artifact_sha256 TEXT NOT NULL DEFAULT '',
      artifact_bytes INTEGER NOT NULL DEFAULT 0, document_id TEXT NOT NULL DEFAULT '', body_json TEXT NOT NULL DEFAULT '{}',
      created_by TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
    );
  `)
}

function createDeliveriesHelpers({ db, exportDir, now }) {
  const deliveriesRoot = () => { const r = resolve(join(exportDir(), 'deliveries')); mkdirSync(r, { recursive: true }); return r }
  const exportRootResolved = () => resolve(exportDir())
  const relativeToExportRoot = p => {
    const base = exportRootResolved(), full = resolve(p)
    if (full !== base && !full.startsWith(base + '\\') && !full.startsWith(base + '/')) throw deliveryError('冻结工件目录超出数据目录', 500)
    return full.slice(base.length).replace(/^[\\/]/, '')
  }
  const resolveArtifactDir = rel => {
    const base = exportRootResolved(), p = resolve(join(base, String(rel ?? '')))
    if (p !== base && !p.startsWith(base + '\\') && !p.startsWith(base + '/')) throw deliveryError('冻结正文目录超出数据目录', 409, 'artifact_dir_invalid')
    return p
  }
  const getRow = id => { const r = db.prepare('SELECT * FROM doc_deliveries WHERE id = ?').get(String(id ?? '')); if (!r) throw deliveryError('交付不存在', 404); return r }
  const eventsOf = id => db.prepare('SELECT action, actor, note, from_status, to_status, created_at FROM doc_delivery_events WHERE delivery_id = ? ORDER BY id').all(id).map(i => ({ action: i.action, actor: i.actor, note: i.note, from: i.from_status, to: i.to_status, created_at: i.created_at }))
  const versionsOf = id => db.prepare('SELECT id, seq, delivery_version, template, content_hash, source_hash, status, frozen_by, frozen_at FROM doc_delivery_versions WHERE delivery_id = ? ORDER BY seq').all(id)
  const recordEvent = (id, { action, actor, from, to, note = '' }) => db.prepare('INSERT INTO doc_delivery_events(delivery_id, action, actor, note, from_status, to_status, created_at) VALUES (?,?,?,?,?,?,?)').run(id, action, actor, String(note ?? '').slice(0, 500), from, to, now())
  const payloadOf = (row, currentHash) => {
    const basis = { hash: row.source_hash, counts: parseJsonObject(row.basis_json).counts ?? {} }
    const stale = [STATUS.REVIEW, STATUS.APPROVED].includes(row.status) && Boolean(row.source_hash && row.source_hash !== currentHash)
    return {
      id: row.id, setId: row.set_id, version: row.version, title: row.title, template: row.template, status: row.status, stale,
      frozenVersionId: row.frozen_version_id, approvedVersionId: row.approved_version_id, contentHash: row.content_hash, sourceHash: row.source_hash,
      basis, rowVersion: row.row_version, preparedBy: row.prepared_by, reviewedBy: row.reviewed_by, approvedBy: row.approved_by,
      returnReason: row.return_reason, supersededBy: row.superseded_by, createdAt: row.created_at, submittedAt: row.submitted_at,
      approvedAt: row.approved_at, voidedAt: row.voided_at, events: eventsOf(row.id), versions: versionsOf(row.id),
    }
  }
  return { deliveriesRoot, relativeToExportRoot, resolveArtifactDir, getRow, recordEvent, payloadOf }
}

export function createDeliveriesService({ db, docs, docx, exportDir, now = nowIso }) {
  if (!db || typeof docs?.getDocument !== 'function' || typeof exportDir !== 'function') {
    throw deliveryError('deliveries 服务需要 { db, docs, exportDir }（exports 落盘目录）', 500)
  }
  initDeliveriesSchema(db)
  const helpers = createDeliveriesHelpers({ db, exportDir, now })
  const env = { db, docs, docx, exportDir, now, ...helpers }
  const reviewOps = createReviewFreezeOps(env)
  return {
    STATUS,
    currentSource(setId, template = '') {
      const { source, sourceHash } = collectSetSource(db, setId, template)
      return { hash: sourceHash, counts: source.counts, documents: source.documents.length, template: source.template.name }
    },
    listDeliveries({ setId } = {}) {
      const rows = db.prepare(`SELECT * FROM doc_deliveries${setId ? ' WHERE set_id = ?' : ''} ORDER BY version DESC, created_at DESC`).all(...(setId ? [setId] : []))
      const payloads = rows.map(row => {
        try { return helpers.payloadOf(row, currentSourceHash(db, row.set_id, row.template)) }
        catch { return { ...helpers.payloadOf(row, ''), stale: true, sourceError: true } }
      })
      const approved = payloads.find(i => i.status === STATUS.APPROVED && !i.stale)
      return { deliveries: payloads, deliverable: approved ? { deliveryId: approved.id, version: approved.version, approvedVersionId: approved.approvedVersionId } : null }
    },
    getDelivery(deliveryId) {
      const row = helpers.getRow(deliveryId)
      try { return helpers.payloadOf(row, currentSourceHash(db, row.set_id, row.template)) }
      catch (e) { return { ...helpers.payloadOf(row, ''), stale: true, sourceError: true, sourceErrorReason: e instanceof Error ? e.message : String(e) } }
    },
    createDelivery({ setId, title = '', template = '', actor = '' } = {}) {
      collectSetSource(db, setId, template)
      const version = Number(db.prepare('SELECT COALESCE(MAX(version), 0) + 1 AS next FROM doc_deliveries WHERE set_id = ?').get(setId).next)
      const id = 'delivery-' + randomUUID(), ts = now()
      return transact(db, () => {
        db.prepare("INSERT INTO doc_deliveries(id, set_id, version, title, template, status, basis_json, prepared_by, created_at, updated_at, row_version) VALUES (?,?,?,?,?,'草稿','{}',?,?,?,1)")
          .run(id, setId, version, rawStr(title).trim() || `交付包 v${version}`, rawStr(template), actor, ts, ts)
        helpers.recordEvent(id, { action: 'create', actor, from: '', to: STATUS.DRAFT })
        return helpers.payloadOf(helpers.getRow(id), currentSourceHash(db, setId, template))
      })
    },
    actOnDelivery: (id, input) => doActOnDelivery(env, id, input),
    buildExportPackage: (id, opts) => doBuildExportPackage(env, id, opts),
    listDownloads(deliveryId) {
      const row = helpers.getRow(deliveryId)
      return db.prepare('SELECT * FROM doc_delivery_downloads WHERE delivery_id = ? ORDER BY created_at DESC, id').all(row.id).map(i => ({
        ...i, finalized: i.finalized === 1,
        superseded: i.finalized === 1 && i.frozen_version_id !== '' && (row.superseded_by != null || i.frozen_version_id !== row.approved_version_id),
        package_path: resolve(join(exportDir(), 'deliveries', i.filename)),
      }))
    },
    ...reviewOps,
  }
}
