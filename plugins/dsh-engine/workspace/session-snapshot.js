// Only an explicit selection of completed, visible messages can leave the thread.
const textOf = text => text.replace(/(?:file:\/\/\/?|[a-z]:[\\/]|\\\\|\/(?:home|Users|var|tmp|mnt|private|root|opt|Volumes)\/)[^\n\r<>"|，。；、]*/giu, '<本机路径>')

export function createSessionSnapshotService({threadRead}) {
  function exportSnapshot({threadId,include}) {
    const thread=threadRead.getThread(threadId)
    if(!thread||thread.status==='archived')throw Object.assign(Error('share_thread_unavailable'),{status:404})
    if(!Array.isArray(include)||!include.length||include.some(id=>typeof id!=='string'))
      throw Object.assign(Error('share_selection_required'),{status:400})
    const remaining=new Set(include),messages=[],turns=new Set()
    let citations=0
    for(const item of threadRead.listItemsOfThread(threadId)){
      if(!remaining.delete(item.id))continue
      const quoted=(item.quoted??[]).map(q=>({
        text:textOf(q.text),sourceThread:textOf(q.sourceThread),sourceSeq:q.sourceSeq
      }))
      messages.push({id:textOf(item.id),role:item.kind==='user_message'?'user':'assistant',text:textOf(item.text),quoted})
      turns.add(item.turnId)
      citations+=quoted.length
    }
    if(remaining.size)throw Object.assign(Error('share_selection_unavailable'),{status:404})
    return {snapshot:{threadId:textOf(threadId),messages},counts:{turns:turns.size,citations}}
  }
  return {exportSnapshot}
}
