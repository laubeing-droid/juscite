import { createHash, randomUUID } from 'node:crypto'
import { accessSync, constants, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { open, writeFile, rename, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ensureDirSync, sha256Hex, throwFail } from './lib/shared.js'
import { atomicJson } from './research-record.js'

export const CHUNK_SIZE = 1048576
const maxTotal = 512 * CHUNK_SIZE
const valid = (id) => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id)
const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const write = (dir, meta) => atomicJson(join(dir, 'meta.json'), meta)
const part = (dir, n) => join(dir, 'parts', n + '.part')
const received = (dir, meta) => Array.from({ length: meta.totalChunks }, (_, n) => n).filter((i) => existsSync(part(dir, i)))
const describe = (dir, meta) => ({
  uploadId: meta.uploadId, batchId: meta.batchId, fileName: meta.fileName, totalSize: meta.totalSize,
  totalChunks: meta.totalChunks, target: meta.target, mtime: meta.mtime, status: meta.status,
  received: received(dir, meta), partVersions: meta.partVersions ?? {},
  ...(meta.itemId ? { itemId: meta.itemId } : {}), ...(meta.error ? { error: meta.error } : {}),
})

function loadUpload(st, input, actor) {
  if (!valid(input.uploadId)) throwFail('upload_not_found', 404)
  const dir = join(st.root, input.uploadId)
  if (!existsSync(dir) || lstatSync(dir).isSymbolicLink() || !existsSync(join(dir, 'meta.json'))) throwFail('upload_not_found', 404)
  const meta = read(join(dir, 'meta.json'))
  if (meta.owner !== actor || meta.uploadId !== input.uploadId) throwFail('upload_not_found', 404)
  if ((input.target ?? 'intake') !== meta.target || st.authorize(meta.target) !== meta.location) throwFail('upload_target_changed', 403)
  return { dir, meta }
}

async function withUploadLock(st, input, actor, action) {
  const { dir } = loadUpload(st, input, actor), file = join(dir, 'lock')
  if (st.active.has(dir)) throwFail('part_claimed', 409)
  try { writeFileSync(file, String(process.pid), { flag: 'wx' }) }
  catch (error) { if (error.code === 'EEXIST') throwFail('part_claimed', 409); throw error }
  const abort = new AbortController()
  st.active.set(dir, abort)
  try {
    const { meta } = loadUpload(st, input, actor)
    return await action(dir, meta, abort.signal)
  } finally {
    st.active.delete(dir)
    rmSync(file, { force: true })
  }
}

function createUploadSession(st, input, actor) {
  const { fileName, totalSize, chunkSize, totalChunks, target = 'intake', mtime = 0 } = input
  if (input.preview === true) {
    if (!Array.isArray(input.files) || !input.files.length || input.files.length > 5000 ||
      input.files.some((f) => !f || typeof f.name !== 'string' || !Number.isSafeInteger(f.size) || f.size <= 0 || f.size > maxTotal)) throwFail('upload_invalid_batch')
    return st.materials.preview(input.files.map(({ name, size }) => ({ name, size })), actor, target, st.authorize(target))
  }
  if (totalSize > maxTotal) throwFail('upload_total_too_large', 413)
  if (!Number.isSafeInteger(totalSize) || totalSize <= 0 || chunkSize !== CHUNK_SIZE || totalChunks !== Math.ceil(totalSize / CHUNK_SIZE)) throwFail('upload_invalid_math')
  if (typeof fileName !== 'string' || !fileName.trim() || fileName.length > 250 || /[\\/:*\x00-\x1f]/.test(fileName) || ['.', '..'].includes(fileName) || !Number.isSafeInteger(mtime)) throwFail('upload_file_invalid')
  const location = st.authorize(target), archiveOnly = input.archiveOnly === true
  const [row] = st.materials.preview([{ name: fileName, size: totalSize, archiveOnly }], actor, target, location).items
  if (row.kind === 'confirm-archive' || row.code === 'material_case_limit') throwFail(row.code, 409)
  accessSync(st.root, constants.W_OK)
  const batchId = st.materials.batch(input.batchId, actor, target, location)
  const uploadId = randomUUID(), dir = join(st.root, uploadId)
  mkdirSync(join(dir, 'parts'), { recursive: true })
  const meta = { uploadId, batchId, fileName, totalSize, archiveOnly, totalChunks, chunkSize, target, location, mtime, owner: actor, status: 'PENDING', createdAt: Date.now() }
  write(dir, meta)
  return describe(dir, meta)
}

function storeChunk(st, input, actor) {
  return withUploadLock(st, input, actor, async (dir, meta, signal) => {
    if (meta.status !== 'PENDING') throwFail('part_claimed', 409)
    const { index, dataBase64 } = input
    if (!Number.isSafeInteger(index) || index < 0 || index >= meta.totalChunks) throwFail('upload_invalid_math')
    if (typeof dataBase64 !== 'string' || dataBase64.length > 1.5 * CHUNK_SIZE) throwFail('upload_part_invalid')
    const expected = Math.min(CHUNK_SIZE, meta.totalSize - index * CHUNK_SIZE)
    const bytes = Buffer.from(dataBase64, 'base64')
    if (bytes.length !== expected || bytes.toString('base64') !== dataBase64) throwFail('upload_part_invalid')
    const file = part(dir, index), temp = file + '.tmp'
    try {
      await writeFile(temp, bytes, { signal })
      signal.throwIfAborted()
      await rename(temp, file)
      meta.partVersions ??= {}
      meta.partVersions[index] = sha256Hex(bytes)
      write(dir, meta)
    } finally { rmSync(temp, { force: true }) }
    return { uploadId: meta.uploadId, index }
  })
}

