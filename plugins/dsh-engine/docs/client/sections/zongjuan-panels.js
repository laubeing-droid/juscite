import React from 'react'
import { api as defaultApi, h, toBase64 } from './client-core.js'
import { findRanges } from './word-search.js'

const { useEffect, useState } = React
const btn = (text, callback, props = {}) => h('button', { type: 'button', onClick: callback, ...props }, text)
const readFileBase64 = async (file) => toBase64(new Uint8Array(await file.arrayBuffer()))

function BatesSection({ batesFiles, setBatesFiles, batesForm, setBatesForm, batesBusy, setBatesBusy, batesError, setBatesError, batesResult, setBatesResult }) {
  const move = (idx, delta) => {
    const next = batesFiles.slice(), target = idx + delta
    if (target < 0 || target >= next.length) return
    next.splice(target, 0, next.splice(idx, 1)[0]); setBatesFiles(next); setBatesResult(null)
  }
  const runBates = async (action) => {
    if (!batesFiles.length) { setBatesError('先选择有序源 PDF'); return }
    setBatesBusy(true); setBatesError(''); setBatesResult(null)
    try {
      const sources = batesFiles.map((r) => ({ name: r.name, contentBase64: r.contentBase64, sourceFid: r.sourceFid, revision: r.revision }))
      const params = { prefix: String(batesForm.prefix || ''), digits: Number(batesForm.digits), start: Number(batesForm.start), area: batesForm.area, horizontal: Number(batesForm.horizontal), vertical: Number(batesForm.vertical), fontSize: Number(batesForm.fontSize) }
      const value = await defaultApi('bates', { action, sources, params })
      setBatesResult(value)
      if (value.status !== 'ok') setBatesError((value.errors || []).map((e) => e.code + '：' + e.error).join('；') || value.error || 'Bates 未全部完成')
    } catch (f) { setBatesError(f instanceof Error ? f.message : String(f)) } finally { setBatesBusy(false) }
  }
  const pick = async (e) => {
    const picked = Array.from(e.target.files || []); e.target.value = ''; if (!picked.length) return
    try { const rows = []; for (const file of picked) rows.push({ name: file.name, contentBase64: await readFileBase64(file) }); setBatesFiles((p) => [...p, ...rows]); setBatesResult(null); setBatesError('') }
    catch (f) { setBatesError(f instanceof Error ? f.message : String(f)) }
  }
  const num = (key, label, min) => h('label', null, label, h('input', { type: 'number', min, value: batesForm[key], disabled: batesBusy, onChange: (e) => setBatesForm((f) => ({ ...f, [key]: e.target.value })) }))
  return h(React.Fragment, null,
    h('h2', null, 'Bates 编号'),
    h('label', null, '有序源 PDF（可多选，用上移/下移调整顺序）', h('input', { type: 'file', multiple: true, accept: '.pdf', 'data-docs-bates-input': '1', disabled: batesBusy, onChange: pick })),
    batesFiles.length > 0 && h('ol', { 'data-docs-bates-order': '1' }, batesFiles.map((r, i) => h('li', { key: i }, r.name + '（' + Math.round(r.contentBase64.length * 3 / 4) + 'B）',
      i > 0 && btn('上移', () => move(i, -1), { disabled: batesBusy }), i < batesFiles.length - 1 && btn('下移', () => move(i, 1), { disabled: batesBusy }),
      btn('移除', () => { const n = batesFiles.slice(); n.splice(i, 1); setBatesFiles(n); setBatesResult(null) }, { disabled: batesBusy })))),
    h('div', { className: 'jd-actions' }, h('label', null, '前缀', h('input', { type: 'text', value: batesForm.prefix, 'data-docs-bates-prefix': '1', disabled: batesBusy, onChange: (e) => setBatesForm((f) => ({ ...f, prefix: e.target.value })) })),
      num('digits', '位数', 1), num('start', '起始号', 0),
      h('label', null, '区域', h('select', { value: batesForm.area, 'aria-label': 'Bates 区域', disabled: batesBusy, onChange: (e) => setBatesForm((f) => ({ ...f, area: e.target.value })) }, h('option', { value: 'BOTTOM_RIGHT' }, '右下'), h('option', { value: 'BOTTOM_LEFT' }, '左下'), h('option', { value: 'TOP_RIGHT' }, '右上'), h('option', { value: 'TOP_LEFT' }, '左上'))),
      num('horizontal', '水平偏移', 0), num('vertical', '垂直偏移', 0), num('fontSize', '字号', 0.5)),
    h('div', { className: 'jd-actions' }, btn('预览号段', () => runBates('preview'), { disabled: batesBusy || !batesFiles.length, 'data-docs-bates-preview': '1' }), btn('生成 Bates PDF', () => runBates('generate'), { disabled: batesBusy || !batesFiles.length, 'data-docs-bates-generate': '1' })),
    batesError && h('p', { role: 'alert', 'data-docs-bates-error': '1' }, batesError),
    batesResult && h('div', { 'data-docs-bates-result': '1' }, h('p', { className: 'jd-muted' }, '状态 ' + batesResult.status + ' · 清单 ' + (batesResult.items || []).length + ' 页'),
      (batesResult.documents || []).map((d, i) => h('p', { key: i, className: 'jd-muted' }, (d.sourceFid || '') + ' · ' + (d.ok ? '成功' : '失败') + ' · ' + (d.firstBates || '-') + '–' + (d.lastBates || '-') + (d.outPath ? ' · ' + d.outPath : '') + (d.error ? ' · ' + d.error.message : ''))),
      (batesResult.items || []).map((it, i) => h('p', { key: 'i' + i, className: 'jd-muted', 'data-bates-item': '1' }, it.sourceFid + ' · r' + it.revision + ' · 页 ' + it.sourcePage + ' → ' + it.bates))))
}

