/**
 * Juscite cases — 案件画像抽取（P02-W16 / A1168）。
 *
 * 来源登记（许可义务，见 plugins/dsh-engine/PROVENANCE.md）：
 * - 施工单/记录卡 A1168 的源为「global_extract」数据结构/分块/全局 prompt/校验与
 *   userOverrides 纯算法；记录卡未登记可读原件路径（target_details 无 source_files），
 *   按卡面写明的结构契约落形实现（纯算法在 ./client/extraction-shared.js，与探针
 *   共用同一实现）：字段级画像（带来源 materialId/page/block/quote 与未读缺口）、
 *   材料分块预算、全局 prompt JSON 契约、AI 原始输出只读保存、律师差量覆盖
 *   （只写差量带 expectedRevision）。
 * - 跨插件只走 HTTP（DSH-REAL-01）：报告落盘经现 docs 的 documents/create→
 *   documents/update（带读取时 expected_revision）→docx/save 链（同 research.js
 *   reportPersist 链；transport 取 cases/leads.js businessRequest 纯运输段，不复制业务）。
 * - 不建另一事实库：FID 仅 A0795 原子事实；本模块不写 cases 主表绕闸——律师明确
 *   选择的主档回写只走现 cases.update（title/caseNo/party/owner/stage 五字段，
 *   复用既有 revision/冲突检查与字段级审计）。
 * - AI 桥现状如实：cases 现无已接的模型执行面（不把现空 bridge_missing 请求当已接）。
 *   start 默认创建请求并按 bridge_missing 具名落账；真实模型接线（Pi 侧）由
 *   runTurn 注入（P workspace 提供，集成验收对接）。
 *
 * 存储：registry.cases.db 内现 case_ai_requests 记录每次请求及 result；本模块补
 * case_extraction_profiles（case_id 主键唯一当前画像：raw_request_id、raw_json、
 * overrides、effective_revision）。
 */

import { businessRequest } from './leads.js'
import {
  buildExtractionChunks, buildExtractionPrompt, validateProfileOutput, aggregateCaseProfile,
} from './client/extraction-shared.js'

const fail = (message, status = 400) => { const error = new Error(message); error.extractionStatus = status; throw error }

/**
 * 案件画像抽取服务工厂。
 * @param {object} deps
 * @param {object} deps.cases - registry.cases（.db / .getCase / .update / .appendAudit）。
 * @param {string} [deps.dataDir] - 数据目录（与 research 同形占位；存储走 registry.cases.db）。
 * @param {(prompt: string, signal: AbortSignal) => Promise<string>} [deps.runTurn]
 *   真实模型执行面（Pi 侧回合；由 P workspace 提供后注入）。缺省=桥未接，
 *   start 具名 bridge_missing，不假称已抽取。
 */
