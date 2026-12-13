import {createReadStream,createWriteStream,existsSync,mkdirSync,readFileSync,renameSync,rmSync,statSync,writeFileSync} from 'node:fs'
import {open,appendFile} from 'node:fs/promises'
import {createHash,randomUUID} from 'node:crypto'
import {join,isAbsolute} from 'node:path'
import {createGunzip} from 'node:zlib'
import {pipeline} from 'node:stream/promises'

const catalog=JSON.parse(readFileSync(new URL('./source-catalog.json',import.meta.url)))
const {archive,files}=catalog
export function failure(code,status=400){throw Object.assign(Error(code),{code,status})}
export function atomic(path,value){
  writeFileSync(path+'.tmp',JSON.stringify(value),{mode:0o600})
  renameSync(path+'.tmp',path)
}
async function check(path,entry,signal){
  if(!existsSync(path)||statSync(path).size!==entry.bytes)failure('speech_size_invalid')
  const hash=createHash('sha256')
  for await(const bytes of createReadStream(path,{signal}))hash.update(bytes)
  if(hash.digest('hex')!==entry.sha256)failure('speech_sha_invalid')
}
// Only the pinned tar is opened. Output names always come from the local catalog.
async function install(part,dir,signal){
  await check(part,archive,signal)
  mkdirSync(dir)
  const tar=join(dir,'verified.tar')
  await pipeline(createReadStream(part),createGunzip(),createWriteStream(tar),{signal})
  const fd=await open(tar)
  try{
    const header=Buffer.alloc(512)
    for(let pos=0;(await fd.read(header,0,512,pos)).bytesRead===512&&header[0];){
      signal.throwIfAborted()
      const size=parseInt(header.toString('ascii',124,136),8)
      const name=header.toString('utf8',0,100).split('\0')[0]
      const entry=files.find(f=>f.path===name)
      if(!Number.isSafeInteger(size)||size<0)failure('speech_tar_invalid')
      pos+=512
      if(entry){
        if(size!==entry.bytes||header[156]!==48)failure('speech_tar_invalid')
        mkdirSync(join(dir,name.split('/')[0]),{recursive:true})
        await pipeline(createReadStream(tar,{start:pos,end:pos+size-1}),createWriteStream(join(dir,name),{flags:'wx'}),{signal})
      }
      pos+=Math.ceil(size/512)*512
    }
  }finally{await fd.close()}
  rmSync(tar)
  for(const file of files)await check(join(dir,file.path),file,signal)
  atomic(join(dir,'installed.json'),catalog)
}

export function createSpeechModelManager({dataDir,authorizeExternal,fetchExternal}){
  const root=join(dataDir,'video','speech-models')
  mkdirSync(root,{recursive:true})
  const pointer=join(root,'active.json'),part=join(root,'archive.part')
  let active=existsSync(pointer)?JSON.parse(readFileSync(pointer)).id:null
  let job,issue,verified=false,closed=false
  const length=()=>existsSync(part)?statSync(part).size:0
  const dir=()=>active&&/^[a-f0-9-]{36}$/.test(active)?join(root,active):null
  const ready=()=>dir()&&existsSync(join(dir(),'installed.json'))&&files.every(f=>existsSync(join(dir(),f.path))&&statSync(join(dir(),f.path)).size===f.bytes)
  function status(){
    return {status:job?.state||(issue?'failed':ready()?'ready':'not_installed'),available:!!ready(),error:issue,
      bytes:length(),total:archive.bytes,version:catalog.version,busy:!!job,downloadHost:new URL(archive.url).hostname}
  }
  async function download(signal){
    if(!authorizeExternal||!fetchExternal)failure('speech_download_unavailable',503)
    while(length()<archive.bytes){
      const start=length(),end=Math.min(archive.bytes-1,start+4194303)
      signal.throwIfAborted()
      await authorizeExternal({kind:'speech-model',provider:new URL(archive.url).hostname})
      signal.throwIfAborted()
      const response=await fetchExternal(archive.url,{method:'GET',redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(60000)]),
        headers:{range:'bytes='+start+'-'+end,'accept-encoding':'identity'}})
      if(response.status!==206||response.headers.get('content-range')!=='bytes '+start+'-'+end+'/'+archive.bytes)failure('speech_range_invalid')
      const body=Buffer.from(await response.arrayBuffer())
      if(body.length!==end-start+1)failure('speech_size_invalid')
      await appendFile(part,body)
    }
  }
  async function perform(input,signal,stop){
    const old=dir()
    if(input.action==='delete'){
      await stop()
      signal.throwIfAborted()
      atomic(pointer,{id:null})
      active=null;verified=false
      if(old)rmSync(old,{recursive:true,force:true})
      rmSync(part,{force:true})
      return
    }
    const id=randomUUID(),stage=join(root,id)
    try{
      let file=part
      if(input.action==='download')await download(signal)
      else{
        if(typeof input.path!=='string'||!isAbsolute(input.path)||!input.path.toLowerCase().endsWith('.tar.gz')||/^[\\/]{2}/.test(input.path))failure('speech_import_path')
        file=input.path
      }
      job.state='verifying'
      await install(file,stage,signal)
      await stop()
      signal.throwIfAborted()
      atomic(pointer,{id})
      active=id;verified=true
      rmSync(part,{force:true})
      if(old)rmSync(old,{recursive:true,force:true})
    }catch(error){
      if(active!==id)rmSync(stage,{recursive:true,force:true})
      if(input.action==='download'&&['speech_sha_invalid','speech_size_invalid'].includes(error.code))rmSync(part,{force:true})
      throw error
    }
  }
  async function cancel(){
    job?.controller.abort()
    await job?.done
    return status()
  }
  return {status,cancel,
    async close(){closed=true;await cancel()},
    async model(){
      if(closed||job)failure('speech_busy',409)
      if(!ready())failure('speech_model_missing',503)
      const path=dir()
      if(!verified){
        for(const file of files)await check(join(path,file.path),file)
        if(path!==dir()||job||closed)failure('speech_busy',409)
        verified=true
      }
      return path
    },
    start(input,stop){
      if(input.action==='cancel')return cancel()
      if(closed||job)failure('speech_busy',409)
      if(!['download','import','delete'].includes(input.action))failure('speech_action_invalid')
      issue=undefined
      const controller=new AbortController()
      job={controller,state:{download:'downloading',import:'importing',delete:'deleting'}[input.action]}
      job.done=perform(input,controller.signal,stop).catch(e=>{
        issue=controller.signal.aborted?'speech_cancelled':e.name==='TimeoutError'?'speech_download_timeout':
          e.code?.startsWith('speech_')?e.code:'speech_model_operation_failed'
      }).finally(()=>{job=null})
      return status()
    }}
}
