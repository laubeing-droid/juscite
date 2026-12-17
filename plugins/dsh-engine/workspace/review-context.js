import {createHash} from 'node:crypto'

export function detectRoute(question){
  // 只有明确询问文档份数才能用选择器计数。页数、材料内的人数等都需要查正文。
  const compact=question.replace(/[\s？?。！!]/gu,'')
    .replace(/^(?:请问|请统计|统计一下|统计)?(?:本案|案内|已选|所选|这些|这批)?/,'')
  const count=compact.replace(/^(卷宗|材料|文档|文件|文书|档案)|(卷宗|材料|文档|文件|文书|档案)$/,'')
  if(count!==compact&&/^(?:总共|一共|合计|共)?(?:有|数量是?|总数是?)?(?:多少[份个件]?|几[份个件]|数量|总数)$/.test(count))return '目录统计'
  if(/矛盾|对比|不一致|分别|差异/.test(question))return '多文档对比'
  if(/法律|法规|构成要件|规定|法条/.test(question))return '知识库+卷宗'
  return '事实检索'
}

const clean=text=>text.replace(/[\[【［]\s*资料\s*[\d０-９]+(?:\s*[,，、]\s*(?:资料\s*)?[\d０-９]+)*\s*[\]】］]/gu,'')
export function loadHistory(caseId,conversationId,pairs){
  const turns=[]
  let chars=0,truncated=false
  for(let i=pairs.length-1;i>=0&&turns.length<4;i--){
    const pair=pairs[i]
    let user=[...clean(pair.user)],assistant=[...clean(pair.assistant)]
    if(chars+user.length+assistant.length>4000){
      if(turns.length)break
      const keep=Math.min(user.length,Math.max(2000,4000-assistant.length))
      user=user.slice(0,keep)
      assistant=assistant.slice(0,4000-keep)
      truncated=true
    }
    chars+=user.length+assistant.length
    turns.unshift({...pair,user:user.join(''),assistant:assistant.join('')})
  }
  const digest=createHash('sha256').update(JSON.stringify({caseId,conversationId,pairs})).digest('hex')
  return {turns,chars,digest,total:pairs.length,truncated:truncated||turns.length<pairs.length}
}

export function renderHistory(turns){
  return turns.map(({user,assistant},i)=>'[第'+(i+1)+'轮，仅供理解指代，不是证据] 用户：'+user+'\n助手（待复核）：'+assistant).join('\n')
}

