/**
 * 案件绑定问答与技能产出版本链（P12-W51 / A0605 / A0610）。
 *
 * 来源：
 *   - doc-heuristics `out/main/index.js`（caseId/selectedFileIds/历史清理映射现 thread ID）
 *   - doc-heuristics `@doc-heuristics/db-schema/dist/sqlite/skill-outputs.js`（三链表结构：派生/替代/再生成）
 * 许可：无许可文件（未授予复制权，如实登记于 `PROVENANCE.md`，对外发布前待法务核查）。
 */
import { randomUUID } from 'node:crypto'

const err = (code, message, status = 400) => Object.assign(new Error(message), { code, status })

export function ensureCaseQaSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS case_qa_threads (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      selected_refs_json TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(case_id, thread_id)
    );
    CREATE INDEX IF NOT EXISTS idx_case_qa_threads_case ON case_qa_threads(case_id);
    CREATE TABLE IF NOT EXISTS skill_outputs (
      id TEXT PRIMARY KEY,
      case_id TEXT NOT NULL,
      skill_name TEXT NOT NULL,
      skill_version TEXT NOT NULL DEFAULT '1.0.0',
      chain_kind TEXT NOT NULL CHECK(chain_kind IN('root','derivation','replacement','regeneration')),
      parent_id TEXT,
      doc_id TEXT NOT NULL,
      doc_revision INTEGER NOT NULL DEFAULT 1,
      source_refs_json TEXT NOT NULL DEFAULT '[]',
      depth INTEGER NOT NULL DEFAULT 0,
      confirm_state TEXT NOT NULL DEFAULT 'pending',
      superseded INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_skill_outputs_case ON skill_outputs(case_id, created_at);
  `)
}

export function bindCaseThread(db, caseId, threadId, selectedRefs = []) {
  ensureCaseQaSchema(db)
  const cid = String(caseId || '').trim()
  const tid = String(threadId || '').trim()
  if (!cid || !tid) throw err('invalid_binding', '缺少 caseId 或 threadId', 400)
  const refs = Array.isArray(selectedRefs) ? selectedRefs : []
  const now = Date.now()
  const existing = db.prepare('SELECT id FROM case_qa_threads WHERE case_id = ? AND thread_id = ?').get(cid, tid)
  if (existing) {
    db.prepare('UPDATE case_qa_threads SET selected_refs_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(refs), now, existing.id)
    return { ok: true, id: existing.id, caseId: cid, threadId: tid, selectedRefs: refs, updated: true }
  }
  const id = `ct_${randomUUID().slice(0, 12)}`
  db.prepare('INSERT INTO case_qa_threads (id, case_id, thread_id, selected_refs_json, created_at, updated_at) VALUES (?,?,?,?,?,?)')
    .run(id, cid, tid, JSON.stringify(refs), now, now)
  return { ok: true, id, caseId: cid, threadId: tid, selectedRefs: refs, updated: false }
}

export function clearCaseThread(db, caseId, threadId = '') {
  ensureCaseQaSchema(db)
  const cid = String(caseId || '').trim()
  if (!cid) throw err('case_id_required', '缺少 caseId', 400)
  const tid = String(threadId || '').trim()
  const info = tid
    ? db.prepare('DELETE FROM case_qa_threads WHERE case_id = ? AND thread_id = ?').run(cid, tid)
    : db.prepare('DELETE FROM case_qa_threads WHERE case_id = ?').run(cid)
  return { ok: true, caseId: cid, cleared: Number(info.changes) }
}

export function listCaseThreads(db, caseId) {
  ensureCaseQaSchema(db)
  const rows = db.prepare('SELECT * FROM case_qa_threads WHERE case_id = ? ORDER BY updated_at DESC').all(String(caseId || '').trim())
  return rows.map((r) => ({
    id: r.id,
    caseId: r.case_id,
    threadId: r.thread_id,
    selectedRefs: (() => { try { return JSON.parse(r.selected_refs_json || '[]') } catch { return [] } })(),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }))
}

function wouldCreateCycle(db, nodeId, candidateParentId) {
  const visited = new Set(nodeId ? [nodeId] : [])
  let cur = candidateParentId
  while (cur) {
    if (visited.has(cur)) return true
    visited.add(cur)
    const row = db.prepare('SELECT parent_id FROM skill_outputs WHERE id = ?').get(cur)
    cur = row?.parent_id ?? null
  }
  return false
}

export function recordSkillOutput(db, input = {}) {
  ensureCaseQaSchema(db)
  const id = String(input.id || `so_${randomUUID().slice(0, 12)}`).trim()
  const caseId = String(input.caseId || input.case_id || '').trim()
  const skillName = String(input.skillName || input.skill_name || '').trim()
  const skillVersion = String(input.skillVersion || input.skill_version || '1.0.0').trim()
  const chainKind = String(input.chainKind || input.chain_kind || 'root').trim()
  const parentId = input.parentId || input.parent_id || null
  const docId = String(input.docId || input.doc_id || '').trim()
  const docRevision = Math.max(1, Math.floor(Number(input.docRevision ?? input.doc_revision ?? 1)))
  const sourceRefs = Array.isArray(input.sourceRefs || input.source_refs) ? (input.sourceRefs || input.source_refs) : []
  if (!caseId || !skillName || !docId) throw err('output_fields_required', '缺少 caseId / skillName / docId', 400)
  if (!['root', 'derivation', 'replacement', 'regeneration'].includes(chainKind)) {
    throw err('invalid_chain_kind', `非法链类型: ${chainKind}`, 400)
  }
  let depth = 0
  if (parentId) {
    const parent = db.prepare('SELECT id, depth, case_id FROM skill_outputs WHERE id = ?').get(parentId)
    if (!parent) throw err('parent_not_found', `父节点不存在: ${parentId}`, 404)
    if (parent.case_id !== caseId) throw err('cross_case_chain_denied', '禁止跨案建立产出链边', 403)
    if (wouldCreateCycle(db, id, parentId)) {
      throw err('skill_output_cycle', '产出链成环，已拒绝写入', 409)
    }
    depth = Number(parent.depth || 0) + 1
  }
  const now = Date.now()
  db.prepare(`INSERT INTO skill_outputs (id, case_id, skill_name, skill_version, chain_kind, parent_id, doc_id, doc_revision, source_refs_json, depth, confirm_state, superseded, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,0,?)`)
    .run(id, caseId, skillName, skillVersion, chainKind, parentId, docId, docRevision, JSON.stringify(sourceRefs), depth, 'pending', now)
  return getSkillOutput(db, id)
}

export function getSkillOutput(db, id) {
  ensureCaseQaSchema(db)
  const r = db.prepare('SELECT * FROM skill_outputs WHERE id = ?').get(String(id || ''))
  if (!r) return null
  return {
    id: r.id,
    caseId: r.case_id,
    skillName: r.skill_name,
    skillVersion: r.skill_version,
    chainKind: r.chain_kind,
    parentId: r.parent_id,
    docId: r.doc_id,
    docRevision: r.doc_revision,
    sourceRefs: (() => { try { return JSON.parse(r.source_refs_json || '[]') } catch { return [] } })(),
    depth: r.depth,
    confirmState: r.confirm_state,
    superseded: Boolean(r.superseded),
    createdAt: r.created_at,
  }
}

export function linkSkillOutput(db, action, input = {}) {
  ensureCaseQaSchema(db)
  const id = String(input.id || input.outputId || '').trim()
  const row = getSkillOutput(db, id)
  if (!row) throw err('output_not_found', `产出记录不存在: ${id}`, 404)
  if (action === 'relink') {
    const newParent = String(input.parentId || input.parent_id || '').trim()
    if (wouldCreateCycle(db, id, newParent)) {
      throw err('skill_output_cycle', '产出链成环，已拒绝链接', 409)
    }
    const parent = db.prepare('SELECT depth FROM skill_outputs WHERE id = ?').get(newParent)
    if (!parent) throw err('parent_not_found', `父节点不存在: ${newParent}`, 404)
    db.prepare('UPDATE skill_outputs SET parent_id = ?, depth = ? WHERE id = ?').run(newParent, Number(parent.depth || 0) + 1, id)
    return { ok: true, output: getSkillOutput(db, id) }
  }
  if (action === 'supersede') {
    // 作废不删除行，保留已交付引用
    db.prepare('UPDATE skill_outputs SET superseded = 1 WHERE id = ?').run(id)
    return { ok: true, superseded: true, output: getSkillOutput(db, id) }
  }
  if (action === 'adopt') {
    // 幂等采纳
    if (row.confirmState === 'adopted') {
      return { ok: true, adopted: true, idempotent: true, output: row }
    }
    db.prepare("UPDATE skill_outputs SET confirm_state = 'adopted' WHERE id = ?").run(id)
    return { ok: true, adopted: true, idempotent: false, output: getSkillOutput(db, id) }
  }
  throw err('unknown_action', `不支持的操作: ${action}`, 400)
}

export function listSkillOutputs(db, caseId) {
  ensureCaseQaSchema(db)
  const rows = db.prepare('SELECT * FROM skill_outputs WHERE case_id = ? ORDER BY depth ASC, created_at ASC').all(String(caseId || '').trim())
  return rows.map((r) => ({
    id: r.id,
    caseId: r.case_id,
    skillName: r.skill_name,
    skillVersion: r.skill_version,
    chainKind: r.chain_kind,
    parentId: r.parent_id,
    docId: r.doc_id,
    docRevision: r.doc_revision,
    sourceRefs: (() => { try { return JSON.parse(r.source_refs_json || '[]') } catch { return [] } })(),
    depth: r.depth,
    confirmState: r.confirm_state,
    superseded: Boolean(r.superseded),
    createdAt: r.created_at,
  }))
}

export function mountCaseQa(ctx, registry) {
  const db = registry.cases.db
  ensureCaseQaSchema(db)
  const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
  const route = (sub, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases/case-qa${sub}`,
    methods,
    requestBody: 'buffered',
    async fetch(req) {
      try { return json(await handler(req)) } catch (e) {
        return json({ ok: false, code: e?.code || 'case_qa_error', error: e?.message || String(e) }, Number(e?.status) || 400)
      }
    },
  }), `juscite-cases: case-qa${sub}`)

  route('/bind', ['POST'], async (req) => {
    const b = await req.json().catch(() => ({}))
    return bindCaseThread(db, b.caseId || b.case_id, b.threadId || b.thread_id, b.selectedRefs || b.selected_refs || [])
  })
  route('/clear', ['POST'], async (req) => {
    const b = await req.json().catch(() => ({}))
    return clearCaseThread(db, b.caseId || b.case_id, b.threadId || b.thread_id || '')
  })
  route('/threads', ['GET', 'HEAD'], (req) => {
    const caseId = new URL(req.url).searchParams.get('caseId') || ''
    return { ok: true, caseId, threads: listCaseThreads(db, caseId) }
  })
  route('/outputs/record', ['POST'], async (req) => {
    const b = await req.json().catch(() => ({}))
    return { ok: true, output: recordSkillOutput(db, b) }
  })
  route('/outputs/supersede', ['POST'], async (req) => {
    const b = await req.json().catch(() => ({}))
    return linkSkillOutput(db, 'supersede', b)
  })
  route('/outputs/adopt', ['POST'], async (req) => {
    const b = await req.json().catch(() => ({}))
    return linkSkillOutput(db, 'adopt', b)
  })
  route('/outputs/relink', ['POST'], async (req) => {
    const b = await req.json().catch(() => ({}))
    return linkSkillOutput(db, 'relink', b)
  })
  route('/outputs', ['GET', 'HEAD'], (req) => {
    const caseId = new URL(req.url).searchParams.get('caseId') || ''
    return { ok: true, caseId, outputs: listSkillOutputs(db, caseId) }
  })
}
