/**
 * @juscite/dsh-cases — OA automation workflow preview, job creation, bounded queue
 * execution (max 2 concurrent), child-process CLI runner, confirmation, and cancellation.
 */
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { NamedApiError, trimStr } from '../shared.js'
import {
  KNOWN_OA_CASE_TYPES,
  OA_ACTIONS,
  OA_NOTICE,
  applyContractOaFieldsCas,
  collectSecretValues,
  getJob,
  getJobRow,
  killProcessTree,
  loadCaseRow,
  loadClientsByName,
  loadCookiesForAccount,
  loadCredentials,
  loadRetainerRow,
  resolveSiteConfig,
  rowToJob,
  saveCookiesForAccount,
  scrubSecretsDeep,
  sha256Json,
  updateJob,
  validateAttachments,
} from './oa-jobs-store.js'

function buildPreviewInputs(svc, input, action, retainer, caseRow) {
  const missingFields = []
  const rawCaseType = trimStr(input.caseType ?? caseRow?.case_type)
  const caseTypeUnknown = action === 'create-draft' && (!rawCaseType || !KNOWN_OA_CASE_TYPES.has(rawCaseType))
  if (caseTypeUnknown) missingFields.push('caseType')
  const clientName = trimStr(input.clientName ?? caseRow?.party)
  if (action === 'create-draft' && !clientName) missingFields.push('clientName')
  const clientCandidates = Array.isArray(input.clientCandidates) ? input.clientCandidates : loadClientsByName(svc.registry, clientName)
  const caseNo = trimStr(input.caseNo ?? retainer?.law_firm_oa_case_number ?? caseRow?.case_no)
  const fieldSources = {
    caseNo: input.caseNo !== undefined ? 'input' : (retainer?.law_firm_oa_case_number ? 'retainer' : (caseRow?.case_no ? 'case' : 'missing')),
    clientName: input.clientName !== undefined ? 'input' : (caseRow?.party ? 'case' : 'missing'),
    caseType: input.caseType !== undefined ? 'input' : (caseRow?.case_type ? 'case' : 'missing'),
  }
  const attCheck = action === 'stamp-archive' || action === 'open-oa'
    ? validateAttachments(svc, input.attachments || [], {
      caseId: String(input.caseId || caseRow?.id || ''),
      retainerId: String(input.retainerId || retainer?.id || ''),
      bindings: input.bindings || [],
      roots: input.allowedRoots || null,
    })
    : { ok: true, accepted: (input.attachments || []).map((a) => ({ fid: a.fid || '', name: a.name || '', revision: a.revision ?? null })), issues: [] }
  return { missingFields, rawCaseType, caseTypeUnknown, clientName, clientCandidates, caseNo, fieldSources, attCheck }
}

/** Read-only preview: NEVER writes to SQLite! */
export function previewOaAction(svc, input = {}) {
  const action = trimStr(input.action)
  if (!OA_ACTIONS.has(action)) throw new NamedApiError('invalid_oa_action', `不支持的 OA 动作：${action}`, 400)
  const retainer = loadRetainerRow(svc.db, input.retainerId)
  const caseRow = loadCaseRow(svc.db, input.caseId || retainer?.case_id)
  const f = buildPreviewInputs(svc, input, action, retainer, caseRow)
  const guidCandidates = Array.isArray(input.guidCandidates) ? input.guidCandidates : []
  const snapshot = scrubSecretsDeep({
    action,
    caseId: String(input.caseId || caseRow?.id || ''),
    retainerId: String(input.retainerId || retainer?.id || ''),
    retainerRevision: retainer?.revision ?? null,
    caseNo: f.caseNo,
    title: String(input.title ?? retainer?.title ?? caseRow?.title ?? ''),
    clientName: f.clientName,
    caseType: f.caseTypeUnknown ? '' : f.rawCaseType,
    selectedClientId: input.selectedClientId || '',
    selectedGuid: input.selectedGuid || '',
    selectedRevision: input.selectedRevision ?? null,
    owner: String(input.owner ?? caseRow?.owner ?? ''),
    fixedAmount: retainer?.fixed_amount ?? '',
    riskRate: retainer?.risk_rate ?? '',
    fieldSources: f.fieldSources,
    missingFields: f.missingFields,
    requiresCaseTypeSelection: f.caseTypeUnknown,
    requiresClientSelection: action === 'create-draft' && f.clientCandidates.length > 1 && !input.selectedClientId,
    requiresGuidSelection: (action === 'sync-fields' || action === 'lookup-case-guid') && guidCandidates.length > 1 && !input.selectedGuid,
    requiresRevisionSelection: Boolean(action === 'open-oa' && input.latestFinal && !input.selectedRevision),
    clientCandidates: f.clientCandidates.map((c) => ({ id: c.id, name: c.name, idNumber: c.id_number || c.idNumber || c.profile?.idNumber || '' })),
    guidCandidates,
    attachments: f.attCheck.accepted,
    attachmentIssues: f.attCheck.issues,
    lookupOnly: action === 'lookup-case-guid' || action === 'sync-fields',
    autoCleared: action === 'conflict-check' ? false : undefined,
    conflictCandidates: action === 'conflict-check' ? (input.conflictCandidates || []) : undefined,
    oaCurrent: retainer ? {
      law_firm_oa_url: retainer.law_firm_oa_url, law_firm_oa_case_number: retainer.law_firm_oa_case_number,
      law_firm_oa_guid: retainer.law_firm_oa_guid, revision: retainer.revision,
    } : null,
    notice: OA_NOTICE,
  })
  return { ok: f.attCheck.ok, snapshot, snapshotHash: sha256Json(snapshot), readOnly: true, dbMutated: false, notice: OA_NOTICE }
}

