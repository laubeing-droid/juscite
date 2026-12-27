import { createRequire } from 'node:module'
import { basename, join, resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { nowIso, readJsonSync, writeJsonAtomicSync } from '../lib/shared.js'
import { wsError } from './files-common.js'

const require = createRequire(import.meta.url)
const { WorkspaceSync } = require('../upstream/workspace-sync/sync.js')
const { SyncStore } = require('../upstream/workspace-sync/syncstore.js')
const wsfetch = require('../upstream/workspace-sync/wsfetch.js')

function readSyncConfig(configPath) {
  const j = configPath ? readJsonSync(configPath, null) : null
  return j && typeof j === 'object' && j.profiles && typeof j.profiles === 'object'
    ? { active: j.active ?? null, profiles: j.profiles }
    : { active: null, profiles: {} }
}

function createTransport(assertOutbound, fetchImpl) {
  const gateHost = async (hostname) => {
    if (typeof assertOutbound === 'function') { await assertOutbound(hostname); return }
    throw wsError('outbound_gate_unavailable', '出站授权闸未接线，拒绝外发', 503)
  }
  return {
    authorize: (hostname) => gateHost(hostname),
    async fetch(url, init = {}) {
      const u = new URL(url)
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw wsError('sync_url_rejected', '同步仅允许 http/https 端点', 400)
      await gateHost(u.hostname)
      return (fetchImpl || globalThis.fetch)(u, { ...init, redirect: 'error' })
    },
    async put(url, abs, size, contentType, onProgress, signal, opts = {}) {
      const u = new URL(url)
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw wsError('sync_url_rejected', '上传仅允许 http/https 端点', 400)
      return wsfetch.putFile(url, abs, size, contentType, onProgress, signal, { ifMatch: opts.ifMatch, authorize: (h) => gateHost(h) })
    },
  }
}

export async function activateSyncProfile(ctx) {
  const key = ctx.syncConfig.active
  const cfg = key ? ctx.syncConfig.profiles[key] : null
  if (!cfg) { ctx.syncRuntime = null; return null }
  let token = ''
  try { token = ctx.keychain?.get ? String((await ctx.keychain.get(cfg.credentialRef)) || '') : '' } catch { token = '' }
  ctx.syncRuntime = { scopeKey: key, enabled: cfg.enabled === true && token !== '', token }
  if (!ctx.sync || !cfg.enabled) { ctx.sync?.stop?.(); return cfg }
  if (existsSync(cfg.root)) ctx.sync.refresh()
  else ctx.sync.stop()
  return cfg
}

export function syncStatusView(ctx) {
  if (!ctx.sync) return { state: 'unavailable', error: 'sync_unavailable', held: [], waiting: [], pending: [], enabled: false }
  const cfg = ctx.syncConfig.active ? ctx.syncConfig.profiles[ctx.syncConfig.active] : null
  const base = ctx.sync.status()
  if (!cfg) return { ...base, state: base.state === 'error' ? base.state : 'disabled', enabled: false, notifications: ctx.syncNotifications.length }
  if (!cfg.enabled) return { ...base, state: base.state === 'error' ? base.state : 'disabled', enabled: false, profileId: cfg.profileId, workspaceId: cfg.workspaceId, notifications: ctx.syncNotifications.length }
  const state = base.state === 'disabled' || base.state === 'unavailable' ? 'unavailable' : base.state
  return {
    ...base, state, enabled: true, profileId: cfg.profileId, workspaceId: cfg.workspaceId, notifications: ctx.syncNotifications.length,
    ...(state === 'unavailable' && !ctx.syncRuntime?.token ? { error: 'sync_credential_missing' } : {}),
  }
}

export async function configureSync(ctx, bound, q) {
  if (!ctx.sync) throw wsError('sync_unavailable', '同步存储未配置（dataDir 缺失）', 503)
  let endpoint
  try { endpoint = new URL(String(q?.endpoint ?? '')) } catch { throw wsError('sync_endpoint_invalid', '请提供合法的同步端点（http/https）', 400) }
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password) throw wsError('sync_endpoint_invalid', '同步端点须为 http/https 且不得内嵌凭据', 400)
  if ((endpoint.pathname && endpoint.pathname !== '/') || endpoint.search || endpoint.hash) throw wsError('sync_endpoint_invalid', '同步端点只能是协议+主机(+/端口)的根地址', 400)
  const profileId = String(q?.profile_id ?? q?.profileId ?? 'default').trim()
  const workspaceId = String(q?.workspace_id ?? q?.workspaceId ?? bound.caseId).trim()
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(profileId) || !/^[A-Za-z0-9._-]{1,64}$/.test(workspaceId)) throw wsError('sync_scope_invalid', 'profileId/workspaceId 只允许字母数字与 . _ -（≤64）', 400)
  const scopeKey = `${profileId}/${workspaceId}`
  const credentialRef = `workspace.sync.credential.${profileId}.${workspaceId}`
  const prev = ctx.syncConfig.profiles[scopeKey]
  if (q?.credential !== undefined && q.credential !== null) {
    if (typeof q.credential !== 'string' || !q.credential) throw wsError('sync_credential_invalid', '凭据须为非空字符串', 400)
    if (typeof ctx.keychain?.set !== 'function') throw wsError('sync_keychain_unavailable', '系统密钥桥不可用，凭据不落明文配置', 503)
    await ctx.keychain.set(credentialRef, q.credential)
  }
  const enabled = q?.enabled === true
  const profile = {
    profileId, workspaceId, caseId: bound.caseId, root: bound.root, rootName: bound.rootName || basename(bound.root),
    endpoint: endpoint.origin, domain: endpoint.hostname, credentialRef, enabled, watch: q?.watch === true, updatedAt: nowIso(),
  }
  const rootChanged = !!prev && (resolve(prev.root) !== resolve(profile.root) || prev.endpoint !== profile.endpoint)
  ctx.syncConfig.profiles[scopeKey] = profile
  ctx.syncConfig.active = enabled ? scopeKey : ctx.syncConfig.active
  if (ctx.syncConfigPath) writeJsonAtomicSync(ctx.syncConfigPath, ctx.syncConfig, 0o600)
  ctx.syncNotifications = []
  if (rootChanged && typeof ctx.sync.resetForRootChange === 'function') ctx.sync.resetForRootChange(scopeKey)
  await activateSyncProfile(ctx)
  return {
    configured: true, profileId, workspaceId, scopeKey, enabled, watch: profile.watch,
    credentialStored: !!(await ctx.keychain?.get?.(credentialRef).catch(() => '')) || q?.credential !== undefined,
    sync: syncStatusView(ctx),
  }
}

