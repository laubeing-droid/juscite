/**
 * Review state as standard DOCX parts: DMS-readable stamp properties, review
 * snapshot / negotiation / governance custom XML — bytes in, bytes out.
 *
 * P03-W09（A0139 主项 + A0062/A0140/A0269 并入；照做清单第 2 步合成件）。来源=ms-word-addin
 * （Apache-2.0，20261206_克隆在档）六原件照搬后适配（登记见 plugins/dsh-engine/PROVENANCE.md
 * P03-W09 节；按主审集中令本文件不设文件头来源声明）：
 *   - src/lib/reviewState.ts      → snapshotToXml/snapshotFromXml（容 ns 前缀与 optional 旧字段）
 *   - src/office/properties.ts    → KEYS/upsert 语义（Juscite 键名 + 旧 Vaquill 键读取兼容）
 *   - src/office/negotiationState.ts → ClauseStatus 四态与 valid-state 过滤 toXml/fromXml
 *   - src/lib/governance.ts + src/office/governance.ts → 台账 DTO/稳定序列化/三态 checkIntegrity
 * 适配：①Word.run/customXmlParts 换 python-docx OPC part API（docs/review-worker.py 既有受管
 * Python 链，JUSCITE_OFFICE_PYTHON → 随包 office-runtime → py/python3；只处理标准 metadata
 * part，不重写正文）；②四命名空间与四属性键改 Juscite 命名空间，旧 Vaquill 命名空间/键仅读取
 * 兼容；③cap 255 按 code point 截断不劈代理对（原 slice(0,255) 是 UTF-16 码元截断，中文长
 * 作者会被劈半；A0062 差异条）；④全部纯函数输入输出 bytes，不做 HTTP。
 *
 * 三态完整性说明（照 lib/governance.ts 原注释如实转录）：tamper-EVIDENT 不是 tamper-proof——
 * hash 可重算、整 part 可剥，不能防伪授权；verified 只表示 payload 与 hash 匹配。
 */

import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
// P10-W08：真删脱敏/包级清理（fflate + @xmldom/xmldom 与 docs/markup.js 同款既有依赖）。
import { DOMParser, XMLSerializer } from '@xmldom/xmldom'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'

// ---- 命名空间与属性键（Juscite 命名空间；旧 Vaquill 仅读取兼容） --------------------

export const REVIEW_NS = 'https://juscite.app/review/1'
export const NEGOTIATION_NS = 'https://juscite.app/negotiation/1'
export const GOVERNANCE_NS = 'https://juscite.app/governance/1'
/** 旧 Vaquill 命名空间/属性键：只读兼容（A0062 保旧属性读取兼容），写面一律 Juscite。 */
export const LEGACY_NAMESPACES = {
  [REVIEW_NS]: 'https://vaquill.ai/review/1',
  [NEGOTIATION_NS]: 'https://vaquill.ai/negotiation/1',
  [GOVERNANCE_NS]: 'https://vaquill.ai/governance/1',
}

/** DMS 可读四键（office/properties.ts KEYS 适配：Juscite 前缀；upsert 不删其他键）。 */
export const STAMP_KEYS = {
  status: 'JusciteReviewStatus',
  by: 'JusciteReviewedBy',
  at: 'JusciteReviewedAt',
  type: 'JusciteContractType',
}
export const LEGACY_STAMP_KEYS = {
  status: 'VaquillReviewStatus',
  by: 'VaquillReviewedBy',
  at: 'VaquillReviewedAt',
  type: 'VaquillContractType',
}

const WORKER_TIMEOUT_MS = 120_000

// ---- 原件照搬：base64 编解码（reviewState.ts 同款 UTF-8 往返） -----------------------

function toBase64(s) {
  return btoa(unescape(encodeURIComponent(s)))
}
function fromBase64(b64) {
  return decodeURIComponent(escape(atob(b64)))
}

// ---- 审查快照（lib/reviewState.ts 照搬；可选旧字段 docHash 只兼容读取） ---------------

/**
 * ReviewSnapshot 形状（A0139 适配）：savedAt + result（原字段名保留）+ decisions
 * （key=稳定 changeId/proposalId，替原件 clauseName|language 前缀）+ sourceRevision
 * （稳定主状态引用：写快照时的文书版本，恢复侧 stale 判据）。docHash 仅旧文件兼容读取。
 */
export function snapshotToXml(s) {
  return `<r xmlns="${REVIEW_NS}" v="1">${toBase64(JSON.stringify(s))}</r>`
}

export function snapshotFromXml(xml) {
  try {
    // Word can re-serialize a custom XML part with a namespace prefix on
    // reopen (e.g. <ns0:r ...>BASE64</ns0:r>), so tolerate an optional prefix
    // on the closing tag rather than hard-coding the bare </r>.
    const m = />([A-Za-z0-9+/=\s]*)<\/(?:[A-Za-z0-9_.-]+:)?r>/.exec(xml)
    const payload = m?.[1]?.trim()
    if (!payload) return null
    const parsed = JSON.parse(fromBase64(payload))
    return parsed.result ? parsed : null
  } catch {
    return null
  }
}

// ---- 谈判四态（office/negotiationState.ts 照搬：valid-state 过滤） --------------------

export const CLAUSE_STATUSES = ['open', 'agreed', 'conceded', 'rejected']

/**
 * cases 条款主档（proposed/agreed/rejected/parked，A0140）→ 便携投影（传输词表照原件
 * 四态）：proposed→open、agreed/rejected 直映；parked 不投影（内部搁置立场不外发）；
 * conceded 永不由投影写出（外发不默认透露底线/内部立场——A0140 差异条）。行形状取
 * cases contracts.js clauseStatus 读面（{clauseKey,status,source,confirmedBy}）。
 */
export function projectClauses(rows) {
  const map = { proposed: 'open', agreed: 'agreed', rejected: 'rejected' }
  const status = {}
  for (const row of Array.isArray(rows) ? rows : []) {
    const transport = map[row?.status]
    const key = String(row?.clauseKey ?? '').trim()
    if (!transport || !key) continue
    status[key] = transport
  }
  return { savedAt: new Date().toISOString(), status }
}

export function negotiationToXml(state) {
  return `<n xmlns="${NEGOTIATION_NS}" v="1">${toBase64(JSON.stringify(state))}</n>`
}

export function negotiationFromXml(xml) {
  try {
    // Word can re-serialize a custom XML part with a namespace prefix on reopen
    // (e.g. <ns0:n ...>...</ns0:n>), so tolerate an optional prefix on the close.
    const m = />([A-Za-z0-9+/=\s]*)<\/(?:[A-Za-z0-9_.-]+:)?n>/.exec(xml)
    const payload = m?.[1]?.trim()
    if (!payload) return null
    const parsed = JSON.parse(fromBase64(payload))
    if (!parsed || typeof parsed.status !== 'object') return null
    const clean = {}
    for (const [k, v] of Object.entries(parsed.status)) {
      if (typeof v === 'string' && CLAUSE_STATUSES.includes(v)) clean[k] = v
    }
    return { savedAt: String(parsed.savedAt ?? ''), status: clean }
  } catch {
    return null
  }
}

// ---- 治理台账（lib/governance.ts 照搬：DTO/稳定序列化/SHA-256/三态校验） --------------

export const GOVERNANCE_STATUSES = ['cleared', 'pending_signoff', 'signed_off']

function nowIso() {
  return new Date().toISOString()
}

