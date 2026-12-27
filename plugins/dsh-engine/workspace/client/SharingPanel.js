import { h, useState, row, btn as button } from './helpers/ui.js'
const roles={viewer:'只读',suggestor:'修订与批注',editor:'编辑'}
const kinds={document:'文书',chat:'会话',attachment:'附件'}
const field=(label,name,type='text',props={})=>h('label',null,label,h('input',{name,type,required:true,...props}))
const choices=(values,props)=>h('select',props,Object.entries(values).map(([value,title])=>h('option',{value,key:value},title)))
const form=(title,onSubmit,...children)=>h('form',{style:row,onSubmit:e=>{
  e.preventDefault();onSubmit(Object.fromEntries(new FormData(e.currentTarget)))
}},...children,h('button',{type:'submit'},title))
const dataFile=(filename,bytes,title)=>h('a',{download:filename,href:'data:application/octet-stream;base64,'+bytes},title)

function ChatShareSection({id,messages,setMessages,selected,setSelected,snapshot,setSnapshot,clearSelection,call,run}){
  return h('div',null,
    button('读取可选消息',()=>run(async()=>{clearSelection();setMessages((await call('guest',{action:'choices',threadId:id})).messages)})),
    messages.map(m=>h('label',{key:m.id,style:row},h('input',{type:'checkbox',checked:selected.includes(m.id),
      onChange:e=>{setSnapshot();setSelected(e.target.checked?[...selected,m.id]:selected.filter(x=>x!==m.id))}}),
      m.kind==='user_message'?'提问':'答复',m.text)),
    button('预览快照',()=>run(async()=>setSnapshot(await call('snapshot',{threadId:id,include:selected})))),
    snapshot&&h('div',null,h('pre',{style:{whiteSpace:'pre-wrap'}},JSON.stringify(snapshot.snapshot,null,2)),
      h('p',null,'导出后无法召回副本。'),
      h('a',{download:'会话快照.json',href:'data:application/json;charset=utf-8,'+encodeURIComponent(JSON.stringify(snapshot.snapshot,null,2))},'确认并另存 JSON'),
      button('取消',()=>setSnapshot())))
}

function AdminPrivateSection({call,run,setNotice,content,setContent}){
  const [privateList,setPrivate]=useState([]),[cursor,setCursor]=useState()
  const privatePage=async(after=0)=>{const page=await call('private?after='+after);setPrivate(page.items);setCursor(page.after)}
  const access=(target,action)=>run(async()=>{
    const value=await call('private',{...target,action})
    if(action==='read')setContent(value)
    else setNotice(action==='open'?'已登记打开，请点击读取。':'已关闭访问。')
  })
  return h('div',null,
    button('读取私有目录',()=>run(()=>privatePage())),
    privateList.map(item=>h('div',{style:row,key:item.kind+':'+item.resourceId},item.kind,item.resourceId,
      button('登记打开',()=>access(item,'open')),button('读取',()=>access(item,'read')),button('关闭',()=>access(item,'close')))),
    cursor&&button('下一页',()=>run(()=>privatePage(cursor))),
    content&&(content.contentBase64?dataFile('只读.docx',content.contentBase64,'读取只读文书'):h('pre',null,JSON.stringify(content.content||content.snapshot,null,2))))
}

function RedactedDownloadSection({call,run,setReceipt}){
  const [copy,setCopy]=useState(),[downloads,setDownloads]=useState([])
  const tokens=async()=>setDownloads((await call('share-download')).items)
  return h('div',null,h('h4',null,'去敏副本限时下载'),
    h('p',null,'未确认去敏副本时仅可本地导出。'),
    form('取回待确认的副本',input=>run(async()=>{setCopy();setCopy(await call('share-download',{...input,action:'preview'}))}),field('已复核文书任务标识','fileFid')),
    copy&&h('div',null,dataFile(copy.fileName,copy.base64,'下载并检查待发副本'),
      form('确认已核对并签发一次性链接',input=>run(async()=>{
        const link=await call('share-download',{action:'issue',previewId:copy.previewId,confirmed:true,ttlMinutes:Number(input.ttl)})
        setCopy();setReceipt(link.url);await tokens()
      }),field('有效分钟','ttl','number',{min:1,max:1440,defaultValue:10})),button('取消',()=>setCopy())),
    button('刷新下载记录',()=>run(tokens)),
    downloads.map(d=>h('div',{key:d.id,style:row},d.fileName,new Date(d.expiresAt).toLocaleString(),
      d.usedAt?'已使用':d.revokedAt?'已撤销':d.expiresAt<=Date.now()?'已过期':
      button('撤销下载',()=>run(async()=>{await call('share-download',{action:'revoke',id:d.id});await tokens()})))))
}