function DocListSection({ caseId }) {
  const [files, setFiles] = useState([]), [listBusy, setListBusy] = useState(false), [listError, setListError] = useState('')
  const [workId, setWorkId] = useState(''), [candidates, setCandidates] = useState([]), [prepared, setPrepared] = useState(null), [listResult, setListResult] = useState(null)
  const pickListFiles = async (e) => {
    const picked = Array.from(e.target.files || []); e.target.value = ''; if (!picked.length) return
    try {
      const rows = []
      for (const file of picked) { const raw = String(file.webkitRelativePath || file.name), parts = raw.split('/'); rows.push({ relative: parts.length > 1 ? parts.slice(1).join('/') : raw, contentBase64: await readFileBase64(file) }) }
      setFiles((p) => [...p, ...rows]); setPrepared(null); setCandidates([]); setWorkId(''); setListResult(null); setListError('')
    } catch (f) { setListError(f instanceof Error ? f.message : String(f)) }
  }
  const runPrepare = async () => {
    if (!files.length) { setListError('先选择材料集（目录或文件）'); return }
    setListBusy(true); setListError(''); setPrepared(null); setListResult(null)
    try {
      const v = await defaultApi('document-list/prepare', { files }); setWorkId(v.workId || ''); setPrepared(v)
      setCandidates((v.classificationCandidates || []).map((r) => ({ source_relative: r.source_relative, grouping_basis: r.grouping_basis, name_hint: r.name_hint || '', requires_image_recognition: r.requires_image_recognition === true, group: r.group || r.name_hint || '', document_type: r.document_type || '', content_summary: r.content_summary || '', confidence: r.confidence || '' })))
      if (v.status === 'error') setListError(v.error || '归组建议生成失败')
    } catch (f) { setListError(f instanceof Error ? f.message : String(f)) } finally { setListBusy(false) }
  }
  const updateCandidate = (idx, patch) => setCandidates((rows) => rows.map((r, i) => (i === idx ? { ...r, ...patch } : r)))
  const runGenerate = async () => {
    if (!workId) { setListError('先显示归组建议'); return }
    const missing = candidates.filter((r) => r.requires_image_recognition && (!r.group || !r.document_type || !r.content_summary || !r.confidence))
    if (missing.length) { setListError('需内容识别的材料须填组名、类型、摘要与置信度：' + missing.map((r) => r.source_relative).join('、')); return }
    setListBusy(true); setListError(''); setListResult(null)
    try {
      const classifications = candidates.map((r) => ({ source_relative: r.source_relative, group: r.group, grouping_basis: r.grouping_basis, name_hint: r.name_hint, ...(r.requires_image_recognition ? { document_type: r.document_type, content_summary: r.content_summary, confidence: r.confidence } : {}) }))
      const v = await defaultApi('document-list/generate', { workId, classifications, caseId }); setListResult(v)
      if (v.status !== 'ready' && v.status !== 'partial') setListError((v.errors || []).map((e) => e.code + '：' + e.error).join('；') || v.error || '文档清单未完成')
      else if (v.status === 'partial') setListError('部分完成：' + (v.errors || []).map((e) => e.code).join('、'))
    } catch (f) { setListError(f instanceof Error ? f.message : String(f)) } finally { setListBusy(false) }
  }
  return h(React.Fragment, null,
    h('h2', null, '文档清单 DOCX'),
    h('label', null, '材料集（目录选择保留子目录结构；或选择多文件）', h('input', { type: 'file', multiple: true, webkitdirectory: '', directory: '', 'data-docs-doclist-dir': '1', disabled: listBusy, onChange: pickListFiles })),
    h('label', null, '追加文件', h('input', { type: 'file', multiple: true, accept: '.pdf,.png,.jpg,.jpeg,.bmp,.webp,.tiff,.tif,.ppt,.pptx,.mp4,.mov,.avi,.mkv,.webm,.m4v', 'data-docs-doclist-files': '1', disabled: listBusy, onChange: pickListFiles })),
    files.length > 0 && h('p', { className: 'jd-muted' }, '已选 ' + files.length + ' 个材料：' + files.slice(0, 12).map((r) => r.relative).join('、') + (files.length > 12 ? ' …' : ''), btn('清空', () => { setFiles([]); setPrepared(null); setCandidates([]); setWorkId(''); setListResult(null) }, { disabled: listBusy })),
    h('div', { className: 'jd-actions' }, btn('显示三级归组建议', runPrepare, { disabled: listBusy || !files.length, 'data-docs-doclist-prepare': '1' }), btn('生成文档清单 DOCX', runGenerate, { disabled: listBusy || !workId, 'data-docs-doclist-generate': '1' })),
    listError && h('p', { role: 'alert', 'data-docs-doclist-error': '1' }, listError),
    prepared && h('div', { 'data-docs-doclist-prepared': '1' },
      h('p', { className: 'jd-muted' }, '准备状态 ' + (prepared.status || '') + ' · 候选 ' + candidates.length + ' 项（律师可改组）'),
      (prepared.groups || []).map((g, i) => h('p', { key: i, className: 'jd-muted' }, '建议组：' + g.name + '（' + g.source_type + ' · ' + (g.images || []).length + ' 图）')),
      candidates.map((r, i) => h('div', { key: r.source_relative, 'data-doclist-candidate': '1' }, h('span', null, r.source_relative + '（' + r.grouping_basis + '）'),
        h('label', null, '组名', h('input', { type: 'text', value: r.group, 'aria-label': '归组组名 ' + r.source_relative, onChange: (e) => updateCandidate(i, { group: e.target.value }) })),
        r.requires_image_recognition && h('span', null, h('label', null, '类型', h('input', { type: 'text', value: r.document_type, 'aria-label': '材料类型 ' + r.source_relative, onChange: (e) => updateCandidate(i, { document_type: e.target.value }) })), h('label', null, '摘要', h('input', { type: 'text', value: r.content_summary, 'aria-label': '内容摘要 ' + r.source_relative, onChange: (e) => updateCandidate(i, { content_summary: e.target.value }) })), h('label', null, '置信', h('input', { type: 'text', value: r.confidence, 'aria-label': '置信度 ' + r.source_relative, onChange: (e) => updateCandidate(i, { confidence: e.target.value }) })))))),
    listResult && h('div', { 'data-docs-doclist-result': '1' },
      h('p', { className: 'jd-muted' }, '状态 ' + listResult.status + (listResult.documentId ? ' · 已登记文书 ' + listResult.documentId + ' r' + listResult.revision : ' · 未登记') + ' · 总表 ' + (listResult.summaryPages ?? '-') + ' 页 · 总物理页 ' + (listResult.physicalPageCount ?? '-')),
      (listResult.groups || []).map((g, i) => h('p', { key: i, className: 'jd-muted', 'data-doclist-group': '1' }, g.name + ' · 图 ' + (g.images || []).length + ' · 材料页 ' + g.materialPageStart + '–' + g.materialPageEnd + ' · 物理页 ' + g.physicalPageStart + '–' + g.physicalPageEnd)),
      (listResult.errors || []).map((r, i) => h('p', { key: 'e' + i, role: 'alert' }, (r.code || 'error') + '：' + (r.source_relative || r.source || '') + ' ' + (r.error || '')))))
}

