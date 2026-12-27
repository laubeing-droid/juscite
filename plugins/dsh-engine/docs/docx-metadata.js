/**
 * Review state as standard DOCX parts: DMS-readable stamp properties, review snapshot /
 * negotiation / governance custom XML, redaction & export sanitization — bytes in, bytes out.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WORKER_TIMEOUT_MS } from './shared/constants.js'
import { docsError, nowIso } from './shared/utils.js'
import {
  cap255, checkIntegrity, claimsSignedOff, CLAUSE_STATUSES, computeIntegrity, embedSignoffMeta,
  GOVERNANCE_NS, GOVERNANCE_STATUSES, INTEGRITY_STATES, ledgerAppend, ledgerFromXml, ledgerToXml,
  LEGACY_NAMESPACES, LEGACY_STAMP_KEYS, NEGOTIATION_NS, negotiationFromXml, negotiationToXml,
  projectClauses, readSignoffMeta, REVIEW_NS, SIGNOFF_AUTHORITY_STATUSES, SIGNOFF_NS, SIGNOFF_PART,
  signoffFromXml, signoffToXml, snapshotFromXml, snapshotToXml, STAMP_KEYS,
} from './docx/meta-codec.js'
import {
  barFor, cleanCopy, collectPartResiduals, docxTrackingMode, normalizeRedactValues,
  REDACT_MARKER, redactValues, scrubDocxPackage,
} from './docx/meta-redact.js'
import { cleanForExport } from './docx/meta-export-clean.js'

export {
  REVIEW_NS, NEGOTIATION_NS, GOVERNANCE_NS, LEGACY_NAMESPACES, STAMP_KEYS, LEGACY_STAMP_KEYS,
  CLAUSE_STATUSES, GOVERNANCE_STATUSES, INTEGRITY_STATES, SIGNOFF_NS, SIGNOFF_PART, SIGNOFF_AUTHORITY_STATUSES,
  cap255, claimsSignedOff, snapshotToXml, snapshotFromXml, projectClauses, negotiationToXml, negotiationFromXml,
  computeIntegrity, checkIntegrity, ledgerAppend, ledgerToXml, ledgerFromXml,
  signoffToXml, signoffFromXml, embedSignoffMeta, readSignoffMeta,
  REDACT_MARKER, barFor, normalizeRedactValues, docxTrackingMode, redactValues, scrubDocxPackage,
  collectPartResiduals, cleanCopy, cleanForExport,
}

const here = dirname(fileURLToPath(import.meta.url))
const metadataError = (message, status = 400, code = '') => docsError(message, status, code)

function officePythonLauncher() {
  const supplied = process.env.JUSCITE_OFFICE_PYTHON
  if (supplied && existsSync(supplied)) return { command: supplied, prefix: supplied.toLowerCase().endsWith('py') ? ['-3'] : [] }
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

function runWorker(reviewWorkerPath, request, bytes) {
  return new Promise((resolvePromise, rejectPromise) => {
    const directory = mkdtempSync(join(tmpdir(), '.juscite-docx-meta-'))
    const inputPath = join(directory, 'input.docx'), outputPath = join(directory, 'output.docx')
    const requestFile = join(directory, 'request.json'), responseFile = join(directory, 'response.json')
    let stderr = '', settled = false, child
    const finish = (error, data, output) => {
      if (settled) return
      settled = true; clearTimeout(timer)
      try { rmSync(directory, { recursive: true, force: true }) } catch {}
      if (error) rejectPromise(error); else resolvePromise({ data, output })
    }
    const timer = setTimeout(() => { try { child?.kill() } catch {} finish(metadataError('DOCX 部件处理超时（120s），原件未改动', 503)) }, WORKER_TIMEOUT_MS)
    try {
      writeFileSync(inputPath, bytes)
      writeFileSync(requestFile, JSON.stringify({ ...request, path: inputPath, output_path: outputPath }))
      const launcher = officePythonLauncher()
      child = spawn(launcher.command, [...launcher.prefix, '-X', 'utf8', reviewWorkerPath, requestFile, responseFile], {
        cwd: directory, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
      })
    } catch (error) { finish(metadataError('DOCX 部件处理无法启动：' + (error instanceof Error ? error.message : String(error)), 503)); return }
    child.stdout?.resume()
    child.stderr?.on('data', chunk => { stderr = (stderr + chunk).slice(-16_000) })
    child.stdin?.on('error', () => {}); child.stdin?.end()
    child.on('error', error => finish(metadataError('DOCX 部件处理进程失败：' + error.message, 503)))
    child.on('close', code => {
      let payload = null
      try { payload = JSON.parse(readFileSync(responseFile, 'utf8')) }
      catch { finish(metadataError(`文书处理未返回结果（exit ${code}）：${stderr.slice(-1200)}`, 502)); return }
      if (code !== 0 || !payload.ok) { finish(metadataError(payload.error || 'DOCX 部件处理失败', payload.status || 400)); return }
      finish(null, payload, existsSync(outputPath) ? readFileSync(outputPath) : null)
    })
  })
}

const commandOf = (ns) => (ns === REVIEW_NS || LEGACY_NAMESPACES[REVIEW_NS] === ns ? 'snapshot'
  : ns === NEGOTIATION_NS || LEGACY_NAMESPACES[NEGOTIATION_NS] === ns ? 'negotiation'
    : ns === GOVERNANCE_NS || LEGACY_NAMESPACES[GOVERNANCE_NS] === ns ? 'ledger' : undefined)

export function createDocxMetadata({ reviewWorkerPath } = {}) {
  if (typeof reviewWorkerPath !== 'string' || !reviewWorkerPath.trim()) throw metadataError('createDocxMetadata 需要 reviewWorkerPath（review-worker.py 路径）')
  const worker = reviewWorkerPath.trim()
  async function writeCustomPart(bytes, { ns, key, value }) {
    if (!Buffer.isBuffer(bytes) || !bytes.length) throw metadataError('DOCX bytes 无效')
    if (ns === 'docProps') {
      if (typeof key !== 'string' || !key.trim()) throw metadataError('docProps 属性面需要 key')
      if (typeof value !== 'string') throw metadataError('docProps 属性面 value 须为文本')
      return (await runWorker(worker, { operation: 'stamp', action: 'props-write', property: { key, value: cap255(value) } }, bytes)).output
    }
    const command = commandOf(ns)
    if (!command) throw metadataError(`不支持的 customXml 命名空间：${ns}`)
    if (typeof value !== 'string' || !value.trim()) throw metadataError('customXml 部件面 value 须为 XML 文本')
    return (await runWorker(worker, { operation: command, action: 'write', ns, xml: value }, bytes)).output
  }
  async function readCustomPart(bytes, ns) {
    if (!Buffer.isBuffer(bytes) || !bytes.length) throw metadataError('DOCX bytes 无效')
    if (ns === 'docProps') { const { data } = await runWorker(worker, { operation: 'stamp', action: 'read' }, bytes); return { present: data.present, properties: data.properties } }
    const command = commandOf(ns)
    if (!command) throw metadataError(`不支持的 customXml 命名空间：${ns}`)
    const { data } = await runWorker(worker, { operation: command, action: 'read', ns }, bytes)
    return { present: data.present, xml: data.xml }
  }
  return {
    writeCustomPart, readCustomPart,
    async stampReview(bytes, stamp) {
      const status = String(stamp?.status ?? '').trim()
      if (!status) throw metadataError('stamp 需要 status')
      const payload = { status: cap255(status), at: cap255(stamp?.at || nowIso()), ...(stamp?.by ? { by: cap255(stamp.by) } : {}), ...(stamp?.contractType ? { contractType: cap255(stamp.contractType) } : {}) }
      return (await runWorker(worker, { operation: 'stamp', action: 'write', stamp: payload }, bytes)).output
    },
    async readReviewStamp(bytes) { const { data } = await runWorker(worker, { operation: 'stamp', action: 'read' }, bytes); return { ...data, properties: data.properties } },
    snapshotWrite: (bytes, snapshot) => writeCustomPart(bytes, { ns: REVIEW_NS, value: snapshotToXml(snapshot) }),
    snapshotRead: async (bytes) => { const { xml, present } = await readCustomPart(bytes, REVIEW_NS); return { present, snapshot: present ? snapshotFromXml(xml) : null } },
    negotiationWrite: (bytes, state) => writeCustomPart(bytes, { ns: NEGOTIATION_NS, value: negotiationToXml(state) }),
    negotiationRead: async (bytes) => { const { xml, present } = await readCustomPart(bytes, NEGOTIATION_NS); return { present, state: present ? negotiationFromXml(xml) : null } },
    async ledgerAppendBytes(bytes, entries, { status } = {}) {
      const { data, output } = await runWorker(worker, { operation: 'ledger', action: 'append', entries, ...(status ? { status } : {}) }, bytes)
      return { output, ledger: data.ledger, integrityState: data.integrity_state }
    },
    async ledgerCheck(bytes) { const { data } = await runWorker(worker, { operation: 'ledger', action: 'check' }, bytes); return { present: data.present, ledger: data.ledger ?? null, integrityState: data.integrity_state } },
  }
}
