/**
 * Three-cloud import & two-cloud bidirectional sync service.
 *
 * Provenance / License (AGPL-3.0 — do NOT relabel as MIT):
 *   Adapted from org_ref (AGPL-3.0):
 *     lib/org_ref_doc/cloud_import/providers.ex
 *     lib/org_ref_doc/cloud_import/clouds_auth.ex
 *     lib/org_ref_doc/cloud_import/providers/google_drive.ex
 *     lib/org_ref_doc/cloud_import/providers/dropbox.ex
 *     lib/org_ref_doc/cloud_import/providers/onedrive.ex
 *     lib/org_ref_doc_web/router.ex:588-637
 *   Bug fixes over upstream org_ref:
 *     - google_drive.ex:60: fixes leading `and` when query is empty; escapes
 *       single quotes; stops excluding spreadsheets/presentations.
 *     - dropbox.ex:47: preserves `has_more` and `cursor` for pagination.
 *     - onedrive.ex:30: uses Graph `value` and `@odata.nextLink` pagination.
 *     - clouds_auth.ex:110: implements all 3 providers (Dropbox/OneDrive
 *       uncommented), consumes state once, preserves existing refresh_token
 *       when omitted, handles missing refresh_token_expires_in without crash.
 *   Note: Dropbox has NO upload implementation and is truthfully marked
 *   import-only (supportsUpload: false).
 */
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_TIMEOUT_MS } from './lib/shared.js'
import { createCloudRouteRegistrar } from './infra/cloud/route-helpers.js'
import {
  CLOUD_PROVIDERS, DEFAULT_ONEDRIVE_CHUNK_SIZE, GOOGLE_EXPORT_MIME_TYPES, buildGoogleDriveQuery,
  openCloudDrivesDb, startAuthorize, recordOAuthCallback, completeAuthorize, refreshAccount,
  disconnectAccount, withdrawPrincipal, listAccounts,
} from './infra/cloud/drives-oauth.js'
import {
  listFiles, listAllFiles, getMetadata, downloadFile, onedriveUploadChunked, importFiles, retryImportItem, listJobs,
} from './infra/cloud/drives-files.js'
import { planSync, executeSync, listPlans, runWorker } from './infra/cloud/drives-sync.js'

export { CLOUD_PROVIDERS, GOOGLE_EXPORT_MIME_TYPES, buildGoogleDriveQuery }

const WORKER_PATH = join(resolve(fileURLToPath(new URL('.', import.meta.url))), 'cloud-drive-worker.py')

export function createCloudDrivesService({
  dataDir, keychain, registry, registerMaterial, assertOutbound,
  fetchFn = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS, apiBases = {},
  chunkSize = DEFAULT_ONEDRIVE_CHUNK_SIZE, workerScript = WORKER_PATH, now = () => Date.now(),
}) {
  const stagingRoot = join(resolve(dataDir), 'cloud-imports')
  mkdirSync(stagingRoot, { recursive: true })
  const db = openCloudDrivesDb(dataDir)
  const st = {
    db, stagingRoot, keychain, registry, registerMaterial, assertOutbound, fetchFn, timeoutMs, apiBases, chunkSize, workerScript, now,
    inFlightRefresh: new Map(), activeControllers: new Set(),
  }
  // Register all three providers into P14-W07 integrations catalog.
  if (registry) {
    for (const provider of CLOUD_PROVIDERS) {
      registry.registerHandler(provider, {
        refresh: async ({ secrets }) => {
          if (!secrets?.client_secret || !secrets?.redirect_uri) return { ok: false, error: 'credentials_missing' }
          // Never make outbound calls for unconfigured providers; only validate active accounts when present.
          const accounts = db.prepare('SELECT id FROM cloud_accounts WHERE provider=? AND enabled=1').all(provider)
          return { ok: true, connectedAccounts: accounts.length }
        },
      })
    }
  }
  return {
    db,
    startAuthorize: opts => startAuthorize(st, opts),
    recordOAuthCallback: opts => recordOAuthCallback(st, opts),
    completeAuthorize: opts => completeAuthorize(st, opts),
    refreshAccount: (id, opts) => refreshAccount(st, id, opts),
    disconnectAccount: (id, p) => disconnectAccount(st, id, p),
    withdrawPrincipal: p => withdrawPrincipal(st, p),
    listAccounts: (p, s) => listAccounts(st, p, s),
    listFiles: opts => listFiles(st, opts),
    listAllFiles: opts => listAllFiles(st, opts),
    getMetadata: opts => getMetadata(st, opts),
    downloadFile: opts => downloadFile(st, opts),
    onedriveUploadChunked: opts => onedriveUploadChunked(st, opts),
    importFiles: opts => importFiles(st, opts),
    retryImportItem: opts => retryImportItem(st, opts),
    listJobs: p => listJobs(st, p),
    planSync: opts => planSync(st, opts),
    executeSync: opts => executeSync(st, opts),
    listPlans: p => listPlans(st, p),
    runWorker: (payload, sig) => runWorker(st, payload, sig),
    seedBaseline(planKey, entry) {
      db.prepare('INSERT OR REPLACE INTO sync_baselines VALUES(?,?,?,?,?,?,?,?)')
        .run(planKey, entry.relPath, entry.remoteId || null, entry.remoteVersion || null, entry.remoteMtime || 0, entry.localSize || 0, entry.localMtime || 0, entry.localHash || '')
    },
    close() { for (const ctrl of [...st.activeControllers]) ctrl.abort(); db.close() },
  }
}

