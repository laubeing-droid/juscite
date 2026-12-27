/**
 * Juscite cases — 案件画像抽取（P02-W16 / A1168 & P07-W02 / A1169）。
 */
import { queryOf } from './lib/shared.js'
import { parseOverrides } from './client/extraction-overrides.js'
import {
  fail, buildCorpus, extractDocumentFields, runLiveExtract, runBridgeStart,
  persistProfileReport, attachProfileReportDocx,
} from './lib/domain/extraction-runner.js'
import {
  USER_PATCH_KEYS, buildProfileView, applyUserOverridesPatch, applyLegacyOverrides, applyProfileToCase,
} from './lib/domain/extraction-overrides.js'

export {
  OverridesCorruptError, parseOverrides, serializeOverrides, getFieldOverride, setFieldOverride,
  clearFieldOverride, toggleHiddenSection, rowKeyOf, subtableFieldPath, parseSubtablePath,
  markRowDeleted, unmarkRowDeleted, isRowDeleted, setSectionOrder, setRowOrder, centsTextOf,
  aggregateEffectiveProfile, effectiveProfileNotice,
} from './client/extraction-overrides.js'
export { aggregateCaseProfile } from './client/extraction-shared.js'
export { extractDocumentFields }

function ensureExtractionSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS case_extraction_profiles (
    case_id TEXT PRIMARY KEY, raw_request_id TEXT NOT NULL DEFAULT '', raw_json TEXT NOT NULL DEFAULT '',
    overrides TEXT NOT NULL DEFAULT '{}', effective_revision INTEGER NOT NULL DEFAULT 1,
    report_doc_id TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL
  )`)
  const have = new Set(db.prepare('PRAGMA table_info(case_extraction_profiles)').all().map((c) => c.name))
  for (const [name, ddl] of [['id', "TEXT NOT NULL DEFAULT ''"], ['overrides_json', "TEXT NOT NULL DEFAULT '{}'"], ['basis_revision', 'INTEGER NOT NULL DEFAULT 1'], ['revision', 'INTEGER NOT NULL DEFAULT 1'], ['created_at', 'INTEGER NOT NULL DEFAULT 0']]) {
    if (!have.has(name)) db.exec(`ALTER TABLE case_extraction_profiles ADD COLUMN ${name} ${ddl}`)
  }
  db.prepare("UPDATE case_extraction_profiles SET id = case_id WHERE id = '' OR id IS NULL").run()
  db.prepare('UPDATE case_extraction_profiles SET created_at = updated_at WHERE created_at = 0').run()
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS case_extraction_profiles_id ON case_extraction_profiles(id)')
}

function saveRawProfileRow(cases, profileRow, caseId, requestId, raw) {
  const now = Date.now(), caseRevision = cases.get(caseId)?.revision ?? 1
  cases.db.prepare(`INSERT INTO case_extraction_profiles
    (id, case_id, raw_request_id, raw_json, overrides, overrides_json, basis_revision, revision, effective_revision, report_doc_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, '{}', '{}', ?, 1, 1, '', ?, ?)
    ON CONFLICT(case_id) DO UPDATE SET id = excluded.id, raw_request_id = excluded.raw_request_id, raw_json = excluded.raw_json,
      basis_revision = excluded.basis_revision, revision = revision + 1, effective_revision = effective_revision + 1, updated_at = excluded.updated_at`)
    .run(caseId, caseId, requestId, JSON.stringify(raw), caseRevision, now, now)
  return profileRow(caseId)
}

export function createExtractionService({ cases, runTurn, evidenceStore, workbench } = {}) {
  if (!cases?.db) throw fail('缺少 registry.cases（cases.db）', 500)
  ensureExtractionSchema(cases.db)
  cases.db.prepare("UPDATE case_ai_requests SET status='aborted',error_code='restart' WHERE kind='case_profile_extract' AND status='running'").run()

  const running = new Map()
  const profileRow = (caseId) => cases.db.prepare('SELECT * FROM case_extraction_profiles WHERE case_id = ?').get(caseId)
  const saveRawProfile = (caseId, requestId, raw) => saveRawProfileRow(cases, profileRow, caseId, requestId, raw)
  const markRequest = (id, status, errorCode, result) => cases.db.prepare(
    'UPDATE case_ai_requests SET status = ?, error_code = ?, result = ?, updated_at = ? WHERE id = ?',
  ).run(status, errorCode, result === undefined ? null : JSON.stringify(result), Date.now(), id)
  const stale = (caseId, basis) => JSON.stringify(basis) !== JSON.stringify({
    revision: cases.get(caseId)?.revision,
    materials: evidenceStore.listByCase(caseId).map((row) => [row.id, row.updatedAt]),
  })
  const svcCtx = { cases, runTurn, evidenceStore, running, profileRow, saveRawProfile, markRequest, stale }

  return {
    extract: (caseId, input, scope) => runLiveExtract(svcCtx, caseId, input, scope),
    stop(caseId, id) {
      const active = running.get(caseId)
      if (!active || id !== active.id) fail('抽取请求已变更', 409)
      active.controller.abort(); return { status: 'stopping' }
    },
    dispose() { for (const item of running.values()) item.controller.abort() },
    start: (caseId, opts) => runBridgeStart(svcCtx, caseId, opts),
    status(caseId) {
      const request = cases.db.prepare("SELECT * FROM case_ai_requests WHERE case_id = ? AND kind = 'case_profile_extract' ORDER BY created_at DESC, rowid DESC LIMIT 1").get(caseId)
      const row = profileRow(caseId)
      return {
        caseId, profilePresent: row !== undefined, effectiveRevision: row?.effective_revision ?? null, reportDocId: row?.report_doc_id ?? '',
        lastRequest: request ? { id: request.id, kind: request.kind, status: request.status, errorCode: request.error_code, result: request.result ? JSON.parse(request.result) : null, createdAt: request.created_at } : null,
      }
    },
    profileGet: (caseId) => buildProfileView(svcCtx, caseId),
    readEffectiveProfile(caseId) { const p = buildProfileView(svcCtx, caseId); return p.present ? p.effectiveProfile : null },
    saveRawProfile(caseId, requestId, raw) { if (cases.get(caseId) === undefined) throw fail(`案件不存在: ${caseId}`, 404); return saveRawProfile(caseId, requestId, raw) },
    overridesPatch: (caseId, patch, rev) => applyUserOverridesPatch(svcCtx, caseId, patch, rev),
    applyProfilePatch: (caseId, patch, rev) => applyUserOverridesPatch(svcCtx, caseId, patch, rev),
    health(caseId = '') {
      const rows = cases.db.prepare('SELECT COUNT(*) AS n FROM case_extraction_profiles').get().n
      if (!caseId) return { ok: true, table: 'case_extraction_profiles', rows, caseId: null, present: false }
      const row = profileRow(caseId)
      let overridesOk = true, overridesError = ''
      try { if (row) parseOverrides(row.overrides_json ?? '{}') } catch (e) { overridesOk = false; overridesError = e.code || 'extraction_overrides_corrupt' }
      return { ok: true, table: 'case_extraction_profiles', rows, caseId, present: row !== undefined, effectiveRevision: row?.effective_revision ?? null, basisRevision: row?.basis_revision ?? null, overridesOk, overridesError }
    },
    overridesApply: (caseId, patch, rev) => applyLegacyOverrides(svcCtx, caseId, patch, rev),
    reaggregate(caseId) { const row = profileRow(caseId); if (row === undefined) throw fail('还没有画像抽取结果', 404); return { ...buildProfileView(svcCtx, caseId), fromRequest: row.raw_request_id } },
    apply: (caseId, fields, rev) => applyProfileToCase(cases, workbench, caseId, fields, rev),
    persistReport: (caseId, report, opts) => persistProfileReport(cases, profileRow, caseId, report, opts),
    attachReportDocx: (opts) => attachProfileReportDocx(profileRow, opts),
  }
}

function makeExtractionRouter(registry, apiRoute, json) {
  return (path, methods, handler) => apiRoute(path, methods, async (request) => {
    try {
      if (request.method === 'POST' && (!/^application\/json\b/i.test(request.headers.get('content-type') || '') || request.headers.get('sec-fetch-site') === 'cross-site')) fail('请从当前业务页提交 JSON')
      const query = queryOf(request)
      if (query.getAll('caseId').length > 1) fail('案件参数重复')
      const input = request.method === 'POST' ? await request.clone().json() : Object.fromEntries(query)
      const caseId = input.caseId ?? input.case_id
      if (typeof caseId !== 'string' || !caseId || (input.case_id && input.case_id !== caseId)) fail('案件参数无效')
      return await registry.access.asActor(request.signal, async (actor) => {
        const check = () => registry.access.must(caseId, request.method === 'POST' ? 'edit' : 'view')
        await check()
        return handler(request, { actor, check, ...registry.access.state() })
      })
    } catch (error) {
      const status = Number(error?.extractionStatus ?? error?.status ?? 400)
      return json({ ok: false, code: error?.code || 'extraction_failed', error: error instanceof Error ? error.message : String(error) }, Number.isSafeInteger(status) && status >= 400 && status < 600 ? status : 400)
    }
  })
}

export function mountCaseExtraction(ctx, registry, { apiRoute, json, evidenceStore, workbench }) {
  const service = createExtractionService({ cases: registry.cases, evidenceStore, workbench })
  ctx.effect(() => () => service.dispose())
  const route = makeExtractionRouter(registry, apiRoute, json)
  route('/extraction/source', ['GET', 'HEAD'], async (req) => {
    const q = queryOf(req), caseId = q.get('caseId'), profile = service.profileGet(caseId), source = profile.effective?.[q.get('path')]?.source
    if (!source || profile.stale) fail('出处已变化或不存在，需重新核对', 409)
    const { materialId, page, block, offset, quote } = source
    const chunk = buildCorpus(evidenceStore, caseId).blocks.find((c) => c.materialId === materialId && c.page === page && c.block === block)
    if (chunk?.text.slice(offset, offset + quote.length) !== quote) fail('引文不匹配', 409)
    return json({ ok: true, name: evidenceStore.get(materialId).name, page, block, quote, before: chunk.text.slice(Math.max(0, offset - 140), offset), after: chunk.text.slice(offset + quote.length, offset + quote.length + 140) })
  })
  route('/extraction/stop', ['POST'], async (req) => { const i = await req.json(); return json({ ok: true, ...service.stop(i.caseId, i.requestId) }) })
  route('/extraction/start', ['POST'], async (req, scope) => {
    const body = (await req.json()) ?? {}
    if (body.model !== undefined) return json({ ok: true, ...await service.extract(body.caseId, body, scope) })
    if (service.status(body.caseId ?? body.case_id).lastRequest?.status === 'running') fail('本案已有抽取进行中', 409)
    return json({ ok: true, ...await service.start(String(body.caseId ?? body.case_id ?? ''), { materials: body.materials }) })
  })
  route('/extraction/status', ['GET', 'HEAD'], async (req) => json({ ok: true, ...service.status(queryOf(req).get('caseId') ?? '') }))
  route('/extraction/profile', ['GET', 'HEAD'], async (req) => json({ ok: true, ...service.profileGet(queryOf(req).get('caseId') ?? '') }))
  route('/extraction/overrides', ['POST'], async (req) => {
    const body = (await req.json()) ?? {}, patch = body.overrides ?? body.patch ?? {}, caseId = String(body.caseId ?? body.case_id ?? ''), rev = body.expectedRevision ?? body.expected_revision
    const isUserPatch = patch && typeof patch === 'object' && !Array.isArray(patch) && USER_PATCH_KEYS.some((k) => Object.hasOwn(patch, k))
    return json({ ok: true, ...(isUserPatch ? service.overridesPatch(caseId, patch, rev) : service.overridesApply(caseId, patch, rev)) })
  })
  route('/extraction/health', ['GET', 'HEAD'], async (req) => json({ ok: true, ...service.health(queryOf(req).get('caseId') ?? '') }))
  route('/extraction/apply', ['POST'], async (req) => {
    const body = (await req.json()) ?? {}, profile = service.profileGet(body.caseId ?? body.case_id)
    if (profile.present && (profile.stale || body.profileRevision !== profile.effectiveRevision)) fail('画像或材料版本已变化，需重新核对', 409)
    return json({ ok: true, case: service.apply(String(body.caseId ?? body.case_id ?? ''), body.fields ?? {}, body.expectedRevision ?? body.expected_revision) })
  })
  route('/extraction/reaggregate', ['POST'], async (req) => {
    const body = (await req.json()) ?? {}
    return json({ ok: true, ...service.reaggregate(String(body.caseId ?? body.case_id ?? '')) })
  })
  return service
}
