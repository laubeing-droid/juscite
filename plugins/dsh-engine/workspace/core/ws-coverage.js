import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { extname, join, relative, sep } from 'node:path'
import { SKIP_DIRS, TEXT_EXTENSION_SET, nowIso } from '../lib/shared.js'

const COVERAGE_TEXT_LIMIT = 20 * 1024 * 1024
const coverageError = (code, message, status = 400) => Object.assign(new Error(message), { code, workspaceStatus: status })
const normalizeRel = value => String(value ?? '').replaceAll('\\', '/').replace(/^\.\//, '')
const cacheKey = (caseId, sourceId, revision) => createHash('sha256').update(caseId + '\0' + sourceId + '\0' + revision).digest('hex').slice(0, 32)
const extractText = row => (typeof row?.text === 'string' ? row.text : Array.isArray(row?.pages) ? row.pages.map(p => p?.text ?? '').join('\n') : null)

function codePointIndex(text, utf16Index) {
  let cp = 0
  for (let i = 0; i < utf16Index && i < text.length;) { i += text.codePointAt(i) > 0xffff ? 2 : 1; cp += 1 }
  return cp
}

function utf16Index(text, codePointOffset) {
  let i = 0, cp = 0
  while (i < text.length && cp < codePointOffset) { i += text.codePointAt(i) > 0xffff ? 2 : 1; cp += 1 }
  return i
}

function parseScope(input, caseId) {
  const raw = typeof input.scope === 'string' ? input.scope.trim() : ''
  let kind = 'all', value = ''
  if (raw && !['all', 'case', 'matter'].includes(raw.toLowerCase())) {
    const idx = raw.indexOf(':')
    if (idx > 0) { kind = raw.slice(0, idx).trim().toLowerCase(); value = raw.slice(idx + 1).trim() } else kind = raw.toLowerCase()
  }
  if (input.sourceId || input.materialId) { kind = 'source'; value = String(input.sourceId || input.materialId) }
  else if (input.batchId) { kind = 'batch'; value = String(input.batchId) }
  else if (input.template) { kind = 'template'; value = String(input.template) }
  if (kind === 'case' || kind === 'matter') {
    if (value && value !== caseId) throw coverageError('coverage_scope_denied', '所选事项与案件不一致', 403)
    return { kind: 'all', value: '' }
  }
  const aliases = { 'material-set': 'batch', set: 'batch', collection: 'batch', material: 'source', file: 'source', doc: 'source', document: 'source', original: 'source', single: 'source' }
  kind = aliases[kind] ?? kind
  if (!['all', 'batch', 'source', 'template'].includes(kind)) throw coverageError('coverage_scope_invalid', '不支持的覆盖度范围 scope：' + raw, 400)
  if (kind !== 'all' && !value) throw coverageError('coverage_scope_invalid', 'scope 缺少目标值', 400)
  return { kind, value }
}

function collectVisibleFiles(root, insideRoot) {
  const files = new Map()
  const walk = (dir, depth) => {
    if (depth > 8) return
    let entries; try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) walk(full, depth + 1); continue }
      if (!entry.isFile() || !insideRoot(full)) continue
      let info; try { info = statSync(full) } catch { continue }
      if (!info.isFile()) continue
      const sourceId = normalizeRel(relative(root, full))
      files.set(sourceId, { sourceId, name: entry.name, absolutePath: full, size: info.size, mtimeMs: info.mtimeMs })
    }
  }
  walk(root, 0)
  return files
}

