// 讯飞录音文件转写标准版 v2. https://www.xfyun.cn/doc/asr/ifasr_new/API.html
import {createHash,createHmac} from 'node:crypto'
import {openAsBlob} from 'node:fs'
import {extname} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'

export function signedUrl(appId,secret,method,params){
  const ts=String(Math.floor(Date.now()/1000))
  const digest=createHash('md5').update(appId+ts).digest('hex')
  const signa=createHmac('sha1',secret).update(digest).digest('base64')
  return 'https://raasr.xfyun.cn/v2/api/'+method+'?'+new URLSearchParams({appId,ts,signa,...params})
}

export function standardXfyun({fetchImpl,credentials,pending,submitted}){
  return {async transcribeFile(input){
    const {signal,fileSizeBytes,filePath}=input
    const appId=credentials.get('xfyun-lfasr','appId'),secret=credentials.get('xfyun-lfasr','apiSecret')
    async function call(method,params,body){
      const url=signedUrl(appId,secret,method,params)
      const response=await fetchImpl(url,{method:'POST',headers:{'content-type':'application/octet-stream',...(body?{'content-length':String(fileSizeBytes)}:{})},body,
        signal:AbortSignal.any([signal,AbortSignal.timeout(body?1800000:30000)])})
      if(!response.ok)throw Error('讯飞服务响应异常')
      const data=await response.json()
      if(data.code!=='000000'||!data.content)throw Error('讯飞转写未受理')
      return data.content
    }
    let orderId=pending()
    if(!orderId){
      input.onPhase?.('uploading')
      signal.throwIfAborted()
      const blob=await openAsBlob(filePath)
      const result=await call('upload',{fileName:'audio'+extname(input.fileName),fileSize:fileSizeBytes,duration:input.durationMs??0},blob.stream())
      orderId=result.orderId
      if(typeof orderId!=='string'||!orderId)throw Error('缺少讯飞订单号')
      submitted(orderId)
    }
    input.onPhase?.('queued')
    const deadline=Date.now()+3600000
    while(Date.now()<deadline){
      const result=await call('getResult',{orderId})
      const status=Number(result.orderInfo?.status)
      if(result.orderInfo?.orderId!==orderId)throw Error('讯飞订单不匹配')
      if(status===4){
        const {lattice}=JSON.parse(result.orderResult)
        if(!Array.isArray(lattice))throw Error('讯飞结果不完整')
        const segments=[]
        for(const item of lattice){
          const {st}=JSON.parse(item.json_1best)
          const text=st.rt.flatMap(rt=>rt.ws.map(w=>w.cw[0].w)).join('').trim()
          const startMs=Number(st.bg),endMs=Number(st.ed)
          if(!Number.isFinite(startMs)||!Number.isFinite(endMs)||startMs<0||endMs<startMs)throw Error('讯飞时间戳无效')
          if(text)segments.push({text,startMs,endMs})
        }
        return {provider:'xfyun-lfasr',segments,fullText:segments.map(row=>row.text).join('\n'),rawRef:orderId}
      }
      if(status!==0&&status!==3)throw Error('讯飞转写失败')
      input.onPhase?.('transcribing')
      await sleep(3000,null,{signal})
    }
    throw Error('讯飞转写超时')
  }}
}

