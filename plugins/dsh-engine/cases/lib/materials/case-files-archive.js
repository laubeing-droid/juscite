import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { NamedApiError } from '../shared.js'
import { makeAccessRouter, readOptionalJsonBody } from './tx.js'

/** 原 case-store 目录骨架：公开卷（公开 + 四子目录）与三方卷（原告/被告/法官）。 */
export const CASE_DIR_TEMPLATE = Object.freeze({
  publicVolume: Object.freeze(['公开', '公开/卷宗', '公开/_文本', '公开/已提交', '公开/证据']),
  partyVolume: Object.freeze(['原告', '被告', '法官']),
  all: Object.freeze(['公开', '原告', '被告', '法官', '公开/卷宗', '公开/_文本', '公开/已提交', '公开/证据']),
})

/** 原 CASE_FACTS_FILE / CASE_FACTS_TEMPLATE 逐字转写（事实基准表初始底稿）。 */
export const FACT_SHEET_FILE = '00-事实基准表.md'
export const FACT_SHEET_TEMPLATE = `# 事实基准表（本案唯一数据来源）

> 金额必须有算式，日期必须有出处，证据必须有编号。本表由律师维护；
> 角色发现问题只能提"修正建议"，不得直接修改本表。

## 当事人

| 角色 | 名称 | 备注 |
| --- | --- | --- |
| 原告 |  |  |
| 被告 |  |  |

## 关键日期

| 日期 | 事项 | 证据/出处 |
| --- | --- | --- |

## 争议金额

| 项目 | 金额 | 算式 | 证据编号 |
| --- | --- | --- | --- |

## 证据编号

| 编号 | 名称 | 来源 | 提交方 |
| --- | --- | --- | --- |
`

/** 稳定案件文件区根：caseRoot 未配置时具名 500（fail-closed，不静默建盘）。 */
export function caseStorageDir(cases, caseId) {
  if (!cases || typeof cases.get !== 'function' || typeof cases.caseDir !== 'function') {
    throw new NamedApiError('internal_error', '案件主档存储未就绪', 500)
  }
  if (typeof caseId !== 'string' || !caseId.trim()) throw new NamedApiError('validation_error', '请指定案件 caseId', 400)
  if (!cases.get(caseId)) throw new NamedApiError('not_found', `案件不存在: ${caseId}`, 404)
  const dir = cases.caseDir(caseId)
  if (!dir) throw new NamedApiError('case_files_root_unconfigured', '案件文件区根未配置（caseRoot），拒绝静默建盘', 500)
  return dir
}

/** 建案目录骨架 + 事实表底稿（幂等）：逐目录仅在缺失时 mkdir，事实表仅在缺失时写。 */
export function ensureCaseSkeleton(cases, caseId) {
  const root = caseStorageDir(cases, caseId)
  const createdDirs = []
  for (const rel of CASE_DIR_TEMPLATE.all) {
    const target = join(root, ...rel.split('/'))
    if (!existsSync(target)) { mkdirSync(target, { recursive: true }); createdDirs.push(rel) }
  }
  const factsPath = join(root, '公开', FACT_SHEET_FILE)
  let factsWritten = false
  if (!existsSync(factsPath)) {
    mkdirSync(dirname(factsPath), { recursive: true })
    writeFileSync(factsPath, FACT_SHEET_TEMPLATE, 'utf8')
    factsWritten = true
  }
  return { caseId, root, factsPath, factsWritten, createdDirs }
}

/** 导出别名：W07 接线目标函数名（seedCaseDirSkeleton）。 */
export const seedCaseDirSkeleton = ensureCaseSkeleton

function hasTailTurnId(file, turnId) {
  if (!existsSync(file)) return false
  const size = statSync(file).size
  if (size <= 0) return false
  const start = Math.max(0, size - 4096), length = size - start
  const fd = openSync(file, 'r')
  let chunk
  try {
    const buffer = Buffer.alloc(length)
    readSync(fd, buffer, 0, length, start)
    chunk = buffer.toString('utf8')
  } finally { closeSync(fd) }
  let tail = chunk
  if (start > 0) {
    const nl = tail.indexOf('\n')
    tail = nl >= 0 ? tail.slice(nl + 1) : ''
  }
  for (const line of tail.split(/\r?\n/)) {
    if (!line.trim()) continue
    try { if (JSON.parse(line)?.turnId === turnId) return true } catch {}
  }
  return false
}

