import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, 'upstream/legal-citation-engine/jurisdiction')
const version = '23b848b43c15'
const error = (code, id) => Object.assign(new Error(code + ': ' + id), { code, status: 400 })

export function getJurisdictionProfile(code, directory = root) {
  if (typeof code !== 'string' || !/^[A-Z][A-Z0-9_-]*$/.test(code)) throw error('invalid_jurisdiction_code', code)
  const file = join(directory, code, 'profile.json')
  if (!existsSync(file)) throw error('jurisdiction_profile_missing', code)
  let profile
  try { profile = JSON.parse(readFileSync(file, 'utf8')) }
  catch (cause) { throw Object.assign(error('invalid_jurisdiction_profile', code), { cause }) }
  if (profile?.code !== code || ![profile.name, profile.citationStyle].every(v => typeof v === 'string' && v.trim()))
    throw error('invalid_jurisdiction_profile', code)
  const path = join(directory, code, 'prompt.md')
  if (!existsSync(path)) throw error('jurisdiction_prompt_missing', code)
  const prompt = readFileSync(path, 'utf8')
  if (!prompt.trim()) throw error('jurisdiction_prompt_empty', code)
  return { code, name: profile.name, citationStyle: profile.citationStyle, prompt, version, status: 'assumed' }
}

export function listJurisdictions() {
  return readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => {
    const { code, name, citationStyle } = getJurisdictionProfile(entry.name)
    return { code, name, citationStyle, version }
  })
}

export async function assembleJurisdictionContext({ caseId, codes, assumptions = [], summary = '' }, readBindings) {
  if (codes === undefined && caseId) codes = (await readBindings(caseId)).bindings
    .filter(row => row.assetType === 'jurisdiction').map(row => row.assetId)
  if (!Array.isArray(codes ?? []) || !Array.isArray(assumptions)) throw error('invalid_jurisdiction_scope', caseId)
  const packs = [...new Set(codes)].map(code => getJurisdictionProfile(code))
  return { caseId, packs, assumptions: [...new Set([...packs.map(p => p.name), ...assumptions])]
    .map(jurisdiction => ({ jurisdiction, status: 'assumed', timeEffectiveness: 'UNKNOWN' })),
    governingLaw: 'UNKNOWN', legalConclusion: 'UNKNOWN', summary }
}

const layers = ['national', 'court', 'judge', 'clerk_bar']
const priorStatuses = ['withdrawn', 'amended', 'superseded', 'proposal', 'retired']
const deadlineFields = ['triggerDocument', 'period', 'computationRule', 'serviceRule', 'localVariation', 'dateBasis']
const supplied = value => typeof value === 'string' && value.trim() && !/^(unknown|gap|待核|不明)$/i.test(value.trim())

function formatRuleRow(r, { topic, deadline, find, gaps, seen }) {
  if (!layers.includes(r.layer) || !supplied(r.key) || (r.topic && r.topic !== topic)) throw error('invalid_rule_row', r.key)
  const key = r.layer + ':' + r.key.trim()
  if (seen.has(key)) throw error('duplicate_rule_row', key)
  seen.add(key)
  const page = find(r.url, r.operativeQuote), current = r.layer !== 'judge' || find(r.currentPageUrl, r.currentPageQuote)
  const supported = page && (current || priorStatuses.includes(r.status))
  if (!supported) gaps.push(key + ':' + (!current ? 'judge_current_page' : 'official_text'))
  const row = {
    key, layer: r.layer, authorityType: r.authorityType || 'UNKNOWN', summary: r.summary || '',
    status: supported && [...priorStatuses, 'current'].includes(r.status) ? r.status : 'UNKNOWN',
    url: supported ? r.url : null, callId: supported ? page.callId : null, operativeQuote: supported ? r.operativeQuote : null,
    effectiveDate: supported && supplied(r.effectiveDate) && page.value.content.includes(r.effectiveDate) ? r.effectiveDate : 'UNKNOWN',
    verifiedDate: supported ? new Date().toISOString().slice(0, 10) : 'UNKNOWN',
    silenceMeaning: supported && ['no_rule', 'denial', 'violation'].includes(r.silenceMeaning) ? r.silenceMeaning : 'UNKNOWN',
    legalConclusion: 'UNKNOWN',
  }
  if (r.layer === 'judge' && current) row.currentPage = { url: r.currentPageUrl, quote: r.currentPageQuote, callId: current.callId }
  if (deadline) {
    const d = r.deadline ?? {}, missing = deadlineFields.filter(f => !supplied(d[f]))
    const classification = row.status === 'current' && find(r.url, d.classificationQuote) && ['jurisdictional', 'procedural'].includes(d.classification) ? d.classification : 'UNKNOWN'
    row.deadline = { ...Object.fromEntries(deadlineFields.map(f => [f, missing.includes(f) ? 'UNKNOWN' : d[f]])), missing, classification, classificationQuote: classification === 'UNKNOWN' ? null : d.classificationQuote, partyAgreement: d.partyAgreement === true, extension: 'UNKNOWN', status: missing.length ? 'gap' : 'review_required' }
    if (d.partyAgreement === true && classification === 'procedural' && find(r.url, d.extensionQuote)) { row.deadline.extension = 'basis_for_review'; row.deadline.extensionQuote = d.extensionQuote }
    gaps.push(...missing.map(f => key + ':' + f))
  }
  return row
}

