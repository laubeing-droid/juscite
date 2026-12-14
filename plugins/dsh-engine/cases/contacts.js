/** Full profiles extend client; case links extend case_parties. Names never merge identities.
 * 来源：产品仓 juscite plugins/dsh-engine/cases/contacts.js（absorb 副本基线，自家代码 modify_existing）；
 * P13-W18 改了什么：新增 POST /clients/parse-preview（文本解析预览，纯函数不落库）与
 * POST /clients/email-check（邮箱归一化重复提示）两个 route，及内部纯函数
 * parsePartyBlocks/idTypeOf/entityTypeOf/normalizeEmailHint/usedByOtherEmail；不改 export/CSV 与筛选逻辑。
 */
import {NamedApiError} from './index.js'
import {CLIENT_PROFILE_FIELDS,ROLE_LABEL,ROLES} from './registry.js'
const invalid=message=>new NamedApiError('validation_error',message,400)
export function mountContacts(ctx,{cases,clients}) {
  const missing=()=>new NamedApiError('not_found','当事人档案不存在',404)
  const {access}=cases
  async function scope(request,permission='view'){
    const query=new URL(request.url).searchParams
    if(query.getAll('caseId').length>1||query.getAll('id').length>1)throw invalid('请只指定一个案件和主体')
    const id=query.get('caseId')
    if(id===null&&!access.team)return null
    const state=access.state(),actor=state.actor
    let ids
    if(id!==null){
      await access.must(id,permission)
      ids=new Set([id])
    }else{
      ids=await access.visibleCaseIds(actor)
      if(permission==='export')for(const key of ids)if(!await access.canAccessCase(actor,key,'export'))ids.delete(key)
    }
    state.visible=ids
    const parties=cases.db.prepare("SELECT DISTINCT case_id,client_id FROM case_parties WHERE client_id<>''").all()
    return {ids,clients:new Set(parties.filter(r=>ids.has(r.case_id)).map(r=>r.client_id))}
  }
  const get=id=>{const row=clients.get(String(id??''));if(!row)throw new NamedApiError('not_found','当事人档案不存在',404);return row}
  const list=(query,allowed)=>{
    const id=query.get('id')
    if(id!==null&&(!id||allowed&&!allowed.clients.has(id)||!clients.get(id)))throw missing()
    const q=(query.get('q')||'').toLocaleLowerCase(),category=query.get('category')||'',entity=query.get('entityType')||''
    for(const [key,value]of [['category',category],['entityType',entity]])if(value&&!Object.hasOwn(CLIENT_PROFILE_FIELDS.find(field=>field.key===key).options,value))throw invalid('档案筛选条件无效')
    return clients.db.prepare('SELECT id FROM client ORDER BY updated_at DESC,id').all().filter(row=>(id===null||id===row.id)&&(!allowed||allowed.clients.has(row.id))).map(row=>get(row.id)).filter(row=>(!category||(row.profile.category||'unknown')===category)&&(!entity||(row.profile.entityType||'unknown')===entity)&&(!q||[row.name,row.contact,row.note,...Object.values(row.profile)].some(value=>String(value||'').toLocaleLowerCase().includes(q))))
  }
  const detail=(id,allowed)=>{
    if(!id||allowed&&!allowed.clients.has(id))throw missing()
    const client=get(id),parties=cases.db.prepare('SELECT id,case_id,role,name FROM case_parties WHERE client_id=? ORDER BY created_at,id').all(client.id)
    const linked=parties.filter(p=>!allowed||allowed.ids.has(p.case_id)).map(party=>({partyId:party.id,role:party.role,nameAtRegistration:party.name,case:cases.get(party.case_id)}))
    const known=new Set(linked.map(row=>row.case?.id)),legacy=allowed?[]:cases.db.prepare(`SELECT DISTINCT c.id FROM cases c LEFT JOIN case_parties p ON p.case_id=c.id WHERE c.party=? OR (p.name=? AND p.client_id='') OR p.client_name=?`).all(client.name,client.name,client.name).filter(row=>!known.has(row.id)).map(row=>({case:cases.get(row.id),identityStatus:'UNKNOWN',basis:'仅历史名称匹配，未确认与此主体相同，不自动归入已关联案件'}))
    const histories=[]
    for(const [table,route,kind,date]of [['leads','case-leads','案源','registered_on'],['consultations','case-consultations','咨询','consulted_on'],['nonlit_projects','case-nonlit','非诉项目','started_on']]){
      if(!cases.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table))continue
      for(const row of cases.db.prepare(`SELECT * FROM ${table} WHERE client_id=? ORDER BY created_at DESC,id`).all(client.id))if(!allowed||allowed.ids.has(row.case_id))histories.push({id:row.id,title:row.title,kind,route,date:row[date],status:row.status,caseId:row.case_id})
    }
    return {client,links:linked,legacyCandidates:legacy,history:histories}
  }
  const route=(path,methods,handler)=>ctx.effect(()=>ctx.connection.fetch.register({path:'/api/juscite-cases/clients/'+path,methods,requestBody:'buffered',async fetch(request){
    try{if(request.signal.aborted)throw invalid('操作已取消，未保存');return Response.json({ok:true,...await access.asActor(request.signal,()=>handler(request))},{headers:{'cache-control':'no-store'}})}catch(error){return Response.json({ok:false,code:error.code||'internal_error',message:error.message},{status:error.status||500})}
  }}))
  route('meta',['GET','HEAD'],()=>({fields:CLIENT_PROFILE_FIELDS,roles:ROLE_LABEL}))
  route('profiles',['GET','HEAD'],async request=>{
    const q=new URL(request.url).searchParams,records=list(q,await scope(request)),page=Number(q.get('page')||1),pageSize=Number(q.get('pageSize')||50)
    if(!Number.isSafeInteger(page)||page<1||!Number.isSafeInteger(pageSize)||pageSize<1||pageSize>200)throw invalid('档案页码或每页数量无效')
    return{records:records.slice((page-1)*pageSize,page*pageSize),total:records.length,page,pageSize}
  })
  route('profile',['GET','HEAD'],async request=>detail(new URL(request.url).searchParams.get('id'),await scope(request)))
  route('link',['POST'],async request=>{
    let input;try{input=await request.json()}catch(error){if(error instanceof SyntaxError)throw invalid('JSON请求格式错误');throw error}
    if(!input||typeof input!=='object'||Array.isArray(input)||typeof input.clientId!=='string'||typeof input.caseId!=='string')throw invalid('关联须提供主体ID和案件ID')
    if(access.team){
      const permitted=await scope(request)
      if(!permitted.clients.has(input.clientId))throw missing()
      await access.must(input.caseId,'edit')
    }
    const client=get(input?.clientId),caseRow=cases.get(input?.caseId)
    if(!caseRow)throw invalid('关联案件不存在')
    if(!ROLES.includes(input.role))throw invalid('案件当事人身份无效')
    cases.db.exec('BEGIN IMMEDIATE')
    try{
      const prior=cases.listParties(caseRow.id).find(party=>party.clientId===client.id&&party.role===input.role)
      const party=prior||cases.addParty({caseId:caseRow.id,clientId:client.id,name:client.name,role:input.role,clientName:input.role==='CLIENT'?client.name:undefined})
      if(!prior)cases.appendAudit('client.case.link',party.id,{clientId:client.id,caseId:caseRow.id,role:party.role})
      const result={...detail(client.id,access.team?{ids:new Set([caseRow.id]),clients:new Set([client.id])}:null),party,created:!prior};cases.db.exec('COMMIT');return result
    }catch(error){cases.db.exec('ROLLBACK');throw error}
  })
  route('export',['GET','HEAD'],async request=>{
    const q=new URL(request.url).searchParams,format=q.get('format')||'csv',records=list(q,await scope(request,'export'))
    if(!['csv','json'].includes(format))throw invalid('导出格式须为csv或json')
    const header=['主体ID','姓名或名称','其他联系方式','备注',...CLIENT_PROFILE_FIELDS.map(field=>field.label),'版本','创建时间','更新时间']
    const cell=value=>{let text=String(value??'');if(/^[=+\-@\t\r]/.test(text))text="'"+text;return '"'+text.replaceAll('"','""')+'"'}
    const body=format==='json'?JSON.stringify(records,null,2):'\ufeff'+[header,...records.map(row=>[row.id,row.name,row.contact,row.note,...CLIENT_PROFILE_FIELDS.map(field=>row.profile[field.key]??''),row.revision,new Date(row.createdAt).toISOString(),new Date(row.updatedAt).toISOString()])].map(row=>row.map(cell).join(',')).join('\r\n')
    return{filename:'当事人档案.'+format,contentType:format==='csv'?'text/csv;charset=utf-8':'application/json;charset=utf-8',base64:Buffer.from(body,'utf8').toString('base64'),count:records.length,format}
  })
  // P13-W18（K0177）文本解析预览：纯函数、不落库、不调模型；残缺字段不补造不猜测。
  const parsePartyBlocks=text=>String(text).split(/\n\s*\n/).map(block=>block.trim()).filter(Boolean).map(block=>{
    const fields={}
    for(const line of block.split(/\r?\n/)){
      const match=/^(姓名|名称|电话|证件号|地址)\s*[:：]\s*(.*)$/.exec(line.trim())
      if(!match)continue
      const key={姓名:'name',名称:'name',电话:'phone',证件号:'idNumber',地址:'address'}[match[1]]
      if(fields[key]===undefined||fields[key]==='')fields[key]=match[2].trim()
    }
    return{block,fields}
  })
  const idTypeOf=value=>{
    if(/^\d{17}[\dXx]$/.test(value)||/^\d{18}$/.test(value)||/^\d{15}$/.test(value))return'id_number'
    if(/^\d{15}[0-9A-Z]{2}$/.test(value)||/^[0-9A-HJ-NPQRTUWXY]{2}\d{6}[0-9A-HJ-NPQRTUWXY]{10}$/.test(value))return'credit_code'
    return''
  }
  const entityTypeOf=name=>/公司|合伙|厂|中心|事务所/.test(name)?'organization':/公民|个人|自然人/.test(name)?'person':'unknown'
  route('parse-preview',['POST'],async request=>{
    let input;try{input=await request.json()}catch(error){if(error instanceof SyntaxError)throw invalid('JSON请求格式错误');throw error}
    if(!input||typeof input!=='object'||typeof input.text!=='string'||!input.text.trim()||input.text.length>20000)throw invalid('解析文本须为不超过20000字符的文本')
    const candidates=[],unparsed=[]
    for(const {block,fields} of parsePartyBlocks(input.text)){
      if(fields.name===undefined){unparsed.push(block);continue}
      const idNumber=fields.idNumber||''
      candidates.push({name:fields.name,phone:fields.phone||'',idNumber,idType:idNumber?idTypeOf(idNumber):'',address:fields.address||'',entityType:entityTypeOf(fields.name)})
    }
    return{candidates,unparsed,count:candidates.length}
  })
  // P13-W18（C101 保留薄行为）邮箱重复提示：仅去首尾空白+统一小写，不去点、不把邮箱当主体 ID。
  const normalizeEmailHint=value=>{const text=String(value||'').trim().toLowerCase();return text.includes('@')?text:''}
  const usedByOtherEmail=(normalized,excludeId,allowed)=>{
    if(!normalized)return null
    return clients.db.prepare('SELECT id,name,contact FROM client').all().filter(row=>!allowed||allowed.clients.has(row.id)).map(row=>normalizeEmailHint(row.contact)===normalized&&row.id!==excludeId?{id:row.id,name:row.name}:null).find(Boolean)||null
  }
  route('email-check',['POST'],async request=>{
    let input;try{input=await request.json()}catch(error){if(error instanceof SyntaxError)throw invalid('JSON请求格式错误');throw error}
    if(!input||typeof input!=='object'||typeof input.contact!=='string')throw invalid('联系方式须为文本')
    if(input.excludeId!==undefined&&input.excludeId!==null&&typeof input.excludeId!=='string')throw invalid('主体ID须为文本')
    const normalized=normalizeEmailHint(input.contact)
    return{normalized,duplicate:usedByOtherEmail(normalized,input.excludeId,await scope(request))}
  })
}
