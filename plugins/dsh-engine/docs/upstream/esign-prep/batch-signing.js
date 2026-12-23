/**
 * P14-W12（A0503 / C032 / A0277 / A0444）：批量签署并发池、失败汇总与通知邮件草稿模板。
 *
 * 来源：Esign（**AGPL-3.0**，见同目录 `LICENSE.txt` / `SOURCE.md`，**不得标为 MIT**）。
 * 原路径参考：
 * - `apps/EsignServer/cloud/parsefunction/createBatchDocs.js:14-32`（`mapWithConcurrency`）
 * - `apps/EsignServer/cloud/parsefunction/createBatchDocs.js:45-88`（`sendOwnerSummaryEmail` 汇总文本组装段）
 * - `apps/EsignServer/cloud/parsefunction/pdf/PDF.js:155-309`（通知邮件变量插值与文件名规则）
 *
 * 适配说明：
 * 1. 移除 Parse ACL / 计费 / 请求头域名 / Base64 登录链接 / axios 直发；
 * 2. 修复 `false` 被 `|| true` 覆盖的顺序缺陷；`generateId` 由调用方注入；
 * 3. 并发上限固定 `MAX_BATCH_CONCURRENCY = 5`，每行独立捕获错误，绝不「只提交第一份」；
 * 4. 汇总邮件含前 50 条失败明细与总数，同时导出完整 CSV 清单（如 60/60 行全量）；
 * 5. 不把所有参与人邮箱意外写入 `to`，`cc`/`bcc`/`replyTo` 各自独立。
 */
import { randomUUID } from 'node:crypto'

export const MAX_BATCH_CONCURRENCY = 5
export const SUMMARY_FAILURE_PREVIEW_LIMIT = 50

/** Esign createBatchDocs.js:14-32 有序并发池（上限固定 5）。 */
export async function mapWithConcurrency(items, concurrency, fn) {
  const list = Array.isArray(items) ? items : []
  const cap = Math.min(MAX_BATCH_CONCURRENCY, Math.max(1, Math.floor(Number(concurrency) || MAX_BATCH_CONCURRENCY)))
  const results = new Array(list.length)
  let idx = 0

  async function worker() {
    while (true) {
      const current = idx++
      if (current >= list.length) return
      results[current] = await fn(list[current], current)
    }
  }

  const workers = []
  for (let i = 0; i < Math.min(cap, list.length); i += 1) {
    workers.push(worker())
  }
  await Promise.all(workers)
  return results
}

/** 适配 sendOwnerSummaryEmail（去掉 Parse/axios，仅做确定性汇总组装；修复 false 顺序）。 */
export function buildOwnerSummary({
  ownerEmail = '',
  ownerName = '',
  total = 0,
  created = 0,
  failed = 0,
  cancelled = 0,
  unknown = 0,
  failedList = [],
  sendSummary = false,
  generateId = () => randomUUID(),
} = {}) {
  // Explicitly preserve false without `|| true` override bug
  const shouldSend = sendSummary === true
  const previewFailures = (Array.isArray(failedList) ? failedList : []).slice(0, SUMMARY_FAILURE_PREVIEW_LIMIT)
  const overflowCount = Math.max(0, (Array.isArray(failedList) ? failedList.length : 0) - previewFailures.length)
  const subject = `Bulk send finished: ${failed} of ${total} failed to create`
  const lines = [
    `Hi ${ownerName || 'Owner'},`,
    '',
    'Your bulk send processing is complete.',
    `Total requested: ${total}`,
    `Created: ${created}`,
    `Failed: ${failed}`,
    `Cancelled: ${cancelled}`,
    `Unknown (SMTP disconnected): ${unknown}`,
    '',
    'Failure details:',
  ]
  if (previewFailures.length === 0) {
    lines.push('No failures.')
  } else {
    for (const f of previewFailures) {
      const rowNo = Number(f.index ?? f.rowIndex ?? 0) + 1
      lines.push(`- #${rowNo}: ${String(f.error || 'unknown_error').slice(0, 200)}`)
    }
    if (overflowCount > 0) {
      lines.push(`…and ${overflowCount} more.`)
    }
  }
  return {
    id: generateId(),
    to: ownerEmail ? [ownerEmail] : [],
    subject,
    text: lines.join('\n'),
    shouldSend,
    total,
    created,
    failed,
    cancelled,
    unknown,
    previewFailureCount: previewFailures.length,
    totalFailureCount: Array.isArray(failedList) ? failedList.length : 0,
    overflowCount,
    previewFailures,
  }
}

