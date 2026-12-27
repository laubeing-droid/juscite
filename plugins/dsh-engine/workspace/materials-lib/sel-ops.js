import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, relative } from 'node:path'
import { coveragePointer, initializeCoverage } from '../already-indexed.js'
import { readRegistryWorkspace } from '../browser/registry.js'
import { MAX_EXTRACT_BYTES, extractFileDetailed, revisionKey } from '../extract.mjs'
import { readWorkspaceRootRegistry } from '../intake.js'
import { atomicJson } from '../research-record.js'
import { loopback } from '../research.js'
import { nowIso, throwWs } from './mat-common.js'

const fail = (code, status = 400) => throwWs(code, code, status)

/** A1101：仅真实 WSL 路径走 WSL 面；普通盘符/相对路径不冒充 WSL。 */
export function isWslPath(value) {
  const s = String(value ?? '')
  if (/^\\\\wsl(\$|\.localhost)\\/i.test(s)) return true
  return process.platform === 'linux' && /^\/mnt\/[a-z]\//.test(s)
}

// Resolve only a previously registered receipt scoped to this thread and case.
export function mapTaskFile(record) {
  if (!record.selectionId || !record.sourceId || !record.revision) fail('present_target_missing', 404)
  const anchor = record.locator || record.quoted || {}
  const result = {
    selectionId: record.selectionId, artifactKind: record.kind, sourceId: record.sourceId,
    revision: record.revision, sourceMessageId: record.sourceMessageId || anchor.sourceMessageId || null,
  }
  if (record.kind === 'document') result.documentId = record.sourceId
  if (record.kind === 'video') {
    result.videoJobId = record.sourceId
    if (anchor.timeMs !== undefined) {
      if (!Number.isSafeInteger(anchor.timeMs) || anchor.timeMs < 0) fail('present_time_invalid')
      result.timeMs = anchor.timeMs
    }
    if (anchor.quote) result.quote = anchor.quote
  }
  if (record.kind === 'pdf' && anchor.page !== undefined) {
    if (!Number.isSafeInteger(anchor.page) || anchor.page < 1) fail('present_page_invalid')
    result.page = anchor.page
  }
  return result
}

function loadRows(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) }
  catch (error) { if (error.code === 'ENOENT') return []; throw error }
}

const readSpaceCursor = (spaceCursorFile) => {
  try { return JSON.parse(readFileSync(spaceCursorFile, 'utf8')) } catch { return { activeSpaceId: null } }
}

function listSpaces(ctx, s) {
  const entries = readWorkspaceRootRegistry(process.env.JUSCITE_DATA_DIR ?? ctx.dataDir) ?? []
  const activeId = readSpaceCursor(ctx.spaceCursorFile).activeSpaceId ??
    entries.find(e => e.active)?.workspaceId ?? entries[0]?.workspaceId ?? null
  return {
    activeSpaceId: activeId, cursor: { activeSpaceId: activeId }, caseId: s?.caseId ?? null,
    spaces: entries.map(e => ({
      spaceId: e.workspaceId, label: e.label ?? e.workspaceId, root: e.root,
      active: e.workspaceId === activeId, available: existsSync(e.root),
    })),
    note: '空间列表/切换只改空间游标，不改案件关联与已选材料',
  }
}

function switchSpace(ctx, s, spaceId) {
  const entries = readWorkspaceRootRegistry(process.env.JUSCITE_DATA_DIR ?? ctx.dataDir) ?? []
  const target = entries.find(e => e.workspaceId === spaceId)
  if (!target) fail('space_not_found', 404)
  if (!existsSync(target.root)) fail('space_unavailable', 409)
  const previous = readSpaceCursor(ctx.spaceCursorFile).activeSpaceId ?? null
  if (ctx.spaceCursorFile) atomicJson(ctx.spaceCursorFile, { activeSpaceId: spaceId, updatedAt: nowIso() })
  return {
    activeSpaceId: spaceId, previousSpaceId: previous, caseId: s?.caseId ?? null, caseLinksPreserved: true,
    note: '只改空间游标；案件/材料/选区/引用关联保持不变',
  }
}

