/**
 * 阅卷页卡只读消费端（P01-W03；U0364，来源=copy_adapt 综合适配）。
 *
 * 来源登记（许可证义务第 2 条）：case-ref `src/lib/api.ts`（20261206_克隆，
 * PolyForm-Noncommercial-1.0.0，许可全文随包复制为
 * `plugins/dsh-engine/workspace/LICENSE-case-ref.txt`；不得标 MIT 或其他宽许可）
 * ——按卷读页卡覆盖、缺页定位、显式启动成稿（不自动跑）的消费端语义；原端点
 * invoke 改为本机回接。本文件为转写适配件（非逐字节复制），算法语义按施工单
 * U0364 差异综合：页卡/笔录列实际覆盖 N/M 与缺页定位、冲突时展示材料版本与已
 * 覆盖页、无法确定的阈值/分类候选留律师确认。
 *
 * 跨插件消费（DSH-REAL-01）：只取 `cases/leads.js:16-28` businessRequest 纯运输段
 * 的本机回接写法读 workspace 材料作业公开状态（不含正文）；探针/同进程场景可注入
 * materialJobs 直读（pageState）。不复制 leads 业务，不另起 pipeline/队列/文书引擎；
 * 成稿块装配走既有 Office docx_worker（集成验收接线），本叶子只做只读消费与显式启动。
 *
 * @module @juscite/dsh-cases/review-memo
 */

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})

/** 由作业公开 dto 投影卷页卡（覆盖 N/M、缺页定位、来源版本；不含正文）。 */
function projectVolumes(job, caseId, wanted) {
  if (!job) return { caseId, job: null, volumes: [], coverage: { covered: 0, total: 0 } }
  const items = (job.items ?? []).filter((item) => wanted.size === 0 || wanted.has(String(item.materialId)))
  const volumes = items.map((item) => {
    const pages = item.pages ?? []
    const covered = pages.filter((row) => row.source === 'text-layer' || row.source === 'ocr').map((row) => row.page)
    const missing = pages.filter((row) => row.source === 'missing').map((row) => row.page)
    return {
      materialId: item.materialId, name: item.name, status: item.status,
      pageCount: pages.length, covered, missing,
      missingLocate: missing.map((page) => `${item.name} 第 ${page} 页`),
      sourceRevision: item.revision ?? '',
      chars: item.chars ?? 0,
      cards: pages.map((row) => ({ page: row.page, source: row.source })),
    }
  })
  return {
    caseId, job: { id: job.id, status: job.status, generation: job.generation }, volumes,
    coverage: { covered: volumes.reduce((sum, volume) => sum + volume.covered.length, 0), total: volumes.reduce((sum, volume) => sum + volume.pageCount, 0) },
  }
}

/**
 * 挂阅卷只读路由。
 * @param {object} ctx - cases 插件注册上下文。
 * @param {{ materialJobs?: { pageState(caseId: string, materialIds?: string[]): object },
 *     businessRequest?: typeof import('./leads.js').businessRequest }} [options]
 *   materialJobs：同进程注入（探针/装配点）；缺省走 businessRequest 本机回接。
 *   businessRequest：可注入运输段（宿主装配/探针注入用）；缺省懒加载 leads.js 的
 *   businessRequest 纯运输段（单一实现，宿主 staging 里可解析）。
 */
