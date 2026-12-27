import React from 'react'
import { api, apiCases, h } from './client-core.js'
import { serializeTrackChanges } from './docx-editor.js'
import { documentProtectionState } from './word-search.js'

const { useState } = React

export function buildCaseNoteBody(text, documentId, revision) {
  return String(text ?? '') + '\n（来源：文书 ' + documentId + ' r' + revision + '）'
}

export function CaseNoteDialog({ documentId, revision, text, onClose }) {
  const [keyword, setKeyword] = useState(''), [candidates, setCandidates] = useState(null), [selected, setSelected] = useState(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const search = async () => {
    setBusy(true); setError('')
    try {
      const result = await apiCases('workbench/cases?limit=20' + (keyword.trim() ? '&q=' + encodeURIComponent(keyword.trim()) : ''))
      setCandidates((result.cases || []).slice(0, 20))
      if (!(result.cases || []).length) setError('没有匹配案件，请换关键词')
    } catch (f) { setError(f.message) } finally { setBusy(false) }
  }
  const save = async () => {
    if (!selected) { setError('请先选择案件'); return }
    setBusy(true); setError(''); setNotice('')
    try { await apiCases('notes/add', { caseId: selected.caseId, body: buildCaseNoteBody(text, documentId, revision) }); setNotice('已存为案件办案笔记') }
    catch (f) { setError(f.message + '（文本与所选案件已保留，可直接重试）') } finally { setBusy(false) }
  }
  const tail = (id) => String(id).slice(-6)
  return h('section', { className: 'jd-stage', 'aria-label': '存为案件办案笔记', 'data-case-note-dialog': true, style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 12, margin: '8px 0' } },
    h('h3', { style: { margin: '0 0 6px', fontSize: 14 } }, '存为案件办案笔记'),
    text && h('pre', { 'data-case-note-text': true, style: { whiteSpace: 'pre-wrap', maxHeight: 120, overflow: 'auto', font: 'inherit', margin: '0 0 6px' } }, buildCaseNoteBody(text, documentId, revision)),
    h('div', { className: 'jd-actions' },
      h('input', { type: 'text', value: keyword, placeholder: '案件关键词（标题/案号）', 'aria-label': '选案关键词', style: { width: 200 }, onChange: (e) => setKeyword(e.target.value) }),
      h('button', { type: 'button', disabled: busy, 'data-case-note-search': true, onClick: search }, '搜索案件'),
      selected && h('span', { 'data-case-note-selected': selected.caseId }, '已选：' + (selected.caseNo || selected.title || '') + ' · ID 尾号 ' + tail(selected.caseId)),
      h('button', { type: 'button', disabled: busy, 'data-case-note-save': true, onClick: save }, notice ? '再次保存' : '保存'),
      h('button', { type: 'button', disabled: busy, onClick: onClose }, '关闭')),
    h('div', { 'data-case-note-candidates': true },
      candidates === null ? h('p', { className: 'jd-muted' }, '先搜索并点选一条案件（必须明确选案，同名案按 ID 区分）。')
        : candidates.map((r) => h('button', { key: r.id, type: 'button', disabled: busy, 'data-case-note-pick': r.id, style: selected && selected.caseId === r.id ? { fontWeight: 700 } : undefined, onClick: () => { setSelected({ caseId: r.id, caseNo: r.case_no || r.caseNo, title: r.title }); setError('') } }, (r.title || '未命名案件') + ' · ' + (r.case_no || r.caseNo || '无案号') + ' · ID 尾号 ' + tail(r.id)))),
    error && h('p', { className: 'jd-error', role: 'alert', 'data-case-note-error': true }, error),
    notice && h('p', { className: 'jd-notice', role: 'status', 'data-case-note-saved': true }, notice))
}

export async function saveAnswerToCaseNotes({ documentId, revision, text, chooseCase, saveNote }) {
  const selected = await chooseCase()
  if (!selected) return { ok: false, saved: false, reason: '请先选择案件' }
  const body = buildCaseNoteBody(text, documentId, revision)
  await saveNote({ caseId: selected.caseId, body })
  return { ok: true, saved: true, caseId: selected.caseId, body }
}

