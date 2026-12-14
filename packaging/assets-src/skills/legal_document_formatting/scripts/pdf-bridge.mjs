import {spawn} from 'node:child_process'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
const scripts=dirname(fileURLToPath(import.meta.url))
const python=join(scripts,'../../../office-runtime/python/python.exe')
const fail=code=>Object.assign(new Error(code),{code})
export async function runPdf(operation,files,params={},signal){
 if(!['merge-supplement','cert-crop','decrypt','inspect','images-to-pdf','form-fill','form-inspect','merge','split','rotate','preview','overlay','compress'].includes(operation))throw fail('PDF_INVALID_ARGUMENT')
 if(!Array.isArray(files)||!files.length||files.length>100||files.reduce((n,f)=>n+f.bytes.length,0)>64*1024*1024)throw fail('PDF_INPUT_INVALID')
 if(params.passwords!==undefined&&(!Array.isArray(params.passwords)||params.passwords.length>32||params.passwords.some(p=>typeof p!=='string'||p.length>512)))throw fail('PDF_INPUT_INVALID')
 signal?.throwIfAborted()
 const dir=await mkdtemp(join(tmpdir(),'juscite-pdf-'))
 try{
  const args=['-I','-B','-X','utf8',join(scripts,'pdf_worker.py'),operation]
  for(const [i,file] of files.entries()){
   const source=join(dir,i+'.bin')
   await writeFile(source,file.bytes,{flag:'wx',signal})
   args.push('--input',source)
  }
  const target=join(dir,'derived.pdf')
  const hasOutput=!['inspect','form-inspect','preview'].includes(operation)
  if(operation==='preview'||hasOutput)args.push('--output',target)
  const input=JSON.stringify({...params,names:files.map(f=>f.name)})
  signal?.throwIfAborted()
  const info=await new Promise((resolve,reject)=>{
   const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>['systemroot','windir','path','pathext','comspec'].includes(name.toLowerCase())))
   Object.assign(env,{TMP:dir,TEMP:dir,USERPROFILE:dir,HOME:dir})
   const child=spawn(python,args,{windowsHide:true,cwd:dir,env,stdio:['pipe','pipe','ignore']})
   let output='',failure
   const stop=()=>{failure='PDF_CANCELLED';child.kill()}
   const timeout=setTimeout(()=>{failure='PDF_TIMEOUT';child.kill()},120000)
   signal?.addEventListener('abort',stop,{once:true})
   child.on('error',()=>{failure='PDF_ENGINE_UNAVAILABLE'})
   child.stdin.on('error',()=>{failure??='PDF_ENGINE_UNAVAILABLE'})
   child.stdout.setEncoding('utf8')
   child.stdout.on('data',chunk=>{
    output+=chunk
    if(output.length>16*1024*1024){failure='PDF_RESULT_TOO_LARGE';child.kill()}
   })
   child.on('close',code=>{
    clearTimeout(timeout)
    signal?.removeEventListener('abort',stop)
    if(failure)return reject(fail(failure))
    let value
    try{value=JSON.parse(output)}catch{return reject(fail('PDF_ENGINE_UNAVAILABLE'))}
    if(code!==0||!value.ok)return reject(fail(value.error?.code||'PDF_PROCESS_FAILED'))
    resolve(value)
   })
   child.stdin.end(input)
  })
  signal?.throwIfAborted()
  return {info,bytes:hasOutput?await readFile(target,{signal}):undefined}
 }finally{await rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:100})}
}
