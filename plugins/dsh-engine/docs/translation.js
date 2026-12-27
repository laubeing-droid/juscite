/** P02-W54 C046：按段对照人工确认翻译草稿（辅助面，不覆盖原件）。 */
import { DATE_PATTERN_GLOBAL_RE } from './shared/constants.js'
import { fail, nowIso, str } from './shared/utils.js'
import { newId } from './shared/server-utils.js'

const VALUE_PATTERN = /\d[\d,]*(?:\.\d+)?/g

export function validateTranslationPairs(sourceSegments, translatedPairs) {
  const warnings = [], byIndex = new Map()
  for (const pair of Array.isArray(translatedPairs) ? translatedPairs : []) {
    const index = Number(pair?.paragraphIndex ?? pair?.paragraph_index)
    if (!Number.isSafeInteger(index)) { warnings.push({ type: 'segment_index_invalid', message: '返回段缺有效段号，已丢弃该段' }); continue }
    if (byIndex.has(index)) warnings.push({ type: 'duplicate_segment', paragraphIndex: index, message: `段 ${index} 返回重复，以最后一条为准` })
    byIndex.set(index, pair)
  }
  for (const source of sourceSegments) {
    const pair = byIndex.get(source.paragraphIndex)
    if (!pair) { warnings.push({ type: 'missing_segment', paragraphIndex: source.paragraphIndex, message: `段 ${source.paragraphIndex} 模型未返回译文，保留原文` }); continue }
    const translation = str(pair?.translation ?? pair?.text)
    if (translation === '') { warnings.push({ type: 'empty_translation', paragraphIndex: source.paragraphIndex, message: `段 ${source.paragraphIndex} 译文为空，保留原文` }); continue }
    const translatedValues = new Set(translation.match(VALUE_PATTERN) || [])
    for (const value of new Set(source.text.match(VALUE_PATTERN) || [])) {
      if (!translatedValues.has(value)) warnings.push({ type: 'value_missing', paragraphIndex: source.paragraphIndex, value, message: `段 ${source.paragraphIndex} 原值「${value}」（金额/日期等）在译文中未保留，请人工核对` })
    }
    const translatedDates = new Set(translation.match(DATE_PATTERN_GLOBAL_RE) || [])
    for (const date of source.text.match(DATE_PATTERN_GLOBAL_RE) || []) {
      if (!translatedDates.has(date)) warnings.push({ type: 'date_changed', paragraphIndex: source.paragraphIndex, value: date, message: `段 ${source.paragraphIndex} 日期「${date}」在译文中形式变化，请核对` })
    }
  }
  return warnings
}

const draftRow = (db, id) => db.prepare('SELECT * FROM translation_drafts WHERE id=?').get(str(id))
const segmentRows = (db, draftId) => db.prepare('SELECT * FROM translation_segments WHERE draft_id=? ORDER BY paragraph_index ASC').all(str(draftId))
const toSegment = (row) => ({
  id: row.id, draft_id: row.draft_id, paragraphIndex: row.paragraph_index, source: row.source_text,
  translation: row.translation, terms: JSON.parse(row.terms || '[]'), warnings: JSON.parse(row.warnings || '[]'),
  confirmed: Number(row.confirmed) === 1, created_at: row.created_at,
})

function toDraft(db, row, withSegments = false) {
  if (row === undefined) return undefined
  const segments = segmentRows(db, row.id).map(toSegment)
  return {
    id: row.id, document_id: row.document_id, revision: Number(row.revision),
    target_language: row.target_language, jurisdiction: row.jurisdiction, status: row.status,
    segment_count: segments.length, confirmed_count: segments.filter((i) => i.confirmed).length,
    auxiliary: true, ...(withSegments ? { segments } : {}),
  }
}

