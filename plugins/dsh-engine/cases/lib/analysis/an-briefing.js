import { randomUUID } from 'node:crypto'
import { reject } from '../../communication.js'
import {
  createRequestRow, handleJobFailure, masterOf, nowMs, objSchema, parseJsonObject,
  patchRequest, requestView, runModelAttempts, safeJson, strictSchema, tx, workbenchFingerprint,
} from './an-common.js'

/* ── A0593/A0594：案件大脑简报读取、新鲜度与自动更新每案开关 ── */

function briefingSettings(env, caseId) {
  const row = env.db.prepare('SELECT * FROM case_briefing_settings WHERE case_id=?').get(caseId)
  return { autoBriefEnabled: row ? Boolean(row.auto_brief_enabled) : true, updatedAt: row?.updated_at ?? null }
}

function setBriefingStatus(env, caseId, status, { code = '', detail = {} } = {}) {
  const now = nowMs()
  env.db.prepare(`INSERT INTO case_briefing_status(case_id,status,error_code,detail_json,updated_at) VALUES(?,?,?,?,?)
    ON CONFLICT(case_id) DO UPDATE SET status=excluded.status,error_code=excluded.error_code,detail_json=excluded.detail_json,updated_at=excluded.updated_at`)
    .run(caseId, status, code, JSON.stringify(detail), now)
  try { env.evidenceStore.appendAudit('case.briefing.status', caseId, { status, code, ...detail }) } catch { /* 审计失败不覆盖主状态 */ }
  return { status, errorCode: code, detail, updatedAt: now }
}

function briefingStatus(env, caseId) {
  const row = env.db.prepare('SELECT * FROM case_briefing_status WHERE case_id=?').get(caseId)
  return row ? { status: row.status, errorCode: row.error_code || '', detail: safeJson(row.detail_json, {}), updatedAt: row.updated_at } : { status: 'idle', errorCode: '', detail: {}, updatedAt: null }
}

export function setBriefingAuto(env, caseId, enabled) {
  masterOf(env, caseId)
  if (typeof enabled !== 'boolean') reject('invalid_setting', '自动简报开关须为布尔值', 422)
  env.db.prepare('INSERT INTO case_briefing_settings(case_id,auto_brief_enabled,updated_at) VALUES(?,?,?) ON CONFLICT(case_id) DO UPDATE SET auto_brief_enabled=excluded.auto_brief_enabled,updated_at=excluded.updated_at')
    .run(caseId, enabled ? 1 : 0, nowMs())
  if (!enabled) { const t = env.briefingTimers.get(caseId); if (t) { clearTimeout(t); env.briefingTimers.delete(caseId) } }
  setBriefingStatus(env, caseId, enabled ? 'idle' : 'disabled', { detail: { autoBriefEnabled: enabled } })
  return { caseId, autoBriefEnabled: enabled }
}

function briefingSnapshot(env, caseId) {
  const materials = env.evidenceStore.listByCase(caseId)
    .map((f) => ({ id: f.id, name: f.name, revision: f.sha256 ?? null, updatedAt: f.updatedAt ?? null }))
    .sort((a, b) => a.id.localeCompare(b.id))
  const records = env.db.prepare('SELECT * FROM evidence_records WHERE case_id=? AND deleted_at IS NULL ORDER BY created_at,rowid').all(caseId)
    .map((r) => ({ id: r.id, fid: r.fid, revision: r.revision, approvalStatus: safeJson(r.detail, {}).approvalStatus || 'pending', updatedAt: r.updated_at }))
  const outputs = {}
  for (const r of env.db.prepare('SELECT kind,MAX(version) AS version,COUNT(*) AS versions FROM case_analysis_outputs WHERE case_id=? GROUP BY kind').all(caseId)) {
    outputs[r.kind] = { version: r.version, versions: r.versions }
  }
  return { materials, records, outputs, takenAt: nowMs() }
}

