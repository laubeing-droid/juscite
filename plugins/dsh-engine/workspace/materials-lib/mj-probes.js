import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { IMAGE_EXTENSION_SET, ensureDirSync, nowIso, slugify } from './mat-common.js'

/** 与 intake-document.js 同一材料面（EXTRACTABLE + .doc + 图片）。 */
export const MATERIAL_JOB_EXTENSIONS = [
  '.pdf', '.docx', '.xlsx', '.xlsm', '.doc', '.txt', '.md', '.markdown',
  '.csv', '.json', '.xml', '.html', '.htm', '.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff', '.zip',
]
export const ACTIVE_JOB_STATES = new Set(['running', 'queued'])
export const RERUN_ITEM_STATES = new Set(['queued', 'interrupted', 'failed', 'partial'])
export const MAX_MATERIAL_BYTES = 20 * 1024 * 1024
export const MAX_WAITERS = 9

export const normalizedRel = (root, target) => relative(root, target).split(sep).join('/')
export const generationSlug = (generation) => slugify(generation || 'local', 80, 'local')
export const rejectCode = (reason) => 'material_rejected_' + String(reason).replace(/[^a-z-]+/g, '_')

export function writeJsonPretty600(filePath, value) {
  writeFileSync(filePath + '.tmp', JSON.stringify(value, null, 2), { mode: 0o600 })
  renameSync(filePath + '.tmp', filePath)
}

export function rejectMessage(route) {
  if (route.reason === 'encryption-locked') return '材料已加密（' + (route.encryption?.reason ?? 'locked') + '），未进入解析与识别；请先解锁原件或提供可读副本'
  if (route.reason === 'encryption-unsupported') return '材料加密格式不受支持（' + (route.encryption?.reason ?? 'unsupported') + '），未进入解析与识别'
  if (route.reason === 'size-limit') return '材料超过 20MiB 上限，未进入解析'
  return '材料被拒（' + String(route.reason ?? 'unknown') + '）'
}

const CLASSIFY_STAGE_RULES = [
  ['二审', /二审|上诉|上诉状|终审/],
  ['再审', /再审|申请再审|抗诉/],
  ['执行', /强制执行|执行申请|执行异议|执行阶段/],
  ['仲裁', /仲裁/],
  ['非诉', /非诉|合同审查|法律顾问|尽职调查|律师函|专项法律服务/],
  ['一审', /一审|起诉状|起诉书|答辩状|判决书|裁定书/],
]
const CLASSIFY_CATEGORY_RULES = [
  ['刑事起诉意见书', /刑事起诉意见书|起诉意见书/],
  ['仲裁申请书', /仲裁申请书/],
  ['民事起诉状', /民事起诉状|刑事附带民事起诉状/],
  ['起诉状', /起诉状|起诉书/],
  ['答辩状', /答辩状|答辩意见/],
  ['证据清单', /证据清单|证据目录|举证清单/],
  ['合同', /合同|协议/],
  ['上诉状', /上诉状/],
  ['申请书', /申请书/],
  ['判决书', /判决书/],
  ['裁定书', /裁定书/],
  ['代理词', /代理词|代理意见/],
  ['授权委托书', /授权委托书|委托书/],
  ['律师函', /律师函/],
]

function classifyName(name) {
  const text = String(name ?? '')
  return {
    stage: CLASSIFY_STAGE_RULES.find(([, pattern]) => pattern.test(text))?.[0] ?? '',
    category: CLASSIFY_CATEGORY_RULES.find(([, pattern]) => pattern.test(text))?.[0] ?? '',
  }
}

