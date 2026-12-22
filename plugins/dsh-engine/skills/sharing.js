/**
 * Workflow email sharing ACL & pack catalog inspection for @juscite/dsh-skills.
 *
 * Provenance / License:
 *   Adapted from mike (MIT License):
 *     backend/src/modules/workflows/workflows.access.ts (resolveWorkflowAccess)
 *     backend/src/modules/workflows/workflows.sharing.ts (upsert/read/update/delete shares)
 *   Reference obligation retained (A0043):
 *     review-anchor backend/src/routes/workflows.ts:269
 *   Adaptations:
 *     - Storage uses skills local SQLite (`modules/workflow-shares.sqlite`).
 *     - Preserves email trim+lowercase normalization, duplicate upsert updating
 *       `allow_edit`, owner-only grant/revoke, reader read-only, editor edit on
 *       non-system workflows, and system-item modification denial for ALL roles.
 *     - Online cross-user `allow_edit` explicitly returns
 *       `shared_delivery_unavailable` until shared server identity/storage is
 *       ready (never fakes remote read-only enforcement or email delivery).
 *     - Pack listing validates declared workflow members against installed
 *       skills, naming every missing Skill and never marking incomplete packs
 *       runnable. No pack executor is copied (DSH handles execution).
 */

import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const ONLINE_ALLOW_EDIT_ERROR = {
  available: false,
  code: 'shared_delivery_unavailable',
  reason: '当前本地单账户无收件人认证与共同服务端读面，在线 allow_edit 不可用；请通过独立 ZIP 副本或邮件草稿传递。',
  remoteReadOnlyEnforced: false,
}

export function normalizeEmail(email) {
  const norm = String(email ?? '').trim().toLowerCase()
  if (!norm || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(norm)) {
    throw shareError('share_email_invalid', 400)
  }
  return norm
}

function shareError(code, status = 400) {
  return Object.assign(new Error(code), { shareError: true, code, status })
}

/**
 * Transcribed from mike workflows.access.ts:resolveWorkflowAccess.
 * Returns { workflow, role, allowEdit, isOwner, isSystem } or null.
 */
export function resolveWorkflowAccess(db, workflowId, actorId, actorEmail) {
  const workflow = db.prepare('SELECT * FROM workflows WHERE workflow_id=?').get(workflowId)
  if (!workflow) return null
  const isSystem = Boolean(workflow.is_system)
  const normEmail = actorEmail ? String(actorEmail).trim().toLowerCase() : ''
  const isOwner = Boolean(
    (actorId && workflow.owner_id === actorId) ||
    (normEmail && workflow.owner_email && String(workflow.owner_email).trim().toLowerCase() === normEmail),
  )
  if (isOwner) {
    return {
      workflow,
      role: 'owner',
      allowEdit: !isSystem,
      isOwner: true,
      isSystem,
    }
  }
  if (!normEmail) return null
  const share = db.prepare('SELECT * FROM workflow_shares WHERE workflow_id=? AND email_normalized=?').get(workflowId, normEmail)
  if (!share) return null
  const canEdit = Boolean(share.allow_edit) && !isSystem && !share.is_system
  return {
    workflow,
    role: share.allow_edit ? 'editor' : 'reader',
    allowEdit: canEdit,
    isOwner: false,
    isSystem: isSystem || Boolean(share.is_system),
    share,
  }
}

