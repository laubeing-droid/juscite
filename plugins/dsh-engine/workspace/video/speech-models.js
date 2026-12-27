import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { open, appendFile } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { join, isAbsolute } from 'node:path'
import { createGunzip } from 'node:zlib'
import { pipeline } from 'node:stream/promises'

const catalog = JSON.parse(readFileSync(new URL('./source-catalog.json', import.meta.url)))
const { archive, files } = catalog
export const readSpeechCatalog = () => structuredClone(catalog)
export function failure(code, status = 400) { throw Object.assign(Error(code), { code, status }) }
export function atomic(path, value) { writeFileSync(path + '.tmp', JSON.stringify(value), { mode: 0o600 }); renameSync(path + '.tmp', path) }

async function check(path, entry, signal) {
  if (!existsSync(path) || statSync(path).size !== entry.bytes) failure('speech_size_invalid')
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(path, { signal })) hash.update(bytes)
  if (hash.digest('hex') !== entry.sha256) failure('speech_sha_invalid')
}

// Only the pinned tar is opened. Output names always come from the local catalog.
async function install(part, dir, signal) {
  await check(part, archive, signal)
  mkdirSync(dir)
  const tar = join(dir, 'verified.tar')
  await pipeline(createReadStream(part), createGunzip(), createWriteStream(tar), { signal })
  const fd = await open(tar)
  try {
    const header = Buffer.alloc(512)
    for (let pos = 0; (await fd.read(header, 0, 512, pos)).bytesRead === 512 && header[0];) {
      signal.throwIfAborted()
      const size = parseInt(header.toString('ascii', 124, 136), 8)
      const name = header.toString('utf8', 0, 100).split('\0')[0]
      const entry = files.find(f => f.path === name)
      if (!Number.isSafeInteger(size) || size < 0) failure('speech_tar_invalid')
      pos += 512
      if (entry) {
        if (size !== entry.bytes || header[156] !== 48) failure('speech_tar_invalid')
        mkdirSync(join(dir, name.split('/')[0]), { recursive: true })
        await pipeline(createReadStream(tar, { start: pos, end: pos + size - 1 }), createWriteStream(join(dir, name), { flags: 'wx' }), { signal })
      }
      pos += Math.ceil(size / 512) * 512
    }
  } finally { await fd.close() }
  rmSync(tar)
  for (const file of files) await check(join(dir, file.path), file, signal)
  atomic(join(dir, 'installed.json'), catalog)
}

function readMetadata(m) {
  const folder = m.dir()
  if (!folder) return null
  try {
    if (JSON.stringify(JSON.parse(readFileSync(join(folder, 'installed.json')))) !== JSON.stringify(catalog)) return null
    return JSON.stringify([m.active, ...files.map(f => {
      const st = statSync(join(folder, f.path), { bigint: true })
      return [st.size, st.mtimeNs, st.ctimeNs, st.ino].join('-')
    })])
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return null
    throw error
  }
}

async function verifyInstalled(m, signal) {
  const fingerprint = readMetadata(m), folder = m.dir()
  if (!folder) failure('speech_model_missing', 503)
  const rows = []
  for (const entry of files) {
    signal?.throwIfAborted()
    const path = join(folder, entry.path)
    try { await check(path, entry, signal); rows.push({ ...entry, status: 'verified' }) }
    catch (error) {
      signal?.throwIfAborted()
      rows.push({ ...entry, status: !existsSync(path) ? 'speech_model_missing' : error.code || 'speech_verify_failed' })
    }
  }
  if (folder !== m.dir() || m.closed || fingerprint !== readMetadata(m)) failure('speech_model_changed', 409)
  m.details = rows; m.verified = false
  const bad = rows.find(r => r.status !== 'verified')
  if (bad) failure(bad.status, 503)
  if (!fingerprint) failure('speech_manifest_invalid', 503)
  m.verified = fingerprint
}

function buildStatus(m) {
  const available = !!m.verified && m.verified === readMetadata(m)
  const error = m.issue || (!available && m.active ? 'speech_model_missing' : undefined)
  return {
    status: m.job?.state || (error ? 'failed' : available ? 'ready' : 'not_installed'), available, error,
    modelId: catalog.modelId, runtimeVersion: catalog.runtimeVersion, activeId: m.active,
    files: files.map((f, i) => ({ ...f, status: available ? 'verified' : m.details[i]?.status && m.details[i].status !== 'verified' ? m.details[i].status : 'not_verified' })),
    bytes: m.length(), total: archive.bytes, version: catalog.version, busy: !!m.job, downloadHost: new URL(archive.url).hostname,
  }
}

