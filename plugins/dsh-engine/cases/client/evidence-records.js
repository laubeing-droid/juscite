import React from 'react'
import { EvidenceSegments } from './evidence-segments.js'
import { EvidenceExam } from './evidence-exam.js'
import { GapPanel } from './evidence-gaps.js'
import { IntegrityPanel } from './evidence-integrity.js'
import { downloadBase64, moveItem, pluginRequest, toggleItem } from './helpers/client-io.js'
import { BOX, ROW, uiBtn, uiOpt, uiOpts } from './helpers/client-ui.js'

const { createElement: h, useState, useRef, useEffect } = React
const statuses = { pending: '待筛选', adopted: '已采纳', alternative: '备选', excluded: '已排除' }
const parties = { ours: '我方', opposing: '对方' }
const kinds = { draft: '草稿', submitted: '已提交', initial: '首次举证', supplementary: '补充举证' }
const headings = { name: '名称', summary: '摘要', party: '提供方', content: '证据内容', purpose: '证明目的', sourceId: '来源编号', pageStart: '起始页', pageEnd: '结束页', quote: '原文', evidenceType: '类型', originalLocation: '原件位置' }
const btn = (text, onClick, disabled = false) => uiBtn(h, text, onClick, disabled)
const opt = (value, label) => uiOpt(h, value, label)
const options = map => uiOpts(h, map)
const row = (...children) => h('div', { style: ROW }, ...children)

