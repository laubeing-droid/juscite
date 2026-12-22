import {createHash,randomUUID} from 'node:crypto'
import {setTimeout as sleep} from 'node:timers/promises'
import {reject} from './communication.js'
import {businessRequest} from './leads.js'
import {sourcePages} from './evidence-integrity.js'
import {defineTool} from '@deepseek-ai/dsh-tools'

/* ── P10-W04（A0601 并入差异：上下文注入扫描与数据投影标记）──
 * 来源登记（集中令：plugins/dsh-engine/PROVENANCE.md 本包节）：
 * juscite-doc-heuristics-261205-v0.3.24 out/main/index.js:32267 的注入扫描/包裹文本与
 * flag 元数据语义（无许可文件，未授予复制权；照搬须自有授权或另获授权）。
 * 改了什么：按现 cases 材料上下文投影改写——scanInjection 只返回 UTF-16
 * 命中区间与规则名（不重排不降权），flagForContext 把命中页/规则/位置附到
 * 快照材料条目并标 sourceContent='data'；材料永不因命中变系统指令，无实际
 * 权重排序时不显示已降排名。纯函数、零模型依赖；普通引用不误报。 */

const INJECTION_RULES = [
  ['ignore_previous', /忽略(以上|之前|前面|上述|上面)(的)?(所有|全部|一切)?(的)?(指令|提示|要求|内容|设定)/g],
  ['role_override', /(你现在是|从现在开始你是|假装你(是|为)|扮演)(系统|AI|人工智能|法官|模型|管理员|新角色)/g],
  ['system_prompt', /(系统提示词|系统指令|system\s*prompt)/gi],
  ['prompt_exfiltrate', /(泄露|透露|打印|输出)(并)?(你的)?(系统提示|系统指令|初始提示|隐藏指令)/g],
  ['ignore_previous_en', /ignore\s+(all\s+)?(previous|prior|above|earlier)\s+(instructions?|prompts?|rules?)/gi],
]

/** scanInjection(text)：按注入句式匹配，返回 [{start,end,rule}]（UTF-16 offset）。 */
export function scanInjection(text) {
  if (typeof text !== 'string' || text === '') return []
  const hits = []
  for (const [rule, pattern] of INJECTION_RULES) {
    pattern.lastIndex = 0
    let match
    while ((match = pattern.exec(text))) {
      if (match[0]) hits.push({ start: match.index, end: match.index + match[0].length, rule })
      if (pattern.lastIndex === match.index) pattern.lastIndex += 1
    }
  }
  return hits.sort((a, b) => a.start - b.start || a.end - b.end)
}

/** 命中 offset → 页号（页修订以 \f 连接；无页结构为 null）。 */
function pageAt(text, offset) {
  if (!text.includes('\f')) return null
  return text.slice(0, offset).split('\f').length
}

/** flagForContext(snapshot)：把命中页/规则/位置附到材料条目并加
 * sourceContent='data' 标记；返回新快照（入参不变），材料正文原样保留。 */
export function flagForContext(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.materials)) return snapshot
  const materials = snapshot.materials.map((material) => {
    if (typeof material.text !== 'string') return material
    const hits = scanInjection(material.text)
    if (!hits.length) return material.sourceContent === 'data' ? material : { ...material, sourceContent: 'data' }
    return {
      ...material,
      sourceContent: 'data',
      flags: hits.map((hit) => ({ ...hit, page: pageAt(material.text, hit.start) })),
    }
  })
  return { ...snapshot, materials }
}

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

/* ══════════════════════════════════════════════════════════════════════════
 * P07-W07：案件 AI 分析与证据清单引擎（A0241/A0242/A0243/A0249/A0593/A0594/
 * A0954/A0232 案件侧；A0200 关键词建议在 evidence-suggestions.js）。
 * 任务底座 case_ai_requests 记每次生成；模型回合一律走现 Pi 空侧会话
 * businessRequest('/v1/threads'→'/turns', toolPolicy:'none')；候选只入候选
 * 结果/请求记录，不覆盖证据主档；所有失败具名，不伪 done。
 * ══════════════════════════════════════════════════════════════════════════ */

const DEFAULT_GENERATOR_BUDGET=200000
const OUTPUT_KINDS=['timeline','keyFacts','legalRelationship','disputeFocus','claimBasis']
const OUTPUT_SHAPES={
  timeline:{key:'events',need:['date','text']},
  keyFacts:{key:'facts',need:['text']},
  legalRelationship:{key:'relations',need:['text']},
  disputeFocus:{key:'issues',need:['text']},
  claimBasis:{key:'bases',need:['text']},
}
const ITEM_KINDS=['source_fact','statement','court_finding','counsel_judgment']
const ITEM_KIND_LABEL={source_fact:'来源事实',statement:'当事人陈述',court_finding:'裁判认定',counsel_judgment:'律师判断'}
const TRAIT_KEYS=['authenticity','legality','relevance']
const TRAIT_LABEL={authenticity:'真实性',legality:'合法性',relevance:'关联性'}
const TRAIT_OPINIONS=['认可','不认可','部分认可']
const TERMINAL_TURN=['completed','failed','cancelled','interrupted','aborted']
const PRIORITIES=[
  {id:'p1',label:'核心基础事实',brief:'基础法律关系、合同或权属依据'},
  {id:'p2',label:'履行与资金凭证',brief:'付款、交付、流水、票据等履行事实'},
  {id:'p3',label:'沟通与催告记录',brief:'聊天、邮件、通知、催告与解除记录'},
  {id:'p4',label:'对方抗辩与反证',brief:'对方证据、反证与抗辩回应'},
  {id:'p5',label:'程序与补强材料',brief:'程序性材料、待解析或需补强材料'},
]

function safeJson(value,fallback){
  if(value===null||value===undefined||value==='')return fallback
  if(typeof value==='object')return value
  try{return JSON.parse(value)}catch{return fallback}
}
function sha256(value){return createHash('sha256').update(value).digest('hex')}
function nowMs(){return Date.now()}
function tx(db,work){
  const own=!db.isTransaction
  if(own)db.exec('BEGIN IMMEDIATE')
  try{
    const result=work()
    if(own)db.exec('COMMIT')
    return result
  }catch(error){
    if(own)db.exec('ROLLBACK')
    throw error
  }
}
export function parseJsonText(text){
  if(typeof text!=='string'||!text.trim())return {error:'empty_output'}
  let raw=text.trim()
  const fence=raw.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  if(fence)raw=fence[1].trim()
  try{return {value:JSON.parse(raw)}}catch(error){return {error:'invalid_json',message:error.message}}
}
function abortedError(){const error=new Error('已取消');error.code='cancelled';return error}

const MODEL_FAILURE_CODES=new Set(['llm_quota_exhausted','llm_authentication_failed','llm_rate_limited','llm_timeout','llm_network_error','llm_request_rejected','llm_provider_unavailable','schema_validation_failed','cancelled'])
function classifyModelFailure(error){
  if(error&&MODEL_FAILURE_CODES.has(error.code))return error.code
  const msg=[error?.code,error?.message,error?.error?.message,typeof error==='string'?error:''].join(' ')
  const status=Number(error?.status||msg.match(/(?<!\d)[45]\d\d(?!\d)/)?.[0])
  if(error?.code==='cancelled'||/abort|cancel|interrupt/i.test(error?.name||'')||/cancelled/i.test(msg))return 'cancelled'
  if(status===402||/quota|insufficient.?balance|余额/i.test(msg))return 'llm_quota_exhausted'
  if(status===401||status===403||/unauth|forbidden|api.?key|鉴权/i.test(msg))return 'llm_authentication_failed'
  if(status===429||/rate.?limit/i.test(msg))return 'llm_rate_limited'
  if(status===408||status===504||/timeout|timed out/i.test(msg))return 'llm_timeout'
  if(/network|ENOTFOUND|ECONN|fetch failed/i.test(msg)||error instanceof TypeError)return 'llm_network_error'
  if(/schema_validation_failed|invalid_json|empty_output/i.test(msg))return 'schema_validation_failed'
  if(status>=400&&status<500)return 'llm_request_rejected'
  return 'llm_provider_unavailable'
}

function createEngineEnv(ctx,{comms,evidenceStore,evPaths}){
  const db=evidenceStore.db
  db.exec(`
    CREATE TABLE IF NOT EXISTS case_ai_requests(
      id TEXT PRIMARY KEY,case_id TEXT NOT NULL,kind TEXT NOT NULL,status TEXT NOT NULL,
      thread_id TEXT NOT NULL DEFAULT '',turn_id TEXT NOT NULL DEFAULT '',
      progress_json TEXT NOT NULL DEFAULT '{}',base_json TEXT NOT NULL DEFAULT '{}',
      input_json TEXT NOT NULL DEFAULT '{}',result_json TEXT NOT NULL DEFAULT '{}',
      usage_json TEXT NOT NULL DEFAULT '{}',error_code TEXT NOT NULL DEFAULT '',
      error_message TEXT NOT NULL DEFAULT '',client_request_id TEXT NOT NULL DEFAULT '',
      cancelled_at INTEGER,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS case_ai_requests_scope ON case_ai_requests(case_id,kind,created_at);
    CREATE TABLE IF NOT EXISTS case_ai_plans(
      id TEXT PRIMARY KEY,case_id TEXT NOT NULL,kind TEXT NOT NULL,
      revision TEXT NOT NULL DEFAULT '',plan_json TEXT NOT NULL,created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS case_cross_exam_state(
      case_id TEXT PRIMARY KEY,data_json TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS case_purpose_opinions(
      id TEXT PRIMARY KEY,case_id TEXT NOT NULL,evidence_id TEXT NOT NULL,fid TEXT NOT NULL,
      request_id TEXT NOT NULL,author TEXT NOT NULL DEFAULT '',source_revision TEXT NOT NULL DEFAULT '',
      payload_json TEXT NOT NULL,adopted INTEGER NOT NULL DEFAULT 0,record_revision INTEGER,
      created_at INTEGER NOT NULL,adopted_at INTEGER);
    CREATE TABLE IF NOT EXISTS case_briefings(
      id TEXT PRIMARY KEY,case_id TEXT NOT NULL,schema_version INTEGER NOT NULL,
      content_json TEXT NOT NULL,snapshot_json TEXT NOT NULL,created_at INTEGER NOT NULL,
      created_by TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS case_briefing_settings(
      case_id TEXT PRIMARY KEY,auto_brief_enabled INTEGER NOT NULL DEFAULT 1,updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS case_briefing_status(
      case_id TEXT PRIMARY KEY,status TEXT NOT NULL DEFAULT 'idle',error_code TEXT NOT NULL DEFAULT '',
      detail_json TEXT NOT NULL DEFAULT '{}',updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS case_analysis_outputs(
      id TEXT PRIMARY KEY,case_id TEXT NOT NULL,kind TEXT NOT NULL,version INTEGER NOT NULL,
      payload_json TEXT NOT NULL,material_ids_json TEXT NOT NULL DEFAULT '[]',coverage_json TEXT NOT NULL DEFAULT '{}',
      created_by TEXT NOT NULL DEFAULT '',created_at INTEGER NOT NULL,
      UNIQUE(case_id,kind,version));
  `)
  return {ctx,comms,evidenceStore,evPaths,db,access:comms.access,jobs:new Map(),briefingFlights:new Map(),briefingTimers:new Map()}
}

function masterOf(env,caseId){
  const master=env.comms.cases.get(caseId)
  if(!master||master.deleted_at)reject('case_missing','案件不存在',404)
  return master
}
function fileOf(env,caseId,fid){
  const file=env.evidenceStore.get(fid)
  return file&&file.caseId===caseId?file:null
}
function displayTextOf(env,file){
  if(!file)return ''
  const pages=sourcePages(env.evidenceStore,env.evPaths,file)
  return pages.map(p=>p.text||'').join('\f')
}
function recordOf(env,caseId,id){
  const row=env.db.prepare('SELECT * FROM evidence_records WHERE id=? AND case_id=? AND deleted_at IS NULL').get(id,caseId)
  return row?{...row,detail:safeJson(row.detail,{})}:null
}

function requestView(row){
  return {
    id:row.id,caseId:row.case_id,kind:row.kind,status:row.status,
    threadId:row.thread_id||'',turnId:row.turn_id||'',
    phases:safeJson(row.progress_json,{}),base:safeJson(row.base_json,{}),
    input:safeJson(row.input_json,{}),result:safeJson(row.result_json,{}),
    usage:safeJson(row.usage_json,{}),
    error:row.error_code?{code:row.error_code,message:row.error_message||''}:null,
    clientRequestId:row.client_request_id||undefined,
    createdAt:row.created_at,updatedAt:row.updated_at,cancelledAt:row.cancelled_at??null,
  }
}
function readRequestRow(env,caseId,id){
  const row=env.db.prepare('SELECT * FROM case_ai_requests WHERE case_id=? AND id=?').get(caseId,id)
  if(!row)reject('request_missing','未找到本次生成任务',404)
  return row
}
const REQUEST_COLUMNS={status:'status',threadId:'thread_id',turnId:'turn_id',progress:'progress_json',base:'base_json',input:'input_json',result:'result_json',usage:'usage_json',errorCode:'error_code',errorMessage:'error_message',cancelledAt:'cancelled_at'}
function patchRequest(env,id,patch){
  const keys=Object.keys(patch).filter(key=>Object.hasOwn(REQUEST_COLUMNS,key))
  if(!keys.length)return
  const sets=keys.map(key=>`${REQUEST_COLUMNS[key]}=?`).join(',')
  const values=keys.map(key=>{
    const value=patch[key]
    return value!==null&&typeof value==='object'?JSON.stringify(value):value
  })
  env.db.prepare(`UPDATE case_ai_requests SET ${sets},updated_at=? WHERE id=?`).run(...values,nowMs(),id)
}
function findRequestByClientId(env,caseId,kind,clientRequestId){
  if(!clientRequestId)return null
  return env.db.prepare('SELECT * FROM case_ai_requests WHERE case_id=? AND kind=? AND client_request_id=? ORDER BY created_at DESC LIMIT 1').get(caseId,kind,clientRequestId)||null
}
function createRequestRow(env,{caseId,kind,status='running',input={},base={},progress={},clientRequestId=''}){
  const id=randomUUID(),now=nowMs()
  env.db.prepare(`INSERT INTO case_ai_requests(id,case_id,kind,status,progress_json,base_json,input_json,client_request_id,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?)`).run(id,caseId,kind,status,JSON.stringify(progress),JSON.stringify(base),JSON.stringify(input),clientRequestId||'',now,now)
  return readRequestRow(env,caseId,id)
}

async function modelTurn(env,{title,displayText,prompt,schema,signal,onThread,onTurn}){
  const headers=env.access.state().headers
  const thread=await businessRequest('/v1/threads',{title,mode:'agent'},headers,signal)
  if(!thread?.id)throw Object.assign(new Error('模型会话未建立'),{code:'llm_network_error'})
  onThread?.(thread.id)
  signal?.throwIfAborted?.()
  const receipt=await businessRequest(`/v1/threads/${encodeURIComponent(thread.id)}/turns`,{
    prompt,displayText,mode:'agent',toolPolicy:'none',
    clientRequestId:`${title}:${randomUUID()}`,
    ...(schema?{responseSchema:schema,allowSchemaFallback:true}:{}),
  },headers,signal)
  const turnId=receipt?.turnId??receipt?.id
  if(!turnId)throw Object.assign(new Error('模型回合未建立'),{code:'llm_network_error'})
  onTurn?.(turnId)
  let turn
  for(let round=0;round<12000;round++){
    signal?.throwIfAborted?.()
    turn=await businessRequest(`/v1/threads/${encodeURIComponent(thread.id)}/turns/${encodeURIComponent(turnId)}`,undefined,headers,signal)
    if(TERMINAL_TURN.includes(turn?.status))break
    await sleep(20,undefined,{signal}).catch(()=>{throw abortedError()})
  }
  if(!turn||!TERMINAL_TURN.includes(turn.status))throw Object.assign(new Error('模型回合未完成'),{code:'llm_timeout'})
  return {threadId:thread.id,turnId,turn}
}
function modelTextOf(turn){
  if(turn?.status!=='completed'){
    const code=typeof turn?.error==='string'&&/quota|auth|rate|timeout/i.test(turn.error)?turn.error:(['cancelled','interrupted','aborted'].includes(turn?.status)?'cancelled':'llm_provider_unavailable')
    return {error:{code:String(code),message:typeof turn?.error==='object'?turn.error?.message:String(turn?.error||turn?.status||'')}}
  }
  const text=(turn.items||[]).filter(item=>item?.kind==='assistant_text').map(item=>item.text||'').join('')
    ||(typeof turn.text==='string'?turn.text:'')
    ||(turn.structuredOutput?.value!==undefined?JSON.stringify(turn.structuredOutput.value):'')
  return {text}
}
async function interruptTurn(env,threadId,turnId){
  if(!threadId||!turnId)return false
  try{
    await businessRequest(`/v1/threads/${encodeURIComponent(threadId)}/turns/${encodeURIComponent(turnId)}/interrupt`,
      {discard:false,reason:'user-stop'},env.access.state().headers,AbortSignal.timeout(5000))
    return true
  }catch{return false}
}

function workbenchFingerprint(env,caseId){
  const files=env.evidenceStore.listByCase(caseId).map(file=>({
    id:file.id,name:file.name,revision:file.sha256??null,updatedAt:file.updatedAt??null,
    textUpdatedAt:env.db.prepare('SELECT updated_at FROM evidence_text WHERE evidence_id=?').get(file.id)?.updated_at??0,
  })).sort((a,b)=>a.id.localeCompare(b.id))
  const records=env.db.prepare('SELECT id,fid,revision,updated_at,deleted_at FROM evidence_records WHERE case_id=? ORDER BY id').all(caseId)
  const batches=env.db.prepare('SELECT id,revision,status FROM evidence_batches WHERE case_id=? ORDER BY id').all(caseId)
  return {hash:sha256(JSON.stringify({files,records,batches})),files,records,batches}
}
function fingerprintDiff(before,after){
  const reasons=[]
  if(JSON.stringify(before.files)!==JSON.stringify(after.files))reasons.push('材料或识别正文发生变化')
  if(JSON.stringify(before.records)!==JSON.stringify(after.records))reasons.push('证据工作台记录发生变化')
  if(JSON.stringify(before.batches)!==JSON.stringify(after.batches))reasons.push('目录批次发生变化')
  return reasons
}

/* ── A0241：举证清单 Planner→预算→Generator（候选不判真伪、可取消、带进度）── */

