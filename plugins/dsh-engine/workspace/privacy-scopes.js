/** Scoped rule facts stay in the existing encrypted privacy tables. Public CLI primitives own rule validation. */
import { randomUUID } from 'node:crypto'
import { PrivacyRulesError, validatePrivacyRules } from './privacy-rules.js'
import { encryptRulePackage, decryptRulePackage, PRIVACY_HIGH_RISK_TYPES } from './privacy-vault.js'
import { assertPassword, runTx } from './infra/privacy/helpers.js'

const fail = (code, status = 400) => { throw new PrivacyRulesError(code, status) }
const modernKind = 'public-scoped-v1', migrationKind = 'public-migration-reference-v1'
const persistenceUnavailable = new Set(['privacy_document_not_configured', 'privacy_document_cli_unavailable', 'privacy_document_node26_required', 'privacy_rules_not_configured', 'privacy_rules_process_unavailable', 'privacy_rules_closed', 'privacy_rules_timeout'])
const emptyDoc = () => ({ schemaVersion: 'custom-rules-v1', revision: 0, rules: [], blacklist: [], whitelist: [] })
const literalPattern = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const passwordOf = input => assertPassword(input, fail)
const INSERT_RULE_SQL = 'INSERT INTO privacy_rule(id,context_id,source_id,scope,kind,entity_type,value_hash,value_cipher,note,treatment,enabled,version,created_at,updated_at)VALUES(?,?,?,?,?,?,?,?,?,?,?,1,?,?)'

export const PRIVACY_REVIEW_RULE_TYPES = ['person_name', 'organization', 'case_number', 'id_card', 'mobile', 'landline', 'bank_card', 'email', 'address', 'passport', 'credit_code', 'vehicle_plate', 'secret', 'face', 'seal']
export const PRIVACY_REVIEW_TYPE_MAP = { name: 'person_name', org_suffix: 'organization', case_no: 'case_number', id_card: 'id_card', phone: 'mobile', landline: 'landline', bank_card: 'bank_card', email: 'email', address_label: 'address', passport: 'passport', uscc: 'credit_code', plate: 'vehicle_plate', face_detect: 'face', seal: 'seal' }
export function assertPrivacyWhitelistType(entityType) {
  if (!entityType) fail('privacy_whitelist_type_required')
  if (!PRIVACY_REVIEW_RULE_TYPES.includes(entityType)) fail('privacy_rule_entity_type_invalid')
  if (PRIVACY_HIGH_RISK_TYPES.includes(entityType)) fail('privacy_review_high_risk_whitelist_forbidden', 409)
}

