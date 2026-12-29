import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { registerCodeExecution } from '../code-execution.js'
import { createChangeCapture } from '../changes.js'
import { registerWorkspaceCommandTools } from '../commands.js'
import { assertObjectOwnership } from '../selected-materials.js'
import { extractFileDetailed } from '../extract.mjs'
import { mountBackupRoutes } from '../backup.js'
import { createCleanupService } from '../data-cleanup.js'
import { mountProfileRoutes, importLegacyProfile, readProfessionalProfile, saveProfessionalProfile } from '../profile.js'
import { mountProfilePreferences } from '../profile-preferences.js'
import { createSecurityEvents, mountSecurityEventRoutes } from '../security-events.js'
import { mountAccessRoutes } from '../access.js'
import { mountSharingRoutes, mountExchange } from '../sharing.js'
import { createSsoService, mountSsoRoutes } from '../sso.js'
import { createResourceOtpService, mountResourceOtpRoutes } from '../resource-otp.js'
import { mountDepartureRoutes } from '../departure.js'
import { createTeamAccessService, mountTeamRoutes } from '../team-access.js'
import { mountPrivacyRoutes } from '../privacy.js'
import { mountPrivacyControlRoutes } from '../privacy-control.js'
import { mountComplianceRoutes, registerComplianceTool } from '../compliance.js'
import { mountIntakeRoutes, createFolderWatcher } from '../intake.js'
import { createInboxService } from '../intake-inbox.js'
import { officeRuntime, pdfPageRecognizer, recognizeImageDocument } from '../intake-document.js'
import { createMaterialOcrService } from '../material-ocr.js'
import { registerVideo } from '../video.js'
import { registerMediaGeneration } from '../media-generation.js'
import { guardedFetch, guardedBackupFetch } from '../web-network.mjs'
import { registerNetworkResearchTools } from '../network-research.js'
import { mountComposerRefineRoutes } from '../composer-refine.js'
import { mountVoiceRoutes } from '../voice.js'
import { mountFinanceSort } from '../finance-sort.js'
import { mountWorkspaceReports } from '../reports.js'
import { mountElectronicDataRoutes } from '../electronic-data.js'
import { createMaterialsStore } from '../materials.js'
import { createMaterialJobsService, markStaleByFid } from '../material-jobs.js'
import { createTaskDurationSampler } from '../task-duration.js'
import { layoutRecognizer } from '../video/worker-client.js'
import { createResearchService, createResearchJobs, loopback, createResearchDelivery } from '../research.js'
import { createDerivedDocumentsService, registerDerivedTools, DERIVED_WORKSPACE_TOOL_IDS } from '../derived-documents.js'
import { createConnectorsService, mountConnectorRoutes } from '../connectors.js'
import { createCommunityService } from '../community.js'
import { createIntegrationsService, integrationAccess, mountIntegrationsRoutes, mountIntegrations } from '../integrations.js'
import { mountCourtSms } from '../court-sms.js'
import { createCloudDrivesService, mountCloudRoutes } from '../cloud-drives.js'
import { createGoogleWorkspaceService, mountGoogleRoutes } from '../google-workspace.js'
import { createWebhooksService, mountWebhookRoutes } from '../webhooks.js'
import { mountDataProvider } from '../data-provider/index.js'
import { IMAGE_OCR_EXTENSIONS, readWorkspacePath, resolveInside, workspaceError } from './ws-paths.js'
import { readResearch, saveResearch } from './ws-files.js'

