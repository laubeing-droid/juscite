// 来源：upstream-doc-tools write-inline-completion-service.ts（PolyForm-Noncommercial-1.0.0）
// 纯 prompt/parse 闭包在 upstream/upstream-doc-tools/inline-completion.js；本文件是现 Pi 请求/
// 12 秒超时/取消薄接与单作业状态（D011）。
// 修正分支：空响应不删原段；无 editTarget 的 EDIT 拒(edit_target_missing)；输入过程
// 中旧建议不覆盖（同 scope 后发请求使旧在途/迟到结果标 stale 且不返回文本）；关闭开关
// 零请求（enabled:false 在发任何 Pi 请求前返回）；未复制的原后端直连 HTTP/密钥/调试正文
// 落盘逻辑不在本文件。
import { createPiTurnClient } from "./upstream/redline/redline/workflows/lean/session-port.js"
import {
  INLINE_COMPLETION_TIMEOUT_MS, buildWriteInlineCompletionChatMessages, buildWriteInlineCompletionPrompt,
  parseWriteInlineAction, resolveMode,
} from "./upstream/upstream-doc-tools/inline-completion.js"

export { INLINE_COMPLETION_TIMEOUT_MS }

const str = (value, fallback = "") => (typeof value === "string" ? value : fallback)
const record = (value) => typeof value === "object" && value !== null && !Array.isArray(value)

function normalizeRequest(input = {}) {
  const mode = resolveMode(input)
  return {
    ...input,
    prefix: str(input.prefix, ""),
    suffix: str(input.suffix, ""),
    mode,
    cursor: record(input.cursor) ? input.cursor : { line: 1, column: 1 },
    context: record(input.context) ? input.context : { language: "markdown", currentLinePrefix: "", currentLineSuffix: "", previousNonEmptyLine: "", nextLine: "", signals: {} },
    policy: record(input.policy) ? input.policy : { name: "default", instruction: "", acceptanceCriteria: [], rejectionCriteria: [] },
    preview: record(input.preview) ? input.preview : { local: "", documentTail: "" },
  }
}

function editTargetOf(request) {
  const candidate = request.editCandidate
  if (!record(candidate)) return undefined
  if (!Number.isFinite(candidate.from) || !Number.isFinite(candidate.to) || typeof candidate.original !== "string") return undefined
  return { from: Number(candidate.from), to: Number(candidate.to), original: candidate.original, scopeKind: candidate.kind }
}

