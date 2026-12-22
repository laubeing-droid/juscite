/** Full profiles extend client; case links extend case_parties. Names never merge identities.
 * 来源：产品仓 juscite plugins/dsh-engine/cases/contacts.js（absorb 副本基线，自家代码 modify_existing）；
 * P13-W18 改了什么：新增 POST /clients/parse-preview（文本解析预览，纯函数不落库）与
 * POST /clients/email-check（邮箱归一化重复提示）两个 route，及内部纯函数
 * parsePartyBlocks/idTypeOf/entityTypeOf/normalizeEmailHint/usedByOtherEmail；不改 export/CSV 与筛选逻辑。
 * P11-W56 改了什么（A0545）：新增导出 setExternalId/migrateContacts（运维 CLI 用的事务迁移面）
 * 与 client 表 archived/external_ids_json 补列、client_merges ID 映射表；不改既有 route 行为。
 */
import {NamedApiError} from './index.js'
import {CLIENT_PROFILE_FIELDS,ROLE_LABEL,ROLES} from './registry.js'
const invalid=message=>new NamedApiError('validation_error',message,400)
export function mountContacts(ctx,{cases,clients}) {
  const missing=()=>new NamedApiError('not_found','当事人档案不存在',404)
  const {access}=cases
  async function scope(request,permission='view'){
    const query=new URL(request.url).searchParams
    if(query.getAll('caseId').length>1||query.getAll('id').length>1)throw invalid('请只指定一个案件和主体')
    const id=query.get('caseId')
    if(id===null&&!access.team)return null
    const state=access.state(),actor=state.actor
    let ids
    if(id!==null){
      await access.must(id,permission)
      ids=new Set([id])
    }else{
      ids=await access.visibleCaseIds(actor)
      if(permission==='export')for(const key of ids)if(!await access.canAccessCase(actor,key,'export'))ids.delete(key)
    }
    state.visible=ids
    const parties=cases.db.prepare("SELECT DISTINCT case_id,client_id FROM case_parties WHERE client_id<>''").all()
    return {ids,clients:new Set(parties.filter(r=>ids.has(r.case_id)).map(r=>r.client_id))}
  }
  const get=id=>{const row=clients.get(String(id??''));if(!row)throw new NamedApiError('not_found','当事人档案不存在',404);return row}
  const list=(query,allowed)=>{
    const id=query.get('id')
    if(id!==null&&(!id||allowed&&!allowed.clients.has(id)||!clients.get(id)))throw missing()
    const q=(query.get('q')||'').toLocaleLowerCase(),category=query.get('category')||'',entity=query.get('entityType')||''
    for(const [key,value]of [['category',category],['entityType',entity]])if(value&&!Object.hasOwn(CLIENT_PROFILE_FIELDS.find(field=>field.key===key).options,value))throw invalid('档案筛选条件无效')
    return clients.db.prepare('SELECT id FROM client ORDER BY updated_at DESC,id').all().filter(row=>(id===null||id===row.id)&&(!allowed||allowed.clients.has(row.id))).map(row=>get(row.id)).filter(row=>(!category||(row.profile.category||'unknown')===category)&&(!entity||(row.profile.entityType||'unknown')===entity)&&(!q||[row.name,row.contact,row.note,...Object.values(row.profile)].some(value=>String(value||'').toLocaleLowerCase().includes(q))))
  }
  const detail=(id,allowed)=>{
    if(!id||allowed&&!allowed.clients.has(id))throw missing()
    const client=get(id),parties=cases.db.prepare('SELECT id,case_id,role,name FROM case_parties WHERE client_id=? ORDER BY created_at,id').all(client.id)
    const linked=parties.filter(p=>!allowed||allowed.ids.has(p.case_id)).map(party=>({partyId:party.id,role:party.role,nameAtRegistration:party.name,case:cases.get(party.case_id)}))
    const known=new Set(linked.map(row=>row.case?.id)),legacy=allowed?[]:cases.db.prepare(`SELECT DISTINCT c.id FROM cases c LEFT JOIN case_parties p ON p.case_id=c.id WHERE c.party=? OR (p.name=? AND p.client_id='') OR p.client_name=?`).all(client.name,client.name,client.name).filter(row=>!known.has(row.id)).map(row=>({case:cases.get(row.id),identityStatus:'UNKNOWN',basis:'仅历史名称匹配，未确认与此主体相同，不自动归入已关联案件'}))
    const histories=[]
    for(const [table,route,kind,date]of [['leads','case-leads','案源','registered_on'],['consultations','case-consultations','咨询','consulted_on'],['nonlit_projects','case-nonlit','非诉项目','started_on']]){
      if(!cases.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table))continue
      for(const row of cases.db.prepare(`SELECT * FROM ${table} WHERE client_id=? ORDER BY created_at DESC,id`).all(client.id))if(!allowed||allowed.ids.has(row.case_id))histories.push({id:row.id,title:row.title,kind,route,date:row[date],status:row.status,caseId:row.case_id})
    }
    return {client,links:linked,legacyCandidates:legacy,history:histories}
  }
  const route=(path,methods,handler)=>ctx.effect(()=>ctx.connection.fetch.register({path:'/api/juscite-cases/clients/'+path,methods,requestBody:'buffered',async fetch(request){
    try{if(request.signal.aborted)throw invalid('操作已取消，未保存');return Response.json({ok:true,...await access.asActor(request.signal,()=>handler(request))},{headers:{'cache-control':'no-store'}})}catch(error){return Response.json({ok:false,code:error.code||'internal_error',message:error.message},{status:error.status||500})}
  }}))
  route('meta',['GET','HEAD'],()=>({fields:CLIENT_PROFILE_FIELDS,roles:ROLE_LABEL}))
  route('profiles',['GET','HEAD'],async request=>{
    const q=new URL(request.url).searchParams,records=list(q,await scope(request)),page=Number(q.get('page')||1),pageSize=Number(q.get('pageSize')||50)
    if(!Number.isSafeInteger(page)||page<1||!Number.isSafeInteger(pageSize)||pageSize<1||pageSize>200)throw invalid('档案页码或每页数量无效')
    return{records:records.slice((page-1)*pageSize,page*pageSize),total:records.length,page,pageSize}
  })
  route('profile',['GET','HEAD'],async request=>detail(new URL(request.url).searchParams.get('id'),await scope(request)))
  route('link',['POST'],async request=>{
    let input;try{input=await request.json()}catch(error){if(error instanceof SyntaxError)throw invalid('JSON请求格式错误');throw error}
    if(!input||typeof input!=='object'||Array.isArray(input)||typeof input.clientId!=='string'||typeof input.caseId!=='string')throw invalid('关联须提供主体ID和案件ID')
    if(access.team){
      const permitted=await scope(request)
      if(!permitted.clients.has(input.clientId))throw missing()
      await access.must(input.caseId,'edit')
    }
    const client=get(input?.clientId),caseRow=cases.get(input?.caseId)
    if(!caseRow)throw invalid('关联案件不存在')
    if(!ROLES.includes(input.role))throw invalid('案件当事人身份无效')
    cases.db.exec('BEGIN IMMEDIATE')
    try{
      const prior=cases.listParties(caseRow.id).find(party=>party.clientId===client.id&&party.role===input.role)
      const party=prior||cases.addParty({caseId:caseRow.id,clientId:client.id,name:client.name,role:input.role,clientName:input.role==='CLIENT'?client.name:undefined})
      if(!prior)cases.appendAudit('client.case.link',party.id,{clientId:client.id,caseId:caseRow.id,role:party.role})
      const result={...detail(client.id,access.team?{ids:new Set([caseRow.id]),clients:new Set([client.id])}:null),party,created:!prior};cases.db.exec('COMMIT');return result
    }catch(error){cases.db.exec('ROLLBACK');throw error}
  })
  route('export',['GET','HEAD'],async request=>{
    const q=new URL(request.url).searchParams,format=q.get('format')||'csv',records=list(q,await scope(request,'export'))
    if(!['csv','json'].includes(format))throw invalid('导出格式须为csv或json')
    const header=['主体ID','姓名或名称','其他联系方式','备注',...CLIENT_PROFILE_FIELDS.map(field=>field.label),'版本','创建时间','更新时间']
    const cell=value=>{let text=String(value??'');if(/^[=+\-@\t\r]/.test(text))text="'"+text;return '"'+text.replaceAll('"','""')+'"'}
    const body=format==='json'?JSON.stringify(records,null,2):'\ufeff'+[header,...records.map(row=>[row.id,row.name,row.contact,row.note,...CLIENT_PROFILE_FIELDS.map(field=>row.profile[field.key]??''),row.revision,new Date(row.createdAt).toISOString(),new Date(row.updatedAt).toISOString()])].map(row=>row.map(cell).join(',')).join('\r\n')
    return{filename:'当事人档案.'+format,contentType:format==='csv'?'text/csv;charset=utf-8':'application/json;charset=utf-8',base64:Buffer.from(body,'utf8').toString('base64'),count:records.length,format}
  })
  // P12-W11（A0351）：案件工作人员联系方式跨案聚合检索（两批 SQL + 可选隔离过滤；查询批次数恒 ≤3，不随行数增长）。
  // 来源语义：element-templatesHybridSystem contact_service.py:136 search_contacts_public 两批查询（只引用设计，未复制源码）。
  const crossCaseSearch=(rawQuery,allowed,isolatedCaseIds=[])=>{
    const q=String(rawQuery??'').trim()
    if(!q)return{groups:[],total:0,queryCount:0,scope:'visible_non_trash_non_archived'}
    const escaped=q.replace(/\\/g,'\\\\').replace(/%/g,'\\%').replace(/_/g,'\\_')
    const like='%'+escaped+'%'
    const isolated=new Set(Array.isArray(isolatedCaseIds)?isolatedCaseIds.map(String).filter(Boolean):[])
    const filters=["c.deleted_at=''", "c.lifecycle<>'trash'", "c.case_status<>'archived'", "p.name LIKE ? ESCAPE '\\'"]
    const params=[like]
    if(allowed){
      const allowIds=[...allowed.ids].filter(id=>!isolated.has(id))
      if(!allowIds.length)return{groups:[],total:0,queryCount:0,scope:'acl_and_non_isolated'}
      filters.push(`c.id IN (${allowIds.map(()=>'?').join(',')})`)
      params.push(...allowIds)
    }else if(isolated.size){
      const isoIds=[...isolated]
      filters.push(`c.id NOT IN (${isoIds.map(()=>'?').join(',')})`)
      params.push(...isoIds)
    }
    const whereSql=filters.join(' AND ')
    const agencyExpr="COALESCE(NULLIF(c.court,''),p.role)"
    let queryCount=0
    // 批 1：按 (机关, 角色, 姓名) 聚合出现次数、去重 caseIds、每组最新登记 rowid。
    const aggRows=cases.db.prepare(
      `SELECT ${agencyExpr} AS agency, p.role AS role, p.name AS name, COUNT(*) AS n, GROUP_CONCAT(DISTINCT p.case_id) AS caseIds, MAX(p.rowid) AS latestRowId FROM case_parties p JOIN cases c ON c.id=p.case_id WHERE ${whereSql} GROUP BY ${agencyExpr}, p.role, p.name ORDER BY n DESC, p.name ASC, agency ASC`
    ).all(...params)
    queryCount++
    if(!aggRows.length)return{groups:[],total:0,queryCount,scope:isolated.size?'non_trash_non_archived_non_isolated':'non_trash_non_archived'}
    // 批 2：按组取最新当事人记录详情（含 sourceCaseId / sourcePartyId / client_id）。
    const latestIds=aggRows.map(r=>Number(r.latestRowId)).filter(Number.isSafeInteger)
    const latestRows=cases.db.prepare(
      `SELECT p.rowid AS rid, p.id AS partyId, p.case_id AS caseId, p.client_id AS clientId, p.client_name AS clientName FROM case_parties p WHERE p.rowid IN (${latestIds.map(()=>'?').join(',')})`
    ).all(...latestIds)
    queryCount++
    const latestByRid=new Map(latestRows.map(r=>[Number(r.rid),r]))
    // 批 3（按需）：批量读取已关联 client 的 contact 字段，避免 N+1。
    const clientIds=[...new Set(latestRows.map(r=>String(r.clientId||'')).filter(Boolean))]
    const contactByClient=new Map()
    if(clientIds.length){
      const cRows=clients.db.prepare(
        `SELECT id, contact, profile_json FROM client WHERE id IN (${clientIds.map(()=>'?').join(',')})`
      ).all(...clientIds)
      queryCount++
      for(const cr of cRows){
        let phone=''
        try{phone=String(JSON.parse(cr.profile_json||'{}').phone||'')}catch{phone=''}
        contactByClient.set(cr.id,String(cr.contact||phone||''))
      }
    }
    const groups=aggRows.map(row=>{
      const latest=latestByRid.get(Number(row.latestRowId))||{}
      const caseIds=String(row.caseIds||'').split(',').filter(Boolean)
      return{
        agency:row.agency,
        role:row.role,
        name:row.name,
        count:Number(row.n),
        caseIds,
        latest:{
          contact:latest.clientId?(contactByClient.get(latest.clientId)||''):'',
          sourceCaseId:latest.caseId||caseIds[0]||'',
          sourcePartyId:latest.partyId||'',
        },
      }
    })
    return{groups,total:groups.length,queryCount,scope:isolated.size?'non_trash_non_archived_non_isolated':'non_trash_non_archived'}
  }
  route('cross-case-search',['GET','HEAD'],async request=>{
    const params=new URL(request.url).searchParams
    const q=params.get('q')||''
    const isolated=params.getAll('isolatedCaseId').flatMap(v=>v.split(',')).map(v=>v.trim()).filter(Boolean)
    return crossCaseSearch(q,await scope(request),isolated)
  })
  // P13-W18（K0177）文本解析预览：纯函数、不落库、不调模型；残缺字段不补造不猜测。
  const parsePartyBlocks=text=>String(text).split(/\n\s*\n/).map(block=>block.trim()).filter(Boolean).map(block=>{
    const fields={}
    for(const line of block.split(/\r?\n/)){
      const match=/^(姓名|名称|电话|证件号|地址)\s*[:：]\s*(.*)$/.exec(line.trim())
      if(!match)continue
      const key={姓名:'name',名称:'name',电话:'phone',证件号:'idNumber',地址:'address'}[match[1]]
      if(fields[key]===undefined||fields[key]==='')fields[key]=match[2].trim()
    }
    return{block,fields}
  })
  const idTypeOf=value=>{
    if(/^\d{17}[\dXx]$/.test(value)||/^\d{18}$/.test(value)||/^\d{15}$/.test(value))return'id_number'
    if(/^\d{15}[0-9A-Z]{2}$/.test(value)||/^[0-9A-HJ-NPQRTUWXY]{2}\d{6}[0-9A-HJ-NPQRTUWXY]{10}$/.test(value))return'credit_code'
    return''
  }
  const entityTypeOf=name=>/公司|合伙|厂|中心|事务所/.test(name)?'organization':/公民|个人|自然人/.test(name)?'person':'unknown'
  route('parse-preview',['POST'],async request=>{
    let input;try{input=await request.json()}catch(error){if(error instanceof SyntaxError)throw invalid('JSON请求格式错误');throw error}
    if(!input||typeof input!=='object'||typeof input.text!=='string'||!input.text.trim()||input.text.length>20000)throw invalid('解析文本须为不超过20000字符的文本')
    const candidates=[],unparsed=[]
    for(const {block,fields} of parsePartyBlocks(input.text)){
      if(fields.name===undefined){unparsed.push(block);continue}
      const idNumber=fields.idNumber||''
      candidates.push({name:fields.name,phone:fields.phone||'',idNumber,idType:idNumber?idTypeOf(idNumber):'',address:fields.address||'',entityType:entityTypeOf(fields.name)})
    }
    return{candidates,unparsed,count:candidates.length}
  })
  // P13-W18（C101 保留薄行为）邮箱重复提示：仅去首尾空白+统一小写，不去点、不把邮箱当主体 ID。
  const normalizeEmailHint=value=>{const text=String(value||'').trim().toLowerCase();return text.includes('@')?text:''}
  const usedByOtherEmail=(normalized,excludeId,allowed)=>{
    if(!normalized)return null
    return clients.db.prepare('SELECT id,name,contact FROM client').all().filter(row=>!allowed||allowed.clients.has(row.id)).map(row=>normalizeEmailHint(row.contact)===normalized&&row.id!==excludeId?{id:row.id,name:row.name}:null).find(Boolean)||null
  }
  route('email-check',['POST'],async request=>{
    let input;try{input=await request.json()}catch(error){if(error instanceof SyntaxError)throw invalid('JSON请求格式错误');throw error}
    if(!input||typeof input!=='object'||typeof input.contact!=='string')throw invalid('联系方式须为文本')
    if(input.excludeId!==undefined&&input.excludeId!==null&&typeof input.excludeId!=='string')throw invalid('主体ID须为文本')
    const normalized=normalizeEmailHint(input.contact)
    return{normalized,duplicate:usedByOtherEmail(normalized,input.excludeId,await scope(request))}
  })
  // P12-W52（A0361）：联系人批量导入（单批事务、中文/英文表头映射后提交、忽略伪 tenantId、逐行 created/updated/skipped/error）。
  route('contacts/batch',['POST'],async request=>{
    let input;try{input=await request.json()}catch(error){if(error instanceof SyntaxError)throw invalid('JSON请求格式错误');throw error}
    const rows=Array.isArray(input?.rows)?input.rows:null
    if(!rows)throw invalid('批量导入须提供 rows 数组')
    const emailRe=/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
    const results=[]
    let created=0,updated=0,skipped=0,errorCount=0
    const seenEmailsInBatch=new Set()
    const existingEmails=new Set()
    for(const r of clients.db.prepare('SELECT id, contact, profile_json FROM client').all()){
      const cMail=normalizeEmailHint(r.contact)
      if(cMail)existingEmails.add(cMail)
      try{
        const pMail=normalizeEmailHint(JSON.parse(r.profile_json||'{}').email)
        if(pMail)existingEmails.add(pMail)
      }catch{}
    }
    const db=clients.db
    const tx=!db.isTransaction
    if(tx)db.exec('BEGIN IMMEDIATE')
    try{
      for(let i=0;i<rows.length;i++){
        const raw=rows[i]||{}
        const rowNo=Number.isSafeInteger(raw.rowNo)?raw.rowNo:i+1
        // 严禁信任客户端传入的任何 tenantId / orgId 字段
        const action=['create','update','skip'].includes(raw.action)?raw.action:'create'
        if(action==='skip'){
          skipped++;results.push({rowNo,status:'skipped'});continue
        }
        const name=String(raw.name??'').trim()
        const email=String(raw.email??'').trim()
        const phone=String(raw.phone??'').trim()
        const org=String(raw.org??raw.organization??'').trim()
        const title=String(raw.title??raw.position??'').trim()
        if(!name){errorCount++;results.push({rowNo,status:'error',field:'name',error:'姓名必填'});continue}
        if(email&&!emailRe.test(email)){errorCount++;results.push({rowNo,status:'error',field:'email',error:'邮箱格式无效'});continue}
        const normEmail=email.toLowerCase()
        if(action==='update'){
          if(!raw.clientId||!Number.isSafeInteger(raw.expectedRevision)){
            errorCount++;results.push({rowNo,status:'error',field:'clientId',error:'更新需提供 clientId 与 expectedRevision'});continue
          }
          try{
            const up=clients.update(String(raw.clientId),{name,contact:email||phone||null,profile:{email,phone,organization:org,position:title}},raw.expectedRevision)
            if(!up){errorCount++;results.push({rowNo,status:'error',field:'clientId',error:'主体不存在'});continue}
            updated++;results.push({rowNo,status:'updated',id:up.id})
          }catch(e){errorCount++;results.push({rowNo,status:'error',field:'revision',error:e.message})}
          continue
        }
        if(normEmail&&(existingEmails.has(normEmail)||seenEmailsInBatch.has(normEmail))){
          errorCount++;results.push({rowNo,status:'error',field:'email',error:`重复邮箱：${email}`});continue
        }
        const rec=clients.create({name,contact:email||phone||null,profile:{email,phone,organization:org,position:title}})
        if(normEmail)seenEmailsInBatch.add(normEmail)
        created++;results.push({rowNo,status:'created',id:rec.id})
      }
      if(tx)db.exec('COMMIT')
    }catch(err){
      if(tx&&db.isTransaction){try{db.exec('ROLLBACK')}catch{}}
      return{results:rows.map((r,i)=>({rowNo:Number.isSafeInteger(r?.rowNo)?r.rowNo:i+1,status:'error',error:'batch_rolled_back'})),created:0,updated:0,skipped:0,error:rows.length,rolledBack:true}
    }
    cases.appendAudit?.('clients.batch-import',null,{counts:{created,updated,skipped,error:errorCount},total:rows.length})
    return{results,created,updated,skipped,error:errorCount,total:rows.length}
  })
  ensureContactMigrationColumns(clients.db)
}

