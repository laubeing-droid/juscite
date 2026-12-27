/**
 * Juscite workspace — 收件箱与批量入卷服务（P12-W13）。
 */
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  DOC_EXTS, EXCLUDE_HINTS, FILE_LIST_CAP, IGNORED_DIRS, MAX_SPLIT_DEPTH, MISC_HINTS,
  SHARED_HINTS, STAGE_HINTS, collectCases, inboxError, isExcludeDir, isMiscDir,
  isSharedDir, isStageDir, planFolderSplit, renderDocumentName, stripNumPrefix,
} from './materials-lib/intake-split.js'
import {
  confirmSplitImportImpl, convertMessageToPackageImpl, ensureInboxSchema,
  getItemImpl, listItemsImpl, scanOnceImpl, syncImapMessagesImpl,
} from './materials-lib/intake-inbox-db.js'
import {
  assignOneImpl, buildHandoffSummariesImpl, createCounterLetterImpl, createLetterImpl,
  getBatchImpl, getLetterImpl, retryBatchImpl, reviseLetterImpl, startBatchImpl,
} from './materials-lib/intake-inbox-batch.js'

export {
  STAGE_HINTS, SHARED_HINTS, MISC_HINTS, EXCLUDE_HINTS, IGNORED_DIRS, DOC_EXTS,
  MAX_SPLIT_DEPTH, FILE_LIST_CAP, stripNumPrefix, isStageDir, isSharedDir, isMiscDir,
  isExcludeDir, collectCases, planFolderSplit, renderDocumentName,
}

export function createInboxService({
  db: injectedDb, dataDir, materialJobs = null, docs = null, cases = null,
  readonlyDirs = [], stableWaitMs = 500, courtProviders = [], now = () => Date.now(),
} = {}) {
  let ownDb = false, db = injectedDb
  if (!db) {
    if (!dataDir) throw inboxError('inbox_storage_missing', '收件箱缺少 db 或 dataDir', 500)
    const dir = join(dataDir, 'workspace-data')
    mkdirSync(dir, { recursive: true })
    db = new DatabaseSync(join(dir, 'intake-inbox.db'))
    db.exec('PRAGMA journal_mode = WAL')
    ownDb = true
  }
  ensureInboxSchema(db)
  const ctx = {
    db, materialJobs, docs, cases, stableWaitMs, now,
    allowedDirs: (Array.isArray(readonlyDirs) ? readonlyDirs : []).map((d) => resolve(d)),
    inFlightPackages: new Map(),
  }
  const hasCourtProvider = Array.isArray(courtProviders) && courtProviders.length > 0
  return {
    db,
    listItems: (opts) => listItemsImpl(db, opts),
    getItem: (id) => getItemImpl(db, id),
    scanOnce: (dir, opts) => scanOnceImpl(ctx, dir, opts),
    syncImapMessages: (opts) => syncImapMessagesImpl(ctx, opts),
    courtSourceStatus: () => ({
      sourceId: 'court:inbox', kind: 'court_inbox', status: hasCourtProvider ? 'configured' : 'provider_unavailable',
      synced: false, message: hasCourtProvider ? '已配置法院适配器（需授权后显式拉取）' : '法院在线适配器未接入，禁止显示同步成功',
    }),
    convertMessageToPackage: (opts) => convertMessageToPackageImpl(ctx, opts),
    assignOne: (id, opts) => assignOneImpl(ctx, id, opts),
    startBatch: (opts) => startBatchImpl(ctx, opts),
    getBatch: (id) => getBatchImpl(db, id),
    retryBatch: (id, opts) => retryBatchImpl(ctx, id, opts),
    planFolderSplit,
    confirmSplitImport: (plan, opts) => confirmSplitImportImpl(ctx, plan, opts),
    createLetter: (opts) => createLetterImpl(ctx, opts),
    getLetter: (id) => getLetterImpl(db, id),
    reviseLetter: (id, opts) => reviseLetterImpl(ctx, id, opts),
    createCounterLetter: (id, opts) => createCounterLetterImpl(ctx, id, opts),
    buildHandoffSummaries: buildHandoffSummariesImpl,
    close() { if (ownDb) { try { db.close() } catch { /* already closed */ } } },
  }
}
