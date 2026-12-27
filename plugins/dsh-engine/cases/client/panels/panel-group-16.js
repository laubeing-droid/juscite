/* Extracted panel module: panel-group-16.js */
import { ScanSessionPanel } from './panel-group-17.js'
import { api, button, color, control, ddForm, ddInput, ddLine, ddSelect, ddSubmit, h, primaryControl, useEffect, useState } from './shared-ui.js'

const DD_ACTIONS={consent:'同意',shareholder_resolution:'股东决议',board_resolution:'董事会决议',regulatory:'监管',release:'释放',payoff:'清偿',escrow:'托管'}
const ddSection=(title,...children)=>h('details',{style:{margin:'12px 0'}},h('summary',null,title),...children)
const renderDdRound=(item,data,busy,change)=>h('form',{style:ddLine,key:(item.id||'new')+item.revision,onSubmit:ddForm(f=>change('round',{
  ...Object.fromEntries(f),receiptIds:f.getAll('receipt'),itemId:item.id,expectedRevision:item.revision??0}))},
  [['requirement','请求要求'],['origin','依据'],['period','期间'],['provider','提供方'],['handover','移交时间'],['proof','交接凭据'],
    ['method','核对方式'],['limits','范围限制'],['note','补页关联或不适用理由']].map(([key,title])=>ddInput(key,title,{key,defaultValue:item[key]})),
  [['condition',['原件待核','空模板','期间不全','内容矛盾','补页','禁止复印']],['coverage',['未提供','部分','已提供','替代材料','不适用','现场查看']],
    ['check',['待核','存疑','已核']]].map(([key,values])=>ddSelect(key,values.map(v=>[v,v]),{key,defaultValue:item[key]})),
  h('details',null,h('summary',null,'关联收件与补页'),data.receipts.map(r=>ddInput('receipt',r.title+' · '+r.material_id+' r'+r.material_revision,
    {type:'checkbox',value:r.id,key:r.id,defaultChecked:item.sources?.some(s=>s.id===r.id)}))),
  ddSubmit(item.id?'记录本次回件':'新增请求行',busy))
const renderDdIssues=({data,clauses,setClauses,openIssues,setOpenIssues,busy,run,call,follow,change})=>ddSection('问题判断与交易引用',
  button('读取本案合同条款',()=>run(async()=>setClauses((await call('clauses')).clauses)),busy),
  data.issues.map(i=>h('details',{key:i.id,onToggle:e=>{const opened=e.currentTarget.open;setOpenIssues(ids=>opened?[...ids,i.id]:ids.filter(id=>id!==i.id))}},
    h('summary',null,i.category+' · '+i.source.id+' · '+i.severity),
    openIssues.includes(i.id)&&h('div',null,
      h('p',null,'材料记载 · '+i.material+' · r'+i.source.revision+' · '+i.source.start+'–'+i.source.end),
      h('p',null,'重大性 · '+JSON.stringify(i.materiality)),follow(i.id),
      h('form',{onSubmit:ddForm(f=>change('issues',{...Object.fromEntries(f),issueId:i.id,expectedRevision:i.revision??0,approved:f.has('approved'),actions:f.getAll('action')}))},
        h('div',{style:ddLine},[['management','管理层说明'],['verification','核验结果'],['judgment','律师判断'],['reportRef','报告位置'],['cpRef','交割先决条件编号'],['compensationRef','补偿条款编号'],
          ['cpVersion','先决条件版本'],['compensationVersion','补偿条款版本'],['proposal','建议等级'],['risk','风险'],['impact','影响'],['urgency','时限'],
          ['control','可控性'],['probability','可能性依据'],['handling','处理状态'],['recommendation','建议'],['decision','决策记录'],['limits','限制'],['basis','分级依据']]
          .map(([key,title])=>ddInput(key,title,{key,defaultValue:i[key]}))),
        ddSelect('clauseId',[['','关联本案条款'],...(i.clauseId&&!clauses.length?[[i.clauseId,i.clauseId]]:[]),...clauses.map(c=>[c.id,c.name+' · '+c.clause_key])],{defaultValue:i.clauseId}),
        ddSelect('severity',[['pending','待核'],['red','红'],['yellow','黄'],['green','绿']],{defaultValue:i.severity}),
        h('div',{style:ddLine},Object.entries(DD_ACTIONS).map(([key,label])=>ddInput('action',label,{type:'checkbox',key,value:key,defaultChecked:i.actions.includes(key)}))),
        ddInput('approved','人审通过并纳入管理层版',{type:'checkbox',defaultChecked:i.approved}),
        ddSubmit('保存问题与关联',busy))))))
