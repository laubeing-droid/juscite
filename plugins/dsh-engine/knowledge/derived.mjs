import {randomUUID} from 'node:crypto'
import {fail} from './qa/groups.js'

export function setupDerived(db){
  db.exec(`
    CREATE TABLE IF NOT EXISTS research_task(id TEXT PRIMARY KEY,owner TEXT,case_id TEXT,updated INTEGER,body TEXT);
    CREATE INDEX IF NOT EXISTS research_owner ON research_task(owner,case_id,updated);
    CREATE TABLE IF NOT EXISTS raptor_nodes(
      owner TEXT,case_id TEXT,document_id TEXT,source_revision TEXT,index_version TEXT,tree_version TEXT,
      node_id TEXT,level INTEGER,ordinal INTEGER,summary TEXT,children TEXT,ranges TEXT,source_chunk_ids TEXT,
      PRIMARY KEY(owner,case_id,document_id,node_id));
    CREATE TABLE IF NOT EXISTS research_graph(
      owner TEXT,case_id TEXT,document_id TEXT,source_revision TEXT,index_version TEXT,graph_version TEXT,
      chunk_id TEXT,entities TEXT,edges TEXT,evidence_chunk_ids TEXT,
      PRIMARY KEY(owner,case_id,document_id,chunk_id));
    CREATE TRIGGER IF NOT EXISTS research_retire AFTER UPDATE OF current_index_version,status ON knowledge_documents
    WHEN OLD.current_index_version IS NOT NEW.current_index_version OR NEW.status='deleted'
    BEGIN
      DELETE FROM raptor_nodes WHERE case_id=OLD.case_id AND document_id=OLD.id;
      DELETE FROM research_graph WHERE case_id=OLD.case_id AND document_id=OLD.id;
    END;
    CREATE TRIGGER IF NOT EXISTS research_removed AFTER DELETE ON knowledge_documents
    BEGIN
      DELETE FROM raptor_nodes WHERE case_id=OLD.case_id AND document_id=OLD.id;
      DELETE FROM research_graph WHERE case_id=OLD.case_id AND document_id=OLD.id;
    END;
  `)
}

const locks=new Map()
export function withDerivedBuildLock(caseId,documentId,revision,fn){
  const key=JSON.stringify([caseId,documentId,revision])
  if(locks.has(key))return locks.get(key)
  const work=Promise.resolve().then(fn).finally(()=>locks.delete(key))
  locks.set(key,work)
  return work
}

export function planTree(chunks){
  let n=chunks.length
  const levels=[]
  do{
    n=Math.ceil(n/8)
    levels.push(n)
  }while(n>1&&levels.length<4)
  return {levels,groups:levels.reduce((a,b)=>a+b,0),longDocument:chunks.length>=300||chunks.some(c=>c.page>=100)}
}

export function planLevel(chunks,previous=[]){
  const depth=(previous.at(-1)?.level||0)+1
  const items=depth===1?chunks.map(c=>({id:c.id,text:c.content,ids:[c.id]})):
    previous.filter(n=>n.level===depth-1).map(n=>({id:n.id,text:n.summary,ids:n.sourceChunkIds}))
  const groups=[]
  for(let i=0;i<items.length;i+=8){
    const group=items.slice(i,i+8)
    const ranges=group.map(({id,text})=>{
      let end=Math.min(600,text.length)
      if(/[\uD800-\uDBFF]/.test(text[end-1]))end--
      return {id,start:0,end,total:text.length,truncated:end<text.length}
    })
    groups.push({level:depth,ordinal:groups.length,children:group.map(x=>x.id),ranges,
      sourceChunkIds:group.flatMap(x=>x.ids),texts:group.map((x,j)=>x.text.slice(0,ranges[j].end))})
  }
  return groups
}

export async function buildRaptorTree(groups,complete,signal){
  const nodes=[]
  for(let i=0;i<groups.length;i+=2){
    signal.throwIfAborted()
    const batch=await Promise.allSettled(groups.slice(i,i+2).map(async({texts,...node},j)=>{
      const summary=await complete(i+j)
      if(typeof summary!=='string'||!summary.trim()||summary.length>4000)fail('invalid_summary',422)
      return {...node,id:randomUUID(),summary}
    }))
    const failure=batch.find(v=>v.status==='rejected')
    if(failure)throw failure.reason
    nodes.push(...batch.map(v=>v.value))
  }
  return nodes
}

