import React from 'react'
const {createElement:h,useState,useEffect}=React
const call=async(path,body)=>{
  const response=await (window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-workspace/'+path,
    body===undefined?'GET':'POST',body===undefined?undefined:JSON.stringify(body))
  const result=JSON.parse(response.body)
  if(!response.ok)throw Error(result.error?.message||result.error||'请求失败')
  return result
}
function save(data,name){
  const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0))
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([bytes]))
  link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),3000)
}
function useRequest(){
  const [message,tell]=useState(''),[busy,lock]=useState(false)
  async function run(fn){
    lock(true);tell('')
    try{await fn()}catch(error){tell(error.message)}finally{lock(false)}
  }
  const button=(label,fn,off=false)=>h('button',{type:'button',disabled:busy||off,onClick:()=>run(fn)},label)
  return {button,busy,run,tell,status:h('p',{role:'status'},busy?'处理中…':message)}
}
const page={padding:24,height:'100%',overflow:'auto',color:'var(--ds-text)',background:'var(--ds-background)'}
const line={display:'flex',alignItems:'center',flexWrap:'wrap',gap:12,marginBlock:16}
const select=(label,value,change,items)=>h('label',null,label,h('select',{value,onChange:e=>change(e.target.value)},
  h('option',{value:''},'请选择'),...items.map(row=>h('option',{key:row.id,value:row.id},row.name))))
const statusLabels={matched:'金额及日期匹配',conflict:'金额冲突',missing_date:'缺日期',candidate:'待核候选',unmatched:'未匹配',statement:'对账单'}
export function FinanceSortPage(){
  const {run,busy,tell,status,button}=useRequest()
  const [cases,load]=useState([]),[caseId,choose]=useState(''),[jobs,populate]=useState([]),[jobId,pick]=useState('')
  const [files,read]=useState([]),[result,set]=useState(null),[tolerance,change]=useState(0),[model,edit]=useState(''),[consent,agree]=useState(false)
  useEffect(()=>{run(async()=>load((await call('finance-sort')).cases.map(c=>({id:c.id,name:c.title}))))},[])
  async function preview(){
    const job=jobs.find(j=>j.id===jobId)
    const items=job?job.items.map(item=>({jobId,revision:item.revision,materialId:item.materialId})):[]
    for(const file of files){
      const bytes=new Uint8Array(await file.arrayBuffer())
      let text=''
      for(let i=0;i<bytes.length;i+=32768)text+=String.fromCharCode(...bytes.subarray(i,i+32768))
      items.push({name:file.name,base64:btoa(text)})
    }
    set(await call('finance-sort/preview',{caseId,items,tolerancePct:tolerance,useModel:consent,confirmModel:consent,model}))
  }
  return h('section',{style:page},h('h1',null,'对账整理'),h('p',null,'只生成衍生副本。图片、PDF 请选择已在材料批处理完成文字识别的批次。未识别材料保留原件并标明原因。'),
    h('fieldset',{disabled:busy,style:{border:'none',padding:0}},h('div',{style:line},
      select('所属案件',caseId,id=>{choose(id);pick('');populate([]);read([]);set(null);agree(false)
        if(id)run(async()=>populate((await call('finance-sort?caseId='+encodeURIComponent(id))).jobs))},cases),
      select('材料批次',jobId,id=>{pick(id);set(null);agree(false)},jobs.map(j=>({id:j.id,name:j.createdAt+' · '+j.items.length+' 件'}))),
      h('label',null,'补充文件',h('input',{key:caseId,type:'file',multiple:true,disabled:!caseId,onChange:e=>{read([...e.target.files]);set(null);agree(false)}})),
      h('label',null,h('input',{type:'checkbox',checked:tolerance===1,onChange:e=>{change(e.target.checked?1:0);set(null)}}),'本批允许 1% 金额误差')),
      h('details',null,h('summary',null,'可选模型辅助'),
        h('input',{value:model,placeholder:'已配置的模型标识',onChange:e=>{edit(e.target.value);agree(false);set(null)}}),
        h('label',null,h('input',{type:'checkbox',disabled:!model,checked:consent,onChange:e=>{agree(e.target.checked);set(null)}}),'同意本批已识别文本交给所选模型提取待核提示，可能出网')),
      h('div',{style:line},button('预览匹配',preview,!caseId||!files.length&&!jobId),
        button('已核对，确认整理',async()=>set(await call('finance-sort/reconcile',{batchId:result.batchId,confirm:true})),!result||result.confirmed),
        button('导出 ZIP',async()=>{
          const answer=await call('finance-sort/export',{batchId:result.batchId})
          save(answer.base64,'材料整理.zip')
          tell('衍生材料 '+answer.fileCount+' 件，跳过 '+answer.skipped.length+' 件。'+answer.skipped.map(i=>answer.items[i].name).join('、'))
        },!result?.confirmed))),
    status,result&&h('div',null,h('p',null,'本批金额容差 '+result.tolerancePct+'%，签字识别仅为候选。'),
      ...result.items.map(row=>h('div',{key:row.id,style:{...line,borderBottom:'1px solid var(--ds-border)'}},
        h('strong',null,(row.id+1)+' · '+row.name),row.date||row.month||'月份待核',row.amountCents!=null?row.amountCents+' 分':'金额待核',
        h('span',{style:{color:row.status==='conflict'?'var(--ds-danger,red)':row.status==='matched'?'var(--ds-success,green)':'var(--ds-text-muted)'}},statusLabels[row.status]),
        row.statementId!=null?'对应第 '+(row.statementId+1)+' 件，第 '+(row.line+1)+' 行':'',row.signature==='candidate'?'签字线索待核':'签名待核',
        row.errors.join('、'),row.modelHint&&h('details',null,h('summary',null,'模型提示，待核'),row.modelHint)))))
}

