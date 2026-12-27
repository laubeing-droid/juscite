import {createRelation,verifyRelation} from "./relation.js"
import {createRedraw,verifyRedraw} from './redraw.js'
import {createTrial} from './trial.js'
import {startReading,readResponse,selectedSources} from './source-pages.js'
import {authorizeWorkbench,createWorkbench,stages,verifyWorkbenchFile} from './timeline-workbench.js'
import {chartInput,finishChart,registerCharts} from './extra-charts.js'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {createReadStream,realpathSync,readFileSync,statSync} from 'node:fs'
import {Readable} from 'node:stream'
import {diagnostics} from './python.js'
import {prepare,execute,localFile,resolveScript} from './run.js'
import {fail,skills} from './env.js'

const warning='仅约束脚本来源、参数传递、工作目录、时限与进程树，不是文件或网络沙箱。程序本身可能读写其他目录。'
export function registerVizRunner(ctx,{route,defineTool,chartDir}){
  const runs=new Map()
  function artifact(item,input){
    if(!item.record.files.includes(input.name)||realpathSync(item.cwd)!==item.cwd)fail('viz_artifact_missing',404)
    const file=localFile(item.cwd,input.name)
    if(input.encoding==='base64'){
      if(statSync(file).size>40*1024*1024)fail('viz_artifact_too_large',413)
      return {ok:true,contentBase64:readFileSync(file).toString('base64')}
    }
    return new Response(Readable.toWeb(createReadStream(file)),{headers:{
      'cache-control':'no-store','content-type':'application/octet-stream','x-content-type-options':'nosniff',
      'content-disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(input.name.split('/').at(-1))}})
  }
  let closed=false
  async function scope(threadId,request,exec){
    if(closed||!threadId||!/^[\w-]{1,160}$/.test(threadId))fail('viz_thread_required',403)
    if(request&&(request.headers.get('sec-fetch-site')==='cross-site'||request.headers.get('origin')&&
        request.headers.get('origin')!==new URL(request.url).origin))fail('viz_origin_denied',403)
    const read=async (path,body)=>{
      const url=new URL(path,process.env.JUSCITE_RUNTIME_URL)
      if(url.protocol!=='http:'||url.hostname!=='127.0.0.1')fail('viz_runtime_unavailable',503)
      const headers=new Headers(ctx.connection.requestHeaders?.()??request?.headers)
      if(process.env.JUSCITE_RUNTIME_TOKEN)headers.set('authorization','Bearer '+process.env.JUSCITE_RUNTIME_TOKEN)
      headers.set('x-juscite-assurance','mfa')
      for(const h of ['host','connection','content-length'])headers.delete(h)
      if(body)headers.set('content-type','application/json')
      const res=await fetch(url,{...(body?{method:'POST',body:JSON.stringify(body)}:{}),headers,redirect:'error',signal:exec?.signal||request?.signal})
      if(!res.ok)fail('viz_access_denied',403)
      return res.json()
    }
    const actor=await read('/v1/dsh/plugin-api/api/juscite-workspace/access/authorize')
    if(!actor.ok||!(actor.authenticated&&actor.localOwner||actor.enabled===false&&process.env.JUSCITE_TEAM_MODE!=='1'))fail('viz_access_denied',403)
    const thread=await read('/v1/threads/'+threadId)
    if(thread.id!==threadId||!thread.workspace||exec&&(!exec.workspace||exec.workspace!==thread.workspace))fail('viz_workspace_required',403)
    if(exec&&!thread.turns?.some(t=>t.id===exec.turnId&&!t.background&&t.status==='running'))fail('viz_inactive_turn',403)
    const workspace=realpathSync(thread.workspace)
    return {workspace,key:JSON.stringify([threadId,thread.caseId,workspace,actor.principalId]),caseId:thread.caseId,read}
  }
  async function start(input,binding,signal,stage){
    // ADR 0001：workspace-write 与 danger-full-access 放行（写入限本 runner 受管工作目录）；
    // read-only／external-sandbox 拒绝（external-sandbox 的 OS 级执行面未接入受管 runner）。
    const sandbox=(await binding.read('/v1/runtime/info')).sandboxMode
    if(sandbox!=='danger-full-access'&&sandbox!=='workspace-write')fail('viz_sandbox_unavailable',403)
    signal?.throwIfAborted()
    if(closed)fail('viz_closed',503)
    const runId=input.runId??randomUUID()
    if(typeof runId!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(runId))fail('viz_run_id_invalid')
    if(runs.has(runId))fail('viz_duplicate_run',409)
    const chart=Object.hasOwn(input,'chartSpec')
    const task=chart?chartInput(input):input
    const plan=prepare(task,binding.workspace,runId,stage?.dir)
    if(stage)stage.setup(plan.cwd)
    if(chart)writeFileSync(join(plan.cwd,'spec.json'),JSON.stringify(input.chartSpec),{flag:'wx'})
    const record={runId,skill:task.skill,script:plan.script.name,started:Date.now(),status:'running',
      stdoutTail:'',stderrTail:'',exitCode:null,files:[],warningScope:warning}
    const controller=new AbortController()
    const item={record,controller,key:binding.key,cwd:plan.cwd}
    runs.set(runId,item)
    const abort=()=>controller.abort()
    signal?.addEventListener('abort',abort,{once:true})
    item.done=execute(plan,record,controller).then(()=>{if(chart)finishChart(chartDir,item,input)}).finally(()=>signal?.removeEventListener('abort',abort))
    return item
  }
  function find(id,binding){
    const item=runs.get(id)
    if(!item||item.key!==binding.key)fail('viz_run_missing',404)
    return item
  }
  async function cancel(item){
    item.controller.abort()
    await item.done
    return item.record
  }
  ctx.effect(()=>async()=>{
    closed=true
    await Promise.all([...runs.values()].map(cancel))
    runs.clear()
  })
  registerCharts(ctx,{route,scope,runs,dir:chartDir,start})
  const relation=createRelation(start)
  const redraw=createRedraw(chartDir,runs,start)
  const workbench=createWorkbench(chartDir,runs,start)
  const trial=createTrial(start)
  route('viz-run/start',['POST'],async request=>{
    const input=await request.json()
    if(input.confirmed!==true)fail('viz_confirmation_required',403)
    const binding=await scope(input.threadId,request)
    request.signal.throwIfAborted()
    if(input.trialSpec)return trial(input,binding)
    if(input.relationSpec)return relation(input,binding)
    if(input.readSources)return startReading(input,binding,{root:chartDir,start,find})
    if(input.redraw)return redraw(input,binding)
    if(input.workbench)return workbench(input,binding)
    const item=await start(input,binding)
    return {ok:true,runId:item.record.runId}
  })
  for(const action of ['status','artifact','cancel'])route('viz-run/'+action,[action==='cancel'?'POST':'GET'],async request=>{
    const input=action==='cancel'?await request.json():Object.fromEntries(new URL(request.url).searchParams)
    const binding=await scope(input.threadId,request)
    const item=find(input.runId,binding)
    if(input.sourcePage==='1'&&!item.reading)fail('source_page_required',403)
    if(item.reading)return readResponse(item,binding,action,input,{artifact,cancel})
    if(item.relation){
      await authorizeWorkbench(binding,action==="artifact")
      if(action==="artifact")verifyRelation(item,input.name)
    }
    if(item.redraw){
      await authorizeWorkbench(binding,action==='artifact')
      if(action==='artifact')verifyRedraw(item,input.name)
    }
    if(item.workbench){
      await authorizeWorkbench(binding,action==='artifact')
      if(action==='artifact')verifyWorkbenchFile(item,input.name)
      if(action==='status')return {...item.record,stages:stages(item.record)}
    }
    if(action==='status')return item.record
    if(action==='cancel')return cancel(item)
    return artifact(item,input)
  })
  ctx.tools.register(defineTool({name:'viz_check',policy:'auto',
    description:'重新检测本机 Python 和可视化可选组件。只读，不安装或联网。',
    parameters:{refresh:{type:'boolean'}},async execute(input,exec){
      if(!exec.workspace)fail('viz_no_workspace',403)
      if(Object.keys(input).some(key=>key!=='refresh'))fail('viz_check_denied: 使用随包字体，不支持安装',403)
      const {workspace}=await scope(exec.threadId,null,exec)
      return diagnostics(resolveScript('viz-litigation-redraw','scripts/doctor.py'),workspace,exec.signal)
    }}))
  ctx.tools.register(defineTool({name:'viz_run',policy:'on-request',
    description:'逐次审批后运行随包可视化脚本。材料用 @material:工作区相对路径，例子用 @example:示例名，输出用本次新目录内相对名。'+skills.join(', ')+'。'+warning,
    parameters:{skill:{type:'string',required:true},script:{type:'string'},args:{type:'array',items:{type:'string'}},timeoutSeconds:{type:'number'}},
    async execute(input,exec){
      const job=await start(input,await scope(exec.threadId,null,exec),exec.signal)
      await job.done
      exec.signal.throwIfAborted()
      return job.record
    }}))
  ctx.tools.register(defineTool({name:'viz_status',policy:'on-request',description:'查看本会话可视化任务真实状态、输出与已生成文件，失败时仍需人工核对。',
    parameters:{runId:{type:'string',required:true}},async execute({runId},exec){
      const binding=await scope(exec.threadId,null,exec)
      const item=find(runId,binding)
      if(item.relation||item.redraw||item.workbench||item.reading)fail('workbench_interactive_only',403)
      return item.record
    }}))
  return {scope,artifact,selectedSources:(id,binding)=>selectedSources(find(id,binding)),async pipeline(binding,dir,setup,args,signal){
    const item=await start({skill:'viz-timeline-master',script:'scripts/pipeline.py',args},binding,signal,{dir,setup})
    try{await item.done;return item.record}
    finally{runs.delete(item.record.runId)}
  }}
}