const contextRow = (ctx, id) => { const row = ctx.db.prepare('SELECT * FROM privacy_context WHERE id=?').get(String(id || '')); if (!row || row.kind === 'source') fail('privacy_context_not_found', 404); return row }
const contextDto = row => ({ id: row.id, name: row.name, kind: row.kind, caseId: row.case_id, revision: row.rule_version, archived: row.archived === 1 })
const decodeRow = async (ctx, row) => { try { return JSON.parse((await ctx.cipher.decrypt(Buffer.from(row.value_cipher, 'base64'), 'privacy-rule:' + row.id)).toString('utf8')) } catch (f) { fail(f.code || 'privacy_cipher_unavailable', 503) } }
const bucketOf = (ctx, input) => {
  if (input.scope === 'context') { const row = contextRow(ctx, input.contextId); if (row.archived) fail('privacy_context_archived', 409); return { id: row.id, row, scope: 'context', contextId: row.id, sourceId: null, caseId: row.case_id } }
  if (input.scope === 'source') { const s = ctx.sources.item(input.sourceId).source, id = 'source:' + s.id; return { id, row: ctx.db.prepare('SELECT * FROM privacy_context WHERE id=?').get(id), scope: 'source', contextId: id, sourceId: s.id, caseId: s.caseId, name: s.displayName } }
  fail('privacy_rule_scope_invalid')
}
const revisionOf = group => group.row?.rule_version ?? 0
const assertRevision = (group, input) => { if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision !== revisionOf(group)) fail('privacy_scope_revision_conflict', 409) }
const rowsOf = (ctx, group) => ctx.db.prepare('SELECT * FROM privacy_rule WHERE kind=? AND context_id=? AND scope=? ORDER BY created_at,id').all(modernKind, group.id, group.scope)
const ensureBucket = (ctx, group) => { if (!group.row) ctx.db.prepare('INSERT INTO privacy_context(id,kind,case_id,name,rule_version,mapping_version,created_at,updated_at)VALUES(?,?,?,?,0,1,?,?)').run(group.id, 'source', group.caseId || null, group.name, Date.now(), Date.now()) }
const bumpRevision = (ctx, group) => ctx.db.prepare('UPDATE privacy_context SET rule_version=rule_version+1,updated_at=? WHERE id=?').run(Date.now(), group.id)
const retireRuleRow = (ctx, row) => row.migration_source_id ? ctx.db.prepare('UPDATE privacy_rule SET kind=?,enabled=0,value_hash=NULL,updated_at=? WHERE id=?').run(migrationKind, Date.now(), row.id) : ctx.db.prepare('DELETE FROM privacy_rule WHERE id=?').run(row.id)
const contribution = (doc, row, payload) => {
  if (row.enabled !== 1) return
  if (payload.type === 'regex') doc.rules.push({ id: row.id, pattern: payload.pattern, label: payload.label || '', track: payload.track, enabled: true })
  else if (payload.type === 'blacklist' || payload.type === 'whitelist') doc[payload.type].push(payload.value)
  else fail('privacy_rule_type_unsupported', 409)
}
const validatePayload = payload => {
  if (!payload || !['regex', 'blacklist', 'whitelist'].includes(payload.type)) fail('privacy_rule_type_unsupported')
  if (payload.entityType !== undefined && !PRIVACY_REVIEW_RULE_TYPES.includes(payload.entityType)) fail('privacy_rule_entity_type_invalid')
  if (payload.type === 'whitelist') assertPrivacyWhitelistType(payload.entityType)
}
async function validateCollection(ctx, records) {
  const doc = await ctx.rules.list(), disabled = []
  for (const r of records) { if (r.enabled === 1) contribution(doc, r, r.payload); else { const ind = emptyDoc(); contribution(ind, { ...r, enabled: 1 }, r.payload); disabled.push(ind) } }
  doc.blacklist = [...new Set(doc.blacklist)]; doc.whitelist = [...new Set(doc.whitelist)]
  await validatePrivacyRules(ctx.configuration, [...disabled, doc])
}
const missingLegacy = (ctx, where, args) => ctx.db.prepare(`SELECT id FROM privacy_rule r WHERE enabled=1 AND kind NOT IN (?,?) AND ${where} AND NOT EXISTS(SELECT 1 FROM privacy_rule migrated WHERE migrated.migration_source_id=r.id)`).all(modernKind, migrationKind, ...args)
async function reviewSource(ctx, input, request) {
  const source = ctx.sources.item(input.id, input).source
  if (source.legacy || source.reviewKind !== 'document' || !source.reviewRef) fail('privacy_review_required', 409)
  if (source.caseId && (await ctx.readCase(source.caseId, request)).case?.id !== source.caseId) fail('privacy_context_case_not_found', 404)
  return source
}
const candidateDto = span => ({ index: span.index, start: span.start, end: span.end, type: span.type, entityType: PRIVACY_REVIEW_TYPE_MAP[span.type] || null, status: span.status, action: span.action })

async function reviewCandidatesOp(ctx, input, request, owner) {
  const source = await reviewSource(ctx, input, request), state = await owner.reviewState(source.reviewRef, request), avail = ctx.rules.state()
  let global, persistenceError = avail.closed ? 'privacy_rules_closed' : !avail.configured ? 'privacy_rules_not_configured' : null
  if (!persistenceError) try { global = await ctx.rules.list() } catch (f) { if (!persistenceUnavailable.has(f.code)) throw f; persistenceError = f.code }
  return { sourceId: source.id, reviewRef: source.reviewRef, eventCount: state.eventCount, candidates: state.spans.map(candidateDto), revisions: { global: global?.revision ?? null, source: revisionOf(bucketOf(ctx, { scope: 'source', sourceId: source.id })), context: source.ruleContextId ? revisionOf(bucketOf(ctx, { scope: 'context', contextId: source.ruleContextId })) : null }, contextId: source.ruleContextId, persistenceAvailable: !persistenceError, ...(persistenceError ? { persistenceError } : {}) }
}

