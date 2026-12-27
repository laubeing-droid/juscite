import { randomUUID } from 'node:crypto'
import { nowIso, parseJsonArray } from '../shared/utils.js'
import { sigError, makeErrorWrap, actorHeader } from './common.js'

const ALLOWED_SIGNATURE_TYPES = new Set(['draw', 'type', 'upload', 'default'])

function initProfileSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS signature_profiles (
      id TEXT PRIMARY KEY, actor_id TEXT NOT NULL, org_id TEXT NOT NULL DEFAULT 'default',
      display_name TEXT NOT NULL DEFAULT '', signature_image TEXT, initials TEXT, stamp TEXT,
      enabled_types_json TEXT NOT NULL DEFAULT '["draw"]', default_type TEXT NOT NULL DEFAULT 'draw', updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_sig_profiles_actor_org ON signature_profiles(actor_id, org_id);`)
}

function toProfileDto(row) {
  if (!row) return null
  const parsed = parseJsonArray(row.enabled_types_json)
  return {
    id: row.id, actorId: row.actor_id, orgId: row.org_id, displayName: row.display_name,
    signatureImage: row.signature_image ?? null, initials: row.initials ?? null, stamp: row.stamp ?? null,
    enabledTypes: parsed.length ? parsed : ['draw'], defaultType: row.default_type,
    autoSignAuthorized: false, updatedAt: row.updated_at,
  }
}

function getProfileOp(db, { actorId, orgId = 'default', profileId } = {}) {
  const actor = String(actorId ?? '').trim(), org = String(orgId ?? 'default').trim() || 'default'
  if (!actor) throw sigError('signature_actor_required', '缺少已认证操作者身份', 401)
  if (profileId) {
    const byId = db.prepare('SELECT * FROM signature_profiles WHERE id = ? AND actor_id = ? AND org_id = ?').get(String(profileId), actor, org)
    if (!byId) throw sigError('signature_profile_not_found', '签名档案不存在或无权访问', 404)
    return toProfileDto(byId)
  }
  return toProfileDto(db.prepare('SELECT * FROM signature_profiles WHERE actor_id = ? AND org_id = ?').get(actor, org))
}

function saveProfileOp(db, input = {}, { actorId, orgId = 'default' } = {}) {
  const actor = String(actorId ?? '').trim(), org = String(orgId ?? 'default').trim() || 'default'
  if (!actor) throw sigError('signature_actor_required', '缺少已认证操作者身份', 401)
  const existing = input.id
    ? db.prepare('SELECT * FROM signature_profiles WHERE id = ? AND actor_id = ? AND org_id = ?').get(String(input.id), actor, org)
    : db.prepare('SELECT * FROM signature_profiles WHERE actor_id = ? AND org_id = ?').get(actor, org)
  if (input.id && !existing) throw sigError('signature_profile_not_found', '指定的签名档案不存在或不属于当前用户', 404)
  const rawTypes = input.enabledTypes ?? input.enabled_types
  let enabledTypes
  if (rawTypes !== undefined) {
    if (!Array.isArray(rawTypes)) throw sigError('invalid_enabled_types', 'enabledTypes 必须是数组', 400)
    enabledTypes = [...new Set(rawTypes.map((t) => String(t).trim().toLowerCase()).filter((t) => ALLOWED_SIGNATURE_TYPES.has(t)))]
  } else {
    const p = existing ? parseJsonArray(existing.enabled_types_json) : []
    enabledTypes = p.length ? p : ['draw']
  }
  if (!enabledTypes.some((t) => t !== 'default')) throw sigError('non_default_type_required', '至少需要启用一种非 default 签名类型（draw/type/upload）', 400)
  const defaultType = String(input.defaultType ?? input.default_type ?? existing?.default_type ?? enabledTypes.find((t) => t !== 'default')).trim().toLowerCase()
  if (!ALLOWED_SIGNATURE_TYPES.has(defaultType)) throw sigError('invalid_default_type', `不支持的默认签名类型：${defaultType}`, 400)
  const displayName = input.displayName !== undefined ? String(input.displayName ?? '') : (existing?.display_name ?? '')
  const pick = (k, col) => Object.prototype.hasOwnProperty.call(input, k) ? (input[k] === null ? null : String(input[k])) : (existing?.[col] ?? null)
  const now = nowIso(), id = existing?.id || `sigp_${randomUUID().slice(0, 12)}`
  const sig = pick('signatureImage', 'signature_image'), init = pick('initials', 'initials'), stp = pick('stamp', 'stamp')
  if (existing) db.prepare('UPDATE signature_profiles SET display_name=?, signature_image=?, initials=?, stamp=?, enabled_types_json=?, default_type=?, updated_at=? WHERE id=? AND actor_id=? AND org_id=?').run(displayName, sig, init, stp, JSON.stringify(enabledTypes), defaultType, now, id, actor, org)
  else db.prepare('INSERT INTO signature_profiles (id, actor_id, org_id, display_name, signature_image, initials, stamp, enabled_types_json, default_type, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, actor, org, displayName, sig, init, stp, JSON.stringify(enabledTypes), defaultType, now)
  return getProfileOp(db, { actorId: actor, orgId: org, profileId: id })
}

function clearProfileOp(db, { actorId, orgId = 'default', profileId, fields } = {}) {
  const actor = String(actorId ?? '').trim(), org = String(orgId ?? 'default').trim() || 'default'
  if (!actor) throw sigError('signature_actor_required', '缺少已认证操作者身份', 401)
  const existing = profileId
    ? db.prepare('SELECT * FROM signature_profiles WHERE id = ? AND actor_id = ? AND org_id = ?').get(String(profileId), actor, org)
    : db.prepare('SELECT * FROM signature_profiles WHERE actor_id = ? AND org_id = ?').get(actor, org)
  if (!existing) throw sigError('signature_profile_not_found', '签名档案不存在或不属于当前用户', 404)
  const targets = Array.isArray(fields) && fields.length > 0 ? new Set(fields) : new Set(['signatureImage', 'initials', 'stamp'])
  db.prepare('UPDATE signature_profiles SET signature_image=?, initials=?, stamp=?, updated_at=? WHERE id=? AND actor_id=? AND org_id=?')
    .run(targets.has('signatureImage') ? null : existing.signature_image, targets.has('initials') ? null : existing.initials, targets.has('stamp') ? null : existing.stamp, nowIso(), existing.id, actor, org)
  return { ...getProfileOp(db, { actorId: actor, orgId: org, profileId: existing.id }), canvasCacheCleared: true }
}

export function createSignatureProfileService({ db }) {
  initProfileSchema(db)
  return {
    get: (o) => getProfileOp(db, o),
    save: (input, ctx) => saveProfileOp(db, input, ctx),
    clear: (o) => clearProfileOp(db, o),
  }
}

export function mountSignatureProfileRoutes(ctx, { db, apiRoute, json }) {
  const svc = createSignatureProfileService({ db })
  const actorOf = (req, b = {}) => actorHeader(req, b.actorId || 'local')
  const orgOf = (req, b = {}) => req.headers.get('x-juscite-org') || b.orgId || 'default'
  const wrap = makeErrorWrap(json, 'signature_profile_error', { includeReasonCode: true })
  apiRoute('/signatures/profile/get', ['GET', 'HEAD'], wrap(async (req) => {
    const q = new URL(req.url).searchParams
    return json({ ok: true, profile: svc.get({ actorId: actorOf(req), orgId: orgOf(req), profileId: q.get('id') || q.get('profileId') || undefined }) })
  }))
  apiRoute('/signatures/profile/save', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, profile: svc.save(b, { actorId: actorOf(req, b), orgId: orgOf(req, b) }) })
  }))
  apiRoute('/signatures/profile/clear', ['POST'], wrap(async (req) => {
    const b = (await req.json()) ?? {}
    return json({ ok: true, profile: svc.clear({ actorId: actorOf(req, b), orgId: orgOf(req, b), profileId: b.id ?? b.profileId, fields: b.fields }) })
  }))
  return svc
}
