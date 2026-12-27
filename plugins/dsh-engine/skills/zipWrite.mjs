/**
 * 最小 store-only ZIP 写出器（零依赖，只写）。
 *
 * skills 包导出（K0085，P12-W01）只需要「把目录包成 zip 再被自家 readZipEntries
 * 回读」，所以不走完整 ZIP 实现：每条目写 local file header（stored 不压缩）
 * + 数据 + central directory + EOCD。条目名一律正斜杠；时间戳固定
 * （1980-01-01 00:00 DOS 字段）保同输入逐字节同产出；CRC32 表驱动实现，
 * 标准多项式 0xEDB88320。
 *
 * @module @juscite/dsh-skills/zipWrite
 */

import { ZIP_CENTRAL_SIGNATURE, ZIP_EOCD_SIGNATURE, ZIP_LOCAL_SIGNATURE } from './lib/constants.js'

const VERSION_NEEDED = 20
const UTF8_FLAG = 0x0800
/** 固定 DOS 时间（1980-01-01 00:00:00）：导出确定性，不随墙钟漂移。 */
const DOS_TIME = 0
const DOS_DATE = (1 << 5) | 1

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

/** CRC-32（表驱动，标准多项式 0xEDB88320；导出供测试对表）。 */
export function crc32(buffer) {
  let crc = 0xffffffff
  for (let index = 0; index < buffer.length; index += 1) {
    crc = CRC_TABLE[(crc ^ buffer[index]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

/**
 * 把一组文件写成 store-only ZIP（全部条目不压缩）。
 * @param {Array<{relative: string, data: Buffer}>} files - 包内文件（relative 正斜杠化）.
 * @returns {Buffer} ZIP 字节.
 */
export function writeZipEntries(files) {
  const parts = []
  const central = []
  let offset = 0
  for (const file of files) {
    const relative = String(file.relative).split('\\').join('/')
    const data = file.data
    const name = Buffer.from(relative, 'utf8')
    const size = data.length
    const crc = crc32(data)
    const local = Buffer.alloc(30 + name.length)
    local.writeUInt32LE(ZIP_LOCAL_SIGNATURE, 0)
    local.writeUInt16LE(VERSION_NEEDED, 4)
    local.writeUInt16LE(UTF8_FLAG, 6)
    local.writeUInt16LE(0, 8) // method = 0 stored
    local.writeUInt16LE(DOS_TIME, 10)
    local.writeUInt16LE(DOS_DATE, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(size, 18)
    local.writeUInt32LE(size, 22)
    local.writeUInt16LE(name.length, 26)
    local.writeUInt16LE(0, 28)
    name.copy(local, 30)
    parts.push(local, data)
    const entry = Buffer.alloc(46 + name.length)
    entry.writeUInt32LE(ZIP_CENTRAL_SIGNATURE, 0)
    entry.writeUInt16LE(VERSION_NEEDED, 4)
    entry.writeUInt16LE(VERSION_NEEDED, 6)
    entry.writeUInt16LE(UTF8_FLAG, 8)
    entry.writeUInt16LE(0, 10)
    entry.writeUInt16LE(DOS_TIME, 12)
    entry.writeUInt16LE(DOS_DATE, 14)
    entry.writeUInt32LE(crc, 16)
    entry.writeUInt32LE(size, 20)
    entry.writeUInt32LE(size, 24)
    entry.writeUInt16LE(name.length, 28)
    entry.writeUInt16LE(0, 30)
    entry.writeUInt16LE(0, 32)
    entry.writeUInt16LE(0, 34)
    entry.writeUInt16LE(0, 36)
    entry.writeUInt32LE(0, 38)
    entry.writeUInt32LE(offset, 42)
    name.copy(entry, 46)
    central.push(entry)
    offset += local.length + size
  }
  const directory = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(ZIP_EOCD_SIGNATURE, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(0, 20)
  return Buffer.concat([...parts, directory, end])
}
