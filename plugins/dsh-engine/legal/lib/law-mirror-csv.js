/** Streaming CSV reader, mirror fingerprint, and effectivity core for lccc mirror. */
import { createReadStream, openSync, readSync, closeSync, statSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { SUPERSEDED_CODES, DATE8_RE } from './shared.js'

export const MIRROR_SHA = 'SHA256SUMS'
export const DOCS_CSV = 'legal_documents.csv'
export const CONTENTS_CSV = 'legal_contents.csv'
export const WJBS_PREFIX = '1.2.156.3005.6-'
export const EFFECT_CODES = { '01': '有效', '02': '尚未施行', '03': '已修改', '04': '已废止', '05': '已失效' }
const REPLACEMENT_UNKNOWN_REASON = 'legal_relations 空表（lccc 唯一镜像现形态：替代链数据缺，恒 unknown 不编造）'
const WJBS_BODY_RE = /^\d{31}$/

const countOpenQuotes = (s) => s.replace(/""/g, '').split('"').length - 1

export class CsvLineAssembler {
  buf = ''
  push(line) {
    this.buf = this.buf === '' ? line : this.buf + '\n' + line
    if (countOpenQuotes(this.buf) % 2 === 0) { const logical = this.buf; this.buf = ''; return { logical } }
    return { logical: null }
  }
  drain() { const rest = this.buf; this.buf = ''; return rest === '' ? null : rest }
}

export function parseCsvLine(line) {
  const out = []
  let cur = '', inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (inQuotes) {
      if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++ } else inQuotes = false }
      else cur += c
    } else if (c === '"') inQuotes = true
    else if (c === ',') { out.push(cur); cur = '' }
    else cur += c
  }
  out.push(cur)
  return out
}

function shaSumsStats(root) {
  return new Promise((resolve, reject) => {
    let entries = 0
    const rl = createInterface({ input: createReadStream(join(root, MIRROR_SHA), { encoding: 'utf8' }), crlfDelay: Infinity })
    rl.on('line', () => { entries++ })
    rl.on('close', () => {
      const h = createHash('sha256'), fd = openSync(join(root, MIRROR_SHA), 'r'), buf = Buffer.alloc(1 << 20)
      try { for (;;) { const n = readSync(fd, buf, 0, buf.length, null); if (n === 0) break; h.update(n === buf.length ? buf : buf.subarray(0, n)) } }
      finally { closeSync(fd) }
      resolve({ entries, self256: h.digest('hex') })
    })
    rl.on('error', reject)
  })
}

export async function mirrorFingerprint(root) {
  const docsBytes = statSync(join(root, DOCS_CSV)).size
  const { entries } = await shaSumsStats(root)
  return `${docsBytes}:${entries}`
}

export function scanCsvRows(root, file, visit) {
  return new Promise((resolve, reject) => {
    const input = createReadStream(join(root, file), { encoding: 'utf8' })
    const rl = createInterface({ input, crlfDelay: Infinity }), asm = new CsvLineAssembler()
    let header = null, first = true, stopped = false
    rl.on('line', (line) => {
      if (stopped) return
      const { logical } = asm.push(first ? line.replace(/^\uFEFF/, '') : line)
      if (logical === null) return
      if (first) { first = false; header = parseCsvLine(logical); return }
      if (visit(header, parseCsvLine(logical)) === false) { stopped = true; rl.close(); rl.emit('close'); input.destroy() }
    })
    rl.on('close', () => { stopped = true; resolve() })
    rl.on('error', (err) => { input.destroy(); reject(err) })
  })
}

