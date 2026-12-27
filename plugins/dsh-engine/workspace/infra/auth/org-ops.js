import { randomUUID } from 'node:crypto'
import { dirname, join as pathJoin, resolve } from 'node:path'
import { parseJsonSafe, sha256Hex } from '../../lib/shared.js'
import { runTx } from './utils.js'

export const badOrgError = (code, message, status = 400, extra = {}) =>
  Object.assign(new Error(message), { code, status, extra })

function assertNotLastOwner(db, oid, message) {
  const ownerCount = db.prepare("SELECT COUNT(*) AS n FROM org_members WHERE organizationId = ? AND role = 'owner'").get(oid).n
  if (ownerCount <= 1) throw badOrgError('last_owner_protected', message, 409)
}

export function listOrgs(s, { includeArchived = true } = {}) {
  const activeOrgId = s.getActiveOrgId()
  const rows = includeArchived
    ? s.db.prepare('SELECT * FROM organizations ORDER BY createdAt ASC, id ASC').all()
    : s.db.prepare("SELECT * FROM organizations WHERE status != 'archived' ORDER BY createdAt ASC, id ASC").all()
  return { ok: true, activeOrgId, pendingRoot: s.getState('pendingRoot'), organizations: rows.map((r) => s.projectOrg(r, activeOrgId)) }
}

export function createOrg(s, input = {}) {
  const name = String(input.name || '').trim()
  if (!name) throw badOrgError('org_name_required', '组织名称不能为空', 400)
  const id = input.id && /^[A-Za-z0-9._-]{2,64}$/.test(String(input.id).trim()) ? String(input.id).trim() : `org_${randomUUID().slice(0, 10)}`
  if (s.db.prepare('SELECT 1 FROM organizations WHERE id = ?').get(id)) throw badOrgError('org_id_conflict', `组织 ID 已存在: ${id}`, 409)
  const targetRoot = input.dataRoot
    ? resolve(String(input.dataRoot))
    : (s.effectiveDir ? pathJoin(dirname(s.effectiveDir), `org-${id}`) : pathJoin(process.cwd(), `org-${id}`))
  const ts = s.now().toISOString()
  const brand = input.brand && typeof input.brand === 'object' ? s.sanitizeBrand(input.brand).brand : {}
  runTx(s.db, () => {
    s.db.prepare(`INSERT INTO organizations (id, name, legalName, brandJson, dataRoot, status, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`).run(id, name, String(input.legalName || '').trim(), JSON.stringify(brand), targetRoot, ts, ts)
    s.db.prepare(`INSERT INTO org_members (organizationId, principalId, displayName, role, joinedAt)
      VALUES (?, ?, ?, 'owner', ?)`).run(id, String(input.ownerPrincipalId || 'local-owner').trim(), String(input.ownerName || '负责人').trim(), ts)
  })
  return { ok: true, organization: s.projectOrg(s.requireOrg(id), s.getActiveOrgId()) }
}

export function renameOrg(s, input = {}) {
  const row = s.requireOrg(input.id || input.organizationId)
  const name = String(input.name || '').trim()
  if (!name) throw badOrgError('org_name_required', '新组织名称不能为空', 400)
  const legalName = input.legalName !== undefined ? String(input.legalName || '').trim() : row.legalName
  s.db.prepare('UPDATE organizations SET name = ?, legalName = ?, updatedAt = ? WHERE id = ?').run(name, legalName, s.now().toISOString(), row.id)
  return { ok: true, organization: s.projectOrg(s.requireOrg(row.id), s.getActiveOrgId()) }
}

