/* Extracted panel module: panel-group-09.js */
import { WorkpackPanel } from './panel-group-10.js'
import { React, api, button, centsOf, centsTextOf, color, control, h, leadCell, leadStyles, money, primaryControl, useEffect, useRef, useState } from './shared-ui.js'

export function EvidenceConfirmDialog({ row, api: requestApi, onClose, onConfirmed }) {
    const request = requestApi || api
    const [note, setNote] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [conflict, setConflict] = useState(null)
    const submit = async (expectedRevision) => {
      if (!row?.id || busy) return
      setBusy(true); setError('')
      try {
        const result = await request('/evidence/confirm', { evidenceId: row.id, expectedRevision, note })
        setConflict(null)
        onConfirmed?.(result)
      } catch (failure) {
        if (failure.status === 409 || failure.payload?.code === 'evidence_revision_conflict') {
          let latest = null
          try {
            const listed = await request('/evidence?caseId=' + encodeURIComponent(row.caseId || ''))
            latest = (listed.evidence || listed.items || []).find((item) => item.id === row.id) || null
          } catch { latest = null }
          setConflict(latest || { ...row, revision: expectedRevision + 1, approvedBy: row.approvedBy || '' })
          setError(failure.message || '证据已被另一窗口修改，请刷新后重新确认')
        } else if (failure.status === 401 || failure.payload?.code === 'identity_unavailable') {
          setError('请先登录后确认')
        } else {
          setError(failure.message || '证据确认未完成')
        }
      } finally { setBusy(false) }
    }
    const revision = conflict ? conflict.revision : row?.revision
    return h('div', { 'data-evidence-confirm-dialog': row?.id || '', role: 'dialog', 'aria-label': '证据确认', style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 10, marginTop: 8, background: color.card } },
      h('div', { style: { display: 'grid', gridTemplateColumns: conflict ? '1fr 1fr' : '1fr', gap: 10 } },
        h('div', null,
          h('strong', null, row?.approvedBy ? '重新确认' : '确认证据'),
          h('p', null, row?.name || row?.id || ''),
          h('label', { style: { display: 'grid', gap: 4 } }, '备注',
            h('textarea', { 'aria-label': '证据确认备注', value: note, rows: 3, style: { ...control, width: '100%' }, disabled: busy, onChange: (event) => setNote(event.target.value) })),
          error && h('p', { role: 'alert', 'data-evidence-confirm-error': true, style: { color: color.danger } }, error),
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 6 } },
            button(row?.approvedBy ? '重新确认' : '确认', () => submit(revision), busy, { 'data-evidence-confirm-submit': true }),
            conflict && button('按新版重试', () => submit(conflict.revision), busy, { 'data-evidence-confirm-retry': true }),
            button('放弃', () => onClose?.(), busy, { 'data-evidence-confirm-cancel': true }))),
        conflict && h('div', { 'data-evidence-confirm-conflict': conflict.id || row?.id || '', style: { borderLeft: '1px solid var(--ds-border)', paddingLeft: 10 } },
          h('strong', null, '服务器新版本'),
          h('p', null, '名称：' + (conflict.name || row?.name || '—')),
          h('p', null, '修订：r' + (conflict.revision ?? '—')),
          h('p', null, '当前确认人：' + (conflict.approvedBy || '未确认')))))
  }
