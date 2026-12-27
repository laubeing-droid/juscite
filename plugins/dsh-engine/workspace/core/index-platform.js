import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { caseDocumentsStats, CASE_DOCUMENTS_STATS_TOOL_DESCRIPTION } from '../documents.js'
import { createMentionsService, MENTION_TYPES } from '../mentions.js'
import { createBackupService } from '../backup.js'
import { mountBackupSchedule } from '../backup-schedule.js'
import { registerWorkspaceSync, mountWorkspaceSyncRoutes, createSyncAdapter, mountSyncRoutes } from '../sync.js'
import { registerTransfers, mountTransfers } from '../transfers.js'
import { createOrganizationsService, mountOrganizationRoutes } from '../organizations.js'
import { createAccountDataService, mountAccountDataRoutes } from '../account-data.js'
import { createGroupDiscussionService } from '../group-discussion.js'
import { createDevicesService, mountDeviceRoutes } from '../devices.js'
import { createDeviceSyncService } from '../device-sync.js'
import { guardedFetch } from '../web-network.mjs'
import { loopback } from '../research.js'
import { mountCommunityRoutes } from '../community.js'
import { nowIso } from '../lib/shared.js'
import { str, workspaceError, resolveCasesDbPath, resolveResearchDir, readWorkspacePath, readRootRegistry, activeWorkspaceEntry } from './ws-paths.js'
import { walk } from './ws-files.js'

function mountDiscussionsAndDevices(ctx, config, { dataDir, apiRoute, json, access, docsWrite, community, refs }) {
  mountCommunityRoutes(ctx, { dataDir: process.env.JUSCITE_DATA_DIR, guardedFetch, community })
  const gd = createGroupDiscussionService({ dataDir: process.env.JUSCITE_DATA_DIR || dataDir, loopback, docsWrite, enabled: config?.groupDiscussion === true, tickIntervalMs: Number.isFinite(config?.groupDiscussionTickMs) ? config.groupDiscussionTickMs : 30_000 })
  if (gd.enabled) gd.startTimer()
  ctx.effect(() => () => gd.dispose())
  apiRoute('/discussions', ['GET', 'HEAD'], async () => json({ ok: true, enabled: gd.enabled, hasActiveTimer: gd.hasActiveTimer(), discussions: gd.listDiscussions() }))
  apiRoute('/discussions/start', ['POST'], async req => json(gd.startDiscussion((await req.json()) ?? {})))
  apiRoute('/discussions/item', ['GET', 'HEAD'], async req => json(gd.getDiscussion(new URL(req.url).searchParams.get('id') || '')))
  apiRoute('/discussions/cancel', ['POST'], async req => json(await gd.cancel(((await req.json()) ?? {}).id)))
  apiRoute('/discussions/tick', ['POST'], async req => json(await gd.tick(((await req.json()) ?? {}).id || null)))
  apiRoute('/discussions/continue', ['POST'], async req => json(gd.continueDiscussion(((await req.json()) ?? {}).id)))
  apiRoute('/discussions/snapshot', ['POST'], async req => { const b = (await req.json()) ?? {}; return json(gd.updateDocumentSnapshot(b.id, b)) })
  apiRoute('/discussions/retry', ['POST'], async req => { const b = (await req.json()) ?? {}; return json(gd.retryTask(b.id, b.taskId)) })
  apiRoute('/discussions/adopt', ['POST'], async req => { const b = (await req.json()) ?? {}; return json(await gd.adoptOpinion(b.id, b.opinionId, { docId: b.docId, author: b.author })) })
  const devices = createDevicesService({ dataDir: process.env.JUSCITE_DATA_DIR || dataDir, accessService: access })
  const deviceSync = createDeviceSyncService({ dataDir: process.env.JUSCITE_DATA_DIR || dataDir, keychain: ctx.keychain, accessService: access })
  refs.deviceSyncRef = deviceSync
  mountDeviceRoutes(ctx, { service: devices })
  const withAuth = fn => async req => { const a = await access.authorizeRequest(req); return a?.ok ? fn(req) : json({ ok: false, error: a?.error || 'unauthorized' }, a?.status || 401) }
  apiRoute('/device-sync/status', ['GET', 'HEAD'], async () => json({ ok: true, ...deviceSync.status() }))
  apiRoute('/device-sync/configure', ['POST'], withAuth(async req => json(await deviceSync.configureGroup((await req.json()) ?? {}))))
  apiRoute('/device-sync/change-primary', ['POST'], withAuth(async req => { const b = (await req.json()) ?? {}; return json(deviceSync.changePrimary(b.nextPrimaryDeviceId, b)) }))
  apiRoute('/device-sync/stop', ['POST'], withAuth(async () => json(await deviceSync.stop())))
  ctx.effect(() => () => { deviceSync.close(); devices.close() })
}

