/**
 * 材料派生索引服务入口（KNOWLEDGE-MATERIALS-BOUNDARIES-01）：
 * 聚合 lib/materials-{db,indexing,search,jobs}.mjs，对外保持全部导出名与方法形状不变。
 */
import { access } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { normalizeKsConfig } from './ks-host.mjs';
import { getOnnxInferenceClient } from './upstream/knowledge-store-ref/main/knowledge-engine/worker/onnxWorkerClient.js';
import { SparseEncoder } from './upstream/knowledge-store-ref/main/knowledge-engine/embedding/sparseEncoder.js';
import { createSparseTokenizeFn } from './upstream/knowledge-store-ref/main/knowledge-engine/embedding/sparseTokenizer.js';
import { setMaterialsService } from './upstream/knowledge-store-ref/main/indexing/sparseEmbedding.js';
import { setPausedStateDatabase } from './upstream/knowledge-store-ref/main/indexing/indexingPausedState.js';
import { setIndexingCompletionStateWriter } from './upstream/knowledge-store-ref/main/indexing/indexingCompletionNotifier.js';
import {
  createSerialQueue,
  ENCODE_MAX_TEXTS,
  ENCODE_MAX_TOKENS,
  INGESTION_DDL,
  listIngestionJobs,
  listIngestionSources,
  MATERIAL_DIMENSIONS,
  MATERIAL_JOB_ERROR_MAX,
  MATERIAL_JOB_RECONCILE_CAP,
  MATERIAL_JOB_STALE_MS,
  MATERIAL_MODEL_ID,
  MATERIAL_MODEL_REGISTRATION_ID,
  openMaterialsDatabase,
  queryExpand,
  recordIngestionJob,
  registerIngestionSource,
  retryIngestionJob,
  setSourceActive,
  VECTOR_ROOT_DIR,
} from './lib/materials-db.mjs';
import { buildStatus, commitIndex, encodeTexts, rebuildVectors } from './lib/materials-indexing.mjs';
import { calrOp, createMaterialJobsOps, publishedScopeOp, qaHistoryOp } from './lib/materials-jobs.mjs';
import { findChunks, readSourcePage, runSearch } from './lib/materials-search.mjs';
import { namedError } from './lib/shared.js';

export { withDerivedBuildLock } from './derived.mjs';
export {
  ENCODE_MAX_TEXTS,
  ENCODE_MAX_TOKENS,
  INGESTION_DDL,
  listIngestionJobs,
  listIngestionSources,
  MATERIAL_DIMENSIONS,
  MATERIAL_JOB_ERROR_MAX,
  MATERIAL_JOB_RECONCILE_CAP,
  MATERIAL_JOB_STALE_MS,
  MATERIAL_MODEL_ID,
  MATERIAL_MODEL_REGISTRATION_ID,
  openMaterialsDatabase,
  queryExpand,
  recordIngestionJob,
  registerIngestionSource,
  retryIngestionJob,
  setSourceActive,
  VECTOR_ROOT_DIR,
};

function createSearchGate(ctx) {
  const activeSearches = new Map();
  return {
    abortAll: () => { for (const c of activeSearches.values()) c.abort(); },
    async search(input = {}, hook = {}) {
      ctx.assertOpen();
      if (!input.expanded) return runSearch(ctx, input, hook);
      const id = input.requestId;
      if (id && (typeof id !== 'string' || id.length > 100)) throw namedError('request_invalid', '检索请求号无效', 422);
      const key = id && JSON.stringify([new Headers(hook.headers).get('cookie'), id]);
      if (input.cancel) { const active = activeSearches.get(key); active?.abort(); return { cancelled: Boolean(active) }; }
      if (activeSearches.has(key)) throw namedError('search_pending', '检索请求重复', 409);
      const controller = new AbortController();
      const signal = hook.signal ? AbortSignal.any([controller.signal, hook.signal]) : controller.signal;
      if (key) activeSearches.set(key, controller);
      try { return await runSearch(ctx, input, { ...hook, signal }); }
      finally { if (key) activeSearches.delete(key); }
    },
  };
}

