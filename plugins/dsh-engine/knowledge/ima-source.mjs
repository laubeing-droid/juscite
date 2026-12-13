import {fail,call,caseAccess,catalog} from './qa/groups.js'
import {businessRequest} from './materials-owner.mjs'

export const IMA_RESEARCH_TIMEOUT_SECONDS=210
export const SERVER='ima-knowledge-base'
export const LIST=SERVER+'/list_available_knowledge_bases',ASK=SERVER+'/research_ima'

export function resolveImaCatalogSelection(question,available){
  if(/(?:仅|只).{0,10}(附件|本地|本文|本案材料|当前材料|法宝)|(?:不用|不使用|不要|禁止|无需).{0,12}(IMA|外部|云)|先.{0,8}(计划|规划)|(?:优先|先查).{0,6}法宝/i.test(question))return []
  const query=question.normalize('NFKC').toLowerCase()
  const terms=new Set()
  for(const [word] of query.matchAll(/[a-z0-9]+|[\p{Script=Han}]+/gu)){
    if(/^\w+$/.test(word))terms.add(word)
    else for(let i=1;i<word.length;i++)terms.add(word.slice(i-1,i+1))
  }
  const ranked=available.map(row=>{
    const name=row.name.normalize('NFKC').toLowerCase()
    const desc=(row.description||'').normalize('NFKC').toLowerCase()
    let score=0
    for(const token of terms)score+=name.includes(token)?2:desc.includes(token)?1:0
    return {id:row.id,score}
  }).filter(row=>row.score>0).sort((a,b)=>b.score-a.score)
  if(!ranked.length)return []
  const broad=query.length>=120||/分别|综合|全面|同时|研究报告|包括|系统|多源|综述|以及|越多越好|不少于|与.{0,16}关系/.test(query)
  return ranked.slice(0,2).filter(row=>row.score>=ranked[0].score*(broad?.45:.72)).map(row=>row.id)
}

export async function listImaSources(threadId,hook){
  if(typeof threadId!=='string'||!threadId||threadId.length>180)return null
  const {headers,signal}=hook
  const snapshot=await businessRequest('/v1/runtime/mcp/catalog',undefined,headers,signal)
  // Only the native owner can supply the lease. The connector's name and annotations alone prove nothing.
  const generation=snapshot.ima?.generation
  if(!generation||!snapshot.enabled||!snapshot.initialized)return null
  const tools=snapshot.tools.filter(t=>t.serverId===SERVER)
  if(tools.length!==2||![LIST,ASK].every(id=>tools.some(t=>t.toolId===id&&t.transport==='stdio'&&
    t.trustScope==='user'&&t.policy!=='never'&&t.annotations?.readOnlyHint===true&&t.annotations.destructiveHint!==true)))return null
  const ask=tools.find(t=>t.toolId===ASK).inputSchema
  const list=tools.find(t=>t.toolId===LIST).inputSchema
  if(ask?.type!=='object'||ask.properties?.question?.type!=='string'||ask.properties?.libraryIds?.type!=='array'||
    ask.properties.libraryIds.items?.type!=='string'||list?.type!=='object'||list.required?.length)return null
  const who=await call('workspace/access/authorize',undefined,hook)
  const owner=who.ok&&who.enabled===false&&!who.authenticated?'local':
    who.ok&&who.authenticated&&who.localOwner?who.principalId:null
  if(!owner)return null
  const thread=await businessRequest('/v1/threads/'+encodeURIComponent(threadId),undefined,headers,signal)
  if(thread.id!==threadId)fail('ima_thread_invalid',403)
  if(thread.caseId)await caseAccess(thread.caseId,'export',hook)
  const turn=thread.turns?.find(row=>row.id===thread.runningTurnId&&row.status==='running'&&!row.background)
  if(!turn)fail('ima_active_turn_required',409)
  const key=JSON.stringify([owner,threadId,thread.caseId,turn.id,generation])
  return {generation,threadId,turnId:turn.id,key,owner}
}

export async function localResults(ks,question,hook,retrieve){
  const who=await call('workspace/access/authorize',undefined,hook)
  if(!who.ok||who.enabled!==false&&!who.localOwner)fail('ima_scope_changed',403)
  const actor=who.authenticated?{tenant:'user:'+who.principalId,principal:who.principalId}:{tenant:'local',principal:'local'}
  const available=await catalog(ks,actor,hook)
  const results=[]
  for(const {wiki_id,name} of available){
    const current=await retrieve(ks,{wiki_id,query:question,limit:5})
    results.push({name,wiki_id,state:current.state,hits:current.results||[]})
  }
  return results
}