const rules=[
  ['court',/(?:北京市?|上海市?|天津市?|重庆市?|最高|[\u4e00-\u9fff]{2,6}(?:省|市|区|县))[\u4e00-\u9fff]{0,12}?人民法院/g],
  ['statute',/(?:《[^《》\n]{1,40}》)?第[一二三四五六七八九十百千万零〇\d]+条(?:之[一二三四五六七八九十百\d]+)?(?:第[一二三四五六七八九十\d]+款)?(?:第[一二三四五六七八九十\d]+项)?/g],
  ['case',/[（(]\d{4}[）)][\u4e00-\u9fff\d]{2,20}号/g],
  ['party',/(?:原告|被告|申请人|被申请人|上诉人|被上诉人)[：:\s]*([\u4e00-\u9fffA-Za-z0-9·]{1,36}?)(?=与|诉|、|，|。|；|：|\s|$)/g],
  ['company',/[\u4e00-\u9fffA-Za-z0-9]{2,26}?(?:有限责任公司|股份有限公司|有限公司)/g]
]
export function graphRow(chunk){
  const entities=new Map(),edges=[]
  for(const [type,pattern] of rules){
    for(const match of chunk.content.matchAll(pattern)){
      const name=match[1]||match[0]
      const id=type+':'+name.normalize('NFKC')
      if(entities.size>=32&&!entities.has(id))fail('graph_too_many_entities',422)
      entities.set(id,{id,name,type,offset:match.index+match[0].indexOf(name)})
    }
  }
  const list=[...entities.values()]
  const caution=/无关|否认|不涉及|并非|不是|没有|不成立|引述|另案|他案|参见|援引|其他判例/.test(chunk.content)
  for(let i=0;i<list.length;i++)for(const target of list.slice(i+1)){
    edges.push({from:list[i].id,to:target.id,provisional:true,basis:'co-occurrence',caution})
  }
  return {id:chunk.id,entities:list,edges,evidenceChunkIds:[chunk.id]}
}

