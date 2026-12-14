const keywords=/案号|法院|仲裁|原告|被告|申请人|被申请人|项目|房号|客户|业主|姓名|金额|价款|佣金|提成|回款|扣款|付款|收款|欠款|逾期|违约|合同|协议|日期|时间|结算|备注/
const length=s=>Array.from(s).length
const take=(s,n)=>Array.from(s).slice(0,n).join('')
export const isSpreadsheetFilename=name=>/\.(xls|xlsx|xlsm|csv|tsv)$/i.test(name)

// Data lines are sampled in workbook order. Keep addresses out of the values used to deduplicate keyword hits.
export function summarizeTabularText(text,{filename='材料.xlsx',maxChars=12000,sheets=[],addresses=[]}={}){
 if(!isSpreadsheetFilename(filename))return null
 const budget=Math.max(800,Number.isSafeInteger(maxChars)?maxChars:12000)
 const lines=[],unique=new Set(),matches=[],late=[],clipped=[]
 let columns=0
 for(const [i,raw] of text.split(/\r?\n/).entries()){
  const value=raw.trim()
  if(!value)continue
  const ref=addresses[i]||String(i+1)
  const line=length(value)>260?take(value,248)+'…(已截断)':value
  const row={ref,line,index:i,clipped:value!==line}
  columns=Math.max(columns,raw.split(/[\t,]/).length)
  if(row.clipped){
   clipped.push(ref)
   if(keywords.test(Array.from(value).slice(248).join('')))late.push(ref)
  }
  if(matches.length<36&&keywords.test(line)&&!unique.has(line)){matches.push(row);unique.add(line)}
  lines.push(row)
 }
 const head=lines.slice(0,24),tail=lines.slice(-12)
 const coverage={headRows:head.length,tailRows:tail.length,keywordRows:matches.length,sheets,
  clippedRows:clipped.length,clippedExamples:clipped.slice(0,24),lateKeywordRows:late.length,lateExamples:late.slice(0,24),budget}
 const chunks=[]
 let digest='# 表格材料摘要: '+filename+'\n\n'
 if(!lines.length)digest+='- 原始表格文本为空。\n'
 else{
  digest+='> 仅供定位，未纳入和截断部分未审。不能按样本推算总额，请核对本地全表。截断行 '+clipped.length+'，截断区含关键词 '+late.length+'。\n\n'
  digest+='## 概览\n\n- 原始字符数: '+length(text)+'\n- 非空行数: '+lines.length+'\n'
  for(const {line} of lines.slice(0,8)){
   const cells=line.split(line.includes('\t')?'\t':line.includes('|')?'|':/[,，]/.test(line)?/[,，]/:/[;；]/).map(s=>s.trim()).filter(Boolean)
   if(cells.length>1){digest+='- 可能字段: '+cells.slice(0,24).map(s=>take(s,40)).join(' / ')+'\n';break}
  }
  for(const [title,set] of [['开头样本',head],['关键词行',matches],['结尾样本',tail]]){
   if(!set.length)continue
   digest+='\n## '+title+'\n\n```text\n'
   for(const row of set){
    const start=length(digest)
    digest+='['+row.ref+'] '+row.line+'\n'
    chunks.push({...row,start,end:length(digest)})
   }
   digest+='```\n'
  }
 }
 const chars=Array.from(digest),marker='\n\n【表格摘要已按长度预算截断】\n\n'
 const room=budget-length(marker),left=Math.floor(room*3/4),right=chars.length-(room-left)
 coverage.budgetClipped=chars.length>budget
 if(coverage.budgetClipped)digest=chars.slice(0,left).join('')+marker+chars.slice(right).join('')
 const shown=new Map()
 for(const item of chunks)if(!coverage.budgetClipped||item.end<=left||item.start>=right)shown.set(item.index,item)
 coverage.shown=[...shown.values()].map(({ref,clipped})=>({ref,clipped}))
 coverage.skippedRows=lines.length-shown.size
 coverage.charBudgetUsed=length(digest)
 return {rows:lines.length,columns:sheets.length?Math.max(...sheets.map(s=>s.columns)):columns,coverage,digest}
}

// Only called by the isolated document worker. Raw cells, never the model view, are used for totals.
export function workbookView(XLSX,filePath,filename){
 const book=XLSX.readFile(filePath,{cellText:true,cellDates:true,codepage:65001})
 const sheets=[],addresses=[],lines=[],ranges=[]
 let remaining=1500000,chars=0
 for(const name of book.SheetNames){
  const sheet=book.Sheets[name],ref=sheet['!ref']
  if(!ref){sheets.push({name,range:null,columns:0,rows:0});continue}
  const {s,e}=XLSX.utils.decode_range(ref)
  const rows=e.r-s.r+1,columns=e.c-s.c+1
  remaining-=rows*columns
  if(rows<1||columns<1||remaining<0)throw Object.assign(Error('表格范围超过预算，请拆分'),{code:'TABLE_LIMIT'})
  const info={name,range:ref,rows,columns,totals:[]}
  sheets.push(info)
  ranges.push({sheet,s,e,info})
  for(let r=s.r;r<=e.r;r++){
   const cells=[]
   for(let c=s.c;c<=e.c;c++){
    const cell=sheet[XLSX.utils.encode_cell({r,c})]
    cells.push(String(cell?.w??cell?.v??'').replace(/[\r\n]+/g,' '))
   }
   const line=cells.join('\t')
   if((chars+=line.length)>12000000)throw Object.assign(Error('表格文本过长，请拆分'),{code:'TABLE_LIMIT'})
   lines.push(line)
   addresses.push(name+'!'+(r+1))
  }
 }
 const view=summarizeTabularText(lines.join('\n'),{filename,sheets,addresses})
 const visible=new Set(view.coverage.shown.filter(x=>!x.clipped).map(x=>x.ref))
 for(const {sheet,s,e,info} of ranges){
  for(let c=s.c;c<=e.c;c++){
   let total=0n,sample=0n,count=0,sampled=0,unsupported=0,scale=0
   for(let r=s.r;r<=e.r;r++){
    const cell=sheet[XLSX.utils.encode_cell({r,c})]
    if(cell?.f||cell?.t==='e'){unsupported++;continue}
    if(cell?.v==null||cell.v==='')continue
    if(r===s.r&&cell.t==='s')continue
    const value=String(cell.v)
    if(cell.t!=='n'||!/^-?\d+(?:\.\d+)?$/.test(value)){unsupported++;continue}
    const digits=value.split('.')[1]?.length||0
    if(digits>scale){
     const factor=10n**BigInt(digits-scale)
     total*=factor;sample*=factor;scale=digits
    }
    const n=BigInt(value.replace('.',''))*10n**BigInt(scale-digits)
    total+=n;count++
    if(visible.has(info.name+'!'+(r+1))){sample+=n;sampled++}
   }
   const decimal=n=>{
    const v=(n<0n?-n:n).toString().padStart(scale+1,'0')
    return (n<0n?'-':'')+(scale?v.slice(0,-scale)+'.'+v.slice(-scale):v)
   }
   if(count||unsupported)info.totals.push({column:XLSX.utils.encode_col(c),count,sampled,unsupported,
    ...(count&&!unsupported?{total:decimal(total),sample:decimal(sample)}:{})})
  }
 }
 return view
}
