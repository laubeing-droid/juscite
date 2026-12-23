/**
 * #138 + P12-W18 (A0440/A0427/A1084/A1087): workspace-owned professional profile collection.
 * No credential fields. Single-profile JSON migrates in place to multi-profile schema
 * while preserving top-level legacy fields for backward compatibility.
 *
 * Source adaptation:
 *   TabularRef src/components/LawyerProfilesCard.tsx & migrations/0030_lawyer_profiles.sql
 *   (PolyForm-Noncommercial-1.0.0 — license recorded verbatim in PROVENANCE.md; NOT relabeled MIT).
 *   Practice conventions & cold-start interview references: mike-workflows (MIT) & legal-workflows (Apache-2.0).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, dirname } from 'node:path'
import { randomUUID } from 'node:crypto'

export const PROFILE_ROLES = ['执业律师', '实习律师', '法律工作者', '法务', '其他']
export const PROFILE_FIELDS = ['name', 'role', 'firm', 'license', 'phone', 'city', 'jurisdiction', 'timeEffectiveness', 'email', 'wechat']
export const BRAND_FIELDS = ['letterhead', 'logoAssetId', 'accentColor', 'emailSignature']

export class ProfileError extends Error {
  constructor(code, message = code, status = 400, extra = {}) {
    super(message)
    this.code = code
    this.status = status
    this.extra = extra
  }
}

export function profilePath(dataDir = process.env.JUSCITE_DATA_DIR) {
  if (!dataDir || !isAbsolute(dataDir)) throw new Error('profile_data_root_missing: 未取得工作台数据根')
  return join(dataDir, 'modules', 'juscite.profile.json')
}

const DEFAULT_CONVENTIONS = () => ({
  documentId: null,
  revision: 0,
  updatedAt: null,
  updatedBy: null,
  annualReviewReminder: true,
  lastReviewedAt: null,
  sections: {},
  history: [],
  deltas: [],
  connectors: {},
})

const DEFAULT_ROLE_ROUTING = () => ({
  riskSummary: '',
  contacts: [],
  lawyerContactConfigured: false,
})

function emptyProfileFields() {
  return {
    ...Object.fromEntries(PROFILE_FIELDS.map(key => [key, ''])),
    role: PROFILE_ROLES[0],
  }
}

function normalizeStore(raw) {
  const saved = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  let profiles = Array.isArray(saved.profiles)
    ? saved.profiles.map(p => ({
        ...emptyProfileFields(),
        ...Object.fromEntries(PROFILE_FIELDS.map(k => [k, typeof p?.[k] === 'string' ? p[k] : ''])),
        role: PROFILE_ROLES.includes(p?.role) ? p.role : PROFILE_ROLES[0],
        id: typeof p?.id === 'string' && p.id.trim() ? p.id.trim() : 'prof_' + randomUUID().slice(0, 8),
        revision: Number.isInteger(p?.revision) && p.revision >= 1 ? p.revision : 1,
        active: p?.active !== false,
        ...(p?.disabledAt ? { disabledAt: p.disabledAt } : {}),
        updatedAt: typeof p?.updatedAt === 'string' ? p.updatedAt : (saved.updatedAt || null),
      }))
    : []

  // Legacy in-place migration: preserve existing single-profile JSON fields verbatim.
  if (profiles.length === 0) {
    const legacy = Object.fromEntries(PROFILE_FIELDS.map(key => [key, typeof saved[key] === 'string' ? saved[key] : '']))
    const hasLegacyContent = Object.values(legacy).some(v => v.trim() !== '')
    if (hasLegacyContent) {
      if (!legacy.role) legacy.role = PROFILE_ROLES[0]
      profiles = [{
        id: 'profile-legacy',
        revision: 1,
        active: true,
        ...legacy,
        updatedAt: typeof saved.updatedAt === 'string' ? saved.updatedAt : null,
      }]
    }
  }

  let defaultProfileId = typeof saved.defaultProfileId === 'string' && saved.defaultProfileId.trim()
    ? saved.defaultProfileId.trim()
    : null
  if (defaultProfileId && !profiles.some(p => p.id === defaultProfileId && p.active !== false)) {
    defaultProfileId = profiles.find(p => p.active !== false)?.id ?? null
  } else if (!defaultProfileId && profiles.length > 0) {
    defaultProfileId = profiles.find(p => p.active !== false)?.id ?? null
  }

  const convIn = saved.conventions && typeof saved.conventions === 'object' ? saved.conventions : {}
  const conventions = {
    ...DEFAULT_CONVENTIONS(),
    ...convIn,
    sections: convIn.sections && typeof convIn.sections === 'object' ? convIn.sections : {},
    history: Array.isArray(convIn.history) ? convIn.history : [],
    deltas: Array.isArray(convIn.deltas) ? convIn.deltas : [],
    connectors: convIn.connectors && typeof convIn.connectors === 'object' ? convIn.connectors : {},
  }

  const rrIn = saved.roleRouting && typeof saved.roleRouting === 'object' ? saved.roleRouting : {}
  const contacts = Array.isArray(rrIn.contacts)
    ? rrIn.contacts.filter(c => c && typeof c === 'object' && (String(c.name || '').trim() || String(c.contact || '').trim()))
    : []
  const roleRouting = {
    riskSummary: typeof rrIn.riskSummary === 'string' ? rrIn.riskSummary : '',
    contacts,
    lawyerContactConfigured: contacts.length > 0,
  }

  const interviewDraft = saved.interviewDraft && typeof saved.interviewDraft === 'object' ? saved.interviewDraft : null

  return {
    ...saved,
    profiles,
    defaultProfileId,
    conventions,
    roleRouting,
    interviewDraft,
    customize: saved.customize || {},
    review: saved.review || {},
    ...(typeof saved.avatar === 'string' ? { avatar: saved.avatar } : {}),
  }
}

function readRawStore(dataDir) {
  const path = profilePath(dataDir)
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
}

function writeStoreAtomic(store, dataDir) {
  const path = profilePath(dataDir)
  const activeDefault = store.profiles.find(p => p.id === store.defaultProfileId && p.active !== false)
    || store.profiles.find(p => p.active !== false)
  const legacySync = activeDefault
    ? Object.fromEntries(PROFILE_FIELDS.map(key => [key, activeDefault[key] ?? '']))
    : Object.fromEntries(PROFILE_FIELDS.map(key => [key, typeof store[key] === 'string' ? store[key] : '']))
  const payload = {
    ...store,
    ...legacySync,
    updatedAt: new Date().toISOString(),
  }
  mkdirSync(dirname(path), { recursive: true })
  const temp = path + '.' + randomUUID() + '.tmp'
  writeFileSync(temp, JSON.stringify(payload, null, 2), { mode: 0o600 })
  renameSync(temp, path)
  return payload
}

export function readProfessionalProfile(dataDir) {
  const store = normalizeStore(readRawStore(dataDir))
  const defaultEntry = store.profiles.find(p => p.id === store.defaultProfileId && p.active !== false)
    || store.profiles.find(p => p.active !== false)
  const profile = defaultEntry
    ? Object.fromEntries(PROFILE_FIELDS.map(key => [key, typeof defaultEntry[key] === 'string' ? defaultEntry[key] : '']))
    : Object.fromEntries(PROFILE_FIELDS.map(key => [key, typeof store[key] === 'string' ? store[key] : '']))
  if (!profile.role) profile.role = PROFILE_ROLES[0]
  return {
    profile,
    customize: store.customize || {},
    review: store.review || {},
    avatar: typeof store.avatar === 'string' ? store.avatar : null,
    complete: ['name', 'role', 'firm', 'license'].every(key => profile[key].trim()),
    contexts: { sidebar: 'primary', documentSignature: 'primary', template: 'primary' },
    profiles: store.profiles,
    defaultProfileId: store.defaultProfileId,
    conventions: store.conventions,
    roleRouting: store.roleRouting,
    interviewDraft: store.interviewDraft,
  }
}

/* P13-W16 头像（K0139）：取竞品原 parseProfileImageDataUrl 同约束（PNG/JPEG/WebP、
   ≤512KiB）本地重写；伪 MIME/超限具名拒，不落盘（原子写在前置校验后）。 */
