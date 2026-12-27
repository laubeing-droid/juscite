const OFFICE_ERROR_HINTS = {
  protected: '文书受保护或只读，无法修改：请在编辑器「保护/限制编辑」菜单解除限制，或另存副本后操作。',
  not_found: '目标文本未在文书中找到：请核对原文（引号、标点或自动编号可能与正文不同）。',
  anchor_ambiguous: '目标文本在文书中出现多处：请先选中具体位置再操作，或补充上下文后重试。',
  unsupported: '当前编辑器不支持该操作：请在 Word/OnlyOffice 原生菜单中处理。',
}

export function officeError(kind, message) {
  const hint = OFFICE_ERROR_HINTS[kind] || '文书操作未完成。'
  const error = new Error(message ? hint + '（' + message + '）' : hint)
  error.name = 'OfficeError'; error.kind = kind; error.code = kind
  return error
}

export function officeUnknownError(operation, failure) {
  const message = String((failure && failure.message) || failure || '')
  const error = new Error(operation + '未完成：' + (message || '原因未知'))
  error.name = 'OfficeError'; error.kind = 'unknown'
  error.code = failure && failure.code ? failure.code : undefined
  return error
}

export function documentProtectionState(api) {
  if (!api || typeof api.asc_getDocumentProtection !== 'function') return null
  let state
  try { state = api.asc_getDocumentProtection() } catch { return null }
  const editType = state && typeof state.asc_getEditType === 'function' ? state.asc_getEditType() : null
  if (state == null || editType == null || editType === 2) return null
  const labels = { 0: '仅批注', 1: '仅表单', 3: '只读', 4: '仅修订' }
  return { kind: 'protected', reason: '文书已设置保护：' + (labels[editType] || '限制编辑'), editType }
}

export const WORD_SEARCH_LIMIT = 255
export function searchWindow(query) {
  const line = query.split(/\r\n|\r|\n/).map((s) => s.trim()).find(Boolean) ?? query
  if (line.length <= WORD_SEARCH_LIMIT) return line
  const slice = line.slice(0, WORD_SEARCH_LIMIT), lastSpace = slice.lastIndexOf(' ')
  return lastSpace > 40 ? slice.slice(0, lastSpace) : slice
}

export function stripLeadingEnumerator(s) {
  const stripped = s.replace(/^\s*(?:section|article|clause|第)?\s*(?:\d+(?:\.\d+)*[.]?(?:条|款|项)?|\([a-z0-9]{1,4}\)|[a-z]{1,2}[.)]|[ivxlcdm]+[.)])\s+/i, '')
  return stripped !== s ? stripped.trim() : ''
}

const FULLWIDTH_TO_HALF = { '，': ',', '。': '.', '：': ':', '；': ';', '（': '(', '）': ')', '《': '<', '》': '>', '＂': '"', '“': '"', '”': '"', '‘': "'", '’': "'", '！': '!', '？': '?', '【': '[', '】': ']', '、': ',', '－': '-', '～': '~', '％': '%', '＋': '+', '＝': '=', '＃': '#', '＊': '*', '＠': '@', '　': ' ' }
const HALF_TO_FULL = { ',': '，', '.': '。', ':': '：', ';': '；', '(': '（', ')': '）', '!': '！', '?': '？' }
const normalizeHalf = (s) => s.replace(/[，。：；（）《》＂“”‘’！？【】、－～％＋＝＃＊＠　]/g, (ch) => FULLWIDTH_TO_HALF[ch] ?? ch)
const normalizeFull = (s) => s.replace(/[,.;:()!?]/g, (ch) => HALF_TO_FULL[ch] ?? ch)
export const collapseSpace = (s) => s.replace(/\s+/g, ' ').trim()
export const safeRangeText = (range) => { try { return range.GetText() } catch { return '' } }
const EXTRA_SCOPE_KEYS = { header: '页眉', footer: '页脚', footnote: '脚注', endnote: '尾注' }

export function gatherExtraScopes(doc) {
  const scopes = []
  let sections = []
  try { sections = doc.GetSections() || [] } catch { sections = [] }
  const scanElements = (container, scope) => {
    const texts = []
    try {
      for (let i = 0, n = container.GetElementsCount(); i < n; i++) {
        const el = container.GetElement(i), text = el && typeof el.GetText === 'function' ? el.GetText() : ''
        if (text && text.trim()) texts.push(text.trim())
      }
    } catch { texts.length = 0 }
    if (texts.length > 0) scopes.push({ scope, texts, ranges: null })
  }
  for (const section of sections) {
    let header = null, footer = null
    try { header = section.GetHeader('default', false) } catch {}
    try { footer = section.GetFooter('default', false) } catch {}
    if (header) scanElements(header, '页眉')
    if (footer) scanElements(footer, '页脚')
  }
  for (const [method, scope] of [['GetFootnotesFirstParagraphs', '脚注'], ['GetEndNotesFirstParagraphs', '尾注']]) {
    try {
      const ranges = doc[method]() || []
      const texts = ranges.map((r) => safeRangeText(r)).filter((t) => t && t.trim())
      if (texts.length > 0) scopes.push({ scope, texts, ranges })
    } catch {}
  }
  return scopes
}

