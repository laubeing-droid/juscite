/**
 * Juscite workspace — docx 归一化 + 脱敏（G-④）。
 * 段落级归一化：解 OOXML -> 合并 <w:p> 内 <w:t> -> 启用规则/选区替换 -> 重写命中段落 -> 重打包。
 * 只读打开脱敏库，只处理正文段落，上限 20 MB。
 * @module @juscite/dsh-workspace/docx-redact
 */

import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { readZip } from './extract.mjs'

export const MAX_DOCX_BYTES = 20 * 1024 * 1024
const PARAGRAPH_RE = /<w:p\b[^>]*>[\s\S]*?<\/w:p>/g
const TEXT_RUN_RE = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let v = i
    for (let b = 0; b < 8; b += 1) v = (v & 1) === 1 ? 0xedb88320 ^ (v >>> 1) : v >>> 1
    table[i] = v >>> 0
  }
  return table
})()

function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

export function resolveRedactionDbPath() {
  if (typeof process.env.JUSCITE_REDACTION_DB === 'string' && process.env.JUSCITE_REDACTION_DB !== '') {
    return process.env.JUSCITE_REDACTION_DB
  }
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  return join(home, 'data', 'juscite-redaction', 'redaction.db')
}

export function loadRedactionRules(dbPath = resolveRedactionDbPath()) {
  if (!existsSync(dbPath)) throw new Error(`脱敏库不存在: ${dbPath}（先在「脱敏」面板建规则并保存）`)
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    return db.prepare(`SELECT name, kind, pattern, replacement FROM redaction_rules
      WHERE enabled = 1 ORDER BY rowid ASC`).all().map((row) => ({
      name: String(row.name ?? ''),
      kind: String(row.kind ?? 'regex'),
      pattern: String(row.pattern ?? ''),
      replacement: String(row.replacement ?? ''),
    }))
  } finally {
    db.close()
  }
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const escapeXml = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const unescapeXml = (text) => String(text)
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_all, code) => String.fromCodePoint(Number(code)))
  .replace(/&#x([0-9a-fA-F]+);/g, (_all, code) => String.fromCodePoint(Number.parseInt(code, 16)))
  .replace(/&amp;/g, '&')

const extractParagraphText = (xml) => [...xml.matchAll(TEXT_RUN_RE)].map((m) => unescapeXml(m[1])).join('')

export function redactText(text, rules) {
  let current = text
  const hits = []
  for (const rule of rules) {
    if (rule.pattern === '') continue
    let regex
    try {
      regex = new RegExp(rule.kind === 'regex' ? rule.pattern : escapeRegExp(rule.pattern), 'gi')
    } catch { continue }
    const found = current.match(regex)
    if (!found?.length) continue
    current = current.replace(regex, rule.kind === 'regex' ? rule.replacement : (rule.replacement === '' ? '***' : rule.replacement))
    hits.push({ rule: rule.name, count: found.length })
  }
  return { text: current, hits }
}

function rewriteParagraph(openTag, inner, masked) {
  const pPr = /^(<w:pPr>[\s\S]*?<\/w:pPr>)/.exec(inner)?.[1] ?? ''
  return `${openTag}${pPr}<w:r><w:t xml:space="preserve">${escapeXml(masked)}</w:t></w:r></w:p>`
}

function buildZipEntry(name, data, offset) {
  const nameBytes = Buffer.from(name, 'utf8')
  const raw = Buffer.from(data)
  const deflated = deflateRawSync(raw)
  const crc = crc32(raw)
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6)
  local.writeUInt16LE(8, 8); local.writeUInt16LE(0, 10); local.writeUInt16LE(0x21, 12)
  local.writeUInt32LE(crc, 14); local.writeUInt32LE(deflated.length, 18)
  local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(nameBytes.length, 26); local.writeUInt16LE(0, 28)
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6)
  central.writeUInt16LE(0x0800, 8); central.writeUInt16LE(8, 10); central.writeUInt16LE(0, 12)
  central.writeUInt16LE(0x21, 14); central.writeUInt32LE(crc, 16); central.writeUInt32LE(deflated.length, 20)
  central.writeUInt32LE(raw.length, 24); central.writeUInt16LE(nameBytes.length, 28)
  central.writeUInt32LE(offset, 42)
  return {
    localParts: [local, nameBytes, deflated],
    centralParts: [central, nameBytes],
    nextOffset: offset + local.length + nameBytes.length + deflated.length,
  }
}

/** Minimal deflate ZIP writer (same shape as the docs plugin). */
export function writeZip(files) {
  const locals = [], centrals = []
  let offset = 0
  for (const [name, data] of files) {
    const entry = buildZipEntry(name, data, offset)
    locals.push(...entry.localParts)
    centrals.push(...entry.centralParts)
    offset = entry.nextOffset
  }
  const centralSize = centrals.reduce((total, part) => total + part.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(centralSize, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, ...centrals, end])
}

function loadDocxEntries(buffer) {
  if (buffer.length > MAX_DOCX_BYTES) {
    throw new Error(`docx 过大（${(buffer.length / 1024 / 1024).toFixed(1)} MB，上限 20 MB）`)
  }
  const entries = readZip(buffer)
  const document = entries.get('word/document.xml')
  if (document === undefined) throw new Error('docx 结构不完整（缺少 word/document.xml）')
  return { entries, xmlText: document.toString('utf8') }
}

const repackDocx = (entries, xml) => writeZip(
  [...entries.entries()].map(([name, data]) => [name, name === 'word/document.xml' ? Buffer.from(xml, 'utf8') : data]),
)

