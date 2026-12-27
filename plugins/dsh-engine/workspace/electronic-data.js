/**
 * Juscite workspace — 电子数据只读读面（U0366 / A0287-A0288 接口子集）。
 * @module @juscite/dsh-workspace/electronic-data
 */
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, extname, isAbsolute, join } from 'node:path'
import { loopback } from './research.js'
import { ensureDirSync, nowIso, sha256Hex, writeJsonAtomicSync } from './lib/shared.js'
import {
  ELECTRONIC_PREFIX, PREVIEW_ROWS_PER_PAGE, MAX_SOURCE_BYTES, SUPPORTED_EXTENSIONS,
  checkSealed, failEdata, inspectElectronicSource, parseCsvText, scanElectronicDirectory,
} from './materials-lib/edata-parsers.js'

export { ELECTRONIC_PREFIX, PREVIEW_ROWS_PER_PAGE, parseCsvText, scanElectronicDirectory }

function loadJsonArray(filePath, key, errCode, errMsg) {
  try {
    const data = JSON.parse(readFileSync(filePath, 'utf8'))
    return Array.isArray(data[key]) ? data : { [key]: [] }
  } catch (error) {
    if (error.code === 'ENOENT') return { [key]: [] }
    failEdata(errCode, errMsg, 503)
  }
}

function verifySourceFile(source) {
  if (!existsSync(source.path)) failEdata('electronic_source_missing', '原件文件已不在所选路径；请重新登记', 404)
  if (realpathSync(source.path) !== source.path) failEdata('electronic_source_changed', '原件路径已改向', 409)
  if (source.kind === 'sqlite') checkSealed(source.path)
  const info = statSync(source.path)
  if (!info.isFile() || info.size !== source.sizeBytes) failEdata('electronic_source_changed', '原件已改变或替换；请重新登记后查看', 409)
  const fingerprint = sha256Hex(readFileSync(source.path))
  if (fingerprint !== source.fingerprint) failEdata('electronic_source_changed', '原件内容已改变；请重新登记后查看', 409)
  return fingerprint
}

function registerElectronicSource(registryPath, { caseId, path } = {}) {
  if (typeof path !== 'string' || !isAbsolute(path)) failEdata('electronic_path_required', '请选择本机电子数据文件的绝对路径')
  const resolved = realpathSync(path), info = statSync(resolved)
  if (!info.isFile()) failEdata('electronic_file_required', '所选路径不是文件')
  if (info.size > MAX_SOURCE_BYTES) failEdata('electronic_file_too_large', '文件超过 64 MB 登记上限')
  const fingerprint = sha256Hex(readFileSync(resolved))
  const kind = SUPPORTED_EXTENSIONS.get(extname(resolved).toLowerCase()) ?? null
  const registry = loadJsonArray(registryPath, 'sources', 'electronic_registry_unavailable', '电子源登记簿不可读')
  const owner = typeof caseId === 'string' && caseId ? caseId : null
  const active = registry.sources.find(e => !e.superseded && e.path === resolved && e.caseId === owner)
  if (active?.fingerprint === fingerprint) return { ok: true, source: active, reused: true }
  const revision = (active?.revision ?? 0) + 1
  if (active) active.superseded = true
  const source = {
    id: sha256Hex(JSON.stringify([owner, resolved, revision, fingerprint])).slice(0, 16),
    caseId: owner, displayName: basename(resolved), fileName: basename(resolved), path: resolved,
    sizeBytes: info.size, fingerprint, kind, supported: kind !== null, revision, registeredAt: nowIso(),
  }
  registry.sources.push(source)
  writeJsonAtomicSync(registryPath, registry, 0o600)
  return { ok: true, source }
}

function scanAndRecordDirectory(scanPath, caseRoot, subpath = '') {
  const result = scanElectronicDirectory(caseRoot, subpath)
  const registry = loadJsonArray(scanPath, 'scans', 'electronic_scan_registry_unavailable', '电子源扫描登记簿不可读')
  const key = sha256Hex((process.platform === 'win32' ? result.caseRoot.toLowerCase() : result.caseRoot) + '|' + result.subpath).slice(0, 16)
  const previous = registry.scans.find(row => row.key === key)
  const priorByPath = new Map((previous?.sources ?? []).map(row => [row.path, row]))
  for (const row of result.sources) {
    const prior = priorByPath.get(row.path)
    if (!prior) continue
    row.revision = prior.sourceId === row.sourceId && prior.sourceId !== null ? (Number(prior.revision) || 1) : (Number(prior.revision) || 1) + 1
  }
  const record = { key, caseRoot: result.caseRoot, subpath: result.subpath, scannedAt: result.scannedAt, counts: result.counts, warnings: result.warnings, truncated: result.truncated, sources: result.sources }
  registry.scans = registry.scans.filter(row => row.key !== key)
  registry.scans.push(record)
  writeJsonAtomicSync(scanPath, registry, 0o600)
  return { ...result, key }
}

