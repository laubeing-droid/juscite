import React from 'react'
const {createElement:h,useState,useEffect,useCallback}=React
const base='/v1/dsh/plugin-api/api/juscite-workspace/'
async function call(path,body){
  const r=await (window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)(base+path,body===undefined?'GET':'POST',body===undefined?undefined:JSON.stringify(body))
  let value
  try{value=JSON.parse(r.body)}catch{value={}}
  if(!r.ok||value.ok===false){
    const code=value.code?`（${value.code}）`:''
    throw Object.assign(new Error((value.error||value.message||'请求未完成')+code),{code:value.code,status:r.status,data:value})
  }
  return value
}
const page={padding:20,height:'100%',overflow:'auto',color:'var(--ds-text)'}
const box={border:'1px solid var(--ds-border)',borderRadius:8,padding:14,marginBlock:12}
const row={display:'flex',gap:8,flexWrap:'wrap',alignItems:'center',marginBlock:6}
const btn={padding:'6px 12px',borderRadius:6,border:'1px solid var(--ds-border)',background:'var(--ds-surface-card)',color:'var(--ds-text)',cursor:'pointer'}
const input={padding:6,borderRadius:6,border:'1px solid var(--ds-border)',background:'var(--ds-surface-card)',color:'var(--ds-text)'}
const area={...input,width:'100%',minHeight:60,fontFamily:'monospace'}
function saveJson(name,data){
  const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'})
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)
}
function parseEntries(text,action){
  const entries=[]
  for(const raw of String(text||'').split('\n')){
    const line=raw.trim();if(!line)continue
    const [from,to]=line.split(/\s*(?:->|→)\s*/)
    const item={path:from}
    if(to!==undefined)item.to=to
    entries.push(item)
  }
  return entries
}
const wait=ms=>new Promise(r=>setTimeout(r,ms))

