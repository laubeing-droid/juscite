/**
 * Source-history query, lineage, raw-byte reading, soft-remove/restore,
 * review, asset-ref, and active recall helpers.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { namedError } from './shared.js';

export const VALID_KINDS = new Set(['original', 'extract', 'judgement']);
export const sha256Hex = (buf) => createHash('sha256').update(buf).digest('hex');

export function mapRevisionRow(row, extra = {}) {
  if (!row) return null;
  return {
    id: row.id, sourceKey: row.source_key, sourceRevision: row.revision, revision: row.revision,
    previousRevision: row.previous_revision ?? null, previousSourceKey: row.previous_source_key ?? null,
    wikiId: row.wiki_id, caseId: row.case_id, filename: row.filename, title: row.title || row.filename,
    byteDir: row.byte_dir, contentHash: row.content_hash, event: row.transfer_event, status: row.status,
    reviewReason: row.review_reason ?? null, removedReason: row.removed_reason ?? null, createdAt: row.created_at,
    ...extra,
  };
}

export function reviewSourceRevisionOp(resolveContext, target, { sourceKey, revision, decision, reason = '' } = {}) {
  if (!sourceKey || !revision) throw namedError('source_review_invalid', 'sourceKey 与 revision 必填', 400);
  if (decision !== 'approve' && decision !== 'reject') throw namedError('source_review_decision_invalid', "decision 须为 'approve' 或 'reject'", 400);
  const { db } = resolveContext(target);
  const row = db.prepare('SELECT * FROM source_revision WHERE source_key = ? AND revision = ?').get(sourceKey, Number(revision));
  if (!row) throw namedError('source_revision_not_found', `未找到源版本：${sourceKey}@r${revision}`, 404);
  if (row.status !== 'pending_review') throw namedError('source_review_state_invalid', `当前状态 ${row.status} 不可审核`, 409);
  db.exec('BEGIN IMMEDIATE');
  try {
    if (decision === 'approve') {
      db.prepare("UPDATE source_revision SET status = 'superseded' WHERE source_key = ? AND status = 'active'").run(sourceKey);
      db.prepare("UPDATE source_revision SET status = 'active', review_reason = ? WHERE source_key = ? AND revision = ?").run(String(reason || 'approved'), sourceKey, Number(revision));
    } else {
      db.prepare("UPDATE source_revision SET status = 'rejected', review_reason = ? WHERE source_key = ? AND revision = ?").run(String(reason || 'rejected'), sourceKey, Number(revision));
    }
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }
  return mapRevisionRow(db.prepare('SELECT * FROM source_revision WHERE source_key = ? AND revision = ?').get(sourceKey, Number(revision)));
}

export function linkAssetRefOp(resolveContext, target, { assetId, sourceKey, sourceRevision, kind = 'extract', locator = '', title = '' } = {}) {
  if (!assetId || !sourceKey || !sourceRevision) throw namedError('asset_ref_invalid', 'assetId、sourceKey、sourceRevision 必填', 400);
  if (!VALID_KINDS.has(kind)) throw namedError('asset_kind_invalid', `无效资产类型：${kind}（须为 original|extract|judgement）`, 422);
  const createdAt = new Date().toISOString();
  const info = resolveContext(target).db.prepare(
    'INSERT INTO asset_ref (asset_id, source_key, source_revision, kind, locator, title, revoked_reason, created_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?)',
  ).run(String(assetId), String(sourceKey), Number(sourceRevision), kind, String(locator), String(title), createdAt);
  return {
    id: Number(info.lastInsertRowid), assetId: String(assetId), sourceKey: String(sourceKey),
    sourceRevision: Number(sourceRevision), kind, locator: String(locator), title: String(title), revokedReason: null, createdAt,
  };
}

export function revokeAssetRefOp(resolveContext, target, { assetId, reason } = {}) {
  if (!assetId) throw namedError('asset_id_required', 'assetId 必填', 400);
  if (!reason || !String(reason).trim()) throw namedError('asset_revoke_reason_required', '撤销资产必须填写非空 reason', 400);
  const info = resolveContext(target).db.prepare('UPDATE asset_ref SET revoked_reason = ? WHERE asset_id = ?').run(String(reason).trim(), String(assetId));
  if (Number(info.changes) === 0) throw namedError('asset_ref_not_found', `未找到资产引用：${assetId}`, 404);
  return { ok: true, assetId: String(assetId), reason: String(reason).trim(), historyPreserved: true };
}

export function softRemoveSourceOp(resolveContext, sourceKey, reason, opts = {}) {
  if (!sourceKey || !String(sourceKey).trim()) throw namedError('source_key_required', 'sourceKey 必填', 400);
  if (!reason || !String(reason).trim()) throw namedError('source_remove_reason_required', 'softRemoveSource 必须提供非空 reason', 400);
  const ownCtx = !opts._ctx;
  const ctx = opts._ctx ?? resolveContext(opts);
  try {
    const cleanReason = String(reason).trim();
    const info = ctx.db.prepare("UPDATE source_revision SET removed_reason = ?, status = 'deleted' WHERE source_key = ? AND status != 'rejected'")
      .run(cleanReason, String(sourceKey).trim());
    if (Number(info.changes) === 0) throw namedError('source_not_found', `未找到源：${sourceKey}`, 404);
    return { ok: true, sourceKey: String(sourceKey).trim(), removedReason: cleanReason, event: 'deleted', affectedRevisions: Number(info.changes), oldRevisionsReadable: true };
  } finally { if (ownCtx) ctx.close(); }
}

export function restoreSourceOp(resolveContext, sourceKey, reason, opts = {}) {
  if (!sourceKey || !String(sourceKey).trim()) throw namedError('source_key_required', 'sourceKey 必填', 400);
  if (!reason || !String(reason).trim()) throw namedError('source_restore_reason_required', '恢复源必须提供非空 reason', 400);
  const ownCtx = !opts._ctx;
  const ctx = opts._ctx ?? resolveContext(opts);
  try {
    const rows = ctx.db.prepare("SELECT * FROM source_revision WHERE source_key = ? AND status = 'deleted' ORDER BY revision DESC").all(String(sourceKey).trim());
    if (!rows.length) throw namedError('source_not_deleted', `源未处于已删除状态：${sourceKey}`, 404);
    const latest = rows[0];
    ctx.db.exec('BEGIN IMMEDIATE');
    try {
      ctx.db.prepare("UPDATE source_revision SET status = 'superseded' WHERE source_key = ? AND status = 'deleted'").run(latest.source_key);
      ctx.db.prepare("UPDATE source_revision SET status = 'active', review_reason = ? WHERE id = ?").run(`restored:${String(reason).trim()}`, latest.id);
      ctx.db.exec('COMMIT');
    } catch (err) { ctx.db.exec('ROLLBACK'); throw err; }
    return { ok: true, sourceKey: latest.source_key, restoredRevision: latest.revision, reason: String(reason).trim(), event: 'restored' };
  } finally { if (ownCtx) ctx.close(); }
}

function buildLineageEvent(db, row) {
  const assetRefs = db.prepare(
    'SELECT asset_id, source_key, source_revision, kind, locator, title, revoked_reason, created_at FROM asset_ref WHERE source_key = ? AND source_revision = ? ORDER BY id ASC',
  ).all(row.source_key, row.revision).map((a) => ({
    assetId: a.asset_id, sourceKey: a.source_key, sourceRevision: a.source_revision, kind: a.kind,
    locator: a.locator, title: a.title, revokedReason: a.revoked_reason ?? null, createdAt: a.created_at,
  }));
  const isVirtual = String(row.byte_dir || '').startsWith('virtual://');
  let bytesVerified = isVirtual;
  if (!isVirtual && row.byte_dir && existsSync(row.byte_dir)) {
    try { bytesVerified = sha256Hex(readFileSync(row.byte_dir)) === row.content_hash; } catch { bytesVerified = false; }
  }
  const event = row.removed_reason ? 'deleted' : row.status === 'rejected' ? 'rejected' : row.status === 'pending_review' ? 'pending_review' : row.transfer_event;
  return {
    sourceKey: row.source_key, sourceRevision: row.revision, previousRevision: row.previous_revision ?? null,
    previousSourceKey: row.previous_source_key ?? null, event, filename: row.filename, title: row.title || row.filename,
    contentHash: row.content_hash, locator: assetRefs[0]?.locator || `rev:${row.revision}#${row.filename}`,
    byteDir: row.byte_dir, bytesVerified, verificationNote: bytesVerified ? '字节已验证' : '链可读、字节未验证',
    status: row.status, removedReason: row.removed_reason ?? null, reviewReason: row.review_reason ?? null, assetRefs, createdAt: row.created_at,
  };
}

export function listLineageOp(resolveContext, sourceKey, opts = {}) {
  if (!sourceKey || !String(sourceKey).trim()) throw namedError('source_key_required', 'sourceKey 必填', 400);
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
      cursor = db.prepare('SELECT previous_source_key FROM source_revision WHERE source_key = ? AND previous_source_key IS NOT NULL ORDER BY revision ASC LIMIT 1').get(cursor)?.previous_source_key ?? null;
    }
    const events = [];
    for (const key of keys.reverse()) {
      for (const row of db.prepare('SELECT * FROM source_revision WHERE source_key = ? ORDER BY revision ASC, id ASC').all(key)) {
        events.push(buildLineageEvent(db, row));
      }
    }
    return events;
  } finally { if (ownCtx) ctx.close(); }
}

export function readSourceRevisionBytesOp(resolveContext, sourceKey, revision, opts = {}) {
  const ownCtx = !opts._ctx;
  const ctx = opts._ctx ?? resolveContext(opts);
  try {
    const row = ctx.db.prepare('SELECT * FROM source_revision WHERE source_key = ? AND revision = ?').get(String(sourceKey), Number(revision));
    if (!row) throw namedError('source_revision_not_found', `未找到源版本：${sourceKey}@r${revision}`, 404);
    if (!row.byte_dir || !existsSync(row.byte_dir)) {
      return { sourceKey: row.source_key, sourceRevision: row.revision, filename: row.filename, contentHash: row.content_hash, bytes: null, bytesVerified: false, verificationNote: '链可读、字节未验证' };
    }
    const bytes = readFileSync(row.byte_dir);
    const verified = sha256Hex(bytes) === row.content_hash;
    return { sourceKey: row.source_key, sourceRevision: row.revision, filename: row.filename, contentHash: row.content_hash, bytes, bytesVerified: verified, verificationNote: verified ? '字节已验证' : '链可读、字节未验证' };
  } finally { if (ownCtx) ctx.close(); }
}

export function recallActiveSourcesOp(resolveContext, target, { wikiId, caseId, query = '', kinds } = {}) {
  const ctx = resolveContext(target);
  const clauses = ["status = 'active'", 'removed_reason IS NULL'];
  const params = [];
  if (wikiId) { clauses.push('wiki_id = ?'); params.push(String(wikiId)); }
  if (caseId) { clauses.push('case_id = ?'); params.push(String(caseId)); }
  const rows = ctx.db.prepare(`SELECT * FROM source_revision WHERE ${clauses.join(' AND ')} ORDER BY id DESC`).all(...params);
  const needle = String(query || '').trim().toLowerCase();
  const kindSet = Array.isArray(kinds) && kinds.length ? new Set(kinds) : null;
  const results = [];
  for (const row of rows) {
    const refs = ctx.db.prepare('SELECT asset_id, kind, locator, title, revoked_reason FROM asset_ref WHERE source_key = ? AND source_revision = ?').all(row.source_key, row.revision);
    if (kindSet && !refs.some((r) => kindSet.has(r.kind) && !r.revoked_reason)) continue;
    if (needle && !`${row.filename} ${row.title} ${row.source_key}`.toLowerCase().includes(needle)) continue;
    results.push(mapRevisionRow(row, {
      assetRefs: refs.filter((r) => !r.revoked_reason).map((r) => ({ assetId: r.asset_id, kind: r.kind, locator: r.locator, title: r.title })),
    }));
  }
  return results;
}