export function createElectronicDataService({ dataDir } = {}) {
  if (!isAbsolute(dataDir || '')) failEdata('electronic_storage_unavailable', '电子数据存储目录尚未配置', 503)
  const registryDir = ensureDirSync(join(dataDir, 'electronic'))
  const registryPath = join(registryDir, 'sources.json')
  const scanPath = join(registryDir, 'scans.json')
  const readSource = id => {
    const source = loadJsonArray(registryPath, 'sources', 'electronic_registry_unavailable', '电子源登记簿不可读').sources.find(e => e.id === String(id || ''))
    if (!source) failEdata('electronic_source_not_found', '找不到该电子数据源；请重新登记原件', 404)
    if (source.superseded) failEdata('electronic_source_changed', '来源已换版', 409)
    return source
  }
  const inspect = (mode, input, signal) => inspectElectronicSource(readSource, verifySourceFile, mode, input, signal)
  return {
    registerSource: input => registerElectronicSource(registryPath, input),
    listSources: () => ({ ok: true, sources: loadJsonArray(registryPath, 'sources', 'electronic_registry_unavailable', '电子源登记簿不可读').sources.filter(e => !e.superseded) }),
    readSource,
    scanDirectory: (caseRoot, subpath = '') => scanAndRecordDirectory(scanPath, caseRoot, subpath),
    listScans: ({ caseRoot, subpath } = {}) => {
      const { scans } = loadJsonArray(scanPath, 'scans', 'electronic_scan_registry_unavailable', '电子源扫描登记簿不可读')
      const wantedRoot = typeof caseRoot === 'string' && caseRoot ? (() => { try { return realpathSync(caseRoot) } catch { return null } })() : null
      return { scans: scans.filter(r => (wantedRoot === null || r.caseRoot === wantedRoot) && (subpath === undefined || r.subpath === (subpath ?? ''))) }
    },
    getSourceProfile: (sourceId, signal) => inspect('profile', { sourceId }, signal),
    listRows: (input, signal) => inspect(input.q ? 'search' : 'rows', input, signal),
    searchRows: (input, signal) => inspect('search', input, signal),
  }
}

async function checkElectronicAccess(ctx, caseId, request, action = 'view') {
  if (process.env.JUSCITE_TEAM_MODE !== '1') return
  if (!caseId) failEdata('electronic_case_required', '团队模式须先选择案件', 403)
  const result = await loopback('/v1/dsh/plugin-api/api/juscite-cases/access/check', {
    method: 'POST', body: { resourceType: 'case', resourceId: caseId, action },
    requestHeaders: new Headers(ctx.connection.requestHeaders?.() ?? request.headers), signal: request.signal,
  })
  if (!result.allowed || result.caseId !== caseId) failEdata('electronic_case_denied', '案件不可访问', 403)
}

export function mountElectronicDataRoutes(ctx, options = {}) {
  const service = createElectronicDataService(options)
  const access = (caseId, request, action = 'view') => checkElectronicAccess(ctx, caseId, request, action)
  const routes = [
    ...['profile', 'rows', 'search'].map(mode => [mode, ['GET', 'HEAD'], async request => {
      const input = Object.fromEntries(new URL(request.url).searchParams)
      const source = service.readSource(input.sourceId)
      if (input.caseId && input.caseId !== source.caseId) failEdata('electronic_case_denied', '来源不属于此案', 403)
      await access(source.caseId, request)
      return mode === 'profile' ? service.getSourceProfile(input.sourceId, request.signal)
        : mode === 'rows' ? service.listRows(input, request.signal) : service.searchRows(input, request.signal)
    }]),
    ['sources', ['GET', 'HEAD', 'POST'], async request => {
      if (request.method === 'POST') {
        const input = await request.json()
        await access(input.caseId, request, 'edit')
        return service.registerSource(input)
      }
      const caseId = new URL(request.url).searchParams.get('caseId')
      await access(caseId, request)
      return { ok: true, sources: service.listSources().sources.filter(s => !caseId || s.caseId === caseId) }
    }],
    ['scan', ['GET', 'HEAD', 'POST'], async request => {
      if (request.method === 'POST') {
        const input = await request.json()
        await access(input.caseId, request, 'edit')
        return service.scanDirectory(input.caseRoot ?? input.case_root ?? input.root, input.subpath ?? '')
      }
      const q = new URL(request.url).searchParams
      await access(q.get('caseId'), request)
      return { ok: true, ...service.listScans({ caseRoot: q.get('caseRoot') ?? q.get('root') ?? undefined, subpath: q.has('subpath') ? q.get('subpath') : undefined }) }
    }],
  ]
  for (const [path, methods, handler] of routes) ctx.effect(() => ctx.connection.fetch.register({ path: ELECTRONIC_PREFIX + path, methods, requestBody: 'buffered', async fetch(request) {
    try { return Response.json(await handler(request), { headers: { 'cache-control': 'no-store' } }) }
    catch (error) {
      if (request.signal.aborted) return Response.json({ ok: false, error: 'electronic_cancelled' }, { status: 499 })
      return Response.json({ ok: false, error: error.code || 'electronic_operation_failed', message: error.message }, { status: error.status || error.workspaceStatus || 400 })
    }
  } }))
  return service
}
