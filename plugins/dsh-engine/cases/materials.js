/**
 * Juscite cases — 案件材料体系：分类分组·卷宗登记双路·元数据人工校准（P12-W10 / A0246, A0228, A0500）。
 *
 * 来源参照：
 *   - element-templatesHybridSystem（MIT + 附加限制条款，见许可证原文）：
 *       backend/apps/cases/services/material/case_material_binding_workflow.py:35-126
 *       backend/apps/cases/models/material.py:16-27
 *       （bind 前核案件与当事人白名单、_ensure_group_orders 分组拖排只改 group_order、category/side 枚举）
 *   - billing-ref（无许可文件，只引用接口形状）：openapi.json #/paths/~1api~1cases~1volumes~1add-local
 *   - vendor-registry（MIT，只引用算法语义）：app/api/routes/documents.py:249 update_directory
 *       （合 court-directory DocumentMetadataPatch 未提供不变 / 显式 null 清空 / 关键词集合操作与独立 metadataRevision CAS）
 *
 * 登记见 plugins/dsh-engine/PROVENANCE.md P12-W10。
 */
import { createHash, randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { dirname, extname, join } from 'node:path'
import { NamedApiError } from './index.js'

const VALID_CATEGORIES = new Set(['', 'party', 'non_party', 'our', 'opponent', 'court'])
const VALID_SIDES = new Set(['', 'party', 'non_party', 'our', 'opponent', 'court'])

function withTx(db, fn) {
  if (db.isTransaction) return fn()
  db.exec('BEGIN IMMEDIATE')
  try {
    const out = fn()
    db.exec('COMMIT')
    return out
  } catch (error) {
    try { if (db.isTransaction) db.exec('ROLLBACK') } catch {}
    throw error
  }
}

function parseJson(raw, fallback) {
  try {
    const parsed = JSON.parse(raw)
    return parsed ?? fallback
  } catch {
    return fallback
  }
}

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

function assertSafeSeg(raw, label) {
  const s = typeof raw === 'string' ? raw.trim() : ''
  if (!s || s.length > 160 || s.includes('..') || /[\\/\0]/.test(s)) {
    throw new NamedApiError('validation_error', `${label} 非法或为空`, 400)
  }
  return s
}

/**
 * 幂等建表（registry.cases.db）：
 *   case_materials / case_volumes / case_volume_items / material_file_refs
 */
export function ensureMaterialsSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS case_materials (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      evidence_id TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      side TEXT NOT NULL DEFAULT 'party',
      type TEXT NOT NULL DEFAULT '',
      party_ids_json TEXT NOT NULL DEFAULT '[]',
      authority TEXT NOT NULL DEFAULT '',
      group_order INTEGER NOT NULL DEFAULT 0,
      content_note TEXT NOT NULL DEFAULT '',
      purpose_note TEXT NOT NULL DEFAULT '',
      metadata_json TEXT NOT NULL DEFAULT '{}',
      metadata_revision INTEGER NOT NULL DEFAULT 1,
      source TEXT NOT NULL DEFAULT 'manual',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(case_id, evidence_id)
    );
    CREATE INDEX IF NOT EXISTS idx_case_materials_case_order ON case_materials(case_id, group_order, created_at);
    CREATE TABLE IF NOT EXISTS case_volumes (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      volume_no TEXT NOT NULL,
      name TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(case_id, volume_no)
    );
    CREATE TABLE IF NOT EXISTS case_volume_items (
      volume_id TEXT NOT NULL,
      evidence_id TEXT NOT NULL,
      physical_pages TEXT NOT NULL DEFAULT '',
      volume_page INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(volume_id, evidence_id)
    );
    CREATE TABLE IF NOT EXISTS material_file_refs (
      evidence_id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      canonical_path TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_material_file_refs_sha ON material_file_refs(sha256);
  `)
}

/**
 * 检测 PDF 是否加密并可选验证密码。
 * 优先使用本机 Python pypdf（若可用），回退字节头 `/Encrypt` 标记检测。
 * 返回：{ encrypted: boolean, passwordValid: boolean | null, method: 'pypdf'|'header' }
 */
export function inspectPdfEncryption(filePath, password) {
  if (extname(filePath).toLowerCase() !== '.pdf') {
    return { encrypted: false, passwordValid: null, method: 'header' }
  }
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
    encoding: 'utf8',
    windowsHide: true,
    timeout: 8000,
  })
  if (pyRes.status === 0 && pyRes.stdout.trim()) {
    try {
      const parsed = JSON.parse(pyRes.stdout.trim().split(/\r?\n/).at(-1))
      if (parsed && typeof parsed.encrypted === 'boolean') return parsed
    } catch {}
  }
  try {
    const raw = readFileSync(filePath).subarray(0, 65536)
    const enc = raw.includes(Buffer.from('/Encrypt'))
    return { encrypted: enc, passwordValid: enc && hasPass ? false : null, method: 'header' }
  } catch {
    return { encrypted: false, passwordValid: null, method: 'header' }
  }
}

function rowToMaterial(row, extra = {}) {
  const meta = parseJson(row.metadata_json, {})
  // 永远不在列表/事件/返回 DTO 中带出任何 password 字段
  const { password: _p, pdfPassword: _pp, ...safeMeta } = (meta && typeof meta === 'object') ? meta : {}
  return {
    id: row.id,
    caseId: row.case_id,
    evidenceId: row.evidence_id,
    category: row.category,
    side: row.side,
    type: row.type,
    partyIds: parseJson(row.party_ids_json, []),
    authority: row.authority,
    groupOrder: Number(row.group_order),
    contentNote: row.content_note,
    purposeNote: row.purpose_note,
    metadata: safeMeta,
    tags: Array.isArray(safeMeta.tags) ? safeMeta.tags : [],
    favorite: Boolean(safeMeta.favorite),
    dateFrom: safeMeta.dateFrom ?? null,
    dateTo: safeMeta.dateTo ?? null,
    summary: safeMeta.summary ?? '',
    pendingReview: Boolean(safeMeta.pendingReview),
    receivedAt: safeMeta.receivedAt ?? null,
    sourceParty: safeMeta.sourceParty ?? '',
    locked: Boolean(safeMeta.locked),
    metadataRevision: Number(row.metadata_revision),
    source: row.source,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    ...extra,
  }
}

export function createMaterialsService(registry, deps = {}) {
  const db = registry.cases.db
  const evidenceStore = deps.evidenceStore
  const evPaths = deps.evPaths ?? null
  const keychain = deps.keychain ?? null
  if (!evidenceStore) throw new Error('createMaterialsService requires deps.evidenceStore')
  ensureMaterialsSchema(db)

  function caseEvidenceDir(caseId) {
    const safeCase = assertSafeSeg(caseId, 'caseId')
    if (evPaths?.caseRoot) return join(evPaths.caseRoot, 'cases', safeCase, 'evidence')
    if (evidenceStore.dbPath) return join(dirname(evidenceStore.dbPath), 'juscite.evidence.board', 'cases', safeCase, 'evidence')
    return join(process.cwd(), 'evidence', safeCase)
  }

  function resolveEvidenceDiskPath(evRow) {
    if (!evRow) return null
    const ref = db.prepare('SELECT canonical_path FROM material_file_refs WHERE evidence_id = ?').get(evRow.id)
    if (ref?.canonical_path) return ref.canonical_path
    const local = join(caseEvidenceDir(evRow.caseId), evRow.fileName)
    if (existsSync(local)) return local
    // 兼容跨案共享原件（按 sha256 反查）
    if (evRow.sha256) {
      const other = db.prepare('SELECT canonical_path FROM material_file_refs WHERE sha256 = ? LIMIT 1').get(evRow.sha256)
      if (other?.canonical_path) return other.canonical_path
      const all = evidenceStore.db.prepare('SELECT case_id, file_name FROM evidence WHERE sha256 = ?').all(evRow.sha256)
      for (const candidate of all) {
        const p = join(caseEvidenceDir(candidate.case_id), candidate.file_name)
        if (existsSync(p)) return p
      }
    }
    return local
  }

  function isFileMissing(evRow) {
    const p = resolveEvidenceDiskPath(evRow)
    return !p || !existsSync(p)
  }

  async function savePdfPasswordToKeychain(evidenceId, sha256, password) {
    if (!keychain || typeof password !== 'string' || !password) return { stored: false, reason: 'unavailable' }
    // host keychain 键名校验仅允许 [A-Za-z0-9_.-] 且 ≤128 字符（宿主自动加 plugins.<pluginId>. 前缀）
    const key = `pdf-pw-${evidenceId}-${String(sha256 || '').slice(0, 8)}`.slice(0, 128)
    try {
      if (typeof keychain.set === 'function') {
        await keychain.set(key, password)
        return { stored: true, key }
      }
      if (typeof keychain.setSecret === 'function') {
        await keychain.setSecret(key, password)
        return { stored: true, key }
      }
      return { stored: false, reason: 'unsupported_interface' }
    } catch {
      return { stored: false, reason: 'keychain_error' }
    }
  }

  function bindMaterials(caseId, items = []) {
    const cleanCaseId = typeof caseId === 'string' ? caseId.trim() : ''
    const c = registry.cases.get(cleanCaseId)
    if (!c) throw new NamedApiError('not_found', `案件不存在: ${caseId}`, 404)
    if (!Array.isArray(items) || items.length === 0) {
      throw new NamedApiError('validation_error', 'bind materials 需要非空 items 数组', 400)
    }
    const partyAllow = new Set((registry.cases.listParties(cleanCaseId) || []).map((p) => p.id))

    // 全批预校验：任一越案 partyId 或跨案 evidenceId 整批拒绝
    const normalized = items.map((item, idx) => {
      if (!item || typeof item !== 'object') {
        throw new NamedApiError('validation_error', `items[${idx}] 必须为对象`, 400)
      }
      const evidenceId = typeof item.evidenceId === 'string' ? item.evidenceId.trim() : ''
      if (!evidenceId) throw new NamedApiError('validation_error', `items[${idx}].evidenceId 不能为空`, 400)
      const ev = evidenceStore.get(evidenceId)
      if (!ev) throw new NamedApiError('not_found', `证据不存在: ${evidenceId}`, 404)
      if (ev.caseId !== cleanCaseId) {
        throw new NamedApiError('cross_case_evidence_rejected', `证据 ${evidenceId} 不属于案件 ${cleanCaseId}`, 400, {
          evidenceId, evidenceCaseId: ev.caseId, caseId: cleanCaseId,
        })
      }
      const category = typeof item.category === 'string' ? item.category.trim() : ''
      if (!VALID_CATEGORIES.has(category)) {
        throw new NamedApiError('validation_error', `非法材料大类 category: ${category}`, 400)
      }
      const side = typeof item.side === 'string' ? item.side.trim() : 'party'
      if (!VALID_SIDES.has(side)) {
        throw new NamedApiError('validation_error', `非法立场 side: ${side}`, 400)
      }
      const partyIds = Array.isArray(item.partyIds) ? item.partyIds.map(String) : []
      for (const pid of partyIds) {
        if (!partyAllow.has(pid)) {
          throw new NamedApiError('cross_case_party_rejected', `当事人 ${pid} 不属于案件 ${cleanCaseId}，已整批拒绝`, 400, {
            partyId: pid, caseId: cleanCaseId, itemIndex: idx,
          })
        }
      }
      return {
        evidenceId,
        category,
        side,
        type: typeof item.type === 'string' ? item.type.trim() : '',
        partyIds: [...new Set(partyIds)],
        authority: typeof item.authority === 'string' ? item.authority.trim() : '',
        groupOrder: Number.isInteger(item.groupOrder) ? item.groupOrder : null,
        contentNote: typeof item.contentNote === 'string' ? item.contentNote : '',
        purposeNote: typeof item.purposeNote === 'string' ? item.purposeNote : '',
        source: typeof item.source === 'string' && item.source.trim() ? item.source.trim() : 'manual',
        metadata: (item.metadata && typeof item.metadata === 'object' && !Array.isArray(item.metadata)) ? item.metadata : null,
      }
    })

    return withTx(db, () => {
      const now = Date.now()
      let maxOrder = Number(
        db.prepare('SELECT COALESCE(MAX(group_order), 0) AS m FROM case_materials WHERE case_id = ?').get(cleanCaseId).m,
      )
      const saved = []
      for (const item of normalized) {
        const existing = db.prepare('SELECT * FROM case_materials WHERE case_id = ? AND evidence_id = ?')
          .get(cleanCaseId, item.evidenceId)
        if (existing) {
          const nextOrder = item.groupOrder !== null ? item.groupOrder : Number(existing.group_order)
          const curMeta = parseJson(existing.metadata_json, {})
          const nextMeta = item.metadata ? { ...curMeta, ...item.metadata } : curMeta
          delete nextMeta.password
          delete nextMeta.pdfPassword
          db.prepare(
            `UPDATE case_materials
             SET category = ?, side = ?, type = ?, party_ids_json = ?, authority = ?,
                 group_order = ?, content_note = ?, purpose_note = ?, metadata_json = ?, updated_at = ?
             WHERE id = ?`,
          ).run(
            item.category, item.side, item.type, JSON.stringify(item.partyIds), item.authority,
            nextOrder, item.contentNote || existing.content_note, item.purposeNote || existing.purpose_note,
            JSON.stringify(nextMeta), now, existing.id,
          )
          saved.push(rowToMaterial(db.prepare('SELECT * FROM case_materials WHERE id = ?').get(existing.id)))
        } else {
          const id = `mat_${randomUUID()}`
          const nextOrder = item.groupOrder !== null ? item.groupOrder : ++maxOrder
          const safeMeta = item.metadata ? { ...item.metadata } : {}
          delete safeMeta.password
          delete safeMeta.pdfPassword
          db.prepare(
            `INSERT INTO case_materials
             (id, case_id, evidence_id, category, side, type, party_ids_json, authority, group_order,
              content_note, purpose_note, metadata_json, metadata_revision, source, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
          ).run(
            id, cleanCaseId, item.evidenceId, item.category, item.side, item.type,
            JSON.stringify(item.partyIds), item.authority, nextOrder,
            item.contentNote, item.purposeNote, JSON.stringify(safeMeta), item.source, now, now,
          )
          saved.push(rowToMaterial(db.prepare('SELECT * FROM case_materials WHERE id = ?').get(id)))
        }
      }
      registry.cases.appendAudit?.('case.material.bind', cleanCaseId, { count: saved.length, ids: saved.map((m) => m.id) })
      return { caseId: cleanCaseId, materials: saved, count: saved.length }
    })
  }

  function reorderGroups(caseId, orderedIds = []) {
    const cleanCaseId = typeof caseId === 'string' ? caseId.trim() : ''
    if (!registry.cases.get(cleanCaseId)) throw new NamedApiError('not_found', `案件不存在: ${caseId}`, 404)
    if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
      throw new NamedApiError('validation_error', 'orderedIds 必须为非空数组', 400)
    }
    return withTx(db, () => {
      const now = Date.now()
      const updated = []
      orderedIds.forEach((rawId, index) => {
        const id = String(rawId ?? '').trim()
        let row = db.prepare('SELECT * FROM case_materials WHERE case_id = ? AND id = ?').get(cleanCaseId, id)
        if (!row) {
          row = db.prepare('SELECT * FROM case_materials WHERE case_id = ? AND evidence_id = ?').get(cleanCaseId, id)
        }
        if (!row) {
          throw new NamedApiError('not_found', `材料不属于案件 ${cleanCaseId}: ${id}`, 404, { id, caseId: cleanCaseId })
        }
        const nextOrder = index + 1
        db.prepare('UPDATE case_materials SET group_order = ?, updated_at = ? WHERE id = ?')
          .run(nextOrder, now, row.id)
        updated.push({ id: row.id, evidenceId: row.evidence_id, groupOrder: nextOrder })
      })
      return { caseId: cleanCaseId, order: updated }
    })
  }

  async function registerVolume(caseId, payload = {}) {
    const cleanCaseId = typeof caseId === 'string' ? caseId.trim() : ''
    if (!registry.cases.get(cleanCaseId)) throw new NamedApiError('not_found', `案件不存在: ${caseId}`, 404)
    const volumeNo = typeof payload.volumeNo === 'string' ? payload.volumeNo.trim() : ''
    const volName = typeof payload.name === 'string' ? payload.name.trim() : ''
    if (!volumeNo) throw new NamedApiError('validation_error', 'volumeNo 不能为空', 400)
    if (!volName) throw new NamedApiError('validation_error', '卷名 name 不能为空', 400)

    const localPath = typeof payload.path === 'string' && payload.path.trim() ? payload.path.trim() : null
    const workspaceEvId = typeof payload.evidenceId === 'string' && payload.evidenceId.trim() ? payload.evidenceId.trim() : null
    const password = typeof payload.password === 'string' ? payload.password : ''

    let evId = null
    let deduplicatedOriginal = false
    let canonicalEvidenceId = null
    let locked = false
    let passwordStored = false
    let fileSha = null
    let diskPath = null

    if (localPath) {
      if (!existsSync(localPath) || !lstatSync(localPath).isFile()) {
        throw new NamedApiError('file_missing', `本地文件不存在: ${localPath}`, 404)
      }
      const enc = inspectPdfEncryption(localPath, password)
      if (enc.encrypted) {
        if (!password) {
          locked = true
        } else if (enc.passwordValid === false) {
          // 错密码：具名 400，绝不建空卷！
          throw new NamedApiError('invalid_pdf_password', 'PDF 密码错误，未创建卷宗', 400)
        } else {
          locked = false
        }
      }
      fileSha = sha256File(localPath)
      const stat = statSync(localPath)
      const displayName = typeof payload.fileName === 'string' && payload.fileName.trim()
        ? payload.fileName.trim()
        : (localPath.split(/[\\/]/).at(-1) || 'volume.pdf')

      // 全库按 sha256 查已有原件：命中则共享同一磁盘原件字节（不复制第二份）
      const existingEv = evidenceStore.db.prepare('SELECT * FROM evidence WHERE sha256 = ? ORDER BY created_at ASC, rowid ASC LIMIT 1').get(fileSha)
      if (existingEv) {
        deduplicatedOriginal = true
        canonicalEvidenceId = existingEv.id
        const existingPath = resolveEvidenceDiskPath({
          id: existingEv.id,
          caseId: existingEv.case_id,
          fileName: existingEv.file_name,
          sha256: existingEv.sha256,
        })
        diskPath = existingPath
        evId = `ev_${randomUUID()}`
        const now = Date.now()
        evidenceStore.insert({
          id: evId,
          caseId: cleanCaseId,
          name: displayName,
          fileName: existingEv.file_name,
          sourcePath: localPath,
          tag: null,
          size: Number(existingEv.size),
          sha256: fileSha,
          createdAt: now,
          updatedAt: now,
        })
        db.prepare(
          'INSERT OR REPLACE INTO material_file_refs (evidence_id, case_id, sha256, canonical_path, created_at) VALUES (?, ?, ?, ?, ?)',
        ).run(evId, cleanCaseId, fileSha, existingPath, now)
      } else {
        const dir = caseEvidenceDir(cleanCaseId)
        mkdirSync(dir, { recursive: true })
        evId = `ev_${randomUUID()}`
        const ext = extname(displayName) || extname(localPath) || '.pdf'
        const storedName = `${evId}${ext}`
        const target = join(dir, storedName)
        const tmp = `${target}.${randomUUID()}.part`
        copyFileSync(localPath, tmp)
        renameSync(tmp, target)
        diskPath = target
        const now = Date.now()
        evidenceStore.insert({
          id: evId,
          caseId: cleanCaseId,
          name: displayName,
          fileName: storedName,
          sourcePath: localPath,
          tag: null,
          size: stat.size,
          sha256: fileSha,
          createdAt: now,
          updatedAt: now,
        })
        db.prepare(
          'INSERT OR REPLACE INTO material_file_refs (evidence_id, case_id, sha256, canonical_path, created_at) VALUES (?, ?, ?, ?, ?)',
        ).run(evId, cleanCaseId, fileSha, target, now)
      }

      if (enc.encrypted && password) {
        passwordStored = (await savePdfPasswordToKeychain(evId, fileSha, password)).stored
      }
    } else if (workspaceEvId) {
      const ev = evidenceStore.get(workspaceEvId)
      if (!ev) throw new NamedApiError('not_found', `工作区证据不存在: ${workspaceEvId}`, 404)
      evId = ev.id
      fileSha = ev.sha256
      deduplicatedOriginal = true
      canonicalEvidenceId = ev.id
      diskPath = resolveEvidenceDiskPath(ev)
      if (fileSha && diskPath) {
        db.prepare(
          'INSERT OR IGNORE INTO material_file_refs (evidence_id, case_id, sha256, canonical_path, created_at) VALUES (?, ?, ?, ?, ?)',
        ).run(evId, ev.caseId, fileSha, diskPath, Date.now())
      }
    }

    return withTx(db, () => {
      const now = Date.now()
      let vol = db.prepare('SELECT * FROM case_volumes WHERE case_id = ? AND volume_no = ?').get(cleanCaseId, volumeNo)
      if (vol) {
        db.prepare('UPDATE case_volumes SET name = ?, updated_at = ? WHERE id = ?').run(volName, now, vol.id)
        vol = db.prepare('SELECT * FROM case_volumes WHERE id = ?').get(vol.id)
      } else {
        const volId = `vol_${randomUUID()}`
        db.prepare(
          'INSERT INTO case_volumes (id, case_id, volume_no, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        ).run(volId, cleanCaseId, volumeNo, volName, now, now)
        vol = db.prepare('SELECT * FROM case_volumes WHERE id = ?').get(volId)
      }

      if (evId) {
        // 确保存在 case_materials 关联行（不覆盖已存在的分类/备注）
        const existingMat = db.prepare('SELECT * FROM case_materials WHERE case_id = ? AND evidence_id = ?').get(cleanCaseId, evId)
        if (!existingMat) {
          const maxOrder = Number(
            db.prepare('SELECT COALESCE(MAX(group_order), 0) AS m FROM case_materials WHERE case_id = ?').get(cleanCaseId).m,
          )
          const meta = locked ? { locked: true } : {}
          db.prepare(
            `INSERT INTO case_materials
             (id, case_id, evidence_id, category, side, type, party_ids_json, authority, group_order,
              content_note, purpose_note, metadata_json, metadata_revision, source, created_at, updated_at)
             VALUES (?, ?, ?, '', 'party', '', '[]', '', ?, '', '', ?, 1, 'volume', ?, ?)`,
          ).run(`mat_${randomUUID()}`, cleanCaseId, evId, maxOrder + 1, JSON.stringify(meta), now, now)
        } else if (locked) {
          const curMeta = parseJson(existingMat.metadata_json, {})
          curMeta.locked = true
          db.prepare('UPDATE case_materials SET metadata_json = ?, updated_at = ? WHERE id = ?')
            .run(JSON.stringify(curMeta), now, existingMat.id)
        }
        const phys = typeof payload.physicalPages === 'string' ? payload.physicalPages : ''
        const vpage = Number.isInteger(payload.volumePage) ? payload.volumePage : 0
        db.prepare(
          `INSERT INTO case_volume_items (volume_id, evidence_id, physical_pages, volume_page)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(volume_id, evidence_id) DO UPDATE SET physical_pages = excluded.physical_pages, volume_page = excluded.volume_page`,
        ).run(vol.id, evId, phys, vpage)
      }

      return {
        volume: {
          id: vol.id,
          caseId: vol.case_id,
          volumeNo: vol.volume_no,
          name: vol.name,
          createdAt: Number(vol.created_at),
          updatedAt: Number(vol.updated_at),
        },
        evidenceId: evId,
        sha256: fileSha,
        deduplicatedOriginal,
        canonicalEvidenceId,
        locked,
        passwordStored,
      }
    })
  }

  function renameVolume(volumeId, name) {
    const cleanName = typeof name === 'string' ? name.trim() : ''
    if (!cleanName) throw new NamedApiError('validation_error', '卷名不能为空', 400)
    const vol = db.prepare('SELECT * FROM case_volumes WHERE id = ?').get(String(volumeId ?? ''))
    if (!vol) throw new NamedApiError('not_found', `卷宗不存在: ${volumeId}`, 404)
    const now = Date.now()
    db.prepare('UPDATE case_volumes SET name = ?, updated_at = ? WHERE id = ?').run(cleanName, now, vol.id)
    return {
      id: vol.id,
      caseId: vol.case_id,
      volumeNo: vol.volume_no,
      name: cleanName,
      createdAt: Number(vol.created_at),
      updatedAt: now,
    }
  }

  function attachToVolume(volumeId, items = []) {
    const vol = db.prepare('SELECT * FROM case_volumes WHERE id = ?').get(String(volumeId ?? ''))
    if (!vol) throw new NamedApiError('not_found', `卷宗不存在: ${volumeId}`, 404)
    if (!Array.isArray(items) || items.length === 0) {
      throw new NamedApiError('validation_error', 'attachToVolume 需要非空 items 数组', 400)
    }
    return withTx(db, () => {
      const attached = []
      for (const item of items) {
        const evidenceId = typeof item?.evidenceId === 'string' ? item.evidenceId.trim() : ''
        if (!evidenceId) throw new NamedApiError('validation_error', 'evidenceId 不能为空', 400)
        const ev = evidenceStore.get(evidenceId)
        if (!ev) throw new NamedApiError('not_found', `证据不存在: ${evidenceId}`, 404)
        const phys = typeof item.physicalPages === 'string' ? item.physicalPages : ''
        const vpage = Number.isInteger(item.volumePage) ? item.volumePage : 0
        db.prepare(
          `INSERT INTO case_volume_items (volume_id, evidence_id, physical_pages, volume_page)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(volume_id, evidence_id) DO UPDATE SET physical_pages = excluded.physical_pages, volume_page = excluded.volume_page`,
        ).run(vol.id, evidenceId, phys, vpage)
        attached.push({ volumeId: vol.id, evidenceId, physicalPages: phys, volumePage: vpage })
      }
      return { volumeId: vol.id, items: attached, count: attached.length }
    })
  }

  function listVolumes(caseId) {
    const cleanCaseId = typeof caseId === 'string' ? caseId.trim() : ''
    const vols = db.prepare('SELECT * FROM case_volumes WHERE case_id = ? ORDER BY volume_no ASC, created_at ASC').all(cleanCaseId)
    return {
      caseId: cleanCaseId,
      volumes: vols.map((v) => {
        const rawItems = db.prepare('SELECT * FROM case_volume_items WHERE volume_id = ? ORDER BY volume_page ASC, rowid ASC').all(v.id)
        const items = rawItems.map((it) => {
          const ev = evidenceStore.get(it.evidence_id)
          const mat = db.prepare('SELECT id, metadata_json, metadata_revision FROM case_materials WHERE case_id = ? AND evidence_id = ?')
            .get(cleanCaseId, it.evidence_id)
          const meta = mat ? parseJson(mat.metadata_json, {}) : {}
          const missingFile = !ev || isFileMissing(ev)
          return {
            volumeId: it.volume_id,
            evidenceId: it.evidence_id,
            materialId: mat?.id ?? null,
            name: ev?.name ?? '(缺失原件)',
            sha256: ev?.sha256 ?? null,
            physicalPages: it.physical_pages,
            volumePage: Number(it.volume_page),
            locked: Boolean(meta.locked),
            missingFile,
            missingReason: missingFile ? 'file_missing' : null,
          }
        })
        return {
          id: v.id,
          caseId: v.case_id,
          volumeNo: v.volume_no,
          name: v.name,
          items,
          createdAt: Number(v.created_at),
          updatedAt: Number(v.updated_at),
        }
      }),
    }
  }

  function unlinkMaterial(caseId, materialIdOrEvidenceId) {
    const cleanCaseId = typeof caseId === 'string' ? caseId.trim() : ''
    const key = typeof materialIdOrEvidenceId === 'string' ? materialIdOrEvidenceId.trim() : ''
    if (!key) throw new NamedApiError('validation_error', 'materialId/evidenceId 不能为空', 400)
    const mat = db.prepare('SELECT * FROM case_materials WHERE case_id = ? AND (id = ? OR evidence_id = ?)').get(cleanCaseId, key, key)
    const evId = mat ? mat.evidence_id : key
    const ev = evidenceStore.get(evId)
    if (!mat && !ev) throw new NamedApiError('not_found', `材料关联不存在: ${key}`, 404)
    const sha = ev?.sha256 ?? null
    const diskPath = ev ? resolveEvidenceDiskPath(ev) : null
    return withTx(db, () => {
      db.prepare(
        'DELETE FROM case_volume_items WHERE evidence_id = ? AND volume_id IN (SELECT id FROM case_volumes WHERE case_id = ?)',
      ).run(evId, cleanCaseId)
      if (mat) db.prepare('DELETE FROM case_materials WHERE id = ?').run(mat.id)
      db.prepare('DELETE FROM material_file_refs WHERE evidence_id = ?').run(evId)
      if (ev && ev.caseId === cleanCaseId) evidenceStore.delete(ev.id)
      // 仅当全库再无其他证据引用相同 sha256 时才删物理原件（保护跨案共享原件）
      let removedPhysicalFile = false
      if (sha && diskPath) {
        const remaining = Number(evidenceStore.db.prepare('SELECT COUNT(*) AS n FROM evidence WHERE sha256 = ?').get(sha).n)
        if (remaining === 0 && existsSync(diskPath)) {
          rmSync(diskPath, { force: true })
          removedPhysicalFile = true
        }
      }
      registry.cases.appendAudit?.('case.material.unlink', mat?.id ?? evId, {
        caseId: cleanCaseId, evidenceId: evId, sha256: sha, removedPhysicalFile,
      })
      return { unlinked: true, caseId: cleanCaseId, evidenceId: evId, removedPhysicalFile }
    })
  }

  function applyPatchToRow(row, patch) {
    const curMeta = parseJson(row.metadata_json, {})
    const nextMeta = { ...curMeta }
    delete nextMeta.password
    delete nextMeta.pdfPassword

    const nextCols = {
      category: row.category,
      side: row.side,
      type: row.type,
      party_ids_json: row.party_ids_json,
      authority: row.authority,
      content_note: row.content_note,
      purpose_note: row.purpose_note,
    }
    const diff = {}
    const recordDiff = (field, before, after) => {
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        diff[field] = { before, after }
      }
    }

    // 列级字段：未提供不变；显式 null / 空串清空
    const colSpecs = [
      ['category', 'category'],
      ['side', 'side'],
      ['type', 'type'],
      ['authority', 'authority'],
      ['contentNote', 'content_note'],
      ['purposeNote', 'purpose_note'],
    ]
    for (const [key, col] of colSpecs) {
      if (!(key in patch) || patch[key] === undefined) continue
      const after = patch[key] === null ? '' : String(patch[key])
      if (key === 'category' && !VALID_CATEGORIES.has(after)) {
        throw new NamedApiError('validation_error', `非法 category: ${after}`, 400)
      }
      if (key === 'side' && !VALID_SIDES.has(after)) {
        throw new NamedApiError('validation_error', `非法 side: ${after}`, 400)
      }
      recordDiff(key, row[col], after)
      nextCols[col] = after
    }

    if ('partyIds' in patch && patch.partyIds !== undefined) {
      const before = parseJson(row.party_ids_json, [])
      const after = patch.partyIds === null ? [] : (Array.isArray(patch.partyIds) ? [...new Set(patch.partyIds.map(String))] : before)
      if (after.length) {
        const allow = new Set((registry.cases.listParties(row.case_id) || []).map((p) => p.id))
        for (const pid of after) {
          if (!allow.has(pid)) throw new NamedApiError('cross_case_party_rejected', `当事人 ${pid} 不属于案件 ${row.case_id}`, 400)
        }
      }
      recordDiff('partyIds', before, after)
      nextCols.party_ids_json = JSON.stringify(after)
    }

    // metadata_json 字段：未提供不变；显式 null 清空
    for (const key of ['dateFrom', 'dateTo', 'summary', 'receivedAt', 'sourceParty']) {
      if (!(key in patch) || patch[key] === undefined) continue
      const before = curMeta[key] ?? null
      const after = (patch[key] === null || patch[key] === '') ? null : String(patch[key])
      if (after === null) delete nextMeta[key]
      else nextMeta[key] = after
      recordDiff(key, before, after)
    }

    if ('favorite' in patch && patch.favorite !== undefined) {
      const before = Boolean(curMeta.favorite)
      const after = patch.favorite === null ? false : Boolean(patch.favorite)
      nextMeta.favorite = after
      recordDiff('favorite', before, after)
    }

    if ('pendingReview' in patch && patch.pendingReview !== undefined) {
      const before = Boolean(curMeta.pendingReview)
      const after = patch.pendingReview === null ? false : Boolean(patch.pendingReview)
      nextMeta.pendingReview = after
      recordDiff('pendingReview', before, after)
    }

    // 关键词/标签集合操作：支持 null 清空、string[] (SET)、{ op: 'ADD'|'REMOVE'|'SET', values: string[] }
    if ('tags' in patch && patch.tags !== undefined) {
      const before = Array.isArray(curMeta.tags) ? [...curMeta.tags] : []
      let after = before
      if (patch.tags === null) {
        after = []
      } else if (Array.isArray(patch.tags)) {
        after = [...new Set(patch.tags.map(String))]
      } else if (patch.tags && typeof patch.tags === 'object' && typeof patch.tags.op === 'string') {
        const op = patch.tags.op.toUpperCase()
        const vals = Array.isArray(patch.tags.values) ? patch.tags.values.map(String) : []
        if (op === 'ADD') after = [...new Set([...before, ...vals])]
        else if (op === 'REMOVE') {
          const drop = new Set(vals)
          after = before.filter((t) => !drop.has(t))
        } else if (op === 'SET') after = [...new Set(vals)]
        else throw new NamedApiError('validation_error', `不支持的 tags 操作: ${patch.tags.op}`, 400)
      }
      nextMeta.tags = after
      recordDiff('tags', before, after)
    }

    return { nextCols, nextMeta, diff }
  }

  function patchMaterialMetadata(id, patch = {}, expectedMetadataRevision) {
    if (!Number.isInteger(expectedMetadataRevision) || expectedMetadataRevision < 1) {
      throw new NamedApiError('expected_metadata_revision_required', 'expectedMetadataRevision 必传且须为正整数', 400)
    }
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new NamedApiError('validation_error', 'patch 须为对象', 400)
    }
    return withTx(db, () => {
      let row = db.prepare('SELECT * FROM case_materials WHERE id = ?').get(String(id ?? ''))
      if (!row) row = db.prepare('SELECT * FROM case_materials WHERE evidence_id = ?').get(String(id ?? ''))
      if (!row) throw new NamedApiError('not_found', `材料不存在: ${id}`, 404)
      if (Number(row.metadata_revision) !== expectedMetadataRevision) {
        throw new NamedApiError(
          'metadata_version_conflict',
          `材料元数据版本冲突（期望 ${expectedMetadataRevision}，当前 ${row.metadata_revision}）`,
          409,
          { id: row.id, expectedMetadataRevision, currentMetadataRevision: Number(row.metadata_revision) },
        )
      }
      const { nextCols, nextMeta, diff } = applyPatchToRow(row, patch)
      // 零差异零升号、零审计噪音
      if (Object.keys(diff).length === 0) {
        return { material: rowToMaterial(row), changed: false, diff: {} }
      }
      const now = Date.now()
      const nextRev = Number(row.metadata_revision) + 1
      db.prepare(
        `UPDATE case_materials
         SET category = ?, side = ?, type = ?, party_ids_json = ?, authority = ?,
             content_note = ?, purpose_note = ?, metadata_json = ?, metadata_revision = ?, updated_at = ?
         WHERE id = ? AND metadata_revision = ?`,
      ).run(
        nextCols.category, nextCols.side, nextCols.type, nextCols.party_ids_json, nextCols.authority,
        nextCols.content_note, nextCols.purpose_note, JSON.stringify(nextMeta), nextRev, now,
        row.id, expectedMetadataRevision,
      )
      registry.cases.appendAudit?.('case.material.metadata', row.id, {
        caseId: row.case_id,
        evidenceId: row.evidence_id,
        beforeRevision: expectedMetadataRevision,
        afterRevision: nextRev,
        diff,
      })
      const saved = db.prepare('SELECT * FROM case_materials WHERE id = ?').get(row.id)
      return { material: rowToMaterial(saved), changed: true, diff }
    })
  }

  function batchPatchMetadata(ids = [], patch = {}, perItemExpected = {}, options = {}) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new NamedApiError('validation_error', 'ids 须为非空数组', 400)
    }
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new NamedApiError('validation_error', 'patch 须为对象', 400)
    }
    return withTx(db, () => {
      // 预核全部条目可写性与乐观版本；任一失败整批回滚/零半改
      const rows = []
      const conflicts = []
      for (const rawId of ids) {
        const key = String(rawId ?? '')
        let row = db.prepare('SELECT * FROM case_materials WHERE id = ?').get(key)
        if (!row) row = db.prepare('SELECT * FROM case_materials WHERE evidence_id = ?').get(key)
        if (!row) {
          conflicts.push({ id: key, reason: 'not_found' })
          continue
        }
        if (options.caseId && row.case_id !== options.caseId) {
          conflicts.push({ id: key, reason: 'cross_case_forbidden' })
          continue
        }
        const expected = perItemExpected?.[key] ?? perItemExpected?.[row.id]
        if (!Number.isInteger(expected) || expected < 1) {
          conflicts.push({ id: row.id, reason: 'expected_metadata_revision_required' })
          continue
        }
        if (Number(row.metadata_revision) !== expected) {
          conflicts.push({
            id: row.id,
            reason: 'version_conflict',
            expectedMetadataRevision: expected,
            currentMetadataRevision: Number(row.metadata_revision),
          })
          continue
        }
        rows.push({ row, expected })
      }
      if (conflicts.length > 0) {
        throw new NamedApiError('metadata_batch_conflict', `批改校验失败（${conflicts.length} 项），整批未修改`, 409, {
          conflicts,
        })
      }

      const now = Date.now()
      const updated = []
      for (const { row, expected } of rows) {
        const { nextCols, nextMeta, diff } = applyPatchToRow(row, patch)
        if (Object.keys(diff).length === 0) {
          updated.push({ material: rowToMaterial(row), changed: false, diff: {} })
          continue
        }
        const nextRev = expected + 1
        db.prepare(
          `UPDATE case_materials
           SET category = ?, side = ?, type = ?, party_ids_json = ?, authority = ?,
               content_note = ?, purpose_note = ?, metadata_json = ?, metadata_revision = ?, updated_at = ?
           WHERE id = ? AND metadata_revision = ?`,
        ).run(
          nextCols.category, nextCols.side, nextCols.type, nextCols.party_ids_json, nextCols.authority,
          nextCols.content_note, nextCols.purpose_note, JSON.stringify(nextMeta), nextRev, now,
          row.id, expected,
        )
        registry.cases.appendAudit?.('case.material.metadata', row.id, {
          caseId: row.case_id,
          evidenceId: row.evidence_id,
          beforeRevision: expected,
          afterRevision: nextRev,
          diff,
        })
        updated.push({ material: rowToMaterial(db.prepare('SELECT * FROM case_materials WHERE id = ?').get(row.id)), changed: true, diff })
      }
      return { updated, count: updated.length, changedCount: updated.filter((u) => u.changed).length }
    })
  }

  function listMaterialsView(caseId, filters = {}) {
    const cleanCaseId = typeof caseId === 'string' ? caseId.trim() : ''
    const rows = db.prepare(
      'SELECT * FROM case_materials WHERE case_id = ? ORDER BY group_order ASC, created_at ASC, id ASC',
    ).all(cleanCaseId)

    const limit = Math.min(Math.max(Number(filters.limit) || 200, 1), 500)
    const offset = Math.max(Number(filters.offset) || 0, 0)

    const matched = []
    for (const row of rows) {
      const ev = evidenceStore.get(row.evidence_id)
      const mat = rowToMaterial(row, {
        evidenceName: ev?.name ?? '',
        evidenceRevision: ev?.revision ?? null,
        sha256: ev?.sha256 ?? null,
        missingFile: !ev || isFileMissing(ev),
      })
      if (filters.partyId && !mat.partyIds.includes(String(filters.partyId))) continue
      if (filters.category && mat.category !== String(filters.category)) continue
      if (filters.side && mat.side !== String(filters.side)) continue
      if (filters.type && mat.type !== String(filters.type)) continue
      if (filters.dateFrom && (!mat.dateFrom || mat.dateFrom < String(filters.dateFrom))) continue
      if (filters.dateTo && (!mat.dateTo || mat.dateTo > String(filters.dateTo))) continue
      if (filters.pendingOnly && !mat.pendingReview) continue
      matched.push(mat)
    }

    const page = matched.slice(offset, offset + limit)
    return {
      caseId: cleanCaseId,
      view: filters.view || 'default',
      materials: page,
      total: matched.length,
      limit,
      offset,
      hasMore: offset + page.length < matched.length,
    }
  }

  return {
    bindMaterials,
    reorderGroups,
    registerVolume,
    renameVolume,
    attachToVolume,
    listVolumes,
    unlinkMaterial,
    patchMaterialMetadata,
    batchPatchMetadata,
    listMaterialsView,
    resolveEvidenceDiskPath,
    caseEvidenceDir,
  }
}

