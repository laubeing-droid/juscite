import { createReadStream, createWriteStream, existsSync, lstatSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const invalid = code => { throw Object.assign(new Error(code), { code }) }
const snapshot = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.zip$/
const credential = 'workspace.backup.webdav'
const maxSize = 64 * 1024 ** 3

export function savePreferences(file, value) {
  const temp = file + '.' + randomUUID()
  try {
    writeFileSync(temp, JSON.stringify(value), { mode: 0o600, flag: 'wx' })
    renameSync(temp, file)
  } finally { rmSync(temp, { force: true }) }
}

async function readLimitedResponse(response, limit) {
  const reader = response.body?.getReader()
  if (!reader) return ''
  const chunks = []
  let length = 0
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      length += chunk.value.length
      if (length > limit) invalid('SYNC_RESPONSE_TOO_LARGE')
      chunks.push(chunk.value)
    }
  } finally {
    try { await reader.cancel() } finally { reader.releaseLock() }
  }
  return Buffer.concat(chunks).toString('utf8')
}

function rootOf({ endpoint, directory, username }) {
  let base
  try { base = new URL(endpoint) } catch { invalid('SYNC_ENDPOINT_MISSING') }
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash ||
      !username || typeof username !== 'string' || /[:\r\n]/.test(username) ||
      typeof directory !== 'string' || !/^[\w-]{1,72}$/.test(directory)) invalid('SYNC_CONNECTION_MISSING')
  return base.href.replace(/\/+$/, '') + '/' + directory + '/'
}

