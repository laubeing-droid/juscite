// 按施工单只做
// 三类适配，算法与全部有界覆盖逐字保留：
//   ① ESM：TS 类型剥离；原 '../../../ooxmlRedline/lib/zip' 的 parseZip 不随搬（该模块
//     依赖 ooxmlRedline email 命名面）——以同判据的本地有界 zip 读取等价替代（同一
//     EOCD/CENTRAL/LOCAL 常量、同一加密/unsafePath/重复条目拒收、同一 128MiB 包/
//     256MiB 展开/1000 条目上限，逐条目独立 inflate 超长即拒）。
//   ② 读版本：原 './document-versions' 的 matter-dir 注册表读面（rows/sha256/
//     sent/received/branch）改为 adapter 注入——候选行由 exchanges.js 从现 docs
//     doc_versions/docx_exchanges 拼装；sha256Hex 就地用 node:crypto 实现。
//   ③ 模型回调：本模块无模型调用（七信号/匹配建议全部纯逻辑），不变。
import { createHash } from "node:crypto"
import { inflateRawSync } from "node:zlib"
import { DOMParser, XMLSerializer } from "@xmldom/xmldom"
import { strFromU8, strToU8, zipSync } from "fflate"
import path from "node:path"

const CUSTOM = "http://schemas.openxmlformats.org/officeDocument/2006/custom-properties"
const VARIANT = "http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"
const REL = "http://schemas.openxmlformats.org/package/2006/relationships"
const CUSTOM_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/custom-properties"
const CT = "http://schemas.openxmlformats.org/package/2006/content-types"
const WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
const WORD_STRICT = "http://purl.oclc.org/ooxml/wordprocessingml/main"
const MARKER = "doc.haus.version"
// ② 读版本适配：原 UUID 正则按 ooxml-redline 版本 ID 形态写死；现 docs 的文书/版本
// 标识是 `${prefix}-…`（index.js newId）与 `${documentId}:${revision}`（本包
// exchanges.js 版本行），均非 UUID。marker 只承载非凭据版本 ID，形状校验按现
// docs 的 validId 规则（≤256 字符、无控制符）等价改写。
const opaqueId = (value) => typeof value === "string" && value.length > 0 && value.length <= 256 && !/[\u0000-\u001f]/.test(value)

export const sha256Hex = (bytes) => createHash("sha256").update(bytes).digest("hex")

// —— ① 有界 zip 读取（parseZip 等价，判据同原模块）——
const EOCD = 0x06054b50, CENTRAL = 0x02014b50, LOCAL = 0x04034b50
function zipParts(bytes) {
  if (bytes.length > 128 * 1024 * 1024) throw new Error("The Word file exceeds the package size limit.")
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const fail = () => { throw new Error("The file is not a readable zip archive.") }
  let end = -1
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xffff); at--)
    if (view.getUint32(at, true) === EOCD) { end = at; break }
  if (end < 0) fail()
  const count = view.getUint16(end + 10, true)
  let at = view.getUint32(end + 16, true)
  const parts = Object.create(null)
  let uncompressed = 0
  for (let index = 0; index < count; index++) {
    if (view.getUint32(at, true) !== CENTRAL) fail()
    const flags = view.getUint16(at + 8, true), method = view.getUint16(at + 10, true)
    const compressed = view.getUint32(at + 20, true), size = view.getUint32(at + 24, true)
    const nameLength = view.getUint16(at + 28, true), extraLength = view.getUint16(at + 30, true), commentLength = view.getUint16(at + 32, true)
    const local = view.getUint32(at + 42, true)
    if (at + 46 + nameLength + extraLength > bytes.length) fail()
    const filename = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength))
    at += 46 + nameLength + extraLength + commentLength
    // 目录条目（原 parseZip 的 folder 语义）不进 parts。
    if (/[\\/]$/.test(filename)) continue
    const segments = filename.split(/[\\/]/)
    if ((flags & 0x1) !== 0 || /^([\\/]|[a-z]:)/i.test(filename) || segments.includes("..")
      || /[\\\0]/.test(filename) || filename.split("/").some(p => !p || p === "."))
      throw new Error("The Word package has an unsafe or duplicate entry.")
    if (parts[filename]) throw new Error("The Word package has an unsafe or duplicate entry.")
    if (local + 30 > bytes.length || view.getUint32(local, true) !== LOCAL) fail()
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
    if (start + compressed > bytes.length) fail()
    const raw = bytes.subarray(start, start + compressed)
    let data
    if (method === 0) { if (compressed !== size) fail(); data = raw.slice() }
    else if (method === 8) {
      try { data = inflateRawSync(raw, { out: new Uint8Array(size + 1) }) } catch { fail() }
      if (data.length !== size) fail()
    } else fail()
    uncompressed += size
    if (uncompressed > 256 * 1024 * 1024 || index + 1 > 1000) throw new Error("The Word file exceeds the package size limit.")
    parts[filename] = data
  }
  if (!parts["word/document.xml"] || !parts["[Content_Types].xml"] || !parts["_rels/.rels"]) throw new Error("A readable Word package is required.")
  return parts
}

