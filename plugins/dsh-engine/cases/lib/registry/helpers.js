/** Registry row mappers, manifest/folder helpers, client profile validator, and safe-id helpers. */
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, parse as parsePath, relative, resolve, sep } from 'node:path'
import { NamedApiError } from '../shared.js'
import { CASE_COLUMNS } from '../../workbench.js'

export const CASE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

/** 案件文件区四子目录（ensureCaseDir 与 createFromFolder 扫描 skipDirs 共用）。 */
export const CASE_DIR_SUBDIRS = ['documents', 'evidence', 'notes', 'outputs']

// ---------------------------------------------------------------------------
// P03-W13（A0587）案件盘上工作区元数据：case.yaml 首次生成与显式导出、AGENTS.md
// 产品块（四目录说明）首次生成。母本 ResearchRef dist-electron/workspace.js 的
// buildCaseYaml/buildAgentsMd 只取「首次生成与导出模板」职责（原默认覆盖语义不搬）；
// 标量值统一 JSON.stringify（JSON 字符串=合法 YAML 标量：冒号/多行/中文/引号不破坏
// YAML，ID/案件库仍是唯一事实源，yaml 是便携快照）。已有文件一律不覆盖手工内容；
// 显式 exportCaseMeta 才刷新 case.yaml。登记见 plugins/dsh-engine/PROVENANCE.md 本包节。
// ---------------------------------------------------------------------------

/** 按 cases 主档字段组装 case.yaml 文本（闭集字段；未登记写空串，值=JSON 字符串标量）。 */
export function caseYamlText(meta) {
  const fields = [
    ['id', meta.id ?? ''],
    ['title', meta.title ?? ''],
    ['case_no', meta.caseNo ?? ''],
    ['party', meta.party ?? ''],
    ['owner', meta.owner ?? ''],
    ['stage', meta.stage ?? ''],
  ]
  return `${fields.map(([key, value]) => `${key}: ${JSON.stringify(String(value ?? ''))}`).join('\n')}\n`
}

/** AGENTS.md 初始内容：产品块=四目录约定 + 『## 待办』标记块（与 butler
 * syncCaseWorkspaceTodos 的 owned-block 边界一致；正文其余部分留给用户）。 */
export function agentsMdText(title) {
  return `# ${title}\n\n## 工作区约定\n\n- documents/ 存放成文文书（docx/pdf 导出物）\n- evidence/ 存放证据材料原件副本\n- notes/ 存放 AI 与律师的工作笔记（Markdown）\n- outputs/ 存放智能体产出（分析、检索报告等）\n\n## 待办\n\n- （暂无待办）\n`
}

/**
 * 目录首次创建时生成 case.yaml / AGENTS.md；已存在文件不覆盖（手工内容不动）。
 * @param {string} caseDir - 案件文件区目录（绝对路径）。
 * @param {{ id?: string, title?: string, caseNo?: string, party?: string, owner?: string, stage?: string }} meta
 * @returns {{ caseYamlPath: string, agentsMdPath: string, created: string[] }}
 */
export function ensureCaseMeta(caseDir, meta = {}) {
  const caseYamlPath = join(caseDir, 'case.yaml')
  const agentsMdPath = join(caseDir, 'AGENTS.md')
  const created = []
  if (!existsSync(caseYamlPath)) {
    writeFileSync(caseYamlPath, caseYamlText(meta), 'utf8')
    created.push('case.yaml')
  }
  if (!existsSync(agentsMdPath)) {
    writeFileSync(agentsMdPath, agentsMdText(meta.title ?? ''), 'utf8')
    created.push('AGENTS.md')
  }
  return { caseYamlPath, agentsMdPath, created }
}

/** 显式导出：无条件用当前主档字段刷新 case.yaml（AGENTS.md 不动——手工内容保护）。 */
export function exportCaseMeta(caseDir, meta = {}) {
  const caseYamlPath = join(caseDir, 'case.yaml')
  writeFileSync(caseYamlPath, caseYamlText(meta), 'utf8')
  return { ok: true, caseYamlPath }
}

/** 原 PARSEABLE_EXTS：可解析文档扩展名白名单。 */
export const PARSEABLE_EXTS = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'txt']

