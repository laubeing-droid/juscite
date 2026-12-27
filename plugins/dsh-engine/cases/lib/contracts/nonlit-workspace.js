/**
 * Nonlit project folders, documents, threads, context inheritance, and workspace links (P12-W50).
 */
import { randomUUID } from 'node:crypto'
import { NamedApiError, invalid } from '../shared.js'
import { notFound, revConflict } from './http.js'
import { normalizeMatterContext } from '../../workbench.js'

const parseArray = (raw) => { try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : [] } catch { return [] } }
const getFolder = (db, id) => {
  const row = db.prepare('SELECT * FROM project_folders WHERE id=?').get(String(id ?? ''))
  if (!row) throw new NamedApiError('folder_not_found', `资料夹不存在：${id}`, 404)
  return row
}

function checkFolderMoveCycle(db, folderRow, targetParentId) {
  if (!targetParentId) return
  if (targetParentId === folderRow.id) throw new NamedApiError('folder_cycle', '不可将资料夹移动到自身', 400)
  const visited = new Set([folderRow.id])
  let cursorId = String(targetParentId)
  while (cursorId) {
    if (visited.has(cursorId)) {
      if (cursorId === folderRow.id) throw new NamedApiError('folder_cycle', '不可将资料夹移动到其自身后代', 400)
      throw new NamedApiError('folder_cycle_broken', '检测到资料夹父链已存在环路，已安全中止防挂死', 400)
    }
    visited.add(cursorId)
    const node = db.prepare('SELECT * FROM project_folders WHERE id=?').get(cursorId)
    if (!node) throw new NamedApiError('folder_cycle_broken', `资料夹父链断裂：未找到 ${cursorId}`, 400)
    if (node.project_id !== folderRow.project_id) throw new NamedApiError('folder_cross_project', '不可跨项目移动或挂载资料夹', 400)
    cursorId = node.parent_id ? String(node.parent_id) : ''
  }
}

function buildProjectContextView(cases, p) {
  let local = {}, caseCtx = {}, caseContextRevision = 0
  try { local = JSON.parse(p.context_json || '{}') } catch {}
  if (p.case_id) {
    const cRow = cases.get(p.case_id)
    if (cRow) { try { caseCtx = JSON.parse(cRow.context_json || '{}') } catch {}; caseContextRevision = Number(cRow.context_revision ?? 0) }
  }
  const fields = ['jurisdictions', 'playbookId', 'playbookRevision', 'clientId', 'clientName', 'posture', 'source']
  const effective = {}, inherited = {}, overridden = {}
  for (const k of fields) {
    const hasLocal = local[k] !== undefined && local[k] !== '' && !(Array.isArray(local[k]) && local[k].length === 0)
    const hasCase = caseCtx[k] !== undefined && caseCtx[k] !== '' && !(Array.isArray(caseCtx[k]) && caseCtx[k].length === 0)
    if (hasLocal) { effective[k] = local[k]; overridden[k] = hasCase; inherited[k] = false }
    else if (hasCase) { effective[k] = caseCtx[k]; inherited[k] = true; overridden[k] = false }
  }
  return { project_id: p.id, case_id: p.case_id || '', caseContextRevision, local, effective, inherited, overridden }
}

