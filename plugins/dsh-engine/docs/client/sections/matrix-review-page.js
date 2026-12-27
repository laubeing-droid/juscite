import React from 'react'
import { api as defaultApi, fromBase64, h, MIME } from './client-core.js'
import { registerHtmlExportAction } from '../src/entry.tsx'
import { MATRIX_COLUMN_ASSETS, pollMatrixStatus, renderChatPanel, renderColumnEditor, renderExportButton, renderGenerateControls, renderMatrixTable } from './matrix-table-chat.js'

const { useEffect, useRef, useState } = React

function useMatrixCrudActions({ api, detail, setDetail, setReviews, columns, setColumns, setColumnsDirty, title, setTitle, pickedDocs, setPickedDocs, grouping, setGrouping, setSelectedRows, setVisibleRows, assetId, setGeneration, setChats, setActiveThreadId, setChatMessages, setDrafting, setDraftMeta, setExportResult, act, loadChatMessages }) {
  const refresh = async (targetId) => {
    const listed = await api('matrix/reviews'), items = listed.reviews || []; setReviews(items)
    const id = targetId || detail?.review?.id || items[0]?.id || ''
    if (!id) return
    const next = await api('matrix/reviews/item?id=' + encodeURIComponent(id))
    setDetail(next); setColumns((next.columns || []).map((c) => ({ ...c }))); setColumnsDirty(false); setTitle(next.review.title)
    setPickedDocs(next.review.documentIds || []); setGrouping(next.review.documentGrouping || 'document'); setSelectedRows([]); setVisibleRows(20); setGeneration(next.generation || null)
    try {
      const list = (await api('matrix/chats?reviewId=' + encodeURIComponent(id))).chats || []; setChats(list)
      if (list[0]) { setActiveThreadId(list[0].threadId); await loadChatMessages(id, list[0].threadId) } else { setActiveThreadId(''); setChatMessages([]) }
    } catch {}
  }
  const importColumns = () => act(async () => { const r = await api('matrix/columns/import-workflow', { assetId }); setColumns((r.columns || []).map((c, i) => ({ ...c, index: i }))); setColumnsDirty(true); return '已导入列组 ' + (r.assetId || assetId) + '（' + (r.columnCount || 0) + ' 列），保存后入库' })
  const create = () => act(async () => { const r = await api('matrix/reviews', { title, documentIds: pickedDocs, documentGrouping: grouping, columns_config: columns.map((c, i) => ({ ...c, index: i })) }); await refresh(r.review.id); return '已创建审查矩阵 ' + r.review.id + '（' + r.rows.length + ' 行 × ' + r.columns.length + ' 列 = ' + r.cells.length + ' 格）' })
  const save = () => act(async () => {
    if (!detail) throw new Error('先选择一个矩阵')
    let r
    try { r = await api('matrix/reviews/update', { reviewId: detail.review.id, expectedRevision: detail.review.revision, title, columns_config: columns.map((c, i) => ({ ...c, index: i })) }) }
    catch (f) { if (/revision|其他窗口|冲突/i.test(f.message || '')) throw new Error('矩阵已被其他窗口更新（expectedRevision 不符）：请刷新后再保存，未提交编辑保留在编辑器'); throw f }
    await refresh(r.review.id); return '已保存列定义（r' + r.review.revision + '）'
  })
  const removeReview = () => act(async () => { if (!detail) throw new Error('先选择一个矩阵'); await api('matrix/reviews/delete', { reviewId: detail.review.id, expectedRevision: detail.review.revision }); setDetail(null); setColumns([]); setTitle(''); setPickedDocs([]); setSelectedRows([]); await refresh(''); return '已删除矩阵' })
  const draftPrompt = (idx) => {
    const col = columns[idx]; if (!col) return; setDrafting(idx)
    return act(async () => {
      try {
        const r = await api('matrix/columns/draft-prompt', { title: col.name, format: col.format || 'text', tags: Array.isArray(col.tags) ? col.tags : [], documentName: detail?.review?.title || title || '' })
        setColumns((l) => l.map((it, i) => (i === idx ? { ...it, prompt: r.prompt } : it))); setColumnsDirty(true)
        setDraftMeta((p) => ({ ...p, [idx]: { prompt: r.prompt, format_suffix: r.format_suffix || '', source: r.source || 'llm' } }))
        return '已起草列提示（可手改后保存）：' + r.prompt
      } finally { setDrafting(-1) }
    })
  }
  const exportXlsx = () => act(async () => { if (!detail) throw new Error('先选择一个矩阵'); const r = await api('matrix/reviews/export', { reviewId: detail.review.id, expectedRevision: detail.review.revision }); setExportResult(r); return '已导出 XLSX：' + r.fileName + '（生成文书 ID ' + r.documentId + '，可在文书库打开；表 ' + (r.sheetNames || []).join('/') + '，' + r.rowCount + ' 行）' })
  return { refresh, importColumns, create, save, removeReview, draftPrompt, exportXlsx }
}