function Directory({ state, run, selected, act }) {
  const { batches, items } = state
  const [active, select] = useState(''), [target, to] = useState(''), [reason, setReason] = useState('')
  const [title, setTitle] = useState(''), [purpose, setPurpose] = useState('')
  const batch = batches.find(r => r.id === active) || batches[0], drag = useRef(null)
  const directory = (op, data) => act(async () => {
    const result = await run(op, { batchId: batch?.id, expectedRevision: batch?.revision, ...data })
    if (result.batch) select(result.batch.id)
    return result
  })
  const text = (label, value, set) => h('input', { 'aria-label': label, placeholder: label, value, onChange: e => set(e.target.value) })
  const other = batches.find(b => b.id === target && b.id !== batch?.id)
  const save = edits => directory('batches', { id: batch.id, action: 'save', ...edits })
  const ordered = (rows, i, update) => row(btn('上移', () => update(moveItem(rows, i, i - 1)), i === 0), btn('下移', () => update(moveItem(rows, i, i + 1)), i === rows.length - 1))
  const chooseGroup = (entry, id) => directory('groups', { action: 'assign', id: id || null, evidenceId: entry.evidenceId })
  return h('section', { style: BOX, 'aria-label': '举证目录' },
    h('h3', null, '目录与分组'),
    row(text('批次名或组名', title, setTitle), btn('新建批次', () => directory('batches', { action: 'create', title, entries: selected.map(evidenceId => ({ evidenceId })) }), !title.trim())),
    batch && h(React.Fragment, null,
      row(h('select', { 'aria-label': '批次', value: batch.id, onChange: e => select(e.target.value) }, batches.map(b => opt(b.id, b.sequence + ' · ' + b.title))),
        h('select', { 'aria-label': '批次状态', value: batch.status, onChange: e => save({ status: e.target.value }) }, options(kinds)),
        ordered(batches, batches.indexOf(batch), order => directory('batches', { action: 'reorder', order: order.map(({ id, revision }) => ({ id, revision })) })),
        btn('将勾选证据加入本批', () => save({ entries: [...batch.entries, ...selected.filter(id => !batch.entries.some(e => e.evidenceId === id)).map(evidenceId => ({ evidenceId }))] }), !selected.length)),
      h('details', null, h('summary', null, '目录显示列'), row(...Object.entries(headings).map(([key, label]) => h('label', { key },
        h('input', { type: 'checkbox', checked: batch.visibleColumns.includes(key), onChange: e => save({ visibleColumns: e.target.checked ? [...batch.visibleColumns, key] : batch.visibleColumns.filter(c => c !== key) }) }), label)))),
      row(text('本组证明目的', purpose, setPurpose), btn('新建分组', () => directory('groups', { action: 'create', title, proofPurpose: purpose }), !title.trim())),
      h('p', null, '同一条证据在每批只属于一个分组。更换分组会移动该条，删除分组会保留证据。'),
      batch.groups.map((g, i) => h('div', { key: g.id, style: ROW }, g.sort + '. ' + g.title + ' · ' + g.proofPurpose,
        ordered(batch.groups, i, next => directory('groups', { action: 'reorder', ids: next.map(r => r.id) })),
        btn('修改组名与目的', () => directory('groups', { action: 'update', id: g.id, title, proofPurpose: purpose }), !title.trim()),
        btn('删除分组', () => directory('groups', { action: 'delete', id: g.id })))),
      row(text('排除理由', reason, setReason),
        h('select', { 'aria-label': '迁入批次', value: other?.id || '', onChange: e => to(e.target.value) }, opt('', '选择迁入批次'), batches.filter(b => b.id !== batch.id).map(b => opt(b.id, b.title))),
        btn('迁移勾选项', () => directory('move', { targetId: other.id, targetRevision: other.revision, evidenceIds: selected }), !other || !selected.length)),
      batch.entries.map((entry, i) => {
        const item = items.find(r => r.id === entry.evidenceId)
        const reorder = from => { if (from != null && from !== i && batch.entries[from]?.groupId === entry.groupId) save({ entries: moveItem(batch.entries, from, i) }) }
        return h('div', { key: entry.evidenceId, style: BOX, draggable: true, onDragStart: () => { drag.current = i }, onDragEnd: () => { drag.current = null }, onDragOver: e => e.preventDefault(), onDrop: e => { e.preventDefault(); reorder(drag.current) } },
          row(h('strong', null, (entry.excluded ? '已排除 · ' + entry.reason : entry.sort) + '　' + item.name),
            h('select', { 'aria-label': '分组 ' + item.name, value: entry.groupId || '', onChange: e => chooseGroup(entry, e.target.value) }, opt('', '未分组'), batch.groups.map(g => opt(g.id, g.title))),
            btn('前移', () => reorder(i - 1), i === 0 || entry.groupId !== batch.entries[i - 1]?.groupId),
            btn('后移', () => reorder(i + 1), i === batch.entries.length - 1 || entry.groupId !== batch.entries[i + 1]?.groupId),
            btn(entry.excluded ? '恢复' : '排除', () => save({ entries: batch.entries.map(e => e === entry ? { ...e, excluded: !entry.excluded, reason: entry.excluded ? entry.reason : reason } : e) }), !entry.excluded && !reason.trim())),
          batch.visibleColumns.filter(c => c !== 'name' && item[c]).map(c => h('span', { key: c, style: { marginRight: 10 } }, headings[c] + '　' + (c === 'party' ? parties[item[c]] : item[c]))))
      })))
}