export function EvidenceConfirmAction({ row, api: requestApi, onConfirmed }) {
    const [open, setOpen] = useState(false)
    const approvedAt = row?.approvedAt ? new Date(row.approvedAt).toLocaleString() : ''
    return h('span', { 'data-evidence-confirm-action': row?.id || '', style: { display: 'inline-flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginLeft: 8 } },
      row?.approvedBy ? h('span', { 'data-evidence-approved': true }, `已确认·${row.approvedBy}·${approvedAt}`) : null,
      button(row?.approvedBy ? '重新确认' : '确认', () => setOpen((value) => !value), false, { 'data-evidence-confirm-open': row?.id || '' }),
      open && h(EvidenceConfirmDialog, { row, api: requestApi, onClose: () => setOpen(false), onConfirmed: (result) => { setOpen(false); onConfirmed?.(result) } }))
  }
async function batesDocsRequest(path, body) {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-docs/' + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    let value = {}
    try { value = JSON.parse(response.body) } catch { value = {} }
    if (!response.ok) throw new Error(value.error || value.message || 'Bates 产物调用失败')
    return value
  }
function batesForEvidence(result, materialFid, revision) {
    const rows = result && Array.isArray(result.items) ? result.items : []
    const matched = rows.filter(row => row.sourceFid === materialFid && (!revision || row.revision === revision))
    if (!matched.length) return ''
    const pages = new Map(matched.map(row => [row.sourcePage, row.bates]))
    return Array.from(pages.keys()).sort((a, b) => a - b).map(page => pages.get(page)).join('–')
  }
function BatesParamsBar({ form, setForm, busy }) {
    const num = (label, key, extra = {}) => h('label', null, label, h('input', { style: control, type: 'number', value: form[key], disabled: busy, onChange: e => setForm({ ...form, [key]: e.target.value }), ...extra }))
    return h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', margin: '8px 0' } },
      h('label', null, '前缀', h('input', { style: control, 'data-cases-bates-prefix': '1', value: form.prefix, disabled: busy, onChange: e => setForm({ ...form, prefix: e.target.value }) })),
      num('位数', 'digits', { min: 1 }), num('起始号', 'start', { min: 0 }),
      h('label', null, '区域', h('select', { style: control, 'aria-label': 'Bates 区域', value: form.area, disabled: busy, onChange: e => setForm({ ...form, area: e.target.value }) },
        [['BOTTOM_RIGHT', '右下'], ['BOTTOM_LEFT', '左下'], ['TOP_RIGHT', '右上'], ['TOP_LEFT', '左上']].map(([value, label]) => h('option', { key: value, value }, label)))),
      num('水平偏移', 'horizontal', { min: 0 }), num('垂直偏移', 'vertical', { min: 0 }), num('字号', 'fontSize', { min: 0.5, step: 0.5 }))
  }
function BatesResultView({ result, lists }) {
    return h(React.Fragment, null,
      h('div', { 'data-cases-bates-result': '1' },
        h('p', null, '状态 ' + result.status + ' · 逐页清单 ' + ((result.items || []).length) + ' 项'),
        (result.documents || []).map((doc, index) => h('p', { key: index, style: { color: color.muted } }, (doc.sourceFid || '') + ' · ' + (doc.ok ? '成功' : '失败') + ' · ' + (doc.firstBates || '-') + '–' + (doc.lastBates || '-') + (doc.error ? ' · ' + doc.error.message : '')))),
      lists.length > 0 && h('div', { 'data-cases-bates-backfill': '1' },
        h('strong', null, '证据清单编号列回填（Bates 号按 ev_ID + revision + 源页回原证据；不冒称材料唯一 ID）'),
        lists.map(list => h('div', { key: list.id },
          h('p', { style: { color: color.muted } }, '证据清单' + list.kind + ' · 版本 ' + list.revision),
          (list.items || []).map(item => h('p', { key: item.id, 'data-bates-backfill-row': item.id },
            '编号 ' + item.bates_start + ' · ' + item.title + ' · ev_ID ' + item.material_fid + ' · r' + item.revision + ' · 材料页 ' + item.page_start + '–' + item.page_end + ' → Bates ' + (batesForEvidence(result, item.material_fid, item.revision) || '（未生成本清单项）')))))))
  }
export function CasesBatesPanel({ caseId, api } = {}) {
    const [records, setRecords] = useState([]), [lists, setLists] = useState([]), [picked, setPicked] = useState([])
    const [form, setForm] = useState({ prefix: '', digits: 6, start: 1, area: 'BOTTOM_RIGHT', horizontal: 15, vertical: 15, fontSize: 12 })
    const [busy, setBusy] = useState(false), [error, setError] = useState(''), [result, setResult] = useState(null)
    const load = async () => {
      setError('')
      try {
        const [recordResult, listResult] = await Promise.all([api('/evidence-workbench/items', { caseId, action: 'list' }), api('/evidence-lists', { caseId, action: 'read' })])
        const recordRows = Array.isArray(recordResult.items) ? recordResult.items : []
        setRecords(recordRows); setLists(Array.isArray(listResult.lists) ? listResult.lists : [])
        setPicked(previous => previous.filter(id => recordRows.some(row => row.id === id)))
      } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
    }
    useEffect(() => { void load() }, [caseId])
    const move = (index, delta) => {
      const next = picked.slice(), target = index + delta
      if (target < 0 || target >= next.length) return
      const [entry] = next.splice(index, 1); next.splice(target, 0, entry); setPicked(next); setResult(null)
    }
    const run = async action => {
      if (!picked.length) { setError('先按顺序选择源证据版本'); return }
      setBusy(true); setError(''); setResult(null)
      try {
        const sources = []
        for (const id of picked) {
          const record = records.find(row => row.id === id)
          if (!record) throw new Error('证据记录不存在：' + id)
          const file = (await api('/evidence-workbench/items', { caseId, action: 'original', id, revision: record.revision })).original || {}
          if (typeof file.base64 !== 'string' || !file.base64) throw new Error('无法读取原件：' + (record.name || id))
          sources.push({ name: file.filename || record.name || 'evidence.pdf', contentBase64: file.base64, sourceFid: record.fid || record.sourceId || record.id, revision: record.sourceRevision || record.revision })
        }
        const params = { prefix: String(form.prefix || ''), digits: Number(form.digits), start: Number(form.start), area: form.area, horizontal: Number(form.horizontal), vertical: Number(form.vertical), fontSize: Number(form.fontSize) }
        const value = await batesDocsRequest('bates', { action, sources, params, caseId })
        setResult(value)
        if (value.status !== 'ok') setError((value.errors || []).map(row => (row.sourceFid || '') + ' ' + row.code + '：' + row.error).join('；') || value.error || 'Bates 未全部完成')
      } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) } finally { setBusy(false) }
    }
    return h('details', { style: { margin: '12px 0' }, 'data-cases-bates': '1', onToggle: e => { if (e.currentTarget.open) void load() } },
      h('summary', null, 'Bates 编号'),
      !records.length && h('p', { style: { color: color.muted } }, '本案暂无证据记录；先在证据工作台登记证据后选择有序源版本。'),
      records.length > 0 && h('div', null,
        h('p', { style: { color: color.muted } }, '按证据记录选择有序源版本：Bates 号只作卷宗页码，不替代证据 ev_ID / 材料唯一 ID；原件正文不另存材料主档。'),
        records.map(row => h('label', { key: row.id, style: { display: 'inline-flex', gap: 6, marginRight: 12 } },
          h('input', { type: 'checkbox', 'data-cases-bates-record': row.id, checked: picked.includes(row.id), onChange: () => setPicked(ids => ids.includes(row.id) ? ids.filter(x => x !== row.id) : [...ids, row.id]) }),
          (row.name || row.id) + ' · ev_ID ' + (row.fid || row.sourceId || row.id) + ' · r' + row.revision)),
        picked.length > 0 && h('ol', { 'data-cases-bates-order': '1' }, picked.map((id, index) => h('li', { key: id }, (records.find(item => item.id === id)?.name || id),
          index > 0 && h('button', { type: 'button', disabled: busy, onClick: () => move(index, -1) }, '上移'),
          index < picked.length - 1 && h('button', { type: 'button', disabled: busy, onClick: () => move(index, 1) }, '下移'),
          h('button', { type: 'button', disabled: busy, onClick: () => setPicked(ids => ids.filter(x => x !== id)) }, '移出')))),
        h(BatesParamsBar, { form, setForm, busy }),
        h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', margin: '8px 0' } },
          h('button', { type: 'button', style: control, disabled: busy || !picked.length, 'data-cases-bates-preview': '1', onClick: () => run('preview') }, '预览号段'),
          h('button', { type: 'button', style: control, disabled: busy || !picked.length, 'data-cases-bates-generate': '1', onClick: () => run('generate') }, '生成 Bates 编号副本并回填')),
        error && h('p', { role: 'alert', 'data-cases-bates-error': '1', style: { color: color.danger } }, error),
        result && h(BatesResultView, { result, lists })))
  }