/** 追加式案件日志：cases/<caseId>/案件日志.jsonl。按 turnId 在文件尾 4KB 查重。 */
export function appendCaseLogEntry(cases, caseId, entry) {
  const root = caseStorageDir(cases, caseId)
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new NamedApiError('validation_error', '案件日志条目必须为对象', 400)
  const turnId = typeof entry.turnId === 'string' ? entry.turnId.trim() : ''
  if (!turnId) throw new NamedApiError('validation_error', '案件日志必须携带真实 turnId', 400)
  if (typeof entry.text !== 'string' || !entry.text.trim()) throw new NamedApiError('validation_error', '案件日志 text 必须为非空文本', 400)
  if (entry.speaker !== undefined && typeof entry.speaker !== 'string') throw new NamedApiError('validation_error', 'speaker 必须为文本', 400)
  const at = entry.at === undefined ? Date.now() : entry.at
  if (!((typeof at === 'number' && Number.isFinite(at)) || (typeof at === 'string' && at.trim() !== ''))) {
    throw new NamedApiError('validation_error', 'at 必须为时间戳或时间文本', 400)
  }
  const record = { turnId, at, speaker: entry.speaker ?? '', text: entry.text }
  if (entry.kind === 'correction') {
    record.kind = 'correction'
    if (typeof entry.correctsTurnId === 'string' && entry.correctsTurnId.trim()) record.correctsTurnId = entry.correctsTurnId.trim()
  }
  const file = join(root, '案件日志.jsonl')
  if (hasTailTurnId(file, turnId)) return { duplicated: true, path: file, turnId }
  mkdirSync(root, { recursive: true })
  appendFileSync(file, JSON.stringify(record) + '\n', 'utf8')
  return { duplicated: false, path: file, turnId, entry: record }
}

/** YAML 标量安全转义：JSON 双引号字符串是合法 YAML 标量，冒号/引号/反引号/换行安全。 */
export function yamlSafe(value) {
  if (value === null || value === undefined) return '""'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '""'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  return JSON.stringify(String(value))
}

/** 由案件主档与当事人清单组装可解析的 YAML 文本（所有字符串值经 yamlSafe）。 */
export function buildCaseYamlText(caseRow, parties = []) {
  const fields = [
    ['case_id', caseRow.id], ['title', caseRow.title], ['case_no', caseRow.caseNo ?? ''],
    ['party', caseRow.party ?? ''], ['owner', caseRow.owner ?? ''], ['stage', caseRow.stage ?? ''],
    ['case_type', caseRow.case_type ?? ''], ['cause', caseRow.cause ?? ''], ['court', caseRow.court ?? ''],
    ['our_role', caseRow.our_role ?? ''], ['procedure_code', caseRow.procedure_code ?? ''],
    ['opponent', caseRow.opponent ?? ''], ['amount_cents', caseRow.amount_cents ?? 0],
    ['agency_fee_cents', caseRow.agency_fee_cents ?? ''], ['opened_on', caseRow.opened_on ?? ''],
    ['closed_on', caseRow.closed_on ?? ''], ['case_status', caseRow.case_status ?? ''],
    ['lifecycle', caseRow.lifecycle ?? 'active'], ['previous_status', caseRow.previousStatus ?? ''],
    ['revision', caseRow.revision ?? 0],
  ]
  const lines = fields.map(([k, v]) => `${k}: ${yamlSafe(v)}`)
  if (!Array.isArray(parties) || parties.length === 0) lines.push('parties: []')
  else {
    lines.push('parties:')
    for (const party of parties) {
      lines.push(`  - id: ${yamlSafe(party.id ?? '')}`, `    name: ${yamlSafe(party.name ?? '')}`,
        `    role: ${yamlSafe(party.role ?? '')}`, `    client_name: ${yamlSafe(party.clientName ?? party.client_name ?? '')}`)
    }
  }
  return lines.join('\n') + '\n'
}

/** 显式导出 case.yaml：目标目录已有 case.yaml 或 AGENTS.md 时保护不覆盖。 */
export function exportCaseYaml(cases, caseId) {
  const root = caseStorageDir(cases, caseId)
  const row = cases.get(caseId)
  if (!row) throw new NamedApiError('not_found', `案件不存在: ${caseId}`, 404)
  let parties = []
  try { parties = typeof cases.listParties === 'function' ? cases.listParties(caseId) : [] } catch { parties = [] }
  const yaml = buildCaseYamlText(row, parties)
  const protectedExisting = existsSync(join(root, 'case.yaml')) || existsSync(join(root, 'AGENTS.md'))
  let filename = protectedExisting ? `case.${Date.now()}.yaml` : 'case.yaml'
  let target = join(root, filename)
  for (let n = 2; existsSync(target); n++) { filename = `case.${Date.now()}-${n}.yaml`; target = join(root, filename) }
  mkdirSync(root, { recursive: true })
  writeFileSync(target, yaml, 'utf8')
  return { caseId, path: target, filename, timestamped: filename !== 'case.yaml', protectedExisting, bytes: Buffer.byteLength(yaml, 'utf8'), yaml }
}