export function ZongjuanDeliverables({ caseId = '' } = {}) {
  const [batesFiles, setBatesFiles] = useState([]), [batesForm, setBatesForm] = useState({ prefix: '', digits: 6, start: 1, area: 'BOTTOM_RIGHT', horizontal: 15, vertical: 15, fontSize: 12 })
  const [batesBusy, setBatesBusy] = useState(false), [batesError, setBatesError] = useState(''), [batesResult, setBatesResult] = useState(null)
  return h('section', { className: 'jd-stage', 'aria-label': '卷宗交付物', 'data-docs-zongjuan': '1' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '卷宗交付物'), h('p', { className: 'jd-muted' }, 'Bates 连续编号（有序源 PDF→预览号段→逐件编号副本，原件不动）与文档清单 DOCX（多格式材料→三级归组建议→生成并登记 docs 版本）；派生成品落受控导出目录。')),
    h(BatesSection, { batesFiles, setBatesFiles, batesForm, setBatesForm, batesBusy, setBatesBusy, batesError, setBatesError, batesResult, setBatesResult }),
    h(DocListSection, { caseId }))
}

function parseSpanTokens(text) {
  const trimmed = String(text || '').trim()
  if (!trimmed) return []
  if (trimmed.startsWith('[')) { try { const v = JSON.parse(trimmed); return Array.isArray(v) ? v : [] } catch { throw new Error('token 序号 JSON 无效') } }
  const out = []
  for (const part of trimmed.split(/[,，]/)) {
    const range = /^(\d+)(?:-(\d+))?$/.exec(part.trim())
    if (!range) throw new Error('token 序号格式无效（示例：0-3,7 或 JSON 数组）')
    const start = Number(range[1]), end = range[2] === undefined ? start : Number(range[2])
    if (end < start) throw new Error('token 序号区间起点须不大于终点')
    out.push({ page: 1, start, end })
  }
  return out
}