async function assembleUploadParts(st, dir, meta, source, input, temp, signal) {
  const hash = createHash('sha256')
  let size = 0
  const output = await open(temp, 'w')
  try {
    const reader = source ? await open(source, 'r') : null
    try {
      if (reader && (await reader.stat()).size !== meta.totalSize) throwFail('material_version_changed', 409)
      for (let i = 0; i < meta.totalChunks; i++) {
        signal.throwIfAborted()
        const length = Math.min(CHUNK_SIZE, meta.totalSize - size)
        const data = reader
          ? await (async () => { const b = Buffer.alloc(length); const { bytesRead } = await reader.read(b); return b.subarray(0, bytesRead) })()
          : await readFile(part(dir, i), { signal })
        if (data.length !== length || (!reader && sha256Hex(data) !== meta.partVersions?.[i])) throwFail('upload_invalid_math')
        await output.writeFile(data)
        hash.update(data); size += data.length
      }
      if (reader && source !== st.localSource(meta, input.path)) throwFail('material_version_changed', 409)
    } finally { await reader?.close() }
  } finally { await output.close() }
  signal.throwIfAborted()
  if (size !== meta.totalSize) throwFail('upload_invalid_math')
  return hash.digest('hex')
}

function completeUpload(st, input, actor, local = false) {
  return withUploadLock(st, input, actor, async (dir, meta, signal) => {
    if (meta.status === 'COMPLETED') return describe(dir, meta)
    if (meta.status !== 'PENDING') throwFail('part_claimed', 409)
    if (input.totalSize !== undefined && meta.totalSize !== input.totalSize) throwFail('upload_invalid_math')
    if (!local && received(dir, meta).length !== meta.totalChunks) throwFail('upload_missing_parts', 409)
    let source
    if (local) { try { source = st.localSource(meta, input.path) } catch { throwFail('upload_forbidden', 403) } }
    const temp = join(dir, 'assembled.tmp')
    try {
      meta.status = 'ASSEMBLING'; write(dir, meta)
      const digest = await assembleUploadParts(st, dir, meta, source, input, temp, signal)
      loadUpload(st, input, actor)
      const item = st.materials.save(meta, temp, digest, source)
      meta.status = 'COMPLETED'; delete meta.partVersions; meta.itemId = item.itemId; write(dir, meta)
    } catch (error) {
      meta.status = 'FAILED'
      meta.error = signal.aborted ? 'upload_cancelled' : ['material_version_changed', 'material_case_limit', 'material_archive_confirm'].includes(error.code) ? error.code : 'upload_assembly_failed'
      write(dir, meta)
      atomicJson(join(dir, 'error.json'), { code: meta.error })
      rmSync(temp, { force: true })
      throwFail(meta.error, 409)
    }
    rmSync(join(dir, 'parts'), { recursive: true, force: true })
    return describe(dir, meta)
  })
}

function recoverStaleLocks(root) {
  for (const id of readdirSync(root).filter(valid)) {
    const dir = join(root, id), file = join(dir, 'lock')
    if (lstatSync(dir).isSymbolicLink() || !existsSync(file)) continue
    const pid = Number(readFileSync(file, 'utf8'))
    if (!Number.isSafeInteger(pid) || pid < 1) continue
    try { process.kill(pid, 0); continue } catch (error) { if (error.code !== 'ESRCH') throw error }
    const meta = read(join(dir, 'meta.json'))
    if (meta.status === 'ASSEMBLING') {
      meta.status = 'FAILED'; meta.error = 'upload_assembly_interrupted'
      atomicJson(join(dir, 'error.json'), { code: meta.error }); write(dir, meta)
    }
    rmSync(file)
  }
}

export function createUploadJobs({ dataDir, materials, authorize, localSource }) {
  const root = ensureDirSync(join(dataDir, 'uploads'))
  const st = { root, active: new Map(), materials, authorize, localSource }
  recoverStaleLocks(root)
  return {
    createUploadSession: (input, actor) => createUploadSession(st, input, actor),
    storeChunk: (input, actor) => storeChunk(st, input, actor),
    uploadStatus: (input, actor) => { const { dir, meta } = loadUpload(st, input, actor); return describe(dir, meta) },
    async cancelUpload(input, actor) {
      const { dir, meta } = loadUpload(st, input, actor)
      if (meta.status === 'COMPLETED') throwFail('part_claimed', 409)
      st.active.get(dir)?.abort()
      while (st.active.has(dir)) await new Promise((r) => setTimeout(r, 10))
      return withUploadLock(st, input, actor, (p, cur) => {
        if (cur.status === 'COMPLETED') throwFail('part_claimed', 409)
        rmSync(p, { recursive: true })
        return { uploadId: cur.uploadId, status: 'CANCELLED' }
      })
    },
    retryFailedUpload: (input, actor) => withUploadLock(st, input, actor, (dir, meta) => {
      if (meta.status !== 'FAILED') throwFail('upload_not_failed', 409)
      meta.status = 'PENDING'; delete meta.error; write(dir, meta); rmSync(join(dir, 'error.json'), { force: true })
      return describe(dir, meta)
    }),
    completeUpload: (input, actor) => completeUpload(st, input, actor),
    local: (input, actor) => completeUpload(st, input, actor, true),
    async close() { for (const c of st.active.values()) c.abort(); while (st.active.size) await new Promise((r) => setTimeout(r, 10)) },
  }
}
