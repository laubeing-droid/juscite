import { createElement as h, useState, useEffect, useRef } from 'react'
import {ChannelInstall} from './channel-install.js'
import {CloudDrivesPanel} from './cloud-drives.js'
import { QRCodeSVG } from 'qrcode.react'

const row = { display:'flex', gap:8, alignItems:'center', flexWrap:'wrap', marginBlock:8 }
const line = (...children) => h('div',{style:row},...children)
const button = (text,onClick,disabled=false) => h('button',{type:'button',onClick,disabled},text)
const field = (label,value,onChange,type='text') => h('label',null,label,' ',
  h('input',{type,value,onChange:e=>onChange(e.target.value),autoComplete:type==='password'?'new-password':'off'}))
const check = (label,checked,onChange) => h('label',{key:label},
  h('input',{type:'checkbox',checked,onChange:e=>onChange(e.target.checked)}),label)
const alert = text => text && h('p',{role:'alert'},text)
async function request(path,input) {
  const res = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(
    '/v1/dsh/plugin-api/api/juscite-workspace/' + path,input === undefined?'GET':'POST',
    input === undefined ? undefined : JSON.stringify(input))
  const value = JSON.parse(res.body)
  if (!res.ok) throw Error(value.error || '请求失败')
  return value.data
}

function Channel({item,profileId,reload,openThread}) {
  const {provider,enabled,handlerImplemented,configured,needsReconnect,status,configSchema} = item
  const [changes,edit] = useState({}), [error,report] = useState(''), [busy,lock] = useState(false)
  const [pair,show] = useState({}), current = useRef(null)
  const send = (action,body={}) => request('integrations/'+action,{provider,profileId,...body})
  function cancel() {
    const sessionId = current.current
    current.current = null
    if (sessionId) send('pairing',{sessionId,action:'cancel'}).catch(e=>report(e.message))
  }
  useEffect(()=>() => cancel(),[provider,profileId,enabled])
  async function pairAction(action,userId) {
    if (action === 'start') {
      cancel()
      current.current = crypto.randomUUID()
      show({state:'starting'})
    }
    const sessionId = current.current
    if (action === 'apply') show({...pair,state:'applying'})
    lock(true)
    report('')
    try {
      const next = await send('pairing',{sessionId,action,userId})
      if (current.current === sessionId) show({...next,qr:next.state === 'waiting' ? next.qr || pair.qr : ''})
    } catch(e) {
      if (current.current === sessionId) {
        if (!['approve','revoke'].includes(action)) show({state:'error'})
        report(e.message)
      }
    } finally { lock(false) }
  }
  useEffect(()=>{
    if (pair.state !== 'waiting') return
    const timer = setTimeout(()=>pairAction('poll'),1500)
    return ()=>clearTimeout(timer)
  },[pair])
  async function change(action,body) {
    lock(true)
    report('')
    try {
      if (action !== 'refresh') { cancel(); show({}) }
      await send(action,body)
      edit({})
      await reload()
    } catch(e) { report(e.message) }
    finally { lock(false) }
  }
  const label = status === 'available' ? '运行中' : needsReconnect ? '需重连' : configured ? '配置好' : '待配置'
  return h('section',{style:{borderTop:'1px solid #8885',paddingBlock:10}},
    line(h('strong',null,item.label),!handlerImplemented && '未接入 · 尚无连接程序',label,
      button(enabled?'停用':'启用',()=>change(enabled?'disable':'enable'),busy),
      button('刷新',()=>change('refresh'),busy || !enabled),
      button('开始配对',()=>pairAction('start'),busy || !enabled || !item.pairing)),
    item.lastError && h('small',null,item.lastError),
    h('details',null,h('summary',null,'配置和订阅'),
      ...Object.entries(configSchema).map(([key,kind])=>h('div',{key,style:row},
        field(key,changes[key] ?? item.publicConfig[key] ?? '',value=>edit({...changes,[key]:value}),kind==='secret'?'password':'text'),
        button('清除 '+key,()=>change('config',{config:{[key]:''}}),busy))),
      line(button('保存配置',()=>change('config',{config:changes}),busy || !Object.keys(changes).length),
        button('删除集成',()=>window.confirm('删除配置、凭据和订阅？') && change('delete'),busy)),
      ...item.events.map(event=>check(event,item.subscriptions.includes(event),value=>!busy && change('subscribe',{event,enabled:value})))),
    ...item.pending.map(p=>h('div',{key:p.id,style:row},'待人工处理 · '+p.event+' · '+p.receivedAt,
      button('打开当前会话',openThread,!openThread),button('移除候选',()=>change('dismiss',{event:p.id}),busy))),
    pair.state && line(h('span',{role:'status'},({starting:'启动中',waiting:'等待扫码',ready:'待应用',applying:'应用中',
      expired:'已过期',cancelled:'已取消',error:'配对失败',success:'配对成功'})[pair.state]),
      pair.state==='waiting' && pair.qr && h(QRCodeSVG,{value:pair.qr,size:192,bgColor:'#fff',fgColor:'#000'}),
      pair.state==='ready' && button('应用',()=>pairAction('apply'),busy),
      ['starting','waiting','ready','applying'].includes(pair.state) && button('取消配对',()=>{cancel();show({state:'cancelled'})})),
    ...(pair.users || []).map(u=>h('div',{key:u.id},u.id,' ',
      button(u.approved?'撤销':'批准',()=>pairAction(u.approved?'revoke':'approve',u.id),busy))),alert(error))
}

