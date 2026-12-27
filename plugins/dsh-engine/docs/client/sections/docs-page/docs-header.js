import React from 'react'
import { api, fetchDocxOpen, h, MIME, OFFICE_LABELS, officeKindOf, PPTX_METHOD_GUIDE, toBase64 } from '../client-core.js'
import { ActionsPanel } from '../../actions-panel.js'
import { Conversion } from '../../conversion.js'
import { PdfAssembly } from '../../pdf-assembly.js'
import { PlaybookPage } from '../../playbooks.js'
import { recoveryPane, renderEditorFailurePane, serializeTrackChanges } from '../docx-editor.js'
import { DocsStats, PdfTools, renderCompliancePanel, renderContextPanel, renderCopyTemplateDialog, renderPlainLanguageAction, renderPreviewPanel, renderReviewDeliveryPanel, renderSourceDocumentPanel, renderTranslationPanel } from '../doc-panels.js'
import { deliveryPane, renderDeliveriesPanel, renderSummaryPanel, renderWorkReportPanel } from '../deliveries-panels.js'
import { AnnotationRelationsPanel, RedactCopyPanel } from '../quality-panels.js'
import { AnnotationSpansPanel, DocElementsPanel, ZongjuanDeliverables } from '../zongjuan-panels.js'
import { renderTemplateBatchArea } from '../review-panels.js'
import { casebriefInsertRegion, insertBriefAtCursor } from '../word-selection.js'
import { AiSessionResumePanel, DraftJobsPanel, DraftingRunPanel } from '../drafting-panels.js'

function DocsTopBar({ s, ed, io, button }) {
  const downloadCurrentDocx = () => s.act(async () => {
    const bytes = await s.editor.current.save(), stem = (s.current.title || '文书').replace(/\.(docx|doc|pdf|xlsx)$/i, ''), explicit = s.downloadAs.trim()
    let name
    if (explicit !== '') name = explicit.toLowerCase().endsWith('.docx') ? explicit : explicit + '.docx'
    else if (s.dirtyRef.current) name = stem + '（未保存）.docx'
    else { const opened = await fetchDocxOpen(s.current.id, s.current.revision).catch(() => null); name = (opened && opened.filename) || stem + ' [Edited V' + s.current.revision + '].docx' }
    const url = URL.createObjectURL(new Blob([bytes], { type: MIME })), a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
  })
  return h('header', { className: 'jd-header' },
    h('div', null, h('h1', null, '文书起草'), h(DocsStats, { documents: s.documents }), h('p', null, s.current ? s.current.title + ' · 版本 ' + s.current.revision + (s.dirty ? ' · 尚未保存' : ' · 已保存') : '打开 DOCX，在原文中编辑并逐项审阅 Agent 修改。')),
    h('div', { className: 'jd-actions' }, button('导入 DOCX/DOC', () => s.fileInput.current.click()), button('保存', () => s.act(ed.save), { disabled: s.busy || !s.current }),
      h('input', { type: 'text', value: s.downloadAs, disabled: s.busy || !s.current, placeholder: '本次下载名（可选）', 'aria-label': '本次下载名', style: { width: 160 }, onChange: (e) => s.setDownloadAs(e.target.value) }),
      button('下载 DOCX', downloadCurrentDocx, { disabled: s.busy || !s.current }),
      button('导出 PDF', () => io.exportPdf(), { disabled: s.busy || !s.current }),
      button('对比参考版本', () => s.act(io.compareReference), { disabled: s.busy || !s.current }),
      button('格式规范化', () => s.act(io.pickReferenceFormat), { disabled: s.busy || !s.current }),
      button('规则库', () => s.setShowPlaybooks((v) => !v), { 'aria-pressed': s.showPlaybooks }),
      button('打印桩', () => { s.setPrintStub((c) => ({ ...c, html: c.html ? null : c.html })); void io.loadPrintFavorites() }),
      button('校对', () => s.setShowProofread((v) => !v), { 'aria-pressed': s.showProofread, disabled: s.busy || !s.current }),
      button('质量审查', () => s.setShowQualityReview((v) => !v), { 'aria-pressed': s.showQualityReview, disabled: s.busy || !s.current }),
      button('对抗评估', () => s.setShowAdversarial((v) => !v), { 'aria-pressed': s.showAdversarial, disabled: s.busy || !s.current }),
      button('PPTX 方法', () => s.setShowPptxMethod((v) => !v), { 'aria-pressed': s.showPptxMethod }),
      button('冻结选区并发送', () => ed.freezeSelectionAndAttach(), { disabled: s.busy || !s.current }),
      h('input', { type: 'text', value: s.assignCase, list: 'jd-assign-cases', placeholder: '目标案件 ID（留空=不归案）', 'aria-label': '归案目标案件', style: { width: 170 }, onFocus: s.loadAssignCandidates, onChange: (e) => s.setAssignCase(e.target.value) }),
      h('datalist', { id: 'jd-assign-cases' }, s.assignCandidates.map((r) => h('option', { key: r.id, value: r.id }, r.title || r.name || ''))),
      button('归入当前文书', () => io.assignCurrent(), { disabled: s.busy || !s.current }),
      button('导入并归案', () => s.assignFileInput.current.click(), { disabled: s.busy })))
}