const PROFILE_AVATAR_PATTERN = /^data:image\/(png|jpeg|webp);base64,/
function parseProfileImageDataUrl(value) {
  if (typeof value !== 'string' || !PROFILE_AVATAR_PATTERN.test(value)) throw new Error('头像须为 512KiB 内的 PNG/JPEG/WebP')
  const bytes = Buffer.from(value.slice(value.indexOf(',') + 1), 'base64')
  if (bytes.length === 0 || bytes.length > 524288) throw new Error('头像须为 512KiB 内的 PNG/JPEG/WebP')
  return value
}

function validateProfileFields(input, existing = {}) {
  const out = {}
  for (const key of PROFILE_FIELDS) {
    if (['jurisdiction', 'timeEffectiveness'].includes(key) && input[key] === undefined) {
      out[key] = typeof existing[key] === 'string' && existing[key] ? existing[key] : 'unknown'
      continue
    }
    const raw = input[key] === undefined ? (existing[key] ?? '') : input[key]
    if (typeof raw !== 'string') throw new ProfileError('profile_field_invalid', `资料字段 ${key} 须为文本`, 400)
    out[key] = raw.trim()
  }
  if (!out.role) out.role = PROFILE_ROLES[0]
  if (!PROFILE_ROLES.includes(out.role)) throw new ProfileError('profile_role_invalid', '身份不在可选清单内', 400)
  return out
}

