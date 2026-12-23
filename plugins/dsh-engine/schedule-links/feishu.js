/**
 * Feishu (Lark) CLI calendar read, paginated case-pool lookup & daily reminder helper.
 *
 * Provenance / License (PolyForm-Noncommercial-1.0.0 — do NOT relabel as MIT):
 *   Adapted from upstream schedule integration reference (PolyForm-Noncommercial-1.0.0):
 *     src-tauri/src/feishu.rs (lark_cli_api, fetch_calendar_events, clean_event_summary, find_case_local_path)
 *     src-tauri/src/feishu_reminder.rs (build_message, parse_feishu_response, validate_feishu_webhook_target, should_send)
 *   Bug fixes & adaptations:
 *     - Does NOT force LARK_CLI_NO_PROXY=1 (preserves user proxy environment).
 *     - Preserves full start/end datetime, timeZone, allDay, and remoteID.
 *     - Paginates bitable records with page_token so >500 records (e.g. 501st) are found.
 *     - Returns ALL matching case candidates (never picks only the first mutually-contained name).
 *     - Never auto-imports nonexistent or out-of-bounds local paths.
 *     - Excludes bare YYYY-MM strings (without explicit day) from definite reminders.
 *     - Groups reminders by caseId (not just case_name) so duplicate names never mix.
 *     - Kills child process on timeout via AbortController and reports status='unknown'.
 *     - Redacts webhook URL/token in all errors and logs; secrets live in keychain (`feishu.webhook.v1`).
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve, sep } from 'node:path'

const DEFAULT_TIMEOUT_MS = 30_000
export const FEISHU_WEBHOOK_KEYCHAIN_KEY = 'feishu.webhook.v1'

export function defaultLarkBin() {
  if (process.platform === 'darwin') {
    if (existsSync('/opt/homebrew/bin/lark-cli')) return '/opt/homebrew/bin/lark-cli'
    if (existsSync('/usr/local/bin/lark-cli')) return '/usr/local/bin/lark-cli'
  }
  return 'lark-cli'
}

export function cleanEventSummary(summary) {
  return String(summary ?? '')
    .trim()
    .replace(/(案件开庭|开庭|案件|续封|到期)+$/, '')
    .trim()
}

export function boundedRedactedWebhookError(value, secret = '') {
  let text = String(value ?? '')
  if (secret) {
    text = text.replaceAll(secret, '[REDACTED]')
    try {
      const u = new URL(secret)
      const last = u.pathname.split('/').filter(Boolean).pop()
      if (last) text = text.replaceAll(last, '[REDACTED]')
    } catch {}
  }
  return text.slice(0, 512)
}

export function validateFeishuWebhookTarget(raw) {
  let url
  try {
    url = new URL(String(raw ?? '').trim())
  } catch {
    throw Object.assign(new Error('feishu_webhook_invalid'), { code: 'feishu_webhook_invalid', status: 400 })
  }
  if (url.protocol !== 'https:') {
    throw Object.assign(new Error('feishu_webhook_https_required'), { code: 'feishu_webhook_https_required', status: 400 })
  }
  if (url.username || url.password || url.port || url.search || url.hash) {
    throw Object.assign(new Error('feishu_webhook_url_disallowed'), { code: 'feishu_webhook_url_disallowed', status: 400 })
  }
  if (!['open.feishu.cn', 'open.larksuite.com'].includes(url.hostname)) {
    throw Object.assign(new Error('feishu_webhook_host_disallowed'), { code: 'feishu_webhook_host_disallowed', status: 400 })
  }
  const segs = url.pathname.split('/').filter(Boolean)
  if (segs.length !== 5 || segs.slice(0, 4).join('/') !== 'open-apis/bot/v2/hook' || !segs[4]) {
    throw Object.assign(new Error('feishu_webhook_path_invalid'), { code: 'feishu_webhook_path_invalid', status: 400 })
  }
  return url
}

export function parseFeishuResponse(status, body, secret = '') {
  if (status < 200 || status >= 300) {
    return { ok: false, error: boundedRedactedWebhookError(`Feishu HTTP ${status}: ${body}`, secret), status }
  }
  let value
  try {
    value = JSON.parse(String(body || '{}'))
  } catch {
    return { ok: false, error: boundedRedactedWebhookError('feishu_non_json_response', secret), status }
  }
  const code = Number(value.code ?? value.StatusCode ?? value.status_code ?? 0)
  if (code !== 0) {
    const msg = value.msg ?? value.StatusMessage ?? value.status_message ?? 'unknown'
    return { ok: false, code, error: boundedRedactedWebhookError(`Feishu API code=${code}: ${msg}`, secret), status }
  }
  return { ok: true, value }
}

export async function runLarkCli(bin, args, { timeoutMs = DEFAULT_TIMEOUT_MS, signal, spawnFn = spawn, env = process.env } = {}) {
  return await new Promise((resolvePromise) => {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(new Error('timeout')), timeoutMs)
    const onExternalAbort = () => ctrl.abort(signal.reason || new Error('cancelled'))
    signal?.addEventListener('abort', onExternalAbort, { once: true })

    let child
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onExternalAbort)
      resolvePromise(result)
    }

    ctrl.signal.addEventListener('abort', () => {
      try { child?.kill('SIGTERM') } catch {}
      const cancelled = signal?.aborted === true
      finish({
        ok: false,
        status: cancelled ? 'cancelled' : 'unknown',
        timedOut: !cancelled,
        error: cancelled ? 'lark_cli_cancelled' : 'lark_cli_timeout_unknown',
      })
    }, { once: true })

    try {
      // Preserve user proxy settings (do NOT force LARK_CLI_NO_PROXY=1).
      child = spawnFn(bin, args, { env: { ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    } catch (err) {
      finish({ ok: false, status: 'failed', error: `lark_cli_spawn_failed:${err?.message || err}` })
      return
    }
    child.stdout?.on('data', chunk => { stdout += chunk.toString('utf8') })
    child.stderr?.on('data', chunk => { stderr += chunk.toString('utf8') })
    child.on('error', err => finish({ ok: false, status: 'failed', error: `lark_cli_error:${err?.message || err}` }))
    child.on('close', code => {
      if (code !== 0) {
        finish({ ok: false, status: 'failed', error: `lark_cli_exit_${code}:${stderr.trim().slice(0, 240)}` })
        return
      }
      let value
      try {
        value = JSON.parse(stdout)
      } catch {
        finish({ ok: false, status: 'failed', error: 'lark_cli_non_json' })
        return
      }
      const checked = parseFeishuResponse(200, JSON.stringify(value))
      if (!checked.ok) {
        finish({ ok: false, status: 'failed', code: checked.code, error: checked.error })
        return
      }
      finish({ ok: true, status: 'ok', data: checked.value })
    })
  })
}

export async function larkCliApi(bin, method, path, body = null, opts = {}) {
  const args = ['api', method, path, '--as', 'user', '--format', 'json']
  if (body !== null && body !== undefined) args.push('--data', JSON.stringify(body))
  return await runLarkCli(bin || defaultLarkBin(), args, opts)
}

export async function fetchCalendarEvents(bin, start, end, opts = {}) {
  const args = ['calendar', '+agenda', '--as', 'user', '--start', start, '--end', end, '--format', 'json']
  const res = opts.runCli ? await opts.runCli(bin || defaultLarkBin(), args, opts) : await runLarkCli(bin || defaultLarkBin(), args, opts)
  if (!res.ok) return res
  const rawEvents = res.data?.data
  if (!Array.isArray(rawEvents)) {
    return { ok: false, status: 'failed', error: 'feishu_calendar_missing_data' }
  }
  const events = []
  for (const ev of rawEvents) {
    const st = ev.start_time || {}
    const et = ev.end_time || {}
    const allDay = Boolean(st.date && !st.datetime)
    const startValue = st.datetime || st.date || ev.start || ''
    if (!startValue) continue
    const endValue = et.datetime || et.date || ev.end || null
    const timeZone = st.timezone || ev.time_zone || (allDay ? 'floating' : 'Asia/Shanghai')
    events.push({
      remoteID: String(ev.event_id || ''),
      eventId: String(ev.event_id || ''),
      summary: String(ev.summary || '(无标题)'),
      start: startValue,
      end: endValue,
      timeZone,
      allDay,
      description: ev.description || '',
      location: ev.location?.name || ev.location?.address || (typeof ev.location === 'string' ? ev.location : ''),
      appLink: ev.app_link || null,
      requiresCourtNoticeConfirmation: true,
    })
  }
  return { ok: true, status: 'ok', events }
}

function isPathInsideRoots(candidatePath, allowedRoots) {
  if (!candidatePath || !existsSync(candidatePath)) return false
  if (!Array.isArray(allowedRoots) || allowedRoots.length === 0) return false
  const resolved = resolve(candidatePath)
  return allowedRoots.some(root => {
    const base = resolve(root)
    return resolved === base || resolved.startsWith(base + sep)
  })
}

/**
 * Paginated case-pool lookup (fixes single-page/first-hit pagination limits).
 * Reads ALL pages using page_token so record #501+ is always found; returns ALL matching
 * candidates; never auto-imports nonexistent or out-of-bounds local paths.
 */
