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
import { spawn } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { join, resolve, relative, dirname, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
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
    if (b && !Array.isArray(b.rows) && b.action) {
      return oaWorkflow.preview(b)
    }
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

  // ── P11-W54（A0420/A0480/A0482/A0483）：OA 自动化任务层 + 6 路由 + oa_lookup 工具 ──
  const oaWorkflow = deps.oaService || createOaService({
    db: registry.cases.db,
    registry,
    dataDir: deps.dataDir,
    keychain: deps.keychain || ctx.keychain,
    defineTool: deps.defineTool,
    defaultSiteConfig: deps.siteConfig || null,
    allowedAttachmentRoots: deps.allowedAttachmentRoots || null,
    cliScriptPath: deps.cliScriptPath || null,
    pythonBin: deps.pythonBin || null,
    maxConcurrent: deps.maxConcurrent ?? 2,
    maxQueue: deps.maxQueue ?? 16,
  })

  route('/jobs', ['GET', 'HEAD', 'POST'], async (req) => {
    if (req.method === 'POST') {
      const b = await readJson(req)
      return oaWorkflow.createJob(b)
    }
    const url = new URL(req.url)
    const id = url.searchParams.get('id')
    if (id) return oaWorkflow.getJob(id)
    return oaWorkflow.listJobs({
      caseId: url.searchParams.get('caseId') || undefined,
      retainerId: url.searchParams.get('retainerId') || undefined,
      status: url.searchParams.get('status') || undefined,
    })
  })
  route('/jobs/list', ['GET', 'HEAD'], (req) => {
    const url = new URL(req.url)
    return oaWorkflow.listJobs({
      caseId: url.searchParams.get('caseId') || undefined,
      retainerId: url.searchParams.get('retainerId') || undefined,
      status: url.searchParams.get('status') || undefined,
    })
  })
  route('/jobs/confirm', ['POST'], async (req) => {
    const b = await readJson(req)
    return oaWorkflow.confirmJob(b.id || b.jobId, b)
  })
  route('/jobs/cancel', ['POST'], async (req) => {
    const b = await readJson(req)
    return oaWorkflow.cancelJob(b.id || b.jobId)
  })

  // Dispose hook: kill any in-flight oa_cli.py child processes on plugin unload
  ctx.effect(() => () => { oaWorkflow.close() }, 'juscite-cases: oa workflow dispose')

  // Read-only model tool oa_lookup (on-request)
  if (typeof deps.defineTool === 'function' && ctx.tools?.register) {
    const tool = deps.defineTool({
      name: 'oa_lookup',
      description: '只读查询律所 OA 案号对应 GUID 候选或利冲候选（不会建卷、不修改合同、不提交外部系统）。',
      parameters: {
        action: { type: 'string', description: 'lookup-case-guid 或 conflict-check' },
        caseNo: { type: 'string', description: 'OA 案号' },
        query: { type: 'string', description: '利冲检索词' },
        site: { type: 'string', description: 'OA 站点标识' },
        caseId: { type: 'string', description: '案件 ID' },
        retainerId: { type: 'string', description: '委托合同 ID' },
      },
      execute: async (input = {}) => {
        const action = input.action === 'conflict-check' ? 'conflict-check' : 'lookup-case-guid'
        return oaWorkflow.preview({
          action,
          caseNo: input.caseNo,
          query: input.query,
          site: input.site,
          caseId: input.caseId,
          retainerId: input.retainerId,
        })
      },
    })
    ctx.effect(() => ctx.tools.register(tool), 'juscite-cases: tool oa_lookup')
  }
  return oaWorkflow
}

/* ═══════════════════════════════════════════════════════════════════════════
 * P11-W54（A0420 / A0480 / A0482 / A0483）：
 * 律所 OA 自动化任务层（确认快照/并发上限 2/取消杀进程树/重启中断恢复/
 * 三字段 expectedRevision CAS/附件最深绑定与越界拦截/cookies 站点账号隔离）。
 * 来源：element-templatesHybridSystem（MIT + 附加限制条款，见 packaging/assets-src/skills/law-firm-oa/LICENSE.txt）。
 * ═══════════════════════════════════════════════════════════════════════════ */

const OA_ACTIONS = new Set([
  'lookup-case-guid',
  'sync-fields',
  'create-draft',
  'stamp-archive',
  'open-oa',
  'conflict-check',
])
const KNOWN_OA_CASE_TYPES = new Set([
  'civil_first',
  'civil_second',
  'criminal_first',
  'administrative_first',
  'nonlitigation',
  'enforcement',
  'advisory',
])
const ACTIVE_OA_STATUSES = new Set(['queued', 'running'])
const THIS_DIR = dirname(fileURLToPath(import.meta.url))
const DEFAULT_OA_CLI = resolve(THIS_DIR, '..', '..', '..', 'packaging', 'assets-src', 'skills', 'law-firm-oa', 'scripts', 'oa_cli.py')