function mountFolderRoutes({ db, project, revision, transaction, route }) {
  route('/projects/folders/create', ['POST'], (_, input) => transaction(() => {
    const p = project(input.project_id ?? input.projectId), title = String(input.title ?? '').trim()
    if (!title) throw invalid('资料夹名称必填')
    const parentId = input.parent_id ?? input.parentId ?? null
    if (parentId && getFolder(db, parentId).project_id !== p.id) throw new NamedApiError('folder_cross_project', '父资料夹不属于当前项目', 400)
    if (db.prepare("SELECT id FROM project_folders WHERE project_id=? AND COALESCE(parent_id,'')=COALESCE(?,'') AND title=?").get(p.id, parentId, title)) {
      throw new NamedApiError('folder_duplicate', `同级已存在同名资料夹：${title}`, 409)
    }
    const id = `pf_${randomUUID().slice(0, 12)}`, now = Date.now()
    db.prepare('INSERT INTO project_folders(id,project_id,parent_id,title,revision,created_at,updated_at) VALUES(?,?,?,?,1,?,?)').run(id, p.id, parentId, title, now, now)
    return { folder: getFolder(db, id) }
  }))
  route('/projects/folders/rename', ['POST'], (_, input) => transaction(() => {
    const row = getFolder(db, input.id)
    if (input.expectedRevision !== undefined) revision(row, input.expectedRevision)
    const title = String(input.title ?? '').trim()
    if (!title) throw invalid('资料夹名称必填')
    if (db.prepare("SELECT id FROM project_folders WHERE project_id=? AND COALESCE(parent_id,'')=COALESCE(?,'') AND title=? AND id<>?").get(row.project_id, row.parent_id, title, row.id)) {
      throw new NamedApiError('folder_duplicate', `同级已存在同名资料夹：${title}`, 409)
    }
    db.prepare('UPDATE project_folders SET title=?,revision=revision+1,updated_at=? WHERE id=?').run(title, Date.now(), row.id)
    return { folder: getFolder(db, row.id) }
  }))
  route('/projects/folders/move', ['POST'], (_, input) => transaction(() => {
    const row = getFolder(db, input.id)
    if (input.expectedRevision !== undefined) revision(row, input.expectedRevision)
    const targetParentId = input.parent_id ?? input.parentId ?? null
    checkFolderMoveCycle(db, row, targetParentId ? String(targetParentId) : null)
    db.prepare('UPDATE project_folders SET parent_id=?,revision=revision+1,updated_at=? WHERE id=?').run(targetParentId ? String(targetParentId) : null, Date.now(), row.id)
    return { folder: getFolder(db, row.id) }
  }))
  route('/projects/folders/delete', ['POST'], (_, input) => transaction(() => {
    const row = getFolder(db, input.id)
    const unlinked = db.prepare('UPDATE project_documents SET folder_id=NULL WHERE project_id=? AND folder_id=?').run(row.project_id, row.id)
    db.prepare('UPDATE project_folders SET parent_id=? WHERE project_id=? AND parent_id=?').run(row.parent_id, row.project_id, row.id)
    db.prepare('DELETE FROM project_folders WHERE id=?').run(row.id)
    return { deleted: true, id: row.id, unlinkedDocuments: Number(unlinked.changes || 0) }
  }))
  route('/projects/folders/tree', ['GET', 'HEAD'], (req) => {
    const pid = new URL(req.url).searchParams.get('project_id') || ''
    project(pid)
    return { project_id: pid, folders: db.prepare('SELECT * FROM project_folders WHERE project_id=? ORDER BY created_at ASC, id ASC').all(pid) }
  })
}

function mountDocumentRoutes({ db, project, transaction, route, evidence }) {
  const assertFolder = (projectId, folderId) => {
    if (folderId && getFolder(db, folderId).project_id !== projectId) throw new NamedApiError('folder_cross_project', '目标资料夹不属于当前项目', 400)
  }
  route('/projects/documents/link', ['POST'], (_, input) => transaction(() => {
    const p = project(input.project_id ?? input.projectId), docId = String(input.document_id ?? input.documentId ?? '').trim()
    if (!docId) throw invalid('document_id 必填')
    const docRev = Number(input.document_revision ?? input.documentRevision ?? 1)
    if (!Number.isSafeInteger(docRev) || docRev < 1) throw invalid('document_revision 须为正整数')
    const folderId = input.folder_id ?? input.folderId ?? null; assertFolder(p.id, folderId)
    const existing = db.prepare('SELECT * FROM project_documents WHERE project_id=? AND document_id=?').get(p.id, docId)
    if (existing) return { document: existing, duplicate: true }
    const id = `pdoc_${randomUUID().slice(0, 12)}`
    db.prepare("INSERT INTO project_documents(id,project_id,folder_id,document_id,document_revision,link_kind,source_document_id,created_at) VALUES(?,?,?,?,?,'linked',NULL,?)").run(id, p.id, folderId, docId, docRev, Date.now())
    return { document: db.prepare('SELECT * FROM project_documents WHERE id=?').get(id) }
  }))
  route('/projects/documents/copy', ['POST'], async (_, input, requestHeaders) => {
    const p = project(input.project_id ?? input.projectId), sourceDocId = String(input.document_id ?? input.documentId ?? '').trim()
    if (!sourceDocId) throw invalid('document_id 必填')
    const folderId = input.folder_id ?? input.folderId ?? null; assertFolder(p.id, folderId)
    if (typeof evidence.docsImport !== 'function') throw new NamedApiError('docs_unavailable', '文书复制回调未配置（docs 面不可用）', 502)
    const copied = await evidence.docsImport(p.id, sourceDocId, requestHeaders)
    if (!copied?.documentId) throw new NamedApiError('docs_unavailable', 'docs 服务未返回新 documentId', 502)
    return transaction(() => {
      const id = `pdoc_${randomUUID().slice(0, 12)}`
      db.prepare("INSERT INTO project_documents(id,project_id,folder_id,document_id,document_revision,link_kind,source_document_id,created_at) VALUES(?,?,?,?,?,'copied',?,?)").run(id, p.id, folderId, String(copied.documentId), Number(copied.revision || 1), sourceDocId, Date.now())
      return { document: db.prepare('SELECT * FROM project_documents WHERE id=?').get(id), copied }
    })
  })
  route('/projects/documents/move', ['POST'], (_, input) => transaction(() => {
    const p = project(input.project_id ?? input.projectId), items = Array.isArray(input.items) ? input.items : []
    if (!items.length) throw invalid('items 数组必填')
    const targetFolderId = input.folder_id ?? input.folderId ?? null; assertFolder(p.id, targetFolderId)
    for (const item of items) {
      const docId = String(item.document_id ?? item.documentId ?? '')
      const row = db.prepare('SELECT * FROM project_documents WHERE project_id=? AND document_id=?').get(p.id, docId)
      if (!row) throw notFound(`项目内未找到文书：${docId}`)
      const expRev = item.expected_revision ?? item.expectedRevision ?? item.document_revision
      if (expRev !== undefined && Number(row.document_revision) !== Number(expRev)) throw revConflict(`文书 ${docId} 版本冲突（当前 r${row.document_revision}，期望 r${expRev}），整批未修改`)
      db.prepare('UPDATE project_documents SET folder_id=? WHERE id=?').run(targetFolderId, row.id)
    }
    return { moved: items.length, project_id: p.id, folder_id: targetFolderId }
  }))
  route('/projects/documents/unlink', ['POST'], (_, input) => transaction(() => {
    const p = project(input.project_id ?? input.projectId), docId = String(input.document_id ?? input.documentId ?? '')
    return { unlinked: Number(db.prepare('DELETE FROM project_documents WHERE project_id=? AND document_id=?').run(p.id, docId).changes || 0), document_id: docId }
  }))
}

