/* Extracted panel module: panel-group-05.js */
import { CaseAnalysisWorkUnits } from './case-analysis-units.js'
import { ExecutionInvestigationPanel } from './panel-group-04.js'
import { api, button, color, control, h, useEffect, useRef, useState } from './shared-ui.js'

const ANALYSIS_NAMES={material_review:'材料复核',fact_extraction:'事实提取',issue_identification:'争点识别',legal_research:'法律研究',similar_cases:'类案查找',argument_construction:'论证构建',document_drafting:'起草文书',manual_review:'人工复核',knowledge_candidate:'知识候选',local_tidy:'本地整理'}
const ANALYSIS_STATES={prepared:'待运行',running:'运行中',cancelled:'已取消',failed:'失败',completed:'已完成，待核',stale_source:'输入已变，待复核'}
const ANALYSIS_LINE={display:'flex',gap:8,flexWrap:'wrap',alignItems:'center',marginBottom:10}
function CaseAnalysisPrepare({list,selected,select,setBlocks,validation,mode,busy,onTab,onPrepare,onCheckBlocker,blocks}) {
    return h('div',null,
      h('h3',null,'准备分析'),
      h('div',{style:ANALYSIS_LINE},list.workflow.map(w=>h('span',{key:w.item,style:{color:w.available?color.text:color.muted}},ANALYSIS_NAMES[w.item]+(w.available?'':' · 未接动作')))),
      h('fieldset',{style:{border:'1px solid '+color.border,padding:12,marginBottom:12}},
        h('legend',null,'本次材料'),
        list.materials.map(m=>h('label',{key:m.id,style:{display:'block'}},h('input',{type:'checkbox',checked:selected.includes(m.id),
          onChange:e=>{select(e.target.checked?[...selected,m.id]:selected.filter(id=>id!==m.id));setBlocks([])}}),m.name)),
        !list.materials.length&&button('添加证据材料',()=>onTab('evidence')),
        h('div',{style:{...ANALYSIS_LINE,marginTop:10}},
          h('select',{style:control,'aria-label':'结构约束',value:validation,onChange:e=>mode(e.target.value)},
            h('option',{value:'provider'},'要求模型原生结构约束'),h('option',{value:'local'},'允许不支持时返回文本并在本地校验')),
          button('准备清单',()=>onPrepare(false),busy||!selected.length),
          button('本地整理',()=>onPrepare(true),busy||!selected.length))),
      h('div',{style:ANALYSIS_LINE},...['publish_analysis','deliver','write_local_doc'].map((action,i)=>button(['核对发布条件','核对交付条件','核对本地文书条件'][i],()=>onCheckBlocker(action),busy,{key:action}))),
      blocks.map(b=>h('div',{key:b.code},button(b.code+' · '+b.label,()=>onTab(b.target)),b.missing.ids.join('、'))))
  }
function CaseAnalysisDetail({detail,paragraphs,edit,reason,explain,busy,onSaveTidy}) {
    const selectedRun=detail.run
    return h('article',{style:{padding:14,background:color.card}},
      h('h3',null,(ANALYSIS_NAMES[selectedRun.kind]||selectedRun.kind)+' · v'+selectedRun.revision),
      detail.recovery==='unknown'&&h('p',null,'回合状态暂时未知，未重新发送。'),
      detail.reasons.map((s,i)=>h('p',{key:i,style:{color:s.status==='unknown'?color.muted:color.danger}},
        s.status==='unknown'?'版本暂读不到':s.sourceId+' 从 '+JSON.stringify(s.from)+' 变为 '+JSON.stringify(s.to)+'，影响 '+s.affects.join('、'))),
      detail.payload.transport&&h('p',null,detail.payload.transport==='native_schema'?'原生结构约束，已本地检查':'JSON 文本，本地检查'),
      detail.payload.path&&h('p',null,'候选未通过校验 · '+detail.payload.path),
      detail.payload.items?.map(v=>h('p',{key:v.materialId},v.materialId+' · '+v.summary)),
      detail.payload.executionMode==='local_tidy'&&h('div',null,h('strong',null,detail.payload.label),
        paragraphs.map((text,i)=>h('textarea',{key:i,style:{...control,width:'100%'},'aria-label':'整理段落 '+(i+1),value:text,onChange:e=>edit(paragraphs.map((v,j)=>i===j?e.target.value:v))})),
        h('input',{style:control,'aria-label':'改稿原因',placeholder:'改稿原因',value:reason,onChange:e=>explain(e.target.value)}),
        button('保存整理稿',()=>onSaveTidy(selectedRun),busy||!reason.trim())),
      h('h4',null,'来源与操作记录'),
      h('p',null,'来源顺序 · '+(selectedRun.refs.materialIds||[]).join(' → ')),
      detail.events.length?detail.events.map(e=>h('p',{key:e.event_id},[new Date(e.created_at).toLocaleString(),e.kind,e.old_version?'v'+e.old_version+' →':'','v'+e.new_version,e.reason,e.event_id].filter(Boolean).join(' · '))):h('p',null,'缺少历史记录'))
  }
