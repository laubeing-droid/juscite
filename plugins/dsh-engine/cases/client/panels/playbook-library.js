/* Extracted panel module: playbook-library.js (decomposed into <=60L sub-components). */
import { api, button, color, h, leadCell, primaryControl, useEffect, useState } from './shared-ui.js'

const FIT_GROUPS = {
  within_standard: ['达标（标准位）', { border: '1px solid #1a7f37', color: '#1a7f37' }],
  acceptable: ['可接受', { border: '1px solid #1a7f37', color: '#1a7f37' }],
  fallback_used: ['已用回退位', { border: '1px solid #b8860b', color: '#8a6d3b' }],
  not_addressed: ['未覆盖', { border: '1px solid ' + color.border, color: color.muted }],
}

function groupByVerdict(results) {
  const by = { within_standard: [], acceptable: [], fallback_used: [], not_addressed: [] }
  for (const row of results || []) (by[row.verdict] || by.not_addressed).push(row)
  return by
}

function PlaybookLibraryTab({ items, selected, setSelected, rungs, rungClause, setRungClause, rungForm, setRungForm, busy, run, open, clone, remove, saveBody, addRung }) {
  const clausesOf = () => { const seen = []; for (const r of rungs) if (!seen.includes(r.clause_key)) seen.push(r.clause_key); return seen }
  const rungsOfClause = (key) => rungs.filter((r) => r.clause_key === key)
  return h('div', null,
    items.length ? h('table', { 'aria-label': '立场规则库列表', style: { width: '100%', borderCollapse: 'collapse' } },
      h('thead', null, h('tr', null, ['名称', '类型 / 法域 / 侧别', 'rev', '来源'].map((l) => h('th', { key: l, style: leadCell }, l)))),
      h('tbody', null, items.map((row) => h('tr', { key: row.id, 'data-playbook-row': row.id },
        h('td', { style: leadCell }, row.name, row.builtin ? h('span', { 'data-builtin-badge': true, style: { border: '1px solid ' + color.border, borderRadius: 4, padding: '0 6px', fontSize: 12, marginLeft: 6 } }, '内置') : h('span', { style: { border: '1px solid ' + color.border, borderRadius: 4, padding: '0 6px', fontSize: 12, marginLeft: 6, color: color.muted } }, '导入副本'), row.bound_cases > 0 ? h('span', { className: 'nonlit-muted', style: { marginLeft: 6 } }, '在用 ' + row.bound_cases) : null),
        h('td', { style: leadCell }, `${row.contract_type} · ${row.jurisdiction} · ${row.side}`),
        h('td', { style: leadCell }, 'rev ' + row.revision),
        h('td', { style: leadCell }, h('span', { className: 'nonlit-actions' }, button('查看', () => run(() => open(row.id)), busy), row.builtin ? button('另存为副本', () => clone(row.id), busy) : h('span', { className: 'nonlit-actions' }, row.bound_cases === 0 ? button('删除', () => remove(row.id), busy) : null))))))) : h('p', { className: 'nonlit-muted' }, '库为空。'),
    selected ? h('div', { 'data-playbook-detail': true, style: { marginTop: 16, borderTop: `1px solid ${color.border}`, paddingTop: 12 } },
      h('div', { className: 'nonlit-actions' }, button('收起详情', () => { setSelected(null); setRungForm(null) }, busy), h('strong', null, `${selected.playbook.name}（rev ${selected.playbook.revision}${selected.playbook.builtin ? ' · 内置只读' : ' · 导入副本可改'}）`)),
      h('details', null, h('summary', null, '查看原件全文（body_md，逐字节入库不丢字）'), h('pre', { 'data-playbook-body': true, style: { whiteSpace: 'pre-wrap', font: 'inherit', maxHeight: 320, overflow: 'auto' } }, selected.playbook.body_md)),
      selected.playbook.builtin ? h('p', { className: 'nonlit-muted' }, '内置行只读：只可查看与另存为副本。') : h('div', { className: 'nonlit-actions' }, button('保存副本正文修改', saveBody, busy)),
      h('h3', null, '梯级条款（标准 → fallback1..N → 底线）'),
      clausesOf().map((key) => h('div', { key, 'data-rung-clause': key, style: { marginBottom: 12 } }, h('strong', null, key), h('ul', { style: { paddingLeft: 18 } }, rungsOfClause(key).map((r) => h('li', { key: r.id, 'data-rung-row': r.id }, `${r.level === 0 ? '标准' : r.level < 0 ? '底线' : 'fallback ' + r.level}${r.disabled ? '（已停用）' : ''}：${r.text.slice(0, 80)}${r.text.length > 80 ? '…' : ''}`, r.floor ? '（底线标志）' : '', r.when?.when ? '（when：' + r.when.when.slice(0, 60) + '）' : ''))),
        !selected.playbook.builtin && button('给 ' + key + ' 加梯级', () => { setRungClause(key); setRungForm({ level: String((Math.max(0, ...rungsOfClause(key).filter((r) => r.level >= 1).map((r) => r.level)) + 1) || 1), text: '', when: '', floor: false, rationale: '' }) }, busy))),
      rungForm && rungClause ? h('form', { 'data-rung-form': true, onSubmit: (e) => { e.preventDefault(); addRung() }, style: { border: `1px solid ${color.border}`, borderRadius: 8, padding: 12, marginBottom: 12 } },
        h('strong', null, '给条款 ' + rungClause + ' 加梯级'),
        h('div', { className: 'nonlit-fields', style: { marginTop: 8 } },
          h('label', null, 'level（0=标准、1..N=fallback、-1=底线）', h('input', { 'aria-label': '梯级 level', type: 'number', step: 1, value: rungForm.level, onChange: (e) => setRungForm({ ...rungForm, level: e.target.value }) })),
          h('label', null, 'when 条件（可空）', h('input', { 'aria-label': '梯级 when', value: rungForm.when, onChange: (e) => setRungForm({ ...rungForm, when: e.target.value }) })),
          h('label', null, 'rationale（可空）', h('input', { 'aria-label': '梯级 rationale', value: rungForm.rationale, onChange: (e) => setRungForm({ ...rungForm, rationale: e.target.value }) }))),
        h('label', null, '梯级文本（不超过 8000 字，超限前端先拦）', h('textarea', { 'aria-label': '梯级文本', rows: 5, value: rungForm.text, onChange: (e) => setRungForm({ ...rungForm, text: e.target.value }) })),
        h('label', { style: { display: 'flex', gap: 6, alignItems: 'center' } }, h('input', { type: 'checkbox', 'aria-label': '底线标志', checked: rungForm.floor, onChange: (e) => setRungForm({ ...rungForm, floor: e.target.checked }) }), '标记为底线'),
        h('div', { className: 'nonlit-actions', style: { marginTop: 8 } }, h('button', { type: 'submit', style: primaryControl, disabled: busy }, '追加梯级（CAS）'), button('取消加梯级', () => setRungForm(null), busy))) : null) : null)
}

