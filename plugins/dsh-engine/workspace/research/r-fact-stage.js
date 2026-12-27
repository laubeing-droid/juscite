import { randomUUID } from 'node:crypto'
import {
  FACT_ARTICLE_RE, factArticleKey, factChunk, factDefaultLawSource, factEffectivity,
  factItemMatchesState, factNormalizeTitle, factSearchStatus, parseFactSearchIntent,
} from './r-fact-intent.js'

function selectArticlesFromDoc(doc, wanted, versionFallback) {
  const rows = (Array.isArray(doc?.articles) ? doc.articles : []).map((a) => ({
    contentCode: String(a?.articleNo ?? a?.contentCode ?? a?.code ?? '').trim(),
    content: String(a?.content ?? a?.text ?? ''),
  })).filter((r) => r.contentCode !== '')
  const keys = rows.map((r) => factArticleKey(r.contentCode)), missingDetails = [], docKey = doc?.id ?? versionFallback
  let selected = []
  if (wanted.neighbor) {
    const idx = keys.indexOf(factArticleKey(wanted.neighbor.anchor))
    if (idx < 0) return { rows: [], selected: [], missingDetails: [{ id: `${docKey}#${wanted.neighbor.anchor}`, articleNo: wanted.neighbor.anchor, reason: '该版本无此条' }] }
    selected = rows.slice(Math.max(0, idx - wanted.neighbor.before), Math.min(rows.length - 1, idx + wanted.neighbor.after) + 1)
  } else if (wanted.range) {
    const s = keys.indexOf(factArticleKey(wanted.range.from)), e = keys.indexOf(factArticleKey(wanted.range.to))
    if (s < 0) missingDetails.push({ id: `${docKey}#${wanted.range.from}`, articleNo: wanted.range.from, reason: '该版本无此条' })
    if (e < 0) missingDetails.push({ id: `${docKey}#${wanted.range.to}`, articleNo: wanted.range.to, reason: '该版本无此条' })
    if (s >= 0 && e >= 0 && e >= s) selected = rows.slice(s, e + 1)
  } else {
    const wantedKeys = new Set(wanted.articles.map(factArticleKey)), found = new Set()
    for (let i = 0; i < rows.length; i++) if (wantedKeys.has(keys[i])) { selected.push(rows[i]); found.add(keys[i]) }
    for (const label of wanted.articles) if (!found.has(factArticleKey(label))) missingDetails.push({ id: `${docKey}#${label}`, articleNo: label, reason: '该版本无此条' })
  }
  return { rows, selected, missingDetails }
}

function buildArticleItem(doc, row, sourceRevision, asOf) {
  const wjbs = String(doc?.id ?? doc?.wjbs ?? ''), id = `${wjbs}#${row.contentCode}`, bodyAvailable = row.content.trim() !== ''
  return {
    id, sourceId: id, wjbs, lawTitle: doc?.title ?? '', contentCode: row.contentCode, articleNo: row.contentCode,
    content: row.content, bodyAvailable, ...(bodyAvailable ? {} : { bodyMissing: true }),
    effectivity: factEffectivity(doc, asOf),
    version: {
      wjbs, revision: sourceRevision ?? wjbs, documentNumber: doc?.documentNumber ?? null,
      publicationDate: doc?.publicationDate ?? null, effectiveDate: doc?.effectiveDate ?? null,
      status: doc?.status ?? 'unknown', sourceUrl: doc?.sourceUrl ?? null, source: 'local-mirror',
    },
  }
}

async function appendFactEvent(fctx, tool, input, output) {
  if (fctx.mode === 'draft' || (!fctx.store && typeof fctx.appendResearchEvent !== 'function')) return null
  if (fctx.store && !fctx.rrId) fctx.rrId = fctx.store.createResearchRecord(fctx.parsed.query, fctx.caseId).id
  try {
    const ev = { tool, input, output }
    const eventId = fctx.store ? fctx.store.appendResearchEvent(fctx.rrId, ev) : fctx.appendResearchEvent(fctx.rrId, ev)
    fctx.events.push({ eventId, tool, stage: input?.stage ?? '' })
    return eventId
  } catch (error) { fctx.recordError = error instanceof Error ? error.message : String(error); return null }
}