export function mountReviewMemoRoutes(ctx, options = {}) {
  const pageState = async (caseId, wanted, headers) => {
    if (options.materialJobs) return options.materialJobs.pageState(caseId, [...wanted])
    const transport = options.businessRequest ?? (await import('./leads.js')).businessRequest
    const listing = await transport('/api/juscite-workspace/materials/jobs?caseId=' + encodeURIComponent(caseId), undefined, headers)
    return projectVolumes((listing.jobs ?? [])[0] ?? null, caseId, wanted)
  }

  ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-cases/review-memo',
    methods: ['GET', 'HEAD', 'POST'],
    requestBody: 'buffered',
    async fetch(request) {
      try {
        const url = new URL(request.url)
        if (request.method === 'POST') {
          // 仅显式启动成稿：只做快照准备，不自动跑任何解析/模型/文书装配
          const body = (await request.json()) ?? {}
          const caseId = String(body.caseId ?? url.searchParams.get('caseId') ?? '').trim()
          if (!caseId) return json({ ok: false, error: '缺少案件 id' }, 400)
          const wanted = new Set((Array.isArray(body.materialIds) ? body.materialIds : []).map(String))
          const state = await pageState(caseId, wanted, request.headers)
          return json({
            ok: true, started: true, autoRun: false,
            compose: { status: 'prepared', message: '成稿为显式启动；本次仅准备快照，未运行解析、模型或文书装配。' },
            snapshot: { coverage: state.coverage, volumes: state.volumes, missingLocate: state.volumes.flatMap((volume) => volume.missingLocate) },
          })
        }
        const caseId = String(url.searchParams.get('caseId') ?? '').trim()
        if (!caseId) return json({ ok: false, error: '缺少案件 id' }, 400)
        const wanted = new Set((url.searchParams.get('pageCards') ?? '').split(',').map((value) => value.trim()).filter(Boolean))
        const state = await pageState(caseId, wanted, request.headers)
        return json({ ok: true, ...state })
      } catch (error) {
        return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
      }
    },
  }), 'juscite-cases: /api/juscite-cases/review-memo')
}

/**
 * Compare frozen page identities with actual output references. A reference is
 * {volume, materialId, revision, page, type}; never infer it from block text.
 * The caller supplies live volumes after checking access and original versions.
 */
export function checkMemoCoverage(task, blocks, live) {
  const expected = new Map(), seen = new Set(), blank = new Set(), unread = new Set()
  const types = new Set(), matched = new Set(), failures = []
  const identity = row => JSON.stringify([row.volume, row.materialId])
  const key = row => JSON.stringify([identity(row), row.revision, row.page])
  const problem = (code, ref) => failures.push({ code, ...ref })
  const volumes = live?.volumes ?? []
  let stale = !task.caseId || live?.caseId !== task.caseId
  if (stale) problem('memo_case_changed')
  for (const source of task.volumes ?? []) {
    const { materialId, volume, revision } = source
    const kind = source.type?.trim()
    const type = !kind || /^(?:unknown|未分类|未知)$/i.test(kind) ? 'unclassified' : kind
    const ref = { materialId, volume, revision, type }
    const actual = volumes.filter(v => identity(v) === identity(source))
    if (!materialId || volume == null || !revision || actual.length !== 1 || actual[0].revision !== revision) {
      stale = true
      problem('memo_source_changed', ref)
    }
    types.add(type)
    if (type === 'unclassified') problem('memo_unclassified', ref)
    if (!source.pages?.length) problem('memo_no_pages', ref)
    for (const entry of source.pages ?? []) {
      const page = typeof entry === 'number' ? entry : entry.page
      const row = { ...ref, page }, id = key(row)
      if (!Number.isSafeInteger(page) || page < 1 || expected.has(id)) {
        problem('memo_manifest_invalid', row)
        continue
      }
      expected.set(id, row)
      if (entry.source === 'missing' || entry.failed) {
        unread.add(id)
        problem('memo_unread', row)
      } else if (entry.blank === true) blank.add(id)
    }
  }
  if (!expected.size) problem('memo_empty')
  for (const block of blocks) {
    if (!task.outputRevision || block.outputRevision !== task.outputRevision || block.caseId !== task.caseId) {
      problem('memo_output_mismatch')
      continue
    }
    if (block.failed || !block.sources?.length) {
      problem('memo_block_missing')
      continue
    }
    for (const origin of block.sources) {
      const id = key(origin), row = expected.get(id)
      if (!row) { problem('memo_unknown_reference'); continue }
      if (seen.has(id)) { problem('memo_duplicate', row); continue }
      if (blank.has(id) || unread.has(id)) { problem('memo_invalid_reference', row); continue }
      seen.add(id)
      if (row.type !== origin.type) problem('memo_type_mismatch', row)
      else if (row.type !== 'unclassified') matched.add(row.type)
    }
  }
  const missing = [...expected].filter(([id]) => !seen.has(id) && !blank.has(id)).map(([, row]) => row)
  for (const row of missing) problem('memo_missing', row)
  const missingTypes = [...types].filter(type => !matched.has(type))
  for (const type of missingTypes) problem('memo_type_missing', { type })
  return {
    pageCoverage: { expected: expected.size, covered: seen.size, blank: blank.size, unread: unread.size, missing },
    typeCoverage: { expected: types.size, covered: matched.size, missing: missingTypes },
    failures, stale, status: stale ? 'stale' : failures.length ? 'partial' : 'complete',
    semanticVerification: 'not_checked',
  }
}