async function persistReviewRule(ctx, { input, source, span, scope, entityType, group, value, payload, hash, global }) {
  let ruleApplied = false
  try {
    const id = 'rsc_' + randomUUID(), encrypted = (await ctx.cipher.encrypt(Buffer.from(JSON.stringify(payload)), 'privacy-rule:' + id)).toString('base64')
    let globalRevision = global?.revision
    if (global && !global.whitelist.includes(value)) globalRevision = (await ctx.rules.apply({ revision: global.revision, whitelist: { add: [value] } })).revision
    ruleApplied = !!global
    const gi = scope === 'source' ? { scope, sourceId: source.id } : { scope, contextId: source.ruleContextId }
    runTx(ctx.db, () => {
      if (group) { const cur = bucketOf(ctx, gi); assertRevision(cur, input); ensureBucket(ctx, cur) }
      ctx.db.prepare(INSERT_RULE_SQL).run(id, group?.id || null, scope === 'source' ? source.id : null, scope, modernKind, 'public-whitelist', hash, encrypted, 'public review decision', 'keep', 1, Date.now(), Date.now())
      if (group) bumpRevision(ctx, group)
      ctx.audit('privacy.rule.review_sink', id, { scope, sourceId: source.id, reviewRef: source.reviewRef, index: span.index, entityType, valueHash: hash, deduped: false })
    })
    return { decisionApplied: true, ruleSaved: true, scope, privacyRuleId: id, deduped: false, revision: globalRevision ?? revisionOf(bucketOf(ctx, gi)), deliveryAvailable: false }
  } catch (f) { return { decisionApplied: true, ruleSaved: false, ruleApplied, scope, partial: true, error: f instanceof PrivacyRulesError ? f.code : 'privacy_review_rule_save_failed', deliveryAvailable: false } }
}

async function reviewDecisionOp(ctx, input, request, owner) {
  if (input.confirmReviewed !== true || !Number.isSafeInteger(input.index) || input.index < 0 || !['occurrence', 'source', 'context', 'global'].includes(input.ruleScope)) fail('privacy_review_decision_invalid')
  const source = await reviewSource(ctx, input, request)
  if (input.expectedReviewRef !== source.reviewRef) fail('privacy_review_reference_conflict', 409)
  const state = await owner.reviewState(source.reviewRef, request), span = state.spans.find(r => r.index === input.index)
  if (!span || span.status !== 'active' || typeof span.surface !== 'string' || !span.surface.length) fail('privacy_review_candidate_unavailable', 409)
  const entityType = PRIVACY_REVIEW_TYPE_MAP[span.type] || null, scope = input.ruleScope
  if (scope !== 'occurrence' && (!ctx.rules.state().configured || ctx.rules.state().closed)) fail('privacy_rule_persistence_unavailable', 503)
  if (scope !== 'occurrence' && !entityType) fail('privacy_review_type_occurrence_only', 409)
  if (scope !== 'occurrence' && (PRIVACY_HIGH_RISK_TYPES.includes(entityType) || state.spans.some(r => r.surface === span.surface && PRIVACY_HIGH_RISK_TYPES.includes(PRIVACY_REVIEW_TYPE_MAP[r.type])))) fail('privacy_review_high_risk_whitelist_forbidden', 409)
  const group = scope === 'source' ? bucketOf(ctx, { scope, sourceId: source.id }) : scope === 'context' ? bucketOf(ctx, { scope, contextId: source.ruleContextId }) : null
  const value = span.surface, payload = { type: 'whitelist', value, entityType }
  const hash = scope === 'occurrence' ? null : await ctx.cipher.digest(JSON.stringify(payload), 'public-scoped:' + scope + ':' + (group?.id || 'global'))
  const prior = hash ? ctx.db.prepare("SELECT * FROM privacy_rule WHERE kind=? AND scope=? AND COALESCE(context_id,'')=? AND value_hash=?").get(modernKind, scope, group?.id || '', hash) : null
  if (input.expectedEventCount !== state.eventCount && !(prior && span.action === 'keep')) fail('privacy_review_revision_conflict', 409)
  let global = null
  try {
    if (scope === 'global') global = await ctx.rules.list()
    else if (prior && persistenceUnavailable.has(ctx.rules.state().lastErrorCode)) await ctx.rules.list()
    if (scope !== 'occurrence' && !prior) {
      if (input.expectedRevision !== (global?.revision ?? revisionOf(group))) fail('privacy_scope_revision_conflict', 409)
      validatePayload(payload)
      if (group) { const records = []; for (const r of rowsOf(ctx, group)) records.push({ ...r, payload: await decodeRow(ctx, r) }); records.push({ id: 'review-validation', enabled: 1, payload }); await validateCollection(ctx, records) }
    }
  } catch (f) { if (persistenceUnavailable.has(f.code)) fail('privacy_rule_persistence_unavailable', 503); throw f }
  if (ctx.sources.item(source.id).source.reviewRef !== source.reviewRef) fail('privacy_review_reference_conflict', 409)
  const curState = await owner.reviewState(source.reviewRef, request), curSpan = curState.spans.find(r => r.index === span.index)
  if (!curSpan || curSpan.start !== span.start || curSpan.end !== span.end || curSpan.type !== span.type || curSpan.surface !== value || curSpan.status !== 'active') fail('privacy_review_candidate_unavailable', 409)
  if (input.expectedEventCount !== curState.eventCount && !(prior && curSpan.action === 'keep')) fail('privacy_review_revision_conflict', 409)
  if (curSpan.action !== 'keep') {
    const changed = await owner.keepReviewSpan(source.reviewRef, span.index, request), kept = changed.spans.find(r => r.index === span.index)
    if (changed.eventCount !== curState.eventCount + 1) { await owner.cancelReview(source.reviewRef); ctx.audit('privacy.review.concurrent.pause', source.id, { reviewRef: source.reviewRef, index: span.index }); return { decisionApplied: true, ruleSaved: false, scope, partial: true, reviewPaused: true, restartReviewRequired: true, error: 'privacy_review_concurrent_decision', deliveryAvailable: false } }
    if (!kept || kept.start !== span.start || kept.end !== span.end || kept.type !== span.type || kept.surface !== value || kept.action !== 'keep') fail('privacy_review_decision_unconfirmed', 409)
  }
  if (scope === 'occurrence') { ctx.audit('privacy.review.occurrence', source.id, { reviewRef: source.reviewRef, index: span.index }); return { decisionApplied: true, ruleSaved: false, scope, deliveryAvailable: false } }
  if (prior) { ctx.audit('privacy.rule.review_sink', prior.id, { scope, sourceId: source.id, reviewRef: source.reviewRef, index: span.index, entityType, valueHash: hash, deduped: true }); return { decisionApplied: true, ruleSaved: true, scope, privacyRuleId: prior.id, deduped: true, ruleActive: global ? global.whitelist.includes(value) : prior.enabled === 1, revision: global?.revision ?? revisionOf(group), deliveryAvailable: false } }
  return persistReviewRule(ctx, { input, source, span, scope, entityType, group, value, payload, hash, global })
}

