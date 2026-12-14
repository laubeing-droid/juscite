import {pcmWorklet} from './pcm-worklet.js'
import {installVoiceLifecycle} from './voice.js'
import {createElement as h,useEffect,useRef,useState} from 'react'

const button=(label,onClick,disabled=false)=>h('button',{type:'button',onClick,disabled},label)
export function ArchiveQuestion({job,threadId,ask,api,seek}){
  const [question,set]=useState(''),[busy,lock]=useState(false),[error,warn]=useState('')
  const [terms,show]=useState(),[side,select]=useState(''),[consent,confirm]=useState(false)
  const live=useRef(true)
  const input={id:job.id,attempt:job.attempts.at(-1)?.number,revision:job.updatedAt,threadId}
  async function run(fn){
    lock(true);warn('')
    try{await fn()}catch(e){warn(e.message)}finally{lock(false)}
  }
  useEffect(()=>{
    live.current=true
    if(job.options.dictateCorrection)void run(async()=>show(await api('corrections',input)))
    return ()=>{live.current=false}
  },[])
  async function send(){
    const frozen={...input}
    const block=await api('question',frozen)
    if(!live.current)return
    const sideId=await ask(question.trim()+'\n\n'+block.text)
    set('');select(sideId)
    if(consent&&block.next&&live.current)await api('question',{...frozen,action:'grant',confirmed:true,sideId})
  }
  return h('section',null,
    job.kind==='video'&&h('div',null,
      h('h3',null,'按本次档案提问 · 第 '+input.attempt+' 次提取'),
      h('textarea',{value:question,placeholder:'要核对哪一段画面或语音？',onChange:e=>set(e.target.value)}),
      h('p',null,'将把档案文字和问题交给当前 Agent，可能发送给配置的模型。请先核对隐私。原视频不随附。'),
      h('label',null,h('input',{type:'checkbox',checked:consent,onChange:e=>confirm(e.target.checked)}),'超长时允许本次侧会话在 30 分钟内续读此版本'),
      button('使用本次档案提问',()=>run(send),busy||!question.trim()||!ask||!threadId),
      !threadId&&h('small',null,'请先选择对话'),
      side&&button('撤销最近侧会话续读',()=>run(async()=>{await api('question',{action:'revoke',sideId:side});select('')}),busy)),
    terms&&h('div',null,h('h3',null,'本案纠词候选 · 采纳仅记录判断，原转写保持不变'),
      terms.limits&&h('p',null,'已登记 '+terms.limits.count+' 项。跳过重复、长度、数量及字节超限各 '+Object.values(terms.limits.omitted).join(' / ')+(terms.limits.truncated?'。仅列前 1000 项':'')),
      terms.rows.map(row=>h('p',{key:row.id},button((row.timeMs/1000).toFixed(1)+' 秒',()=>seek(row.timeMs)),
        ' '+row.before+' → '+row.after+' · '+row.rule+' ',
        row.status==='pending'?['accepted','rejected'].map(decision=>h('button',{type:'button',key:decision,disabled:busy,
          onClick:()=>run(async()=>show(await api('corrections',{...input,candidateId:row.id,decision})))},decision==='accepted'?'采纳':'拒绝')):
          row.status==='accepted'?'已采纳':'已拒绝'))),
    error&&h('p',{role:'alert'},error))
}