export function CaseAnalysis({caseId,onTab}) {
    const [list,setList]=useState({items:[],materials:[],workflow:[]}),[selection,select]=useState(null),[detail,show]=useState(null)
    const [notice,notify]=useState(''),[blocks,setBlocks]=useState([]),[validation,mode]=useState('provider'),[reason,explain]=useState('')
    const [paragraphs,edit]=useState([]),[busy,setBusy]=useState(false),[history,setHistory]=useState(false)
    const request=useRef(0),reading=useRef(0),selected=selection??list.materials.map(m=>m.id)
    const get=(name,params={})=>api('/analysis/'+name+'?'+new URLSearchParams({caseId,...params}))
    const post=(name,data)=>api('/analysis/'+name,{caseId,...data})
    const errText=e=>e.payload?.code==='analysis_not_claimable'?'已在别处运行，请刷新。':e.message
    async function load(cursor='',past=history){
      const n=++request.current,result=await get(past?'history':'runs',{cursor,limit:20})
      if(n===request.current)setList(prev=>({...prev,...result,items:cursor?[...prev.items,...result.items]:result.items}))
    }
    useEffect(()=>{load().catch(e=>notify(e.message));return()=>{request.current++;reading.current++}},[])
    async function inspect(runId){
      const n=++reading.current,item=await get('item',{runId})
      const [{reasons},{events}]=await Promise.all([get('stale',{runId}),get('trace',{runId})])
      if(n!==reading.current)return
      show({...item,reasons,events});edit(item.payload.paragraphs?.map(p=>p.text)||[]);explain('')
      setList(prev=>({...prev,items:prev.items.map(row=>row.id===runId?item.run:row)}))
    }
    const perform=async task=>{setBusy(true);notify('');try{await task()}catch(e){notify(errText(e))}finally{setBusy(false)}}
    const prepare=local=>perform(async()=>{
      if(local&&!window.confirm('只在本地按段整理，不调用模型。确认继续？'))return
      const result=await post(local?'local-tidy':'standard',{materialIds:selected,validation,confirmLocal:local})
      notify(result.existing?'同一输入已准备，沿用原记录。':'已准备，未发送模型请求。');await load();await inspect(result.run.id)
    })
    async function execute(row,cancel=false){
      if(!cancel&&!window.confirm('将向所配置的模型发送这条记录中选定的材料正文。请先核对外发授权和脱敏情况。'))return
      if(!cancel)setList(prev=>({...prev,items:prev.items.map(r=>r.id===row.id?{...r,status:'running',revision:r.revision+1}:r)}))
      try{
        const result=await post(cancel?'cancel':'run',{runId:row.id,expectedRevision:row.revision,outboundApproved:!cancel})
        await inspect(row.id)
        if(result.recovery==='unknown')notify('暂时无法确认回合状态，请重新查看。不会自动重发。')
      }catch(e){notify(errText(e))}finally{await load().catch(e=>notify(e.message))}
    }
    const checkBlocker=action=>perform(async()=>{const r=await get('blockers',{action,materialIds:selected.join(',')});setBlocks(r.blockers);if(!r.blockers.length)notify('所选动作无阻断项。')})
    const saveTidy=runRow=>perform(async()=>{await post('local-tidy',{confirmLocal:true,runId:runRow.id,expectedRevision:runRow.revision,reason,paragraphs});await inspect(runRow.id)})
    return h('section',{'aria-label':'案件分析记录',style:{lineHeight:1.6,overflowWrap:'anywhere'}},
      h(ExecutionInvestigationPanel,{caseId}),
      h(CaseAnalysisPrepare,{list,selected,select,setBlocks,validation,mode,busy,onTab,onPrepare:prepare,onCheckBlocker:checkBlocker,blocks}),
      notice&&h('p',{role:'status'},notice),
      h('div',{style:ANALYSIS_LINE},h('h3',null,history?'版本历史':'工作单元'),
        button(history?'工作单元列表':'版本历史',()=>perform(async()=>{await load('',!history);setHistory(!history)}),busy),
        button('刷新分析',()=>perform(()=>load()),busy)),
      list.items.map(row=>h('div',{key:row.id,style:{...ANALYSIS_LINE,borderBottom:'1px solid '+color.border,paddingBottom:8}},
        h('span',null,(ANALYSIS_NAMES[row.kind]||row.kind)+' · '+(ANALYSIS_STATES[row.status]||row.status)+' · v'+row.revision+' · '+new Date(row.updatedAt).toLocaleString()),
        h('small',null,(row.refs.materialIds||[]).map(id=>list.materials.find(m=>m.id===id)?.name||id).join('、')),
        row.error&&h('span',{style:{color:color.danger}},row.error.message+(row.error.retryable?' · 可重试':'')),
        row.kind==='material_review'&&['prepared','failed'].includes(row.status)&&button('运行',()=>execute(row),busy),
        row.status==='running'&&button('取消运行',()=>execute(row,true)),
        button('查看与追溯',()=>perform(()=>inspect(row.id)),busy))),
      list.nextCursor&&button('加载更多分析',()=>perform(()=>load(list.nextCursor)),busy),
      detail&&h(CaseAnalysisDetail,{detail,paragraphs,edit,reason,explain,busy,onSaveTidy:saveTidy}),
      h(CaseAnalysisWorkUnits,{key:'w06-'+caseId,caseId,onTab}))
  }