/* ── P11-W56（A0545）联系人运维迁移面（供 workspace/cli.mjs 调用；本插件 route 不挂）。
 * 语义（施工单第三节）：预览返回受影响案件数/外部 ID 冲突清单；执行保 role 与登记来源、
 * 外部 ID 同系统不同值整批拒绝不改；成功后旧联系人软合并（archived=1）并保留 ID 映射表；
 * 重试幂等（已迁移项跳过）。迁移原子性跨两库：ATTACH 案件登记库后同一 BEGIN IMMEDIATE。 ── */

const CONTACT_EXT_SYSTEM_MAX = 64
const CONTACT_EXT_VALUE_MAX = 256

/** client 表补列与映射表（幂等；沿 PRAGMA table_info + ALTER 迁移法）。 */
export function ensureContactMigrationColumns(db){
  const columns=new Set(db.prepare('PRAGMA table_info(client)').all().map(row=>row.name))
  if(!columns.has('archived'))db.exec('ALTER TABLE client ADD COLUMN archived INTEGER NOT NULL DEFAULT 0')
  if(!columns.has('external_ids_json'))db.exec("ALTER TABLE client ADD COLUMN external_ids_json TEXT NOT NULL DEFAULT '{}'")
  db.exec(`CREATE TABLE IF NOT EXISTS client_merges(
    from_id TEXT PRIMARY KEY,
    to_id TEXT NOT NULL,
    merged_at INTEGER NOT NULL)`)
}

