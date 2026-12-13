// Process-local owner binding. No HTTP route takes document paths or a caller identity.
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status})}

export function registerShareDocuments(connection,{db,docs,docx,createMarkupService,verifyShare}) {
  function inspect(id,grant) {
    const doc=docs.getDocument(id)
    if(verifyShare){
      try{verifyShare(doc,grant)}catch(e){if(e.code==='no_permission')fail('share_document_unavailable',404);throw e}
    }
    if(doc.deleted_at||!doc.attachment_path)fail('share_document_unavailable',404)
    return {id:doc.id,caseId:doc.case_id||null,revision:doc.revision,title:doc.title,locked:docx.lockState(doc.id).locked}
  }
  async function execute(id,input,authorizeWrite,signal){
    const grant=authorizeWrite(),current=inspect(id,grant)
    const {author,role,caseId}=grant
    if(current.caseId!==caseId)fail('share_scope_changed',403)
    const exec={signal,authorizeWrite(){
      signal?.throwIfAborted()
      const latest=authorizeWrite()
      if(latest.role!==role||inspect(id,latest).caseId!==latest.caseId)fail('share_scope_changed',403)
    }}
    const markup=createMarkupService({db,docs,docx:{...docx,save:payload=>docx.save(payload,exec)}})
    const {action,baseRevision}=input
    if(action==='read'){
      const {contentBase64}=docx.open({documentId:id,revision:current.revision})
      const {revisions,comments}=await markup.list({documentId:id,revision:current.revision})
      exec.authorizeWrite()
      return {...current,contentBase64,revisions,comments}
    }
    if(role!=='editor'&&!(role==='suggestor'&&['suggest','comment'].includes(action)))fail('share_write_denied',403)
    if(current.locked)fail('share_document_locked',423)
    if(baseRevision!==current.revision)fail('share_revision_conflict',409)
    let result
    if(action==='suggest'){
      if(!input.find||typeof input.find!=='string'||typeof input.replace!=='string')fail('share_edit_invalid')
      result=await docx.edit({document_id:id,expected_revision:baseRevision,author,edits:[{find:input.find,replace:input.replace}]},exec)
      if(!result.changes?.length)fail('share_edit_not_applied',409)
    }else if(action==='comment'){
      result=await markup.addRationale({documentId:id,baseRevision,by:author,
        items:[{changeId:input.changeId,rationale:input.comment}]},exec)
      if(!result.inserted)fail('share_comment_target_unavailable',409)
    }else if(action==='save'){
      result=docx.save({documentId:id,expectedRevision:baseRevision,author,contentBase64:input.contentBase64},exec)
    }else if(action==='accept'||action==='reject'){
      result=await markup.decisions({documentId:id,baseRevision,by:author,
        items:[{id:input.changeId,decision:action}]},exec)
    }else fail('share_action_denied',403)
    return {revision:result.revision,action}
  }
  const service={inspect,execute,readPrivate(id){
    const doc=inspect(id)
    return {...doc,contentBase64:docx.open({documentId:id,revision:doc.revision}).contentBase64}
  }}
  return connection.bindSharedDocuments(service)
}
