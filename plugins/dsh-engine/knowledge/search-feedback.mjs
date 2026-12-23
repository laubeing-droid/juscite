/**
 * 搜索反馈回执存储（A0859）——插件私有的六维结构化反馈面。
 *
 * 来源声明（Apache-2.0；来源登记见 ../PROVENANCE.md）：
 *   来源仓库 legal_sidecar（20261206 克隆快照）。原文件 src/legal_sidecar/knowledge_feedback.py
 *   record_structured_feedback（:118–179：六维 outcome/observation/missing_knowledge/
 *   missing_sources/incorrect_relations/budget_failures 结构化反馈蓝本）与
 *   src/legal_sidecar/golden_cli.py feedback 解析与分派（:219–237/1017–1050）。
 *   改了什么：按本包固定决定改为搜索时显式签发有界可过期 opaque 回执——只存库/
 *   会话作用域指纹、检索标识与有序结果引用（仅页 path，不存 query/正文），
 *   存储收敛为本插件 dataDir 下单文件 feedback.db（node:sqlite，非第二正文库）；
 *   反馈只供用户查看与人审，不自动改检索排序。
 *
 * @module @juscite/dsh-knowledge/search-feedback
 */

import { randomBytes, createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** 字段长度帽（施工单钉定）：outcome 32 / observation 2000 / 数组各 20 条每条 500。 */
export const FEEDBACK_LIMITS = Object.freeze({
  outcome: 32,
  observation: 2000,
  arrayItems: 20,
  arrayItem: 500,
  storeRows: 500,
});

/** 回执有效期（毫秒）：30 分钟。 */
export const RECEIPT_TTL_MS = 30 * 60 * 1000;

const RECEIPT_ID_BYTES = 16; // 128 位随机 id

/** 具名反馈错误（fail-closed，不静默降级）。 */
function feedbackError(code, message) {
  const error = new Error(`${code}: ${message}`);
  error.code = code;
  return error;
}

const codePoints = (s) => Array.from(String(s ?? '')).length;

/**
 * 建立插件私有反馈存储（knowledge 插件 dataDir 下 feedback.db 单文件）。
 * @param {string} dataDir 插件资料目录（与知识索引数据同目录、独立文件）。
 */
export function createSearchFeedbackStore(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, 'feedback.db'));
  db.exec(`
    CREATE TABLE IF NOT EXISTS receipt (
      id TEXT PRIMARY KEY,
      wikiId TEXT NOT NULL,
      scopeHash TEXT NOT NULL,
      resultRefs TEXT NOT NULL,
      issuedAt INTEGER NOT NULL,
      expiresAt INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS feedback (
      receiptId TEXT PRIMARY KEY,
      outcome TEXT NOT NULL,
      observation TEXT NOT NULL,
      missing_knowledge TEXT NOT NULL,
      missing_sources TEXT NOT NULL,
      incorrect_relations TEXT NOT NULL,
      budget_failures TEXT NOT NULL,
      submittedAt INTEGER NOT NULL
    );
  `);

  /** 惰性清理过期回执（连带其反馈行）。 */
  const purgeExpired = (now = Date.now()) => {
    db.prepare('DELETE FROM feedback WHERE receiptId IN (SELECT id FROM receipt WHERE expiresAt < ?)').run(now);
    db.prepare('DELETE FROM receipt WHERE expiresAt < ?').run(now);
  };

  /**
   * 签发搜索回执：128 位随机 id、有效期 30 分钟。
   * 只存作用域指纹与有序结果引用（仅页 path），不存 query/正文。
   * 无结果不签发；wikiId 空缺不签发。
   * @returns {{receiptId: string, expiresAt: number}}
   */
  function issueReceipt(wikiId, resultRefs) {
    if (typeof wikiId !== 'string' || wikiId.trim() === '') {
      throw feedbackError('feedback_issue_rejected', '回执必须绑定明确 wiki');
    }
    const refs = (Array.isArray(resultRefs) ? resultRefs : [])
      .map((r) => String(r?.path ?? ''))
      .filter((p) => p !== '');
    if (refs.length === 0) {
      throw feedbackError('feedback_issue_rejected', '无检索结果不签发回执');
    }
    purgeExpired();
    const id = randomBytes(RECEIPT_ID_BYTES).toString('hex');
    const issuedAt = Date.now();
    const expiresAt = issuedAt + RECEIPT_TTL_MS;
    const scopeHash = createHash('sha256').update(`${wikiId}\u0000${refs.join('\u0000')}`).digest('hex');
    db.prepare(
      'INSERT INTO receipt (id, wikiId, scopeHash, resultRefs, issuedAt, expiresAt) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(id, wikiId, scopeHash, JSON.stringify(refs), issuedAt, expiresAt);
    return { receiptId: id, expiresAt };
  }

  /** 字段帽校验（超帽具名抛，不截断不补造）。 */
  const assertPayloadWithinLimits = (payload) => {
    const outcome = String(payload?.outcome ?? '');
    if (outcome.trim() === '') throw feedbackError('feedback_field_out_of_range', 'outcome 必填');
    if (codePoints(outcome) > FEEDBACK_LIMITS.outcome) {
      throw feedbackError('feedback_field_out_of_range', `outcome 超出 ${FEEDBACK_LIMITS.outcome} 字符帽`);
    }
    const observation = String(payload?.observation ?? '');
    if (codePoints(observation) > FEEDBACK_LIMITS.observation) {
      throw feedbackError('feedback_field_out_of_range', `observation 超出 ${FEEDBACK_LIMITS.observation} 字符帽`);
    }
    for (const field of ['missing_knowledge', 'missing_sources', 'incorrect_relations', 'budget_failures']) {
      const items = Array.isArray(payload?.[field]) ? payload[field].map(String) : [];
      if (items.length > FEEDBACK_LIMITS.arrayItems) {
        throw feedbackError('feedback_field_out_of_range', `${field} 超出 ${FEEDBACK_LIMITS.arrayItems} 条帽`);
      }
      if (items.some((item) => codePoints(item) > FEEDBACK_LIMITS.arrayItem)) {
        throw feedbackError('feedback_field_out_of_range', `${field} 单条超出 ${FEEDBACK_LIMITS.arrayItem} 字符帽`);
      }
    }
  };

  /**
   * 提交六维反馈：校验回执存在、未过期、wiki 一致、字段在帽内。
   * 重复提交返回 {ok:false, code:'feedback_duplicate'}，不重复落库。
   * @param {string} receiptId 回执 id（issueReceipt 返回）。
   * @param {{wikiId: string, outcome: string, observation?: string, missing_knowledge?: string[], missing_sources?: string[], incorrect_relations?: string[], budget_failures?: string[]}} payload
   */
  function submitFeedback(receiptId, payload) {
    if (typeof receiptId !== 'string' || receiptId === '') {
      throw feedbackError('feedback_receipt_not_found', '回执 id 必填');
    }
    const row = db.prepare('SELECT id, wikiId, expiresAt FROM receipt WHERE id = ?').get(receiptId);
    if (!row) throw feedbackError('feedback_receipt_not_found', '回执不存在或已清理');
    if (row.expiresAt < Date.now()) throw feedbackError('feedback_receipt_expired', '回执已过期，请用最新检索结果重新发起反馈');
    if (typeof payload?.wikiId !== 'string' || payload.wikiId !== row.wikiId) {
      throw feedbackError('feedback_wiki_mismatch', '回执与提交库不一致，已拒绝');
    }
    assertPayloadWithinLimits(payload);
    const existing = db.prepare('SELECT receiptId FROM feedback WHERE receiptId = ?').get(receiptId);
    if (existing) return { ok: false, code: 'feedback_duplicate' };
    const rowCount = db.prepare('SELECT COUNT(*) AS n FROM feedback').get().n;
    if (rowCount >= FEEDBACK_LIMITS.storeRows) {
      purgeExpired();
      const after = db.prepare('SELECT COUNT(*) AS n FROM feedback').get().n;
      if (after >= FEEDBACK_LIMITS.storeRows) {
        throw feedbackError('feedback_store_full', `反馈存已达 ${FEEDBACK_LIMITS.storeRows} 条上限`);
      }
    }
    const arrays = ['missing_knowledge', 'missing_sources', 'incorrect_relations', 'budget_failures']
      .map((field) => JSON.stringify(Array.isArray(payload?.[field]) ? payload[field].map(String) : []));
    db.prepare(
      'INSERT INTO feedback (receiptId, outcome, observation, missing_knowledge, missing_sources, incorrect_relations, budget_failures, submittedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(receiptId, String(payload.outcome), String(payload?.observation ?? ''),
      arrays[0], arrays[1], arrays[2], arrays[3], Date.now());
    purgeExpired();
    return { ok: true, receiptId, submittedAt: Date.now() };
  }

  /** 只读查看面（用户/人审消费；只列本插件私有库内容）。 */
  function listFeedback() {
    purgeExpired();
    return db.prepare('SELECT * FROM feedback ORDER BY submittedAt DESC').all();
  }

  /** 探针/退役柄：关闭底层连接（幂等）。 */
  function close() {
    db.close();
  }

  return { issueReceipt, submitFeedback, listFeedback, close };
}