async function finishFactCard(fctx, items, missingDetails, candidateIds, rankedIds) {
  const ids = items.map((i) => i.id), missing = missingDetails.map((r) => r.id)
  const introItems = items.slice(0, fctx.topN), topNIds = introItems.map((i) => i.id)
  const bodyRefs = Object.fromEntries(items.map((i) => [i.id, { sourceId: i.id, wjbs: i.wjbs, contentCode: i.contentCode, version: i.version, effectivity: i.effectivity.state, bodyAvailable: i.bodyAvailable }]))
  const bodyMissing = items.filter((i) => i.bodyAvailable !== true).map((i) => i.id)
  const unverifiedEffectivity = items.filter((i) => i.effectivity.verified !== true).map((i) => i.id)
  const pages = factChunk(ids, fctx.pageSize).map((chunk, idx) => ({ page: idx + 1, ids: chunk, count: chunk.length }))
  let pagesPersisted = false
  if (fctx.mode !== 'draft') {
    if (!fctx.jobId) fctx.jobId = fctx.rrId ?? randomUUID()
    if (typeof fctx.store?.saveDeliveryCardPage === 'function') {
      try {
        for (const p of pages) {
          await fctx.store.saveDeliveryCardPage(fctx.jobId, { ids, missing, order: rankedIds, page: p.page, pageSize: fctx.pageSize, topN: topNIds.length, total: ids.length, truncated: false, bodyRefs })
        }
        pagesPersisted = true
      } catch (err) { fctx.recordError = err instanceof Error ? err.message : String(err) }
    }
  }
  const card = {
    jobId: fctx.jobId, stored: ids.length, total: ids.length, candidates: candidateIds.length,
    missing, missingDetails, topN: topNIds.length, topNIds, intro: introItems,
    pageSize: fctx.pageSize, pageCount: pages.length, pages, bodyMissing, unverifiedEffectivity, truncated: false, persisted: pagesPersisted,
  }
  return { card, ids, missing, topNIds, bodyRefs }
}

async function deliverFactResult(fctx, items, missingDetails, candidateIds, rankedIds, extra = {}) {
  const { parsed, mode, topN, notices, externalLookup, events } = fctx
  if (mode === 'draft') {
    const contexts = items.map((i) => ({ id: i.id, sourceId: i.id, wjbs: i.wjbs, contentCode: i.contentCode, content: i.content, version: i.version, effectivity: i.effectivity }))
    return {
      status: 'DRAFT_CONTEXT', mode, jobId: null, rrId: null, taskId: null, query: parsed.query, intent: parsed,
      candidateIds, rankedIds, ids: items.map((i) => i.id), missing: missingDetails.map((r) => r.id), missingDetails,
      topNIds: items.slice(0, topN).map((i) => i.id), intro: items.slice(0, topN), items, contexts, card: null, bodyRefs: null,
      externalLookup, notices: [...notices, '起草素材场景：仅返回原文上下文，不强制入库/不出交付卡片'], ...extra,
    }
  }
  const finish = await finishFactCard(fctx, items, missingDetails, candidateIds, rankedIds)
  await appendFactEvent(fctx, 'fact-search', { stage: 'retrieve', query: parsed.query, intent: parsed }, { taskId: fctx.jobId, candidates: candidateIds, total: candidateIds.length, externalLookup })
  await appendFactEvent(fctx, 'fact-search', { stage: 'rank', taskId: fctx.jobId }, { ranked: rankedIds, total: rankedIds.length, topN: finish.topNIds, mode: parsed.mode })
  await appendFactEvent(fctx, 'fact-search', { stage: 'persist', taskId: fctx.jobId }, { status: fctx.recordError ? 'FAILED' : 'SUCCEEDED', ids: finish.ids, missing: finish.missing, total: finish.ids.length, topN: finish.topNIds, bodyRefs: finish.bodyRefs })
  const status = fctx.recordError ? 'FAILED' : finish.ids.length > 0 ? 'SUCCEEDED' : 'EMPTY'
  if (fctx.recordError) notices.push('研究记录写入失败：' + fctx.recordError + '（不推进 SUCCEEDED）')
  else if (fctx.store && !finish.card.persisted && fctx.store.saveDeliveryCardPage) notices.push('交付卡片分页未落盘，仅返回内存卡片')
  return {
    status, mode, jobId: fctx.jobId, rrId: fctx.rrId, taskId: fctx.jobId, query: parsed.query, intent: parsed,
    candidateIds, candidates: candidateIds, ranked: rankedIds, rankedIds, ids: finish.ids, missing: finish.missing, missingDetails,
    topNIds: finish.topNIds, intro: items.slice(0, topN), items, card: finish.card, bodyRefs: finish.bodyRefs,
    externalLookup, events, recordError: fctx.recordError,
    notices: [...notices, `卡片分页 ${finish.ids.length} 条、正文介绍 ${finish.topNIds.length} 条；不把介绍数当全库或候选数当已存`],
  }
}

