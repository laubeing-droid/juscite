import {transcriptionService,createSanitizedLlm} from './adapters.js'
import {LocalOcrClient} from './worker-client.js'
import {videoContext} from './context.js'
import {parseFrameChatFile} from './main/services/vision/frameVision.js'
import {transcriptDraft} from './aiSendMessageAudio.shared.js'

export const audioTypes={'.wav':'audio/wav','.mp3':'audio/mpeg','.m4a':'audio/mp4','.ogg':'audio/ogg','.aac':'audio/aac','.flac':'audio/flac'}
export const imageTypes={'.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp'}

export async function testVision(signal,force=false){
  const {visionKey,visionToken,capabilities}=videoContext()
  if(!visionKey||!visionToken)return 'unavailable'
  if(!force&&capabilities.has(visionKey))return capabilities.get(visionKey)
  const url='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  try{
    const result=await createSanitizedLlm().invoke([{role:'user',content:[{type:'text',text:'只回复这张小图的颜色名称。'},{type:'image_url',image_url:{url}}]}],
      {signal:AbortSignal.any([signal,AbortSignal.timeout(20000)])})
    signal.throwIfAborted()
    const status=/^(?:黑色?|black)[。.!]?$/i.test(result.content.trim())?'accepted':'unverified'
    capabilities.set(visionKey,status)
    return status
  }catch(error){
    signal.throwIfAborted()
    const status=error.message==='unsupported image input'?'rejected':'unavailable'
    capabilities.set(visionKey,status)
    return status
  }
}

export async function processImage(task,signal){
  const client=new LocalOcrClient()
  let original
  try{
    await client.initialize()
    original=await client.recognize(task.sourcePath,{signal,timeoutMs:90000})
  }finally{await client.dispose()}
  signal.throwIfAborted()
  const text=original.positionedLines.map(row=>row.text).join('\n')
  let structure={status:'disabled'}
  if(task.options.visualJudge){
    const parsed=await parseFrameChatFile(task.sourcePath,{signal,maxWidth:1800})
    signal.throwIfAborted()
    // No model-generated words are admitted to the source transcription or assigned to anyone.
    structure=parsed.ok?{status:'candidate',scene:parsed.sceneType,
      blocks:parsed.docBlocks.map(({kind,box})=>({kind,box})),bubbles:parsed.messages.map(({align,bubble,avatar})=>({align,bubble,avatar})),
      identity:null,direction:null}:{status:'unavailable',reason:'未能核实视觉结构，保留本机文字与原框'}
  }
  return {original,text,structure}
}

export async function processAudio(task,signal,progress){
  const result=await transcriptionService.transcribeForChat({fileName:task.fileName,filePath:task.sourcePath,fileSizeBytes:task.sourceSize,
    durationMs:task.options.durationMs,signal,onPhase:progress})
  signal.throwIfAborted()
  const segments=(result.result?.segments||[]).filter(item=>item.text?.trim())
  const fullText=result.result?.fullText
  const audio={provider:task.options.asrProvider,segments,fullText,fromCache:!!result.fromCache,
    status:result.status!=='done'?'error':segments.length||fullText?.trim()?'transcribed':'silent'}
  return {audio,archiveMarkdown:transcriptDraft(task.fileName,audio)}
}