async function saveContextOp(ctx, input, request) {
  if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 160) fail('privacy_context_name_invalid')
  if (!['project', 'case'].includes(input.kind)) fail('privacy_context_kind_invalid')
  const caseId = input.caseId || null
  if (caseId) { if ((await ctx.readCase(caseId, request)).case?.id !== caseId) fail('privacy_context_case_not_found', 404) }
  else if (input.kind === 'case') fail('privacy_context_case_required')
  const prev = input.id ? contextRow(ctx, input.id) : null
  if (prev && input.expectedRevision !== prev.rule_version) fail('privacy_scope_revision_conflict', 409)
  if (prev && (prev.case_id !== caseId || prev.kind !== input.kind)) fail('privacy_context_identity_immutable', 409)
  const id = prev?.id || 'ctx_' + randomUUID(), now = Date.now()
  runTx(ctx.db, () => {
    if (prev && contextRow(ctx, id).rule_version !== input.expectedRevision) fail('privacy_scope_revision_conflict', 409)
    if (prev) ctx.db.prepare('UPDATE privacy_context SET name=?,archived=?,rule_version=rule_version+1,updated_at=? WHERE id=?').run(input.name.trim(), input.archived === true ? 1 : 0, now, id)
    else ctx.db.prepare('INSERT INTO privacy_context(id,kind,case_id,name,rule_version,mapping_version,created_at,updated_at,archived)VALUES(?,?,?,?,1,1,?,?,0)').run(id, input.kind, caseId, input.name.trim(), now, now)
    ctx.audit('privacy.context.save', id, { archived: input.archived === true })
  })
  return { context: contextDto(contextRow(ctx, id)) }
}