async function resolveLockedLawDoc(fctx, wanted) {
  const { parsed, searchFn, getFn, num, lookup, externalLookup, notices, mode } = fctx
  let items = [], searchError = null
  const lockQuery = parsed.lawName || parsed.query.replace(FACT_ARTICLE_RE, ' ').trim()
  if (!parsed.version && searchFn) {
    try { const r = await searchFn(lockQuery || parsed.lawName || parsed.query, { status: factSearchStatus(parsed.state), pageSize: Math.max(num, 30) }); items = Array.isArray(r?.items) ? r.items : Array.isArray(r) ? r : [] }
    catch (err) { searchError = err instanceof Error ? err.message : String(err) }
  }
  if (parsed.version) {
    let matchedId = String(parsed.version)
    if (searchFn && !items.length) {
      try { const r = await searchFn(parsed.lawName || matchedId, { status: factSearchStatus(parsed.state), pageSize: Math.max(num, 30) }); items = Array.isArray(r?.items) ? r.items : Array.isArray(r) ? r : [] } catch { /* use direct id */ }
    }
    const hit = items.find((it) => [it?.id, it?.wjbs, it?.title, it?.documentNumber, it?.version, it?.publicationDate].includes(matchedId))
    if (hit?.id) matchedId = hit.id
    if (!getFn) throw Object.assign(new Error('本地法库读面不可用'), { code: 'law_source_unavailable' })
    const doc = await getFn(matchedId, { asOf: parsed.asOf })
    if (!doc) throw Object.assign(new Error('该版本不存在'), { code: 'law_version_not_found' })
    return { doc }
  }
  if (!searchFn) throw Object.assign(new Error('本地法库检索面不可用'), { code: 'law_source_unavailable' })
  if (parsed.lawName) {
    const wt = factNormalizeTitle(parsed.lawName), exact = items.filter((it) => factNormalizeTitle(it?.title) === wt)
    if (exact.length) items = exact
  }
  if (parsed.state && !parsed.stateQuery) items = items.filter((it) => factItemMatchesState(it, parsed.state))
  if (parsed.asOf) items = items.filter((it) => !it?.effectiveDate || String(it.effectiveDate) <= parsed.asOf)
  if (!items.length) {
    if (searchError) notices.push('本地法库检索失败：' + searchError)
    if (lookup) {
      try {
        externalLookup.status = 'attempted'
        const ext = await lookup({ lawName: parsed.lawName, query: parsed.query, articles: parsed.articles, range: parsed.range, neighbor: parsed.neighbor, state: parsed.state, asOf: parsed.asOf })
        if (ext?.ok && Array.isArray(ext.articles) && ext.articles.length) {
          const rows = ext.articles.map((a) => ({ articleNo: String(a.articleNo ?? a.contentCode ?? ''), content: String(a.content ?? a.text ?? '') }))
          const docExt = { id: ext.wjbs ?? ext.sourceID ?? 'external', title: ext.title ?? parsed.lawName, status: ext.status ?? 'unknown', statusLabel: ext.statusLabel, articles: rows }
          const picked = selectArticlesFromDoc(docExt, wanted, parsed.version)
          const itemsExt = picked.selected.filter((r) => r.content.trim() !== '').map((r) => buildArticleItem(docExt, r, ext.sourceID ?? ext.wjbs, parsed.asOf))
          for (const it of itemsExt) it.version.source = 'external-lookup'
          externalLookup.status = 'used'
          return { early: await deliverFactResult(fctx, itemsExt, [...picked.missingDetails], itemsExt.map((i) => i.id), itemsExt.map((i) => i.id), { statusNote: '本地 mirror 无该条，已用外部 lookup' }) }
        }
      } catch (err) { externalLookup.status = 'failed'; externalLookup.error = err instanceof Error ? err.message : String(err); notices.push('外部法条 lookup 不可用，已回本地 mirror 并具名标注：' + externalLookup.error) }
    }
    if (lookup && externalLookup.status === 'not_called') externalLookup.status = 'unavailable'
    const missingDetails = wanted.articles?.map((l) => ({ id: `#${l}`, articleNo: l, reason: searchError ? '本地 mirror 检索失败' : '本地 mirror 无匹配版本' })) ?? []
    return { early: { status: 'NOT_FOUND', mode, jobId: null, rrId: null, query: parsed.query, intent: parsed, candidateIds: [], ids: [], missing: missingDetails.map((r) => r.id), missingDetails, topNIds: [], card: null, externalLookup, notices: [...notices, lookup ? '外部 lookup 未返回可用条文' : externalLookup.note] } }
  }
  if (items.length > 1) {
    return { early: { status: 'NEEDS_VERSION', mode, jobId: null, rrId: null, query: parsed.query, intent: parsed, candidateIds: items.map((i) => i.id ?? i.wjbs).filter(Boolean), ids: [], missing: [], topNIds: [], card: null, externalLookup, versions: items.map((i) => ({ id: i.id ?? i.wjbs, title: i.title, status: i.status, documentNumber: i.documentNumber ?? null, publicationDate: i.publicationDate ?? null, effectiveDate: i.effectiveDate ?? null })), notices: [...notices, '同名法存在多个版本：先锁唯一法律版本（wjbs/version/asOf/时效）再按该版原序选条，不跨版按显示数字拼'] } }
  }
  if (!getFn) throw Object.assign(new Error('本地法库读面不可用'), { code: 'law_source_unavailable' })
  const doc = await getFn(items[0].id ?? items[0].wjbs, { asOf: parsed.asOf })
  if (!doc) throw Object.assign(new Error('锁定版本读取失败'), { code: 'law_version_not_found' })
  return { doc }
}

