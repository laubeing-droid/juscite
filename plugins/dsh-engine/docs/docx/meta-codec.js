// Pure codecs for DOCX review metadata parts: snapshot, negotiation, governance ledger, DMS stamp, and signoff.
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { nowIso, xmlEscape } from '../shared/utils.js'

export const REVIEW_NS = 'https://juscite.app/review/1'
export const NEGOTIATION_NS = 'https://juscite.app/negotiation/1'
export const GOVERNANCE_NS = 'https://juscite.app/governance/1'
export const LEGACY_NAMESPACES = {
  [REVIEW_NS]: 'https://vaquill.ai/review/1',
  [NEGOTIATION_NS]: 'https://vaquill.ai/negotiation/1',
  [GOVERNANCE_NS]: 'https://vaquill.ai/governance/1',
}
export const STAMP_KEYS = { status: 'JusciteReviewStatus', by: 'JusciteReviewedBy', at: 'JusciteReviewedAt', type: 'JusciteContractType' }
export const LEGACY_STAMP_KEYS = { status: 'VaquillReviewStatus', by: 'VaquillReviewedBy', at: 'VaquillReviewedAt', type: 'VaquillContractType' }
export const CLAUSE_STATUSES = ['open', 'agreed', 'conceded', 'rejected']
export const GOVERNANCE_STATUSES = ['cleared', 'pending_signoff', 'signed_off']
export const INTEGRITY_STATES = ['verified', 'modified', 'unknown']
export const SIGNOFF_NS = 'https://juscite.app/signoff/1'
export const SIGNOFF_PART = 'customXml/juscite-signoff.xml'
export const SIGNOFF_AUTHORITY_STATUSES = ['attested_unverified', 'authority_verified']

const toBase64 = (s) => Buffer.from(String(s), 'utf8').toString('base64')
const fromBase64 = (b64) => Buffer.from(String(b64), 'base64').toString('utf8')

export const cap255 = (v) => [...String(v)].slice(0, 255).join('')
export const claimsSignedOff = (status) => /签核|签发|signed/i.test(String(status ?? ''))

export const snapshotToXml = (s) => `<r xmlns="${REVIEW_NS}" v="1">${toBase64(JSON.stringify(s))}</r>`

export function snapshotFromXml(xml) {
  try {
    const payload = />([A-Za-z0-9+/=\s]*)<\/(?:[A-Za-z0-9_.-]+:)?r>/.exec(xml)?.[1]?.trim()
    if (!payload) return null
    const parsed = JSON.parse(fromBase64(payload))
    return parsed.result ? parsed : null
  } catch { return null }
}

export function projectClauses(rows) {
  const map = { proposed: 'open', agreed: 'agreed', rejected: 'rejected' }, status = {}
  for (const row of Array.isArray(rows) ? rows : []) {
    const transport = map[row?.status], key = String(row?.clauseKey ?? '').trim()
    if (transport && key) status[key] = transport
  }
  return { savedAt: nowIso(), status }
}

export const negotiationToXml = (state) => `<n xmlns="${NEGOTIATION_NS}" v="1">${toBase64(JSON.stringify(state))}</n>`

export function negotiationFromXml(xml) {
  try {
    const payload = />([A-Za-z0-9+/=\s]*)<\/(?:[A-Za-z0-9_.-]+:)?n>/.exec(xml)?.[1]?.trim()
    if (!payload) return null
    const parsed = JSON.parse(fromBase64(payload))
    if (!parsed || typeof parsed.status !== 'object') return null
    const clean = {}
    for (const [k, v] of Object.entries(parsed.status)) if (typeof v === 'string' && CLAUSE_STATUSES.includes(v)) clean[k] = v
    return { savedAt: String(parsed.savedAt ?? ''), status: clean }
  } catch { return null }
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  const keys = Object.keys(value).filter(k => value[k] !== undefined).sort()
  return `{${keys.map(k => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`
}

async function sha256Hex(input) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('')
}

export async function computeIntegrity(ledger) {
  const { integrity: _omit, ...rest } = ledger
  return sha256Hex(stableStringify(rest))
}

