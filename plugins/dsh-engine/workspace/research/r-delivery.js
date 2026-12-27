export const ARTIFACT_CONTRACT_PROMPT = `

【本轮交付契约：必须保存工作区文件】
用户明确要求把本轮成果保存为文件。请在完成全文后调用 \`workspace_create\`（正式诉讼文书也可用 \`save_artifact\`），将完整 Markdown 保存到当前派生工作区；最终回复应简要说明已保存的成果，不得只声称保存而没有实际工具结果。若工具暂时不可用，仍须在最终回复中给出完整、可直接保存的 Markdown 正文，Juscite 会在成功完成后执行宿主兜底保存。
`
const ARTIFACT_EXPLICIT_PHRASES = [
  '保存下来', '保存为', '保存成', '保存到工作区', '保存至工作区', '存下来', '存为', '存成', '存到工作区', '存进工作区',
  '新存一个', '新存一份', '重新存一个', '重新存一份', '写入工作区', '放到工作区', '落盘', '输出为文件', '输出成文件', '生成文件', '导出为', '导出成',
]
const ARTIFACT_SAVE_VERBS = ['保存', '存储', '写入']
const ARTIFACT_FILE_TARGETS = ['markdown', 'md 文件', 'md文档', '文件', '工作区']
const ARTIFACT_SAVE_NEGATIONS = [
  '不要保存', '不用保存', '无需保存', '不必保存', '暂不保存', '暂时不保存', '先不保存', '先别保存', '别保存',
  '不要存', '不用存', '无需生成文件', '不要生成文件', '不用生成文件', '不要导出', '不用导出',
]

export const containsSaveNegation = (text) => ARTIFACT_SAVE_NEGATIONS.some((p) => String(text ?? '').toLowerCase().includes(p))

function explicitArtifactPref(prefs) {
  if (!prefs || typeof prefs !== 'object') return null
  for (const v of [prefs.artifactIntent, prefs.intent, prefs.saveAsFile, prefs.outputSetting, prefs.outputMode]) {
    if (v === undefined || v === null) continue
    if (v === true || ['required', 'save', 'save_as_file', 'file'].includes(v)) return 'required'
    if (v === false || ['none', 'chat', 'inline'].includes(v)) return 'none'
  }
  return null
}

export function artifactIntentFromUserMessage(message, prefs = {}) {
  const explicit = explicitArtifactPref(prefs)
  if (explicit !== null) return explicit
  const text = String(message ?? '').trim().toLowerCase()
  if (text === '' || containsSaveNegation(text)) return 'none'
  if (ARTIFACT_EXPLICIT_PHRASES.some((p) => text.includes(p))) return 'required'
  if (ARTIFACT_SAVE_VERBS.some((v) => text.includes(v)) && ARTIFACT_FILE_TARGETS.some((t) => text.includes(t))) return 'required'
  return 'none'
}

export const artifactRequires = (value) => value === 'required'
export const artifactPromptContract = (value) => artifactRequires(value) ? ARTIFACT_CONTRACT_PROMPT : ''

export function shouldCreateArtifactFallback(intent, askUserPresent = false, outputIncomplete = false, content = '', artifactDocId = undefined) {
  return artifactRequires(intent) && !askUserPresent && !outputIncomplete && String(content ?? '').trim() !== '' && (artifactDocId === undefined || artifactDocId === null || artifactDocId === '')
}

function deliveryMessageOf(payload, status, fallback) {
  const value = payload?.error
  if (typeof value === 'string' && value) return value
  if (value && typeof value.message === 'string' && value.message) return value.message
  if (typeof payload?.message === 'string' && payload.message) return payload.message
  return `${fallback}（HTTP ${status}）`
}

function defaultDeliveryFetch(url, init = {}) {
  const base = process.env.JUSCITE_RUNTIME_URL
  if (!base) return Promise.reject(new Error('docs 服务不可达：JUSCITE_RUNTIME_URL 缺失'))
  const target = new URL(url, base)
  if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1') return Promise.reject(new Error('docs 服务仅允许本机 127.0.0.1'))
  const headers = { 'content-type': 'application/json', ...(init.headers ?? {}) }
  if (process.env.JUSCITE_RUNTIME_TOKEN) headers.authorization = `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}`
  return fetch(target, { ...init, headers, redirect: 'error' })
}