async function listRulesOp(ctx, input) {
  const group = bucketOf(ctx, input), result = []
  for (const row of rowsOf(ctx, group)) result.push({ id: row.id, version: row.version, ...await decodeRow(ctx, row), enabled: row.enabled === 1, migratedFrom: row.migration_source_id })
  return { scope: group.scope, contextId: group.scope === 'context' ? group.contextId : null, sourceId: group.sourceId, revision: revisionOf(group), rules: result, entityTypes: PRIVACY_REVIEW_RULE_TYPES }
}

async function saveRuleOp(ctx, input) {
  let group = bucketOf(ctx, input); assertRevision(group, input)
  const prev = input.id ? ctx.db.prepare('SELECT * FROM privacy_rule WHERE id=? AND kind=?').get(input.id, modernKind) : null
  if (input.id && !prev) fail('privacy_scoped_rule_not_found', 404)
  if (prev && (prev.context_id !== group.id || prev.scope !== group.scope)) fail('privacy_rule_scope_mismatch', 403)
  const entityType = input.entityType ?? (prev ? (await decodeRow(ctx, prev)).entityType : undefined)
  const payload = { type: input.type, ...(input.type === 'regex' ? { pattern: input.pattern, label: input.label || '', track: input.track || 'mask' } : { value: input.value }), ...(entityType === undefined ? {} : { entityType }) }
  validatePayload(payload)
  if (prev && prev.enabled === (input.enabled === false ? 0 : 1) && JSON.stringify(await decodeRow(ctx, prev)) === JSON.stringify(payload)) return { ...await listRulesOp(ctx, input), created: false, unchanged: true }
  const id = prev?.id || 'rsc_' + randomUUID(), records = []
  for (const row of rowsOf(ctx, group)) if (row.id !== prev?.id) records.push({ ...row, payload: await decodeRow(ctx, row) })
  records.push({ id, enabled: input.enabled === false ? 0 : 1, payload }); await validateCollection(ctx, records)
  const hash = await ctx.cipher.digest(JSON.stringify(payload), 'public-scoped:' + group.scope + ':' + group.id)
  const dup = ctx.db.prepare('SELECT id FROM privacy_rule WHERE kind=? AND context_id=? AND scope=? AND entity_type=? AND value_hash=?').get(modernKind, group.id, group.scope, 'public-' + payload.type, hash)
  if (dup && dup.id !== id) { if (!input.id) return { ...await listRulesOp(ctx, input), created: false }; fail('privacy_scope_rule_duplicate', 409) }
  const enc = (await ctx.cipher.encrypt(Buffer.from(JSON.stringify(payload)), 'privacy-rule:' + id)).toString('base64'), now = Date.now()
  runTx(ctx.db, () => {
    group = bucketOf(ctx, input); assertRevision(group, input); ensureBucket(ctx, group)
    if (prev) ctx.db.prepare('UPDATE privacy_rule SET value_cipher=?,value_hash=?,entity_type=?,treatment=?,enabled=?,version=version+1,updated_at=? WHERE id=?').run(enc, hash, 'public-' + payload.type, payload.track || 'mask', input.enabled === false ? 0 : 1, now, id)
    else ctx.db.prepare(INSERT_RULE_SQL).run(id, group.contextId, group.sourceId, group.scope, modernKind, 'public-' + payload.type, hash, enc, 'public owner scoped rule', payload.track || 'mask', input.enabled === false ? 0 : 1, now, now)
    bumpRevision(ctx, group); ctx.audit('privacy.scope.rule.save', id, { scope: group.scope, contextId: group.scope === 'context' ? group.contextId : null, sourceId: group.sourceId })
  })
  return listRulesOp(ctx, input)
}

async function deleteRuleOp(ctx, input) {
  let group = bucketOf(ctx, input); assertRevision(group, input)
  const row = ctx.db.prepare('SELECT * FROM privacy_rule WHERE id=? AND kind=?').get(String(input.id || ''), modernKind)
  if (!row || row.context_id !== group.id || row.scope !== group.scope) fail('privacy_scoped_rule_not_found', 404)
  runTx(ctx.db, () => { group = bucketOf(ctx, input); assertRevision(group, input); retireRuleRow(ctx, row); bumpRevision(ctx, group); ctx.audit('privacy.scope.rule.delete', row.id, { scope: group.scope }) })
  return listRulesOp(ctx, input)
}

