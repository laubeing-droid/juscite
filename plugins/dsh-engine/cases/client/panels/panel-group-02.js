/* Extracted panel module: panel-group-02.js */
import { CaseOcr } from './case-ocr.js'
import { CleanPage, itemStatusNames } from './panel-group-01.js'
import { WAPI, api, button, color, control, h, ocrText, useEffect, useRef, useState } from './shared-ui.js'

function MaterialJobsPanel({source,wcall}){
    const [jobs,setJobs]=useState([]),[chosen,select]=useState([]),[notice,say]=useState(''),[busy,wait]=useState(false)
    const seq=useRef(0),[tick,reload]=useState(0)
    const call=(action,body={})=>wcall('/material-jobs/'+action,{caseId:source.caseId,sourceId:source.id,...body})
    useEffect(()=>{
      const current=++seq.current
      let timer
      const refresh=async()=>{
        try{
          const value=await call('list')
          if(seq.current!==current)return
          const matching=value.jobs.filter(job=>job.caseId===source.caseId&&job.volumes.every(v=>source.items.some(i=>i.materialId===v.materialId)))
          setJobs(matching)
          if(matching.some(j=>['queued','running','pausing','cancelling'].includes(j.state)))timer=setTimeout(refresh,1000)
        }catch(error){if(seq.current===current)say(error.message)}
      }
      refresh()
      return ()=>{seq.current++;clearTimeout(timer)}
    },[source.id,tick])
    const act=async(action,body={})=>{
      wait(true)
      try{
        const result=await call(action,body)
        say(result.reused?'已找到同版作业，请核对阶段结果。':'操作已受理。')
      }catch(error){say(error.message)}finally{wait(false);reload(n=>n+1)}
    }
    const choices=source.items.filter(i=>i.path&&i.revision&&['done','partial'].includes(i.status))
    const statuses={partial:'部分完成',failed:'失败',interrupted:'中断待恢复',queued:'排队',running:'执行中',paused:'已暂停',cancelled:'已取消',done:'完成'}
    return h('section',{'aria-label':'材料作业'},h('h3',null,'材料作业'),
      h('p',null,'本机摘要保留样本，未显示行未审。所有合计按源工作表各列的数值单元格计算，含隐藏行；跳过空白与首行文本表头。公式、错误或混合列不推算总额。未开启模型，不代表全案已审。'),
      choices.map(i=>h('div',{key:i.materialId},h('label',null,
        h('input',{type:'checkbox',checked:chosen.includes(i.materialId),onChange:e=>select(e.target.checked?[...chosen,i.materialId]:chosen.filter(id=>id!==i.materialId))}),i.name),
        i.extension==='.pdf'&&h(CleanPage,{item:i,call,key:i.revision}))),
      button('本机分件提取与表格核算',()=>act('extract',{materialIds:chosen,overrides:{table:true}}),busy||!chosen.length),
      button('刷新作业',()=>reload(n=>n+1),busy),
      h('p',{role:'status'},notice),
      jobs.map(job=>{
        const action=(label,name,body={})=>button(label,()=>act(name,{taskId:job.taskId,...body}),busy)
        return h('details',{key:job.taskId},h('summary',null,(statuses[job.state]||job.state)+' · '+job.createdAt+' · '+job.taskId),
          ['queued','running'].includes(job.state)&&action('暂停','pause'),
          ['queued','running','paused','pausing','interrupted'].includes(job.state)&&action('取消','cancel'),
          ['paused','interrupted','partial','failed'].includes(job.state)&&action('本机恢复未完成项','resume'),
          job.error&&h('p',null,job.error),
          job.items.map(item=>h('article',{key:item.materialId},h('b',null,item.name),
            item.state==='failed'&&action('仅重试本件失败页','recover-failed-pages',{materialId:item.materialId}),
            !['queued','running','cancelled','pausing','cancelling'].includes(job.state)&&action('重新读取原件','resume',{materialId:item.materialId,force:true}),
            item.pages.map(row=>{
              const c=row.table?.coverage
              return h('div',{key:row.page},
                h('p',null,'第 '+row.page+' 页 · '+({local:'提取',ocr:'识别',model:'页卡'}[row.phase]||'排队')+' · '+(statuses[row.state]||row.state)+' · '+row.attempts+' 次 · '+(row.error==='material_model_unavailable'?'未生成模型页卡':row.error||'')),
                c&&h('div',null,
                  h('p',null,'版本 '+row.revision+' · 头 '+c.headRows+' / 尾 '+c.tailRows+' / 关键词 '+c.keywordRows+' · 未显示 '+c.skippedRows+' 行 · 已截 '+c.clippedRows+' 行 · 字符 '+c.charBudgetUsed+'/'+c.budget),
                  c.lateKeywordRows>0&&h('p',{role:'alert'},'截断区含关键词 '+c.lateKeywordRows+' 行。请回原表核对，如 '+c.lateExamples.join('、')),
                  c.sheets.map(s=>h('section',{key:s.name},h('b',null,s.name+' '+(s.range||'空表')),
                    s.totals?.map(v=>h('p',{key:v.column},v.column+' 列 · '+(v.total===undefined?'含非数值或公式，未合计':'原表合计 '+v.total+'（'+v.count+' 项） · 样本 '+v.sample+'（'+v.sampled+' 项）'))))),
                  h('pre',{style:ocrText},row.table.digest)))
            }))))
      }))
  }
