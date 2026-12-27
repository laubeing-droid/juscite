/**
 * Materials encoding (BGE-M3 ONNX), chunk/FTS staging, vector generation publish (CAS),
 * vector rebuild, and service status.
 */
import { access } from 'node:fs/promises';
import { FTS_TABLE } from '../upstream/knowledge-store-ref/main/knowledge/retrieval/ftsSchema.shared.js';
import { segmentCjkForFts } from '../upstream/knowledge-store-ref/main/knowledge/retrieval/textSearch.shared.js';
import { generateId } from '../upstream/knowledge-store-ref/main/utils/id.js';
import { buildVectorUpsertItem } from '../upstream/knowledge-store-ref/main/indexing/sparseEmbedding.shared.js';
import { createLanceDBAdapter } from '../upstream/knowledge-store-ref/main/vectorStore/lancedb.js';
import { buildEmbeddingBatches, buildModelIdentity } from '../upstream/review-graph-ref/retrieval-delta.mjs';
import {
  beforeMaterialAbort,
  ENCODE_MAX_TEXTS,
  ENCODE_MAX_TOKENS,
  MATERIAL_DIMENSIONS,
  MATERIAL_MODEL_ID,
  MATERIAL_MODEL_REGISTRATION_ID,
  materialSignal,
} from './materials-db.mjs';
import { namedError } from './shared.js';

export const modelIdentity = () => buildModelIdentity({ modelId: MATERIAL_MODEL_ID, dimensions: MATERIAL_DIMENSIONS, pooling: 'cls' });

function validateEncodeArgs(texts, kind) {
  if (!Array.isArray(texts) || texts.length < 1 || texts.length > ENCODE_MAX_TEXTS) {
    throw namedError('embedding_texts_out_of_range', `texts 需要 1..${ENCODE_MAX_TEXTS} 条，收到 ${Array.isArray(texts) ? texts.length : typeof texts}`, 422);
  }
  for (const text of texts) {
    if (typeof text !== 'string' || text.length === 0) {
      throw namedError('embedding_texts_invalid', 'texts 每条必须是非空字符串', 422);
    }
  }
  if (!['dense', 'sparse', 'both'].includes(kind)) {
    throw namedError('embedding_kind_invalid', `kind 必须是 dense|sparse|both，收到 ${kind}`, 422);
  }
}

async function runEncodeWork(ctx, texts, kind, hook, startedAt) {
  hook.signal?.throwIfAborted();
  const tokenize = await ctx.getTokenizer();
  const tokenized = [];
  for (const text of texts) {
    hook.signal?.throwIfAborted();
    const out = await tokenize(text, ENCODE_MAX_TOKENS + 1);
    const inputIds = Array.from(out.inputIds, Number);
    if (inputIds.length > ENCODE_MAX_TOKENS) {
      throw namedError('embedding_input_too_long', `输入超过 ${ENCODE_MAX_TOKENS} token（实测 ${inputIds.length}），要求 chunker 重切`, 422);
    }
    tokenized.push({ inputIds, attentionMask: Array.from(out.attentionMask, Number) });
  }
  const rows = [];
  for (const batch of buildEmbeddingBatches(tokenized, ENCODE_MAX_TEXTS)) {
    for (const item of batch) {
      hook.signal?.throwIfAborted();
      const output = await ctx.encoder({
        modelId: MATERIAL_MODEL_REGISTRATION_ID, inputIds: item.inputIds,
        attentionMask: item.attentionMask, specialIds: [0, 2, 1, 3, 250001], kind,
      }, hook);
      hook.signal?.throwIfAborted();
      const row = { tokenCount: item.inputIds.length };
      if (kind === 'dense' || kind === 'both') row.dense = output.dense;
      if (kind === 'sparse' || kind === 'both') {
        row.sparseIndices = output.indices ?? [];
        row.sparseValues = output.values ?? [];
      }
      rows.push(row);
    }
  }
  return { modelId: MATERIAL_MODEL_ID, dimensions: MATERIAL_DIMENSIONS, rows, durationMs: ctx.clock().getTime() - startedAt };
}

