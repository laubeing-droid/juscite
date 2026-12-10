/** Real redline comparison of two explicit DOCX originals through the pinned
 * Docxodus engine. The comparison is a thin adapter over the existing docs CAS
 * store: it reads two clear byte sources (a document revision and caller-supplied
 * reference bytes), runs the original version-compare algorithm, and stores the
 * blackline as a NEW document copy. Neither input is ever modified. */
import { compareDocuments } from './upstream/redline/version-compare.js'

const fail = (message, status = 400) => { const error = new Error(message); error.docsStatus = status; throw error }
const MAX_BYTES = 64 * 1024 * 1024

export function createComparisonService({ db, docx }) {
  const decodeReference = value => {
    if (typeof value !== 'string' || !value || value.length > Math.ceil(MAX_BYTES / 3) * 4) fail('参考 DOCX 数据无效或超过64MiB', 413)
    const bytes = Buffer.from(value, 'base64')
    if (!bytes.length || bytes.length > MAX_BYTES || bytes.toString('base64') !== value) fail('参考 DOCX 文件数据无效')
    return bytes
  }

  // compare({documentId, baseRevision, otherBytes, otherName}, exec):
  // reads both explicit originals via the existing docx.open/save faces, runs
  // the original compare, saves the blackline as a new document copy. Input
  // bytes stay untouched the whole way through.
  const compare = async (input, exec = {}) => {
    const documentId = String(input.documentId || '')
    const baseRevision = input.baseRevision === undefined || input.baseRevision === null || input.baseRevision === ''
      ? undefined : Number(input.baseRevision)
    const base = docx.open({ documentId, revision: baseRevision })
      if (baseRevision !== undefined && base.revision !== baseRevision) fail('所选基准版本不存在', 404)
      const baseBytes = Buffer.from(base.contentBase64, 'base64')
      const otherBytes = decodeReference(input.otherBytes)
      const otherName = String(input.otherName || '参考版本').trim() || '参考版本'
      // The comparison engine opens temporary sessions on the two byte arrays and
      // closes them itself (finally close in the original modules); the arrays are
      // treated read-only throughout.
      const compared = await compareDocuments(
        { bytes: new Uint8Array(baseBytes), label: `${base.document.title || '当前稿'}@V${base.revision}` },
        { bytes: new Uint8Array(otherBytes), label: otherName },
        { ignoreFormatting: false, detectMoves: true, headersFooters: true },
        new Date().toISOString(),
      )
      if (exec.signal?.aborted) fail('比较已取消（结果未入库）', 499)
      // The blackline is stored as a new document copy; neither comparison input
      // is written back or bumped.
      const filename = `与 ${otherName} 的比较红线.docx`
      const saved = await docx.import({
        filename,
        contentBase64: Buffer.from(compared.blackline).toString('base64'),
        caseId: base.document.case_id || '',
        sourceOf: `双版本比较：${documentId}@V${base.revision} ↔ ${otherName}`,
      })
      return {
        ok: true,
        base: { documentId: base.document.id, revision: base.revision, title: base.document.title },
        other: { name: otherName },
        attribution: compared.attribution,
        changes: compared.changes,
        untracked: compared.untracked,
        left: compared.left,
        right: compared.right,
        proposals: compared.proposals,
        engine: 'docxodus-14.3.0',
        // What was actually computed vs stored: the blackline covers tracked
        // wording/structure revisions; pure-format-only inputs surface as an
        // empty change list with the scope stated, never a misleading
        // "identical document" claim.
        scope: '正文/页眉脚/脚注尾注的 Word 原生修订（w:ins/w:del/move）；仅格式差异不会冒称文字差异',
        result: { documentId: saved.document.id, revision: saved.revision, title: saved.document.title },
      }
  }

  return { compare }
}
