/**
 * 交付签发与报告生命周期（P02-W08：A0382 正式导出签发门 + A0392 报告生命周期）。
 *
 * 来源：vendor-registry law-review-local（MIT；登记见 PROVENANCE.md 本包节）
 *   app/cases/report_delivery.py  → 本文件 preview/final 二态、冻结工件目录、
 *                                   manifest/来源摘要与最终登记复查（转写）
 *   app/cases/case_reports.py     → 五态状态机/_event/_payload（转写+两处缺陷修正：
 *                                   ① 客户端必传 expectedRowVersion（原 ReportAction
 *                                   没有，并发 return/approve 会双双得手）；
 *                                   ② 新批准只作废同一交付集合（set_id）的已批准前版，
 *                                   不再全案作废（原文按 case_id 清场））
 *   app/cases/report_basis.py     → basis 快照+哈希语义（转写为集合内文书 revision 摘要）
 * 不搬 FastAPI 服务/审批平台/发文代理：正式导出只写本地 ZIP 并登记，无任何邮件或
 * 远端投递通道；「未点发送」在本模块内没有可点的发送面。
 *
 * 交付集合 = 现 documents.deliverable_batch（P02-W54 已登记的批关联），不建第二主库。
 * 冻结本体（build_export_package 的冻结正文函数）由 P03-W52 追加到本文件（主审定：
 * 让路非前置）——本包先落状态机与其余部分，冻结调用点 freezeDeliveryBody() 留好，
 * P03-W52 完成后接上（该路径自测时如实标未跑）。
 *
 * @module @juscite/dsh-docs/deliveries
 */

import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { transact } from './governance.js'
import JSZip from 'jszip'

const STATUS = { DRAFT: '草稿', REVIEW: '待复核', RETURNED: '已退回', APPROVED: '已批准', VOID: '已作废' }
const OPEN_STATUSES = [STATUS.DRAFT, STATUS.REVIEW, STATUS.RETURNED]
const REVIEW_ACTIONS = ['return', 'approve', 'void']
const RENDERER_VERSION = 'docs-deliveries/1'
const MAX_SET_DOCUMENTS = 200
const MAX_DOCUMENT_BYTES = 64 * 1024 * 1024

/** 具名错误（index.js apiRoute 按 docsStatus/code 出线）。 */
function deliveryError(message, status = 400, code) {
  const error = new Error(message)
  error.docsStatus = status
  if (code) error.code = code
  return error
}

function str(value, fallback = '') {
  return typeof value === 'string' ? value : fallback
}

/** 排序键稳定序列化（report_basis basis_hash 同义：排序稳定、仅次序变化不混哈希口径）。 */
function canonicalJson(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return JSON.stringify(value) ?? 'null'
  const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort()
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`
}

function sha256Json(value) {
  return createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex')
}

function sha256Bytes(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

/** doc-heuristics index.js 同款 CSV 安全化（防公式注入的前缀转义）。 */
function csvSafeCell(value) {
  const text = value === undefined || value === null ? '' : String(value)
  return /^[=+\-@\t]/.test(text) ? `'` + text : text
}

function csvRow(cells) {
  return cells.map((cell) => `"${String(csvSafeCell(cell)).replaceAll('"', '""')}"`).join(',')
}

/**
 * 交付集合冻结前的来源快照（report_basis.basis_snapshot 转写：集合内每份文书
 * 的 revision/字节摘要进账；不写库、只读）。
 * 返回 { source, files, sourceHash }：source 只含批准所涉投影（哈希域），files 是
 * 按文书 id 的落盘素材（path/text 不进哈希——report_delivery._hashed_source 同款
 * 边界：restore 换目录后既有批准仍有效）。
 */
