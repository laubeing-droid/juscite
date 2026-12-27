/**
 * 按域本地数据清理服务：固定域白名单（conversations / cases-projects / tabular / memory）；
 * 无云账户删除、无 SQL DROP、无安装根或外部原件递归抹除；
 * 顺序：预览 → 确认 → 可恢复归档验证 → 版本锁复核 → 取消受影响会话 → 按 owner 清理 → 复核为空 → 完成。
 */
export const CLEANUP_DOMAINS = Object.freeze(['conversations', 'cases-projects', 'tabular', 'memory'])
const DOMAIN_SET = new Set(CLEANUP_DOMAINS)
const DEFAULT_EXCLUDED = Object.freeze(['credentials', 'privacy_vault', 'external_originals', 'unselected_domains'])

const cleanupError = (code, message, status = 400, extra = {}) =>
  Object.assign(new Error(message), { code, status, ...extra })

function validateDomain(domain) {
  const name = String(domain ?? '').trim()
  if (!name || name === '*' || name.includes('..') || name.includes('/') || name.includes('\\') || !DOMAIN_SET.has(name)) {
    throw cleanupError('cleanup_domain_invalid', `不支持的数据清理域：${name || '(空)'}`, 400)
  }
  return name
}

const failDomain = (domain, code, extra = {}) => ({
  ok: false,
  domain,
  status: 'failed',
  error: code,
  code,
  done: [],
  remaining: [domain],
  rolledBack: false,
  ...extra,
})

async function inspectOwnerDomain(ctx, domain) {
  const valid = validateDomain(domain)
  const owner = ctx.ownerMap.get(valid)
  const base = { domain: valid, excluded: [...DEFAULT_EXCLUDED], cloudAccountDeletion: false }
  if (!owner || typeof owner.preview !== 'function') {
    return { ...base, ownerAvailable: false, count: 0, maxRevision: 0, attachments: 0, sharedAttachments: 0, indexes: 0 }
  }
  const info = await owner.preview({ domain: valid, dataDir: ctx.dataDir })
  return {
    ...base,
    ownerAvailable: true,
    count: Number(info?.count ?? 0),
    maxRevision: info?.maxRevision ?? 0,
    attachments: Number(info?.attachments ?? 0),
    sharedAttachments: Number(info?.sharedAttachments ?? 0),
    indexes: Number(info?.indexes ?? 0),
    ...(info?.detail ? { detail: info.detail } : {}),
  }
}

async function previewDomains(ctx, domains = CLEANUP_DOMAINS) {
  const requested = Array.isArray(domains) && domains.length > 0 ? domains : CLEANUP_DOMAINS
  const results = []
  for (const d of requested.map(validateDomain)) results.push(await inspectOwnerDomain(ctx, d))
  const sum = field => results.reduce((acc, r) => acc + r[field], 0)
  return {
    ok: true,
    cloudAccountDeletion: false,
    excluded: [...DEFAULT_EXCLUDED],
    domains: results,
    totals: { count: sum('count'), attachments: sum('attachments'), sharedAttachments: sum('sharedAttachments'), indexes: sum('indexes') },
  }
}

async function verifyCleanupBackup(valid, initial, backup, options) {
  if (typeof options.verifyBackup === 'function') {
    const verified = await options.verifyBackup({ domain: valid, preview: initial })
    if (!verified || verified.ok !== true) {
      return { failed: failDomain(valid, 'backup_verification_failed', { error: verified?.error || 'backup_verification_failed' }) }
    }
    return { receipt: verified }
  }
  if (backup && typeof backup.createSnapshot === 'function') {
    const snap = await backup.createSnapshot({ domain: valid })
    if (!snap || snap.ok !== true) {
      return { failed: failDomain(valid, 'backup_verification_failed', { error: snap?.error || 'backup_verification_failed' }) }
    }
    return { receipt: snap }
  }
  return { receipt: options.backupReceipt ?? null }
}

function checkVersionLock(valid, initial, current, options) {
  if (options.expectedCount !== undefined && Number(options.expectedCount) !== current.count) {
    return failDomain(valid, 'cleanup_version_conflict', { expectedCount: Number(options.expectedCount), actualCount: current.count })
  }
  if (options.expectedMaxRevision !== undefined && String(options.expectedMaxRevision) !== String(current.maxRevision)) {
    return failDomain(valid, 'cleanup_version_conflict')
  }
  if (current.count !== initial.count || String(current.maxRevision) !== String(initial.maxRevision)) {
    return failDomain(valid, 'cleanup_version_conflict')
  }
  return null
}

