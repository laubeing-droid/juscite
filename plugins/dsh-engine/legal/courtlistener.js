import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import dns from 'node:dns'
import https from 'node:https'
import { BlockList, isIPv4 } from 'node:net'
const fail = code => {throw Object.assign(new Error(code),{code})}
const origin='https://www.courtlistener.com'
const api=origin+'/api/rest/v4/'
const official = new Set(['www.courtlistener.com'])
const blocked = new BlockList()
for (const [address,bits] of [
  ['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],
  ['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],
  ['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3],
]) blocked.addSubnet(address,bits)

function checkedURL(url) {
  const target=new URL(url)
  if (target.protocol!=='https:'||!official.has(target.hostname)||target.port||target.username||target.password||target.hash)
    fail('authority_destination_blocked')
  return target
}

async function officialGet(ctx,url,signal,token,body) {
  const target=checkedURL(url)
  signal.throwIfAborted()
  try {ctx.connection.assertOutbound(target.hostname)} catch {fail('authority_outbound_denied')}
  // Only A records can reach the socket. No fallback DNS lookup, proxy or redirects.
  const resolver=new dns.promises.Resolver({timeout:4000,tries:1})
  const cancel=()=>resolver.cancel()
  signal.addEventListener('abort',cancel,{once:true})
  const addresses=await resolver.resolve4(target.hostname).finally(()=>signal.removeEventListener('abort',cancel))
  if (!addresses.length||addresses.some(ip=>!isIPv4(ip)||blocked.check(ip))) fail('authority_private_blocked')
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    https.request({method:body?'POST':'GET',host:addresses[0],port:443,servername:target.hostname,path:target.pathname+target.search,
      headers:{...(body?{'content-type':'application/x-www-form-urlencoded'}:{}),Authorization:'Token '+token,host:target.hostname,'user-agent':'Juscite authority-source/1','accept-encoding':'identity'},
      signal,agent:false},resolve).once('error',reject).end(body)
  })
}


const id=value=>{
  if(!/^[1-9]\d{0,14}$/.test(String(value)))fail('cl_invalid_id')
  return Number(value)
}
const cite=/^(\d{1,4}) ([A-Za-z.' ]{1,22}(?:2d|3d|4th|5th)?) (\d{1,5})$/
const date=()=>new Date().toISOString()
const source=clusterId=>origin+'/opinion/'+id(clusterId)+'/'
const compact=row=>{
  const clusterId=id(row.cluster_id??row.cluster?.id??row.id)
  return {clusterId,caseName:row.caseName||row.case_name||row.caseNameFull,
    court:row.court||row.court_id,filed:row.date_filed||row.dateFiled,
    citation:row.citation??row.citations,sourceURL:source(clusterId),verified:false}
}
function page(text,{offset=0,maxChars=12000}){
  if(!Number.isSafeInteger(offset)||offset<0||offset>text.length||
     !Number.isSafeInteger(maxChars)||maxChars<1||maxChars>50000)fail('cl_range')
  const end=Math.min(text.length,offset+maxChars)
  return {text:text.slice(offset,end),offset,end,truncated:end<text.length,remaining:text.length-end,next:end<text.length?end:null}
}
function getBulkCitationLookup(bulk,match){
  if(!bulk)return {status:'not_installed'}
  try{
    const rows=bulk.prepare('SELECT DISTINCT cluster_id FROM courtlistener_citation_index WHERE volume=? AND reporter=? AND page=? LIMIT 101').all(...match.slice(1))
    if(!rows.length)return {status:'miss'}
    return {status:'partial',reason:'cluster_metadata_missing',clusterIds:rows.slice(0,100).map(r=>id(r.cluster_id)),truncated:rows.length>100}
  }catch{return {status:'index_error'}}
}
import { extractCaseCitations } from './upstream/authority-extract.mjs'
import { reviewOutboundPayload } from './search-privacy.js'

async function publicCitation(text){
  const result=await reviewOutboundPayload({confirmed_terms:[text]},{
    reviewer:({confirmed_terms:[value]})=>{
      const hit=extractCaseCitations(value).items[0]
      return {ok:hit?.kind==='case'&&hit.raw===value&&cite.test(value),code:'cl_public_citation_required'}
    }
  })
  if(result.status!=='allowed')fail(result.code)
}

export function courtListener(ctx,db,dir,dispose){
  const key='courtlistener.token'
  const stopped=new Set()
  const active=new Set()
  let reachable=null,bulk,bulkError=false
  db.exec('CREATE TABLE IF NOT EXISTS connector(enabled INTEGER); INSERT INTO connector SELECT 0 WHERE NOT EXISTS(SELECT 1 FROM connector)')
  const enabled=()=>!!db.prepare('SELECT enabled FROM connector').get().enabled
  const bulkFile=join(dir,'courtlistener-bulk','index.sqlite')
  const installed=()=>{
    bulkError=false
    if(!existsSync(bulkFile)){bulk?.close();bulk=null;return false}
    try{
      bulk??=new DatabaseSync(bulkFile,{readOnly:true})
      return !!bulk.prepare('SELECT volume,reporter,page,cluster_id FROM courtlistener_citation_index LIMIT 1').get()
    }catch{bulkError=true;bulk?.close();bulk=null;return false}
  }
  dispose(()=>{for(const request of active)request.abort();bulk?.close()})
  async function tokenProvider(){
    try{return await ctx.keychain.get(key)}catch{fail('cl_keychain_unavailable')}
  }
  async function execute(action,args,exec){
    if(action==='bulk'){
      if(exec.tool||process.env.JUSCITE_TEAM_MODE==='1'||args.publicConfirmed!==true)fail('cl_public_confirmation_required')
      if(!Array.isArray(args.rows)||!args.rows.length||args.rows.length>5000)fail('cl_batch_size')
      const records=args.rows.map(row=>{
        if(![row.volume,row.reporter,row.page].every(v=>typeof v==='string'&&v.trim()===v)||
           !/^\d{1,4}$/.test(row.volume)||!/^\d{1,5}$/.test(row.page)||!/^([A-Za-z.' ]{1,22})(?:2d|3d|4th|5th)?$/.test(row.reporter))
          fail('cl_invalid_index_row')
        return [row.volume,row.reporter,row.page,id(row.cluster_id)]
      })
      bulk?.close()
      bulk=null
      mkdirSync(join(dir,'courtlistener-bulk'),{recursive:true})
      const writer=new DatabaseSync(bulkFile)
      try{
        writer.exec('CREATE TABLE IF NOT EXISTS courtlistener_citation_index(volume TEXT NOT NULL,reporter TEXT NOT NULL,page TEXT NOT NULL,cluster_id INTEGER NOT NULL,UNIQUE(volume,reporter,page,cluster_id));'+
          'CREATE INDEX IF NOT EXISTS courtlistener_citation_lookup_idx ON courtlistener_citation_index(volume,reporter,page);BEGIN IMMEDIATE')
        const insert=writer.prepare('INSERT OR IGNORE INTO courtlistener_citation_index(volume,reporter,page,cluster_id) VALUES(?,?,?,?)')
        let written=0
        for(const row of records)written+=insert.run(...row).changes
        writer.exec('COMMIT')
        return {written,bulkInstalled:installed()}
      }finally{writer.close()}
    }
    if(action==='configure'){
      if(args.token!==undefined||args.clear===true){
        if(exec.tool)fail('cl_ui_required')
        if(args.clear!==true&&(typeof args.token!=='string'||!/^[a-zA-Z0-9_.-]{8,256}$/.test(args.token)))fail('cl_invalid_token')
        for(const request of active)request.abort()
        try{if(args.clear===true)await ctx.keychain.delete(key);else await ctx.keychain.set(key,args.token)}
        catch{fail('cl_keychain_unavailable')}
        reachable=null
      }
      if(args.enabled===false||args.clear===true){
        for(const request of active)request.abort()
        db.exec('UPDATE connector SET enabled=0')
      }else if(args.enabled===true)db.exec('UPDATE connector SET enabled=1')
      action='status'
    }
    if(action==='status'){
      let configured=false,code
      try{configured=!!await tokenProvider()}catch(error){code=error.code}
      return {configured,masked:configured?'••••••':null,tokenSource:configured?'keychain':null,
        enabled:enabled(),reachable,bulkInstalled:installed(),bulkError:bulkError?'index_error':null,code}
    }
    if(!enabled())fail('cl_disabled')
    const turn=exec.turnId
    if(turn&&stopped.has(turn))fail('cl_turn_stopped')
    const fetchedAt=date()
    const meta={fetchedAt,asof:fetchedAt,verified:false,effectivity:'UNKNOWN'}
    const controller=new AbortController()
    active.add(controller)
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(45000),...(exec.signal?[exec.signal]:[])])
    async function courtlistenerFetch(path,body){
      if(turn&&stopped.has(turn))fail('cl_turn_stopped')
      const token=await tokenProvider()
      if(!token)fail('cl_token_required')
      if(!enabled())fail('cl_disabled')
      if(args.publicConfirmed!==true)fail('cl_public_confirmation_required')
      const url=checkedURL(new URL(path,api))
      let response
      try{response=await officialGet(ctx,url,signal,token,body)}
      catch{if(!signal.aborted)reachable=false;fail(signal.aborted?'cl_cancelled':'cl_unreachable')}
      if(response.statusCode!==200){
        response.destroy()
        reachable=false
        if(response.statusCode===429){
          if(turn)stopped.add(turn)
          controller.abort()
          fail('cl_rate_limited')
        }
        fail(response.statusCode===404?'cl_not_found':'cl_http_error')
      }
      let size=0,chunks=[]
      for await(const chunk of response){
        if((size+=chunk.length)>8*1024*1024)fail('cl_size_limit')
        chunks.push(chunk)
      }
      const text=Buffer.concat(chunks).toString()
      if(text.includes(token))fail('cl_sensitive_response')
      const value=JSON.parse(text)
      if(JSON.stringify(value).includes(token))fail('cl_sensitive_response')
      signal.throwIfAborted()
      reachable=true
      return value
    }
    async function searchCourtlistenerCaseLaw(){
      const query=args.query?.trim()
      if(!query||query.length>250||exec.tool&&!cite.test(query))fail('cl_public_citation_required')
      if(cite.test(query))await publicCitation(query)
      else if((await reviewOutboundPayload({confirmed_terms:[query]})).status!=='allowed')fail('cl_privacy_review_required')
      const params=new URLSearchParams({type:'o',q:query})
      if(args.court){
        if(!/^[a-z0-9_-]{1,24}$/i.test(args.court))fail('cl_bad_court')
        params.set('court',args.court)
      }
      const data=await courtlistenerFetch('search/?'+params)
      const limit=Math.min(20,Math.max(1,Number(args.limit)||10))
      const results=data.results.slice(0,limit).map(compact)
      return {...meta,results,status:results.length?'candidate':'no_results',truncated:!!data.next||data.results.length>limit}
    }
    async function getCourtlistenerCases(){
      const ids=Array.from(new Set((args.clusterIds||[args.clusterId]).map(id)))
      if(!ids.length||ids.length>40)fail('cl_batch_size')
      const results=[]
      for(let i=0;i<ids.length;i+=4){
        const batch=await Promise.allSettled(ids.slice(i,i+4).map(async clusterId=>{
          const row=await courtlistenerFetch('clusters/'+clusterId+'/')
          if(id(row.id)!==clusterId)fail('cl_cluster_mismatch')
          return {...compact(row),opinionIds:(row.sub_opinions||[]).map(x=>id(String(x).match(/(\d+)\/?$/)?.[1]))}
        }))
        if(batch.some(r=>r.reason?.code==='cl_rate_limited'))fail('cl_rate_limited')
        results.push(...batch.map((r,n)=>r.value||{clusterId:ids[i+n],code:r.reason?.code||'cl_unavailable'}))
      }
      return {...meta,results,status:results.every(x=>x.code)?'unavailable':results.some(x=>x.code)?'partial':'metadata'}
    }

    async function getCourtlistenerCaseOpinions(){
      const clusterId=id(args.clusterId),opinionId=id(args.opinionId)
      let path='opinions/?cluster='+clusterId,pages=0,matched
      while(path&&pages<10){
        const data=await courtlistenerFetch(path)
        pages++
        for(const row of data.results){
          if(id(row.id)!==opinionId)continue
          const owner=String(row.cluster?.id??row.cluster??row.cluster_id??'').match(/(\d+)\/?$/)?.[1]
          if(Number(owner)!==clusterId)fail('cl_cluster_mismatch')
          matched=row
        }
        path=data.next
        if(path){
          const next=checkedURL(new URL(path,api))
          if(next.pathname!=='/api/rest/v4/opinions/'||next.searchParams.getAll('cluster').join()!==String(clusterId))
            fail('cl_invalid_next')
        }
        if(matched&&!path)break
      }
      const detail={...meta,clusterId,opinionId,pages,pagesTruncated:!!path,sourceURL:source(clusterId)+'#'+opinionId}
      if(!matched)return {...detail,status:path?'partial':'opinion_not_found',truncated:!!path}
      const html=matched.html_with_citations||matched.html||matched.html_lawbox
      const text=matched.plain_text?.trim()?matched.plain_text:String(html||'').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim()
      if(!text)return {...detail,status:'text_unavailable'}
      const slice=page(text,args)
      const result={...detail,...slice,truncated:slice.truncated||!!path,status:path?'partial':'opinion',
        sourceFormat:matched.plain_text?.trim()?'plain_text':'html_text'}
      if(action==='read_case')return result
      const quote=args.quote
      if(typeof quote!=='string'||!quote.trim()||quote.length>8000)fail('cl_quote_required')
      const at=text.indexOf(quote,slice.offset)
      return {...result,match:at<0?null:{start:at,end:at+quote.length,excerpt:text.slice(Math.max(0,at-70),at+quote.length+70)},
        quotePresent:at>=0,scope:'仅核对此条意见中的原文，不判断效力'}
    }
    async function verifyCourtlistenerCitations(){
      if(args.quote){
        if(args.citation)fail('cl_verify_separately')
        return getCourtlistenerCaseOpinions()
      }
      const match=cite.exec(args.citation)
      if(!match)fail('cl_public_citation_required')
      await publicCitation(args.citation)
      const local=installed()?getBulkCitationLookup(bulk,match):{status:bulkError?'index_error':'not_installed'}
      if(local.clusterIds)return {...meta,...local,bulk:local}
      if(!await tokenProvider())return {...meta,status:'unavailable',code:'cl_token_required',bulk:local}
      const data=await courtlistenerFetch('citation-lookup/',new URLSearchParams({text:args.citation}).toString())
      const rows=data.map(row=>({citation:row.citation,status:row.status,clusters:(row.clusters||[]).map(compact)}))
      return {...meta,bulk:local,results:rows,status:rows.some(row=>row.clusters.length)?'candidate':rows.some(row=>row.status!==404)?'partial':'no_results'}
    }
    try{
      if(action==='search')return await searchCourtlistenerCaseLaw()
      if(action==='get_cases')return await getCourtlistenerCases()
      if(action==='verify_citations')return await verifyCourtlistenerCitations()
      if(['read_case','find_in_case'].includes(action))return await getCourtlistenerCaseOpinions()
      fail('cl_unknown_action')
    }finally{active.delete(controller)}
  }
  return execute
}
