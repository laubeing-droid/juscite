import {randomUUID} from 'node:crypto'
import {reject} from './communication.js'
import {assembleDocx} from './case-output.js'
const header=['时间（UTC）','操作者','事项','主体','记录','事件ID']
const line=r=>[new Date(r.time).toISOString(),r.actor,r.kind,r.subject,r.detail,r.id]
export function mountCaseHistory(comms,evidenceStore){
  const {access,cases}=comms
  const views=new Map()
  comms.route('/workbench/history','POST',async(q,actor,signal)=>{
    const {caseId,action}=q
    await access.must(caseId,'view')
    const owner=JSON.stringify([caseId,actor.organizationId,actor.principalId,actor.role])
    for(const [key,v] of views)if(v.until<Date.now())views.delete(key)
    let token=q.token
    if(action==='query'){
      const {subject='',text='',from=0,to=Date.now(),operator='',kind=''}=q
      if(![subject,text,operator,kind].every(s=>typeof s==='string'&&s.length<=256)||![from,to].every(Number.isSafeInteger)||from>to)reject('history_filter','请确认起止时间、主体和检索文本')
      const filters={caseId,from,to,subject,operator,text,kind}
      const rows=[...cases.listAudit(filters),...evidenceStore.listAudit({...filters,evidence:true})]
        .sort((a,b)=>b.time-a.time||(a.id<b.id?-1:a.id>b.id?1:0))
      const range=JSON.stringify(filters)
      const truncated=rows.length>5000
      if(truncated)rows.length=5000
      if(views.size>=12)views.delete(views.keys().next().value)
      token=randomUUID()
      views.set(token,{rows,range,owner,until:Date.now()+600000,truncated,at:Date.now()})
    }
    const v=views.get(token)
    if(v?.owner!==owner)reject('history_expired','请重新查询本案历史',409)
    const {rows,truncated,at}=v
    const scope={token,truncated,at,count:rows.length,range:v.range}
    if(['pdf','xlsx','print'].includes(action)){
      await access.must(caseId,'export')
      const data=[['筛选范围',v.range,'条目',String(rows.length),truncated?'已截断（前5000条）':'已筛选',new Date(at).toISOString()],header,...rows.map(line)]
      if(action==='print')return {...scope,data}
      if(action==='xlsx'&&data.some(row=>row.some(text=>text.length>32767)))reject('history_cell_limit','存在超出电子表格单元格限制的记录，请改用 PDF',422)
      const contentBase64=await assembleDocx({format:action,rows:data},signal)
      await comms.recheck(actor,caseId,'export',signal)
      return {...scope,contentBase64,filename:'案件历史.'+action}
    }
    const page=q.page??1
    if(!['query','page'].includes(action)||!Number.isSafeInteger(page)||page<1||page>Math.max(Math.ceil(rows.length/100),1))reject('history_page','请核对页号')
    return {...scope,page,rows:rows.slice((page-1)*100,page*100)}
  })
}