async function importRulesOp(ctx, input) {
  passwordOf(input); if (input.confirmTarget !== true || !['merge', 'replace'].includes(input.mode)) fail('privacy_scope_import_confirmation_required')
  if (typeof input.contentBase64 !== 'string' || input.contentBase64.length > 8 * 1024 * 1024) fail('privacy_scope_package_invalid')
  let pack; try { pack = decryptRulePackage(Buffer.from(input.contentBase64, 'base64'), input.password) } catch { fail('privacy_scope_package_invalid') }
  if (pack.schema !== 'juscite-scoped-rules-v1' || !Array.isArray(pack.records)) fail('privacy_scope_package_invalid')
  let group = bucketOf(ctx, input); assertRevision(group, input)
  const existing = rowsOf(ctx, group), prepared = [], seen = new Set(); let ignored = 0
  if (input.mode === 'merge') for (const row of existing) seen.add(JSON.stringify(await decodeRow(ctx, row)))
  const allowedKeys = ['id', 'version', 'migratedFrom', 'type', 'pattern', 'label', 'track', 'value', 'enabled', 'entityType']
  for (const r of pack.records) {
    if (!r || Object.keys(r).some(k => !allowedKeys.includes(k))) fail('privacy_scope_package_invalid')
    const ent = r.entityType ?? (r.type === 'whitelist' ? input.whitelistEntityType : undefined)
    const payload = { type: r.type, ...(r.type === 'regex' ? { pattern: r.pattern, label: r.label || '', track: r.track || 'mask' } : { value: r.value }), ...(ent === undefined ? {} : { entityType: ent }) }
    validatePayload(payload); const idStr = JSON.stringify(payload)
    if (seen.has(idStr)) { ignored++; continue }
    seen.add(idStr); const id = 'rsc_' + randomUUID()
    prepared.push({ id, payload, enabled: r.enabled === false ? 0 : 1, cipher: (await ctx.cipher.encrypt(Buffer.from(idStr), 'privacy-rule:' + id)).toString('base64'), hash: await ctx.cipher.digest(idStr, 'public-scoped:' + group.scope + ':' + group.id) })
  }
  const effective = input.mode === 'merge' ? await Promise.all(existing.map(async row => ({ ...row, payload: await decodeRow(ctx, row) }))) : []
  await validateCollection(ctx, [...effective, ...prepared])
  runTx(ctx.db, () => {
    group = bucketOf(ctx, input); assertRevision(group, input); ensureBucket(ctx, group)
    if (input.mode === 'replace') for (const row of existing) retireRuleRow(ctx, row)
    for (const r of prepared) ctx.db.prepare(INSERT_RULE_SQL).run(r.id, group.contextId, group.sourceId, group.scope, modernKind, 'public-' + r.payload.type, r.hash, r.cipher, 'explicit scoped import', r.payload.track || 'mask', r.enabled, Date.now(), Date.now())
    if (prepared.length || input.mode === 'replace') { bumpRevision(ctx, group); ctx.audit('privacy.scope.rule.import', group.id, { scope: group.scope, mode: input.mode, count: prepared.length, ignored }) }
  })
  return { ...await listRulesOp(ctx, input), imported: prepared.length, ignored }
}

