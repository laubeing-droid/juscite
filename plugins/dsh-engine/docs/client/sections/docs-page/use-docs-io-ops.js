import { API, api, fetchDocxOpen, fromBase64, invalidateDocxBytesCache, toBase64 } from '../client-core.js'
import { createWorkerDocxodus } from '../review-panels.js'
import { PDF_MIME } from '../../../shared/constants.js'

const downloadBlob = (bytes, type, filename) => {
  const url = URL.createObjectURL(new Blob([bytes], { type })), a = document.createElement('a')
  a.href = url; a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function createCaseAndTranslationIo(s, { save, open }) {
  const selectedBatch = () => s.documents.filter((r) => r.case_id === s.caseId && s.batchIds.includes(r.id)).map((r) => ({ id: r.id, revision: r.revision }))
  const batchZip = () => s.act(async () => {
    const input = { caseId: s.caseId, documentIds: selectedBatch(), mode: s.zipMode }, key = JSON.stringify(input)
    if (s.zipRequest.current?.key !== key) s.zipRequest.current = { key, id: crypto.randomUUID() }
    const res = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(API + 'zip', 'POST', JSON.stringify({ ...input, requestIndex: s.zipRequest.current.id }))
    const val = JSON.parse(res.body); if (!res.ok || !val.manifest) throw new Error(val.message || val.error || '打包未完成')
    if (s.caseRef.current === s.caseId) s.setBatchResult(val)
  })
  const compareSelected = (cursor = 0) => s.act(async () => { const [left, right] = selectedBatch(), r = await api('docx/compare-page', { caseId: s.caseId, left, right, cursor }); if (s.caseRef.current === s.caseId) s.setComparisonPage(r) })
  const copyCurrent = () => s.act(async () => { const e = s.documentRef.current, r = await api('docx/copy', { caseId: s.caseId, documentId: e.id, revision: e.revision, count: Number(s.copyCount), title: s.copyTitle }); if (s.caseRef.current === s.caseId) s.setCopyResponse(r); await s.refresh() })
  const replaceCurrent = (file) => s.act(async () => {
    const e = s.documentRef.current; if (!e || e.case_id !== s.caseId || s.dirtyRef.current) throw new Error('请先保存当前编辑，再整档替换')
    const r = await api('docx/replace-original', { caseId: s.caseId, documentId: e.id, expectedRevision: e.revision, contentBase64: toBase64(new Uint8Array(await file.arrayBuffer())) })
    invalidateDocxBytesCache(e.id); if (s.caseRef.current === s.caseId) await open(e.id, true, r.revision, '已整档替换并重新打开'); await s.refresh()
  })
  const assignCurrent = () => s.act(async () => {
    const target = s.assignCase.trim(); if (!target) throw new Error('未选择目标案件：取消选择不写案号')
    const e = s.documentRef.current; if (!e) throw new Error('先打开要归案的文书'); if (s.dirtyRef.current) await save()
    if (e.case_id === target) { s.setNotice('文书 ' + e.id + ' 已属案件 ' + target + '：重复归案不新增文书行、不改旧版附件'); return }
    const r = await api('documents/update', { id: e.id, case_id: target })
    s.setNotice('已归入案件 ' + target + '：文书 ' + (r.document?.id || e.id) + ' 仅改 case_id，原件与旧版附件未动'); await s.refresh(); await open(e.id, true, undefined, '已归入案件 ' + target)
  })
  const importAssign = (file) => s.act(async () => {
    const target = s.assignCase.trim(); if (!target) throw new Error('未选择目标案件：取消选择不写案号')
    const r = await api('docx/import', { filename: file.name, caseId: target, contentBase64: toBase64(new Uint8Array(await file.arrayBuffer())) })
    s.setNotice('新原件已归入案件 ' + target + '：文书 ' + r.document.id + '（回执 caseId=' + (r.document.case_id || target) + '）'); await s.refresh(); await open(r.document.id, false, undefined, '新原件已归入案件 ' + target)
  })
  const copyTemplate = () => s.act(async () => {
    const body = { sourceDocId: s.copyForm.sourceId, count: Number(s.copyForm.count) || 1, ...(s.copyForm.name.trim() !== '' ? { filename: s.copyForm.name.trim() } : {}) }
    const r = await api('documents/copy-template', body); await s.refresh(); const first = (r.documents || [])[0]; if (!first) throw new Error(r.failed?.[0]?.error || '复制未产出副本')
    const placeholders = [...new Set([...(first.content || '').matchAll(/\{\{\s*([^{}\n]+?)\s*\}\}/g)].map((x) => x[1]))]
    if (s.alive.current) s.setCopyResult({ sourceDocId: body.sourceDocId, revision: r.source ? r.source.revision : '', partial: r.partial, failed: r.failed || [], copies: r.documents || [], placeholders })
    await open(first.id, true); if (s.alive.current) s.setNotice('已复制 ' + r.count + ' 份副本 · 源 ' + body.sourceDocId + '@' + (r.source ? r.source.revision : '') + (r.partial ? ' · 部分失败：' + r.failed.map((x) => x.filename).join('、') : '') + '（原件保持不变）')
  })
  const translateSegments = () => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); const r = await api('translations/translate', { documentId: s.documentRef.current.id, revision: s.documentRef.current.revision, targetLanguage: s.trans.target.trim(), ...(s.trans.jurisdiction.trim() ? { jurisdiction: s.trans.jurisdiction.trim() } : {}), ...(s.trans.segments.trim() ? { segments: s.trans.segments.split(/[,，\s]+/).map(Number).filter(Number.isSafeInteger) } : {}) }); if (s.alive.current) s.setTrans((st) => ({ ...st, draft: r.draft, warnings: r.warnings || [], notice: r.notice || '' })) })
  const confirmSegment = (row, confirmed) => s.act(async () => { const r = await api('translations/confirm', { draftId: row.draft_id, paragraphIndex: row.paragraphIndex, confirmed }); if (s.alive.current) s.setTrans((st) => ({ ...st, draft: r.draft, notice: confirmed ? '已确认段 ' + row.paragraphIndex : '已撤销段 ' + row.paragraphIndex + ' 的确认' })) })
  const exportTranslation = () => s.act(async () => { if (!s.trans.draft) throw new Error('先按段翻译并逐段确认'); const r = await api('translations/export', { draftId: s.trans.draft.id }); downloadBlob(r.content, 'text/markdown', '翻译草稿-已确认' + r.confirmed_count + '段-' + s.trans.draft.id + '.md'); if (s.alive.current) s.setNotice('已单独导出已确认 ' + r.confirmed_count + '/' + r.total + ' 段（辅助稿，原 DOCX 未改动）') })
  return { selectedBatch, batchZip, compareSelected, copyCurrent, replaceCurrent, assignCurrent, importAssign, copyTemplate, translateSegments, confirmSegment, exportTranslation }
}