export function snapshotDecisionRows(snapshot) {
  const decisions = snapshot && typeof snapshot.decisions === 'object' && snapshot.decisions ? Object.entries(snapshot.decisions) : []
  if (!decisions.length) return [h('p', { className: 'jd-muted', key: 'empty' }, '快照无独立决定记录。')]
  return decisions.map(([id, status]) => h('div', { className: 'jd-snapshot-row', key: id, 'data-snapshot-decision': id }, h('span', null, id), h('span', { className: 'jd-decision-' + status }, status === 'accepted' ? '已接受' : status === 'rejected' ? '已拒绝' : '待决')))
}

export function renderReviewSnapshotPanel({ busy, hasCurrent, snap, onWrite, onRead }) {
  return h('section', { className: 'jd-stage', 'aria-label': '审查快照', 'data-review-snapshot': '1' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '审查快照'), h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy || !hasCurrent, 'data-snapshot-write': '1', onClick: onWrite }, '写入审查快照'), h('button', { type: 'button', disabled: busy || !hasCurrent, 'data-snapshot-read': '1', onClick: onRead }, '读快照恢复预览'))),
    h('p', { className: 'jd-muted', 'data-snapshot-hint': '1' }, '决定集写入内部 customXml 部件随文件走；外发稿件请走「外发副本」——外发 ZIP 前剥离内部风险/底线部件，只留 DMS 可读 stamp。'),
    !hasCurrent ? null : !snap || snap.present === undefined ? h('p', { className: 'jd-muted' }, '尚未读取快照。')
      : snap.present === false || !snap.snapshot ? h('p', { className: 'jd-muted', 'data-snapshot-missing': '1' }, snap.reason || '本文书暂无审查快照。')
      : h('div', { className: 'jd-snapshot-preview', 'data-snapshot-preview': '1' }, snap.stale && h('p', { className: 'jd-notice', 'data-snapshot-stale': '1' }, '快照基版 r' + snap.snapshot.sourceRevision + ' 与当前 r' + snap.revision + ' 不同：以下为旧审查记录预览（回稿可能已改页眉/结构，勿直接当作现行结论）。'), snapshotDecisionRows(snap.snapshot)))
}

export function renderChangeRequestPanel({ busy, hasCurrent, form, onForm, pending, onCreate, onDecide, onRefresh }) {
  return h('section', { className: 'jd-stage', 'aria-label': '请求复核', 'data-change-requests': '1' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '请求复核'), h('button', { type: 'button', disabled: busy || !hasCurrent, 'data-cr-refresh': '1', onClick: onRefresh }, '刷新')),
    h('div', { className: 'jd-cr-row' },
      h('input', { value: form.reviewer, placeholder: '复核人', 'aria-label': '复核人', 'data-cr-reviewer': '1', onChange: (e) => onForm({ ...form, reviewer: e.target.value }) }),
      h('input', { value: form.scope, placeholder: '范围（逗号分隔）', 'aria-label': '范围', 'data-cr-scope': '1', onChange: (e) => onForm({ ...form, scope: e.target.value }) }),
      h('select', { value: form.category, 'aria-label': '意见分类', 'data-cr-category': '1', onChange: (e) => onForm({ ...form, category: e.target.value }) }, ['实质', '格式', '文字'].map((k) => h('option', { value: k, key: k }, k))),
      h('input', { value: form.note, placeholder: '说明（可选）', 'aria-label': '说明', 'data-cr-note': '1', onChange: (e) => onForm({ ...form, note: e.target.value }) }),
      h('button', { type: 'button', disabled: busy || !hasCurrent || !form.reviewer.trim(), 'data-cr-create': '1', onClick: onCreate }, '创建请求')),
    h('p', { className: 'jd-muted', 'data-cr-approve-note': '1' }, '批准后需律师发起修订写入：修订事件 reason 绑定请求 id，新版本即该请求的落实记录；拒绝不写正文。'),
    h('div', { 'data-cr-pending': '1' }, pending.length ? pending.map((r) => h('div', { className: 'jd-cr-row', key: r.id, 'data-cr-request': r.id },
      h('span', null, r.id.slice(0, 12) + '… · ' + r.category + ' · 基版 r' + r.baseRevision), h('small', { className: 'jd-muted' }, '请求人 ' + r.requester + ' → 复核人 ' + r.reviewer),
      h('button', { type: 'button', disabled: busy, 'data-cr-approve': '1', onClick: () => onDecide(r, 'approve') }, '批准'), h('button', { type: 'button', disabled: busy, 'data-cr-reject': '1', onClick: () => onDecide(r, 'reject') }, '拒绝'))) : h('p', { className: 'jd-muted' }, '无待处理复核请求。')))
}

