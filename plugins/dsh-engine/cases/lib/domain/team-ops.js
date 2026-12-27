/**
 * @juscite/dsh-cases — Team membership lifecycle, peer exchange/sync,
 * note-edit actions, and status builder.
 */
import { randomUUID } from 'node:crypto'
import { NamedApiError, parseJsonSafe, trimStr } from '../shared.js'
import {
  AUTH_HEADER,
  EDITABLE_FIELDS,
  EDITS_PAGE_CAP,
  SNAPSHOT_ALLOWED_FIELDS,
  STATE_KEYS,
  canView,
  genPairingCode,
  genSecret,
  hmacHex,
  hmacMatches,
  signRoster,
  verifySignedRoster,
} from './team-crypto.js'
import {
  applyMyPendingEdits,
  buildExchangeBody,
  clearTeamTables,
  getIdentity,
  getPeers,
  getSelectedFields,
  getSignedRoster,
  getState,
  listConflicts,
  listEdits,
  loadAllSnapshots,
  loadVerifiedRoster,
  mergeIncoming,
  rebuildOwnSnapshot,
  rowToEdit,
  runImmediate,
  saveSignedRosterAndMembers,
  setIdentity,
  setPeers,
  setState,
  writeEditRow,
} from './team-store.js'
import { startListener, stopListener } from './team-relay.js'

export async function clearTeamData(svc, { clearSecret = true } = {}) {
  await stopListener(svc)
  clearTeamTables(svc.db)
  if (clearSecret) {
    try { await svc.secretStore.delete() } catch (err) {
      if (!/bridge_unsupported_service|unavailable/i.test(String(err?.message ?? ''))) throw err
    }
  }
  return { cleared: true, listening: false }
}

export async function setLanEnabled(svc, enabled) {
  setState(svc.db, STATE_KEYS.LAN_ENABLED, enabled ? '1' : '0')
  if (!enabled) await stopListener(svc)
  else if (getIdentity(svc.db)) await startListener(svc)
  return getStatus(svc)
}

export function setSelectedFields(svc, fields) {
  const clean = (Array.isArray(fields) ? fields : []).filter((f) => SNAPSHOT_ALLOWED_FIELDS.includes(f))
  setState(svc.db, STATE_KEYS.SELECTED_FIELDS, JSON.stringify(clean))
  return rebuildOwnSnapshot(svc, { selectedFields: clean })
}

export async function applyOwnPendingEdits(svc) {
  const identity = getIdentity(svc.db)
  const roster = await loadVerifiedRoster(svc.db, svc.secretStore)
  return identity && roster ? applyMyPendingEdits(svc, identity, roster) : { applied: 0, rejected: 0 }
}

export function buildOwnExchangeBody(svc) {
  const identity = getIdentity(svc.db)
  if (!identity) throw new NamedApiError('not_in_team', '尚未加入团队', 400)
  return buildExchangeBody(svc.db, identity)
}

export async function createTeam(svc, { teamName, myName, selectedFields = null, start = true, memberId = null }) {
  const name = trimStr(teamName)
  const mine = trimStr(myName)
  if (!name || !mine) throw new NamedApiError('validation_error', '需要团队名称和本人名称', 400)
  await clearTeamData(svc, { clearSecret: true })
  const secret = genSecret()
  const teamId = `team_${randomUUID()}`
  const mid = memberId ? String(memberId) : `mem_${randomUUID()}`
  const roster = {
    teamId, teamName: name, seq: 1, updatedAt: new Date().toISOString(),
    members: [{ memberId: mid, name: mine, role: 'leader', view: null, edit: [] }],
  }
  await svc.secretStore.set(secret)
  setIdentity(svc.db, { teamId, teamName: name, memberId: mid, myName: mine, role: 'leader' })
  setState(svc.db, STATE_KEYS.PAIRING_CODE, genPairingCode())
  setState(svc.db, STATE_KEYS.LAN_ENABLED, '1')
  if (Array.isArray(selectedFields)) {
    setState(svc.db, STATE_KEYS.SELECTED_FIELDS, JSON.stringify(selectedFields.filter((f) => SNAPSHOT_ALLOWED_FIELDS.includes(f))))
  }
  saveSignedRosterAndMembers(svc.db, signRoster(roster, secret), roster)
  rebuildOwnSnapshot(svc)
  if (start) await startListener(svc)
  return getStatus(svc)
}

