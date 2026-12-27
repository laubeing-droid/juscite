/** Case CRUD, trash/restore/purge, bundle, detail, parties, stages, and notes routes for registry. */
import { statSync } from 'node:fs'
import { NamedApiError } from '../shared.js'
import { caseBelongsToWorkspace, requireCalendarDate } from '../../workbench.js'
import { legacyTextToJson } from '../../upstream/case-notes-engine/shared/noteProjection.shared.js'
import { NoteApiError } from '../../upstream/case-notes-engine/main/services/noteApiError.shared.js'
import { assertSafeCaseId, clampLimit } from './helpers.js'
import { tasksByCaseLoopback } from './analysis-read.js'

function rethrowNoteError(error) {
  if (error instanceof NoteApiError && error.code === 'PRECONDITION_FAILED') throw new NamedApiError('revision_conflict', error.message, 409, error.conflict ?? {})
  if (error instanceof NoteApiError) throw new NamedApiError(error.code, error.message, error.httpStatus ?? ({ BAD_REQUEST: 400, NOT_FOUND: 404, CONFLICT: 409, DUPLICATE_NAME: 409 }[error.code] ?? 500), error.conflict ?? {})
  throw error
}

function assembleNoteRow(cases, noteId) {
  const note = cases.notesStore.getNote({ id: noteId })
  return {
    id: note.id,
    caseId: typeof note.notebookId === 'string' && note.notebookId.startsWith('nb_') ? note.notebookId.slice(3) : (note.caseId ?? null),
    body: note.content, createdAt: note.createdAt, revision: note.revision,
    materials: cases.db.prepare('SELECT material_id FROM case_note_materials WHERE note_id = ? ORDER BY bound_at ASC, material_id').all(noteId).map((r) => r.material_id),
    versions: cases.db.prepare('SELECT seq, body, edited_at FROM case_note_versions WHERE note_id = ? ORDER BY seq ASC').all(noteId).map((r) => ({ seq: r.seq, body: r.body, editedAt: r.edited_at })),
  }
}

function requireCaseNote(cases, caseId, noteId) {
  const note = cases.notesStore.getNote({ id: noteId })
  if (note.notebookId !== `nb_${caseId}`) throw new NamedApiError('not_found', '笔记不存在或不属于该案件', 404)
  return note
}