async function runArticleSelectionSearch(fctx) {
  const { parsed, lookup, externalLookup, notices } = fctx
  const wanted = { articles: parsed.articles, range: parsed.range, neighbor: parsed.neighbor }
  const resolved = await resolveLockedLawDoc(fctx, wanted)
  if (resolved.early) return resolved.early
  const doc = resolved.doc, picked = selectArticlesFromDoc(doc, wanted, parsed.version)
  const itemsResult = picked.selected.map((r) => buildArticleItem(doc, r, doc.id ?? doc.wjbs, parsed.asOf))
  const missingDetails = picked.missingDetails
  if (!lookup) notices.push(externalLookup.note)
  if (lookup && missingDetails.length > 0) {
    try {
      externalLookup.status = 'attempted'
      const ext = await lookup({ lawName: parsed.lawName || doc.title || '', wjbs: doc.id ?? doc.wjbs, query: parsed.query, articles: missingDetails.map((r) => r.articleNo), state: parsed.state, asOf: parsed.asOf })
      if (ext?.ok && Array.isArray(ext.articles) && ext.articles.length) {
        externalLookup.status = 'used'
        for (const a of ext.articles) {
          const code = String(a.articleNo ?? a.contentCode ?? ''), content = String(a.content ?? a.text ?? '')
          if (!code || !content.trim()) continue
          const item = buildArticleItem({ ...doc, status: a.status ?? 'unknown', statusLabel: a.statusLabel ?? null }, { contentCode: code, content }, ext.sourceID ?? ext.wjbs, parsed.asOf)
          item.id = item.sourceId = `${ext.sourceID ?? ext.wjbs ?? doc.id}#${code}`
          item.wjbs = ext.wjbs ?? item.wjbs; item.version.source = 'external-lookup'; item.version.sourceID = ext.sourceID ?? null
          itemsResult.push(item)
        }
      } else { externalLookup.status = 'unavailable'; notices.push('外部 lookup 未命中，保留本地 mirror 结果并具名标注缺失条') }
    } catch (err) { externalLookup.status = 'failed'; externalLookup.error = err instanceof Error ? err.message : String(err); notices.push('外部 lookup 不可用时回本地 mirror 并具名标注：' + externalLookup.error) }
  }
  const candidateIds = [...itemsResult.map((i) => i.id), ...missingDetails.map((r) => r.id)]
  return deliverFactResult(fctx, itemsResult, missingDetails, candidateIds, candidateIds, {})
}

