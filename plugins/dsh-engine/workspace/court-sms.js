/**
 * 法院短信送达文书链（一张网 zxfw.court.gov.cn 纯 API 路径）。
 *
 * 来源仓库：case-board（case-ref/20261206_克隆/case-board）
 * 原路径：src-tauri/src/court_sms/mod.rs（parse_sms / normalize_case_no / fetch_zxfw_doc_list / download_doc）
 * 许可证：PolyForm Noncommercial License 1.0.0（Required Notice: Copyright © 2026 江苏case-ref(无锡)律师事务所 · case-ref；见同目录 LICENSE-case-ref.txt，禁止改标为 MIT）
 *
 * 固定适配（P11-W55 / A0415）：
 *   1. URL 解析仅认白名单真实法院 origin（new URL().origin 精确比对，禁止 contains 域名判断）；缺参/伪域名/两链接混参具名「不支持」且零请求。
 *   2. 时效下载地址每次现取；校验 HTTP 状态与真实文件类型（拒收 HTML 登录页、伪 PDF、危险扩展名），失败不留伪件。
 *   3. 输出路径经 pathnorm 受控目录约束。
 *   4. 同送达/文书来源 ID 去重（不因文件名不同重复落盘）。
 *   5. 区分 download-only 与 archive-to-case 两动作；短信接收时间与法律送达认定分列显示，不自行认定送达日。
 */
import { createRequire } from 'node:module'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'

const require = createRequire(import.meta.url)
const pathnorm = require('./upstream/workspace-sync/pathnorm.js')

export const ALLOWED_COURT_ORIGINS = Object.freeze(['https://zxfw.court.gov.cn'])
const ZXFW_LIST_API = 'https://zxfw.court.gov.cn/yzw/yzw-zxfw-sdfw/api/v1/sdfw/getWsListBySdbhNew'
const BLOCKED_EXTENSIONS = new Set(['.exe', '.bat', '.cmd', '.ps1', '.sh', '.js', '.mjs', '.vbs', '.hta', '.html', '.htm', '.svg', '.msi', '.dll'])
const ALLOWED_EXTENSIONS = new Set(['.pdf', '.doc', '.docx', '.jpg', '.jpeg', '.png', '.bmp'])

/** 案号归一化：去空白 + 全角括号转半角括号。 */
export function normalizeCaseNo(raw) {
  return String(raw ?? '')
    .replace(/\s+/g, '')
    .replaceAll('（', '(')
    .replaceAll('）', ')')
}

function extractCourt(text) {
  const m = /【([^【】]*?法院)】/.exec(String(text ?? ''))
  return m ? m[1] : null
}

function extractCaseNo(text) {
  const m = /[（(]\s*\d{4}\s*[）)]\s*[\u4e00-\u9fa5]{1,3}\s*\d{2,6}\s*[\u4e00-\u9fa5]{1,4}\s*\d+\s*号/.exec(String(text ?? ''))
  return m ? m[0].trim() : null
}

