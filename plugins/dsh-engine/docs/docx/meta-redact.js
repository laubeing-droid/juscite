// P10-W08：DOCX 真删脱敏、包级清理、逐部件残留复扫。
import { DOMParser, XMLSerializer } from '@xmldom/xmldom'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

export const REDACT_W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
export const REDACT_STORY_PART = /^word\/(document|header\d*|footer\d*|footnotes|endnotes|comments)\.xml$/i
export const REDACT_MARKER = '[已脱敏]'
const REDACT_XMLNS_NS = 'http://www.w3.org/2000/xmlns/'
const REDACT_NUMERIC_TOKEN = /^(?=.*\d)[-+.{}0-9A-Fa-f]+$/
const REDACT_REVISION_TAGS = new Set(['ins', 'del', 'moveFrom', 'moveTo'])
const REDACT_MAX_VALUE_CHARS = 10_000

export const redactFail = (code, message, status = 400) => Object.assign(new Error(message), { docsStatus: status, code, ...(status === 400 ? { reasonCode: code } : {}) })
export const barFor = (value) => '█'.repeat(Math.max(2, Math.min(16, String(value ?? '').replace(/\s+/g, '').length)))

export function normalizeRedactValues(values) {
  const list = Array.isArray(values) ? values : typeof values === 'string' ? [values] : [], unique = new Set()
  for (const raw of list) {
    if (typeof raw !== 'string') continue
    const value = raw.trim()
    if (!value) continue
    if (value.length > REDACT_MAX_VALUE_CHARS) throw redactFail('redact_value_too_long', `待删除敏感值超过 ${REDACT_MAX_VALUE_CHARS} 字符上限（未静默过滤）`)
    unique.add(value)
  }
  return [...unique].sort((a, b) => b.length - a.length)
}

const parseXmlStrict = (text) => new DOMParser({ errorHandler: { warning: () => {}, error: () => { throw new Error('redact_xml_invalid') }, fatalError: () => { throw new Error('redact_xml_invalid') } } }).parseFromString(text, 'application/xml')

export function readXmlPart(data) {
  try {
    let start = data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf ? 3 : 0
    while (start < data.length && [0x20, 0x09, 0x0a, 0x0d].includes(data[start])) start++
    return data[start] === 0x3c ? parseXmlStrict(strFromU8(data).replace(/^\uFEFF/, '')) : null
  } catch { return null }
}