function PlaybookExtractTab({ extractDoc, setExtractDoc, preview, extractForm, setExtractForm, runPreview, saveExtract, cancelPreview, busy }) {
  const editPos = (idx, patch) => setExtractForm((c) => ({ ...c, positions: c.positions.map((it, i) => (i === idx ? { ...it, ...patch } : it)) }))
  return h('div', { style: { marginTop: 12 } },
    !preview ? h('div', null, h('label', null, 'documentId（docs 文书库）', h('input', { 'aria-label': '提取 documentId', value: extractDoc.documentId, onChange: (e) => setExtractDoc({ ...extractDoc, documentId: e.target.value }) })), h('label', null, 'revision（冻结版本）', h('input', { 'aria-label': '提取 revision', type: 'number', min: 1, value: extractDoc.revision, onChange: (e) => setExtractDoc({ ...extractDoc, revision: e.target.value }) })), h('div', { className: 'nonlit-actions', style: { marginTop: 8 } }, button('提取预览（走一次模型回合，不落库）', runPreview, busy, { 'data-extract-preview': true, style: primaryControl }))) : null,
    preview ? h('div', { 'data-extract-preview-table': true },
      h('p', { className: 'nonlit-muted' }, `来源 ${preview.documentId} rev ${preview.revision}；候选 ${preview.extractedCount} 条（预览态，未落库）。`),
      h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
        h('thead', null, h('tr', null, ['clauseKey', '标题', '标准立场', '回退位（每行一条）', '底线', '逐字引用'].map((l) => h('th', { key: l, style: leadCell }, l)))),
        h('tbody', null, extractForm.positions.map((row, idx) => h('tr', { key: idx },
          h('td', { style: leadCell }, h('input', { 'aria-label': '候选 clauseKey', value: row.clauseKey, onChange: (e) => editPos(idx, { clauseKey: e.target.value }) })),
          h('td', { style: leadCell }, h('input', { 'aria-label': '候选标题', value: row.title || '', onChange: (e) => editPos(idx, { title: e.target.value }) })),
          h('td', { style: leadCell }, h('textarea', { 'aria-label': '候选标准立场', rows: 2, value: row.standard || '', onChange: (e) => editPos(idx, { standard: e.target.value }) })),
          h('td', { style: leadCell }, h('textarea', { 'aria-label': '候选回退位', rows: 2, value: row.fallbacksText || '', onChange: (e) => editPos(idx, { fallbacksText: e.target.value }) })),
          h('td', { style: leadCell }, h('input', { 'aria-label': '候选底线', value: row.floor || '', onChange: (e) => editPos(idx, { floor: e.target.value }) })),
          h('td', { style: leadCell }, h('code', { style: { fontSize: 12 } }, (row.sourceQuote || '').slice(0, 60)), button('删除该条', () => setExtractForm((c) => ({ ...c, positions: c.positions.filter((_, i) => i !== idx) })), busy)))))),
      h('div', { className: 'nonlit-fields', style: { marginTop: 10 } }, h('label', null, '命名（人工确认才落库）', h('input', { 'aria-label': '提取 playbook 命名', value: extractForm.name || '', onChange: (e) => setExtractForm({ ...extractForm, name: e.target.value }) })), h('label', null, '类型', h('input', { 'aria-label': '提取 playbook 类型', value: extractForm.contractType || '', onChange: (e) => setExtractForm({ ...extractForm, contractType: e.target.value }) })), h('label', null, '法域', h('input', { 'aria-label': '提取 playbook 法域', value: extractForm.jurisdiction || '', onChange: (e) => setExtractForm({ ...extractForm, jurisdiction: e.target.value }) })), h('label', null, '侧别', h('input', { 'aria-label': '提取 playbook 侧别', value: extractForm.side || '', onChange: (e) => setExtractForm({ ...extractForm, side: e.target.value }) }))),
      h('div', { className: 'nonlit-actions', style: { marginTop: 8 } }, button('命名保存（仅一条新库版本）', saveExtract, busy, { 'data-extract-save': true, style: primaryControl }), button('取消（无任何落库）', cancelPreview, busy, { 'data-extract-cancel': true }))) : null)
}

