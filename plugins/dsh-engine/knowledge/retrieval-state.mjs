import { DEFAULT_WIKI_NAME } from './ks-host.mjs'

const labels={
  rag_disabled:'未配置知识库或已关闭检索',
  index_pending:'摄取尚未完成，请查看知识库状态',
  ready_no_hits:'知识库已就绪，本次无命中',
  ready:'知识库已就绪',
  ks_unavailable:'本地知识服务不可达，请检查服务状态',
  wiki_not_ready:'目标库尚未就绪，诊断不会创建知识库',
  invalid_query:'请输入有效查询并核对检索参数'
}
function status(state,other={}){return {state,hint:labels[state],...other}}
const unavailable=()=>status('ks_unavailable',{error:'knowledge_unreachable: ks_unavailable'})

export async function retrievalStatus(ks,wikiId){
  if(wikiId!==undefined&&(typeof wikiId!=='string'||!/^[a-zA-Z0-9_-]{1,200}$/.test(wikiId)))return status('invalid_query',{error:'invalid_wiki_id'})
  let sidecar={ok:false}
  try{
    const {ok,pid,port}=await ks.probe()
    sidecar={ok,pid,port,dead:ok?null:'knowledge_unreachable: ks_unavailable'}
    if(!ok)return {...unavailable(),ks:sidecar,wiki:null}
    if(ks.cfg?.ragEnabled===false)return status('rag_disabled',{ks:sidecar,wiki:null})
    if(wikiId===undefined){
      let offset=0
      do{
        const list=await ks.call('/wiki/list',{team_id:'local',limit:100,offset})
        wikiId=list.items.find(v=>v.name===DEFAULT_WIKI_NAME)?.wiki_id
        offset+=list.items.length
        if(!list.items.length||!list.total||offset>=list.total)break
      }while(!wikiId)
      if(!wikiId)return status('rag_disabled',{ks:sidecar,wiki:null,error:'knowledge_wiki_not_initialized: rag_disabled'})
    }
    const row=await ks.call('/wiki/get',{team_id:'local',wiki_id:wikiId})
    if(row.wiki_id!==wikiId||row.team_id!=='local')return status('rag_disabled',{ks:sidecar,wiki:null,error:'knowledge_wiki_not_found: rag_disabled'})
    const wiki={wiki_id:wikiId,name:row.name,status:row.status,page_count:row.page_count??null,
      ...(row.sync_error?{error:'摄取失败，请检查资料与模型配置'}:{})}
    return status(row.status==='ready'?'ready':'index_pending',{ks:sidecar,wiki})
  }catch(e){
    if(e.ksStatus===404)return status('rag_disabled',{ks:sidecar,wiki:null,error:'knowledge_wiki_not_found: rag_disabled'})
    return {...unavailable(),ks:{...sidecar,ok:false},wiki:null}
  }
}

export async function retrieve(ks,body,mode='search'){
  const compare=mode==='compare',diagnostic=mode!=='search'
  const query=typeof body?.query==='string'?body.query.trim():''
  const {wiki_id,limit=20,hop=0}=body||{}
  const empty={results:[],links:[],count:0,wiki_id:wiki_id??null}
  const diagnosticInfo={requested:{wiki_id:wiki_id??null,limit:body?.limit??null,hop:body?.hop??null},
    forwarded:null,hitCount:null,rejectionReasons:'不可得'}
  if(!query||!Number.isSafeInteger(limit)||limit<=0||!Number.isInteger(hop)||hop<0||hop>5||
    (diagnostic&&(limit>100||query.length>4000))||
    (compare&&(!wiki_id||Object.keys(body).some(key=>!['wiki_id','limit','query'].includes(key))))){
    return status('invalid_query',{error:'knowledge_client_api: query 必填，limit 为正整数，hop 为 0..5，对比固定 0 和 2'})
  }
  const info=await retrievalStatus(ks,wiki_id)
  if(info.state==='invalid_query')return info
  if(info.state!=='ready'){
    if(diagnostic)return {...diagnosticInfo,...status(info.state==='ks_unavailable'?'ks_unavailable':'wiki_not_ready'),
      reason:info.state,...(compare?{comparable:false,failedBranch:'preflight'}:{})}
    return {...empty,query,wiki_id:info.wiki?.wiki_id??empty.wiki_id,state:info.state,hint:info.hint,error:info.error}
  }
  const id=info.wiki.wiki_id
  const search=async hops=>{
    const data=await ks.call('/wiki/search',{team_id:'local',wiki_id:id,query,limit,hop:hops})
    if(!Array.isArray(data?.results)||data.results.some(r=>typeof r?.path!=='string'||!r.path)||
      (data.count!=null&&data.count!==data.results.length))throw Error('invalid_search_response')
    return data
  }
  const actual={limit,hop}
  if(!compare){
    try{
      const {results,links=[]}=await search(hop)
      const result=status(results.length?'ready':'ready_no_hits')
      if(diagnostic)return {...diagnosticInfo,...result,wiki_id:id,forwarded:actual,hitCount:results.length}
      return {...result,query,wiki_id:id,count:results.length,results,links}
    }catch{
      return diagnostic?{...diagnosticInfo,...unavailable(),wiki_id:id,forwarded:actual}:{...empty,...unavailable(),wiki_id:id}
    }
  }
  const plans=[]
  const base={wiki_id:id,noImmutableSnapshot:true,notice:'同库串行查询，无不可变快照。差异不能证明相关度、性能或法律权威。'}
  for(const branch of [0,2]){
    try{
      const {results}=await search(branch)
      plans.push({limit,hop:branch,paths:results.map(hit=>hit.path),hitCount:results.length})
    }catch{
      return {...base,...unavailable(),comparable:false,failedBranch:branch}
    }
  }
  const [first,second]=plans.map(p=>new Set(p.paths))
  const intersection=[...first].filter(path=>second.has(path))
  plans[0].only=[...first].filter(path=>!second.has(path))
  plans[1].only=[...second].filter(path=>!first.has(path))
  return {...base,...status(first.size||second.size?'ready':'ready_no_hits'),comparable:true,plans,intersection}
}

