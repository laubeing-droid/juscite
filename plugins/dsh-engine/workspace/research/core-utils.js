import {
  nowIso, isRecord, str, trimStr, clamp, parseJsonSafe,
  ensureDirSync, sha256Hex, newId,
} from '../lib/shared.js'

export {
  nowIso, isRecord, str, trimStr, clamp, parseJsonSafe,
  ensureDirSync, sha256Hex, newId,
}

export const UUID_RE = /^[0-9a-f-]{36}$/i

export function wsError(message, workspaceStatus = 400, code) {
  const err = new Error(message)
  err.workspaceStatus = workspaceStatus
  if (code !== undefined) err.code = code
  return err
}

export function wsFail(code, message, workspaceStatus = 400) {
  const err = new Error(message || code)
  err.code = code
  err.workspaceStatus = workspaceStatus
  return err
}

export function cleanReasoning(text) {
  return String(text ?? '')
    .replace(/<(think|thinking|reasoning)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi, '')
    .trim()
}

export function parseFencedJson(output) {
  if (typeof output !== 'string') return null
  const trimmed = output.trim()
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/iu)?.[1]?.trim()
  for (const candidate of [trimmed, fenced]) {
    const parsed = parseJsonSafe(candidate, undefined)
    if (parsed !== undefined) return parsed
  }
  return null
}

export function extractJsonPayload(text) {
  const raw = String(text ?? '').trim()
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const body = fenced ? fenced[1].trim() : raw
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  return parseJsonSafe(body.slice(start, end + 1), null)
}

export function walkJsonTree(root, visitor, maxDepth = 5) {
  const visit = (value, depth) => {
    if (depth > maxDepth || value === null || value === undefined) return
    if (typeof value === 'string') {
      const nested = parseFencedJson(value)
      if (nested !== null) visit(nested, depth + 1)
      return
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1)
      return
    }
    if (typeof value !== 'object') return
    if (visitor(value) === false) return
    for (const item of Object.values(value)) visit(item, depth + 1)
  }
  visit(root, 0)
}

export function normalizeQueryKey(value) {
  return String(value ?? '').replace(/\s+/gu, ' ').normalize('NFKC').trim().toLocaleLowerCase('zh-CN')
}

export function chunkArray(list, size) {
  const out = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

export function stableHash(value, length = 32) {
  const stable = (item) => {
    if (Array.isArray(item)) return item.map(stable)
    if (isRecord(item)) {
      const sorted = Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1))
      return Object.fromEntries(sorted.map(([k, v]) => [k, stable(v)]))
    }
    return item
  }
  return sha256Hex(JSON.stringify(stable(value))).slice(0, length)
}
