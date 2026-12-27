/**
 * Immutable source-version history & lineage module (P12-W20: A0198 / A0258 / U0251).
 * Adapted from legal_sidecar (Apache-2.0, see ./upstream/knowledge-sidecar/LICENSE.txt).
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { namedError } from './lib/shared.js';
import {
  linkAssetRefOp,
  listLineageOp,
  mapRevisionRow,
  readSourceRevisionBytesOp,
  recallActiveSourcesOp,
  restoreSourceOp,
  reviewSourceRevisionOp,
  revokeAssetRefOp,
  sha256Hex,
  softRemoveSourceOp,
  VALID_KINDS,
} from './lib/source-history-ops.mjs';

export const SOURCE_HISTORY_DDL = `
CREATE TABLE IF NOT EXISTS source_revision (
  id INTEGER PRIMARY KEY AUTOINCREMENT,source_key TEXT NOT NULL,revision INTEGER NOT NULL,
  previous_revision INTEGER,previous_source_key TEXT,wiki_id TEXT NOT NULL DEFAULT '',
  case_id TEXT NOT NULL DEFAULT '',filename TEXT NOT NULL DEFAULT '',title TEXT NOT NULL DEFAULT '',
  byte_dir TEXT NOT NULL,content_hash TEXT NOT NULL,transfer_event TEXT NOT NULL DEFAULT 'new',
  status TEXT NOT NULL DEFAULT 'active',review_reason TEXT,removed_reason TEXT,created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_source_revision_key_rev ON source_revision(source_key, revision);
CREATE INDEX IF NOT EXISTS idx_source_revision_wiki_key ON source_revision(wiki_id, source_key);
CREATE TABLE IF NOT EXISTS asset_ref (
  id INTEGER PRIMARY KEY AUTOINCREMENT,asset_id TEXT NOT NULL,source_key TEXT NOT NULL DEFAULT '',
  source_revision INTEGER NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('original', 'extract', 'judgement')),
  locator TEXT NOT NULL DEFAULT '',title TEXT NOT NULL DEFAULT '',revoked_reason TEXT,created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_asset_ref_source ON asset_ref(source_key, source_revision);
CREATE INDEX IF NOT EXISTS idx_asset_ref_asset ON asset_ref(asset_id);`;

const safeSegment = (v, fb = 'item') => String(v ?? '').trim().replace(/[^a-zA-Z0-9._\u4e00-\u9fa5-]+/g, '_').replace(/^\.+/, '').slice(0, 96) || fb;

function toBuffer(bytes) {
  if (Buffer.isBuffer(bytes)) return bytes;
  if (bytes instanceof Uint8Array) return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (typeof bytes === 'string') return Buffer.from(bytes, 'utf8');
  throw namedError('source_bytes_invalid', 'bytes 须为 Buffer/Uint8Array/string', 400);
}

export function ensureSourceHistoryTables(db) {
  db.exec(SOURCE_HISTORY_DDL);
  return db;
}

function resolveContext(target) {
  if (target && typeof target === 'object' && typeof target.prepare === 'function') {
    ensureSourceHistoryTables(target);
    return { db: target, rawDir: null, close: () => {} };
  }
  if (target?._isSourceHistoryService) return { db: target.db, rawDir: target.rawDir, close: () => {} };
  if (target && typeof target === 'object' && typeof target.db?.prepare === 'function') {
    ensureSourceHistoryTables(target.db);
    return { db: target.db, rawDir: target.rawDir ?? (target.dataDir ? resolve(target.dataDir, 'raw-history') : null), close: () => {} };
  }
  const cfg = typeof target === 'string' ? { dataDir: target } : (target ?? {});
  const dataDir = resolve(cfg.dataDir || process.env.JUSCITE_DATA_DIR || '.knowledge-data');
  const dbPath = cfg.dbPath ? resolve(cfg.dbPath) : join(dataDir, 'knowledge.db');
  const rawDir = cfg.rawDir ? resolve(cfg.rawDir) : join(dataDir, 'raw-history');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(rawDir, { recursive: true });
  const db = new DatabaseSync(dbPath);
  ensureSourceHistoryTables(db);
  return { db, rawDir, close: () => db.close() };
}

export function computeSourceKey(wikiId, filename, opts = {}) {
  if (opts.sourceKey && typeof opts.sourceKey === 'string' && opts.sourceKey.trim()) return opts.sourceKey.trim();
  const normWiki = String(wikiId ?? 'default').trim();
  const normFile = String(filename ?? '').trim().replace(/\\/g, '/');
  const originTag = opts.originId ? `|origin:${String(opts.originId).trim()}` : '';
  const caseTag = opts.caseId ? `|case:${String(opts.caseId).trim()}` : '';
  const suffix = (opts.renamedFrom || opts.movedFrom || opts.forceNewKey) ? `|${randomUUID().slice(0, 8)}` : '';
  const digest = sha256Hex(Buffer.from(`${normWiki}|${normFile}${originTag}${caseTag}${suffix}`, 'utf8')).slice(0, 12);
  return `src_${safeSegment(normWiki, 'w')}_${digest}`;
}

function writeSnapshot(rawDir, sourceKey, revision, filename, buf) {
  if (!rawDir) return `virtual://${safeSegment(sourceKey, 'src')}/r${revision}/${safeSegment(basename(filename), 'source.bin')}`;
  const revDir = join(rawDir, safeSegment(sourceKey, 'src'), `r${revision}`);
  mkdirSync(revDir, { recursive: true });
  const fullPath = join(revDir, safeSegment(basename(filename || 'source.bin'), 'source.bin'));
  if (!existsSync(fullPath)) writeFileSync(fullPath, buf);
  return fullPath;
}

function insertRevisionTx(db, params) {
  const { sourceKey, nextRevision, previousRevision, prevSourceKey, normWiki, normCase, normFile, normTitle, byteDir, contentHash, transferEvent, status, latest, opts, createdAt } = params;
  db.exec('BEGIN IMMEDIATE');
  try {
    if (status === 'active' && latest?.status === 'active') {
      db.prepare("UPDATE source_revision SET status = 'superseded' WHERE source_key = ? AND status = 'active'").run(sourceKey);
    }
    db.prepare(`INSERT INTO source_revision (
      source_key, revision, previous_revision, previous_source_key, wiki_id, case_id, filename, title,
      byte_dir, content_hash, transfer_event, status, review_reason, removed_reason, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`).run(
      sourceKey, nextRevision, previousRevision, prevSourceKey ? String(prevSourceKey) : null,
      normWiki, normCase, normFile, normTitle, byteDir, contentHash, transferEvent, status, opts.reviewReason ?? null, createdAt,
    );
    if (opts.assetId || opts.locator) {
      const kind = opts.kind ?? 'original';
      if (!VALID_KINDS.has(kind)) throw namedError('asset_kind_invalid', `无效资产类型：${kind}`, 422);
      db.prepare('INSERT INTO asset_ref (asset_id, source_key, source_revision, kind, locator, title, revoked_reason, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)')
        .run(String(opts.assetId ?? `${sourceKey}@r${nextRevision}`), sourceKey, nextRevision, kind, String(opts.locator ?? `rev:${nextRevision}#${normFile}`), normTitle, createdAt);
    }
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }
}

export function registerSourceVersion(wikiId, filename, bytes, opts = {}) {
  if (!wikiId || !String(wikiId).trim()) throw namedError('source_wiki_required', 'wikiId 必填', 400);
  if (!filename || !String(filename).trim()) throw namedError('source_filename_required', 'filename 必填', 400);
  const ownCtx = !opts._ctx;
  const ctx = opts._ctx ?? resolveContext(opts);
  try {
    const { db } = ctx;
    const rawDir = opts.rawDir ?? ctx.rawDir;
    const buf = toBuffer(bytes);
    const contentHash = sha256Hex(buf);
    const normWiki = String(wikiId).trim();
    const normFile = String(filename).trim();
    const normCase = String(opts.caseId ?? '').trim();
    const normTitle = String(opts.title ?? normFile).trim();
    const isRename = Boolean(opts.renamedFrom);
    const isMove = Boolean(opts.movedFrom);
    const prevSourceKey = opts.renamedFrom || opts.movedFrom || null;
    const sourceKey = computeSourceKey(normWiki, normFile, {
      sourceKey: (isRename || isMove) ? null : opts.sourceKey, originId: opts.originId, caseId: normCase,
      renamedFrom: opts.renamedFrom, movedFrom: opts.movedFrom, forceNewKey: isRename || isMove,
    });
    const latest = db.prepare('SELECT * FROM source_revision WHERE source_key = ? ORDER BY revision DESC, id DESC LIMIT 1').get(sourceKey);
    if (latest && latest.content_hash === contentHash && !isRename && !isMove && !opts.forceNewRevision) {
      return mapRevisionRow(latest, { idempotent: true, event: 'unchanged', bytesVerified: latest.byte_dir.startsWith('virtual://') ? true : existsSync(latest.byte_dir) });
    }
    if (opts.existingBytes !== undefined && latest && rawDir && !existsSync(latest.byte_dir)) {
      writeSnapshot(rawDir, latest.source_key, latest.revision, latest.filename || normFile, toBuffer(opts.existingBytes));
    }
    let previousRevision = latest ? Number(latest.revision) : null;
    let transferEvent = latest ? 'modified' : 'new';
    if (isRename || isMove) {
      transferEvent = isRename ? 'renamed' : 'moved';
      if (prevSourceKey) {
        const prevRow = db.prepare('SELECT revision FROM source_revision WHERE source_key = ? ORDER BY revision DESC, id DESC LIMIT 1').get(String(prevSourceKey));
        if (prevRow) previousRevision = Number(prevRow.revision);
      }
    }
    const nextRevision = latest ? Number(latest.revision) + 1 : 1;
    const status = opts.pendingReview ? 'pending_review' : 'active';
    const createdAt = opts.now ?? new Date().toISOString();
    const byteDir = writeSnapshot(rawDir, sourceKey, nextRevision, normFile, buf);
    insertRevisionTx(db, { sourceKey, nextRevision, previousRevision, prevSourceKey, normWiki, normCase, normFile, normTitle, byteDir, contentHash, transferEvent, status, latest, opts, createdAt });
    const created = db.prepare('SELECT * FROM source_revision WHERE source_key = ? AND revision = ?').get(sourceKey, nextRevision);
    return mapRevisionRow(created, { idempotent: false, bytesVerified: byteDir.startsWith('virtual://') ? true : existsSync(byteDir) });
  } finally { if (ownCtx) ctx.close(); }
}

export function registerDirectory(target, wikiId, entries = [], opts = {}) {
  const ctx = resolveContext(target);
  const items = [];
  let succeeded = 0;
  let failed = 0;
  for (const entry of Array.isArray(entries) ? entries : []) {
    const filename = String(entry?.filename ?? '').trim();
    if (!filename) { failed += 1; items.push({ filename: '', ok: false, error: 'missing_filename' }); continue; }
    if (entry?.error) { failed += 1; items.push({ filename, ok: false, error: String(entry.error) }); continue; }
    try {
      const rec = registerSourceVersion(wikiId, filename, entry.bytes, { ...opts, ...entry, _ctx: ctx });
      succeeded += 1;
      items.push({ filename, ok: true, ...rec });
    } catch (err) {
      failed += 1;
      items.push({ filename, ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { status: failed === 0 ? 'success' : succeeded > 0 ? 'partial_success' : 'failed', succeeded, failed, total: items.length, items };
}

export const reviewSourceRevision = (target, params) => reviewSourceRevisionOp(resolveContext, target, params);
export const linkAssetRef = (target, params) => linkAssetRefOp(resolveContext, target, params);
export const revokeAssetRef = (target, params) => revokeAssetRefOp(resolveContext, target, params);
export const softRemoveSource = (sourceKey, reason, opts) => softRemoveSourceOp(resolveContext, sourceKey, reason, opts);
export const restoreSource = (sourceKey, reason, opts) => restoreSourceOp(resolveContext, sourceKey, reason, opts);
export const listLineage = (sourceKey, opts) => listLineageOp(resolveContext, sourceKey, opts);
export const readSourceRevisionBytes = (sourceKey, revision, opts) => readSourceRevisionBytesOp(resolveContext, sourceKey, revision, opts);
export const recallActiveSources = (target, params) => recallActiveSourcesOp(resolveContext, target, params);

export function createSourceHistoryService(config = {}) {
  const ctx = resolveContext(config);
  const service = {
    _isSourceHistoryService: true, db: ctx.db, rawDir: ctx.rawDir,
    registerSourceVersion: (wikiId, filename, bytes, opts = {}) => registerSourceVersion(wikiId, filename, bytes, { ...opts, _ctx: ctx }),
    registerDirectory: (wikiId, entries, opts = {}) => registerDirectory(service, wikiId, entries, opts),
    listLineage: (sourceKey, opts = {}) => listLineage(sourceKey, { ...opts, _ctx: ctx }),
    readSourceRevisionBytes: (sourceKey, revision, opts = {}) => readSourceRevisionBytes(sourceKey, revision, { ...opts, _ctx: ctx }),
    softRemoveSource: (sourceKey, reason, opts = {}) => softRemoveSource(sourceKey, reason, { ...opts, _ctx: ctx }),
    restoreSource: (sourceKey, reason, opts = {}) => restoreSource(sourceKey, reason, { ...opts, _ctx: ctx }),
    reviewSourceRevision: (params) => reviewSourceRevision(service, params),
    linkAssetRef: (params) => linkAssetRef(service, params),
    revokeAssetRef: (params) => revokeAssetRef(service, params),
    recallActiveSources: (params = {}) => recallActiveSources(service, params),
    close: () => ctx.close(),
  };
  return service;
}