class WebDavAdapter {
  constructor(connection, password, request) {
    this.base = rootOf(connection)
    this.root = this.base + 'backups/'
    this.authorization = 'Basic ' + Buffer.from(connection.username + ':' + password).toString('base64')
    this.request = request
  }
  async #send(key, method, signal, headers = {}, body) {
    if (key && !snapshot.test(key.replace(/\.part$/, ''))) invalid('SYNC_INVALID_KEY')
    return this.#sendUrl(this.root + key, method, signal, headers, body)
  }
  async #sendUrl(url, method, signal, headers, body) {
    signal.throwIfAborted()
    const response = await this.request(url, { method, headers: { ...headers, Authorization: this.authorization }, body, signal, redirect: 'error', duplex: 'half' })
    const status = response.status
    if (!(method === 'GET' && status === 200 || method === 'PROPFIND' && status === 207)) await response.body?.cancel()
    if (status === 401 || status === 403) invalid(status === 401 ? 'SYNC_AUTHENTICATION_FAILED' : 'SYNC_PERMISSION_DENIED')
    if (status >= 300 && status < 400) invalid('SYNC_REDIRECT_REFUSED')
    if (status === 409) invalid('SYNC_REMOTE_DIRECTORY_MISSING')
    if (status === 507) invalid('SYNC_QUOTA_EXCEEDED')
    if (status === 412) invalid('SYNC_REMOTE_CONFLICT')
    return response
  }
  async prepare(signal) {
    for (const url of [this.base, this.root]) {
      const response = await this.#sendUrl(url, 'MKCOL', signal)
      if (response.status === 405) {
        const test = await this.#sendUrl(url, 'PROPFIND', signal, { Depth: '0' })
        if (test.status !== 207) invalid('SYNC_REMOTE_DIRECTORY_INVALID')
        const xml = await readLimitedResponse(test, 4 * 1024 * 1024)
        if (/<!DOCTYPE|<!ENTITY/i.test(xml) || !/<(?:[\w-]+:)?collection[\s/>]/i.test(xml)) invalid('SYNC_REMOTE_DIRECTORY_INVALID')
      } else if (response.status === 404) invalid('SYNC_REMOTE_DIRECTORY_MISSING')
      else if (![201, 204].includes(response.status)) invalid('SYNC_REMOTE_WRITE_FAILED')
    }
  }
  async list(signal) {
    const response = await this.#send('', 'PROPFIND', signal, { Depth: '1' })
    if (response.status === 404) return []
    if (response.status !== 207) invalid('SYNC_REMOTE_READ_FAILED')
    const xml = await readLimitedResponse(response, 4 * 1024 * 1024)
    if (/<!DOCTYPE|<!ENTITY/i.test(xml) || !/^\s*(?:<\?xml[^>]*>\s*)?<(?:[\w-]+:)?multistatus[\s/>]/i.test(xml)) invalid('SYNC_INVALID_RESPONSE')
    const keys = new Set()
    for (const [, href] of xml.matchAll(/<(?:[\w-]+:)?href>([^<]+)<\//gi)) {
      let url
      try { url = new URL(href.trim(), this.root) } catch { invalid('SYNC_INVALID_RESPONSE') }
      if (!url.href.startsWith(this.root)) continue
      const key = url.href.slice(this.root.length)
      if (snapshot.test(key)) keys.add(key)
    }
    return [...keys]
  }
  async write(file, signal) {
    await this.prepare(signal)
    signal.throwIfAborted()
    const key = randomUUID() + '.zip'
    const temp = key + '.part'
    const source = createReadStream(file, { signal })
    const stream = Readable.toWeb(source)
    let publishing = false
    try {
      const put = await this.#send(temp, 'PUT', signal, { 'If-None-Match': '*', 'Content-Length': String(lstatSync(file).size) }, stream)
      if (put.status === 404) invalid('SYNC_REMOTE_DIRECTORY_MISSING')
      if (![200, 201, 204].includes(put.status) || !source.readableEnded) invalid('SYNC_REMOTE_WRITE_FAILED')
      signal.throwIfAborted()
      publishing = true
      const move = await this.#send(temp, 'MOVE', signal, { Destination: this.root + key, Overwrite: 'F' })
      if (![200, 201, 204].includes(move.status)) invalid('SYNC_REMOTE_WRITE_FAILED')
      return { key }
    } catch (error) {
      source.destroy()
      if (publishing || error.code !== 'SYNC_REMOTE_CONFLICT') {
        const cleanup = AbortSignal.timeout(5000)
        const pending = [temp]
        if (publishing && signal.aborted && error.code !== 'SYNC_REMOTE_CONFLICT') pending.push(key)
        for (const path of pending) {
          const removed = await this.#send(path, 'DELETE', cleanup)
          if (![200, 202, 204, 404].includes(removed.status)) invalid('SYNC_REMOTE_DELETE_FAILED')
        }
      }
      throw error
    }
  }
  async read(key, dir, signal) {
    if (typeof key !== 'string' || !snapshot.test(key)) invalid('SYNC_INVALID_KEY')
    const response = await this.#send(key, 'GET', signal)
    if (response.status !== 200 || !response.body) invalid('SYNC_REMOTE_READ_FAILED')
    const archivePath = join(dir, randomUUID() + '.zip')
    const temp = archivePath + '.part'
    let bytes = 0
    try {
      await pipeline(Readable.fromWeb(response.body), async function* (chunks) {
        for await (const chunk of chunks) {
          bytes += chunk.length
          if (bytes > maxSize) invalid('SYNC_RESPONSE_TOO_LARGE')
          yield chunk
        }
      }, createWriteStream(temp, { flags: 'wx', mode: 0o600 }), { signal })
      if (!bytes || response.headers.has('content-length') && Number(response.headers.get('content-length')) !== bytes) invalid('SYNC_REMOTE_READ_FAILED')
      signal.throwIfAborted()
      renameSync(temp, archivePath)
      return { archivePath }
    } finally { rmSync(temp, { force: true }) }
  }
}

export function createWebDavAdapter({ fetch }) {
  return (connection, password) => new WebDavAdapter(connection, password, fetch)
}

const readSyncConfig = file => existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { enabled: false, directory: 'Juscite' }

async function readStoredSecret(keychain, settings) {
  const value = await keychain.get(credential)
  if (!value) return
  const stored = JSON.parse(value)
  if (stored.root === rootOf(settings) && stored.username === settings.username) return stored.password
}

