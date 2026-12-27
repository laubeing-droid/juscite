/** P02-W04 文书起草：无状态生成 / 合同起草三观四步法 / 答复草拟路由挂载。 */
import { DraftingError } from './drafting/common.js'
import { createStatelessGenerationService, validateDocumentAmendmentLegalValue } from './drafting/stateless.js'
import { normalizeStance } from './drafting/contract-prompts.js'
import { createContractDraftingService } from './drafting/contract-service.js'
import {
  COUNTER_REPLY_PROMPT, countReplyWords, createCounterReplyService, trimReplyToSixtyWords,
} from './drafting/counter-reply.js'

export {
  DraftingError, validateDocumentAmendmentLegalValue, createStatelessGenerationService,
  normalizeStance, createContractDraftingService,
  COUNTER_REPLY_PROMPT, countReplyWords, trimReplyToSixtyWords, createCounterReplyService,
}

export function mountDrafting(ctx, {
  apiRoute, json, db, docs, docx, markup, request, businessRequest, turnClient, pollMs, turnTimeoutMs,
}) {
  const transport = request ?? businessRequest
  const stateless = createStatelessGenerationService({ db, docs, request: transport, turnClient, pollMs, turnTimeoutMs })
  const contractDrafting = createContractDraftingService({ db, docs, request: transport, turnClient, pollMs, turnTimeoutMs })
  const counterReply = createCounterReplyService({ db, docs, docx, markup, request: transport, turnClient, pollMs, turnTimeoutMs })
  const send = async (fn) => {
    try { return json(await fn()) } catch (error) {
      if (error && (error.docsStatus || error.status)) {
        return json({
          ok: false, code: error.code ?? 'drafting_error', error: error.message,
          ...(error.diagnostics !== undefined ? { diagnostics: error.diagnostics } : {}),
          ...(error.details !== undefined ? { details: error.details } : {}),
        }, Number(error.docsStatus ?? error.status) || 400)
      }
      throw error
    }
  }
  const bodyOf = async (req) => {
    try { return (await req.json()) ?? {} } catch (error) { throw new DraftingError('request body is not valid JSON', 'invalid_json', 400, { parse_error: String(error?.message ?? error) }) }
  }
  const q = (req) => Object.fromEntries(new URL(req.url).searchParams)
  apiRoute('/drafting/stateless-generate', ['POST'], (req) => send(async () => stateless.generate(await bodyOf(req), { signal: req.signal })))
  apiRoute('/drafting/contract/plan', ['POST'], (req) => send(async () => contractDrafting.planContract(await bodyOf(req), { signal: req.signal })))
  apiRoute('/drafting/contract/collect', ['POST'], (req) => send(async () => contractDrafting.collectFacts(await bodyOf(req))))
  apiRoute('/drafting/contract/generate', ['POST'], (req) => send(async () => contractDrafting.generateContract(await bodyOf(req), { signal: req.signal })))
  apiRoute('/drafting/contract/revise', ['POST'], (req) => send(async () => contractDrafting.reviseDraft(await bodyOf(req), { signal: req.signal })))
  apiRoute('/drafting/contract/final', ['POST'], (req) => send(async () => contractDrafting.markFinal(await bodyOf(req))))
  apiRoute('/drafting/contract/history', ['GET', 'HEAD'], (req) => { const p = q(req); return send(() => contractDrafting.history({ draftId: p.draftId, documentId: p.documentId })) })
  apiRoute('/drafting/contract/preferences', ['GET', 'HEAD'], (req) => send(() => contractDrafting.listPreferences({ contractType: q(req).contractType })))
  apiRoute('/drafting/contract/preferences/add', ['POST'], (req) => send(async () => contractDrafting.addPreference(await bodyOf(req))))
  apiRoute('/drafting/contract/preferences/delete', ['POST'], (req) => send(async () => contractDrafting.deletePreference(await bodyOf(req))))
  apiRoute('/drafting/counter-reply', ['POST'], (req) => send(async () => counterReply.draftCounterReply(await bodyOf(req), { signal: req.signal })))
  apiRoute('/drafting/counter-reply/insert', ['POST'], (req) => send(async () => counterReply.insertCounterReply(await bodyOf(req), { signal: req.signal })))
  return { stateless, contractDrafting, counterReply }
}
