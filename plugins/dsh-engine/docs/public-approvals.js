import {createHash,randomBytes,randomUUID} from 'node:crypto'
import {fail,version,transact} from './governance.js'

const digest=token=>createHash('sha256').update(token).digest('hex')
const headers={'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff'}
const origin=()=>process.env.JUSCITE_SHARING_ENABLED==='1'&&/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(process.env.JUSCITE_APPROVAL_ORIGIN||'')?process.env.JUSCITE_APPROVAL_ORIGIN:''
const unavailable=()=>fail('public_egress_unavailable','未启用公开复核 HTTPS 网关',501)
const invalid=()=>fail('token_invalid','复核链接无效',404)
export function createPublicApprovalsService(db,docs,{now=Date.now}={}){
  db.exec(`CREATE TABLE IF NOT EXISTS public_reviews(id TEXT PRIMARY KEY,document_id TEXT,document_revision INTEGER,
    token_hash TEXT UNIQUE,items_json TEXT,state TEXT,decided_by_role TEXT,expires_at INTEGER,created_by TEXT,decision TEXT,decided_at INTEGER);`)
  function createLink(id,revision,items,ttl,actor){
    version(docs.getDocument(id),revision)
    if(!Array.isArray(items)||!items.length||items.length>50||!Number.isSafeInteger(ttl)||ttl<1||ttl>30*86400000)fail('invalid_review','请核对公开条目和有效时长（最多30天）')
    const data=items.map(({title,reason})=>{
      if(typeof title!=='string'||!title.trim()||title.length>240||typeof reason!=='string'||reason.length>4000)fail('invalid_review','请填写标题、理由并核对长度')
      return {title,reason}
    })
    const token=randomBytes(32).toString('base64url'),key=randomUUID(),expires=now()+ttl
    db.prepare("INSERT INTO public_reviews VALUES(?,?,?,?,?,'open',NULL,?,?,NULL,NULL)").run(key,id,revision,digest(token),JSON.stringify(data),expires,actor)
    return {id:key,token,expires}
  }
  function find(token){
    if(typeof token!=='string'||!/^[\w-]{43}$/.test(token))invalid()
    const r=db.prepare('SELECT * FROM public_reviews WHERE token_hash=?').get(digest(token))
    if(!r)invalid()
    if(r.state==='decided')fail('already_decided','本次复核已作最终决定',409)
    if(r.state==='revoked')fail('review_revoked','复核已撤销',410)
    if(now()>=r.expires_at)fail('review_expired','复核链接已过期',410)
    if(!db.prepare("SELECT 1 FROM documents WHERE id=? AND revision=? AND deleted_at=''").get(r.document_id,r.document_revision))fail('review_stale','文书已升版或不可用，请联系发起人',409)
    return r
  }
  function resolve(token){
    const r=find(token)
    return {revision:r.document_revision,state:r.state,expires:r.expires_at,items:JSON.parse(r.items_json)}
  }
  function decide(token,decision){
    return transact(db,()=>{
      const r=find(token)
      if(!['approve','reject'].includes(decision))fail('invalid_decision','请选择通过或退回')
      if(!db.prepare("UPDATE public_reviews SET decision=?,state='decided',decided_by_role='external_token',decided_at=? WHERE id=? AND state='open'").run(decision,now(),r.id).changes)fail('already_decided','已决定',409)
      return {state:'decided',decision}
    })
  }
  function revoke(id,key){
    if(!db.prepare("UPDATE public_reviews SET state='revoked' WHERE document_id=? AND id=? AND state='open'").run(id,key).changes)fail('not_open','该链接已不可撤销',409)
    return {revoked:true}
  }
  function list(id){
    return db.prepare('SELECT id,document_revision,state,expires_at,decision,decided_at FROM public_reviews WHERE document_id=? ORDER BY rowid DESC').all(id)
      .map(r=>({...r,state:r.state!=='open'?r.state:now()>=r.expires_at?'expired':docs.getDocument(id).revision!==r.document_revision?'stale':'open'}))
  }
  return {resolve,decide,createLink,revoke,list}
}
function approvalPage(){
  const main=document.querySelector('main')
  const token=location.hash.slice(1)
  history.replaceState(null,'',location.pathname)
  function text(tag,value){
    const item=document.createElement(tag)
    item.textContent=value
    main.appendChild(item)
    return item
  }
  let pending=false
  async function load(decision){
    if(pending)return
    pending=true
    main.replaceChildren()
    try{
      const r=await fetch(location.pathname,{method:decision?'POST':'GET',credentials:'omit',cache:'no-store',headers:{'x-review-token':token,'content-type':'application/json'},body:decision?JSON.stringify({decision}):undefined})
      const data=await r.json()
      if(!r.ok){text('p',data.error?.message||data.error||'链接不可用');return}
      if(data.state==='decided'){text('p',data.decision==='approve'?'已记录通过':'已记录退回');return}
      text('h1','外部复核 · 版本 '+data.revision)
      text('p','有效至 '+new Date(data.expires).toLocaleString()+'。仅复核下列条目，不代表签署或机构批准。')
      for(const item of data.items){text('h2',item.title);text('p',item.reason)}
      for(const [name,value] of [['通过','approve'],['退回','reject']]){
        const button=text('button',name)
        const interval=setInterval(()=>{if(!button.isConnected||Date.now()>=data.expires){button.disabled=true;clearInterval(interval)}},1000)
        button.onclick=()=>{if(Date.now()<data.expires&&confirm('确认'+name+'？决定后不可更改。'))load(value)}
      }
    }catch{ text('p','连接失败，决定状态待核。请用原链接核对。') }
    finally{pending=false}
  }
  load()
}
export function mountPublicApprovals(ctx,{db,docs,governance,apiRoute}){
  const service=createPublicApprovalsService(db,docs)
  governance.route('/public-approvals/link',['POST'],'manage',(id,a,q)=>{
    if(q.action==='list')return {available:!!origin(),items:service.list(id)}
    if(q.action==='revoke')return service.revoke(id,q.linkId)
    if(!origin())unavailable()
    if(q.confirm!==true)fail('confirmation_required','请核对公开条目并明确确认')
    const {token,...result}=service.createLink(id,q.revision,q.items,q.ttl,a.id)
    return {...result,url:origin()+'/share/approval#'+token}
  },q=>({exporting:!['list','revoke'].includes(q.action)}))
  const handle=async request=>{
    const json=(data,status=200)=>Response.json(data,{status,headers})
    try{
      if(!origin())unavailable()
      if(new URL(request.url).pathname!=='/share/approval')invalid()
      const token=request.headers.get('x-review-token')
      if(request.method==='POST'){
        if(!/^application\/json\b/i.test(request.headers.get('content-type')||''))invalid()
        return json(service.decide(token,(await request.json()).decision))
      }
      if(token!==null)return json(service.resolve(token))
      const nonce=randomBytes(18).toString('base64')
      return new Response('<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>外部复核</title><style nonce="'+nonce+'">body{background:#eef2f5;color:#1f3448;font:17px/1.65 system-ui}main{max-width:40rem;margin:8vh auto;padding:2rem;background:white;overflow-wrap:anywhere;border-radius:1em}button{padding:.6em 1.6em;background:#155c56;color:white;border:none;border-radius:.4em;margin-right:1em;font-size:1em}button+button{background:#8b441f}</style><main aria-live="polite"></main><script nonce="'+nonce+'">('+approvalPage.toString()+')()</script></html>',
        {headers:{...headers,'content-type':'text/html;charset=utf-8','content-security-policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'; connect-src 'self'"}})
    }catch(e){return json({code:e.code||'invalid_request',reason_code:e.code,error:e.docsStatus?e.message:'复核请求无效'},e.docsStatus||400)}
  }
  apiRoute('/public-approvals/view',['GET'],handle)
  apiRoute('/public-approvals/decide',['POST'],handle)
  return service
}