function DocsCaseOpsAndPicker({ s, ed, io, button }) {
  const onFileUpload = (e) => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return
    s.act(async () => {
      if (s.dirtyRef.current) await ed.save()
      const r = await api('docx/import', { filename: file.name, contentBase64: toBase64(new Uint8Array(await file.arrayBuffer())) }); await s.refresh()
      const upKind = officeKindOf(file.name)
      await ed.open(r.document.id, false, undefined, /\.doc$/i.test(file.name) ? '已打开 .doc 转换的工作副本（原 DOC 来源保留，见 PDF 派生区）' : upKind === 'docx' ? '已打开原 DOCX' : '已打开 ' + upKind.toUpperCase() + '（' + OFFICE_LABELS[upKind] + ' 编辑）')
    })
  }
  return h(React.Fragment, null,
    h('input', { type: 'file', accept: '.docx', ref: s.compareInput, hidden: true, onChange: (e) => { const f = e.target.files[0]; if (f) io.runCompare(f); e.target.value = '' } }),
    h('input', { type: 'file', accept: '.docx,.doc', ref: s.assignFileInput, hidden: true, onChange: (e) => { const f = e.target.files[0]; if (f) io.importAssign(f); e.target.value = '' } }),
    h('input', { type: 'file', accept: '.docx', ref: s.refFormatInput, hidden: true, onChange: (e) => { const f = e.target.files[0]; if (f) io.runReferenceFormat(f); e.target.value = '' } }),
    h('input', { type: 'file', accept: '.doc,.docx,.xlsx,.pptx', ref: s.fileInput, hidden: true, onChange: onFileUpload }),
    h(ActionsPanel, { key: s.caseId, libraryId: s.caseId, api, documents: s.documents, refresh: s.refresh, open: ed.open }),
    s.caseId && h('details', null, h('summary', null, '本案文书操作'),
      s.documents.filter((r) => r.case_id === s.caseId).map((r) => h('label', { key: r.id, style: { display: 'block' } }, h('input', { type: 'checkbox', checked: s.batchIds.includes(r.id), disabled: s.busy, onChange: (e) => { s.setBatchIds((ids) => (e.target.checked ? [...ids, r.id] : ids.filter((id) => id !== r.id))); s.setComparisonPage(null); s.setBatchResult(null) } }), r.title + ' · V' + r.revision)),
      h('label', null, '打包模式 ', h('select', { value: s.zipMode, onChange: (e) => { s.setZipMode(e.target.value); s.setBatchResult(null) } }, h('option', { value: 'partial' }, '保留成功项'), h('option', { value: 'atomic' }, '全部成功才打包'))),
      button('打包下载', io.batchZip, { disabled: s.busy || !io.selectedBatch().length }),
      button('比较所选版本', () => io.compareSelected(), { disabled: s.busy || io.selectedBatch().length !== 2 }),
      s.batchResult && h('div', { 'aria-live': 'polite' }, Object.entries(s.batchResult.manifest).map(([k, rows]) => h('section', { key: k }, h('strong', null, ({ included: '已入包', failed: '失败', denied: '拒绝' })[k] + ' ' + rows.length), rows.map((r) => h('p', { key: r.request_index }, r.filename || r.document_id, r.reason ? ' · ' + r.reason : '')))),
        s.batchResult.manifest.failed.length > 0 && button('重选失败项', () => { s.setBatchIds([...new Set(s.batchResult.manifest.failed.map((r) => r.document_id))]); s.zipRequest.current = null }, { disabled: s.busy }),
        s.batchResult.ok && typeof window.dsGui?.downloadDocumentZip === 'function' && button('保存 ZIP 到本机', () => s.act(async () => { const r = await window.dsGui.downloadDocumentZip(s.caseId, s.batchResult.downloadId); if (r.ok) s.setNotice('已保存 ZIP') }), { disabled: s.busy })),
      s.comparisonPage && h('div', { 'aria-live': 'polite' }, h('strong', null, '比较结果 · 共 ' + s.comparisonPage.total + ' 项'), s.comparisonPage.outcomes.map((r) => h('p', { key: r.id }, r.id + ' · ' + r.kind + ' · ' + [r.before, r.after, r.text].filter(Boolean).join(' → ') + (r.notShown ? '（未显示全文）' : ''))), s.comparisonPage.nextCursor !== null && button('下一页', () => io.compareSelected(s.comparisonPage.nextCursor), { disabled: s.busy })),
      s.current?.case_id === s.caseId && h('fieldset', null, h('legend', null, '当前文书'),
        h('label', null, '份数 ', h('input', { type: 'number', min: 1, max: 20, value: s.copyCount, onChange: (e) => s.setCopyCount(e.target.value) })),
        h('label', null, '副本名称 ', h('input', { value: s.copyTitle, onChange: (e) => s.setCopyTitle(e.target.value) })),
        button('复制本文书', io.copyCurrent, { disabled: s.busy || !Number.isInteger(Number(s.copyCount)) || Number(s.copyCount) < 1 || Number(s.copyCount) > 20 }),
        s.copyResponse && h('div', null, h('p', null, '已复制 ' + s.copyResponse.count + ' / ' + s.copyResponse.requested), s.copyResponse.created.map((r) => h('p', { key: r.document_id }, r.title + ' · ' + r.document_id)), s.copyResponse.failed.map((r) => h('p', { key: r.filename }, r.filename + ' · ' + r.error))),
        h('input', { type: 'file', accept: '.docx', hidden: true, ref: s.replacementInput, onChange: (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) io.replaceCurrent(f) } }),
        button('整档替换', () => s.replacementInput.current?.click(), { disabled: s.busy || s.dirty }),
        button('在光标处插入 DOCX', () => s.setNotice('当前编辑器未提供整包 DOCX 光标插入。可用「下载 DOCX」或导入为新文书。'), { disabled: s.busy }))),
    h('div', { className: 'jd-document-picker' }, h('label', null, '文书 ', h('select', { value: s.selected, disabled: s.busy, onChange: (e) => s.setSelected(e.target.value) }, h('option', { value: '' }, '选择已登记的文书'),
      s.documents.filter((it) => it.source_mode === 'text_only' || /\.(docx|xlsx|pptx)$/i.test(it.attachment_path || it.title || '') || it.docx_available).map((it) => h('option', { value: it.id, key: it.id }, it.title + (it.display_no ? ' · ' + it.display_no : '') + (it.artifact_role === 'deliverable' ? ' · 交付物' : it.artifact_role === 'source' ? ' · 原材料' : '') + (it.source_mode === 'text_only' ? ' · 无原件（文本）' : '') + (it.deliverable_batch ? ' · 批 ' + it.deliverable_batch : ''))))),
      button('打开', () => s.act(() => ed.open(s.selected)), { disabled: s.busy || !s.selected }),
      s.current && h('label', null, '编辑方式 ', h('select', { value: s.mode, disabled: s.busy, onChange: (e) => { const w = e.target.value; s.setMode(w); serializeTrackChanges(s.editor.current?.nativeApi, null, () => s.editor.current.setMode(w)).catch((f) => { if (s.alive.current) s.setError(f.message) }) } }, h('option', { value: 'editing' }, '直接编辑'), h('option', { value: 'suggesting' }, '修订模式')))))
}