async function scopeSession(threadId, requestHeaders, signal, turnId) {
  if (typeof threadId !== 'string' || !/^[\w-]{1,160}$/.test(threadId)) fail('workspace_thread_required')
  const get = path => loopback(path, { requestHeaders, signal })
  const thread = await get('/v1/threads/' + threadId)
  if (thread.id !== threadId || !thread.caseId) fail('workspace_case_required', 403)
  if (turnId && !thread.turns.some(t => t.id === turnId && t.status === 'running' && !t.background)) {
    fail('workspace_inactive_turn', 403)
  }
  const caseId = thread.caseId
  const result = await get('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?' + new URLSearchParams({ id: caseId }))
  if (result.case?.id !== caseId) fail('workspace_scope_denied', 403)
  const registry = async () => {
    const grant = await loopback('/v1/dsh/plugin-api/api/juscite-cases/access/check', {
      method: 'POST', requestHeaders, signal,
      body: { caseId, resourceId: caseId, resourceType: 'case', action: 'view' },
    })
    if (!grant.allowed || grant.caseId !== caseId) fail('workspace_scope_denied', 403)
    return readRegistryWorkspace(caseId)
  }
  return { caseId, threadId, get, registry, signal, thread, matches: r => r.caseId === caseId && r.threadId === threadId }
}

async function inspectMaterial(ctx, s, kind, sourceId, preview = false, storage) {
  if (typeof sourceId !== 'string' || !sourceId.trim()) fail('present_target_missing', 404)
  try {
    if (kind === 'document') {
      const { document } = await s.get('/v1/dsh/plugin-api/api/juscite-docs/documents/get?' + new URLSearchParams({ id: sourceId, caseId: s.caseId }))
      if (document?.id !== sourceId || document.case_id !== s.caseId || !Number.isSafeInteger(document.revision)) fail('present_target_missing', 404)
      return { ownerId: 'docs', revision: String(document.revision), title: document.title, status: 'ready' }
    }
    const found = storage === 'registry' ? await s.registry() : ctx.readWorkspacePath(s.caseId)
    if (found.caseId !== s.caseId) fail('workspace_scope_denied', 403)
    if (kind === 'video') {
      const { job } = ctx.video.status(sourceId), { path } = ctx.video.source(sourceId)
      const subpath = relative(await realpath(found.root), await realpath(path))
      if (!subpath || isAbsolute(subpath) || subpath.split(/[\\/]/)[0] === '..' || ctx.resolveInside(found.root, subpath) !== path) {
        fail('present_target_missing', 404)
      }
      return { ownerId: 'video', relativePath: subpath.replaceAll('\\', '/'), revision: String(job.updatedAt), title: job.fileName, status: job.status, ...(job.error ? { error: job.error } : {}) }
    }
    if (!['file', 'pdf'].includes(kind) || isAbsolute(sourceId) || /[:\0\\]/.test(sourceId) ||
        sourceId.split('/').some(part => !part || part === '.' || part === '..')) fail('present_target_missing', 404)
    const path = ctx.resolveInside(found.root, sourceId)
    const handle = await open(path, 'r')
    try {
      const info = await handle.stat()
      if (!info.isFile() || info.size > MAX_EXTRACT_BYTES) fail('present_preview_limit', 413)
      const bytes = await handle.readFile({ signal: s.signal })
      if (bytes.length !== info.size || (await handle.stat()).mtimeMs !== info.mtimeMs || await realpath(path) !== path) fail('present_target_changed', 409)
      if (kind === 'pdf' && (extname(path).toLowerCase() !== '.pdf' || bytes.subarray(0, 5).toString() !== '%PDF-')) fail('present_target_missing', 404)
      return { ownerId: 'workspace', title: basename(path), revision: revisionKey(bytes), status: 'ready', ...(preview ? { bytes: bytes.toString('base64') } : {}) }
    } finally { await handle.close() }
  } catch (error) {
    s.signal?.throwIfAborted()
    if (error.code?.startsWith('present_')) throw error
    if (error.workspaceStatus === 403) fail('workspace_scope_denied', 403)
    fail('present_target_missing', 404)
  }
}