async function runKeywordFactSearch(fctx, options) {
  const { parsed, searchFn, getFn, num, signal, lookup, externalLookup, notices } = fctx
  if (!searchFn) throw Object.assign(new Error('本地法库检索面不可用'), { code: 'law_source_unavailable' })
  const recalled = await searchFn(parsed.lawName || parsed.query, { status: factSearchStatus(parsed.state), pageSize: num })
  let candidates = Array.isArray(recalled?.items) ? recalled.items : Array.isArray(recalled) ? recalled : []
  if (parsed.state && !parsed.stateQuery) candidates = candidates.filter((it) => factItemMatchesState(it, parsed.state))
  candidates = candidates.slice(0, num)
  const candidateIds = candidates.map((i) => i.id ?? i.wjbs).filter(Boolean)
  const ranked = typeof options.rerank === 'function' ? await options.rerank(candidates, parsed) : candidates
  const detailItems = [], missingDetails = []
  for (const cand of ranked) {
    const docId = cand.id ?? cand.wjbs
    if (!docId) continue
    if (signal?.aborted) throw Object.assign(new Error('已取消'), { cancelled: true })
    let doc = null
    try { doc = getFn ? await getFn(docId, { asOf: parsed.asOf }) : cand } catch { doc = null }
    if (!doc) { missingDetails.push({ id: String(docId), articleNo: null, reason: '本地 mirror 读取失败/不存在' }); continue }
    const articles = Array.isArray(doc.articles) ? doc.articles : []
    const bodyParts = articles.map((a) => { const c = String(a.content ?? a.text ?? '').trim(); if (!c) return ''; const k = String(a.articleNo ?? a.contentCode ?? '').trim(); return k ? `${k} ${c}` : c }).filter(Boolean)
    const body = bodyParts.length ? bodyParts.join('\n') : String(doc.preamble ?? doc.content ?? ''), wjbs = String(doc.id ?? doc.wjbs ?? docId)
    detailItems.push({
      id: wjbs, sourceId: wjbs, wjbs, lawTitle: doc.title ?? cand.title ?? '', contentCode: null, articleNo: null,
      content: body, bodyAvailable: body.trim() !== '', ...(body.trim() === '' ? { bodyMissing: true } : {}),
      articleCount: articles.length, effectivity: factEffectivity(doc, parsed.asOf),
      version: { wjbs, revision: wjbs, documentNumber: doc.documentNumber ?? null, publicationDate: doc.publicationDate ?? null, effectiveDate: doc.effectiveDate ?? null, status: doc.status ?? 'unknown', sourceUrl: doc.sourceUrl ?? null, source: 'local-mirror' },
    })
  }
  if (!lookup) notices.push(externalLookup.note)
  return deliverFactResult(fctx, detailItems, missingDetails, candidateIds, [...detailItems.map((i) => i.id), ...missingDetails.map((r) => r.id)], {})
}