function PanoramaMainView({ data, view, onLocate }) {
    if (view === 'timeline') return h('div', { 'data-panorama-timeline': true },
      h('p', { style: { color: 'var(--ds-text-muted)' } }, '时间线条目 ' + data.timelineMeta.total + '（有日期 ' + data.timelineMeta.dated + ' / 日期未知 ' + data.timelineMeta.unknown_date + '；未知日期不补造）'),
      data.timeline.length === 0 && h('p', { style: { color: 'var(--ds-text-muted)' } }, '本案尚无事实底稿条目。'),
      data.timeline.map((item) => h('div', { key: item.fid, 'data-timeline-fact': item.fid, style: { borderTop: '1px solid var(--ds-border)', padding: '8px 0' } },
        h('div', null, h('strong', null, item.date || '日期未知'), ' · ' + item.title, ' · 依据 ' + item.basis + (item.status === 'pending' ? '（待核）' : '')),
        item.text && h('p', { style: { color: 'var(--ds-text-muted)', margin: '4px 0' } }, item.text.slice(0, 200)),
        item.sourceRefs.map((source, index) => h('button', { key: index, type: 'button', onClick: () => onLocate({ ...source, factFid: item.fid }) }, '回查原段 ' + (source.locator || source.documentId))))))
    if (view === 'people') return h('div', { 'data-panorama-people': true },
      h('p', { style: { color: 'var(--ds-text-muted)' } }, '人员节点 ' + data.people.nodes.length + ' · 边 ' + data.people.edges.length),
      data.people.nodes.map((node) => h('span', { key: node.id, 'data-people-node': node.id, style: { display: 'inline-block', border: '1px solid var(--ds-border)', borderRadius: 4, padding: '2px 6px', margin: 3 } }, node.label + (node.merged ? '（已确认合组）' : ''))),
      data.people.edges.map((edge, index) => h('div', { key: index, 'data-people-edge': edge.type, style: { borderTop: '1px solid var(--ds-border)', padding: '4px 0' } },
        edge.source + ' —[' + edge.label + ']→ ' + edge.target + (edge.status === 'pending' ? '（待核，未确认）' : ''),
        edge.sourceRef && h('button', { type: 'button', style: { marginLeft: 8 }, onClick: () => onLocate(edge.sourceRef) }, '回查原登记'))))
    return null
  }
