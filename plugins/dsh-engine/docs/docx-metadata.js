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