function extractUrls(text) {
  const re = /https?:\/\/[^\s<>'"，。；、）)]+/gi
  const found = []
  let m
  while ((m = re.exec(String(text ?? ''))) !== null) {
    found.push(m[0].replace(/[.,;:!?]+$/, ''))
  }
  return found
}

function readLinkParams(urlObj) {
  const sp = urlObj.searchParams
  let sdbh = sp.get('sdbh') || ''
  let qdbh = sp.get('qdbh') || ''
  let sdsin = sp.get('sdsin') || ''
  // 支持 hash 路由中的查询串（如 /#/path?sdbh=...&qdbh=...&sdsin=...）
  if ((!sdbh || !qdbh || !sdsin) && urlObj.hash && urlObj.hash.includes('?')) {
    const hashSp = new URLSearchParams(urlObj.hash.slice(urlObj.hash.indexOf('?') + 1))
    sdbh = sdbh || hashSp.get('sdbh') || ''
    qdbh = qdbh || hashSp.get('qdbh') || ''
    sdsin = sdsin || hashSp.get('sdsin') || ''
  }
  const clean = (v) => (/^[0-9a-zA-Z_-]+$/.test(v) ? v : '')
  return { sdbh: clean(sdbh), qdbh: clean(qdbh), sdsin: clean(sdsin) }
}

/**
 * 解析法院送达短信：仅认精确白名单 origin 且参数必须来自同一链接。
 * 缺链接 / 伪域名 / 参数跨两链接混用一律返回 supported:false（零请求）。
 */
export function parseSms(text, { allowedOrigins = ALLOWED_COURT_ORIGINS } = {}) {
  const raw = String(text ?? '')
  const court = extractCourt(raw)
  const caseNo = extractCaseNo(raw)
  const normalizedCaseNo = caseNo ? normalizeCaseNo(caseNo) : null
  const urls = extractUrls(raw)

  if (!urls.length) {
    return { court, caseNo, normalizedCaseNo, link: null, links: [], supported: false, reason: '不支持：短信中缺少法院送达链接' }
  }

  const validLinks = []
  let hasSpoofedOrigin = false
  let hasPartialParams = false
  const partialKeys = new Set()

  for (const u of urls) {
    let parsed
    try { parsed = new URL(u) } catch { continue }
    if (!allowedOrigins.includes(parsed.origin)) {
      hasSpoofedOrigin = true
      continue
    }
    const { sdbh, qdbh, sdsin } = readLinkParams(parsed)
    const present = [sdbh && 'sdbh', qdbh && 'qdbh', sdsin && 'sdsin'].filter(Boolean)
    if (present.length === 3) {
      validLinks.push({ sdbh, qdbh, sdsin, origin: parsed.origin, url: u })
    } else if (present.length > 0) {
      hasPartialParams = true
      for (const k of present) partialKeys.add(k)
    }
  }

  if (!validLinks.length) {
    if (hasPartialParams && partialKeys.size === 3) {
      return { court, caseNo, normalizedCaseNo, link: null, links: [], supported: false, reason: '不支持：检测到两链接混参，拒绝拼装请求参数' }
    }
    if (hasSpoofedOrigin && !hasPartialParams) {
      return { court, caseNo, normalizedCaseNo, link: null, links: [], supported: false, reason: '不支持：非白名单法院 origin（伪域名已拦截）' }
    }
    return { court, caseNo, normalizedCaseNo, link: null, links: [], supported: false, reason: '不支持：送达链接缺少完整签名参数（sdbh/qdbh/sdsin）' }
  }

  // 若出现两链接各自半截参数，即便别的文本干扰也不混用；validLinks 本身仅来自同一完整 URL
  return {
    court,
    caseNo,
    normalizedCaseNo,
    link: validLinks[0],
    links: validLinks,
    supported: true,
    reason: null,
  }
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
  if (head.startsWith('<!doctype html') || head.startsWith('<html') || head.startsWith('<head') || head.startsWith('<script')) return 'html'
  return 'unknown'
}

function sanitizeFileName(name, fallbackExt = '.pdf') {
  const cleaned = basename(String(name ?? 'document'))
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/, '')
    .trim()
  const base = cleaned || 'document'
  return extname(base) ? base : base + fallbackExt
}

/**
 * 调一张网接口拉取送达文书清单（每次现取时效下载链接 wjlj）。
 */