export function RelationsPanoramaSection({ caseId, api }) {
    const [data, setData] = useState(null), [links, setLinks] = useState([]), [view, setView] = useState('timeline')
    const [error, setError] = useState(''), [busy, setBusy] = useState(false), [locator, setLocator] = useState(null), [mergeOpen, setMergeOpen] = useState(''), [notice, setNotice] = useState('')
    const load = async () => {
      setBusy(true); setError('')
      try {
        const [pano, linkResult] = await Promise.all([api('/relations/all?caseId=' + encodeURIComponent(caseId)), api('/relations/case-links?caseId=' + encodeURIComponent(caseId))])
        setData(pano); setLinks(linkResult.links || [])
      } catch (e) { setError(e.message) } finally { setBusy(false) }
    }
    useEffect(() => { load() }, [caseId])
    const decideMerge = async (candidate, decision) => {
      setBusy(true); setError(''); setNotice('')
      try {
        const marker = JSON.stringify({ subject_merge_decision: { nameKey: candidate.nameKey, decision, entityIds: candidate.entities.map((e) => e.clientId), actor: 'ui' } })
        await api('/notes/create', { notebookId: 'nb_' + caseId, caseId, title: '主体合并决定 ' + (decision === 'confirmed' ? '确认' : '拒绝') + ' ' + candidate.name,
          contentJson: JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: marker }] }] }) })
        setNotice('已记录主体合并决定（' + (decision === 'confirmed' ? '确认合并' : '拒绝合并') + '）：原记录与 ID 保留'); await load()
      } catch (e) { setError(e.message) } finally { setBusy(false) }
    }
    const sectionAttrs = { 'data-relations-panorama': true, 'aria-label': '关系与全景', style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 14, margin: '14px 0' } }
    if (!data && !error) return h('section', sectionAttrs, h('h3', null, '关系与全景'), h('p', { style: { color: 'var(--ds-text-muted)' } }, '正在读取关系与全景…'))
    return h('section', sectionAttrs,
      h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 } },
        h('h3', { style: { margin: 0, fontSize: 14 } }, '关系与全景'),
        h('div', { style: { display: 'flex', gap: 8 } },
          h('button', { type: 'button', disabled: busy, onClick: () => setView('timeline'), 'aria-pressed': view === 'timeline' }, '跨卷时间线'),
          h('button', { type: 'button', disabled: busy, onClick: () => setView('people'), 'aria-pressed': view === 'people' }, '人员网络'),
          h('button', { type: 'button', disabled: busy, onClick: load }, '刷新'))),
      error && h('p', { role: 'alert', style: { color: 'var(--ds-danger, #c00)' } }, error),
      notice && h('p', { role: 'status' }, notice),
      data && h(React.Fragment, null,
        h(PanoramaMainView, { data, view, onLocate: setLocator }),
        h('h4', null, '案件间链接（' + links.length + '）'),
        links.length === 0 && h('p', { style: { color: 'var(--ds-text-muted)' } }, '暂无案件间链接。'),
        links.map((link) => h('div', { key: link.id, 'data-case-link': link.id }, (link.label || '案件关联') + '：' + link.caseA + ' ↔ ' + link.caseB + '（' + link.basis + '）')),
        h('h4', null, '对象类型化边（' + ((data.typedEdges || []).length) + '）'),
        (data.typedEdges || []).map((edge) => h('div', { key: edge.id, 'data-typed-edge': edge.id }, edge.source + ' —[' + edge.label + (edge.direction === 'incoming' ? '·反向' : '') + ']→ ' + edge.target + (edge.stale ? '（源已升版，旧引用待重核）' : ''))),
        h('h4', null, '主体合并候选（同名不同 ID 不自动合并）'),
        (data.mergeCandidates || []).length === 0 && h('p', { style: { color: 'var(--ds-text-muted)' } }, '无同名异人候选。'),
        (data.mergeCandidates || []).map((candidate) => h('div', { key: candidate.nameKey, 'data-merge-candidate': candidate.nameKey, style: { borderTop: '1px solid var(--ds-border)', padding: '6px 0' } },
          h('strong', null, candidate.name), ' · ' + candidate.entities.length + ' 个同名主体 · 状态 ' + candidate.status,
          h('button', { type: 'button', onClick: () => setMergeOpen(mergeOpen === candidate.nameKey ? '' : candidate.nameKey) }, '显示差异'),
          candidate.status === 'pending' && h('button', { type: 'button', disabled: busy, onClick: () => decideMerge(candidate, 'confirmed') }, '确认合并'),
          candidate.status === 'pending' && h('button', { type: 'button', disabled: busy, onClick: () => decideMerge(candidate, 'rejected') }, '拒绝合并'),
          mergeOpen === candidate.nameKey && h('div', { 'data-merge-diff': true, style: { marginTop: 4 } }, candidate.entities.map((entity) => h('div', { key: entity.id }, entity.id + ' · ' + entity.name + ' · ' + entity.clientId))))),
        locator && h('div', { 'data-relations-locator': true, role: 'region', 'aria-label': '回查原段', style: { marginTop: 10, border: '1px solid var(--ds-border)', borderRadius: 4, padding: 8 } },
          h('strong', null, '回查原段 '), h('code', null, JSON.stringify(locator)),
          h('button', { type: 'button', style: { marginLeft: 8 }, onClick: () => setLocator(null) }, '关闭原段'))))
  }