function mountBackupSyncOrgAndTransfers(ctx, config, { apiRoute, json, access, team }) {
  const p13DataDir = process.env.JUSCITE_DATA_DIR || join(homedir(), '.juscite')
  const backup = createBackupService({ dataDir: p13DataDir })
  mountBackupSchedule(ctx, { backup })
  const orgs = createOrganizationsService({ dataDir: process.env.JUSCITE_DATA_DIR || p13DataDir, dbPath: process.env.JUSCITE_ORGANIZATIONS_DB || undefined, keychain: ctx.keychain, teamDb: team.db ?? null, accessService: access, backupService: backup })
  mountOrganizationRoutes(ctx, { service: orgs, accessService: access })
  mountAccountDataRoutes(ctx, createAccountDataService({ access, backup, dataDir: p13DataDir }))
  const authOut = target => (ctx.connection?.assertOutbound ? ctx.connection.assertOutbound(target) : true)
  mountWorkspaceSyncRoutes(ctx, registerWorkspaceSync(ctx, { dataDir: p13DataDir, keychain: ctx.keychain, authorize: authOut }))
  const p12Sync = createSyncAdapter({
    dataDir: p13DataDir, keychain: ctx.keychain, authorize: authOut,
    getActiveRoot: rootId => { const entries = readRootRegistry(); return rootId ? entries.find(e => e.workspaceId === rootId) ?? null : activeWorkspaceEntry(entries) },
    getRemoteProfile: () => config?.workspaceSyncProfile ?? null,
    notify: payload => { try { ctx.emit?.('juscite:workspace-sync-changed', payload) } catch { /* ignore */ } },
  })
  mountSyncRoutes(ctx, p12Sync)
  ctx.effect(() => () => { void p12Sync.stop() }, 'juscite-workspace: p12w83 sync dispose')
  registerTransfers(ctx, { dataDir: p13DataDir, secureStore: config?.secureStore ?? null, authorize: authOut })
  mountTransfers(ctx, { dataDir: p13DataDir, secureStore: config?.secureStore ?? null, authorize: authOut, fetchImpl: (url, init) => fetch(url, { ...init, redirect: 'error' }), resolveDir: name => join(p13DataDir, name) })
  const intakeBatches = new Map()
  apiRoute('/intake/batch-paths', ['POST'], async req => {
    const b = (await req.json().catch(() => null)) ?? {}
    if (b.action === 'cancel' && b.batchId) {
      const batch = intakeBatches.get(b.batchId)
      if (!batch) return json({ ok: false, error: 'batch_not_found' }, 404)
      const tp = typeof b.path === 'string' ? b.path : null
      for (const i of batch.items) if (i.status === 'pending' && (!tp || i.path === tp)) i.status = 'cancelled'
      return json({ ok: true, batch })
    }
    if (b.contentBase64 !== undefined || (Array.isArray(b.files) && b.files.some(f => typeof f === 'object' && f?.contentBase64))) return json({ ok: false, code: 'inline_bytes_rejected', error: '控制面仅传递本机路径引用，禁止塞入文件 base64 字节' }, 400)
    const rawPaths = Array.isArray(b.paths) ? b.paths : []
    if (!rawPaths.length) return json({ ok: false, error: 'paths 需为非空数组' }, 400)
    const batchId = 'ib_' + randomUUID().slice(0, 12)
    const batch = { id: batchId, caseId: str(b.caseId ?? b.case_id), createdAt: nowIso(), items: rawPaths.map(p => ({ path: String(p), status: existsSync(String(p)) ? 'pending' : 'missing_source', error: existsSync(String(p)) ? null : 'file_not_found' })) }
    intakeBatches.set(batchId, batch)
    return json({ ok: true, batch })
  })
}

function readMaterialsForCase(dataDir, caseId) {
  const baseDir = process.env.JUSCITE_DATA_DIR || dataDir || ''
  if (!baseDir || !caseId) return null
  const file = join(baseDir, 'workspace-data', 'material-jobs', 'cases', Buffer.from(String(caseId), 'utf8').toString('hex') + '.json')
  if (!existsSync(file)) return null
  let m; try { m = JSON.parse(readFileSync(file, 'utf8')) } catch { return null }
  if (!m?.materials || typeof m.materials !== 'object') return null
  return Object.entries(m.materials).map(([id, row]) => ({
    id, caseId, label: row.title || row.name || row.path || id, path: row.path || '', category: row.category || row.docType || row.doc_type || '',
    pages: row.pages ?? row.pageCount ?? row.page_count ?? null, parties: row.parties ?? row.people ?? null,
    derived: Boolean(row.derived || row.isDerived), description: row.description || row.path || '', deleted: Boolean(row.deleted), isCurrent: row.isCurrent !== false,
  }))
}

