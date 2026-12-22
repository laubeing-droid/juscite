/**
 * P12-W52（A0484）：律所 OA 案件/客户批量导入（Excel 预览 + 逐案事务 upsert + 取消/仅重试失败项）。
 *
 * 来源：element-templatesHybridSystem（**MIT**，见 upstream/element-templates-oa/LICENSE.txt）
 *   参考 backend/apps/oa_filing/services/case_import_service.py 与 client_import_service.py。
 *   改了什么：转写为 Node.js ESM + SQLite 逐案事务，保留前导零文本、候选人不去重静默合并、
 *   顾问不造诉讼案、未知案型待核、无配置明确 integration_not_configured、凭据绝不入日志或预览、
 *   按案号精确匹配 HTML（防前缀误案，不以 table>=20 当成功判据）。
 */
import { createHash, randomUUID } from 'node:crypto'
import { NamedApiError } from './index.js'

const RETRYABLE_STATES = new Set(['not_found', 'auth_failed', 'parse_failed', 'error'])
const SECRET_KEYS = /password|passwd|secret|token|cookie|authorization|apikey|api_key/i

export function stripCredentials(obj = {}) {
  const out = {}
  for (const [k, v] of Object.entries(obj || {})) {
    if (SECRET_KEYS.test(k)) continue
    out[k] = v && typeof v === 'object' && !Array.isArray(v) ? stripCredentials(v) : v
  }
  return out
}

