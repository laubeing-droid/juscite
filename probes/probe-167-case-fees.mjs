#!/usr/bin/env node
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {makeChecks} from './rig.mjs'
import {courierRig} from './courier-rig.mjs'
import {sendJson} from '../runtime/dist/server/http-server.js'
let ledgerFailure=true,sourceCalls=0
const rig=await courierRig((req,res,url)=>{if(url.pathname==='/v1/dsh/plugin-api/api/juscite-calc/fees/source-close'){sourceCalls++;if(ledgerFailure){sendJson(res,503,{message:'合成费用服务暂不可用'});return true}}return false},'p167-fee-'),{api,request,root}=rig,{check,finish}=makeChecks()
const input={title:'合成代理费来源案件',party:'合成代理费委托人',opponent:'合成对方',case_type:'civil_first',case_status:'draft',our_role:'原告代理人',procedure_code:'示民初',amount_cents:50000000,agency_fee_cents:'',opened_on:'2026-12-01',closed_on:''}
try{
 assert.equal((await rig.host.mountPackage(join(rig.repo,'plugins/dsh-engine/calc')))[0].status,'started')
 let saved=await api('/workbench/save',input),row=saved.case;check('separate','principal and unknown agency fee remain distinct actual fields',row.amount_cents===50000000&&row.agency_fee_cents===''&&row.procedure_code==='示民初'&&sourceCalls===0)
 check('no-preclose','live case cannot trigger a closure fee',(await request('/workbench/closure-fee',{id:row.id})).status===400&&sourceCalls===0)
 saved=await api('/workbench/save',{...input,id:row.id,expectedRevision:row.revision,case_status:'closed',closed_on:'2026-12-04'});row=saved.case;check('unknown','actual closure persists but unknown agency fee never becomes principal or zero',row.case_status==='closed'&&row.closureFee.sync==='pending'&&!!saved.partial.fee&&sourceCalls===0&&(await api('/fees',undefined,'calc')).records.length===0)
 saved=await api('/workbench/save',{...input,id:row.id,expectedRevision:row.revision,agency_fee_cents:'123400',case_status:'closed',closed_on:'2026-12-04'});row=saved.case;check('partial','real post-commit ledger failure keeps closure and precise retryable partial',row.case_status==='closed'&&row.agency_fee_cents==='123400'&&row.closureFee.sync==='pending'&&saved.partial.fee.includes('合成费用服务暂不可用'))
 ledgerFailure=false;const parallel=await Promise.all([api('/workbench/closure-fee',{id:row.id}),api('/workbench/closure-fee',{id:row.id})]);saved=parallel[0];row=saved.case;let fee=saved.fee
 check('real-ledger','true calc owner records agreed agency fee after persisted closure',fee.amount_cents==='123400'&&fee.amount_cents!==String(row.amount_cents)&&fee.status==='pending'&&fee.occurred_on==='2026-12-04'&&fee.source_key===`case:${row.id}:closed`&&fee.case_id===row.id&&row.closureFee.id===fee.id)
 check('idempotent','concurrent actual HTTP retries create one source fee and stable reference',parallel.every(value=>value.fee.id===fee.id)&&(await api('/fees',undefined,'calc')).records.length===1)
 const paid=await api('/fees/state',{id:fee.id,expected_revision:fee.revision,status:'received',received_on:'2026-12-03'},'calc');fee=paid.record
 saved=await api('/workbench/closure-fee',{id:row.id});check('receipt-preserved','repeated closure preserves actual prepaid receipt without inferring another receipt',saved.fee.status==='received'&&saved.fee.received_on==='2026-12-03'&&saved.fee.revision===fee.revision)
 saved=await api('/workbench/save',{...input,id:row.id,expectedRevision:row.revision,agency_fee_cents:'250000',case_status:'closed',closed_on:'2026-12-04'});row=saved.case;check('amount-change','case agreement edit never overwrites the unique human ledger and shows mismatch',saved.fee.amount_cents==='123400'&&saved.partial.fee.includes('当前约定不同')&&(await api('/workbench/closure-fee?id='+row.id)).partial.fee.includes('当前约定不同'))
 check('bad-body','new public fee retry rejects missing source ID',(await request('/workbench/closure-fee',{})).status===400)
 await api('/fees/delete',{id:fee.id,expected_revision:fee.revision},'calc');saved=await api('/workbench/closure-fee',{id:row.id});row=saved.case;check('tombstone','source fee tombstone is returned rather than revived',saved.fee===null&&saved.fee_deleted===true&&row.closureFee.sync==='deleted'&&(await api('/fees',undefined,'calc')).records.length===0)
 saved=await api('/workbench/closure-fee?id='+row.id);check('deleted-read','reopening fee panel shows a precise non-revive deleted source',saved.fee===null&&saved.fee_deleted&&saved.partial.fee.includes('不会恢复'))
 const free=await api('/workbench/save',{...input,title:'合成明确无偿结案',agency_fee_cents:'0',case_status:'closed',closed_on:'2026-12-04'});check('free-explicit','explicit agreed zero can create an exact zero source entry',free.fee.amount_cents==='0'&&free.case.agency_fee_cents==='0'&&free.case.amount_cents===50000000)
 const archive=await api('/workbench/save',{...input,title:'合成归档未明结案日',case_status:'archived',agency_fee_cents:'500'});check('no-invented-close-date','archive without an actual closure date does not create fee',!archive.fee&&archive.case.closed_on===''&&(await api('/fees',undefined,'calc')).records.length===1)
 const audit=(await api('/audit-events?kind=case.workbench.update')).events;check('actual-source-audit','closure remains in original case audit trail',audit.some(event=>event.subject===row.id))
 await rig.reopen();assert.equal((await rig.host.mountPackage(join(rig.repo,'plugins/dsh-engine/calc')))[0].status,'started');const reopened=(await api('/workbench/case?id='+row.id)).case;check('reopen','actual both owner DBs preserve source tombstone linkage principal and agreed fee',reopened.closureFee.sync==='deleted'&&reopened.closureFee.id===fee.id&&reopened.amount_cents===50000000&&reopened.agency_fee_cents==='250000'&&(await api('/fees',undefined,'calc')).records.length===1);writeFileSync(join(root,'case.json'),JSON.stringify(reopened,null,2))
}finally{await rig.close()}
process.exit(finish('PROBE-167-CASE-FEES'))
