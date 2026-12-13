import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'

const route = '/api/juscite-legal/source-settings'
const datePattern = /^\d{4}-\d{2}-\d{2}$/
const errorStates = new Set(['needs_login', 'blocked', 'page_changed', 'unknown', 'failed'])
const blank = () => ({ enabled: false, lastAttemptDate: null, lastClaimDate: null })
const problem = (code, status = 500) => Object.assign(new Error(code), { code, status })

export function sourceLocalDate(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

export function readSourceSettings(file) {
  let raw
  try { raw = readFileSync(file, 'utf8') }
  catch (error) {
    if (error.code === 'ENOENT') return blank()
    throw problem('source_settings_read_failed')
  }
  try {
    const value = JSON.parse(raw)
    if (!value || typeof value.enabled !== 'boolean' ||
        ![value.lastAttemptDate ?? null, value.lastClaimDate].every(date => date === null || typeof date === 'string' && datePattern.test(date))) {
      throw problem('source_settings_invalid')
    }
    return { enabled: value.enabled, lastAttemptDate: value.lastAttemptDate ?? null, lastClaimDate: value.lastClaimDate,
      ...(errorStates.has(value.lastError) ? { lastError: value.lastError } : {}) }
  } catch {
    throw problem('source_settings_invalid')
  }
}

export function saveSourceSettings(file, command, today = sourceLocalDate()) {
  const state = readSourceSettings(file)
  if (Object.keys(command).length === 1 && typeof command.enabled === 'boolean') {
    if (command.enabled === state.enabled) return state
    state.enabled = command.enabled
  } else if (Object.keys(command).length === 1 && errorStates.has(command.lastError)) {
    if (!state.enabled) throw problem('source_claim_disabled', 409)
    if (state.lastClaimDate === today || state.lastError === command.lastError) return state
    state.lastError = command.lastError
  } else if (Object.keys(command).length === 1 && ['reserve', 'confirm'].includes(command.operation)) {
    if (!state.enabled) throw problem('source_claim_disabled', 409)
    if (command.operation === 'reserve') {
      if (state.lastAttemptDate === today || state.lastClaimDate === today) return { ...state, reserved: false }
      state.lastAttemptDate = today
    } else {
      if (state.lastClaimDate === today) return state
      state.lastClaimDate = today
      delete state.lastError
    }
  } else {
    throw problem('source_settings_command_invalid', 400)
  }

  const tmp = file + '.' + randomUUID() + '.tmp'
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(tmp, JSON.stringify(state) + '\n', { flag: 'wx' })
    renameSync(tmp, file)
  } catch {
    throw problem('source_settings_write_failed')
  } finally {
    rmSync(tmp, { force: true })
  }
  return command.operation === 'reserve' ? { ...state, reserved: true } : state
}

export function mountSourceSettingsRoutes(ctx) {
  const getFile = () => {
    const dataDir = process.env.JUSCITE_DATA_DIR
    if (!dataDir) throw problem('source_settings_storage_unavailable', 503)
    return join(dataDir, 'legal', 'source-settings.json')
  }
  ctx.effect(() => {
    const handle = message => {
      if (message?.type !== 'juscite-source-claim-settings' || typeof message.id !== 'string') return
      let reply
      try {
        if (!['reserve', 'confirm'].includes(message.operation)) throw problem('source_settings_command_invalid', 400)
        reply = { state: saveSourceSettings(getFile(), { operation: message.operation }) }
      } catch (error) {
        reply = { error: error.code || 'source_settings_failed' }
      }
      if (process.connected) {
        process.send({ type: 'juscite-source-claim-result', id: message.id, ...reply }, error => {
          if (error && process.connected) console.warn('source_claim_result_delivery_failed')
        })
      }
    }
    if (!process.send) return
    process.on('message', handle)
    return () => process.off('message', handle)
  }, 'juscite-legal: private source claim state')
  ctx.effect(() => ctx.connection.fetch.register({
    path: route, methods: ['GET', 'POST'], requestBody: 'buffered',
    fetch: async request => {
      const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
      try {
        const file = getFile()
        if (request.method === 'GET') return json(readSourceSettings(file))
        const command = await request.json().catch(() => null)
        if (!command || typeof command !== 'object' || Object.keys(command).length !== 1 || (typeof command.enabled !== 'boolean' && !errorStates.has(command.lastError))) throw problem('source_settings_command_invalid', 400)
        return json(saveSourceSettings(file, command))
      } catch (error) {
        return json({ error: error.status ? error.code : 'source_settings_failed' }, error.status || 500)
      }
    },
  }), 'juscite-legal: source console settings')
}
