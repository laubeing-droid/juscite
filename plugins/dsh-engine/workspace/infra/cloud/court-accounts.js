// ── P11-W55（A0410）：外部账号凭证引用分组 + 成功统计 + 批量登录（最多 5 账号）──
// 语义来源：RulesHybridSystem backend/apps/organization/models/credential.py 与 manual_captcha_service.py
// 许可：MIT + 附加限制条款 · ADDITIONAL RESTRICTIONS（2026-11-29 起适用）；原密文 DB 与 private token 历史不迁。
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { nowIso, sha256Hex, writeJsonAtomicSync } from '../../lib/shared.js'

const COURT_ZXFW_LOGIN_URL = 'https://zxfw.court.gov.cn/zxfw/'
const MAX_BATCH_ACCOUNTS = 5
const safeId = value => typeof value === 'string' && /^[\w.-]{1,96}$/.test(value)

function reject(message, status = 400) {
  throw Object.assign(new Error(message), { integrationError: true, status })
}

export function redactSecrets(text, secrets = []) {
  let out = String(text ?? '')
  for (const s of secrets) {
    if (typeof s === 'string' && s.length >= 4) {
      out = out.split(s).join('[REDACTED]')
      if (s.length >= 6) out = out.split(s.slice(0, 6)).join('[REDACTED_PREFIX]')
    }
  }
  return out
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/(password|passwd|pwd|token|secret)\s*[:=]\s*["']?[^\s"',;}]+/gi, '$1=[REDACTED]')
}

const accountIdOf = (owner, provider, account) => 'acct_' + sha256Hex(`${owner}\0${provider}\0${account}`).slice(0, 16)

function sanitizeAccountPublic(row, actorId) {
  return {
    id: row.id, owner: row.owner, provider: row.provider, account: row.account, scope: row.scope,
    hasSecret: Boolean(row.secretRef), lastAttemptAt: row.lastAttemptAt || null, lastResult: row.lastResult || null,
    successCount: Number(row.successCount || 0), attemptCount: Number(row.attemptCount || 0),
    successRate: row.attemptCount > 0 ? Number((row.successCount / row.attemptCount).toFixed(4)) : 0,
    canEdit: row.owner === actorId, createdAt: row.createdAt, updatedAt: row.updatedAt,
    manualLoginUrl: row.provider === 'court_zxfw' ? COURT_ZXFW_LOGIN_URL : '',
  }
}

function loadStore(storePath) {
  if (!existsSync(storePath)) return { version: 1, accounts: [] }
  try {
    const parsed = JSON.parse(readFileSync(storePath, 'utf8'))
    return { version: 1, accounts: Array.isArray(parsed?.accounts) ? parsed.accounts : [] }
  } catch { reject('integrations_store_corrupt', 500) }
}

const saveStore = (storePath, state) => writeJsonAtomicSync(storePath, state, 0o600)

function appendLog(st, entry, secrets = []) {
  st.logs.push({ at: nowIso(), ...entry, message: redactSecrets(entry.message || '', secrets) })
  if (st.logs.length > 500) st.logs.splice(0, st.logs.length - 500)
}

async function upsertAccount(st, { actorId = 'local-owner', provider = 'court_zxfw', account, secret, scope = 'private' } = {}) {
  const acc = String(account ?? '').trim(), prov = String(provider ?? 'court_zxfw').trim()
  const vis = scope === 'team-visible' ? 'team-visible' : 'private'
  if (!acc) reject('account_required', 400)
  if (!safeId(prov)) reject('provider_invalid', 400)
  const state = loadStore(st.storePath), id = accountIdOf(actorId, prov, acc)
  const teamOther = state.accounts.find(r => r.provider === prov && r.account === acc && r.owner !== actorId && r.scope === 'team-visible')
  if (teamOther && !state.accounts.some(r => r.id === id)) reject('credential_owner_only', 403)
  const existing = state.accounts.find(r => r.id === id)
  if (existing && existing.owner !== actorId) reject('credential_owner_only', 403)
  const secretStr = secret === undefined || secret === null ? '' : String(secret)
  let secretRef = existing?.secretRef || ''
  if (secretStr) {
    if (!st.keychain || typeof st.keychain.set !== 'function') reject('keychain_unavailable', 503)
    secretRef = `workspace.integrations.${prov}.${id}`
    await st.keychain.set(secretRef, secretStr)
  }
  const now = nowIso()
  const row = existing || { id, owner: actorId, provider: prov, account: acc, secretRef: '', scope: vis, lastAttemptAt: null, lastResult: null, successCount: 0, attemptCount: 0, createdAt: now, updatedAt: now }
  row.secretRef = secretRef; row.scope = vis; row.updatedAt = now
  if (!existing) state.accounts.push(row)
  saveStore(st.storePath, state)
  appendLog(st, { level: 'info', action: 'account_saved', accountId: id, provider: prov, message: '账号已保存（凭据仅存 keychain 引用）' }, secretStr ? [secretStr] : [])
  return sanitizeAccountPublic(row, actorId)
}

async function updateAccount(st, { id, actorId = 'local-owner', secret, scope } = {}) {
  const state = loadStore(st.storePath), row = state.accounts.find(r => r.id === String(id ?? ''))
  if (!row) reject('account_not_found', 404)
  if (row.owner !== actorId) reject('credential_owner_only', 403)
  if (scope !== undefined) row.scope = scope === 'team-visible' ? 'team-visible' : 'private'
  const secretStr = secret === undefined || secret === null ? '' : String(secret)
  if (secretStr) {
    if (!st.keychain || typeof st.keychain.set !== 'function') reject('keychain_unavailable', 503)
    row.secretRef ||= `workspace.integrations.${row.provider}.${row.id}`
    await st.keychain.set(row.secretRef, secretStr)
  }
  row.updatedAt = nowIso()
  saveStore(st.storePath, state)
  appendLog(st, { level: 'info', action: 'account_updated', accountId: row.id, message: '账号已更新' }, secretStr ? [secretStr] : [])
  return sanitizeAccountPublic(row, actorId)
}

async function deleteAccount(st, { id, actorId = 'local-owner' } = {}) {
  const state = loadStore(st.storePath), idx = state.accounts.findIndex(r => r.id === String(id ?? ''))
  if (idx < 0) reject('account_not_found', 404)
  const row = state.accounts[idx]
  if (row.owner !== actorId) reject('credential_owner_only', 403)
  const ref = row.secretRef
  if (ref && st.keychain && typeof st.keychain.delete === 'function') await st.keychain.delete(ref)
  state.accounts.splice(idx, 1)
  saveStore(st.storePath, state)
  appendLog(st, { level: 'info', action: 'account_deleted', accountId: row.id, message: '账号已删除并清理 keychain 引用' })
  return { deleted: true, id: row.id, keychainCleared: Boolean(ref) }
}

async function runBatchItem(st, batch, item, row, plugin) {
  item.status = 'running'; item.account = row.account; item.provider = row.provider
  if (typeof plugin !== 'function') {
    item.status = 'pending_integration'; item.verified = false; item.error = '无自动化登录插件，待接入；请在真实登录页完成人工登录'
    row.lastAttemptAt = nowIso(); row.lastResult = 'pending_integration'; row.attemptCount = Number(row.attemptCount || 0) + 1
    appendLog(st, { level: 'info', batchId: batch.id, accountId: row.id, message: `待接入：保持人工登录会话 ${COURT_ZXFW_LOGIN_URL}` })
    if (typeof st.openLoginPage === 'function') try { await st.openLoginPage(COURT_ZXFW_LOGIN_URL) } catch { /* ignore */ }
    return
  }
  let secret = ''
  try { if (row.secretRef && st.keychain && typeof st.keychain.get === 'function') secret = String((await st.keychain.get(row.secretRef)) ?? '') }
  catch { item.status = 'failed'; item.error = 'keychain_unavailable'; return }
  row.attemptCount = Number(row.attemptCount || 0) + 1; row.lastAttemptAt = nowIso()
  try {
    const res = await plugin({ batchId: batch.id, accountId: row.id, provider: row.provider, account: row.account, secret, signal: batch.controller.signal })
    if (batch.controller.signal.aborted || batch.cancelled) {
      item.status = 'cancelled'; item.error = 'batch_cancelled'; row.lastResult = 'cancelled'
    } else if (res?.ok === true && res?.verified === true) {
      item.status = 'success'; item.verified = true; row.successCount = Number(row.successCount || 0) + 1; row.lastResult = 'success'
    } else if (res?.status === 'captcha_required') {
      item.status = 'captcha_required'; item.verified = false; item.error = res.message || '等待人工输入验证码'; row.lastResult = 'captcha_required'
    } else {
      item.status = 'failed'; item.verified = false; item.error = redactSecrets(res?.error || res?.message || 'login_unverified', [secret, res?.token]); row.lastResult = 'failed'
    }
    appendLog(st, { level: item.status === 'success' ? 'info' : 'warning', batchId: batch.id, accountId: row.id, message: `登录结果=${item.status} ${item.error || ''}` }, [secret, res?.token])
  } catch (err) {
    const cancelled = batch.controller.signal.aborted || batch.cancelled
    item.status = cancelled ? 'cancelled' : 'failed'
    item.error = cancelled ? 'batch_cancelled' : redactSecrets(err?.message || 'login_error', [secret])
    row.lastResult = item.status
    appendLog(st, { level: 'error', batchId: batch.id, accountId: row.id, message: `登录异常=${item.error}` }, [secret])
  }
}

function getBatchStatus(st, batchId) {
  const b = st.batches.get(String(batchId ?? ''))
  return b ? { id: b.id, status: b.status, cancelled: b.cancelled, createdAt: b.createdAt, finishedAt: b.finishedAt, items: b.items.map(it => ({ ...it })) } : null
}

async function startBatchLogin(st, accountIds, { actorId = 'local-owner', plugin = st.loginPlugin } = {}) {
  const ids = Array.isArray(accountIds) ? [...new Set(accountIds.map(String).filter(Boolean))] : []
  if (!ids.length) reject('batch_accounts_required', 400)
  if (ids.length > MAX_BATCH_ACCOUNTS) reject('batch_limit_exceeded', 400)
  const batchId = 'bl_' + randomUUID().slice(0, 12), controller = new AbortController()
  const batch = {
    id: batchId, owner: actorId, status: 'running', cancelled: false, createdAt: nowIso(), finishedAt: null, controller,
    items: ids.map(id => ({ accountId: id, status: 'pending', verified: false, manualLoginUrl: COURT_ZXFW_LOGIN_URL, error: null })),
  }
  st.batches.set(batchId, batch)
  const state = loadStore(st.storePath)
  for (const item of batch.items) {
    if (controller.signal.aborted || batch.cancelled) { item.status = 'cancelled'; item.error = 'batch_cancelled'; continue }
    const row = state.accounts.find(r => r.id === item.accountId)
    if (!row) { item.status = 'failed'; item.error = 'account_not_found'; continue }
    if (row.owner !== actorId) { item.status = 'failed'; item.error = 'credential_owner_only'; continue }
    await runBatchItem(st, batch, item, row, plugin)
  }
  saveStore(st.storePath, state)
  batch.status = batch.cancelled ? 'cancelled' : 'completed'
  batch.finishedAt = nowIso()
  return getBatchStatus(st, batchId)
}

function cancelBatchLogin(st, batchId) {
  const batch = st.batches.get(String(batchId ?? ''))
  if (!batch) reject('batch_not_found', 404)
  batch.cancelled = true
  batch.controller.abort()
  for (const item of batch.items) if (item.status === 'pending' || item.status === 'running') { item.status = 'cancelled'; item.error = 'batch_cancelled' }
  batch.status = 'cancelled'
  batch.finishedAt = nowIso()
  appendLog(st, { level: 'info', batchId: batch.id, message: '批次登录已取消' })
  return getBatchStatus(st, batch.id)
}

export function createCourtAccountsService({ dataDir, keychain, loginPlugin = null, openLoginPage = null } = {}) {
  if (typeof dataDir !== 'string' || !dataDir) reject('integrations_data_dir_required', 503)
  const st = { storePath: join(resolve(dataDir), 'integrations.json'), keychain, loginPlugin, openLoginPage, batches: new Map(), logs: [] }
  return {
    listAccounts: ({ actorId = 'local-owner' } = {}) => loadStore(st.storePath).accounts
      .filter(r => r.owner === actorId || r.scope === 'team-visible').map(r => sanitizeAccountPublic(r, actorId)),
    upsertAccount: opts => upsertAccount(st, opts),
    updateAccount: opts => updateAccount(st, opts),
    deleteAccount: opts => deleteAccount(st, opts),
    startBatchLogin: (ids, opts) => startBatchLogin(st, ids, opts),
    getBatchStatus: id => getBatchStatus(st, id),
    cancelBatchLogin: id => cancelBatchLogin(st, id),
    getLogs: () => st.logs.map(l => ({ ...l })),
    storePath: st.storePath,
  }
}
