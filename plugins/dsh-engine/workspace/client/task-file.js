import React from 'react'
const h=React.createElement
export async function materialItem(threadId,action,args){
  if(!threadId)throw Error('请先选择已绑定案件的对话')
  const response=await (window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)(
    '/v1/dsh/plugin-api/api/juscite-workspace/presentations/item','POST',JSON.stringify({threadId,action,...args}))
  if(!response.ok)throw Error('来源失效，当前案件或对话无权访问该材料，或原件已移走。')
  const item=JSON.parse(response.body)
  if(item.state==='stale'||item.state==='changed')throw Error('原件版本已变化，请重新登记并核对。')
  return item
}
export async function resolveReceipt(threadId,selectionId){
  const item=await materialItem(threadId,'locate',{selectionId})
  if(item.state!=='available'||item.selection?.threadId!==threadId||item.selection?.selectionId!==selectionId)
    throw Error('材料定位失效，未找到当前对话的登记。')
  return item
}
export function TaskFile({activeThreadId,navigationTarget,onNavigateApplication}){
  const [result,set]=React.useState(null)
  const selectionId=navigationTarget?.selectionId
  React.useEffect(()=>{
    let open=true
    if(!selectionId){set({error:'请从本案对话中的材料定位按钮打开。'});return}
    set(null)
    resolveReceipt(activeThreadId,selectionId).then(value=>{
      if(!open)return
      const {caseId,kind,sourceId,revision}=value.selection
      const ok=kind==='video'?onNavigateApplication('workspace-video',{caseId,jobId:sourceId,revision,selectionId,timeMs:value.locator.timeMs}):
        kind==='document'?onNavigateApplication('docs-writing',{caseId},{id:crypto.randomUUID(),kind:'draft',payload:{docId:sourceId,revision:Number(revision)}}):undefined
      if(ok===false)throw Error('材料入口不可用')
      if(!ok)set(value)
    }).catch(error=>{if(open)set({error:error.message})})
    return ()=>{open=false}
  },[selectionId,activeThreadId])
  if(!result||result.error)return h('p',{role:'status'},result?.error||'正在核对本案来源…')
  return h('section',{style:{height:'100%',overflow:'auto'}},h('h3',null,result.title),
    result.selection.kind==='pdf'?h(React.Suspense,{fallback:h('p',null,'读取原页…')},
      h(window.__ModuleLoader__.require('juscite/pdf-preview'),{base64Content:result.bytes,fileName:result.title,pageNumber:result.locator.page||1})):
      h('a',{download:result.title,href:'data:application/octet-stream;base64,'+result.bytes},'保存原件'))
}
