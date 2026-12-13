import { createHash } from 'node:crypto'
import { renameSync, createReadStream, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { open, stat, writeFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { videoContext, resolveVideoEnvironment } from './context.js'
import { runAsrWorker } from './worker-client.js'
import { createTranscriptionServiceKernel } from './main/services/transcription/transcriptionService.shared.js'
import { standardXfyun } from './xfyun-standard.js'
import { createAliyunFunAsrProvider } from './main/services/transcription/aliyunFunAsr.js'
import { streamingBodyToRequestBody } from './main/services/transcription/transcriptionProvider.shared.js'

export const app = { getPath: () => videoContext().dataDir }
export const log = {
  info: (...items) => videoContext().log?.('info', items),
  warn: (...items) => videoContext().log?.('warn', items),
  error: (...items) => videoContext().log?.('error', items),
}
export async function hashFile(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}
export const getHashPool = () => ({ submit: hashFile })
export const getGlobalModelManager = () => ({ getModelPath: () => join(homedir(), '.paddleocr', 'whl', 'rec', 'ch', 'ch_PP-OCRv4_rec_infer', 'inference.pdiparams') })

export function probeImageCapability(context=videoContext()){
  const {capabilities,visionKey,visionToken,config,version}=context
  const vision=config?.vision
  if(!vision?.endpoint||!visionToken||capabilities?.get(visionKey)!=='accepted')return false
  const endpoint=new URL(vision.endpoint)
  if(JSON.stringify([endpoint.href,vision.model,vision.protocol||'openai',vision.version,version])!==visionKey)return false
  return ['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname)||!!(context.allowExternal&&context.reviewed)
}

export function getEnabledLlmConfig() {
  const vision = videoContext().config?.vision
  if (!vision?.endpoint || !vision.model) return null
  const {capabilities,visionKey,visionToken}=videoContext()
  return {endpoint:vision.endpoint,enabled:true,apiKey:visionToken,modelName:vision.model,supportsMultimodal:capabilities?.get(visionKey)==='accepted'}
}
export class SystemMessage { constructor(content) { this.role = 'system'; this.content = content } }
export class HumanMessage { constructor(value) { this.role = 'user'; this.content = typeof value === 'string' ? value : value.content } }
export function createSanitizedLlm() {
  return { async invoke(messages, { signal } = {}) {
    const context = videoContext(), config = getEnabledLlmConfig(), endpoint = new URL(config.endpoint)
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname) && ['http:', 'https:'].includes(endpoint.protocol)
    if (!local && (!context.allowExternal || !context.fetchExternal || !context.authorizeExternal)) throw new Error('未授予画面外发权限；请使用本机视觉模型')
    if (!local) await context.authorizeExternal({ kind: 'vision', provider: endpoint.hostname, jobId: context.jobId })
    const response = await (local ? fetch : context.fetchExternal)(endpoint.href, { redirect:'error', method: 'POST', signal, headers: { 'content-type': 'application/json', ...(config.apiKey ? { authorization: 'Bearer ' + config.apiKey } : {}) }, body: JSON.stringify({ model: config.modelName, temperature: 0, stream: false, messages: messages.map(message => ({ role: message.role, content: message.content })) }) })
    if ([400,415,422].includes(response.status)) throw new Error('unsupported image input')
    if (!response.ok) throw new Error('视觉模型响应失败（HTTP ' + response.status + '）')
    const value = await response.json()
    return { content: value.choices?.[0]?.message?.content || '' }
  } }
}

const provider = () => videoContext().asrProvider === 'none' ? null : videoContext().asrProvider || 'local-whisper'
export const transcriptionSettings = { getProvider: provider }
const credentialFields = { 'xfyun-lfasr': ['appId', 'apiSecret'], 'aliyun-funasr': ['apiKey'] }
export const transcriptionCredentialStore = {
  get: (id, key) => videoContext().credentials?.[key] || '',
  isComplete(id) {
    if (id === 'local-whisper') return resolveVideoEnvironment(videoContext().config).asr.status === 'available'
    return (credentialFields[id] || []).length > 0 && credentialFields[id].every(key => this.get(id, key))
  },
}
async function transcriptionFetch(url, init = {}, intent) {
  const context = videoContext()
  if (!context.allowExternal || !context.fetchExternal || !context.authorizeExternal) throw new Error('未授予音轨外发权限；请使用本机语音转写')
  context.signal?.throwIfAborted()
  const target=new URL(url)
  const validHost=context.asrProvider==='xfyun-lfasr'?target.hostname==='raasr.xfyun.cn':target.hostname.endsWith('.aliyuncs.com')
  if(!validHost||target.protocol!=='https:'||target.port||target.username||target.password)throw Error('转写地址不受支持')
  await context.authorizeExternal({ kind: 'audio', provider: new URL(url).hostname, jobId: context.jobId })
  let body = init.body, headers = { ...init.headers }
  if (Array.isArray(body)) {
    const form = new FormData()
    for (const item of body) item.type === 'field' ? form.append(item.name, item.value) : form.append(item.name, new Blob([item.bytes]), item.filename)
    body = form
  } else if (body && typeof body.next === 'function' && body.contentType) {
    const value = streamingBodyToRequestBody(body)
    body = value.stream; headers['content-type'] = value.contentType; headers['content-length'] = String(value.contentLength)
  }
  const paid=target.hostname==='raasr.xfyun.cn'?target.pathname==='/v2/api/upload':
    target.hostname==='dashscope.aliyuncs.com'&&init.method==='POST'
  const timer=AbortSignal.timeout(context.config?.asrRequestTimeoutMs||((body instanceof ReadableStream||paid)?600000:30000))
  const signal=AbortSignal.any([timer,context.signal,init.signal].filter(Boolean))
  signal.throwIfAborted()
  if(paid)intent()
  try{
    const response=await context.fetchExternal(url, { ...init, signal, body, headers, redirect: 'error', ...(body instanceof ReadableStream ? { duplex: 'half' } : {}) })
    // guardedFetch has already capped and buffered each response.
    signal.throwIfAborted()
    if(response.ok&&!(body instanceof ReadableStream&&target.hostname.endsWith('.aliyuncs.com'))){
      const payload=await response.clone().text()
      if(Object.values(context.credentials).some(secret=>secret.length>=8&&payload.includes(secret.slice(0,8))))
        throw Error('服务响应含敏感字段，已丢弃')
    }
    return response
  }catch(error){
    if(timer.aborted)context.cloudFailure='video_asr_timeout'
    throw error
  }
}
async function readFileSlice(path, offset, length) {
  const handle = await open(path, 'r')
  try {
    const buffer = Buffer.allocUnsafe(length)
    const { bytesRead } = await handle.read(buffer, 0, length, offset)
    return buffer.subarray(0, bytesRead)
  } finally { await handle.close() }
}
function cloudKernel() {
  const context = videoContext(), cacheDir = join(context.dataDir, 'video', 'audio-cache')
  mkdirSync(cacheDir, { recursive: true })
  const copy=(path,value)=>{
    writeFileSync(path+'.tmp',JSON.stringify(value),{mode:0o600,flush:true})
    renameSync(path+'.tmp',path)
  }
  let receipt
  const pending=()=>{
    if(!existsSync(receipt))return null
    const {orderId}=JSON.parse(readFileSync(receipt,'utf8'))
    if(orderId)return orderId
    context.cloudFailure='video_asr_submission_unknown'
    throw Error('云端受理结果不明')
  }
  const intent=()=>{
    if(context.cloudFailure)throw Error('禁止在超时后降级重发')
    writeFileSync(receipt,'{"submitting":true}',{flag:'wx',mode:0o600,flush:true})
  }
  const submitted=orderId=>{
    if(Object.values(context.credentials).some(secret=>orderId.includes(secret)))throw Error('云端回执无效')
    copy(receipt,{orderId})
  }
  return createTranscriptionServiceKernel({
    settings: transcriptionSettings, credentials: transcriptionCredentialStore,
    cache: {
      get(hash, id) { receipt=join(cacheDir,hash+'-'+id+'-'+context.version+'.order');const path = join(cacheDir, hash + '-' + id + '-'+context.version+'.json'); return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null },
      put(hash, id, value) { context.signal?.throwIfAborted(); copy(join(cacheDir,hash+'-'+id+'-'+context.version+'.json'),value) },
    },
    getProviderClient: id => (id === 'xfyun-lfasr' ? standardXfyun : createAliyunFunAsrProvider)({ pending,submitted,fetchImpl:(url,init)=>transcriptionFetch(url,init,intent), credentials: transcriptionCredentialStore, readFileSlice }),
    hashFile, statSize: async path => (await stat(path)).size,
  })
}
// Only our ffmpeg-generated mono PCM track is split. Never reinterpret arbitrary user audio.
async function* audioParts(input,split){
  const span=300000,bytesPerMs=32,step=span*bytesPerMs
  if(!split||input.fileSizeBytes<=step){
    yield {request:input,startMs:0}
    return
  }
  const header=await readFileSlice(input.filePath,0,4096)
  const tag=offset=>header.toString('ascii',offset,offset+4)
  if(tag(0)!=='RIFF'||tag(8)!=='WAVE'||tag(12)!=='fmt '||header.readUInt16LE(20)!==1||
    header.readUInt16LE(22)!==1||header.readUInt32LE(24)!==16000||header.readUInt16LE(34)!==16)
    throw Error('提取音轨格式与预期不符')
  let offset=12
  while(offset+8<=header.length&&tag(offset)!=='data'){
    const size=header.readUInt32LE(offset+4)
    offset+=8+size+(size%2)
  }
  if(tag(offset)!=='data')throw Error('找不到提取音轨')
  offset+=8
  const total=input.fileSizeBytes-offset,filePath=input.filePath+'.part.wav'
  for(let start=0;start<total;start+=step){
    input.signal.throwIfAborted()
    const size=Math.min(step,total-start),chunk=await readFileSlice(input.filePath,offset+start,size)
    if(chunk.length!==size)throw Error('音轨读取不完整')
    const head=Buffer.from(header.subarray(0,offset))
    head.writeUInt32LE(offset+size-8,4)
    head.writeUInt32LE(size,offset-4)
    try{
      await writeFile(filePath,Buffer.concat([head,chunk]),{mode:0o600})
      yield {request:{...input,filePath,fileSizeBytes:size+offset,durationMs:Math.ceil(size/bytesPerMs)},startMs:start/bytesPerMs}
    }finally{await unlink(filePath).catch(e=>{if(e.code!=='ENOENT')throw e})}
  }
}
async function cloudTranscribe(params,context){
  const segments=[],gaps=[]
  let cached=true
  for await(const {request,startMs} of audioParts(params,context.isVideo)){
    context.cloudFailure=null
    const outcome=await cloudKernel().transcribeForChat(request)
    if(params.signal.aborted||outcome.status==='cancelled')return {status:'cancelled'}
    if(outcome.status==='done'){
      cached&&=!!outcome.fromCache
      for(const row of outcome.result.segments){
        segments.push({...row,startMs:row.startMs+startMs,endMs:row.endMs+startMs})
      }
    }else{
      const reason=context.cloudFailure||'video_asr_failed'
      const detail=reason==='video_asr_timeout'?'云端转写超时，已提交的作业可能仍在计费':
        reason==='video_asr_submission_unknown'?'云端受理结果不明，已阻止自动重发，请核对服务商账单':'音轨转写未完成，请核查授权、网络和服务状态'
      gaps.push({reason,detail,startMs,endMs:startMs+(request.durationMs||0)})
    }
    context.onAudioProgress?.(segments,gaps,startMs+(request.durationMs||0))
  }
  if(!gaps.length)context.onAudioComplete?.(segments)
  return {status:gaps.length&&!segments.length?'error':'done',message:gaps[0]?.detail,fromCache:cached&&!gaps.length,
    result:{segments,fullText:segments.map(row=>row.text).join('\n')}}
}
export const transcriptionService = { async transcribeForChat(params) {
  const context = videoContext()
  if(provider()!=='local-whisper'){
    if(context.audioCache?.completed)return {status:'done',result:{segments:context.audioCache.segments},fromCache:true}
    return cloudTranscribe(params,context)
  }
  try {
    if (context.audioCache?.completed) return { status: 'done', result: { segments: context.audioCache.segments }, fromCache: true }
    const value = await runAsrWorker(params)
    context.onAudioComplete?.(value.segments)
    return { status: 'done', result: value }
  } catch (error) {
    return params.signal?.aborted ? { status: 'cancelled' } : { status: 'error', message: error.message }
  }
} }

export function applyReplacementRules(text,rules) {
  let corrected=text
  if(!rules?.length||rules.some(r=>!r.find))return {text,corrected}
  for(const {find,replace,caseSensitive} of rules){
    if(caseSensitive!==false){corrected=corrected.replaceAll(find,()=>replace);continue}
    const needle=find.toLocaleLowerCase()
    let next=''
    for(let i=0;i<corrected.length;){
      if(corrected.slice(i,i+find.length).toLocaleLowerCase()===needle){next+=replace;i+=find.length}
      else next+=corrected[i++]
    }
    corrected=next
  }
  return {text,corrected}
}
