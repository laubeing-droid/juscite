import {createHash, randomUUID} from 'node:crypto'
import { existsSync, unlinkSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import {businessRequest} from './leads.js'

const types={
  natural:{id_card:'身份证',passport:'护照',hk_macao_permit:'港澳通行证',residence_permit:'居住证',household_register:'户口本'},
  legal:{business_license:'营业执照',legal_rep_id_card:'法定代表人/负责人身份证'}
}
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status,certificate:true})}
function date(value){
  if(typeof value!=='string'||!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))||
     new Date(value).toISOString().slice(0,10)!==value)fail('请填写有效日期或明确选择长期')
  return value
}

export function mountParties(ctx,{db,apiRoute,json,cases,clients,access,evidenceStore,registry}){
  db.exec('CREATE TABLE IF NOT EXISTS party_certificates(id TEXT PRIMARY KEY,case_id TEXT NOT NULL,party_id TEXT NOT NULL,holder_kind TEXT NOT NULL,type TEXT NOT NULL,material_fid TEXT UNIQUE,revision TEXT,content BLOB,expiry_candidate TEXT,expiry_confirmed TEXT,long_term INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL,version INTEGER NOT NULL DEFAULT 1,previous TEXT,party_name TEXT NOT NULL,client_id TEXT NOT NULL)')
  const select='SELECT id,case_id caseId,party_id partyId,holder_kind holderKind,type certType,material_fid materialFid,revision,expiry_candidate candidate,expiry_confirmed expiry,long_term longTerm,created_at createdAt,version,previous,party_name partyName,client_id clientId FROM party_certificates '
  const lookup=db.prepare(select+'WHERE case_id=? AND id=?')
  const latest=db.prepare(select+'WHERE case_id=? AND party_id=? AND type=? ORDER BY rowid DESC LIMIT 1')
  const readParty=db.prepare('SELECT * FROM case_parties WHERE case_id=? AND id=?')
  function kind(p){
    const entity=p.client_id&&clients.get(p.client_id)?.profile?.entityType
    const linked=entity==='person'?'natural':['company','organization'].includes(entity)?'legal':null
    const prior=db.prepare('SELECT holder_kind FROM party_certificates WHERE case_id=? AND party_id=? ORDER BY rowid DESC LIMIT 1').get(p.case_id,p.id)
    return linked||prior?.holder_kind||''
  }
  apiRoute('/party-certificates',['POST'],async request=>{
    try{
      if(request.headers.get('sec-fetch-site')==='cross-site'||request.headers.has('origin')&&request.headers.get('origin')!==new URL(request.url).origin)
        return json({ok:false,error:'请求来源无效'},403)
      const input=await request.json(),{caseId,partyId,action,certType,holderKind,id}=input
      return await access.asActor(request.signal,async actor=>{
        const check=async permission=>{
          await access.must(caseId,permission)
          const row=db.prepare("SELECT case_status FROM cases WHERE id=? AND deleted_at=''").get(caseId)
          if(!row)fail('案件不可用',403)
          if(permission==='edit'&&['closed','archived'].includes(row.case_status))fail('案件已归档，不能修改证件',403)
        }
        await check(action==='list'?'view':action==='download'?'export':'edit')
        if(action==='list'){
          const parties=db.prepare('SELECT * FROM case_parties WHERE case_id=? ORDER BY created_at').all(caseId)
            .map(p=>({id:p.id,name:p.name,holderKind:kind(p)}))
          const rows=db.prepare(select+'WHERE case_id=? ORDER BY rowid DESC').all(caseId)
          const seen=new Set(),today=new Date()
          for(const r of rows){
            const key=JSON.stringify([r.partyId,r.certType])
            r.history=seen.has(key);seen.add(key)
            const days=r.expiry?Math.round((Date.parse(r.expiry)-Date.UTC(today.getFullYear(),today.getMonth(),today.getDate()))/86400000):null
            r.warning=r.longTerm?'已确认长期':days===null?'有效期待确认':days<0?'已过期':days<=30?'临期 · 剩 '+days+' 天':'已确认'
            r.candidate=r.candidate?JSON.parse(r.candidate):null
          }
          return json({ok:true,parties,rows,types})
        }
        const party=()=>readParty.get(caseId,partyId)
        if(action==='register'){
          let bytes
          if(input.placeholder!==true){
            if(typeof input.fid!=='string'||!input.fid||!input.revision)fail('证件产物未生成，请先合并')
            const receipt=await businessRequest('/v1/dsh/plugin-api/api/juscite-docs/pdf-tools/cert-crop',
              {requestId:randomUUID(),readFid:input.fid},access.state().headers,request.signal)
            bytes=Buffer.from(receipt.content||'','base64')
            if(receipt.fid!==input.fid||receipt.operation!=='cert-crop'||receipt.resultRevision!==input.revision||
               digest(bytes)!==input.revision||bytes.subarray(0,5).toString()!=='%PDF-')fail('证件产物校验失败',409)
          }else if(input.fid||input.revision)fail('空白登记不能带文件')
          await check('edit')
          const p=party(),expected=p&&kind(p)
          if(!p||!Object.hasOwn(types,holderKind)||!Object.hasOwn(types[holderKind],certType)||expected&&expected!==holderKind)fail('当事人或证件类型不匹配')
          const old=latest.get(caseId,partyId,certType)
          if((old?.id||null)!==(input.previous||null)||!bytes&&old)fail('记录已更新，请刷新后核对',409)
          const newId=randomUUID()
          db.prepare('INSERT INTO party_certificates(id,case_id,party_id,holder_kind,type,material_fid,revision,content,created_at,previous,party_name,client_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
            .run(newId,caseId,partyId,holderKind,certType,bytes?input.fid:null,bytes?input.revision:null,bytes||null,Date.now(),old?.id||null,p.name,p.client_id)
          return json({ok:true,id:newId})
        }
        const current=()=>{
          const r=lookup.get(caseId,id)
          if(!r||!r.materialFid||r.materialFid!==input.materialFid||r.revision!==input.revision||r.certType!==certType||r.partyId!==partyId)fail('证件不匹配',409)
          const p=party()
          if(action!=='download'&&(!p||p.name!==r.partyName||p.client_id!==r.clientId||kind(p)!==r.holderKind||
            latest.get(caseId,partyId,certType)?.id!==id||r.version!==input.version))fail('证件或主体已更新，请重新识别',409)
          return r
        }
        if(action==='source')await check('export')
        const r=current()
        if(action==='source'||action==='download'){
          const owner=digest(JSON.stringify([actor.organizationId,actor.principalId]))
          if(action==='source'&&input.metadataOnly===true)return json({ok:true,owner})
          const bytes=Buffer.from(db.prepare('SELECT content FROM party_certificates WHERE id=?').get(id).content)
          if(digest(bytes)!==r.revision)fail('证件内容已变化',409)
          return json({ok:true,content:bytes.toString('base64'),owner})
        }
        if(action==='candidate'){
          const response=await businessRequest('/v1/dsh/plugin-api/api/juscite-workspace/materials/jobs/certificate-ocr',
            {...input,action:'status'},access.state().headers,request.signal)
          if(response.status!=='done'||!response.candidates)fail('识别未完成')
          await check('edit');current()
          db.prepare('UPDATE party_certificates SET expiry_candidate=?,version=version+1 WHERE id=?').run(JSON.stringify(response.candidates),id)
        }else if(action==='confirm'&&input.confirmed===true&&typeof input.longTerm==='boolean'){
          if(input.longTerm&&input.expiry)fail('长期和到期日不能同时填写')
          db.prepare('UPDATE party_certificates SET expiry_confirmed=?,long_term=?,version=version+1 WHERE id=?')
            .run(input.longTerm?null:date(input.expiry),Number(input.longTerm),id)
        }else fail('证件操作无效')
        return json({ok:true,id,version:r.version+1})
      })
    }catch(error){
      return json({ok:false,error:error.certificate?error.message:'证件访问被拒绝或关联服务不可用'},error.status||403)
    }
  })
  mountPropertyClues(ctx, { db, apiRoute, json, cases, clients, access, evidenceStore, registry })
}

/* ── P12-W12 (A0350): 财产线索管理（五类模板/附件去重/写前可写核/失败清理暂存）──
 * 来源：element-templatesHybridSystem (MIT) `backend/apps/client/models/property_clue.py`
 *       & `property_clue_service.py`（同主体同类型多线索合法并存）。 */
export const CLUE_TEMPLATES = Object.freeze({
  bank: Object.freeze(['开户行', '账号尾号', '户名']),
  alipay: Object.freeze(['账号', '户名']),
  wechat: Object.freeze(['微信号', '绑定姓名']),
  real_estate: Object.freeze(['坐落', '权证号', '共有人']),
  other: Object.freeze(['描述']),
})

function ensurePropertyCluesTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS property_clues (
    id TEXT PRIMARY KEY,
    subject_kind TEXT NOT NULL CHECK(subject_kind IN('case_party','client')),
    subject_id TEXT NOT NULL,
    case_id TEXT NOT NULL DEFAULT '',
    clue_type TEXT NOT NULL CHECK(clue_type IN('bank','alipay','wechat','real_estate','other')),
    fields_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'unverified',
    attachments_json TEXT NOT NULL DEFAULT '[]',
    revision INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`)
}

function projectClue(r) {
  let fields = {}, attachments = []
  try { fields = JSON.parse(r.fields_json || '{}') } catch {}
  try { attachments = JSON.parse(r.attachments_json || '[]') } catch {}
  return {
    id: r.id,
    subjectKind: r.subject_kind,
    subjectId: r.subject_id,
    caseId: r.case_id || '',
    clueType: r.clue_type,
    templateKeys: CLUE_TEMPLATES[r.clue_type] || [],
    fields,
    status: r.status || 'unverified',
    attachments,
    revision: Number(r.revision),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }
}

function assertClueWritable(db, cases, clients, { subjectKind, subjectId, caseId = '' }) {
  if (!['case_party', 'client'].includes(subjectKind)) {
    throw Object.assign(new Error('subjectKind 须为 case_party 或 client'), { code: 'invalid_request', status: 400 })
  }
  const sid = String(subjectId || '').trim()
  if (!sid) throw Object.assign(new Error('缺少 subjectId'), { code: 'invalid_request', status: 400 })
  let resolvedCaseId = String(caseId || '').trim()
  if (subjectKind === 'case_party') {
    const party = resolvedCaseId
      ? db.prepare('SELECT * FROM case_parties WHERE case_id = ? AND id = ?').get(resolvedCaseId, sid)
      : db.prepare('SELECT * FROM case_parties WHERE id = ?').get(sid)
    if (!party) throw Object.assign(new Error(`案件当事人不存在: ${sid}`), { code: 'not_found', status: 404 })
    resolvedCaseId = party.case_id
  } else {
    const client = clients?.get ? clients.get(sid) : db.prepare('SELECT id FROM clients WHERE id = ?').get(sid)
    if (!client) throw Object.assign(new Error(`客户主体不存在: ${sid}`), { code: 'not_found', status: 404 })
  }
  if (resolvedCaseId) {
    const caseRow = db.prepare("SELECT case_status, lifecycle FROM cases WHERE id = ? AND deleted_at = ''").get(resolvedCaseId)
    if (!caseRow) throw Object.assign(new Error('所属案件不存在'), { code: 'not_found', status: 404 })
    if (caseRow.case_status === 'archived' || caseRow.lifecycle === 'archived') {
      throw Object.assign(new Error('案件已归档（只读），禁止写入财产线索或附件'), { code: 'archived_readonly', status: 403 })
    }
  }
  return resolvedCaseId
}

export function createPropertyClue(ctxDeps, input = {}) {
  const { db, cases, clients } = ctxDeps
  ensurePropertyCluesTable(db)
  const subjectKind = String(input.subjectKind || '').trim()
  const subjectId = String(input.subjectId || '').trim()
  const clueType = String(input.clueType || '').trim()
  if (!Object.hasOwn(CLUE_TEMPLATES, clueType)) {
    throw Object.assign(new Error(`不支持的财产线索类型: ${clueType}`), { code: 'invalid_clue_type', status: 400 })
  }
  const caseId = assertClueWritable(db, cases, clients, { subjectKind, subjectId, caseId: input.caseId })
  const tpl = CLUE_TEMPLATES[clueType]
  const rawFields = input.fields && typeof input.fields === 'object' && !Array.isArray(input.fields) ? input.fields : {}
  const fields = Object.fromEntries(tpl.map((k) => [k, rawFields[k] !== undefined ? String(rawFields[k]) : '']))
  for (const [k, v] of Object.entries(rawFields)) if (!(k in fields)) fields[k] = String(v ?? '')
  const id = `pc_${randomUUID().slice(0, 12)}`
  const status = String(input.status || 'unverified')
  const now = Date.now()
  db.prepare(`INSERT INTO property_clues (id, subject_kind, subject_id, case_id, clue_type, fields_json, status, attachments_json, revision, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, '[]', 1, ?, ?)`).run(id, subjectKind, subjectId, caseId, clueType, JSON.stringify(fields), status, now, now)
  return { ok: true, clue: projectClue(db.prepare('SELECT * FROM property_clues WHERE id = ?').get(id)), templateKeys: tpl }
}

export function updatePropertyClue(ctxDeps, input = {}) {
  const { db, cases, clients } = ctxDeps
  ensurePropertyCluesTable(db)
  const id = String(input.id || '').trim()
  const row = db.prepare('SELECT * FROM property_clues WHERE id = ?').get(id)
  if (!row) throw Object.assign(new Error('财产线索不存在'), { code: 'not_found', status: 404 })
  assertClueWritable(db, cases, clients, { subjectKind: row.subject_kind, subjectId: row.subject_id, caseId: row.case_id })
  const expected = Number(input.expectedRevision)
  if (!Number.isSafeInteger(expected) || expected !== Number(row.revision)) {
    throw Object.assign(new Error('财产线索已被修改，请刷新后重试'), { code: 'revision_conflict', status: 409 })
  }
  const fields = input.fields && typeof input.fields === 'object' ? { ...JSON.parse(row.fields_json || '{}'), ...input.fields } : JSON.parse(row.fields_json || '{}')
  const status = input.status !== undefined ? String(input.status) : row.status
  const res = db.prepare('UPDATE property_clues SET fields_json = ?, status = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?')
    .run(JSON.stringify(fields), status, Date.now(), id, expected)
  if (Number(res.changes) !== 1) throw Object.assign(new Error('并发冲突'), { code: 'revision_conflict', status: 409 })
  return { ok: true, clue: projectClue(db.prepare('SELECT * FROM property_clues WHERE id = ?').get(id)) }
}

export function deletePropertyClue(ctxDeps, input = {}) {
  const { db, cases, clients } = ctxDeps
  ensurePropertyCluesTable(db)
  const id = String(input.id || '').trim()
  const row = db.prepare('SELECT * FROM property_clues WHERE id = ?').get(id)
  if (!row) throw Object.assign(new Error('财产线索不存在'), { code: 'not_found', status: 404 })
  assertClueWritable(db, cases, clients, { subjectKind: row.subject_kind, subjectId: row.subject_id, caseId: row.case_id })
  const expected = Number(input.expectedRevision)
  if (!Number.isSafeInteger(expected) || expected !== Number(row.revision)) {
    throw Object.assign(new Error('财产线索已被修改，请刷新后重试'), { code: 'revision_conflict', status: 409 })
  }
  // 只删除本线索行与附件链接，保留原始证据/材料及其他线索引用
  const res = db.prepare('DELETE FROM property_clues WHERE id = ? AND revision = ?').run(id, expected)
  if (Number(res.changes) !== 1) throw Object.assign(new Error('并发冲突'), { code: 'revision_conflict', status: 409 })
  return { ok: true, deleted: true, id }
}

export function attachClueEvidence(ctxDeps, input = {}) {
  const { db, cases, clients } = ctxDeps
  ensurePropertyCluesTable(db)
  const id = String(input.id || input.clueId || '').trim()
  const row = db.prepare('SELECT * FROM property_clues WHERE id = ?').get(id)
  if (!row) throw Object.assign(new Error('财产线索不存在'), { code: 'not_found', status: 404 })
  assertClueWritable(db, cases, clients, { subjectKind: row.subject_kind, subjectId: row.subject_id, caseId: row.case_id })
  const evidenceId = String(input.evidenceId || '').trim()
  if (!evidenceId) throw Object.assign(new Error('缺少 evidenceId'), { code: 'invalid_request', status: 400 })
  let stagedFile = ''
  try {
    if (input.stageDir && input.content !== undefined) {
      mkdirSync(input.stageDir, { recursive: true })
      stagedFile = join(input.stageDir, `clue-${randomUUID().slice(0, 8)}.tmp`)
      writeFileSync(stagedFile, String(input.content))
    }
    if (input.forceFailAfterStage === true) {
      throw Object.assign(new Error('模拟附件 DB 提交失败'), { code: 'attachment_db_failed', status: 500 })
    }
    db.exec('BEGIN IMMEDIATE')
    try {
      const fresh = db.prepare('SELECT * FROM property_clues WHERE id = ?').get(id)
      const list = JSON.parse(fresh.attachments_json || '[]')
      const exists = list.some((a) => a && a.evidenceId === evidenceId)
      if (!exists) {
        list.push({
          evidenceId,
          name: String(input.name || evidenceId),
          attachedAt: new Date().toISOString(),
        })
        db.prepare('UPDATE property_clues SET attachments_json = ?, revision = revision + 1, updated_at = ? WHERE id = ?')
          .run(JSON.stringify(list), Date.now(), id)
      }
      db.exec('COMMIT')
      return { ok: true, deduplicated: exists, clue: projectClue(db.prepare('SELECT * FROM property_clues WHERE id = ?').get(id)) }
    } catch (dbErr) {
      try { db.exec('ROLLBACK') } catch {}
      throw dbErr
    }
  } catch (err) {
    if (stagedFile && existsSync(stagedFile)) {
      try { unlinkSync(stagedFile) } catch {}
    }
    throw err
  }
}

export function mountPropertyClues(ctx, ctxDeps) {
  const { db, apiRoute, json } = ctxDeps
  ensurePropertyCluesTable(db)
  const wrap = (handler) => async (req) => {
    try { return json(await handler(req)) } catch (e) {
      return json({ ok: false, code: e?.code || 'clue_error', message: e?.message || String(e) }, e?.status || 500)
    }
  }
  apiRoute('/parties/clues', ['GET', 'HEAD'], wrap(async (req) => {
    const q = new URL(req.url).searchParams
    const sk = q.get('subjectKind') || ''
    const sid = q.get('subjectId') || ''
    const cid = q.get('caseId') || ''
    let rows
    if (sk && sid) {
      rows = db.prepare('SELECT * FROM property_clues WHERE subject_kind = ? AND subject_id = ? ORDER BY created_at ASC, id ASC').all(sk, sid)
    } else if (cid) {
      rows = db.prepare('SELECT * FROM property_clues WHERE case_id = ? ORDER BY created_at ASC, id ASC').all(cid)
    } else {
      rows = db.prepare('SELECT * FROM property_clues ORDER BY created_at ASC, id ASC').all()
    }
    return { ok: true, clues: rows.map(projectClue), templates: CLUE_TEMPLATES }
  }))
  apiRoute('/parties/clues/create', ['POST'], wrap(async (req) => createPropertyClue(ctxDeps, await req.json().catch(() => ({})))))
  apiRoute('/parties/clues/update', ['POST'], wrap(async (req) => updatePropertyClue(ctxDeps, await req.json().catch(() => ({})))))
  apiRoute('/parties/clues/delete', ['POST'], wrap(async (req) => deletePropertyClue(ctxDeps, await req.json().catch(() => ({})))))
  apiRoute('/parties/clues/attach', ['POST'], wrap(async (req) => attachClueEvidence(ctxDeps, await req.json().catch(() => ({})))))
  apiRoute('/parties/clues/detach', ['POST'], wrap(async (req) => {
    const body = await req.json().catch(() => ({}))
    const id = String(body.id || body.clueId || '').trim()
    const evidenceId = String(body.evidenceId || '').trim()
    const row = db.prepare('SELECT * FROM property_clues WHERE id = ?').get(id)
    if (!row) throw Object.assign(new Error('财产线索不存在'), { code: 'not_found', status: 404 })
    assertClueWritable(db, ctxDeps.cases, ctxDeps.clients, { subjectKind: row.subject_kind, subjectId: row.subject_id, caseId: row.case_id })
    const list = JSON.parse(row.attachments_json || '[]').filter((a) => a && a.evidenceId !== evidenceId)
    db.prepare('UPDATE property_clues SET attachments_json = ?, revision = revision + 1, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(list), Date.now(), id)
    return { ok: true, clue: projectClue(db.prepare('SELECT * FROM property_clues WHERE id = ?').get(id)) }
  }))
}

