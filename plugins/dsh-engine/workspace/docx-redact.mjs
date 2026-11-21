/**
 * Juscite workspace — docx 归一化 + 脱敏（G-④）。
 *
 * 旧产品的 `redaction/docxNormalizer.ts` 做的是「把 docx 变成可稳定匹配的纯文本」；
 * 这里按同一思路做**段落级归一化**：
 *
 *   1. 解 OOXML（zip → `word/document.xml`）；
 *   2. 每个 `<w:p>` 内把所有 `<w:t>` 拼成一段纯文本（跨 run 的号码才能被规则命中）；
 *   3. 用**脱敏库里启用的规则**逐段替换（regex 支持 `$1`/`$&`；keyword 原样替换）；
 *   4. 命中的段落重写成单个 run（保留 `<w:pPr>` 段落属性），未命中段落原样保留；
 *   5. 重新打包成 docx。
 *
 * 规则来自 `$DSH_HOME/data/juscite-redaction/redaction.db` 的 `redaction_rules`
 * （`JUSCITE_REDACTION_DB` 可覆盖），**只读**打开，不写别人的库。
 *
 * 边界：只处理正文段落（页眉/页脚/批注/文本框不处理）；超长文档按 20 MB 上限拒绝。
 *
 * @module @juscite/dsh-workspace/docx-redact
 */

import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { readZip } from './extract.mjs'

/** Same hard cap as extraction. */
export const MAX_DOCX_BYTES = 20 * 1024 * 1024

/** Resolve the redaction database path (env > DSH home). */
export function resolveRedactionDbPath() {
  if (typeof process.env.JUSCITE_REDACTION_DB === 'string' && process.env.JUSCITE_REDACTION_DB !== '') {
    return process.env.JUSCITE_REDACTION_DB
  }
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  return join(home, 'data', 'juscite-redaction', 'redaction.db')
}

/**
 * Read the enabled redaction rules (read-only).
 * @param {string} [dbPath] - override for tests.
 */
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

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function escapeXml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function unescapeXml(text) {
  return String(text)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_all, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_all, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&amp;/g, '&')
}

/**
 * Apply one rule list to one paragraph's plain text.
 * @param {string} text - paragraph text.
 * @param {ReadonlyArray<object>} rules - { name, kind, pattern, replacement }.
 * @returns {{ text: string, hits: Array<{ rule: string, count: number }> }}
 */
export function redactText(text, rules) {
  let current = text
  const hits = []
  for (const rule of rules) {
    if (rule.pattern === '') continue
    let regex
    try {
      regex = rule.kind === 'regex'
        ? new RegExp(rule.pattern, 'gi')
        : new RegExp(escapeRegExp(rule.pattern), 'gi')
    } catch {
      continue
    }
    const found = current.match(regex)
    if (found === null || found.length === 0) continue
    current = rule.kind === 'regex'
      ? current.replace(regex, rule.replacement)
      : current.replace(regex, rule.replacement === '' ? '***' : rule.replacement)
    hits.push({ rule: rule.name, count: found.length })
  }
  return { text: current, hits }
}

/** Rebuild one paragraph: keep `<w:pPr>`, replace runs with a single masked run. */
function rewriteParagraph(openTag, inner, masked) {
  const pPr = /^(<w:pPr>[\s\S]*?<\/w:pPr>)/.exec(inner)?.[1] ?? ''
  return `${openTag}${pPr}<w:r><w:t xml:space="preserve">${escapeXml(masked)}</w:t></w:r></w:p>`
}

/** Minimal deflate ZIP writer (same shape as the docs plugin). */
export function writeZip(files) {
  const CRC = (() => {
    const table = new Uint32Array(256)
    for (let index = 0; index < 256; index += 1) {
      let value = index
      for (let bit = 0; bit < 8; bit += 1) value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
      table[index] = value >>> 0
    }
    return table
  })()
  const crc32 = (buffer) => {
    let crc = 0xffffffff
    for (const byte of buffer) crc = CRC[(crc ^ byte) & 0xff] ^ (crc >>> 8)
    return (crc ^ 0xffffffff) >>> 0
  }
  const locals = []
  const centrals = []
  let offset = 0
  for (const [name, data] of files) {
    const nameBytes = Buffer.from(name, 'utf8')
    const raw = Buffer.from(data)
    const deflated = deflateRawSync(raw)
    const crc = crc32(raw)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(8, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0x21, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(deflated.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    local.writeUInt16LE(0, 28)
    locals.push(local, nameBytes, deflated)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(8, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0x21, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(deflated.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, nameBytes)
    offset += local.length + nameBytes.length + deflated.length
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

/**
 * Redact one docx document (paragraph-level normalization + rule substitution).
 * @param {Buffer} buffer - original .docx bytes.
 * @param {{ rules?: ReadonlyArray<object>, dbPath?: string }} [options]
 * @returns {{ buffer: Buffer, hits: Array<{ rule: string, count: number }>,
 *   paragraphs: number, changed: number }}
 */
export function redactDocx(buffer, options = {}) {
  if (buffer.length > MAX_DOCX_BYTES) {
    throw new Error(`docx 过大（${(buffer.length / 1024 / 1024).toFixed(1)} MB，上限 20 MB）`)
  }
  const entries = readZip(buffer)
  const document = entries.get('word/document.xml')
  if (document === undefined) throw new Error('docx 结构不完整（缺少 word/document.xml）')
  const rules = options.rules ?? loadRedactionRules(options.dbPath)
  let totalHits = 0
  let changed = 0
  let paragraphs = 0
  const hitMap = new Map()
  const xml = document.toString('utf8').replace(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g, (block) => {
    paragraphs += 1
    const openTag = /^<w:p\b[^>]*>/.exec(block)?.[0] ?? '<w:p>'
    const inner = block.slice(openTag.length, -'</w:p>'.length)
    const text = [...inner.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)]
      .map((match) => unescapeXml(match[1])).join('')
    if (text.trim() === '') return block
    const result = redactText(text, rules)
    if (result.text === text) return block
    changed += 1
    for (const hit of result.hits) {
      totalHits += hit.count
      hitMap.set(hit.rule, (hitMap.get(hit.rule) ?? 0) + hit.count)
    }
    return rewriteParagraph(openTag, inner, result.text)
  })
  const files = [...entries.entries()].map(([name, data]) => [name, name === 'word/document.xml' ? Buffer.from(xml, 'utf8') : data])
  return {
    buffer: writeZip(files),
    hits: [...hitMap.entries()].map(([rule, count]) => ({ rule, count })),
    paragraphs,
    changed,
  }
}
