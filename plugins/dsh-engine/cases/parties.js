import {createHash, randomUUID} from 'node:crypto'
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

export function mountParties(ctx,{db,apiRoute,json,cases,clients,access}){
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
}