function createDeliveryAndContextIo(s) {
  const refreshDeliveries = async () => { if (!s.documentRef.current) return; const r = await api('review-deliveries?review_id=' + encodeURIComponent(s.documentRef.current.id)); if (s.alive.current) { s.setDeliveries(r.items || []); s.setReconcileResult(null) } }
  const snapshotDelivery = () => s.act(async () => {
    if (!s.documentRef.current) throw new Error('先打开文书')
    const r = await api('review-deliveries/snapshot', { review_id: s.documentRef.current.id, revision: s.documentRef.current.revision, kind: s.deliveryForm.kind, audience: s.deliveryForm.audience.trim(), channel: s.deliveryForm.channel, ...(s.deliveryForm.text.trim() ? { clean_copy: s.deliveryForm.text } : {}) })
    await refreshDeliveries(); if (s.alive.current) s.setNotice('已保存交付草稿快照 · ' + r.delivery.id + ' · 长度 ' + r.length.words + '/' + r.length.cap + (r.length.pass ? ' 过' : ' 拒'))
  })
  const registerDelivery = (mode, row) => s.act(async () => { const r = mode === 'pending' ? await api('review-deliveries/sign-pending', { id: row.id }) : await api('review-deliveries/register', { id: row.id, expected_revision: row.review_revision }); await refreshDeliveries(); if (s.alive.current) s.setNotice(mode === 'pending' ? '已转待签（未收签字仍是草稿/待签）· ' + row.id : '已登记交付（artifact_role=deliverable）· ' + (r.document ? r.document.id : row.id)) })
  const reconcileDelivery = (row) => s.act(async () => { const r = await api('review-deliveries/reconcile', { id: row.id }); if (s.alive.current) s.setReconcileResult(r) })
  const sendDelivery = (row) => s.act(async () => { const ev = prompt('发送证据注记（如 SMTP message id / 回执编号；无证据不写已发送）') || ''; if (!ev.trim()) throw new Error('缺少发送证据注记：未真实发送不写已发送'); const r = await api('review-deliveries/send', { id: row.id, evidence: ev.trim() }); await refreshDeliveries(); if (s.alive.current) s.setNotice('已标记已发送（不含送达语义）· ' + r.delivery.id) })
  const registerPlainLanguage = () => s.act(async () => {
    if (!s.documentRef.current) throw new Error('先打开原件')
    const r = await api('review-deliveries/plain-language', { document_id: s.documentRef.current.id, revision: s.documentRef.current.revision, explanation: s.plain.explanation, ...(s.plain.audience.trim() ? { title: (s.documentRef.current.title || '文书') + ' 白话解释（' + s.plain.audience.trim() + '）' } : {}) })
    await s.refresh(); if (s.alive.current) { s.setPlain((st) => ({ ...st, result: { derivedId: r.derived.id, canonicalId: r.canonical.id, canonicalRevision: r.canonical.revision } })); s.setNotice('已登记白话解释派生文档 · 原件 r' + r.canonical.revision + ' 未改动 · ' + r.derived.id) }
  })
  const loadComplianceManifest = () => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); const r = await api('review-deliveries/compliance-manifest?review_id=' + encodeURIComponent(s.documentRef.current.id)); if (s.alive.current) s.setCompliance((st) => ({ ...st, manifest: r })) })
  const refreshContexts = async () => { if (!s.documentRef.current) return; const r = await api('documents/context?id=' + encodeURIComponent(s.documentRef.current.id)); if (s.alive.current) s.setContexts(r.contexts || []) }
  const mountContextFile = () => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); const r = await api('documents/context', { id: s.documentRef.current.id, contextDocumentId: s.contextForm.contextId.trim() }); if (s.alive.current) { s.setContextForm({ contextId: '' }); s.setNotice(r.created ? '已挂为上下文文件（双边可读）' : '该上下文文件已在列表中') } await refreshContexts() })
  const removeContextFile = (row) => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); await api('documents/context/remove', { id: s.documentRef.current.id, contextFileId: row.id }); if (s.alive.current) s.setNotice('已移除上下文关系（源文书保留）'); await refreshContexts() })
  const pollPreview = async (id) => { try { while (s.alive.current && s.documentRef.current?.id === id) { const r = await api('documents/preview-summary?id=' + encodeURIComponent(id)); if (!s.alive.current || s.documentRef.current?.id !== id) return; s.setPreview(r); if (r.status !== 'running') return; await new Promise((res) => setTimeout(res, 2000)) } } catch (f) { if (s.alive.current && s.documentRef.current?.id === id) s.setError(f.message) } }
  const generatePreview = () => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); const body = { id: s.documentRef.current.id, ...(s.previewForm.model.trim() ? { model: s.previewForm.model.trim() } : {}) }; const r = await api('documents/preview-summary', body); if (s.alive.current) s.setPreview(r); if (r.status === 'running') void pollPreview(body.id) })
  const cancelPreview = () => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); const r = await api('documents/preview-summary/cancel', { id: s.documentRef.current.id }); if (s.alive.current && r.status !== 'cancelling') s.setPreview(r) })
  const loadSourceDocument = () => s.act(async () => { const id = s.sourceForm.id.trim(); if (!id.startsWith('ldh:')) throw new Error('只支持 ldh: 前缀的供应商源文档 id'); const r = await api('source-documents/get?id=' + encodeURIComponent(id)); if (s.alive.current) { s.setSourceResult(r.document); s.setSourceVerification(null) } })
  const verifySourceQuote = () => s.act(async () => { if (!s.sourceResult) throw new Error('先读取源文档详情'); const r = await api('source-documents/get?' + new URLSearchParams({ id: s.sourceResult.document_id, quote: s.sourceForm.quote })); if (s.alive.current) { s.setSourceResult(r.document); s.setSourceVerification(r.verification) } })
  return { refreshDeliveries, snapshotDelivery, registerDelivery, reconcileDelivery, sendDelivery, registerPlainLanguage, loadComplianceManifest, mountContextFile, removeContextFile, generatePreview, cancelPreview, loadSourceDocument, verifySourceQuote }
}