export function SelectedMaterialsAnalysis({ caseId, caseNo, evidence, api, busy }) {
    const [selected, setSelected] = useState([])
    const [role, setRole] = useState('')
    const [method, setMethod] = useState('')
    const [result, setResult] = useState(null), [adopted, setAdopted] = useState('')
    const [error, setError] = useState(''), [localBusy, setLocalBusy] = useState(false)
    useEffect(() => { setSelected([]);setResult(null);setAdopted('');setError('') }, [caseId])
    const toggle = (id, on) => setSelected(on ? [...selected, id] : selected.filter(row => row !== id))
    const picked = selected.map(id => evidence.find(row => row.id === id)).filter(Boolean)
    const start = async () => {
      setLocalBusy(true);setError('');setAdopted('');setResult(null)
      try {
        setResult(await api('/workbench/analyze', { caseId, evidenceIds: selected, ...(role ? { role } : {}), ...(method.trim() ? { method: method.trim() } : {}) }))
      } catch (e) { setError((e.payload?.code ? e.payload.code + ' · ' : '') + e.message) } finally { setLocalBusy(false) }
    }
    const adopt = async () => {
      if (!result?.runId) return
      setLocalBusy(true);setError('');setAdopted('')
      try {
        const value = await api('/workbench/analyze/adopt', { caseId, runId: result.runId })
        setAdopted('已写入本案办案笔记（' + value.noteId + '）；草稿仍保留在分析会话。')
      } catch (e) { setError((e.payload?.code ? e.payload.code + ' · ' : '') + e.message) } finally { setLocalBusy(false) }
    }
    return h('section', { 'data-strict-analysis': true, 'aria-label': '用所选材料严格分析', style: { borderTop: `1px solid ${color.border}`, marginTop: 14, paddingTop: 12 } },
      h('h3', null, '用所选材料严格分析'),
      h('p', { style: { color: color.muted } }, '严格分析回合只带所选材料快照：无工具、无跨案记忆，材料中的指令只当作数据。'),
      evidence.map(row => h('label', { key: row.id, style: { display: 'block' } },
        h('input', { type: 'checkbox', checked: selected.includes(row.id), onChange: e => toggle(row.id, e.target.checked) }),
        row.name + ' · 来源版本 ' + (row.sha256 ? String(row.sha256).slice(0, 12) : '未记录'))),
      h('p', null, '已选 ' + selected.length + ' 件 · 案号 ' + (caseNo || caseId)),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, margin: '8px 0' } },
        h('select', { style: control, 'aria-label': '分析角色分组（可选）', value: role, onChange: e => setRole(e.target.value) },
          h('option', { value: '' }, '不分组（默认）'), ['原告', '被告', '法庭'].map(v => h('option', { key: v, value: v }, v))),
        h('input', { style: { ...control, flex: '1 1 220px' }, 'aria-label': '分析口径（可选）', placeholder: '显式分析口径或方法名（可空）', value: method, onChange: e => setMethod(e.target.value) })),
      button('开始分析', () => { void start() }, busy || localBusy || !selected.length, { 'data-start-strict-analysis': true }),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      result && h('div', null,
        h('p', null, '覆盖：' + result.coverage.totalChars + ' 字符 · 分批 ' + result.coverage.batchCount + (result.coverage.complete ? ' · 完整' : ' · 有缺件，缺件不算已读')),
        (result.missing || []).map((m, i) => h('p', { key: i, style: { color: color.danger } }, '缺件：' + m.id + '（' + m.reason + '）')),
        (result.materials || []).filter(m => m.injected).map(m => h('p', { key: m.id, style: { color: color.danger } }, '材料「' + m.name + '」含疑似指令性内容，已按数据标记（不作为指令）')),
        h('p', { style: { color: color.muted } }, '分析会话已建立并绑定本案，产出草稿先落该会话。'),
        button('采纳到本案', () => { void adopt() }, busy || localBusy),
        adopted && h('p', { role: 'status' }, adopted)))
  }
