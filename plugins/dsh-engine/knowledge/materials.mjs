/**
 * 材料派生索引服务（P05-W09 拟增文件，现仓此前不存在——固定决定 §2 公开更正）。
 *
 * 职责（KNOWLEDGE-MATERIALS-BOUNDARIES-01 fixed_contract）：
 * - openMaterialsDatabase：material-index.db（node:sqlite）建五表四索引 + FTS 虚表
 *   + material_index_state（暂停状态），路径 = resolve(normalizeKsConfig(config).dataDir,
 *   'material-index.db')；现 KS knowledge.db / wiki 与用户自办法律 DB 不改。
 * - createMaterialService → {search,encode,commitIndex,rebuildVectors,status,close}：
 *   检索和写入共享同一个派生索引。
 * - encode：1..16 条、512 token 上限（513 探测 422）、单 CPU forward 私有队列并发 1，
 *   一次 forward 只拉 dense_vecs+sparse_vecs 两个命名输出（不算/不回传 ColBERT）。
 * - commitIndex：generation_publish_sequence——staging chunks/positions/FTS →
 *   向量写入 material-vectors/<encodeURIComponent(caseId)>/<generation>/ →
 *   throwIfAborted → 重读 canonical sourceRevision 不符 409 不发布 → 短 SAVEPOINT
 *   CAS 更新 current_index_version/status/chunk_count/source_revision → 清理旧版；
 *   取消/失败不翻 pointer，旧版本保留可检索；旧版清理只按该文档旧 index_version；
 *   真空文档发布空版本并撤旧命中，OCR/解析全失败保旧可读版本+具名错误。
 * - rebuildVectors：新 model/schema 建新 generation 全量回填后短事务切
 *   material_active_vectors；绝不 DROP 旧表。
 * - status：{readyPaths,unavailablePaths,modelId,dimensions,indexedDocuments,
 *   indexedChunks,activeGeneration,reason?}，不含 query/凭据明文。
 * - close：释放本插件 worker 与 DB（不动 KS 子进程）。
 *
 * 模型固定 aapot/bge-m3-onnx@76a603396f5eb9f03ed51bbab8f4893fcea7b2fe；
 * dense 1024；模型缺失不崩挂载，status 报 unavailablePaths，FTS 照常可用并报告降级。
 * 业务 sourceDocumentId 仍用 Juscite UUID；新内部 chunk id 用 generateId（ulidx）。
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { access } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { normalizeKsConfig } from './ks-host.mjs';
import { FTS_DDL, FTS_TABLE } from './upstream/knowledge-store-ref/main/knowledge/retrieval/ftsSchema.shared.js';
import { segmentCjkForFts, buildFtsQuery } from './upstream/knowledge-store-ref/main/knowledge/retrieval/textSearch.shared.js';
import { generateId } from './upstream/knowledge-store-ref/main/utils/id.js';
import { getOnnxInferenceClient } from './upstream/knowledge-store-ref/main/knowledge-engine/worker/onnxWorkerClient.js';
import { SparseEncoder } from './upstream/knowledge-store-ref/main/knowledge-engine/embedding/sparseEncoder.js';
import { createSparseTokenizeFn } from './upstream/knowledge-store-ref/main/knowledge-engine/embedding/sparseTokenizer.js';
import { SPARSE_MAX_SEQ_LEN } from './upstream/knowledge-store-ref/main/knowledge-engine/embedding/sparseTypes.js';
import { buildVectorUpsertItem } from './upstream/knowledge-store-ref/main/indexing/sparseEmbedding.shared.js';
import { setMaterialsService } from './upstream/knowledge-store-ref/main/indexing/sparseEmbedding.js';
import { setPausedStateDatabase, MATERIAL_INDEX_STATE_DDL } from './upstream/knowledge-store-ref/main/indexing/indexingPausedState.js';
import { setIndexingCompletionStateWriter } from './upstream/knowledge-store-ref/main/indexing/indexingCompletionNotifier.js';
import { createLanceDBAdapter } from './upstream/knowledge-store-ref/main/vectorStore/lancedb.js';
import { hybridSearch } from './upstream/knowledge-store-ref/main/knowledge/retrieval/hybridSearch.js';
import { expandQueries,exactQuestion,extractEvidenceLeads } from './retrieval-plan.mjs';
import { rankByPurpose,applyPurposeBudget,matchDuties } from './capsules.mjs';
import { FROM, amountIdentifiers, articleIdentifiers, materialScope } from './upstream/knowledge-store-ref/main/knowledge/retrieval/retrievalFilter.shared.js';
import { setupDerived } from './derived.mjs';
export { withDerivedBuildLock } from './derived.mjs';
import { listChunkPositions, listChunksInScope } from './upstream/knowledge-store-ref/main/knowledge/retrieval/textSearch.js';
import { buildEmbeddingBatches, buildModelIdentity } from './upstream/review-graph-ref/retrieval-delta.mjs';

/** 固定模型标识（storage_paths.model_id） */
export const MATERIAL_MODEL_ID = 'aapot/bge-m3-onnx@76a603396f5eb9f03ed51bbab8f4893fcea7b2fe';
/** 模型在 worker 侧的注册 ID（sourceManager_adapter 固定） */
export const MATERIAL_MODEL_REGISTRATION_ID = 'bge-m3-sparse';
/** dense 维度固定 1024（BGE-M3） */
export const MATERIAL_DIMENSIONS = 1024;
/** encode 输入条数上限（fixed_contract.functions.encode） */
export const ENCODE_MAX_TEXTS = 16;
/** encode 单条 token 上限（513 探测，超长 422） */
export const ENCODE_MAX_TOKENS = 512;
/** 向量目录名（相对 dataDir） */
export const VECTOR_ROOT_DIR = 'material-vectors';

/* ── A1253 材料摄取 job/step 持久面与调和入口（转写自 OpenContracts doc_tasks.py
   _mark_document_failed 112–154 / mark_doc_failed_on_chain_error 195–249 /
   reconcile_stuck_documents 253–334 的保因、终态不覆盖、分批调和规则；失败通知
   337–379 不复制——通知=本表 code/message 供现 UI 作业列表原样显示，不建邮件/推送
   平台；不复制 Celery/Redis/全局 reconcile 服务）── */

/** 摄取作业表。status ∈ queued|running|completed|failed|cancelled|interrupted|partial；
 *  code/message=失败保因原样（源 processing_error 同位）；last_progress_at=进度心跳
 *  （源 stale 依据 processing_started 的纠正：现 job 更新心跳，不把「运行久」冒「无进展」）。 */
const MATERIAL_JOBS_DDL = `
CREATE TABLE IF NOT EXISTS material_jobs(
 id TEXT PRIMARY KEY,case_id TEXT NOT NULL,kind TEXT NOT NULL DEFAULT 'ingest',
 status TEXT NOT NULL,attempt INTEGER NOT NULL DEFAULT 1,stage TEXT NOT NULL DEFAULT '',
 code TEXT,message TEXT,last_progress_at INTEGER NOT NULL,
 created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_material_jobs_status ON material_jobs(status,last_progress_at);
CREATE TABLE IF NOT EXISTS material_job_steps(
 job_id TEXT NOT NULL REFERENCES material_jobs(id) ON DELETE CASCADE,
 name TEXT NOT NULL,seq INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending',
 attempt INTEGER NOT NULL DEFAULT 1,code TEXT,message TEXT,
 progress INTEGER NOT NULL DEFAULT 0,total INTEGER NOT NULL DEFAULT 0,
 updated_at INTEGER NOT NULL,PRIMARY KEY(job_id,name));
CREATE INDEX IF NOT EXISTS idx_material_steps_job ON material_job_steps(job_id);
`;

/* ── P12-W20 追加（A1256）：IngestionSource 来源目录与摄取批次作业分页表
   （适配自 OpenContracts documents/models.py:737-800 与 ingestion_admin.py:39-161，MIT）。
   不建外部爬虫、不删已成历史 job、未知 pages/bytes 保持 NULL 不补 0。── */
export const INGESTION_DDL = `
CREATE TABLE IF NOT EXISTS ingestion_source(
 id TEXT PRIMARY KEY,
 name TEXT NOT NULL UNIQUE,
 type TEXT NOT NULL DEFAULT 'manual',
 config_ref TEXT,
 active INTEGER NOT NULL DEFAULT 1,
 creator TEXT NOT NULL DEFAULT 'local',
 note TEXT NOT NULL DEFAULT '',
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ingestion_job(
 id TEXT PRIMARY KEY,
 source_id TEXT NOT NULL,
 batch_id TEXT NOT NULL,
 doc_owner TEXT NOT NULL DEFAULT 'local',
 doc_id TEXT NOT NULL,
 filename TEXT NOT NULL DEFAULT '',
 version TEXT NOT NULL DEFAULT '1',
 pages INTEGER,
 bytes INTEGER,
 status TEXT NOT NULL DEFAULT 'queued',
 started_at TEXT,
 finished_at TEXT,
 duration_ms INTEGER,
 error TEXT,
 attempt INTEGER NOT NULL DEFAULT 1,
 is_derived INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ingestion_job_source ON ingestion_job(source_id, status);
CREATE INDEX IF NOT EXISTS idx_ingestion_job_batch ON ingestion_job(batch_id);
`;

/** 失败保因截断上限（源 doc_tasks.py 消费的 MAX_PROCESSING_ERROR_LENGTH=5000 同语义） */
export const MATERIAL_JOB_ERROR_MAX = 5000;
/** 分批调和批内上限（源 reconcile_stuck_documents fetch cap+1 探测 capped 同语义） */
export const MATERIAL_JOB_RECONCILE_CAP = 50;
/** 无进度判定窗（源 DOCUMENT_PROCESSING_STALE_MINUTES 同位；本包按 last_progress_at 心跳判） */
export const MATERIAL_JOB_STALE_MS = 5 * 60_000;

/** fixed_contract.proposed_ddl 原文：五表四索引（含本次新增列 source_document_id/source_revision） */
const PROPOSED_DDL = `
CREATE TABLE IF NOT EXISTS knowledge_documents(
 id TEXT PRIMARY KEY,case_id TEXT NOT NULL,title TEXT NOT NULL,source_type TEXT NOT NULL,
 source_file_path TEXT,source_file_name TEXT,file_hash TEXT,mime_type TEXT,document_type TEXT,
 document_category TEXT,document_date INTEGER,parties TEXT,metadata_status TEXT,metadata_confidence INTEGER,
 status TEXT NOT NULL DEFAULT 'pending',pdf_text_quality TEXT,ocr_status TEXT,current_index_version TEXT,
 chunk_count INTEGER DEFAULT 0,file_size INTEGER,indexed_at INTEGER,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,
 source_document_id TEXT NOT NULL DEFAULT '',source_revision TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS idx_documents_case_status ON knowledge_documents(case_id,status);
CREATE TABLE IF NOT EXISTS knowledge_chunks(
 id TEXT PRIMARY KEY,document_id TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
 case_id TEXT NOT NULL,index_version TEXT,chunk_index INTEGER NOT NULL,content TEXT NOT NULL,chunk_type TEXT NOT NULL,
 parent_chunk_id TEXT,is_parent INTEGER NOT NULL DEFAULT 0,prev_chunk_id TEXT,next_chunk_id TEXT,token_count INTEGER,
 metadata TEXT,created_at INTEGER NOT NULL,heading_path TEXT,article_number TEXT,char_start INTEGER);
CREATE INDEX IF NOT EXISTS idx_chunks_document_version ON knowledge_chunks(document_id,index_version);
CREATE INDEX IF NOT EXISTS idx_chunks_case_id ON knowledge_chunks(case_id);
CREATE TABLE IF NOT EXISTS knowledge_chunk_positions(
 id TEXT PRIMARY KEY,chunk_id TEXT NOT NULL REFERENCES knowledge_chunks(id) ON DELETE CASCADE,
 document_id TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,index_version TEXT,
 locator_type TEXT NOT NULL,page_number INTEGER,paragraph_index INTEGER,line_start INTEGER,line_end INTEGER,
 sheet_name TEXT,cell_range TEXT,anchor_text TEXT,preview_text TEXT,bbox TEXT,content_source TEXT,
 processing_mode TEXT,degradation_reason TEXT,capability_summary TEXT,created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_positions_chunk_id ON knowledge_chunk_positions(chunk_id);
CREATE TABLE IF NOT EXISTS material_vector_generations(
 case_id TEXT NOT NULL,generation TEXT NOT NULL,model_id TEXT NOT NULL,dimensions INTEGER NOT NULL,
 root_path TEXT NOT NULL,status TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(case_id,generation));
CREATE TABLE IF NOT EXISTS material_active_vectors(case_id TEXT PRIMARY KEY,generation TEXT NOT NULL);
`;