async function snapshotOp(ctx, source, input = {}, request) {
  const caseId = source?.caseId || input.caseId || null
  if (caseId && request && (await ctx.readCase(caseId, request)).case?.id !== caseId) fail('privacy_context_case_not_found', 404)
  let selected = input.ruleContextId === undefined ? source?.ruleContextId : input.ruleContextId
  if (!selected && caseId) { const avail = ctx.db.prepare("SELECT id FROM privacy_context WHERE case_id=? AND kind<>'source' AND archived=0 ORDER BY id").all(caseId); if (avail.length > 1) fail('privacy_rule_context_selection_required', 409); selected = avail[0]?.id || null }
  const selCtx = selected ? contextRow(ctx, selected) : null
  if (selCtx?.archived) fail('privacy_context_archived', 409)
  if (selCtx?.case_id && selCtx.case_id !== caseId) fail('privacy_rule_context_case_mismatch', 403)
  const inherited = source?.legacySourceId ? ctx.sources.item(source.legacySourceId).source : null
  if (inherited && inherited.caseId !== source.caseId) fail('privacy_rule_source_case_mismatch', 403)
  const global = await ctx.rules.list(), doc = { ...global, rules: global.rules.map(r => ({ ...r })), blacklist: [...global.blacklist], whitelist: [...global.whitelist] }
  const groups = [...(source ? [bucketOf(ctx, { scope: 'source', sourceId: source.id })] : []), ...(inherited ? [bucketOf(ctx, { scope: 'source', sourceId: inherited.id })] : []), ...(selCtx ? [bucketOf(ctx, { scope: 'context', contextId: selCtx.id })] : [])]
  const legacy = missingLegacy(ctx, "r.scope='global'", [])
  for (const g of groups) legacy.push(...missingLegacy(ctx, g.scope === 'source' ? "r.scope='source' AND r.source_id=?" : "r.scope='context' AND r.context_id=?", [g.scope === 'source' ? g.sourceId : g.id]))
  if (legacy.length) fail('privacy_legacy_rule_migration_required', 409)
  for (const g of groups) for (const row of rowsOf(ctx, g)) contribution(doc, row, await decodeRow(ctx, row))
  doc.blacklist = [...new Set(doc.blacklist)]; doc.whitelist = [...new Set(doc.whitelist)]; await validatePrivacyRules(ctx.configuration, doc)
  return { document: doc, lineage: { globalRevision: global.revision, contextId: selCtx?.id || null, contextRevision: selCtx?.rule_version || 0, sourceRevision: source ? revisionOf(groups[0]) : 0, ...(inherited ? { inheritedSourceId: inherited.id, inheritedSourceRevision: revisionOf(groups[1]) } : {}), ruleCount: doc.rules.length, blacklistCount: doc.blacklist.length, whitelistCount: doc.whitelist.length } }
}

async function migrateRuleOp(ctx, input) {
  if (input.confirmMigration !== true || !['blacklist', 'whitelist', 'regex'].includes(input.targetType)) fail('privacy_legacy_migration_confirmation_required')
  const row = ctx.db.prepare('SELECT * FROM privacy_rule WHERE id=?').get(String(input.id || ''))
  if (!row || [modernKind, migrationKind].includes(row.kind)) fail('privacy_legacy_rule_not_found', 404)
  if (input.targetType === 'whitelist' && PRIVACY_HIGH_RISK_TYPES.includes(row.entity_type)) fail('privacy_review_high_risk_whitelist_forbidden', 409)
  const existing = ctx.db.prepare('SELECT id FROM privacy_rule WHERE migration_source_id=?').get(row.id)
  if (existing) return { migrated: true, id: existing.id, created: false }
  if (!['global', 'context', 'source'].includes(row.scope)) fail('privacy_legacy_rule_scope_invalid', 409)
  const value = (await ctx.cipher.decrypt(Buffer.from(row.value_cipher, 'base64'), 'privacy-rule:' + row.id)).toString('utf8')
  const payload = input.targetType === 'regex' ? { type: 'regex', pattern: literalPattern(value), label: '已确认迁入的旧规则', track: input.track || 'replace' } : { type: input.targetType, value, ...(input.targetType === 'whitelist' ? { entityType: row.entity_type } : {}) }
  validatePayload(payload)
  const id = 'rmig_' + row.id, now = Date.now(), enc = (await ctx.cipher.encrypt(Buffer.from(JSON.stringify(payload)), 'privacy-rule:' + id)).toString('base64')
  if (row.scope === 'global') {
    if (row.enabled !== 1 && payload.type !== 'regex' && input.enable !== true) fail('privacy_legacy_disabled_rule_requires_explicit_enable', 409)
    const cur = await ctx.rules.list(); if (input.expectedRevision !== cur.revision) fail('rules_revision_conflict', 409)
    const prior = payload.type === 'regex' ? cur.rules.find(r => r.id === id) : null
    if (prior && (prior.pattern !== payload.pattern || prior.track !== payload.track || prior.enabled !== (row.enabled === 1))) fail('privacy_migration_target_conflict', 409)
    const already = payload.type === 'regex' ? !!prior : cur[payload.type].includes(value)
    const change = payload.type === 'regex' ? { add: [{ id, pattern: payload.pattern, label: payload.label, track: payload.track, enabled: row.enabled === 1 }] } : { [payload.type]: { add: [value] } }
    const applied = already ? { revision: cur.revision } : await ctx.rules.apply({ revision: cur.revision, ...change })
    try { runTx(ctx.db, () => { ctx.db.prepare('INSERT INTO privacy_rule(id,scope,kind,entity_type,value_cipher,note,treatment,enabled,version,created_at,updated_at,migration_source_id)VALUES(?,?,?,?,?,?,?,0,1,?,?,?)').run(id, 'global', migrationKind, 'public-global-reference', enc, 'explicit legacy migration reference', payload.track || 'mask', now, now, row.id); ctx.audit('privacy.legacy.rule.migrate', row.id, { scope: 'global', globalRevision: applied.revision }) }) }
    catch { fail('privacy_migration_record_pending', 503) }
    return { migrated: true, created: true, id, scope: 'global', globalRevision: applied.revision }
  }
  const gi = row.scope === 'source' ? { scope: 'source', sourceId: row.source_id } : { scope: 'context', contextId: row.context_id }
  let group = bucketOf(ctx, gi); assertRevision(group, input)
  const effective = []; for (const item of rowsOf(ctx, group)) effective.push({ ...item, payload: await decodeRow(ctx, item) })
  effective.push({ id, enabled: row.enabled, payload }); await validateCollection(ctx, effective)
  runTx(ctx.db, () => {
    group = bucketOf(ctx, gi); assertRevision(group, input); ensureBucket(ctx, group)
    ctx.db.prepare('INSERT INTO privacy_rule(id,context_id,source_id,scope,kind,entity_type,value_cipher,note,treatment,enabled,version,created_at,updated_at,migration_source_id)VALUES(?,?,?,?,?,?,?,?,?,?,1,?,?,?)').run(id, group.contextId, group.sourceId, group.scope, modernKind, 'public-' + payload.type, enc, 'explicit legacy migration', payload.track || 'mask', row.enabled, now, now, row.id)
    bumpRevision(ctx, group); ctx.audit('privacy.legacy.rule.migrate', row.id, { scope: group.scope, contextId: group.scope === 'context' ? group.id : null, sourceId: group.sourceId })
  })
  return { migrated: true, created: true, id, scope: group.scope, revision: revisionOf(bucketOf(ctx, gi)) }
}

