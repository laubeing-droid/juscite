const date=/\d{4}(?:年|[-/.])\d{1,2}(?:月|[-/.])\d{1,2}日?/u
const amount=/(?<![\d.,，])\d+(?:[,，]\d{3})*(?:\.\d+)?\s*(?:万元?|亿元?|元)/u
const anchor=/第?\s*[零〇一二两三四五六七八九十百千\d]+\s*[条條](?:之[零〇一二两三四五六七八九十百千\d]+)?/u
const keyParts=/[零〇一二两三四五六七八九十百千万亿\d.,，元]+|不|未|无|不得|禁止|否|非|之|以前|以后/gu
export function exactQuestion(query) {
  return date.test(query)||amount.test(query)||anchor.test(query)||/^["“].+["”]$/u.test(query)
}
function bigrams(text) {
  const chars=Array.from(text.toLowerCase().replace(/\s/gu,''))
  return new Set(chars.slice(1).map((c,i)=>chars[i]+c))
}
export function similarity(a,b){
  if(a===b)return 1
  if(String(a.match(keyParts))!==String(b.match(keyParts)))return 0
  const x=bigrams(a),y=bigrams(b)
  let common=0
  for(const k of x)if(y.has(k))common++
  return common/Math.max(1,x.size+y.size-common)
}
export function expandQueries(query,extra=[],limit=6) {
  const out=[query]
  const add=q=>{
    if(out.length<limit&&q&&q.length<=1000&&!out.some(previous=>similarity(q,previous)>=0.85))out.push(q)
  }
  const day=query.match(date)?.[0]
  if(day){
    const [year,month,d]=day.match(/\d+/g).map(Number)
    const value=new Date(Date.UTC(year,month-1,d))
    if(value.getUTCMonth()===month-1&&value.getUTCDate()===d){
      const pad=n=>String(n).padStart(2,'0')
      for(const v of [year+'年'+month+'月'+d+'日',year+'-'+pad(month)+'-'+pad(d),[year,month,d].join('/')])add(query.replace(day,v))
    }
  }
  const money=query.match(amount)?.[0]
  if(money){
    const [whole,fraction='']=money.replace(/[,，]/gu,'').match(/\d+(?:\.\d+)?/)[0].split('.')
    const exponent=money.includes('亿')?8:money.includes('万')?4:0
    if(fraction.length<=exponent){
      const yuan=BigInt(whole+fraction.padEnd(exponent,'0'))
      add(query.replace(money,yuan+'元'))
      if(yuan>=10000n&&yuan%10000n===0n)add(query.replace(money,(yuan/10000n)+'万元'))
    }
  }
  if(/有限责任公司|有限公司/u.test(query))add(query.replace(/有限责任公司|有限公司/u,s=>s==='有限公司'?'有限责任公司':'有限公司'))
  for(const q of extra)add(q.trim())
  return out
}

export function generateRetrievalPlan(text,scope,prior,budget){
  let proposal
  try{proposal=JSON.parse(text)}catch{return {queries:[],reason:'planner_invalid_json'}}
  if(!Array.isArray(proposal?.queries)||proposal.queries.length>20||Object.keys(proposal).some(k=>!['queries','needMore'].includes(k)))return {queries:[],reason:'planner_invalid_plan'}
  const queries=[]
  for(const item of proposal.queries){
    if(!item||typeof item.query!=='string'||item.query.length>1000||
        Object.keys(item).some(k=>!['query','mode','priority','reason','caseId'].includes(k))||
        item.caseId!==undefined&&item.caseId!==scope)return {queries:[],reason:'planner_scope_invalid'}
    if(item.mode!==undefined && !['text','keyword','hybrid'].includes(item.mode) ||
        item.priority!==undefined && !Number.isFinite(item.priority) ||
        item.reason!==undefined && typeof item.reason!=='string')return {queries:[],reason:'planner_invalid_plan'}
    const query=item.query.trim()
    if(!query||[...prior,...queries].some(q=>similarity(q,query)>=0.85))continue
    if(prior.length+queries.length>=budget)continue
    queries.push(query)
  }
  return {queries,reason:queries.length?null:'planner_no_new_query'}
}

export function extractEvidenceLeads(hits){
  return hits.filter(h=>h.chunkId&&h.sourceRevision).slice(0,20).map(h=>({
    sourceId:h.chunkId,revision:h.sourceRevision,quote:Array.from(h.content.slice(0,801)).slice(0,400).join(''),status:'candidate'
  }))
}


import { randomUUID } from 'node:crypto'
import { rerankChunks } from './upstream/knowledge-store-ref/main/knowledge/retrieval/rerankService.js'
import { businessRequest } from './materials-owner.mjs'

