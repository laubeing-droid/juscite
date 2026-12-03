#!/usr/bin/env node
/** Real owning cases DB and endpoints; no snapshot or guessed dates. */
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync} from 'node:fs'
import {join,resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {EventBus} from '../runtime/dist/server/events.js'
import {ApprovalGate} from '../runtime/dist/server/approval-gate.js'
import {UserInputGate} from '../runtime/dist/server/user-input-gate.js'
import {DshPluginHost} from '../runtime/dist/host/dsh/host.js'
import {makeChecks} from './rig.mjs'
const repo=resolve(dirname(fileURLToPath(import.meta.url)),'..'),root=mkdtempSync(join(repo,'probes/out/p139-cases-'));console.log('ARTIFACTS='+root)
const environment={DSH_HOME:join(root,'dsh'),JUSCITE_DATA_DIR:join(root,'data'),JUSCITE_CASES_DIR:join(root,'engine'),JUSCITE_CASES_REGISTRY_DB:join(root,'registry.db'),JUSCITE_CASES_REGISTRY_ROOT:join(root,'files'),JUSCITE_CLIENTS_BOOK_DB:join(root,'clients.db'),JUSCITE_EVIDENCE_DB:join(root,'evidence.db'),JUSCITE_EVIDENCE_ROOT:join(root,'evidence'),JUSCITE_SKIP_LOCAL_ENV:'1',JUSCITE_RUNTIME_URL:'http://127.0.0.1:1',JUSCITE_RUNTIME_TOKEN:'synthetic-139'},saved=new Map(Object.keys(environment).map(k=>[k,process.env[k]]));Object.assign(process.env,environment)
const store={},bus=new EventBus(store),makeHost=()=>new DshPluginHost({dataDir:environment.JUSCITE_DATA_DIR,store,bus,gate:new ApprovalGate(store,bus),userInputGate:new UserInputGate(),approvalPolicy:'auto'}),{check,finish}=makeChecks();let host=makeHost()
const request=async(path,body)=>{const route=host.connectionFetchResolve('/api/juscite-cases'+path.split('?')[0]);assert.ok(route,path);const response=await route.fetch(new Request('http://127.0.0.1/api/juscite-cases'+path,body===undefined?{}:{method:'POST',body:JSON.stringify(body)}));return{status:response.status,body:await response.json(),headers:response.headers}}
const api=async(path,body)=>{const result=await request(path,body);assert.equal(result.status,200,JSON.stringify(result.body));return result.body},summary=()=>api('/dashboard-summary?asOf=2026-12-04&fromMonth=2026-07')
try{
 assert.equal((await host.mountPackage(join(repo,'plugins/dsh-engine/cases')))[0].status,'started')
 const empty=await summary();check('empty','empty owning database returns zero and six real calendar months',empty.cases.total===0&&empty.nodes.total===0&&empty.cases.monthly.length===6&&empty.cases.monthly.every(row=>row.opened===0&&row.closed===0)&&empty.leads.conversion_percent===null)
 check('no-cache','summary is explicitly live and not cacheable',(await request('/dashboard-summary?asOf=2026-12-04')).headers.get('cache-control')==='no-store'&&empty.realtime===true)
 for(const query of ['asOf=2026-02-30','asOf=2026-12-04&fromMonth=2027-01','asOf=2026-12-04&fromMonth=2026-13'])check(query,'invalid public date window is rejected',(await request('/dashboard-summary?'+query)).status===400)
 const input={title:'合成汇总案件甲',party:'合成委托人甲',opponent:'合成对方甲',case_type:'civil_first',case_status:'active',our_role:'原告代理人',court:'合成法院甲',opened_on:'2026-07-03',closed_on:'',amount_cents:0,agency_fee_cents:''}
 const a=await api('/workbench/save',input),b=await api('/workbench/save',{...input,title:'合成汇总结案乙',party:'合成委托人乙',opponent:'合成对方乙',case_status:'closed',our_role:'被告代理人',court:'合成法院乙',opened_on:'2026-11-15',closed_on:'2026-12-02'}),c=await api('/workbench/save',{...input,title:'合成缺收案日期丙',party:'合成委托人丙',case_status:'draft',opened_on:''})
 await api('/cases',{title:'合成旧主档无日期',party:'合成旧委托'})
 for(const [index,dueDate]of [[0,'2026-12-03'],[1,'2026-12-03'],[2,'2026-12-04'],[3,'2026-12-11'],[4,'2026-12-12']])await api('/stages/date',{caseId:a.case.id,stageId:a.nodes[index].id,dueDate})
 await api('/stages/complete',{caseId:a.case.id,stageId:a.nodes[0].id});await api('/stages/date',{caseId:b.case.id,stageId:b.nodes[0].id,dueDate:'2026-12-01'});await api('/stages/add',{caseId:a.case.id,name:'合成旧无效工作日期',dueDate:'2026-02-30'})
 let converted
 for(const [index,status]of ['lead','prospect','lost','prospect'].entries()){const value=await api('/leads/save',{title:'合成来源'+index,contact_name:'合成联系人'+index,status,registered_on:'2026-12-01',next_follow_up:index===0?'2026-12-03':index===1?'2026-12-04':'',case_type:'civil_first',our_role:'原告代理人',court:'合成法院甲',party:'合成来源委托'+index,opponent:'合成来源对方'+index,opened_on:'2026-10-01',amount_cents:0,agency_fee_cents:''});if(index===3)converted=await api('/leads/convert',{id:value.lead.id,expectedRevision:value.lead.revision})}
 let value=await summary();check('counts','status totals read current actual cases including converted case and legacy row',value.cases.total===5&&value.cases.byStatus.active===2&&value.cases.byStatus.closed===1&&value.cases.byStatus.draft===2)
 check('monthly','six-month trend uses only explicit opened and closed dates',value.cases.monthly.map(row=>row.opened).join() ==='1,0,0,1,1,0'&&value.cases.monthly.map(row=>row.closed).join()==='0,0,0,0,0,1')
 check('one-month','explicit single-month request keeps its one real closed data point',(await api('/dashboard-summary?asOf=2026-12-04&fromMonth=2026-12')).cases.monthly.length===1&&(await api('/dashboard-summary?asOf=2026-12-04&fromMonth=2026-12')).cases.monthly[0].closed===1)
 check('missing-case-dates','unknown registration dates remain partial and are not createdAt substitutes',value.partial.cases.missingOpenedOn===2&&value.partial.cases.missingCaseType===1&&value.partial.cases.missingCourt===1)
 check('node-counts','node completion does not infer all nodes done on case closure',value.nodes.total===93&&value.nodes.done===1&&value.nodes.open===92)
 check('attention','explicit open checklist dates include overdue today and exactly next seven days',value.nodes.attention.overdue===2&&value.nodes.attention.today===1&&value.nodes.attention.next7===1&&value.nodes.attention.total===4&&value.nodes.attention.windowEnd==='2026-12-11')
 check('node-partial','missing and invalid dates remain separate without fabricated legal deadlines',value.partial.nodes.missingDueDate===86&&value.partial.nodes.invalidDueDate===1&&value.nodes.scope.includes('不是法定期限'))
 const existing=await api('/leads/statistics');check('lead-owner','funnel and conversion match the original owning service',value.leads.denominator===4&&value.leads.converted===1&&value.leads.conversion_percent==='25'&&JSON.stringify(value.leads.stages)===JSON.stringify(existing.stages)&&value.leads.overdue===1&&value.partial.leads.missingNextFollowUp===0)
 check('actual-conversion','converted funnel numerator has the real persistent case despite independent task pending',!!converted.lead.case_id&&value.cases.total===5&&converted.partial.task)
 check('top','court and role groups retain exact registered text and unknowns remain separate',value.cases.courtTop[0].name==='合成法院甲'&&value.cases.courtTop[0].count===3&&value.cases.ourRoleTop[0].count===3)
 const court=await api('/workbench/cases?court='+encodeURIComponent('合成法院甲')),role=await api('/workbench/cases?our_role='+encodeURIComponent('被告代理人')),both=await api('/workbench/cases?court='+encodeURIComponent('合成法院甲')+'&our_role='+encodeURIComponent('被告代理人'))
 check('exact-filters','existing list supports exact court and role combination over the whole set',court.count===3&&role.count===1&&both.count===0&&(await api('/workbench/cases?court='+encodeURIComponent('合成法院'))).count===0)
 await api('/workbench/save',{...input,...c.case,id:c.case.id,expectedRevision:c.case.revision,opened_on:'2026-12-04'});value=await summary();check('live-update','saving a source case immediately changes trend and missing-date count',value.cases.monthly.at(-1).opened===1&&value.partial.cases.missingOpenedOn===1)
 await host.disposeAllAsync();host=makeHost();assert.equal((await host.mountPackage(join(repo,'plugins/dsh-engine/cases')))[0].status,'started');const reopened=await summary();check('reopen','summary recomputes the same facts after actual owner DB reopening',JSON.stringify(reopened)===JSON.stringify(value));writeFileSync(join(root,'summary.json'),JSON.stringify(value,null,2));writeFileSync(join(root,'routes.json'),JSON.stringify(host.connectionFetchRoutesList().filter(row=>row.path.startsWith('/api/juscite-cases/')),null,2))
}finally{await host.disposeAllAsync();for(const[k,v]of saved){if(v===undefined)delete process.env[k];else process.env[k]=v}}
process.exit(finish('PROBE-139-CASES'))