async function resolveSource(ctx, s, input = {}) {
  const kind = input.kind, sourceId = input.sourceId ?? input.source_id
  const storedRevision = input.revision !== undefined && input.revision !== null ? String(input.revision) : null
  if (!kind || !sourceId) return { state: 'failed', code: 'present_target_missing', reason: '缺少来源标识或类型', originalRevision: storedRevision }
  if (isWslPath(sourceId)) return { state: 'failed', code: 'wsl_path_requires_wsl_face', reason: 'WSL 路径仅在真实 WSL 会话按 A1101 处理，当前不走 WSL 面', originalRevision: storedRevision, wsl: true }
  const entry = kind === 'document'
    ? { ownerId: 'docs', kind: 'document', documentId: sourceId, entry: 'docs-writing', endpoint: '/v1/dsh/plugin-api/api/juscite-docs/documents/get' }
    : kind === 'video' ? { ownerId: 'video', kind, sourceId, entry: 'workspace-video' }
    : { ownerId: 'workspace', kind, sourceId, entry: 'workspace-material-reader', endpoint: '/v1/dsh/plugin-api/api/juscite-workspace/file' }
  try {
    const current = await inspectMaterial(ctx, s, kind, sourceId, false, input.storage)
    const currentRevision = String(current.revision), changed = storedRevision !== null && storedRevision !== currentRevision
    return {
      state: changed ? 'changed' : 'available', originalRevision: storedRevision, currentRevision,
      title: current.title, status: current.status, ownerId: current.ownerId, locate: entry,
      ...(changed ? { diff: { from: storedRevision, to: currentRevision, changed: true, note: '来源版本已变化；请重新读取当前版逐项核对差异' } } : {}),
    }
  } catch (error) {
    s?.signal?.throwIfAborted?.()
    return { state: 'failed', code: error?.code || 'present_target_missing', reason: error?.message || '定位失败', originalRevision: storedRevision, locate: entry }
  }
}

async function saveSelection(ctx, s, { kind, sourceId, revision }, present = false, receipt) {
  const current = await inspectMaterial(ctx, s, kind, sourceId, false, receipt?.storage)
  if ((present || revision != null) && String(revision) !== current.revision) {
    throw Object.assign(new Error('present_version_changed'), { workspaceStatus: 409, code: 'present_version_changed', revision: current.revision })
  }
  if (present && !['ready', 'completed'].includes(current.status)) fail('present_target_not_ready', 409)
  s.signal?.throwIfAborted()
  const rows = loadRows(ctx.file)
  let record = rows.find(r => s.matches(r) && !r.locator && r.storage === receipt?.storage && r.kind === kind && r.sourceId === sourceId && r.revision === current.revision)
  if (!record) {
    record = { selectionId: randomUUID(), caseId: s.caseId, threadId: s.threadId, kind, sourceId, addedAt: nowIso(), ...current, ...receipt }
    rows.push(record)
  }
  if (present) record.presentedAt ??= nowIso()
  else record.selected = true
  atomicJson(ctx.file, rows)
  return record
}

async function listChoices(ctx, s, kind) {
  if (kind === 'document') {
    const { documents } = await s.get('/v1/dsh/plugin-api/api/juscite-docs/documents?limit=200&caseId=' + encodeURIComponent(s.caseId))
    return documents.filter(d => d.case_id === s.caseId).map(d => ({ sourceId: d.id, title: d.title, revision: String(d.revision) }))
  }
  if (kind === 'video') {
    const rows = []
    for (const job of ctx.video.list().jobs) {
      try { rows.push({ sourceId: job.id, ...await inspectMaterial(ctx, s, kind, job.id) }) }
      catch (error) { if (error.code !== 'present_target_missing') throw error }
    }
    return rows
  }
  if (!['file', 'pdf'].includes(kind)) fail('invalid_selection_kind')
  const { entries } = await s.get('/v1/dsh/plugin-api/api/juscite-workspace/files?limit=500&caseId=' + encodeURIComponent(s.caseId))
  return entries.filter(e => !e.is_dir && (/\.pdf$/i.test(e.name) === (kind === 'pdf'))).map(e => ({ sourceId: e.path, title: e.name }))
}

function listSelections(ctx, s) {
  const rows = loadRows(ctx.file).filter(s.matches)
  return {
    caseId: s.caseId,
    selections: rows.filter(r => r.selected).sort((a, b) => Number(!!b.pin) - Number(!!a.pin)),
    presentations: rows.filter(r => r.presentedAt).sort((a, b) => b.presentedAt.localeCompare(a.presentedAt)),
  }
}

