import { createActionsContext, team } from './tagging/actions-common.js'
import { defineAction, enqueueBatch, runActionBatch, runOutOfBandAgentTask, batchCommand, resumePending } from './tagging/actions-runner.js'
import { registerAnalyzer, getAnalysis, viewAnalysis, previewAnalysis, runAnalysis, settleAnalysis } from './tagging/actions-analyzer.js'
export { createDocActionsService } from './tagging/actions-candidates.js'

function buildOperations(c, listAnalyzerRuns) {
  const state = (scope) => {
    const batches = c.list('doc_action_batches', scope).map(batch => {
      const { message, ...publicBatch } = batch
      return { ...publicBatch, items: batch.items.filter(i => c.visible(scope, i.documentId)) }
    }).filter(batch => batch.items.length)
    return { actions: c.listActions(scope), batches, analyses: listAnalyzerRuns(scope) }
  }
  return {
    'actions/state': state,
    'actions/define': (scope, input) => defineAction(c, scope, input),
    'actions/run': (scope, input) => runActionBatch(c, scope, input),
    'actions/retry': (scope, input) => batchCommand(c, scope, input, false),
    'actions/cancel': (scope, input) => batchCommand(c, scope, input, true),
    'actions/resume': (scope) => resumePending(c, scope),
    'actions/read': (scope, input) => {
      const doc = c.current(scope, input.documentId)
      const ver = c.material(scope, { documentId: doc.id, sourceRevision: input.revision })
      return { title: ver.title, content: ver.content, revision: ver.revision }
    },
    'analyzer/register': (scope, input) => registerAnalyzer(c, scope, input),
    'analyzer/run': (scope, input) => runAnalysis(c, scope, input),
    'analyzer/export': (scope, input) => viewAnalysis(c, scope, getAnalysis(c, scope, input.analysisId), true),
    'analyzer/preview': (scope, input) => previewAnalysis(c, scope, getAnalysis(c, scope, input.analysisId), input.result),
    'analyzer/confirm': (scope, input) => settleAnalysis(c, scope, input, false),
    'analyzer/cancel': (scope, input) => settleAnalysis(c, scope, input, true),
  }
}

export function createActionsService(deps) {
  const c = createActionsContext(deps)
  const listAnalyzerRuns = scope => c.list('doc_analyses', scope).map(run => viewAnalysis(c, scope, run))
  const operations = buildOperations(c, listAnalyzerRuns)
  const dispatch = (event, document) => {
    if (c.state.closed || team() || document.source_of?.startsWith('doc-action:')) return
    const scope = { owner: 'local', libraryId: document.case_id }
    for (const action of c.listActions(scope)) {
      if (action.enabled && action.event === event) enqueueBatch(c, scope, action, [document], [event, document.id, document.revision].join(':'))
    }
  }
  const mount = (apiRoute, json) => {
    for (const [path, fn] of Object.entries(operations)) {
      apiRoute('/' + path, ['POST'], async request => {
        const input = await request.json()
        const permission = path === 'analyzer/export' ? 'export' : ['actions/state', 'actions/read'].includes(path) ? 'view' : 'edit'
        const scope = await c.authorize(input.libraryId, request.headers, permission)
        return json(await fn(scope, { ...input, signal: request.signal }))
      })
    }
    apiRoute('/actions/tick', ['POST'], async () => json(team() ? { ok: true, skipped: 'login_required' } : await resumePending(c)))
  }
  return {
    mount, dispatch,
    defineAction: (scope, input) => defineAction(c, scope, input),
    listActions: c.listActions, getAction: c.getAction,
    runActionBatch: (scope, input) => runActionBatch(c, scope, input),
    runOutOfBandAgentTask: (scope, batch, item, attempt, signal) => runOutOfBandAgentTask(c, scope, batch, item, attempt, signal),
    registerAnalyzer: (scope, input) => registerAnalyzer(c, scope, input),
    runAnalysis: (scope, input) => runAnalysis(c, scope, input),
    listAnalyzerRuns,
    resumePending: (scope) => resumePending(c, scope),
    close() { c.state.closed = true; for (const ctrl of c.state.controllers.values()) ctrl.abort('disposed'); c.state.previews.clear() },
  }
}