export function FileOrganizerPage(){
  const [cases,setCases]=useState([]),[caseId,setCaseId]=useState('')
  const [rootToken,setRootToken]=useState(''),[status,setStatus]=useState(''),[busy,setBusy]=useState(false)
  // 整理区
  const [action,setAction]=useState('move'),[entryText,setEntryText]=useState('')
  const [plan,setPlan]=useState(null),[confirmToken,setConfirmToken]=useState(''),[run,setRun]=useState(null)
  // 批量搬删区
  const [op,setOp]=useState('copy'),[batchText,setBatchText]=useState(''),[batchResult,setBatchResult]=useState(null)
  // 指纹区
  const [digestPath,setDigestPath]=useState(''),[comparePath,setComparePath]=useState(''),[digest,setDigest]=useState(null)
  // 改名区
  const [renameBatch,setRenameBatch]=useState(null),[renameResult,setRenameResult]=useState(null)
  // 验证码区
  const [captchaId,setCaptchaId]=useState(''),[captcha,setCaptcha]=useState(null),[captchaAnswer,setCaptchaAnswer]=useState('')

  useEffect(()=>{
    call('file-actions').then(v=>setCases(v.cases||[])).catch(e=>setStatus(e.message))
  },[])
  const work=useCallback(async(label,fn)=>{
    setBusy(true);setStatus('')
    try{await fn();setStatus(label+'完成')}
    catch(error){setStatus(label+'未完成：'+e(error))}
    finally{setBusy(false)}
  },[])
  const e=(error)=>error?.message||String(error)

  async function bindRoot(){
    await work('绑定案卷根',async()=>{
      const out=await call('file-actions/bind-root',{caseId})
      setRootToken(out.rootToken);setPlan(null);setConfirmToken('');setRun(null);setBatchResult(null);setDigest(null);setRenameBatch(null);setRenameResult(null)
    })
  }
  async function doPlan(){
    await work('预演',async()=>{
      const out=await call('file-actions/plan',{root_token:rootToken,action,entries:parseEntries(entryText,action)})
      setPlan(out);setConfirmToken('');setRun(null)
    })
  }
  async function doConfirm(){
    await work('确认预演',async()=>{
      const out=await call('file-actions/confirm',{root_token:rootToken,plan_token:plan.planToken,skip:false})
      setConfirmToken(out.confirmToken)
    })
  }
  async function doExecute(){
    await work('执行整理',async()=>{
      const started=await call('file-actions/execute',{root_token:rootToken,plan_token:plan.planToken,confirm_token:confirmToken})
      let latest=null
      for(let i=0;i<200;i++){
        const r=await call('file-actions/status',{root_token:rootToken,run_id:started.runId})
        latest=r.run
        if(r.run.status!=='running')break
        await wait(120)
      }
      setRun(latest)
    })
  }
  async function doCancel(){
    await work('取消整理',async()=>{const out=await call('file-actions/cancel',{root_token:rootToken});setRun(out.run)})
  }
  async function doBatch(){
    await work('批量搬删',async()=>{
      const items=parseEntries(batchText,op).map(({path,to})=>({from:path,...(to!==undefined?{to}:{})}))
      const out=await call('file-actions/batch',{root_token:rootToken,op,items})
      setBatchResult(out.result)
    })
  }
  async function doDigest(compare){
    await work(compare?'对比指纹':'计算指纹',async()=>{
      const body={caseId,path:digestPath,...(compare?{comparePath}:{})}
      setDigest(await call('file-digest',body))
    })
  }
  async function doRenameCreate(){
    await work('生成改名候选',async()=>{
      const out=await call('rename-batches',{caseId})
      setRenameBatch(out.batch);setRenameResult(null)
    })
  }
  async function doRenameConfirm(){await work('确认改名批次',async()=>setRenameBatch((await call('rename-batches/confirm',{id:renameBatch.id,confirm:true})).batch))}
  async function doRenameApply(undo){
    await work(undo?'撤销改名':'应用改名',async()=>setRenameResult(await call('rename-batches/apply',{id:renameBatch.id,undo:undo===true})))
    try{setRenameBatch((await call('rename-batches/get?id='+encodeURIComponent(renameBatch.id))).batch)}catch(_){}
  }
  async function loadCaptcha(){await work('读取验证码任务',async()=>setCaptcha((await call('material-jobs/captcha?id='+encodeURIComponent(captchaId))).task))}
  async function answerCaptcha(){
    await work('提交验证码',async()=>{
      const out=await call('material-jobs/captcha/answer',{id:captcha.id,answer:captchaAnswer})
      setCaptcha(out.task);setCaptchaAnswer('')
    })
  }
  const field=v=>v?.value===null||v?.value===undefined?(v?.reason?`未读到（${v.reason}）`:'未读到'):`${v.value}（第${v.sourcePage??'?'}页：${v.quote||''}）`

  return h('section',{style:page,'data-file-organizer':''},
    h('h1',null,'案卷文件整理与安全边界'),
    h('p',{style:{color:'var(--ds-text-muted)'}},'所有操作限定在已绑定案卷根内；登记在册的原件只读；预演确认后才落盘；回收副本在 .workspace-sync-backup/.trash（未进系统回收站）。'),
    h('div',{style:row},
      h('label',null,'案件 ',h('select',{style:input,value:caseId,onChange:event=>setCaseId(event.target.value)},
        h('option',{value:''},'请选择'),...cases.map(c=>h('option',{key:c.id,value:c.id},c.title||c.id)))),
      h('button',{type:'button',style:btn,disabled:busy||!caseId,onClick:bindRoot},'绑定案卷根'),
      rootToken&&h('span',{'data-root-bound':'true'},'已绑定根（root_token 短时有效）')),
    status&&h('p',{role:'status'},status),

    h('div',{style:box,'data-organizer-plan':''},h('h2',null,'两段式整理'),
      h('div',{style:row},
        h('select',{style:input,value:action,onChange:event=>setAction(event.target.value),'aria-label':'整理动作'},
          ...['move','copy','mkdir','trash'].map(a=>h('option',{key:a,value:a},a))),
        h('span',null,'每行一条：path 或 path → to')),
      h('textarea',{style:area,value:entryText,placeholder:'草稿.txt → 归档/草稿.txt',onChange:event=>setEntryText(event.target.value),'aria-label':'整理条目'}),
      h('div',{style:row},
        h('button',{type:'button',style:btn,disabled:busy||!rootToken,onClick:doPlan},'预演（只读）'),
        h('button',{type:'button',style:btn,disabled:busy||!plan||Boolean(confirmToken),onClick:doConfirm},'确认预演清单'),
        h('button',{type:'button',style:btn,disabled:busy||!confirmToken,onClick:doExecute},'执行整理'),
        h('button',{type:'button',style:btn,disabled:busy||!plan,onClick:doCancel},'取消运行中任务'),
        run&&h('button',{type:'button',style:btn,onClick:()=>saveJson('整理结果-'+run.id+'.json',run)},'下载结果清单')),
      plan&&h('div',{style:{marginTop:8}},
        h('p',null,`预演 ${plan.action}：可做 ${plan.planned} 项，跳过 ${plan.skipped.length} 项${plan.dropped?`，超限丢弃 ${plan.dropped} 项`:''}${plan.truncated?'（目录体积统计为下限）':''}`),
        h('ul',null,plan.entries.map((it,i)=>h('li',{key:i},[it.path,it.to].filter(Boolean).join(' → ')))),
        plan.skipped.length>0&&h('div',null,'做不了的：',h('ul',null,plan.skipped.map((s,i)=>h('li',{key:i},s.name+'：'+s.why)))),
        h('p',{style:{color:'var(--ds-text-muted)'}},'state_digest 指纹：'+plan.state_digest)),
      run&&h('div',{'data-run-status':run.status},
        h('strong',null,'执行状态：'+run.status),
        run.error&&h('p',{role:'alert'},run.error),
        run.result&&h('div',null,
          h('p',null,'已完成：',(run.result.done||[]).join('；')||'无'),
          h('p',null,'回收/备份说明：未进系统回收站；回收副本位于案卷根 .workspace-sync-backup/.trash，可用文件管理器打开与拖回。'),
          (run.result.failed||[]).length>0&&h('p',null,'未做成：'+run.result.failed.map(f=>f.name+'：'+f.why).join('；')),
          (run.result.skipped||[]).length>0&&h('p',null,'跳过：'+run.result.skipped.map(f=>f.name+'：'+f.why).join('；')),
          (run.result.undo||[]).length>0&&h('details',null,h('summary',null,'撤销办法'),h('ul',null,run.result.undo.map((u,i)=>h('li',{key:i},u))))))),

    h('div',{style:box,'data-organizer-batch':''},h('h2',null,'批量复制 / 移动 / 删除'),
      h('div',{style:row},
        h('select',{style:input,value:op,onChange:event=>setOp(event.target.value),'aria-label':'批量动作'},
          ...['copy','move','delete'].map(a=>h('option',{key:a,value:a},a))),
        h('span',null,'每行：from → to（delete 省略 to）')),
      h('textarea',{style:area,value:batchText,placeholder:'合同.txt → 归档/合同.txt',onChange:event=>setBatchText(event.target.value),'aria-label':'批量条目'}),
      h('div',{style:row},h('button',{type:'button',style:btn,disabled:busy||!rootToken,onClick:doBatch},'执行批量')),
      batchResult&&h('div',{'data-batch-status':batchResult.status||''},
        batchResult.message&&h('p',null,batchResult.message),
        h('ul',null,(batchResult.items||[]).map((it,i)=>h('li',{key:i},`${it.from} → ${it.to??''} · ${it.status}${it.error?'（'+it.error+'）':''}${it.reused?'（已完成不重做）':''}`)),
        batchResult.items?.some(it=>it.compensation)&&h('pre',{style:{whiteSpace:'pre-wrap'}},'补偿结果：'+JSON.stringify(batchResult.items.find(it=>it.compensation)?.compensation)))),

    h('div',{style:box,'data-organizer-digest':''},h('h2',null,'文件 sha256 指纹'),
      h('div',{style:row},
        h('input',{style:input,placeholder:'文件相对路径',value:digestPath,onChange:event=>setDigestPath(event.target.value),'aria-label':'指纹文件路径'}),
        h('input',{style:input,placeholder:'对比文件路径（可选）',value:comparePath,onChange:event=>setComparePath(event.target.value),'aria-label':'对比文件路径'}),
        h('button',{type:'button',style:btn,disabled:busy||!caseId||!digestPath,onClick:()=>doDigest(false)},'计算指纹'),
        h('button',{type:'button',style:btn,disabled:busy||!caseId||!digestPath||!comparePath,onClick:()=>doDigest(true)},'对比指纹')),
      digest&&h('div',{'data-digest-result':''},
        digest.items?h('div',null,h('p',null,'对比结果：'+(digest.match?'match（sha256 一致）':'different（sha256 不同）')),
          digest.items.map((it,i)=>h('p',{key:i},`${it.path} · ${it.size} 字节 · ${it.sha256}${it.sourceId?' · sourceId '+it.sourceId:''}`)))
        :h('p',null,`${digest.path} · ${digest.size} 字节 · sha256 ${digest.sha256} · revision ${digest.revision??'—'}${digest.cached?'（已有同 revision 摘要，未重算）':''}`))),

    h('div',{style:box,'data-organizer-rename':''},h('h2',null,'命名候选（日期 / 金额）'),
      h('div',{style:row},h('button',{type:'button',style:btn,disabled:busy||!caseId,onClick:doRenameCreate},'生成改名候选')),
      renameBatch&&h('div',null,
        h('p',null,`批次 ${renameBatch.id} · 状态 ${renameBatch.status} · 覆盖字符 ${renameBatch.coverage?.usedChars}/${renameBatch.coverage?.limit}${renameBatch.coverage?.truncated?'（已截断，预览标范围）':'（全文覆盖）'}`),
        h('table',{style:{width:'100%',textAlign:'left'}},h('thead',null,h('tr',null,h('th',null,'原文件'),h('th',null,'建议名'),h('th',null,'日期（源页/原文）'),h('th',null,'金额（源页/原文）'))),
          h('tbody',null,renameBatch.candidates.map(c=>h('tr',{key:c.fid},
            h('td',null,c.path||c.from),h('td',null,c.to+(c.valid===false?'（目标名无效）':'')),h('td',null,field(c.fields.date)),h('td',null,field(c.fields.amount))))))
        ,h('div',{style:row},
          h('button',{type:'button',style:btn,disabled:busy||renameBatch.status!=='pending',onClick:doRenameConfirm},'确认批次（确认前不改名）'),
          h('button',{type:'button',style:btn,disabled:busy||!['confirmed','partial'].includes(renameBatch.status),onClick:()=>doRenameApply(false)},'应用改名'),
          h('button',{type:'button',style:btn,disabled:busy||!['applied','partial'].includes(renameBatch.status),onClick:()=>doRenameApply(true)},'撤销改名'))),
      renameResult&&h('div',{'data-rename-result':''},
        h('p',null,'批次状态：'+renameResult.batch.status),
        (renameResult.applied||renameResult.undo||[]).map((r,i)=>h('p',{key:i},`${r.from} → ${r.to} · ${r.ok?'成功':'失败'+(r.error?'：'+r.error:'')}`)))),

    h('div',{style:box,'data-organizer-captcha':''},h('h2',null,'人工验证码任务（绑定当前用户）'),
      h('div',{style:row},
        h('input',{style:input,placeholder:'验证码任务 id',value:captchaId,onChange:event=>setCaptchaId(event.target.value),'aria-label':'验证码任务 id'}),
        h('button',{type:'button',style:btn,disabled:busy||!captchaId,onClick:loadCaptcha},'读取任务')),
      captcha&&h('div',null,
        h('p',null,`任务 ${captcha.id} · 状态 ${captcha.status}${captcha.code?'（'+captcha.code+'）':''} · 自动识别：${captcha.auto?.available?'可用（仅候选，不显示通过）':'未配置（人工通道可用）'}`),
        captcha.captcha?.imageBase64&&h('img',{alt:'验证码图像',src:'data:image/png;base64,'+captcha.captcha.imageBase64,style:{maxWidth:240,border:'1px solid var(--ds-border)'}}),
        captcha.status==='waiting_captcha'&&h('div',{style:row},
          h('input',{style:input,placeholder:'验证码答案',value:captchaAnswer,onChange:event=>setCaptchaAnswer(event.target.value),'aria-label':'验证码答案'}),
          h('button',{type:'button',style:btn,disabled:busy||!captchaAnswer.trim(),onClick:answerCaptcha},'提交答案（仅唤醒本任务）')),
        captcha.auto?.candidate&&h('p',null,'自动识别候选（可校正，未通过站点）：'+captcha.auto.candidate.text)))))
}