export const serializeXml = (document) => new XMLSerializer().serializeToString(document)
export const redactZip = (parts) => Buffer.from(zipSync(parts, { mtime: new Date(1980, 0, 1) }))
const wLocal = (node) => (node && node.namespaceURI === REDACT_W_NS ? node.localName : '')
const insideRevision = (node, stopAt) => { for (let c = node?.parentNode; c && c !== stopAt; c = c.parentNode) if (REDACT_REVISION_TAGS.has(wLocal(c))) return true; return false }
const xmlVariants = (text) => { const t = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'); return [...new Set([text, t, t.replaceAll('"', '&quot;').replaceAll("'", '&apos;')])] }
const percentDecoded = (text) => text.replace(/(?:%[0-9A-Fa-f]{2})+/g, r => { try { return decodeURIComponent(r) } catch { return r } })
const urlNeedle = (needle) => {
  const hex = b => b.toString(16).toUpperCase().padStart(2, '0').replace(/[A-F]/g, d => `[${d}${d.toLowerCase()}]`)
  return new RegExp([...needle].map(c => `(?:${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}|${[...Buffer.from(c, 'utf8')].map(b => `%${hex(b)}`).join('')})`).join(''), 'g')
}
const bytesContain = (data, needle) => {
  const hay = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  return [...xmlVariants(needle).map(v => Buffer.from(v, 'utf8')), Buffer.from(needle, 'utf16le')].some(f => hay.includes(f))
}

function* partValues(part, node, revisionDepth = 0) {
  for (const child of Array.from(node.childNodes || [])) {
    const type = child.nodeType
    if (type === 3 || type === 4 || type === 8) {
      const inRev = revisionDepth > 0
      yield { text: String(child.data ?? child.nodeValue ?? ''), where: `${type === 8 ? 'XML comment' : `text in <${node.nodeName}>`}${inRev ? ' (revision)' : ''}`, revision: inRev, set: inRev ? undefined : v => { child.data = v } }
    } else if (type === 7) {
      yield { text: String(child.data ?? ''), where: `processing instruction <?${child.nodeName}?>`, revision: false }
    } else if (type === 1) {
      for (const attr of Array.from(child.attributes || [])) {
        if (attr.namespaceURI === REDACT_XMLNS_NS || attr.name === 'xmlns' || attr.prefix === 'xmlns') continue
        const exact = REDACT_NUMERIC_TOKEN.test(attr.value), local = attr.localName || String(attr.name).split(':').pop()
        const structural = part === '[Content_Types].xml' || (part.endsWith('.rels') && !(local === 'Target' && child.getAttribute('TargetMode') === 'External'))
          || (exact && !((local === 'val' && wLocal(child) === 'docVar') || ['descr', 'title', 'name', 'tooltip', 'alt'].includes(local)))
        yield { text: attr.value, exact, revision: false, structural, where: `attribute ${attr.name} on <${child.nodeName}>`, set: structural ? undefined : v => child.setAttribute(attr.name, v) }
      }
      yield* partValues(part, child, revisionDepth + (REDACT_REVISION_TAGS.has(wLocal(child)) ? 1 : 0))
    }
  }
}

const holdsValue = (v, needle) => (v.exact ? (v.text === needle ? { where: v.where, kind: 'exact' } : undefined)
  : v.text.includes(needle) ? { where: v.where, kind: 'literal' }
    : percentDecoded(v.text).includes(needle) ? { where: `${v.where} (percent-encoded)`, kind: 'percent-encoded' } : undefined)

function paragraphEntries(paragraph) {
  const entries = []
  const visit = (el) => {
    for (const child of Array.from(el.childNodes || [])) {
      if (child.nodeType !== 1 || wLocal(child) === 'p') continue
      if (wLocal(child) === 't') {
        if (!insideRevision(child, paragraph)) for (const p of Array.from(child.childNodes || [])) if (p.nodeType === 3 || p.nodeType === 4) entries.push({ node: p, t: child })
        continue
      }
      visit(child)
    }
  }
  visit(paragraph)
  return entries
}

const entriesText = (entries) => entries.map(e => String(e.node.data ?? '')).join('')
const paragraphsOf = (doc) => Array.from(doc.getElementsByTagNameNS(REDACT_W_NS, 'p'))

function replaceRange(entries, start, end, replacement) {
  let offset = 0
  const hit = []
  for (const entry of entries) {
    const text = String(entry.node.data ?? ''), nStart = offset, nEnd = offset + text.length
    offset = nEnd
    if (nEnd > start && nStart < end) hit.push({ entry, text, nStart })
  }
  if (!hit.length) return
  const setData = (e, val) => { e.node.data = val; if (e.t?.setAttribute && (val === '' || /^\s|\s$|\s{2,}/.test(val))) { try { e.t.setAttribute('xml:space', 'preserve') } catch {} } }
  if (hit.length === 1) { setData(hit[0].entry, hit[0].text.slice(0, start - hit[0].nStart) + replacement + hit[0].text.slice(end - hit[0].nStart)); return }
  setData(hit[0].entry, hit[0].text.slice(0, start - hit[0].nStart) + replacement)
  for (let i = 1; i < hit.length - 1; i++) setData(hit[i].entry, '')
  const last = hit[hit.length - 1]
  setData(last.entry, last.text.slice(end - last.nStart))
}

function replaceInParagraph(paragraph, needle, replacement, range) {
  let count = 0, searchFrom = range ? range.start : 0
  for (;;) {
    const entries = paragraphEntries(paragraph), text = entriesText(entries)
    const limit = range ? Math.min(text.length, range.end) : text.length, at = text.indexOf(needle, searchFrom)
    if (at < 0 || at + needle.length > limit) break
    replaceRange(entries, at, at + needle.length, replacement)
    count += 1; searchFrom = at + replacement.length
    if (range) range.end += replacement.length - needle.length
  }
  return count
}

export function leafText(el, pieces = []) {
  const children = Array.from(el.childNodes || []), leaf = !children.some(c => c.nodeType === 1)
  for (const c of children) {
    if (c.nodeType === 1 && c.localName !== 'p') leafText(c, pieces)
    else if (leaf && (c.nodeType === 3 || c.nodeType === 4)) pieces.push(String(c.data ?? ''))
  }
  return pieces
}

function splitRunHits(node, needle, out = []) {
  const cnt = t => t.split(needle).length - 1
  for (const child of Array.from(node.childNodes || [])) {
    if (child.nodeType !== 1) continue
    if (child.localName === 'p') {
      const pieces = leafText(child)
      if (cnt(pieces.join('')) > pieces.reduce((n, p) => n + cnt(p), 0)) out.push(`text split across runs in <${child.nodeName}>`)
    }
    splitRunHits(child, needle, out)
  }
  return out
}

function crossParagraphHit(document, needle) {
  const paras = paragraphsOf(document)
  if (paras.length < 2) return null
  const texts = paras.map(p => leafText(p).join('')), inJoined = texts.join('').split(needle).length - 1
  if (!inJoined) return null
  const inParas = texts.reduce((n, t) => n + (t.split(needle).length - 1), 0)
  return inJoined > inParas ? { where: 'text split across paragraph boundary', count: inJoined - inParas } : null
}

export function countRevisionMarkers(parts) {
  const res = { count: 0, ins: 0, del: 0, moveFrom: 0, moveTo: 0, parts: {} }
  for (const [part, data] of Object.entries(parts)) {
    if (!REDACT_STORY_PART.test(part)) continue
    const doc = readXmlPart(data)
    if (!doc) continue
    const perPart = {}
    for (const tag of ['ins', 'del', 'moveFrom', 'moveTo']) {
      const n = doc.getElementsByTagNameNS(REDACT_W_NS, tag).length
      if (n > 0) { perPart[tag] = n; res[tag] += n; res.count += n }
    }
    if (Object.keys(perPart).length) res.parts[part] = perPart
  }
  return res
}

export function docxTrackingMode(bytes) {
  const data = unzipSync(Buffer.from(bytes))['word/settings.xml'], doc = data ? readXmlPart(data) : null
  if (!doc) return { trackRevisions: false, protected: false }
  const prot = doc.getElementsByTagNameNS(REDACT_W_NS, 'documentProtection')[0]
  const enf = prot ? String(prot.getAttributeNS(REDACT_W_NS, 'enforcement') ?? prot.getAttribute('w:enforcement') ?? prot.getAttribute('enforcement') ?? '') : ''
  return { trackRevisions: doc.getElementsByTagNameNS(REDACT_W_NS, 'trackRevisions').length > 0, protected: prot ? /^(1|true|on)$/i.test(enf) : false }
}

function resolveSelectionInfo(parts, selection) {
  if (!selection || typeof selection !== 'object') throw redactFail('redact_selection_empty', '未选中任何文字：请重新选择要脱敏的范围，或改用全文范围')
  const partName = typeof selection.part === 'string' && selection.part ? selection.part : 'word/document.xml'
  if (!parts[partName]) throw redactFail('redact_selection_empty', '选区指向的部件不存在：未执行任何删除')
  const selectedText = typeof selection.text === 'string' ? selection.text : ''
  if (!selectedText.trim()) throw redactFail('redact_selection_empty', '未选中任何文字（selection 为空）：拒绝脱敏，不悄悄扩到全文')
  const { start, end } = selection
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) throw redactFail('redact_selection_invalid', '选区范围无效：需为冻结的 start/end 整数')
  const doc = readXmlPart(parts[partName])
  if (!doc) throw redactFail('redact_document_unreadable', '选区所在部件不可读取（未静默当作未找到）')
  const paragraphs = paragraphsOf(doc)
  if (paragraphs.map(p => entriesText(paragraphEntries(p))).join('\n').slice(start, end) !== selectedText) {
    throw redactFail('redact_selection_changed', '选区已移动或文档内容已变化：拒绝按旧选区写入（不扩到全文）')
  }
  return { part: partName, start, end, document: doc, paragraphs }
}

