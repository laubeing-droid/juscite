import { randomUUID } from 'node:crypto'
import { installLabels, convertAnalyzerResults } from '../upstream/opencontracts/analyzer-results.mjs'
import { businessRequest } from '../playbooks.js'
import { fail, required, now } from './actions-common.js'

export async function lookupTool(toolId) {
  const catalog = await businessRequest('/v1/runtime/mcp/catalog')
  const tool = catalog.tools?.find(t => t.toolId === toolId && t.serverId && t.serverId !== 'juscite-dsh' && t.transport)
  if (!tool) fail('analyzer_not_registered', 404)
  return tool
}

export async function registerAnalyzer(c, scope, input) {
  const id = input.id || randomUUID(), toolId = input.toolId ? required(input.toolId) : ''
  if (toolId) { await lookupTool(toolId); await c.recheck(scope) }
  return c.saveConfig(scope, { kind: 'analyzer', id, toolId, description: String(input.description || ''), labels: installLabels(input.labels, id) }, input)
}

export const getAnalysis = (c, scope, id) => c.byId('doc_analyses', scope, id)

export function saveAnalysis(c, scope, run) {
  c.db.prepare('INSERT INTO doc_analyses VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(run.analysisId, scope.owner, scope.libraryId, JSON.stringify(run))
  return run
}

export function makeAnalysis(c, scope, analyzer, documents) {
  return saveAnalysis(c, scope, {
    analysisId: randomUUID(), manifestId: randomUUID(), libraryId: scope.libraryId,
    analyzerId: analyzer.id, actionRevision: analyzer.version, name: analyzer.name, labels: analyzer.labels,
    toolId: analyzer.toolId, status: 'awaiting_import', createdAt: now(),
    documents: documents.map(({ id, revision, content }) => ({ id, revision, pages: content.split('\f').length })),
  })
}

export const revisions = (c, scope, run) => new Map(run.documents.filter(d => c.visible(scope, d.id)).map(d => [d.id, c.current(scope, d.id).revision]))

export function viewAnalysis(c, scope, run, includeText = false) {
  const allowed = revisions(c, scope, run)
  const documents = run.documents.filter(doc => allowed.get(doc.id) === doc.revision).map(doc => {
    const source = c.current(scope, doc.id)
    return { ...doc, title: source.title, ...(includeText ? { content: source.content } : {}) }
  })
  return { ...run, documents, errors: run.errors || [], annotations: c.annotations.analysisAnnotations(run, allowed) }
}

export function previewAnalysis(c, scope, run, result) {
  if (['cancelled', 'withdrawn'].includes(run.status)) fail('analysis_closed', 409)
  const rows = convertAnalyzerResults(result, run, revisions(c, scope, run))
  const previewId = randomUUID()
  c.state.previews.set(run.analysisId, { result, previewId })
  return { ...viewAnalysis(c, scope, run), previewId, rows }
}

export async function runAnalysis(c, scope, input) {
  const analyzer = c.getAction(scope, input.analyzerId)
  if (analyzer.kind !== 'analyzer') fail('not_analyzer')
  if (input.version !== undefined && input.version !== analyzer.version) fail('analyzer_changed', 409)
  if (!analyzer.toolId) return viewAnalysis(c, scope, makeAnalysis(c, scope, analyzer, c.select(scope, input)))
  if (input.confirmExternal !== true || input.version !== analyzer.version) fail('external_confirmation_required', 403)
  await c.recheck(scope, 'export')
  const tool = await lookupTool(analyzer.toolId)
  const thread = await businessRequest('/v1/threads', { title: '文书分析', mode: 'agent' })
  await c.recheck(scope)
  if (c.getAction(scope, analyzer.id).version !== analyzer.version) fail('analyzer_changed', 409)
  const run = makeAnalysis(c, scope, analyzer, c.select(scope, input))
  try {
    c.assertOutbound('mcp:' + tool.serverId + ':' + tool.transport)
    const reply = await businessRequest('/v1/runtime/mcp/call', { toolId: tool.toolId, threadId: required(thread.id), arguments: { manifest: viewAnalysis(c, scope, run, true) } }, scope.headers, input.signal)
    await c.recheck(scope)
    if (reply.toolId !== tool.toolId || reply.isError || !reply.result || reply.result.isError) fail('analyzer_failed')
    if (getAnalysis(c, scope, run.analysisId).status !== run.status) fail('analysis_closed', 409)
    const result = reply.result.structuredContent ?? (reply.result.content ? JSON.parse(reply.result.content.find(part => part.type === 'text')?.text) : reply.result)
    return previewAnalysis(c, scope, run, result)
  } catch (error) {
    if (!c.state.closed && getAnalysis(c, scope, run.analysisId).status === run.status) saveAnalysis(c, scope, { ...run, status: 'failed', errors: [{ error: 'analyzer_failed' }] })
    throw error
  }
}

export function settleAnalysis(c, scope, input, withdraw) {
  const run = getAnalysis(c, scope, input.analysisId)
  if (['cancelled', 'withdrawn'].includes(run.status)) fail('analysis_closed', 409)
  return c.transaction(() => {
    let inserted = 0
    if (withdraw) {
      const removed = c.db.prepare('DELETE FROM doc_annotations WHERE analysis_id=? AND manifest_id=?').run(run.analysisId, run.manifestId).changes
      run.status = removed ? 'withdrawn' : 'cancelled'
    } else {
      const pending = c.state.previews.get(run.analysisId)
      if (!pending || pending.previewId !== input.previewId) fail('preview_required', 409)
      const rows = convertAnalyzerResults(pending.result, run, revisions(c, scope, run))
      run.errors = rows.filter(row => row.error)
      inserted = c.annotations.importFromAnalysis(rows, run)
      const saved = c.annotations.analysisAnnotations(run, revisions(c, scope, run))
      const covered = run.documents.every(doc => saved.some(row => row.document_id === doc.id))
      run.status = !saved.length ? 'failed' : run.errors.length || !covered ? 'partial' : 'completed'
    }
    for (const batch of c.list('doc_action_batches', scope)) {
      const item = batch.items.find(i => i.attempts.at(-1)?.analysisId === run.analysisId)
      if (item) { item.status = item.attempts.at(-1).status = run.status; c.persist(batch) }
    }
    c.state.previews.delete(run.analysisId)
    return { ...viewAnalysis(c, scope, saveAnalysis(c, scope, run)), inserted }
  })
}