function mountDocumentReadRoutes({ db, project, route }) {
  route('/projects/documents/list', ['GET', 'HEAD'], (req) => {
    const pid = new URL(req.url).searchParams.get('project_id') || ''; project(pid)
    const documents = db.prepare('SELECT * FROM project_documents WHERE project_id=? ORDER BY created_at ASC, id ASC').all(pid)
    return { project_id: pid, total: documents.length, documents }
  })
  route('/projects/documents/read', ['GET', 'HEAD'], (req) => {
    const sp = new URL(req.url).searchParams, pid = sp.get('project_id') || sp.get('projectId') || '', docId = sp.get('document_id') || sp.get('documentId') || ''
    if (!pid || !docId) throw invalid('project_id 与 document_id 必填')
    project(pid)
    const row = db.prepare('SELECT * FROM project_documents WHERE project_id=? AND document_id=?').get(pid, docId)
    if (!row) {
      if (db.prepare('SELECT project_id FROM project_documents WHERE document_id=? LIMIT 1').get(docId)) throw new NamedApiError('doc_cross_project_denied', '另项目稿件默认不可读', 403)
      throw notFound(`项目内未关联文书：${docId}`)
    }
    return { project_id: row.project_id, document_id: row.document_id, revision: Number(row.document_revision || 1), link_kind: row.link_kind, scope: 'project_selected' }
  })
}

function mountThreadRoutes({ db, project, transaction, route }) {
  route('/projects/threads/attach', ['POST'], (_, input) => transaction(() => {
    const p = project(input.project_id ?? input.projectId), threadId = String(input.thread_id ?? input.threadId ?? '').trim()
    if (!threadId) throw invalid('thread_id 必填')
    const rawRefs = input.selected_refs ?? input.selectedRefs
    const refs = Array.isArray(rawRefs) ? rawRefs.map((r) => ({ documentId: String(r.documentId ?? r.document_id ?? ''), revision: Number(r.revision ?? 1), attachmentId: String(r.attachmentId ?? r.attachment_id ?? '') })) : []
    const existing = db.prepare('SELECT * FROM project_threads WHERE project_id=? AND thread_id=?').get(p.id, threadId)
    if (existing) {
      db.prepare('UPDATE project_threads SET selected_refs_json=? WHERE id=?').run(JSON.stringify(refs), existing.id)
      return { thread: { ...db.prepare('SELECT * FROM project_threads WHERE id=?').get(existing.id), selected_refs: refs }, updated: true }
    }
    const id = `pth_${randomUUID().slice(0, 12)}`
    db.prepare('INSERT INTO project_threads(id,project_id,thread_id,selected_refs_json) VALUES(?,?,?,?)').run(id, p.id, threadId, JSON.stringify(refs))
    return { thread: { ...db.prepare('SELECT * FROM project_threads WHERE id=?').get(id), selected_refs: refs } }
  }))
  route('/projects/threads/detach', ['POST'], (_, input) => transaction(() => {
    const p = project(input.project_id ?? input.projectId), threadId = String(input.thread_id ?? input.threadId ?? '').trim()
    return { detached: Number(db.prepare('DELETE FROM project_threads WHERE project_id=? AND thread_id=?').run(p.id, threadId).changes || 0), thread_id: threadId }
  }))
  route('/projects/threads/list', ['GET', 'HEAD'], (req) => {
    const pid = new URL(req.url).searchParams.get('project_id') || ''; project(pid)
    const threads = db.prepare('SELECT * FROM project_threads WHERE project_id=? ORDER BY id ASC').all(pid).map((r) => ({ ...r, selected_refs: parseArray(r.selected_refs_json) }))
    return { project_id: pid, total: threads.length, threads }
  })
}