function buildContext(options) {
  const dataDir = normalizeKsConfig({ dataDir: options.dataDir ?? undefined }).dataDir;
  const vectorRoot = resolve(dataDir, VECTOR_ROOT_DIR);
  const modelDir = options.embeddingModelDir ? resolve(options.embeddingModelDir) : null;
  const modelOnnxPath = modelDir ? join(modelDir, 'model.onnx') : null;
  const workerClient = getOnnxInferenceClient();
  let tokenizerFn = null;
  let tokenizerPromise = null;
  let db = options.db ?? null;
  let closed = false;
  const modelManagerAdapter = {
    async ensureModel(modelId) {
      if (modelId !== MATERIAL_MODEL_REGISTRATION_ID) throw namedError('unknown_embedding_model', `未知嵌入模型：${modelId}`, 422);
      if (!modelOnnxPath) throw namedError('embedding_model_not_configured', 'materialEmbedding.modelDir 未配置', 503);
      await access(modelOnnxPath);
      return modelOnnxPath;
    },
  };
  const ctx = {
    options, dataDir, modelOnnxPath, workerClient, modelManagerAdapter,
    sparseEncoder: new SparseEncoder(workerClient, modelManagerAdapter, {}),
    clock: options.clock ?? (() => new Date()),
    resolveSourceRevision: options.resolveSourceRevision ?? ((_id, fallback) => fallback),
    queue: createSerialQueue(),
    encoder: options.encoder ?? (async (params, hook = {}) => workerClient.runEncode({
      ...params, modelPath: await modelManagerAdapter.ensureModel(MATERIAL_MODEL_REGISTRATION_ID), signal: hook.signal,
    })),
    assertOpen() { if (closed) throw namedError('materials_closed', '材料索引服务已关闭', 503); },
    getDb: () => (db ??= openMaterialsDatabase({ dataDir })),
    resolveVectorRoot: (caseId, generation) => join(vectorRoot, encodeURIComponent(caseId), String(generation)),
    readActiveGeneration: (caseId) => ctx.getDb().prepare('SELECT generation FROM material_active_vectors WHERE case_id = ?').get(caseId)?.generation ?? null,
    async getTokenizer() {
      if (tokenizerFn) return tokenizerFn;
      if (!modelDir) throw namedError('embedding_unavailable', '嵌入模型目录未配置（materialEmbedding.modelDir），无法本地分词', 503);
      tokenizerPromise ??= createSparseTokenizeFn(modelDir);
      tokenizerFn = await tokenizerPromise;
      return tokenizerFn;
    },
    async closeResources() {
      if (closed) return;
      closed = true;
      setMaterialsService(null); setPausedStateDatabase(null); setIndexingCompletionStateWriter(null);
      try { await workerClient.dispose(); }
      catch (err) { console.warn('[materials] worker 释放异常（忽略）：', err instanceof Error ? err.message : String(err)); }
      if (db) { db.close(); db = null; }
      tokenizerFn = null; tokenizerPromise = null;
    },
  };
  return ctx;
}

export function createMaterialService(options = {}) {
  const ctx = buildContext(options);
  const searchGate = createSearchGate(ctx);
  const service = {
    calr: (input, hook) => calrOp(ctx, input, hook),
    search: (input, hook) => searchGate.search(input, hook),
    readSourcePage: (input, hook) => readSourcePage(ctx, input, hook),
    qaHistory: (owner, caseId, id, record) => qaHistoryOp(ctx, owner, caseId, id, record),
    publishedScope: (input, hook) => publishedScopeOp(ctx, input, hook),
    findChunkByHeading: (input, hook = {}) => (!Array.isArray(input.headingPath) || !input.headingPath.length
      ? Promise.resolve([])
      : findChunks(ctx, input, input.headingPath.map((_, i) => `json_extract(kc.heading_path,'$[${i}]')=?`).join(' AND '), input.headingPath, hook)),
    findChunkByArticle: (input, hook = {}) => findChunks(ctx, input, 'kc.article_number=?', [input.articleNumber], hook),
    encode: (params, hook) => encodeTexts(ctx, params, hook),
    scanDatabase: ctx.getDb,
    commitIndex: (params, hook) => commitIndex(ctx, params, hook),
    rebuildVectors: (caseId, hook) => rebuildVectors(ctx, caseId, hook),
    status: (caseId, owner) => buildStatus(ctx, caseId, owner),
    ...createMaterialJobsOps(ctx),
    registerIngestionSource: (input) => registerIngestionSource(ctx.getDb(), input),
    listIngestionSources: (opts) => listIngestionSources(ctx.getDb(), opts),
    setSourceActive: (idOrName, active) => setSourceActive(ctx.getDb(), idOrName, active),
    recordIngestionJob: (input) => recordIngestionJob(ctx.getDb(), input),
    listIngestionJobs: (opts) => listIngestionJobs(ctx.getDb(), opts),
    retryIngestionJob: (jobId) => retryIngestionJob(ctx.getDb(), jobId),
    close: async () => { searchGate.abortAll(); await ctx.closeResources(); },
    __diagnostics: { sparseEncoder: ctx.sparseEncoder, modelManagerAdapter: ctx.modelManagerAdapter, resolveVectorRoot: ctx.resolveVectorRoot },
  };
  setMaterialsService(service);
  return service;
}
