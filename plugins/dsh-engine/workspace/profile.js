/**
 * #138 + P12-W18 (A0440/A0427/A1084/A1087): workspace-owned professional profile collection.
 * No credential fields. Single-profile JSON migrates in place to multi-profile schema
 * while preserving top-level legacy fields for backward compatibility.
 *
 * Source adaptation: TabularRef (PolyForm-Noncommercial-1.0.0 — see PROVENANCE.md),
 * mike-workflows (MIT) & legal-workflows (Apache-2.0).
 */
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { DatabaseSync as _OrgProfileDb } from 'node:sqlite'
import { isRecord, nowIso, parseJsonSafe, writeJsonAtomicSync } from './lib/shared.js'
import { colorToPdfRgb, parseColor as _parseBrandColor } from './organizations.js'
import {
  buildNextConventions, evaluateRoleRouting, hasPlaceholderMarkers,
  normalizeContacts, normalizeConventions, normalizeRoleRouting,
} from './infra/auth/profile-conventions.js'

export { evaluateRoleRouting, hasPlaceholderMarkers }

export const PROFILE_ROLES = ['执业律师', '实习律师', '法律工作者', '法务', '其他']
export const PROFILE_FIELDS = ['name', 'role', 'firm', 'license', 'phone', 'city', 'jurisdiction', 'timeEffectiveness', 'email', 'wechat']
export const BRAND_FIELDS = ['letterhead', 'logoAssetId', 'accentColor', 'emailSignature']
const PROFILE_AVATAR_PATTERN = /^data:image\/(png|jpeg|webp);base64,/
const LEGACY_PROFILE_PLACEHOLDERS = new Set(['未知', '未设置', '未填写', '待补充', '暂无', '无', 'N/A', 'n/a', 'null', 'undefined', '-'])

export class ProfileError extends Error {
  constructor(code, message = code, status = 400, extra = {}) {
    super(message); this.code = code; this.status = status; this.extra = extra
  }
}

export function profilePath(dataDir = process.env.JUSCITE_DATA_DIR) {
  if (!dataDir || !isAbsolute(dataDir)) throw new Error('profile_data_root_missing: 未取得工作台数据根')
  return join(dataDir, 'modules', 'juscite.profile.json')
}

const pickFields = (src) => Object.fromEntries(PROFILE_FIELDS.map((k) => [k, typeof src?.[k] === 'string' ? src[k] : '']))

function normalizeProfiles(saved) {
  let profiles = Array.isArray(saved.profiles)
    ? saved.profiles.map((p) => ({
        ...pickFields(p),
        role: PROFILE_ROLES.includes(p?.role) ? p.role : PROFILE_ROLES[0],
        id: typeof p?.id === 'string' && p.id.trim() ? p.id.trim() : 'prof_' + randomUUID().slice(0, 8),
        revision: Number.isInteger(p?.revision) && p.revision >= 1 ? p.revision : 1,
        active: p?.active !== false,
        ...(p?.disabledAt ? { disabledAt: p.disabledAt } : {}),
        updatedAt: typeof p?.updatedAt === 'string' ? p.updatedAt : (saved.updatedAt || null),
      }))
    : []
  if (profiles.length === 0) {
    const legacy = pickFields(saved)
    if (Object.values(legacy).some((v) => v.trim() !== '')) {
      if (!legacy.role) legacy.role = PROFILE_ROLES[0]
      profiles = [{ id: 'profile-legacy', revision: 1, active: true, ...legacy, updatedAt: typeof saved.updatedAt === 'string' ? saved.updatedAt : null }]
    }
  }
  return profiles
}