const CRIMINAL_FINANCE_TERMS = [
    [/保证金|押金|担保款|[万萬亿億]?[元圆圓]/u, ['保证金', '押金', '担保款']],
    [/辩解|辩称|供述/u, ['辩解', '辩称', '供述']],
    [/审批|批准|授权/u, ['审批', '批准', '授权']],
];

export function queryExpand(query, scenario) {
    const additions = scenario === 'criminal-finance'
        ? CRIMINAL_FINANCE_TERMS.flatMap(([pattern, terms]) => pattern.test(query) ? terms.filter(term => !query.includes(term)) : [])
        : [];
    return { query, expandedQuery: additions.length ? [query, ...additions].join(' ') : query, applied: additions.length > 0 };
}

function chunkPage(positions = []) {
    const pages = new Set(positions.filter(Boolean).map(position => position.pageNumber));
    const [page] = pages;
    return pages.size === 1 && Number.isSafeInteger(page) && page > 0 ? page : null;
}

/** 具名错误构造（code 挂在 Error 上，HTTP 面按 code 映射状态码） */
function namedError(code, message, status) {
    const error = new Error(message);
    error.code = code;
    if (status) {
        error.status = status;
    }
    return error;
}

function materialSignal({ signal, deadlineAt }) {
    if (deadlineAt == null) return signal;
    if (typeof deadlineAt !== 'number' || !Number.isFinite(deadlineAt)) {
        throw namedError('materials_deadline_invalid', 'deadlineAt 须为毫秒时间戳', 422);
    }
    const remaining = deadlineAt - Date.now();
    if (remaining <= 0) throw namedError('materials_deadline_exceeded', '检索时限已到', 408);
    const timeout = AbortSignal.timeout(Math.min(Math.ceil(remaining), 2147483647));
    return signal ? AbortSignal.any([signal, timeout]) : timeout;
}
async function beforeMaterialAbort(work, signal) {
    if (!signal) return work;
    let abort;
    try {
        return await Promise.race([work, new Promise((_, reject) => {
            abort = () => reject(signal.reason);
            if (signal.aborted) abort();
            else signal.addEventListener('abort', abort, { once: true });
        })]);
    } finally {
        signal.removeEventListener('abort', abort);
    }
}

/** 打开（或创建）material-index.db：proposed_ddl + FTS + 暂停状态表 */
export function openMaterialsDatabase(config = {}) {
    const { dataDir } = normalizeKsConfig(config);
    mkdirSync(dataDir, { recursive: true });
    const db = new DatabaseSync(resolve(dataDir, 'material-index.db'));
    db.exec(PROPOSED_DDL);
    setupDerived(db);
    db.exec('BEGIN IMMEDIATE');
    try {
        const columns = new Set(db.prepare('PRAGMA table_info(knowledge_chunks)').all().map(row => row.name));
        for (const [name, type] of [['heading_path', 'TEXT'], ['article_number', 'TEXT'], ['char_start', 'INTEGER']]) {
            if (!columns.has(name)) db.exec(`ALTER TABLE knowledge_chunks ADD COLUMN ${name} ${type}`);
        }
        db.exec('COMMIT');
    } catch (error) {
        db.exec('ROLLBACK');
        db.close();
        throw error;
    }
    db.exec(FTS_DDL);
    db.exec(MATERIAL_INDEX_STATE_DDL);
    db.exec(MATERIAL_JOBS_DDL);
    db.exec(INGESTION_DDL);
    // 暂停状态/完成状态写面装配（indexingPausedState / indexingCompletionNotifier 消费）
    setPausedStateDatabase(db);
    setIndexingCompletionStateWriter(() => {
        // 完成事件落 material_index_state（供 status 轮询面读取；无 window 通知）
        db.prepare(`INSERT INTO material_index_state(case_id,paused,reason,updated_at)
            VALUES('__plugin__last_completion__',0,'indexing_completed',?)
            ON CONFLICT(case_id) DO UPDATE SET reason='indexing_completed', updated_at=excluded.updated_at`).run(Date.now());
    });
    return db;
}

/** 私有执行队列：encode 单飞并发 1（一次 CPU forward 只跑一条） */
function createSerialQueue() {
    let tail = Promise.resolve();
    return {
        run(task) {
            const next = tail.then(task, task);
            // 队列吞掉失败避免阻断后续；错误仍抛给本次调用方
            tail = next.catch(() => undefined);
            return next;
        }
    };
}

/**
 * 创建材料派生索引服务。
 *
 * @param options.dataDir 数据目录（缺省走 normalizeKsConfig）
 * @param options.embeddingModelDir 已备本地 BGE-M3 ONNX 模型包目录（含 model.onnx+
 *   tokenizer.json；可选本地资源包，缺失时 FTS 照常可用并报告降级）
 * @param options.clock 时间源（测试注入）
 * @param options.resolveSourceRevision (sourceDocumentId) => canonical revision 字符串
 *   （A0971 source adapter；缺省恒返回传入值——无来源适配器时按未变更处理）
 * @param options.encoder 测试/fixture 注入：async ({modelId,inputIds,attentionMask,
 *   specialIds,kind},{signal}) => ({dense?,indices,values})；缺省走 ONNX worker 链
 */
