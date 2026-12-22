import {Forensics} from './security-forensics.js'
import {SpeechPanel,ArchiveQuestion} from './video-speech.js'
import {MediaSettings,MediaDraft} from './media-panel.js'
import { VideoComparison } from './video-comparison.js'
/* Independent page, composed by the existing workspace client entry. No native IPC is added. */
import { resolveReceipt } from './task-file.js'
import { SubtitlePanel, LedgerPanel } from './ledger-panel.js'
  const React = require('react'), h = React.createElement
  const { useState, useEffect, useRef } = React
  const localSources = new Map()
  const prefix = '/v1/dsh/plugin-api/api/juscite-workspace/video/'
  const labels = { pending: '等待处理', running: '处理中', cancelling: '正在停止', cancelled: '已停止', interrupted: '已中断', partial: '部分完成', completed: '处理完成', failed: '处理失败', available: '可用', unavailable: '未就绪', configured: '已配置', disabled: '未启用', transcribed: '已转写', none: '无音轨', silent: '全程静音', not_configured: '未就绪', error: '失败', probing: '视频探测', extracting: '抽帧', grouping: '稳定屏筛选', ocr: '画面文字', vision: '视觉结构', transcribing: '语音转写' }
  const timecode = ms => { const seconds = Math.max(0, Math.floor(ms / 1000)); return [Math.floor(seconds / 3600), Math.floor(seconds % 3600 / 60), seconds % 60].map(value => String(value).padStart(2, '0')).join(':') }
  async function api(action, body) {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(prefix + action, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    const value = JSON.parse(response.body)
    if (!response.ok || value.ok === false) throw new Error(value.message || value.error || '视频操作未完成')
    return value
  }
  function saveBlob(bytes, name, type) { const href = URL.createObjectURL(new Blob([bytes], { type })), link = document.createElement('a'); link.href = href; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(href), 1000) }
  const busyStates = ['pending', 'running', 'cancelling']
  function TranscriptPreview({job}) {
    const [choices,setChoices]=useState([]),[preview,setPreview]=useState(null),[message,setMessage]=useState(''),[busy,setBusy]=useState(false)
    const live=useRef(true)
    useEffect(()=>{live.current=true;return()=>{live.current=false}},[])
    async function confirmExport(){
      setBusy(true)
      try{
        const current=await api('correct-transcript',{id:job.id,assetId:preview.assetId,expectedRevision:preview.sourceVersion})
        if(!live.current)return
        if(JSON.stringify(current)!==JSON.stringify(preview))throw new Error('原稿或规则已变化，请重新预览')
        saveBlob(new TextEncoder().encode(JSON.stringify(preview,null,2)),job.fileName+'-纠词候选.json','application/json')
      }catch(error){setPreview(null);setMessage(error.message)}finally{setBusy(false)}
    }
    async function select(event){
      const assetId=event.target.value
      setPreview(null);setMessage('')
      if(!assetId)return
      setBusy(true)
      try{setPreview(await api('correct-transcript',{id:job.id,assetId,expectedRevision:choices.find(r=>r.assetId===assetId).revision}))}
      catch(error){setMessage(error.message)}finally{setBusy(false)}
    }
    async function load(){
      try{
        const reply=await (window.jusciteRuntimeRequest||window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-skills/assets?type=skill','GET')
        if(!reply.ok)throw new Error('纠词方法目录不可用')
        const list=JSON.parse(reply.body).assets.filter(r=>r.enabled&&!r.hidden&&r.type==='transcript_correction'&&r.replacementRules?.length)
        setChoices(list);setMessage(list.length?'':'请先在方法工坊配置提示词纠词规则')
      }catch(error){setMessage(error.message)}
    }
    return h('details',{onToggle:event=>{if(event.currentTarget.open)load()}},
      h('summary',null,'语音纠词 · 保留原稿'),message&&h('p',null,message),
      h('select',{'aria-label':'选择纠词提示词',onChange:select,disabled:busy},h('option',{value:''},'选择纠词提示词'),...choices.map(r=>h('option',{key:r.assetId,value:r.assetId},r.title+' · '+r.assetId))),
      preview&&h('div',null,h('p',null,preview.assetId+' v'+preview.sourceVersion+' · 候选稿，尚未核验'),
        h('div',{style:{maxHeight:320,overflow:'auto'}},...preview.raw.map((r,i)=>h('p',{key:i},timecode(r.startMs)+' 原稿 '+r.text,h('br'),'纠词 '+preview.corrected[i].text))),
        h('button',{type:'button',disabled:busy,onClick:confirmExport},'确认导出候选稿')))
  }
  function VideoPage({onAskAgent,navigationTarget,activeThreadId,insertApplicationDraft,attachTranscript}={}) {
  const [archiveCaseId, setArchiveCaseId] = useState('')
  const [archiveState, setArchiveState] = useState({})
  const [mediaJobs, setMediaJobs] = useState([])
  const [mediaPrompt, setMediaPrompt] = useState('')
  const [mediaKind, setMediaKind] = useState('image')
  const [mediaProvider, setMediaProvider] = useState('openai')
  const [mediaTab, setMediaTab] = useState('video')
  async function mediaApi(action, body) {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(
      '/v1/dsh/plugin-api/api/juscite-workspace/media-generation/' + action,
      body === undefined ? 'GET' : 'POST',
      body === undefined ? undefined : JSON.stringify(body),
    )
    const value = JSON.parse(response.body)
    if (!response.ok || value.ok === false) throw new Error(value.message || value.error || '生成素材操作未完成')
    return value
  }
  const refreshMediaJobs = async () => {
    try { const res = await mediaApi('jobs'); setMediaJobs(res.jobs || []) } catch {}
  }
  useEffect(() => { refreshMediaJobs() }, [])
  function archiveToCase(job) {
    if (!archiveCaseId.trim()) { setError('请先填写归档案件 ID'); return }
    run(async () => {
      const res = await api('archive-to-case', { id: job.id, caseId: archiveCaseId.trim() })
      setArchiveState(prev => ({ ...prev, [job.id]: res }))
      setNotice('已归档为证据 ' + res.evId + '（' + (res.reviewStatus === 'rejected' ? '已驳回' : res.reviewStatus === 'confirmed' ? '已确认' : '待人工复核') + '）')
      return res
    })
  }
  const reviewLabel = (status) => status === 'rejected' ? '已驳回' : status === 'confirmed' ? '已确认' : 'pending_review（待人工复核）'
  function renderMediaGenerationPanel() {
    return h('section', { className: 'video-intake', 'aria-label': '生成素材' },
      h('h2', null, '生成素材（图 / 视频）· 非证据原件'),
      h('p', { className: 'video-muted' }, '明确指定 provider 与模型生成配图或短视频；产物标注「生成素材」，不覆盖原件分析/ASR/证据原件。'),
      h('div', { className: 'video-options' },
        h('label', null, '类型', h('select', { value: mediaKind, onChange: e => setMediaKind(e.target.value) },
          h('option', { value: 'image' }, '图像'), h('option', { value: 'video' }, '视频'))),
        h('label', null, 'Provider', h('input', { value: mediaProvider, onChange: e => setMediaProvider(e.target.value), placeholder: 'openai / fal / deepinfra' })),
        h('label', null, '提示词', h('input', { value: mediaPrompt, onChange: e => setMediaPrompt(e.target.value), placeholder: '描述要生成的配图或短视频素材' })),
        button('开始生成', () => run(async () => {
          const res = await mediaApi('start', { kind: mediaKind, provider: mediaProvider, prompt: mediaPrompt })
          await refreshMediaJobs()
          return res
        }), { disabled: busy || !mediaPrompt.trim() || !mediaProvider.trim() }),
        button('刷新列表', refreshMediaJobs),
      ),
      mediaJobs.length ? h('ul', null, mediaJobs.map(item => h('li', { key: item.id },
        h('strong', null, '[生成素材] '),
        `${item.kind} · ${item.provider}${item.model ? '/' + item.model : ''} · ${item.status} · ${item.prompt}`,
        item.billingNote ? h('span', { className: 'video-muted' }, ' · ' + item.billingNote) : null,
        ['pending', 'running', 'cancelling'].includes(item.status) && button('取消', () => run(async () => {
          await mediaApi('cancel', { id: item.id }); await refreshMediaJobs()
        })),
      ))) : h('p', { className: 'video-muted' }, '暂无生成素材任务。'),
    )
  }
  const [dictateCorrection,enableTerms]=useState(false),[asrTerms,editTerms]=useState('')
    useEffect(()=>{enableTerms(false);editTerms('')},[activeThreadId])
    const [environment, setEnvironment] = useState(null), [jobs, setJobs] = useState([]), [selected, setSelected] = useState(null)
    const [stereoSpeakers,setStereoSpeakers]=useState(false)
    const [credentials,setCredentials]=useState({}),[engine,setEngine]=useState('general'),[scores,setScores]=useState({})
    const [settingsVersion,setSettingsVersion]=useState()
    async function settingsApi(path,body){
      if(path==='vision/test')return api(path,body)
      setAllowExternal(false)
      setSettingsVersion(undefined)
      if(body&&body.provider!=='vision'&&path==='transcription/saveCredential'){
        const {provider,...fields}=body
        if(!Object.keys(fields).length)throw Error('请填写要保存的字段')
        for(const [key,value] of Object.entries(fields))await api('credentials',{provider,key,value})
      }else if(body&&body.provider!=='vision'&&path==='transcription/clearCredential'){
        await api('credentials/clear',body)
      }else if(path!=='transcription/status')await api(path,body)
      const status=await api('transcription/status')
      setCredentials(status.configured||{})
      setSettingsVersion(status.version)
      return status
    }
    const detectionKey=row=>JSON.stringify([activeThreadId,selected.id,selected.updatedAt,engine,row.id])
    function detection(row){
      const key=detectionKey(row),value=scores[key]
      return h('div',null,button('检测该帧',()=>run(async()=>{
        if(!environment?.forensics?.engines?.[engine]){
          setNotice(environment?.forensics?.instructions||'未配置本机检测模型')
          return
        }
        const response=await api('detect',{id:selected.id,timeMs:row.source?.representativeTimeMs??row.timeMs,threadId:activeThreadId,engine})
        setScores(previous=>({...previous,[key]:response}))
      }),{disabled:busy||running}),value&&h('p',{role:'status'},value.status==='completed'?
        [timecode(value.timeMs),value.engine,'synthetic_score='+value.synthetic_score,'band='+value.band,value.interpretation,value.model,value.version,value.sampling,value.unanalysed].join(' · '):
        '检测未配置或不可用 · '+value.reason))
    }
    const [file, setFile] = useState(null), [path, setPath] = useState(''), [asrProvider, setAsrProvider] = useState('local-whisper'), [visualJudge, setVisualJudge] = useState(false), [allowExternal, setAllowExternal] = useState(false)
    const [notice, setNotice] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false), [digest, setDigest] = useState(null), [candidates, setCandidates] = useState([]), [query, setQuery] = useState(''), [limit, setLimit] = useState(100), [frame, setFrame] = useState(null)
    const kind=/\.(wav|mp3|flac|m4a|aac|ogg)$/i.test(path)?'audio':/\.(jpe?g|png|webp)$/i.test(path)?'image':'video'
    const [reviewId,setReviewId]=useState('')
    const player = useRef(null),pendingSeek=useRef(null)
    const [reference,setReference]=useState(null)
    useEffect(() => () => { if (frame?.url) URL.revokeObjectURL(frame.url) }, [frame?.url])
    const refresh = async () => { const value = await api('jobs'); setJobs(value.jobs); setSelected(previous => previous ? value.jobs.find(job => job.id === previous.id) || null : value.jobs[0] || null) }
    useEffect(()=>{
      let live=true
      setReference(null);pendingSeek.current=null
      const target=navigationTarget?.jobId
      if(target)setSelected(null)
      Promise.all([api('environment'),api('jobs'),api('credentials/status').catch(()=>({unavailable:true})),target?resolveReceipt(activeThreadId,navigationTarget.selectionId):null])
        .then(([env,result,flags,receipt])=>{
          if(!live)return
          setCredentials(flags);setEnvironment(env);setJobs(result.jobs)
          const job=target?result.jobs.find(j=>j.id===target):result.jobs[0]
          if(target){
            const ref=receipt?.selection
            if(!job||ref?.kind!=='video'||ref.sourceId!==target||ref.caseId!==navigationTarget.caseId||
              ref.revision!==navigationTarget.revision||String(job.updatedAt)!==ref.revision||
              (navigationTarget.timeMs!==undefined&&receipt.locator.timeMs!==navigationTarget.timeMs))
              throw Error('视频定位失败或版本已变化')
            setReference(receipt.locator)
            if(!receipt.locator.quote&&receipt.locator.timeMs!==undefined){
              pendingSeek.current={jobId:job.id,timeMs:receipt.locator.timeMs}
              if(!localSources.has(job.id))setNotice('请重新选择同一原件，核对后将定位到 '+timecode(receipt.locator.timeMs))
            }
          }
          setSelected(job||null)
        }).catch(e=>{if(live){setError(e.message);setSelected(null)}})
      return ()=>{live=false}
    },[navigationTarget?.jobId,navigationTarget?.revision,navigationTarget?.selectionId,navigationTarget?.caseId,navigationTarget?.timeMs,activeThreadId])
    useEffect(() => {
      if (!jobs.some(job => busyStates.includes(job.status))) return
      let live = true
      const timer = setInterval(async () => { try { const value = await api('jobs'); if (live) { setJobs(value.jobs); setSelected(previous => previous ? value.jobs.find(job => job.id === previous.id) || null : null) } } catch (error) { if (live) setError(error.message) } }, 1000)
      return () => { live = false; clearInterval(timer) }
    }, [jobs.some(job => busyStates.includes(job.status))])
    useEffect(() => {
      let live = true; setDigest(null); setCandidates([]); setLimit(100); setFrame(null)
      if (!selected) return
      const keys = new Set(selected.artifacts.map(item => item.key))
      Promise.all([
        keys.has('digest') ? api('artifact?id=' + selected.id + '&key=digest') : keys.has('partial') ? api('artifact?id=' + selected.id + '&key=partial') : null,
        keys.has('candidates') ? api('artifact?id=' + selected.id + '&key=candidates&threadId='+encodeURIComponent(activeThreadId||'')) : null,
      ]).then(([value, candidateFile]) => { if (live) { setDigest(value); setCandidates(candidateFile?.candidates || (value?.mergedLines || []).map((line, index) => ({ ...line, id: 'partial-' + index, kind: 'screen_text', reviewStatus: 'unverified' }))) } }).catch(error => { if (live) setError(error.message) })
      return () => { live = false }
    }, [selected?.id, selected?.status, selected?.attempts.length,activeThreadId])
    async function run(action) { setBusy(true); setError(''); setNotice(''); try { const value = await action(); if (value?.job) setSelected(value.job); await refresh(); return value } catch (error) { setError(error.message) } finally { setBusy(false) } }
    async function choose(event) {
      setError(''); const next = event.target.files?.[0]; setFile(next || null); setPath('');setReviewId('');setAllowExternal(false);setVisualJudge(false)
      if (!next) return
      try { const localPath = await window.dsGui.getLocalFilePath(next); if (!localPath) throw new Error('无法取得本机视频路径，请在桌面应用中选择文件'); setPath(localPath) } catch (error) { setError(error.message) }
    }
    async function watch(){
      const result=await api('watch',{filePath:path})
      localSources.set(result.job.id,URL.createObjectURL(file))
      return result
    }
    async function start() { const value = await api('start', { kind,version:settingsVersion,stereoSpeakers:kind==='audio'&&asrProvider==='local-whisper'&&stereoSpeakers,filePath:path,threadId:activeThreadId,dictateCorrection,asrTerms:dictateCorrection?asrTerms:'',asrProvider,visualJudge,reviewId,allowExternal:kind!=='image'&&!['local-whisper','none'].includes(asrProvider)&&allowExternal }); localSources.set(value.job.id, URL.createObjectURL(file)); return value }
    async function bindSource(event) { const original = event.target.files?.[0]; if (!original) return; await run(async () => { const filePath = await window.dsGui.getLocalFilePath(original), value = await api('bind-source', { id: selected.id, filePath }); localSources.set(selected.id, URL.createObjectURL(original)); setNotice('已核对并关联原视频，仅本机回看。'); return value }) }
    async function saveArtifact(item) { const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(item.href+'&threadId='+encodeURIComponent(activeThreadId||''), 'GET'); if (!response.ok) { const failure = JSON.parse(response.body); throw new Error(failure.message || '产物领取失败') } const markdown = item.key === 'report'; saveBlob(new TextEncoder().encode(response.body), selected.fileName + '-' + item.key + (markdown ? '.md' : '.json'), markdown ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8'); setNotice('已交给本机浏览器保存。') }
    async function viewFrame(row) { const ms = row.source?.representativeTimeMs ?? row.timeMs, value = await api('frame-data?id=' + selected.id + '&timeMs=' + ms), bytes = Uint8Array.from(atob(value.contentBase64), character => character.charCodeAt(0)); setFrame({ ...value, bytes, url: URL.createObjectURL(new Blob([bytes], { type: value.mimeType })), timeMs: ms }) }
    function seekJob(jobId,timeMs){
      const job=jobs.find(row=>row.id===jobId)
      if(!job||!Number.isFinite(timeMs)||timeMs<0){setError('没有可定位的授权原件或时间');return}
      if(selected?.id===jobId&&player.current?.readyState){seek(timeMs);return}
      pendingSeek.current={jobId,timeMs}
      setSelected(job)
      if(!localSources.has(jobId))setNotice('请重新选择同一原件，核对后将定位到 '+timecode(timeMs))
    }
    function seek(ms) { if (!player.current) { setError('请先重新选择原视频用于本机回看。'); return } if(Number.isFinite(player.current.duration)&&player.current.duration*1000<ms){setError('所选时间超出原件时长');return} player.current.currentTime = ms / 1000; player.current.pause(); player.current.focus(); setNotice('已定位原视频 ' + timecode(ms)) }
    useEffect(()=>{
      if(player.current?.readyState&&pendingSeek.current?.jobId===selected?.id&&selected) {
        const target=pendingSeek.current;pendingSeek.current=null;seek(target.timeMs)
      }
    },[selected?.id,reference])
    const button = (label, onClick, props = {}) => h('button', { type: 'button', onClick, disabled: busy, ...props }, label)
    const running = jobs.some(job => busyStates.includes(job.status)), filtered = candidates.filter(row => !query || row.text.toLocaleLowerCase().includes(query.toLocaleLowerCase()))
    const gaps = digest?.ledger?.gaps || []
    return h('main', { className: 'juscite-video', 'aria-label': '本机视频提取' },
      h('header', null, h('div', null, h('p', { className: 'video-eyebrow' }, 'MATERIALS · VIDEO'), h('h1', null, '视频提取'), h('p', null, '识别画面文字与语音，回到原视频逐项核对。提取候选不自动认定为法律事实。')), h('div', null, button('原件分析', () => setMediaTab('video'), { 'aria-pressed': mediaTab === 'video' }), button('生成素材', () => { setMediaTab('generated'); refreshMediaJobs() }, { 'aria-pressed': mediaTab === 'generated' }), button('刷新', () => run(async () => { setEnvironment(await api('environment'));await settingsApi('transcription/status'); await refresh(); await refreshMediaJobs() })))),
      mediaTab === 'generated' && renderMediaGenerationPanel(),
      h(Forensics,{api,materials:jobs,selection:selected&&selected.id===navigationTarget?.jobId&&String(selected.updatedAt)===navigationTarget.revision?navigationTarget:null}),
      error && h('p', { role: 'alert', className: 'video-error' }, error), notice && h('p', { role: 'status' }, notice),
      h(SpeechPanel,{key:activeThreadId,api,insertApplicationDraft:text=>insertApplicationDraft?.(text,activeThreadId)}),
      h(MediaSettings,{api:settingsApi,setProvider:setAsrProvider,disabled:busy||running}),
      h('section', { className: 'video-intake' }, h('h2', null, '手动选择音频、视频或单图'), h('label', null, '本机视频文件', h('input', { type: 'file', accept: '.png,.jpg,.jpeg,.webp,video/*,audio/*,.ogv,.oga,.opus,.mkv,.wmv,.flv,.ts', onChange: choose, disabled: busy || running })), file && h('p', null, file.name + ' · ' + (file.size / 1024 / 1024).toFixed(1) + ' MB'),
        kind!=='image'&&h('label',null,h('input',{type:'checkbox',checked:dictateCorrection,disabled:!activeThreadId,onChange:e=>enableTerms(e.target.checked)}),'仅对当前案卷提出同音和案号纠正建议'),
        kind!=='image'&&dictateCorrection&&h('textarea',{value:asrTerms,placeholder:'补充本案人名、法院、案号，每行一项。最多 200 项，每项 2–32 字，合计 16 KiB，不传识别器。',onChange:e=>editTerms(e.target.value)}),
        h('div', { className: 'video-options' }, kind!=='image'&&h('label', null, '音轨处理', h('select', { value: asrProvider, onChange: event => {const provider=event.target.value;setAllowExternal(false);if(provider==='none')setAsrProvider(provider);else run(async()=>{const status=await api('transcription/setProvider',{provider});setCredentials(status.configured||{});setSettingsVersion(status.version);setAsrProvider(provider)})}, disabled: busy || running }, h('option', { value: 'local-whisper' }, '本机语音转写（离线）'), kind==='video'&&h('option', { value: 'none' }, '本次不解析音轨'), environment?.cloud.status === 'owner-connected' && h('option', { value: 'aliyun-funasr' }, '阿里百炼（需自有凭证与出站授权）'), environment?.cloud.status === 'owner-connected' && h('option', { value: 'xfyun-lfasr' }, '讯飞云（需自有凭证与出站授权）'))), h('label', { className: 'video-check' }, h('input', { type: 'checkbox', checked: visualJudge, disabled: busy||running||kind==='audio'||(!reviewId&&environment?.vision.status !== 'configured'), onChange: event => setVisualJudge(event.target.checked) }), reviewId?'确认向已配置视觉端点提交已审副本':'使用已配置的本机视觉模型整理结构')),
        h('p', { className: 'video-muted' }, '默认在本机处理，原视频、抽帧和音轨不外发。成功抽帧、逐帧识别与已转写片段会保留，停止后可重试。'),
        kind==='audio'&&asrProvider==='local-whisper'&&h('label',null,h('input',{type:'checkbox',checked:stereoSpeakers,onChange:e=>setStereoSpeakers(e.target.checked)}),
          '每人独占一个声道（16 kHz PCM16 双声道 WAV）。按声道提示说话人 A/B，不能据此确认身份。'),
        kind==='image'&&h('label',null,'外部视觉仅允许已审副本，填写本人审阅编号并选择同一份已脱敏文件',h('input',{value:reviewId,onChange:e=>{setReviewId(e.target.value);setVisualJudge(false)}})),
        kind!=='image'&&!['local-whisper','none'].includes(asrProvider)&&h('div',null,
          h('span',null,'使用已保存的本机密钥（阿里/讯飞） · '+(credentials.unavailable?'凭据桥不可用':credentials[asrProvider]?'● 密钥已配置':'○ 请先到媒体设置保存密钥')),
          button('授权一次联网检查（不提交音频，服务可能计费）',()=>run(async()=>{
            const result=await api('credentials/probe',{provider:asrProvider,allowExternal:true})
            setNotice((result.reachable?'接口可达 · ':'未确认可达 · ')+result.message)
          }),{disabled:busy||running||!credentials[asrProvider]})),
        kind!=='image'&&!['local-whisper', 'none'].includes(asrProvider) && h('label', { className: 'video-check' }, h('input', { type: 'checkbox', checked: allowExternal, disabled:!settingsVersion||!credentials[asrProvider], onChange: event => setAllowExternal(event.target.checked) }), '我确认允许将此视频音轨送至所选服务，并知悉可能按用量计费；仍须通过当前出站策略。'),
        kind!=='image'&&button('仅播放与引用字幕',()=>run(watch),{disabled:busy||!path}),
        button('开始提取', () => run(start), { disabled: busy || running || !path || (kind!=='image'&&!['local-whisper','none'].includes(asrProvider)&&(!allowExternal||!settingsVersion||!credentials[asrProvider])) }),
        h('details', null, h('summary', null, '处理环境与可选能力'), environment ? h('dl', { className: 'video-environment' }, ['ffmpeg', 'ocr', 'asr', 'vision'].map(key => h(React.Fragment, { key }, h('dt', null, ({ ffmpeg: '视频组件', ocr: '本机文字识别', asr: '本机语音转写', vision: '可选视觉结构' })[key] + ' · ' + (labels[environment[key].status] || environment[key].status)), h('dd', null, environment[key].message))), h('dt',null,'AIGC 帧检测'),h('dd',null,environment.forensics?.status==='configured'?'可用':button('未配置 · 如何安装',()=>setNotice(environment.forensics?.instructions))), h('dt', null, '可选云端转写'), h('dd', null, environment.cloud.message + '。当前：' + (labels[environment.cloud.status] || environment.cloud.status))) : h('p', null, '正在读取本机环境…'))),
      h('div', { className: 'video-layout' }, h('aside', { 'aria-label': '视频任务记录' }, h('h2', null, '任务记录'), jobs.length ? jobs.map(job => button(job.fileName + ' · ' + job.id.slice(-6) + ' · ' + (labels[job.status] || '状态未知'), () => setSelected(job), { key: job.id, className: selected?.id === job.id ? 'is-current' : '', 'aria-pressed': selected?.id === job.id })) : h('p', null, '尚未手动创建任务。')),
        h('section', { className: 'video-results' }, selected ? h(React.Fragment, null,
          h('div', { className: 'video-result-heading' }, h('div', null, h('h2', null, selected.fileName), h('p', { role: 'status' }, (labels[selected.status] || '状态未知') + ' · 第 ' + selected.attempts.length + ' 次处理')), h('div', null, (selected.status === 'completed' || selected.status === 'succeeded') && h('span', null, h('input', { 'aria-label': '归档案件 ID', value: archiveCaseId, onChange: e => setArchiveCaseId(e.target.value), placeholder: '案件 ID', style: { width: 120, marginRight: 6 } }), button('归档为证据', () => archiveToCase(selected), { disabled: busy })), archiveState[selected.id] && h('span', { className: 'video-muted', style: { marginLeft: 8 } }, '归档：' + reviewLabel(archiveState[selected.id].reviewStatus)), busyStates.includes(selected.status) ? button('停止并保留成果', () => run(() => api('cancel', { id: selected.id }))) : !selected.watchOnly&&button('重试未完成部分', () => run(() => api('retry', { id: selected.id,threadId:activeThreadId })), { disabled: busy || running }))),
          h(MediaDraft,{key:selected.id+selected.updatedAt,job:selected,digest,activeThreadId,attachTranscript,seek,imageUrl:localSources.get(selected.id)}),
          selected.kind!=='image'&&h(SubtitlePanel,{key:'sub'+selected.id,job:selected,player,seek:ms=>seekJob(selected.id,ms),activeThreadId,
            quote:reference?.videoJobId===selected.id?reference.quote:null,insertApplicationDraft,bound:localSources.has(selected.id)}),
          !selected.watchOnly&&selected.kind==='video'&&h(LedgerPanel,{key:'ledger'+selected.id,job:selected,activeThreadId,api,saveBlob,seek:ms=>seekJob(selected.id,ms)}),
          digest?.audio?.segments?.length>0&&h(TranscriptPreview,{key:selected.id+selected.updatedAt,job:selected}),
          selected.message && h('p', null, selected.message), selected.error && h('p', { className: 'video-error' }, selected.error),
          h('progress', { max: 100, value: selected.progress?.percent || 0, 'aria-label': '视频处理进度' }), h('p', { className: 'video-muted' }, (selected.progress?.title || '') + ' ' + (selected.progress?.detail || '')),
          h('ul', { className: 'video-stages' }, Object.entries(selected.stages).map(([key, value]) => h('li', { key }, (labels[key] || key) + '：' + (labels[value] || value)))),
          selected.kind==='image'&&localSources.has(selected.id)?null:localSources.has(selected.id) ? h(selected.kind==='audio'?'audio':'video', { key: selected.id, ref: player, onLoadedMetadata:()=>{const target=pendingSeek.current;if(target?.jobId===selected.id){pendingSeek.current=null;seek(target.timeMs)}}, src: localSources.get(selected.id), controls: true, preload: 'metadata', 'aria-label': '原视频回看', onError: () => setError('当前格式无法在内置播放器中回看；可用“查看原帧”核对原分辨率画面。') }) : h('label', { className: 'video-intake' }, '重新选择同一原件用于本机回看（文件不会上传）', h('input', { type: 'file', accept: '.png,.jpg,.jpeg,.webp,video/*,audio/*,.ogv,.oga,.opus,.mkv,.wmv,.flv,.ts', onChange: bindSource }), h('span', null, '历史任务与文字产物仍保留。出于本机文件权限，重启后回看需重新选择同一原件。')),
          frame && h('figure', null, h('figcaption', null, '原视频代表画面 · ' + timecode(frame.timeMs)), h('img', { src: frame.url, alt: '原视频 ' + timecode(frame.timeMs) + ' 画面', style: { maxWidth: '100%', maxHeight: 600, objectFit: 'contain' } }), button('保存原分辨率画面', () => saveBlob(frame.bytes, frame.fileName, frame.mimeType)), button('关闭画面', () => setFrame(null))),
          selected.counts && h('p', { className: 'video-counts' }, `抽帧 ${selected.counts.frames} · 画面组 ${selected.counts.groups} · 稳定屏 ${selected.counts.stableScreens} · 画面文字 ${selected.counts.screenLines} 行 · 语音 ${selected.counts.audioSegments} 段 · OCR缓存命中 ${selected.counts.ocrCacheHits} · 未覆盖 ${selected.counts.gaps} 段`),
          digest&&selected.kind==='image'&&h('article',null,h('strong',null,({vision:'直读（视觉）· 待核',ocr:'OCR · 待核',unread:'未读'})[digest.mode]||'历史产物'),
            digest.truncated&&' · 文字已截断',digest.structure?.reason,digest.mode==='vision'&&h('pre',null,digest.text)),
          digest&&selected.kind!=='image'&&selected.artifacts.some(a=>a.key==='digest')&&h(ArchiveQuestion,{key:selected.id+selected.updatedAt+activeThreadId,threadId:activeThreadId,job:selected,api,ask:onAskAgent,seek:ms=>seekJob(selected.id,ms)}),
          selected.kind==='video'&&h(VideoComparison,{key:'compare'+selected.id,job:selected,jobs,api,refresh,seekJob}),
          h('nav', { className: 'video-artifacts', 'aria-label': '领取本机产物' }, selected.artifacts.map(item => button(({ comparison:'二创比对技术候选 JSON', report: '档案 Markdown', digest: '完整识别 JSON', candidates: '提取候选 JSON', partial: '已完成部分 JSON', frames: '抽帧清单', audioProgress: '语音片段与进度' })[item.key] || item.key, () => run(() => saveArtifact(item)), { key: item.key }))),
          gaps.length > 0 && h('details', { open: true }, h('summary', null, '未覆盖与待核区间 · ' + gaps.length + ' 段'), h('ul', { className: 'video-gaps' }, gaps.map((gap, index) => h('li', { key: index }, button(timecode(gap.startMs) + '–' + timecode(gap.endMs), () => seek(gap.startMs)), h('span', null, gap.detail || ({ vlm_disabled: '本段没有视觉结构判断，不能确定说话方向', ocr_failed: '本段画面文字未完成识别', frame_not_ocr: '本段没有识别出画面文字', blur_guard: '画面过糊，视觉结构未采用', blind_jump: '画面跳转，中间可能有遗漏', vlm_budget: '视觉判断预算已用完' })[gap.reason] || gap.reason))))),
          h('div', { className: 'video-candidate-heading' }, h('h3', null, '提取候选 · 待人工核验'), h('label', null, '筛选文字', h('input', { type: 'search', value: query, onChange: event => { setQuery(event.target.value); setLimit(100) } }))),
          (selected.kind||'video')==='video'&&h('div',null,h('p',null,'检测分数是未校准模型输出，不构成真实性结论'),
            h('label',null,'画面检测模型 ',h('select',{value:engine,onChange:e=>setEngine(e.target.value)},['general','community'].map(id=>h('option',{key:id,value:id},id+(environment?.forensics?.engines?.[id]?'':' · 未配置')))))),
          filtered.length ? h(React.Fragment, null, h('p', { className: 'video-muted' }, '当前显示 ' + Math.min(limit, filtered.length) + ' / ' + filtered.length + ' 条。视频时间指画面或语音出现在录制中的位置；聊天时间条不等同于该消息发送时刻。'), h('table', null, h('thead', null, h('tr', null, h('th', null, '来源'), h('th', null, '原视频时间'), h('th', null, '识别文字'))), h('tbody', null, filtered.slice(0, limit).map(row => h('tr', { key: row.id }, h('td', null, row.kind === 'audio_text' ? '音轨' : '画面'), h('td', null, button(timecode(row.timeMs), () => seek(row.source?.representativeTimeMs ?? row.timeMs)), row.kind !== 'audio_text' && button('查看原帧', () => run(() => viewFrame(row)), { style: { display: 'block', marginTop: 6, fontSize: 11 } })), h('td', null,row.speaker!=null?'说话人 '+row.speaker+'（待核） ':'', row.text,row.kind!=='audio_text'&&(selected.kind||'video')==='video'&&detection(row)))))), limit < filtered.length && button('继续显示100条', () => setLimit(limit + 100))) : h('p', null, busyStates.includes(selected.status) ? '正在处理。完成的文字会保留；可随时停止。' : '当前没有可展示的文字候选。请查看阶段状态、缺口和已完成产物；不会把空结果记作完整成功。'),
          h('details', null, h('summary', null, '各次处理记录'), selected.attempts.map(attempt => h('p', { key: attempt.number }, '第 ' + attempt.number + ' 次 · ' + (labels[attempt.status] || attempt.status) + ' · ' + attempt.startedAt + (attempt.error ? ' · ' + attempt.error : '')))),
        ) : h('p', null, '选择左侧任务，或手动选择视频开始处理。'))))
  }
  const css = `.juscite-video{max-width:1440px;margin:auto;padding:28px;color:var(--ds-text);font:inherit}.juscite-video header,.video-result-heading,.video-candidate-heading{display:flex;justify-content:space-between;align-items:center;gap:16px}.juscite-video h1{font-size:26px;margin:6px 0}.juscite-video h2{font-size:17px;margin:6px 0}.juscite-video h3{font-size:15px}.juscite-video p{font-size:13px;line-height:1.7}.video-eyebrow{font-size:11px!important;letter-spacing:2px;color:var(--ds-text-muted)}.juscite-video button,.juscite-video input,.juscite-video select{font:inherit;font-size:13px;background:var(--ds-surface-card);color:inherit;border:1px solid var(--ds-border);border-radius:5px;padding:8px 11px}.juscite-video button{cursor:pointer}.juscite-video button:disabled{opacity:.45;cursor:default}.juscite-video :focus-visible{outline:2px solid var(--ds-text);outline-offset:3px}.juscite-video label{display:flex;flex-direction:column;gap:7px;font-size:12px}.video-intake{padding:20px;margin:22px 0;border:1px solid var(--ds-border);border-radius:7px}.video-options{display:flex;gap:24px;align-items:center;margin:16px 0;flex-wrap:wrap}.video-check{flex-direction:row!important;align-items:center}.video-check input{width:16px;height:16px}.video-muted{color:var(--ds-text-muted)}.juscite-video details{font-size:13px;line-height:1.7;margin:16px 0}.juscite-video summary{cursor:pointer}.video-environment{display:grid;grid-template-columns:150px 1fr;gap:10px}.video-environment dd{margin:0;color:var(--ds-text-muted)}.video-layout{display:grid;grid-template-columns:260px 1fr;gap:24px}.video-layout aside{border-right:1px solid var(--ds-border);padding-right:16px}.video-layout aside button{display:block;width:100%;text-align:left;margin:10px 0;overflow-wrap:anywhere}.video-layout .is-current{border-color:var(--ds-text);font-weight:600}.video-results{min-width:0}.video-results video{display:block;width:100%;max-height:460px;background:#111;border-radius:6px;margin:16px 0}.video-results progress{width:100%;height:7px;accent-color:#666}.video-stages{display:flex;flex-wrap:wrap;gap:8px 16px;padding:0;list-style:none;font-size:12px;color:var(--ds-text-muted)}.video-artifacts{display:flex;flex-wrap:wrap;gap:12px;font-size:12px;margin:18px 0}.video-artifacts a{color:inherit}.video-gaps{padding:0;list-style:none}.video-gaps li{display:flex;gap:12px;align-items:center;margin:8px 0}.video-gaps button{white-space:nowrap}.video-counts{font-variant-numeric:tabular-nums;color:var(--ds-text-muted)}.video-results table{width:100%;border-collapse:collapse;font-size:13px;text-align:left}.video-results th,.video-results td{padding:12px 8px;vertical-align:top;border-bottom:1px solid var(--ds-border)}.video-results td:last-child{white-space:pre-wrap;overflow-wrap:anywhere}.video-results td:nth-child(2){white-space:nowrap}.video-results td button{padding:4px 6px}.video-error{color:var(--ds-danger)}@media(max-width:800px){.juscite-video{padding:18px}.video-layout{grid-template-columns:1fr}.video-layout aside{border-right:0;border-bottom:1px solid var(--ds-border);padding-bottom:12px}.video-layout aside button{width:auto;display:inline-block;margin-right:8px}.video-environment{grid-template-columns:1fr}.video-result-heading,.video-candidate-heading{align-items:flex-start;flex-wrap:wrap}.video-gaps li{flex-wrap:wrap}.video-results th,.video-results td{padding:8px 4px}}`
  function registerVideoPage(ctx) {
    ctx.effect(() => { const style = document.createElement('style'); style.textContent = css; document.head.append(style); return () => style.remove() }, undefined, 'application')
    ctx.slots.register({ name: 'sidebar.pages', key: 'workspace-video', id: 'workspace-video', scope: 'application', category: 'materials', label: '视频提取', order: 7 }, props => h(VideoPage, props))
  }
export { registerVideoPage, labels as videoLabels }