export async function fetchZxfwDocList(link, { fetchImpl = globalThis.fetch, endpoint = ZXFW_LIST_API, allowMockUrl = false, signal, timeoutMs = 40000 } = {}) {
  if (!link || !link.sdbh || !link.qdbh || !link.sdsin) {
    throw Object.assign(new Error('缺少完整的送达链接参数（sdbh/qdbh/sdsin）'), { code: 'unsupported_link', status: 400 })
  }
  const epUrl = new URL(endpoint)
  if (!allowMockUrl && !ALLOWED_COURT_ORIGINS.includes(epUrl.origin)) {
    throw Object.assign(new Error(`拒绝请求非白名单法院 origin: ${epUrl.origin}`), { code: 'origin_not_allowed', status: 403 })
  }
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(new Error('timeout')), timeoutMs)
  const combined = signal ? AbortSignal.any([signal, ctrl.signal]) : ctrl.signal
  try {
    const resp = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://zxfw.court.gov.cn',
        referer: 'https://zxfw.court.gov.cn/zxfw/',
      },
      body: JSON.stringify({ sdbh: link.sdbh, qdbh: link.qdbh, sdsin: link.sdsin }),
      signal: combined,
    })
    const text = await resp.text()
    if (!resp.ok) {
      throw Object.assign(new Error(`一张网返回 HTTP ${resp.status}: ${text.slice(0, 200)}`), { code: 'upstream_http_error', status: 502 })
    }
    let parsed
    try { parsed = JSON.parse(text) } catch {
      throw Object.assign(new Error('一张网响应非 JSON'), { code: 'upstream_invalid_json', status: 502 })
    }
    if (parsed?.code !== 200) {
      throw Object.assign(new Error(`一张网业务错误(code=${parsed?.code}): ${parsed?.msg || '未知'}`), { code: 'upstream_business_error', status: 502 })
    }
    const list = Array.isArray(parsed?.data) ? parsed.data : []
    return list.map((d, idx) => ({
      sourceDocId: String(d.id ?? d.docId ?? d.c_wsid ?? `${link.sdbh}:${idx}`),
      deliveryId: String(link.sdbh),
      name: String(d.c_wsmc ?? d.name ?? `文书_${idx + 1}`),
      ext: String(d.c_wjgs ?? d.ext ?? 'pdf').replace(/^\./, '').toLowerCase() || 'pdf',
      wjlj: String(d.wjlj ?? ''),
      court: d.c_fymc ?? d.court ?? null,
    }))
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 下载单份文书到受控输出目录。
 * 拒收 HTML 登录页、伪 PDF、危险扩展名；失败不留伪件。
 */