export function computeCaseMemoryFreshness(env, caseId, row) {
  const empty = { added: [], revised: [], removed: [], corrected: [], newRecords: [], outputsChanged: [], uncovered: [], pendingReview: [], unknownSources: [] }
  if (!row) return { state: 'empty', fresh: false, ...empty }
  const snapshot = safeJson(row.snapshot_json, {}), content = safeJson(row.content_json, {})
  if (row.schema_version !== 1 || content.schemaVersion !== 1) return { state: 'schema_error', fresh: false, schemaError: { expected: 1, got: row.schema_version ?? content.schemaVersion }, ...empty }
  const current = briefingSnapshot(env, caseId)
  const snapMat = new Map((snapshot.materials || []).map((i) => [i.id, i])), curMat = new Map(current.materials.map((i) => [i.id, i]))
  const added = current.materials.filter((i) => !snapMat.has(i.id)).map((i) => ({ id: i.id, name: i.name, revision: i.revision }))
  const revised = current.materials.filter((i) => snapMat.has(i.id) && snapMat.get(i.id).revision !== i.revision).map((i) => ({ id: i.id, name: i.name, from: snapMat.get(i.id).revision, to: i.revision }))
  const removed = (snapshot.materials || []).filter((i) => !curMat.has(i.id)).map((i) => ({ id: i.id, name: i.name, from: i.revision }))
  const snapRec = new Map((snapshot.records || []).map((i) => [i.id, i]))
  const corrected = current.records.filter((i) => snapRec.has(i.id) && snapRec.get(i.id).revision !== i.revision).map((i) => ({ id: i.id, fid: i.fid, from: snapRec.get(i.id).revision, to: i.revision }))
  const newRecords = current.records.filter((i) => !snapRec.has(i.id)).map((i) => ({ id: i.id, fid: i.fid, revision: i.revision }))
  const outputsChanged = []
  for (const [kind, info] of Object.entries(current.outputs)) { const p = snapshot.outputs?.[kind]; if (!p || p.version !== info.version) outputsChanged.push({ kind, from: p?.version ?? 0, to: info.version }) }
  for (const kind of Object.keys(snapshot.outputs || {})) if (!current.outputs[kind]) outputsChanged.push({ kind, from: snapshot.outputs[kind].version, to: 0 })
  const knownIds = new Set([...curMat.keys(), ...snapMat.keys()])
  const unknownSources = (Array.isArray(content.sources) ? content.sources : []).filter((s) => s && typeof s.materialId === 'string' && !knownIds.has(s.materialId)).map((s) => ({ materialId: s.materialId, reason: 'unknown_file' }))
  const pendingReview = current.records.filter((i) => i.approvalStatus === 'pending').map((i) => ({ id: i.id, fid: i.fid }))
  const stale = added.length + revised.length + removed.length + corrected.length + newRecords.length + outputsChanged.length + unknownSources.length > 0
  const sources = (snapshot.materials || []).map((i) => { const live = curMat.get(i.id); return { materialId: i.id, name: i.name, revision: i.revision, available: Boolean(live), status: !live ? 'removed' : live.revision !== i.revision ? 'revised' : 'current' } })
  return { state: 'ok', fresh: !stale, added, revised, removed, corrected, newRecords, outputsChanged, uncovered: added, pendingReview, unknownSources, sources, snapshotAt: row.created_at }
}

export function readBriefing(env, caseId) {
  masterOf(env, caseId)
  const row = env.db.prepare('SELECT * FROM case_briefings WHERE case_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1').get(caseId)
  const settings = briefingSettings(env, caseId), status = briefingStatus(env, caseId)
  const latestRequest = env.db.prepare("SELECT * FROM case_ai_requests WHERE case_id=? AND kind='briefing' ORDER BY created_at DESC,rowid DESC LIMIT 1").get(caseId)
  const base = { caseId, autoBriefEnabled: settings.autoBriefEnabled, status, request: latestRequest ? requestView(latestRequest) : null }
  if (!row) return { ...base, briefing: null, freshness: { state: 'empty', fresh: false } }
  const content = safeJson(row.content_json, {}), freshness = computeCaseMemoryFreshness(env, caseId, row)
  if (row.schema_version !== 1 || content.schemaVersion !== 1) return { ...base, error: 'briefing_schema_unsupported', briefing: { id: row.id, schemaVersion: row.schema_version, unsupported: true, createdAt: row.created_at }, freshness }
  return { ...base, briefing: { id: row.id, schemaVersion: content.schemaVersion, content, snapshot: safeJson(row.snapshot_json, {}), createdAt: row.created_at, createdBy: row.created_by }, freshness }
}

const briefingSchema = () => strictSchema('case_briefing', ['schemaVersion', 'summary', 'sections'], {
  schemaVersion: { type: 'number', enum: [1] }, summary: { type: 'string' },
  sections: { type: 'array', items: objSchema(['title', 'points'], { title: { type: 'string' }, points: { type: 'array', items: { type: 'string' } } }) },
})

