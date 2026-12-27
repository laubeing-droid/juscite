/**
 * 组织多租户生命周期与租户级配置服务（P14-W54 / A0570）。
 *
 * 来源：org_ref（AGPL-3.0，全文见 `upstream/org-lifecycle/LICENSE.txt`，不得改标为 MIT）。
 * 共同元数据落 `<dataDir>/modules/organizations.sqlite`，一次只激活一个组织根，
 * 删除仅归档不销毁原件，PFX/口令仅存 docs 侧 keychain 引用（`signingProfileId`）。
 */
import { DatabaseSync } from 'node:sqlite'
import { join as pathJoin, resolve } from 'node:path'
import { parseJsonSafe } from './lib/shared.js'
import { openSqlite, readJsonBody } from './infra/common.js'
import { noStoreJson } from './infra/auth/utils.js'
import * as ops from './infra/auth/org-ops.js'

const _DEFAULT_ACCENT = '#334155'
const _DEFAULT_CERT_PRIMARY = '#003366'
const _cleanText = (value, fallback = '', maxLength = 160) => {
  if (typeof value !== 'string') return fallback
  const normalized = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
  return normalized ? normalized.slice(0, maxLength) : fallback
}
const _parseLocalAssetRef = (value) => {
  const s = _cleanText(value, '', 200)
  return (!s || /^(https?:)?\/\//i.test(s) || /^javascript:/i.test(s)) ? '' : s
}

export const parseColor = (value, fallback = _DEFAULT_ACCENT) => {
  const color = _cleanText(value)
  return /^#[\da-f]{6}$/i.test(color) ? color.toLowerCase() : fallback
}
export function escapeHtml(value) {
  return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}
export function colorToPdfRgb(value, fallback = _DEFAULT_CERT_PRIMARY) {
  const color = parseColor(value, fallback).slice(1)
  return [0, 2, 4].map((index) => parseInt(color.slice(index, index + 2), 16) / 255)
}

function resolveBrandContext({ orgProfile, organizationId = '', snapshotAt = null } = {}) {
  const profile = orgProfile && typeof orgProfile === 'object' ? orgProfile : {}
  const letterhead = _cleanText(profile.letterhead, '', 160)
  const logoAssetId = _parseLocalAssetRef(profile.logoAssetId)
  const rawAccent = _cleanText(profile.accentColor, '', 32)
  const accentValid = rawAccent ? /^#[\da-f]{6}$/i.test(rawAccent) : true
  const emailSignature = typeof profile.emailSignature === 'string'
    ? profile.emailSignature.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, 2000) : ''
  const hasOrgOverride = Boolean(letterhead || logoAssetId || rawAccent || emailSignature)
  return Object.freeze({
    brandKey: 'juscite', productName: 'Juscite',
    organizationId: _cleanText(organizationId || profile.organizationId || '', '', 80),
    letterhead, senderName: letterhead || 'Juscite', emailSignature,
    emailSignatureHtml: escapeHtml(emailSignature).replaceAll('\n', '<br/>'),
    assets: Object.freeze({ emailLogoAssetId: logoAssetId, certificateLogoAssetId: logoAssetId, fontFamily: 'NotoCJK' }),
    colors: Object.freeze({ emailAccent: parseColor(rawAccent, _DEFAULT_ACCENT), certificatePrimary: parseColor(rawAccent, _DEFAULT_CERT_PRIMARY) }),
    accentFallbackUsed: !accentValid, logoFallbackUsed: Boolean(profile.logoAssetId && !logoAssetId),
    orgOverride: hasOrgOverride, offlineOnly: true, source: hasOrgOverride ? 'organization' : 'deployment',
    snapshotAt: snapshotAt || new Date().toISOString(),
  })
}

const ORG_SCHEMA = `
  CREATE TABLE IF NOT EXISTS organizations (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, legalName TEXT NOT NULL DEFAULT '',
    brandJson TEXT NOT NULL DEFAULT '{}', dataRoot TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN('active','archived','pending_deletion')) DEFAULT 'active',
    createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, archivedAt TEXT, pendingDeleteBackup TEXT
  );
  CREATE TABLE IF NOT EXISTS org_signing (
    id TEXT PRIMARY KEY, organizationId TEXT NOT NULL UNIQUE, signingProfileId TEXT NOT NULL DEFAULT '',
    mailTemplateJson TEXT NOT NULL DEFAULT '{}', updatedAt TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS org_members (
    organizationId TEXT NOT NULL, principalId TEXT NOT NULL, displayName TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL CHECK(role IN('owner','admin','member','viewer')) DEFAULT 'member',
    joinedAt TEXT NOT NULL, PRIMARY KEY(organizationId, principalId)
  );
  CREATE TABLE IF NOT EXISTS org_invites (
    id TEXT PRIMARY KEY, organizationId TEXT NOT NULL, email TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN('admin','member','viewer')) DEFAULT 'member',
    tokenHash TEXT NOT NULL, expiresAt TEXT NOT NULL, revokedAt TEXT, acceptedAt TEXT, acceptedBy TEXT, createdAt TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS org_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`