export function createPrivacyScopes({ vault, rules, configuration, sources, readCase }) {
  const { store, cipher, audit } = vault, db = store.db
  if (!db.prepare('PRAGMA table_info(privacy_context)').all().some(r => r.name === 'archived')) db.exec('ALTER TABLE privacy_context ADD COLUMN archived INTEGER NOT NULL DEFAULT 0')
  if (!db.prepare('PRAGMA table_info(privacy_rule)').all().some(r => r.name === 'migration_source_id')) db.exec('ALTER TABLE privacy_rule ADD COLUMN migration_source_id TEXT')
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS privacy_rule_migration_once ON privacy_rule(migration_source_id) WHERE migration_source_id IS NOT NULL')
  let tail = Promise.resolve(), closed = false
  const serial = op => { if (closed) fail('privacy_scopes_closed', 503); const cur = tail.then(op); tail = cur.then(() => undefined, () => undefined); return cur }
  const ctx = { db, cipher, audit, rules, configuration, sources, readCase }
  return {
    reviewCandidates: (input, request, owner) => reviewCandidatesOp(ctx, input, request, owner),
    reviewDecision: (input, request, owner) => serial(() => reviewDecisionOp(ctx, input, request, owner)),
    contexts: () => ({ contexts: db.prepare("SELECT * FROM privacy_context WHERE kind<>'source' ORDER BY updated_at DESC,id").all().map(contextDto), readonly: false }),
    saveContext: (input, request) => serial(() => saveContextOp(ctx, input, request)),
    list: input => listRulesOp(ctx, input),
    save: input => serial(() => saveRuleOp(ctx, input)),
    delete: input => serial(() => deleteRuleOp(ctx, input)),
    async export(input) { const cur = await listRulesOp(ctx, input), contentBase64 = encryptRulePackage({ schema: 'juscite-scoped-rules-v1', scope: cur.scope, contextId: cur.contextId, sourceId: cur.sourceId, revision: cur.revision, records: cur.rules }, passwordOf(input)).toString('base64'); audit('privacy.scope.rule.export', cur.contextId || cur.sourceId, { scope: cur.scope, count: cur.rules.length }); return { format: 'lvrules', contentBase64, count: cur.rules.length, scope: cur.scope } },
    import: input => serial(() => importRulesOp(ctx, input)),
    snapshot: (source, input = {}, request) => serial(() => snapshotOp(ctx, source, input, request)),
    migrate: input => serial(() => migrateRuleOp(ctx, input)),
    async close() { closed = true; await tail },
  }
}
