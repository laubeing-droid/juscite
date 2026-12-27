import React from 'react'
import { downloadBase64, downloadBlob, moveItem, pluginRequest } from './helpers/client-io.js'
import { TRAIT_LABEL, uiBtn } from './helpers/client-ui.js'

const { createElement: h, useState, useRef, useEffect } = React
const kinds = { material: '原材料', statement: '当事人陈述', finding: '裁判认定', counsel: '律师判断' }
const roles = { support: '支持', against: '反驳' }
const types = { cross_exam: '对方举证', opponent_prosecution: '公诉方举证' }
const rowStyle = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBlock: 8 }
const card = { border: '1px solid var(--ds-border,#cbd5e1)', borderRadius: 8, padding: 12, marginBlock: 10 }
const line = (...children) => h('div', { style: rowStyle }, ...children)
const button = (label, click, disabled = false) => uiBtn(h, label, click, disabled)
const submit = label => h('button', { type: 'submit' }, label)
const field = (name, title, value = '', extra = {}) => h('label', null, title + ' ', h('input', { name, defaultValue: value, ...extra }))
const memo = (name, title, value = '', required = false) => h('label', { style: { display: 'block' } }, title, h('textarea', { name, rows: 2, style: { width: '100%' }, defaultValue: value, required }))
const menu = (name, title, options, value) => h('label', null, title + ' ', h('select', { name, defaultValue: value, required: true }, Object.entries(options).map(([id, label]) => h('option', { key: id, value: id }, label))))
const ref = row => ({ id: row.id, expectedRevision: row.revision })
const idMap = items => Object.fromEntries(items.map(r => [r.id, r.name + ' · ' + r.fid + ' · v' + r.revision]))
const purposes = text => text.split(/\r?\n/).map(t => t.trim()).filter(Boolean)
const page = value => field('page', '原件页', value ?? 1, { type: 'number', required: true, min: 1, style: { width: 65 } })
const confirmAction = (label, job) => { if (window.confirm(label)) return job() }
const form = (key, job, ...content) => h('form', {
  key, onSubmit: e => {
    e.preventDefault(); e.stopPropagation()
    const element = e.currentTarget
    Promise.resolve(job(Object.fromEntries(new FormData(element)))).then(ok => { if (ok && element.isConnected) element.reset() })
  },
}, ...content)
const choose = (row, values, update, label) => h('label', null, h('input', {
  type: 'checkbox', checked: values.some(r => r.id === row.id && r.expectedRevision === row.revision),
  onChange: e => { const other = values.filter(x => x.id !== row.id); update(e.target.checked ? [...other, ref(row)] : other) },
}), label)
const arrows = (group, row, save) => {
  const i = group.indexOf(row)
  const move = step => save(moveItem(group.map(ref), i, i + step))
  return h(React.Fragment, null, button('上移', () => move(-1), i === 0), button('下移', () => move(1), i === group.length - 1))
}

async function exportFactsFile({ run, caseId, kind, selected, chosen, live }) {
  const reply = await run('facts', { action: 'export', caseId, kind, rows: selected.map(ref), links: chosen.map(ref) })
  if (!live.current) return
  if (reply?.caseId !== caseId || reply.kind !== kind || !reply.rows?.length) throw Error('导出范围已变化，请重新勾选')
  const docs = (path, payload) => pluginRequest('docs/' + path, payload, { fallback: '文书导出未完成', requireOk: true })
  const worksheet = kind === 'worksheet', catalog = kind === 'catalog'
  const name = worksheet ? '要件—事实—证据工作表' : catalog ? '分组证据目录' : '缺口清单'
  let payload
  if (worksheet) {
    const rows = [['待证点', '要件', '本方主张', '对方抗辩', '来源类别', '原述', '状态', '依据', '证据', '关系', '说明', '律师评价（内部）', '缺口', '材料 FID', '版本', '页码', '待证点 ID', '底稿版本', '证据 ID']]
    for (const r of reply.rows) rows.push([r.title, r.element, r.claim, r.defense, kinds[r.kind], r.description,
      r.status === 'pending' ? '待核' : '有争议', r.legalBasis, r.name, roles[r.role], r.proofDescription, r.assessment, r.gap,
      r.fid, r.evidenceRevision, r.page, r.factId, r.basisRevision, r.evidenceId].map(v => String(v ?? '')))
    payload = { format: 'xlsx', sheets: [{ name, rows }] }
  } else {
    const data = await docs('review/evidence', { case_name: name, options: { grouped: true, depth: 'quick' },
      items: reply.rows.map(r => ({ group: r.title, name: r.name || '缺少关联证据', source: r.fid ? r.fid + ' v' + r.evidenceRevision : '',
        pages: r.page ? String(r.page) : '', purpose: r.role ? roles[r.role] + ' · ' + r.proofDescription : '', ...catalog ? {} : { review_note: r.gap, elements: r.element } })) })
    payload = { format: 'docx', content: data.content }
  }
  if (!live.current) return
  const out = await docs('write/export', payload)
  if (!live.current) return
  downloadBase64(out.contentBase64, name + '.' + payload.format)
  return '已生成' + name + '.' + payload.format
}

