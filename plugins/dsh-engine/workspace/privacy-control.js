/** Existing vault facts plus one public CLI rules owner; no review/signature is invented here. */
import { join, isAbsolute, parse } from 'node:path'
import { existsSync, writeFileSync } from 'node:fs'
import { createPrivacyRulesOwner, PrivacyRulesError, parseRulesMd, renderRulesMd } from './privacy-rules.js'
import { createPrivacyVaultCompatibility, encryptRulePackage, decryptRulePackage } from './privacy-vault.js'
import { mountPrivacySourceRoutes } from './privacy-sources.js'
import { PRIVACY_PREFIX, privacyRequestOwner } from './privacy.js'
import { createPrivacyScopes, PRIVACY_REVIEW_RULE_TYPES, assertPrivacyWhitelistType } from './privacy-scopes.js'
import { assertPassword, checkSameOrigin, invokePrivacyAction } from './infra/privacy/helpers.js'
import {
  failControl as fail, safeFailure, sanitizeTexts, cleanOutboundTitle, modelTurnAudit, pendingDto,
  collectOutboundOp, confirmOutboundOp, cancelOutboundOp, verifyOutboundOp,
  sendStrictOp, preflightOp, savePendingOp, reviewPendingOp, resumePendingOp, deletePendingOp,
} from './infra/privacy/control-ops.js'

export { sanitizeTexts, cleanOutboundTitle }

/** P10-W02：把 collectOutbound 的 ready 包装配成待送文本：只含已签副本引用、复核派生文字与清洁标题。 */
export function outboundPromptText(packet) {
  if (!packet || packet.ready !== true) return ''
  const titles = (Array.isArray(packet.titles) ? packet.titles : []).map(item => String(item?.title ?? '')).filter(Boolean)
  const copies = (Array.isArray(packet.confirmedCopies) ? packet.confirmedCopies : []).map(copy => copy.sourceId + '@' + copy.sourceRevision + ':' + copy.documentId)
  return ['【已签副本引用】' + copies.join('；'), '【清洁标题】' + titles.join('；'), '【复核派生文字】', String(packet.derivedText ?? '')].join('\n')
}

/** P01-W05（A0592）：工具输出内嵌隐私报告按真实工具调用 ID 去重合并。 */
export function mergePrivacyToolReports(reports) {
  if (!Array.isArray(reports)) return []
  const seen = new Map()
  for (const item of reports) {
    if (!item || typeof item !== 'object') continue
    const callId = typeof item.callId === 'string' && item.callId.trim() ? item.callId.trim() : null
    if (callId && !seen.has(callId)) seen.set(callId, { callId, ...item })
  }
  return [...seen.values()]
}

const mountedPrivacyControls = new WeakMap()
export function privacyControlFor(ctx) { return mountedPrivacyControls.get(ctx) || null }

const backupScopeOf = (dataDir, documentReview) => ({
  owner: 'juscite-workspace', version: 1,
  databases: { 'privacy-sources': { kind: 'database', path: join(dataDir, 'modules/juscite.redaction.anonymizer.db') }, 'privacy-vault': { kind: 'database', path: join(dataDir, 'modules/juscite.privacy.vault.db') } },
  directories: { 'privacy-source-files': { kind: 'directory', path: join(dataDir, 'modules/juscite.redaction.anonymizer/sources') }, 'compliance-tasks': { kind: 'directory', path: join(dataDir, 'data-compliance/tasks') } },
  files: isAbsolute(documentReview?.rulesFile || '') ? { 'privacy-global-rules': { kind: 'file', path: documentReview.rulesFile, optional: true, exists: existsSync(documentReview.rulesFile) } } : {},
  derivedRules: isAbsolute(documentReview?.vaultDir || '') ? { path: join(documentReview.vaultDir, 'gateway/juscite-document-review'), include: false, rebuildable: true, contains: 'per-owned-job effective-rules.json and transient input/output' } : { include: false, rebuildable: true },
  excluded: [{ domain: 'OS-keychain', reason: 'never-archive-data-key; old ciphertext without its key stays unavailable' }, { domain: 'independent-engine-vault', ...(isAbsolute(documentReview?.vaultDir || '') ? { path: documentReview.vaultDir } : {}), reason: 'no-public-backup-contract; no private vault scan or whole-root copy' }],
  restoredReferences: { status: 'requires-owner-validation', unavailable: 'interrupted/current-review-required', automaticOriginalRecovery: false },
})