const renderDdBatches=({data,busy,change})=>ddSection('批量移交与抽检',h('p',null,'仅在本机生成指令包。外部结果请手工导入；逐字命中不能替代律师判断。'),
  h('form',{style:ddLine,onSubmit:ddForm(f=>change('batch',{columns:f.get('columns').split(/[,，]/).map(c=>c.trim())}))},
    ddInput('columns','目标列',{defaultValue:'控制权变更,所有权',required:true}),ddSubmit('冻结收件生成批次',busy)),
  data.batches.map(b=>h('details',{key:b.id},h('summary',null,b.id+' · 总数 '+b.total+' · 已返回 '+b.returned+' · 未返回 '+b.notReturned+' · 未抽检 '+b.unchecked+(b.stale?' · 来源换版':'')),
    h('textarea',{readOnly:true,rows:5,style:{width:'100%'},value:JSON.stringify(b.manifest,null,2),'aria-label':'人工移交指令包'}),
    button('下载人工移交指令包',()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(b.manifest)],{type:'application/json'}));a.download=b.id+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)},busy),
    button('本机逐格提取',()=>change('import',{batchId:b.id,expectedRevision:b.revision,local:true}),busy||b.stale),
    h('form',{onSubmit:ddForm(f=>{let results;try{results=JSON.parse(f.get('results'))}catch{window.alert('请输入合法 JSON 数组');return};change('import',{batchId:b.id,expectedRevision:b.revision,results})})},
      h('textarea',{name:'results',rows:3,placeholder:'粘贴回收 JSON 数组',required:true}),ddSubmit('导入回收结果',busy||b.stale)),
    h('p',null,'未返回行 '+b.missing.map(r=>r.row).join('、')),
    b.results.map(r=>h('form',{key:r.row,style:ddLine,onSubmit:ddForm(f=>change('import',{batchId:b.id,expectedRevision:b.revision,sample:[{row:r.row,outcome:f.get('outcome'),reason:f.get('reason')}]}))},
      h('span',null,'第 '+r.row+' 行 · '+JSON.stringify(r.cells)),
      ddSelect('outcome',[['error','错误 · 须扩样'],['pass','本行核对通过']]),ddInput('reason','抽检说明',{required:true}),ddSubmit('记录抽检',busy||b.stale))),
    b.samples.map((sample,k)=>h('p',{key:k},(sample.expand?'需扩样 · ':'已抽检 · ')+JSON.stringify(sample.entries))))))