async function deliveryCall(dctx, path, init = {}) {
  let response
  try { response = await dctx.doFetch(dctx.base + path, { ...init, headers: { 'content-type': 'application/json', ...(init.headers ?? {}) } }) }
  catch (err) { throw Object.assign(new Error(`docs 服务不可达：${err instanceof Error ? err.message : String(err)}`), { deliveryUnavailable: true }) }
  const status = Number(response?.status ?? (response?.ok ? 200 : 500))
  let payload = null
  try { payload = await response.json() } catch { /* non-json */ }
  return { ok: response?.ok === true || (status >= 200 && status < 300), status, payload }
}

async function readDeliveryDoc(dctx, reportDocId) {
  const res = await deliveryCall(dctx, `/documents/get?id=${encodeURIComponent(reportDocId)}`)
  if (!res.ok) {
    if (res.status === 404) return { missing: true, document: null }
    throw new Error(deliveryMessageOf(res.payload, res.status, '读取文书失败'))
  }
  const doc = res.payload?.document ?? res.payload
  if (!doc || doc.id !== reportDocId) throw new Error('docs 未返回目标文书')
  return { missing: false, document: doc }
}

async function attachDocxImpl(dctx, input = {}) {
  const reportDocId = typeof input.reportDocId === 'string' ? input.reportDocId.trim() : ''
  if (!reportDocId) return { ok: false, saved: false, conflict: false, partial: false, error: '缺少 reportDocId' }
  if (typeof input.contentBase64 !== 'string' || !input.contentBase64) return { ok: false, saved: false, conflict: false, partial: false, reportDocId, error: '缺少 DOCX 产物（contentBase64）' }
  const note = typeof input.note === 'string' && input.note !== '' ? input.note : 'from-markdown 附档'
  let expected = Number(input.expectedRevision)
  if (!Number.isSafeInteger(expected) || expected < 1) {
    try {
      const read = await readDeliveryDoc(dctx, reportDocId)
      if (read.missing) return { ok: false, saved: false, conflict: false, partial: true, retryable: true, reportDocId, error: `文书不存在: ${reportDocId}` }
      expected = Number(read.document.revision ?? 1)
    } catch (err) { return { ok: false, saved: false, conflict: false, partial: true, retryable: true, reportDocId, error: err instanceof Error ? err.message : String(err) } }
  }
  let res
  try {
    res = await deliveryCall(dctx, '/docx/save', {
      method: 'POST',
      body: JSON.stringify({ documentId: reportDocId, expectedRevision: expected, expected_revision: expected, contentBase64: input.contentBase64, note, ...(input.changes === undefined ? {} : { changes: input.changes }) }),
    })
  } catch (err) { return { ok: false, saved: false, conflict: false, partial: true, retryable: true, reportDocId, expectedRevision: expected, error: err instanceof Error ? err.message : String(err) } }
  if (res.status === 409) {
    let latestRevision = null
    try { const l = await readDeliveryDoc(dctx, reportDocId); if (!l.missing) latestRevision = Number(l.document.revision) } catch { /* keep 409 */ }
    return { ok: false, saved: false, conflict: true, partial: false, reportDocId, latestRevision, expectedRevision: expected, error: deliveryMessageOf(res.payload, 409, '文书已有新版本，请重新读取或另存') }
  }
  if (!res.ok) return { ok: false, saved: false, conflict: false, partial: true, retryable: true, reportDocId, expectedRevision: expected, error: deliveryMessageOf(res.payload, res.status, 'DOCX 附档失败') }
  const revision = Number(res.payload?.revision ?? (res.payload?.document ?? res.payload ?? {}).revision ?? expected + 1)
  const prior = dctx.documents.get(reportDocId)
  if (prior) dctx.documents.set(reportDocId, { ...prior, revision })
  return { ok: true, saved: true, conflict: false, partial: false, reportDocId, revision, changeIds: Array.isArray(res.payload?.changeIds) ? res.payload.changeIds : [] }
}