function validateBriefingOutput(text) {
  const { data, error } = parseJsonObject(text)
  if (error) return { error }
  if (data.schemaVersion !== 1) return { error: { path: 'schemaVersion', message: 'schemaVersion 须为 1' } }
  if (typeof data.summary !== 'string' || !data.summary.trim()) return { error: { path: 'summary', message: '缺少摘要' } }
  if (!Array.isArray(data.sections) || !data.sections.length) return { error: { path: 'sections', message: '缺少 sections' } }
  const sections = []
  for (const [i, section] of data.sections.entries()) {
    if (!section || typeof section.title !== 'string' || !section.title.trim()) return { error: { path: `sections[${i}].title`, message: '缺少小节标题' } }
    if (!Array.isArray(section.points) || !section.points.length || section.points.some((p) => typeof p !== 'string' || !p.trim())) return { error: { path: `sections[${i}].points`, message: '小节要点须为非空字符串数组' } }
    sections.push({ title: section.title.trim(), points: section.points.map((p) => p.trim()) })
  }
  return { value: { schemaVersion: 1, summary: data.summary.trim(), sections } }
}

function briefingPrompt(env, caseId, snapshot) {
  const master = masterOf(env, caseId)
  const materials = env.evidenceStore.listByCase(caseId).map((f) => `<material id="${f.id}" name="${f.name}" revision="${f.sha256 ?? ''}">${String(env.evidenceStore.getText(f.id) ?? '').slice(0, 300)}</material>`)
  const records = env.db.prepare('SELECT * FROM evidence_records WHERE case_id=? AND deleted_at IS NULL ORDER BY created_at,rowid').all(caseId).map((r) => {
    const d = safeJson(r.detail, {})
    return `- [${r.party ? d.party : 'ours'}] ${r.name}：${String(d.content ?? '').slice(0, 200)} / 目的：${String(d.purpose ?? '').slice(0, 120)}`
  })
  const outputs = Object.entries(snapshot.outputs).map(([kind, info]) => `${kind}:v${info.version}`)
  return [
    '你是诉讼律师的案件大脑助手。根据本案材料、证据与已有分析产物，生成供律师审阅的内部草稿简报。',
    '只输出严格 JSON：{"schemaVersion":1,"summary":"...","sections":[{"title":"...","points":["..."]}]}。不得把草稿当判决或法律结论。',
    `案件：${master.title || caseId}；案由：${master.cause || ''}；我方角色：${master.our_role || ''}`,
    `已有分析产物：${outputs.join('、') || '无'}`, '材料摘要：', ...materials, '证据与要点：', ...records,
  ].join('\n')
}

async function executeBriefingFlight(env, caseId, { row, flight, trigger, actor, snapshotBefore }) {
  const { controller } = flight, isAuto = trigger === 'auto'
  let threadId = '', turnId = ''
  try {
    const { value: outcome } = await runModelAttempts(env, row.id, {
      title: (a) => (a === 1 ? '案件大脑 · 内部草稿简报' : '案件大脑 · 简报结构重试'),
      displayText: '生成案件内部草稿简报', schema: briefingSchema(), signal: controller.signal,
      buildPrompt: (err) => briefingPrompt(env, caseId, snapshotBefore) + (err ? `\n上一次输出未通过校验：${err.path}：${err.message}。请完整重做。` : ''),
      validate: validateBriefingOutput, formatError: (err) => `${err.path}：${err.message}`,
      mapTurnError: (err) => (!isAuto && err.code === 'llm_quota_exhausted' ? { code: 'llm_quota_exhausted', message: err.message || '额度不足' } : null),
      onIds: (d) => { if (d.threadId) threadId = d.threadId; if (d.turnId) turnId = d.turnId },
    })
    const snapshotAfter = briefingSnapshot(env, caseId), briefingId = randomUUID()
    tx(env.db, () => {
      env.db.prepare('INSERT INTO case_briefings(id,case_id,schema_version,content_json,snapshot_json,created_at,created_by) VALUES(?,?,?,?,?,?,?)')
        .run(briefingId, caseId, 1, JSON.stringify(outcome), JSON.stringify(snapshotAfter), nowMs(), actor?.principalId || 'local')
    })
    patchRequest(env, row.id, { status: 'completed', result: { briefingId, schemaVersion: 1, trigger }, progress: { phases: { plan: 'done', generate: 'done', verify: 'done' } } })
    setBriefingStatus(env, caseId, 'completed', { detail: { briefingId, trigger } })
    if (!isAuto && !briefingSettings(env, caseId).autoBriefEnabled) setBriefingStatus(env, caseId, 'completed', { detail: { briefingId, trigger, autoBriefEnabled: false } })
    return { status: 'completed', briefingId, requestId: row.id }
  } catch (error) {
    const code = await handleJobFailure(env, row.id, { aborted: controller.signal.aborted, threadId, turnId, error })
    const detail = { requestId: row.id, trigger, message: error.message || '' }
    if (code === 'llm_quota_exhausted') {
      env.db.prepare('INSERT INTO case_briefing_settings(case_id,auto_brief_enabled,updated_at) VALUES(?,0,?) ON CONFLICT(case_id) DO UPDATE SET auto_brief_enabled=0,updated_at=excluded.updated_at').run(caseId, nowMs())
      detail.pausedByQuota = true
    }
    setBriefingStatus(env, caseId, code === 'cancelled' ? 'cancelled' : 'failed', { code, detail })
    return { status: code === 'cancelled' ? 'cancelled' : 'failed', errorCode: code, requestId: row.id }
  } finally {
    if (env.briefingFlights.get(caseId) === flight) env.briefingFlights.delete(caseId)
    if (flight.queued && !controller.signal.aborted && briefingSettings(env, caseId).autoBriefEnabled) {
      flight.queued = false
      setTimeout(() => { try { startBriefingJob(env, caseId, { trigger: 'auto', freshSkip: true }) } catch { /* 后续触发由状态记录 */ } }, 0)
    }
  }
}

