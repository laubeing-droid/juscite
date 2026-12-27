import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { NamedApiError } from '../shared.js'
import {
  ZIP_MAX_FILE_BYTES,
  sha256Hex,
  normalizeCaseNo,
  sanitizeFilename,
  uniqueDest,
  validateZipEntryName,
  buildZipStore,
  parseZipBounded,
} from './bundle-zip.js'

const SCHEMA_VERSION = 1
const MANIFEST_NAME = 'manifest.json'
const MATERIALS_DIR = 'materials'

const readFileSha256Stream = (filePath) => new Promise((resolve, reject) => {
  const h = createHash('sha256'), s = createReadStream(filePath)
  s.on('data', (chunk) => h.update(chunk))
  s.on('end', () => resolve(h.digest('hex')))
  s.on('error', reject)
})

function resolveEvidenceDir(s, caseId) {
  if (s.materials?.caseEvidenceDir) return s.materials.caseEvidenceDir(caseId)
  if (s.evPaths?.caseRoot) return join(s.evPaths.caseRoot, 'cases', caseId, 'evidence')
  return join(dirname(s.evidenceStore.dbPath), 'juscite.evidence.board', 'cases', caseId, 'evidence')
}

function resolveDiskPath(s, evRow) {
  if (s.materials?.resolveEvidenceDiskPath) return s.materials.resolveEvidenceDiskPath(evRow)
  return join(resolveEvidenceDir(s, evRow.caseId), evRow.fileName)
}

function listCasesAll(s) {
  if (typeof s.registry.cases.list === 'function') return s.registry.cases.list({ limit: 500 })
  return s.db.prepare('SELECT * FROM cases ORDER BY created_at DESC').all()
    .map((r) => ({ id: r.id, name: r.title ?? r.name ?? '', caseNo: r.case_no ?? null, summary: r.summary ?? null }))
}

