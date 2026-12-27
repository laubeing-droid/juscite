/**
 * P01-W13 材料标注：用户注/结构注分储 + 标注区域图像服务。
 * @module @juscite/dsh-docs/annotations
 */
import { randomUUID } from 'node:crypto'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { str, nowIso, parseJson } from './shared/utils.js'
import {
  annotationError, CANDIDATE_ENTITY_GROUPS, ensureDocAnnotationsSchema,
  toAnnotation, readableDoc, resolveRevision, normalizeBbox, runRegionWorker,
} from './annotations/common.js'
import { createCandidateAnnotations, createOutlineIngest } from './annotations/candidates-outline.js'
export { CANDIDATE_ENTITY_GROUPS, createCandidateAnnotations, createOutlineIngest }
export { createAnnotationsService } from './annotations/carry.js'
export { annotationRelations } from './annotations/relations.js'
export { validateLinkUrl, createAnnotationSpans } from './annotations/spans.js'
export { ANNOTATION_LABEL_TYPES, ensureLabelVocabularySchema, createLabelVocabularyService } from './annotations/vocabulary.js'

function insertAnnotationOp(db, kind, document, revision, item) {
  const annotationId = str(item.annotationId ?? item.annotation_id) || `ann-${randomUUID()}`
  const page = Number(item.page)
  if (!Number.isSafeInteger(page) || page < 1) throw annotationError('annotation_page_invalid', `标注 ${annotationId} 的页码无效：page 需为 1 起整数`, 400)
  const bbox = item.bbox === undefined || item.bbox === null ? null : normalizeBbox(item.bbox)
  const parserVersion = str(item.parserVersion ?? item.parser_version)
  const clash = db.prepare("SELECT id FROM doc_annotations WHERE document_id = ? AND revision = ? AND annotation_id = ? AND kind = 'structure'").get(document.id, revision, annotationId)
  if (clash) throw annotationError('annotation_structure_conflict', kind === 'structure' ? `结构层已存在标注 ${annotationId}，结构层不可被普通手工标签覆盖` : `标注 ${annotationId} 属于结构层，普通手工标签不可覆盖`, 409)
  if (kind === 'structure') {
    db.prepare(`INSERT INTO doc_annotations (id, document_id, revision, annotation_id, kind, page, bbox_json, parser_version, payload_json, created_at)
      VALUES (?, ?, ?, ?, 'structure', ?, ?, ?, ?, ?)`).run(`da-${randomUUID()}`, document.id, revision, annotationId, page, JSON.stringify(bbox), parserVersion, JSON.stringify({ attachment: str(item.attachment ?? document.attachment_path), ...(item.payload ?? {}) }), nowIso())
    return annotationId
  }
  const dup = db.prepare("SELECT id FROM doc_annotations WHERE document_id = ? AND revision = ? AND annotation_id = ? AND kind = 'user' AND analysis_id IS NULL").get(document.id, revision, annotationId)
  if (dup) throw annotationError('annotation_duplicate', `同一版本已存在同 id 用户注 ${annotationId}`, 409)
  db.prepare(`INSERT INTO doc_annotations (id, document_id, revision, annotation_id, kind, page, bbox_json, parser_version, payload_json, created_at)
    VALUES (?, ?, ?, ?, 'user', ?, ?, '', ?, ?)`).run(`da-${randomUUID()}`, document.id, revision, annotationId, page, JSON.stringify(bbox), JSON.stringify(item.payload ?? {}), nowIso())
  return annotationId
}

function registerStructureOp(db, body, document, revision) {
  const parserVersion = str(body.parserVersion ?? body.parser_version)
  if (parserVersion === '') throw annotationError('annotation_parser_version_required', '结构层登记需要 parser_version（现解析器版本）', 400)
  const items = Array.isArray(body.items) ? body.items : []
  if (items.length === 0) throw annotationError('annotation_items_empty', '结构层登记需要非空 items（解析 pages/blocks 坐标集）', 400)
  const existing = db.prepare("SELECT COUNT(*) AS n FROM doc_annotations WHERE document_id = ? AND revision = ? AND parser_version = ? AND kind = 'structure'").get(document.id, revision, parserVersion).n
  if (existing > 0) return { ok: true, created: 0, parser_version: parserVersion, already_registered: true }
  let created = 0
  for (const item of items) {
    try { insertAnnotationOp(db, 'structure', document, revision, { ...item, parserVersion }); created += 1 }
    catch (error) { if (error?.name === 'annotation_structure_conflict') continue; throw error }
  }
  return { ok: true, created, parser_version: parserVersion, already_registered: false }
}

