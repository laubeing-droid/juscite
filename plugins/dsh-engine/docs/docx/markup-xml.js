// OOXML 批注/修订 XML 直写辅助（由 markup.js 调用；依赖 @xmldom/xmldom + fflate）。
import { DOMParser, XMLSerializer } from '@xmldom/xmldom'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { commentReferences } from '../upstream/ooxml-redline/docx-markup.js'

const MARKUP_W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const MARKUP_W14 = 'http://schemas.microsoft.com/office/word/2010/wordml'
const MARKUP_W15 = 'http://schemas.microsoft.com/office/word/2015/wordml'
const COMMENTS_PART = 'word/comments.xml'
const COMMENTS_EXTENDED_PART = 'word/commentsExtended.xml'
const PKG_RELS_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'

export const RATIONALE_FORBIDDEN_SCOPES = new Set(['header', 'footer', 'footnote', 'endnote', 'comment'])
export const RATIONALE_SCOPE_LABELS = { header: '页眉', footer: '页脚', footnote: '脚注', endnote: '尾注', comment: '批注' }

const parseXmlPart = text => {
  const bail = () => { throw new Error('invalid_docx_xml') }
  return new DOMParser({ errorHandler: { warning: bail, error: bail, fatalError: bail } }).parseFromString(text, 'application/xml')
}
const serializeXmlPart = doc => new XMLSerializer().serializeToString(doc)
const rezipParts = parts => zipSync(parts, { mtime: new Date(1980, 0, 1) })

const revisionElementText = element => {
  const read = node => {
    const name = node.namespaceURI === MARKUP_W ? node.localName : ''
    if (name === 't' || name === 'delText') return node.textContent ?? ''
    return Array.from(node.childNodes).filter(child => child.nodeType === 1).map(read).join('')
  }
  return read(element)
}

function locateRevisionElement(documentDoc, kind, author, text) {
  const tag = kind === 'delete' ? 'del' : kind === 'insert' ? 'ins' : null
  if (!tag) return { doc: documentDoc, status: 'unsupported_kind', matches: [] }
  const wanted = String(text ?? '').trim()
  const matches = wanted === '' ? [] : Array.from(documentDoc.getElementsByTagNameNS(MARKUP_W, tag))
    .filter(el => (el.getAttributeNS(MARKUP_W, 'author') ?? '') === String(author ?? '') && revisionElementText(el).trim() === wanted)
  return { doc: documentDoc, status: matches.length === 1 ? 'found' : matches.length === 0 ? 'not_found' : 'ambiguous', matches }
}

export function maxCommentId(bytes) {
  const parts = unzipSync(bytes), ids = []
  for (const [name, content] of Object.entries(parts)) {
    if (!name.startsWith('word/') || !name.endsWith('.xml')) continue
    let doc
    try { doc = parseXmlPart(strFromU8(content)) } catch { continue }
    if (name === COMMENTS_PART) for (const n of Array.from(doc.getElementsByTagNameNS(MARKUP_W, 'comment'))) ids.push(Number(n.getAttributeNS(MARKUP_W, 'id') ?? NaN))
    for (const tag of ['commentReference', 'commentRangeStart', 'commentRangeEnd']) {
      for (const n of Array.from(doc.getElementsByTagNameNS(MARKUP_W, tag))) ids.push(Number(n.getAttributeNS(MARKUP_W, 'id') ?? NaN))
    }
  }
  return ids.reduce((best, id) => (Number.isSafeInteger(id) && id > best ? id : best), 0)
}

