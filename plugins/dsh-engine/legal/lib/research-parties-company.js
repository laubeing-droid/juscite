/** Opposing company identity resolution and public-record research. */
import { normalizeCaseNumber } from '../case-source-guard.js'
import { OpposingCompanyResearchNoSourceError, OpposingCompanyIdentityMismatchError, isUnauthorizedError, assertNotAborted } from './research-parties-parsers.js'

const COMPANY_TOOLS = {
  search: 'yuandian_search_companies', profile: 'yuandian_get_company_basic_profile',
  stats: 'yuandian_get_company_litigation_statistics', documents: 'yuandian_list_company_litigation_document_summaries',
  enforcement: 'yuandian_list_company_judicial_enforcement_records', defaulters: 'yuandian_list_company_judgment_defaulter_records',
  caseDetail: 'yuandian_get_case_detail',
}
const DOCUMENT_PAGES = 2, DETAIL_LIMIT = 12, TEXT_LIMIT = 900

const normalizeIdentityText = (v) => v.replace(/[\s　]/g, '').toUpperCase()
const asRecord = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null)
const dataOf = (v) => { const root = asRecord(v); return root && Object.prototype.hasOwnProperty.call(root, 'data') ? root.data : v }
const asRecordArray = (v) => (Array.isArray(v) ? v.filter((i) => Boolean(i) && typeof i === 'object' && !Array.isArray(i)) : [])
const stringValue = (v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const numberValue = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const stringArray = (v) => (Array.isArray(v) ? v.filter((i) => typeof i === 'string' && Boolean(i.trim())).map((i) => i.trim()) : [])
const clipText = (v, max = TEXT_LIMIT) => { const t = stringValue(v)?.replace(/\s+/g, ' '); return !t ? undefined : t.length <= max ? t : `${t.slice(0, max)}…` }
const distribution = (v, limit = 20) => asRecordArray(v).flatMap((i) => { const key = stringValue(i.key), count = numberValue(i.count); return key && count !== undefined ? [{ key, count }] : [] }).slice(0, limit)
const state = (status, source, message) => ({ status, source, ...(message ? { message } : {}) })
const failureState = (source, err) => isUnauthorizedError(err) ? state('unauthorized', source, '授权已失效，需要重新授权') : /VIP|entitlement|权限|无权/i.test(String(err?.message ?? err).slice(0, 160)) ? state('entitlement-blocked', source, String(err?.message ?? err).slice(0, 160)) : state('error', source, String(err?.message ?? err).slice(0, 160))

function roleFor(row, companyName) {
  const exact = (v) => stringArray(v).some((n) => normalizeIdentityText(n) === normalizeIdentityText(companyName))
  if (exact(row['起诉方'])) return { role: 'claimant', evidence: `起诉方：${companyName}` }
  if (exact(row['应诉方'])) return { role: 'respondent', evidence: `应诉方：${companyName}` }
  if (exact(row['第三方'])) return { role: 'thirdParty', evidence: `第三方：${companyName}` }
  return { role: 'unknown' }
}

function parseDocumentSummary(row, companyName, source) {
  const raw = stringValue(row['案号']), caseNumber = raw ? normalizeCaseNumber(raw) : ''
  if (!caseNumber) return null
  const role = roleFor(row, companyName)
  return { caseId: stringValue(row['文书id']), caseNumber, caseNumberRaw: raw, title: stringValue(row['标题']), decisionDate: stringValue(row['时间']), causes: stringArray(row['案由']), documentType: stringValue(row['文书种类']), procedure: stringValue(row['审判程序']), result: stringValue(row['裁判结果']), role: role.role, roleEvidence: role.evidence, source }
}

function chooseDetailTargets(cases) {
  const score = (i) => (i.documentType?.includes('判决') ? 50 : 0) + (i.role === 'unknown' ? 0 : 10) + (i.role === 'respondent' ? 3 : i.role === 'claimant' ? 2 : 1)
  return [...cases].sort((a, b) => score(b) - score(a) || (b.decisionDate ?? '').localeCompare(a.decisionDate ?? '')).slice(0, DETAIL_LIMIT)
}

function extractCompanyAttributedText(value, companyName, content) {
  const aliases = new Set([companyName]), escaped = companyName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const alias = (stringValue(content) ?? '').match(new RegExp(`${escaped}[（(](?:以下简称|简称)[“"]?([^”"）)；;，,]{2,30})[”"]?[）)]`))?.[1]?.trim()
  if (alias) aliases.add(alias)
  const paragraphs = stringValue(value)?.split(/\n+/).map((i) => i.trim()).filter(Boolean) ?? []
  return clipText(paragraphs.filter((p) => [...aliases].some((n) => p.includes(n))).join('\n'))
}

function mergeDetail(target, value, companyName) {
  const row = asRecordArray(dataOf(value))[0]
  if (!row) return target
  return {
    ...target, caseId: stringValue(row.case_id) ?? target.caseId, caseNumberRaw: stringValue(row.case_number) ?? target.caseNumberRaw,
    title: stringValue(row.title) ?? target.title, decisionDate: stringValue(row.decision_date) ?? target.decisionDate,
    court: stringValue(row.court_name) ?? target.court, causes: stringArray(row.cause_of_action).length ? stringArray(row.cause_of_action) : target.causes,
    documentType: stringValue(row.document_type) ?? target.documentType, procedure: stringValue(row.trial_procedure) ?? target.procedure,
    claimText: target.role === 'claimant' ? extractCompanyAttributedText(row.accusation_summary, companyName, row.content) : undefined,
    defenseText: target.role === 'respondent' ? extractCompanyAttributedText(row.defense_summary, companyName, row.content) : undefined,
    reasoningText: clipText(row.court_reasoning), outcomeText: clipText(row.judgment_result), url: stringValue(row.url),
  }
}

const parseCompanyProfile = (row) => ({
  legalRepresentative: stringValue(row['法定代表人']), status: stringValue(row['经营状态']), companyType: stringValue(row['企业类型']),
  industry: stringValue(row['行业']), registeredCapital: stringValue(row['注册资本']), establishedAt: stringValue(row['成立日期']),
  approvedAt: stringValue(row['核准日期']), registeredAddress: stringValue(row['注册地址']), registrationAuthority: stringValue(row['登记机关']),
  businessScope: clipText(row['经营范围'], 1200), shareholderCount: asRecordArray(row['股东信息']).length, branchCount: asRecordArray(row['分支机构']).length, sourceUrl: stringValue(row.url),
})

export function resolveOpposingCompanyIdentity(rows, companyName, knownUscc) {
  const exactRows = rows.filter((r) => normalizeIdentityText(stringValue(r['企业名称']) ?? '') === normalizeIdentityText(companyName))
  const candidateRows = exactRows.flatMap((row) => { const uscc = normalizeIdentityText(stringValue(row['统一社会信用代码']) ?? ''); return /^[0-9A-Z]{18}$/.test(uscc) ? [{ row, uscc }] : [] })
  const candidates = [...new Map(candidateRows.map((i) => [i.uscc, i])).values()], normUscc = normalizeIdentityText(knownUscc ?? '')
  const selected = candidates.find((i) => normUscc && i.uscc === normUscc) ?? (candidates.length === 1 ? candidates[0] : undefined)
  if (!selected) {
    if (exactRows.length > 0 && !candidates.length) throw new OpposingCompanyIdentityMismatchError('已找到同名企业，但数据源未返回有效的统一社会信用代码，无法确认唯一主体')
    if (candidates.length > 1) throw new OpposingCompanyIdentityMismatchError('数据源返回多个同名企业，无法自动确认唯一主体，请补充更准确的企业法定全称')
    throw new OpposingCompanyIdentityMismatchError('数据源未找到法定全称完全匹配的企业，请核对企业名称')
  }
  return { companyName: stringValue(selected.row['企业名称']) ?? companyName, uscc: selected.uscc, providerCompanyId: stringValue(selected.row.company_id), url: stringValue(selected.row.url), exactNameMatched: true, usccMatched: true }
}

async function fetchCompanySections({ call, companyBinding, source, identity, uscc }) {
  const result = { profile: {}, statsRow: {}, providerDocumentTotal: undefined, fetchedDocumentCount: 0, caseMap: new Map(), truncated: false, enforcementRecords: [], defaulterRecords: [], states: {} }
  try { const row = asRecord(dataOf(await call(companyBinding, COMPANY_TOOLS.profile, { uscc }))); if (row) { result.profile = parseCompanyProfile(row); result.states.profile = state('available', source) } else result.states.profile = state('empty', source) } catch (err) { result.states.profile = failureState(source, err) }
  try { result.statsRow = asRecord(dataOf(await call(companyBinding, COMPANY_TOOLS.stats, { uscc }))) ?? {}; result.states.stats = Object.keys(result.statsRow).length ? state('available', source) : state('empty', source) } catch (err) { result.states.stats = failureState(source, err) }
  try {
    for (let page = 1; page <= DOCUMENT_PAGES; page++) {
      const payload = asRecord(dataOf(await call(companyBinding, COMPANY_TOOLS.documents, { uscc, page_number: page })))
      if (!payload) continue
      result.providerDocumentTotal ??= numberValue(payload.total); result.truncated ||= Boolean(payload.has_more)
      const docRows = asRecordArray(payload.list); result.fetchedDocumentCount += docRows.length
      for (const row of docRows) { const item = parseDocumentSummary(row, identity.companyName, source); if (item && !result.caseMap.has(item.caseNumber)) result.caseMap.set(item.caseNumber, item) }
      if (!payload.has_more) break
    }
    result.states.documents = result.caseMap.size ? state('available', source) : state('empty', source)
  } catch (err) { result.states.documents = failureState(source, err) }
  try {
    const payload = asRecord(dataOf(await call(companyBinding, COMPANY_TOOLS.enforcement, { uscc, page_number: 1 })))
    result.enforcementRecords = asRecordArray(payload?.list).map((row) => { const d = stringValue(row['被执行人']); return { caseNumber: stringValue(row['案号']), court: stringValue(row['执行法院']), filingDate: stringValue(row['立案日期']), status: stringValue(row['执行状态']), amount: stringValue(row['执行标的（元）']), targetRole: d && normalizeIdentityText(d) === normalizeIdentityText(identity.companyName) ? 'debtor' : 'unknown', source } })
    result.states.enforcement = result.enforcementRecords.length ? state('available', source) : state('empty', source)
  } catch (err) { result.states.enforcement = failureState(source, err) }
  try {
    const payload = asRecord(dataOf(await call(companyBinding, COMPANY_TOOLS.defaulters, { uscc, page_number: 1 })))
    result.defaulterRecords = asRecordArray(payload?.list).map((row) => ({ caseNumber: stringValue(row['案号']), court: stringValue(row['执行法院'] ?? row['法院']), publishDate: stringValue(row['发布日期'] ?? row['立案日期']), performance: stringValue(row['履行情况']), source }))
    result.states.defaulters = result.defaulterRecords.length ? state('available', source) : state('empty', source)
  } catch (err) { result.states.defaulters = failureState(source, err) }
  return result
}

export async function runOpposingCompanyResearch(params) {
  const companyName = params.companyName.trim()
  if (!companyName) throw new OpposingCompanyIdentityMismatchError('对方企业分析需要先填写企业法定全称')
  const { bindings } = params
  if (!bindings.company) throw new OpposingCompanyResearchNoSourceError()
  const companyBinding = bindings.company, source = companyBinding.displayName
  const call = async (binding, tool, args) => {
    assertNotAborted(params.signal)
    const result = await params.callTool(binding, tool, args, params.signal), root = asRecord(result.data)
    if (result.isError || root?.success === false) throw new Error(stringValue(root?.message) ?? result.rawText ?? '数据源返回错误')
    return result.data
  }
  params.onProgress?.({ source, summary: `核验企业主体：${companyName}`, status: 'running' })
  const identity = resolveOpposingCompanyIdentity(asRecordArray(dataOf(await call(companyBinding, COMPANY_TOOLS.search, { company_name: companyName, top_k: 10 }))), companyName, params.uscc)
  params.onIdentityResolved?.({ companyName: identity.companyName, uscc: identity.uscc })
  params.onProgress?.({ source, summary: '企业主体已确认，读取工商与诉讼数据', status: 'done' })
  const s = await fetchCompanySections({ call, companyBinding, source, identity, uscc: identity.uscc })
  const detailState = bindings.caseDetail ? state('not-queried', bindings.caseDetail.displayName) : state('unavailable', '元典·案例文书', '未选择可读取文书详情的数据源')
  if (bindings.caseDetail && s.caseMap.size > 0) {
    params.onProgress?.({ source: bindings.caseDetail.displayName, summary: '核验代表性裁判文书详情', status: 'running' })
    let success = 0, lastError
    for (const target of chooseDetailTargets([...s.caseMap.values()])) {
      if (!target.caseId) continue
      try {
        const merged = mergeDetail(target, await call(bindings.caseDetail, COMPANY_TOOLS.caseDetail, { case_id: target.caseId }), identity.companyName)
        if (merged.claimText || merged.defenseText || merged.reasoningText || merged.outcomeText) success += 1
        s.caseMap.set(target.caseNumber, merged)
      } catch (err) { lastError = err }
    }
    Object.assign(detailState, success > 0 ? state('available', bindings.caseDetail.displayName) : lastError ? failureState(bindings.caseDetail.displayName, lastError) : state('empty', bindings.caseDetail.displayName))
    params.onProgress?.({ source: bindings.caseDetail.displayName, summary: `已核验 ${success} 份代表性文书`, status: 'done' })
  }
  const cases = [...s.caseMap.values()], detailedCaseCount = cases.filter((i) => i.claimText || i.defenseText || i.reasoningText || i.outcomeText).length
  const isTrunc = s.truncated || (s.providerDocumentTotal !== undefined && s.providerDocumentTotal > cases.length)
  return {
    version: 1,
    coverage: { companyName: identity.companyName, uscc: identity.uscc, sources: [...new Set([source, ...(bindings.caseDetail ? [bindings.caseDetail.displayName] : [])])], queriedAt: new Date().toISOString(), identity: state('available', source), profile: s.states.profile, litigationStats: s.states.stats, litigationDocuments: s.states.documents, caseDetails: detailState, enforcement: s.states.enforcement, defaulters: s.states.defaulters, fetchedDocumentCount: s.fetchedDocumentCount, fetched: s.fetchedDocumentCount, uniqueDocumentCount: cases.length, detailedCaseCount, verified: detailedCaseCount, omitted: Math.max(0, s.fetchedDocumentCount - cases.length) + (isTrunc ? 1 : 0), truncated: isTrunc },
    identity, profile: s.profile,
    litigation: { providerAggregateTotal: numberValue(s.statsRow.total), providerDocumentTotal: s.providerDocumentTotal, roleDistribution: distribution(s.statsRow['诉讼身份']), causeDistribution: distribution(s.statsRow['案由']), documentTypeDistribution: distribution(s.statsRow['文书种类']), yearDistribution: distribution(s.statsRow['结案年份']), regionDistribution: distribution(s.statsRow['地域']) },
    cases, enforcementRecords: s.enforcementRecords, defaulterRecords: s.defaulterRecords,
  }
}