function searchExtraScope(doc, scopeKey, variants) {
  const label = EXTRA_SCOPE_KEYS[scopeKey]
  for (const extra of gatherExtraScopes(doc).filter((e) => e.scope === label)) {
    if (extra.ranges) {
      for (const v of variants) {
        let hits = []
        for (const sr of extra.ranges) try { hits = hits.concat(sr.Search(v.needle, v.matchCase) || []) } catch {}
        const verified = hits.filter((r) => (!v.verify ? true : (() => { try { return v.verify(r.GetText()) === v.verify(v.needle) } catch { return false } })()))
        if (verified.length > 0) return { status: verified.length > 1 ? 'ambiguous' : 'found', needle: v.needle, scope: extra.scope, hits: verified }
      }
    } else {
      for (const v of variants) {
        const texts = extra.texts.filter((t) => collapseSpace(t).includes(collapseSpace(v.needle)))
        if (texts.length > 0) return { status: texts.length > 1 ? 'ambiguous' : 'found', needle: v.needle, scope: extra.scope, texts }
      }
    }
  }
  return { status: 'not_found' }
}

function searchBodyVariants(doc, variants) {
  for (const v of variants) {
    let found = []
    try { found = doc.Search(v.needle, v.matchCase) || [] } catch { found = [] }
    const ranges = found.filter((r) => (!v.verify ? true : (() => { try { return v.verify(r.GetText()) === v.verify(v.needle) } catch { return false } })()))
    if (ranges.length > 0) return { status: ranges.length > 1 ? 'ambiguous' : 'found', needle: v.needle, scope: 'body', hits: ranges }
  }
  return { status: 'not_found' }
}

const candidateOf = (hit, index, scopeLabel) => ({ index, scope: scopeLabel, ...(hit.range !== undefined ? { range: hit.range, text: safeRangeText(hit.range) } : { text: hit.text, range: null }) })
const formatScopeMatch = (res, log) => (res.status === 'found'
  ? { status: 'found', needle: res.needle, scope: res.scope, ...(res.hits ? { range: res.hits[0] } : { text: res.texts[0], range: null }), attempts: log }
  : { status: 'ambiguous', needle: res.needle, candidates: (res.hits || res.texts.map((text) => ({ text }))).map((hit, i) => candidateOf(hit, i, res.scope)), attempts: log })

function searchAllStories(doc, variants, log) {
  const collected = [], bodyRes = searchBodyVariants(doc, variants)
  if (bodyRes.status !== 'not_found') collected.push(...(bodyRes.hits || []).map((range) => ({ range, scope: 'body' })))
  for (const key of Object.keys(EXTRA_SCOPE_KEYS)) {
    const er = searchExtraScope(doc, key, variants)
    if (er.status === 'found') collected.push(er.hits ? { range: er.hits[0], scope: er.scope } : { text: er.texts[0], scope: er.scope })
    else if (er.status === 'ambiguous') collected.push(...(er.hits || er.texts.map((text) => ({ text }))).map((hit) => ({ ...hit, scope: er.scope })))
  }
  if (collected.length === 1) return { status: 'found', needle: variants[0].needle, ...(collected[0].range !== undefined ? { range: collected[0].range } : { text: collected[0].text, range: null }), scope: collected[0].scope, attempts: log }
  if (collected.length > 1) return { status: 'ambiguous', needle: variants[0].needle, candidates: collected.map((hit, i) => candidateOf(hit, i, hit.scope)), attempts: log }
  return null
}

export function findRanges(native, query, options = {}) {
  const api = typeof native === 'function' ? native() : native
  if (!api || typeof api.GetDocument !== 'function') throw officeError('unsupported', '编辑器未就绪')
  const doc = api.GetDocument()
  if (typeof doc.Search !== 'function') throw officeError('unsupported', '编辑器未提供 Search 面')
  const scope = String(options.scope ?? 'body'), trimmed = String(query ?? '').trim()
  if (!trimmed) return { status: 'not_found', reason: '查询为空', attempts: [] }
  const attempts = [trimmed], stripped = stripLeadingEnumerator(trimmed)
  if (stripped && stripped !== trimmed) attempts.push(stripped)
  const log = []
  for (const attempt of attempts) {
    const needle = searchWindow(attempt)
    const variants = [
      { needle, matchCase: true, verify: null }, { needle, matchCase: false, verify: null },
      { needle: normalizeHalf(needle), matchCase: false, verify: collapseSpace },
      { needle: normalizeFull(needle), matchCase: false, verify: collapseSpace },
      { needle: collapseSpace(needle), matchCase: false, verify: collapseSpace },
    ].filter((v) => v.needle && v.needle.trim())
    if (EXTRA_SCOPE_KEYS[scope]) {
      const r = searchExtraScope(doc, scope, variants)
      if (r.status !== 'not_found') { log.push({ attempt, scope, hits: r.status === 'found' ? 1 : (r.hits?.length ?? r.texts?.length ?? 1) }); return formatScopeMatch(r, log) }
      log.push({ attempt, scope, hits: 0 }); continue
    }
    if (scope !== 'body') {
      const all = searchAllStories(doc, variants, log)
      if (all) return all
      log.push({ attempt, scope, hits: 0 }); continue
    }
    const bodyRes = searchBodyVariants(doc, variants)
    if (bodyRes.status !== 'not_found') { log.push({ attempt, variant: 'body', hits: bodyRes.hits.length }); return formatScopeMatch(bodyRes, log) }
    for (const key of Object.keys(EXTRA_SCOPE_KEYS)) {
      const er = searchExtraScope(doc, key, variants)
      if (er.status !== 'not_found') { log.push({ attempt, variant: key, hits: (er.hits || er.texts).length }); return formatScopeMatch(er, log) }
    }
    log.push({ attempt, variant: 'none', hits: 0 })
  }
  return { status: 'not_found', attempts: log }
}

