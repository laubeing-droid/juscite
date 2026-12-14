import {spawn} from 'node:child_process'
import {realpathSync,existsSync} from 'node:fs'
import {join,resolve,dirname,basename} from 'node:path'
import {reject} from './communication.js'
export async function assembleDocx(payload,signal){
  signal.throwIfAborted()
  const dir=dirname(process.execPath)
  const packaged=basename(dir)==='node-runtime'?dirname(dir):join(dir,'resources')
  const roots=[packaged]
  if(basename(dir)!=='node-runtime'&&!existsSync(join(packaged,'app.asar'))){
    for(let cursor=import.meta.dirname;dirname(cursor)!==cursor;cursor=dirname(cursor))roots.push(join(cursor,'packaging/assets-src'))
    if(process.env.JUSCITE_OFFICE_PYTHON)roots.push(resolve(process.env.JUSCITE_OFFICE_PYTHON,'../../..'))
  }
  const pair=roots.map(root=>['office-runtime/python/python.exe','skills/legal_document_formatting/scripts/docx_worker.py'].map(s=>join(root,s)))
    .find(paths=>paths.every(p=>existsSync(p)&&realpathSync(p)===resolve(p)))
  if(!pair)reject('assembly_unavailable','文档装配组件不可用',503)
  const data=JSON.stringify(payload)
  if(Buffer.byteLength(data)>48*1024*1024)reject('assembly_limit','本次内容过大，请分卷生成',413)
  const result=await new Promise(resolve=>{
    const worker=spawn(pair[0],['-I','-B','-X','utf8',pair[1],'assemble_blocks'],{windowsHide:true,stdio:['pipe','pipe','ignore']})
    const stop=()=>worker.kill()
    const timer=setTimeout(stop,90000)
    signal.addEventListener('abort',stop,{once:true})
    let raw=''
    worker.stdout.setEncoding('utf8').on('data',s=>{raw+=s;if(raw.length>45000000)stop()})
    worker.stdin.on('error',stop)
    worker.on('error',()=>resolve(null))
    worker.once('close',code=>{
      clearTimeout(timer);signal.removeEventListener('abort',stop)
      try{resolve(code===0?JSON.parse(raw).contentBase64:null)}catch{resolve(null)}
    })
    worker.stdin.end(data)
  })
  signal.throwIfAborted()
  if(!result)reject('assembly_failed','成品装配失败，请核对原页、图片和模板后重试',422)
  return result
}
export async function publishWord(comms,actor,signal,caseId,filename,contentBase64,prior){
  await comms.recheck(actor,caseId,'edit',signal)
  await comms.recheck(actor,caseId,'export',signal)
  if(prior){
    await comms.document(caseId,prior.id,prior.revision,'edit')
    const saved=await comms.internal('docs/docx/save',{documentId:prior.id,expectedRevision:prior.revision,contentBase64,note:filename})
    if(saved.revision!==prior.revision+1)reject('version_failed','文书版本未确认',409)
    return {id:prior.id,revision:saved.revision,filename}
  }
  const {document}=await comms.internal('docs/docx/import',{caseId,filename,contentBase64})
  if(document?.case_id!==caseId||!document.id||!document.revision)reject('document_failed','登记未确认',409)
  return {id:document.id,revision:document.revision,filename}
}
export async function originalWord(comms,caseId,ref){
  await comms.document(caseId,ref.id,ref.revision,'export')
  const r=await comms.internal('docs/docx/open?'+new URLSearchParams({documentId:ref.id,revision:ref.revision}))
  if(r.document?.id!==ref.id||r.revision!==ref.revision)reject('version_failed','文书版本不符',409)
  return {contentBase64:r.contentBase64,filename:ref.filename}
}