function DocsStageOcrPdfAnn({ s, ed, io, button, onNavigateApplication }) {
  return h(React.Fragment, null,
    h('section', { className: 'jd-stage', 'aria-label': '模板暂存' },
      s.office && !(s.office.candidates || []).some((r) => r.status === 'available') && h('div', { className: 'jd-office', role: 'status' }, h('span', null, s.office.reason || '未检测到可用的 LibreOffice'), button('打开官方下载页', io.openOfficeDownload), h('small', null, 'DOC/XLS/PPT 旧格式转换需要本机 LibreOffice；PDF 导出优先使用内置 OnlyOffice 导出。')),
      h('div', { className: 'jd-stage-head' }, h('h2', null, '模板暂存 ', h('span', null, s.staged.length)), h('p', { className: 'jd-muted' }, '上传 .docx 先暂存解析，确认后才「采纳为模板」；未采纳的不会进入正式模板列表。'), button('上传模板到暂存区', () => s.stageInput.current.click())),
      s.staged.map((r) => h('article', { className: 'jd-change', key: r.id }, h('div', { className: 'jd-change-meta' }, h('strong', null, r.file_name), h('span', null, io.stageStatusText(r))), h('p', { className: 'jd-muted' }, (r.error_code ? r.error_code + ' · ' : '') + r.limits), (r.status === 'error' || r.status === 'ready') && h('div', { className: 'jd-actions' }, r.status === 'error' && button('重试', () => io.stageRetry(r)), button('移除', () => io.stageRemove(r)), r.status === 'ready' && button('采纳为模板', () => io.stageCommit(r))))),
      h('h2', null, '正式模板 ', h('span', null, s.templates.length)), !s.templates.length && h('p', { className: 'jd-muted' }, '还没有正式模板。'),
      s.templates.map((r) => h('p', { className: 'jd-muted', key: r.id }, r.name + '（' + (r.kind || '未分类') + ' · 占位符 ' + r.placeholders.length + ' 个）')),
      h('input', { type: 'file', accept: '.docx', ref: s.stageInput, hidden: true, onChange: (e) => { const f = e.target.files[0]; if (f) io.stageUpload(f); e.target.value = '' } }),
      renderTemplateBatchArea({ busy: s.busy, batch: s.batch, templates: s.templates, onTemplate: (templateId) => s.setBatch((st) => ({ ...st, templateId })), onEncoding: (encoding) => s.setBatch((st) => ({ ...st, encoding })), onFile: io.batchUpload, onMapping: io.batchSetMapping, onPreview: () => s.act(io.batchPreview), onStart: io.batchStart, onRetry: io.batchRetry, onCancel: io.batchCancel, onDownload: io.batchDownload, batchInput: s.batchInput })),
    h('section', { className: 'jd-stage', 'aria-label': 'OCR 管线' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, 'OCR 管线'), h('p', { className: 'jd-muted' }, '本机解析扫描件/数字 PDF/图片/DOCX/TXT，产出 raw/md/ldir/report（+semantic）四件；全程本机，不外发，不自动联网。'), button('查看引擎', () => s.act(io.refreshEngines))),
      s.ocrEngines && h('p', { className: 'jd-muted' }, '可用引擎：' + ((s.ocrEngines.engines?.available || []).join('、') || '无（缺引擎的文件会具名失败，数字 PDF 仍可解析）') + '　注册：' + ((s.ocrEngines.engines?.registered || []).join('、') || '无')),
      h('div', { className: 'jd-actions' }, h('select', { value: s.ocrMode, disabled: s.busy, onChange: (e) => s.setOcrMode(e.target.value), 'aria-label': '作业模式' }, ['pipeline', 'batch', 'scan', 'auto'].map((it) => h('option', { value: it, key: it }, it))), button('选择文件', () => s.ocrInput.current.click()), button('启动作业', io.startOcr, { disabled: s.busy || !s.ocrPaths.length })),
      s.ocrPaths.length > 0 && h('p', { className: 'jd-muted' }, '已选 ' + s.ocrPaths.length + ' 项：' + s.ocrPaths.map((p) => p.split(/[\\/]/).pop()).join('、') + ' ', button('清空', () => s.setOcrPaths([]))),
      s.ocrJobs.map((j) => h('article', { className: 'jd-change', key: j.id }, h('div', { className: 'jd-change-meta' }, h('strong', null, (j.mode || '作业') + ' · ' + j.id), h('span', null, j.status || 'running')),
        h('div', { className: 'jd-actions' }, (j.status || 'running') === 'running' && button('取消', () => io.cancelOcr(j)), button('查看产物', () => s.act(() => io.loadArtifacts(j))), button('移除记录', () => { s.runningOcr.current.delete(j.id); s.setOcrJobs((rows) => rows.filter((x) => x.id !== j.id)) })),
        j.artifacts && h('details', null, h('summary', null, '产物 ' + j.artifacts.length + ' 件（点击文件名下载）'), j.artifacts.map((f) => h('div', { key: f.name }, button(f.name + ' · ' + f.bytes + 'B', () => s.act(() => io.downloadArtifact(j, f.name)))))))),
      h('input', { type: 'file', multiple: true, accept: '.pdf,.png,.jpg,.jpeg,.bmp,.tif,.tiff,.webp,.docx,.txt,.md', ref: s.ocrInput, hidden: true, onChange: (e) => { const files = [...e.target.files]; e.target.value = ''; if (files.length) s.act(async () => { const paths = files.map(io.localPathOf); if (s.alive.current) s.setOcrPaths((p) => [...p, ...paths]) }) } }),
      h('h2', null, '导入 Docling JSON'), h('p', { className: 'jd-muted' }, '选本机 Docling JSON 导入为文书来源：按页/标题/表行核对结构与 bbox 坐标、self_ref；未关联原 PDF 时仅提供 JSON/prov 定位，不伪装可打开原件；checkbox 与模型解析结果标待人工核。'),
      button('选择 Docling JSON 并导入', () => s.doclingInput.current.click()),
      s.doclingReport && h('div', null, h('p', { className: 'jd-muted' }, '段落 ' + s.doclingReport.paragraph_count + ' · 图 ' + s.doclingReport.image_count + ' · 缺图按原因：' + JSON.stringify(s.doclingReport.unattached?.missing_by_reason || {}) + '　' + (s.doclingReport.unattached?.note || '')), s.doclingReport.paragraphs.slice(0, 50).map((r, i) => h('p', { className: 'jd-muted', key: i }, '[p' + (r.page_numbers || []).join(',') + '] ' + (r.additional_context ? r.additional_context + ' · ' : '') + r.raw_text.slice(0, 120) + '　self_ref=' + (r.custom_data?.docling?.self_ref || '-')))),
      h('input', { type: 'file', accept: '.json', ref: s.doclingInput, hidden: true, onChange: (e) => { const f = e.target.files[0]; if (f) io.importDocling(f); e.target.value = '' } })),
    s.current && h(Conversion, { key: s.current.id + ':' + s.current.revision, current: s.current, api }),
    h('section', { className: 'jd-stage', 'aria-label': 'PDF 导出' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, 'PDF 导出'), h('p', { className: 'jd-muted' }, '普通 PDF 用「导出 PDF」（编辑器原链，所见即所得）；勾选后走本机 LibreOffice 导出 PDF/A-2b / tagged，不回存覆盖 DOCX。'),
        h('div', { className: 'jd-actions' }, h('label', null, h('input', { type: 'checkbox', checked: s.pdfArchive.pdfa, disabled: s.busy || !s.current, onChange: (e) => s.setPdfArchive((f) => ({ ...f, pdfa: e.target.checked })) }), ' PDF/A-2b'), h('label', null, h('input', { type: 'checkbox', checked: s.pdfArchive.tagged, disabled: s.busy || !s.current, onChange: (e) => s.setPdfArchive((f) => ({ ...f, tagged: e.target.checked })) }), ' tagged'), button('导出归档 PDF', () => io.exportPdfArchive(), { disabled: s.busy || !s.current || (!s.pdfArchive.pdfa && !s.pdfArchive.tagged) }))),
      !s.renditions.length && h('p', { className: 'jd-muted' }, '当前文书还没有 PDF 派生记录。'),
      s.renditions.map((r) => h('article', { className: 'jd-change', key: r.id }, h('div', { className: 'jd-change-meta' }, h('strong', null, io.renditionLabel(r.kind)), h('span', null, r.status === 'ok' ? '成功' : '失败')), h('p', { className: 'jd-muted' }, '版本 r' + r.revision + ' · ' + (r.engine || '引擎未知') + (r.status === 'ok' ? '' : ' · ' + (r.error || '派生失败'))), h('div', { className: 'jd-actions' }, r.status === 'ok' && r.kind !== 'doc-source' && button('下载 PDF', () => io.downloadRendition(r)), r.status !== 'ok' && r.kind !== 'doc-source' && button('重试', () => io.retryRendition(r)))))),
    h('section', { className: 'jd-stage', 'aria-label': '材料标注' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '材料标注'), h('p', { className: 'jd-muted' }, '加载页面图后框选区域保存用户注；点开标注查看服务端裁出的区域图与来源定位（版本/页/区域）；结构标注集按解析版本分组展示。'),
        h('div', { className: 'jd-actions' }, h('input', { type: 'number', min: 1, value: s.ann.page, disabled: s.busy || !s.current, 'aria-label': '页码', style: { width: 64 }, onChange: (e) => s.setAnn((st) => ({ ...st, page: Number(e.target.value) || 1 })) }), button('加载页面图', () => io.loadAnnotationPage(), { disabled: s.busy || !s.current }))),
      s.ann.pageUrl && h('div', { className: 'jd-annotation-page' }, h('div', { className: 'jd-annotation-canvas' }, h('img', { src: s.ann.pageUrl, alt: '文书页面图', draggable: false, onMouseDown: io.annotationStart, onMouseMove: io.annotationMove, onMouseUp: io.annotationEnd }), s.ann.box && h('div', { className: 'jd-annotation-box', style: { left: (s.ann.box.left * 100) + '%', top: (s.ann.box.top * 100) + '%', width: (s.ann.box.width * 100) + '%', height: (s.ann.box.height * 100) + '%' } })), h('div', { className: 'jd-actions' }, button('保存为用户注', () => io.saveUserNote(), { disabled: s.busy || !s.ann.boxPt }), s.ann.boxPt && h('small', { className: 'jd-muted' }, '选区(pt)：[' + s.ann.boxPt.join(', ') + ']'))),
      s.ann.region && h('div', { className: 'jd-annotation-region' }, s.ann.region.empty ? h('p', { className: 'jd-muted' }, '该注没有关联区域图。') : h('div', null, h('img', { src: s.ann.region.url, alt: '标注区域图' }), h('p', { className: 'jd-muted' }, io.regionLocator(s.ann.region.source)))),
      h(AnnotationRelationsPanel, { api, documentId: s.current?.id || s.documentRef.current?.id || '', revision: s.current?.revision, annotations: s.ann.items }),
      h(AnnotationSpansPanel, { key: 'p07-w14-spans-' + (s.current?.id || 'none'), api, documentId: s.current?.id || '', revision: s.current?.revision, editorNative: s.editor.current?.nativeApi, onOpenDocument: (id) => ed.open(id, true) }),
      h(DocElementsPanel, { key: 'p07-w14-elements-' + (s.current?.id || 'none'), api, documentId: s.current?.id || '', current: s.current, editorNative: s.editor.current?.nativeApi, onNavigateApplication, caseId: s.caseId }),
      s.current && h(RedactCopyPanel, { key: 'p10-w08-redact', api, current: s.current }),
      h('h2', null, '用户注 ', h('span', null, s.ann.items.length)), !s.ann.items.length && h('p', { className: 'jd-muted' }, '当前文书还没有用户注。'),
      s.ann.items.map((r) => h('article', { className: 'jd-change', key: r.id }, h('div', { className: 'jd-change-meta' }, h('strong', null, r.annotation_id), h('span', null, 'r' + r.revision + ' · 第 ' + r.page + ' 页')), h('p', { className: 'jd-muted' }, '选区 [' + (r.bbox || []).join(', ') + ']'), h('div', { className: 'jd-actions' }, button('查看区域图', () => io.viewRegionImage(r))))),
      h('h2', null, '结构标注集 ', h('span', null, s.ann.structural.length)), !s.ann.structural.length && h('p', { className: 'jd-muted' }, '还没有结构标注层（解析登记后按解析版本分组展示）。'),
      s.ann.structural.map((g) => h('details', { key: g.parser_version || 'default' }, h('summary', null, (g.parser_version || '(未标版本)') + (g.shared ? '（跨事项共享）' : '') + ' · ' + g.items.length + ' 项'), g.items.map((r) => h('p', { className: 'jd-muted', key: r.id }, '第 ' + r.page + ' 页 · ' + r.annotation_id + ' · 选区 [' + (r.bbox || []).join(', ') + ']'))))))
}

