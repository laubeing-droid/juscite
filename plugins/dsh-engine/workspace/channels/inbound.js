import {fork} from 'node:child_process'
import {randomUUID} from 'node:crypto'

// 入件只携带传输适配器筛选后的载荷，不继承宿主环境和账号密钥。
export async function receiveBatch(events,signal,store) {
  if(!events.length)return 0
  signal.throwIfAborted()
  const child=fork(new URL('./inbound.cjs',import.meta.url),[],{
    windowsHide:true,stdio:['ignore','ignore','ignore','ipc'],execArgv:[],
    env:{SystemRoot:process.env.SystemRoot,ELECTRON_RUN_AS_NODE:'1'}
  })
  const requestId=randomUUID()
  const stop=()=>child.kill()
  signal.addEventListener('abort',stop,{once:true})
  try{
    return await new Promise((resolve,reject)=>{
      let stored=false,count
      child.on('error',reject)
      child.once('exit',code=>{
        if(signal.aborted)reject(signal.reason)
        else if(code===0&&stored)resolve(count)
        else reject(Error('channel_worker_interrupted'))
      })
      child.once('message',batch=>{
        if(batch.requestId!==requestId||batch.error){reject(Error('channel_inbound_invalid'));stop();return}
        Promise.resolve().then(async()=>{
          signal.throwIfAborted()
          if(!child.connected)throw Error('channel_worker_interrupted')
          count=await store(batch.events)
          signal.throwIfAborted()
          if(!child.connected)throw Error('channel_worker_interrupted')
          stored=true
          child.send({requestId,stored:true})
        }).catch(error=>{reject(error);stop()})
      })
      child.send({requestId,events})
    })
  } finally {
    signal.removeEventListener('abort',stop)
    if(child.exitCode===null&&!child.killed)stop()
  }
}