export function DueDiligenceTab({call,run,change,busy,data,refresh}) {
    const [docs,setDocs]=useState([]),[clauses,setClauses]=useState([]),[snapshot,setSnapshot]=useState(null),[openIssues,setOpenIssues]=useState([])
    const plan=data.selected?JSON.parse(data.selected.scope_json):{}
    const follow=id=>button('加入本案待办',()=>{if (window.confirm('确认将此项加入本案待办？'))change('follow',{id,confirm:true})},busy)
    const download=(revision,kind)=>run(async()=>{const result=await call('export',{revision,kind}),a=document.createElement('a');a.download=result.name;a.href=URL.createObjectURL(new Blob([Uint8Array.from(atob(result.base64),c=>c.charCodeAt(0))]));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)})
    return h('div',null,
      h('form',{style:ddLine,onSubmit:ddForm(f=>change('save',{...Object.fromEntries(f),threshold:f.get('amount')?Number(f.get('amount')):null}))},
        ddInput('title','请求名称',{required:true}),ddInput('amount','交易金额门槛',{type:'number',min:0,step:'any',defaultValue:plan.threshold}),
        [['structure','交易结构'],['scope','调查范围'],['exceptions','排除范围'],['jurisdiction','法域'],['objective','目标'],['method','方法'],
          ['owner','负责人'],['deadline','时点'],['papers','底稿位置'],['limitations','限制'],['policy','政策及版本'],['asOf','基准日（留空待核）']]
          .map(([key,label])=>ddInput(key,label,{key,type:key==='asOf'?'date':'text',defaultValue:plan[key]})),
        data.selected&&ddInput('copyFrom','沿用本计划另存新版本',{type:'checkbox',value:data.selected.id,defaultChecked:true}),
        ddSubmit('新建尽调请求',busy)),
      data.selected&&h('div',null,
        ddSelect('request',data.requests.map(r=>[r.id,r.title]),{value:data.selected.id,disabled:busy,onChange:e=>run(()=>refresh(e.target.value))}),
        h('p',null,'本机规则已读 '+data.reviewed+' / '+data.total+' 份 · 不可读 '+data.unreadable+' 份 · 人工核对 '+data.receipts.filter(r=>r.verified_status==='confirmed').length+' 份'),
        h('div',{style:ddLine},
          button('查看本案文书',()=>run(async()=>setDocs((await call('documents')).documents)),busy),
          button('扫描本案文书增量',()=>change('vdr'),busy),
          button('本机提取未读问题',()=>change('issues'),busy)),
        h('p',null,'增量仅登记新增或换版材料。规则命中为候选，未命中不代表没有风险。'),
        docs.length>0&&h('form',{onSubmit:ddForm(f=>change('receipt',{materials:docs.filter(d=>f.has(d.id)).map(d=>({
          id:d.id,revision:d.revision,amount:f.get('a'+d.id)?Number(f.get('a'+d.id)):null,exception:f.get('e'+d.id)}))}))},
          docs.map(d=>h('div',{key:d.id,style:ddLine},ddInput(d.id,d.title+' · '+d.id+' · r'+d.revision,{type:'checkbox'}),
            ddInput('a'+d.id,'金额',{type:'number',min:0,step:'any'}),ddInput('e'+d.id,'律师例外'))),ddSubmit('登记所选收件',busy)),
        ddSection('请求覆盖与回件轮次',h('p',null,'仅追索仍缺项目。收件与内容核验分开，清单覆盖不代表尽调完成。'),renderDdRound({},data,busy,change),
          data.coverage.map(item=>h('details',{key:item.id},h('summary',null,item.requirement+' · '+item.coverage+' · '+item.check+' · r'+item.revision),
            renderDdRound(item,data,busy,change),!['已提供','不适用'].includes(item.coverage)&&follow(item.id),
            data.history.filter(r=>r.id===item.id).map(r=>h('p',{key:r.revision},JSON.stringify(r)))))),
        ddSection('阶段报告与版本对照',
          ['阶段稿','最终稿'].map(stage=>button('保存'+stage,()=>change('report',{stage}),busy,{key:stage})),
          data.reports.map(({revision,stage})=>h('div',{key:revision,style:ddLine},
            button(stage+' r'+revision,()=>run(async()=>setSnapshot(await call('report',{revision}))),busy),
            Object.entries({coverage:'覆盖 XLSX',issues:'问题 MD',supplement:'补件 DOCX',work:'工作 DOCX',workHtml:'工作 HTML',management:'人审管理 DOCX',managementHtml:'人审管理 HTML'})
              .map(([kind,label])=>button(label,()=>download(revision,kind),busy,{key:kind})))),
          snapshot&&h('div',null,h('p',null,'法源 UNKNOWN · 基准日 '+(snapshot.plan.asOf||'待核')+' · 新增 '+snapshot.added.join('、')+' · 移出 '+snapshot.removed.join('、')),
            snapshot.changes.map(({id,change})=>h('details',{key:id},h('summary',null,id+' · '+change),JSON.stringify(snapshot.issues.find(r=>r.id===id)))))),
        ddSection('收件与核验',data.receipts.map(r=>h('form',{key:r.id,style:ddLine,onSubmit:ddForm(f=>change('review',{
          receiptId:r.id,basis:f.get('basis'),confirm:true}))},h('span',null,r.title+' · '+r.material_id+' r'+r.material_revision+' · '+r.read_status+' / '+r.verified_status),
          ddInput('basis','核对原句',{required:true,defaultValue:r.attributes.verification?.basis}),ddSubmit('确认核对',busy||r.read_status!=='reviewed')))),
        renderDdIssues({data,clauses,setClauses,openIssues,setOpenIssues,busy,run,call,follow,change}),
        ddSection('问题报告与交割清单',
          Object.entries(data.report).map(([category,ids])=>h('div',{key:category},h('h4',null,category),ids.map(id=>{
            const item=data.issues.find(i=>i.id===id)
            return h('p',{key:id},id+' · '+item.source.id+' r'+item.source.revision+' · '+item.material+' · '+(item.judgment||'待核'))
          }))),
          Object.entries(data.links).map(([key,ids])=>h('p',{key},key+' → '+ids.join('、'))),
          data.closing.map(c=>h('p',{key:c.issueId+c.action},DD_ACTIONS[c.action]+' · '+c.issueId))),
        renderDdBatches({data,busy,change})))
  }