async function translateSegments(db, docx, translate, input) {
  if (typeof translate !== 'function') fail('模型会话未配置（translation_session_unavailable）：翻译需要用户已配置并授权发送选段的模型会话', 503)
  let source = docx.read({ document_id: str(input?.documentId) })
  const revision = input?.revision === undefined || input?.revision === null || input?.revision === '' ? Number(source.revision) : Number(input.revision)
  if (!Number.isSafeInteger(revision) || revision < 1) fail('翻译来源版本无效')
  if (revision !== Number(source.revision)) source = docx.read({ document_id: str(input?.documentId), revision })
  const document = source.document, targetLanguage = str(input?.targetLanguage), jurisdiction = str(input?.jurisdiction)
  if (targetLanguage === '') fail('缺少目标语言（targetLanguage）')
  const requested = Array.isArray(input?.segments) ? input.segments.map(Number) : null
  const all = source.paragraphs.map((p, i) => ({ paragraphIndex: i, text: String(p?.text ?? '') })).filter((s) => s.text !== '')
  if (requested) {
    for (const idx of requested) {
      if (!Number.isSafeInteger(idx) || idx < 0 || !all.some((s) => s.paragraphIndex === idx)) {
        fail(`所选段 ${idx} 不在文书 r${revision} 的段落范围内（段落已按原文版本重排，请重新读取）`)
      }
    }
  }
  const selected = requested ? all.filter((s) => requested.includes(s.paragraphIndex)) : all
  if (!selected.length) fail('这份文书没有可翻译的正文段落')
  const ts = nowIso(), draftId = newId('transdraft')
  db.prepare('INSERT INTO translation_drafts (id,document_id,revision,target_language,jurisdiction,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)').run(draftId, document.id, revision, targetLanguage, jurisdiction, 'draft', ts, ts)
  const insSeg = db.prepare('INSERT INTO translation_segments (id,draft_id,paragraph_index,source_text,translation,terms,warnings,confirmed,created_at) VALUES (?,?,?,?,?,?,?,0,?)')
  for (const s of selected) insSeg.run(newId('transseg'), draftId, s.paragraphIndex, s.text, '', '[]', '[]', ts)
  let pairs
  try {
    const out = await translate({ documentId: document.id, revision, targetLanguage, jurisdiction, segments: selected.map((s) => ({ paragraphIndex: s.paragraphIndex, text: s.text })) })
    pairs = (Array.isArray(out?.pairs) ? out.pairs : Array.isArray(out) ? out : []).map((p) => ({
      paragraphIndex: Number(p?.paragraphIndex ?? p?.paragraph_index), translation: str(p?.translation ?? p?.text), terms: Array.isArray(p?.terms) ? p.terms : [],
    }))
  } catch (error) {
    return { ok: true, status: 'failed', preserved: true, draft: toDraft(db, draftRow(db, draftId), true), warnings: [], notice: `模型会话未完成（${error instanceof Error ? error.message : String(error)}）；草稿已保留原文，可重试` }
  }
  const warnings = validateTranslationPairs(selected, pairs), known = new Set(selected.map((s) => s.paragraphIndex)), seen = new Set()
  const updSeg = db.prepare('UPDATE translation_segments SET translation=?, terms=?, warnings=? WHERE draft_id=? AND paragraph_index=?')
  let appliedCount = 0
  for (const p of pairs) {
    if (!known.has(p.paragraphIndex) || seen.has(p.paragraphIndex) || p.translation === '') continue
    seen.add(p.paragraphIndex); appliedCount++
    updSeg.run(p.translation, JSON.stringify(p.terms || []), JSON.stringify(warnings.filter((w) => w.paragraphIndex === p.paragraphIndex)), draftId, p.paragraphIndex)
  }
  if (appliedCount) db.prepare('UPDATE translation_drafts SET updated_at=? WHERE id=?').run(nowIso(), draftId)
  const missing = warnings.filter((w) => w.type === 'missing_segment').length
  return {
    ok: true, status: missing ? 'partial' : 'complete', preserved: true, draft: toDraft(db, draftRow(db, draftId), true), warnings,
    notice: missing ? `有 ${missing} 段未返回译文，草稿保留原文；段号不符或缺失请核对后重试` : '翻译草稿已存为辅助稿，原 DOCX 未改动；逐段人工确认后可导出',
  }
}