async function applyRulesOp(ctx, input) {
  const { whitelistEntityType, ...change } = input
  if (change.whitelist?.add?.length) assertPrivacyWhitelistType(whitelistEntityType)
  const result = await ctx.rules.apply(change)
  ctx.audit('privacy.rules.apply', 'public-cli', { revision: result.revision })
  if (isAbsolute(ctx.documentReview?.rulesFile || '')) {
    const { dir, name } = parse(ctx.documentReview.rulesFile), copy = join(dir, name + '.md')
    if (copy !== ctx.documentReview.rulesFile) {
      try { writeFileSync(copy, renderRulesMd(result), { flag: 'wx', mode: 0o600 }) }
      catch (failure) { if (failure.code !== 'EEXIST') ctx.audit('privacy.rules.copy.failed', 'public-cli', { revision: result.revision, code: failure.code || 'privacy_rules_copy_failed' }) }
    }
  }
  return result
}

async function exportRulesOp(ctx, input) {
  const document = await ctx.rules.list()
  if (input.format === 'markdown') {
    ctx.audit('privacy.rules.export', 'markdown', { revision: document.revision })
    return { format: 'markdown', content: renderRulesMd(document), revision: document.revision }
  }
  assertPassword(input, fail)
  ctx.audit('privacy.rules.export', 'encrypted-package', { revision: document.revision })
  return { format: 'lvrules', contentBase64: encryptRulePackage({ schema: 'juscite-public-rules-v1', document }, input.password).toString('base64'), revision: document.revision }
}

async function importRulesOp(ctx, input) {
  let next
  if (input.format === 'markdown') {
    if (typeof input.content !== 'string' || !input.content.trim() || input.content.length > 6 * 1024 * 1024) fail('privacy_rule_package_invalid')
    const { document, errors } = parseRulesMd(input.content)
    if (errors.length) throw Object.assign(new PrivacyRulesError('privacy_rules_md_invalid', 400), { errors })
    next = document
  } else {
    assertPassword(input, fail)
    if (typeof input.contentBase64 !== 'string' || input.contentBase64.length > 8 * 1024 * 1024) fail('privacy_rule_package_invalid')
    let document; try { document = decryptRulePackage(Buffer.from(input.contentBase64, 'base64'), input.password) } catch { fail('privacy_rule_package_invalid') }
    if (document.schema !== 'juscite-public-rules-v1') fail('privacy_legacy_rule_package_requires_explicit_migration', 409)
    next = document.document
  }
  if (input.confirmReplace !== true) fail('privacy_rule_replace_confirmation_required')
  const previous = await ctx.rules.list()
  if (!next || next.schemaVersion !== 'custom-rules-v1' || !Array.isArray(next.rules) || !Array.isArray(next.blacklist) || !Array.isArray(next.whitelist)) fail('privacy_rule_package_invalid')
  const remove = previous.rules.filter(old => !next.rules.some(item => item.id === old.id)).map(item => item.id)
  const add = next.rules.filter(item => !previous.rules.some(old => old.id === item.id))
  const update = next.rules.filter(item => previous.rules.some(old => old.id === item.id))
  return applyRulesOp(ctx, {
    revision: input.revision, whitelistEntityType: input.whitelistEntityType, remove, add, update,
    blacklist: { add: next.blacklist.filter(i => !previous.blacklist.includes(i)), remove: previous.blacklist.filter(i => !next.blacklist.includes(i)) },
    whitelist: { add: next.whitelist.filter(i => !previous.whitelist.includes(i)), remove: previous.whitelist.filter(i => !next.whitelist.includes(i)) },
    ...(next.spreadsheetHeaderSearchRows !== undefined ? { spreadsheetHeaderSearchRows: next.spreadsheetHeaderSearchRows } : {}),
  })
}