/** 原 MAX_FILES / MAX_FILE_BYTES：扫描上限（超出具名 warning 不抛）。 */
export const IMPORT_MAX_FILES = 100
export const IMPORT_MAX_FILE_BYTES = 20 * 1024 * 1024

export const SHA256_RE = /^[0-9a-f]{64}$/

/** manifest sources 闭字段校验（恰四键，越界 400 具名；返回深拷贝）。 */
export function validateManifestSources(sources) {
  if (!Array.isArray(sources) || sources.length === 0) {
    throw new NamedApiError('validation_error', 'manifest needs a non-empty sources array')
  }
  const out = []
  for (const raw of sources) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new NamedApiError('validation_error', 'manifest source must be an object')
    }
    const keys = Object.keys(raw).sort()
    if (keys.join(',') !== 'mediaType,name,pages,sha256') {
      throw new NamedApiError('validation_error', `manifest source fields not closed (need exactly {name, sha256, pages, mediaType}; got ${keys.join(', ')})`)
    }
    if (typeof raw.name !== 'string' || !raw.name.trim()) {
      throw new NamedApiError('validation_error', 'manifest source name must be a non-empty string')
    }
    if (typeof raw.sha256 !== 'string' || !SHA256_RE.test(raw.sha256)) {
      throw new NamedApiError('validation_error', 'manifest source sha256 must be 64 lowercase hex chars')
    }
    if (typeof raw.pages !== 'number' || !Number.isInteger(raw.pages) || raw.pages <= 0) {
      throw new NamedApiError('validation_error', 'manifest source pages must be a positive integer')
    }
    if (typeof raw.mediaType !== 'string' || !raw.mediaType.trim()) {
      throw new NamedApiError('validation_error', 'manifest source mediaType must be a non-empty string')
    }
    out.push({ name: raw.name, sha256: raw.sha256, pages: raw.pages, mediaType: raw.mediaType })
  }
  return out
}

