import { createElement as h, useEffect, useState, useRef } from 'react'

const line=(...items)=>h('div',{style:{display:'flex',alignItems:'center',flexWrap:'wrap',gap:10,marginBlock:8}},...items)
const button=(label,onClick,disabled=false)=>h('button',{type:'button',onClick,disabled},label)
const mcp='/v1/dsh/plugin-api/api/juscite-workspace/connectors/'
const auth='/v1/settings/model-auth/'
async function request(path,body) {
  const response=await (window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)(path,body?'POST':'GET',body&&JSON.stringify(body))
  const data=JSON.parse(response.body)
  if (!response.ok) throw Error(data.error||data.code||'请求失败')
  return path.startsWith(auth)?data:data.data
}
const statusNames={disconnected:'未连接',authorizing:'等待授权',ready:'可用',error:'连接失败'}
function Model({row,act}) {
  const [model,select]=useState('')
  const {providerId,challenge,loggedIn,models}=row
  const perform=(action,values={})=>act(()=>request(auth+action,{providerId,...values}),action==='test'?'测试完成':'')
  return h('article',null,line(h('strong',null,providerId),loggedIn?'已登录':'未登录',
    !challenge&&button('登录',()=>perform('begin')),
    loggedIn&&button('登出',()=>perform('logout')),
    challenge&&button('取消登录',()=>perform('cancel',{challengeId:challenge.challengeId}))),
    ['failed','expired','cancelled'].includes(row.outcome)&&h('p',null,({failed:'登录或安全存储失败',expired:'登录超时',cancelled:'已取消登录'})[row.outcome]),
    challenge&&h('div',{key:challenge.challengeId},
      challenge.url&&line(button('浏览器中授权',()=>window.dsGui.openExternal(challenge.url)),challenge.userCode&&h('code',null,challenge.userCode)),
      !challenge.type?'等待服务商确认…':h('form',{onSubmit:e=>{
        e.preventDefault()
        const value=e.currentTarget.elements.answer.value
        e.currentTarget.reset()
        perform('respond',{challengeId:challenge.challengeId,value})
      }},h('label',null,providerId==='github-copilot'?'只支持 github.com，请留空确认':challenge.message,
        challenge.type==='select'?h('select',{name:'answer'},challenge.options.map(o=>h('option',{key:o.id,value:o.id},o.label))):
        h('input',{name:'answer',type:'password',autoComplete:'off'})),h('button',{type:'submit'},'提交应答'))),
    loggedIn&&line(h('select',{'aria-label':'测试模型',value:model,onChange:e=>select(e.target.value)},h('option',{value:''},'选择模型'),
      models.map(id=>h('option',{key:id,value:id},id))),button('发送 “Reply OK.” 测试（可能计费）',()=>perform('test',{model}),!models.includes(model))))
}
function ComputerUse() {
  const [state,setState]=useState({})
  const [notice,setNotice]=useState('')
  const [busy,setBusy]=useState(false)
  async function inspect() {
    const read=async path=>{
      const response=await (window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)(path,'GET')
      const body=JSON.parse(response.body)
      if(!response.ok) throw Error(body.error||'状态不可用')
      return body
    }
    const preset=await read('/v1/dsh/plugin-api/api/juscite-workspace/computer-use/status')
    const catalog=await read('/v1/runtime/mcp/catalog')
    const server=catalog.servers.find(row=>row.id==='cua-driver')
    const tools=catalog.tools.filter(row=>row.serverId==='cua-driver').map(row=>row.toolName)
    setState({preset,server,tools})
  }
  async function update(enabled) {
    setBusy(true)
    setNotice('')
    try {
      if(typeof enabled==='boolean'){
        await window.dsGui.setDeepseekConfigFile({preset:'cua-driver',enabled})
        setNotice(enabled?'配置已保存。重启应用后按需连接。':'已停用。请核实已经发出的操作是否生效，勿重复提交。')
      }
      await inspect()
    } catch(error){setNotice(error.message)}
    finally{setBusy(false)}
  }
  const labels={connected:'已连接',disabled:'已停用',deferred:'等待首次调用',connecting:'连接中',error:'连接失败'}
  return h('section',{'aria-label':'本机桌面操作'},
    h('h3',null,'本机桌面操作'),
    h('p',null,'每次操作前请确认应用和目标窗口。锁屏、窗口切换或目标失效时请停止操作并重新选择。最终提交由你完成。'),
    line(button('查看桌面状态',()=>update(),busy),
      state.preset&&button('启用本机驱动',()=>update(true),busy||!!state.server?.enabled),
      button('人工接手并停用',()=>update(false),busy||!window.dsGui?.setDeepseekConfigFile)),
    state.preset&&h('p',null,'目标驱动 · ',state.preset.command,' · ',labels[state.server?.status]||'未在当前运行时启用'),
    state.tools?.length>0&&h('details',null,h('summary',null,'当前已发现 '+state.tools.length+' 个工具'),state.tools.join('、')),
    notice&&h('p',{role:'status'},notice))
}