export function redactDocx(buffer, options = {}) {
  const { entries, xmlText } = loadDocxEntries(buffer)
  const rules = options.rules ?? loadRedactionRules(options.dbPath)
  let changed = 0, paragraphs = 0
  const hitMap = new Map()
  const xml = xmlText.replace(PARAGRAPH_RE, (block) => {
    paragraphs += 1
    const openTag = /^<w:p\b[^>]*>/.exec(block)?.[0] ?? '<w:p>'
    const inner = block.slice(openTag.length, -'</w:p>'.length)
    const text = extractParagraphText(inner)
    if (text.trim() === '') return block
    const result = redactText(text, rules)
    if (result.text === text) return block
    changed += 1
    for (const hit of result.hits) hitMap.set(hit.rule, (hitMap.get(hit.rule) ?? 0) + hit.count)
    return rewriteParagraph(openTag, inner, result.text)
  })
  return { buffer: repackDocx(entries, xml), hits: [...hitMap.entries()].map(([rule, count]) => ({ rule, count })), paragraphs, changed }
}

/* ---------------------------------------------------- 外发脱敏（P02-W10/U0142）-- */

function buildReleasePlan(paragraphTexts, selections, version) {
  const plan = new Map()
  for (const selection of selections) {
    const selVer = Number(selection?.version)
    if (selVer !== version) {
      throw new Error(`REDACT_SELECTION_VERSION_MISMATCH: 选区针对版本 ${Number.isSafeInteger(selVer) ? selVer : String(selection?.version)}，外发原件版本 ${version}——校勘不一致不执行`)
    }
    const find = String(selection?.find ?? '')
    if (find === '') throw new Error('REDACT_SELECTION_EMPTY: 选区缺少脱敏目标（find）')
    const ctxBefore = selection?.contextBefore === undefined ? null : String(selection.contextBefore)
    const ctxAfter = selection?.contextAfter === undefined ? null : String(selection.contextAfter)
    const located = []
    paragraphTexts.forEach((text, index) => {
      if (!text.includes(find)) return
      if (ctxBefore !== null && !text.includes(ctxBefore)) return
      if (ctxAfter !== null && !text.includes(ctxAfter)) return
      located.push(index)
    })
    if (located.length === 0) throw new Error(`REDACT_SELECTION_NOT_FOUND: 选区「${find}」未在版本 ${version} 的原件中命中——校勘不一致不执行`)
    if (located.length > 1) throw new Error(`REDACT_SELECTION_AMBIGUOUS: 选区「${find}」在版本 ${version} 中命中 ${located.length} 处——校勘不唯一不执行`)
    const idx = located[0]
    if (!plan.has(idx)) plan.set(idx, [])
    plan.get(idx).push({ find, replacement: selection?.replacement === undefined ? '***' : String(selection.replacement) })
  }
  return plan
}

function applyReleasePlan(xmlText, plan, rules, version) {
  let changed = 0, paragraphs = 0, selectionConflict = null
  const hitMap = new Map()
  const xml = xmlText.replace(PARAGRAPH_RE, (block) => {
    if (selectionConflict) return block
    paragraphs += 1
    const openTag = /^<w:p\b[^>]*>/.exec(block)?.[0] ?? '<w:p>'
    const inner = block.slice(openTag.length, -'</w:p>'.length)
    const text = extractParagraphText(inner)
    const replacements = plan.get(paragraphs - 1) ?? []
    const ruleResult = redactText(text, rules)
    for (const { rule, count } of ruleResult.hits) hitMap.set(rule, (hitMap.get(rule) ?? 0) + count)
    let finalText = ruleResult.text
    for (const rep of replacements) {
      if (!finalText.includes(rep.find)) {
        selectionConflict = `REDACT_SELECTION_CONFLICT: 选区「${rep.find}」在规则脱敏后不再可定位（版本 ${version}）——整体失败不外发`
        return block
      }
      finalText = finalText.replace(rep.find, rep.replacement)
    }
    if (finalText === text) return block
    changed += 1
    return rewriteParagraph(openTag, inner, finalText)
  })
  if (selectionConflict) throw new Error(selectionConflict)
  return { xml, hits: [...hitMap.entries()].map(([rule, count]) => ({ rule, count })), paragraphs, changed }
}

/** 外发脱敏独立流程：版本校勘 + 显式选区 + 全或无；不落盘、不回写原件。 */
export function redactForRelease(buffer, options = {}) {
  if (!Buffer.isBuffer(buffer)) throw new Error('REDACT_INPUT_INVALID: 外发脱敏需要原件字节（buffer）')
  const version = Number(options.version)
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new Error('REDACT_VERSION_INVALID: 外发脱敏需要原件版本（version）——校勘依据缺了不执行')
  }
  const selections = options.selections
  if (!Array.isArray(selections) || selections.length === 0) {
    throw new Error('REDACT_SELECTIONS_EMPTY: 外发脱敏需要显式选区（selections）——无选区不外发')
  }
  const { entries, xmlText } = loadDocxEntries(buffer)
  const rules = options.rules ?? (options.dbPath !== undefined ? loadRedactionRules(options.dbPath) : [])
  const paragraphTexts = [...xmlText.matchAll(PARAGRAPH_RE)].map((m) => extractParagraphText(m[0]))
  const plan = buildReleasePlan(paragraphTexts, selections, version)
  const { xml, hits, paragraphs, changed } = applyReleasePlan(xmlText, plan, rules, version)
  return { buffer: repackDocx(entries, xml), version, selections: plan.size, hits, paragraphs, changed }
}
