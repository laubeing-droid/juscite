import {randomUUID} from 'node:crypto'
import {loopback} from './research.js'

export const deny=(message,status=400)=>{throw Object.assign(Error(message),{status})}

// Both finance actions take their principal from the admitted session and ask cases for current visibility.
export function mountCaseActions(ctx,{team,access},prefix,handlers){
  for(const [suffix,handler] of Object.entries(handlers)){
    ctx.effect(()=>ctx.connection.fetch.register({path:'/api/juscite-workspace/'+prefix+suffix,
      methods:[suffix?'POST':'GET'],requestBody:'buffered',async fetch(request){
        try{
          const origin=request.headers.get('origin')
          if(origin&&origin!==new URL(request.url).origin||request.headers.get('sec-fetch-site')==='cross-site')deny('来源不符',403)
          const headers=new Headers(ctx.connection.requestHeaders?.()??request.headers)
          const signal=request.signal
          const call=(path,body)=>loopback('/v1/dsh/plugin-api/api/juscite-'+path,{signal,requestHeaders:headers,body,method:body?'POST':'GET'})
          const identity=await call('cases/access/preview')
          const personal=!team.config()&&process.env.JUSCITE_TEAM_MODE!=='1'&&identity.identity_basis==='local_single_user'
          const session=personal?{}:await access.authorizeRequest(request)
          if(!personal&&(!session.authenticated||session.principalId!==identity.principalId))deny('身份不可核实',403)
          const role=personal?'personal':team.role(session.principalId)
          if(!role)deny('未获案件授权',403)
          const visible=new Set(identity.caseIds)
          const check=async(caseId,action='view')=>{
            if(!visible.has(caseId))deny('案件不可见',403)
            const result=await call('cases/access/check',{resourceType:'case',resourceId:caseId,caseId,action})
            if(!result.allowed||result.caseId!==caseId)deny('案件权限不足',403)
          }
          const cases=async()=>(await call('cases/workbench/cases')).cases.filter(c=>visible.has(c.id))
          const actor={request,key:JSON.stringify([team.config()?.organizationId,identity.principalId]),role,stepUp:session.stepUp,call,check,cases,signal}
          const input=suffix?await request.json():Object.fromEntries(new URL(request.url).searchParams)
          const result=await handler(input,actor)
          return Response.json({ok:true,...result},{headers:{'cache-control':'no-store'}})
        }catch(error){
          const status=error.workspaceStatus||error.status||(error instanceof SyntaxError?400:503)
          return Response.json({ok:false,error:status>=500?'业务依赖不可用':error.message},{status,headers:{'cache-control':'no-store'}})
        }
      }}))
  }
}

const reports=[
  ['cases','案件标的','common'],['history','案件历史记录','confidential'],['schedule','期限与庭期','common'],
  ['finance','费用汇总','confidential',false],['hours','工时','common',false],
]
export function reportCatalog(actor){
  if(!['owner','admin','personal'].includes(actor.role))deny('未获通用报表权限',403)
  return reports.filter(([, ,permission])=>permission==='common'||actor.role!=='personal'&&actor.stepUp===true)
    .map(([id,name,permission,available=true])=>({id,name,permission,available,parameters:['from','to','owner','caseId','matter','groupBy']}))
}
function permit(actor,id){
  const report=reportCatalog(actor).find(row=>row.id===id)
  if(!report)deny('未获此报表权限',403)
  if(!report.available)deny('该报表未接通',409)
  return report
}