export function startBriefingJob(env, caseId, { trigger = 'manual', actor = null, freshSkip = false } = {}) {
  masterOf(env, caseId)
  const existing = env.briefingFlights.get(caseId)
  if (existing) { existing.queued = true; return { started: false, coalesced: true, requestId: existing.requestId, status: 'running' } }
  if (trigger === 'auto') {
    if (!briefingSettings(env, caseId).autoBriefEnabled) { setBriefingStatus(env, caseId, 'disabled', { detail: { trigger } }); return { started: false, reason: 'auto_disabled' } }
    if (freshSkip) {
      const latest = env.db.prepare('SELECT * FROM case_briefings WHERE case_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1').get(caseId)
      if (latest && computeCaseMemoryFreshness(env, caseId, latest).fresh) { setBriefingStatus(env, caseId, 'skipped_fresh', { detail: { trigger, briefingId: latest.id } }); return { started: false, reason: 'fresh' } }
    }
  }
  const snapshotBefore = briefingSnapshot(env, caseId)
  const row = createRequestRow(env, { caseId, kind: 'briefing', input: { trigger }, base: { revision: workbenchFingerprint(env, caseId).hash }, progress: { phases: { plan: 'done', generate: 'running', verify: 'pending' } } })
  const flight = { requestId: row.id, controller: new AbortController(), queued: false, promise: null }
  setBriefingStatus(env, caseId, 'running', { detail: { requestId: row.id, trigger } })
  flight.promise = executeBriefingFlight(env, caseId, { row, flight, trigger, actor, snapshotBefore })
  env.briefingFlights.set(caseId, flight)
  flight.promise.catch(() => {})
  return { started: true, requestId: row.id, status: 'running', promise: flight.promise }
}

export function scheduleAutoBriefAfterParse(env, caseId) {
  masterOf(env, caseId)
  if (!briefingSettings(env, caseId).autoBriefEnabled) { setBriefingStatus(env, caseId, 'disabled', { detail: { trigger: 'auto' } }); return { scheduled: false, reason: 'auto_disabled' } }
  const prior = env.briefingTimers.get(caseId)
  if (prior) clearTimeout(prior)
  const timer = setTimeout(() => { env.briefingTimers.delete(caseId); try { startBriefingJob(env, caseId, { trigger: 'auto', freshSkip: true }) } catch { /* 参数/权限错误由调用方路径记录 */ } }, 120)
  if (typeof timer.unref === 'function') timer.unref()
  env.briefingTimers.set(caseId, timer)
  return { scheduled: true, debounceMs: 120 }
}

export async function cancelBriefing(env, caseId) {
  masterOf(env, caseId)
  const timer = env.briefingTimers.get(caseId)
  if (timer) { clearTimeout(timer); env.briefingTimers.delete(caseId) }
  const flight = env.briefingFlights.get(caseId)
  if (!flight) { setBriefingStatus(env, caseId, 'cancelled', { detail: { cancelledIdle: true } }); return { cancelled: false, requestId: null } }
  flight.controller.abort()
  try { await flight.promise } catch { /* 已由任务内部收尾 */ }
  const row = env.db.prepare('SELECT * FROM case_ai_requests WHERE id=?').get(flight.requestId)
  return { cancelled: true, requestId: flight.requestId, request: row ? requestView(row) : null, status: briefingStatus(env, caseId).status }
}
