/** #142 local document-to-text; reuse workspace extraction and the Office OCR router. */
import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {dirname,extname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {EXTRACTABLE_EXTENSIONS,MAX_EXTRACT_BYTES,extractFile} from './extract.mjs'

export const INTAKE_DOCUMENT_EXTENSIONS=[...EXTRACTABLE_EXTENSIONS,'.png','.jpg','.jpeg','.webp','.bmp','.tif','.tiff']
const worker=fileURLToPath(new URL('./intake-document-worker.py',import.meta.url))
const failure=(code,message,status=400)=>Object.assign(new Error(message),{code,status})

function officeRuntime() {
 const supplied=process.env.JUSCITE_OFFICE_PYTHON
 if(supplied){const root=dirname(dirname(supplied));return{python:supplied,office:root,document:join(dirname(root),'document')}}
 for(let directory=dirname(worker);;directory=dirname(directory)){
  const office=join(directory,'office-runtime'),python=join(office,'python','python.exe')
  if(existsSync(python))return{python,office,document:join(directory,'document')}
  if(directory===dirname(directory))break
 }
 // Source checkout uses the same staged Office resources as packaging.
 const assets=fileURLToPath(new URL('../../../packaging/assets-src/',import.meta.url))
 return{python:join(assets,'office-runtime','python','python.exe'),office:join(assets,'office-runtime'),document:join(assets,'document')}
}

export async function extractIntakeDocument(input,{signal}={}) {
 if(!input||typeof input.name!=='string'||typeof input.dataBase64!=='string'||!input.dataBase64.length||input.dataBase64.length>Math.ceil(MAX_EXTRACT_BYTES/3)*4||input.dataBase64.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(input.dataBase64))throw failure('intake_document_invalid','请选择20MiB以内的本机文档或图片')
 const extension=extname(input.name).toLowerCase(),bytes=Buffer.from(input.dataBase64,'base64')
 if(!INTAKE_DOCUMENT_EXTENSIONS.includes(extension)||!bytes.length||bytes.length>MAX_EXTRACT_BYTES)throw failure('intake_document_invalid','文档类型不支持、为空或超过20MiB')
 signal?.throwIfAborted()
 if(EXTRACTABLE_EXTENSIONS.includes(extension)){
  const extracted=await extractFile(bytes,input.name)
  signal?.throwIfAborted()
  if(extracted.text.length>100000)throw failure('intake_document_text_too_long','提取文字超过10万字，请拆分文档后重试')
  if(extracted.text.trim())return{sourceText:extracted.text,document:{name:input.name,kind:extracted.kind,method:'text-layer',pages:extracted.pages,local:true,manualReviewRequired:true}}
  if(!extracted.needs_ocr)throw failure('intake_document_empty','文档没有可读取的文字，请核对源文件')
 }
 const runtime=officeRuntime(),executable=join(runtime.office,'tesseract','tesseract.exe')
 if(!existsSync(runtime.python)||!existsSync(executable))throw failure('intake_ocr_unavailable','随包本机OCR引擎缺失，请修复安装；未调用联网模型',503)
 const directory=await mkdtemp(join(tmpdir(),'juscite-intake-ocr-'))
 try{
  const source=join(directory,'source'+extension)
  await writeFile(source,bytes,{mode:0o600})
  const allowed=new Set(['systemroot','windir','path','pathext','comspec'])
  const environment={...Object.fromEntries(Object.entries(process.env).filter(([key])=>allowed.has(key.toLowerCase()))),TEMP:directory,TMP:directory,PYTHONDONTWRITEBYTECODE:'1',PYTHONIOENCODING:'utf-8'}
  const value=await new Promise((resolve,reject)=>{
   const child=spawn(runtime.python,['-I','-B','-X','utf8',worker],{stdio:['pipe','pipe','ignore'],windowsHide:true,env:environment,cwd:directory})
   let stdout='',startError,stopping,timedOut=false
   const stop=()=>{
    if(child.exitCode!==null||child.signalCode!==null)return
    if(stopping)return
    if(process.platform==='win32'&&child.pid)stopping=new Promise(done=>{
     const killer=spawn(join(process.env.SystemRoot||'C:/Windows','System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'})
     killer.on('error',error=>{startError=error;child.kill();done()});killer.on('close',()=>done())
    })
    else{child.kill();stopping=Promise.resolve()}
   }
   const timeout=setTimeout(()=>{timedOut=true;stop()},90000)
   signal?.addEventListener('abort',stop,{once:true})
   child.on('error',error=>{startError=error})
   child.stdout.setEncoding('utf8');child.stdout.on('data',chunk=>{stdout+=chunk;if(stdout.length>2*1024*1024)stop()})
   child.on('close',async code=>{
    clearTimeout(timeout);signal?.removeEventListener('abort',stop)
    if(stopping)await stopping
    if(signal?.aborted){reject(signal.reason);return}
    if(timedOut){reject(failure('intake_ocr_timeout','本机OCR超时，请拆分文档后重试；原文未替换',504));return}
    if(startError){reject(failure('intake_ocr_unavailable','随包本机OCR运行环境无法启动，请修复安装',503));return}
    let result
    try{result=JSON.parse(stdout)}catch{reject(failure('intake_ocr_failed','本机OCR未正常完成，请核对文档或缩小文件后重试',502));return}
    if(code!==0||!result.ok){reject(failure(result.code||'intake_ocr_failed',result.message||'本机OCR未完成，原文未替换',422));return}
    resolve(result)
   })
   child.stdin.on('error',error=>{if(error.code!=='EPIPE')startError=error})
   child.stdin.end(JSON.stringify({source,documentRoot:runtime.document,executable,tessdata:join(runtime.office,'tesseract','tessdata')}))
   if(signal?.aborted)stop()
  })
  return{sourceText:value.text,document:{name:input.name,kind:extension.slice(1),method:'local-ocr',engine:value.engine,pages:value.pages,local:true,manualReviewRequired:true}}
 }finally{await rm(directory,{recursive:true,force:true})}
}
