const React=require('react'),h=React.createElement,{useState}=React
const style={display:'flex',gap:8,flexWrap:'wrap',alignItems:'center',marginBlock:8}
const option=(value,label)=>h('option',{key:value,value},label)
const input=(label,value,set)=>h('label',null,label,' ',h('input',{value,onChange:e=>set(e.target.value)}))

export function InterviewTablePanel({current,update,btn,busy,run,post,download,requestKey}){
  const [search,find]=useState(''),[sort,sortBy]=useState(''),[edit,set]=useState(),[remove,ask]=useState()
  const {rows,listPath}=current.table
  const visible=rows.filter(r=>[r.name,r.address].some(v=>String(v).includes(search)))
  if(sort)visible.sort((a,b)=>String(a[sort]).localeCompare(String(b[sort]),'zh-CN'))
  const move=(from,to)=>{
    const order=rows.map(x=>x.rowItemId)
    if(!order.includes(from)||from===to||sort||busy)return
    const dest=order.indexOf(to)
    order.splice(order.indexOf(from),1)
    order.splice(dest,0,from)
    update('table/reorder',{listPath,order})
  }
  return h('section',{'aria-label':'当事人列表'},
    h('div',{style},input('筛选',search,find),
      h('select',{'aria-label':'查看顺序',value:sort,onChange:e=>sortBy(e.target.value)},
        option('','原顺序，可拖动'),option('name','按姓名'),option('address','按地址')),
      ['csv','docx'].map(format=>btn(format==='csv'?'导出全部 CSV':'导出全部 Word',()=>run(async()=>
        download(await post('table/export',{format,listPath,requestId:requestKey()})))))),
    h('table',{style:{width:'100%',textAlign:'left'}},h('thead',null,h('tr',null,
      ['姓名或单位','详细地址','操作'].map(label=>h('th',{key:label},label)))),
    h('tbody',null,visible.map(({rowItemId,name,address},i)=>{
      const active=edit?.rowItemId===rowItemId
      return h('tr',{key:rowItemId,draggable:!sort&&!busy&&!edit,onDragStart:e=>e.dataTransfer.setData('application/x-interview-row',rowItemId),
        onDragOver:e=>e.preventDefault(),onDrop:e=>{e.preventDefault();move(e.dataTransfer.getData('application/x-interview-row'),rowItemId)}},
        h('td',null,active?input('姓名',edit.name,v=>set({...edit,name:v})):name??'未填'),
        h('td',null,active?input('地址',edit.address,v=>set({...edit,address:v})):address??'未填'),
        h('td',null,active?h('div',{style},btn('保存本行',()=>Promise.resolve(update('table/edit',{listPath,...edit})).then(()=>set())),btn('取消修改',()=>set())):
          remove===rowItemId?h('div',{style},'移除 '+name+'？',btn('确认删除本行',()=>Promise.resolve(update('table/delete',{listPath,rowItemId,confirm:true})).then(()=>ask())),btn('保留',()=>ask())):
          h('div',{style},btn('编辑',()=>set({rowItemId,name,address}),!!edit),btn('删除',()=>ask(rowItemId),!!edit),
            !sort&&btn('上移',()=>move(rowItemId,visible[i-1].rowItemId),!i||!!edit),
            !sort&&btn('下移',()=>move(rowItemId,visible[i+1].rowItemId),i===visible.length-1||!!edit))))
    }))))
}

