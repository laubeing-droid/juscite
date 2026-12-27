/**
 * 法院短信送达文书链（一张网 zxfw.court.gov.cn 纯 API 路径）。
 *
 * 来源仓库：case-board（TabularRef/20261206_克隆/case-board）
 * 原路径：src-tauri/src/court_sms/mod.rs（parse_sms / normalize_case_no / fetch_zxfw_doc_list / download_doc）
 * 许可证：PolyForm Noncommercial License 1.0.0（Required Notice: Copyright © 2026 江苏协作参考(无锡)律师事务所 · 上游作者；见同目录 LICENSE-workspace-ref.txt，禁止改标为 MIT）
 *
 * 固定适配（P11-W55 / A0415）：
 *   1. URL 解析仅认白名单真实法院 origin（new URL().origin 精确比对，禁止 contains 域名判断）；缺参/伪域名/两链接混参具名「不支持」且零请求。
 *   2. 时效下载地址每次现取；校验 HTTP 状态与真实文件类型（拒收 HTML 登录页、伪 PDF、危险扩展名），失败不留伪件。
 *   3. 输出路径经 pathnorm 受控目录约束。
 *   4. 同送达/文书来源 ID 去重（不因文件名不同重复落盘）。
 *   5. 区分 download-only 与 archive-to-case 两动作；短信接收时间与法律送达认定分列显示，不自行认定送达日。
 */
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { sha256Hex } from './lib/shared.js'
import { loadSmsState, runDownloadJob, runRetryJob } from './infra/cloud/court-sms-jobs.js'

const require = createRequire(import.meta.url)
const pathnorm = require('./upstream/workspace-sync/pathnorm.js')

export const ALLOWED_COURT_ORIGINS = Object.freeze(['https://zxfw.court.gov.cn'])
const ZXFW_LIST_API = 'https://zxfw.court.gov.cn/yzw/yzw-zxfw-sdfw/api/v1/sdfw/getWsListBySdbhNew'
const BLOCKED_EXTENSIONS = new Set(['.exe', '.bat', '.cmd', '.ps1', '.sh', '.js', '.mjs', '.vbs', '.hta', '.html', '.htm', '.svg', '.msi', '.dll'])
const ALLOWED_EXTENSIONS = new Set(['.pdf', '.doc', '.docx', '.jpg', '.jpeg', '.png', '.bmp'])

const smsErr = (msg, code, status = 400) => Object.assign(new Error(msg), { code, status })

/** 案号归一化：去空白 + 全角括号转半角括号。 */
export function normalizeCaseNo(raw) {
  return String(raw ?? '').replace(/\s+/g, '').replaceAll('（', '(').replaceAll('）', ')')
}

const extractCourt = text => /【([^【】]*?法院)】/.exec(String(text ?? ''))?.[1] ?? null
const extractCaseNo = text => /[（(]\s*\d{4}\s*[）)]\s*[\u4e00-\u9fa5]{1,3}\s*\d{2,6}\s*[\u4e00-\u9fa5]{1,4}\s*\d+\s*号/.exec(String(text ?? ''))?.[0].trim() ?? null

