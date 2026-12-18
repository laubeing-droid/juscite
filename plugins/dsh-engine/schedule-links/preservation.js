const digits='零一二三四五六七八九'
function integer(s){
  const parts=s.replaceAll('〇','零').replace(/[零一二三四五六七八九]/g,c=>digits.indexOf(c)).split('十')
  return parts.length===1?Number(parts[0]):Number(parts[0]||1)*10+Number(parts[1]||0)
}
function iso(y,m,d){
  const date=new Date(Date.UTC(y,m-1,d))
  return date.getUTCMonth()===m-1&&date.getUTCDate()===d&&date.getUTCFullYear()===y?date.toISOString().slice(0,10):null
}
function expiry(date,n,unit){
  const d=new Date(date+'T00:00Z'),day=d.getUTCDate()
  if(unit==='日'||unit==='天')d.setUTCDate(day+n)
  else{
    d.setUTCMonth(d.getUTCMonth()+n*(unit==='年'?12:1),1)
    d.setUTCDate(Math.min(day,new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate()))
  }
  return d.toISOString().slice(0,10)
}
export function preservation(text,locator){
  const result=[]
  for(const line of text.matchAll(/[^。；;\n]+/gu)){
    const quote=line[0].trim()
    if(!/冻结|查封|扣押|保全|解封|解冻|解除|续封/.test(quote))continue
    const assets=quote.match(/银行(?:存款|账户)?|车辆|汽车|房产|房屋|股权|不动产|动产|存款|账户/g)||[]
    const key=quote.match(/(?:账号|账户|尾号|车牌号?|产权证号|标的编号)[：:\s]*((?:[\u4e00-\u9fff](?=[A-Za-z]))?[A-Za-z\d-]{2,})(?![\d年月日])/)?.[1]
    const asset=assets[0]||'未识别',assetKey=(/银行|存款|账户/.test(asset)?'账户':asset==='汽车'?'车辆':asset)+(key?'-'+key:'')
    const dates=[...quote.matchAll(/([\d零〇一二三四五六七八九]{4})\s*[年./-]\s*([\d一二三四五六七八九十]{1,3})\s*[月./-]\s*([\d一二三四五六七八九十]{1,3})日?/g)]
    const values=dates.map(m=>iso(...m.slice(1).map(integer)))
    const releasing=/解封|解冻|解除/.test(quote)
    const release=releasing&&!/未|不得|拟|申请|届时|到期后|不予|不再|可予/.test(quote)
    const first=dates[0],intro=first?quote.slice(0,first.index):''
    const range=dates.length===2&&/至|到|—|~|起/.test(quote.slice(first.index+first[0].length,dates[1].index))
    const start=(!release&&first&&(range||/自\s*$|起算|开始|起始/.test(intro)||/^\s*起/.test(quote.slice(first.index+first[0].length))))?values[0]:null
    const term=quote.match(/(?:期限|为期|起|续封|冻结|查封|扣押|保全)[为：:\s]*([\d一二三四五六七八九十]+)(年|个月|月|日|天)(?![月\d])/)
    const count=term&&integer(term[1])
    const reason=releasing&&!release?'解除效力不明':assets.length!==1?'资产不明确':values.includes(null)?'日期无效':release?(values.length!==1?'解除日待核':''):
      !start?'unknownStart':dates.length>1&&!range||dates.length>2?'起止区间不明确':range&&values[1]<start?'先后次序异常':!range&&!(count>0&&count<1000)?'期限不明':''
    const date=reason?null:release?values[0]:range?values[1]:expiry(start,count,term[2])
    const offset=line.index+line[0].indexOf(quote)
    result.push({...locator,sourceId:locator.materialId,sourceRevision:locator.revision,occurrence:result.length,offset,end:offset+quote.length,quote,assetKey,start,date,reason,release,
      title:assetKey+(release?'解除复核':'保全到期'),ruleVersion:'preservation/1',needsConfirm:true,
      basis:reason|| (release?'原文解除日期':range?'原文明示到期':term[0]+' · 起日加期间，UTC 对应日，月底夹取，不推断法定顺延')})
  }
  return result
}
