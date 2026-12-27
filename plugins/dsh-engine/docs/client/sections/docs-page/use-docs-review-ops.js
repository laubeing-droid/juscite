import { api, apiButler, apiCases, fetchDocxOpen, fromBase64, MIME, toBase64 } from '../client-core.js'
import { trackedBulkWorkset } from '../docx-editor.js'
import { bookmarkNameFor } from '../word-search.js'

const downloadBlob = (bytes, type, filename) => {
  const url = URL.createObjectURL(new Blob([bytes], { type })), a = document.createElement('a')
  a.href = url; a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function createSnapshotAndCrOps(s, { save }) {
  const readReviewSnapshotState = async () => {
    if (!s.documentRef.current) return
    const opened = await fetchDocxOpen(s.documentRef.current.id, s.documentRef.current.revision)
    const r = await api('docx-metadata/snapshot', { contentBase64: opened.contentBase64, action: 'read', documentId: s.documentRef.current.id })
    if (s.alive.current) s.setSnap({ ...r, revision: s.documentRef.current.revision })
  }
  const writeReviewSnapshot = () => s.act(async () => {
    if (!s.documentRef.current) throw new Error('先打开文书'); if (s.dirtyRef.current) await save()
    const changes = await api('docx/changes?documentId=' + encodeURIComponent(s.documentRef.current.id)), decisions = {}
    for (const r of changes.items || []) decisions[String(r.id)] = ['accepted', 'rejected'].includes(r.status) ? r.status : 'pending'
    const opened = await fetchDocxOpen(s.documentRef.current.id, s.documentRef.current.revision)
    const r = await api('docx-metadata/snapshot', { contentBase64: opened.contentBase64, action: 'write', snapshot: { savedAt: new Date().toISOString(), sourceRevision: s.documentRef.current.revision, result: { documentId: s.documentRef.current.id, title: s.documentRef.current.title }, decisions } })
    await api('docx/save', { documentId: s.documentRef.current.id, expectedRevision: s.documentRef.current.revision, contentBase64: r.contentBase64, note: '写入审查快照（内部 customXml 部件）' })
    await s.refresh(); await readReviewSnapshotState()
    if (s.alive.current) s.setNotice('审查快照已写入内部部件（决定 ' + Object.keys(decisions).length + ' 条）；外发稿件请走「外发副本」。')
  })
  const refreshChangeRequests = async () => { if (!s.documentRef.current) return; const r = await api('change-requests/pending?documentId=' + encodeURIComponent(s.documentRef.current.id)); if (s.alive.current) s.setCrPending(r.items || []) }
  const createChangeRequest = () => s.act(async () => {
    if (!s.documentRef.current) throw new Error('先打开文书')
    const r = await api('change-requests/create', { documentId: s.documentRef.current.id, baseRevision: s.documentRef.current.revision, requester: '我方律师', reviewer: s.crForm.reviewer.trim(), category: s.crForm.category, scope: s.crForm.scope.split(/[,，;；\s]+/).filter(Boolean), note: s.crForm.note.trim() })
    await refreshChangeRequests(); if (s.alive.current) s.setNotice('变更请求已创建（pending）· ' + r.request.id + ' · 复核人 ' + r.request.reviewer)
  })
  const decideChangeRequest = (row, action) => s.act(async () => {
    const r = await api(action === 'approve' ? 'change-requests/approve' : 'change-requests/reject', { id: row.id, documentId: s.documentRef.current.id, by: '我方律师' })
    await refreshChangeRequests(); if (s.alive.current) s.setNotice(r.nextStep)
  })
  const refreshNegRows = async () => { if (!s.negForm.contractId) return; const r = await apiCases('deals/clauses/status?contractId=' + encodeURIComponent(s.negForm.contractId)); if (s.alive.current) s.setNegRows(r.items || []) }
  const loadNegContracts = () => s.act(async () => {
    if (!s.negForm.dealId.trim()) throw new Error('先填交易 id（dealId）')
    const rows = (await apiCases('deals/item?id=' + encodeURIComponent(s.negForm.dealId.trim()))).contracts || []
    if (s.alive.current) { s.setNegContracts(rows); if (rows.length && !rows.some((r) => r.id === s.negForm.contractId)) s.setNegForm((st) => ({ ...st, contractId: rows[0].id })) }
  })
  const recordNegRound = () => s.act(async () => {
    const actor = s.negForm.actor.trim() || '我方律师'
    const r = await apiCases('deals/clauses/round', { contractId: s.negForm.contractId, clauseKey: s.negForm.clauseKey.trim(), status: s.negForm.status, actor, source: s.negForm.source, basis: s.negForm.basis.trim(), ...(s.negForm.source === 'lawyer' ? { confirmedBy: actor } : {}) })
    await refreshNegRows(); if (s.alive.current) s.setNotice('已登记谈判轮次 · ' + r.clause.clauseKey + ' → ' + r.clause.status + (r.clause.suggested ? '（模型建议·未人工确认）' : ''))
  })
  const projectNegotiation = () => s.act(async () => {
    if (!s.documentRef.current) throw new Error('先打开文书')
    const opened = await fetchDocxOpen(s.documentRef.current.id, s.documentRef.current.revision)
    const r = await api('docx-metadata/negotiation', { contentBase64: opened.contentBase64, action: 'write', items: s.negRows })
    await api('docx/save', { documentId: s.documentRef.current.id, expectedRevision: s.documentRef.current.revision, contentBase64: r.contentBase64, note: '写入谈判状态便携投影（内部 customXml 部件）' })
    await s.refresh(); if (s.alive.current) s.setNotice('谈判投影已写入内部部件（' + Object.keys(r.projection.status).length + ' 条；parked 不投影、conceded 不外发）。')
  })
  const readNegCandidate = () => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); const opened = await fetchDocxOpen(s.documentRef.current.id, s.documentRef.current.revision); const r = await api('docx-metadata/negotiation', { contentBase64: opened.contentBase64, action: 'read' }); if (s.alive.current) s.setNegCandidate(r) })
  return { readReviewSnapshotState, writeReviewSnapshot, refreshChangeRequests, createChangeRequest, decideChangeRequest, refreshNegRows, loadNegContracts, recordNegRound, projectNegotiation, readNegCandidate }
}

