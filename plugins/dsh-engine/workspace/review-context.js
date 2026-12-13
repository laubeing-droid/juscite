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
  const explicit=documents.filter(d=>d.title&&question.includes(d.title))
  const ordinal=question.normalize('NFKC').match(/第\s*([零〇一二三四五六七八九十百\d]+)\s*份/)
  const indirect=!!ordinal||/它|其(?:中|的)|上面|上述|前述|上次|上一|这份|那份|该份|刚才|前者|后者|不是.*是/.test(question)
  const prior=history.turns.findLast(t=>t.sources.length)?.sources??[]
  const candidates=[...new Set(prior.map(s=>s.id))].map(id=>documents.find(d=>d.id===id))
  const choices=candidates.length?candidates:documents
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
  const selected=explicit.length?explicit:!indirect?documents:ordinal?
    [choices[index]]:
    /前者|后者/.test(question)&&choices.length===2?[choices[question.includes('前者')?0:1]]:choices
  if(selected.some(d=>!d)||(!explicit.length&&indirect&&selected.length!==1))
    return {status:'needs_clarification',options:documents.map(({id,title})=>({id,title}))}
  return {status:indirect?'resolved':'explicit',documentIds:selected.map(d=>d.id),retrievalQuery:question}
}