function useMatrixGenChatActions({ api, detail, setDetail, selectedRows, setGeneration, setLocatedCell, setChats, activeThreadId, setActiveThreadId, chatQuestion, setChatQuestion, chatRowIndices, chatColIndices, setChatBusy, setChatError, setError, setNotice, pollRef, act, refresh, loadChatMessages }) {
  const startPolling = (id) => {
    pollRef.current?.stop?.()
    pollRef.current = pollMatrixStatus({
      api, reviewId: id, intervalMs: 500,
      onUpdate: ({ detail: next, changedCells, generation: gen }) => {
        setGeneration(gen)
        setDetail((prev) => {
          if (!prev || !prev.review || prev.review.id !== id) return next
          const byId = new Map((changedCells || []).map((c) => [c.id, c])), merged = (prev.cells || []).map((c) => byId.get(c.id) || c)
          for (const c of changedCells || []) if (!merged.some((it) => it.id === c.id)) merged.push(c)
          return { ...prev, ...next, cells: merged, diff: next.diff, generation: next.generation }
        })
      },
      onError: (f) => setError(f && f.message ? f.message : String(f)),
    })
  }
  const startGenerate = () => act(async () => { if (!detail) throw new Error('先选择一个矩阵'); const r = await api('matrix/reviews/generate', { reviewId: detail.review.id, expectedRevision: detail.review.revision }); setGeneration({ status: 'running', generationId: r.generationId, counter: r.generation, lastRun: null }); startPolling(detail.review.id); return '已启动全表生成（generation ' + r.generation + '，租约 ' + r.generationId + '）' })
  const stopGenerate = () => act(async () => { if (!detail) throw new Error('先选择一个矩阵'); const r = await api('matrix/reviews/generate/stop', { reviewId: detail.review.id }); pollRef.current?.stop?.(); pollRef.current = null; await refresh(detail.review.id); return '已停止生成：' + (r.interruptedCells || 0) + ' 格标 interrupted（不假 completed）' })
  const clearSelected = () => act(async () => { if (!detail) throw new Error('先选择一个矩阵'); if (!selectedRows.length) throw new Error('先勾选要清格的行'); const r = await api('matrix/cells/clear', { reviewId: detail.review.id, rowIds: selectedRows, columnIds: (detail.columns || []).map((c) => c.id), expectedRevision: detail.review.revision }); await refresh(detail.review.id); return '已清格 ' + r.cleared + ' 格（generation ' + r.generation + '；行/列/原件未删除）' })
  const regenerateCell = (cell) => act(async () => { if (!detail) throw new Error('先选择一个矩阵'); const r = await api('matrix/cells/regenerate', { reviewId: detail.review.id, cellId: cell.id }); await refresh(detail.review.id); return '单格重生成完成：gen ' + r.generation })
  const locateCell = (target) => {
    if (!detail || !target) return
    const cols = [...(detail.columns || [])].sort((a, b) => Number(a.index ?? 0) - Number(b.index ?? 0) || String(a.id).localeCompare(String(b.id)))
    const row = (detail.rows || [])[target.rowIndex], col = cols[target.colIndex]; if (!row || !col) return
    setLocatedCell({ rowId: row.id, columnId: col.id })
    setNotice('已定位到 ROW' + target.rowIndex + ' / COL' + target.colIndex + '（' + row.label + ' · ' + col.name + '）' + (target.stale ? ' · 该引用来源已变' : ''))
  }
  const selectChat = (chat) => { if (!detail || !chat) return; setActiveThreadId(chat.threadId); setChatError(''); loadChatMessages(detail.review.id, chat.threadId).catch((f) => setChatError(f && f.message ? f.message : String(f))) }
  const askChat = () => act(async () => {
    if (!detail) throw new Error('先选择一个矩阵'); const question = String(chatQuestion || '').trim(); if (!question) throw new Error('请输入问题')
    setChatBusy(true); setChatError('')
    try {
      const r = await api('matrix/chats', { reviewId: detail.review.id, revision: detail.review.revision, question, ...(activeThreadId ? { threadId: activeThreadId } : {}), rowIndices: chatRowIndices, colIndices: chatColIndices })
      setActiveThreadId(r.threadId); setChatQuestion(''); setChats((await api('matrix/chats?reviewId=' + encodeURIComponent(detail.review.id))).chats || [])
      await loadChatMessages(detail.review.id, r.threadId); return '已回答（thread ' + r.threadId + ' · turn ' + r.turnId + '）'
    } catch (f) { setChatError(f && f.message ? f.message : String(f)); throw f } finally { setChatBusy(false) }
  })
  return { startGenerate, stopGenerate, clearSelected, regenerateCell, locateCell, selectChat, askChat }
}