export function createMaterialService(options = {}) {
    const clock = options.clock ?? (() => new Date());
    const resolveSourceRevision = options.resolveSourceRevision ?? ((sourceDocumentId, fallback) => fallback);
    const dataDir = normalizeKsConfig({ dataDir: options.dataDir ?? undefined }).dataDir;
    const vectorRoot = resolve(dataDir, VECTOR_ROOT_DIR);
    // 模型目录绝对路径一次解析（storage_paths.model：显式注入，不做运行时自动搜索）
    const modelDir = options.embeddingModelDir ? resolve(options.embeddingModelDir) : null;
    const modelOnnxPath = modelDir ? join(modelDir, 'model.onnx') : null;
    let tokenizerFn = null;
    let tokenizerPromise = null;
    let db = options.db ?? null;
    let closed = false;
    const queue = createSerialQueue();
    const workerClient = getOnnxInferenceClient();

    // fixed_contract.sourceManager_adapter：ensureModel 只验固定模型 ID 与权重文件存在，
    // 不实现 verify/getDescriptor/download 平台
    const modelManagerAdapter = {
        ensureModel: async (modelId) => {
            if (modelId !== MATERIAL_MODEL_REGISTRATION_ID) {
                throw namedError('unknown_embedding_model', `未知嵌入模型：${modelId}`, 422);
            }
            if (!modelOnnxPath) {
                throw namedError('embedding_model_not_configured', 'materialEmbedding.modelDir 未配置', 503);
            }
            await access(modelOnnxPath);
            return modelOnnxPath;
        }
    };
    // SparseEncoder 保原类与状态算法；materials.encode 已由同次 forward 提供 sparse
    // 时不重复第二次模型推理（构造注入固定方法面）
    const sparseEncoder = new SparseEncoder(workerClient, modelManagerAdapter, {});

    /** 默认推理链：私有 ONNX worker（Node fork 子进程）同次 forward 取两个命名输出 */
    const defaultEncoder = async (params, hook = {}) => {
        const modelPath = await modelManagerAdapter.ensureModel(MATERIAL_MODEL_REGISTRATION_ID);
        return workerClient.runEncode({ ...params, modelPath, signal: hook.signal });
    };
    const encoder = options.encoder ?? defaultEncoder;

    /** 懒加载本地 tokenizer（只读 tokenizer.json，不加载权重） */
    async function getTokenizer() {
        if (tokenizerFn) {
            return tokenizerFn;
        }
        if (!modelDir) {
            throw namedError('embedding_unavailable', '嵌入模型目录未配置（materialEmbedding.modelDir），无法本地分词', 503);
        }
        tokenizerPromise ??= createSparseTokenizeFn(modelDir);
        tokenizerFn = await tokenizerPromise;
        return tokenizerFn;
    }

    function assertOpen() {
        if (closed) {
            throw namedError('materials_closed', '材料索引服务已关闭', 503);
        }
    }

    function getDb() {
        if (!db) {
            db = openMaterialsDatabase({ dataDir });
        }
        return db;
    }

    /** 向量目录与代次解析：material-vectors/<encodeURIComponent(caseId)>/<generation> */
    function resolveVectorRoot(caseId, generation) {
        return join(vectorRoot, encodeURIComponent(caseId), String(generation));
    }

    /** 该 case 当前 active 向量代次（material_active_vectors 指针） */
    function readActiveGeneration(caseId) {
        const row = getDb().prepare('SELECT generation FROM material_active_vectors WHERE case_id = ?').get(caseId);
        return row?.generation ?? null;
    }

    /**
     * encode({texts,kind},{signal,deadlineAt})：
     * 1..16 条非空字符串；每条 513 token 探测超长即抛 422 embedding_input_too_long；
     * 私有队列并发 1；返回 {modelId,dimensions:1024,rows:[{dense?,sparseIndices?,
     * sparseValues?,tokenCount}],durationMs}，行序与输入 1:1，不做二次 mean pool。
     */
    async function encode({ texts, kind = 'both' } = {}, hook = {}) {
        assertOpen();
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
        hook = { signal: materialSignal(hook) };
        const startedAt = clock().getTime();
        return beforeMaterialAbort(queue.run(async () => {
            hook.signal?.throwIfAborted();
            // 本地分词 + 513 探测（超长拒绝在 API 层，不在 tokenizer 内静默截断丢后半文）
            const tokenize = await getTokenizer();
            const tokenized = [];
            for (const text of texts) {
                hook.signal?.throwIfAborted();
                const output = await tokenize(text, ENCODE_MAX_TOKENS + 1);
                const inputIds = Array.from(output.inputIds, Number);
                if (inputIds.length > ENCODE_MAX_TOKENS) {
                    throw namedError('embedding_input_too_long', `输入超过 ${ENCODE_MAX_TOKENS} token（实测 ${inputIds.length}），要求 chunker 重切`, 422);
                }
                tokenized.push({
                    inputIds,
                    attentionMask: Array.from(output.attentionMask, Number)
                });
            }
            // A1235：32 条嵌入批次（本接口上限 16，批次在这里保持逐条单飞 CPU forward）
            const rows = [];
            for (const batch of buildEmbeddingBatches(tokenized, ENCODE_MAX_TEXTS)) {
                for (const item of batch) {
                    hook.signal?.throwIfAborted();
                    const output = await encoder({
                        modelId: MATERIAL_MODEL_REGISTRATION_ID,
                        inputIds: item.inputIds,
                        attentionMask: item.attentionMask,
                        // 固定 special ids（forward-probe.json 已验 all_special_ids，
                        // 禁止只排 0/1/2/3 漏 250001；换模型须新 generation 重取）
                        specialIds: [0, 2, 1, 3, 250001],
                        kind
                    }, hook);
                    hook.signal?.throwIfAborted();
                    const row = { tokenCount: item.inputIds.length };
                    if (kind === 'dense' || kind === 'both') {
                        row.dense = output.dense;
                    }
                    if (kind === 'sparse' || kind === 'both') {
                        row.sparseIndices = output.indices ?? [];
                        row.sparseValues = output.values ?? [];
                    }
                    rows.push(row);
                }
            }
            return {
                modelId: MATERIAL_MODEL_ID,
                dimensions: MATERIAL_DIMENSIONS,
                rows,
                durationMs: clock().getTime() - startedAt
            };
        }), hook.signal);
    }

    /** 写 staging chunks/positions/FTS（行同带 index_version，读侧 join active 才可见） */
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
        const stagedChunkIds = [];
        for (let index = 0; index < chunks.length; index++) {
            const chunk = chunks[index];
            const chunkId = chunk.id ?? generateId();
            stagedChunkIds.push(chunkId);
            const metadata = chunk.metadata ?? {};
            const article = metadata.articleNumber ?? metadata.articleId ?? metadata.clauseNumber;
            insertChunk.run(chunkId, documentId, caseId, indexVersion, chunk.chunkIndex ?? index,
                chunk.content, chunk.chunkType ?? 'general', chunk.parentChunkId ?? null,
                chunk.isParent ? 1 : 0, chunk.prevChunkId ?? null, chunk.nextChunkId ?? null,
                chunk.tokenCount ?? null, chunk.metadata ? JSON.stringify(chunk.metadata) : null, nowMs,
                Array.isArray(metadata.headingPath) ? JSON.stringify(metadata.headingPath) : null,
                typeof article === 'string' ? article : null, metadata.charStart ?? null);
            const chunkPositions = (positions ?? []).filter((p) => p.chunkIndex === index || p.chunkId === chunkId);
            for (const position of chunkPositions) {
                insertPosition.run(position.id ?? generateId(), chunkId, documentId, indexVersion,
                    position.locatorType ?? 'text', position.pageNumber ?? null, position.paragraphIndex ?? null,
                    position.lineStart ?? null, position.lineEnd ?? null, position.sheetName ?? null,
                    position.cellRange ?? null, position.anchorText ?? null, position.previewText ?? null,
                    position.bbox ? JSON.stringify(position.bbox) : null, position.contentSource ?? null,
                    position.processingMode ?? null, position.degradationReason ?? null,
                    position.capabilitySummary ?? null, nowMs);
            }
            // FTS 行：CJK 逐字切分口径与查询侧 buildFtsQuery(cjkSplit:true) 同一函数族
            insertFts.run(chunkId, caseId, documentId, segmentCjkForFts(chunk.content ?? ''));
        }
        return stagedChunkIds;
    }

    /** 删除某文档某 index_version 的全部派生行（chunks/positions/FTS） */
    function deleteDocumentVersion(db, { documentId, indexVersion }) {
        const chunkIds = db.prepare('SELECT id FROM knowledge_chunks WHERE document_id = ? AND index_version = ?')
            .all(documentId, indexVersion).map((row) => row.id);
        if (chunkIds.length === 0) {
            return 0;
        }
        const placeholders = chunkIds.map(() => '?').join(',');
        db.prepare(`DELETE FROM knowledge_chunk_positions WHERE chunk_id IN (${placeholders})`).run(...chunkIds);
        db.prepare(`DELETE FROM ${FTS_TABLE} WHERE chunk_id IN (${placeholders})`).run(...chunkIds);
        db.prepare(`DELETE FROM knowledge_chunks WHERE id IN (${placeholders})`).run(...chunkIds);
        return chunkIds.length;
    }

    /** 当前 case 的向量代次模型签名（material_vector_generations.model_id） */
    function modelIdentity() {
        return buildModelIdentity({ modelId: MATERIAL_MODEL_ID, dimensions: MATERIAL_DIMENSIONS, pooling: 'cls' });
    }

    /**
     * 取该 case 的活跃向量代次（无则登记新 generation 为 building）。
     * 同 case 各文档的向量写进同一 active generation 目录（检索只从 active root 读整案表）；
     * rebuildVectors 才建新代全量回填后切指针。
     */
    function ensureActiveGeneration(caseId) {
        const active = readActiveGeneration(caseId);
        if (active) {
            return { generation: active, rootPath: resolveVectorRoot(caseId, active), existed: true };
        }
        const generation = generateId();
        const rootPath = resolveVectorRoot(caseId, generation);
        getDb().prepare(`INSERT INTO material_vector_generations(case_id,generation,model_id,dimensions,root_path,status,created_at)
            VALUES (?,?,?,?,?,?,?)`)
            .run(caseId, generation, modelIdentity(), MATERIAL_DIMENSIONS, rootPath, 'building', clock().toISOString());
        return { generation, rootPath, existed: false };
    }

    /** 向量写入（staging generation）；模型缺失返回 'unavailable'（降级发布），失败抛错 */
    async function writeVectors({ caseId, generation, chunks, hook }) {
        if (chunks.length === 0) {
            return 'empty';
        }
        let tokenizedOutput;
        try {
            const rows = [];
            for (const batch of buildEmbeddingBatches(chunks, ENCODE_MAX_TEXTS)) {
                const output = await encode({ texts: batch.map(chunk => chunk.content), kind: 'both' }, hook);
                rows.push(...output.rows);
            }
            tokenizedOutput = { rows };
        }
        catch (error) {
            // 模型缺失/未配置：明确降级（FTS 照常发布，status 报 unavailablePaths），不冒充健康
            if (error?.code === 'embedding_unavailable' || error?.code === 'embedding_model_not_configured') {
                return 'unavailable';
            }
            throw error;
        }
        const adapter = createLanceDBAdapter();
        const rootPath = resolveVectorRoot(caseId, generation);
        await adapter.initialize(caseId, rootPath, String(generation));
        try {
            const items = [];
            for (let index = 0; index < chunks.length; index++) {
                const row = tokenizedOutput.rows[index];
                items.push(buildVectorUpsertItem(chunks[index].id, row.dense, {
                    available: true,
                    sparseValues: row.sparseValues ?? [],
                    sparseIndices: row.sparseIndices ?? []
                }, { documentId: chunks[index].documentId ?? null, caseId }));
            }
            // A1235：32 条一批写入
            for (const batch of buildEmbeddingBatches(items, 32)) {
                await adapter.batchUpsert(batch);
            }
        }
        finally {
            // 适配器连接按 root 复用，不在此关闭（缓存由复合键隔离）
        }
        return 'ready';
    }

    /**
     * commitIndex({documentId,sourceDocumentId,sourceRevision,expectedSourceRevision,
     * indexVersion,chunks,positions},{signal})：严格按 generation_publish_sequence。
     * 返回 {documentId,indexVersion,indexedChunks,vectorsStatus}。
     */
    async function commitIndex(params = {}, hook = {}) {
        assertOpen();
        const { documentId, sourceDocumentId, sourceRevision } = params;
        if (!documentId) {
            throw namedError('materials_commit_invalid', 'commitIndex 缺少 documentId', 422);
        }
        if (!params.caseId) {
            throw namedError('materials_commit_invalid', 'commitIndex 缺少 caseId', 422);
        }
        const caseId = params.caseId;
        const indexVersion = params.indexVersion ?? generateId();
        // 归一 chunk id：业务给定的 ULID 保留，内部新块用 generateId（ulidx）；
        // staging 与向量写必须共用同一 id 集合（chunkId 即 LanceDB 主键）
        const chunks = (params.chunks ?? []).map((chunk) => ({ ...chunk, id: chunk.id ?? generateId() }));
        const positions = params.positions ?? [];
        const db = getDb();
        const nowMs = clock().getTime();
        hook.signal?.throwIfAborted();
        // 1. staging：chunks/positions/FTS（可重建缓存，不可见不发布）
        db.exec('BEGIN');
        let previousIndexVersion = null;
        let previousSourceRevision = '';
        let existingStatus = 'pending';
        try {
            const existing = db.prepare('SELECT id,case_id,current_index_version,status,source_revision FROM knowledge_documents WHERE id = ?').get(documentId);
            if (existing && (existing.case_id !== caseId || existing.current_index_version === indexVersion)) {
                throw namedError('material_revision_conflict', '案卷或索引版本冲突', 409);
            }
            if (!existing) {
                db.prepare(`INSERT INTO knowledge_documents
                    (id,case_id,title,source_type,status,current_index_version,chunk_count,
                     created_at,updated_at,source_document_id,source_revision)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
                    .run(documentId, caseId, params.title ?? documentId, params.sourceType ?? 'file',
                        'pending', null, 0, nowMs, nowMs, sourceDocumentId ?? '', sourceRevision ?? '');
            }
            const row = db.prepare('SELECT current_index_version,status FROM knowledge_documents WHERE id = ?').get(documentId);
            previousIndexVersion = row?.current_index_version ?? null;
            previousSourceRevision = existing?.source_revision ?? sourceRevision ?? '';
            existingStatus = row?.status ?? 'pending';
            const staged = db.prepare('SELECT id FROM knowledge_chunks WHERE document_id=? AND index_version=? LIMIT 1')
                .get(documentId, indexVersion);
            if (staged) throw namedError('material_revision_conflict', '暂存索引版本已存在，请以新版本重试', 409);
            // 真空文档：发布空版本并撤旧命中；否则 staging 全量行
            stageChunks(db, { documentId, caseId, indexVersion, chunks, positions, nowMs });
            db.exec('COMMIT');
        }
        catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
        // 2. 向量写入该 case 的（活跃）向量代次目录；模型缺失降级为 unavailable，不阻断 FTS 发布
        const vectorGeneration = ensureActiveGeneration(caseId);
        let vectorsStatus;
        try {
            // 原文条款不能按向量词数截断。CALR 保留完整 FTS 原文和条号定位。
            vectorsStatus = params.sourceType === 'calr' ? 'unavailable'
                : await writeVectors({ caseId, generation: vectorGeneration.generation, chunks, hook });
        }
        catch (error) {
            // 向量链路失败（非缺失类）：不翻 pointer，旧版本保留可检索，staging 留存
            console.warn('[materials] 向量写入失败（不发布指针，旧版本保留）：', error instanceof Error ? error.message : String(error));
            throw error;
        }
        // 3. 取消检查：取消即不发布（staging 残留在可重建缓存，不污染 active 检索）
        hook.signal?.throwIfAborted();
        // 4. 重读 canonical sourceRevision；不符 409 不发布
        const canonicalRevision = await (hook.readRevision ?? resolveSourceRevision)(sourceDocumentId, sourceRevision);
        hook.signal?.throwIfAborted();
        if (sourceRevision !== undefined && canonicalRevision !== sourceRevision) {
            throw namedError('material_revision_conflict', `来源版本已变更（期望 ${sourceRevision}，当前 ${canonicalRevision}），不发布`, 409);
        }
        // 5. 短 SAVEPOINT：CAS 更新 current_index_version/status/chunk_count/source_revision
        db.exec('BEGIN');
        try {
            // CAS：source_revision 必须仍等于读到的先前本地值； vacuum/并发发布竞态时 changes=0 → 409
            const update = db.prepare(`UPDATE knowledge_documents
                SET current_index_version = ?, status = 'indexed', chunk_count = ?,
                    source_revision = ?, indexed_at = ?, updated_at = ?
                WHERE id = ? AND source_revision = ? AND current_index_version IS ?`);
            const result = update.run(indexVersion, chunks.length, sourceRevision ?? canonicalRevision ?? '',
                nowMs, clock().getTime(), documentId, previousSourceRevision, previousIndexVersion);
            if (Number(result.changes) === 0) {
                throw namedError('material_revision_conflict', '文档版本并发变更，CAS 不发布', 409);
            }
            const active = readActiveGeneration(caseId);
            if (active !== (vectorGeneration.existed ? vectorGeneration.generation : null)) {
                throw namedError('material_revision_conflict', '向量代次并发变更，CAS 不发布', 409);
            }
            if (!vectorGeneration.existed || vectorsStatus === 'ready') {
                db.prepare('UPDATE material_vector_generations SET status=? WHERE case_id=? AND generation=?')
                    .run(vectorsStatus === 'unavailable' ? 'degraded' : 'ready', caseId, vectorGeneration.generation);
            }
            if (!vectorGeneration.existed) {
                db.prepare('INSERT INTO material_active_vectors(case_id,generation) VALUES (?,?)')
                    .run(caseId, vectorGeneration.generation);
            }
            db.exec('COMMIT');
        }
        catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
        // RELEASE 后清理：旧版本只按该文档旧 index_version 定向删除（指针切换成功之后）
        if (previousIndexVersion && previousIndexVersion !== indexVersion) {
            try {
                deleteDocumentVersion(db, { documentId, indexVersion: previousIndexVersion });
            }
            catch (error) {
                // 清理失败不回滚发布：孤儿由下次提交/回收兜底
                console.warn('[materials] 旧版本派生行清理失败（下次提交兜底）：', error instanceof Error ? error.message : String(error));
            }
        }
        return { documentId, indexVersion, indexedChunks: chunks.length, vectorsStatus, vectorGeneration: vectorGeneration.generation, previousStatus: existingStatus };
    }

    /**
     * rebuildVectors(caseId)：新 model/schema 建新 generation 全量回填后短事务切
     * material_active_vectors；绝不 DROP 旧表（旧代保留到无读者再清）。
     */
    async function rebuildVectors(caseId, hook = {}) {
        assertOpen();
        const db = getDb();
        const documents = db.prepare('SELECT id,current_index_version,source_revision FROM knowledge_documents WHERE case_id = ?')
            .all(caseId);
        const chunks = db.prepare(`SELECT kc.id, kc.document_id, kc.content, kc.index_version
            FROM knowledge_chunks kc INNER JOIN knowledge_documents kd ON kd.id = kc.document_id
            WHERE kc.case_id = ? AND kc.index_version = kd.current_index_version`).all(caseId);
        const generation = generateId();
        const rootPath = resolveVectorRoot(caseId, generation);
        db.prepare(`INSERT INTO material_vector_generations(case_id,generation,model_id,dimensions,root_path,status,created_at)
            VALUES (?,?,?,?,?,?,?)`)
            .run(caseId, generation, modelIdentity(), MATERIAL_DIMENSIONS, rootPath, 'building', clock().toISOString());
        const vectorsStatus = await writeVectors({
            caseId,
            generation,
            chunks: chunks.map((chunk) => ({ id: chunk.id, content: chunk.content, documentId: chunk.document_id })),
            hook
        });
        hook.signal?.throwIfAborted();
        // 短事务切 active pointer（绝不 DROP 旧代）
        db.exec('BEGIN');
        try {
            db.prepare(`INSERT INTO material_vector_generations(case_id,generation,model_id,dimensions,root_path,status,created_at)
                VALUES (?,?,?,?,?,?,?)
                ON CONFLICT(case_id,generation) DO UPDATE SET status=excluded.status`)
                .run(caseId, generation, modelIdentity(), MATERIAL_DIMENSIONS, rootPath, vectorsStatus === 'unavailable' ? 'degraded' : 'ready', clock().toISOString());
            db.prepare(`INSERT INTO material_active_vectors(case_id,generation) VALUES (?,?)
                ON CONFLICT(case_id) DO UPDATE SET generation=excluded.generation`)
                .run(caseId, generation);
            db.exec('COMMIT');
        }
        catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
        return { caseId, generation, rootPath, vectorsStatus, rebuiltChunks: chunks.length };
    }

    /**
     * status(caseId?)：{readyPaths,unavailablePaths,modelId,dimensions,indexedDocuments,
     * indexedChunks,activeGeneration,reason?}；不含 query/凭据明文。
     */
    async function status(caseId, owner) {
        assertOpen();
        const db = getDb();
        const readyPaths = [];
        const unavailablePaths = [];
        let reason;
        if (modelOnnxPath) {
            try {
                await access(modelOnnxPath);
                readyPaths.push(modelOnnxPath);
            }
            catch {
                unavailablePaths.push('materialEmbedding.modelDir/model.onnx');
                reason = 'embedding_model_missing';
            }
        }
        else {
            unavailablePaths.push('materialEmbedding.modelDir');
            reason = 'embedding_model_not_configured';
        }
        const documentsRow = caseId
            ? db.prepare("SELECT COUNT(*) AS n FROM knowledge_documents WHERE case_id = ? AND status = 'indexed'").get(caseId)
            : db.prepare("SELECT COUNT(*) AS n FROM knowledge_documents WHERE status = 'indexed'").get();
        const chunksRow = caseId
            ? db.prepare(`SELECT COUNT(*) AS n FROM knowledge_chunks kc
                INNER JOIN knowledge_documents kd ON kd.id = kc.document_id
                WHERE kc.case_id = ? AND kc.index_version = kd.current_index_version`).get(caseId)
            : db.prepare(`SELECT COUNT(*) AS n FROM knowledge_chunks kc
                INNER JOIN knowledge_documents kd ON kd.id = kc.document_id
                WHERE kc.index_version = kd.current_index_version`).get();
        const activeGeneration = caseId ? readActiveGeneration(caseId) : null;
        return {
            ...(caseId&&owner?{derived:{
                overview:db.prepare('SELECT COUNT(*) nodes,COUNT(DISTINCT tree_version) trees FROM raptor_nodes WHERE case_id=? AND owner=?').get(caseId,owner),
                graph:db.prepare('SELECT COUNT(*) chunks,COUNT(DISTINCT graph_version) graphs FROM research_graph WHERE case_id=? AND owner=?').get(caseId,owner),
            }}:{}),
            readyPaths,
            unavailablePaths,
            modelId: MATERIAL_MODEL_ID,
            dimensions: MATERIAL_DIMENSIONS,
            indexedDocuments: Number(documentsRow?.n ?? 0),
            indexedChunks: Number(chunksRow?.n ?? 0),
            activeGeneration,
            ...(reason ? { reason } : {})
        };
    }

    /**
     * 已发布、已授权材料的三路检索。
     */
    async function findChunks(input, predicate, args, hook) {
        if (!input.documentId || !input.revision) return [];
        assertOpen();
        const signal = materialSignal(hook);
        signal?.throwIfAborted();
        const rows = getDb().prepare(`SELECT kd.source_type AS sourceType,kd.case_id AS caseId
            FROM knowledge_documents kd WHERE kd.id=? AND kd.source_revision=?`).get(input.documentId, input.revision);
        if (!rows) return [];
        const scope = /^(legal|statute)$/u.test(rows.sourceType) ? 'legal'
            : /^(precedent|case_law)$/u.test(rows.sourceType) ? 'precedent' : 'case';
        if (scope === 'case' && input.caseId !== rows.caseId) return [];
        const auth = await beforeMaterialAbort(options.authorizeSearch?.({ scope, caseId: rows.caseId }, { ...hook, signal }), signal);
        signal?.throwIfAborted();
        const criteria = materialScope({ scope, caseId: rows.caseId, query: '', currentDocumentId: input.documentId,
            filter: { sourceRevision: input.revision }, authorizedCaseIds: auth?.authorizedCaseIds });
        const db = getDb();
        const chunks = db.prepare(`SELECT kc.id AS chunkId,kc.content AS quote,kc.char_start AS charStart
            ${FROM} WHERE ${criteria.where} AND (${predicate}) ORDER BY kc.chunk_index,kc.id`).all(...criteria.params, ...args);
        const positions = listChunkPositions(db, new Set(chunks.map(row => row.chunkId)));
        return chunks.map(row => ({ ...row, page: chunkPage(positions.get(row.chunkId)) }));
    }

    async function readSourcePage({ chunkId, revision, page, caseId } = {}, hook = {}) {
        assertOpen();
        const signal = materialSignal(hook);
        signal?.throwIfAborted();
        if (typeof chunkId !== 'string' || !chunkId || typeof revision !== 'string' || !revision ||
            typeof caseId !== 'string' || !caseId || !Number.isSafeInteger(page) || page < 1) {
            throw namedError('material_source_invalid', '需明确案卷、材料、版本和页号', 422);
        }
        const auth = await beforeMaterialAbort(options.authorizeSearch?.({ scope: 'case', caseId }, { ...hook, signal }), signal);
        if (!auth?.authorizedCaseIds?.includes(caseId) || !options.readSourcePage) {
            throw namedError('material_source_unavailable', '材料原件无源', 404);
        }
        const criteria = materialScope({ scope: 'case', caseId, query: '', filter: { sourceRevision: revision } });
        const db = getDb();
        const locate = db.prepare(`SELECT kd.source_document_id AS document,kc.content AS quote,kc.index_version AS indexVersion
            ${FROM} JOIN knowledge_chunk_positions kp ON kp.chunk_id=kc.id
            AND kp.document_id=kd.id AND kp.index_version=kd.current_index_version
            WHERE ${criteria.where} AND kc.id=? AND kp.page_number=? AND kd.source_document_id<>'' LIMIT 1`);
        const lookup = () => locate.get(...criteria.params, chunkId, page);
        const source = lookup();
        if (!source) throw namedError('material_source_unavailable', '原页无源或已换版', 404);
        const { document, quote, indexVersion } = source;
        const value = await beforeMaterialAbort(options.readSourcePage({ document, revision, page, caseId }, { ...hook, signal }), signal);
        signal?.throwIfAborted();
        if (lookup()?.indexVersion !== indexVersion || value.document !== document || value.revision !== revision || value.page !== page) {
            throw namedError('material_source_unavailable', '原页无源或已换版', 409);
        }
        return { ...value, chunkId, quote };
    }

    const activeSearches = new Map();
    async function search(input = {}, hook = {}) {
        assertOpen();
        if (!input.expanded) return runSearch(input,hook);
        const id = input.requestId;
        if (id && (typeof id !== 'string' || id.length > 100)) throw namedError('request_invalid','检索请求号无效',422);
        const key = id && JSON.stringify([new Headers(hook.headers).get('cookie'),id]);
        if (input.cancel) {
            const active = activeSearches.get(key);
            active?.abort();
            return {cancelled:Boolean(active)};
        }
        if (activeSearches.has(key)) throw namedError('search_pending','检索请求重复',409);
        const controller = new AbortController();
        const signal = hook.signal ? AbortSignal.any([controller.signal,hook.signal]) : controller.signal;
        if (key) activeSearches.set(key, controller);
        try {
            return await runSearch(input,{...hook,signal});
        } finally {
            if (key) activeSearches.delete(key);
        }
    }

    async function runSearch(input, hook) {
        const signal = materialSignal(hook);
        signal?.throwIfAborted();
        const scope = input.scope ?? 'current_case';
        const topK = input.topK ?? 20;
        const query = typeof input.query === 'string' ? input.query.trim() : '';
        if (!['current_case','case','legal','precedent','all'].includes(scope) ||
            !Number.isSafeInteger(topK) || topK < 1 || topK > 100 || !query || query.length > 1000 ||
            (['case','current_case'].includes(scope) && !input.caseId)) {
            throw namedError('materials_search_invalid', '请指定检索范围、查询和 1–100 条结果上限', 422);
        }
        const fieldQuery = query.match(/^(filename|caseNo|contact):\s*(.+)$/u);
        if (/^[A-Za-z]+:/u.test(query) && !fieldQuery) {
            throw namedError('materials_search_field_invalid', '检索字段无效', 422);
        }
        const field = fieldQuery && {
            name: fieldQuery[1],
            mode: /^".+"$/u.test(fieldQuery[2]) ? 'exact' : fieldQuery[2].includes('*') ? 'wildcard' : 'contains',
            value: fieldQuery[2].replace(/^"(.+)"$/u, '$1')
        };
        const authorization = options.authorizeSearch
            ? await options.authorizeSearch({ ...input, scope, query, field }, { ...hook, signal }) : {};
        signal?.throwIfAborted();
        const { authorizedCaseIds, records = [] } = authorization;
        const terms = query.replace(/第\s*[零〇一二两三四五六七八九十百千0-9]+\s*[条條](?:\s*之\s*[零〇一二两三四五六七八九十百千0-9]+)?/gu, '')
            .replace(/(?:人民币\s*)?\d+(?:[,，]\d{3})*(?:\.\d+)?\s*[万萬亿億]?\s*[元圆圓]/gu, '');
        const parsed = { ...input, scope, query, field, topK, authorizedCaseIds,
            constraintsOnly: Boolean((articleIdentifiers(query).length || amountIdentifiers(query).length) &&
                (!/[\p{L}\p{N}]/u.test(terms) || /^\d+(?:\.\d+)?[万萬亿億]$/u.test(terms.trim()))),
            recallTopK: input.pageDiversity || options.rerank ? Math.min(256, topK * 4) : topK };
        const db = getDb();
        const omitted=[];
        if (options.checkPublished && ['case','current_case','all'].includes(scope)) {
            const allowed=scope==='all'?authorizedCaseIds:[input.caseId];
            const rows=db.prepare(`SELECT id, case_id AS caseId,source_document_id AS document,source_revision AS revision
                FROM knowledge_documents WHERE (id LIKE 'qa-%' OR id LIKE 'scan-%') AND case_id IN (SELECT value FROM json_each(?))
                AND (? IS NULL OR id IN (SELECT value FROM json_each(?)))`).all(JSON.stringify(allowed??[]),
                    parsed.filter?.documentIds?1:null,JSON.stringify(parsed.filter?.documentIds??[]));
            for (const row of rows) {
                if (input.currentDocumentId && input.currentDocumentId!==row.id) continue;
                try { await options.checkPublished(row,{...hook,signal}); }
                catch (error) {
                    signal?.throwIfAborted();
                    if (![401,403,404,409].includes(error.status)) throw error;
                    omitted.push(row.id);
                }
            }
        }
        const criteria = materialScope(parsed);
        if(omitted.length){
            criteria.where+=' AND kd.id NOT IN (SELECT value FROM json_each(?))';
            criteria.params.push(JSON.stringify(omitted));
        }
        const rows = field && field.name !== 'filename' ? [] : listChunksInScope(db, criteria).filter(criteria.matches);
        const eligible = new Set();
        const allowedByCase = new Map();
        for (const row of rows) {
            eligible.add(row.chunkId);
            const allowed = allowedByCase.get(row.caseId) ?? new Set();
            allowed.add(row.chunkId);
            allowedByCase.set(row.caseId, allowed);
        }
        const expansion = queryExpand(input.query, field ? undefined : input.scenario);
        const recall = params => {
            let encoding;
            return hybridSearch(params, { db, signal, eligible, allowedByCase,
                adapter: createLanceDBAdapter(), locations: getVectorLocation,
                embeddings: () => encoding ??= encode({ texts: [params.query], kind: 'both' }, { signal }).then(({ rows }) => rows[0]),
                rerank: options.rerank, rerankTimeoutMs: options.rerankTimeoutMs });
        };
        const scan = input.expanded && !field && (input.scopeScan===true || /^(清点|盘点|逐份列出)/u.test(query));
        const result = scan ? {items:[],meta:{scope,topK,scopeScan:true}} : await beforeMaterialAbort(recall(parsed), signal);
        if (!input.expanded && expansion.applied && result.items.length < topK) {
            const extra = await beforeMaterialAbort(recall({ ...parsed, query: expansion.expandedQuery,
                constraintsOnly: false, pageDiversity: false }), signal);
            const seen = new Set(result.items.map(hit => hit.chunkId));
            const candidates = extra.items.filter(hit => !seen.has(hit.chunkId)).map(hit => ({ ...hit, candidateOrigin: 'expansion' }));
            result.items = [...result.items, ...candidates].slice(0, topK);
        }
        signal?.throwIfAborted();
        if (input.expanded && !field) {
            const plan = result.plan = {queries:scan?[query]:expandQueries(query),mode:scan?'scopeScan':exactQuestion(query)?'exact':'rules',
                reasons:[],semanticApplied:false,rerankApplied:false};
            const current = () => {
                const latest = listChunksInScope(db, criteria).filter(criteria.matches);
                const versions = new Map(latest.map(row=>[row.chunkId,row]));
                return latest.length === rows.length && rows.every(row=>{
                    const fresh = versions.get(row.chunkId);
                    return fresh && fresh.sourceRevision===row.sourceRevision && fresh.indexVersion===row.indexVersion;
                });
            };
            if (scan) {
                const selected = rows.sort((a,b)=>a.documentId.localeCompare(b.documentId) || a.chunkIndex-b.chunkIndex).slice(0,topK);
                const positions = listChunkPositions(db,new Set(selected.map(row=>row.chunkId)));
                result.items = selected.map(({metadata,...row})=>({...row,positions:positions.get(row.chunkId)??[],candidateOrigin:'scopeScan'}));
            } else {
                const collect = async queries => {
                    for (const term of queries) {
                        if (result.items.length >= topK) break;
                        const extra = await beforeMaterialAbort(recall({...parsed,query:term,constraintsOnly:false,pageDiversity:false}),signal);
                        plan.executed.push(term);
                        const ids = new Set(result.items.map(h=>h.chunkId));
                        for (const hit of extra.items) {
                            if (result.items.length>=topK) break;
                            if (eligible.has(hit.chunkId) && !ids.has(hit.chunkId)) {
                                result.items.push({...hit,candidateOrigin:'expansion'});
                                ids.add(hit.chunkId);
                            }
                        }
                    }
                };
                plan.executed=[query];
                await collect(plan.queries.slice(1));
                const local=plan.queries.length;
                if (options.reviewedRetrieval && hook.fromTool!==true && current()) {
                    await options.reviewedRetrieval({input:parsed,hits:result.items,plan,signal,headers:hook.headers,isCurrent:current});
                    signal.throwIfAborted();
                    await collect(plan.queries.slice(local));
                }
            }
            if (options.authorizeSearch) {
                const authorized = await options.authorizeSearch(parsed,{...hook,signal});
                if (scope==='all' && [...allowedByCase.keys()].some(id=>authorizedCaseIds?.includes(id) && !authorized.authorizedCaseIds?.includes(id))) {
                    throw namedError('material_scope_forbidden','检索范围授权已变更',403);
                }
            }
            if (!current()) throw namedError('material_revision_changed','材料已换版，请重新检索',409);
            if (['verify','quote','timeline'].includes(input.purpose)) {
                const ranked = rankByPurpose(result.items,{query,purpose:input.purpose,targetId:input.targetId});
                const duties = Array.isArray(input.duties) ? input.duties.filter(v=>typeof v==='string'&&v.trim()).slice(0,32) : [];
                plan.capsule={purpose:input.purpose,parts:applyPurposeBudget(ranked),duties:matchDuties(ranked,duties)};
            }
            plan.leads=extractEvidenceLeads(result.items);
            const returned=new Set(result.items.map(hit=>hit.chunkId));
            const unread=rows.filter(row=>!returned.has(row.chunkId));
            plan.unread={count:unread.length,documents:[...new Set(unread.map(row=>row.documentId))].slice(0,20)};
            if (plan.queries.length>=6 && unread.length) plan.reasons.push('query_budget_reached');
            result.meta.degradedReason=plan.reasons.join(',') || null;
            if(plan.rerankEnabled) {
                result.meta.rerankApplied=plan.rerankApplied;
                result.meta.rerankDegradedReason=plan.reasons.find(reason=>reason.includes('rerank')) ?? null;
            }
        }
        signal?.throwIfAborted();
        if (!input.expanded) Object.assign(result, expansion);
        result.items = result.items.map(hit => {
            const adjacent = hit.candidateOrigin === 'neighbor';
            const page = chunkPage(adjacent ? [hit.position] : hit.positions);
            const candidate = adjacent || scan || hit.candidateOrigin === 'expansion' ||
                (!field && !hit.content.includes(query) && !parsed.constraintsOnly);
            return { ...hit, document: hit.sourceDocumentId || null, revision: hit.sourceRevision || null,
                page, quote: hit.content, adjacent, candidate,
                ...(criteria.amounts.length ? { rankingExplanation: { exactAmountCents: criteria.amounts } } : {}) };
        });
        if(omitted.length) result.meta.coverage='restricted_or_unavailable';
        if (result.items.some(hit => hit.page === null)) result.degraded = 'page-index-missing';
        result.meta.effectiveTopK = result.items.length;
        if (records.length) {
            result.items = [...result.items, ...records].slice(0, topK);
            result.meta.effectiveTopK = result.items.length;
        }
        return result;
    }

    function getVectorLocation(caseId) {
        const location = getDb().prepare(`SELECT p.case_id AS caseId,g.root_path AS rootPath,g.generation,
            g.model_id AS modelId,g.dimensions FROM material_active_vectors p
            JOIN material_vector_generations g ON g.case_id=p.case_id AND g.generation=p.generation
            WHERE p.case_id=? AND g.status='ready'`).get(caseId);
        if (!location || location.dimensions !== MATERIAL_DIMENSIONS || location.modelId !== modelIdentity()) {
            throw namedError('vector_index_unavailable', '当前向量索引不可用', 503);
        }
        return { ...location, rootPath: resolve(location.rootPath), readOnly: true };
    }

    /** close：释放本插件 worker 与 DB（不动 KS 子进程） */
    async function close() {
        for (const controller of activeSearches.values()) controller.abort();
        if (closed) {
            return;
        }
        closed = true;
        setMaterialsService(null);
        setPausedStateDatabase(null);
        setIndexingCompletionStateWriter(null);
        try {
            await workerClient.dispose();
        }
        catch (error) {
            console.warn('[materials] worker 释放异常（忽略）：', error instanceof Error ? error.message : String(error));
        }
        if (db) {
            db.close();
            db = null;
        }
        tokenizerFn = null;
        tokenizerPromise = null;
    }

    /* ── A1253 调和入口（转写 doc_tasks.py；进程内活跃句柄登记=重启后新实例集合
       为空，旧 running 作业即「无活跃 worker」，可被 reconcileStuckJobs 收敛）── */
    const liveMaterialJobs = new Set();
    const truncateJobReason = (text) => String(text ?? '').slice(0, MATERIAL_JOB_ERROR_MAX);
    const jobById = (jobId) => getDb().prepare('SELECT * FROM material_jobs WHERE id = ?').get(String(jobId ?? ''));
    const stepsOf = (jobId) => getDb().prepare('SELECT * FROM material_job_steps WHERE job_id = ? ORDER BY seq').all(String(jobId ?? ''));
    /** 失败/partial 终写共用体：保因截断写入、终态不覆盖 failed/completed/partial
     *  （源 227–238 幂等；partial 扩展=「两成功一份 partial」如实语义不被迟到失败
     *  抹成 failed）、running/pending step 同步保因（completed step 不动=成功阶段保留）。 */
    function finalizeJob(jobId, { status, stage, code, message }) {
        const db = getDb();
        const nowMs = clock().getTime();
        const job = jobById(jobId);
        // 源 220–225 DoesNotExist 分支：作业已不存在，不伪造终态
        if (!job) return { status: 'error', jobId, message: 'material job not found' };
        if (job.status === 'failed' || job.status === 'completed' || job.status === 'partial') {
            return { status: 'noop', jobId, jobStatus: job.status };
        }
        const reason = truncateJobReason(message);
        db.exec('BEGIN');
        try {
            db.prepare(`UPDATE material_jobs SET status=?, stage=?, code=?, message=?, updated_at=?
                WHERE id=? AND status NOT IN ('failed','completed','partial')`)
                .run(status, String(stage ?? job.stage ?? ''), code == null ? null : String(code), reason, nowMs, job.id);
            db.prepare(`UPDATE material_job_steps SET status='failed', code=?, message=?, updated_at=?
                WHERE job_id=? AND status IN ('running','pending')`)
                .run(code == null ? null : String(code), reason, nowMs, job.id);
            db.exec('COMMIT');
        }
        catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
        liveMaterialJobs.delete(job.id);
        return { status, jobId: job.id, stage: String(stage ?? job.stage ?? ''), code: code ?? null };
    }

    /** beginMaterialJob({caseId, kind, steps})：登记持久摄取作业（attempt=1 首轮、
     *  status=running、进程内句柄登记）；steps=[名称或 {name,total}] 按 seq 落 pending。 */
    function beginMaterialJob({ caseId, kind = 'ingest', steps = ['scan', 'parse', 'recognize', 'publish'] } = {}) {
        assertOpen();
        if (!caseId || typeof caseId !== 'string') {
            throw namedError('material_job_invalid', 'beginMaterialJob 缺少 caseId', 422);
        }
        const db = getDb();
        const nowMs = clock().getTime();
        const id = generateId();
        db.exec('BEGIN');
        try {
            db.prepare(`INSERT INTO material_jobs(id,case_id,kind,status,attempt,stage,last_progress_at,created_at,updated_at)
                VALUES (?,?,?,'running',1,'',?,?,?)`).run(id, caseId, kind, nowMs, nowMs, nowMs);
            const insertStep = db.prepare(`INSERT INTO material_job_steps(job_id,name,seq,status,attempt,total,updated_at)
                VALUES (?,?,?,'pending',1,?,?)`);
            (Array.isArray(steps) ? steps : []).forEach((step, index) => {
                const name = typeof step === 'string' ? step : String(step?.name ?? '');
                if (!name) throw namedError('material_job_invalid', 'step 名不能为空', 422);
                insertStep.run(id, name, index + 1, typeof step === 'object' && Number(step.total) > 0 ? Number(step.total) : 0, nowMs);
            });
            db.exec('COMMIT');
        }
        catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
        liveMaterialJobs.add(id);
        return { jobId: id, attempt: 1 };
    }

    /** stepProgress(jobId, stepName, {progress, total})：进度心跳（last_progress_at 刷新）。
     *  只有仍 running 的作业才写（迟到心跳不复活已调和作业）。 */
    function stepProgress(jobId, stepName, counts = {}) {
        assertOpen();
        const job = jobById(jobId);
        if (!job || job.status !== 'running') return { status: 'noop', jobId };
        const db = getDb();
        const nowMs = clock().getTime();
        db.exec('BEGIN');
        try {
            db.prepare(`UPDATE material_jobs SET last_progress_at=?, updated_at=? WHERE id=? AND status='running'`)
                .run(nowMs, nowMs, job.id);
            db.prepare(`UPDATE material_job_steps SET progress=COALESCE(?,progress), total=COALESCE(?,total),
                    status=CASE WHEN status='pending' THEN 'running' ELSE status END, updated_at=?
                WHERE job_id=? AND name=?`)
                .run(counts.progress == null ? null : Number(counts.progress), counts.total == null ? null : Number(counts.total),
                    nowMs, job.id, String(stepName ?? ''));
            db.exec('COMMIT');
        }
        catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
        return { status: 'ok', jobId: job.id };
    }

    /** markStepCompleted(jobId, stepName, attempt)：CAS(id+attempt+running)——迟到旧
     *  attempt 的成功不得覆盖取消/新 attempt；产物已由调用方验真后才能调用。 */
    function markStepCompleted(jobId, stepName, attempt) {
        assertOpen();
        const db = getDb();
        const nowMs = clock().getTime();
        const update = db.prepare(`UPDATE material_job_steps SET status='completed', updated_at=?
            WHERE job_id=? AND name=? AND attempt=?
              AND EXISTS(SELECT 1 FROM material_jobs WHERE id=? AND status='running' AND attempt=?)`)
            .run(nowMs, String(jobId ?? ''), String(stepName ?? ''), Number(attempt), String(jobId ?? ''), Number(attempt));
        if (Number(update.changes) === 0) return { status: 'noop', jobId, step: String(stepName ?? '') };
        db.prepare('UPDATE material_jobs SET last_progress_at=?, updated_at=? WHERE id=?').run(nowMs, nowMs, String(jobId ?? ''));
        return { status: 'completed', jobId: String(jobId ?? ''), step: String(stepName ?? '') };
    }

    /** markJobFailed(jobId, {stage, code, message})：保因写入、终态不覆盖（源 112–154 +
     *  227–238）。 */
    function markJobFailed(jobId, detail = {}) {
        assertOpen();
        return finalizeJob(jobId, { status: 'failed', ...detail });
    }

    /** markJobPartial(jobId, {stage, code, message})：部分完成（成功阶段产物保留+失败
     *  保因原样），终态不覆盖规则同 markJobFailed。 */
    function markJobPartial(jobId, detail = {}) {
        assertOpen();
        return finalizeJob(jobId, { status: 'partial', ...detail });
    }

    /** markJobFailedOnChainError(jobId, {code, message})：链上错误 errback（源 195–249
     *  link_error 同位）——幂等终态 noop；否则保因落 failed 并联动把 running/pending
     *  下游 step 一并标 failed（不运行不假完成）。 */
    function markJobFailedOnChainError(jobId, detail = {}) {
        assertOpen();
        return finalizeJob(jobId, { stage: 'chain', code: 'material_job_chain_error', ...detail, status: 'failed' });
    }

    /** reconcileStuckJobs({now, staleMs, batchCap})：分批调和（源 253–334）——running、
     *  心跳过期且本进程无活跃句柄的作业按同谓词 CAS 收敛为 interrupted；completed step
     *  保留、running step 标 interrupted。返回 {reconciled, capped}（fetch cap+1 探测）。 */
    function reconcileStuckJobs({ now = clock().getTime(), staleMs = MATERIAL_JOB_STALE_MS, batchCap = MATERIAL_JOB_RECONCILE_CAP } = {}) {
        assertOpen();
        const db = getDb();
        const cutoff = now - staleMs;
        // 先按源谓词取候选、再排除本进程活跃句柄（活跃作业不占 cap 名额——它们不是 stuck），
        // 之后才按 batchCap 截批（fetch 超额探测 capped 的语义保持：超额部分留给下次）
        const candidates = db.prepare(`SELECT id FROM material_jobs WHERE status='running' AND last_progress_at < ?
            ORDER BY last_progress_at`).all(cutoff).map((row) => row.id).filter((id) => !liveMaterialJobs.has(id));
        const capped = candidates.length > batchCap;
        const batch = capped ? candidates.slice(0, batchCap) : candidates;
        let reconciled = 0;
        for (const id of batch) {
            if (liveMaterialJobs.has(id)) continue; // 本进程仍持有活跃句柄的不调和
            // 源 305–314：逐条同谓词 re-check CAS，迟到完成/并发调和不会双写
            const update = db.prepare(`UPDATE material_jobs
                SET status='interrupted', code=COALESCE(code,'material_job_interrupted'),
                    message=COALESCE(message,'上次进程中断；已完成阶段保留，可重试失败段'), updated_at=?
                WHERE id=? AND status='running' AND last_progress_at < ?`).run(now, id, cutoff);
            if (Number(update.changes) === 0) continue;
            db.prepare(`UPDATE material_job_steps SET status='interrupted', updated_at=? WHERE job_id=? AND status='running'`)
                .run(now, id);
            reconciled += 1;
        }
        return { reconciled, capped };
    }

    /** retryFailedSteps(jobId)：重试只重跑失败阶段——非 completed step 重置 pending 并
     *  跟进新 attempt（completed step 与产物保留不动）；作业回 queued 待执行段领取。
     *  活跃作业不重入。 */
    function retryFailedSteps(jobId) {
        assertOpen();
        const job = jobById(jobId);
        if (!job) throw namedError('material_job_not_found', '找不到材料摄取作业', 404);
        if (job.status === 'running' || liveMaterialJobs.has(job.id)) {
            return { status: 'noop', jobId: job.id, jobStatus: job.status, attempt: job.attempt };
        }
        const db = getDb();
        const nowMs = clock().getTime();
        const nextAttempt = job.attempt + 1;
        db.exec('BEGIN');
        try {
            db.prepare(`UPDATE material_job_steps SET status='pending', attempt=?, code=NULL, message=NULL, updated_at=?
                WHERE job_id=? AND status <> 'completed'`).run(nextAttempt, nowMs, job.id);
            db.prepare(`UPDATE material_jobs SET status='queued', attempt=?, stage='', code=NULL, message=NULL,
                    last_progress_at=?, updated_at=? WHERE id=?`).run(nextAttempt, nowMs, nowMs, job.id);
            db.exec('COMMIT');
        }
        catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
        return { status: 'queued', jobId: job.id, attempt: nextAttempt };
    }

    /** resumeMaterialJob(jobId)：执行段领取面——queued（新建/重试后）作业置回 running
     *  并登记本进程句柄；running 且已有句柄的不重入。无此领取则重试后作业无法进入执行。 */
    function resumeMaterialJob(jobId) {
        assertOpen();
        const job = jobById(jobId);
        if (!job) throw namedError('material_job_not_found', '找不到材料摄取作业', 404);
        if (job.status === 'running' && liveMaterialJobs.has(job.id)) {
            return { status: 'noop', jobId: job.id, attempt: job.attempt };
        }
        getDb().prepare(`UPDATE material_jobs SET status='running', updated_at=? WHERE id=? AND status='queued'`)
            .run(clock().getTime(), job.id);
        liveMaterialJobs.add(job.id);
        return { status: 'running', jobId: job.id, attempt: job.attempt };
    }

    /** completeMaterialJob(jobId, {stage})：全阶段完成才标 completed（没产物/仍有未完
     *  阶段 → 具名拒绝，partial 由调用方按 counts 走 markJobPartial 保因落）。 */
    function completeMaterialJob(jobId, { stage } = {}) {
        assertOpen();
        const job = jobById(jobId);
        if (!job) throw namedError('material_job_not_found', '找不到材料摄取作业', 404);
        const steps = stepsOf(job.id);
        const finished = steps.filter((step) => step.status === 'completed').length;
        const unfinished = steps.filter((step) => ['pending', 'running', 'failed', 'interrupted'].includes(step.status)).length;
        if (finished === 0 || unfinished > 0) {
            throw namedError('material_job_not_complete', `作业未完成（完成 ${finished}/${steps.length}），不能标 completed`, 409);
        }
        const nowMs = clock().getTime();
        getDb().prepare(`UPDATE material_jobs SET status='completed', stage=COALESCE(?,stage), code=NULL, message=NULL,
                last_progress_at=?, updated_at=? WHERE id=? AND status='running'`)
            .run(stage ?? null, nowMs, nowMs, job.id);
        liveMaterialJobs.delete(job.id);
        return { status: 'completed', jobId: job.id, steps: steps.length };
    }

    /** materialJobStatus(jobId)：UI/断言读面（job+steps；不含产物正文）。 */
    function materialJobStatus(jobId) {
        assertOpen();
        const job = jobById(jobId);
        if (!job) throw namedError('material_job_not_found', '找不到材料摄取作业', 404);
        return {
            id: job.id, caseId: job.caseId, kind: job.kind, status: job.status, attempt: job.attempt,
            stage: job.stage, code: job.code, message: job.message, lastProgressAt: job.last_progress_at,
            createdAt: job.created_at, updatedAt: job.updated_at,
            steps: stepsOf(job.id).map((step) => ({
                name: step.name, seq: step.seq, status: step.status, attempt: step.attempt,
                code: step.code, message: step.message, progress: step.progress, total: step.total,
            })),
        };
    }

    const service = {
        async calr(input, { tenant, signal }) {
            assertOpen();
            signal?.throwIfAborted();
            const caseId = 'public-calr:' + tenant;
            if (input.action === 'import') {
                const { law, articles } = input;
                const valid = value => typeof value === 'string' && value.trim() && value.length <= 256;
                if (input.publicAuthorized !== true || !law || !['CALR','public'].includes(law.source) ||
                    ![law.country,law.lawId,law.language,law.version,law.title].every(valid) ||
                    !/^[A-Z]{2,3}$/.test(law.country) || typeof law.enabled !== 'boolean' ||
                    !Array.isArray(law.titles) || !law.titles.every(valid) ||
                    !Array.isArray(articles) || articles.length > 5000 || articles.some(a => !valid(a?.no) ||
                        !Number.isSafeInteger(a.dupIndex)||a.dupIndex<1||typeof a.original !== 'string'||
                        typeof a.translation !== 'string'||!Array.isArray(a.paragraphs)))
                    throw namedError('calr_invalid','仅可导入明确获准的公开法源',422);
                // This route is also callable directly. Keep the public source contract closed
                // before persisting metadata that the legal reader will merge into a citation.
                const reject = () => { throw namedError('calr_invalid','公开原文、出处或条款定位无效',422); };
                const closed = (value, fields) => value && Object.keys(value).every(key => fields.includes(key));
                const lawFields = ['source','country','countryName','lawId','language','title','titles','version',
                    'sourceUrl','effectiveDate','versionDate','validThrough','amendedDate','coverage','enabled'];
                if (!closed(law,lawFields) || !law.titles.includes(law.title) ||
                    Object.entries(law).some(([key,v]) => !['titles','enabled'].includes(key) && typeof v!=='string')) reject();
                if (law.sourceUrl) {
                    let source;
                    try { source = new URL(law.sourceUrl); } catch { reject(); }
                    if (!['http:','https:'].includes(source.protocol) || source.username || source.password) reject();
                }
                if (!articles.length && !['catalog','metadata_only','directory'].includes(law.coverage)) reject();
                const seen = new Set();
                for (const article of articles) {
                    const number = article.no.normalize('NFKC').replace(/[๐-๙]/g,c=>String(c.charCodeAt(0)-0xE50)).trim().replace(/\s+/g,' ').toLowerCase();
                    const pair = JSON.stringify([number,article.dupIndex]);
                    if (seen.has(pair) || !closed(article,['no','dupIndex','lang','heading','noLabel','original','translation','paragraphs']) ||
                        !valid(article.lang) || typeof article.heading!=='string' || !valid(article.noLabel) ||
                        article.paragraphs.some(part => !closed(part,['no','original','translation']) || !valid(part.no) ||
                            typeof part.original!=='string' || !part.original.trim() || !article.original.includes(part.original) ||
                            typeof part.translation!=='string')) reject();
                    seen.add(pair);
                }
                const identity = [caseId,law.source,law.country,law.lawId,law.version,law.language];
                const documentId = 'calr:' + Buffer.from(JSON.stringify(identity)).toString('base64url');
                const chunks = [{ content:law.title, metadata:{law} }, ...articles.map(({original,...fields}) =>
                    ({ content:original || ('原文缺失 · '+fields.no),
                       metadata:{articleNumber:fields.no,fields,hasOriginal:!!original} }))];
                return commitIndex({documentId,caseId,sourceRevision:generateId(),sourceDocumentId:documentId,
                    title:law.title,sourceType:'calr',chunks,
                    positions:articles.map((a,i)=>({chunkIndex:i+1,paragraphIndex:i+1,anchorText:a.no,contentSource:'calr'}))
                },{signal});
            }
            const query = 'SELECT d.id,d.source_revision AS revision,c.chunk_index AS sequence,c.content,c.metadata '+
                'FROM knowledge_documents d JOIN knowledge_chunks c ON c.document_id=d.id AND c.index_version=d.current_index_version '+
                "WHERE d.case_id=? AND c.case_id=d.case_id AND d.source_type='calr' AND d.status='indexed' ";
            if(input.action==='keywords') {
                if(typeof input.keyword!=='string'||input.keyword.length>160||!/^[A-Z]{2,3}$/.test(input.country))
                    throw namedError('calr_query_invalid','需要词和明确法域',422);
                const expression=buildFtsQuery(input.keyword,{cjkSplit:true});
                if(!expression)return {hits:[]};
                const hits=getDb().prepare('SELECT d.id,c.chunk_index AS seq,d.source_revision AS revision FROM '+FTS_TABLE+
                    ' f JOIN knowledge_chunks c ON c.id=f.chunk_id AND c.case_id=f.case_id '+
                    'JOIN knowledge_documents d ON d.id=c.document_id AND d.current_index_version=c.index_version '+
                    'JOIN knowledge_chunks h ON h.document_id=d.id AND h.index_version=d.current_index_version AND h.chunk_index=0 '+
                    "WHERE d.source_type='calr' AND d.status='indexed' AND d.case_id=? AND c.case_id=d.case_id AND "+
                    "json_extract(h.metadata,'$.law.country')=? AND json_extract(h.metadata,'$.law.enabled')=1 AND "+
                    FTS_TABLE+' MATCH ? ORDER BY f.rank LIMIT 500').all(caseId,input.country,expression);
                return {hits};
            }
            if (input.action === 'catalog') {
                const rows=getDb().prepare(query+'AND c.chunk_index=0 ORDER BY d.id').all(caseId);
                return {namespace:caseId,laws:rows.map(r=>({...JSON.parse(r.metadata).law,materialId:r.id,materialRevision:r.revision}))};
            }
            if (input.action !== 'read' || typeof input.materialId !== 'string' || typeof input.materialRevision !== 'string')
                throw namedError('calr_invalid','缺少法源定位',422);
            const rows=getDb().prepare(query+'AND d.id=? AND d.source_revision=? AND c.chunk_index>0 ORDER BY c.chunk_index')
                .all(caseId,input.materialId,input.materialRevision);
            return {articles:rows.map(r=>{
                const {fields,hasOriginal}=JSON.parse(r.metadata);
                return {...fields,original:hasOriginal?r.content:'',sequence:r.sequence};
            })};
        },
        search,
        readSourcePage,
        qaHistory(owner, caseId, id, record) {
            const db=getDb();
            db.exec(`CREATE TABLE IF NOT EXISTS knowledge_qa_message(
                id TEXT PRIMARY KEY, owner TEXT NOT NULL, case_id TEXT NOT NULL, updated INTEGER NOT NULL, attachment TEXT NOT NULL)`);
            if (record) {
                const result=db.prepare(`INSERT INTO knowledge_qa_message VALUES(?,?,?,?,?)
                    ON CONFLICT(id) DO UPDATE SET updated=excluded.updated,attachment=excluded.attachment
                    WHERE owner=excluded.owner AND case_id=excluded.case_id`).run(id,owner,caseId,Date.now(),JSON.stringify(record));
                if (!result.changes) throw namedError('qa_unavailable','消息不可用',404);
                return;
            }
            if (!id) return db.prepare('SELECT id,updated FROM knowledge_qa_message WHERE owner=? AND case_id=? ORDER BY updated DESC').all(owner,caseId);
            const row=db.prepare('SELECT attachment FROM knowledge_qa_message WHERE owner=? AND case_id=? AND id=?').get(owner,caseId,id);
            if (!row) throw namedError('qa_unavailable','消息不可用',404);
            return JSON.parse(row.attachment);
        },
        async publishedScope({ caseId, documentIds, metadataOnly, pin, offset = 0, char = 0 }, hook) {
            assertOpen();
            const auth = await options.authorizeSearch({ scope:'case', caseId }, hook);
            hook.signal?.throwIfAborted();
            if (!auth?.authorizedCaseIds?.includes(caseId)) throw namedError('material_scope_forbidden','案卷不可用',403);
            const db = getDb();
            const documents = db.prepare(`SELECT id,title,status,current_index_version AS indexVersion,source_revision AS revision,
                source_document_id AS sourceDocId,chunk_count AS chunks,
                (SELECT json_extract(c.metadata,'$.profile') FROM knowledge_chunks c WHERE c.document_id=knowledge_documents.id
                  AND c.index_version=knowledge_documents.current_index_version AND c.chunk_index=0 AND json_valid(c.metadata) LIMIT 1)
                  AS metadata FROM knowledge_documents
                WHERE case_id=? AND source_type IN ('file','case','document','evidence') AND
                 (? IS NULL OR id IN (SELECT value FROM json_each(?))) ORDER BY id`)
                .all(caseId,documentIds ? 1 : null,JSON.stringify(documentIds ?? []));
            for(const document of documents) {
                document.profile=JSON.parse(document.metadata||'{}');
                delete document.metadata;
            }
            if (documentIds && documents.length !== documentIds.length) throw namedError('material_unavailable','选件已变更',404);
            if (pin && JSON.stringify(documents)!==JSON.stringify(pin)) throw namedError('scope_revision_changed','材料已换版，请重新固定范围',409);
            if(metadataOnly)return {documents};
            const { where, params } = materialScope({scope:'case',caseId,query:'',filter:{documentIds}});
            const total = db.prepare(`SELECT count(*) AS n ${FROM} WHERE ${where}`).get(...params).n;
            const rows = db.prepare(`SELECT kd.id AS documentId,kd.title,kd.source_revision AS sourceRevision,
                kd.source_document_id AS sourceDocId,kc.id AS chunkId,kc.chunk_index AS seq,kc.content
                ${FROM} WHERE ${where} ORDER BY kd.id,kc.chunk_index,kc.id LIMIT 120 OFFSET ?`).iterate(...params,offset);
            const items = [];
            let remaining=12000;
            for (const row of rows) {
                const text=row.content.slice(char);
                if (items.length && text.length>remaining) break;
                let end=char+Math.min(remaining,text.length);
                if (/[\uD800-\uDBFF]/u.test(row.content[end-1]) && end<row.content.length) end--;
                items.push({...row,content:row.content.slice(char,end),start:char,end});
                if (end<row.content.length) { char=end; break; }
                remaining-=text.length;
                offset++;
                char=0;
                if (!remaining) break;
            }
            const positions=listChunkPositions(db,new Set(items.map(row=>row.chunkId)));
            for(const row of items) row.positions=positions.get(row.chunkId)??[];
            return {documents,total,items,offset,char};
        },
        findChunkByHeading: (input, hook = {}) => {
            if (!Array.isArray(input.headingPath) || !input.headingPath.length) return Promise.resolve([]);
            const predicates = input.headingPath.map((_, index) => `json_extract(kc.heading_path,'$[${index}]')=?`);
            return findChunks(input, predicates.join(' AND '), input.headingPath, hook);
        },
        findChunkByArticle: (input, hook = {}) => findChunks(input, 'kc.article_number=?', [input.articleNumber], hook),
        encode,
        scanDatabase:getDb,
        commitIndex,
        rebuildVectors,
        status,
        beginMaterialJob,
        stepProgress,
        markStepCompleted,
        markJobFailed,
        markJobPartial,
        markJobFailedOnChainError,
        reconcileStuckJobs,
        retryFailedSteps,
        resumeMaterialJob,
        completeMaterialJob,
        materialJobStatus,
        // P12-W20 (A1256) ingestion source catalog & job monitor
        registerIngestionSource: (input) => registerIngestionSource(getDb(), input),
        listIngestionSources: (opts) => listIngestionSources(getDb(), opts),
        setSourceActive: (idOrName, active) => setSourceActive(getDb(), idOrName, active),
        recordIngestionJob: (input) => recordIngestionJob(getDb(), input),
        listIngestionJobs: (opts) => listIngestionJobs(getDb(), opts),
        retryIngestionJob: (jobId) => retryIngestionJob(getDb(), jobId),
        close,
        /** 诊断面：模型目录与 SparseEncoder（sourceManager_adapter 注入面） */
        __diagnostics: {
            sparseEncoder,
            modelManagerAdapter,
            resolveVectorRoot
        }
    };
    // 装配：sparseEmbedding.encodeSparseForChunk 经 materials.encode 取稀疏
    setMaterialsService(service);
    return service;
}

/* ── P12-W20 追加导出（A1256）：IngestionSource 与摄取监视分页/重试纯函数 ── */

function resolveIngestionDb(target) {
    if (target && typeof target.prepare === 'function') {
        target.exec(INGESTION_DDL);
        return { db: target, close: () => {} };
    }
    if (target && typeof target.scanDatabase === 'function') {
        const d = target.scanDatabase();
        d.exec(INGESTION_DDL);
        return { db: d, close: () => {} };
    }
    const db = openMaterialsDatabase(typeof target === 'string' ? { dataDir: target } : (target ?? {}));
    return { db, close: () => db.close() };
}

function mapSourceRow(r) {
    if (!r) return null;
    return {
        id: r.id,
        name: r.name,
        type: r.type,
        config_ref: r.config_ref ?? null,
        active: Boolean(r.active),
        creator: r.creator,
        note: r.note ?? '',
        created_at: r.created_at,
        updated_at: r.updated_at,
    };
}

function mapIngestionJobRow(r) {
    if (!r) return null;
    return {
        id: r.id,
        source_id: r.source_id,
        batch_id: r.batch_id,
        doc_owner: r.doc_owner,
        doc_id: r.doc_id,
        filename: r.filename ?? '',
        version: r.version ?? '1',
        pages: r.pages === null || r.pages === undefined ? null : Number(r.pages),
        bytes: r.bytes === null || r.bytes === undefined ? null : Number(r.bytes),
        status: r.status,
        started_at: r.started_at ?? null,
        finished_at: r.finished_at ?? null,
        duration_ms: r.duration_ms === null || r.duration_ms === undefined ? null : Number(r.duration_ms),
        error: r.error ?? null,
        attempt: Number(r.attempt ?? 1),
        is_derived: Boolean(r.is_derived),
        retryable: r.status === 'failed' || r.status === 'interrupted',
        created_at: r.created_at,
        updated_at: r.updated_at,
    };
}

/** 登记摄取来源（唯一名冲突具名 409；登记不自动 crawl/外发）。 */
export function registerIngestionSource(target, input = {}) {
    const name = String(input?.name ?? '').trim();
    if (!name) throw namedError('ingestion_source_name_required', '来源名称 name 必填', 400);
    const { db, close } = resolveIngestionDb(target);
    try {
        const dup = db.prepare('SELECT id FROM ingestion_source WHERE name = ?').get(name);
        if (dup) throw namedError('ingestion_source_conflict', `摄取来源名称已存在：${name}`, 409);
        const now = new Date().toISOString();
        const id = input.id ? String(input.id).trim() : `src_${generateId()}`;
        const type = String(input.type ?? 'manual').trim() || 'manual';
        const configRef = input.config_ref ?? input.configRef ?? null;
        const creator = String(input.creator ?? 'local').trim() || 'local';
        const note = String(input.note ?? '').trim();
        const active = input.active === false ? 0 : 1;
        db.prepare(`INSERT INTO ingestion_source(id,name,type,config_ref,active,creator,note,created_at,updated_at)
            VALUES (?,?,?,?,?,?,?,?,?)`)
            .run(id, name, type, configRef == null ? null : String(configRef), active, creator, note, now, now);
        return mapSourceRow(db.prepare('SELECT * FROM ingestion_source WHERE id = ?').get(id));
    } finally {
        close();
    }
}

/** 列摄取来源（可选 activeOnly）。 */
export function listIngestionSources(target, { activeOnly = false } = {}) {
    const { db, close } = resolveIngestionDb(target);
    try {
        const sql = activeOnly
            ? 'SELECT * FROM ingestion_source WHERE active = 1 ORDER BY created_at DESC, name ASC'
            : 'SELECT * FROM ingestion_source ORDER BY created_at DESC, name ASC';
        return db.prepare(sql).all().map(mapSourceRow);
    } finally {
        close();
    }
}

/** 停用/启用摄取来源：setSourceActive(target, idOrName, false) 只停用，不删行不删 job。 */
export function setSourceActive(target, idOrName, active) {
    const key = String(idOrName ?? '').trim();
    if (!key) throw namedError('ingestion_source_id_required', '来源 id 或 name 必填', 400);
    const { db, close } = resolveIngestionDb(target);
    try {
        const now = new Date().toISOString();
        const flag = active ? 1 : 0;
        const info = db.prepare('UPDATE ingestion_source SET active = ?, updated_at = ? WHERE id = ? OR name = ?')
            .run(flag, now, key, key);
        if (Number(info.changes) === 0) throw namedError('ingestion_source_not_found', `未找到摄取来源：${key}`, 404);
        return mapSourceRow(db.prepare('SELECT * FROM ingestion_source WHERE id = ? OR name = ?').get(key, key));
    } finally {
        close();
    }
}

/** 记录一条摄取作业（pages/bytes 未知保 null，不补 0；derived 标记用于区分原件数）。 */
export function recordIngestionJob(target, input = {}) {
    const sourceId = String(input.source_id ?? input.sourceId ?? '').trim();
    if (!sourceId) throw namedError('ingestion_job_source_required', 'sourceId 必填', 400);
    const { db, close } = resolveIngestionDb(target);
    try {
        const now = new Date().toISOString();
        const id = input.id ? String(input.id).trim() : `job_${generateId()}`;
        const batchId = String(input.batch_id ?? input.batchId ?? `batch_${generateId()}`);
        const docOwner = String(input.doc_owner ?? input.docOwner ?? 'local');
        const docId = String(input.doc_id ?? input.docId ?? id);
        const filename = String(input.filename ?? '');
        const version = String(input.version ?? '1');
        const pages = input.pages === undefined || input.pages === null ? null : Number(input.pages);
        const bytes = input.bytes === undefined || input.bytes === null ? null : Number(input.bytes);
        const status = String(input.status ?? 'queued');
        const startedAt = input.started_at ?? input.startedAt ?? null;
        const finishedAt = input.finished_at ?? input.finishedAt ?? null;
        const durationMs = input.duration_ms ?? input.durationMs ?? (
            startedAt && finishedAt ? Math.max(0, Date.parse(finishedAt) - Date.parse(startedAt)) : null
        );
        const error = input.error == null ? null : String(input.error);
        const isDerived = input.is_derived || input.isDerived ? 1 : 0;
        db.prepare(`INSERT INTO ingestion_job(
            id,source_id,batch_id,doc_owner,doc_id,filename,version,pages,bytes,
            status,started_at,finished_at,duration_ms,error,attempt,is_derived,created_at,updated_at
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)`)
            .run(id, sourceId, batchId, docOwner, docId, filename, version, pages, bytes,
                status, startedAt, finishedAt, durationMs, error, isDerived, now, now);
        return mapIngestionJobRow(db.prepare('SELECT * FROM ingestion_job WHERE id = ?').get(id));
    } finally {
        close();
    }
}

/** 分页查询摄取作业（未知 pages/bytes 返 null；failed/interrupted 标 retryable:true；
 *  originalDocCount 不计派生 summary 行）。 */
export function listIngestionJobs(target, { sourceId, status, owner, page = 1, pageSize = 20 } = {}) {
    const safePage = Math.max(1, Number(page) || 1);
    const safeSize = Math.max(1, Math.min(200, Number(pageSize) || 20));
    const offset = (safePage - 1) * safeSize;
    const { db, close } = resolveIngestionDb(target);
    try {
        const where = [];
        const params = [];
        if (sourceId) { where.push('source_id = ?'); params.push(String(sourceId)); }
        if (status) { where.push('status = ?'); params.push(String(status)); }
        if (owner) { where.push('doc_owner = ?'); params.push(String(owner)); }
        const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
        const totalRow = db.prepare(`SELECT COUNT(*) AS n FROM ingestion_job ${clause}`).get(...params);
        const origRow = db.prepare(`SELECT COUNT(*) AS n FROM ingestion_job ${clause ? clause + ' AND' : 'WHERE'} is_derived = 0`).get(...params);
        const derivedRow = db.prepare(`SELECT COUNT(*) AS n FROM ingestion_job ${clause ? clause + ' AND' : 'WHERE'} is_derived = 1`).get(...params);
        const items = db.prepare(
            `SELECT * FROM ingestion_job ${clause} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`
        ).all(...params, safeSize, offset).map(mapIngestionJobRow);
        return {
            items,
            total: Number(totalRow?.n ?? 0),
            page: safePage,
            pageSize: safeSize,
            originalDocCount: Number(origRow?.n ?? 0),
            derivedCount: Number(derivedRow?.n ?? 0),
        };
    } finally {
        close();
    }
}

/** 仅重试失败或中断的摄取作业（不影响其他行；running/completed 具名 409）。 */
export function retryIngestionJob(target, jobId) {
    const id = String(jobId ?? '').trim();
    if (!id) throw namedError('ingestion_job_id_required', 'jobId 必填', 400);
    const { db, close } = resolveIngestionDb(target);
    try {
        const row = db.prepare('SELECT * FROM ingestion_job WHERE id = ?').get(id);
        if (!row) throw namedError('ingestion_job_not_found', `未找到摄取作业：${id}`, 404);
        if (row.status !== 'failed' && row.status !== 'interrupted') {
            throw namedError('ingestion_job_not_retryable', `仅失败或中断的作业可重试（当前状态：${row.status}）`, 409);
        }
        const now = new Date().toISOString();
        db.prepare(`UPDATE ingestion_job
            SET status = 'queued', error = NULL, attempt = attempt + 1, updated_at = ?
            WHERE id = ? AND status IN ('failed', 'interrupted')`)
            .run(now, id);
        return mapIngestionJobRow(db.prepare('SELECT * FROM ingestion_job WHERE id = ?').get(id));
    } finally {
        close();
    }
}
