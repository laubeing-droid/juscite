import {createHash} from 'node:crypto'
import {extractOriginal} from './source-index.mjs'
import {rawModel} from './raw-model.mjs'

const schema=`
CREATE TABLE IF NOT EXISTS raw_version(
 source_id TEXT,source_revision INTEGER,case_id TEXT,source_kind TEXT,quality TEXT,reason TEXT,signature TEXT,
 PRIMARY KEY(source_id,source_revision));
CREATE TABLE IF NOT EXISTS raw_chunk(
 id TEXT PRIMARY KEY,source_id TEXT,case_id TEXT,source_revision INTEGER,chunk_index INTEGER,content TEXT,story_offset TEXT,
 page_offset INTEGER,paragraph_offset INTEGER,section_path TEXT,parent_chunk_id TEXT,token_count INTEGER,created_at INTEGER,
 location TEXT,embedding BLOB,UNIQUE(source_id,source_revision,chunk_index));
CREATE VIRTUAL TABLE IF NOT EXISTS raw_chunk_fts USING fts5(id UNINDEXED,content,tokenize='trigram');
CREATE TABLE IF NOT EXISTS raw_source_event(
 source_id TEXT,source_revision INTEGER,case_id TEXT,event TEXT,object_sha256 TEXT,created_at INTEGER,
 PRIMARY KEY(source_id,source_revision,event,object_sha256,created_at));`