async function execDocs(caseId,body){
    const response=await (window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-docs/source-versions','POST',JSON.stringify({caseId,wiki_id:'@execution',...body}))
    const row=JSON.parse(response.body)
    if(!response.ok)throw Error(row.code||row.message||'无法访问主文原件')
    return row
  }
const readBase64File=file=>new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(r.result.split(',')[1]);r.onerror=()=>no(r.error);r.readAsDataURL(file)})
function ExecutionFields({files,form,edit,choose}){
    const field=(key,label,type)=>h('label',{style:{display:'grid',gap:6}},label,Array.isArray(type)?
      h('select',{style:control,'aria-label':label,value:form[key]||'',onChange:e=>{
        const value=e.target.value
        if(key==='judgment_doc_fid')choose({id:form.id,revision:form.revision,exec_case_no:form.exec_case_no,wiki_id:'@execution',judgment_doc_fid:value,judgment_revision:files.find(r=>r.documentId===value)?.revision})
        else edit({...form,[key]:value})
      }},h('option',{value:''},'请选择'),type.map(([id,text])=>h('option',{key:id,value:id},text))):
      h('input',{style:control,'aria-label':label,type:type||'text',value:form[key]??'',onChange:e=>edit({...form,[key]:e.target.value})}))
    return h('div',null,
      h('div',{style:{display:'grid',gap:10,gridTemplateColumns:'repeat(auto-fit,minmax(160px,1fr))'}},
        field('judgment_doc_fid','主文原件',files.map(r=>[r.documentId,r.filename+' v'+r.revision+' · '+r.documentId])),
        field('exec_case_no','执行案号'),field('holding_locator','主文定位或摘录'),field('principal_yuan','执行本金（元）'),field('fee_yuan','执行费用（元）'),field('paid_cents','已付款（分）'),
        field('annual_rate_percent','执行年利率（%）'),field('confirmed_source','确认依据'),field('start_date','计息起日','date'),field('cutoff_date','截点','date'),
        field('year_days','年日数',[['actual','实际年日数'],['365','365'],['360','360']]),field('date_inclusion','首尾口径',[['both','含首尾'],['start','仅含首'],['neither','均不含']])),
      h('p',null,'抵充顺序',...['fees_first','principal_first'].map((value,i)=>h('label',{key:value},
        h('input',{type:'radio',checked:form.deduction_order===value,onChange:()=>edit({...form,deduction_order:value})}),i?'先本息费':'先费息本'))))
  }