export function findDocumentByKey(root, key) {
  const keyBody = key.startsWith(WJBS_PREFIX) ? key.slice(WJBS_PREFIX.length) : key
  const keyPrefixed = key.startsWith(WJBS_PREFIX) ? key : WJBS_PREFIX + key
  return new Promise((resolve, reject) => {
    const input = createReadStream(join(root, DOCS_CSV), { encoding: 'utf8' })
    const rl = createInterface({ input, crlfDelay: Infinity }), asm = new CsvLineAssembler()
    let header = null, first = true, done = false, found
    rl.on('line', (line) => {
      if (done) return
      const { logical } = asm.push(first ? line.replace(/^\uFEFF/, '') : line)
      if (logical === null) return
      if (first) { first = false; header = parseCsvLine(logical); return }
      if (!logical.includes(key) && !logical.includes(keyBody)) return
      const cells = parseCsvLine(logical), wjbs = (cells[0] ?? '').trim(), btCol = header.indexOf('BT'), bt = btCol >= 0 ? (cells[btCol] ?? '').trim() : ''
      if (wjbs === key || wjbs === keyBody || wjbs === keyPrefixed || (bt !== '' && bt === key)) {
        found = Object.fromEntries(header.map((col, i) => [col, cells[i] ?? '']))
        done = true; rl.close(); rl.emit('close'); input.destroy()
      }
    })
    rl.on('close', () => { done = true; resolve(found) })
    rl.on('error', (err) => { input.destroy(); reject(err) })
  })
}

function evaluateEffectivityWindow(result, { sxx, sxrq, shxrq }, asOf) {
  if (asOf === null) { result.signs_current = sxx === '01'; return result }
  if (!DATE8_RE.test(asOf)) { result.reasons.push('AS_OF_MALFORMED'); return result }
  if (!sxrq) { result.reasons.push('NO_EFFECTIVE_DATE_WINDOW_UNKNOWN'); return result }
  let win = sxrq <= asOf ? 'yes' : 'no'
  if (win === 'yes') {
    if (shxrq && asOf >= shxrq) win = 'no'
    else if (sxx === '02') { result.reasons.push('STATUS_WINDOW_CONFLICT_NOT_YET_IN_FORCE'); result.in_force_window = 'unknown'; return result }
    else if (SUPERSEDED_CODES.has(sxx) && !shxrq) { result.reasons.push('SUPERSEDED_WITHOUT_EXPIRY_DATE_WINDOW_UNKNOWN'); result.in_force_window = 'unknown'; return result }
  }
  result.in_force_window = win
  result.signs_current = sxx === '01' && win === 'yes'
  if (sxx === '01' && win === 'no') result.reasons.push('BEFORE_EFFECTIVE_DATE_AT_AS_OF')
  return result
}

export function resolveEffectivityFromRow(doc, asOf) {
  const wjbs = (doc.WJBS ?? '').trim()
  const result = {
    identifier: wjbs, found: true, title: doc.BT ?? null, status_code: null, status_label: 'unknown',
    in_force_window: 'unknown', signs_current: false, replacement: 'unknown', replacement_reason: REPLACEMENT_UNKNOWN_REASON,
    text_permission: 'unknown', checks: [], reasons: [], timepoint_positioned: asOf !== null,
    note: '主仓形态=lccc 唯一镜像本地段：F64 付费/web 降级链与 text_permission 渠道分类具名不搬；效力判定骨架=lccc_consumer 冻结面 resolve_effectivity 转写',
  }
  const check = (name, ok, detail = '') => { result.checks.push({ name, result: ok ? 'pass' : 'fail', detail }); return ok }
  const body = wjbs.startsWith(WJBS_PREFIX) ? wjbs.slice(WJBS_PREFIX.length) : ''
  if (!check('identifier_format', WJBS_BODY_RE.test(body), wjbs)) { result.reasons.push('INVALID_WJBS_FORMAT'); return result }
  const gbrq = (doc.GBRQ ?? '').trim(), sxx = (doc.SXX ?? '').trim(), de01018 = (doc.DE_01018 ?? '').trim()
  const sxrq = (doc.SXRQ ?? '').trim(), shxrq = (doc.SHXRQ ?? '').trim()
  const hasCode = !!body, codeOk = hasCode && body === (doc.DE_01001 ?? '').trim()
  check('has_gb_file_code', hasCode, hasCode ? body : 'DE_01001 empty')
  if (hasCode) check('wjbs_body_matches_de01001', codeOk)
  if (hasCode && codeOk) check('code_promulgation_date_matches_gbrq', body.slice(14, 22) === gbrq, `${body.slice(14, 22)} vs ${gbrq}`)
  const statusAgree = sxx === de01018 && sxx in EFFECT_CODES
  check('sxx_matches_de01018', sxx === de01018, `${sxx} vs ${de01018}`)
  check('sxx_in_effect_codes', sxx in EFFECT_CODES, sxx)
  const datesOk = [gbrq, sxrq, shxrq].every((v) => !v || DATE8_RE.test(v))
  check('date_fields_wellformed', datesOk, `GBRQ=${gbrq} SXRQ=${sxrq} SHXRQ=${shxrq}`)
  if (statusAgree) { result.status_code = sxx; result.status_label = EFFECT_CODES[sxx] }
  if (!(hasCode && codeOk && body.slice(14, 22) === gbrq && statusAgree && datesOk)) {
    result.reasons.push(!hasCode ? 'NO_GB_FILE_CODE_SCOPE_GAP' : !codeOk ? 'WJBS_BODY_MISMATCH' : body.slice(14, 22) !== gbrq ? 'CODE_DATE_VS_GBRQ_CONFLICT' : !statusAgree ? 'SXX_VS_DE01018_CONFLICT' : 'DATE_FIELD_MALFORMED')
    return result
  }
  return evaluateEffectivityWindow(result, { sxx, sxrq, shxrq }, asOf)
}

