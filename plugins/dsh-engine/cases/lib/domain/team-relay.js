/**
 * @juscite/dsh-cases — Team sync loopback HTTP `/exchange` & `/join` relay server
 * and optional Rust helper process lifecycle.
 */
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import http from 'node:http'
import { NamedApiError, parseJsonSafe, trimStr } from '../shared.js'
import {
  AUTH_HEADER,
  STATE_KEYS,
  genPairingCode,
  hmacHex,
  hmacMatches,
  readRawBody,
  secretEquals,
  signRoster,
  verifySignedRoster,
} from './team-crypto.js'
import {
  buildExchangeBody,
  getIdentity,
  getSignedRoster,
  getState,
  mergeIncoming,
  runImmediate,
  saveSignedRosterAndMembers,
  setState,
} from './team-store.js'

export async function stopListener(svc) {
  if (svc.helperProc) {
    try { svc.helperProc.stdin.write(JSON.stringify({ cmd: 'stop' }) + '\n') } catch {}
    try { svc.helperProc.kill() } catch {}
    svc.helperProc = null
  }
  if (svc.server) {
    const s = svc.server
    svc.server = null
    svc.port = null
    await new Promise((resolve) => s.close(() => resolve()))
  }
}

function sendRelayJson(res, status, obj, auth = null) {
  const body = JSON.stringify(obj)
  const headers = { 'content-type': 'application/json; charset=utf-8', 'content-length': String(Buffer.byteLength(body)), connection: 'close' }
  if (auth) headers[AUTH_HEADER] = auth
  res.writeHead(status, headers)
  res.end(body)
}

async function handleExchangeRequest(svc, req, res, rawBuf) {
  const identity = getIdentity(svc.db)
  const secret = await svc.secretStore.get()
  if (!identity || !secret) return sendRelayJson(res, 403, { ok: false, error: 'not in team' })
  const claimed = req.headers[AUTH_HEADER]
  if (!hmacMatches(secret, rawBuf, typeof claimed === 'string' ? claimed : '')) return sendRelayJson(res, 403, { ok: false, error: 'auth failed' })
  const incoming = parseJsonSafe(rawBuf.toString('utf8'), null)
  if (!incoming) return sendRelayJson(res, 400, { ok: false, error: 'bad body' })
  if (incoming.teamId !== identity.teamId) return sendRelayJson(res, 403, { ok: false, error: 'team mismatch' })
  let mergeRes
  try {
    mergeRes = await mergeIncoming(svc, identity, incoming)
  } catch (err) {
    if (err instanceof NamedApiError && err.status === 403) return sendRelayJson(res, 403, { ok: false, code: err.code, error: err.message })
    const errPayload = { ok: false, partial: true, code: err.code || 'merge_failed', error: err.message }
    return sendRelayJson(res, err.status || 500, errPayload, hmacHex(secret, JSON.stringify(errPayload)))
  }
  if (mergeRes.kicked) {
    await stopListener(svc)
    const kickedPayload = { ok: false, code: 'kicked', error: '已被移出团队' }
    return sendRelayJson(res, 403, kickedPayload, hmacHex(secret, JSON.stringify(kickedPayload)))
  }
  const reply = buildExchangeBody(svc.db, identity)
  sendRelayJson(res, 200, reply, hmacHex(secret, JSON.stringify(reply)))
}

async function handleJoinRequest(svc, res, rawBuf) {
  const identity = getIdentity(svc.db)
  const secret = await svc.secretStore.get()
  if (!identity || !secret) return sendRelayJson(res, 403, { ok: false, error: 'not in team' })
  if (identity.role !== 'leader') return sendRelayJson(res, 404, { ok: false, error: '仅团队长可批准入队，请联系团队长' })
  const join = parseJsonSafe(rawBuf.toString('utf8'), null)
  if (!join) return sendRelayJson(res, 400, { ok: false, error: 'bad body' })
  if (join.teamId !== identity.teamId) return sendRelayJson(res, 403, { ok: false, error: 'team mismatch' })
  if (!secretEquals(getState(svc.db, STATE_KEYS.PAIRING_CODE), trimStr(join.code))) return sendRelayJson(res, 403, { ok: false, error: '配对码不正确' })
  const memberId = trimStr(join.memberId || randomUUID())
  const name = trimStr(join.name)
  if (!name) return sendRelayJson(res, 400, { ok: false, error: '需要成员名称' })
  try {
    const newSigned = runImmediate(svc.db, () => {
      const roster = verifySignedRoster(getSignedRoster(svc.db), secret)
      const existingMember = roster.members.find((m) => m.memberId === memberId)
      if (existingMember) existingMember.name = name
      else roster.members.push({ memberId, name, role: 'member', view: null, edit: [] })
      roster.seq += 1
      roster.updatedAt = new Date().toISOString()
      const signed = signRoster(roster, secret)
      saveSignedRosterAndMembers(svc.db, signed, roster)
      setState(svc.db, STATE_KEYS.PAIRING_CODE, genPairingCode())
      return signed
    })
    sendRelayJson(res, 200, { ok: true, teamSecret: secret, roster: newSigned })
  } catch (err) {
    sendRelayJson(res, 500, { ok: false, error: `入队轮换失败: ${err.message}` })
  }
}

async function handleHttpRequest(svc, req, res) {
  try {
    if (req.method !== 'POST') return sendRelayJson(res, 400, { ok: false, error: '只支持 POST' })
    const rawBuf = await readRawBody(req)
    const urlPath = (req.url || '').split('?')[0]
    if (urlPath === '/exchange') return await handleExchangeRequest(svc, req, res, rawBuf)
    if (urlPath === '/join') return await handleJoinRequest(svc, res, rawBuf)
    sendRelayJson(res, 404, { ok: false, error: 'not found' })
  } catch (err) {
    sendRelayJson(res, err.status || 500, { ok: false, error: err.message })
  }
}

async function spawnRustHelperIfBuilt(svc, identity) {
  if (!svc.binaryBuilt || svc.config?.preferRustHelper === false || svc.helperProc) return
  const secret = await svc.secretStore.get()
  const proc = spawn(svc.helperBin, [], { stdio: ['pipe', 'pipe', 'pipe'] })
  svc.helperProc = proc
  proc.stdin.write(JSON.stringify({
    cmd: 'init',
    db_path: svc.config?.casesDbPath || '',
    team: {
      team_id: identity.teamId, team_name: identity.teamName, team_secret: secret,
      member_id: identity.memberId, my_name: identity.myName, role: identity.role,
      pairing_code: identity.role === 'leader' ? getState(svc.db, STATE_KEYS.PAIRING_CODE) : null,
    },
    lan_enabled: true,
  }) + '\n')
  proc.stdin.write(JSON.stringify({ cmd: 'start' }) + '\n')
  proc.on('exit', () => { if (svc.helperProc === proc) svc.helperProc = null })
}

export async function startListener(svc) {
  const identity = getIdentity(svc.db)
  if (!identity) throw new NamedApiError('not_in_team', '未加入团队，无法启动团队监听', 400)
  if (getState(svc.db, STATE_KEYS.LAN_ENABLED) === '0') throw new NamedApiError('lan_disabled', '局域网同步开关已关闭', 403)
  await spawnRustHelperIfBuilt(svc, identity)
  if (svc.server) return { port: svc.port, listening: true }
  const srv = http.createServer((req, res) => { handleHttpRequest(svc, req, res) })
  await new Promise((resolve, reject) => { srv.once('error', reject); srv.listen(0, '127.0.0.1', resolve) })
  svc.server = srv
  svc.port = srv.address().port
  return { port: svc.port, listening: true }
}
