import { createHash } from 'node:crypto'
import { createPiTurnClient } from '../upstream/ooxml-redline/core/workflows/lean/session-port.js'
import { nowIso, str } from '../shared/utils.js'

export { nowIso, str }

export class DraftingError extends Error {
  constructor(message, code = 'drafting_error', status = 400, diagnostics, details) {
    super(message)
    this.name = 'DraftingError'
    this.code = code
    this.status = status
    this.docsStatus = status
    if (diagnostics !== undefined) this.diagnostics = diagnostics
    if (details !== undefined) this.details = details
  }
}

export const sha256 = (v) => createHash('sha256').update(typeof v === 'string' ? Buffer.from(v, 'utf8') : v).digest('hex')
export const record = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
export const safeParse = (v, fallback) => { try { return JSON.parse(String(v ?? '')) ?? fallback } catch { return fallback } }
export const messagePrompt = (msgs) => msgs.map((m) => `${String(m.role).toUpperCase()}:\n${m.content}`).join('\n\n')

export function extractJsonObject(text) {
  let source = String(text ?? '').trim()
  const thinkEnd = source.lastIndexOf('</think>')
  if (thinkEnd >= 0) source = source.slice(thinkEnd + '</think>'.length).trim()
  if (source.startsWith('```json')) source = source.slice(7).trim()
  else if (source.startsWith('```')) source = source.slice(3).trim()
  const fence = source.lastIndexOf('```')
  if (fence >= 0) source = source.slice(0, fence).trim()
  const start = source.indexOf('{'), end = source.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('reply contains no JSON object')
  return JSON.parse(source.slice(start, end + 1))
}

export function makeClient(deps, pollMs, turnTimeoutMs) {
  if (deps.turnClient) return deps.turnClient
  return createPiTurnClient({ request: deps.request, pollMs: deps.pollMs ?? pollMs, timeoutMs: deps.turnTimeoutMs ?? turnTimeoutMs })
}

export function providerFail(error, diagnostics) {
  if (error instanceof DraftingError || error?.code === 'aborted' || error?.name === 'AbortError') return error
  return new DraftingError(`Model generation failed: ${error?.message ?? String(error)}`, 'model_generation_failed', 502, { ...(diagnostics ?? {}), provider_code: error?.code ?? null })
}

export function abortPromise(signal) {
  return new Promise((_, reject) => {
    const err = () => Object.assign(new Error('aborted'), { code: 'aborted', name: 'AbortError' })
    if (signal.aborted) return reject(err())
    signal.addEventListener('abort', () => reject(err()), { once: true })
  })
}
