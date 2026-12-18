import {loopback} from './research.js'

export const deny=(message,status=400)=>{throw Object.assign(Error(message),{status})}

// P11-W05 改口：从 reports.js 原样提取的共用会话授权挂载。财务对账/报表/案卷整理/改名批次
// 等 /api/juscite-workspace/<prefix>* 路由共用同一会话与案件可见范围核对，reports.js 保留原导出。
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
          return Response.json({ok:false,error:status>=500&&!error.code?'业务依赖不可用':error.message,...(error.code?{code:error.code}:{})},{status,headers:{'cache-control':'no-store'}})
        }
      }}))
  }
}
