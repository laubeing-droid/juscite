import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join, parse as parsePath } from 'node:path'
import { inflateRawSync } from 'node:zlib'

export const ZIP_MAX_ENTRIES = 2000
export const ZIP_MAX_TOTAL_BYTES = 512 * 1024 * 1024
export const ZIP_MAX_FILE_BYTES = 100 * 1024 * 1024

// Standard IEEE 802.3 CRC-32 table
const CRC_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
  CRC_TABLE[i] = c >>> 0
}
function crc32(buf) {
  let crc = 0xffffffff
  for (let i = 0; i < buf.length; i++) crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

export const sha256Hex = (buf) => createHash('sha256').update(buf).digest('hex')

/** 案号归一：全角转半角 + 去空白 + 小写。 */
export function normalizeCaseNo(raw) {
  if (typeof raw !== 'string') return ''
  let out = ''
  for (const ch of raw) {
    const code = ch.charCodeAt(0)
    if (code === 0x3000) continue
    const normalized = (code >= 0xff01 && code <= 0xff5e) ? String.fromCharCode(code - 0xfee0) : ch
    if (!/\s/.test(normalized)) out += normalized.toLowerCase()
  }
  return out
}

const RESERVED_NAMES = new Set([
  'CON', 'PRN', 'AUX', 'NUL', 'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
])

/** 跨平台文件名清洗（移植自 CaseWorkspace mod.rs:459 sanitize_filename）。 */
export function sanitizeFilename(name) {
  let s = ''
  for (const ch of String(name ?? '')) {
    s += ('<>:"/\\|?*'.includes(ch) || ch.charCodeAt(0) < 0x20) ? '_' : ch
  }
  s = s.replace(/[ .]+$/, '') || 'file'
  return RESERVED_NAMES.has(parsePath(s).name.toUpperCase()) ? `_${s}` : s
}

/** 目标目录内不覆盖重名（移植自 CaseWorkspace mod.rs:494 unique_dest）。 */
export function uniqueDest(dir, name) {
  const safe = sanitizeFilename(name)
  let candidate = join(dir, safe)
  if (!existsSync(candidate)) return candidate
  const p = parsePath(safe), stem = p.name || 'file', ext = p.ext || ''
  for (let i = 1; ; i++) {
    candidate = join(dir, `${stem}_${i}${ext}`)
    if (!existsSync(candidate)) return candidate
  }
}

/** 规范相对路径校验：拒绝对路径 / 盘符 / 反斜杠 / `..` / 控制字符。 */
export function validateZipEntryName(rawName) {
  const name = String(rawName ?? '')
  if (!name) return 'empty_entry_name'
  if (name.includes('\0') || /[\x00-\x1f]/.test(name)) return 'control_char_in_name'
  if (name.includes('\\')) return 'backslash_not_allowed'
  if (name.startsWith('/')) return 'absolute_path_not_allowed'
  if (/^[A-Za-z]:/.test(name)) return 'drive_letter_not_allowed'
  const parts = name.split('/')
  if (parts.some((seg) => seg === '..')) return 'path_traversal_not_allowed'
  if (parts.some((seg) => seg === '.')) return 'dot_segment_not_allowed'
  return null
}

/** 写最小标准 ZIP（STORE 方法，无压缩依赖）。 */
export function buildZipStore(entries) {
  const localParts = [], centralParts = []
  let offset = 0
  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8')
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data)
    const crc = crc32(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    localParts.push(local, nameBuf, data)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(data.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt32LE(offset, 42)
    centralParts.push(central, nameBuf)
    offset += local.length + nameBuf.length + data.length
  }
  const centralBuf = Buffer.concat(centralParts), eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...localParts, centralBuf, eocd])
}