function extractUrls(text) {
  const re = /https?:\/\/[^\s<>'"，。；、）)]+/gi
  const found = []
  let m
  while ((m = re.exec(String(text ?? ''))) !== null) found.push(m[0].replace(/[.,;:!?]+$/, ''))
  return found
}

function readLinkParams(urlObj) {
  const sp = urlObj.searchParams
  let sdbh = sp.get('sdbh') || '', qdbh = sp.get('qdbh') || '', sdsin = sp.get('sdsin') || ''
  // 支持 hash 路由中的查询串（如 /#/path?sdbh=...&qdbh=...&sdsin=...）
  if ((!sdbh || !qdbh || !sdsin) && urlObj.hash?.includes('?')) {
    const hashSp = new URLSearchParams(urlObj.hash.slice(urlObj.hash.indexOf('?') + 1))
    sdbh ||= hashSp.get('sdbh') || ''
    qdbh ||= hashSp.get('qdbh') || ''
    sdsin ||= hashSp.get('sdsin') || ''
  }
  const clean = v => (/^[0-9a-zA-Z_-]+$/.test(v) ? v : '')
  return { sdbh: clean(sdbh), qdbh: clean(qdbh), sdsin: clean(sdsin) }
}

/**
 * 解析法院送达短信：仅认精确白名单 origin 且参数必须来自同一链接。
 * 缺链接 / 伪域名 / 参数跨两链接混用一律返回 supported:false（零请求）。
 */
export function parseSms(text, { allowedOrigins = ALLOWED_COURT_ORIGINS } = {}) {
  const raw = String(text ?? '')
  const court = extractCourt(raw), caseNo = extractCaseNo(raw)
  const normalizedCaseNo = caseNo ? normalizeCaseNo(caseNo) : null
  const urls = extractUrls(raw)
  const unsupported = reason => ({ court, caseNo, normalizedCaseNo, link: null, links: [], supported: false, reason })
  if (!urls.length) return unsupported('不支持：短信中缺少法院送达链接')
  const validLinks = [], partialKeys = new Set()
  let hasSpoofedOrigin = false, hasPartialParams = false
  for (const u of urls) {
    let parsed
    try { parsed = new URL(u) } catch { continue }
    if (!allowedOrigins.includes(parsed.origin)) { hasSpoofedOrigin = true; continue }
    const { sdbh, qdbh, sdsin } = readLinkParams(parsed)
    const present = [sdbh && 'sdbh', qdbh && 'qdbh', sdsin && 'sdsin'].filter(Boolean)
    if (present.length === 3) validLinks.push({ sdbh, qdbh, sdsin, origin: parsed.origin, url: u })
    else if (present.length > 0) { hasPartialParams = true; for (const k of present) partialKeys.add(k) }
  }
  if (!validLinks.length) {
    if (hasPartialParams && partialKeys.size === 3) return unsupported('不支持：检测到两链接混参，拒绝拼装请求参数')
    if (hasSpoofedOrigin && !hasPartialParams) return unsupported('不支持：非白名单法院 origin（伪域名已拦截）')
    return unsupported('不支持：送达链接缺少完整签名参数（sdbh/qdbh/sdsin）')
  }
  // 若出现两链接各自半截参数，即便别的文本干扰也不混用；validLinks 本身仅来自同一完整 URL
  return { court, caseNo, normalizedCaseNo, link: validLinks[0], links: validLinks, supported: true, reason: null }
}

function sniffMimeType(buf) {
  if (!buf || buf.length < 4) return 'unknown'
  if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46 && buf[4] === 0x2d) return 'pdf'
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg'
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png'
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) return 'zip_office'
  if (buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0) return 'ole_office'
  if (buf[0] === 0x42 && buf[1] === 0x4d) return 'bmp'
  const head = buf.subarray(0, Math.min(buf.length, 512)).toString('utf8').trimStart().toLowerCase()
  return ['<!doctype html', '<html', '<head', '<script'].some(p => head.startsWith(p)) ? 'html' : 'unknown'
}

function sanitizeFileName(name, fallbackExt = '.pdf') {
  const base = basename(String(name ?? 'document')).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').trim() || 'document'
  return extname(base) ? base : base + fallbackExt
}

function assertDownloadedPayload(buf, contentType, safeExt) {
  const mime = sniffMimeType(buf)
  if (contentType.includes('text/html') || mime === 'html') throw smsErr('拒收 HTML 登录页或错误页，未落盘伪文件', 'html_login_page_rejected', 422)
  const checks = [
    ['.pdf', 'pdf', '拒收伪 PDF：文件头不是 %PDF-，未落盘', 'fake_pdf_rejected'],
    ['.docx', 'zip_office', '拒收伪 DOCX：文件头不匹配', 'invalid_docx_rejected'],
    ['.jpg', 'jpeg', '拒收伪 JPG：文件头不匹配', 'invalid_image_rejected'],
    ['.jpeg', 'jpeg', '拒收伪 JPG：文件头不匹配', 'invalid_image_rejected'],
    ['.png', 'png', '拒收伪 PNG：文件头不匹配', 'invalid_image_rejected'],
  ]
  for (const [ext, expected, msg, code] of checks) if (safeExt === ext && mime !== expected) throw smsErr(msg, code, 422)
  return mime
}

/**
 * 调一张网接口拉取送达文书清单（每次现取时效下载链接 wjlj）。
 */
