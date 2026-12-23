/**
 * Immutable source-version history & lineage module (P12-W20: A0198 / A0258 / U0251).
 *
 * Adapted from: legal_sidecar (Apache-2.0) — src/legal_sidecar/knowledge_store.py
 *   (:780-960 control tables, :2375-3042 add_compiled_source, :5050-5272 revoke_asset/forget)
 *   and src/legal_sidecar/knowledge_cli.py (:347-451, :743).
 * License: Apache-2.0 (see ./upstream/knowledge-sidecar/LICENSE.txt & SOURCE.md). NOT relicensed as MIT.
 *
 * Adaptations:
 * - Pure ESM using `node:sqlite` (`DatabaseSync`), also accepting an existing `better-sqlite3`
 *   or `DatabaseSync` handle sharing KS `knowledge.db` (follows `ks-host.mjs` `dataDir`/`dbPath`).
 * - Writes immutable byte snapshots under `<rawDir>/<safeSourceKey>/r<rev>/<safeFilename>`
 *   before recording successor revisions; never overwrites historical revision files.
 * - Same `content_hash` on same `source_key` is idempotent (no new revision row).
 * - Rename/move allocates a NEW `source_key` with `previous_source_key` link instead of merging
 *   by filename; same-name different-origin uploads stay isolated.
 * - `softRemoveSource(sourceKey, reason)` requires a non-empty `reason`, hides the source from
 *   new active recall, and preserves historical revisions & byte snapshots readable.
 * - Supports `pending_review` / `rejected` successor isolation, `asset_ref` kinds
 *   (`original` | `extract` | `judgement`), `revokeAssetRef`, and `registerDirectory`
 *   returning `partial_success` with per-item reasons.
 */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const SOURCE_HISTORY_DDL = `
CREATE TABLE IF NOT EXISTS source_revision (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_key TEXT NOT NULL,
  revision INTEGER NOT NULL,
  previous_revision INTEGER,
  previous_source_key TEXT,
  wiki_id TEXT NOT NULL DEFAULT '',
  case_id TEXT NOT NULL DEFAULT '',
  filename TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  byte_dir TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  transfer_event TEXT NOT NULL DEFAULT 'new',
  status TEXT NOT NULL DEFAULT 'active',
  review_reason TEXT,
  removed_reason TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_source_revision_key_rev
  ON source_revision(source_key, revision);
CREATE INDEX IF NOT EXISTS idx_source_revision_wiki_key
  ON source_revision(wiki_id, source_key);

CREATE TABLE IF NOT EXISTS asset_ref (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_id TEXT NOT NULL,
  source_key TEXT NOT NULL DEFAULT '',
  source_revision INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('original', 'extract', 'judgement')),
  locator TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  revoked_reason TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_asset_ref_source
  ON asset_ref(source_key, source_revision);
CREATE INDEX IF NOT EXISTS idx_asset_ref_asset
  ON asset_ref(asset_id);
`;

const VALID_KINDS = new Set(['original', 'extract', 'judgement']);

function namedError(code, message, status = 400) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  return err;
}

function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function safeSegment(value, fallback = 'item') {
  const cleaned = String(value ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9._\u4e00-\u9fa5-]+/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 96);
  return cleaned || fallback;
}

function toBuffer(bytes) {
  if (Buffer.isBuffer(bytes)) return bytes;
  if (bytes instanceof Uint8Array) return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (typeof bytes === 'string') return Buffer.from(bytes, 'utf8');
  throw namedError('source_bytes_invalid', 'bytes 须为 Buffer/Uint8Array/string', 400);
}

/** Ensure `source_revision` and `asset_ref` tables exist on any SQLite handle. */
export function ensureSourceHistoryTables(db) {
  db.exec(SOURCE_HISTORY_DDL);
  return db;
}

/**
 * Resolve a `{ db, rawDir, close }` context from a handle, config object, or path.
 */