function mountCaseCrudRoutes({ cases, regRoute, readBody, q, syncWorkspaceAfterCaseWrite }) {
  regRoute('/cases', ['GET', 'HEAD', 'POST'], async (req) => {
    if (req.method === 'POST') {
      const b = await readBody(req)
      if (!b || typeof b !== 'object' || typeof b.title !== 'string' || !b.title.trim()) throw new NamedApiError('validation_error', 'case needs a non-empty string title')
      if (b.id !== undefined && b.id !== null) assertSafeCaseId(b.id)
      for (const key of ['caseNo', 'party', 'owner', 'stage']) if (b[key] !== undefined && b[key] !== null && typeof b[key] !== 'string') throw new NamedApiError('validation_error', `case ${key} must be a string`)
      const created = cases.create({ ...(typeof b.id === 'string' ? { id: b.id } : {}), title: b.title, ...(typeof b.caseNo === 'string' ? { caseNo: b.caseNo } : {}), ...(typeof b.party === 'string' ? { party: b.party } : {}), ...(typeof b.owner === 'string' ? { owner: b.owner } : {}), ...(typeof b.stage === 'string' ? { stage: b.stage } : {}) })
      syncWorkspaceAfterCaseWrite(created.id); return created
    }
    const limit = q(req, 'limit'), workspaceId = q(req, 'workspaceId') || ''
    const rows = cases.list({ ...(limit !== null ? { limit: Number(limit) } : {}) }).filter((r) => caseBelongsToWorkspace(cases.db, r.id, workspaceId))
    return { cases: rows, count: rows.length }
  })
  regRoute('/cases/search', ['GET', 'HEAD'], async (req) => {
    const search = q(req, 'q') ?? ''
    if (!search.trim()) throw new NamedApiError('validation_error', 'cases search needs a non-empty q')
    const limitRaw = q(req, 'limit'), offsetRaw = q(req, 'offset'), workspaceId = q(req, 'workspaceId') || ''
    let limit = 200
    if (limitRaw !== null) { const p = Number(limitRaw); if (!Number.isFinite(p) || p < 1) throw new NamedApiError('validation_error', 'cases search limit must be a positive integer'); limit = Math.min(Math.floor(p), 200) }
    const po = offsetRaw === null ? 0 : Number(offsetRaw), offset = Number.isFinite(po) && Number.isInteger(po) && po >= 0 ? po : 0
    const matched = cases.search(search, { all: true }).filter((r) => caseBelongsToWorkspace(cases.db, r.id, workspaceId))
    const rows = matched.slice(offset, offset + limit)
    return { cases: rows, count: rows.length, total: matched.length, offset, limit, q: search }
  })
  regRoute('/cases/get', ['GET', 'HEAD'], async (req) => {
    const id = assertSafeCaseId(q(req, 'id') ?? ''), workspaceId = q(req, 'workspaceId') || '', c = cases.get(id)
    if (!c) throw new NamedApiError('not_found', `case not found: ${id}`, 404)
    if (workspaceId && !caseBelongsToWorkspace(cases.db, id, workspaceId)) throw new NamedApiError('not_found', `case not found in workspace: ${id}`, 404)
    return c
  })
  regRoute('/cases/update', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b !== 'object' || typeof b.id !== 'string') throw new NamedApiError('validation_error', 'case update needs a string id')
    const id = assertSafeCaseId(b.id)
    if (b.title !== undefined && (typeof b.title !== 'string' || !b.title.trim())) throw new NamedApiError('validation_error', 'case title must be a non-empty string')
    for (const key of ['caseNo', 'party', 'owner', 'stage']) if (b[key] !== undefined && b[key] !== null && typeof b[key] !== 'string') throw new NamedApiError('validation_error', `case ${key} must be a string`)
    const updated = cases.update(id, { ...(typeof b.title === 'string' ? { title: b.title } : {}), ...(b.caseNo !== undefined ? { caseNo: b.caseNo === null ? null : String(b.caseNo) } : {}), ...(b.party !== undefined ? { party: b.party === null ? null : String(b.party) } : {}), ...(b.owner !== undefined ? { owner: b.owner === null ? null : String(b.owner) } : {}), ...(typeof b.stage === 'string' ? { stage: b.stage } : {}) }, b.expectedRevision)
    if (!updated) throw new NamedApiError('not_found', `case not found: ${id}`, 404)
    if (typeof b.title === 'string') syncWorkspaceAfterCaseWrite(id)
    return updated
  })
}