export function bindMaterials(svc, caseId, items) { return svc.bindMaterials(caseId, items) }
export function reorderGroups(svc, caseId, orderedIds) { return svc.reorderGroups(caseId, orderedIds) }
export function registerVolume(svc, caseId, payload) { return svc.registerVolume(caseId, payload) }
export function attachToVolume(svc, volumeId, items) { return svc.attachToVolume(volumeId, items) }
export function patchMaterialMetadata(svc, id, patch, expectedMetadataRevision) {
  return svc.patchMaterialMetadata(id, patch, expectedMetadataRevision)
}
export function batchPatchMetadata(svc, ids, patch, perItemExpected, options) {
  return svc.batchPatchMetadata(ids, patch, perItemExpected, options)
}
export function listMaterialsView(svc, caseId, filters) { return svc.listMaterialsView(caseId, filters) }

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})

export function mountMaterials(ctx, registry, deps = {}) {
  const svc = createMaterialsService(registry, deps)
  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases/materials${path}`,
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
  }), `juscite-cases: /api/juscite-cases/materials${path}`)

  const readJson = async (req) => {
    const raw = await req.text()
    return raw.trim() ? JSON.parse(raw) : {}
  }

  route('', ['GET', 'HEAD'], async (req) => {
    const sp = new URL(req.url).searchParams
    return svc.listMaterialsView(sp.get('caseId') || '', {
      view: sp.get('view') || undefined,
      partyId: sp.get('partyId') || undefined,
      category: sp.get('category') || undefined,
      side: sp.get('side') || undefined,
      type: sp.get('type') || undefined,
      dateFrom: sp.get('dateFrom') || undefined,
      dateTo: sp.get('dateTo') || undefined,
      pendingOnly: sp.get('pendingOnly') === '1' || sp.get('pendingOnly') === 'true',
      limit: sp.get('limit') || undefined,
      offset: sp.get('offset') || undefined,
    })
  })
  route('/bind', ['POST'], async (req) => {
    const b = await readJson(req)
    return svc.bindMaterials(b.caseId, b.items)
  })
  route('/reorder', ['POST'], async (req) => {
    const b = await readJson(req)
    return svc.reorderGroups(b.caseId, b.orderedIds)
  })
  route('/volume/create', ['POST'], async (req) => {
    const b = await readJson(req)
    return svc.registerVolume(b.caseId, b)
  })
  route('/volume/rename', ['POST'], async (req) => {
    const b = await readJson(req)
    return svc.renameVolume(b.volumeId, b.name)
  })
  route('/volume/attach', ['POST'], async (req) => {
    const b = await readJson(req)
    return svc.attachToVolume(b.volumeId, b.items)
  })
  route('/volumes', ['GET', 'HEAD'], async (req) => {
    const caseId = new URL(req.url).searchParams.get('caseId') || ''
    return svc.listVolumes(caseId)
  })
  route('/unlink', ['POST'], async (req) => {
    const b = await readJson(req)
    return svc.unlinkMaterial(b.caseId, b.materialId ?? b.evidenceId)
  })
  route('/metadata', ['POST'], async (req) => {
    const b = await readJson(req)
    return svc.patchMaterialMetadata(b.id ?? b.materialId ?? b.evidenceId, b.patch, b.expectedMetadataRevision)
  })
  route('/metadata-batch', ['POST'], async (req) => {
    const b = await readJson(req)
    return svc.batchPatchMetadata(b.ids, b.patch, b.perItemExpected, { caseId: b.caseId })
  })
  route('/cloud-status', ['GET', 'HEAD', 'POST'], async () => ({
    connected: false,
    provider: null,
    code: 'cloud_provider_not_configured',
    message: '未接入云盘 provider',
  }))

  return svc
}