async function applySyncConfig(state, settings, params) {
  if (params.enabled === false) {
    savePreferences(state.file, { enabled: false, directory: 'Juscite' })
    await state.keychain.delete(credential)
    return { ok: true }
  }
  if (params.enabled !== true) invalid('SYNC_CONNECTION_MISSING')
  const { endpoint, username, directory, password } = params
  const next = { enabled: true, endpoint, username, directory }
  const root = rootOf(next)
  if (typeof password === 'string' && password) await state.keychain.set(credential, JSON.stringify({ root, username, password }))
  else if (!await readStoredSecret(state.keychain, next)) invalid('SYNC_CREDENTIAL_REQUIRED')
  if (settings.enabled && rootOf(settings) === root && username === settings.username) next.lastSync = settings.lastSync
  savePreferences(state.file, next)
  return { ok: true }
}

async function runDavTransfer(state, settings, action, params, signal) {
  if (!settings.enabled) invalid('SYNC_CONNECTION_MISSING')
  const password = await readStoredSecret(state.keychain, settings)
  if (!password) invalid('SYNC_CREDENTIAL_REQUIRED')
  const dav = state.adapter(settings, password)
  if (action === 'list') return { ok: true, items: await dav.list(signal) }
  let result
  if (action === 'upload') {
    const job = state.getArchive(params.job)
    if (job.operation !== 'export' || job.status !== 'completed') invalid('SYNC_INVALID_KEY')
    const path = join(job.target, 'Juscite-backup.zip')
    const stat = lstatSync(path)
    if (!stat.isFile() || stat.nlink !== 1 || realpathSync(path) !== path || !stat.size || stat.size > maxSize) invalid('SYNC_INVALID_KEY')
    result = await dav.write(path, signal)
  } else if (action === 'download') result = await dav.read(params.key, state.dir, signal)
  else invalid('SYNC_INVALID_KEY')
  savePreferences(state.file, { ...settings, lastSync: new Date().toISOString() })
  return { ok: true, ...result }
}

async function runHubAction(state, action, params = {}) {
  if (action === 'cancel') {
    if (state.active && !state.active.configuring) { state.active.controller.abort(); await state.active.done }
    return { ok: true }
  }
  if (state.active) invalid('SYNC_BUSY')
  const controller = new AbortController()
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(120000)])
  let finish
  state.active = { controller, configuring: action === 'config', done: new Promise(resolve => { finish = resolve }) }
  try {
    const settings = readSyncConfig(state.file)
    return action === 'config'
      ? await applySyncConfig(state, settings, params)
      : await runDavTransfer(state, settings, action, params, signal)
  } catch (error) {
    if (error.code === 'SYNC_REMOTE_DELETE_FAILED') throw error
    if (controller.signal.aborted) invalid('SYNC_CANCELLED')
    if (signal.aborted) invalid('SYNC_TIMEOUT')
    if (error.code === 'web_redirect_blocked') invalid('SYNC_REDIRECT_REFUSED')
    if (/^SYNC_[A-Z_]+$/.test(error.code)) throw error
    invalid(action === 'config' ? 'SYNC_CREDENTIAL_INVALID' : 'SYNC_NETWORK_ERROR')
  } finally { state.active = undefined; finish() }
}

export function createSyncHub({ adapter, getArchive, keychain, dir }) {
  const state = { adapter, getArchive, keychain, dir, file: join(dir, 'webdav.json'), active: undefined }
  async function status() {
    const settings = readSyncConfig(state.file)
    let stateName = 'disabled'
    if (settings.enabled) {
      try { stateName = await readStoredSecret(keychain, settings) ? 'ready' : 'missing' } catch { stateName = 'unavailable' }
    }
    return { ok: true, ...settings, state: stateName, busy: !!state.active }
  }
  return { status, run: (action, params = {}) => runHubAction(state, action, params) }
}

export function mountBackupSyncRoutes(ctx, hub) {
  if (!hub) return null
  ctx.effect(() => async () => { await hub.run('cancel').catch(() => {}) })
  return hub
}