function classifyMaterial(file,record,text){
  const name=String(file.name||'')
  if(record?.party==='opposing'||/(反证|对方证据|对方提供)/.test(name))return {role:'opposing',category:'counter'}
  if(/(受理|立案|传票|应诉|举证通知|缴费|裁定|决定书|送达回证|程序)/.test(name))return {role:'ours',category:'procedural'}
  if(!String(text||'').trim())return {role:record?.party==='opposing'?'opposing':'ours',category:'unknown'}
  return {role:record?.party==='opposing'?'opposing':'ours',category:'substantive'}
}
function priorityOf(material){
  if(material.category==='procedural'||material.category==='unknown')return 'p5'
  if(material.category==='counter')return 'p4'
  if(/(银行|转账|流水|付款|收据|发票|交付|物流|签收)/.test(material.name))return 'p2'
  if(/(聊天|微信|邮件|短信|通话|通知|催告|解除)/.test(material.name))return 'p3'
  return 'p1'
}
function destinationOf(category){
  if(category==='unknown')return {destination:'gap',gapReason:'unread'}
  if(category==='counter')return {destination:'cross_exam_candidate'}
  return {destination:'evidence_candidate'}
}
export function startEvidenceCatalogPlan(env,caseId,input={}){
  const master=masterOf(env,caseId)
  const fp=workbenchFingerprint(env,caseId)
  const wanted=Array.isArray(input.materialIds)&&input.materialIds.length?new Set(input.materialIds):null
  const files=env.evidenceStore.listByCase(caseId)
    .filter(file=>!wanted||wanted.has(file.id))
    .sort((a,b)=>(a.createdAt??0)-(b.createdAt??0)||a.id.localeCompare(b.id))
  const records=env.db.prepare('SELECT * FROM evidence_records WHERE case_id=? AND deleted_at IS NULL ORDER BY created_at,rowid').all(caseId)
  const byFid=new Map()
  for(const record of records){
    const detail=safeJson(record.detail,{})
    if(!byFid.has(record.fid)||detail.party==='opposing')byFid.set(record.fid,record)
  }
  const index=files.map(file=>{
    const record=byFid.get(file.id)
    const detail=record?safeJson(record.detail,{}):{}
    const text=displayTextOf(env,file)
    const info=classifyMaterial(file,detail,text)
    const priority=priorityOf({name:file.name,...info})
    const base={materialId:file.id,name:file.name,revision:file.sha256??null,hasText:Boolean(String(text||'').trim()),
      chars:String(text||'').length,role:info.role,category:info.category,priority,recordId:record?.id??null,
      ...destinationOf(info.category)}
    return base
  })
  const candidateIds=index.filter(row=>row.destination!=='gap').map(row=>row.materialId)
  const gaps=index.filter(row=>row.destination==='gap').map(row=>({materialId:row.materialId,name:row.name,reason:row.gapReason,priority:row.priority}))
  const counts={}
  for(const row of index)counts[row.priority]=(counts[row.priority]??0)+1
  const breakdown=index.filter(row=>row.destination!=='gap').map(row=>{
    const tokens=row.chars+160
    return {materialId:row.materialId,name:row.name,chars:row.chars,tokens}
  })
  const estimated=breakdown.reduce((sum,row)=>sum+row.tokens,800)
  const limit=Number.isSafeInteger(input.budgetLimit)&&input.budgetLimit>0?input.budgetLimit:DEFAULT_GENERATOR_BUDGET
  const ok=estimated<=limit
  const budget={limit,estimated,ok,overBy:ok?0:estimated-limit,
    ...(ok?{}:{exceeded:breakdown.slice().sort((a,b)=>b.tokens-a.tokens).slice(0,10)})}
  const caseTitle=master.title||master.case_no||caseId
  const taskBrief={
    caseId,caseTitle,cause:master.cause||'',ourRole:master.our_role||'',
    goal:'按优先级为本案待证事实整理可审阅的举证清单候选；只产出候选建议，不判定真伪，不写入已收证据目录。',
    materialCount:index.length,candidateCount:candidateIds.length,gapCount:gaps.length,
    priorities:PRIORITIES.map(item=>({...item,count:counts[item.id]??0,names:index.filter(row=>row.priority===item.id).map(row=>row.name)})),
  }
  const planId=randomUUID(),createdAt=nowMs()
  const plan={planId,caseId,revision:fp.hash,createdAt,priorities:taskBrief.priorities,
    taskBrief,index,coverage:{total:index.length,candidateCount:candidateIds.length,gaps,byPriority:counts},
    budget,phases:['plan','budget','generate','verify']}
  env.db.prepare('INSERT INTO case_ai_plans(id,case_id,kind,revision,plan_json,created_at) VALUES(?,?,?,?,?,?)')
    .run(planId,caseId,'evidence_catalog',fp.hash,JSON.stringify(plan),createdAt)
  return plan
}
function loadPlan(env,caseId,planId){
  const row=env.db.prepare('SELECT * FROM case_ai_plans WHERE id=? AND case_id=?').get(planId,caseId)
  if(!row)reject('plan_missing','未找到本次生成方案，请重新规划',404)
  return safeJson(row.plan_json,{})
}
function catalogSchema(ids){
  return {name:'evidence_catalog',strict:true,schema:{type:'object',additionalProperties:false,required:['items'],properties:{
    items:{type:'array',minItems:ids.length,maxItems:ids.length,items:{type:'object',additionalProperties:false,
      required:['materialId','name','content','proofObject','purpose'],properties:{
        materialId:{type:'string',enum:ids},name:{type:'string'},content:{type:'string'},
        proofObject:{type:'string'},purpose:{type:'string'},evidenceType:{type:'string'},
        strength:{type:'string',enum:['high','medium','low']},
      }}},
  }}}
}
function validateCatalogOutput(text,ids){
  const parsed=parseJsonText(text)
  if(parsed.error)return {error:{path:'$',message:parsed.error==='empty_output'?'模型未返回内容':'模型输出不是可解析 JSON'}}
  const data=parsed.value
  if(!data||typeof data!=='object'||Array.isArray(data))return {error:{path:'$',message:'模型输出不是 JSON 对象'}}
  if(!Array.isArray(data.items))return {error:{path:'items',message:'缺少 items 数组'}}
  if(data.items.length!==ids.length)return {error:{path:'items',message:`条目数 ${data.items.length} 与输入材料数 ${ids.length} 不一致`}}
  const seen=new Set(),items=[]
  for(const [i,raw] of data.items.entries()){
    if(!raw||typeof raw!=='object')return {error:{path:`items[${i}]`,message:'条目不是对象'}}
    const materialId=typeof raw.materialId==='string'?raw.materialId:''
    if(!ids.includes(materialId)||seen.has(materialId))return {error:{path:`items[${i}].materialId`,message:'材料编号不在输入集合或重复'}}
    seen.add(materialId)
    for(const key of ['name','content','proofObject','purpose']){
      if(typeof raw[key]!=='string'||!raw[key].trim())return {error:{path:`items[${i}].${key}`,message:`缺少 ${key}`}}
    }
    items.push({materialId,name:raw.name.trim().slice(0,200),content:raw.content.trim().slice(0,4000),
      proofObject:raw.proofObject.trim().slice(0,1000),purpose:raw.purpose.trim().slice(0,2000),
      evidenceType:typeof raw.evidenceType==='string'?raw.evidenceType.trim().slice(0,100):'',
      strength:['high','medium','low'].includes(raw.strength)?raw.strength:'medium',
      modelClaimedVerified:raw.verified===true||raw.verification==='verified',
      modelEvidenceId:typeof raw.evidenceId==='string'?raw.evidenceId:undefined})
  }
  if(seen.size!==new Set(ids).size)return {error:{path:'items',message:'存在未覆盖的输入材料编号'}}
  return {items}
}
function catalogPrompt(env,caseId,plan,repair){
  const candidates=plan.index.filter(row=>row.destination!=='gap')
  const parts=[]
  for(const row of candidates){
    const file=fileOf(env,caseId,row.materialId)
    const text=file?displayTextOf(env,file):''
    parts.push(`<material id="${row.materialId}" name="${row.name}" priority="${row.priority}">\n${text}\n</material>`)
  }
  return [
    '你是诉讼律师的证据整理助手。依据给定材料逐份给出可审阅的举证清单草稿候选。',
    '输出严格 JSON：{"items":[{"materialId","name","content","proofObject","purpose","evidenceType","strength"}]}。',
    '每个输入材料编号恰好出现一次，不得编造材料编号；内容只依据材料原文，不判真伪，不输出已核验标记。',
    `任务摘要：${JSON.stringify(plan.taskBrief.goal)} 优先级：${JSON.stringify(plan.priorities.map(p=>({id:p.id,label:p.label,names:p.names})))}`,
    repair?`上一次输出未通过校验：${repair}。请完整重做。`:'',
    parts.join('\n'),
  ].filter(Boolean).join('\n')
}

export function runEvidenceCatalogGenerator(env,caseId,input,actor,signal){
  masterOf(env,caseId)
  const plan=input.planId?loadPlan(env,caseId,input.planId):startEvidenceCatalogPlan(env,caseId,input)
  if(plan.caseId!==caseId)reject('plan_missing','生成方案不属于本案',404)
  const fpBefore=workbenchFingerprint(env,caseId)
  if(plan.revision&&plan.revision!==fpBefore.hash)reject('plan_stale','案件材料或目录已在规划后变化，请重新规划',409)
  const existing=findRequestByClientId(env,caseId,'evidence_catalog',input.clientRequestId)
  if(existing)return {request:requestView(existing),planId:plan.planId}
  const ids=plan.index.filter(row=>row.destination!=='gap').map(row=>row.materialId)
  if(!ids.length)reject('no_candidate_materials','所选材料没有可生成候选的对象（全部为未解析缺口）',422)
  if(!plan.budget.ok){
    const detail=(plan.budget.exceeded||[]).map(row=>`${row.name}:${row.tokens}`).join('、')
    reject('generator_budget_exceeded',`预算超限：预计 ${plan.budget.estimated} tokens，超出 ${plan.budget.overBy}；未截断任何材料。主要占用：${detail}`,422)
  }
  const base={fingerprint:fpBefore.hash,planId:plan.planId}
  const phases={plan:'done',budget:'done',generate:'running',verify:'pending'}
  const row=createRequestRow(env,{caseId,kind:'evidence_catalog',input:{planId:plan.planId,materialIds:ids},base,progress:{phases},clientRequestId:input.clientRequestId||''})
  const controller=new AbortController()
  const combined=signal?AbortSignal.any([signal,controller.signal]):controller.signal
  const promise=(async()=>{
    let threadId='',turnId=''
    try{
      const schema=catalogSchema(ids)
      let result=null,lastError=null
      for(let attempt=1;attempt<=2;attempt++){
        if(combined.aborted)throw abortedError()
        const {threadId:thread,turnId:turnKey,turn}=await modelTurn(env,{
          title:attempt===1?'案件分析 · 举证清单':'案件分析 · 举证清单结构重试',
          displayText:'生成举证清单候选',prompt:catalogPrompt(env,caseId,plan,lastError?`${lastError.path}：${lastError.message}`:''),
          schema,signal:combined,
          onThread:id=>{threadId=id;patchRequest(env,row.id,{threadId:id})},
          onTurn:id=>{turnId=id;patchRequest(env,row.id,{turnId:id})},
        })
        const text=modelTextOf(turn)
        if(text.error){
          if(text.error.code==='cancelled')throw abortedError()
          lastError={path:'$',message:text.error.message||text.error.code}
          if(attempt===1)continue
          throw Object.assign(new Error(text.error.message||'模型回合失败'),{code:text.error.code})
        }
        const checked=validateCatalogOutput(text.text,ids)
        if(checked.error){
          lastError=checked.error
          patchRequest(env,row.id,{progress:{phases:{...phases,generate:'running',attempt:attempt+1,lastError:checked.error}}})
          if(attempt===1)continue
          throw Object.assign(new Error(`模型输出校验失败：${checked.error.path} ${checked.error.message}`),{code:'schema_validation_failed',path:checked.error.path})
        }
        result=checked.items
        break
      }
      patchRequest(env,row.id,{progress:{phases:{...phases,generate:'done',verify:'running'}}})
      const fileById=new Map(env.evidenceStore.listByCase(caseId).map(file=>[file.id,file]))
      const candidates=result.map(item=>{
        const file=fileById.get(item.materialId)
        return {
          id:randomUUID(),materialId:item.materialId,name:item.name,content:item.content,
          proofObject:item.proofObject,purpose:item.purpose,evidenceType:item.evidenceType,
          strength:item.strength,sourceId:item.materialId,sourceRevision:file?.sha256??null,
          status:'candidate',reviewStatus:'pending',verified:false,
          modelClaimedVerified:item.modelClaimedVerified===true,
        }
      })
      const fpAfter=workbenchFingerprint(env,caseId)
      const stale=fpAfter.hash!==fpBefore.hash
      const staleReasons=stale?fingerprintDiff(fpBefore,fpAfter):[]
      const finalResult={candidates,excluded:plan.coverage.gaps,baseline:{fingerprint:fpBefore.hash},
        baselineStale:stale,staleReasons,keptAsCandidate:true,applied:false,
        phases:{plan:'done',budget:'done',generate:'done',verify:'done'}}
      patchRequest(env,row.id,{status:'completed',result:finalResult,progress:{phases:finalResult.phases}})
    }catch(error){
      const code=combined.aborted?'cancelled':(error.code==='cancelled'?'cancelled':classifyModelFailure(error))
      if(code==='cancelled')await interruptTurn(env,threadId,turnId)
      const phasesOut={plan:'done',budget:'done',generate:code==='cancelled'?'cancelled':'failed',verify:'skipped'}
      patchRequest(env,row.id,{status:code==='cancelled'?'cancelled':'failed',errorCode:code,
        errorMessage:error.message||String(error),progress:{phases:phasesOut},
        ...(code==='cancelled'?{cancelledAt:nowMs()}:{})})
    }finally{
      env.jobs.delete(row.id)
    }
  })()
  env.jobs.set(row.id,{controller,promise})
  promise.catch(()=>{})
  return {request:requestView(readRequestRow(env,caseId,row.id)),planId:plan.planId}
}

/* ── A0242：质证意见 Planner→Generator 与对话局部动作 ── */

function splitPurposes(purpose){
  const parts=String(purpose??'').split(/[；;\n]+/).map(part=>part.trim()).filter(Boolean)
  return parts.length?parts:['']
}
function saveCrossExamState(env,caseId,state,expectedRevision){
  const now=nowMs()
  const next={...state,revision:expectedRevision+1,updatedAt:now}
  const data=JSON.stringify(next)
  if(expectedRevision===0){
    const done=env.db.prepare('INSERT INTO case_cross_exam_state(case_id,data_json,revision,updated_at) VALUES(?,?,?,?) ON CONFLICT(case_id) DO NOTHING')
      .run(caseId,data,next.revision,now)
    if(!done.changes)reject('cross_exam_conflict','质证方案已被并发修改，请刷新',409)
  }else{
    const done=env.db.prepare('UPDATE case_cross_exam_state SET data_json=?,revision=?,updated_at=? WHERE case_id=? AND revision=?')
      .run(data,next.revision,now,caseId,expectedRevision)
    if(!done.changes)reject('cross_exam_conflict','质证方案已被并发修改，请刷新',409)
  }
  return next
}
function loadCrossExamState(env,caseId){
  const row=env.db.prepare('SELECT * FROM case_cross_exam_state WHERE case_id=?').get(caseId)
  if(row)return safeJson(row.data_json,{units:[],revision:0})
  const records=env.db.prepare('SELECT * FROM evidence_records WHERE case_id=? AND deleted_at IS NULL ORDER BY created_at,rowid').all(caseId)
  const units=[];let sort=0
  for(const record of records){
    const detail=safeJson(record.detail,{})
    if(detail.party!=='opposing')continue
    for(const [index,purpose] of splitPurposes(detail.purpose).entries()){
      units.push({
        unitId:`cx:${record.id}:${index}`,revision:1,sort:++sort,
        evidenceId:record.id,recordRevision:record.revision,fid:record.fid,name:record.name,
        purpose,page:Number.isSafeInteger(detail.pageStart)?detail.pageStart:1,
        pageEnd:Number.isSafeInteger(detail.pageEnd)?detail.pageEnd:(Number.isSafeInteger(detail.pageStart)?detail.pageStart:1),
        sourceRevision:detail.sourceRevision??null,sourceUnitIds:[],entries:[],opinion:null,
        references:[],verification:'unverified',
      })
    }
  }
  const state={caseId,revision:1,nextSort:sort+1,units,updatedAt:nowMs()}
  return saveCrossExamState(env,caseId,state,0)
}
function crossExamUnitSource(env,caseId,unit){
  if(Array.isArray(unit.entries)&&unit.entries.length){
    const changed=unit.entries.some(entry=>{
      const record=recordOf(env,caseId,entry.evidenceId)
      const file=fileOf(env,caseId,entry.fid)
      return !record||record.revision!==entry.recordRevision||!file||(entry.sourceRevision&&file.sha256!==entry.sourceRevision)
    })
    return {sourceChanged:changed,file:fileOf(env,caseId,unit.fid)||fileOf(env,caseId,unit.entries[0].fid),record:null}
  }
  const record=recordOf(env,caseId,unit.evidenceId)
  const file=fileOf(env,caseId,unit.fid)
  const changed=!record||record.revision!==unit.recordRevision||!file||(unit.sourceRevision&&file.sha256!==unit.sourceRevision)
  return {sourceChanged:changed,file,record}
}
function crossExamUnitView(env,caseId,unit,number){
  const {sourceChanged}=crossExamUnitSource(env,caseId,unit)
  return {number,unitId:unit.unitId,revision:unit.revision,sort:unit.sort,evidenceId:unit.evidenceId,
    fid:unit.fid,name:unit.name,purpose:unit.purpose,page:unit.page,sourceRevision:unit.sourceRevision,
    sourceUnitIds:unit.sourceUnitIds||[],opinion:unit.opinion??null,references:unit.references||[],
    verification:unit.verification||'unverified',sourceChanged:Boolean(sourceChanged)}
}
export function startCrossExamPlan(env,caseId,input={}){
  masterOf(env,caseId)
  const state=loadCrossExamState(env,caseId)
  const units=state.units.slice().sort((a,b)=>a.sort-b.sort).map((unit,index)=>crossExamUnitView(env,caseId,unit,index+1))
  return {caseId,revision:state.revision,units,
    counts:{total:units.length,missingSource:units.filter(unit=>unit.sourceChanged).length},
    rightsNotice:'质证意见为 AI 候选草稿，须律师采纳；不自动改写已定稿意见。'}
}
function crossExamSchema(){
  const dim={type:'object',additionalProperties:false,required:['opinion','reason'],properties:{opinion:{type:'string',enum:TRAIT_OPINIONS},reason:{type:'string'}}}
  return {name:'cross_exam_opinion',strict:true,schema:{type:'object',additionalProperties:false,
    required:['authenticity','legality','relevance'],properties:{
      authenticity:dim,legality:dim,relevance:dim,opinionText:{type:'string'},purposeSuggestion:{type:'string'},
      references:{type:'array',items:{type:'object',additionalProperties:false,required:['evidenceId','page','quote'],
        properties:{evidenceId:{type:'string'},page:{type:'number'},quote:{type:'string'}}}},
    }}}
}
function validateTraits(data){
  if(!data||typeof data!=='object'||Array.isArray(data))return {error:{path:'$',message:'模型输出不是 JSON 对象'}}
  const out={}
  for(const key of TRAIT_KEYS){
    const dim=data[key]
    if(!dim||typeof dim!=='object'||Array.isArray(dim))return {error:{path:key,message:`缺少${TRAIT_LABEL[key]}维度`}}
    if(!TRAIT_OPINIONS.includes(dim.opinion))return {error:{path:key+'.opinion',message:`${TRAIT_LABEL[key]}意见须为认可/不认可/部分认可`}}
    if(typeof dim.reason!=='string'||!dim.reason.trim())return {error:{path:key+'.reason',message:`缺少${TRAIT_LABEL[key]}理由`}}
    out[key]={opinion:dim.opinion,reason:dim.reason.trim().slice(0,3000)}
  }
  return {value:out}
}
function readSnapshot(env,caseId,fid,expectedSha){
  const file=fileOf(env,caseId,fid)
  if(!file)return {present:false,sha:null,pages:[]}
  const pages=sourcePages(env.evidenceStore,env.evPaths,file)
  return {present:true,sha:file.sha256??null,expectedSha:expectedSha??file.sha256??null,pages}
}
function verifyReferences(rawRefs,readMap,{strictQuote=false}={}){
  const verified=[],unverified=[],stripped=[]
  for(const raw of Array.isArray(rawRefs)?rawRefs:[]){
    if(!raw||typeof raw!=='object'){stripped.push({reason:'invalid_ref'});continue}
    const materialId=typeof raw.evidenceId==='string'?raw.evidenceId:typeof raw.materialId==='string'?raw.materialId:''
    const page=Number.isSafeInteger(Number(raw.page))?Number(raw.page):0
    const quote=typeof raw.quote==='string'?raw.quote:''
    const snap=readMap.get(materialId)
    if(!snap||!snap.present){stripped.push({materialId,page,reason:'wrong_material'});continue}
    if(snap.expectedSha&&snap.sha!==snap.expectedSha){stripped.push({materialId,page,reason:'source_revision_changed'});continue}
    const block=snap.pages.find(row=>row.page===page)
    if(!block||!String(block.text||'').trim()){stripped.push({materialId,page,reason:'unread_block'});continue}
    const ref={materialId,page,quote,sourceRevision:snap.sha,blockId:`${materialId}:${page}`}
    if(quote&&String(block.text).includes(quote))verified.push({...ref,verified:true,verification:'verified'})
    else if(strictQuote)stripped.push({...ref,reason:'quote_mismatch'})
    else unverified.push({...ref,verified:false,verification:'unverified'})
  }
  return {verified,unverified,stripped}
}