export async function rawStore(action,input,transaction,model=rawModel){
  const {caseId,documentId,revision,source_kind,filename}=input
  if(typeof caseId!=='string'||!caseId)throw Error('case_required')
  const scope=JSON.stringify(input.items?.map(row=>[row.documentId,row.revision])??[])
  const allowed=" JOIN json_each(?) j ON v.source_id=json_extract(j.value,'$[0]') AND v.source_revision=json_extract(j.value,'$[1]') WHERE v.case_id=?"
  transaction(db=>db.exec(schema))
  if(action==='write'||action==='retry'){
    if(!documentId||!Number.isSafeInteger(revision)||!['original','deliverable'].includes(source_kind))throw Error('registration_required')
    const keys=[documentId,revision,caseId]
    const prior=db=>db.prepare('SELECT * FROM raw_version WHERE source_id=? AND source_revision=? AND case_id=?').get(...keys)
    const before=transaction(prior)
    if(before&&action==='write')return {quality:before.quality,reason:before.reason}
    let quality='disabled',chunks=[],reason=null,signature=null,embeddings=[]
    if(source_kind==='original'){
      try{
        ;({quality,chunks}=await extractOriginal(filename,Buffer.from(input.content,'base64')))
      }catch(error){
        quality='failed'
        reason=/password|encrypted/i.test(error.message)?'encrypted':'parse_failed'
      }
    }
    if(chunks.length){
      try{
        const provider=await model()
        for(const c of chunks)embeddings.push(await provider.encode([filename,...c.section,c.content].join(' › ')))
        signature=provider.signature
      }catch(error){
        reason=error.code==='ENOENT'?'model_missing':'embedding_failed'
        embeddings=[]
      }
    }
    return transaction(db=>{
      const current=prior(db)
      if(current&&(current.signature||!before)&&reason){
        db.prepare('UPDATE raw_version SET reason=? WHERE source_id=? AND source_revision=? AND case_id=?').run(reason,...keys)
        return {quality:current.quality,signature:current.signature,reason}
      }
      db.prepare('INSERT OR REPLACE INTO raw_version VALUES(?,?,?,?,?,?,?)').run(...keys,source_kind,quality,reason,signature)
      db.prepare('DELETE FROM raw_chunk_fts WHERE id IN (SELECT id FROM raw_chunk WHERE source_id=? AND source_revision=? AND case_id=?)').run(...keys)
      db.prepare('DELETE FROM raw_chunk WHERE source_id=? AND source_revision=? AND case_id=?').run(...keys)
      const insert=db.prepare('INSERT INTO raw_chunk VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      const fts=db.prepare('INSERT INTO raw_chunk_fts VALUES(?,?)')
      const id=i=>documentId+':'+revision+':'+i
      // 源历史事件（P05-W50 主审改口：同事务记录事件与对象摘要——回执
      // audit_head 取真实事件链，不拿时间戳填假摘要）
      const digest=createHash('sha256')
      for(const [i,chunk] of chunks.entries()){
        const {content,tokenCount,parents,...location}=chunk
        location.parents=parents.map(id)
        insert.run(id(i),documentId,caseId,revision,i,content,chunk.story,chunk.page??null,chunk.paragraph??null,
          JSON.stringify(chunk.section),location.parents.at(-1)??null,tokenCount,Date.now(),JSON.stringify(location),
          signature?Buffer.from(Float32Array.from(embeddings[i]).buffer):null)
        fts.run(id(i),content)
        digest.update(chunk.content)
      }
      const objectSha=digest.digest('hex')
      db.prepare('INSERT OR IGNORE INTO raw_source_event VALUES(?,?,?,?,?,?)')
        .run(documentId,revision,caseId,before?'updated':'registered',objectSha,Date.now())
      return {quality,reason,signature,count:chunks.length,object_sha256:objectSha}
    })
  }
  if(action==='status')return transaction(db=>({items:db.prepare('SELECT v.source_id documentId,v.source_revision revision,v.source_kind,v.quality,v.reason,v.signature,(SELECT count(*) FROM raw_chunk c WHERE c.source_id=v.source_id AND c.source_revision=v.source_revision) chunks FROM raw_version v'+allowed).all(scope,caseId)}))
  // 源历史事件链（P05-W50 · A0193 回执 audit_head 绑定面）：head=逐事件
  // 摘要链哈希；源 revision 变化或事件追加都会改变 head → 旧回执可判 stale。
  if(action==='events')return transaction(db=>({items:db.prepare('SELECT v.source_id documentId,v.source_revision revision FROM raw_version v'+allowed).all(scope,caseId).map(row=>{
    const events=db.prepare('SELECT event,object_sha256,created_at FROM raw_source_event WHERE source_id=? AND source_revision=? AND case_id=? ORDER BY created_at,event').all(row.documentId,row.revision,caseId)
    return {...row,events:events.length,head:events.length?createHash('sha256').update(events.map(entry=>entry.event+':'+entry.object_sha256+':'+entry.created_at).join('|')).digest('hex'):null}
  })}))
  const query=input.query
  if(action!=='search'||typeof query!=='string'||!query.trim()||query.length>1024)throw Error('query_required')
  let vector,signature,vectorReason
  try{
    const provider=await model()
    vector=await provider.encode(query)
    signature=provider.signature
  }catch(error){vectorReason=error.code==='ENOENT'?'model_missing':'embedding_failed'}
  return transaction(db=>{
    const trigram=[...query].length>=3
    const match=trigram?'c.id IN (SELECT id FROM raw_chunk_fts WHERE raw_chunk_fts MATCH ?)':'instr(lower(c.content),lower(?))>0'
    const statement=db.prepare('SELECT c.*,v.signature,v.source_kind,v.quality,('+match+') matched FROM raw_chunk c JOIN raw_version v USING(source_id,source_revision,case_id)'+allowed+" AND v.source_kind='original' AND (matched OR v.signature=?)")
    const hits=[]
    for(const row of statement.iterate(trigram?'"'+query.replaceAll('"','""')+'"':query,scope,caseId,signature??null)){
      let score=null
      if(vector&&row.signature===signature&&row.embedding?.length===1536){
        score=vector.reduce((s,x,i)=>s+x*row.embedding.readFloatLE(4*i),0)
      }
      if(!row.matched&&!(score>0))continue
      const {embedding,location,matched,...item}=row
      hits.push({...item,...JSON.parse(location),quote:item.content,lexical:!!matched,score})
      hits.sort((a,b)=>Number(b.lexical)-Number(a.lexical)||(b.score??-1)-(a.score??-1))
      if(hits.length>50)hits.pop()
    }
    return {items:hits,vectorReason:vectorReason||null,source_kind:'original'}
  })
}