export async function fetchZxfwDocList(link, { fetchImpl = globalThis.fetch, endpoint = ZXFW_LIST_API, allowMockUrl = false, signal, timeoutMs = 40000 } = {}) {
  if (!link?.sdbh || !link?.qdbh || !link?.sdsin) throw smsErr('缺少完整的送达链接参数（sdbh/qdbh/sdsin）', 'unsupported_link', 400)
  const epUrl = new URL(endpoint)
  if (!allowMockUrl && !ALLOWED_COURT_ORIGINS.includes(epUrl.origin)) throw smsErr(`拒绝请求非白名单法院 origin: ${epUrl.origin}`, 'origin_not_allowed', 403)
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(new Error('timeout')), timeoutMs)
  const combined = signal ? AbortSignal.any([signal, ctrl.signal]) : ctrl.signal
  try {
    const resp = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://zxfw.court.gov.cn', referer: 'https://zxfw.court.gov.cn/zxfw/' },
      body: JSON.stringify({ sdbh: link.sdbh, qdbh: link.qdbh, sdsin: link.sdsin }),
      signal: combined,
    })
    const text = await resp.text()
    if (!resp.ok) throw smsErr(`一张网返回 HTTP ${resp.status}: ${text.slice(0, 200)}`, 'upstream_http_error', 502)
    let parsed
    try { parsed = JSON.parse(text) } catch { throw smsErr('一张网响应非 JSON', 'upstream_invalid_json', 502) }
    if (parsed?.code !== 200) throw smsErr(`一张网业务错误(code=${parsed?.code}): ${parsed?.msg || '未知'}`, 'upstream_business_error', 502)
    return (Array.isArray(parsed?.data) ? parsed.data : []).map((d, idx) => ({
      sourceDocId: String(d.id ?? d.docId ?? d.c_wsid ?? `${link.sdbh}:${idx}`),
      deliveryId: String(link.sdbh),
      name: String(d.c_wsmc ?? d.name ?? `文书_${idx + 1}`),
      ext: String(d.c_wjgs ?? d.ext ?? 'pdf').replace(/^\./, '').toLowerCase() || 'pdf',
      wjlj: String(d.wjlj ?? ''),
      court: d.c_fymc ?? d.court ?? null,
    }))
  } finally { clearTimeout(timer) }
}

/**
 * 下载单份文书到受控输出目录。
 * 拒收 HTML 登录页、伪 PDF、危险扩展名；失败不留伪件。
 */
export async function downloadDoc(doc, { outputDir, fetchImpl = globalThis.fetch, signal, timeoutMs = 40000 } = {}) {
  const urlStr = String(doc?.wjlj ?? '').trim()
  if (!urlStr) throw smsErr('文书缺少下载地址(wjlj)', 'missing_download_url', 400)
  if (!outputDir) throw smsErr('缺少受控输出目录', 'output_dir_required', 400)
  const safeExt = '.' + String(doc?.ext || 'pdf').replace(/^\./, '').toLowerCase()
  if (BLOCKED_EXTENSIONS.has(safeExt) || !ALLOWED_EXTENSIONS.has(safeExt)) throw smsErr(`拒收危险或不支持的文件扩展名: ${safeExt}`, 'disallowed_extension', 400)
  const root = resolve(outputDir)
  mkdirSync(root, { recursive: true })
  const rawFileName = sanitizeFileName(`${doc?.name || 'document'}${extname(doc?.name || '') ? '' : safeExt}`, safeExt)
  const targetName = pathnorm.checkSegment(rawFileName, pathnorm.MODE_NEW)
  const dest = join(root, targetName)
  if (!resolve(dest).startsWith(root)) throw smsErr('输出路径越界已拦截', 'path_outside_root', 403)
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(new Error('timeout')), timeoutMs)
  const combined = signal ? AbortSignal.any([signal, ctrl.signal]) : ctrl.signal
  const tmpPath = dest + '.part-' + randomUUID().slice(0, 8)
  try {
    const resp = await fetchImpl(urlStr, { method: 'GET', signal: combined })
    if (resp.status === 403 || resp.status === 410) throw smsErr(`下载链接已过期或失效 (HTTP ${resp.status})，请重新拉取`, 'link_expired', resp.status)
    if (!resp.ok) throw smsErr(`下载文书 HTTP ${resp.status}`, 'download_http_error', 502)
    const buf = Buffer.from(await resp.arrayBuffer())
    const mimeDetected = assertDownloadedPayload(buf, String(resp.headers.get('content-type') || '').toLowerCase(), safeExt)
    writeFileSync(tmpPath, buf, { mode: 0o600 })
    renameSync(tmpPath, dest)
    return { path: dest, fileName: targetName, bytes: buf.length, sha256: sha256Hex(buf), mimeDetected }
  } catch (err) {
    try { if (existsSync(tmpPath)) unlinkSync(tmpPath) } catch { /* ignore */ }
    throw err
  } finally { clearTimeout(timer) }
}

