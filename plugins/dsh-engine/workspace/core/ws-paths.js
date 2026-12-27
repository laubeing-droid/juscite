import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { extractFile, EXTRACTABLE_EXTENSIONS } from '../extract.mjs'
import { redactDocx } from '../docx-redact.mjs'
import { workspaceRootStatus, readWorkspaceRootRegistry, writeWorkspaceRootRegistry } from '../intake.js'
import { WORKSPACE_SUBDIRS, SKIP_DIRS, IMAGE_EXTENSION_SET, trimStr, nowIso } from '../lib/shared.js'

export { WORKSPACE_SUBDIRS, SKIP_DIRS }
export const IMAGE_OCR_EXTENSIONS = IMAGE_EXTENSION_SET
export const EXTRACTABLE_SET = new Set(EXTRACTABLE_EXTENSIONS.map(e => e.toLowerCase()))
export const IMPORTABLE_EXTENSIONS = new Set([...EXTRACTABLE_SET, ...IMAGE_OCR_EXTENSIONS, '.doc', '.xls', '.ppt', '.pptx', '.epub'])
export const MAX_IMPORT_BYTES = 100 * 1024 * 1024
export const LIMITS = { files: 500, depth: 5, readBytes: 262144, searchFiles: 400, searchFileBytes: 262144, searchMatches: 50 }

export const str = (value, fallback = '') => (typeof value === 'string' ? value.trim() : fallback)
export const workspaceError = (message, status = 400) => Object.assign(new Error(message), { workspaceStatus: status })
export const workspaceRootError = (code, message, status = 400, extra = {}) => Object.assign(new Error(message), { workspaceStatus: status, code, ...extra })

export function resolveCasesDbPath() {
  if (typeof process.env.JUSCITE_CASES_DB === 'string' && process.env.JUSCITE_CASES_DB !== '') return process.env.JUSCITE_CASES_DB
  return join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'data', 'juscite-cases', 'cases.db')
}

export function resolveResearchDir() {
  if (typeof process.env.JUSCITE_RESEARCH_DIR === 'string' && process.env.JUSCITE_RESEARCH_DIR !== '') return process.env.JUSCITE_RESEARCH_DIR
  return join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'data', 'juscite-research')
}

export function isInside(root, target) {
  const path = resolve(target), base = resolve(root)
  return path === base || path.startsWith(`${base}${sep}`)
}

export function resolveInside(root, input = '') {
  const raw = str(input)
  if (raw === '' || raw === '.') return resolve(root)
  if (raw.includes('\u0000')) throw workspaceError('路径包含非法字符', 400)
  const target = resolve(root, raw)
  if (!isInside(root, target)) throw workspaceError('路径越界：只能访问案卷目录内的文件', 400)
  let probe = target, rest = ''
  for (;;) {
    try { probe = realpathSync(probe); break } catch {
      const parent = dirname(probe)
      if (parent === probe) break
      rest = join(basename(probe), rest)
      probe = parent
    }
  }
  if (probe !== target && !isInside(root, probe)) throw workspaceError('路径越界：案卷目录内的链接指向目录外（junction/symlink）', 400)
  return rest === '' ? probe : resolve(probe, rest)
}

export const readRootRegistry = () => readWorkspaceRootRegistry(process.env.JUSCITE_DATA_DIR)
export const setRootRegistry = entries => writeWorkspaceRootRegistry(process.env.JUSCITE_DATA_DIR, entries)
export const activeWorkspaceEntry = (entries = readRootRegistry()) => entries.find(e => e.active === true) ?? null

export function casesUnderRoot(root) {
  try {
    const dbPath = resolveCasesDbPath()
    if (!existsSync(dbPath)) return []
    const db = new DatabaseSync(dbPath, { readOnly: true })
    try {
      const columns = new Set(db.prepare('PRAGMA table_info(cases)').all().map(r => r.name))
      if (!columns.has('workspace_path')) return []
      const rows = columns.has('deleted_at')
        ? db.prepare("SELECT id, workspace_path FROM cases WHERE deleted_at=''").all()
        : db.prepare('SELECT id, workspace_path FROM cases').all()
      return rows.filter(r => typeof r.workspace_path === 'string' && r.workspace_path !== '' && isInside(root, r.workspace_path)).map(r => r.id)
    } finally { db.close() }
  } catch { return [] }
}