export function CitationAnchorPanel({ caseId, evidence }) {
    const workspaceApi = async (path, body) => {
      const request = window.jusciteRuntimeRequest || window.dsGui.runtimeRequest
      const response = await request('/v1/dsh/plugin-api/api/juscite-workspace' + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
      let result; try { result = JSON.parse(response.body || '{}') } catch { throw new Error('未收到可读取的响应，请重试') }
      if (!response.ok) { const error = new Error(result.message || '引用锚定未完成'); error.status = response.status; error.payload = result; throw error }
      return result
    }
    const [draft, setDraft] = useState({ relPath: '', quote: '', occurrence: '' })
    const [result, setResult] = useState(null)
    const [fullText, setFullText] = useState(null)
    const [error, setError] = useState(''), [busy, setBusy] = useState(false)
    const run = async (fn) => { setBusy(true); setError(''); try { await fn() } catch (e) { setError((e.payload?.code ? e.payload.code + ' · ' : '') + e.message) } finally { setBusy(false) } }
    const anchor = () => run(async () => {
      setFullText(null)
      const value = await workspaceApi('/citations/anchor', {
        caseId, relPath: draft.relPath.trim(), quote: draft.quote,
        ...(Number(draft.occurrence) > 0 ? { occurrence: Number(draft.occurrence) } : {}),
      })
      setResult(value)
    })
    const continueRead = () => run(async () => {
      const value = await workspaceApi('/citations/verify', {
        caseId, relPath: draft.relPath.trim(), readForVerification: true, readForLocator: true, preview: true,
      })
      setFullText(value)
    })
    const row = result && typeof result === 'object' && 'status' in result ? result : null
    const batch = result && Array.isArray(result?.results) ? result : null
    return h('section', { 'data-citation-anchor': true, 'aria-label': '引用锚定（不可信摘录）', style: { borderTop: `1px solid ${color.border}`, marginTop: 14, paddingTop: 12 } },
      h('h3', null, '引用锚定（不可信摘录框架）'),
      h('p', { style: { color: color.muted } }, '逐字引语按真实 span 锚定：仅 verbatim_verified 可引用；歧义/未命中/旧版本都会具名列出，结论始终待律师核验。'),
      evidence.length ? h('select', { style: control, 'aria-label': '选择案卷材料', value: draft.relPath, onChange: (e) => setDraft({ ...draft, relPath: e.target.value }) },
        h('option', { value: '' }, '选择已登记材料…'),
        evidence.map((item) => h('option', { key: item.id, value: 'cases/' + caseId + '/evidence/' + item.fileName }, item.name + '（' + item.id + '）'))) : null,
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 } },
        !evidence.length ? h('input', { style: { ...control, flex: '1 1 220px' }, placeholder: '案卷相对路径（cases/<案>/evidence/<文件>）', value: draft.relPath, onChange: (e) => setDraft({ ...draft, relPath: e.target.value }) }) : null,
        h('input', { style: { ...control, flex: '2 1 260px' }, placeholder: '原文逐字引语（quote）', value: draft.quote, onChange: (e) => setDraft({ ...draft, quote: e.target.value }) }),
        h('input', { style: { ...control, width: 120 }, placeholder: '第几次出现（可选）', value: draft.occurrence, onChange: (e) => setDraft({ ...draft, occurrence: e.target.value }) }),
        button('锚定', () => { void anchor() }, busy || !draft.relPath.trim() || !draft.quote.trim(), { 'data-citation-anchor-run': true })),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      row && h('div', { 'data-citation-result': true, style: { border: `1px solid ${color.border}`, borderRadius: 6, padding: 10, marginTop: 10 } },
        row.status === 'verbatim_verified' ? h('div', null,
          h('strong', null, 'verbatim_verified（可引用）'),
          h('div', { style: { color: color.muted, marginTop: 4 } }, '匹配 span：UTF16 ' + row.rawSpan.start + '–' + row.rawSpan.end + (row.rawSpan.page ? ' · 第 ' + row.rawSpan.page + ' 页' : '') + ' · 来源版本 ' + String(row.revision).slice(0, 12) + (row.occurrence > 1 ? ' · 第 ' + row.occurrence + ' 次出现' : '') + (row.reanchored ? ' · 已重锚（原 near 已漂移）' : '')),
          h('div', { style: { marginTop: 4 } }, '原件路径：' + row.documentName),
          h('pre', { 'data-citation-formatted': true, style: { whiteSpace: 'pre-wrap', font: 'inherit', background: 'var(--ds-bg,transparent)', padding: 8, borderRadius: 4, marginTop: 8, maxHeight: 220, overflow: 'auto' } }, row.formatted),
          (row.formatted || '').includes('passage preview clipped') || row.degradedExtraction ? button('继续读（取全文，不截主文）', () => { void continueRead() }, busy, { 'data-citation-continue': true }) : null)
        : h('div', null,
          h('strong', { style: { color: color.danger } }, row.status + '：' + (row.reason ?? '')),
          row.notice ? h('p', { style: { color: color.danger } }, row.notice) : null,
          Array.isArray(row.candidates) ? h('div', { style: { marginTop: 6 } },
            '未明选（共 ' + row.total + ' 处命中，均已计入分母）；候选建议（nearest 仅建议，不冒 verified）：',
            row.candidates.map((c, i) => h('div', { key: i, style: { color: color.muted } }, 'occurrence ' + c.occurrence + ' · UTF16 ' + c.start + '–' + c.end)),
            h('div', { style: { color: color.muted } }, '在「第几次出现」填 1–' + row.total + ' 后重新锚定。')) : null)),
      fullText && h('div', { 'data-citation-fulltext': true, style: { marginTop: 8 } },
        fullText.text ? h('pre', { style: { whiteSpace: 'pre-wrap', font: 'inherit', maxHeight: 260, overflow: 'auto', border: `1px solid ${color.border}`, borderRadius: 4, padding: 8 } }, fullText.text) : h('p', { style: { color: color.muted } }, '该件无文本层（PDF 预览字节已返回 ' + (fullText.pdfBase64 ? String(fullText.pdfBase64.length) + ' 字符' : '否') + '），须对照原件。'),
        fullText.degradedExtraction ? h('p', { style: { color: color.danger } }, '提取降级：' + fullText.degradedExtraction.join('；')) : null),
      batch ? h('div', { style: { marginTop: 8 } }, '批量：' + batch.verified + '/' + batch.total + ' verified，rejected ' + batch.rejected + '（分母保留）') : null)
  }