function useMatrixReviewActions(args) {
  const act = (fn) => { args.setBusy(true); args.setError(''); args.setNotice(''); Promise.resolve().then(fn).then((r) => { if (typeof r === 'string' && r) args.setNotice(r) }).catch((f) => args.setError(f.message || String(f))).finally(() => args.setBusy(false)) }
  const loadChatMessages = async (reviewId, threadId) => { const msg = await args.api('matrix/chats/messages?reviewId=' + encodeURIComponent(reviewId) + '&threadId=' + encodeURIComponent(threadId)); args.setChatMessages(msg.messages || []); return msg }
  const crud = useMatrixCrudActions({ ...args, act, loadChatMessages })
  const genChat = useMatrixGenChatActions({ ...args, act, refresh: crud.refresh, loadChatMessages })
  return { act, ...crud, ...genChat }
}

export function MatrixReviewPage({ api } = {}) {
  const [reviews, setReviews] = useState([]), [detail, setDetail] = useState(null), [documents, setDocuments] = useState([]), [title, setTitle] = useState('')
  const [pickedDocs, setPickedDocs] = useState([]), [grouping, setGrouping] = useState('document'), [assetId, setAssetId] = useState(MATRIX_COLUMN_ASSETS[0].id)
  const [columns, setColumns] = useState([]), [columnsDirty, setColumnsDirty] = useState(false), [selectedRows, setSelectedRows] = useState([]), [visibleRows, setVisibleRows] = useState(20)
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [presets, setPresets] = useState([])
  const [drafting, setDrafting] = useState(-1), [draftMeta, setDraftMeta] = useState({}), [exportResult, setExportResult] = useState(null)
  const [generation, setGeneration] = useState(null), [locatedCell, setLocatedCell] = useState(null), [chats, setChats] = useState([]), [activeThreadId, setActiveThreadId] = useState('')
  const [chatMessages, setChatMessages] = useState([]), [chatQuestion, setChatQuestion] = useState(''), [chatRowIndices, setChatRowIndices] = useState([]), [chatColIndices, setChatColIndices] = useState([])
  const [chatBusy, setChatBusy] = useState(false), [chatError, setChatError] = useState(''), pollRef = useRef(null)
  const acts = useMatrixReviewActions({ api, detail, setDetail, setReviews, columns, setColumns, setColumnsDirty, title, setTitle, pickedDocs, setPickedDocs, grouping, setGrouping, selectedRows, setSelectedRows, setVisibleRows, assetId, setGeneration, setLocatedCell, setChats, activeThreadId, setActiveThreadId, setChatMessages, chatQuestion, setChatQuestion, chatRowIndices, chatColIndices, setChatBusy, setChatError, setDrafting, setDraftMeta, setExportResult, setBusy, setError, setNotice, pollRef })
  useEffect(() => {
    acts.refresh().catch((f) => setError(f.message || String(f)))
    api('documents').then((r) => setDocuments(r.documents || [])).catch(() => {})
    api('matrix/columns/draft-prompt').then((r) => setPresets(r.presets || [])).catch(() => {})
    return () => { pollRef.current?.stop?.(); pollRef.current = null }
  }, [])
  const toggleDoc = (id) => setPickedDocs((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]))
  const toggleRow = (id) => setSelectedRows((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]))
  const toggleIdx = (setter) => (idx) => setter((l) => (l.includes(idx) ? l.filter((x) => x !== idx) : [...l, idx]))
  const columnError = error && /列定义|columns\[|index|name|prompt|format|tags/i.test(error) ? error : ''
  return h('section', { className: 'jd-stage', 'data-matrix-review-page': '1', 'aria-label': '多文档审查矩阵' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '多文档审查矩阵（列驱动）'), h('p', { className: 'jd-muted' }, '选文书/文件夹与列组（可导入随包工作流列资产）建矩阵；行有稳定来源清单，格有稳定 (row_id,column_id) 身份；列增删/排序/改提示走 update 路由并显示校验字段错误；结果仅为审查底稿，不构成法律意见。')),
    h('div', { 'data-matrix-review-form': '1' },
      h('div', { className: 'jd-actions' }, h('input', { type: 'text', value: title, 'data-matrix-review-title': '1', 'aria-label': '矩阵标题', placeholder: '矩阵标题', onChange: (e) => setTitle(e.target.value) }),
        h('select', { value: grouping, 'data-matrix-grouping': '1', 'aria-label': '分组方式', onChange: (e) => setGrouping(e.target.value) }, h('option', { value: 'document' }, '按文书分组'), h('option', { value: 'folder' }, '按文件夹分组'))),
      documents.length > 0 && h('div', { 'data-matrix-doc-picker': '1' }, documents.map((d) => h('label', { key: d.id, className: 'jd-muted' }, h('input', { type: 'checkbox', 'data-matrix-doc': d.id, checked: pickedDocs.includes(d.id), onChange: () => toggleDoc(d.id) }), d.title + ' (r' + d.revision + ')'))),
      h('div', { className: 'jd-actions' },
        h('select', { value: assetId, 'data-matrix-asset': '1', 'aria-label': '随包列组资产', onChange: (e) => setAssetId(e.target.value) }, MATRIX_COLUMN_ASSETS.map((a) => h('option', { key: a.id, value: a.id }, a.label))),
        h('button', { type: 'button', disabled: busy, 'data-matrix-import-workflow': '1', onClick: acts.importColumns }, '导入列组'),
        h('button', { type: 'button', disabled: busy || !title.trim() || pickedDocs.length === 0 || columns.length === 0, 'data-matrix-review-create': '1', onClick: acts.create }, '创建审查矩阵'),
        detail && h('button', { type: 'button', disabled: busy, 'data-matrix-review-delete': '1', onClick: acts.removeReview }, '删除当前矩阵'),
        detail && renderExportButton({ onExport: acts.exportXlsx, busy }),
        h('button', { type: 'button', disabled: busy, 'data-matrix-review-refresh': '1', onClick: () => acts.act(() => acts.refresh()) }, '刷新矩阵列表'))),
    error && h('p', { className: 'jd-error', role: 'alert', 'data-matrix-review-error': '1' }, error), notice && h('p', { className: 'jd-notice', role: 'status', 'data-matrix-review-notice': '1' }, notice),
    exportResult && h('p', { className: 'jd-notice', role: 'status', 'data-matrix-export-result': String(exportResult.documentId || '1') }, '已导出 ' + exportResult.fileName + '（生成文书 ID ' + exportResult.documentId + '，可在文书库打开）'),
    renderGenerateControls({ reviewId: detail?.review?.id || '', busy, generation, selectedRows, rowCount: detail?.rows?.length || 0, onGenerate: acts.startGenerate, onStop: acts.stopGenerate, onClear: acts.clearSelected }),
    reviews.length > 0 && h('div', { 'data-matrix-review-list': '1' }, reviews.map((r) => h('button', { key: r.id, type: 'button', disabled: busy, 'data-matrix-review-pick': r.id, onClick: () => acts.act(() => acts.refresh(r.id)) }, r.title + ' · r' + r.revision + ' · ' + r.rowCount + ' 行 × ' + r.columnCount + ' 列 · ' + (r.documentGrouping === 'folder' ? '文件夹分组' : '文书分组')))),
    columns.length > 0 && renderColumnEditor({ columns, busy, error: columnError, presets, drafting, draftMeta, dirty: columnsDirty || Boolean(detail && columns.length !== detail.columns.length), onChange: (next) => { setColumns(next); setColumnsDirty(true) }, onSave: acts.save, onDraftPrompt: acts.draftPrompt }),
    detail && h('div', { 'data-matrix-review-detail': detail.review.id },
      h('p', { className: 'jd-muted', 'data-matrix-review-diff': '1' }, '矩阵 ' + detail.review.id + ' · r' + detail.review.revision + ' · 列 ' + detail.diff.columns + ' · 行 ' + detail.diff.rows + ' · 格 ' + detail.diff.cells + '/' + detail.diff.expectedCells + ' · 缺格 ' + detail.diff.missingCells + ' · 状态 ' + JSON.stringify(detail.diff.byStatus || {}) + ' · stale ' + detail.diff.staleCells),
      renderMatrixTable({ columns: detail.columns, rows: detail.rows, cells: detail.cells, selectedRows, visibleRows, onToggleRow: toggleRow, onLoadMore: () => setVisibleRows((c) => c + 20), onRegenerateCell: acts.regenerateCell, locatedCell })),
    renderChatPanel({ reviewId: detail?.review?.id || '', revision: detail?.review?.revision || 0, chats, activeThreadId, messages: chatMessages, question: chatQuestion, busy: chatBusy || busy, error: chatError, rows: detail ? detail.rows : [], columns: detail ? detail.columns : [], rowIndices: chatRowIndices, colIndices: chatColIndices, onQuestionChange: setChatQuestion, onAsk: acts.askChat, onSelectChat: acts.selectChat, onToggleRowIndex: toggleIdx(setChatRowIndices), onToggleColIndex: toggleIdx(setChatColIndices), onLocateCell: acts.locateCell }))
}