const NEGOTIATION_STATUS_LABELS = { proposed: '提议中', agreed: '已商定', rejected: '已拒绝', parked: '搁置' }
export function negotiationClauseRow(row) {
  const suggested = row.source === 'model' && !row.confirmedBy
  return h('div', { className: 'jd-cr-row', key: row.clauseKey, 'data-neg-clause': row.clauseKey },
    h('span', { className: 'jd-neg-chip jd-neg-' + row.status }, NEGOTIATION_STATUS_LABELS[row.status] || row.status), h('span', null, row.clauseKey),
    suggested ? h('span', { className: 'jd-neg-chip jd-neg-suggested', 'data-neg-suggested': '1' }, '模型建议·未确认')
      : row.confirmedBy ? h('span', { className: 'jd-neg-chip jd-neg-confirmed', 'data-neg-confirmed': '1' }, '律师确认 ' + row.confirmedBy)
      : h('span', { className: 'jd-muted', 'data-neg-source': row.source }, ({ model: '模型建议', lawyer: '律师登记', counterparty: '对方陈述', import: '导入' })[row.source] || row.source))
}

export function renderNegotiationPanel({ busy, hasCurrent, form, onForm, rows, contracts, candidate, onLoadContracts, onRound, onRefresh, onProject, onReadCandidate }) {
  return h('section', { className: 'jd-stage', 'aria-label': '谈判状态', 'data-negotiation': '1' },
    h('h2', null, '谈判状态（cases 合同联动）'),
    h('div', { className: 'jd-cr-row' },
      h('input', { value: form.dealId, placeholder: '交易 id（dealId）', 'aria-label': '交易 id', 'data-neg-deal': '1', onChange: (e) => onForm({ ...form, dealId: e.target.value }) }),
      h('select', { value: form.contractId, 'aria-label': '合同行', 'data-neg-contract': '1', onChange: (e) => onForm({ ...form, contractId: e.target.value }) }, h('option', { value: '', key: '' }, '选择合同行'), contracts.map((r) => h('option', { value: r.id, key: r.id }, r.name))),
      h('button', { type: 'button', disabled: busy || !form.dealId.trim(), 'data-neg-load': '1', onClick: onLoadContracts }, '载入合同行')),
    h('div', { className: 'jd-cr-row' },
      h('input', { value: form.clauseKey, placeholder: '条款稳定键', 'aria-label': '条款稳定键', 'data-neg-key': '1', onChange: (e) => onForm({ ...form, clauseKey: e.target.value }) }),
      h('select', { value: form.status, 'aria-label': '谈判状态', 'data-neg-status': '1', onChange: (e) => onForm({ ...form, status: e.target.value }) }, Object.entries(NEGOTIATION_STATUS_LABELS).map(([v, l]) => h('option', { value: v, key: v }, l))),
      h('select', { value: form.source, 'aria-label': '来源', 'data-neg-source-select': '1', onChange: (e) => onForm({ ...form, source: e.target.value }) }, h('option', { value: 'lawyer', key: 'lawyer' }, '律师确认'), h('option', { value: 'model', key: 'model' }, '模型建议'), h('option', { value: 'counterparty', key: 'counterparty' }, '对方陈述'), h('option', { value: 'import', key: 'import' }, '导入')),
      h('input', { value: form.actor, placeholder: '操作人', 'aria-label': '操作人', 'data-neg-actor': '1', onChange: (e) => onForm({ ...form, actor: e.target.value }) }),
      h('input', { value: form.basis, placeholder: '依据（回稿/EML）', 'aria-label': '依据', 'data-neg-basis': '1', onChange: (e) => onForm({ ...form, basis: e.target.value }) }),
      h('button', { type: 'button', disabled: busy || !form.contractId || !form.clauseKey.trim(), 'data-neg-round': '1', onClick: onRound }, '登记轮次'),
      h('button', { type: 'button', disabled: busy || !form.contractId, 'data-neg-refresh': '1', onClick: onRefresh }, '刷新')),
    h('div', { 'data-neg-rows': '1' }, rows.length ? rows.map(negotiationClauseRow) : h('p', { className: 'jd-muted' }, '尚无条款谈判状态。')),
    h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy || !hasCurrent || !rows.length, 'data-neg-project': '1', onClick: onProject }, '写便携投影到文书'), h('button', { type: 'button', disabled: busy || !hasCurrent, 'data-neg-read-candidate': '1', onClick: onReadCandidate }, '读回稿谈判候选')),
    candidate && h('p', { className: 'jd-muted', 'data-neg-candidate': '1' }, candidate.present && candidate.state ? '回稿候选（只读不覆盖本地）：' + Object.entries(candidate.state.status).map(([k, s]) => k + '=' + s).join('、') : '文书内无谈判投影部件。'))
}