function projectOrg(r, activeOrgId) {
  return {
    id: r.id, name: r.name, legalName: r.legalName || '',
    brand: parseJsonSafe(r.brandJson, {}) || {}, dataRoot: r.dataRoot, status: r.status,
    active: r.id === activeOrgId, createdAt: r.createdAt, updatedAt: r.updatedAt,
    archivedAt: r.archivedAt || null,
    pendingDeleteBackup: r.pendingDeleteBackup ? JSON.parse(r.pendingDeleteBackup) : null,
  }
}

function sanitizeBrand(input = {}, now = () => new Date()) {
  const rawAccent = typeof input.accentColor === 'string' ? input.accentColor.trim() : ''
  const accentFallbackUsed = Boolean(rawAccent && !/^#[\da-f]{6}$/i.test(rawAccent))
  const rawLogo = typeof input.logoAssetId === 'string' ? input.logoAssetId.trim() : ''
  const logoFallbackUsed = Boolean(rawLogo && /^(https?:)?\/\//i.test(rawLogo))
  return {
    brand: {
      letterhead: typeof input.letterhead === 'string' ? input.letterhead.trim().slice(0, 160) : '',
      logoAssetId: logoFallbackUsed ? '' : rawLogo,
      accentColor: parseColor(rawAccent, _DEFAULT_ACCENT),
      emailSignature: typeof input.emailSignature === 'string' ? input.emailSignature.trim().slice(0, 2000) : '',
      updatedAt: now().toISOString(),
    },
    accentFallbackUsed, logoFallbackUsed,
  }
}

function getOrgBrand(s, orgId) {
  const row = s.requireOrg(orgId || s.getActiveOrgId())
  const brand = parseJsonSafe(row.brandJson, {}) || {}
  const context = resolveBrandContext({ orgProfile: brand, organizationId: row.id, snapshotAt: brand.updatedAt || row.updatedAt })
  return { ok: true, organizationId: row.id, brand, context, previewHtml: context.emailSignatureHtml, escapedSignature: escapeHtml(brand.emailSignature || '') }
}

function saveOrgBrand(s, input = {}) {
  const row = s.requireOrg(input.organizationId || input.id || s.getActiveOrgId())
  const { brand, accentFallbackUsed, logoFallbackUsed } = s.sanitizeBrand(input.brand || input)
  s.db.prepare('UPDATE organizations SET brandJson = ?, updatedAt = ? WHERE id = ?').run(JSON.stringify(brand), brand.updatedAt, row.id)
  const context = resolveBrandContext({ orgProfile: brand, organizationId: row.id, snapshotAt: brand.updatedAt })
  return {
    ok: true, organizationId: row.id, brand, context, accentFallbackUsed, logoFallbackUsed,
    ...(accentFallbackUsed ? { warning: '强调色格式无效，已回退默认色 #334155' } : {}),
    ...(logoFallbackUsed ? { warningLogo: '禁止远程 CDN Logo，已回退本地默认' } : {}),
  }
}

function openOrgDb(file) {
  if (file !== ':memory:') {
    const db = openSqlite(file, { foreignKeys: false, busyTimeout: 4000 })
    db.exec(ORG_SCHEMA)
    return db
  }
  const db = new DatabaseSync(':memory:')
  db.exec('PRAGMA busy_timeout = 4000')
  db.exec(ORG_SCHEMA)
  return db
}

export function createOrganizationsService({
  dataDir, dbPath, keychain = null, teamDb = null, accessService = null,
  backupService = null, isBusy = null, persistPendingRoot = null, now = () => new Date(),
} = {}) {
  const effectiveDir = dataDir ? resolve(dataDir) : ''
  const file = dbPath || (effectiveDir ? pathJoin(effectiveDir, 'modules', 'organizations.sqlite') : ':memory:')
  const db = openOrgDb(file)
  const getState = (key) => db.prepare('SELECT value FROM org_state WHERE key = ?').get(key)?.value ?? null
  const setState = (key, value) => (value === null || value === undefined
    ? db.prepare('DELETE FROM org_state WHERE key = ?').run(key)
    : db.prepare('INSERT INTO org_state(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value)))
  if (db.prepare('SELECT COUNT(*) AS n FROM organizations').get().n === 0 && effectiveDir) {
    const ts = now().toISOString()
    db.prepare("INSERT INTO organizations (id, name, legalName, brandJson, dataRoot, status, createdAt, updatedAt) VALUES ('org-default', '默认组织', '', '{}', ?, 'active', ?, ?)").run(effectiveDir, ts, ts)
    db.prepare("INSERT INTO org_members (organizationId, principalId, displayName, role, joinedAt) VALUES ('org-default', 'local-owner', '本机负责人', 'owner', ?)").run(ts)
    setState('activeOrgId', 'org-default')
  }
  const getActiveOrgId = () => getState('activeOrgId') || 'org-default'
  const requireOrg = (id) => {
    const oid = String(id || '').trim()
    const row = db.prepare('SELECT * FROM organizations WHERE id = ?').get(oid)
    if (!row) throw ops.badOrgError('org_not_found', `组织不存在: ${oid}`, 404)
    return row
  }
  const s = { db, file, effectiveDir, keychain, teamDb, accessService, backupService, isBusy, persistPendingRoot, now, getState, setState, getActiveOrgId, requireOrg, projectOrg, sanitizeBrand: (i) => sanitizeBrand(i, now) }
  return {
    db, file, getActiveOrgId,
    list: (o) => ops.listOrgs(s, o), create: (i) => ops.createOrg(s, i), rename: (i) => ops.renameOrg(s, i),
    invite: (i) => ops.inviteMember(s, i), revokeInvite: (i) => ops.revokeOrgInvite(s, i), join: (i) => ops.joinOrg(s, i),
    listMembers: (o) => ops.listOrgMembers(s, o), changeMemberRole: (i) => ops.changeMemberRole(s, i),
    removeMember: (i) => ops.removeMember(s, i), transferOwnership: (i) => ops.transferOwnership(s, i),
    requestDelete: (i) => ops.requestOrgDelete(s, i), cancelDelete: (i) => ops.cancelOrgDelete(s, i),
    confirmDelete: (i) => ops.confirmOrgDelete(s, i), restore: (i) => ops.restoreOrg(s, i),
    switchOrg: (i) => ops.switchOrg(s, i), getBrand: (id) => getOrgBrand(s, id), saveBrand: (i) => saveOrgBrand(s, i),
    getSigning: (id) => ops.getOrgSigning(s, id), saveSigning: (i) => ops.saveOrgSigning(s, i),
    close: () => { try { db.close() } catch {} },
  }
}

export function mountOrganizationRoutes(ctx, { service, accessService = null } = {}) {
  const requireStepUp = async (request) => {
    if (accessService && typeof accessService.authorizeRequest === 'function') {
      if (await accessService.authorizeRequest(request, { stepUp: true }) === false) {
        throw ops.badOrgError('step_up_required', '危险操作需先完成重新验证（step-up）', 403)
      }
    }
  }
  const route = (suffix, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-workspace/organizations${suffix}`, methods, requestBody: 'buffered',
    async fetch(request) {
      try {
        const res = await handler(request)
        return noStoreJson(res, res?.ok === false ? (res.status || 400) : 200)
      } catch (e) {
        return noStoreJson({ ok: false, code: e?.code || 'org_error', error: e?.message || String(e), ...(e?.extra || {}) }, e?.status || 400)
      }
    },
  }), `juscite-workspace: organizations${suffix}`)
  const qOrg = (req) => new URL(req.url).searchParams.get('organizationId') || undefined
  route('', ['GET', 'HEAD'], (req) => service.list({ includeArchived: new URL(req.url).searchParams.get('includeArchived') !== '0' }))
  route('/members', ['GET', 'HEAD'], (req) => {
    const q = new URL(req.url).searchParams
    return service.listMembers({ organizationId: q.get('organizationId') || undefined, role: q.get('role') || undefined, q: q.get('q') || undefined })
  })
  route('/brand', ['GET', 'HEAD', 'POST'], async (req) => req.method === 'POST' ? service.saveBrand(await readJsonBody(req)) : service.getBrand(qOrg(req)))
  route('/signing', ['GET', 'HEAD', 'POST'], async (req) => req.method === 'POST' ? service.saveSigning(await readJsonBody(req)) : service.getSigning(qOrg(req)))
  for (const [suffix, method, stepUp] of [
    ['/create', 'create'], ['/rename', 'rename'], ['/invite', 'invite'], ['/revoke-invite', 'revokeInvite'],
    ['/join', 'join'], ['/member-role', 'changeMemberRole'], ['/remove-member', 'removeMember'],
    ['/transfer', 'transferOwnership', true], ['/request-delete', 'requestDelete'], ['/cancel-delete', 'cancelDelete'],
    ['/confirm-delete', 'confirmDelete', true], ['/restore', 'restore'], ['/switch', 'switchOrg'],
  ]) {
    route(suffix, ['POST'], async (req) => { if (stepUp) await requireStepUp(req); return service[method](await readJsonBody(req)) })
  }
  ctx.effect(() => () => service.close(), 'juscite-workspace: organizations db close')
}