function normalizeStore(raw) {
  const saved = isRecord(raw) ? raw : {}
  const profiles = normalizeProfiles(saved)
  let defaultProfileId = typeof saved.defaultProfileId === 'string' && saved.defaultProfileId.trim() ? saved.defaultProfileId.trim() : null
  if (defaultProfileId && !profiles.some((p) => p.id === defaultProfileId && p.active !== false)) {
    defaultProfileId = profiles.find((p) => p.active !== false)?.id ?? null
  } else if (!defaultProfileId && profiles.length > 0) {
    defaultProfileId = profiles.find((p) => p.active !== false)?.id ?? null
  }
  return {
    ...saved, profiles, defaultProfileId,
    conventions: normalizeConventions(saved.conventions),
    roleRouting: normalizeRoleRouting(saved.roleRouting),
    interviewDraft: isRecord(saved.interviewDraft) ? saved.interviewDraft : null,
    customize: saved.customize || {}, review: saved.review || {},
    ...(typeof saved.avatar === 'string' ? { avatar: saved.avatar } : {}),
  }
}

const readStore = (dataDir) => {
  const path = profilePath(dataDir)
  return normalizeStore(existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {})
}

function writeStoreAtomic(store, dataDir) {
  const path = profilePath(dataDir)
  const activeDefault = store.profiles.find((p) => p.id === store.defaultProfileId && p.active !== false) || store.profiles.find((p) => p.active !== false)
  const legacySync = activeDefault ? Object.fromEntries(PROFILE_FIELDS.map((k) => [k, activeDefault[k] ?? ''])) : pickFields(store)
  const payload = { ...store, ...legacySync, updatedAt: nowIso() }
  writeJsonAtomicSync(path, payload, 0o600)
  return payload
}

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

export function readProfessionalProfile(dataDir) {
  const store = readStore(dataDir)
  const defaultEntry = store.profiles.find((p) => p.id === store.defaultProfileId && p.active !== false) || store.profiles.find((p) => p.active !== false)
  const profile = pickFields(defaultEntry || store)
  if (!profile.role) profile.role = PROFILE_ROLES[0]
  return {
    profile, customize: store.customize || {}, review: store.review || {},
    avatar: typeof store.avatar === 'string' ? store.avatar : null,
    complete: ['name', 'role', 'firm', 'license'].every((k) => profile[k].trim()),
    contexts: { sidebar: 'primary', documentSignature: 'primary', template: 'primary' },
    profiles: store.profiles, defaultProfileId: store.defaultProfileId,
    conventions: store.conventions, roleRouting: store.roleRouting, interviewDraft: store.interviewDraft,
  }
}

export function saveProfessionalProfile(input, dataDir) {
  if (!isRecord(input)) throw new Error('资料须为对象')
  const store = readStore(dataDir)
  const changes = [], customize = store.customize || {}, review = store.review || {}
  if (input.customize) {
    for (const field of ['preferences', 'playbook']) {
      if (!Object.hasOwn(input.customize, field)) continue
      const from = customize[field] ?? '', to = input.customize[field]
      if (typeof to !== 'string') throw new Error(field + ' 须为文本')
      if (from === to) continue
      customize[field] = to; review[field] = { source: 'customize', reviewed: false }
      changes.push({ field, from, to, ...review[field] })
    }
    input = { ...readProfessionalProfile(dataDir).profile, ...input }
  }
  const profile = validateProfileFields(input, {})
  const { avatar: prevAvatar, ...storeNoAvatar } = store
  let avatar = typeof prevAvatar === 'string' ? prevAvatar : undefined
  if (input.avatar !== undefined && input.avatar !== null) avatar = parseProfileImageDataUrl(input.avatar)
  else if (input.avatar === null) avatar = undefined
  const idx = storeNoAvatar.profiles.findIndex((p) => p.id === storeNoAvatar.defaultProfileId && p.active !== false)
  const ts = nowIso()
  if (idx >= 0) {
    const prev = storeNoAvatar.profiles[idx]
    storeNoAvatar.profiles[idx] = { ...prev, ...profile, revision: prev.revision + 1, updatedAt: ts }
  } else {
    const created = { id: 'profile-legacy', revision: 1, active: true, ...profile, updatedAt: ts }
    storeNoAvatar.profiles.push(created); storeNoAvatar.defaultProfileId = created.id
  }
  writeStoreAtomic({ ...storeNoAvatar, ...profile, ...(avatar !== undefined ? { avatar } : {}), customize, review }, dataDir)
  return { ...readProfessionalProfile(dataDir), changes }
}