function scrubSecretsDeep(value, secretValues = []) {
  if (value === null || value === undefined) return value
  if (typeof value === 'string') {
    let out = value
    for (const s of secretValues) {
      if (typeof s === 'string' && s.length >= 4) out = out.split(s).join('[REDACTED]')
    }
    return out
  }
  if (Array.isArray(value)) return value.map((item) => scrubSecretsDeep(item, secretValues))
  if (typeof value === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(value)) {
      if (SECRET_KEYS.test(k) || /credentials/i.test(k)) continue
      out[k] = scrubSecretsDeep(v, secretValues)
    }
    return out
  }
  return value
}

function collectSecretValues(obj, out = []) {
  if (!obj) return out
  if (typeof obj === 'string') {
    const trimmed = obj.trim()
    if (trimmed.length >= 4) out.push(trimmed)
    return out
  }
  if (Array.isArray(obj)) {
    for (const item of obj) collectSecretValues(item, out)
    return out
  }
  if (typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      if (/account|username|domain|path|site/i.test(k) && !SECRET_KEYS.test(k)) continue
      collectSecretValues(v, out)
    }
  }
  return out
}

function sha256Json(obj) {
  return createHash('sha256').update(JSON.stringify(obj ?? {}), 'utf8').digest('hex')
}

function defaultPythonBin() {
  const shipped = join(dirname(process.execPath), 'resources', 'office-runtime', 'python', 'python.exe')
  if (existsSync(shipped)) return { cmd: shipped, args: [] }
  return process.platform === 'win32' ? { cmd: 'py', args: ['-X', 'utf8'] } : { cmd: 'python3', args: [] }
}

function killProcessTree(child) {
  if (!child || child.exitCode !== null || child.killed) return
  try {
    if (process.platform === 'win32' && child.pid) {
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    } else {
      child.kill('SIGTERM')
    }
  } catch {
    try { child.kill('SIGKILL') } catch {}
  }
}