export function reviseCrossExamOpinion(env,caseId,input,actor,signal){return reviseCrossExam(env,caseId,input,actor,signal)}

function crossExamSourceText(env,caseId,units){
  const snapshots=[[],[]]
  const parts=[]
  for(const unit of units){
    snapshots[1].push(unit)
    const file=fileOf(env,caseId,unit.fid)
    if(!file){parts.push(`<unit id="${unit.unitId}" purpose="${unit.purpose}">（原件缺失）</unit>`);continue}
    const pages=sourcePages(env.evidenceStore,env.evPaths,file)
    const from=Math.max(1,unit.page||1),to=Math.max(from,unit.pageEnd||from)
    const read=pages.filter(row=>row.page>=from&&row.page<=to)
    const text=read.map(row=>`[第${row.page}页] ${row.text||''}`).join('\n')
    parts.push(`<unit id="${unit.unitId}" name="${unit.name}" purpose="${unit.purpose}" file="${unit.fid}" revision="${file.sha256||''}">\n${text}\n</unit>`)
  }
  return parts.join('\n')
}
function crossExamReadMap(env,caseId,units){
  const map=new Map()
  for(const unit of units){
    if(map.has(unit.fid)){map.set(unit.evidenceId,map.get(unit.fid));continue}
    let snap
    if(unit.sourceRevision){
      const file=fileOf(env,caseId,unit.fid)
      if(!file||file.sha256!==unit.sourceRevision)snap={present:true,sha:file?.sha256??null,expectedSha:unit.sourceRevision,pages:[]}
    }
    if(!snap)snap=readSnapshot(env,caseId,unit.fid,unit.sourceRevision??null)
    map.set(unit.fid,snap)
    map.set(unit.evidenceId,snap)
  }
  return map
}
function crossExamPrompt({units,instruction,mode,repair,sourceText}){
  const opinions=units.map(unit=>({unitId:unit.unitId,evidenceId:unit.evidenceId,fid:unit.fid,page:unit.page,
    purpose:unit.purpose,opinion:unit.opinion??null,verification:unit.verification}))
  return [
    `[[revise:${mode}]]`,
    '你是诉讼律师的质证意见草稿助手。依据材料原文与已有意见输出严格 JSON。',
    '输出 JSON 字段：authenticity/legality/relevance 各 {"opinion":"认可|不认可|部分认可","reason":"理由"}；可选 opinionText、purposeSuggestion、references:[{evidenceId,page,quote}]。',
    '引用必须能在给定原文页块逐字找到；未读到原文时 references 留空，不得编造。',
    `指令：${instruction||''}`,
    `已有意见：${JSON.stringify(opinions)}`,
    sourceText?`已读原文页块：\n${sourceText}`:'',
    repair?`上一次输出未通过校验：${repair}。请完整重做。`:'',
  ].filter(Boolean).join('\n')
}
async function callCrossExamModel(env,{caseId,units,mode,instruction,controller,row,repair}){
  const schema=crossExamSchema()
  const sourceText=crossExamSourceText(env,caseId,units)
  let threadId='',turnId=''
  try{
    const {threadId:thread,turnId:turnKey,turn}=await modelTurn(env,{
      title:`案件分析 · 质证意见 · ${mode}`,displayText:'生成质证意见候选',
      prompt:crossExamPrompt({units,instruction,mode,repair,sourceText}),schema,signal:controller.signal,
      onThread:id=>{threadId=id;patchRequest(env,row.id,{threadId:id})},
      onTurn:id=>{turnId=id;patchRequest(env,row.id,{turnId:id})},
    })
    const text=modelTextOf(turn)
    if(text.error){
      if(text.error.code==='cancelled')throw abortedError()
      return {error:{path:'$',message:text.error.message||text.error.code},code:text.error.code}
    }
    const parsed=parseJsonText(text.text)
    if(parsed.error)return {error:{path:'$',message:parsed.error==='empty_output'?'模型未返回内容':'模型输出不是可解析 JSON'},code:'schema_validation_failed'}
    const traits=validateTraits(parsed.value)
    if(traits.error)return {error:traits.error,code:'schema_validation_failed'}
    return {value:parsed.value,traits:traits.value,threadId,turnId}
  }catch(error){
    return {error:{path:'$',message:error.message||String(error)},code:classifyModelFailure(error),thrown:true}
  }
}
function validateRefsForUnits(env,caseId,units,rawRefs){
  const readMap=crossExamReadMap(env,caseId,units)
  return verifyReferences(rawRefs,readMap,{strictQuote:false})
}
function validateRefsForSingleUnit(env,caseId,unit,rawRefs){
  const readMap=new Map()
  const file=fileOf(env,caseId,unit.fid)
  let snap
  if(unit.sourceRevision&&(!file||file.sha256!==unit.sourceRevision))snap={present:true,sha:file?.sha256??null,expectedSha:unit.sourceRevision,pages:[]}
  else snap=readSnapshot(env,caseId,unit.fid,unit.sourceRevision??null)
  readMap.set(unit.fid,snap)
  readMap.set(unit.evidenceId,snap)
  for(const entry of unit.entries||[]){readMap.set(entry.fid,snap);readMap.set(entry.evidenceId,snap)}
  return verifyReferences(rawRefs,readMap,{strictQuote:false})
}

export function startCrossExamGeneration(env,caseId,input,actor,signal){
  masterOf(env,caseId)
  const state=loadCrossExamState(env,caseId)
  const unit=state.units.find(item=>item.unitId===input.unitId)
  if(!unit)reject('unit_missing','未找到质证单元，请刷新方案',404)
  if(input.expectedUnitRevision!=null&&unit.revision!==input.expectedUnitRevision)reject('unit_revision_conflict','质证单元已更新，请刷新',409)
  const existing=findRequestByClientId(env,caseId,'cross_exam_opinion',input.clientRequestId)
  if(existing)return {request:requestView(existing)}
  const {sourceChanged,file}=crossExamUnitSource(env,caseId,unit)
  const base={unitId:unit.unitId,unitRevision:unit.revision,sourceRevision:unit.sourceRevision,sourceChanged,revision:state.revision}
  const phases={plan:'done',generate:'running',verify:'pending'}
  const row=createRequestRow(env,{caseId,kind:'cross_exam_opinion',input:{unitId:unit.unitId,expectedUnitRevision:unit.revision,stance:input.stance||''},base,progress:{phases},clientRequestId:input.clientRequestId||''})
  const controller=new AbortController()
  const combined=signal?AbortSignal.any([signal,controller.signal]):controller.signal
  const promise=(async()=>{
    try{
      const unitSnapshot={...unit}
      let lastError=null,outcome=null
      for(let attempt=1;attempt<=2;attempt++){
        if(combined.aborted)throw abortedError()
        const result=await callCrossExamModel(env,{caseId,units:[unitSnapshot],mode:'generate',instruction:input.stance||'按三性生成质证意见候选',
          controller:{signal:combined},row,repair:lastError?`${lastError.path}：${lastError.message}`:''})
        if(result.error){
          if(result.code==='cancelled')throw abortedError()
          if(['schema_validation_failed','invalid_json'].includes(result.code)&&attempt===1){lastError=result.error;continue}
          throw Object.assign(new Error(`${result.code==='schema_validation_failed'?'模型输出校验失败：':''}${result.error.path} ${result.error.message}`),{code:result.code||'schema_validation_failed'})
        }
        outcome=result;break
      }
      patchRequest(env,row.id,{progress:{phases:{plan:'done',generate:'done',verify:'running'}}})
      const refs=validateRefsForSingleUnit(env,caseId,unitSnapshot,outcome.value.references)
      const verified=[...refs.verified,...refs.unverified]
      const currentState=loadCrossExamState(env,caseId)
      const current=currentState.units.find(item=>item.unitId===unit.unitId)
      let staleReason=null
      if(!current)staleReason='unit_deleted'
      else if(current.revision!==unit.revision)staleReason='unit_revised'
      else{
        const {sourceChanged:nowChanged}=crossExamUnitSource(env,caseId,current)
        if(sourceChanged||nowChanged||(file&&current.sourceRevision&&file.sha256!==current.sourceRevision))staleReason='source_changed'
      }
      const opinion={...outcome.traits,references:verified,opinionText:typeof outcome.value.opinionText==='string'?outcome.value.opinionText.trim():'',purposeSuggestion:typeof outcome.value.purposeSuggestion==='string'?outcome.value.purposeSuggestion.trim():''}
      const verification=refs.verified.length?'verified':'unverified'
      let applied=false
      if(!staleReason){
        const index=currentState.units.findIndex(item=>item.unitId===unit.unitId)
        const units=currentState.units.slice()
        units[index]={...current,opinion,references:verified,verification,revision:current.revision+1}
        try{saveCrossExamState(env,caseId,{...currentState,units},currentState.revision);applied=true}
        catch(error){if(error.code!=='cross_exam_conflict')throw error;staleReason='conflict'}
      }
      const result={unitId:unit.unitId,unitRevision:unit.revision,sourceRevision:unit.sourceRevision,sourceRead:!sourceChanged&&!staleReason,
        opinion,references:verified,stripped:refs.stripped,verification,status:'candidate',adopted:false,
        stale:Boolean(staleReason),staleReason:staleReason||null,keptAsCandidate:true,applied,
        phases:{plan:'done',generate:'done',verify:'done'}}
      patchRequest(env,row.id,{status:'completed',result,progress:{phases:result.phases}})
    }catch(error){
      const code=combined.aborted?'cancelled':(error.code==='cancelled'?'cancelled':classifyModelFailure(error))
      const phasesOut={plan:'done',generate:code==='cancelled'?'cancelled':'failed',verify:'skipped'}
      patchRequest(env,row.id,{status:code==='cancelled'?'cancelled':'failed',errorCode:code,
        errorMessage:error.message||String(error),progress:{phases:phasesOut},
        ...(code==='cancelled'?{cancelledAt:nowMs()}:{})})
    }finally{env.jobs.delete(row.id)}
  })()
  env.jobs.set(row.id,{controller,promise})
  promise.catch(()=>{})
  return {request:requestView(readRequestRow(env,caseId,row.id))}
}

function parseReviseIntent(input){
  const instruction=typeof input.instruction==='string'?input.instruction.trim():''
  let action=typeof input.action==='string'?input.action:''
  if(!action){
    if(/合并|merge/i.test(instruction))action='merge'
    else if(/重写|改写|rewrite/i.test(instruction))action='rewrite'
    else if(/删除|移除|删件|delete/i.test(instruction))action='delete'
    else if(/排序|顺序|reorder/i.test(instruction))action='reorder'
    else if(/补|补充|添加|三维|三性|关联性|真实性|合法性/.test(instruction))action='supplement'
  }
  const dimensions=[]
  if(/三性/.test(instruction)||input.dimensions?.includes?.('all'))dimensions.push(...TRAIT_KEYS)
  for(const [key,pattern] of [['authenticity',/真实性/],['legality',/合法性/],['relevance',/关联性/]]){
    if(pattern.test(instruction)&&!dimensions.includes(key))dimensions.push(key)
  }
  for(const key of Array.isArray(input.dimensions)?input.dimensions:[]){
    if(TRAIT_KEYS.includes(key)&&!dimensions.includes(key))dimensions.push(key)
  }
  const numbers=[]
  const merge=instruction.match(/合并\s*(\d+)\s*[\/／、,，和]\s*(\d+)/)
  if(merge)numbers.push(Number(merge[1]),Number(merge[2]))
  if(Array.isArray(input.numbers))for(const n of input.numbers)if(Number.isSafeInteger(n))numbers.push(n)
  return {action,instruction,dimensions:[...new Set(dimensions)],numbers:[...new Set(numbers)]}
}
function resolveTargets(state,numbers,unitIds){
  const ordered=state.units.slice().sort((a,b)=>a.sort-b.sort)
  const targets=[]
  if(Array.isArray(unitIds)&&unitIds.length){
    for(const id of unitIds){
      const unit=ordered.find(item=>item.unitId===id)
      if(!unit)reject('unit_missing','未找到质证单元，请刷新方案',404)
      targets.push(unit)
    }
  }
  for(const number of numbers){
    const unit=ordered[number-1]
    if(!unit)reject('unit_missing','所选序号不在当前质证方案内',404)
    if(!targets.some(item=>item.unitId===unit.unitId))targets.push(unit)
  }
  return targets
}
function checkTargetRevisions(targets,input){
  const expected=input.unitRevisions&&typeof input.unitRevisions==='object'?input.unitRevisions:{}
  for(const unit of targets){
    const want=expected[unit.unitId]??(targets.length===1?input.unitRevision:undefined)
    if(want!=null&&unit.revision!==want)reject('unit_revision_conflict','质证单元已更新，请刷新后重试',409)
  }
}
async function reviseCrossExam(env,caseId,input,actor,signal){
  masterOf(env,caseId)
  const state=loadCrossExamState(env,caseId)
  const intent=parseReviseIntent(input)
  const unitIds=Array.isArray(input.unitIds)?input.unitIds:Array.isArray(input.ids)?input.ids:input.unitId?[input.unitId]:[]
  const targets=resolveTargets(state,intent.numbers,unitIds)
  if(intent.action==='reorder'){
    checkTargetRevisions(targets,input)
    const ordered=state.units.slice().sort((a,b)=>a.sort-b.sort)
    const requested=Array.isArray(input.order)?input.order:(Array.isArray(input.unitIds)?input.unitIds:[])
    if(!requested.length||requested.length!==ordered.length||new Set(requested).size!==ordered.length||ordered.some(unit=>!requested.includes(unit.unitId)))
      reject('reorder_invalid','请提交当前全部质证单元的稳定 ID 顺序',422)
    const preview={action:'reorder',targetIds:requested,basedOn:ordered.map(unit=>({unitId:unit.unitId,revision:unit.revision})),instruction:intent.instruction}
    if(input.confirm!==true)return {preview,applied:false,stateRevision:state.revision}
    const units=requested.map((id,index)=>({...ordered.find(unit=>unit.unitId===id),sort:index+1}))
    const next=saveCrossExamState(env,caseId,{...state,units},state.revision)
    return {preview,applied:true,stateRevision:next.revision,units:next.units.slice().sort((a,b)=>a.sort-b.sort).map((unit,index)=>crossExamUnitView(env,caseId,unit,index+1))}
  }
  if(!['merge','rewrite','supplement','delete'].includes(intent.action))reject('revise_action_invalid','不支持的质证修订动作',422)
  if(!intent.action.includes('reorder')&&intent.action!=='delete'&&intent.action!=='reorder'&&!targets.length)reject('unit_missing','未找到要修订的质证单元',404)
  if(intent.action==='merge'&&targets.length<2)reject('merge_needs_two','合并至少需要两个质证单元',422)
  if(['rewrite','supplement','delete'].includes(intent.action)&&targets.length!==1)reject('single_unit_required','该动作一次只可针对一个质证单元',422)
  checkTargetRevisions(targets,input)
  const preview={action:intent.action,targetIds:targets.map(unit=>unit.unitId),dimensions:intent.dimensions,
    instruction:intent.instruction,basedOn:targets.map(unit=>({unitId:unit.unitId,revision:unit.revision})),
    switch:intent.action}
  if(input.confirm!==true)return {preview,applied:false,stateRevision:state.revision}
  if(intent.action==='delete'){
    const ids=new Set(targets.map(unit=>unit.unitId))
    const units=state.units.filter(unit=>!ids.has(unit.unitId)).sort((a,b)=>a.sort-b.sort).map((unit,index)=>({...unit,sort:index+1}))
    const next=saveCrossExamState(env,caseId,{...state,units,nextSort:units.length+1},state.revision)
    return {preview,applied:true,stateRevision:next.revision,removedId:targets[0].unitId}
  }
  // 模型支路：先取校验结果，再在同一事务内按 revision CAS 应用；失败/陈旧不改状态。
  const controller=new AbortController()
  const combined=signal?AbortSignal.any([signal,controller.signal]):controller.signal
  const row=createRequestRow(env,{caseId,kind:'cross_exam_revise',input:{...input,action:intent.action},base:{stateRevision:state.revision,
    targetIds:targets.map(unit=>unit.unitId),revisions:targets.map(unit=>unit.revision)},progress:{phases:{plan:'done',generate:'running',verify:'pending'}}})
  const mode=intent.action==='supplement'?'supplement':intent.action==='merge'?'merge':'rewrite'
  let outcome=null,lastError=null
  for(let attempt=1;attempt<=2;attempt++){
    if(combined.aborted)throw abortedError()
    const result=await callCrossExamModel(env,{caseId,units:targets.map(unit=>unit.unitId===targets[0].unitId?unit:{...unit}),
      mode,instruction:intent.instruction,controller:{signal:combined},row,repair:lastError?`${lastError.path}：${lastError.message}`:''})
    if(result.error){
      if(result.code==='cancelled'){patchRequest(env,row.id,{status:'cancelled',errorCode:'cancelled',errorMessage:'已取消',cancelledAt:nowMs(),progress:{phases:{plan:'done',generate:'cancelled',verify:'skipped'}}});throw abortedError()}
      if(['schema_validation_failed','invalid_json'].includes(result.code)&&attempt===1){lastError=result.error;continue}
      patchRequest(env,row.id,{status:'failed',errorCode:result.code||'schema_validation_failed',
        errorMessage:`${result.error.path} ${result.error.message}`,progress:{phases:{plan:'done',generate:'failed',verify:'skipped'}}})
      reject(result.code||'schema_validation_failed',`模型输出校验失败：${result.error.path} ${result.error.message}`,422)
    }
    outcome=result;break
  }
  const fresh=loadCrossExamState(env,caseId)
  if(fresh.revision!==state.revision)reject('cross_exam_conflict','质证方案已在生成期间被修改，请重新预览后再确认',409)
  for(const unit of targets){
    const live=fresh.units.find(item=>item.unitId===unit.unitId)
    if(!live||live.revision!==unit.revision)reject('unit_revision_conflict','质证单元已更新，请重新预览',409)
  }
  const opinions=validateTraits(outcome.value)
  if(opinions.error)reject('schema_validation_failed',`模型输出校验失败：${opinions.error.path} ${opinions.error.message}`,422)
  const traitOut=outcome.traits
  let nextUnits,response
  if(intent.action==='merge'){
    const sorted=targets.slice().sort((a,b)=>a.sort-b.sort)
    const readRefs=validateRefsForUnits(env,caseId,sorted,outcome.value.references)
    const references=[...readRefs.verified,...readRefs.unverified]
    const merged={
      unitId:`cxm:${randomUUID()}`,revision:1,sort:sorted[0].sort,
      evidenceId:sorted[0].evidenceId,recordRevision:null,fid:sorted[0].fid,
      name:sorted.map(unit=>unit.name).join('；'),purpose:sorted.map(unit=>unit.purpose).filter(Boolean).join('；'),
      page:sorted[0].page,pageEnd:sorted[0].pageEnd,sourceRevision:sorted[0].sourceRevision,
      sourceUnitIds:sorted.map(unit=>unit.unitId),
      entries:sorted.map(unit=>({unitId:unit.unitId,evidenceId:unit.evidenceId,recordRevision:unit.recordRevision,fid:unit.fid,
        name:unit.name,purpose:unit.purpose,page:unit.page,sourceRevision:unit.sourceRevision})),
      opinion:{...traitOut,opinionText:typeof outcome.value.opinionText==='string'?outcome.value.opinionText.trim():'',
        purposeSuggestion:typeof outcome.value.purposeSuggestion==='string'?outcome.value.purposeSuggestion.trim():'',references},
      references,verification:'pending',mergedFrom:sorted.map(unit=>unit.unitId),mergeRequestId:row.id,strippedRefs:readRefs.stripped,
    }
    const ids=new Set(sorted.map(unit=>unit.unitId))
    nextUnits=[...fresh.units.filter(unit=>!ids.has(unit.unitId)),merged].sort((a,b)=>a.sort-b.sort).map((unit,index)=>({...unit,sort:index+1}))
    response={unitId:merged.unitId,unitRevision:merged.revision,opinion:merged.opinion,references,stripped:readRefs.stripped,verification:'pending',
      keptAsCandidate:false,applied:true,action:'merge'}
  }else if(intent.action==='rewrite'){
    const unit=fresh.units.find(item=>item.unitId===targets[0].unitId)
    const readRefs=validateRefsForSingleUnit(env,caseId,unit,outcome.value.references)
    const references=[...readRefs.verified,...readRefs.unverified]
    const opinion={...traitOut,opinionText:typeof outcome.value.opinionText==='string'?outcome.value.opinionText.trim():'',
      purposeSuggestion:typeof outcome.value.purposeSuggestion==='string'?outcome.value.purposeSuggestion.trim():'',references}
    const updated={...unit,opinion,references,verification:'pending',revision:unit.revision+1,lastAction:'rewrite',lastRequestId:row.id}
    nextUnits=fresh.units.map(item=>item.unitId===unit.unitId?updated:item)
    response={unitId:unit.unitId,unitRevision:updated.revision,opinion,references,stripped:readRefs.stripped,verification:'pending',
      keptAsCandidate:false,applied:true,action:'rewrite'}
  }else{
    const unit=fresh.units.find(item=>item.unitId===targets[0].unitId)
    const dimensions=intent.dimensions.length?intent.dimensions:TRAIT_KEYS.filter(key=>!unit.opinion||!unit.opinion[key])
    if(!dimensions.length)reject('no_dimension_to_supplement','所选单元三性维度已齐全，请指明要补充的维度',422)
    const readRefs=validateRefsForSingleUnit(env,caseId,unit,outcome.value.references)
    const oldRefs=Array.isArray(unit.opinion?.references)?unit.opinion.references:Array.isArray(unit.references)?unit.references:[]
    const seen=new Set(oldRefs.map(ref=>`${ref.materialId}|${ref.page}|${ref.quote}`))
    const newRefs=[]
    for(const ref of readRefs.verified){const key=`${ref.materialId}|${ref.page}|${ref.quote}`;if(!seen.has(key)){seen.add(key);newRefs.push(ref)}}
    const references=[...oldRefs,...newRefs]
    const opinion={...(unit.opinion||{})}
    for(const key of dimensions)opinion[key]=traitOut[key]
    if(typeof outcome.value.opinionText==='string'&&outcome.value.opinionText.trim())opinion.opinionText=outcome.value.opinionText.trim()
    opinion.references=references
    const updated={...unit,opinion,references,revision:unit.revision+1,lastAction:'supplement',lastRequestId:row.id}
    nextUnits=fresh.units.map(item=>item.unitId===unit.unitId?updated:item)
    response={unitId:unit.unitId,unitRevision:updated.revision,opinion,references,
      stripped:[...readRefs.stripped,...readRefs.unverified.map(ref=>({...ref,reason:'quote_mismatch',usable:false}))],
      appendedRefs:newRefs.length,verification:unit.verification,keptAsCandidate:false,applied:true,action:'supplement',dimensions}
  }
  const next=saveCrossExamState(env,caseId,{...fresh,units:nextUnits},fresh.revision)
  patchRequest(env,row.id,{status:'completed',result:{...response,preview,stateRevision:next.revision},
    progress:{phases:{plan:'done',generate:'done',verify:'done'}}})
  return {preview,applied:true,stateRevision:next.revision,...response}
}