export function ExecutionPanel({caseId,navigate}){
    const [state,set]=useState(),[form,edit]=useState({}),[error,fail]=useState(''),[pending,mark]=useState([]),[result,show]=useState(),[busy,lock]=useState(false)
    const run=async fn=>{lock(true);fail('');show(null);try{await fn()}catch(e){fail(e.message)}finally{lock(false)}}
    const load=async()=>{
      const rows=await api('/execution/list?caseId='+encodeURIComponent(caseId))
      const {items}=await execDocs(caseId,{action:'list'})
      set({...rows,files:items.filter(r=>r.source_kind==='original')})
    }
    const choose=row=>{edit(row);mark([]);show(null)}
    const base={caseId,caseRevision:state?.caseRevision}
    const command=(t,fn)=>button(t,()=>run(fn),busy)
    const uploadDoc=e=>{
      const file=e.target.files[0];if(!file)return;e.target.value=''
      run(async()=>{
        if(file.size>10*1024*1024)throw Error('主文原件超过 10 MiB')
        const row=await execDocs(caseId,{action:'write',source_kind:'original',filename:file.name,content:await readBase64File(file)})
        await load();choose({wiki_id:'@execution',judgment_doc_fid:row.documentId,judgment_revision:row.revision})
      })
    }
    return h('section',{style:{margin:'16px 0'}},button('本案财务',()=>navigate('juscite-revenue',{caseId})),
      command('执行案号与主文',load),error&&h('p',{role:'alert'},error),
      state&&h('fieldset',{style:{minWidth:0,border:'1px solid var(--ds-border)'},disabled:busy},
        h('legend',null,'执行字段 · 按案号分别核对'),
        state.items.map(r=>h('div',{key:r.id,className:'actions'},r.exec_case_no+' · '+r.holding_locator+' · 截至 '+r.cutoff_date+' · 已付 '+r.paid_cents+' 分',
          button('修订案号',()=>choose(r)),command('计算 '+r.exec_case_no,async()=>show((await api('/execution/calculate',{...base,id:r.id,expectedRevision:r.revision})).result)))),
        result&&h('div',null,'余额 '+result.total_yuan+' 元，计 '+result.days+' 天',result.breakdown.map(r=>h('p',{key:r.from},r.from+' 至 '+r.to+' · '+r.days+' / '+r.basis+' 天 · '+r.interest_yuan+' 元 · '+r.rate_source))),
        h('div',{className:'actions'},button('新案号',()=>choose({})),
          h('label',null,'导入主文（TXT 或 MD 可预填）',h('input',{type:'file',onChange:uploadDoc})),
          command('解析主文候选',async()=>{const parsed=await api('/execution/parse',{...form,...base});edit({...form,...parsed.candidates});mark(parsed.pending)})),
        pending.length>0&&h('p',null,'待核 '+pending.map(k=>({principal_yuan:'本金',annual_rate_percent:'年利率',deduction_order:'抵充顺序'})[k]).join('、')),
        h(ExecutionFields,{files:state.files,form,edit,choose}),
        command('已核对主文并保存',async()=>{await api('/execution/save',{...form,...base,expectedRevision:form.revision||0,confirmed:true});choose({});await load()})))
  }
