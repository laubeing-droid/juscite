import {calcError,parseYuanToCents,centsToYuanString as yuan,roundHalfUp,percentToRational,parseDateStrict,isoOf,addDays} from '../../arithmetic.js'
import {lookupRate,rateDate} from '../../rates.js'

export const day=s=>isoOf(parseDateStrict(s,'日期'))
export const daysBetween=(a,b)=>(Date.parse(day(b))-Date.parse(day(a)))/86400000
export const money=(x,label='金额')=>{
  const n=parseYuanToCents(x,label)
  if(n<0n)throw calcError(label+'不能为负')
  return n
}
export function basisFor(yearDays,date){
  if(yearDays==='actual')return daysBetween(date.slice(0,4)+'-01-01',date.slice(0,4)+'-12-31')+1
  if(!['360','365'].includes(String(yearDays)))throw calcError('明确选择 360、365 或 actual')
  return Number(yearDays)
}
export function accrued(cents,pct,days,basis){
  const rate=percentToRational(pct,'年利率')
  return roundHalfUp(cents*rate.num*BigInt(days),rate.den*BigInt(basis))
}
const missing=msg=>{throw calcError('RATE_COVERAGE_MISSING '+msg)}
function schedule(segments,rates){
  if(!Array.isArray(segments)||!segments.length||segments.length>500)missing('需逐段填写日期与来源')
  const rows=[]
  for(const s of segments){
    const from=day(s.from),to=day(s.to)
    if(to<from||rows.length&&rows.at(-1).to!==from)missing('利率区间倒置、重叠或缺段')
    if(s.era){
      const points=[from,...new Set(rates.filter(r=>r.era===s.era&&rateDate(r)>from&&rateDate(r)<to).map(rateDate).sort()),to]
      for(let i=1;i<points.length;i++){
        const quote=date=>lookupRate({date,era:s.era,tenor:s.tenor},rates)
        let rate
        try{rate=quote(points[i-1]);quote(points[i])}catch(error){missing(error.message)}
        rows.push({from:points[i-1],to:points[i],annual_rate_percent:rate.rate_percent,rate_source:rate})
      }
    }else{
      if(!String(s.rate_source??'').trim()||!String(s.annual_rate_percent??'').trim())missing('利率或依据待补')
      percentToRational(s.annual_rate_percent,'年利率')
      rows.push({from,to,annual_rate_percent:String(s.annual_rate_percent),rate_source:s.rate_source})
    }
  }
  return rows
}
function periods(principal,from,to,rows,yearDays){
  const result=[]
  for(const r of rows){
    let start=r.from>from?r.from:from
    const end=r.to<to?r.to:to
    while(start<end){
      const next=yearDays==='actual'?(Number(start.slice(0,4))+1)+'-01-01':end
      const stop=next<end?next:end
      const days=daysBetween(start,stop),basis=basisFor(yearDays,start)
      const interest=accrued(principal,r.annual_rate_percent,days,basis)
      result.push({...r,from:start,to:stop,basis,days,principal_yuan:yuan(principal),interest_cents:String(interest),interest_yuan:yuan(interest)})
      start=stop
      if(result.length>5000)throw calcError('计息区间过多')
    }
  }
  return result
}
const sumInterest=rows=>rows.reduce((n,row)=>n+BigInt(row.interest_cents),0n)
export function calculateInterestByPeriod(p,rates){
  const rows=schedule(p.segments,rates)
  const principal=money(p.principal_yuan)
  let from=rows[0].from,to=rows.at(-1).to
  basisFor(p.year_days,from)
  if(p.date_inclusion==='both')rows.at(-1).to=to=addDays(to,1)
  else if(p.date_inclusion==='neither')from=addDays(from,1)
  else if(p.date_inclusion!=='start')throw calcError('明确选择 both、neither 或 start')
  const breakdown=periods(principal,from,to,rows,p.year_days)
  const interest=sumInterest(breakdown)
  if(p.paid_cents!==undefined){
    if(!/^\d+$/.test(p.paid_cents))throw calcError('已付款须为整数分')
    const balances={principal,interest,cost:money(p.fee_yuan)}
    const used=settle(balances,BigInt(p.paid_cents),p.deduction_order)
    return {breakdown,days:breakdown.reduce((n,r)=>n+r.days,0),applied:show(used),remaining:show(balances),
      total_yuan:yuan(balances.principal+balances.cost+balances.interest),notes:['按截止日一次性抵充，不推断历史抵扣。']}
  }
  return {breakdown,days:breakdown.reduce((n,r)=>n+r.days,0),interest_yuan:yuan(interest),total_yuan:yuan(principal+interest),
    notes:['首尾规则只应用于整个区间，明细截止日不含当日。各段独立舍入到分。']}
}
export function settle(balances,amount,order){
  const keys=order==='fees_first'?['cost','interest','principal']:order==='principal_first'?['principal','interest','cost']:null
  if(!keys)throw calcError('请明确选择先费息本或先本息费')
  const used={}
  for(const k of keys){
    used[k]=amount<balances[k]?amount:balances[k]
    balances[k]-=used[k]
    amount-=used[k]
  }
  return {...used,unallocated:amount}
}
const show=balances=>Object.fromEntries(Object.entries(balances).map(([k,v])=>[k+'_yuan',yuan(v)]))
export function calcFiveStage(row,payments,rates){
  const rows=schedule(row.rate_segments,rates)
  const start=day(row.start_date??rows[0].from),end=day(row.end_date??rows.at(-1).to)
  if(rows[0].from!==start||rows.at(-1).to!==end)missing('起止日未完整覆盖')
  basisFor(row.year_days,start)
  const delayStart=day(row.delay_days_from),delayEnd=day(row.delay_days_to??end)
  if(delayStart<start||delayStart>delayEnd||delayEnd>end||String(row.delay_rate_locked)!=='1.75')throw calcError('请核对迟延起止与日万分之 1.75 的试算参数')
  const rest={principal:money(row.principal_yuan,'本金'),cost:money(row.fee_yuan,'费用'),interest:0n}
  const steps=[],interestSegments=[],doubleSegments=[]
  let prior=start,delayed=0n,unused=0n
  const accrue=until=>{
    const parts=periods(rest.principal,prior,until,rows,row.year_days)
    rest.interest+=sumInterest(parts)
    interestSegments.push(...parts)
    const from=prior>delayStart?prior:delayStart,to=until<delayEnd?until:delayEnd
    if(from<to){
      const days=daysBetween(from,to),interest=roundHalfUp(rest.principal*175n*BigInt(days),1000000n)
      delayed+=interest
      doubleSegments.push({from,to,days,principal_yuan:yuan(rest.principal),interest_yuan:yuan(interest),daily_per_ten_thousand:'1.75'})
    }
    prior=until
    return parts
  }
  for(const payment of payments){
    if(payment.date<start||payment.date>end)throw calcError('还款日期不在案件区间内')
    const parts=accrue(payment.date),before=show(rest)
    const order=payment.allocation||row.deduction_order
    const applied=settle(rest,payment.cents,order)
    unused+=applied.unallocated
    steps.push({date:payment.date,receipt:payment.receipt,amount_yuan:yuan(payment.cents),order,before,applied:show(applied),after:show(rest),interestSegments:parts})
  }
  accrue(end)
  const total=rest.principal+rest.cost+rest.interest+delayed
  return {caseId:row.caseId,label:row.label,...show(rest),delayed_yuan:yuan(delayed),unallocated_yuan:yuan(unused),
    steps,interestSegments,doubleSegments,total_yuan:yuan(total)}
}
export function execution(p,rates){
  if(!Array.isArray(p.cases)||!p.cases.length||p.cases.length>100||!Array.isArray(p.repayments)||p.repayments.length>2000)throw calcError('填写案件及逐笔还款清单')
  const grouped=new Map(),seen=new Map(),unassigned=[]
  for(const row of p.cases){
    if(!row.caseId||grouped.has(row.caseId))throw calcError('案件编号为空或重复')
    grouped.set(row.caseId,[])
  }
  let unused=0n,total=0n
  const duplicates=[]
  for(const item of [...p.repayments].sort((a,b)=>String(a.date).localeCompare(String(b.date)))){
    const date=day(item.date),cents=item.amount_cents===undefined?money(item.amount_yuan):/^\d+$/.test(String(item.amount_cents))?BigInt(item.amount_cents):0n
    if(cents<=0n)throw calcError('还款应为正整数分')
    const receipt=item.receipt_id||item.source_key
    if(receipt){
      const value=JSON.stringify([item.caseId,date,String(cents),item.allocation])
      if(seen.has(receipt)){
        if(seen.get(receipt)!==value)throw calcError('同一回单存在冲突')
        duplicates.push(receipt);continue
      }
      seen.set(receipt,value)
    }
    if(!item.caseId){unused+=cents;unassigned.push({date,receipt,amount_yuan:yuan(cents)});continue}
    if(!grouped.has(item.caseId))throw calcError('还款关联的案件不存在')
    grouped.get(item.caseId).push({date,cents,receipt,allocation:item.allocation})
  }
  const breakdown=[]
  const cases=p.cases.map(row=>{
    const result=calcFiveStage({...row,year_days:row.year_days||p.year_days,deduction_order:row.deduction_order||p.delay_basis},grouped.get(row.caseId),rates)
    total+=money(result.total_yuan);unused+=money(result.unallocated_yuan)
    for(const step of result.steps)breakdown.push({caseId:row.caseId,date:step.date,amount_yuan:step.amount_yuan,
      before:step.before.principal_yuan,after:step.after.principal_yuan,...step.applied,order:step.order})
    for(const [kind,rows] of [['一般利息',result.interestSegments],['迟延加倍',result.doubleSegments]])
      for(const part of rows)breakdown.push({caseId:row.caseId,kind,...part,rate_source:typeof part.rate_source==='object'?JSON.stringify(part.rate_source):part.rate_source})
    return result
  })
  return {cases,breakdown,total_yuan:yuan(total),unallocated_yuan:yuan(unused),unassigned,duplicates,
    notes:['按还款日前余额分段，含首不含尾。迟延加倍单列，不以回款重复抵扣。未分配额另列。试算不认定法律适用。']}
}
