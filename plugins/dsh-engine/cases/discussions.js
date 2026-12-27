import {randomUUID} from 'node:crypto'
import {reject} from './communication.js'
import {txImmediate} from './lib/interviews/utils.js'

const MENTIONS_FROM=' FROM discussion_mentions n JOIN discussion_messages m ON m.id=n.message_id '
const addEvent=(db,id,state,actor)=>db.prepare('INSERT INTO discussion_events(mention_id,state,actor,created_at) VALUES(?,?,?,?)').run(id,state,actor,Date.now())
const listPeople=async(internal,actor)=>actor.local?[{id:'local',displayName:'本人'}]:(await internal('workspace/team/members')).members
  .filter(p=>!p.disabledAt).map(({id,displayName})=>({id,displayName}))
const checkScope=async({access,document},input,permission)=>{
  await access.must(input.case_id,permission)
  if(input.document_id)await document(input.case_id,input.document_id,Number(input.revision),permission)
}

async function postDiscussion(deps,input,actor){
  await checkScope(deps,input,'edit')
  const body=String(input.body||'').trim(),id=randomUUID()
  if(!body||body.length>20000)reject('discussion_invalid','请填写讨论正文')
  const members=await listPeople(deps.internal,actor),target=new Set(input.principals||[])
  for(const token of body.matchAll(/(?<![\p{L}\p{N}._%+@-])@([\p{L}\p{N}_-]+)(?![\p{L}\p{N}_-])/gu)){
    const matches=members.filter(p=>p.id===token[1]||p.displayName===token[1])
    if(matches.length===1)target.add(matches[0].id)
  }
  for(const principal of target)if(!members.some(p=>p.id===principal))reject('unknown_member','请选择有效成员')
  await checkScope(deps,input,'edit')
  txImmediate(deps.db,()=>{
    deps.db.prepare('INSERT INTO discussion_messages VALUES(NULL,?,?,?,?,?,?,?,?)')
      .run(id,input.case_id,input.document_id||'',input.document_id?Number(input.revision):null,String(input.locator||''),actor.principalId,body,Date.now())
    for(const principal of target){
      const mention=randomUUID()
      deps.db.prepare("INSERT INTO discussion_mentions VALUES(?,?,?,'open',?)").run(mention,id,principal,actor.principalId)
      addEvent(deps.db,mention,'open',actor.principalId)
    }
  })
  return {id}
}

async function listDiscussions(deps,input,actor){
  await checkScope(deps,input)
  const messages=deps.db.prepare('SELECT * FROM discussion_messages WHERE case_id=? AND (? IS NULL OR (document_id=? AND revision=?)) ORDER BY seq')
    .all(input.case_id,input.document_id||null,input.document_id||null,Number(input.revision)||null)
  const items=[]
  for(const row of messages){
    if(row.document_id)try{await checkScope(deps,row)}catch(e){if([403,404].includes(e.status))continue;throw e}
    items.push({...row,mentions:deps.db.prepare('SELECT * FROM discussion_mentions WHERE message_id=?').all(row.id)})
  }
  return {items,members:await listPeople(deps.internal,actor),principal:actor.principalId}
}

async function markMentionsDone(deps,input,actor){
  const results=[]
  for(const id of new Set(input.ids||[input.id])){
    try{
      const row=deps.db.prepare('SELECT m.*,n.mentionee_principal'+MENTIONS_FROM+'WHERE n.id=?').get(id)
      if(!row)reject('not_found','提及不存在',404)
      await checkScope(deps,row,actor.principalId===row.mentionee_principal?'view':'manage')
      const state=input.reopen?'reopened':'done'
      const changed=txImmediate(deps.db,()=>{
        const n=deps.db.prepare("UPDATE discussion_mentions SET state=?,changed_by=? WHERE id=? AND state<>? AND (?='done' OR state='done')")
          .run(state,actor.principalId,id,state,state).changes
        if(n)addEvent(deps.db,id,state,actor.principalId)
        return n
      })
      results.push({id,ok:true,changed:!!changed})
    }catch(e){if(!e.status)throw e;results.push({id,ok:false,code:'not_found'})}
  }
  return {results}
}

async function queryMentions(deps,count,input,actor){
  const rows=deps.db.prepare('SELECT m.case_id,m.document_id,m.revision,n.id,n.message_id,n.mentionee_principal,'+
    (count?'n.state'+MENTIONS_FROM+"WHERE n.state!='done'":'e.state,e.seq,e.created_at'+MENTIONS_FROM+'JOIN discussion_events e ON e.mention_id=n.id WHERE e.seq>? ORDER BY e.seq'))
    .all(...(count?[]:[Number(input.sinceSeq)||0]))
  const items=[]
  for(const row of rows){
    if(actor.principalId!==row.mentionee_principal||input.case_id&&input.case_id!==row.case_id)continue
    try{await checkScope(deps,row);items.push(row)}catch(e){if(![403,404].includes(e.status))throw e}
  }
  return count?{count:items.length}:{items,sinceSeq:items.at(-1)?.seq||Number(input.sinceSeq)||0}
}

export function mountDiscussions(ctx,deps){
  const {db,route}=deps
  db.exec("CREATE TABLE IF NOT EXISTS discussion_messages(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT UNIQUE,case_id TEXT,document_id TEXT,revision INTEGER,locator TEXT,sender_principal TEXT,body TEXT,created_at INTEGER);" +
    "CREATE TABLE IF NOT EXISTS discussion_mentions(id TEXT PRIMARY KEY,message_id TEXT,mentionee_principal TEXT,state TEXT,changed_by TEXT,UNIQUE(message_id,mentionee_principal));"+
    "CREATE TABLE IF NOT EXISTS discussion_events(seq INTEGER PRIMARY KEY AUTOINCREMENT,mention_id TEXT,state TEXT,actor TEXT,created_at INTEGER)")
  route('/discussions/post','POST',(input,actor)=>postDiscussion(deps,input,actor))
  route('/discussions','GET',(input,actor)=>listDiscussions(deps,input,actor))
  route('/discussions/mentions/done','POST',(input,actor)=>markMentionsDone(deps,input,actor))
  for(const path of ['/discussions/count','/discussions/mentions/since'])
    route(path,'GET',(input,actor)=>queryMentions(deps,path.endsWith('/count'),input,actor))
}