const api = '/v1/dsh/plugin-api/api/juscite-'
export function reviewedRetrieval({config={},complete,assertOutbound,request=businessRequest,timeoutMs=15000}) {
  const tickets=new Map()
  const {rerank,semanticExpansion}=config
  const model=semanticExpansion?.model || config.model || 'auto'
  const semantic=semanticExpansion?.enabled===true && Boolean(model)
  const configured=Boolean(rerank?.apiBase && rerank.apiKey && rerank.model && rerank.enabled!==false)
  return async ({input,hits,plan,signal,headers,isCurrent})=>{
    const {caseId,query,review}=input
    plan.semanticEnabled=semantic
    plan.rerankEnabled=configured
    const ask=semantic && plan.queries.length<6 && !exactQuestion(query) && hits.length < Math.min(3,input.topK)
    const rank=configured && !exactQuestion(query) && hits.length>1
    if (!ask && !rank) return
    if (!review || !['current_case','case'].includes(input.scope)) {
      plan.reasons.push('review_required')
      return
    }
    const caller=(path,body)=>request(api+path,body,headers,signal)
    const ticket=tickets.get(review.ticket)
    if(review.ticket) tickets.delete(review.ticket)
    let url, identity
    try {
      if(rank) {
        url=new URL(rerank.apiBase)
        if((url.protocol!=='https:' && !(url.protocol==='http:' && url.hostname==='127.0.0.1')) ||
          url.username || url.password || url.search || url.hash) throw Error('rerank_url_invalid')
      }
      const actor=await caller('cases/access/preview',{})
      const grant=await caller('cases/access/check',{caseId,resourceType:'case',resourceId:caseId,action:'export'})
      if(!actor.principalId || grant.allowed!==true || grant.caseId!==caseId)throw Error('export_denied')
      identity=JSON.stringify([actor.principalId,new Headers(headers).get('cookie'),caseId,query,input.scope,
        input.currentDocumentId,input.filter,input.topK,plan.queries,ask,rank,hits.map(h=>[h.chunkId,h.indexVersion,h.sourceRevision])])
      if(review.preview===true && !review.ticket){
        const texts=[query,...(rank ? hits.map(hit=>hit.content) : [])]
        const safe=await caller('workspace/privacy/preflight',{texts})
        if(safe.review!=='unreviewed'||safe.ready!==false||safe.texts?.length!==texts.length ||
          !safe.texts.every(text=>typeof text==='string'))throw Error('preflight_unavailable')
        const [q,...documents]=safe.texts
        const payload={}
        if(ask)payload.pi={model,messages:[{role:'user',content:'只返回 JSON {"queries":[{"query":"检索词"}]}，最多 '+(6-plan.queries.length)+' 条。仅生成问题的检索变体，不补充事实。问题为 '+JSON.stringify(q)}]}
        if(rank)payload.rerank={url:url.href,body:{model:rerank.model,query:q,documents,top_n:documents.length}}
        const key=randomUUID()
        const expires=Date.now()+120000
        for(const [id,val] of tickets)if(val.expires<=Date.now())tickets.delete(id)
        if(tickets.size>=32)tickets.delete(tickets.keys().next().value)
        tickets.set(key,{identity,payload,expires})
        plan.preview={ticket:key,payload,expires}
        return
      }
      if(!ticket || review.confirm!==true || ticket.identity!==identity || ticket.expires<=Date.now())throw Error('preview_expired')
      const gate=await request('/v1/juscite.airplane.gate/state',undefined,headers,signal)
      if(gate.enabled!==false || ticket.expires<=Date.now() || !isCurrent())throw Error('outbound_denied')
      signal.throwIfAborted()
      if(ask)assertOutbound('pi-model-provider')
      if(rank)assertOutbound(url.hostname)
    } catch(error) {
      signal.throwIfAborted()
      plan.reasons.push(error.message==='preview_expired'?'preview_expired':'review_unavailable')
      return
    }
    const {pi,rerank:approved}=ticket.payload
    await Promise.all([
      ask && (async()=>{
        const deadline=AbortSignal.timeout(timeoutMs)
        try{
          const result=await complete({...pi,signal:AbortSignal.any([signal,deadline]),timeoutMs,toolPolicy:'none',memoryPolicy:'none'})
          signal.throwIfAborted()
          deadline.throwIfAborted()
          plan.usage=result.usage
          const next=generateRetrievalPlan(result.text,caseId,plan.queries,6)
          if(next.reason)plan.reasons.push(next.reason)
          plan.queries.push(...next.queries)
          plan.semanticApplied=next.queries.length>0
        }catch(error){
          signal.throwIfAborted()
          plan.reasons.push(deadline.aborted?'planner_timeout':'planner_failed')
        }
      })(),
      rank && (async()=>{
        const result=await rerankChunks({query,chunks:hits,signal,timeoutMs,rerank:async({signal})=>{
          const response=await fetch(approved.url,{method:'POST',headers:{'content-type':'application/json',
            authorization:'Bearer '+rerank.apiKey},body:JSON.stringify(approved.body),signal,redirect:'error'})
          if(!response.ok){
            await response.body?.cancel()
            throw Object.assign(Error('rerank_http'),{reason:'rerank_http_'+response.status})
          }
          const body=await response.json().catch(error=>{throw Object.assign(error,{reason:'rerank_bad_json'})})
          if(!Array.isArray(body?.results))return []
          return body.results.map(row=>({index:row?.index,score:row?.relevance_score??row?.score}))
        }})
        plan.rerankApplied=result.applied
        if(result.degradationReason)plan.reasons.push(result.degradationReason)
        if(result.applied) hits.splice(0,hits.length,...result.chunks)
      })()
    ])
  }
}