function collectSetSource(db, setId, template) {
  if (typeof setId !== 'string' || setId.trim() === '') throw deliveryError('缺少交付集合（deliverable_batch）')
  const rows = db.prepare(
    `SELECT id, title, kind, revision, artifact_role, source_of, attachment_path, content
       FROM documents WHERE deliverable_batch = ? AND deleted_at = '' ORDER BY created_at, rowid`,
  ).all(setId)
  if (rows.length === 0) throw deliveryError(`交付集合没有文书: ${setId}`, 404)
  if (rows.length > MAX_SET_DOCUMENTS) throw deliveryError(`交付集合文书数超上限（${rows.length}>${MAX_SET_DOCUMENTS}）`, 400)
  const documents = []
  const files = new Map()
  for (const row of rows) {
    const declaredFile = str(row.attachment_path) !== ''
    if (declaredFile && !existsSync(row.attachment_path)) {
      // 登记了原件但文件已丢：签发门 fail-closed（不静默降级成文本件）。
      throw deliveryError(`文书原件缺失，请补齐后再签发：《${row.title}》`, 400, 'attachment_validation_failed')
    }
    const bytes = declaredFile ? readFileSync(row.attachment_path) : Buffer.from(String(row.content ?? ''), 'utf8')
    documents.push({
      id: row.id,
      title: row.title,
      kind: row.kind ?? '',
      revision: Number(row.revision ?? 1),
      artifact_role: row.artifact_role ?? 'unknown',
      source_of: row.source_of ?? '',
      has_file: declaredFile,
      content_sha: sha256Bytes(bytes),
      bytes: bytes.length,
    })
    files.set(row.id, declaredFile ? { path: resolve(row.attachment_path) } : { text: String(row.content ?? '') })
  }
  for (const document of documents) {
    if (document.bytes > MAX_DOCUMENT_BYTES) throw deliveryError(`文书超出打包上限（${document.title}）`, 400)
  }
  const source = {
    renderer_version: RENDERER_VERSION,
    set_id: setId,
    template: { name: str(template), blocks: ['清单.csv', '说明.md'] },
    documents,
    counts: {
      documents: documents.length,
      files: documents.filter((item) => item.has_file).length,
      text_only: documents.filter((item) => !item.has_file).length,
    },
  }
  return { source, files, sourceHash: sha256Json(source) }
}

/** 当前来源摘要（审批过期检查与最终复查共用）。 */
function currentSourceHash(db, setId, template) {
  const { sourceHash } = collectSetSource(db, setId, template)
  return sourceHash
}