export function bookmarkNameFor(id) {
  return ('juscite_' + (String(id ?? '').replace(/[^A-Za-z0-9_]/g, '_').slice(0, 32) || 'anchor')).slice(0, 40)
}

export async function bookmarkClauses(native, items) {
  const api = typeof native === 'function' ? native() : native
  if (!api || typeof api.GetDocument !== 'function') throw officeError('unsupported', '编辑器未就绪')
  const protection = documentProtectionState(api)
  if (protection) throw officeError(protection.kind, protection.reason)
  const created = [], failed = []
  for (const item of Array.isArray(items) ? items : []) {
    const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : bookmarkNameFor(item.id)
    const query = String(item.query ?? item.text ?? '').trim()
    if (!query) { failed.push({ id: item.id, name, reason: '条款查询为空' }); continue }
    try {
      let located = findRanges(api, query)
      if (located.status === 'ambiguous') {
        const before = String(item.contextBefore ?? '').trim(), after = String(item.contextAfter ?? '').trim()
        if (before || after) { const frozen = findRanges(api, before + query + after); if (frozen.status === 'found') located = frozen }
      }
      if (located.status !== 'found') { failed.push({ id: item.id, name, reason: located.status === 'ambiguous' ? '目标文本出现 ' + located.candidates.length + ' 处，未唯一定位（不选首项）' : '目标文本未找到' }); continue }
      if (!located.range || typeof located.range.AddBookmark !== 'function') { failed.push({ id: item.id, name, reason: '编辑器未提供 ApiRange.AddBookmark 面' }); continue }
      located.range.AddBookmark(name)
      created.push({ id: item.id, name, query, scope: located.scope, documentId: item.documentId ?? null, revision: item.revision ?? null })
    } catch (f) { failed.push({ id: item.id, name, reason: String((f && f.message) || f || '书签创建失败') }) }
  }
  return { created, failed }
}

export function goToBookmark(native, name) {
  const api = typeof native === 'function' ? native() : native
  if (!api || typeof api.GetDocument !== 'function') throw officeError('unsupported', '编辑器未就绪')
  const doc = api.GetDocument()
  let names = [], range = null
  try { names = doc.GetAllBookmarksNames() || [] } catch {}
  if (!names.includes(name)) return { status: 'gone', name }
  try { range = doc.GetBookmarkRange(name) } catch {}
  if (!range) return { status: 'gone', name }
  try { range.Select() } catch (f) { throw officeUnknownError('书签跳转', f) }
  return { status: 'jumped', name, text: safeRangeText(range) }
}

export function watchDocumentChanges(native, { onParagraph, onComment, onSelection } = {}, options = {}) {
  const api = typeof native === 'function' ? native() : native
  if (!api || typeof api.asc_registerCallback !== 'function') throw officeError('unsupported', '编辑器未就绪')
  const registered = []
  const unregisterAll = () => { while (registered.length > 0) { const [ev, fn] = registered.pop(); try { api.asc_unregisterCallback(ev, fn) } catch {} } }
  const register = (ev, fn) => { try { api.asc_registerCallback(ev, fn) } catch (f) { unregisterAll(); throw officeUnknownError('订阅 ' + ev, f) } registered.push([ev, fn]) }
  if (onParagraph) register('asc_onDocumentModifiedChanged', (mod) => { if (mod) onParagraph() })
  if (onComment) {
    register('asc_onAddComment', (data) => onComment({ kind: 'add', data }))
    register('asc_onChangeCommentData', (data) => onComment({ kind: 'change', data }))
    register('asc_onRemoveComment', (data) => onComment({ kind: 'remove', data }))
  }
  if (onSelection && !options.selectionFallback) { /* noop */ }
  let removed = false
  return () => { if (removed) return; removed = true; unregisterAll() }
}