function mountCaseLifecycleRoutes({ ctx, cases, clients, access, regRoute, readBody, q, evidenceByCase }) {
  regRoute('/cases/delete', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b !== 'object' || typeof b.id !== 'string') throw new NamedApiError('validation_error', 'case delete needs a string id')
    const id = assertSafeCaseId(b.id)
    if (!cases.softDelete(id)) throw new NamedApiError('not_found', `case not found: ${id}`, 404)
    return { trashed: true, id, deletedAt: cases.db.prepare('SELECT deleted_at FROM cases WHERE id = ?').get(id)?.deleted_at ?? '' }
  })
  regRoute('/cases/trash', ['GET', 'HEAD'], async (req) => {
    const rows = cases.db.prepare("SELECT * FROM cases WHERE deleted_at <> '' ORDER BY deleted_at DESC, id LIMIT ?").all(clampLimit(q(req, 'limit'), 200))
    return { cases: rows, count: rows.length }
  })
  regRoute('/cases/restore', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b !== 'object' || typeof b.id !== 'string' || !Number.isSafeInteger(b.expectedRevision) || b.expectedRevision < 1) throw new NamedApiError('validation_error', 'case restore needs a string id and a positive integer expectedRevision')
    return cases.restore(assertSafeCaseId(b.id), b.expectedRevision)
  })
  regRoute('/cases/purge', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b !== 'object' || typeof b.id !== 'string') throw new NamedApiError('validation_error', 'case purge needs a string id')
    if (!cases.purge(assertSafeCaseId(b.id))) throw new NamedApiError('not_found', `case not found: ${b.id}`, 404)
    return { purged: true, id: b.id }
  })
  regRoute('/cases/bundle', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b !== 'object') throw new NamedApiError('validation_error', 'bundle needs a JSON object body')
    const parties = Array.isArray(b.parties) ? b.parties : [...(typeof b.party === 'string' && b.party.trim() ? [{ name: b.party, role: 'CLIENT' }] : []), ...(typeof b.opponent === 'string' && b.opponent.trim() ? [{ name: b.opponent, role: 'OPPOSING_PARTY' }] : [])]
    return cases.createBundle({ title: b.title, parties, ...(b.firstNote !== undefined ? { firstNote: b.firstNote } : {}) })
  })
  regRoute('/cases/detail', ['GET', 'HEAD'], async (req) => {
    const id = assertSafeCaseId(q(req, 'id') ?? ''), workspaceId = q(req, 'workspaceId') || ''
    if (workspaceId && !caseBelongsToWorkspace(cases.db, id, workspaceId)) throw new NamedApiError('not_found', `case not found in workspace: ${id}`, 404)
    const clientName = cases.get(id)?.party ?? null
    const client = clientName && !access.team ? clients.list({ limit: 500 }).find((cl) => cl.name === clientName) ?? null : null
    const tasks = await tasksByCaseLoopback(id, ctx.connection.requestHeaders?.() ?? {})
    return cases.detail(id, {
      clientOfCase: () => client, roster: () => clients.list({ limit: 500 }).map((c) => c.name), tasksByCase: () => tasks ?? [], scheduleByCase: () => [],
      evidenceByCase: (cid) => evidenceByCase(cid).map((item) => { try { return { ...item, sourceAvailable: !!item.sourcePath && !!statSync(item.sourcePath, { throwIfNoEntry: false })?.isFile() } } catch (e) { return { ...item, sourceAvailable: false, sourceError: e.message } } }),
      ...(tasks === null ? { pendingModules: ['juscite.documents(M04)', 'tasks 读面回环缺 env（JUSCITE_RUNTIME_URL）', 'schedule caseId 维度', 'ai_artifacts', 'redaction_source'] } : {}),
    })
  })
}