export function citationGateFromRow(doc, asOf) {
  const gate = (basis, decision, code, reasons) => ({
    identifier: basis.identifier, decision, code, status_label: basis.status_label, in_force_window: basis.in_force_window,
    signs_current: basis.signs_current === true && decision === 'ALLOWED', replacement: basis.replacement, replacement_reason: basis.replacement_reason, reasons,
  })
  if (asOf === null) return gate(resolveEffectivityFromRow(doc, null), 'UNKNOWN', 'AS_OF_REQUIRED_FAIL_CLOSED', ['缺适用时点（as_of）：时点定位不可做，不签现行'])
  const basis = resolveEffectivityFromRow(doc, asOf), reasons = [...basis.reasons], status = basis.status_label, win = basis.in_force_window
  if (!basis.found) return gate(basis, 'UNKNOWN', `NOT_FOUND_UNKNOWN:${reasons[0] ?? 'LOCAL_FACE_NOT_FOUND'}`, reasons)
  if (!basis.checks.every((c) => c.result === 'pass')) return gate(basis, 'UNKNOWN', `FACE_STRUCTURAL_GAP_FAIL_CLOSED:${reasons[0] ?? 'STRUCTURAL'}`, reasons)
  if (reasons.includes('AS_OF_MALFORMED')) return gate(basis, 'UNKNOWN', 'AS_OF_MALFORMED_FAIL_CLOSED', reasons)
  if (status === '已废止') return gate(basis, 'BLOCKED', 'ABOLISHED_NOT_CITABLE', [...reasons, '被废除检索到也不许引（F69 引证闸原样）'])
  if (status === '已修改' || status === '已失效') return gate(basis, 'BLOCKED', 'SUPERSEDED_NOT_CITABLE', [...reasons, '已被替代版本提示=unknown；被替代检索到也不许引'])
  if (status === 'unknown') return gate(basis, 'UNKNOWN', 'STATUS_UNKNOWN_FAIL_CLOSED', reasons)
  if (status === '尚未施行') return win === 'unknown' ? gate(basis, 'UNKNOWN', 'STATUS_WINDOW_CONFLICT_FAIL_CLOSED', reasons) : gate(basis, 'BLOCKED', 'NOT_YET_IN_FORCE_AT_AS_OF', reasons)
  if (win === 'unknown') return gate(basis, 'UNKNOWN', 'WINDOW_UNKNOWN_FAIL_CLOSED', reasons)
  if (win === 'no') return gate(basis, 'BLOCKED', 'NOT_YET_IN_FORCE_AT_AS_OF', reasons.includes('BEFORE_EFFECTIVE_DATE_AT_AS_OF') ? reasons : [...reasons, 'BEFORE_EFFECTIVE_DATE_AT_AS_OF'])
  return gate(basis, 'ALLOWED', 'CURRENT_IN_FORCE_CITABLE', reasons)
}