export async function downloadDoc(doc, { outputDir, fetchImpl = globalThis.fetch, signal, timeoutMs = 40000 } = {}) {
  const urlStr = String(doc?.wjlj ?? '').trim()
  if (!urlStr) {
    throw Object.assign(new Error('文书缺少下载地址(wjlj)'), { code: 'missing_download_url', status: 400 })
  }
  if (!outputDir) {
    throw Object.assign(new Error('缺少受控输出目录'), { code: 'output_dir_required', status: 400 })
  }
  const safeExt = '.' + String(doc?.ext || 'pdf').replace(/^\./, '').toLowerCase()
  if (BLOCKED_EXTENSIONS.has(safeExt) || !ALLOWED_EXTENSIONS.has(safeExt)) {
    throw Object.assign(new Error(`拒收危险或不支持的文件扩展名: ${safeExt}`), { code: 'disallowed_extension', status: 400 })
  }
  const root = resolve(outputDir)
  mkdirSync(root, { recursive: true })
  const rawFileName = sanitizeFileName(`${doc?.name || 'document'}${extname(doc?.name || '') ? '' : safeExt}`, safeExt)
  const targetName = pathnorm.checkSegment(rawFileName, pathnorm.MODE_NEW)
  const dest = join(root, targetName)
  if (!resolve(dest).startsWith(root)) {
    throw Object.assign(new Error('输出路径越界已拦截'), { code: 'path_outside_root', status: 403 })
  }

  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(new Error('timeout')), timeoutMs)
  const combined = signal ? AbortSignal.any([signal, ctrl.signal]) : ctrl.signal
  const tmpPath = dest + '.part-' + randomUUID().slice(0, 8)
  try {
    const resp = await fetchImpl(urlStr, { method: 'GET', signal: combined })
    if (resp.status === 403 || resp.status === 410) {
      throw Object.assign(new Error(`下载链接已过期或失效 (HTTP ${resp.status})，请重新拉取`), { code: 'link_expired', status: resp.status })
    }
    if (!resp.ok) {
      throw Object.assign(new Error(`下载文书 HTTP ${resp.status}`), { code: 'download_http_error', status: 502 })
    }
    const contentType = String(resp.headers.get('content-type') || '').toLowerCase()
    const buf = Buffer.from(await resp.arrayBuffer())
    if (contentType.includes('text/html') || sniffMimeType(buf) === 'html') {
      throw Object.assign(new Error('拒收 HTML 登录页或错误页，未落盘伪文件'), { code: 'html_login_page_rejected', status: 422 })
    }
    if (safeExt === '.pdf' && sniffMimeType(buf) !== 'pdf') {
      throw Object.assign(new Error('拒收伪 PDF：文件头不是 %PDF-，未落盘'), { code: 'fake_pdf_rejected', status: 422 })
    }
    if (safeExt === '.docx' && sniffMimeType(buf) !== 'zip_office') {
      throw Object.assign(new Error('拒收伪 DOCX：文件头不匹配'), { code: 'invalid_docx_rejected', status: 422 })
    }
    if ((safeExt === '.jpg' || safeExt === '.jpeg') && sniffMimeType(buf) !== 'jpeg') {
      throw Object.assign(new Error('拒收伪 JPG：文件头不匹配'), { code: 'invalid_image_rejected', status: 422 })
    }
    if (safeExt === '.png' && sniffMimeType(buf) !== 'png') {
      throw Object.assign(new Error('拒收伪 PNG：文件头不匹配'), { code: 'invalid_image_rejected', status: 422 })
    }
    writeFileSync(tmpPath, buf, { mode: 0o600 })
    renameSync(tmpPath, dest)
    const sha256 = createHash('sha256').update(buf).digest('hex')
    return { path: dest, fileName: targetName, bytes: buf.length, sha256, mimeDetected: sniffMimeType(buf) }
  } catch (err) {
    try { if (existsSync(tmpPath)) unlinkSync(tmpPath) } catch { /* ignore */ }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

export function createCourtSmsService({ dataDir, fetchImpl = globalThis.fetch, archivePort = null, allowMockUrl = false, listEndpoint = ZXFW_LIST_API, timeoutMs = 40000 } = {}) {
  const storeDir = join(resolve(dataDir), 'court-sms')
  const storePath = join(storeDir, 'jobs.json')
  const defaultOutDir = join(storeDir, 'downloads')
  mkdirSync(defaultOutDir, { recursive: true })
  const activeControllers = new Map()

  function loadState() {
    if (!existsSync(storePath)) return { jobs: [], dedupIndex: {} }
    try {
      const parsed = JSON.parse(readFileSync(storePath, 'utf8'))
      return {
        jobs: Array.isArray(parsed?.jobs) ? parsed.jobs : [],
        dedupIndex: parsed?.dedupIndex && typeof parsed.dedupIndex === 'object' ? parsed.dedupIndex : {},
      }
    } catch {
      return { jobs: [], dedupIndex: {} }
    }
  }

  function saveState(state) {
    mkdirSync(storeDir, { recursive: true })
    const tmp = storePath + '.tmp'
    writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 })
    renameSync(tmp, storePath)
  }

  function dedupKeyOf(deliveryId, sourceDocId) {
    return `${deliveryId || 'unknown'}:${sourceDocId || 'unknown'}`
  }

  async function downloadJob({ smsText, docs, link, receivedAt, outputDir, action = 'download-only', caseId = null, caseNo = null, signal } = {}) {
    const parsed = smsText ? parseSms(smsText) : null
    if (smsText && !parsed.supported) {
      return { ok: false, supported: false, reason: parsed.reason, job: null }
    }
    const useLink = link || parsed?.link || null
    const useDocs = Array.isArray(docs) ? docs : await fetchZxfwDocList(useLink, { fetchImpl, endpoint: listEndpoint, allowMockUrl, signal, timeoutMs })
    const jobId = 'csms_' + randomUUID().slice(0, 12)
    const targetDir = outputDir ? resolve(outputDir) : defaultOutDir
    mkdirSync(targetDir, { recursive: true })
    const controller = new AbortController()
    activeControllers.set(jobId, controller)
    const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal

    const state = loadState()
    const job = {
      id: jobId,
      action: action === 'archive-to-case' ? 'archive-to-case' : 'download-only',
      caseId,
      caseNo: caseNo || parsed?.caseNo || null,
      court: parsed?.court || null,
      receivedAt: receivedAt || new Date().toISOString(),
      legalServiceConfirmed: false,
      legalServiceDate: null,
      link: useLink,
      outputDir: targetDir,
      status: 'running',
      items: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }

    try {
      for (const doc of useDocs) {
        if (combined.aborted) {
          job.items.push({ sourceDocId: doc.sourceDocId, name: doc.name, status: 'cancelled', error: 'cancelled' })
          continue
        }
        const key = dedupKeyOf(doc.deliveryId || useLink?.sdbh, doc.sourceDocId)
        const existing = state.dedupIndex[key]
        if (existing && existsSync(existing.path)) {
          job.items.push({
            sourceDocId: doc.sourceDocId,
            deliveryId: doc.deliveryId || useLink?.sdbh || '',
            name: doc.name,
            status: 'duplicate',
            duplicate: true,
            path: existing.path,
            sha256: existing.sha256,
            downloadedAt: existing.downloadedAt,
          })
          continue
        }
        try {
          const downloaded = await downloadDoc(doc, { outputDir: targetDir, fetchImpl, signal: combined, timeoutMs })
          const downloadedAt = new Date().toISOString()
          state.dedupIndex[key] = { path: downloaded.path, sha256: downloaded.sha256, downloadedAt, name: doc.name }
          const item = {
            sourceDocId: doc.sourceDocId,
            deliveryId: doc.deliveryId || useLink?.sdbh || '',
            name: doc.name,
            ext: doc.ext,
            status: 'completed',
            duplicate: false,
            ...downloaded,
            downloadedAt,
            extractStatus: 'needs_review',
            receivedAt: job.receivedAt,
            legalServiceConfirmed: false,
            legalServiceDate: null,
          }
          if (job.action === 'archive-to-case' && typeof archivePort === 'function') {
            const archived = await archivePort({
              caseId: job.caseId,
              caseNo: job.caseNo,
              smsSource: 'court_zxfw_sms',
              receivedAt: job.receivedAt,
              downloadedAt,
              sourceDocId: doc.sourceDocId,
              path: downloaded.path,
              fileName: downloaded.fileName,
              sha256: downloaded.sha256,
              extractStatus: 'needs_review',
              legalServiceDate: null,
            })
            item.archived = archived
          }
          job.items.push(item)
        } catch (err) {
          const code = err?.code || 'download_failed'
          job.items.push({
            sourceDocId: doc.sourceDocId,
            deliveryId: doc.deliveryId || useLink?.sdbh || '',
            name: doc.name,
            ext: doc.ext,
            status: code === 'link_expired' ? 'expired' : 'failed',
            error: err?.message || code,
            errorCode: code,
          })
        }
      }
      const failed = job.items.some((i) => i.status === 'failed' || i.status === 'expired')
      const completed = job.items.some((i) => i.status === 'completed' || i.status === 'duplicate')
      job.status = combined.aborted ? 'cancelled' : failed ? (completed ? 'partial' : 'failed') : 'completed'
      job.updatedAt = new Date().toISOString()
      state.jobs.push(job)
      saveState(state)
      return { ok: true, supported: true, job }
    } finally {
      activeControllers.delete(jobId)
    }
  }

  async function retryJob(jobId, { signal } = {}) {
    const state = loadState()
    const job = state.jobs.find((j) => j.id === String(jobId ?? ''))
    if (!job) throw Object.assign(new Error('下载任务不存在'), { code: 'job_not_found', status: 404 })
    if (!job.link) throw Object.assign(new Error('任务缺少送达链接，无法重新拉取时效地址'), { code: 'missing_link', status: 400 })
    // 每次重试都重新拉取最新时效地址 wjlj
    const freshDocs = await fetchZxfwDocList(job.link, { fetchImpl, endpoint: listEndpoint, allowMockUrl, signal, timeoutMs })
    const freshById = new Map(freshDocs.map((d) => [d.sourceDocId, d]))
    for (const item of job.items) {
      if (item.status === 'completed' || item.status === 'duplicate') continue
      const freshDoc = freshById.get(item.sourceDocId)
      if (!freshDoc) continue
      try {
        const downloaded = await downloadDoc(freshDoc, { outputDir: job.outputDir, fetchImpl, signal, timeoutMs })
        const downloadedAt = new Date().toISOString()
        const key = dedupKeyOf(freshDoc.deliveryId || job.link?.sdbh, freshDoc.sourceDocId)
        state.dedupIndex[key] = { path: downloaded.path, sha256: downloaded.sha256, downloadedAt, name: freshDoc.name }
        Object.assign(item, {
          status: 'completed',
          duplicate: false,
          error: null,
          errorCode: null,
          ...downloaded,
          downloadedAt,
          extractStatus: 'needs_review',
        })
      } catch (err) {
        item.status = err?.code === 'link_expired' ? 'expired' : 'failed'
        item.error = err?.message || 'retry_failed'
        item.errorCode = err?.code || 'download_failed'
      }
    }
    const failed = job.items.some((i) => i.status === 'failed' || i.status === 'expired')
    const completed = job.items.some((i) => i.status === 'completed' || i.status === 'duplicate')
    job.status = failed ? (completed ? 'partial' : 'failed') : 'completed'
    job.updatedAt = new Date().toISOString()
    saveState(state)
    return { ok: true, job }
  }

  function cancelJob(jobId) {
    const ctrl = activeControllers.get(String(jobId ?? ''))
    if (ctrl) ctrl.abort(new Error('cancelled'))
    return { cancelled: Boolean(ctrl), id: String(jobId ?? '') }
  }

  function getJobs(jobId) {
    const state = loadState()
    if (jobId) {
      return state.jobs.find((j) => j.id === String(jobId)) || null
    }
    return state.jobs.slice(-100).reverse()
  }

  return {
    parseSms,
    normalizeCaseNo,
    fetchZxfwDocList: (link, opts) => fetchZxfwDocList(link, { fetchImpl, endpoint: listEndpoint, allowMockUrl, timeoutMs, ...opts }),
    downloadDoc: (doc, opts) => downloadDoc(doc, { fetchImpl, timeoutMs, ...opts }),
    downloadJob,
    retryJob,
    cancelJob,
    getJobs,
    storePath,
  }
}