export async function joinTeam(svc, { teamId, code, myName, peerUrl, memberId = null, selectedFields = null, start = true }) {
  const tid = trimStr(teamId)
  const pcode = trimStr(code)
  const mine = trimStr(myName)
  const url = trimStr(peerUrl).replace(/\/+$/, '')
  if (!tid || !pcode || !mine || !url) throw new NamedApiError('validation_error', '需要 teamId、配对码、本人名称与团队长地址', 400)
  if (!svc.outboundAllowed) throw new NamedApiError('outbound_denied', '出站策略拒绝局域网连接', 403)
  const mid = memberId ? String(memberId) : `mem_${randomUUID()}`
  const resp = await fetch(`${url}/join`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ teamId: tid, code: pcode, memberId: mid, name: mine }),
  })
  const data = await resp.json().catch(() => ({}))
  if (!resp.ok) throw new NamedApiError('join_rejected', data.error || `HTTP ${resp.status}`, resp.status)
  const roster = verifySignedRoster(data.roster, data.teamSecret)
  if (roster.teamId !== tid) throw new NamedApiError('team_mismatch', '团队长响应团队不匹配', 403)
  await clearTeamData(svc, { clearSecret: true })
  await svc.secretStore.set(data.teamSecret)
  setIdentity(svc.db, { teamId: roster.teamId, teamName: roster.teamName, memberId: mid, myName: mine, role: 'member' })
  setState(svc.db, STATE_KEYS.LAN_ENABLED, '1')
  setPeers(svc.db, [url])
  if (Array.isArray(selectedFields)) {
    setState(svc.db, STATE_KEYS.SELECTED_FIELDS, JSON.stringify(selectedFields.filter((f) => SNAPSHOT_ALLOWED_FIELDS.includes(f))))
  }
  saveSignedRosterAndMembers(svc.db, data.roster, roster)
  rebuildOwnSnapshot(svc)
  if (start) await startListener(svc)
  return getStatus(svc)
}

export async function exchangeWith(svc, peerUrl) {
  const identity = getIdentity(svc.db)
  const secret = await svc.secretStore.get()
  if (!identity || !secret) throw new NamedApiError('not_in_team', '尚未加入团队', 400)
  if (!svc.outboundAllowed) throw new NamedApiError('outbound_denied', '出站策略拒绝局域网连接', 403)
  const jsonStr = JSON.stringify(buildExchangeBody(svc.db, identity))
  const target = `${String(peerUrl).replace(/\/+$/, '')}/exchange`
  const resp = await fetch(target, {
    method: 'POST',
    headers: { 'content-type': 'application/json', [AUTH_HEADER]: hmacHex(secret, jsonStr) },
    body: jsonStr,
  })
  const respText = await resp.text()
  if (!resp.ok) {
    const parsed = parseJsonSafe(respText, null)
    throw new NamedApiError(parsed?.code || 'exchange_failed', parsed?.error || `HTTP ${resp.status}`, resp.status, {
      partial: parsed?.partial === true || resp.status >= 500,
    })
  }
  if (!hmacMatches(secret, respText, resp.headers.get(AUTH_HEADER) || '')) {
    throw new NamedApiError('response_auth_failed', '响应 HMAC 校验失败', 403)
  }
  const incoming = JSON.parse(respText)
  if (incoming.fromMember === identity.memberId) setState(svc.db, STATE_KEYS.DUPLICATE_NOTICE, '检测到复制身份（同 memberId），请重新配成员。')
  return mergeIncoming(svc, identity, incoming)
}

export async function syncWithPeers(svc, peerUrls = null) {
  const identity = getIdentity(svc.db)
  if (!identity) throw new NamedApiError('not_in_team', '尚未加入团队', 400)
  if (getState(svc.db, STATE_KEYS.KICKED_NOTICE)) throw new NamedApiError('kicked', '已被移出团队，停止同步', 403)
  const rebuild = rebuildOwnSnapshot(svc)
  const targets = Array.isArray(peerUrls) && peerUrls.length ? peerUrls : getPeers(svc.db)
  const report = {
    peersFound: targets.length, peersSynced: 0, snapshotsMerged: 0, editsMerged: 0, appliedCount: 0,
    rejectedNonRoster: 0, conflicts: rebuild.conflict ? [rebuild.conflictDetail] : [], errors: [], partial: false,
  }
  for (const url of targets) {
    try {
      const res = await exchangeWith(svc, url)
      report.peersSynced += 1
      report.snapshotsMerged += res.merged
      report.editsMerged += res.editsMerged
      report.appliedCount += res.appliedCount
      report.rejectedNonRoster += res.rejectedNonRoster
      report.conflicts.push(...res.conflicts)
      if (res.kicked) {
        await stopListener(svc)
        report.partial = true
        report.errors.push(`${url}: 已被移出团队`)
        break
      }
    } catch (err) {
      report.partial = true
      report.errors.push(`${url}: ${err.message}`)
    }
  }
  return report
}

