import { useState, useRef, useEffect } from 'react'
import { createPortal } from 'react-dom'
import type { NormalizedThread } from '../../agent/types'

type Label = {id:string; name:string; color:string; description:string; count:number}
const empty = {id:'',name:'',color:'#5075bc',description:'',count:0}

export async function threadMarks(id?:string, body?:unknown):Promise<{marks:Label[]}> {
  const response = id
    ? await window.dsGui.runtimeRequest('/v1/threads/'+encodeURIComponent(id)+'/marks','POST',JSON.stringify(body))
    : await window.dsGui.runtimeRequest('/v1/threads?marks=1&limit=0','GET')
  const result = JSON.parse(response.body)
  if (!response.ok) throw Error(result.error?.message || result.message || '标记操作失败')
  return result
}

export function ThreadMarks({thread,refresh}:{thread:NormalizedThread; refresh:()=>Promise<void>}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [mounted,setMounted] = useState(false)
  const [labels,setLabels] = useState<Label[]>([])
  const [draft,setDraft] = useState(empty)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [deleting,setDeleting] = useState(false)
  useEffect(()=>{if(mounted) dialog.current?.showModal()},[mounted])
  const state = thread.attention
  if (!state) return null
  const receipt = {resultTurnId:state.resultTurnId,readRevision:state.readRevision}
  async function run(body?:unknown) {
    setBusy(true)
    setError('')
    setDeleting(false)
    try {
      const {marks} = body ? await threadMarks(thread.id,body) : await threadMarks()
      setLabels(marks)
      setDraft(marks.find(l=>l.id===state?.markId) || empty)
      if (body) await refresh()
      if (body) dialog.current?.close()
    } catch(e) {setError(String(e))} finally {setBusy(false)}
  }
  const action = (text:string,body:unknown) => <button type="button" className="rounded border px-2 py-1 hover:underline" onClick={()=>void run(body)}>{text}</button>
  return <>
    <button type="button" title="管理会话标记" aria-label="管理会话标记" className="px-1" onClick={e=>{
      e.stopPropagation()
      setMounted(true)

      void run()
    }}>{state.marked?'★':'☆'}</button>
    {mounted && createPortal(<dialog ref={dialog} onClose={()=>setMounted(false)} aria-label="会话标记" onClick={e=>e.stopPropagation()} className="m-auto w-96 max-w-full rounded-xl p-5 shadow-lg backdrop:bg-black/30">
      <div className="flex justify-between"><strong>会话标记</strong><button onClick={()=>dialog.current?.close()}>关闭</button></div>
      <p className="my-2 truncate">{thread.title}</p>
      <fieldset disabled={busy} className="flex flex-wrap gap-2">
        {action(state?.marked?'取消标记':'加星',{marked:!state?.marked})}
        {action(state?.unread?'标为已读':'标为未读',state?.unread?{read:receipt}:{forcedUnread:true})}
        {action('清除标记并已读',{clear:receipt})}
        <select aria-label="现有标记" className="mt-3 w-full rounded border p-2" value={draft.id} onChange={e=>{setDeleting(false);setDraft(labels.find(l=>l.id===e.target.value)||empty)}}>
          <option value="">＋ 新建标记</option>
          {labels.map(l=><option key={l.id} value={l.id}>{l.name}（{l.count}）</option>)}
        </select>
        <input aria-label="标记名称" placeholder="名称，最多 20 字" className="flex-1 rounded border px-2" value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/>
        <input type="color" aria-label="颜色" value={draft.color} onChange={e=>setDraft({...draft,color:e.target.value})}/>
        <textarea aria-label="标记说明" className="w-full rounded border p-2" placeholder="说明，最多 200 字" value={draft.description} onChange={e=>setDraft({...draft,description:e.target.value})}/>
        {action(draft.id?'更新全部同名标记':'创建并分配',{mark:{...draft,action:draft.id?'update':'create'}})}
        {draft.id && action('分配给本会话',{mark:{action:'assign',id:draft.id}})}
        {draft.id && (deleting? action('确认从所有会话移除此标记',{mark:{action:'delete',id:draft.id}}):<button onClick={()=>setDeleting(true)}>删除</button>)}
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </dialog>,document.body)}
  </>
}