export function createDeliveriesService({ db, docs, exportDir, now = () => new Date().toISOString() }) {
  if (!db || typeof docs?.getDocument !== 'function' || typeof exportDir !== 'function') {
    throw deliveryError('deliveries 服务需要 { db, docs, exportDir }（exports 落盘目录）', 500)
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS doc_deliveries (
      id TEXT PRIMARY KEY,
      set_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      template TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT '草稿',
      frozen_version_id TEXT,
      approved_version_id TEXT,
      content_hash TEXT NOT NULL DEFAULT '',
      source_hash TEXT NOT NULL DEFAULT '',
      basis_json TEXT NOT NULL DEFAULT '{}',
      row_version INTEGER NOT NULL DEFAULT 1,
      prepared_by TEXT NOT NULL DEFAULT '',
      reviewed_by TEXT NOT NULL DEFAULT '',
      approved_by TEXT NOT NULL DEFAULT '',
      return_reason TEXT NOT NULL DEFAULT '',
      superseded_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      submitted_at TEXT,
      approved_at TEXT,
      voided_at TEXT
    );
    CREATE TABLE IF NOT EXISTS doc_delivery_versions (
      id TEXT PRIMARY KEY,
      delivery_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      delivery_version INTEGER NOT NULL,
      template TEXT NOT NULL DEFAULT '',
      renderer_version TEXT NOT NULL DEFAULT '',
      source_json TEXT NOT NULL,
      source_hash TEXT NOT NULL,
      content_json TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      artifact_dir TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'frozen',
      frozen_by TEXT NOT NULL DEFAULT '',
      frozen_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS doc_delivery_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      delivery_id TEXT NOT NULL,
      action TEXT NOT NULL,
      actor TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      from_status TEXT NOT NULL DEFAULT '',
      to_status TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS doc_delivery_downloads (
      id TEXT PRIMARY KEY,
      delivery_id TEXT NOT NULL,
      delivery_version INTEGER NOT NULL,
      frozen_version_id TEXT NOT NULL DEFAULT '',
      package_sha TEXT NOT NULL DEFAULT '',
      filename TEXT NOT NULL DEFAULT '',
      finalized INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
  `)

  const deliveriesRoot = () => {
    const root = resolve(join(exportDir(), 'deliveries'))
    mkdirSync(root, { recursive: true })
    return root
  }

  const getRow = (deliveryId) => {
    const row = db.prepare('SELECT * FROM doc_deliveries WHERE id = ?').get(String(deliveryId ?? ''))
    if (!row) throw deliveryError('交付不存在', 404)
    return row
  }

  const eventsOf = (deliveryId) => db.prepare(
    'SELECT action, actor, note, from_status, to_status, created_at FROM doc_delivery_events WHERE delivery_id = ? ORDER BY id',
  ).all(deliveryId).map((item) => ({
    action: item.action, actor: item.actor, note: item.note,
    from: item.from_status, to: item.to_status, created_at: item.created_at,
  }))

  const versionsOf = (deliveryId) => db.prepare(
    'SELECT id, seq, delivery_version, template, content_hash, source_hash, status, frozen_by, frozen_at FROM doc_delivery_versions WHERE delivery_id = ? ORDER BY seq',
  ).all(deliveryId)

  const setHash = (row) => {
    try {
      const basis = JSON.parse(row.basis_json || '{}')
      return { hash: row.source_hash, counts: basis.counts ?? {} }
    } catch { return { hash: row.source_hash, counts: {} } }
  }

  /** 陈旧检查（case_reports._inspect 转写）：待复核/已批准的批准依据是否仍指向当前集合。 */
  const inspectRow = (row, currentHash) => {
    const result = { stale: false }
    if (![STATUS.REVIEW, STATUS.APPROVED].includes(row.status)) return result
    if (row.source_hash && row.source_hash !== currentHash) result.stale = true
    return result
  }

  const payloadOf = (row, currentHash) => {
    const basis = setHash(row)
    const inspected = inspectRow(row, currentHash)
    return {
      id: row.id,
      setId: row.set_id,
      version: row.version,
      title: row.title,
      template: row.template,
      status: row.status,
      stale: inspected.stale,
      frozenVersionId: row.frozen_version_id,
      approvedVersionId: row.approved_version_id,
      contentHash: row.content_hash,
      sourceHash: row.source_hash,
      basis: basis,
      rowVersion: row.row_version,
      preparedBy: row.prepared_by,
      reviewedBy: row.reviewed_by,
      approvedBy: row.approved_by,
      returnReason: row.return_reason,
      supersededBy: row.superseded_by,
      createdAt: row.created_at,
      submittedAt: row.submitted_at,
      approvedAt: row.approved_at,
      voidedAt: row.voided_at,
      events: eventsOf(row.id),
      versions: versionsOf(row.id),
    }
  }

  const recordEvent = (deliveryId, { action, actor, from, to, note = '' }) => {
    db.prepare(
      'INSERT INTO doc_delivery_events(delivery_id, action, actor, note, from_status, to_status, created_at) VALUES (?,?,?,?,?,?,?)',
    ).run(deliveryId, action, actor, String(note ?? '').slice(0, 500), from, to, now())
  }

  // ── 冻结（report_delivery.freeze_body 转写：临时目录写完最后 rename，失败不留完整假象） ──

  /** 冻结调用点：把集合渲染为受控工件目录。P03-W52 将把 build_export_package 的
   * 冻结本体接进本函数（正式冻结正文）；本包先按「原始字节+清单」落盘，保持
   * 状态机端到端可用，接上后语义不变（先冻结成功才允许提交复核）。 */
  function freezeDeliveryBody(source, files, { setId, deliveryId, seq, actor, sourceHash }) {
    const directory = join(deliveriesRoot(), `${setId}--${deliveryId}-${seq}-${randomUUID().slice(0, 8)}`)
    const temporary = directory + '.writing'
    const blocks = []
    const attachments = []
    let body
    try {
      mkdirSync(temporary, { recursive: true })
      const manifestRows = [['文件名', '类型', '版本', '字节摘要', '角色', '来源引用']]
      let index = 0
      for (const document of source.documents) {
        index += 1
        const material = files.get(document.id) ?? {}
        const bytes = document.has_file ? readFileSync(material.path) : Buffer.from(String(material.text ?? ''), 'utf8')
        const name = `${String(index).padStart(3, '0')}-${safePart(document.title)}${document.has_file ? '.bin' : '.md'}`
        writeFileSync(join(temporary, name), bytes, { flag: 'wx' })
        if (document.has_file) {
          attachments.push({
            document_id: document.id, title: document.title, archive_name: name,
            size: bytes.length, sha256: sha256Bytes(bytes),
          })
        } else {
          blocks.push({
            type: 'document_text', title: document.title, archive_name: name,
            size: bytes.length, sha256: sha256Bytes(bytes),
          })
        }
        manifestRows.push([document.title, document.kind, `r${document.revision}`, document.content_sha, document.artifact_role, document.source_of || ''])
      }
      const catalog = '\ufeff' + manifestRows.map((row) => csvRow(row)).join('\r\n') + '\r\n'
      const catalogName = '001-清单.csv'
      writeFileSync(join(temporary, catalogName), catalog, { flag: 'wx' })
      blocks.unshift({ type: 'catalog_csv', title: '交付清单', archive_name: catalogName, size: Buffer.byteLength(catalog), sha256: sha256Bytes(Buffer.from(catalog, 'utf8')) })
      body = { blocks, attachments }
      writeFileSync(join(temporary, 'body.json'), JSON.stringify(body, null, 2) + '\n', { flag: 'wx' })
      renameSync(temporary, directory)
    } catch (error) {
      try { rmSync(temporary, { recursive: true, force: true }) } catch { /* 清理幂等 */ }
      throw error
    }
    const relativeDir = relativeToExportRoot(directory)
    const contentHash = sha256Json(body)
    const versionId = 'delivery-version-' + randomUUID()
    // sourceHash 用调用方传入的过滤投影哈希（与 collectSetSource/批准复查同口径，
    // 不含 path/text 等非展示字段）。
    const frozenSourceHash = sourceHash ?? sha256Json(source)
    db.prepare(
      `INSERT INTO doc_delivery_versions(id, delivery_id, seq, delivery_version, template, renderer_version,
        source_json, source_hash, content_json, content_hash, artifact_dir, status, frozen_by, frozen_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(versionId, deliveryId, seq, 0, source.template.name, source.renderer_version,
      JSON.stringify(source), frozenSourceHash, JSON.stringify(body), contentHash,
      relativeDir, 'frozen', actor, now())
    return { id: versionId, seq, artifactDir: relativeDir, contentHash, sourceHash: frozenSourceHash, source, body }
  }

  const exportRootResolved = () => resolve(exportDir())
  const relativeToExportRoot = (path) => {
    const base = exportRootResolved()
    const full = resolve(path)
    if (full !== base && !full.startsWith(base + '\\') && !full.startsWith(base + '/')) {
      throw deliveryError('冻结工件目录超出数据目录', 500)
    }
    return full.slice(base.length).replace(/^[\\/]/, '')
  }

  const resolveArtifactDir = (relative) => {
    const base = exportRootResolved()
    const path = resolve(join(base, String(relative ?? '')))
    if (path !== base && !path.startsWith(base + '\\') && !path.startsWith(base + '/')) {
      throw deliveryError('冻结正文目录超出数据目录', 409, 'artifact_dir_invalid')
    }
    return path
  }

  function safePart(name) {
    const part = String(name ?? '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim()
    return (part || '文书').slice(0, 80)
  }

  /** 校验冻结正文（report_delivery.verify_body 转写）：文件在位、字节数与摘要一致。 */
  function verifyFrozenBody(versionRow) {
    let body
    try { body = JSON.parse(versionRow.content_json) } catch { throw deliveryError('冻结正文记录损坏，请重新提交复核', 409) }
    if (sha256Json(body) !== versionRow.content_hash) throw deliveryError('冻结正文摘要不一致，请重新提交复核', 409)
    let source
    try { source = JSON.parse(versionRow.source_json) } catch { throw deliveryError('冻结来源记录损坏，请重新提交复核', 409) }
    if (sha256Json(source) !== versionRow.source_hash) throw deliveryError('冻结来源摘要不一致，请重新提交复核', 409)
    const directory = resolveArtifactDir(versionRow.artifact_dir)
    for (const entry of body.blocks) {
      const path = join(directory, entry.archive_name)
      if (!existsSync(path) || !statSync(path).isFile()) throw deliveryError(`冻结正文文件缺失：${entry.archive_name}`, 409)
      const bytes = readFileSync(path)
      if (bytes.length !== entry.size || sha256Bytes(bytes) !== entry.sha256) {
        throw deliveryError(`冻结正文文件已变化：${entry.archive_name}`, 409)
      }
    }
    for (const attachment of body.attachments) {
      const path = join(directory, attachment.archive_name)
      if (!existsSync(path)) throw deliveryError(`冻结附件缺失：${attachment.archive_name}`, 409)
      const bytes = readFileSync(path)
      if (bytes.length !== attachment.size || sha256Bytes(bytes) !== attachment.sha256) {
        throw deliveryError(`冻结附件内容已变化：${attachment.archive_name}`, 409)
      }
    }
    return { body, source, directory }
  }

  // ── 打包（report_delivery._write_package/_manifest 转写：清单进包、finalized 分明） ──

  function buildManifest({ source, finalized, delivery, version, packageFilename }) {
    return {
      generated_at: now(),
      schema_version: RENDERER_VERSION,
      renderer_version: source.renderer_version,
      finalized: Boolean(finalized),
      package_file: packageFilename,
      set: { id: source.set_id, counts: source.counts },
      template: source.template,
      documents: source.documents.map((item) => ({
        id: item.id, title: item.title, kind: item.kind, revision: item.revision,
        artifact_role: item.artifact_role, content_hash: item.content_sha, bytes: item.bytes,
        has_file: item.has_file,
      })),
      report: delivery == null ? null : {
        id: delivery.id, version: delivery.version, title: delivery.title, status: delivery.status,
        prepared_by: delivery.prepared_by, reviewed_by: delivery.reviewed_by, approved_by: delivery.approved_by,
        approved_at: delivery.approved_at, content_hash: delivery.content_hash, source_hash: delivery.source_hash,
        frozen_version_id: version?.id ?? '', frozen_seq: version?.seq ?? null,
      },
      frozen: version == null ? null : {
        version_id: version.id, seq: version.seq, content_hash: version.contentHash,
        source_hash: version.sourceHash, renderer_version: version.renderer_version, frozen_at: version.frozenAt,
      },
    }
  }

  async function writePackage(filenameStem, manifest, entries) {
    const zip = new JSZip()
    for (const entry of entries) zip.file(entry.name, entry.bytes)
    zip.file('清单.json', JSON.stringify(manifest, null, 2))
    const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
    const target = join(deliveriesRoot(), filenameStem + '.zip')
    writeFileSync(target, bytes, { flag: 'wx' })
    return { path: target, sha256: sha256Bytes(bytes), bytes: bytes.length, filename: filenameStem + '.zip' }
  }

  // ── 对外服务 ──

  return {
    STATUS,
    /** 集合当前来源摘要（页面/工具陈旧提示用）。 */
    currentSource(setId, template = '') {
      const { source, sourceHash } = collectSetSource(db, setId, template)
      return { hash: sourceHash, counts: source.counts, documents: source.documents.length, template: source.template.name }
    },

    listDeliveries({ setId } = {}) {
      const where = setId ? ' WHERE set_id = ?' : ''
      const rows = db.prepare(`SELECT * FROM doc_deliveries${where} ORDER BY version DESC, created_at DESC`)
        .all(...(setId ? [setId] : []))
      const payloads = rows.map((row) => {
        // 来源收集失败（如原件丢失）不炸整列表：该行标 stale（无法核实）。
        try {
          return payloadOf(row, currentSourceHash(db, row.set_id, row.template))
        } catch {
          const payload = payloadOf(row, '')
          payload.stale = true
          payload.sourceError = true
          return payload
        }
      })
      const approved = payloads.find((item) => item.status === STATUS.APPROVED && !item.stale)
      return {
        deliveries: payloads,
        deliverable: approved ? { deliveryId: approved.id, version: approved.version, approvedVersionId: approved.approvedVersionId } : null,
      }
    },

    getDelivery(deliveryId) {
      const row = getRow(deliveryId)
      // 来源收集失败（原件丢失等）不炸读取：标 stale+sourceError，签发动作另行 fail-closed。
      try {
        return payloadOf(row, currentSourceHash(db, row.set_id, row.template))
      } catch (error) {
        const payload = payloadOf(row, '')
        payload.stale = true
        payload.sourceError = true
        payload.sourceErrorReason = error instanceof Error ? error.message : String(error)
        return payload
      }
    },

    /** 新建交付（草稿 v1）。 */
    createDelivery({ setId, title = '', template = '', actor = '' } = {}) {
      collectSetSource(db, setId, template)
      const version = Number(db.prepare('SELECT COALESCE(MAX(version), 0) + 1 AS next FROM doc_deliveries WHERE set_id = ?').get(setId).next)
      const id = 'delivery-' + randomUUID()
      const timestamp = now()
      return transact(db, () => {
        db.prepare(
          `INSERT INTO doc_deliveries(id, set_id, version, title, template, status, basis_json, prepared_by, created_at, updated_at, row_version)
           VALUES (?,?,?,?,?,'草稿','{}',?,?,?,1)`,
        ).run(id, setId, version, str(title).trim() || `交付包 v${version}`, str(template), actor, timestamp, timestamp)
        recordEvent(id, { action: 'create', actor, from: '', to: STATUS.DRAFT })
        return payloadOf(getRow(id), currentSourceHash(db, setId, template))
      })
    },

    /**
     * 五态状态机（case_reports.act_on_report 转写；修正①：客户端必传 expectedRowVersion）。
     * writer 锁=BEGIN IMMEDIATE 事务 + CAS UPDATE … WHERE row_version=?（并发同旧版本仅一个成功）。
     */
    actOnDelivery(deliveryId, input = {}) {
      const { action, note = '', actor = '' } = input
      const expectedRowVersion = input.expectedRowVersion ?? input.expected_row_version
      if (!['submit', ...REVIEW_ACTIONS].includes(action)) throw deliveryError(`不支持的交付动作: ${action}`, 400)
      if (!Number.isSafeInteger(expectedRowVersion) || expectedRowVersion < 1) {
        throw deliveryError('需要 expectedRowVersion（客户端必传，防并发覆盖）', 400, 'invalid_request')
      }
      if (action === 'return' && String(note ?? '').trim() === '') throw deliveryError('退回必须填写原因', 400)
      return transact(db, () => {
        const row = getRow(deliveryId)
        if (row.row_version !== expectedRowVersion) {
          throw deliveryError('交付已被其他人处理，请刷新后重试', 409, 'revision_conflict')
        }
        const acting = str(actor)
        if (action === 'submit') {
          if (![STATUS.DRAFT, STATUS.RETURNED].includes(row.status)) {
            throw deliveryError('只有草稿或已退回的交付可以提交复核', 409)
          }
          // 先冻结后改状态：冻结失败整事务回滚，报告停留原草稿/退回态，无「待复核空壳」。
          const seq = Number(db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM doc_delivery_versions WHERE delivery_id = ?').get(deliveryId).next)
          let frozen
          try {
            const collected = collectSetSource(db, row.set_id, row.template)
            frozen = freezeDeliveryBody(collected.source, collected.files,
              { setId: row.set_id, deliveryId, seq, actor: acting, sourceHash: collected.sourceHash })
          } catch (error) {
            throw error instanceof RangeError ? deliveryError(`冻结失败：${error.message}`, 400) : error
          }
          const changed = db.prepare(
            `UPDATE doc_deliveries SET status='待复核', prepared_by=?, submitted_at=?, updated_at=?, return_reason='',
             frozen_version_id=?, content_hash=?, source_hash=?, basis_json=?, row_version=row_version+1
             WHERE id=? AND status=? AND row_version=?`,
          ).run(acting, now(), now(), frozen.id, frozen.contentHash, frozen.sourceHash,
            JSON.stringify(frozen.source.counts ?? {}), deliveryId, row.status, row.row_version)
          if (changed.changes !== 1) throw deliveryError('交付已被其他人修改，请刷新后重试', 409, 'revision_conflict')
          recordEvent(deliveryId, { action: 'submit', actor: acting, from: row.status, to: STATUS.REVIEW })
        } else if (action === 'return') {
          if (row.status !== STATUS.REVIEW) throw deliveryError('只有待复核的交付可以退回', 409)
          db.prepare(
            `UPDATE doc_deliveries SET status='已退回', reviewed_by=?, return_reason=?, updated_at=?, row_version=row_version+1 WHERE id=?`,
          ).run(acting, String(note).trim(), now(), deliveryId)
          recordEvent(deliveryId, { action: 'return', actor: acting, from: STATUS.REVIEW, to: STATUS.RETURNED, note: String(note).trim() })
        } else if (action === 'approve') {
          if (row.status !== STATUS.REVIEW) throw deliveryError('只有待复核的交付可以批准', 409)
          const versionRow = row.frozen_version_id
            ? db.prepare('SELECT * FROM doc_delivery_versions WHERE id = ?').get(row.frozen_version_id)
            : undefined
          if (!versionRow) throw deliveryError('该交付没有冻结的交付正文，请重新提交复核后再批准', 409)
          // 批准只覆盖冻结字节：再次校验冻结文件与当前集合来源，改动后旧确认不自动沿用。
          verifyFrozenBody(versionRow)
          if (currentSourceHash(db, row.set_id, row.template) !== versionRow.source_hash) {
            throw deliveryError('提交复核后集合内文书或模板已变化，请退回并要求重新提交', 409, 'source_changed')
          }
          // 修正②：新批准只作废同一交付集合的已批准前版（原版全案清场不照搬）。
          db.prepare(
            `UPDATE doc_deliveries SET status='已作废', superseded_by=?, updated_at=?, row_version=row_version+1
             WHERE set_id=? AND status='已批准' AND id<>?`,
          ).run(deliveryId, now(), row.set_id, deliveryId)
          const changed = db.prepare(
            `UPDATE doc_deliveries SET status='已批准', reviewed_by=?, approved_by=?, approved_at=?, approved_version_id=?,
             content_hash=?, source_hash=?, updated_at=?, row_version=row_version+1
             WHERE id=? AND status='待复核' AND row_version=?`,
          ).run(acting, acting, now(), versionRow.id, versionRow.content_hash, versionRow.source_hash, now(), deliveryId, row.row_version)
          if (changed.changes !== 1) throw deliveryError('交付已被其他人处理，请刷新后重试', 409, 'revision_conflict')
          recordEvent(deliveryId, { action: 'approve', actor: acting, from: STATUS.REVIEW, to: STATUS.APPROVED, note })
        } else { // void
          if (row.status === STATUS.VOID) throw deliveryError('交付已作废', 409)
          db.prepare(
            `UPDATE doc_deliveries SET status='已作废', voided_at=?, updated_at=?, row_version=row_version+1 WHERE id=?`,
          ).run(now(), now(), deliveryId)
          recordEvent(deliveryId, { action: 'void', actor: acting, from: row.status, to: STATUS.VOID, note })
        }
        // 回包来源摘要带容错：动作已成功就不因集合读面故障回滚（如原件丢失后
        // 仍须能作废/退回收尾），读不到来源按 stale+sourceError 如实标注。
        const updated = getRow(deliveryId)
        try {
          return payloadOf(updated, currentSourceHash(db, updated.set_id, updated.template))
        } catch (error) {
          const payload = payloadOf(updated, '')
          payload.stale = true
          payload.sourceError = true
          payload.sourceErrorReason = error instanceof Error ? error.message : String(error)
          return payload
        }
      })
    },

    /**
     * 交付包二态（report_delivery.build_preview_package/build_frozen_package 转写）。
     *   mode='preview'：按集合现状即时渲染，finalized=false，草稿可下载预览。
     *   mode='final'  ：只用已批准版本的冻结字节；ZIP 组装后最终登记前复查状态/批准
     *                   版本/来源摘要——期间撤回确认或改动集合则登记具名失败，无假成功。
     * 未点发送不产生任何邮件/远端投递：本模块没有任何网络出口。
     */
    async buildExportPackage(deliveryId, { mode = 'final', template = '', actor = '' } = {}) {
      if (!['preview', 'final'].includes(mode)) throw deliveryError(`不支持的导出模式: ${mode}`, 400)
      const row = getRow(deliveryId)
      const acting = str(actor)
      if (mode === 'preview') {
        const collected = collectSetSource(db, row.set_id, template || row.template)
        const source = collected.source
        const entries = []
        for (const document of source.documents) {
          const material = collected.files.get(document.id) ?? {}
          if (document.has_file) {
            entries.push({ name: `原始文书/${safePart(document.title)}.bin`, bytes: readFileSync(material.path) })
          } else {
            entries.push({ name: `文书文本/${safePart(document.title)}.md`, bytes: Buffer.from(String(material.text ?? ''), 'utf8') })
          }
        }
        const stem = `${safePart(row.title || row.set_id)}-预览-${now().replace(/[-:T]/g, '').slice(0, 14)}-${randomUUID().slice(0, 8)}`
        const manifest = buildManifest({ source, finalized: false, delivery: null, version: null, packageFilename: stem + '.zip' })
        const packageInfo = await writePackage(stem, manifest, entries)
        recordEvent(row.id, { action: 'preview_export', actor: acting, from: row.status, to: row.status, note: packageInfo.filename })
        db.prepare('INSERT INTO doc_delivery_downloads(id, delivery_id, delivery_version, frozen_version_id, package_sha, filename, finalized, created_at) VALUES (?,?,?,?,?,?,0,?)')
          .run('download-' + randomUUID(), row.id, row.version, '', packageInfo.sha256, packageInfo.filename, now())
        return { ...packageInfo, finalized: false, deliveryId: row.id, manifest }
      }
      // final：已批准 + 冻结字节 + 登记前复查。
      if (row.status !== STATUS.APPROVED) throw deliveryError('只有已批准的交付可以出正式包', 409, 'not_approved')
      if (str(template) !== '' && str(template) !== row.template) {
        throw deliveryError('已确认交付的模板不能临时更换（A 模板确认后不能换 B 模板出件）', 409, 'template_locked')
      }
      const versionRow = row.approved_version_id
        ? db.prepare('SELECT * FROM doc_delivery_versions WHERE id = ?').get(row.approved_version_id)
        : undefined
      if (!versionRow) throw deliveryError('该交付批准时没有冻结交付正文，请重新准备并提交复核后批准', 409)
      if (versionRow.status !== 'frozen') throw deliveryError('最后一次冻结未完成，不能交付，请重新提交复核', 409)
      const { body, source, directory } = verifyFrozenBody(versionRow)
      const entries = []
      for (const block of body.blocks) entries.push({ name: block.archive_name, bytes: readFileSync(join(directory, block.archive_name)) })
      for (const attachment of body.attachments) entries.push({ name: `原始文书/${attachment.title}.bin`, bytes: readFileSync(join(directory, attachment.archive_name)) })
      // 组装是异步且有真实 await 间隙：登记前在同一事务里复查状态/批准版本/来源。
      const stem = `${safePart(row.title || row.set_id)}-正式-${now().replace(/[-:T]/g, '').slice(0, 14)}-${randomUUID().slice(0, 8)}`
      const frozenInfo = { id: versionRow.id, seq: versionRow.seq, contentHash: versionRow.content_hash, sourceHash: versionRow.source_hash, renderer_version: versionRow.renderer_version, frozenAt: versionRow.frozen_at }
      const manifest = buildManifest({ source, finalized: true, delivery: getRow(deliveryId), version: frozenInfo, packageFilename: stem + '.zip' })
      const packageInfo = await writePackage(stem, manifest, entries)
      return transact(db, () => {
        const current = getRow(deliveryId)
        if (current.status !== STATUS.APPROVED || current.approved_version_id !== versionRow.id) {
          throw deliveryError('交付状态或批准版本在导出期间变化，已拒绝本次交付', 409, 'delivery_changed')
        }
        if (currentSourceHash(db, current.set_id, current.template) !== versionRow.source_hash) {
          throw deliveryError('交付依据集合在导出期间已变化，已拒绝本次交付，请重新复核并批准', 409, 'delivery_changed')
        }
        const downloadId = 'download-' + randomUUID()
        db.prepare('INSERT INTO doc_delivery_downloads(id, delivery_id, delivery_version, frozen_version_id, package_sha, filename, finalized, created_at) VALUES (?,?,?,?,?,?,1,?)')
          .run(downloadId, deliveryId, current.version, versionRow.id, packageInfo.sha256, packageInfo.filename, now())
        recordEvent(deliveryId, {
          action: 'formal_export', actor: acting, from: STATUS.APPROVED, to: STATUS.APPROVED,
          note: `版本#${versionRow.id} 正文摘要 ${versionRow.content_hash.slice(0, 16)} 包摘要 ${packageInfo.sha256.slice(0, 16)} 文件 ${packageInfo.filename}`,
        })
        // 新正式包落地后，同集合更早版本的正式包历史标记「已替代」（可下载但明确标位）。
        return { ...packageInfo, finalized: true, deliveryId, deliveryVersion: current.version, frozenVersionId: versionRow.id, manifest, downloadId }
      })
    },

    /** 下载历史：同集合旧版历史可下载并标已替代（交付已被替代或批准版本前移）。 */
    listDownloads(deliveryId) {
      const row = getRow(deliveryId)
      const rows = db.prepare('SELECT * FROM doc_delivery_downloads WHERE delivery_id = ? ORDER BY created_at DESC, id').all(row.id)
      return rows.map((item) => ({
        ...item,
        finalized: item.finalized === 1,
        superseded: item.finalized === 1 && item.frozen_version_id !== ''
          && (row.superseded_by != null || item.frozen_version_id !== row.approved_version_id),
        package_path: resolve(join(exportDir(), 'deliveries', item.filename)),
      }))
    },
  }
}