async function finishWithOptionalDocx(dctx, input, { reportDocId, revision, created }) {
  const docxResult = input.docx && typeof input.docx === 'object' ? await attachDocxImpl(dctx, { reportDocId, expectedRevision: revision, ...input.docx }) : undefined
  const docxConflict = docxResult?.conflict === true
  return {
    ok: !docxConflict, saved: true, created, status: docxConflict ? 'conflict' : 'saved', conflict: docxConflict, partial: false, reportDocId, revision,
    ...(docxConflict ? { latestRevision: docxResult.latestRevision, error: docxResult.error } : {}), ...(docxResult ? { docx: docxResult } : {}),
  }
}

async function deliverUpdateDoc(dctx, { input, jobId, tracked, draftDocId, title, text, partialOf }) {
  let current
  try {
    const read = await readDeliveryDoc(dctx, draftDocId)
    if (read.missing) return partialOf(`文书不存在: ${draftDocId}`, draftDocId)
    current = { revision: Number(read.document.revision ?? 1), content: String(read.document.content ?? ''), title: String(read.document.title ?? '') }
  } catch (err) { return partialOf(err instanceof Error ? err.message : String(err), draftDocId) }
  const prior = dctx.documents.get(draftDocId) ?? (tracked && tracked.reportDocId === draftDocId ? tracked : undefined)
  const expIn = Number(input.expectedRevision)
  const expected = Number.isSafeInteger(expIn) && expIn >= 1 ? expIn : (prior && Number.isSafeInteger(Number(prior.revision)) && Number(prior.revision) >= 1 ? Number(prior.revision) : current.revision)
  if (current.revision !== expected) {
    const error = '文书已有新版本，请重新读取或另存，不自动覆盖人改'
    if (jobId) dctx.jobs.set(jobId, { ...(prior ?? {}), reportDocId: draftDocId, status: 'conflict', conflict: true, latestRevision: current.revision, draft: text, error })
    return { ok: false, saved: false, created: false, status: 'conflict', conflict: true, partial: false, reportDocId: draftDocId, latestRevision: current.revision, expectedRevision: expected, draft: text, error }
  }
  if (current.content === text) {
    dctx.documents.set(draftDocId, { revision: current.revision, content: text, title: current.title || title })
    if (jobId) dctx.jobs.set(jobId, { ...(prior ?? {}), reportDocId: draftDocId, revision: current.revision, content: text, title: current.title || title, status: 'saved', draft: '' })
    return { ok: true, saved: true, created: false, unchanged: true, status: 'saved', conflict: false, partial: false, reportDocId: draftDocId, revision: current.revision }
  }
  let res
  try { res = await deliveryCall(dctx, '/documents/update', { method: 'POST', body: JSON.stringify({ id: draftDocId, expected_revision: expected, content: text, note: '研究交付更新' }) }) }
  catch (err) { return partialOf(err instanceof Error ? err.message : String(err), draftDocId) }
  if (res.status === 409) {
    let latestRevision = current.revision
    try { const l = await readDeliveryDoc(dctx, draftDocId); if (!l.missing) latestRevision = Number(l.document.revision ?? latestRevision) } catch { /* keep 409 */ }
    const error = deliveryMessageOf(res.payload, 409, '文书已有新版本，请重新读取或另存')
    if (jobId) dctx.jobs.set(jobId, { ...(prior ?? {}), reportDocId: draftDocId, status: 'conflict', conflict: true, latestRevision, draft: text, error })
    return { ok: false, saved: false, created: false, status: 'conflict', conflict: true, partial: false, reportDocId: draftDocId, latestRevision, expectedRevision: expected, draft: text, error }
  }
  if (!res.ok) return partialOf(deliveryMessageOf(res.payload, res.status, 'docs 更新失败'), draftDocId)
  const updated = res.payload?.document ?? res.payload
  const revision = Number(updated?.revision ?? expected + 1), updatedTitle = updated?.title ?? current.title ?? title
  dctx.documents.set(draftDocId, { revision, content: text, title: updatedTitle })
  if (jobId) dctx.jobs.set(jobId, { ...(prior ?? {}), reportDocId: draftDocId, revision, content: text, title: updatedTitle, status: 'saved', draft: '' })
  return finishWithOptionalDocx(dctx, input, { reportDocId: draftDocId, revision, created: false })
}