function readZipEntry(buf, entries, maxFileBytes, name) {
  const meta = entries.get(name)
  if (!meta) return { ok: false, reason: 'entry_missing' }
  if (meta.localOffset + 30 > buf.length || buf.readUInt32LE(meta.localOffset) !== 0x04034b50) {
    return { ok: false, reason: 'bad_local_header' }
  }
  const localNameLen = buf.readUInt16LE(meta.localOffset + 26), localExtraLen = buf.readUInt16LE(meta.localOffset + 28)
  const dataStart = meta.localOffset + 30 + localNameLen + localExtraLen, dataEnd = dataStart + meta.compSize
  if (dataEnd > buf.length) return { ok: false, reason: 'truncated_entry_data' }
  const raw = buf.subarray(dataStart, dataEnd)
  let bytes
  if (meta.method === 0) bytes = Buffer.from(raw)
  else {
    try { bytes = inflateRawSync(raw, { maxOutputLength: maxFileBytes }) } catch (e) {
      return { ok: false, reason: e?.code === 'ERR_BUFFER_TOO_LARGE' ? 'exceeds_max_file_size' : 'inflate_failed' }
    }
  }
  if (bytes.length > maxFileBytes) return { ok: false, reason: 'exceeds_max_file_size' }
  return { ok: true, bytes, size: bytes.length }
}

/** 解析 ZIP 中央目录并执行外边界校验（兼容 STORE 与 DEFLATE）。 */
export function parseZipBounded(buf, limits = {}) {
  const maxEntries = limits.maxEntries ?? ZIP_MAX_ENTRIES
  const maxTotalBytes = limits.maxTotalBytes ?? ZIP_MAX_TOTAL_BYTES
  const maxFileBytes = limits.maxFileBytes ?? ZIP_MAX_FILE_BYTES
  const violations = [], entries = new Map()
  const minOffset = Math.max(0, buf.length - 65557)
  let eocdOffset = -1
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocdOffset = i; break }
  }
  if (eocdOffset < 0) return { ok: false, error: 'invalid_zip_no_eocd', violations: [{ name: '<archive>', reason: 'invalid_zip_no_eocd' }], entries }
  const totalEntries = buf.readUInt16LE(eocdOffset + 10)
  const centralSize = buf.readUInt32LE(eocdOffset + 12)
  const centralOffset = buf.readUInt32LE(eocdOffset + 16)
  if (totalEntries > maxEntries) violations.push({ name: '<archive>', reason: 'exceeds_max_entries', count: totalEntries, limit: maxEntries })
  if (centralOffset + centralSize > buf.length) {
    return { ok: false, error: 'invalid_zip_truncated_central_dir', violations: [...violations, { name: '<archive>', reason: 'truncated_central_dir' }], entries }
  }
  let cursor = centralOffset, totalDeclared = 0, seen = 0
  while (cursor + 46 <= buf.length && seen < totalEntries) {
    if (buf.readUInt32LE(cursor) !== 0x02014b50) { violations.push({ name: `<entry_${seen}>`, reason: 'bad_central_signature' }); break }
    const method = buf.readUInt16LE(cursor + 10), compSize = buf.readUInt32LE(cursor + 20), uncompSize = buf.readUInt32LE(cursor + 24)
    const nameLen = buf.readUInt16LE(cursor + 28), extraLen = buf.readUInt16LE(cursor + 30), commentLen = buf.readUInt16LE(cursor + 32)
    const localOffset = buf.readUInt32LE(cursor + 42)
    const name = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8')
    cursor += 46 + nameLen + extraLen + commentLen
    seen += 1
    const nameErr = validateZipEntryName(name)
    if (nameErr) { violations.push({ name, reason: nameErr }); continue }
    if (uncompSize > maxFileBytes) { violations.push({ name, reason: 'exceeds_max_file_size', bytes: uncompSize, limit: maxFileBytes }); continue }
    totalDeclared += uncompSize
    if (totalDeclared > maxTotalBytes) { violations.push({ name, reason: 'exceeds_max_total_size', totalBytes: totalDeclared, limit: maxTotalBytes }); continue }
    if (method !== 0 && method !== 8) { violations.push({ name, reason: `unsupported_compression_${method}` }); continue }
    entries.set(name, { name, method, compSize, uncompSize, localOffset })
  }
  return { ok: violations.length === 0, violations, entries, totalEntries: seen, readEntry: (name) => readZipEntry(buf, entries, maxFileBytes, name) }
}