export function encodeTexts(ctx, { texts, kind = 'both' } = {}, hook = {}) {
  ctx.assertOpen();
  validateEncodeArgs(texts, kind);
  const resolvedHook = { signal: materialSignal(hook) };
  const startedAt = ctx.clock().getTime();
  return beforeMaterialAbort(ctx.queue.run(() => runEncodeWork(ctx, texts, kind, resolvedHook, startedAt)), resolvedHook.signal);
}

function stageChunks(db, { documentId, caseId, indexVersion, chunks, positions, nowMs }) {
  const insertChunk = db.prepare(`INSERT INTO knowledge_chunks
    (id,document_id,case_id,index_version,chunk_index,content,chunk_type,parent_chunk_id,
     is_parent,prev_chunk_id,next_chunk_id,token_count,metadata,created_at,heading_path,article_number,char_start)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insertPosition = db.prepare(`INSERT INTO knowledge_chunk_positions
    (id,chunk_id,document_id,index_version,locator_type,page_number,paragraph_index,
     line_start,line_end,sheet_name,cell_range,anchor_text,preview_text,bbox,content_source,
     processing_mode,degradation_reason,capability_summary,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insertFts = db.prepare(`INSERT INTO ${FTS_TABLE}(chunk_id,case_id,document_id,content) VALUES (?,?,?,?)`);
  const stagedIds = [];
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    const chunkId = c.id ?? generateId();
    stagedIds.push(chunkId);
    const md = c.metadata ?? {};
    const article = md.articleNumber ?? md.articleId ?? md.clauseNumber;
    insertChunk.run(chunkId, documentId, caseId, indexVersion, c.chunkIndex ?? i, c.content,
      c.chunkType ?? 'general', c.parentChunkId ?? null, c.isParent ? 1 : 0, c.prevChunkId ?? null,
      c.nextChunkId ?? null, c.tokenCount ?? null, c.metadata ? JSON.stringify(c.metadata) : null, nowMs,
      Array.isArray(md.headingPath) ? JSON.stringify(md.headingPath) : null,
      typeof article === 'string' ? article : null, md.charStart ?? null);
    for (const p of (positions ?? []).filter((pos) => pos.chunkIndex === i || pos.chunkId === chunkId)) {
      insertPosition.run(p.id ?? generateId(), chunkId, documentId, indexVersion, p.locatorType ?? 'text',
        p.pageNumber ?? null, p.paragraphIndex ?? null, p.lineStart ?? null, p.lineEnd ?? null,
        p.sheetName ?? null, p.cellRange ?? null, p.anchorText ?? null, p.previewText ?? null,
        p.bbox ? JSON.stringify(p.bbox) : null, p.contentSource ?? null, p.processingMode ?? null,
        p.degradationReason ?? null, p.capabilitySummary ?? null, nowMs);
    }
    insertFts.run(chunkId, caseId, documentId, segmentCjkForFts(c.content ?? ''));
  }
  return stagedIds;
}

function deleteDocumentVersion(db, { documentId, indexVersion }) {
  const chunkIds = db.prepare('SELECT id FROM knowledge_chunks WHERE document_id = ? AND index_version = ?')
    .all(documentId, indexVersion).map((r) => r.id);
  if (!chunkIds.length) return 0;
  const ph = chunkIds.map(() => '?').join(',');
  db.prepare(`DELETE FROM knowledge_chunk_positions WHERE chunk_id IN (${ph})`).run(...chunkIds);
  db.prepare(`DELETE FROM ${FTS_TABLE} WHERE chunk_id IN (${ph})`).run(...chunkIds);
  db.prepare(`DELETE FROM knowledge_chunks WHERE id IN (${ph})`).run(...chunkIds);
  return chunkIds.length;
}

function ensureActiveGeneration(ctx, caseId) {
  const active = ctx.readActiveGeneration(caseId);
  if (active) return { generation: active, rootPath: ctx.resolveVectorRoot(caseId, active), existed: true };
  const generation = generateId();
  const rootPath = ctx.resolveVectorRoot(caseId, generation);
  ctx.getDb().prepare(`INSERT INTO material_vector_generations(case_id,generation,model_id,dimensions,root_path,status,created_at)
    VALUES (?,?,?,?,?,?,?)`).run(caseId, generation, modelIdentity(), MATERIAL_DIMENSIONS, rootPath, 'building', ctx.clock().toISOString());
  return { generation, rootPath, existed: false };
}

async function writeVectors(ctx, { caseId, generation, chunks, hook }) {
  if (!chunks.length) return 'empty';
  let rows = [];
  try {
    for (const batch of buildEmbeddingBatches(chunks, ENCODE_MAX_TEXTS)) {
      const output = await encodeTexts(ctx, { texts: batch.map((c) => c.content), kind: 'both' }, hook);
      rows.push(...output.rows);
    }
  } catch (error) {
    if (error?.code === 'embedding_unavailable' || error?.code === 'embedding_model_not_configured') return 'unavailable';
    throw error;
  }
  const adapter = createLanceDBAdapter();
  await adapter.initialize(caseId, ctx.resolveVectorRoot(caseId, generation), String(generation));
  const items = chunks.map((chunk, i) => buildVectorUpsertItem(chunk.id, rows[i].dense, {
    available: true, sparseValues: rows[i].sparseValues ?? [], sparseIndices: rows[i].sparseIndices ?? [],
  }, { documentId: chunk.documentId ?? null, caseId }));
  for (const batch of buildEmbeddingBatches(items, 32)) await adapter.batchUpsert(batch);
  return 'ready';
}

function stageDocumentTransaction(db, { params, documentId, caseId, indexVersion, chunks, positions, nowMs }) {
  db.exec('BEGIN');
  try {
    const existing = db.prepare('SELECT id,case_id,current_index_version,status,source_revision FROM knowledge_documents WHERE id = ?').get(documentId);
    if (existing && (existing.case_id !== caseId || existing.current_index_version === indexVersion)) {
      throw namedError('material_revision_conflict', '案卷或索引版本冲突', 409);
    }
    if (!existing) {
      db.prepare(`INSERT INTO knowledge_documents
        (id,case_id,title,source_type,status,current_index_version,chunk_count,created_at,updated_at,source_document_id,source_revision)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
        documentId, caseId, params.title ?? documentId, params.sourceType ?? 'file', 'pending', null, 0,
        nowMs, nowMs, params.sourceDocumentId ?? '', params.sourceRevision ?? '',
      );
    }
    const row = db.prepare('SELECT current_index_version,status FROM knowledge_documents WHERE id = ?').get(documentId);
    if (db.prepare('SELECT id FROM knowledge_chunks WHERE document_id=? AND index_version=? LIMIT 1').get(documentId, indexVersion)) {
      throw namedError('material_revision_conflict', '暂存索引版本已存在，请以新版本重试', 409);
    }
    stageChunks(db, { documentId, caseId, indexVersion, chunks, positions, nowMs });
    db.exec('COMMIT');
    return {
      previousIndexVersion: row?.current_index_version ?? null,
      previousSourceRevision: existing?.source_revision ?? params.sourceRevision ?? '',
      existingStatus: row?.status ?? 'pending',
    };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function commitCasTransaction(ctx, db, { documentId, caseId, indexVersion, chunkCount, sourceRevision, canonicalRevision, nowMs, previousSourceRevision, previousIndexVersion, vectorGeneration, vectorsStatus }) {
  db.exec('BEGIN');
  try {
    const res = db.prepare(`UPDATE knowledge_documents
      SET current_index_version = ?, status = 'indexed', chunk_count = ?, source_revision = ?, indexed_at = ?, updated_at = ?
      WHERE id = ? AND source_revision = ? AND current_index_version IS ?`)
      .run(indexVersion, chunkCount, sourceRevision ?? canonicalRevision ?? '', nowMs, ctx.clock().getTime(), documentId, previousSourceRevision, previousIndexVersion);
    if (Number(res.changes) === 0) throw namedError('material_revision_conflict', '文档版本并发变更，CAS 不发布', 409);
    if (ctx.readActiveGeneration(caseId) !== (vectorGeneration.existed ? vectorGeneration.generation : null)) {
      throw namedError('material_revision_conflict', '向量代次并发变更，CAS 不发布', 409);
    }
    if (!vectorGeneration.existed || vectorsStatus === 'ready') {
      db.prepare('UPDATE material_vector_generations SET status=? WHERE case_id=? AND generation=?')
        .run(vectorsStatus === 'unavailable' ? 'degraded' : 'ready', caseId, vectorGeneration.generation);
    }
    if (!vectorGeneration.existed) {
      db.prepare('INSERT INTO material_active_vectors(case_id,generation) VALUES (?,?)').run(caseId, vectorGeneration.generation);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export async function commitIndex(ctx, params = {}, hook = {}) {
  ctx.assertOpen();
  const { documentId, caseId, sourceDocumentId, sourceRevision } = params;
  if (!documentId) throw namedError('materials_commit_invalid', 'commitIndex 缺少 documentId', 422);
  if (!caseId) throw namedError('materials_commit_invalid', 'commitIndex 缺少 caseId', 422);
  const indexVersion = params.indexVersion ?? generateId();
  const chunks = (params.chunks ?? []).map((c) => ({ ...c, id: c.id ?? generateId() }));
  const db = ctx.getDb();
  const nowMs = ctx.clock().getTime();
  hook.signal?.throwIfAborted();
  const prev = stageDocumentTransaction(db, { params, documentId, caseId, indexVersion, chunks, positions: params.positions ?? [], nowMs });
  const vectorGeneration = ensureActiveGeneration(ctx, caseId);
  let vectorsStatus;
  try {
    vectorsStatus = params.sourceType === 'calr' ? 'unavailable' : await writeVectors(ctx, { caseId, generation: vectorGeneration.generation, chunks, hook });
  } catch (error) {
    console.warn('[materials] 向量写入失败（不发布指针，旧版本保留）：', error instanceof Error ? error.message : String(error));
    throw error;
  }
  hook.signal?.throwIfAborted();
  const canonicalRevision = await (hook.readRevision ?? ctx.resolveSourceRevision)(sourceDocumentId, sourceRevision);
  hook.signal?.throwIfAborted();
  if (sourceRevision !== undefined && canonicalRevision !== sourceRevision) {
    throw namedError('material_revision_conflict', `来源版本已变更（期望 ${sourceRevision}，当前 ${canonicalRevision}），不发布`, 409);
  }
  commitCasTransaction(ctx, db, {
    documentId, caseId, indexVersion, chunkCount: chunks.length, sourceRevision, canonicalRevision,
    nowMs, previousSourceRevision: prev.previousSourceRevision, previousIndexVersion: prev.previousIndexVersion, vectorGeneration, vectorsStatus,
  });
  if (prev.previousIndexVersion && prev.previousIndexVersion !== indexVersion) {
    try { deleteDocumentVersion(db, { documentId, indexVersion: prev.previousIndexVersion }); }
    catch (error) { console.warn('[materials] 旧版本派生行清理失败（下次提交兜底）：', error instanceof Error ? error.message : String(error)); }
  }
  return { documentId, indexVersion, indexedChunks: chunks.length, vectorsStatus, vectorGeneration: vectorGeneration.generation, previousStatus: prev.existingStatus };
}

export async function rebuildVectors(ctx, caseId, hook = {}) {
  ctx.assertOpen();
  const db = ctx.getDb();
  const chunks = db.prepare(`SELECT kc.id, kc.document_id, kc.content, kc.index_version
    FROM knowledge_chunks kc INNER JOIN knowledge_documents kd ON kd.id = kc.document_id
    WHERE kc.case_id = ? AND kc.index_version = kd.current_index_version`).all(caseId);
  const generation = generateId();
  const rootPath = ctx.resolveVectorRoot(caseId, generation);
  db.prepare(`INSERT INTO material_vector_generations(case_id,generation,model_id,dimensions,root_path,status,created_at)
    VALUES (?,?,?,?,?,?,?)`).run(caseId, generation, modelIdentity(), MATERIAL_DIMENSIONS, rootPath, 'building', ctx.clock().toISOString());
  const vectorsStatus = await writeVectors(ctx, {
    caseId, generation, chunks: chunks.map((c) => ({ id: c.id, content: c.content, documentId: c.document_id })), hook,
  });
  hook.signal?.throwIfAborted();
  db.exec('BEGIN');
  try {
    db.prepare(`INSERT INTO material_vector_generations(case_id,generation,model_id,dimensions,root_path,status,created_at)
      VALUES (?,?,?,?,?,?,?) ON CONFLICT(case_id,generation) DO UPDATE SET status=excluded.status`)
      .run(caseId, generation, modelIdentity(), MATERIAL_DIMENSIONS, rootPath, vectorsStatus === 'unavailable' ? 'degraded' : 'ready', ctx.clock().toISOString());
    db.prepare('INSERT INTO material_active_vectors(case_id,generation) VALUES (?,?) ON CONFLICT(case_id) DO UPDATE SET generation=excluded.generation')
      .run(caseId, generation);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  return { caseId, generation, rootPath, vectorsStatus, rebuiltChunks: chunks.length };
}

export async function buildStatus(ctx, caseId, owner) {
  ctx.assertOpen();
  const db = ctx.getDb();
  const readyPaths = [];
  const unavailablePaths = [];
  let reason;
  if (ctx.modelOnnxPath) {
    try { await access(ctx.modelOnnxPath); readyPaths.push(ctx.modelOnnxPath); }
    catch { unavailablePaths.push('materialEmbedding.modelDir/model.onnx'); reason = 'embedding_model_missing'; }
  } else {
    unavailablePaths.push('materialEmbedding.modelDir');
    reason = 'embedding_model_not_configured';
  }
  const documentsRow = caseId
    ? db.prepare("SELECT COUNT(*) AS n FROM knowledge_documents WHERE case_id = ? AND status = 'indexed'").get(caseId)
    : db.prepare("SELECT COUNT(*) AS n FROM knowledge_documents WHERE status = 'indexed'").get();
  const chunksRow = caseId
    ? db.prepare('SELECT COUNT(*) AS n FROM knowledge_chunks kc INNER JOIN knowledge_documents kd ON kd.id = kc.document_id WHERE kc.case_id = ? AND kc.index_version = kd.current_index_version').get(caseId)
    : db.prepare('SELECT COUNT(*) AS n FROM knowledge_chunks kc INNER JOIN knowledge_documents kd ON kd.id = kc.document_id WHERE kc.index_version = kd.current_index_version').get();
  return {
    ...(caseId && owner ? {
      derived: {
        overview: db.prepare('SELECT COUNT(*) nodes,COUNT(DISTINCT tree_version) trees FROM raptor_nodes WHERE case_id=? AND owner=?').get(caseId, owner),
        graph: db.prepare('SELECT COUNT(*) chunks,COUNT(DISTINCT graph_version) graphs FROM research_graph WHERE case_id=? AND owner=?').get(caseId, owner),
      },
    } : {}),
    readyPaths, unavailablePaths, modelId: MATERIAL_MODEL_ID, dimensions: MATERIAL_DIMENSIONS,
    indexedDocuments: Number(documentsRow?.n ?? 0), indexedChunks: Number(chunksRow?.n ?? 0),
    activeGeneration: caseId ? ctx.readActiveGeneration(caseId) : null,
    ...(reason ? { reason } : {}),
  };
}