export async function findCaseLocalPath(settings, eventSummary, opts = {}) {
  if (!settings?.feishuEnabled) return { ok: true, candidates: [] }
  const appToken = String(settings.appToken || '').trim()
  const tableId = String(settings.casesTableId || '').trim()
  if (!appToken || !tableId) return { ok: true, candidates: [] }

  const bin = settings.larkCliPath || defaultLarkBin()
  const apiCall = opts.apiCall || ((method, path) => larkCliApi(bin, method, path, null, opts))
  const allowedRoots = opts.allowedRoots || []
  const maxPages = opts.maxPages || 50
  const allItems = []
  let pageToken = ''

  for (let i = 0; i < maxPages; i++) {
    const path = `/open-apis/bitable/v1/apps/${encodeURIComponent(appToken)}/tables/${encodeURIComponent(tableId)}/records?page_size=500&field_names=true${pageToken ? `&page_token=${encodeURIComponent(pageToken)}` : ''}`
    const res = await apiCall('GET', path)
    if (!res.ok) return res
    const data = res.data?.data || {}
    const items = Array.isArray(data.items) ? data.items : []
    allItems.push(...items)
    if (!data.has_more || !data.page_token) break
    pageToken = String(data.page_token)
  }

  const cleanSummary = cleanEventSummary(eventSummary)
  const candidates = []
  for (const item of allItems) {
    const fields = item.fields || {}
    const caseName = String(fields['案件名称'] || '').trim()
    if (!caseName) continue
    const matches =
      String(eventSummary).includes(caseName) ||
      (cleanSummary && (caseName.includes(cleanSummary) || cleanSummary.includes(caseName)))
    if (!matches) continue
    const localPath = String(fields['本地路径'] || '').trim()
    const pathExists = localPath ? existsSync(localPath) : false
    const allowed = localPath ? isPathInsideRoots(localPath, allowedRoots) : false
    candidates.push({
      recordId: item.record_id || '',
      caseId: String(fields['案件ID'] || fields['case_id'] || item.record_id || caseName),
      caseName,
      localPath: localPath || null,
      pathExists,
      withinAllowedRoots: allowed,
      autoImportAllowed: false,
      importable: pathExists && allowed,
    })
  }
  return { ok: true, totalScanned: allItems.length, candidates }
}

