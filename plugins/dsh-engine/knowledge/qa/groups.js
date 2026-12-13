import { randomUUID } from 'node:crypto'
import { businessRequest } from '../materials-owner.mjs'

export function fail(code,status=400) { throw Object.assign(new Error(code),{status,code}) }
export function ids(input) {
  if (!Array.isArray(input)||input.length>100||input.some(i=>typeof i!=='string'||!i.trim()||i!==i.trim()||i.length>160)) fail('qa_selection_invalid')
  return [...new Set(input)]
}
export const call = (path,body,{headers,signal}) => businessRequest('/v1/dsh/plugin-api/api/juscite-'+path,body,headers,signal)
export async function identity(hook) {
  const state=await call('workspace/access/authorize',undefined,hook)
  if (state.ok && state.enabled===false && !state.authenticated) return {tenant:'local',principal:'local'}
  if (!state.ok || !state.authenticated || !state.principalId) fail('qa_login_required',403)
  const principal=state.principalId
  if (!state.teamRole && state.localOwner) return {tenant:'user:'+principal,principal}
  const prefs=await call('workspace/team/prefs',undefined,hook)
  if (!prefs.ok || !prefs.organizationId || prefs.principalId!==principal) fail('qa_login_required',403)
  return {principal,tenant:'org:'+prefs.organizationId,team:true}
}
export async function caseAccess(caseId,action,hook) {
  if (typeof caseId!=='string'||!caseId.trim()) fail('qa_case_required')
  const grant=await call('cases/access/check',{resourceType:'case',resourceId:caseId,caseId,action},hook)
  if (!grant.allowed||grant.caseId!==caseId) fail('qa_case_denied',403)
}
export async function catalog(ks,actor,hook,permission='read') {
  const {items}=await ks.call('/wiki-groups',{...actor,action:'catalog'})
  if (!actor.team) return items
  const views=await Promise.all(items.map(async item=>{
    try {
      const grant=await call('workspace/team/authorize',{kind:'wiki',resourceId:item.wiki_id,action:permission},hook)
      return grant.allowed===true&&grant.principalId===actor.principal ? item : null
    } catch(error) {
      if(error.status===404&&error.code==='team_not_found')return null
      throw error
    }
  }))
  return views.filter(Boolean)
}
async function visible(ks,actor,hook) {
  const [items,{groups}]=await Promise.all([catalog(ks,actor,hook),ks.call('/wiki-groups',{...actor,action:'list'})])
  const keys=new Set(items.map(v=>v.wiki_id))
  return {items,groups:groups.map(g=>({...g,members:g.members.filter(id=>keys.has(id))}))}
}
export function details(content) {
  const header=String(content).match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1]||''
  const field=k=>new RegExp('^'+k+':[ \\t]*(.+)$','m').exec(header)?.[1]?.trim().replace(/^["']|["']$/g,'')||null
  const raw=header.match(/^sources:\s*\[([^\]]*)\]/m)?.[1]?.split(',') ||
    header.match(/^sources:[ \t]*\r?\n((?:[ \t]*-.*(?:\r?\n|$))+)/m)?.[1]?.split('\n').map(x=>x.replace(/^\s*-\s*/,''))||[]
  return {book:field('book'),author:field('author'),edition:field('edition'),page:field('page'),
    kind:field('kind'),maintainer:field('maintainer'),sources:raw.map(v=>v.trim().replace(/^["']|["']$/g,'')).filter(Boolean)}
}
export async function library(ks,input,hook,mode='groups') {
  const actor=await identity(hook)
  const {items,groups}=await visible(ks,actor,hook)
  const action=mode==='groups'?input.action:mode
  if (action==='list') return {items,groups}
  const group=groups.find(g=>g.id===input.groupId)
  const allowed=new Map(items.map(item=>[item.wiki_id,item]))
  if (action==='search') {
    if (input.groupId&&!group) fail('wiki_group_unavailable',404)
    const selection=group?group.members:ids(input.wikiIds)
    const query=typeof input.query==='string'&&input.query.trim()
    const {hop=0,limit=5}=input
    if(!query||![0,1,2].includes(hop)||!Number.isInteger(limit)||limit<1||limit>20) fail('wiki_search_invalid')
    if (selection.some(id=>!allowed.has(id))) fail('wiki_unavailable',403)
    const priority=ids(input.priority??[])
    const order=id=>priority.includes(id)?priority.indexOf(id):priority.length
    const results=await Promise.all(selection.sort((a,b)=>order(a)-order(b)).map(async id=>{
      const item=allowed.get(id)
      if(item.status!=='ready')return {...item,state:['failed','error'].includes(item.status)?'failed':'unindexed',hits:[]}
      if(!item.indexReady)return {...item,state:'failed',error:'wiki_index_unavailable',hits:[]}
      const base={team_id:'local',wiki_id:id}
      try {
        const found=await ks.call('/wiki/search',{...base,query,hop,limit})
        const paths=found.results.map(v=>v.path)
        const pages=paths.length?await ks.call('/wiki/page/read',{...base,refs:paths}):{items:[]}
        const raw=paths.length?(await ks.call('/wiki/raw/ls',base)).items:[]
        const hits=found.results.map(hit=>{
          const page=pages.items.find(v=>(v.path||v.ref)===hit.path)
          if(!page?.content)fail('wiki_page_missing',404)
          const metadata=details(page.content)
          const originals=metadata.sources.map(filename=>raw.find(entry=>entry.filename===filename)?.updated_at??null)
          return {...hit,...metadata,originalVersions:originals,wiki_id:id,version:item.version,
            original:false,layer:'wiki',relevance:'candidate',authority:'UNKNOWN',applicability:'UNKNOWN',opinion:'unverified'}
        })
        return {...item,state:hits.length?'matched':'empty',hits}
      } catch(error) { return {...item,state:'failed',error:error.code||'wiki_search_failed',hits:[]} }
    }))
    const live=await identity(hook)
    if(live.principal!==actor.principal||live.tenant!==actor.tenant)fail('wiki_unavailable',403)
    const current=await visible(ks,live,hook)
    const now=group?current.groups.find(g=>g.id===group.id)?.members||[]:selection
    const collections=results.filter(item=>now.includes(item.wiki_id)&&current.items.some(v=>v.wiki_id===item.wiki_id&&v.version===item.version))
    return {collections,scope:'local',complete:false}
  }
  if (!['create','rename','delete','members'].includes(action)) fail('wiki_group_request_invalid')
  if(action!=='create'&&!group?.editable) fail('wiki_group_denied',403)
  const request={...actor,action,id:group?.id||randomUUID()}
  if(action==='members'){
    request.add=ids(input.add??[])
    request.remove=ids(input.remove??[])
    if([...request.add,...request.remove].some(id=>!allowed.has(id))) fail('wiki_unavailable',403)
  }
  if(action==='rename'||action==='create'){
    const {name,note=group?.note??''}=input
    if(typeof name!=='string'||!name.trim()||name.length>120||typeof note!=='string'||note.length>2000)fail('wiki_group_request_invalid')
    Object.assign(request,{name:name.trim(),note})
  }
  return ks.call('/wiki-groups',request)
}