const spanBoxStyle = (bound, index, scale) => ({
  left: Number(bound?.left ?? bound?.x0 ?? 0) * scale + 'pt', top: Number(bound?.top ?? bound?.y0 ?? 0) * scale + 'pt',
  width: Math.max(Number(bound?.width ?? ((bound?.x1 ?? 0) - (bound?.x0 ?? 0))) * scale, 2) + 'pt',
  height: Math.max(Number(bound?.height ?? ((bound?.y1 ?? 0) - (bound?.y0 ?? 0))) * scale, 2) + 'pt',
  position: 'relative', display: 'inline-block', background: index % 2 ? 'rgba(39,114,68,.18)' : 'rgba(27,75,154,.18)', border: '1px solid var(--ds-accent)',
})

function SpanItemCard({ row, scale, busy, openLink, review, repositions, setRepositions, drafts }) {
  return h('article', { className: 'jd-change', key: row.id, 'data-annotation-span': row.annotationId },
    h('div', { className: 'jd-change-meta' }, h('strong', null, row.annotationId),
      h('span', null, 'r' + row.revision + '/' + row.parseVersion + ' · 页 [' + (row.pages || []).join(',') + '] · token ' + JSON.stringify(row.tokenIndices) + (row.review ? ' · 审决 ' + ({ accept: '已接受', correct: '已改位', drop: '已丢弃' })[row.review.decision] : ''))),
    h('p', null, row.rawText || '（无原文）'),
    row.linkURL && h('p', { className: 'jd-muted' }, h('span', { title: row.linkURL }, '链接(' + (row.linkKind === 'external' ? '外链' : '站内') + ')：' + row.linkURL.slice(0, 80) + (row.linkURL.length > 80 ? '…' : '')), ' ', btn('打开链接', () => openLink(row), { disabled: busy })),
    h('div', { style: { minHeight: (24 * scale) + 'px', background: 'var(--ds-surface-subtle)', position: 'relative', overflow: 'hidden' }, 'aria-label': '页坐标预览（渲染时换算）' }, (row.bounds || []).map((b, i) => h('span', { key: i, style: spanBoxStyle(b, i, scale), title: JSON.stringify(b) }))),
    h('div', { className: 'jd-actions' }, btn('接受', () => review(row, 'accept'), { disabled: busy || !!row.review }), btn('改位', () => review(row, 'correct'), { disabled: busy || !!row.review }), btn('丢弃', () => review(row, 'drop'), { disabled: busy || !!row.review })),
    !row.review && h('div', { className: 'jd-cr-row' },
      h('input', { type: 'number', min: 1, placeholder: '改位页', 'aria-label': '改位页 ' + row.annotationId, style: { width: 76 }, value: repositions[row.annotationId]?.page ?? '', onChange: (e) => setRepositions((s) => ({ ...s, [row.annotationId]: { ...(s[row.annotationId] || {}), page: Number(e.target.value) || undefined } })) }),
      h('input', { type: 'text', placeholder: '改位 token（0-5）', 'aria-label': '改位 token ' + row.annotationId, style: { width: 130 }, value: repositions[row.annotationId]?.tokens ?? '', onChange: (e) => setRepositions((s) => ({ ...s, [row.annotationId]: { ...(s[row.annotationId] || {}), tokens: e.target.value } })) })),
    drafts[row.annotationId] && h('p', { className: 'jd-muted', 'data-review-draft': row.annotationId }, '未写入草稿：' + drafts[row.annotationId].decision + (drafts[row.annotationId].page ? ' p' + drafts[row.annotationId].page : '')))
}