function listAnnotationsOp(db, docs, documentId, revision) {
  const document = readableDoc(docs, documentId)
  const revisionNumber = resolveRevision(db, document, revision)
  const users = db.prepare("SELECT * FROM doc_annotations WHERE document_id = ? AND revision = ? AND kind = 'user' AND analysis_id IS NULL ORDER BY created_at, id").all(document.id, revisionNumber)
  const structural = db.prepare("SELECT * FROM doc_annotations WHERE document_id = ? AND revision = ? AND kind = 'structure' ORDER BY parser_version, created_at, id").all(document.id, revisionNumber)
  const sharedRows = document.attachment_path === '' ? [] : db.prepare(`SELECT * FROM doc_annotations WHERE kind = 'structure' AND document_id <> ? AND json_extract(payload_json, '$.attachment') = ? ORDER BY parser_version, created_at, id`).all(document.id, document.attachment_path)
  const ownKeys = new Set(structural.map((row) => `${row.parser_version}\u0000${row.annotation_id}`))
  return { document, revision: revisionNumber, users, structural, shared: sharedRows.filter((row) => !ownKeys.has(`${row.parser_version}\u0000${row.annotation_id}`)) }
}

function lookupAnnotationRow(db, document, revisionNumber, annotationId) {
  if (!annotationId) return null
  let row = db.prepare('SELECT * FROM doc_annotations WHERE document_id = ? AND revision = ? AND annotation_id = ? AND analysis_id IS NULL').get(document.id, revisionNumber, annotationId)
  if (!row && document.attachment_path !== '') {
    row = db.prepare(`SELECT * FROM doc_annotations WHERE kind = 'structure' AND annotation_id = ? AND json_extract(payload_json, '$.attachment') = ?`).get(annotationId, document.attachment_path) ?? null
  }
  if (!row) throw annotationError('annotation_not_found', `该文书版本没有标注 ${annotationId}`, 404)
  return row
}

async function regionImageOp(db, docs, input = {}) {
  const document = readableDoc(docs, input.documentId ?? input.document_id)
  const revisionNumber = resolveRevision(db, document, input.revision)
  let sourceAttachment = document.attachment_path
  if (revisionNumber !== Number(document.revision)) {
    const version = db.prepare('SELECT attachment_path FROM doc_versions WHERE document_id = ? AND revision = ? ORDER BY created_at DESC LIMIT 1').get(document.id, revisionNumber)
    if (version && version.attachment_path !== '') sourceAttachment = version.attachment_path
  }
  const annotationId = str(input.annotationId ?? input.annotation_id)
  const row = lookupAnnotationRow(db, document, revisionNumber, annotationId)
  const bbox = input.bbox !== undefined && input.bbox !== null ? normalizeBbox(input.bbox) : (row ? parseJson(row.bbox_json, null) : null)
  const page = Number(input.page ?? row?.page)
  if (!bbox && row) return { ok: true, images: [], annotation: toAnnotation(row) }
  if (!Number.isSafeInteger(page) || page < 1) throw annotationError('region_out_of_range', '页码无效：page 需为 1 起整数', 400)
  const result = await runRegionWorker({ source: sourceAttachment, page, bbox: bbox ?? null, bbox_dpi: input.bboxDpi ?? input.bbox_dpi ?? undefined, dpi: input.dpi ?? undefined })
  if (!result.ok) {
    if (result.code === 'region_out_of_range') throw annotationError('region_out_of_range', result.message, 400)
    throw annotationError('render_failed', result.message, 502)
  }
  return {
    ok: true, format: result.format, image_base64: result.image_base64, width: result.width, height: result.height,
    source: {
      document_id: document.id, revision: revisionNumber, annotation_id: annotationId, page, bbox, attachment: sourceAttachment,
      parser_version: row?.parser_version ?? '', page_width: result.source.page_width, page_height: result.source.page_height, rotation: result.source.rotation, dpi: result.source.dpi,
    },
  }
}

