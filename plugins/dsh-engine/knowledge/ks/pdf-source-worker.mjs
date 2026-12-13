import {parentPort,workerData} from 'node:worker_threads'
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs'

const rows=[]
const task=getDocument({data:workerData,useWorkerFetch:false,isEvalSupported:false,disableFontFace:true})
try{
  const doc=await task.promise
  for(let page=1;page<=doc.numPages;page++){
    const content=await (await doc.getPage(page)).getTextContent()
    rows.push({story:'pdf',page,text:content.items.map(it=>(it.str||'')+(it.hasEOL?'\n':'')).join('')})
  }
}finally{await task.destroy()}
parentPort.postMessage(rows)