function resolveContext(target) {
  if (target && typeof target === 'object' && typeof target.prepare === 'function') {
    ensureSourceHistoryTables(target);
    return { db: target, rawDir: null, close: () => {} };
  }
  if (target && target._isSourceHistoryService) {
    return { db: target.db, rawDir: target.rawDir, close: () => {} };
  }
  if (target && typeof target === 'object' && target.db && typeof target.db.prepare === 'function') {
    ensureSourceHistoryTables(target.db);
    return {
      db: target.db,
      rawDir: target.rawDir ?? (target.dataDir ? resolve(target.dataDir, 'raw-history') : null),
      close: () => {},
    };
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

/**
 * Deterministic source_key for normal add/update; unique key when renaming/moving
 * or disambiguating same-name files from different origins.
 */
export function computeSourceKey(wikiId, filename, opts = {}) {
  if (opts.sourceKey && typeof opts.sourceKey === 'string' && opts.sourceKey.trim()) {
    return opts.sourceKey.trim();
  }
  const normWiki = String(wikiId ?? 'default').trim();
  const normFile = String(filename ?? '').trim().replace(/\\/g, '/');
  const originTag = opts.originId ? `|origin:${String(opts.originId).trim()}` : '';
  const caseTag = opts.caseId ? `|case:${String(opts.caseId).trim()}` : '';
  if (opts.renamedFrom || opts.movedFrom || opts.forceNewKey) {
    const nonce = randomUUID().slice(0, 8);
    const baseHash = sha256Hex(Buffer.from(`${normWiki}|${normFile}${originTag}${caseTag}|${nonce}`, 'utf8')).slice(0, 12);
    return `src_${safeSegment(normWiki, 'w')}_${baseHash}`;
  }
  const digest = sha256Hex(Buffer.from(`${normWiki}|${normFile}${originTag}${caseTag}`, 'utf8')).slice(0, 12);
  return `src_${safeSegment(normWiki, 'w')}_${digest}`;
}

function writeSnapshot(rawDir, sourceKey, revision, filename, buf) {
  if (!rawDir) {
    return `virtual://${safeSegment(sourceKey, 'src')}/r${revision}/${safeSegment(basename(filename), 'source.bin')}`;
  }
  const revDir = join(rawDir, safeSegment(sourceKey, 'src'), `r${revision}`);
  mkdirSync(revDir, { recursive: true });
  const safeName = safeSegment(basename(filename || 'source.bin'), 'source.bin');
  const fullPath = join(revDir, safeName);
  // Immutable: never overwrite an already-persisted revision snapshot.
  if (!existsSync(fullPath)) {
    writeFileSync(fullPath, buf);
  }
  return fullPath;
}

function mapRevisionRow(row, extra = {}) {
  if (!row) return null;
  return {
    id: row.id,
    sourceKey: row.source_key,
    sourceRevision: row.revision,
    revision: row.revision,
    previousRevision: row.previous_revision ?? null,
    previousSourceKey: row.previous_source_key ?? null,
    wikiId: row.wiki_id,
    caseId: row.case_id,
    filename: row.filename,
    title: row.title || row.filename,
    byteDir: row.byte_dir,
    contentHash: row.content_hash,
    event: row.transfer_event,
    status: row.status,
    reviewReason: row.review_reason ?? null,
    removedReason: row.removed_reason ?? null,
    createdAt: row.created_at,
    ...extra,
  };
}

/**
 * Create a stateful source-history service bound to a KS `knowledge.db` (or `dataDir`).
 */
export function createSourceHistoryService(config = {}) {
  const ctx = resolveContext(config);
  const service = {
    _isSourceHistoryService: true,
    db: ctx.db,
    rawDir: ctx.rawDir,
    registerSourceVersion: (wikiId, filename, bytes, opts = {}) =>
      registerSourceVersion(wikiId, filename, bytes, { ...opts, _ctx: ctx }),
    registerDirectory: (wikiId, entries, opts = {}) =>
      registerDirectory(service, wikiId, entries, opts),
    listLineage: (sourceKey, opts = {}) =>
      listLineage(sourceKey, { ...opts, _ctx: ctx }),
    readSourceRevisionBytes: (sourceKey, revision, opts = {}) =>
      readSourceRevisionBytes(sourceKey, revision, { ...opts, _ctx: ctx }),
    softRemoveSource: (sourceKey, reason, opts = {}) =>
      softRemoveSource(sourceKey, reason, { ...opts, _ctx: ctx }),
    restoreSource: (sourceKey, reason, opts = {}) =>
      restoreSource(sourceKey, reason, { ...opts, _ctx: ctx }),
    reviewSourceRevision: (params) =>
      reviewSourceRevision(service, params),
    linkAssetRef: (params) =>
      linkAssetRef(service, params),
    revokeAssetRef: (params) =>
      revokeAssetRef(service, params),
    recallActiveSources: (params = {}) =>
      recallActiveSources(service, params),
    close: () => ctx.close(),
  };
  return service;
}

/**
 * Register an immutable source version before overwriting raw storage.
 * Signature: `registerSourceVersion(wikiId, filename, bytes, opts?)`
 * `opts` may supply `{ db, dataDir, dbPath, rawDir, sourceKey, caseId, title, originId,
 * renamedFrom, movedFrom, existingBytes, pendingReview, locator, kind, assetId }`.
 */
export function registerSourceVersion(wikiId, filename, bytes, opts = {}) {
  if (!wikiId || !String(wikiId).trim()) {
    throw namedError('source_wiki_required', 'wikiId 必填', 400);
  }
  if (!filename || !String(filename).trim()) {
    throw namedError('source_filename_required', 'filename 必填', 400);
  }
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

    // Rename/move MUST allocate a new source_key (never merge by basename/same hash).
    const sourceKey = computeSourceKey(normWiki, normFile, {
      sourceKey: (isRename || isMove) ? null : opts.sourceKey,
      originId: opts.originId,
      caseId: normCase,
      renamedFrom: opts.renamedFrom,
      movedFrom: opts.movedFrom,
      forceNewKey: isRename || isMove,
    });

    const latest = db.prepare(
      'SELECT * FROM source_revision WHERE source_key = ? ORDER BY revision DESC, id DESC LIMIT 1'
    ).get(sourceKey);

    // Same source_key + same content_hash is strictly idempotent (no new revision row).
    if (latest && latest.content_hash === contentHash && !isRename && !isMove && !opts.forceNewRevision) {
      return mapRevisionRow(latest, {
        idempotent: true,
        event: 'unchanged',
        bytesVerified: latest.byte_dir.startsWith('virtual://') ? true : existsSync(latest.byte_dir),
      });
    }

    // Preserve previous bytes into its own immutable dir before recording a successor.
    if (opts.existingBytes !== undefined && latest && rawDir && !existsSync(latest.byte_dir)) {
      writeSnapshot(rawDir, latest.source_key, latest.revision, latest.filename || normFile, toBuffer(opts.existingBytes));
    }

    let previousRevision = latest ? Number(latest.revision) : null;
    let transferEvent = latest ? 'modified' : 'new';
    if (isRename || isMove) {
      transferEvent = isRename ? 'renamed' : 'moved';
      if (prevSourceKey) {
        const prevRow = db.prepare(
          'SELECT revision FROM source_revision WHERE source_key = ? ORDER BY revision DESC, id DESC LIMIT 1'
        ).get(String(prevSourceKey));
        if (prevRow) previousRevision = Number(prevRow.revision);
      }
    }

    const nextRevision = latest ? Number(latest.revision) + 1 : 1;
    const status = opts.pendingReview ? 'pending_review' : 'active';
    const createdAt = opts.now ?? new Date().toISOString();
    const byteDir = writeSnapshot(rawDir, sourceKey, nextRevision, normFile, buf);

    db.exec('BEGIN IMMEDIATE');
    try {
      // Promote only when this version is immediately active (not pending review).
      if (status === 'active' && latest && latest.status === 'active') {
        db.prepare(
          "UPDATE source_revision SET status = 'superseded' WHERE source_key = ? AND status = 'active'"
        ).run(sourceKey);
      }
      db.prepare(`
        INSERT INTO source_revision (
          source_key, revision, previous_revision, previous_source_key,
          wiki_id, case_id, filename, title, byte_dir, content_hash,
          transfer_event, status, review_reason, removed_reason, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
      `).run(
        sourceKey,
        nextRevision,
        previousRevision,
        prevSourceKey ? String(prevSourceKey) : null,
        normWiki,
        normCase,
        normFile,
        normTitle,
        byteDir,
        contentHash,
        transferEvent,
        status,
        opts.reviewReason ?? null,
        createdAt,
      );
      if (opts.assetId || opts.locator) {
        const kind = opts.kind ?? 'original';
        if (!VALID_KINDS.has(kind)) {
          throw namedError('asset_kind_invalid', `无效资产类型：${kind}`, 422);
        }
        db.prepare(`
          INSERT INTO asset_ref (asset_id, source_key, source_revision, kind, locator, title, revoked_reason, created_at)
          VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
        `).run(
          String(opts.assetId ?? `${sourceKey}@r${nextRevision}`),
          sourceKey,
          nextRevision,
          kind,
          String(opts.locator ?? `rev:${nextRevision}#${normFile}`),
          normTitle,
          createdAt,
        );
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const created = db.prepare(
      'SELECT * FROM source_revision WHERE source_key = ? AND revision = ?'
    ).get(sourceKey, nextRevision);
    return mapRevisionRow(created, {
      idempotent: false,
      bytesVerified: byteDir.startsWith('virtual://') ? true : existsSync(byteDir),
    });
  } finally {
    if (ownCtx) ctx.close();
  }
}

/**
 * Batch directory registration with partial_success semantics (A0258).
 * Any entry failing validation or having `.error` is reported without aborting valid siblings.
 */
export function registerDirectory(target, wikiId, entries = [], opts = {}) {
  const ctx = resolveContext(target);
  const items = [];
  let succeeded = 0;
  let failed = 0;
  for (const entry of Array.isArray(entries) ? entries : []) {
    const filename = String(entry?.filename ?? '').trim();
    if (!filename) {
      failed += 1;
      items.push({ filename: '', ok: false, error: 'missing_filename' });
      continue;
    }
    if (entry?.error) {
      failed += 1;
      items.push({ filename, ok: false, error: String(entry.error) });
      continue;
    }
    try {
      const rec = registerSourceVersion(wikiId, filename, entry.bytes, {
        ...opts,
        ...entry,
        _ctx: ctx,
      });
      succeeded += 1;
      items.push({ filename, ok: true, ...rec });
    } catch (err) {
      failed += 1;
      items.push({ filename, ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  }
  const status = failed === 0 ? 'success' : succeeded > 0 ? 'partial_success' : 'failed';
  return { status, succeeded, failed, total: items.length, items };
}

/**
 * Review a pending successor revision (U0251):
 * - approve: promotes successor to `active` and marks previous active `superseded`.
 * - reject: marks successor `rejected`; active recall stays pinned to prior active revision.
 */
export function reviewSourceRevision(target, { sourceKey, revision, decision, reason = '' } = {}) {
  if (!sourceKey || !revision) {
    throw namedError('source_review_invalid', 'sourceKey 与 revision 必填', 400);
  }
  if (decision !== 'approve' && decision !== 'reject') {
    throw namedError('source_review_decision_invalid', "decision 须为 'approve' 或 'reject'", 400);
  }
  const ctx = resolveContext(target);
  const { db } = ctx;
  const row = db.prepare('SELECT * FROM source_revision WHERE source_key = ? AND revision = ?').get(sourceKey, Number(revision));
  if (!row) throw namedError('source_revision_not_found', `未找到源版本：${sourceKey}@r${revision}`, 404);
  if (row.status !== 'pending_review') {
    throw namedError('source_review_state_invalid', `当前状态 ${row.status} 不可审核`, 409);
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    if (decision === 'approve') {
      db.prepare("UPDATE source_revision SET status = 'superseded' WHERE source_key = ? AND status = 'active'").run(sourceKey);
      db.prepare("UPDATE source_revision SET status = 'active', review_reason = ? WHERE source_key = ? AND revision = ?")
        .run(String(reason || 'approved'), sourceKey, Number(revision));
    } else {
      db.prepare("UPDATE source_revision SET status = 'rejected', review_reason = ? WHERE source_key = ? AND revision = ?")
        .run(String(reason || 'rejected'), sourceKey, Number(revision));
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return mapRevisionRow(db.prepare('SELECT * FROM source_revision WHERE source_key = ? AND revision = ?').get(sourceKey, Number(revision)));
}

/**
 * Link an asset (`original` | `extract` | `judgement`) to a specific source revision.
 * Same title never merges distinct `asset_id`s or `kind`s (U0251).
 */
export function linkAssetRef(target, { assetId, sourceKey, sourceRevision, kind = 'extract', locator = '', title = '' } = {}) {
  if (!assetId || !sourceKey || !sourceRevision) {
    throw namedError('asset_ref_invalid', 'assetId、sourceKey、sourceRevision 必填', 400);
  }
  if (!VALID_KINDS.has(kind)) {
    throw namedError('asset_kind_invalid', `无效资产类型：${kind}（须为 original|extract|judgement）`, 422);
  }
  const ctx = resolveContext(target);
  const createdAt = new Date().toISOString();
  const info = ctx.db.prepare(`
    INSERT INTO asset_ref (asset_id, source_key, source_revision, kind, locator, title, revoked_reason, created_at)
    VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
  `).run(String(assetId), String(sourceKey), Number(sourceRevision), kind, String(locator), String(title), createdAt);
  return {
    id: Number(info.lastInsertRowid),
    assetId: String(assetId),
    sourceKey: String(sourceKey),
    sourceRevision: Number(sourceRevision),
    kind,
    locator: String(locator),
    title: String(title),
    revokedReason: null,
    createdAt,
  };
}

/**
 * Revoke an asset reference without erasing lineage history (U0251).
 */
export function revokeAssetRef(target, { assetId, reason } = {}) {
  if (!assetId) throw namedError('asset_id_required', 'assetId 必填', 400);
  if (!reason || !String(reason).trim()) {
    throw namedError('asset_revoke_reason_required', '撤销资产必须填写非空 reason', 400);
  }
  const ctx = resolveContext(target);
  const info = ctx.db.prepare('UPDATE asset_ref SET revoked_reason = ? WHERE asset_id = ?')
    .run(String(reason).trim(), String(assetId));
  if (Number(info.changes) === 0) throw namedError('asset_ref_not_found', `未找到资产引用：${assetId}`, 404);
  return { ok: true, assetId: String(assetId), reason: String(reason).trim(), historyPreserved: true };
}

/**
 * Soft-remove a source key: requires non-empty `reason`, excludes from active recall,
 * preserves all revisions and raw bytes readable.
 */
export function softRemoveSource(sourceKey, reason, opts = {}) {
  if (!sourceKey || !String(sourceKey).trim()) {
    throw namedError('source_key_required', 'sourceKey 必填', 400);
  }
  if (!reason || !String(reason).trim()) {
    throw namedError('source_remove_reason_required', 'softRemoveSource 必须提供非空 reason', 400);
  }
  const ownCtx = !opts._ctx;
  const ctx = opts._ctx ?? resolveContext(opts);
  try {
    const cleanReason = String(reason).trim();
    const info = ctx.db.prepare(
      "UPDATE source_revision SET removed_reason = ?, status = 'deleted' WHERE source_key = ? AND status != 'rejected'"
    ).run(cleanReason, String(sourceKey).trim());
    if (Number(info.changes) === 0) {
      throw namedError('source_not_found', `未找到源：${sourceKey}`, 404);
    }
    return {
      ok: true,
      sourceKey: String(sourceKey).trim(),
      removedReason: cleanReason,
      event: 'deleted',
      affectedRevisions: Number(info.changes),
      oldRevisionsReadable: true,
    };
  } finally {
    if (ownCtx) ctx.close();
  }
}

/**
 * Explicitly restore a soft-removed source without overwriting old revisions (A0258).
 */
export function restoreSource(sourceKey, reason, opts = {}) {
  if (!sourceKey || !String(sourceKey).trim()) {
    throw namedError('source_key_required', 'sourceKey 必填', 400);
  }
  if (!reason || !String(reason).trim()) {
    throw namedError('source_restore_reason_required', '恢复源必须提供非空 reason', 400);
  }
  const ownCtx = !opts._ctx;
  const ctx = opts._ctx ?? resolveContext(opts);
  try {
    const rows = ctx.db.prepare(
      "SELECT * FROM source_revision WHERE source_key = ? AND status = 'deleted' ORDER BY revision DESC"
    ).all(String(sourceKey).trim());
    if (rows.length === 0) {
      throw namedError('source_not_deleted', `源未处于已删除状态：${sourceKey}`, 404);
    }
    const latest = rows[0];
    ctx.db.exec('BEGIN IMMEDIATE');
    try {
      ctx.db.prepare("UPDATE source_revision SET status = 'superseded' WHERE source_key = ? AND status = 'deleted'").run(latest.source_key);
      ctx.db.prepare("UPDATE source_revision SET status = 'active', review_reason = ? WHERE id = ?")
        .run(`restored:${String(reason).trim()}`, latest.id);
      ctx.db.exec('COMMIT');
    } catch (err) {
      ctx.db.exec('ROLLBACK');
      throw err;
    }
    return {
      ok: true,
      sourceKey: latest.source_key,
      restoredRevision: latest.revision,
      reason: String(reason).trim(),
      event: 'restored',
    };
  } finally {
    if (ownCtx) ctx.close();
  }
}

/**
 * Query full chronological lineage for a sourceKey (optionally following `previous_source_key`).
 * Missing raw byte snapshots set `bytesVerified: false` and `verificationNote: '链可读、字节未验证'`.
 */
export function listLineage(sourceKey, opts = {}) {
  if (!sourceKey || !String(sourceKey).trim()) {
    throw namedError('source_key_required', 'sourceKey 必填', 400);
  }
  const ownCtx = !opts._ctx;
  const ctx = opts._ctx ?? resolveContext(opts);
  try {
    const { db } = ctx;
    const includeAncestors = opts.includeAncestors !== false;
    const keys = [];
    const seen = new Set();
    let cursor = String(sourceKey).trim();
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      keys.push(cursor);
      if (!includeAncestors) break;
      const ancestor = db.prepare(
        'SELECT previous_source_key FROM source_revision WHERE source_key = ? AND previous_source_key IS NOT NULL ORDER BY revision ASC LIMIT 1'
      ).get(cursor);
      cursor = ancestor?.previous_source_key ?? null;
    }

    const events = [];
    for (const key of keys.reverse()) {
      const rows = db.prepare(
        'SELECT * FROM source_revision WHERE source_key = ? ORDER BY revision ASC, id ASC'
      ).all(key);
      for (const row of rows) {
        const assetRefs = db.prepare(
          'SELECT asset_id, source_key, source_revision, kind, locator, title, revoked_reason, created_at FROM asset_ref WHERE source_key = ? AND source_revision = ? ORDER BY id ASC'
        ).all(row.source_key, row.revision).map((a) => ({
          assetId: a.asset_id,
          sourceKey: a.source_key,
          sourceRevision: a.source_revision,
          kind: a.kind,
          locator: a.locator,
          title: a.title,
          revokedReason: a.revoked_reason ?? null,
          createdAt: a.created_at,
        }));

        const isVirtual = String(row.byte_dir || '').startsWith('virtual://');
        let bytesVerified = false;
        if (isVirtual) {
          bytesVerified = true;
        } else if (row.byte_dir && existsSync(row.byte_dir)) {
          try {
            const diskHash = sha256Hex(readFileSync(row.byte_dir));
            bytesVerified = diskHash === row.content_hash;
          } catch {
            bytesVerified = false;
          }
        }

        const effectiveEvent = row.removed_reason
          ? 'deleted'
          : row.status === 'rejected'
            ? 'rejected'
            : row.status === 'pending_review'
              ? 'pending_review'
              : row.transfer_event;

        const locator = assetRefs[0]?.locator || `rev:${row.revision}#${row.filename}`;
        events.push({
          sourceKey: row.source_key,
          sourceRevision: row.revision,
          previousRevision: row.previous_revision ?? null,
          previousSourceKey: row.previous_source_key ?? null,
          event: effectiveEvent,
          filename: row.filename,
          title: row.title || row.filename,
          contentHash: row.content_hash,
          locator,
          byteDir: row.byte_dir,
          bytesVerified,
          verificationNote: bytesVerified ? '字节已验证' : '链可读、字节未验证',
          status: row.status,
          removedReason: row.removed_reason ?? null,
          reviewReason: row.review_reason ?? null,
          assetRefs,
          createdAt: row.created_at,
        });
      }
    }
    return events;
  } finally {
    if (ownCtx) ctx.close();
  }
}

/**
 * Read immutable raw bytes for a specific `(sourceKey, revision)`.
 * Works even after `softRemoveSource` so old references remain verifiable.
 */
export function readSourceRevisionBytes(sourceKey, revision, opts = {}) {
  const ownCtx = !opts._ctx;
  const ctx = opts._ctx ?? resolveContext(opts);
  try {
    const row = ctx.db.prepare(
      'SELECT * FROM source_revision WHERE source_key = ? AND revision = ?'
    ).get(String(sourceKey), Number(revision));
    if (!row) throw namedError('source_revision_not_found', `未找到源版本：${sourceKey}@r${revision}`, 404);
    if (!row.byte_dir || !existsSync(row.byte_dir)) {
      return {
        sourceKey: row.source_key,
        sourceRevision: row.revision,
        filename: row.filename,
        contentHash: row.content_hash,
        bytes: null,
        bytesVerified: false,
        verificationNote: '链可读、字节未验证',
      };
    }
    const bytes = readFileSync(row.byte_dir);
    const verified = sha256Hex(bytes) === row.content_hash;
    return {
      sourceKey: row.source_key,
      sourceRevision: row.revision,
      filename: row.filename,
      contentHash: row.content_hash,
      bytes,
      bytesVerified: verified,
      verificationNote: verified ? '字节已验证' : '链可读、字节未验证',
    };
  } finally {
    if (ownCtx) ctx.close();
  }
}

/**
 * Active recall query respecting wiki/case scope and excluding deleted/pending/rejected revisions.
 */
export function recallActiveSources(target, { wikiId, caseId, query = '', kinds } = {}) {
  const ctx = resolveContext(target);
  const clauses = ["status = 'active'", 'removed_reason IS NULL'];
  const params = [];
  if (wikiId) {
    clauses.push('wiki_id = ?');
    params.push(String(wikiId));
  }
  if (caseId) {
    clauses.push('case_id = ?');
    params.push(String(caseId));
  }
  const rows = ctx.db.prepare(
    `SELECT * FROM source_revision WHERE ${clauses.join(' AND ')} ORDER BY id DESC`
  ).all(...params);
  const needle = String(query || '').trim().toLowerCase();
  const kindSet = Array.isArray(kinds) && kinds.length > 0 ? new Set(kinds) : null;
  const results = [];
  for (const row of rows) {
    const refs = ctx.db.prepare(
      'SELECT asset_id, kind, locator, title, revoked_reason FROM asset_ref WHERE source_key = ? AND source_revision = ?'
    ).all(row.source_key, row.revision);
    if (kindSet && !refs.some((r) => kindSet.has(r.kind) && !r.revoked_reason)) continue;
    if (needle) {
      const hay = `${row.filename} ${row.title} ${row.source_key}`.toLowerCase();
      if (!hay.includes(needle)) continue;
    }
    results.push(mapRevisionRow(row, {
      assetRefs: refs.filter((r) => !r.revoked_reason).map((r) => ({
        assetId: r.asset_id,
        kind: r.kind,
        locator: r.locator,
        title: r.title,
      })),
    }));
  }
  return results;
}
