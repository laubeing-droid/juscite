/* Plugin-owned case application; uses the existing shell bridge and page slot. */
window.__ModuleLoader__.load({ id: '@juscite/dsh-cases/client', factory: function (require) {
  const React = require('react')
  const h = React.createElement
  const { useState, useEffect, useRef } = React
  const API = '/v1/dsh/plugin-api/api/juscite-cases'
  const color = { text: 'var(--ds-text)', muted: 'var(--ds-text-muted)', border: 'var(--ds-border)', card: 'var(--ds-panel)', background: 'var(--ds-background)', danger: 'var(--ds-danger)' }
  const control = { font: 'inherit', color: color.text, background: color.card, border: `1px solid ${color.border}`, borderRadius: 6, padding: '7px 10px', minHeight: 34 }
  const primaryControl = { ...control, background: 'var(--ds-accent)', color: 'var(--ds-accent-foreground)', borderColor: 'var(--ds-accent)' }
  const leadCell = { padding: '12px 8px', textAlign: 'left', borderBottom: '1px solid var(--ds-border)', verticalAlign: 'top' }
  const button = (label, onClick, disabled = false, more = {}) => h('button', { type: 'button', onClick, disabled, style: { ...control, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? .55 : 1 }, ...more }, label)
  async function api(path, body) {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(API + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    let result
    try { result = JSON.parse(response.body || '{}') } catch { throw new Error('未收到可读取的响应，请重试') }
    if (!response.ok) {
      const error = new Error(typeof result.error === 'string' ? result.error : result.error?.message || result.message || '操作未完成')
      error.payload = result; throw error
    }
    return result
  }
  const money = (cents) => { const value = BigInt(cents || 0), abs = value < 0n ? -value : value; return `${value < 0n ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}` }
  const centsTextOf = (value, label = '金额') => {
    if (!/^\d+(?:\.\d{1,2})?$/.test(value)) throw new Error(`${label}请填写非负金额，最多两位小数`)
    const [whole, fraction = ''] = value.split('.')
    return String(BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')))
  }
  const centsOf = (value) => {
    const cents = Number(centsTextOf(value, '标的额'))
    if (!Number.isSafeInteger(cents)) throw new Error('金额超出当前表单精确范围')
    return cents
  }
  const statusNames = { draft: '草稿', active: '在办', closed: '已结案', archived: '已归档' }
  const fresh = () => ({ title: '', party: '', caseNo: '', owner: '', case_type: 'civil_first', cause: '', court: '', our_role: '', opponent: '', amount: '0.00', agency_fee: '', opened_on: new Date().toLocaleDateString('sv-SE'), closed_on: '', case_status: 'draft', conflictReviewed: false, conflictReason: '' })

  function CaseApplication({ navigationTarget } = {}) {
    const [rows, setRows] = useState([]), [procedures, setProcedures] = useState({})
    const [query, setQuery] = useState(''), [status, setStatus] = useState('')
    const [selected, setSelected] = useState(null), [form, setForm] = useState(null)
    const [tab, setTab] = useState('nodes'), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(true)
    const [parties, setParties] = useState([]), [evidence, setEvidence] = useState([])
    const [note, setNote] = useState(''), [source, setSource] = useState(''), [nodeName, setNodeName] = useState('')
    const targetNodeRef = useRef(null)
    const targetNodeId = selected?.case.id === navigationTarget?.caseId ? navigationTarget?.sourceId || '' : ''
    useEffect(() => { if (targetNodeId) targetNodeRef.current?.scrollIntoView({ block: 'center' }) }, [targetNodeId, selected?.case.id])
    const refresh = async () => {
      const result = await api('/workbench/cases')
      setRows(result.cases)
    }
    useEffect(() => {
      let active = true
      Promise.all([api('/workbench/meta'), api('/workbench/cases')]).then(([meta, result]) => {
        if (active) { setProcedures(meta.procedures); setRows(result.cases); setBusy(false) }
      }).catch((e) => { if (active) { setError(e.message); setBusy(false) } })
      return () => { active = false }
    }, [])
    const run = async (fn) => {
      setBusy(true); setError(''); setNotice('')
      try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) }
    }
    const open = async (id, nodeId) => {
      setSelected(null); setForm(null)
      const [detail, files] = await Promise.all([api('/workbench/case?id=' + encodeURIComponent(id)), api('/evidence?caseId=' + encodeURIComponent(id))])
      if (nodeId && !detail.nodes.some((node) => node.id === nodeId && node.caseId === id)) throw new Error('定位节点不属于该案件或已移除，请从来源复核。')
      setSelected(detail); setParties(detail.parties); setEvidence(files.items || files.evidence || []); setForm(null)
      if (nodeId) setTab('nodes')
    }
    useEffect(() => { const id = navigationTarget?.caseId || navigationTarget?.sourceId; if (id) run(() => open(id, navigationTarget?.caseId ? navigationTarget?.sourceId : undefined)) }, [navigationTarget])
    const save = () => run(async () => {
      const result = await api('/workbench/save', { ...form, amount_cents: centsOf(form.amount), agency_fee_cents: form.agency_fee === '' ? '' : centsTextOf(form.agency_fee, '代理费'), ...(form.id ? { expectedRevision: form.revision } : {}) })
      await refresh(); await open(result.case.id); setNotice('案件已保存')
    })
    const field = (label, key, type = 'text', required = false) => h('label', { style: { display: 'grid', gap: 5 } },
      h('span', null, label, required ? ' *' : ''), h('input', { type, required, value: form[key] || '', style: control, onChange: (e) => setForm({ ...form, [key]: e.target.value, ...(key === 'opponent' ? { conflictReviewed: false, conflictReason: '' } : {}) }) }))
    const selectField = (label, key, values) => h('label', { style: { display: 'grid', gap: 5 } }, h('span', null, label),
      h('select', { style: control, value: form[key], onChange: (e) => setForm({ ...form, [key]: e.target.value }) }, Object.entries(values).map(([value, text]) => h('option', { key: value, value }, text))))
    const visible = rows.filter((r) => (!status || r.case_status === status) && (!query || [r.title, r.caseNo, r.party, r.court, r.owner].some((v) => String(v || '').toLowerCase().includes(query.toLowerCase()))))
    const th = (text) => h('th', { key: text, style: { textAlign: 'left', padding: 10, color: color.muted, fontWeight: 500, borderBottom: `1px solid ${color.border}` } }, text)
    const td = (content, props = {}) => h('td', { style: { padding: 10, borderBottom: `1px solid ${color.border}` }, ...props }, content)
    return h('section', { 'data-cases-workbench': true, style: { padding: 24, color: color.text, height: '100%', overflow: 'auto', background: color.background, fontSize: 13 } },
      h('header', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 20 } },
        h('div', null, h('h1', { style: { margin: '0 0 5px', fontSize: 22, fontWeight: 600 } }, '案件'), h('span', { style: { color: color.muted } }, `${rows.length} 件 · 本机保存`)),
        h('div', { style: { display: 'flex', gap: 8 } }, button('刷新', () => run(refresh), busy), button('新建案件', () => { setForm(fresh()); setError(''); setNotice('') }, busy))),
      error && h('div', { role: 'alert', style: { color: color.danger, marginBottom: 12 } }, error),
      notice && h('div', { role: 'status', style: { marginBottom: 12 } }, notice),
      form ? h('form', { onSubmit: (e) => { e.preventDefault(); save() }, style: { maxWidth: 820 } },
        h('h2', { style: { fontSize: 17 } }, form.id ? '编辑案件' : '新建案件'),
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(210px,1fr))', gap: 14 } },
          field('案名', 'title', 'text', true), field('委托人', 'party', 'text', true), field('案号', 'caseNo'), field('承办人', 'owner'),
          selectField('程序', 'case_type', procedures), field('案由', 'cause'), field('受理机关', 'court'), field('我方角色', 'our_role', 'text', true),
          field('对方主体', 'opponent'), field('标的额（元）', 'amount', 'text', true), field('约定案件代理费（元，可留空）', 'agency_fee'), field('收案日期', 'opened_on', 'date'),
          selectField('状态', 'case_status', statusNames), field('结案日期', 'closed_on', 'date')),
        h('p', { style: { color: color.muted, lineHeight: 1.7 } }, '草稿可保留未齐信息。标记在办前进行冲突检查；23个工作节点用于安排工作，期限须结合具体材料和适用规则另行确认。'),
        h('label', { style: { display: 'block', margin: '12px 0' } }, h('input', { type: 'checkbox', checked: form.conflictReviewed, onChange: (e) => setForm({ ...form, conflictReviewed: e.target.checked }) }), ' 我已对命中线索完成专业复核，允许收案'),
        form.conflictReviewed && h('label', { style: { display: 'grid', gap: 5, marginBottom: 14 } }, '专业复核理由', h('textarea', { value: form.conflictReason, style: control, required: true, onChange: (e) => setForm({ ...form, conflictReason: e.target.value }) })),
        h('div', { style: { display: 'flex', gap: 8 } }, h('button', { type: 'submit', style: control, disabled: busy }, busy ? '保存中…' : '保存案件'), button('取消', () => setForm(null), busy))) :
      h(React.Fragment, null,
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 } },
          h('input', { 'aria-label': '搜索案件', placeholder: '搜索案名、案号、当事人、机关', value: query, onChange: (e) => setQuery(e.target.value), style: { ...control, flex: '1 1 230px' } }),
          h('select', { 'aria-label': '案件状态', style: control, value: status, onChange: (e) => setStatus(e.target.value) }, h('option', { value: '' }, '全部状态'), Object.entries(statusNames).map(([key, label]) => h('option', { key, value: key }, label)))),
        h('div', { style: { overflowX: 'auto' } }, h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
          h('thead', null, h('tr', null, ['案名 / 案号', '委托人', '程序 / 机关', '标的额（元）', '状态', '操作'].map(th))),
          h('tbody', null, visible.map((r) => h('tr', { key: r.id }, td(h('div', null, h('strong', { style: { fontWeight: 500 } }, r.title), h('div', { style: { color: color.muted, marginTop: 4 } }, r.caseNo || '尚无案号'))), td(r.party || '待补充'), td(h('div', null, procedures[r.case_type] || '待确认程序', h('div', { style: { color: color.muted } }, r.court))), td(money(r.amount_cents)), td(statusNames[r.case_status] || '待确认'), td(button('打开', () => run(() => open(r.id)), busy))))))),
        visible.length === 0 && h('p', { style: { padding: '28px 0', color: color.muted } }, rows.length ? '没有符合条件的案件，调整搜索或状态后重试。' : '还没有案件。点击“新建案件”建立第一份案卷。'),
        selected && h('article', { style: { marginTop: 24, borderTop: `1px solid ${color.border}`, paddingTop: 18 } },
          h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 12 } }, h('h2', { style: { margin: 0, fontSize: 18 } }, selected.case.title), button('编辑', () => setForm({ ...selected.case, amount: money(selected.case.amount_cents), agency_fee: selected.case.agency_fee_cents ? money(selected.case.agency_fee_cents) : '', conflictReviewed: false, conflictReason: '' }), busy)),
          h('p', { style: { color: color.muted } }, `${selected.case.caseNo || '尚无案号'} · ${selected.case.party || '委托人待补充'} · ${selected.case.court || '受理机关待确认'}`),
          h('div', { role: 'tablist', 'aria-label': '案件资料', style: { display: 'flex', gap: 8, marginBottom: 16 } }, [['nodes','工作节点'],['parties','当事人'],['evidence','证据材料'],['notes','办案笔记']].map(([key, label]) => button(label, () => setTab(key), false, { key, role: 'tab', 'aria-selected': tab === key }))),
          tab === 'nodes' && h('div', null, h('p', { style: { color: color.muted } }, '节点日期待律师确认，不自动生成法定期限。'),
            h('form', { style: { display: 'flex', gap: 8 }, onSubmit: (e) => { e.preventDefault(); run(async () => { await api('/stages/add', { caseId: selected.case.id, name: nodeName }); setNodeName(''); await open(selected.case.id) }) } },
              h('input', { required: true, value: nodeName, onChange: (e) => setNodeName(e.target.value), 'aria-label': '新增工作节点', placeholder: '补充本案工作节点', style: { ...control, flex: 1 } }), h('button', { type: 'submit', disabled: busy, style: control }, '新增节点')),
            selected.nodes.map((node) => h('div', { key: node.id, role: 'group', 'aria-label': targetNodeId === node.id ? '定位程序节点' : node.name, 'data-case-node-id': node.id, ref: targetNodeId === node.id ? targetNodeRef : null, style: { display: 'flex', gap: 10, alignItems: 'center', padding: '8px 0', borderBottom: `1px solid ${color.border}`, ...(targetNodeId === node.id ? { background: 'var(--ds-accent-soft)' } : {}) } },
            h('input', { type: 'checkbox', checked: node.status === 'done', disabled: busy || node.status === 'done', 'aria-label': `完成${node.name}`, onChange: () => run(async () => { await api('/stages/complete', { caseId: selected.case.id, stageId: node.id }); await open(selected.case.id) }) }),
            h('span', { style: { flex: 1 } }, node.name), h('input', { type: 'date', 'aria-label': `${node.name}确认日期`, style: control, defaultValue: node.dueDate || '', onBlur: (e) => { if (e.target.value !== (node.dueDate || '')) run(async () => { await api('/stages/date', { caseId: selected.case.id, stageId: node.id, dueDate: e.target.value || null }); await open(selected.case.id) }) } })))),
          tab === 'parties' && h('div', null, parties.length ? parties.map((p) => h('p', { key: p.id }, `${p.name} · ${p.role}`)) : h('p', { style: { color: color.muted } }, '暂无单独登记的当事人；委托人已保存在案件主档。')),
          tab === 'evidence' && h('div', null, h('form', { onSubmit: (e) => { e.preventDefault(); run(async () => { await api('/evidence', { caseId: selected.case.id, fromPath: source, name: source.split(/[\\/]/).at(-1) }); setSource(''); await open(selected.case.id) }) }, style: { display: 'flex', gap: 8 } }, h('input', { required: true, value: source, onChange: (e) => setSource(e.target.value), placeholder: '本机原件的完整路径', 'aria-label': '证据原件路径', style: { ...control, flex: 1 } }), h('button', { type: 'submit', disabled: busy, style: control }, '登记原件')), evidence.map((item) => h('p', { key: item.id }, `${item.name || item.fileName} · ${item.size} 字节${item.sha256 ? ' · 完整性已记录' : ''}`))),
          tab === 'notes' && h('div', null, selected.notes.map((n) => h('p', { key: n.id, style: { whiteSpace: 'pre-wrap' } }, n.body)), h('form', { onSubmit: (e) => { e.preventDefault(); run(async () => { await api('/notes/add', { caseId: selected.case.id, body: note }); setNote(''); await open(selected.case.id) }) } }, h('textarea', { required: true, value: note, onChange: (e) => setNote(e.target.value), 'aria-label': '新增办案笔记', style: { ...control, width: '100%', minHeight: 80 } }), h('button', { type: 'submit', disabled: busy, style: control }, '保存笔记'))))))
  }
  const leadStyles = `.jc-leads{height:100%;overflow:auto;padding:24px;color:var(--ds-text);background:var(--ds-background)}.jc-leads *{box-sizing:border-box}.jc-leads input,.jc-leads select,.jc-leads textarea{font:inherit;color:inherit;background:var(--ds-panel);border:1px solid var(--ds-border);border-radius:6px;padding:8px 10px;min-height:36px}.jc-leads label{display:grid;gap:6px}.jc-leads .muted{color:var(--ds-text-muted);line-height:1.6}.jc-leads .actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.jc-leads .fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:15px}.jc-leads .board{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px;margin-top:22px}.jc-leads .column{min-width:0;border-top:2px solid var(--ds-border);padding-top:12px}.jc-leads .lead{border-bottom:1px solid var(--ds-border);padding:15px 0}.jc-leads h1{font-size:24px;margin:0;font-weight:600}.jc-leads h2{font-size:18px;font-weight:550}.jc-leads .danger{color:var(--ds-danger)}.jc-leads .primary{background:var(--ds-accent);color:var(--ds-accent-foreground);border-color:var(--ds-accent)}@media(max-width:1000px){.jc-leads .board{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:650px){.jc-leads{padding:16px}.jc-leads .board,.jc-leads .fields{grid-template-columns:1fr}}`
  const leadStages = { lead: '潜在线索', prospect: '意向沟通', converted: '已委托', lost: '已流失' }
  const freshLead = () => ({ title:'',contact_name:'',phone:'',source:'',owner:'',party:'',caseNo:'',case_type:'civil_first',cause:'',court:'',our_role:'',opponent:'',note:'',client_id:'',amount:'0.00',agency_fee:'',status:'lead',registered_on:new Date().toLocaleDateString('sv-SE'),next_follow_up:'',opened_on:'' })
  function LeadApplication({ navigationTarget, onNavigateApplication } = {}) {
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
  function ConsultationApplication({navigationTarget,onNavigateApplication}={}) {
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
        current.status==='open'?h('section',{style:{borderTop:'1px solid var(--ds-border)',paddingTop:14,marginTop:20}},h('h2',null,'结案入账'),h('p',null,current.quoted_fee_cents===''?'咨询费尚未确认':`当前报价 ${money(current.quoted_fee_cents)}元 · ${current.planned_payment_status==='received'?'已登记到账 '+current.initial_received_on:'待收'}`),!closing&&button('结案并登记费用',()=>setClosing({date:new Date().toLocaleDateString('sv-SE')}),busy),closing&&h('form',{onSubmit:e=>{e.preventDefault();close(closing.date)},style:{maxWidth:500}},h('label',null,'实际咨询结案日',h('input',{'aria-label':'实际咨询结案日',type:'date',required:true,value:closing.date,onChange:e=>setClosing({date:e.target.value})})),h('p',{className:'muted'},'费用发生日按此实际结案入账日；实收仍按实际到账日。重复确认沿同一来源核对，不再新增费用。'),h('div',{className:'actions'},h('button',{type:'submit',disabled:busy,style:primaryControl},'确认结案入账'),button('取消咨询结案',()=>setClosing(null),busy)))):
        h('section',{style:{borderTop:'1px solid var(--ds-border)',paddingTop:14,marginTop:20}},h('h2',null,'实际咨询费用'),h('p',{className:'muted'},'实际结案日 '+current.closed_on+'；咨询日期缺失不按登记时间猜测。'),selected.partial?.fee&&h('p',{className:'danger'},selected.partial.fee),fee?h('div',null,h('p',{'aria-label':'咨询实际费用'},`${money(fee.amount_cents)}元 · ${fee.status==='received'?'已收，到账日 '+fee.received_on:'待收'}`),h('div',{className:'actions'},button('打开咨询费用台账',()=>navigate('juscite-revenue',{sourceId:fee.id,caseId:fee.case_id}),busy),fee.status==='received'?button('改为咨询费待收',()=>changePayment('pending'),busy):button('登记咨询费到账',()=>setReceiving({date:new Date().toLocaleDateString('sv-SE')}),busy))):current.fee_sync!=='deleted'&&button('重试咨询入账',()=>close(current.closed_on),busy),
          receiving&&h('form',{onSubmit:e=>{e.preventDefault();changePayment('received',receiving.date)},style:{maxWidth:500,marginTop:16}},h('label',null,'确认咨询费到账日',h('input',{'aria-label':'确认咨询费到账日',type:'date',required:true,value:receiving.date,onChange:e=>setReceiving({date:e.target.value})})),h('div',{className:'actions',style:{marginTop:12}},h('button',{type:'submit',disabled:busy,style:primaryControl},'确认咨询费到账'),button('取消咨询收付',()=>setReceiving(null),busy))))):
      h('div',null,h('div',{className:'fields',style:{maxWidth:960}},h('label',null,'搜索咨询',h('input',{'aria-label':'搜索咨询',placeholder:'标题 / 当事人 / 主题 / 记录',value:query,onChange:e=>setQuery(e.target.value)})),h('label',null,'咨询状态',h('select',{'aria-label':'咨询状态',value:status,onChange:e=>setStatus(e.target.value)},h('option',{value:''},'全部状态'),h('option',{value:'open'},'办理中'),h('option',{value:'closed'},'已结案'))),h('label',null,'咨询案件范围',h('select',{'aria-label':'咨询案件范围',value:caseId,onChange:e=>{setRows([]);setCaseId(e.target.value)}},h('option',{value:''},'全部案件及未关联'),h('option',{value:'__none__'},'未关联案件'),cases.map(item=>h('option',{key:item.id,value:item.id},item.title))))),
        rows.length?h('div',{style:{overflowX:'auto',marginTop:20}},h('table',{'aria-label':'咨询记录表',style:{width:'100%',borderCollapse:'collapse'}},h('thead',null,h('tr',null,['咨询事项 / 当事人','日期 / 状态','咨询费用','关联案件'].map(label=>h('th',{key:label,style:{...leadCell,color:color.muted,fontWeight:500}},label)))),h('tbody',null,rows.map(row=>h('tr',{key:row.id},h('td',{style:leadCell},button(row.title,()=>run(()=>open(row.id)),busy),h('div',{className:'muted'},row.party_name)),h('td',{style:leadCell},row.consulted_on||'日期未登记',h('div',{className:'muted'},row.status==='closed'?'已结案':'办理中')),h('td',{style:leadCell},row.fee?`${money(row.fee.amount_cents)}元 · ${row.fee.status==='received'?'已收':'待收'}`:row.status==='closed'?'台账待复核':row.quoted_fee_cents===''?'报价未确认':`报价${money(row.quoted_fee_cents)}元，未入账`),h('td',{style:leadCell},row.case_id?cases.find(item=>item.id===row.case_id)?.title||'关联案件暂不可读':'未关联案件')))))):h('p',{className:'muted',style:{marginTop:24}},'当前范围还没有咨询记录，可点击“新建咨询”登记。')))
  }
  return { name: 'juscite-cases-client', inject: ['slots'], apply(ctx) {
    ctx.effect(() => ctx.slots.register({ name: 'sidebar.pages', key: 'juscite-cases-workbench', id: 'cases-workbench', scope: 'application', category: 'cases', order: 10, label: '案件' }, (ownerProps) => h(CaseApplication, { navigationTarget: ownerProps?.navigationTarget })))
    ctx.effect(() => ctx.slots.register({ name: 'sidebar.pages', key: 'case-leads', id: 'case-leads', scope: 'application', category: 'cases', order: 5, label: '案源空间' }, (ownerProps) => h(LeadApplication, { navigationTarget: ownerProps?.navigationTarget, onNavigateApplication: ownerProps?.onNavigateApplication })))
    ctx.effect(() => ctx.slots.register({ name: 'sidebar.pages', key: 'case-consultations', id: 'case-consultations', scope: 'application', category: 'cases', order: 20, label: '法律咨询' }, (ownerProps) => h(ConsultationApplication, { navigationTarget: ownerProps?.navigationTarget, onNavigateApplication: ownerProps?.onNavigateApplication })))
  } }
} })