export function saveProfessionalProfile(input, dataDir) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('资料须为对象')
  const store = normalizeStore(readRawStore(dataDir))
  const changes = [], customize = store.customize || {}, review = store.review || {}
  if (input.customize) {
    for (const field of ['preferences', 'playbook']) {
      if (!Object.hasOwn(input.customize, field)) continue
      const from = customize[field] ?? '', to = input.customize[field]
      if (typeof to !== 'string') throw new Error(field + ' 须为文本')
      if (from === to) continue
      customize[field] = to
      review[field] = { source: 'customize', reviewed: false }
      changes.push({ field, from, to, ...review[field] })
    }
    input = { ...readProfessionalProfile(dataDir).profile, ...input }
  }
  const profile = validateProfileFields(input, {})
  const { avatar: _prevAvatar, ...storeNoAvatar } = store
  let avatar = typeof _prevAvatar === 'string' ? _prevAvatar : undefined
  if (input.avatar !== undefined && input.avatar !== null) avatar = parseProfileImageDataUrl(input.avatar)
  else if (input.avatar === null) avatar = undefined

  const defaultIdx = storeNoAvatar.profiles.findIndex(p => p.id === storeNoAvatar.defaultProfileId && p.active !== false)
  const nowIso = new Date().toISOString()
  if (defaultIdx >= 0) {
    const prev = storeNoAvatar.profiles[defaultIdx]
    storeNoAvatar.profiles[defaultIdx] = { ...prev, ...profile, revision: prev.revision + 1, updatedAt: nowIso }
  } else {
    const created = { id: 'profile-legacy', revision: 1, active: true, ...profile, updatedAt: nowIso }
    storeNoAvatar.profiles.push(created)
    storeNoAvatar.defaultProfileId = created.id
  }
  writeStoreAtomic({ ...storeNoAvatar, ...profile, ...(avatar !== undefined ? { avatar } : {}), customize, review }, dataDir)
  return { ...readProfessionalProfile(dataDir), changes }
}

/* ── P12-W18 (A0440): Multi-profile CRUD, CAS revision conflict & atomic default switch ── */

export function listProfiles(dataDir) {
  const store = normalizeStore(readRawStore(dataDir))
  return {
    profiles: store.profiles,
    defaultProfileId: store.defaultProfileId,
    conventions: store.conventions,
    roleRouting: store.roleRouting,
    interviewDraft: store.interviewDraft,
  }
}

export function getProfileById(id, dataDir) {
  const target = String(id ?? '').trim()
  if (!target) return null
  const store = normalizeStore(readRawStore(dataDir))
  return store.profiles.find(p => p.id === target) ?? null
}