export function createOaJob(svc, input = {}) {
  const action = trimStr(input.action)
  if (!OA_ACTIONS.has(action)) throw new NamedApiError('invalid_oa_action', `不支持的 OA 动作：${action}`, 400)
  const siteCfg = resolveSiteConfig(svc.defaultSiteConfig, input.site, input.siteConfig)
  if (!siteCfg && !svc.runner) {
    throw new NamedApiError('oa_site_unconfigured', '未配置律所 OA 站点，拒绝创建空任务', 409, { error: 'oa_site_unconfigured' })
  }
  const prev = previewOaAction(svc, input)
  if (action === 'stamp-archive' && prev.snapshot.attachmentIssues.length > 0 && !input.allowPartial) {
    throw new NamedApiError(prev.snapshot.attachmentIssues[0].code, prev.snapshot.attachmentIssues[0].message, 400, {
      attachmentIssues: prev.snapshot.attachmentIssues,
    })
  }
  const id = `oaj_${randomUUID().slice(0, 12)}`
  const now = Date.now()
  const site = String(input.site || siteCfg?.site || 'default')
  const idempotencyKey = String(input.idempotencyKey || `${action}:${prev.snapshot.caseId || ''}:${prev.snapshot.caseNo || ''}:${prev.snapshotHash.slice(0, 16)}`)
  svc.db.prepare(`INSERT INTO oa_jobs (
    id, action, case_id, retainer_id, site, status, idempotency_key, snapshot_hash,
    snapshot_json, payload_json, progress_json, receipt_json, error_json, fallback_mode,
    pending_verify, process_pid, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, 'waiting_confirm', ?, ?, ?, ?, '[]', NULL, NULL, '', 0, NULL, ?, ?)`).run(
    id, action, prev.snapshot.caseId, prev.snapshot.retainerId, site, idempotencyKey,
    prev.snapshotHash, JSON.stringify(prev.snapshot), JSON.stringify(scrubSecretsDeep(input)), now, now,
  )
  return { ok: true, job: getJob(svc.db, id) }
}

async function runViaPythonCli(svc, job, siteCfg, credentials, opts, progress, secretValues) {
  const account = credentials.account || credentials.username || 'default'
  const cookies = await loadCookiesForAccount(svc.keychain, job.site, account)
  const stdinPayload = JSON.stringify({
    action: job.action,
    payload: {
      ...job.payload, snapshot: job.snapshot, idempotencyKey: job.idempotencyKey,
      siteUrl: siteCfg?.siteUrl || '', cookies, mode: opts.mode || job.fallbackMode || job.payload?.mode || 'http',
    },
    credentials,
    timeoutMs: Number(opts.timeoutMs || job.payload?.timeoutMs || 30000),
  })
  const result = await new Promise((resolvePromise) => {
    const child = spawn(svc.pySpec.cmd, [...svc.pySpec.args, svc.cliPath], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    const handle = { child, cancelled: false, secretValues }
    svc.activeHandles.set(job.id, handle)
    updateJob(svc.db, job.id, { processPid: child.pid ?? null }, secretValues)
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
            updateJob(svc.db, job.id, { progress }, secretValues)
          }
        } catch {}
      }
    })
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8') })
    child.on('error', (err) => resolvePromise({ status: 'failed', error: 'oa_cli_spawn_failed', message: err.message }))
    child.on('close', () => {
      if (buf.trim()) { try { lastLine = JSON.parse(buf.trim()) } catch {} }
      if (handle.cancelled) return resolvePromise({ status: 'cancelled', reason: 'cancelled_by_user' })
      resolvePromise(lastLine || { status: 'failed', error: 'oa_cli_no_output', message: stderr.slice(-300) })
    })
    try { child.stdin.write(stdinPayload); child.stdin.end() } catch {}
  })
  if (result?.cookies && Array.isArray(result.cookies)) await saveCookiesForAccount(svc.keychain, job.site, account, result.cookies)
  return result
}