async function resolveLocator(ctx, s, selectionId) {
  const row = loadRows(ctx.file).find(r => s.matches(r) && r.selectionId === selectionId)
  if (!row) fail('present_target_missing', 404)
  const current = await inspectMaterial(ctx, s, row.kind, row.sourceId, true, row.storage)
  if (current.revision !== row.revision) return { state: 'stale', reason: 'source_revision_changed' }
  return { state: 'available', selection: row, locator: mapTaskFile(row), ...current }
}

async function handleReference(ctx, s, row, input) {
  if (!row.selected || !['pdf', 'video'].includes(row.kind)) fail('present_target_missing', 404)
  const current = await inspectMaterial(ctx, s, row.kind, row.sourceId, false, row.storage)
  if (current.revision !== row.revision) fail('present_version_changed', 409)
  const locator = row.kind === 'pdf' ? { page: input.page } : { timeMs: input.timeMs }
  if (row.kind === 'video' && input.quote) {
    const { mediaId, subtitleId, sourceRevision, first, last, from, to, text, start, end } = input.quote
    if (mediaId !== row.sourceId || typeof subtitleId !== 'string' || !subtitleId || subtitleId.length > 512 ||
      !/^[a-f0-9]{64}$/.test(sourceRevision) || typeof text !== 'string' || !text.trim() || text.length > 20000 ||
      ![first, last, from, to, start, end].every(v => Number.isSafeInteger(v) && v >= 0) || last < first ||
      last >= 20000 || end <= start || start !== input.timeMs) fail('present_quote_invalid')
    locator.quote = { mediaId, subtitleId, sourceRevision, first, last, from, to, text, start, end }
  }
  const ref = { selectionId: randomUUID(), caseId: s.caseId, threadId: s.threadId, kind: row.kind, sourceId: row.sourceId, revision: row.revision, title: row.title, storage: row.storage, locator }
  const mapped = mapTaskFile(ref)
  const latest = loadRows(ctx.file)
  if (!latest.some(r => s.matches(r) && r.selectionId === row.selectionId && r.selected)) fail('present_target_missing', 404)
  latest.push(ref)
  s.signal?.throwIfAborted()
  atomicJson(ctx.file, latest)
  return { locator: mapped }
}

async function handleOpen(ctx, s, row) {
  const current = await inspectMaterial(ctx, s, row.kind, row.sourceId, true, row.storage)
  if (current.revision !== row.revision) return { state: 'changed', currentRevision: current.revision, status: current.status }
  if (!loadRows(ctx.file).some(r => s.matches(r) && r.selectionId === row.selectionId && (r.selected || r.presentedAt))) fail('present_target_missing', 404)
  const live = { ...row, status: current.status }
  if (row.kind === 'video') {
    const { job } = ctx.video.status(row.sourceId)
    if (String(job.updatedAt) !== row.revision) fail('present_version_changed', 409)
    Object.assign(live, {
      attempt: job.attempts?.at(-1)?.number, digest: job.artifacts?.some(a => a.key === 'digest'),
      stages: job.stages, gaps: job.counts?.gaps, ocrFailures: job.counts?.ocrFailures,
    })
  }
  return { state: 'available', selection: row, ...current, pointer: coveragePointer(ctx.db, live) }
}

async function updateSelection(ctx, s, input) {
  if (input.action === 'locate') return resolveLocator(ctx, s, input.selectionId)
  if (input.action === 'choices') return { choices: await listChoices(ctx, s, input.kind) }
  if (input.action === 'select') return { selection: await saveSelection(ctx, s, input) }
  const rows = loadRows(ctx.file)
  const row = rows.find(r => s.matches(r) && r.selectionId === input.selectionId)
  if (!row) fail('present_target_missing', 404)
  if (input.action === 'reference') return handleReference(ctx, s, row, input)
  if (input.action === 'open') return handleOpen(ctx, s, row)
  if (input.action === 'remove') { row.selected = false; row.pin = false }
  else if (input.action === 'pin' && row.selected) row.pin = !row.pin
  else fail('invalid_selection_action')
  atomicJson(ctx.file, rows)
  return listSelections(ctx, s)
}