/**
 * Normalizes a date ONLY if an explicit YYYY-MM-DD day is present.
 * Bare YYYY-MM strings (without an explicit day) return null so they do NOT
 * enter definite daily reminders!
 */
export function normalizeExplicitReminderDate(raw) {
  const trimmed = String(raw ?? '').trim()
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed)
  if (!m) return null
  const dateStr = `${m[1]}-${m[2]}-${m[3]}`
  const parsed = new Date(`${dateStr}T00:00:00Z`)
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== dateStr) return null
  return dateStr
}

/**
 * Groups pending items by caseId (never merging identical case names with different IDs)
 * and builds the daily reminder markdown message.
 */
export function buildDailyMessage(items = []) {
  const groups = new Map()
  const seen = new Set()
  for (const item of items) {
    const date = normalizeExplicitReminderDate(item.date || item.dueDate || item.start)
    if (!date) continue
    const caseId = String(item.caseId || item.id || 'unlinked')
    const caseName = String(item.caseName || caseId)
    const kind = String(item.kind || '待办')
    const content = String(item.content || item.title || '').trim()
    const dedupKey = `${caseId}|${date}|${kind}|${content}`
    if (seen.has(dedupKey)) continue
    seen.add(dedupKey)
    if (!groups.has(caseId)) groups.set(caseId, { caseId, caseName, items: [] })
    groups.get(caseId).items.push({ date, kind, content })
  }
  const groupList = [...groups.values()]
  const total = groupList.reduce((sum, g) => sum + g.items.length, 0)
  const lines = [`📋 **案件待办提醒**\n> ${groupList.length} 个案件 · ${total} 条待办即将到期`, '']
  for (const g of groupList) {
    lines.push(`**${g.caseName}**（${g.caseId} · ${g.items.length} 条）`)
    for (const it of g.items) {
      lines.push(it.content ? `- ${it.date} · ${it.kind} · ${it.content}` : `- ${it.date} · ${it.kind}`)
    }
    lines.push('')
  }
  lines.push(`⏰ 共 ${total} 条待办事项即将到期，请及时处理。`)
  return { text: lines.join('\n'), groupCount: groupList.length, itemCount: total, groups: groupList }
}