// ---- Integrity (SHA-256 over a stable serialization) ----

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  // Skip undefined values so the hash matches after a JSON round-trip (JSON
  // drops undefined-valued keys; the stored ledger will not have them).
  const keys = Object.keys(value)
    .filter((k) => value[k] !== undefined)
    .sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`
}

async function sha256Hex(input) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

export async function computeIntegrity(ledger) {
  const { integrity: _omit, ...rest } = ledger
  return sha256Hex(stableStringify(rest))
}

export const INTEGRITY_STATES = ['verified', 'modified', 'unknown']

/**
 * Tri-state integrity check. A ledger with no stored signature (older build, or
 * a part that never carried a hash) is "unknown", NOT "modified": absence of a
 * signature is not evidence of tampering, and flagging it as tampered cries wolf.
 */
export async function checkIntegrity(ledger) {
  if (!ledger?.integrity) return 'unknown'
  return (await computeIntegrity(ledger)) === ledger.integrity ? 'verified' : 'modified'
}

/**
 * 台账事件追加（applySignoff/buildLedgerFromGate 的变改语义收口为一个纯函数）：
 * 追加 events（可选翻 status，如 signed_off）并重算 integrity。保持"字段缺省而非空串"
 * （原 applySignoff 注释：没有 server-verified role 时字段保持缺席，稳定 hash 才可比较）。
 */
export async function ledgerAppend(ledger, entries, { status } = {}) {
  const next = {
    ...ledger,
    ...(status ? { status } : {}),
    events: [...(ledger.events ?? []), ...entries],
  }
  next.integrity = await computeIntegrity(next)
  return next
}

export function ledgerToXml(ledger) {
  return `<g xmlns="${GOVERNANCE_NS}" v="1">${toBase64(JSON.stringify(ledger))}</g>`
}

export function ledgerFromXml(xml) {
  try {
    // Our part is <g ...>BASE64</g>, but Word may re-serialize with a namespace
    // prefix on reopen (<ns0:g ...>BASE64</ns0:g>), so tolerate an optional
    // prefix on the closing tag rather than hard-coding the bare </g>.
    const m = />([A-Za-z0-9+/=\s]*)<\/(?:[A-Za-z0-9_.-]+:)?g>/.exec(xml)
    const payload = m?.[1]?.trim()
    if (!payload) return null
    return JSON.parse(fromBase64(payload))
  } catch {
    return null
  }
}

// ---- DMS stamp（office/properties.ts KEYS/cap/upsert 适配） ---------------------------

/**
 * cap 255 按 code point 截断，不劈代理对（A0062：原 slice(0,255) 是 UTF-16 码元截断，
 * 中文长作者/emoji 会截出半个代理对；values 语义=OOXML 自定义属性 255 封顶）。
 */
export function cap255(v) {
  return [...String(v)].slice(0, 255).join('')
}

/** 「已签核」字样判定：stamp status 声称签核（导出面据此要求真有对应状态）。 */
export function claimsSignedOff(status) {
  return /签核|签发|signed/i.test(String(status ?? ''))
}

// ---- 受管 Python worker 链（python-docx OPC part 的进程封装） -------------------------

const here = dirname(fileURLToPath(import.meta.url))

/** 随包 office-runtime Python（annotations.js officePython 同款优先级：env → 随包 → py/python3）。 */
function officePythonLauncher() {
  const supplied = process.env.JUSCITE_OFFICE_PYTHON
  if (supplied && existsSync(supplied)) {
    return { command: supplied, prefix: supplied.toLowerCase().endsWith('py') ? ['-3'] : [] }
  }
  let dir = here
  for (let level = 0; level < 9; level++) {
    const candidate = process.platform === 'win32'
      ? join(dir, 'packaging', 'assets-src', 'office-runtime', 'python', 'python.exe')
      : join(dir, 'packaging', 'assets-src', 'office-runtime', 'python', 'bin', 'python3')
    if (existsSync(candidate)) return { command: candidate, prefix: [] }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return process.platform === 'win32' ? { command: 'py', prefix: ['-3'] } : { command: 'python3', prefix: [] }
}

const metadataError = (message, status = 400, code) => {
  const error = new Error(message)
  error.docsStatus = status
  if (code) error.code = code
  return error
}

/**
 * 一次 worker 往返：bytes 落临时 .docx（同目录临时文件，源 DOCX 不写回——worker 侧
 * write_package 另有禁止覆盖原件校验），request/response 走 review-worker.py 既有
 * request/response JSON 协议（沿 tools.js executeDocsReview 同款样板）。
 */
function runWorker(reviewWorkerPath, request, bytes) {
  return new Promise((resolvePromise, rejectPromise) => {
    const directory = mkdtempSync(join(tmpdir(), '.juscite-docx-meta-'))
    const inputPath = join(directory, 'input.docx')
    const outputPath = join(directory, 'output.docx')
    const requestFile = join(directory, 'request.json')
    const responseFile = join(directory, 'response.json')
    let stderr = '', settled = false, child
    const cleanup = () => { try { rmSync(directory, { recursive: true, force: true }) } catch { /* 已清理幂等 */ } }
    const finish = (error, data, output) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      cleanup()
      if (error) rejectPromise(error)
      else resolvePromise({ data, output })
    }
    const timer = setTimeout(() => {
      try { child?.kill() } catch { /* 进程已退则幂等 */ }
      finish(metadataError('DOCX 部件处理超时（120s），原件未改动', 503))
    }, WORKER_TIMEOUT_MS)
    try {
      writeFileSync(inputPath, bytes)
      writeFileSync(requestFile, JSON.stringify({ ...request, path: inputPath, output_path: outputPath }))
      const launcher = officePythonLauncher()
      child = spawn(launcher.command, [...launcher.prefix, '-X', 'utf8', reviewWorkerPath, requestFile, responseFile], {
        cwd: directory,
        env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' },
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      })
    } catch (error) {
      finish(metadataError('DOCX 部件处理无法启动：' + (error instanceof Error ? error.message : String(error)), 503))
      return
    }
    child.stdout?.on('data', (chunk) => { stdout += chunk })
    child.stderr?.on('data', (chunk) => { stderr = (stderr + chunk).slice(-16_000) })
    child.stdin?.on('error', () => {})
    child.stdin?.end()
    child.on('error', (error) => finish(metadataError('DOCX 部件处理进程失败：' + error.message, 503)))
    child.on('close', (code) => {
      let payload = null
      try {
        payload = JSON.parse(readFileSync(responseFile, 'utf8'))
      } catch {
        finish(metadataError(`文书处理未返回结果（exit ${code}）：${stderr.slice(-1200)}`, 502))
        return
      }
      if (code !== 0 || !payload.ok) {
        finish(metadataError(payload.error || 'DOCX 部件处理失败', payload.status || 400))
        return
      }
      let output = null
      if (existsSync(outputPath)) output = readFileSync(outputPath)
      finish(null, payload, output)
    })
  })
}

// ---- 服务对象 -------------------------------------------------------------------------

/**
 * @param {{ reviewWorkerPath: string }} args - review-worker.py 绝对路径（宿主装配传入）。
 * @returns 部件读写面：全部函数输入输出 bytes（Node Buffer），不做 HTTP。
 */
export function createDocxMetadata({ reviewWorkerPath } = {}) {
  if (typeof reviewWorkerPath !== 'string' || !reviewWorkerPath.trim()) {
    throw metadataError('createDocxMetadata 需要 reviewWorkerPath（review-worker.py 路径）')
  }
  const worker = reviewWorkerPath.trim()

  /** 命名空间 → worker 命令（族身份；旧 Vaquill 命名空间映射同命令以兼容读取）。 */
  const commandOf = (ns) => {
    if (ns === REVIEW_NS || LEGACY_NAMESPACES[REVIEW_NS] === ns) return 'snapshot'
    if (ns === NEGOTIATION_NS || LEGACY_NAMESPACES[NEGOTIATION_NS] === ns) return 'negotiation'
    if (ns === GOVERNANCE_NS || LEGACY_NAMESPACES[GOVERNANCE_NS] === ns) return 'ledger'
    return undefined
  }

  /**
   * 写一个标准 metadata 面（upsert，不动其他部件）：
   *  - ns === 'docProps'：docProps/custom.xml 单属性 upsert（{key,value}，cap 255）；
   *  - 其他 ns：customXml part 按 root 命名空间 upsert（value=完整部件 XML 字符串，
   *    如 snapshotToXml/negotiationToXml/ledgerToXml 产物；key 仅 docProps 面使用）。
   * @returns {Promise<Buffer>} 新 DOCX bytes
   */
  async function writeCustomPart(bytes, { ns, key, value }) {
    if (!Buffer.isBuffer(bytes) || !bytes.length) throw metadataError('DOCX bytes 无效')
    if (ns === 'docProps') {
      if (typeof key !== 'string' || !key.trim()) throw metadataError('docProps 属性面需要 key')
      if (typeof value !== 'string') throw metadataError('docProps 属性面 value 须为文本')
      const { output } = await runWorker(worker, { operation: 'stamp', action: 'props-write', property: { key, value: cap255(value) } }, bytes)
      return output
    }
    const command = commandOf(ns)
    if (!command) throw metadataError(`不支持的 customXml 命名空间：${ns}`)
    if (typeof value !== 'string' || !value.trim()) throw metadataError('customXml 部件面 value 须为 XML 文本')
    const { output } = await runWorker(worker, { operation: command, action: 'write', ns, xml: value }, bytes)
    return output
  }

  /**
   * 读一个标准 metadata 面：
   *  - ns === 'docProps'：{ present, properties }（全部属性名→值）；
   *  - 其他 ns：{ present, xml }（root 命名空间匹配的 customXml part 原文）。
   */
  async function readCustomPart(bytes, ns) {
    if (!Buffer.isBuffer(bytes) || !bytes.length) throw metadataError('DOCX bytes 无效')
    if (ns === 'docProps') {
      const { data } = await runWorker(worker, { operation: 'stamp', action: 'read' }, bytes)
      return { present: data.present, properties: data.properties }
    }
    const command = commandOf(ns)
    if (!command) throw metadataError(`不支持的 customXml 命名空间：${ns}`)
    const { data } = await runWorker(worker, { operation: command, action: 'read', ns }, bytes)
    return { present: data.present, xml: data.xml }
  }

  /** DMS 四键 stamp（office/properties.ts stampVaquillReview upsert 语义：status/at 必写，
   *  by/type 有值才写；新建/覆写本产品四键不删其他 DMS 属性）。@returns 新 bytes。 */
  async function stampReview(bytes, stamp) {
    const status = String(stamp?.status ?? '').trim()
    if (!status) throw metadataError('stamp 需要 status')
    const payload = { status: cap255(status), at: cap255(stamp?.at || new Date().toISOString()) }
    if (stamp?.by) payload.by = cap255(stamp.by)
    if (stamp?.contractType) payload.contractType = cap255(stamp.contractType)
    const { output } = await runWorker(worker, { operation: 'stamp', action: 'write', stamp: payload }, bytes)
    return output
  }

  /** 读 DMS 四键：Juscite 键优先，旧 Vaquill 键兜底（source='legacy'）。 */
  async function readReviewStamp(bytes) {
    const { data } = await runWorker(worker, { operation: 'stamp', action: 'read' }, bytes)
    return { ...data, properties: data.properties }
  }

  /** 审查快照写/读（bytes 进出；坏 payload 由 snapshotFromXml 返回 null，不抛）。 */
  async function snapshotWrite(bytes, snapshot) {
    return writeCustomPart(bytes, { ns: REVIEW_NS, value: snapshotToXml(snapshot) })
  }
  async function snapshotRead(bytes) {
    const { xml, present } = await readCustomPart(bytes, REVIEW_NS)
    return { present, snapshot: present ? snapshotFromXml(xml) : null }
  }

  /** 谈判投影写/读（传输词表照原件四态；valid-state 过滤在 fromXml）。 */
  async function negotiationWrite(bytes, state) {
    return writeCustomPart(bytes, { ns: NEGOTIATION_NS, value: negotiationToXml(state) })
  }
  async function negotiationRead(bytes) {
    const { xml, present } = await readCustomPart(bytes, NEGOTIATION_NS)
    return { present, state: present ? negotiationFromXml(xml) : null }
  }

  /** 台账追加（一次 worker 往返完成读-改-写：python 侧语义等价稳定序列化后回写）。 */
  async function ledgerAppendBytes(bytes, entries, { status } = {}) {
    const { data, output } = await runWorker(worker, { operation: 'ledger', action: 'append', entries, ...(status ? { status } : {}) }, bytes)
    return { output, ledger: data.ledger, integrityState: data.integrity_state }
  }

  /** 台账三态：not_present（缺 part）/ unknown（缺 signature）/ verified / modified。 */
  async function ledgerCheck(bytes) {
    const { data } = await runWorker(worker, { operation: 'ledger', action: 'check' }, bytes)
    return { present: data.present, ledger: data.ledger ?? null, integrityState: data.integrity_state }
  }

  return {
    writeCustomPart,
    readCustomPart,
    stampReview,
    readReviewStamp,
    snapshotWrite,
    snapshotRead,
    negotiationWrite,
    negotiationRead,
    ledgerAppendBytes,
    ledgerCheck,
  }
}

// ============================================================================
// P10-W08：文书真删脱敏与副本级清理（A0063 主项 + A0294/G034 并入 + A1062/A1255 verify）
// 来源：ms-word-addin src/office/redact.ts（redactValues/barFor，Apache-2.0）与
// ooxml-redline ooxmlRedline/lib/redactions.ts（scrubDocxPackage/docxPackageResidue，GPL-3.0）
// 原件照搬后适配为 OOXML 字节面（fflate + @xmldom/xmldom，与 docs/markup.js 同款
// 既有依赖）；登记见 plugins/dsh-engine/PROVENANCE.md P10-W08 节与
// docs/upstream/{ms-word-addin,ooxml-redline}/SOURCE.md。改法：Office JS 的 Word.run/
// changeTrackingMode/body.search 换成 ZIP/XML 读写；保留最长优先、选区冻结、保护
// 错误非 not_found、追踪模式 try/finally 还原（含进设置前异常）、拆 run/属性与
// URL 编码目标/残修订分级；清理范围扩为多值并加逐部件复扫与零残留交付闸。
// ============================================================================

const REDACT_W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const REDACT_XMLNS_NS = 'http://www.w3.org/2000/xmlns/'
// 与 ooxml-redline redactions.ts 同款：修订编号/颜色/尺寸等 typed token（纯数字/十六进制）。
const REDACT_NUMERIC_TOKEN = /^(?=.*\d)[-+.{}0-9A-Fa-f]+$/
const REDACT_REVISION_TAGS = new Set(['ins', 'del', 'moveFrom', 'moveTo'])
const REDACT_STORY_PART = /^word\/(document|header\d*|footer\d*|footnotes|endnotes|comments)\.xml$/i
const REDACT_COMMENT_REF_TAGS = ['commentRangeStart', 'commentRangeEnd', 'commentReference']
export const REDACT_MARKER = '[已脱敏]'
const BAR_CHAR = '█'
const BAR_MIN = 2
const BAR_MAX = 16
const REDACT_MAX_VALUE_CHARS = 10_000

const redactFail = (code, message, status = 400) => {
  const error = new Error(message)
  error.docsStatus = status
  error.code = code
  if (status === 400) error.reasonCode = code
  return error
}

/** 黑条替换文本：原件 barFor——非空白字符数封顶 [BAR_MIN, BAR_MAX]，实心方块。 */
export function barFor(value) {
  const n = Math.max(BAR_MIN, Math.min(BAR_MAX, String(value ?? '').replace(/\s+/g, '').length))
  return BAR_CHAR.repeat(n)
}

/**
 * 归一待删值：去首尾空白/去重/最长优先（防短值先删污染长值）。>255 不静默过滤
 * （A0294：原 Word body.search 255 上限不适用于字节面）；仅防失控超长输入并具名。
 */
export function normalizeRedactValues(values) {
  const list = Array.isArray(values) ? values : typeof values === 'string' ? [values] : []
  const unique = new Set()
  for (const raw of list) {
    if (typeof raw !== 'string') continue
    const value = raw.trim()
    if (value === '') continue
    if (value.length > REDACT_MAX_VALUE_CHARS) {
      throw redactFail('redact_value_too_long', `待删除敏感值超过 ${REDACT_MAX_VALUE_CHARS} 字符上限（未静默过滤）`)
    }
    unique.add(value)
  }
  return [...unique].sort((a, b) => b.length - a.length)
}

// ---- XML / ZIP 基础（ooxml-redline redactions.ts 同款解析面适配） -------------------------

const parseXmlStrict = (text) => new DOMParser({
  errorHandler: {
    warning: () => {},
    error: () => { throw new Error('redact_xml_invalid') },
    fatalError: () => { throw new Error('redact_xml_invalid') },
  },
}).parseFromString(text, 'application/xml')

function decodeXmlPart(data) {
  return strFromU8(data).replace(/^\uFEFF/, '')
}

function readXmlPart(data) {
  try {
    let start = data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf ? 3 : 0
    while (start < data.length && [0x20, 0x09, 0x0a, 0x0d].includes(data[start])) start++
    if (data[start] !== 0x3c) return null
    return parseXmlStrict(decodeXmlPart(data))
  } catch {
    return null
  }
}

const serializeXml = (document) => new XMLSerializer().serializeToString(document)
const redactZip = (parts) => Buffer.from(zipSync(parts, { mtime: new Date(1980, 0, 1) }))
const wLocal = (node) => (node && node.namespaceURI === REDACT_W_NS ? node.localName : '')

function insideRevision(node, stopAt) {
  for (let current = node?.parentNode; current && current !== stopAt; current = current.parentNode) {
    if (REDACT_REVISION_TAGS.has(wLocal(current))) return true
  }
  return false
}

function xmlVariants(text) {
  const textNode = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const attribute = textNode.replaceAll('"', '&quot;').replaceAll("'", '&apos;')
  return [...new Set([text, textNode, attribute])]
}

function percentDecoded(text) {
  return text.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
    try { return decodeURIComponent(run) } catch { return run }
  })
}

function urlNeedle(needle) {
  const hex = (byte) => byte.toString(16).toUpperCase().padStart(2, '0')
    .replace(/[A-F]/g, (digit) => `[${digit}${digit.toLowerCase()}]`)
  const source = [...needle].map((char) =>
    `(?:${char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}|${[...Buffer.from(char, 'utf8')].map((byte) => `%${hex(byte)}`).join('')})`).join('')
  return new RegExp(source, 'g')
}

function bytesContain(data, needle) {
  const haystack = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  const forms = [...xmlVariants(needle).map((variant) => Buffer.from(variant, 'utf8')), Buffer.from(needle, 'utf16le')]
  return forms.some((form) => haystack.includes(form))
}

/**
 * 逐值枚举部件（ooxml-redline values() 适配）：文本/注释/处理指令/属性。属性 `exact`=typed
 * 数字串只做整值相等判定；`set` 缺省=结构性不可改写（关系 Id/Type/非外部 Target、
 * Content_Types、typed 数值）或修订内文本（残修订不可静默改写，留作复扫残留）。
 */
function* partValues(part, node, revisionDepth = 0) {
  for (const child of Array.from(node.childNodes || [])) {
    const type = child.nodeType
    if (type === 3 || type === 4 || type === 8) {
      const inRevision = revisionDepth > 0
      yield {
        text: String(child.data ?? child.nodeValue ?? ''),
        where: `${type === 8 ? 'XML comment' : `text in <${node.nodeName}>`}${inRevision ? ' (revision)' : ''}`,
        revision: inRevision,
        set: inRevision ? undefined : (value) => { child.data = value },
      }
    } else if (type === 7) {
      yield { text: String(child.data ?? ''), where: `processing instruction <?${child.nodeName}?>`, revision: false }
    } else if (type === 1) {
      const element = child
      for (const attr of Array.from(element.attributes || [])) {
        if (attr.namespaceURI === REDACT_XMLNS_NS || attr.name === 'xmlns' || attr.prefix === 'xmlns') continue
        const exact = REDACT_NUMERIC_TOKEN.test(attr.value)
        const local = attr.localName || String(attr.name).split(':').pop()
        let structural = false
        if (part === '[Content_Types].xml') structural = true
        else if (part.endsWith('.rels') && !(local === 'Target' && element.getAttribute('TargetMode') === 'External')) structural = true
        else if (exact) {
          // w:val on w:docVar 与 descr/title/name 等属内容属性，可整体改写；其余 typed 数值视为结构。
          const contentAttr = (local === 'val' && wLocal(element) === 'docVar')
            || ['descr', 'title', 'name', 'tooltip', 'alt'].includes(local)
          structural = !contentAttr
        }
        yield {
          text: attr.value,
          exact,
          revision: false,
          structural,
          where: `attribute ${attr.name} on <${element.nodeName}>`,
          set: structural ? undefined : (value) => element.setAttribute(attr.name, value),
        }
      }
      yield* partValues(part, element, revisionDepth + (REDACT_REVISION_TAGS.has(wLocal(element)) ? 1 : 0))
    }
  }
}

/** 值是否持有 needle：字面/（百分号编码解码后）/typed 数字整值相等。 */
function holdsValue(value, needle) {
  if (value.exact) return value.text === needle ? { where: value.where, kind: 'exact' } : undefined
  if (value.text.includes(needle)) return { where: value.where, kind: 'literal' }
  if (percentDecoded(value.text).includes(needle)) return { where: `${value.where} (percent-encoded)`, kind: 'percent-encoded' }
  return undefined
}

// ---- 段落文本/拆 run（ooxml-redline leafText/splitRunHits 适配 + 真删除重写） ---------------

function paragraphEntries(paragraph) {
  const entries = []
  const visit = (el) => {
    for (const child of Array.from(el.childNodes || [])) {
      if (child.nodeType !== 1) continue
      if (wLocal(child) === 'p') continue // 嵌套文本框段落各自单列
      if (wLocal(child) === 't') {
        if (!insideRevision(child, paragraph)) {
          for (const piece of Array.from(child.childNodes || [])) {
            if (piece.nodeType === 3 || piece.nodeType === 4) entries.push({ node: piece, t: child })
          }
        }
        continue
      }
      visit(child)
    }
  }
  visit(paragraph)
  return entries
}

const entriesText = (entries) => entries.map((entry) => String(entry.node.data ?? '')).join('')

function markPreserve(t, value) {
  if (!t || typeof t.setAttribute !== 'function') return
  if (value === '' || /^\s|\s$/.test(value) || /\s{2,}/.test(value)) {
    try { t.setAttribute('xml:space', 'preserve') } catch { /* 文本已改，属性失败不掩盖 */ }
  }
}

function replaceRange(entries, start, end, replacement) {
  let offset = 0
  const hit = []
  for (const entry of entries) {
    const text = String(entry.node.data ?? '')
    const nStart = offset
    const nEnd = offset + text.length
    offset = nEnd
    if (nEnd <= start || nStart >= end) continue
    hit.push({ entry, text, nStart })
  }
  if (!hit.length) return
  const setData = (entry, value) => { entry.node.data = value; markPreserve(entry.t, value) }
  if (hit.length === 1) {
    const first = hit[0]
    const localStart = start - first.nStart
    const localEnd = end - first.nStart
    setData(first.entry, first.text.slice(0, localStart) + replacement + first.text.slice(localEnd))
    return
  }
  const first = hit[0]
  setData(first.entry, first.text.slice(0, start - first.nStart) + replacement)
  for (let index = 1; index < hit.length - 1; index++) setData(hit[index].entry, '')
  const last = hit[hit.length - 1]
  setData(last.entry, last.text.slice(end - last.nStart))
}

function replaceInParagraph(paragraph, needle, replacement, range) {
  let count = 0
  let searchFrom = range ? range.start : 0
  for (;;) {
    const entries = paragraphEntries(paragraph)
    const text = entriesText(entries)
    const limit = range ? Math.min(text.length, range.end) : text.length
    const at = text.indexOf(needle, searchFrom)
    if (at < 0 || at + needle.length > limit) break
    replaceRange(entries, at, at + needle.length, replacement)
    count += 1
    searchFrom = at + replacement.length
    if (range) range.end += replacement.length - needle.length
  }
  return count
}

function paragraphsOf(document) {
  return Array.from(document.getElementsByTagNameNS(REDACT_W_NS, 'p'))
}

function leafText(element, pieces = []) {
  const children = Array.from(element.childNodes || [])
  const leaf = !children.some((child) => child.nodeType === 1)
  for (const child of children) {
    if (child.nodeType === 1 && child.localName !== 'p') leafText(child, pieces)
    else if (leaf && (child.nodeType === 3 || child.nodeType === 4)) pieces.push(String(child.data ?? ''))
  }
  return pieces
}

function splitRunHits(node, needle, out = []) {
  const count = (text) => text.split(needle).length - 1
  for (const child of Array.from(node.childNodes || [])) {
    if (child.nodeType !== 1) continue
    if (child.localName === 'p') {
      const pieces = leafText(child)
      if (count(pieces.join('')) > pieces.reduce((n, piece) => n + count(piece), 0)) {
        out.push(`text split across runs in <${child.nodeName}>`)
      }
    }
    splitRunHits(child, needle, out)
  }
  return out
}

function crossParagraphHit(document, needle) {
  const paragraphs = paragraphsOf(document)
  if (paragraphs.length < 2) return null
  const texts = paragraphs.map((paragraph) => leafText(paragraph).join(''))
  const joined = texts.join('')
  const inJoined = joined.split(needle).length - 1
  if (!inJoined) return null
  const inParagraphs = texts.reduce((n, text) => n + (text.split(needle).length - 1), 0)
  if (inJoined <= inParagraphs) return null
  return { where: 'text split across paragraph boundary', count: inJoined - inParagraphs }
}

function countRevisionMarkers(parts) {
  const result = { count: 0, ins: 0, del: 0, moveFrom: 0, moveTo: 0, parts: {} }
  for (const [part, data] of Object.entries(parts)) {
    if (!REDACT_STORY_PART.test(part)) continue
    const document = readXmlPart(data)
    if (!document) continue
    const perPart = {}
    for (const tag of ['ins', 'del', 'moveFrom', 'moveTo']) {
      const n = document.getElementsByTagNameNS(REDACT_W_NS, tag).length
      if (n > 0) { perPart[tag] = n; result[tag] += n; result.count += n }
    }
    if (Object.keys(perPart).length) result.parts[part] = perPart
  }
  return result
}

/** 当前追踪模式/保护状态（供预览与探针核验 try/finally 还原）。 */
export function docxTrackingMode(bytes) {
  const parts = unzipSync(Buffer.from(bytes))
  const data = parts['word/settings.xml']
  if (!data) return { trackRevisions: false, protected: false }
  const document = readXmlPart(data)
  if (!document) return { trackRevisions: false, protected: false }
  const protection = document.getElementsByTagNameNS(REDACT_W_NS, 'documentProtection')[0]
  const enforcement = protection
    ? String(protection.getAttributeNS(REDACT_W_NS, 'enforcement') ?? protection.getAttribute('w:enforcement') ?? protection.getAttribute('enforcement') ?? '')
    : ''
  return {
    trackRevisions: document.getElementsByTagNameNS(REDACT_W_NS, 'trackRevisions').length > 0,
    protected: protection ? /^(1|true|on)$/i.test(enforcement) : false,
  }
}

/**
 * redactValues（ms-word-addin src/office/redact.ts:54-100 语义照搬 + OOXML 字节面适配）。
 * - 最长优先/去重；不静默过滤 >255（A0294）。
 * - 正文/页眉/页脚/脚注/尾注/批注/文本框全部 story 部件逐段改（含拆 run 的同一段文本）。
 * - scope='selection' 只写冻结选区；空选区/移动后选区/不可读取分别具名拒绝，不扩全文。
 * - 保护错误 re-throw（redact_document_protected），不误报 not_found。
 * - 追踪模式先关后还原，try/finally 覆盖进设置前异常（设置前抛错后原模式仍 true）。
 */
export function redactValues(bytes, values, opts = {}) {
  const input = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? [])
  if (!input.length) throw redactFail('redact_invalid_docx', 'DOCX 字节无效')
  const needles = normalizeRedactValues(values)
  if (!needles.length) throw redactFail('redact_values_required', '请提供至少一个待删除敏感值')
  const mode = opts.mode === 'blackbar' ? 'blackbar' : 'true-delete'
  const marker = typeof opts.marker === 'string' && opts.marker !== '' ? opts.marker : (mode === 'blackbar' ? null : REDACT_MARKER)
  const scope = opts.scope === 'selection' ? 'selection' : 'document'
  let parts
  try { parts = unzipSync(input) } catch { throw redactFail('redact_invalid_docx', 'DOCX 包无法解压（不是有效 OOXML）') }
  const settingsData = parts['word/settings.xml']
  const settings = settingsData ? readXmlPart(settingsData) : null
  if (settingsData && !settings) throw redactFail('redact_document_unreadable', '文档设置部件不可读取（未静默当作未找到）')
  const priorTracking = Boolean(settings && settings.getElementsByTagNameNS(REDACT_W_NS, 'trackRevisions').length > 0)
  const protection = settings ? settings.getElementsByTagNameNS(REDACT_W_NS, 'documentProtection')[0] : null
  const protectionEnforced = protection
    ? /^(1|true|on)$/i.test(String(protection.getAttributeNS(REDACT_W_NS, 'enforcement') ?? protection.getAttribute('w:enforcement') ?? protection.getAttribute('enforcement') ?? ''))
    : false
  if (protectionEnforced) {
    throw redactFail('redact_document_protected', '文书处于保护/只读状态（Restrict Editing）：拒绝真删除脱敏，不记为未找到', 409)
  }
  const removedTracking = []
  const partsCount = {}
  const found = new Set()
  const result = { redacted: 0, notFound: [], parts: partsCount, mode, scope, tracking: { prior: priorTracking, restored: false } }
  const replacementOf = (needle) => marker ?? barFor(needle)
  let thrown = null
  try {
    if (settings && priorTracking) {
      for (const node of Array.from(settings.getElementsByTagNameNS(REDACT_W_NS, 'trackRevisions'))) {
        const parent = node.parentNode
        if (!parent) continue
        removedTracking.push({ parent, index: Array.prototype.indexOf.call(parent.childNodes, node), node })
        parent.removeChild(node)
      }
      parts['word/settings.xml'] = strToU8(serializeXml(settings))
    }
    let selectionInfo = null
    if (scope === 'selection') {
      const selection = opts.selection
      if (!selection || typeof selection !== 'object') {
        throw redactFail('redact_selection_empty', '未选中任何文字：请重新选择要脱敏的范围，或改用全文范围')
      }
      const partName = typeof selection.part === 'string' && selection.part ? selection.part : 'word/document.xml'
      const data = parts[partName]
      if (!data) throw redactFail('redact_selection_empty', '选区指向的部件不存在：未执行任何删除')
      const selectedText = typeof selection.text === 'string' ? selection.text : ''
      if (selectedText.trim() === '') throw redactFail('redact_selection_empty', '未选中任何文字（selection 为空）：拒绝脱敏，不悄悄扩到全文')
      const start = selection.start
      const end = selection.end
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) {
        throw redactFail('redact_selection_invalid', '选区范围无效：需为冻结的 start/end 整数')
      }
      const document = readXmlPart(data)
      if (!document) throw redactFail('redact_document_unreadable', '选区所在部件不可读取（未静默当作未找到）')
      const paragraphs = paragraphsOf(document)
      const fullText = paragraphs.map((paragraph) => entriesText(paragraphEntries(paragraph))).join('\n')
      if (fullText.slice(start, end) !== selectedText) {
        throw redactFail('redact_selection_changed', '选区已移动或文档内容已变化：拒绝按旧选区写入（不扩到全文）')
      }
      selectionInfo = { part: partName, start, end, document, paragraphs }
    }
    const targetParts = scope === 'selection' ? [selectionInfo.part] : Object.keys(parts).filter((name) => REDACT_STORY_PART.test(name))
    for (const partName of targetParts) {
      const data = parts[partName]
      if (!data) continue
      const document = selectionInfo && selectionInfo.part === partName ? selectionInfo.document : readXmlPart(data)
      if (!document) continue
      const paragraphs = selectionInfo && selectionInfo.part === partName ? selectionInfo.paragraphs : paragraphsOf(document)
      let partCount = 0
      if (scope === 'selection') {
        // 全局 offset（段落以 \n 连接）→ 段落内区间；只在该区间内替换，不扩全文。
        let cursor = 0
        for (const paragraph of paragraphs) {
          const textLength = entriesText(paragraphEntries(paragraph)).length
          const pStart = cursor
          const pEnd = cursor + textLength
          cursor = pEnd + 1
          const from = Math.max(selectionInfo.start, pStart)
          const to = Math.min(selectionInfo.end, pEnd)
          if (to <= from) continue
          const range = { start: from - pStart, end: to - pStart }
          for (const needle of needles) {
            const replaced = replaceInParagraph(paragraph, needle, replacementOf(needle), range)
            if (replaced > 0) { partCount += replaced; found.add(needle) }
          }
        }
      } else {
        for (const needle of needles) {
          const replacement = replacementOf(needle)
          let replaced = 0
          for (const paragraph of paragraphs) replaced += replaceInParagraph(paragraph, needle, replacement, null)
          if (replaced > 0) { partCount += replaced; found.add(needle) }
        }
      }
      if (partCount > 0) {
        parts[partName] = strToU8(serializeXml(document))
        partsCount[partName] = partCount
        result.redacted += partCount
      }
    }
  } catch (error) {
    thrown = error
    throw error
  } finally {
    if (settings && priorTracking && removedTracking.length) {
      for (const saved of removedTracking.reverse()) {
        try { saved.parent.insertBefore(saved.node, saved.parent.childNodes[saved.index] ?? null) } catch { /* 幂等 */ }
      }
      parts['word/settings.xml'] = strToU8(serializeXml(settings))
    }
    result.tracking.restored = true
    if (thrown && typeof thrown === 'object') {
      thrown.trackingPrior = priorTracking
      thrown.trackingRestored = true
    }
  }
  result.notFound = needles.filter((needle) => !found.has(needle))
  result.bytes = redactZip(parts)
  return result
}

/**
 * scrubDocxPackage（ooxml-redline redactions.ts:239 起整函数复制后适配）：清除 DOCX 包每个
 * 可读值里的 needle 并报移除位置计数；不可改写值（结构性关系属性/修订文本等）留着
 * 交 collectPartResiduals 报残留阻断。百分号编码 URL 副本改写为百分号编码 label。
 */
export function scrubDocxPackage(bytes, needle, label = REDACT_MARKER) {
  const value = typeof needle === 'string' ? needle.trim() : ''
  const parts = unzipSync(Buffer.from(bytes))
  const hits = {}
  if (!value) return { bytes: redactZip(parts), hits }
  const pattern = urlNeedle(value)
  for (const [name, data] of Object.entries(parts)) {
    const document = readXmlPart(data)
    if (!document) continue
    let count = 0
    for (const entry of partValues(name, document)) {
      if (!entry.set || !holdsValue(entry, value)) continue
      const next = entry.text.replace(pattern, (copy) => {
        count += 1
        return copy === value ? label : encodeURIComponent(label)
      })
      if (next !== entry.text) entry.set(next)
    }
    if (count > 0) {
      parts[name] = strToU8(serializeXml(document))
      hits[name] = count
    }
  }
  return { bytes: redactZip(parts), hits }
}

/**
 * collectPartResiduals：对最终交付字节包逐部件复扫全部值（正文/页眉脚/页尾注/批注/
 * docProps/docVars/altText/链接目标含百分号编码/拆 run/跨段/残修订/嵌入二进制）。
 * 返回逐部件计数 + 位置/原因码（不含原敏感值）；opaqueParts=无法解析的二进制（如
 * 图像/嵌入对象）列覆盖缺口，complete 只在零残留且无缺口时 true。
 */
export function collectPartResiduals(bytes, values) {
  const needles = normalizeRedactValues(values)
  const parts = unzipSync(Buffer.from(bytes))
  const counts = {}
  const hits = []
  const opaqueParts = []
  let scannedParts = 0
  for (const [part, data] of Object.entries(parts)) {
    if (part.endsWith('/')) continue
    scannedParts += 1
    const document = readXmlPart(data)
    if (!document) {
      if (needles.some((needle) => bytesContain(data, needle))) {
        counts[part] = (counts[part] || 0) + 1
        hits.push({ part, where: 'literal bytes in a part the scan cannot parse', reason: 'binary_residue' })
      } else {
        opaqueParts.push(part)
      }
      continue
    }
    let partCount = 0
    const seen = new Set()
    const note = (where, reason, n = 1) => {
      partCount += n
      const key = `${reason}|${where}`
      if (!seen.has(key)) { seen.add(key); hits.push({ part, where, reason }) }
    }
    for (const entry of partValues(part, document)) {
      for (const needle of needles) {
        const held = holdsValue(entry, needle)
        if (!held) continue
        let reason
        if (entry.revision) reason = 'revision_residue'
        else if (entry.structural) reason = part.endsWith('.rels') ? 'unsafe_relationship_attribute' : 'unsafe_structural_attribute'
        else if (held.kind === 'percent-encoded') reason = 'percent_encoded_residue'
        else reason = 'text_or_attribute_residue'
        note(held.where, reason, held.kind === 'exact' ? 1 : Math.max(1, entry.text.split(needle).length - 1))
        break
      }
    }
    for (const needle of needles) {
      for (const where of splitRunHits(document, needle)) note(where, 'split_run_residue')
      const cross = crossParagraphHit(document, needle)
      if (cross) note(cross.where, 'cross_paragraph_residue', cross.count)
    }
    if (partCount > 0) counts[part] = (counts[part] || 0) + partCount
  }
  return { parts: counts, hits, opaqueParts, complete: hits.length === 0, scannedParts }
}

/** 清理批注/属性/个人信息（A0063：clean 副本 comments/properties 清除，源件不改）。 */
function scrubMetadataParts(parts, needles) {
  const removedParts = []
  let commentsRemoved = 0
  const commentsData = parts['word/comments.xml']
  if (commentsData) {
    const document = readXmlPart(commentsData)
    if (document) commentsRemoved = document.getElementsByTagNameNS(REDACT_W_NS, 'comment').length
  }
  for (const name of Object.keys(parts)) {
    if (/^word\/(comments[^/]*|people)\.xml$/i.test(name)) {
      removedParts.push(name)
      delete parts[name]
    }
  }
  if (removedParts.length) {
    for (const name of Object.keys(parts)) {
      if (!REDACT_STORY_PART.test(name) || /comments/i.test(name)) continue
      const document = readXmlPart(parts[name])
      if (!document) continue
      let changed = false
      for (const tag of REDACT_COMMENT_REF_TAGS) {
        for (const node of Array.from(document.getElementsByTagNameNS(REDACT_W_NS, tag))) {
          if (node.parentNode) { node.parentNode.removeChild(node); changed = true }
        }
      }
      if (changed) parts[name] = strToU8(serializeXml(document))
    }
    const relsName = 'word/_rels/document.xml.rels'
    if (parts[relsName]) {
      const rels = readXmlPart(parts[relsName])
      if (rels) {
        let changed = false
        for (const node of Array.from(rels.getElementsByTagName('Relationship'))) {
          const type = node.getAttribute('Type') || ''
          const target = node.getAttribute('Target') || ''
          if (/\/comments/i.test(type) || /comments/i.test(target)) {
            node.parentNode?.removeChild(node); changed = true
          }
        }
        if (changed) parts[relsName] = strToU8(serializeXml(rels))
      }
    }
    const typesName = '[Content_Types].xml'
    if (parts[typesName]) {
      const types = readXmlPart(parts[typesName])
      if (types) {
        let changed = false
        for (const node of Array.from(types.getElementsByTagName('Override'))) {
          const partName = node.getAttribute('PartName') || ''
          if (/\/word\/(comments[^/]*|people)\.xml$/i.test(partName)) {
            node.parentNode?.removeChild(node); changed = true
          }
        }
        if (changed) parts[typesName] = strToU8(serializeXml(types))
      }
    }
  }
  const cleared = []
  const clearElements = (partName, tags) => {
    if (!parts[partName]) return
    const document = readXmlPart(parts[partName])
    if (!document) return
    let changed = false
    for (const element of Array.from(document.getElementsByTagName('*'))) {
      if (!tags.includes(element.localName)) continue
      const pieces = Array.from(element.childNodes || []).filter((child) => child.nodeType === 3 || child.nodeType === 4)
      if (!pieces.some((piece) => String(piece.data ?? '').trim() !== '')) continue
      for (const piece of pieces) piece.parentNode?.removeChild(piece)
      cleared.push(element.localName)
      changed = true
    }
    if (changed) parts[partName] = strToU8(serializeXml(document))
  }
  clearElements('docProps/core.xml', ['creator', 'lastModifiedBy'])
  clearElements('docProps/app.xml', ['Company', 'Manager'])
  let customRemoved = 0
  if (parts['docProps/custom.xml']) {
    const document = readXmlPart(parts['docProps/custom.xml'])
    if (document) {
      let changed = false
      for (const property of Array.from(document.getElementsByTagName('property'))) {
        const name = String(property.getAttribute('name') || '')
        const payload = name + ' ' + leafText(property).join('')
        if (needles.some((needle) => payload.includes(needle))) {
          property.parentNode?.removeChild(property)
          customRemoved += 1
          changed = true
        }
      }
      if (changed) parts['docProps/custom.xml'] = strToU8(serializeXml(document))
    }
  }
  return { commentsRemoved, removedParts, cleared: [...new Set(cleared)], customRemoved }
}

/**
 * cleanCopy({docId, revision, values, mode:'true-delete'|'blackbar', metadataScrub:bool})
 * 在现 docx 派生副本上执行：预览按部件计数 → 应用 redactValues/scrub → 复扫
 * collectPartResiduals → 零残留才交付；任一残留 fail('redact_residual_blocked') 并
 * 清暂存（不注册版本/下载，错误信息不带原 PII）。deps 由 docs 宿主注入读写面：
 * { readRevision({docId,revision,expectedRevision}) → {bytes,revision,documentId,...},
 *   registerCopy({bytes,source,input,audit}) → {documentId,revision,title} }。
 */
export async function cleanCopy(input = {}, deps = {}) {
  const mode = input.mode === 'blackbar' ? 'blackbar' : 'true-delete'
  const needles = normalizeRedactValues(input.values)
  if (!needles.length) throw redactFail('redact_values_required', '请提供至少一个待删除敏感值')
  const docId = typeof input.docId === 'string' ? input.docId.trim() : String(input.docId ?? '')
  if (!docId) throw redactFail('redact_document_required', '缺少源文书 id')
  if (typeof deps.readRevision !== 'function') throw redactFail('redact_storage_unavailable', '脱敏存储读取面未接线', 503)
  const preview = input.preview === true
  const metadataScrub = input.metadataScrub !== false
  const source = await deps.readRevision({ docId, revision: input.revision, expectedRevision: input.expectedRevision ?? input.revision })
  const sourceBytes = Buffer.from(source.bytes)
  const beforeParts = unzipSync(sourceBytes)
  const revisions = countRevisionMarkers(beforeParts)
  const tempRoot = mkdtempSync(join(tmpdir(), 'juscite-redact-'))
  const tempFile = join(tempRoot, 'derived.docx')
  try {
    let current = sourceBytes
    const combined = {}
    let redactedTotal = 0
    let notFound = []
    const selection = input.selection
    const redacted = redactValues(current, needles, {
      mode,
      scope: selection ? 'selection' : 'document',
      selection,
    })
    current = redacted.bytes
    redactedTotal += redacted.redacted
    notFound = redacted.notFound
    for (const [part, count] of Object.entries(redacted.parts)) combined[part] = (combined[part] ?? 0) + count
    let metadata = { commentsRemoved: 0, removedParts: [], cleared: [], customRemoved: 0 }
    if (metadataScrub) {
      const parts = unzipSync(current)
      metadata = scrubMetadataParts(parts, needles)
      current = redactZip(parts)
    }
    for (const needle of needles) {
      const scrubbed = scrubDocxPackage(current, needle, REDACT_MARKER)
      current = scrubbed.bytes
      for (const [part, count] of Object.entries(scrubbed.hits)) combined[part] = (combined[part] ?? 0) + count
    }
    writeFileSync(tempFile, current)
    const residual = collectPartResiduals(current, needles)
    const opaqueParts = residual.opaqueParts
    const totals = { parts: combined, redacted: redactedTotal, notFound, residualParts: residual.parts, residualHits: residual.hits.length }
    const revisionsCategory = revisions.count > 0
      ? { status: 'unsupported', count: revisions.count, ins: revisions.ins, del: revisions.del, moveFrom: revisions.moveFrom, moveTo: revisions.moveTo, parts: revisions.parts }
      : { status: 'not_present', count: 0 }
    const categories = {
      comments: metadata.commentsRemoved > 0
        ? { status: metadataScrub ? 'removed' : 'kept', count: metadata.commentsRemoved }
        : { status: 'not_present', count: 0 },
      properties: metadata.cleared.length > 0 || metadata.customRemoved > 0
        ? { status: metadataScrub ? 'removed' : 'kept', cleared: metadata.cleared, customRemoved: metadata.customRemoved }
        : { status: 'not_present', count: 0 },
      personalInfo: metadata.cleared.length > 0
        ? { status: metadataScrub ? 'removed' : 'kept', cleared: metadata.cleared }
        : { status: 'not_present', count: 0 },
      customXml: metadata.customRemoved > 0
        ? { status: metadataScrub ? 'scrubbed' : 'kept', customRemoved: metadata.customRemoved }
        : { status: 'not_present', count: 0 },
      revisions: revisionsCategory,
    }
    const coverage = residual.complete && revisions.count === 0 && opaqueParts.length === 0 ? 'complete' : 'partial'
    const audit = {
      sourceDocumentId: source.documentId ?? docId,
      sourceRevision: source.revision ?? null,
      mode,
      metadataScrub,
      parts: combined,
      totals: { redacted: redactedTotal, residualHits: residual.hits.length },
      reasons: [...new Set([...residual.hits.map((hit) => hit.reason), ...(revisions.count > 0 ? ['revision_unresolved'] : [])])],
      opaqueParts,
    }
    const blockers = {
      revisions: revisions.count > 0 ? { count: revisions.count, parts: revisions.parts } : null,
      residual: residual.hits,
    }
    if (preview) {
      return {
        ok: true, preview: true, documentId: source.documentId ?? docId, revision: source.revision ?? null,
        mode, metadataScrub, parts: combined, totals, categories, coverage, opaqueParts, notFound,
        blockers, redacted: redactedTotal, restorable: false, audit,
      }
    }
    if (revisions.count > 0 || residual.hits.length > 0) {
      const reasons = [...new Set([...residual.hits.map((hit) => hit.reason), ...(revisions.count > 0 ? ['revision_unresolved'] : [])])]
      const error = redactFail('redact_residual_blocked', `复扫发现残留或未处置修订：已阻断交付并清理暂存（未新增版本或下载）；原因码：${reasons.join(',')}`, 409)
      error.residual = { parts: residual.parts, hits: residual.hits, opaqueParts }
      error.revisions = revisions
      error.audit = audit
      throw error
    }
    if (typeof deps.registerCopy !== 'function') throw redactFail('redact_storage_unavailable', '脱敏存储登记面未接线', 503)
    const registered = await deps.registerCopy({
      bytes: current, source, input: { ...input, values: undefined, mode, metadataScrub }, audit,
    })
    return {
      ok: true, preview: false,
      documentId: registered.documentId, revision: registered.revision,
      sourceDocumentId: source.documentId ?? docId, sourceRevision: source.revision ?? null,
      filename: registered.title ?? '',
      mode, metadataScrub, parts: combined, totals, categories, coverage, opaqueParts, notFound,
      status: opaqueParts.length === 0 && revisions.count === 0 ? 'clean' : 'partial',
      restorable: false,
      downloadUrl: `/api/juscite-docs/docx/open?documentId=${encodeURIComponent(registered.documentId)}&revision=${encodeURIComponent(registered.revision)}`,
      audit,
    }
  } finally {
    try { rmSync(tempRoot, { recursive: true, force: true }) } catch { /* 已清理幂等 */ }
  }
}

// ============================================================================
// P13-W158（G033）：外发包级净化 cleanForExport —— 在 A0139 交付 profile 的独立
// 副本出口实施（workspace/index.js 案卷外发写 outputs 前调用；内部原件路径不走
// 本函数，隔离：原件内决定仍可恢复）。OPC 解析复用本文件既有 fflate +
// @xmldom/xmldom 字节面（parseXmlStrict 具名失败，不做实体展开/网络解析）。
//   ① 阻断优先：含 OLE/embeddings、ActiveX、VBA、altChunk、HTML/MHT 或无法检查
//     的部件 → {ok:false, blocked:[逐部件具名]}；判定同时查关系源（Type+相对
//     Target 解析）与 [Content_Types]（Override/Default 生效内容类型），不只查
//     文件名。
//   ② 清除：customXml 目录及映射部件、docProps XML 作者内容与 custom 属性部件、
//     各 story 命名空间解析后的 author/initials 属性与 dataBinding 绑定元素、
//     people.xml 作者部件。
//   ③ 关系一致：按 OPC 关系源解析相对目标，删指向已移除项的关系与 Content_Types
//     override（不用 endsWith 匹配）——Word 打开无修复提示，修订与应保正文健在。
//   ④ 原子出件：全程内存 parts 变换，末尾一次 zipSync；阻断/失败不产任何中间稿。
// ============================================================================

/** 已知可安全保留的非 XML 二进制（图像/字体/音视频）；其余不可解析件一律阻断。 */
const CLEAN_SAFE_BINARY_EXT = /^(png|jpe?g|gif|bmp|tiff?|ico|emf|wmf|ttf|otf|woff2?|mp3|mp4|wav|ogg|webm)$/i
const CLEAN_BLOCKED_PART_PATTERNS = [
  [/\/word\/embeddings\//i, 'embedded_object'],
  [/\/word\/activeX\//i, 'activeX'],
  [/\/word\/vbaProject\.bin$/i, 'vbaProject'],
  [/\/word\/vbaData\.xml$/i, 'vbaProject'],
  [/\/word\/(afchunk|altchunk)/i, 'altChunk'],
  [/\.(html|htm|mht|mhtml)$/i, 'html_mht'],
]
const CLEAN_BLOCKED_REL_TYPES = /(oleObject|vbaProject|activeX|aFChunk|macroEnabled)$/i
const CLEAN_BLOCKED_CONTENT_TYPES = /(oleObject|vbaProject|activeX|afchunk|altchunk|macroEnabled|text\/html|message\/rfc822)/i

/** OPC 相对目标解析（不用 endsWith）：'/' 开头=包内绝对；否则按关系源基目录归一。 */
function cleanResolveTarget(relsPartName, target) {
  const raw = String(target ?? '').replace(/\\/g, '/')
  if (raw === '' || /^[a-z][a-z0-9+.-]*:/i.test(raw)) return null // scheme/URL：非包内部件
  const baseDir = relsPartName.includes('/_rels/')
    ? relsPartName.slice(0, relsPartName.indexOf('/_rels/'))
    : ''
  const segments = (raw.startsWith('/') ? raw.slice(1) : (baseDir === '' ? raw : `${baseDir}/${raw}`)).split('/')
  const resolved = []
  for (const segment of segments) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') resolved.pop()
    else resolved.push(segment)
  }
  return resolved.join('/')
}

/** [Content_Types].xml → {override: Map<partName,type>, defaults: Map<ext,type>}（只读快照）。 */
function cleanContentTypes(parts) {
  const data = parts['[Content_Types].xml']
  const override = new Map()
  const defaults = new Map()
  const document = data ? readXmlPart(data) : null
  if (document) {
    for (const node of Array.from(document.getElementsByTagName('Override'))) {
      const partName = String(node.getAttribute('PartName') ?? '').replace(/^\/+/, '')
      if (partName) override.set(partName, String(node.getAttribute('ContentType') ?? ''))
    }
    for (const node of Array.from(document.getElementsByTagName('Default'))) {
      const extension = String(node.getAttribute('Extension') ?? '').toLowerCase()
      if (extension) defaults.set(extension, String(node.getAttribute('ContentType') ?? ''))
    }
  }
  return { override, defaults }
}

/** 全包 .rels 快照：[{relsPart, document, element, type, targetPart|null, external}]。 */
function cleanRelsGraph(parts) {
  const graph = []
  for (const [name, data] of Object.entries(parts)) {
    if (!name.toLowerCase().endsWith('.rels')) continue
    const document = readXmlPart(data)
    if (!document) continue
    for (const element of Array.from(document.getElementsByTagName('Relationship'))) {
      const type = String(element.getAttribute('Type') ?? '')
      const target = String(element.getAttribute('Target') ?? '')
      const external = String(element.getAttribute('TargetMode') ?? '').toLowerCase() === 'external'
      graph.push({
        relsPart: name, document, element, type, target, external,
        targetPart: external ? null : cleanResolveTarget(name, target),
      })
    }
  }
  return graph
}

/** 部件生效内容类型：Override 优先，否则 Default(扩展名)。 */
function cleanEffectiveType(partName, contentTypes) {
  const override = contentTypes.override.get(partName)
  if (override) return override
  const extension = partName.slice(partName.lastIndexOf('.') + 1).toLowerCase()
  return contentTypes.defaults.get(extension) ?? ''
}

/** 本部件是否可检查（XML 可解析=可清 author/dataBinding/映射引用；否则看二进制扩展名白名单）。 */
function cleanPartCheckable(partName, data) {
  if (readXmlPart(data) !== null) return true
  return CLEAN_SAFE_BINARY_EXT.test(partName.slice(partName.lastIndexOf('.') + 1))
}

/**
 * 外发包级净化（bytes 进 → bytes 出；阻断不抛错、返回结构化结果）。
 * @param {Buffer|Uint8Array} bytes - 副本 DOCX（内部原件不进本函数）。
 * @returns {{ok: true, bytes: Buffer, removed: object}
 *   | {ok: false, code: 'export_blocked', blocked: Array<{part: string, reason: string}>, message: string}}
 */
export function cleanForExport(bytes) {
  const input = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? [])
  if (!input.length) throw redactFail('clean_export_invalid_docx', 'DOCX 字节无效')
  let parts
  try { parts = unzipSync(input) } catch { throw redactFail('clean_export_invalid_docx', 'DOCX 包无法解压（不是有效 OOXML）') }
  const contentTypes = cleanContentTypes(parts)
  const relsGraph = cleanRelsGraph(parts)

  // ---- ① 阻断扫描：嵌入件/ActiveX/VBA/altChunk/HTML/MHT + 不可检查部件 ----------
  const blocked = []
  const blockOnce = (part, reason) => {
    if (!blocked.some((entry) => entry.part === part && entry.reason === reason)) blocked.push({ part, reason })
  }
  for (const partName of Object.keys(parts)) {
    if (partName.endsWith('/')) continue
    for (const [pattern, reason] of CLEAN_BLOCKED_PART_PATTERNS) {
      if (pattern.test(`/${partName}`)) blockOnce(partName, reason)
    }
    const contentType = cleanEffectiveType(partName, contentTypes)
    if (contentType && CLEAN_BLOCKED_CONTENT_TYPES.test(contentType)) blockOnce(partName, `content_type:${contentType}`)
    if (!cleanPartCheckable(partName, parts[partName])) blockOnce(partName, 'uncheckable_part')
  }
  for (const rel of relsGraph) {
    if (!rel.external && rel.targetPart && CLEAN_BLOCKED_REL_TYPES.test(rel.type)) {
      blockOnce(rel.targetPart, `relationship:${rel.type.split('/').pop()}`)
    }
  }
  // 正文/批注等 story 里的 altChunk 引用元素（内容层引用，同样不能外发）
  for (const [partName, data] of Object.entries(parts)) {
    if (!REDACT_STORY_PART.test(partName)) continue
    const document = readXmlPart(data)
    if (!document) continue
    if (Array.from(document.getElementsByTagName('*')).some((node) => node.localName === 'altChunk')) {
      blockOnce(partName, 'altChunk_element')
    }
  }
  if (blocked.length > 0) {
    return {
      ok: false,
      code: 'export_blocked',
      blocked,
      message: `外发净化被拒：${blocked.length} 个部件含嵌入件/ActiveX/VBA/altChunk/HTML 或无法检查，未导出、无副产物`,
    }
  }

  // ---- ② 清除：customXml 目录 / docProps 作者内容 / story author·initials·dataBinding ----
  const removed = {
    customXmlParts: [], relsRemoved: [], overridesRemoved: [],
    authorsCleared: 0, initialsCleared: 0, dataBindingsRemoved: 0,
    docPropsCleared: [], peopleRemoved: [],
  }
  const deletePart = (partName) => { if (parts[partName] !== undefined) delete parts[partName] }
  const isCustomXml = (partName) => partName.toLowerCase().startsWith('customxml/')

  // ②-a customXml 目录整体（映射/快照/台账等内部痕迹；外发明确不携带其数据）
  for (const partName of Object.keys(parts)) {
    if (isCustomXml(partName)) { removed.customXmlParts.push(partName); deletePart(partName) }
  }
  // ②-b docProps：core/app 作者内容清空；custom 属性部件整件移除（Juscite 四键等
  //   内部决定数据只留内部原件，外发不携带；恢复所需映射仅内部访问边界保存）。
  const clearAuthorsIn = (partName, tags) => {
    const data = parts[partName]
    if (!data) return
    const document = readXmlPart(data)
    if (!document) return
    let changed = false
    for (const element of Array.from(document.getElementsByTagName('*'))) {
      if (!tags.includes(element.localName)) continue
      for (const child of Array.from(element.childNodes || [])) {
        if (child.nodeType === 3 || child.nodeType === 4) { child.parentNode?.removeChild(child); changed = true }
      }
    }
    if (changed) { parts[partName] = strToU8(serializeXml(document)); removed.docPropsCleared.push(partName) }
  }
  clearAuthorsIn('docProps/core.xml', ['creator', 'lastModifiedBy'])
  clearAuthorsIn('docProps/app.xml', ['Company', 'Manager'])
  if (parts['docProps/custom.xml'] !== undefined) {
    removed.customXmlParts.push('docProps/custom.xml')
    deletePart('docProps/custom.xml')
  }
  // ②-c people.xml（作者名单部件）整件移除
  for (const partName of Object.keys(parts)) {
    if (/^word\/people[^/]*\.xml$/i.test(partName)) { removed.peopleRemoved.push(partName); deletePart(partName) }
  }
  // ②-d 各 XML 部件命名空间解析后清 author/initials 属性、删 dataBinding 绑定
  //   元素（映射部件已删，残留绑定会触发 Word 修复提示）。修订 w:ins/w:del 与
  //   正文元素保留——只剥作者身份，不删应保内容。
  for (const partName of Object.keys(parts)) {
    if (partName.endsWith('/') || !partName.toLowerCase().endsWith('.xml')) continue
    const data = parts[partName]
    const document = readXmlPart(data)
    if (!document) continue
    let changed = false
    for (const element of Array.from(document.getElementsByTagName('*'))) {
      for (const attribute of Array.from(element.attributes || [])) {
        const local = attribute.localName || String(attribute.name).split(':').pop()
        if (local === 'author' || local === 'initials') {
          element.removeAttribute(attribute.name)
          if (local === 'author') removed.authorsCleared += 1
          else removed.initialsCleared += 1
          changed = true
        }
      }
      if (element.localName === 'dataBinding' && element.parentNode) {
        element.parentNode.removeChild(element)
        removed.dataBindingsRemoved += 1
        changed = true
      }
    }
    if (changed) parts[partName] = strToU8(serializeXml(document))
  }

  // ---- ③ 关系与内容类型一致：删指向已移除项的 Relationship / Override ----------
  const removedSet = new Set([...removed.customXmlParts, ...removed.peopleRemoved])
  for (const rel of relsGraph) {
    if (rel.targetPart !== null && removedSet.has(rel.targetPart)) {
      rel.element.parentNode?.removeChild(rel.element)
      removed.relsRemoved.push(`${rel.relsPart} -> ${rel.targetPart}`)
    }
  }
  for (const rel of relsGraph) {
    const data = parts[rel.relsPart]
    if (data) parts[rel.relsPart] = strToU8(serializeXml(rel.document))
  }
  const typesData = parts['[Content_Types].xml']
  if (typesData) {
    const document = readXmlPart(typesData)
    if (document) {
      for (const node of Array.from(document.getElementsByTagName('Override'))) {
        const partName = String(node.getAttribute('PartName') ?? '').replace(/^\/+/, '')
        if (removedSet.has(partName)) {
          node.parentNode?.removeChild(node)
          removed.overridesRemoved.push(partName)
        }
      }
      parts['[Content_Types].xml'] = strToU8(serializeXml(document))
    }
  }

  // ---- ④ 原子出件：一次 zipSync（此前任何失败已抛/已返回，无中间稿） ----------
  return { ok: true, bytes: redactZip(parts), removed }
}

// ---- P14-W58（A0270）：签核决定便携副本投影（内部 metadata，非身份根） --------------

export const SIGNOFF_NS = 'https://juscite.app/signoff/1'
export const SIGNOFF_PART = 'customXml/juscite-signoff.xml'
export const SIGNOFF_AUTHORITY_STATUSES = ['attested_unverified', 'authority_verified']

function normalizeSignoffRecord(input) {
  const src = input && typeof input === 'object' ? input : {}
  const hasRealVerification =
    src.authority_status === 'authority_verified' &&
    src.verified === true &&
    typeof src.verified_role === 'string' && src.verified_role.trim() !== '' &&
    typeof src.verified_by_principal === 'string' && src.verified_by_principal.trim() !== ''
  const authority_status = hasRealVerification ? 'authority_verified' : 'attested_unverified'
  return {
    id: typeof src.id === 'string' ? src.id : '',
    level: typeof src.level === 'string' ? src.level : '',
    reason: typeof src.reason === 'string' ? src.reason : '',
    decided_by: cap255(typeof src.decided_by === 'string' ? src.decided_by : ''),
    role: cap255(typeof src.role === 'string' ? src.role : ''),
    decision: typeof src.decision === 'string' ? src.decision : '',
    basis_revision: Number.isSafeInteger(Number(src.basis_revision)) ? Number(src.basis_revision) : 0,
    policy_revision: typeof src.policy_revision === 'string' ? src.policy_revision : String(src.policy_revision ?? ''),
    authority_status,
    verified: hasRealVerification,
    verified_role: hasRealVerification ? cap255(src.verified_role.trim()) : '',
    verified_by_principal: hasRealVerification ? cap255(src.verified_by_principal.trim()) : '',
    decided_at: typeof src.decided_at === 'string' && src.decided_at ? src.decided_at : nowIso(),
    isIdentityRoot: false,
    note: hasRealVerification
      ? '已返回组织权限验证角色；本 XML 仍仅为便携副本投影，不作为身份根。'
      : '未验证身份（attested_unverified）；本 XML 仅为内档自述投影，不显示 verified，不作为身份根。',
  }
}

function escapeXmlAttr(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
}

/** 序列化签核投影为 XML：明文属性暴露 authority_status / verified / isIdentityRoot，便于审计直读。 */
export function signoffToXml(signoff) {
  const rec = normalizeSignoffRecord(signoff)
  const payload = toBase64(JSON.stringify(rec))
  return `<signoff xmlns="${SIGNOFF_NS}" v="1" authority_status="${escapeXmlAttr(rec.authority_status)}" verified="${rec.verified ? 'true' : 'false'}" isIdentityRoot="false" decided_by="${escapeXmlAttr(rec.decided_by)}" decision="${escapeXmlAttr(rec.decision)}" basis_revision="${escapeXmlAttr(rec.basis_revision)}" decided_at="${escapeXmlAttr(rec.decided_at)}">${payload}</signoff>`
}

/** 解析签核 XML（容忍 Word 重存加命名空间前缀），缺真实验证字段时强制回退 attested_unverified。 */
export function signoffFromXml(xml) {
  try {
    const raw = String(xml ?? '')
    const m = />([A-Za-z0-9+/=\s]*)<\/(?:[A-Za-z0-9_.-]+:)?signoff>/.exec(raw)
    const payload = m?.[1]?.trim()
    if (!payload) return null
    const parsed = JSON.parse(fromBase64(payload))
    return normalizeSignoffRecord(parsed)
  } catch {
    return null
  }
}

/** 将签核决定写入 DOCX 字节流的内部 customXml 部件（纯 bytes 进出，不动正文与既有部件，不作身份根）。 */
export function embedSignoffMeta(bytes, signoff) {
  const input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const parts = unzipSync(input)
  const normalized = normalizeSignoffRecord(signoff)
  parts[SIGNOFF_PART] = strToU8(signoffToXml(normalized))
  const out = zipSync(parts, { level: 6 })
  return {
    ok: true,
    bytes: Buffer.from(out),
    part: SIGNOFF_PART,
    signoff: normalized,
    isIdentityRoot: false,
  }
}

/** 从 DOCX 字节流读取内部签核投影（未包含或损坏返回 null）。 */
export function readSignoffMeta(bytes) {
  const input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const parts = unzipSync(input)
  const raw = parts[SIGNOFF_PART]
  if (!raw) return null
  return signoffFromXml(strFromU8(raw))
}