export function snapshotProfile(profile) {
  if (!profile) return null
  return {
    profileId: profile.id,
    revision: profile.revision,
    name: profile.name || '',
    role: profile.role || '',
    firm: profile.firm || '',
    license: profile.license || '',
  }
}

export function createProfile(input, dataDir) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ProfileError('profile_input_invalid', '档案资料须为对象', 400)
  }
  const store = normalizeStore(readRawStore(dataDir))
  const fields = validateProfileFields(input, {})
  if (!fields.name) throw new ProfileError('profile_name_required', '请填写署名姓名', 400)
  const created = {
    id: typeof input.id === 'string' && /^[A-Za-z0-9._-]{2,64}$/.test(input.id.trim())
      ? input.id.trim()
      : 'prof_' + randomUUID().slice(0, 8),
    revision: 1,
    active: true,
    ...fields,
    updatedAt: new Date().toISOString(),
  }
  if (store.profiles.some(p => p.id === created.id)) {
    throw new ProfileError('profile_id_conflict', '档案 ID 已存在', 409)
  }
  store.profiles.push(created)
  if (input.setDefault === true || !store.defaultProfileId) {
    store.defaultProfileId = created.id
  }
  writeStoreAtomic(store, dataDir)
  return { profile: created, defaultProfileId: store.defaultProfileId, profiles: store.profiles }
}

export function updateProfile(id, input, dataDir) {
  const targetId = String(id ?? '').trim()
  if (!targetId) throw new ProfileError('profile_id_required', '缺少档案 ID', 400)
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ProfileError('profile_input_invalid', '档案资料须为对象', 400)
  }
  const store = normalizeStore(readRawStore(dataDir))
  const idx = store.profiles.findIndex(p => p.id === targetId)
  if (idx < 0) throw new ProfileError('profile_not_found', '档案不存在', 404)
  const current = store.profiles[idx]
  if (input.expectedRevision !== undefined && input.expectedRevision !== current.revision) {
    throw new ProfileError('profile_revision_conflict', '档案已被其他编辑更新，已保留当前草稿，请刷新后重试', 409, {
      currentRevision: current.revision,
      expectedRevision: input.expectedRevision,
    })
  }
  const fields = validateProfileFields(input, current)
  const updated = {
    ...current,
    ...fields,
    active: input.active !== undefined ? Boolean(input.active) : current.active,
    revision: current.revision + 1,
    updatedAt: new Date().toISOString(),
  }
  store.profiles[idx] = updated
  writeStoreAtomic(store, dataDir)
  return { profile: updated, defaultProfileId: store.defaultProfileId, profiles: store.profiles }
}

export function deleteProfile(id, { dataDir, referenced = false } = {}) {
  const targetId = String(id ?? '').trim()
  if (!targetId) throw new ProfileError('profile_id_required', '缺少档案 ID', 400)
  const store = normalizeStore(readRawStore(dataDir))
  const idx = store.profiles.findIndex(p => p.id === targetId)
  if (idx < 0) throw new ProfileError('profile_not_found', '档案不存在', 404)
  let mode = 'deleted'
  if (referenced) {
    // Referenced by historical signatures/cases: soft-deactivate so history stays readable.
    store.profiles[idx] = { ...store.profiles[idx], active: false, disabledAt: new Date().toISOString() }
    mode = 'deactivated'
  } else {
    store.profiles.splice(idx, 1)
  }
  if (store.defaultProfileId === targetId) {
    store.defaultProfileId = store.profiles.find(p => p.active !== false)?.id ?? null
  }
  writeStoreAtomic(store, dataDir)
  return { ok: true, id: targetId, mode, defaultProfileId: store.defaultProfileId, profiles: store.profiles }
}

export function setDefaultProfile(id, dataDir) {
  const targetId = String(id ?? '').trim()
  const store = normalizeStore(readRawStore(dataDir))
  const target = store.profiles.find(p => p.id === targetId)
  if (!target) {
    // Never clear existing default on invalid ID.
    throw new ProfileError('profile_not_found', '目标档案不存在，原默认未更改', 404, { defaultProfileId: store.defaultProfileId })
  }
  if (target.active === false) {
    throw new ProfileError('profile_disabled', '已停用档案不可设为默认，原默认未更改', 409, { defaultProfileId: store.defaultProfileId })
  }
  store.defaultProfileId = target.id
  writeStoreAtomic(store, dataDir)
  return { defaultProfileId: store.defaultProfileId, profile: target, profiles: store.profiles }
}