export function shouldSend(today, nowTime, targetTime, lastSentDate) {
  return String(nowTime) >= String(targetTime) && lastSentDate !== today
}

export async function sendDailyFeishuReminder({
  db,
  today,
  nowTime,
  targetTime = '09:00',
  channel = 'feishu-daily',
  items = [],
  keychain,
  fetchFn = globalThis.fetch,
  timeoutMs = 15_000,
}) {
  const windowKey = `daily:${today}`
  const existing = db.prepare('SELECT status FROM reminder_delivery WHERE event_id=? AND window_key=? AND channel=?')
    .get('feishu_daily_summary', windowKey, channel)
  if (existing && ['sent', 'unknown'].includes(existing.status)) {
    return { skipped: true, reason: existing.status === 'sent' ? 'already_sent_today' : 'previous_attempt_unknown_no_auto_retry' }
  }
  const lastSent = existing?.status === 'sent' ? today : null
  if (!shouldSend(today, nowTime, targetTime, lastSent)) {
    return { skipped: true, reason: 'before_target_time' }
  }
  const secret = keychain ? await keychain.get(FEISHU_WEBHOOK_KEYCHAIN_KEY) : null
  if (!secret) return { ok: false, skipped: true, error: 'feishu_webhook_unconfigured' }
  const target = validateFeishuWebhookTarget(secret)
  const msg = buildDailyMessage(items)
  if (msg.itemCount === 0) return { skipped: true, reason: 'no_explicit_dated_items' }

  const now = Date.now()
  db.prepare(`INSERT OR REPLACE INTO reminder_delivery(event_id,window_key,channel,status,queued_at,sent_at,viewed_at)
    VALUES(?,?,?,'queued',?,NULL,NULL)`).run('feishu_daily_summary', windowKey, channel, now)

  try {
    const res = await fetchFn(target.toString(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ msg_type: 'text', content: { text: msg.text } }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    const body = await res.text()
    const parsed = parseFeishuResponse(res.status, body, secret)
    if (!parsed.ok) {
      db.prepare("UPDATE reminder_delivery SET status='failed' WHERE event_id=? AND window_key=? AND channel=?")
        .run('feishu_daily_summary', windowKey, channel)
      return { ok: false, status: 'failed', error: parsed.error }
    }
    db.prepare("UPDATE reminder_delivery SET status='sent', sent_at=? WHERE event_id=? AND window_key=? AND channel=?")
      .run(Date.now(), 'feishu_daily_summary', windowKey, channel)
    return { ok: true, status: 'sent', groupCount: msg.groupCount, itemCount: msg.itemCount }
  } catch (err) {
    // Unknown transport/timeout outcome: record unknown and NEVER auto-retry.
    db.prepare("UPDATE reminder_delivery SET status='unknown' WHERE event_id=? AND window_key=? AND channel=?")
      .run('feishu_daily_summary', windowKey, channel)
    return {
      ok: false,
      status: 'unknown',
      retryable: false,
      error: boundedRedactedWebhookError(err?.name === 'TimeoutError' ? 'feishu_webhook_timeout_unknown' : String(err?.message || err), secret),
    }
  }
}
