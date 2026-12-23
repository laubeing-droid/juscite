/**
 * Juscite cases — 案件资料包导出/预览/合并（P12-W10 / A0496）。
 *
 * 来源：CaseWorkspace (PolyForm Noncommercial License 1.0.0 — 原文见 upstream/case-bundle/LICENSE.txt；
 *       **不得重新标注为 MIT**，商业用途须另获版权人书面授权)
 *   原文件：src-tauri/src/case_bundle/mod.rs（逐字节副本见 upstream/case-bundle/mod.rs）
 *   改了什么：
 *     - 将 CaseManifest / BundleFile / preview_case_bundle / merge_into / sanitize_filename / unique_dest
 *       转写为 Node.js ESM，接入 EvidenceStore / registry.cases / case_materials。
 *     - 用 node:zlib + 内置 STORE 读写器实现 ZIP（零第三方依赖），补齐外边界限制：
 *       entry ≤ 2000、总解压量 ≤ 512MiB、单文件 ≤ 100MiB、规范相对路径，超限逐项具名拒绝。
 *     - 预览按全半角归一案号列出全部候选（不按首命中自动合并），逐文件实际读字节算 SHA-256。
 *     - 合并先验真实字节 SHA-256 再去重（拒绝伪造 manifest hash），同内容复用原件但保留不同
 *       标题/证明目的链接；新材料标 source='merge' 独立登记（防 W08 重扫重复入卷）；
 *       BEGIN IMMEDIATE 单事务失败 ROLLBACK 并删暂存文件，零孤儿文件可重试。
 *     - 导出默认不含密钥密码、对方人工笔记/待办，excluded 理由逐项列出。
 *
 * 登记见 plugins/dsh-engine/PROVENANCE.md P12-W10。
 */
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, parse as parsePath } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { NamedApiError } from './index.js'
import { ensureMaterialsSchema } from './materials.js'

const SCHEMA_VERSION = 1
const MANIFEST_NAME = 'manifest.json'
const MATERIALS_DIR = 'materials'

export const ZIP_MAX_ENTRIES = 2000
export const ZIP_MAX_TOTAL_BYTES = 512 * 1024 * 1024
export const ZIP_MAX_FILE_BYTES = 100 * 1024 * 1024

// Standard IEEE 802.3 CRC-32 table
const CRC_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
  CRC_TABLE[i] = c >>> 0
}
function crc32(buf) {
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

/** 案号归一：全角转半角 + 去空白 + 小写。 */
export function normalizeCaseNo(raw) {
  if (typeof raw !== 'string') return ''
  let out = ''
  for (const ch of raw) {
    const code = ch.charCodeAt(0)
    if (code === 0x3000) continue
    const normalized = (code >= 0xff01 && code <= 0xff5e) ? String.fromCharCode(code - 0xfee0) : ch
    if (!/\s/.test(normalized)) out += normalized.toLowerCase()
  }
  return out
}

/** 跨平台文件名清洗（移植自 CaseWorkspace mod.rs:459 sanitize_filename）。 */
export function sanitizeFilename(name) {
  let s = ''
  for (const ch of String(name ?? '')) {
    const code = ch.charCodeAt(0)
    if ('<>:"/\\|?*'.includes(ch) || code < 0x20) s += '_'
    else s += ch
  }
  s = s.replace(/[ .]+$/, '')
  if (!s) s = 'file'
  const stem = parsePath(s).name.toUpperCase()
  const reserved = new Set(['CON', 'PRN', 'AUX', 'NUL', 'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9', 'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9'])
  if (reserved.has(stem)) s = `_${s}`
  return s
}

/** 目标目录内不覆盖重名（移植自 CaseWorkspace mod.rs:494 unique_dest）。 */
export function uniqueDest(dir, name) {
  const safe = sanitizeFilename(name)
  let candidate = join(dir, safe)
  if (!existsSync(candidate)) return candidate
  const p = parsePath(safe)
  const stem = p.name || 'file'
  const ext = p.ext || ''
  for (let i = 1; ; i++) {
    candidate = join(dir, `${stem}_${i}${ext}`)
    if (!existsSync(candidate)) return candidate
  }
}

/** 规范相对路径校验：拒绝对路径 / 盘符 / 反斜杠 / `..` / 控制字符。 */
export function validateZipEntryName(rawName) {
  const name = String(rawName ?? '')
  if (!name) return 'empty_entry_name'
  if (name.includes('\0') || /[\x00-\x1f]/.test(name)) return 'control_char_in_name'
  if (name.includes('\\')) return 'backslash_not_allowed'
  if (name.startsWith('/')) return 'absolute_path_not_allowed'
  if (/^[A-Za-z]:/.test(name)) return 'drive_letter_not_allowed'
  const parts = name.split('/')
  if (parts.some((seg) => seg === '..')) return 'path_traversal_not_allowed'
  if (parts.some((seg) => seg === '.')) return 'dot_segment_not_allowed'
  return null
}

/** 写最小标准 ZIP（STORE 方法，无压缩依赖）。 */
export function buildZipStore(entries) {
  const localParts = []
  const centralParts = []
  let offset = 0

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8')
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data)
    const crc = crc32(data)

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4) // version needed
    local.writeUInt16LE(0x0800, 6) // UTF-8 flag
    local.writeUInt16LE(0, 8) // STORE
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)

    localParts.push(local, nameBuf, data)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8) // UTF-8
    central.writeUInt16LE(0, 10) // STORE
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    centralParts.push(central, nameBuf)

    offset += local.length + nameBuf.length + data.length
  }

  const centralBuf = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralBuf, eocd])
}