/* ── P12-W18 (A0427 / A1084): Practice conventions, diff, seed-delta & connector status ── */

const MANDATORY_LAW_PATTERNS = [
  /排除强制性规定/,
  /排除强制法/,
  /免除法定责任/,
  /无限责任/,
  /unlimited\s+liability/i,
  /override\s+mandatory/i,
]

const PERSONAL_CLIENT_PATTERNS = [
  /客户名[：:]/,
  /委托人[：:]/,
  /在办案件/,
  /身份证号?[：:]/,
]

function computeSectionDiff(prevSections = {}, nextSections = {}) {
  const keys = [...new Set([...Object.keys(prevSections || {}), ...Object.keys(nextSections || {})])]
  const diffs = []
  for (const key of keys) {
    const before = prevSections?.[key] ?? null
    const after = nextSections?.[key] ?? null
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      diffs.push({ section: key, before, after })
    }
  }
  return diffs
}

export function getConventionDoc(dataDir) {
  const store = normalizeStore(readRawStore(dataDir))
  return { conventions: store.conventions }
}

export function setConventionDoc(input, dataDir) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ProfileError('convention_input_invalid', '惯例引用须为对象', 400)
  }
  const store = normalizeStore(readRawStore(dataDir))
  const prev = store.conventions
  const warnings = []

  // Guard against client names / active matter / personal data entering shared conventions.
  const sections = input.sections && typeof input.sections === 'object' && !Array.isArray(input.sections)
    ? Object.fromEntries(Object.entries(input.sections).filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== ''))
    : prev.sections
  const serialized = JSON.stringify({ ...sections, note: input.note || '' })
  const containsClientData = Boolean(input.containsClientData)
    || Boolean(input.clientName)
    || PERSONAL_CLIENT_PATTERNS.some(re => re.test(serialized))
  if (containsClientData && input.stripClientData !== true) {
    throw new ProfileError('convention_client_data_rejected', '检测到客户名、案件或个人数据：请移出通用惯例文档（原事项资料仍留在案件中）', 400, {
      actionRequired: 'remove_client_data',
    })
  }
  if (containsClientData && input.stripClientData === true) {
    warnings.push({ code: 'client_data_removed_hint', message: '已提示将客户/在办案情信息移出通用惯例；原事项资料保留在案件中' })
    for (const k of Object.keys(sections)) {
      if (PERSONAL_CLIENT_PATTERNS.some(re => re.test(String(sections[k])))) delete sections[k]
    }
  }

  // Guard against clauses conflicting with mandatory law being silently saved as defaults.
  const mandatoryConflict = Boolean(input.mandatoryLawConflict) || MANDATORY_LAW_PATTERNS.some(re => re.test(serialized))
  if (mandatoryConflict && input.acknowledgeMandatoryLawWarning !== true) {
    throw new ProfileError('convention_mandatory_law_warning', '检测到可能违反强制性规定或高风险（如无限责任/排除强制法）的条款，不可无提示直接作为默认策略', 409, {
      mandatoryLawWarning: true,
    })
  }
  if (mandatoryConflict) {
    warnings.push({ code: 'mandatory_law_flagged', message: '已标记强制法/无限责任风险提示，仅作待复核说明，不覆盖强制法' })
  }

  // Connectors: untested connectors MUST NEVER be marked checked/✓.
  const nextConnectors = { ...prev.connectors }
  if (input.connectors && typeof input.connectors === 'object') {
    for (const [name, info] of Object.entries(input.connectors)) {
      const tested = info?.tested === true
      nextConnectors[name] = {
        name,
        configured: Boolean(info?.configured),
        tested,
        checked: tested,
        status: tested ? 'connected' : (info?.configured ? 'untested' : 'not_configured'),
      }
    }
  }

  const diffs = computeSectionDiff(prev.sections, sections)
  const nextRevision = Number.isInteger(input.revision) && input.revision > prev.revision
    ? input.revision
    : (prev.revision || 0) + 1
  const nowIso = new Date().toISOString()
  const updatedBy = typeof input.updatedBy === 'string' && input.updatedBy.trim() ? input.updatedBy.trim() : 'unknown'

  const history = prev.documentId || prev.revision > 0
    ? [...prev.history, {
        documentId: prev.documentId,
        revision: prev.revision,
        updatedAt: prev.updatedAt,
        updatedBy: prev.updatedBy,
        sections: prev.sections,
      }]
    : [...prev.history]

  const deltas = [...prev.deltas]
  if (input.seedDelta && typeof input.seedDelta === 'object') {
    deltas.push({
      at: nowIso,
      stated: input.seedDelta.stated ?? null,
      actual: input.seedDelta.actual ?? null,
      note: String(input.seedDelta.note ?? '').trim(),
      source: 'seed_doc',
    })
  }

  const next = {
    documentId: input.documentId !== undefined ? (input.documentId ? String(input.documentId).trim() : null) : prev.documentId,
    revision: nextRevision,
    updatedAt: nowIso,
    updatedBy,
    annualReviewReminder: input.annualReviewReminder !== undefined ? Boolean(input.annualReviewReminder) : prev.annualReviewReminder,
    lastReviewedAt: input.lastReviewedAt !== undefined ? input.lastReviewedAt : prev.lastReviewedAt,
    sections,
    history,
    deltas,
    connectors: nextConnectors,
  }
  store.conventions = next
  writeStoreAtomic(store, dataDir)
  return { conventions: next, diff: diffs, warnings }
}