export function createCourtSmsService({ dataDir, fetchImpl = globalThis.fetch, archivePort = null, allowMockUrl = false, listEndpoint = ZXFW_LIST_API, timeoutMs = 40000 } = {}) {
  const storeDir = join(resolve(dataDir), 'court-sms')
  const storePath = join(storeDir, 'jobs.json')
  const defaultOutDir = join(storeDir, 'downloads')
  mkdirSync(defaultOutDir, { recursive: true })
  const st = { storePath, defaultOutDir, fetchImpl, archivePort, allowMockUrl, listEndpoint, timeoutMs, activeControllers: new Map(), parseSms, fetchZxfwDocList, downloadDoc }
  return {
    parseSms, normalizeCaseNo, storePath,
    fetchZxfwDocList: (link, opts) => fetchZxfwDocList(link, { fetchImpl, endpoint: listEndpoint, allowMockUrl, timeoutMs, ...opts }),
    downloadDoc: (doc, opts) => downloadDoc(doc, { fetchImpl, timeoutMs, ...opts }),
    downloadJob: opts => runDownloadJob(st, opts),
    retryJob: (jobId, opts) => runRetryJob(st, jobId, opts),
    cancelJob(jobId) {
      const id = String(jobId ?? ''), ctrl = st.activeControllers.get(id)
      if (ctrl) ctrl.abort(new Error('cancelled'))
      return { cancelled: Boolean(ctrl), id }
    },
    getJobs(jobId) {
      const { jobs } = loadSmsState(storePath)
      return jobId ? (jobs.find(j => j.id === String(jobId)) || null) : jobs.slice(-100).reverse()
    },
  }
}

export function mountCourtSms(ctx, { dataDir, archive, fetchImpl, allowMockUrl, listEndpoint, timeoutMs } = {}) {
  const service = createCourtSmsService({ dataDir, archivePort: archive, fetchImpl, allowMockUrl, listEndpoint, timeoutMs })
  const route = (path, methods, fn) => ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-workspace' + path, methods, requestBody: 'buffered',
    async fetch(request) {
      const headers = { 'cache-control': 'no-store' }
      const reply = (val, status = 200) => request.method === 'HEAD' ? new Response(null, { status, headers }) : Response.json(val, { status, headers })
      try {
        const input = request.method === 'POST' ? await request.json() : Object.fromEntries(new URL(request.url).searchParams)
        return reply(await fn(input, request), 200)
      } catch (err) {
        return reply({ ok: false, code: err?.code || 'court_sms_error', error: err?.message || 'court_sms_error' }, err?.status || 400)
      }
    },
  }))
  route('/court-sms/parse', ['POST'], async input => ({ ok: true, ...service.parseSms(input?.text ?? input?.smsText ?? '') }))
  route('/court-sms/list', ['POST'], async (input, req) => {
    const link = input?.link || service.parseSms(input?.text ?? input?.smsText ?? '').link
    if (!link) throw smsErr('不支持：缺少有效法院送达链接', 'unsupported_link', 400)
    return { ok: true, docs: await service.fetchZxfwDocList(link, { signal: req.signal }) }
  })
  route('/court-sms/download', ['POST'], (input, req) => service.downloadJob({ ...input, action: 'download-only', signal: req.signal }))
  route('/court-sms/archive', ['POST'], (input, req) => service.downloadJob({ ...input, action: 'archive-to-case', signal: req.signal }))
  route('/court-sms/jobs', ['GET', 'HEAD'], q => {
    if (q?.id) {
      const job = service.getJobs(q.id)
      if (!job) throw smsErr('任务不存在', 'job_not_found', 404)
      return { ok: true, job }
    }
    return { ok: true, jobs: service.getJobs() }
  })
  route('/court-sms/jobs/retry', ['POST'], (input, req) => service.retryJob(input?.id, { signal: req.signal }))
  route('/court-sms/jobs/cancel', ['POST'], input => ({ ok: true, ...service.cancelJob(input?.id) }))
  return service
}