export function buildSelectedMaterials({ dataDir, readWorkspacePath, resolveInside, video, db }, { registerObjectOwnershipResolver, assertObjectOwnership }) {
  initializeCoverage(db)
  const file = join(dataDir, 'selected-materials.json')
  const ctx = { dataDir, file, spaceCursorFile: dataDir ? join(dataDir, 'selected-materials-space.json') : null, readWorkspacePath, resolveInside, video, db }
  if (typeof dataDir === 'string' && dataDir) {
    registerObjectOwnershipResolver('selection', id => loadRows(file).find(row => row.selectionId === id)?.caseId ?? null)
  }
  registerObjectOwnershipResolver('quote', id => db?.prepare?.('SELECT caseId FROM workspace_quotes WHERE refId=?').get(id)?.caseId ?? null)
  return {
    readWorkspacePath,
    scope: scopeSession,
    save: (s, input, present = false, receipt) => saveSelection(ctx, s, input, present, receipt),
    saveBrowser: (s, input, { source, targetId, at }) => saveSelection(ctx, s, input, false, { storage: 'registry', capture: { source, targetId, at } }),
    list: s => listSelections(ctx, s),
    update: (s, input) => updateSelection(ctx, s, input),
    resolveLocator: (s, selectionId) => resolveLocator(ctx, s, selectionId),
    inspect: (s, kind, sourceId, preview = false, storage) => inspectMaterial(ctx, s, kind, sourceId, preview, storage),
    listSpaces: s => listSpaces(ctx, s),
    switchSpace: (s, spaceId) => switchSpace(ctx, s, spaceId),
    resolveSource: (s, input = {}) => resolveSource(ctx, s, input),
    assertObjectOwnership,
  }
}

export async function resolveQuoteSource({ materials, video }, s, input) {
  const selection = materials.list(s).selections.find(row => row.selectionId === input.selectionId)
  if (!selection || s.meta.locked && !s.meta.scope.includes(selection.sourceId) && !s.meta.scope.includes(selection.selectionId)) fail('quote_not_selected', 403)
  const opened = await materials.update(s, { action: 'open', selectionId: selection.selectionId })
  if (opened.state !== 'available' || input.sourceRevision !== selection.revision) fail('quote_source_changed', 409)
  const { kind, sourceId, title } = selection
  let text, anchor = { sourceId }
  if (kind === 'document') {
    const { document } = await s.get('/v1/dsh/plugin-api/api/juscite-docs/documents/get?' + new URLSearchParams({ id: sourceId, caseId: s.caseId }))
    if (document?.case_id !== s.caseId || document.id !== sourceId || String(document.revision) !== selection.revision) fail('quote_source_changed', 409)
    text = document.content; anchor.documentId = sourceId
  } else if (kind === 'video') {
    const value = JSON.parse(readFileSync(video.artifact(sourceId, 'digest').path, 'utf8'))
    const segment = value.audio?.segments?.find(r => r.startMs === input.timeMs)
    if (!Number.isSafeInteger(input.timeMs) || input.timeMs < 0 || !segment) fail('quote_segment_missing', 404)
    text = segment.text; anchor.timeMs = segment.startMs; anchor.videoJobId = sourceId
  } else {
    const extracted = await extractFileDetailed(Buffer.from(opened.bytes, 'base64'), title, { signal: s.signal })
    if (extracted.truncated) fail('quote_source_truncated')
    if (kind === 'pdf') {
      if (!Number.isSafeInteger(input.page) || input.page < 1) fail('quote_page_invalid')
      text = extracted.pages.find(p => p.page === input.page)?.text; anchor.page = input.page
      if (input.bbox !== undefined) {
        const box = input.bbox
        if (!Array.isArray(box) || box.length !== 4 || !box.every(n => Number.isFinite(n) && n >= 0 && n <= 1) || box[0] >= box[2] || box[1] >= box[3]) fail('quote_bbox_invalid')
        anchor.bbox = box
      }
    } else text = extracted.text
  }
  if (!text?.trim() || text.length > 500000) fail('quote_text_unavailable')
  if (kind !== 'pdf' && (input.page !== undefined || input.bbox !== undefined) || kind !== 'video' && input.timeMs !== undefined) fail('quote_location_invalid')
  return { text, anchor, selection, ...(kind === 'pdf' ? { bytes: opened.bytes } : {}) }
}
