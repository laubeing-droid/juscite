import React from 'react'
const {createElement:h,useState,useEffect} = React
const button = (title,onClick,disabled=false)=>h('button',{type:'button',onClick,disabled},title)
const field = (label,value,change,type='text')=>h('label',null,label,
  h('input',{'aria-label':label,value:value??'',type,onChange:e=>change(e.target.value)}))
const select = (label,value,choices,change)=>h('label',null,label,h('select',{'aria-label':label,value:value||'',
  onChange:e=>change(e.target.value)},h('option',{value:''},'请选择'),choices.map(([id,name])=>h('option',{key:id,value:id},name))))
export function DirectoryFields({catalog,values,setValues}) {
  if (!catalog.causeTree) return h('p',{className:'jc-muted'},catalog.directory_note)
  const flatten = (rows,prefix='')=>rows.flatMap(row=>[[row.id,prefix+row.name+' · '+row.id],...flatten(row.children,prefix+row.name+' / ')])
  return h('fieldset',null,h('legend',null,'可选目录，仅记录所选身份，费用类型请手选'),
    select('案由',values.cause_id,flatten(catalog.causeTree),id=>setValues({...values,cause_id:id})),
    select('法院',values.court_id,catalog.courts.map(c=>[c.id,c.name+' · '+c.id]),id=>setValues({...values,court_id:id})))
}

export function ScenarioField({field:spec,value,onChange}) {
  const rows = value ? JSON.parse(value) : undefined
  if (spec.key==='difficulty_rates') return h('div',null,
    field('基础费比例（%）',rows?.base_percent,s=>onChange(JSON.stringify({...rows,base_percent:s||undefined}))),
    field('风险费率（%）',rows?.risk_percent,s=>onChange(JSON.stringify({...rows,risk_percent:s||undefined}))))
  const bonus = spec.key==='bonuses',hour = spec.key==='hourly_nonexcluded'
  const update = (i,key,next)=>onChange(JSON.stringify(rows.map((row,index)=>index===i?{...row,[key]:next}:row)))
  return h('div',null,
    !rows && button(hour?'添加工时段':bonus?'添加奖金':'载入示例分档（非核定标准）',()=>onChange(JSON.stringify(hour||bonus?[{}]:spec.example))),
    bonus && button('确认无奖金或附加项',()=>onChange('[]')),
    bonus && rows?.length===0 && h('p',null,'已明确无奖金或附加项'),
    rows?.map((row,i)=>h('div',{key:i,className:'jc-fields'},
      bonus ? select('奖金分类',row.category,[['included','计入'],['excluded','排除']],v=>update(i,'category',v))
        : hour ? field('成分类别',row.category,v=>update(i,'category',v))
          : field('第 '+(i+1)+' 档累计上限（末档留空不限）',row.up_to_yuan,v=>update(i,'up_to_yuan',v||null)),
      hour && field('时薪（所选币种）',row.component_yuan,v=>update(i,'component_yuan',v)),
      ...(bonus?[['amount_yuan','期间金额']]:hour?[['hours','实际工时']]:spec.key==='bands' && !i?[['fixed_yuan','固定金额']]:[['rate_percent','费率（%）']])
        .map(([key,label])=>field(label,row[key],v=>update(i,key,v))),
      spec.key!=='bands' && button('移除此项',()=>onChange(JSON.stringify(rows.filter((_,j)=>i!==j)))))),
    rows && spec.key!=='bands' && button('增加一项',()=>onChange(JSON.stringify([...rows,{}]))))
}