function parseSimplePackYaml(text) {
  const meta = {
    id: '',
    title: '',
    description: '',
    license: '',
    version: '',
    practice: '',
    jurisdiction: '',
    sourcePath: '',
    workflows: [],
    requiresConnectors: [],
  }
  const lines = String(text || '').split(/\r?\n/)
  let section = ''
  for (const raw of lines) {
    const line = raw.trim()
    if (!line) continue
    if (line.startsWith('# source:')) {
      meta.sourcePath = line.slice('# source:'.length).trim()
      continue
    }
    if (line.startsWith('#')) continue
    if (line.startsWith('- ') && section === 'workflows') {
      const item = line.slice(2).trim().replace(/^["']|["']$/g, '')
      if (item) meta.workflows.push(item)
      continue
    }
    if (line.startsWith('- ') && section === 'connectors') {
      const item = line.slice(2).trim().replace(/^["']|["']$/g, '')
      if (item) meta.requiresConnectors.push(item)
      continue
    }
    const kv = /^([a-zA-Z0-9_$-]+)\s*:\s*(.*)$/.exec(line)
    if (!kv) continue
    const [, key, valRaw] = kv
    const val = valRaw.trim().replace(/^["']|["']$/g, '')
    if (key === 'workflows') { section = 'workflows'; continue }
    if (key === 'connectors' || key === 'requires_connectors') { section = 'connectors'; continue }
    section = ''
    if (key === 'id') meta.id = val
    else if (key === 'title') meta.title = val
    else if (key === 'description') meta.description = val
    else if (key === 'license') meta.license = val
    else if (key === 'version') meta.version = val
    else if (key === 'practice') meta.practice = val
    else if (key === 'jurisdiction') meta.jurisdiction = val
  }
  return meta
}

export function inspectWorkflowPacks({
  packsRoot,
  installedSkills = [],
  configuredConnectors = [],
  localOverrides = [],
}) {
  const installedSet = new Set(installedSkills)
  const connectorSet = new Set(configuredConnectors)
  const overrideSet = new Set(localOverrides)
  const packs = []

  const scanCategory = (categoryDir, category) => {
    if (!existsSync(categoryDir)) return
    for (const entry of readdirSync(categoryDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const packDir = join(categoryDir, entry.name)
      const yamlPath = join(packDir, 'pack.yaml')
      if (!existsSync(yamlPath)) continue
      const meta = parseSimplePackYaml(readFileSync(yamlPath, 'utf8'))
      const members = meta.workflows
      const installedMembers = members.filter(m => installedSet.has(m) || existsSync(join(packDir, m, 'SKILL.md')))
      const missingMembers = members.filter(m => !installedMembers.includes(m))
      const missingConnectors = meta.requiresConnectors.filter(c => !connectorSet.has(c))
      const id = meta.id || entry.name
      packs.push({
        id,
        dirName: entry.name,
        category,
        packPath: `${category}/${entry.name}/pack.yaml`,
        sourcePath: meta.sourcePath || `mike-workflows/${category}/${entry.name}/pack.yaml`,
        title: meta.title || entry.name,
        license: meta.license || 'UNKNOWN',
        version: meta.version || '',
        practice: meta.practice || '',
        jurisdiction: meta.jurisdiction || '',
        members,
        installedMembers,
        missingMembers,
        missingCount: missingMembers.length,
        runnable: missingMembers.length === 0,
        status: missingMembers.length === 0 ? 'complete' : 'missing_members',
        hasLocalOverride: overrideSet.has(id) || overrideSet.has(entry.name),
        originKind: (overrideSet.has(id) || overrideSet.has(entry.name)) ? 'local_modified' : 'upstream_original',
        connectorWarning: missingConnectors.length > 0
          ? `未配置远端连接器：${missingConnectors.join(', ')}（不会自动拉取 SaaS）`
          : '未配置远端 connector 时仅作为本地可选资产展示，不自动连接 SaaS。',
      })
    }
  }

  scanCategory(join(resolve(packsRoot), 'assistant-workflows'), 'assistant-workflows')
  scanCategory(join(resolve(packsRoot), 'tabular-review-workflows'), 'tabular-review-workflows')
  return packs
}

export function createWorkflowSharing({ dataDir }) {
  const dir = join(resolve(dataDir), 'modules')
  mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(join(dir, 'workflow-shares.sqlite'))
  db.exec(`
    CREATE TABLE IF NOT EXISTS workflows(
      workflow_id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      owner_email TEXT,
      is_system INTEGER NOT NULL DEFAULT 0,
      title TEXT NOT NULL DEFAULT '',
      revision INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workflow_shares(
      workflow_id TEXT NOT NULL,
      email_normalized TEXT NOT NULL,
      allow_edit INTEGER NOT NULL DEFAULT 0,
      is_system INTEGER NOT NULL DEFAULT 0,
      granted_by TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL,
      PRIMARY KEY(workflow_id, email_normalized)
    );
    CREATE TABLE IF NOT EXISTS workflow_share_audit(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      workflow_id TEXT NOT NULL,
      action TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      email_normalized TEXT,
      allow_edit INTEGER,
      delivery_mode TEXT,
      created_at TEXT NOT NULL
    );
  `)

  const nowIso = () => new Date().toISOString()

  function audit(workflowId, action, actorId, email = null, allowEdit = null, deliveryMode = 'local_acl') {
    db.prepare('INSERT INTO workflow_share_audit(workflow_id,action,actor_id,email_normalized,allow_edit,delivery_mode,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(workflowId, action, actorId || 'unknown', email, allowEdit === null ? null : (allowEdit ? 1 : 0), deliveryMode, nowIso())
  }

  function registerWorkflow({ workflowId, ownerId, ownerEmail = '', isSystem = false, title = '' }) {
    if (!workflowId || !ownerId) throw shareError('workflow_id_and_owner_required', 400)
    const normOwnerEmail = ownerEmail ? normalizeEmail(ownerEmail) : ''
    db.prepare(`INSERT INTO workflows(workflow_id,owner_id,owner_email,is_system,title,revision,updated_at)
      VALUES(?,?,?,?,?,1,?)
      ON CONFLICT(workflow_id) DO UPDATE SET title=excluded.title, is_system=excluded.is_system, updated_at=excluded.updated_at`)
      .run(workflowId, ownerId, normOwnerEmail, isSystem ? 1 : 0, title, nowIso())
    return db.prepare('SELECT * FROM workflows WHERE workflow_id=?').get(workflowId)
  }

  function requireOwner(workflowId, actorId, actorEmail) {
    const access = resolveWorkflowAccess(db, workflowId, actorId, actorEmail)
    if (!access) throw shareError('share_forbidden', 403)
    if (!access.isOwner) throw shareError('share_owner_required', 403)
    return access
  }

  function upsertShare({ workflowId, actorId, actorEmail = '', email, allowEdit = false, isSystem = false }) {
    const access = requireOwner(workflowId, actorId, actorEmail)
    const emailNorm = normalizeEmail(email)
    const ownerEmail = access.workflow.owner_email ? String(access.workflow.owner_email).trim().toLowerCase() : ''
    if (ownerEmail && emailNorm === ownerEmail) throw shareError('share_self_denied', 400)
    const existing = db.prepare('SELECT * FROM workflow_shares WHERE workflow_id=? AND email_normalized=?').get(workflowId, emailNorm)
    if (existing && (existing.is_system || access.isSystem)) {
      throw shareError('workflow_system_readonly', 403)
    }
    const stamp = nowIso()
    if (existing) {
      db.prepare('UPDATE workflow_shares SET allow_edit=?, revision=revision+1, granted_by=?, updated_at=? WHERE workflow_id=? AND email_normalized=?')
        .run(allowEdit ? 1 : 0, actorId, stamp, workflowId, emailNorm)
    } else {
      db.prepare('INSERT INTO workflow_shares(workflow_id,email_normalized,allow_edit,is_system,granted_by,revision,updated_at) VALUES(?,?,?,?,?,1,?)')
        .run(workflowId, emailNorm, allowEdit ? 1 : 0, (isSystem || access.isSystem) ? 1 : 0, actorId, stamp)
    }
    audit(workflowId, existing ? 'upsert_update' : 'upsert_create', actorId, emailNorm, Boolean(allowEdit))
    const row = db.prepare('SELECT * FROM workflow_shares WHERE workflow_id=? AND email_normalized=?').get(workflowId, emailNorm)
    return {
      share: {
        workflow_id: row.workflow_id,
        email_normalized: row.email_normalized,
        allow_edit: Boolean(row.allow_edit),
        is_system: Boolean(row.is_system),
        granted_by: row.granted_by,
        revision: row.revision,
        updated_at: row.updated_at,
      },
      emailSent: false,
      deliveryStatus: 'not_sent_local_acl_only',
      onlineAllowEdit: ONLINE_ALLOW_EDIT_ERROR,
    }
  }

  function readShares({ workflowId, actorId, actorEmail = '' }) {
    const access = resolveWorkflowAccess(db, workflowId, actorId, actorEmail)
    if (!access) throw shareError('share_not_found', 404)
    const rows = db.prepare('SELECT * FROM workflow_shares WHERE workflow_id=? ORDER BY email_normalized ASC').all(workflowId)
    return {
      workflowId,
      role: access.role,
      allowEdit: access.allowEdit,
      isSystem: access.isSystem,
      onlineAllowEdit: ONLINE_ALLOW_EDIT_ERROR,
      shares: rows.map(r => ({
        workflow_id: r.workflow_id,
        email_normalized: r.email_normalized,
        allow_edit: Boolean(r.allow_edit),
        is_system: Boolean(r.is_system),
        granted_by: r.granted_by,
        revision: r.revision,
        updated_at: r.updated_at,
      })),
    }
  }

  function updateShare({ workflowId, actorId, actorEmail = '', email, allowEdit }) {
    const access = requireOwner(workflowId, actorId, actorEmail)
    const emailNorm = normalizeEmail(email)
    const existing = db.prepare('SELECT * FROM workflow_shares WHERE workflow_id=? AND email_normalized=?').get(workflowId, emailNorm)
    if (!existing) throw shareError('share_not_found', 404)
    if (existing.is_system || access.isSystem) throw shareError('workflow_system_readonly', 403)
    db.prepare('UPDATE workflow_shares SET allow_edit=?, revision=revision+1, updated_at=? WHERE workflow_id=? AND email_normalized=?')
      .run(allowEdit ? 1 : 0, nowIso(), workflowId, emailNorm)
    audit(workflowId, 'update', actorId, emailNorm, Boolean(allowEdit))
    const row = db.prepare('SELECT * FROM workflow_shares WHERE workflow_id=? AND email_normalized=?').get(workflowId, emailNorm)
    return {
      share: {
        workflow_id: row.workflow_id,
        email_normalized: row.email_normalized,
        allow_edit: Boolean(row.allow_edit),
        is_system: Boolean(row.is_system),
        granted_by: row.granted_by,
        revision: row.revision,
        updated_at: row.updated_at,
      },
      onlineAllowEdit: ONLINE_ALLOW_EDIT_ERROR,
    }
  }

  function revokeShare({ workflowId, actorId, actorEmail = '', email }) {
    const access = requireOwner(workflowId, actorId, actorEmail)
    if (access.isSystem) throw shareError('workflow_system_readonly', 403)
    const emailNorm = normalizeEmail(email)
    const removed = db.prepare('DELETE FROM workflow_shares WHERE workflow_id=? AND email_normalized=?').run(workflowId, emailNorm)
    if (!removed.changes) throw shareError('share_not_found', 404)
    audit(workflowId, 'revoke', actorId, emailNorm, null)
    return { revoked: true, workflowId, email_normalized: emailNorm }
  }

  function patchWorkflow({ workflowId, actorId, actorEmail = '', title }) {
    const access = resolveWorkflowAccess(db, workflowId, actorId, actorEmail)
    if (!access) throw shareError('share_not_found', 404)
    if (access.isSystem) throw shareError('workflow_system_readonly', 403)
    if (!access.allowEdit) throw shareError('share_readonly', 403)
    db.prepare('UPDATE workflows SET title=?, revision=revision+1, updated_at=? WHERE workflow_id=?')
      .run(String(title ?? access.workflow.title), nowIso(), workflowId)
    audit(workflowId, 'patch_workflow', actorId, actorEmail || null, true)
    return db.prepare('SELECT * FROM workflows WHERE workflow_id=?').get(workflowId)
  }

  function describeCopyDelivery({ workflowId, actorId = 'local', email = null, draftCreated = false }) {
    audit(workflowId, 'copy_delivery', actorId, email ? normalizeEmail(email) : null, false, draftCreated ? 'mail_draft_copy' : 'zip_copy')
    return {
      workflowId,
      independentCopy: true,
      remoteReadOnlyEnforced: false,
      emailSent: false,
      draftCreated: Boolean(draftCreated),
      deliveryNote: '对方获得的是独立副本，未强制远端只读，且未发送邮件。',
      onlineAllowEdit: ONLINE_ALLOW_EDIT_ERROR,
    }
  }

  return {
    db,
    registerWorkflow,
    upsertShare,
    readShares,
    updateShare,
    revokeShare,
    patchWorkflow,
    describeCopyDelivery,
    onlineAllowEditStatus: () => ONLINE_ALLOW_EDIT_ERROR,
    listAudit: workflowId => db.prepare('SELECT * FROM workflow_share_audit WHERE workflow_id=? ORDER BY id ASC').all(workflowId),
    close() { db.close() },
  }
}