function loadJobLedgers(dataDir, caseId) {
  const jobItemsByMaterial = new Map(), jobResultsByMaterial = new Map()
  if (!dataDir) return { jobItemsByMaterial, jobResultsByMaterial }
  const jobsDir = join(dataDir, 'workspace-data', 'material-jobs', 'jobs')
  if (!existsSync(jobsDir)) return { jobItemsByMaterial, jobResultsByMaterial }
  for (const jobEntry of readdirSync(jobsDir, { withFileTypes: true })) {
    if (!jobEntry.isDirectory()) continue
    const jobDir = join(jobsDir, jobEntry.name)
    let job; try { job = JSON.parse(readFileSync(join(jobDir, 'job.json'), 'utf8')) } catch { continue }
    if (job?.caseId !== caseId) continue
    for (const item of job.items ?? []) {
      const matId = item?.materialId ?? item?.itemId
      if (!matId) continue
      const existing = jobItemsByMaterial.get(matId)
      if (!existing || String(job.updatedAt ?? '') >= String(existing.jobUpdatedAt ?? '')) jobItemsByMaterial.set(matId, { ...item, materialId: matId, jobId: job.id, jobUpdatedAt: job.updatedAt ?? '' })
    }
    const resultsDir = join(jobDir, 'results')
    if (!existsSync(resultsDir)) continue
    for (const resultFile of readdirSync(resultsDir)) {
      if (!resultFile.endsWith('.json')) continue
      try {
        const result = JSON.parse(readFileSync(join(resultsDir, resultFile), 'utf8'))
        const matId = result?.materialId ?? resultFile.slice(0, -5)
        const jobItem = (job.items ?? []).find(i => (i?.materialId ?? i?.itemId) === matId)
        const pages = Array.isArray(result?.pages) ? result.pages : []
        const list = jobResultsByMaterial.get(matId) ?? []
        list.push({ source: 'material-jobs-result', materialId: matId, jobId: job.id, revision: result?.revision ?? jobItem?.revision ?? null, text: typeof result?.text === 'string' ? result.text : pages.map(p => p?.text ?? '').join('\n'), needsOCR: pages.some(p => p?.source === 'missing'), extractorVersion: result?.extractorVersion ?? null })
        jobResultsByMaterial.set(matId, list)
      } catch { /* ignore */ }
    }
  }
  return { jobItemsByMaterial, jobResultsByMaterial }
}

function loadDerivedCacheDir(dataDir, caseId, derivedBySource) {
  const dir = dataDir ? join(dataDir, 'workspace-data', 'materials', 'derived') : ''
  if (!dir || !existsSync(dir)) return dir
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue
    try {
      const row = JSON.parse(readFileSync(join(dir, name), 'utf8'))
      if (row?.caseId === caseId && typeof row.sourceId === 'string') {
        const l = derivedBySource.get(row.sourceId) ?? []
        l.push({ source: 'derived-cache', ...row })
        derivedBySource.set(row.sourceId, l)
      }
    } catch { /* ignore */ }
  }
  return dir
}

function loadDerivedLedger({ dataDir, caseId, root, realRoot, files, insideRoot, resolveInside, batches }) {
  let statusLedger = {}; try { statusLedger = JSON.parse(readFileSync(join(dataDir ?? '', 'workspace-data', 'materials', 'status.json'), 'utf8')) ?? {} } catch { /* ignore */ }
  let manifest = null
  if (dataDir) {
    try { const mf = join(dataDir, 'workspace-data', 'material-jobs', 'cases', Buffer.from(caseId, 'utf8').toString('hex') + '.json'); if (existsSync(mf)) manifest = JSON.parse(readFileSync(mf, 'utf8')) } catch { /* ignore */ }
  }
  let manifestRootOk = false
  if (manifest?.caseRoot) { try { manifestRootOk = realpathSync(manifest.caseRoot) === realRoot } catch { /* ignore */ } }
  const materialsById = new Map()
  if (manifestRootOk && manifest.materials && typeof manifest.materials === 'object') {
    for (const [matId, row] of Object.entries(manifest.materials)) {
      if (row && typeof row.path === 'string' && files.has(normalizeRel(row.path))) materialsById.set(matId, { sourceId: normalizeRel(row.path), revision: row.revision ?? null })
    }
  }
  const batchBySource = new Map()
  for (const row of batches(caseId) ?? []) {
    const real = row?.path ? insideRoot(row.path) : null
    if (!real) continue
    const rel = normalizeRel(relative(root, real))
    if (!files.has(rel)) continue
    const item = row.item ?? {}, matId = item.itemId ?? item.materialId ?? item.materialFid ?? ''
    batchBySource.set(rel, { batchId: row.batch?.batchId ?? '', item, materialId: matId })
    if (matId) materialsById.set(matId, { ...(materialsById.get(matId) ?? {}), sourceId: rel, revision: item.version ?? materialsById.get(matId)?.revision ?? null })
  }
  const { jobItemsByMaterial, jobResultsByMaterial } = loadJobLedgers(dataDir, caseId)
  const mapMaterial = (matId, item) => {
    const direct = materialsById.get(matId)?.sourceId
    if (direct && files.has(direct)) return direct
    for (const c of [item?.path, item?.relativePath]) {
      if (typeof c === 'string' && c) { try { const rel = normalizeRel(relative(root, resolveInside(root, c))); if (files.has(rel)) return rel } catch { /* ignore */ } }
    }
    if (typeof item?.name === 'string' && item.name) { const m = [...files.values()].filter(f => f.name === item.name); if (m.length === 1) return m[0].sourceId }
    return ''
  }
  const derivedBySource = new Map(), jobBySource = new Map()
  for (const [matId, results] of jobResultsByMaterial) {
    const sourceId = mapMaterial(matId, jobItemsByMaterial.get(matId))
    if (!sourceId) continue
    const list = derivedBySource.get(sourceId) ?? []
    for (const row of results) list.push({ ...row, sourceId })
    derivedBySource.set(sourceId, list)
  }
  const derivedCacheDir = loadDerivedCacheDir(dataDir, caseId, derivedBySource)
  for (const [matId, item] of jobItemsByMaterial) { const s = mapMaterial(matId, item); if (s) jobBySource.set(s, item) }
  return { statusLedger, materialsById, batchBySource, jobItemsByMaterial, jobBySource, derivedBySource, derivedCacheDir }
}

