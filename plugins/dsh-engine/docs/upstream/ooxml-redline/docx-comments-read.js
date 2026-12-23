// 按记录卡 A0112 take 只取
// reader 所需完整函数（readDocxComments/acceptedParagraphs 与其原 reader
// helpers）；非 reader 的 writer/REF helper（preserveDocxComments、
// exportDocxComments、withoutCarriedComments、sameXml、liveReferenceControls）
// 不引入。TS 类型剥离为 ESM JS，读取算法与字段不变。
import path from "node:path"
import { DOMParser } from "@xmldom/xmldom"
import { strFromU8, unzipSync } from "fflate"

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
const R = "http://schemas.openxmlformats.org/package/2006/relationships"
const COMMENT_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments"
const BODY = "word/document.xml"
const RELS = "word/_rels/document.xml.rels"

/** Read native comment text separately from current body text. Anchor records
 * identify paragraphs containing range markers, not the exact commented span.
 * paragraph_index is an accepted-text ordinal and, with the accepted text and
 * PIDs, describes the accepted paragraph (joined across deleted paragraph
 * marks); a marker in a deletion-only paragraph has no ordinal and keeps that
 * paragraph's PIDs. xml_paragraph_index includes empty/deleted paragraphs.
 * PIDs and ordinals belong to this artifact only. */
export function readDocxComments(bytes) {
  const parts = unzipSync(bytes)
  if (!parts[BODY]) throw new Error("invalid_docx_package")
  const body = parse(strFromU8(parts[BODY]))
  const relationships = parts[RELS] ? parse(strFromU8(parts[RELS])) : undefined
  const links = relationships ? elements(relationships, R, "Relationship").filter(row => row.getAttribute("Type") === COMMENT_REL) : []
  if (!links.length) return []
  if (links.length !== 1 || links[0].getAttribute("TargetMode") === "External") throw new Error("invalid_docx_comments_relationship")
  const target = links[0].getAttribute("Target")
  if (!target) throw new Error("invalid_docx_comments_relationship")
  const commentPart = path.posix.resolve("/word", target).slice(1)
  if (!parts[commentPart]) throw new Error("missing_docx_comments_part")
  const doc = parse(strFromU8(parts[commentPart]))
  const comments = elements(doc, W, "comment")
  const ids = new Set(comments.map(comment => comment.getAttributeNS(W, "id") ?? ""))
  // The body is indexed once: each paragraph's accepted row and position, each
  // marked paragraph's anchor, then each comment's markers in kind and document order.
  const accepted = new Map(acceptedParagraphs(body).flatMap(row => row.nodes.map(node => [node, row])))
  const positions = new Map(elements(body, W, "p").map((paragraph, index) => [paragraph, index]))
  const anchors = new Map([[null, { paragraph_index: null, xml_paragraph_index: null, pids: [], accepted_paragraph_text: "", deleted_paragraph_text: "" }]])
  const anchor = (paragraph) => {
    const row = accepted.get(paragraph)
    return { paragraph_index: row?.index ?? null, xml_paragraph_index: positions.get(paragraph), pids: row ? row.pids : paragraphPIDs(paragraph),
      accepted_paragraph_text: row ? row.text : acceptedText(paragraph), deleted_paragraph_text: deletedText(paragraph) }
  }
  const markers = new Map()
  for (const kind of ["commentRangeStart", "commentRangeEnd", "commentReference"]) for (const marker of elements(body, W, kind)) {
    const id = marker.getAttributeNS(W, "id") ?? ""
    if (!ids.has(id)) continue
    const paragraph = owningParagraph(marker)
    if (!anchors.has(paragraph)) anchors.set(paragraph, anchor(paragraph))
    if (!markers.has(id)) markers.set(id, [])
    markers.get(id).push({ kind, ...anchors.get(paragraph) })
  }
  return comments.map(comment => {
    const id = comment.getAttributeNS(W, "id") ?? ""
    return { comment_id: id, text: elements(comment, W, "p").map(acceptedText).join("\n"), markers: markers.get(id) ?? [] }
  })
}

function parse(xml) {
  const fail = (message) => { throw new Error(`invalid_docx_xml:${message}`) }
  return new DOMParser({ errorHandler: { warning: fail, error: fail, fatalError: fail } }).parseFromString(xml, "application/xml")
}
function elements(node, namespace, name) {
  return Array.from(node.getElementsByTagNameNS(namespace, name))
}
function owningParagraph(node) {
  for (let parent = node.parentNode; parent; parent = parent.parentNode)
    if (parent.nodeType === 1 && parent.namespaceURI === W && parent.localName === "p") return parent
  return null
}
/** Only direct, current property carriers delete a row or cell. A historical
 * trPrChange/tcPrChange snapshot or foreign-namespace lookalike does not. */