function createBatchAndCompareOps(s, { save, open }) {
  const cancelCompare = () => { try { s.compareWorker.current?.terminate() } catch {} s.compareWorker.current = null; if (s.alive.current) s.setCompare((st) => ({ ...st, running: false, notice: '比较已取消，无结果保留' })) }
  const batchTemplateRef = (t) => ({ templateId: t.id, templateRevision: t.revision, documentId: t.docx_document_id || '', documentRevision: t.source_revision })
  const batchUpload = (file) => s.act(async () => {
    const t = s.templates.find((r) => r.id === s.batch.templateId); if (!t) throw new Error('先选择一个 DOCX 模板')
    const r = await api('template-batches/read', { templateRef: batchTemplateRef(t), filename: file.name, contentBase64: toBase64(new Uint8Array(await file.arrayBuffer())), encoding: s.batch.encoding })
    if (s.alive.current) s.setBatch((st) => ({ ...st, phase: 'mapping', read: r, mapping: r.mapping, preview: null, notice: '已读取 ' + r.rows.length + ' 行（自动匹配完成，请核对列映射' + (r.remembered ? ' · 已复用上次映射' : '') + '）' }))
  })
  const batchSetMapping = (k, col) => s.setBatch((st) => ({ ...st, mapping: { ...st.mapping, [k]: col || null } }))
  const batchPreview = () => s.act(async () => { const read = s.batch.read; if (!read?.rows?.length) throw new Error('先导入数据表'); const r = await api('template-batches/preview', { templateRef: read.template, columns: read.columns, mapping: s.batch.mapping, row: { row: read.rows[0].row, values: read.rows[0].values } }); if (s.alive.current) s.setBatch((st) => ({ ...st, preview: r, notice: '首行预览完成（' + r.engine + '）· 缺项 ' + r.missing.length + ' 个' })) })
  const pollBatch = async (id) => { const r = await api('template-batches/get?id=' + encodeURIComponent(id)); if (!s.alive.current) return; s.setBatch((st) => ({ ...st, batchStatus: r.batch.status, rows: r.rows, phase: r.batch.status === 'running' ? 'running' : st.phase })); if (r.batch.status === 'running') setTimeout(() => { if (s.alive.current) pollBatch(id) }, 800) }
  const batchStart = () => s.act(async () => { const read = s.batch.read; if (!read) throw new Error('先导入数据表'); const c = await api('template-batches/create', { caseId: s.current?.case_id || '', templateRef: read.template, columns: read.columns, mapping: s.batch.mapping, rows: read.rows, source: read.source }); const st = await api('template-batches/start', { id: c.id, mode: 'all' }); if (s.alive.current) s.setBatch((x) => ({ ...x, phase: 'running', batchId: c.id, notice: '批次已开始 · ' + st.started + ' 行' })); pollBatch(c.id) })
  const batchRetry = () => s.act(async () => { if (!s.batch.batchId) throw new Error('还没有批次'); const st = await api('template-batches/start', { id: s.batch.batchId, mode: 'failed' }); if (s.alive.current) s.setBatch((x) => ({ ...x, phase: 'running', notice: '只重试失败行 · ' + st.started + ' 行（已成功行不重造）' })); pollBatch(s.batch.batchId) })
  const batchCancel = () => s.act(async () => { if (!s.batch.batchId) throw new Error('还没有批次'); await api('template-batches/cancel', { id: s.batch.batchId }); if (s.alive.current) s.setBatch((x) => ({ ...x, notice: '已请求停止：未开始行不再跑，在跑行不登记结果，成功行保留' })); pollBatch(s.batch.batchId) })
  const batchDownload = (row) => s.act(async () => { if (!row.documentId) throw new Error('该行没有产物'); const r = await fetchDocxOpen(row.documentId, row.revision); downloadBlob(fromBase64(r.contentBase64), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', r.filename || ('批次行 ' + row.row + '.docx')) })
  const runCompare = (file) => s.act(async () => {
    const e = s.documentRef.current; if (!e) throw new Error('先打开文书'); if (s.dirtyRef.current) await save()
    const base = await fetchDocxOpen(e.id, e.revision)
    if (s.alive.current) s.setCompare((st) => ({ ...st, running: true, otherName: file.name, documentTitle: e.title, baseRevision: base.revision, currentRevision: e.revision, preview: null, notice: '', limitation: '覆盖范围：正文/页眉脚/脚注尾注的 Word 原生修订；仅格式差异或带既有修订的输入，结果只反映文字与修订面，不冒称格式比较。' }))
    try {
      const worker = await createWorkerDocxodus({ wasmBasePath: new URL('vendor/docxodus/dist/wasm/', s.assetBase).href, assetBase: s.assetBase, requestTimeoutMs: 180000 }); s.compareWorker.current = worker
      const redline = await worker.compareDocuments(fromBase64(base.contentBase64), new Uint8Array(await file.arrayBuffer()), { authorName: 'juscite' }), revisions = await worker.getRevisions(redline)
      worker.terminate(); if (!s.compareWorker.current || s.compareWorker.current !== worker) return; s.compareWorker.current = null
      if (s.alive.current) s.setCompare((st) => ({ ...st, running: false, preview: { revisions, redlineBase64: toBase64(redline) }, currentRevision: s.documentRef.current?.revision ?? base.revision }))
    } catch (f) { cancelCompare(); throw f }
  })
  const compareReference = () => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); if (s.dirtyRef.current) await save(); s.compareInput.current.click() })
  const saveCompareResult = (openAfter) => s.act(async () => {
    if (!s.compare.preview || !s.documentRef.current) throw new Error('先比较再另存'); if (s.documentRef.current.revision !== s.compare.currentRevision) throw new Error('当前版本已变化，预览作废——请重新比较')
    const r = await api('compare', { documentId: s.documentRef.current.id, baseRevision: s.compare.baseRevision, otherName: s.compare.otherName, otherBytes: s.compare.preview.redlineBase64 })
    await s.refresh(); if (openAfter) await open(r.result.documentId, true); if (s.alive.current) s.setNotice('比较红线已另存为新文书 ' + r.result.documentId + '（两份输入未改动）')
  })
  return { cancelCompare, batchUpload, batchSetMapping, batchPreview, batchStart, batchRetry, batchCancel, batchDownload, runCompare, compareReference, saveCompareResult }
}