export function createJsonAndApiRoute(ctx) {
  const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
  const apiRoute = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-workspace${path}`, methods, requestBody: 'buffered',
    fetch: async request => {
      try { return await handler(request) } catch (error) {
        if (error.code && error.workspaceStatus === 409) return json({ ok: false, error: error.message, code: error.code, revision: error.revision }, 409)
        const status = Number(error?.workspaceStatus) || 400
        return json({
          ok: false, error: error instanceof Error ? error.message : String(error),
          ...(error?.code ? { code: error.code } : {}), ...(error?.references ? { references: error.references } : {}),
          ...(error?.partial ? { partial: error.partial } : {}), ...(error?.revision !== undefined ? { revision: error.revision } : {}),
        }, status)
      }
    },
  }), `juscite-workspace: /api/juscite-workspace${path}`)
  return { json, apiRoute }
}

export async function ownershipCheck(caseId, args) {
  if (!args || typeof args !== 'object') return
  const list = []
  const push = (kind, id) => { if (typeof id === 'string' && id.trim()) list.push({ kind, id }) }
  push('document', args.docId ?? args.documentId ?? args.doc_id ?? args.document_id)
  for (const id of Array.isArray(args.documentIds) ? args.documentIds : []) push('document', id)
  push('attachment', args.attachmentId ?? args.attachment_id)
  push('thread', args.threadId ?? args.sessionId ?? args.session_id)
  push('selection', args.selectionId ?? args.selection_id)
  push('quote', args.refId)
  for (const object of list) await assertObjectOwnership(caseId, object)
}

function mountCapabilitiesAndProfileImport(ctx) {
  const localLoopback = async path => {
    const root = process.env.JUSCITE_RUNTIME_URL
    if (!root) throw new Error('本机服务地址未接通（JUSCITE_RUNTIME_URL 缺失）')
    const target = new URL(path, root)
    if (target.protocol !== 'http:' || target.username || target.password || !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)) throw new Error('仅允许本机HTTP调用')
    const response = await fetch(target, { headers: { accept: 'application/json', ...(process.env.JUSCITE_RUNTIME_TOKEN ? { authorization: 'Bearer ' + process.env.JUSCITE_RUNTIME_TOKEN } : {}) }, redirect: 'error', signal: AbortSignal.timeout(5000) })
    if (!response.ok) throw new Error('本机业务依赖未完成请求（' + response.status + '）')
    return response.json()
  }
  ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-workspace/capabilities', methods: ['GET', 'HEAD'],
    async fetch() {
      let model = 'unknown', editor = false
      try { const book = await localLoopback('/v1/juscite.settings.book/provider'); model = book?.primary?.providerId ? true : false } catch { model = 'unknown' }
      const office = officeRuntime()
      const ocr = existsSync(office.python) && existsSync(join(office.office, 'tesseract', 'tesseract.exe'))
      try {
        const bundles = await localLoopback('/v1/dsh/client-bundles')
        editor = (bundles?.bundles || []).some(row => row.plugin === '@juscite/dsh-docs' && typeof row.code === 'string' && row.code.includes('docs-writing'))
      } catch { editor = false }
      return Response.json({ ok: true, model, ocr, editor }, { headers: { 'cache-control': 'no-store' } })
    },
  }))
  ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-workspace/profile/import', methods: ['POST'], requestBody: 'buffered',
    async fetch(request) {
      try {
        const body = await request.json(), saved = readProfessionalProfile()
        const { merged, skipped, unrecognized } = importLegacyProfile(body?.legacy, saved.profile)
        if (body?.preview === true) return Response.json({ ok: true, merged, skipped, unrecognized }, { headers: { 'cache-control': 'no-store' } })
        const value = saveProfessionalProfile({ ...merged, ...(saved.avatar ? { avatar: saved.avatar } : {}) })
        return Response.json({ ok: true, ...value, imported: { skipped, unrecognized } }, { headers: { 'cache-control': 'no-store' } })
      } catch (error) { return Response.json({ ok: false, code: 'invalid_request', message: error.message }, { status: 400 }) }
    },
  }))
}

function initAccessAndCloud(ctx, config, refs, hooksState) {
  const accessSms = config.accessSms, dataDir = process.env.JUSCITE_DATA_DIR
  const team = createTeamAccessService({ dataDir })
  const securityEvents = createSecurityEvents({ team })
  const access = mountAccessRoutes(ctx, {
    team, securityEvents, dataDir, keychain: ctx.keychain,
    ...(accessSms?.endpoint ? {
      sendSms: async (phone, text) => {
        ctx.connection.assertOutbound(new URL(accessSms.endpoint).hostname)
        const token = await ctx.keychain.get('workspace.access.sms.token')
        const response = await fetch(accessSms.endpoint, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify({ phone, text }), signal: AbortSignal.timeout(10000) })
        if (!response.ok) throw new Error('access_sms_provider_rejected_' + response.status)
        return response
      },
    } : {}),
  })
  mountTeamRoutes(ctx, team, access)
  mountSecurityEventRoutes(ctx, securityEvents, access, team)
  mountSharingRoutes(ctx, team, access, loopback)
  mountDepartureRoutes(ctx, team, access, loopback)
  const connection = { dataDir, keychain: ctx.keychain, assertOutbound: domain => ctx.connection.assertOutbound(domain) }
  mountConnectorRoutes(ctx, { team, access, service: createConnectorsService({ ...connection, active: scope => { const [org, id] = JSON.parse(scope); return (team.config()?.organizationId ?? null) === org && (org ? !!team.role(id) : access.isLocalOwner(id)) } }) })
  const authorize = integrationAccess(team, access)
  const registry = createIntegrationsService({ ...connection, currentScope: () => team.config()?.organizationId || 'personal' })
  const webhooks = createWebhooksService({ ...connection, registry, isAutomationOwner: () => (refs.deviceSyncRef ? refs.deviceSyncRef.isAutomationOwner() : true) })
  hooksState.set(registry, webhooks)
  mountIntegrationsRoutes(ctx, { service: registry, authorize })
  mountIntegrations(ctx, { dataDir, keychain: ctx.keychain })
  const registerCloudMaterial = async item => {
    const res = await loopback('/v1/dsh/plugin-api/api/juscite-cases/evidence', { method: 'POST', body: { caseId: item.caseId, title: item.fileName, sourceUrl: item.sourceUrl, remoteId: item.remoteId, version: item.version, provider: item.provider, mimeType: item.mimeType, bytes: item.bytes, sha256: item.sha256, localPath: item.localPath } })
    return { id: res?.data?.id || res?.id || res?.ev_id || null }
  }
  mountCourtSms(ctx, { dataDir, archive: item => registerCloudMaterial(item) })
  mountWebhookRoutes(ctx, { service: webhooks, authorize })
  const cloud = createCloudDrivesService({ ...connection, registry, registerMaterial: registerCloudMaterial, fetchFn: config.cloudFetch, apiBases: config.cloudApiBases })
  const google = createGoogleWorkspaceService({ ...connection, registerMaterial: registerCloudMaterial, fetchFn: config.googleFetch, endpoints: config.googleEndpoints, oauthConfig: config.googleOauthConfig })
  refs.oauthCallbackRef = req => {
    const u = new URL(req.url)
    const cloudRes = cloud.recordOAuthCallback({ state: u.searchParams.get('state') || '', code: u.searchParams.get('code') || '', error: u.searchParams.get('error') || '' })
    return cloudRes.ok ? Response.json(cloudRes, { headers: { 'cache-control': 'no-store' } }) : google.publicHandler(req)
  }
  team.extend(() => ({ 'withdraw-cloud': pid => { cloud.withdrawPrincipal(pid); google.withdrawPrincipal(pid) } }))
  mountCloudRoutes(ctx, { service: cloud, authorize })
  mountGoogleRoutes(ctx, { service: google, authorize, defineTool })
  ctx.effect(() => () => { hooksState.clearIf(webhooks); google.close(); cloud.close(); webhooks.close(); registry.close() })
  return { dataDir, team, access, connection, authorize }
}

function initSecurityAndExchange(ctx, config, { dataDir, team, access }, refs) {
  const strictSelection = config.strictSelection === true || process.env.JUSCITE_TEAM_MODE === '1'
  const changes = createChangeCapture({ dataDir })
  ctx.effect(() => () => changes.close())
  const commands = registerWorkspaceCommandTools(ctx, { changes, dataDir, readWorkspacePath, defineTool, permissionMode: config.permissionMode, strictSelection })
  registerCodeExecution(ctx, { dataDir, defineTool, commands, strictSelection })
  const documentReview = config.documentReview ?? (process.env.JUSCITE_ANONYMIZER_OWNER ? JSON.parse(process.env.JUSCITE_ANONYMIZER_OWNER) : undefined)
  const privacyService = mountPrivacyRoutes(ctx, { documentReview, team, access })
  const folderWatcher = createFolderWatcher({ dataDir, markStale: (fid, rev) => markStaleByFid(dataDir, fid, rev) })
  ctx.effect(() => () => folderWatcher.close())
  const intake = mountIntakeRoutes(ctx, config, { team, access, loopback, folderWatcher })
  mountExchange(ctx, {
    team, access, privacyService, intake, dataDir, resolveInside,
    oauthCallbackHandler: req => refs.oauthCallbackRef ? refs.oauthCallbackRef(req) : Response.json({ ok: false, code: 'oauth_unavailable' }, { status: 503 }),
    ssoPublicHandler: req => refs.ssoPublicRef ? refs.ssoPublicRef(req) : Response.json({ ok: false, code: 'sso_unavailable' }, { status: 503 }),
    otpPublicHandler: req => refs.otpPublicRef ? refs.otpPublicRef(req) : Response.json({ ok: false, code: 'otp_unavailable' }, { status: 503 }),
  })
  const ssoService = createSsoService({ dbFile: join(dataDir, 'modules', 'team-access.sqlite'), dataDir, keychain: ctx.keychain, config: config.sso, ...(typeof config.ssoFetch === 'function' ? { fetchFn: config.ssoFetch } : {}) })
  refs.ssoPublicRef = req => ssoService.publicHandler(req)
  mountSsoRoutes(ctx, { service: ssoService })
  const makeHttpOtpSender = (cfg, tokenKey, label) => async (recipient, text, meta) => {
    const endpoint = typeof cfg?.endpoint === 'string' ? cfg.endpoint.trim() : ''
    if (!endpoint) throw new Error('otp_channel_unavailable')
    ctx.connection.assertOutbound(new URL(endpoint).hostname)
    const token = await ctx.keychain.get(tokenKey).catch(() => '')
    const res = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify({ to: recipient, phone: recipient, text, purpose: meta?.purpose, resourceId: meta?.resourceId }), signal: AbortSignal.timeout(10000) })
    if (!res.ok) throw new Error(`otp_${label}_rejected_${res.status}`)
    return res
  }
  const otpEmailCfg = config.otp?.email, otpSmsCfg = config.otp?.sms ?? config.accessSms
  const resourceOtp = createResourceOtpService({
    challenges: new Map(),
    ...(otpEmailCfg?.endpoint ? { sendEmail: makeHttpOtpSender(otpEmailCfg, 'workspace.otp.email.token', 'email') } : {}),
    ...(otpSmsCfg?.endpoint ? { sendSms: makeHttpOtpSender(otpSmsCfg, 'workspace.access.sms.token', 'sms') } : {}),
    issueGuestToken: input => ssoService.issueExternalSession(input),
  })
  refs.otpPublicRef = req => resourceOtp.publicHandler(req)
  mountResourceOtpRoutes(ctx, { service: resourceOtp })
  ctx.effect(() => () => ssoService.close())
  const privacyControl = mountPrivacyControlRoutes(ctx, { dataDir, documentReview, privacyService })
  const complianceService = mountComplianceRoutes(ctx, { dataDir, compliance: config.compliance, sources: privacyControl.sources })
  registerComplianceTool(ctx, complianceService, { dataDir, defineTool })
  return { changes, privacyService, privacyControl, folderWatcher, intake }
}

function createDocsWriteBridge() {
  return {
    async get(id) {
      try { return (await loopback('/v1/dsh/plugin-api/api/juscite-docs/documents/get?id=' + encodeURIComponent(id)))?.document ?? null }
      catch (error) { if (Number(error?.workspaceStatus ?? error?.status) === 404) return null; throw error }
    },
    async list({ caseId = '' } = {}) {
      const out = await loopback('/v1/dsh/plugin-api/api/juscite-docs/documents?' + new URLSearchParams({ limit: '200', ...(caseId ? { caseId } : {}) }))
      return Array.isArray(out?.documents) ? out.documents : []
    },
    async create(input) {
      const out = await loopback('/api/juscite-docs/documents/create', { method: 'POST', body: input })
      if (!out?.document?.id) throw workspaceError('docs 未返回文书 id', 502)
      return out.document
    },
    async update(id, patch) {
      const out = await loopback('/api/juscite-docs/documents/update', { method: 'POST', body: { id, ...patch } })
      if (!out?.document?.id) throw workspaceError('docs 未返回更新后文书', 502)
      return out.document
    },
    remove: id => loopback('/api/juscite-docs/documents/delete', { method: 'POST', body: { id } }),
  }
}

function initJobsAndDerived(ctx, config, { dataDir, team, access, intake, materialVideo }) {
  const materialJobsDir = join(dataDir, 'workspace-data', 'material-jobs')
  mkdirSync(materialJobsDir, { recursive: true })
  const durationDb = new DatabaseSync(join(materialJobsDir, 'duration.db'))
  ctx.effect(() => () => { try { durationDb.close() } catch { /* ignore */ } })
  const ocr = createMaterialOcrService({
    dataDir, readWorkspacePath, resolveInside, keychain: ctx.keychain, media: materialVideo.ocrMedia, vision: config.video?.vision,
    authorizeExternal: ({ provider }) => ctx.connection.assertOutbound(provider),
    fetchExternal(url, init, local) { const h = new URL(url).hostname; ctx.connection.assertOutbound(h); return local && ['127.0.0.1', '[::1]', 'localhost'].includes(h) ? fetch(url, init) : guardedFetch(url, init) },
  })
  materialVideo.ocrMedia.onBusy = ocr.setForegroundBusy
  ctx.effect(() => () => ocr.close())
  const materialJobs = createMaterialJobsService({
    queueOcr: ocr.parse, dataDir, sampler: createTaskDurationSampler(durationDb), extractDetailed: extractFileDetailed,
    ocrRunner: (bytes, options = {}) => options.layout ? layoutRecognizer(bytes, options)
      : options.extension && IMAGE_OCR_EXTENSIONS.has(options.extension) ? async () => [{ page: 1, ...(await recognizeImageDocument(bytes, { signal: options.signal }, options.extension)) }]
        : pdfPageRecognizer(bytes, options),
    resolveCaseRoot: caseId => readWorkspacePath(caseId),
  })
  ctx.effect(() => () => materialJobs.close())
  mountWorkspaceReports(ctx, { team, access })
  mountFinanceSort(ctx, { team, access, materialJobs, readWorkspacePath, resolveInside })
  const docsWrite = createDocsWriteBridge()
  const derivedDocuments = createDerivedDocumentsService({ dataDir, docsWrite, loopback })
  const inboxService = createInboxService({
    dataDir, materialJobs, readonlyDirs: Array.isArray(config?.inbox?.readonlyDirs) ? config.inbox.readonlyDirs : [],
    docs: { async importDocument({ externalKey, caseId, title, content, attachmentPath }) { const r = await loopback('/v1/dsh/plugin-api/api/juscite-docs/documents/create', { method: 'POST', body: { externalKey, caseId, title, content, attachmentPath } }); return { documentId: r?.document?.id || '', revision: Number(r?.document?.revision ?? 1), document: r?.document } } },
  })
  intake.setInboxService(inboxService)
  ctx.effect(() => () => inboxService.close())
  registerDerivedTools(ctx, { defineTool, docsWrite, dataDir, loopback, service: derivedDocuments })
  return { durationDb, ocr, materialJobs, docsWrite, derivedDocuments }
}

async function initMediaAndMaterials(ctx, config, env) {
  const { dataDir, access, privacyService, privacyControl } = env
  const materialVideo = registerVideo(ctx, {
    materialScope: (...args) => env.materials.scope(...args), dataDir, defineTool, access, privacyService, video: config.video,
    authorizeExternal: ({ provider }) => ctx.connection.assertOutbound(provider),
    async fetchExternal(url, init) { ctx.connection.assertOutbound(new URL(url).hostname); return guardedFetch(url, init) },
  })
  registerMediaGeneration(ctx, {
    dataDir, defineTool, authorizeExternal: ({ provider }) => ctx.connection.assertOutbound(provider),
    async fetchExternal(url, init) { ctx.connection.assertOutbound(new URL(url).hostname); return guardedFetch(url, { ...init, redirect: 'error' }) },
  })
  await registerNetworkResearchTools(ctx, {
    guardedFetch, keychain: ctx.keychain,
    sanitize: async text => {
      const value = String(text ?? '')
      let enabled = true
      try { enabled = (await loopback('/v1/juscite.airplane.gate/state', { method: 'GET' }))?.enabled !== false } catch { enabled = true }
      if (!enabled) return value
      const res = await privacyControl.service.preflight({ texts: [value] })
      const sanitized = Array.isArray(res?.texts) ? res.texts[0] : undefined
      if (typeof sanitized !== 'string' || !sanitized.trim()) throw new Error('network_research_sanitize_unavailable')
      return sanitized
    },
  })
  const cleanupService = createCleanupService({ dataDir, access })
  ctx.effect(() => () => cleanupService.dispose())
  mountBackupRoutes(ctx, {
    manifestPath: config.backupManifestPath, access, cleanup: cleanupService,
    busy: () => materialVideo.list().jobs.some(j => ['running', 'cancelling'].includes(j.status)),
    fetchExternal(url, init) { ctx.connection.assertOutbound(new URL(url).hostname); return guardedBackupFetch(url, init) },
  })
  mountVoiceRoutes(ctx, { dataDir, video: config.video })
  const sessions = mountComposerRefineRoutes(ctx, { dataDir, defineTool })
  mountElectronicDataRoutes(ctx, { dataDir })
  return { materialVideo, sessions, ...initJobsAndDerived(ctx, config, { ...env, materialVideo }) }
}

export async function initWorkspaceServices(ctx, config, hooksState) {
  if (config?.dataProvider?.disabled !== true) mountDataProvider(ctx, config?.dataProvider ?? config)
  mountProfileRoutes(ctx)
  mountProfilePreferences(ctx)
  mountCapabilitiesAndProfileImport(ctx)
  const refs = { oauthCallbackRef: null, ssoPublicRef: null, otpPublicRef: null, deviceSyncRef: null }
  const base = initAccessAndCloud(ctx, config, refs, hooksState)
  const materialsStore = createMaterialsStore({ dataDir: base.dataDir })
  const sec = initSecurityAndExchange(ctx, config, base, refs)
  const env = { ...base, ...sec, refs, materialsStore, materials: null, documentTools: null }
  Object.assign(env, await initMediaAndMaterials(ctx, config, env))
  env.researchDelivery = createResearchDelivery()
  env.researchService = createResearchService({
    catalog: (...args) => env.documentTools.catalog(...args), modelText: ctx.modelText,
    dataDir: env.dataDir, readWorkspacePath, readResearch, saveResearch,
    delivery: env.researchDelivery, materialToolAllow: DERIVED_WORKSPACE_TOOL_IDS,
  })
  ctx.effect(() => () => env.researchService.dispose())
  env.researchJobs = createResearchJobs()
  ctx.effect(() => () => env.researchJobs.dispose())
  Object.assign(env, createJsonAndApiRoute(ctx))
  env.community = createCommunityService({
    config, authorizeExternal: ({ provider }) => ctx.connection.assertOutbound(provider),
    fetchExternal(url, init) { ctx.connection.assertOutbound(new URL(url).hostname); return guardedFetch(url, init) },
  })
  ctx.effect(() => () => env.community.close())
  return env
}