export function createExtractionService({ cases, runTurn } = {}) {
  if (!cases?.db) throw fail('缺少 registry.cases（cases.db）', 500)
  cases.db.exec(`CREATE TABLE IF NOT EXISTS case_extraction_profiles (
    case_id TEXT PRIMARY KEY,
    raw_request_id TEXT NOT NULL DEFAULT '',
    raw_json TEXT NOT NULL DEFAULT '',
    overrides TEXT NOT NULL DEFAULT '{}',
    effective_revision INTEGER NOT NULL DEFAULT 1,
    report_doc_id TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
  )`)

  const profileRow = (caseId) => cases.db.prepare('SELECT * FROM case_extraction_profiles WHERE case_id = ?').get(caseId)
  const rawProfileOf = (row) => { try { return JSON.parse(row?.raw_json || '{}') } catch { return { fields: [], gaps: ['raw_json 解析失败：以空画像处理（原件保留待修复）'] } } }
  const overridesOf = (row) => { try { return JSON.parse(row?.overrides || '{}') } catch { return {} } }

  const markRequest = (id, status, errorCode, result) => {
    cases.db.prepare('UPDATE case_ai_requests SET status = ?, error_code = ?, result = ?, updated_at = ? WHERE id = ?')
      .run(status, errorCode, result === undefined ? null : JSON.stringify(result), Date.now(), id)
  }

  return {
    /** 发起一次画像抽取：登记 case_ai_requests → 分块 → combined prompt →
     * runTurn（注入时）→ 校验 → raw 只读保存。桥未接时如实 bridge_missing。
     * 同 A1162：全案材料一次 combined 请求共取（分块只是请求内语料组织）。 */
    async start(caseId, { materials, signal } = {}) {
      if (cases.get(caseId) === undefined) throw fail(`案件不存在: ${caseId}`, 404)
      const chunks = buildExtractionChunks(materials ?? [])
      const request = cases.createAiRequest('case_profile_extract', { caseId })
      if (typeof runTurn !== 'function') {
        markRequest(request.id, 'bridge_missing', 'ai_bridge_not_wired', { chunks: chunks.length, note: '模型执行面未接线（Pi 侧注入后可用）；请求与分块已登记，不冒称已抽取。' })
        return { requestId: request.id, caseId, chunks: chunks.length, status: 'bridge_missing' }
      }
      markRequest(request.id, 'running', null, { chunks: chunks.length })
      try {
        const output = await runTurn(buildExtractionPrompt(chunks), signal)
        const verdict = validateProfileOutput(output)
        cases.db.prepare(`INSERT INTO case_extraction_profiles (case_id, raw_request_id, raw_json, overrides, effective_revision, report_doc_id, updated_at)
          VALUES (?, ?, ?, '{}', 1, '', ?)
          ON CONFLICT(case_id) DO UPDATE SET raw_request_id = excluded.raw_request_id, raw_json = excluded.raw_json, updated_at = excluded.updated_at`)
          .run(caseId, request.id, JSON.stringify({ ...verdict.profile, validationErrors: verdict.errors }), Date.now())
        markRequest(request.id, verdict.ok ? 'done' : 'error', verdict.ok ? null : 'profile_validation_failed', {
          chunks: chunks.length, fields: verdict.profile.fields.length, gaps: verdict.profile.gaps.length, validationErrors: verdict.errors,
        })
        return { requestId: request.id, caseId, chunks: chunks.length, status: verdict.ok ? 'done' : 'error', validationErrors: verdict.errors }
      } catch (error) {
        markRequest(request.id, 'error', 'extraction_failed', { message: error instanceof Error ? error.message : String(error) })
        throw error
      }
    },

    /** 请求与画像状态（本模块 kind 直读，不经 rowToAiRequest 的 kind 白名单归并）。 */
    status(caseId) {
      const request = cases.db.prepare("SELECT * FROM case_ai_requests WHERE case_id = ? AND kind = 'case_profile_extract' ORDER BY created_at DESC, id LIMIT 1").get(caseId)
      const row = profileRow(caseId)
      return {
        caseId,
        lastRequest: request ? { id: request.id, kind: request.kind, status: request.status, errorCode: request.error_code, result: request.result ? JSON.parse(request.result) : null, createdAt: request.created_at } : null,
        profilePresent: row !== undefined,
        effectiveRevision: row?.effective_revision ?? null,
        reportDocId: row?.report_doc_id ?? '',
      }
    },

    /** 画像差量并排视图：AI 原值/人工值/出处/缺口（effective 投影）。 */
    profileGet(caseId) {
      const row = profileRow(caseId)
      if (row === undefined) return { caseId, present: false }
      const aggregated = aggregateCaseProfile(rawProfileOf(row), overridesOf(row))
      return { caseId, present: true, effectiveRevision: row.effective_revision, reportDocId: row.report_doc_id, ...aggregated }
    },

    /** 律师差量写入（只写差量带 expectedRevision）：{path: {value, note?}} 增量合并；
     * expectedRevision 不等即 revision_conflict 409（不覆盖他窗人工值）。 */
    overridesApply(caseId, patchOverrides = {}, expectedRevision) {
      const row = profileRow(caseId)
      if (row === undefined) throw fail('还没有画像抽取结果，不能写人工差量', 409)
      if (!Number.isSafeInteger(Number(expectedRevision)) || Number(expectedRevision) < 1) throw fail('需要读取时的画像版本（expectedRevision）', 400)
      if (patchOverrides === null || typeof patchOverrides !== 'object' || Array.isArray(patchOverrides)) throw fail('差量必须是 {path: {value, note?}} 对象', 400)
      const merged = { ...overridesOf(row) }
      for (const [path, entry] of Object.entries(patchOverrides)) {
        if (typeof path !== 'string' || path.trim() === '' || entry === null || typeof entry !== 'object') throw fail('差量项必须是 {path: {value, note?}}', 400)
        if (entry.value === undefined || String(entry.value).trim() === '') throw fail(`差量 ${path} 缺 value（清空请写空字符串并注明 note）`, 400)
        merged[path] = { value: String(entry.value), note: typeof entry.note === 'string' ? entry.note : '', at: Date.now() }
      }
      const result = cases.db.prepare('UPDATE case_extraction_profiles SET overrides = ?, effective_revision = effective_revision + 1, updated_at = ? WHERE case_id = ? AND effective_revision = ?')
        .run(JSON.stringify(merged), Date.now(), caseId, Number(expectedRevision))
      if (result.changes !== 1) throw fail('画像已被另一窗口修改，请刷新后核对再保存（revision_conflict）', 409)
      cases.appendAudit('case.profile.overrides', caseId, { paths: Object.keys(patchOverrides), revision: Number(expectedRevision) + 1 })
      return this.profileGet(caseId)
    },

    /** 重聚合（不调模型）：从已存 raw_json + overrides 重新投影。 */
    reaggregate(caseId) {
      const row = profileRow(caseId)
      if (row === undefined) throw fail('还没有画像抽取结果', 404)
      return { caseId, ...aggregateCaseProfile(rawProfileOf(row), overridesOf(row)), fromRequest: row.raw_request_id }
    },

    /** 律师确认的画像字段回写案件主档：只走现 cases.update（五字段 + CAS + 审计），
     * 不新写 cases 主表绕闸。fields ⊂ {title, caseNo, party, owner, stage}。 */
    apply(caseId, fields = {}, expectedRevision) {
      if (cases.get(caseId) === undefined) throw fail(`案件不存在: ${caseId}`, 404)
      const allowed = ['title', 'caseNo', 'party', 'owner', 'stage']
      const patch = {}
      for (const [key, value] of Object.entries(fields ?? {})) {
        if (!allowed.includes(key)) throw fail(`主档回写只接受 ${allowed.join('/')}，收到：${key}`, 400)
        patch[key] = String(value ?? '')
      }
      if (Object.keys(patch).length === 0) throw fail('没有要回写的主档字段', 400)
      const saved = cases.update(caseId, patch, Number(expectedRevision))
      if (saved === undefined) throw fail(`案件不存在: ${caseId}`, 404)
      cases.appendAudit('case.profile.apply', caseId, { fields: Object.keys(patch), revision: saved.revision })
      return saved
    },

    /** 报告落盘（同 research.js reportPersist 链，走现 docs HTTP 面）：
     * documents/create 只建一次文书存 reportDocId；已有则读 revision 后
     * documents/update 带读取时 expected_revision（律师编辑 → docs 409 原样抛）。 */
    async persistReport(caseId, report, { title } = {}) {
      const content = String(report ?? '')
      if (content.trim() === '') throw fail('报告正文为空，不能落盘', 400)
      const row = profileRow(caseId)
      const reportDocId = row?.report_doc_id ?? ''
      if (!reportDocId) {
        const payload = await businessRequest('/api/juscite-docs/documents/create', {
          title: String(title ?? '').trim() || `案件画像报告：${caseId}`, caseId, content, artifactRole: 'deliverable',
        })
        const created = payload?.document?.id ?? ''
        if (!created) throw fail('docs 未返回文书 id', 502)
        if (row) cases.db.prepare('UPDATE case_extraction_profiles SET report_doc_id = ?, updated_at = ? WHERE case_id = ?').run(created, Date.now(), caseId)
        else cases.db.prepare('INSERT INTO case_extraction_profiles (case_id, raw_request_id, raw_json, overrides, effective_revision, report_doc_id, updated_at) VALUES (?, \'\', \'{}\', \'{}\', 1, ?, ?)').run(caseId, created, Date.now())
        return { reportDocId: created, created: true }
      }
      const current = await businessRequest(`/api/juscite-docs/documents/get?id=${encodeURIComponent(reportDocId)}`)
      const expectedRevision = Number(current?.document?.revision)
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw fail('无法读取报告文书当前版本', 502)
      await businessRequest('/api/juscite-docs/documents/update', { id: reportDocId, content, expected_revision: expectedRevision })
      return { reportDocId, created: false }
    },

    /** DOCX 产物附回同一文书（documents/create→docx/save 链；不用 /docx/import 重建第二文书）。 */
    async attachReportDocx({ caseId, contentBase64, note = '案件画像报告 DOCX 附回' } = {}) {
      const row = profileRow(String(caseId ?? ''))
      const reportDocId = row?.report_doc_id ?? ''
      if (reportDocId === '') throw fail('先落盘 MD 报告得到 reportDocId，再附回 DOCX', 409)
      if (typeof contentBase64 !== 'string' || contentBase64 === '') throw fail('缺少 DOCX 产物（contentBase64）', 400)
      const current = await businessRequest(`/api/juscite-docs/documents/get?id=${encodeURIComponent(reportDocId)}`)
      const expectedRevision = Number(current?.document?.revision)
      return businessRequest('/api/juscite-docs/docx/save', { documentId: reportDocId, expectedRevision, contentBase64, note })
    },
  }
}

