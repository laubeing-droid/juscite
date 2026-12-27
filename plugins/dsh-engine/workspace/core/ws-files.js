import { lstat, mkdir, open, readFile, readdir, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, sep } from 'node:path'
import { DOC_WORKER_EXTRACTOR_VERSION } from '../extract.mjs'
import { nowIso } from '../lib/shared.js'
import { SKIP_DIRS, EXTRACTABLE_SET, LIMITS, str, workspaceError, resolveResearchDir, resolveInside } from './ws-paths.js'

export function sanitizeImportName(rawName) {
  return basename(String(rawName ?? '')).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').trim() || 'material'
}

export async function describeEntry(root, fullPath) {
  const resolved = resolveInside(root, relative(root, fullPath))
  const info = await lstat(resolved)
  if (!info.isFile() && !info.isDirectory()) return null
  return {
    name: fullPath.slice(fullPath.lastIndexOf(sep) + 1) || fullPath,
    path: relative(root, fullPath).split(sep).join('/'),
    is_dir: info.isDirectory(), size: info.size, modified_at: info.mtime.toISOString(),
  }
}

export async function walk(root, start, options) {
  const isScan = options?.mode === 'scan', errors = Array.isArray(options?.errors) ? options.errors : []
  const entries = [], queue = [{ dir: start, depth: 0 }]
  while (queue.length > 0 && entries.length < options.limit) {
    const { dir, depth } = queue.shift()
    const relDir = relative(root, dir).split(sep).join('/')
    let children
    try { children = await readdir(resolveInside(root, relDir), { withFileTypes: true }) }
    catch (err) {
      if (isScan) {
        const code = err?.code || 'READ_ERROR'
        errors.push({ path: relDir || '.', code })
        if (code === 'EACCES' || code === 'EPERM') return { ok: false, error: 'scan_permission_denied', path: relDir || '.', code, entries, errors }
      }
      continue
    }
    for (const child of children) {
      if (entries.length >= options.limit) break
      if (isScan && child.name.startsWith('.')) continue
      if (child.isDirectory() && SKIP_DIRS.has(child.name)) continue
      const full = join(dir, child.name)
      if (isScan) { const info = await lstat(full).catch(() => null); if (!info || info.isSymbolicLink()) continue }
      const entry = await describeEntry(root, full).catch(() => null)
      if (entry) {
        if (isScan && !entry.is_dir) entry.extractable = EXTRACTABLE_SET.has(extname(entry.name).toLowerCase())
        entries.push(entry)
      }
      if (child.isDirectory() && depth + 1 < options.depth) queue.push({ dir: full, depth: depth + 1 })
    }
  }
  return isScan ? { ok: true, entries, errors } : entries
}

export function looksBinary(buffer) {
  const end = Math.min(buffer.length, 1024)
  for (let i = 0; i < end; i += 1) if (buffer[i] === 0) return true
  return false
}

export async function readTextFile(root, fullPath, maxBytes, skipOversize = false) {
  const resolved = resolveInside(root, relative(root, fullPath))
  const expected = await lstat(resolved)
  if (!expected.isFile()) throw workspaceError('目标不是普通文件', 400)
  const limit = Math.min(Math.max(Number(maxBytes) || LIMITS.readBytes, 1024), 1048576)
  const file = await open(resolved, 'r')
  try {
    const info = await file.stat()
    if (!info.isFile() || info.dev !== expected.dev || info.ino !== expected.ino || resolveInside(root, relative(root, fullPath)) !== resolved) {
      throw workspaceError('案卷路径在读取前发生变化', 400)
    }
    if (skipOversize && info.size > limit) return null
    const buffer = Buffer.alloc(limit)
    let length = 0
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, length)
      if (!bytesRead) break
      length += bytesRead
    }
    const slice = buffer.subarray(0, length)
    if (looksBinary(slice)) throw workspaceError('目标是二进制文件，无法作为文本读取', 400)
    return { path: relative(root, fullPath).split(sep).join('/'), bytes: info.size, preview_bytes: length, truncated: info.size > length, text: slice.toString('utf8') }
  } finally { await file.close() }
}

