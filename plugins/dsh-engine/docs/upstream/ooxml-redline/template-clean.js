/**
 * ooxml-redline 模板净化闭包（P02-W52 / A0109）。
 *
 * 来源：ooxml-redline（GPL-3.0 — 许可原文见本目录 LICENSE.txt，**不得重新标注为 MIT**）
 *   原文件：services/ingest/src/template-drafts.ts:360-548
 *   改了什么：TS→JS 类型擦除，独立导出 TemplateDraftError / cleanTemplateCopy /
 *     cleanFields / cleanChangedLinks；依赖现 docs 包的 @xmldom/xmldom 与 fflate；
 *     不复制 Docxodus writer 与 Hono/Bun 路由。
 */
import path from 'node:path'
import { DOMParser, XMLSerializer } from '@xmldom/xmldom'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

const WORD = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const RELATIONSHIP = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const DRAWING = 'http://schemas.openxmlformats.org/drawingml/2006/main'

export class TemplateDraftError extends Error {
  /**
   * @param {string} message
   * @param {400 | 404 | 409 | 422} status
   * @param {string} [code]
   */
  constructor(message, status = 422, code = 'template_draft_error') {
    super(message)
    this.status = status
    this.docsStatus = status
    this.code = code
  }
}

export function readXml(bytes) {
  const fail = () => { throw new Error('invalid XML') }
  return new DOMParser({ errorHandler: { warning: fail, error: fail, fatalError: fail } }).parseFromString(strFromU8(bytes), 'application/xml')
}