function confirmTranslation(db, input) {
  const draft = draftRow(db, input?.draftId ?? input?.draft_id)
  if (draft === undefined) fail('翻译草稿不存在', 404)
  const index = Number(input?.paragraphIndex)
  if (!Number.isSafeInteger(index)) fail('缺少要确认的段号')
  const row = db.prepare('SELECT * FROM translation_segments WHERE draft_id=? AND paragraph_index=?').get(draft.id, index)
  if (row === undefined) fail(`草稿中没有段 ${index}`, 404)
  const confirmed = input?.confirmed === undefined ? true : input.confirmed === true
  if (confirmed && str(row.translation) === '') fail(`段 ${index} 还没有译文，先完成翻译再确认`)
  db.prepare('UPDATE translation_segments SET confirmed=? WHERE id=?').run(confirmed ? 1 : 0, row.id)
  db.prepare('UPDATE translation_drafts SET updated_at=? WHERE id=?').run(nowIso(), draft.id)
  return { ok: true, draft: toDraft(db, draftRow(db, draft.id), true) }
}

function exportTranslation(db, input) {
  const draft = draftRow(db, input?.draftId ?? input?.draft_id)
  if (draft === undefined) fail('翻译草稿不存在', 404)
  const segments = segmentRows(db, draft.id).map(toSegment), confirmed = segments.filter((s) => s.confirmed)
  if (!confirmed.length) fail('还没有已确认段；逐段人工确认后才可导出')
  const lines = [`# 辅助翻译草稿（${draft.target_language}${draft.jurisdiction ? ` · ${draft.jurisdiction}` : ''}）`, '', `来源文书 ${draft.document_id} r${draft.revision}；本导出只含已人工确认的 ${confirmed.length}/${segments.length} 段；原 DOCX 未改动，未确认段仍为辅助稿。`, '']
  for (const s of confirmed) {
    lines.push(`## 段 ${s.paragraphIndex}`, '', `原文：${s.source}`, '', `译文：${s.translation}`)
    if (s.terms.length) lines.push('', `术语：${s.terms.join('；')}`)
    lines.push('')
  }
  return { ok: true, draft: toDraft(db, draft), confirmed_count: confirmed.length, total: segments.length, content: lines.join('\n'), auxiliary: true }
}

export function createTranslationService({ db, docx, translate }) {
  db.exec(`CREATE TABLE IF NOT EXISTS translation_drafts (id TEXT PRIMARY KEY, document_id TEXT NOT NULL, revision INTEGER NOT NULL, target_language TEXT NOT NULL DEFAULT '', jurisdiction TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'draft', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS translation_segments (id TEXT PRIMARY KEY, draft_id TEXT NOT NULL, paragraph_index INTEGER NOT NULL, source_text TEXT NOT NULL DEFAULT '', translation TEXT NOT NULL DEFAULT '', terms TEXT NOT NULL DEFAULT '[]', warnings TEXT NOT NULL DEFAULT '[]', confirmed INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, UNIQUE(draft_id, paragraph_index));
    CREATE INDEX IF NOT EXISTS idx_translation_drafts_document ON translation_drafts(document_id, revision)`)
  return {
    translateSegments: (input) => translateSegments(db, docx, translate, input),
    confirmTranslation: (input) => confirmTranslation(db, input),
    exportTranslation: (input) => exportTranslation(db, input),
    listDrafts(input) {
      const docId = str(input?.documentId)
      const rows = docId === ''
        ? db.prepare('SELECT * FROM translation_drafts ORDER BY updated_at DESC LIMIT 100').all()
        : db.prepare('SELECT * FROM translation_drafts WHERE document_id=? ORDER BY updated_at DESC LIMIT 100').all(docId)
      return { ok: true, items: rows.map((r) => toDraft(db, r)) }
    },
    getDraft(input) {
      const draft = draftRow(db, input?.draftId ?? input?.draft_id)
      if (draft === undefined) fail('翻译草稿不存在', 404)
      return { ok: true, draft: toDraft(db, draft, true) }
    },
  }
}

export function mountTranslation(ctx, { db, docx, apiRoute, json, translate }) {
  const service = createTranslationService({ db, docx, translate })
  const q = (req) => Object.fromEntries(new URL(req.url).searchParams)
  apiRoute('/translations/translate', ['POST'], async (req) => json(await service.translateSegments(await req.json())))
  apiRoute('/translations/confirm', ['POST'], async (req) => json(service.confirmTranslation(await req.json())))
  apiRoute('/translations/export', ['POST'], async (req) => json(service.exportTranslation(await req.json())))
  apiRoute('/translations', ['GET', 'HEAD'], async (req) => json(service.listDrafts(q(req))))
  apiRoute('/translations/get', ['GET', 'HEAD'], async (req) => json(service.getDraft(q(req))))
  return service
}