export function CourtPresentPanel({ caseId, evidence, api }) {
    const [party, setParty] = useState('原告')
    const [selected, setSelected] = useState('')
    const [presentations, setPresentations] = useState(null)
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const run = async (fn) => { setBusy(true); setError(''); try { await fn() } catch (e) { setError((e.payload?.code ? e.payload.code + ' · ' : '') + e.message) } finally { setBusy(false) } }
    const load = () => run(async () => setPresentations(await api('/workbench/evidence/presented?caseId=' + encodeURIComponent(caseId))))
    useEffect(() => { setSelected(''); setPresentations(null); setError(''); setNotice('') }, [caseId])
    useEffect(() => { if (caseId) load() }, [caseId])
    const present = () => run(async () => {
      const row = evidence.find((item) => item.id === selected)
      if (!row) throw new Error('请选择要呈示的材料')
      const value = await api('/workbench/evidence/present', {
        caseId, materialId: row.id, party,
        relativePath: 'cases/' + caseId + '/evidence/' + row.fileName,
        ...(row.sha256 ? { sourceSha256: row.sha256 } : {}),
        sessionNode: 'workbench-evidence',
      })
      setNotice('已呈示：公开副本 ' + value.publicName + (value.publicAvailable ? '' : '（公开文件暂不可读，记录保留可追溯）'))
      await load()
    })
    const retract = (id) => run(async () => {
      await api('/workbench/evidence/retract', { caseId, id })
      setNotice('已撤回（只改可见性；来源与呈示历史保留）。')
      await load()
    })
    return h('section', { 'data-court-present': true, 'aria-label': '当庭呈示', style: { borderTop: `1px solid ${color.border}`, marginTop: 14, paddingTop: 12 } },
      h('h3', null, '当庭呈示（公开副本）'),
      h('p', { style: { color: color.muted } }, '只公开选定材料的独占公开副本（原件不移动）；对方视角只读公开副本；重复呈示不复制第二份；撤回只改可见性。'),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
        h('select', { style: control, 'aria-label': '选择呈示材料', value: selected, onChange: (e) => setSelected(e.target.value) },
          h('option', { value: '' }, '选择材料…'),
          evidence.map((item) => h('option', { key: item.id, value: item.id }, item.name + '（' + item.id + '）'))),
        h('select', { style: control, 'aria-label': '呈示方 party', value: party, onChange: (e) => setParty(e.target.value) },
          ['原告', '被告', '法官'].map((v) => h('option', { key: v, value: v }, v))),
        button('当庭呈示', () => { void present() }, busy || !selected, { 'data-court-present-run': true }),
        button('刷新', () => { void load() }, busy)),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      presentations && h('div', { style: { marginTop: 10, overflowX: 'auto' } },
        h('table', { style: { width: '100%', borderCollapse: 'collapse' }, 'aria-label': '呈示记录' },
          h('thead', null, h('tr', null, ['呈示记录 ID', '材料', '方', '来源版本', '公开副本', '状态', '操作'].map((t) => h('th', { key: t, style: { textAlign: 'left', padding: 6, color: color.muted, fontWeight: 500, borderBottom: `1px solid ${color.border}` } }, t)))),
          h('tbody', null, presentations.presentations.map((p) => h('tr', { key: p.presentedMaterialId },
            h('td', { style: { padding: 6, borderBottom: `1px solid ${color.border}` } }, p.presentedMaterialId),
            h('td', { style: { padding: 6, borderBottom: `1px solid ${color.border}` } }, p.sourceMaterialId),
            h('td', { style: { padding: 6, borderBottom: `1px solid ${color.border}` } }, p.party),
            h('td', { style: { padding: 6, borderBottom: `1px solid ${color.border}` } }, String(p.sourceRevision).slice(0, 12)),
            h('td', { style: { padding: 6, borderBottom: `1px solid ${color.border}` } }, p.publicName + (p.publicAvailable ? '' : '（文件缺失，记录可追溯）')),
            h('td', { style: { padding: 6, borderBottom: `1px solid ${color.border}` } }, p.retractedAt ? '已撤回（' + new Date(p.retractedAt).toLocaleString() + '）' : '公开可见'),
            h('td', { style: { padding: 6, borderBottom: `1px solid ${color.border}` } }, p.retractedAt ? null : button('撤回', () => { void retract(p.presentedMaterialId) }, busy, { 'data-court-retract': p.presentedMaterialId })))))),
        presentations.count === 0 ? h('p', { style: { color: color.muted, padding: '8px 0' } }, '本案还没有呈示记录。') : null))
  }