export function ensureOaSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS oa_import_sessions (
      id TEXT PRIMARY KEY,
      file_name TEXT NOT NULL DEFAULT '',
      file_sha256 TEXT NOT NULL,
      rows_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'preview',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS oa_import_results (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      row_no INTEGER NOT NULL,
      case_key TEXT NOT NULL,
      case_id TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL CHECK(state IN ('created','updated','skipped','error','cancelled','not_found','auth_failed','parse_failed','partial')),
      detail_json TEXT NOT NULL DEFAULT '{}',
      updated_at INTEGER NOT NULL,
      UNIQUE(session_id, row_no)
    );
    CREATE TABLE IF NOT EXISTS oa_external_links (
      external_key TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      client_id TEXT NOT NULL DEFAULT '',
      case_no TEXT NOT NULL DEFAULT '',
      case_revision INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL
    );
  `)
}

/** 精确匹配 HTML 中案号标签值（防前缀误案，不做整页跨字段贪婪正则）。 */
export function extractOaDetailFromHtml(html, expectedCaseNo) {
  const text = String(html || '')
  const target = String(expectedCaseNo || '').trim()
  if (!text || !target) return { state: 'parse_failed', reason: 'empty_html_or_case_no' }
  const matchCaseNo = /<(?:td|span|div)[^>]*data-field=["']caseNo["'][^>]*>\s*([^<]+?)\s*<\/(?:td|span|div)>/i.exec(text)
    || /案件编号[：:]\s*([^\s<]+)/.exec(text)
  const foundNo = matchCaseNo ? matchCaseNo[1].trim() : ''
  if (!foundNo || foundNo !== target) {
    return { state: 'parse_failed', reason: 'case_no_mismatch', expected: target, found: foundNo }
  }
  const titleMatch = /<(?:td|span|div)[^>]*data-field=["']title["'][^>]*>\s*([^<]+?)\s*<\/(?:td|span|div)>/i.exec(text)
  return {
    state: 'ok',
    caseNo: foundNo,
    title: titleMatch ? titleMatch[1].trim() : '',
  }
}

/** 远端抓取（经 P14-W07 / A0552 集成目录配置；缺配置返回 integration_not_configured）。 */
export async function fetchOaCaseDetail(row, config = null, { transport = null } = {}) {
  if (!config || !config.siteUrl || (!config.hasCredentials && !transport)) {
    return { state: 'not_found', reason: 'integration_not_configured' }
  }
  if (typeof transport === 'function') {
    try {
      const resp = await transport(row)
      if (!resp || resp.ok === false) {
        return { state: resp?.authFailed ? 'auth_failed' : 'error', reason: resp?.reason || 'transport_failed' }
      }
      if (resp.html) {
        return extractOaDetailFromHtml(resp.html, row.caseNo)
      }
      return { state: 'ok', caseNo: row.caseNo, title: resp.title || row.title || '' }
    } catch (err) {
      return { state: 'error', reason: err instanceof Error ? err.message : String(err) }
    }
  }
  return { state: 'auth_failed', reason: 'playwright_fallback_not_configured' }
}

function normalizeOaRow(rawRow, idx, site = 'oa-default', account = 'local') {
  // 支持第二行表头对象或数组映射；保持案件编号前导零为字符串
  const caseNo = rawRow?.caseNo !== undefined && rawRow?.caseNo !== null ? String(rawRow.caseNo).trim() : ''
  const title = String(rawRow?.title ?? rawRow?.caseName ?? '').trim()
  const clientName = String(rawRow?.clientName ?? rawRow?.client ?? '').trim()
  const lawyerName = String(rawRow?.lawyerName ?? rawRow?.lawyer ?? '').trim()
  const lawyerIdNumber = String(rawRow?.lawyerIdNumber ?? '').trim()
  const rawCaseType = String(rawRow?.caseType ?? '').trim()
  const isAdvisory = /顾问|retainer|advisory/i.test(rawCaseType)
  const knownCaseType = ['civil_first', 'civil_second', 'criminal_first', 'administrative_first', 'nonlitigation', 'enforcement'].includes(rawCaseType)
  const caseType = isAdvisory ? '' : (knownCaseType ? rawCaseType : '')
  const externalKey = caseNo ? `oa:${site}:${account}:${caseNo}` : `oa:${site}:${account}:row-${idx + 1}`
  return {
    rowNo: Number(rawRow?.rowNo ?? idx + 1),
    caseNo,
    title: title || (caseNo ? `OA导入-${caseNo}` : ''),
    clientName,
    lawyerName,
    lawyerIdNumber,
    rawCaseType,
    caseType,
    isAdvisory,
    caseTypePending: !isAdvisory && !knownCaseType,
    amountText: rawRow?.amountText !== undefined ? String(rawRow.amountText) : '',
    externalKey,
  }
}

export function previewOaWorkbook(registry, workbookRows = [], { fileName = '', fileSha256 = '', site = 'oa-default', account = 'local' } = {}) {
  const db = registry.cases.db
  ensureOaSchema(db)
  if (!Array.isArray(workbookRows)) {
    throw new NamedApiError('validation_error', 'rows 必须为数组', 400)
  }
  const seenCaseNos = new Map()
  const lawyerByName = new Map()
  const rows = workbookRows.map((raw, idx) => {
    const cleaned = stripCredentials(raw)
    const r = normalizeOaRow(cleaned, idx, site, account)
    const missingFields = []
    if (!r.caseNo) missingFields.push('caseNo')
    if (!r.clientName) missingFields.push('clientName')
    const duplicateInFile = r.caseNo && seenCaseNos.has(r.caseNo)
    if (r.caseNo) seenCaseNos.set(r.caseNo, r.rowNo)
    let identityConflict = false
    if (r.lawyerName) {
      const prevId = lawyerByName.get(r.lawyerName)
      if (prevId && r.lawyerIdNumber && prevId !== r.lawyerIdNumber) identityConflict = true
      if (!prevId && r.lawyerIdNumber) lawyerByName.set(r.lawyerName, r.lawyerIdNumber)
    }
    const existing = db.prepare('SELECT * FROM oa_external_links WHERE external_key = ?').get(r.externalKey)
    return {
      ...r,
      actionHint: existing ? 'update' : (missingFields.length ? 'missing_fields' : (duplicateInFile ? 'duplicate' : 'create')),
      existingCaseId: existing?.case_id || '',
      missingFields,
      duplicateInFile,
      identityConflict,
    }
  })
  const sha = fileSha256 || createHash('sha256').update(JSON.stringify(rows), 'utf8').digest('hex')
  const sessionId = `oa_${randomUUID().slice(0, 12)}`
  const now = Date.now()
  db.prepare('INSERT INTO oa_import_sessions (id, file_name, file_sha256, rows_json, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(sessionId, String(fileName || ''), sha, JSON.stringify(rows), 'preview', now, now)
  return { sessionId, fileName, fileSha256: sha, status: 'preview', rows, total: rows.length }
}

function summarizeOa(results = [], total = 0) {
  const counts = { created: 0, updated: 0, skipped: 0, error: 0, cancelled: 0, not_found: 0, auth_failed: 0, parse_failed: 0, partial: 0 }
  for (const r of results) counts[r.state] = (counts[r.state] ?? 0) + 1
  const errTotal = counts.error + counts.not_found + counts.auth_failed + counts.parse_failed
  const doneTotal = counts.created + counts.updated + counts.skipped + errTotal + counts.cancelled + counts.partial
  let status = 'completed'
  if (counts.cancelled > 0 && counts.created + counts.updated === 0) status = 'cancelled'
  else if (total > 0 && errTotal + counts.cancelled === total) status = 'failed'
  else if (errTotal > 0 || counts.cancelled > 0 || counts.partial > 0) status = 'partial'
  return {
    total,
    countedTotal: doneTotal,
    created: counts.created,
    updated: counts.updated,
    skipped: counts.skipped,
    error: errTotal,
    cancelled: counts.cancelled,
    status,
  }
}

export async function confirmOaImport(registry, { sessionId, expectedFileSha = '', cancelAfter = -1, config = null, transport = null, conflictScan = null, onlyRetry = false } = {}) {
  const db = registry.cases.db
  ensureOaSchema(db)
  const session = db.prepare('SELECT * FROM oa_import_sessions WHERE id = ?').get(String(sessionId ?? ''))
  if (!session) throw new NamedApiError('not_found', `OA 导入会话不存在：${sessionId}`, 404)
  if (expectedFileSha && expectedFileSha !== session.file_sha256) {
    throw new NamedApiError('session_file_mismatch', '文件校验和与预览不一致', 409)
  }
  const rows = JSON.parse(session.rows_json || '[]')
  const existingResults = new Map(
    db.prepare('SELECT * FROM oa_import_results WHERE session_id = ?').all(session.id).map((r) => [r.row_no, r]),
  )

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]
    const prev = existingResults.get(row.rowNo)
    if (prev && (prev.state === 'created' || prev.state === 'updated' || prev.state === 'skipped')) continue
    if (onlyRetry && prev && !RETRYABLE_STATES.has(prev.state)) continue

    if (cancelAfter >= 0 && i >= cancelAfter) {
      db.prepare(`INSERT INTO oa_import_results (id, session_id, row_no, case_key, case_id, state, detail_json, updated_at)
        VALUES (?, ?, ?, ?, '', 'cancelled', ?, ?)
        ON CONFLICT(session_id, row_no) DO UPDATE SET state='cancelled', detail_json=excluded.detail_json, updated_at=excluded.updated_at`)
        .run(`oar_${randomUUID().slice(0, 8)}`, session.id, row.rowNo, row.externalKey, JSON.stringify({ reason: 'cancelled_by_user' }), Date.now())
      continue
    }

    if (row.missingFields?.length) {
      db.prepare(`INSERT INTO oa_import_results (id, session_id, row_no, case_key, case_id, state, detail_json, updated_at)
        VALUES (?, ?, ?, ?, '', 'error', ?, ?)
        ON CONFLICT(session_id, row_no) DO UPDATE SET state='error', detail_json=excluded.detail_json, updated_at=excluded.updated_at`)
        .run(`oar_${randomUUID().slice(0, 8)}`, session.id, row.rowNo, row.externalKey, JSON.stringify({ reason: 'missing_fields', fields: row.missingFields }), Date.now())
      continue
    }

    let remoteDetail = null
    if (transport || config) {
      remoteDetail = await fetchOaCaseDetail(row, config, { transport })
      if (remoteDetail.state !== 'ok' && remoteDetail.reason !== 'integration_not_configured') {
        db.prepare(`INSERT INTO oa_import_results (id, session_id, row_no, case_key, case_id, state, detail_json, updated_at)
          VALUES (?, ?, ?, ?, '', ?, ?, ?)
          ON CONFLICT(session_id, row_no) DO UPDATE SET state=excluded.state, detail_json=excluded.detail_json, updated_at=excluded.updated_at`)
          .run(`oar_${randomUUID().slice(0, 8)}`, session.id, row.rowNo, row.externalKey, remoteDetail.state, JSON.stringify(remoteDetail), Date.now())
        continue
      }
    }

    let conflictInfo = '未核'
    let conflictCandidates = []
    if (typeof conflictScan === 'function' && row.clientName) {
      try {
        const res = conflictScan({ name: row.clientName, role: 'CLIENT' })
        conflictCandidates = res?.hits || []
        conflictInfo = 'scanned'
      } catch {
        conflictInfo = '未核'
      }
    }

    const tx = !db.isTransaction
    if (tx) db.exec('BEGIN IMMEDIATE')
    try {
      const link = db.prepare('SELECT * FROM oa_external_links WHERE external_key = ?').get(row.externalKey)
      let state = 'created'
      let caseId = ''
      let clientId = ''

      if (link) {
        const curCase = registry.cases.get(link.case_id)
        if (curCase && Number(curCase.revision) !== Number(link.case_revision)) {
          throw new NamedApiError('revision_conflict', `案件 ${link.case_id} 已被人工修改`, 409)
        }
        caseId = link.case_id
        clientId = link.client_id
        state = row.duplicateInFile ? 'skipped' : 'updated'
      } else if (row.isAdvisory) {
        // 顾问类不造诉讼案，仅登记客户档案候选
        const cli = registry.clients.create({
          name: row.clientName,
          profile: { category: 'nonlit' },
        })
        clientId = cli.id
        db.prepare('INSERT INTO oa_external_links (external_key, case_id, client_id, case_no, case_revision, updated_at) VALUES (?, ?, ?, ?, 1, ?)')
          .run(row.externalKey, '', clientId, row.caseNo, Date.now())
        state = 'created'
      } else {
        const cli = registry.clients.create({
          name: row.clientName,
          profile: { category: 'litigation' },
        })
        clientId = cli.id
        const c = registry.cases.create({
          title: (remoteDetail?.title || row.title),
          caseNo: row.caseNo || null,
          party: row.clientName,
          owner: row.lawyerName || null,
          stage: 'intake',
        })
        caseId = c.id
        db.prepare('UPDATE cases SET case_type = ? WHERE id = ?').run(row.caseType || '', caseId)
        registry.cases.addParty({ caseId, name: row.clientName, role: 'CLIENT', clientId })
        db.prepare('INSERT INTO oa_external_links (external_key, case_id, client_id, case_no, case_revision, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(row.externalKey, caseId, clientId, row.caseNo, Number(c.revision ?? 1), Date.now())
        state = 'created'
      }

      const detail = {
        caseNo: row.caseNo,
        isAdvisory: row.isAdvisory,
        caseTypePending: row.caseTypePending,
        identityConflict: row.identityConflict,
        conflict: conflictInfo,
        conflictCandidatesCount: conflictCandidates.length,
        candidates: row.lawyerName ? [{ name: row.lawyerName, idNumber: row.lawyerIdNumber || 'UNKNOWN' }] : [],
        remoteState: remoteDetail?.state || 'local_only',
      }
      db.prepare(`INSERT INTO oa_import_results (id, session_id, row_no, case_key, case_id, state, detail_json, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(session_id, row_no) DO UPDATE SET case_id=excluded.case_id, state=excluded.state, detail_json=excluded.detail_json, updated_at=excluded.updated_at`)
        .run(`oar_${randomUUID().slice(0, 8)}`, session.id, row.rowNo, row.externalKey, caseId, state, JSON.stringify(detail), Date.now())
      if (tx) db.exec('COMMIT')
    } catch (error) {
      if (tx && db.isTransaction) { try { db.exec('ROLLBACK') } catch {} }
      db.prepare(`INSERT INTO oa_import_results (id, session_id, row_no, case_key, case_id, state, detail_json, updated_at)
        VALUES (?, ?, ?, ?, '', 'error', ?, ?)
        ON CONFLICT(session_id, row_no) DO UPDATE SET state='error', detail_json=excluded.detail_json, updated_at=excluded.updated_at`)
        .run(`oar_${randomUUID().slice(0, 8)}`, session.id, row.rowNo, row.externalKey, JSON.stringify({ reason: error.code || 'error', message: error.message }), Date.now())
    }
  }

  const allResults = db.prepare('SELECT * FROM oa_import_results WHERE session_id = ? ORDER BY row_no ASC').all(session.id)
    .map((r) => ({ ...r, detail: JSON.parse(r.detail_json || '{}') }))
  const summary = summarizeOa(allResults, rows.length)
  db.prepare('UPDATE oa_import_sessions SET status = ?, updated_at = ? WHERE id = ?')
    .run(summary.status, Date.now(), session.id)
  return { sessionId: session.id, ...summary, results: allResults }
}

export function getOaSession(registry, sessionId) {
  const db = registry.cases.db
  ensureOaSchema(db)
  const session = db.prepare('SELECT * FROM oa_import_sessions WHERE id = ?').get(String(sessionId ?? ''))
  if (!session) throw new NamedApiError('not_found', `OA 导入会话不存在：${sessionId}`, 404)
  const rows = JSON.parse(session.rows_json || '[]')
  const results = db.prepare('SELECT * FROM oa_import_results WHERE session_id = ? ORDER BY row_no ASC').all(session.id)
    .map((r) => ({ ...r, detail: JSON.parse(r.detail_json || '{}') }))
  return { sessionId: session.id, fileName: session.file_name, fileSha256: session.file_sha256, status: session.status, rows, results, ...summarizeOa(results, rows.length) }
}

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})

export function mountOa(ctx, registry, deps = {}) {
  ensureOaSchema(registry.cases.db)
  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases/oa${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return json(await handler(request))
      } catch (error) {
        if (error instanceof NamedApiError) {
          return json({ code: error.code, message: error.message, ...(error.extra ?? {}) }, error.status)
        }
        return json({ code: 'internal_error', message: error instanceof Error ? error.message : String(error) }, 500)
      }
    },
  }), `juscite-cases: /api/juscite-cases/oa${path}`)

  const readJson = async (req) => {
    const raw = await req.text()
    return raw.trim() ? JSON.parse(raw) : {}
  }

  route('/preview', ['POST'], async (req) => {
    const b = await readJson(req)
    return previewOaWorkbook(registry, b.rows || [], { fileName: b.fileName, fileSha256: b.fileSha256, site: b.site, account: b.account })
  })
  route('/confirm', ['POST'], async (req) => {
    const b = await readJson(req)
    return confirmOaImport(registry, {
      sessionId: b.sessionId,
      expectedFileSha: b.expectedFileSha || '',
      cancelAfter: Number.isInteger(b.cancelAfter) ? b.cancelAfter : -1,
      config: b.config || deps.config || null,
      transport: deps.transport || null,
      conflictScan: deps.conflictScan || null,
    })
  })
  route('/session', ['GET', 'HEAD'], (req) => getOaSession(registry, new URL(req.url).searchParams.get('id')))
  route('/cancel', ['POST'], async (req) => {
    const b = await readJson(req)
    const s = getOaSession(registry, b.sessionId)
    const db = registry.cases.db
    const doneRows = new Set(s.results.map((r) => r.row_no))
    for (const row of s.rows) {
      if (doneRows.has(row.rowNo)) continue
      db.prepare(`INSERT INTO oa_import_results (id, session_id, row_no, case_key, case_id, state, detail_json, updated_at)
        VALUES (?, ?, ?, ?, '', 'cancelled', ?, ?)`).run(`oar_${randomUUID().slice(0, 8)}`, s.sessionId, row.rowNo, row.externalKey, JSON.stringify({ reason: 'cancelled_by_user' }), Date.now())
    }
    const updated = getOaSession(registry, s.sessionId)
    db.prepare('UPDATE oa_import_sessions SET status = ?, updated_at = ? WHERE id = ?').run(updated.status, Date.now(), s.sessionId)
    return updated
  })
  route('/retry', ['POST'], async (req) => {
    const b = await readJson(req)
    return confirmOaImport(registry, {
      sessionId: b.sessionId,
      config: b.config || deps.config || null,
      transport: deps.transport || null,
      conflictScan: deps.conflictScan || null,
      onlyRetry: true,
    })
  })
}