function mountPartyRoutes({ cases, clients, access, regRoute, readBody, q, requireCase }) {
  for (const [path, field, what] of [['/cases/summary', 'summary', 'summary'], ['/cases/strategies', 'strategies', 'strategies'], ['/cases/risk-update', 'risk', 'risk']]) {
    regRoute(path, ['POST'], async (req) => {
      const b = await readBody(req)
      if (!b || typeof b !== 'object' || typeof b.id !== 'string') throw new NamedApiError('validation_error', `case ${what} needs a string id`)
      if (!b[what] || typeof b[what] !== 'string') throw new NamedApiError('validation_error', `case ${what} needs a string ${what}`)
      const updated = cases.setField(assertSafeCaseId(b.id), field, b[what], b.expectedRevision)
      if (!updated) throw new NamedApiError('not_found', `case not found: ${b.id}`, 404)
      return updated
    })
  }
  regRoute('/cases/reconnect-dir', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b !== 'object' || typeof b.id !== 'string') throw new NamedApiError('validation_error', 'reconnect-dir needs a string id')
    return cases.reconnectCaseDirectory(assertSafeCaseId(b.id), b.expectedRevision, b.candidateDir, { confirm: b.confirm === true })
  })
  regRoute('/parties/add', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b !== 'object' || typeof b.caseId !== 'string') throw new NamedApiError('validation_error', 'party add needs a string caseId')
    const caseId = requireCase(b.caseId)
    if (typeof b.name !== 'string' || !b.name.trim()) throw new NamedApiError('validation_error', 'party needs a non-empty string name')
    if (b.role !== undefined && (typeof b.role !== 'string' || !b.role.trim())) throw new NamedApiError('validation_error', 'party role must be a non-empty string')
    if (b.clientName !== undefined && b.clientName !== null && typeof b.clientName !== 'string') throw new NamedApiError('validation_error', 'party clientName must be a string')
    if (b.clientId !== undefined && b.clientId !== null && typeof b.clientId !== 'string') throw new NamedApiError('validation_error', 'party clientId must be a string')
    const dup = cases.listParties(caseId).find((p) => p.name === b.name)
    const added = cases.addParty({ caseId, name: b.name, role: typeof b.role === 'string' && b.role.trim() ? b.role : 'party', ...(typeof b.clientName === 'string' ? { clientName: b.clientName } : {}), ...(typeof b.clientId === 'string' && b.clientId.trim() ? { clientId: b.clientId.trim() } : {}) })
    if (dup) cases.checkConflict(b.name, clients.list({ limit: 500 }).map((c) => c.name))
    return { party: added, duplicateConflictRecorded: Boolean(dup) }
  })
  regRoute('/parties/list', ['GET', 'HEAD'], async (req) => { const parties = cases.listParties(requireCase(q(req, 'caseId') ?? '')); return { parties, count: parties.length } })
  regRoute('/parties/delete', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b !== 'object' || typeof b.caseId !== 'string' || typeof b.partyId !== 'string') throw new NamedApiError('validation_error', 'party delete needs string caseId and partyId')
    const caseId = assertSafeCaseId(b.caseId)
    if (!cases.removeParty(caseId, b.partyId)) throw new NamedApiError('not_found', `party not found in case: ${b.partyId}`, 404)
    return { removed: true, id: b.partyId, caseId }
  })
  regRoute('/parties/update', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b !== 'object' || typeof b.caseId !== 'string' || typeof b.partyId !== 'string') throw new NamedApiError('validation_error', 'party update needs string caseId and partyId')
    const caseId = requireCase(b.caseId), patch = {}
    if (b.name !== undefined) patch.name = b.name; if (b.role !== undefined) patch.role = b.role
    if (access.team && b.clientId) {
      const visible = await access.visibleCaseIds(access.state().actor), links = typeof b.clientId === 'string' ? cases.db.prepare('SELECT case_id FROM case_parties WHERE client_id=?').all(b.clientId) : []
      if (!links.some((r) => visible.has(r.case_id))) throw new NamedApiError('not_found', '当事人档案不存在', 404)
      await access.must(caseId, 'edit')
    }
    if (b.clientId !== undefined) patch.clientId = b.clientId
    return { party: b.expectedRevision === undefined ? cases.updateParty(caseId, b.partyId, patch) : cases.mutateCase(caseId, b.expectedRevision, () => cases.updateParty(caseId, b.partyId, patch)) }
  })
}

function mountStageRoutes({ cases, regRoute, readBody, requireCase }) {
  regRoute('/stages/add', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b !== 'object' || typeof b.caseId !== 'string') throw new NamedApiError('validation_error', 'stage add needs a string caseId')
    const caseId = requireCase(b.caseId)
    if (typeof b.name !== 'string' || !b.name.trim()) throw new NamedApiError('validation_error', 'stage needs a non-empty string name')
    if (b.dueDate !== undefined && b.dueDate !== null && typeof b.dueDate !== 'string') throw new NamedApiError('validation_error', 'stage dueDate must be a string (ISO date)')
    return { stage: cases.addStage({ caseId, name: b.name, ...(typeof b.dueDate === 'string' ? { dueDate: b.dueDate } : {}) }) }
  })
  regRoute('/stages/complete', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b !== 'object' || typeof b.caseId !== 'string' || typeof b.stageId !== 'string') throw new NamedApiError('validation_error', 'stage complete needs string caseId and stageId')
    const caseId = requireCase(b.caseId)
    if (b.materialsManifestRef !== undefined) cases.verifyManifestRef(caseId, b.materialsManifestRef)
    if (cases.getStage(b.stageId)?.caseId !== caseId) throw new NamedApiError('not_found', '工作节点不属于当前案件', 404)
    const res = cases.completeStage(b.stageId)
    if ('notFound' in res) throw new NamedApiError('not_found', `stage not found: ${b.stageId}`, 404)
    if ('conflict' in res) throw new NamedApiError('conflict', `stage already done: ${b.stageId}`, 409)
    return res.stage
  })
  regRoute('/stages/date', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b !== 'object' || typeof b.stageId !== 'string') throw new NamedApiError('validation_error', 'stage date needs a string stageId')
    if (b.dueDate !== null) requireCalendarDate(b.dueDate, '节点日期')
    if (b.caseId !== undefined && cases.getStage(b.stageId)?.caseId !== b.caseId) throw new NamedApiError('not_found', '工作节点不属于当前案件', 404)
    const stage = cases.setStageDate(b.stageId, b.dueDate)
    if (!stage) throw new NamedApiError('not_found', `stage not found: ${b.stageId}`, 404)
    return stage
  })
}