export function saveInterviewDraft(draft, dataDir) {
  const store = normalizeStore(readRawStore(dataDir))
  store.interviewDraft = draft === null ? null : {
    status: draft?.status === 'paused' ? 'paused' : 'in_progress',
    pausedAt: draft?.pausedAt || null,
    answers: draft?.answers && typeof draft.answers === 'object' ? draft.answers : {},
    updatedAt: new Date().toISOString(),
  }
  writeStoreAtomic(store, dataDir)
  return { interviewDraft: store.interviewDraft }
}

export function getInterviewDraft(dataDir) {
  const store = normalizeStore(readRawStore(dataDir))
  return { interviewDraft: store.interviewDraft }
}

const PLACEHOLDER_RE = /\[PLACEHOLDER\]|\[Your Company Name\]/i
export function hasPlaceholderMarkers(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? '')
  return PLACEHOLDER_RE.test(text)
}

/* ── P12-W18 (A1087): Non-lawyer role routing ── */

export function getRoleRouting(dataDir) {
  const store = normalizeStore(readRawStore(dataDir))
  return { roleRouting: store.roleRouting }
}

export function setRoleRouting(input, dataDir) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ProfileError('role_routing_invalid', '角色路由配置须为对象', 400)
  }
  const store = normalizeStore(readRawStore(dataDir))
  const contacts = Array.isArray(input.contacts)
    ? input.contacts.filter(c => c && typeof c === 'object' && (String(c.name || '').trim() || String(c.contact || '').trim()))
    : store.roleRouting.contacts
  store.roleRouting = {
    riskSummary: input.riskSummary !== undefined ? String(input.riskSummary ?? '') : store.roleRouting.riskSummary,
    contacts,
    lawyerContactConfigured: contacts.length > 0,
  }
  writeStoreAtomic(store, dataDir)
  return { roleRouting: store.roleRouting }
}

export function evaluateRoleRouting(role, routing = DEFAULT_ROLE_ROUTING(), { actionKind = 'legal_decision', authorizedTechnicalInstall = false } = {}) {
  const isLawyer = role === '执业律师'
  const contactsConfigured = Array.isArray(routing?.contacts) && routing.contacts.length > 0
  return {
    role: role || '其他',
    isLawyer,
    canViewRisk: true,
    riskSummary: String(routing?.riskSummary ?? ''),
    skipLegalApproval: false,
    needsLawyerReview: !isLawyer && actionKind !== 'technical_install',
    contactStatus: contactsConfigured ? 'configured' : 'unconfigured',
    contactsMissing: !contactsConfigured,
    contactsLabel: contactsConfigured ? routing.contacts.map(c => c.name || c.contact).join('、') : '未配置律师联系人',
    decisionGateShown: isLawyer || contactsConfigured,
    preserveTechnicalInstallAuth: actionKind === 'technical_install' && Boolean(authorizedTechnicalInstall),
  }
}