export function ChannelPanel({profileId,openThread}) {
  const [items,set] = useState([]), [query,search] = useState(''), [error,report] = useState('')
  async function reload() {
    try { set(await request('integrations/list?profileId='+encodeURIComponent(profileId))); report('') }
    catch(e) { report(e.message) }
  }
  useEffect(()=>{reload()},[profileId])
  return h('div',null,line(field('搜索渠道和服务',query,search),button('刷新目录',reload)),alert(error),
    ...items.filter(item=>(item.label+item.provider).toLowerCase().includes(query.toLowerCase()))
      .map(item=>h(Channel,{key:item.provider,item,profileId,reload,openThread})))
}

export function WebhookPanel({compact=false}) {
  const [catalog,set] = useState({hooks:[]}), [ledger,update] = useState({attempts:[],totals:[]})
  const [draft,edit] = useState(null), [secret,reveal] = useState(''), [sample,preview] = useState(null)
  const [error,report] = useState(''), [busy,lock] = useState(false)
  async function reload() {
    try {
      const [list,stats] = await Promise.all([request('webhooks/list'),request('webhooks/stats')])
      set(list)
      update(stats)
      report('')
    } catch(e) { report(e.message) }
  }
  useEffect(()=>{reload()},[])
  async function run(action,input) {
    lock(true)
    reveal('')
    preview(null)
    try {
      const result = await request('webhooks/'+action,input)
      if (result.secret) reveal(result.secret)
      if (result.preview) preview(result)
      edit(null)
      await reload()
    } catch(e) { report(e.message) }
    finally { lock(false) }
  }
  const choose = (key,options) => options.map(item=>check(item,draft[key].includes(item),
    value=>edit({...draft,[key]:value?[...draft[key],item]:draft[key].filter(x=>x!==item)})))
  const save = () => run(draft.id?'update':'create',{id:draft.id,events:draft.events,url:draft.url || undefined,
    authorization:draft.authorization,scope:{...draft.scope,
      deliver_only:draft.deliverOnly !== false,skills:(draft.skills || '').split(/[,，\s]+/).filter(Boolean),caseIds:draft.cases.split(/[,，\s]+/).filter(Boolean),fields:draft.fields}})
  return h('section',null,line(h('h3',null,'Webhook'),button('刷新投递账',reload,busy),
    button('新建 Webhook',()=>edit({cases:'',events:[],fields:['status']}),busy)),
    h('p',null,'仅投递所选元数据。新建、编辑或换密钥后需手动启用。测试会发送合成样例。'),
    alert(error),secret && line('签名密钥仅显示一次',h('code',null,secret),button('隐藏密钥',()=>reveal(''))),
    draft && h('fieldset',null,h('legend',null,draft.id?'编辑 Webhook':'新建 Webhook'),
      line(field('HTTPS 地址'+(draft.id?'（留空保留）':''),draft.url || '',url=>edit({...draft,url}),'password'),
        field('Authorization',draft.authorization || '',authorization=>edit({...draft,authorization}),'password'),
        button('清除授权头',()=>edit({...draft,authorization:''}))),
      line(field('案件 ID（逗号分隔）',draft.cases,cases=>edit({...draft,cases}))),
      line('事件',...choose('events',draft.scope?.provider?draft.events:catalog.events)),
      line(field('技能标识（仅作记录）',draft.skills || '',skills=>edit({...draft,skills})),
        check('仅投递',draft.deliverOnly !== false,deliverOnly=>edit({...draft,deliverOnly}))),
      line('字段',...choose('fields',catalog.metadata)),
      line(button('保存并停用',save,busy),button('取消',()=>edit(null),busy))),
    ...catalog.hooks.map(item=>h('div',{key:item.id,style:row},
      h('strong',null,item.url),item.events.join(', '),'案件 '+item.scope.caseIds.join(', '),'字段 '+item.scope.fields.join(', '),
      item.latest || '未投递',button('编辑',()=>edit({id:item.id,scope:item.scope,skills:item.scope.skills.join(','),deliverOnly:item.scope.deliver_only,cases:item.scope.caseIds.join(','),fields:item.scope.fields,events:item.events}),busy),
      button(item.enabled?'停用':'启用',()=>run('toggle',{id:item.id,enabled:!item.enabled}),busy),
      button('测试发送',()=>run('test',{id:item.id}),!item.enabled || busy),
      button('更换密钥',()=>run('rotate',{id:item.id}),busy),
      button('删除',()=>window.confirm('删除此 Webhook 并保留投递历史？') && run('delete',{id:item.id}),busy))),
    sample && h('pre',null,JSON.stringify(sample,null,2)),
    !compact && line('投递统计',...ledger.totals.map(x=>x.result+' '+x.count)),
    !compact && h('div',{style:{overflow:'auto'}},h('table',null,
      h('thead',null,h('tr',null,...['事件 ID','次数','时间','耗时','HTTP','结果','操作'].map(x=>h('th',{key:x},x)))),
      h('tbody',null,...ledger.attempts.map(a=>h('tr',{key:a.id},h('td',null,a.eventId),h('td',null,a.attemptNo),
        h('td',null,a.startedAt),h('td',null,a.durationMs == null?'—':a.durationMs+'ms'),h('td',null,a.statusCode || '—'),
        h('td',null,a.result,' ',a.error,a.retryAt?' 等待自动重试':''),
        h('td',null,!!a.retryable && button('人工重试',()=>run('retry',{id:a.id}),busy))))))))
}

export function IntegrationsPage({profileId='default',activeThreadId,onSelectThread}) {
  const [channels,select] = useState(true), [profile,switchProfile] = useState(profileId)
  useEffect(()=>switchProfile(profileId),[profileId])
  return h('main',{'aria-label':'集成设置',style:{padding:20,overflow:'auto',height:'100%'}},
    line(h('h2',null,'集成'),button('渠道和服务',()=>select(true),channels),button('Webhook 投递',()=>select(false),!channels)),
    channels && h(ChannelInstall,{key:activeThreadId||'none',activeThreadId,onSelectThread}),
    channels && line(field('资料 ID',profile,switchProfile)),
    channels && profile && h(ChannelPanel,{key:profile,profileId:profile,openThread:activeThreadId && onSelectThread ? ()=>onSelectThread(activeThreadId) : undefined}),
    channels && h(CloudDrivesPanel,{}),
    h(WebhookPanel,{key:String(channels),compact:channels}))
}
