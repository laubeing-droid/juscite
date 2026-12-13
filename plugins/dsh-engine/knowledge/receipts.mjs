import {DatabaseSync} from 'node:sqlite'
import {createHash} from 'node:crypto'
import {businessRequest} from './materials-owner.mjs'
import {identity,catalog,details} from './qa/groups.js'
import {compileCapsule,verifyCapsule,capsuleDigest} from './capsules.mjs'
import {locateWiki} from './tools.mjs'

function text(value){
  if(typeof value!=='string'||!value.trim())throw Error('capsule_input_invalid')
  return value
}
const outcomeHash=value=>createHash('sha256').update(text(value)).digest('hex')
const scopeOf=actor=>JSON.stringify([actor.tenant,actor.principal])

async function readSources(ks,actor,refs,hook){
  if(!Array.isArray(refs)||!refs.length||refs.length>100)throw Error('capsule_selection_invalid')
  const allowed=await catalog(ks,actor,hook)
  const sources=[]
  for(const wiki_id of new Set(refs.map(r=>text(r.wiki_id)))){
    const library=allowed.find(w=>w.wiki_id===wiki_id)
    if(!library)throw Error('capsule_wiki_denied')
    const base={team_id:'local',wiki_id}
    const paths=[...new Set(refs.filter(r=>r.wiki_id===wiki_id).map(r=>text(r.path)))]
    const originals=(await ks.call('/wiki/raw/ls',base)).items
    for(let i=0;i<paths.length;i+=10){
      hook.signal?.throwIfAborted()
      const pages=await ks.call('/wiki/page/read',{...base,refs:paths.slice(i,i+10)})
      for(const page of pages.items){
        if(!page.content)continue
        const references=details(page.content).sources.map(name=>({
          name,version:originals.find(entry=>entry.filename===name)?.updated_at??null
        }))
        sources.push({path:page.ref,wiki_id,content:page.content,references,
          revision:capsuleDigest([library.version,page.content,references])})
      }
    }
  }
  const current=await catalog(ks,actor,hook)
  if(refs.some(ref=>!current.some(w=>w.wiki_id===ref.wiki_id&&w.version===allowed.find(a=>a.wiki_id===ref.wiki_id).version)))
    throw Error('capsule_wiki_changed')
  return refs.map(r=>sources.find(row=>row.path===r.path&&row.wiki_id===r.wiki_id)||{path:r.path,wiki_id:r.wiki_id})
}

async function readTurn(threadId,turnId,hook){
  const url='/v1/threads/'+encodeURIComponent(text(threadId))+'/turns/'+encodeURIComponent(text(turnId))
  const turn=await businessRequest(url,undefined,hook.headers,hook.signal)
  if(turn.threadId!==threadId||turn.id!==turnId)throw Error('receipt_turn_mismatch')
  return {threadId,turnId,status:turn.status??'unknown',start:turn.createdAt??null,
    end:turn.completedAt??null,usage:turn.usage??null}
}

export function createReceiptService(ks,dbPath){
  const db=new DatabaseSync(dbPath)
  db.exec(`CREATE TABLE IF NOT EXISTS context_capsules(
    owner TEXT NOT NULL, digest TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(owner,digest));
    CREATE TABLE IF NOT EXISTS context_receipts(
    owner TEXT NOT NULL,id TEXT NOT NULL,capsule_digest TEXT NOT NULL,thread_id TEXT NOT NULL,
    turn_id TEXT NOT NULL,outcome_digest TEXT NOT NULL,turn_snapshot TEXT NOT NULL,
    created_at TEXT NOT NULL, snapshot_digest TEXT NOT NULL, PRIMARY KEY(owner,id),
    UNIQUE(owner,capsule_digest,thread_id,turn_id,outcome_digest))`)
  async function run(action,input,hook){
    const actor=await identity(hook)
    const owner=scopeOf(actor)
    if(action==='capsules/compile'){
      if(!Array.isArray(input.sources))throw Error('capsule_selection_invalid')
      const wiki_id=await locateWiki(ks,input.wiki_id)
      const refs=input.sources.map(source=>({wiki_id,path:text(typeof source==='string'?source:source?.path)}))
      const sources=await readSources(ks,actor,refs,hook)
      const {capsule,gaps}=compileCapsule({sources,budget:input.budget,providerBytesLimit:input.providerBytesLimit})
      if(capsule.items.length)db.prepare('INSERT OR IGNORE INTO context_capsules VALUES(?,?,?)')
        .run(owner,capsule.digest,JSON.stringify(capsule))
      return {capsule,gaps}
    }
    if(action==='receipts/list'){
      return {receipts:db.prepare('SELECT id,created_at,thread_id,turn_id,capsule_digest FROM context_receipts WHERE owner=? ORDER BY created_at DESC,id').all(owner)}
    }
    const saved=['receipts/show','receipts/verify'].includes(action)
    const receipt=saved?db.prepare('SELECT * FROM context_receipts WHERE owner=? AND id=?').get(owner,text(input.id)):null
    if(saved&&!receipt)throw Error('receipt_not_found')
    const digest=receipt?.capsule_digest??input.capsule?.digest??input.capsuleDigest
    const record=typeof digest==='string'?db.prepare('SELECT body FROM context_capsules WHERE owner=? AND digest=?').get(owner,digest):null
    if(!record||input.capsule&&JSON.stringify(input.capsule)!==record.body){
      if(action==='receipts/register')throw Error('capsule_not_verified')
      return {record_valid:false,stale:false,reasons:['capsule_mismatch']}
    }
    const capsule=JSON.parse(record.body)
    const sources=await readSources(ks,actor,capsule.items.map(item=>item.source_ref),hook)
    const verified=verifyCapsule(capsule,{sources})
    if(action==='capsules/verify')return verified
    const threadId=receipt?.thread_id??input.threadId
    const turnId=receipt?.turn_id??input.turnId
    const turn=await readTurn(threadId,turnId,hook)
    if(!saved){
      if(!verified.record_valid)throw Error('capsule_not_verified')
      const outcome=outcomeHash(input.outcome)
      const id=capsuleDigest([owner,digest,threadId,turnId,outcome])
      const created=new Date().toISOString(), snapshot=JSON.stringify(turn)
      db.prepare('INSERT OR IGNORE INTO context_receipts VALUES(?,?,?,?,?,?,?,?,?)')
        .run(owner,id,digest,threadId,turnId,outcome,snapshot,created,capsuleDigest([id,snapshot,created]))
      return {id,turn,record_valid:true}
    }
    const expected=capsuleDigest([owner,digest,threadId,turnId,receipt.outcome_digest])
    if(expected!==receipt.id||input.outcome!==undefined&&outcomeHash(input.outcome)!==receipt.outcome_digest){
      verified.record_valid=false
      verified.reasons.push('outcome_mismatch')
    }
    const intact=capsuleDigest([receipt.id,receipt.turn_snapshot,receipt.created_at])===receipt.snapshot_digest
    if(!intact){verified.record_valid=false;verified.reasons.push('turn_snapshot_mismatch')}
    return {...verified,current_source_stale:verified.stale,id:receipt.id,turn,createdAt:receipt.created_at,
      capsuleDigest:digest,outcomeDigest:receipt.outcome_digest,registeredTurn:intact?JSON.parse(receipt.turn_snapshot):null}
  }
  return {run,close:()=>db.close()}
}