function createStructuralAndTrackedOps(s, { save, open }) {
  const refreshStructural = async () => { if (!s.documentRef.current) return; const r = await api('structural-list?documentId=' + encodeURIComponent(s.documentRef.current.id)); if (s.alive.current) s.setStructuralItems(r.items || []) }
  const applyStructural = (row) => s.act(async () => {
    if (!s.documentRef.current) throw new Error('先打开文书')
    const r = await api('structural-apply', { proposalId: row.id, expectedRevision: s.documentRef.current.revision }); await refreshStructural()
    if (s.alive.current) s.setNotice(r.status === 'applied' ? '结构提案已按原生修订写入 · 版本 r' + r.revision + '，接受/拒绝请在下方决定' : r.status === 'native_operation' ? '该段距目标走 OnlyOffice 原生 typed 修订（由编辑器面执行）' : '结构提案状态：' + r.status)
  })
  const decideStructural = (row, action) => s.act(async () => {
    if (!s.documentRef.current) throw new Error('先打开文书')
    const r = await api('structural-decide', { proposalId: row.id, expectedRevision: s.documentRef.current.revision, action }); await refreshStructural()
    if (s.alive.current) s.setNotice('已' + (action === 'accept' ? '接受' : '拒绝') + '结构提案 · 版本 r' + r.revision)
  })
  const refreshTracked = async () => { if (!s.documentRef.current) return; const r = await api('docx/tracked-changes?documentId=' + encodeURIComponent(s.documentRef.current.id)); if (s.alive.current) { s.setTracked(r.items || []); s.setTrackedScope(r.scope || ''); s.setBulk((st) => ({ ...st, checked: {} })) } }
  const hydrateStatuses = async () => {
    if (!s.documentRef.current) return
    const byChange = new Map(); let after = '0'
    for (let b = 0; b < 2; b++) {
      const r = await api('docx/changes?documentId=' + encodeURIComponent(s.documentRef.current.id) + '&after=' + encodeURIComponent(after))
      for (const row of r.items || []) for (const id of row.changeIds || []) byChange.set(String(id), row)
      if (r.cursor === undefined || Number(r.cursor) <= Number(after)) break
      after = String(r.cursor)
    }
    if (!byChange.size || !s.alive.current) return
    s.setProposals((rows) => rows.map((it) => { const hit = (it.changeIds || it.change_ids || []).map(String).find((id) => byChange.has(id)); return hit ? { ...it, status: byChange.get(hit).status, revision: byChange.get(hit).revision } : it }))
  }
  const refreshTriageMarks = async () => {
    const rid = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jc.lastReviewId') : null
    if (!rid || !s.documentRef.current) { if (s.alive.current) s.setTriageMarks(new Map()); return }
    const r = await apiCases('nonlit/reviews/changes/triage?reviewId=' + encodeURIComponent(rid)), marks = new Map()
    for (const row of r.triages || []) { const id = String(row.change_id); if (!marks.has(id) && row.status === 'final' && ['accept', 'review', 'reject'].includes(row.verdict)) marks.set(id, row) }
    if (s.alive.current) s.setTriageMarks(marks)
  }
  const bulkDecide = (action) => s.act(async () => {
    if (!s.documentRef.current) throw new Error('先打开文书')
    const ids = trackedBulkWorkset(s.tracked, s.bulk).filter((r) => s.bulk.checked[r.id]).map((r) => r.id)
    if (!ids.length) throw new Error('没有勾选任何修订：空筛选不做隐式全选，请先勾选再确认')
    if (s.dirtyRef.current) await save()
    const r = await api('docx/decide', { document_id: s.documentRef.current.id, expected_revision: s.documentRef.current.revision, action, change_ids: ids })
    await open(s.documentRef.current.id, true)
    if (s.alive.current) s.setNotice('已' + (action === 'accept' ? '接受' : '拒绝') + '所选 ' + ids.length + ' 项修订 · 版本 r' + r.revision)
  })
  return { refreshStructural, applyStructural, decideStructural, refreshTracked, hydrateStatuses, refreshTriageMarks, bulkDecide }
}