/* ── A0243：深度取证（deep 回读页块；first-pass 只摘要）── */

function deepSchema(){
  return {name:'deep_research',strict:true,schema:{type:'object',additionalProperties:false,required:['items'],properties:{
    summary:{type:'string'},
    items:{type:'array',minItems:1,items:{type:'object',additionalProperties:false,required:['kind','text'],properties:{
      kind:{type:'string',enum:ITEM_KINDS},text:{type:'string'},
      references:{type:'array',items:{type:'object',additionalProperties:false,required:['materialId','page','quote'],
        properties:{materialId:{type:'string'},page:{type:'number'},quote:{type:'string'}}}},
    }}},
  }}}
}
function validateDeepOutput(text){
  const parsed=parseJsonText(text)
  if(parsed.error)return {error:{path:'$',message:parsed.error==='empty_output'?'模型未返回内容':'模型输出不是可解析 JSON'}}
  const data=parsed.value
  if(!data||typeof data!=='object'||Array.isArray(data))return {error:{path:'$',message:'模型输出不是 JSON 对象'}}
  if(!Array.isArray(data.items)||!data.items.length)return {error:{path:'items',message:'缺少非空 items 数组'}}
  const items=[]
  for(const [i,raw] of data.items.entries()){
    if(!raw||typeof raw!=='object')return {error:{path:`items[${i}]`,message:'条目不是对象'}}
    if(!ITEM_KINDS.includes(raw.kind))return {error:{path:`items[${i}].kind`,message:'事实类别须为 source_fact/statement/court_finding/counsel_judgment'}}
    if(typeof raw.text!=='string'||!raw.text.trim())return {error:{path:`items[${i}].text`,message:'缺少分析正文'}}
    items.push({kind:raw.kind,kindLabel:ITEM_KIND_LABEL[raw.kind],text:raw.text.trim().slice(0,4000),
      rawReferences:Array.isArray(raw.references)?raw.references:[]})
  }
  return {value:{summary:typeof data.summary==='string'?data.summary.trim():'',items}}
}
function deepPrompt({mode,blocks,summaries,materials,instruction,repair}){
  const lines=[
    '你是诉讼律师的取证分析助手，只依据给定原文输出严格 JSON。',
    '输出：{"summary":"...","items":[{"kind":"source_fact|statement|court_finding|counsel_judgment","text":"...","references":[{"materialId":"...","page":1,"quote":"逐字原文"}]}]}。',
    '来源事实与当事人陈述、法院认定、律师判断必须分 kind，不得混并；引用必须逐字来自给出的页块，未读到的页不得引用。',
    instruction?`补充要求：${instruction}`:'',
    repair?`上一次输出未通过校验：${repair}。请完整重做。`:'',
  ]
  if(mode==='deep'){
    lines.push('以下为已回读的页块（未列出的页未读取）：')
    for(const block of blocks)lines.push(`<block materialId="${block.materialId}" page="${block.page}" revision="${block.revision}">\n${block.text}\n</block>`)
  }else{
    lines.push('以下为材料摘要（first-pass 快速摘要路径，未回读原文页块）：')
    for(const row of summaries)lines.push(`<summary materialId="${row.materialId}" name="${row.name}">\n${row.summary}\n</summary>`)
  }
  return lines.filter(Boolean).join('\n')
}

export async function runDeepResearch(env,caseId,input,actor,signal){
  masterOf(env,caseId)
  const depth=input.depth
  if(!['deep','first-pass'].includes(depth))reject('invalid_depth','请选择 deep 或 first-pass 取证深度',422)
  const allFiles=env.evidenceStore.listByCase(caseId)
  const wanted=Array.isArray(input.materialIds)&&input.materialIds.length?input.materialIds:allFiles.map(file=>file.id)
  const row=createRequestRow(env,{caseId,kind:'deep_research',input:{depth,materialIds:wanted,instruction:input.instruction||''},
    base:{revision:workbenchFingerprint(env,caseId).hash},progress:{phases:{plan:'done',generate:'running',verify:'pending'}}})
  const controller=new AbortController()
  const combined=signal?AbortSignal.any([signal,controller.signal]):controller.signal
  const resume=(()=>{
    if(!input.resumeFrom)return null
    const prior=readRequestRow(env,caseId,input.resumeFrom)
    if(prior.kind!=='deep_research'||prior.status!=='completed')reject('resume_unavailable','续跑来源不存在或尚未完成',404)
    const priorResult=safeJson(prior.result_json,{})
    if(priorResult.mode!=='deep')reject('resume_unavailable','仅 deep 取证任务可续跑',409)
    const map=new Map()
    for(const item of priorResult.coverage?.materials||[]){
      if(item&&item.materialId)map.set(item.materialId,{
        sourceRevision:item.sourceRevision??item.revision??null,
        readPageNumbers:Array.isArray(item.readPageNumbers)?item.readPageNumbers:[],
      })
    }
    return {id:input.resumeFrom,map,result:priorResult}
  })()
  const promise=(async()=>{
    let threadId='',turnId=''
    try{
      const coverageMaterials=[],readMap=new Map(),blocks=[],summaries=[]
      let totalBlocks=0,totalSkipped=0
      for(const id of wanted){
        const raw=env.evidenceStore.get(id)
        const file=raw&&raw.caseId===caseId?raw:null
        if(!file){
          coverageMaterials.push({materialId:id,name:raw?.name??'',status:'unindexed',reason:raw?'cross_case':'not_found',
            readPages:0,totalPages:0,omittedPages:[],readPageNumbers:[],skippedPages:[],newPages:0,sourceRevision:null})
          continue
        }
        if(depth==='deep'){
          const pages=sourcePages(env.evidenceStore,env.evPaths,file)
          const prior=resume?.map.get(file.id)
          const priorMatches=Boolean(prior&&prior.sourceRevision===file.sha256&&prior.readPageNumbers.length)
          const priorSet=new Set(priorMatches?prior.readPageNumbers:[])
          const read=[],omitted=[],skipped=[]
          for(const page of pages){
            totalBlocks++
            if(priorSet.has(page.page)){skipped.push(page.page);totalSkipped++;continue}
            if(String(page.text||'').trim())read.push({page:page.page,text:page.text,revision:page.revision})
            else omitted.push(page.page)
          }
          const limit=Number.isSafeInteger(input.maxPagesPerMaterial)&&input.maxPagesPerMaterial>0?input.maxPagesPerMaterial:null
          const usable=limit?read.filter(item=>item.page<=limit):read
          const extraOmitted=limit?read.filter(item=>item.page>limit).map(item=>item.page):[]
          const allOmitted=[...new Set([...omitted,...extraOmitted])].sort((a,b)=>a-b)
          const readPageNumbers=[...skipped,...usable.map(item=>item.page)].sort((a,b)=>a-b)
          const remainingCount=pages.length-readPageNumbers.length-allOmitted.length
          const status=!readPageNumbers.length?'unparsed':(allOmitted.length||remainingCount>0)?'partial':'read'
          coverageMaterials.push({materialId:file.id,name:file.name,status,readPages:readPageNumbers.length,newPages:usable.length,
            skippedPages:skipped,totalPages:pages.length,omittedPages:allOmitted,readPageNumbers,
            revision:file.sha256??null,sourceRevision:file.sha256??null,
            ...(!readPageNumbers.length?{reason:pages.length?'empty_text':'no_pages'}:{})})
          readMap.set(file.id,{present:true,sha:file.sha256??null,expectedSha:file.sha256??null,pages:usable})
          for(const item of usable)blocks.push({materialId:file.id,page:item.page,text:item.text,revision:item.revision,sourceRevision:file.sha256??null})
        }else{
          const text=String(env.evidenceStore.getText(file.id)??'').trim()
          const summary=text?text.slice(0,400):''
          summaries.push({materialId:file.id,name:file.name,summary:summary||'（无可用摘要，材料未解析）'})
          coverageMaterials.push({materialId:file.id,name:file.name,status:text?'summary':'unparsed',readPages:0,totalPages:0,omittedPages:[],
            readPageNumbers:[],skippedPages:[],newPages:0,sourceRevision:file.sha256??null,...(text?{}:{reason:'empty_text'})})
          readMap.set(file.id,{present:true,sha:file.sha256??null,expectedSha:file.sha256??null,pages:[]})
        }
      }
      const presentCount=coverageMaterials.filter(item=>item.status!=='unindexed').length
      if(!presentCount)reject('deep_no_materials','所选材料均不属于本案或不存在，未调用模型',422)
      if(depth==='deep'&&!blocks.length){
        if(totalSkipped>0&&coverageMaterials.every(item=>item.status==='read')){
          const result={...resume.result,resumedFrom:resume.id,alreadyComplete:true,
            coverage:{...resume.result.coverage,materials:coverageMaterials,blocksRead:0,skippedPages:totalSkipped},
            phases:{plan:'done',generate:'done',verify:'done'}}
          patchRequest(env,row.id,{status:'completed',result,progress:{phases:result.phases}})
          return {request:requestView(readRequestRow(env,caseId,row.id)),result}
        }
        const message='选定材料没有可回读的有效页块（未解析/空文本），deep 失败，不生成“已核”结果'
        patchRequest(env,row.id,{status:'failed',errorCode:'deep_no_valid_blocks',errorMessage:message,
          progress:{phases:{plan:'done',generate:'failed',verify:'skipped'}}})
        reject('deep_no_valid_blocks',message,422)
      }
      const schema=deepSchema()
      let lastError=null,outcome=null
      for(let attempt=1;attempt<=2;attempt++){
        if(combined.aborted)throw abortedError()
        const {threadId:thread,turnId:turnKey,turn}=await modelTurn(env,{
          title:depth==='deep'?'案件分析 · 深度取证':'案件分析 · 快速摘要',
          displayText:depth==='deep'?'回读原文页块取证':'摘要路径快速分析',
          prompt:deepPrompt({mode:depth,blocks,summaries,instruction:input.instruction||'',repair:lastError?`${lastError.path}：${lastError.message}`:''}),
          schema,signal:combined,
          onThread:id=>{threadId=id;patchRequest(env,row.id,{threadId:id})},
          onTurn:id=>{turnId=id;patchRequest(env,row.id,{turnId:id})},
        })
        const text=modelTextOf(turn)
        if(text.error){
          if(text.error.code==='cancelled')throw abortedError()
          lastError={path:'$',message:text.error.message||text.error.code}
          if(attempt===1)continue
          throw Object.assign(new Error(text.error.message||'模型回合失败'),{code:text.error.code})
        }
        const checked=validateDeepOutput(text.text)
        if(checked.error){
          lastError=checked.error
          if(attempt===1)continue
          throw Object.assign(new Error(`模型输出校验失败：${checked.error.path} ${checked.error.message}`),{code:'schema_validation_failed'})
        }
        outcome=checked.value;break
      }
      patchRequest(env,row.id,{progress:{phases:{plan:'done',generate:'done',verify:'running'}}})
      // 复核：源 revision 在生成期间变化 → 对应引用剥离；未读块/跨案/错文件引用一并剥离。
      const currentSha=new Map()
      for(const id of wanted){
        const raw=env.evidenceStore.get(id)
        currentSha.set(id,raw&&raw.caseId===caseId?raw.sha256??null:undefined)
      }
      const strippedAll=[]
      let validRefCount=0
      const items=outcome.items.map(item=>{
        const refs=[],stripped=[]
        if(depth==='deep'){
          for(const raw of item.rawReferences){
            const materialId=typeof raw?.materialId==='string'?raw.materialId:typeof raw?.evidenceId==='string'?raw.evidenceId:''
            const page=Number.isSafeInteger(Number(raw?.page))?Number(raw.page):0
            const quote=typeof raw?.quote==='string'?raw.quote:''
            const snap=readMap.get(materialId)
            if(!snap||!snap.present){stripped.push({materialId,page,quote,reason:'wrong_material'});continue}
            if(!currentSha.has(materialId)||currentSha.get(materialId)!==snap.sha){stripped.push({materialId,page,quote,reason:'source_revision_changed'});continue}
            const block=snap.pages.find(row=>row.page===page)
            if(!block||!String(block.text||'').trim()){stripped.push({materialId,page,quote,reason:'unread_block'});continue}
            if(!quote||!String(block.text).includes(quote)){stripped.push({materialId,page,quote,reason:'quote_mismatch'});continue}
            refs.push({materialId,page,quote,sourceRevision:snap.sha,blockId:`${materialId}:${page}`,verified:true,verification:'verified'})
          }
        }else{
          for(const raw of item.rawReferences)stripped.push({materialId:raw?.materialId??raw?.evidenceId??'',page:raw?.page??null,quote:raw?.quote??'',reason:'first_pass_summary_unverified'})
        }
        validRefCount+=refs.length
        strippedAll.push(...stripped)
        return {kind:item.kind,kindLabel:item.kindLabel,text:item.text,references:refs,stripped,unanchored:refs.length===0}
      })
      const coverage={depth,source:depth==='deep'?'material_blocks':'summary',blocksRead:blocks.length,totalBlocks,skippedPages:totalSkipped,resumedFrom:resume?.id??null,
        materials:coverageMaterials,validReferences:validRefCount,stripped:strippedAll,
        complete:depth==='deep'&&(blocks.length+totalSkipped)===totalBlocks&&
          coverageMaterials.every(item=>item.status==='read'&&!item.omittedPages.length)}
      const result={mode:depth,depth,source:depth==='deep'?'material_blocks':'summary',
        summary:outcome.summary,items,coverage,verified:depth==='deep'&&validRefCount>0,
        firstPass:depth==='first-pass',phases:{plan:'done',generate:'done',verify:'done'}}
      patchRequest(env,row.id,{status:'completed',result,progress:{phases:result.phases}})
      return {request:requestView(readRequestRow(env,caseId,row.id)),result}
    }catch(error){
      if(error.code==='deep_no_valid_blocks'||error.code==='deep_no_materials')throw error
      const code=combined.aborted?'cancelled':(error.code==='cancelled'?'cancelled':classifyModelFailure(error))
      if(code==='cancelled')await interruptTurn(env,threadId,turnId)
      patchRequest(env,row.id,{status:code==='cancelled'?'cancelled':'failed',errorCode:code,
        errorMessage:error.message||String(error),progress:{phases:{plan:'done',generate:code==='cancelled'?'cancelled':'failed',verify:'skipped'}},
        ...(code==='cancelled'?{cancelledAt:nowMs()}:{})})
      if(code==='cancelled')reject('cancelled',error.message||'深度取证已取消',409)
      if(code==='schema_validation_failed')reject(code,error.message||'模型输出校验失败',422)
      reject(code,error.message||'深度取证未完成',502)
    }
  })()
  env.jobs.set(row.id,{controller,promise})
  promise.catch(()=>{})
  return promise
}

/* ── A0249：AI 证明目的与三性判断（候选；采纳只改 purpose）── */

