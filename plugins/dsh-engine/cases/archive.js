/**
 * 合同归档材料全流程（P12-W09；A0086）。
 *
 * 蓝本来源：element-templatesHybridSystem @ 20261206 克隆（MIT）
 *   backend/apps/contracts/services/archive/
 *     - checklist/service.py（缺件矩阵与可编辑规则）
 *     - learning_service.py（仅从律师已确认标签学习关键词规则，导出 JSON 不 eval）
 *     - supervision_card_extractor.py（关键词仅标候选页，人工确认提取，不删改原件）
 *     - generation/pdf_utils.py & generation/products.py（A4 等比缩放/合订衍生件与 staging 发布）
 *
 * 业务边界（A0086 公开纠正）：
 *   - 本模块仅管律师委托／收费合同（retainer）归档子流程，与 A0022 企业交易义务台账分开。
 *   - PDF 页级操作统一通过 deps.pdfWorker 子进程调用 pdf_worker.py，本模块不引入 PDF 解析库。
 *   - 学习规则仅存 JSON 文本（含引号/姓名等均原样转义，不执行代码、不自动上传共享）。
 *   - 缺件可由律师带理由显式归档（state_reason 必填），绝不自动将案件状态改为 closed。
 */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join, basename } from 'node:path'
import { NamedApiError } from './index.js'

const MATRIX_STATES = new Set(['空', '候选', '模板待生成', '已生成', '律师核对'])
const DEFAULT_DOMAIN = 'retainer'
const DEFAULT_KEYWORDS = ['监督卡', '服务质量', '办案质量', '服务质量监督卡', '办案服务质量监督卡']

const bad = (message, status = 400, code = 'archive_invalid_request', extra = undefined) =>
  new NamedApiError(code, message, status, extra)

function ensureArchiveSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS archive_checklist_rules (
      id TEXT PRIMARY KEY,
      domain TEXT NOT NULL,
      source_version TEXT NOT NULL,
      required_json TEXT NOT NULL,
      confirmed_by TEXT,
      confirmed_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS archive_rule_history (
      id TEXT PRIMARY KEY,
      rule_id TEXT NOT NULL,
      domain TEXT NOT NULL,
      source_version TEXT NOT NULL,
      required_json TEXT NOT NULL,
      confirmed_by TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS archive_learned_rules (
      id TEXT PRIMARY KEY,
      domain TEXT NOT NULL,
      source_version TEXT NOT NULL,
      keyword TEXT NOT NULL,
      item_key TEXT NOT NULL,
      ambiguous_json TEXT NOT NULL DEFAULT '[]',
      confirmed_by TEXT,
      hit_count INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(domain, keyword)
    );
    CREATE TABLE IF NOT EXISTS archive_missing_matrix (
      id TEXT PRIMARY KEY,
      owner_type TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      required_key TEXT NOT NULL,
      state TEXT NOT NULL,
      state_reason TEXT,
      derived_id TEXT,
      created_at INTEGER NOT NULL,
      UNIQUE(owner_type, owner_id, required_key)
    );
    CREATE TABLE IF NOT EXISTS archive_supervision_candidates (
      id TEXT PRIMARY KEY,
      evidence_id TEXT NOT NULL,
      page_no INTEGER NOT NULL,
      keyword TEXT NOT NULL,
      excerpt TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'candidate',
      confirmed_by TEXT,
      confirmed_at INTEGER,
      UNIQUE(evidence_id, page_no)
    );
    CREATE TABLE IF NOT EXISTS archive_derivatives (
      id TEXT PRIMARY KEY,
      source_evidence_id TEXT NOT NULL,
      source_revision INTEGER NOT NULL,
      kind TEXT NOT NULL,
      page_map_json TEXT NOT NULL,
      file_name TEXT NOT NULL,
      owner_type TEXT NOT NULL DEFAULT '',
      owner_id TEXT NOT NULL DEFAULT '',
      file_path TEXT NOT NULL DEFAULT '',
      sha256 TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS archive_staging (
      id TEXT PRIMARY KEY,
      owner_type TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'draft',
      results_json TEXT NOT NULL DEFAULT '[]',
      previous_results_json TEXT NOT NULL DEFAULT '[]',
      published_at INTEGER,
      UNIQUE(owner_type, owner_id)
    );
  `)
}

const parseJson = (raw, fallback) => {
  try { return JSON.parse(raw) } catch { return fallback }
}

const sha256File = (filePath) => {
  try {
    return createHash('sha256').update(readFileSync(filePath)).digest('hex')
  } catch {
    return ''
  }
}

/**
 * 保存归档清单规则（含历史快照，支持引号/姓名等任意字符串安全 JSON 落盘）。
 */
export function saveChecklistRule(db, input = {}) {
  const domain = String(input.domain || DEFAULT_DOMAIN).trim()
  const sourceVersion = String(input.sourceVersion || input.source_version || 'v1').trim()
  if (!domain || !sourceVersion) throw bad('domain 与 sourceVersion 不能为空')
  const required = input.required
  if (!Array.isArray(required) || required.length === 0) {
    throw bad('required 须为非空数组')
  }
  const normalized = required.map((item, idx) => {
    if (typeof item === 'string') {
      const key = item.trim()
      if (!key) throw bad(`required[${idx}] 不能为空`)
      return { key, label: key, basis: key, templateConfigured: false, keywords: [] }
    }
    if (!item || typeof item !== 'object') throw bad(`required[${idx}] 须为字符串或对象`)
    const key = String(item.key ?? item.required_key ?? '').trim()
    if (!key) throw bad(`required[${idx}].key 不能为空`)
    return {
      key,
      label: String(item.label ?? key),
      basis: String(item.basis ?? item.label ?? key),
      templateConfigured: Boolean(item.templateConfigured),
      keywords: Array.isArray(item.keywords) ? item.keywords.map((k) => String(k)) : [],
    }
  })
  const now = Date.now()
  const confirmedBy = input.confirmedBy ? String(input.confirmedBy).trim() : null
  const confirmedAt = confirmedBy ? now : null
  const requiredJson = JSON.stringify(normalized)
  const existing = db.prepare('SELECT * FROM archive_checklist_rules WHERE domain=? ORDER BY updated_at DESC, rowid DESC LIMIT 1').get(domain)
  const id = input.id ? String(input.id).trim() : (existing?.id ?? `arule_${randomUUID()}`)
  if (existing) {
    db.prepare(`
      INSERT INTO archive_rule_history (id, rule_id, domain, source_version, required_json, confirmed_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(`arhist_${randomUUID()}`, existing.id, existing.domain, existing.source_version, existing.required_json, existing.confirmed_by, now)
    db.prepare(`
      UPDATE archive_checklist_rules
      SET source_version=?, required_json=?, confirmed_by=?, confirmed_at=?, updated_at=?
      WHERE id=?
    `).run(sourceVersion, requiredJson, confirmedBy, confirmedAt, now, existing.id)
  } else {
    db.prepare(`
      INSERT INTO archive_checklist_rules (id, domain, source_version, required_json, confirmed_by, confirmed_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, domain, sourceVersion, requiredJson, confirmedBy, confirmedAt, now, now)
  }
  db.prepare(`
    INSERT INTO archive_rule_history (id, rule_id, domain, source_version, required_json, confirmed_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(`arhist_${randomUUID()}`, id, domain, sourceVersion, requiredJson, confirmedBy, now)
  return {
    id,
    domain,
    sourceVersion,
    required: normalized,
    confirmedBy,
    confirmedAt,
    updatedAt: now,
  }
}

/**
 * 读取指定归档对象的完整缺件矩阵。
 * 无论模板是否配置或 compact 是否开启，均返回完整分母行数；空模板绝不出全绿。
 */
export function getChecklistMatrix(db, ownerType, ownerId, options = {}) {
  const oType = String(ownerType || 'contract').trim()
  const oId = String(ownerId || '').trim()
  const domain = String(options.domain || DEFAULT_DOMAIN).trim()
  const compact = Boolean(options.compact)
  if (!oId) throw bad('缺少 ownerId')

  const ruleRow = db.prepare(
    'SELECT * FROM archive_checklist_rules WHERE domain=? ORDER BY updated_at DESC, rowid DESC LIMIT 1'
  ).get(domain)
  const required = ruleRow ? parseJson(ruleRow.required_json, []) : []
  const savedRows = new Map(
    db.prepare('SELECT * FROM archive_missing_matrix WHERE owner_type=? AND owner_id=?').all(oType, oId)
      .map((r) => [r.required_key, r])
  )
  const rows = required.map((item) => {
    const saved = savedRows.get(item.key)
    const defaultState = item.templateConfigured ? '模板待生成' : '空'
    const state = saved?.state && MATRIX_STATES.has(saved.state) ? saved.state : defaultState
    return {
      required_key: item.key,
      label: item.label ?? item.key,
      basis: item.basis ?? item.label ?? item.key,
      templateConfigured: Boolean(item.templateConfigured),
      state,
      state_reason: saved?.state_reason ?? null,
      derived_id: saved?.derived_id ?? null,
    }
  })
  const counts = { 空: 0, 候选: 0, 模板待生成: 0, 已生成: 0, 律师核对: 0 }
  for (const row of rows) counts[row.state] = (counts[row.state] ?? 0) + 1
  const templateMissing = rows.length === 0 || rows.every((r) => !r.templateConfigured)
  const missingCount = rows.filter((r) => r.state !== '律师核对').length
  const ready = rows.length > 0 && !templateMissing && missingCount === 0
  return {
    ownerType: oType,
    ownerId: oId,
    domain,
    sourceVersion: ruleRow?.source_version ?? null,
    compact,
    total: rows.length,
    denominator: rows.length,
    missingCount,
    templateMissing,
    ready,
    counts,
    // compact 仅精简附带字段展示，绝不减少分母行数
    rows: compact
      ? rows.map((r) => ({ required_key: r.required_key, state: r.state, state_reason: r.state_reason, derived_id: r.derived_id, basis: r.basis }))
      : rows,
  }
}

/**
 * 纠正学习（ArchiveLearningService 口径）：
 *   - 仅从 confirmed_by 非空的律师已确认标签样本学习；
 *   - 同一 (domain, keyword) 对应多个不同 item_key 时，不取首条，而并列存入 ambiguous 数组；
 *   - 规则严格以纯 JSON 文本落盘和导出，不 eval、不自动上传共享。
 */
export function learnFromConfirmed(db, input = {}) {
  const domain = String(input.domain || DEFAULT_DOMAIN).trim()
  const sourceVersion = String(input.sourceVersion || input.source_version || 'learned-v1').trim()
  const samples = Array.isArray(input.samples) ? input.samples : []
  const now = Date.now()
  const byKeyword = new Map()
  let skippedUnconfirmed = 0

  for (const s of samples) {
    if (!s || typeof s !== 'object') continue
    const confirmedBy = String(s.confirmedBy ?? s.confirmed_by ?? '').trim()
    if (!confirmedBy) { skippedUnconfirmed += 1; continue }
    const keyword = String(s.keyword ?? '').trim()
    const itemKey = String(s.itemKey ?? s.required_key ?? '').trim()
    if (!keyword || !itemKey) continue
    const list = byKeyword.get(keyword) ?? []
    list.push({ itemKey, confirmedBy })
    byKeyword.set(keyword, list)
  }

  let learned = 0
  let updated = 0
  const ambiguous = []
  for (const [keyword, entries] of byKeyword.entries()) {
    const distinctKeys = [...new Set(entries.map((e) => e.itemKey))].sort()
    const lastConfirmer = entries[entries.length - 1].confirmedBy
    if (distinctKeys.length > 1) {
      ambiguous.push({ domain, keyword, candidates: distinctKeys })
      const existing = db.prepare('SELECT * FROM archive_learned_rules WHERE domain=? AND keyword=?').get(domain, keyword)
      const ambJson = JSON.stringify(distinctKeys)
      if (existing) {
        db.prepare(`
          UPDATE archive_learned_rules
          SET source_version=?, ambiguous_json=?, confirmed_by=?, hit_count=hit_count+1, updated_at=?
          WHERE id=?
        `).run(sourceVersion, ambJson, lastConfirmer, now, existing.id)
        updated += 1
      } else {
        db.prepare(`
          INSERT INTO archive_learned_rules (id, domain, source_version, keyword, item_key, ambiguous_json, confirmed_by, hit_count, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        `).run(`alearn_${randomUUID()}`, domain, sourceVersion, keyword, distinctKeys[0], ambJson, lastConfirmer, now, now)
        learned += 1
      }
      continue
    }
    const itemKey = distinctKeys[0]
    const existing = db.prepare('SELECT * FROM archive_learned_rules WHERE domain=? AND keyword=?').get(domain, keyword)
    if (existing) {
      db.prepare(`
        INSERT INTO archive_rule_history (id, rule_id, domain, source_version, required_json, confirmed_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(`arhist_${randomUUID()}`, existing.id, domain, existing.source_version, JSON.stringify({ keyword, itemKey: existing.item_key, ambiguous: parseJson(existing.ambiguous_json, []) }), existing.confirmed_by, now)
      db.prepare(`
        UPDATE archive_learned_rules
        SET source_version=?, item_key=?, ambiguous_json='[]', confirmed_by=?, hit_count=hit_count+1, updated_at=?
        WHERE id=?
      `).run(sourceVersion, itemKey, lastConfirmer, now, existing.id)
      updated += 1
    } else {
      db.prepare(`
        INSERT INTO archive_learned_rules (id, domain, source_version, keyword, item_key, ambiguous_json, confirmed_by, hit_count, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, '[]', ?, 1, ?, ?)
      `).run(`alearn_${randomUUID()}`, domain, sourceVersion, keyword, itemKey, lastConfirmer, now, now)
      learned += 1
    }
  }

  const allRules = db.prepare('SELECT domain, source_version, keyword, item_key, ambiguous_json, confirmed_by, hit_count FROM archive_learned_rules WHERE domain=? ORDER BY keyword').all(domain)
    .map((r) => ({
      domain: r.domain,
      sourceVersion: r.source_version,
      keyword: r.keyword,
      itemKey: r.item_key,
      ambiguous: parseJson(r.ambiguous_json, []),
      confirmedBy: r.confirmed_by,
      hitCount: r.hit_count,
    }))
  // 严格纯 JSON 导出，绝不生成 executable 代码、绝不自动外发
  const exportedJson = JSON.stringify({ schema: 'juscite.archive-learned-rules/v1', domain, sourceVersion, autoUpload: false, rules: allRules }, null, 2)
  return { domain, sourceVersion, learned, updated, skippedUnconfirmed, ambiguous, rules: allRules, exportedJson, autoUpload: false }
}

/**
 * 监督卡候选扫描 / 人工确认提取（绝不改写或删除原 PDF 字节）。
 */
export async function extractSupervisionCard(db, deps, input = {}) {
  const evidenceId = String(input.evidenceId || '').trim()
  if (!evidenceId) throw bad('缺少 evidenceId')

  if (input.confirm === true || input.ignore === true) {
    const pageNo = Number(input.pageNo)
    if (!Number.isSafeInteger(pageNo) || pageNo < 1) throw bad('pageNo 须为正整数')
    const row = db.prepare('SELECT * FROM archive_supervision_candidates WHERE evidence_id=? AND page_no=?').get(evidenceId, pageNo)
    if (!row) throw bad('未找到对应监督卡候选页', 404, 'candidate_not_found')
    if (input.ignore === true) {
      db.prepare("UPDATE archive_supervision_candidates SET status='ignored' WHERE id=?").run(row.id)
      return { id: row.id, evidenceId, pageNo, status: 'ignored', confirmedBy: row.confirmed_by }
    }
    const confirmedBy = String(input.confirmedBy ?? '').trim()
    if (!confirmedBy) throw bad('确认提取监督卡须提供 confirmedBy')
    const now = Date.now()
    db.prepare("UPDATE archive_supervision_candidates SET status='confirmed', confirmed_by=?, confirmed_at=? WHERE id=?").run(confirmedBy, now, row.id)
    if (typeof deps?.evidenceStore?.putText === 'function' && typeof input.text === 'string') {
      await deps.evidenceStore.putText(evidenceId, input.text)
    }
    return { id: row.id, evidenceId, pageNo, keyword: row.keyword, status: 'confirmed', confirmedBy, confirmedAt: now, originalPreserved: true }
  }

  const filePath = String(input.path || '').trim()
  if (!filePath || !existsSync(filePath)) throw bad('缺少有效源 PDF 文件路径', 400, 'input_missing')
  if (typeof deps?.pdfWorker !== 'function') throw bad('pdf_worker 未配置，监督卡扫描不可用', 503, 'pdf_worker_unavailable')
  const keywords = Array.isArray(input.keywords) && input.keywords.length > 0
    ? input.keywords.map((k) => String(k).trim()).filter(Boolean)
    : DEFAULT_KEYWORDS
  const workerRes = await deps.pdfWorker('supervision_scan', { input: filePath, keywords: keywords.join(',') }, { signal: input.signal })
  if (!workerRes || workerRes.ok === false) {
    throw bad(workerRes?.error || '监督卡扫描失败', 422, workerRes?.code || 'supervision_scan_failed')
  }
  const candidates = []
  for (const c of (Array.isArray(workerRes.candidates) ? workerRes.candidates : [])) {
    const pageNo = Number(c.page)
    const keyword = String(c.keyword ?? '')
    const excerpt = String(c.excerpt ?? '')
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

/**
 * 构建 A4 等比缩放或合订 PDF 衍生件（绝不改写或删除源 PDF）。
 */
export async function buildA4Derivative(db, deps, input = {}) {
  const kind = input.kind === 'combine' ? 'combined' : String(input.kind || '')
  if (kind !== 'a4_scale' && kind !== 'combined') throw bad('kind 仅支持 a4_scale 或 combined')
  if (typeof deps?.pdfWorker !== 'function') throw bad('pdf_worker 未配置', 503, 'pdf_worker_unavailable')
  const ownerType = String(input.ownerType || 'contract')
  const ownerId = String(input.ownerId || '')
  const sourceEvidenceId = String(input.sourceEvidenceId || input.evidenceId || '').trim()
  const sourceRevision = Number.isSafeInteger(input.sourceRevision) ? input.sourceRevision : 1
  if (!sourceEvidenceId) throw bad('缺少 sourceEvidenceId')
  const outDir = String(input.outputDir || deps.outputDir || '').trim()
  if (!outDir) throw bad('缺少 outputDir')
  mkdirSync(outDir, { recursive: true })
  const id = `aderiv_${randomUUID()}`
  const fileName = input.fileName ? basename(String(input.fileName)) : `${kind}-${id}.pdf`
  const outPath = join(outDir, fileName)
  const mapOut = join(outDir, `${fileName}.map.json`)

  let workerRes
  if (kind === 'a4_scale') {
    const srcPath = String(input.path || '').trim()
    if (!srcPath || !existsSync(srcPath)) throw bad('缺少有效源 PDF 文件路径', 400, 'input_missing')
    workerRes = await deps.pdfWorker('a4_scale', { input: srcPath, output: outPath, pageMap: mapOut }, { signal: input.signal })
  } else {
    const files = Array.isArray(input.files) ? input.files.map((f) => String(f).trim()).filter(Boolean) : []
    if (files.length === 0) throw bad('合订 files 不能为空')
    workerRes = await deps.pdfWorker('combine', { files, output: outPath, mapOut }, { signal: input.signal })
  }
  if (!workerRes || workerRes.ok === false) {
    throw bad(workerRes?.error || '衍生件生成失败', 422, workerRes?.code || 'derivative_failed')
  }
  const pageMapJson = JSON.stringify(workerRes.page_map ?? [])
  const sha = sha256File(outPath)
  const now = Date.now()
  db.prepare(`
    INSERT INTO archive_derivatives (id, source_evidence_id, source_revision, kind, page_map_json, file_name, owner_type, owner_id, file_path, sha256, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, sourceEvidenceId, sourceRevision, kind, pageMapJson, fileName, ownerType, ownerId, outPath, sha, now)
  return {
    id,
    ownerType,
    ownerId,
    sourceEvidenceId,
    sourceRevision,
    kind,
    fileName,
    filePath: outPath,
    sha256: sha,
    pageMap: workerRes.page_map ?? [],
    pageCount: workerRes.page_count ?? 0,
    scaledPages: workerRes.scaled_pages ?? 0,
    createdAt: now,
    originalPreserved: true,
  }
}

/**
 * 分阶段发布 staging 产物（任一失败整体 state='partial'，旧正式产物保持可读）。
 */
export function publishArchiveStaging(db, ownerType, ownerId, input = {}) {
  const oType = String(ownerType || 'contract').trim()
  const oId = String(ownerId || '').trim()
  if (!oId) throw bad('缺少 ownerId')
  const artifacts = Array.isArray(input.artifacts) ? input.artifacts : null
  const existing = db.prepare('SELECT * FROM archive_staging WHERE owner_type=? AND owner_id=?').get(oType, oId)
  const prevPublished = existing && existing.state === 'published'
    ? existing.results_json
    : (existing?.previous_results_json ?? '[]')

  const list = artifacts ?? db.prepare('SELECT id, file_name, file_path, sha256 FROM archive_derivatives WHERE owner_type=? AND owner_id=? ORDER BY created_at').all(oType, oId)
    .map((r) => ({ id: r.id, fileName: r.file_name, filePath: r.file_path, sha256: r.sha256 }))

  const results = list.map((art) => {
    if (art.simulateFailure === true || art.failed === true) {
      return { id: art.id ?? '', fileName: art.fileName ?? '', status: 'failure', error: art.error || 'simulated_publish_failure' }
    }
    if (art.filePath && !existsSync(art.filePath)) {
      return { id: art.id ?? '', fileName: art.fileName ?? '', status: 'failure', error: 'artifact_file_missing' }
    }
    return { id: art.id ?? '', fileName: art.fileName ?? '', status: 'success', filePath: art.filePath ?? '', sha256: art.sha256 ?? '' }
  })
  const hasFailure = results.some((r) => r.status === 'failure')
  const state = results.length === 0 ? 'draft' : (hasFailure ? 'partial' : 'published')
  const now = Date.now()
  const resultsJson = JSON.stringify(results)
  if (existing) {
    db.prepare(`
      UPDATE archive_staging
      SET state=?, results_json=?, previous_results_json=?, published_at=?
      WHERE id=?
    `).run(state, resultsJson, prevPublished, now, existing.id)
    return { id: existing.id, ownerType: oType, ownerId: oId, state, results, previousResults: parseJson(prevPublished, []), publishedAt: now }
  }
  const id = `astg_${randomUUID()}`
  db.prepare(`
    INSERT INTO archive_staging (id, owner_type, owner_id, state, results_json, previous_results_json, published_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, oType, oId, state, resultsJson, prevPublished, now)
  return { id, ownerType: oType, ownerId: oId, state, results, previousResults: parseJson(prevPublished, []), publishedAt: now }
}

/**
 * 挂载归档路由（前缀 /api/juscite-cases/archive）。
 */
export function mountArchive(ctx, registry, deps = {}) {
  const db = registry?.cases?.db
  if (!db) throw bad('案件主档存储未挂载', 500, 'internal_error')
  ensureArchiveSchema(db)
  const outputDir = deps.outputDir || (deps.dataDir ? join(deps.dataDir, 'archive-derivatives') : '')
  const resolvedDeps = { ...deps, outputDir }

  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases/archive${path}`,
    methods,
    requestBody: 'buffered',
    async fetch(request) {
      try {
        let input = {}
        if (request.method === 'POST') {
          try { input = await request.json() } catch (e) { if (e instanceof SyntaxError) throw bad('JSON 请求格式错误'); throw e }
          if (!input || typeof input !== 'object' || Array.isArray(input)) throw bad('请提供对象载荷')
        }
        const result = await handler(request, input)
        return Response.json(result, { headers: { 'cache-control': 'no-store' } })
      } catch (error) {
        if (error instanceof NamedApiError) {
          return Response.json({ ok: false, code: error.code, message: error.message, ...(error.extra ?? {}) }, { status: error.status })
        }
        return Response.json({ ok: false, code: 'archive_error', message: error instanceof Error ? error.message : String(error) }, { status: 500 })
      }
    },
  }), `juscite-cases: /api/juscite-cases/archive${path}`)

  route('/matrix', ['GET', 'HEAD'], (request) => {
    const q = new URL(request.url).searchParams
    return getChecklistMatrix(db, q.get('ownerType') || 'contract', q.get('ownerId') || '', {
      domain: q.get('domain') || DEFAULT_DOMAIN,
      compact: q.get('compact') === '1' || q.get('compact') === 'true',
    })
  })
  route('/matrix/archive-missing', ['POST'], (_req, input) => {
    const ownerType = String(input.ownerType || 'contract').trim()
    const ownerId = String(input.ownerId || '').trim()
    const requiredKey = String(input.requiredKey || input.required_key || '').trim()
    const stateReason = String(input.stateReason || input.state_reason || '').trim()
    const state = MATRIX_STATES.has(input.state) ? input.state : '律师核对'
    if (!ownerId || !requiredKey) throw bad('缺少 ownerId 或 requiredKey')
    if (!stateReason) throw bad('带理由归档须填写非空 state_reason', 400, 'reason_required')
    const now = Date.now()
    const existing = db.prepare('SELECT id FROM archive_missing_matrix WHERE owner_type=? AND owner_id=? AND required_key=?').get(ownerType, ownerId, requiredKey)
    if (existing) {
      db.prepare('UPDATE archive_missing_matrix SET state=?, state_reason=?, derived_id=? WHERE id=?').run(state, stateReason, input.derivedId ?? null, existing.id)
    } else {
      db.prepare('INSERT INTO archive_missing_matrix (id, owner_type, owner_id, required_key, state, state_reason, derived_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(`amat_${randomUUID()}`, ownerType, ownerId, requiredKey, state, stateReason, input.derivedId ?? null, now)
    }
    // 绝不自动把案件状态改为 closed
    return { ok: true, ownerType, ownerId, requiredKey, state, stateReason, caseClosedAutomatically: false }
  })
  route('/rules/save', ['POST'], (_req, input) => saveChecklistRule(db, input))
  route('/rules/learn', ['POST'], (_req, input) => learnFromConfirmed(db, input))
  route('/rules/history', ['GET', 'HEAD'], (request) => {
    const domain = new URL(request.url).searchParams.get('domain') || DEFAULT_DOMAIN
    const rows = db.prepare('SELECT * FROM archive_rule_history WHERE domain=? ORDER BY created_at DESC, rowid DESC').all(domain)
    return { domain, history: rows.map((r) => ({ id: r.id, ruleId: r.rule_id, sourceVersion: r.source_version, data: parseJson(r.required_json, []), confirmedBy: r.confirmed_by, createdAt: r.created_at })) }
  })
  route('/supervision/scan', ['POST'], (request, input) => extractSupervisionCard(db, resolvedDeps, { ...input, signal: request.signal }))
  route('/supervision/confirm', ['POST'], (request, input) => extractSupervisionCard(db, resolvedDeps, { ...input, confirm: input.ignore !== true, signal: request.signal }))
  route('/derivatives/a4', ['POST'], (request, input) => buildA4Derivative(db, resolvedDeps, { ...input, kind: 'a4_scale', signal: request.signal }))
  route('/derivatives/combine', ['POST'], (request, input) => buildA4Derivative(db, resolvedDeps, { ...input, kind: 'combined', signal: request.signal }))
  route('/derivatives', ['GET', 'HEAD'], (request) => {
    const q = new URL(request.url).searchParams
    const ownerType = q.get('ownerType') || ''
    const ownerId = q.get('ownerId') || ''
    const rows = ownerId
      ? db.prepare('SELECT * FROM archive_derivatives WHERE owner_type=? AND owner_id=? ORDER BY created_at DESC').all(ownerType || 'contract', ownerId)
      : db.prepare('SELECT * FROM archive_derivatives ORDER BY created_at DESC LIMIT 200').all()
    return { derivatives: rows.map((r) => ({ id: r.id, sourceEvidenceId: r.source_evidence_id, sourceRevision: r.source_revision, kind: r.kind, fileName: r.file_name, filePath: r.file_path, sha256: r.sha256, pageMap: parseJson(r.page_map_json, []), createdAt: r.created_at })) }
  })
  route('/staging/publish', ['POST'], (_req, input) => publishArchiveStaging(db, input.ownerType || 'contract', input.ownerId || '', input))
  route('/staging', ['GET', 'HEAD'], (request) => {
    const q = new URL(request.url).searchParams
    const id = q.get('id')
    const row = id
      ? db.prepare('SELECT * FROM archive_staging WHERE id=?').get(id)
      : db.prepare('SELECT * FROM archive_staging WHERE owner_type=? AND owner_id=?').get(q.get('ownerType') || 'contract', q.get('ownerId') || '')
    if (!row) return { staging: null }
    return { staging: { id: row.id, ownerType: row.owner_type, ownerId: row.owner_id, state: row.state, results: parseJson(row.results_json, []), previousResults: parseJson(row.previous_results_json, []), publishedAt: row.published_at } }
  })

  return {
    getChecklistMatrix: (oType, oId, opts) => getChecklistMatrix(db, oType, oId, opts),
    saveChecklistRule: (input) => saveChecklistRule(db, input),
    learnFromConfirmed: (input) => learnFromConfirmed(db, input),
    extractSupervisionCard: (input) => extractSupervisionCard(db, resolvedDeps, input),
    buildA4Derivative: (input) => buildA4Derivative(db, resolvedDeps, input),
    publishArchiveStaging: (oType, oId, input) => publishArchiveStaging(db, oType, oId, input),
  }
}
