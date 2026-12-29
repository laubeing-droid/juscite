/** ClientsBookStore SQLite store for clients & vendor contacts (from registry.js). */
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { NamedApiError } from '../shared.js'
import { CLIENT_PROFILE_FIELDS, clampLimit, rowToClient } from './helpers.js'

export class ClientsBookStore {
  constructor(dbPath) {
    mkdirSync(dirname(dbPath), { recursive: true })
    this.db = new DatabaseSync(dbPath)
    this.db.exec('PRAGMA journal_mode = WAL')
    this.db.exec('PRAGMA synchronous = NORMAL')
    this.db.exec('PRAGMA busy_timeout = 5000')
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS client (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        contact TEXT,
        note TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `)
    const columns=new Set(this.db.prepare('PRAGMA table_info(client)').all().map(row=>row.name))
    if(!columns.has('profile_json'))this.db.exec("ALTER TABLE client ADD COLUMN profile_json TEXT NOT NULL DEFAULT '{}'")
    if(!columns.has('revision'))this.db.exec('ALTER TABLE client ADD COLUMN revision INTEGER NOT NULL DEFAULT 1')
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS vendor_contacts (
        id TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL DEFAULT '',
        name TEXT NOT NULL,
        position TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        revision INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_vendor_contacts_client ON vendor_contacts(client_id);
    `)
  }

  create(input) {
    const now = Date.now()
    const id = `client_${randomUUID()}`
    this.db
      .prepare('INSERT INTO client (id, name, contact, note, profile_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.name, input.contact ?? null, input.note ?? null, JSON.stringify(input.profile || {}), now, now)
    return this.get(id)
  }

  get(id) {
    const r = this.db.prepare('SELECT * FROM client WHERE id = ?').get(id)
    return r ? rowToClient(r) : undefined
  }

  list(opts = {}) {
    const limit = clampLimit(opts.limit, 100)
    const rows = this.db.prepare('SELECT * FROM client ORDER BY created_at DESC, id LIMIT ?').all(limit)
    return rows.map(rowToClient)
  }

  names() {
    return this.db.prepare('SELECT name FROM client ORDER BY id').all().map(row => row.name)
  }

  update(id, patch, expectedRevision) {
    const cur = this.get(id)
    if (!cur) return undefined
    if(expectedRevision!==undefined&&(!Number.isSafeInteger(expectedRevision)||expectedRevision<1))throw new NamedApiError('validation_error','修改档案版本号无效')
    if(expectedRevision!==undefined&&cur.revision!==expectedRevision)throw new NamedApiError('revision_conflict','当事人档案已被另一窗口修改，请刷新核对',409)
    const mergedProfile = { ...(cur.profile || {}), ...(patch.profile || {}) }
    if (patch.profile?.meta && typeof patch.profile.meta === 'object') {
      mergedProfile.meta = { ...(cur.profile?.meta || {}), ...patch.profile.meta }
    }
    this.db
      .prepare('UPDATE client SET name = ?, contact = ?, note = ?, profile_json = ?, revision=revision+1, updated_at = ? WHERE id = ?')
      .run(patch.name ?? cur.name, patch.contact !== undefined ? patch.contact : cur.contact, patch.note !== undefined ? patch.note : cur.note, JSON.stringify(mergedProfile), Date.now(), id)
    return this.get(id)
  }

  /** P12-W11 (A0352): 按单一 clientId 读取已填公司档案事实（不按同名跨主体复用）。 */
  getFacts(id) {
    const row = this.get(id)
    if (!row) return undefined
    const profile = row.profile || {}
    const filledKeys = []
    const missingKeys = []
    for (const field of CLIENT_PROFILE_FIELDS) {
      const val = profile[field.key]
      if (typeof val === 'string' && val.trim() !== '') filledKeys.push(field.key)
      else missingKeys.push(field.key)
    }
    return {
      clientId: row.id,
      name: row.name,
      revision: row.revision,
      profile,
      meta: profile.meta || {},
      filledKeys,
      missingKeys,
      authority_status: 'UNKNOWN',
    }
  }

  /** P12-W11 (A0468): 供应商列表（复用 client 档案，profile.category==='supplier' 或 supplier==='supplier'）。 */
  listVendors(opts = {}) {
    const rows = this.list({ limit: opts.limit ?? 500 })
    return rows.filter((c) => c.profile?.category === 'supplier' || c.profile?.supplier === 'supplier')
  }

  addVendorContact(clientId, input = {}) {
    const owner = this.get(clientId)
    if (!owner) throw new NamedApiError('not_found', `供应商主体不存在: ${clientId}`, 404)
    const name = String(input.name ?? '').trim()
    if (!name) throw new NamedApiError('validation_error', '联系人姓名必填', 400)
    const email = String(input.email ?? '').trim()
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      throw new NamedApiError('validation_error', '电子邮箱格式无效', 400)
    }
    const workspaceId = String(input.workspaceId ?? '').trim()
    const ownerWs = String(owner.profile?.workspaceId ?? '').trim()
    if (ownerWs && workspaceId && ownerWs !== workspaceId) {
      throw new NamedApiError('cross_workspace_forbidden', '禁止跨 workspace 挂接供应商联系人', 403)
    }
    const id = `vc_${randomUUID()}`
    const now = Date.now()
    this.db.prepare(
      'INSERT INTO vendor_contacts (id, client_id, workspace_id, name, position, email, phone, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)',
    ).run(id, owner.id, workspaceId || ownerWs, name, String(input.position ?? '').trim(), email, String(input.phone ?? '').trim(), now, now)
    return this.db.prepare('SELECT * FROM vendor_contacts WHERE id = ?').get(id)
  }