export function AnnotationSpansPanel({ api, documentId, onOpenDocument }) {
  const [parseVersion, setParseVersion] = useState('default'), [viewRevision, setViewRevision] = useState(''), [items, setItems] = useState([]), [scale, setScale] = useState(1)
  const [actor] = useState('律师'), [form, setForm] = useState({ rawText: '', pages: '1', tokens: '', linkURL: '' }), [repositions, setRepositions] = useState({}), [drafts, setDrafts] = useState({})
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
  const run = async (action) => { setBusy(true); setError(''); try { await action() } catch (e) { setError(e.message) } finally { setBusy(false) } }
  const load = async () => {
    if (!documentId) { setItems([]); return }
    const q = 'annotations/spans/list?documentId=' + encodeURIComponent(documentId) + '&parseVersion=' + encodeURIComponent(parseVersion) + (viewRevision ? '&revision=' + encodeURIComponent(viewRevision) : '')
    const res = await api(q); setItems(res.items || []); return res
  }
  useEffect(() => { run(load).catch(() => {}) }, [documentId, parseVersion, viewRevision])
  const create = () => run(async () => {
    if (!documentId) throw new Error('先打开文书')
    const res = await api('annotations/spans/create', { documentId, parseVersion, rawText: form.rawText, pages: form.pages.split(/[,，\s]+/).filter(Boolean).map(Number), tokenIndices: parseSpanTokens(form.tokens), linkURL: form.linkURL.trim() || undefined, creator: actor })
    setNotice('已保存标注 ' + res.annotation.annotationId + ' · r' + res.annotation.revision + '/' + res.annotation.parseVersion + (res.annotation.linkURL ? ' · 链接 ' + res.annotation.linkKind : ''))
    await load()
  })
  const openLink = (row) => run(async () => {
    const url = row.linkURL; if (!url) return
    if (url.startsWith('juscite://docs/slot?')) {
      const target = new URL(url).searchParams, docId = target.get('documentId') || ''
      if (docId && docId !== documentId && typeof onOpenDocument === 'function') await onOpenDocument(docId)
      else setNotice('站内深链：本文书第 ' + (target.get('page') || '1') + ' 页' + (target.get('entityId') ? ' · 实体 ' + target.get('entityId') : ''))
      return
    }
    if (!/^https?:/i.test(url)) throw new Error('仅允许 http/https 外链（写入时已拒绝其余协议）')
    if (window.dsGui && typeof window.dsGui.openExternal === 'function') window.dsGui.openExternal(url); else window.open(url, '_blank', 'noopener')
  })
  const review = (row, decision, correction) => run(async () => {
    try {
      const res = await api('annotations/spans/review', { documentId, sourceId: row.parentId || row.annotationId, targetId: row.annotationId, expectedRevision: Number(row.revision), decision, actor, ...(decision === 'correct' ? correction || repositions[row.annotationId] || {} : {}) })
      setNotice('审决完成：' + row.annotationId + ' → ' + res.review.decision + (res.review.corrected ? '（改位 p' + res.review.corrected.page + ' tokens ' + JSON.stringify(res.review.corrected.tokenIndices) + '）' : '') + ' · 记录 r' + res.review.expectedRevision + '/' + res.review.actor)
      setDrafts((s) => { const n = { ...s }; delete n[row.annotationId]; return n }); await load()
    } catch (e) { setDrafts((s) => ({ ...s, [row.annotationId]: { decision, ...(correction || repositions[row.annotationId] || {}) } })); setNotice('审决未写入：' + e.message + '（本地草稿已保留）') }
  })
  return h('section', { className: 'jd-stage', 'aria-label': '标注侧车', 'data-annotation-spans': documentId || '' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '标注侧车（token 跨页）'), h('p', { className: 'jd-muted' }, '坐标存页空间（页尺寸/token 序号/原文），屏幕像素只在渲染时按缩放换算；相同短语两处各自索引。审决只对当前版本生效，旧窗口冲突保留草稿。'),
      h('div', { className: 'jd-actions' }, h('input', { type: 'text', value: parseVersion, 'aria-label': '解析版本', style: { width: 110 }, onChange: (e) => setParseVersion(e.target.value) }), h('input', { type: 'text', value: viewRevision, placeholder: '查看旧版本（只读）', 'aria-label': '标注版本', style: { width: 130 }, onChange: (e) => setViewRevision(e.target.value.replace(/[^0-9]/g, '')) }), h('label', null, '缩放 ', h('input', { type: 'number', min: 0.25, max: 4, step: 0.25, value: scale, 'aria-label': '侧车缩放', style: { width: 64 }, onChange: (e) => setScale(Math.max(0.25, Number(e.target.value) || 1)) })), btn('刷新', () => run(load), { disabled: busy || !documentId }))),
    h('div', { className: 'jd-actions' }, h('input', { type: 'text', value: form.rawText, placeholder: '标注原文（quote）', 'aria-label': '标注原文', style: { width: 220 }, onChange: (e) => setForm({ ...form, rawText: e.target.value }) }), h('input', { type: 'text', value: form.pages, placeholder: '页（1 或 1,2）', 'aria-label': '标注页', style: { width: 90 }, onChange: (e) => setForm({ ...form, pages: e.target.value }) }), h('input', { type: 'text', value: form.tokens, placeholder: 'token（0-3,7）', 'aria-label': 'token 序号', style: { width: 130 }, onChange: (e) => setForm({ ...form, tokens: e.target.value }) }), h('input', { type: 'text', value: form.linkURL, placeholder: '链接（https:// 或 doc:ID）', 'aria-label': '标注链接', style: { width: 200 }, onChange: (e) => setForm({ ...form, linkURL: e.target.value }) }), btn('保存标注', create, { disabled: busy || !documentId })),
    error && h('p', { role: 'alert', className: 'jd-error' }, error), notice && h('p', { role: 'status', className: 'jd-notice' }, notice),
    !documentId && h('p', { className: 'jd-muted' }, '打开文书后可保存与审决标注。'), documentId && !items.length && h('p', { className: 'jd-muted' }, '该解析版本还没有 token 标注。'),
    items.map((row) => h(SpanItemCard, { key: row.id, row, scale, busy, openLink, review, repositions, setRepositions, drafts })))
}