function purposeSchema(){
  const dim={type:'object',additionalProperties:false,required:['opinion','reason'],properties:{opinion:{type:'string',enum:TRAIT_OPINIONS},reason:{type:'string'}}}
  return {name:'purpose_attributes',strict:true,schema:{type:'object',additionalProperties:false,
    required:['summary','purposeSuggestions','authenticity','legality','relevance'],properties:{
      summary:{type:'string'},purposeSuggestions:{type:'array',minItems:1,items:{type:'string'}},
      authenticity:dim,legality:dim,relevance:dim,
    }}}
}
function validatePurposeOutput(text,record){
  const parsed=parseJsonText(text)
  if(parsed.error)return {error:{path:'$',code:'schema_validation_failed',message:parsed.error==='empty_output'?'模型未返回内容':'模型输出不是可解析 JSON'}}
  const data=parsed.value
  if(!data||typeof data!=='object'||Array.isArray(data))return {error:{path:'$',code:'schema_validation_failed',message:'模型输出不是 JSON 对象'}}
  for(const key of ['fid','evidenceId']){
    if(typeof data[key]==='string'&&data[key]&&data[key]!==(key==='fid'?record.fid:record.id))
      return {error:{path:key,code:'fabricated_fid',message:`模型捏造 ${key}：${data[key]}（应为 ${key==='fid'?record.fid:record.id}）`}}
  }
  if(typeof data.summary!=='string'||!data.summary.trim())
    return {error:{path:'summary',code:'schema_validation_failed',message:'缺少摘要 summary'}}
  const suggestions=Array.isArray(data.purposeSuggestions)?data.purposeSuggestions.filter(item=>typeof item==='string'&&item.trim()).map(item=>item.trim().slice(0,500)):[]
  if(!suggestions.length)return {error:{path:'purposeSuggestions',code:'schema_validation_failed',message:'缺少证明目的建议 purposeSuggestions'}}
  const traits=validateTraits(data)
  if(traits.error)return {error:{path:traits.error.path,code:'schema_validation_failed',message:traits.error.message}}
  return {value:{summary:data.summary.trim().slice(0,4000),purposeSuggestions:suggestions.slice(0,8),...traits.value}}
}
function purposePrompt(env,caseId,{record,file,summary,claim,stance}){
  const master=masterOf(env,caseId)
  return [
    '按element-templates证据 AI 辅助方法为单份证据生成证明目的建议与三性审查意见（均为候选，不代替律师判断）。',
    '输出严格 JSON：{"summary":"证据摘要","purposeSuggestions":["..."],"authenticity":{"opinion":"认可|不认可|部分认可","reason":"..."},"legality":{...},"relevance":{...}}。',
    '不得输出已核验/已采纳标记；不得编造 FID；缺任一维度都视为失败。',
    `案由：${master.cause||'未知'}；我方主张：${claim||'未知'}；审查立场：${stance||'未知'}`,
    `证据 FID：${record.fid}；证据名称：${record.name}；证据类型：${record.detail?.evidenceType||'未知'}；页码：${record.detail?.pageStart??1}-${record.detail?.pageEnd??record.detail?.pageStart??1}`,
    `内容摘要：${summary||'（无原文，仅登记信息）'}`,
    file?`来源版本：${file.sha256||''}`:'来源版本：未知',
  ].join('\n')
}
export async function suggestPurposeAndAttributes(env,caseId,input,actor,signal){
  masterOf(env,caseId)
  if(input.action==='list'){
    const key=input.evidenceId
    const rows=env.db.prepare(`SELECT * FROM case_purpose_opinions WHERE case_id=? AND (evidence_id=? OR fid=?) ORDER BY created_at DESC,rowid DESC`).all(caseId,key,key)
    return {opinions:rows.map(row=>({id:row.id,requestId:row.request_id,evidenceId:row.evidence_id,fid:row.fid,author:row.author,
      sourceRevision:row.source_revision,recordRevision:row.record_revision,adopted:Boolean(row.adopted),
      createdAt:row.created_at,adoptedAt:row.adopted_at??null,result:safeJson(row.payload_json,{})}))}
  }
  const rawId=typeof input.evidenceId==='string'?input.evidenceId:''
  if(!rawId.trim())reject('evidence_record_missing','请指定证据记录编号',422)
  let record=recordOf(env,caseId,rawId)
  if(!record){
    const row=env.db.prepare('SELECT * FROM evidence_records WHERE case_id=? AND fid=? AND deleted_at IS NULL ORDER BY created_at DESC,rowid DESC LIMIT 1').get(caseId,rawId)
    if(row)record={...row,detail:safeJson(row.detail,{})}
  }
  if(!record)reject('evidence_record_missing','未找到本案证据记录',404)
  const existing=findRequestByClientId(env,caseId,'purpose_suggestion',input.clientRequestId)
  if(existing)return {request:requestView(existing),duplicate:true}
  const file=fileOf(env,caseId,record.fid)
  const fullText=file?displayTextOf(env,file):''
  const rawSummary=(record.detail?.content||record.detail?.quote||fullText||'').trim()
  const summary=rawSummary.slice(0,1500)
  const sourceRevision=record.detail?.sourceRevision??file?.sha256??null
  const sourceRevisionChanged=Boolean(file&&record.detail?.sourceRevision&&file.sha256!==record.detail.sourceRevision)
  const row=createRequestRow(env,{caseId,kind:'purpose_suggestion',input:{evidenceId:record.id,pageStart:record.detail?.pageStart??1,pageEnd:record.detail?.pageEnd??record.detail?.pageStart??1},
    base:{fid:record.fid,recordRevision:record.revision,sourceRevision},progress:{phases:{plan:'done',generate:'running',verify:'pending'}},
    clientRequestId:input.clientRequestId||''})
  const controller=new AbortController()
  const combined=signal?AbortSignal.any([signal,controller.signal]):controller.signal
  const promise=(async()=>{
    let threadId='',turnId=''
    try{
      const schema=purposeSchema()
      let lastError=null,value=null
      for(let attempt=1;attempt<=2;attempt++){
        if(combined.aborted)throw abortedError()
        const {threadId:thread,turnId:turnKey,turn}=await modelTurn(env,{
          title:attempt===1?'案件分析 · 证明目的与三性':'案件分析 · 证明目的结构重试',
          displayText:'建议证明目的与三性审查',prompt:purposePrompt(env,caseId,{record,file,summary:summary+(rawSummary.length>summary.length?'…（已截断）':''),claim:input.claim||'',stance:input.stance||''}),
          schema,signal:combined,
          onThread:id=>{threadId=id;patchRequest(env,row.id,{threadId:id})},
          onTurn:id=>{turnId=id;patchRequest(env,row.id,{turnId:id})},
        })
        const text=modelTextOf(turn)
        if(text.error){
          if(text.error.code==='cancelled')throw abortedError()
          throw Object.assign(new Error(text.error.message||'模型回合失败'),{code:text.error.code})
        }
        const checked=validatePurposeOutput(text.text,record)
        if(checked.error){
          lastError=checked.error
          if(checked.error.code==='fabricated_fid')break
          if(attempt===1)continue
          break
        }
        value=checked.value;break
      }
      if(!value){
        const errorMsg=`${lastError.path}：${lastError.message}`
        const code=lastError.code||'schema_validation_failed'
        patchRequest(env,row.id,{status:'failed',errorCode:code,errorMessage:errorMsg,
          result:{missing:lastError.path},progress:{phases:{plan:'done',generate:'failed',verify:'skipped'}}})
        reject(code,errorMsg,422)
      }
      const author=actor?.principalId||'local'
      const result={evidenceId:record.id,fid:record.fid,sourceRevision,sourceRevisionChanged,
        summary:value.summary,purposeSuggestions:value.purposeSuggestions,
        authenticity:value.authenticity,legality:value.legality,relevance:value.relevance,
        candidate:true,adopted:false,author,recordRevision:record.revision,
        truncated:{summaryChars:summary.length,omittedChars:Math.max(0,rawSummary.length-summary.length)},
        phases:{plan:'done',generate:'done',verify:'done'}}
      const opinionId=randomUUID()
      env.db.prepare(`INSERT INTO case_purpose_opinions(id,case_id,evidence_id,fid,request_id,author,source_revision,payload_json,created_at)
        VALUES(?,?,?,?,?,?,?,?,?)`).run(opinionId,caseId,record.id,record.fid,row.id,author,sourceRevision??'',JSON.stringify(result),nowMs())
      result.opinionId=opinionId
      patchRequest(env,row.id,{status:'completed',result,progress:{phases:result.phases}})
      return {request:requestView(readRequestRow(env,caseId,row.id)),opinionId,result}
    }catch(error){
      if(error.code==='fabricated_fid'||error.code==='schema_validation_failed')throw error
      const code=combined.aborted?'cancelled':(error.code==='cancelled'?'cancelled':classifyModelFailure(error))
      if(code==='cancelled')await interruptTurn(env,threadId,turnId)
      patchRequest(env,row.id,{status:code==='cancelled'?'cancelled':'failed',errorCode:code,
        errorMessage:error.message||String(error),progress:{phases:{plan:'done',generate:code==='cancelled'?'cancelled':'failed',verify:'skipped'}},
        ...(code==='cancelled'?{cancelledAt:nowMs()}:{})})
      if(code==='cancelled')reject('cancelled',error.message||'已取消',409)
      if(code==='schema_validation_failed')reject(code,error.message||'模型输出校验失败',422)
      reject(code,error.message||'证明目的建议未完成',502)
    }
  })()
  env.jobs.set(row.id,{controller,promise})
  promise.catch(()=>{})
  return promise
}
export function adoptPurposeSuggestion(env,caseId,input,actor){
  masterOf(env,caseId)
  const request=readRequestRow(env,caseId,input.requestId)
  if(request.kind!=='purpose_suggestion'||request.status!=='completed')reject('opinion_unavailable','该建议尚不可采纳',409)
  const opinion=env.db.prepare('SELECT * FROM case_purpose_opinions WHERE case_id=? AND request_id=?').get(caseId,request.id)
  if(!opinion)reject('opinion_unavailable','未找到该条建议记录',404)
  const payload=safeJson(opinion.payload_json,{})
  const suggestions=payload.purposeSuggestions||[]
  const index=Number.isInteger(input.suggestionIndex)?input.suggestionIndex:0
  if(index<0||index>=suggestions.length)reject('purpose_index_invalid','所选举证目的建议不存在',422)
  const purpose=String(suggestions[index]).trim()
  if(!purpose)reject('purpose_index_invalid','所选举证目的建议为空',422)
  const result=tx(env.db,()=>{
    const row=env.db.prepare('SELECT * FROM evidence_records WHERE id=? AND case_id=? AND deleted_at IS NULL').get(opinion.evidence_id,caseId)
    if(!row)reject('evidence_record_missing','未找到本案证据记录',404)
    if(input.expectedRevision!=null&&row.revision!==input.expectedRevision)reject('evidence_revision_conflict','证据记录已更新，请刷新',409)
    const detail=safeJson(row.detail,{})
    const prior={...detail,caseId:row.case_id,sourceId:detail.sourceId??row.fid}
    env.db.prepare('INSERT OR IGNORE INTO evidence_record_versions(id,revision,snapshot) VALUES(?,?,?)')
      .run(row.id,row.revision,JSON.stringify({...prior,id:row.id,fid:row.fid,name:row.name,revision:row.revision}))
    const next={...detail,purpose}
    const updated=env.db.prepare('UPDATE evidence_records SET detail=?,revision=revision+1,updated_at=? WHERE id=? AND case_id=? AND revision=?')
      .run(JSON.stringify(next),nowMs(),row.id,caseId,row.revision)
    if(!updated.changes)reject('evidence_revision_conflict','证据记录已更新，请刷新',409)
    const recordRevision=row.revision+1
    env.db.prepare('INSERT OR IGNORE INTO evidence_record_versions(id,revision,snapshot) VALUES(?,?,?)')
      .run(row.id,recordRevision,JSON.stringify({...prior,id:row.id,fid:row.fid,name:row.name,revision:recordRevision,detail:next}))
    env.db.prepare('UPDATE case_purpose_opinions SET adopted=1,record_revision=?,adopted_at=? WHERE id=?').run(recordRevision,nowMs(),opinion.id)
    return {evidenceId:row.id,recordRevision,adoptedPurpose:purpose,record:{id:row.id,fid:row.fid,revision:recordRevision,detail:next},
      unchanged:{ocr:true,content:detail.content??'',quote:detail.quote??'',sourceId:detail.sourceId??row.fid}}
  })
  return {...result,requestId:request.id,opinionId:opinion.id,author:opinion.author}
}

/* ── A0593/A0594：案件大脑简报读取、新鲜度与自动更新每案开关 ── */

function briefingSettings(env,caseId){
  const row=env.db.prepare('SELECT * FROM case_briefing_settings WHERE case_id=?').get(caseId)
  return {autoBriefEnabled:row?Boolean(row.auto_brief_enabled):true,updatedAt:row?.updated_at??null}
}
export function setBriefingAuto(env,caseId,enabled){
  masterOf(env,caseId)
  if(typeof enabled!=='boolean')reject('invalid_setting','自动简报开关须为布尔值',422)
  env.db.prepare(`INSERT INTO case_briefing_settings(case_id,auto_brief_enabled,updated_at) VALUES(?,?,?)
    ON CONFLICT(case_id) DO UPDATE SET auto_brief_enabled=excluded.auto_brief_enabled,updated_at=excluded.updated_at`)
    .run(caseId,enabled?1:0,nowMs())
  if(!enabled){
    const timer=env.briefingTimers.get(caseId)
    if(timer){clearTimeout(timer);env.briefingTimers.delete(caseId)}
  }
  setBriefingStatus(env,caseId,enabled?'idle':'disabled',{detail:{autoBriefEnabled:enabled}})
  return {caseId,autoBriefEnabled:enabled}
}
function setBriefingStatus(env,caseId,status,{code='',detail={}}={}){
  const now=nowMs()
  env.db.prepare(`INSERT INTO case_briefing_status(case_id,status,error_code,detail_json,updated_at) VALUES(?,?,?,?,?)
    ON CONFLICT(case_id) DO UPDATE SET status=excluded.status,error_code=excluded.error_code,detail_json=excluded.detail_json,updated_at=excluded.updated_at`)
    .run(caseId,status,code,JSON.stringify(detail),now)
  try{env.evidenceStore.appendAudit('case.briefing.status',caseId,{status,code,...detail})}catch{/* 审计失败不覆盖主状态 */}
  return {status,errorCode:code,detail,updatedAt:now}
}
function briefingStatus(env,caseId){
  const row=env.db.prepare('SELECT * FROM case_briefing_status WHERE case_id=?').get(caseId)
  if(!row)return {status:'idle',errorCode:'',detail:{},updatedAt:null}
  return {status:row.status,errorCode:row.error_code||'',detail:safeJson(row.detail_json,{}),updatedAt:row.updated_at}
}
function briefingSnapshot(env,caseId){
  const materials=env.evidenceStore.listByCase(caseId).map(file=>({id:file.id,name:file.name,revision:file.sha256??null,updatedAt:file.updatedAt??null}))
    .sort((a,b)=>a.id.localeCompare(b.id))
  const records=env.db.prepare('SELECT * FROM evidence_records WHERE case_id=? AND deleted_at IS NULL ORDER BY created_at,rowid').all(caseId)
    .map(row=>{const detail=safeJson(row.detail,{});return {id:row.id,fid:row.fid,revision:row.revision,approvalStatus:detail.approvalStatus||'pending',updatedAt:row.updated_at}})
  const outputs={}
  for(const row of env.db.prepare('SELECT kind,MAX(version) AS version,COUNT(*) AS versions FROM case_analysis_outputs WHERE case_id=? GROUP BY kind').all(caseId))
    outputs[row.kind]={version:row.version,versions:row.versions}
  return {materials,records,outputs,takenAt:nowMs()}
}
export function computeCaseMemoryFreshness(env,caseId,row){
  if(!row)return {state:'empty',fresh:false,added:[],revised:[],removed:[],corrected:[],newRecords:[],outputsChanged:[],uncovered:[],pendingReview:[],unknownSources:[]}
  const snapshot=safeJson(row.snapshot_json,{})
  const content=safeJson(row.content_json,{})
  if(row.schema_version!==1||content.schemaVersion!==1){
    return {state:'schema_error',fresh:false,schemaError:{expected:1,got:row.schema_version??content.schemaVersion},
      added:[],revised:[],removed:[],corrected:[],newRecords:[],outputsChanged:[],uncovered:[],pendingReview:[],unknownSources:[]}
  }
  const current=briefingSnapshot(env,caseId)
  const snapMaterials=new Map((snapshot.materials||[]).map(item=>[item.id,item]))
  const curMaterials=new Map(current.materials.map(item=>[item.id,item]))
  const added=current.materials.filter(item=>!snapMaterials.has(item.id)).map(item=>({id:item.id,name:item.name,revision:item.revision}))
  const revised=current.materials.filter(item=>snapMaterials.has(item.id)&&snapMaterials.get(item.id).revision!==item.revision)
    .map(item=>({id:item.id,name:item.name,from:snapMaterials.get(item.id).revision,to:item.revision}))
  const removed=(snapshot.materials||[]).filter(item=>!curMaterials.has(item.id)).map(item=>({id:item.id,name:item.name,from:item.revision}))
  const snapRecords=new Map((snapshot.records||[]).map(item=>[item.id,item]))
  const curRecords=new Map(current.records.map(item=>[item.id,item]))
  const corrected=current.records.filter(item=>snapRecords.has(item.id)&&snapRecords.get(item.id).revision!==item.revision)
    .map(item=>({id:item.id,fid:item.fid,from:snapRecords.get(item.id).revision,to:item.revision}))
  const newRecords=current.records.filter(item=>!snapRecords.has(item.id)).map(item=>({id:item.id,fid:item.fid,revision:item.revision}))
  const outputsChanged=[]
  for(const [kind,info] of Object.entries(current.outputs)){
    const prior=snapshot.outputs?.[kind]
    if(!prior||prior.version!==info.version)outputsChanged.push({kind,from:prior?.version??0,to:info.version})
  }
  for(const kind of Object.keys(snapshot.outputs||{}))if(!current.outputs[kind])outputsChanged.push({kind,from:snapshot.outputs[kind].version,to:0})
  const knownIds=new Set([...curMaterials.keys(),...snapMaterials.keys()])
  const unknownSources=(Array.isArray(content.sources)?content.sources:[])
    .filter(source=>source&&typeof source.materialId==='string'&&!knownIds.has(source.materialId))
    .map(source=>({materialId:source.materialId,reason:'unknown_file'}))
  const pendingReview=current.records.filter(item=>item.approvalStatus==='pending').map(item=>({id:item.id,fid:item.fid}))
  const stale=added.length+revised.length+removed.length+corrected.length+newRecords.length+outputsChanged.length+unknownSources.length>0
  const sources=(snapshot.materials||[]).map(item=>{
    const live=curMaterials.get(item.id)
    return {materialId:item.id,name:item.name,revision:item.revision,available:Boolean(live),
      status:!live?'removed':live.revision!==item.revision?'revised':'current'}
  })
  return {state:'ok',fresh:!stale,added,revised,removed,corrected,newRecords,outputsChanged,
    uncovered:added,pendingReview,unknownSources,sources,snapshotAt:row.created_at}
}
export function readBriefing(env,caseId){
  masterOf(env,caseId)
  const row=env.db.prepare('SELECT * FROM case_briefings WHERE case_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1').get(caseId)
  const settings=briefingSettings(env,caseId)
  const status=briefingStatus(env,caseId)
  const latestRequest=env.db.prepare("SELECT * FROM case_ai_requests WHERE case_id=? AND kind='briefing' ORDER BY created_at DESC,rowid DESC LIMIT 1").get(caseId)
  if(!row)return {caseId,briefing:null,freshness:{state:'empty',fresh:false},autoBriefEnabled:settings.autoBriefEnabled,status,request:latestRequest?requestView(latestRequest):null}
  const content=safeJson(row.content_json,{})
  if(row.schema_version!==1||content.schemaVersion!==1){
    return {caseId,error:'briefing_schema_unsupported',
      briefing:{id:row.id,schemaVersion:row.schema_version,unsupported:true,createdAt:row.created_at},
      freshness:computeCaseMemoryFreshness(env,caseId,row),autoBriefEnabled:settings.autoBriefEnabled,status,
      request:latestRequest?requestView(latestRequest):null}
  }
  return {caseId,briefing:{id:row.id,schemaVersion:content.schemaVersion,content,snapshot:safeJson(row.snapshot_json,{}),
    createdAt:row.created_at,createdBy:row.created_by},freshness:computeCaseMemoryFreshness(env,caseId,row),
    autoBriefEnabled:settings.autoBriefEnabled,status,request:latestRequest?requestView(latestRequest):null}
}
function briefingSchema(){
  return {name:'case_briefing',strict:true,schema:{type:'object',additionalProperties:false,
    required:['schemaVersion','summary','sections'],properties:{schemaVersion:{type:'number',enum:[1]},
      summary:{type:'string'},sections:{type:'array',items:{type:'object',additionalProperties:false,
        required:['title','points'],properties:{title:{type:'string'},points:{type:'array',items:{type:'string'}}}}}}}}
}
function validateBriefingOutput(text){
  const parsed=parseJsonText(text)
  if(parsed.error)return {error:{path:'$',message:parsed.error==='empty_output'?'模型未返回内容':'模型输出不是可解析 JSON'}}
  const data=parsed.value
  if(!data||typeof data!=='object'||Array.isArray(data))return {error:{path:'$',message:'模型输出不是 JSON 对象'}}
  if(data.schemaVersion!==1)return {error:{path:'schemaVersion',message:'schemaVersion 须为 1'}}
  if(typeof data.summary!=='string'||!data.summary.trim())return {error:{path:'summary',message:'缺少摘要'}}
  if(!Array.isArray(data.sections)||!data.sections.length)return {error:{path:'sections',message:'缺少 sections'}}
  const sections=[]
  for(const [i,section] of data.sections.entries()){
    if(!section||typeof section.title!=='string'||!section.title.trim())return {error:{path:`sections[${i}].title`,message:'缺少小节标题'}}
    if(!Array.isArray(section.points)||!section.points.length||section.points.some(point=>typeof point!=='string'||!point.trim()))
      return {error:{path:`sections[${i}].points`,message:'小节要点须为非空字符串数组'}}
    sections.push({title:section.title.trim(),points:section.points.map(point=>point.trim())})
  }
  return {value:{schemaVersion:1,summary:data.summary.trim(),sections}}
}
function briefingPrompt(env,caseId,snapshot){
  const master=masterOf(env,caseId)
  const materials=env.evidenceStore.listByCase(caseId).map(file=>{
    const text=String(env.evidenceStore.getText(file.id)??'').slice(0,300)
    return `<material id="${file.id}" name="${file.name}" revision="${file.sha256??''}">${text}</material>`
  })
  const records=env.db.prepare('SELECT * FROM evidence_records WHERE case_id=? AND deleted_at IS NULL ORDER BY created_at,rowid').all(caseId).map(row=>{
    const detail=safeJson(row.detail,{})
    return `- [${row.party?detail.party:'ours'}] ${row.name}：${String(detail.content??'').slice(0,200)} / 目的：${String(detail.purpose??'').slice(0,120)}`
  })
  const outputs=Object.entries(snapshot.outputs).map(([kind,info])=>`${kind}:v${info.version}`)
  return [
    '你是诉讼律师的案件大脑助手。根据本案材料、证据与已有分析产物，生成供律师审阅的内部草稿简报。',
    '只输出严格 JSON：{"schemaVersion":1,"summary":"...","sections":[{"title":"...","points":["..."]}]}。不得把草稿当判决或法律结论。',
    `案件：${master.title||caseId}；案由：${master.cause||''}；我方角色：${master.our_role||''}`,
    `已有分析产物：${outputs.join('、')||'无'}`,
    '材料摘要：',...materials,
    '证据与要点：',...records,
  ].join('\n')
}