function mountCaseNoteRoutes({ cases, regRoute, readBody, q, requireCase, evidenceIdsOfCase }) {
  regRoute('/notes/add', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b !== 'object' || typeof b.caseId !== 'string') throw new NamedApiError('validation_error', 'note add needs a string caseId')
    const caseId = requireCase(b.caseId)
    if (typeof b.body !== 'string' || !b.body.trim()) throw new NamedApiError('validation_error', 'note needs a non-empty string body')
    return cases.addNote({ caseId, body: b.body })
  })
  regRoute('/notes/save-version', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b !== 'object' || typeof b.caseId !== 'string' || typeof b.noteId !== 'string' || typeof b.body !== 'string' || !b.body.trim()) throw new NamedApiError('validation_error', 'note save-version needs string caseId/noteId and a non-empty string body')
    const caseId = requireCase(b.caseId)
    if (!cases.notesStore) throw new NamedApiError('internal_error', '笔记主档未挂载，无法保存日志版本', 500)
    const cur = requireCaseNote(cases, caseId, b.noteId)
    try { cases.notesStore.updateNote({ id: b.noteId, contentJson: legacyTextToJson(b.body), ...(b.expectedRevision !== undefined ? { baseRevision: b.expectedRevision } : {}) }) } catch (e) { rethrowNoteError(e) }
    const seq = Number(cases.db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM case_note_versions WHERE note_id = ?').get(b.noteId).seq)
    cases.db.prepare('INSERT INTO case_note_versions (note_id, seq, body, edited_at) VALUES (?, ?, ?, ?)').run(b.noteId, seq, cur.content, Date.now())
    return assembleNoteRow(cases, b.noteId)
  })
  regRoute('/notes/materials', ['POST'], async (req) => {
    const b = await readBody(req)
    if (!b || typeof b !== 'object' || typeof b.caseId !== 'string' || typeof b.noteId !== 'string' || typeof b.materialId !== 'string') throw new NamedApiError('validation_error', 'note materials needs string caseId/noteId/materialId')
    const caseId = requireCase(b.caseId)
    if (!cases.notesStore) throw new NamedApiError('internal_error', '笔记主档未挂载，无法挂接材料', 500)
    requireCaseNote(cases, caseId, b.noteId)
    if (!evidenceIdsOfCase(caseId).includes(b.materialId)) throw new NamedApiError('validation_error', '材料不存在或不属于本案', 400)
    if (!cases.db.prepare('SELECT 1 FROM case_note_materials WHERE note_id = ? AND material_id = ?').get(b.noteId, b.materialId)) {
      cases.db.prepare('INSERT INTO case_note_materials (note_id, material_id, bound_at) VALUES (?, ?, ?)').run(b.noteId, b.materialId, Date.now())
    }
    return assembleNoteRow(cases, b.noteId)
  })
  regRoute('/notes/item', ['GET', 'HEAD'], async (req) => {
    const id = q(req, 'id') ?? ''
    if (!cases.notesStore) throw new NamedApiError('internal_error', '笔记主档未挂载', 500)
    try { return assembleNoteRow(cases, id) } catch (error) {
      if (error instanceof NoteApiError && error.code === 'NOT_FOUND') throw new NamedApiError('not_found', '笔记不存在或不属于该案件', 404)
      rethrowNoteError(error)
    }
  })
}

export function mountRegistryCaseRoutes(env) {
  mountCaseCrudRoutes(env)
  mountCaseLifecycleRoutes(env)
  mountPartyRoutes(env)
  mountStageRoutes(env)
  mountCaseNoteRoutes(env)
}
