import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, extname, isAbsolute, join, resolve } from 'node:path'
import { revisionKey } from '../extract.mjs'
import { err, pathMaterialId } from './mat-common.js'
import { MATERIAL_JOB_EXTENSIONS, MAX_MATERIAL_BYTES, normalizedRel, writeJsonPretty600 } from './mj-probes.js'

export const manifestPath = (ctx, caseId) => join(ctx.casesDir, Buffer.from(String(caseId), 'utf8').toString('hex') + '.json')

export function loadManifest(ctx, caseId) {
  const path = manifestPath(ctx, caseId)
  if (existsSync(path)) { try { return JSON.parse(readFileSync(path, 'utf8')) } catch { /* rebuild */ } }
  return { caseId, caseRoot: '', materials: {}, warnings: [] }
}

export const saveManifest = (ctx, caseId, manifest) => writeJsonPretty600(manifestPath(ctx, caseId), manifest)

export function materialIdFor(manifest, absolutePath, revision, info) {
  const rel = normalizedRel(manifest.caseRoot, absolutePath)
  for (const [id, row] of Object.entries(manifest.materials)) if (row.path === rel) return id
  const id = pathMaterialId(absolutePath)
  manifest.materials[id] = { path: rel, name: basename(absolutePath), revision, size: info.size }
  return id
}

function walkCaseDir(caseRoot, authorizedRoot, scanned, failedDirs, warnings, directory = caseRoot, depth = 0) {
  if (depth > 6) return
  let entries
  try { entries = readdirSync(directory, { withFileTypes: true }) } catch {
    failedDirs.push(directory)
    warnings.push({ type: 'scan-denied', path: normalizedRel(caseRoot, directory), message: '子目录不可读；其下登记保留，不当作删除' })
    return
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || (authorizedRoot && entry.isSymbolicLink())) continue
    const target = join(directory, entry.name)
    if (entry.isDirectory()) { walkCaseDir(caseRoot, authorizedRoot, scanned, failedDirs, warnings, target, depth + 1); continue }
    if (!MATERIAL_JOB_EXTENSIONS.includes(extname(entry.name).toLowerCase())) continue
    try {
      const info = statSync(target)
      if (!info.isFile()) continue
      const revision = info.size <= MAX_MATERIAL_BYTES ? revisionKey(readFileSync(target)) : 'over-limit:' + String(info.size)
      scanned.push({ absolutePath: target, rel: normalizedRel(caseRoot, target), name: entry.name, size: info.size, mtimeMs: info.mtimeMs, revision })
    } catch (error) {
      warnings.push({ type: 'scan-read-failed', path: normalizedRel(caseRoot, target), message: String(error?.message ?? '读取失败') })
    }
  }
}

function reconcileManifest(manifest, caseRoot, scanned, failedDirs, authorizedRoot, warnings) {
  const failedPrefixes = failedDirs.map(d => normalizedRel(caseRoot, d) + '/')
  const before = new Map(Object.entries(manifest.materials).map(([id, row]) => [row.path, { id, ...row }]))
  const moved = [], deleted = [], updated = [], usedNew = new Set()
  let unchanged = 0
  for (const [rel, row] of before) {
    if (failedPrefixes.some(p => rel.startsWith(p))) { unchanged += 1; continue }
    const current = scanned.find(e => e.rel === rel)
    if (!current) { deleted.push(row); continue }
    usedNew.add(rel)
    if (current.revision === row.revision && current.size === row.size) unchanged += 1
    else {
      updated.push({ id: row.id, path: rel, oldRevision: row.revision, newRevision: current.revision })
      manifest.materials[row.id] = { path: rel, name: current.name, revision: current.revision, size: current.size }
    }
  }
  for (const row of deleted) {
    const cands = scanned.filter(e => !usedNew.has(e.rel) && e.name === row.name && e.size === row.size && e.revision === row.revision)
    if (cands.length === 1) {
      const t = cands[0]
      manifest.materials[row.id] = { path: t.rel, name: t.name, revision: t.revision, size: t.size }
      usedNew.add(t.rel)
      moved.push({ id: row.id, from: row.path, to: t.rel })
    } else if (cands.length > 1) {
      warnings.push({ type: 'ambiguous-move', name: row.name, size: row.size, candidates: cands.map(e => e.rel), message: '同名同大小多候选，不猜：原登记按删除处理、新路径按新材料登记' })
    }
  }
  for (const row of scanned) {
    if (!usedNew.has(row.rel)) manifest.materials[pathMaterialId(row.absolutePath)] = { path: row.rel, name: row.name, revision: row.revision, size: row.size }
  }
  if (authorizedRoot) for (const old of deleted) if (!moved.some(e => e.id === old.id)) delete manifest.materials[old.id]
  return { moved, deleted, updated, unchanged }
}

export async function refreshCase(ctx, input = {}, authorizedRoot) {
  const caseId = String(input.caseId ?? '').trim()
  if (!caseId) err('material_case_required', '缺少案件 id')
  const found = authorizedRoot ?? (ctx.resolveCaseRoot ? ctx.resolveCaseRoot(caseId) : undefined)
  const caseRoot = input.root ? String(input.root) : found?.root
  if (!caseRoot || !isAbsolute(caseRoot) || !existsSync(caseRoot)) err('material_case_root_unavailable', '案件目录未就绪或不存在', 503)
  const manifest = loadManifest(ctx, caseId), previousRoot = manifest.caseRoot
  if (authorizedRoot && previousRoot && resolve(previousRoot) !== resolve(authorizedRoot.root)) err('citation_root_mismatch', '材料登记目录与当前案卷不一致，请先核对登记', 409)
  manifest.caseRoot = caseRoot
  const warnings = [], failedDirs = [], scanned = []
  walkCaseDir(caseRoot, authorizedRoot, scanned, failedDirs, warnings)
  const { moved, deleted, updated, unchanged } = reconcileManifest(manifest, caseRoot, scanned, failedDirs, authorizedRoot, warnings)
  manifest.warnings = warnings
  saveManifest(ctx, caseId, manifest)
  return {
    scan: { added: scanned.length - moved.length - unchanged - updated.length, updated: updated.length, unchanged, deleted: deleted.length - moved.length, moved: moved.length, warnings },
    warnings, moved, updated,
    deletedIds: deleted.filter(row => !moved.some(e => e.id === row.id)).map(row => row.id),
    ...(previousRoot && previousRoot !== caseRoot ? { previousRoot } : {}),
  }
}

export async function relinkCase(ctx, input = {}) {
  const caseId = String(input.caseId ?? '').trim()
  if (!caseId) err('material_case_required', '缺少案件 id')
  const newRoot = String(input.newRoot ?? input.root ?? '')
  if (!newRoot || !isAbsolute(newRoot) || !existsSync(newRoot)) err('material_relink_invalid', '重链目录无效：请选择存在的本机目录', 400)
  try { if (!Array.isArray(readdirSync(newRoot, { withFileTypes: true }))) throw new Error('目录读取异常') }
  catch (error) { err('material_relink_invalid', '重链目录不可读：' + String(error?.message ?? ''), 400) }
  const manifest = loadManifest(ctx, caseId), previous = manifest.caseRoot
  manifest.caseRoot = newRoot
  saveManifest(ctx, caseId, manifest)
  return { caseRoot: newRoot, materials: Object.keys(manifest.materials).length, previousRoot: previous }
}
