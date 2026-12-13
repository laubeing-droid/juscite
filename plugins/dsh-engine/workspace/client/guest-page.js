// Standalone tab. Keep both credentials in memory and never send ambient cookies.
function guestBrowser(){
  const invitation=location.hash.slice(1)
  history.replaceState(null,'',location.pathname)
  const main=document.querySelector('main')
  const notice=document.querySelector('[role=status]')
  let session,busy=false
  const element=(tag,text)=>{
    const node=document.createElement(tag)
    node.textContent=text??''
    main.append(node)
    return node
  }
  function button(text,action){
    element('button',text).onclick=async()=>{
      if(busy)return
      busy=true
      notice.textContent='正在核验…'
      try{await action();notice.textContent=''}
      catch(error){notice.textContent=error.message}
      finally{busy=false}
    }
  }
  async function call(name,body){
    const response=await fetch('/share/guest/'+name,{method:'POST',credentials:'omit',cache:'no-store',
      headers:{'content-type':'application/json','x-share-token':session?.credential||invitation},
      body:JSON.stringify(body)})
    if(!response.ok){
      if([401,403,404].includes(response.status))main.replaceChildren()
      throw Error(response.status===409?'原件或版本已变，刷新后再核对。':response.status===423?'文书已锁稿。':'请求未完成，请核对有效期和访问权限。')
    }
    return response.json()
  }
  async function refresh(){
    const {kind,resourceId}=session
    const record=await call('read',{kind,resourceId,action:'read'})
    main.replaceChildren()
    element('h2',record.title||record.fileName||'分享的消息')
    button('刷新',refresh)
    if(kind==='chat'){
      for(const msg of record.snapshot.messages){
        element('h3',msg.role==='user'?'提问':'答复')
        element('p',msg.text)
        for(const q of msg.quoted)element('blockquote',q.text+' · '+q.sourceThread+' #'+q.sourceSeq)
      }
      return
    }
    const link=element('a','下载本版')
    link.download=record.fileName||'文书.docx'
    link.href='data:application/octet-stream;base64,'+(record.contentBase64||record.base64)
    if(kind!=='document')return
    const write=async(action,input)=>{
      await call('write',{kind,resourceId,action,baseRevision:record.revision,...input})
      await refresh()
    }
    element('p','版本 '+record.revision+(record.locked?' · 已锁稿':''))
    const editor=record.role==='editor'&&!record.locked
    const suggest=editor||record.role==='suggestor'&&!record.locked
    if(suggest){
      const before=element('textarea'),after=element('textarea')
      before.placeholder='原文中唯一出现的文字'
      after.placeholder='建议替换为'
      button('提交修订',()=>write('suggest',{find:before.value,replace:after.value}))
    }
    for(const change of record.revisions){
      element('p',[change.kind,change.text].join(' · '))
      const changeId=change.id
      if(suggest){
        const comment=element('input')
        comment.placeholder='批注意见'
        button('添加批注',()=>write('comment',{changeId,comment:comment.value}))
      }
      if(editor){
        button('接受',()=>write('accept',{changeId}))
        button('拒绝',()=>write('reject',{changeId}))
      }
    }
    for(const comment of record.comments)element('blockquote',comment.text)
    if(editor){
      const file=element('input')
      file.type='file';file.accept='.docx'
      button('保存正文为新版本',async()=>{
        const doc=file.files[0]
        if(!doc||doc.size>1400000)throw Error('请选择 1.4 MB 以内的 DOCX。')
        const bytes=new Uint8Array(await doc.arrayBuffer())
        let text=''
        for(let i=0;i<bytes.length;i+=16384)text+=String.fromCharCode(...bytes.subarray(i,i+16384))
        await write('save',{contentBase64:btoa(text)})
      })
    }
  }
  async function watch(){
    const response=await fetch('/share/guest/events',{credentials:'omit',headers:{'x-share-token':session.credential}})
    if(!response.ok)throw Error('读取订阅不可用。')
    const reader=response.body.getReader()
    let packet=await reader.read()
    while(!packet.done)packet=await reader.read()
  }
  button('打开受邀内容',async()=>{
    session=await call('exchange',{})
    await refresh()
    const stop=()=>{
      main.replaceChildren()
      notice.textContent='权限已变化或连接已关闭。'
      button('重新核对权限',resume)
    }
    async function resume(){
      await refresh()
      void watch().then(stop,stop)
    }
    void watch().then(stop,stop)
  })
}

export function guestPage(nonce){
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>受邀协作</title>'+
    '<style nonce="'+nonce+'">body{font:16px/1.65 system-ui;color:#19383c;max-width:760px;margin:6vh auto;padding:1rem}button,input,a,textarea{display:inline-block;margin:4px;padding:8px;font:inherit}button{background:#134f50;color:white;border:0;border-radius:6px;cursor:pointer}p,blockquote{white-space:pre-wrap;overflow-wrap:anywhere}</style>'+
    '<h1>受邀协作</h1><p>关闭页面后，需重新取得邀请才能访问。请勿转发邀请链接。</p><p role="status"></p><main></main>'+
    '<script nonce="'+nonce+'">('+guestBrowser.toString()+')()</script></html>'
}
