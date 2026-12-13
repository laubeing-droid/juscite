if(!process.permission||process.permission.has('net'))throw Error('speech_worker_network_not_isolated')
let engine
process.on('message',async({action,path,pcm})=>{
  try{
    if(action==='init')engine=await (await import('./engine.mjs')).createEngine(path)
    else await engine.process(pcm,event=>process.send(event))
    process.send({type:'ack',version:engine.version})
    if(action==='finish')process.disconnect()
  }catch{process.send({type:'fault',error:action==='init'?'speech_engine_missing':'speech_worker_failed'})}
})
process.on('disconnect',()=>process.exit(0))
