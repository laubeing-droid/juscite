import { isRecord, nowIso } from '../../lib/shared.js'

export const DEFAULT_CONVENTIONS = () => ({
  documentId: null, revision: 0, updatedAt: null, updatedBy: null,
  annualReviewReminder: true, lastReviewedAt: null,
  sections: {}, history: [], deltas: [], connectors: {},
})

export const DEFAULT_ROLE_ROUTING = () => ({
  riskSummary: '', contacts: [], lawyerContactConfigured: false,
})

const MANDATORY_LAW_PATTERNS = [/排除强制性规定/, /排除强制法/, /免除法定责任/, /无限责任/, /unlimited\s+liability/i, /override\s+mandatory/i]
const PERSONAL_CLIENT_PATTERNS = [/客户名[：:]/, /委托人[：:]/, /在办案件/, /身份证号?[：:]/]
const PLACEHOLDER_RE = /\[PLACEHOLDER\]|\[Your Company Name\]/i

export function normalizeConventions(raw) {
  const c = isRecord(raw) ? raw : {}
  return {
    ...DEFAULT_CONVENTIONS(),
    ...c,
    sections: isRecord(c.sections) ? c.sections : {},
    history: Array.isArray(c.history) ? c.history : [],
    deltas: Array.isArray(c.deltas) ? c.deltas : [],
    connectors: isRecord(c.connectors) ? c.connectors : {},
  }
}

export function normalizeContacts(list) {
  return Array.isArray(list)
    ? list.filter((c) => isRecord(c) && (String(c.name || '').trim() || String(c.contact || '').trim()))
    : []
}

export function normalizeRoleRouting(raw) {
  const rr = isRecord(raw) ? raw : {}
  const contacts = normalizeContacts(rr.contacts)
  return {
    riskSummary: typeof rr.riskSummary === 'string' ? rr.riskSummary : '',
    contacts,
    lawyerContactConfigured: contacts.length > 0,
  }
}

function computeSectionDiff(prevSections = {}, nextSections = {}) {
  const keys = [...new Set([...Object.keys(prevSections || {}), ...Object.keys(nextSections || {})])]
  const diffs = []
  for (const key of keys) {
    const before = prevSections?.[key] ?? null
    const after = nextSections?.[key] ?? null
    if (JSON.stringify(before) !== JSON.stringify(after)) diffs.push({ section: key, before, after })
  }
  return diffs
}

function guardConventionContent(input, sections, warnings, ProfileError) {
  const serialized = JSON.stringify({ ...sections, note: input.note || '' })
  const containsClientData = Boolean(input.containsClientData) || Boolean(input.clientName)
    || PERSONAL_CLIENT_PATTERNS.some((re) => re.test(serialized))
  if (containsClientData && input.stripClientData !== true) {
    throw new ProfileError('convention_client_data_rejected', '检测到客户名、案件或个人数据：请移出通用惯例文档（原事项资料仍留在案件中）', 400, { actionRequired: 'remove_client_data' })
  }
  if (containsClientData && input.stripClientData === true) {
    warnings.push({ code: 'client_data_removed_hint', message: '已提示将客户/在办案情信息移出通用惯例；原事项资料保留在案件中' })
    for (const k of Object.keys(sections)) {
      if (PERSONAL_CLIENT_PATTERNS.some((re) => re.test(String(sections[k])))) delete sections[k]
    }
  }
  const mandatoryConflict = Boolean(input.mandatoryLawConflict) || MANDATORY_LAW_PATTERNS.some((re) => re.test(serialized))
  if (mandatoryConflict && input.acknowledgeMandatoryLawWarning !== true) {
    throw new ProfileError('convention_mandatory_law_warning', '检测到可能违反强制性规定或高风险（如无限责任/排除强制法）的条款，不可无提示直接作为默认策略', 409, { mandatoryLawWarning: true })
  }
  if (mandatoryConflict) {
    warnings.push({ code: 'mandatory_law_flagged', message: '已标记强制法/无限责任风险提示，仅作待复核说明，不覆盖强制法' })
  }
}

function mergeConnectors(prevConnectors, inputConnectors) {
  const next = { ...prevConnectors }
  if (!isRecord(inputConnectors)) return next
  for (const [name, info] of Object.entries(inputConnectors)) {
    const tested = info?.tested === true
    next[name] = {
      name, configured: Boolean(info?.configured), tested, checked: tested,
      status: tested ? 'connected' : (info?.configured ? 'untested' : 'not_configured'),
    }
  }
  return next
}

export function buildNextConventions(prev, input, ProfileError) {
  const warnings = []
  const sections = isRecord(input.sections)
    ? Object.fromEntries(Object.entries(input.sections).filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== ''))
    : prev.sections
  guardConventionContent(input, sections, warnings, ProfileError)
  const nextConnectors = mergeConnectors(prev.connectors, input.connectors)
  const diff = computeSectionDiff(prev.sections, sections)
  const nextRevision = Number.isInteger(input.revision) && input.revision > prev.revision ? input.revision : (prev.revision || 0) + 1
  const ts = nowIso()
  const updatedBy = typeof input.updatedBy === 'string' && input.updatedBy.trim() ? input.updatedBy.trim() : 'unknown'
  const history = prev.documentId || prev.revision > 0
    ? [...prev.history, { documentId: prev.documentId, revision: prev.revision, updatedAt: prev.updatedAt, updatedBy: prev.updatedBy, sections: prev.sections }]
    : [...prev.history]
  const deltas = [...prev.deltas]
  if (isRecord(input.seedDelta)) {
    deltas.push({ at: ts, stated: input.seedDelta.stated ?? null, actual: input.seedDelta.actual ?? null, note: String(input.seedDelta.note ?? '').trim(), source: 'seed_doc' })
  }
  const conventions = {
    documentId: input.documentId !== undefined ? (input.documentId ? String(input.documentId).trim() : null) : prev.documentId,
    revision: nextRevision, updatedAt: ts, updatedBy,
    annualReviewReminder: input.annualReviewReminder !== undefined ? Boolean(input.annualReviewReminder) : prev.annualReviewReminder,
    lastReviewedAt: input.lastReviewedAt !== undefined ? input.lastReviewedAt : prev.lastReviewedAt,
    sections, history, deltas, connectors: nextConnectors,
  }
  return { conventions, diff, warnings }
}

export function hasPlaceholderMarkers(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? '')
  return PLACEHOLDER_RE.test(text)
}

export function evaluateRoleRouting(role, routing = DEFAULT_ROLE_ROUTING(), { actionKind = 'legal_decision', authorizedTechnicalInstall = false } = {}) {
  const isLawyer = role === '执业律师'
  const contactsConfigured = Array.isArray(routing?.contacts) && routing.contacts.length > 0
  return {
    role: role || '其他', isLawyer, canViewRisk: true,
    riskSummary: String(routing?.riskSummary ?? ''),
    skipLegalApproval: false,
    needsLawyerReview: !isLawyer && actionKind !== 'technical_install',
    contactStatus: contactsConfigured ? 'configured' : 'unconfigured',
    contactsMissing: !contactsConfigured,
    contactsLabel: contactsConfigured ? routing.contacts.map((c) => c.name || c.contact).join('、') : '未配置律师联系人',
    decisionGateShown: isLawyer || contactsConfigured,
    preserveTechnicalInstallAuth: actionKind === 'technical_install' && Boolean(authorizedTechnicalInstall),
  }
}
