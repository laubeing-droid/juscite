/**
 * 搜索反馈回执存储（A0859）——插件私有的六维结构化反馈面。
 * 来源：legal_sidecar（Apache-2.0，见 ../PROVENANCE.md）。单文件 feedback.db。
 *
 * @module @juscite/dsh-knowledge/search-feedback
 */

import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { namedError } from './lib/shared.js';

export const FEEDBACK_LIMITS = Object.freeze({
  outcome: 32, observation: 2000, arrayItems: 20, arrayItem: 500, storeRows: 500,
});
export const RECEIPT_TTL_MS = 30 * 60 * 1000;
const RECEIPT_ID_BYTES = 16;
const ARRAY_FIELDS = ['missing_knowledge', 'missing_sources', 'incorrect_relations', 'budget_failures'];
const codePoints = (s) => Array.from(String(s ?? '')).length;
const feedbackError = (code, msg) => namedError(code, `${code}: ${msg}`);

function purgeExpired(db, now = Date.now()) {
  db.prepare('DELETE FROM feedback WHERE receiptId IN (SELECT id FROM receipt WHERE expiresAt < ?)').run(now);
  db.prepare('DELETE FROM receipt WHERE expiresAt < ?').run(now);
}

function assertPayloadWithinLimits(payload) {
  const outcome = String(payload?.outcome ?? '');
  if (!outcome.trim()) throw feedbackError('feedback_field_out_of_range', 'outcome 必填');
  if (codePoints(outcome) > FEEDBACK_LIMITS.outcome) throw feedbackError('feedback_field_out_of_range', `outcome 超出 ${FEEDBACK_LIMITS.outcome} 字符帽`);
  const observation = String(payload?.observation ?? '');
  if (codePoints(observation) > FEEDBACK_LIMITS.observation) throw feedbackError('feedback_field_out_of_range', `observation 超出 ${FEEDBACK_LIMITS.observation} 字符帽`);
  for (const field of ARRAY_FIELDS) {
    const items = Array.isArray(payload?.[field]) ? payload[field].map(String) : [];
    if (items.length > FEEDBACK_LIMITS.arrayItems) throw feedbackError('feedback_field_out_of_range', `${field} 超出 ${FEEDBACK_LIMITS.arrayItems} 条帽`);
    if (items.some((i) => codePoints(i) > FEEDBACK_LIMITS.arrayItem)) throw feedbackError('feedback_field_out_of_range', `${field} 单条超出 ${FEEDBACK_LIMITS.arrayItem} 字符帽`);
  }
}

function issueReceiptOp(db, wikiId, resultRefs) {
  if (typeof wikiId !== 'string' || !wikiId.trim()) throw feedbackError('feedback_issue_rejected', '回执必须绑定明确 wiki');
  const refs = (Array.isArray(resultRefs) ? resultRefs : []).map((r) => String(r?.path ?? '')).filter(Boolean);
  if (!refs.length) throw feedbackError('feedback_issue_rejected', '无检索结果不签发回执');
  purgeExpired(db);
  const id = randomBytes(RECEIPT_ID_BYTES).toString('hex');
  const issuedAt = Date.now();
  const expiresAt = issuedAt + RECEIPT_TTL_MS;
  const scopeHash = createHash('sha256').update(`${wikiId}\u0000${refs.join('\u0000')}`).digest('hex');
  db.prepare('INSERT INTO receipt (id, wikiId, scopeHash, resultRefs, issuedAt, expiresAt) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, wikiId, scopeHash, JSON.stringify(refs), issuedAt, expiresAt);
  return { receiptId: id, expiresAt };
}

function submitFeedbackOp(db, receiptId, payload) {
  if (typeof receiptId !== 'string' || !receiptId) throw feedbackError('feedback_receipt_not_found', '回执 id 必填');
  const row = db.prepare('SELECT id, wikiId, expiresAt FROM receipt WHERE id = ?').get(receiptId);
  if (!row) throw feedbackError('feedback_receipt_not_found', '回执不存在或已清理');
  if (row.expiresAt < Date.now()) throw feedbackError('feedback_receipt_expired', '回执已过期，请用最新检索结果重新发起反馈');
  if (typeof payload?.wikiId !== 'string' || payload.wikiId !== row.wikiId) throw feedbackError('feedback_wiki_mismatch', '回执与提交库不一致，已拒绝');
  assertPayloadWithinLimits(payload);
  if (db.prepare('SELECT receiptId FROM feedback WHERE receiptId = ?').get(receiptId)) return { ok: false, code: 'feedback_duplicate' };
  if (db.prepare('SELECT COUNT(*) AS n FROM feedback').get().n >= FEEDBACK_LIMITS.storeRows) {
    purgeExpired(db);
    if (db.prepare('SELECT COUNT(*) AS n FROM feedback').get().n >= FEEDBACK_LIMITS.storeRows) {
      throw feedbackError('feedback_store_full', `反馈存已达 ${FEEDBACK_LIMITS.storeRows} 条上限`);
    }
  }
  const arrays = ARRAY_FIELDS.map((f) => JSON.stringify(Array.isArray(payload?.[f]) ? payload[f].map(String) : []));
  const now = Date.now();
  db.prepare('INSERT INTO feedback (receiptId, outcome, observation, missing_knowledge, missing_sources, incorrect_relations, budget_failures, submittedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(receiptId, String(payload.outcome), String(payload?.observation ?? ''), arrays[0], arrays[1], arrays[2], arrays[3], now);
  purgeExpired(db);
  return { ok: true, receiptId, submittedAt: now };
}

export function createSearchFeedbackStore(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, 'feedback.db'));
  db.exec(`CREATE TABLE IF NOT EXISTS receipt (id TEXT PRIMARY KEY, wikiId TEXT NOT NULL, scopeHash TEXT NOT NULL, resultRefs TEXT NOT NULL, issuedAt INTEGER NOT NULL, expiresAt INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS feedback (receiptId TEXT PRIMARY KEY, outcome TEXT NOT NULL, observation TEXT NOT NULL, missing_knowledge TEXT NOT NULL, missing_sources TEXT NOT NULL, incorrect_relations TEXT NOT NULL, budget_failures TEXT NOT NULL, submittedAt INTEGER NOT NULL);`);
  return {
    issueReceipt: (wikiId, resultRefs) => issueReceiptOp(db, wikiId, resultRefs),
    submitFeedback: (receiptId, payload) => submitFeedbackOp(db, receiptId, payload),
    listFeedback: () => { purgeExpired(db); return db.prepare('SELECT * FROM feedback ORDER BY submittedAt DESC').all(); },
    close: () => db.close(),
  };
}
