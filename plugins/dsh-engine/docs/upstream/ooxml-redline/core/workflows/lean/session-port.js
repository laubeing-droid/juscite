// 来源：ooxml-redline ooxmlRedline/workflows/lean/session-port.ts（GPL-3.0，20261206 克隆）。
// 原 OpenCode HTTP engineSessionPort 叶子替换为现 Pi 回合（runtime /v1/threads）：建
// 线程→发 turn（toolPolicy:none/memoryPolicy:none/可选 responseSchema）→轮询终态；
// 取消沿原 turn interrupt（discard:false），迟到结果不采纳；不改写已承认的回合（不重发）。
// 原 connection wait 快照只作展示；本端口保留导出空快照。
import { randomBytes, randomUUID } from "node:crypto"

export function nativeSessionWaits() { return [] }

export function modelSelection(model) {
  if (typeof model === "string" && model.trim()) return model.trim()
  if (model && typeof model === "object") {
    const id = String(model.modelID ?? model.id ?? "").trim()
    if (id) return id
  }
  return undefined
}

function defaultRequest() {
  return async (path, body, _headers, signal) => {
    if (!process.env.JUSCITE_RUNTIME_URL) throw Object.assign(new Error("Pi runtime is not connected"), { code: "network", provider: true })
    const url = new URL(path, process.env.JUSCITE_RUNTIME_URL)
    if (url.protocol !== "http:" || url.hostname !== "127.0.0.1") throw Object.assign(new Error("Pi requests only allow loopback 127.0.0.1"), { code: "network", provider: true })
    const headers = { "content-type": "application/json" }
    if (process.env.JUSCITE_RUNTIME_TOKEN) headers.authorization = `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}`
    const response = await fetch(url, {
      method: body === undefined ? "GET" : "POST", headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal, redirect: "error",
    })
    const text = await response.text()
    let value
    try { value = text ? JSON.parse(text) : {} } catch { value = { message: text } }
    if (!response.ok) {
      const message = typeof value?.error === "string" ? value.error : value?.error?.message || value?.message || `Pi HTTP ${response.status}`
      throw Object.assign(new Error(message), { code: "provider_error", provider: true, status: response.status })
    }
    return value
  }
}

export function abortError(message = "The lean session was paused.") {
  const error = new Error(message)
  error.name = "AbortError"
  error.code = "aborted"
  return error
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError())
    const timer = setTimeout(() => { cleanup(); resolve() }, Math.max(1, ms))
    const onAbort = () => { cleanup(); reject(abortError()) }
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener("abort", onAbort) }
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

function extractAssistantText(turn) {
  const items = Array.isArray(turn?.items) ? turn.items : []
  const texts = items.filter((item) => item && item.kind === "assistant_text").map((item) => String(item.text ?? ""))
  if (texts.length) return texts.join("")
  if (typeof turn?.text === "string") return turn.text
  return ""
}

