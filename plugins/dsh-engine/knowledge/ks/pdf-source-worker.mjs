import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs'

process.once('message',async bytes=>{
  const data=ArrayBuffer.isView(bytes)?new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength):new Uint8Array(bytes)
  const rows=[]
  const task=getDocument({data,useWorkerFetch:false,isEvalSupported:false,disableFontFace:true})
  let error=null
  try{
    const doc=await task.promise
    for(let page=1;page<=doc.numPages;page++){
      const content=await (await doc.getPage(page)).getTextContent()
      rows.push({story:'pdf',page,text:content.items.map(it=>(it.str||'')+(it.hasEOL?'\n':'')).join('')})
    }
  }catch(err){
    error=err instanceof Error?err.message:String(err)
  }finally{await task.destroy()}
  const payload=error===null?{ok:true,rows}:{ok:false,message:error}
  process.send(payload,()=>process.disconnect())
})
