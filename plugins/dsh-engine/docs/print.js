/**
 * 打印桩与打印机收藏（P11-W52 / A0546）。
 *
 * 来源登记（许可义务，见 plugins/dsh-engine/PROVENANCE.md P11-W52 节）：
 * - 来源仓库：wopi-spec（AGPL-3.0）wopi-spec-client/src/main/java/com/jdimension/
 *   wopiSpec/client/print/ —— PrintStubGenerator.java（ArchiveFileStub/ReviewsStub/
 *   ReviewsDetail/AddressDetail 字段映射与 null→空串、排序语义）、PrinterFavorites.java
 *   （按打印机名唯一化、取消收藏保自定义 label 的 unselectedLabels 语义、快照对账
 *   availableNonDefaultFavorites「不在快照=不在线」）、ArchiveFilePanel.java:7563
 *   （来源线索）。本文件为**字段映射转写**（未复制任何 Java 代码；AGPL 义务按
 *   「引用文件」登记，不是逐字复制件）。
 * - 桩数据从现 cases 公开面读（businessRequest → /api/juscite-cases/workbench/case），
 *   复查项从现 schedule-links 公开面读（/api/juscite-schedule-links/deadlines?caseId=）；
 *   打印投递不走本模块——页面经 shell print:system（真实系统打印对话框）投递，
 *   PDF 输出沿原件 OnlyOffice/x2t 主路径（P02-W07），HTML 桩仅供案件/联系人/复查页预览。
 * - 收藏存现 docs 库（插件侧持久面；「现 settings」在插件进程内即本库偏好表）。
 */

import { nowIso, readJson } from './shared/utils.js'

const FAX_PLACEHOLDER = '                         ' // wopi-spec 空 fax/phone/mobile 的 25 空格占位（原件语义）
const TASK_TYPES = ['handakte', 'documents', 'reviews']
const normalizeTaskType = (value) => {
  const text = String(value ?? '').trim().toLowerCase()
  return TASK_TYPES.includes(text) ? text : 'handakte'
}
const str = (value) => (value === null || value === undefined ? '' : String(value))
const emptyToPlaceholder = (value) => (str(value).trim() === '' ? FAX_PLACEHOLDER : str(value))

/**
 * 案件档案桩（ArchiveFileStub 字段集与顺序逐项转写）：
 * claimNumber/claimValue/fileNumber/name/notice/reason/lawyer/assistant + parties + reviews。
 */
function buildCaseStub({ caseRow, parties, reviews, contact, taskType, generatedAt }) {
  const stub = {
    claimNumber: '', claimValue: 0, fileNumber: str(caseRow?.id), name: str(caseRow?.title),
    notice: str(caseRow?.remark ?? caseRow?.notes ?? ''), reason: str(caseRow?.summary ?? ''),
    lawyer: '', assistant: '', taskType: normalizeTaskType(taskType),
    searchCriteria: `案件=${str(caseRow?.id)} 任务类=${normalizeTaskType(taskType)} 生成时间=${generatedAt}`,
    parties: [], reviews: Array.isArray(reviews) ? reviews : [],
  }
  for (const party of Array.isArray(parties) ? parties : []) {
    stub.parties.push({
      city: str(contact?.profile?.city ?? ''), company: str(contact?.name && party.client_id ? contact.name : ''),
      country: str(contact?.profile?.country ?? ''), email: str(contact?.profile?.email ?? ''),
      fax: emptyToPlaceholder(contact?.profile?.fax), firstName: str(party.client_name ?? ''),
      name: str(party.name), phone: emptyToPlaceholder(contact?.profile?.phone),
      mobile: emptyToPlaceholder(contact?.profile?.mobile), street: str(contact?.profile?.street ?? ''),
      streetNumber: str(contact?.profile?.streetNumber ?? ''), website: str(contact?.profile?.website ?? ''),
      zipCode: str(contact?.profile?.zipCode ?? ''), reference: str(party.role ?? ''),
      contact: str(contact?.contact ?? ''), partyType: str(party.role ?? ''),
    })
  }
  return stub
}

