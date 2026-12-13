import {createHash} from 'node:crypto'
import {basename,join,relative} from 'node:path'
import {readFileSync,realpathSync} from 'node:fs'
import {businessRequest} from './leads.js'
import {NamedApiError} from './index.js'
import {mailWorker} from './mail-transport.js'

export function reject(code,message,status=400){throw new NamedApiError(code,message,status)}
export function manager(actor){
  if(!actor.local&&!(actor.admin&&actor.stepUp))reject('step_up_required','需要管理员升阶验证',403)
}
export function communication(ctx,registry,{apiRoute,evidenceStore,evPaths,config={}}={}){
  const {access,cases}=registry
  const actor=()=>access.state().actor
  const internal=(path,body)=>businessRequest('/v1/dsh/plugin-api/api/juscite-'+path,body,access.state().headers,access.state().signal)
  async function recheck(original,caseId,permission='view',signal) {
    await access.asActor(signal,async live=>{
      if(live.principalId!==original.principalId||live.organizationId!==original.organizationId||live.role!==original.role)reject('access_revoked','身份已改变',403)
      if(caseId)await access.must(caseId,permission)
    })
  }
  const route=(path,method,operation)=>apiRoute(path,[method],async req=>{
    const reply=(value,status=200)=>Response.json(value,{status,headers:{'cache-control':'no-store'}})
    try {
      if(req.method!==method||req.headers.get('sec-fetch-site')==='cross-site'||
          (req.headers.has('origin')&&req.headers.get('origin')!==new URL(req.url).origin))reject('forbidden','请求来源无效',403)
      if(method==='POST'&&!/^application\/json\b/i.test(req.headers.get('content-type')||''))reject('invalid_body','需要 JSON',415)
      const input=method==='GET'?Object.fromEntries(new URL(req.url).searchParams):await req.json()
      const data=await access.asActor(req.signal,live=>operation(input,live,req.signal))
      return reply({ok:true,...data})
    }catch(e){
      return e instanceof NamedApiError?reply({ok:false,code:e.code,message:e.message},e.status||400):
        reply({ok:false,code:'communication_failed',message:'通信操作未完成，请核对记录'},503)
    }
  })
  async function document(caseId,id,revision,action='view'){
    await access.must(caseId,action)
    if(!id||!Number.isSafeInteger(revision)||revision<1)reject('revision_required','须指定文书和已保存版本')
    const {document}=await internal('docs/documents/get?'+new URLSearchParams({caseId,id,revision}))
    if(document?.id!==id||document.case_id!==caseId||document.revision!==revision)reject('document_mismatch','案件或文书版本不匹配',404)
    return document
  }
  async function processFile(input){
    const worker=mailWorker(ctx,config,input,{signal:access.state().signal})
    const result=await worker.completion
    if(!result.ok)reject('file_review_required','文件不可读取或含待处理批注、修订或嵌入内容，请复核后重试')
    return result.result
  }
  async function attachment(caseId,ref,pdf=false) {
    await access.must(caseId,'export')
    const {id,revision}=ref
    if(ref.kind==='evidence'){
      const item=evidenceStore.get(id)
      if(!item||item.caseId!==caseId||item.updatedAt!==revision||basename(item.fileName)!==item.fileName)reject('evidence_changed','证据版本已改变',409)
      const dir=realpathSync(join(evPaths.caseRoot,'cases',caseId,'evidence'))
      const path=realpathSync(join(dir,item.fileName))
      if(relative(dir,path)!==item.fileName||!item.fileName.toLowerCase().endsWith('.pdf'))reject('pdf_required','仅可发送归档 PDF')
      return {id,revision,name:item.fileName,content_type:'application/pdf',base64:readFileSync(path).toString('base64')}
    }
    const source=await document(caseId,id,revision,'export')
    const name=String(source.title||id).replace(/[\\/:*?"<>|\r\n]/g,'_')+'-r'+revision
    if(pdf){
      const result=await internal('docs/documents/docx-pdf',{documentId:id,revision})
      if(!result.ok||result.revision!==revision)reject('pdf_export_failed','指定版本 PDF 未成功派生')
      const url=new URL('/v1/dsh/plugin-api/api/juscite-docs/documents/renditions',process.env.JUSCITE_RUNTIME_URL)
      if(url.protocol!=='http:'||url.hostname!=='127.0.0.1')reject('host_unavailable','文书服务不可用')
      url.search=new URLSearchParams({documentId:id,revision,kind:'pdf-lo',download:1})
      const headers={cookie:new Headers(access.state().headers).get('cookie')||''}
      if(process.env.JUSCITE_RUNTIME_TOKEN)headers.authorization='Bearer '+process.env.JUSCITE_RUNTIME_TOKEN
      const response=await fetch(url,{headers,signal:access.state().signal,redirect:'error'})
      if(!response.ok)reject('pdf_export_failed','无法读取派生 PDF')
      return {id,revision,name:name+'.pdf',content_type:'application/pdf',base64:Buffer.from(await response.arrayBuffer()).toString('base64')}
    }
    if(!source.has_docx_original&&!source.attachment_path&&!source.attachment&&!source.has_attachment){
      if(typeof source.content!=='string')reject('attachment_unavailable','所选版本没有可读正文')
      return {id,revision,name:name+'.txt',content_type:'text/plain',base64:Buffer.from(source.content).toString('base64')}
    }
    const original=await internal('docs/docx/open?'+new URLSearchParams({documentId:id,revision}))
    if(original.revision!==revision||original.document?.id!==id)reject('revision_mismatch','原件版本不一致')
    const cleaned=await processFile({operation:'outbound_copy',base64:original.contentBase64})
    return {id,revision,name:name+'.docx',content_type:original.mimeType,base64:cleaned.base64}
  }
  async function http(url,init={},beforeSend){
    const target=new URL(url)
    if(target.protocol!=='https:'||target.username||target.password)reject('endpoint_invalid','服务地址不安全')
    try {await ctx.connection.assertOutbound(target.hostname)}
    catch {reject('policy_blocked','出站许可未批准',403)}
    const signal=AbortSignal.timeout(30000)
    init.signal?.throwIfAborted()
    beforeSend?.()
    return fetch(target,{...init,redirect:'error',signal:init.signal?AbortSignal.any([init.signal,signal]):signal})
  }
  const key=async(op,name,value)=>{
    try {return await ctx.keychain[op](name,...(value===undefined?[]:[value]))}
    catch {reject('keychain_unavailable','系统密钥链不可用',503)}
  }
  async function interviewEvidence(caseId,ref,download=false){
    await access.must(caseId,download?'export':'view')
    const item=evidenceStore.get(ref.id)
    if(!item||item.caseId!==caseId||!item.sha256||ref.sha256!==item.sha256||basename(item.fileName)!==item.fileName)
      reject('evidence_changed','本案材料缺失或版本已变更',409)
    const root=realpathSync(evPaths.caseRoot)
    const local=join('cases',caseId,'evidence',item.fileName)
    const path=realpathSync(join(root,local))
    if(relative(root,path)!==local||item.size>16*1024*1024)reject('evidence_unavailable','材料不可用或超过 16 MiB',409)
    const bytes=readFileSync(path)
    if(createHash('sha256').update(bytes).digest('hex')!==ref.sha256)reject('evidence_changed','归档件已变更',409)
    return {id:item.id,sha256:item.sha256,name:item.name,...download?{filename:basename(item.name),contentType:'application/octet-stream',base64:bytes.toString('base64')}:{}}
  }
  return {actor,route,internal,recheck,document,attachment,processFile,http,key,db:cases.db,access,cases,apiRoute,interviewEvidence}
}
