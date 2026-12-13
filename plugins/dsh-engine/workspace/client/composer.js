const React = require('react')
const {useState, useEffect, useRef, createElement:h} = React
const button = (label,onClick,disabled=false) => h('button',{type:'button',onClick,disabled},label)
const messages = {
  draft_conflict:'另一窗口更新了草稿，当前文字已保留。请对照后再编辑。',
  model_unavailable:'没有可用模型。可直接发送原文或先选择模型。',
  refine_text_too_long:'润色上限为 5000 字，请缩短后重试。',
  refine_offline:'当前隐私设置禁止出站，已保留原文。',
  refine_failed:'润色未完成，已保留原文。'
}
const explain = error => messages[error.code] || error.message
let requestedDraft

export function DraftList({call,openDraftThread,activeThreadId}) {
  const [drafts,setDrafts] = useState([])
  const [questions,setQuestions] = useState([])
  const [notice,setNotice] = useState('')
  useEffect(() => {
    let open = true
    call('sessions/drafts').then(v => { if (open) setDrafts(v.drafts) },e => {if (open) setNotice(explain(e))})
    return () => {open=false}
  },[])
  async function refresh() {
    try {
      const {questions} = await call('sessions/questions/list',{threadId:activeThreadId})
      setQuestions(await Promise.all(questions.map(async q => {
        if (q.status !== 'submitted' || q.delivered) return q
        try { return await call('sessions/questions/retry',{threadId:activeThreadId,inputId:q.inputId}) }
        catch (error) {
          if (error.payload?.status==='submitted') return error.payload
          throw error
        }
      })))
      setNotice('')
    } catch (e) { setNotice(explain(e)) }
  }
  return h('section',{'aria-label':'未发送草稿'},
    h('h3',null,'未发送草稿'),
    drafts.map(d => h('div',{key:d.threadId},
      h('small',null,d.threadId+' · '+new Date(d.updatedAt).toLocaleString()),
      h('p',null,Array.from(d.text).slice(0,60).join('')),
      button('恢复到输入框',()=>{
        requestedDraft = {threadId:d.threadId,revision:d.revision,until:Date.now()+30000}
        openDraftThread(d.threadId)
      },!openDraftThread))),
    activeThreadId && button('刷新已答状态',refresh),
    questions.map(q=>h('div',{key:q.inputId},
      h('strong',null,q.questions.map(row=>row.question).join(' / ')),
      q.status==='submitted' ? h('pre',null,JSON.stringify(q.answers,null,2)) : q.status==='cancelled'?'已取消':'等待回答')),
    notice && h('p',{role:'status'},notice))
}

export function ComposerActivity({threadId,input,getText,replaceIfUnchanged,composerModel,locked,call}) {
  const [draft,setDraft] = useState(null)
  const [notice,setNotice] = useState('')
  const [proposal,setProposal] = useState(null)
  const [running,setRunning] = useState(false)
  const task = useRef(null)
  const live = useRef(null)
  live.current = {input,replaceIfUnchanged}
  const queue = useRef(null)
  function schedule(text) {
    const state = queue.current
    if (!state || state.failed) return
    state.next = text
    clearTimeout(state.timer)
    state.timer = setTimeout(state.flush,250)
  }
  useEffect(() => {
    const state = {open:true}
    queue.current = state
    state.flush = () => {
      if (!state.draft || state.next===undefined || state.saving || state.failed) return
      const text=state.next
      state.next=undefined
      if (text===state.draft.text) return
      state.saving = true
      call('sessions/drafts',{threadId,text,revision:state.draft.revision}).then(({draft})=>{
        state.draft=draft
        if(state.open) setDraft(draft)
        state.saving=false
        state.flush()
      },e=>{
        state.failed=true
        if(state.open) setNotice(explain(e))
      })
    }
    call('sessions/drafts?threadId='+encodeURIComponent(threadId)).then(({draft})=>{
      state.draft=draft
      if(state.open) {
        setDraft(draft)
        if (requestedDraft?.threadId===threadId) {
          const intent=requestedDraft
          requestedDraft=undefined
          if (intent.until<Date.now() || intent.revision!==draft.revision ||
              !live.current.replaceIfUnchanged('',draft.text)) setNotice('草稿或输入框有变化，请核对后手动恢复。')
        }
      }
      state.flush()
    },e=>{if(state.open) setNotice(explain(e))})
    window.addEventListener('pagehide',state.flush)
    return ()=>{
      state.open=false
      window.removeEventListener('pagehide',state.flush)
      clearTimeout(state.timer)
      state.flush()
      cancel()
    }
  },[threadId])
  const previous = useRef('')
  useEffect(()=>{
    if (previous.current!==input) {previous.current=input;schedule(input)}
  },[input])
  function cancel() {
    const job=task.current
    task.current=null
    if(!job) return
    if(job.id) call('composer/refine/cancel',{threadId,jobId:job.id}).catch(e=>setNotice(explain(e)))
    if(queue.current?.open){setRunning(false);setNotice('已取消，输入未改动。')}
  }
  async function refine() {
    const text=getText()
    if(!text.trim()||task.current) return
    if(!window.confirm('仅将当前输入的文字交给所选模型润色，可能产生费用。请先核对敏感信息。继续吗？')) return
    const job={}
    task.current=job
    setRunning(true);setProposal(null);setNotice('')
    try {
      let model=composerModel
      if(model==='auto') {
        const res=await window.dsGui.runtimeRequest('/v1/runtime/models','GET')
        if(!res.ok) throw new Error(messages.model_unavailable)
        model=JSON.parse(res.body).catalog?.primary
      }
      if(task.current!==job) return
      job.id=(await call('composer/refine',{threadId,text,model,confirmed:true})).jobId
      if(task.current!==job) return await call('composer/refine/cancel',{threadId,jobId:job.id})
      const path='composer/refine/status?'+new URLSearchParams({threadId,jobId:job.id})
      while(task.current===job) {
        const result=await call(path)
        if(task.current!==job) return
        if(result.status==='completed') {setProposal(result);return}
        if(result.status!=='running') {setNotice(messages[result.error] || '未生成候选，原文保留。');return}
        await new Promise(resolve=>setTimeout(resolve,350))
      }
    } catch(e) {if(task.current===job) setNotice(explain(e))}
    finally {if(task.current===job){task.current=null;setRunning(false)}}
  }
  const compare={whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:170,overflowY:'auto',margin:'4px 0'}
  return h('div',null,
    running ? button('取消润色',cancel) : button('润色',refine,locked||!input.trim()),
    draft?.text && !input && button('恢复未发送草稿',()=>{if(!replaceIfUnchanged('',draft.text))setNotice('输入框已改变，未覆盖。')}),
    proposal && h('section',{'aria-label':'润色对照',style:{position:'absolute',left:0,bottom:'100%',width:'100%',maxHeight:'65vh',overflowY:'auto',background:'var(--ds-surface-card)',color:'var(--ds-text)',padding:12,zIndex:10}},
      h('strong',null,'请核对金额、日期和否定词'),
      h('h4',null,'原文'),h('pre',{style:compare},proposal.original),
      h('h4',null,'候选'),h('pre',{style:compare},proposal.candidate),
      button('采纳',()=>{
        if(!replaceIfUnchanged(proposal.original,proposal.candidate)) setNotice('输入已改变，保留当前文字。')
        setProposal(null)
      },locked),button('放弃',()=>setProposal(null))),
    notice&&h('span',{role:'status'},notice))
}