function handleSyncFieldsDone(svc, job, siteCfg, opts, result, secretValues) {
  const pickedGuid = opts.selectedGuid || job.snapshot.selectedGuid
    || (Array.isArray(result.candidates) && result.candidates.length === 1 ? result.candidates[0].guid : '')
  if (Array.isArray(result.candidates) && result.candidates.length > 1 && !opts.selectedGuid && !job.snapshot.selectedGuid) {
    updateJob(svc.db, job.id, {
      status: 'waiting_confirm', processPid: null,
      receipt: { lookupOnly: true, candidates: result.candidates, hitCount: result.candidates.length },
    }, secretValues)
    return true
  }
  if (!pickedGuid && !opts.oaUrl && !opts.oaCaseNumber) return false
  try {
    const updated = applyContractOaFieldsCas(svc.db, {
      retainerId: job.retainerId,
      expectedRevision: opts.expectedRevision ?? job.snapshot.retainerRevision,
      oaUrl: opts.oaUrl ?? result.oaUrl ?? `${siteCfg?.siteUrl || ''}/case/${pickedGuid}`,
      oaCaseNumber: opts.oaCaseNumber ?? job.snapshot.caseNo,
      oaGuid: pickedGuid,
      fillEmptyOnly: Boolean(opts.fillEmptyOnly),
    })
    updateJob(svc.db, job.id, {
      status: 'done', processPid: null,
      receipt: { ...(result.receipt || {}), contractUpdated: true, contractRevision: updated.revision, guid: pickedGuid },
    }, secretValues)
  } catch (casErr) {
    updateJob(svc.db, job.id, {
      status: 'failed', processPid: null,
      error: { code: casErr.code || 'revision_conflict', message: casErr.message, status: casErr.status || 409 },
    }, secretValues)
  }
  return true
}

function finalizeJobResult(svc, job, siteCfg, opts, result, secretValues) {
  if (svc.activeHandles.get(job.id)?.cancelled || getJobRow(svc.db, job.id)?.status === 'cancelled') {
    return updateJob(svc.db, job.id, { status: 'cancelled', processPid: null, error: { code: 'cancelled_by_user', message: '任务已取消' } }, secretValues)
  }
  if (result?.status === 'cancelled') {
    return updateJob(svc.db, job.id, {
      status: result.pendingVerify ? 'pending_verify' : 'cancelled', pendingVerify: Boolean(result.pendingVerify),
      processPid: null, error: { code: result.reason || 'cancelled', message: result.message || '任务已取消或超时' },
    }, secretValues)
  }
  if (result?.pendingVerify) {
    return updateJob(svc.db, job.id, {
      status: 'pending_verify', pendingVerify: true, processPid: null, receipt: result.receipt || null,
      error: { code: result.error || 'pending_verify', message: '响应不明，已标待核，严禁自动重发整链' },
    }, secretValues)
  }
  if (result?.status === 'done') {
    if (job.action === 'sync-fields' && job.retainerId && opts.applyFields !== false) {
      if (handleSyncFieldsDone(svc, job, siteCfg, opts, result, secretValues)) return
    }
    return updateJob(svc.db, job.id, { status: 'done', processPid: null, receipt: scrubSecretsDeep(result.receipt || result, secretValues), error: null }, secretValues)
  }
  updateJob(svc.db, job.id, {
    status: 'failed', processPid: null,
    fallbackMode: result?.preSubmit && result?.fallback === 'playwright' ? 'playwright' : '',
    error: scrubSecretsDeep({
      code: result?.error || 'oa_job_failed', message: result?.message || 'OA 任务执行失败',
      manualScanRequired: Boolean(result?.manualScanRequired), items: result?.items,
    }, secretValues),
  }, secretValues)
}