export function exportCaseBundleOp(s, caseId, options = {}) {
  const cleanCaseId = typeof caseId === 'string' ? caseId.trim() : ''
  const c = s.registry.cases.get(cleanCaseId)
  if (!c) throw new NamedApiError('not_found', `案件不存在: ${caseId}`, 404)
  const includeFacts = options.includeFacts !== false
  const filterIds = Array.isArray(options.evidenceIds) && options.evidenceIds.length > 0 ? new Set(options.evidenceIds.map(String)) : null
  const allEv = s.evidenceStore.listByCase(cleanCaseId)
  const selected = filterIds ? allEv.filter((e) => filterIds.has(e.id)) : allEv
  const zipEntries = [], manifestFiles = []
  const excluded = [
    { name: '<notes_and_todos>', reason: 'excluded_by_policy_notes_todos' },
    { name: '<keychain_secrets>', reason: 'excluded_by_policy_secrets' },
  ]
  selected.forEach((ev, idx) => {
    if (ev.kind === 'ai_artifact' || ev.kind === 'forensic_run') { excluded.push({ name: ev.name, evidenceId: ev.id, reason: 'ai_artifact' }); return }
    const mat = s.db.prepare('SELECT * FROM case_materials WHERE case_id = ? AND evidence_id = ?').get(cleanCaseId, ev.id)
    const diskPath = resolveDiskPath(s, ev)
    if (!diskPath || !existsSync(diskPath)) { excluded.push({ name: ev.name, evidenceId: ev.id, reason: 'missing_file' }); return }
    const bytes = readFileSync(diskPath)
    if (bytes.length > ZIP_MAX_FILE_BYTES) { excluded.push({ name: ev.name, evidenceId: ev.id, reason: 'exceeds_max_file_size', bytes: bytes.length }); return }
    const rel = `${MATERIALS_DIR}/${idx}_${sanitizeFilename(ev.name)}`
    zipEntries.push({ name: rel, data: bytes })
    manifestFiles.push({
      name: ev.name, rel, sha256: sha256Hex(bytes), size: bytes.length, sourceRevision: Number(ev.revision ?? 1), evidenceId: ev.id,
      category: mat?.category ?? '', side: mat?.side ?? 'party', type: mat?.type ?? '', purposeNote: mat?.purpose_note ?? '', contentNote: mat?.content_note ?? '',
    })
  })
  const parties = includeFacts ? (s.registry.cases.listParties(cleanCaseId) || []).map((p) => p.name) : []
  const manifest = {
    schema: SCHEMA_VERSION, version: SCHEMA_VERSION, caseId: c.id, name: c.title ?? c.name ?? '',
    caseNo: c.caseNo ?? c.case_no ?? null, parties: includeFacts ? parties.join('、') : '',
    summary: includeFacts ? (c.summary ?? null) : null, exportedAt: new Date().toISOString(), files: manifestFiles, excluded,
  }
  zipEntries.push({ name: MANIFEST_NAME, data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') })
  const zipBuffer = buildZipStore(zipEntries)
  return { ok: true, caseId: c.id, manifest, fileCount: manifestFiles.length, excludedCount: excluded.length, bytes: zipBuffer.length, zipBase64: zipBuffer.toString('base64') }
}

function readBundleManifest(zipPath) {
  if (typeof zipPath !== 'string' || !zipPath.trim() || !existsSync(zipPath)) {
    throw new NamedApiError('file_missing', `资料包文件不存在: ${zipPath}`, 404)
  }
  const parsed = parseZipBounded(readFileSync(zipPath))
  if (!parsed.entries.has(MANIFEST_NAME)) return { parsed, error: parsed.error || 'missing_manifest', reason: 'missing_manifest' }
  const mRes = parsed.readEntry(MANIFEST_NAME)
  if (!mRes.ok) return { parsed, error: mRes.reason, reason: mRes.reason }
  let manifest
  try { manifest = JSON.parse(mRes.bytes.toString('utf8')) } catch { return { parsed, error: 'invalid_manifest_json', reason: 'invalid_manifest_json' } }
  if ((manifest.version ?? manifest.schema) !== SCHEMA_VERSION) return { parsed, error: 'unsupported_manifest_version', reason: 'unsupported_manifest_version' }
  return { parsed, manifest }
}

export function previewCaseBundleOp(s, zipPath, targetCaseIdHint) {
  const { parsed, manifest, error, reason } = readBundleManifest(zipPath)
  if (error) {
    const violations = reason === 'missing_manifest' && parsed.violations.length ? parsed.violations : [...parsed.violations, { name: MANIFEST_NAME, reason }]
    return { ok: false, error, violations, candidates: [], files: [] }
  }
  const normNo = normalizeCaseNo(manifest.caseNo ?? manifest.case_no ?? ''), candidates = []
  for (const item of listCasesAll(s)) {
    const localNorm = normalizeCaseNo(item.caseNo ?? item.case_no ?? '')
    const caseNoMatch = Boolean(normNo && localNorm && localNorm === normNo)
    const hintMatch = Boolean(targetCaseIdHint && item.id === targetCaseIdHint)
    if (caseNoMatch || hintMatch) {
      candidates.push({ caseId: item.id, name: item.title ?? item.name ?? '', caseNo: item.caseNo ?? item.case_no ?? null, matchReason: caseNoMatch ? 'normalized_case_no' : 'target_hint' })
    }
  }
  const files = []
  for (const bf of (Array.isArray(manifest.files) ? manifest.files : [])) {
    const rel = bf.rel || bf.name, nameErr = validateZipEntryName(rel)
    if (nameErr) { files.push({ name: bf.name, rel, listedSha256: bf.sha256 ?? null, sha256: null, bytes: 0, hashMatch: false, status: 'rejected', reason: nameErr }); continue }
    const res = parsed.readEntry(rel)
    if (!res.ok) { files.push({ name: bf.name, rel, listedSha256: bf.sha256 ?? null, sha256: null, bytes: 0, hashMatch: false, status: 'rejected', reason: res.reason }); continue }
    const actualSha = sha256Hex(res.bytes), hashMatch = Boolean(bf.sha256 && actualSha === String(bf.sha256).toLowerCase())
    files.push({ name: bf.name, rel, listedSha256: bf.sha256 ?? null, sha256: actualSha, bytes: res.size, hashMatch, status: hashMatch ? 'ok' : 'hash_mismatch', reason: hashMatch ? null : 'manifest_sha256_mismatch' })
  }
  return {
    ok: parsed.ok && files.every((f) => f.hashMatch),
    manifest: {
      version: manifest.version ?? manifest.schema, caseId: manifest.caseId ?? null, name: manifest.name ?? '',
      caseNo: manifest.caseNo ?? manifest.case_no ?? null, parties: manifest.parties ?? '',
      summary: manifest.summary ?? null, excluded: Array.isArray(manifest.excluded) ? manifest.excluded : [],
    },
    candidates, files, violations: parsed.violations,
  }
}

function insertMergedMaterial(s, { targetId, bf, fileName, sourcePath, size, sha256, maxOrder, purposeNote, now }) {
  const newEvId = `ev_${randomUUID()}`, matId = `mat_${randomUUID()}`
  s.evidenceStore.insert({ id: newEvId, caseId: targetId, name: bf.name, fileName, sourcePath, tag: null, size, sha256, createdAt: now, updatedAt: now })
  if (sourcePath) {
    s.db.prepare('INSERT OR REPLACE INTO material_file_refs (evidence_id, case_id, sha256, canonical_path, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(newEvId, targetId, sha256, sourcePath, now)
  }
  s.db.prepare(
    `INSERT INTO case_materials
     (id, case_id, evidence_id, category, side, type, party_ids_json, authority, group_order,
      content_note, purpose_note, metadata_json, metadata_revision, source, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, '[]', '', ?, ?, ?, '{}', 1, 'merge', ?, ?)`,
  ).run(matId, targetId, newEvId, bf.category ?? '', bf.side ?? 'party', bf.type ?? '', maxOrder, bf.contentNote ?? '', purposeNote, now, now)
  return { newEvId, matId }
}

async function indexTargetEvidence(s, targetId) {
  const existingBySha = new Map(), existingPurposeKeys = new Set()
  for (const ev of s.evidenceStore.listByCase(targetId)) {
    const diskPath = resolveDiskPath(s, ev)
    const realSha = (diskPath && existsSync(diskPath)) ? await readFileSha256Stream(diskPath) : (ev.sha256 || null)
    if (realSha) {
      if (!existingBySha.has(realSha)) existingBySha.set(realSha, { ev, diskPath })
      const mat = s.db.prepare('SELECT purpose_note FROM case_materials WHERE case_id = ? AND evidence_id = ?').get(targetId, ev.id)
      existingPurposeKeys.add(`${realSha}|${ev.name}|${mat?.purpose_note ?? ''}`)
    }
  }
  return { existingBySha, existingPurposeKeys }
}

function resolveFieldMerge(target, manifest, confirm) {
  const filledFields = [], fieldConflicts = []
  const check = (field, tVal, sVal) => {
    if (!sVal) return
    if (tVal && tVal !== sVal) fieldConflicts.push({ field, targetValue: tVal, sourceValue: sVal, kept: 'target' })
    else if (!tVal && confirm) filledFields.push(field)
  }
  const srcCaseNo = String(manifest.caseNo ?? manifest.case_no ?? '').trim()
  const srcSummary = String(manifest.summary ?? '').trim()
  check('caseNo', String(target.caseNo ?? target.case_no ?? '').trim(), srcCaseNo)
  check('summary', String(target.summary ?? '').trim(), srcSummary)
  return { filledFields, fieldConflicts, srcCaseNo, srcSummary }
}

function applyBundleFilesInTx(s, { targetId, parsed, manifest, existingBySha, existingPurposeKeys, destDir, options, stagedFiles }) {
  const added = [], skipped = [], failed = [], linksAdded = [], now = Date.now()
  let maxOrder = Number(s.db.prepare('SELECT COALESCE(MAX(group_order), 0) AS m FROM case_materials WHERE case_id = ?').get(targetId).m)
  for (const bf of (Array.isArray(manifest.files) ? manifest.files : [])) {
    const rel = bf.rel || bf.name, nameErr = validateZipEntryName(rel)
    if (nameErr) { failed.push({ name: bf.name, rel, reason: nameErr }); continue }
    const entryRes = parsed.readEntry(rel)
    if (!entryRes.ok) { failed.push({ name: bf.name, rel, reason: entryRes.reason }); continue }
    const actualSha = sha256Hex(entryRes.bytes)
    if (bf.sha256 && actualSha !== String(bf.sha256).toLowerCase()) {
      failed.push({ name: bf.name, rel, reason: 'manifest_sha256_mismatch', listedSha256: bf.sha256, actualSha256: actualSha })
      continue
    }
    const purposeNote = typeof bf.purposeNote === 'string' ? bf.purposeNote : '', linkKey = `${actualSha}|${bf.name}|${purposeNote}`
    if (existingBySha.has(actualSha)) {
      skipped.push({ name: bf.name, sha256: actualSha, reason: 'duplicate_content' })
      if (!existingPurposeKeys.has(linkKey)) {
        const { ev: baseEv, diskPath: basePath } = existingBySha.get(actualSha)
        const { newEvId, matId } = insertMergedMaterial(s, { targetId, bf, fileName: baseEv.fileName, sourcePath: basePath, size: entryRes.size, sha256: actualSha, maxOrder: ++maxOrder, purposeNote, now })
        existingPurposeKeys.add(linkKey)
        linksAdded.push({ materialId: matId, evidenceId: newEvId, name: bf.name, purposeNote, sha256: actualSha, reusedOriginal: true })
      }
      continue
    }
    const dest = uniqueDest(destDir, bf.name)
    writeFileSync(dest, entryRes.bytes, { mode: 0o600 })
    stagedFiles.push(dest)
    if (options._failAfterStageAt === added.length) throw new Error('injected_merge_failure')
    const storedName = dest.split(/[\\/]/).at(-1)
    const { newEvId, matId } = insertMergedMaterial(s, { targetId, bf, fileName: storedName, sourcePath: dest, size: entryRes.size, sha256: actualSha, maxOrder: ++maxOrder, purposeNote, now })
    existingBySha.set(actualSha, { ev: { id: newEvId, fileName: storedName }, diskPath: dest })
    existingPurposeKeys.add(linkKey)
    added.push({ materialId: matId, evidenceId: newEvId, name: bf.name, sha256: actualSha, bytes: entryRes.size, source: 'merge' })
  }
  return { added, skipped, failed, linksAdded }
}

export async function mergeCaseBundleOp(s, zipPath, targetCaseId, options = {}) {
  if (typeof zipPath !== 'string' || !zipPath.trim() || !existsSync(zipPath)) {
    throw new NamedApiError('file_missing', `资料包文件不存在: ${zipPath}`, 404)
  }
  const parsed = parseZipBounded(readFileSync(zipPath))
  if (!parsed.entries.has(MANIFEST_NAME)) throw new NamedApiError('invalid_bundle', '资料包缺 manifest.json', 400, { violations: parsed.violations })
  const mRes = parsed.readEntry(MANIFEST_NAME)
  if (!mRes.ok) throw new NamedApiError('invalid_bundle', `读取清单失败: ${mRes.reason}`, 400, { violations: parsed.violations })
  const manifest = JSON.parse(mRes.bytes.toString('utf8'))
  if ((manifest.version ?? manifest.schema) !== SCHEMA_VERSION) throw new NamedApiError('unsupported_bundle_version', '资料包版本不匹配', 400)
  let createdNew = false, target = targetCaseId ? s.registry.cases.get(String(targetCaseId)) : null
  if (targetCaseId && !target) throw new NamedApiError('not_found', `目标案件不存在: ${targetCaseId}`, 404)
  if (!target) {
    if (!options.createNew) throw new NamedApiError('validation_error', '请指定 targetCaseId 或显式传 createNew=true', 400)
    target = s.registry.cases.create({
      title: (manifest.name && String(manifest.name).trim()) || '合并导入的案件',
      caseNo: manifest.caseNo ?? manifest.case_no ?? null, summary: manifest.summary ?? null,
    })
    createdNew = true
  }
  const { existingBySha, existingPurposeKeys } = await indexTargetEvidence(s, target.id)
  const { filledFields, fieldConflicts, srcCaseNo, srcSummary } = resolveFieldMerge(target, manifest, options.confirm)
  const destDir = resolveEvidenceDir(s, target.id), stagedFiles = []
  mkdirSync(destDir, { recursive: true })
  const txStarted = !s.db.isTransaction
  if (txStarted) s.db.exec('BEGIN IMMEDIATE')
  let outcome
  try {
    outcome = applyBundleFilesInTx(s, { targetId: target.id, parsed, manifest, existingBySha, existingPurposeKeys, destDir, options, stagedFiles })
    if (options.confirm && filledFields.length > 0 && typeof s.registry.cases.update === 'function') {
      const patch = {}
      if (filledFields.includes('caseNo')) patch.caseNo = srcCaseNo
      if (filledFields.includes('summary')) patch.summary = srcSummary
      s.registry.cases.update(target.id, patch)
    }
    if (txStarted) s.db.exec('COMMIT')
  } catch (error) {
    if (txStarted && s.db.isTransaction) try { s.db.exec('ROLLBACK') } catch {}
    for (const p of stagedFiles) try { rmSync(p, { force: true }) } catch {}
    throw error
  }
  const { added, skipped, failed, linksAdded } = outcome
  s.registry.cases.appendAudit?.('case.bundle.merge', target.id, { added: added.length, skipped: skipped.length, failed: failed.length, linksAdded: linksAdded.length })
  return {
    targetCaseId: target.id, targetCaseName: target.title ?? target.name ?? '', createdNew,
    added: added.length, skipped: skipped.length, deduped: skipped.length, failed,
    addedItems: added, skippedItems: skipped, linksAdded, filledFields, fieldConflicts, violations: parsed.violations,
  }
}