function createRefFormatAndPrintOps(s, { save }) {
  const pickReferenceFormat = () => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); if (s.dirtyRef.current) await save(); s.refFormatInput.current.click() })
  const runReferenceFormat = (file) => s.act(async () => {
    const e = s.documentRef.current; if (!e) throw new Error('先打开文书')
    const r = await api('format/reference', { documentId: e.id, expected_revision: e.revision, reference_base64: toBase64(new Uint8Array(await file.arrayBuffer())), scope: s.refFormat.scope.trim() || 'all' })
    await s.refresh()
    if (s.alive.current) { s.setRefFormat((st) => ({ ...st, name: file.name, result: r })); const sec = r.sections || {}, ch = r.changes || {}; s.setNotice('已按参考格式对齐 section ' + JSON.stringify(sec.selected ?? []) + '（页面节 ' + (ch.page_sections_aligned ?? 0) + ' · 页眉 ' + (ch.headers_copied ?? 0) + ' · 页脚 ' + (ch.footers_copied ?? 0) + '）；原件未动，结果已入库副本 ' + (r.document_id || '') + '，请对照检查与原件差异。') }
  })
  const defaultPatchDecision = (action, preview) => s.act(async () => {
    if (!preview || typeof preview.approvalId !== 'string' || !preview.approvalId) throw new Error('本次预览未绑定审批，无法裁决')
    const res = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/approvals/' + encodeURIComponent(preview.approvalId), 'POST', JSON.stringify({ decision: action })), val = JSON.parse(res.body || '{}')
    if (!res.ok) throw new Error(val.message || val.error || '审批裁决未完成'); if (s.alive.current) s.setNotice('补丁预览已' + (action === 'allow' ? '批准' : '取消') + '（本次决定）· ' + preview.approvalId)
  })
  const loadPrintFavorites = async () => { try { const v = await api('print/favorites'); s.setPrintFavorites(Array.isArray(v.favorites) ? v.favorites : []) } catch { s.setPrintFavorites([]) } }
  const generatePrintStub = async () => {
    const cid = s.assignCase.trim(); if (!cid) { s.setPrintStub((c) => ({ ...c, notice: '先在上方输入目标案件 ID' })); return }
    s.setPrintStub((c) => ({ ...c, busy: true, notice: '' }))
    try { const v = await api('print/stub', { caseId: cid, taskType: 'handakte' }); s.setPrintStub((c) => ({ ...c, html: v.html, meta: v.stub, busy: false })) }
    catch (e) { s.setPrintStub((c) => ({ ...c, busy: false, notice: '打印桩生成失败：' + (e instanceof Error ? e.message : String(e)) })) }
  }
  const savePrintFavorite = async () => {
    if (!s.printStub.meta) return; const name = window.prompt('输入打印机名称（系统设置里的准确名称）'); if (!name?.trim()) return
    try { await api('print/favorites', { printerName: name.trim(), taskType: s.printStub.meta.taskType || 'handakte', displayLabel: window.prompt('显示名（可中文，留空=用打印机名）') ?? '' }); await loadPrintFavorites() }
    catch (e) { s.setPrintStub((c) => ({ ...c, notice: '收藏失败：' + (e instanceof Error ? e.message : String(e)) })) }
  }
  const removePrintFavorite = async (row) => { try { await api('print/favorites/delete', { printerName: row.printerName, taskType: row.taskType }); await loadPrintFavorites() } catch {} }
  const deliverPrintStub = async () => {
    if (!s.printStub.html || !s.printStub.meta) return; const gui = typeof window.dsGui !== 'undefined' ? window.dsGui : null
    if (!gui?.printSystem || !gui?.writeWorkspaceFile) { s.setPrintStub((c) => ({ ...c, notice: '当前环境不支持桌面打印投递' })); return }
    s.setPrintStub((c) => ({ ...c, busy: true, notice: '' }))
    try {
      const w = await gui.writeWorkspaceFile({ path: '打印桩/' + (s.printStub.meta.fileNumber || 'stub') + '.html', content: s.printStub.html }), r = await gui.printSystem({ path: w.path })
      s.setPrintStub((c) => ({ ...c, busy: false, notice: r && r.ok === false ? (r.error === 'NO_PRINTER_AVAILABLE' ? '系统未检测到可用打印机（可先「导出 PDF」）' : '打印未完成：' + (r.message || r.error)) : '系统打印对话框已关闭（打印结果以打印机为准）' }))
    } catch (e) { s.setPrintStub((c) => ({ ...c, busy: false, notice: '投递失败：' + (e instanceof Error ? e.message : String(e)) })) }
  }
  return { pickReferenceFormat, runReferenceFormat, defaultPatchDecision, loadPrintFavorites, generatePrintStub, savePrintFavorite, removePrintFavorite, deliverPrintStub }
}

