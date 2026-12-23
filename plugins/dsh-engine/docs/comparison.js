/** Real redline comparison of two explicit DOCX originals through the pinned
 * Docxodus engine. The comparison is a thin adapter over the existing docs CAS
 * store: it reads two clear byte sources (a document revision and caller-supplied
 * reference bytes), runs the original version-compare algorithm, and stores the
 * blackline as a NEW document copy. Neither input is ever modified. */
import { createHash } from 'node:crypto'
import { compareDocuments, readComparisonParagraphs } from './upstream/ooxml-redline/version-compare.js'

const fail = (message, status = 400, code = '') => {
  const error = new Error(message)
  error.docsStatus = status
  if (code) error.code = code
  throw error
}
const MAX_BYTES = 64 * 1024 * 1024

function stableDiffId(index, beforeText = '', afterText = '') {
  const b8 = String(Array.isArray(beforeText) ? beforeText.join('\n') : (beforeText ?? '')).slice(0, 8)
  const a8 = String(Array.isArray(afterText) ? afterText.join('\n') : (afterText ?? '')).slice(0, 8)
  const digest = createHash('sha1').update(`${b8}\0${a8}`, 'utf8').digest('hex').slice(0, 8)
  return `d${index + 1}_${digest}`
}

/** P04-W09（A0078/A0149）：为每条差异赋稳定 diff_id；越界/未知编号返回 unlocated，绝不归第一条。 */
export function diffsWithStableIds(result, requestedIndex = undefined) {
  const list = Array.isArray(result)
    ? result
    : Array.isArray(result?.changes)
      ? result.changes
      : []
  const mapped = list.map((item, idx) => ({
    ...item,
    diff_id: item?.diff_id || stableDiffId(idx, item?.before, item?.after),
    before_line: item?.source?.before_line ?? item?.before_range?.[0] ?? item?.location?.paragraph ?? idx + 1,
    after_line: item?.source?.after_line ?? item?.after_range?.[0] ?? item?.location?.paragraph ?? idx + 1,
  }))
  if (requestedIndex !== undefined && requestedIndex !== null) {
    const n = Number(requestedIndex)
    if (!Number.isInteger(n) || n < 0 || n >= mapped.length) {
      return {
        diff_id: 'unlocated',
        located: false,
        requestedIndex,
        reason: 'diff_index_out_of_range',
      }
    }
    return { ...mapped[n], located: true }
  }
  return Array.isArray(result) ? mapped : { ...(result || {}), changes: mapped }
}