/** 结案案卷聚合：写 结案案卷.json；任一子读取失败记入 partial 数组继续其余。 */
export function buildCloseCaseArchive(cases, caseId, deps = {}) {
  const root = caseStorageDir(cases, caseId)
  const row = cases.get(caseId)
  if (!row) throw new NamedApiError('not_found', `案件不存在: ${caseId}`, 404)
  const partial = []
  const readList = (name, fn) => { try { return fn() } catch { partial.push(name); return [] } }
  const parties = readList('parties', () => cases.listParties(caseId))
  const stages = readList('stages', () => cases.listStages(caseId))
  const notes = readList('notes', () => cases.listNotes(caseId))
  const evidenceStore = deps.evidenceStore ?? cases.evidenceStore ?? null
  const evidence = readList('evidence', () => {
    if (!evidenceStore || typeof evidenceStore.listByCase !== 'function') throw new Error('证据登记存储未挂载')
    return evidenceStore.listByCase(caseId)
  })
  const folders = deps.folders ?? cases.caseFolders ?? null
  const folderTree = readList('folders', () => {
    if (!folders || typeof folders.tree !== 'function') throw new Error('案卷夹服务未挂载')
    return folders.tree(caseId)
  })
  const folderList = Array.isArray(folderTree) ? folderTree : (Array.isArray(folderTree?.folders) ? folderTree.folders : [])
  const nestedTree = Array.isArray(folderTree) ? folderTree : (Array.isArray(folderTree?.tree) ? folderTree.tree : [])
  const exportedAt = new Date().toISOString()
  const archive = {
    kind: 'close-case-archive', caseId, revision: row.revision, exportedAt,
    case: row, parties, stages, notes, evidence, folders: folderList, folderTree: nestedTree, partial,
  }
  const archivePath = join(root, '结案案卷.json')
  mkdirSync(root, { recursive: true })
  writeFileSync(archivePath, JSON.stringify(archive, null, 2) + '\n', 'utf8')
  return { archivePath, partial, caseId, revision: row.revision, exportedAt }
}

/** 挂载 /api/juscite-cases/case-files/{skeleton,log,close-archive,export-yaml} 四条路由。 */
export function mountCaseFiles(ctx, registry, deps = {}) {
  const cases = registry?.cases
  if (!cases) throw new NamedApiError('internal_error', '案件主档存储未挂载', 500)
  const evidenceStore = deps.evidenceStore ?? cases.evidenceStore ?? null
  const service = {
    ensureCaseSkeleton: (caseId) => ensureCaseSkeleton(cases, caseId),
    seedCaseDirSkeleton: (caseId) => ensureCaseSkeleton(cases, caseId),
    appendCaseLogEntry: (caseId, entry) => appendCaseLogEntry(cases, caseId, entry),
    exportCaseYaml: (caseId) => exportCaseYaml(cases, caseId),
    buildCloseCaseArchive: (caseId) => buildCloseCaseArchive(cases, caseId, {
      evidenceStore, folders: registry.caseFolders ?? cases.caseFolders ?? null,
    }),
  }
  const requireCaseId = (raw) => {
    const caseId = typeof raw === 'string' ? raw.trim() : ''
    if (!caseId) throw new NamedApiError('validation_error', '请指定案件 caseId', 400)
    if (!cases.get(caseId)) throw new NamedApiError('not_found', `案件不存在: ${caseId}`, 404)
    return caseId
  }
  const regRoute = makeAccessRouter(ctx, registry)
  regRoute('/case-files/skeleton', ['POST'], async (req) => service.ensureCaseSkeleton(requireCaseId((await readOptionalJsonBody(req))?.caseId)))
  regRoute('/case-files/log', ['POST'], async (req) => {
    const body = await readOptionalJsonBody(req)
    return service.appendCaseLogEntry(requireCaseId(body?.caseId), body?.entry ?? {})
  })
  regRoute('/case-files/close-archive', ['POST'], async (req) => service.buildCloseCaseArchive(requireCaseId((await readOptionalJsonBody(req))?.caseId)))
  regRoute('/case-files/export-yaml', ['POST'], async (req) => service.exportCaseYaml(requireCaseId((await readOptionalJsonBody(req))?.caseId)))
  return service
}