const leadStages = { lead: '潜在线索', prospect: '意向沟通', converted: '已委托', lost: '已流失' }
const freshLead = () => ({ title:'',contact_name:'',phone:'',source:'',owner:'',party:'',caseNo:'',case_type:'civil_first',cause:'',court:'',our_role:'',opponent:'',note:'',client_id:'',amount:'0.00',agency_fee:'',status:'lead',registered_on:new Date().toLocaleDateString('sv-SE'),next_follow_up:'',opened_on:'' })
export function LeadApplication({ navigationTarget, onNavigateApplication } = {}) {
    const [data,setData]=useState(null),[query,setQuery]=useState(''),[stage,setStage]=useState(''),[selected,setSelected]=useState(null),[form,setForm]=useState(null)
    const [procedures,setProcedures]=useState({}),[clients,setClients]=useState([]),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
    const [follow,setFollow]=useState(null),[review,setReview]=useState(false),[reason,setReason]=useState('')
    const listRequest=useRef(0),detailRequest=useRef(0)
    const refresh=async()=>{const seq=++listRequest.current;const value=await api('/leads?'+new URLSearchParams({q:query,status:stage}));if(seq===listRequest.current)setData(value)}
    const open=async(id)=>{const seq=++detailRequest.current;setSelected(null);setForm(null);setFollow(null);setError('');setNotice('');setReview(false);setReason('');const value=await api('/leads/item?id='+encodeURIComponent(id));if(seq===detailRequest.current)setSelected(value)}
    const run=async(action)=>{setBusy(true);setError('');try{await action()}catch(e){setError(e.message)}finally{setBusy(false)}}
    useEffect(()=>{refresh().catch(e=>setError(e.message))},[query,stage])
    useEffect(()=>{Promise.all([api('/workbench/meta'),api('/clients?limit=500')]).then(([meta,roster])=>{setProcedures(meta.procedures);setClients(roster.clients)}).catch(e=>setError(e.message))},[])
    useEffect(()=>{if(navigationTarget?.sourceId)run(()=>open(navigationTarget.sourceId))},[navigationTarget])
    const reset=()=>{detailRequest.current++;setSelected(null);setForm(null);setFollow(null);setError('');setNotice('')}
    const edit=(row)=>{setForm({...row,amount:money(row.amount_cents),agency_fee:row.agency_fee_cents===''?'':money(row.agency_fee_cents)});setFollow(null);setError('')}
    const save=()=>run(async()=>{const value=await api('/leads/save',{...form,amount_cents:centsOf(form.amount),agency_fee_cents:form.agency_fee===''?'':centsTextOf(form.agency_fee,'代理费'),...(form.id?{expectedRevision:form.revision}:{})});setForm(null);setSelected(value);await refresh();setNotice('线索已保存到本机')})
    const convert=()=>run(async()=>{const value=await api('/leads/convert',{id:selected.lead.id,expectedRevision:selected.lead.revision,conflictReviewed:review,conflictReason:reason});setSelected(value);await refresh();setNotice(value.partial?.task||'办理委托完成，案件与待办已关联')})
    const field=(label,key,type='text',required=false,disabled=false)=>h('label',null,label,h('input',{'aria-label':label,type,required,disabled,value:form[key]??'',onChange:e=>setForm({...form,[key]:e.target.value})}))
    const row=selected?.lead,stats=data?.statistics
    return h('section',{className:'jc-leads','data-leads-workbench':true},h('style',null,leadStyles),h('header',{className:'actions',style:{justifyContent:'space-between'}},h('div',null,h('h1',null,'案源空间'),h('p',{className:'muted'},'从初次联系到正式委托，跟进与转换记录保存在本机。')),h('div',{className:'actions'},button('刷新线索',()=>run(refresh),busy),button('新建线索',()=>{reset();setForm(freshLead())},busy,{style:primaryControl}))),
      error&&h('p',{role:'alert',className:'danger'},error),notice&&h('p',{role:'status'},notice),
      form?h('form',{onSubmit:e=>{e.preventDefault();save()},style:{maxWidth:960}},h('h2',null,form.id?'编辑线索':'登记线索'),h('div',{className:'fields'},
        field('线索标题','title','text',true),field('联系人姓名','contact_name','text',true),field('联系电话','phone'),field('线索来源','source'),field('线索承办人','owner'),field('线索登记日','registered_on','date',true),field('下次跟进日','next_follow_up','date'),
        h('label',null,'线索阶段',h('select',{'aria-label':'线索阶段',value:form.status,disabled:!!form.case_id,onChange:e=>setForm({...form,status:e.target.value})},Object.entries(leadStages).filter(([key])=>key!=='converted'||form.case_id).map(([key,label])=>h('option',{key,value:key},label)))),
        h('label',null,'关联既有当事人',h('select',{'aria-label':'关联既有当事人',value:form.client_id,onChange:e=>setForm({...form,client_id:e.target.value})},h('option',{value:''},'暂不关联'),clients.map(client=>h('option',{key:client.id,value:client.id},client.name+' · '+client.id.slice(-6))))),
        field('拟委托人','party','text',false,!!form.case_id),field('拟案件案号','caseNo','text',false,!!form.case_id),h('label',null,'拟案件程序',h('select',{'aria-label':'拟案件程序',disabled:!!form.case_id,value:form.case_type,onChange:e=>setForm({...form,case_type:e.target.value})},Object.entries(procedures).map(([key,label])=>h('option',{key,value:key},label)))),field('拟案件案由','cause','text',false,!!form.case_id),field('拟受理机关','court','text',false,!!form.case_id),field('拟我方角色','our_role','text',false,!!form.case_id),field('拟对方主体','opponent','text',false,!!form.case_id),field('标的额（元）','amount','text',true,!!form.case_id),field('约定代理费（元，可留空）','agency_fee','text',false,!!form.case_id),field('拟收案日期','opened_on','date'),h('label',{style:{gridColumn:'1/-1'}},'线索备注',h('textarea',{'aria-label':'线索备注',rows:3,value:form.note,onChange:e=>setForm({...form,note:e.target.value})}))),
        h('p',{className:'muted'},'案件字段可在初次联系后补齐，办理委托时按既有收案要求核对。标的额与代理费分别记录；此处代理费尚未入收入账。'),h('div',{className:'actions'},h('button',{type:'submit',disabled:busy,style:primaryControl},'保存线索'),button('取消线索编辑',()=>{setForm(null);setError('');setNotice('已取消，本次编辑未保存')},busy))):
      selected?h('div',null,h('div',{className:'actions'},button('返回线索列表',reset,busy),button('编辑线索',()=>edit(row),busy),button('登记跟进',()=>{setFollow({body:'',followed_on:new Date().toLocaleDateString('sv-SE'),next_follow_up:row.next_follow_up});setError('')},busy)),h('h2',null,row.title),h('p',null,`${row.contact_name} · ${row.phone||'未登记电话'} · ${leadStages[row.status]}`),h('p',{className:'muted'},`${row.source||'来源待补'} · ${row.owner||'承办人待补'} · 下次跟进 ${row.next_follow_up||'未约定日期'}`),h('p',null,`${row.party||'拟委托人待补'} · ${row.court||'受理机关待补'} · ${row.our_role||'我方角色待补'} · 标的额${money(row.amount_cents)}元`),row.note&&h('p',{style:{whiteSpace:'pre-wrap'}},row.note),
        row.case_id&&h('div',{className:'actions'},h('span',null,'已关联案件 '+row.case_id),button('打开关联案件',()=>{if(!onNavigateApplication||onNavigateApplication('juscite-cases-workbench',{caseId:row.case_id})===false)setError('关联案件入口未就绪，请稍后重试；已保存的关联不变。')},busy)),
        (!row.case_id&&['lead','prospect'].includes(row.status)||row.task_status==='pending')&&h('section',{style:{borderTop:'1px solid var(--ds-border)',paddingTop:14,marginTop:16}},h('h2',null,row.case_id?'补齐委托待办':'办理委托'),h('p',{className:'muted'},'沿既有案件主档建案，并生成23个工作清单节点；工作清单不等于法定期限。'),!row.case_id&&h('div',null,h('label',{className:'actions'},h('input',{type:'checkbox',checked:review,onChange:e=>setReview(e.target.checked),'aria-label':'已完成人工冲突复核'}),'命中冲突线索时，已进行专业复核'),review&&h('label',null,'人工复核理由',h('input',{'aria-label':'人工复核理由',value:reason,onChange:e=>setReason(e.target.value)}))),row.task_error&&h('p',{className:'danger'},row.task_error),button(row.case_id?'重试委托待办':'确认办理委托',convert,busy)),
        follow&&h('form',{onSubmit:e=>{e.preventDefault();run(async()=>{const value=await api('/leads/follow',{...follow,id:row.id,expectedRevision:row.revision});setSelected(value);setFollow(null);await refresh();setNotice('跟进记录已保存')})},style:{marginTop:22,maxWidth:700}},h('h2',null,'登记本次跟进'),h('label',null,'本次跟进内容',h('textarea',{'aria-label':'本次跟进内容',required:true,rows:3,value:follow.body,onChange:e=>setFollow({...follow,body:e.target.value})})),h('div',{className:'fields'},h('label',null,'本次跟进日期',h('input',{'aria-label':'本次跟进日期',type:'date',required:true,value:follow.followed_on,onChange:e=>setFollow({...follow,followed_on:e.target.value})})),h('label',null,'约定下次跟进日',h('input',{'aria-label':'约定下次跟进日',type:'date',value:follow.next_follow_up,onChange:e=>setFollow({...follow,next_follow_up:e.target.value})}))),h('div',{className:'actions',style:{marginTop:12}},h('button',{type:'submit',disabled:busy,style:control},'保存跟进'),button('取消跟进',()=>setFollow(null),busy))),
        h('h2',null,'跟进历史'),selected.follows.length?selected.follows.map(item=>h('article',{key:item.id,style:{borderBottom:'1px solid var(--ds-border)',padding:'12px 0'}},h('strong',null,item.followed_on),h('p',{style:{whiteSpace:'pre-wrap'}},item.body),h('p',{className:'muted'},'当时约定下次跟进：'+(item.next_follow_up||'无日期')))):h('p',{className:'muted'},'暂无跟进记录。')):
      h('div',null,h('label',{style:{maxWidth:500}},'搜索姓名、电话或线索',h('input',{'aria-label':'搜索姓名、电话或线索',placeholder:'姓名 / 电话 / 委托人 / 来源',value:query,onChange:e=>setQuery(e.target.value)})),stats&&h('p',{className:'muted','aria-label':'案源转化口径'},`实际线索${stats.denominator}条 · 已委托${stats.converted}条 · 转化率${stats.conversion_percent===null?'暂无分母':stats.conversion_percent+'%'} · 逾期跟进${stats.overdue}条`),h('div',{className:'actions',style:{marginTop:12}},button('全部阶段',()=>setStage(''),busy),...Object.entries(leadStages).map(([key,label])=>button(`${label} ${stats?.stages[key]??0}`,()=>setStage(key),busy,{'aria-pressed':stage===key}))),
        !data&&!error&&h('p',{className:'muted'},'正在读取本机线索…'),data&&!data.records.length&&h('p',{className:'muted'},'当前范围还没有线索，可登记新的联系。'),data&&data.records.length>0&&h('div',{style:{overflowX:'auto',marginTop:20}},
          h('table',{'aria-label':'案源线索表',style:{width:'100%',borderCollapse:'collapse'}},
            h('thead',null,h('tr',null,['线索与联系人','阶段','下次跟进','来源 / 承办'].map(label=>h('th',{key:label,style:{...leadCell,color:color.muted,fontWeight:500}},label)))),
            h('tbody',null,data.records.map(item=>h('tr',{key:item.id},
              h('td',{style:leadCell},button(item.title,()=>run(()=>open(item.id)),busy),h('div',{className:'muted'},item.contact_name+' · '+(item.phone||'未留电话'))),
              h('td',{style:leadCell},leadStages[item.status]),
              h('td',{style:leadCell,className:item.next_follow_up&&item.next_follow_up<new Date().toLocaleDateString('sv-SE')&&['lead','prospect'].includes(item.status)?'danger':'muted'},item.next_follow_up||'未约定'),
              h('td',{style:leadCell},item.source||'来源待补',h('div',{className:'muted'},item.owner||'承办人待补'))
            )))
          )
        )
      )
    )
  }