function xml(bytes) {
  const text = typeof bytes === "string" ? bytes : strFromU8(bytes)
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error("Word metadata cannot contain document type or entity declarations.")
  const fail = () => { throw new Error("The Word package contains malformed XML.") }
  const doc = new DOMParser({ errorHandler: { warning: fail, error: fail, fatalError: fail } }).parseFromString(text, "application/xml")
  if (!doc.documentElement || doc.getElementsByTagName("parsererror").length) fail()
  return doc
}
const serialize = (doc) => strToU8(new XMLSerializer().serializeToString(doc))
const elements = (doc, ns, name) => Array.from(doc.getElementsByTagNameNS(ns, name))
const remove = (node) => node.parentNode?.removeChild(node)

const partsOf = (bytes) => zipParts(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))

function customParts(parts) {
  const rels = xml(parts["_rels/.rels"])
  const links = elements(rels, REL, "Relationship").filter(e => e.getAttribute("Type") === CUSTOM_REL)
  if (links.length > 1) throw new Error("The Word file contains ambiguous custom properties.")
  const link = links[0]
  const target = link?.getAttribute("Target")?.replace(/^\//, "") ?? "docProps/custom.xml"
  if (link?.getAttribute("TargetMode") === "External" || !target || /[\\:\0]/.test(target) || target.split("/").some(p => !p || p === "." || p === ".."))
    throw new Error("The Word custom-properties target is invalid.")
  // An unreferenced part at the standard location is not silently adopted.
  if (!link && parts[target]) throw new Error("The Word custom properties have no package relationship.")
  const custom = parts[target] ? xml(parts[target]) : xml(`<Properties xmlns="${CUSTOM}" xmlns:vt="${VARIANT}"/>`)
  if (custom.documentElement.namespaceURI !== CUSTOM || custom.documentElement.localName !== "Properties") throw new Error("The Word custom properties are invalid.")
  return { rels, link, target, custom }
}

/** Opaque source identity only: never a credential, installation address or
 * permission to write. It is stable for a version, so retries export the same bytes. */
export function stampDocumentReturnMarker(bytes, marker) {
  if (marker && (!opaqueId(marker.documentId) || !opaqueId(marker.versionId))) throw new Error("Invalid document version marker.")
  const parts = partsOf(bytes)
  const { rels, link, target, custom } = customParts(parts)
  const owned = elements(custom, CUSTOM, "property").filter(e => e.getAttribute("name") === MARKER)
  if (!marker && !owned.length) return bytes
  for (const node of owned) remove(node)
  if (marker) {
    const pids = elements(custom, CUSTOM, "property").map(e => Number(e.getAttribute("pid"))).filter(Number.isSafeInteger)
    const property = custom.createElementNS(CUSTOM, "property")
    property.setAttribute("fmtid", "{D5CDD505-2E9C-101B-9397-08002B2CF9AE}")
    property.setAttribute("pid", String(Math.max(1, ...pids) + 1))
    property.setAttribute("name", MARKER)
    const value = custom.createElementNS(VARIANT, "vt:lpwstr")
    value.appendChild(custom.createTextNode(JSON.stringify(marker)))
    property.appendChild(value)
    custom.documentElement.appendChild(property)
  }
  if (!link) {
    const ids = new Set(elements(rels, REL, "Relationship").map(e => e.getAttribute("Id")))
    let n = 1
    while (ids.has(`rIdJusciteVersion${n}`)) n++
    const relationship = rels.createElementNS(REL, "Relationship")
    for (const [name, value] of Object.entries({ Id: `rIdJusciteVersion${n}`, Type: CUSTOM_REL, Target: target })) relationship.setAttribute(name, value)
    rels.documentElement.appendChild(relationship)
    parts["_rels/.rels"] = serialize(rels)
  }
  const types = xml(parts["[Content_Types].xml"])
  if (!elements(types, CT, "Override").some(e => e.getAttribute("PartName") === `/${target}`)) {
    const override = types.createElementNS(CT, "Override")
    override.setAttribute("PartName", `/${target}`)
    override.setAttribute("ContentType", "application/vnd.openxmlformats-officedocument.custom-properties+xml")
    types.documentElement.appendChild(override)
    parts["[Content_Types].xml"] = serialize(types)
  }
  parts[target] = serialize(custom)
  return zipSync(Object.fromEntries(Object.entries(parts).map(([name, data]) => [name, [data, { mtime: new Date("2000-01-01T00:00:00Z") }]])))
}

export function readDocumentReturnMarker(bytes) {
  const { custom } = customParts(partsOf(bytes))
  const owned = elements(custom, CUSTOM, "property").filter(e => e.getAttribute("name") === MARKER)
  if (!owned.length) return undefined
  if (owned.length !== 1) throw new Error("The Word file contains ambiguous doc.haus version markers.")
  const values = elements(owned[0], VARIANT, "lpwstr")
  if (values.length !== 1 || (values[0].textContent?.length ?? 0) > 250) throw new Error("The Word version marker is invalid.")
  const value = JSON.parse(values[0].textContent ?? "null")
  if (!value || !opaqueId(value.documentId) || !opaqueId(value.versionId) || Object.keys(value).some(k => !["documentId", "versionId"].includes(k)))
    throw new Error("The Word version marker is invalid.")
  return { documentId: value.documentId, versionId: value.versionId }
}

function wordElements(doc, name) { return [...elements(doc, WORD, name), ...elements(doc, WORD_STRICT, name)] }
const attr = (element, name) => element.getAttributeNS(WORD, name) ?? element.getAttributeNS(WORD_STRICT, name)
const normalized = (text) => text.normalize("NFKC").toLocaleLowerCase("en").replace(/[^\p{L}\p{N}]+/gu, " ").trim()
function signalsOf(bytes) {
  const parts = partsOf(bytes), doc = xml(parts["word/document.xml"])
  const paragraphs = wordElements(doc, "p").map(p => {
    const text = wordElements(p, "t").filter(t => {
      for (let n = t.parentNode; n && n !== p; n = n.parentNode)
        if (n.nodeType === 1 && [WORD, WORD_STRICT].includes(n.namespaceURI ?? "") && ["del", "moveFrom"].includes(n.localName)) return false
      return true
    }).map(t => t.textContent ?? "").join("")
    const style = wordElements(p, "pStyle")[0]
    return { text: normalized(text), heading: !!style && /^heading\s*\d+$/i.test(attr(style, "val") ?? "") }
  })
  const text = paragraphs.map(p => p.text).join(" ").trim()
  const words = text.split(" ").filter(Boolean)
  const tokens = new Set(words.length < 3 ? words : words.slice(0, -2).map((word, i) => `${word} ${words[i + 1]} ${words[i + 2]}`))
  const headings = new Set(paragraphs.filter(p => p.heading).map(p => p.text).filter(Boolean))
  const settings = parts["word/settings.xml"] ? xml(parts["word/settings.xml"]) : undefined
  const roots = settings ? wordElements(settings, "rsidRoot").map(e => attr(e, "val")?.toLowerCase()).filter(v => !!v && /^[a-f0-9]{8}$/.test(v)) : []
  const rsids = new Set(settings ? wordElements(settings, "rsid").map(e => attr(e, "val")?.toLowerCase()).filter(v => !!v && /^[a-f0-9]{8}$/.test(v)) : [])
  return { tokens, headings, root: roots.length === 1 ? roots[0] : undefined, rsids }
}
const dice = (a, b) => a.size && b.size ? 2 * [...a].filter(v => b.has(v)).length / (a.size + b.size) : 0
const filename = (name) => normalized(path.basename(name, path.extname(name)).replace(/\b[A-Z]{1,3}\b/g, " ")
  .replace(/\b(?:draft|final|signed|clean|redline|markup|version|rev|v)\s*\d*\b|\b\d{1,4}(?:[-_.]\d{1,4})*\b/gi, " "))

/** Retrieval only. Similar text, Word session IDs, email and names propose
 * candidates; they never decide that two passages have the same legal meaning.
 * A registry-backed opaque marker or byte-identical version can identify a file.
 * Every other candidate requires explicit confirmation (or a separately consented
 * focused judgment job), even when its text similarity is very high.
 *
 * ② 读版本适配：`adapter` 注入现 docs 的版本读面——
 *   adapter.versions()          → 候选行 [{documentId, documentName, versionId,
 *                                 versionNumber, sha256, current, ext, sent,
 *                                 receivedSenders:[string], receivedAssociations:[receiptId]}]
 *   adapter.readVersionBytes(row) → Uint8Array | undefined
 *   adapter.readLinkedBranch(receiptId) → { available, targetDocumentId,
 *                                 targetName, baseVersionId } | undefined */
export async function inspectDocumentReturn(adapter, input) {
  const hash = sha256Hex(input.bytes), warnings = []
  const rows = adapter.versions()
  const readHistory = (name) => ({
    events: rows.filter(row => row.documentName === name).flatMap(row => [
      ...row.sent ? [{ kind: "sent", version_id: row.versionId }] : [],
      ...row.receivedSenders.map(sender => ({ kind: "received", version_id: row.versionId, detail: { source: { sender } } })),
      ...row.receivedAssociations.map(receiptId => ({ kind: "received", version_id: row.versionId, detail: { association: { receiptId } } })),
    ]),
  })
  const histories = new Map()
  const history = (name) => histories.get(name) ?? histories.set(name, readHistory(name)).get(name)
  const candidate = (row, signals, score, reason) => ({
    documentId: row.documentId, documentName: row.documentName, versionId: row.versionId, versionNumber: row.versionNumber,
    sha256: row.sha256, current: !!row.current, sent: !!row.sent, signals, score, reason,
  })
  const exact = rows.filter(row => row.sha256 === hash && adapter.readVersionBytes(row))
  if (exact.length) {
    const candidates = exact.map(row => candidate(row, ["sha256"], 1, "The complete file bytes are identical to this retained version."))
    const documents = new Set(candidates.map(c => c.documentId))
    return { kind: "duplicate", sha256: hash, candidates, ...(documents.size === 1 ? { selected: candidates[0] } : {}),
      reason: documents.size === 1 ? "This file is already retained. Nothing new needs to be saved." : "Identical bytes occur in more than one document. Choose the intended document.", warnings, complete: true }
  }
  if (path.extname(input.name).toLowerCase() !== ".docx") return { kind: "new-document", sha256: hash, candidates: [], reason: "No identical retained file was found.", warnings, complete: true }
  let markerUnavailable = false
  try {
    const marker = readDocumentReturnMarker(input.bytes)
    if (marker) {
      const row = rows.find(r => r.versionId === marker.versionId && r.documentId === marker.documentId)
      if (row && adapter.readVersionBytes(row)) {
        const correctedReceipts = history(row.documentName).events.filter(e => e.kind === "received" && e.version_id === row.versionId && e.detail?.association)
        if (correctedReceipts.length) {
          // A marker keeps the immutable physical artifact identity. A later
          // association correction must not turn it into proof of ancestry for
          // either the old owner or the corrected target's base.
          const candidates = []
          for (const receipt of correctedReceipts) {
            const branch = adapter.readLinkedBranch(receipt.detail.association.receiptId)
            const base = branch?.available ? rows.find(r => r.versionId === branch.baseVersionId && r.documentId === branch.targetDocumentId) : undefined
            if (branch && base) {
              if (!candidates.some(c => c.versionId === base.versionId)) candidates.push(candidate(base, [], 0,
                `The marked artifact was explicitly linked to ${branch.targetName}, base version ${base.versionNumber}. This is the corrected association, not proof that this later copy descends from that base. Confirm the document and base.`))
            } else warnings.push("The marked artifact has a corrected document association whose target or base is unavailable. Choose a live document and base explicitly.")
          }
          candidates.push(candidate(row, ["marker"], 1,
            `The marker identifies the retained physical source ${row.documentName}, version ${row.versionNumber}. Its received document association was corrected; the marker cannot establish this later copy's document or base.`))
          return { kind: "needs-confirmation", sha256: hash, candidates,
            reason: "The marker identifies a retained artifact whose document association was corrected. Confirm the intended document and base; its original physical owner is not an automatic match.", warnings, complete: true }
        }
        const selected = candidate(row, ["marker"], 1, "The opaque export marker identifies this retained document and base version.")
        return { kind: "matched", sha256: hash, candidates: [selected], selected, reason: selected.reason, warnings, complete: true }
      }
      markerUnavailable = true
      warnings.push("The export marker names an unavailable version. It cannot establish this return's base.")
    }
  } catch { markerUnavailable = true; warnings.push("The Word export marker could not be read safely. Choose the document and base explicitly.") }
  let incoming
  try { incoming = signalsOf(input.bytes) }
  catch { return { kind: "needs-confirmation", sha256: hash, candidates: [], reason: "This Word file could not be inspected safely. Choose its document explicitly.", warnings, complete: false } }
  const candidates = []
  let complete = true
  for (const row of rows.filter(r => r.ext === ".docx")) {
    const bytes = adapter.readVersionBytes(row)
    if (!bytes) { complete = false; continue }
    try {
      const prior = signalsOf(bytes), text = dice(incoming.tokens, prior.tokens), headings = dice(incoming.headings, prior.headings)
      const rsid = !!incoming.root && incoming.root === prior.root && [...incoming.rsids].some(id => prior.rsids.has(id))
      if (!rsid && text < 0.15 && headings < 0.5) continue
      const signals = [...rsid ? ["rsid"] : [], ...text >= 0.15 ? ["text"] : [], ...headings >= 0.5 ? ["headings"] : []]
      const sameName = !!filename(input.name) && filename(input.name) === filename(row.documentName)
      if (sameName) signals.push("filename")
      const sender = input.source?.sender?.trim().toLowerCase()
      const sameSender = !!sender && history(row.documentName).events.some(e => e.kind === "received" && e.detail?.source?.sender?.trim().toLowerCase() === sender)
      if (sameSender) signals.push("email")
      const score = Math.min(0.99, text * 0.8 + headings * 0.1 + (rsid ? 0.08 : 0) + (sameName ? 0.01 : 0) + (sameSender ? 0.005 : 0))
      candidates.push(candidate(row, signals, Math.round(score * 10000) / 10000,
        `${rsid ? "Shared Word editing-session metadata; " : ""}${Math.round(text * 100)}% text overlap${headings ? `, ${Math.round(headings * 100)}% heading overlap` : ""}. Confirm the document and base; similarity does not establish ancestry.`))
    } catch { complete = false }
  }
  // Retrieve likely documents by their best eligible comparison base, then
  // prefer that document's closest sent version over an unsent internal draft.
  // This is a suggestion only; similarity never proves the return's ancestry.
  const documents = new Map()
  for (const candidate of candidates) documents.set(candidate.documentId, [...(documents.get(candidate.documentId) ?? []), candidate])
  const groups = [...documents.values()].map(group => group.sort((a, b) => Number(b.sent) - Number(a.sent) || b.score - a.score || b.versionNumber - a.versionNumber))
    .sort((a, b) => b[0].score - a[0].score || a[0].documentName.localeCompare(b[0].documentName))
  candidates.splice(0, candidates.length, ...groups.flat())
  if (!complete) warnings.push("Some retained Word versions could not be inspected. Candidate coverage is incomplete.")
  return { kind: candidates.length || markerUnavailable || !complete ? "needs-confirmation" : "new-document", sha256: hash, candidates,
    reason: candidates.length ? "Possible earlier versions were found. Confirm which document and base this file belongs to." : markerUnavailable ? "Choose a document and base, or explicitly keep this as a new document." : "No supported earlier-version match was found.", warnings, complete }
}