const blank = {kind:'step_increment',currency:'CNY',brackets:[],verified:false}
const kinds = [['step_increment','步进'],['progressive_percent','累进百分比'],['fixed','定额']]
export function FeeTable({call,run,submit,busy,invalidate}) {
  const [list,setList]=useState([]),[draft,setDraft]=useState(blank),[error,report]=useState('')
  const [amount,amountChange]=useState(''),[date,dateChange]=useState('')
  const set=next=>{invalidate();setDraft(next)}
  const load=async()=>setList((await call('fee-scales')).scales)
  useEffect(()=>{load().catch(e=>report(e.message))},[])
  const change=patch=>set({...draft,...patch,verified:false})
  const fixed=draft.kind==='fixed'
  const save=()=>run(async()=>{
    const {scale}=await call('fee-scales/save',draft)
    set(scale);await load()
  })
  return h('section',null,error && h('p',{role:'alert'},error),
    select('载入费率表',draft.id,list.map(s=>[s.id,s.name+' V'+s.revision+(s.verified?' · 公告已核':' · 未核')]),
      id=>set(list.find(s=>s.id===id)||blank)),button('新建费率表',()=>set(blank)),button('重新载入',()=>run(load)),
    select('计费方式',draft.kind,kinds,kind=>change({kind,brackets:[],base_up_to_yuan:'0'})),
    h('div',{className:'jc-fields'},[['name','表名'],['jurisdiction','适用地区'],['currency','币种'],['source','公告来源'],
      ['reference','公告编号或原文定位'],['as_of','生效日','date'],['expires_on','到期日（含当日）','date'],
      ['base_fee_yuan',fixed?'定额':'基础费'],...fixed?[]:[['base_up_to_yuan','基础费覆盖至']],['minimum_yuan','最低收费']]
      .map(([key,label,type])=>field(label,draft[key],v=>change({[key]:v}),type))),
    draft.brackets.map((row,i)=>h('fieldset',{key:i},h('legend',null,'第 '+(i+1)+' 档'),
      [['from_yuan','累计下界'],['up_to_yuan','累计上界（末档留空不限）'],
        ...draft.kind==='step_increment'?[['step_yuan','每满或不足'],['increment_yuan','每步增加']]:[['rate_percent','费率（%）']]]
        .map(([key,label])=>field(label,row[key],v=>change({brackets:draft.brackets.map((b,j)=>i===j?{...b,[key]:key==='up_to_yuan'&&!v?null:v}:b)}))),
      button('删除档位',()=>change({brackets:draft.brackets.filter((_,j)=>j!==i)})))),
    !fixed && button('增加档位',()=>change({brackets:[...draft.brackets,{from_yuan:draft.brackets.at(-1)?.up_to_yuan??draft.base_up_to_yuan??'0',up_to_yuan:null}]})),
    h('label',null,h('input',{type:'checkbox',checked:draft.verified,onChange:e=>set({...draft,verified:e.target.checked})}),'已核对公告数值，适用性另核'),
    button('保存费率表',save,busy),button('取消编辑',()=>set(blank),busy),
    field('试算日期',date,v=>{invalidate();dateChange(v)},'date'),field('计费金额',amount,v=>{invalidate();amountChange(v)}),
    button('按保存版本试算',()=>submit({scale_id:draft.id,revision:draft.revision,amount_yuan:amount,date}),
      busy||!draft.id||!draft.verified||!list.some(s=>JSON.stringify(s)===JSON.stringify(draft))))
}

export function InstalledTools({call,run,submit,busy,activeThreadId,invalidate}) {
  const [tools,setTools]=useState([]),[id,choose]=useState(''),[params,set]=useState({}),[error,report]=useState('')
  useEffect(()=>{call('tools-catalog').then(r=>setTools(r.tools)).catch(e=>report(e.message))},[])
  const tool=tools.find(t=>t.toolId===id)
  const schema=tool?.inputSchema??{}
  const [confirm,ask]=useState(false)
  const clear=()=>{invalidate();ask(false);choose('');set({})}
  const send=()=>run(async()=>{
    const args={}
    for (const [key,value] of Object.entries(params)) {
      const type=schema.properties[key].type
      if (value!=='') args[key]=type==='string'?value:JSON.parse(value)
    }
    ask(false)
    await submit({tool_id:id,params:args,confirmed:true,threadId:activeThreadId,turnId:confirm})
  })
  const review=()=>run(async()=>{
    invalidate()
    if (!activeThreadId) throw Error('请从当前运行的会话进入计算器')
    const thread=await call('/v1/threads/'+encodeURIComponent(activeThreadId))
    if (thread.id!==activeThreadId || !thread.runningTurnId) throw Error('当前会话无运行回合，请在前台回合中复核')
    ask(thread.runningTurnId)
  })
  return h('section',null,error && h('p',{role:'alert'},error),
    h('p',null,'仅限本人当前前台回合，须选择同一案件。工具审批请在原会话处理。'),
    !tools.length && h('p',null,'当前无获准的计算工具；团队线程归属无法核验时不开放。'),
    select('已装计算工具',id,tools.map(t=>[t.toolId,t.name]),id=>{clear();choose(id)}),
    tool && h('div',null,h('p',null,tool.description),
      Object.entries(schema.properties||{}).map(([key,s])=>field(key+' · '+(s.description||s.type)+(s.type==='string'?'':'（JSON）'),params[key],v=>{invalidate();ask(false);set({...params,[key]:v})})),
      confirm && h('pre',null,JSON.stringify({tool:id,thread:activeThreadId,turn:confirm,params},null,2)),
      confirm ? button('确认调用并保存底稿',send,busy) : button('复核参数',review,busy),
      button('取消调用',clear,busy)))
}