function createW10ReviewOps(s, { onNavigateApplication, reviewRows }) {
  const navigateDocumentIntent = (kind, extra = {}) => { const doc = s.documentRef.current; if (!doc) return s.setError('请先选择文书'); if (!onNavigateApplication?.('docs-writing', { caseId: doc.case_id }, { id: crypto.randomUUID(), kind, payload: { docId: doc.id, revision: doc.revision, ...extra } })) s.setError('文书入口不可用') }
  const openTriageReview = () => { const rid = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jc.lastReviewId') : null; if (!rid) return; if (!onNavigateApplication?.('case-nonlit', undefined, { id: crypto.randomUUID(), kind: 'openReviewSub', payload: { reviewId: rid } })) return s.setError('合同审查项目入口不可用'); if (s.alive.current) s.setNotice('已转到合同审查项目，正在定位 ' + rid) }
  const onStanceChange = (docId, patch) => s.setStanceByDoc((st) => ({ ...st, [docId]: { ...(st[docId] ?? {}), ...patch, locked: false } }))
  const onStanceConfirm = (docId) => {
    const doc = s.documentRef.current; if (!doc || doc.id !== docId) return s.setError('请先打开要确认立场的文书')
    const draft = s.stanceByDoc[docId] ?? {}; if (['partyId', 'role'].some((k) => !(draft[k] ?? '').trim())) return s.setError('立场当事人与角色未确认（角色与实际当事人分开；空/多候选保持待确认，不代选）')
    const locked = { ...draft, documentId: docId, revision: doc.revision, locked: true, confirmedAt: new Date().toISOString() }
    s.setStanceByDoc((st) => ({ ...st, [docId]: locked })); try { sessionStorage.setItem('jc.contractStance', JSON.stringify(locked)) } catch {}
    if (s.alive.current) s.setNotice('立场已确认（锁 r' + doc.revision + '）：' + [['partyId', '当事人'], ['role', '角色'], ['purpose', '目的'], ['type', '类型'], ['riskScale', '尺度']].map(([k, l]) => l + '=' + (locked[k] || '待确认')).join(' · '))
  }
  const exportDeliverySet = () => s.act(async () => {
    if (!s.documentRef.current) throw new Error('先打开文书'); const rid = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jc.lastReviewId') : null
    if (!rid) throw new Error('本版还没有合同智审意见：先在合同审查项目跑智审，三套产物出自同一审查改动集')
    const accepted = ((await apiCases('nonlit/reviews/item?id=' + encodeURIComponent(rid))).issues ?? []).filter((r) => r.decision === 'accepted')
    if (!accepted.length) throw new Error('没有已采纳的审查意见：未采纳意见不改正文，导出只含已选定改动集')
    const r = await api('deliveries/review/freeze', { documentId: s.documentRef.current.id, revision: s.documentRef.current.revision, sets: ['redline', 'clean', 'memo'], header: { title: '审查意见书', sourceDocumentId: s.documentRef.current.id, sourceRevision: s.documentRef.current.revision }, items: accepted.map((x) => ({ id: x.id, find: x.quote, replace: x.replacement ?? '', action: (x.replacement ?? '') !== '' ? 'apply' : 'comment', occurrence: x.occurrence, reason: x.reason, severity: x.severity })) })
    s.setDeliverySet(r.delivery ?? r); const failed = (r.delivery?.items ?? []).filter((x) => x.status === 'rejected' || x.status === 'not-found').length
    if (s.alive.current) s.setNotice('三套产物已冻结导出（同 r' + s.documentRef.current.revision + '）' + (failed ? '；失败 ' + failed + ' 条三卡同列' : ''))
  })
  const runRedlineReduction = () => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); const r = await api('review/redux', { documentId: s.documentRef.current.id, revision: s.documentRef.current.revision }); s.setReduxTable(r); if (s.alive.current) s.setNotice('归约：' + r.table.arithmetic + (r.table.complete ? '（全量）' : '（未归 ' + r.table.unaccounted.length + ' 条，不发全量页）')) })
  const generateMemo = () => s.act(async () => {
    if (!s.documentRef.current) throw new Error('先打开文书'); const rid = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jc.lastReviewId') : null
    const detail = rid ? await apiCases('nonlit/reviews/item?id=' + encodeURIComponent(rid)).catch(() => null) : null
    const issues = (detail?.issues ?? []).slice(0, 50), flags = (detail?.issues ?? []).filter((r) => r.decision === 'open' && (r.severity ?? '') === 'low').slice(0, 20)
    const r = await api('review/memo', { documentId: s.documentRef.current.id, revision: s.documentRef.current.revision, title: '审查意见书 · ' + (s.documentRef.current.title || ''), findings: issues.map((x, i) => ({ clauseName: x.clause ?? x.quote?.slice(0, 24) ?? '条款', severity: x.severity, reason: x.reason, quote: x.quote, anchor: x.clauseKey ? bookmarkNameFor(x.clauseKey, i) : undefined, decision: x.decision === 'accepted' ? 'accepted' : x.decision === 'rejected' ? 'rejected' : 'open' })), flags: flags.map((x) => ({ clauseName: x.clause ?? x.quote?.slice(0, 24) ?? '注意项', takeaway: x.reason, severity: x.severity })), unreviewedScope: '快览/归约面之外段落未审；全文审查走合同审查流水线' })
    s.setMemoView(r); if (s.alive.current) s.setNotice('意见书已生成' + (r.memoDocx ? '（DOCX doc ' + r.memoDocx.documentId + '）' : '（仅 Markdown）'))
  })
  const runVerifyGates = () => s.act(async () => {
    if (!s.documentRef.current) throw new Error('先打开文书'); const doc = s.documentRef.current
    const citations = reviewRows.filter((r) => String(r.text ?? '').trim() !== '').slice(0, 50).map((r) => ({ documentId: doc.id, revision: doc.revision, quote: String(r.text).slice(0, 400) }))
    const report = await api('verify/run', { deliverable: { documentId: doc.id, revision: doc.revision, title: doc.title ?? '', kind: 'docx' }, sourceDocument: { documentId: doc.id, revision: doc.revision }, citations, values: [], redlines: s.tracked.slice(0, 100).map((r) => ({ changeId: r.id, revision: doc.revision })) })
    s.setVerifyReport(report); if (s.alive.current) s.setNotice('六闸核查：' + report.status + '（详见报告卡）')
  })
  const generateInsights = () => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); const doc = s.documentRef.current, r = await api('insights/generate', { documentId: doc.id, revision: doc.revision, contextIds: [] }), list = await api('insights?documentId=' + encodeURIComponent(doc.id)); s.setInsightState({ ...r, items: (list.items ?? []).filter((x) => x.roundId === r.roundId) }); if (s.alive.current) s.setNotice('快览：' + (r.note || r.parseNote || (r.risks?.length ?? 0) + ' 条注意项')) })
  const confirmInsightTask = (row) => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); const d = await apiButler('tasks/derive', { origin: { kind: 'doc-insight', id: row.id, action: 'confirm' }, confirmCreateTask: true }), taskId = d.task?.id ?? d.id ?? ''; await api('insights/confirm', { id: row.id, linkedTaskId: taskId }); const list = await api('insights?documentId=' + encodeURIComponent(s.documentRef.current.id)); s.setInsightState((st) => ({ ...(st ?? {}), items: list.items ?? [] })); if (s.alive.current) s.setNotice('注意项已确认为待办' + (taskId ? '（task ' + taskId + '）' : '')) })
  const jumpToMemoAnchor = (anchor, text) => { if (!s.documentRef.current) return s.setError('请先选择文书'); navigateDocumentIntent('focusClause', { clauseId: anchor, bookmark: anchor, fallbackText: text }) }
  return { navigateDocumentIntent, openTriageReview, onStanceChange, onStanceConfirm, exportDeliverySet, runRedlineReduction, generateMemo, runVerifyGates, generateInsights, confirmInsightTask, jumpToMemoAnchor }
}