export async function searchWorkspace(root, query, limit) {
  const needle = str(query)
  if (needle === '') throw workspaceError('检索关键词不能为空', 400)
  const maxMatches = Math.min(Math.max(Number(limit) || 20, 1), LIMITS.searchMatches)
  const matches = [], queue = [{ dir: root, depth: 0 }], lowerNeedle = needle.toLowerCase()
  let scanned = 0
  while (queue.length > 0 && matches.length < maxMatches && scanned < LIMITS.searchFiles) {
    const { dir, depth } = queue.shift()
    let children
    try { children = await readdir(resolveInside(root, relative(root, dir)), { withFileTypes: true }) } catch { continue }
    for (const child of children) {
      if (matches.length >= maxMatches || scanned >= LIMITS.searchFiles) break
      if (child.isDirectory() && SKIP_DIRS.has(child.name)) continue
      const full = join(dir, child.name)
      if (child.isDirectory()) { if (depth + 1 < LIMITS.depth) queue.push({ dir: full, depth: depth + 1 }); continue }
      if (!(child.isFile() || child.isSymbolicLink())) continue
      const entry = await describeEntry(root, full).catch(() => null)
      if (!entry || entry.is_dir) continue
      scanned += 1
      const relPath = relative(root, full).split(sep).join('/')
      if (child.name.toLowerCase().includes(lowerNeedle)) {
        matches.push({ path: relPath, where: 'name', line: 0, preview: child.name })
        if (matches.length >= maxMatches) break
      }
      if (entry.size > LIMITS.searchFileBytes) continue
      const preview = await readTextFile(root, full, LIMITS.searchFileBytes, true).catch(() => null)
      if (!preview) continue
      const lines = preview.text.split('\n')
      for (let i = 0; i < lines.length; i += 1) {
        if (!lines[i].toLowerCase().includes(lowerNeedle)) continue
        matches.push({ path: relPath, where: 'content', line: i + 1, preview: lines[i].trim().slice(0, 160) })
        if (matches.length >= maxMatches) break
      }
    }
  }
  return { query: needle, scanned, matches }
}

function researchPath(caseId) {
  const key = str(caseId)
  if (key === '') throw workspaceError('缺少案件 id', 400)
  return join(resolveResearchDir(), `${key.replace(/[^A-Za-z0-9._-]/g, '_')}.json`)
}

export function buildResearchProjection(requestedCaseId, record) {
  const cid = str(requestedCaseId), pageId = `research:${cid}`, recCaseId = str(record?.case_id)
  if (cid && recCaseId && recCaseId !== cid) {
    return { ok: false, code: 'research_case_mismatch', error: `研究记录所属案号（${recCaseId}）与请求案号（${cid}）不匹配，拒绝返回他案内容`, projection: { pageId, caseId: cid, matched: false, identitySource: 'case_id', readOnly: true } }
  }
  return { ok: true, projection: { pageId, caseId: cid, matched: true, identitySource: 'case_id', readOnly: true } }
}

export async function readResearch(caseId) {
  const path = researchPath(caseId)
  try { return { logs: {}, ...JSON.parse(await readFile(path, 'utf8')), path } }
  catch (err) {
    if (err && err.code === 'ENOENT') return { case_id: str(caseId), topic: '', notes: '', candidates: [], logs: {}, updated_at: '', path }
    throw workspaceError(`读取研究记录失败（${err?.code || 'parse_error'}）：${err?.message || String(err)}`, 500)
  }
}