async function wcall(path, body) {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(WAPI + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    let result
    try { result = JSON.parse(response.body || '{}') } catch { throw new Error('未收到可读取的响应，请重试') }
    if (!response.ok) { const e = new Error(typeof result.error === 'string' ? result.error : result.error?.message || result.message || '操作未完成'); e.payload = result; e.status = response.status; throw e }
    return result
  }
async function pickLocalPaths(event) {
    const files = [...(event.target.files ?? [])]
    if (!files.length) return null
    const picked = []
    for (const file of files) { const localPath = await window.dsGui.getLocalFilePath(file); if (localPath) picked.push(localPath) }
    if (!picked.length) throw new Error('无法取得所选文件的本机路径，请在桌面应用中选择')
    return picked
  }
const RETRYABLE_ITEM = ['failed', 'partial', 'rejected', 'cancelled', 'interrupted']
function MaterialJobItems({ job, busy, onRetryOne }) {
    return h('div', null,
      h('p', { style: { color: color.muted, margin: '8px 0 4px' } }, `作业 ${job.id} · ${itemStatusNames[job.status] || job.status} · 第 ${job.attempt} 轮 · ${job.message || ''}`),
      h('ul', { style: { listStyle: 'none', margin: 0, padding: 0 } }, job.items.map((item) => {
        const fail = RETRYABLE_ITEM.includes(item.status)
        return h('li', { key: item.materialId, style: { borderBottom: `1px solid ${color.border}`, padding: '6px 0' } },
          h('span', null, `${item.name} · ${itemStatusNames[item.status] || item.status}${item.cached ? '（缓存复用）' : ''}`),
          h('span', { style: { color: color.muted } }, ` · 覆盖 ${(item.pages || []).filter((row) => row.source === 'text-layer' || row.source === 'ocr').length}/${(item.pages || []).length} 页${(item.missing || []).length ? ` · 缺页 ${item.missing.join('、')}` : ''}${item.encryption && item.encryption.state !== 'none' ? ` · 加密：${item.encryption.state}${item.encryption.reason ? '（' + item.encryption.reason + '）' : ''}` : ''}`),
          fail && h('div', { style: { color: color.danger } }, item.error?.message || itemStatusNames[item.status]),
          fail && button('单件重识别', () => onRetryOne(item.materialId), busy, { 'aria-label': '重识别 ' + item.name }))
      })))
  }
export function CaseMaterialJobs({ caseId }) {
    const [ocrList, setOcrList] = useState(null), [registry, setRegistry] = useState(true), [paths, setPaths] = useState([]), [folder, setFolder] = useState('')
    const [job, setJob] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const pollRef = useRef(null), seqRef = useRef(0)
    const stopPoll = () => { if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null } }
    const poll = (jobId) => {
      stopPoll(); const seq = ++seqRef.current
      pollRef.current = setInterval(async () => {
        try {
          const value = await wcall('/materials/job?id=' + encodeURIComponent(jobId) + '&caseId=' + encodeURIComponent(caseId))
          if (seq !== seqRef.current || value.job?.caseId !== caseId || value.job.id !== jobId) return
          setJob(value.job); if (!['queued', 'running'].includes(value.job.status)) stopPoll()
        } catch { /* 轮询失败保留上次状态，下轮再试 */ }
      }, 1500)
    }
    useEffect(() => { // 跨案切换：作废旧轮询与本页状态
      seqRef.current += 1; stopPoll(); setJob(null); setPaths([]); setError(''); setNotice('')
      let active = true
      wcall('/materials/jobs?caseId=' + encodeURIComponent(caseId)).then((value) => {
        if (!active) return
        setOcrList({ caseId, ...value })
        const latest = (value.jobs || []).find(row => row.caseId === caseId)
        if (latest) { setJob(latest); if (['queued', 'running'].includes(latest.status)) poll(latest.id) }
      }).catch(() => { /* 作业面不可用不影响证据材料区其他功能 */ })
      return () => { active = false; seqRef.current++; stopPoll() }
    }, [caseId])
    useEffect(() => () => stopPoll(), [])
    const run = async (fn) => { setBusy(true); setError(''); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }
    const pickFiles = async (event) => { try { const picked = await pickLocalPaths(event); if (picked) { setPaths(picked); setError('') } } catch (e) { setError(e.message) } }
    const jobOp = (path, body, msg, watch) => run(async () => {
      const value = await wcall(path, body); setJob(value.job)
      if (msg) setNotice(typeof msg === 'function' ? msg(value) : msg)
      if (watch) poll(value.job.id)
    })
    const start = () => jobOp('/materials/jobs', { caseId, ...(registry ? { storage: 'registry' } : {}), ...(paths.length ? { paths } : { directories: folder.trim() ? [folder.trim()] : [] }) }, v => v.reused ? '同批材料已在作业中，复用原作业。' : '材料作业已提交。', true)
    const refresh = () => run(async () => {
      const scan = (await wcall('/materials/refresh', { caseId, ...(folder.trim() ? { root: folder.trim() } : {}) })).scan || {}
      setNotice(`扫描完成：新增 ${scan.added ?? 0} · 更新 ${scan.updated ?? 0} · 移动 ${scan.moved ?? 0} · 删除 ${scan.deleted ?? 0}` + ((scan.warnings || []).length ? ` · 警告 ${(scan.warnings).length} 条（见明细）` : ''))
    })
    const relink = () => run(async () => {
      if (!folder.trim()) throw new Error('请先在目录框填写新的本机案件目录')
      const value = await wcall('/materials/relink', { caseId, newRoot: folder.trim() })
      setNotice(`已重链到 ${value.caseRoot}；登记材料 ${value.materials} 份。`)
    })
    return h('section', { 'data-material-jobs': true, 'aria-label': '材料解析作业', style: { borderTop: `1px solid ${color.border}`, marginTop: 14, paddingTop: 14 } },
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
        h('label', { style: control }, '选材料文件 ', h('input', { type: 'file', multiple: true, style: { maxWidth: 220 }, onChange: pickFiles, 'aria-label': '选择本机材料文件' })),
        h('input', { value: folder, onChange: (e) => setFolder(e.target.value), placeholder: '或明确本机材料目录（绝对路径）', 'aria-label': '本机材料目录', style: { ...control, flex: '1 1 220px' } }),
        h('label', null, h('input', { type: 'checkbox', checked: registry, onChange: e => setRegistry(e.target.checked) }), '现案卷文件区（取消勾选使用旧案卷路径）'),
        button('开始解析', start, busy || (!paths.length && !folder.trim()), { 'aria-label': '开始材料解析' }),
        button('暂停取消', () => job && jobOp('/materials/cancel', { id: job.id }, '已请求取消；已完成材料保留。'), busy || !job || !['queued', 'running'].includes(job.status)),
        button('重试失败', () => job && jobOp('/materials/retry', { id: job.id }, '失败/缺页件已重新排队；成功件直接复用缓存。', true), busy || !job),
        button('刷新扫描', refresh, busy), button('重链目录', relink, busy || !folder.trim())),
      job?.caseId === caseId && ['completed', 'partial'].includes(job.status) && h(MaterialJobsPanel, { key: job.id, source: job, wcall }),
      h(CaseOcr, { key: caseId, caseId, wcall, initial: ocrList?.caseId === caseId ? ocrList : null }),
      paths.length > 0 && h('p', { style: { color: color.muted, margin: '6px 0 0' } }, `已选 ${paths.length} 件：${paths.map(v => String(v).split(/[\\/]/).at(-1)).join('、')}`),
      error && h('p', { role: 'alert', style: { color: color.danger, margin: '6px 0 0' } }, error),
      notice && h('p', { role: 'status', style: { color: color.muted, margin: '6px 0 0' } }, notice),
      job && h(MaterialJobItems, { job, busy, onRetryOne: id => job && jobOp('/materials/retry', { id: job.id, materialId: id }, '', true) }))
  }
export const CASE_ACTION_ROUTES = [
    ['files', '证据材料', 'juscite-cases-workbench', true],
    ['tasks', '关联待办', 'butler-tasks', true],
    ['analysis', '阅卷动作', 'juscite-cases-workbench', false],
    ['prosecution', '举证动作', 'juscite-cases-workbench', false],
    ['cross-exam', '质证动作', 'juscite-cases-workbench', false],
    ['documents', '文书起草', 'docs-writing', true],
    ['contracts', '合同审查', 'case-nonlit', true],
  ]
