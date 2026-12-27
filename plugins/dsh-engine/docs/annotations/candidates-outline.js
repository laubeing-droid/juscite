import { randomUUID } from 'node:crypto'
import { str, nowIso } from '../shared/utils.js'
import { annotationError, CANDIDATE_ENTITY_GROUPS, ensureDocAnnotationsSchema, readableDoc, resolveRevision } from './common.js'

function filterCandidates(candidates, text) {
  const skipped = [], accepted = [], seen = new Set()
  candidates.forEach((candidate, index) => {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) { skipped.push({ index, reason: 'invalid_candidate' }); return }
    const group = str(candidate.type ?? candidate.entity_group ?? candidate.entityType ?? candidate.entity)
    if (!CANDIDATE_ENTITY_GROUPS.includes(group)) {
      throw annotationError('annotation_entity_group_unknown', '第 ' + (index + 1) + ' 条候选的 entity 组未知：' + (group || '(空)'), 400)
    }
    const start = candidate.start ?? candidate.offset?.[0], end = candidate.end ?? candidate.offset?.[1]
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > text.length) {
      skipped.push({ index, reason: 'span_out_of_range', type: group, start, end }); return
    }
    const quote = candidate.quote ?? candidate.text
    if (quote !== undefined && String(quote) !== text.slice(start, end)) { skipped.push({ index, reason: 'quote_mismatch', type: group }); return }
    if (candidate.pendingOnly === false || candidate.autoConfirm === true) { skipped.push({ index, reason: 'auto_confirm_forbidden', type: group }); return }
    const key = group + '|' + start + '|' + end
    if (seen.has(key)) { skipped.push({ index, reason: 'duplicate_candidate', type: group }); return }
    seen.add(key)
    accepted.push({ index, type: group, start, end, annotationId: str(candidate.annotationId ?? candidate.annotation_id) || ('cand-' + group + '-' + start + '-' + end) })
  })
  return { accepted, skipped }
}

/** P10-W02（K0518 / G041）：模型/派生敏感候选标注登记（用户确认后落盘）。 */
export function createCandidateAnnotations({ db, docs }) {
  const addCandidateAnnotations = (input = {}) => {
    const document = readableDoc(docs, input?.docId ?? input?.document_id)
    const revision = input?.revision === undefined || input?.revision === null || input?.revision === '' ? Number(document.revision) : Number(input.revision)
    if (!Number.isSafeInteger(revision) || revision < 1) throw annotationError('annotation_revision_not_found', '文书版本号无效', 404)
    if (revision !== Number(document.revision)) throw annotationError('annotation_revision_readonly', '候选标注只登记在文书当前版本；历史版本只读', 409)
    if (!Array.isArray(input?.candidates)) throw annotationError('annotation_candidates_invalid', 'candidates 须为数组', 400)
    if (input.candidates.length > 5000) throw annotationError('annotation_candidates_invalid', 'candidates 超过单次上限', 400)
    const text = String(document.content ?? ''), dryRun = input?.dryRun === true
    const { accepted, skipped } = filterCandidates(input.candidates, text)
    let written = 0
    if (!dryRun) {
      const insert = db.prepare(`INSERT INTO doc_annotations (id, document_id, revision, annotation_id, kind, page, bbox_json, parser_version, payload_json, created_at) VALUES (?, ?, ?, ?, 'user', ?, 'null', '', ?, ?)`)
      const existing = db.prepare("SELECT 1 FROM doc_annotations WHERE document_id = ? AND revision = ? AND annotation_id = ? AND kind = 'user' AND analysis_id IS NULL")
      for (const item of accepted) {
        if (existing.get(document.id, revision, item.annotationId)) { skipped.push({ index: item.index, reason: 'duplicate_annotation', type: item.type }); continue }
        const payload = { type: item.type, label: item.type, start: item.start, end: item.end, text: text.slice(item.start, item.end), status: 'pending-human-review', autoConfirmed: false, candidate: true }
        try { insert.run('da-' + randomUUID(), document.id, revision, item.annotationId, 1, JSON.stringify(payload), nowIso()); written += 1 }
        catch (error) { if (String(error?.message || '').includes('UNIQUE')) { skipped.push({ index: item.index, reason: 'duplicate_annotation', type: item.type }); continue } throw error }
      }
    }
    return { ok: true, docId: document.id, document_id: document.id, revision, dryRun, written, wouldWrite: accepted.length, skipped }
  }
  return { addCandidateAnnotations }
}