async function runOwnerClear(owner, valid, initial, backupReceipt, signal) {
  const rollbackSnapshot = typeof owner.snapshot === 'function' ? await owner.snapshot({ domain: valid }) : null
  const done = []
  try {
    if (typeof owner.cancelActive === 'function') {
      await owner.cancelActive({ domain: valid, signal })
      done.push('cancel_active')
    }
    if (signal?.aborted) throw cleanupError('cleanup_cancelled', '清理已取消，执行回滚', 409)
    const clearResult = await owner.clear({ domain: valid, preserveShared: true, signal, backupReceipt })
    if (clearResult && clearResult.ok === false) {
      throw cleanupError(clearResult.code || 'cleanup_clear_failed', clearResult.error || '域清理失败', 500)
    }
    done.push(...(Array.isArray(clearResult?.done) ? clearResult.done : ['clear_records', 'clear_indexes']))
    if (typeof owner.verifyEmpty === 'function') {
      const empty = await owner.verifyEmpty({ domain: valid })
      if (!empty || empty.ok !== true) throw cleanupError('cleanup_residual_found', '清理后仍检出残留记录或索引', 500)
      done.push('verify_empty')
    }
    return {
      ok: true, domain: valid, status: 'completed', backupReceipt, done, remaining: [],
      preservedSharedAttachments: Number(clearResult?.preservedSharedAttachments ?? initial.sharedAttachments ?? 0),
      removedAttachments: Number(clearResult?.removedAttachments ?? 0),
      excluded: [...DEFAULT_EXCLUDED], cloudAccountDeletion: false,
    }
  } catch (err) {
    let rolledBack = false
    if (typeof owner.rollback === 'function') {
      try { await owner.rollback({ domain: valid, snapshot: rollbackSnapshot, backupReceipt }); rolledBack = true } catch { rolledBack = false }
    }
    const isCancel = err?.code === 'cleanup_cancelled' || signal?.aborted
    const code = err?.code || (isCancel ? 'cleanup_cancelled' : 'cleanup_failed')
    return failDomain(valid, code, {
      status: isCancel ? 'cancelled' : 'failed',
      message: err instanceof Error ? err.message : String(err),
      done, rolledBack, backupReceipt,
    })
  }
}

async function executeSingleDomain(ctx, domain, options = {}) {
  const valid = validateDomain(domain)
  const signal = options?.signal ?? null
  const owner = ctx.ownerMap.get(valid)
  const initial = await inspectOwnerDomain(ctx, valid)
  if (options?.dryRun === true) {
    return { ok: true, dryRun: true, domain: valid, preview: initial, done: [], remaining: [valid], cloudAccountDeletion: false }
  }
  if (options?.confirm !== true) throw cleanupError('cleanup_confirm_required', '请先确认预览结果再执行清理', 400)
  if (!owner || typeof owner.clear !== 'function') {
    throw cleanupError('cleanup_owner_unavailable', `数据域 ${valid} 的拥有者未就绪，未执行清理`, 503)
  }
  if (signal?.aborted) return failDomain(valid, 'cleanup_cancelled', { status: 'cancelled' })
  const backupCheck = await verifyCleanupBackup(valid, initial, ctx.backup, options)
  if (backupCheck.failed) return backupCheck.failed
  const lockErr = checkVersionLock(valid, initial, await inspectOwnerDomain(ctx, valid), options)
  if (lockErr) return lockErr
  if (signal?.aborted) return failDomain(valid, 'cleanup_cancelled', { status: 'cancelled' })
  return runOwnerClear(owner, valid, initial, backupCheck.receipt, signal)
}

async function executeCleanupBatch(ctx, params = {}) {
  const requested = Array.isArray(params.domains) && params.domains.length > 0 ? params.domains : (params.domain ? [params.domain] : [])
  if (requested.length === 0) throw cleanupError('cleanup_domain_required', '请至少选择一个要清理的数据域', 400)
  const validDomains = requested.map(validateDomain)
  const domainResults = []
  const completedDomains = []
  for (let i = 0; i < validDomains.length; i += 1) {
    const domain = validDomains[i]
    const res = await executeSingleDomain(ctx, domain, {
      dryRun: params.dryRun === true,
      confirm: params.confirm === true,
      expectedCount: params.expectedCounts?.[domain],
      expectedMaxRevision: params.expectedMaxRevisions?.[domain],
      verifyBackup: params.verifyBackup,
      backupReceipt: params.backupReceipt,
      signal: params.signal,
    })
    domainResults.push(res)
    if (!res.ok) {
      return {
        ok: false, status: res.status || 'failed', error: res.error, code: res.code,
        done: completedDomains, remaining: validDomains.slice(i), results: domainResults,
        sessionsRevoked: false, cloudAccountDeletion: false,
      }
    }
    completedDomains.push(domain)
  }
  let sessionsRevoked = false
  if (params.confirmFullClear === true && params.dryRun !== true && typeof ctx.access?.revokeAllSessions === 'function') {
    ctx.access.revokeAllSessions()
    sessionsRevoked = true
  }
  return {
    ok: true, status: params.dryRun === true ? 'dry_run' : 'completed', done: completedDomains, remaining: [],
    results: domainResults, sessionsRevoked, excluded: [...DEFAULT_EXCLUDED], cloudAccountDeletion: false, restartReady: true,
  }
}

export function createCleanupService({ dataDir, backup = null, access = null, owners = {} } = {}) {
  const ownerMap = new Map()
  for (const [key, handler] of Object.entries(owners || {})) {
    if (DOMAIN_SET.has(key) && handler && typeof handler === 'object') ownerMap.set(key, handler)
  }
  const ctx = { dataDir, backup, access, ownerMap }
  return {
    domains: CLEANUP_DOMAINS,
    registerOwner(domain, owner) { ownerMap.set(validateDomain(domain), owner) },
    preview: domains => previewDomains(ctx, domains),
    executeDomain: (domain, options) => executeSingleDomain(ctx, domain, options),
    execute: params => executeCleanupBatch(ctx, params),
    dispose() {},
  }
}
