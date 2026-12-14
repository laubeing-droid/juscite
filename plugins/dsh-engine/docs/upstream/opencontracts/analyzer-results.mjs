export function installLabels(labels, analyzerId) {
  if (!Array.isArray(labels) || !labels.length) throw Error('labels_required')
  const byText = new Map(), byKey = new Set()
  return labels.map(label => {
    const id = String(label?.id ?? '').trim(), text = String(label?.text ?? '').trim()
    if (!id || !text || byKey.has(id)) throw Error('invalid_analyzer_label')
    byKey.add(id)
    if (!byText.has(text)) byText.set(text, analyzerId + ':' + id)
    return { id, text, localId: byText.get(text), description: String(label.description ?? ''),
      color: String(label.color ?? ''), label_type: label.label_type === 'document' ? 'document' : 'text' }
  })
}

export function convertAnalyzerResults(result, manifest, current) {
  const labels = new Map(manifest.labels.map(label => [label.id, label]))
  const docs = new Map(manifest.documents.map(doc => [doc.id, doc]))
  const rows = result?.annotated_docs ? Object.entries(result.annotated_docs).flatMap(([documentId, doc]) => {
    const header = { documentId, revision: doc.revision }
    return [...(doc.doc_labels ?? []).map(id => ({...header, labelId:id, page:1})),
      ...(doc.labelled_text ?? []).map(span => ({...header, labelId:span.annotationLabel, page:span.page,
        text:span.rawText, bbox:span.annotation_json?.bbox}))]
  }) : result?.annotations
  if (!Array.isArray(rows) || !rows.length) throw Error('annotations_required')
  return rows.map((row, index) => {
    const doc = docs.get(row?.documentId)
    const label = labels.get(String(row?.labelId))
    const invalid = error => ({index, error})
    if (!doc || !current.has(doc.id)) return invalid('outside_manifest')
    if (row.revision !== doc.revision || current.get(doc.id) !== doc.revision) return invalid('stale_revision')
    if (!label) return invalid('unknown_label')
    if (!Number.isSafeInteger(row.page) || row.page < 1 || row.page > doc.pages) return invalid('invalid_page')
    const bbox = row.bbox ?? null
    if (bbox !== null && (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(Number.isFinite)
      || bbox.some(v => v < 0) || bbox[2] <= bbox[0] || bbox[3] <= bbox[1])) return invalid('invalid_bbox')
    const text = row.text ?? ''
    if (typeof text !== 'string' || (label.label_type === 'text' && !text.trim())) return invalid('invalid_text')
    return { index, documentId:doc.id, revision:row.revision, page:row.page, bbox, label, text }
  })
}