async function exportCrossExamCopy({ run, caseId, batch, snapshot, asDoc, live }) {
  const reply = await run('cross-exam', { caseId, action: 'export', id: snapshot.id, batchId: batch.id, expectedRevision: batch.revision })
  if (!live.current) return
  const data = reply?.snapshot
  if (!data || data.caseId !== caseId || data.id !== snapshot.id) throw Error('未能读取本案冻结副本')
  if (!asDoc) {
    downloadBlob(JSON.stringify(data, null, 2), '质证-' + data.id + '.json', 'application/json')
    return '已导出质证快照'
  }
  const parts = data.units.map((u, index) => [
    '第 ' + (index + 1) + ' 项 · ' + u.purpose,
    ...u.entries.map(e => e.originalNumber + ' ' + e.name + '（' + e.fid + '，v' + e.evidenceRevision + '，第 ' + e.page + ' 页）'),
    ...Object.entries(TRAIT_LABEL).map(([k, label]) => label + '：' + (u[k] || '未核')),
    '律师质证意见：' + (u.opinionText || '未填写'), '核验：' + (u.verification === 'verified' ? '人工已核' : '待核'),
    '引用证据：' + (u.references.map(r => r.name + ' ' + r.fid + ' v' + r.evidenceRevision).join('、') || '无')].join('\n'))
  let out
  try {
    out = await pluginRequest('docs/documents/create', { caseId, title: data.name + ' · 质证意见', kind: 'cross_exam', artifact_role: 'deliverable', source_of: data.id, content: '质证快照 ' + data.id + '\n\n' + parts.join('\n\n') })
  } catch { throw Error('写入文书失败，冻结副本仍可下载') }
  if (!out.document?.id) throw Error('写入文书失败，冻结副本仍可下载')
  return '已新建文书 ' + out.document.id + ' · 版本 ' + out.document.revision
}

const factForm = (send, f) => form(f ? f.id + ':' + f.revision : 'add-fact', data => send('facts', { action: f ? 'update' : 'create', ...data, ...(f ? ref(f) : {}) }),
  line(field('title', '待证点', f?.title, { required: true, maxLength: 500 }), menu('kind', '叙述来源', kinds, f?.kind), menu('status', '状态', { pending: '待核', disputed: '有争议' }, f?.status)),
  field('element', '对应要件', f?.element), memo('claim', '本方主张', f?.claim), memo('defense', '对方抗辩', f?.defense),
  memo('description', '事实原述', f?.description), memo('legalBasis', '依据或争议说明', f?.legalBasis), memo('assessment', '律师评价（仅内部）', f?.assessment),
  submit(f ? '保存待证点' : '新增待证点'))

