import { setTimeout as sleep } from 'node:timers/promises'
import { bizRequest, readRun, turnTarget } from './ca-core.js'

export async function stopTurn(ws, row) {
  if (!row.turn_id) return
  const until = AbortSignal.timeout(15000)
  await bizRequest(ws, turnTarget(row) + '/interrupt', { discard: false, reason: 'user-stop' }, until)
  while (true) {
    const turn = await bizRequest(ws, turnTarget(row), undefined, until)
    if (['completed', 'interrupted', 'cancelled', 'aborted', 'failed'].includes(turn.status)) break
    await sleep(200, undefined, { signal: until })
  }
}

export async function submitAndPollTurn(ws, state, opts, signal) {
  const { id, revision, case_id: caseId } = state.row
  const thread = await bizRequest(ws, '/v1/threads', { title: opts.title, mode: 'agent' }, signal)
  if (!thread.id) throw opts.missingError('thread missing')
  await ws.comms.recheck(opts.actor, caseId, 'export', signal)
  signal.throwIfAborted()
  // Once submission begins, await its receipt even if cancelled, so we can interrupt the actual turn.
  ws.db.prepare("UPDATE case_analysis_runs SET thread_id=?,turn_id='' WHERE id=? AND revision=? AND status='running'").run(thread.id, id, revision)
  state.submitted = true
  state.row = { ...state.row, thread_id: thread.id, turn_id: '' }
  const receipt = await bizRequest(ws, '/v1/threads/' + encodeURIComponent(thread.id) + '/turns', {
    prompt: opts.prompt, displayText: opts.displayText, mode: 'agent', toolPolicy: 'none',
    responseSchema: opts.responseSchema, allowSchemaFallback: opts.allowSchemaFallback, clientRequestId: id + ':' + revision,
  }, AbortSignal.timeout(30000))
  if (!receipt.turnId) throw opts.missingError('turn missing')
  state.row = { ...state.row, thread_id: thread.id, turn_id: receipt.turnId }
  state.receiving = true
  const stored = ws.db.prepare(`UPDATE case_analysis_runs SET thread_id=?,turn_id=?,attempts=?,updated_at=?
    WHERE id=? AND revision=? AND status='running'`).run(thread.id, receipt.turnId, opts.attempt, Date.now(), id, revision)
  if (!stored.changes) {
    await stopTurn(ws, state.row)
    return { superseded: readRun(ws, caseId, id) }
  }
  let turn
  do {
    signal.throwIfAborted()
    turn = await bizRequest(ws, turnTarget(state.row), undefined, signal)
    if (!opts.pendingStatuses.includes(turn.status)) break
    await sleep(opts.pollMs, undefined, { signal })
  } while (true)
  signal.throwIfAborted()
  if (!['completed', 'failed', 'cancelled', 'interrupted', 'aborted'].includes(turn.status)) {
    return { unknown: { ...state.row, recovery: 'unknown' } }
  }
  state.receiving = false
  state.submitted = false
  await ws.comms.recheck(opts.actor, caseId, 'edit', signal)
  return { turn }
}

export async function handleTurnCatch(ws, state, error, { signal, controller, outer, onCancel, onFail }) {
  if (error.code?.startsWith('SQLITE') || error.code === 'ERR_SQLITE_ERROR') throw error
  if (state.receiving || (state.submitted && !state.row.turn_id)) {
    if (!signal.aborted && (state.receiving || !error.status)) return { ...state.row, recovery: 'unknown' }
    if (state.receiving) {
      try { await stopTurn(ws, state.row) } catch { return { ...state.row, recovery: 'unknown' } }
    } else if (!error.status) return { ...state.row, recovery: 'unknown' }
  }
  if (controller.signal.aborted || outer.aborted) return onCancel(state.row)
  return onFail(state.row, error)
}
