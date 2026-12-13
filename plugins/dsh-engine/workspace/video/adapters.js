import { createHash } from 'node:crypto'
import { renameSync, createReadStream, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { open, stat } from 'node:fs/promises'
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
async function transcriptionFetch(url, init = {}) {
  const context = videoContext()
  if (!context.allowExternal || !context.fetchExternal || !context.authorizeExternal) throw new Error('未授予音轨外发权限；请使用本机语音转写')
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
  return context.fetchExternal(url, { ...init, body, headers, redirect: 'error', ...(body instanceof ReadableStream ? { duplex: 'half' } : {}) })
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
    writeFileSync(path+'.tmp',JSON.stringify(value),{mode:0o600})
    renameSync(path+'.tmp',path)
  }
  let receipt
  const pending=()=>existsSync(receipt)?JSON.parse(readFileSync(receipt,'utf8')).orderId:null
  const submitted=orderId=>copy(receipt,{orderId})
  return createTranscriptionServiceKernel({
    settings: transcriptionSettings, credentials: transcriptionCredentialStore,
    cache: {
      get(hash, id) { receipt=join(cacheDir,hash+'-'+id+'-'+context.version+'.order');const path = join(cacheDir, hash + '-' + id + '-'+context.version+'.json'); return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null },
      put(hash, id, value) { copy(join(cacheDir,hash+'-'+id+'-'+context.version+'.json'),value) },
    },
    getProviderClient: id => (id === 'xfyun-lfasr' ? standardXfyun : createAliyunFunAsrProvider)({ pending,submitted,fetchImpl: transcriptionFetch, credentials: transcriptionCredentialStore, readFileSlice }),
    hashFile, statSize: async path => (await stat(path)).size,
  })
}
export const transcriptionService = { async transcribeForChat(params) {
  const context = videoContext()
  if(provider()!=='local-whisper'){
    if(context.audioCache?.completed)return {status:'done',result:{segments:context.audioCache.segments},fromCache:true}
    const result=await cloudKernel().transcribeForChat(params)
    if(result.status==='done')context.onAudioComplete?.(result.result.segments)
    if(result.status==='error')result.message='转写未完成，请核查授权、网络和服务状态'
    return result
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