/**
 * 解析 ZIP 中央目录并执行外边界校验（兼容 STORE 与 DEFLATE）。
 * 不会盲目解压超限条目；所有违规按条目具名收集。
 */
export function parseZipBounded(buf, limits = {}) {
  const maxEntries = limits.maxEntries ?? ZIP_MAX_ENTRIES
  const maxTotalBytes = limits.maxTotalBytes ?? ZIP_MAX_TOTAL_BYTES
  const maxFileBytes = limits.maxFileBytes ?? ZIP_MAX_FILE_BYTES

  const violations = []
  const entries = new Map()

  // 查找 EOCD（末尾最多 65557 字节）
  const minOffset = Math.max(0, buf.length - 65557)
  let eocdOffset = -1
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i
      break
    }
  }
  if (eocdOffset < 0) {
    return { ok: false, error: 'invalid_zip_no_eocd', violations: [{ name: '<archive>', reason: 'invalid_zip_no_eocd' }], entries }
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10)
  const centralSize = buf.readUInt32LE(eocdOffset + 12)
  const centralOffset = buf.readUInt32LE(eocdOffset + 16)

  if (totalEntries > maxEntries) {
    violations.push({ name: '<archive>', reason: 'exceeds_max_entries', count: totalEntries, limit: maxEntries })
  }
  if (centralOffset + centralSize > buf.length) {
    return { ok: false, error: 'invalid_zip_truncated_central_dir', violations: [...violations, { name: '<archive>', reason: 'truncated_central_dir' }], entries }
  }

  let cursor = centralOffset
  let totalDeclared = 0
  let seen = 0

  while (cursor + 46 <= buf.length && seen < totalEntries) {
    if (buf.readUInt32LE(cursor) !== 0x02014b50) {
      violations.push({ name: `<entry_${seen}>`, reason: 'bad_central_signature' })
      break
    }
    const method = buf.readUInt16LE(cursor + 10)
    const compSize = buf.readUInt32LE(cursor + 20)
    const uncompSize = buf.readUInt32LE(cursor + 24)
    const nameLen = buf.readUInt16LE(cursor + 28)
    const extraLen = buf.readUInt16LE(cursor + 30)
    const commentLen = buf.readUInt16LE(cursor + 32)
    const localOffset = buf.readUInt32LE(cursor + 42)
    const name = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8')
    cursor += 46 + nameLen + extraLen + commentLen
    seen += 1

    const nameErr = validateZipEntryName(name)
    if (nameErr) {
      violations.push({ name, reason: nameErr })
      continue
    }
    if (uncompSize > maxFileBytes) {
      violations.push({ name, reason: 'exceeds_max_file_size', bytes: uncompSize, limit: maxFileBytes })
      continue
    }
    totalDeclared += uncompSize
    if (totalDeclared > maxTotalBytes) {
      violations.push({ name, reason: 'exceeds_max_total_size', totalBytes: totalDeclared, limit: maxTotalBytes })
      continue
    }
    if (method !== 0 && method !== 8) {
      violations.push({ name, reason: `unsupported_compression_${method}` })
      continue
    }

    entries.set(name, { name, method, compSize, uncompSize, localOffset })
  }

  function readEntry(name) {
    const meta = entries.get(name)
    if (!meta) return { ok: false, reason: 'entry_missing' }
    if (meta.localOffset + 30 > buf.length || buf.readUInt32LE(meta.localOffset) !== 0x04034b50) {
      return { ok: false, reason: 'bad_local_header' }
    }
    const localNameLen = buf.readUInt16LE(meta.localOffset + 26)
    const localExtraLen = buf.readUInt16LE(meta.localOffset + 28)
    const dataStart = meta.localOffset + 30 + localNameLen + localExtraLen
    const dataEnd = dataStart + meta.compSize
    if (dataEnd > buf.length) return { ok: false, reason: 'truncated_entry_data' }
    const raw = buf.subarray(dataStart, dataEnd)
    let bytes
    if (meta.method === 0) {
      bytes = Buffer.from(raw)
    } else {
      try {
        bytes = inflateRawSync(raw, { maxOutputLength: maxFileBytes })
      } catch (e) {
        return { ok: false, reason: e?.code === 'ERR_BUFFER_TOO_LARGE' ? 'exceeds_max_file_size' : 'inflate_failed' }
      }
    }
    if (bytes.length > maxFileBytes) {
      return { ok: false, reason: 'exceeds_max_file_size' }
    }
    return { ok: true, bytes, size: bytes.length }
  }

  return { ok: violations.length === 0, violations, entries, totalEntries: seen, readEntry }
}