export async function runFactSearchStage(query, options = {}) {
  const parsed = parseFactSearchIntent(query, options.intent ?? {})
  const mode = options.mode === 'draft' || parsed.mode === 'draft' ? 'draft' : 'delivery'
  const source = options.lawSource ?? factDefaultLawSource()
  const lookup = typeof options.lookup === 'function' ? options.lookup : typeof options.externalLookup === 'function' ? options.externalLookup : null
  const fctx = {
    parsed, mode, signal: options.signal, caseId: typeof options.caseId === 'string' ? options.caseId : '',
    topN: Number.isSafeInteger(Number(options.topN)) && Number(options.topN) >= 1 ? Number(options.topN) : parsed.topN,
    num: Number.isSafeInteger(Number(options.num)) && Number(options.num) >= 1 ? Math.min(Number(options.num), 2000) : parsed.num,
    pageSize: Number.isSafeInteger(Number(options.pageSize ?? options.deliveryPageSize)) && Number(options.pageSize ?? options.deliveryPageSize) >= 1 ? Number(options.pageSize ?? options.deliveryPageSize) : 10,
    searchFn: typeof source.search === 'function' ? source.search.bind(source) : typeof source.searchLaws === 'function' ? source.searchLaws.bind(source) : null,
    getFn: typeof source.getDocument === 'function' ? source.getDocument.bind(source) : typeof source.detail === 'function' ? source.detail.bind(source) : null,
    lookup, store: options.store ?? options.recordStore ?? null, appendResearchEvent: options.appendResearchEvent,
    externalLookup: lookup ? { status: 'not_called', note: '外部 lookup 已注入（A0299 article-lookup）' } : { status: 'unavailable', note: 'A0299 外部法条 lookup 未接入：仅使用本地 mirror，未伪造 taskId' },
    notices: [], events: [], jobId: options.jobId ?? null, rrId: options.recordId ?? options.rrId ?? null, recordError: null,
  }
  try {
    if (fctx.signal?.aborted) throw Object.assign(new Error('已取消'), { cancelled: true })
    return await (parsed.hasSelection ? runArticleSelectionSearch(fctx) : runKeywordFactSearch(fctx, options))
  } catch (error) {
    if (error?.cancelled || fctx.signal?.aborted) {
      return { status: 'CANCELLED', mode, jobId: fctx.jobId, rrId: fctx.rrId, query: parsed.query, intent: parsed, candidateIds: [], ids: [], missing: [], topNIds: [], card: null, externalLookup: fctx.externalLookup, notices: [...fctx.notices, '检索已取消，未推进 SUCCEEDED'], error: '已取消' }
    }
    const message = error instanceof Error ? error.message : String(error)
    if (mode !== 'draft') await appendFactEvent(fctx, 'fact-search', { stage: 'error', query: parsed.query, intent: parsed }, { status: 'FAILED', error: message })
    return { status: 'FAILED', mode, jobId: fctx.jobId, rrId: fctx.rrId, query: parsed.query, intent: parsed, candidateIds: [], ids: [], missing: [], topNIds: [], card: null, externalLookup: fctx.externalLookup, notices: [...fctx.notices], error: message + (fctx.recordError ? '；记录写入失败：' + fctx.recordError : '') }
  }
}