/* P13-W16 旧画像导入（K0245）：纯预览函数（不落盘）——只填 current 空白字段，
   已填字段计入 skipped；不在 PROFILE_FIELDS 的键计入 unrecognized；占位值过滤不并入。 */
const LEGACY_PROFILE_PLACEHOLDERS = new Set(['未知', '未设置', '未填写', '待补充', '暂无', '无', 'N/A', 'n/a', 'null', 'undefined', '-'])
export function importLegacyProfile(saved, current) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error('旧画像须为对象')
  const merged = { ...current }
  const skipped = [], unrecognized = []
  for (const [key, value] of Object.entries(saved)) {
    if (!PROFILE_FIELDS.includes(key)) { unrecognized.push(key); continue }
    if (typeof current[key] === 'string' && current[key].trim()) { skipped.push(key); continue }
    if (typeof value !== 'string' || !value.trim() || LEGACY_PROFILE_PLACEHOLDERS.has(value.trim())) continue
    merged[key] = value.trim()
  }
  return { merged, skipped, unrecognized }
}

function profileErrorResponse(error) {
  if (error instanceof ProfileError) {
    return Response.json({ ok: false, code: error.code, message: error.message, ...error.extra }, { status: error.status })
  }
  return Response.json({ ok: false, code: 'invalid_request', message: error.message }, { status: 400 })
}

export function mountProfileRoutes(ctx) {
  const register = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path,
    methods,
    requestBody: 'buffered',
    async fetch(request) {
      try {
        const value = await handler(request)
        return Response.json({ ok: true, ...value, roles: PROFILE_ROLES })
      } catch (error) {
        return profileErrorResponse(error)
      }
    },
  }))

  register('/api/juscite-workspace/profile', ['GET', 'HEAD', 'POST'], async request => {
    const orgIdFromQuery = new URL(request.url).searchParams.get('organizationId') || ''
    if (request.method === 'POST') {
      const body = await request.json()
      const orgId = orgIdFromQuery || (typeof body?.organizationId === 'string' ? body.organizationId.trim() : '')
      if (orgId) return saveOrgProfile(body, orgId)
      return saveProfessionalProfile(body)
    }
    if (orgIdFromQuery) return readOrgProfile(orgIdFromQuery)
    return readProfessionalProfile()
  })

  register('/api/juscite-workspace/profile/profiles', ['GET', 'HEAD', 'POST'], async request => (
    request.method === 'POST' ? createProfile(await request.json()) : listProfiles()
  ))

  register('/api/juscite-workspace/profile/profiles/update', ['POST'], async request => {
    const body = (await request.json()) ?? {}
    return updateProfile(body.id, body)
  })

  register('/api/juscite-workspace/profile/profiles/delete', ['POST'], async request => {
    const body = (await request.json()) ?? {}
    return deleteProfile(body.id, { referenced: body.referenced === true })
  })

  register('/api/juscite-workspace/profile/profiles/default', ['POST'], async request => {
    const body = (await request.json()) ?? {}
    return setDefaultProfile(body.id)
  })

  register('/api/juscite-workspace/profile/conventions', ['GET', 'HEAD', 'POST'], async request => (
    request.method === 'POST' ? setConventionDoc(await request.json()) : getConventionDoc()
  ))

  register('/api/juscite-workspace/profile/interview-draft', ['GET', 'HEAD', 'POST'], async request => (
    request.method === 'POST' ? saveInterviewDraft(await request.json()) : getInterviewDraft()
  ))

  register('/api/juscite-workspace/profile/role-routing', ['GET', 'HEAD', 'POST'], async request => (
    request.method === 'POST' ? setRoleRouting(await request.json()) : getRoleRouting()
  ))
}

