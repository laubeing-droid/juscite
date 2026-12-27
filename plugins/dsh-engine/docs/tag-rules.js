/**
 * Juscite docs — 自动打标规则服务（P12-W21 / A0534）。
 * 来源语义参考：wopi-spec `ArchiveFileService.applyAutomatedDocumentTags`（AGPL-3.0，仅参考设计语义，未复制源码）。
 */
import { randomUUID } from 'node:crypto'
import { parseJsonObject } from './shared/utils.js'

const VALID_FIELDS = new Set(['filename', 'metadata', 'content'])
const VALID_COMPARISONS = new Set(['contains', 'equals', 'not_contains', 'not_equals'])

const ruleError = (code, message, status = 400) => Object.assign(new Error(message), { code, status })

function withTx(db, fn) {
  db.exec('BEGIN IMMEDIATE')
  try { const out = fn(); db.exec('COMMIT'); return out }
  catch (err) { if (db.isTransaction) db.exec('ROLLBACK'); throw err }
}

function getFieldValue(doc, field, metaKey = '') {
  if (field === 'filename') return String(doc?.filename ?? doc?.title ?? doc?.name ?? '')
  if (field === 'content') return String(doc?.content ?? '')
  if (field === 'metadata') {
    const meta = doc?.metadata && typeof doc.metadata === 'object' ? doc.metadata : {}
    return metaKey ? String(meta[metaKey] ?? '') : Object.values(meta).map((v) => String(v ?? '')).join(' ')
  }
  return ''
}

function evalCondition(cond, doc, contentReady) {
  if (!VALID_FIELDS.has(cond.field)) return { evaluated: false, matched: false, reason: 'invalid_field' }
  if (!VALID_COMPARISONS.has(cond.comparison)) return { evaluated: false, matched: false, reason: 'invalid_comparison' }
  if (cond.field === 'content' && !contentReady) {
    return { evaluated: false, matched: false, status: 'not_evaluated', reason: 'content_not_ready' }
  }
  const actual = getFieldValue(doc, cond.field, cond.metaKey).toLowerCase()
  const expected = String(cond.value ?? '').toLowerCase()
  const matched = cond.comparison === 'contains' ? actual.includes(expected)
    : cond.comparison === 'not_contains' ? !actual.includes(expected)
      : cond.comparison === 'equals' ? actual === expected : actual !== expected
  return { evaluated: true, matched, status: matched ? 'matched' : 'not_matched' }
}

function combineConditions(condResults, matchAll) {
  if (condResults.length === 0) return { ruleMatched: false, status: 'not_matched' }
  const anyNotEval = condResults.some((c) => c.status === 'not_evaluated')
  if (matchAll !== false) {
    if (condResults.some((c) => c.evaluated && !c.matched)) return { ruleMatched: false, status: 'not_matched' }
    return anyNotEval ? { ruleMatched: false, status: 'not_evaluated' } : { ruleMatched: true, status: 'matched' }
  }
  if (condResults.some((c) => c.evaluated && c.matched)) return { ruleMatched: true, status: 'matched' }
  return anyNotEval ? { ruleMatched: false, status: 'not_evaluated' } : { ruleMatched: false, status: 'not_matched' }
}

function evaluateSingleRule(rule, doc, contentReady, revision, state) {
  if (!rule.enabled) return { ruleId: rule.id, ruleRevision: Number(rule.revision ?? 1), status: 'disabled', matched: false, conditions: [] }
  if (state.stoppedBy) return { ruleId: rule.id, ruleRevision: Number(rule.revision ?? 1), status: 'skipped_stop_on_match', matched: false, conditions: [] }
  const condResults = (Array.isArray(rule.conditions) ? rule.conditions : []).map((c) => ({ ...c, ...evalCondition(c, doc, contentReady) }))
  const { ruleMatched, status } = combineConditions(condResults, rule.matchAll)
  const actions = rule.actions && typeof rule.actions === 'object' ? rule.actions : {}
  const addedForRule = []
  if (ruleMatched) {
    for (const tag of (Array.isArray(actions.tags) ? actions.tags.map(String) : [])) {
      if (tag && !state.seenTag.has(tag)) { state.seenTag.add(tag); state.addedTags.push(tag); addedForRule.push(tag) }
    }
    if (actions.markFavorite) state.markFavorite = true
    if (rule.stopOnMatch) state.stoppedBy = rule.id
  }
  return {
    ruleId: rule.id, ruleName: rule.name || rule.id, ruleRevision: Number(rule.revision ?? 1),
    sourceRevision: Number(revision), status, matched: ruleMatched, conditions: condResults,
    addedTags: addedForRule, markFavorite: ruleMatched && Boolean(actions.markFavorite),
  }
}

