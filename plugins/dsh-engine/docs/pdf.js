import {basename,join} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'

export function watermarkPages(selection,total){
  const page=value=>value==='last'?total:value==='first'?1:Number(value)
  if(['all','odd','even'].includes(selection))
    return Array.from({length:total},(_,i)=>i+1).filter(n=>selection==='all'||n%2===(selection==='odd'?1:0))
  const set=new Set()
  for(const token of Array.isArray(selection)?selection:String(selection).split(/[,，]/)){
    const match=/^(first|last|\d+)(?:-(first|last|\d+))?$/.exec(String(token).trim())
    if(!match)return []
    const start=page(match[1]),end=page(match[2]??match[1])
    if(!(1<=start&&start<=end&&end<=total))return []
    for(let n=start;n<=end;n++)set.add(n)
  }
  return [...set]
}

export function mountPdfAssembly(ctx,{apiRoute,json,businessRequest,documents,documentSkillExecute,pending,
    authorize,threadScope,source,check,digest,pdfRunner,convertDocxToPdf}){
  const errorCode=e=>/^(?:PDF_[A-Z_]+|DOCX_[A-Z_]+|PASSWORD_REQUIRED|EMPTY_PDF|no_fillable_form|IMAGE_TO_PDF_FAILED)$/.test(e.code)?e.code:
    [403,404].includes(e.status)?'PDF_ACCESS_DENIED':'PDF_PROCESS_FAILED'
  for(const action of ['acroform','assemble'])apiRoute('/pdf/'+action,['POST'],async request=>{
    const headers=new Headers(ctx.connection.requestHeaders?.()||request.headers)
    if(!headers.has('cookie')&&request.headers.has('cookie'))headers.set('cookie',request.headers.get('cookie'))
    let key,controller
    try{
      check(!request.headers.has('origin')||request.headers.get('origin')===new URL(request.url).origin,'PDF_ACCESS_DENIED')
      const q=await request.json()
      const actor=await authorize(headers,request.signal)
      const requestId=q.requestId??randomUUID()
      check(/^[a-zA-Z0-9_-]{8,96}$/.test(requestId))
      key=actor+':'+requestId
      check(!pending.has(key)&&pending.size<8,'PDF_BUSY')
      controller=new AbortController()
      pending.set(key,controller)
      const signal=AbortSignal.any([request.signal,controller.signal])
      const run=await pdfRunner()
      const {docxService,governance}=documents()
      const recheck=[]
      let total=0,bound
      const load=async ref=>{
        signal.throwIfAborted()
        check(ref&&typeof ref==='object')
        const {documentId,attachmentId,materialId,threadId,caseId}=ref
        check([documentId,attachmentId,materialId,ref.content].filter(Boolean).length===1,'PDF_SOURCE_INVALID')
        const read=async()=>{
          let file,id,revision,scope=caseId
          if(documentId){
            await governance.authorize(documentId,'export',signal,{exporting:true})
            const current=docxService.open({documentId})
            scope=current.document.case_id||''
            check((!caseId||caseId===scope)&&current.revision===ref.revision,'PDF_SOURCE_CHANGED')
            file={name:current.filename,bytes:Buffer.from(current.contentBase64,'base64')}
            id=documentId;revision=current.revision
          }else if(attachmentId){
            check(/^att_[a-f0-9]{24}$/.test(attachmentId)&&threadId,'PDF_ACCESS_DENIED')
            const thread=await threadScope(threadId,headers,signal)
            check((thread.caseId||'')===(caseId||''),'PDF_ACCESS_DENIED')
            check(actor===await authorize(headers,signal,thread.caseId),'PDF_ACCESS_DENIED')
            const result=await businessRequest('/v1/attachments/'+attachmentId+'/content?thread_id='+encodeURIComponent(threadId),undefined,headers,signal)
            const a=result.attachment
            check(a.id===attachmentId&&a.threadIds.includes(threadId)&&a.hash===ref.revision,'PDF_SOURCE_CHANGED')
            file={name:basename(a.name),bytes:Buffer.from(result.dataBase64,'base64')}
            check(digest(file.bytes)===a.hash,'PDF_SOURCE_CHANGED')
            id=attachmentId;revision=a.hash
          }else{
            if(materialId)check(actor===await authorize(headers,signal,caseId),'PDF_ACCESS_DENIED')
            file=source(ref,actor)
            id=materialId||digest(file.bytes);revision=materialId?ref.sourceRevision:id
            if(!materialId&&ref.revision!==undefined)check(ref.revision===revision,'PDF_SOURCE_CHANGED')
          }
          if(documentId||materialId||attachmentId){
            if(bound===undefined)bound=scope||''
            check(bound===(scope||''),'PDF_ACCESS_DENIED')
          }
          return {...file,id,revision}
        }
        const file=await read()
        total+=file.bytes.length
        check(total<=64*1024*1024&&file.bytes.length<=32*1024*1024,'PDF_INPUT_INVALID')
        if(!ref.content){
          const sha=digest(file.bytes)
          recheck.push(async()=>check(digest((await read()).bytes)===sha,'PDF_SOURCE_CHANGED'))
        }
        return file
      }
      const finish=async()=>{
        for(const verify of recheck)await verify()
        check(actor===await authorize(headers,signal),'PDF_ACCESS_DENIED')
        signal.throwIfAborted()
      }
      const out=(name,bytes)=>({filename:name,content:bytes.toString('base64'),resultRevision:digest(bytes),bytes:bytes.length})
      const passwords=q.passwords??[]
      if(action==='acroform'){
        const file=await load(q.file||q)
        const {info}=await run('form-inspect',[file],{passwords},signal)
        delete info.passwordIndex
        const groups=new Map()
        for(const field of info.fields){
          if(!groups.has(field.name))groups.set(field.name,[])
          groups.get(field.name).push({page:field.page,rect:field.rect,widget:field.widget,options:field.options})
        }
        if(q.mode==='extract'){
          await finish()
          return json({...info,fields:info.fields.map(f=>({...f,widgets:groups.get(f.name)}))})
        }
        check(q.mode==='fill'&&q.expected_revision===info.sha256,'PDF_SOURCE_CHANGED')
        const signatures=[]
        for(const mark of q.signatures||[]){
          check(mark.confirmed===true,'PDF_SIGNATURE_CONFIRM_REQUIRED')
          const image=await load(mark.file)
          check(image.bytes.length<=4*1024*1024,'PDF_SIGNATURE_IMAGE_INVALID')
          signatures.push({field_id:mark.field_id,page:mark.page,widget:mark.widget,confirmed:true,image:image.bytes.toString('base64')})
        }
        const changes=Array.isArray(q.values)?q.values:Object.entries(q.values||{}).map(([name,value])=>{
          const options=groups.get(name)||[]
          check(options.length===1,'PDF_WIDGET_INVALID')
          return {...options[0],field_id:name,value}
        })
        const result=await run('form-apply',[file],{changes,signatures,flatten:q.flatten===true,passwords,
          confirmSignature:q.confirmSignature===true},signal)
        delete result.info.passwordIndex
        await finish()
        return json({...result.info,...out(file.name.replace(/\.pdf$/i,'')+'.filled.pdf',result.bytes),
          warning:signatures.length?'图像印记，不是数字签名':info.signed?'已修改副本，签名有效性未验证':''})
      }

      check(Array.isArray(q.items)&&q.items.length&&q.items.length<=100)
      const order=q.order??q.items.map((_,i)=>i)
      check(Array.isArray(order)&&order.length===q.items.length&&new Set(order).size===order.length&&
        order.every(i=>Number.isInteger(i)&&q.items[i]),'PDF_ORDER_INVALID')
      if(q.pdfa===true){
        check(!q.outputPassword,'PDF_ARCHIVE_ENCRYPTION_CONFLICT')
        check(q.output!=='docx'&&!q.derivative,'PDF_ARCHIVE_OUTPUT_CONFLICT')
      }
      const files=[],results=[],sourceIds=[],mergeDocx=q.output==='docx'
      const signed=q.confirmSignature===true
      for(const index of order){
        const ref=q.items[index],prior=recheck.length
        try{
          const file=await load(ref)
          let bytes=file.bytes
          if(/\.docx?$/i.test(file.name)){
            const dir=mkdtempSync(join(tmpdir(),'juscite-assembly-'))
            try{
              const input=join(dir,'source.docx'),output=join(dir,'preview.pdf')
              if(/\.doc$/i.test(file.name)){
                check(bytes.subarray(0,8).toString('hex')==='d0cf11e0a1b11ae1','PDF_SOURCE_INVALID')
                const old=join(dir,'legacy.doc')
                writeFileSync(old,bytes,{flag:'wx',mode:0o600})
                const legacy=await documentSkillExecute({kind:'legacy',operation:'convert',args:['--input',old,'--output',input]},{signal,workspace:dir})
                check(legacy.output?.status==='ok','DOCX_LEGACY_UNSUPPORTED')
                bytes=readFileSync(input)
              }else writeFileSync(input,bytes,{flag:'wx',mode:0o600})
              if(!mergeDocx){
                const value=await convertDocxToPdf({input,output,signal,timeoutMs:60000,isolated:true})
                check(value.status==='ok',value.detail?.bad_docx?'PDF_SOURCE_INVALID':'PDF_OFFICE_UNSUPPORTED')
                bytes=readFileSync(output)
              }
            }finally{rmSync(dir,{recursive:true,force:true,maxRetries:3})}
          }else if(mergeDocx)check(false,'DOCX_INPUT_REQUIRED')
          else if(/\.(png|jpe?g|webp|tiff?|bmp)$/i.test(file.name))bytes=(await run('images-to-pdf',[file],{},signal)).bytes
          else check(/\.pdf$/i.test(file.name),'PDF_TYPE_UNSUPPORTED')
          const value={name:file.name,bytes}
          if(!mergeDocx){
            const {info}=await run('inspect',[value],{passwords},signal)
            check(!info.locked,'PASSWORD_REQUIRED')
            check(!info.signed||signed,'PDF_SIGNATURE_CONFIRM_REQUIRED')
          }
          files.push(value)
          sourceIds.push(file.id)
          results.push({index,status:'ready',sourceId:file.id,revision:file.revision,name:file.name})
        }catch(error){
          signal.throwIfAborted()
          if(error.code==='PDF_TIMEOUT')throw error
          recheck.splice(prior)
          results.push({index,status:'failed',error:errorCode(error)})
        }
      }
      if(!files.length)return json({ok:false,status:'failed',results,error:results[0].error},results.some(r=>r.error==='PDF_SOURCE_CHANGED')?409:422)
      const status=files.length===results.length?'done':'partial'
      if(mergeDocx){
        const {bytes}=await run('merge-docx',files,{},signal)
        await finish()
        return json({ok:true,status,results,...out('合并副本.docx',bytes)})
      }
      const merged=await run('merge-supplement',files,{sourceIds,passwords,confirmSignature:signed,includeToc:q.includeToc!==false,preserveOutline:true},signal)
      const {info}=merged
      let bytes=merged.bytes
      const overlay=q.overlay
      if(overlay){
        const stamp=await load(overlay.file||overlay)
        const pages=watermarkPages(overlay.pages,info.page_count)
        check(pages.length,'PDF_RANGE_INVALID')
        bytes=(await run('watermark',[{name:'merged.pdf',bytes},stamp],{pages,passwords,watermarkPage:overlay.watermarkPage,confirmSignature:signed},signal)).bytes
        info.watermarkedPages=pages
        info.watermarkSource={id:stamp.id,revision:stamp.revision}
      }
      if(q.pdfa===true){
        const archive=await run('archive',[{name:'merged.pdf',bytes}],{},signal)
        check(archive.info.pdfa==='PDF/A-2b'&&archive.info.page_count===info.page_count,'PDF_ARCHIVE_VALIDATION_FAILED')
        bytes=archive.bytes
        info.pdfa=archive.info.pdfa
        info.validator=archive.info.validator
      }
      if(q.outputPassword){
        bytes=(await run('seal',[{name:'merged.pdf',bytes}],{secret:q.outputPassword,confirmSignature:signed},signal)).bytes
        info.resultEncrypted=true
      }
      await finish()
      const receipt=out(info.pdfa?'合卷.pdfa-2b.pdf':'合卷.pdf',bytes)
      if(q.derivative===true){
        check(files.length===1&&results.length===1&&q.items[0].documentId&&!q.outputPassword&&!overlay&&!info.tocPages)
        docxService.derivative(q.items[0].documentId,q.items[0].revision,bytes)
      }
      return json({...info,...receipt,resultSize:bytes.length,status,results,entries:info.entries.map(r=>({...r,start_page:r.start,printed_page:r.start}))})
    }catch(error){
      const code=errorCode(error)
      if(controller?.signal.aborted||request.signal.aborted)return json({ok:false,status:'cancelled',error:'PDF_CANCELLED'})
      if(code.startsWith('PDF_ARCHIVE_'))return json({ok:false,status:code.endsWith('_UNAVAILABLE')?'unsupported':'failed',error:code,code},422)
      return json({ok:false,error:code,code},code==='PDF_TIMEOUT'?503:code==='PDF_ACCESS_DENIED'?403:['PDF_SOURCE_CHANGED','PDF_BUSY'].includes(code)?409:400)
    }finally{if(controller)pending.delete(key)}
  })
}