export async function syncRun(ctx, bound, q) {
  if (!ctx.sync) throw wsError('sync_unavailable', '同步存储未配置', 503)
  const cfg = ctx.syncConfig.active ? ctx.syncConfig.profiles[ctx.syncConfig.active] : null
  if (!cfg || cfg.caseId !== bound.caseId || resolve(cfg.root) !== resolve(bound.root)) throw wsError('sync_not_configured', '本案件尚未配置同步 profile（须先显式 configure/enable）', 409)
  if (cfg.enabled !== true) throw wsError('sync_disabled', '同步未启用；默认本地不外发', 409)
  if (!ctx.syncRuntime?.token) await activateSyncProfile(ctx)
  const mode = ['full', 'down', 'lock'].includes(q?.mode) ? q.mode : 'down'
  return { sync: syncStatusView(ctx), status: await ctx.sync.trigger(mode) }
}

export function createSyncState({ syncDir, keychain, assertOutbound, fetchImpl }) {
  const syncConfigPath = syncDir ? join(syncDir, 'config.json') : null
  const ctx = { syncDir, syncConfigPath, keychain, syncRuntime: null, syncConfig: readSyncConfig(syncConfigPath), syncNotifications: [], sync: null }
  if (syncDir) {
    ctx.sync = new WorkspaceSync({
      store: new SyncStore(syncDir),
      getScope: () => {
        if (!ctx.syncRuntime?.enabled || !ctx.syncRuntime.token) return null
        const cfg = ctx.syncConfig.profiles[ctx.syncRuntime.scopeKey]
        if (!cfg || cfg.enabled !== true) return null
        return {
          scopeKey: ctx.syncRuntime.scopeKey, profileId: cfg.profileId, workspaceId: cfg.workspaceId, root: cfg.root,
          origin: cfg.endpoint, token: ctx.syncRuntime.token, enabled: true, watch: cfg.watch === true,
          headers: { token: ctx.syncRuntime.token, Domain: cfg.domain || new URL(cfg.endpoint).hostname, 'X-WorkspaceSync-Version': 'juscite-workspace/0.1' },
        }
      },
      transport: createTransport(assertOutbound, fetchImpl),
      onNotify: (payload) => { ctx.syncNotifications.push({ ...payload, at: nowIso() }); if (ctx.syncNotifications.length > 50) ctx.syncNotifications.shift() },
    })
    const cfg = ctx.syncConfig.active ? ctx.syncConfig.profiles[ctx.syncConfig.active] : null
    if (cfg?.enabled === true) void activateSyncProfile(ctx)
  }
  return ctx
}