export function describeWorkspaceRoot(entry) {
  const health = workspaceRootStatus(entry.root)
  let marker = null
  try { marker = JSON.parse(readFileSync(join(entry.root, 'workspace.json'), 'utf8')) } catch { /* ignore */ }
  return {
    ...entry, name: typeof marker?.name === 'string' ? marker.name : (entry.label || basename(entry.root)),
    exists: health.status === 'available', status: health.status, healthCode: health.code, caseIds: casesUnderRoot(entry.root),
  }
}

export function readCaseRow(caseId) {
  const key = str(caseId)
  if (key === '') throw workspaceError('缺少案件 id', 400)
  const dbPath = resolveCasesDbPath()
  if (!existsSync(dbPath)) throw workspaceError(`案件库不存在: ${dbPath}`, 404)
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    const row = db.prepare('SELECT * FROM cases WHERE id = ?').get(key)
    if (row === undefined) throw workspaceError(`案件不存在: ${key}`, 404)
    return row
  } finally { db.close() }
}

export function readWorkspacePath(caseId) {
  const found = readCaseRow(caseId)
  const root = str(found.workspace_path)
  if (root === '') throw workspaceError(`案件「${found.title}」没有案卷目录（workspace_path 为空）`, 400)
  const resolved = resolve(root)
  if (!existsSync(resolved)) throw workspaceError(`案卷目录不存在: ${root}`, 404)
  const active = activeWorkspaceEntry()
  if (active !== null && !isInside(active.root, resolved)) {
    throw workspaceRootError('workspace_case_outside_active', `案件不在当前活动工作区（${active.workspaceId}）内，未跨工作区读取`, 409, { activeWorkspaceId: active.workspaceId })
  }
  return { caseId: found.id, title: found.title, root: resolved, workspaceId: active?.workspaceId ?? null }
}

export function resolveWorkspaceTarget(caseId) {
  const row = readCaseRow(caseId)
  const registered = str(row.workspace_path)
  if (registered !== '' && existsSync(registered)) return { caseId: row.id, title: row.title, root: resolve(registered) }
  const envRoot = trimStr(process.env.JUSCITE_CASES_REGISTRY_ROOT)
  const base = envRoot !== '' ? envRoot : join(str(process.env.JUSCITE_DATA_DIR) || join(process.env.DSH_HOME ?? homedir(), '.dsh', 'data'), 'modules', 'juscite.cases.registry', 'cases')
  const root = join(base, row.id)
  mkdirSync(root, { recursive: true })
  return { caseId: row.id, title: row.title, root }
}

export async function ensureWorkspaceDirs(root) {
  const created = []
  for (const name of WORKSPACE_SUBDIRS) {
    const target = join(root, name)
    if (existsSync(target)) continue
    await mkdir(target, { recursive: true })
    created.push(name)
  }
  return created
}

function yamlQuote(value) {
  const escaped = String(value ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r\n|\r|\n/g, '\\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'))
  return '"' + escaped + '"'
}

export async function ensurePortableMetadata(root, caseRow) {
  const created = []
  const yamlPath = join(root, 'case.yaml')
  if (!existsSync(yamlPath)) {
    const fields = [['title', caseRow.title], ['case_no', caseRow.case_no], ['party', caseRow.party], ['owner', caseRow.owner], ['stage', caseRow.stage], ['case_id', caseRow.id]]
    await writeFile(yamlPath, `${fields.map(([k, v]) => `${k}: ${yamlQuote(v ?? '')}`).join('\n')}\n`, 'utf8')
    created.push('case.yaml')
  }
  const agentsPath = join(root, 'AGENTS.md')
  if (!existsSync(agentsPath)) {
    await writeFile(agentsPath, `# ${caseRow.title ?? ''}\n\n## 待办\n\n- （暂无待办）\n`, 'utf8')
    created.push('AGENTS.md')
  }
  return created
}