export function listProfiles(dataDir) {
  const { profiles, defaultProfileId, conventions, roleRouting, interviewDraft } = readStore(dataDir)
  return { profiles, defaultProfileId, conventions, roleRouting, interviewDraft }
}

export function getProfileById(id, dataDir) {
  const target = String(id ?? '').trim()
  return target ? (readStore(dataDir).profiles.find((p) => p.id === target) ?? null) : null
}

export function snapshotProfile(profile) {
  if (!profile) return null
  return { profileId: profile.id, revision: profile.revision, name: profile.name || '', role: profile.role || '', firm: profile.firm || '', license: profile.license || '' }
}

export function createProfile(input, dataDir) {
  if (!isRecord(input)) throw new ProfileError('profile_input_invalid', '档案资料须为对象', 400)
  const store = readStore(dataDir), fields = validateProfileFields(input, {})
  if (!fields.name) throw new ProfileError('profile_name_required', '请填写署名姓名', 400)
  const created = {
    id: typeof input.id === 'string' && /^[A-Za-z0-9._-]{2,64}$/.test(input.id.trim()) ? input.id.trim() : 'prof_' + randomUUID().slice(0, 8),
    revision: 1, active: true, ...fields, updatedAt: nowIso(),
  }
  if (store.profiles.some((p) => p.id === created.id)) throw new ProfileError('profile_id_conflict', '档案 ID 已存在', 409)
  store.profiles.push(created)
  if (input.setDefault === true || !store.defaultProfileId) store.defaultProfileId = created.id
  writeStoreAtomic(store, dataDir)
  return { profile: created, defaultProfileId: store.defaultProfileId, profiles: store.profiles }
}

export function updateProfile(id, input, dataDir) {
  const targetId = String(id ?? '').trim()
  if (!targetId) throw new ProfileError('profile_id_required', '缺少档案 ID', 400)
  if (!isRecord(input)) throw new ProfileError('profile_input_invalid', '档案资料须为对象', 400)
  const store = readStore(dataDir), idx = store.profiles.findIndex((p) => p.id === targetId)
  if (idx < 0) throw new ProfileError('profile_not_found', '档案不存在', 404)
  const current = store.profiles[idx]
  if (input.expectedRevision !== undefined && input.expectedRevision !== current.revision) {
    throw new ProfileError('profile_revision_conflict', '档案已被其他编辑更新，已保留当前草稿，请刷新后重试', 409, { currentRevision: current.revision, expectedRevision: input.expectedRevision })
  }
  const updated = { ...current, ...validateProfileFields(input, current), active: input.active !== undefined ? Boolean(input.active) : current.active, revision: current.revision + 1, updatedAt: nowIso() }
  store.profiles[idx] = updated
  writeStoreAtomic(store, dataDir)
  return { profile: updated, defaultProfileId: store.defaultProfileId, profiles: store.profiles }
}

export function deleteProfile(id, { dataDir, referenced = false } = {}) {
  const targetId = String(id ?? '').trim()
  if (!targetId) throw new ProfileError('profile_id_required', '缺少档案 ID', 400)
  const store = readStore(dataDir), idx = store.profiles.findIndex((p) => p.id === targetId)
  if (idx < 0) throw new ProfileError('profile_not_found', '档案不存在', 404)
  const mode = referenced ? 'deactivated' : 'deleted'
  if (referenced) store.profiles[idx] = { ...store.profiles[idx], active: false, disabledAt: nowIso() }
  else store.profiles.splice(idx, 1)
  if (store.defaultProfileId === targetId) store.defaultProfileId = store.profiles.find((p) => p.active !== false)?.id ?? null
  writeStoreAtomic(store, dataDir)
  return { ok: true, id: targetId, mode, defaultProfileId: store.defaultProfileId, profiles: store.profiles }
}