function ensureCommentPackagePart(parts, { part, rootXml, relPrefix, relType, target, contentType }) {
  if (parts[part]) return
  parts[part] = strToU8(rootXml)
  const relsKey = 'word/_rels/document.xml.rels'
  const relsDoc = parseXmlPart(strFromU8(parts[relsKey] ?? strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${PKG_RELS_NS}"/>`)))
  const used = new Set(Array.from(relsDoc.getElementsByTagNameNS(PKG_RELS_NS, 'Relationship')).map(n => n.getAttribute('Id') ?? ''))
  let relId = `${relPrefix}1`
  for (let n = 1; used.has(relId); n++) relId = `${relPrefix}${n + 1}`
  const rel = relsDoc.createElementNS(PKG_RELS_NS, 'Relationship')
  rel.setAttribute('Id', relId); rel.setAttribute('Type', relType); rel.setAttribute('Target', target)
  relsDoc.documentElement.appendChild(rel)
  parts[relsKey] = strToU8(serializeXmlPart(relsDoc))
  if (parts['[Content_Types].xml']) {
    const typesDoc = parseXmlPart(strFromU8(parts['[Content_Types].xml']))
    const override = typesDoc.createElement('Override')
    override.setAttribute('PartName', '/' + part); override.setAttribute('ContentType', contentType)
    typesDoc.documentElement.appendChild(override)
    parts['[Content_Types].xml'] = strToU8(serializeXmlPart(typesDoc))
  }
}

const ensureCommentsPart = parts => ensureCommentPackagePart(parts, {
  part: COMMENTS_PART, rootXml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments xmlns:w="${MARKUP_W}"/>`,
  relPrefix: 'rIdJusciteComments', relType: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments',
  target: 'comments.xml', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml',
})

const ensureCommentsExtendedPart = parts => ensureCommentPackagePart(parts, {
  part: COMMENTS_EXTENDED_PART, rootXml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w15:commentsEx xmlns:w15="${MARKUP_W15}"/>`,
  relPrefix: 'rIdJusciteCommentsEx', relType: 'http://schemas.microsoft.com/office/2011/relationships/commentsExtended',
  target: 'commentsExtended.xml', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.commentsExtended+xml',
})

function commentParaId(parts, commentId) {
  if (!parts[COMMENTS_PART]) throw new Error('该文档没有批注部件')
  const commentsDoc = parseXmlPart(strFromU8(parts[COMMENTS_PART]))
  const entry = Array.from(commentsDoc.getElementsByTagNameNS(MARKUP_W, 'comment')).find(n => (n.getAttributeNS(MARKUP_W, 'id') ?? '') === String(commentId))
  if (!entry) throw new Error('该批注已不在 comments.xml 中')
  const firstParagraph = Array.from(entry.getElementsByTagNameNS(MARKUP_W, 'p'))[0]
  const paraId = firstParagraph ? (firstParagraph.getAttributeNS(MARKUP_W14, 'paraId') ?? '') : ''
  if (!paraId) throw new Error('该批注缺少段落标识（w14:paraId），无法写解决状态：请在 Word 中人工处理')
  return paraId
}

export function insertRationaleComment({ bytes, target, commentId, author, initials, date, rationale }) {
  const parts = unzipSync(bytes)
  if (!parts['word/document.xml']) throw new Error('invalid_docx_package')
  const documentDoc = parseXmlPart(strFromU8(parts['word/document.xml']))
  const { status, matches } = locateRevisionElement(documentDoc, target.kind, target.author, target.text)
  if (status === 'unsupported_kind') throw new Error('该修订类型不承载可锚定文字单元（格式/属性类），理由无法落批注')
  if (status === 'not_found') throw new Error('未能定位目标修订单元：清单与原文已不一致，请刷新后重试')
  if (status === 'ambiguous') throw new Error(`同文修订出现 ${matches.length} 处，未唯一定位（不选首项）`)
  const el = matches[0]
  const start = documentDoc.createElementNS(MARKUP_W, 'w:commentRangeStart')
  start.setAttributeNS(MARKUP_W, 'w:id', String(commentId))
  el.parentNode.insertBefore(start, el)
  const end = documentDoc.createElementNS(MARKUP_W, 'w:commentRangeEnd')
  end.setAttributeNS(MARKUP_W, 'w:id', String(commentId))
  el.parentNode.insertBefore(end, el.nextSibling)
  const refRun = documentDoc.createElementNS(MARKUP_W, 'w:r')
  const ref = documentDoc.createElementNS(MARKUP_W, 'w:commentReference')
  ref.setAttributeNS(MARKUP_W, 'w:id', String(commentId))
  refRun.appendChild(ref)
  el.parentNode.insertBefore(refRun, end.nextSibling)
  ensureCommentsPart(parts)
  const commentsDoc = parseXmlPart(strFromU8(parts[COMMENTS_PART]))
  const entry = commentsDoc.createElementNS(MARKUP_W, 'w:comment')
  entry.setAttributeNS(MARKUP_W, 'w:id', String(commentId))
  entry.setAttributeNS(MARKUP_W, 'w:author', String(author))
  entry.setAttributeNS(MARKUP_W, 'w:date', String(date))
  entry.setAttributeNS(MARKUP_W, 'w:initials', String(initials))
  const p = commentsDoc.createElementNS(MARKUP_W, 'w:p'), r = commentsDoc.createElementNS(MARKUP_W, 'w:r'), t = commentsDoc.createElementNS(MARKUP_W, 'w:t')
  t.appendChild(commentsDoc.createTextNode(rationale)); r.appendChild(t); p.appendChild(r); entry.appendChild(p)
  commentsDoc.documentElement.appendChild(entry)
  parts[COMMENTS_PART] = strToU8(serializeXmlPart(commentsDoc))
  parts['word/document.xml'] = strToU8(serializeXmlPart(documentDoc))
  return rezipParts(parts)
}

export function setCommentResolved({ bytes, commentId, resolved }) {
  const parts = unzipSync(bytes), paraId = commentParaId(parts, commentId)
  ensureCommentsExtendedPart(parts)
  const exDoc = parseXmlPart(strFromU8(parts[COMMENTS_EXTENDED_PART]))
  let ex = Array.from(exDoc.getElementsByTagNameNS(MARKUP_W15, 'commentEx')).find(n => (n.getAttributeNS(MARKUP_W15, 'paraId') ?? '') === paraId)
  if (!ex) {
    ex = exDoc.createElementNS(MARKUP_W15, 'w15:commentEx')
    ex.setAttributeNS(MARKUP_W15, 'w15:paraId', paraId)
    exDoc.documentElement.appendChild(ex)
  }
  if (resolved) ex.setAttributeNS(MARKUP_W15, 'w15:done', '1')
  else ex.removeAttributeNS(MARKUP_W15, 'done')
  parts[COMMENTS_EXTENDED_PART] = strToU8(serializeXmlPart(exDoc))
  return { bytes: rezipParts(parts), paraId }
}

export function resolvedStateOf(bytes, paraId) {
  const part = unzipSync(bytes)[COMMENTS_EXTENDED_PART]
  if (!part) return null
  const ex = Array.from(parseXmlPart(strFromU8(part)).getElementsByTagNameNS(MARKUP_W15, 'commentEx')).find(n => (n.getAttributeNS(MARKUP_W15, 'paraId') ?? '') === paraId)
  return ex ? (ex.getAttributeNS(MARKUP_W15, 'done') ?? '') === '1' : null
}

export function commentDoneFlag(bytes, commentId) {
  const parts = unzipSync(bytes)
  if (!parts[COMMENTS_EXTENDED_PART] || !parts[COMMENTS_PART]) return false
  let paraId
  try { paraId = commentParaId(parts, commentId) } catch { return false }
  const ex = Array.from(parseXmlPart(strFromU8(parts[COMMENTS_EXTENDED_PART])).getElementsByTagNameNS(MARKUP_W15, 'commentEx')).find(n => (n.getAttributeNS(MARKUP_W15, 'paraId') ?? '') === paraId)
  return Boolean(ex) && (ex.getAttributeNS(MARKUP_W15, 'done') ?? '') === '1'
}

export function documentProtectionOf(bytes) {
  const settings = unzipSync(bytes)['word/settings.xml']
  if (!settings) return null
  let doc
  try { doc = parseXmlPart(strFromU8(settings)) } catch { return null }
  const node = Array.from(doc.getElementsByTagNameNS(MARKUP_W, 'documentProtection'))[0]
  const edit = node ? (node.getAttributeNS(MARKUP_W, 'edit') ?? '') : ''
  if (!edit || edit === 'none') return null
  const labels = { readOnly: '只读', forms: '仅表单', comments: '仅批注', trackedChanges: '仅修订' }
  return { kind: 'protected', reason: '文书已设置保护：' + (labels[edit] || edit) }
}

export function deleteBodyCommentCopies(bytes) {
  const parts = unzipSync(bytes)
  if (!parts['word/document.xml']) throw new Error('invalid_docx_package')
  const documentDoc = parseXmlPart(strFromU8(parts['word/document.xml']))
  const collectIds = tag => Array.from(documentDoc.getElementsByTagNameNS(MARKUP_W, tag)).map(n => n.getAttributeNS(MARKUP_W, 'id') ?? '').filter(id => /^\d+$/.test(id))
  const removed = [...new Set([...collectIds('commentRangeStart'), ...collectIds('commentRangeEnd'), ...collectIds('commentReference')])]
  if (!removed.length) return { bytes, removed: [], clean: true, leftover: [] }
  for (const tag of ['commentRangeStart', 'commentRangeEnd']) {
    for (const n of Array.from(documentDoc.getElementsByTagNameNS(MARKUP_W, tag))) {
      if (removed.includes(n.getAttributeNS(MARKUP_W, 'id') ?? '')) n.parentNode.removeChild(n)
    }
  }
  for (const n of Array.from(documentDoc.getElementsByTagNameNS(MARKUP_W, 'commentReference'))) {
    if (!removed.includes(n.getAttributeNS(MARKUP_W, 'id') ?? '')) continue
    const run = n.parentNode
    run.removeChild(n)
    if (!Array.from(run.childNodes).some(c => c.nodeType === 1)) run.parentNode?.removeChild(run)
  }
  parts['word/document.xml'] = strToU8(serializeXmlPart(documentDoc))
  const stillReferenced = new Set(commentReferences(rezipParts(parts)))
  if (parts[COMMENTS_PART]) {
    const commentsDoc = parseXmlPart(strFromU8(parts[COMMENTS_PART])), droppedParaIds = new Set()
    for (const n of Array.from(commentsDoc.getElementsByTagNameNS(MARKUP_W, 'comment'))) {
      const id = n.getAttributeNS(MARKUP_W, 'id') ?? ''
      if (removed.includes(id) && !stillReferenced.has(Number(id))) {
        const p = Array.from(n.getElementsByTagNameNS(MARKUP_W, 'p'))[0]
        const paraId = p ? (p.getAttributeNS(MARKUP_W14, 'paraId') ?? '') : ''
        if (paraId) droppedParaIds.add(paraId)
        n.parentNode.removeChild(n)
      }
    }
    parts[COMMENTS_PART] = strToU8(serializeXmlPart(commentsDoc))
    if (droppedParaIds.size && parts[COMMENTS_EXTENDED_PART]) {
      const exDoc = parseXmlPart(strFromU8(parts[COMMENTS_EXTENDED_PART]))
      for (const n of Array.from(exDoc.getElementsByTagNameNS(MARKUP_W15, 'commentEx'))) {
        if (droppedParaIds.has(n.getAttributeNS(MARKUP_W15, 'paraId') ?? '')) n.parentNode.removeChild(n)
      }
      parts[COMMENTS_EXTENDED_PART] = strToU8(serializeXmlPart(exDoc))
    }
  }
  const leftover = removed.filter(id => collectIds('commentRangeStart').includes(id) || collectIds('commentRangeEnd').includes(id) || collectIds('commentReference').includes(id))
  return { bytes: rezipParts(parts), removed, clean: leftover.length === 0, leftover }
}
