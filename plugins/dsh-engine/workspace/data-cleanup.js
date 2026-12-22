/**
 * P12-W15 按域本地数据清理服务（C016 真实施工；C076/C103 负向约束）。
 *
 * 严格约束：
 * - 固定域白名单：conversations / cases-projects / tabular / memory（拒绝未知域、通配符或任意路径）。
 * - 无云账户删除、无 SQL DROP、无安装根或外部原件递归抹除。
 * - 执行顺序固定：预览 → 确认 → 生成并验证可恢复归档 → 版本锁复核 → 取消受影响会话 →
 *   按 owner 清理域内数据与索引（保留共享引用物理附件、凭据与脱敏保险库） → 复核为空 → 完成。
 * - 任一步失败（文件锁、版本变化、取消）立即停止，尝试回滚至执行前快照，返回 { done, remaining, error, rolledBack }。
 * - 仅当全清（confirmFullClear===true）所有所选域全部成功完成，才调用 access.revokeAllSessions()；
 *   不以 disable 访问保护代替清理。
 */
export const CLEANUP_DOMAINS = Object.freeze(['conversations', 'cases-projects', 'tabular', 'memory'])
const DOMAIN_SET = new Set(CLEANUP_DOMAINS)
const DEFAULT_EXCLUDED = Object.freeze([
  'credentials',
  'privacy_vault',
  'external_originals',
  'unselected_domains',
])

function cleanupError(code, message, status = 400, extra = {}) {
  return Object.assign(new Error(message), { code, status, ...extra })
}

function validateDomain(domain) {
  const name = String(domain ?? '').trim()
  if (!name || name === '*' || name.includes('..') || name.includes('/') || name.includes('\\') || !DOMAIN_SET.has(name)) {
    throw cleanupError('cleanup_domain_invalid', `不支持的数据清理域：${name || '(空)'}`, 400)
  }
  return name
}

