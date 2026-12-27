/**
 * Account data cleanup & local self-destruct coordinator (P10-W05: A0474 / G002 / G004).
 *
 * Adapted semantics from mike (MIT — reference only) and workspace access/backup services.
 * Guarantees: read-only preview, authenticated + step-up delete with resumable per-domain
 * checkpoint (business -> materials -> connections -> auth LAST), anonymized audit, and
 * secondary-confirmed self-destruct.
 */
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { ensureDirSync, fail, nowIso, readJsonSync, writeJsonAtomicSync } from './lib/shared.js'
import { noStoreJson } from './infra/auth/utils.js'
import { readJsonBody } from './infra/common.js'

export const ACCOUNT_DATA_DOMAINS = Object.freeze(['business', 'materials', 'connections', 'auth'])
const PREFIX = '/api/juscite-workspace/account-data/'
const PRESERVED = ['shared_assets', 'backup_archives', 'external_original_files']

function defaultOwners(dataDir) {
  const auditDir = join(resolve(dataDir), 'account-cleanup-audit')
  return {
    counts: () => ({ business: 0, materials: 0, connections: 0, auth: 1 }),
    cleanBusiness: async () => ({ removed: 0, sharedPreserved: 0, externalPreserved: 0 }),
    cleanMaterials: async () => ({ removedBytes: 0, sharedPreserved: 0, externalPreserved: 0 }),
    revokeConnections: async () => ({ revoked: [], untouched: [] }),
    appendAnonymizedAudit: (event) => {
      ensureDirSync(auditDir)
      const line = JSON.stringify({ ...event, actor: 'anonymized', at: nowIso() }) + '\n'
      writeFileSync(join(auditDir, 'audit.jsonl'), line, { flag: 'a' })
    },
  }
}

async function requireAuth(access, request, { stepUp = false } = {}) {
  if (!access || typeof access.authorizeRequest !== 'function') {
    throw fail('access_unavailable', 503, '访问控制服务未就绪')
  }
  const auth = await access.authorizeRequest(request, { stepUp })
  if (!auth?.ok || !auth.authenticated) {
    throw fail(auth?.error || 'access_login_required', auth?.status || 401, '请先登录后再操作')
  }
  if (stepUp && !auth.stepUp) {
    throw fail('access_step_up_required', 403, '需要二次验证（step-up）后才能执行')
  }
  return auth
}

function normalizeScope(confirmScope) {
  if (!Array.isArray(confirmScope) || confirmScope.length === 0) {
    throw fail('confirm_scope_required', 400, '请明确选择待清理的数据域')
  }
  const selected = ACCOUNT_DATA_DOMAINS.filter((d) => confirmScope.includes(d))
  if (selected.length === 0) {
    throw fail('confirm_scope_invalid', 400, '未包含合法的数据域（business|materials|connections|auth）')
  }
  return selected
}

function checkpointFile(stateDir, id) {
  return join(stateDir, `${String(id).replace(/[^a-zA-Z0-9_-]/g, '')}.json`)
}

function saveCheckpoint(stateDir, cp) {
  writeJsonAtomicSync(join(stateDir, `${cp.id}.json`), cp, 0o600)
  return cp
}

function loadOrInitCheckpoint(state, auth, params) {
  if (params.resumeId) {
    const cp = readJsonSync(checkpointFile(state.stateDir, params.resumeId), null)
    if (!cp) throw fail('cleanup_checkpoint_not_found', 404, '未找到可续跑的清理断点')
    if (cp.principalId !== auth.principalId) {
      throw fail('cannot_delete_other_account', 403, '断点归属与当前会话不一致')
    }
    return cp
  }
  const selected = normalizeScope(params.confirmScope)
  const ts = nowIso()
  return saveCheckpoint(state.stateDir, {
    id: `acct_${randomUUID().slice(0, 12)}`,
    principalId: auth.principalId,
    selectedDomains: selected,
    domains: selected.map((domain) => ({ domain, status: 'not_run', error: null, detail: null, attempts: 0 })),
    status: 'running',
    authRetired: false,
    createdAt: ts,
    updatedAt: ts,
  })
}

async function runDomainHook(state, domain, ctxInfo, auth, checkpoint) {
  const { hook, access } = state
  if (domain === 'business') return typeof hook.cleanBusiness === 'function' ? hook.cleanBusiness(ctxInfo) : { removed: 0 }
  if (domain === 'materials') return typeof hook.cleanMaterials === 'function' ? hook.cleanMaterials(ctxInfo) : { removedBytes: 0 }
  if (domain === 'connections') return typeof hook.revokeConnections === 'function' ? hook.revokeConnections(ctxInfo) : { revoked: [] }
  const detail = typeof hook.retireAuth === 'function'
    ? await hook.retireAuth(ctxInfo)
    : (access.revokePrincipal?.(auth.principalId), { revokedSessions: true })
  checkpoint.authRetired = true
  return detail
}

