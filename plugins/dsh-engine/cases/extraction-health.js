import {NamedApiError} from './index.js'

const tables=['cases','case_parties','case_stage_events','case_notes','conflict_checks','case_ai_requests',
  'case_material_manifests','audit_events','case_intakes','nonlit_projects','nonlit_reviews','case_mail_accounts']

export function mountExtractionHealth(ctx,{cases,access},{apiRoute,profileExtract}){
  const {db}=cases
  const jobs=new Map()
  db.prepare("UPDATE case_ai_requests SET status='aborted',error_code='restart' WHERE kind='reaggregate' AND status='running'").run()
  ctx.effect(()=>()=>{for(const controller of jobs.values())controller.abort()})
  function route(path,method,run){
    apiRoute('/analysis/'+path,[method],async req=>{
      try{
        if(method==='POST'&&(!/^application\/json\b/i.test(req.headers.get('content-type')||'')||req.headers.get('sec-fetch-site')==='cross-site'))
          throw new NamedApiError('invalid_request','须从业务界面确认')
        const data=await access.asActor(req.signal,actor=>run(req,actor))
        return Response.json(data,{headers:{'cache-control':'no-store'}})
      }catch(error){
        const failure=error instanceof NamedApiError
        return Response.json({ok:false,code:failure?error.code:'analysis_failed',message:failure?error.message:'无法读取或更新案件库，请核对存储状态'},
          {status:failure?error.status:500})
      }
    })
  }
  route('db-health','GET',()=>{
    if(access.team)throw new NamedApiError('forbidden','团队模式不能读取全库统计',403)
    const counts={}
    const exists=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?")
    for(const name of tables)counts[name]=exists.get(name)?db.prepare('SELECT COUNT(*) AS n FROM '+name).get().n:null
    return {ok:true,tables:counts,caseCount:counts.cases,scope:'只读 COUNT，未建表显示为空。不等价于 SQLite 完整性或业务正确性检查。'}
  })
  route('reaggregate','POST',async(req,actor)=>{
    if(!profileExtract)return {ok:false,available:false,reason:'画像入口未接线，重聚合不可用'}
    const input=await req.json()
    if(!input||typeof input!=='object'||Array.isArray(input))throw new NamedApiError('invalid_request','请提供重聚合参数')
    const key=actor.principalId
    if(input.cancel===true){
      const job=jobs.get(key)
      if(!job)throw new NamedApiError('not_running','没有正在执行的重聚合',409)
      job.abort()
      return {ok:true,stopping:true}
    }
    if(input.caseIds!==undefined&&(!Array.isArray(input.caseIds)||input.caseIds.some(id=>typeof id!=='string'||!id)))
      throw new NamedApiError('invalid_request','请选择案件')
    const ids=input.caseIds?[...new Set(input.caseIds)]:db.prepare(
      "SELECT id FROM cases WHERE deleted_at='' AND case_status='active' ORDER BY id").all().map(r=>r.id)
    const allowed=[]
    for(const id of ids){
      req.signal.throwIfAborted()
      if(access.team&&!await access.canAccessCase(actor,id,'edit')){
        if(input.caseIds)throw new NamedApiError('forbidden','案件不可访问',403)
        continue
      }
      await access.must(id,'edit')
      if(!cases.get(id))throw new NamedApiError('not_found','案件不存在',404)
      allowed.push(id)
    }
    if(input.confirm!==true)return {ok:true,available:true,dryRun:true,cases:allowed.length,caseIds:allowed,willCallModel:allowed.length}
    if(typeof input.model!=='string'||!input.model.trim())throw new NamedApiError('invalid_request','请确认模型')
    if(jobs.has(key))throw new NamedApiError('conflict','重聚合仍在运行',409)
    const controller=new AbortController()
    const signal=AbortSignal.any([controller.signal,req.signal])
    jobs.set(key,controller)
    const results=[]
    try{
      for(const caseId of allowed){
        if(signal.aborted)break
        const check=()=>access.must(caseId,'edit')
        await check()
        const {id}=cases.createAiRequest('reaggregate',{caseId})
        const row={caseId,id,status:'running',cost:null}
        const save=()=>db.prepare('UPDATE case_ai_requests SET status=?,error_code=?,result=?,updated_at=? WHERE id=?')
          .run(row.status,row.errorCode??null,JSON.stringify(row),Date.now(),id)
        save()
        try{
          const result=await profileExtract(caseId,signal,{model:input.model,scope:{...access.state(),actor,check,signal}})
          signal.throwIfAborted()
          if(!['done','draft'].includes(result?.status))throw new NamedApiError('profile_incomplete','画像未完成，请检查来源版本')
          row.status=result.status
          row.profileRequest=result.requestId
          row.cost=result.cost??null
        }catch(error){
          row.status=signal.aborted?'aborted':'failed'
          row.errorCode=signal.aborted?'cancelled':error.code||'profile_failed'
          row.error=signal.aborted?'已停止':error.message
        }
        save()
        results.push(row)
      }
      return {ok:true,available:true,total:allowed.length,results,cancelled:signal.aborted,
        done:results.filter(r=>r.status==='done').length,failed:results.filter(r=>r.status==='failed').length}
    }finally{jobs.delete(key)}
  })
}