export function ConnectorSettings() {
  const [rows,setRows]=useState(null),[models,setModels]=useState(null),[hint,setHint]=useState(''),[page,setPage]=useState(0)
  const [logs,setLogs]=useState([]),[waiting,setWaiting]=useState(''),[result,setResult]=useState(null)
  const serial=useRef(0)
  async function refresh() {
    const current=++serial.current
    const [list,history,status]=await Promise.allSettled([request(mcp+'list'),request(mcp+'audit?page='+page),request(auth+'status')])
    if (serial.current!==current) return
    setRows(list.value||false)
    setLogs(history.value||[])
    setModels(status.value?.providers||false)
    setResult(current=>list.value?.connectors.some(c=>c.id===current?.id)?current:null)
  }
  useEffect(()=>{setResult(null);refresh();return ()=>{serial.current++}},[page])
  useEffect(()=>{
    if (models && models.some(r=>r.challenge)) {
      const timer=setTimeout(refresh,1200)
      return ()=>clearTimeout(timer)
    }
  },[models])
  async function act(fn,success='',id='') {
    setHint('');setResult(null)
    try {
      const value=await fn()
      if (id&&value?.result) setResult({id,text:JSON.stringify(value.result,null,2)})
      setHint(value?.approvalId?'已加入待审批':value?.redacted?'返回内容含凭据，已隐藏':success)
    } catch(e) {setHint('操作失败，请检查权限或重连。'+e.message)}
    await refresh()
  }
  const send=(action,body)=>act(()=>request(mcp+action,body),'',body.connectorId)
  const add=e=>{
    e.preventDefault()
    const form=e.currentTarget
    const input=Object.fromEntries(new window.FormData(form))
    act(async()=>{await request(mcp+'register',input);form.reset()})
  }
  return h('section',{style:{maxWidth:800,padding:16,overflowWrap:'anywhere'}},
    line(h('h2',null,'连接器与模型凭据'),button('刷新',refresh)),
    h('p',{role:'status'},hint),
    h('h3',null,'MCP 连接器'),
    rows===false&&h('p',null,'请在访问保护中登录当前账号并确认权限。'),
    rows&&h('div',null,h('p',null,'仅添加可信 HTTPS 服务。授权会打开系统浏览器，调用时参数将发送到登记的工具端点。'),
      h('form',{onSubmit:add},line(...[['name','名称'],['issuer','授权机构 URL'],['transport','MCP 端点 URL'],['clientId','公开客户端 ID']].map(([name,label])=>
        h('label',{key:name},label,' ',h('input',{name,required:true,type:['issuer','transport'].includes(name)?'url':'text'}))),h('button',{type:'submit'},'添加连接'))),
      rows.connectors.map(c=>{
        const connectorId=c.id,busy=waiting===c.id||c.status==='authorizing'
        return h('article',{key:c.id},line(h('strong',null,c.name),busy?'等待授权':statusNames[c.status],c.lastError&&('请重连 '+c.lastError),
          busy?button('取消授权',()=>act(()=>window.dsGui.mcpOauthCancel(connectorId))):
            button('授权',()=>{setWaiting(c.id);act(()=>window.dsGui.mcpOauthStart(connectorId)).finally(()=>setWaiting(''))},!!waiting),
          button('移除',()=>send('remove',{connectorId}),busy)),h('small',null,c.issuer,' → ',c.transport),
          c.tools.map(t=>h('form',{key:t.name,onSubmit:e=>{
            e.preventDefault()
            const json=e.currentTarget.elements.args.value
            act(()=>request(mcp+'call',{connectorId,tool:t.name,args:JSON.parse(json)}),'',c.id)
          }},line(t.name,h('input',{name:'args','aria-label':'JSON 参数',defaultValue:'{}'}),h('button',{type:'submit'},t.readOnly?'发送只读调用':'申请执行')))),
          result?.id===c.id&&h('pre',{style:{whiteSpace:'pre-wrap'}},result.text))
      }),
      h('h3',null,'待审批'),
      rows.pending.map(a=>{
        const body={connectorId:a.connectorId,approvalId:a.id,argsDigest:a.argsDigest,tool:a.tool}
        return h('div',{key:a.id},line(rows.connectors.find(c=>c.id===a.connectorId)?.transport,a.tool,'字段 '+a.summary.join('、')+' · '+a.bytes+' B',a.argsDigest.slice(0,12),
          button('批准并发送',()=>send('approve',body)),button('拒绝',()=>send('reject',body))))
      }),
      h('h3',null,'审计记录'),
      logs.map(l=>h('div',{key:l.id},new Date(l.createdAt).toLocaleString(),' · ',l.connectorId.slice(0,8),' · ',l.action,' ',l.tool,' · ',l.status,' · ',l.durationMs,' ms · ',l.bytes,' B')),
      line(button('上一页',()=>setPage(page-1),page===0),page+1,button('下一页',()=>setPage(page+1),logs.length<20))),
    h(ComputerUse),
    h('h3',null,'模型凭据'),
    models===false&&h('p',null,'请先配置 Pi 模型与 API 密钥，并确认桌面密文存储和访问权限可用。'),
    models&&models.map(row=>h(Model,{key:row.providerId,row,act})))
}