export const w08CategoryLabel = { retainer: '律师委托/收费合同', enterprise_trade: '企业交易合同（A0022 域）' }
export const w08StageLabel = { planned: '计划', delivered_file: '交付文件已存', delivered_confirmed: '已人工确认' }
export const w08BlankForm = (caseId) => ({
    id: '', category: 'retainer', title: '', clientId: '', caseId: caseId || '',
    fixedAmount: '', riskRate: '', stages: [{ name: '', status: 'planned', manualConfirm: false, deliveredFile: false }],
    lawFirmOaUrl: '', lawFirmOaCaseNumber: '', lawFirmOaGuid: '',
    documentId: '', documentRevision: '', deferredRoot: '', expectedRevision: null,
  })
export const w08FormOfRow = (row) => ({
    id: row.id, category: row.category, title: row.title, clientId: row.clientId, caseId: row.caseId || '',
    fixedAmount: row.fixedAmount || '', riskRate: row.riskRate || '',
    stages: (row.representationStages || []).map((s) => ({ name: s.name, status: s.status, manualConfirm: s.status === 'delivered_confirmed', deliveredFile: false })),
    lawFirmOaUrl: row.lawFirmOaUrl || '', lawFirmOaCaseNumber: row.lawFirmOaCaseNumber || '', lawFirmOaGuid: row.lawFirmOaGuid || '',
    documentId: row.documentId || '', documentRevision: row.documentRevision ?? '', deferredRoot: '', expectedRevision: row.revision,
  })