export function createInlineCompletionService(deps = {}) {
  const client = deps.turnClient ?? createPiTurnClient({ request: deps.request, pollMs: deps.pollMs ?? 30, timeoutMs: deps.turnTimeoutMs })
  const latestByScope = new Map()

  const service = {
    /**
     * 单作业行内补全：一个 (workspaceRoot,currentFilePath) 范围只有最新请求可落建议。
     * 旧请求即使晚回也返回 stale:true 且 completion 为空，不覆盖新输入位置的建议。
     */
    async completeInline(input = {}, options = {}) {
      const signal = options.signal
      if (!record(input)) return { ok: false, code: "invalid_request", message: "invalid inline completion payload", completion: "", action: null }
      const model = str(input.model).trim()
      const request = normalizeRequest(input)
      if (input.enabled === false || input.disabled === true) {
        // 关闭开关零请求：不建线程、不发 turn、不调用任何模型端口。
        return { ok: true, disabled: true, completion: "", action: null, requests_made: 0, model }
      }
      if (!model || model.toLowerCase() === "auto") {
        return { ok: false, code: "model_required", message: "No explicit model selected for inline completion.", completion: "", action: null, requests_made: 0 }
      }
      const scope = `${str(input.workspaceRoot, "")}\u0000${str(input.currentFilePath, "")}`
      const sequence = Number.isFinite(input.sequence) ? Number(input.sequence) : undefined
      const latest = latestByScope.get(scope)
      if (sequence !== undefined && latest && sequence < latest.sequence) {
        return { ok: true, stale: true, superseded: true, completion: "", action: null, model, requests_made: 0 }
      }
      const ticket = (latest?.ticket ?? 0) + 1
      latestByScope.set(scope, { ticket, sequence: sequence ?? ticket })
      const isCurrent = () => latestByScope.get(scope)?.ticket === ticket

      const messages = buildWriteInlineCompletionChatMessages(request, null)
      const prompt = messages.map((message) => `${message.role.toUpperCase()}:\n${message.content}`).join("\n\n")
      const fallbackKind = request.mode
      const editTarget = editTargetOf(request)
      let reply
      try {
        const result = await Promise.race([
          client.runTurn({
            prompt, title: "Inline completion", model, toolPolicy: "none", memoryPolicy: "none",
            signal, timeoutMs: INLINE_COMPLETION_TIMEOUT_MS, queue: false,
          }),
          ...(signal ? [abortPromise(signal)] : []),
        ])
        reply = result.text
      } catch (error) {
        if (error?.code === "aborted" || error?.name === "AbortError" || signal?.aborted) {
          return { ok: false, code: "cancelled", message: "Inline completion was cancelled.", completion: "", action: null, model }
        }
        return { ok: false, code: error?.code === "timeout" ? "timeout" : "model_generation_failed", message: String(error?.message ?? error), completion: "", action: null, model }
      }
      if (!isCurrent()) return { ok: true, stale: true, superseded: true, completion: "", action: null, model }
      if (signal?.aborted) return { ok: false, code: "cancelled", message: "Inline completion was cancelled.", completion: "", action: null, model }
      const rawText = String(reply ?? "").trim()
      if (!rawText) {
        // 空响应不删原段：返回空文本 short/long 动作，绝不生成 edit replacement ''。
        return { ok: true, completion: "", empty: true, action: { kind: fallbackKind === "long" ? "long" : "short", text: "" }, model, mode: fallbackKind === "long" ? "long" : "short" }
      }
      let action
      try {
        action = parseWriteInlineAction(reply, { fallbackKind, editTarget })
      } catch (error) {
        if (error?.code === "edit_target_missing") {
          return { ok: false, code: "edit_target_missing", message: error.message, completion: "", action: null, model }
        }
        return { ok: false, code: "invalid_action", message: String(error?.message ?? error), completion: "", action: null, model }
      }
      const completion = action.kind === "edit" ? action.replacement : action.text
      return { ok: true, completion, action, model, mode: action.kind, empty: completion === "" }
    },
    latestTicket(scope) { return latestByScope.get(scope)?.ticket ?? 0 },
  }
  return service
}

function abortPromise(signal) {
  return new Promise((_, reject) => {
    if (signal.aborted) return reject(Object.assign(new Error("aborted"), { code: "aborted", name: "AbortError" }))
    const onAbort = () => reject(Object.assign(new Error("aborted"), { code: "aborted", name: "AbortError" }))
    signal.addEventListener("abort", onAbort, { once: true })
  })
}

export function mountInlineCompletion(ctx, { apiRoute, json, request, businessRequest, turnClient, pollMs, turnTimeoutMs }) {
  const service = createInlineCompletionService({ request: request ?? businessRequest, turnClient, pollMs, turnTimeoutMs })
  apiRoute("/inline-completion", ["POST"], async (req) => {
    let payload
    try { payload = (await req.json()) ?? {} } catch (error) { return json({ ok: false, code: "invalid_json", error: "request body is not valid JSON", diagnostics: { parse_error: String(error?.message ?? error) } }, 400) }
    return json(await service.completeInline(payload, { signal: req.signal }))
  })
  return service
}

// 供上游纯 prompt 测试/复用（不新造第二实现）。
export { buildWriteInlineCompletionChatMessages, buildWriteInlineCompletionPrompt, parseWriteInlineAction, resolveMode }