function PlaybookFitAndDebriefTab({ tab, items, fitPick, setFitPick, fitDoc, setFitDoc, fitResult, runFit, setNotice, debriefPick, setDebriefPick, debriefWindow, setDebriefWindow, debriefResult, deviations, proposals, editedChange, setEditedChange, runDebrief, scanProposals, decide, annotate, busy }) {
  if (tab === 'fit') {
    return h('div', { style: { marginTop: 12 } },
      h('div', { className: 'nonlit-fields' }, h('label', null, 'playbook', h('select', { 'aria-label': 'fit playbook', value: fitPick, onChange: (e) => setFitPick(e.target.value) }, h('option', { value: '' }, '选择立场规则'), items.map((r) => h('option', { key: r.id, value: r.id }, `${r.name}（${r.jurisdiction} · ${r.side}）`)))), h('label', null, 'documentId', h('input', { 'aria-label': 'fit documentId', value: fitDoc.documentId, onChange: (e) => setFitDoc({ ...fitDoc, documentId: e.target.value }) })), h('label', null, 'revision', h('input', { 'aria-label': 'fit revision', type: 'number', min: 1, value: fitDoc.revision, onChange: (e) => setFitDoc({ ...fitDoc, revision: e.target.value }) }))),
      h('div', { className: 'nonlit-actions', style: { marginTop: 8 } }, button('跑 fit 判定（四态+逐字引用）', runFit, busy, { 'data-fit-run': true, style: primaryControl, disabled: !fitPick })),
      fitResult ? h('div', { 'data-fit-report': true, style: { marginTop: 12 } },
        h('p', { 'data-fit-jurisdiction-hint': true, className: 'nonlit-muted' }, `法域/侧别提示：${fitResult.playbook?.jurisdiction || ''} · ${fitResult.playbook?.side || ''}；与合同实际法域/侧别不符时（例如中国法样本套 ${fitResult.playbook?.jurisdiction || ''} 表）本表只作立场参考，不自动插入 Delaware/EW 或 GBP 数值，也不自动接受底线。`),
        Object.entries(groupByVerdict(fitResult.results)).map(([v, rows]) => (rows.length ? h('div', { key: v, 'data-fit-group': v }, h('h3', null, `${(FIT_GROUPS[v] || [v, {}])[0]}（${rows.length}）`), h('ul', { style: { paddingLeft: 18 } }, rows.map((row) => h('li', { key: row.clauseKey, 'data-fit-row': row.clauseKey }, h('span', { 'data-fit-verdict': row.verdict, style: { border: '1px solid ' + color.border, borderRadius: 4, padding: '0 6px', fontSize: 12, ...(FIT_GROUPS[v] || [v, {}])[1] } }, row.clauseKey), row.quote ? h('span', { style: { marginLeft: 8 } }, `「${row.quote.slice(0, 60)}${row.quote.length > 60 ? '…' : ''}」`) : null, row.unanchored ? h('span', { 'data-fit-unanchored': true, style: { marginLeft: 8, color: color.muted, border: '1px solid ' + color.border, borderRadius: 4, padding: '0 6px', fontSize: 12 } }, '引用未定位（灰标）') : null, row.start !== undefined ? button('在原文定位', () => setNotice(`在原文定位待接（docs 侧原件 quote 定位未接）；引用已锚定于字符 ${row.start}–${row.end}`), busy, { style: { marginLeft: 8, padding: '2px 8px' } }) : null, row.note ? h('span', { className: 'nonlit-muted', style: { marginLeft: 8 } }, row.note) : null)))) : null))) : null)
  }
  return h('div', { style: { marginTop: 12 } },
    h('div', { className: 'nonlit-fields' }, h('label', null, 'playbook', h('select', { 'aria-label': '复盘 playbook', value: debriefPick, onChange: (e) => setDebriefPick(e.target.value) }, h('option', { value: '' }, '选择立场规则'), items.map((r) => h('option', { key: r.id, value: r.id }, r.name)))), h('label', null, '窗口起', h('input', { 'aria-label': '复盘窗口起', type: 'date', value: debriefWindow.windowFrom, onChange: (e) => setDebriefWindow({ ...debriefWindow, windowFrom: e.target.value }) })), h('label', null, '窗口止', h('input', { 'aria-label': '复盘窗口止', type: 'date', value: debriefWindow.windowTo, onChange: (e) => setDebriefWindow({ ...debriefWindow, windowTo: e.target.value }) }))),
    h('div', { className: 'nonlit-actions', style: { marginTop: 8 } }, button('跑签后复盘（人工启动批处理）', runDebrief, busy, { 'data-debrief-run': true, style: primaryControl, disabled: !debriefPick }), button('检查提案', scanProposals, busy, { 'data-proposals-scan': true, disabled: !debriefPick })),
    debriefResult ? h('div', { 'data-debrief-result': true, style: { marginTop: 10 } },
      h('p', { className: 'nonlit-muted' }, `run ${debriefResult.run.id.slice(0, 18)}… · 分母 ${debriefResult.run.denominator.denominator} 份 · 已签 ${debriefResult.run.denominator.signed.length} · 待核 ${debriefResult.run.denominator.pendingExecution.map((r) => r.name).join('、') || '无'}（文件名 executed 仅提示待核，不算已签）`),
      deviations.length ? h('table', { 'aria-label': '偏差表', style: { width: '100%', borderCollapse: 'collapse' } }, h('thead', null, h('tr', null, ['条款', '方向', '签署日', 'quote', 'basis', 'one-off'].map((l) => h('th', { key: l, style: leadCell }, l)))), h('tbody', null, deviations.map((row) => h('tr', { key: row.id, 'data-deviation-row': row.id }, h('td', { style: leadCell }, row.clause_key), h('td', { style: leadCell }, row.direction === 'against_us' ? '不利于我方' : '有利于我方'), h('td', { style: leadCell }, row.signed_on), h('td', { style: leadCell }, '（原文锚定 #' + String(row.id).slice(-6) + '）'), h('td', { style: leadCell }, h('input', { 'aria-label': '偏差 basis', defaultValue: row.basis, onBlur: (e) => { if (e.target.value.trim() !== row.basis) annotate(row.id, { basis: e.target.value }) } })), h('td', { style: leadCell }, h('input', { type: 'checkbox', 'aria-label': '偏差 one-off', checked: !!row.one_off, onChange: (e) => annotate(row.id, { oneOff: e.target.checked }) })))))) : h('p', { className: 'nonlit-muted' }, '该窗口内已签合同无偏差（或候选不可读）。'),
      proposals.length ? h('div', { 'data-proposals-list': true, style: { marginTop: 12 } }, h('h3', null, '待审提案'), proposals.map((row) => h('div', { key: row.id, 'data-proposal-row': row.id, style: { border: `1px solid ${color.border}`, borderRadius: 8, padding: 10, marginBottom: 8 } },
        h('strong', null, `${row.proposal.recommendation === 'revise' ? '修订（revise）' : row.proposal.recommendation === 'clarify' ? '澄清（clarify）' : '提请讨论（flag）'} · ${row.clause_key}`),
        h('p', { className: 'nonlit-muted' }, row.proposal.rationale),
        h('details', null, h('summary', null, '追到样本（' + row.supporting.length + '）'), h('ul', { style: { paddingLeft: 18 } }, row.supporting.map((id) => h('li', { key: id }, id)))),
        row.status === 'pending' ? h('div', null, h('label', null, '接受前编辑文本（editedChange.text，必填）', h('textarea', { 'aria-label': '提案编辑文本', rows: 2, value: editedChange[row.id]?.text || '', onChange: (e) => setEditedChange({ ...editedChange, [row.id]: { ...(editedChange[row.id] || {}), clauseKey: row.clause_key, text: e.target.value } }) })), h('div', { className: 'nonlit-actions' }, button('Accept（同 CAS 写新版本）', () => decide(row.id, 'accept'), busy, { 'data-proposal-accept': row.id, style: primaryControl }), button('Reject', () => decide(row.id, 'reject'), busy, { 'data-proposal-reject': row.id }), button('Defer', () => decide(row.id, 'defer'), busy)))
          : h('p', { className: 'nonlit-muted' }, ({ accepted: `已接受（rev ${row.source_revision} 起）`, rejected: '已拒绝：策略未改；仅拒绝日之后的新样本再达标才重提', deferred: '已搁置：策略未改' })[row.status])))) : h('p', { className: 'nonlit-muted', style: { marginTop: 8 } }, '当前无提案（同条款 5 条同向偏差/滚动 12 个月才自动出提案；拒绝后仅新样本再达标才重提）。')) : null)
}