export async function saveResearch(caseId, input = {}) {
  const path = researchPath(caseId), current = await readResearch(caseId)
  const candidates = Array.isArray(input.candidates) ? input.candidates.map(e => str(e)).filter(Boolean) : current.candidates
  const logs = { ...(current.logs && typeof current.logs === 'object' ? current.logs : {}) }
  if (input.log_meta && typeof input.log_meta === 'object' && input.log_meta.logId) {
    logs[str(input.log_meta.logId)] = { path: str(input.log_meta.path), topic: str(input.log_meta.topic), date: str(input.log_meta.date) }
  }
  const record = {
    case_id: str(caseId), topic: input.topic === undefined ? current.topic : str(input.topic),
    notes: input.notes === undefined ? current.notes : String(input.notes ?? ''), candidates,
    ...(Object.keys(logs).length ? { logs } : {}), updated_at: nowIso(),
  }
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${JSON.stringify(record, null, 2)}\n`, 'utf8')
  return { ...record, logs, path }
}

const REMOTE_BACKEND_NAMES = ['docling', 'warp', 'docxodus', 'llamaparse']
export const materialStates = new Map()
const materialStatusPath = dataDir => join(dataDir ?? process.env.JUSCITE_DATA_DIR ?? '', 'workspace-data', 'materials', 'status.json')

async function persistMaterialStates(path) {
  const payload = Object.fromEntries(materialStates)
  try { await mkdir(dirname(path), { recursive: true }); await writeFile(path, `${JSON.stringify(payload, null, 2)}\n`, 'utf8') }
  catch (error) { console.error('[materials] 状态落盘失败（内存状态保留）：', error.message) }
}

export async function loadMaterialStates() {
  const path = materialStatusPath()
  let parsed
  try { parsed = JSON.parse(await readFile(path, 'utf8')) } catch { return 0 }
  let recovered = 0
  for (const [materialPath, state] of Object.entries(parsed ?? {})) {
    if (state?.current?.status === 'processing') {
      state.current = { ...state.current, status: 'failed', error: '进程重启前解析未收尾，可重试', updatedAt: nowIso() }
      recovered += 1
    }
    materialStates.set(materialPath, state)
  }
  if (recovered > 0) await persistMaterialStates(path)
  return recovered
}

export async function recordMaterialState(materialPath, revision, status, { extractorVersion, error, quality } = {}) {
  const key = String(materialPath).split(sep).join('/'), existing = materialStates.get(key)
  const entry = { materialPath: key, revision, status, extractorVersion: extractorVersion ?? DOC_WORKER_EXTRACTOR_VERSION, ...(quality && { quality }), ...(error ? { error } : {}), updatedAt: nowIso() }
  let applied = true, casConflict = false
  if (existing?.current?.status === 'processing' && existing.current.revision !== entry.revision) {
    existing.superseded = [...(existing.superseded ?? []), { ...entry, superseded: true }]
    applied = false; casConflict = true
  } else materialStates.set(key, { current: entry, superseded: existing?.superseded ?? [] })
  await persistMaterialStates(materialStatusPath())
  return { applied, casConflict }
}

export const readMaterialState = materialPath => materialStates.get(String(materialPath).split(sep).join('/')) ?? null

export function describeBackends(remoteBackends) {
  return {
    local: { name: 'local', available: true, extractorVersion: DOC_WORKER_EXTRACTOR_VERSION, description: '随包 DocRef worker（PDF 逐页文本层/OCR、多 sheet、老 .doc）' },
    remote: REMOTE_BACKEND_NAMES.map(name => {
      const settings = remoteBackends?.[name], serviceUrl = settings?.service_url ?? settings?.serviceUrl ?? ''
      return { name, available: Boolean(serviceUrl), ...(serviceUrl ? { serviceUrl } : { reason: 'unconfigured' }), apiKey: settings?.api_key || settings?.apiKey ? 'keychain-reference' : undefined }
    }),
  }
}

export const FILE_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    name: { type: 'string', required: true, description: '文件名.' },
    path: { type: 'string', required: true, description: '相对案卷目录的路径（/ 分隔）.' },
    is_dir: { type: 'boolean', required: true, description: '是否目录.' },
    size: { type: 'integer', required: true, description: '字节数.' },
    modified_at: { type: 'string', required: true, description: 'ISO 修改时间.' },
  },
}

export const MATCH_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    path: { type: 'string', required: true, description: '相对路径.' },
    where: { type: 'string', required: true, description: 'name（文件名命中）/ content（正文命中）.' },
    line: { type: 'integer', required: true, description: '行号; 文件名命中为 0.' },
    preview: { type: 'string', required: true, description: '命中摘要.' },
  },
}

export const RESEARCH_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    case_id: { type: 'string', required: true },
    topic: { type: 'string', required: true, description: '检索/研究主题.' },
    notes: { type: 'string', required: true, description: '研究要点（Markdown 文本）.' },
    candidates: { type: 'array', required: true, items: { type: 'string' }, description: '候选法源/判例/材料条目.' },
    logs: { type: 'object', description: '关联检索日志元数据（log_id → {path,topic,date}）.' },
    updated_at: { type: 'string', required: true, description: 'ISO 时间戳; 空表示还没保存过.' },
    path: { type: 'string', required: true, description: '记录文件路径.' },
  },
}
