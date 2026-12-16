import {bindQuote} from './selected-materials.js'
import {revisionKey} from './extract.mjs'
import {recommendIntent} from './sessions.js'
const limitations=new Set('cancelled partial_coverage source_insufficient source_conflict generation_failed generation_timeout generation_interrupted index_failed generation_parse_failed coverage_mapping_incomplete case_mismatch unvalidated_conclusion insufficient_information coverage_evaluation_incomplete'.split(' '))
const actions=new Set('view_source ask_clarification open_material view_case_overview retry save_draft'.split(' '))
const array=v=>Array.isArray(v)?v:[]
const str=v=>typeof v==='string'?v:''
export function parseAnswer(text,legacy){
  let parsed,structured=false
  if(/^\s*(?:[\[{]|[^\S\n]*\x60{3})/.test(text)){
    structured=true
    try{parsed=JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*/,'').replace(/\s*\x60{3}$/,''))}
    catch{return {status:'unparsed',answerMarkdown:text}}
    if(!str(parsed?.answerMarkdown).trim())return {status:'unparsed',answerMarkdown:text}
  }else parsed={answerMarkdown:text,citations:legacy}
  const appendix={}
  for(const key of ['timeline','evidenceBoard','riskLedger','elementGrid','caseRefs']){
    const data=parsed.structuredAppendix?.[key]
    if(data&&typeof data==='object'&&Object.values(data).some(x=>Array.isArray(x)&&x.length))appendix[key]=data
  }
  return {
    status:structured?'structured':'plain',
    answerMarkdown:parsed.answerMarkdown,
    citations:array(parsed.citations).map((row,i)=>({marker:str(row?.marker)||'['+(i+1)+']',sourceId:str(row?.sourceId),refId:str(row?.refId),snippet:str(row?.snippet)})),
    claims:array(parsed.claims).filter(r=>str(r?.text)).map(r=>({text:r.text,layer:['fact','inference','risk','suggestion'].includes(r.layer)?r.layer:'inference',
      supportingCitationIds:array(r.supportingCitationIds).filter(x=>typeof x==='string')})),
    limitations:array(parsed.limitations).filter(r=>limitations.has(r?.code)).map(r=>({code:r.code,message:str(r.message)||r.code})),
    suggestedActions:array(parsed.suggestedActions).filter(r=>actions.has(r?.code)).map(r=>({code:r.code,label:str(r.label)||r.code})),
    uiSpec:parsed.uiSpec&&typeof parsed.uiSpec==='object'&&!Array.isArray(parsed.uiSpec)?parsed.uiSpec:undefined,
    structuredAppendix:appendix
  }
}

export function mountAnswerEnvelopes({route,sessions,materials}){
  const db=sessions.db
  db.exec('CREATE TABLE IF NOT EXISTS answer_envelopes(thread TEXT,turn TEXT,message TEXT,version TEXT,caseId TEXT,metadata TEXT,PRIMARY KEY(thread,turn,message,version,caseId))')
  route('/sessions/envelopes',async s=>{
    const answers=[]
    const quotes=db.prepare('SELECT * FROM workspace_quotes WHERE thread=? AND caseId=?').all(s.threadId,s.caseId)
    const frozen=new Set()
    for(const turn of s.thread.turns){
      if(turn.background)continue
      let lastUserText=''
      for(const item of turn.items){
        if(item.background)continue
        if(item.kind==='user_message'){
          lastUserText=str(item.text)
          for(const match of str(item.text).matchAll(/【选区:([0-9a-f-]{36})】/g)){
            const q=quotes.find(row=>row.refId===match[1])
            if(q&&bindQuote(db,q,item))frozen.add(q.refId)
          }
          continue
        }
        if(item.kind!=='assistant_text')continue
        const raw=str(item.text),version=revisionKey(Buffer.from(raw))
        const header={messageId:item.id,turnId:turn.id,turnStatus:turn.status,version}
        if(turn.status!=='completed'||['cancelled','failed'].includes(item.status)){
          answers.push({...header,status:'incomplete',answerMarkdown:raw});continue
        }
        const {answerMarkdown,...meta}=parseAnswer(raw,item.citations)
        const ids=[s.threadId,turn.id,item.id,version,s.caseId]
        const prior=db.prepare('SELECT metadata FROM answer_envelopes WHERE thread=? AND turn=? AND message=? AND version=? AND caseId=?').get(...ids)
        let result=prior?JSON.parse(prior.metadata):meta
        // K0116：法条检索意图门只作可选建议（写入回复元数据 suggest），不强拉检索。
        const suggestion=recommendIntent(lastUserText)
        if(suggestion&&!result.suggest)result.suggest=suggestion
        if(!prior){
          const bound=new Set()
          for(const c of result.citations||[]){
            const rows=quotes.filter(q=>frozen.has(q.refId)&&(q.refId===c.refId||!c.refId&&(q.refId===c.sourceId||q.selectionId===c.sourceId)))
            const q=rows.length===1?rows[0]:null
            const valid=q&&(!c.sourceId||[q.refId,q.selectionId,JSON.parse(q.anchor).sourceId].includes(c.sourceId))&&
              (!c.snippet||q.text.includes(c.snippet))&&/^\[[1-9]\d*\]$/.test(c.marker)&&answerMarkdown.includes(c.marker)&&
              result.citations.filter(other=>other.marker===c.marker).length===1
            c.binding=valid?'quoted':'unverified'
            c.refId=valid?q.refId:null
            if(valid)bound.add(c.sourceId)
          }
          for(const claim of result.claims||[])claim.support=claim.supportingCitationIds.length&&claim.supportingCitationIds.every(id=>bound.has(id))?'有引用，需复核':'依据不足'
          db.prepare('INSERT INTO answer_envelopes VALUES(?,?,?,?,?,?)').run(...ids,JSON.stringify(result))
        }
        for(const c of result.citations||[]){
          if(!c.refId)continue
          const q=quotes.find(r=>r.refId===c.refId)
          if(!q||!frozen.has(c.refId)){c.binding='unverified';c.refId=null;continue}
          c.text=q.text;c.anchor=JSON.parse(q.anchor);c.sourceRevision=q.sourceRevision
        }
        answers.push({...header,...result,answerMarkdown})
      }
    }
    return {answers}
  })
}