export function createComparisonService({ db, docx }) {
  const compareBytes = (baseBytes, baseLabel, otherBytes, otherLabel) => compareDocuments(
    { bytes: new Uint8Array(baseBytes), label: baseLabel },
    { bytes: new Uint8Array(otherBytes), label: otherLabel },
    { ignoreFormatting: false, detectMoves: true, headersFooters: true },
    new Date().toISOString(),
  )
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
      const compared = await compareBytes(baseBytes, `${base.document.title || '当前稿'}@V${base.revision}`, otherBytes, otherName)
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

  const compareReadOnly = async (input, signal) => {
    const { left, right, cursor = 0, limit = 25 } = input
    if (![left?.revision, right?.revision].every(value => Number.isSafeInteger(value) && value > 0) ||
        !Number.isSafeInteger(cursor) || cursor < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      fail('比较需要两个确定版本及有效的分页参数')
    }
    signal?.throwIfAborted()
    const base = docx.open({ documentId: left.id, revision: left.revision })
    const other = docx.open({ documentId: right.id, revision: right.revision })
    const compared = await compareBytes(Buffer.from(base.contentBase64, 'base64'), '基准稿',
      Buffer.from(other.contentBase64, 'base64'), '对照稿')
    signal?.throwIfAborted()
    const rows = [...compared.untracked, ...compared.proposals, ...compared.changes]
    const total = rows.length
    const outcomes = rows.slice(cursor, cursor + limit).map(row => {
      const visible = { id: row.id, kind: row.kind, location: row.location ?? null }
      for (const key of ['before', 'after', 'text']) {
        if (typeof row[key] !== 'string') continue
        visible[key] = row[key].slice(0, 4000)
        if (visible[key].length < row[key].length) visible.notShown = true
      }
      return visible
    })
    return { ok: true, left, right, outcomes, total, nextCursor: cursor + outcomes.length < total ? cursor + outcomes.length : null }
  }

  // ── P04-W09（A0023/A0078/A0093/A0141/A0149/A0173/R004）──
  const resolveCompareSide = (side = {}) => {
    if (!side || typeof side !== 'object') fail('比较侧参数缺失', 400, 'invalid_compare_side')
    if (side.documentId) {
      const documentId = String(side.documentId)
      const rev = side.revision === undefined || side.revision === null || side.revision === ''
        ? undefined : Number(side.revision)
      if (rev !== undefined && (!Number.isSafeInteger(rev) || rev < 1)) {
        fail('版本号必须为正整数', 400, 'invalid_revision')
      }
      const opened = docx.open({ documentId, revision: rev })
      if (rev !== undefined && opened.revision !== rev) {
        fail(`所选版本不存在：${documentId}@V${rev}`, 404, 'revision_not_found')
      }
      const bytes = Buffer.from(opened.contentBase64, 'base64')
      return {
        bytes,
        documentId: opened.document.id,
        revision: opened.revision,
        title: opened.document.title || '未命名文书',
        caseId: opened.document.case_id || '',
        sha256: createHash('sha256').update(bytes).digest('hex'),
        bytesLength: bytes.length,
      }
    }
    if (side.bytes || side.contentBase64) {
      const raw = side.contentBase64 || Buffer.from(side.bytes).toString('base64')
      const bytes = decodeReference(raw)
      if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
        fail('非 DOCX 文件输入已拒绝', 400, 'invalid_docx_container')
      }
      return {
        bytes,
        documentId: side.fileId ? String(side.fileId) : '',
        revision: null,
        title: String(side.name || side.label || '参考稿'),
        caseId: '',
        sha256: createHash('sha256').update(bytes).digest('hex'),
        bytesLength: bytes.length,
      }
    }
    fail('比较侧须提供 documentId 或 DOCX bytes', 400, 'missing_compare_side')
  }

  const runCompare = async (input = {}, exec = {}) => {
    const mode = String(input.mode || 'redline').trim().toLowerCase()
    if (mode !== 'redline' && mode !== 'text') {
      fail(`mode 仅允许 'redline' 或 'text'（拒绝假三型枚举：${mode}）`, 400, 'invalid_compare_mode')
    }
    if (exec.signal?.aborted) fail('比较已取消（未写出任何文件）', 499, 'compare_cancelled')
    const preserveInputRevisions = input.preserveInputRevisions !== false
    let leftInput = input.left || (input.documentId ? { documentId: input.documentId, revision: input.baseRevision ?? input.leftRevision } : null)
    let rightInput = input.right || (input.rightDocumentId ? { documentId: input.rightDocumentId, revision: input.rightRevision } : (input.otherBytes ? { contentBase64: input.otherBytes, name: input.otherName } : null))
    const swap = Boolean(input.swap)
    if (swap) {
      const tmp = leftInput
      leftInput = rightInput
      rightInput = tmp
    }
    const leftSide = resolveCompareSide(leftInput)
    const rightSide = resolveCompareSide(rightInput)

    // CAS check: expired expectedRevision must reject with 409 without creating any new version!
    if (input.expectedRevision !== undefined && input.expectedRevision !== null && input.expectedRevision !== '') {
      const targetDocId = swap ? rightSide.documentId : leftSide.documentId
      if (targetDocId) {
        const latest = docx.open({ documentId: targetDocId })
        if (Number(input.expectedRevision) !== Number(latest.revision)) {
          fail(`版本冲突：当前 r${latest.revision}，传入基线 r${input.expectedRevision}`, 409, 'revision_conflict')
        }
      }
    }

    if (exec.signal?.aborted) fail('比较已取消（未写出任何文件）', 499, 'compare_cancelled')
    const compared = await compareBytes(
      leftSide.bytes,
      `${leftSide.title}@V${leftSide.revision ?? 'ref'}`,
      rightSide.bytes,
      `${rightSide.title}@V${rightSide.revision ?? 'ref'}`,
    )
    if (exec.signal?.aborted) fail('比较已取消（结果未入库）', 499, 'compare_cancelled')

    const changesWithIds = diffsWithStableIds(compared.changes)
    const untrackedWithIds = diffsWithStableIds(compared.untracked)
    const pendingRevisions = {
      leftCount: Number(compared.left?.count || 0),
      leftAuthors: compared.left?.authors || [],
      rightCount: Number(compared.right?.count || 0),
      rightAuthors: compared.right?.authors || [],
    }
    const hasPending = pendingRevisions.leftCount > 0 || pendingRevisions.rightCount > 0
    let savedResult = null
    if (mode === 'redline' && input.saveCopy !== false && !exec.signal?.aborted) {
      const filename = `比对红线_${leftSide.title}_vs_${rightSide.title}.docx`
      const saved = await docx.import({
        filename,
        contentBase64: Buffer.from(compared.blackline).toString('base64'),
        caseId: leftSide.caseId || rightSide.caseId || '',
        sourceOf: `双版本比较：${leftSide.documentId || leftSide.title}@V${leftSide.revision ?? 'ref'} → ${rightSide.documentId || rightSide.title}@V${rightSide.revision ?? 'ref'}`,
      })
      savedResult = { documentId: saved.document.id, revision: saved.revision, title: saved.document.title }
    }

    return {
      ok: true,
      mode,
      direction: swap ? 'swapped' : 'original_to_revised',
      previewCleared: swap,
      preserveInputRevisions,
      left: { documentId: leftSide.documentId, revision: leftSide.revision, title: leftSide.title, sha256: leftSide.sha256, revisions: compared.left },
      right: { documentId: rightSide.documentId, revision: rightSide.revision, title: rightSide.title, sha256: rightSide.sha256, revisions: compared.right },
      pendingRevisions,
      pendingRevisionsWarning: hasPending ? '检测到既有未决修订，原件字节未被隐式接受或修改' : null,
      attribution: compared.attribution,
      changes: changesWithIds,
      ...(input.requestedIndex !== undefined ? { locatedDiff: diffsWithStableIds(changesWithIds, input.requestedIndex) } : {}),
      untracked: untrackedWithIds,
      proposals: compared.proposals,
      blacklineBase64: mode === 'redline' ? Buffer.from(compared.blackline).toString('base64') : null,
      result: savedResult,
      engine: 'docxodus-14.3.0',
      scope: mode === 'text' ? 'text-only（不含格式与表格结构全量比较）' : '正文/页眉脚/脚注尾注的 Word 原生修订（w:ins/w:del/move）；原件字节未变',
      legalAssessment: 'not_performed',
    }
  }

  const multiDocTableInputs = async (input = {}, exec = {}) => {
    const rawIds = Array.isArray(input) ? input : (Array.isArray(input.documentIds) ? input.documentIds : [])
    const topics = Array.isArray(input?.topics) && input.topics.length
      ? input.topics
      : ['当事人', '价款/费用', '保密条款', '违约责任', '争议解决']
    const maxTakeaways = Math.min(5, Math.max(1, Number(input?.maxTakeaways ?? 5)))
    const docsInfo = []
    const failedDocs = []
    for (const item of rawIds) {
      if (exec.signal?.aborted) fail('多文对照已取消', 499, 'compare_cancelled')
      const docId = typeof item === 'string' ? item : String(item?.documentId || '')
      const rev = typeof item === 'object' && item?.revision !== undefined ? Number(item.revision) : undefined
      try {
        const opened = docx.open({ documentId: docId, revision: rev })
        const bytes = Buffer.from(opened.contentBase64, 'base64')
        const paragraphs = await readComparisonParagraphs(bytes)
        docsInfo.push({
          documentId: opened.document.id,
          revision: opened.revision,
          title: opened.document.title || docId,
          label: `${opened.document.title || docId}@V${opened.revision}`,
          paragraphs: paragraphs.map((p, i) => ({ index: i, text: String(p.text || ''), anchorId: p.anchorId || `p${i + 1}`, location: p.location || null })),
        })
      } catch (err) {
        failedDocs.push({ documentId: docId, revision: rev ?? null, error: err?.message || '文档读取失败' })
      }
    }
    const columns = ['Topic', ...docsInfo.map((d) => d.label), 'Difference', '风险/跟进']
    const rows = topics.map((topic) => {
      const t = String(topic || '').trim()
      const keywords = t.split(/[\/、，,\s]+/).filter(Boolean)
      const cells = docsInfo.map((d) => {
        const hit = d.paragraphs.find((p) => keywords.some((kw) => p.text.includes(kw)))
        if (!hit) {
          return { text: 'Not stated', documentId: d.documentId, revision: d.revision, location: null, present: false }
        }
        return { text: hit.text.slice(0, 300), documentId: d.documentId, revision: d.revision, location: hit.anchorId, present: true }
      })
      const presentCount = cells.filter((c) => c.present).length
      const uniqueTexts = new Set(cells.map((c) => c.text))
      let difference = '各文表述一致'
      let risk = '低风险：常规复核'
      if (presentCount === 0) {
        difference = '所有文档均未记载（Not stated）'
        risk = '中风险：建议确认是否需补齐该条款'
      } else if (presentCount < docsInfo.length) {
        difference = `部分文档缺失（${presentCount}/${docsInfo.length} 份记载）`
        risk = '高风险：缺失方存在条款空白，建议人工补核'
      } else if (uniqueTexts.size > 1) {
        difference = '各文档表述存在差异，需对照原文逐条核验'
        risk = '中风险：存在商业/法律口径差异，建议律师确认'
      }
      return { topic: t, cells, difference, risk }
    })
    const keyTakeaways = rows
      .filter((r) => !r.difference.includes('一致'))
      .slice(0, maxTakeaways)
      .map((r) => `${r.topic}：${r.difference}（${r.risk}）`)
    const comparable = docsInfo.length >= 2
    return {
      ok: true,
      columns,
      columnCount: columns.length,
      documentCount: docsInfo.length,
      documents: docsInfo.map(({ documentId, revision, title, label }) => ({ documentId, revision, title, label })),
      failedDocs,
      rows,
      keyTakeaways,
      comparable,
      incomparableReason: comparable ? null : '有效可比文档不足 2 份，已保留可读取侧供人工核对',
      closestUsefulComparison: comparable ? null : (docsInfo[0] ? `单文基线摘要：${docsInfo[0].label}（共 ${docsInfo[0].paragraphs.length} 段）` : '无可读取文档'),
      triggersSigning: false,
      triggersEmail: false,
      legalAssessment: 'not_performed',
    }
  }

  return { compare, compareReadOnly, resolveCompareSide, runCompare, diffsWithStableIds, multiDocTableInputs }
}