function createBulkScopeOps(s, { save, open }) {
  const bulkDecideByScope = (scope, action) => s.act(async () => {
    if (!s.documentRef.current || !s.editor.current) throw new Error('先打开文书并载入编辑器')
    if (s.bulkRunning.current) throw new Error('批量处置进行中：连续触发只执行一次，请等待当前批量完成')
    if (s.dirtyRef.current) await save()
    s.bulkRunning.current = true
    try {
      const items = (await api('docx/tracked-changes?documentId=' + encodeURIComponent(s.documentRef.current.id))).items || [], lit = (s.bulk.literal || '').trim(), auth = s.bulk.author || ''
      const workset = scope === 'literal' ? (lit === '' ? [] : items.filter((r) => String(r.text || '').includes(lit))) : scope === 'author' ? (auth === '' ? [] : items.filter((r) => r.author === auth)) : items
      if (!workset.length) throw new Error('当前筛选没有修订：空筛选不做隐式全选，请先确认范围再批量')
      const targetIds = new Set(workset.map((r) => r.id))
      const overlap = items.filter((r) => !targetIds.has(r.id) && String(r.text || '').trim() !== '' && workset.some((p) => String(p.text || '').trim() !== '' && (String(p.text).includes(String(r.text)) || String(r.text).includes(String(p.text)))))
      const listed = workset.map((r) => '#' + r.id + ' ' + (r.author || '未记作者') + '·' + (String(r.text || '').trim() === '' ? (r.kind === 'formatting' ? '格式项' : '无文字项') : String(r.text).slice(0, 20))).join('；')
      const opening = '批量' + (action === 'accept' ? '接受' : '拒绝') + ' ' + workset.length + ' 项修订：\n' + listed + (overlap.length ? '\n\n预警：另有 ' + overlap.length + ' 项未决修订与所选目标文本重叠（' + overlap.map((r) => '#' + r.id).join('、') + '）——它们保持原样，不被隐式清空，可先人工核对。' : '') + '\n\n确认执行？（失败项留待决，可单独重试）'
      if (!confirm(opening)) { if (s.alive.current) s.setNotice('已取消批量处置：未改动任何修订'); return }
      let done = 0, succeeded = 0, failed = 0; const failures = []
      for (const row of workset) {
        if (!s.alive.current) break
        try { const r = await api('docx/decide', { document_id: s.documentRef.current.id, expected_revision: s.documentRef.current.revision, action, change_ids: [row.id] }); succeeded++; if (r.revision) s.documentRef.current = { ...s.documentRef.current, revision: r.revision } }
        catch (f) { failed++; failures.push({ id: row.id, error: f.message }) }
        done++; if (s.alive.current) s.setBulkProgress({ done, total: workset.length, succeeded, failed, remaining: workset.length - done })
      }
      const after = (await api('docx/tracked-changes?documentId=' + encodeURIComponent(s.documentRef.current.id)).catch(() => ({ items: [] }))).items || []
      if (s.alive.current) {
        s.setBulkProgress({ done, total: workset.length, succeeded, failed, remaining: after.length })
        s.setNotice('批量完成：尝试 ' + done + '/' + workset.length + ' · 成功 ' + succeeded + ' · 失败 ' + failed + ' · 原生修订剩余 ' + after.length + ' 项' + (failed ? '（失败项保留待决，可单独重试）' : '') + (done < workset.length ? '（中途停止，剩余 ' + (workset.length - done) + ' 项未处理）' : ''))
        if (failures.length) s.setError('批量中有 ' + failed + ' 项未完成：' + failures.map((r) => '#' + r.id + ' ' + r.error).join('；'))
      }
      await open(s.documentRef.current.id, true)
    } finally { s.bulkRunning.current = false }
  })
  return { bulkDecideByScope }
}