function FactCard({ f, facts, links, items, byId, chosenFacts, setFacts, chosenLinks, setLinks, send, jump }) {
  const related = links.filter(l => l.factId === f.id)
  const remaining = items.filter(x => !related.some(l => l.evidenceId === x.id && l.evidenceRevision === x.revision))
  const change = (action, data) => send('links', { factId: f.id, action, ...data })
  return h('details', { style: card },
    h('summary', null, f.sort + ' · ' + f.title + ' ｜ ' + kinds[f.kind] + ' · ' + (f.status === 'pending' ? '待核' : '有争议') + ' · ' + related.length + ' 个关联'),
    line(choose(f, chosenFacts, setFacts, '选中待证点'), !related.length && '缺口：未关联证据', arrows(facts, f, rows => send('facts', { action: 'reorder', rows })),
      button('删除待证点', () => confirmAction('仅解除该点的关联，原材料保留。继续吗？', () => send('facts', { action: 'delete', ...ref(f) })))),
    factForm(send, f),
    related.map(l => h('div', { key: l.id, style: card },
      line(choose(l, chosenLinks, setLinks, '选入对外目录'), l.sort + ' · ' + l.name + ' · ' + l.fid, jump(l), byId.get(l.evidenceId)?.revision !== l.evidenceRevision && '引用旧版',
        arrows(related, l, rows => change('reorder', { rows })), button('解除关联', () => change('delete', ref(l)))),
      byId.get(l.evidenceId)?.revision === l.evidenceRevision && h('p', null, '材料摘要：' + (byId.get(l.evidenceId)?.content || '未填写')),
      form(l.id + ':' + l.revision, data => change('update', { ...ref(l), ...data, page: Number(data.page) }),
        line(menu('role', '关系', roles, l.role), page(l.page)), memo('proofDescription', '证明关系说明', l.proofDescription), submit('保存关联')))),
    remaining.length > 0 && form(f.id + '-link', data => change('create', { ...data, evidenceRevision: byId.get(data.evidenceId).revision, expectedRevision: f.revision, page: Number(data.page) }),
      line(menu('evidenceId', '关联材料', idMap(remaining)), menu('role', '关系', roles), page()), memo('proofDescription', '证明关系说明'), submit('关联证据')))
}

function UnitCard({ u, rows, items, byId, selection, setSelection, drafts, unit, jump, values }) {
  return h('article', { style: card },
    line(h('label', null, h('input', { type: 'checkbox', checked: selection.includes(u.id), onChange: e => setSelection(e.target.checked ? [...selection, u.id] : selection.filter(id => id !== u.id)) }),
      '单元 ' + u.sort + ' · ' + u.purpose), u.verification === 'verified' ? '人工已核' : '待核', arrows(rows, u, rows => unit('reorder', { rows }))),
    u.entries.map((e, i) => h('div', { key: i, style: rowStyle }, e.originalNumber + ' · ' + e.name + ' · ' + e.purpose, jump(e),
      byId.get(e.evidenceId)?.revision !== e.evidenceRevision && '来源已更新，请核对旧版')),
    u.sourceUnitIds.length > 0 && h('p', null, '来源单元 ' + u.sourceUnitIds.join('、')),
    h('form', { key: u.id + ':' + u.revision, ref: el => { if (el) drafts.current.set(u.id, el); else drafts.current.delete(u.id) },
      onSubmit: e => { e.preventDefault(); e.stopPropagation(); void unit('update', { id: u.id, unitRevision: u.revision, ...values(u) }) } },
      line(...Object.entries(TRAIT_LABEL).map(([key, label]) => field(key, label, u[key] ?? '', { placeholder: '未核' }))),
      memo('opinionText', '律师质证意见', u.opinionText),
      h('fieldset', null, h('legend', null, '引用本案证据（保存后重新核验）'),
        items.map(r => h('label', { key: r.id, style: { marginRight: 8 } }, h('input', { type: 'checkbox', name: 'referenceEvidenceIds', value: r.id, defaultChecked: u.referenceEvidenceIds.includes(r.id) }), r.name + ' · ' + r.fid + ' v' + r.revision))),
      line(submit('保存意见'), button('人工核验已保存内容', () => confirmAction('只核验已保存的版本，不含未保存的输入。确认已核对来源和意见？', () => unit('verify', { id: u.id, unitRevision: u.revision })), !u.opinionText))),
    u.entries.length > 1 ? button('按原条目拆分', () => unit('split', { id: u.id, unitRevision: u.revision }))
      : form('split' + u.id, d => unit('split', { id: u.id, unitRevision: u.revision, purposes: purposes(d.purposes) }), memo('purposes', '拆分为多个证明目的（每行一项）', '', true), submit('拆分单元')))
}