function createStageOcrPdfAnnOps(s, { save }) {
  const stageStatusText = (r) => ({ staged: '待解析', ready: '解析完成', error: '解析失败', committed: '已采纳 · 来源 r' + r.material_revision, discarded: '已被新上传替换' }[r.status] || r.status)
  const stageUpload = (f) => s.act(async () => { await api('templates/stage', { filename: f.name, contentBase64: toBase64(new Uint8Array(await f.arrayBuffer())) }); await s.refreshStaged() })
  const stageRetry = (r) => s.act(async () => { await api('templates/stage/retry', { id: r.id }); await s.refreshStaged() })
  const stageRemove = (r) => s.act(async () => { await api('templates/stage/remove', { id: r.id }); await s.refreshStaged() })
  const stageCommit = (r) => s.act(async () => { await api('templates/stage/commit', { id: r.id }); await s.refreshStaged(); await s.refreshTemplates() })
  const openOfficeDownload = () => { const url = s.office?.download_url || 'https://www.libreoffice.org/'; if (window.dsGui && typeof window.dsGui.openExternal === 'function') window.dsGui.openExternal(url); else window.open(url, '_blank', 'noopener') }
  const localPathOf = (f) => { const p = window.dsGui && typeof window.dsGui.getLocalFilePath === 'function' ? window.dsGui.getLocalFilePath(f) : null; if (!p) throw new Error('无法取得本机文件路径，请从桌面文件选择器选择'); return p }
  const refreshEngines = () => api('ocr/engines').then((v) => { if (s.alive.current) s.setOcrEngines(v) })
  const patchJob = (id, patch) => s.setOcrJobs((rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  const startOcr = () => s.act(async () => { if (!s.ocrPaths.length) throw new Error('先选择要解析的文件'); const r = await api('ocr/start', { paths: s.ocrPaths, mode: s.ocrMode }); s.runningOcr.current.add(r.job.id); if (s.alive.current) { s.setOcrJobs((rows) => [{ ...r.job, mode: s.ocrMode }, ...rows]); s.setNotice('OCR 作业已启动 · ' + r.job.id) } })
  const cancelOcr = (j) => s.act(async () => { const r = await api('ocr/cancel', { id: j.id }); s.runningOcr.current.delete(j.id); patchJob(j.id, { status: r.status }); s.setNotice('已取消作业，已成产物保留 · ' + j.id) })
  const loadArtifacts = (j) => s.act(async () => { const r = await api('ocr/artifacts?id=' + encodeURIComponent(j.id)); patchJob(j.id, { artifacts: r.files }) })
  const downloadArtifact = (j, name) => s.act(async () => { const r = await api('ocr/artifacts?id=' + encodeURIComponent(j.id) + '&name=' + encodeURIComponent(name)); downloadBlob(r.content, /\.md$/i.test(name) ? 'text/markdown' : 'application/json', name.split('/').pop()) })
  const importDocling = (f) => s.act(async () => { const st = await api('ocr/import-stage', { sourcePath: localPathOf(f) }), rep = await api('ocr/docling-import', { path: st.path }); if (s.alive.current) { s.setDoclingReport(rep); s.setNotice('Docling JSON 已导入 · 段落 ' + rep.paragraph_count + ' · 图 ' + rep.image_count) } })
  const downloadRendition = (row) => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); const f = await api('documents/renditions?documentId=' + encodeURIComponent(s.documentRef.current.id) + '&revision=' + row.revision + '&kind=' + encodeURIComponent(row.kind) + '&download=1&format=json'); downloadBlob(fromBase64(f.contentBase64), PDF_MIME, f.filename); if (s.alive.current) s.setNotice('已下载版本 r' + row.revision + ' 的真实派生 PDF（' + row.kind + '）') })
  const exportPdf = () => s.act(async () => { if (!s.editor.current || !s.documentRef.current) throw new Error('先打开文书'); if (s.dirtyRef.current) await save(); const e = s.documentRef.current, bytes = await s.editor.current.save('PDF'); downloadBlob(bytes, PDF_MIME, (e.title || '文书').replace(/\.(docx|doc)$/i, '') + '-r' + e.revision + '.pdf'); if (s.alive.current) s.setNotice('已导出 PDF（编辑器原链，所见即所得）· 来源版本 r' + e.revision) })
  const exportPdfArchive = () => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); if (!s.pdfArchive.pdfa && !s.pdfArchive.tagged) throw new Error('先勾选 PDF/A-2b 或 tagged（普通 PDF 用「导出 PDF」）'); if (s.dirtyRef.current) await save(); const e = s.documentRef.current, r = await api('documents/pdf-export', { documentId: e.id, expected_revision: e.revision, pdfa: s.pdfArchive.pdfa, tagged: s.pdfArchive.tagged }); await downloadRendition({ revision: r.revision, kind: r.kind }); await s.refreshRenditions(); if (s.alive.current) s.setNotice('已导出 ' + (s.pdfArchive.pdfa ? 'PDF/A-2b' : '') + (s.pdfArchive.pdfa && s.pdfArchive.tagged ? '+' : '') + (s.pdfArchive.tagged ? 'tagged' : '') + ' PDF · 来源版本 r' + r.revision + ' · 引擎 ' + (r.engine || 'LibreOffice')) })
  const retryRendition = (row) => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); const r = await api('documents/pdf-export', { documentId: s.documentRef.current.id, revision: row.revision, pdfa: String(row.kind).includes('pdf-a'), tagged: String(row.kind).includes('tagged') }); await s.refreshRenditions(); if (s.alive.current) s.setNotice('PDF 派生重试成功 · 版本 r' + r.revision + '（' + r.kind + '）') })
  const renditionLabel = (kind) => ({ pdf: '普通 PDF', 'pdf-a': 'PDF/A-2b', 'pdf-tagged': 'tagged PDF', 'pdf-a+tagged': 'PDF/A-2b+tagged', 'doc-source': '原 .doc 来源' }[kind] || kind)
  const refreshAnnotations = async () => { if (!s.documentRef.current) return; const r = await api('annotations/list?documentId=' + encodeURIComponent(s.documentRef.current.id)); if (s.alive.current) s.setAnn((st) => ({ ...st, items: r.items || [], structural: r.structural?.groups || [] })) }
  const round2 = (v) => Math.round(v * 100) / 100
  const loadAnnotationPage = () => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); const r = await api('annotations/region-image?documentId=' + encodeURIComponent(s.documentRef.current.id) + '&page=' + s.ann.page); if (s.alive.current) s.setAnn((st) => ({ ...st, pageUrl: 'data:image/png;base64,' + r.image_base64, pageSource: r.source, region: null, box: null, boxPt: null })); await refreshAnnotations() })
  const annPt = (img, ev) => { const rect = img.getBoundingClientRect(); return { x: Math.min(Math.max(ev.clientX - rect.left, 0), rect.width) / rect.width, y: Math.min(Math.max(ev.clientY - rect.top, 0), rect.height) / rect.height } }
  const annotationStart = (ev) => { const p = annPt(ev.currentTarget, ev); s.setAnn((st) => ({ ...st, drawing: p, box: null, boxPt: null })) }
  const annotationMove = (ev) => { if (!s.ann.drawing) return; const p = annPt(ev.currentTarget, ev), d = s.ann.drawing; s.setAnn((st) => ({ ...st, box: { left: Math.min(d.x, p.x), top: Math.min(d.y, p.y), width: Math.abs(p.x - d.x), height: Math.abs(p.y - d.y) } })) }
  const annotationEnd = (ev) => { if (!s.ann.drawing) return; const p = annPt(ev.currentTarget, ev), d = s.ann.drawing, src = s.ann.pageSource, box = { left: Math.min(d.x, p.x), top: Math.min(d.y, p.y), width: Math.abs(p.x - d.x), height: Math.abs(p.y - d.y) }; s.setAnn((st) => ({ ...st, drawing: null, box, boxPt: src ? [round2(box.left * src.page_width), round2(box.top * src.page_height), round2((box.left + box.width) * src.page_width), round2((box.top + box.height) * src.page_height)] : null })) }
  const saveUserNote = () => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); if (!s.ann.boxPt) throw new Error('先在页面图上框选一个区域'); const r = await api('annotations/create', { documentId: s.documentRef.current.id, page: s.ann.page, bbox: s.ann.boxPt }); await refreshAnnotations(); if (s.alive.current) s.setNotice('已保存用户注 ' + r.annotation.annotation_id + ' · 版本 r' + r.annotation.revision + ' · 选区 ' + JSON.stringify(r.annotation.bbox)) })
  const viewRegionImage = (row) => s.act(async () => { if (!s.documentRef.current) throw new Error('先打开文书'); const r = await api('annotations/region-image?documentId=' + encodeURIComponent(s.documentRef.current.id) + '&revision=' + row.revision + '&annotationId=' + encodeURIComponent(row.annotation_id)); if (s.alive.current) s.setAnn((st) => ({ ...st, region: r.images ? { empty: true, row } : { url: 'data:image/png;base64,' + r.image_base64, source: r.source } })) })
  const regionLocator = (src) => (src ? '来源 r' + src.revision + ' · 第 ' + src.page + ' 页 · 选区 [' + (src.bbox || []).join(', ') + ']' + (src.parser_version ? ' · 解析 ' + src.parser_version : ' · 用户注') : '')
  return { stageStatusText, stageUpload, stageRetry, stageRemove, stageCommit, openOfficeDownload, localPathOf, refreshEngines, startOcr, cancelOcr, loadArtifacts, downloadArtifact, importDocling, downloadRendition, exportPdf, exportPdfArchive, retryRendition, renditionLabel, loadAnnotationPage, annotationStart, annotationMove, annotationEnd, saveUserNote, viewRegionImage, regionLocator }
}

export function useDocsIoOps(s, deps) {
  return { ...createCaseAndTranslationIo(s, deps), ...createDeliveryAndContextIo(s), ...createBatchAndCompareOps(s, deps), ...createRefFormatAndPrintOps(s, deps), ...createStageOcrPdfAnnOps(s, deps) }
}
