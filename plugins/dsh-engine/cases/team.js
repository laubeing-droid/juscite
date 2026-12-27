/**
 * @juscite/dsh-cases — Team LAN gossip relay & note-edit relay service (P14-W59: A0561 / A0494).
 *
 * Host adapter managing optional Rust helper binary, built-in loopback HTTP `/exchange` & `/join`
 * relay, auxiliary tables inside the `cases` SQLite DB, and 6 authenticated routes under `/api/juscite-cases`.
 */
import { existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NamedApiError, jsonResponse, queryOf } from './lib/shared.js'
import {
  EDITS_PAGE_CAP,
  STATE_KEYS,
  defaultExportSnapshot,
  defaultKeychainAdapter,
  filterSnapshotCase,
} from './lib/domain/team-crypto.js'
import {
  getIdentity,
  getSelectedFields,
  getState,
  initTeamSchema,
  listConflicts,
  listEdits,
  mergeEdits,
  mergeIncoming,
  mergeSnapshots,
  rebuildOwnSnapshot,
  setPeers,
} from './lib/domain/team-store.js'
import { startListener, stopListener } from './lib/domain/team-relay.js'
import {
  applyOwnPendingEdits,
  buildOwnExchangeBody,
  cancelEdit,
  clearTeamData,
  convertEditToNote,
  createTeam,
  exchangeWith,
  getStatus,
  joinTeam,
  revertEdit,
  setLanEnabled,
  setSelectedFields,
  submitEdit,
  syncWithPeers,
  updateRoster,
} from './lib/domain/team-ops.js'

export {
  EDITABLE_FIELDS,
  EDIT_STATUS_RANK,
  SNAPSHOT_ALLOWED_FIELDS,
  hmacHex,
  hmacMatches,
  secretEquals,
  genSecret,
  genPairingCode,
  editStatusRank,
  canView,
  canEdit,
  signRoster,
  verifySignedRoster,
  filterSnapshotCase,
} from './lib/domain/team-crypto.js'

const HERE = dirname(fileURLToPath(import.meta.url))

function defaultHelperBinPath() {
  const exe = process.platform === 'win32' ? 'case-team-helper.exe' : 'case-team-helper'
  return join(HERE, 'upstream', 'case-team-collab', 'target', 'release', exe)
}

export function createTeamSyncService({ cases, keychain, config = {}, access = null }) {
  const db = cases.db
  initTeamSchema(db)
  const helperBin = config?.helperBin || defaultHelperBinPath()
  const svc = {
    db, cases, config, access, secretStore: defaultKeychainAdapter(keychain),
    helperBin, binaryBuilt: existsSync(helperBin), server: null, port: null,
    helperProc: null, failNextMergeError: null, outboundAllowed: config?.outboundAllowed !== false,
  }
  return {
    getStatus: (opts) => getStatus(svc, opts),
    createTeam: (opts) => createTeam(svc, opts),
    joinTeam: (opts) => joinTeam(svc, opts),
    leaveTeam: () => clearTeamData(svc, { clearSecret: true }),
    dissolveTeam: () => clearTeamData(svc, { clearSecret: true }),
    clearTeamData: (opts) => clearTeamData(svc, opts),
    startListener: () => startListener(svc),
    stopListener: () => stopListener(svc),
    setLanEnabled: (enabled) => setLanEnabled(svc, enabled),
    setSelectedFields: (fields) => setSelectedFields(svc, fields),
    setPeers: (urls) => setPeers(db, urls),
    setOutboundAllowed: (v) => { svc.outboundAllowed = v !== false },
    setFailNextMergeError: (msg) => { svc.failNextMergeError = msg || null },
    rebuildOwnSnapshot: (opts) => rebuildOwnSnapshot(svc, opts),
    mergeSnapshots: (incoming, opts) => mergeSnapshots(db, incoming, opts),
    mergeIncoming: (identity, incoming) => mergeIncoming(svc, identity, incoming),
    mergeEdits: (incoming, identity) => mergeEdits(db, incoming, identity),
    applyMyPendingEdits: () => applyOwnPendingEdits(svc),
    submitEdit: (opts) => submitEdit(svc, opts),
    revertEdit: (editId) => revertEdit(svc, editId),
    cancelEdit: (editId) => cancelEdit(svc, editId),
    convertEditToNote: (editId) => convertEditToNote(svc, editId),
    updateRoster: (mutator) => updateRoster(svc, mutator),
    exchangeWith: (peerUrl) => exchangeWith(svc, peerUrl),
    syncWithPeers: (peerUrls) => syncWithPeers(svc, peerUrls),
    buildExchangeBody: () => buildOwnExchangeBody(svc),
    listEdits: (opts) => listEdits(db, opts),
    listConflicts: () => listConflicts(db),
    getIdentity: () => getIdentity(db),
    getPairingCode: () => getState(db, STATE_KEYS.PAIRING_CODE),
    exportSnapshotFields: (caseId) => filterSnapshotCase(defaultExportSnapshot(cases, caseId), getSelectedFields(db)),
    getPort: () => svc.port,
    isListening: () => !!svc.server || !!svc.helperProc,
  }
}