export function setDefaultProfile(id, dataDir) {
  const store = readStore(dataDir), target = store.profiles.find((p) => p.id === String(id ?? '').trim())
  if (!target) throw new ProfileError('profile_not_found', '目标档案不存在，原默认未更改', 404, { defaultProfileId: store.defaultProfileId })
  if (target.active === false) throw new ProfileError('profile_disabled', '已停用档案不可设为默认，原默认未更改', 409, { defaultProfileId: store.defaultProfileId })
  store.defaultProfileId = target.id
  writeStoreAtomic(store, dataDir)
  return { defaultProfileId: store.defaultProfileId, profile: target, profiles: store.profiles }
}

export const getConventionDoc = (dataDir) => ({ conventions: readStore(dataDir).conventions })

export function setConventionDoc(input, dataDir) {
  if (!isRecord(input)) throw new ProfileError('convention_input_invalid', '惯例引用须为对象', 400)
  const store = readStore(dataDir)
  const result = buildNextConventions(store.conventions, input, ProfileError)
  store.conventions = result.conventions
  writeStoreAtomic(store, dataDir)
  return result
}

export function saveInterviewDraft(draft, dataDir) {
  const store = readStore(dataDir)
  store.interviewDraft = draft === null ? null : {
    status: draft?.status === 'paused' ? 'paused' : 'in_progress',
    pausedAt: draft?.pausedAt || null,
    answers: isRecord(draft?.answers) ? draft.answers : {},
    updatedAt: nowIso(),
  }
  writeStoreAtomic(store, dataDir)
  return { interviewDraft: store.interviewDraft }
}

export const getInterviewDraft = (dataDir) => ({ interviewDraft: readStore(dataDir).interviewDraft })
export const getRoleRouting = (dataDir) => ({ roleRouting: readStore(dataDir).roleRouting })

export function setRoleRouting(input, dataDir) {
  if (!isRecord(input)) throw new ProfileError('role_routing_invalid', '角色路由配置须为对象', 400)
  const store = readStore(dataDir)
  const contacts = Array.isArray(input.contacts) ? normalizeContacts(input.contacts) : store.roleRouting.contacts
  store.roleRouting = {
    riskSummary: input.riskSummary !== undefined ? String(input.riskSummary ?? '') : store.roleRouting.riskSummary,
    contacts, lawyerContactConfigured: contacts.length > 0,
  }
  writeStoreAtomic(store, dataDir)
  return { roleRouting: store.roleRouting }
}

export function importLegacyProfile(saved, current) {
  if (!isRecord(saved)) throw new Error('旧画像须为对象')
  const merged = { ...current }, skipped = [], unrecognized = []
  for (const [key, value] of Object.entries(saved)) {
    if (!PROFILE_FIELDS.includes(key)) { unrecognized.push(key); continue }
    if (typeof current[key] === 'string' && current[key].trim()) { skipped.push(key); continue }
    if (typeof value !== 'string' || !value.trim() || LEGACY_PROFILE_PLACEHOLDERS.has(value.trim())) continue
    merged[key] = value.trim()
  }
  return { merged, skipped, unrecognized }
}

function _orgDbFile(dataDir = process.env.JUSCITE_DATA_DIR) {
  if (process.env.JUSCITE_ORGANIZATIONS_DB && isAbsolute(process.env.JUSCITE_ORGANIZATIONS_DB)) return process.env.JUSCITE_ORGANIZATIONS_DB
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
    const raw = parseJsonSafe(row.brandJson, {}) || {}
    const profile = Object.fromEntries(BRAND_FIELDS.map((k) => [k, typeof raw[k] === 'string' ? raw[k] : '']))
    return { profile, organizationId: oid, accentRgb: colorToPdfRgb(profile.accentColor, '#334155'), complete: Boolean(profile.letterhead && profile.accentColor) }
  } finally { db.close() }
}

