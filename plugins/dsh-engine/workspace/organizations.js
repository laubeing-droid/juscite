/**
 * 组织多租户生命周期与租户级配置服务（P14-W54 / A0570）。
 *
 * 来源：response-schema `lib/response-schema_doc/organisation/{enterprise,organisation}.ex` & `user/account.ex`
 * 许可：AGPL-3.0（全文见 `upstream/response-schema-org/LICENSE.txt`，不得改标为 MIT）。
 * 说明：
 *   - 共同元数据落 `<dataDir>/modules/organizations.sqlite`，与各组织私有业务根分开；
 *   - 一次只激活一个组织根，切换通过保存待激活根并交由壳全应用重启重新装配（`needsRestart: true`）；
 *   - 申请删除先生成备份清单，确认后仅归档指定组织（`status='archived'`），不照搬 30 天自动销毁，
 *     不按组织名拼递归删除路径，不隐式销毁材料或已签原件；
 *   - PFX/口令仅存 docs 侧 keychain 引用（`signingProfileId`），公共面与备份绝不回显证书 secret。
 */
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, isAbsolute, join as pathJoin, resolve } from 'node:path'
import { randomUUID, createHash } from 'node:crypto'

/* 与 docs/upstream/esign/brand-context.js 同源纯函数（AGPL-3.0，来源 esign brandContext.js）；
 * 因 DSH 插件 staged 隔离禁止跨包相对 import（../docs/...），在 workspace 包内保留自足纯函数副本。 */
const _DEFAULT_ACCENT = '#334155'
const _DEFAULT_CERT_PRIMARY = '#003366'
const _cleanText = (value, fallback = '', maxLength = 160) => {
  if (typeof value !== 'string') return fallback
  const normalized = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
  return normalized ? normalized.slice(0, maxLength) : fallback
}
const _parseLocalAssetRef = (value) => {
  const s = _cleanText(value, '', 200)
  if (!s || /^(https?:)?\/\//i.test(s) || /^javascript:/i.test(s)) return ''
  return s
}
export const parseColor = (value, fallback = _DEFAULT_ACCENT) => {
  const color = _cleanText(value)
  return /^#[\da-f]{6}$/i.test(color) ? color.toLowerCase() : fallback
}
export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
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
  const emailAccent = parseColor(rawAccent, _DEFAULT_ACCENT)
  const emailSignature = typeof profile.emailSignature === 'string'
    ? profile.emailSignature.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, 2000)
    : ''
  const hasOrgOverride = Boolean(letterhead || logoAssetId || rawAccent || emailSignature)
  return Object.freeze({
    brandKey: 'juscite',
    productName: 'Juscite',
    organizationId: _cleanText(organizationId || profile.organizationId || '', '', 80),
    letterhead,
    senderName: letterhead || 'Juscite',
    emailSignature,
    emailSignatureHtml: escapeHtml(emailSignature).replaceAll('\n', '<br/>'),
    assets: Object.freeze({ emailLogoAssetId: logoAssetId, certificateLogoAssetId: logoAssetId, fontFamily: 'NotoCJK' }),
    colors: Object.freeze({ emailAccent, certificatePrimary: parseColor(rawAccent, _DEFAULT_CERT_PRIMARY) }),
    accentFallbackUsed: !accentValid,
    logoFallbackUsed: Boolean(profile.logoAssetId && !logoAssetId),
    orgOverride: hasOrgOverride,
    offlineOnly: true,
    source: hasOrgOverride ? 'organization' : 'deployment',
    snapshotAt: snapshotAt || new Date().toISOString(),
  })
}

const bad = (code, message, status = 400, extra = {}) => Object.assign(new Error(message), { code, status, extra })
const hashToken = (t) => createHash('sha256').update(String(t)).digest('hex')