/** P02-W16 cases/index.js 挂载面：/extraction/{start,status,profile,overrides,apply,reaggregate}
 * 六路由（同现认证路由面）；服务随插件 fiber 关闭。 */
export function mountCaseExtraction(ctx, registry, { apiRoute, json }) {
  const service = createExtractionService({ cases: registry.cases })
  const route = (path, methods, handler) => apiRoute(path, methods, async (request) => {
    try {
      return await handler(request)
    } catch (error) {
      const status = Number(error?.extractionStatus ?? error?.status ?? 400)
      return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, Number.isSafeInteger(status) && status >= 400 && status < 600 ? status : 400)
    }
  })
  route('/extraction/start', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const result = await service.start(String(body.caseId ?? body.case_id ?? ''), { materials: body.materials })
    return json({ ok: true, ...result })
  })
  route('/extraction/status', ['GET', 'HEAD'], async (request) => {
    const caseId = new URL(request.url).searchParams.get('caseId') ?? ''
    return json({ ok: true, ...service.status(caseId) })
  })
  route('/extraction/profile', ['GET', 'HEAD'], async (request) => {
    const caseId = new URL(request.url).searchParams.get('caseId') ?? ''
    return json({ ok: true, ...service.profileGet(caseId) })
  })
  route('/extraction/overrides', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const result = service.overridesApply(String(body.caseId ?? body.case_id ?? ''), body.overrides ?? {}, body.expectedRevision ?? body.expected_revision)
    return json({ ok: true, ...result })
  })
  route('/extraction/apply', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const saved = service.apply(String(body.caseId ?? body.case_id ?? ''), body.fields ?? {}, body.expectedRevision ?? body.expected_revision)
    return json({ ok: true, case: saved })
  })
  route('/extraction/reaggregate', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, ...service.reaggregate(String(body.caseId ?? body.case_id ?? '')) })
  })
  return service
}