function parseLabel(s){
  if(/^(true|false|-?\d+|".*")$/.test(s))return JSON.parse(s)
  return s
}
export function MlTrainingPanel({current,btn,busy,post,run,update,download,requestKey,R,answers}){
  const [group,set]=useState(),[opened,open]=useState(false),[text,T]=useState(''),[label,L]=useState('')
  const [prediction,show]=useState(),[key,K]=useState(current.screen.fields[0]?.key||''),[pending,replace]=useState()
  const algorithm=group?.algorithm||'knn'
  const params={algorithm,version:group?.version,groupId:group?.groupId}
  const payload=()=>algorithm==='rf'?JSON.parse(text):text
  const action=(name,fn=()=>({}))=>run(async()=>{
    const requestId=requestKey()
    R(requestId)
    const out=await post('ml/'+name,{...(name==='groups'?{}:params),requestId,...fn()})
    if(name==='export')return download(out)
    if(name==='predict')return show({...out,key})
    show(null);replace(null);set(out)
  })
  if(!opened)return btn('开启本地字段分类',()=>{open(true);action('groups',()=>({algorithm}))})
  return h('section',{'aria-label':'本地分类训练',style:{border:'1px solid var(--ds-border)',padding:10}},
    h('div',{style},h('strong',null,'本地分类 · 仅此会话'),btn('收起',()=>open(false)),
      [['knn','KNN 文本'],['svm','SVM 文本'],['rf','随机森林对象']].map(([algorithm,title])=>btn(title,()=>action('groups',()=>({algorithm}))))),
    group&&h('div',null,
      h('p',null,algorithm.toUpperCase()+' · 样本修订 '+group.trainingRevision+' · '+group.samples.length+' 条 · '+
        (group.trained?'已训 v'+group.trained.revision+' · '+group.trained.count+' 条 · 留出 '+group.trained.holdout+' · 种子 '+(group.trained.seed??'未指定')+(group.needsTraining?' · 当前修改尚未训练':''):'未训练')),
      h('p',null,'仅手动选入才保存样本。请先去除敏感信息。文本标签可用双引号，整数和布尔标签按 JSON 解析。'),
      h('div',{style},h('textarea',{'aria-label':'分类输入',value:text,placeholder:algorithm==='rf'?'{"类型":"借贷","金额":1000}':'输入文本供选样或预测',
        onChange:e=>{T(e.target.value);show(null)}}),input('标签',label,L),
        btn('选入样本',()=>action('samples',()=>({train:true,input:payload(),label:parseLabel(label)}))),
        Object.entries(current.answers).filter(([k,v])=>typeof v==='string'&&algorithm!=='rf'&&current.sampleKeys?.includes(k)).map(([k,v])=>btn('使用已答 '+k,()=>{T(v);show(null)}))),
      h('div',{style},h('label',null,'读取样本文件 ',h('input',{type:'file',accept:'.json',disabled:busy,onChange:e=>{
        const file=e.target.files[0];e.target.value=''
        if(file)run(async()=>{
          if(file.size>2400000)throw Error('样本文件过大')
          const body=await file.text(),obj=JSON.parse(body)
          if(obj.algorithm!==algorithm||!Array.isArray(obj.samples))throw Error('文件与本组算法不一致')
          replace({body,n:obj.samples.length})
        })
      }})),pending&&btn('替换为文件中 '+pending.n+' 条，重新确认',()=>action('samples',()=>({train:true,json:pending.body,replace:true}))),
      btn('导出 JSON',()=>action('export'))),
      group.samples.map(s=>h('div',{style,key:s.id},h('code',{style:{overflowWrap:'anywhere'}},JSON.stringify(s.input)),
        h('span',null,JSON.stringify(s.label)+(s.confirmed?' · 已确认':' · 待核')),
        btn('确认',()=>action('confirm',()=>({sampleId:s.id,confirm:true})),s.confirmed),
        btn('改为上方标签并确认',()=>action('confirm',()=>({sampleId:s.id,confirm:true,label:parseLabel(label)})),!label),
        btn('移除样本',()=>action('confirm',()=>({sampleId:s.id,confirm:true,remove:true}))))),
      h('div',{style},btn('确认全部样本',()=>action('confirm',()=>({all:true,confirm:true}))),
        btn('训练已确认样本',()=>action('train',()=>({confirm:true}))),
        h('select',{'aria-label':'回填字段',value:key,onChange:e=>{K(e.target.value);show(null)}},
          option('','仅预测'),current.screen.fields.map(f=>option(f.key,f.label||f.key))),
        btn('预测',()=>action('predict',()=>({input:payload(),key,train:false})))),
      prediction&&h('div',{role:'status'},prediction.message||('依据 v'+prediction.revision+' · '+(prediction.fallback?'无邻近项，默认标签占位 1.0':algorithm==='knn'?'邻近权重':'类别概率')+'，不表示法律结论可信度'),
        prediction.topk.map((x,i)=>h('p',{key:i},JSON.stringify(x.label)+' · '+x.score)),
        prediction.token&&btn('确认首选并提交本页',()=>update('ml/confirm',{...params,confirm:true,token:prediction.token,values:answers})))))
}
