import { h, useState, useEffect, useRef, btn as button } from './helpers/ui.js'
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
  const [drafts,setDrafts] = useState([]), [questions,setQuestions] = useState([]), [notice,setNotice] = useState('')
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
        catch (error) { if (error.payload?.status==='submitted') return error.payload; throw error }
      })))
      setNotice('')
    } catch (e) { setNotice(explain(e)) }
  }
  return h('section',{'aria-label':'未发送草稿'},
    h('h3',null,'未发送草稿'),
    drafts.map(d => h('div',{key:d.threadId},
      h('small',null,d.threadId+' · '+new Date(d.updatedAt).toLocaleString()),
      h('p',null,Array.from(d.text).slice(0,60).join('')),
      d.threadId.startsWith('new:')?h('small',null,'返回对应工作区新会话后恢复'):button('恢复到输入框',()=>{
        requestedDraft = {threadId:d.threadId,revision:d.revision,until:Date.now()+30000}
        openDraftThread(d.threadId)
      },!openDraftThread))),
    activeThreadId && button('刷新已答状态',refresh),
    questions.map(q=>h('div',{key:q.inputId},
      h('strong',null,q.questions.map(row=>row.question).join(' / ')),
      q.status==='submitted' ? h('pre',null,JSON.stringify(q.answers,null,2)) : q.status==='cancelled'?'已取消':'等待回答')),
    notice && h('p',{role:'status'},notice))
}

async function prepareDraftSend(state, threadId, call, live, setDraft, target, text, resourceIds) {
  await state.ready
  if (state.failed) throw state.failed
  if (!state.open||target!==threadId||live.current.input!==text) throw Error('会话或输入已改变，未发送。')
  const fresh=target.startsWith('new:')
  const {thread,meta}=fresh?{thread:{},meta:{}}:await call('sessions/info',{threadId})
  if (thread.status==='archived'||meta.deleted) throw Error('请先恢复会话。')
  if (meta.locked&&resourceIds.some(id=>!meta.scope.includes(id))) throw Error('附件超出已锁定的材料范围。')
  if (state.resources.some(id=>!resourceIds.includes(id)) && !window.confirm('部分草稿附件已移除。确认按当前选择发送？')) throw Error('已取消发送。')
  if (!state.open||live.current.input!==text) throw Error('输入已改变，未发送。')
  clearTimeout(state.timer); state.resources=resourceIds; state.next=text
  await state.flush()
  if (state.failed) throw state.failed
  if (!state.open||state.draft.text!==text||live.current.input!==text) throw Error('输入已改变，未发送。')
  const revision=state.draft.revision
  return async receipt=>{
    if (!fresh&&receipt.threadId!==threadId) throw Error('接收凭据与草稿不匹配。')
    const result=await call('sessions/sent',{...receipt,draftKey:threadId,caseId:thread.caseId,revision})
    if (!result.cleared) throw Error('消息已接收，草稿已更新，请核对后再发送。')
    if (state.draft.revision===revision){
      state.resources=[]; state.draft={threadId,text:'',resources:'[]',revision:revision+1}
      if (state.open) setDraft(state.draft)
    }
  }
}

function createDraftState(threadId, call, live, setDraft, setNotice) {
  const state = { open: true }
  state.flush = () => {
    if (state.saving) return state.saving
    if (!state.draft || state.next === undefined || state.failed) return
    const text = state.next, resourceIds = state.resources ?? []
    state.next = undefined
    if (text === state.draft.text && JSON.stringify(resourceIds) === (state.draft.resources ?? '[]')) return
    state.saving = call('sessions/drafts', { threadId, text, resourceIds, revision: state.draft.revision }).then(({ draft }) => {
      state.draft = draft; if (state.open) setDraft(draft)
    }, e => { state.failed = e; if (state.open) setNotice(explain(e)) }).finally(() => { state.saving = null; return state.flush() })
    return state.saving
  }
  state.ready = call('sessions/drafts?threadId=' + encodeURIComponent(threadId)).then(({ draft }) => {
    state.draft = draft
    if (state.next === undefined) state.resources = JSON.parse(draft.resources ?? '[]')
    if (state.open) {
      setDraft(draft)
      if (requestedDraft?.threadId === threadId) {
        const intent = requestedDraft; requestedDraft = undefined
        if (intent.until < Date.now() || intent.revision !== draft.revision ||
            !live.current.replaceIfUnchanged('', draft.text)) setNotice('草稿或输入框有变化，请核对后手动恢复。')
        else live.current.restoreDraftResources?.(state.resources)
      }
      if (state.resources.length) setNotice('草稿关联了 ' + state.resources.length + ' 项材料。发送前请核对附件。')
    }
    return state.flush()
  }, e => { state.failed = e; if (state.open) setNotice(explain(e)) })
  return state
}

