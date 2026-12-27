/**
 * Materials ingestion job/step state machine (A1253), CALR public-law store,
 * QA message history, and published-scope reader.
 */
import { FTS_TABLE } from '../upstream/knowledge-store-ref/main/knowledge/retrieval/ftsSchema.shared.js';
import { FROM, materialScope } from '../upstream/knowledge-store-ref/main/knowledge/retrieval/retrievalFilter.shared.js';
import { listChunkPositions } from '../upstream/knowledge-store-ref/main/knowledge/retrieval/textSearch.js';
import { buildFtsQuery } from '../upstream/knowledge-store-ref/main/knowledge/retrieval/textSearch.shared.js';
import { generateId } from '../upstream/knowledge-store-ref/main/utils/id.js';
import { MATERIAL_JOB_ERROR_MAX, MATERIAL_JOB_RECONCILE_CAP, MATERIAL_JOB_STALE_MS } from './materials-db.mjs';
import { commitIndex } from './materials-indexing.mjs';
import { namedError } from './shared.js';

const CALR_LAW_FIELDS = [
  'source', 'country', 'countryName', 'lawId', 'language', 'title', 'titles', 'version',
  'sourceUrl', 'effectiveDate', 'versionDate', 'validThrough', 'amendedDate', 'coverage', 'enabled',
];

const jobById = (ctx, jobId) => ctx.getDb().prepare('SELECT * FROM material_jobs WHERE id = ?').get(String(jobId ?? ''));
const stepsOf = (ctx, jobId) => ctx.getDb().prepare('SELECT * FROM material_job_steps WHERE job_id = ? ORDER BY seq').all(String(jobId ?? ''));

