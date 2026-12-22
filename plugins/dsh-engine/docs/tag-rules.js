/**
 * Juscite docs — 自动打标规则服务（P12-W21 / A0534）。
 *
 * 来源语义参考：court-directory-org `ArchiveFileService.applyAutomatedDocumentTags` 与
 * `DocumentTagRule`/`DocumentTagRuleCondition`（AGPL-3.0，仅参考设计语义，未复制源码）。
 *
 * 特点：
 * - 结构化标签数组存储（`甲,乙` 恒为单个标签值，绝不按逗号拆分）；
 * - 四比较 `contains`/`equals`/`not_contains`/`not_equals` + `AND`/`OR` + `stopOnMatch` + `markFavorite`；
 * - 未 OCR / `contentReady=false` 的 `content` 条件记为 `not_evaluated`（绝不误命中 `not_contains`）；
 * - `enabled=false` 跳过；人工标签不被自动规则推翻；重跑幂等不重复添加标签；
 * - 每次应用记录 `ruleId`/`ruleRevision`/`sourceRevision`/`matched` 匹配依据。
 *
 * 零裸依赖导入。
 */
import { randomUUID } from 'node:crypto'

const VALID_FIELDS = new Set(['filename', 'metadata', 'content'])
const VALID_COMPARISONS = new Set(['contains', 'equals', 'not_contains', 'not_equals'])

function ruleError(code, message, status = 400) {
  const err = new Error(message)
  err.code = code
  err.status = status
  return err
}

function getFieldValue(doc, field, metaKey = '') {
  if (field === 'filename') return String(doc?.filename ?? doc?.title ?? doc?.name ?? '')
  if (field === 'content') return String(doc?.content ?? '')
  if (field === 'metadata') {
    const meta = doc?.metadata && typeof doc.metadata === 'object' ? doc.metadata : {}
    if (metaKey) return String(meta[metaKey] ?? '')
    return Object.values(meta).map((v) => String(v ?? '')).join(' ')
  }
  return ''
}

function evalCondition(cond, doc, contentReady) {
  if (!VALID_FIELDS.has(cond.field)) {
    return { evaluated: false, matched: false, reason: 'invalid_field' }
  }
  if (!VALID_COMPARISONS.has(cond.comparison)) {
    return { evaluated: false, matched: false, reason: 'invalid_comparison' }
  }
  // 关键安全边界：未解析/未 OCR 正文对 content 条件一律返回 not_evaluated（不得满足「不包含」！）
  if (cond.field === 'content' && !contentReady) {
    return { evaluated: false, matched: false, status: 'not_evaluated', reason: 'content_not_ready' }
  }
  const actual = getFieldValue(doc, cond.field, cond.metaKey).toLowerCase()
  const expected = String(cond.value ?? '').toLowerCase()
  let matched = false
  if (cond.comparison === 'contains') matched = actual.includes(expected)
  else if (cond.comparison === 'not_contains') matched = !actual.includes(expected)
  else if (cond.comparison === 'equals') matched = actual === expected
  else if (cond.comparison === 'not_equals') matched = actual !== expected
  return { evaluated: true, matched, status: matched ? 'matched' : 'not_matched' }
}

/**
 * 纯函数评估规则集（预览与应用复用同一函数，保证 8 种条件结果 100% 一致）。
 */
export function evaluateTagRules(rules = [], doc = {}, { revision = 1, contentReady = false } = {}) {
  const sorted = [...rules].sort((a, b) => Number(a.sort ?? 0) - Number(b.sort ?? 0))
  const decisions = []
  const addedTags = []
  const seenTag = new Set()
  let markFavorite = false
  let stoppedBy = null

  for (const rule of sorted) {
    if (!rule.enabled) {
      decisions.push({ ruleId: rule.id, ruleRevision: Number(rule.revision ?? 1), status: 'disabled', matched: false, conditions: [] })
      continue
    }
    if (stoppedBy) {
      decisions.push({ ruleId: rule.id, ruleRevision: Number(rule.revision ?? 1), status: 'skipped_stop_on_match', matched: false, conditions: [] })
      continue
    }
    const conds = Array.isArray(rule.conditions) ? rule.conditions : []
    const condResults = conds.map((c) => ({ ...c, ...evalCondition(c, doc, contentReady) }))
    const anyNotEval = condResults.some((c) => c.status === 'not_evaluated')

    let ruleMatched = false
    let status = 'not_matched'
    if (condResults.length === 0) {
      ruleMatched = false
    } else if (rule.matchAll !== false) {
      // AND：任一条件未评估且无已确定的 false → 整体 not_evaluated（绝不误命中）
      const anyFalse = condResults.some((c) => c.evaluated && !c.matched)
      if (anyFalse) {
        ruleMatched = false
        status = 'not_matched'
      } else if (anyNotEval) {
        ruleMatched = false
        status = 'not_evaluated'
      } else {
        ruleMatched = true
        status = 'matched'
      }
    } else {
      // OR：任一已评估条件为 true → 命中；否则若存在未评估 → not_evaluated
      const anyTrue = condResults.some((c) => c.evaluated && c.matched)
      if (anyTrue) {
        ruleMatched = true
        status = 'matched'
      } else if (anyNotEval) {
        ruleMatched = false
        status = 'not_evaluated'
      } else {
        ruleMatched = false
        status = 'not_matched'
      }
    }

    const actions = rule.actions && typeof rule.actions === 'object' ? rule.actions : {}
    const ruleTags = Array.isArray(actions.tags) ? actions.tags.map((t) => String(t)) : []
    const addedForRule = []
    if (ruleMatched) {
      for (const tag of ruleTags) {
        if (tag && !seenTag.has(tag)) {
          seenTag.add(tag)
          addedTags.push(tag)
          addedForRule.push(tag)
        }
      }
      if (actions.markFavorite) markFavorite = true
      if (rule.stopOnMatch) stoppedBy = rule.id
    }

    decisions.push({
      ruleId: rule.id,
      ruleName: rule.name || rule.id,
      ruleRevision: Number(rule.revision ?? 1),
      sourceRevision: Number(revision),
      status,
      matched: ruleMatched,
      conditions: condResults,
      addedTags: addedForRule,
      markFavorite: ruleMatched && Boolean(actions.markFavorite),
    })
  }

  return {
    docId: doc?.id ?? null,
    sourceRevision: Number(revision),
    contentReady: Boolean(contentReady),
    addedTags,
    markFavorite,
    stoppedBy,
    decisions,
  }
}

