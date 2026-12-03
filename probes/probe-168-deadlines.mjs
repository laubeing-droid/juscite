#!/usr/bin/env node
/** Actual owning plugin + real annual-calendar HTTP route, synthetic cases and isolated SQL. */
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join, dirname, resolve, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
const REPO = fileURLToPath(new URL('..', import.meta.url)), SELF = fileURLToPath(import.meta.url)
if (process.argv[2] !== '--worker') {
  const root = mkdtempSync(join(tmpdir(), 'juscite-168-deadlines-'))
  let status = 1
  try {
    const env = Object.fromEntries(['PATH','Path','SystemRoot','WINDIR','TEMP','TMP','COMSPEC','PATHEXT'].filter(key => process.env[key]).map(key => [key,process.env[key]]))
    Object.assign(env,{HOME:root,USERPROFILE:root,APPDATA:join(root,'roaming'),LOCALAPPDATA:join(root,'local'),JUSCITE_SKIP_LOCAL_ENV:'1'})
    status = spawnSync(process.execPath,[SELF,'--worker',root],{env,windowsHide:true,stdio:'inherit',timeout:180000}).status ?? 1
  } finally {
    if(dirname(resolve(root))!==resolve(tmpdir())||!basename(root).startsWith('juscite-168-deadlines-'))throw Error('probe_root_invalid')
    rmSync(root,{recursive:true,force:true,maxRetries:20,retryDelay:100})
  }
  process.exit(status)
}
const root=process.argv[3]
let pass=0,fail=0
const check=(name,ok)=>{console.log((ok?'PASS ':'FAIL ')+name);ok?pass++:fail++}
const build=join(REPO,'runtime','.probe-build-168-'+process.pid)
const compiled=spawnSync(process.execPath,[join(REPO,'runtime/node_modules/typescript/bin/tsc'),'-p',join(REPO,'runtime/tsconfig.json'),'--outDir',build],{encoding:'utf8',windowsHide:true,timeout:150000})
check('fresh-runtime-compile',compiled.status===0)
if(compiled.status!==0){console.error(compiled.stdout?.slice(0,2000));process.exit(1)}
const imp=path=>import(pathToFileURL(join(build,path+'.js')).href)
const { Router }=await imp('server/router'),{mountDeadlineLawModule}=await imp('modules/deadline-law')
const {openStore}=await imp('store/db'),{EventBus}=await imp('server/events'),{ApprovalGate}=await imp('server/approval-gate'),{UserInputGate}=await imp('server/user-input-gate'),{DshPluginHost}=await imp('host/dsh/host')
const {openScheduleBoardDatabase,createScheduleBoardService,createDeadlineService}=await import('../plugins/dsh-engine/schedule-links/board.js')
const {DatabaseSync}=await import('node:sqlite')
const {aggregateNotifications}=await import('../plugins/dsh-engine/butler/notifications.js')
const router=new Router(),calendar=mountDeadlineLawModule(router),store=openStore(join(root,'host-data')),bus=new EventBus(store)
const host=new DshPluginHost({dataDir:join(root,'host-data'),store,bus,gate:new ApprovalGate(store,bus,{timeoutMs:1000}),userInputGate:new UserInputGate(),approvalPolicy:'auto'})
const dbPath=join(root,'schedule.db'),legacy=new DatabaseSync(dbPath)
legacy.exec("CREATE TABLE schedule_event(id TEXT PRIMARY KEY,title TEXT NOT NULL,start TEXT NOT NULL,end TEXT,remind_lead_minutes INTEGER NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);INSERT INTO schedule_event VALUES('legacy-event','synthetic-legacy','2026-03-12',NULL,0,1,1)");legacy.close()
let origin,calendarMode='normal',suffix='',calendarReads=0,authorizedCalendarReads=0
const cookie='juscite_access=synthetic-deadline-session'
const server=createServer(async(req,res)=>{
  const send=(value,status=200)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(value))}
  try{
    const url=new URL(req.url,origin);let raw='';for await(const chunk of req)raw+=chunk
    if(req.headers.cookie!==cookie)return send({error:'access_login_required'},401)
    const route=router.resolve(req.method,url.pathname)
    if(route&&route!=='method_mismatch'){
      calendarReads++;if(req.headers.cookie===cookie)authorizedCalendarReads++
      if(calendarMode==='unavailable')return send({error:'synthetic_calendar_unavailable'},503)
      const value=await route.handler(req,{params:route.params,query:url.searchParams},undefined,res)
      if(suffix)value.calendar_version+=suffix
      if(calendarMode==='incomplete')delete value.holidays
      return send(value)
    }
    if(url.pathname.endsWith('/juscite-cases/workbench/case'))return send({ok:true,case:{id:url.searchParams.get('id'),case_status:'active'},nodes:[{id:'node-a',caseId:'case-a',name:'synthetic-node'},{id:'node-b',caseId:'case-b',name:'foreign-node'}]})
    const found=host.connectionFetchResolve(url.pathname.replace('/v1/dsh/plugin-api',''))
    if(!found)return send({error:'not_found'},404)
    const response=await found.fetch(new Request(origin+req.url,{method:req.method,headers:req.headers,...(raw?{body:raw}:{})}))
    return send(await response.json(),response.status)
  }catch(error){send({error:error.message},error.status??500)}
})
await new Promise(done=>server.listen(0,'127.0.0.1',done));origin='http://127.0.0.1:'+server.address().port
process.env.JUSCITE_RUNTIME_URL=origin;process.env.JUSCITE_RUNTIME_TOKEN='synthetic-only'
const fixture=join(root,'deadline-wrapper');mkdirSync(fixture)
writeFileSync(join(fixture,'package.json'),JSON.stringify({name:'@juscite/deadline-probe',version:'0.1.0',type:'module',main:'index.js',dsh:{channel:'public',bundle:{patch:'./cordis.patch.yml'}}}))
writeFileSync(join(fixture,'cordis.patch.yml'),'- insert:\n    - id: deadline-probe\n      name: "@juscite/deadline-probe"\n')
writeFileSync(join(fixture,'index.js'),`import{mountBoardFace}from${JSON.stringify(pathToFileURL(join(REPO,'plugins/dsh-engine/schedule-links/board.js')).href)};export const name='deadline-probe';export const inject=['connection'];export function apply(ctx,config){mountBoardFace(ctx,config)}`)
const api=async(path,body)=>{const response=await fetch(origin+'/v1/dsh/plugin-api/api/juscite-schedule-links'+path,{method:body===undefined?'GET':'POST',headers:{cookie,'content-type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});return{status:response.status,data:await response.json()}}
const rule={name:'synthetic-period',cat:'synthetic',unit:'day',n:15,from:'next',skip:true,law:'合成期间规则，仅作测试，不是法律依据',desc:'explicit supplied facts'}
const computation={start:'2026-03-02',applicableOn:'2026-03-02',rule}
const confirmed=(calculation,more={})=>({title:'synthetic-computed',mode:'computed',computation:calculation.input,confirmed:true,reviewedDue:calculation.result.due,reviewedInput:calculation.input,reviewedCalendars:calculation.calendars,...more})
let db
try{
  const report=await host.mountPackage(fixture,{config:{boardDbPath:dbPath,baseUrl:origin}})
  check('actual-plugin-G2-mount',report[0]?.status==='started')
  check('old-six-routes-retain-prefix-order',host.connectionFetchRoutesList().slice(0,6).map(row=>row.path.split('/').at(-1)).join(',')==='notification-sources,events,update,delete,remind,deadline')
  db=openScheduleBoardDatabase(dbPath);const board=createScheduleBoardService(db)
  check('old-table-and-row-migrate-in-place',board.get('legacy-event').title==='synthetic-legacy'&&board.count()===1)
  let result=await api('/deadlines/save',{title:'synthetic-manual',mode:'manual',dueDate:'2026-03-10'}),manual=result.data.deadline
  check('manual-save-no-invented-rule',result.data.created&&manual.calculation===null&&manual.dueDate==='2026-03-10')
  check('legacy-event-API-cannot-overwrite-typed-deadline',(await api('/events/update',{id:manual.id,title:'must-not-write'})).status===404)
  check('legacy-list-remains-only-original-events',(await api('/events')).data.events.length===1)
  check('manual-invalid-date-refused',(await api('/deadlines/save',{title:'bad',mode:'manual',dueDate:'2026-02-30'})).status===400)
  result=await api('/deadlines/preview',computation);let calculation=result.data.calculation
  check('real-calendar-next-day-fifteen-and-explicit-asof',calculation.result.due==='2026-03-17'&&calculation.input.applicableOn==='2026-03-02'&&calculation.legalApplicabilityVerified===false&&calculation.calendars[0].version==='legal_calendar/2026-12-04')
  check('current-cookie-forwarded-to-real-annual-owner',calendarReads>0&&calendarReads===authorizedCalendarReads)
  result=await api('/deadlines/preview',{...computation,rule:{...rule,from:'same'}})
  check('same-day-fifteen-differs-by-one',result.data.calculation.result.due==='2026-03-16')
  result=await api('/deadlines/preview',{...computation,start:'2026-02-13',rule:{...rule,n:2}})
  check('official-holiday-chain-shift-and-single-trace',result.data.calculation.result.due==='2026-02-24'&&result.data.calculation.result.trace.filter(line=>line.startsWith('顺延')).length===1)
  result=await api('/deadlines/preview',{...computation,start:'2026-02-13',rule:{...rule,n:1}})
  check('official-makeup-day-counts-as-workday',result.data.calculation.result.due==='2026-02-14')
  result=await api('/deadlines/preview',{...computation,start:'2026-02-13',rule:{...rule,n:2,unit:'work_day'}})
  check('work-day-count-crosses-holiday-using-same-year-pack',result.data.calculation.result.due==='2026-02-24')
  result=await api('/deadlines/preview',{...computation,start:'2026-12-31',rule:{...rule,n:1}})
  check('cross-year-loads-next-owned-year-before-return',result.data.calculation.result.due==='2027-01-04'&&result.data.calculation.calendars.map(row=>row.year).join(',')==='2026,2027')
  check('missing-year-refuses-no-weekend-only-guess',(await api('/deadlines/preview',{...computation,start:'2027-12-31',rule:{...rule,n:1}})).status>=400)
  result=await api('/deadlines/preview',{...computation,start:'2024-02-28',rule:{...rule,n:1,skip:false}})
  check('leap-day-pure-arithmetic-needs-no-unknown-calendar',result.data.calculation.result.due==='2024-02-29'&&result.data.calculation.calendars.length===0)
  for(const [name,value]of[['rule',{...computation,rule:null}],['law',{...computation,rule:{...rule,law:''}}],['start',{...computation,start:''}],['asof',{...computation,applicableOn:''}]])check('missing-'+name+'-refused',(await api('/deadlines/preview',value)).status>=400)
  check('no-unreviewed-computed-save',(await api('/deadlines/save',{title:'unsafe',mode:'computed',computation})).status===409)
  result=await api('/deadlines/save',confirmed(calculation,{caseId:'case-a',nodeId:'node-a'}));let saved=result.data.deadline
  check('node-compute-review-save-same-store',result.data.created&&saved.caseId==='case-a'&&saved.nodeId==='node-a'&&saved.calculation.confirmation.confirmedAt&&saved.revision===1)
  result=await api('/deadlines/item?id='+saved.id+'&caseId=case-a')
  check('trace-input-source-applicable-time-and-history-readable',result.data.history.length===1&&result.data.deadline.calculation.input.applicableOn==='2026-03-02'&&result.data.deadline.calculation.result.trace.length>=3)
  check('other-case-item-refused',(await api('/deadlines/item?id='+saved.id+'&caseId=case-b')).status===404)
  check('foreign-node-refused',(await api('/deadlines/save',{title:'cross',mode:'manual',dueDate:'2026-03-10',caseId:'case-a',nodeId:'node-b'})).status===404)
  result=await api('/deadlines/save',confirmed(calculation,{title:'retry-must-not-win',caseId:'case-a',nodeId:'node-a'}))
  check('same-node-retry-keeps-existing-confirmed-record',result.data.created===false&&result.data.preserved&&result.data.deadline.id===saved.id&&result.data.deadline.title==='synthetic-computed')
  suffix='-changed'
  check('calendar-change-requires-new-preview',(await api('/deadlines/save',confirmed(calculation,{title:'stale'}))).status===409);suffix=''
  check('changed-applicability-needs-reconfirmation',(await api('/deadlines/save',{...confirmed(calculation),computation:{...calculation.input,applicableOn:'2026-03-03'}})).status===409)
  result=await api('/deadlines/save',{id:saved.id,expectedRevision:saved.revision,title:'human-date-change',mode:'manual',dueDate:'2026-03-20',caseId:'case-a',nodeId:'node-a'});saved=result.data.deadline
  check('explicit-edit-increments-authoritative-revision',saved.revision===2&&saved.dueDate==='2026-03-20')
  check('stale-edit-refuses-no-side-effect',(await api('/deadlines/save',{id:saved.id,expectedRevision:1,title:'stale',mode:'manual',dueDate:'2026-03-01'})).status===409)
  result=await api('/deadlines/state',{id:saved.id,status:'done',expectedRevision:saved.revision});saved=result.data.deadline
  check('complete-stops-countdown',saved.status==='done'&&saved.remainingDays===null)
  result=await api('/deadlines/state',{id:saved.id,status:'cancelled',expectedRevision:saved.revision});saved=result.data.deadline
  check('cancel-persisted-and-filtered',(await api('/deadlines?status=cancelled')).data.deadlines.some(row=>row.id===saved.id))
  result=await api('/deadlines/state',{id:saved.id,status:'queued',expectedRevision:saved.revision});saved=result.data.deadline
  check('explicit-restore-returns-to-queue',saved.status==='queued')
  check('legacy-item-reported-as-unclassified-event',(await api('/deadlines/item?id=legacy-event')).data.legacyEvent.id==='legacy-event')
  const source=(await api('/notification-sources')).data
  check('notifications-use-owned-deadline-date-case-and-state',source.deadline.some(row=>row.id===saved.id&&row.due==='2026-03-20'&&row.caseId==='case-a')&&source.partial.deadline.legacy_schedule_dates===1)
  const today=(await api('/deadlines')).data.asOf
  for(const offset of [-1,0,7,8])await api('/deadlines/save',{title:'window-boundary-'+offset,mode:'manual',dueDate:new Date(Date.parse(today+'T00:00:00Z')+offset*86400000).toISOString().slice(0,10)})
  const near=(await api('/deadlines?window=seven&q=window-boundary')).data,overdue=(await api('/deadlines?window=overdue&q=window-boundary')).data
  check('deadline-near-window-excludes-overdue-and-beyond-seven',near.total===2&&near.deadlines.every(row=>row.remainingDays>=0&&row.remainingDays<=7)&&overdue.total===1)
  const raw=(await api('/notification-sources')).data.deadline.filter(row=>row.title.startsWith('window-boundary'))
  check('notification-window-separately-keeps-overdue-plus-seven',aggregateNotifications({available:{deadline:true},deadline:raw},today).length===3)
  calendarMode='incomplete';check('incomplete-calendar-not-empty-success',(await api('/deadlines/preview',computation)).status===409)
  calendarMode='unavailable';check('calendar-unavailable-refuses-compute',(await api('/deadlines/preview',computation)).status===503)
  check('manual-entry-remains-available-without-calendar',(await api('/deadlines/save',{title:'manual-without-calendar',mode:'manual',dueDate:'2026-03-01'})).status===200);calendarMode='normal'
  db.exec("CREATE TRIGGER synthetic_audit_fault BEFORE INSERT ON audit_events WHEN NEW.kind='deadline.update' BEGIN SELECT RAISE(ABORT,'synthetic-audit-fault'); END")
  check('audit-failure-rolls-back-deadline-update',(await api('/deadlines/save',{id:saved.id,expectedRevision:saved.revision,title:'must-rollback',mode:'manual',dueDate:'2026-03-01',caseId:'case-a',nodeId:'node-a'})).status===500&&(await api('/deadlines/item?id='+saved.id)).data.deadline.title==='human-date-change')
  db.exec('DROP TRIGGER synthetic_audit_fault')
  const readonly=host.connectionFetchResolve('/api/juscite-schedule-links/deadlines/preview')
  const noCookie=await readonly.fetch(new Request(origin+'/api/juscite-schedule-links/deadlines/preview',{method:'POST',body:JSON.stringify(computation)}))
  check('no-cookie-bearer-only-owner-access-refused',noCookie.status===401)
  const reopen=openScheduleBoardDatabase(dbPath),again=createDeadlineService(reopen)
  check('save-reopen-keeps-history-and-confirmed-state',again.get(saved.id).title==='human-date-change'&&again.history(saved.id).length===5)
  reopen.close()
}catch(error){check('completed-without-unexpected-error',false);console.log('exception_name='+error.name)}
finally{
  if(typeof host.disposeAllAsync==='function')await host.disposeAllAsync();else await host.disposeAll()
  calendar.host.disposeAll();if(db)db.close();server.closeAllConnections();await new Promise(done=>server.close(done))
  if(dirname(resolve(build))!==resolve(join(REPO,'runtime'))||!basename(build).startsWith('.probe-build-168-'))throw Error('build_root_invalid')
  rmSync(build,{recursive:true,force:true,maxRetries:10,retryDelay:100})
}
console.log('SCOPE real annual owner and actual plugin G2; case source is a declared synthetic HTTP fixture. Native UI NOT_RUN')
console.log(`RESULT ${pass}/${pass+fail} PASS; ${fail} FAIL`);process.exitCode=fail?1:0