function ElementRowCard({ row, values, setValues, binds, setBinds, actor, busy, upsert, locate, openEvidence }) {
  return h('article', { className: 'jd-change', key: row.id, 'data-doc-element': row.id },
    h('div', { className: 'jd-change-meta' }, h('strong', null, (row.elementKey || '(无键)') + ' #' + row.id),
      h('span', null, 'r' + row.revision + (row.originRevision !== row.revision ? '（原 r' + row.originRevision + '）' : '') + (row.needsReview ? ' · 待复核' : '') + (row.confirmed ? ' · 已确认(' + row.confirmedBy + ')' : ' · 未确认'))),
    h('p', { className: 'jd-cr-row' },
      h('input', { type: 'text', value: values[row.id] ?? row.value, 'aria-label': '要素值 ' + row.id, style: { width: 260 }, onChange: (e) => setValues((s) => ({ ...s, [row.id]: e.target.value })) }),
      btn('保存值', () => upsert({ elementId: row.id, value: values[row.id] ?? row.value }, (el) => '要素 ' + el.id + ' 值已保存（ID 与证据关系不变）'), { disabled: busy }),
      row.confirmed ? btn('撤销确认', () => upsert({ elementId: row.id, confirmed: false }, () => '要素 ' + row.id + ' 已撤销确认'), { disabled: busy }) : btn('确认', () => upsert({ elementId: row.id, confirmed: true, confirmedBy: actor }, (el) => '要素 ' + el.id + ' 已由 ' + actor + ' 确认'), { disabled: busy }),
      btn('定位原文', () => locate(row), { disabled: busy })),
    row.aiExcerpt && h('p', { className: 'jd-muted', 'data-ai-excerpt': row.id }, '模型摘录（不视为已证明）：' + row.aiExcerpt.slice(0, 120)),
    h('div', null, (row.sources || []).length ? row.sources.map((src) => h('div', { className: 'jd-cr-row', key: src.id, 'data-element-source': src.id },
      h('span', null, '证据 ' + (src.evId || '(无ev)') + ' · ' + (src.fid ? 'FID ' + src.fid : '无FID') + (src.page ? ' · 第 ' + src.page + ' 页' : '') + (src.purpose ? ' · ' + src.purpose : '') + (src.confirmedBy ? ' · 已核(' + src.confirmedBy + ')' : '')),
      btn('定位证据', () => openEvidence(row, src), { disabled: busy }))) : h('p', { className: 'jd-muted' }, '尚未绑定证据。')),
    h('div', { className: 'jd-cr-row' },
      h('input', { type: 'text', placeholder: '证据 ev_ID', 'aria-label': '绑定ev ' + row.id, style: { width: 110 }, value: binds[row.id]?.evId ?? '', onChange: (e) => setBinds((s) => ({ ...s, [row.id]: { ...(s[row.id] || {}), evId: e.target.value } })) }),
      h('input', { type: 'text', placeholder: '材料 FID', 'aria-label': '绑定FID ' + row.id, style: { width: 130 }, value: binds[row.id]?.fid ?? '', onChange: (e) => setBinds((s) => ({ ...s, [row.id]: { ...(s[row.id] || {}), fid: e.target.value } })) }),
      h('input', { type: 'number', min: 1, placeholder: '页', 'aria-label': '绑定页 ' + row.id, style: { width: 64 }, value: binds[row.id]?.page ?? '', onChange: (e) => setBinds((s) => ({ ...s, [row.id]: { ...(s[row.id] || {}), page: Number(e.target.value) || undefined } })) }),
      h('input', { type: 'text', placeholder: '证明目的', 'aria-label': '绑定目的 ' + row.id, style: { width: 160 }, value: binds[row.id]?.purpose ?? '', onChange: (e) => setBinds((s) => ({ ...s, [row.id]: { ...(s[row.id] || {}), purpose: e.target.value } })) }),
      btn('绑定证据', () => upsert({ elementId: row.id, sources: [binds[row.id] || {}] }, (el) => '要素 ' + el.id + ' 现有 ' + el.sourceCount + ' 条证据来源'), { disabled: busy }),
      row.sources?.length ? btn('换版复核清零', () => upsert({ elementId: row.id }, () => '要素 ' + row.id + ' 已回当前版本（待复核清除）'), { disabled: busy }) : null))
}