function CrossExamSection({ examBatches, batch, same, available, assigned, rows, selected, selectedRefs, byId, items, selection, setSelection, drafts, pick, say, warn, send, cross, unit, jump, exportCopy, values }) {
  return h('details', { style: card }, h('summary', null, '质证批次与意见（' + examBatches.length + '）'),
    form('batch', data => send('cross-exam', { action: 'create', ...data }), line(field('name', '批次名称', '', { required: true }), menu('type', '材料类型', types), submit('新建质证批次'))),
    batch && h('div', { key: batch.id },
      line(h('label', null, '当前批次 ', h('select', { value: batch.id, onChange: e => { pick(e.target.value); setSelection([]); say(''); warn('') } },
        examBatches.map(b => h('option', { value: b.id, key: b.id }, types[b.type] + ' · ' + b.name))))),
      same.length > 0 && form('merge', data => confirmAction('并入其中的指派和单元，保留原冻结副本。继续吗？', () => cross('merge', { sources: [ref(same.find(b => b.id === data.source))] })),
        line(menu('source', '从同类批次并入', Object.fromEntries(same.map(b => [b.id, b.name]))), submit('合并至当前批次'))),
      available.length ? form('assign', data => cross('assign', { ...data, page: Number(data.page), purposes: purposes(data.purposes), evidenceRevision: byId.get(data.evidenceId).revision }),
        line(menu('evidenceId', '对方证据', idMap(available)), field('originalNumber', '原编号', '', { required: true }), page()),
        memo('purposes', '对方证明目的（每行一项）', '', true), submit('指派证据')) : h('p', null, '暂无可指派的对方证据。可先在证据登记处标明对方。'),
      assigned.map(a => h('div', { key: a.id, style: card },
        line(a.originalNumber + ' · ' + a.name + ' · ' + a.purpose, jump(a),
          button('取消指派', () => confirmAction('移出关联单元，保留原件和已冻结快照。继续吗？', () => cross('unassign', { id: a.id })))),
        form('unit' + a.id, data => unit('create', { assignmentId: a.id, ...data }), line(field('purpose', '补充证明目的', '', { required: true }), submit('新增单元'))))),
      line(button('按证明目的初始化', () => unit('init'), !assigned.length),
        button('批量保存意见', () => unit('batch-update', { rows: selected.map(u => ({ ...ref(u), ...values(u) })) }), !selected.length),
        button('合并选中单元', () => confirmAction('按已保存的顺序和意见合并，合并后需要重新核验。继续吗？', () => unit('merge', { rows: selectedRefs })), selected.length < 2),
        button('删除选中单元', () => confirmAction('从当前批次删除选中单元？', () => unit('delete', { rows: selectedRefs })), !selected.length),
        button(selected.length ? '冻结选中单元' : '冻结全部单元', () => cross('snapshot', selected.length ? { rows: selectedRefs } : {}), !rows.length)),
      batch.snapshots.map(s => h('div', { key: s.id, style: rowStyle }, s.name + ' · ' + new Date(s.createdAt).toLocaleString() + ' · ' + s.count + ' 项',
        button('下载快照', () => exportCopy(s, false)), button('新建质证文书', () => confirmAction('在本案文书中新建这份冻结副本？', () => exportCopy(s, true))))),
      rows.map(u => h(UnitCard, { key: u.id, u, rows, items, byId, selection, setSelection, drafts, unit, jump, values }))))
}

export function EvidenceExam(props) {
  return h(ExamPanel, { ...props, key: props.caseId })
}

