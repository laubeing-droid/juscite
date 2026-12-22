/**
 * Tamper-evident export manifest for a fixed set of document revisions.
 *
 * P13-W158（A0245）新建文件。来源：workflow-schema backend/src/modules/projects/
 * projects.export.ts `buildProjectExportManifest`（20261206_克隆在档，AGPL-3.0）
 * 复制后适配——Supabase projects/documents/document_versions/document_edits 查询
 * 换现 docs 表（documents/doc_versions/docx_changes）；memory 导出不搬（现库无
 * 该面）；manifest 顶体加 verification_scope 固定口径行（不宣称法律有效/送达）。
 * 登记见 plugins/dsh-engine/PROVENANCE.md「docs 包 P13-W158」节。
 *
 * 同一快照纪律：ZIP 原件 bytes 与 manifest digest 必须同源——readBytes 回调由
 * 调用方（docs/index.js exportWithManifest）注入并按 (documentId, revision)
 * 备忘；先读 bytes、后算 digest，缺原件标 unverifiable，绝不以当前版本 hash
 * 冒充旧版；存量 content_sha256 与本次实测不符 = 导出期间外部替换，标
 * stored_digest_mismatch。签名走 upstream/manifest-signing.js sealManifest。
 */
import { createHash } from 'node:crypto'
import { sealManifest } from './upstream/manifest-signing.js'