export function createPrivacyControl({ dataDir, keychain, documentReview, invokePrivacy, sources, privacyService, modelText }) {
  const shutdown = new AbortController(), prepared = new Map(), outboundReceipts = new Map(), pendingReview = new Map(), legacyReviews = new Map()
  const rules = createPrivacyRulesOwner(documentReview), vault = createPrivacyVaultCompatibility({ dataDir, keychain }), { store, cipher, audit } = vault
  if (!store.db.prepare('PRAGMA table_info(pending_ai_request)').all().some(col => col.name === 'revision')) store.db.exec('ALTER TABLE pending_ai_request ADD COLUMN revision INTEGER NOT NULL DEFAULT 1')
  if (!store.db.prepare('PRAGMA table_info(pending_ai_request)').all().some(col => col.name === 'migration_source_id')) store.db.exec('ALTER TABLE pending_ai_request ADD COLUMN migration_source_id TEXT')
  store.db.exec('CREATE UNIQUE INDEX IF NOT EXISTS pending_migration_once ON pending_ai_request(migration_source_id) WHERE migration_source_id IS NOT NULL')
  const readCase = (id, request) => { const path = '/v1/dsh/plugin-api/api/juscite-cases/workbench/case?id=' + encodeURIComponent(id); return privacyRequestOwner(request, [path])(path) }
  const scopes = createPrivacyScopes({ vault, rules, configuration: documentReview, sources, readCase })
  const reviewOwner = () => { if (!privacyService) fail('privacy_review_owner_unavailable', 503); return privacyService }
  const ctx = { dataDir, documentReview, invokePrivacy, sources, privacyService, modelText, shutdown, prepared, outboundReceipts, pendingReview, legacyReviews, rules, vault, store, cipher, audit, readCase, scopes }
  return {
    rules, vault, scopes,
    reviewCandidates: (input, request) => scopes.reviewCandidates(input, request, reviewOwner()),
    reviewDecision: (input, request) => scopes.reviewDecision(input, request, reviewOwner()),
    backupScope: () => backupScopeOf(dataDir, documentReview),
    state: () => ({ rules: rules.state(), vault: vault.state(), legacyRulesApplied: false, contexts: 'encrypted-scoped-rules', ruleScopes: ['global', 'context', 'source'], pendingResume: 'signed-local-deliveries-only', automaticCloudSend: false }),
    readiness: () => reviewOwner().readiness(true),
    collectOutbound: (input, request) => collectOutboundOp(ctx, input, request),
    confirmOutbound: (input, request) => confirmOutboundOp(ctx, input, request),
    cancelOutbound: input => cancelOutboundOp(ctx, input),
    verifyOutbound: (input, request) => verifyOutboundOp(ctx, input, request),
    listRules: async () => ({ ...await rules.list(), scope: 'global', legacy: await vault.legacyRules(), dshTextRules: false, entityTypes: PRIVACY_REVIEW_RULE_TYPES }),
    applyRules: input => applyRulesOp(ctx, input),
    sendStrict: (input, request) => sendStrictOp(ctx, input, request),
    preflight: (input, request) => preflightOp(ctx, input, request),
    exportRules: input => exportRulesOp(ctx, input),
    importRules: input => importRulesOp(ctx, input),
    contexts: () => scopes.contexts(),
    pending: () => ({ items: store.db.prepare('SELECT * FROM pending_ai_request ORDER BY created_at DESC').all().map(v => pendingDto(ctx, v)), count: store.pendingCount() }),
    savePending: input => savePendingOp(ctx, input),
    reviewPending: (input, request) => reviewPendingOp(ctx, input, request),
    resumePending: (input, request) => resumePendingOp(ctx, input, request),
    deletePending: (input, request) => deletePendingOp(ctx, input, request),
    recordModelTurn: entry => modelTurnAudit(ctx, entry),
    audits: () => ({ items: store.db.prepare('SELECT id,kind,subject,created_at AS createdAt,payload_json AS counts FROM audit_events ORDER BY created_at DESC LIMIT 500').all() }),
    async close() { shutdown.abort(); prepared.clear(); await Promise.allSettled([...pendingReview.values()]); await sources.drain?.(); await scopes.close(); await rules.close(); vault.close() },
  }
}

