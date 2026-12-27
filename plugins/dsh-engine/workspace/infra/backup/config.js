/** Backup configuration sanitization and safe restore merge helpers for backup.js. */
import { readFileSync } from 'node:fs'

export const errorOf = (code, message, status = 400) => Object.assign(new Error(message), { code, status })

export const credentialField = name =>
  /(?:apikey|password|passwd|secret|token|authorization|credential|credentials|cookie|cookies|privatekey|keychain)$/i.test(name.replace(/[^a-z0-9]/gi, ''))

// Existing owners' storage/execution/connection authorities must not be rebound by an archive.
const PINNED_FIELDS = new Set([
  'source', 'dataDir', 'dbPath', 'sqlitePath', 'binaryPath', 'codexBinaryPath',
  'pythonLauncher', 'nodeExecutable', 'pythonExecutable', 'webRoot', 'packageRoot', 'repoRoot',
  'anonymizerRoot', 'vaultDir', 'rulesFile', 'customRoot', 'trashRoot', 'mirrorRoot',
  'workspaceRoot', 'defaultWorkspaceRoot', 'activeWorkspaceRoot', 'workspaces',
  'baseUrl', 'endpoint', 'providerId', 'bundledSource', 'installedSource',
])
const PROJECTION_FIELDS = new Set(['credentialsRedacted', 'credentialStatus', 'accessProtectionConfigured', 'nativeAudit'])
const PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/** Only configuration values use this filter; business document text is not rewritten. */
export function sanitizeBackupConfiguration(value) {
  if (Array.isArray(value)) return value.map(sanitizeBackupConfiguration)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !credentialField(key) && !PROJECTION_FIELDS.has(key))
        .map(([key, item]) => [key, sanitizeBackupConfiguration(item)]),
    )
  }
  if (typeof value === 'string' && /^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value)
      url.username = ''; url.password = ''
      for (const key of [...url.searchParams.keys()]) if (credentialField(key)) url.searchParams.delete(key)
      return url.toString()
    } catch { return value }
  }
  return value
}

/** Closed MCP preferences: no credentials, executable arguments, addresses, workspace authority or activation state may enter an archive. */
export function sanitizeMcpPreferences(value = {}) {
  const search = {}
  const input = value.search || {}
  if (typeof input.enabled === 'boolean') search.enabled = input.enabled
  if (['direct', 'search', 'auto'].includes(input.mode)) search.mode = input.mode
  for (const key of ['autoThresholdToolCount', 'topKDefault', 'topKMax', 'minScore']) {
    if (typeof input[key] === 'number' && Number.isFinite(input[key]) && input[key] >= 0) search[key] = input[key]
  }
  if (input.bm25 && typeof input.bm25 === 'object') {
    search.bm25 = Object.fromEntries(
      ['k1', 'b']
        .filter(key => typeof input.bm25[key] === 'number' && Number.isFinite(input.bm25[key]) && input.bm25[key] >= 0)
        .map(key => [key, input.bm25[key]]),
    )
  }
  const servers = {}
  for (const [id, server] of Object.entries(value.servers || {})) {
    if (!server || typeof server !== 'object' || Array.isArray(server)) continue
    const row = {}
    if (typeof server.timeoutMs === 'number' && Number.isFinite(server.timeoutMs) && server.timeoutMs > 0) row.timeoutMs = server.timeoutMs
    if (typeof server.prewarm === 'boolean') row.prewarm = server.prewarm
    Object.defineProperty(servers, id, { value: row, enumerable: true, configurable: true, writable: true })
  }
  return { search, servers, ...(['pkulaw', 'wk'].includes(value.primaryLegalSource) ? { primaryLegalSource: value.primaryLegalSource } : {}) }
}

/** Called by the shell before applying returned public configuration through its owners. */
export function readRestoredConfiguration(item) {
  return {
    restoreKey: item.restoreKey,
    mode: item.mode,
    value: sanitizeBackupConfiguration(JSON.parse(readFileSync(item.path, 'utf8'))),
  }
}