function mountMentionsAndStatsRoutes(ctx, config, { dataDir, apiRoute, json }) {
  const readCases = ({ scope } = {}) => {
    const dbPath = resolveCasesDbPath()
    if (!existsSync(dbPath)) return []
    const db = new DatabaseSync(dbPath, { readOnly: true })
    try {
      const want = str(scope?.caseId)
      const rows = want ? db.prepare('SELECT id, title, case_no, party, stage FROM cases WHERE id = ?').all(want) : db.prepare('SELECT id, title, case_no, party, stage FROM cases ORDER BY updated_at DESC LIMIT 100').all()
      return rows.map(r => ({ id: r.id, caseId: r.id, label: r.title || r.id, description: `${r.case_no || ''} ${r.party || ''} ${r.stage || ''}`.trim() }))
    } finally { db.close() }
  }
  const readNotes = async ({ scope } = {}) => {
    const dir = resolveResearchDir(), out = []
    if (!existsSync(dir)) return out
    for (const f of (await readdir(dir)).filter(n => n.endsWith('.json'))) {
      try {
        const rec = JSON.parse(await readFile(join(dir, f), 'utf8')), cid = str(rec?.case_id)
        if (scope?.caseId && cid && cid !== scope.caseId) continue
        out.push({ id: cid || f.replace(/\.json$/, ''), caseId: cid, label: rec.topic || cid || f, content: rec.notes || '' })
      } catch { /* ignore */ }
    }
    return out
  }
  const mr = config?.mentionsReaders
  const mentionsService = createMentionsService({
    readCases: typeof mr?.cases === 'function' ? mr.cases : readCases,
    readDocuments: typeof mr?.documents === 'function' ? mr.documents : null,
    readEvidence: typeof mr?.evidence === 'function' ? mr.evidence : null,
    readMaterials: typeof mr?.materials === 'function' ? mr.materials : ({ scope } = {}) => readMaterialsForCase(dataDir, scope?.caseId) ?? [],
    readNotes: typeof mr?.notes === 'function' ? mr.notes : readNotes,
    readAgents: typeof mr?.agents === 'function' ? mr.agents : null,
  })
  apiRoute('/mentions', ['GET', 'HEAD'], async req => {
    const u = new URL(req.url)
    return json(await mentionsService.search({ caseId: u.searchParams.get('caseId') ?? u.searchParams.get('case_id') ?? '', corpusId: u.searchParams.get('corpusId') ?? u.searchParams.get('corpus_id') ?? '' }, { query: u.searchParams.get('q') ?? u.searchParams.get('query') ?? '', types: u.searchParams.get('types') || null, limit: Number(u.searchParams.get('limit') ?? 20), signal: req.signal }))
  })
  ctx.tools.register(defineTool({ name: 'mention_search', description: '聚合搜索六类实体（case/document/evidence/material/note/agent）用于 @提及定位；未配多人目录返回 single_user_mode，不泄露凭据。', parameters: { case_id: { type: 'string' }, query: { type: 'string' }, types: { type: 'string', description: '逗号分隔实体类型：' + MENTION_TYPES.join(',') }, limit: { type: 'integer' } }, execute: (args, exec) => mentionsService.search({ caseId: args?.case_id ?? '' }, { query: args?.query ?? '', types: args?.types ?? null, limit: args?.limit ?? 20, signal: exec?.signal }), presentCall: () => ({ card: 'generic', title: '搜索可提及实体', kind: 'read' }) }))
  const runStats = caseId => caseDocumentsStats(caseId, {
    readWorkspacePath, walk,
    readMaterials: async cid => { const m = readMaterialsForCase(dataDir, cid); if (m !== null) return m; const w = await walk(readWorkspacePath(cid).root, readWorkspacePath(cid).root, { limit: 500, depth: 5 }); return Array.isArray(w) ? w.filter(e => !e.is_dir) : [] },
    readEvidence: typeof config?.statsReaders?.evidence === 'function' ? config.statsReaders.evidence : async () => [],
    readDocVersions: typeof config?.statsReaders?.docVersions === 'function' ? config.statsReaders.docVersions : async () => [],
  })
  apiRoute('/documents/stats', ['GET', 'HEAD'], async req => { const u = new URL(req.url), cid = u.searchParams.get('caseId') ?? u.searchParams.get('case_id') ?? ''; if (!str(cid)) throw workspaceError('缺少案件 id', 400); return json(await runStats(cid)) })
  ctx.tools.register(defineTool({ name: 'case_documents_stats', description: CASE_DOCUMENTS_STATS_TOOL_DESCRIPTION, parameters: { case_id: { type: 'string', required: true } }, execute: args => runStats(args?.case_id), presentCall: () => ({ card: 'generic', title: '案件目录统计', kind: 'read' }) }))
}

export function mountPlatformRoutes(ctx, config, env) {
  mountDiscussionsAndDevices(ctx, config, env)
  mountBackupSyncOrgAndTransfers(ctx, config, env)
  mountMentionsAndStatsRoutes(ctx, config, env)
}
