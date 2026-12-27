import {randomUUID} from 'node:crypto'
import {chatName,chatProvider,platforms} from './upstream/case-group-chat/provider.js'
import {reject} from './communication.js'

const viewDest=({credential,...row})=>row
const summaryDelivery=({payload,results,...row})=>({...row,results:JSON.parse(results)})
const lookupDest=(db,id,a)=>{
  const row=db.prepare('SELECT * FROM chat_destinations WHERE id=? AND org=? AND owner=?').get(id,a.organizationId,a.principalId)
  if(!row)reject('target_missing','未找到当前账户下的目标',404)
  return row
}
const getDelivery=(db,id)=>db.prepare('SELECT * FROM chat_deliveries WHERE id=?').get(id)

async function bindChat(s,q,a,signal){
  await s.access.must(q.case_id,'export')
  if(q.confirm!==true||!q.account||(!q.target&&(!q.create||q.provider==='telegram')))reject('target_unconfirmed','请核对账号和目标后确认')
  const manual=q.provider==='wechat_personal'
  if(!manual&&!platforms.includes(q.provider))reject('provider_unknown','尚未连接此平台')
  if(!manual&&!q.token)reject('connection_required','请提供已授权的连接凭据')
  if(q.create&&q.provider!=='telegram'&&(!q.owner||!Array.isArray(q.members)||!q.members.includes(q.owner)))reject('owner_required','请选择群主和成员')
  const name=chatName(s.cases.get(q.case_id)),id=randomUUID(),ref='cases.chat.'+id
  const options={provider:q.provider,name,token:q.token,target:q.target,threadId:q.threadId,owner:q.owner,members:q.members,robotCode:q.robotCode}
  if(q.create&&!manual){
    if(q.recreateId){
      const old=getDelivery(s.db,q.recreateId)
      if(!old||JSON.parse(old.results)[0]?.code!=='target_missing')reject('recreate_forbidden','仅明确目标缺失时可以重建')
      const prior=lookupDest(s.db,old.destination_id,a)
      if(prior.case_id!==q.case_id||prior.provider!==q.provider||prior.account!==q.account)reject('target_changed','原目标与当前配置不同')
    }
    const result=await chatProvider(options,async(url,init)=>{await s.recheck(a,q.case_id,'export',signal);return s.http(url,{...init,signal})},'create')
    if(result.status!=='success')reject('creation_'+result.status,'建群结果未确认，请先核对平台')
    if(q.provider==='telegram')options.threadId=result.id; else options.target=result.id
  }
  if(!manual)await s.key('set',ref,JSON.stringify(options))
  s.db.prepare('INSERT INTO chat_destinations VALUES(?,?,?,?,?,?,?,?,?,?,1,?)')
    .run(id,q.case_id,a.organizationId,a.principalId,q.provider,q.account,options.target,String(options.threadId||''),name,manual?'':ref,manual?'manual':'confirmed')
  return {item:viewDest(lookupDest(s.db,id,a)),reason:manual?'Windows 不支持个人微信自动传输，请导出并手发':undefined}
}

async function previewChat(s,q,a){
  const d=lookupDest(s.db,q.destination_id,a)
  await s.access.must(d.case_id,'export')
  if(d.binding==='revoked'||!q.text?.trim())reject('invalid_chat','目标未连接或消息为空')
  const files=[]
  for(const ref of q.attachments||[])files.push(await s.attachment(d.case_id,ref))
  const id=randomUUID()
  const results=[{text:true,status:'queued'},...files.map(({id,revision,name})=>({fid:id,revision,name,status:'queued'}))]
  s.db.prepare('INSERT INTO chat_deliveries VALUES(?,?,?,?,?,?,?,?)').run(id,d.id,d.revision,q.text,JSON.stringify(files),JSON.stringify(results),'queued',Date.now())
  return {delivery:summaryDelivery(getDelivery(s.db,id)),destination:viewDest(d)}
}