async function downloadArchive(m, signal) {
  if (!m.authorizeExternal || !m.fetchExternal) failure('speech_download_unavailable', 503)
  while (m.length() < archive.bytes) {
    const start = m.length(), end = Math.min(archive.bytes - 1, start + 4194303)
    signal.throwIfAborted()
    await m.authorizeExternal({ kind: 'speech-model', provider: new URL(archive.url).hostname })
    signal.throwIfAborted()
    const response = await m.fetchExternal(archive.url, {
      method: 'GET', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
      headers: { range: 'bytes=' + start + '-' + end, 'accept-encoding': 'identity' },
    })
    if (response.status !== 206 || response.headers.get('content-range') !== 'bytes ' + start + '-' + end + '/' + archive.bytes) failure('speech_range_invalid')
    const body = Buffer.from(await response.arrayBuffer())
    if (body.length !== end - start + 1) failure('speech_size_invalid')
    await appendFile(m.part, body)
  }
}

async function performAction(m, input, signal, stop) {
  if (input.action === 'verify') return verifyInstalled(m, signal)
  const old = m.dir()
  if (input.action === 'delete') {
    await stop(); signal.throwIfAborted()
    atomic(m.pointer, { id: null })
    m.active = null; m.verified = false; m.details = []
    if (old) rmSync(old, { recursive: true, force: true })
    rmSync(m.part, { force: true })
    return
  }
  const id = randomUUID(), stage = join(m.root, id)
  try {
    let file = m.part
    if (input.action === 'download') await downloadArchive(m, signal)
    else {
      if (typeof input.path !== 'string' || !isAbsolute(input.path) || !input.path.toLowerCase().endsWith('.tar.gz') || /^[\\/]{2}/.test(input.path)) failure('speech_import_path')
      file = input.path
    }
    m.job.state = 'verifying'
    await install(file, stage, signal)
    await stop(); signal.throwIfAborted()
    atomic(m.pointer, { id })
    m.active = id; m.verified = readMetadata(m); m.details = []
    rmSync(m.part, { force: true })
    if (old) rmSync(old, { recursive: true, force: true })
  } catch (error) {
    if (m.active !== id) rmSync(stage, { recursive: true, force: true })
    if (input.action === 'download' && ['speech_sha_invalid', 'speech_size_invalid'].includes(error.code)) rmSync(m.part, { force: true })
    throw error
  }
}

export function createSpeechModelManager({ dataDir, authorizeExternal, fetchExternal }) {
  const root = join(dataDir, 'video', 'speech-models')
  mkdirSync(root, { recursive: true })
  const pointer = join(root, 'active.json'), part = join(root, 'archive.part')
  const m = {
    root, pointer, part, authorizeExternal, fetchExternal,
    active: existsSync(pointer) ? JSON.parse(readFileSync(pointer)).id : null,
    job: null, issue: undefined, verified: false, closed: false, details: [],
    length: () => existsSync(part) ? statSync(part).size : 0,
    dir: () => m.active && /^[a-f0-9-]{36}$/.test(m.active) ? join(root, m.active) : null,
  }
  const cancel = async () => { m.job?.controller.abort(); await m.job?.done; return buildStatus(m) }
  return {
    status: () => buildStatus(m), cancel,
    async inspect(signal) {
      if (!m.job && m.active && (!m.verified || m.verified !== readMetadata(m))) {
        try { await verifyInstalled(m, signal); m.issue = undefined }
        catch (error) { if (!error.code?.startsWith('speech_')) throw error; m.issue = error.code }
      }
      return buildStatus(m)
    },
    async close() { m.closed = true; await cancel() },
    async model() {
      if (m.closed || m.job) failure('speech_busy', 409)
      if (!m.verified || m.verified !== readMetadata(m)) await verifyInstalled(m)
      if (m.job || m.closed) failure('speech_busy', 409)
      return m.dir()
    },
    start(input, stop) {
      if (input.action === 'cancel') return cancel()
      if (m.closed || m.job) failure('speech_busy', 409)
      if (!['download', 'import', 'delete', 'verify'].includes(input.action)) failure('speech_action_invalid')
      m.issue = undefined
      const controller = new AbortController()
      m.job = { controller, state: { verify: 'verifying', download: 'downloading', import: 'importing', delete: 'deleting' }[input.action] }
      m.job.done = performAction(m, input, controller.signal, stop).catch(e => {
        m.issue = controller.signal.aborted ? 'speech_cancelled' : e.name === 'TimeoutError' ? 'speech_download_timeout' : e.code?.startsWith('speech_') ? e.code : 'speech_model_operation_failed'
      }).finally(() => { m.job = null })
      return buildStatus(m)
    },
  }
}