export function ensureTagRulesSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tag_rule (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      sort INTEGER NOT NULL DEFAULT 0,
      match_all INTEGER NOT NULL DEFAULT 1,
      stop_on_match INTEGER NOT NULL DEFAULT 0,
      actions TEXT NOT NULL DEFAULT '{}',
      revision INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS tag_rule_condition (
      id TEXT PRIMARY KEY,
      rule_id TEXT NOT NULL REFERENCES tag_rule(id) ON DELETE CASCADE,
      field TEXT NOT NULL CHECK(field IN('filename','metadata','content')),
      comparison TEXT NOT NULL CHECK(comparison IN('contains','equals','not_contains','not_equals')),
      value TEXT NOT NULL,
      meta_key TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS document_tag_binding (
      doc_id TEXT NOT NULL,
      tag TEXT NOT NULL,
      source TEXT NOT NULL CHECK(source IN('manual','auto_rule')),
      rule_id TEXT NOT NULL DEFAULT '',
      rule_revision INTEGER NOT NULL DEFAULT 0,
      source_revision INTEGER NOT NULL DEFAULT 0,
      basis_json TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      PRIMARY KEY (doc_id, tag)
    );
  `)
}

export function createTagRulesService({ db, authorize, getDocument }) {
  ensureTagRulesSchema(db)
  const checkPerm = (action) => {
    if (typeof authorize === 'function' && !authorize(action)) {
      throw ruleError('no_permission', `缺少自动打标规则操作权限: ${action}`, 403)
    }
  }

  const loadRules = () => {
    const rules = db.prepare('SELECT * FROM tag_rule ORDER BY sort ASC, id ASC').all()
    return rules.map((r) => ({
      id: r.id,
      name: r.name,
      enabled: Boolean(r.enabled),
      sort: Number(r.sort),
      matchAll: Boolean(r.match_all),
      stopOnMatch: Boolean(r.stop_on_match),
      actions: JSON.parse(r.actions || '{}'),
      revision: Number(r.revision || 1),
      conditions: db.prepare('SELECT * FROM tag_rule_condition WHERE rule_id = ? ORDER BY id').all(r.id).map((c) => ({
        id: c.id,
        field: c.field,
        comparison: c.comparison,
        value: c.value,
        metaKey: c.meta_key || '',
      })),
    }))
  }

  function listRules() {
    checkPerm('view')
    return { rules: loadRules() }
  }

  function upsertRule({ id, name, enabled = true, sort = 0, matchAll = true, stopOnMatch = false, actions = {}, conditions = [] }) {
    checkPerm('edit')
    const cleanName = String(name ?? '').trim()
    if (!cleanName) throw ruleError('rule_name_required', '规则名称不能为空')
    if (!Array.isArray(conditions)) throw ruleError('rule_conditions_invalid', 'conditions 必须是数组')
    for (const c of conditions) {
      if (!VALID_FIELDS.has(c.field)) throw ruleError('invalid_field', `非法字段: ${c.field}`)
      if (!VALID_COMPARISONS.has(c.comparison)) throw ruleError('invalid_comparison', `非法比较符: ${c.comparison}`)
    }
    const cleanTags = Array.isArray(actions?.tags) ? actions.tags.map((t) => String(t)) : []
    const storedActions = { tags: cleanTags, markFavorite: Boolean(actions?.markFavorite) }
    const now = Date.now()
    const ruleId = id ? String(id) : `rule_${randomUUID().slice(0, 12)}`
    const prior = db.prepare('SELECT revision FROM tag_rule WHERE id = ?').get(ruleId)

    db.exec('BEGIN IMMEDIATE')
    try {
      if (prior) {
        db.prepare(`
          UPDATE tag_rule SET name = ?, enabled = ?, sort = ?, match_all = ?, stop_on_match = ?, actions = ?, revision = revision + 1, updated_at = ?
          WHERE id = ?
        `).run(cleanName, enabled ? 1 : 0, Number(sort || 0), matchAll ? 1 : 0, stopOnMatch ? 1 : 0, JSON.stringify(storedActions), now, ruleId)
        db.prepare('DELETE FROM tag_rule_condition WHERE rule_id = ?').run(ruleId)
      } else {
        db.prepare(`
          INSERT INTO tag_rule (id, name, enabled, sort, match_all, stop_on_match, actions, revision, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        `).run(ruleId, cleanName, enabled ? 1 : 0, Number(sort || 0), matchAll ? 1 : 0, stopOnMatch ? 1 : 0, JSON.stringify(storedActions), now, now)
      }
      const ins = db.prepare('INSERT INTO tag_rule_condition (id, rule_id, field, comparison, value, meta_key) VALUES (?, ?, ?, ?, ?, ?)')
      for (const c of conditions) {
        ins.run(`rc_${randomUUID().slice(0, 10)}`, ruleId, c.field, c.comparison, String(c.value ?? ''), String(c.metaKey ?? ''))
      }
      db.exec('COMMIT')
    } catch (err) {
      if (db.isTransaction) db.exec('ROLLBACK')
      throw err
    }
    return { rule: loadRules().find((r) => r.id === ruleId) }
  }

  function addManualTag(docId, tag) {
    checkPerm('edit')
    const val = String(tag ?? '')
    if (!val) throw ruleError('tag_empty', '标签值不能为空')
    // 结构化存储：含逗号标签值（如「甲,乙」）恒为单一标签值，不拆。
    db.prepare(`
      INSERT INTO document_tag_binding (doc_id, tag, source, rule_id, rule_revision, source_revision, basis_json, created_at)
      VALUES (?, ?, 'manual', '', 0, 0, '{}', ?)
      ON CONFLICT(doc_id, tag) DO UPDATE SET source = 'manual', rule_id = '', rule_revision = 0
    `).run(String(docId), val, Date.now())
    return { tags: getDocTags(docId) }
  }

  function getDocTags(docId) {
    return db.prepare('SELECT * FROM document_tag_binding WHERE doc_id = ? ORDER BY created_at ASC, tag ASC')
      .all(String(docId))
      .map((r) => ({
        docId: r.doc_id,
        tag: r.tag,
        source: r.source,
        ruleId: r.rule_id,
        ruleRevision: Number(r.rule_revision),
        sourceRevision: Number(r.source_revision),
        basis: JSON.parse(r.basis_json || '{}'),
        createdAt: Number(r.created_at),
      }))
  }

  function preview(docsList = []) {
    checkPerm('view')
    const rules = loadRules()
    return {
      items: docsList.map((entry) => {
        const doc = entry.doc || entry
        return evaluateTagRules(rules, doc, {
          revision: entry.revision ?? doc.revision ?? 1,
          contentReady: entry.contentReady ?? Boolean(doc.contentReady),
        })
      }),
    }
  }

  /** 应用自动打标规则到文书（幂等；不推翻人工标签；记录规则版本与依据）。 */
  function applyToDoc(doc, { revision = 1, contentReady = false } = {}) {
    checkPerm('edit')
    const rules = loadRules()
    const evalRes = evaluateTagRules(rules, doc, { revision, contentReady })
    const now = Date.now()
    const existing = new Map(getDocTags(doc.id).map((t) => [t.tag, t]))
    const newlyAdded = []

    db.exec('BEGIN IMMEDIATE')
    try {
      for (const dec of evalRes.decisions) {
        if (!dec.matched) continue
        for (const tag of dec.addedTags) {
          const prev = existing.get(tag)
          // 人工标签永不被自动规则推翻；已存在同规则标签幂等跳过。
          if (prev && prev.source === 'manual') continue
          if (prev) continue
          db.prepare(`
            INSERT INTO document_tag_binding (doc_id, tag, source, rule_id, rule_revision, source_revision, basis_json, created_at)
            VALUES (?, ?, 'auto_rule', ?, ?, ?, ?, ?)
          `).run(String(doc.id), tag, dec.ruleId, dec.ruleRevision, dec.sourceRevision, JSON.stringify({ conditions: dec.conditions }), now)
          existing.set(tag, { source: 'auto_rule', tag })
          newlyAdded.push({ tag, ruleId: dec.ruleId, ruleRevision: dec.ruleRevision, sourceRevision: dec.sourceRevision })
        }
      }
      db.exec('COMMIT')
    } catch (err) {
      if (db.isTransaction) db.exec('ROLLBACK')
      throw err
    }

    return { ...evalRes, newlyAdded, tags: getDocTags(doc.id) }
  }

  return {
    listRules,
    upsertRule,
    addManualTag,
    getDocTags,
    preview,
    applyToDoc,
    evaluateTagRules,
  }
}
