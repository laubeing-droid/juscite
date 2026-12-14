import React,{useState,useEffect,useRef} from 'react'
const h=React.createElement

export function EvidencePanel({caseId,api,button,control}){
  const [rows,setRows]=useState([]),[materials,setMaterials]=useState([]),[index,select]=useState(0)
  const [material,choose]=useState(''),[note,writeNote]=useState(''),[purpose,writePurpose]=useState('')
  const [task,track]=useState(null),[error,report]=useState(''),[busy,lock]=useState(false)
  const [confirmSignature,confirm]=useState(false),password=useRef(null),[order,sort]=useState([])
  const row=rows[index],items=row?.items||[],selected=materials.find(m=>m.id===material)
  const active=task&&['processing','pending'].includes(task.status)
  const act=async fn=>{
    lock(true);report('')
    try{await fn()}catch(e){report(e.message)}finally{lock(false)}
  }
  const lists=(action,fields)=>api('/evidence-lists',{caseId,action,...fields})
  const load=async()=>{
    const data=await lists('read')
    setRows(data.lists);setMaterials(data.materials)
  }
  const query=(id,download=false)=>api('/volumes/supplement?'+new URLSearchParams({caseId,jobId:id,download:download?'1':'0'}))
  useEffect(()=>{
    sort(items.map(i=>i.id))
    track(row?.latest||null)
    confirm(false)
    if(password.current)password.current.value=''
  },[row])
  useEffect(()=>{
    if(!active)return
    let live=true
    const timer=setTimeout(async()=>{
      try{const result=await query(task.id);if(live)track(result.task)}
      catch(e){if(live){report(e.message);track(null)}}
    },500)
    return ()=>{live=false;clearTimeout(timer)}
  },[task])
  function secrets(){
    const value=password.current.value
    password.current.value=''
    return value?[value]:[]
  }
  const target=()=>({listId:row?.id,revision:row?.revision})
  const change=(action,fields={})=>act(async()=>{
    const source=action==='add'||action==='replace'?{
      materialId:selected.id,sourceRevision:selected.revision,passwords:secrets()
    }:{}
    const result=await lists(action,{...target(),...source,...fields})
    if(action==='create')select(result.lists.length-1)
    if(action==='add'){writePurpose('');writeNote('')}
    await load()
  })
  const run=action=>act(async()=>{
    const {task}=await api('/volumes/supplement',{caseId,...target(),action,ids:order,confirmSignature,passwords:secrets()})
    confirm(false);track(task)
  })
  const download=()=>act(async()=>{
    const result=await query(task.id,true)
    track(result.task)
    const blob=new Blob([Uint8Array.from(atob(result.content),c=>c.charCodeAt(0))],{type:'application/pdf'})
    const url=URL.createObjectURL(blob)
    const a=document.createElement('a')
    a.href=url;a.download=(result.task.stale?'历史快照-':'')+'证据卷-'+task.id+'.pdf'
    a.click();setTimeout(()=>URL.revokeObjectURL(url),30000)
  })
  function move(i,n){
    const next=order.slice()
    next.splice(i+n,0,...next.splice(i,1))
    sort(next)
  }
  const field=(name,value,fn)=>h('input',{style:control,placeholder:name,'aria-label':name,value,onChange:e=>fn(e.target.value)})
  const section={display:'flex',flexWrap:'wrap',gap:8,alignItems:'center',margin:'10px 0'}
  const failure=task?.failure
  const reason={PASSWORD_REQUIRED:'密码不正确或未提供',PDF_SIGNATURE_CONFIRM_REQUIRED:'签名文档需要确认',volume_interrupted:'处理意外中断，请重试',evidence_changed:'原件已更新，请替换明细'}
  let start=2
  return h('details',{style:{margin:'12px 0'},onToggle:e=>{if(e.currentTarget.open)act(load)}},
    h('summary',null,'证据工作台 · 清单与补充卷'),
    h('div',{style:section},
      ...rows.map((r,i)=>button('清单'+r.kind+' · '+r.items.length+'件',()=>select(i),busy||i===index,{key:r.id})),
      button('新建清单',()=>change('create',{previousListId:rows.at(-1)?.id??null}),busy||rows.length>=6),
      button('刷新材料',()=>act(load),busy)),
    error&&h('p',{role:'alert'},error),
    row&&h('section',null,
      h('strong',null,'证据清单'+row.kind+' · 版本 '+row.revision),
      h('div',{style:section},
        h('select',{style:{...control,maxWidth:'100%'},'aria-label':'本案原件',value:material,onChange:e=>choose(e.target.value)},
          h('option',{value:''},'选择已登记的原件'),...materials.map(m=>h('option',{value:m.id,key:m.id},m.name))),
        field('证明目的',purpose,writePurpose),field('备注',note,writeNote),
        button('加入明细',()=>change('add',{note,purpose}),busy||!selected)),
      h('div',{style:section},
        h('input',{ref:password,type:'password',autoComplete:'off',style:control,placeholder:'本次密码（如需）','aria-label':'本次密码'}),
        h('label',null,h('input',{type:'checkbox',checked:confirmSignature,onChange:e=>confirm(e.target.checked)}),'已知合卷无法证明原签名有效')),
      h('p',null,'上下移动调整出卷顺序。保存顺序后，清单与后续清单会连续重编号。'),
      order.map((id,i)=>{
        const item=items.find(t=>t.id===id)
        if(!item)return null
        const from=start
        start+=item.pages
        return h('div',{key:id,style:{...section,borderBottom:'1px solid var(--ds-border)',paddingBottom:8}},
          h('div',{style:{flex:'1 1 210px',overflowWrap:'anywhere'}},
            h('strong',null,item.bates_start+'. '+item.title),
            h('div',null,'编页 '+item.page_start+'–'+item.page_end+' · 目录预估 '+from+'–'+(start-1)),
            h('div',null,[item.purpose,item.note].filter(Boolean).join(' · '))),
          button('上移',()=>move(i,-1),!i||busy),button('下移',()=>move(i,1),i===order.length-1||busy),
          button('替换为所选原件',()=>change('replace',{itemId:id}),busy||!selected),
          button('移出清单',()=>change('remove',{itemId:id}),busy))
      }),
      h('small',null,'目录按一页预估，实际页码以生成后的目录和书签为准。'),
      h('div',{style:section},
        button('保存清单顺序',()=>change('reorder',{ids:order}),busy||!order.some((id,i)=>items[i]?.id!==id)),
        button('合并本清单',()=>run('merge'),busy||!!active||!items.length),
        button('生成带目录补充卷',()=>run('supplement'),busy||!!active||!items.length),
        active&&button('取消合卷',()=>act(()=>api('/volumes/supplement',{action:'cancel',caseId,jobId:task.id})),busy)),
      task&&h('div',{role:'status'},
        task.stale&&h('strong',null,'历史快照 · '),
        ({processing:'处理中',pending:'排队中',failed:'未生成',cancelled:'已取消',completed:'已完成',stale:'旧版产物'})[task.status],
        active&&h('progress',{value:task.progress,max:100}),
        !active&&task.previousId&&button('查看上次成功件',()=>act(async()=>track((await query(task.previousId)).task)),busy),
        failure&&h('p',null,(task.items.find(i=>i.id===failure.itemId)?.title||'合卷')+' · '+(reason[failure.code]||failure.code)),
        task.result&&h('div',null,
          ...task.result.entries.map((r,i)=>h('div',{key:i},r.title+' · '+r.start+'–'+r.end)),
          button(task.stale?'下载历史快照':'下载合卷 PDF',download,busy)))))
}