export function DocElementsPanel({ api, documentId, current, editorNative, onNavigateApplication, caseId }) {
  const [items, setItems] = useState([]), [viewRevision, setViewRevision] = useState(''), [actor, setActor] = useState('律师')
  const [values, setValues] = useState({}), [binds, setBinds] = useState({}), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
  const run = async (action) => { setBusy(true); setError(''); try { await action() } catch (e) { setError(e.message) } finally { setBusy(false) } }
  const load = async () => { if (!documentId) { setItems([]); return } setItems((await api('elements/list?documentId=' + encodeURIComponent(documentId) + (viewRevision ? '&revision=' + encodeURIComponent(viewRevision) : ''))).items || []) }
  useEffect(() => { run(load).catch(() => {}) }, [documentId, viewRevision])
  const upsert = (payload, done) => run(async () => { const r = await api('elements/upsert', { documentId, expectedRevision: current?.revision, ...payload }); setNotice(done(r.element)); await load() })
  const locate = (row) => {
    const query = (values[row.id] ?? row.value ?? '').trim()
    if (!query) { setNotice('该要素没有可定位的值原文'); return }
    setNotice((editorNative ? findRanges(editorNative, query) : null) ? '已定位要素 ' + row.id + ' 的值原文' : '当前编辑器未找到「' + query.slice(0, 30) + '」原文（新版本请先保存再定位）')
  }
  const openEvidence = (row, src) => {
    const locator = 'FID ' + (src.fid || src.evId || '(未登记)') + (src.page ? ' · 第 ' + src.page + ' 页' : '') + (src.blockId ? ' · 块 ' + src.blockId : '')
    if (typeof onNavigateApplication === 'function' && src.fid && onNavigateApplication('workspace-home', { caseId: src.caseId || caseId || '', documentId: src.fid, page: src.page || undefined }, { id: crypto.randomUUID(), kind: 'element-evidence', payload: { elementId: row.id, fid: src.fid, page: src.page || undefined } }) !== false) return
    setNotice('证据定位：' + locator + (src.purpose ? ' · 证明目的：' + src.purpose : ''))
  }
  return h('section', { className: 'jd-stage', 'aria-label': '文书要素', 'data-doc-elements': documentId || '' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '文书要素与证据关联'), h('p', { className: 'jd-muted' }, '要素值可改并绑定多条证据（一对多）；确认须填确认人——模型摘录永不自动确认；文书换版后旧要素标待复核，可按旧 revision 追溯。'),
      h('div', { className: 'jd-actions' }, h('input', { type: 'text', value: actor, 'aria-label': '要素确认人', style: { width: 110 }, onChange: (e) => setActor(e.target.value) }), h('input', { type: 'text', value: viewRevision, placeholder: '追溯旧版本', 'aria-label': '要素版本', style: { width: 110 }, onChange: (e) => setViewRevision(e.target.value.replace(/[^0-9]/g, '')) }), btn('刷新', () => run(load), { disabled: busy || !documentId }))),
    error && h('p', { role: 'alert', className: 'jd-error' }, error), notice && h('p', { role: 'status', className: 'jd-notice' }, notice),
    !documentId && h('p', { className: 'jd-muted' }, '打开文书后显示要素侧栏。'), documentId && !items.length && h('p', { className: 'jd-muted' }, '当前版本还没有登记要素。'),
    items.map((row) => h(ElementRowCard, { key: row.id, row, values, setValues, binds, setBinds, actor, busy, upsert, locate, openEvidence })))
}