function applyRedactToParts(parts, needles, scope, selectionInfo, replacementOf, found, partsCount) {
  let redacted = 0
  const targetParts = scope === 'selection' ? [selectionInfo.part] : Object.keys(parts).filter(n => REDACT_STORY_PART.test(n))
  for (const partName of targetParts) {
    if (!parts[partName]) continue
    const doc = selectionInfo?.part === partName ? selectionInfo.document : readXmlPart(parts[partName])
    if (!doc) continue
    const paragraphs = selectionInfo?.part === partName ? selectionInfo.paragraphs : paragraphsOf(doc)
    let partCount = 0
    if (scope === 'selection') {
      let cursor = 0
      for (const p of paragraphs) {
        const len = entriesText(paragraphEntries(p)).length, pStart = cursor, pEnd = cursor + len
        cursor = pEnd + 1
        const from = Math.max(selectionInfo.start, pStart), to = Math.min(selectionInfo.end, pEnd)
        if (to <= from) continue
        const range = { start: from - pStart, end: to - pStart }
        for (const needle of needles) { const r = replaceInParagraph(p, needle, replacementOf(needle), range); if (r > 0) { partCount += r; found.add(needle) } }
      }
    } else {
      for (const needle of needles) {
        const repl = replacementOf(needle)
        let r = 0
        for (const p of paragraphs) r += replaceInParagraph(p, needle, repl, null)
        if (r > 0) { partCount += r; found.add(needle) }
      }
    }
    if (partCount > 0) { parts[partName] = strToU8(serializeXml(doc)); partsCount[partName] = partCount; redacted += partCount }
  }
  return redacted
}