function buildOutlineEntries(rawOutline) {
  const entries = []
  for (const row of rawOutline) {
    const id = String(row?.id ?? row?.temp_id ?? '').trim(), title = String(row?.title ?? row?.rawText ?? '').trim()
    if (!id || !title) continue
    const rawPage = row.page === undefined || row.page === null ? null : Number(row.page)
    const page = Number.isSafeInteger(rawPage) && rawPage >= 1 ? rawPage : 0
    const matched = row.status === 'matched' && row.bounds && typeof row.bounds === 'object'
      && [row.bounds.left, row.bounds.top, row.bounds.right, row.bounds.bottom].every((n) => Number.isFinite(Number(n)))
    const bbox = matched ? { left: Number(row.bounds.left), top: Number(row.bounds.top), right: Number(row.bounds.right), bottom: Number(row.bounds.bottom) } : null
    entries.push({
      id, page, bbox,
      payload: {
        rawText: title, title, parentId: row.parentId ?? null, outlineParentId: row.outlineParentId ?? null,
        level: Number.isInteger(Number(row.level)) ? Number(row.level) : 0,
        confidence: matched ? Number(row.confidence ?? 0) : 0,
        tokens: Array.isArray(row.tokens) ? row.tokens : [],
        status: matched ? 'matched' : 'unresolved',
        reason: matched ? '' : String(row.reason || 'title_not_matched'), source: 'pdf_outline',
      },
    })
  }
  return entries
}

/** P10-W08（A1255/A0367）：PDF 大纲摄取结果登记。 */
export function createOutlineIngest({ db, docs }) {
  return {
    recordOutlineIngest(input = {}) {
      ensureDocAnnotationsSchema(db)
      const documentId = String(input.docId ?? input.document_id ?? input.documentId ?? '').trim()
      if (!documentId) throw annotationError('outline_ingest_document_required', '缺少文书 id', 400)
      const document = readableDoc(docs, documentId, 'outline_ingest_forbidden')
      const revision = resolveRevision(db, document, input.revision, 'outline_ingest_revision_invalid', 400, '版本号无效')
      const attachment = String(document.attachment_path || '').toLowerCase()
      if (attachment && !attachment.endsWith('.pdf')) throw annotationError('outline_ingest_not_pdf', '大纲摄取只适用于 PDF 文书', 415)
      const entries = buildOutlineEntries(Array.isArray(input.outline) ? input.outline : [])
      const now = nowIso()
      const upsert = db.prepare(`INSERT INTO doc_annotations (id, document_id, revision, annotation_id, kind, page, bbox_json, parser_version, payload_json, created_at)
        VALUES (?, ?, ?, ?, 'structure', ?, ?, 'pdf-outline-v1', ?, ?)
        ON CONFLICT(document_id, revision, parser_version, annotation_id) WHERE kind = 'structure'
        DO UPDATE SET page = excluded.page, bbox_json = excluded.bbox_json, payload_json = excluded.payload_json, created_at = excluded.created_at`)
      let unresolved = 0
      for (const entry of entries) {
        if (entry.payload.status === 'unresolved') unresolved += 1
        upsert.run(`da-${randomUUID()}`, document.id, revision, entry.id, entry.page, JSON.stringify(entry.bbox), JSON.stringify(entry.payload), now)
      }
      return {
        ok: true, documentId: document.id, revision, parserVersion: 'pdf-outline-v1',
        ingested: entries.length, unresolved, matched: entries.length - unresolved,
        items: entries.map((e) => ({
          annotationId: e.id, page: e.page, bbox: e.bbox, status: e.payload.status, title: e.payload.title,
          parentId: e.payload.parentId, level: e.payload.level, confidence: e.payload.confidence, tokens: e.payload.tokens,
        })),
      }
    },
  }
}