export async function checkIntegrity(ledger) {
  if (!ledger?.integrity) return 'unknown'
  return (await computeIntegrity(ledger)) === ledger.integrity ? 'verified' : 'modified'
}

export async function ledgerAppend(ledger, entries, { status } = {}) {
  const next = { ...ledger, ...(status ? { status } : {}), events: [...(ledger.events ?? []), ...entries] }
  next.integrity = await computeIntegrity(next)
  return next
}

export const ledgerToXml = (ledger) => `<g xmlns="${GOVERNANCE_NS}" v="1">${toBase64(JSON.stringify(ledger))}</g>`

export function ledgerFromXml(xml) {
  try {
    const payload = />([A-Za-z0-9+/=\s]*)<\/(?:[A-Za-z0-9_.-]+:)?g>/.exec(xml)?.[1]?.trim()
    return payload ? JSON.parse(fromBase64(payload)) : null
  } catch { return null }
}

function normalizeSignoffRecord(input) {
  const src = input && typeof input === 'object' ? input : {}
  const hasReal = src.authority_status === 'authority_verified' && src.verified === true
    && typeof src.verified_role === 'string' && src.verified_role.trim() !== ''
    && typeof src.verified_by_principal === 'string' && src.verified_by_principal.trim() !== ''
  return {
    id: typeof src.id === 'string' ? src.id : '', level: typeof src.level === 'string' ? src.level : '',
    reason: typeof src.reason === 'string' ? src.reason : '', decided_by: cap255(typeof src.decided_by === 'string' ? src.decided_by : ''),
    role: cap255(typeof src.role === 'string' ? src.role : ''), decision: typeof src.decision === 'string' ? src.decision : '',
    basis_revision: Number.isSafeInteger(Number(src.basis_revision)) ? Number(src.basis_revision) : 0,
    policy_revision: typeof src.policy_revision === 'string' ? src.policy_revision : String(src.policy_revision ?? ''),
    authority_status: hasReal ? 'authority_verified' : 'attested_unverified', verified: hasReal,
    verified_role: hasReal ? cap255(src.verified_role.trim()) : '',
    verified_by_principal: hasReal ? cap255(src.verified_by_principal.trim()) : '',
    decided_at: typeof src.decided_at === 'string' && src.decided_at ? src.decided_at : nowIso(),
    isIdentityRoot: false,
    note: hasReal ? '已返回组织权限验证角色；本 XML 仍仅为便携副本投影，不作为身份根。' : '未验证身份（attested_unverified）；本 XML 仅为内档自述投影，不显示 verified，不作为身份根。',
  }
}

export function signoffToXml(signoff) {
  const rec = normalizeSignoffRecord(signoff), payload = toBase64(JSON.stringify(rec))
  return `<signoff xmlns="${SIGNOFF_NS}" v="1" authority_status="${xmlEscape(rec.authority_status)}" verified="${rec.verified ? 'true' : 'false'}" isIdentityRoot="false" decided_by="${xmlEscape(rec.decided_by)}" decision="${xmlEscape(rec.decision)}" basis_revision="${xmlEscape(rec.basis_revision)}" decided_at="${xmlEscape(rec.decided_at)}">${payload}</signoff>`
}

export function signoffFromXml(xml) {
  try {
    const payload = />([A-Za-z0-9+/=\s]*)<\/(?:[A-Za-z0-9_.-]+:)?signoff>/.exec(String(xml ?? ''))?.[1]?.trim()
    return payload ? normalizeSignoffRecord(JSON.parse(fromBase64(payload))) : null
  } catch { return null }
}

export function embedSignoffMeta(bytes, signoff) {
  const parts = unzipSync(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))
  const normalized = normalizeSignoffRecord(signoff)
  parts[SIGNOFF_PART] = strToU8(signoffToXml(normalized))
  return { ok: true, bytes: Buffer.from(zipSync(parts, { level: 6 })), part: SIGNOFF_PART, signoff: normalized, isIdentityRoot: false }
}

export function readSignoffMeta(bytes) {
  const raw = unzipSync(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))[SIGNOFF_PART]
  return raw ? signoffFromXml(strFromU8(raw)) : null
}