export function renderReportExportActions(ctx) {
  const disposers = []
  if (ctx && ctx.slots && typeof ctx.slots.register === 'function') {
    disposers.push(ctx.slots.register({ name: 'legal-research.result.actions', key: 'docs-export-research-word', id: 'docs-export-research-word', scope: 'application', order: 20, label: '导出 Word' }, (props) => h(ExportWordAction, props)))
    if (typeof registerHtmlExportAction === 'function') disposers.push(registerHtmlExportAction(ctx))
  }
  return () => { for (const dispose of disposers.splice(0).reverse()) try { dispose() } catch {} }
}

export function ExportWordAction(props) {
  const markdown = typeof props?.markdown === 'string' ? props.markdown : '', title = typeof props?.title === 'string' ? props.title : ''
  const recordId = typeof props?.recordId === 'string' ? props.recordId : '', reportRevision = props?.reportRevision ?? 0, recordStatus = typeof props?.recordStatus === 'string' ? props.recordStatus : ''
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), mountedRef = useRef(true), urlsRef = useRef(new Set())
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; for (const u of urlsRef.current) try { URL.revokeObjectURL(u) } catch {} urlsRef.current.clear() } }, [])
  const disabled = busy || markdown.trim() === '' || recordStatus === 'running'
  const exportWord = async () => {
    if (disabled) return
    setBusy(true); setError(''); setNotice(''); let url = ''
    try {
      const result = await defaultApi('research-export-word', { markdown, title: title || '法律调研报告', recordId, reportRevision })
      if (!mountedRef.current) return
      if (typeof result?.contentBase64 !== 'string' || !result.contentBase64.length) throw new Error('导出回执缺少 DOCX 字节（contentBase64）')
      const bytes = fromBase64(result.contentBase64); if (!bytes.length) throw new Error('导出回执 DOCX 字节为空')
      url = URL.createObjectURL(new Blob([bytes], { type: typeof result.mimeType === 'string' && result.mimeType ? result.mimeType : MIME })); urlsRef.current.add(url)
      if (!mountedRef.current) { URL.revokeObjectURL(url); urlsRef.current.delete(url); return }
      const filename = typeof result.filename === 'string' && result.filename ? result.filename : '法律调研报告.docx'
      const a = document.createElement('a'); a.href = url; a.download = filename; a.style.display = 'none'; document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => { try { URL.revokeObjectURL(url) } catch {} urlsRef.current.delete(url) }, 0)
      if (mountedRef.current) setNotice('已导出 Word（' + filename + '，版本 r' + (reportRevision || 'draft') + '）')
    } catch (f) {
      if (url) { try { URL.revokeObjectURL(url) } catch {} urlsRef.current.delete(url) }
      if (mountedRef.current) setError('Word 导出失败：' + (f instanceof Error ? f.message : String(f)))
    } finally { if (mountedRef.current) setBusy(false) }
  }
  return h('span', { 'data-export-word-action': '1', 'data-export-word-busy': busy ? '1' : '0', 'data-export-word-version': String(reportRevision), style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } },
    h('button', { type: 'button', disabled, 'data-export-word-button': '1', onClick: () => { void exportWord() }, title: '导出 Word（当前版本 r' + (reportRevision || 'draft') + '）', style: { height: '32px', padding: '0 12px', borderRadius: '12px', border: '1px solid var(--ds-border, #d0d5dd)', background: 'var(--ds-card-soft, #f8f9fa)', color: 'var(--ds-ink, #1f2328)', fontSize: '12px', fontWeight: 500, cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.45 : 1 } }, busy ? '导出 Word…' : '导出 Word'),
    error !== '' ? h('span', { role: 'alert', 'data-export-word-error': '1', style: { color: 'var(--ds-danger, #b42318)', fontSize: '11px' } }, error) : null,
    notice !== '' ? h('span', { role: 'status', 'data-export-word-notice': '1', style: { color: 'var(--ds-faint, #667085)', fontSize: '11px' } }, notice) : null)
}