const freshConsultation=()=>({title:'',party_name:'',client_id:'',case_id:'',lead_id:'',topic:'',channel:'',minutes:'',consulted_on:new Date().toLocaleDateString('sv-SE'),quoted_fee:'',planned_payment_status:'pending',initial_received_on:'',notes:''})
export function ConsultationApplication({navigationTarget,onNavigateApplication}={}) {
    const [rows,setRows]=useState([]),[query,setQuery]=useState(''),[status,setStatus]=useState(''),[caseId,setCaseId]=useState('')
    const [selected,setSelected]=useState(null),[form,setForm]=useState(null),[closing,setClosing]=useState(null),[receiving,setReceiving]=useState(null)
    const [clients,setClients]=useState([]),[cases,setCases]=useState([]),[leads,setLeads]=useState([]),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false)
    const listRequest=useRef(0),detailRequest=useRef(0)
    const refresh=async()=>{const seq=++listRequest.current,q=new URLSearchParams({q:query,status});if(caseId)q.set('case_id',caseId==='__none__'?'':caseId);const value=await api('/consultations?'+q);if(seq===listRequest.current){setRows(value.records);if(value.partial?.fee)setError(value.partial.fee)}}
    const open=async(id)=>{const seq=++detailRequest.current;setSelected(null);setForm(null);setClosing(null);setReceiving(null);setError('');setNotice('');const value=await api('/consultations/item?id='+encodeURIComponent(id));if(seq===detailRequest.current)setSelected(value)}
    const run=async(action)=>{setBusy(true);setError('');try{await action()}catch(e){setError(e.message)}finally{setBusy(false)}}
    useEffect(()=>{refresh().catch(e=>setError(e.message))},[query,status,caseId])
    useEffect(()=>{Promise.all([api('/clients?limit=500'),api('/workbench/cases'),api('/leads')]).then(([roster,matters,sources])=>{setClients(roster.clients);setCases(matters.cases);setLeads(sources.records)}).catch(e=>setError(e.message))},[])
    useEffect(()=>{if(navigationTarget?.sourceId)run(()=>open(navigationTarget.sourceId))},[navigationTarget])
    const reset=()=>{detailRequest.current++;setSelected(null);setForm(null);setClosing(null);setReceiving(null);setError('');setNotice('')}
    const edit=(row)=>{setForm({...row,quoted_fee:row.quoted_fee_cents===''?'':money(row.quoted_fee_cents),minutes:row.minutes===null?'':String(row.minutes)});setClosing(null);setReceiving(null);setError('')}
    const save=()=>run(async()=>{if(form.minutes!==''&&!/^\d+$/.test(form.minutes))throw Error('咨询时长请填非负整数分钟');const value=await api('/consultations/save',{...form,quoted_fee_cents:form.quoted_fee===''?'':centsTextOf(form.quoted_fee,'咨询费'),minutes:form.minutes===''?null:Number(form.minutes),...(form.id?{expectedRevision:form.revision}:{})});setForm(null);setSelected(value);await refresh();setNotice('咨询记录已保存到本机')})
    const close=(closedOn)=>run(async()=>{const value=await api('/consultations/close',{id:selected.consultation.id,expectedRevision:selected.consultation.revision,closed_on:closedOn});setSelected(value);setClosing(null);await refresh();setNotice(value.partial?.fee||(value.fee_created?'咨询已结案，费用已登记':'已核对既有咨询费用，未重复入账'))})
    const changePayment=(next,date)=>run(async()=>{const value=await api('/consultations/fee-state',{id:selected.consultation.id,expectedFeeRevision:selected.fee.revision,status:next,received_on:date});setSelected(value);setReceiving(null);await refresh();setNotice('咨询费用收付已更新，营收使用同一台账')})
    const navigate=(page,target)=>{if(!onNavigateApplication||onNavigateApplication(page,target)===false)setError('关联页面未就绪，请稍后重试；已保存的来源关联不变。')}
    const field=(label,key,type='text',required=false,disabled=false)=>h('label',null,label,h('input',{'aria-label':label,type,required,disabled,value:form[key]??'',onChange:e=>setForm({...form,[key]:e.target.value})}))
    const select=(label,key,records,disabled=false,onSelected)=>h('label',null,label,h('select',{'aria-label':label,value:form[key],disabled,onChange:e=>setForm({...form,[key]:e.target.value,...(onSelected?onSelected(e.target.value):{})})},h('option',{value:''},'暂不关联'),records.map(record=>h('option',{key:record.id,value:record.id},(record.name||record.title)+' · '+record.id.slice(-6)))))
    const current=selected?.consultation,fee=selected?.fee
    return h('section',{className:'jc-leads','data-consultations-workbench':true},h('style',null,leadStyles),h('header',{className:'actions',style:{justifyContent:'space-between'}},h('div',null,h('h1',null,'法律咨询'),h('p',{className:'muted'},'记录咨询事项，结案后沿唯一费用台账跟踪实际收付。')),h('div',{className:'actions'},button('刷新咨询',()=>run(refresh),busy),button('新建咨询',()=>{reset();setForm({...freshConsultation(),case_id:caseId&&caseId!=='__none__'?caseId:''})},busy,{style:primaryControl}))),error&&h('p',{role:'alert',className:'danger'},error),notice&&h('p',{role:'status'},notice),
      form?h('form',{onSubmit:e=>{e.preventDefault();save()},style:{maxWidth:960}},h('h2',null,form.id?'编辑咨询':'登记咨询'),h('div',{className:'fields'},field('咨询标题','title','text',true),field('咨询当事人','party_name','text',true),
        select('关联当事人档案','client_id',clients,form.status==='closed',id=>{const client=clients.find(item=>item.id===id);return client?{party_name:client.name}:{}}),select('关联案件','case_id',cases,form.status==='closed'),select('关联案源线索','lead_id',leads,form.status==='closed'),field('咨询日期（未登记可留空）','consulted_on','date'),field('咨询渠道','channel'),field('咨询时长（分钟，可留空）','minutes'),field('约定咨询费（元，免费请填0）','quoted_fee','text',false,form.status==='closed'),
        h('label',null,'结案前收付登记',h('select',{'aria-label':'结案前收付登记',value:form.planned_payment_status,disabled:form.status==='closed',onChange:e=>setForm({...form,planned_payment_status:e.target.value,initial_received_on:e.target.value==='received'?form.initial_received_on||new Date().toLocaleDateString('sv-SE'):''})},h('option',{value:'pending'},'待收'),h('option',{value:'received'},'已收'))),form.planned_payment_status==='received'&&field('咨询费实际到账日','initial_received_on','date',true,form.status==='closed'),field('咨询主题','topic'),h('label',{style:{gridColumn:'1/-1'}},'咨询记录',h('textarea',{'aria-label':'咨询记录',rows:5,value:form.notes,onChange:e=>setForm({...form,notes:e.target.value})}))),
        h('p',{className:'muted'},form.status==='closed'?'结案时报价与关联保留原记录，当前实际金额和收付以费用台账为准，可从详情打开台账修改。':'未结案记录不进入费用台账。咨询日期可如实留空；结案入账需明确金额、收付及实际结案日期。'),h('div',{className:'actions'},h('button',{type:'submit',style:primaryControl,disabled:busy},'保存咨询'),button('取消咨询编辑',()=>{setForm(null);setError('');setNotice('已取消，本次编辑未保存')},busy))):
      selected?h('div',null,h('div',{className:'actions'},button('返回咨询列表',reset,busy),button('编辑咨询',()=>edit(current),busy)),h('h2',null,current.title),h('p',null,`${current.party_name} · ${current.status==='closed'?'已结案':'办理中'} · 咨询日期 ${current.consulted_on||'未登记'}`),h('p',{className:'muted'},`${current.channel||'渠道未登记'} · ${current.minutes===null?'时长未登记':current.minutes+'分钟'}`),current.topic&&h('p',null,current.topic),current.notes&&h('p',{style:{whiteSpace:'pre-wrap'}},current.notes),
        h('div',{className:'actions'},current.case_id&&button('打开咨询关联案件',()=>navigate('juscite-cases-workbench',{caseId:current.case_id}),busy),current.lead_id&&button('打开咨询关联线索',()=>navigate('case-leads',{sourceId:current.lead_id}),busy)),
        h(WorkpackPanel,{ownerType:'consultation',ownerId:current.id,key:'cwp-'+current.id,onNavigateApplication}),
        current.status==='open'?h('section',{style:{borderTop:'1px solid var(--ds-border)',paddingTop:14,marginTop:20}},h('h2',null,'结案入账'),h('p',null,current.quoted_fee_cents===''?'咨询费尚未确认':`当前报价 ${money(current.quoted_fee_cents)}元 · ${current.planned_payment_status==='received'?'已登记到账 '+current.initial_received_on:'待收'}`),!closing&&button('结案并登记费用',()=>setClosing({date:new Date().toLocaleDateString('sv-SE')}),busy),closing&&h('form',{onSubmit:e=>{e.preventDefault();close(closing.date)},style:{maxWidth:500}},h('label',null,'实际咨询结案日',h('input',{'aria-label':'实际咨询结案日',type:'date',required:true,value:closing.date,onChange:e=>setClosing({date:e.target.value})})),h('p',{className:'muted'},'费用发生日按此实际结案入账日；实收仍按实际到账日。重复确认沿同一来源核对，不再新增费用。'),h('div',{className:'actions'},h('button',{type:'submit',disabled:busy,style:primaryControl},'确认结案入账'),button('取消咨询结案',()=>setClosing(null),busy)))):
        h('section',{style:{borderTop:'1px solid var(--ds-border)',paddingTop:14,marginTop:20}},h('h2',null,'实际咨询费用'),h('p',{className:'muted'},'实际结案日 '+current.closed_on+'；咨询日期缺失不按登记时间猜测。'),selected.partial?.fee&&h('p',{className:'danger'},selected.partial.fee),fee?h('div',null,h('p',{'aria-label':'咨询实际费用'},`${money(fee.amount_cents)}元 · ${fee.status==='received'?'已收，到账日 '+fee.received_on:'待收'}`),h('div',{className:'actions'},button('打开咨询费用台账',()=>navigate('juscite-revenue',{sourceId:fee.id,caseId:fee.case_id}),busy),fee.status==='received'?button('改为咨询费待收',()=>changePayment('pending'),busy):button('登记咨询费到账',()=>setReceiving({date:new Date().toLocaleDateString('sv-SE')}),busy))):current.fee_sync!=='deleted'&&button('重试咨询入账',()=>close(current.closed_on),busy),
          receiving&&h('form',{onSubmit:e=>{e.preventDefault();changePayment('received',receiving.date)},style:{maxWidth:500,marginTop:16}},h('label',null,'确认咨询费到账日',h('input',{'aria-label':'确认咨询费到账日',type:'date',required:true,value:receiving.date,onChange:e=>setReceiving({date:e.target.value})})),h('div',{className:'actions',style:{marginTop:12}},h('button',{type:'submit',disabled:busy,style:primaryControl},'确认咨询费到账'),button('取消咨询收付',()=>setReceiving(null),busy))))):
      h('div',null,h('div',{className:'fields',style:{maxWidth:960}},h('label',null,'搜索咨询',h('input',{'aria-label':'搜索咨询',placeholder:'标题 / 当事人 / 主题 / 记录',value:query,onChange:e=>setQuery(e.target.value)})),h('label',null,'咨询状态',h('select',{'aria-label':'咨询状态',value:status,onChange:e=>setStatus(e.target.value)},h('option',{value:''},'全部状态'),h('option',{value:'open'},'办理中'),h('option',{value:'closed'},'已结案'))),h('label',null,'咨询案件范围',h('select',{'aria-label':'咨询案件范围',value:caseId,onChange:e=>{setRows([]);setCaseId(e.target.value)}},h('option',{value:''},'全部案件及未关联'),h('option',{value:'__none__'},'未关联案件'),cases.map(item=>h('option',{key:item.id,value:item.id},item.title))))),
        rows.length?h('div',{style:{overflowX:'auto',marginTop:20}},h('table',{'aria-label':'咨询记录表',style:{width:'100%',borderCollapse:'collapse'}},h('thead',null,h('tr',null,['咨询事项 / 当事人','日期 / 状态','咨询费用','关联案件'].map(label=>h('th',{key:label,style:{...leadCell,color:color.muted,fontWeight:500}},label)))),h('tbody',null,rows.map(row=>h('tr',{key:row.id},h('td',{style:leadCell},button(row.title,()=>run(()=>open(row.id)),busy),h('div',{className:'muted'},row.party_name)),h('td',{style:leadCell},row.consulted_on||'日期未登记',h('div',{className:'muted'},row.status==='closed'?'已结案':'办理中')),h('td',{style:leadCell},row.fee?`${money(row.fee.amount_cents)}元 · ${row.fee.status==='received'?'已收':'待收'}`:row.status==='closed'?'台账待复核':row.quoted_fee_cents===''?'报价未确认':`报价${money(row.quoted_fee_cents)}元，未入账`),h('td',{style:leadCell},row.case_id?cases.find(item=>item.id===row.case_id)?.title||'关联案件暂不可读':'未关联案件')))))):h('p',{className:'muted',style:{marginTop:24}},'当前范围还没有咨询记录，可点击“新建咨询”登记。')))
  }