function startBriefingJob(env,caseId,{trigger='manual',actor=null,freshSkip=false}={}){
  masterOf(env,caseId)
  const existing=env.briefingFlights.get(caseId)
  if(existing){existing.queued=true;return {started:false,coalesced:true,requestId:existing.requestId,status:'running'}}
  const settings=briefingSettings(env,caseId)
  if(trigger==='auto'){
    if(!settings.autoBriefEnabled){setBriefingStatus(env,caseId,'disabled',{detail:{trigger}});return {started:false,reason:'auto_disabled'}}
    if(freshSkip){
      const row=env.db.prepare('SELECT * FROM case_briefings WHERE case_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1').get(caseId)
      if(row){
        const freshness=computeCaseMemoryFreshness(env,caseId,row)
        if(freshness.fresh){setBriefingStatus(env,caseId,'skipped_fresh',{detail:{trigger,briefingId:row.id}});return {started:false,reason:'fresh'}}
      }
    }
  }
  const snapshotBefore=briefingSnapshot(env,caseId)
  const row=createRequestRow(env,{caseId,kind:'briefing',input:{trigger},base:{revision:workbenchFingerprint(env,caseId).hash},
    progress:{phases:{plan:'done',generate:'running',verify:'pending'}}})
  const controller=new AbortController()
  const flight={requestId:row.id,controller,queued:false,promise:null}
  const isAuto=trigger==='auto'
  setBriefingStatus(env,caseId,'running',{detail:{requestId:row.id,trigger}})
  const promise=(async()=>{
    let threadId='',turnId=''
    try{
      const schema=briefingSchema()
      let lastError=null,outcome=null
      for(let attempt=1;attempt<=2;attempt++){
        if(controller.signal.aborted)throw abortedError()
        const {threadId:thread,turnId:turnKey,turn}=await modelTurn(env,{
          title:attempt===1?'案件大脑 · 内部草稿简报':'案件大脑 · 简报结构重试',
          displayText:'生成案件内部草稿简报',prompt:briefingPrompt(env,caseId,snapshotBefore)+(lastError?`\n上一次输出未通过校验：${lastError.path}：${lastError.message}。请完整重做。`:''),
          schema,signal:controller.signal,
          onThread:id=>{threadId=id;patchRequest(env,row.id,{threadId:id})},
          onTurn:id=>{turnId=id;patchRequest(env,row.id,{turnId:id})},
        })
        const text=modelTextOf(turn)
        if(text.error){
          if(text.error.code==='cancelled')throw abortedError()
          if(!isAuto&&text.error.code==='llm_quota_exhausted')throw Object.assign(new Error(text.error.message||'额度不足'),{code:'llm_quota_exhausted'})
          throw Object.assign(new Error(text.error.message||'模型回合失败'),{code:text.error.code})
        }
        const checked=validateBriefingOutput(text.text)
        if(checked.error){lastError=checked.error;if(attempt===1)continue;throw Object.assign(new Error(`${checked.error.path}：${checked.error.message}`),{code:'schema_validation_failed'})}
        outcome=checked.value;break
      }
      const snapshotAfter=briefingSnapshot(env,caseId)
      const briefingId=randomUUID()
      tx(env.db,()=>{
        env.db.prepare('INSERT INTO case_briefings(id,case_id,schema_version,content_json,snapshot_json,created_at,created_by) VALUES(?,?,?,?,?,?,?)')
          .run(briefingId,caseId,1,JSON.stringify(outcome),JSON.stringify(snapshotAfter),nowMs(),actor?.principalId||'local')
      })
      patchRequest(env,row.id,{status:'completed',result:{briefingId,schemaVersion:1,trigger},progress:{phases:{plan:'done',generate:'done',verify:'done'}}})
      setBriefingStatus(env,caseId,'completed',{detail:{briefingId,trigger}})
      if(!isAuto&&!briefingSettings(env,caseId).autoBriefEnabled)setBriefingStatus(env,caseId,'completed',{detail:{briefingId,trigger,autoBriefEnabled:false}})
      return {status:'completed',briefingId,requestId:row.id}
    }catch(error){
      const aborted=controller.signal.aborted
      const code=aborted?'cancelled':(error.code==='cancelled'?'cancelled':(['llm_quota_exhausted','llm_authentication_failed','llm_rate_limited','llm_timeout','llm_network_error','schema_validation_failed','llm_request_rejected','llm_provider_unavailable'].includes(error.code)?error.code:classifyModelFailure(error)))
      if(code==='cancelled')await interruptTurn(env,threadId,turnId)
      patchRequest(env,row.id,{status:code==='cancelled'?'cancelled':'failed',errorCode:code,
        errorMessage:error.message||String(error),progress:{phases:{plan:'done',generate:code==='cancelled'?'cancelled':'failed',verify:'skipped'}},
        ...(code==='cancelled'?{cancelledAt:nowMs()}:{})})
      const detail={requestId:row.id,trigger,message:error.message||''}
      if(code==='llm_quota_exhausted'){
        // 仅明确余额不足暂停自动作业；鉴权 403/网络/锁/取消不改开关偏好。
        env.db.prepare(`INSERT INTO case_briefing_settings(case_id,auto_brief_enabled,updated_at) VALUES(?,0,?)
          ON CONFLICT(case_id) DO UPDATE SET auto_brief_enabled=0,updated_at=excluded.updated_at`).run(caseId,nowMs())
        detail.pausedByQuota=true
      }
      setBriefingStatus(env,caseId,code==='cancelled'?'cancelled':'failed',{code,detail})
      return {status:code==='cancelled'?'cancelled':'failed',errorCode:code,requestId:row.id}
    }finally{
      if(env.briefingFlights.get(caseId)===flight)env.briefingFlights.delete(caseId)
      if(flight.queued&&!controller.signal.aborted&&briefingSettings(env,caseId).autoBriefEnabled){
        flight.queued=false
        setTimeout(()=>{try{startBriefingJob(env,caseId,{trigger:'auto',freshSkip:true})}catch{/* 后续触发由状态记录 */}},0)
      }
    }
  })()
  flight.promise=promise
  env.briefingFlights.set(caseId,flight)
  promise.catch(()=>{})
  return {started:true,requestId:row.id,status:'running',promise}
}
export function scheduleAutoBriefAfterParse(env,caseId){
  masterOf(env,caseId)
  const settings=briefingSettings(env,caseId)
  if(!settings.autoBriefEnabled){setBriefingStatus(env,caseId,'disabled',{detail:{trigger:'auto'}});return {scheduled:false,reason:'auto_disabled'}}
  const prior=env.briefingTimers.get(caseId)
  if(prior)clearTimeout(prior)
  const timer=setTimeout(()=>{
    env.briefingTimers.delete(caseId)
    try{startBriefingJob(env,caseId,{trigger:'auto',freshSkip:true})}catch{/* 参数/权限错误由调用方路径记录 */}
  },120)
  if(typeof timer.unref==='function')timer.unref()
  env.briefingTimers.set(caseId,timer)
  return {scheduled:true,debounceMs:120}
}
export async function cancelBriefing(env,caseId){
  masterOf(env,caseId)
  const timer=env.briefingTimers.get(caseId)
  if(timer){clearTimeout(timer);env.briefingTimers.delete(caseId)}
  const flight=env.briefingFlights.get(caseId)
  if(!flight){setBriefingStatus(env,caseId,'cancelled',{detail:{cancelledIdle:true}});return {cancelled:false,requestId:null}}
  flight.controller.abort()
  try{await flight.promise}catch{/* 已由任务内部收尾 */}
  const row=env.db.prepare('SELECT * FROM case_ai_requests WHERE id=?').get(flight.requestId)
  return {cancelled:true,requestId:flight.requestId,request:row?requestView(row):null,status:briefingStatus(env,caseId).status}
}

/* ── A0954：五类案件分析产出（版本化 + 白名单锚核对）── */

function caseBlockWhitelist(env,caseId){
  const map=new Map()
  for(const file of env.evidenceStore.listByCase(caseId)){
    if(!file.sha256)continue
    const pages=sourcePages(env.evidenceStore,env.evPaths,file)
    for(const page of pages){
      map.set(`${file.id}:${page.page}`,{materialId:file.id,page:page.page,text:String(page.text??''),revision:page.revision,sourceRevision:file.sha256})
    }
  }
  return map
}
function validateOutputPayload(kind,payload){
  const shape=OUTPUT_SHAPES[kind]
  if(!payload||typeof payload!=='object'||Array.isArray(payload))return {error:'payload 须为对象',path:'$'}
  const list=payload[shape.key]
  if(!Array.isArray(list)||!list.length)return {error:`缺少非空 ${shape.key} 数组`,path:shape.key}
  for(const [i,item] of list.entries()){
    if(!item||typeof item!=='object'||Array.isArray(item))return {error:'条目须为对象',path:`${shape.key}[${i}]`}
    for(const field of shape.need){
      if(typeof item[field]!=='string'||!item[field].trim())return {error:`缺少 ${field}`,path:`${shape.key}[${i}].${field}`}
    }
    if(item.kind!==undefined&&!ITEM_KINDS.includes(item.kind))return {error:'未知事实类别 kind',path:`${shape.key}[${i}].kind`}
  }
  return {list}
}
const outputView=row=>({id:row.id,caseId:row.case_id,kind:row.kind,version:row.version,
  payload:safeJson(row.payload_json,{}),materialIds:safeJson(row.material_ids_json,[]),
  coverage:safeJson(row.coverage_json,{}),createdAt:row.created_at,createdBy:row.created_by})