export function resolveQuestion(question,history,documents){
  const corrected=question.split(/(?:改看|改为|换成|而是|不是[^，,]*[，,]\s*(?:是|看)?)/).at(-1).normalize('NFKC')
  const comparison=/对比|比较|分别|矛盾|差异|不同|两份|这几份/.test(corrected)
  const named=documents.map(d=>{
    const title=d.title.normalize('NFKC')
    const short=title.replace(/\.[a-z0-9]{1,8}$/i,'').replace(/^(?:附件|材料)?\s*[\d一二三四五六七八九十]+[、. _-]+/,'')
    const key=short.replace(/(?:合同|协议书?|判决书|起诉状|通知书|证据)$/,'')
    const score=[title,short,key.length>=2?key:''].find(t=>t&&corrected.includes(t))?.length||0
    return {d,score}
  })
  const best=Math.max(0,...named.map(r=>r.score))
  const explicit=named.filter(r=>r.score&&(comparison||r.score===best||/[、和与及]/.test(corrected))).map(r=>r.d)
  const basisMessageIDs=history.turns.map(t=>t.turnId??t.id).filter(Boolean)
  const choicesFor=rows=>({status:'needs_clarification',basisMessageIDs,
    options:rows.filter(Boolean).map(({id,title,revision})=>({id,title,revision}))})
  const ordinal=corrected.match(/第\s*([零〇一二三四五六七八九十百\d]+)\s*份/)
  const indirect=!!ordinal||/它|其(?:中|的)|上面|上述|前述|上次|上一|这份|那份|该份|刚才|前者|后者|不是.*是/.test(question)
  const prior=history.turns.findLast(t=>t.sources.length)?.sources??[]
  const candidates=[...new Set(prior.map(s=>s.id))].map(id=>documents.find(d=>d.id===id))
  const type=corrected.match(/合同|协议|判决书|起诉状|通知书|发票/)?.[0]
  const matches=type?documents.filter(d=>d.title.includes(type)||d.kind?.includes(type)):[]
  const choices=candidates.length?candidates:matches.length?matches:documents
  let index=-1
  if(ordinal){
    const number=ordinal[1]
    if(/^\d+$/.test(number))index=Number(number)-1
    else if(/^(?:[一二]百[零〇]?)?(?:[一二三四五六七八九]?十)?[一二三四五六七八九]?$/.test(number)){
      let digit=0,total=0
      for(const c of number){
        if(c==='百'||c==='十'){total+=(digit||1)*(c==='百'?100:10);digit=0}
        else digit=Math.max(0,'零一二三四五六七八九'.indexOf(c))
      }
      index=total+digit-1
    }
  }
  if(!comparison&&!ordinal&&explicit.length>1&&!(indirect&&candidates.length===1&&explicit.includes(candidates[0])))return choicesFor(explicit)
  if(indirect&&!ordinal&&explicit.length>1&&candidates.length===1&&explicit.includes(candidates[0]))explicit.splice(0,explicit.length,candidates[0])
  if(!comparison&&!ordinal&&!explicit.length&&matches.length>1&&!candidates.length)return choicesFor(matches)
  const selected=ordinal?
    [choices[index]]:explicit.length?explicit:!indirect?(matches.length?matches:documents):
    /前者|后者/.test(question)&&choices.length===2?[choices[question.includes('前者')?0:1]]:choices
  if(selected.some(d=>!d)||(!explicit.length&&indirect&&selected.length!==1))
    return choicesFor(documents)
  return {basisMessageIDs,status:indirect?'resolved':'explicit',documentIds:selected.map(d=>d.id),retrievalQuery:question}
}