export function extractCaseFields(text) {
  const source = String(text ?? ''), fields = {}
  const caseNo = /([（(]\d{4}[)）][^\s，。；;、]{1,24}号)/.exec(source)
  if (caseNo !== null) fields.case_no = caseNo[1]
  const court = /([\u4e00-\u9fa5]{2,20}人民法院)/.exec(source)
  if (court !== null) fields.subtitle = court[1]
  const party = /(?:原告|申请人)[：:]\s*([^\n，。；;]{1,30})/.exec(source)
  if (party !== null) fields.party = `原告：${party[1].trim()}`
  const amount = /(?:标的额|诉讼标的|金额|价款|欠款)[：:]?\s*(?:人民币)?\s*([0-9][0-9,，]*(?:\.[0-9]+)?)\s*(万元|元)?/.exec(source)
  if (amount !== null) fields.amount = `${amount[1].replace(/[,，]/g, '')}${amount[2] ?? ''}`
  const cause = /案由[：:]\s*([^\n，。；;]{2,20})/.exec(source)
  if (cause !== null) fields.case_type = cause[1].trim()
  return fields
}

export async function caseAutofill(found, inputPath, options = {}) {
  const target = resolveInside(found.root, inputPath)
  if (!existsSync(target)) throw workspaceError(`文件不存在: ${inputPath}`, 404)
  const extracted = await extractFile(await readFile(target), target)
  if (extracted.text.trim() === '') throw workspaceError('材料没有可提取的文本（扫描件需 OCR）', 400)
  const fields = extractCaseFields(extracted.text), names = Object.keys(fields)
  if (names.length === 0) return { caseId: found.caseId, extracted: {}, updated: [], skipped: [] }
  const db = new DatabaseSync(resolveCasesDbPath())
  db.exec('PRAGMA busy_timeout = 4000')
  try {
    const row = db.prepare('SELECT case_no, subtitle, party, amount, case_type FROM cases WHERE id = ?').get(found.caseId)
    if (row === undefined) throw workspaceError(`案件不存在: ${found.caseId}`, 404)
    const updated = [], skipped = []
    for (const name of names) {
      if (String(row[name] ?? '').trim() !== '' && options.overwrite !== true) { skipped.push(name); continue }
      db.prepare(`UPDATE cases SET ${name} = ?, updated_at = ? WHERE id = ?`).run(String(fields[name]), nowIso(), found.caseId)
      updated.push(name)
    }
    return { caseId: found.caseId, extracted: fields, updated, skipped }
  } finally { db.close() }
}

export async function docsBusinessRequest(path, body) {
  if (!process.env.JUSCITE_RUNTIME_URL) throw workspaceError('本机业务接口未接通（docs 净化通道不可用）', 503)
  const url = new URL(path, process.env.JUSCITE_RUNTIME_URL)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') throw workspaceError('业务请求仅允许本机127.0.0.1', 400)
  const headers = { 'content-type': 'application/json' }
  if (process.env.JUSCITE_RUNTIME_TOKEN) headers.authorization = `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}`
  const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) {
    const parts = Array.isArray(result.blocked) ? `；逐部件：${result.blocked.map(e => `${e.part}（${e.reason}）`).join('、')}` : ''
    throw workspaceError(String(result.error ?? result.message ?? `业务接口HTTP ${response.status}`) + parts, response.status)
  }
  return result
}

export async function redactCaseDocx(found, inputPath, outputName = '') {
  const target = resolveInside(found.root, inputPath)
  if (!existsSync(target)) throw workspaceError(`文件不存在: ${inputPath}`, 404)
  if (!target.toLowerCase().endsWith('.docx')) throw workspaceError('目前只支持 .docx（老 .doc 请先另存为 docx）', 400)
  let result
  try { result = redactDocx(await readFile(target)) } catch (error) { throw workspaceError(error instanceof Error ? error.message : String(error), 400) }
  const cleaned = await docsBusinessRequest('/v1/dsh/plugin-api/api/juscite-docs/docx/clean-export', { contentBase64: result.buffer.toString('base64') })
  const outputBytes = Buffer.from(cleaned.contentBase64, 'base64')
  const requested = str(outputName)
  const base = requested === '' ? `${target.slice(target.lastIndexOf(sep) + 1).replace(/\.docx$/i, '')}.redacted.docx` : requested.replace(/[\\/:*?"<>|]/g, '_')
  const outputsDir = join(found.root, 'outputs')
  await mkdir(outputsDir, { recursive: true })
  const outputPath = join(outputsDir, base.toLowerCase().endsWith('.docx') ? base : `${base}.docx`)
  await writeFile(outputPath, outputBytes)
  return { source: relative(found.root, target).split(sep).join('/'), output: relative(found.root, outputPath).split(sep).join('/'), bytes: outputBytes.length, paragraphs: result.paragraphs, changed: result.changed, hits: result.hits, sanitized: cleaned.removed }
}
