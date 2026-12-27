/**
 * 合同归档材料全流程（P12-W09；A0086）。
 *
 * 蓝本来源：JusciteUpstream @ 20261206 克隆（MIT）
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
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { NamedApiError, NO_STORE_HEADERS, parseJsonSafe, queryOf } from './lib/shared.js'
import {
  MATRIX_STATES,
  DEFAULT_DOMAIN,
  archiveBad,
  ensureArchiveSchema,
  saveChecklistRule,
  getChecklistMatrix,
  learnFromConfirmed,
  extractSupervisionCard,
  buildA4Derivative,
  publishArchiveStaging,
} from './lib/materials/archive-ops.js'

export {
  saveChecklistRule,
  getChecklistMatrix,
  learnFromConfirmed,
  extractSupervisionCard,
  buildA4Derivative,
  publishArchiveStaging,
}

function archiveMissing(db, input) {
  const ownerType = String(input.ownerType || 'contract').trim()
  const ownerId = String(input.ownerId || '').trim()
  const requiredKey = String(input.requiredKey || input.required_key || '').trim()
  const stateReason = String(input.stateReason || input.state_reason || '').trim()
  const state = MATRIX_STATES.has(input.state) ? input.state : '律师核对'
  if (!ownerId || !requiredKey) throw archiveBad('缺少 ownerId 或 requiredKey')
  if (!stateReason) throw archiveBad('带理由归档须填写非空 state_reason', 400, 'reason_required')
  const existing = db.prepare('SELECT id FROM archive_missing_matrix WHERE owner_type=? AND owner_id=? AND required_key=?').get(ownerType, ownerId, requiredKey)
  if (existing) {
    db.prepare('UPDATE archive_missing_matrix SET state=?, state_reason=?, derived_id=? WHERE id=?').run(state, stateReason, input.derivedId ?? null, existing.id)
  } else {
    db.prepare('INSERT INTO archive_missing_matrix (id, owner_type, owner_id, required_key, state, state_reason, derived_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(`amat_${randomUUID()}`, ownerType, ownerId, requiredKey, state, stateReason, input.derivedId ?? null, Date.now())
  }
  // 绝不自动把案件状态改为 closed
  return { ok: true, ownerType, ownerId, requiredKey, state, stateReason, caseClosedAutomatically: false }
}

function makeArchiveRouter(ctx) {
  return (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases/archive${path}`,
    methods,
    requestBody: 'buffered',
    async fetch(request) {
      try {
        let input = {}
        if (request.method === 'POST') {
          try { input = await request.json() } catch (e) { if (e instanceof SyntaxError) throw archiveBad('JSON 请求格式错误'); throw e }
          if (!input || typeof input !== 'object' || Array.isArray(input)) throw archiveBad('请提供对象载荷')
        }
        return Response.json(await handler(request, input), { headers: NO_STORE_HEADERS })
      } catch (error) {
        if (error instanceof NamedApiError) {
          return Response.json({ ok: false, code: error.code, message: error.message, ...(error.extra ?? {}) }, { status: error.status })
        }
        return Response.json({ ok: false, code: 'archive_error', message: error instanceof Error ? error.message : String(error) }, { status: 500 })
      }
    },
  }), `juscite-cases: /api/juscite-cases/archive${path}`)
}

/**
 * 挂载归档路由（前缀 /api/juscite-cases/archive）。
 */
export function mountArchive(ctx, registry, deps = {}) {
  const db = registry?.cases?.db
  if (!db) throw archiveBad('案件主档存储未挂载', 500, 'internal_error')
  ensureArchiveSchema(db)
  const resolvedDeps = { ...deps, outputDir: deps.outputDir || (deps.dataDir ? join(deps.dataDir, 'archive-derivatives') : '') }
  const route = makeArchiveRouter(ctx)

  route('/matrix', ['GET', 'HEAD'], (req) => {
    const q = queryOf(req)
    return getChecklistMatrix(db, q.get('ownerType') || 'contract', q.get('ownerId') || '', {
      domain: q.get('domain') || DEFAULT_DOMAIN, compact: q.get('compact') === '1' || q.get('compact') === 'true',
    })
  })
  route('/matrix/archive-missing', ['POST'], (_req, input) => archiveMissing(db, input))
  route('/rules/save', ['POST'], (_req, input) => saveChecklistRule(db, input))
  route('/rules/learn', ['POST'], (_req, input) => learnFromConfirmed(db, input))
  route('/rules/history', ['GET', 'HEAD'], (req) => {
    const domain = queryOf(req).get('domain') || DEFAULT_DOMAIN
    const rows = db.prepare('SELECT * FROM archive_rule_history WHERE domain=? ORDER BY created_at DESC, rowid DESC').all(domain)
    return { domain, history: rows.map((r) => ({ id: r.id, ruleId: r.rule_id, sourceVersion: r.source_version, data: parseJsonSafe(r.required_json, []), confirmedBy: r.confirmed_by, createdAt: r.created_at })) }
  })
  route('/supervision/scan', ['POST'], (req, input) => extractSupervisionCard(db, resolvedDeps, { ...input, signal: req.signal }))
  route('/supervision/confirm', ['POST'], (req, input) => extractSupervisionCard(db, resolvedDeps, { ...input, confirm: input.ignore !== true, signal: req.signal }))
  route('/derivatives/a4', ['POST'], (req, input) => buildA4Derivative(db, resolvedDeps, { ...input, kind: 'a4_scale', signal: req.signal }))
  route('/derivatives/combine', ['POST'], (req, input) => buildA4Derivative(db, resolvedDeps, { ...input, kind: 'combined', signal: req.signal }))
  route('/derivatives', ['GET', 'HEAD'], (req) => {
    const q = queryOf(req), ownerType = q.get('ownerType') || '', ownerId = q.get('ownerId') || ''
    const rows = ownerId
      ? db.prepare('SELECT * FROM archive_derivatives WHERE owner_type=? AND owner_id=? ORDER BY created_at DESC').all(ownerType || 'contract', ownerId)
      : db.prepare('SELECT * FROM archive_derivatives ORDER BY created_at DESC LIMIT 200').all()
    return { derivatives: rows.map((r) => ({ id: r.id, sourceEvidenceId: r.source_evidence_id, sourceRevision: r.source_revision, kind: r.kind, fileName: r.file_name, filePath: r.file_path, sha256: r.sha256, pageMap: parseJsonSafe(r.page_map_json, []), createdAt: r.created_at })) }
  })
  route('/staging/publish', ['POST'], (_req, input) => publishArchiveStaging(db, input.ownerType || 'contract', input.ownerId || '', input))
  route('/staging', ['GET', 'HEAD'], (req) => {
    const q = queryOf(req), id = q.get('id')
    const row = id
      ? db.prepare('SELECT * FROM archive_staging WHERE id=?').get(id)
      : db.prepare('SELECT * FROM archive_staging WHERE owner_type=? AND owner_id=?').get(q.get('ownerType') || 'contract', q.get('ownerId') || '')
    return { staging: row ? { id: row.id, ownerType: row.owner_type, ownerId: row.owner_id, state: row.state, results: parseJsonSafe(row.results_json, []), previousResults: parseJsonSafe(row.previous_results_json, []), publishedAt: row.published_at } : null }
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
