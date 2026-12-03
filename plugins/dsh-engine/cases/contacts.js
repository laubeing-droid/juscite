/** Full profiles extend client; case links extend case_parties. Names never merge identities. */
import {NamedApiError} from './index.js'
import {CLIENT_PROFILE_FIELDS,ROLE_LABEL,ROLES} from './registry.js'
const invalid=message=>new NamedApiError('validation_error',message,400)
export function mountContacts(ctx,{cases,clients}) {
  const get=id=>{const row=clients.get(String(id??''));if(!row)throw new NamedApiError('not_found','当事人档案不存在',404);return row}
  const list=query=>{
    const q=(query.get('q')||'').toLocaleLowerCase(),category=query.get('category')||'',entity=query.get('entityType')||''
    for(const [key,value]of [['category',category],['entityType',entity]])if(value&&!Object.hasOwn(CLIENT_PROFILE_FIELDS.find(field=>field.key===key).options,value))throw invalid('档案筛选条件无效')
    return clients.db.prepare('SELECT id FROM client ORDER BY updated_at DESC,id').all().map(row=>get(row.id)).filter(row=>(!category||(row.profile.category||'unknown')===category)&&(!entity||(row.profile.entityType||'unknown')===entity)&&(!q||[row.name,row.contact,row.note,...Object.values(row.profile)].some(value=>String(value||'').toLocaleLowerCase().includes(q))))
  }
  const detail=id=>{
    const client=get(id),parties=cases.db.prepare('SELECT id,case_id,role,name FROM case_parties WHERE client_id=? ORDER BY created_at,id').all(client.id)
    const linked=parties.map(party=>({partyId:party.id,role:party.role,nameAtRegistration:party.name,case:cases.get(party.case_id)}))
    const known=new Set(linked.map(row=>row.case?.id)),legacy=cases.db.prepare(`SELECT DISTINCT c.id FROM cases c LEFT JOIN case_parties p ON p.case_id=c.id WHERE c.party=? OR (p.name=? AND p.client_id='') OR p.client_name=?`).all(client.name,client.name,client.name).filter(row=>!known.has(row.id)).map(row=>({case:cases.get(row.id),identityStatus:'UNKNOWN',basis:'仅历史名称匹配，未确认与此主体相同，不自动归入已关联案件'}))
    const histories=[]
    for(const [table,route,kind,date]of [['leads','case-leads','案源','registered_on'],['consultations','case-consultations','咨询','consulted_on'],['nonlit_projects','case-nonlit','非诉项目','started_on']]){
      if(!cases.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table))continue
      for(const row of cases.db.prepare(`SELECT * FROM ${table} WHERE client_id=? ORDER BY created_at DESC,id`).all(client.id))histories.push({id:row.id,title:row.title,kind,route,date:row[date],status:row.status,caseId:row.case_id})
    }
    return {client,links:linked,legacyCandidates:legacy,history:histories}
  }
  const route=(path,methods,handler)=>ctx.effect(()=>ctx.connection.fetch.register({path:'/api/juscite-cases/clients/'+path,methods,requestBody:'buffered',async fetch(request){
    try{if(request.signal.aborted)throw invalid('操作已取消，未保存');return Response.json({ok:true,...await handler(request)},{headers:{'cache-control':'no-store'}})}catch(error){return Response.json({ok:false,code:error.code||'internal_error',message:error.message},{status:error.status||500})}
  }}))
  route('meta',['GET','HEAD'],()=>({fields:CLIENT_PROFILE_FIELDS,roles:ROLE_LABEL}))
  route('profiles',['GET','HEAD'],request=>{
    const q=new URL(request.url).searchParams,records=list(q),page=Number(q.get('page')||1),pageSize=Number(q.get('pageSize')||50)
    if(!Number.isSafeInteger(page)||page<1||!Number.isSafeInteger(pageSize)||pageSize<1||pageSize>200)throw invalid('档案页码或每页数量无效')
    return{records:records.slice((page-1)*pageSize,page*pageSize),total:records.length,page,pageSize}
  })
  route('profile',['GET','HEAD'],request=>detail(new URL(request.url).searchParams.get('id')))
  route('link',['POST'],async request=>{
    let input;try{input=await request.json()}catch(error){if(error instanceof SyntaxError)throw invalid('JSON请求格式错误');throw error}
    if(!input||typeof input!=='object'||Array.isArray(input)||typeof input.clientId!=='string'||typeof input.caseId!=='string')throw invalid('关联须提供主体ID和案件ID')
    const client=get(input?.clientId),caseRow=cases.get(input?.caseId)
    if(!caseRow)throw invalid('关联案件不存在')
    if(!ROLES.includes(input.role))throw invalid('案件当事人身份无效')
    cases.db.exec('BEGIN IMMEDIATE')
    try{
      const prior=cases.listParties(caseRow.id).find(party=>party.clientId===client.id&&party.role===input.role)
      const party=prior||cases.addParty({caseId:caseRow.id,clientId:client.id,name:client.name,role:input.role,clientName:input.role==='CLIENT'?client.name:undefined})
      if(!prior)cases.appendAudit('client.case.link',party.id,{clientId:client.id,caseId:caseRow.id,role:party.role})
      const result={...detail(client.id),party,created:!prior};cases.db.exec('COMMIT');return result
    }catch(error){cases.db.exec('ROLLBACK');throw error}
  })
  route('export',['GET','HEAD'],request=>{
    const q=new URL(request.url).searchParams,format=q.get('format')||'csv',records=list(q)
    if(!['csv','json'].includes(format))throw invalid('导出格式须为csv或json')
    const header=['主体ID','姓名或名称','其他联系方式','备注',...CLIENT_PROFILE_FIELDS.map(field=>field.label),'版本','创建时间','更新时间']
    const cell=value=>{let text=String(value??'');if(/^[=+\-@\t\r]/.test(text))text="'"+text;return '"'+text.replaceAll('"','""')+'"'}
    const body=format==='json'?JSON.stringify(records,null,2):'\ufeff'+[header,...records.map(row=>[row.id,row.name,row.contact,row.note,...CLIENT_PROFILE_FIELDS.map(field=>row.profile[field.key]??''),row.revision,new Date(row.createdAt).toISOString(),new Date(row.updatedAt).toISOString()])].map(row=>row.map(cell).join(',')).join('\r\n')
    return{filename:'当事人档案.'+format,contentType:format==='csv'?'text/csv;charset=utf-8':'application/json;charset=utf-8',base64:Buffer.from(body,'utf8').toString('base64'),count:records.length,format}
  })
}
