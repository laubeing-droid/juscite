/**
 * P02-W54 C046：按段对照人工确认翻译草稿（辅助面，不覆盖原件）。
 *
 * 取workspace-syncAI legacyTaskTypes 的「按段任务对照」工作流语义（只取工作流，不取其
 * 私有翻译后端）；原文一律按 documentId/revision 从现 docx 服务读回准确版本
 * （不走 docx_edit 写翻译），译文存独立辅助草稿表，原 DOCX 不变。
 *
 * 模型会话 = 挂载方注入的 translate 适配器（一次一批短段；生产由已配置并
 * 授权的模型会话提供）。未注入时 translateSegments 具名失败（503
 * translation_session_unavailable），不建离线翻译服务、不假称已译。
 */
const fail = (message, status = 400) => { const error = new Error(message); error.docsStatus = status; throw error }

const str = (value, fallback = '') => (typeof value === 'string' ? value.trim() : fallback)
const nowIso = () => new Date().toISOString()

/** 段内出现的金额/日期等原值 token：千分位数字、带小数金额、ISO/中文日期。 */
const VALUE_PATTERN = /\d[\d,]*(?:\.\d+)?/g
const DATE_PATTERN = /\d{4}[年/-]\d{1,2}[月/-]\d{1,2}日?/g

/** 拟新增 validateTranslationPairs：段号一一对照 + 缺失/重复/原值差异标记（确定性，不用模型）。 */
export function validateTranslationPairs(sourceSegments, translatedPairs) {
  const warnings = []
  const byIndex = new Map()
  for (const pair of Array.isArray(translatedPairs) ? translatedPairs : []) {
    const index = Number(pair?.paragraphIndex ?? pair?.paragraph_index)
    if (!Number.isSafeInteger(index)) { warnings.push({ type: 'segment_index_invalid', message: '返回段缺有效段号，已丢弃该段' }); continue }
    if (byIndex.has(index)) warnings.push({ type: 'duplicate_segment', paragraphIndex: index, message: `段 ${index} 返回重复，以最后一条为准` })
    byIndex.set(index, pair)
  }
  for (const source of sourceSegments) {
    const pair = byIndex.get(source.paragraphIndex)
    if (!pair) {
      warnings.push({ type: 'missing_segment', paragraphIndex: source.paragraphIndex, message: `段 ${source.paragraphIndex} 模型未返回译文，保留原文` })
      continue
    }
    const translation = str(pair?.translation ?? pair?.text)
    if (translation === '') {
      warnings.push({ type: 'empty_translation', paragraphIndex: source.paragraphIndex, message: `段 ${source.paragraphIndex} 译文为空，保留原文` })
      continue
    }
    const sourceValues = new Set(source.text.match(VALUE_PATTERN) || [])
    const translatedValues = new Set(translation.match(VALUE_PATTERN) || [])
    for (const value of sourceValues) {
      if (!translatedValues.has(value)) warnings.push({ type: 'value_missing', paragraphIndex: source.paragraphIndex, value, message: `段 ${source.paragraphIndex} 原值「${value}」（金额/日期等）在译文中未保留，请人工核对` })
    }
    const sourceDates = source.text.match(DATE_PATTERN) || []
    const translatedDates = new Set(translation.match(DATE_PATTERN) || [])
    for (const date of sourceDates) {
      if (!translatedDates.has(date)) warnings.push({ type: 'date_changed', paragraphIndex: source.paragraphIndex, value: date, message: `段 ${source.paragraphIndex} 日期「${date}」在译文中形式变化，请核对` })
    }
  }
  return warnings
}