async function resolveFileCoverage(file, ctx) {
  const { caseId, ledger, diskHash, derivedFor, extractDetailed, signal } = ctx
  const row = ledger.statusLedger?.[file.sourceId]
  const state = row?.current ?? (row && typeof row === 'object' && Object.hasOwn(row, 'status') ? row : null)
  const batch = ledger.batchBySource.get(file.sourceId) ?? null
  const manifestMatch = [...ledger.materialsById.entries()].find(([, r]) => r.sourceId === file.sourceId) ?? null
  const materialId = batch?.materialId || manifestMatch?.[0] || null
  const jobItem = ledger.jobBySource.get(file.sourceId) ?? (materialId ? ledger.jobItemsByMaterial.get(materialId) : null) ?? null
  const ledgerRevs = [state?.revision, batch?.item?.version, manifestMatch?.[1]?.revision, jobItem?.revision].filter(v => typeof v === 'string' && v)
  const disk = ledgerRevs.some(v => /^[0-9a-f]{16}$/i.test(v)) || !ledgerRevs.length ? diskHash(file) : null
  const validRev = v => (v && (!disk || !/^[0-9a-f]{16}$/i.test(v) || v === disk) ? v : null)
  const stateRev = typeof state?.revision === 'string' && state.revision ? state.revision : null
  const stateStale = Boolean(stateRev && disk && /^[0-9a-f]{16}$/i.test(stateRev) && stateRev !== disk)
  const revision = (stateStale ? null : stateRev) ?? validRev(batch?.item?.version) ?? validRev(manifestMatch?.[1]?.revision) ?? validRev(jobItem?.revision) ?? disk ?? `stat:${file.size}:${Math.trunc(file.mtimeMs)}`
  let status = 'pending', needsOCR = false, error = null, text = null
  const effectiveState = stateStale ? null : state, jobStatus = jobItem?.status
  if (effectiveState) {
    const raw = String(effectiveState.status ?? '')
    if (raw === 'failed') status = 'failed'
    else if (['ready', 'needs_ocr', 'partial'].includes(raw)) {
      status = 'indexed'
      if (raw === 'needs_ocr' || raw === 'partial' || effectiveState.needs_ocr === true || effectiveState.quality?.needs_ocr === true) needsOCR = true
    }
  } else if (['failed', 'rejected'].includes(jobStatus)) status = 'failed'
  else if (!['queued', 'parsing', 'recognizing', 'interrupted', 'paused', 'running', 'done'].includes(jobStatus) && derivedFor(file.sourceId, revision)) status = 'indexed'
  if (jobItem && ((Array.isArray(jobItem.missing) && jobItem.missing.length > 0) || jobItem.quality?.needs_ocr === true || jobItem.needs_ocr === true)) needsOCR = true
  if (status === 'indexed') {
    const derived = derivedFor(file.sourceId, revision), derivedText = derived ? extractText(derived) : null
    if (derived && derivedText !== null) {
      text = derivedText
      if (derived.needsOCR === true || derived.needs_ocr === true || (Array.isArray(derived.pages) && derived.pages.some(p => p?.source === 'missing'))) needsOCR = true
    } else {
      const ext = extname(file.name).toLowerCase(), knownNeedsOcr = needsOCR
      if (file.size <= COVERAGE_TEXT_LIMIT && typeof extractDetailed === 'function' && ext !== '' && (!knownNeedsOcr || TEXT_EXTENSION_SET.has(ext))) {
        try {
          const extracted = await extractDetailed(readFileSync(file.absolutePath), file.name, signal ? { signal } : {})
          text = typeof extracted?.text === 'string' ? extracted.text : (extracted?.pages ?? []).map(p => p?.text ?? '').join('\n')
          if (extracted?.needs_ocr === true || (extracted?.coverage ?? []).some(r => r?.source === 'missing')) needsOCR = true
          if (ledger.derivedCacheDir) {
            try {
              mkdirSync(ledger.derivedCacheDir, { recursive: true })
              const cacheFile = join(ledger.derivedCacheDir, cacheKey(caseId, file.sourceId, revision) + '.json')
              const payload = { caseId, sourceId: file.sourceId, revision, text, needsOCR, extractorVersion: extracted?.extractorVersion ?? null, createdAt: nowIso() }
              const tmp = `${cacheFile}.${randomUUID()}.tmp`
              writeFileSync(tmp, JSON.stringify(payload, null, 2), { encoding: 'utf8', flag: 'wx' }); renameSync(tmp, cacheFile)
              const l = ledger.derivedBySource.get(file.sourceId) ?? []; l.push({ source: 'derived-cache', ...payload }); ledger.derivedBySource.set(file.sourceId, l)
            } catch { /* ignore */ }
          }
        } catch (extractError) { status = 'failed'; error = extractError instanceof Error ? extractError.message : String(extractError); text = null }
      } else if (knownNeedsOcr) text = ''
      else { status = 'pending'; error = '该原件暂无派生文本（未检）' }
    }
  }
  return { ...file, scopeBatchId: batch?.batchId ?? '', batchId: batch?.batchId ?? '', materialId, revision, status, needsOCR: status === 'indexed' && needsOCR, text, error }
}