export function inviteMember(s, input = {}) {
  const row = s.requireOrg(input.organizationId || input.id)
  if (row.status === 'archived') throw badOrgError('org_archived', '已归档组织不可邀请成员', 409)
  const email = String(input.email || '').trim().toLowerCase()
  if (!email || !email.includes('@')) throw badOrgError('invite_email_invalid', '邀请邮箱格式无效', 400)
  const role = ['admin', 'member', 'viewer'].includes(input.role) ? input.role : 'member'
  const token = randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '').slice(0, 16)
  const id = `inv_${randomUUID().slice(0, 10)}`
  const ttlMs = Number.isFinite(Number(input.ttlMs)) ? Number(input.ttlMs) : 7 * 24 * 3600 * 1000
  const ts = s.now()
  const expiresAt = input.expiresAt || new Date(ts.getTime() + ttlMs).toISOString()
  s.db.prepare(`INSERT INTO org_invites (id, organizationId, email, role, tokenHash, expiresAt, createdAt)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, row.id, email, role, sha256Hex(token), expiresAt, ts.toISOString())
  return { ok: true, invite: { id, organizationId: row.id, email, role, expiresAt, token } }
}

export function revokeOrgInvite(s, input = {}) {
  const id = String(input.inviteId || input.id || '').trim()
  if (!s.db.prepare('SELECT 1 FROM org_invites WHERE id = ?').get(id)) throw badOrgError('invite_not_found', '邀请记录不存在', 404)
  s.db.prepare('UPDATE org_invites SET revokedAt = ? WHERE id = ?').run(s.now().toISOString(), id)
  return { ok: true, revoked: true, inviteId: id }
}

export function joinOrg(s, input = {}) {
  const token = String(input.token || '').trim()
  if (!token) throw badOrgError('invite_token_required', '缺少邀请令牌', 400)
  const principalId = String(input.principalId || '').trim()
  if (!principalId) throw badOrgError('principal_required', '缺少成员标识', 400)
  const ts = s.now().toISOString()
  const tHash = sha256Hex(token)
  return runTx(s.db, () => {
    const inv = s.db.prepare('SELECT * FROM org_invites WHERE tokenHash = ?').get(tHash)
    if (!inv) throw badOrgError('invite_invalid', '邀请令牌无效', 404)
    if (inv.revokedAt) throw badOrgError('invite_revoked', '邀请已被撤销，不能加入', 409)
    if (inv.acceptedAt) throw badOrgError('invite_used', '邀请已被使用', 409)
    if (inv.expiresAt <= ts) throw badOrgError('invite_expired', '邀请已过期，不能加入', 409)
    if (s.requireOrg(inv.organizationId).status === 'archived') throw badOrgError('org_archived', '目标组织已归档', 409)
    const upd = s.db.prepare('UPDATE org_invites SET acceptedAt = ?, acceptedBy = ? WHERE id = ? AND acceptedAt IS NULL AND revokedAt IS NULL').run(ts, principalId, inv.id)
    if (Number(upd.changes) !== 1) throw badOrgError('invite_used', '邀请已被并发消费', 409)
    s.db.prepare(`INSERT INTO org_members (organizationId, principalId, displayName, role, joinedAt)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(organizationId, principalId) DO UPDATE SET role = excluded.role`)
      .run(inv.organizationId, principalId, String(input.displayName || inv.email), inv.role, ts)
    return { ok: true, organizationId: inv.organizationId, principalId, role: inv.role }
  })
}

export function listOrgMembers(s, { organizationId, role, q } = {}) {
  const oid = String(organizationId || s.getActiveOrgId())
  s.requireOrg(oid)
  let rows = s.db.prepare("SELECT * FROM org_members WHERE organizationId = ? ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, joinedAt ASC").all(oid)
  if (role) rows = rows.filter((r) => r.role === role)
  if (q) {
    const needle = String(q).toLowerCase()
    rows = rows.filter((r) => r.principalId.toLowerCase().includes(needle) || r.displayName.toLowerCase().includes(needle))
  }
  const invites = s.db.prepare('SELECT id, organizationId, email, role, expiresAt, revokedAt, acceptedAt, acceptedBy, createdAt FROM org_invites WHERE organizationId = ? ORDER BY createdAt DESC').all(oid)
  return { ok: true, organizationId: oid, members: rows, invites }
}

export function changeMemberRole(s, input = {}) {
  const oid = String(input.organizationId || '').trim(), pid = String(input.principalId || '').trim(), nextRole = String(input.role || '').trim()
  s.requireOrg(oid)
  if (!['owner', 'admin', 'member', 'viewer'].includes(nextRole)) throw badOrgError('role_invalid', '角色无效', 400)
  return runTx(s.db, () => {
    const cur = s.db.prepare('SELECT * FROM org_members WHERE organizationId = ? AND principalId = ?').get(oid, pid)
    if (!cur) throw badOrgError('member_not_found', '成员不存在', 404)
    if (cur.role === 'owner' && nextRole !== 'owner') assertNotLastOwner(s.db, oid, '至少须保留一名组织负责人（owner），禁止降权最后负责人')
    s.db.prepare('UPDATE org_members SET role = ? WHERE organizationId = ? AND principalId = ?').run(nextRole, oid, pid)
    return { ok: true, organizationId: oid, principalId: pid, role: nextRole }
  })
}

export function removeMember(s, input = {}) {
  const oid = String(input.organizationId || '').trim(), pid = String(input.principalId || '').trim()
  s.requireOrg(oid)
  return runTx(s.db, () => {
    const cur = s.db.prepare('SELECT * FROM org_members WHERE organizationId = ? AND principalId = ?').get(oid, pid)
    if (!cur) throw badOrgError('member_not_found', '成员不存在', 404)
    if (cur.role === 'owner') assertNotLastOwner(s.db, oid, '最后一名负责人（owner）必须先转移所有权才能退出或移除')
    s.db.prepare('DELETE FROM org_members WHERE organizationId = ? AND principalId = ?').run(oid, pid)
    return { ok: true, removed: true, organizationId: oid, principalId: pid }
  })
}

export function transferOwnership(s, input = {}) {
  const oid = String(input.organizationId || input.id || '').trim()
  const fromOwner = String(input.fromPrincipalId || 'local-owner').trim()
  const toMember = String(input.toPrincipalId || '').trim()
  s.requireOrg(oid)
  if (!toMember) throw badOrgError('target_member_required', '请指定接任负责人', 400)
  return runTx(s.db, () => {
    const curOwner = s.db.prepare('SELECT * FROM org_members WHERE organizationId = ? AND principalId = ?').get(oid, fromOwner)
    if (!curOwner || curOwner.role !== 'owner') throw badOrgError('not_owner', '仅当前 owner 可发起所有权转移', 403)
    if (!s.db.prepare('SELECT 1 FROM org_members WHERE organizationId = ? AND principalId = ?').get(oid, toMember)) throw badOrgError('target_not_member', '接任负责人必须是当前组织成员', 409)
    s.db.prepare("UPDATE org_members SET role = 'owner' WHERE organizationId = ? AND principalId = ?").run(oid, toMember)
    s.db.prepare("UPDATE org_members SET role = 'admin' WHERE organizationId = ? AND principalId = ?").run(oid, fromOwner)
    return { ok: true, organizationId: oid, previousOwner: fromOwner, newOwner: toMember }
  })
}

export async function requestOrgDelete(s, input = {}) {
  const row = s.requireOrg(input.organizationId || input.id)
  if (row.status === 'archived') throw badOrgError('org_already_archived', '组织已归档', 409)
  let backupManifest = { root: row.dataRoot, exported: false, note: '未注入 backupService，仅登记待归档清单' }
  if (s.backupService && typeof s.backupService.export === 'function') {
    try { backupManifest = { root: row.dataRoot, exported: true, result: await s.backupService.export({ outputDir: pathJoin(row.dataRoot, '.org-delete-backup') }) } }
    catch (e) { backupManifest = { root: row.dataRoot, exported: false, error: e?.message || 'backup_failed' } }
  }
  const membersCount = s.db.prepare('SELECT COUNT(*) AS n FROM org_members WHERE organizationId = ?').get(row.id).n
  const ts = s.now().toISOString()
  const summary = { ...backupManifest, membersCount, retentionPolicy: '保留已签原件与审计日志，仅归档组织根（不按组织名拼递归删除，不执行 30 天自动销毁）', requestedAt: ts }
  s.db.prepare("UPDATE organizations SET status = 'pending_deletion', pendingDeleteBackup = ?, updatedAt = ? WHERE id = ?").run(JSON.stringify(summary), ts, row.id)
  return { ok: true, organization: s.projectOrg(s.requireOrg(row.id), s.getActiveOrgId()), backupManifest: summary }
}

export function cancelOrgDelete(s, input = {}) {
  const row = s.requireOrg(input.organizationId || input.id)
  if (row.status !== 'pending_deletion') throw badOrgError('org_not_pending_deletion', '组织不处于待删除状态', 409)
  s.db.prepare("UPDATE organizations SET status = 'active', pendingDeleteBackup = NULL, updatedAt = ? WHERE id = ?").run(s.now().toISOString(), row.id)
  return { ok: true, cancelled: true, organization: s.projectOrg(s.requireOrg(row.id), s.getActiveOrgId()) }
}

export function confirmOrgDelete(s, input = {}) {
  const row = s.requireOrg(input.organizationId || input.id)
  if (input.confirmed !== true) throw badOrgError('delete_confirm_required', '确认归档必须显式传 confirmed: true', 400)
  const ts = s.now().toISOString()
  runTx(s.db, () => {
    const fresh = s.requireOrg(row.id)
    if (fresh.status === 'archived') throw badOrgError('org_already_archived', '组织已归档', 409)
    s.db.prepare("UPDATE organizations SET status = 'archived', archivedAt = ?, updatedAt = ? WHERE id = ?").run(ts, ts, fresh.id)
  })
  return { ok: true, archived: true, organization: s.projectOrg(s.requireOrg(row.id), s.getActiveOrgId()), note: '仅标记指定组织根归档，未销毁磁盘材料与已签原件；乙组织与共用法规不受影响' }
}

export function restoreOrg(s, input = {}) {
  const row = s.requireOrg(input.organizationId || input.id)
  s.db.prepare("UPDATE organizations SET status = 'active', archivedAt = NULL, pendingDeleteBackup = NULL, updatedAt = ? WHERE id = ?").run(s.now().toISOString(), row.id)
  return { ok: true, organization: s.projectOrg(s.requireOrg(row.id), s.getActiveOrgId()) }
}

export async function switchOrg(s, input = {}) {
  const row = s.requireOrg(input.organizationId || input.id)
  if (row.status === 'archived') throw badOrgError('org_archived', '已归档组织不可切换激活，请先恢复', 409)
  const busy = Boolean(input.dirty === true || input.hasActiveJob === true || (typeof s.isBusy === 'function' && await s.isBusy()))
  if (busy && input.force !== true) {
    throw badOrgError('org_switch_blocked_dirty', '存在未保存编辑或运行中作业，请先保存或取消后再切换组织（未丢弃草稿）', 409, { dirty: Boolean(input.dirty), hasActiveJob: Boolean(input.hasActiveJob) })
  }
  const previousRoot = s.getState('activeRoot') || s.effectiveDir
  if (typeof s.persistPendingRoot === 'function' && await s.persistPendingRoot(row.dataRoot, row.id) === false) {
    throw badOrgError('org_switch_persist_failed', '保存待激活数据根失败，已保留原组织与旧根', 500, { fallbackRoot: previousRoot })
  }
  if (input.simulateBootFailure === true) {
    s.setState('pendingRoot', null)
    return { ok: false, code: 'org_boot_failed', status: 500, activated: false, needsRestart: false, fallbackRoot: previousRoot, activeOrgId: s.getActiveOrgId(), error: '新组织根启动失败，已保留旧根与恢复入口' }
  }
  s.setState('pendingRoot', row.dataRoot)
  s.setState('pendingOrgId', row.id)
  return { ok: true, needsRestart: true, activated: false, targetOrgId: row.id, activeOrgId: s.getActiveOrgId(), dataRoot: row.dataRoot, fallbackRoot: previousRoot, message: '已保存待激活组织根；请重启应用重新装配（重启就绪前不标为已激活）' }
}

export function getOrgSigning(s, orgId) {
  const row = s.requireOrg(orgId || s.getActiveOrgId())
  const sig = s.db.prepare('SELECT id, organizationId, signingProfileId, mailTemplateJson, updatedAt FROM org_signing WHERE organizationId = ?').get(row.id)
  return {
    ok: true, organizationId: row.id, signingProfileId: sig?.signingProfileId || '',
    mailTemplate: parseJsonSafe(sig?.mailTemplateJson, {}) || {},
    hasSigningProfile: Boolean(sig?.signingProfileId), updatedAt: sig?.updatedAt || null,
  }
}

export function saveOrgSigning(s, input = {}) {
  const row = s.requireOrg(input.organizationId || input.id || s.getActiveOrgId())
  if ('pfxBase64' in input || 'pfxPassword' in input || 'password' in input) {
    throw badOrgError('signing_secret_rejected', '组织表只存 docs keychain 引用（signingProfileId），禁止写入证书字节或明文口令', 400)
  }
  const signingProfileId = String(input.signingProfileId || '').trim()
  const mailTemplate = input.mailTemplate && typeof input.mailTemplate === 'object' ? input.mailTemplate : {}
  s.db.prepare(`INSERT INTO org_signing (id, organizationId, signingProfileId, mailTemplateJson, updatedAt)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(organizationId) DO UPDATE SET signingProfileId = excluded.signingProfileId, mailTemplateJson = excluded.mailTemplateJson, updatedAt = excluded.updatedAt`)
    .run(`sig_${randomUUID().slice(0, 10)}`, row.id, signingProfileId, JSON.stringify(mailTemplate), s.now().toISOString())
  return getOrgSigning(s, row.id)
}