export function citationText(row) {
  const loc = row.locator ?? {}
  const address = loc.page ? '顺序页 ' + loc.page + (loc.endPage ? '–' + loc.endPage : '') + (loc.printPage ? '（印刷页 ' + loc.printPage + '）' : '') : loc.sheet ? loc.sheet + '!' + (loc.mergedRange || loc.cell) : '无页码'
  return [row.title || row.sourceID, row.articleNo, row.asOf, '版本 ' + (row.revision ?? '未知'), row.sourceID, address, row.quote, row.quoteSupported && row.verified ? '逐字已核' : '未核', '效力 ' + (row.legalEffect || 'UNKNOWN')].filter(Boolean).join(' · ')
}

export function insertCitationFootnote(native, row, action = 'footnote') {
  if (!row?.verified || !row.quoteSupported) throw new Error('请先回读原件逐字核验引文')
  if (native.Mo !== false || documentProtectionState(native)) throw new Error('当前文书不可写')
  const doc = native.GetDocument(), range = doc.GetRangeBySelect(), text = citationText(row)
  if (action === 'comment') { if (!range?.GetText()?.trim() || !range.AddComment(text, 'Juscite')) throw new Error('请选择要批注的文字'); return }
  if (range) { native.Cursor_MoveRight(); if (doc.GetRangeBySelect()) throw new Error('选区无法收起，未插入引文') }
  if (action === 'body') { const p = native.CreateParagraph(); p.AddText(text); if (doc.InsertContent([p]) === false) throw new Error('正文插入失败'); return }
  const note = doc.AddFootnote(), paragraph = note?.GetElement(0)
  if (!paragraph || paragraph.AddText(' ' + text) === false) throw new Error('脚注正文未能写入，请在编辑器核对并按需撤销')
}

export function insertCitationTable(native, rows) {
  if (native.Mo !== false || documentProtectionState(native)) throw new Error('当前文书不可写')
  const doc = native.GetDocument(), range = doc.GetRangeBySelect()
  let anchor = range?.GetAllParagraphs()?.at(-1)
  if (!anchor) throw new Error('请先选中正文或表格中的文字作为插入位置')
  for (let depth = 0; depth < 32; depth++) { const parent = anchor.GetParentTable(); if (!parent) break; anchor = parent; if (depth === 31) throw new Error('无法确定最外层表格') }
  const position = anchor.GetPosInParent()
  if (!Number.isInteger(position) || position < 0 || doc.GetElement(position)?.GetClassType() !== anchor.GetClassType()) throw new Error('仅支持正文和正文内表格')
  const lines = ['引证目录（静态，改页后请重新核对）', ...[...rows].sort((a, b) => String(a.title || a.sourceID).localeCompare(String(b.title || b.sourceID), 'zh-CN')).map(citationText)]
  lines.map((t) => { const p = native.CreateParagraph(); p.AddText(t); return p }).forEach((p, i) => { if (doc.AddElement(position + i + 1, p) === false) throw new Error('目录未完整插入，请核对并按需撤销') })
}