export function redactValues(bytes, values, opts = {}) {
  const input = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? [])
  if (!input.length) throw redactFail('redact_invalid_docx', 'DOCX 字节无效')
  const needles = normalizeRedactValues(values)
  if (!needles.length) throw redactFail('redact_values_required', '请提供至少一个待删除敏感值')
  const mode = opts.mode === 'blackbar' ? 'blackbar' : 'true-delete', scope = opts.scope === 'selection' ? 'selection' : 'document'
  const marker = typeof opts.marker === 'string' && opts.marker !== '' ? opts.marker : (mode === 'blackbar' ? null : REDACT_MARKER)
  let parts
  try { parts = unzipSync(input) } catch { throw redactFail('redact_invalid_docx', 'DOCX 包无法解压（不是有效 OOXML）') }
  const settingsData = parts['word/settings.xml'], settings = settingsData ? readXmlPart(settingsData) : null
  if (settingsData && !settings) throw redactFail('redact_document_unreadable', '文档设置部件不可读取（未静默当作未找到）')
  const priorTracking = Boolean(settings && settings.getElementsByTagNameNS(REDACT_W_NS, 'trackRevisions').length > 0)
  const prot = settings ? settings.getElementsByTagNameNS(REDACT_W_NS, 'documentProtection')[0] : null
  if (prot && /^(1|true|on)$/i.test(String(prot.getAttributeNS(REDACT_W_NS, 'enforcement') ?? prot.getAttribute('w:enforcement') ?? prot.getAttribute('enforcement') ?? ''))) {
    throw redactFail('redact_document_protected', '文书处于保护/只读状态（Restrict Editing）：拒绝真删除脱敏，不记为未找到', 409)
  }
  const removedTracking = [], partsCount = {}, found = new Set()
  const result = { redacted: 0, notFound: [], parts: partsCount, mode, scope, tracking: { prior: priorTracking, restored: false } }
  let thrown = null
  try {
    if (settings && priorTracking) {
      for (const node of Array.from(settings.getElementsByTagNameNS(REDACT_W_NS, 'trackRevisions'))) {
        if (!node.parentNode) continue
        removedTracking.push({ parent: node.parentNode, index: Array.prototype.indexOf.call(node.parentNode.childNodes, node), node })
        node.parentNode.removeChild(node)
      }
      parts['word/settings.xml'] = strToU8(serializeXml(settings))
    }
    const selectionInfo = scope === 'selection' ? resolveSelectionInfo(parts, opts.selection) : null
    result.redacted = applyRedactToParts(parts, needles, scope, selectionInfo, n => marker ?? barFor(n), found, partsCount)
  } catch (error) { thrown = error; throw error }
  finally {
    if (settings && priorTracking && removedTracking.length) {
      for (const saved of removedTracking.reverse()) { try { saved.parent.insertBefore(saved.node, saved.parent.childNodes[saved.index] ?? null) } catch {} }
      parts['word/settings.xml'] = strToU8(serializeXml(settings))
    }
    result.tracking.restored = true
    if (thrown && typeof thrown === 'object') { thrown.trackingPrior = priorTracking; thrown.trackingRestored = true }
  }
  result.notFound = needles.filter(n => !found.has(n)); result.bytes = redactZip(parts)
  return result
}

