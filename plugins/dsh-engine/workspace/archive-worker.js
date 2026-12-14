import {workerData,parentPort} from 'node:worker_threads'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import unrar from './vendor/node-unrar-js/dist/index.esm.js'

// ExtractorData never writes to archive-provided paths. A rejected directory is
// discarded by the owner before any converted child can be registered.
const {source,work,password}=workerData
try{
  const data=readFileSync(source)
  const reader=await unrar.createExtractorFromData({data,password,wasmBinary:readFileSync(new URL('./vendor/node-unrar-js/dist/js/unrar.wasm',import.meta.url))})
  const {arcHeader,fileHeaders}=reader.getFileList()
  if(arcHeader.flags.headerEncrypted&&!password)throw Error('needs_password')
  const rows=[]
  let total=0
  for(const entry of fileHeaders){
    const name=entry.name.replaceAll('\\','/').replace(/\/$/,'')
    if(/[:\0]/.test(name)||name.split('/').some(p=>!p||p==='.'||p==='..'))throw Error('unsafe_archive')
    if(entry.flags.directory)continue
    if(entry.flags.encrypted&&!password)throw Error('needs_password')
    total+=entry.unpSize
    if(rows.length>=250||!Number.isSafeInteger(entry.unpSize)||entry.unpSize<0||entry.unpSize>52428800||total>104857600)throw Error('archive_limit')
    rows.push({name,size:entry.unpSize,index:rows.length})
  }
  let count=0
  for(const item of reader.extract({password}).files){
    if(item.fileHeader.flags.directory)continue
    const row=rows[count++]
    if(item.extraction?.byteLength!==row?.size||item.fileHeader.name.replaceAll('\\','/')!==row.name)throw Error('invalid_archive')
    writeFileSync(join(work,String(row.index)),item.extraction,{flag:'wx'})
  }
  if(count!==rows.length)throw Error('invalid_archive')
  parentPort.postMessage({rows})
}catch(e){
  const code=/PASSWORD/.test(e.reason)?'needs_password':['unsafe_archive','archive_limit','needs_password'].includes(e.message)?e.message:'invalid_archive'
  parentPort.postMessage({error:code})
}