/** 从本地文件读取字节（供流式/测试一致性） */
function readFileSha256Stream(filePath) {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256')
    const s = createReadStream(filePath)
    s.on('data', (chunk) => h.update(chunk))
    s.on('end', () => resolve(h.digest('hex')))
    s.on('error', reject)
  })
}

export function createCaseBundleService(registry, deps = {}) {
  const db = registry.cases.db
  const evidenceStore = deps.evidenceStore
  const materials = deps.materials ?? null
  const evPaths = deps.evPaths ?? null
  if (!evidenceStore) throw new Error('createCaseBundleService requires deps.evidenceStore')
  ensureMaterialsSchema(db)

  function resolveEvidenceDir(caseId) {
    if (materials?.caseEvidenceDir) return materials.caseEvidenceDir(caseId)
    if (evPaths?.caseRoot) return join(evPaths.caseRoot, 'cases', caseId, 'evidence')
    return join(dirname(evidenceStore.dbPath), 'juscite.evidence.board', 'cases', caseId, 'evidence')
  }

  function resolveDiskPath(evRow) {
    if (materials?.resolveEvidenceDiskPath) return materials.resolveEvidenceDiskPath(evRow)
    return join(resolveEvidenceDir(evRow.caseId), evRow.fileName)
  }

  function listCasesAll() {
    if (typeof registry.cases.list === 'function') return registry.cases.list({ limit: 500 })
    const rows = db.prepare('SELECT * FROM cases ORDER BY created_at DESC').all()
    return rows.map((r) => ({ id: r.id, name: r.title ?? r.name ?? '', caseNo: r.case_no ?? null, summary: r.summary ?? null }))
  }

  function exportCaseBundle(caseId, options = {}) {
    const cleanCaseId = typeof caseId === 'string' ? caseId.trim() : ''
    const c = registry.cases.get(cleanCaseId)
    if (!c) throw new NamedApiError('not_found', `案件不存在: ${caseId}`, 404)
    const includeFacts = options.includeFacts !== false
    const filterIds = Array.isArray(options.evidenceIds) && options.evidenceIds.length > 0
      ? new Set(options.evidenceIds.map(String))
      : null

    const allEv = evidenceStore.listByCase(cleanCaseId)
    const selected = filterIds ? allEv.filter((e) => filterIds.has(e.id)) : allEv

    const zipEntries = []
    const manifestFiles = []
    const excluded = [
      { name: '<notes_and_todos>', reason: 'excluded_by_policy_notes_todos' },
      { name: '<keychain_secrets>', reason: 'excluded_by_policy_secrets' },
    ]

    selected.forEach((ev, idx) => {
      if (ev.kind === 'ai_artifact' || ev.kind === 'forensic_run') {
        excluded.push({ name: ev.name, evidenceId: ev.id, reason: 'ai_artifact' })
        return
      }
      const mat = db.prepare('SELECT * FROM case_materials WHERE case_id = ? AND evidence_id = ?').get(cleanCaseId, ev.id)
      const diskPath = resolveDiskPath(ev)
      if (!diskPath || !existsSync(diskPath)) {
        excluded.push({ name: ev.name, evidenceId: ev.id, reason: 'missing_file' })
        return
      }
      const bytes = readFileSync(diskPath)
      if (bytes.length > ZIP_MAX_FILE_BYTES) {
        excluded.push({ name: ev.name, evidenceId: ev.id, reason: 'exceeds_max_file_size', bytes: bytes.length })
        return
      }
      const safeName = sanitizeFilename(ev.name)
      const rel = `${MATERIALS_DIR}/${idx}_${safeName}`
      zipEntries.push({ name: rel, data: bytes })
      manifestFiles.push({
        name: ev.name,
        rel,
        sha256: sha256Hex(bytes),
        size: bytes.length,
        sourceRevision: Number(ev.revision ?? 1),
        evidenceId: ev.id,
        category: mat?.category ?? '',
        side: mat?.side ?? 'party',
        type: mat?.type ?? '',
        purposeNote: mat?.purpose_note ?? '',
        contentNote: mat?.content_note ?? '',
      })
    })

    const parties = includeFacts ? (registry.cases.listParties(cleanCaseId) || []).map((p) => p.name) : []
    const manifest = {
      schema: SCHEMA_VERSION,
      version: SCHEMA_VERSION,
      caseId: c.id,
      name: c.title ?? c.name ?? '',
      caseNo: c.caseNo ?? c.case_no ?? null,
      parties: includeFacts ? parties.join('、') : '',
      summary: includeFacts ? (c.summary ?? null) : null,
      exportedAt: new Date().toISOString(),
      files: manifestFiles,
      excluded,
    }
    zipEntries.push({ name: MANIFEST_NAME, data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8') })
    const zipBuffer = buildZipStore(zipEntries)

    return {
      ok: true,
      caseId: c.id,
      manifest,
      fileCount: manifestFiles.length,
      excludedCount: excluded.length,
      bytes: zipBuffer.length,
      zipBase64: zipBuffer.toString('base64'),
    }
  }

  function previewCaseBundle(zipPath, targetCaseIdHint) {
    if (typeof zipPath !== 'string' || !zipPath.trim() || !existsSync(zipPath)) {
      throw new NamedApiError('file_missing', `资料包文件不存在: ${zipPath}`, 404)
    }
    const buf = readFileSync(zipPath)
    const parsed = parseZipBounded(buf)
    if (!parsed.entries.has(MANIFEST_NAME)) {
      return {
        ok: false,
        error: parsed.error || 'missing_manifest',
        violations: parsed.violations.length ? parsed.violations : [{ name: MANIFEST_NAME, reason: 'missing_manifest' }],
        candidates: [],
        files: [],
      }
    }
    const mRes = parsed.readEntry(MANIFEST_NAME)
    if (!mRes.ok) {
      return { ok: false, error: mRes.reason, violations: [...parsed.violations, { name: MANIFEST_NAME, reason: mRes.reason }], candidates: [], files: [] }
    }
    let manifest
    try {
      manifest = JSON.parse(mRes.bytes.toString('utf8'))
    } catch {
      return { ok: false, error: 'invalid_manifest_json', violations: [...parsed.violations, { name: MANIFEST_NAME, reason: 'invalid_manifest_json' }], candidates: [], files: [] }
    }
    if ((manifest.version ?? manifest.schema) !== SCHEMA_VERSION) {
      return { ok: false, error: 'unsupported_manifest_version', violations: [...parsed.violations, { name: MANIFEST_NAME, reason: 'unsupported_manifest_version' }], candidates: [], files: [] }
    }

    // 归一全半角/空格案号，列出全部匹配候选案件（不按首命中自动合并）
    const normNo = normalizeCaseNo(manifest.caseNo ?? manifest.case_no ?? '')
    const allCases = listCasesAll()
    const candidates = []
    for (const item of allCases) {
      const localNorm = normalizeCaseNo(item.caseNo ?? item.case_no ?? '')
      const caseNoMatch = Boolean(normNo && localNorm && localNorm === normNo)
      const hintMatch = Boolean(targetCaseIdHint && item.id === targetCaseIdHint)
      if (caseNoMatch || hintMatch) {
        candidates.push({
          caseId: item.id,
          name: item.title ?? item.name ?? '',
          caseNo: item.caseNo ?? item.case_no ?? null,
          matchReason: caseNoMatch ? 'normalized_case_no' : 'target_hint',
        })
      }
    }

    // 逐文件实际读字节算 SHA-256 并与 manifest 核对
    const files = []
    for (const bf of (Array.isArray(manifest.files) ? manifest.files : [])) {
      const rel = bf.rel || bf.name
      const nameErr = validateZipEntryName(rel)
      if (nameErr) {
        files.push({ name: bf.name, rel, listedSha256: bf.sha256 ?? null, sha256: null, bytes: 0, hashMatch: false, status: 'rejected', reason: nameErr })
        continue
      }
      const res = parsed.readEntry(rel)
      if (!res.ok) {
        files.push({ name: bf.name, rel, listedSha256: bf.sha256 ?? null, sha256: null, bytes: 0, hashMatch: false, status: 'rejected', reason: res.reason })
        continue
      }
      const actualSha = sha256Hex(res.bytes)
      const hashMatch = Boolean(bf.sha256 && actualSha === String(bf.sha256).toLowerCase())
      files.push({
        name: bf.name,
        rel,
        listedSha256: bf.sha256 ?? null,
        sha256: actualSha,
        bytes: res.size,
        hashMatch,
        status: hashMatch ? 'ok' : 'hash_mismatch',
        reason: hashMatch ? null : 'manifest_sha256_mismatch',
      })
    }

    return {
      ok: parsed.ok && files.every((f) => f.hashMatch),
      manifest: {
        version: manifest.version ?? manifest.schema,
        caseId: manifest.caseId ?? null,
        name: manifest.name ?? '',
        caseNo: manifest.caseNo ?? manifest.case_no ?? null,
        parties: manifest.parties ?? '',
        summary: manifest.summary ?? null,
        excluded: Array.isArray(manifest.excluded) ? manifest.excluded : [],
      },
      candidates,
      files,
      violations: parsed.violations,
    }
  }

  async function mergeCaseBundle(zipPath, targetCaseId, options = {}) {
    if (typeof zipPath !== 'string' || !zipPath.trim() || !existsSync(zipPath)) {
      throw new NamedApiError('file_missing', `资料包文件不存在: ${zipPath}`, 404)
    }
    const buf = readFileSync(zipPath)
    const parsed = parseZipBounded(buf)
    if (!parsed.entries.has(MANIFEST_NAME)) {
      throw new NamedApiError('invalid_bundle', '资料包缺 manifest.json', 400, { violations: parsed.violations })
    }
    const mRes = parsed.readEntry(MANIFEST_NAME)
    if (!mRes.ok) {
      throw new NamedApiError('invalid_bundle', `读取清单失败: ${mRes.reason}`, 400, { violations: parsed.violations })
    }
    const manifest = JSON.parse(mRes.bytes.toString('utf8'))
    if ((manifest.version ?? manifest.schema) !== SCHEMA_VERSION) {
      throw new NamedApiError('unsupported_bundle_version', '资料包版本不匹配', 400)
    }

    let createdNew = false
    let target = targetCaseId ? registry.cases.get(String(targetCaseId)) : null
    if (targetCaseId && !target) throw new NamedApiError('not_found', `目标案件不存在: ${targetCaseId}`, 404)
    if (!target) {
      if (!options.createNew) throw new NamedApiError('validation_error', '请指定 targetCaseId 或显式传 createNew=true', 400)
      target = registry.cases.create({
        title: (manifest.name && String(manifest.name).trim()) || '合并导入的案件',
        caseNo: manifest.caseNo ?? manifest.case_no ?? null,
        summary: manifest.summary ?? null,
      })
      createdNew = true
    }

    // 目标现有字节哈希集合（按实际文件内容哈希，若缺失回退已记录 sha256）
    const existingBySha = new Map()
    const existingPurposeKeys = new Set()
    const existingEvRows = evidenceStore.listByCase(target.id)
    for (const ev of existingEvRows) {
      const diskPath = resolveDiskPath(ev)
      let realSha = ev.sha256 || null
      if (diskPath && existsSync(diskPath)) {
        realSha = await readFileSha256Stream(diskPath)
      }
      if (realSha) {
        if (!existingBySha.has(realSha)) existingBySha.set(realSha, { ev, diskPath })
        const mat = db.prepare('SELECT purpose_note FROM case_materials WHERE case_id = ? AND evidence_id = ?').get(target.id, ev.id)
        existingPurposeKeys.add(`${realSha}|${ev.name}|${mat?.purpose_note ?? ''}`)
      }
    }

    // 目标方登记字段冲突检查（绝不静默覆盖非空值）
    const filledFields = []
    const fieldConflicts = []
    const targetCaseNo = String(target.caseNo ?? target.case_no ?? '').trim()
    const srcCaseNo = String(manifest.caseNo ?? manifest.case_no ?? '').trim()
    if (srcCaseNo) {
      if (targetCaseNo && targetCaseNo !== srcCaseNo) {
        fieldConflicts.push({ field: 'caseNo', targetValue: targetCaseNo, sourceValue: srcCaseNo, kept: 'target' })
      } else if (!targetCaseNo && options.confirm) {
        filledFields.push('caseNo')
      }
    }
    const targetSummary = String(target.summary ?? '').trim()
    const srcSummary = String(manifest.summary ?? '').trim()
    if (srcSummary) {
      if (targetSummary && targetSummary !== srcSummary) {
        fieldConflicts.push({ field: 'summary', targetValue: targetSummary, sourceValue: srcSummary, kept: 'target' })
      } else if (!targetSummary && options.confirm) {
        filledFields.push('summary')
      }
    }

    const destDir = resolveEvidenceDir(target.id)
    mkdirSync(destDir, { recursive: true })

    const stagedFiles = []
    const added = []
    const skipped = []
    const failed = []
    const linksAdded = []

    const txStarted = !db.isTransaction
    if (txStarted) db.exec('BEGIN IMMEDIATE')
    try {
      const now = Date.now()
      let maxOrder = Number(
        db.prepare('SELECT COALESCE(MAX(group_order), 0) AS m FROM case_materials WHERE case_id = ?').get(target.id).m,
      )

      for (const bf of (Array.isArray(manifest.files) ? manifest.files : [])) {
        const rel = bf.rel || bf.name
        const nameErr = validateZipEntryName(rel)
        if (nameErr) {
          failed.push({ name: bf.name, rel, reason: nameErr })
          continue
        }
        const entryRes = parsed.readEntry(rel)
        if (!entryRes.ok) {
          failed.push({ name: bf.name, rel, reason: entryRes.reason })
          continue
        }
        // 强制实际读字节算 SHA-256，绝不先信 manifest hash！
        const actualSha = sha256Hex(entryRes.bytes)
        if (bf.sha256 && actualSha !== String(bf.sha256).toLowerCase()) {
          failed.push({
            name: bf.name,
            rel,
            reason: 'manifest_sha256_mismatch',
            listedSha256: bf.sha256,
            actualSha256: actualSha,
          })
          continue
        }

        const purposeNote = typeof bf.purposeNote === 'string' ? bf.purposeNote : ''
        const linkKey = `${actualSha}|${bf.name}|${purposeNote}`

        if (existingBySha.has(actualSha)) {
          // 字节已存在：跳过写入新物理文件；若标题/证明目的不同则补一条业务链接（不丢链接！）
          skipped.push({ name: bf.name, sha256: actualSha, reason: 'duplicate_content' })
          if (!existingPurposeKeys.has(linkKey)) {
            const { ev: baseEv, diskPath: basePath } = existingBySha.get(actualSha)
            const newEvId = `ev_${randomUUID()}`
            evidenceStore.insert({
              id: newEvId,
              caseId: target.id,
              name: bf.name,
              fileName: baseEv.fileName,
              sourcePath: basePath,
              tag: null,
              size: entryRes.size,
              sha256: actualSha,
              createdAt: now,
              updatedAt: now,
            })
            if (basePath) {
              db.prepare(
                'INSERT OR REPLACE INTO material_file_refs (evidence_id, case_id, sha256, canonical_path, created_at) VALUES (?, ?, ?, ?, ?)',
              ).run(newEvId, target.id, actualSha, basePath, now)
            }
            const matId = `mat_${randomUUID()}`
            db.prepare(
              `INSERT INTO case_materials
               (id, case_id, evidence_id, category, side, type, party_ids_json, authority, group_order,
                content_note, purpose_note, metadata_json, metadata_revision, source, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, '[]', '', ?, ?, ?, '{}', 1, 'merge', ?, ?)`,
            ).run(matId, target.id, newEvId, bf.category ?? '', bf.side ?? 'party', bf.type ?? '', ++maxOrder, bf.contentNote ?? '', purposeNote, now, now)
            existingPurposeKeys.add(linkKey)
            linksAdded.push({ materialId: matId, evidenceId: newEvId, name: bf.name, purposeNote, sha256: actualSha, reusedOriginal: true })
          }
          continue
        }

        // 真正的新字节：先落受控目录（记录 stagedFiles 以便失败清理），再入库标 source='merge'
        const dest = uniqueDest(destDir, bf.name)
        writeFileSync(dest, entryRes.bytes, { mode: 0o600 })
        stagedFiles.push(dest)
        if (options._failAfterStageAt === added.length) {
          throw new Error('injected_merge_failure')
        }
        const storedName = dest.split(/[\\/]/).at(-1)
        const newEvId = `ev_${randomUUID()}`
        evidenceStore.insert({
          id: newEvId,
          caseId: target.id,
          name: bf.name,
          fileName: storedName,
          sourcePath: dest,
          tag: null,
          size: entryRes.size,
          sha256: actualSha,
          createdAt: now,
          updatedAt: now,
        })
        db.prepare(
          'INSERT OR REPLACE INTO material_file_refs (evidence_id, case_id, sha256, canonical_path, created_at) VALUES (?, ?, ?, ?, ?)',
        ).run(newEvId, target.id, actualSha, dest, now)
        const matId = `mat_${randomUUID()}`
        db.prepare(
          `INSERT INTO case_materials
           (id, case_id, evidence_id, category, side, type, party_ids_json, authority, group_order,
            content_note, purpose_note, metadata_json, metadata_revision, source, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, '[]', '', ?, ?, ?, '{}', 1, 'merge', ?, ?)`,
        ).run(matId, target.id, newEvId, bf.category ?? '', bf.side ?? 'party', bf.type ?? '', ++maxOrder, bf.contentNote ?? '', purposeNote, now, now)

        existingBySha.set(actualSha, { ev: { id: newEvId, fileName: storedName }, diskPath: dest })
        existingPurposeKeys.add(linkKey)
        added.push({ materialId: matId, evidenceId: newEvId, name: bf.name, sha256: actualSha, bytes: entryRes.size, source: 'merge' })
      }

      if (options.confirm && filledFields.length > 0 && typeof registry.cases.update === 'function') {
        const patch = {}
        if (filledFields.includes('caseNo')) patch.caseNo = srcCaseNo
        if (filledFields.includes('summary')) patch.summary = srcSummary
        registry.cases.update(target.id, patch)
      }

      if (txStarted) db.exec('COMMIT')
    } catch (error) {
      if (txStarted && db.isTransaction) {
        try { db.exec('ROLLBACK') } catch {}
      }
      // 清理本批已写暂存文件，确保零孤儿文件可重试
      for (const p of stagedFiles) {
        try { rmSync(p, { force: true }) } catch {}
      }
      throw error
    }

    registry.cases.appendAudit?.('case.bundle.merge', target.id, {
      added: added.length,
      skipped: skipped.length,
      failed: failed.length,
      linksAdded: linksAdded.length,
    })

    return {
      targetCaseId: target.id,
      targetCaseName: target.title ?? target.name ?? '',
      createdNew,
      added: added.length,
      skipped: skipped.length,
      deduped: skipped.length,
      failed,
      addedItems: added,
      skippedItems: skipped,
      linksAdded,
      filledFields,
      fieldConflicts,
      violations: parsed.violations,
    }
  }

  return {
    exportCaseBundle,
    previewCaseBundle,
    mergeCaseBundle,
  }
}

export function exportCaseBundle(svc, caseId, options) { return svc.exportCaseBundle(caseId, options) }
export function previewCaseBundle(svc, zipPath, targetCaseIdHint) { return svc.previewCaseBundle(zipPath, targetCaseIdHint) }
export function mergeCaseBundle(svc, zipPath, targetCaseId, options) { return svc.mergeCaseBundle(zipPath, targetCaseId, options) }

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})