export async function updateRoster(svc, mutator) {
  const identity = getIdentity(svc.db)
  const secret = await svc.secretStore.get()
  if (!identity || !secret) throw new NamedApiError('not_in_team', '尚未加入团队', 400)
  if (identity.role !== 'leader') throw new NamedApiError('forbidden', '仅团队长可修改成员与权限', 403)
  return runImmediate(svc.db, () => {
    const roster = verifySignedRoster(getSignedRoster(svc.db), secret)
    mutator(roster)
    roster.seq += 1
    roster.updatedAt = new Date().toISOString()
    saveSignedRosterAndMembers(svc.db, signRoster(roster, secret), roster)
    return roster
  })
}

function resolveTargetCase(svc, identity, target, cid, caseName) {
  if (target === identity.memberId) {
    const local = svc.cases?.get?.(cid)
    return local ? { exists: true, caseName: caseName || local.title || local.name || '' } : { exists: false, caseName }
  }
  const snapRow = svc.db.prepare('SELECT payload FROM team_snapshots WHERE member_id = ?').get(target)
  const parsed = parseJsonSafe(snapRow?.payload, null)
  const match = (parsed?.cases || []).find((c) => c.id === cid)
  return match ? { exists: true, caseName: caseName || match.name || '' } : { exists: false, caseName }
}

export async function submitEdit(svc, { id = null, targetMemberId, caseId, caseName = '', field = 'note', value }) {
  const identity = getIdentity(svc.db)
  if (!identity) throw new NamedApiError('not_in_team', '尚未加入团队', 400)
  if (getState(svc.db, STATE_KEYS.KICKED_NOTICE)) throw new NamedApiError('kicked', '已被移出团队', 403)
  if (!EDITABLE_FIELDS.includes(field)) {
    throw new NamedApiError('editable_field_rejected', `不支持的编辑字段：${field}（仅允许备注 note，拒绝 workflow_status 等案件主字段）`, 400)
  }
  const target = trimStr(targetMemberId)
  const cid = trimStr(caseId)
  const text = trimStr(value)
  if (!target || !cid || !text) throw new NamedApiError('validation_error', '需要 targetMemberId、caseId 与备注正文', 400)
  const roster = await loadVerifiedRoster(svc.db, svc.secretStore)
  if (!roster) throw new NamedApiError('roster_unavailable', '团队名单不可用', 403)
  if (!roster.members.some((m) => m.memberId === identity.memberId)) throw new NamedApiError('not_in_roster', '当前成员不在团队名单内', 403)
  if (!roster.members.some((m) => m.memberId === target)) throw new NamedApiError('unknown_member', '目标成员不在当前团队名单内', 404)
  if (!canView(roster, identity.memberId, target)) throw new NamedApiError('forbidden', '无权向该成员提交备注', 403)
  const found = resolveTargetCase(svc, identity, target, cid, caseName)
  if (!found.exists) throw new NamedApiError('unknown_case', `目标成员不存在该案件 ID：${cid}`, 404)
  const now = new Date().toISOString()
  const edit = {
    id: id ? String(id) : `tedit_${randomUUID()}`, teamId: identity.teamId, editorId: identity.memberId,
    editorName: identity.myName, targetMemberId: target, caseId: cid, caseName: found.caseName,
    field: 'note', value: text, prevValue: null, state: 'pending',
    seq: Number.parseInt(getState(svc.db, STATE_KEYS.OWN_SEQ) || '0', 10) || 0,
    revision: 1, createdAt: now, appliedAt: null, updatedAt: now,
  }
  writeEditRow(svc.db, edit)
  return edit
}

function loadIdentityAndEdit(db, editId) {
  const identity = getIdentity(db)
  if (!identity) throw new NamedApiError('not_in_team', '尚未加入团队', 400)
  const row = db.prepare('SELECT * FROM team_edits WHERE id = ?').get(String(editId ?? ''))
  if (!row) throw new NamedApiError('not_found', '未找到该团队备注记录', 404)
  return { identity, edit: rowToEdit(row) }
}