function mountContextAndWorkspaceRoutes({ db, project, revision, transaction, route, cases, clients }) {
  route('/projects/context', ['GET', 'HEAD', 'POST'], (req, input) => {
    if (req.method === 'GET' || req.method === 'HEAD') return buildProjectContextView(cases, project(new URL(req.url).searchParams.get('project_id') || ''))
    return transaction(() => {
      const p = project(input.project_id ?? input.projectId)
      if (input.expectedRevision !== undefined) revision(p, input.expectedRevision)
      let prev = {}; try { prev = JSON.parse(p.context_json || '{}') } catch {}
      db.prepare('UPDATE nonlit_projects SET context_json=?,revision=revision+1,updated_at=? WHERE id=?').run(JSON.stringify({ ...prev, ...normalizeMatterContext(input.context ?? input, clients) }), Date.now(), p.id)
      return buildProjectContextView(cases, project(p.id))
    })
  })
  route('/projects/context/get', ['GET', 'HEAD'], (req) => buildProjectContextView(cases, project(new URL(req.url).searchParams.get('project_id') || '')))
  route('/projects/favorite', ['POST'], (_, input) => transaction(() => {
    const p = project(input.project_id ?? input.projectId), fav = input.favorite !== undefined ? (input.favorite ? 1 : 0) : (p.favorite ? 0 : 1)
    db.prepare('UPDATE nonlit_projects SET favorite=?,last_opened_at=?,updated_at=? WHERE id=?').run(fav, input.touchOpened ? Date.now() : (p.last_opened_at ?? Date.now()), Date.now(), p.id)
    const u = project(p.id)
    return { project_id: u.id, favorite: Boolean(u.favorite), last_opened_at: u.last_opened_at }
  }))
  route('/projects/workspace', ['GET', 'HEAD'], (req) => {
    const pid = new URL(req.url).searchParams.get('project_id') || '', p = project(pid)
    const links = db.prepare('SELECT * FROM workspace_links WHERE project_id=? ORDER BY added_at DESC').all(pid)
    return {
      project_id: pid, archive_status: p.archive_status || 'active', favorite: Boolean(p.favorite), last_opened_at: p.last_opened_at ?? null,
      materials: links.filter((l) => l.resource_kind === 'material'), deliverables: links.filter((l) => l.resource_kind === 'deliverable'), threads: links.filter((l) => l.resource_kind === 'thread'),
    }
  })
  route('/projects/workspace/save', ['POST'], (_, input) => transaction(() => {
    const p = project(input.project_id ?? input.projectId), kind = String(input.resource_kind ?? input.resourceKind ?? 'deliverable')
    if (!['material', 'deliverable', 'thread'].includes(kind)) throw invalid('resource_kind 须为 material/deliverable/thread')
    const rid = String(input.resource_id ?? input.resourceId ?? '').trim()
    if (!rid) throw invalid('resource_id 必填')
    const existing = db.prepare('SELECT * FROM workspace_links WHERE project_id=? AND resource_kind=? AND resource_id=?').get(p.id, kind, rid)
    if (existing) return { link: existing, duplicate: true }
    const id = `wl_${randomUUID().slice(0, 12)}`
    db.prepare('INSERT INTO workspace_links(id,project_id,resource_kind,resource_id,added_at) VALUES(?,?,?,?,?)').run(id, p.id, kind, rid, Date.now())
    return { link: db.prepare('SELECT * FROM workspace_links WHERE id=?').get(id), duplicate: false }
  }))
  route('/projects/workspace/archive', ['POST'], (_, input) => transaction(() => {
    const p = project(input.project_id ?? input.projectId), status = input.archive_status === 'active' ? 'active' : 'archived'
    db.prepare('UPDATE nonlit_projects SET archive_status=?,revision=revision+1,updated_at=? WHERE id=?').run(status, Date.now(), p.id)
    return { project_id: p.id, archive_status: status, originalsPreserved: true }
  }))
}

export function mountNonlitWorkspace(state) {
  mountFolderRoutes(state)
  mountDocumentRoutes(state)
  mountDocumentReadRoutes(state)
  mountThreadRoutes(state)
  mountContextAndWorkspaceRoutes(state)
}