/** 复查项桩（ReviewsDetail 字段集与顺序逐项转写）。 */
function reviewDetail(caseRow, deadline) {
  return {
    doneStatus: str(deadline?.status) === 'done' ? '已办' : '未办',
    fileName: str(caseRow?.title), assignee: str(deadline?.assignee ?? ''), fileNumber: str(caseRow?.id),
    reviewTypeName: str(deadline?.kind ?? 'deadline') === 'deadline' ? '期限' : str(deadline?.kind),
    reviewDate: str(deadline?.dueDate ?? ''), reviewReason: str(deadline?.title ?? ''),
  }
}

/** 打印桩可预览 HTML（表格字段顺序=桩字段顺序）。 */
function renderStubHtml(stub) {
  const esc = (value) => str(value).replace(/[<>&]/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[ch] ?? ch)
  const rows = Object.entries(stub)
    .filter(([key]) => !['parties', 'reviews'].includes(key))
    .map(([key, value]) => `<tr><th>${esc(key)}</th><td>${esc(value)}</td></tr>`).join('')
  const partyRows = stub.parties.map((party, index) => `<tr><th>${index + 1}</th>${Object.values(party).map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')
  const reviewRows = stub.reviews.map((review) => `<tr>${Object.values(review).map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>打印桩 ${esc(stub.name)}</title>`
    + '<style>body{font-family:system-ui,sans-serif;margin:24px;color:#1f2329}table{border-collapse:collapse;width:100%;margin-bottom:20px}'
    + 'th,td{border:1px solid #d5d9de;padding:6px 10px;text-align:left;vertical-align:top}th{background:#f2f4f7;width:12em}</style></head><body>'
    + `<h1>打印桩 · ${esc(stub.name)}</h1><table>${rows}</table>`
    + '<h2>当事人</h2><table><tr><th>#</th><th>city</th><th>company</th><th>country</th><th>email</th><th>fax</th><th>firstName</th><th>name</th><th>phone</th><th>mobile</th><th>street</th><th>streetNumber</th><th>website</th><th>zipCode</th><th>reference</th><th>contact</th><th>partyType</th></tr>'
    + partyRows + '</table>'
    + '<h2>复查项</h2><table><tr><th>doneStatus</th><th>fileName</th><th>assignee</th><th>fileNumber</th><th>reviewTypeName</th><th>reviewDate</th><th>reviewReason</th></tr>'
    + reviewRows + '</table></body></html>'
}

const rowOf = (db, name, type) => db.prepare('SELECT printer_name, task_type, display_label, selected FROM print_printer_favorites WHERE printer_name=? AND task_type=?').get(name, type) ?? null
const loadFavorites = (db) => db.prepare('SELECT printer_name, task_type, display_label, selected FROM print_printer_favorites ORDER BY created_at, printer_name').all()

function saveFavorite(db, { printerName, taskType, displayLabel }) {
  const name = str(printerName).trim()
  if (!name) throw new Error('printer_name_required')
  const type = normalizeTaskType(taskType)
  db.prepare(`INSERT INTO print_printer_favorites(printer_name, task_type, display_label, selected, created_at)
    VALUES(?,?,?,?,?) ON CONFLICT(printer_name, task_type)
    DO UPDATE SET display_label=excluded.display_label, selected=1`).run(name, type, str(displayLabel).trim(), 1, nowIso())
  return rowOf(db, name, type)
}

function unfavorite(db, { printerName, taskType }) {
  const name = str(printerName).trim()
  if (!name) throw new Error('printer_name_required')
  const type = normalizeTaskType(taskType)
  db.prepare('UPDATE print_printer_favorites SET selected=0 WHERE printer_name=? AND task_type=?').run(name, type)
  return rowOf(db, name, type)
}

function reconcileFavorites(rows, printerNames) {
  const online = new Set((Array.isArray(printerNames) ? printerNames : []).map((name) => String(name)))
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    printerName: row.printer_name, taskType: row.task_type, displayLabel: row.display_label ?? '',
    selected: row.selected === 1, online: online.has(row.printer_name),
  }))
}

async function fetchStubPayload(businessRequest, { caseId, contactId, taskType }, headers, signal) {
  const caseRes = await businessRequest('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?id=' + encodeURIComponent(caseId), undefined, headers, signal)
  if (!caseRes?.case?.id) throw new Error('case_not_found')
  const contact = contactId
    ? (await businessRequest('/v1/dsh/plugin-api/api/juscite-cases/clients/profile?id=' + encodeURIComponent(contactId), undefined, headers, signal))?.client ?? null
    : null
  let deadlines = []
  try {
    const res = await businessRequest('/v1/dsh/plugin-api/api/juscite-schedule-links/deadlines?caseId=' + encodeURIComponent(caseId), undefined, headers, signal)
    deadlines = Array.isArray(res?.deadlines) ? res.deadlines : []
  } catch { /* schedule-links 未挂载/不可达时复查项如实为空 */ }
  const reviews = deadlines.map((deadline) => reviewDetail(caseRes.case, deadline))
  const stub = buildCaseStub({ caseRow: caseRes.case, parties: caseRes.parties, reviews, contact, taskType, generatedAt: nowIso() })
  return { stub, html: renderStubHtml(stub) }
}

/** 打印桩路由/工具注册（docs/index.js apply 内挂载）。 */
export function registerPrintTools(ctx, { apiRoute, defineTool, json, businessRequest, db }) {
  db.exec(`CREATE TABLE IF NOT EXISTS print_printer_favorites(
    printer_name TEXT NOT NULL, task_type TEXT NOT NULL, display_label TEXT NOT NULL DEFAULT '',
    selected INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, PRIMARY KEY(printer_name, task_type)
  )`)
  apiRoute('/print/stub', ['POST'], async (request) => {
    const body = await readJson(request, {}), caseId = str(body?.caseId).trim()
    if (!caseId) return json({ ok: false, error: 'caseId_required' }, 400)
    const out = await fetchStubPayload(businessRequest, { caseId, contactId: str(body?.contactId).trim(), taskType: normalizeTaskType(body?.taskType) }, request.headers, request.signal)
    return json({ ok: true, ...out })
  })
  apiRoute('/print/favorites', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const body = await readJson(request, {})
      return json({ ok: true, favorite: saveFavorite(db, { printerName: body?.printerName, taskType: body?.taskType, displayLabel: body?.displayLabel }) })
    }
    const printerNames = (new URL(request.url).searchParams.get('printers') ?? '').split('\n').map((n) => n.trim()).filter(Boolean)
    const rows = loadFavorites(db)
    return json({ ok: true, favorites: printerNames.length ? reconcileFavorites(rows, printerNames) : rows })
  })
  apiRoute('/print/favorites/delete', ['POST'], async (request) => {
    const body = await readJson(request, {})
    return json({ ok: true, favorite: unfavorite(db, { printerName: body?.printerName, taskType: body?.taskType }) })
  })
  ctx.tools.register(defineTool({
    name: 'print_case_stub',
    description: '按所选案件生成打印桩（案件/当事人/复查项字段表，可预览 HTML）。用户说「打印案件档案/出一份打印桩」时使用；'
      + '真实打印由用户在预览页点「打印」走系统打印对话框投递，本工具不直接驱动打印机。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id（来自 cases 案件列表）.' },
      task_type: { type: 'string', description: '任务类：handakte（默认）/documents/reviews，按任务类记忆打印机偏好.' },
    },
    execute: async (args, opts) => {
      const caseId = str(args?.case_id).trim()
      if (!caseId) throw new Error('缺少案件 id')
      return fetchStubPayload(businessRequest, { caseId, contactId: '', taskType: args?.task_type }, ctx.connection.requestHeaders?.() ?? {}, opts?.signal)
    },
    presentCall: () => ({ card: 'generic', title: '生成打印桩', kind: 'read' }),
  }))
}

export { buildCaseStub, loadFavorites, reconcileFavorites, renderStubHtml, reviewDetail, saveFavorite, TASK_TYPES, unfavorite }
