// P03-W10（A0144/A0153/U0298）：docs 条款库服务——SaveAsClause 沉淀 + 让步梯级 rungs。
import { randomUUID } from 'node:crypto'
import { fail, nowIso, str } from './shared/utils.js'

const PRIORITIES = ['preferred', 'fallback', 'dealBreaker']

export function clauseKeyBase(title) {
  const key = str(title).toLowerCase().replace(/[^\p{Script=Han}a-z0-9]+/gu, '_').replace(/^_+|_+$/g, '').slice(0, 60)
  return key || 'clause'
}

export function clauseKeyOf(title, existingKeys = new Set()) {
  const base = clauseKeyBase(title)
  if (!existingKeys.has(base)) return base
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`
    if (!existingKeys.has(candidate)) return candidate
  }
}

const rowOf = (db, id) => {
  const row = db.prepare('SELECT * FROM docx_clauses WHERE id=?').get(String(id ?? ''))
  if (!row) fail('条款不存在', 404)
  return row
}
const presentClause = (row) => ({
  id: row.id, title: row.title, body: row.body, clauseKey: row.clause_key,
  sourceDocumentId: row.source_document_id, sourceRevision: row.source_revision,
  priority: row.priority, rungs: JSON.parse(row.rungs_json || '[]'),
  createdAt: row.created_at, updatedAt: row.updated_at,
})
const keysOf = (db) => new Set(db.prepare('SELECT clause_key FROM docx_clauses').all().map((r) => r.clause_key))

function createClause(db, input) {
  const title = str(input.title) || '未命名条款', body = str(input.body)
  if (!body) fail('条款正文为空，未保存')
  const id = `clause_${randomUUID()}`, now = nowIso()
  const sourceRevision = input.sourceRevision === undefined || input.sourceRevision === null ? null : Number(input.sourceRevision)
  if (sourceRevision !== null && !Number.isSafeInteger(sourceRevision)) fail('来源版本无效')
  db.prepare('INSERT INTO docx_clauses(id,title,body,clause_key,source_document_id,source_revision,rungs_json,priority,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(id, title, body, clauseKeyOf(title, keysOf(db)), str(input.sourceDocumentId) || null, sourceRevision, '[]', PRIORITIES.includes(input.priority) ? input.priority : 'preferred', now, now)
  return presentClause(rowOf(db, id))
}

function updateClause(db, input) {
  const row = rowOf(db, input.id)
  const title = input.title === undefined ? row.title : str(input.title)
  const body = input.body === undefined ? row.body : str(input.body)
  if (!body) fail('条款正文为空，未保存')
  const priority = input.priority === undefined ? row.priority : input.priority
  if (!PRIORITIES.includes(priority)) fail('未知优先级（preferred/fallback/dealBreaker）')
  let clauseKey = row.clause_key
  if (title !== row.title) {
    const others = keysOf(db); others.delete(row.clause_key)
    clauseKey = clauseKeyOf(title, others)
  }
  db.prepare('UPDATE docx_clauses SET title=?,body=?,clause_key=?,priority=?,updated_at=? WHERE id=?').run(title, body, clauseKey, priority, nowIso(), row.id)
  return presentClause(rowOf(db, row.id))
}

function appendClauseRung(db, input) {
  const row = rowOf(db, input.clauseId)
  const items = (Array.isArray(input.rung) ? input.rung : [input.rung]).map((rung) => {
    const text = str(rung?.text ?? rung)
    if (!text) fail('梯级文本为空，未追加')
    return { text, priority: PRIORITIES.includes(rung?.priority) ? rung.priority : 'fallback' }
  })
  if (!items.length) fail('没有可追加的梯级')
  let appended = 0, skipped = 0
  db.exec('SAVEPOINT rung_append')
  try {
    const fresh = JSON.parse(db.prepare('SELECT rungs_json FROM docx_clauses WHERE id=?').get(row.id).rungs_json || '[]')
    for (const item of items) {
      if (fresh.some((r) => r.text === item.text && r.priority === item.priority)) { skipped++; continue }
      fresh.push(item); appended++
    }
    db.prepare('UPDATE docx_clauses SET rungs_json=?,updated_at=? WHERE id=?').run(JSON.stringify(fresh), nowIso(), row.id)
    db.exec('RELEASE rung_append')
  } catch (error) { db.exec('ROLLBACK TO rung_append'); db.exec('RELEASE rung_append'); throw error }
  return { ...presentClause(rowOf(db, row.id)), appended, skipped }
}

export function createClausesService({ db }) {
  db.exec(`CREATE TABLE IF NOT EXISTS docx_clauses(id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, clause_key TEXT NOT NULL,
    source_document_id TEXT, source_revision INTEGER, rungs_json TEXT NOT NULL DEFAULT '[]', priority TEXT NOT NULL DEFAULT 'preferred',
    created_at TEXT, updated_at TEXT); CREATE UNIQUE INDEX IF NOT EXISTS docx_clauses_key ON docx_clauses(clause_key)`)
  return {
    create: (input) => createClause(db, input),
    list: () => db.prepare('SELECT * FROM docx_clauses ORDER BY created_at DESC, id').all().map(presentClause),
    update: (input) => updateClause(db, input),
    appendRung: (input) => appendClauseRung(db, input),
  }
}
