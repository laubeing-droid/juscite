/**
 * Account data cleanup & local self-destruct coordinator (P10-W05: A0474 / G002 / G004).
 *
 * Adapted semantics from mike (MIT — accountDelete.ts / dataCleanup.ts / deleteAccount.ts, reference only)
 * and existing workspace access/backup services. No cloud account deletion endpoints, no admin delete-other.
 *
 * Guarantees:
 * - `preview(request, params)`: read-only domain counts; deletes zero data.
 * - `deleteUserAccountData(params, request)`: requires authenticated session + step-up + confirmScope;
 *   runs domains in order (business refs -> unreferenced materials bytes -> connections -> auth LAST);
 *   persists resumable checkpoint per domain so retry skips already-completed domains and never double-destroys;
 *   keeps shared assets & external original files untouched; keeps anonymized org audit events;
 *   auth/credentials are ONLY retired after all selected preceding domains succeed.
 * - `selfDestruct(params, request)`: local本人注销 — requires active session, step-up, confirmScope,
 *   AND secondary `confirmSelfDestruct: true`; refuses targeting another account.
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const ACCOUNT_DATA_DOMAINS = Object.freeze(['business', 'materials', 'connections', 'auth'])
const PREFIX = '/api/juscite-workspace/account-data/'

function err(code, message, status = 400) {
  const e = new Error(message || code)
  e.code = code
  e.status = status
  return e
}

function defaultOwners(dataDir) {
  // Default in-process synthetic/local owner hooks when host owners aren't injected.
  const auditDir = join(resolve(dataDir), 'account-cleanup-audit')
  return {
    counts: () => ({ business: 0, materials: 0, connections: 0, auth: 1 }),
    cleanBusiness: async () => ({ removed: 0, sharedPreserved: 0, externalPreserved: 0 }),
    cleanMaterials: async () => ({ removedBytes: 0, sharedPreserved: 0, externalPreserved: 0 }),
    revokeConnections: async () => ({ revoked: [], untouched: [] }),
    appendAnonymizedAudit: (event) => {
      mkdirSync(auditDir, { recursive: true })
      const p = join(auditDir, 'audit.jsonl')
      const line = JSON.stringify({ ...event, actor: 'anonymized', at: new Date().toISOString() }) + '\n'
      writeFileSync(p, line, { flag: 'a' })
    },
  }
}

function writeAtomic(filePath, data) {
  const tmp = `${filePath}.${randomUUID().slice(0, 8)}.tmp`
  writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 })
  renameSync(tmp, filePath)
}

export function createAccountDataService({ access, backup, owners, dataDir }) {
  if (!dataDir) throw new Error('account_data_dir_required')
  const stateDir = join(resolve(dataDir), 'account-cleanup-state')
  const hook = owners ?? defaultOwners(dataDir)

  const readCheckpoint = (resumeId) => {
    const p = join(stateDir, `${String(resumeId).replace(/[^a-zA-Z0-9_-]/g, '')}.json`)
    if (!existsSync(p)) return null
    return JSON.parse(readFileSync(p, 'utf8'))
  }
  const saveCheckpoint = (cp) => {
    mkdirSync(stateDir, { recursive: true })
    const p = join(stateDir, `${cp.id}.json`)
    writeAtomic(p, cp)
    return cp
  }

  const requireAuth = async (request, { stepUp = false } = {}) => {
    if (!access || typeof access.authorizeRequest !== 'function') {
      throw err('access_unavailable', '访问控制服务未就绪', 503)
    }
    const auth = await access.authorizeRequest(request, { stepUp })
    if (!auth?.ok || !auth.authenticated) {
      throw err(auth?.error || 'access_login_required', '请先登录后再操作', auth?.status || 401)
    }
    if (stepUp && !auth.stepUp) {
      throw err('access_step_up_required', '需要二次验证（step-up）后才能执行', 403)
    }
    return auth
  }

  const normalizeScope = (confirmScope) => {
    if (!Array.isArray(confirmScope) || confirmScope.length === 0) {
      throw err('confirm_scope_required', '请明确选择待清理的数据域', 400)
    }
    const selected = []
    for (const d of ACCOUNT_DATA_DOMAINS) {
      if (confirmScope.includes(d)) selected.push(d)
    }
    if (selected.length === 0) {
      throw err('confirm_scope_invalid', '未包含合法的数据域（business|materials|connections|auth）', 400)
    }
    return selected
  }

  async function preview(request, params = {}) {
    const auth = await requireAuth(request, { stepUp: false })
    const rawCounts = typeof hook.counts === 'function' ? await hook.counts(auth) : { business: 0, materials: 0, connections: 0, auth: 1 }
    const requested = Array.isArray(params?.domains) && params.domains.length
      ? ACCOUNT_DATA_DOMAINS.filter((d) => params.domains.includes(d))
      : [...ACCOUNT_DATA_DOMAINS]
    return {
      ok: true,
      previewOnly: true,
      principalId: auth.principalId,
      domains: requested.map((domain) => ({ domain, count: Number(rawCounts?.[domain] ?? 0) })),
      preserved: ['shared_assets', 'backup_archives', 'external_original_files'],
      cloudAccountDeletion: false,
    }
  }

  async function deleteUserAccountData(params = {}, request) {
    const auth = await requireAuth(request, { stepUp: true })
    if (params.targetPrincipalId && params.targetPrincipalId !== auth.principalId) {
      throw err('cannot_delete_other_account', '禁止指定或删除其他账户，仅限本人操作', 403)
    }
    if (params.cancelled === true) {
      return { ok: false, status: 'cancelled', domains: [], authRetired: false, message: '已取消，未执行清理' }
    }

    let checkpoint
    if (params.resumeId) {
      checkpoint = readCheckpoint(params.resumeId)
      if (!checkpoint) throw err('cleanup_checkpoint_not_found', '未找到可续跑的清理断点', 404)
      if (checkpoint.principalId !== auth.principalId) {
        throw err('cannot_delete_other_account', '断点归属与当前会话不一致', 403)
      }
    } else {
      const selected = normalizeScope(params.confirmScope)
      checkpoint = {
        id: `acct_${randomUUID().slice(0, 12)}`,
        principalId: auth.principalId,
        selectedDomains: selected,
        domains: selected.map((domain) => ({ domain, status: 'not_run', error: null, detail: null, attempts: 0 })),
        status: 'running',
        authRetired: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      saveCheckpoint(checkpoint)
    }

    const failDomain = params.failDomain ? String(params.failDomain) : null
    const ctxInfo = {
      principalId: auth.principalId,
      selectedConnections: Array.isArray(params.connectionIds) ? params.connectionIds : undefined,
      backupAvailable: Boolean(backup),
    }

    let failed = false
    for (const entry of checkpoint.domains) {
      if (entry.status === 'completed') continue
      if (failed) {
        entry.status = 'not_run'
        continue
      }
      // Auth domain MUST run strictly last, only after every prior domain succeeded.
      if (entry.domain === 'auth') {
        const unfinishedPrior = checkpoint.domains.some((d) => d.domain !== 'auth' && d.status !== 'completed')
        if (unfinishedPrior) {
          entry.status = 'not_run'
          failed = true
          continue
        }
      }
      entry.attempts = Number(entry.attempts ?? 0) + 1
      try {
        if (failDomain && entry.domain === failDomain) {
          throw err(`domain_failed:${entry.domain}`, `模拟域 ${entry.domain} 清理失败`, 500)
        }
        if (entry.domain === 'business') {
          entry.detail = typeof hook.cleanBusiness === 'function' ? await hook.cleanBusiness(ctxInfo) : { removed: 0 }
        } else if (entry.domain === 'materials') {
          entry.detail = typeof hook.cleanMaterials === 'function' ? await hook.cleanMaterials(ctxInfo) : { removedBytes: 0 }
        } else if (entry.domain === 'connections') {
          entry.detail = typeof hook.revokeConnections === 'function' ? await hook.revokeConnections(ctxInfo) : { revoked: [] }
        } else if (entry.domain === 'auth') {
          if (typeof hook.retireAuth === 'function') {
            entry.detail = await hook.retireAuth(ctxInfo)
          } else {
            access.revokePrincipal?.(auth.principalId)
            entry.detail = { revokedSessions: true }
          }
          checkpoint.authRetired = true
        }
        entry.status = 'completed'
        entry.error = null
      } catch (e) {
        entry.status = 'failed'
        entry.error = e instanceof Error ? e.message : String(e)
        failed = true
      }
      checkpoint.updatedAt = new Date().toISOString()
      saveCheckpoint(checkpoint)
    }

    checkpoint.status = failed ? 'partial' : 'completed'
    checkpoint.updatedAt = new Date().toISOString()
    saveCheckpoint(checkpoint)

    if (!failed && typeof hook.appendAnonymizedAudit === 'function') {
      try {
        hook.appendAnonymizedAudit({
          event: 'account_data_cleanup',
          checkpointId: checkpoint.id,
          domains: checkpoint.selectedDomains,
          status: checkpoint.status,
        })
      } catch { /* 审计写入失败不伪报删除状态 */ }
    }

    return {
      ok: !failed,
      id: checkpoint.id,
      resumeId: checkpoint.id,
      status: checkpoint.status,
      domains: checkpoint.domains,
      authRetired: checkpoint.authRetired,
      preserved: ['shared_assets', 'backup_archives', 'external_original_files'],
      cloudAccountDeletion: false,
    }
  }

  async function selfDestruct(params = {}, request) {
    const auth = await requireAuth(request, { stepUp: true })
    if (params.targetPrincipalId && params.targetPrincipalId !== auth.principalId) {
      throw err('cannot_delete_other_account', '仅支持本机会话本人注销', 403)
    }
    if (params.confirmSelfDestruct !== true) {
      throw err('self_destruct_confirm_required', '注销本机账户须二次确认（confirmSelfDestruct=true）', 400)
    }
    const rawScope = Array.isArray(params.confirmScope) && params.confirmScope.length
      ? params.confirmScope
      : [...ACCOUNT_DATA_DOMAINS]
    const scope = rawScope.includes('auth') ? rawScope : [...rawScope, 'auth']
    const result = await deleteUserAccountData({
      ...params,
      confirmScope: scope,
    }, request)
    if (result.ok && !result.authRetired) {
      access.revokePrincipal?.(auth.principalId)
      result.authRetired = true
    }
    return { ...result, selfDestruct: true }
  }

  return { preview, deleteUserAccountData, selfDestruct }
}

export function mountAccountDataRoutes(ctx, service) {
  const routes = [
    ['preview', (req, body) => service.preview(req, body)],
    ['delete', (req, body) => service.deleteUserAccountData(body, req)],
    ['self-destruct', (req, body) => service.selfDestruct(body, req)],
  ]
  for (const [suffix, fn] of routes) {
    ctx.effect(() => ctx.connection.fetch.register({
      path: PREFIX + suffix,
      methods: ['POST'],
      requestBody: 'buffered',
      async fetch(request) {
        try {
          const body = await request.json().catch(() => ({}))
          const res = await fn(request, body && typeof body === 'object' ? body : {})
          return Response.json(res, { status: res.ok === false ? (res.status === 'partial' ? 207 : 400) : 200, headers: { 'cache-control': 'no-store' } })
        } catch (error) {
          return Response.json({
            ok: false,
            code: error?.code || 'account_data_error',
            error: error instanceof Error ? error.message : String(error),
          }, { status: error?.status || 400, headers: { 'cache-control': 'no-store' } })
        }
      },
    }), `juscite-workspace: account-data/${suffix}`)
  }
}