export async function buildRuleTable(args, scope, readTurn) {
  const { caseId, rows } = args, court = args.court?.trim(), topic = /^ai$/i.test(args.topic?.trim()) ? 'AI' : args.topic?.trim()
  if (!caseId || !court || !topic || /[,，;；、\n]/.test(topic)) throw error('single_rule_topic_required', topic)
  const skill = topic === 'AI' ? 'ai-rule-catcher' : 'any-rule-catcher', deadline = /期限|时限|截止|deadline|computation of time/i.test(topic)
  if (!rows) return { skill, caseId, court, topic, layers, scope, instructions: '在本回合 search_skills、load_skill 加载 ' + skill + '；仅查所选主题，逐层 web_research 定位、read_webpage 取官方正文。每行 key 为稳定条文标识，layer 按 layers，authorityType、status (current/' + priorStatuses.join('/') + ')、url、operativeQuote、effectiveDate、silenceMeaning (no_rule/denial/violation)、summary。法官层须 currentPageUrl 及 currentPageQuote 证明现任。未取得保留缺口。' + (deadline ? '每行 deadline 填 ' + deadlineFields.join('/') + '、classification (jurisdictional/procedural)、classificationQuote、partyAgreement、extensionQuote。' : '') }
  const calls = (await readTurn()).filter(item => item.kind === 'tool_result' && !item.isError && (!item.status || item.status === 'completed')).map(item => {
    let value = item.output
    if (typeof value === 'string' && value.trimStart().startsWith('{')) { try { value = JSON.parse(value) } catch { return null } }
    return { name: item.toolName, callId: item.callId, value }
  }).filter(Boolean)
  const loaded = calls.find(c => c.name === 'load_skill' && c.value?.name === skill && c.value.instructions)
  if (!loaded) throw error('rule_skill_not_loaded', skill)
  const pages = calls.filter(c => c.name === 'read_webpage' && c.value?.event?.type === 'web_read')
  const find = (url, quote) => pages.find(c => {
    if (c.value.event.url !== url || !supplied(quote) || !URL.canParse(url)) return false
    const src = new URL(url)
    return src.protocol === 'https:' && /(^|\.)(gov|gov\.hk|gov\.uk|judiciary\.hk|judiciary\.uk|gov\.au|gc\.ca|europa\.eu|courts\.ca\.gov)$/i.test(src.hostname) && c.value.content?.split('\n').slice(1).join('\n').includes(quote)
  })
  const gaps = [], seen = new Set()
  const result = rows.map(r => formatRuleRow(r, { topic, deadline, find, gaps, seen })).sort((a, b) => Number(priorStatuses.includes(b.status)) - Number(priorStatuses.includes(a.status)))
  for (const layer of layers) if (!result.some(row => row.layer === layer && row.status === 'current')) gaps.push(layer + ':current')
  return { caseId, court, topic, scope, method: { skill, callId: loaded.callId }, gaps, rows: result }
}
