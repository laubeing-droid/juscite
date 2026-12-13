import {join} from 'node:path'
import sherpa from './packages/sherpa-onnx-node/sherpa-onnx.js'
import {PreRollBuffer} from './pre-roll.mjs'

export async function createEngine(root){
  const dir=join(root,'sensevoice-small-int8-2024-07-17')
  const recognizer=await sherpa.OfflineRecognizer.createAsync({modelConfig:{
    tokens:join(dir,'tokens.txt'),numThreads:2,provider:'cpu',debug:0,
    senseVoice:{language:'zh',useInverseTextNormalization:1,model:join(dir,'model.int8.onnx')}}})
  async function decode(samples){
    const stream=recognizer.createStream()
    stream.acceptWaveform({sampleRate:16000,samples})
    await recognizer.decodeAsync(stream)
    return recognizer.getResult(stream).text.replace(/<\|[^|]*\|>/g,'').trim()
  }
  await decode(new Float32Array(4800))
  const vad=new sherpa.Vad({sampleRate:16000,numThreads:1,provider:'cpu',debug:0,sileroVad:{
    model:join(root,'vad','silero_vad.onnx'),threshold:.5,minSilenceDuration:.55,minSpeechDuration:.18,
    maxSpeechDuration:29.5,windowSize:512}},65)
  const ring=new PreRollBuffer()
  let onset=null,preview=0
  return {version:sherpa.version,async process(pcm,emit){
    if(pcm){
      ring.append(pcm)
      vad.acceptWaveform(pcm)
    }else vad.flush()
    while(!vad.isEmpty()){
      const next=vad.front(false)
      vad.pop()
      const end=Math.min(ring.end,next.start+next.samples.length)
      const {start,samples}=ring.range(next.start-4000,end)
      ring.floor=end;onset=null;preview=end
      if(!samples.length)continue
      try{emit({type:'final',start,end,text:await decode(samples)})}
      catch{emit({type:'error',start,end,error:'speech_decode_failed'})}
    }
    if(pcm&&vad.isDetected()){
      onset??=Math.max(ring.floor,ring.end-8000)
      if(ring.end-preview>=24000){
        const {start,samples}=ring.range(Math.max(onset,ring.end-80000),ring.end)
        preview=ring.end
        emit({type:'partial',start,end:ring.end,text:await decode(samples)})
      }
    }
  }}
}