function ensureSchema(db) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS organizations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      legalName TEXT NOT NULL DEFAULT '',
      brandJson TEXT NOT NULL DEFAULT '{}',
      dataRoot TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN('active','archived','pending_deletion')) DEFAULT 'active',
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL,
      archivedAt TEXT,
      pendingDeleteBackup TEXT
    );
    CREATE TABLE IF NOT EXISTS org_signing (
      id TEXT PRIMARY KEY,
      organizationId TEXT NOT NULL UNIQUE,
      signingProfileId TEXT NOT NULL DEFAULT '',
      mailTemplateJson TEXT NOT NULL DEFAULT '{}',
      updatedAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS org_members (
      organizationId TEXT NOT NULL,
      principalId TEXT NOT NULL,
      displayName TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL CHECK(role IN('owner','admin','member','viewer')) DEFAULT 'member',
      joinedAt TEXT NOT NULL,
      PRIMARY KEY(organizationId, principalId)
    );
    CREATE TABLE IF NOT EXISTS org_invites (
      id TEXT PRIMARY KEY,
      organizationId TEXT NOT NULL,
      email TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN('admin','member','viewer')) DEFAULT 'member',
      tokenHash TEXT NOT NULL,
      expiresAt TEXT NOT NULL,
      revokedAt TEXT,
      acceptedAt TEXT,
      acceptedBy TEXT,
      createdAt TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS org_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `)
}

function projectOrg(r, activeOrgId) {
  let brand = {}
  try { brand = JSON.parse(r.brandJson || '{}') } catch {}
  return {
    id: r.id,
    name: r.name,
    legalName: r.legalName || '',
    brand,
    dataRoot: r.dataRoot,
    status: r.status,
    active: r.id === activeOrgId,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    archivedAt: r.archivedAt || null,
    pendingDeleteBackup: r.pendingDeleteBackup ? JSON.parse(r.pendingDeleteBackup) : null,
  }
}

export function createOrganizationsService({
  dataDir,
  dbPath,
  keychain = null,
  teamDb = null,
  accessService = null,
  backupService = null,
  isBusy = null,
  persistPendingRoot = null,
  now = () => new Date(),
} = {}) {
  const effectiveDir = dataDir ? resolve(dataDir) : ''
  const file = dbPath || (effectiveDir ? pathJoin(effectiveDir, 'modules', 'organizations.sqlite') : ':memory:')
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec('PRAGMA busy_timeout = 4000')
  ensureSchema(db)

  const getState = (key) => db.prepare('SELECT value FROM org_state WHERE key = ?').get(key)?.value ?? null
  const setState = (key, value) => {
    if (value === null || value === undefined) db.prepare('DELETE FROM org_state WHERE key = ?').run(key)
    else db.prepare('INSERT INTO org_state(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value))
  }

  // 默认登记当前现有资料为一个组织引用（不批量搬动数据）
  if (db.prepare('SELECT COUNT(*) AS n FROM organizations').get().n === 0 && effectiveDir) {
    const ts = now().toISOString()
    db.prepare(`INSERT INTO organizations (id, name, legalName, brandJson, dataRoot, status, createdAt, updatedAt)
      VALUES ('org-default', '默认组织', '', '{}', ?, 'active', ?, ?)`).run(effectiveDir, ts, ts)
    db.prepare(`INSERT INTO org_members (organizationId, principalId, displayName, role, joinedAt)
      VALUES ('org-default', 'local-owner', '本机负责人', 'owner', ?)`).run(ts)
    setState('activeOrgId', 'org-default')
  }

  const getActiveOrgId = () => getState('activeOrgId') || 'org-default'
  const requireOrg = (id) => {
    const oid = String(id || '').trim()
    const row = db.prepare('SELECT * FROM organizations WHERE id = ?').get(oid)
    if (!row) throw bad('org_not_found', `组织不存在: ${oid}`, 404)
    return row
  }

  const list = ({ includeArchived = true } = {}) => {
    const activeOrgId = getActiveOrgId()
    const pendingRoot = getState('pendingRoot')
    const rows = includeArchived
      ? db.prepare('SELECT * FROM organizations ORDER BY createdAt ASC, id ASC').all()
      : db.prepare("SELECT * FROM organizations WHERE status != 'archived' ORDER BY createdAt ASC, id ASC").all()
    return {
      ok: true,
      activeOrgId,
      pendingRoot,
      organizations: rows.map((r) => projectOrg(r, activeOrgId)),
    }
  }

  const create = (input = {}) => {
    const name = String(input.name || '').trim()
    if (!name) throw bad('org_name_required', '组织名称不能为空', 400)
    const id = input.id && /^[A-Za-z0-9._-]{2,64}$/.test(String(input.id).trim())
      ? String(input.id).trim()
      : `org_${randomUUID().slice(0, 10)}`
    if (db.prepare('SELECT 1 FROM organizations WHERE id = ?').get(id)) {
      throw bad('org_id_conflict', `组织 ID 已存在: ${id}`, 409)
    }
    const targetRoot = input.dataRoot
      ? resolve(String(input.dataRoot))
      : (effectiveDir ? pathJoin(dirname(effectiveDir), `org-${id}`) : pathJoin(process.cwd(), `org-${id}`))
    const ts = now().toISOString()
    const ownerId = String(input.ownerPrincipalId || 'local-owner').trim()
    const ownerName = String(input.ownerName || '负责人').trim()
    const brand = input.brand && typeof input.brand === 'object' ? sanitizeBrand(input.brand).brand : {}
    db.exec('BEGIN IMMEDIATE')
    try {
      db.prepare(`INSERT INTO organizations (id, name, legalName, brandJson, dataRoot, status, createdAt, updatedAt)
        VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`).run(id, name, String(input.legalName || '').trim(), JSON.stringify(brand), targetRoot, ts, ts)
      db.prepare(`INSERT INTO org_members (organizationId, principalId, displayName, role, joinedAt)
        VALUES (?, ?, ?, 'owner', ?)`).run(id, ownerId, ownerName, ts)
      db.exec('COMMIT')
    } catch (e) { try { db.exec('ROLLBACK') } catch {} throw e }
    return { ok: true, organization: projectOrg(requireOrg(id), getActiveOrgId()) }
  }

  const rename = (input = {}) => {
    const row = requireOrg(input.id || input.organizationId)
    const name = String(input.name || '').trim()
    if (!name) throw bad('org_name_required', '新组织名称不能为空', 400)
    const legalName = input.legalName !== undefined ? String(input.legalName || '').trim() : row.legalName
    db.prepare('UPDATE organizations SET name = ?, legalName = ?, updatedAt = ? WHERE id = ?')
      .run(name, legalName, now().toISOString(), row.id)
    return { ok: true, organization: projectOrg(requireOrg(row.id), getActiveOrgId()) }
  }

  const invite = (input = {}) => {
    const row = requireOrg(input.organizationId || input.id)
    if (row.status === 'archived') throw bad('org_archived', '已归档组织不可邀请成员', 409)
    const email = String(input.email || '').trim().toLowerCase()
    if (!email || !email.includes('@')) throw bad('invite_email_invalid', '邀请邮箱格式无效', 400)
    const role = ['admin', 'member', 'viewer'].includes(input.role) ? input.role : 'member'
    const token = randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '').slice(0, 16)
    const id = `inv_${randomUUID().slice(0, 10)}`
    const ttlMs = Number.isFinite(Number(input.ttlMs)) ? Number(input.ttlMs) : 7 * 24 * 3600 * 1000
    const ts = now()
    const expiresAt = input.expiresAt || new Date(ts.getTime() + ttlMs).toISOString()
    db.prepare(`INSERT INTO org_invites (id, organizationId, email, role, tokenHash, expiresAt, createdAt)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, row.id, email, role, hashToken(token), expiresAt, ts.toISOString())
    return { ok: true, invite: { id, organizationId: row.id, email, role, expiresAt, token } }
  }

  const revokeInvite = (input = {}) => {
    const id = String(input.inviteId || input.id || '').trim()
    const row = db.prepare('SELECT * FROM org_invites WHERE id = ?').get(id)
    if (!row) throw bad('invite_not_found', '邀请记录不存在', 404)
    db.prepare('UPDATE org_invites SET revokedAt = ? WHERE id = ?').run(now().toISOString(), id)
    return { ok: true, revoked: true, inviteId: id }
  }

  const join = (input = {}) => {
    const token = String(input.token || '').trim()
    if (!token) throw bad('invite_token_required', '缺少邀请令牌', 400)
    const principalId = String(input.principalId || '').trim()
    if (!principalId) throw bad('principal_required', '缺少成员标识', 400)
    const ts = now().toISOString()
    const tHash = hashToken(token)
    db.exec('BEGIN IMMEDIATE')
    try {
      const inv = db.prepare('SELECT * FROM org_invites WHERE tokenHash = ?').get(tHash)
      if (!inv) throw bad('invite_invalid', '邀请令牌无效', 404)
      if (inv.revokedAt) throw bad('invite_revoked', '邀请已被撤销，不能加入', 409)
      if (inv.acceptedAt) throw bad('invite_used', '邀请已被使用', 409)
      if (inv.expiresAt <= ts) throw bad('invite_expired', '邀请已过期，不能加入', 409)
      const org = requireOrg(inv.organizationId)
      if (org.status === 'archived') throw bad('org_archived', '目标组织已归档', 409)
      const upd = db.prepare('UPDATE org_invites SET acceptedAt = ?, acceptedBy = ? WHERE id = ? AND acceptedAt IS NULL AND revokedAt IS NULL')
        .run(ts, principalId, inv.id)
      if (Number(upd.changes) !== 1) throw bad('invite_used', '邀请已被并发消费', 409)
      db.prepare(`INSERT INTO org_members (organizationId, principalId, displayName, role, joinedAt)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT(organizationId, principalId) DO UPDATE SET role = excluded.role`)
        .run(inv.organizationId, principalId, String(input.displayName || inv.email), inv.role, ts)
      db.exec('COMMIT')
      return { ok: true, organizationId: inv.organizationId, principalId, role: inv.role }
    } catch (e) { try { db.exec('ROLLBACK') } catch {} throw e }
  }

  const listMembers = ({ organizationId, role, q } = {}) => {
    const oid = String(organizationId || getActiveOrgId())
    requireOrg(oid)
    let rows = db.prepare('SELECT * FROM org_members WHERE organizationId = ? ORDER BY CASE role WHEN \'owner\' THEN 0 WHEN \'admin\' THEN 1 ELSE 2 END, joinedAt ASC').all(oid)
    if (role) rows = rows.filter((r) => r.role === role)
    if (q) {
      const needle = String(q).toLowerCase()
      rows = rows.filter((r) => r.principalId.toLowerCase().includes(needle) || r.displayName.toLowerCase().includes(needle))
    }
    const invites = db.prepare('SELECT id, organizationId, email, role, expiresAt, revokedAt, acceptedAt, acceptedBy, createdAt FROM org_invites WHERE organizationId = ? ORDER BY createdAt DESC').all(oid)
    return { ok: true, organizationId: oid, members: rows, invites }
  }

  const changeMemberRole = (input = {}) => {
    const oid = String(input.organizationId || '').trim()
    const pid = String(input.principalId || '').trim()
    const nextRole = String(input.role || '').trim()
    requireOrg(oid)
    if (!['owner', 'admin', 'member', 'viewer'].includes(nextRole)) throw bad('role_invalid', '角色无效', 400)
    db.exec('BEGIN IMMEDIATE')
    try {
      const cur = db.prepare('SELECT * FROM org_members WHERE organizationId = ? AND principalId = ?').get(oid, pid)
      if (!cur) throw bad('member_not_found', '成员不存在', 404)
      if (cur.role === 'owner' && nextRole !== 'owner') {
        const ownerCount = db.prepare("SELECT COUNT(*) AS n FROM org_members WHERE organizationId = ? AND role = 'owner'").get(oid).n
        if (ownerCount <= 1) {
          throw bad('last_owner_protected', '至少须保留一名组织负责人（owner），禁止降权最后负责人', 409)
        }
      }
      db.prepare('UPDATE org_members SET role = ? WHERE organizationId = ? AND principalId = ?').run(nextRole, oid, pid)
      db.exec('COMMIT')
      return { ok: true, organizationId: oid, principalId: pid, role: nextRole }
    } catch (e) { try { db.exec('ROLLBACK') } catch {} throw e }
  }

  const removeMember = (input = {}) => {
    const oid = String(input.organizationId || '').trim()
    const pid = String(input.principalId || '').trim()
    requireOrg(oid)
    db.exec('BEGIN IMMEDIATE')
    try {
      const cur = db.prepare('SELECT * FROM org_members WHERE organizationId = ? AND principalId = ?').get(oid, pid)
      if (!cur) throw bad('member_not_found', '成员不存在', 404)
      if (cur.role === 'owner') {
        const ownerCount = db.prepare("SELECT COUNT(*) AS n FROM org_members WHERE organizationId = ? AND role = 'owner'").get(oid).n
        if (ownerCount <= 1) {
          throw bad('last_owner_protected', '最后一名负责人（owner）必须先转移所有权才能退出或移除', 409)
        }
      }
      db.prepare('DELETE FROM org_members WHERE organizationId = ? AND principalId = ?').run(oid, pid)
      db.exec('COMMIT')
      return { ok: true, removed: true, organizationId: oid, principalId: pid }
    } catch (e) { try { db.exec('ROLLBACK') } catch {} throw e }
  }

  const transferOwnership = (input = {}) => {
    const oid = String(input.organizationId || input.id || '').trim()
    const fromOwner = String(input.fromPrincipalId || 'local-owner').trim()
    const toMember = String(input.toPrincipalId || '').trim()
    requireOrg(oid)
    if (!toMember) throw bad('target_member_required', '请指定接任负责人', 400)
    db.exec('BEGIN IMMEDIATE')
    try {
      const curOwner = db.prepare('SELECT * FROM org_members WHERE organizationId = ? AND principalId = ?').get(oid, fromOwner)
      if (!curOwner || curOwner.role !== 'owner') throw bad('not_owner', '仅当前 owner 可发起所有权转移', 403)
      const target = db.prepare('SELECT * FROM org_members WHERE organizationId = ? AND principalId = ?').get(oid, toMember)
      if (!target) throw bad('target_not_member', '接任负责人必须是当前组织成员', 409)
      db.prepare("UPDATE org_members SET role = 'owner' WHERE organizationId = ? AND principalId = ?").run(oid, toMember)
      db.prepare("UPDATE org_members SET role = 'admin' WHERE organizationId = ? AND principalId = ?").run(oid, fromOwner)
      db.exec('COMMIT')
      return { ok: true, organizationId: oid, previousOwner: fromOwner, newOwner: toMember }
    } catch (e) { try { db.exec('ROLLBACK') } catch {} throw e }
  }

  const requestDelete = async (input = {}) => {
    const row = requireOrg(input.organizationId || input.id)
    if (row.status === 'archived') throw bad('org_already_archived', '组织已归档', 409)
    let backupManifest = { root: row.dataRoot, exported: false, note: '未注入 backupService，仅登记待归档清单' }
    if (backupService && typeof backupService.export === 'function') {
      try {
        const exp = await backupService.export({ outputDir: pathJoin(row.dataRoot, '.org-delete-backup') })
        backupManifest = { root: row.dataRoot, exported: true, result: exp }
      } catch (e) {
        backupManifest = { root: row.dataRoot, exported: false, error: e?.message || 'backup_failed' }
      }
    }
    const membersCount = db.prepare('SELECT COUNT(*) AS n FROM org_members WHERE organizationId = ?').get(row.id).n
    const summary = {
      ...backupManifest,
      membersCount,
      retentionPolicy: '保留已签原件与审计日志，仅归档组织根（不按组织名拼递归删除，不执行 30 天自动销毁）',
      requestedAt: now().toISOString(),
    }
    db.prepare("UPDATE organizations SET status = 'pending_deletion', pendingDeleteBackup = ?, updatedAt = ? WHERE id = ?")
      .run(JSON.stringify(summary), now().toISOString(), row.id)
    return { ok: true, organization: projectOrg(requireOrg(row.id), getActiveOrgId()), backupManifest: summary }
  }

  const cancelDelete = (input = {}) => {
    const row = requireOrg(input.organizationId || input.id)
    if (row.status !== 'pending_deletion') throw bad('org_not_pending_deletion', '组织不处于待删除状态', 409)
    db.prepare("UPDATE organizations SET status = 'active', pendingDeleteBackup = NULL, updatedAt = ? WHERE id = ?")
      .run(now().toISOString(), row.id)
    return { ok: true, cancelled: true, organization: projectOrg(requireOrg(row.id), getActiveOrgId()) }
  }

  const confirmDelete = (input = {}) => {
    const row = requireOrg(input.organizationId || input.id)
    if (input.confirmed !== true) throw bad('delete_confirm_required', '确认归档必须显式传 confirmed: true', 400)
    const ts = now().toISOString()
    db.exec('BEGIN IMMEDIATE')
    try {
      const fresh = requireOrg(row.id)
      if (fresh.status === 'archived') throw bad('org_already_archived', '组织已归档', 409)
      db.prepare("UPDATE organizations SET status = 'archived', archivedAt = ?, updatedAt = ? WHERE id = ?")
        .run(ts, ts, fresh.id)
      db.exec('COMMIT')
    } catch (e) { try { db.exec('ROLLBACK') } catch {} throw e }
    return { ok: true, archived: true, organization: projectOrg(requireOrg(row.id), getActiveOrgId()), note: '仅标记指定组织根归档，未销毁磁盘材料与已签原件；乙组织与共用法规不受影响' }
  }

  const restore = (input = {}) => {
    const row = requireOrg(input.organizationId || input.id)
    db.prepare("UPDATE organizations SET status = 'active', archivedAt = NULL, pendingDeleteBackup = NULL, updatedAt = ? WHERE id = ?")
      .run(now().toISOString(), row.id)
    return { ok: true, organization: projectOrg(requireOrg(row.id), getActiveOrgId()) }
  }

  const switchOrg = async (input = {}) => {
    const row = requireOrg(input.organizationId || input.id)
    if (row.status === 'archived') throw bad('org_archived', '已归档组织不可切换激活，请先恢复', 409)
    const busy = Boolean(input.dirty === true || input.hasActiveJob === true || (typeof isBusy === 'function' && await isBusy()))
    if (busy && input.force !== true) {
      throw bad('org_switch_blocked_dirty', '存在未保存编辑或运行中作业，请先保存或取消后再切换组织（未丢弃草稿）', 409, {
        dirty: Boolean(input.dirty),
        hasActiveJob: Boolean(input.hasActiveJob),
      })
    }
    const previousRoot = getState('activeRoot') || effectiveDir
    if (typeof persistPendingRoot === 'function') {
      const saved = await persistPendingRoot(row.dataRoot, row.id)
      if (saved === false) {
        throw bad('org_switch_persist_failed', '保存待激活数据根失败，已保留原组织与旧根', 500, { fallbackRoot: previousRoot })
      }
    }
    if (input.simulateBootFailure === true) {
      // 新根启动失败 → 保留旧根与恢复入口，不将目标组织标为已激活
      setState('pendingRoot', null)
      return {
        ok: false,
        code: 'org_boot_failed',
        status: 500,
        activated: false,
        needsRestart: false,
        fallbackRoot: previousRoot,
        activeOrgId: getActiveOrgId(),
        error: '新组织根启动失败，已保留旧根与恢复入口',
      }
    }
    setState('pendingRoot', row.dataRoot)
    setState('pendingOrgId', row.id)
    return {
      ok: true,
      needsRestart: true,
      activated: false,
      targetOrgId: row.id,
      activeOrgId: getActiveOrgId(),
      dataRoot: row.dataRoot,
      fallbackRoot: previousRoot,
      message: '已保存待激活组织根；请重启应用重新装配（重启就绪前不标为已激活）',
    }
  }

  function sanitizeBrand(input = {}) {
    const rawAccent = typeof input.accentColor === 'string' ? input.accentColor.trim() : ''
    const accentFallbackUsed = Boolean(rawAccent && !/^#[\da-f]{6}$/i.test(rawAccent))
    const accentColor = parseColor(rawAccent, '#334155')
    const rawLogo = typeof input.logoAssetId === 'string' ? input.logoAssetId.trim() : ''
    const logoFallbackUsed = Boolean(rawLogo && /^(https?:)?\/\//i.test(rawLogo))
    const brand = {
      letterhead: typeof input.letterhead === 'string' ? input.letterhead.trim().slice(0, 160) : '',
      logoAssetId: logoFallbackUsed ? '' : rawLogo,
      accentColor,
      emailSignature: typeof input.emailSignature === 'string' ? input.emailSignature.trim().slice(0, 2000) : '',
      updatedAt: now().toISOString(),
    }
    return { brand, accentFallbackUsed, logoFallbackUsed }
  }

  const getBrand = (orgId) => {
    const row = requireOrg(orgId || getActiveOrgId())
    let brand = {}
    try { brand = JSON.parse(row.brandJson || '{}') } catch {}
    const context = resolveBrandContext({ orgProfile: brand, organizationId: row.id, snapshotAt: brand.updatedAt || row.updatedAt })
    return {
      ok: true,
      organizationId: row.id,
      brand,
      context,
      previewHtml: context.emailSignatureHtml,
      escapedSignature: escapeHtml(brand.emailSignature || ''),
    }
  }

  const saveBrand = (input = {}) => {
    const row = requireOrg(input.organizationId || input.id || getActiveOrgId())
    const { brand, accentFallbackUsed, logoFallbackUsed } = sanitizeBrand(input.brand || input)
    db.prepare('UPDATE organizations SET brandJson = ?, updatedAt = ? WHERE id = ?')
      .run(JSON.stringify(brand), brand.updatedAt, row.id)
    const context = resolveBrandContext({ orgProfile: brand, organizationId: row.id, snapshotAt: brand.updatedAt })
    return {
      ok: true,
      organizationId: row.id,
      brand,
      context,
      accentFallbackUsed,
      logoFallbackUsed,
      ...(accentFallbackUsed ? { warning: '强调色格式无效，已回退默认色 #334155' } : {}),
      ...(logoFallbackUsed ? { warningLogo: '禁止远程 CDN Logo，已回退本地默认' } : {}),
    }
  }

  const getSigning = (orgId) => {
    const row = requireOrg(orgId || getActiveOrgId())
    const sig = db.prepare('SELECT id, organizationId, signingProfileId, mailTemplateJson, updatedAt FROM org_signing WHERE organizationId = ?').get(row.id)
    let mailTemplate = {}
    if (sig?.mailTemplateJson) { try { mailTemplate = JSON.parse(sig.mailTemplateJson) } catch {} }
    // 严格不返回任何 PFX 字节或口令 secret
    return {
      ok: true,
      organizationId: row.id,
      signingProfileId: sig?.signingProfileId || '',
      mailTemplate,
      hasSigningProfile: Boolean(sig?.signingProfileId),
      updatedAt: sig?.updatedAt || null,
    }
  }

  const saveSigning = (input = {}) => {
    const row = requireOrg(input.organizationId || input.id || getActiveOrgId())
    if ('pfxBase64' in input || 'pfxPassword' in input || 'password' in input) {
      throw bad('signing_secret_rejected', '组织表只存 docs keychain 引用（signingProfileId），禁止写入证书字节或明文口令', 400)
    }
    const signingProfileId = String(input.signingProfileId || '').trim()
    const mailTemplate = input.mailTemplate && typeof input.mailTemplate === 'object' ? input.mailTemplate : {}
    const ts = now().toISOString()
    db.prepare(`INSERT INTO org_signing (id, organizationId, signingProfileId, mailTemplateJson, updatedAt)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(organizationId) DO UPDATE SET signingProfileId = excluded.signingProfileId, mailTemplateJson = excluded.mailTemplateJson, updatedAt = excluded.updatedAt`)
      .run(`sig_${randomUUID().slice(0, 10)}`, row.id, signingProfileId, JSON.stringify(mailTemplate), ts)
    return getSigning(row.id)
  }

  const close = () => { try { db.close() } catch {} }

  return {
    db, file, getActiveOrgId,
    list, create, rename, invite, revokeInvite, join, listMembers,
    changeMemberRole, removeMember, transferOwnership,
    requestDelete, cancelDelete, confirmDelete, restore, switchOrg,
    getBrand, saveBrand, getSigning, saveSigning, close,
  }
}

export function mountOrganizationRoutes(ctx, { service, accessService = null } = {}) {
  const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
  const requireStepUp = async (request) => {
    if (accessService && typeof accessService.authorizeRequest === 'function') {
      const ok = await accessService.authorizeRequest(request, { stepUp: true })
      if (ok === false) throw bad('step_up_required', '危险操作需先完成重新验证（step-up）', 403)
    }
  }
  const route = (suffix, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-workspace/organizations${suffix}`,
    methods,
    requestBody: 'buffered',
    async fetch(request) {
      try {
        const res = await handler(request)
        return json(res, res?.ok === false ? (res.status || 400) : 200)
      } catch (e) {
        return json({ ok: false, code: e?.code || 'org_error', error: e?.message || String(e), ...(e?.extra || {}) }, e?.status || 400)
      }
    },
  }), `juscite-workspace: organizations${suffix}`)

  route('', ['GET', 'HEAD'], (req) => service.list({ includeArchived: new URL(req.url).searchParams.get('includeArchived') !== '0' }))
  route('/members', ['GET', 'HEAD'], (req) => {
    const q = new URL(req.url).searchParams
    return service.listMembers({ organizationId: q.get('organizationId') || undefined, role: q.get('role') || undefined, q: q.get('q') || undefined })
  })
  route('/brand', ['GET', 'HEAD', 'POST'], async (req) => req.method === 'POST'
    ? service.saveBrand(await req.json().catch(() => ({})))
    : service.getBrand(new URL(req.url).searchParams.get('organizationId') || undefined))
  route('/signing', ['GET', 'HEAD', 'POST'], async (req) => req.method === 'POST'
    ? service.saveSigning(await req.json().catch(() => ({})))
    : service.getSigning(new URL(req.url).searchParams.get('organizationId') || undefined))
  route('/create', ['POST'], async (req) => service.create(await req.json().catch(() => ({}))))
  route('/rename', ['POST'], async (req) => service.rename(await req.json().catch(() => ({}))))
  route('/invite', ['POST'], async (req) => service.invite(await req.json().catch(() => ({}))))
  route('/revoke-invite', ['POST'], async (req) => service.revokeInvite(await req.json().catch(() => ({}))))
  route('/join', ['POST'], async (req) => service.join(await req.json().catch(() => ({}))))
  route('/member-role', ['POST'], async (req) => service.changeMemberRole(await req.json().catch(() => ({}))))
  route('/remove-member', ['POST'], async (req) => service.removeMember(await req.json().catch(() => ({}))))
  route('/transfer', ['POST'], async (req) => {
    await requireStepUp(req)
    return service.transferOwnership(await req.json().catch(() => ({})))
  })
  route('/request-delete', ['POST'], async (req) => service.requestDelete(await req.json().catch(() => ({}))))
  route('/cancel-delete', ['POST'], async (req) => service.cancelDelete(await req.json().catch(() => ({}))))
  route('/confirm-delete', ['POST'], async (req) => {
    await requireStepUp(req)
    return service.confirmDelete(await req.json().catch(() => ({})))
  })
  route('/restore', ['POST'], async (req) => service.restore(await req.json().catch(() => ({}))))
  route('/switch', ['POST'], async (req) => service.switchOrg(await req.json().catch(() => ({}))))
  ctx.effect(() => () => service.close(), 'juscite-workspace: organizations db close')
}