/** 纯函数评估规则集（预览与应用复用同一函数，保证 8 种条件结果 100% 一致）。 */
export function evaluateTagRules(rules = [], doc = {}, { revision = 1, contentReady = false } = {}) {
  const sorted = [...rules].sort((a, b) => Number(a.sort ?? 0) - Number(b.sort ?? 0))
  const state = { addedTags: [], seenTag: new Set(), markFavorite: false, stoppedBy: null }
  const decisions = sorted.map((rule) => evaluateSingleRule(rule, doc, contentReady, revision, state))
  return {
    docId: doc?.id ?? null, sourceRevision: Number(revision), contentReady: Boolean(contentReady),
    addedTags: state.addedTags, markFavorite: state.markFavorite, stoppedBy: state.stoppedBy, decisions,
  }
}

export function ensureTagRulesSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tag_rule (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
      sort INTEGER NOT NULL DEFAULT 0, match_all INTEGER NOT NULL DEFAULT 1, stop_on_match INTEGER NOT NULL DEFAULT 0,
      actions TEXT NOT NULL DEFAULT '{}', revision INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tag_rule_condition (
      id TEXT PRIMARY KEY, rule_id TEXT NOT NULL REFERENCES tag_rule(id) ON DELETE CASCADE,
      field TEXT NOT NULL CHECK(field IN('filename','metadata','content')),
      comparison TEXT NOT NULL CHECK(comparison IN('contains','equals','not_contains','not_equals')),
      value TEXT NOT NULL, meta_key TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS document_tag_binding (
      doc_id TEXT NOT NULL, tag TEXT NOT NULL, source TEXT NOT NULL CHECK(source IN('manual','auto_rule')),
      rule_id TEXT NOT NULL DEFAULT '', rule_revision INTEGER NOT NULL DEFAULT 0, source_revision INTEGER NOT NULL DEFAULT 0,
      basis_json TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL, PRIMARY KEY (doc_id, tag)
    );`)
}

function loadRulesOp(db) {
  return db.prepare('SELECT * FROM tag_rule ORDER BY sort ASC, id ASC').all().map((r) => ({
    id: r.id, name: r.name, enabled: Boolean(r.enabled), sort: Number(r.sort),
    matchAll: Boolean(r.match_all), stopOnMatch: Boolean(r.stop_on_match),
    actions: parseJsonObject(r.actions), revision: Number(r.revision || 1),
    conditions: db.prepare('SELECT * FROM tag_rule_condition WHERE rule_id = ? ORDER BY id').all(r.id)
      .map((c) => ({ id: c.id, field: c.field, comparison: c.comparison, value: c.value, metaKey: c.meta_key || '' })),
  }))
}

function getDocTagsOp(db, docId) {
  return db.prepare('SELECT * FROM document_tag_binding WHERE doc_id = ? ORDER BY created_at ASC, tag ASC')
    .all(String(docId))
    .map((r) => ({
      docId: r.doc_id, tag: r.tag, source: r.source, ruleId: r.rule_id,
      ruleRevision: Number(r.rule_revision), sourceRevision: Number(r.source_revision),
      basis: parseJsonObject(r.basis_json), createdAt: Number(r.created_at),
    }))
}

function upsertRuleOp(db, checkPerm, { id, name, enabled = true, sort = 0, matchAll = true, stopOnMatch = false, actions = {}, conditions = [] }) {
  checkPerm('edit')
  const cleanName = String(name ?? '').trim()
  if (!cleanName) throw ruleError('rule_name_required', '规则名称不能为空')
  if (!Array.isArray(conditions)) throw ruleError('rule_conditions_invalid', 'conditions 必须是数组')
  for (const c of conditions) {
    if (!VALID_FIELDS.has(c.field)) throw ruleError('invalid_field', `非法字段: ${c.field}`)
    if (!VALID_COMPARISONS.has(c.comparison)) throw ruleError('invalid_comparison', `非法比较符: ${c.comparison}`)
  }
  const storedActions = { tags: Array.isArray(actions?.tags) ? actions.tags.map(String) : [], markFavorite: Boolean(actions?.markFavorite) }
  const now = Date.now(), ruleId = id ? String(id) : `rule_${randomUUID().slice(0, 12)}`
  const prior = db.prepare('SELECT revision FROM tag_rule WHERE id = ?').get(ruleId)
  withTx(db, () => {
    if (prior) {
      db.prepare('UPDATE tag_rule SET name = ?, enabled = ?, sort = ?, match_all = ?, stop_on_match = ?, actions = ?, revision = revision + 1, updated_at = ? WHERE id = ?')
        .run(cleanName, enabled ? 1 : 0, Number(sort || 0), matchAll ? 1 : 0, stopOnMatch ? 1 : 0, JSON.stringify(storedActions), now, ruleId)
      db.prepare('DELETE FROM tag_rule_condition WHERE rule_id = ?').run(ruleId)
    } else {
      db.prepare('INSERT INTO tag_rule (id, name, enabled, sort, match_all, stop_on_match, actions, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)')
        .run(ruleId, cleanName, enabled ? 1 : 0, Number(sort || 0), matchAll ? 1 : 0, stopOnMatch ? 1 : 0, JSON.stringify(storedActions), now, now)
    }
    const ins = db.prepare('INSERT INTO tag_rule_condition (id, rule_id, field, comparison, value, meta_key) VALUES (?, ?, ?, ?, ?, ?)')
    for (const c of conditions) ins.run(`rc_${randomUUID().slice(0, 10)}`, ruleId, c.field, c.comparison, String(c.value ?? ''), String(c.metaKey ?? ''))
  })
  return { rule: loadRulesOp(db).find((r) => r.id === ruleId) }
}

function applyToDocOp(db, checkPerm, doc, { revision = 1, contentReady = false } = {}) {
  checkPerm('edit')
  const evalRes = evaluateTagRules(loadRulesOp(db), doc, { revision, contentReady })
  const now = Date.now(), existing = new Map(getDocTagsOp(db, doc.id).map((t) => [t.tag, t])), newlyAdded = []
  withTx(db, () => {
    for (const dec of evalRes.decisions) {
      if (!dec.matched) continue
      for (const tag of dec.addedTags) {
        if (existing.has(tag)) continue
        db.prepare(`INSERT INTO document_tag_binding (doc_id, tag, source, rule_id, rule_revision, source_revision, basis_json, created_at)
          VALUES (?, ?, 'auto_rule', ?, ?, ?, ?, ?)`).run(String(doc.id), tag, dec.ruleId, dec.ruleRevision, dec.sourceRevision, JSON.stringify({ conditions: dec.conditions }), now)
        existing.set(tag, { source: 'auto_rule', tag })
        newlyAdded.push({ tag, ruleId: dec.ruleId, ruleRevision: dec.ruleRevision, sourceRevision: dec.sourceRevision })
      }
    }
  })
  return { ...evalRes, newlyAdded, tags: getDocTagsOp(db, doc.id) }
}

export function createTagRulesService({ db, authorize }) {
  ensureTagRulesSchema(db)
  const checkPerm = (action) => { if (typeof authorize === 'function' && !authorize(action)) throw ruleError('no_permission', `缺少自动打标规则操作权限: ${action}`, 403) }
  const addManualTag = (docId, tag) => {
    checkPerm('edit')
    const val = String(tag ?? '')
    if (!val) throw ruleError('tag_empty', '标签值不能为空')
    db.prepare(`INSERT INTO document_tag_binding (doc_id, tag, source, rule_id, rule_revision, source_revision, basis_json, created_at)
      VALUES (?, ?, 'manual', '', 0, 0, '{}', ?) ON CONFLICT(doc_id, tag) DO UPDATE SET source = 'manual', rule_id = '', rule_revision = 0`).run(String(docId), val, Date.now())
    return { tags: getDocTagsOp(db, docId) }
  }
  const preview = (docsList = []) => {
    checkPerm('view')
    const rules = loadRulesOp(db)
    return { items: docsList.map((e) => { const d = e.doc || e; return evaluateTagRules(rules, d, { revision: e.revision ?? d.revision ?? 1, contentReady: e.contentReady ?? Boolean(d.contentReady) }) }) }
  }
  return {
    listRules: () => { checkPerm('view'); return { rules: loadRulesOp(db) } },
    upsertRule: (opts) => upsertRuleOp(db, checkPerm, opts),
    addManualTag, getDocTags: (docId) => getDocTagsOp(db, docId), preview,
    applyToDoc: (doc, opts) => applyToDocOp(db, checkPerm, doc, opts), evaluateTagRules,
  }
}