export function SpeechPanel({api,insertApplicationDraft}){
  const [model,setModel]=useState(),[state,update]=useState(''),[rows,show]=useState([]),[partial,preview]=useState()
  const [error,warn]=useState(''),[busy,lock]=useState(false)
  const live=useRef(null),mounted=useRef(true)
  const status=async()=>setModel(await api('speech-models'))
  const perform=async fn=>{
    lock(true);warn('')
    try{await fn()}catch(e){warn(e.message)}finally{lock(false)}
  }
  async function dispose(s,action){
    if(!s||s.closed)return
    s.closed=true
    s.release()
    clearInterval(s.timer)
    s.stream?.getTracks().forEach(track=>track.stop())
    s.node?.disconnect()
    const cleanup=s.context?.close()
    try{
      if(s.ref){
        await api('speech/close',{...s.ref,action})
        if(mounted.current&&action!=='cancel')await read(s,true)
      }
    }finally{
      if(s===live.current)live.current=null
      preview(null)
      if(action==='cancel'){update('cancelled');show([]);localStorage.removeItem('juscite-speech-last')}
      await cleanup
    }
  }
  async function read(s,final=false){
    const result=await api('speech/events?'+new URLSearchParams({id:s.ref.id,cursor:s.cursor}))
    if(s!==live.current||s.closed&&!final)return
    update(result.state);preview(result.partial)
    if(result.error)warn(result.error)
    for(const row of result.events)if(row.cursor>s.cursor){s.rows.push(row);s.cursor=row.cursor}
    show([...s.rows])
    if(!final&&!['opening','running','finishing'].includes(result.state)){s.ref=null;await dispose(s,'ended')}
  }
  useEffect(()=>{
    mounted.current=true
    void status().catch(e=>warn(e.message))
    const id=localStorage.getItem('juscite-speech-last')
    if(id)api('speech/events?id='+encodeURIComponent(id)).then(r=>{
      if(!live.current){show(r.events);update(r.state)}
    }).catch(()=>localStorage.removeItem('juscite-speech-last'))
    return ()=>{mounted.current=false;void dispose(live.current,'cancel').catch(e=>console.error(e.message))}
  },[])
  useEffect(()=>{
    if(!model?.busy)return
    const timer=setInterval(()=>status().catch(e=>warn(e.message)),750)
    return ()=>clearInterval(timer)
  },[model?.busy])
  async function start(){
    const release=installVoiceLifecycle(()=>{void dispose(s,'cancel').catch(e=>warn(e.message))},3600000)
    if(!release)throw Error('麦克风已占用，或窗口不在前台。')
    const s=live.current={release,cursor:0,rows:[],seq:0,queued:0,chain:Promise.resolve()}
    show([]);update('opening')
    try{
      s.ref=await api('speech/open',{})
      if(s.closed){await api('speech/close',{...s.ref,action:'cancel'});return}
      localStorage.setItem('juscite-speech-last',s.ref.id)
      s.context=new AudioContext()
      const url=URL.createObjectURL(new Blob([pcmWorklet],{type:'text/javascript'}))
      try{await s.context.audioWorklet.addModule(url)}finally{URL.revokeObjectURL(url)}
      if(s.closed)return
      s.stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false})
      if(s.closed){s.stream.getTracks().forEach(track=>track.stop());return}
      const node=s.node=new AudioWorkletNode(s.context,'local-pcm')
      const fail=e=>{warn(e.message);void dispose(s,'cancel').catch(err=>warn(err.message))}
      node.onprocessorerror=()=>fail(Error('本机录音处理异常'))
      node.port.onmessage=({data})=>{
        if(s.closed)return
        if(data==='end'){s.ended?.();return}
        if(++s.queued>300){fail(Error('本机录音队列已满'));return}
        const seq=s.seq++
        s.chain=s.chain.then(()=>!s.closed&&api('speech/chunk',{...s.ref,seq,samples:Array.from(data),sampleRate:16000,channels:1})).catch(fail).finally(()=>s.queued--)
      }
      const gain=s.context.createGain()
      gain.gain.value=0
      s.context.createMediaStreamSource(s.stream).connect(node).connect(gain).connect(s.context.destination)
      await s.context.resume()
      if(s.closed)return
      update('running')
      s.timer=setInterval(()=>read(s).catch(fail),650)
    }catch(e){await dispose(s,'cancel');update('failed');throw e}
  }
  async function finish(){
    const s=live.current
    try{
      await new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>reject(Error('尾块超时')),2500)
        s.ended=()=>{clearTimeout(timeout);resolve()}
        s.node.port.postMessage('stop')
      })
      await s.chain
      await dispose(s,'finish')
    }catch(e){await dispose(s,'cancel');throw e}
  }
  const action=(action,path)=>perform(async()=>setModel(await api('speech-models',{action,path})))
  const running=!!live.current
  const disabled=busy||running||model?.busy
  return h('details',null,h('summary',null,'本机口述 · SenseVoice '+(model?.available?'已安装':'未就绪')),
    h('p',null,'仅本机识别 · 音频不上传。模型下载仅访问 '+(model?.downloadHost||'固定模型站')+'。'),
    model&&h('p',null,model.status,' ',model.error,model.busy&&h('progress',{value:model.bytes,max:model.total})),
    model&&h('details',null,h('summary',null,'语音模型 · '+model.modelId+' / '+model.version+' · '+model.files.length+' 件 · sherpa-onnx '+model.runtimeVersion),
      button('逐文件校验',()=>action('verify'),disabled),
      model.error&&model.available&&h('p',null,'上次安装版本仍可用 · '+model.version),
      model.files.map(file=>h('p',{key:file.path,style:{overflowWrap:'anywhere'}},file.path+' · '+file.bytes+' B · '+file.status+' · SHA256 '+file.sha256))),
    button('授权下载或续传模型',()=>action('download'),disabled),
    model?.busy&&button('取消模型作业',()=>action('cancel')),
    h('label',null,'导入官方 .tar.gz ',h('input',{type:'file',accept:'.gz',disabled,onChange:e=>{
      const file=e.target.files?.[0];e.target.value=''
      if(file)void perform(async()=>setModel(await api('speech-models',{action:'import',path:await window.dsGui.getLocalFilePath(file)})))
    }})),
    model?.available&&button('删除模型',()=>action('delete'),disabled),
    h('div',null,button('开始口述',()=>perform(start),disabled||!model?.available),
      button('停止并冲尾',()=>perform(finish),busy||!running),
      button('取消口述',()=>perform(()=>dispose(live.current,'cancel')),!running)),
    h('p',{role:'status'},state,' · 本机识别草稿，待人工核对'),
    rows.map(row=>h('p',{key:row.cursor},(row.startMs/1000).toFixed(1)+'–'+(row.endMs/1000).toFixed(1)+' 秒 ',row.error||row.text)),
    partial&&h('p',null,'临时转写，可能更改 · '+partial.text),
    rows.some(r=>r.text)&&insertApplicationDraft&&button('将已出段落插入草稿',()=>insertApplicationDraft('【本机口述 · 待核】\n'+rows.filter(r=>r.text).map(r=>r.text).join('\n')),running),
    error&&h('p',{role:'alert'},error))
}