function registerRegionTool(ctx, define, regionImage) {
  ctx.tools.register(define({
    name: 'annotation_region_image',
    description: '按 docID/revision/annotationID 取文书标注区域图（服务端按页渲染并按选区裁剪，页旋转/页尺寸/坐标换算已处理）。同授权入口：无权文书只返回具名失败不出字节。注无选区时返回空 images 列表。',
    parameters: {
      document_id: { type: 'string', required: true, description: '文书 id.' },
      revision: { type: 'integer', description: '来源版本号；缺省当前版本.' },
      annotation_id: { type: 'string', description: '标注 id；缺省时需给 page+bbox.' },
      page: { type: 'integer', description: '页码（1 起）；annotation_id 缺省时必填.' },
      bbox: { type: 'object', additionalProperties: true, description: '选区 {left,top,right,bottom}（pt，bbox_dpi 给定时为该 dpi 像素）；缺省用注登记的 bbox.' },
      bbox_dpi: { type: 'integer', description: 'bbox 坐标的参考渲染分辨率；缺省表示 bbox 单位为 pt.' },
      dpi: { type: 'integer', description: '渲染分辨率（默认 150）.' },
    },
    execute: (args) => regionImage({ documentId: args?.document_id, revision: args?.revision, annotationId: args?.annotation_id, page: args?.page, bbox: args?.bbox, bboxDpi: args?.bbox_dpi, dpi: args?.dpi }),
    presentCall: () => ({ card: 'generic', title: '标注区域图', kind: 'read' }),
  }))
}

export function mountAnnotations(ctx, { db, apiRoute, json, defineTool: define = defineTool, docs }) {
  ensureDocAnnotationsSchema(db)
  const regionImage = (input) => regionImageOp(db, docs, input)
  const respond = (work) => async (req) => {
    try { return json(await work(req)) }
    catch (err) { const name = err?.name || 'annotation_failed'; return json({ ok: false, code: name, reason: name, error: err.message }, Number(err?.docsStatus) || 400) }
  }
  apiRoute('/annotations/list', ['GET', 'HEAD'], respond(async (req) => {
    const url = new URL(req.url)
    const { document, revision, users, structural, shared } = listAnnotationsOp(db, docs, url.searchParams.get('documentId') ?? url.searchParams.get('id') ?? '', url.searchParams.get('revision') ?? undefined)
    const pageParam = url.searchParams.get('page'), page = pageParam === null ? null : Number(pageParam)
    const byPage = (r) => (page === null || !Number.isSafeInteger(page) ? true : Number(r.page) === page)
    const groups = new Map()
    const push = (row, sharedFlag) => { const k = row.parser_version || ''; if (!groups.has(k)) groups.set(k, { parser_version: k, shared: sharedFlag, items: [] }); groups.get(k).items.push(toAnnotation(row)) }
    for (const row of structural.filter(byPage)) push(row, false)
    for (const row of shared.filter(byPage)) push(row, true)
    return { ok: true, document_id: document.id, revision, items: users.filter(byPage).map(toAnnotation), structural: { groups: [...groups.values()] } }
  }))
  apiRoute('/annotations/create', ['POST'], respond(async (req) => {
    const body = (await req.json()) ?? {}, document = readableDoc(docs, body.documentId ?? body.document_id), revision = resolveRevision(db, document, body.revision)
    if (body.kind === 'structure') return registerStructureOp(db, body, document, revision)
    if (revision !== Number(document.revision)) throw annotationError('annotation_revision_readonly', '用户注登记在当前版本；历史版本只读', 409)
    const annId = insertAnnotationOp(db, 'user', document, revision, body)
    return { ok: true, annotation: toAnnotation(db.prepare("SELECT * FROM doc_annotations WHERE document_id = ? AND revision = ? AND annotation_id = ? AND kind = 'user' AND analysis_id IS NULL").get(document.id, revision, annId)) }
  }))
  const candidateWriter = createCandidateAnnotations({ db, docs })
  apiRoute('/annotations/candidates', ['POST'], respond(async (req) => candidateWriter.addCandidateAnnotations((await req.json()) ?? {})))
  apiRoute('/annotations/region-image', ['GET', 'HEAD'], respond(async (req) => {
    const q = new URL(req.url).searchParams, bboxParam = q.get('bbox')
    return regionImage({ documentId: q.get('documentId') ?? q.get('id') ?? '', revision: q.get('revision') ?? undefined, annotationId: q.get('annotationId') ?? undefined, page: q.get('page') === null ? undefined : Number(q.get('page')), bbox: bboxParam === null ? undefined : JSON.parse(bboxParam), dpi: q.get('dpi') === null ? undefined : Number(q.get('dpi')) })
  }))
  registerRegionTool(ctx, define, regionImage)
}