async function executeOneJob(svc, jobId, opts = {}) {
  const row = getJobRow(svc.db, jobId)
  if (!row || row.status === 'cancelled') return
  const job = rowToJob(row)
  const siteCfg = resolveSiteConfig(svc.defaultSiteConfig, job.site, opts.siteConfig)
  const credentials = await loadCredentials(svc.keychain, job.site)
  const secretValues = collectSecretValues(credentials)
  const progress = Array.isArray(job.progress) ? [...job.progress] : []
  updateJob(svc.db, jobId, { status: 'running', progress }, secretValues)
  try {
    const result = typeof svc.runner === 'function'
      ? await svc.runner({
        job, siteConfig: siteCfg, credentials,
        emitProgress: (ev) => { progress.push(scrubSecretsDeep(ev, secretValues)); updateJob(svc.db, jobId, { progress }, secretValues) },
        onPid: (pid) => updateJob(svc.db, jobId, { processPid: pid }, secretValues),
        registerHandle: (handle) => svc.activeHandles.set(jobId, { ...handle, secretValues }),
      })
      : await runViaPythonCli(svc, job, siteCfg, credentials, opts, progress, secretValues)
    finalizeJobResult(svc, job, siteCfg, opts, result, secretValues)
  } catch (err) {
    updateJob(svc.db, jobId, {
      status: 'failed', processPid: null,
      error: { code: err.code || 'oa_runtime_error', message: scrubSecretsDeep(err.message, secretValues) },
    }, secretValues)
  } finally {
    svc.activeHandles.delete(jobId)
  }
}

export function pumpQueue(svc) {
  while (svc.runningCount < svc.maxConcurrent && svc.waitQueue.length > 0) {
    const next = svc.waitQueue.shift()
    const row = getJobRow(svc.db, next.jobId)
    if (!row || row.status === 'cancelled') continue
    svc.runningCount += 1
    executeOneJob(svc, next.jobId, next.opts).finally(() => { svc.runningCount -= 1; pumpQueue(svc) })
  }
}

export async function confirmOaJob(svc, jobId, opts = {}) {
  const job = getJob(svc.db, jobId)
  if (opts.expectedSnapshotHash && opts.expectedSnapshotHash !== job.snapshotHash) {
    throw new NamedApiError('snapshot_stale', '确认快照已失效（内容已变更），请重新预览确认', 409)
  }
  if (job.status === 'done' || job.status === 'cancelled') return { ok: true, job, duplicate: true }
  if (job.status === 'pending_verify') throw new NamedApiError('pending_verify_locked', '任务结果待核（pending_verify），禁止盲目重发整链', 409)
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
    const dup = svc.db.prepare("SELECT * FROM oa_jobs WHERE id != ? AND idempotency_key = ? AND status IN ('done', 'pending_verify') LIMIT 1")
      .get(job.id, job.idempotencyKey)
    if (dup) return { ok: true, job: rowToJob(dup), deduplicated: true, message: '检测到同案号已存在草稿或待核记录，未重复发送第二草稿' }
  }
  if (job.status === 'queued' || job.status === 'running') return { ok: true, job, alreadyActive: true }
  if (svc.waitQueue.length >= svc.maxQueue) throw new NamedApiError('oa_queue_full', `OA 任务队列已满（上限 ${svc.maxQueue}），请稍后再试`, 429)
  updateJob(svc.db, job.id, { status: 'queued' })
  svc.waitQueue.push({ jobId: job.id, opts })
  pumpQueue(svc)
  return { ok: true, job: getJob(svc.db, job.id), runningCount: svc.runningCount, queuedCount: svc.waitQueue.length }
}

export function cancelOaJob(svc, jobId) {
  const job = getJob(svc.db, jobId)
  if (job.status === 'done' || job.status === 'failed' || job.status === 'cancelled') return { ok: true, job, alreadyTerminal: true }
  const qIdx = svc.waitQueue.findIndex((item) => item.jobId === job.id)
  if (qIdx >= 0) {
    svc.waitQueue.splice(qIdx, 1)
    updateJob(svc.db, job.id, { status: 'cancelled', processPid: null, error: { code: 'cancelled_by_user', message: '已从队列移除取消' } })
    return { ok: true, job: getJob(svc.db, job.id), removedFromQueue: true }
  }
  const handle = svc.activeHandles.get(job.id)
  if (handle) {
    handle.cancelled = true
    if (handle.cancel) { try { handle.cancel() } catch {} }
    if (handle.child) killProcessTree(handle.child)
  }
  updateJob(svc.db, job.id, { status: 'cancelled', processPid: null, error: { code: 'cancelled_by_user', message: '已终止运行中任务' } })
  return { ok: true, job: getJob(svc.db, job.id), killedRunning: Boolean(handle) }
}

export function closeOaService(svc) {
  svc.waitQueue.length = 0
  for (const [id, handle] of svc.activeHandles.entries()) {
    handle.cancelled = true
    if (handle.cancel) { try { handle.cancel() } catch {} }
    if (handle.child) killProcessTree(handle.child)
    updateJob(svc.db, id, { status: 'interrupted', processPid: null, error: { code: 'service_closed', message: '插件卸载，已终止在途 OA 进程' } })
  }
  svc.activeHandles.clear()
}