async function deliverImpl(dctx, input = {}) {
  const jobId = typeof input.jobId === 'string' ? input.jobId : ''
  const tracked = jobId ? dctx.jobs.get(jobId) : undefined
  const text = String(input.content ?? ''), title = String(input.title ?? '').trim() || '研究报告', caseId = String(input.caseId ?? '')
  const askedReportDocId = typeof input.reportDocId === 'string' ? input.reportDocId.trim() : ''
  const draftDocId = askedReportDocId || tracked?.reportDocId || ''
  if (input.cancelled === true || input.signal?.aborted) {
    if (jobId) dctx.jobs.set(jobId, { ...(tracked ?? {}), status: 'cancelled', draft: text, reportDocId: draftDocId })
    return { ok: false, saved: false, created: false, status: 'cancelled', conflict: false, partial: false, reportDocId: draftDocId, draft: text }
  }
  const earlyReason = input.askUserPresent === true ? 'ask_user_present' : input.outputIncomplete === true ? 'output_incomplete'
    : (!artifactRequires(input.intent === undefined ? 'required' : input.intent) && !draftDocId) ? 'artifact_not_required'
    : text.trim() === '' ? 'empty_content' : ''
  if (earlyReason) {
    const docId = earlyReason === 'artifact_not_required' ? '' : draftDocId
    if (jobId) dctx.jobs.set(jobId, { ...(tracked ?? {}), status: 'draft', draft: text, reportDocId: docId, error: earlyReason })
    return { ok: false, saved: false, created: false, status: 'draft', conflict: false, partial: false, reportDocId: docId, draft: text, reason: earlyReason }
  }
  const partialOf = (error, reportDocId) => {
    if (jobId) dctx.jobs.set(jobId, { ...(tracked ?? {}), reportDocId, status: 'partial', draft: text, error })
    return { ok: false, saved: false, created: false, status: 'partial', partial: true, retryable: true, conflict: false, reportDocId, draft: text, error }
  }
  try {
    if (!draftDocId) {
      const res = await deliveryCall(dctx, '/documents/create', { method: 'POST', body: JSON.stringify({ title, content: text, caseId, artifactRole: 'deliverable' }) })
      if (!res.ok) return partialOf(deliveryMessageOf(res.payload, res.status, 'docs 保存失败'), '')
      const created = res.payload?.document ?? res.payload
      const reportDocId = typeof created?.id === 'string' ? created.id : ''
      if (!reportDocId) return partialOf('docs 未返回文书 id', '')
      const revision = Number(created?.revision ?? 1)
      dctx.documents.set(reportDocId, { revision, content: text, title })
      if (jobId) dctx.jobs.set(jobId, { reportDocId, revision, content: text, title, status: 'saved', draft: '' })
      return finishWithOptionalDocx(dctx, input, { reportDocId, revision, created: true })
    }
    return await deliverUpdateDoc(dctx, { input, jobId, tracked, draftDocId, title, text, partialOf })
  } catch (err) { return partialOf(err instanceof Error ? err.message : String(err), draftDocId) }
}

export function createResearchDelivery({ docsBase = '/api/juscite-docs', fetchImpl } = {}) {
  const dctx = { doFetch: typeof fetchImpl === 'function' ? fetchImpl : defaultDeliveryFetch, base: String(docsBase ?? '').replace(/\/+$/, ''), jobs: new Map(), documents: new Map() }
  return {
    deliver: (input) => deliverImpl(dctx, input),
    attachDocx: (input) => attachDocxImpl(dctx, input),
    status(jobId) {
      const key = String(jobId ?? ''), row = dctx.jobs.get(key)
      if (!row) return { ok: true, jobId: key, status: 'unknown', reportDocId: '', revision: 0, conflict: false, latestRevision: null, draft: '' }
      return { ok: true, jobId: key, status: row.status ?? 'unknown', reportDocId: row.reportDocId ?? '', revision: Number(row.revision ?? 0), conflict: row.conflict === true, latestRevision: row.latestRevision ?? null, draft: row.draft ?? '', ...(row.error ? { error: row.error } : {}) }
    },
  }
}
