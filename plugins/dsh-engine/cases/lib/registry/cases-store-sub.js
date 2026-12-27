/** Sub-entity methods for CasesRegistryStore (parties, stages, manifests, notes, AI requests, detail, dirs, audit). */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { NamedApiError } from '../shared.js'
import { legacyTextToJson } from '../../upstream/case-notes-engine/shared/noteProjection.shared.js'
import { ROLES, buildConflictQueries } from './conflict-rules.js'
import {
  CASE_DIR_SUBDIRS, assertSafeCaseId, canonicalJson, clampLimit, ensureCaseMeta,
  rowToAiRequest, rowToConflict, rowToParty, rowToStage, validateManifestSources,
} from './helpers.js'
import { scopedAudit } from './analysis-read.js'

const noteSpaceLegacyTextToJson = (text) => legacyTextToJson(text)

class CasesStoreSubMixin {
  addParty(input) {
    const now = Date.now()
    const id = `party_${randomUUID()}`
    this.db
      .prepare('INSERT INTO case_parties (id, case_id, name, role, client_name, client_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.caseId, input.name, input.role, input.clientName ?? null, input.clientId || '', now)
    return this.getParty(id)
  }

  getParty(id) {
    const r = this.db.prepare('SELECT * FROM case_parties WHERE id = ?').get(id)
    return r ? rowToParty(r) : undefined
  }

  listParties(caseId) {
    const rows = this.db.prepare('SELECT * FROM case_parties WHERE case_id = ? ORDER BY created_at ASC, id').all(caseId)
    return rows.map(rowToParty)
  }

  removeParty(caseId, partyId) {
    const cur = this.getParty(partyId)
    if (!cur || cur.caseId !== caseId) return false
    this.db.prepare('DELETE FROM case_parties WHERE id = ?').run(partyId)
    return true
  }

  /** P13-W17 K0172 当事人编辑：按 caseId+partyId 局部改姓名/角色/关联客户 ID（不删再加）；
   * patch 未提供的字段传 null → COALESCE 保原值。自由录入不强制建客户、不用姓名冒充 ID。 */
  updateParty(caseId, partyId, patch) {
    const cur = this.getParty(partyId)
    if (!cur || cur.caseId !== caseId) throw new NamedApiError('not_found', '当事人不存在或不属于该案件', 404)
    if (patch.name !== undefined && (typeof patch.name !== 'string' || !patch.name.trim())) {
      throw new NamedApiError('validation_error', '当事人姓名须为非空文本')
    }
    if (patch.role !== undefined && !ROLES.includes(patch.role)) throw new NamedApiError('validation_error', '当事人角色无效')
    if (patch.clientId !== undefined && typeof patch.clientId !== 'string') {
      throw new NamedApiError('validation_error', '当事人关联客户 ID 须为文本')
    }
    this.db
      .prepare('UPDATE case_parties SET name = COALESCE(?, name), role = COALESCE(?, role), client_id = COALESCE(?, client_id) WHERE id = ? AND case_id = ?')
      .run(patch.name ?? null, patch.role ?? null, patch.clientId ?? null, partyId, caseId)
    this.appendAudit('case.party.update', partyId, {
      caseId,
      before: { name: cur.name, role: cur.role, clientId: cur.clientId || '' },
      after: {
        name: patch.name !== undefined ? patch.name : cur.name,
        role: patch.role !== undefined ? patch.role : cur.role,
        clientId: patch.clientId !== undefined ? patch.clientId : (cur.clientId || ''),
      },
    })
    return this.getParty(partyId)
  }

  // ---- M02 阶段 ----

  addStage(input) {
    const now = Date.now()
    const id = `stage_${randomUUID()}`
    this.db
      .prepare('INSERT INTO case_stage_events (id, case_id, name, status, due_date, completed_at, created_at,position) VALUES (?, ?, ?, ?, ?, NULL, ?,?)')
      .run(id, input.caseId, input.name, 'open', input.dueDate ?? null, now,Number(this.db.prepare('SELECT COALESCE(MAX(position),0)+1 n FROM case_stage_events WHERE case_id=?').get(input.caseId).n))
    return this.getStage(id)
  }

  getStage(id) {
    const r = this.db.prepare('SELECT * FROM case_stage_events WHERE id = ?').get(id)
    return r ? rowToStage(r) : undefined
  }

  listStages(caseId) {
    const rows = this.db.prepare('SELECT * FROM case_stage_events WHERE case_id = ? ORDER BY position ASC,created_at ASC,id').all(caseId)
    return rows.map(rowToStage)
  }

  /** stage:complete：单向 open → done（harness 单向推进口径，同 tasks-board）。 */
  completeStage(id) {
    const cur = this.getStage(id)
    if (!cur) return { notFound: true }
    if (cur.status === 'done') return { conflict: true }
    this.db.prepare("UPDATE case_stage_events SET status = 'done', completed_at = ? WHERE id = ?").run(Date.now(), id)
    return { stage: this.getStage(id) }
  }

  setStageDate(id, dueDate) {
    const cur = this.getStage(id)
    if (!cur) return undefined
    this.db.prepare('UPDATE case_stage_events SET due_date = ? WHERE id = ?').run(dueDate, id)
    return this.getStage(id)
  }

  // ---- 批5-02 W5 案件准入 manifest ----

  /** 建立在案 manifest（同案重建 = 原子替换，UNIQUE(case_id) 幂等覆盖；hash 自密封）。 */
  setManifest(caseId, sources) {
    const validated = validateManifestSources(sources)
    const seed = {
      schemaVersion: '1.0',
      caseId,
      sources: [...validated].sort(
        (a, b) => (a.sha256 < b.sha256 ? -1 : a.sha256 > b.sha256 ? 1 : a.name < b.name ? -1 : 1),
      ),
    }
    const manifestId = `materials-${createHash('sha256').update(canonicalJson(seed), 'utf8').digest('hex').slice(0, 24)}`
    const withoutHash = { manifestId, ...seed }
    const manifestHash = createHash('sha256').update(canonicalJson(withoutHash), 'utf8').digest('hex')
    const now = Date.now()
    this.db
      .prepare(
        `INSERT INTO case_material_manifests (id, case_id, manifest_json, manifest_hash, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(case_id) DO UPDATE SET
           id = excluded.id, manifest_json = excluded.manifest_json,
           manifest_hash = excluded.manifest_hash, created_at = excluded.created_at`,
      )
      .run(manifestId, caseId, canonicalJson(withoutHash), manifestHash, now)
    return { ...withoutHash, sources: seed.sources, manifestHash, createdAt: now }
  }

  /** 取当前在案 manifest（hash 自密封重算校验；不符 = 500 具名）。 */
  getManifest(caseId) {
    const row = this.db.prepare('SELECT * FROM case_material_manifests WHERE case_id = ?').get(caseId)
    if (!row) {
      throw new NamedApiError('not_found', `material manifest not on file for case: ${caseId}`, 404)
    }
    const parsed = JSON.parse(row.manifest_json)
    const recomputed = createHash('sha256')
      .update(canonicalJson({
        manifestId: parsed.manifestId,
        schemaVersion: parsed.schemaVersion,
        caseId: parsed.caseId,
        sources: [...parsed.sources].sort(
          (a, b) => (a.sha256 < b.sha256 ? -1 : a.sha256 > b.sha256 ? 1 : a.name < b.name ? -1 : 1),
        ),
      }), 'utf8')
      .digest('hex')
    if (recomputed !== row.manifest_hash || parsed.manifestId !== row.id) {
      throw new NamedApiError('internal_error', `delivery_check/manifest_hash_mismatch: material manifest self-seal broken for case ${caseId} (row tampered?)`, 500)
    }
    return {
      manifestId: parsed.manifestId,
      caseId: parsed.caseId,
      schemaVersion: parsed.schemaVersion,
      sources: parsed.sources,
      manifestHash: row.manifest_hash,
      createdAt: row.created_at,
    }
  }

  /** 准入门引用校验（缺省放行——声明引用才校验；在案+绑定本案+hash 三态全过才放行）。 */
  verifyManifestRef(caseId, ref) {
    if (ref === undefined || ref === null) return
    if (typeof ref !== 'string' || !ref.trim()) {
      throw new NamedApiError('validation_error', 'materialsManifestRef must be a non-empty string (manifest id)')
    }
    const row = this.db.prepare('SELECT * FROM case_material_manifests WHERE id = ?').get(ref)
    if (!row) {
      throw new NamedApiError('validation_error', `materialsManifestRef not on file: ${ref}`)
    }
    if (row.case_id !== caseId) {
      throw new NamedApiError('validation_error', `materialsManifestRef ${ref} belongs to case ${row.case_id}, not ${caseId}`)
    }
    this.getManifest(caseId) // hash 自密封重算（失守 → 500 manifest_hash_mismatch）
  }

  // ---- M02 笔记 ----

  // P07-W01：notes 主档挂载后（registry.cases.notesStore），旧入口读同新主档，
  // 返回形状不变（{id, caseId, body, createdAt}）；content_json 主稿、body 取投影。
  // 未挂载（旧库/测试桩）时保持原 case_notes 直写行为。
  addNote(input) {
    const now = Date.now()
    if (this.notesStore) {
      const notebookId = this.notesStore.onCaseCreated
        ? this.notesStore.onCaseCreated(input.caseId, this.get(input.caseId)?.title ?? '')
        : `nb_${input.caseId}`
      const created = this.notesStore.createNote({
        notebookId,
        title: String(input.body ?? '').split(/\r?\n/)[0].slice(0, 100),
        contentJson: noteSpaceLegacyTextToJson(input.body ?? ''),
      })
      return { id: created.id, caseId: input.caseId, body: created.content, createdAt: created.createdAt }
    }
    const id = `note_${randomUUID()}`
    this.db.prepare('INSERT INTO case_notes (id, case_id, body, created_at) VALUES (?, ?, ?, ?)').run(id, input.caseId, input.body, now)
    return { id, caseId: input.caseId, body: input.body, createdAt: now }
  }

  listNotes(caseId) {
    if (this.notesStore) {
      const notebookId = `nb_${caseId}`
      if (!this.db.prepare('SELECT id FROM notebooks WHERE id = ?').get(notebookId)) {
        if (!this.db.prepare('SELECT id FROM cases WHERE id = ?').get(caseId)) return []
        this.notesStore.onCaseCreated?.(caseId, this.get(caseId)?.title ?? '')
      }
      // 旧入口形状（{id, caseId, body, createdAt}）按 created_at ASC（原语义），
      // body 读新主档全文投影（content_json 主稿的 serializer 产物）
      return this.db
        .prepare('SELECT id, content, created_at FROM notes WHERE notebook_id = ? ORDER BY created_at ASC, id')
        .all(notebookId)
        .map((row) => ({ id: row.id, caseId, body: row.content ?? '', createdAt: row.created_at }))
    }
    const rows = this.db.prepare('SELECT * FROM case_notes WHERE case_id = ? ORDER BY created_at ASC, id').all(caseId)
    return rows.map((r) => ({ id: r.id, caseId: r.case_id, body: r.body, createdAt: r.created_at }))
  }

  getConflict(id) {
    if(this.access&&!this.access.ownsCheck(id))return undefined
    const r = this.db.prepare('SELECT * FROM conflict_checks WHERE id = ?').get(id)
    return r ? (this.access?.clip(rowToConflict(r))??rowToConflict(r)) : undefined
  }

  listConflicts(opts = {}) {
    const limit = clampLimit(opts.limit, 200)
    const rows = opts.status
      ? this.db.prepare('SELECT * FROM conflict_checks WHERE status = ? ORDER BY created_at DESC, id LIMIT ?').all(opts.status, limit)
      : this.db.prepare('SELECT * FROM conflict_checks ORDER BY created_at DESC, id LIMIT ?').all(limit)
    return rows.filter(row=>!this.access||this.access.ownsCheck(row.id)).map(row=>this.access?this.access.clip(rowToConflict(row)):rowToConflict(row))
  }

  listConflictRowsRaw(caseId) {
    const rows = this.db.prepare('SELECT * FROM conflict_checks WHERE hit_case_id = ? ORDER BY created_at ASC, id').all(caseId)
    return rows.filter(row=>!this.access||this.access.ownsCheck(row.id)).map(row=>this.access?this.access.clip(rowToConflict(row)):rowToConflict(row))
  }

  scanFolder(folderPath,opts) {
    return this.folderPlan(folderPath,opts,'import').plan
  }

  importFromFolder(folderPath,auditAppend,opts={}) {
    const plan=this.scanFolder(folderPath,opts)
    if(!plan.count&&!plan.caseId)throw new NamedApiError('validation_error','文件夹中未找到可解析的文档（支持 pdf/doc/docx/xls/xlsx/txt）',400,{...plan,ok:false})
    // P07-W02（主审改口 2026-12-14）：显式计划票重放保留请求的 caseId/previousToken，
    // 不把续扫新游标（plan.previousToken=last.token）冒充成旧票的前序。
    const {caseId:_planCase,previousToken:_planPrev,...restPlan}=plan
    const result=this.commitImport({...restPlan,planToken:opts.planToken??plan.planToken,
      ...(opts.caseId!==undefined?{caseId:opts.caseId}:{}),...(opts.previousToken!==undefined?{previousToken:opts.previousToken}:{})},'import',auditAppend)
    return {...result,case:this.get(result.caseId)}
  }

  createFromFolder(folderPath, opts={}, auditAppend) {
    const plan=this.importPlan(folderPath,opts)
    const {caseId:_planCase,previousToken:_planPrev,...restPlan}=plan
    const result=this.commitImport({...restPlan,planToken:opts.planToken??plan.planToken,owner:opts.owner,
      ...(opts.caseId!==undefined?{caseId:opts.caseId}:{}),...(opts.previousToken!==undefined?{previousToken:opts.previousToken}:{})},'create',auditAppend)
    return {...result,case:this.get(result.caseId),import:result.files.length?{files:result.files,warnings:result.warnings}:null}
  }

  // ---- B4 后续·内核 3 通道数据面（执行面具名 501 fail-closed）----

  createAiRequest(kind, input = {}) {
    const now = Date.now()
    const id = `aireq_${randomUUID()}`
    this.db
      .prepare('INSERT INTO case_ai_requests (id, kind, case_id, target_path, status, error_code, result, created_at, updated_at) VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?)')
      .run(id, kind, input.caseId ?? null, input.targetPath ?? null, 'pending', now, now)
    return this.getAiRequest(id)
  }

  markAiRequestBridgeMissing(id) {
    this.db
      .prepare("UPDATE case_ai_requests SET status = 'bridge_missing', error_code = 'ai_bridge_not_wired', updated_at = ? WHERE id = ?")
      .run(Date.now(), id)
    return this.getAiRequest(id)
  }

  getAiRequest(id) {
    const r = this.db.prepare('SELECT * FROM case_ai_requests WHERE id = ?').get(id)
    return r ? rowToAiRequest(r) : undefined
  }

  listAiRequests(opts = {}) {
    const limit = clampLimit(opts.limit, 200)
    const where = ["kind IN ('autoFill','analyzeImportFolder','recognizeContract')"]
    const params = []
    if (opts.kind) { where.push('kind = ?'); params.push(opts.kind) }
    if (opts.caseId) { where.push('case_id = ?'); params.push(opts.caseId) }
    const sql = `SELECT * FROM case_ai_requests ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, id LIMIT ?`
    const rows = this.db.prepare(sql).all(...params, limit)
    return rows.map(rowToAiRequest)
  }

  // ---- detail 聚合（M01 cases:detail）----

  detail(id, hooks) {
    const c = this.get(id)
    if (!c) throw new NamedApiError('not_found', `case not found: ${id}`, 404)
    return {
      case: c,
      parties: this.listParties(id),
      stages: this.listStages(id),
      notes: this.listNotes(id),
      conflicts: this.listConflictRowsRaw(id),
      client: hooks.clientOfCase?.(id) ?? null,
      tasks: hooks.tasksByCase?.(id) ?? [],
      schedule: hooks.scheduleByCase?.(id) ?? [],
      evidence: hooks.evidenceByCase?.(id) ?? [],
      aiArtifacts: [],
      redactionSources: [],
      pendingModules: hooks.pendingModules ?? ['juscite.documents(M04)', 'schedule caseId 维度', 'ai_artifacts', 'redaction_source'],
    }
  }

  // ---- 案件文件区 ----

  caseDir(id) {
    try {
      const row = this.db.prepare('SELECT recovery_dir FROM cases WHERE id = ?').get(id)
      if (row?.recovery_dir) return String(row.recovery_dir)
    } catch {}
    if (!this.caseRoot) return null
    return join(this.caseRoot, id)
  }

  ensureCaseDir(id) {
    const dir = this.caseDir(id)
    if (!dir) return null
    for (const sub of CASE_DIR_SUBDIRS) {
      mkdirSync(join(dir, sub), { recursive: true })
    }
    // P03-W13（A0587）：目录就位后首次生成 case.yaml/AGENTS.md（已有文件不覆盖
    // 手工内容）；返回对象带两份元数据路径（caseYamlPath/agentsMdPath）。
    const row = this.get(id)
    const meta = ensureCaseMeta(dir, { id, title: row?.title ?? '', caseNo: row?.caseNo ?? '', party: row?.party ?? '', owner: row?.owner ?? '', stage: row?.stage ?? '' })
    return { caseYamlPath: meta.caseYamlPath, agentsMdPath: meta.agentsMdPath }
  }

  removeCaseDir(id) {
    const dir = this.caseDir(id)
    if (!dir || !existsSync(dir)) return
    rmSync(dir, { recursive: true, force: true })
  }

  /** 插件域审计账（cases 域三事件：case.importFolder/case.create/case.manifest.set）。 */
  appendAudit(kind, subject, payload) {
    const id = `aud_${randomUUID()}`
    this.db
      .prepare('INSERT INTO audit_events (id, kind, subject, payload_json, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, kind, subject ?? null, payload === undefined ? null : JSON.stringify(payload), Date.now())
    const actor=this.access?.state()?.actor
    if(actor?.principalId)this.db.prepare('INSERT INTO case_audit_actors VALUES(?,?)').run(id,actor.principalId)
    return id
  }

  listAudit(opts = {}) {
    if(opts.caseId)return scopedAudit(this.db,opts)
    const limit = clampLimit(opts.limit, 200)
    const rows = opts.kind
      ? this.db.prepare('SELECT * FROM audit_events WHERE kind = ? ORDER BY created_at DESC, id LIMIT ?').all(opts.kind, limit)
      : this.db.prepare('SELECT * FROM audit_events ORDER BY created_at DESC, id LIMIT ?').all(limit)
    return rows.map((r) => ({
      id: r.id, kind: r.kind, subject: r.subject,
      payload: r.payload_json ? JSON.parse(r.payload_json) : null, createdAt: r.created_at,
    }))
  }

  close() {
    try { this.db.close() } catch { /* disposable */ }
  }
}
export function attachSubMethods(cls) {
  for (const key of Object.getOwnPropertyNames(CasesStoreSubMixin.prototype)) {
    if (key !== 'constructor') cls.prototype[key] = CasesStoreSubMixin.prototype[key]
  }
}