export async function reportRun({id,params={}},actor){
  const report=permit(actor,id)
  if(Object.keys(params).some(k=>!report.parameters.includes(k)||typeof params[k]!=='string'))deny('参数不受支持')
  for(const date of [params.from,params.to])if(date&&(!/^\d{4}-\d\d-\d\d$/.test(date)||
    !Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date))deny('日期无效')
  if(params.from&&params.to&&params.from>params.to)deny('起止日期颠倒')
  const groupBy=params.groupBy||'owner'
  if(!['owner','month','matter'].includes(groupBy))deny('分组不可用')
  const asOf=new Date().toISOString()
  const headers=['案号','事项','承办人','日期',id==='cases'?'标的额（元）':report.name]
  const numericColumns=id==='cases'?[4]:[]
  const rows=[],scope=new Set(),groups=new Map(),sources=[]
  let total=0n
  for(const c of await actor.cases()){
    if(params.caseId&&params.caseId!==c.id||params.owner&&params.owner!==c.owner||
       params.matter&&!c.title.includes(params.matter))continue
    await actor.check(c.id)
    const add=(date,value,sourceId)=>{
      const day=String(date||'').slice(0,10)
      if(params.from&&day<params.from||params.to&&(!day||day>params.to))return
      const key=(groupBy==='owner'?c.owner:groupBy==='month'?day.slice(0,7):c.title)||'未登记'
      const group=groups.get(key)||{key,count:0,cents:0n}
      const money=id==='cases'
      if(money){
        if(!Number.isSafeInteger(value))deny('金额精度超限',409)
        total+=BigInt(value)
        group.cents+=BigInt(value)
      }
      group.count++
      groups.set(key,group)
      scope.add(c.id)
      sources.push({caseId:c.id,sourceId,group:key})
      rows.push([String(c.caseNo||''),c.title,c.owner||'',day,money?value/100:String(value??'')])
    }
    if(id==='cases')add(c.opened_on,c.amount_cents,c.id)
    if(id==='history'){
      const detail=await actor.call('cases/workbench/case?id='+encodeURIComponent(c.id))
      for(const note of detail.notes)add(note.createdAt,note.body,note.id)
    }
    if(id==='schedule'){
      const record=await actor.call('cases/workbench/links?caseId='+encodeURIComponent(c.id))
      if(!record.available.deadlines||!record.available.hearings)deny('日程读取未就绪',409)
      for(const row of [...record.deadlines,...record.hearings])add(row.dueDate||row.due||row.date||row.start||row.startAt,row.title||row.name,row.id)
    }
  }
  if(total>9007199254740991n)deny('合计金额超过导出精度',409)
  return {id,name:report.name,snapshotId:randomUUID(),params,asOf,rows,headers,sources,numericColumns,
    caseIds:[...scope],groups:[...groups.values()].map(({key,count,cents})=>({key,count,...(id==='cases'?{amount:Number(cents)/100}:{})})),
    ...(id==='cases'?{amount:Number(total)/100}:{})}
}

export function mountWorkspaceReports(ctx,options){
  const saved=new Map()
  async function reportExport(q,actor){
    const stored=saved.get(q.snapshotId)
    if(!stored||stored.actor!==actor.key||stored.until<=Date.now())deny('报表结果不可用',403)
    const data=stored.data
    permit(actor,data.id)
    for(const caseId of data.caseIds)await actor.check(caseId,'export')
    const {rows,headers,numericColumns}=data
    const metadata={报表:data.name,取数时间:data.asOf,范围:JSON.stringify(data.params),记录数:rows.length}
    if(data.amount!==undefined)metadata.合计=data.amount
    const result=await actor.call('docs/reports/export',{format:q.format,encoding:'base64',rows,headers,numericColumns,metadata})
    return {snapshotId:data.snapshotId,asOf:data.asOf,base64:result.base64}
  }
  mountCaseActions(ctx,options,'reports',{
    '':(_,actor)=>({reports:reportCatalog(actor)}),
    '/run':async(q,actor)=>{
      const data=await reportRun(q,actor)
      for(const [key,entry] of saved)if(entry.until<=Date.now())saved.delete(key)
      if(saved.size>=32)saved.delete(saved.keys().next().value)
      saved.set(data.snapshotId,{data,actor:actor.key,until:Date.now()+900000})
      return data
    },
    '/export':reportExport,
  })
}