function ExamPanel({ state, run, caseId, locate }) {
  const { items = [], facts = [], links = [], examBatches = [], units = [], assignments = [] } = state
  const [group, pick] = useState(''), [selection, setSelection] = useState([]), [busy, setBusy] = useState(false)
  const [notice, say] = useState(''), [error, warn] = useState(''), [chosenFacts, setFacts] = useState([]), [chosenLinks, setLinks] = useState([])
  const live = useRef(false), lock = useRef(false), drafts = useRef(new Map())
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  const batch = examBatches.find(b => b.id === group) || examBatches[0]
  const assigned = assignments.filter(a => a.batchId === batch?.id)
  const available = items.filter(x => x.party === 'opposing' && !assignments.some(a => a.evidenceId === x.id))
  const rows = units.filter(u => u.batchId === batch?.id), selected = rows.filter(u => selection.includes(u.id))
  const byId = new Map(items.map(r => [r.id, r])), same = examBatches.filter(b => b !== batch && b.type === batch?.type)
  async function perform(job) {
    if (lock.current) return
    lock.current = true; setBusy(true); say(''); warn('')
    try { const value = await job(); if (live.current && value) say(typeof value === 'string' ? value : '已保存'); return value }
    catch (e) { if (live.current) warn(e.message || '操作失败，请重新核对') }
    finally { lock.current = false; if (live.current) setBusy(false) }
  }
  const send = (op, body) => perform(async () => {
    const value = await run(op, { ...body, caseId })
    if (!value || value.ok === false) throw Error(value?.message || '未保存，请重试')
    if (live.current) { if (value.batch) pick(value.batch.id); if (op === 'units' || op === 'cross-exam') setSelection([]) }
    return value
  })
  const dispatch = (op, action, data = {}) => send(op, { action, batchId: batch?.id, expectedRevision: batch?.revision, ...data })
  const unit = (action, data) => dispatch('units', action, data), cross = (action, data) => dispatch('cross-exam', action, data)
  const jump = row => button('原件第 ' + row.page + ' 页 · v' + row.evidenceRevision, () => perform(async () => {
    if (!locate) throw Error('原件定位未接入')
    await locate({ evidenceId: row.evidenceId, evidenceRevision: row.evidenceRevision, fid: row.fid, page: row.page })
  }))
  const exportFacts = kind => {
    const sel = facts.filter(f => chosenFacts.some(r => r.id === f.id && f.revision === r.expectedRevision))
    const ch = links.filter(l => sel.some(f => f.id === l.factId) && chosenLinks.some(r => r.id === l.id && l.revision === r.expectedRevision))
    if (!sel.length) { warn('请展开待证点并勾选当前版本'); return }
    if (kind === 'catalog' && !window.confirm('仅导出勾选的待证点标题和对应已选材料的名称、编号、页码、关系及说明。请确认这些内容可用于对外目录。')) return
    return perform(() => exportFactsFile({ run, caseId, kind, selected: sel, chosen: ch, live }))
  }
  const exportCopy = (snapshot, asDoc) => perform(() => exportCrossExamCopy({ run, caseId, batch, snapshot, asDoc, live }))
  const values = u => {
    const data = new FormData(drafts.current.get(u.id)), ids = data.getAll('referenceEvidenceIds')
    return { opinionText: data.get('opinionText'), ...Object.fromEntries(Object.keys(TRAIT_LABEL).map(k => [k, data.get(k)])),
      referenceEvidenceIds: ids, referenceRevisions: Object.fromEntries(ids.map(id => [id, byId.get(id).revision])) }
  }
  return h('section', { 'aria-label': '待证与质证' }, notice && h('p', { role: 'status' }, notice), error && h('p', { role: 'alert' }, error),
    h('fieldset', { disabled: busy, style: { border: 0, padding: 0, minWidth: 0 } },
      h('details', { style: card }, h('summary', null, '待证事实与证据关联（' + facts.length + '）'),
        h('p', null, '待证点和证明关系由律师维护。原述、陈述、认定与判断分别登记，编号不代表事实已核实。'),
        h('p', null, '展开后勾选已保存的待证点。内部稿列全部关联，对外目录还需逐件勾选证据。'),
        line(button('内部工作表 XLSX', () => exportFacts('worksheet')), button('内部缺口 DOCX', () => exportFacts('gaps')), button('已选对外目录 DOCX', () => exportFacts('catalog'))),
        factForm(send), facts.map(f => h(FactCard, { key: f.id, f, facts, links, items, byId, chosenFacts, setFacts, chosenLinks, setLinks, send, jump }))),
      h(CrossExamSection, { examBatches, batch, same, available, assigned, rows, selected, selectedRefs: selected.map(ref), byId, items, selection, setSelection, drafts, pick, say, warn, send, cross, unit, jump, exportCopy, values })))
}