function structuralDeletion(node) {
  for (let parent = node; parent; parent = parent.parentNode) {
    if (parent.nodeType !== 1 || parent.namespaceURI !== W) continue
    const element = parent
    const property = element.localName === "tr" ? "trPr" : element.localName === "tc" ? "tcPr" : undefined
    const carrier = element.localName === "tr" ? "del" : "cellDel"
    if (property && childElements(element, property).some(properties => childElements(properties, carrier).length > 0)) return element
  }
  return undefined
}
function inDeletedContent(node, structural = true) {
  if (structural && structuralDeletion(node)) return true
  for (let parent = node; parent; parent = parent.parentNode)
    if (parent.nodeType === 1 && parent.namespaceURI === W && ["del", "moveFrom"].includes(parent.localName)) return true
  return false
}
function acceptedText(paragraph) {
  return Array.from(paragraph.getElementsByTagNameNS(W, "*")).filter(node => owningParagraph(node) === paragraph && !inDeletedContent(node))
    .map(node => node.localName === "t" ? node.textContent ?? "" : node.localName === "tab" ? "\t" : ["br", "cr"].includes(node.localName) ? "\n" : "").join("")
}
function deletedText(paragraph) {
  return elements(paragraph, W, "*").filter(node => owningParagraph(node) === paragraph && inDeletedContent(node)).map(wordText).join("")
}
function wordText(node) {
  return ["t", "delText"].includes(node.localName) ? node.textContent ?? "" : node.localName === "tab" ? "\t" : ["br", "cr"].includes(node.localName) ? "\n" : ""
}
function paragraphPIDs(paragraph) {
  return elements(paragraph, W, "bookmarkStart")
    // A deleted row's native paragraph pointers remain useful as artifact-local
    // annotation metadata; its paragraphs never enter the accepted inventory.
    .filter(mark => owningParagraph(mark) === paragraph && !inDeletedContent(mark, false))
    .flatMap(mark => {
      const name = mark.getAttributeNS(W, "name") ?? ""
      return name.startsWith("_dh_") ? [name.slice(4)] : []
    })
}
/** Content outside a deletion survives acceptance: text, or any other run
 * content such as a drawing. A comment reference is review markup. */
function hasAcceptedContent(paragraph) {
  return acceptedText(paragraph).length > 0 || elements(paragraph, W, "r").some(run => owningParagraph(run) === paragraph && !inDeletedContent(run)
    && Array.from(run.childNodes).some(child => child.nodeType === 1
      && !(child.namespaceURI === W && ["rPr", "commentReference"].includes(child.localName))))
}
/** A deleted or moved-away paragraph mark joins this paragraph to the next on acceptance. */
function joinsNext(paragraph) {
  return childElements(paragraph, "pPr").some(properties => childElements(properties, "rPr")
    .some(run => childElements(run, "del").length + childElements(run, "moveFrom").length > 0))
}
function childElements(node, name) {
  return Array.from(node.childNodes).filter(child => child.nodeType === 1 && child.namespaceURI === W
    && child.localName === name)
}
/** The previous sibling element, past range, proofing and permission markup,
 * which may sit between body paragraphs and carries no paragraph content. */
function previousElement(node) {
  let sibling = node.previousSibling
  while (sibling && (sibling.nodeType !== 1 || (sibling.namespaceURI === W
    && /^(bookmark(Start|End)|\w+Range(Start|End)|proofErr|perm(Start|End))$/.test(sibling.localName))))
    sibling = sibling.previousSibling
  return sibling
}
/** One row per accepted paragraph. A w:p whose mark is deleted merges with its
 * next sibling w:p on acceptance, so those siblings are one row and numbering
 * equals the accepted document's. A row's `nodes` are its members with
 * accepted content; deletion-only members keep their own deleted anchors and
 * pointers. `open` marks a deleted mark with no following sibling paragraph,
 * whose accepted extent is unknown. */
function acceptedParagraphs(doc) {
  const groups = []
  const owner = new Map()
  for (const node of elements(doc, W, "p")) {
    const previous = previousElement(node)
    const group = previous && joinsNext(previous) ? owner.get(previous) : undefined
    if (group) group.push(node)
    else groups.push([node])
    owner.set(node, group ?? groups.at(-1))
  }
  return groups.map(group => {
    const nodes = group.filter(hasAcceptedContent)
    return { nodes, first: nodes[0], last: nodes.at(-1), text: nodes.map(acceptedText).join(""), open: joinsNext(group.at(-1)) }
  }).filter(row => row.text.length > 0).map((row, index) => ({ ...row, index, pids: row.nodes.flatMap(paragraphPIDs) }))
}