export async function revertEdit(svc, editId) {
  const { identity, edit: e } = loadIdentityAndEdit(svc.db, editId)
  if (e.targetMemberId !== identity.memberId) throw new NamedApiError('forbidden', '只能撤销对本人案件的团队备注', 403)
  if (e.state !== 'pending' && e.state !== 'applied') throw new NamedApiError('invalid_state', `当前状态 ${e.state} 不可撤销`, 409)
  const updated = { ...e, state: 'reverted', revision: e.revision + 1, updatedAt: new Date().toISOString() }
  writeEditRow(svc.db, updated)
  return updated
}

export async function cancelEdit(svc, editId) {
  const { identity, edit: e } = loadIdentityAndEdit(svc.db, editId)
  if (e.editorId !== identity.memberId) throw new NamedApiError('forbidden', '只能取消本人发起的待处理备注', 403)
  if (e.state !== 'pending') throw new NamedApiError('invalid_state', '仅待处理备注可取消', 409)
  const updated = { ...e, state: 'cancelled', revision: e.revision + 1, updatedAt: new Date().toISOString() }
  writeEditRow(svc.db, updated)
  return updated
}

export async function convertEditToNote(svc, editId) {
  const { identity, edit: e } = loadIdentityAndEdit(svc.db, editId)
  if (e.targetMemberId !== identity.memberId) throw new NamedApiError('forbidden', '仅本案所有人可转为本地工作笔记', 403)
  if (e.state !== 'applied') throw new NamedApiError('invalid_state', '仅已应用的团队备注可转为工作笔记', 409)
  if (!svc.cases?.get?.(e.caseId)) throw new NamedApiError('unknown_case', '本机案件不存在', 404)
  const note = svc.cases.addNote({ caseId: e.caseId, body: `[团队备注 · ${e.editorName} (${e.editorId})]\n${e.value}` })
  return { ok: true, note, editId: e.id, caseId: e.caseId }
}

export async function getStatus(svc, { offset = 0, limit = EDITS_PAGE_CAP } = {}) {
  const { db } = svc
  const identity = getIdentity(db)
  const roster = await loadVerifiedRoster(db, svc.secretStore)
  const page = listEdits(db, { offset, limit })
  const snapshots = loadAllSnapshots(db)
  const visibleSnapshots = identity && roster ? snapshots.filter((s) => canView(roster, identity.memberId, s.memberId)) : snapshots
  const pendingCount = Number(db.prepare("SELECT COUNT(*) AS n FROM team_edits WHERE state = 'pending'").get().n)
  return {
    ok: true, joined: !!identity, teamId: identity?.teamId ?? null, teamName: identity?.teamName ?? null,
    memberId: identity?.memberId ?? null, myName: identity?.myName ?? null, role: identity?.role ?? null,
    isLeader: identity?.role === 'leader', pairingCode: identity?.role === 'leader' ? getState(db, STATE_KEYS.PAIRING_CODE) : null,
    listening: !!svc.server || !!svc.helperProc, port: svc.port, peerUrl: svc.port ? `http://127.0.0.1:${svc.port}` : null,
    peers: getPeers(db), transport: svc.helperProc ? 'rust-helper' : 'local-http-relay',
    binaryBuilt: svc.binaryBuilt, mdnsAvailable: !!svc.helperProc, lanEnabled: getState(db, STATE_KEYS.LAN_ENABLED) !== '0',
    selectedFields: getSelectedFields(db), availableFields: [...SNAPSHOT_ALLOWED_FIELDS],
    trustModel: '全包接力（共享密钥仅挡队外请求，非逐人保密隔离，非端到端加密，非独立作者认证）',
    roster,
    snapshots: visibleSnapshots.map((s) => ({
      memberId: s.memberId, name: s.name, seq: s.seq, updatedAt: s.updatedAt,
      cases: parseJsonSafe(s.payload, { cases: [] })?.cases || [],
    })),
    edits: page.edits.filter((e) => !identity || !roster || canView(roster, identity.memberId, e.targetMemberId) || e.editorId === identity.memberId),
    editsTotal: page.total, editsHasMore: page.hasMore, pendingCount, conflicts: listConflicts(db),
    kickedNotice: getState(db, STATE_KEYS.KICKED_NOTICE) || null,
    duplicateNotice: getState(db, STATE_KEYS.DUPLICATE_NOTICE) || null,
  }
}