function createReviewAndExchangeOps(s, { save }) {
  const reviewItems = (st) => [{ issueId: 'issue-1', find: st.find.trim(), context: st.context.trim() || undefined, suggestion: st.suggestion.trim() || undefined, replace: st.replace.trim() || undefined }]
  const precheckReview = () => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); if (s.dirtyRef.current) await save(); const r = await api('reviews/precheck', { documentId: s.documentRef.current.id, revision: s.documentRef.current.revision, items: reviewItems(s.reviewInput) }); if (s.alive.current) s.setReviewInput((st) => ({ ...st, precheck: r.items[0] || null })) })
  const submitReviewInputs = () => s.act(async () => {
    if (!s.documentRef.current) throw new Error('先打开文书'); if (s.dirtyRef.current) await save()
    const overlap = s.tracked.filter((r) => String(r.text || '').trim() !== '' && String(r.text).includes(s.reviewInput.find.trim()))
    if (overlap.length && !confirm('预警：当前有 ' + overlap.length + ' 项未决修订与定位短语重叠——本次审查按当前版本 accepted 视图读数，重叠旧修订保持原样，不被隐式清空。继续提交？')) { if (s.alive.current) s.setNotice('已取消提交：未抢锁、未写入'); return }
    const r = await api('reviews/lock', { documentId: s.documentRef.current.id, expectedRevision: s.documentRef.current.revision, holder: '侧栏审查输入', items: reviewItems(s.reviewInput) })
    if (s.alive.current) { s.setReviewInput((st) => ({ ...st, review: r.review, precheck: null })); s.setNotice('已提交审查（抢锁成功）· 序 ' + r.review.issue_seq + ' · 基版 r' + r.review.base_revision) }
  })
  const undoReview = () => s.act(async () => { if (!s.reviewInput.review) throw new Error('没有可撤销的本次审查'); if (!s.documentRef.current) throw new Error('先打开文书'); const r = await api('reviews/undo', { reviewId: s.reviewInput.review.id, expectedRevision: s.documentRef.current.revision }); if (s.alive.current) { s.setReviewInput((st) => ({ ...st, review: r.review })); s.setNotice('已撤销本次审查 · DOCX 原件与 section 意见恢复到 r' + r.revision + '（同版）') } })
  const downloadTurnFinal = (group) => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); const rev = Math.max(...group.members.map((r) => Number(r.revision) || 0)); if (!rev) throw new Error('组内没有可下载的版本'); const r = await fetchDocxOpen(s.documentRef.current.id, rev); downloadBlob(fromBase64(r.contentBase64), MIME, r.filename || (s.documentRef.current.title || '文书') + '-r' + rev + '.docx'); if (s.alive.current) s.setNotice('已下载 Agent 修订组最终稿 · 版本 r' + rev) })
  const prepareExchange = () => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); if (s.dirtyRef.current) throw new Error('当前原稿有未保存编辑：请先保存或放弃，再准备发件（不静默刷新）'); const r = await api('exchanges-prepare', { documentId: s.documentRef.current.id, revision: s.documentRef.current.revision, party: s.exchangeForm.party.trim() || undefined, marker: true }); downloadBlob(fromBase64(r.contentBase64), MIME, (s.documentRef.current.title || '文书') + '-发件副本-r' + r.revision + '.docx'); if (s.alive.current) s.setExchanges((st) => ({ ...st, prepared: { exchangeId: r.exchangeId, revision: r.revision, sha256: r.sha256, marker: r.marker } })) })
  const registerExchangeSent = () => s.act(async () => { const p = s.exchanges.prepared; if (!p) throw new Error('先准备发件副本'); const r = await api('exchanges-sent', { exchangeId: p.exchangeId, documentId: s.documentRef.current.id, revision: p.revision, sha256: p.sha256, party: s.exchangeForm.party.trim() || undefined, requestId: s.exchangeForm.requestId.trim() || 'send-' + s.documentRef.current.id + '-r' + p.revision }); if (s.alive.current) s.setNotice(r.retry ? '该请求标识已登记过发件（幂等返回原回执）' : '发件已登记 · request ' + (r.receipt.requestId || '')) })
  const inspectReturn = (file) => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); const r = await api('exchanges-received', { documentId: s.documentRef.current.id, mode: 'inspect', filename: file.name, contentBase64: toBase64(new Uint8Array(await file.arrayBuffer())) }); if (s.alive.current) s.setExchanges((st) => ({ ...st, inspection: r.inspection, receipt: null })) })
  const registerReturn = () => s.act(async () => {
    if (!s.documentRef.current) throw new Error('先打开文书'); if (!s.exchanges.inspection) throw new Error('先上传回稿检查候选')
    const base = Number(s.exchangeForm.baseRevision); if (!Number.isSafeInteger(base) || base < 1) throw new Error('先填基版 revision（回稿从哪一版改出）')
    const file = s.exchangeInput.current?.files?.[0]; if (!file) throw new Error('先上传回稿文件')
    const r = await api('exchanges-received', { documentId: s.documentRef.current.id, mode: 'receipt', baseRevision: base, requestId: s.exchangeForm.requestId.trim() || 'return-' + s.documentRef.current.id + '-' + base, party: s.exchangeForm.party.trim() || undefined, filename: file.name, contentBase64: toBase64(new Uint8Array(await file.arrayBuffer())) })
    if (s.alive.current) s.setExchanges((st) => ({ ...st, receipt: r.receipt }))
  })
  const adoptReturn = () => s.act(async () => { const rec = s.exchanges.receipt; if (!rec) throw new Error('先登记回稿'); if (s.dirtyRef.current) throw new Error('当前原稿有未保存编辑：请先保存或放弃，再确认采用（不静默刷新）'); const r = await api('exchanges-received', { documentId: s.documentRef.current.id, mode: 'adopt', exchangeId: rec.id, expectedRevision: s.documentRef.current.revision }); if (s.alive.current) s.setNotice('已确认采用回稿 · 新版本 r' + r.revision + '（旧版保历史；请手动重开文书载入新版本）') })
  const relinkReturn = () => s.act(async () => { const rec = s.exchanges.receipt; if (!rec) throw new Error('先登记回稿'); const base = Number(s.exchangeForm.baseRevision); if (!Number.isSafeInteger(base) || base < 1) throw new Error('先填新基版 revision'); const r = await api('exchanges-relink', { exchangeId: rec.id, baseRevision: base, requestId: 'relink-' + rec.id + '-' + base, reason: '侧栏改关联' }); if (s.alive.current) { s.setExchanges((st) => ({ ...st, receipt: r.receipt })); s.setNotice('已改关联到基版 r' + base + '（两份物理文书字节均未改动）') } })
  const refreshExchanges = async () => { if (!s.documentRef.current) return; const r = await api('exchanges-list?documentId=' + encodeURIComponent(s.documentRef.current.id)); if (s.alive.current) s.setExchanges((st) => ({ ...st, items: r.items || [] })) }
  return { precheckReview, submitReviewInputs, undoReview, downloadTurnFinal, prepareExchange, registerExchangeSent, inspectReturn, registerReturn, adoptReturn, relinkReturn, refreshExchanges }
}