export function saveOrgProfile(input, organizationId, dataDir = process.env.JUSCITE_DATA_DIR) {
  const oid = String(organizationId || '').trim()
  if (!oid) throw new ProfileError('org_id_required', '缺少 organizationId', 400)
  if (!isRecord(input)) throw new ProfileError('profile_input_invalid', '组织品牌资料须为对象', 400)
  const dbFile = _orgDbFile(dataDir)
  if (!existsSync(dbFile)) throw new ProfileError('org_not_found', '组织数据库尚未初始化', 404)
  const db = new _OrgProfileDb(dbFile)
  try {
    const row = db.prepare('SELECT id, brandJson FROM organizations WHERE id = ?').get(oid)
    if (!row) throw new ProfileError('org_not_found', `组织不存在: ${oid}`, 404)
    const existing = parseJsonSafe(row.brandJson, {}) || {}, out = {}
    for (const k of BRAND_FIELDS) {
      const val = input[k] === undefined ? (typeof existing[k] === 'string' ? existing[k] : '') : input[k]
      if (typeof val !== 'string') throw new ProfileError('profile_field_invalid', `品牌字段 ${k} 须为文本`, 400)
      out[k] = val.trim()
    }
    const accentFallbackUsed = Boolean(out.accentColor && !/^#[\da-f]{6}$/i.test(out.accentColor))
    out.accentColor = _parseBrandColor(out.accentColor, '#334155')
    out.updatedAt = nowIso()
    db.prepare('UPDATE organizations SET brandJson = ?, updatedAt = ? WHERE id = ?').run(JSON.stringify(out), out.updatedAt, oid)
    return {
      profile: Object.fromEntries(BRAND_FIELDS.map((k) => [k, out[k]])), organizationId: oid,
      accentRgb: colorToPdfRgb(out.accentColor, '#334155'), accentFallbackUsed,
      ...(accentFallbackUsed ? { warning: '强调色无效，已回退默认色 #334155' } : {}),
      complete: Boolean(out.letterhead && out.accentColor),
    }
  } finally { db.close() }
}

export function mountProfileRoutes(ctx) {
  const reg = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-workspace/profile' + path, methods, requestBody: 'buffered',
    async fetch(request) {
      try { return Response.json({ ok: true, ...(await handler(request)), roles: PROFILE_ROLES }) }
      catch (e) {
        return e instanceof ProfileError
          ? Response.json({ ok: false, code: e.code, message: e.message, ...e.extra }, { status: e.status })
          : Response.json({ ok: false, code: 'invalid_request', message: e.message }, { status: 400 })
      }
    },
  }))
  reg('', ['GET', 'HEAD', 'POST'], async (req) => {
    const qOrg = new URL(req.url).searchParams.get('organizationId') || ''
    if (req.method === 'POST') {
      const body = await req.json()
      const orgId = qOrg || (typeof body?.organizationId === 'string' ? body.organizationId.trim() : '')
      return orgId ? saveOrgProfile(body, orgId) : saveProfessionalProfile(body)
    }
    return qOrg ? readOrgProfile(qOrg) : readProfessionalProfile()
  })
  reg('/profiles', ['GET', 'HEAD', 'POST'], async (r) => (r.method === 'POST' ? createProfile(await r.json()) : listProfiles()))
  reg('/profiles/update', ['POST'], async (r) => { const b = (await r.json()) ?? {}; return updateProfile(b.id, b) })
  reg('/profiles/delete', ['POST'], async (r) => { const b = (await r.json()) ?? {}; return deleteProfile(b.id, { referenced: b.referenced === true }) })
  reg('/profiles/default', ['POST'], async (r) => setDefaultProfile(((await r.json()) ?? {}).id))
  reg('/conventions', ['GET', 'HEAD', 'POST'], async (r) => (r.method === 'POST' ? setConventionDoc(await r.json()) : getConventionDoc()))
  reg('/interview-draft', ['GET', 'HEAD', 'POST'], async (r) => (r.method === 'POST' ? saveInterviewDraft(await r.json()) : getInterviewDraft()))
  reg('/role-routing', ['GET', 'HEAD', 'POST'], async (r) => (r.method === 'POST' ? setRoleRouting(await r.json()) : getRoleRouting()))
}