export function PlaybookLibraryPanel() {
  const [items, setItems] = useState([]), [selected, setSelected] = useState(null), [rungs, setRungs] = useState([])
  const [tab, setTab] = useState('library'), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [fitPick, setFitPick] = useState(''), [fitDoc, setFitDoc] = useState({ documentId: '', revision: '' }), [fitResult, setFitResult] = useState(null)
  const [extractDoc, setExtractDoc] = useState({ documentId: '', revision: '' }), [preview, setPreview] = useState(null), [extractForm, setExtractForm] = useState(null)
  const [rungClause, setRungClause] = useState(''), [rungForm, setRungForm] = useState(null)
  const [debriefPick, setDebriefPick] = useState(''), [debriefWindow, setDebriefWindow] = useState({ windowFrom: '', windowTo: '' }), [debriefResult, setDebriefResult] = useState(null), [deviations, setDeviations] = useState([]), [proposals, setProposals] = useState([]), [editedChange, setEditedChange] = useState({})
  const run = async (fn) => { setBusy(true); setError(''); setNotice(''); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }
  const list = async () => setItems((await api('/playbooks/list')).playbooks || [])
  useEffect(() => { run(list) }, [])
  const open = async (id) => { const v = await api('/playbooks/item?id=' + encodeURIComponent(id)); setSelected(v); setRungs(v.rungs || []) }
  const runFit = () => run(async () => { const pb = items.find((r) => r.id === fitPick), detail = await api('/playbooks/item?id=' + encodeURIComponent(fitPick)); setFitResult({ ...await api('/playbooks/fit', { reviewId: '', playbookId: fitPick, expectedRevision: detail.playbook.revision, documentId: fitDoc.documentId.trim(), documentRevision: Number(fitDoc.revision) }), playbook: pb }) })
  const runPreview = () => run(async () => { const r = await api('/playbooks/extract/preview', { documentId: extractDoc.documentId.trim(), revision: Number(extractDoc.revision) }); setPreview(r); setExtractForm(r.positions.map((row) => ({ ...row, fallbacksText: (row.fallbacks || []).join('\n') }))); setNotice(r.extractedCount === 0 ? '本次提取 0 条候选：无正式记录（预览即丢弃）。' : `预览 ${r.extractedCount} 条候选；未落库，逐条编辑并命名后才保存。`) })
  const cancelPreview = () => { setPreview(null); setExtractForm(null); setNotice('已取消提取：无任何落库。') }
  const saveExtract = () => run(async () => { const saved = await api('/playbooks/extract/save', { name: extractForm.name, contractType: extractForm.contractType, jurisdiction: extractForm.jurisdiction, side: extractForm.side, sourceDocumentId: preview.documentId, sourceRevision: preview.revision, positions: extractForm.positions.map((r) => ({ clauseKey: r.clauseKey, title: r.title, standard: r.standard, fallbacks: (r.fallbacksText || '').split(/\r?\n/).map((v) => v.trim()).filter(Boolean), floor: r.floor })) }); setPreview(null); setExtractForm(null); await list(); setNotice(`已保存提取的 playbook：${saved.playbook.name}（rev 1，仅此一条新库记录）`) })
  const addRung = () => run(async () => { if (!rungForm.text.trim()) throw Error('梯级文本不可为空'); if (rungForm.text.length > 8000) throw Error(`单条梯级文本不超过 8000 字（当前 ${rungForm.text.length} 字），前端已拦截`); try { await api('/playbooks/rung/add', { playbookId: selected.playbook.id, expectedRevision: selected.playbook.revision, clauseKey: rungClause, level: Number(rungForm.level), text: rungForm.text, when: rungForm.when.trim() ? { when: rungForm.when.trim() } : {}, floor: rungForm.floor, rationale: rungForm.rationale }); await open(selected.playbook.id); setRungForm(null); setNotice('梯级已追加：只更新所选条款，其余条款与旧版本不变') } catch (e) { if (e.message?.includes('409')) setNotice('版本冲突（409）：另一窗口已修改，请刷新后重试'); throw e } })
  const saveBody = () => run(async () => { const r = await api('/playbooks/save', { id: selected.playbook.id, name: selected.playbook.name, bodyMd: selected.playbook.body_md, expectedRevision: selected.playbook.revision }); setSelected(r); await open(selected.playbook.id); setNotice(`副本正文已保存（rev ${r.playbook.revision}）`) })
  const clone = (id) => run(async () => { const r = await api('/playbooks/save', { sourcePlaybookId: id }); await list(); setNotice(`已另存导入副本：${r.playbook.name}（可编辑；内置原件保持只读）`) })
  const remove = (id) => run(async () => { await api('/playbooks/delete', { id }); await list(); if (selected?.playbook?.id === id) { setSelected(null); setRungs([]) } setNotice('已删除导入副本') })
  const loadProposals = async (pbId) => setProposals((await api('/playbooks/proposals?playbookId=' + encodeURIComponent(pbId))).proposals || [])
  const runDebrief = () => run(async () => { const r = await api('/playbooks/debrief/run', { playbookId: debriefPick, windowFrom: debriefWindow.windowFrom, windowTo: debriefWindow.windowTo }); setDebriefResult(r); setDeviations((await api('/playbooks/deviations?playbookId=' + encodeURIComponent(debriefPick))).deviations || []); setNotice(r.reused ? '同版本窗口已跑过复盘：复用既有 run，不复制记录。' : `复盘完成：分母 ${r.run.denominator.denominator} 份（待核 ${r.run.denominator.pendingExecution.length} 份不算已签）；偏差 ${r.deviations.length} 条`) })
  const scanProposals = () => run(async () => { await api('/playbooks/proposals/scan', { playbookId: debriefPick }); await loadProposals(debriefPick); setNotice('已按同条款同向阈值（5 条/滚动 12 个月，排除 one-off）确定性扫描') })
  const decide = (id, decision) => run(async () => { const payload = { id, decision, decidedBy: '律师' }; if (decision === 'accept') { const ch = editedChange[id]; if (!ch?.text?.trim()) throw Error('接受提案须编辑可落库文本（editedChange.text）'); payload.editedChange = ch } const r = await api('/playbooks/proposals/decide', payload); await loadProposals(debriefPick); await open(debriefPick); setNotice(decision === 'accept' ? `提案已接受：同 CAS 写入新版本（rev ${r.playbookRevision}）` : r.proposal.status === 'rejected' ? '已拒绝：策略未改；仅新样本再达标才会重提' : '已搁置：策略未改') })
  const annotate = (id, patch) => run(async () => { await api('/playbooks/deviation/annotate', { id, ...patch }); setDeviations((await api('/playbooks/deviations?playbookId=' + encodeURIComponent(debriefPick))).deviations || []); setNotice('偏差批注已保存') })
  const tabBtn = (k, l) => button(l, () => setTab(k), busy, { 'data-playbooks-subtab': k, style: tab === k ? { fontWeight: 700 } : {} })
  return h('section', { 'data-playbook-library': true, style: { borderTop: '1px solid var(--ds-border)', paddingTop: 16 } },
    h('div', { className: 'nonlit-actions' }, tabBtn('library', '库列表'), tabBtn('extract', '从当前文档提取'), tabBtn('fit', 'fit 报告'), tabBtn('debrief', '偏差与提案')),
    h('p', { className: 'nonlit-muted' }, '五套内置立场规则原件只读（upstream-docs GPL-3.0 逐字节入库）；外国法/市场数值只作规则立场，不做中国强制法改写，也不自动插入 Delaware/EW 或 GBP 数值。'),
    error && h('p', { role: 'alert', style: { color: color.danger } }, error), notice && h('p', { role: 'status' }, notice),
    tab === 'library' ? h(PlaybookLibraryTab, { items, selected, setSelected, rungs, rungClause, setRungClause, rungForm, setRungForm, busy, run, open, clone, remove, saveBody, addRung })
      : tab === 'extract' ? h(PlaybookExtractTab, { extractDoc, setExtractDoc, preview, extractForm, setExtractForm, runPreview, saveExtract, cancelPreview, busy })
        : h(PlaybookFitAndDebriefTab, { tab, items, fitPick, setFitPick, fitDoc, setFitDoc, fitResult, runFit, setNotice, debriefPick, setDebriefPick, debriefWindow, setDebriefWindow, debriefResult, deviations, proposals, editedChange, setEditedChange, runDebrief, scanProposals, decide, annotate, busy }))
}
