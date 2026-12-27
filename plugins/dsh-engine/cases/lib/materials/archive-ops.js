import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join, basename } from 'node:path'
import { NamedApiError, parseJsonSafe } from '../shared.js'

export const MATRIX_STATES = new Set(['空', '候选', '模板待生成', '已生成', '律师核对'])
export const DEFAULT_DOMAIN = 'retainer'
const DEFAULT_KEYWORDS = ['监督卡', '服务质量', '办案质量', '服务质量监督卡', '办案服务质量监督卡']

export const archiveBad = (message, status = 400, code = 'archive_invalid_request', extra = undefined) =>
  new NamedApiError(code, message, status, extra)

const ARCHIVE_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS archive_checklist_rules (
    id TEXT PRIMARY KEY, domain TEXT NOT NULL, source_version TEXT NOT NULL,
    required_json TEXT NOT NULL, confirmed_by TEXT, confirmed_at INTEGER,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS archive_rule_history (
    id TEXT PRIMARY KEY, rule_id TEXT NOT NULL, domain TEXT NOT NULL,
    source_version TEXT NOT NULL, required_json TEXT NOT NULL, confirmed_by TEXT, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS archive_learned_rules (
    id TEXT PRIMARY KEY, domain TEXT NOT NULL, source_version TEXT NOT NULL,
    keyword TEXT NOT NULL, item_key TEXT NOT NULL, ambiguous_json TEXT NOT NULL DEFAULT '[]',
    confirmed_by TEXT, hit_count INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(domain, keyword)
  );
  CREATE TABLE IF NOT EXISTS archive_missing_matrix (
    id TEXT PRIMARY KEY, owner_type TEXT NOT NULL, owner_id TEXT NOT NULL,
    required_key TEXT NOT NULL, state TEXT NOT NULL, state_reason TEXT,
    derived_id TEXT, created_at INTEGER NOT NULL, UNIQUE(owner_type, owner_id, required_key)
  );
  CREATE TABLE IF NOT EXISTS archive_supervision_candidates (
    id TEXT PRIMARY KEY, evidence_id TEXT NOT NULL, page_no INTEGER NOT NULL,
    keyword TEXT NOT NULL, excerpt TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'candidate',
    confirmed_by TEXT, confirmed_at INTEGER, UNIQUE(evidence_id, page_no)
  );
  CREATE TABLE IF NOT EXISTS archive_derivatives (
    id TEXT PRIMARY KEY, source_evidence_id TEXT NOT NULL, source_revision INTEGER NOT NULL,
    kind TEXT NOT NULL, page_map_json TEXT NOT NULL, file_name TEXT NOT NULL,
    owner_type TEXT NOT NULL DEFAULT '', owner_id TEXT NOT NULL DEFAULT '',
    file_path TEXT NOT NULL DEFAULT '', sha256 TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS archive_staging (
    id TEXT PRIMARY KEY, owner_type TEXT NOT NULL, owner_id TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'draft', results_json TEXT NOT NULL DEFAULT '[]',
    previous_results_json TEXT NOT NULL DEFAULT '[]', published_at INTEGER, UNIQUE(owner_type, owner_id)
  );
`

export const ensureArchiveSchema = (db) => db.exec(ARCHIVE_SCHEMA_SQL)

const sha256File = (filePath) => {
  try { return createHash('sha256').update(readFileSync(filePath)).digest('hex') } catch { return '' }
}

function normalizeRequiredItems(required) {
  if (!Array.isArray(required) || required.length === 0) throw archiveBad('required 须为非空数组')
  return required.map((item, idx) => {
    if (typeof item === 'string') {
      const key = item.trim()
      if (!key) throw archiveBad(`required[${idx}] 不能为空`)
      return { key, label: key, basis: key, templateConfigured: false, keywords: [] }
    }
    if (!item || typeof item !== 'object') throw archiveBad(`required[${idx}] 须为字符串或对象`)
    const key = String(item.key ?? item.required_key ?? '').trim()
    if (!key) throw archiveBad(`required[${idx}].key 不能为空`)
    return {
      key, label: String(item.label ?? key), basis: String(item.basis ?? item.label ?? key),
      templateConfigured: Boolean(item.templateConfigured),
      keywords: Array.isArray(item.keywords) ? item.keywords.map((k) => String(k)) : [],
    }
  })
}

export function saveChecklistRule(db, input = {}) {
  const domain = String(input.domain || DEFAULT_DOMAIN).trim()
  const sourceVersion = String(input.sourceVersion || input.source_version || 'v1').trim()
  if (!domain || !sourceVersion) throw archiveBad('domain 与 sourceVersion 不能为空')
  const normalized = normalizeRequiredItems(input.required)
  const now = Date.now()
  const confirmedBy = input.confirmedBy ? String(input.confirmedBy).trim() : null
  const confirmedAt = confirmedBy ? now : null
  const requiredJson = JSON.stringify(normalized)
  const existing = db.prepare('SELECT * FROM archive_checklist_rules WHERE domain=? ORDER BY updated_at DESC, rowid DESC LIMIT 1').get(domain)
  const id = input.id ? String(input.id).trim() : (existing?.id ?? `arule_${randomUUID()}`)
  const insertHist = db.prepare('INSERT INTO archive_rule_history (id, rule_id, domain, source_version, required_json, confirmed_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
  if (existing) {
    insertHist.run(`arhist_${randomUUID()}`, existing.id, existing.domain, existing.source_version, existing.required_json, existing.confirmed_by, now)
    db.prepare('UPDATE archive_checklist_rules SET source_version=?, required_json=?, confirmed_by=?, confirmed_at=?, updated_at=? WHERE id=?')
      .run(sourceVersion, requiredJson, confirmedBy, confirmedAt, now, existing.id)
  } else {
    db.prepare('INSERT INTO archive_checklist_rules (id, domain, source_version, required_json, confirmed_by, confirmed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, domain, sourceVersion, requiredJson, confirmedBy, confirmedAt, now, now)
  }
  insertHist.run(`arhist_${randomUUID()}`, id, domain, sourceVersion, requiredJson, confirmedBy, now)
  return { id, domain, sourceVersion, required: normalized, confirmedBy, confirmedAt, updatedAt: now }
}

export function getChecklistMatrix(db, ownerType, ownerId, options = {}) {
  const oType = String(ownerType || 'contract').trim(), oId = String(ownerId || '').trim()
  const domain = String(options.domain || DEFAULT_DOMAIN).trim(), compact = Boolean(options.compact)
  if (!oId) throw archiveBad('缺少 ownerId')
  const ruleRow = db.prepare('SELECT * FROM archive_checklist_rules WHERE domain=? ORDER BY updated_at DESC, rowid DESC LIMIT 1').get(domain)
  const required = ruleRow ? parseJsonSafe(ruleRow.required_json, []) : []
  const savedRows = new Map(db.prepare('SELECT * FROM archive_missing_matrix WHERE owner_type=? AND owner_id=?').all(oType, oId).map((r) => [r.required_key, r]))
  const rows = required.map((item) => {
    const saved = savedRows.get(item.key)
    const state = saved?.state && MATRIX_STATES.has(saved.state) ? saved.state : (item.templateConfigured ? '模板待生成' : '空')
    return {
      required_key: item.key, label: item.label ?? item.key, basis: item.basis ?? item.label ?? item.key,
      templateConfigured: Boolean(item.templateConfigured), state, state_reason: saved?.state_reason ?? null, derived_id: saved?.derived_id ?? null,
    }
  })
  const counts = { 空: 0, 候选: 0, 模板待生成: 0, 已生成: 0, 律师核对: 0 }
  for (const row of rows) counts[row.state] = (counts[row.state] ?? 0) + 1
  const templateMissing = rows.length === 0 || rows.every((r) => !r.templateConfigured)
  const missingCount = rows.filter((r) => r.state !== '律师核对').length
  return {
    ownerType: oType, ownerId: oId, domain, sourceVersion: ruleRow?.source_version ?? null, compact,
    total: rows.length, denominator: rows.length, missingCount, templateMissing,
    ready: rows.length > 0 && !templateMissing && missingCount === 0, counts,
    rows: compact ? rows.map((r) => ({ required_key: r.required_key, state: r.state, state_reason: r.state_reason, derived_id: r.derived_id, basis: r.basis })) : rows,
  }
}

function upsertLearnedKeyword(db, { domain, sourceVersion, keyword, distinctKeys, lastConfirmer, now }) {
  const existing = db.prepare('SELECT * FROM archive_learned_rules WHERE domain=? AND keyword=?').get(domain, keyword)
  const isAmbiguous = distinctKeys.length > 1
  const ambJson = isAmbiguous ? JSON.stringify(distinctKeys) : '[]'
  if (existing) {
    if (!isAmbiguous) {
      db.prepare('INSERT INTO archive_rule_history (id, rule_id, domain, source_version, required_json, confirmed_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(`arhist_${randomUUID()}`, existing.id, domain, existing.source_version,
          JSON.stringify({ keyword, itemKey: existing.item_key, ambiguous: parseJsonSafe(existing.ambiguous_json, []) }), existing.confirmed_by, now)
    }
    const sql = isAmbiguous
      ? 'UPDATE archive_learned_rules SET source_version=?, ambiguous_json=?, confirmed_by=?, hit_count=hit_count+1, updated_at=? WHERE id=?'
      : "UPDATE archive_learned_rules SET source_version=?, item_key=?, ambiguous_json='[]', confirmed_by=?, hit_count=hit_count+1, updated_at=? WHERE id=?"
    const params = isAmbiguous ? [sourceVersion, ambJson, lastConfirmer, now, existing.id] : [sourceVersion, distinctKeys[0], lastConfirmer, now, existing.id]
    db.prepare(sql).run(...params)
    return 'updated'
  }
  db.prepare('INSERT INTO archive_learned_rules (id, domain, source_version, keyword, item_key, ambiguous_json, confirmed_by, hit_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)')
    .run(`alearn_${randomUUID()}`, domain, sourceVersion, keyword, distinctKeys[0], ambJson, lastConfirmer, now, now)
  return 'learned'
}

export function learnFromConfirmed(db, input = {}) {
  const domain = String(input.domain || DEFAULT_DOMAIN).trim()
  const sourceVersion = String(input.sourceVersion || input.source_version || 'learned-v1').trim()
  const samples = Array.isArray(input.samples) ? input.samples : []
  const now = Date.now(), byKeyword = new Map()
  let skippedUnconfirmed = 0
  for (const s of samples) {
    if (!s || typeof s !== 'object') continue
    const confirmedBy = String(s.confirmedBy ?? s.confirmed_by ?? '').trim()
    if (!confirmedBy) { skippedUnconfirmed += 1; continue }
    const keyword = String(s.keyword ?? '').trim(), itemKey = String(s.itemKey ?? s.required_key ?? '').trim()
    if (!keyword || !itemKey) continue
    const list = byKeyword.get(keyword) ?? []
    list.push({ itemKey, confirmedBy })
    byKeyword.set(keyword, list)
  }
  let learned = 0, updated = 0
  const ambiguous = []
  for (const [keyword, entries] of byKeyword.entries()) {
    const distinctKeys = [...new Set(entries.map((e) => e.itemKey))].sort()
    if (distinctKeys.length > 1) ambiguous.push({ domain, keyword, candidates: distinctKeys })
    const res = upsertLearnedKeyword(db, { domain, sourceVersion, keyword, distinctKeys, lastConfirmer: entries[entries.length - 1].confirmedBy, now })
    if (res === 'updated') updated += 1; else learned += 1
  }
  const allRules = db.prepare('SELECT domain, source_version, keyword, item_key, ambiguous_json, confirmed_by, hit_count FROM archive_learned_rules WHERE domain=? ORDER BY keyword')
    .all(domain).map((r) => ({
      domain: r.domain, sourceVersion: r.source_version, keyword: r.keyword, itemKey: r.item_key,
      ambiguous: parseJsonSafe(r.ambiguous_json, []), confirmedBy: r.confirmed_by, hitCount: r.hit_count,
    }))
  const exportedJson = JSON.stringify({ schema: 'juscite.archive-learned-rules/v1', domain, sourceVersion, autoUpload: false, rules: allRules }, null, 2)
  return { domain, sourceVersion, learned, updated, skippedUnconfirmed, ambiguous, rules: allRules, exportedJson, autoUpload: false }
}

export async function extractSupervisionCard(db, deps, input = {}) {
  const evidenceId = String(input.evidenceId || '').trim()
  if (!evidenceId) throw archiveBad('缺少 evidenceId')
  if (input.confirm === true || input.ignore === true) {
    const pageNo = Number(input.pageNo)
    if (!Number.isSafeInteger(pageNo) || pageNo < 1) throw archiveBad('pageNo 须为正整数')
    const row = db.prepare('SELECT * FROM archive_supervision_candidates WHERE evidence_id=? AND page_no=?').get(evidenceId, pageNo)
    if (!row) throw archiveBad('未找到对应监督卡候选页', 404, 'candidate_not_found')
    if (input.ignore === true) {
      db.prepare("UPDATE archive_supervision_candidates SET status='ignored' WHERE id=?").run(row.id)
      return { id: row.id, evidenceId, pageNo, status: 'ignored', confirmedBy: row.confirmed_by }
    }
    const confirmedBy = String(input.confirmedBy ?? '').trim()
    if (!confirmedBy) throw archiveBad('确认提取监督卡须提供 confirmedBy')
    const now = Date.now()
    db.prepare("UPDATE archive_supervision_candidates SET status='confirmed', confirmed_by=?, confirmed_at=? WHERE id=?").run(confirmedBy, now, row.id)
    if (typeof deps?.evidenceStore?.putText === 'function' && typeof input.text === 'string') await deps.evidenceStore.putText(evidenceId, input.text)
    return { id: row.id, evidenceId, pageNo, keyword: row.keyword, status: 'confirmed', confirmedBy, confirmedAt: now, originalPreserved: true }
  }
  const filePath = String(input.path || '').trim()
  if (!filePath || !existsSync(filePath)) throw archiveBad('缺少有效源 PDF 文件路径', 400, 'input_missing')
  if (typeof deps?.pdfWorker !== 'function') throw archiveBad('pdf_worker 未配置，监督卡扫描不可用', 503, 'pdf_worker_unavailable')
  const keywords = Array.isArray(input.keywords) && input.keywords.length > 0 ? input.keywords.map((k) => String(k).trim()).filter(Boolean) : DEFAULT_KEYWORDS
  const workerRes = await deps.pdfWorker('supervision_scan', { input: filePath, keywords: keywords.join(',') }, { signal: input.signal })
  if (!workerRes || workerRes.ok === false) throw archiveBad(workerRes?.error || '监督卡扫描失败', 422, workerRes?.code || 'supervision_scan_failed')
  const candidates = []
  for (const c of (Array.isArray(workerRes.candidates) ? workerRes.candidates : [])) {
    const pageNo = Number(c.page), keyword = String(c.keyword ?? ''), excerpt = String(c.excerpt ?? '')
    const existing = db.prepare('SELECT * FROM archive_supervision_candidates WHERE evidence_id=? AND page_no=?').get(evidenceId, pageNo)
    if (existing) {
      candidates.push({ id: existing.id, evidenceId, pageNo, keyword: existing.keyword, excerpt: existing.excerpt || excerpt, status: existing.status, confirmedBy: existing.confirmed_by })
    } else {
      const id = `asup_${randomUUID()}`
      db.prepare('INSERT INTO archive_supervision_candidates (id, evidence_id, page_no, keyword, excerpt, status) VALUES (?, ?, ?, ?, ?, ?)').run(id, evidenceId, pageNo, keyword, excerpt, 'candidate')
      candidates.push({ id, evidenceId, pageNo, keyword, excerpt, status: 'candidate', confirmedBy: null })
    }
  }
  return { evidenceId, pageCount: workerRes.page_count ?? 0, candidates, originalPreserved: true }
}

export async function buildA4Derivative(db, deps, input = {}) {
  const kind = input.kind === 'combine' ? 'combined' : String(input.kind || '')
  if (kind !== 'a4_scale' && kind !== 'combined') throw archiveBad('kind 仅支持 a4_scale 或 combined')
  if (typeof deps?.pdfWorker !== 'function') throw archiveBad('pdf_worker 未配置', 503, 'pdf_worker_unavailable')
  const ownerType = String(input.ownerType || 'contract'), ownerId = String(input.ownerId || '')
  const sourceEvidenceId = String(input.sourceEvidenceId || input.evidenceId || '').trim()
  const sourceRevision = Number.isSafeInteger(input.sourceRevision) ? input.sourceRevision : 1
  if (!sourceEvidenceId) throw archiveBad('缺少 sourceEvidenceId')
  const outDir = String(input.outputDir || deps.outputDir || '').trim()
  if (!outDir) throw archiveBad('缺少 outputDir')
  mkdirSync(outDir, { recursive: true })
  const id = `aderiv_${randomUUID()}`, fileName = input.fileName ? basename(String(input.fileName)) : `${kind}-${id}.pdf`
  const outPath = join(outDir, fileName), mapOut = join(outDir, `${fileName}.map.json`)
  let workerRes
  if (kind === 'a4_scale') {
    const srcPath = String(input.path || '').trim()
    if (!srcPath || !existsSync(srcPath)) throw archiveBad('缺少有效源 PDF 文件路径', 400, 'input_missing')
    workerRes = await deps.pdfWorker('a4_scale', { input: srcPath, output: outPath, pageMap: mapOut }, { signal: input.signal })
  } else {
    const files = Array.isArray(input.files) ? input.files.map((f) => String(f).trim()).filter(Boolean) : []
    if (files.length === 0) throw archiveBad('合订 files 不能为空')
    workerRes = await deps.pdfWorker('combine', { files, output: outPath, mapOut }, { signal: input.signal })
  }
  if (!workerRes || workerRes.ok === false) throw archiveBad(workerRes?.error || '衍生件生成失败', 422, workerRes?.code || 'derivative_failed')
  const sha = sha256File(outPath), now = Date.now()
  db.prepare('INSERT INTO archive_derivatives (id, source_evidence_id, source_revision, kind, page_map_json, file_name, owner_type, owner_id, file_path, sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, sourceEvidenceId, sourceRevision, kind, JSON.stringify(workerRes.page_map ?? []), fileName, ownerType, ownerId, outPath, sha, now)
  return {
    id, ownerType, ownerId, sourceEvidenceId, sourceRevision, kind, fileName, filePath: outPath, sha256: sha,
    pageMap: workerRes.page_map ?? [], pageCount: workerRes.page_count ?? 0, scaledPages: workerRes.scaled_pages ?? 0,
    createdAt: now, originalPreserved: true,
  }
}

export function publishArchiveStaging(db, ownerType, ownerId, input = {}) {
  const oType = String(ownerType || 'contract').trim(), oId = String(ownerId || '').trim()
  if (!oId) throw archiveBad('缺少 ownerId')
  const artifacts = Array.isArray(input.artifacts) ? input.artifacts : null
  const existing = db.prepare('SELECT * FROM archive_staging WHERE owner_type=? AND owner_id=?').get(oType, oId)
  const prevPublished = existing && existing.state === 'published' ? existing.results_json : (existing?.previous_results_json ?? '[]')
  const list = artifacts ?? db.prepare('SELECT id, file_name, file_path, sha256 FROM archive_derivatives WHERE owner_type=? AND owner_id=? ORDER BY created_at')
    .all(oType, oId).map((r) => ({ id: r.id, fileName: r.file_name, filePath: r.file_path, sha256: r.sha256 }))
  const results = list.map((art) => {
    if (art.simulateFailure === true || art.failed === true) return { id: art.id ?? '', fileName: art.fileName ?? '', status: 'failure', error: art.error || 'simulated_publish_failure' }
    if (art.filePath && !existsSync(art.filePath)) return { id: art.id ?? '', fileName: art.fileName ?? '', status: 'failure', error: 'artifact_file_missing' }
    return { id: art.id ?? '', fileName: art.fileName ?? '', status: 'success', filePath: art.filePath ?? '', sha256: art.sha256 ?? '' }
  })
  const state = results.length === 0 ? 'draft' : (results.some((r) => r.status === 'failure') ? 'partial' : 'published')
  const now = Date.now(), resultsJson = JSON.stringify(results)
  const id = existing ? existing.id : `astg_${randomUUID()}`
  if (existing) db.prepare('UPDATE archive_staging SET state=?, results_json=?, previous_results_json=?, published_at=? WHERE id=?').run(state, resultsJson, prevPublished, now, existing.id)
  else db.prepare('INSERT INTO archive_staging (id, owner_type, owner_id, state, results_json, previous_results_json, published_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, oType, oId, state, resultsJson, prevPublished, now)
  return { id, ownerType: oType, ownerId: oId, state, results, previousResults: parseJsonSafe(prevPublished, []), publishedAt: now }
}