export function mountCourtSms(ctx, { dataDir, archive, fetchImpl, allowMockUrl, listEndpoint, timeoutMs } = {}) {
  const service = createCourtSmsService({ dataDir, archivePort: archive, fetchImpl, allowMockUrl, listEndpoint, timeoutMs })
  const route = (path, methods, fn) => ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-workspace' + path,
    methods,
    requestBody: 'buffered',
    async fetch(request) {
      const headers = { 'cache-control': 'no-store' }
      const reply = (val, status = 200) => request.method === 'HEAD'
        ? new Response(null, { status, headers })
        : Response.json(val, { status, headers })
      try {
        const url = new URL(request.url)
        const input = request.method === 'POST' ? await request.json() : Object.fromEntries(url.searchParams)
        return reply(await fn(input, request), 200)
      } catch (err) {
        return reply({ ok: false, code: err?.code || 'court_sms_error', error: err?.message || 'court_sms_error' }, err?.status || 400)
      }
    },
  }))
  route('/court-sms/parse', ['POST'], async (input) => ({ ok: true, ...service.parseSms(input?.text ?? input?.smsText ?? '') }))
  route('/court-sms/list', ['POST'], async (input, req) => {
    const link = input?.link || service.parseSms(input?.text ?? input?.smsText ?? '').link
    if (!link) throw Object.assign(new Error('不支持：缺少有效法院送达链接'), { code: 'unsupported_link', status: 400 })
    const docs = await service.fetchZxfwDocList(link, { signal: req.signal })
    return { ok: true, docs }
  })
  route('/court-sms/download', ['POST'], async (input, req) => await service.downloadJob({ ...input, action: 'download-only', signal: req.signal }))
  route('/court-sms/archive', ['POST'], async (input, req) => await service.downloadJob({ ...input, action: 'archive-to-case', signal: req.signal }))
  route('/court-sms/jobs', ['GET', 'HEAD'], async (q) => {
    if (q?.id) {
      const job = service.getJobs(q.id)
      if (!job) throw Object.assign(new Error('任务不存在'), { code: 'job_not_found', status: 404 })
      return { ok: true, job }
    }
    return { ok: true, jobs: service.getJobs() }
  })
  route('/court-sms/jobs/retry', ['POST'], async (input, req) => await service.retryJob(input?.id, { signal: req.signal }))
  route('/court-sms/jobs/cancel', ['POST'], async (input) => ({ ok: true, ...service.cancelJob(input?.id) }))
  return service
}