function Hearing({ rows, locate, leave, api, caseId, act }) {
  const [query, search] = useState(''), [party, side] = useState(''), [type, kind] = useState(''), [number, jump] = useState('')
  const visible = rows.filter(r => (!number || r.number === Number(number)) && (!type || type === r.item.evidenceType) && (!party || party === r.item.party) &&
    [r.item.name, r.ocr, r.item.content, r.item.purpose].some(t => t.includes(query)))
  return h('section', { 'aria-label': '开庭模式', style: { ...BOX, position: 'fixed', inset: 4, zIndex: 1000, background: 'var(--ds-background,white)', overflow: 'auto', margin: 0 } },
    row(h('h2', null, '开庭模式'), h('span', null, '证据只读，退出后可编辑'), btn('退出开庭模式', leave)),
    row(h('input', { placeholder: '编号跳转', type: 'number', min: 1, value: number, onChange: e => jump(e.target.value) }),
      h('input', { placeholder: '名称、内容或 OCR', value: query, onChange: e => search(e.target.value) }),
      h('select', { 'aria-label': '提供方向', value: party, onChange: e => side(e.target.value) }, opt('', '全部方向'), options(parties)),
      h('select', { 'aria-label': '证据类型', value: type, onChange: e => kind(e.target.value) }, opt('', '全部类型'), [...new Set(rows.map(r => r.item.evidenceType).filter(Boolean))].map(t => opt(t, t)))),
    !visible.length && h('p', null, '当前范围没有可展示的证据。请先在目录中加入证据，或调整筛选。'),
    visible.map(({ number, item, batch, location, ocr, opinions, facts }) => h('article', { key: number, style: BOX },
      row(h('strong', null, number + '　' + item.name + ' · ' + batch), parties[item.party], btn('查看原件', () => locate({ evidenceId: item.id, evidenceRevision: item.revision }))),
      h('p', null, '原材料　' + item.fid + ' · ' + (item.originalLocation || location)),
      h('pre', { style: { whiteSpace: 'pre-wrap' } }, ocr || '未登记 OCR'),
      h('p', null, '律师摘述　' + item.content), h('p', null, '待证事实　' + facts.map(f => f.title).join('、')),
      h('h4', null, '质证意见与三性'),
      (opinions.length ? opinions : [{}]).map((r, i) => h('p', { key: r.id || i }, '真实性 ' + (r.authenticity || '未核') + '　合法性 ' + (r.legality || '未核') + '　关联性 ' + (r.relevance || '未核') + '　' + (r.opinionText || '未记录'))),
      h('form', { onSubmit: e => { e.preventDefault(); const field = e.currentTarget.elements.body; act(async () => { const note = await api('/notes/add', { caseId, body: field.value }); await api('/notes/materials', { caseId, noteId: note.id, materialId: item.fid }); field.value = '' }) } },
        h('textarea', { name: 'body', required: true, placeholder: '本案庭审笔记' }), h('button', { type: 'submit' }, '保存并关联原件')))))
}

function OriginalPreview({ preview, setPreview, hearing, review, reviewPage, state, caseId, api, alert, locate, refresh, run, act, edit, notice }) {
  return h('section', { style: BOX, 'aria-label': '证据原件' },
    row(h('h3', null, preview.original.filename + ' · 第 ' + preview.page + ' 页'), btn('返回证据', () => act(async () => { setPreview(null); reviewPage(false); await refresh() })),
      btn('下载原件', () => downloadBase64(preview.original.base64, preview.original.filename, preview.original.contentType))), alert,
    !hearing && preview.revision === preview.item.revision && btn(review ? '返回全文' : '逐页核对与标注', () => reviewPage(!review)),
    review && !hearing && preview.revision === preview.item.revision && h(IntegrityPanel, { key: preview.item.sourceId + ':' + preview.page, caseId, evidenceId: preview.item.sourceId, page: preview.page, api, image: preview.image, facts: state.facts,
      onPage: n => act(() => locate({ evidenceId: preview.item.id, page: n })), onChange: async () => { await refresh(); await locate({ evidenceId: preview.item.id, page: preview.page }) } }),
    !review && preview.image && h('img', { alt: '原件第 ' + preview.page + ' 页', style: { maxWidth: '100%' }, src: 'data:image/png;base64,' + preview.image }),
    preview.image && row(...[-1, 1].map(d => btn(d < 0 ? '上一页' : '下一页', () => act(() => locate({ evidenceId: preview.item.id, evidenceRevision: preview.revision, page: preview.page + d })), preview.page + d < 1))),
    !review && h('label', null, '材料识别全文', h('textarea', { value: preview.ocr, readOnly: !!hearing || preview.revision !== preview.item.revision, style: { width: '100%' }, rows: 6, onChange: e => setPreview({ ...preview, ocr: e.target.value }) })),
    !review && !hearing && preview.revision === preview.item.revision && btn('保存纠错并返回待复核', () => act(async () => {
      await run('items', { action: 'correct', id: preview.item.id, expectedRevision: preview.item.revision, text: preview.ocr, ocrRevision: preview.ocrRevision })
      setPreview(null); edit(null); notice('已纠错，关联证据待复核')
    }), !preview.ocr.trim()))
}

