/**
 * 事实底稿（case_fact_sheets 单表，A0795 主项 + A0206 来源锚 + A0207 成对留痕 +
 * A0201 三重哈希 + A1155 判据 + R009 证据定性边界 + P07-W04 庭审攻防 + P09-W51 判断三标）。
 * 核心纯函数与业务操作拆置于 lib/domain/facts-*.js，本文件保留完整重导出与路由/工具挂载。
 */
import { defineTool } from '@deepseek-ai/dsh-tools'
import { API_PREFIX, NamedApiError, invalid, jsonResponse, queryOf, trimStr } from './lib/shared.js'
import {
  FACTS_DIGEST_METHOD_VERSION, calculateInputHash, calculateIntakeDigest,
  calculateOutputDigest, canonicalHash, canonicalJson, computeDigests,
  digestStaleReasons, factContentHash,
} from './lib/domain/facts-digests.js'
import { checkCasefile, checkFacts, isSubsequence, isValidCalendarDay } from './lib/domain/facts-checks.js'
import {
  CLAIM_DIRECTIONS, CLAIM_STANCES, CONFIDENCE_LEVELS, CONFIDENCE_TIERS,
  COUNTERATTACK_KINDS, DECISIVE_LIMIT, ISSUE_KINDS, ISSUE_LEVELS, ISSUE_STATUSES,
  TIER_VISUAL, TRIAL_MATURITY, allocateFid, createCaseMaterialsFace,
  ensureFactsTable, exportSnapshot, getFactSheet, loadSheet,
} from './lib/domain/facts-store.js'
import { addFactSource, assertSourceAnchored, saveFactSheet } from './lib/domain/facts-mutations.js'
import { getTrialAnalysis, listIssues, registerCounterattack, saveIssue, saveTrialAnalysis } from './lib/domain/facts-trial.js'
import { FactsService, createFactsService, listClaims, normalizeClaim, underlying } from './lib/domain/facts-claims.js'

export {
  CLAIM_DIRECTIONS, CLAIM_STANCES, CONFIDENCE_LEVELS, CONFIDENCE_TIERS,
  COUNTERATTACK_KINDS, DECISIVE_LIMIT, FACTS_DIGEST_METHOD_VERSION, FactsService,
  ISSUE_KINDS, ISSUE_LEVELS, ISSUE_STATUSES, TIER_VISUAL, TRIAL_MATURITY,
  allocateFid, calculateInputHash, calculateIntakeDigest, calculateOutputDigest,
  canonicalHash, canonicalJson, checkCasefile, checkFacts, computeDigests,
  createCaseMaterialsFace, createFactsService, digestStaleReasons, factContentHash,
  isSubsequence, isValidCalendarDay, listClaims, normalizeClaim, underlying,
}