export function locateCitation(editor, query) {
  const native = editor.nativeApi(), settings = editor.searchSettings()
  if (!query?.trim()) throw new Error('请输入定位原文')
  settings.put_Text(query); settings.put_MatchCase(true)
  return new Promise((resolve, reject) => {
    const hits = [], pack = (items) => { for (const [id, parts] of items) if (parts) hits.push({ id, context: parts.join('') }) }
    const finish = (err) => {
      clearTimeout(timer); native.asc_unregisterCallback('asc_onGetTextAroundSearchPack', pack); native.asc_unregisterCallback('asc_onEndTextAroundSearch', end)
      if (err) reject(err); else if (!hits.length) reject(new Error('原文未命中')); else resolve(hits)
    }
    const end = () => finish(), timer = setTimeout(() => finish(new Error('定位超时，请重试')), 10000)
    native.asc_registerCallback('asc_onGetTextAroundSearchPack', pack); native.asc_registerCallback('asc_onEndTextAroundSearch', end)
    try { if (!native.asc_findText(settings, true)) return finish(new Error('原文未命中')); native.asc_StartTextAroundSearch() } catch (e) { finish(e) }
  })
}

export function CitationPanel({ editor, caseId, busy, changed }) {
  const [input, setInput] = useState(''), [rows, setRows] = useState([]), [notice, setNotice] = useState(''), [hits, setHits] = useState([]), [pending, setPending] = useState(false), [query, setQuery] = useState('')
  const run = async (fn) => { setPending(true); setNotice(''); try { await fn() } catch (e) { setNotice(e.message) } finally { setPending(false) } }
  const verify = async () => {
    const payload = JSON.parse(input)
    if (caseId && payload.caseId && caseId !== payload.caseId) throw new Error('引用案件不匹配')
    const res = await api('citations/verify', { caseId: caseId || payload.caseId, refs: payload.refs })
    if (!res.refs?.length) throw new Error('未找到引用')
    setRows(res.refs); return res.refs
  }
  const insert = (action, idx) => run(async () => {
    const target = editor.current, checked = await verify()
    if (!target || target !== editor.current) throw new Error('文书已更换，请重新核对')
    if (!window.confirm(action === 'table' ? '在选中段落或最外层表格之后插入静态目录？' : '确认在当前选区落引？逐字命中不代表法律结论已核。')) return
    await serializeTrackChanges(target.nativeApi, null, () => {
      if (target !== editor.current) throw new Error('编辑器已切换')
      if (action === 'table') insertCitationTable(target.nativeApi(), checked); else insertCitationFootnote(target.nativeApi(), checked[idx], action)
      changed(); setNotice('已写入编辑器，请核对并保存 DOCX')
    })
  })
  return h('details', null, h('summary', null, '引证核验与落引'),
    h('fieldset', { disabled: busy || pending },
      h('textarea', { value: input, placeholder: '粘贴聊天引用数据', onChange: (e) => { setInput(e.target.value); setRows([]) } }),
      h('button', { type: 'button', onClick: () => run(verify) }, '回读原件核验'),
      rows.map((r, i) => h('div', { key: i }, h('p', null, citationText(r)), r.reason && h('p', null, r.reason), [['footnote', '脚注'], ['comment', '批注'], ['body', '正文']].map(([a, l]) => h('button', { key: a, type: 'button', disabled: !r.verified, onClick: () => insert(a, i) }, l)), h('button', { type: 'button', onClick: () => { setQuery(r.quote || ''); setHits([]) } }, '选作定位文字'))),
      rows.length > 0 && h('button', { type: 'button', onClick: () => insert('table') }, '插入静态引证目录'),
      h('input', { placeholder: '在本版查找逐字原文', value: query, onChange: (e) => { setQuery(e.target.value); setHits([]) } }),
      h('button', { type: 'button', onClick: () => run(async () => { setHits([]); setHits(await locateCitation(editor.current, query)) }) }, '查找上下文'),
      hits.map((hit) => h('button', { type: 'button', key: hit.id, onClick: () => run(() => editor.current.nativeApi().asc_SelectSearchElement(hit.id)) }, hit.context)),
      h('p', { role: 'status' }, notice)))
}
