import {readdirSync,existsSync, readFileSync, renameSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {signedUrl} from './xfyun-standard.js'
import {randomUUID} from 'node:crypto'

const fields={'aliyun-funasr':['apiKey'],'xfyun-lfasr':['appId','apiSecret'],vision:['apiKey']}
const providers=['local-whisper','aliyun-funasr','xfyun-lfasr']
const name=(provider,key)=>'media.'+provider+'.'+key
function deny(message,status=400){throw Object.assign(Error(message),{code:'media_configuration',status})}

// Only the selection and an opaque generation survive on disk. No read-decrypt for status.
export function mediaSettings({dataDir,keychain,access,privacyService,authorizeExternal,fetchExternal,video={}}){
  const file=join(dataDir,'video','settings.json')
  let state=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):{provider:'local-whisper',version:'initial'}
  const save=provider=>{
    const next={provider,version:randomUUID()}
    writeFileSync(file+'.tmp',JSON.stringify(next),{mode:0o600})
    renameSync(file+'.tmp',file);state=next
  }
  async function owner(request){
    if(!access)deny('当前身份不可用',403)
    const auth=await access.authorizeRequest(request,{enrolledMfa:true})
    if(!auth.ok||!(auth.enabled===false&&process.env.JUSCITE_TEAM_MODE!=='1'||auth.authenticated&&auth.localOwner))deny('仅限本机所有者',403)
    return auth.principalId
  }
  async function status(){
    const configured={}
    for(const [id,keys] of Object.entries(fields)){
      try{configured[id]=(await Promise.all(keys.map(k=>keychain.has(name(id,k))))).every(v=>v===true)}
      catch{return {...state,configured:{},unavailable:true}}
    }
    return {...state,configured}
  }
  let pending=Promise.resolve()
  function serial(action){
    const result=pending.then(action)
    // Keep the serialization chain usable after failure; the caller receives the original rejection.
    pending=result.then(()=>undefined,()=>undefined)
    return result
  }
  const capabilities=new Map()
  async function change(action,input){
    const {provider}=input
    if(action==='setProvider'){
      if(!providers.includes(provider))deny('不支持的转写来源')
      if(state.provider!==provider)save(provider)
    }else{
      if(!Object.hasOwn(fields,provider))deny('不支持的凭据来源')
      const keys=fields[provider],clear=action==='clearCredential'
      const patch=clear?(input.key?[input.key]:keys):keys.filter(k=>Object.hasOwn(input,k))
      if(!patch.length||patch.some(k=>!keys.includes(k))||!clear&&patch.some(k=>typeof input[k]!=='string'||input[k].length>4096))deny('凭据字段无效')
      save(state.provider)
      capabilities.clear()
      try{
        for(const key of patch){
          const value=clear?'':input[key].trim()
          if(value)await keychain.set(name(provider,key),value)
          else await keychain.delete(name(provider,key))
        }
      }catch{deny('本机凭据桥不可用，请检查后重新保存',503)}
    }
    return status()
  }
  async function snapshot(request,{asrProvider,allowExternal,visualJudge,version,reviewId,testing}){
    const actor=await owner(request)
    return serial(async()=>{
      const cloud=asrProvider&&!['none','local-whisper'].includes(asrProvider)
      const vision=visualJudge&&video.vision
      const context={version:state.version,capabilities,credentials:{}}
      if((cloud||vision)&&version&&state.version!==version)deny('配置已变化，请重新选择来源和授权',409)
      if(cloud){
        if(state.provider!==asrProvider||!providers.includes(asrProvider)||allowExternal!==true)deny('须选定服务并明确授权本次外发',403)
        for(const key of fields[asrProvider]){
          let value
          try{value=await keychain.get(name(asrProvider,key))}catch{deny('凭据桥不可用',503)}
          if(!value)deny('请先补齐所选服务凭据')
          context.credentials[key]=value
        }
      }
      if(vision){
        const endpoint=new URL(vision.endpoint)
        const local=['127.0.0.1','localhost','[::1]'].includes(endpoint.hostname)
        if(!vision.model||!['http:','https:'].includes(endpoint.protocol)||endpoint.username||endpoint.password||endpoint.search||endpoint.hash||
          (vision.protocol||'openai')!=='openai')deny('视觉端点或协议不受支持')
        context.visionKey=JSON.stringify([endpoint.href,vision.model,vision.protocol||'openai',vision.version,state.version])
        if(local)context.visionToken='local'
        else{
          if(endpoint.protocol!=='https:'||allowExternal!==true)deny('外部视觉服务未获单独授权',403)
          if(!testing){
            if(!actor||!reviewId||!privacyService)deny('缺少本人已确认的脱敏副本',403)
            context.reviewed=privacyService.reviewedCopy(reviewId,actor)
          }
          try{context.visionToken=await keychain.get(name('vision','apiKey'))}catch{context.visionToken=null}
          if(!context.visionToken&&testing)deny('尚未配置视觉凭据')
        }
      }
      return context
    })
  }
  const routes=['setProvider','saveCredential','clearCredential','status'].map(action=>[
    'transcription/'+action,action==='status'?['GET']:['POST'],async request=>{
      await owner(request)
      if(action==='status')return serial(status)
      const input=await request.json()
      return serial(()=>change(action,input))
    }])
  const cloud=providers.slice(1)
  async function flags(){
    const {configured,unavailable}=await status()
    if(unavailable)deny('凭据桥不可用',503)
    return Object.fromEntries(cloud.map(id=>[id,configured[id]]))
  }
  routes.push(
    ['credentials/status',['GET'],async request=>{await owner(request);return serial(flags)}],
    ...['credentials','credentials/clear'].map(path=>[path,['POST'],async request=>{
      await owner(request)
      const {provider,key,value}=await request.json()
      const clear=path==='credentials/clear'
      if(!cloud.includes(provider)||(!(clear&&key===undefined)&&!fields[provider].includes(key))||
        !clear&&(typeof value!=='string'||!value.trim()||/[\r\n]/.test(value)))deny('转写凭据字段无效')
      return serial(async()=>{
        await change(clear?'clearCredential':'saveCredential',clear?{provider,key}:{provider,[key]:value})
        return flags()
      })
    }]),
    ['credentials/probe',['POST'],async request=>{
      await owner(request)
      const {provider,allowExternal}=await request.json()
      if(!cloud.includes(provider))deny('请选择云端转写服务')
      if(allowExternal!==true||!authorizeExternal||!fetchExternal)deny('本次连通性检查须单独授权',403)
      const ali=provider==='aliyun-funasr',host=ali?'dashscope.aliyuncs.com':'raasr.xfyun.cn'
      await authorizeExternal({kind:'credentials',provider:host})
      const auth=await serial(async()=>{
        if(!(await flags())[provider])deny('请先保存凭据')
        let orderId
        if(!ali){
          const cache=join(dataDir,'video','audio-cache')
          for(const file of existsSync(cache)?readdirSync(cache):[]){
            if(!file.endsWith('-xfyun-lfasr-'+state.version+'.order'))continue
            const row=JSON.parse(readFileSync(join(cache,file),'utf8'))
            if(row.orderId){orderId=row.orderId;break}
          }
          if(!orderId)return null
        }
        try{return {orderId,keys:await Promise.all(fields[provider].map(k=>keychain.get(name(provider,k))))}}
        catch{deny('凭据桥不可用',503)}
      })
      if(!auth)return {provider,reachable:null,credentialVerified:false,message:'该配置尚无已授权订单，未发请求，未验证连通性'}
      const {keys,orderId}=auth
      if(keys.some(k=>!k))deny('请重新配置凭据')
      const signal=AbortSignal.any([request.signal,AbortSignal.timeout(15000)])
      try{
        signal.throwIfAborted()
        const url=ali?'https://dashscope.aliyuncs.com/api/v1/uploads?action=getPolicy&model=fun-asr':
          signedUrl(keys[0],keys[1],'getResult',{orderId})
        const response=await fetchExternal(url,{method:'GET',signal,redirect:'error',headers:ali?{authorization:'Bearer '+keys[0]}:{}})
        const result=await response.json()
        return {provider,reachable:ali?response.ok&&!!result?.data?.policy:response.ok&&typeof result?.code==='string',
          credentialVerified:ali&&response.ok&&!!result?.data?.policy,message:ali?'仅查临时上传策略，不提交音频':'仅检查查询接口可达性，未验证账号可用性'}
      }catch{return {provider,reachable:false,credentialVerified:false,message:signal.aborted?'检查已取消或超时':'未能确认接口可达'}}
    }])
  return {routes,snapshot,owner}
}