function finalizeJob(ctx, liveJobs, jobId, { status, stage, code, message }) {
  const db = ctx.getDb();
  const nowMs = ctx.clock().getTime();
  const job = jobById(ctx, jobId);
  if (!job) return { status: 'error', jobId, message: 'material job not found' };
  if (job.status === 'failed' || job.status === 'completed' || job.status === 'partial') {
    return { status: 'noop', jobId, jobStatus: job.status };
  }
  const reason = String(message ?? '').slice(0, MATERIAL_JOB_ERROR_MAX);
  db.exec('BEGIN');
  try {
    db.prepare("UPDATE material_jobs SET status=?, stage=?, code=?, message=?, updated_at=? WHERE id=? AND status NOT IN ('failed','completed','partial')")
      .run(status, String(stage ?? job.stage ?? ''), code == null ? null : String(code), reason, nowMs, job.id);
    db.prepare("UPDATE material_job_steps SET status='failed', code=?, message=?, updated_at=? WHERE job_id=? AND status IN ('running','pending')")
      .run(code == null ? null : String(code), reason, nowMs, job.id);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  liveJobs.delete(job.id);
  return { status, jobId: job.id, stage: String(stage ?? job.stage ?? ''), code: code ?? null };
}

function beginMaterialJobOp(ctx, liveJobs, { caseId, kind = 'ingest', steps = ['scan', 'parse', 'recognize', 'publish'] } = {}) {
  ctx.assertOpen();
  if (!caseId || typeof caseId !== 'string') throw namedError('material_job_invalid', 'beginMaterialJob 缺少 caseId', 422);
  const db = ctx.getDb();
  const nowMs = ctx.clock().getTime();
  const id = generateId();
  db.exec('BEGIN');
  try {
    db.prepare("INSERT INTO material_jobs(id,case_id,kind,status,attempt,stage,last_progress_at,created_at,updated_at) VALUES (?,?,?,'running',1,'',?,?,?)")
      .run(id, caseId, kind, nowMs, nowMs, nowMs);
    const ins = db.prepare("INSERT INTO material_job_steps(job_id,name,seq,status,attempt,total,updated_at) VALUES (?,?,?,'pending',1,?,?)");
    (Array.isArray(steps) ? steps : []).forEach((step, i) => {
      const name = typeof step === 'string' ? step : String(step?.name ?? '');
      if (!name) throw namedError('material_job_invalid', 'step 名不能为空', 422);
      ins.run(id, name, i + 1, typeof step === 'object' && Number(step.total) > 0 ? Number(step.total) : 0, nowMs);
    });
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  liveJobs.add(id);
  return { jobId: id, attempt: 1 };
}

function stepProgressOp(ctx, jobId, stepName, counts = {}) {
  ctx.assertOpen();
  const job = jobById(ctx, jobId);
  if (!job || job.status !== 'running') return { status: 'noop', jobId };
  const db = ctx.getDb();
  const nowMs = ctx.clock().getTime();
  db.exec('BEGIN');
  try {
    db.prepare("UPDATE material_jobs SET last_progress_at=?, updated_at=? WHERE id=? AND status='running'").run(nowMs, nowMs, job.id);
    db.prepare(`UPDATE material_job_steps SET progress=COALESCE(?,progress), total=COALESCE(?,total),
      status=CASE WHEN status='pending' THEN 'running' ELSE status END, updated_at=? WHERE job_id=? AND name=?`)
      .run(counts.progress == null ? null : Number(counts.progress), counts.total == null ? null : Number(counts.total), nowMs, job.id, String(stepName ?? ''));
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  return { status: 'ok', jobId: job.id };
}

function reconcileStuckJobsOp(ctx, liveJobs, { now = ctx.clock().getTime(), staleMs = MATERIAL_JOB_STALE_MS, batchCap = MATERIAL_JOB_RECONCILE_CAP } = {}) {
  ctx.assertOpen();
  const db = ctx.getDb();
  const cutoff = now - staleMs;
  const candidates = db.prepare("SELECT id FROM material_jobs WHERE status='running' AND last_progress_at < ? ORDER BY last_progress_at")
    .all(cutoff).map((r) => r.id).filter((id) => !liveJobs.has(id));
  const capped = candidates.length > batchCap;
  let reconciled = 0;
  for (const id of (capped ? candidates.slice(0, batchCap) : candidates)) {
    if (liveJobs.has(id)) continue;
    const upd = db.prepare(`UPDATE material_jobs SET status='interrupted', code=COALESCE(code,'material_job_interrupted'),
      message=COALESCE(message,'上次进程中断；已完成阶段保留，可重试失败段'), updated_at=? WHERE id=? AND status='running' AND last_progress_at < ?`).run(now, id, cutoff);
    if (Number(upd.changes) === 0) continue;
    db.prepare("UPDATE material_job_steps SET status='interrupted', updated_at=? WHERE job_id=? AND status='running'").run(now, id);
    reconciled += 1;
  }
  return { reconciled, capped };
}

function retryFailedStepsOp(ctx, liveJobs, jobId) {
  ctx.assertOpen();
  const job = jobById(ctx, jobId);
  if (!job) throw namedError('material_job_not_found', '找不到材料摄取作业', 404);
  if (job.status === 'running' || liveJobs.has(job.id)) return { status: 'noop', jobId: job.id, jobStatus: job.status, attempt: job.attempt };
  const db = ctx.getDb();
  const nowMs = ctx.clock().getTime();
  const nextAttempt = job.attempt + 1;
  db.exec('BEGIN');
  try {
    db.prepare("UPDATE material_job_steps SET status='pending', attempt=?, code=NULL, message=NULL, updated_at=? WHERE job_id=? AND status <> 'completed'").run(nextAttempt, nowMs, job.id);
    db.prepare("UPDATE material_jobs SET status='queued', attempt=?, stage='', code=NULL, message=NULL, last_progress_at=?, updated_at=? WHERE id=?").run(nextAttempt, nowMs, nowMs, job.id);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  return { status: 'queued', jobId: job.id, attempt: nextAttempt };
}

function completeMaterialJobOp(ctx, liveJobs, jobId, { stage } = {}) {
  ctx.assertOpen();
  const job = jobById(ctx, jobId);
  if (!job) throw namedError('material_job_not_found', '找不到材料摄取作业', 404);
  const steps = stepsOf(ctx, job.id);
  const finished = steps.filter((s) => s.status === 'completed').length;
  if (finished === 0 || steps.some((s) => ['pending', 'running', 'failed', 'interrupted'].includes(s.status))) {
    throw namedError('material_job_not_complete', `作业未完成（完成 ${finished}/${steps.length}），不能标 completed`, 409);
  }
  const nowMs = ctx.clock().getTime();
  ctx.getDb().prepare("UPDATE material_jobs SET status='completed', stage=COALESCE(?,stage), code=NULL, message=NULL, last_progress_at=?, updated_at=? WHERE id=? AND status='running'")
    .run(stage ?? null, nowMs, nowMs, job.id);
  liveJobs.delete(job.id);
  return { status: 'completed', jobId: job.id, steps: steps.length };
}

function materialJobStatusOp(ctx, jobId) {
  ctx.assertOpen();
  const job = jobById(ctx, jobId);
  if (!job) throw namedError('material_job_not_found', '找不到材料摄取作业', 404);
  return {
    id: job.id, caseId: job.caseId, kind: job.kind, status: job.status, attempt: job.attempt,
    stage: job.stage, code: job.code, message: job.message, lastProgressAt: job.last_progress_at,
    createdAt: job.created_at, updatedAt: job.updated_at,
    steps: stepsOf(ctx, job.id).map((s) => ({
      name: s.name, seq: s.seq, status: s.status, attempt: s.attempt,
      code: s.code, message: s.message, progress: s.progress, total: s.total,
    })),
  };
}

export function createMaterialJobsOps(ctx) {
  const liveJobs = new Set();
  return {
    beginMaterialJob: (opts) => beginMaterialJobOp(ctx, liveJobs, opts),
    stepProgress: (jobId, stepName, counts) => stepProgressOp(ctx, jobId, stepName, counts),
    markStepCompleted(jobId, stepName, attempt) {
      ctx.assertOpen();
      const db = ctx.getDb();
      const nowMs = ctx.clock().getTime();
      const upd = db.prepare(`UPDATE material_job_steps SET status='completed', updated_at=?
        WHERE job_id=? AND name=? AND attempt=? AND EXISTS(SELECT 1 FROM material_jobs WHERE id=? AND status='running' AND attempt=?)`)
        .run(nowMs, String(jobId ?? ''), String(stepName ?? ''), Number(attempt), String(jobId ?? ''), Number(attempt));
      if (Number(upd.changes) === 0) return { status: 'noop', jobId, step: String(stepName ?? '') };
      db.prepare('UPDATE material_jobs SET last_progress_at=?, updated_at=? WHERE id=?').run(nowMs, nowMs, String(jobId ?? ''));
      return { status: 'completed', jobId: String(jobId ?? ''), step: String(stepName ?? '') };
    },
    markJobFailed: (jobId, detail = {}) => { ctx.assertOpen(); return finalizeJob(ctx, liveJobs, jobId, { status: 'failed', ...detail }); },
    markJobPartial: (jobId, detail = {}) => { ctx.assertOpen(); return finalizeJob(ctx, liveJobs, jobId, { status: 'partial', ...detail }); },
    markJobFailedOnChainError: (jobId, detail = {}) => {
      ctx.assertOpen();
      return finalizeJob(ctx, liveJobs, jobId, { stage: 'chain', code: 'material_job_chain_error', ...detail, status: 'failed' });
    },
    reconcileStuckJobs: (opts) => reconcileStuckJobsOp(ctx, liveJobs, opts),
    retryFailedSteps: (jobId) => retryFailedStepsOp(ctx, liveJobs, jobId),
    resumeMaterialJob(jobId) {
      ctx.assertOpen();
      const job = jobById(ctx, jobId);
      if (!job) throw namedError('material_job_not_found', '找不到材料摄取作业', 404);
      if (job.status === 'running' && liveJobs.has(job.id)) return { status: 'noop', jobId: job.id, attempt: job.attempt };
      ctx.getDb().prepare("UPDATE material_jobs SET status='running', updated_at=? WHERE id=? AND status='queued'").run(ctx.clock().getTime(), job.id);
      liveJobs.add(job.id);
      return { status: 'running', jobId: job.id, attempt: job.attempt };
    },
    completeMaterialJob: (jobId, opts) => completeMaterialJobOp(ctx, liveJobs, jobId, opts),
    materialJobStatus: (jobId) => materialJobStatusOp(ctx, jobId),
  };
}

function validateCalrImport(input) {
  const { law, articles } = input;
  const valid = (v) => typeof v === 'string' && v.trim() && v.length <= 256;
  const reject = () => { throw namedError('calr_invalid', '公开原文、出处或条款定位无效', 422); };
  const closed = (v, fields) => v && Object.keys(v).every((k) => fields.includes(k));
  if (input.publicAuthorized !== true || !law || !['CALR', 'public'].includes(law.source)
      || ![law.country, law.lawId, law.language, law.version, law.title].every(valid)
      || !/^[A-Z]{2,3}$/.test(law.country) || typeof law.enabled !== 'boolean'
      || !Array.isArray(law.titles) || !law.titles.every(valid) || !Array.isArray(articles) || articles.length > 5000
      || articles.some((a) => !valid(a?.no) || !Number.isSafeInteger(a.dupIndex) || a.dupIndex < 1
        || typeof a.original !== 'string' || typeof a.translation !== 'string' || !Array.isArray(a.paragraphs))) {
    throw namedError('calr_invalid', '仅可导入明确获准的公开法源', 422);
  }
  if (!closed(law, CALR_LAW_FIELDS) || !law.titles.includes(law.title)
      || Object.entries(law).some(([k, v]) => !['titles', 'enabled'].includes(k) && typeof v !== 'string')) reject();
  if (law.sourceUrl) {
    let source;
    try { source = new URL(law.sourceUrl); } catch { reject(); }
    if (!['http:', 'https:'].includes(source.protocol) || source.username || source.password) reject();
  }
  if (!articles.length && !['catalog', 'metadata_only', 'directory'].includes(law.coverage)) reject();
  const seen = new Set();
  for (const a of articles) {
    const num = a.no.normalize('NFKC').replace(/[๐-๙]/g, (c) => String(c.charCodeAt(0) - 0xE50)).trim().replace(/\s+/g, ' ').toLowerCase();
    const pair = JSON.stringify([num, a.dupIndex]);
    if (seen.has(pair) || !closed(a, ['no', 'dupIndex', 'lang', 'heading', 'noLabel', 'original', 'translation', 'paragraphs'])
        || !valid(a.lang) || typeof a.heading !== 'string' || !valid(a.noLabel)
        || a.paragraphs.some((p) => !closed(p, ['no', 'original', 'translation']) || !valid(p.no)
          || typeof p.original !== 'string' || !p.original.trim() || !a.original.includes(p.original) || typeof p.translation !== 'string')) reject();
    seen.add(pair);
  }
}

export async function calrOp(ctx, input, { tenant, signal }) {
  ctx.assertOpen();
  signal?.throwIfAborted();
  const caseId = 'public-calr:' + tenant;
  if (input.action === 'import') {
    validateCalrImport(input);
    const { law, articles } = input;
    const documentId = 'calr:' + Buffer.from(JSON.stringify([caseId, law.source, law.country, law.lawId, law.version, law.language])).toString('base64url');
    const chunks = [{ content: law.title, metadata: { law } }, ...articles.map(({ original, ...fields }) => ({
      content: original || ('原文缺失 · ' + fields.no), metadata: { articleNumber: fields.no, fields, hasOriginal: !!original },
    }))];
    return commitIndex(ctx, {
      documentId, caseId, sourceRevision: generateId(), sourceDocumentId: documentId, title: law.title, sourceType: 'calr', chunks,
      positions: articles.map((a, i) => ({ chunkIndex: i + 1, paragraphIndex: i + 1, anchorText: a.no, contentSource: 'calr' })),
    }, { signal });
  }
  const baseSql = 'SELECT d.id,d.source_revision AS revision,c.chunk_index AS sequence,c.content,c.metadata '
    + "FROM knowledge_documents d JOIN knowledge_chunks c ON c.document_id=d.id AND c.index_version=d.current_index_version "
    + "WHERE d.case_id=? AND c.case_id=d.case_id AND d.source_type='calr' AND d.status='indexed' ";
  if (input.action === 'keywords') {
    if (typeof input.keyword !== 'string' || input.keyword.length > 160 || !/^[A-Z]{2,3}$/.test(input.country)) {
      throw namedError('calr_query_invalid', '需要词和明确法域', 422);
    }
    const expr = buildFtsQuery(input.keyword, { cjkSplit: true });
    if (!expr) return { hits: [] };
    const hits = ctx.getDb().prepare(`SELECT d.id,c.chunk_index AS seq,d.source_revision AS revision FROM ${FTS_TABLE} f
      JOIN knowledge_chunks c ON c.id=f.chunk_id AND c.case_id=f.case_id
      JOIN knowledge_documents d ON d.id=c.document_id AND d.current_index_version=c.index_version
      JOIN knowledge_chunks h ON h.document_id=d.id AND h.index_version=d.current_index_version AND h.chunk_index=0
      WHERE d.source_type='calr' AND d.status='indexed' AND d.case_id=? AND c.case_id=d.case_id
        AND json_extract(h.metadata,'$.law.country')=? AND json_extract(h.metadata,'$.law.enabled')=1 AND ${FTS_TABLE} MATCH ?
      ORDER BY f.rank LIMIT 500`).all(caseId, input.country, expr);
    return { hits };
  }
  if (input.action === 'catalog') {
    const rows = ctx.getDb().prepare(baseSql + 'AND c.chunk_index=0 ORDER BY d.id').all(caseId);
    return { namespace: caseId, laws: rows.map((r) => ({ ...JSON.parse(r.metadata).law, materialId: r.id, materialRevision: r.revision })) };
  }
  if (input.action !== 'read' || typeof input.materialId !== 'string' || typeof input.materialRevision !== 'string') {
    throw namedError('calr_invalid', '缺少法源定位', 422);
  }
  const rows = ctx.getDb().prepare(baseSql + 'AND d.id=? AND d.source_revision=? AND c.chunk_index>0 ORDER BY c.chunk_index')
    .all(caseId, input.materialId, input.materialRevision);
  return { articles: rows.map((r) => { const { fields, hasOriginal } = JSON.parse(r.metadata); return { ...fields, original: hasOriginal ? r.content : '', sequence: r.sequence }; }) };
}

export function qaHistoryOp(ctx, owner, caseId, id, record) {
  const db = ctx.getDb();
  db.exec('CREATE TABLE IF NOT EXISTS knowledge_qa_message(id TEXT PRIMARY KEY, owner TEXT NOT NULL, case_id TEXT NOT NULL, updated INTEGER NOT NULL, attachment TEXT NOT NULL)');
  if (record) {
    const res = db.prepare('INSERT INTO knowledge_qa_message VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET updated=excluded.updated,attachment=excluded.attachment WHERE owner=excluded.owner AND case_id=excluded.case_id')
      .run(id, owner, caseId, Date.now(), JSON.stringify(record));
    if (!res.changes) throw namedError('qa_unavailable', '消息不可用', 404);
    return;
  }
  if (!id) return db.prepare('SELECT id,updated FROM knowledge_qa_message WHERE owner=? AND case_id=? ORDER BY updated DESC').all(owner, caseId);
  const row = db.prepare('SELECT attachment FROM knowledge_qa_message WHERE owner=? AND case_id=? AND id=?').get(owner, caseId, id);
  if (!row) throw namedError('qa_unavailable', '消息不可用', 404);
  return JSON.parse(row.attachment);
}

export async function publishedScopeOp(ctx, { caseId, documentIds, metadataOnly, pin, offset = 0, char = 0 }, hook) {
  ctx.assertOpen();
  const auth = await ctx.options.authorizeSearch({ scope: 'case', caseId }, hook);
  hook.signal?.throwIfAborted();
  if (!auth?.authorizedCaseIds?.includes(caseId)) throw namedError('material_scope_forbidden', '案卷不可用', 403);
  const db = ctx.getDb();
  const documents = db.prepare(`SELECT id,title,status,current_index_version AS indexVersion,source_revision AS revision,
    source_document_id AS sourceDocId,chunk_count AS chunks,
    (SELECT json_extract(c.metadata,'$.profile') FROM knowledge_chunks c WHERE c.document_id=knowledge_documents.id
      AND c.index_version=knowledge_documents.current_index_version AND c.chunk_index=0 AND json_valid(c.metadata) LIMIT 1) AS metadata
    FROM knowledge_documents WHERE case_id=? AND source_type IN ('file','case','document','evidence')
      AND (? IS NULL OR id IN (SELECT value FROM json_each(?))) ORDER BY id`)
    .all(caseId, documentIds ? 1 : null, JSON.stringify(documentIds ?? []));
  for (const doc of documents) { doc.profile = JSON.parse(doc.metadata || '{}'); delete doc.metadata; }
  if (documentIds && documents.length !== documentIds.length) throw namedError('material_unavailable', '选件已变更', 404);
  if (pin && JSON.stringify(documents) !== JSON.stringify(pin)) throw namedError('scope_revision_changed', '材料已换版，请重新固定范围', 409);
  if (metadataOnly) return { documents };
  const { where, params } = materialScope({ scope: 'case', caseId, query: '', filter: { documentIds } });
  const total = db.prepare(`SELECT count(*) AS n ${FROM} WHERE ${where}`).get(...params).n;
  const rows = db.prepare(`SELECT kd.id AS documentId,kd.title,kd.source_revision AS sourceRevision,kd.source_document_id AS sourceDocId,kc.id AS chunkId,kc.chunk_index AS seq,kc.content ${FROM} WHERE ${where} ORDER BY kd.id,kc.chunk_index,kc.id LIMIT 120 OFFSET ?`).iterate(...params, offset);
  const items = [];
  let remaining = 12000;
  for (const row of rows) {
    const text = row.content.slice(char);
    if (items.length && text.length > remaining) break;
    let end = char + Math.min(remaining, text.length);
    if (/[\uD800-\uDBFF]/u.test(row.content[end - 1]) && end < row.content.length) end--;
    items.push({ ...row, content: row.content.slice(char, end), start: char, end });
    if (end < row.content.length) { char = end; break; }
    remaining -= text.length; offset++; char = 0;
    if (!remaining) break;
  }
  const positions = listChunkPositions(db, new Set(items.map((r) => r.chunkId)));
  for (const row of items) row.positions = positions.get(row.chunkId) ?? [];
  return { documents, total, items, offset, char };
}
