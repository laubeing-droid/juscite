import {randomUUID} from 'node:crypto'
import {fail,call} from './qa/groups.js'
import {businessRequest} from './materials-owner.mjs'
import {retrieve} from './retrieval-state.mjs'
import {LIST,ASK,IMA_RESEARCH_TIMEOUT_SECONDS,listImaSources,localResults,resolveImaCatalogSelection} from './ima-source.mjs'

const ceiling=IMA_RESEARCH_TIMEOUT_SECONDS*1000
function questionText(text){
  if(typeof text!=='string'||!text.trim()||text.length>3000||/(?:^|[\s:：])\/(?!\/)|\.\.[\\/]|\\\\/.test(text)||/[\x00-\x1f]|(?:[a-z]:[\\/]|\\\\|\/(?:home|users|tmp|mnt)\/|file:|data:|!\[)/i.test(text))
    fail('ima_plain_question_required')
  return text.trim()
}
function gap(e){
  if(e.name==='TimeoutError'||/timeout/i.test(e.message))return 'timeout'
  if([401,403].includes(e.status)||/\b(401|403)\b/.test(e.message))return 'authorization_failed'
  return 'cloud_unavailable'
}
export function createImaResearch({ctx,ks,materials}){
  const db=materials.scanDatabase()
  db.exec('CREATE TABLE IF NOT EXISTS ima_attempt(owner TEXT,request_id TEXT,PRIMARY KEY(owner,request_id))')
  const jobs=new Map(),tickets=new Map(),previews=new Map(),cache=new Map()
  let closed=false

  async function outbound(binding,toolId,args,hook,until){
    const left=until-Date.now()
    if(left<1)throw new DOMException('timeout','TimeoutError')
    const signal=AbortSignal.any([hook.signal,AbortSignal.timeout(left)])
    const ticket=randomUUID()
    const {threadId}=binding
    tickets.set(ticket,{toolId,args,binding,hook:{headers:hook.headers,signal},until})
    try{
      ctx.connection.assertOutbound('ima-knowledge-base')
      const response=await businessRequest('/v1/runtime/mcp/call',{threadId,turnId:binding.turnId,callId:randomUUID(),toolId,arguments:args,imaTicket:ticket},hook.headers,signal)
      if(tickets.has(ticket)||response.toolId!==toolId||response.isError||response.result?.isError)fail('ima_call_failed',502)
      const result=response.result
      if(result.structuredContent)return result.structuredContent
      if(result.content?.length!==1||result.content[0].type!=='text')fail('ima_bad_result',502)
      return JSON.parse(result.content[0].text)
    }finally{tickets.delete(ticket)}
  }
  async function recheck(binding,hook){
    hook.signal.throwIfAborted()
    if(closed||(await listImaSources(binding.threadId,hook))?.key!==binding.key)fail('ima_scope_changed',403)
    hook.signal.throwIfAborted()
  }
  async function redeem(input){
    const grant=tickets.get(input.ticket)
    tickets.delete(input.ticket)
    if(!grant||input.threadId!==grant.binding.threadId||input.toolId!==grant.toolId||
      JSON.stringify(input.args)!==JSON.stringify(grant.args)||grant.until<=Date.now())fail('ima_ticket_invalid',403)
    await recheck(grant.binding,grant.hook)
    ctx.connection.assertOutbound('ima-knowledge-base')
    return {generation:grant.binding.generation,deadlineAt:grant.until}
  }
  const fresh=entry=>entry&&entry.expires>Date.now()
  async function sources(input,hook){
    const binding=await listImaSources(input.threadId,hook)
    if(!binding)return {sources:[],reason:'contract_not_verified'}
    if(input.selected!==true)return {available:true,sources:[]}
    if(input.confirm!==true)fail('ima_consent_required',403)
    const cached=cache.get(binding.key)
    if(fresh(cached))return {available:true,sources:cached.items}
    try{
      const response=await outbound(binding,LIST,{},hook,Date.now()+ceiling)
      await recheck(binding,hook)
      const rows=response.libraries
      if(!Array.isArray(rows)||rows.length>1000)fail('ima_catalog_invalid',502)
      const items=rows.map(({id,name,description=''})=>{
        if(![id,name,description].every(s=>typeof s==='string'&&s.length<=1000)||!id||!name)fail('ima_catalog_invalid',502)
        return {id,name,description}
      })
      if(new Set(items.map(item=>item.id)).size!==items.length)fail('ima_catalog_invalid',502)
      for(const [key,entry] of cache)if(!fresh(entry)||entry.generation!==binding.generation)cache.delete(key)
      cache.set(binding.key,{items,generation:binding.generation,expires:Date.now()+60000})
      return {available:true,sources:items}
    }catch(error){
      hook.signal.throwIfAborted()
      cache.delete(binding.key)
      return {sources:[],reason:gap(error)}
    }
  }
  async function work(job,binding,hook,preview){
    const {question,selected}=preview
    let error='no_catalog_match'
    if(selected.length)try{
      const result=await outbound(binding,ASK,{question,libraryIds:selected},hook,job.deadlineAt)
      await recheck(binding,hook)
      if(job.state!=='running')return
      if(typeof result.answer!=='string'||!result.answer.trim())fail('ima_empty',502)
      const references=(Array.isArray(result.references)?result.references:[])
        .filter(r=>selected.includes(r?.libraryId)&&typeof r.title==='string'&&r.title.trim())
        .map(({title,libraryId,location})=>({title,libraryId,location:typeof location==='string'?location:''}))
      Object.assign(job,{state:'completed',answer:result.answer,references,
        verification:references.length?'来源待核':'缺出处，未核验'})
      return
    }catch(e){
      if(job.state!=='running')return
      error=gap(e)
      if(error==='authorization_failed')cache.delete(binding.key)
    }
    const fallback=await localResults(ks,question,hook,retrieve)
    await recheck(binding,hook)
    if(job.state==='running')Object.assign(job,{state:'fallback',error,local:fallback})
  }
  async function research(input,hook){
    if(closed)fail('ima_closed',503)
    if(input.op==='redeem')return redeem(input)
    const binding=await listImaSources(input.threadId,hook)
    if(!binding)fail('ima_not_authorized',403)
    const {op,requestId}=input
    if(typeof requestId!=='string'||!/^[\w-]{1,100}$/.test(requestId))fail('ima_request_id_required')
    const key=JSON.stringify([binding.key,requestId])
    const existing=jobs.get(key)
    if(existing){
      if(op==='cancel'&&existing.job.state==='running'){
        Object.assign(existing.job,{state:'cancelled',cancelledLocal:true,remoteConfirmed:false})
        existing.controller.abort()
      }
      return existing.job
    }
    if(op==='status'||op==='cancel')fail('ima_job_missing',404)
    if(input.selected!==true)fail('ima_consent_required',403)
    if(op==='preview'){
      if(Object.keys(input).some(k=>!['op','requestId','threadId','question','libraryIds','selected'].includes(k)))fail('ima_plain_question_required')
      const catalog=cache.get(binding.key),ids=input.libraryIds
      if(!fresh(catalog))fail('ima_refresh_required',409)
      if(!Array.isArray(ids)||!ids.length||ids.some(id=>!catalog.items.some(r=>r.id===id)))fail('ima_no_access',403)
      const plain=questionText(input.question)
      const result=await call('workspace/privacy/preflight',{texts:[plain]},hook)
      if(!result.ok||result.texts?.length!==1)fail('ima_privacy_unavailable',503)
      const question=questionText(result.texts[0])
      const selected=resolveImaCatalogSelection(question,catalog.items.filter(row=>ids.includes(row.id)))
      const token=randomUUID()
      for(const [k,value] of previews)if(!fresh(value))previews.delete(k)
      previews.set(key,{token,question,selected,expires:catalog.expires,catalog})
      return {state:'review',question,selected,token,ready:result.ready===true}
    }
    const preview=previews.get(key)
    if(op!=='start'||!fresh(preview)||input.confirm!==true||input.token!==preview.token||cache.get(binding.key)!==preview.catalog)fail('ima_review_required',403)
    previews.delete(key)
    if(!db.prepare('INSERT OR IGNORE INTO ima_attempt VALUES(?,?)').run(binding.owner,requestId).changes)fail('ima_already_attempted',409)
    const deadlineAt=Math.min(Number.isSafeInteger(input.deadlineAt)?input.deadlineAt:Infinity,Date.now()+ceiling)
    const job={requestId,state:'running',deadlineAt,selected:preview.selected}
    const controller=new AbortController()
    const signal=AbortSignal.any([controller.signal,hook.signal])
    const entry={job,controller,expires:Date.now()+900000}
    for(const [k,value] of jobs)if(!fresh(value)&&value.job.state!=='running')jobs.delete(k)
    jobs.set(key,entry)
    entry.running=work(job,binding,{signal,headers:hook.headers},preview).catch(e=>{
      if(job.state==='running')Object.assign(job,signal.aborted?{state:'cancelled',cancelledLocal:true,remoteConfirmed:false}:{state:'failed',error:gap(e)})
    })
    return job
  }
  return {research,sources,async close(){
    closed=true
    const pending=[...jobs.values()]
    for(const entry of pending)entry.controller.abort()
    cache.clear();previews.clear();tickets.clear();jobs.clear()
    await Promise.allSettled(pending.map(entry=>entry.running))
  }}
}