async function deliverChat(s,action,q,a,signal){
  const row=getDelivery(s.db,q.id),d=lookupDest(s.db,row?.destination_id||'',a)
  await s.access.must(d.case_id,'export')
  const retry=action==='retry'
  if(q.confirm!==true||q.destination_id!==d.id||row.revision!==d.revision||d.binding!=='confirmed'||
    (retry?row.status!=='partial':row.status!=='queued')||s.active.has(q.id))reject('chat_not_confirmed','请核对当前消息、目标及版本',409)
  s.active.add(q.id)
  try{
    const stored=await s.key('get',d.credential)
    if(!stored)reject('connection_required','目标凭据不可用')
    const options=JSON.parse(stored),files=JSON.parse(row.payload),results=JSON.parse(row.results)
    const save=status=>s.db.prepare('UPDATE chat_deliveries SET status=?,results=? WHERE id=?').run(status,JSON.stringify(results),row.id)
    for(let i=0;i<results.length;i++){
      if(retry&&(i===0||results[i].status!=='failed'))continue
      if(i&&results[0].status!=='success')break
      const item=results[i]
      item.status='unknown'; save('sending')
      try{
        const result=await chatProvider(options,async(url,init)=>{
          await s.recheck(a,d.case_id,'export',signal)
          if(lookupDest(s.db,d.id,a).revision!==d.revision)reject('revoked','配置已撤销',403)
          return s.http(url,{...init,signal})
        },i?'file':'text',i?files[i-1]:row.preview)
        results[i]={...item,status:result.status,platform_message_id:result.id,code:result.code}
      }catch(e){
        if(['revoked','access_revoked','policy_blocked','not_found'].includes(e.code)){item.status='failed';item.code=e.code}
        else item.code='unconfirmed'
        break
      }
      save('sending')
    }
    save(results.every(r=>r.status==='success')?'success':results[0].status==='success'?'partial':results[0].status)
    return {delivery:summaryDelivery(getDelivery(s.db,row.id))}
  }finally{s.active.delete(q.id)}
}

export function mountCaseNotifications(ctx,deps){
  const s={...deps,active:new Set()}, {db,route,access,key}=s
  db.exec("CREATE TABLE IF NOT EXISTS chat_destinations(id TEXT PRIMARY KEY,case_id TEXT,org TEXT,owner TEXT,provider TEXT,account TEXT,target TEXT,thread_id TEXT,name TEXT,credential TEXT,revision INTEGER,binding TEXT);"+
    "CREATE TABLE IF NOT EXISTS chat_deliveries(id TEXT PRIMARY KEY,destination_id TEXT,revision INTEGER,preview TEXT,payload TEXT,results TEXT,status TEXT,created_at INTEGER);"+
    "UPDATE chat_deliveries SET status='unknown' WHERE status='sending'")
  route('/chat','GET',async(q,a)=>{
    await access.must(q.case_id)
    const items=db.prepare('SELECT * FROM chat_destinations WHERE case_id=? AND org=? AND owner=?').all(q.case_id,a.organizationId,a.principalId)
    return {platforms,items:items.map(row=>({...viewDest(row),deliveries:db.prepare('SELECT * FROM chat_deliveries WHERE destination_id=? ORDER BY created_at DESC').all(row.id).map(summaryDelivery)}))}
  })
  route('/chat/bind','POST',(q,a,signal)=>bindChat(s,q,a,signal))
  route('/chat/disconnect','POST',async(q,a)=>{
    const d=lookupDest(db,q.id,a)
    await access.must(d.case_id,'export')
    db.prepare("UPDATE chat_destinations SET binding='revoked',revision=revision+1 WHERE id=?").run(q.id)
    if(d.credential)await key('delete',d.credential)
    return {item:viewDest(lookupDest(db,q.id,a))}
  })
  route('/chat/preview','POST',(q,a)=>previewChat(s,q,a))
  route('/chat/manual','POST',async(q,a)=>{
    const row=getDelivery(db,q.id),d=lookupDest(db,row?.destination_id||'',a)
    await access.must(d.case_id,'export')
    if(d.binding!=='manual')reject('manual_only','此目标不使用个人微信手发')
    const status=q.confirmManual===true||row.status==='manual_recorded'?'manual_recorded':'manual_pending'
    db.prepare('UPDATE chat_deliveries SET status=? WHERE id=?').run(status,q.id)
    return {status,text:row.preview,files:JSON.parse(row.payload),platformReceipt:false}
  })
  for(const action of ['send','retry'])route('/chat/'+action,'POST',(q,a,signal)=>deliverChat(s,action,q,a,signal))
}
