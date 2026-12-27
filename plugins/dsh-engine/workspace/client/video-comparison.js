import { h, useState, useEffect, useRef } from './helpers/ui.js'

const reference = job => ({id:job.id, updatedAt:job.updatedAt, attempt:job.watchOnly ? null : job.attempts.at(-1)?.number})
const stamp = ms => (ms/1000).toFixed(3)+' 秒'
const phase = {running:'正在本机比对', cancelled:'已停止', failed:'未完成', completed:'本轮完成', interrupted:'上次比对中断，请重新发起'}
const detail = asset => '抽取 '+asset.sampled+' 帧，排除 '+asset.excluded.length+' 帧，时间基准 '+asset.timeBasis

function ComparisonItem({item,sourceId,jump}){
  const {asset,ai,candidates,matches}=item
  return h('article',null,
    h('h3',null,asset.fileName+' · '+asset.id),
    h('p',null,detail(asset)+'。候选 '+candidates.length+'，通过几何核对 '+matches.length+'，估算匹配 '+stamp(item.matchedMs)),
    h('p',null,ai.state==='not_requested'?'未启用双模型检测。':ai.state==='sampled'?
      '双模型抽样完成，限 '+ai.sampleTimesMs.length+' 帧，分值见导出文件。':'双模型未覆盖或失败，不能判断是否合成。'),
    asset.excluded.length>0 && h('details',null,h('summary',null,'查看排除帧'),
      asset.excluded.map(f=>h('p',{key:f.frame},f.reason==='decode_failed'?'第 '+f.frame+' 帧解码失败':'低信息帧 ',f.timeMs!=null&&jump(asset.id,f.timeMs)))),
    h('details',{open:matches.length>0},h('summary',null,'原作与待比对画面的时间映射'),
      h('table',null,h('thead',null,h('tr',null,...['原作','待比对','变体','候选判定'].map(label=>h('th',{key:label},label)))),
        h('tbody',null,candidates.map(row=>h('tr',{key:row.suspectMs},
          h('td',null,jump(sourceId,row.sourceMs)),h('td',null,jump(asset.id,row.suspectMs)),
          h('td',null,(row.transform==='mirror'?'镜像':'原向')+(row.cropInsetPct?' · 四边裁切 '+row.cropInsetPct+'%':'')),
          h('td',null,(matches.some(m=>m.suspectMs===row.suspectMs)?'几何匹配':'仅候选')+' · 内点 '+row.inliers+' · 哈希距离 '+row.hamming)))))))
}

export function VideoComparison({job,jobs,api,refresh,seekJob}){
  const [ids,choose] = useState([]), [state,show] = useState({}), [message,report] = useState('')
  const [includeAi,enable] = useState(false), [busy,lock] = useState(false), [nonce,reload] = useState(0)
  const alive = useRef(false)
  useEffect(()=>{
    alive.current = true
    let timer, live = true
    async function poll(){
      try {
        const value = await api('forensics/state?id='+job.id)
        if(!live) return
        show(value)
        if(value.status==='running') timer=setTimeout(poll,1200)
        else if(nonce) await refresh()
      } catch(error) { if(live) report(error.message) }
    }
    poll()
    return ()=>{live=false;alive.current=false;clearTimeout(timer)}
  },[job.id,job.updatedAt,nonce])
  const running = state.status==='running', disabled = busy || running
  const current = jobs.filter(item=>ids.includes(item.id)), result = state.envelope?.result
  async function submit(cancel){
    lock(true);report('')
    try {
      await api(cancel?'cancel':'forensics/compare',cancel?{id:job.id}:{
        source:reference(job), suspects:current.map(reference), includeAi, samples:60})
      if(alive.current) reload(n=>n+1)
    } catch(error) {if(alive.current)report(error.message)}
    finally {if(alive.current)lock(false)}
  }
  const jump = (id,ms) => h('button',{type:'button',onClick:()=>seekJob(id,ms)},stamp(ms))
  return h('details',{className:'video-comparison'},
    h('summary',null,'二创比对 · '+(phase[state.status]||'手动选择视频')),
    h('p',null,'原作 '+job.fileName+' · '+job.id+'。请选择 1 至 4 份待比对任务，每份最多采样 60 帧。'),
    jobs.length<2 && h('p',null,'先在视频提取页添加待比对的视频。'),
    jobs.filter(other=>other.id!==job.id).map(other=>h('label',{key:other.id,className:'video-check'},
      h('input',{type:'checkbox',checked:ids.includes(other.id),disabled:disabled||ids.length>=4&&!ids.includes(other.id),
        onChange:e=>choose(e.target.checked?[...ids,other.id]:ids.filter(id=>id!==other.id))}),other.fileName+' · '+other.id)),
    h('label',{className:'video-check'},h('input',{type:'checkbox',disabled:disabled||!state.weights,checked:includeAi,onChange:e=>enable(e.target.checked)}),
      state.weights?'另测合成线索 · 每份最多六帧':'双模型权重未就绪，暂不可检测合成线索'),
    h('button',{type:'button',disabled:busy||!running&&!current.length,onClick:()=>submit(running)},running?'停止比对':'开始本机比对'),
    h('button',{type:'button',disabled:busy,onClick:()=>{report('');reload(n=>n+1)}},'刷新比对'),
    (message||state.message||state.stale)&&h('p',{role:'alert'},[message,state.message,state.stale].filter(Boolean).join(' · ')),
    result && h('section',null,h('h3',null,(state.status==='completed'?'技术候选':'上次完成的技术候选')+' · '+new Date(result.createdAt).toLocaleString()),
      h('p',null,result.method+' · OpenCV '+result.opencv+' · 原作'+detail(result.source)),
      result.source.excluded.length>0 && h('details',null,h('summary',null,'查看原作排除帧'),
        result.source.excluded.map(f=>h('p',{key:f.frame},f.reason==='decode_failed'?'第 '+f.frame+' 帧解码失败':'低信息帧 ',f.timeMs!=null&&jump(result.source.id,f.timeMs)))),
      h('p',null,result.limitations+' 点击时间回看原件。'),result.comparisons.map(item=>h(ComparisonItem,{key:item.asset.id,item,sourceId:result.source.id,jump}))))
}
