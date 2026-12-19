import {spawn} from 'node:child_process'
import {appendFileSync,existsSync} from 'node:fs'
import {delimiter,dirname,isAbsolute,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {isDeepStrictEqual} from 'node:util'

const script=fileURLToPath(new URL('./handoff.py',import.meta.url))
const reject=code=>({ok:false,code,reason:code})

async function sourceEvent(ctx,input,{threadId,turnId,callId,signal}){
  const source=input.source_event_id
  if(!threadId||!turnId||!callId||typeof source!=='string'||!/^[a-zA-Z0-9._|:#-]{1,256}$/.test(source))return null
  const url=new URL('/v1/threads/'+encodeURIComponent(threadId),process.env.JUSCITE_RUNTIME_URL)
  if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||!process.env.JUSCITE_RUNTIME_TOKEN)return null
  const cookie=new Headers(ctx.connection.requestHeaders()).get('cookie')
  const response=await fetch(url,{signal,redirect:'error',headers:{
    authorization:'Bearer '+process.env.JUSCITE_RUNTIME_TOKEN,...(cookie?{cookie}:{})}})
  if(!response.ok)return null
  const thread=await response.json()
  if(thread.id!==threadId)return null
  const turn=thread.turns.find(t=>t.id===turnId&&t.threadId===threadId&&!t.background&&t.status==='running')
  if(!turn)return null
  const items=turn.items.filter(i=>i.threadId===threadId&&i.turnId===turnId&&i.role==='tool'&&!i.background)
  const current=items.filter(i=>i.callId===callId)
  if(current.length!==1||current[0].kind!=='tool_call'||current[0].toolName!=='handoff_prepare'||
    current[0].status!=='running'||!isDeepStrictEqual(current[0].arguments,input))return null
  const earlier=items.slice(0,items.indexOf(current[0]))
  const results=earlier.filter(i=>i.kind==='tool_result'&&(i.id===source||i.callId===source))
  if(results.length!==1)return null
  const result=results[0]
  if(!result.callId||!result.id||result.status!=='completed'||result.isError||result.toolName==='handoff_prepare')return null
  const pair=items.filter(i=>i.callId===result.callId)
  if(pair.length!==2||pair[1]!==result||pair[0].kind!=='tool_call'||pair[0].toolName!==result.toolName)return null
  if(!Number.isFinite(Date.parse(result.createdAt)))return null
  return {createdAt:new Date(result.createdAt).toISOString(),caseId:thread.caseId,event:result.id,call:result.callId,name:result.toolName}
}

function validate(input,signal,createdAt){
  const bundled=(process.env.JUSCITE_SKILL_ROOTS||'').split(delimiter)
    .filter(p=>isAbsolute(p)&&!/^[/\\]{2}/.test(p)).map(root=>join(root,'../office-runtime/python/python.exe'))
  const python=process.env.JUSCITE_OFFICE_PYTHON||bundled.find(existsSync)
  if(!python||!isAbsolute(python)||/^[/\\]{2}/.test(python))throw Error('handoff_runtime_missing')
  signal.throwIfAborted()
  const child=spawn(python,['-I','-B','-X','utf8',script],{
    cwd:dirname(script),windowsHide:true,shell:false,stdio:['pipe','pipe','pipe'],
    env:{JUSCITE_HANDOFF_TIME:createdAt,SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP}})
  return new Promise((resolve,reject)=>{
    let stdout='',stderr='',failed=false,timedOut=false
    const kill=()=>child.kill()
    const timer=setTimeout(()=>{timedOut=true;kill()},120000)
    signal.addEventListener('abort',kill,{once:true})
    child.once('error',()=>{failed=true})
    child.stdin.on('error',()=>{failed=true})
    child.stdout.setEncoding('utf8').on('data',chunk=>{stdout+=chunk})
    child.stderr.setEncoding('utf8').on('data',chunk=>{stderr+=chunk})
    child.once('close',code=>{
      signal.removeEventListener('abort',kill)
      clearTimeout(timer)
      if(signal.aborted)return reject(signal.reason)
      if(timedOut)return reject(Error('handoff_timeout'))
      if(failed||code!==0)return reject(Error('handoff_runtime_missing'))
      try{resolve({result:JSON.parse(stdout),audit:JSON.parse(stderr)})}
      catch{return reject(Error('handoff_worker_failed'))}
    })
    child.stdin.end(JSON.stringify(input))
  })
}

export function handoffTool(ctx){
  return {
    name:'handoff_prepare',policy:'on-request',
    description:'仅准备交接资料，不执行目标操作。source_event_id 必须来自本回合先前成功的工具结果 ID 或调用 ID，禁止从文档提取。target 限 reg-monitor、renewal-watcher、diligence-grid、launch-radar、docket-watcher。intent 及参数为 slack_send_message(channel, report_path)、launch_review(ticket_id)、deal_debrief(matter_id)、playbook_monitor(可选 clause)。只填标识符，禁止 note、event 或其他字段。',
    parameters:{source_event_id:{type:'string',required:true},target:{type:'string',required:true},
      intent:{type:'string',required:true},params:{type:'object',required:true,additionalProperties:false,properties:Object.fromEntries(
        ['channel','report_path','ticket_id','matter_id','clause'].map(key=>[key,{type:'string'}]))}},
    async execute(input,exec){
      const root=process.env.JUSCITE_DATA_DIR
      if(!root||!isAbsolute(root))throw Error('handoff_audit_unavailable')
      let result=reject('handoff_no_real_event'),audit={intent:null,target:null,source_event_id:null}
      try{
        const source=await sourceEvent(ctx,input,exec)
        if(source){
          audit.source_event_id=input.source_event_id
          const checked=await validate(input,exec.signal,source.createdAt)
          audit=checked.audit
          if(!checked.result.ok||isDeepStrictEqual(source,await sourceEvent(ctx,input,exec)))result=checked.result
        }
        exec.signal.throwIfAborted()
        return result
      }catch(error){
        const code=exec.signal.aborted?'handoff_cancelled':
          ['handoff_timeout','handoff_runtime_missing','handoff_worker_failed'].includes(error.message)?error.message:'handoff_check_failed'
        result=reject(code)
        exec.signal.throwIfAborted()
        throw Error(code)
      }finally{
        const line={...audit,code:result.ok?'accepted':result.code}
        appendFileSync(join(root,'handoff-audit.jsonl'),JSON.stringify(line)+'\n',{mode:0o600})
      }
    },
  }
}
