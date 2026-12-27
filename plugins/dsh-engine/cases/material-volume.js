import {randomUUID} from 'node:crypto'
import {businessRequest} from './leads.js'
import {reject} from './communication.js'

async function handleStatusOrCancel(comms,active,owner,action,input){
  if(!active||active.owner!==owner||active.key!==input.requestId)return {status:'idle'}
  if(action==='cancel'){
    active.control.abort()
    if(active.submitted)await comms.internal('docs/pdf-tools/cancel',{requestId:active.key}).catch(error=>{
      if(error.message!=='PDF_NOT_RUNNING')throw error
    })
  }
  return {status:active.control.signal.aborted?'cancelling':active.submitted?'merging':'reading',checked:active.checked}
}

async function handleReadOrPage(s,caseId,owner,action,input,must){
  const row=s.db.prepare('SELECT * FROM material_volumes WHERE case_id=? AND id=? AND owner=?').get(caseId,input.id,owner)
  if(!row)reject('volume_missing','未找到本案合卷',404)
  const receipt=JSON.parse(row.receipt),content=Buffer.from(row.pdf).toString('base64')
  if(action==='read')return {...receipt,content}
  if(!Number.isInteger(input.page)||input.page<1||input.page>receipt.page_count)reject('invalid_page','页码越界')
  const value=await s.comms.internal('docs/pdf-tools/preview',{requestId:randomUUID(),files:[{name:'卷.pdf',content}],options:{page:input.page}})
  await must()
  return {page:input.page,image:value.image}
}

// P10-W58（A0919）：单卷设密状态（仅存 keychain_ref 与三态，先新 artifact 成功再登记）。
function handlePasswordAction(db,caseId,owner,action,input){
  const vid=String(input.id??input.volumeId??'')
  if(action==='password-status'){
    const row=db.prepare('SELECT volume_id,state,keychain_ref,artifact_revision,updated FROM volume_password_states WHERE volume_id=? AND case_id=? AND owner=?').get(vid,caseId,owner)
    if(!row)return {volumeId:vid,state:'unset',hasPassword:false,keychainRef:'',artifactRevision:0}
    return {volumeId:row.volume_id,state:row.state,hasPassword:row.state==='set',keychainRef:row.keychain_ref,artifactRevision:Number(row.artifact_revision),updated:row.updated}
  }
  const vol=db.prepare('SELECT id FROM material_volumes WHERE id=? AND case_id=? AND owner=?').get(vid,caseId,owner)
  if(!vol)reject('volume_missing','未找到本案合卷',404)
  if(action==='password-set'){
    if(input.artifactOk!==true)reject('volume_artifact_required','必须先成功生成加密副本后才可登记密码状态',409)
    const ref=String(input.keychainRef||'').trim()
    if(!ref)reject('keychain_ref_required','仅允许登记 keychain 引用，不接收明文口令',400)
    const rev=Number.isSafeInteger(input.artifactRevision)&&input.artifactRevision>0?input.artifactRevision:1
    const now=Date.now()
    db.prepare('INSERT INTO volume_password_states(volume_id,case_id,owner,state,keychain_ref,artifact_revision,updated) VALUES(?,?,?,?,?,?,?) ON CONFLICT(volume_id) DO UPDATE SET state=excluded.state,keychain_ref=excluded.keychain_ref,artifact_revision=excluded.artifact_revision,updated=excluded.updated')
      .run(vid,caseId,owner,'set',ref,rev,now)
    return {ok:true,volumeId:vid,state:'set',hasPassword:true,keychainRef:ref,artifactRevision:rev,updated:now}
  }
  if(input.artifactOk!==true)reject('volume_artifact_required','清除密码状态前须先成功产出未加密新副本',409)
  const now=Date.now()
  db.prepare("UPDATE volume_password_states SET state='unset',keychain_ref='',updated=? WHERE volume_id=? AND case_id=? AND owner=?").run(now,vid,caseId,owner)
  return {ok:true,volumeId:vid,state:'unset',hasPassword:false,keychainRef:'',updated:now}
}

async function collectVolumeItems(comms,caseId,items,task,stop){
  const selected=[],failed=[],indices=[]
  let total=0
  for(const [index,item] of items.entries()){
    stop.throwIfAborted()
    if(item.attachmentId){
      indices.push(index)
      selected.push({attachmentId:item.attachmentId,threadId:item.threadId,revision:item.revision,caseId})
    }else{
      try{
        const file=await comms.interviewEvidence(caseId,{id:item.materialFid,sha256:item.revision},true)
        total+=file.base64.length
        if(total>85*1024*1024)reject('volume_large','请分卷处理，单卷输入超过 64 MiB',413)
        selected.push({name:file.filename,content:file.base64,revision:file.sha256})
        indices.push(index)
      }catch(e){
        if(e.status!==409)throw e
        failed.push({index,status:'failed',error:'evidence_changed'})
      }
    }
    task.checked++
  }
  return {selected,failed,indices}
}