export function SharingPanel({prefs,members,call}){
  const [notice,setNotice]=useState(''),[loading,setLoading]=useState(false),[kind,setKind]=useState('document'),[id,setId]=useState('')
  const [receipt,setReceipt]=useState(),[list,setList]=useState([]),[messages,setMessages]=useState([]),[selected,setSelected]=useState([])
  const [snapshot,setSnapshot]=useState(),[content,setContent]=useState(),owner=prefs.role==='owner'
  async function run(work){
    setNotice('');setReceipt();setContent();setLoading(true)
    try{await work()}catch(error){setNotice(error.message)}finally{setLoading(false)}
  }
  const clearSelection=()=>{setSnapshot();setSelected([]);setMessages([])}
  async function refresh(){
    const {grants,enabled}=await call('guest')
    setList(grants)
    if(!enabled)setNotice('对外分享未启用。仅可在本机导出。')
  }
  const update=input=>run(async()=>{await call('guest',input);await refresh();setNotice('权限已生效，原读取订阅将断开。')})
  function share(input){
    if(kind==='chat'&&!snapshot){setNotice('请先预览勾选的消息和引文，再生成邀请。');return}
    return run(async()=>{
      const result=await call('guest',{action:'issue',kind,resourceId:id,include:selected,previewVersion:snapshot?.previewVersion,caseId:input.caseId,
        role:input.role,expiresAt:Date.now()+Number(input.minutes)*60000})
      setReceipt('/share/guest#'+result.token);await refresh()
    })
  }
  return h('fieldset',{disabled:loading},
    h('legend',null,'受邀访问与对外交付'),
    h('p',null,'选择已登记的对象。会话只分享勾选的消息，附件需单独邀请。'),
    h('div',{style:row},
      choices(kinds,{'aria-label':'分享对象',value:kind,onChange:e=>{setKind(e.target.value);setId('');clearSelection()}}),
      field(kind==='attachment'?'案件登记库文件区相对路径（非外接目录）':'对象标识','id','text',{value:id,onChange:e=>{setId(e.target.value);clearSelection()}})),
    kind==='chat'&&h(ChatShareSection,{id,messages,setMessages,selected,setSelected,snapshot,setSnapshot,clearSelection,call,run}),
    form('生成单次邀请',share,kind==='attachment'&&field('案件标识','caseId'),
      choices(kind==='document'?roles:{viewer:'只读'},{name:'role','aria-label':'协作角色'}),
      field('有效分钟','minutes','number',{min:1,defaultValue:60})),
    button('刷新授权列表',()=>run(refresh)),
    list.map(g=>h('div',{key:g.id,style:row},kinds[g.kind],g.resourceId,new Date(g.expiresAt).toLocaleString(),
      g.status==='revoked'?'已撤销':g.expiresAt<=Date.now()?'已过期':g.status==='pending'?'待领取':'已领取',
      g.status!=='revoked'&&g.expiresAt>Date.now()&&h('span',null,
        g.kind==='document'&&choices(roles,{value:g.role,'aria-label':'变更角色',onChange:e=>update({id:g.id,action:'role',role:e.target.value})}),
        button('撤销',()=>update({id:g.id,action:'revoke'}))))),
    owner&&h('div',null,h('h4',null,'私有内容权限'),
      members.filter(m=>m.role==='admin'&&!m.disabledAt).map(m=>h('div',{key:m.id,style:row},m.displayName,
        [true,false].map(enabled=>h('button',{key:String(enabled),type:'button',onClick:()=>run(async()=>{
          await call('private',{action:'permit',principalId:m.id,enabled})
          setNotice(enabled?'管理员可查看目录，正文须逐件打开。':'已撤销并关闭既有访问。')
        })},enabled?'授权':'收回'))))),
    prefs.role==='admin'&&h(AdminPrivateSection,{call,run,setNotice,content,setContent}),
    owner&&h(RedactedDownloadSection,{call,run,setReceipt}),
    receipt&&h('div',null,'仅显示一次。使用已授权的服务地址及以下路径，勿公开转发。',h('input',{readOnly:true,value:receipt,onFocus:e=>e.target.select()}),
      button('隐藏',()=>setReceipt())),
    notice&&h('p',{role:'status'},notice))
}
