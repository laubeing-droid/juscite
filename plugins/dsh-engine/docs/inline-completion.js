// 行内补全服务：Pi 请求 / 12 秒超时 / 取消薄接与单作业状态（D011）。
import { createPiTurnClient } from './upstream/ooxml-redline/core/workflows/lean/session-port.js'
import {
  buildWriteInlineCompletionChatMessages, buildWriteInlineCompletionPrompt,
  INLINE_COMPLETION_TIMEOUT_MS, parseWriteInlineAction, resolveMode,
} from './upstream/inline-assist/inline-completion.js'
import { abortPromise, messagePrompt, record } from './drafting/common.js'

export {
  INLINE_COMPLETION_TIMEOUT_MS, buildWriteInlineCompletionChatMessages,
  buildWriteInlineCompletionPrompt, parseWriteInlineAction, resolveMode,
}

const rawStr = (v, fallback = '') => (typeof v === 'string' ? v : fallback)

function normalizeRequest(input = {}) {
  return {
    ...input, prefix: rawStr(input.prefix), suffix: rawStr(input.suffix), mode: resolveMode(input),
    cursor: record(input.cursor) ? input.cursor : { line: 1, column: 1 },
    context: record(input.context) ? input.context : { language: 'markdown', currentLinePrefix: '', currentLineSuffix: '', previousNonEmptyLine: '', nextLine: '', signals: {} },
    policy: record(input.policy) ? input.policy : { name: 'default', instruction: '', acceptanceCriteria: [], rejectionCriteria: [] },
    preview: record(input.preview) ? input.preview : { local: '', documentTail: '' },
  }
}

function editTargetOf(request) {
  const c = request.editCandidate
  if (!record(c) || !Number.isFinite(c.from) || !Number.isFinite(c.to) || typeof c.original !== 'string') return undefined
  return { from: Number(c.from), to: Number(c.to), original: c.original, scopeKind: c.kind }
}

function parseCompletionReply(reply, fallbackKind, editTarget, model) {
  if (!String(reply ?? '').trim()) {
    const kind = fallbackKind === 'long' ? 'long' : 'short'
    return { ok: true, completion: '', empty: true, action: { kind, text: '' }, model, mode: kind }
  }
  try {
    const action = parseWriteInlineAction(reply, { fallbackKind, editTarget })
    const completion = action.kind === 'edit' ? action.replacement : action.text
    return { ok: true, completion, action, model, mode: action.kind, empty: completion === '' }
  } catch (error) {
    const code = error?.code === 'edit_target_missing' ? 'edit_target_missing' : 'invalid_action'
    return { ok: false, code, message: String(error?.message ?? error), completion: '', action: null, model }
  }
}

async function runInlineCompletion(client, latestByScope, input = {}, options = {}) {
  const signal = options.signal
  if (!record(input)) return { ok: false, code: 'invalid_request', message: 'invalid inline completion payload', completion: '', action: null }
  const model = rawStr(input.model).trim(), request = normalizeRequest(input)
  if (input.enabled === false || input.disabled === true) return { ok: true, disabled: true, completion: '', action: null, requests_made: 0, model }
  if (!model || model.toLowerCase() === 'auto') return { ok: false, code: 'model_required', message: 'No explicit model selected for inline completion.', completion: '', action: null, requests_made: 0 }
  const scope = `${rawStr(input.workspaceRoot)}\u0000${rawStr(input.currentFilePath)}`
  const sequence = Number.isFinite(input.sequence) ? Number(input.sequence) : undefined
  const latest = latestByScope.get(scope)
  if (sequence !== undefined && latest && sequence < latest.sequence) return { ok: true, stale: true, superseded: true, completion: '', action: null, model, requests_made: 0 }
  const ticket = (latest?.ticket ?? 0) + 1
  latestByScope.set(scope, { ticket, sequence: sequence ?? ticket })
  const prompt = messagePrompt(buildWriteInlineCompletionChatMessages(request, null))
  let reply
  try {
    reply = (await Promise.race([
      client.runTurn({ prompt, title: 'Inline completion', model, toolPolicy: 'none', memoryPolicy: 'none', signal, timeoutMs: INLINE_COMPLETION_TIMEOUT_MS, queue: false }),
      ...(signal ? [abortPromise(signal)] : []),
    ])).text
  } catch (error) {
    if (error?.code === 'aborted' || error?.name === 'AbortError' || signal?.aborted) return { ok: false, code: 'cancelled', message: 'Inline completion was cancelled.', completion: '', action: null, model }
    return { ok: false, code: error?.code === 'timeout' ? 'timeout' : 'model_generation_failed', message: String(error?.message ?? error), completion: '', action: null, model }
  }
  if (latestByScope.get(scope)?.ticket !== ticket) return { ok: true, stale: true, superseded: true, completion: '', action: null, model }
  if (signal?.aborted) return { ok: false, code: 'cancelled', message: 'Inline completion was cancelled.', completion: '', action: null, model }
  return parseCompletionReply(reply, request.mode, editTargetOf(request), model)
}

export function createInlineCompletionService(deps = {}) {
  const client = deps.turnClient ?? createPiTurnClient({ request: deps.request, pollMs: deps.pollMs ?? 30, timeoutMs: deps.turnTimeoutMs })
  const latestByScope = new Map()
  return {
    completeInline: (input, opts) => runInlineCompletion(client, latestByScope, input, opts),
    latestTicket: (scope) => latestByScope.get(scope)?.ticket ?? 0,
  }
}

export function mountInlineCompletion(ctx, { apiRoute, json, request, businessRequest, turnClient, pollMs, turnTimeoutMs }) {
  const service = createInlineCompletionService({ request: request ?? businessRequest, turnClient, pollMs, turnTimeoutMs })
  apiRoute('/inline-completion', ['POST'], async (req) => {
    let payload
    try { payload = (await req.json()) ?? {} } catch (error) {
      return json({ ok: false, code: 'invalid_json', error: 'request body is not valid JSON', diagnostics: { parse_error: String(error?.message ?? error) } }, 400)
    }
    return json(await service.completeInline(payload, { signal: req.signal }))
  })
  return service
}