export function scrubDocxPackage(bytes, needle, label = REDACT_MARKER) {
  const value = typeof needle === 'string' ? needle.trim() : '', parts = unzipSync(Buffer.from(bytes)), hits = {}
  if (!value) return { bytes: redactZip(parts), hits }
  const pattern = urlNeedle(value)
  for (const [name, data] of Object.entries(parts)) {
    const doc = readXmlPart(data)
    if (!doc) continue
    let count = 0
    for (const entry of partValues(name, doc)) {
      if (!entry.set || !holdsValue(entry, value)) continue
      const next = entry.text.replace(pattern, copy => { count += 1; return copy === value ? label : encodeURIComponent(label) })
      if (next !== entry.text) entry.set(next)
    }
    if (count > 0) { parts[name] = strToU8(serializeXml(doc)); hits[name] = count }
  }
  return { bytes: redactZip(parts), hits }
}

export function collectPartResiduals(bytes, values) {
  const needles = normalizeRedactValues(values), parts = unzipSync(Buffer.from(bytes)), counts = {}, hits = [], opaqueParts = []
  let scannedParts = 0
  for (const [part, data] of Object.entries(parts)) {
    if (part.endsWith('/')) continue
    scannedParts += 1
    const doc = readXmlPart(data)
    if (!doc) {
      if (needles.some(n => bytesContain(data, n))) { counts[part] = (counts[part] || 0) + 1; hits.push({ part, where: 'literal bytes in a part the scan cannot parse', reason: 'binary_residue' }) }
      else opaqueParts.push(part)
      continue
    }
    let partCount = 0
    const seen = new Set()
    const note = (where, reason, n = 1) => { partCount += n; const k = `${reason}|${where}`; if (!seen.has(k)) { seen.add(k); hits.push({ part, where, reason }) } }
    for (const entry of partValues(part, doc)) {
      for (const needle of needles) {
        const held = holdsValue(entry, needle)
        if (!held) continue
        const reason = entry.revision ? 'revision_residue' : entry.structural ? (part.endsWith('.rels') ? 'unsafe_relationship_attribute' : 'unsafe_structural_attribute') : held.kind === 'percent-encoded' ? 'percent_encoded_residue' : 'text_or_attribute_residue'
        note(held.where, reason, held.kind === 'exact' ? 1 : Math.max(1, entry.text.split(needle).length - 1))
        break
      }
    }
    for (const needle of needles) {
      for (const where of splitRunHits(doc, needle)) note(where, 'split_run_residue')
      const cross = crossParagraphHit(doc, needle)
      if (cross) note(cross.where, 'cross_paragraph_residue', cross.count)
    }
    if (partCount > 0) counts[part] = (counts[part] || 0) + partCount
  }
  return { parts: counts, hits, opaqueParts, complete: hits.length === 0, scannedParts }
}

export { cleanCopy } from './meta-redact-copy.js'