async function createVolume(s,caseId,owner,items,input,signal,must){
  const task={owner,control:new AbortController(),key:input.requestId||randomUUID(),checked:0}
  const stop=AbortSignal.any([signal,task.control.signal])
  s.running.set(caseId,task)
  try{
    const {selected,failed,indices}=await collectVolumeItems(s.comms,caseId,items,task,stop)
    if(!selected.length)return {results:failed,status:'failed'}
    task.submitted=true
    const value=await businessRequest('/v1/dsh/plugin-api/api/juscite-docs/pdf/assemble',
      {requestId:task.key,items:selected,includeToc:true,confirmSignature:input.confirmSignature===true,passwords:input.passwords},
      s.access.state().headers,stop)
    stop.throwIfAborted()
    if(!value.content||!value.entries?.length)reject('volume_failed','没有生成有效合卷',422)
    const results=[...failed,...value.results.map(r=>({...r,index:indices[r.index]}))].sort((a,b)=>a.index-b.index)
    const ready=results.filter(r=>r.status==='ready')
    for(const row of ready){
      const item=items[row.index]
      if(item.materialFid)await s.comms.interviewEvidence(caseId,{id:item.materialFid,sha256:item.revision},true)
    }
    await must()
    stop.throwIfAborted()
    const id=randomUUID(),title=String(input.title||'材料合卷').trim().slice(0,160)
    const entries=value.entries.map((entry,i)=>({...entry,source:items[ready[i].index].materialFid||entry.sourceId}))
    const receipt={id,title,entries,results,status:ready.length===results.length?'done':'partial',revision:value.resultRevision,
      page_count:value.page_count,tocPages:value.tocPages,pageMap:value.pageMap.map(r=>({...r,source:entries.find(e=>e.start<=r.page&&r.page<=e.end)?.source}))}
    s.db.prepare('INSERT INTO material_volumes VALUES(?,?,?,?,?,?,?)').run(id,caseId,owner,title,JSON.stringify(receipt),Buffer.from(value.content,'base64'),Date.now())
    return {...receipt,content:value.content}
  }catch(error){
    if(stop.aborted)return {status:'cancelled'}
    if(error.message==='PDF_TIMEOUT')reject('pdf_timeout','PDF_TIMEOUT',503)
    throw error
  }finally{s.running.delete(caseId)}
}

async function handleVolumeRoute(s,input,actor,signal){
  const {caseId,items,action='create'}=input
  const owner=JSON.stringify([actor.organizationId,actor.principalId])
  const must=async()=>{await s.access.must(caseId,'edit');await s.access.must(caseId,'export')}
  await must()
  const active=s.running.get(caseId)
  if(action==='status'||action==='cancel')return handleStatusOrCancel(s.comms,active,owner,action,input)
  if(action==='read'||action==='page')return handleReadOrPage(s,caseId,owner,action,input,must)
  if(action==='list')return {volumes:s.db.prepare('SELECT id,title,created FROM material_volumes WHERE case_id=? AND owner=? ORDER BY created DESC').all(caseId,owner)}
  if(action==='password-status'||action==='password-set'||action==='password-clear')return handlePasswordAction(s.db,caseId,owner,action,input)
  if(active)reject('volume_busy','本案有合卷进行中',409)
  if(action!=='create'||!Array.isArray(items)||!items.length||items.length>100)reject('volume_input','请选 1 至 100 份材料')
  return createVolume(s,caseId,owner,items,input,signal,must)
}

export function mountMaterialVolume(ctx,comms){
  const {db,access}=comms
  db.exec('CREATE TABLE IF NOT EXISTS material_volumes(id TEXT PRIMARY KEY,case_id TEXT NOT NULL,owner TEXT NOT NULL,title TEXT NOT NULL,receipt TEXT NOT NULL,pdf BLOB NOT NULL,created INTEGER NOT NULL)')
  db.exec('CREATE TABLE IF NOT EXISTS volume_password_states(volume_id TEXT PRIMARY KEY,case_id TEXT NOT NULL,owner TEXT NOT NULL,state TEXT NOT NULL,keychain_ref TEXT NOT NULL,artifact_revision INTEGER NOT NULL DEFAULT 1,updated INTEGER NOT NULL)')
  const running=new Map()
  ctx.effect(()=>()=>{for(const task of running.values())task.control.abort()})
  const s={db,access,comms,running}
  comms.route('/materials/volume','POST',(input,actor,signal)=>handleVolumeRoute(s,input,actor,signal))
}