/** classifyMaterial(job)：按 K0373 规则表产出阶段/文书类别可改建议，不改案件事实字段。 */
export function classifyMaterial(job) {
  if (!job || typeof job !== 'object') {
    return { suggestive: true, requiresConfirmation: true, readonlySuggestion: true, editable: true, writesCaseFacts: false, stage: '', category: '', stages: [], categories: [], items: [], warnings: [], note: '无可分类材料' }
  }
  const overrides = job.classificationOverrides && typeof job.classificationOverrides === 'object' ? job.classificationOverrides : {}
  const items = (job.items ?? job.materials ?? job.volumes ?? []).map(item => {
    const key = item?.materialId ?? item?.fid ?? item?.id
    const rule = classifyName(item?.name ?? item?.fileName ?? item?.path ?? '')
    const override = (key !== undefined && overrides[key]) || item?.classificationOverride || {}
    const hasStage = typeof override?.stage === 'string' && override.stage !== ''
    const hasCategory = typeof override?.category === 'string' && override.category !== ''
    return {
      materialId: key ?? null, name: item?.name ?? item?.fileName ?? item?.path ?? '',
      stageSuggestion: rule.stage, categorySuggestion: rule.category,
      stage: hasStage ? override.stage : rule.stage,
      category: hasCategory ? override.category : rule.category,
      stageSource: hasStage ? 'user' : 'rule', categorySource: hasCategory ? 'user' : 'rule',
      overridden: hasStage || hasCategory, editable: true,
    }
  })
  const warnings = [...(job.warnings ?? []), ...(job.scan?.warnings ?? []), ...(job.result?.scan?.warnings ?? [])]
    .filter((row, index, all) => all.indexOf(row) === index)
  const suggestion = {
    suggestive: true, requiresConfirmation: true, readonlySuggestion: true, editable: true, writesCaseFacts: false,
    stage: items[0]?.stage ?? job.stageSuggestion ?? '',
    category: items[0]?.category ?? job.categorySuggestion ?? '',
    stages: [...new Set(items.map(row => row.stage).filter(Boolean))],
    categories: [...new Set(items.map(row => row.category).filter(Boolean))],
    items, warnings,
    note: '仅按文件名/规则表给出可改建议，不是案件事实认定；用户覆盖值优先；不据文件名修改案件事实字段。',
  }
  job.classificationSuggestion = suggestion
  return suggestion
}

const NOT_ENCRYPTED = { state: 'none', kind: null, reason: null }
const OLE_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])

let pdfProbeReady = null
function loadPdfProbe() {
  if (pdfProbeReady === null) {
    pdfProbeReady = (async () => {
      const mod = await import('../vendor/unpdf/index.mjs')
      await mod.definePDFJSModule(() => import('../vendor/unpdf/pdfjs.mjs'))
      return mod
    })()
  }
  return pdfProbeReady
}

async function probePdfBuffer(buffer) {
  const hasEncryptDict = /\/Encrypt\s+\d+\s+\d+\s+R/.test(buffer.subarray(Math.max(0, buffer.length - 4096)).toString('latin1'))
  try {
    const mod = await loadPdfProbe()
    const doc = await mod.getDocumentProxy(new Uint8Array(buffer))
    await doc.destroy?.()
  } catch (error) {
    if (error?.name === 'PasswordException') return { state: 'locked', kind: 'pdf', reason: error.code === 2 ? 'incorrect-password' : 'user-password' }
    return { state: 'error', kind: 'pdf', reason: 'pdf-unreadable' }
  }
  return hasEncryptDict ? { state: 'locked', kind: 'pdf', reason: 'owner-only' } : NOT_ENCRYPTED
}

function probeZipBuffer(buffer, kind) {
  let eocd = -1
  const floor = Math.max(0, buffer.length - 66_000)
  for (let i = buffer.length - 22; i >= floor; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) return { state: 'error', kind, reason: 'zip-directory-missing' }
  const count = buffer.readUInt16LE(eocd + 10)
  let offset = buffer.readUInt32LE(eocd + 16), encrypted = false, aes = false
  for (let i = 0; i < count; i += 1) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) return { state: 'error', kind, reason: 'zip-directory-corrupt' }
    if (buffer.readUInt16LE(offset + 8) & 1) encrypted = true
    const nameLen = buffer.readUInt16LE(offset + 28), extraLen = buffer.readUInt16LE(offset + 30), commentLen = buffer.readUInt16LE(offset + 32)
    const extraStart = offset + 46 + nameLen
    for (let cursor = extraStart; cursor + 4 <= extraStart + extraLen;) {
      const id = buffer.readUInt16LE(cursor), size = buffer.readUInt16LE(cursor + 2)
      if (id === 0x9901) aes = true
      cursor += 4 + size
    }
    offset = extraStart + extraLen + commentLen
  }
  if (!encrypted) return NOT_ENCRYPTED
  return aes ? { state: 'unsupported', kind, reason: 'aes-zip' } : { state: 'locked', kind, reason: 'user-password' }
}

/** 加密探针：buffer+扩展名 → {state, kind?, reason?}。 */
export async function probeEncryption(buffer, extension = '') {
  const ext = String(extension).toLowerCase()
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return { state: 'unknown', kind: null, reason: 'empty-input' }
  try {
    if (ext === '.pdf') return await probePdfBuffer(buffer)
    if (ext === '.zip') return probeZipBuffer(buffer, 'zip')
    if (ext === '.docx' || ext === '.xlsx' || ext === '.xlsm') {
      if (buffer.subarray(0, 8).equals(OLE_MAGIC)) return { state: 'unknown', kind: 'office', reason: 'ole-shell' }
      return probeZipBuffer(buffer, 'office')
    }
    return NOT_ENCRYPTED
  } catch (error) {
    return { state: 'error', kind: null, reason: 'probe-failed:' + String(error?.code || error?.message || 'unknown').slice(0, 120) }
  }
}

