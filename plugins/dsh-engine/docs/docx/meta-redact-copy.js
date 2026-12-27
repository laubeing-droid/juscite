// Clean copy orchestration and metadata scrubbing for DOCX redaction (P10-W08).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, unzipSync } from 'fflate'
import {
  collectPartResiduals, countRevisionMarkers, leafText, normalizeRedactValues, readXmlPart,
  REDACT_MARKER, REDACT_STORY_PART, REDACT_W_NS, redactFail, redactValues, redactZip,
  scrubDocxPackage, serializeXml,
} from './meta-redact.js'

const REDACT_COMMENT_REF_TAGS = ['commentRangeStart', 'commentRangeEnd', 'commentReference']

function scrubCommentRefsAndRels(parts) {
  for (const name of Object.keys(parts)) {
    if (!REDACT_STORY_PART.test(name) || /comments/i.test(name)) continue
    const doc = readXmlPart(parts[name])
    if (!doc) continue
    let changed = false
    for (const tag of REDACT_COMMENT_REF_TAGS) for (const n of Array.from(doc.getElementsByTagNameNS(REDACT_W_NS, tag))) if (n.parentNode) { n.parentNode.removeChild(n); changed = true }
    if (changed) parts[name] = strToU8(serializeXml(doc))
  }
  const prune = (partName, tag, matchFn) => {
    const doc = parts[partName] ? readXmlPart(parts[partName]) : null
    if (!doc) return
    let changed = false
    for (const n of Array.from(doc.getElementsByTagName(tag))) if (matchFn(n)) { n.parentNode?.removeChild(n); changed = true }
    if (changed) parts[partName] = strToU8(serializeXml(doc))
  }
  prune('word/_rels/document.xml.rels', 'Relationship', n => /\/comments/i.test(n.getAttribute('Type') || '') || /comments/i.test(n.getAttribute('Target') || ''))
  prune('[Content_Types].xml', 'Override', n => /\/word\/(comments[^/]*|people)\.xml$/i.test(n.getAttribute('PartName') || ''))
}

function scrubMetadataParts(parts, needles) {
  const removedParts = [], cleared = []
  const cDoc = parts['word/comments.xml'] ? readXmlPart(parts['word/comments.xml']) : null
  const commentsRemoved = cDoc ? cDoc.getElementsByTagNameNS(REDACT_W_NS, 'comment').length : 0
  for (const name of Object.keys(parts)) if (/^word\/(comments[^/]*|people)\.xml$/i.test(name)) { removedParts.push(name); delete parts[name] }
  if (removedParts.length) scrubCommentRefsAndRels(parts)
  for (const [partName, tags] of [['docProps/core.xml', ['creator', 'lastModifiedBy']], ['docProps/app.xml', ['Company', 'Manager']]]) {
    const doc = parts[partName] ? readXmlPart(parts[partName]) : null
    if (!doc) continue
    let changed = false
    for (const el of Array.from(doc.getElementsByTagName('*'))) {
      if (!tags.includes(el.localName)) continue
      const pieces = Array.from(el.childNodes || []).filter(c => c.nodeType === 3 || c.nodeType === 4)
      if (!pieces.some(p => String(p.data ?? '').trim())) continue
      for (const p of pieces) p.parentNode?.removeChild(p)
      cleared.push(el.localName); changed = true
    }
    if (changed) parts[partName] = strToU8(serializeXml(doc))
  }
  let customRemoved = 0
  const customDoc = parts['docProps/custom.xml'] ? readXmlPart(parts['docProps/custom.xml']) : null
  if (customDoc) {
    let changed = false
    for (const prop of Array.from(customDoc.getElementsByTagName('property'))) {
      const payload = String(prop.getAttribute('name') || '') + ' ' + leafText(prop).join('')
      if (needles.some(n => payload.includes(n))) { prop.parentNode?.removeChild(prop); customRemoved += 1; changed = true }
    }
    if (changed) parts['docProps/custom.xml'] = strToU8(serializeXml(customDoc))
  }
  return { commentsRemoved, removedParts, cleared: [...new Set(cleared)], customRemoved }
}