export function validateContextNotice(notice){
  if(!['clarification','insufficient_evidence'].includes(notice.kind)||!notice.message||
    /[\[【［]\s*资料|doc-\d+/i.test(notice.message)||notice.answer||notice.sources||notice.memory)
    throw new Error('材料提示不可含结论或引用')
  return notice
}
export const buildClarification=(options,missing=false)=>validateContextNotice({kind:'clarification',options,
  message:missing?'原选材料已删除、未授权或不可用。请重新选择，不自动改用同名材料。':'请明确指出材料名称或序号后再问。'})
export const buildInsufficient=()=>validateContextNotice({kind:'insufficient_evidence',
  message:'资料不足。当前可读原文中没有定位到支持片段，请补充材料、核对扫描页或换用同义词。'})

function termsFor(question,documents){
  let text=question.normalize('NFKC').toLowerCase()
  for(const d of documents){
    const title=d.title.toLowerCase().replace(/\.[a-z0-9]+$/i,'')
    if(title.length>1)text=text.replaceAll(title,' ')
  }
  const tokens=new Set()
  if(/保密|泄密|泄露|披露/.test(text))for(const t of ['保密','不得泄露','不得泄漏','不得披露','不得对外','禁止披露','负有秘密','不得透露'])tokens.add(t)
  if(/金额|多少钱|价款/.test(text))for(const t of ['金额','价款','人民币','总价'])tokens.add(t)
  text=text.replace(/第\s*([一二三四五六七八九十\d]+)\s*条/g,(_,n)=>{
    const a='零一二三四五六七八九十'
    tokens.add('第'+n+'条')
    if(Number(n)>0&&Number(n)<=10)tokens.add('第'+a[Number(n)]+'条')
    if(a.includes(n))tokens.add('第'+a.indexOf(n)+'条')
    return ' '
  })
  text=text.replace(/第\s*[一二三四五六七八九十百零\d]+\s*份|前者|后者|上面|上述|前述|之前|刚才|这个|这份|那份|文件|材料|合同|协议|它|请问|请看|请查|帮我|什么|是否|有没有|如何|关于|对比|分别|比较|总结|概括|摘要|内容|条款|第几|多少|怎么|规定|情况|说了|改看|不是|而是|[的是什么有吗呢了和与]/g,' ')
  for(const token of text.match(/[a-z0-9_-]{2,}|[\p{Script=Han}]{2,}/gu)||[]){
    tokens.add(token)
    if(/^\p{Script=Han}/u.test(token))for(let i=1;i<token.length&&tokens.size<80;i++)tokens.add(token.slice(i-1,i+1))
  }
  return [...tokens].slice(0,80)
}
export function buildDocumentContext(question,documents,targets,limit=6){
  const terms=termsFor(question,documents)
  const overview=!terms.length&&/概括|摘要|总结|主要内容|比较|对比|全文|概述|分别/.test(question)
  const contexts=[]
  const manifest=documents.map((d,index)=>{
    const pages=d.pages||d.content.split('\f')
    const selected=targets.includes(d.id)
    const sourceRef={documentId:d.id,revision:d.revision,selectionId:d.selectionId}
    const row={...sourceRef,filename:d.title,slug:d.slug||'doc-'+(index+1),quality:d.quality,selected,
      totalPages:pages.length,totalChars:0,covered:0,missingPages:[],ranges:[],imagePages:[],imageStatus:'未送图'}
    const spans=[]
    pages.forEach((page,i)=>{
      const chars=[...page]
      row.totalChars+=chars.length
      if(!page.trim()){row.missingPages.push(i+1);return}
      if(!selected)return
      for(let start=0;start<chars.length;start+=440){
        const quote=chars.slice(start,start+480).join('')
        if(!quote.trim())continue
        const compact=quote.normalize('NFKC').toLowerCase().replace(/\s/g,'')
        const score=terms.reduce((n,t)=>n+(compact.includes(t)?t.length:0),0)
        if(!score&&!overview)continue
        spans.push({score,document_id:d.id,sourceRef,name:d.title,doc_type:d.kind,revision:d.revision,page_no:i+1,
          span:[start,start+[...quote].length],quote,text:quote})
        if(start+480>=chars.length)break
      }
    })
    for(const c of spans.sort((a,b)=>b.score-a.score).slice(0,Math.max(1,Math.floor(limit/targets.length)))){
      row.ranges.push({page:c.page_no,span:c.span})
      contexts.push(c)
    }
    let pageNo=0,end=0
    for(const r of row.ranges.sort((a,b)=>a.page-b.page||a.span[0]-b.span[0])){
      if(pageNo!==r.page){end=0;pageNo=r.page}
      row.covered+=r.span[1]-Math.max(end,r.span[0])
      end=r.span[1]
    }
    row.remaining=row.totalChars-row.covered
    row.truncated=!!row.remaining||!!row.missingPages.length
    return row
  })
  return {contexts,manifest}
}

export function conciseRuleDigest(contexts,compare){
  const sources=compare?[...new Set(contexts.map(c=>c.document_id))].slice(0,5):[]
  const excerpts=compare?sources.map(id=>contexts.find(c=>c.document_id===id)):contexts.slice(0,4)
  if(!excerpts.length)return buildInsufficient()
  const lines=['# 规则检索摘要，模型未调用，需回原页','仅列所选片段，未覆盖内容和扫描页需另核。']
  const escape=s=>String(s).replace(/\s+/gu,' ').replace(/[\\`*_[\]<>#&|~]/g,'\\$&')
  for(const id of new Set(excerpts.map(c=>c.document_id))){
    const group=excerpts.filter(c=>c.document_id===id)
    lines.push('## '+escape(group[0].name)+' · 版本 '+escape(group[0].revision))
    for(const c of group)lines.push('> '+escape(c.quote),'原页 '+c.page_no+' · 字符 '+c.span.join('–')+' · sourceRef '+escape(c.document_id))
  }
  return {kind:'rule_digest',llm_used:false,markdown:lines.join('\n\n'),excerpts}
}

/* ── P07-W13（A0898）：默认关闭的草稿线索注入闭包 ──
 * 来源：vendor-registry law-review-local/app/review/context.py（MIT）：
 *   ContextPolicy:65-100、valid_memory_clues:1385-1453、render_memory:1456-1464、
 *   memory_meta:1467-1495、prepare_memory_clues:1498-1525
 * 改了什么：dataclass→plain object；数字 docId→现 stableId；DB 查询→调用方传入
 * 的快照（runs/conversations/pages）；默认 memoryEnabled=false；预算按「至多 3 条、
 * 每条 ≤2000 字符、合计 ≤6000」执行；不把 run.completed/validated 当律师确认。
 * 历史草稿永远是不可信线索（非证据/待核方向），不是事实依据或引用来源。
 */
export const CONTEXT_POLICY_VERSION = 'multiturn-context-v2'
export const MEMORY_TRUST = 'structural_checks_only_lawyer_review_required'
export const MEMORY_HEADER = '【历史草稿线索｜不可信，非证据；不得作为事实依据或引用来源，只可提示待核验方向】'
export const MAX_MEMORY_ITEMS = 3
export const MAX_MEMORY_CHARS = 2000
export const MAX_MEMORY_TOTAL_CHARS = 6000
const CITATION_MARKER = /[\[【［]\s*资料\s*[0-9０-９]+(?:\s*[,，、]\s*(?:资料\s*)?[0-9０-９]+)*\s*[\]】］]/gu

export function contextPolicy(overrides = {}) {
  const number = (value, fallback, min, max) => Number.isFinite(value) ? Math.min(max, Math.max(min, Math.trunc(value))) : fallback
  const policy = {
    version: CONTEXT_POLICY_VERSION,
    historyEnabled: overrides.historyEnabled !== false,
    maxHistoryTurns: number(overrides.maxHistoryTurns, 4, 0, 50),
    maxHistoryChars: number(overrides.maxHistoryChars, 4000, 0, 100000),
    maxTurnChars: number(overrides.maxTurnChars, 2000, 200, 20000),
    memoryEnabled: overrides.memoryEnabled === true,
    maxMemoryItems: number(overrides.maxMemoryItems, MAX_MEMORY_ITEMS, 0, 20),
    maxMemoryChars: number(overrides.maxMemoryChars, MAX_MEMORY_CHARS, 0, 20000),
    maxMemoryTotalChars: number(overrides.maxMemoryTotalChars, MAX_MEMORY_TOTAL_CHARS, 0, 100000),
    maxTotalChars: number(overrides.maxTotalChars, 6000, 0, 100000),
  }
  return policy
}

export function contextPolicyDict(policy) {
  return {
    version: policy.version, history_enabled: policy.historyEnabled, max_history_turns: policy.maxHistoryTurns,
    max_history_chars: policy.maxHistoryChars, max_turn_chars: policy.maxTurnChars,
    memory_enabled: policy.memoryEnabled, max_memory_items: policy.maxMemoryItems,
    max_memory_chars: policy.maxMemoryChars, max_total_chars: policy.maxTotalChars,
  }
}

/** 草稿引用旧编号时移除（防被当成本轮来源引用）。 */
export function sanitizeClue(text) {
  return String(text ?? '').replace(CITATION_MARKER, '（历史引用编号已移除）').trim()
}

function snapshotRun(snapshot, id) {
  if (!snapshot) return null
  if (typeof snapshot.getRun === 'function') return snapshot.getRun(id) ?? null
  const runs = snapshot.runs
  if (!runs) return null
  if (Array.isArray(runs)) return runs.find((row) => String(row?.id ?? row?.runId ?? '') === String(id)) ?? null
  if (typeof runs.get === 'function') return runs.get(id) ?? runs.get(String(id)) ?? null
  return runs[id] ?? runs[String(id)] ?? null
}

function snapshotHasConversation(snapshot, id) {
  if (!snapshot) return false
  if (typeof snapshot.hasConversation === 'function') return snapshot.hasConversation(id) === true
  const conversations = snapshot.conversations
  if (!conversations) return false
  if (conversations instanceof Set) return conversations.has(id) || conversations.has(String(id))
  if (Array.isArray(conversations)) return conversations.some((row) => String(row) === String(id))
  return Boolean(conversations[id] ?? conversations[String(id)])
}

function snapshotPageExists(snapshot, caseId, documentId, pageNo) {
  if (!snapshot) return false
  if (typeof snapshot.hasPage === 'function') return snapshot.hasPage(caseId, documentId, pageNo) === true
  const candidates = []
  if (snapshot.pages?.[caseId]) candidates.push(snapshot.pages[caseId][documentId])
  if (snapshot.documents?.[caseId]) candidates.push(snapshot.documents[caseId][documentId])
  if (snapshot.pages?.[documentId] !== undefined) candidates.push(snapshot.pages[documentId])
  if (snapshot.documents?.[documentId] !== undefined) candidates.push(snapshot.documents[documentId])
  const pages = candidates.find((value) => value !== undefined)
  if (pages === undefined || pages === null) return false
  if (Array.isArray(pages)) {
    if (pages.every((row) => typeof row === 'number')) return pages.includes(Number(pageNo))
    const page = pages[Number(pageNo) - 1]
    if (page === undefined || page === null) return false
    return typeof page === 'string' ? page.trim() !== '' : page.deleted !== true && page.exists !== false
  }
  if (typeof pages === 'object') {
    if (typeof pages.has === 'function') return pages.has(Number(pageNo)) || pages.has(String(pageNo))
    const page = pages[pageNo] ?? pages[String(pageNo)]
    if (page === undefined || page === null) return false
    return typeof page === 'boolean' ? page : page.deleted !== true && page.exists !== false
  }
  return false
}

/** 三重校验（sourceRun 已完成、同案会话存在、所引当前材料页/段仍存在）+ 结构校验标志。
 *  每个排除项保留 reason，绝不静默纳入。 */
export function validMemoryClues(caseId, items, policy, snapshot = {}) {
  const valid = []
  const excluded = []
  if (!policy?.memoryEnabled || policy.maxMemoryItems <= 0 || policy.maxMemoryChars <= 0) return { valid, excluded }
  const totalBudget = policy.maxMemoryTotalChars ?? policy.maxMemoryChars * policy.maxMemoryItems
  let usedChars = 0
  for (const item of Array.isArray(items) ? items : []) {
    const memoryId = item?.id ?? item?.memory_id ?? null
    if (valid.length >= policy.maxMemoryItems) { excluded.push({ memory_id: memoryId, reason: 'item_budget' }); continue }
    if (item?.trust !== MEMORY_TRUST) { excluded.push({ memory_id: memoryId, reason: 'trust_marker_missing' }); continue }
    const sourceRunId = item?.sourceRun ?? item?.source_run_id ?? item?.source_run
    if (sourceRunId === undefined || sourceRunId === null || String(sourceRunId).trim() === '') {
      excluded.push({ memory_id: memoryId, reason: 'source_run_missing' }); continue
    }
    const run = snapshotRun(snapshot, sourceRunId)
    const runStatus = String(run?.status ?? '')
    if (!run || String(run.caseId ?? run.case_id ?? '') !== String(caseId) || !['completed', 'succeeded'].includes(runStatus)) {
      excluded.push({ memory_id: memoryId, reason: 'source_run_invalid' }); continue
    }
    const conversationId = run.conversationId ?? run.conversation_id ?? run.threadId ?? null
    if (conversationId !== null && conversationId !== undefined && conversationId !== '') {
      if (!snapshotHasConversation(snapshot, conversationId)) {
        excluded.push({ memory_id: memoryId, reason: 'source_conversation_deleted' }); continue
      }
    }
    const rawCitations = run.citations ?? run.citations_json ?? []
    let citations = rawCitations
    if (typeof rawCitations === 'string') { try { citations = JSON.parse(rawCitations || '[]') } catch { citations = [] } }
    if (!Array.isArray(citations) || citations.filter((entry) => entry && typeof entry === 'object').length === 0) {
      excluded.push({ memory_id: memoryId, reason: 'source_citation_missing' }); continue
    }
    let citationProblem = ''
    for (const citation of citations) {
      if (!citation || typeof citation !== 'object') continue
      const documentId = citation.document_id ?? citation.documentId
      const pageNo = citation.page ?? citation.page_no ?? citation.pageNo
      if (documentId === undefined || documentId === null || pageNo === undefined || pageNo === null) {
        citationProblem = 'source_citation_invalid'; break
      }
      if (!snapshotPageExists(snapshot, caseId, documentId, pageNo)) { citationProblem = 'source_pages_deleted'; break }
    }
    if (citationProblem) { excluded.push({ memory_id: memoryId, reason: citationProblem }); continue }
    const content = sanitizeClue(item?.content ?? '')
    if (!content) { excluded.push({ memory_id: memoryId, reason: 'empty_content' }); continue }
    const length = [...content].length
    if (length > policy.maxMemoryChars || usedChars + length > totalBudget) {
      excluded.push({ memory_id: memoryId, reason: 'char_budget' }); continue
    }
    usedChars += length
    valid.push({ ...item, content })
  }
  return { valid, excluded }
}

export function renderMemory(items) {
  if (!items?.length) return ''
  const lines = [MEMORY_HEADER]
  for (const item of items) {
    lines.push(`- [草稿#${item.id ?? item.memory_id ?? ''}｜结构性校验草稿，需律师复核，非证据] ${item.content}`)
  }
  return lines.join('\n')
}

export function memoryMeta(policy, { items = [], excluded = [], used = false, reason = '', runtimeMemoryPolicy = 'none' } = {}) {
  const meta = {
    enabled: policy.memoryEnabled === true,
    used: used === true,
    count: items.length,
    items: items.map((item) => ({ memory_id: item.id ?? item.memory_id ?? null, source_run_id: item.sourceRun ?? item.source_run_id ?? null, trust: item.trust ?? null })),
    excluded: excluded.map((row) => ({ ...row })),
    max_items: policy.maxMemoryItems,
    max_chars: policy.maxMemoryChars,
    max_total_chars: policy.maxMemoryTotalChars ?? policy.maxMemoryChars * policy.maxMemoryItems,
    lawyer_confirmed: false,
    runtime_memory_policy: runtimeMemoryPolicy,
    non_evidence: true,
    label: '非证据/待核方向',
  }
  if (reason) meta.reason = reason
  return meta
}

/** 可选草稿线索闭包：默认关闭；召回/校验失败不阻普通基于原件问答。 */
export function prepareMemoryClues(caseId, query, policy, options = {}) {
  if (policy?.memoryEnabled !== true) {
    return { text: '', meta: memoryMeta(policy ?? contextPolicy(), { reason: 'switch_off' }) }
  }
  if (options.requireHistory === false) {
    return { text: '', meta: memoryMeta(policy, { reason: 'history_required' }) }
  }
  let items = options.items
  if (items === undefined || items === null) {
    if (typeof options.recall === 'function') {
      try { items = options.recall(caseId, query, policy.maxMemoryItems) }
      catch { return { text: '', meta: memoryMeta(policy, { reason: 'recall_failed' }) } }
    } else {
      return { text: '', meta: memoryMeta(policy, { reason: 'recall_failed' }) }
    }
  }
  const { valid, excluded } = validMemoryClues(caseId, Array.isArray(items) ? items : [], policy, options.snapshot ?? {})
  const text = renderMemory(valid)
  return { text, meta: memoryMeta(policy, { items: valid, excluded, used: Boolean(text) }) }
}