/** 草稿表（独立辅助面；原文快照存段内，正文主账仍是 documents/doc_versions）。 */
export function createTranslationService({ db, docx, translate }) {
  db.exec(`CREATE TABLE IF NOT EXISTS translation_drafts (
    id TEXT PRIMARY KEY, document_id TEXT NOT NULL, revision INTEGER NOT NULL,
    target_language TEXT NOT NULL DEFAULT '', jurisdiction TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS translation_segments (
    id TEXT PRIMARY KEY, draft_id TEXT NOT NULL, paragraph_index INTEGER NOT NULL,
    source_text TEXT NOT NULL DEFAULT '', translation TEXT NOT NULL DEFAULT '',
    terms TEXT NOT NULL DEFAULT '[]', warnings TEXT NOT NULL DEFAULT '[]',
    confirmed INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL,
    UNIQUE(draft_id, paragraph_index));
    CREATE INDEX IF NOT EXISTS idx_translation_drafts_document ON translation_drafts(document_id, revision)`)
  const newId = prefix => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const draftRow = id => db.prepare('SELECT * FROM translation_drafts WHERE id=?').get(str(id))
  const segmentRows = draftId => db.prepare('SELECT * FROM translation_segments WHERE draft_id=? ORDER BY paragraph_index ASC').all(str(draftId))
  const toSegment = row => ({
    id: row.id, draft_id: row.draft_id, paragraphIndex: row.paragraph_index, source: row.source_text,
    translation: row.translation, terms: JSON.parse(row.terms || '[]'), warnings: JSON.parse(row.warnings || '[]'),
    confirmed: Number(row.confirmed) === 1, created_at: row.created_at,
  })
  const toDraft = (row, withSegments = false) => {
    if (row === undefined) return undefined
    const segments = segmentRows(row.id).map(toSegment)
    const confirmed = segments.filter(item => item.confirmed).length
    return {
      id: row.id, document_id: row.document_id, revision: Number(row.revision),
      target_language: row.target_language, jurisdiction: row.jurisdiction, status: row.status,
      segment_count: segments.length, confirmed_count: confirmed, auxiliary: true,
      ...(withSegments ? { segments } : {}),
    }
  }

  /** 拟新增 prepareTranslationDraft：按段写辅助草稿（UNIQUE(draft,段) 幂等重译同段）。 */
  const prepareTranslationDraft = (document, revision, targetLanguage, jurisdiction, sourceSegments) => {
    const timestamp = nowIso()
    const id = newId('transdraft')
    db.prepare(`INSERT INTO translation_drafts (id,document_id,revision,target_language,jurisdiction,status,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?)`).run(id, document.id, revision, targetLanguage, jurisdiction, 'draft', timestamp, timestamp)
    for (const segment of sourceSegments) {
      db.prepare(`INSERT INTO translation_segments (id,draft_id,paragraph_index,source_text,translation,terms,warnings,confirmed,created_at)
        VALUES (?,?,?,?,?,?,?,0,?)`).run(newId('transseg'), id, segment.paragraphIndex, segment.text, '', '[]', '[]', timestamp)
    }
    return id
  }
  const savePairs = (draftId, pairs) => {
    const timestamp = nowIso()
    for (const pair of pairs) {
      db.prepare(`UPDATE translation_segments SET translation=?, terms=?, warnings=?
        WHERE draft_id=? AND paragraph_index=?`).run(pair.translation, JSON.stringify(pair.terms || []),
        JSON.stringify(pair.warnings || []), draftId, pair.paragraphIndex)
    }
    db.prepare('UPDATE translation_drafts SET updated_at=? WHERE id=?').run(timestamp, draftId)
  }

  return {
    /** 按段翻译：读回准确原版本 → 一次一批短段发模型会话 → 段号对照/差异标记 → 存辅助草稿。 */
    async translateSegments(input) {
      if (typeof translate !== 'function') fail('模型会话未配置（translation_session_unavailable）：翻译需要用户已配置并授权发送选段的模型会话', 503)
      // docx.read 返回顶层为 { document, revision, paragraphs, text }——document 本体在其下。
      let source = docx.read({ document_id: str(input?.documentId) })
      let document = source.document
      const revision = input?.revision === undefined || input?.revision === null || input?.revision === ''
        ? Number(source.revision) : Number(input.revision)
      if (!Number.isSafeInteger(revision) || revision < 1) fail('翻译来源版本无效')
      if (revision !== Number(source.revision)) {
        source = docx.read({ document_id: str(input?.documentId), revision })
        document = source.document
      }
      const targetLanguage = str(input?.targetLanguage)
      if (targetLanguage === '') fail('缺少目标语言（targetLanguage）')
      const jurisdiction = str(input?.jurisdiction)
      const requested = Array.isArray(input?.segments) ? input.segments.map(Number) : null
      const all = source.paragraphs.map((paragraph, index) => ({ paragraphIndex: index, text: String(paragraph?.text ?? '') }))
        .filter(segment => segment.text !== '')
      if (requested) {
        for (const index of requested) {
          if (!Number.isSafeInteger(index) || index < 0 || !all.some(segment => segment.paragraphIndex === index)) {
            fail(`所选段 ${index} 不在文书 r${revision} 的段落范围内（段落已按原文版本重排，请重新读取）`)
          }
        }
      }
      const selected = requested ? all.filter(segment => requested.includes(segment.paragraphIndex)) : all
      if (!selected.length) fail('这份文书没有可翻译的正文段落')
      // 先建草稿（原文快照），失败/超时也保留原文与已完成的段。
      const draftId = prepareTranslationDraft(document, revision, targetLanguage, jurisdiction, selected)
      let pairs
      try {
        // 一次一批短段：单请求只带本批段号与原文，模型会话按段编号回译。
        const outcome = await translate({ documentId: document.id, revision, targetLanguage, jurisdiction,
          segments: selected.map(segment => ({ paragraphIndex: segment.paragraphIndex, text: segment.text })) })
        pairs = (Array.isArray(outcome?.pairs) ? outcome.pairs : Array.isArray(outcome) ? outcome : [])
          .map(pair => ({ paragraphIndex: Number(pair?.paragraphIndex ?? pair?.paragraph_index),
            translation: str(pair?.translation ?? pair?.text), terms: Array.isArray(pair?.terms) ? pair.terms : [] }))
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        return { ok: true, status: 'failed', preserved: true, draft: toDraft(draftRow(draftId), true),
          warnings: [], notice: `模型会话未完成（${message}）；草稿已保留原文，可重试` }
      }
      const warnings = validateTranslationPairs(selected, pairs)
      const known = new Set(selected.map(segment => segment.paragraphIndex))
      const applied = []
      const seen = new Set()
      for (const pair of pairs) {
        if (!known.has(pair.paragraphIndex) || seen.has(pair.paragraphIndex) || pair.translation === '') continue
        seen.add(pair.paragraphIndex)
        const source = selected.find(segment => segment.paragraphIndex === pair.paragraphIndex)
        const pairWarnings = warnings.filter(warning => warning.paragraphIndex === pair.paragraphIndex)
        applied.push({ ...pair, terms: pair.terms, warnings: pairWarnings,
          text: source.text })
      }
      if (applied.length) savePairs(draftId, applied)
      const draft = toDraft(draftRow(draftId), true)
      const missing = warnings.filter(warning => warning.type === 'missing_segment').length
      return { ok: true, status: missing ? 'partial' : 'complete', preserved: true, draft, warnings,
        notice: missing ? `有 ${missing} 段未返回译文，草稿保留原文；段号不符或缺失请核对后重试` : '翻译草稿已存为辅助稿，原 DOCX 未改动；逐段人工确认后可导出' }
    },
    /** 逐段人工确认；未确认稿保持辅助标记，不覆盖原件。 */
    confirmTranslation(input) {
      const draft = draftRow(input?.draftId ?? input?.draft_id)
      if (draft === undefined) fail('翻译草稿不存在', 404)
      const index = Number(input?.paragraphIndex)
      if (!Number.isSafeInteger(index)) fail('缺少要确认的段号')
      const row = db.prepare('SELECT * FROM translation_segments WHERE draft_id=? AND paragraph_index=?').get(draft.id, index)
      if (row === undefined) fail(`草稿中没有段 ${index}`, 404)
      const confirmed = input?.confirmed === undefined ? true : input.confirmed === true
      if (confirmed && str(row.translation) === '') fail(`段 ${index} 还没有译文，先完成翻译再确认`)
      db.prepare('UPDATE translation_segments SET confirmed=? WHERE id=?').run(confirmed ? 1 : 0, row.id)
      db.prepare('UPDATE translation_drafts SET updated_at=? WHERE id=?').run(nowIso(), draft.id)
      return { ok: true, draft: toDraft(draftRow(draft.id), true) }
    },
    /** 单独导出已确认段（对照表）；未确认段不入导出，原稿仍是唯一正文主账。 */
    exportTranslation(input) {
      const draft = draftRow(input?.draftId ?? input?.draft_id)
      if (draft === undefined) fail('翻译草稿不存在', 404)
      const segments = segmentRows(draft.id).map(toSegment)
      const confirmed = segments.filter(segment => segment.confirmed)
      if (!confirmed.length) fail('还没有已确认段；逐段人工确认后才可导出')
      const lines = [`# 辅助翻译草稿（${draft.target_language}${draft.jurisdiction ? ' · ' + draft.jurisdiction : ''}）`,
        '', `来源文书 ${draft.document_id} r${draft.revision}；本导出只含已人工确认的 ${confirmed.length}/${segments.length} 段；原 DOCX 未改动，未确认段仍为辅助稿。`, '']
      for (const segment of confirmed) {
        lines.push(`## 段 ${segment.paragraphIndex}`, '', `原文：${segment.source}`, '', `译文：${segment.translation}`)
        if (segment.terms.length) lines.push('', `术语：${segment.terms.join('；')}`)
        lines.push('')
      }
      return { ok: true, draft: toDraft(draft), confirmed_count: confirmed.length, total: segments.length,
        content: lines.join('\n'), auxiliary: true }
    },
    /** 草稿查询（侧栏原句/译句/术语并排的数据面）。 */
    listDrafts(input) {
      const documentId = str(input?.documentId)
      const rows = documentId === ''
        ? db.prepare('SELECT * FROM translation_drafts ORDER BY updated_at DESC LIMIT 100').all()
        : db.prepare('SELECT * FROM translation_drafts WHERE document_id=? ORDER BY updated_at DESC LIMIT 100').all(documentId)
      return { ok: true, items: rows.map(row => toDraft(row)) }
    },
    getDraft(input) {
      const draft = draftRow(input?.draftId ?? input?.draft_id)
      if (draft === undefined) fail('翻译草稿不存在', 404)
      return { ok: true, draft: toDraft(draft, true) }
    },
  }
}

/** P02-W54 路由面（/translations/*，挂现 apiRoute；协议沿 docs 既有 409/404/503）。 */
export function mountTranslation(ctx, { db, docx, apiRoute, json, translate }) {
  const service = createTranslationService({ db, docx, translate })
  apiRoute('/translations/translate', ['POST'], async request => json(await service.translateSegments(await request.json())))
  apiRoute('/translations/confirm', ['POST'], async request => json(service.confirmTranslation(await request.json())))
  apiRoute('/translations/export', ['POST'], async request => json(service.exportTranslation(await request.json())))
  apiRoute('/translations', ['GET', 'HEAD'], async request => json(service.listDrafts(Object.fromEntries(new URL(request.url).searchParams))))
  apiRoute('/translations/get', ['GET', 'HEAD'], async request => json(service.getDraft(Object.fromEntries(new URL(request.url).searchParams))))
  return service
}
