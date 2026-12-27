/**
 * 最小 ZIP 读取器（零依赖，只读）。
 *
 * Skills 包只需要「列出条目 + 解压 deflate/store」，所以不走完整 ZIP 实现：
 * 扫描 EOCD → 中央目录 → 每个条目的本地头 → `zlib.inflateRawSync`。
 * 兼容 UTF-8 文件名标志；拒绝加密条目、符号链接与超限文件（由调用方再过一遍）。
 *
 * @module @juscite/dsh-skills/zip
 */
import { inflateRawSync } from 'node:zlib'
import { ZIP_CENTRAL_SIGNATURE, ZIP_EOCD_SIGNATURE, ZIP_LOCAL_SIGNATURE } from './lib/constants.js'

function findEocd(buffer) {
  const start = Math.max(0, buffer.length - 66_000)
  for (let offset = buffer.length - 22; offset >= start; offset -= 1) {
    if (buffer.readUInt32LE(offset) === ZIP_EOCD_SIGNATURE) return offset
  }
  return -1
}

/**
 * 读取 ZIP 的全部文件条目（目录与打包噪声由调用方过滤）。
 * @param {Buffer} buffer - 原始 zip 字节.
 * @returns {Array<{name: string, data: Buffer, unixMode: number}>}
 */
export function readZipEntries(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) throw new Error('ZIP 包为空或损坏')
  const eocd = findEocd(buffer)
  if (eocd < 0) throw new Error('ZIP 包缺少中央目录')
  const count = buffer.readUInt16LE(eocd + 10)
  const directoryOffset = buffer.readUInt32LE(eocd + 16)
  if (count === 0) return []
  if (directoryOffset >= buffer.length) throw new Error('ZIP 中央目录越界')

  const entries = []
  let cursor = directoryOffset
  for (let index = 0; index < count; index += 1) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== ZIP_CENTRAL_SIGNATURE) {
      throw new Error('ZIP 中央目录损坏')
    }
    const flags = buffer.readUInt16LE(cursor + 8)
    const method = buffer.readUInt16LE(cursor + 10)
    const compressedSize = buffer.readUInt32LE(cursor + 20)
    const uncompressedSize = buffer.readUInt32LE(cursor + 24)
    const nameLength = buffer.readUInt16LE(cursor + 28)
    const extraLength = buffer.readUInt16LE(cursor + 30)
    const commentLength = buffer.readUInt16LE(cursor + 32)
    const externalAttributes = buffer.readUInt32LE(cursor + 38)
    const localOffset = buffer.readUInt32LE(cursor + 42)
    const nameStart = cursor + 46
    const name = buffer.subarray(nameStart, nameStart + nameLength).toString(flags & 0x800 ? 'utf8' : 'latin1')
    cursor = nameStart + nameLength + extraLength + commentLength
    if (name.endsWith('/')) continue
    if ((flags & 0x1) !== 0) throw new Error(`ZIP 包含加密条目：${name}`)
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== ZIP_LOCAL_SIGNATURE) {
      throw new Error(`ZIP 条目头损坏：${name}`)
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26)
    const localExtraLength = buffer.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    const dataEnd = dataStart + compressedSize
    if (dataEnd > buffer.length) throw new Error(`ZIP 条目越界：${name}`)
    const raw = buffer.subarray(dataStart, dataEnd)
    let data
    if (method === 0) data = Buffer.from(raw)
    else if (method === 8) data = inflateRawSync(raw)
    else throw new Error(`ZIP 使用了不支持的压缩方式（${method}）：${name}`)
    if (data.length !== uncompressedSize) throw new Error(`ZIP 条目大小不一致：${name}`)
    entries.push({ name, data, unixMode: (externalAttributes >>> 16) & 0o170000 })
  }
  return entries
}