function RegistryTab({ state, picked, pick, selected, select, status, setStatus, reason, setReason, draft, edit, versions, rev, choose, show, submit, exportCopy, locate, run, act, notice, navigate, caseId }) {
  return h(React.Fragment, null,
    h('details', { style: BOX }, h('summary', null, '从文件生成证据'),
      state.files.map(file => h('div', { style: ROW, key: file.fid },
        h('label', null, h('input', { type: 'checkbox', checked: picked.includes(file.fid), onChange: () => pick(ids => toggleItem(ids, file.fid)) }), file.name, file.hasText ? '' : ' · 未解析'),
        btn('手工登记', () => act(async () => show((await run('items', { action: 'create', fid: file.fid })).item))))),
      btn('生成候选', () => act(async () => {
        const result = await run('suggest', { fileIds: picked })
        notice('新建 ' + result.created.length + '，跳过 ' + result.skipped.length + '。' + result.skipped.map(r => state.files.find(f => f.fid === r.fid)?.name + '（' + (r.reason === 'unparsed' ? '未解析' : '已登记') + '）').join('、'))
      }), !picked.length)),
    row(h('select', { 'aria-label': '证据状态', value: status, onChange: e => setStatus(e.target.value) }, options(statuses)),
      h('input', { placeholder: '状态原因', value: reason, onChange: e => setReason(e.target.value) }),
      btn('批量更新状态', () => act(async () => {
        const items = state.items.filter(r => selected.includes(r.id)).map(({ id, revision }) => ({ id, expectedRevision: revision }))
        await run('batch-status', { items, status, reason }); edit(null); notice('已更新 ' + items.length + ' 条证据')
      }), !selected.length)),
    state.items.map(item => h('article', { style: BOX, key: item.id },
      row(h('label', null, h('input', { type: 'checkbox', checked: selected.includes(item.id), onChange: () => select(ids => toggleItem(ids, item.id)) }), item.name),
        statuses[item.selectionStatus], item.statusReason, '版本 ' + item.revision, item.approvalStatus === 'approved' ? '已审核' : '待复核',
        btn('编辑证据', () => show(item)), btn('打开原页', () => act(() => locate({ evidenceId: item.id }))),
        btn('关联待办', () => navigate('butler-deadlines', { caseId, sourceId: item.id, view: 'case-schedule' }))),
      h('p', null, '内容　' + (item.content || '未摘录') + '　证明目的　' + (item.purpose || '待填写')),
      draft?.id === item.id && h('div', null,
        row(...Object.entries(headings).map(([k, label]) => h('label', { key: k }, label + ' ',
          k === 'party' || k === 'sourceId' ? h('select', { value: draft[k], onChange: e => edit({ ...draft, [k]: e.target.value }) }, k === 'party' ? options(parties) : state.files.map(r => opt(r.fid, r.name)))
            : h(['summary', 'content', 'purpose', 'quote'].includes(k) ? 'textarea' : 'input', { value: draft[k] ?? '', onChange: e => edit({ ...draft, [k]: k.startsWith('page') ? Number(e.target.value) : e.target.value }) })))),
        row(h('label', null, h('input', { type: 'checkbox', checked: draft.isOriginal, onChange: e => edit({ ...draft, isOriginal: e.target.checked }) }), '持有原件'),
          btn('保存证据', () => act(submit)), btn('确认审核当前版本', () => act(async () => { await run('items', { action: 'update', id: item.id, expectedRevision: draft.revision, approvalStatus: 'approved' }); edit(null) }), item.sourceChanged || draft !== item),
          btn('取消编辑', () => edit(null))),
        row(h('select', { 'aria-label': '选定证据版本', value: rev, onChange: e => choose(Number(e.target.value)) }, versions.map(v => opt(v, '版本 ' + v))),
          btn('导出所选版本至文书', () => act(exportCopy)),
          btn('移除登记', () => act(async () => { await run('items', { action: 'delete', id: item.id, expectedRevision: draft.revision }); edit(null) })))))))
}