export function ensureOaJobsSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS oa_jobs (
      id TEXT PRIMARY KEY,
      action TEXT NOT NULL,
      case_id TEXT NOT NULL DEFAULT '',
      retainer_id TEXT NOT NULL DEFAULT '',
      site TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      idempotency_key TEXT NOT NULL DEFAULT '',
      snapshot_hash TEXT NOT NULL DEFAULT '',
      snapshot_json TEXT NOT NULL DEFAULT '{}',
      payload_json TEXT NOT NULL DEFAULT '{}',
      progress_json TEXT NOT NULL DEFAULT '[]',
      receipt_json TEXT,
      error_json TEXT,
      fallback_mode TEXT NOT NULL DEFAULT '',
      pending_verify INTEGER NOT NULL DEFAULT 0,
      process_pid INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_oa_jobs_case ON oa_jobs(case_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_oa_jobs_status ON oa_jobs(status);
    CREATE INDEX IF NOT EXISTS idx_oa_jobs_idem ON oa_jobs(idempotency_key);
  `)
}

function safeRealPath(p) {
  try { return realpathSync(p) } catch { return resolve(p) }
}

function isPathInsideRoot(targetPath, rootPath) {
  if (!rootPath) return false
  const resolvedRoot = safeRealPath(rootPath)
  const resolvedTarget = safeRealPath(targetPath)
  const rel = relative(resolvedRoot, resolvedTarget)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

export function resolveDeepestAttachmentBinding(attachment = {}, knownBindings = []) {
  const targetPath = String(attachment.path || attachment.localPath || '').replace(/\\/g, '/')
  let best = null
  for (const b of knownBindings || []) {
    const folder = String(b.folderPath || b.root || '').replace(/\\/g, '/').replace(/\/+$/, '')
    if (!folder) continue
    if (targetPath === folder || targetPath.startsWith(`${folder}/`)) {
      if (!best || folder.length > best.folderPath.length) {
        best = {
          folderPath: folder,
          caseId: String(b.caseId || ''),
          retainerId: String(b.retainerId || ''),
          depth: folder.split('/').filter(Boolean).length,
        }
      }
    }
  }
  return best
}

export function createOaService({
  db,
  registry = null,
  dataDir = '',
  keychain = null,
  defaultSiteConfig = null,
  allowedAttachmentRoots = null,
  cliScriptPath = null,
  pythonBin = null,
  maxConcurrent = 2,
  maxQueue = 16,
  runner = null,
} = {}) {
  if (!db) throw new Error('createOaService requires db')
  ensureOaJobsSchema(db)

  // Crash/restart recovery: mirror workspace/video.js — mark stale active rows interrupted (never auto-resubmit).
  db.prepare(`UPDATE oa_jobs SET status = 'interrupted', error_json = ?, updated_at = ?, process_pid = NULL
    WHERE status IN ('queued', 'running')`).run(
    JSON.stringify({ code: 'process_interrupted', message: '进程重启，原在途任务已置中断，请核对 OA 后再决定是否重发' }),
    Date.now(),
  )

  const cliPath = cliScriptPath || DEFAULT_OA_CLI
  const pySpec = pythonBin || defaultPythonBin()
  const activeHandles = new Map() // jobId -> { child, cancelled, secretValues }
  const waitQueue = [] // [{ jobId, siteConfig, selections }]
  let runningCount = 0

  const safeParse = (s, fallback) => {
    try { return s ? JSON.parse(s) : fallback } catch { return fallback }
  }

  const rowToJob = (row) => {
    if (!row) return null
    return {
      id: row.id,
      action: row.action,
      caseId: row.case_id,
      retainerId: row.retainer_id,
      site: row.site,
      status: row.status,
      idempotencyKey: row.idempotency_key,
      snapshotHash: row.snapshot_hash,
      snapshot: safeParse(row.snapshot_json, {}),
      payload: safeParse(row.payload_json, {}),
      progress: safeParse(row.progress_json, []),
      receipt: safeParse(row.receipt_json, null),
      error: safeParse(row.error_json, null),
      fallbackMode: row.fallback_mode || '',
      pendingVerify: Boolean(row.pending_verify),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  const getJobRow = (id) => db.prepare('SELECT * FROM oa_jobs WHERE id = ?').get(String(id ?? ''))
  const getJob = (id) => {
    const row = getJobRow(id)
    if (!row) throw new NamedApiError('oa_job_not_found', `OA 任务不存在：${id}`, 404)
    return rowToJob(row)
  }

  const listJobs = ({ caseId, retainerId, status } = {}) => {
    const clauses = []
    const params = []
    if (caseId) { clauses.push('case_id = ?'); params.push(String(caseId)) }
    if (retainerId) { clauses.push('retainer_id = ?'); params.push(String(retainerId)) }
    if (status) { clauses.push('status = ?'); params.push(String(status)) }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    const rows = db.prepare(`SELECT * FROM oa_jobs ${where} ORDER BY created_at DESC`).all(...params)
    return {
      jobs: rows.map(rowToJob),
      runningCount,
      queuedCount: waitQueue.length,
      maxConcurrent,
      notice: '对外法院提交须在 OA/官方界面人工完成',
    }
  }

  const resolveSiteConfig = (inputSite = '', explicitConfig = null) => {
    if (explicitConfig && explicitConfig.siteUrl) return { site: inputSite || explicitConfig.site || 'default', ...explicitConfig }
    if (defaultSiteConfig && defaultSiteConfig.siteUrl) return { site: inputSite || defaultSiteConfig.site || 'default', ...defaultSiteConfig }
    return null
  }

  const loadRetainerRow = (retainerId) => {
    if (!retainerId) return null
    try { return db.prepare('SELECT * FROM contracts WHERE id = ?').get(String(retainerId)) } catch { return null }
  }

  const loadCaseRow = (caseId) => {
    if (!caseId) return null
    try { return db.prepare('SELECT * FROM cases WHERE id = ?').get(String(caseId)) } catch { return null }
  }

  const loadClientsByName = (name) => {
    if (!name) return []
    try {
      const all = registry?.clients?.list ? registry.clients.list({ limit: 500 }) : []
      return (Array.isArray(all) ? all : (all.clients || [])).filter((c) => String(c.name || '').trim() === String(name).trim())
    } catch {
      return []
    }
  }

  const loadCookiesForAccount = async (site, account) => {
    if (!keychain || typeof keychain.get !== 'function') return []
    const key = `oa.cookies.${site}.${account || 'default'}`
    try {
      const raw = await keychain.get(key)
      if (!raw) return []
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  }

  const saveCookiesForAccount = async (site, account, cookies) => {
    if (!keychain || typeof keychain.set !== 'function' || !Array.isArray(cookies)) return
    const key = `oa.cookies.${site}.${account || 'default'}`
    const safe = cookies.map((c) => ({
      name: String(c.name || ''),
      value: String(c.value || ''),
      domain: String(c.domain || ''),
      path: String(c.path || '/'),
      secure: Boolean(c.secure),
    })).filter((c) => c.name && c.domain)
    try { await keychain.set(key, JSON.stringify(safe)) } catch {}
  }

  const loadCredentials = async (site) => {
    if (!keychain || typeof keychain.get !== 'function') return {}
    try {
      const raw = await keychain.get(`oa.${site}`)
      if (!raw) return {}
      return typeof raw === 'string' ? JSON.parse(raw) : (raw || {})
    } catch {
      return {}
    }
  }

  const validateAttachments = (attachments = [], { caseId = '', retainerId = '', bindings = [], roots = null } = {}) => {
    const checkRoots = Array.isArray(roots) && roots.length > 0
      ? roots
      : (Array.isArray(allowedAttachmentRoots) && allowedAttachmentRoots.length > 0
        ? allowedAttachmentRoots
        : (dataDir ? [dataDir] : []))
    const issues = []
    const accepted = []
    for (const att of Array.isArray(attachments) ? attachments : []) {
      const rawPath = String(att.path || att.localPath || '')
      if (rawPath && (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(rawPath) || (checkRoots.length > 0 && !checkRoots.some((r) => isPathInsideRoot(rawPath, r))))) {
        issues.push({ fid: att.fid || '', name: att.name || rawPath, code: 'path_outside_root', message: '附件路径越界，已拒绝外带' })
        continue
      }
      const deepest = Array.isArray(bindings) && bindings.length > 0 ? resolveDeepestAttachmentBinding(att, bindings) : null
      if (deepest) {
        if ((retainerId && deepest.retainerId && deepest.retainerId !== retainerId) || (caseId && deepest.caseId && deepest.caseId !== caseId)) {
          issues.push({ fid: att.fid || '', name: att.name || rawPath, code: 'cross_retainer_attachment', deepest, message: '跨委托/跨案附件，已阻止混传' })
          continue
        }
      }
      if (att.retainerId && retainerId && String(att.retainerId) !== String(retainerId)) {
        issues.push({ fid: att.fid || '', name: att.name || rawPath, code: 'cross_retainer_attachment', message: '附件归属其他委托，已拒绝' })
        continue
      }
      if (att.caseId && caseId && String(att.caseId) !== String(caseId)) {
        issues.push({ fid: att.fid || '', name: att.name || rawPath, code: 'cross_case_attachment', message: '附件归属其他案件，已拒绝' })
        continue
      }
      accepted.push({
        fid: String(att.fid || ''),
        name: String(att.name || ''),
        revision: att.revision ?? null,
        path: rawPath,
        deepestBinding: deepest,
      })
    }
    return { ok: issues.length === 0, accepted, issues }
  }

  /** Read-only preview: NEVER writes to SQLite! */
  const preview = (input = {}) => {
    const action = String(input.action || '').trim()
    if (!OA_ACTIONS.has(action)) {
      throw new NamedApiError('invalid_oa_action', `不支持的 OA 动作：${action}`, 400)
    }
    const retainer = loadRetainerRow(input.retainerId)
    const caseRow = loadCaseRow(input.caseId || retainer?.case_id)
    const missingFields = []
    const fieldSources = {}

    const rawCaseType = String(input.caseType ?? caseRow?.case_type ?? '').trim()
    const caseTypeUnknown = action === 'create-draft' && (!rawCaseType || !KNOWN_OA_CASE_TYPES.has(rawCaseType))
    if (caseTypeUnknown) missingFields.push('caseType')

    const clientName = String(input.clientName ?? caseRow?.party ?? '').trim()
    if (action === 'create-draft' && !clientName) missingFields.push('clientName')
    const clientCandidates = Array.isArray(input.clientCandidates)
      ? input.clientCandidates
      : loadClientsByName(clientName)
    const requiresClientSelection = action === 'create-draft' && clientCandidates.length > 1 && !input.selectedClientId

    const caseNo = String(input.caseNo ?? retainer?.law_firm_oa_case_number ?? caseRow?.case_no ?? '').trim()
    fieldSources.caseNo = input.caseNo !== undefined ? 'input' : (retainer?.law_firm_oa_case_number ? 'retainer' : (caseRow?.case_no ? 'case' : 'missing'))
    fieldSources.clientName = input.clientName !== undefined ? 'input' : (caseRow?.party ? 'case' : 'missing')
    fieldSources.caseType = input.caseType !== undefined ? 'input' : (caseRow?.case_type ? 'case' : 'missing')

    const attCheck = action === 'stamp-archive' || action === 'open-oa'
      ? validateAttachments(input.attachments || [], {
          caseId: String(input.caseId || caseRow?.id || ''),
          retainerId: String(input.retainerId || retainer?.id || ''),
          bindings: input.bindings || [],
          roots: input.allowedRoots || null,
        })
      : { ok: true, accepted: (input.attachments || []).map((a) => ({ fid: a.fid || '', name: a.name || '', revision: a.revision ?? null })), issues: [] }

    const requiresRevisionSelection = Boolean(action === 'open-oa' && input.latestFinal && !input.selectedRevision)
    const guidCandidates = Array.isArray(input.guidCandidates) ? input.guidCandidates : []
    const requiresGuidSelection = (action === 'sync-fields' || action === 'lookup-case-guid') && guidCandidates.length > 1 && !input.selectedGuid

    const snapshot = scrubSecretsDeep({
      action,
      caseId: String(input.caseId || caseRow?.id || ''),
      retainerId: String(input.retainerId || retainer?.id || ''),
      retainerRevision: retainer?.revision ?? null,
      caseNo,
      title: String(input.title ?? retainer?.title ?? caseRow?.title ?? ''),
      clientName,
      caseType: caseTypeUnknown ? '' : rawCaseType,
      selectedClientId: input.selectedClientId || '',
      selectedGuid: input.selectedGuid || '',
      selectedRevision: input.selectedRevision ?? null,
      owner: String(input.owner ?? caseRow?.owner ?? ''),
      fixedAmount: retainer?.fixed_amount ?? '',
      riskRate: retainer?.risk_rate ?? '',
      fieldSources,
      missingFields,
      requiresCaseTypeSelection: caseTypeUnknown,
      requiresClientSelection,
      requiresGuidSelection,
      requiresRevisionSelection,
      clientCandidates: clientCandidates.map((c) => ({ id: c.id, name: c.name, idNumber: c.id_number || c.idNumber || c.profile?.idNumber || '' })),
      guidCandidates,
      attachments: attCheck.accepted,
      attachmentIssues: attCheck.issues,
      lookupOnly: action === 'lookup-case-guid' || action === 'sync-fields',
      autoCleared: action === 'conflict-check' ? false : undefined,
      conflictCandidates: action === 'conflict-check' ? (input.conflictCandidates || []) : undefined,
      oaCurrent: retainer ? {
        law_firm_oa_url: retainer.law_firm_oa_url,
        law_firm_oa_case_number: retainer.law_firm_oa_case_number,
        law_firm_oa_guid: retainer.law_firm_oa_guid,
        revision: retainer.revision,
      } : null,
      notice: '对外法院提交须在 OA/官方界面人工完成',
    })
    return {
      ok: attCheck.ok,
      snapshot,
      snapshotHash: sha256Json(snapshot),
      readOnly: true,
      dbMutated: false,
      notice: '对外法院提交须在 OA/官方界面人工完成',
    }
  }

  /** Atomic CAS write for the 3 contract OA fields (A0480). */
  const applyContractOaFieldsCas = ({ retainerId, expectedRevision, oaUrl, oaCaseNumber, oaGuid, fillEmptyOnly = false }) => {
    const cur = loadRetainerRow(retainerId)
    if (!cur) throw new NamedApiError('retainer_not_found', `委托合同不存在：${retainerId}`, 404)
    if (expectedRevision !== undefined && Number(cur.revision) !== Number(expectedRevision)) {
      throw new NamedApiError('revision_conflict', `委托合同版本冲突：当前 r${cur.revision}，期望 r${expectedRevision}`, 409, { currentRevision: cur.revision })
    }
    const targetRev = expectedRevision !== undefined ? Number(expectedRevision) : Number(cur.revision)
    const now = Date.now()
    const sql = fillEmptyOnly
      ? `UPDATE contracts SET
          law_firm_oa_url = CASE WHEN TRIM(law_firm_oa_url) = '' THEN ? ELSE law_firm_oa_url END,
          law_firm_oa_case_number = CASE WHEN TRIM(law_firm_oa_case_number) = '' THEN ? ELSE law_firm_oa_case_number END,
          law_firm_oa_guid = CASE WHEN TRIM(law_firm_oa_guid) = '' THEN ? ELSE law_firm_oa_guid END,
          revision = revision + 1,
          updated_at = ?
         WHERE id = ? AND revision = ?`
      : `UPDATE contracts SET
          law_firm_oa_url = ?,
          law_firm_oa_case_number = ?,
          law_firm_oa_guid = ?,
          revision = revision + 1,
          updated_at = ?
         WHERE id = ? AND revision = ?`
    const res = db.prepare(sql).run(
      String(oaUrl ?? cur.law_firm_oa_url ?? ''),
      String(oaCaseNumber ?? cur.law_firm_oa_case_number ?? ''),
      String(oaGuid ?? cur.law_firm_oa_guid ?? ''),
      now,
      retainerId,
      targetRev,
    )
    if (Number(res.changes) !== 1) {
      throw new NamedApiError('revision_conflict', '委托合同已被人工修改，拒绝覆盖', 409)
    }
    return loadRetainerRow(retainerId)
  }

  const createJob = (input = {}) => {
    const action = String(input.action || '').trim()
    if (!OA_ACTIONS.has(action)) {
      throw new NamedApiError('invalid_oa_action', `不支持的 OA 动作：${action}`, 400)
    }
    const siteCfg = resolveSiteConfig(input.site, input.siteConfig)
    if (!siteCfg && !runner) {
      throw new NamedApiError('oa_site_unconfigured', '未配置律所 OA 站点，拒绝创建空任务', 409, { error: 'oa_site_unconfigured' })
    }
    const prev = preview(input)
    if (action === 'stamp-archive' && prev.snapshot.attachmentIssues.length > 0 && !input.allowPartial) {
      throw new NamedApiError(prev.snapshot.attachmentIssues[0].code, prev.snapshot.attachmentIssues[0].message, 400, {
        attachmentIssues: prev.snapshot.attachmentIssues,
      })
    }
    const id = `oaj_${randomUUID().slice(0, 12)}`
    const now = Date.now()
    const site = String(input.site || siteCfg?.site || 'default')
    const idempotencyKey = String(input.idempotencyKey || `${action}:${prev.snapshot.caseId || ''}:${prev.snapshot.caseNo || ''}:${prev.snapshotHash.slice(0, 16)}`)
    const scrubbedPayload = scrubSecretsDeep(input)
    db.prepare(`INSERT INTO oa_jobs (
      id, action, case_id, retainer_id, site, status, idempotency_key, snapshot_hash,
      snapshot_json, payload_json, progress_json, receipt_json, error_json, fallback_mode,
      pending_verify, process_pid, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 'waiting_confirm', ?, ?, ?, ?, '[]', NULL, NULL, '', 0, NULL, ?, ?)`).run(
      id, action, prev.snapshot.caseId, prev.snapshot.retainerId, site, idempotencyKey,
      prev.snapshotHash, JSON.stringify(prev.snapshot), JSON.stringify(scrubbedPayload), now, now,
    )
    return { ok: true, job: getJob(id) }
  }

  const updateJob = (id, patch = {}, secretValues = []) => {
    const sets = ['updated_at = ?']
    const params = [Date.now()]
    if (patch.status !== undefined) { sets.push('status = ?'); params.push(patch.status) }
    if (patch.progress !== undefined) { sets.push('progress_json = ?'); params.push(JSON.stringify(scrubSecretsDeep(patch.progress, secretValues))) }
    if (patch.receipt !== undefined) { sets.push('receipt_json = ?'); params.push(patch.receipt === null ? null : JSON.stringify(scrubSecretsDeep(patch.receipt, secretValues))) }
    if (patch.error !== undefined) { sets.push('error_json = ?'); params.push(patch.error === null ? null : JSON.stringify(scrubSecretsDeep(patch.error, secretValues))) }
    if (patch.fallbackMode !== undefined) { sets.push('fallback_mode = ?'); params.push(String(patch.fallbackMode || '')) }
    if (patch.pendingVerify !== undefined) { sets.push('pending_verify = ?'); params.push(patch.pendingVerify ? 1 : 0) }
    if (patch.processPid !== undefined) { sets.push('process_pid = ?'); params.push(patch.processPid) }
    params.push(id)
    db.prepare(`UPDATE oa_jobs SET ${sets.join(', ')} WHERE id = ?`).run(...params)
  }

  const executeOne = async (jobId, opts = {}) => {
    const row = getJobRow(jobId)
    if (!row || row.status === 'cancelled') return
    const job = rowToJob(row)
    const siteCfg = resolveSiteConfig(job.site, opts.siteConfig)
    const credentials = await loadCredentials(job.site)
    const secretValues = collectSecretValues(credentials)
    const progress = Array.isArray(job.progress) ? [...job.progress] : []

    updateJob(jobId, { status: 'running', progress }, secretValues)

    try {
      let result
      if (typeof runner === 'function') {
        result = await runner({
          job,
          siteConfig: siteCfg,
          credentials,
          emitProgress: (ev) => {
            progress.push(scrubSecretsDeep(ev, secretValues))
            updateJob(jobId, { progress }, secretValues)
          },
          onPid: (pid) => updateJob(jobId, { processPid: pid }, secretValues),
          registerHandle: (handle) => activeHandles.set(jobId, { ...handle, secretValues }),
        })
      } else {
        const account = credentials.account || credentials.username || 'default'
        const cookies = await loadCookiesForAccount(job.site, account)
        const stdinPayload = JSON.stringify({
          action: job.action,
          payload: {
            ...job.payload,
            snapshot: job.snapshot,
            idempotencyKey: job.idempotencyKey,
            siteUrl: siteCfg?.siteUrl || '',
            cookies,
            mode: opts.mode || job.fallbackMode || job.payload?.mode || 'http',
          },
          credentials,
          timeoutMs: Number(opts.timeoutMs || job.payload?.timeoutMs || 30000),
        })
        result = await new Promise((resolvePromise) => {
          const child = spawn(pySpec.cmd, [...pySpec.args, cliPath], {
            windowsHide: true,
            stdio: ['pipe', 'pipe', 'pipe'],
          })
          const handle = { child, cancelled: false, secretValues }
          activeHandles.set(jobId, handle)
          updateJob(jobId, { processPid: child.pid ?? null }, secretValues)
          let buf = ''
          let lastLine = null
          let stderr = ''
          child.stdout.on('data', (chunk) => {
            buf += chunk.toString('utf8')
            const lines = buf.split(/\r?\n/)
            buf = lines.pop() ?? ''
            for (const line of lines) {
              const trimmed = line.trim()
              if (!trimmed) continue
              try {
                const parsed = JSON.parse(trimmed)
                lastLine = parsed
                if (parsed.stage) {
                  progress.push(scrubSecretsDeep(parsed, secretValues))
                  updateJob(jobId, { progress }, secretValues)
                }
              } catch {}
            }
          })
          child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8') })
          child.on('error', (err) => {
            resolvePromise({ status: 'failed', error: 'oa_cli_spawn_failed', message: err.message })
          })
          child.on('close', () => {
            if (buf.trim()) {
              try { lastLine = JSON.parse(buf.trim()) } catch {}
            }
            if (handle.cancelled) {
              resolvePromise({ status: 'cancelled', reason: 'cancelled_by_user' })
              return
            }
            resolvePromise(lastLine || { status: 'failed', error: 'oa_cli_no_output', message: stderr.slice(-300) })
          })
          try {
            child.stdin.write(stdinPayload)
            child.stdin.end()
          } catch {}
        })
        if (result?.cookies && Array.isArray(result.cookies)) {
          await saveCookiesForAccount(job.site, account, result.cookies)
        }
      }

      const handle = activeHandles.get(jobId)
      if (handle?.cancelled || getJobRow(jobId)?.status === 'cancelled') {
        updateJob(jobId, { status: 'cancelled', processPid: null, error: { code: 'cancelled_by_user', message: '任务已取消' } }, secretValues)
        return
      }

      if (result?.status === 'cancelled') {
        updateJob(jobId, {
          status: result.pendingVerify ? 'pending_verify' : 'cancelled',
          pendingVerify: Boolean(result.pendingVerify),
          processPid: null,
          error: { code: result.reason || 'cancelled', message: result.message || '任务已取消或超时' },
        }, secretValues)
        return
      }

      if (result?.pendingVerify) {
        updateJob(jobId, {
          status: 'pending_verify',
          pendingVerify: true,
          processPid: null,
          receipt: result.receipt || null,
          error: { code: result.error || 'pending_verify', message: '响应不明，已标待核，严禁自动重发整链' },
        }, secretValues)
        return
      }

      if (result?.status === 'done') {
        // sync-fields: write 3 fields ONLY after confirmation via atomic expectedRevision CAS
        if (job.action === 'sync-fields' && job.retainerId && opts.applyFields !== false) {
          const pickedGuid = opts.selectedGuid || job.snapshot.selectedGuid
            || (Array.isArray(result.candidates) && result.candidates.length === 1 ? result.candidates[0].guid : '')
          if (Array.isArray(result.candidates) && result.candidates.length > 1 && !opts.selectedGuid && !job.snapshot.selectedGuid) {
            updateJob(jobId, {
              status: 'waiting_confirm',
              processPid: null,
              receipt: { lookupOnly: true, candidates: result.candidates, hitCount: result.candidates.length },
            }, secretValues)
            return
          }
          if (pickedGuid || opts.oaUrl || opts.oaCaseNumber) {
            try {
              const updated = applyContractOaFieldsCas({
                retainerId: job.retainerId,
                expectedRevision: opts.expectedRevision ?? job.snapshot.retainerRevision,
                oaUrl: opts.oaUrl ?? result.oaUrl ?? `${siteCfg?.siteUrl || ''}/case/${pickedGuid}`,
                oaCaseNumber: opts.oaCaseNumber ?? job.snapshot.caseNo,
                oaGuid: pickedGuid,
                fillEmptyOnly: Boolean(opts.fillEmptyOnly),
              })
              updateJob(jobId, {
                status: 'done',
                processPid: null,
                receipt: { ...(result.receipt || {}), contractUpdated: true, contractRevision: updated.revision, guid: pickedGuid },
              }, secretValues)
              return
            } catch (casErr) {
              updateJob(jobId, {
                status: 'failed',
                processPid: null,
                error: { code: casErr.code || 'revision_conflict', message: casErr.message, status: casErr.status || 409 },
              }, secretValues)
              return
            }
          }
        }
        updateJob(jobId, {
          status: 'done',
          processPid: null,
          receipt: scrubSecretsDeep(result.receipt || result, secretValues),
          error: null,
        }, secretValues)
        return
      }

      // Failed — check pre-submit login failure for PW fallback
      const fallbackMode = result?.preSubmit && result?.fallback === 'playwright' ? 'playwright' : ''
      updateJob(jobId, {
        status: 'failed',
        processPid: null,
        fallbackMode,
        error: scrubSecretsDeep({
          code: result?.error || 'oa_job_failed',
          message: result?.message || 'OA 任务执行失败',
          manualScanRequired: Boolean(result?.manualScanRequired),
          items: result?.items,
        }, secretValues),
      }, secretValues)
    } catch (err) {
      updateJob(jobId, {
        status: 'failed',
        processPid: null,
        error: { code: err.code || 'oa_runtime_error', message: scrubSecretsDeep(err.message, secretValues) },
      }, secretValues)
    } finally {
      activeHandles.delete(jobId)
    }
  }

  const pump = () => {
    while (runningCount < maxConcurrent && waitQueue.length > 0) {
      const next = waitQueue.shift()
      const row = getJobRow(next.jobId)
      if (!row || row.status === 'cancelled') continue
      runningCount += 1
      executeOne(next.jobId, next.opts)
        .finally(() => {
          runningCount -= 1
          pump()
        })
    }
  }

  const confirmJob = async (jobId, opts = {}) => {
    const job = getJob(jobId)
    if (opts.expectedSnapshotHash && opts.expectedSnapshotHash !== job.snapshotHash) {
      throw new NamedApiError('snapshot_stale', '确认快照已失效（内容已变更），请重新预览确认', 409)
    }
    if (job.status === 'done' || job.status === 'cancelled') {
      return { ok: true, job, duplicate: true }
    }
    if (job.status === 'pending_verify') {
      throw new NamedApiError('pending_verify_locked', '任务结果待核（pending_verify），禁止盲目重发整链', 409)
    }
    if (job.snapshot.requiresCaseTypeSelection && !opts.selectedCaseType) {
      throw new NamedApiError('case_type_selection_required', '未知案型必须由律师显式选择，不得默认民事', 400)
    }
    if (job.snapshot.requiresClientSelection && !opts.selectedClientId) {
      throw new NamedApiError('client_selection_required', '存在多个同名客户，必须由律师显式选择，不得取首行', 400)
    }
    if (job.snapshot.requiresRevisionSelection && !opts.selectedRevision) {
      throw new NamedApiError('revision_selection_required', '请显式选择本次上传的文书 revision', 400)
    }
    if (job.action === 'create-draft' && job.idempotencyKey) {
      const dup = db.prepare(`SELECT * FROM oa_jobs WHERE id != ? AND idempotency_key = ? AND status IN ('done', 'pending_verify') LIMIT 1`).get(job.id, job.idempotencyKey)
      if (dup) {
        return { ok: true, job: rowToJob(dup), deduplicated: true, message: '检测到同案号已存在草稿或待核记录，未重复发送第二草稿' }
      }
    }
    if (job.status === 'queued' || job.status === 'running') {
      return { ok: true, job, alreadyActive: true }
    }
    if (waitQueue.length >= maxQueue) {
      throw new NamedApiError('oa_queue_full', `OA 任务队列已满（上限 ${maxQueue}），请稍后再试`, 429)
    }
    updateJob(job.id, { status: 'queued' })
    waitQueue.push({ jobId: job.id, opts })
    pump()
    return { ok: true, job: getJob(job.id), runningCount, queuedCount: waitQueue.length }
  }

  const cancelJob = (jobId) => {
    const job = getJob(jobId)
    if (job.status === 'done' || job.status === 'failed' || job.status === 'cancelled') {
      return { ok: true, job, alreadyTerminal: true }
    }
    const qIdx = waitQueue.findIndex((item) => item.jobId === job.id)
    if (qIdx >= 0) {
      waitQueue.splice(qIdx, 1)
      updateJob(job.id, { status: 'cancelled', processPid: null, error: { code: 'cancelled_by_user', message: '已从队列移除取消' } })
      return { ok: true, job: getJob(job.id), removedFromQueue: true }
    }
    const handle = activeHandles.get(job.id)
    if (handle) {
      handle.cancelled = true
      if (handle.cancel) { try { handle.cancel() } catch {} }
      if (handle.child) killProcessTree(handle.child)
    }
    updateJob(job.id, { status: 'cancelled', processPid: null, error: { code: 'cancelled_by_user', message: '已终止运行中任务' } })
    return { ok: true, job: getJob(job.id), killedRunning: Boolean(handle) }
  }

  const close = () => {
    waitQueue.length = 0
    for (const [id, handle] of activeHandles.entries()) {
      handle.cancelled = true
      if (handle.cancel) { try { handle.cancel() } catch {} }
      if (handle.child) killProcessTree(handle.child)
      updateJob(id, { status: 'interrupted', processPid: null, error: { code: 'service_closed', message: '插件卸载，已终止在途 OA 进程' } })
    }
    activeHandles.clear()
  }

  return {
    preview,
    createJob,
    confirmJob,
    cancelJob,
    getJob,
    listJobs,
    applyContractOaFieldsCas,
    resolveDeepestAttachmentBinding,
    validateAttachments,
    close,
    stats: () => ({ runningCount, queuedCount: waitQueue.length, maxConcurrent }),
  }
}