async function handleTeamJoinAction(service, body) {
  const action = body?.action || 'join'
  if (action === 'create') return service.createTeam(body)
  if (action === 'sync') return { ok: true, report: await service.syncWithPeers(body?.peers) }
  if (action === 'enable') return service.setLanEnabled(body?.enabled !== false)
  if (action === 'fields') return { ok: true, ...service.setSelectedFields(body?.fields) }
  if (action === 'peers') {
    service.setPeers(body?.peers)
    return service.getStatus()
  }
  if (action === 'permissions') {
    const roster = await service.updateRoster((r) => {
      if (body?.removeMemberId) {
        r.members = r.members.filter((m) => m.memberId !== body.removeMemberId)
        return
      }
      const m = r.members.find((x) => x.memberId === body?.memberId)
      if (!m) throw new NamedApiError('unknown_member', '成员不存在', 404)
      if ('view' in body) m.view = body.view === null ? null : (Array.isArray(body.view) ? body.view : [])
      if ('edit' in body) m.edit = Array.isArray(body.edit) ? body.edit : []
    })
    return { ok: true, roster }
  }
  return service.joinTeam(body)
}

function makeTeamRouteWrapper(access, json) {
  return (handler) => async (request) => {
    try {
      const run = async () => handler(request)
      const data = access?.team && typeof access.asActor === 'function'
        ? await access.asActor(request.signal, run)
        : await run()
      return json(data, 200)
    } catch (error) {
      if (error instanceof NamedApiError) {
        return json({ ok: false, code: error.code, error: error.message, ...(error.extra ?? {}) }, error.status || 400)
      }
      return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  }
}

export function mountTeamSync(ctx, { cases, apiRoute, json: jsonFn, keychain, config = {} }) {
  const registryCases = cases?.cases ?? cases
  const access = cases?.access ?? registryCases?.access ?? null
  const service = createTeamSyncService({ cases: registryCases, keychain, config, access })
  const wrap = makeTeamRouteWrapper(access, jsonFn || jsonResponse)

  // Exact 6 routes per P14-W59 spec
  apiRoute('/team/status', ['GET', 'HEAD'], wrap(async (request) => {
    const sp = queryOf(request)
    return service.getStatus({ offset: Number(sp.get('offset') ?? 0), limit: Number(sp.get('limit') ?? EDITS_PAGE_CAP) })
  }))
  apiRoute('/team/join', ['POST'], wrap(async (request) => handleTeamJoinAction(service, await request.json())))
  apiRoute('/team/leave', ['POST'], wrap(async (request) => {
    const body = await request.json().catch(() => ({}))
    return { ok: true, ...(body?.action === 'dissolve' ? await service.dissolveTeam() : await service.leaveTeam()) }
  }))
  apiRoute('/team/edits', ['POST'], wrap(async (request) => ({ ok: true, edit: await service.submitEdit((await request.json()) || {}) })))
  apiRoute('/team/edits/apply', ['POST'], wrap(async (request) => {
    const body = await request.json().catch(() => ({}))
    const action = body?.action || 'apply'
    if (action === 'revert') return { ok: true, edit: await service.revertEdit(body?.editId) }
    if (action === 'cancel') return { ok: true, edit: await service.cancelEdit(body?.editId) }
    if (action === 'convert_to_note') return service.convertEditToNote(body?.editId)
    return { ok: true, ...(await service.applyMyPendingEdits()) }
  }))
  apiRoute('/team/clear', ['POST'], wrap(async (request) => {
    const body = await request.json().catch(() => ({}))
    return { ok: true, ...(await service.clearTeamData({ clearSecret: body?.clearSecret !== false })) }
  }))

  ctx.effect?.(() => () => { void service.stopListener() })
  return service
}
