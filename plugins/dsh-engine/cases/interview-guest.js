import {randomBytes} from 'node:crypto'

function guestQuestion(g,v){
  const t=v.current
  g.el('h2',v.step+' / '+v.count+'　'+t.label)
  if(t.type==='signature')g.el('p','请联系律师使用网页端签名，未接入签名服务。')
  else{
    const input=g.el(['choice','boolean'].includes(t.type)?'select':'input')
    if(input.tagName==='SELECT')for(const value of t.options||['是','否'])g.el('option',value,input)
    else input.type=['number','date','file'].includes(t.type)?t.type:'text'
    if(t.type==='file')input.multiple=true
    if(t.type==='list')input.placeholder='多项以逗号分隔'
    const value=()=>t.type==='number'?input.valueAsNumber:t.type==='boolean'?input.value==='是':t.type==='list'?input.value.split(/[,，]/):input.value
    g.button('保存本题',async()=>{
      let answer=value()
      if(t.type==='file'){
        const files=[]
        for(const file of input.files){
          if(file.size>700000)throw Error('单个访客附件须小于 700 KB')
          let data=''
          for(const b of new Uint8Array(await file.arrayBuffer()))data+=String.fromCharCode(b)
          files.push({name:file.name,mime:file.type,base64:btoa(data)})
        }
        answer=(await g.call('upload',{files})).files
      }
      await g.call('answer',{value:answer,expectedRevision:v.revision});await g.draw()
    })
    if(t.type!=='file')g.button('共享此临时输入 30 秒',async()=>{await g.call('presence',{id:t.id,share:true,value:value()});g.hint.textContent='已共享暂存输入'})
  }
  if(!t.required)g.button('跳过',async()=>{await g.call('answer',{expectedRevision:v.revision,action:'skip'});await g.draw()})
}

async function guestDraw(g){
  const v=await g.call('monitor')
  g.current=v; g.ui.replaceChildren()
  g.el('h1',v.title)
  g.el('p','已保存版本 '+v.revision+' · '+v.role+' · '+v.state+' · 在线伙伴 '+v.partners)
  g.el('p','仅记录原始陈述，尚未经律师核验。')
  for(const t of v.questions)if(Object.hasOwn(v.answers,t.id)){
    g.el('p',t.label+'　'+JSON.stringify(v.answers[t.id]))
    if(v.role!=='observer'&&v.state==='active')g.button('撤回此回答',async()=>{await g.call('answer',{id:t.id,action:'withdraw',expectedRevision:v.revision});await g.draw()})
  }
  g.button('刷新',g.draw)
  if(v.state!=='active')return
  if(v.role==='observer'){
    g.el('p','只读旁观 · '+(v.stale?'最近活动已过时':'进行中')+' · '+(v.current?.label||'待其他角色'))
    for(const item of v.transient)g.el('p','暂存 · '+JSON.stringify(item.value))
    g.button('申请协助编辑',async()=>{await g.call('request_control');g.hint.textContent='已申请，请等待律师另行授权。'})
    return
  }
  if(v.waitingFor)g.el('p','等待 '+v.waitingFor+' 作答。')
  else if(v.current)guestQuestion(g,v)
  else g.el('p','已保存全部回答，等待律师确认。')
  g.button('生成一次性续填链接',async()=>{
    const {code,secret}=await g.call('stash'), box=g.el('textarea')
    box.readOnly=true; box.value=location.origin+location.pathname+'#'+new URLSearchParams({sessionId:g.sessionId,token:g.token,code,secret}); box.select()
    g.hint.textContent='链接仅供本人使用，请妥善保管。'
  })
  g.el('h2','会话')
  const messages=g.el('div'), select=g.el('select')
  g.el('option','所有参与人',select).value=''
  for(const p of v.participants.filter(p=>p.principal!==v.principal&&p.role!=='observer'))g.el('option',p.role+' '+p.principal.slice(0,6),select).value=p.principal
  const text=g.el('input'); text.placeholder='发言'
  g.button('发言',async()=>{await g.call('chat',{body:text.value,scope:select.value?'direct':'all',recipient:select.value});text.value='';await g.poll()})
  messages.id='chat'; await g.updateChat()
}