function searchIndexedSources(indexedSources, q, offset, limit) {
  const hits = []
  let truncated = false
  if (q !== '') {
    for (const source of indexedSources) {
      if (hits.length >= limit) { truncated = true; break }
      const text = typeof source.text === 'string' ? source.text : ''
      if (text === '') continue
      const index = text.indexOf(q, offset > 0 ? utf16Index(text, offset) : 0)
      if (index < 0) continue
      const charStart = codePointIndex(text, index), charEnd = codePointIndex(text, index + q.length)
      const nextIndex = text.indexOf(q, index + q.length)
      const chars = Array.from(text)
      hits.push({
        sourceId: source.sourceId, revision: source.revision, materialId: source.materialId ?? null,
        excerpt: chars.slice(Math.max(0, charStart - 40), Math.min(chars.length, charEnd + 40)).join(''),
        quote: text.slice(index, index + q.length), charStart, charEnd,
        next_offset: nextIndex >= 0 ? codePointIndex(text, nextIndex) : null,
      })
    }
  }
  hits.sort((a, b) => (a.sourceId < b.sourceId ? -1 : a.sourceId > b.sourceId ? 1 : 0))
  if (hits.length > limit) { hits.length = limit; truncated = true }
  return { hits, truncated }
}

export async function findDocumentTextCoverage(input = {}, deps = {}) {
  const { dataDir, readWorkspacePath, resolveInside, batches = () => [], extractDetailed, revisionKey } = deps
  if (typeof readWorkspacePath !== 'function' || typeof resolveInside !== 'function') throw coverageError('coverage_dependency_missing', '覆盖度依赖未接线', 500)
  const caseId = typeof input.caseId === 'string' ? input.caseId.trim() : ''
  if (!caseId) throw coverageError('material_case_required', '缺少案件 id', 400)
  const { root } = readWorkspacePath(caseId), realRoot = realpathSync(root)
  const insideRoot = c => { try { const r = realpathSync(c); return r === realRoot || r.startsWith(realRoot + sep) ? r : null } catch { return null } }
  const scope = parseScope(input, caseId)
  const q = typeof input.q === 'string' ? input.q : ''
  const reqRev = typeof input.revision === 'string' ? input.revision.trim() : ''
  const offRaw = input.offset === undefined || input.offset === null || input.offset === '' ? 0 : Number(input.offset)
  const offset = Number.isSafeInteger(offRaw) && offRaw >= 0 ? offRaw : 0
  const limRaw = Number(input.limit), limit = Math.min(Math.max(Number.isFinite(limRaw) && limRaw >= 1 ? Math.floor(limRaw) : 50, 1), 200)
  const files = collectVisibleFiles(root, insideRoot), hashCache = new Map()
  const diskHash = s => {
    if (hashCache.has(s.sourceId)) return hashCache.get(s.sourceId)
    let v = null; try { if (s.size <= COVERAGE_TEXT_LIMIT && typeof revisionKey === 'function') v = revisionKey(readFileSync(s.absolutePath)) } catch { /* ignore */ }
    hashCache.set(s.sourceId, v); return v
  }
  const ledger = loadDerivedLedger({ dataDir, caseId, root, realRoot, files, insideRoot, resolveInside, batches })
  const derivedFor = (sourceId, rev) => { const m = (ledger.derivedBySource.get(sourceId) ?? []).filter(r => r.revision === rev); return m.length ? m[m.length - 1] : null }
  const sources = []
  for (const file of files.values()) sources.push(await resolveFileCoverage(file, { caseId, ledger, diskHash, derivedFor, extractDetailed, signal: input.signal }))
  let scoped = sources
  if (scope.kind === 'source') {
    const match = scoped.find(s => s.sourceId === scope.value || s.materialId === scope.value)
    if (!match) throw coverageError('material_not_found', '找不到该原件（可能已删除或不在本案案卷内）', 404)
    if (reqRev && reqRev !== match.revision) {
      const hist = derivedFor(match.sourceId, reqRev), histText = hist ? extractText(hist) : null
      if (!hist || histText === null) throw coverageError('material_revision_stale', `该原件无版本 ${reqRev} 的派生文本（当前可见版本 ${match.revision}）；不以最新版替代`, 409)
      scoped = [{ ...match, revision: reqRev, status: 'indexed', needsOCR: hist.needsOCR === true || hist.needs_ocr === true || (Array.isArray(hist.pages) && hist.pages.some(p => p?.source === 'missing')), text: histText, error: null }]
    } else scoped = [match]
  } else if (scope.kind === 'batch') scoped = scoped.filter(s => s.batchId === scope.value)
  else if (scope.kind === 'template') {
    const w = scope.value.toLowerCase()
    scoped = scoped.filter(s => s.sourceId.toLowerCase().includes(w) || s.name.toLowerCase().includes(w) || (w.startsWith('.') && s.sourceId.toLowerCase().endsWith(w)))
  }
  const indexedSources = scoped.filter(s => s.status === 'indexed')
  const counts = { eligible: scoped.length, total: scoped.length, indexed: indexedSources.length, pending: scoped.filter(s => s.status === 'pending').length, failed: scoped.filter(s => s.status === 'failed').length, needsOCR: scoped.filter(s => s.status === 'indexed' && s.needsOCR === true).length }
  const { hits, truncated } = searchIndexedSources(indexedSources, q, offset, limit)
  const scopeLabel = scope.kind === 'all' ? `本案全部材料（${caseId}）` : scope.kind === 'batch' ? `材料集 ${scope.value}` : scope.kind === 'source' ? `单原件 ${scope.value}` : `模板 ${scope.value}`
  const gapText = `已检 ${counts.indexed}/共 ${counts.eligible}（未索引 ${counts.pending}、待OCR ${counts.needsOCR}、失败 ${counts.failed}）`
  const notice = q === '' ? `${scopeLabel}：${gapText}；未提供检索词，仅返回覆盖度。`
    : hits.length > 0 ? `${scopeLabel}：${gapText}；命中 ${hits.length} 份原件（每文档首个命中，继续找全部请用 next_offset 在同一原件 find）。`
      : `${scopeLabel}：${gapText}；已检范围内没有命中——未索引/待OCR/失败部分未检，不能据此认定全案不存在。`
  return {
    caseId, scope: scope.kind, scopeValue: scope.value, scopeLabel, query: q,
    eligible: counts.eligible, total: counts.total, indexed: counts.indexed, pending: counts.pending, failed: counts.failed,
    needsOCR: counts.needsOCR, needs_ocr: counts.needsOCR, coverage: { ...counts }, counts: { ...counts },
    hits, next_offset: null, truncated, complete: true, doesNotProveAbsence: true, notice,
    items: scoped.map(s => ({ sourceId: s.sourceId, revision: s.revision, status: s.status, needsOCR: s.needsOCR === true, ...(s.error ? { error: s.error } : {}) })),
  }
}