export function createCleanupService({ dataDir, backup = null, access = null, owners = {} } = {}) {
  const ownerMap = new Map()
  for (const [key, handler] of Object.entries(owners || {})) {
    if (DOMAIN_SET.has(key) && handler && typeof handler === 'object') ownerMap.set(key, handler)
  }

  function registerOwner(domain, owner) {
    const valid = validateDomain(domain)
    ownerMap.set(valid, owner)
  }

  async function inspectDomain(domain) {
    const valid = validateDomain(domain)
    const owner = ownerMap.get(valid)
    if (!owner || typeof owner.preview !== 'function') {
      return {
        domain: valid,
        ownerAvailable: false,
        count: 0,
        maxRevision: 0,
        attachments: 0,
        sharedAttachments: 0,
        indexes: 0,
        excluded: [...DEFAULT_EXCLUDED],
        cloudAccountDeletion: false,
      }
    }
    const info = await owner.preview({ domain: valid, dataDir })
    return {
      domain: valid,
      ownerAvailable: true,
      count: Number(info?.count ?? 0),
      maxRevision: info?.maxRevision ?? 0,
      attachments: Number(info?.attachments ?? 0),
      sharedAttachments: Number(info?.sharedAttachments ?? 0),
      indexes: Number(info?.indexes ?? 0),
      excluded: [...DEFAULT_EXCLUDED],
      cloudAccountDeletion: false,
      ...(info?.detail ? { detail: info.detail } : {}),
    }
  }

  async function preview(domains = CLEANUP_DOMAINS) {
    const requested = Array.isArray(domains) && domains.length > 0 ? domains : CLEANUP_DOMAINS
    const validDomains = requested.map(validateDomain)
    const results = []
    for (const d of validDomains) {
      results.push(await inspectDomain(d))
    }
    return {
      ok: true,
      cloudAccountDeletion: false,
      excluded: [...DEFAULT_EXCLUDED],
      domains: results,
      totals: {
        count: results.reduce((sum, r) => sum + r.count, 0),
        attachments: results.reduce((sum, r) => sum + r.attachments, 0),
        sharedAttachments: results.reduce((sum, r) => sum + r.sharedAttachments, 0),
        indexes: results.reduce((sum, r) => sum + r.indexes, 0),
      },
    }
  }

  async function executeDomain(domain, options = {}) {
    const valid = validateDomain(domain)
    const dryRun = options?.dryRun === true
    const confirm = options?.confirm === true
    const signal = options?.signal ?? null
    const owner = ownerMap.get(valid)

    const initial = await inspectDomain(valid)
    if (dryRun) {
      return { ok: true, dryRun: true, domain: valid, preview: initial, done: [], remaining: [valid], cloudAccountDeletion: false }
    }
    if (!confirm) {
      throw cleanupError('cleanup_confirm_required', '请先确认预览结果再执行清理', 400)
    }
    if (!owner || typeof owner.clear !== 'function') {
      throw cleanupError('cleanup_owner_unavailable', `数据域 ${valid} 的拥有者未就绪，未执行清理`, 503)
    }
    if (signal?.aborted) {
      return { ok: false, domain: valid, status: 'cancelled', error: 'cleanup_cancelled', code: 'cleanup_cancelled', done: [], remaining: [valid], rolledBack: false }
    }

    // 第 3 步：生成并验证可恢复备份归档（校验失败绝不开始清理）
    let backupReceipt = options.backupReceipt ?? null
    if (typeof options.verifyBackup === 'function') {
      const verified = await options.verifyBackup({ domain: valid, preview: initial })
      if (!verified || verified.ok !== true) {
        return {
          ok: false,
          domain: valid,
          status: 'failed',
          error: verified?.error || 'backup_verification_failed',
          code: 'backup_verification_failed',
          done: [],
          remaining: [valid],
          rolledBack: false,
        }
      }
      backupReceipt = verified
    } else if (backup && typeof backup.createSnapshot === 'function') {
      const snap = await backup.createSnapshot({ domain: valid })
      if (!snap || snap.ok !== true) {
        return {
          ok: false,
          domain: valid,
          status: 'failed',
          error: snap?.error || 'backup_verification_failed',
          code: 'backup_verification_failed',
          done: [],
          remaining: [valid],
          rolledBack: false,
        }
      }
      backupReceipt = snap
    }

    // 第 4 步：锁版本比对（count + maxRevision）
    const current = await inspectDomain(valid)
    if (
      options.expectedCount !== undefined && Number(options.expectedCount) !== current.count
    ) {
      return {
        ok: false,
        domain: valid,
        status: 'failed',
        error: 'cleanup_version_conflict',
        code: 'cleanup_version_conflict',
        expectedCount: Number(options.expectedCount),
        actualCount: current.count,
        done: [],
        remaining: [valid],
        rolledBack: false,
      }
    }
    if (
      options.expectedMaxRevision !== undefined &&
      String(options.expectedMaxRevision) !== String(current.maxRevision)
    ) {
      return {
        ok: false,
        domain: valid,
        status: 'failed',
        error: 'cleanup_version_conflict',
        code: 'cleanup_version_conflict',
        done: [],
        remaining: [valid],
        rolledBack: false,
      }
    }
    if (current.count !== initial.count || String(current.maxRevision) !== String(initial.maxRevision)) {
      return {
        ok: false,
        domain: valid,
        status: 'failed',
        error: 'cleanup_version_conflict',
        code: 'cleanup_version_conflict',
        done: [],
        remaining: [valid],
        rolledBack: false,
      }
    }

    if (signal?.aborted) {
      return { ok: false, domain: valid, status: 'cancelled', error: 'cleanup_cancelled', code: 'cleanup_cancelled', done: [], remaining: [valid], rolledBack: false }
    }

    // 快照用于中途失败回滚
    const rollbackSnapshot = typeof owner.snapshot === 'function' ? await owner.snapshot({ domain: valid }) : null
    const done = []
    try {
      // 第 5 步：取消受影响会话
      if (typeof owner.cancelActive === 'function') {
        await owner.cancelActive({ domain: valid, signal })
        done.push('cancel_active')
      }
      if (signal?.aborted) {
        throw cleanupError('cleanup_cancelled', '清理已取消，执行回滚', 409)
      }
      // 第 6 步：逐 owner 删除域内记录、自有非共享附件与索引
      const clearResult = await owner.clear({
        domain: valid,
        preserveShared: true,
        signal,
        backupReceipt,
      })
      if (clearResult && clearResult.ok === false) {
        throw cleanupError(clearResult.code || 'cleanup_clear_failed', clearResult.error || '域清理失败', 500)
      }
      done.push(...(Array.isArray(clearResult?.done) ? clearResult.done : ['clear_records', 'clear_indexes']))
      // 第 7 步：复核引用为空
      if (typeof owner.verifyEmpty === 'function') {
        const empty = await owner.verifyEmpty({ domain: valid })
        if (!empty || empty.ok !== true) {
          throw cleanupError('cleanup_residual_found', '清理后仍检出残留记录或索引', 500)
        }
        done.push('verify_empty')
      }
      return {
        ok: true,
        domain: valid,
        status: 'completed',
        backupReceipt,
        done,
        remaining: [],
        preservedSharedAttachments: Number(clearResult?.preservedSharedAttachments ?? initial.sharedAttachments ?? 0),
        removedAttachments: Number(clearResult?.removedAttachments ?? 0),
        excluded: [...DEFAULT_EXCLUDED],
        cloudAccountDeletion: false,
      }
    } catch (err) {
      let rolledBack = false
      if (typeof owner.rollback === 'function') {
        try {
          await owner.rollback({ domain: valid, snapshot: rollbackSnapshot, backupReceipt })
          rolledBack = true
        } catch {
          rolledBack = false
        }
      }
      const isCancel = err?.code === 'cleanup_cancelled' || signal?.aborted
      return {
        ok: false,
        domain: valid,
        status: isCancel ? 'cancelled' : 'failed',
        error: err?.code || (isCancel ? 'cleanup_cancelled' : 'cleanup_failed'),
        code: err?.code || (isCancel ? 'cleanup_cancelled' : 'cleanup_failed'),
        message: err instanceof Error ? err.message : String(err),
        done,
        remaining: [valid],
        rolledBack,
        backupReceipt,
      }
    }
  }

  async function execute(params = {}) {
    const requested = Array.isArray(params.domains) && params.domains.length > 0
      ? params.domains
      : (params.domain ? [params.domain] : [])
    if (requested.length === 0) {
      throw cleanupError('cleanup_domain_required', '请至少选择一个要清理的数据域', 400)
    }
    const validDomains = requested.map(validateDomain)
    const domainResults = []
    const completedDomains = []
    for (let i = 0; i < validDomains.length; i += 1) {
      const domain = validDomains[i]
      const res = await executeDomain(domain, {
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
          ok: false,
          status: res.status || 'failed',
          error: res.error,
          code: res.code,
          done: completedDomains,
          remaining: validDomains.slice(i),
          results: domainResults,
          sessionsRevoked: false,
          cloudAccountDeletion: false,
        }
      }
      completedDomains.push(domain)
    }

    let sessionsRevoked = false
    if (params.confirmFullClear === true && params.dryRun !== true) {
      if (access && typeof access.revokeAllSessions === 'function') {
        access.revokeAllSessions()
        sessionsRevoked = true
      }
    }
    return {
      ok: true,
      status: params.dryRun === true ? 'dry_run' : 'completed',
      done: completedDomains,
      remaining: [],
      results: domainResults,
      sessionsRevoked,
      excluded: [...DEFAULT_EXCLUDED],
      cloudAccountDeletion: false,
      restartReady: true,
    }
  }

  return {
    domains: CLEANUP_DOMAINS,
    registerOwner,
    preview,
    executeDomain,
    execute,
    dispose() {},
  }
}