const blankSuppForm = () => ({ name: '', documentId: '', documentRevision: '', parties: [{ clientId: '', role: 'CLIENT', name: '' }] })
function renderSupplementaryForm({ form, setForm, clients, editing, setEditing, disabled, submit }) {
  const setParty = (index, key, val) => setForm({ ...form, parties: form.parties.map((p, i) => i === index ? { ...p, [key]: val } : p) })
  return h('form', { 'data-supplementary-form': true, onSubmit: submit, style: { marginTop: 8 } },
    h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
      [['name', '补充协议名称（可空）', '名称（可空；非空同合同唯一）'], ['documentId', '补充协议正文 documentId', '正文 docs 文书 ID'], ['documentRevision', '补充协议正文版本', '文书版本 revision']]
        .map(([k, aria, placeholder]) => h('input', { key: k, 'aria-label': aria, placeholder, value: form[k], onChange: (e) => setForm({ ...form, [k]: e.target.value }), style: control }))),
    h('div', { 'data-supplementary-parties': true },
      form.parties.map((party, index) => h('div', { key: index, style: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', margin: '4px 0' } },
        h('select', { 'aria-label': '参与方客户主体', value: party.clientId, style: control, onChange: (e) => setParty(index, 'clientId', e.target.value) },
          [['', '案件主体（可选）'], ...clients.map((c) => [c.id, c.name])].map(([v, t]) => h('option', { key: v, value: v }, t))),
        h('input', { 'aria-label': '参与方角色', placeholder: '角色（如 CLIENT）', value: party.role, style: control, onChange: (e) => setParty(index, 'role', e.target.value) }),
        h('input', { 'aria-label': '参与方姓名', placeholder: '名称（留空取客户名）', value: party.name, style: control, onChange: (e) => setParty(index, 'name', e.target.value) }),
        button('移除', () => setForm({ ...form, parties: form.parties.filter((_, i) => i !== index) }), disabled))),
      button('添加独立参与方', () => setForm({ ...form, parties: [...form.parties, { clientId: '', role: 'THIRD_PARTY', name: '' }] }), disabled)),
    h('div', { style: { display: 'flex', gap: 8, marginTop: 6 } },
      h('button', { type: 'submit', disabled, style: primaryControl }, editing ? '保存补充协议修改' : '新建补充协议'),
      editing && button('取消编辑', () => { setEditing(null); setForm(blankSuppForm()) }, disabled)))
}
export function SupplementaryPanel({ contract, api: requestApi, onChanged, busy }) {
    const call = requestApi || api
    const [agreements, setAgreements] = useState([]), [clients, setClients] = useState([]), [form, setForm] = useState(blankSuppForm)
    const [editing, setEditing] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [localBusy, setLocalBusy] = useState(false)
    const load = async () => { setAgreements((await call('/contracts/retainer/supplementary?contractId=' + encodeURIComponent(contract.id))).agreements || []) }
    useEffect(() => {
      load().catch((e) => setError(e.message))
      call('/clients/profiles?page=1&pageSize=200').then((v) => setClients(v.records || [])).catch(() => {})
    }, [contract.id])
    const disabled = busy || localBusy
    const submit = async (event) => {
      event.preventDefault(); setLocalBusy(true); setError(''); setNotice('')
      try {
        const parties = form.parties.filter((p) => p.clientId || p.name.trim() || p.role.trim()).map((p) => ({ clientId: p.clientId || undefined, role: p.role, name: p.name.trim() || undefined }))
        const body = { name: form.name, documentId: form.documentId, ...(String(form.documentId).trim() ? { documentRevision: Number(form.documentRevision) } : {}), parties }
        if (editing) await call('/contracts/retainer/supplementary/update', { ...body, id: editing.id, expectedRevision: editing.revision })
        else await call('/contracts/retainer/supplementary/create', { ...body, contractId: contract.id, expectedRevision: contract.revision })
        setNotice(editing ? '补充协议已更新（主合同/客户未动）' : '补充协议已创建（独立参与方；主合同未动）')
        setEditing(null); setForm(blankSuppForm()); await load(); if (onChanged) await onChanged()
      } catch (e) { setError('补充协议整批未保存：' + e.message); await load() } finally { setLocalBusy(false) }
    }
    const editOf = (row) => {
      setEditing(row); setError(''); setNotice('')
      setForm({ name: row.name, documentId: row.documentId || '', documentRevision: row.documentRevision ?? '', parties: (row.parties || []).map((p) => ({ clientId: p.clientId || '', role: p.role, name: p.name })) })
    }
    const remove = (row) => {
      setLocalBusy(true); setError(''); setNotice('')
      Promise.resolve(call('/contracts/retainer/supplementary/delete', { id: row.id, expectedRevision: row.revision }))
        .then(async () => { setNotice('补充协议已删除（主合同/客户未动）'); await load(); if (onChanged) await onChanged() })
        .catch((e) => setError('删除补充协议失败：' + e.message)).finally(() => setLocalBusy(false))
    }
    return h('section', { 'data-supplementary-panel': contract.id, style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 10, margin: '10px 0' } },
      h('h4', { style: { margin: '0 0 6px' } }, '补充协议（独立参与方；不覆盖主合同当事人）'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error), notice && h('p', { role: 'status' }, notice),
      agreements.length === 0 ? h('p', { style: { color: color.muted } }, '暂无补充协议。') :
        h('ul', null, agreements.map((row) => h('li', { key: row.id, 'data-supplementary-row': row.id, style: { marginBottom: 6 } },
          `${row.name || '（空名）'} · r${row.revision} · 参与方：${(row.parties || []).map((p) => p.role + ':' + p.name).join('、') || '无'} `,
          button('编辑', () => editOf(row), disabled), button('删除', () => remove(row), disabled)))),
      renderSupplementaryForm({ form, setForm, clients, editing, setEditing, disabled, submit }))
  }