  listVendorContacts(clientId) {
    return this.db.prepare('SELECT * FROM vendor_contacts WHERE client_id = ? ORDER BY created_at ASC, id ASC').all(String(clientId ?? ''))
  }

  updateVendorContact(contactId, patch = {}, expectedRevision) {
    const cur = this.db.prepare('SELECT * FROM vendor_contacts WHERE id = ?').get(String(contactId ?? ''))
    if (!cur) throw new NamedApiError('not_found', `供应商联系人不存在: ${contactId}`, 404)
    if (patch.clientId && patch.clientId !== cur.client_id) {
      throw new NamedApiError('cross_subject_forbidden', '禁止跨主体修改联系人', 403)
    }
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1 || Number(cur.revision) !== expectedRevision) {
      throw new NamedApiError('revision_conflict', '联系人版本冲突', 409)
    }
    const email = patch.email !== undefined ? String(patch.email).trim() : cur.email
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      throw new NamedApiError('validation_error', '电子邮箱格式无效', 400)
    }
    this.db.prepare(
      'UPDATE vendor_contacts SET name = ?, position = ?, email = ?, phone = ?, revision = revision + 1, updated_at = ? WHERE id = ?',
    ).run(
      patch.name !== undefined ? String(patch.name).trim() : cur.name,
      patch.position !== undefined ? String(patch.position).trim() : cur.position,
      email,
      patch.phone !== undefined ? String(patch.phone).trim() : cur.phone,
      Date.now(),
      cur.id,
    )
    return this.db.prepare('SELECT * FROM vendor_contacts WHERE id = ?').get(cur.id)
  }

  deleteVendorContact(contactId) {
    const info = this.db.prepare('DELETE FROM vendor_contacts WHERE id = ?').run(String(contactId ?? ''))
    return { deleted: info.changes > 0, id: String(contactId ?? '') }
  }

  delete(id) {
    this.db.prepare('DELETE FROM client WHERE id = ?').run(id)
  }

  count() {
    return Number(this.db.prepare('SELECT COUNT(*) AS n FROM client').get().n)
  }

  close() {
    try { this.db.close() } catch { /* disposable */ }
  }
}