function createFactsRoute(ctx, registry, { readOnly = false } = {}) {
  return (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `${API_PREFIX}${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return await registry.access.asActor(request.signal, async (principal) => {
          const post = !readOnly && request.method === 'POST'
          const input = post ? await request.json() : Object.fromEntries(queryOf(request))
          const caseId = trimStr(input?.caseId)
          if (!caseId || /[\\/\0]/.test(caseId)) throw invalid('需要合法的 caseId')
          await registry.access.must(caseId, post ? 'edit' : 'view')
          const data = await handler(input, {
            caseId, actor: principal, headers: request.headers,
            signal: request.signal, method: request.method, json: jsonResponse,
          })
          return data instanceof Response ? data : jsonResponse(data)
        })
      } catch (error) {
        if (error instanceof NamedApiError)
          return jsonResponse({ ok: false, code: error.code, error: error.message, ...(error.extra ?? {}) }, error.status)
        return jsonResponse({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
      }
    },
  }), `juscite-cases: ${API_PREFIX}${path}`)
}

function handleFactsDigests(db, input) {
  const sheet = loadSheet(db, input.caseId)
  const context = sheet.payload.digest_context ?? { caseType: '', claims: [], defenses: [], proceduralPosture: '' }
  const current = computeDigests(sheet.payload, {
    caseId: input.caseId, caseType: context.caseType ?? '',
    claims: context.claims ?? [], defenses: context.defenses ?? [],
    proceduralPosture: context.proceduralPosture ?? '', framework: context.framework ?? '',
    methodologyVersion: context.methodologyVersion,
  })
  let baseline = sheet.payload.digest_input
  if (typeof input.compare === 'string' && input.compare) {
    try { baseline = JSON.parse(Buffer.from(input.compare, 'base64').toString('utf8')) }
    catch { throw invalid('compare 必须是旧输入快照的 base64(JSON)') }
  }
  const staleReasons = digestStaleReasons(baseline, current.input)
  return {
    ok: true, caseId: input.caseId, revision: sheet.revision,
    digests: sheet.payload.digests, digestInput: sheet.payload.digest_input,
    current: { inputHash: current.inputHash, intakeDigest: current.intakeDigest, outputDigest: current.outputDigest, methodVersion: current.methodVersion },
    stale: staleReasons.length ? staleReasons : null,
  }
}

function registerFactsRoutes(route, db, deps, api) {
  route('/facts/sheet', ['GET', 'HEAD'], async (input) => {
    const sheet = api.getFactSheet(input.caseId)
    const staleRefs = sheet.payload.deleted.length
      ? sheet.payload.deleted.map((fid) => ({ fid, message: `事实 ${fid} 已删除（墓碑保留），旧引用指向墓碑` }))
      : []
    return { ok: true, ...sheet, staleRefs }
  })
  route('/facts/save', ['POST'], async (input, { caseId, actor }) => {
    if (Array.isArray(input.sources)) {
      for (const item of input.sources) {
        const material = await assertSourceAnchored(deps, caseId, item.anchor)
        item.anchor.sourceRevision ??= material.sha256 ?? ''
      }
    }
    return api.saveFactSheet(caseId, input, actor?.principalId ?? 'local operator')
  })
  route('/facts/source', ['POST'], async (input, { caseId, actor, headers, signal }) =>
    api.addFactSource(caseId, String(input.fid ?? ''), input.anchor, input.decision, actor?.principalId ?? 'local operator', headers, signal))
  route('/facts/decision', ['POST'], async (input, { caseId, actor }) =>
    api.saveFactSheet(caseId, { expectedRevision: input.expectedRevision, decisions: [input.decision ?? input] }, actor?.principalId ?? 'local operator'))
  route('/facts/digests', ['GET', 'HEAD'], async (input) => handleFactsDigests(db, input))
  route('/facts/check', ['POST'], async (input) => {
    const casefile = input.casefile ?? (await api.exportSnapshot(input.caseId, input.expectedRevision))
    const result = checkCasefile(casefile, input.sources ?? {})
    return { ok: result.ok, violations: result.violations, schema: 'juscite-viz-casefile/1' }
  })
  route('/facts/export', ['POST'], async (input, { caseId, headers, signal }) => {
    const casefile = await api.exportSnapshot(caseId, input.expectedRevision, headers, signal)
    const result = checkCasefile(casefile, {})
    return { ok: true, casefile, snapshotBase64: Buffer.from(JSON.stringify(casefile), 'utf8').toString('base64'), check: result, note: '快照交 docs 出件（Word/XLSX 读同一份）；check 仅提示不阻断出件' }
  })
  route('/facts/trial/analysis', ['GET', 'HEAD', 'POST'], async (input, { caseId, actor, method }) =>
    method === 'POST' ? api.saveTrialAnalysis(caseId, input, actor?.principalId ?? 'local operator') : { ok: true, ...api.getTrialAnalysis(caseId) })
  route('/facts/trial/counterattacks', ['POST'], async (input, { caseId, actor }) =>
    api.registerCounterattack(caseId, input, actor?.principalId ?? 'local operator'))
  route('/facts/trial/issues', ['GET', 'HEAD', 'POST'], async (input, { caseId, actor, method }) =>
    method === 'POST' ? api.saveIssue(caseId, input, actor?.principalId ?? 'local operator') : api.listIssues(caseId, input))
}

function registerFactsTools(ctx, registry, api) {
  ctx.tools.register(defineTool({
    name: 'facts_read',
    description: '读取案件事实底稿：FID 事实清单、来源锚、墓碑、成对留痕与三摘要。用户问「本案事实底稿」「事实清单」时使用。',
    parameters: { case_id: { type: 'string', required: true, description: '案件 id.' } },
    async execute(args, exec) {
      return registry.access.asActor(exec?.signal, async () => {
        await registry.access.must(String(args?.case_id ?? ''), 'view')
        return api.getFactSheet(String(args?.case_id ?? ''))
      })
    },
  }))
  ctx.tools.register(defineTool({
    name: 'facts_write',
    description: '写入案件事实底稿：增删改事实、记录律师成对决定、重排显示序号（FID 只增不回收，删除留墓碑）。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id.' },
      expectedRevision: { type: 'integer', required: true, description: '底稿当前版本号.' },
      operations: { type: 'array', description: 'add/update/delete/restore/reorder 操作数组.' },
    },
    async execute(args, exec) {
      return registry.access.asActor(exec?.signal, async () => {
        await registry.access.must(String(args?.case_id ?? ''), 'edit')
        return api.saveFactSheet(String(args?.case_id ?? ''), {
          expectedRevision: args?.expectedRevision,
          operations: args?.operations,
        }, 'assistant')
      })
    },
  }))
}

/** 挂载事实底稿（路由 + 工具）。deps 缺省=受控案卷公开面（本插件 evidence 路由回环）。 */
export function mountCaseFacts(ctx, registry, deps = createCaseMaterialsFace(registry)) {
  const db = registry.cases.db
  ensureFactsTable(db)
  const api = {
    getFactSheet: (caseId) => getFactSheet(db, caseId),
    saveFactSheet: (caseId, input, actor) => saveFactSheet(db, registry, caseId, input, actor),
    addFactSource: (caseId, fid, anchor, decision, actor, headers, signal) =>
      addFactSource(db, registry, deps, caseId, fid, anchor, decision, actor, headers, signal),
    exportSnapshot: (caseId, expectedRevision, headers, signal) =>
      exportSnapshot(db, registry, deps, caseId, expectedRevision, headers, signal),
    computeDigests,
    checkCasefile,
    saveTrialAnalysis: (caseId, input, actor) => saveTrialAnalysis(db, registry, caseId, input, actor),
    getTrialAnalysis: (caseId) => getTrialAnalysis(db, caseId),
    registerCounterattack: (caseId, input, actor) => registerCounterattack(db, registry, caseId, input, actor),
    listIssues: (caseId, query) => listIssues(db, caseId, query),
    saveIssue: (caseId, input, actor) => saveIssue(db, registry, caseId, input, actor),
  }
  registerFactsRoutes(createFactsRoute(ctx, registry), db, deps, api)
  registerFactsTools(ctx, registry, api)
  return api
}

/** 两条只读判断路由（不加写路由）：GET /facts/claims、GET /facts/claims/item。 */
export function mountFactClaims(ctx, registry, service = createFactsService(registry)) {
  const route = createFactsRoute(ctx, registry, { readOnly: true })
  route('/facts/claims', ['GET', 'HEAD'], async (input, { caseId }) => {
    if (input.id || input.claimId) {
      return { ok: true, caseId, revision: service.revision(caseId), claim: service.claim(caseId, input.id || input.claimId) }
    }
    return { ok: true, caseId, ...service.claimsFor(caseId) }
  })
  route('/facts/claims/item', ['GET', 'HEAD'], async (input, { caseId }) => {
    if (!input.id && !input.claimId) throw invalid('需要 id（如 claim:F001）')
    return { ok: true, caseId, revision: service.revision(caseId), claim: service.claim(caseId, input.id || input.claimId) }
  })
  return service
}
