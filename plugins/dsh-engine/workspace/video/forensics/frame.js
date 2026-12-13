import {existsSync,readFileSync,realpathSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {officeRuntime} from '../../intake-document.js'
import {LocalOcrClient} from '../worker-client.js'
import {VIDEO_FRAME_SPAN_MS} from '../shared/videoTimecode.shared.js'

const instructions='请用完整安装包修复 office-runtime/forensics/aigc 中的清单、配置和模型分片。无需上传画面。'
export function detectorStatus(){
  const {office,python}=officeRuntime(),root=join(office,'forensics','aigc')
  const installed=(folder,count)=>existsSync(python)&&existsSync(join(root,'manifest.json'))&&
    ['config.json','preprocessor_config.json',...Array.from({length:count},(_,i)=>'model.onnx.0'+i)].every(file=>existsSync(join(root,folder,file)))
  const engines={general:installed('siglip',9),community:installed('community',3)}
  return {engines,status:Object.values(engines).some(Boolean)?'configured':'not_configured',instructions,message:instructions}
}

export function frameDetector({read,directory,checkSource,active,fail,closed}){
  let worker,pending,idle
  async function close(){
    clearTimeout(idle)
    const client=worker
    worker=null
    await client?.dispose()
  }
  async function detect({id,engine='general',timeMs},signal){
    if(closed()||active.size||pending)fail('video_worker_busy','请先等待当前视频处理完成',409)
    const job=read(id)
    if(!['general','community'].includes(engine))fail('video_detector_invalid','请选择受支持的模型')
    const index=timeMs/VIDEO_FRAME_SPAN_MS
    if((job.kind&&job.kind!=='video')||!job.artifacts.frames||!Number.isSafeInteger(timeMs)||!Number.isInteger(index)||index<0)
      fail('video_frame_invalid','请从已提取的画面选择代表帧')
    checkSource(job)
    const work=join(directory(id),'work')
    const frame=JSON.parse(readFileSync(join(work,'frames-complete.json'),'utf8'))[index]
    if(!frame||dirname(realpathSync(frame))!==join(realpathSync(work),'frames'))
      fail('video_frame_invalid','该代表帧不可用')
    if(!detectorStatus().engines[engine])return {status:'unavailable',reason:instructions}
    clearTimeout(idle)
    if(worker?.state==='failed')worker=null
    worker??=new LocalOcrClient()
    pending=true
    try{
      const result=await worker.detect(readFileSync(frame),engine,officeRuntime().python,signal)
      checkSource(job)
      if(result.status!=='completed')return result
      return {...result,id,timeMs,frameIndex:index,sampling:'仅当前抽样代表帧',unanalysed:'其余画面及音轨未经本次检测'}
    }catch(error){
      await close()
      if(error.code==='video_source_changed')throw error
      if(signal?.aborted)fail('video_cancelled','检测已取消',409)
      return {status:'unavailable',reason:'本机检测未完成，请检查运行环境后重试'}
    }finally{
      pending=false
      if(worker)idle=setTimeout(close,60000).unref()
    }
  }
  return {detect,close,get busy(){return !!pending}}
}