/* ── P14-W54 (A0506): 组织级品牌署名资料读写（与个人职业资料分开，落 organizations.sqlite brandJson）── */
import { DatabaseSync as _OrgProfileDb } from 'node:sqlite'
import { colorToPdfRgb, parseColor as _parseBrandColor } from './organizations.js'

function _orgDbFile(dataDir = process.env.JUSCITE_DATA_DIR) {
  if (process.env.JUSCITE_ORGANIZATIONS_DB && isAbsolute(process.env.JUSCITE_ORGANIZATIONS_DB)) {
    return process.env.JUSCITE_ORGANIZATIONS_DB
  }
  if (!dataDir || !isAbsolute(dataDir)) throw new ProfileError('profile_data_root_missing', '未取得工作台数据根', 503)
  return join(dataDir, 'modules', 'organizations.sqlite')
}

export function readOrgProfile(organizationId, dataDir = process.env.JUSCITE_DATA_DIR) {
  const oid = String(organizationId || '').trim()
  if (!oid) throw new ProfileError('org_id_required', '缺少 organizationId', 400)
  const dbFile = _orgDbFile(dataDir)
  if (!existsSync(dbFile)) throw new ProfileError('org_not_found', '组织数据库尚未初始化', 404)
  const db = new _OrgProfileDb(dbFile, { readOnly: true })
  try {
    const row = db.prepare('SELECT id, brandJson FROM organizations WHERE id = ?').get(oid)
    if (!row) throw new ProfileError('org_not_found', `组织不存在: ${oid}`, 404)
    let raw = {}
    try { raw = JSON.parse(row.brandJson || '{}') } catch {}
    const profile = Object.fromEntries(BRAND_FIELDS.map(k => [k, typeof raw[k] === 'string' ? raw[k] : '']))
    return {
      profile,
      organizationId: oid,
      accentRgb: colorToPdfRgb(profile.accentColor, '#334155'),
      complete: Boolean(profile.letterhead && profile.accentColor),
    }
  } finally { db.close() }
}

export function saveOrgProfile(input, organizationId, dataDir = process.env.JUSCITE_DATA_DIR) {
  const oid = String(organizationId || '').trim()
  if (!oid) throw new ProfileError('org_id_required', '缺少 organizationId', 400)
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ProfileError('profile_input_invalid', '组织品牌资料须为对象', 400)
  }
  const dbFile = _orgDbFile(dataDir)
  if (!existsSync(dbFile)) throw new ProfileError('org_not_found', '组织数据库尚未初始化', 404)
  const db = new _OrgProfileDb(dbFile)
  try {
    const row = db.prepare('SELECT id, brandJson FROM organizations WHERE id = ?').get(oid)
    if (!row) throw new ProfileError('org_not_found', `组织不存在: ${oid}`, 404)
    let existing = {}
    try { existing = JSON.parse(row.brandJson || '{}') } catch {}
    const out = {}
    for (const k of BRAND_FIELDS) {
      const val = input[k] === undefined ? (typeof existing[k] === 'string' ? existing[k] : '') : input[k]
      if (typeof val !== 'string') throw new ProfileError('profile_field_invalid', `品牌字段 ${k} 须为文本`, 400)
      out[k] = val.trim()
    }
    const rawAccent = out.accentColor
    const accentFallbackUsed = Boolean(rawAccent && !/^#[\da-f]{6}$/i.test(rawAccent))
    out.accentColor = _parseBrandColor(rawAccent, '#334155')
    out.updatedAt = new Date().toISOString()
    db.prepare('UPDATE organizations SET brandJson = ?, updatedAt = ? WHERE id = ?').run(JSON.stringify(out), out.updatedAt, oid)
    return {
      profile: Object.fromEntries(BRAND_FIELDS.map(k => [k, out[k]])),
      organizationId: oid,
      accentRgb: colorToPdfRgb(out.accentColor, '#334155'),
      accentFallbackUsed,
      ...(accentFallbackUsed ? { warning: '强调色无效，已回退默认色 #334155' } : {}),
      complete: Boolean(out.letterhead && out.accentColor),
    }
  } finally { db.close() }
}