export function mountCaseBundle(ctx, registry, deps = {}) {
  const svc = createCaseBundleService(registry, deps)
  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases/bundle${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return json(await handler(request))
      } catch (error) {
        if (error instanceof NamedApiError) {
          return json({ code: error.code, message: error.message, ...(error.extra ?? {}) }, error.status)
        }
        if (error instanceof SyntaxError) {
          return json({ code: 'invalid_json', message: error.message }, 400)
        }
        return json({ code: 'internal_error', message: error instanceof Error ? error.message : String(error) }, 500)
      }
    },
  }), `juscite-cases: /api/juscite-cases/bundle${path}`)

  const readJson = async (req) => {
    const raw = await req.text()
    return raw.trim() ? JSON.parse(raw) : {}
  }

  route('/export', ['POST'], async (req) => {
    const b = await readJson(req)
    return svc.exportCaseBundle(b.caseId, { evidenceIds: b.evidenceIds, includeFacts: b.includeFacts })
  })
  route('/preview', ['POST'], async (req) => {
    const b = await readJson(req)
    return svc.previewCaseBundle(b.zipPath, b.targetCaseIdHint)
  })
  route('/merge', ['POST'], async (req) => {
    const b = await readJson(req)
    return svc.mergeCaseBundle(b.zipPath, b.targetCaseId, {
      confirm: Boolean(b.confirm),
      createNew: Boolean(b.createNew),
      fillEmptyFields: b.fillEmptyFields !== false,
    })
  })

  return svc
}