// Comments and package properties can retain client data outside the visible
// body. Remove them from the proposal only. Bound data, live content and embedded
// documents require a deliberate clean Word copy rather than a lossy conversion.
export function cleanTemplateCopy(source) {
  const inputBytes = source instanceof Uint8Array ? source : new Uint8Array(source)
  let parts
  try {
    parts = unzipSync(inputBytes)
  } catch {
    throw new TemplateDraftError('The selected file is not a readable Word document.', 422, 'invalid_docx')
  }
  if (!parts['word/document.xml']) {
    throw new TemplateDraftError('The selected file is not a readable Word document.', 422, 'missing_document_xml')
  }
  const removed = new Set()
  const notes = []
  const documents = new Map()
  for (const [name, bytes] of Object.entries(parts)) {
    if (/(?:^|\/)(?:vbaProject\.bin|vbaData\.xml)|^word\/(?:embeddings|activeX)\/|^customUI\//i.test(name)) {
      throw new TemplateDraftError(
        'This document contains macros or embedded content. Save a Word copy without macros, embedded files or controls before creating a template.',
        422,
        'unsupported_macro_or_embedded',
      )
    }
    if (name.endsWith('.xml') || name.endsWith('.rels')) {
      let document
      try {
        document = readXml(bytes)
      } catch {
        throw new TemplateDraftError(
          'The selected Word document contains unreadable XML. Save a clean Word copy and try again.',
          422,
          'invalid_xml',
        )
      }
      documents.set(name, document)
      const elements = Array.from(document.getElementsByTagName('*'))
      if (elements.some((element) => element.namespaceURI === WORD && element.localName === 'numberingChange')) {
        throw new TemplateDraftError(
          'This document has tracked numbering changes. Accept or reject them in Word before creating a reusable template.',
          422,
          'tracked_numbering_change',
        )
      }
      if (elements.some((element) => ['dataBinding', 'altChunk', 'subDoc', 'mailMerge', 'OLEObject', 'object', 'control', 'docPartObj', 'docPartList'].includes(element.localName))) {
        throw new TemplateDraftError(
          'This document contains linked, bound or embedded content. Save a self-contained Word copy before creating a template.',
          422,
          'bound_or_linked_content',
        )
      }
      if (elements.some((element) => element.namespaceURI === WORD &&
        (['ins', 'del', 'delText', 'moveFrom', 'moveTo', 'cellIns', 'cellDel', 'cellMerge', 'numberingChange'].includes(element.localName) ||
          /(?:PrChange|move(?:From|To)Range(?:Start|End))$/.test(element.localName)))) {
        throw new TemplateDraftError(
          "Resolve the document's tracked changes in Word or doc.haus before creating a reusable template.",
          422,
          'tracked_revisions_present',
        )
      }
    }
    if (/^docProps\//i.test(name) || /^customXml\//i.test(name) || /^word\/glossary\//i.test(name) || /^word\/(?:comments[^/]*|people)\.xml$/i.test(name)) {
      removed.add(name)
    }
  }
  if ([...removed].some((name) => /^docProps\//i.test(name))) notes.push('Removed document properties from the proposed template.')
  if ([...removed].some((name) => /^customXml\//i.test(name))) notes.push('Removed unbound custom XML data from the proposed template.')
  if ([...removed].some((name) => /^word\/glossary\//i.test(name))) notes.push('Removed unused Word building blocks from the proposed template.')
  if ([...removed].some((name) => /^word\/(?:comments[^/]*|people)\.xml$/i.test(name))) notes.push('Removed comments and review authors from the proposed template.')
  for (const name of [...removed]) {
    const rels = path.posix.join(path.posix.dirname(name), '_rels', `${path.posix.basename(name)}.rels`)
    if (parts[rels]) removed.add(rels)
  }
  for (const name of removed) delete parts[name]
  const bookmarks = new Map()
  for (const [name, document] of documents) {
    if (!removed.has(name)) {
      for (const element of Array.from(document.getElementsByTagNameNS(WORD, 'bookmarkStart'))) {
        const bname = element.getAttributeNS(WORD, 'name')
        if (bname && !bookmarks.has(bname)) bookmarks.set(bname, `TemplateBookmark${bookmarks.size + 1}`)
      }
    }
  }
  let removedDescriptors = false
  for (const [name, document] of documents) {
    if (removed.has(name)) continue
    let changed = cleanFields(document, bookmarks)
    for (const element of Array.from(document.getElementsByTagName('*'))) {
      const commentMarker = element.namespaceURI === WORD && ['commentRangeStart', 'commentRangeEnd', 'commentReference', 'docVars', 'attachedTemplate', 'alias', 'tag'].includes(element.localName)
      const removedType = element.localName === 'Override' && removed.has((element.getAttribute('PartName') ?? '').replace(/^\//, ''))
      const target = element.getAttribute('Target') ?? ''
      const owner = name === '_rels/.rels' ? '' : path.posix.dirname(path.posix.dirname(name))
      const targetPart = target.startsWith('/') ? target.slice(1) : path.posix.normalize(path.posix.join(owner, target))
      const linkedRemoved = element.localName === 'Relationship' && (removed.has(targetPart) || /\/attachedTemplate$/.test(element.getAttribute('Type') ?? ''))
      if (element.localName === 'Relationship' && element.getAttribute('TargetMode') === 'External' &&
        !/\/(?:hyperlink|attachedTemplate)$/.test(element.getAttribute('Type') ?? '')) {
        throw new TemplateDraftError(
          'This document links to external content. Save a self-contained Word copy before creating a template.',
          422,
          'external_relationship_rejected',
        )
      }
      if (commentMarker || removedType || linkedRemoved) {
        element.parentNode?.removeChild(element)
        changed = true
        removedDescriptors ||= commentMarker
      }
      if (['docPr', 'cNvPr'].includes(element.localName)) {
        for (const attribute of ['name', 'descr', 'title']) {
          if (element.hasAttribute(attribute)) {
            if (attribute === 'name') element.setAttribute(attribute, 'Template image')
            else element.removeAttribute(attribute)
            changed = removedDescriptors = true
          }
        }
      } else {
        for (const attribute of ['alt', 'title']) {
          if (element.hasAttribute(attribute)) {
            element.removeAttribute(attribute)
            changed = removedDescriptors = true
          }
        }
      }
    }
    const removeXmlComments = (node) => {
      for (const child of Array.from(node.childNodes ?? [])) {
        if (child.nodeType === child.COMMENT_NODE) {
          node.removeChild(child)
          changed = true
        } else {
          removeXmlComments(child)
        }
      }
    }
    removeXmlComments(document)
    if (changed) parts[name] = strToU8(new XMLSerializer().serializeToString(document))
  }
  if (bookmarks.size) notes.push('Generalised internal bookmark names while preserving their cross-references.')
  if (removedDescriptors) notes.push('Removed review markers, content-control labels and image description metadata; review image accessibility descriptions before reuse.')
  notes.push('Review the proposed wording, headers, footers, links and images for remaining client details before saving.')
  return {
    bytes: zipSync(parts),
    notes,
    removedParts: [...removed].sort(),
    generalizedBookmarks: Object.fromEntries(bookmarks),
    visibleNamesPendingReview: true,
  }
}

// Page numbers and bookmark references remain functional. Other live fields can
// conceal client values or reintroduce them on refresh, so ask for an unlinked
// Word copy instead of presenting a misleadingly clean template.
export function cleanFields(document, bookmarks) {
  let changed = false
  const unsupported = () => {
    throw new TemplateDraftError(
      'This document contains a live or unsupported Word field. In Word, unlink fields other than page numbers, bookmark cross-references and ordinary tables of contents, then try the clean copy.',
      422,
      'unsupported_live_field',
    )
  }
  const instruction = (original) => {
    const plain = original.replace(/\s+\\\*\s+(?:MERGEFORMAT|CHARFORMAT|Arabic|Roman|Alphabetic)\b/gi, '')
    if (/^\s*(?:PAGE|NUMPAGES|SECTION|SECTIONPAGES)\s*$/i.test(plain)) return original
    if (/^\s*TOC(?:\s+\\[hzu]|\s+\\o\s+"[1-9]-[1-9]")*\s*$/i.test(plain)) return original
    const reference = /^\s*(?:REF|PAGEREF|NOTEREF)\s+(?:"([^"]+)"|([^\s\\]+))((?:\s+\\[fhlnprtuw])*)\s*$/i.exec(plain)
    const bookmark = reference && bookmarks.get(reference[1] ?? reference[2])
    if (!bookmark) return unsupported()
    return original.replace(/^(\s*(?:REF|PAGEREF|NOTEREF)\s+)(?:"[^"]+"|[^\s\\]+)/i, `$1${bookmark}`)
  }
  const fields = []
  const finish = (field) => {
    if (field.complete) return
    const original = field.nodes.map((node) => node.textContent ?? '').join('')
    const clean = instruction(original)
    if (original !== clean) {
      field.nodes.forEach((node, index) => { node.textContent = index === 0 ? clean : '' })
      changed = true
    }
    field.complete = true
  }
  for (const element of Array.from(document.getElementsByTagName('*'))) {
    if (element.namespaceURI !== WORD) continue
    if (element.localName === 'bookmarkStart') {
      const bname = element.getAttributeNS(WORD, 'name')
      if (bname && bookmarks.has(bname)) {
        element.setAttributeNS(WORD, `${element.prefix ?? 'w'}:name`, bookmarks.get(bname))
        changed = true
      }
    }
    if (element.localName === 'hyperlink' && element.hasAttributeNS(WORD, 'anchor')) {
      const aname = element.getAttributeNS(WORD, 'anchor')
      if (aname && bookmarks.has(aname)) {
        element.setAttributeNS(WORD, `${element.prefix ?? 'w'}:anchor`, bookmarks.get(aname))
        changed = true
      } else {
        unsupported()
      }
    }
    if (element.localName === 'fldSimple') {
      const original = element.getAttributeNS(WORD, 'instr') ?? ''
      const clean = instruction(original)
      if (original !== clean) {
        element.setAttributeNS(WORD, `${element.prefix ?? 'w'}:instr`, clean)
        changed = true
      }
    }
    if (element.localName === 'fldChar') {
      const type = element.getAttributeNS(WORD, 'fldCharType')
      if (type === 'begin') fields.push({ nodes: [], complete: false })
      else if (type === 'separate') {
        if (!fields.length) unsupported()
        finish(fields.at(-1))
      } else if (type === 'end') {
        if (!fields.length) unsupported()
        finish(fields.pop())
      }
    }
    if (element.localName === 'instrText') {
      const field = fields.at(-1)
      if (!field || field.complete) unsupported()
      field.nodes.push(element)
    }
  }
  if (fields.length) unsupported()
  return changed
}

export function cleanChangedLinks(bytes, edits = []) {
  const inputBytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const parts = unzipSync(inputBytes)
  const needles = edits.filter((edit) => edit.before_quote !== edit.replacement).map((edit) => edit.before_quote).filter(Boolean)
  let removed = 0
  for (const [part, raw] of Object.entries(parts)) {
    if (!part.endsWith('.rels')) continue
    const document = readXml(raw)
    const ids = new Set()
    for (const element of Array.from(document.getElementsByTagName('*'))) {
      if (element.localName !== 'Relationship' || !/\/hyperlink$/.test(element.getAttribute('Type') ?? '')) continue
      const target = element.getAttribute('Target') ?? ''
      const decoded = target.replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
        try { return decodeURIComponent(run) } catch { return run }
      })
      if (!needles.some((needle) => target.includes(needle) || decoded.includes(needle))) continue
      ids.add(element.getAttribute('Id') ?? '')
      element.parentNode?.removeChild(element)
      removed += 1
    }
    if (!ids.size) continue
    parts[part] = strToU8(new XMLSerializer().serializeToString(document))
    const owner = path.posix.join(path.posix.dirname(path.posix.dirname(part)), path.posix.basename(part, '.rels'))
    if (!parts[owner]) throw new Error('missing_hyperlink_owner')
    const content = readXml(parts[owner])
    for (const hyperlink of Array.from(content.getElementsByTagNameNS(WORD, 'hyperlink'))) {
      if (!ids.has(hyperlink.getAttributeNS(RELATIONSHIP, 'id') ?? '')) continue
      const parent = hyperlink.parentNode
      while (hyperlink.firstChild) parent.insertBefore(hyperlink.firstChild, hyperlink)
      parent.removeChild(hyperlink)
    }
    for (const kind of ['hlinkClick', 'hlinkHover']) {
      for (const hyperlink of Array.from(content.getElementsByTagNameNS(DRAWING, kind))) {
        if (ids.has(hyperlink.getAttributeNS(RELATIONSHIP, 'id') ?? '')) hyperlink.parentNode?.removeChild(hyperlink)
      }
    }
    parts[owner] = strToU8(new XMLSerializer().serializeToString(content))
  }
  return {
    bytes: removed ? zipSync(parts) : inputBytes,
    notes: removed ? [`Removed ${removed} hyperlink target(s) containing replaced source text; add any required links when drafting.`] : [],
    removedCount: removed,
  }
}
