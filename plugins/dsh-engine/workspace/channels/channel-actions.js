/** P01-W05（A0470）微信助理动作层：解析五种结构动作、组装本地动作、管理 channels.db 草稿/案件范围。 */
import { PENDING_CREATE_TTL_MS, executeLocalActionOp, processTextOp } from '../infra/channels/action-ops.js'

export { PENDING_CREATE_TTL_MS }

const VALID_ACTIONS = new Set(['list_cases', 'list_schedule', 'list_tasks', 'create_task', 'create_schedule'])
const shortTextOf = (obj, key) => {
  const item = obj[key]
  return typeof item === 'string' && item.trim() ? item.trim().slice(0, 200) : undefined
}

function parseCreateSchedule(parsed) {
  const title = shortTextOf(parsed, 'title')?.slice(0, 120), startAt = shortTextOf(parsed, 'start_at')
  if (!title || !startAt) return null
  const kind = ['hearing', 'deadline', 'meeting'].includes(parsed.kind) ? parsed.kind : undefined
  const remindMinutes = typeof parsed.remind_minutes === 'number' && Number.isFinite(parsed.remind_minutes)
    ? Math.max(0, Math.min(10080, Math.floor(parsed.remind_minutes))) : undefined
  return {
    channel_action: 'create_schedule', title, start_at: startAt, end_at: shortTextOf(parsed, 'end_at'),
    location: shortTextOf(parsed, 'location'), case_query: shortTextOf(parsed, 'case_query'),
    without_case: typeof parsed.without_case === 'boolean' ? parsed.without_case : undefined,
    kind, remind: typeof parsed.remind === 'boolean' ? parsed.remind : undefined, remind_minutes: remindMinutes,
  }
}

/** 五种结构动作枚举解析。 */
export function parseWeixinLocalAction(value) {
  let source = value.trim()
  const fenced = source.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  if (fenced) source = fenced[1].trim()
  if (!source.startsWith('{') || !source.endsWith('}')) return null
  let parsed
  try {
    const candidate = JSON.parse(source)
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return null
    parsed = candidate
  } catch { return null }
  const action = parsed.channel_action
  if (!VALID_ACTIONS.has(action)) return null
  const limit = typeof parsed.limit === 'number' && Number.isFinite(parsed.limit) ? Math.max(1, Math.min(20, Math.floor(parsed.limit))) : undefined
  if (action === 'create_schedule') return parseCreateSchedule(parsed)
  if (action === 'create_task') {
    const title = shortTextOf(parsed, 'title')?.slice(0, 120)
    if (!title) return null
    return {
      channel_action: action, title, due: shortTextOf(parsed, 'due'),
      case_query: shortTextOf(parsed, 'case_query'),
      without_case: typeof parsed.without_case === 'boolean' ? parsed.without_case : undefined,
    }
  }
  if (action === 'list_cases') return { channel_action: action, query: shortTextOf(parsed, 'query'), status: shortTextOf(parsed, 'status'), limit }
  if (action === 'list_schedule') return { channel_action: action, from: shortTextOf(parsed, 'from'), to: shortTextOf(parsed, 'to'), case_query: shortTextOf(parsed, 'case_query'), limit }
  return { channel_action: action, done: typeof parsed.done === 'boolean' ? parsed.done : undefined, case_query: shortTextOf(parsed, 'case_query'), query: shortTextOf(parsed, 'query'), limit }
}

export function createChannelActions({ read, pendingStore, sourceKey, now = Date.now }) {
  const ctx = { read, pendingStore, sourceKey, now }
  return {
    processText: (text, context) => processTextOp(ctx, parseWeixinLocalAction, text, context),
    executeLocalAction: (action, context) => executeLocalActionOp(ctx, action, context),
    parseWeixinLocalAction,
  }
}

/** channels.db pending/范围存储（本文件建表；渠道层注入 openChannelStore 句柄）。 */
export function mountChannelPendingStore(store, { now = Date.now } = {}) {
  store.run(`CREATE TABLE IF NOT EXISTS channel_pending(
    id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN('task','schedule')),
    account_id TEXT NOT NULL, chat_id TEXT NOT NULL, sender TEXT NOT NULL,
    case_id TEXT, payload TEXT NOT NULL, version INTEGER NOT NULL,
    expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL)`)
  store.run(`CREATE TABLE IF NOT EXISTS channel_case_scope(
    account_id TEXT PRIMARY KEY, case_id TEXT NOT NULL, case_title TEXT, updated_at INTEGER NOT NULL)`)
  const key = c => [c.accountId, c.chatId, c.sender]
  return {
    save(context, pending) {
      store.run('DELETE FROM channel_pending WHERE account_id=? AND chat_id=? AND sender=?', ...key(context))
      store.run('INSERT INTO channel_pending(id,kind,account_id,chat_id,sender,case_id,payload,version,expires_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
        pending.id, pending.kind, context.accountId, context.chatId, context.sender, pending.caseId ?? null,
        JSON.stringify(pending), context.version, pending.expiresAt, now())
    },
    active(context) {
      const row = store.get('SELECT * FROM channel_pending WHERE account_id=? AND chat_id=? AND sender=?', ...key(context))
      if (!row) return null
      if (row.version !== context.version || row.expires_at <= now()) { this.clear(context); return null }
      const scope = this.scope(context)
      if ((row.case_id ?? null) !== null && scope?.case_id && row.case_id !== scope.case_id) { this.clear(context); return null }
      return JSON.parse(row.payload)
    },
    clear(context) { store.run('DELETE FROM channel_pending WHERE account_id=? AND chat_id=? AND sender=?', ...key(context)) },
    scope(context) { return store.get('SELECT * FROM channel_case_scope WHERE account_id=?', context.accountId) ?? null },
    setScope(context, scope) {
      store.run('INSERT OR REPLACE INTO channel_case_scope(account_id,case_id,case_title,updated_at) VALUES(?,?,?,?)',
        context.accountId, scope.id, scope.title, now())
    },
    clearScope(context) { store.run('DELETE FROM channel_case_scope WHERE account_id=?', context.accountId) },
  }
}