/** Root mounts this next to the existing privacy service; every operation reuses the same owner. */
export function mountPrivacyControlRoutes(ctx, { dataDir = process.env.JUSCITE_DATA_DIR, documentReview, privacyService } = {}) {
  const invokePrivacy = (action, input, request, options) => invokePrivacyAction(privacyService, PRIVACY_PREFIX, action, input, request, options, (value, status) => {
    throw Object.assign(new PrivacyRulesError(value.error || 'privacy_operation_failed', status), { running: value.running })
  })
  let service
  const sources = mountPrivacySourceRoutes(ctx, { dataDir, privacyService, getRuleSnapshot: (source, input, request) => service.scopes.snapshot(source, input, request) })
  service = createPrivacyControl({ dataDir, keychain: ctx.keychain, modelText: ctx.modelText, documentReview, invokePrivacy, sources, privacyService })
  ctx.effect(() => ctx.on('pipeline_stage', ev => {
    if (ev?.stage !== 'request_summary') return
    const details = ev?.details, correlationId = typeof details?.correlationId === 'string' ? details.correlationId : ''
    if (!correlationId) return
    try { service.recordModelTurn({ requestId: correlationId, turnId: typeof ev.turnId === 'string' ? ev.turnId : null, step: Number.isSafeInteger(details.stepIndex) ? details.stepIndex : null, model: typeof details.model === 'string' ? details.model : null, scenario: 'reviewed_delivery', summary: { bytes: details.bytes, sha256: details.sha256 }, result: 'transport_attempted' }) } catch { /* 摘要行失败不阻断回合事件流 */ }
  }))
  const routes = [
    ['control-state', 'GET', () => service.state()], ['engine-readiness', 'POST', () => service.readiness()], ['rules', 'GET', () => service.listRules()],
    ['rules-apply', 'POST', input => service.applyRules(input)], ['rules-export', 'POST', input => service.exportRules(input)], ['rules-import', 'POST', input => service.importRules(input)],
    ['legacy-rules-export', 'POST', input => service.vault.exportLegacyRules(input.ids, input.password)], ['contexts', 'GET', () => service.contexts()],
    ['preflight', 'POST', (input, req) => service.preflight(input, req)], ['pending', 'GET', () => service.pending()], ['pending-save', 'POST', input => service.savePending(input)],
    ['pending-review', 'POST', (input, req) => service.reviewPending(input, req)], ['pending-resume', 'POST', (input, req) => service.resumePending(input, req)],
    ['pending-delete', 'POST', (input, req) => service.deletePending(input, req)], ['audit', 'GET', () => service.audits()], ['backup-scope', 'GET', () => service.backupScope()],
    ['context-save', 'POST', (input, req) => service.scopes.saveContext(input, req)], ['scope-rules', 'GET', input => service.scopes.list(input)],
    ['scope-rule-save', 'POST', input => service.scopes.save(input)], ['scope-rule-delete', 'POST', input => service.scopes.delete(input)],
    ['scope-rule-migrate', 'POST', (input, req) => service.scopes.migrate(input, req)], ['scope-rules-export', 'POST', input => service.scopes.export(input)],
    ['scope-rules-import', 'POST', input => service.scopes.import(input)], ['send-strict', 'POST', (input, req) => service.sendStrict(input, req)],
    ['review-candidates', 'POST', (input, req) => service.reviewCandidates(input, req)], ['review-decision', 'POST', (input, req) => service.reviewDecision(input, req)],
    ['outbound-collect', 'POST', (input, req) => service.collectOutbound(input, req)], ['outbound-confirm', 'POST', (input, req) => service.confirmOutbound(input, req)],
    ['outbound-cancel', 'POST', input => service.cancelOutbound(input)],
  ]
  for (const [action, method, handler] of routes) ctx.effect(() => ctx.connection.fetch.register({
    path: PRIVACY_PREFIX + action, methods: method === 'GET' ? ['GET', 'HEAD'] : ['POST'], requestBody: 'buffered',
    fetch: async request => {
      try {
        checkSameOrigin(request, 'privacy_origin_rejected', fail)
        const input = method === 'GET' ? Object.fromEntries(new URL(request.url).searchParams) : await request.json()
        if (!input || typeof input !== 'object' || Array.isArray(input)) fail('privacy_request_invalid')
        return Response.json({ ok: true, ...await handler(input, request) }, { headers: { 'cache-control': 'no-store' } })
      } catch (failure) {
        return Response.json({ ok: false, error: safeFailure(failure), ...(failure.errors ? { errors: failure.errors } : {}), ...(failure.blocked ? { blocked: failure.blocked } : {}), ...(failure.running ? { running: failure.running.map(slot => slot.split(':')[0]) } : {}) }, { status: failure.status || 400, headers: { 'cache-control': 'no-store' } })
      }
    },
  }))
  mountedPrivacyControls.set(ctx, service)
  ctx.effect(() => () => { if (mountedPrivacyControls.get(ctx) === service) mountedPrivacyControls.delete(ctx); service.close() })
  return { service, sources }
}