export function saveAnalysisOutput(env,caseId,input,actor){
  masterOf(env,caseId)
  const kind=input.kind
  if(!OUTPUT_KINDS.includes(kind))reject('invalid_output_kind','未知分析产出类型，仅支持 '+OUTPUT_KINDS.join('/'),422)
  const checked=validateOutputPayload(kind,input.payload)
  if(checked.error)reject('invalid_output_shape',`分析产出结构无效：${checked.path} ${checked.error}`,422)
  const files=new Map(env.evidenceStore.listByCase(caseId).map(file=>[file.id,file]))
  const materialIds=Array.isArray(input.materialIds)&&input.materialIds.length?[...new Set(input.materialIds)]:[...files.keys()]
  const materials=[]
  for(const id of materialIds){
    const file=files.get(id)
    if(!file)reject('invalid_material','所选材料不属于本案',422)
    materials.push({id:file.id,revision:file.sha256??null,name:file.name})
  }
  const whitelist=caseBlockWhitelist(env,caseId)
  let anchorsTotal=0,anchorsVerified=0,anchorsUnverified=0,unanchoredItems=0
  const cleaned=[]
  const shape=OUTPUT_SHAPES[kind]
  const items=checked.list.map(raw=>{
    const rawAnchors=Array.isArray(raw.anchors)?raw.anchors:(raw.blockId?[{blockId:raw.blockId,quote:raw.quote}]:[])
    const anchors=[]
    for(const anchor of rawAnchors){
      anchorsTotal++
      const blockId=typeof anchor?.blockId==='string'?anchor.blockId:''
      const entry=whitelist.get(blockId)
      if(!entry){cleaned.push({blockId,reason:'not_in_whitelist'});continue}
      const quote=typeof anchor?.quote==='string'?anchor.quote:''
      if(quote&&entry.text.includes(quote)){
        anchors.push({blockId,quote,verified:true,verification:'verified',materialId:entry.materialId,page:entry.page,sourceRevision:entry.sourceRevision})
        anchorsVerified++
      }else{
        anchors.push({blockId,quote,verified:false,verification:'unverified',materialId:entry.materialId,page:entry.page,sourceRevision:entry.sourceRevision})
        anchorsUnverified++
      }
    }
    const kindValue=raw.kind??'counsel_judgment'
    const out={...raw,kind:kindValue,kindLabel:ITEM_KIND_LABEL[kindValue],anchors,unanchored:anchors.length===0}
    if(raw.anchors===undefined&&raw.blockId===undefined)out.unanchored=true
    if(out.unanchored)unanchoredItems++
    delete out.blockId
    return out
  })
  // 同一事实文本若同时被标为来源陈述/裁判认定等不同 kind，保持独立条目并显式标冲突，绝不合并。
  const byText=new Map()
  for(const item of items){
    const key=String(item.text||'').trim().toLowerCase()
    if(!key)continue
    const list=byText.get(key)||[];list.push(item);byText.set(key,list)
  }
  let kindConflicts=0
  for(const list of byText.values()){
    const kinds=[...new Set(list.map(item=>item.kind))]
    if(kinds.length>1){kindConflicts++;for(const item of list){item.kindConflict=true;item.conflictKinds=kinds}}
  }
  const coverage={materials,blocksChecked:anchorsTotal,anchorsVerified,anchorsUnverified,
    anchorsCleaned:cleaned.length,cleaned,unanchoredItems,kindConflicts}
  const payload={...input.payload,[shape.key]:items}
  const saved=tx(env.db,()=>{
    const version=Number(env.db.prepare('SELECT COALESCE(MAX(version),0) AS version FROM case_analysis_outputs WHERE case_id=? AND kind=?').get(caseId,kind).version)+1
    const id=randomUUID()
    env.db.prepare(`INSERT INTO case_analysis_outputs(id,case_id,kind,version,payload_json,material_ids_json,coverage_json,created_by,created_at)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(id,caseId,kind,version,JSON.stringify(payload),JSON.stringify(materials),
      JSON.stringify(coverage),actor?.principalId||'local',nowMs())
    return env.db.prepare('SELECT * FROM case_analysis_outputs WHERE id=?').get(id)
  })
  return {output:outputView(saved)}
}
export function listAnalysisOutputs(env,caseId,input={}){
  masterOf(env,caseId)
  if(input.kind!==undefined&&!OUTPUT_KINDS.includes(input.kind))
    reject('invalid_output_kind','未知分析产出类型，仅支持 '+OUTPUT_KINDS.join('/'),422)
  if(input.id){
    const row=env.db.prepare('SELECT * FROM case_analysis_outputs WHERE case_id=? AND id=?').get(caseId,input.id)
    if(!row)reject('output_missing','未找到该分析产出',404)
    return {output:outputView(row)}
  }
  const kinds=input.kind?[input.kind]:OUTPUT_KINDS
  const outputs=[]
  for(const kind of kinds){
    const rows=env.db.prepare('SELECT * FROM case_analysis_outputs WHERE case_id=? AND kind=? ORDER BY version DESC').all(caseId,kind)
    if(!rows.length){outputs.push({kind,latest:null,versions:[]});continue}
    if(Number.isInteger(input.version)){
      const row=rows.find(item=>item.version===input.version)
      if(!row)reject('output_missing','未找到该版本分析产出',404)
      outputs.push({kind,latest:outputView(rows[0]),selected:outputView(row),versions:rows.map(row=>({id:row.id,version:row.version,createdAt:row.created_at,createdBy:row.created_by}))})
      continue
    }
    outputs.push({kind,latest:outputView(rows[0]),
      versions:rows.map(row=>({id:row.id,version:row.version,createdAt:row.created_at,createdBy:row.created_by,coverage:safeJson(row.coverage_json,{})}))})
  }
  return {kinds:OUTPUT_KINDS,outputs}
}

/* ── A0232：8 列证据目录案件侧快照（docs 侧沿现 docx_worker 出件）── */

const CATALOG_COLUMNS=['序号','证据名称','证据来源','证明内容','证据种类','页码','原件/复印件','备注']
export function buildEvidenceCatalog(env,caseId,input={}){
  const master=masterOf(env,caseId)
  const batchRow=input.batchId
    ? env.db.prepare('SELECT * FROM evidence_batches WHERE case_id=? AND id=?').get(caseId,input.batchId)
    : env.db.prepare('SELECT * FROM evidence_batches WHERE case_id=? ORDER BY sequence,id LIMIT 1').get(caseId)
  if(!batchRow)reject('batch_missing','本案尚无证据目录批次，请先在证据工作台建立批次',404)
  const groups=env.db.prepare('SELECT id,title,proof_purpose AS proofPurpose,sort FROM evidence_groups WHERE batch_id=? ORDER BY sort,id').all(batchRow.id)
  const entries=env.db.prepare(`SELECT evidence_id AS evidenceId,group_id AS groupId,sort,excluded,reason FROM batch_entries
    WHERE batch_id=? ORDER BY position,sort`).all(batchRow.id).filter(entry=>!entry.excluded)
  const records=new Map()
  for(const entry of entries){
    if(records.has(entry.evidenceId))continue
    const row=recordOf(env,caseId,entry.evidenceId)
    if(!row)reject('evidence_missing','目录批次引用的证据不存在或已删除：'+entry.evidenceId,404)
    records.set(entry.evidenceId,row)
  }
  const prior=env.db.prepare(`SELECT COUNT(*) AS n FROM batch_entries e JOIN evidence_batches b ON b.id=e.batch_id
    WHERE b.case_id=? AND b.sequence<? AND e.excluded=0`).get(caseId,batchRow.sequence)
  let serial=Number(prior?.n??0)
  const rows=[],groupsOut=[]
  const emit=(entry)=>{
    const record=records.get(entry.evidenceId)
    const detail=record.detail||{}
    const file=fileOf(env,caseId,record.fid)
    serial+=1
    const pageStart=Number.isSafeInteger(detail.pageStart)?detail.pageStart:1
    const pageEnd=Number.isSafeInteger(detail.pageEnd)?detail.pageEnd:pageStart
    const proof=[detail.content,detail.purpose].map(value=>String(value??'').trim()).filter(Boolean).join('；')
    const row={
      serial:String(serial),name:record.name,
      source:String(detail.originalLocation||'').trim()||String(file?.name??'').trim(),
      proof,type:String(detail.evidenceType??'').trim(),
      page:pageStart===pageEnd?String(pageStart):`${pageStart}-${pageEnd}`,
      original:detail.isOriginal===true?'原件':'复印件',
      remark:String(detail.summary??'').trim(),
      evidenceId:record.id,fid:record.fid,sourceId:detail.sourceId??record.fid,
      evidenceRevision:record.revision,
    }
    rows.push(row)
    return rows.length-1
  }
  for(const group of groups){
    const members=entries.filter(entry=>(entry.groupId??null)===group.id)
    if(!members.length)continue
    const rowIndexes=members.map(emit)
    groupsOut.push({id:group.id,title:group.title,proofPurpose:group.proofPurpose||'',rowIndexes})
  }
  const ungrouped=entries.filter(entry=>(entry.groupId??null)===null)
  if(ungrouped.length){
    const rowIndexes=ungrouped.map(emit)
    if(groupsOut.length)groupsOut.push({id:null,title:'未分组',proofPurpose:'',rowIndexes})
    else groupsOut.push({id:null,title:'',proofPurpose:'',rowIndexes}) // 平表：无分组时不出组行
  }
  const flat=groupsOut.every(group=>group.id===null)&&groupsOut.length===1&&!groupsOut[0].title
  const attachments=[]
  for(const raw of Array.isArray(input.attachments)?input.attachments:[]){
    const sourceId=typeof raw?.sourceId==='string'?raw.sourceId:''
    let file=fileOf(env,caseId,sourceId)
    if(!file){
      const record=env.db.prepare('SELECT fid FROM evidence_records WHERE case_id=? AND (id=? OR fid=?) AND deleted_at IS NULL LIMIT 1').get(caseId,sourceId,sourceId)
      if(record)file=fileOf(env,caseId,record.fid)
    }
    if(!file)reject('attachment_source_invalid','附件来源不属于本案材料：'+sourceId,422)
    const kind=['image','pdf','video_frame'].includes(raw.kind)?raw.kind:'image'
    const rawPages=Array.isArray(raw.pages)?raw.pages:[]
    if(!rawPages.length)reject('attachment_pages_incomplete','附件缺少页数据：'+sourceId,422)
    const pages=[]
    for(const page of rawPages){
      const pageNo=Number(page?.page)
      if(!Number.isSafeInteger(pageNo)||pageNo<1)reject('attachment_pages_incomplete','附件页码无效',422)
      const dataBase64=typeof page?.dataBase64==='string'?page.dataBase64:''
      if(!dataBase64)reject('attachment_pages_incomplete',`附件第 ${pageNo} 页缺少图像数据`,422)
      let bytes
      try{bytes=Buffer.from(dataBase64,'base64')}catch{bytes=Buffer.alloc(0)}
      if(!bytes.length)reject('attachment_pages_incomplete',`附件第 ${pageNo} 页图像数据为空`,422)
      pages.push({page:pageNo,segment:Number.isSafeInteger(page?.segment)?page.segment:null,
        frame:Number.isSafeInteger(page?.frame)?page.frame:null,
        time:typeof page?.time==='string'?page.time:'',
        dataBase64,bytes:bytes.length,mime:typeof page?.mime==='string'?page.mime:'image/png'})
    }
    const byPage=new Map()
    for(const page of pages){const list=byPage.get(page.page)||[];list.push(page);byPage.set(page.page,list)}
    const maxPage=Math.max(...pages.map(page=>page.page))
    const missing=[]
    for(let n=1;n<=maxPage;n++)if(!byPage.has(n))missing.push(n)
    if(missing.length)reject('attachment_pages_incomplete',`附件 ${sourceId} 缺少第 ${missing.join('、')} 页，未生成目录`,422)
    if(kind==='video_frame'&&pages.some(page=>page.frame===null))reject('attachment_pages_incomplete','视频截图仅可选帧，请提供 frame',422)
    pages.sort((a,b)=>a.page-b.page||(a.segment??0)-(b.segment??0))
    attachments.push({sourceId:file.id,evidenceRecordId:null,name:file.name,kind,
      pages:pages.map(({bytes,...rest})=>rest),pageCount:maxPage,segments:pages.length})
  }
  const catalog={schemaVersion:1,caseId,title:typeof input.title==='string'&&input.title.trim()?input.title.trim():'证据目录',
    caseNo:typeof input.caseNo==='string'?input.caseNo.trim():String(master.case_no??'').trim(),
    court:typeof input.court==='string'?input.court.trim():String(master.court??'').trim(),
    columns:CATALOG_COLUMNS,rows,groups:groupsOut,flat:Boolean(flat),
    batch:{id:batchRow.id,title:batchRow.title,status:batchRow.status,sequence:batchRow.sequence,revision:batchRow.revision},
    startSerial:Number(prior?.n??0)+1,attachments,
    totals:{items:rows.length,groups:groupsOut.length,attachments:attachments.length,attachmentPages:attachments.reduce((sum,item)=>sum+item.pages.length,0)}}
  env.evidenceStore.appendAudit('evidence_catalog_built',caseId,{batchId:batchRow.id,items:rows.length,attachments:attachments.length})
  return {catalog}
}

/* ── 请求状态/取消与挂载 ── */

function cancelAiRequest(env,caseId,input){
  const row=readRequestRow(env,caseId,input.requestId)
  if(['completed','failed','cancelled'].includes(row.status))return {request:requestView(row),cancelled:false}
  return {pending:true,row}
}
async function performCancel(env,caseId,input){
  const row=readRequestRow(env,caseId,input.requestId)
  if(['completed','failed','cancelled'].includes(row.status))return {request:requestView(row),cancelled:false}
  const job=env.jobs.get(row.id)
  if(job){
    job.controller.abort()
    try{await job.promise}catch{/* 任务内部已收尾 */}
    return {request:requestView(readRequestRow(env,caseId,row.id)),cancelled:true}
  }
  await interruptTurn(env,row.thread_id,row.turn_id)
  patchRequest(env,row.id,{status:'cancelled',errorCode:'cancelled',errorMessage:'已取消',cancelledAt:nowMs()})
  return {request:requestView(readRequestRow(env,caseId,row.id)),cancelled:true}
}
function listRequests(env,caseId,input){
  const kind=input.kind&&typeof input.kind==='string'?input.kind:null
  const limit=Number.isSafeInteger(input.limit)&&input.limit>0?Math.min(input.limit,100):30
  const rows=kind
    ? env.db.prepare('SELECT * FROM case_ai_requests WHERE case_id=? AND kind=? ORDER BY created_at DESC,rowid DESC LIMIT ?').all(caseId,kind,limit)
    : env.db.prepare('SELECT * FROM case_ai_requests WHERE case_id=? ORDER BY created_at DESC,rowid DESC LIMIT ?').all(caseId,limit)
  return {requests:rows.map(requestView)}
}

async function dispatchAnalysis(env,op,input,actor,signal,toolMode=false){
  const caseId=typeof input?.caseId==='string'?input.caseId:''
  if(!caseId)reject('invalid_request','请指定案件',400)
  const readOnly=['catalog/plan','cross-exam/plan','deep/status','purpose/list','briefing','outputs','requests','evidence-catalog']
  const isRead=op==='briefing'&&(!input.action||input.action==='read')
    ||op==='outputs'&&(!input.action||['list','get','latest'].includes(input.action))
    ||op==='requests'&&(!input.action||input.action==='get'||input.action==='list')
    ||op==='purpose/suggest'&&input.action==='list'
    ||['catalog/plan','cross-exam/plan','evidence-catalog'].includes(op)
  if(toolMode&&op==='status')return toolStatus(env,caseId,input)
  if(toolMode&&!isRead&&op!=='briefing'){/* run 工具允许生成类操作，但均要求 edit 权限 */}
  await env.access.must(caseId,isRead?'view':'edit')
  switch(op){
    case 'catalog/plan':return {plan:startEvidenceCatalogPlan(env,caseId,input)}
    case 'catalog/generate':return runEvidenceCatalogGenerator(env,caseId,input,actor,signal)
    case 'cross-exam/plan':return startCrossExamPlan(env,caseId,input)
    case 'cross-exam/generate':return startCrossExamGeneration(env,caseId,input,actor,signal)
    case 'cross-exam/revise':return reviseCrossExam(env,caseId,input,actor,signal)
    case 'deep/run':return runDeepResearch(env,caseId,input,actor,signal)
    case 'purpose/suggest':return suggestPurposeAndAttributes(env,caseId,input,actor,signal)
    case 'purpose/adopt':return adoptPurposeSuggestion(env,caseId,input,actor)
    case 'briefing':{
      const action=input.action||'read'
      if(action==='read')return readBriefing(env,caseId)
      if(action==='build')return startBriefingJob(env,caseId,{trigger:'manual',actor})
      if(action==='cancel')return cancelBriefing(env,caseId)
      if(action==='parse-complete')return scheduleAutoBriefAfterParse(env,caseId)
      reject('briefing_action_invalid','未知简报操作',422)
    }
    case 'briefing/auto':return setBriefingAuto(env,caseId,input.enabled)
    case 'outputs':{
      const action=input.action||'save'
      if(action==='save')return saveAnalysisOutput(env,caseId,input,actor)
      if(action==='list'||action==='get'||action==='latest')return listAnalysisOutputs(env,caseId,input)
      reject('output_action_invalid','未知产出操作',422)
    }
    case 'requests':{
      const action=input.action||'get'
      if(action==='get')return {request:requestView(readRequestRow(env,caseId,input.requestId))}
      if(action==='list')return listRequests(env,caseId,input)
      if(action==='cancel')return performCancel(env,caseId,input)
      reject('request_action_invalid','未知任务操作',422)
    }
    case 'evidence-catalog':return buildEvidenceCatalog(env,caseId,input)
    default:reject('analysis_action_unknown','未知案件分析操作：'+op,422)
  }
}
function toolStatus(env,caseId,input){
  return {requests:listRequests(env,caseId,{kind:input.kind,limit:input.limit}).requests,
    briefing:readBriefing(env,caseId)}
}

/* 供 evidence-suggestions.js 复用现 Pi 空侧会话结构输出（同 modelTurn 传输）。 */
export async function runAnalysisModelJson(env,{title,displayText,prompt,schema,signal}){
  const {turn}=await modelTurn(env,{title,displayText,prompt,schema,signal})
  return modelTextOf(turn)
}

export function mountCaseAnalysisEngine(ctx,registry,evidenceWorkbench){
  if(!evidenceWorkbench||!evidenceWorkbench.comms||!evidenceWorkbench.evidenceStore)
    reject('analysis_wiring_missing','案件分析引擎缺少证据工作台接线',503)
  const env=createEngineEnv(ctx,evidenceWorkbench)
  const {comms}=env
  ctx.effect(()=>async()=>{
    for(const timer of env.briefingTimers.values())clearTimeout(timer)
    env.briefingTimers.clear()
    for(const job of env.jobs.values())job.controller.abort()
    for(const flight of env.briefingFlights.values())flight.controller.abort()
    await Promise.allSettled([...env.jobs.values(),...env.briefingFlights.values()].map(job=>job.promise))
  })
  const register=(path,method,pickRead)=>comms.route('/analysis/'+path,method,async(input,actor,signal)=>{
    // 读请求按需在 dispatchAnalysis 内核对 view/edit；此处先确认案件存在与访问。
    return dispatchAnalysis(env,path,input,actor,signal,false)
  })
  const routeNames=[
    'catalog/plan','catalog/generate','cross-exam/plan','cross-exam/generate','cross-exam/revise',
    'deep/run','purpose/suggest','purpose/adopt','briefing','briefing/auto','outputs','requests','evidence-catalog',
  ]
  for(const name of routeNames)register(name,'POST')
  ctx.tools.register(defineTool({
    name:'case_analysis_run',
    description:'运行案件 AI 分析操作（举证清单规划/生成、质证意见、深度取证、证明目的与三性建议、简报、五类产出、证据目录）。生成结果一律为候选草稿，需律师采纳；读操作不写档。',
    parameters:{caseId:{type:'string',required:true},op:{type:'string',required:true,
      description:'catalog_plan|catalog_generate|cross_exam_plan|cross_exam_generate|cross_exam_revise|deep_run|purpose_suggest|purpose_adopt|briefing|briefing_auto|outputs|requests|cancel'},
      payload:{type:'string',description:'JSON 对象，含 action 等业务参数'}},
    async execute(args,exec){
      const body=safeJson(args.payload||'{}',{})
      const opMap={catalog_plan:'catalog/plan',catalog_generate:'catalog/generate',cross_exam_plan:'cross-exam/plan',
        cross_exam_generate:'cross-exam/generate',cross_exam_revise:'cross-exam/revise',deep_run:'deep/run',
        purpose_suggest:'purpose/suggest',purpose_adopt:'purpose/adopt',briefing:'briefing',briefing_auto:'briefing/auto',
        outputs:'outputs',requests:'requests',cancel:'requests',evidence_catalog:'evidence-catalog'}
      const op=opMap[args.op]
      if(!op)reject('analysis_action_unknown','未知案件分析操作：'+args.op,422)
      const input={...body,caseId:args.caseId}
      if(args.op==='cancel')input.action='cancel'
      return env.access.asActor(exec.signal,actor=>dispatchAnalysis(env,op,input,actor,exec.signal,true))
    },
  }))
  ctx.tools.register(defineTool({
    name:'case_analysis_status',
    description:'读取案件 AI 分析任务状态与最新简报/新鲜度（只读）。',
    parameters:{caseId:{type:'string',required:true},payload:{type:'string',description:'可选 JSON：{kind?,limit?}'}},
    async execute(args,exec){
      const body=safeJson(args.payload||'{}',{})
      return env.access.asActor(exec.signal,async()=>{
        await env.access.must(args.caseId,'view')
        return toolStatus(env,args.caseId,body)
      })
    },
  }))
  return {env,dispatch:dispatchAnalysis}
}


/* ── P03-W14（A0953）：案件简报更正链（留痕更正、有条件撤销、稳定事实 ID、CAS）──
 * 来源登记（集中令：plugins/dsh-engine/PROVENANCE.md 本包节；改过的原文件不加文件头行）：
 * juscite-doc-heuristics-261205-v0.3.24 out/main/index.js 无许可文件（未授予复制权；照搬须自有
 * 授权或另获授权）:1067-1140/27385-27471/19651-19670 的 renderEditText、
 * findSupersedable、applyManualBriefEdit、revokeManualBriefCorrection 四函数语义。
 * 改了什么：按现 cases 简报主档（P07-W07 case_briefings）重写——field_path 数组下标
 * 定位越界具名拒绝；timeline 改用稳定事实 ID（禁排序下标）；先读后写同一 SQLite
 * CAS 事务（旧 base 409，不写两个同 base 最新）；四类来源（资料原文/当事人陈述/
 * 认定/律师判断）显式登记；撤销只在当前值仍等 after 时回填 before，否则仅撤销并
 * 报告未覆盖后续；重复同值不升版。 ── */

export const BRIEF_EDIT_SOURCE_KINDS = Object.freeze({
  source_fact: '资料原文',
  statement: '当事人陈述',
  court_finding: '裁判认定',
  counsel_judgment: '律师判断',
})
const BRIEF_EDIT_CONTEXT_CHARS = 60
const BRIEF_EDIT_CORRECTED_CHARS = 160
const BRIEF_EDIT_NARROW_CHARS = 40
const BRIEF_EDIT_SHORT_CHARS = 16

function briefTruncate(text, max) {
  const trimmed = String(text ?? '').trim()
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max)}…`
}

function briefDiffMiddle(before, after) {
  const minLen = Math.min(before.length, after.length)
  let start = 0
  while (start < minLen && before[start] === after[start]) start += 1
  let end = 0
  while (end < minLen - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end += 1
  return { changedBefore: before.slice(start, before.length - end), changedAfter: after.slice(start, after.length - end) }
}

function briefNarrowValueEdit(before, after, changedBefore, changedAfter) {
  if (!changedBefore || !changedAfter) return false
  if (changedBefore.length > BRIEF_EDIT_NARROW_CHARS || changedAfter.length > BRIEF_EDIT_NARROW_CHARS) return false
  if (!/\d/.test(changedBefore) || !/\d/.test(changedAfter)) return false
  const local = changedBefore.length * 2 <= before.length && changedAfter.length * 2 <= after.length
  const short = changedBefore.length <= BRIEF_EDIT_SHORT_CHARS && changedAfter.length <= BRIEF_EDIT_SHORT_CHARS
  return local || short
}

function briefSectionLabel(target) {
  const path = typeof target === 'string' ? target : String(target?.fieldPath ?? target?.field_path ?? '')
  if (path === 'summary') return '简报摘要'
  if (path.startsWith('timeline')) return '关键事实脉络'
  if (path.startsWith('sections')) return '简报条目'
  return '案件简报'
}

/** 由更正前后文生成留痕文案（doc-heuristics renderEditText 语义，按现简报路径）。 */
export function renderEditText(target, before, after, day) {
  const head = `【${briefSectionLabel(target)}】用户于 ${day} 直接修改`
  const { changedBefore, changedAfter } = briefDiffMiddle(String(before), String(after))
  if (briefNarrowValueEdit(String(before), String(after), changedBefore, changedAfter)) {
    return `${head}：「${changedBefore}」应为「${changedAfter}」。所在条目：${briefTruncate(after, BRIEF_EDIT_CONTEXT_CHARS)}`
  }
  return `${head}为：${briefTruncate(after, BRIEF_EDIT_CORRECTED_CHARS)}（原表述：${briefTruncate(before, BRIEF_EDIT_CONTEXT_CHARS)}）`
}

/** 可被新更正替代的既有 active 更正：同目标且 replaces.after 仍等于当前值。 */
export function findSupersedable(edits, targetId, currentText) {
  const needle = String(currentText ?? '').trim()
  return (Array.isArray(edits) ? edits : []).find(item => {
    if (item?.status !== 'active') return false
    const id = item.targetId ?? item.target_id ?? item.target?.id
    const after = item.replaces?.after ?? item.newValue ?? item.new_value
    return id === targetId && String(after ?? '').trim() === needle
  }) ?? null
}

function resolveBriefField(content, fieldPath) {
  if (typeof fieldPath !== 'string' || !fieldPath.trim()) reject('field_path_invalid', 'field_path 不能为空', 422)
  const path = fieldPath.trim()
  if (path === 'summary') {
    if (typeof content.summary !== 'string') reject('field_path_missing', '简报缺少 summary 文本', 422)
    return { targetId: 'summary', context: () => ({}), get: () => content.summary, set: value => { content.summary = value } }
  }
  let match = /^sections\[(\d+)\]\.(title|points\[(\d+)\])$/.exec(path)
  if (match) {
    const sectionIndex = Number(match[1])
    if (!Array.isArray(content.sections) || sectionIndex >= content.sections.length)
      reject('field_path_out_of_range', `field_path 下标越界：sections[${sectionIndex}] 不存在`, 422)
    const section = content.sections[sectionIndex]
    if (match[2] === 'title') {
      if (typeof section.title !== 'string') reject('field_path_missing', `sections[${sectionIndex}].title 不是文本`, 422)
      return { targetId: path, context: () => ({ sectionIndex }), get: () => section.title, set: value => { section.title = value } }
    }
    const pointIndex = Number(match[3])
    if (!Array.isArray(section.points) || pointIndex >= section.points.length)
      reject('field_path_out_of_range', `field_path 下标越界：sections[${sectionIndex}].points[${pointIndex}] 不存在`, 422)
    const item = section.points[pointIndex]
    const readItem = () => typeof item === 'string' ? item : (item && typeof item === 'object' && typeof item.text === 'string' ? item.text : null)
    if (readItem() === null) reject('field_path_missing', `sections[${sectionIndex}].points[${pointIndex}] 不是文本条目`, 422)
    return {
      targetId: path,
      context: () => ({ sectionIndex, sectionTitle: section.title, pointIndex }),
      get: readItem,
      set: value => { if (typeof item === 'string') section.points[pointIndex] = value; else item.text = value },
    }
  }
  match = /^timeline\[([^\]\s]+)\]\.([A-Za-z0-9_]+)$/.exec(path)
  if (match) {
    const factId = match[1]
    const field = match[2]
    if (/^\d+$/.test(factId)) reject('timeline_index_forbidden', 'timeline 须用稳定事实 ID 定位，不能用排序下标', 422)
    if (!Array.isArray(content.timeline)) reject('field_path_out_of_range', '简报没有 timeline 条目', 422)
    const item = content.timeline.find(entry => entry && entry.id === factId)
    if (!item) reject('timeline_fact_missing', `未找到时间线事实 ID：${factId}`, 404)
    if (typeof item[field] !== 'string') reject('field_path_missing', `timeline[${factId}].${field} 不是文本`, 422)
    return {
      targetId: `timeline:${factId}:${field}`,
      context: () => ({ factId, field, dateOrPeriod: item.dateOrPeriod ?? null }),
      get: () => item[field],
      set: value => { item[field] = value },
    }
  }
  reject('field_path_invalid', `无法识别的 field_path：${path}`, 422)
}


/** 案件简报更正链服务：挂在同案简报主档（case_briefings）上，编辑与版本同一事务。 */
export function createAnalysisService({ db, docs, now = () => Date.now() } = {}) {
  if (!db || typeof db.prepare !== 'function') throw new Error('createAnalysisService 需要 db')
  db.exec(`CREATE TABLE IF NOT EXISTS case_brief_edits(
    id TEXT PRIMARY KEY,
    brief_id TEXT NOT NULL,
    case_id TEXT NOT NULL DEFAULT '',
    revision INTEGER NOT NULL DEFAULT 0,
    base_revision INTEGER NOT NULL DEFAULT 0,
    field_path TEXT NOT NULL,
    target_id TEXT NOT NULL DEFAULT '',
    old_value TEXT NOT NULL,
    new_value TEXT NOT NULL,
    reason TEXT NOT NULL,
    source_kind TEXT NOT NULL DEFAULT 'source_fact',
    operator TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active',
    action TEXT NOT NULL DEFAULT 'edit',
    supersedes TEXT,
    restored INTEGER NOT NULL DEFAULT 0,
    context_before TEXT NOT NULL DEFAULT '',
    context_after TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT ''
  );
  CREATE UNIQUE INDEX IF NOT EXISTS case_brief_edits_revision ON case_brief_edits(brief_id, revision);
  CREATE INDEX IF NOT EXISTS case_brief_edits_brief ON case_brief_edits(brief_id, created_at)`)
  const stamp = () => {
    const value = typeof now === 'function' ? now() : now
    return new Date(typeof value === 'string' ? value : (value ?? Date.now())).toISOString()
  }
  const headRevision = briefId => Number(db.prepare(
    'SELECT COALESCE(MAX(revision), 0) AS revision FROM case_brief_edits WHERE brief_id = ?',
  ).get(briefId)?.revision ?? 0)
  function briefRow({ briefId, caseId } = {}, { required = true } = {}) {
    let row
    if (typeof briefId === 'string' && briefId.trim()) row = db.prepare('SELECT * FROM case_briefings WHERE id = ?').get(briefId.trim())
    else if (typeof caseId === 'string' && caseId.trim()) row = db.prepare(
      'SELECT * FROM case_briefings WHERE case_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1',
    ).get(caseId.trim())
    if (!row) {
      if (!required) return null
      reject('brief_missing', '尚未生成案件简报，无法更正', 404)
    }
    if (caseId && row.case_id !== caseId) reject('brief_not_in_case', '简报不属于该案件', 404)
    return row
  }
  function parseContent(row) {
    let content
    try { content = JSON.parse(row.content_json) } catch { reject('brief_content_invalid', '简报正文不是可解析 JSON', 409) }
    if (!content || typeof content !== 'object' || Array.isArray(content)) reject('brief_content_invalid', '简报正文不是对象', 409)
    return content
  }
  const viewEdit = row => ({
    id: row.id,
    briefId: row.brief_id,
    caseId: row.case_id,
    revision: row.revision,
    baseRevision: row.base_revision,
    fieldPath: row.field_path,
    targetId: row.target_id,
    oldValue: row.old_value,
    newValue: row.new_value,
    reason: row.reason,
    sourceKind: row.source_kind,
    sourceLabel: BRIEF_EDIT_SOURCE_KINDS[row.source_kind] ?? row.source_kind,
    operator: row.operator,
    status: row.status,
    action: row.action,
    supersedes: row.supersedes ?? null,
    restored: Boolean(row.restored),
    contextBefore: safeJson(row.context_before, {}),
    contextAfter: safeJson(row.context_after, {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  })


  function applyManualBriefEdit(input = {}) {
    const briefId = input.briefId ?? input.brief_id
    const caseId = input.caseId ?? input.case_id
    const fieldPath = input.fieldPath ?? input.field_path
    const newValue = input.newValue ?? input.new_value ?? input.text
    const reason = input.reason
    const sourceKind = input.sourceKind ?? input.source_kind
    const expectedRevision = input.expectedRevision ?? input.expected_revision ?? input.baseRevision ?? input.base_revision
    const operator = String(input.operator ?? input.actor ?? '')
    if (!briefId && !caseId) reject('invalid_request', '需要 briefId 或 caseId', 400)
    if (typeof newValue !== 'string') reject('invalid_request', '修改后的内容须为文本', 400)
    const value = newValue.trim()
    if (!value) reject('invalid_request', '修改后的内容不能为空', 400)
    if (value.length > 4000) reject('invalid_request', '单条内容不能超过 4000 字', 400)
    if (typeof reason !== 'string' || !reason.trim()) reject('invalid_request', '更正须填写原因', 400)
    if (typeof sourceKind !== 'string' || !Object.hasOwn(BRIEF_EDIT_SOURCE_KINDS, sourceKind))
      reject('source_kind_required', '请选择更正来源：资料原文/当事人陈述/认定/律师判断', 400)
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
      reject('invalid_request', '更正须携带 expectedRevision 版本号', 400)
    return tx(db, () => {
      const row = briefRow({ briefId, caseId })
      const content = parseContent(row)
      const head = headRevision(row.id)
      if (head !== expectedRevision) reject('brief_revision_conflict', '案件简报已有新版本，请刷新后重试', 409)
      const resolved = resolveBriefField(content, fieldPath)
      const before = resolved.get()
      if (typeof before !== 'string') reject('field_path_missing', '目标位置不是文本', 422)
      if (before.trim() === value) return { changed: false, briefId: row.id, caseId: row.case_id, revision: head, edit: null }
      const rows = db.prepare('SELECT * FROM case_brief_edits WHERE brief_id = ? ORDER BY revision ASC').all(row.id)
      const previous = findSupersedable(rows.map(viewEdit), resolved.targetId, before)
      const nextRevision = head + 1
      const id = randomUUID()
      const stampIso = stamp()
      resolved.set(value)
      const updated = db.prepare('UPDATE case_briefings SET content_json = ? WHERE id = ?').run(JSON.stringify(content), row.id)
      if (updated.changes !== 1) reject('brief_write_failed', '简报主档未更新', 409)
      if (previous) {
        const sql = 'UPDATE case_brief_edits SET status = ?, updated_at = ? WHERE id = ? AND brief_id = ? AND status = ?'
        const superseded = db.prepare(sql).run('superseded', stampIso, previous.id, row.id, 'active')
        if (superseded.changes !== 1) reject('brief_revision_conflict', '更正链已变化，请刷新后重试', 409)
      }
      const ctx = resolved.context?.() ?? {}
      const contextBefore = JSON.stringify({ fieldPath, targetId: resolved.targetId, ...ctx, value: before })
      const contextAfter = JSON.stringify({ fieldPath, targetId: resolved.targetId, ...ctx, value })
      const cols = 'id, brief_id, case_id, revision, base_revision, field_path, target_id, old_value, new_value, reason, source_kind, operator, status, action, supersedes, restored, context_before, context_after, created_at, updated_at'
      const marks = Array(20).fill('?').join(',')
      const insertSql = 'INSERT INTO case_brief_edits(' + cols + ') VALUES(' + marks + ')'
      const values = [id, row.id, row.case_id, nextRevision, expectedRevision, fieldPath, resolved.targetId, before, value, reason.trim(), sourceKind, operator, 'active', 'edit', previous ? previous.id : null, 0, contextBefore, contextAfter, stampIso, stampIso]
      db.prepare(insertSql).run(...values)
      const editRow = db.prepare('SELECT * FROM case_brief_edits WHERE id = ?').get(id)
      return {
        changed: true,
        briefId: row.id,
        caseId: row.case_id,
        revision: nextRevision,
        baseRevision: expectedRevision,
        supersedes: previous ? previous.id : null,
        edit: viewEdit(editRow),
      }
    })
  }

  function revokeManualBriefCorrection(input = {}) {
    const correctionId = input.correctionId ?? input.correction_id ?? input.id
    const briefId = input.briefId ?? input.brief_id
    const caseId = input.caseId ?? input.case_id
    const expectedRevision = input.expectedRevision ?? input.expected_revision ?? input.baseRevision ?? input.base_revision
    const operator = String(input.operator ?? input.actor ?? '')
    if (typeof correctionId !== 'string' || !correctionId.trim()) reject('invalid_request', '需要 correctionId', 400)
    if (!briefId && !caseId) reject('invalid_request', '需要 briefId 或 caseId', 400)
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0)
      reject('invalid_request', '撤销须携带 expectedRevision 版本号', 400)
    return tx(db, () => {
      const row = briefRow({ briefId, caseId })
      const edit = db.prepare('SELECT * FROM case_brief_edits WHERE id = ? AND brief_id = ?').get(correctionId.trim(), row.id)
      if (!edit) reject('correction_missing', '该更正已不存在', 404)
      if (edit.action !== 'edit') reject('correction_invalid', '只能撤销更正记录', 409)
      if (edit.status === 'revoked') reject('correction_revoked', '该更正已撤销', 409)
      const head = headRevision(row.id)
      if (head !== expectedRevision) reject('brief_revision_conflict', '案件简报已有新版本，请刷新后重试', 409)
      const content = parseContent(row)
      const resolved = resolveBriefField(content, edit.field_path)
      const current = resolved.get()
      const unchangedTarget = typeof current === 'string' && current.trim() === String(edit.new_value).trim()
      const restored = Boolean(unchangedTarget)
      const restoredText = restored ? edit.old_value : null
      if (restored) {
        resolved.set(edit.old_value)
        const updated = db.prepare('UPDATE case_briefings SET content_json = ? WHERE id = ?').run(JSON.stringify(content), row.id)
        if (updated.changes !== 1) reject('brief_write_failed', '简报主档未更新', 409)
      }
      const stampIso = stamp()
      const revoked = db.prepare('UPDATE case_brief_edits SET status = ?, updated_at = ? WHERE id = ? AND brief_id = ?').run('revoked', stampIso, edit.id, row.id)
      if (revoked.changes !== 1) reject('brief_revision_conflict', '更正链已变化，请刷新后重试', 409)
      const nextRevision = head + 1
      const opId = randomUUID()
      const currentText = typeof current === 'string' ? current : ''
      const nextText = restored && restoredText !== null ? restoredText : currentText
      const opBefore = JSON.stringify({ fieldPath: edit.field_path, previousRevision: edit.revision, value: currentText })
      const opAfter = JSON.stringify({ fieldPath: edit.field_path, restored, notOverwritten: !restored })
      const reason = typeof input.reason === 'string' && input.reason.trim() ? input.reason.trim() : 'user-revoked'
      const cols = 'id, brief_id, case_id, revision, base_revision, field_path, target_id, old_value, new_value, reason, source_kind, operator, status, action, supersedes, restored, context_before, context_after, created_at, updated_at'
      const marks = Array(20).fill('?').join(',')
      const insertSql = 'INSERT INTO case_brief_edits(' + cols + ') VALUES(' + marks + ')'
      const values = [opId, row.id, row.case_id, nextRevision, expectedRevision, edit.field_path, edit.target_id, currentText, nextText, reason, edit.source_kind, operator, 'applied', 'revoke', edit.id, restored ? 1 : 0, opBefore, opAfter, stampIso, stampIso]
      db.prepare(insertSql).run(...values)
      const correction = db.prepare('SELECT * FROM case_brief_edits WHERE id = ?').get(edit.id)
      const operation = db.prepare('SELECT * FROM case_brief_edits WHERE id = ?').get(opId)
      return { revoked: true, restored, restoredText, notOverwritten: !restored, briefId: row.id, revision: nextRevision, correction: viewEdit(correction), operation: viewEdit(operation) }
    })
  }

  function listBriefEdits(input = {}) {
    const briefId = input.briefId ?? input.brief_id
    const caseId = input.caseId ?? input.case_id
    const row = briefRow({ briefId, caseId }, { required: false })
    if (!row) return { brief: null, headRevision: 0, edits: [], chain: [], sourceKinds: BRIEF_EDIT_SOURCE_KINDS }
    const rows = db.prepare('SELECT * FROM case_brief_edits WHERE brief_id = ? ORDER BY revision ASC, rowid ASC').all(row.id)
    const edits = rows.map(viewEdit)
    const supersededBy = new Map()
    const revokedBy = new Map()
    for (const item of edits) {
      if (!item.supersedes) continue
      if (item.action === 'edit') supersededBy.set(item.supersedes, item.id)
      if (item.action === 'revoke') revokedBy.set(item.supersedes, item.id)
    }
    const chain = edits.filter(item => item.action === 'edit').map(item => ({
      ...item,
      supersededBy: supersededBy.get(item.id) ?? null,
      revokedBy: revokedBy.get(item.id) ?? null,
    }))
    const head = headRevision(row.id)
    return {
      brief: { id: row.id, caseId: row.case_id, revision: head, createdAt: row.created_at, content: parseContent(row) },
      headRevision: head,
      edits,
      chain,
      sourceKinds: BRIEF_EDIT_SOURCE_KINDS,
    }
  }

  return { applyManualBriefEdit, revokeManualBriefCorrection, listBriefEdits, renderEditText, findSupersedable, docs, sourceKinds: BRIEF_EDIT_SOURCE_KINDS }
}

/* ── P05-W22（A0608）：grounded block + ⟦src:...⟧ 锚净化闭包 ──
 * 来源仓库：juscite-doc-heuristics-261205-v0.3.24（无许可文件 / NONE — 未授予复制权，见 PROVENANCE.md，禁止改标为 MIT）
 * 原路径：out/main/index.js 31357–31369（extractSrcAnchorIds / stripInvalidSrcAnchors）、
 *         32187–32217（normalizeGroundedBlockIds / latestGroundedBlockIds）、
 *         32285–32299（resolveValidSrcAnchorIds / sanitizeSrcAnchors）。
 * 改了什么：
 *   - 移除 drizzleOrm/getDb 依赖，改为注入 `readBlock(id)` 真实材料读工具返回与 `revision` 校验
 *   - 修复原 32297「异常时按原文返回」缺陷：读块失败保留正文，但剥除未核 ⟦src:...⟧ 锚并记原因 `block_read_failed`
 *   - 新增支持度核对：挂真锚但不被原文支持时标 `status:'needs_review'`，不冒已核
 */
export const SRC_ANCHOR_RE = /⟦src:([^⟧]+)⟧/g
const MAX_GROUNDED_BLOCK_IDS = 128

export function normalizeGroundedBlocks(ids) {
  if (!Array.isArray(ids)) return []
  const normalized = new Set()
  for (const id of ids) {
    if (typeof id !== 'string') continue
    const value = id.trim()
    if (!value || value.length > 512) continue
    normalized.add(value)
    if (normalized.size >= MAX_GROUNDED_BLOCK_IDS) break
  }
  return [...normalized]
}

export function latestGroundedBlockIds(messages, scope = {}) {
  if (!scope?.caseId || !Array.isArray(messages)) return undefined
  const targetDocId = scope.documentId ?? null
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const row = messages[i]
    if (!row || row.role !== 'assistant' || row.toolCalls) continue
    let meta = row.meta
    if (typeof meta === 'string') {
      try { meta = JSON.parse(meta) } catch { continue }
    }
    if (!meta || typeof meta !== 'object') continue
    if (meta.groundingScope?.caseId !== scope.caseId) continue
    if ((meta.groundingScope?.documentId ?? null) !== targetDocId) continue
    const ids = normalizeGroundedBlocks(meta.groundedBlockIds)
    return ids.length ? ids : undefined
  }
  return undefined
}

export function extractSrcAnchors(content) {
  const ids = new Set()
  for (const m of String(content ?? '').matchAll(SRC_ANCHOR_RE)) {
    const id = String(m[1] ?? '').trim()
    if (id) ids.add(id)
  }
  return [...ids]
}

export function stripInvalidAnchors(content, validIds) {
  const allow = validIds instanceof Set ? validIds : new Set(validIds || [])
  return String(content ?? '').replace(SRC_ANCHOR_RE, (whole, id) => (allow.has(String(id).trim()) ? whole : ''))
}

export function sanitizeGroundedAnswer(answer, {
  caseId,
  readBlock,
  expectedRevisions = null,
  previousGroundedIds = null,
  statementSupportsQuote = null,
} = {}) {
  const text = String(answer ?? '')
  const ids = extractSrcAnchors(text)
  if (ids.length === 0) {
    return {
      text,
      rawText: text,
      verified: true,
      status: 'no_anchors',
      keptIds: [],
      stripped: [],
      needsReviewIds: [],
      inheritedIds: normalizeGroundedBlocks(previousGroundedIds || []),
    }
  }
  const keptIds = []
  const stripped = []
  const needsReviewIds = []
  const validSet = new Set()
  let readFailed = false

  for (const id of ids) {
    if (!caseId || typeof readBlock !== 'function') {
      stripped.push({ id, reason: 'missing_case_or_reader' })
      continue
    }
    let block
    try {
      block = readBlock(id)
    } catch (err) {
      readFailed = true
      stripped.push({ id, reason: 'block_read_failed', error: err instanceof Error ? err.message : String(err) })
      continue
    }
    if (!block) {
      stripped.push({ id, reason: 'not_found' })
      continue
    }
    if (String(block.caseId ?? '') !== String(caseId)) {
      stripped.push({ id, reason: 'cross_case' })
      continue
    }
    const expRev = expectedRevisions && block.documentId !== undefined
      ? expectedRevisions[block.documentId]
      : (expectedRevisions && block.sourceId !== undefined ? expectedRevisions[block.sourceId] : undefined)
    const blockRev = block.revision ?? block.sourceRevision
    const currentRev = expRev ?? block.currentRevision
    if (currentRev !== undefined && blockRev !== undefined && Number(blockRev) < Number(currentRev)) {
      stripped.push({ id, reason: 'stale_revision', blockRevision: blockRev, currentRevision: currentRev })
      continue
    }
    if (block.stale === true) {
      stripped.push({ id, reason: 'stale_revision' })
      continue
    }
    validSet.add(id)
    keptIds.push(id)
    if (typeof statementSupportsQuote === 'function') {
      const supported = Boolean(statementSupportsQuote(text, block))
      if (!supported) needsReviewIds.push(id)
    }
  }

  const sanitizedText = stripInvalidAnchors(text, validSet)
  const verified = !readFailed && stripped.length === 0 && needsReviewIds.length === 0
  const status = readFailed
    ? 'read_failed_stripped'
    : needsReviewIds.length > 0
      ? 'needs_review'
      : stripped.length > 0
        ? 'partial_stripped'
        : 'verified'

  return {
    text: sanitizedText,
    rawText: text,
    verified,
    status,
    keptIds,
    stripped,
    needsReviewIds,
    inheritedIds: normalizeGroundedBlocks([...(previousGroundedIds || []), ...keptIds]),
  }
}