const extIdsOf=row=>{try{return JSON.parse(row.external_ids_json||'{}')}catch{return {}}}
const contactRow=(db,id)=>db.prepare('SELECT * FROM client WHERE id=?').get(String(id??''))

/** 给联系人登记一个外部系统 ID（court-directory contactextid 语义：system 名 + 外部值）。
 * 同系统同值被其他在册联系人占用 → 整批不改（409）。db=当事人档案库连接。 */
export function setExternalId(db,input){
  ensureContactMigrationColumns(db)
  const system=String(input?.system??'').trim(),value=String(input?.value??'').trim()
  if(!/^[\w.-]{1,64}$/.test(system))throw new NamedApiError('validation_error','外部系统名无效（字母数字._-，≤64）',400)
  if(!value||value.length>CONTACT_EXT_VALUE_MAX)throw new NamedApiError('validation_error','外部 ID 须为非空文本（≤256）',400)
  if(!Number.isSafeInteger(input?.expectedRevision)||input.expectedRevision<1)throw new NamedApiError('validation_error','修改须携带 expectedRevision',400)
  const from=contactRow(db,input?.contactId)
  if(!from)throw new NamedApiError('not_found','当事人档案不存在',404)
  if(from.archived)throw new NamedApiError('contact_archived','该联系人已合并归档，外部 ID 请登记到承接联系人',409)
  const clash=db.prepare('SELECT id,name,external_ids_json FROM client WHERE id<>? AND archived=0').all(from.id)
    .find(row=>extIdsOf(row)[system]===value)
  if(clash)throw new NamedApiError('external_id_conflict','外部 ID 已被其他联系人占用，未修改',409,{system,value,existing:{id:clash.id,name:clash.name}})
  db.exec('BEGIN IMMEDIATE')
  try{
    if(from.revision!==input.expectedRevision)throw new NamedApiError('revision_conflict','当事人档案已被另一窗口修改，请刷新核对',409)
    const ids=extIdsOf(from)
    if(ids[system]===value){db.exec('COMMIT');return{contactId:from.id,system,value,unchanged:true}}
    ids[system]=value
    db.prepare('UPDATE client SET external_ids_json=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?')
      .run(JSON.stringify(ids),Date.now(),from.id,input.expectedRevision)
    db.exec('COMMIT')
    return{contactId:from.id,system,value,unchanged:false}
  }catch(error){db.exec('ROLLBACK');throw error}
}