export function classifyForParse(material) {
  const encryption = material?.encryption ?? { state: 'unknown', reason: 'not-probed' }
  if (encryption.state === 'locked') return { mode: 'reject', reason: 'encryption-locked', encryption }
  if (encryption.state === 'unsupported') return { mode: 'reject', reason: 'encryption-unsupported', encryption }
  const ext = String(material?.extension ?? '').toLowerCase()
  if (IMAGE_EXTENSION_SET.has(ext)) return { mode: 'await-ocr', reason: 'image', priority: 'parse-waiting' }
  if (ext === '.pdf') return { mode: 'probe', reason: 'pdf-page-detection', priority: 'parse-waiting' }
  return { mode: 'direct' }
}

export function refineRouteByCoverage(route, coverage = []) {
  if (route?.mode !== 'probe') return route
  const missing = coverage.filter(row => row.source === 'missing').map(row => row.page)
  return missing.length > 0
    ? { mode: 'await-ocr', reason: 'scanned-pdf', priority: 'parse-waiting', pages: missing }
    : { mode: 'direct', reason: 'text-layer' }
}

export function shouldQueueOcrIndexForParse(item, route) {
  if (!item || route?.mode === 'reject' || route?.mode === 'route_error') return false
  if (route?.mode === 'await-ocr') return true
  const ext = String(item?.extension ?? '').toLowerCase()
  return ext === '.pdf' || ['.txt', '.md', '.csv'].includes(ext)
}

export const ocrIndexPriorityForParse = (route) => (route?.mode === 'await-ocr' ? 'parse-waiting' : 'background')

/** P12-W14（A0966）：原件监视发现 change 时，把该 FID 的旧 OCR/抽取任务行标 stale。 */
export function markStaleByFid(dataDir, fid, revision = '') {
  if (typeof dataDir !== 'string' || !dataDir || typeof fid !== 'string' || !fid) return { marked: 0, jobs: [], items: [] }
  const jobsDir = join(dataDir, 'workspace-data', 'material-jobs', 'jobs')
  if (!existsSync(jobsDir)) return { marked: 0, jobs: [], items: [] }
  const stamp = nowIso(), items = [], jobs = new Set()
  for (const entry of readdirSync(jobsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const path = join(jobsDir, entry.name, 'job.json')
    if (!existsSync(path)) continue
    let job
    try { job = JSON.parse(readFileSync(path, 'utf8')) } catch { continue }
    let changed = false
    for (const item of job.items ?? []) {
      if ((item.materialId !== fid && item.fid !== fid) || item.status === 'stale') continue
      item.previousStatus = item.status
      item.status = 'stale'
      item.stale = true
      item.staleRevision = revision || ''
      item.staleAt = stamp
      items.push({ jobId: job.id ?? entry.name, materialId: item.materialId, previousStatus: item.previousStatus })
      changed = true
    }
    if (changed) {
      job.updatedAt = stamp
      writeJsonPretty600(path, job)
      jobs.add(job.id ?? entry.name)
    }
  }
  return { marked: items.length, jobs: [...jobs], items }
}

export function certificateDates(text) {
  const hits = []
  for (const m of text.matchAll(/长期(?:有效)?|永久有效|(?<!\d)([12]\d{3})\s*[年./-]\s*(\d{1,2})\s*[月./-]\s*(\d{1,2})(?!\d)\s*日?/g)) {
    const value = m[1] ? [m[1], m[2].padStart(2, '0'), m[3].padStart(2, '0')].join('-') : 'long_term'
    if (value !== 'long_term' && (!Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)) continue
    const prev = hits.at(-1), gap = text.slice(prev?.end ?? 0, m.index)
    const range = prev && prev.value !== 'long_term' && /^\s*[-—–~～至到]+\s*$/.test(gap)
    const label = /有效期(?:限)?(?:至|到)?|到期日|失效日期|截止日|EXPIRY|EXPIRATION/i.test(gap.slice(-18).replace(/\s/g, ''))
    const hit = {
      value, start: m.index, end: m.index + m[0].length, page: 1,
      reason: range ? '区间末日' : value === 'long_term' ? '长期字样' : label ? '到期标注' : '日期待辨',
    }
    if (range) prev.reason = '区间起日'
    hits.push(hit)
  }
  return { hits, rule: hits.filter(h => ['区间末日', '长期字样', '到期标注'].includes(h.reason)) }
}

export { ensureDirSync }