async function runComposerRefine({ threadId, text, composerModel, call, task, job, setProposal, setNotice }) {
  let model = composerModel
  if (model === 'auto') {
    const res = await window.dsGui.runtimeRequest('/v1/runtime/models', 'GET')
    if (!res.ok) throw new Error(messages.model_unavailable)
    model = JSON.parse(res.body).catalog?.primary
  }
  if (task.current !== job) return
  job.id = (await call('composer/refine', { threadId, text, model, confirmed: true })).jobId
  if (task.current !== job) return await call('composer/refine/cancel', { threadId, jobId: job.id })
  const path = 'composer/refine/status?' + new URLSearchParams({ threadId, jobId: job.id })
  while (task.current === job) {
    const result = await call(path)
    if (task.current !== job) return
    if (result.status === 'completed') { setProposal(result); return }
    if (result.status !== 'running') { setNotice(messages[result.error] || '未生成候选，原文保留。'); return }
    await new Promise(resolve => setTimeout(resolve, 350))
  }
}

export function ComposerActivity({draftBridge,resourceIds=[],restoreDraftResources,threadId,input,getText,replaceIfUnchanged,composerModel,locked,call}) {
  const [draft,setDraft] = useState(null), [notice,setNotice] = useState(''), [proposal,setProposal] = useState(null), [running,setRunning] = useState(false)
  const task = useRef(null), live = useRef(null), queue = useRef(null), previous = useRef({input:'',resources:'[]'})
  live.current = {input,replaceIfUnchanged,resourceIds,restoreDraftResources}
  function cancel() {
    const job=task.current; task.current=null
    if(!job) return
    if(job.id) call('composer/refine/cancel',{threadId,jobId:job.id}).catch(e=>setNotice(explain(e)))
    if(queue.current?.open){setRunning(false);setNotice('已取消，输入未改动。')}
  }
  useEffect(() => {
    const state = queue.current = createDraftState(threadId, call, live, setDraft, setNotice)
    const prepare = (target, text, resIds) => prepareDraftSend(state, threadId, call, live, setDraft, target, text, resIds)
    if (draftBridge) draftBridge.current = prepare
    window.addEventListener('pagehide', state.flush)
    return () => {
      if (draftBridge?.current === prepare) draftBridge.current = null
      state.open = false; window.removeEventListener('pagehide', state.flush); clearTimeout(state.timer); state.flush(); cancel()
    }
  }, [threadId])
  const resources = JSON.stringify(resourceIds)
  useEffect(() => {
    if (previous.current.input === input && previous.current.resources === resources) return
    previous.current = { input, resources }
    const state = queue.current
    if (!state || state.failed) return
    state.resources = live.current.resourceIds; state.next = input; clearTimeout(state.timer); state.timer = setTimeout(state.flush, 250)
  }, [input, resources])
  async function refine() {
    const text = getText()
    if (!text.trim() || task.current) return
    if (!window.confirm('仅将当前输入的文字交给所选模型润色，可能产生费用。请先核对敏感信息。继续吗？')) return
    const job = {}; task.current = job; setRunning(true); setProposal(null); setNotice('')
    try { await runComposerRefine({ threadId, text, composerModel, call, task, job, setProposal, setNotice }) }
    catch (e) { if (task.current === job) setNotice(explain(e)) }
    finally { if (task.current === job) { task.current = null; setRunning(false) } }
  }
  const compare = {whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:170,overflowY:'auto',margin:'4px 0'}
  return h('div',null,
    running ? button('取消润色',cancel) : button('润色',refine,locked||threadId.startsWith('new:')||!input.trim()),
    draft && (draft.text||draft.resources&&draft.resources!=='[]') && !input && button('恢复未发送草稿',()=>{
      if(!replaceIfUnchanged('',draft.text))setNotice('输入框已改变，未覆盖。')
      else restoreDraftResources?.(JSON.parse(draft.resources??'[]'))
    }),
    proposal && h('section',{'aria-label':'润色对照',style:{position:'absolute',left:0,bottom:'100%',width:'100%',maxHeight:'65vh',overflowY:'auto',background:'var(--ds-surface-card)',color:'var(--ds-text)',padding:12,zIndex:10}},
      h('strong',null,'请核对金额、日期和否定词'),
      h('h4',null,'原文'),h('pre',{style:compare},proposal.original),
      h('h4',null,'候选'),h('pre',{style:compare},proposal.candidate),
      button('采纳',()=>{if(!replaceIfUnchanged(proposal.original,proposal.candidate))setNotice('输入已改变，保留当前文字。');setProposal(null)},locked),
      button('放弃',()=>setProposal(null))),
    notice&&h('span',{role:'status'},notice))
}
