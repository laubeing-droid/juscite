import { api, h } from '../client-core.js'
import { groupAgentChanges } from '../docx-editor.js'
import { useDocsState } from './use-docs-state.js'
import { useDocsEditorOps, useDocsLifecycleEffects } from './use-docs-editor-ops.js'
import { useDocsReviewOps } from './use-docs-review-ops.js'
import { useDocsIoOps } from './use-docs-io-ops.js'
import { DocsHeaderSections } from './docs-header.js'
import { DocsSidebar } from './docs-sidebar.js'

export function DocsPage({ onAskAgent, changePreview, onPatchDecision, onNavigateApplication, selectionResult, navigationTarget, pendingIntent, ackApplicationIntent, runApplicationIntent } = {}) {
  const s = useDocsState(navigationTarget?.caseId || '')
  const reviewRows = groupAgentChanges(s.native, s.proposals)
  const resolvedRows = [
    ...s.history,
    ...s.proposals.filter((r) => ['accepted', 'rejected'].includes(r.status) && !s.history.some((it) => it.proposalId === r.id))
      .map((r) => ({ id: 'resolved-' + r.id, author: r.author, deletedText: r.before, insertedText: r.after, paragraphIndex: r.paragraphIndex, baseRevision: r.base_revision ?? r.revision, decision: r.status === 'accepted' ? 'accept' : 'reject' })),
  ]
  const late = {}
  const postOpenRefreshes = (id) => {
    s.refreshRenditions().catch(() => {})
    late.io.refreshDeliveries().catch(() => {})
    s.refreshServiceProposals().catch(() => {})
    api('documents/context?id=' + encodeURIComponent(id)).then((r) => { if (s.alive.current) s.setContexts(r.contexts || []) }).catch(() => {})
    if (s.alive.current) s.setPreview({})
    late.rev.refreshTracked().catch(() => {})
    late.rev.hydrateStatuses().catch(() => {})
    late.rev.refreshTriageMarks().catch(() => {})
    late.ed.refreshExternalEditSessions().catch(() => {})
    late.rev.readReviewSnapshotState().catch(() => {})
    late.rev.refreshChangeRequests().catch(() => {})
  }
  const ed = useDocsEditorOps(s, { postOpenRefreshes, onAskAgent, refreshTracked: () => late.rev.refreshTracked() })
  const rev = useDocsReviewOps(s, { save: ed.save, open: ed.open, onNavigateApplication, reviewRows })
  const io = useDocsIoOps(s, { save: ed.save, open: ed.open })
  late.ed = ed; late.rev = rev; late.io = io
  useDocsLifecycleEffects(s, { save: ed.save, open: ed.open, receive: ed.receive, refreshStructural: rev.refreshStructural, cancelCompare: io.cancelCompare, selectionResult, pendingIntent, ackApplicationIntent, runApplicationIntent, onNavigateApplication })
  const button = (text, callback, props = {}) => h('button', { type: 'button', disabled: s.busy, onClick: callback, ...props }, text)
  return h('main', { className: 'jd-page' },
    h(DocsHeaderSections, { s, ed, io, button, onNavigateApplication }),
    h('div', { className: 'jd-workspace' },
      h('section', { className: 'jd-document', 'aria-label': 'DOCX 编辑器' }, h('div', { ref: s.toolbar, className: 'jd-toolbar' }), h('div', { ref: s.mount, className: 'jd-editor' })),
      h(DocsSidebar, { s, ed, io, rev, button, onAskAgent, changePreview, onPatchDecision, onNavigateApplication, reviewRows, resolvedRows })))
}