export function ReportsPage(){
  const {run,busy,button,status}=useRequest()
  const [catalog,load]=useState([]),[id,choose]=useState(''),[params,edit]=useState({groupBy:'owner'})
  const [result,set]=useState(null),[filter,drill]=useState(''),[view,switchView]=useState('bar')
  useEffect(()=>{run(async()=>load((await call('reports')).reports))},[])
  const change=(key,value)=>{edit({...params,[key]:value});set(null);drill('')}
  const report=catalog.find(r=>r.id===id)
  const points=result?.groups.map(g=>g.amount??g.count)||[]
  const peak=Math.max(1,...points)
  const download=format=>async()=>save((await call('reports/export',{snapshotId:result.snapshotId,format})).base64,id+'.'+format)
  return h('section',{style:page},h('h1',null,'参数报表'),
    h('fieldset',{style:{...line,border:'none',padding:0},disabled:busy},
      select('可用目录',id,value=>{choose(value);set(null);drill('')},catalog.map(r=>({...r,name:r.name+(r.available?'':' · 未就绪')}))),
      ...['from','to','owner','matter'].map((k,i)=>h('label',{key:k},['从','至','承办人','事项'][i],
        h('input',{type:i<2?'date':'text',value:params[k]||'',onChange:e=>change(k,e.target.value)}))),
      select('分组',params.groupBy,v=>change('groupBy',v),[{id:'owner',name:'人员'},{id:'month',name:'月份'},{id:'matter',name:'事项'}]),
      button('生成报表',async()=>{drill('');set(await call('reports/run',{id,params}))},!report?.available)),
    status,result&&h('div',null,h('p',null,'取数时点 '+result.asOf+' · 当前权限内 '+result.caseIds.length+' 案 · '+result.rows.length+' 条'+
      (result.amount===undefined?'':' · 标的总额 '+result.amount.toFixed(2)+' 元')),
      h('div',{style:line},button('柱状图',()=>switchView('bar')),button('折线图',()=>switchView('line')),
        button('全部明细',()=>drill('')),button('导出完整 XLSX',download('xlsx')),button('导出完整 ODS',download('ods'))),
      points.length>0&&h('svg',{viewBox:'0 0 600 145',width:'100%',height:150,role:'img','aria-label':'按组汇总，点击下方组名查看明细'},
        view==='line'?h('polyline',{fill:'none',stroke:'currentColor',strokeWidth:2,points:points.map((v,i)=>[(i+.5)*600/points.length,140-v*130/peak].join(',')).join(' ')}):
          points.map((v,i)=>h('rect',{key:i,x:(i+.2)*600/points.length,y:140-v*130/peak,height:v*130/peak,width:360/points.length,fill:'currentColor'}))),
      h('div',{style:line},...result.groups.map(g=>button(g.key+' · '+(g.amount??g.count),()=>drill(g.key)))),
      filter&&h('p',null,'已下钻 '+filter+'，导出仍包含本次完整报表。'),
      h('table',{style:{width:'100%',textAlign:'left'}},h('thead',null,h('tr',null,...result.headers.map(s=>h('th',{key:s},s)))),
        h('tbody',null,result.rows.map((row,i)=>filter&&result.sources[i].group!==filter?null:h('tr',{key:i},...row.map((v,k)=>h('td',{key:k,style:{whiteSpace:'pre-wrap'}},v))))))))
}

