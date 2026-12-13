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
