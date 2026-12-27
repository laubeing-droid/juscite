import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { parseCaseGraph, parseWorkspace, parseProposal } from './upstream/case-graph/validate.ts'
import { applyCaseGraphPatch } from './upstream/case-graph/graphReducer.ts'

const fail = (message, vizStatus = 400) => { throw Object.assign(new Error(message), { vizStatus }) }
const clean = (x) => JSON.parse(JSON.stringify(x))
const decode = (parse, value) => { try { return clean(parse(value)) } catch (e) { fail(e.message) } }
const fields = ['nodes', 'edges', 'datasets', 'views'].flatMap((k) => ['upsert_' + k, 'remove_' + k.slice(0, -1) + '_ids'])

function fresh(caseId, now) {
  const graph = {
    schema_version: 1, case_id: caseId, title: '案件事实图', summary: '', nodes: [], edges: [], datasets: [],
    views: [{ id: 'relationship', kind: 'relationship', title: '关系图', config: {} }, { id: 'timeline', kind: 'timeline', title: '时间线', config: {} }, { id: 'matrix', kind: 'evidence_matrix', title: '证据矩阵', config: {} }],
  }
  return { workspace: { id: randomUUID(), case_id: caseId, schema_version: 1, graph, revision: 1, layout: {}, source_fingerprint: null, created_by_message_id: null, created_at: now, updated_at: now }, revisions: [], proposals: [] }
}

function subset(original, patch) {
  if (!patch || patch.base_revision !== original.base_revision || Object.keys(patch).some((k) => !(k in original))) fail('提案子集版本或字段不符')
  let selected = 0
  const rejected = {}
  for (const key of fields) {
    const values = patch[key], rest = [...original[key]]
    if (!Array.isArray(values)) fail('提案子集缺少 ' + key)
    for (const value of values) {
      const idx = rest.findIndex((item) => isDeepStrictEqual(item, value))
      if (idx < 0) fail('所选变更不是原提案子集 ' + key)
      selected++; rest.splice(idx, 1)
    }
    rejected[key] = rest
  }
  if (!selected) fail('请勾选至少一项变更')
  return rejected
}

function exportGraph(ws, format) {
  const { graph: g, revision } = ws, filename = 'case-graph-v' + revision
  if (format === 'json') return { filename: filename + '.json', content: JSON.stringify(ws, null, 2), revision }
  if (format !== 'markdown') fail('图件导出格式无效')
  const lines = ['# ' + g.title + ' · v' + revision, g.summary], sources = []
  for (const row of [...g.nodes, ...g.edges, ...g.datasets]) {
    const refs = row.source_refs.map((ref) => { sources.push({ id: row.id, ...ref }); return '[来源' + sources.length + ']' })
    lines.push('## ' + row.id + ' ' + (row.label || row.title || row.kind) + ' ' + refs.join(''), '    ' + JSON.stringify(row))
  }
  lines.push('## 视图', JSON.stringify(g.views), '## 来源索引', ...sources.map((ref, i) => '    [来源' + (i + 1) + '] ' + JSON.stringify(ref)))
  return { revision, filename: filename + '.md', content: lines.join('\n\n') }
}

async function handlePropose(record, ws, input, now, verify) {
  if (input.patch?.base_revision !== ws.revision) fail('revision_conflict：提案基线过期', 409)
  const patch = structuredClone(input.patch)
  if (verify) for (const key of ['upsert_nodes', 'upsert_edges']) if (Array.isArray(patch[key])) for (const row of patch[key]) {
    if (!row || typeof row !== 'object') fail('无效提案')
    row.provenance = 'ai'
    if (row.status === 'confirmed') row.status = 'unknown'
  }
  const proposal = decode(parseProposal, { id: randomUUID(), workspace_id: ws.id, base_revision: ws.revision, patch, summary: {}, status: 'pending', created_at: now, updated_at: now })
  if (!fields.some((k) => proposal.patch[k].length)) fail('提案没有变更项')
  for (const kind of ['node', 'edge', 'dataset', 'view']) {
    const removed = proposal.patch['remove_' + kind + '_ids']
    if (proposal.patch['upsert_' + kind + 's'].some((r) => removed.includes(r.id))) fail('同一对象不能同时更新和删除')
  }
  await verify?.([...proposal.patch.upsert_nodes, ...proposal.patch.upsert_edges, ...proposal.patch.upsert_datasets])
  record.proposals.push({ ...proposal, raw: input.raw ?? input.patch })
}