function buildCleanCopySummary({ source, docId, mode, metadataScrub, combined, redactedTotal, notFound, residual, revisions, metadata }) {
  const opaqueParts = residual.opaqueParts
  const totals = { parts: combined, redacted: redactedTotal, notFound, residualParts: residual.parts, residualHits: residual.hits.length }
  const categories = {
    comments: metadata.commentsRemoved > 0 ? { status: metadataScrub ? 'removed' : 'kept', count: metadata.commentsRemoved } : { status: 'not_present', count: 0 },
    properties: metadata.cleared.length > 0 || metadata.customRemoved > 0 ? { status: metadataScrub ? 'removed' : 'kept', cleared: metadata.cleared, customRemoved: metadata.customRemoved } : { status: 'not_present', count: 0 },
    personalInfo: metadata.cleared.length > 0 ? { status: metadataScrub ? 'removed' : 'kept', cleared: metadata.cleared } : { status: 'not_present', count: 0 },
    customXml: metadata.customRemoved > 0 ? { status: metadataScrub ? 'scrubbed' : 'kept', customRemoved: metadata.customRemoved } : { status: 'not_present', count: 0 },
    revisions: revisions.count > 0 ? { status: 'unsupported', count: revisions.count, ins: revisions.ins, del: revisions.del, moveFrom: revisions.moveFrom, moveTo: revisions.moveTo, parts: revisions.parts } : { status: 'not_present', count: 0 },
  }
  const reasons = [...new Set([...residual.hits.map(h => h.reason), ...(revisions.count > 0 ? ['revision_unresolved'] : [])])]
  const audit = { sourceDocumentId: source.documentId ?? docId, sourceRevision: source.revision ?? null, mode, metadataScrub, parts: combined, totals: { redacted: redactedTotal, residualHits: residual.hits.length }, reasons, opaqueParts }
  return {
    totals, categories, opaqueParts, audit, reasons,
    coverage: residual.complete && revisions.count === 0 && opaqueParts.length === 0 ? 'complete' : 'partial',
    blockers: { revisions: revisions.count > 0 ? { count: revisions.count, parts: revisions.parts } : null, residual: residual.hits },
  }
}

export async function cleanCopy(input = {}, deps = {}) {
  const mode = input.mode === 'blackbar' ? 'blackbar' : 'true-delete', needles = normalizeRedactValues(input.values)
  if (!needles.length) throw redactFail('redact_values_required', '请提供至少一个待删除敏感值')
  const docId = typeof input.docId === 'string' ? input.docId.trim() : String(input.docId ?? '')
  if (!docId) throw redactFail('redact_document_required', '缺少源文书 id')
  if (typeof deps.readRevision !== 'function') throw redactFail('redact_storage_unavailable', '脱敏存储读取面未接线', 503)
  const preview = input.preview === true, metadataScrub = input.metadataScrub !== false
  const source = await deps.readRevision({ docId, revision: input.revision, expectedRevision: input.expectedRevision ?? input.revision })
  const sourceBytes = Buffer.from(source.bytes), revisions = countRevisionMarkers(unzipSync(sourceBytes))
  const tempRoot = mkdtempSync(join(tmpdir(), 'juscite-redact-'))
  try {
    const combined = {}
    const redacted = redactValues(sourceBytes, needles, { mode, scope: input.selection ? 'selection' : 'document', selection: input.selection })
    let current = redacted.bytes
    for (const [part, count] of Object.entries(redacted.parts)) combined[part] = (combined[part] ?? 0) + count
    let metadata = { commentsRemoved: 0, removedParts: [], cleared: [], customRemoved: 0 }
    if (metadataScrub) { const parts = unzipSync(current); metadata = scrubMetadataParts(parts, needles); current = redactZip(parts) }
    for (const needle of needles) {
      const scrubbed = scrubDocxPackage(current, needle, REDACT_MARKER)
      current = scrubbed.bytes
      for (const [part, count] of Object.entries(scrubbed.hits)) combined[part] = (combined[part] ?? 0) + count
    }
    writeFileSync(join(tempRoot, 'derived.docx'), current)
    const residual = collectPartResiduals(current, needles)
    const summary = buildCleanCopySummary({ source, docId, mode, metadataScrub, combined, redactedTotal: redacted.redacted, notFound: redacted.notFound, residual, revisions, metadata })
    if (preview) return { ok: true, preview: true, documentId: source.documentId ?? docId, revision: source.revision ?? null, mode, metadataScrub, parts: combined, ...summary, notFound: redacted.notFound, redacted: redacted.redacted, restorable: false }
    if (revisions.count > 0 || residual.hits.length > 0) {
      throw Object.assign(redactFail('redact_residual_blocked', `复扫发现残留或未处置修订：已阻断交付并清理暂存（未新增版本或下载）；原因码：${summary.reasons.join(',')}`, 409), { residual: { parts: residual.parts, hits: residual.hits, opaqueParts: summary.opaqueParts }, revisions, audit: summary.audit })
    }
    if (typeof deps.registerCopy !== 'function') throw redactFail('redact_storage_unavailable', '脱敏存储登记面未接线', 503)
    const reg = await deps.registerCopy({ bytes: current, source, input: { ...input, values: undefined, mode, metadataScrub }, audit: summary.audit })
    return { ok: true, preview: false, documentId: reg.documentId, revision: reg.revision, sourceDocumentId: source.documentId ?? docId, sourceRevision: source.revision ?? null, filename: reg.title ?? '', mode, metadataScrub, parts: combined, ...summary, notFound: redacted.notFound, status: summary.opaqueParts.length === 0 && revisions.count === 0 ? 'clean' : 'partial', restorable: false, downloadUrl: `/api/juscite-docs/docx/open?documentId=${encodeURIComponent(reg.documentId)}&revision=${encodeURIComponent(reg.revision)}` }
  } finally { try { rmSync(tempRoot, { recursive: true, force: true }) } catch {} }
}
