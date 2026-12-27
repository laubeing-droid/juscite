/** Clean-room deterministic drafting. Input facts are never converted into legal certification. */
export const KINDS={disclosure:'技术交底',application:'申请文件',response:'审查答复'}
export const TYPES={invention:'发明',utility:'实用新型',design:'外观设计'}
export const FIELDS={technicalField:'技术领域',background:'背景技术',problem:'待解决问题',solution:'技术方案',effects:'技术效果',embodiments:'具体实施方式',drawings:'附图说明',applicant:'申请人',inventors:'发明人',abstract:'摘要',notice:'审查意见原文'}
export const invalid=message=>Object.assign(new Error(message),{code:'invalid_request',status:400})
export const object=value=>{if(!value||typeof value!=='object'||Array.isArray(value))throw invalid('请提供对象');return value}
export const text=(value,label,required=false)=>{if(value===undefined&&!required)return '';if(typeof value!=='string'||(required&&!value.trim()))throw invalid(label+'须为'+(required?'非空':'')+'文本');return value.trim()}
export const date=(value,label)=>{const s=text(value,label);if(s&&(!/^\d{4}-\d{2}-\d{2}$/.test(s)||!Number.isFinite(Date.parse(s+'T00:00:00Z'))||new Date(s+'T00:00:00Z').toISOString().slice(0,10)!==s))throw invalid(label+'不是有效日期');return s}
const list=(value,label)=>{if(value===undefined)return[];if(!Array.isArray(value))throw invalid(label+'须为数组');return value}
export function normalizeDraft(raw){
  const value=object(raw),input={}
  for(const key of Object.keys(FIELDS))input[key]=text(value[key],FIELDS[key])
  const seen=new Set();input.sources=list(value.sources,'资料来源').map(raw=>{const row=object(raw),id=text(row.id,'来源ID',true);if(seen.has(id))throw invalid('来源ID重复');seen.add(id);return{id,title:text(row.title,'来源名称',true),text:text(row.text,'来源原文',true),url:text(row.url,'来源链接')}})
  const support=(value)=>list(value,'支持引文').map(raw=>{const row=object(raw);return{sourceId:text(row.sourceId,'支持来源ID',true),quote:text(row.quote,'支持引文',true)}})
  input.claims=list(value.claims,'权利要求').map(raw=>{const row=object(raw);if(!Number.isSafeInteger(row.number)||row.number<1)throw invalid('权利要求编号须为正整数');return{number:row.number,text:text(row.text,'权利要求',true),refs:list(row.refs,'引用编号').map(n=>{if(!Number.isSafeInteger(n)||n<1)throw invalid('引用编号须为正整数');return n}),support:support(row.support)}})
  const responses=new Set();input.responses=list(value.responses,'答复意见').map(raw=>{const row=object(raw),id=text(row.id,'答复ID',true);if(responses.has(id))throw invalid('答复ID重复');responses.add(id);return{id,objection:text(row.objection,'意见原文',true),position:text(row.position,'人工答复立场',true),support:support(row.support)}})
  return input
}
export function auditClaims(input){
  const findings=[],add=(code,subject,message)=>findings.push({code,subject,message}),claims=input.claims,numbers=new Set(claims.map(c=>c.number))
  const support=(items,subject)=>{if(!items.length)add('support_missing',subject,'尚未登记逐字支持引文，不判断说明书支持程度');for(const ref of items){const source=input.sources.find(s=>s.id===ref.sourceId);if(!source||!source.text.includes(ref.quote))add('quote_mismatch',subject,'支持引文未逐字存在于指定来源：'+ref.sourceId)}}
  claims.forEach((claim,index)=>{const subject='claim:'+claim.number;if(claim.number!==index+1||claims.filter(c=>c.number===claim.number).length!==1)add('claim_sequence',subject,'权利要求须按1起连续且不重复编号');if(new Set(claim.refs).size!==claim.refs.length||claim.refs.some(n=>n>=claim.number||!numbers.has(n)))add('reference_invalid',subject,'引用须指向已存在的在前权利要求且不得重复');if(claim.refs.length>1&&claim.refs.some(n=>claims.find(c=>c.number===n)?.refs.length>1))add('multiple_dependency',subject,'多项引用涉及另一多项从属要求，请专业复核');support(claim.support,subject)})
  input.responses.forEach(row=>{if(!input.notice.includes(row.objection))add('objection_mismatch','response:'+row.id,'意见摘录不在登记的审查意见原文中');support(row.support,'response:'+row.id)})
  return{mode:'deterministic',legalStatus:'UNKNOWN',semanticSupport:'NOT_EVALUATED',claims:claims.length,responses:input.responses.length,findings,mechanicalPass:!findings.length}
}
export function renderDraft({kind,patentType,title,input:raw}){
  if(!KINDS[kind]||!TYPES[patentType])throw invalid('草稿类型或专利类型无效')
  title=text(title,'专利名称',true);const input=normalizeDraft(raw),report=auditClaims(input),missing=[]
  if(kind==='application'&&(patentType==='design'?(!input.solution||!input.drawings):(!input.solution||!input.embodiments||!input.claims.length)))throw invalid('申请草稿缺少技术方案、实施方式/附图或权利要求；请先保留交底并补齐材料，不空写主文件')
  if(kind==='response'&&(!input.notice||!input.responses.length))throw invalid('审查答复需实际意见原文和人工答复立场，不生成空答复')
  const need=keys=>keys.forEach(key=>{if(!input[key])missing.push(FIELDS[key])})
  if(kind==='disclosure')need(patentType==='design'?['problem','solution','drawings']:['technicalField','background','problem','solution','effects','embodiments'])
  if(kind==='application'){if(patentType==='design')need(['solution','drawings']);else{need(['solution','embodiments','abstract']);if(!input.claims.length)missing.push('权利要求')}need(['applicant','inventors'])}
  if(kind==='response'){need(['notice']);if(!input.responses.length)missing.push('人工答复意见')}
  const supported=Object.keys(FIELDS).filter(key=>input[key]);if(!supported.length&&!input.claims.length&&!input.responses.length)throw invalid('未提供技术或审查材料，不生成空白专利草稿')
  const section=(key)=>'## '+FIELDS[key]+'\n\n'+(input[key]||'【待补充，不作事实推定】')
  const quote=refs=>refs.length?refs.map(ref=>'- 来源 '+ref.sourceId+'：'+ref.quote).join('\n'):'【支持依据待补充】'
  const claims='# 权利要求书\n\n'+(input.claims.map(c=>c.number+'. '+c.text+'\n\n'+quote(c.support)).join('\n\n')||'【尚未登记权利要求】')
  let body='# '+title+' · '+KINDS[kind]+'草稿\n\n专利类型：'+TYPES[patentType]+'。仅按登记材料编排，尚未确认可专利性、保护范围、法律效力或可直接提交。\n\n'
  if(kind==='disclosure')body+=['technicalField','background','problem','solution','effects','embodiments','drawings'].map(section).join('\n\n')
  else if(kind==='application')body+=patentType==='design'?'# 外观设计材料\n\n'+section('solution')+'\n\n'+section('drawings')+'\n\n图片/照片原件仍须人工核对，本草稿不生成或冒充正式附图。':claims+'\n\n# 说明书\n\n'+['technicalField','background','problem','solution','effects','embodiments','drawings'].map(section).join('\n\n')+'\n\n# 说明书摘要\n\n'+(input.abstract||'【待补充】')+'\n\n# 附图材料清单\n\n'+(input.drawings||'【是否需要附图及原件尚待人核】')
  else body+=section('notice')+'\n\n'+input.responses.map((r,index)=>'## 意见 '+(index+1)+'\n\n登记原文：'+r.objection+'\n\n人工答复立场：'+r.position+'\n\n'+quote(r.support)).join('\n\n')+'\n\n答复期限以实际通知和适用规则另行确认；未在此计算或登记法律期限。'
  body+='\n\n# 人工核对清单\n\n'+(missing.length?missing.map(s=>'- 待补充：'+s).join('\n'):'- 已登记所列材料，仍须专业复核。')+'\n'+report.findings.map(f=>'- '+f.subject+'：'+f.message).join('\n')+'\n\n# 登记来源\n\n'+(input.sources.map(s=>'- '+s.id+' · '+s.title+(s.url?' · '+s.url:'')).join('\n')||'【尚未登记来源】')+'\n'
  return{kind,patentType,title,input,body,report:{...report,missing,readyForHumanReview:missing.length===0&&report.mechanicalPass,officialSubmissionReady:false}}
}