function handleResolve(record, ws, input, now) {
  const proposal = record.proposals.find((p) => p.id === input.proposalId && p.workspace_id === ws.id)
  if (!proposal) fail('提案不属于本工作区', 404)
  if (proposal.status !== 'pending' || proposal.base_revision !== ws.revision) fail('revision_conflict：提案状态或版本已变化', 409)
  let next
  if (input.action === 'accept') {
    proposal.rejected = subset(proposal.patch, input.acceptedPatch)
    const applied = applyCaseGraphPatch(ws.graph, input.acceptedPatch, 'ai')
    if (applied.conflicts.length) fail('锁定或缺少前置依赖 ' + JSON.stringify(applied.conflicts.map((c) => [c.id, c.field, c.proposed])), 409)
    proposal.acceptedPatch = input.acceptedPatch; proposal.status = 'accepted'
    next = { graph: applied.graph, layout: ws.layout }
  } else if (input.action === 'reject') proposal.status = 'rejected'
  else fail('请选择接受或拒绝')
  proposal.updated_at = now
  return next
}

async function applyActionAndSave(directory, file, caseId, action, input, verify) {
  const now = new Date().toISOString()
  let record, created = false
  try { record = JSON.parse(await readFile(file, 'utf8')) }
  catch (err) {
    if (err.code !== 'ENOENT') throw err
    if (action !== 'get') fail('案件图尚未建立', 404)
    record = fresh(caseId, now); created = true
  }
  const ws = record.workspace
  if (ws.case_id !== caseId || ws.graph.case_id !== caseId || ((action !== 'get' || input.workspaceId !== undefined) && input.workspaceId !== ws.id)) fail('案件或工作区不匹配', 403)
  const result = () => ({ workspace: record.workspace, proposals: record.proposals, history: record.revisions.map(({ revision, kind, updated_at }) => ({ revision, kind, updated_at })) })
  if (!created && (action === 'get' || action === 'proposals')) return result()
  if (!created && input.expectedRevision !== ws.revision) fail('revision_conflict：案件图已更新，请刷新', 409)
  if (action === 'export') return exportGraph(ws, input.format)
  let next
  if (action === 'save') next = { graph: input.graph, layout: input.layout ?? ws.layout }
  else if (action === 'restore') {
    const snap = record.revisions.find((r) => r.revision === input.revision)
    if (!snap) fail('历史版本不存在', 404)
    next = { graph: snap.graph, layout: snap.layout }
  } else if (action === 'propose') await handlePropose(record, ws, input, now, verify)
  else if (action === 'resolve') next = handleResolve(record, ws, input, now)
  else if (!created) fail('未知案件图操作')
  if (next) {
    const graph = decode(parseCaseGraph, next.graph)
    if (action !== 'restore') await verify?.([...graph.nodes, ...graph.edges, ...graph.datasets])
    const semantic = (g) => ({ ...g, views: g.views.map(({ config, ...v }) => v) })
    const kind = isDeepStrictEqual(semantic(graph), semantic(ws.graph)) ? 'layout' : 'semantic'
    record.workspace = decode(parseWorkspace, { ...ws, ...next, graph, revision: ws.revision + 1, updated_at: now })
    record.revisions.push({ revision: ws.revision, graph: ws.graph, layout: ws.layout, updated_at: ws.updated_at, kind })
    if (record.revisions.filter((r) => r.kind === kind).length > (kind === 'layout' ? 20 : 100)) record.revisions.splice(record.revisions.findIndex((r) => r.kind === kind), 1)
    for (const p of record.proposals) if (p.status === 'pending') { p.status = 'stale'; p.updated_at = now }
  }
  await mkdir(directory, { recursive: true })
  const tmp = file + '.' + randomUUID() + '.tmp'
  try { await writeFile(tmp, JSON.stringify(record), { flag: 'wx' }); await rename(tmp, file) } finally { await rm(tmp, { force: true }) }
  return result()
}

const writing = new Map()
export function createCaseGraphService(directory) {
  return async function request(action, input, verify) {
    const caseId = input?.caseId
    if (typeof caseId !== 'string' || !caseId.trim() || Buffer.byteLength(caseId) > 100) fail('案件编号无效')
    const file = join(directory, 'case-' + Buffer.from(caseId).toString('hex') + '.json')
    const operation = (writing.get(file) ?? Promise.resolve()).then(() => applyActionAndSave(directory, file, caseId, action, input, verify))
    const settled = operation.then(() => undefined, () => undefined)
    writing.set(file, settled)
    try { return await operation } finally { if (writing.get(file) === settled) writing.delete(file) }
  }
}