export function EvidenceWorkbenchPanel({ caseId, api, navigate }) {
  const [state, setState] = useState(null), [selected, select] = useState([]), [message, notice] = useState('')
  const [status, setStatus] = useState('pending'), [reason, setReason] = useState(''), [view, setView] = useState('登记')
  const [picked, pick] = useState([]), [hearing, setHearing] = useState(null), [preview, setPreview] = useState(null)
  const [draft, edit] = useState(null), [versions, history] = useState([]), [rev, choose] = useState(0), [review, reviewPage] = useState(false)
  const seq = useRef(0), send = (op, body) => api('/evidence-workbench/' + op, { ...body, caseId })
  async function refresh() {
    const number = ++seq.current, result = await send('items', { action: 'list' })
    if (number === seq.current) { setState(result); select(ids => ids.filter(id => result.items.some(r => r.id === id))) }
  }
  const act = async operation => { notice(''); try { return await operation() } catch (e) { notice(e.message || '操作没有完成') } }
  const run = async (op, body) => { const response = await send(op, body); await refresh(); return response }
  useEffect(() => { void act(refresh); return () => { seq.current++ } }, [caseId])
  const locate = async ({ evidenceId, evidenceRevision, page }) => {
    const item = state.items.find(r => r.id === evidenceId)
    if (!item) throw new Error('本案证据记录不可用')
    const revision = evidenceRevision ?? item.revision
    setPreview({ ...(await send('items', { action: 'original', id: item.id, revision, page, preview: true })), item, revision })
  }
  const show = item => act(async () => { history((await send('items', { action: 'history', id: item.id })).versions); choose(item.revision); edit(item) })
  const submit = async () => {
    const result = await run('items', { action: 'update', ...Object.fromEntries(Object.keys(headings).map(k => [k, draft[k]])), id: draft.id, expectedRevision: draft.revision, isOriginal: draft.isOriginal })
    await show(result.item); notice('已保存，变更内容待复核')
  }
  const exportCopy = async () => {
    const { snapshot } = await send('items', { action: 'export', id: draft.id, revision: rev })
    const content = ['证据编号　' + snapshot.id, '材料 FID　' + snapshot.fid, '登记版本　' + rev, ...Object.entries(headings).map(([k, t]) => t + '　' + (k === 'party' ? parties[snapshot[k]] : snapshot[k]))].join('\n')
    const value = await pluginRequest('docs/documents/create', { caseId, title: snapshot.name + ' · 证据版本 ' + rev, kind: 'evidence', source_of: snapshot.id, content }, { fallback: '导出未完成' })
    if (!value.document) throw new Error(value.error || '导出未完成')
    notice('已导出证据版本 ' + rev + '，文书 ' + value.document.id + ' · 版本 ' + value.document.revision)
  }
  const alert = message && h('p', { role: 'status', style: { fontWeight: 500 } }, message), props = { state, run, caseId, locate }
  if (!state) return row(alert, btn('载入证据工作台', () => act(refresh)))
  if (preview) return h(OriginalPreview, { preview, setPreview, hearing, review, reviewPage, state, caseId, api, alert, locate, refresh, run, act, edit, notice })
  if (hearing) return h(React.Fragment, null, h(Hearing, { rows: hearing, api, caseId, act, locate: r => act(() => locate(r)), leave: () => { setHearing(null); void act(refresh) } }),
    message && h('p', { role: 'alert', style: { position: 'fixed', bottom: 18, zIndex: 1002, background: 'var(--ds-panel)' } }, message))
  return h('section', { 'aria-label': '证据工作台', style: BOX },
    row(h('h2', null, '证据工作台'), btn('刷新证据', () => act(refresh)), btn('开庭模式', () => act(async () => setHearing((await send('hearing', {})).rows)))),
    row(...['登记', '目录', '片段', '事实与质证', '缺口分析'].map(label => btn(label, () => setView(label), view === label))), alert,
    view === '目录' && h(Directory, { state, run, selected, act }),
    view === '片段' && h(EvidenceSegments, props),
    view === '事实与质证' && h(EvidenceExam, props),
    view === '缺口分析' && h(GapPanel, { api, caseId, files: state.files, onPage: (fid, page) => act(() => {
      const item = state.items.find(r => r.sourceId === fid)
      if (!item) throw new Error('请先在登记页为本件建立证据记录')
      reviewPage(true); return locate({ evidenceId: item.id, page })
    }) }),
    view === '登记' && h(RegistryTab, { state, picked, pick, selected, select, status, setStatus, reason, setReason, draft, edit, versions, rev, choose, show, submit, exportCopy, locate, run, act, notice, navigate, caseId }))
}
