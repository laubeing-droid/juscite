import {randomUUID} from 'node:crypto'
import {reject} from './communication.js'

const transitions={
  candidate:['kept','discarded','regenerating'],
  kept:['saved','discarded','regenerating'],
  saved:['withdrawn','regenerating'],
  failed:['regenerating'],
  cancelled:['regenerating']
}
const frozen=new Set(['discarded','withdrawn'])
const conflict=()=>reject('output_conflict','研判记录已变化，请刷新后核对',409)

export function createOutputs(comms,evidenceStore){
  const {db,internal,document}=comms
  db.exec(`CREATE TABLE IF NOT EXISTS analysis_outputs(
    seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, case_id TEXT NOT NULL, message_id TEXT NOT NULL,
    kind TEXT NOT NULL, status TEXT NOT NULL, revision INTEGER NOT NULL, doc_id TEXT NOT NULL,
    source_revision INTEGER NOT NULL, refs TEXT NOT NULL, rating INTEGER, regenerated_from TEXT, created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS analysis_message ON analysis_outputs(case_id,message_id,created_at,seq);
    CREATE TABLE IF NOT EXISTS analysis_output_events(
      output_id TEXT NOT NULL, revision INTEGER NOT NULL, action TEXT NOT NULL, actor TEXT NOT NULL,
      status TEXT NOT NULL, source_revision INTEGER NOT NULL, refs TEXT NOT NULL, created_at INTEGER NOT NULL,
      PRIMARY KEY(output_id,revision))`)
  const view=row=>({id:row.id,caseId:row.case_id,messageId:row.message_id,outputType:row.kind,status:row.status,
    revision:row.revision,docId:row.doc_id,sourceRevision:row.source_revision,createdAt:row.created_at,
    regeneratedFrom:row.regenerated_from,rating:row.rating,refs:JSON.parse(row.refs)})
  function read({caseId,id}){
    const row=db.prepare('SELECT * FROM analysis_outputs WHERE case_id=? AND id=?').get(caseId,id)
    if(!row)reject('output_not_found','未找到本事项的产物',404)
    return view(row)
  }
  function commit(previous,next,action){
    const revision=(previous?.revision||0)+1
    const refs=JSON.stringify(next.refs)
    const own=!db.isTransaction
    if(own)db.exec('BEGIN IMMEDIATE')
    try{
      if(!previous){
        db.prepare(`INSERT INTO analysis_outputs(id,case_id,message_id,kind,status,revision,doc_id,source_revision,
          refs,regenerated_from,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(next.id,next.caseId,next.messageId,
          next.outputType,next.status,revision,next.docId,next.sourceRevision,refs,next.regeneratedFrom||null,Date.now())
      }else{
        const updated=db.prepare(`UPDATE analysis_outputs SET status=?,revision=?,source_revision=?,refs=?,rating=?
          WHERE case_id=? AND id=? AND revision=?`).run(next.status,revision,next.sourceRevision,refs,next.rating,
            previous.caseId,previous.id,previous.revision)
        if(!updated.changes)conflict()
      }
      db.prepare('INSERT INTO analysis_output_events VALUES(?,?,?,?,?,?,?,?)').run(next.id,revision,action,
        comms.actor().principalId,next.status,next.sourceRevision,refs,Date.now())
      if(own)db.exec('COMMIT')
    }catch(error){if(own)db.exec('ROLLBACK');throw error}
    return read(next)
  }
  const current=async row=>document(row.caseId,row.docId,row.sourceRevision)
  async function create({caseId,messageId,content,refs,regeneratedFrom,outputType='investigation',signal,finalize=operation=>operation()}){
    if(!content?.trim()||!messageId?.trim())reject('empty_output','正文或消息缺失')
    signal.throwIfAborted()
    const {document:doc}=await internal('docs/documents/create',{caseId,title:outputType==='investigation'?'执行研判 · 待核草稿':'技能产出 · 待核草稿',
      content})
    if(!doc?.id||doc.case_id!==caseId||!doc.revision)reject('draft_missing','主档未确认保存',502)
    signal.throwIfAborted()
    return finalize(()=>commit(null,{id:randomUUID(),caseId,messageId,outputType,status:'candidate',docId:doc.id,
      sourceRevision:doc.revision,refs,regeneratedFrom},'candidate'))
  }
  async function latest({caseId,id,messageId}){
    if(!id){
      const row=messageId
        ? db.prepare('SELECT id FROM analysis_outputs WHERE case_id=? AND message_id=? ORDER BY created_at DESC,seq DESC LIMIT 1').get(caseId,messageId)
        : db.prepare('SELECT id FROM analysis_outputs WHERE case_id=? ORDER BY created_at DESC,seq DESC LIMIT 1').get(caseId)
      if(!row)return {output:null}
      id=row.id
    }
    const output=read({caseId,id})
    const body=await current(output)
    const activities=db.prepare(`SELECT revision,action,status,actor,source_revision AS sourceRevision,created_at AS createdAt
      FROM analysis_output_events WHERE output_id=? ORDER BY revision`).all(id)
    const related=db.prepare('SELECT id,status,created_at AS createdAt FROM analysis_outputs WHERE case_id=? AND message_id=? ORDER BY seq DESC').all(caseId,output.messageId)
    return {output,content:body.content,activities,related}
  }
  async function transition(input){
    const row=read(input)
    const {status,rating}=input
    if(row.status===status&&rating===undefined)return {output:row}
    if(row.revision!==input.base_revision)conflict()
    if(rating!==undefined){
      if(frozen.has(row.status)||row.status==='regenerating'||!Number.isInteger(rating)||rating<1||rating>5)
        reject('invalid_rating','请为可用版本评 1 至 5 分')
      return {output:rating===row.rating?row:commit(row,{...row,rating},'rating')}
    }
    if(status==='regenerating'||!transitions[row.status]?.includes(status))reject('invalid_transition','不允许该状态变更',409)
    if(status==='saved'&&!(await current(row)).content?.trim())reject('empty_output','主档正文缺失')
    return {output:commit(row,{...row,status},status)}
  }
  async function edit(input,actor,signal,restore=false,finalize){
    const {caseId,id,text,fid,page,origin}=input
    if(!restore&&(!text?.trim()||!['manual','selection','ocr','skill'].includes(origin)))reject('invalid_entry','需要人工原文及来源')
    const row=id?read(input):null
    if(row&&(frozen.has(row.status)||row.revision!==input.base_revision))conflict()
    let content,refs
    if(restore){
      if(!row||input.docId!==row.docId||input.outputType!==row.outputType)reject('revert_scope','只能恢复同一事项和同一产物',404)
      const version=db.prepare('SELECT source_revision,refs FROM analysis_output_events WHERE output_id=? AND revision=?')
        .get(id,input.version)
      if(!version)reject('version_missing','没有该版本',404)
      content=(await document(caseId,row.docId,version.source_revision)).content
      refs=JSON.parse(version.refs)
    }else if(input.replace===true){
      if(!row||origin!=='manual')reject('invalid_edit','请选择已保存的草稿')
      content=text
      refs=row.refs
    }else{
      refs=row?.refs??[]
      if(origin==='selection'||origin==='ocr'){
        const file=evidenceStore.get(fid)
        if(!file||file.caseId!==caseId||!Number.isSafeInteger(page)||page<1)reject('source_missing','原件或页码无效',404)
        refs.push({fid,page,origin,revision:file.sha256,verification:'unverified'})
      }
      const note=origin==='skill'?'技能候选 · 未核验':'人工记录 · 未经 AI 研判'
      content=(row?(await current(row)).content+'\n\n':'')+'## '+note+(fid?' · '+fid+' 第'+page+'页':'')+'\n\n'+text
      if(!row)return {output:await create({caseId,messageId:input.messageId,content,refs,outputType:'skill',signal,finalize})}
    }
    await comms.recheck(actor,caseId,'edit',signal)
    if(read(row).revision!==row.revision)conflict()
    const {document:doc}=await internal('docs/documents/update',{id:row.docId,expected_revision:row.sourceRevision,
      content,note:restore?'按历史版本恢复':'人工修改研判'})
    if(doc.id!==row.docId||doc.revision<=row.sourceRevision)conflict()
    return {output:commit(row,{...row,status:'candidate',sourceRevision:doc.revision,refs,rating:null},restore?'revert':input.replace?'edit':'append')}
  }
  async function exportOutput(input){
    const row=read(input)
    if(row.revision!==input.base_revision||row.status!=='saved')conflict()
    const {content}=await current(row)
    if(read(row).revision!==row.revision)conflict()
    const {format}=input
    if(format==='md')return {format,contentBase64:Buffer.from(content).toString('base64'),revision:row.sourceRevision}
    if(!['docx','pdf'].includes(format))reject('unsupported_format','仅支持 Markdown、Word 和 PDF')
    const file=await internal('docs/write/export',{content,format,revision:row.sourceRevision})
    if(read(row).revision!==row.revision)conflict()
    return {format,contentBase64:file.contentBase64,revision:row.sourceRevision}
  }
  return {read,latest,commit,create,current,transition,edit,exportOutput,transitions}
}