/** canonical JSON（键排序、无空白——manifest_hash 自密封的可重算序列化形态）。 */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const keys = Object.keys(value).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`
}

export function clampLimit(raw, dflt) {
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return dflt
  return Math.min(Math.floor(n), 500)
}

// ===========================================================================
// P13-W17 A0213 字段级审计（语义移植 law-review-local app/core/audit_trail.py:19-60，
// MIT；纯函数零副作用，导出供探针对表。登记见 plugins/dsh-engine/PROVENANCE.md）
// ===========================================================================

/** 审计摘要：字符串按码点截断（>200 码点取前 200 加「…」，emoji 不劈半）；
 * number/boolean/null 原值返回（数字不截成字符串）；undefined → null；
 * 其他（对象/数组）JSON.stringify 后同规则截断。 */
export function auditSummary(value) {
  const clip = (text) => ([...text].length > 200 ? [...text].slice(0, 200).join('') + '…' : text)
  if (typeof value === 'string') return clip(value)
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value
  if (value === undefined) return null
  return clip(JSON.stringify(value))
}

/** 字段级前后值 diff：fields 逐键 isDeepStrictEqual 比较，不同者收
 * {field: {before: auditSummary(before[field]), after: auditSummary(after[field])}}；
 * 全等返回 {}（调用方零变化不记事件不升版本）。 */
export function caseFieldDiff(before, after, fields) {
  const changed = {}
  for (const field of fields) {
    if (!isDeepStrictEqual(before[field], after[field])) {
      changed[field] = { before: auditSummary(before[field]), after: auditSummary(after[field]) }
    }
  }
  return changed
}

export function rowToCase(r) {
  return {
    id: r.id, title: r.title, caseNo: r.case_no, party: r.party, owner: r.owner,
    stage: r.stage, summary: r.summary, strategies: r.strategies, risk: r.risk,
    revision: r.revision, createdAt: r.created_at, updatedAt: r.updated_at,
    ...Object.fromEntries(Object.keys(CASE_COLUMNS).map((key) => [key, r[key]])),
    // P12-W07 A0501：lifecycle 三态与 case_status 业务状态分开两列体系。
    lifecycle: r.lifecycle || 'active',
    archivedAt: r.archived_at ?? null,
    trashedAt: r.trashed_at ?? null,
    purgeAfter: r.purge_after ?? null,
    previousStatus: r.previous_status || '',
    // P12-W11 A0401：法院主数据引用与名称快照（不改写历史快照）。
    court_id: r.court_id || '',
    court_name_snapshot: r.court_name_snapshot || '',
    court_legacy_text: r.court_legacy_text || '',
    closureFee:{id:r.closure_fee_id||'',sync:r.closure_fee_sync||'',error:r.closure_fee_error||''},
  }
}
export function rowToParty(r) {
  return { id: r.id, caseId: r.case_id, name: r.name, role: r.role, clientName: r.client_name, clientId: r.client_id || '', createdAt: r.created_at }
}
export function rowToStage(r) {
  return {
    id: r.id, caseId: r.case_id, name: r.name,
    status: r.status === 'done' ? 'done' : 'open',
    dueDate: r.due_date, completedAt: r.completed_at, createdAt: r.created_at,
    position:r.position??0,templateKey:r.template_key||null,
  }
}
export function rowToConflict(r) {
  // hit_detail 由 checkConflict 写入（合法 JSON）；空值=旧简版行（升级前落账）。
  const hitDetail = r.hit_detail ? JSON.parse(r.hit_detail) : null
  return {
    id: r.id, queryName: r.query_name, hitParty: r.hit_party, hitCaseId: r.hit_case_id,
    hitSource: r.hit_source, status: r.status === 'resolved' ? 'resolved' : 'open',
    createdAt: r.created_at, resolvedAt: r.resolved_at, hitDetail,
  }
}
export function rowToAiRequest(r) {
  return {
    id: r.id,
    // P13-W52（U0367）：审查工具台账行（review_memo_start/classify_rows/refine）同面可读，kind 不再并成 autoFill。
    kind: (r.kind === 'autoFill' || r.kind === 'analyzeImportFolder' || ['recognizeContract','reaggregate','case_profile_extract','review_memo_start','classify_rows','refine'].includes(r.kind) ? r.kind : 'autoFill'),
    caseId: r.case_id, targetPath: r.target_path,
    status: r.status === 'bridge_missing' || r.status === 'running' || r.status === 'done' || ['error','failed','aborted','stale','reviewed'].includes(r.status) ? r.status : 'pending',
    errorCode: r.error_code,
    result: r.result ? JSON.parse(r.result) : null,
    createdAt: r.created_at, updatedAt: r.updated_at,
  }
}
export function rowToClient(r) {
  return { id: r.id, name: r.name, contact: r.contact, note: r.note, profile: JSON.parse(r.profile_json || '{}'), revision: r.revision ?? 1, createdAt: r.created_at, updatedAt: r.updated_at }
}

export const CLIENT_PROFILE_FIELDS = [
  {key:'entityType',label:'主体类型',options:{unknown:'未登记',person:'自然人',company:'公司',sole_trader:'个体工商户',organization:'其他组织'}},
  {key:'category',label:'档案类别',options:{unknown:'未分类',litigation:'诉讼主体',nonlit:'非诉客户',institution:'机关与单位',supplier:'供应商',other:'其他联系人'}},
  {key:'nationality',label:'国籍类别',options:{unknown:'未登记',china:'中国',foreign:'其他国家或地区'}},
  ...[['nationalityName','国家或地区名称'],['idType','证件类型'],['idNumber','证件号码'],['creditCode','统一社会信用代码'],
    ['representativeName','代表人姓名'],['representativeIdNumber','代表人证件号码'],['phone','联系电话'],['email','电子邮箱'],['address','住所或联系地址'],['registeredAddress','注册地'],
    ['contactPerson','联系人员'],['contactPhone','联系人员电话'],['organization','工作单位'],['department','部门'],['position','职务'],
    ['industry','行业'],['products','服务或产品'],['scale','规模'],['regions','经营地域'],['regulation','适用监管'],
    ['riskPosture','风险偏好'],['keyIssues','关键问题'],['keyContact','具名联系人'],['city','城市'],['country','国家'],['regNo','注册号'],['website','网站'],['workspaceId','所属工作区']].map(([key,label])=>({key,label})),
  {key:'representativeRole',label:'代表人身份',options:{unknown:'未登记',legal_representative:'法定代表人',operator:'经营者',person_in_charge:'负责人'}},
  {key:'supplier',label:'供应商角色',options:{'':'未设置','否':'否',supplier:'supplier'}},
]
export function validateClientProfile(input) {
  if(!input||typeof input!=='object'||Array.isArray(input))throw new NamedApiError('validation_error','当事人档案须为资料对象')
  const result={}
  for(const [key,value]of Object.entries(input)){
    if(key==='formerNames'){
      if(!Array.isArray(value)||value.some(v=>typeof v!=='string'))throw new NamedApiError('validation_error','formerNames 须为文本数组')
      result.formerNames=[...new Set(value.map(v=>v.trim()).filter(Boolean))].slice(0,10)
      continue
    }
    if(key==='relatedNames'){
      if(!Array.isArray(value)||value.some(v=>typeof v!=='string'))throw new NamedApiError('validation_error','relatedNames 须为文本数组')
      result.relatedNames=[...new Set(value.map(v=>v.trim()).filter(Boolean))].slice(0,20)
      continue
    }
    if(key==='meta'){
      if(!value||typeof value!=='object'||Array.isArray(value))throw new NamedApiError('validation_error','profile.meta 须为对象')
      const cleanedMeta={}
      for(const [mk,mv]of Object.entries(value)){
        if(!mv||typeof mv!=='object'||Array.isArray(mv))continue
        cleanedMeta[mk]={source:String(mv.source??'').trim(),verifiedOn:String(mv.verifiedOn??'').trim()}
      }
      result.meta=cleanedMeta
      continue
    }
    const field=CLIENT_PROFILE_FIELDS.find(item=>item.key===key)
    if(!field||typeof value!=='string')throw new NamedApiError('validation_error',`档案字段${key}无效`)
    if(field.options&&!Object.hasOwn(field.options,value))throw new NamedApiError('validation_error',`${field.label}无效`)
    // 允许长 TLD 邮箱（如 @firm.consulting / @firm.lawyer），不做 2-4 位 TLD 上限限制
    if(key==='email'&&value.trim()&&!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim()))throw new NamedApiError('validation_error','电子邮箱格式无效')
    result[key]=value.trim()
  }
  return result
}

/** 原 importKindFor：扩展名 → 证据 kind。 */
export function importKindFor(name) {
  const ext = (name.split('.').pop() ?? '').toLowerCase()
  if (ext === 'pdf') return 'pdf'
  if (ext === 'doc' || ext === 'docx') return 'doc'
  if (ext === 'xls' || ext === 'xlsx') return 'xls'
  return 'plain'
}

/** 原 resolveImportSource 语义对齐：trim → 绝对路径 → 非盘符根 → 存在且目录。 */
export function resolveImportSource(raw) {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (!value) throw new NamedApiError('validation_error', '缺少文件夹路径（folderPath 必填）')
  if (!isAbsolute(value)) throw new NamedApiError('validation_error', '材料来源必须是绝对路径')
  const resolved = resolve(value)
  if (process.platform==='win32'&&(!/^[a-z]:[\\/]/i.test(value)||resolved.startsWith('\\\\')))throw new NamedApiError('validation_error','只接受本机盘符目录')
  if (resolved === parsePath(resolved).root) throw new NamedApiError('validation_error', '材料来源不能选择盘符根目录')
  let isDir = false
  try { isDir = statSync(resolved).isDirectory() } catch (error) {
    if(['EACCES','EPERM'].includes(error.code))throw new NamedApiError('forbidden','无权访问所选目录，文件数量未知',403)
  }
  if (!isDir) throw new NamedApiError('validation_error', `材料来源文件夹不存在: ${resolved}`)
  return resolved
}

/** 原 resolveContractSource 语义对齐（#17 from-path 闸）。 */
export function resolveContractSource(raw) {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (!value) throw new NamedApiError('validation_error', '未选择委托合同（filePath 必填；文件框原语属壳侧 host.file-dialog）')
  if (!isAbsolute(value)) throw new NamedApiError('validation_error', '委托合同路径必须是绝对路径')
  const resolved = resolve(value)
  let size = -1
  let isFile = false
  try {
    const st = statSync(resolved)
    isFile = st.isFile()
    size = st.size
  } catch { isFile = false }
  if (!isFile) throw new NamedApiError('validation_error', '委托合同文件不存在')
  const ext = (resolved.split('.').pop() ?? '').toLowerCase()
  if (!PARSEABLE_EXTS.includes(ext)) {
    throw new NamedApiError('validation_error', '暂不支持该合同格式，请选择 PDF、Word、Excel 或 TXT 文件')
  }
  if (size > IMPORT_MAX_FILE_BYTES) throw new NamedApiError('validation_error', '委托合同不能超过 20MB')
  return resolved
}

// Import only root + first subdirectory. Count deeper and hidden names without reading content.
export const changedFolder=()=>new NamedApiError('conflict','目录内容或案件已变化，请重新预览。已入案的原件保留。',409)
export const hashImport=bytes=>createHash('sha256').update(bytes).digest('hex')
export function importRows(items) {
  const skipped=items.filter(r=>r.status==='skipped'),failed=items.filter(r=>r.status==='failed')
  const remaining=skipped.filter(r=>r.reason==='batch_limit').length
  const unknown=failed.filter(r=>r.unknown).length
  const warnings=[]
  if(remaining)warnings.push('文件数超过 '+IMPORT_MAX_FILES+' 个，本批最多导入 100 个，另有 '+remaining+' 个待续批')
  for(const r of items)if(r.reason==='oversize')warnings.push('「'+r.path+'」超过 20MB（20 MiB），已跳过')
  if(failed.length)warnings.push('有 '+failed.length+' 项失败，其中 '+unknown+' 处无法枚举，内部数量未知')
  return {items,total:items.length,skipped,failed,remaining,unknown,warnings}
}
export function scanImportFolder(root,skipDirs) {
  const items=[],skip=new Set(skipDirs),stack=[{dir:root,depth:1}]
  const failure=(path,error,unknown)=>items.push({path,status:'failed',reason:unknown?'unlisted':'unreadable',error:error.code||error.message,unknown})
  while(stack.length){
    const {dir,depth,reason}=stack.pop()
    let names
    try{
      if(lstatSync(dir).isSymbolicLink()||realpathSync(dir)!==dir)throw changedFolder()
      names=readdirSync(dir).sort()
    }catch(e){failure(relative(root,dir)||'.',e,true);continue}
    for(const name of names){
      const src=join(dir,name),path=relative(root,src)
      const ignored=reason||(name.startsWith('.')?'hidden':depth>=3?'depth':null)
      const ignore=why=>items.push({path,status:'skipped',reason:why,depth})
      let unknown=true
      try{
        const stat=lstatSync(src)
        unknown=stat.isDirectory()
        if(stat.isSymbolicLink()){ignore('link');continue}
        if(stat.isDirectory()){
          if(realpathSync(src)!==src){ignore('link');continue}
          stack.push({dir:src,depth:depth+1,reason:ignored||(skip.has(name)?'reserved':null)})
          continue
        }
        if(ignored){ignore(ignored);continue}
        if(!stat.isFile()||!PARSEABLE_EXTS.includes((name.split('.').pop()??'').toLowerCase())){ignore('unsupported');continue}
        if(stat.size>IMPORT_MAX_FILE_BYTES){ignore('oversize');continue}
        if(realpathSync(src)!==src){ignore('link');continue}
        const bytes=readFileSync(src)
        if(bytes.length>IMPORT_MAX_FILE_BYTES){ignore('oversize');continue}
        items.push({path,depth,bytes:bytes.length,hash:hashImport(bytes)})
      }catch(e){failure(path,e,unknown)}
    }
  }
  return items
}

/** 路径守卫（原 pathGuard.assertSafeCaseId 同语义）。 */
export function assertSafeCaseId(id) {
  if (typeof id !== 'string' || !CASE_ID_RE.test(id)) {
    throw new NamedApiError('validation_error', `case id must match ${String(CASE_ID_RE)} (path-guard; got ${JSON.stringify(id)})`)
  }
  return id
}