function guest(){
  const ui=document.querySelector('main'), hint=document.querySelector('footer')
  const params=new URLSearchParams(location.hash.slice(1))
  const g={ui,hint,token:params.get('token'),sessionId:params.get('sessionId'),chatAfter:0,chatLog:[],busy:false,current:null}
  g.el=(tag,text,parent=ui)=>{const c=document.createElement(tag);if(text!==undefined)c.textContent=text;parent.appendChild(c);return c}
  const persist=()=>{const url=new URL(location.href);url.hash=new URLSearchParams({token:g.token,sessionId:g.sessionId});history.replaceState(null,'',url)}
  const run=async fn=>{hint.textContent='';try{await fn()}catch(e){hint.textContent=e.message}}
  g.button=(label,fn)=>{const b=g.el('button',label);b.onclick=()=>run(async()=>{b.disabled=true;try{await fn()}finally{b.disabled=false}})}
  g.call=async(op,data={})=>{
    const r=await fetch('/share/questionnaire',{method:'POST',credentials:'omit',headers:{'content-type':'application/json','x-interview-token':g.token||''},body:JSON.stringify({op,sessionId:g.sessionId,...data})})
    if(!r.ok)throw Error('请求未完成，请检查链接、题目格式与授权有效期，刷新后重试。')
    return r.json()
  }
  g.draw=()=>guestDraw(g)
  g.updateChat=async()=>{
    const box=document.getElementById('chat'); if(!box)return
    const data=await g.call('chat',{after:g.chatAfter})
    g.chatAfter=data.after; g.chatLog=g.chatLog.concat(data.items); box.replaceChildren()
    for(const m of g.chatLog)g.el('p',m.sender_principal.slice(0,6)+' · '+m.scope+'　'+m.body,box)
  }
  g.poll=async()=>{
    if(g.busy||g.current?.state!=='active')return
    g.busy=true
    try{
      await g.call('presence'); const next=await g.call('monitor')
      if(g.current.role==='observer'||g.current.revision!==next.revision)await g.draw(); else await g.updateChat()
    }catch(e){ui.replaceChildren();clearInterval(timer);throw e}finally{g.busy=false}
  }
  const timer=setInterval(()=>run(g.poll),5000)
  run(async()=>{
    if(!g.sessionId){const res=await g.call('start',{formId:params.get('formId')});g.token=res.token;g.sessionId=res.sessionId}
    persist()
    if(params.get('code'))await g.call('consume',{code:params.get('code'),secret:params.get('secret')})
    await g.draw()
  })
}

const GUEST_SCRIPT='(function(){'+[guestQuestion,guestDraw,guest].map(f=>f.toString()).join(';')+';guest()})()'

export function mountGuest(apiRoute,service){
  apiRoute('/interviews/guest',['GET','POST'],async request=>{
    const headers={'cache-control':'no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff'}
    if(new URL(request.url).pathname!=='/share/questionnaire')return new Response(null,{status:403})
    if(request.method==='GET'){
      const nonce=randomBytes(18).toString('base64')
      headers['content-security-policy']="default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; style-src 'nonce-"+nonce+"'; script-src 'nonce-"+nonce+"'; connect-src 'self'"
      headers['content-type']='text/html; charset=utf-8'
      return new Response('<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>问卷 · Juscite</title><style nonce="'+nonce+'">body{margin:4vh auto;max-width:44rem;background:#f6f8fa;color:#193142;padding:1em;font:16px/1.65 system-ui;overflow-wrap:anywhere}main{background:white;padding:2em;border-radius:1em}h1{font-size:1.6rem}h2{font-size:1.15rem}input,button,textarea,select{font:inherit;padding:.5em;max-width:100%;margin:.4em .4em 0 0;border-radius:.4em;border:1px solid #b6c5d2}button{background:#165e65;color:white;cursor:pointer}footer{color:#924000}</style><main></main><footer role="status"></footer><script nonce="'+nonce+'">'+GUEST_SCRIPT+'</script></html>',{headers})
    }
    try{
      if(!/^application\/json\b/.test(request.headers.get('content-type')||''))return new Response(null,{status:415})
      const q=await request.json()
      return Response.json(q.op==='start'?service.start(q.formId):service.perform({token:request.headers.get('x-interview-token')},q),{headers})
    }catch(e){return Response.json({code:'interview_denied'},{headers,status:e.status||400})}
  })
}
