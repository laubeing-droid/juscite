import {reject} from './communication.js'

const sha=value=>typeof value==='string'&&/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(value)
const invalid=message=>reject('github_invalid',message,422)
const offline={available:false,reason:'GitHub unavailable · 未配置支持项目文件树和按父提交写入的 MCP 工具，可继续使用本地 ZIP'}

function match(tool){
  const {toolId,serverId,toolName,inputSchema}=tool
  if(!/^github(?:[._-]|$)/i.test(serverId)||toolId!==serverId+'/'+toolName||inputSchema?.type!=='object')return []
  const p=inputSchema.properties
  if(!['repo','branch','commit'].every(k=>p?.[k]?.type==='string'))return []
  const message=['commitMessage','message'].find(k=>p[k]?.type==='string')
  const write=/push|publish|write|commit/i.test(toolName)&&p.files?.type==='array'&&message
  if(write){
    const item=p.files.items
    if(item?.type!=='object'||!['path','base64'].every(k=>item.properties?.[k]?.type==='string')||
       item.required?.some(k=>!['path','base64'].includes(k)))return []
  }else if(!/pull|read|get/i.test(toolName)||!/files|project|tree|directory/i.test(toolName))return []
  if(inputSchema.required?.some(k=>!['repo','branch','commit',...(write?[message,'files']:[])].includes(k)))return []
  return [{toolId,serverId,toolName,kind:write?'write':'read',message:write?message:undefined}]
}

async function invokeTool(ctx,write,args){
  const {again,api,thread,pair,repo,branch,threadId}=ctx
  await again()
  const toolId=write?pair.write:pair.read
  let r
  try{r=await api('/v1/runtime/mcp/call',{threadId,toolId,arguments:{repo,branch,...args}})}
  catch(e){
    if(e.status===403)reject('github_denied','审批被拒绝',403)
    if(e.status===409)reject('github_conflict','提交冲突，请重新拉取核对',409)
    reject('github_unknown','调用中断，请先核对远端，本地草稿已保留',503)
  }
  if(r.toolId!==toolId||r.serverId!==pair.serverId||r.isError||r.result?.isError)reject('github_failed','远端工具未成功，请核对远端；本地草稿保留',409)
  await thread(threadId)
  await again()
  let body=r.result?.structuredContent
  if(!body)try{body=JSON.parse(r.result?.content?.[0]?.text)}catch{invalid('远端未返回可验证结果')}
  if(!sha(body?.commit))invalid('未取得有效的提交号')
  return body
}

async function handlePull(ctx){
  const {q,files,settings,preview,take,selected,save,threadId}=ctx
  if(q.action==='preview'){
    if(!sha(q.commit))invalid('请提供目标提交的完整 SHA')
    const body=await invokeTool(ctx,false,{commit:q.commit})
    if(body.commit!==q.commit)invalid('提交号不匹配')
    return preview({kind:'pull',threadId,files:body.files,settings:{...settings,lastCommit:body.commit}})
  }
  if(q.action!=='apply'||q.confirmed!==true)invalid('请先确认差异')
  const v=take(q.token,'pull')
  if(v.threadId!==threadId)invalid('请在原会话确认')
  const chosen=selected(v.files,q.paths)
  const hashes=Object.fromEntries(v.files.map(f=>[f.path,f.hash]))
  return save({...v.settings,hashes},[...files.filter(f=>!q.paths.includes(f.path)),...chosen])
}

async function handlePublish(ctx){
  const {q,files,settings,tools,pair,repo,branch,threadId,preview,take,selected,worker,metadata,save}=ctx
  const {lastCommit,hashes}=settings
  if(!sha(lastCommit))invalid('请先拉取并核对基准提交')
  if(q.action==='preview'){
    if(typeof q.message!=='string'||!q.message.trim()||q.message.length>250)invalid('请填写提交说明')
    const chosen=selected(files,q.paths).filter(f=>hashes[f.path]!==f.hash)
    if(!chosen.length)invalid('未选中有变化的文件')
    for(const f of chosen.filter(f=>/^data\/questions\/.*\.ya?ml$/i.test(f.path)))await worker('project',{mode:'assemble',entry:f.path,files,events:[]},{current_context:{session:'preview',role:'author'}})
    const bundle=await worker('zip',{files:chosen,...metadata})
    const v=preview({kind:'publish',threadId,files:chosen,message:q.message,settings})
    return {...v,repo,branch,message:q.message,bundle,diff:chosen.map(f=>({path:f.path,before:hashes[f.path],after:f.hash,status:hashes[f.path]?'changed':'new'}))}
  }
  if(q.action!=='apply'||q.confirmed!==true)invalid('发布前请先确认逐项差异')
  const v=take(q.token,'publish')
  if(v.threadId!==threadId)invalid('请在原会话确认')
  const msg=tools.find(t=>t.toolId===pair.write).message
  const body=await invokeTool(ctx,true,{commit:lastCommit,[msg]:v.message,files:v.files.map(({path,base64})=>({path,base64}))})
  if(body.commit===lastCommit)invalid('未生成新的提交')
  return {...save({...settings,lastCommit:body.commit,hashes:{...hashes,...Object.fromEntries(v.files.map(f=>[f.path,f.hash]))}}),commit:body.commit}
}

export async function github(opts){
  const {path,q,settings,api,again,thread,signal,save}=opts
  let tools
  try{tools=(await api('/v1/runtime/mcp/catalog')).tools.flatMap(match)}
  catch(e){if(signal.aborted)throw e;return offline}
  await again()
  const pairs=tools.filter(t=>t.kind==='read').flatMap(r=>tools.filter(w=>w.kind==='write'&&r.serverId===w.serverId)
    .map(w=>({read:r.toolId,write:w.toolId,serverId:w.serverId})))
  if(!pairs.length)return offline
  if(path==='github/status')return {available:true,pairs}
  const binding=path==='github/bind'?q:settings
  const pair=pairs.find(p=>p.read===binding?.read&&p.write===binding?.write)
  if(!pair)return offline
  const {repo,branch}=binding
  if(typeof repo!=='string'||!/^[-a-zA-Z0-9_]{1,39}\/[-a-zA-Z0-9_.]{1,100}$/.test(repo)||
    typeof branch!=='string'||!/^\w[-\w./]{0,150}$/.test(branch)||[repo,branch].some(t=>t.includes('..')||t.endsWith('/')||t.includes('//')))invalid('请填写 owner/repo 和有效分支名')
  if(path==='github/bind')return {...save({repo,branch,...pair}),available:true}
  await thread(q.threadId)
  const ctx={...opts,tools,pair,repo,branch,threadId:q.threadId}
  return path==='github/pull'?handlePull(ctx):handlePublish(ctx)
}
