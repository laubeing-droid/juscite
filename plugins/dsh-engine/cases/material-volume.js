import {randomUUID} from 'node:crypto'
import {businessRequest} from './leads.js'
import {reject} from './communication.js'

export function mountMaterialVolume(ctx,comms){
  const {db,access}=comms
  db.exec('CREATE TABLE IF NOT EXISTS material_volumes(id TEXT PRIMARY KEY,case_id TEXT NOT NULL,owner TEXT NOT NULL,title TEXT NOT NULL,receipt TEXT NOT NULL,pdf BLOB NOT NULL,created INTEGER NOT NULL)')
  const running=new Map()
  ctx.effect(()=>()=>{for(const task of running.values())task.control.abort()})
  comms.route('/materials/volume','POST',async(input,actor,signal)=>{
    const {caseId,items,action='create'}=input
    const owner=JSON.stringify([actor.organizationId,actor.principalId])
    const must=async()=>{await access.must(caseId,'edit');await access.must(caseId,'export')}
    await must()
    const active=running.get(caseId)
    if(action==='status'||action==='cancel'){
      if(!active||active.owner!==owner||active.key!==input.requestId)return {status:'idle'}
      if(action==='cancel'){
        active.control.abort()
        if(active.submitted)await comms.internal('docs/pdf-tools/cancel',{requestId:active.key}).catch(error=>{
          if(error.message!=='PDF_NOT_RUNNING')throw error
        })
      }
      return {status:active.control.signal.aborted?'cancelling':active.submitted?'merging':'reading',checked:active.checked}
    }
    if(action==='read'||action==='page'){
      const row=db.prepare('SELECT * FROM material_volumes WHERE case_id=? AND id=? AND owner=?').get(caseId,input.id,owner)
      if(!row)reject('volume_missing','未找到本案合卷',404)
      const receipt=JSON.parse(row.receipt),content=Buffer.from(row.pdf).toString('base64')
      if(action==='read')return {...receipt,content}
      if(!Number.isInteger(input.page)||input.page<1||input.page>receipt.page_count)reject('invalid_page','页码越界')
      const value=await comms.internal('docs/pdf-tools/preview',{requestId:randomUUID(),files:[{name:'卷.pdf',content}],options:{page:input.page}})
      await must()
      return {page:input.page,image:value.image}
    }
    if(action==='list')return {volumes:db.prepare('SELECT id,title,created FROM material_volumes WHERE case_id=? AND owner=? ORDER BY created DESC').all(caseId,owner)}
    if(active)reject('volume_busy','本案有合卷进行中',409)
    if(action!=='create'||!Array.isArray(items)||!items.length||items.length>100)reject('volume_input','请选 1 至 100 份材料')
    const task={owner,control:new AbortController(),key:input.requestId||randomUUID(),checked:0}
    const stop=AbortSignal.any([signal,task.control.signal])
    running.set(caseId,task)
    try{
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
      if(!selected.length)return {results:failed,status:'failed'}
      task.submitted=true
      const value=await businessRequest('/v1/dsh/plugin-api/api/juscite-docs/pdf/assemble',
        {requestId:task.key,items:selected,includeToc:true,confirmSignature:input.confirmSignature===true,passwords:input.passwords},
        access.state().headers,stop)
      stop.throwIfAborted()
      if(!value.content||!value.entries?.length)reject('volume_failed','没有生成有效合卷',422)
      const results=[...failed,...value.results.map(r=>({...r,index:indices[r.index]}))].sort((a,b)=>a.index-b.index)
      const ready=results.filter(r=>r.status==='ready')
      for(const row of ready){
        const item=items[row.index]
        if(item.materialFid)await comms.interviewEvidence(caseId,{id:item.materialFid,sha256:item.revision},true)
      }
      await must()
      stop.throwIfAborted()
      const id=randomUUID(),title=String(input.title||'材料合卷').trim().slice(0,160)
      const entries=value.entries.map((entry,i)=>({...entry,source:items[ready[i].index].materialFid||entry.sourceId}))
      const receipt={id,title,entries,results,status:ready.length===results.length?'done':'partial',revision:value.resultRevision,
        page_count:value.page_count,tocPages:value.tocPages,pageMap:value.pageMap.map(r=>({...r,source:entries.find(e=>e.start<=r.page&&r.page<=e.end)?.source}))}
      db.prepare('INSERT INTO material_volumes VALUES(?,?,?,?,?,?,?)').run(id,caseId,owner,title,JSON.stringify(receipt),Buffer.from(value.content,'base64'),Date.now())
      return {...receipt,content:value.content}
    }catch(error){
      if(stop.aborted)return {status:'cancelled'}
      if(error.message==='PDF_TIMEOUT')reject('pdf_timeout','PDF_TIMEOUT',503)
      throw error
    }finally{running.delete(caseId)}
  })
}