export function FolderBindingPanel({ contract, api: requestApi, onChanged, busy }) {
    const call = requestApi || api
    const [selectedId, setSelectedId] = useState(contract.id)
    const [rootPath, setRootPath] = useState(contract.binding?.rootPath || '')
    const [preview, setPreview] = useState(null), [binding, setBinding] = useState(contract.binding || null)
    const [bindingError, setBindingError] = useState(null)
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [localBusy, setLocalBusy] = useState(false)
    useEffect(() => {
      setSelectedId(contract.id); setBinding(contract.binding || null)
      setRootPath(contract.binding?.rootPath || '')
    }, [contract.id, contract.binding?.rootPath])
    const disabled = busy || localBusy
    const doPreview = async (event) => {
      event?.preventDefault?.()
      setLocalBusy(true); setError(''); setNotice(''); setPreview(null); setBindingError(null)
      try {
        const v = await call('/folders/contract-binding/preview', { contractId: selectedId, rootPath })
        setPreview(v)
        if (v.state === 'already_bound') setBinding(v.binding)
      } catch (e) {
        setError('预览拒绝：' + e.message)
        setPreview({ error: e.message, code: e.payload?.code, occupiedBy: e.payload?.occupiedBy, candidates: e.payload?.candidates || [] })
      } finally { setLocalBusy(false) }
    }
    const doBind = async () => {
      setLocalBusy(true); setError(''); setNotice(''); setBindingError(null)
      try {
        const v = await call('/folders/contract-binding/bind', { contractId: selectedId, rootPath, expectedCategory: preview?.category || contract.category })
        setBinding(v.binding); setRootPath(v.binding.rootPath)
        setNotice('目录已绑定：' + v.binding.rootPath)
        if (onChanged) await onChanged()
      } catch (e) {
        setBindingError({ message: e.message, code: e.payload?.code || e.code || '' })
        setError('绑定失败（合同仍在：' + contract.id + '）：' + e.message)
      } finally { setLocalBusy(false) }
    }
    const candidates = preview?.candidates?.length ? preview.candidates : []
    return h('section', { 'data-folder-binding-panel': contract.id, style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 10, margin: '10px 0' } },
      h('h4', { style: { margin: '0 0 6px' } }, '合同文件夹绑定'),
      binding && h('p', { 'data-folder-binding-bound': binding.rootPath }, '已绑定目录：' + binding.rootPath + ' · ' + binding.bindingStatus + ' · ' + binding.id),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      h('form', { onSubmit: doPreview, style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
        h('input', { 'aria-label': '绑定目录路径', placeholder: '案件根内目录（绝对或相对，不得含 ..）', value: rootPath, onChange: (e) => setRootPath(e.target.value), style: { ...control, flex: '1 1 240px' } }),
        h('button', { type: 'submit', disabled: disabled || !rootPath.trim(), style: control }, '预览绑定'),
        button('绑定此目录', doBind, disabled || !rootPath.trim(), { 'data-folder-binding-bind': contract.id })),
      candidates.length > 0 && h('div', { 'data-binding-candidates': true, style: { marginTop: 6 } },
        h('span', { style: { color: color.muted } }, '候选合同（同名可分辨，律师可改选）：'),
        candidates.map((c) => h('div', { key: c.contractId, 'data-binding-candidate': c.contractId, style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 4 } },
          h('span', null, (c.contractId === selectedId ? '当前：' : '候选：') + c.title + ' · ' + c.contractNo + ' · ' + c.contractId),
          c.contractId !== selectedId && button('改选此合同', () => { setSelectedId(c.contractId); setPreview(null); setNotice('已改选候选合同 ' + c.contractNo + '；请重新预览绑定。') }, disabled)))),
      preview?.error && h('div', { 'data-binding-rejected': preview.code || 'error' },
        h('p', { style: { color: color.danger } }, '拒绝原因：' + preview.error),
        preview.occupiedBy && h('p', null, '占用合同：' + preview.occupiedBy.title + ' · ' + preview.occupiedBy.contractNo + ' · ' + preview.occupiedBy.contractId)),
      bindingError && h('div', { 'data-binding-retry-block': true },
        button('仅重试绑定（不另造合同/目录）', doBind, disabled, { 'data-binding-retry': contract.id })),
      binding && binding.rootPath && h(ScanSessionPanel, { contract, rootPath: binding.rootPath, api: requestApi, busy: disabled }))
  }