function createHistoryMarkupRegistryOps(s, { open }) {
  const queryClauseHistory = () => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); const r = await api('clause-history', { documentId: s.documentRef.current.id, clauseText: s.historyQuery.text, expectedRevision: s.documentRef.current.revision }); if (s.alive.current) s.setHistoryQuery((st) => ({ ...st, result: r, source: null })) })
  const openHistorySource = async (round) => { const e = (round.reasons || []).find((r) => r.source); if (!e) throw new Error('该条没有可跳的来源记录'); const r = await api('clause-history/source', { documentId: s.documentRef.current.id, versionId: e.source.versionId, kind: e.source.kind, id: e.source.id, hash: e.source.hash }); downloadBlob(fromBase64(r.physical.contentBase64), MIME, (r.version.id || '来源') + '.docx'); if (s.alive.current) s.setHistoryQuery((st) => ({ ...st, source: r.version })) }
  const refreshMarkup = () => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); const r = await api('markup-list?documentId=' + encodeURIComponent(s.documentRef.current.id)); if (s.alive.current) { s.setMarkupItems(r.revisions || []); s.setMarkupDecide({}) } })
  const setMarkupDecision = (id, decision) => s.setMarkupDecide((st) => ({ ...st, [id]: decision }))
  const decideMarkup = () => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); const items = Object.entries(s.markupDecide).map(([id, decision]) => ({ id, decision })); if (!items.length) throw new Error('先为至少一条修订选择处置'); const r = await api('markup-decide', { documentId: s.documentRef.current.id, baseRevision: s.documentRef.current.revision, items }); await open(s.documentRef.current.id, true); if (s.alive.current) s.setNotice('markup 决定已提交 · r' + r.revision + '（接受 ' + r.counts.accepted + ' · 拒绝 ' + r.counts.rejected + ' · 保留 ' + r.counts.held + '）') })
  const refreshRegistry = () => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); const r = await api('proposals-status?documentId=' + encodeURIComponent(s.documentRef.current.id)); if (s.alive.current) s.setRegistry((st) => ({ ...st, status: r })) })
  const registerProposals = () => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); const f = s.registry.form; const r = await api('proposals-register', { documentId: s.documentRef.current.id, baseRevision: s.documentRef.current.revision, items: [{ kind: 'phrase', target: f.target, before: f.before, after: f.after, reason: f.reason }] }); await refreshRegistry(); if (s.alive.current) s.setNotice('已登记提案批次 ' + r.batchId + (r.superseded.length ? '（取代旧项 ' + r.superseded.length + ' 条）' : '')) })
  const applyProposals = () => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); if (s.dirtyRef.current) throw new Error('当前原稿有未保存编辑：请先保存或放弃，再成套应用'); const batchId = s.registry.status?.batchId; const r = await api('proposals-apply', { documentId: s.documentRef.current.id, baseRevision: s.documentRef.current.revision, ...(batchId ? { batchId } : {}) }); await refreshRegistry(); if (s.alive.current) s.setNotice('提案已成套应用 · r' + r.revision + '（applied_native_pending）') })
  return { queryClauseHistory, openHistorySource, refreshMarkup, setMarkupDecision, decideMarkup, refreshRegistry, registerProposals, applyProposals }
}

export function useDocsReviewOps(s, deps) {
  return { ...createSnapshotAndCrOps(s, deps), ...createStructuralAndTrackedOps(s, deps), ...createW10ReviewOps(s, deps), ...createBulkScopeOps(s, deps), ...createReviewAndExchangeOps(s, deps), ...createHistoryMarkupRegistryOps(s, deps) }
}