/** Low-level Pi turn client usable by drafting-runs / drafting / inline-completion. */
export function createPiTurnClient(options = {}) {
  const request = options.request ?? defaultRequest()
  const pollMs = options.pollMs ?? 40
  const timeoutMs = options.timeoutMs ?? 10 * 60 * 1000
  const active = new Map()

  async function call(path, body, signal) {
    return await request(path, body, undefined, signal)
  }

  async function createThread({ title = "Pi turn", model } = {}) {
    const selection = modelSelection(model)
    const result = await call("/v1/threads", { title, mode: "agent", ...(selection ? { model: selection } : {}) })
    const id = result?.id ?? result?.threadId
    if (typeof id !== "string" || !id) throw Object.assign(new Error("Pi thread creation did not return a real id"), { code: "provider_error", provider: true })
    return id
  }

  async function getTurn(threadId, turnId, signal) {
    return await call(`/v1/threads/${encodeURIComponent(threadId)}/turns/${encodeURIComponent(turnId)}`, undefined, signal)
  }

  async function interruptTurn(threadId, turnId, reason = "user-stop") {
    try {
      await call(`/v1/threads/${encodeURIComponent(threadId)}/turns/${encodeURIComponent(turnId)}/interrupt`, { discard: false, reason })
      return true
    } catch { return false }
  }

  async function runTurn(input) {
    const signal = input.signal
    if (signal?.aborted) throw abortError()
    const threadId = input.threadId ?? await createThread({ title: input.title ?? input.displayText ?? "Pi turn", model: input.model })
    const selection = modelSelection(input.model)
    const body = {
      prompt: String(input.prompt ?? ""),
      displayText: String(input.displayText ?? input.title ?? "Pi turn"),
      mode: "agent",
      toolPolicy: input.toolPolicy ?? "none",
      memoryPolicy: input.memoryPolicy ?? "none",
      clientRequestId: input.clientRequestId ?? randomUUID(),
      ...(selection ? { model: selection } : {}),
      ...(input.responseSchema ? { responseSchema: input.responseSchema } : {}),
      ...(input.queue ? { queue: true } : {}),
      ...(input.maxTokens ? { maxTokens: input.maxTokens } : {}),
    }
    if (input.attachments || input.attachmentIds) {
      if (input.attachments) body.attachments = input.attachments
      if (input.attachmentIds) body.attachmentIds = input.attachmentIds
    }
    if (input.temperature !== undefined) body.temperature = input.temperature
    const started = await call(`/v1/threads/${encodeURIComponent(threadId)}/turns`, body, signal)
    const turnId = started?.turnId ?? started?.id
    if (typeof turnId !== "string" || !turnId) throw Object.assign(new Error("Pi turn did not return a real turnId"), { code: "provider_error", provider: true })
    active.set(threadId, turnId)
    const limit = input.timeoutMs ?? timeoutMs
    const deadline = Date.now() + limit
    let interrupted = false
    const stopTurn = async (error) => {
      if (!interrupted) { interrupted = true; await interruptTurn(threadId, turnId) }
      if (error && typeof error === "object") { error.threadId = threadId; error.turnId = turnId }
      return error
    }
    try {
      for (;;) {
        if (signal?.aborted) throw await stopTurn(abortError())
        const turn = await getTurn(threadId, turnId, signal)
        if (signal?.aborted) throw await stopTurn(abortError())
        const status = String(turn?.status ?? "running")
        if (status === "completed") {
          const text = extractAssistantText(turn)
          if (typeof input.onDelta === "function" && text) input.onDelta(text)
          return { threadId, turnId, text, turn, status }
        }
        if (["failed", "aborted", "cancelled", "error"].includes(status)) {
          const error = new Error(String(turn?.error || `Pi turn ${status}`))
          error.code = "provider_error"; error.provider = true; error.status = status
          throw error
        }
        if (Date.now() > deadline) {
          await stopTurn(null)
          const error = new Error(`Pi turn timed out after ${limit}ms`)
          error.code = "timeout"; error.provider = true; error.threadId = threadId; error.turnId = turnId
          throw error
        }
        await wait(pollMs, signal)
      }
    } catch (error) {
      if (signal?.aborted) throw await stopTurn(error)
      throw error
    } finally {
      if (active.get(threadId) === turnId) active.delete(threadId)
    }
  }

  return {
    createThread, getTurn, interruptTurn, runTurn,
    activeTurn: (threadId) => active.get(threadId),
    async interruptThread(threadId) {
      const turnId = active.get(threadId)
      if (!turnId) return false
      return await interruptTurn(threadId, turnId)
    },
  }
}

/** StageSessionPort → 现 Pi turns（createSession=建线程；prompt=同线程新 turn）。 */
export function engineSessionPort(options = {}) {
  const client = options.client ?? createPiTurnClient(options)
  const sessions = new Map()
  return {
    async createSession(input) {
      if (input?.signal?.aborted) throw abortError()
      const threadId = await client.createThread({ title: input.title, model: input.model ?? options.model })
      sessions.set(threadId, { model: input.model ?? options.model, title: input.title, agent: input.agent, metadata: input.metadata })
      return threadId
    },
    async prompt(input) {
      const session = sessions.get(input.sessionID)
      const result = await client.runTurn({
        threadId: input.sessionID, prompt: input.text, title: session?.title ?? input.agent,
        model: session?.model ?? options.model ?? input.model,
        toolPolicy: options.toolPolicy ?? "none", memoryPolicy: options.memoryPolicy ?? "none",
        responseSchema: options.responseSchema, signal: input.signal, timeoutMs: options.timeoutMs,
        queue: options.queue,
      })
      return result.text
    },
    async interrupt(input) {
      return await client.interruptThread(input.sessionID)
    },
  }
}

// 消息 ID 生成保留原时间排序语义（供审计/日志关联使用）。
export function ascendingMessageID() {
  const time = (BigInt(Date.now()) * 0x1000n + BigInt(Math.floor(Math.random() * 0x1000))).toString(16).padStart(12, "0").slice(-12)
  const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
  return `msg_${time}${[...randomBytes(14)].map((byte) => alphabet[byte % alphabet.length]).join("")}`
}