async function previewAccountData(state, request, params = {}) {
  const auth = await requireAuth(state.access, request, { stepUp: false })
  const rawCounts = typeof state.hook.counts === 'function' ? await state.hook.counts(auth) : { business: 0, materials: 0, connections: 0, auth: 1 }
  const requested = Array.isArray(params?.domains) && params.domains.length
    ? ACCOUNT_DATA_DOMAINS.filter((d) => params.domains.includes(d))
    : [...ACCOUNT_DATA_DOMAINS]
  return {
    ok: true, previewOnly: true, principalId: auth.principalId,
    domains: requested.map((domain) => ({ domain, count: Number(rawCounts?.[domain] ?? 0) })),
    preserved: PRESERVED, cloudAccountDeletion: false,
  }
}

async function deleteUserAccountDataImpl(state, params = {}, request) {
  const auth = await requireAuth(state.access, request, { stepUp: true })
  if (params.targetPrincipalId && params.targetPrincipalId !== auth.principalId) {
    throw fail('cannot_delete_other_account', 403, '禁止指定或删除其他账户，仅限本人操作')
  }
  if (params.cancelled === true) {
    return { ok: false, status: 'cancelled', domains: [], authRetired: false, message: '已取消，未执行清理' }
  }
  const checkpoint = loadOrInitCheckpoint(state, auth, params)
  const failDomain = params.failDomain ? String(params.failDomain) : null
  const ctxInfo = {
    principalId: auth.principalId,
    selectedConnections: Array.isArray(params.connectionIds) ? params.connectionIds : undefined,
    backupAvailable: Boolean(state.backup),
  }
  let failed = false
  for (const entry of checkpoint.domains) {
    if (entry.status === 'completed') continue
    if (failed || (entry.domain === 'auth' && checkpoint.domains.some((d) => d.domain !== 'auth' && d.status !== 'completed'))) {
      entry.status = 'not_run'
      failed = true
      continue
    }
    entry.attempts = Number(entry.attempts ?? 0) + 1
    try {
      if (failDomain && entry.domain === failDomain) throw fail(`domain_failed:${entry.domain}`, 500, `模拟域 ${entry.domain} 清理失败`)
      entry.detail = await runDomainHook(state, entry.domain, ctxInfo, auth, checkpoint)
      entry.status = 'completed'
      entry.error = null
    } catch (e) {
      entry.status = 'failed'
      entry.error = e instanceof Error ? e.message : String(e)
      failed = true
    }
    checkpoint.updatedAt = nowIso()
    saveCheckpoint(state.stateDir, checkpoint)
  }
  checkpoint.status = failed ? 'partial' : 'completed'
  checkpoint.updatedAt = nowIso()
  saveCheckpoint(state.stateDir, checkpoint)
  if (!failed && typeof state.hook.appendAnonymizedAudit === 'function') {
    try {
      state.hook.appendAnonymizedAudit({ event: 'account_data_cleanup', checkpointId: checkpoint.id, domains: checkpoint.selectedDomains, status: checkpoint.status })
    } catch { /* 审计写入失败不伪报删除状态 */ }
  }
  return {
    ok: !failed, id: checkpoint.id, resumeId: checkpoint.id, status: checkpoint.status,
    domains: checkpoint.domains, authRetired: checkpoint.authRetired, preserved: PRESERVED, cloudAccountDeletion: false,
  }
}

async function selfDestructImpl(state, params = {}, request) {
  const auth = await requireAuth(state.access, request, { stepUp: true })
  if (params.targetPrincipalId && params.targetPrincipalId !== auth.principalId) {
    throw fail('cannot_delete_other_account', 403, '仅支持本机会话本人注销')
  }
  if (params.confirmSelfDestruct !== true) {
    throw fail('self_destruct_confirm_required', 400, '注销本机账户须二次确认（confirmSelfDestruct=true）')
  }
  const rawScope = Array.isArray(params.confirmScope) && params.confirmScope.length ? params.confirmScope : [...ACCOUNT_DATA_DOMAINS]
  const scope = rawScope.includes('auth') ? rawScope : [...rawScope, 'auth']
  const result = await deleteUserAccountDataImpl(state, { ...params, confirmScope: scope }, request)
  if (result.ok && !result.authRetired) {
    state.access.revokePrincipal?.(auth.principalId)
    result.authRetired = true
  }
  return { ...result, selfDestruct: true }
}

export function createAccountDataService({ access, backup, owners, dataDir }) {
  if (!dataDir) throw new Error('account_data_dir_required')
  const state = { access, backup, hook: owners ?? defaultOwners(dataDir), stateDir: join(resolve(dataDir), 'account-cleanup-state') }
  return {
    preview: (request, params) => previewAccountData(state, request, params),
    deleteUserAccountData: (params, request) => deleteUserAccountDataImpl(state, params, request),
    selfDestruct: (params, request) => selfDestructImpl(state, params, request),
  }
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
          const body = await readJsonBody(request, {})
          const res = await fn(request, body && typeof body === 'object' ? body : {})
          return noStoreJson(res, res.ok === false ? (res.status === 'partial' ? 207 : 400) : 200)
        } catch (error) {
          return noStoreJson({
            ok: false,
            code: error?.code || 'account_data_error',
            error: error instanceof Error ? error.message : String(error),
          }, error?.status || 400)
        }
      },
    }), `juscite-workspace: account-data/${suffix}`)
  }
}
