import { createHash, randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import { NamedApiError, parseJsonSafe } from '../shared.js'
import { runImmediate } from './tx.js'
import { caseEvidenceDir, resolveEvidenceDiskPath, isFileMissing } from './materials-bind.js'

const sha256File = (filePath) => createHash('sha256').update(readFileSync(filePath)).digest('hex')

/** 检测 PDF 是否加密并可选验证密码。 */
export function inspectPdfEncryption(filePath, password) {
  if (extname(filePath).toLowerCase() !== '.pdf') return { encrypted: false, passwordValid: null, method: 'header' }
  const hasPass = typeof password === 'string' && password.length > 0
  const pyCode = `
import json, sys
p = sys.argv[1]
pw = sys.argv[2] if len(sys.argv) > 2 else ''
try:
    from pypdf import PdfReader
    r = PdfReader(p)
    if not r.is_encrypted:
        print(json.dumps({'encrypted': False, 'passwordValid': None, 'method': 'pypdf'}))
    elif not pw:
        print(json.dumps({'encrypted': True, 'passwordValid': None, 'method': 'pypdf'}))
    else:
        res = r.decrypt(pw)
        print(json.dumps({'encrypted': True, 'passwordValid': bool(res > 0), 'method': 'pypdf'}))
except Exception as e:
    raw = open(p, 'rb').read(65536)
    enc = b'/Encrypt' in raw
    print(json.dumps({'encrypted': enc, 'passwordValid': None if not (enc and pw) else False, 'method': 'header', 'err': str(e)[:120]}))
`
  const pyRes = spawnSync('py', ['-X', 'utf8', '-c', pyCode, filePath, ...(hasPass ? [password] : [])], {
    encoding: 'utf8', windowsHide: true, timeout: 8000,
  })
  if (pyRes.status === 0 && pyRes.stdout.trim()) {
    try {
      const parsed = JSON.parse(pyRes.stdout.trim().split(/\r?\n/).at(-1))
      if (parsed && typeof parsed.encrypted === 'boolean') return parsed
    } catch {}
  }
  try {
    const enc = readFileSync(filePath).subarray(0, 65536).includes(Buffer.from('/Encrypt'))
    return { encrypted: enc, passwordValid: enc && hasPass ? false : null, method: 'header' }
  } catch {
    return { encrypted: false, passwordValid: null, method: 'header' }
  }
}

async function savePdfPasswordToKeychain(keychain, evidenceId, sha256, password) {
  if (!keychain || typeof password !== 'string' || !password) return { stored: false, reason: 'unavailable' }
  const key = `pdf-pw-${evidenceId}-${String(sha256 || '').slice(0, 8)}`.slice(0, 128)
  try {
    if (typeof keychain.set === 'function') { await keychain.set(key, password); return { stored: true, key } }
    if (typeof keychain.setSecret === 'function') { await keychain.setSecret(key, password); return { stored: true, key } }
    return { stored: false, reason: 'unsupported_interface' }
  } catch { return { stored: false, reason: 'keychain_error' } }
}

async function ingestLocalVolumeFile(s, cleanCaseId, localPath, payload, password) {
  if (!existsSync(localPath) || !lstatSync(localPath).isFile()) throw new NamedApiError('file_missing', `本地文件不存在: ${localPath}`, 404)
  const enc = inspectPdfEncryption(localPath, password)
  let locked = false
  if (enc.encrypted) {
    if (!password) locked = true
    else if (enc.passwordValid === false) throw new NamedApiError('invalid_pdf_password', 'PDF 密码错误，未创建卷宗', 400)
  }
  const fileSha = sha256File(localPath), stat = statSync(localPath), now = Date.now(), evId = `ev_${randomUUID()}`
  const displayName = typeof payload.fileName === 'string' && payload.fileName.trim() ? payload.fileName.trim() : (localPath.split(/[\\/]/).at(-1) || 'volume.pdf')
  const existingEv = s.evidenceStore.db.prepare('SELECT * FROM evidence WHERE sha256 = ? ORDER BY created_at ASC, rowid ASC LIMIT 1').get(fileSha)
  let deduplicatedOriginal = false, canonicalEvidenceId = null, storedName, canonicalPath, size
  if (existingEv) {
    deduplicatedOriginal = true; canonicalEvidenceId = existingEv.id
    canonicalPath = resolveEvidenceDiskPath(s, { id: existingEv.id, caseId: existingEv.case_id, fileName: existingEv.file_name, sha256: existingEv.sha256 })
    storedName = existingEv.file_name; size = Number(existingEv.size)
  } else {
    const dir = caseEvidenceDir(s, cleanCaseId)
    mkdirSync(dir, { recursive: true })
    storedName = `${evId}${extname(displayName) || extname(localPath) || '.pdf'}`
    canonicalPath = join(dir, storedName)
    const tmp = `${canonicalPath}.${randomUUID()}.part`
    copyFileSync(localPath, tmp); renameSync(tmp, canonicalPath); size = stat.size
  }
  s.evidenceStore.insert({ id: evId, caseId: cleanCaseId, name: displayName, fileName: storedName, sourcePath: localPath, tag: null, size, sha256: fileSha, createdAt: now, updatedAt: now })
  s.db.prepare('INSERT OR REPLACE INTO material_file_refs (evidence_id, case_id, sha256, canonical_path, created_at) VALUES (?, ?, ?, ?, ?)').run(evId, cleanCaseId, fileSha, canonicalPath, now)
  const passwordStored = enc.encrypted && password ? (await savePdfPasswordToKeychain(s.keychain, evId, fileSha, password)).stored : false
  return { evId, fileSha, deduplicatedOriginal, canonicalEvidenceId, locked, passwordStored }
}

export async function registerVolumeOp(s, caseId, payload = {}) {
  const cleanCaseId = typeof caseId === 'string' ? caseId.trim() : ''
  if (!s.registry.cases.get(cleanCaseId)) throw new NamedApiError('not_found', `案件不存在: ${caseId}`, 404)
  const volumeNo = typeof payload.volumeNo === 'string' ? payload.volumeNo.trim() : ''
  const volName = typeof payload.name === 'string' ? payload.name.trim() : ''
  if (!volumeNo) throw new NamedApiError('validation_error', 'volumeNo 不能为空', 400)
  if (!volName) throw new NamedApiError('validation_error', '卷名 name 不能为空', 400)
  const localPath = typeof payload.path === 'string' && payload.path.trim() ? payload.path.trim() : null
  const workspaceEvId = typeof payload.evidenceId === 'string' && payload.evidenceId.trim() ? payload.evidenceId.trim() : null
  const password = typeof payload.password === 'string' ? payload.password : ''
  let info = { evId: null, fileSha: null, deduplicatedOriginal: false, canonicalEvidenceId: null, locked: false, passwordStored: false }
  if (localPath) info = await ingestLocalVolumeFile(s, cleanCaseId, localPath, payload, password)
  else if (workspaceEvId) {
    const ev = s.evidenceStore.get(workspaceEvId)
    if (!ev) throw new NamedApiError('not_found', `工作区证据不存在: ${workspaceEvId}`, 404)
    const diskPath = resolveEvidenceDiskPath(s, ev)
    if (ev.sha256 && diskPath) {
      s.db.prepare('INSERT OR IGNORE INTO material_file_refs (evidence_id, case_id, sha256, canonical_path, created_at) VALUES (?, ?, ?, ?, ?)').run(ev.id, ev.caseId, ev.sha256, diskPath, Date.now())
    }
    info = { evId: ev.id, fileSha: ev.sha256, deduplicatedOriginal: true, canonicalEvidenceId: ev.id, locked: false, passwordStored: false }
  }
  return runImmediate(s.db, () => {
    const now = Date.now()
    let vol = s.db.prepare('SELECT * FROM case_volumes WHERE case_id = ? AND volume_no = ?').get(cleanCaseId, volumeNo)
    if (vol) {
      s.db.prepare('UPDATE case_volumes SET name = ?, updated_at = ? WHERE id = ?').run(volName, now, vol.id)
      vol = s.db.prepare('SELECT * FROM case_volumes WHERE id = ?').get(vol.id)
    } else {
      const volId = `vol_${randomUUID()}`
      s.db.prepare('INSERT INTO case_volumes (id, case_id, volume_no, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(volId, cleanCaseId, volumeNo, volName, now, now)
      vol = s.db.prepare('SELECT * FROM case_volumes WHERE id = ?').get(volId)
    }
    if (info.evId) {
      const existingMat = s.db.prepare('SELECT * FROM case_materials WHERE case_id = ? AND evidence_id = ?').get(cleanCaseId, info.evId)
      if (!existingMat) {
        const maxOrder = Number(s.db.prepare('SELECT COALESCE(MAX(group_order), 0) AS m FROM case_materials WHERE case_id = ?').get(cleanCaseId).m)
        s.db.prepare(`INSERT INTO case_materials (id, case_id, evidence_id, category, side, type, party_ids_json, authority, group_order,
          content_note, purpose_note, metadata_json, metadata_revision, source, created_at, updated_at) VALUES (?, ?, ?, '', 'party', '', '[]', '', ?, '', '', ?, 1, 'volume', ?, ?)`)
          .run(`mat_${randomUUID()}`, cleanCaseId, info.evId, maxOrder + 1, JSON.stringify(info.locked ? { locked: true } : {}), now, now)
      } else if (info.locked) {
        const curMeta = parseJsonSafe(existingMat.metadata_json, {})
        curMeta.locked = true
        s.db.prepare('UPDATE case_materials SET metadata_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(curMeta), now, existingMat.id)
      }
      s.db.prepare(`INSERT INTO case_volume_items (volume_id, evidence_id, physical_pages, volume_page) VALUES (?, ?, ?, ?)
        ON CONFLICT(volume_id, evidence_id) DO UPDATE SET physical_pages = excluded.physical_pages, volume_page = excluded.volume_page`)
        .run(vol.id, info.evId, typeof payload.physicalPages === 'string' ? payload.physicalPages : '', Number.isInteger(payload.volumePage) ? payload.volumePage : 0)
    }
    return {
      volume: { id: vol.id, caseId: vol.case_id, volumeNo: vol.volume_no, name: vol.name, createdAt: Number(vol.created_at), updatedAt: Number(vol.updated_at) },
      evidenceId: info.evId, sha256: info.fileSha, deduplicatedOriginal: info.deduplicatedOriginal,
      canonicalEvidenceId: info.canonicalEvidenceId, locked: info.locked, passwordStored: info.passwordStored,
    }
  })
}

export function renameVolumeOp(s, volumeId, name) {
  const cleanName = typeof name === 'string' ? name.trim() : ''
  if (!cleanName) throw new NamedApiError('validation_error', '卷名不能为空', 400)
  const vol = s.db.prepare('SELECT * FROM case_volumes WHERE id = ?').get(String(volumeId ?? ''))
  if (!vol) throw new NamedApiError('not_found', `卷宗不存在: ${volumeId}`, 404)
  const now = Date.now()
  s.db.prepare('UPDATE case_volumes SET name = ?, updated_at = ? WHERE id = ?').run(cleanName, now, vol.id)
  return { id: vol.id, caseId: vol.case_id, volumeNo: vol.volume_no, name: cleanName, createdAt: Number(vol.created_at), updatedAt: now }
}

export function attachToVolumeOp(s, volumeId, items = []) {
  const vol = s.db.prepare('SELECT * FROM case_volumes WHERE id = ?').get(String(volumeId ?? ''))
  if (!vol) throw new NamedApiError('not_found', `卷宗不存在: ${volumeId}`, 404)
  if (!Array.isArray(items) || items.length === 0) throw new NamedApiError('validation_error', 'attachToVolume 需要非空 items 数组', 400)
  return runImmediate(s.db, () => {
    const attached = []
    for (const item of items) {
      const evidenceId = typeof item?.evidenceId === 'string' ? item.evidenceId.trim() : ''
      if (!evidenceId) throw new NamedApiError('validation_error', 'evidenceId 不能为空', 400)
      if (!s.evidenceStore.get(evidenceId)) throw new NamedApiError('not_found', `证据不存在: ${evidenceId}`, 404)
      const phys = typeof item.physicalPages === 'string' ? item.physicalPages : '', vpage = Number.isInteger(item.volumePage) ? item.volumePage : 0
      s.db.prepare(`INSERT INTO case_volume_items (volume_id, evidence_id, physical_pages, volume_page) VALUES (?, ?, ?, ?)
        ON CONFLICT(volume_id, evidence_id) DO UPDATE SET physical_pages = excluded.physical_pages, volume_page = excluded.volume_page`).run(vol.id, evidenceId, phys, vpage)
      attached.push({ volumeId: vol.id, evidenceId, physicalPages: phys, volumePage: vpage })
    }
    return { volumeId: vol.id, items: attached, count: attached.length }
  })
}

export function listVolumesOp(s, caseId) {
  const cleanCaseId = typeof caseId === 'string' ? caseId.trim() : ''
  const vols = s.db.prepare('SELECT * FROM case_volumes WHERE case_id = ? ORDER BY volume_no ASC, created_at ASC').all(cleanCaseId)
  return {
    caseId: cleanCaseId,
    volumes: vols.map((v) => ({
      id: v.id, caseId: v.case_id, volumeNo: v.volume_no, name: v.name, createdAt: Number(v.created_at), updatedAt: Number(v.updated_at),
      items: s.db.prepare('SELECT * FROM case_volume_items WHERE volume_id = ? ORDER BY volume_page ASC, rowid ASC').all(v.id).map((it) => {
        const ev = s.evidenceStore.get(it.evidence_id)
        const mat = s.db.prepare('SELECT id, metadata_json, metadata_revision FROM case_materials WHERE case_id = ? AND evidence_id = ?').get(cleanCaseId, it.evidence_id)
        const meta = mat ? parseJsonSafe(mat.metadata_json, {}) : {}, missingFile = !ev || isFileMissing(s, ev)
        return {
          volumeId: it.volume_id, evidenceId: it.evidence_id, materialId: mat?.id ?? null, name: ev?.name ?? '(缺失原件)',
          sha256: ev?.sha256 ?? null, physicalPages: it.physical_pages, volumePage: Number(it.volume_page),
          locked: Boolean(meta.locked), missingFile, missingReason: missingFile ? 'file_missing' : null,
        }
      }),
    })),
  }
}
