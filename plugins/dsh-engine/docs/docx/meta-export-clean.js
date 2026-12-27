// P13-W158（G033）：外发包级净化 cleanForExport（阻断嵌入件/宏/HTML，清理内部 customXml/作者/dataBinding 与关系）。
import { strToU8, unzipSync } from 'fflate'
import { REDACT_STORY_PART, readXmlPart, redactFail, redactZip, serializeXml } from './meta-redact.js'

const CLEAN_SAFE_BINARY_EXT = /^(png|jpe?g|gif|bmp|tiff?|ico|emf|wmf|ttf|otf|woff2?|mp3|mp4|wav|ogg|webm)$/i
const CLEAN_BLOCKED_PART_PATTERNS = [
  [/\/word\/embeddings\//i, 'embedded_object'], [/\/word\/activeX\//i, 'activeX'],
  [/\/word\/vbaProject\.bin$/i, 'vbaProject'], [/\/word\/vbaData\.xml$/i, 'vbaProject'],
  [/\/word\/(afchunk|altchunk)/i, 'altChunk'], [/\.(html|htm|mht|mhtml)$/i, 'html_mht'],
]
const CLEAN_BLOCKED_REL_TYPES = /(oleObject|vbaProject|activeX|aFChunk|macroEnabled)$/i
const CLEAN_BLOCKED_CONTENT_TYPES = /(oleObject|vbaProject|activeX|afchunk|altchunk|macroEnabled|text\/html|message\/rfc822)/i

function cleanResolveTarget(relsPartName, target) {
  const raw = String(target ?? '').replace(/\\/g, '/')
  if (!raw || /^[a-z][a-z0-9+.-]*:/i.test(raw)) return null
  const baseDir = relsPartName.includes('/_rels/') ? relsPartName.slice(0, relsPartName.indexOf('/_rels/')) : ''
  const resolved = []
  for (const seg of (raw.startsWith('/') ? raw.slice(1) : (baseDir ? `${baseDir}/${raw}` : raw)).split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') resolved.pop()
    else resolved.push(seg)
  }
  return resolved.join('/')
}

function readPackageGraphs(parts) {
  const override = new Map(), defaults = new Map(), relsGraph = []
  const ctDoc = parts['[Content_Types].xml'] ? readXmlPart(parts['[Content_Types].xml']) : null
  if (ctDoc) {
    for (const n of Array.from(ctDoc.getElementsByTagName('Override'))) { const p = String(n.getAttribute('PartName') ?? '').replace(/^\/+/, ''); if (p) override.set(p, String(n.getAttribute('ContentType') ?? '')) }
    for (const n of Array.from(ctDoc.getElementsByTagName('Default'))) { const e = String(n.getAttribute('Extension') ?? '').toLowerCase(); if (e) defaults.set(e, String(n.getAttribute('ContentType') ?? '')) }
  }
  for (const [name, data] of Object.entries(parts)) {
    if (!name.toLowerCase().endsWith('.rels')) continue
    const doc = readXmlPart(data)
    if (!doc) continue
    for (const el of Array.from(doc.getElementsByTagName('Relationship'))) {
      const type = String(el.getAttribute('Type') ?? ''), target = String(el.getAttribute('Target') ?? '')
      const external = String(el.getAttribute('TargetMode') ?? '').toLowerCase() === 'external'
      relsGraph.push({ relsPart: name, document: doc, element: el, type, target, external, targetPart: external ? null : cleanResolveTarget(name, target) })
    }
  }
  return { contentTypes: { override, defaults }, relsGraph }
}

function scanBlockedParts(parts, contentTypes, relsGraph) {
  const blocked = []
  const blockOnce = (part, reason) => { if (!blocked.some(e => e.part === part && e.reason === reason)) blocked.push({ part, reason }) }
  for (const partName of Object.keys(parts)) {
    if (partName.endsWith('/')) continue
    for (const [pattern, reason] of CLEAN_BLOCKED_PART_PATTERNS) if (pattern.test(`/${partName}`)) blockOnce(partName, reason)
    const ct = contentTypes.override.get(partName) || contentTypes.defaults.get(partName.slice(partName.lastIndexOf('.') + 1).toLowerCase()) || ''
    if (ct && CLEAN_BLOCKED_CONTENT_TYPES.test(ct)) blockOnce(partName, `content_type:${ct}`)
    if (readXmlPart(parts[partName]) === null && !CLEAN_SAFE_BINARY_EXT.test(partName.slice(partName.lastIndexOf('.') + 1))) blockOnce(partName, 'uncheckable_part')
  }
  for (const rel of relsGraph) if (!rel.external && rel.targetPart && CLEAN_BLOCKED_REL_TYPES.test(rel.type)) blockOnce(rel.targetPart, `relationship:${rel.type.split('/').pop()}`)
  for (const [partName, data] of Object.entries(parts)) {
    if (!REDACT_STORY_PART.test(partName)) continue
    const doc = readXmlPart(data)
    if (doc && Array.from(doc.getElementsByTagName('*')).some(n => n.localName === 'altChunk')) blockOnce(partName, 'altChunk_element')
  }
  return blocked
}

function stripExportParts(parts, removed) {
  for (const name of Object.keys(parts)) if (name.toLowerCase().startsWith('customxml/')) { removed.customXmlParts.push(name); delete parts[name] }
  for (const [partName, tags] of [['docProps/core.xml', ['creator', 'lastModifiedBy']], ['docProps/app.xml', ['Company', 'Manager']]]) {
    const doc = parts[partName] ? readXmlPart(parts[partName]) : null
    if (!doc) continue
    let changed = false
    for (const el of Array.from(doc.getElementsByTagName('*'))) {
      if (!tags.includes(el.localName)) continue
      for (const c of Array.from(el.childNodes || [])) if (c.nodeType === 3 || c.nodeType === 4) { c.parentNode?.removeChild(c); changed = true }
    }
    if (changed) { parts[partName] = strToU8(serializeXml(doc)); removed.docPropsCleared.push(partName) }
  }
  if (parts['docProps/custom.xml'] !== undefined) { removed.customXmlParts.push('docProps/custom.xml'); delete parts['docProps/custom.xml'] }
  for (const name of Object.keys(parts)) if (/^word\/people[^/]*\.xml$/i.test(name)) { removed.peopleRemoved.push(name); delete parts[name] }
  for (const partName of Object.keys(parts)) {
    if (partName.endsWith('/') || !partName.toLowerCase().endsWith('.xml')) continue
    const doc = readXmlPart(parts[partName])
    if (!doc) continue
    let changed = false
    for (const el of Array.from(doc.getElementsByTagName('*'))) {
      for (const attr of Array.from(el.attributes || [])) {
        const local = attr.localName || String(attr.name).split(':').pop()
        if (local === 'author' || local === 'initials') { el.removeAttribute(attr.name); removed[local === 'author' ? 'authorsCleared' : 'initialsCleared'] += 1; changed = true }
      }
      if (el.localName === 'dataBinding' && el.parentNode) { el.parentNode.removeChild(el); removed.dataBindingsRemoved += 1; changed = true }
    }
    if (changed) parts[partName] = strToU8(serializeXml(doc))
  }
}

export function cleanForExport(bytes) {
  const input = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? [])
  if (!input.length) throw redactFail('clean_export_invalid_docx', 'DOCX 字节无效')
  let parts
  try { parts = unzipSync(input) } catch { throw redactFail('clean_export_invalid_docx', 'DOCX 包无法解压（不是有效 OOXML）') }
  const { contentTypes, relsGraph } = readPackageGraphs(parts)
  const blocked = scanBlockedParts(parts, contentTypes, relsGraph)
  if (blocked.length > 0) return { ok: false, code: 'export_blocked', blocked, message: `外发净化被拒：${blocked.length} 个部件含嵌入件/ActiveX/VBA/altChunk/HTML 或无法检查，未导出、无副产物` }
  const removed = { customXmlParts: [], relsRemoved: [], overridesRemoved: [], authorsCleared: 0, initialsCleared: 0, dataBindingsRemoved: 0, docPropsCleared: [], peopleRemoved: [] }
  stripExportParts(parts, removed)
  const removedSet = new Set([...removed.customXmlParts, ...removed.peopleRemoved])
  for (const rel of relsGraph) if (rel.targetPart !== null && removedSet.has(rel.targetPart)) { rel.element.parentNode?.removeChild(rel.element); removed.relsRemoved.push(`${rel.relsPart} -> ${rel.targetPart}`) }
  for (const rel of relsGraph) if (parts[rel.relsPart]) parts[rel.relsPart] = strToU8(serializeXml(rel.document))
  const ctDoc = parts['[Content_Types].xml'] ? readXmlPart(parts['[Content_Types].xml']) : null
  if (ctDoc) {
    for (const node of Array.from(ctDoc.getElementsByTagName('Override'))) {
      const partName = String(node.getAttribute('PartName') ?? '').replace(/^\/+/, '')
      if (removedSet.has(partName)) { node.parentNode?.removeChild(node); removed.overridesRemoved.push(partName) }
    }
    parts['[Content_Types].xml'] = strToU8(serializeXml(ctDoc))
  }
  return { ok: true, bytes: redactZip(parts), removed }
}