import {randomUUID,createHash} from 'node:crypto'
import {reject} from './communication.js'
import {assembleDocx,publishWord,originalWord} from './case-output.js'
import {pdfRunner} from './evidence-segments.js'

const memoHash=row=>createHash('sha256').update(JSON.stringify(row)).digest('hex')
const conflict=()=>reject('memo_changed','原件、卷目、转录或页卡已换版，请重新生成',409)
const invalid=msg=>reject('memo_invalid',msg,422)
const title=text=>({kind:'heading',text})
const paragraph=text=>({kind:'text',text})
export function createReviewMemoService(ctx,{comms,materialPages,defineTool}){
  const {db,access}=comms
  const workers=new Map()
  let closing=false
  db.exec(`CREATE TABLE IF NOT EXISTS review_memo_tasks(id TEXT PRIMARY KEY,case_id TEXT,owner TEXT,state TEXT,metadata TEXT,created INTEGER);
    CREATE TABLE IF NOT EXISTS review_memo_blocks(task_id TEXT,material_id TEXT,data TEXT,PRIMARY KEY(task_id,material_id));
    UPDATE review_memo_tasks SET state='paused' WHERE state IN ('running','pausing','assembling')`)
  const persist=task=>db.prepare('UPDATE review_memo_tasks SET state=?,metadata=? WHERE id=?').run(task.status,JSON.stringify(task),task.id)
  const blocks=id=>db.prepare('SELECT data FROM review_memo_blocks WHERE task_id=? ORDER BY rowid').all(id).map(r=>JSON.parse(r.data))
  const blockCheckpoint=(task,row)=>db.prepare('INSERT INTO review_memo_blocks VALUES(?,?,?)').run(task.id,row.materialId,JSON.stringify(row))
  const owner=actor=>JSON.stringify([actor.organizationId,actor.principalId])
  function load(caseId,id,actor){
    const r=db.prepare('SELECT state,metadata FROM review_memo_tasks WHERE id=? AND case_id=? AND owner=?').get(id,caseId,owner(actor))
    if(!r)reject('memo_not_found','未找到本人的本案笔录任务',404)
    return workers.get(id)?.task??{...JSON.parse(r.metadata),status:r.state}
  }
  async function source(caseId,choice,actor,signal){
    const state=await materialPages.read({caseId,volumeId:choice.volume},actor,signal,'export')
    const material=state.items.find(i=>i.id===choice.materialId)
    if(!material)conflict()
    const {rows}=materialPages.range(state,{material_uid:choice.materialId})
    const pages=rows.map(({physicalPage:page,status,layers})=>({page,blank:status==='blank',failed:!['ok','blank'].includes(status),
      versions:Object.fromEntries(Object.entries(layers).map(([k,v])=>[k,v.revision]))}))
    const revision=memoHash([state.sha,state.revision,pages,rows.map(r=>r.layers)])
    const info={volume:choice.volume,materialId:material.id,name:state.file.name,type:choice.type,
      sha:state.sha,pages,revision,images:!!choice.images,count:state.count}
    if(choice.revision&&choice.revision!==revision)conflict()
    return {rows,info}
  }
  async function verify(task,actor,signal){
    for(const v of task.volumes)await source(task.caseId,v,actor,signal)
    await comms.recheck(actor,task.caseId,'edit',signal)
  }
  async function compose(task,info,actor,signal){
    const {rows}=await source(task.caseId,info,actor,signal)
    const {materialId,volume,type,revision}=info
    const sources=[],body=[title(info.name+' · '+type+' · 原件共 '+info.count+' 页')]
    let file
    for(const row of rows){
      const {physicalPage:page,layers,status}=row
      body.push(paragraph('原页 '+page+' · '+volume+' · 转录 r'+layers.transcript.revision))
      if(status!=='ok'){body.push(paragraph(status==='blank'?'空白页':'缺页或识别失败，待补'));continue}
      sources.push({materialId,volume,type,revision,page})
      const current=k=>layers[k]?.status==='current'?layers[k]:null
      const transcript=layers.transcript.text
      const cite=current('citation'),memo=current('memo'),understanding=current('understanding')
      if(type==='言词'){
        body.push(paragraph('逐字转录 · 原字、否定词及存疑标记照录'),paragraph(transcript))
        if(transcript.includes('□'))body.push(paragraph('□ 处待核原件'))
        if(memo)body.push(paragraph('笔录修订稿 r'+memo.revision+'（不替换转录）'),paragraph(memo.text))
      }else{
        const lines=transcript.split(/\r?\n/)
        if(type==='表格'&&lines.some(s=>s.includes('\t'))){
          const grid=lines.map(s=>s.split('\t'))
          if(grid.some(a=>a.length>30)||grid.length>5000)invalid('表格过大，请分卷')
          body.push({kind:'table',rows:grid})
        }else body.push(paragraph('事实内容 · 原件摘录，未核实'),paragraph(transcript))
        body.push(paragraph('保真摘要 · '+(understanding?.text||'未登记理解，待核')),
          paragraph('来源陈述 · '+(cite?.kind==='当事人陈述'?cite.text:'待核')),
          paragraph('裁判认定 · '+(cite?.kind==='裁判认定'?cite.text:'待核')),
          paragraph('律师分析与证明目的 · '+(memo?.text||'待律师补充')))
      }
      if(cite)body.push(paragraph([cite.kind,cite.speaker,cite.time,cite.text,cite.source].filter(Boolean).join(' · ')))
      if(info.images){
        file??=await comms.interviewEvidence(task.caseId,{id:volume,sha256:info.sha},true)
        if(/\.pdf$/i.test(file.filename)){
          const run=await pdfRunner()
          const result=await run('preview',[{name:file.filename,bytes:Buffer.from(file.base64,'base64')}],{page},signal)
          body.push({kind:'image',base64:result.info.image})
        }else if(/\.(png|jpe?g)$/i.test(file.filename))body.push({kind:'image',base64:file.base64})
        else invalid('本卷不支持插图，请改选 PDF 或图像')
      }
    }
    return {caseId:task.caseId,materialId,outputRevision:task.outputRevision,sources,body,checkpoint:randomUUID()}
  }
  async function execute(job,actor,pauseAfter){
    const {task,control:{signal}}=job
    try{
      const saved=blocks(task.id)
      const content=[]
      for(const v of task.volumes){
        signal.throwIfAborted()
        const existing=saved.find(r=>r.materialId===v.materialId)
        if(existing){content.push(existing);continue}
        if(job.pause)break
        const row=await compose(task,v,actor,signal)
        await comms.recheck(actor,task.caseId,'edit',signal)
        signal.throwIfAborted()
        blockCheckpoint(task,row)
        content.push(row)
        if(pauseAfter===content.length)job.pause=true
        if(job.pause)break
        await new Promise(resolve=>setImmediate(resolve))
      }
      signal.throwIfAborted()
      if(job.pause){task.status='paused';return}
      await verify(task,actor,signal)
      task.coverage=checkMemoCoverage(task,content,task)
      if(task.coverage.status!=='complete'){task.status='partial';return}
      task.status='assembling'
      persist(task)
      const assembled=[title('阅卷笔录'),paragraph('审查尺度 · '+task.scale),paragraph('来源版本 '+task.outputRevision)]
      for(const [i,block] of content.entries()){
        if(i)assembled.push({kind:'page'})
        assembled.push(...block.body)
      }
      const bytes=await assembleDocx({blocks:assembled,template:task.template,sourceRevision:task.outputRevision},signal)
      await verify(task,actor,signal)
      signal.throwIfAborted()
      job.publishing=true
      const doc=await publishWord(comms,actor,signal,task.caseId,'阅卷笔录.docx',bytes)
      await verify(task,actor,signal)
      task.document=doc
      task.status='completed'
    }catch(e){
      task.status=signal.aborted?'cancelled':e.code==='memo_changed'?'stale':'failed'
      task.error=e.code||'memo_failed'
    }finally{persist(task);workers.delete(task.id)}
  }
  function run(task,actor,pauseAfter){
    if(closing||workers.has(task.id)||workers.size>=2)reject('memo_busy','任务正忙，请稍后重试',409)
    task.status='running';delete task.error
    persist(task)
    const job={task,control:new AbortController()}
    workers.set(task.id,job)
    job.finished=execute(job,actor,pauseAfter)
  }
  async function taskStart(q,actor,signal){
    const {caseId,template='litigation',scale='逐页核读',materials}=q
    if(!Array.isArray(materials)||!materials.length||materials.length>80||!['academic','litigation','legal-default'].includes(template)||
      !['逐页核读','争点核对','证据审查'].includes(scale))invalid('请选择材料、审查尺度及样式')
    const volumes=[]
    for(const v of materials){
      if(!['言词','文书','表格','图片'].includes(v.type)||volumes.some(w=>w.materialId===v.materialId))invalid('请确认材料类型并去重')
      const {info}=await source(caseId,v,actor,signal)
      if(volumes.some(w=>w.volume===v.volume&&w.pages.some(x=>info.pages.some(y=>x.page===y.page))))invalid('同一原页不可重复计入')
      volumes.push(info)
    }
    const outputRevision=memoHash({caseId,volumes,template,scale})
    const task={caseId,id:randomUUID(),volumes,outputRevision,sourceRevision:outputRevision,template,scale,status:'paused'}
    await comms.recheck(actor,caseId,'edit',signal)
    if(closing||workers.size>=2)reject('memo_busy','任务正忙，请稍后重试',409)
    db.prepare('INSERT INTO review_memo_tasks VALUES(?,?,?,?,?,?)').run(task.id,caseId,owner(actor),task.status,JSON.stringify(task),Date.now())
    run(task,actor,q.pauseAfter)
    return task
  }
  async function dispatch(q,actor,signal){
    const {caseId,id,action}=q
    await access.must(caseId,'export')
    if(action==='list')return {tasks:db.prepare('SELECT id,created FROM review_memo_tasks WHERE case_id=? AND owner=? ORDER BY created DESC').all(caseId,owner(actor))}
    await access.must(caseId,'edit')
    const task=action==='start'?await taskStart(q,actor,signal):load(caseId,id,actor)
    if(action==='pause'||action==='cancel'){
      const job=workers.get(id)
      if(job?.publishing)reject('memo_publishing','已开始登记成品，不能撤销',409)
      if(action==='cancel'){
        if(job)job.control.abort()
        else if(['paused','failed','partial'].includes(task.status)){task.status='cancelled';persist(task)}
      }else if(job){
        if(task.status==='assembling')reject('memo_assembling','已完成逐件检查点，正在装配',409)
        job.pause=true;task.status='pausing'
      }
      await job?.finished
    }else if(action==='resume'){
      if(!['paused','failed','cancelled'].includes(task.status))reject('memo_not_resumable','任务当前不可恢复',409)
      await verify(task,actor,signal)
      run(task,actor,q.pauseAfter)
    }else if(!['status','start','download'].includes(action))invalid('请选择笔录操作')
    const saved=blocks(task.id)
    let stale=task.status==='stale'
    if(!workers.has(task.id))try{await verify(task,actor,signal)}
    catch(e){if(!['memo_changed','material_missing','material_changed'].includes(e.code))throw e;stale=true}
    if(action==='download'){
      if(stale||!task.document||task.status!=='completed')reject('memo_unavailable','成品未完成或来源已过期',409)
      return originalWord(comms,caseId,task.document)
    }
    return {task:{...task,...(stale?{status:'stale',document:null}:{}),completed:saved.length},blocks:saved.map(r=>({...r,body:r.body.filter(b=>b.kind!=='image')}))}
  }
  comms.route('/review-memo/tasks','POST',dispatch)
  ctx.tools.register(defineTool({name:'review_memo_status',description:'只读当前已授权案件的阅卷任务进度和缺口。',policy:'on-request',
    parameters:{caseId:{type:'string',required:true},id:{type:'string',required:true}},
    execute:({caseId,id},exec)=>access.asActor(exec.signal,async actor=>{
      const {task}=await dispatch({caseId,id,action:'status'},actor,exec.signal)
      return {id,status:task.status,completed:task.completed,coverage:task.coverage}
    })}))
  ctx.effect(()=>async()=>{closing=true;for(const job of workers.values())if(!job.publishing)job.pause=true;await Promise.all([...workers.values()].map(j=>j.finished))})
  // P11-W56（A0292）：memo 工具面直调作业模块所需句柄；只加返回值，不改任何行为。
  return {dispatch}
}
