/**
 * 来源登记（来源义务，Apache-2.0）：
 *   来源仓库：doc-bridge（doc-bridge 20261206_克隆，plugins/office，Apache-2.0，LICENSE.txt 同目录保留）
 *   原文件：  plugins/office/docx.js（1–94 行）与其 vendor/fflate.js（+fflate-LICENSE.txt，原样复制）
 *   本文件改了什么：只取 MAX_DOCX_BYTES/MAX_EXPANDED_BYTES/MAX_ENTRIES 常量、invalid、
 *   checkInflated、validateDocx 原函数照搬（import 路径 './vendor/fflate.js' 原样）；
 *   未搬原 readDocx（doc-bridge 资源读取器，属其编辑器资源系统）；其余逐字未改。
 *   接线：docs/docx.js decode() 在现 extractDocxParagraphs 之前调用 validateDocx(bytes)
 *   （U0142 外边界预算校验：≤64MiB 原件、展开 ≤128MiB、≤10000 部件、15s inflate 时限，
 *   超限抛 OFFICE_INVALID_DOCX 同名错误）；不重写原 CAS，不建第二编辑器。
 */

import { Inflate } from './vendor/fflate.js'

export const MAX_DOCX_BYTES = 64 * 1024 * 1024
const MAX_EXPANDED_BYTES = 128 * 1024 * 1024
const MAX_ENTRIES = 10000
const INFLATE_CHUNK = 64 * 1024

function invalid() {
  throw new Error('OFFICE_INVALID_DOCX')
}

function checkInflated(bytes, method, expectedSize, deadline) {
  let size = 0
  const accept = (data) => {
    size += data.length
    if (size > expectedSize || performance.now() > deadline)
      invalid()
  }
  if (method === 0) {
    accept(bytes)
  }
  else {
    const inflate = new Inflate(accept)
    // Small pushes are ~10x slower per byte: a 22 MB embedded font took 2.3 s at 1 KB and 0.23 s at 64 KB.
    for (let offset = 0; offset < bytes.length; offset += INFLATE_CHUNK) {
      if (performance.now() > deadline)
        invalid()
      inflate.push(bytes.subarray(offset, offset + INFLATE_CHUNK), offset + INFLATE_CHUNK >= bytes.length)
    }
  }
  if (size !== expectedSize)
    invalid()
}

// Check ZIP directory budgets before the editor inflates any part. ZIP64 and
// encrypted containers are deliberately excluded from the migrated first slice.
export function validateDocx(data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  if (bytes.byteLength < 22 || bytes.byteLength > MAX_DOCX_BYTES)
    invalid()
  const deadline = performance.now() + 15000
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = -1
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset--) {
    if (view.getUint32(offset, true) === 0x06054B50 && offset + 22 + view.getUint16(offset + 20, true) === bytes.length) {
      end = offset
      break
    }
  }
  if (end < 0 || view.getUint16(end + 4, true) || view.getUint16(end + 6, true))
    invalid()
  const count = view.getUint16(end + 10, true)
  const directorySize = view.getUint32(end + 12, true)
  const directoryStart = view.getUint32(end + 16, true)
  if (!count || count > MAX_ENTRIES || view.getUint16(end + 8, true) !== count || directoryStart + directorySize !== end)
    invalid()
  let offset = directoryStart
  let expanded = 0
  const names = new Set()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  for (let index = 0; index < count; index++) {
    if (offset + 46 > end || view.getUint32(offset, true) !== 0x02014B50)
      invalid()
    const flags = view.getUint16(offset + 8, true)
    const method = view.getUint16(offset + 10, true)
    const compressed = view.getUint32(offset + 20, true)
    const size = view.getUint32(offset + 24, true)
    const nameLength = view.getUint16(offset + 28, true)
    const next = offset + 46 + nameLength + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true)
    const local = view.getUint32(offset + 42, true)
    if ((flags & 1) || ![0, 8].includes(method) || next > end || size > MAX_DOCX_BYTES || view.getUint16(offset + 34, true))
      invalid()
    expanded += size
    if (expanded > MAX_EXPANDED_BYTES || local + 30 > directoryStart || view.getUint32(local, true) !== 0x04034B50)
      invalid()
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength))
    if (!name || name.includes('\\') || name.startsWith('/') || name.includes(':') || name.split('/').some(part => part === '..' || part === '.') || names.has(name))
      invalid()
    const localNameLength = view.getUint16(local + 26, true)
    const bodyStart = local + 30 + localNameLength + view.getUint16(local + 28, true)
    if (bodyStart + compressed > directoryStart || flags !== view.getUint16(local + 6, true) || method !== view.getUint16(local + 8, true) || decoder.decode(bytes.subarray(local + 30, local + 30 + localNameLength)) !== name)
      invalid()
    // Data-descriptor entries carry sizes in the central directory. Otherwise
    // insist on matching local declarations so the decoder sees the same budget.
    if (!(flags & 8) && (view.getUint32(local + 18, true) !== compressed || view.getUint32(local + 22, true) !== size))
      invalid()
    checkInflated(bytes.subarray(bodyStart, bodyStart + compressed), method, size, deadline)
    names.add(name)
    offset = next
  }
  if (offset !== end || !names.has('[Content_Types].xml') || !names.has('word/document.xml'))
    invalid()
  return bytes
}