export function mountCloudRoutes(ctx, { service, authorize }) {
  const route = createCloudRouteRegistrar(ctx, '/api/juscite-workspace/cloud', authorize, error => ({
    status: error.cloudError || error.integrationError ? error.status : 503,
    body: { ok: false, error: error.cloudError ? error.code : error.integrationError ? error.message : 'cloud_unavailable' },
  }))
  route('accounts', ['GET'], (_q, a) => service.listAccounts(a.principalId, a.scope))
  route('list', ['GET'], (q, a, signal) => service.listFiles({ ...q, principalId: a.principalId, pdfOnly: q.pdfOnly === '1', signal }))
  route('search', ['GET'], (q, a, signal) => service.listFiles({ ...q, principalId: a.principalId, query: q.q || q.query || '', signal }))
  route('folder', ['GET'], (q, a, signal) => service.listFiles({ ...q, principalId: a.principalId, folderId: q.folderId, signal }))
  route('pdfs', ['GET'], (q, a, signal) => service.listFiles({ ...q, principalId: a.principalId, pdfOnly: true, signal }))
  route('metadata', ['GET'], (q, a, signal) => service.getMetadata({ accountId: q.accountId, fileId: q.fileId, principalId: a.principalId, signal }))
  route('jobs', ['GET'], (_q, a) => service.listJobs(a.principalId))
  route('plans', ['GET'], (_q, a) => service.listPlans(a.principalId))
  route('authorize', ['POST'], (input, a) => service.startAuthorize({ ...input, principalId: a.principalId, scope: a.scope }))
  route('complete', ['POST'], (input, a) => service.completeAuthorize({ ...input, principalId: a.principalId, scope: a.scope }))
  route('refresh', ['POST'], (input, a) => service.refreshAccount(input.accountId, { ...input, principalId: a.principalId }))
  route('disconnect', ['POST'], (input, a) => service.disconnectAccount(input.accountId, a.principalId))
  route('import', ['POST'], (input, a, signal) => service.importFiles({ ...input, principalId: a.principalId, signal }))
  route('retry', ['POST'], (input, a, signal) => service.retryImportItem({ ...input, principalId: a.principalId, signal }))
  route('sync/plan', ['POST'], (input, a, signal) => service.planSync({ ...input, principalId: a.principalId, signal }))
  route('sync/execute', ['POST'], (input, a, signal) => service.executeSync({ ...input, principalId: a.principalId, signal }))
  route('worker-sync', ['POST'], (input, _a, signal) => service.runWorker(input, signal))
}