export function publishDerived(db,owner,caseId,doc,mode,rows){
  const version=randomUUID(),key=[owner,caseId,doc.documentId]
  const payload=[...key,String(doc.revision),doc.indexVersion,version]
  db.exec('BEGIN IMMEDIATE')
  try{
    if(!doc.wiki_id){
      const row=db.prepare("SELECT current_index_version,source_revision FROM knowledge_documents WHERE case_id=? AND id=? AND status='indexed'").get(caseId,doc.documentId)
      if(row?.current_index_version!==doc.indexVersion||row.source_revision!==doc.revision)fail('research_stale',409)
    }
    if(mode==='overview'){
      db.prepare('DELETE FROM raptor_nodes WHERE owner=? AND case_id=? AND document_id=?').run(...key)
      const insert=db.prepare('INSERT INTO raptor_nodes VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
      for(const r of rows)insert.run(...payload,r.id,r.level,r.ordinal,r.summary,JSON.stringify(r.children),JSON.stringify(r.ranges),JSON.stringify(r.sourceChunkIds))
    }else{
      db.prepare('DELETE FROM research_graph WHERE owner=? AND case_id=? AND document_id=?').run(...key)
      const insert=db.prepare('INSERT INTO research_graph VALUES(?,?,?,?,?,?,?,?,?,?)')
      for(const r of rows)insert.run(...payload,r.id,JSON.stringify(r.entities),JSON.stringify(r.edges),JSON.stringify(r.evidenceChunkIds))
    }
    db.exec('COMMIT')
    return version
  }catch(error){db.exec('ROLLBACK');throw error}
}

function array(text,code){
  let value
  try{value=JSON.parse(text)}catch{fail(code,409)}
  if(!Array.isArray(value))fail(code,409)
  return value
}
export function readDerived(db,owner,caseId,documents,chunks){
  const allowed=new Map(chunks.map(c=>[c.id,c.documentId]))
  const tree=[],graph=[],errors=[]
  for(const doc of documents){
    const args=[owner,caseId,doc.documentId,String(doc.revision),doc.indexVersion]
    const where=' WHERE owner=? AND case_id=? AND document_id=? AND source_revision=? AND index_version=?'
    const valid=id=>allowed.get(id)===doc.documentId
    try{
      const nodes=db.prepare('SELECT * FROM raptor_nodes'+where+' ORDER BY level,ordinal').all(...args).map(r=>{
        const sourceChunkIds=array(r.source_chunk_ids,'tree_json_invalid')
        if(!sourceChunkIds.length||!sourceChunkIds.every(valid))fail('tree_source_invalid',409)
        return {id:r.node_id,documentId:r.document_id,treeVersion:r.tree_version,level:r.level,ordinal:r.ordinal,
          summary:r.summary,sourceChunkIds,ranges:array(r.ranges,'tree_json_invalid'),children:array(r.children,'tree_json_invalid')}
      })
      tree.push(...nodes)
    }catch(error){if(!error.code?.startsWith('tree_'))throw error;errors.push({documentId:doc.documentId,code:error.code})}
    try{
      const rows=db.prepare('SELECT * FROM research_graph'+where).all(...args).map(r=>{
        const ids=array(r.evidence_chunk_ids,'graph_json_invalid')
        if(ids.length!==1||ids[0]!==r.chunk_id||!valid(ids[0]))fail('graph_source_invalid',409)
        const entities=array(r.entities,'graph_json_invalid'),edges=array(r.edges,'graph_json_invalid')
        if(entities.some(e=>!e?.id||!e.name)||edges.some(e=>!e?.provisional||!entities.some(x=>x.id===e.from)||!entities.some(x=>x.id===e.to)))fail('graph_json_invalid',409)
        return {id:r.chunk_id,version:r.graph_version,entities,edges}
      })
      graph.push(...rows)
    }catch(error){if(!error.code?.startsWith('graph_'))throw error;errors.push({documentId:doc.documentId,code:error.code})}
  }
  return {tree,graph,errors}
}

export function recall(query,chunks,{tree,graph},ranked=[]){
  const fine=/金额|日期|期限|哪天|何时|多少|条款|第.+条|[\d￥元]/.test(query)
  const overview=/概览|梳理|全篇|整份|总结|概述|主要|整体|概括/.test(query)
  const terms=[...new Set(query.match(/\d[\d,.年月日]*|[\u4e00-\u9fff]{2,}|[a-z]+/gi)||[])]
  const related=new Map(),adjacent=new Map(),entities=new Map(),chains=[]
  function connect(from,to,edge,id){
    if(!adjacent.has(from))adjacent.set(from,[])
    adjacent.get(from).push({...edge,from,to,chunkId:id})
  }
  for(const row of graph){
    for(const e of row.entities)entities.set(e.id,e)
    for(const edge of row.edges){
      connect(edge.from,edge.to,edge,row.id)
      connect(edge.to,edge.from,edge,row.id)
    }
  }
  const queue=[...entities.values()].filter(e=>query.includes(e.name)).map(e=>({path:[],id:e.id}))
  const visited=new Set()
  while(queue.length&&chains.length<100){
    const {path,id}=queue.shift()
    if(visited.has(id))continue
    visited.add(id)
    for(const edge of adjacent.get(id)||[]){
      if(path.some(s=>s.from===edge.to))continue
      const next=[...path,edge]
      chains.push(next)
      related.set(edge.chunkId,.05)
      if(next.length<3&&!edge.caution)queue.push({id:edge.to,path:next})
      if(chains.length>=100)break
    }
  }
  const summaries=overview?tree.filter(n=>n.level===1||!fine):[]
  const guided=new Set(summaries.filter(n=>terms.some(t=>n.summary.includes(t))).flatMap(n=>n.sourceChunkIds))
  const words=terms.flatMap(term=>/^[\u4e00-\u9fff]{3,}$/.test(term)?Array.from(term.slice(1),(_,i)=>term.slice(i,i+2)):[term])
  const hits=chunks.map(chunk=>{
    const exact=chunk.content.includes(query)
    const score=words.reduce((sum,t)=>sum+(chunk.content.includes(t)?1:0),0)
    const index=ranked.indexOf(chunk.id)
    return {...chunk,exact,score:score+(index<0?0:1/(index+2))+(related.get(chunk.id)||0)+(guided.has(chunk.id)?.03:0)}
  }).sort((a,b)=>Number(b.exact)-Number(a.exact)||b.score-a.score)
  return {hits,graphCitationChains:chains,overview:summaries,priority:fine?'original':overview?'overview':'original'}
}