export function DocsHeaderSections({ s, ed, io, button, onNavigateApplication }) {
  return h(React.Fragment, null,
    h(DocsTopBar, { s, ed, io, button }),
    h(DocsCaseOpsAndPicker, { s, ed, io, button }),
    s.error && h('p', { className: 'jd-error', role: 'alert' }, s.error),
    s.editorFailure && renderEditorFailurePane({ failure: { ...s.editorFailure, draftKept: Boolean(s.salvagedBytes.current && s.salvagedBytes.current.id === s.editorFailure.documentId) }, busy: s.busy, onRetry: () => ed.retryEditorMount(), onDownloadOriginal: () => ed.downloadOriginal(s.editorFailure.documentId), onExitToWorkspace: typeof onNavigateApplication === 'function' ? () => onNavigateApplication(null) : null }),
    s.editorFailure && h('p', { className: 'jd-notice', role: 'status', 'data-readonly-fallback': 'true' }, '编辑器不可用：当前文书仅只读（可下载现原件），未进入编辑，不假称编辑/保存成功。'),
    s.showPptxMethod && h('section', { className: 'jd-stage', 'aria-label': 'PPTX 方法', 'data-pptx-method': 'true' }, h('h2', null, 'PPTX 方法'), h('pre', { style: { whiteSpace: 'pre-wrap', font: 'inherit', margin: 0 } }, PPTX_METHOD_GUIDE)),
    s.frozenSelection && h('section', { className: 'jd-stage', 'aria-label': '冻结选区', 'data-frozen-selection': s.frozenSelection.locator?.type || '' }, h('div', { className: 'jd-stage-head' }, h('h2', null, '冻结选区'), h('p', { className: 'jd-muted' }, '文书 r' + (s.frozenSelection.revision ?? '?') + ' · locator ' + JSON.stringify(s.frozenSelection.locator)), h('div', { className: 'jd-actions' }, button('回跳定位', () => ed.locateFrozenSelection(), { disabled: s.busy })))),
    s.externalRevision && h('div', { className: 'jd-actions' }, button('另存为副本', () => s.act(ed.saveAsCopy)), button('载入最新版本 ' + s.externalRevision, () => { if (!s.dirtyRef.current || confirm('载入最新版本会放弃尚未保存的本地编辑。请先下载 DOCX 保留副本。确认载入？')) s.act(() => ed.open(s.documentRef.current.id, true)) })),
    s.extSessions.length > 0 && recoveryPane({ sessions: s.extSessions, busy: s.busy, onRecover: ed.recoverExternalSession, onDiscard: ed.discardExternalSession }),
    s.notice && h('p', { className: 'jd-notice', role: 'status' }, s.notice),
    h(DocsStageOcrPdfAnn, { s, ed, io, button, onNavigateApplication }),
    renderCopyTemplateDialog({ documents: s.documents, busy: s.busy, form: s.copyForm, onForm: s.setCopyForm, onCopy: () => s.act(io.copyTemplate), result: s.copyResult }),
    renderTranslationPanel({ busy: s.busy, hasCurrent: !!s.current, trans: s.trans, onTrans: s.setTrans, onTranslate: () => s.act(io.translateSegments), onConfirm: (r, c) => s.act(() => io.confirmSegment(r, c)), onExport: () => s.act(io.exportTranslation) }),
    h(DraftingRunPanel, { key: 'drafting-run-' + (s.current?.id || 'none'), api, current: s.current }),
    h(DraftJobsPanel, { key: 'draft-jobs-' + (s.current?.id || 'none'), api, current: s.current }),
    h(AiSessionResumePanel, { key: 'ai-session-resume-' + (s.current?.id || 'none'), api, current: s.current }),
    renderReviewDeliveryPanel({ busy: s.busy, hasCurrent: !!s.current, form: s.deliveryForm, onForm: s.setDeliveryForm, onSnapshot: () => s.act(io.snapshotDelivery), onRegister: (m, r) => s.act(() => io.registerDelivery(m, r)), onReconcile: (r) => s.act(() => io.reconcileDelivery(r)), onSend: (r) => s.act(() => io.sendDelivery(r)), deliveries: s.deliveries, reconcileResult: s.reconcileResult }),
    s.current && h(casebriefInsertRegion, { key: s.current.id + '@' + s.current.revision, document: s.current, onInsert: (brief) => insertBriefAtCursor({ brief, document: s.documentRef.current, expected: s.current, native: s.editor.current?.nativeApi }) }),
    renderPlainLanguageAction({ busy: s.busy, hasCurrent: !!s.current, plain: s.plain, onPlain: s.setPlain, onExplain: () => s.act(io.registerPlainLanguage) }),
    renderCompliancePanel({ busy: s.busy, hasCurrent: !!s.current, form: s.compliance, onForm: s.setCompliance, onLoadManifest: () => s.act(io.loadComplianceManifest) }),
    h(renderDeliveriesPanel, { key: 'deliveries-panel', api }),
    h(deliveryPane, { key: 'review-delivery-pane-' + (s.current?.id || 'none'), api, current: s.current }),
    h(renderSummaryPanel, { key: 'summary-panel-' + (s.current?.id || 'none'), api, current: s.current }),
    h(renderWorkReportPanel, { key: 'work-report-panel', api }),
    renderContextPanel({ busy: s.busy, hasCurrent: !!s.current, form: s.contextForm, onForm: s.setContextForm, contexts: s.contexts, onMount: () => s.act(io.mountContextFile), onRemove: (r) => s.act(() => io.removeContextFile(r)) }),
    h(PdfTools), h(ZongjuanDeliverables, { key: 'zongjuan-deliverables', caseId: s.caseId }), h(PdfAssembly, { key: s.current?.id || 'local', api, documents: s.documents, current: s.current }),
    renderPreviewPanel({ busy: s.busy, hasCurrent: !!s.current, form: s.previewForm, onForm: s.setPreviewForm, preview: s.preview, onGenerate: io.generatePreview, onCancel: io.cancelPreview }),
    renderSourceDocumentPanel({ busy: s.busy, form: s.sourceForm, onForm: s.setSourceForm, result: s.sourceResult, verification: s.sourceVerification, onLoad: io.loadSourceDocument, onVerify: io.verifySourceQuote }),
    s.showPlaybooks && h(PlaybookPage, { key: 'playbooks-page' }),
    (s.printStub.html || s.printStub.notice) ? h('section', { className: 'jd-print-stub', 'aria-label': '打印桩', key: 'print-stub', style: { border: '1px solid #d5d9de', borderRadius: 8, padding: 12, margin: '8px 0' } },
      h('div', { className: 'jd-actions' }, button('按目标案件生成桩', () => s.act(io.generatePrintStub), { disabled: s.printStub.busy || !s.assignCase.trim() }), button('收藏打印机偏好', () => void io.savePrintFavorite(), { disabled: !s.printStub.meta }), button('投递打印', () => void io.deliverPrintStub(), { disabled: s.printStub.busy || !s.printStub.html })),
      s.printStub.notice ? h('p', { className: 'jd-muted' }, s.printStub.notice) : null,
      s.printStub.html ? h('iframe', { title: '打印桩预览', srcDoc: s.printStub.html, style: { width: '100%', height: 420, border: '1px solid #d5d9de', borderRadius: 4 } }) : null,
      s.printFavorites.length ? h('div', null, h('p', { className: 'jd-muted' }, '打印机收藏（按任务类独立；取消收藏保留自定义显示名）：'), ...s.printFavorites.map((r) => h('div', { className: 'jd-actions', key: r.printerName + '@' + r.taskType }, h('span', null, (r.displayLabel || r.printerName) + ' · ' + r.taskType + (r.selected === false ? '（未选）' : '')), h('button', { type: 'button', onClick: () => void io.removePrintFavorite(r) }, '取消收藏')))) : null) : null)
}