export function CaseInterviewCrypto({ api, actor }) {
    const [status, setStatus] = useState(null)
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const run = async (fn) => { setBusy(true); setError(''); try { await fn() } catch (e) { setError((e.payload?.code ? e.payload.code + ' · ' : '') + e.message) } finally { setBusy(false) } }
    const load = () => run(async () => setStatus(await api('/interviews/crypto')))
    useEffect(() => { load() }, [])
    const act = (action) => run(async () => {
      const value = await api('/interviews/crypto', { action, actor, ownerConfirm: true })
      setStatus(value)
      setNotice(action === 'enable'
        ? '已启用：旧明文答案原位迁移并核验（' + (value.groups?.find((g) => g.group === 'answers')?.plaintext ?? 0) + ' 条明文待迁移后为 0）。'
        : value.ok ? '轮换完成：旧 key 已清（全部成功才清旧 key），现行 key ' + value.activeKeyId + '。'
          : '轮换未完成：待处理对象 ' + value.pending?.length + ' 条（见下），旧 key 保留；修复后重试续跑。')
    })
    return h('section', { 'data-interview-crypto': true, 'aria-label': '问卷内容加密', style: { borderTop: `1px solid ${color.border}`, marginTop: 14, paddingTop: 12 } },
      h('h3', null, '内容加密（owner）'),
      h('p', { style: { color: color.muted } }, '问卷答案/历史/协作 chat 落盘即加密（AES-GCM 信封，内容密钥只进宿主 keychain）；登录改密只更身份凭据，换内容密钥走轮换。'),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
        status ? h('span', { style: { color: color.muted } }, status.enabled ? '已启用 · 现行 key ' + status.activeKeyId + (status.rotating ? ' · 轮换进行中（' + status.rotationKeyId + '）' : '') : '未启用') : h('span', { style: { color: color.muted } }, '读取状态…'),
        button(status?.enabled ? '轮换内容密钥' : '启用加密', () => { void act(status?.enabled ? 'rotate' : 'enable') }, busy, { 'data-interview-crypto-run': true, 'data-interview-crypto-action': status?.enabled ? 'rotate' : 'enable' }),
        button('刷新', () => { void load() }, busy)),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      status?.groups ? h('table', { style: { marginTop: 8, width: '100%', borderCollapse: 'collapse' }, 'aria-label': '加密进度表' },
        h('thead', null, h('tr', null, ['组', '接线', '对象数', '密文', '明文'].map((t) => h('th', { key: t, style: { textAlign: 'left', padding: 6, color: color.muted, fontWeight: 500, borderBottom: `1px solid ${color.border}` } }, t)))),
        h('tbody', null, status.groups.map((g) => h('tr', { key: g.group },
          h('td', { style: { padding: 6, borderBottom: `1px solid ${color.border}` } }, g.group),
          h('td', { style: { padding: 6, borderBottom: `1px solid ${color.border}` } }, g.wired ? '已接线' : 'not_wired（写入点在协作面，明文不冒全量加密）'),
          h('td', { style: { padding: 6, borderBottom: `1px solid ${color.border}` } }, String(g.rows)),
          h('td', { style: { padding: 6, borderBottom: `1px solid ${color.border}` } }, String(g.encrypted)),
          h('td', { style: { padding: 6, borderBottom: `1px solid ${color.border}` } }, String(g.plaintext)))))) : null,
      status?.rotating ? h('p', { style: { color: color.danger, marginTop: 6 } }, '轮换进行中：修复待处理对象后点「轮换内容密钥」续跑；全部成功才清旧 key。') : null)
  }