function mergeMcpSettings(current, incoming, mode, skipped) {
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming) || !incoming.servers || typeof incoming.servers !== 'object' || Array.isArray(incoming.servers)) {
    throw errorOf('backup_configuration_invalid', 'MCP 公共偏好形态不受支持。')
  }
  const saved = sanitizeMcpPreferences(incoming)
  const value = structuredClone(current)
  const applyPrefs = (local, restored) => {
    const output = { ...local }
    for (const [key, item] of Object.entries(restored)) if (mode === 'replace' || output[key] === undefined) output[key] = structuredClone(item)
    return output
  }
  value.search = applyPrefs(value.search || {}, saved.search)
  if (saved.search.bm25) value.search.bm25 = applyPrefs(current.search?.bm25 || {}, saved.search.bm25)
  for (const [id, row] of Object.entries(saved.servers)) {
    if (!Object.hasOwn(value.servers || {}, id)) skipped.push('mcp.servers:' + id)
    else value.servers[id] = applyPrefs(value.servers[id], row)
  }
  if (saved.primaryLegalSource && (mode === 'replace' || value.primaryLegalSource === undefined)) value.primaryLegalSource = saved.primaryLegalSource
  return { value, skipped }
}

const hasProtectedContent = value => Boolean(
  value && typeof value === 'object'
  && Object.entries(value).some(([key, item]) => credentialField(key) || PINNED_FIELDS.has(key) || hasProtectedContent(item)),
)

function mergeKnownRows(local, saved, identity, path, ctx) {
  if (new Set(local.map(row => row?.[identity])).size !== local.length) {
    throw errorOf('backup_configuration_invalid', '当前公共配置的身份不唯一。')
  }
  const rows = new Map()
  for (const row of saved) {
    const id = row?.[identity]
    if (typeof id !== 'string' || rows.has(id)) throw errorOf('backup_configuration_invalid', '公共配置含缺失或重复的身份。')
    rows.set(id, row)
    if (!local.some(item => item?.[identity] === id)) ctx.skipped.push(path + ':' + id)
  }
  return local.map(row => rows.has(row[identity]) ? { ...mergeConfigNode(row, rows.get(row[identity]), path, ctx), [identity]: row[identity] } : structuredClone(row))
}

function mergeConfigNode(local, saved, path, ctx) {
  if (Array.isArray(saved)) {
    if (Array.isArray(local) && hasProtectedContent(local)) {
      if ([...local, ...saved].every(row => row && typeof row.id === 'string' && row.id.length)) return mergeKnownRows(local, saved, 'id', path, ctx)
      ctx.skipped.push(path)
      return structuredClone(local)
    }
    return ctx.mode === 'merge' && local !== undefined ? structuredClone(local) : saved.map(item => mergeConfigNode(undefined, item, path + '[]', ctx))
  }
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
    const output = local && typeof local === 'object' && !Array.isArray(local) ? structuredClone(local) : {}
    for (const [key, value] of Object.entries(saved)) {
      if (credentialField(key) || PINNED_FIELDS.has(key) || PROJECTION_FIELDS.has(key)
        || (ctx.restoreKey === 'plugins' && path === 'plugins' && key === 'disabled')
        || PROTO_KEYS.has(key)) continue
      if (path === 'provider' && key === 'providers' && Array.isArray(value)) {
        output.providers = mergeKnownRows(Array.isArray(output.providers) ? output.providers : [], value, 'id', path + '.providers', ctx)
      } else output[key] = mergeConfigNode(output[key], value, path ? path + '.' + key : key, ctx)
    }
    return output
  }
  return ctx.mode === 'merge' && local !== undefined ? structuredClone(local) : structuredClone(saved)
}

/** Merge public preferences while keeping current credentials and installed identities. */
export function mergeRestoredConfiguration(current, incoming, { restoreKey, mode }) {
  if (!['plugins', 'shell-settings', 'mcp-settings'].includes(restoreKey) || !['merge', 'replace'].includes(mode)) {
    throw errorOf('backup_configuration_invalid', '公共配置恢复类型或模式不受支持。')
  }
  const skipped = []
  if (restoreKey === 'mcp-settings') return mergeMcpSettings(current, incoming, mode, skipped)
  const saved = sanitizeBackupConfiguration(incoming)
  const ctx = { restoreKey, mode, skipped }
  if (restoreKey === 'plugins') {
    if (current?.version !== 1 || saved?.version !== 1 || !Array.isArray(current.plugins) || !Array.isArray(saved.plugins)) {
      throw errorOf('backup_configuration_invalid', '插件清单版本或形态不受支持。')
    }
    const savedPlugins = saved.plugins.map(row => {
      const installed = current.plugins.find(local => local.bundledSource && local.bundledSource === row.bundledSource)
      return installed ? { ...row, source: installed.source } : row
    })
    return { value: { ...structuredClone(current), plugins: mergeKnownRows(current.plugins, savedPlugins, 'source', 'plugins', ctx) }, skipped }
  }
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw errorOf('backup_configuration_invalid', '设置快照形态不受支持。')
  return { value: mergeConfigNode(current, saved, '', ctx), skipped }
}