export function exportBatchFailureCsv(rows = []) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const header = ['row_index', 'row_id', 'status', 'recipient_email', 'request_id', 'message_id', 'error'].join(',')
  const body = (Array.isArray(rows) ? rows : []).map((r, i) => [
    esc(r.row_index ?? i),
    esc(r.row_id ?? ''),
    esc(r.status ?? ''),
    esc(r.recipient_email ?? ''),
    esc(r.request_id ?? ''),
    esc(r.message_id ?? ''),
    esc(r.error ?? ''),
  ].join(','))
  return [header, ...body].join('\n')
}

export function interpolateTemplate(tpl = '', vars = {}) {
  return String(tpl || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, k) => {
    if (!Object.prototype.hasOwnProperty.call(vars, k)) return `{{${k}}}`
    return String(vars[k] ?? '')
  })
}

export function buildNotificationDraft({
  eventType = 'signed',
  requestTitle = '签署文件',
  signerName = '',
  ownerEmail = '',
  cc = [],
  bcc = [],
  replyTo = '',
  subjectTemplate = '',
  bodyTemplate = '',
  filenameTemplate = '{{title}}-{{event}}.pdf',
  attachmentRefs = [],
  variables = {},
} = {}) {
  const vars = {
    title: requestTitle,
    signer: signerName,
    event: eventType,
    ...variables,
  }
  const missingVars = []
  const checkTpl = (raw) => {
    for (const m of String(raw || '').matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)) {
      if (!Object.prototype.hasOwnProperty.call(vars, m[1]) || vars[m[1]] === undefined) {
        missingVars.push(m[1])
      }
    }
  }
  const defaultSubj = eventType === 'completed'
    ? `签署已完成：{{title}}`
    : eventType === 'reminder'
      ? `签署催签提醒：{{title}}`
      : `签署进度通知：{{signer}} 已签署 {{title}}`
  const defaultBody = eventType === 'completed'
    ? `您好，文书《{{title}}》已全部签署完成，随附固定归档签署件与完成证书。`
    : eventType === 'reminder'
      ? `您好，文书《{{title}}》尚未完成签署，请尽快处理。`
      : `您好，{{signer}} 已完成文书《{{title}}》的签署。`
  const sTpl = subjectTemplate || defaultSubj
  const bTpl = bodyTemplate || defaultBody
  checkTpl(sTpl)
  checkTpl(bTpl)
  const cleanList = (v) => (Array.isArray(v) ? v : v ? [v] : []).map((x) => String(x || '').trim()).filter(Boolean)
  const toList = cleanList(ownerEmail)
  const ccList = cleanList(cc).filter((x) => !toList.includes(x))
  const bccList = cleanList(bcc).filter((x) => !toList.includes(x) && !ccList.includes(x))
  const filename = interpolateTemplate(filenameTemplate, vars).replace(/[\\/:*?"<>|]+/g, '_')
  return {
    to: toList,
    cc: ccList,
    bcc: bccList,
    replyTo: String(replyTo || '').trim(),
    subject: interpolateTemplate(sTpl, vars),
    text: interpolateTemplate(bTpl, vars),
    filename,
    attachmentRefs: Array.isArray(attachmentRefs) ? attachmentRefs : [],
    missingVars: [...new Set(missingVars)],
  }
}
