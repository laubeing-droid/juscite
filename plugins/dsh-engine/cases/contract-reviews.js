/** Persistent review state; all model execution remains the platform's Pi turns. */
import {
  REVIEW_PROFILES, TRIAGE_PROMPT, commitReviewInputs, mergeReviews,
  normalizeContractStrategy, parseVerdicts, profileText, sortFindings, splitIntoSections,
} from './lib/contracts/reviews-pure.js'
import { createReviewRuntime, disposeReviews } from './lib/contracts/reviews-runner.js'
import {
  handleCancelReview, handleClassify, handleContinueReview, handleCreateReview,
  handleExportReview, handleIssuesDocx, handleSelectReview, handleStartReview, handleTriage,
} from './lib/contracts/reviews-ops.js'
import {
  createEscalation, createSignoff, mountReviewExactRoutes, updateEscalationStatus, verifySignoff,
} from './lib/contracts/reviews-governance.js'

export {
  profileText, sortFindings, normalizeContractStrategy, commitReviewInputs,
  splitIntoSections, mergeReviews, TRIAGE_PROMPT, parseVerdicts,
}

export function mountContractReviews(ctx, workspace, cases, config = {}) {
  const { db, project, route } = workspace
  const rt = createReviewRuntime(workspace, cases, config)

  route('/profiles', ['GET', 'HEAD'], () => ({ profiles: REVIEW_PROFILES }))
  route('/reviews/changes/triage', ['GET', 'HEAD', 'POST'], (req, input, headers) => handleTriage(rt, req, input, headers))
  route('/reviews/classify', ['POST'], (req, input, headers) => handleClassify(req, input, headers))
  route('/reviews', ['GET', 'HEAD'], (req) => {
    const id = new URL(req.url).searchParams.get('project_id'); project(id)
    return { reviews: db.prepare('SELECT id,title,status,error,revision,created_at,updated_at FROM nonlit_reviews WHERE project_id=? ORDER BY created_at DESC,id').all(id) }
  })
  route('/reviews/item', ['GET', 'HEAD'], (req, _input, headers) => rt.detail(new URL(req.url).searchParams.get('id'), headers, req.signal))
  route('/reviews/create', ['POST'], (req, input, headers) => handleCreateReview(rt, req, input, headers))
  route('/reviews/start', ['POST'], (req, input, headers) => handleStartReview(rt, req, input, headers))
  route('/reviews/cancel', ['POST'], (req, input, headers) => handleCancelReview(rt, req, input, headers))
  route('/reviews/continue', ['POST'], (req, input, headers) => handleContinueReview(rt, req, input, headers))
  route('/reviews/select', ['POST'], (req, input, headers) => handleSelectReview(rt, req, input, headers))
  route('/reviews/export', ['POST'], (req, input, headers) => handleExportReview(rt, req, input, headers))
  route('/reviews/issues-docx', ['POST'], (req, input, headers) => handleIssuesDocx(rt, req, input, headers))
  route('/reviews/escalations', ['POST'], (_req, input) => (input.escalationId ? updateEscalationStatus(rt, input) : createEscalation(rt, input)))
  route('/reviews/signoffs', ['POST'], (_req, input) => createSignoff(rt, input))
  route('/reviews/signoffs/verify', ['POST'], (req, input, headers) => verifySignoff(rt, input, headers, req.signal))

  mountReviewExactRoutes(ctx, db)
  ctx.effect(() => () => disposeReviews(rt))
}