/** 单份原件 bytes 的逐字节 SHA-256（hex）。 */
export function digestDocument(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

/** 清单固定口径：只声明字节一致性，不宣称法律效力/送达/事实真实性。 */
export const VERIFICATION_SCOPE =
  '本清单及其签名仅证明：导出文件与签发时工作区选定版本的字节逐位一致。'
    + '不证明文书法律效力、送达完成或事实真实性。'

const basenameOf = (path) => String(path ?? '').replace(/\\/g, '/').split('/').pop() ?? ''

/**
 * 按选定 document revisions 构建防篡改 manifest（body → digest → 可选签名）。
 * @param {object} args
 * @param {import('node:sqlite').DatabaseSync} args.db - docs 库句柄（documents/
 *   doc_versions/docx_changes 三表现有查询，不建第二正文主账）。
 * @param {string[]} args.documentIds - 成套导出的文书 id（顺序即清单顺序）。
 * @param {Record<string, number|'all'|'current'>} [args.revisions] - 每份文书的
 *   固定选定 revision；'all'（缺省）= 全部历史版本 + 当前版本，'current' = 仅当前
 *   版本，数字 = 仅该 revision。选定的 revision 不存在时条目标 original_missing，
 *   不静默换当前版本。
 * @param {(documentId: string, revision: number) => Buffer|null|Promise<Buffer|null>} args.readBytes
 *   原件 bytes 读取回调（调用方备忘同一读取，ZIP 用同一份 bytes）。
 * @param {{privateKey: object, identity: object}|null} [args.signingKey]
 *   已初始化签名密钥（manifest-signing.js initializeSigningKey 产物）；
 *   null → manifest.signature 显式 'unsigned'。
 * @param {string} [args.exportedAt] - 签发时间（ISO；缺省现在）。
 */
export async function buildProjectExportManifest({
  db, documentIds, revisions = {}, readBytes, signingKey = null,
  exportedAt = new Date().toISOString(),
}) {
  const body = {
    manifest_version: 1,
    exported_at: exportedAt,
    verification_scope: VERIFICATION_SCOPE,
    documents: [],
  }
  for (const documentId of documentIds) {
    const document = db.prepare('SELECT * FROM documents WHERE id = ?').get(String(documentId))
    if (document === undefined) throw manifestError('manifest_document_missing', `文书不存在: ${documentId}`, 404)
    const selected = revisions[document.id] === undefined ? 'all' : revisions[document.id]
    const versions = await collectVersions(db, document, selected, readBytes)
    const edits = db.prepare(
      'SELECT seq, base_revision, revision, before_text, after_text, author, status, change_ids, reason, created_at'
        + ' FROM docx_changes WHERE document_id = ? ORDER BY seq ASC',
    ).all(document.id).map((row) => ({
      seq: Number(row.seq),
      base_revision: Number(row.base_revision),
      revision: Number(row.revision),
      author: row.author,
      status: row.status,
      change_ids: JSON.parse(row.change_ids || '[]').map(String),
      reason: row.reason,
      created_at: row.created_at,
    }))
    body.documents.push({
      document_id: document.id,
      title: document.title,
      kind: document.kind ?? '',
      case_id: document.case_id ?? '',
      status: (document.deleted_at ?? '') !== '' ? 'deleted' : 'active',
      deleted_at: document.deleted_at ?? '',
      current_revision: Number(document.revision),
      created_at: document.created_at,
      versions,
      edits,
    })
  }
  return sealManifest(body, signingKey)
}

/**
 * 一个文书版本的清单条目：bytes 读取 → digest → 可验证性判定。
 * - 当前版本 bytes 来自 documents.attachment_path，历史版本来自
 *   doc_versions.attachment_path（读取都经 readBytes 回调，与 ZIP 同源）。
 * - 缺原件：content_sha256=null + verifiable:false + original_missing（绝不以
 *   其他版本的 hash 冒充）。
 * - 实测 digest 与存量 content_sha256 不符：verifiable:false +
 *   stored_digest_mismatch（导出期间外部替换检测）。
 */
async function versionEntry(row, bytes, storedDigest) {
  if (bytes === null || bytes === undefined) {
    return {
      document_id: row.document_id, revision: row.revision, version_id: row.version_id ?? null,
      origin: row.origin, title: row.title, note: row.note ?? '',
      filename: row.filename ?? '', size_bytes: bytes === null ? null : bytes.length,
      content_sha256: null, verifiable: false, unverifiable_reason: 'original_missing',
      created_at: row.created_at,
    }
  }
  const computed = digestDocument(bytes)
  const mismatch = typeof storedDigest === 'string' && storedDigest !== '' && storedDigest !== computed
  return {
    document_id: row.document_id, revision: row.revision, version_id: row.version_id ?? null,
    origin: row.origin, title: row.title, note: row.note ?? '',
    filename: row.filename ?? '', size_bytes: bytes.length,
    content_sha256: computed,
    verifiable: !mismatch,
    unverifiable_reason: mismatch ? 'stored_digest_mismatch' : null,
    created_at: row.created_at,
  }
}

/** 归集一个文书的选定版本行（current + doc_versions），逐版本读 bytes。 */
async function collectVersions(db, document, selected, readBytes) {
  const rows = []
  if (selected === 'all' || selected === 'current' || Number(selected) === Number(document.revision)) {
    rows.push({
      document_id: document.id, revision: Number(document.revision), version_id: null,
      origin: 'current', title: document.title, note: 'current',
      filename: basenameOf(document.attachment_path), created_at: document.created_at,
      attachment_path: document.attachment_path ?? '', stored_digest: null,
    })
  }
  const archived = db.prepare(
    'SELECT * FROM doc_versions WHERE document_id = ? ORDER BY revision ASC, created_at ASC',
  ).all(document.id)
  for (const row of archived) {
    if (selected !== 'all' && Number(selected) !== Number(row.revision)) continue
    rows.push({
      document_id: row.document_id, revision: Number(row.revision), version_id: row.id,
      origin: 'archived', title: row.title, note: row.note ?? '',
      filename: basenameOf(row.attachment_path), created_at: row.created_at,
      attachment_path: row.attachment_path ?? '', stored_digest: row.content_sha256 ?? null,
    })
  }
  const entries = []
  for (const row of rows) {
    const bytes = readBytes ? await readBytes(row.document_id, row.revision, row) : null
    entries.push(await versionEntry(row, bytes ?? null, row.stored_digest))
  }
  return entries
}

/** 具名清单错误（docs 路由层按 docsStatus 透出）。 */
function manifestError(code, message, status = 400) {
  const error = new Error(message)
  error.code = code
  error.reasonCode = code
  error.docsStatus = status
  return error
}