/** 联系人事务迁移（A0545 contact-migrate）。
 * db=当事人档案库连接（client 表）；input={fromContactId,toContactId,expectedRevision,
 * partiesDb,execute}；partiesDb=案件登记库文件路径（case_parties 所在，ATTACH 同事务）。
 * 默认预览（execute!==true 只读返回）；execute=true 才写。 */
export function migrateContacts(db,input){
  ensureContactMigrationColumns(db)
  const fromId=String(input?.fromContactId??''),toId=String(input?.toContactId??'')
  if(!fromId||!toId)throw new NamedApiError('validation_error','迁移须提供 fromContactId 与 toContactId',400)
  if(fromId===toId)throw new NamedApiError('validation_error','迁移两端不能是同一联系人',400)
  const from=contactRow(db,fromId),to=contactRow(db,toId)
  if(!from||!to)throw new NamedApiError('not_found','当事人档案不存在',404)
  if(!Number.isSafeInteger(input?.expectedRevision)||input.expectedRevision<1)throw new NamedApiError('validation_error','迁移须携带承接方的 expectedRevision',400)
  if(typeof input?.partiesDb!=='string'||!input.partiesDb.trim())throw new NamedApiError('validation_error','迁移须提供案件登记库路径 partiesDb',400)
  const execute=input.execute===true
  const fromIds=extIdsOf(from),toIds=extIdsOf(to)
  const mergedBefore=db.prepare('SELECT * FROM client_merges WHERE from_id=?').get(fromId)
  // 外部 ID 冲突清单：同系统两端都有且值不同；或该值已被第三方在册联系人占用。
  const conflicts=[]
  for(const system of new Set([...Object.keys(fromIds),...Object.keys(toIds)])){
    if(fromIds[system]!==undefined&&toIds[system]!==undefined&&fromIds[system]!==toIds[system])
      conflicts.push({system,from:fromIds[system],to:toIds[system],reason:'同系统两端值不同'})
    else if(fromIds[system]!==undefined&&toIds[system]===undefined){
      const clash=db.prepare('SELECT id,name,external_ids_json FROM client WHERE id<>? AND id<>? AND archived=0').all(fromId,toId)
        .find(row=>extIdsOf(row)[system]===fromIds[system])
      if(clash)conflicts.push({system,value:fromIds[system],reason:'外部 ID 已被其他联系人占用',existing:{id:clash.id,name:clash.name}})
    }
  }
  const attached=input.partiesDb.replaceAll("'","''")
  db.exec(`ATTACH DATABASE '${attached}' AS casebook`)
  try{
    db.exec('BEGIN IMMEDIATE')
    try{
      const parties=db.prepare('SELECT id,case_id,role,name,client_name FROM casebook.case_parties WHERE client_id=? ORDER BY created_at,id').all(fromId)
      const result={
        from:{id:from.id,name:from.name,archived:!!from.archived},to:{id:to.id,name:to.name,revision:to.revision},
        affectedCases:[...new Set(parties.map(row=>row.case_id))],affectedParties:parties.map(row=>({partyId:row.id,caseId:row.case_id,role:row.role,nameAtRegistration:row.name})),
        externalIdConflicts:conflicts,externalIdsMerged:conflicts.length?[]:fromIds,
      }
      if(mergedBefore||from.archived){
        result.migrated=false;result.already=true;result.mergedAt=mergedBefore?.merged_at??null
        db.exec('COMMIT');return result
      }
      if(to.revision!==input.expectedRevision)throw new NamedApiError('revision_conflict','承接联系人已被另一窗口修改，请刷新核对',409)
      if(conflicts.length&&execute)throw new NamedApiError('external_id_conflict','外部 ID 冲突，整批拒绝不改',409,{conflicts})
      if(!execute){db.exec('COMMIT');result.migrated=false;result.preview=true;return result}
      for(const party of parties){
        db.prepare(`UPDATE casebook.case_parties SET client_id=?,client_name=CASE WHEN client_name IS ? THEN ? ELSE client_name END WHERE id=? AND case_id=?`)
          .run(toId,from.name,to.name,party.id,party.case_id)
      }
      db.prepare('UPDATE client SET external_ids_json=?,revision=revision+1,updated_at=? WHERE id=?')
        .run(JSON.stringify(conflicts.length?toIds:{...toIds,...fromIds}),Date.now(),toId)
      db.prepare('UPDATE client SET archived=1,updated_at=? WHERE id=?').run(Date.now(),fromId)
      db.prepare('INSERT INTO client_merges(from_id,to_id,merged_at) VALUES(?,?,?)').run(fromId,toId,Date.now())
      result.migrated=true
      db.exec('COMMIT')
      return result
    }catch(error){db.exec('ROLLBACK');throw error}
  }finally{
    try{db.exec('DETACH DATABASE casebook')}catch{/* 已在异常路径回滚后仍需摘除 */}
  }
}
