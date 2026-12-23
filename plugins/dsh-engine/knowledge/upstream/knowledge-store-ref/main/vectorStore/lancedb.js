/**
 * 向量存储 — LanceDB 实现（面向四层知识模型）（P05-W09 适配版）
 *
 * 架构决策 1.1：LanceDB（主）+ sqlite-vec（降级）
 * 架构决策 1.4：LanceDB 是可重建的检索加速层，不承担业务主真相职责
 * ARCH-8 懒初始化：不在应用启动时初始化，首次调用 initialize() 时才触发
 *
 * P05-W09 三处固定边界（KNOWLEDGE-MATERIALS-BOUNDARIES-01）：
 * (a) 连接路径直接用 fixed rootPath（materials/P05-W10 getVectorLocation 的返回值，
 *     形如 material-vectors/<encodeURIComponent(caseId)>/<generation>），
 *     删除原 `const DOC_WORKER_WORKSPACE_SUBDIR = '.doc_worker-workspace';` 拼接；
 * (b) _tables/_initPromises/_caseWorkspaceMap 与 sparse 缓存 key 全改
 *     resolvedRoot+caseId+generation 复合键（原 `_tables.has(caseId)` 单 caseId 键删除，
 *     `_tables.set(caseId, table)` 改复合键），不同 root/generation 不串缓存；
 * (c) 删除原 schema 错误 dropTable 重建分支（会清全案），改抛 VECTOR_SCHEMA_MISMATCH，
 *     由 materials.rebuildVectors 建新 generation 全量回填后短事务切
 *     material_active_vectors，旧代保留到无读者再清；
 * - 保显式 Arrow sparse 可变长 List 列；
 * - sparse 读取错误抛具名错误 SPARSE_READ_FAILED，不得 return []。
 */
import { existsSync, mkdirSync } from 'fs';
import { getEmbeddingDimensions, isValidChunkId } from './index.js';
import { buildLanceRecord, buildLanceInitRecord } from './lancedbSparse.shared.js';
import { SPARSE_INDICES_COLUMN, SPARSE_VECTOR_COLUMN, needsSparseColumnMigration, readSparseFieldsSafely } from './lancedbSparse.shared.js';
import { rankSparseRows } from './lancedbSparseSearch.shared.js';
import { buildSparseCacheKey, createSparseRowCache } from './lancedbSparseCache.shared.js';
// ─── 常量定义 ─────────────────────────────────────────────────────────────
/** 按复合键（resolvedRoot|caseId|generation）缓存的数据库连接 */
const _dbConnections = new Map();
/** 按复合键缓存的表 */
const _tables = new Map();
/** 按复合键缓存的初始化 Promise（防止并发初始化） */
const _initPromises = new Map();
/** caseId → resolvedRoot 反向映射，用于按 root 清理时精确删除 */
const _caseWorkspaceMap = new Map();
/**
 * 案件级 sparse 行缓存（Story 1.6）
 *
 * `searchSparse` 的整表扫描与 topK 无关，同一案件反复检索时完全是重复 IO。
 * 失效由写路径显式触发，不在读路径做校验。
 */
const _sparseRowCache = createSparseRowCache();
/**
 * 缓存代数：写路径失效时自增。
 * 读表是异步的，扫描期间可能发生写入/删除，代数变化即表示这批行已过期，不再写入缓存。
 */
let _sparseCacheGeneration = 0;
// ─── 工具函数 ─────────────────────────────────────────────────────────────
/**
 * 构造复合缓存键：resolvedRoot+caseId+generation。
 * 不同 root/generation 的同名 caseId 不串缓存。
 */
function tableCacheKey(resolvedRoot, caseId, generation) {
    return `${resolvedRoot}|${caseId}|${generation ?? 'default'}`;
}
/**
 * 验证并清理 chunkId，防止 SQL 注入
 * @throws Error 如果 chunkId 不是有效的 ULID 格式
 */
function validateChunkId(chunkId) {
    if (!isValidChunkId(chunkId)) {
        throw new Error(`Invalid chunkId format (expected ULID): ${chunkId}`);
    }
}
/**
 * 批量验证 chunkId
 * @throws Error 如果任一 chunkId 不是有效的 ULID 格式
 */
function validateChunkIds(chunkIds) {
    for (const id of chunkIds) {
        validateChunkId(id);
    }
}
// ─── sparse 行缓存辅助 ──────────────────────────────────────────────────
/** 缓存 key 带复合键（root/caseId/generation），避免同名 caseId 指向不同物理表时脏读 */
function sparseRowCacheKey(resolvedRoot, caseId, generation) {
    return buildSparseCacheKey(tableCacheKey(resolvedRoot, caseId, generation), caseId);
}
/** 行数据已变（写入/删除）后失效缓存，并推进代数 */
function invalidateSparseRowCache(resolvedRoot, caseId, generation) {
    _sparseCacheGeneration += 1;
    _sparseRowCache.delete(sparseRowCacheKey(resolvedRoot, caseId, generation));
}
/** 读缓存：缓存只是加速层，异常时降级为本次直接读表 */
function readSparseRowCache(key) {
    try {
        return _sparseRowCache.get(key);
    }
    catch (error) {
        console.warn('[vectorStore/lancedb] sparse 行缓存读取失败，本次直接读表：', error instanceof Error ? error.message : String(error));
        return null;
    }
}
/** 写缓存：按非零项总数计量，超预算时 set 返回 false，不影响本次检索 */
function writeSparseRowCache(key, rows) {
    const termCount = rows.reduce((total, row) => total + (row.sparseIndices?.length ?? 0), 0);
    try {
        _sparseRowCache.set(key, rows, termCount);
    }
    catch (error) {
        console.warn('[vectorStore/lancedb] sparse 行缓存写入失败（忽略）：', error instanceof Error ? error.message : String(error));
    }
}
/**
 * 获取（或创建）resolvedRoot 下的 LanceDB 连接
 *
 * @param resolvedRoot 向量目录绝对路径（fixed rootPath，一次解析，不再拼 workspace 子目录）
 */
async function getOrCreateConnection(resolvedRoot) {
    // 检查缓存
    if (_dbConnections.has(resolvedRoot)) {
        return _dbConnections.get(resolvedRoot);
    }
    // 检查是否正在初始化（防止竞态条件）
    if (_initPromises.has(resolvedRoot)) {
        await _initPromises.get(resolvedRoot);
        return _dbConnections.get(resolvedRoot);
    }
    // 开始初始化
    const initPromise = (async () => {
        console.info('[vectorStore/lancedb] 开始初始化 LanceDB 连接...');
        // 确保向量存储目录存在
        if (!existsSync(resolvedRoot)) {
            mkdirSync(resolvedRoot, { recursive: true });
        }
        // 动态导入 LanceDB（懒加载）
        const lancedb = await import('@lancedb/lancedb');
        const db = await lancedb.connect(resolvedRoot);
        _dbConnections.set(resolvedRoot, db);
        console.info('[vectorStore/lancedb] LanceDB 连接就绪，路径：', resolvedRoot);
    })();
    _initPromises.set(resolvedRoot, initPromise);
    try {
        await initPromise;
    }
    catch (error) {
        // 初始化失败时清理
        _initPromises.delete(resolvedRoot);
        throw error;
    }
    return _dbConnections.get(resolvedRoot);
}
/**
 * 构建建表数据：显式 Arrow schema，sparse 两列为可空的变长列表
 *
 * 不能用占位记录直接推断：字段名含 "vector" 会命中 LanceDB 的向量列推断，
 * 配合长度为 1 的占位值 `[0.0]` 得到 `FixedSizeList[1]<Float32>`，
 * 之后写入的多项权重会被静默截断为 1 项（Story 1.6 探针已复现）。
 *
 * 注意：apache-arrow 仍用动态 import，避免破坏 ARCH-8 懒初始化。
 */
async function buildVectorTableData(initRecord, vectorDim) {
    const [lancedb, arrow] = await Promise.all([import('@lancedb/lancedb'), import('apache-arrow')]);
    const listOf = (child) => new arrow.List(new arrow.Field('item', child, true));
    const schema = new arrow.Schema([
        new arrow.Field('chunkId', new arrow.Utf8()),
        new arrow.Field('vector', new arrow.FixedSizeList(vectorDim, new arrow.Field('item', new arrow.Float32(), true))),
        new arrow.Field('metadata', new arrow.Utf8()),
        new arrow.Field(SPARSE_VECTOR_COLUMN, listOf(new arrow.Float32()), true),
        new arrow.Field(SPARSE_INDICES_COLUMN, listOf(new arrow.Float64()), true)
    ]);
    return lancedb.makeArrowTable([initRecord], { schema });
}
/**
 * 旧表 sparse 列原地迁移：`FixedSizeList[?]<Float32>` → `List<Float32>`
 *
 * 只改列类型，不重建表：dense 向量、行数、索引全部保留。
 * 历史行的 sparse 值是迁移前被截断的旧值（类型 cast 会保留），长度与 sparseIndices
 * 不一致会污染点积打分，所以迁移后统一置空，等重新索引补全。
 * 迁移失败只告警：dense 检索不依赖 sparse 列，不能因此打不开表。
 *
 * @returns 历史行 sparse 值是否被本函数置空（表内容是否变更；调用方据此失效 sparse 行缓存）
 */
async function migrateSparseColumnIfNeeded(table, caseId) {
    try {
        const schema = await table.schema();
        if (!needsSparseColumnMigration(schema.fields))
            return false;
        console.warn('[vectorStore/lancedb] 检测到定长 sparse 列（历史权重被截断），开始原地迁移，案件：', caseId);
        const arrow = await import('apache-arrow');
        // 先置空再改列类型：任一步失败，needsSparseColumnMigration 仍为 true，下次打开自动重试；
        // 反过来先改类型，半途状态（列已变、值未清）会被判定恒为 false，永不重试
        try {
            await table.update({
                values: { [SPARSE_VECTOR_COLUMN]: null, [SPARSE_INDICES_COLUMN]: null }
            });
        }
        catch (updateError) {
            console.warn('[vectorStore/lancedb] sparse 历史行置空失败（列类型未变，下次打开重试），案件：', caseId, updateError instanceof Error ? updateError.message : String(updateError));
            return false;
        }
        try {
            await table.alterColumns([
                {
                    path: SPARSE_VECTOR_COLUMN,
                    dataType: new arrow.List(new arrow.Field('item', new arrow.Float32(), true))
                }
            ]);
        }
        catch (alterError) {
            // 历史行已置空（表内容已变），返回 true 让调用方失效缓存；列类型下次打开重试
            console.warn('[vectorStore/lancedb] sparse 列类型迁移失败（历史行已置空，下次打开重试），案件：', caseId, alterError instanceof Error ? alterError.message : String(alterError));
            return true;
        }
        console.info('[vectorStore/lancedb] sparse 列已迁移为变长列表，历史行置空待重新索引，案件：', caseId);
        return true;
    }
    catch (error) {
        console.warn('[vectorStore/lancedb] sparse 列迁移失败，保留原表（sparse 检索将返回空），案件：', caseId, error instanceof Error ? error.message : String(error));
        return false;
    }
}
/**
 * 获取（或创建）复合键定位的向量表
 * Table 命名规则：vectors（每个 root+generation 一个 LanceDB 实例）
 *
 * @param caseId 案件 ID
 * @param resolvedRoot 向量目录绝对路径（fixed rootPath）
 * @param generation 代次标识（materials 的 SQLite generation id）
 */
async function getOrCreateTable(caseId, resolvedRoot, generation, readOnly = false) {
    const cacheKey = tableCacheKey(resolvedRoot, caseId, generation);
    // 检查表缓存（复合键，不同 root/generation 不串）
    if (_tables.has(cacheKey)) {
        return _tables.get(cacheKey);
    }
    if (readOnly && !existsSync(resolvedRoot)) throw new Error('VECTOR_INDEX_UNAVAILABLE');
    const db = await getOrCreateConnection(resolvedRoot);
    const tableName = 'vectors';
    const vectorDim = getEmbeddingDimensions();
    // 获取现有表列表
    const existingTables = await db.tableNames();
    let table;
    if (existingTables.includes(tableName)) {
        // 表已存在，直接打开
        table = await db.openTable(tableName);
        console.info('[vectorStore/lancedb] 已打开现有向量表，案件：', caseId, '代次：', generation ?? 'default');
    }
    else {
        if (readOnly) throw new Error('VECTOR_INDEX_UNAVAILABLE');
        // 表不存在，创建新表
        // LanceDB 要求至少一条数据来推断 Schema（这里用显式 schema，占位行仅用于建表）
        const initData = await buildVectorTableData(buildLanceInitRecord(vectorDim), vectorDim);
        try {
            table = await db.createTable(tableName, initData);
            // 删除初始化数据
            await table.delete("chunkId = '__init__'");
            console.info('[vectorStore/lancedb] 已创建新向量表，案件：', caseId, '维度：', vectorDim, '代次：', generation ?? 'default');
        }
        catch (error) {
            // 处理竞态条件：另一个进程可能已创建了同名表
            const errorMessage = error instanceof Error ? error.message : String(error);
            if (errorMessage.includes('already exists') || errorMessage.includes('AlreadyExists')) {
                console.info('[vectorStore/lancedb] 表已被其他进程创建，重新打开，案件：', caseId);
                table = await db.openTable(tableName);
            }
            else {
                throw error;
            }
        }
    }
    // 旧表（占位记录推断出的 FixedSizeList[1]）在这里原地迁移为变长列表；
    // 迁移会置空历史 sparse 值，缓存里的行随之失效
    if (!readOnly && await migrateSparseColumnIfNeeded(table, caseId)) {
        invalidateSparseRowCache(resolvedRoot, caseId, generation);
    }
    _tables.set(cacheKey, table);
    _caseWorkspaceMap.set(caseId, resolvedRoot);
    return table;
}
// ─── LanceDB Adapter 实现 ──────────────────────────────────────────────────
export class LanceDBAdapter {
    caseId = null;
    /** fixed rootPath（material-vectors/<case>/<generation> 绝对路径） */
    resolvedRoot = null;
    generation = null;
    /**
     * 初始化适配器。
     * @param caseId 案件 ID
     * @param rootPath 向量目录绝对路径（不再拼 .doc_worker-workspace）
     * @param generation 代次标识（可省略，默认 'default'）
     */
    async initialize(caseId, rootPath, generation = 'default') {
        this.caseId = caseId;
        this.resolvedRoot = rootPath;
        this.generation = generation;
        await getOrCreateTable(caseId, rootPath, generation);
    }
    assertInitialized() {
        if (!this.caseId || !this.resolvedRoot) {
            throw new Error('LanceDB 未初始化，请先调用 initialize()');
        }
    }
    async upsertVectors(chunkId, vector, metadata, sparseVector, sparseIndices) {
        this.assertInitialized();
        // 验证 chunkId 格式（防止 SQL 注入）
        validateChunkId(chunkId);
        const table = await getOrCreateTable(this.caseId, this.resolvedRoot, this.generation);
        // 先删除旧记录（LanceDB 不支持原生 upsert）
        await table.delete(`chunkId = '${chunkId}'`);
        // 表内容已变：紧随首个变更点失效缓存，add 抛错时也不会漏失效
        invalidateSparseRowCache(this.resolvedRoot, this.caseId, this.generation);
        const record = buildLanceRecord({ chunkId, vector, metadata, sparseVector, sparseIndices });
        await table.add([record]);
        // add 成功后再次失效：delete 与 add 之间并发扫描完成的读者会把缺新行的行集固化进缓存
        invalidateSparseRowCache(this.resolvedRoot, this.caseId, this.generation);
        console.info('[vectorStore/lancedb] 已写入向量，chunkId：', chunkId);
    }
    async batchUpsert(items) {
        this.assertInitialized();
        if (items.length === 0)
            return;
        // 验证所有 chunkId 格式（防止 SQL 注入）
        validateChunkIds(items.map((item) => item.chunkId));
        const table = await getOrCreateTable(this.caseId, this.resolvedRoot, this.generation);
        // 批量删除旧记录
        const deleteCondition = items.map((item) => `chunkId = '${item.chunkId}'`).join(' OR ');
        await table.delete(deleteCondition);
        // 表内容已变：紧随首个变更点失效缓存
        invalidateSparseRowCache(this.resolvedRoot, this.caseId, this.generation);
        // 批量写入新记录（含 sparse 列，不可用时写 null）
        const records = items.map((item) => buildLanceRecord(item));
        try {
            await table.add(records);
        }
        catch (addError) {
            const errMsg = addError instanceof Error ? addError.message : String(addError);
            // P05-W09 (c)：删除原「schema 不兼容自动 dropTable 重建」分支——
            // 那会清掉全案向量。改抛具名错误，由 materials.rebuildVectors 建新
            // generation 全量回填后短事务切 material_active_vectors，旧代保留到无读者再清。
            if (errMsg.includes('not in schema') ||
                errMsg.includes('Found field') ||
                errMsg.includes('schema')) {
                const schemaError = new Error(`向量表 schema 不兼容，禁止就地重建（清全案），需 materials.rebuildVectors 走新 generation：案件=${this.caseId}，root=${this.resolvedRoot}，原因=${errMsg}`);
                schemaError.code = 'VECTOR_SCHEMA_MISMATCH';
                throw schemaError;
            }
            throw addError;
        }
        // add 成功后再次失效：delete 与 add 之间并发扫描完成的读者会把缺新行的行集固化进缓存
        invalidateSparseRowCache(this.resolvedRoot, this.caseId, this.generation);
        console.info('[vectorStore/lancedb] 批量写入向量，数量：', items.length);
    }
    async search(queryVector, topK, filter) {
        const caseId = filter?.caseId ?? this.caseId;
        const rootPath = filter?.rootPath ?? this.resolvedRoot;
        const generation = filter?.generation ?? this.generation;
        if (!caseId || !rootPath) {
            throw new Error('LanceDB 未初始化且未指定 caseId/rootPath');
        }
        const allowed = filter?.allowedChunkIds;
        if (allowed?.size === 0) return [];
        const table = await getOrCreateTable(caseId, rootPath, generation, filter?.readOnly);
        let query = table.vectorSearch(queryVector);
        if (allowed) {
            const ids = [...allowed];
            validateChunkIds(ids);
            query = query.where(`chunkId IN (${ids.map(id => `'${id}'`).join(',')})`);
        }
        const results = await query.limit(topK).toArray();
        return results.map((r) => ({
            chunkId: r.chunkId,
            // LanceDB 返回 L2 距离，转换为相似度分数（越大越相似）
            score: 1 / (1 + r._distance)
        }));
    }
    async searchSparse(querySparse, queryIndices, topK, filter) {
        const caseId = filter?.caseId ?? this.caseId;
        const rootPath = filter?.rootPath ?? this.resolvedRoot;
        const generation = filter?.generation ?? this.generation;
        if (!caseId || !rootPath) {
            throw new Error('LanceDB 未初始化且未指定 caseId/rootPath');
        }
        if (filter?.allowedChunkIds?.size === 0) return [];
        const table = await getOrCreateTable(caseId, rootPath, generation, filter?.readOnly);
        const cacheKey = sparseRowCacheKey(rootPath, caseId, generation);
        // LanceDB 0.27.x 无原生 sparse vector search API，采用内存点积计算
        // 整表扫描与 topK 无关，同一案件反复检索时完全重复，故按复合键缓存行数组
        const cached = readSparseRowCache(cacheKey);
        let rows;
        if (cached) {
            rows = cached;
        }
        else {
            // 读表是异步的：记下代数，扫描期间若发生写入/删除，这批行已不是表的当前内容
            const readGeneration = _sparseCacheGeneration;
            let scanned = [];
            try {
                const rawRows = await table
                    .query()
                    .select(['chunkId', SPARSE_VECTOR_COLUMN, SPARSE_INDICES_COLUMN])
                    .toArray();
                // 列表列读回是 Arrow Vector（不是 JS 数组），必须归一化后再参与点积
                scanned = rawRows.map((r) => ({
                    chunkId: r.chunkId,
                    ...readSparseFieldsSafely(r)
                }));
            }
            catch (err) {
                // P05-W09：sparse 读取错误抛具名错误，不得 return [] 冒充健康
                const readError = new Error(`sparse 行读取失败：案件=${caseId}，root=${rootPath}，原因=${err instanceof Error ? err.message : String(err)}`);
                readError.code = 'SPARSE_READ_FAILED';
                throw readError;
            }
            if (readGeneration === _sparseCacheGeneration) {
                writeSparseRowCache(cacheKey, scanned);
            }
            rows = scanned;
        }
        // sparse 列全为 null 时返回空数组（无 sparse 数据的表，不抛错）
        const allowed = filter?.allowedChunkIds;
        const hasAnySparse = rows.some(row => (!allowed || allowed.has(row.chunkId)) &&
            row.sparseVector !== null && row.sparseIndices !== null);
        if (!hasAnySparse && filter?.readOnly) {
            throw Object.assign(new Error('sparse index unavailable'), {code: 'SPARSE_INDEX_UNAVAILABLE'});
        }
        return rankSparseRows(querySparse, queryIndices, rows, topK, filter?.allowedChunkIds);
    }
    async deleteByChunkIds(chunkIds) {
        this.assertInitialized();
        if (chunkIds.length === 0)
            return;
        // 验证所有 chunkId 格式（防止 SQL 注入）
        validateChunkIds(chunkIds);
        const table = await getOrCreateTable(this.caseId, this.resolvedRoot, this.generation);
        const condition = chunkIds.map((id) => `chunkId = '${id}'`).join(' OR ');
        await table.delete(condition);
        invalidateSparseRowCache(this.resolvedRoot, this.caseId, this.generation);
        console.info('[vectorStore/lancedb] 已删除向量，数量：', chunkIds.length);
    }
    /**
     * 列出表中全部 chunkId。
     * 只 select 主键列，供孤儿回收与 SQLite 存活 chunk 求差集，不读 dense/sparse 大列。
     */
    async listChunkIds() {
        this.assertInitialized();
        const table = await getOrCreateTable(this.caseId, this.resolvedRoot, this.generation);
        const rows = await table.query().select(['chunkId']).toArray();
        return rows.map((row) => String(row.chunkId));
    }
    async deleteByCaseId(caseId, rootPath) {
        const root = rootPath ?? this.resolvedRoot;
        if (!root) {
            throw new Error('需要提供 rootPath 以删除案件向量数据');
        }
        // 从缓存中移除表与 sparse 行缓存
        invalidateSparseRowCache(root, caseId, this.generation);
        _tables.delete(tableCacheKey(root, caseId, this.generation));
        // 获取数据库连接并删除整个向量目录
        const db = _dbConnections.get(root);
        if (db) {
            try {
                const maybeClosable = db;
                await maybeClosable.close?.();
            }
            finally {
                _dbConnections.delete(root);
                // 初始化 promise 残留会让后续 getOrCreateConnection 命中后返回已删除的
                // undefined 连接（集成测试捕获）：与连接缓存同步清理
                _initPromises.delete(root);
            }
        }
        console.info('[vectorStore/lancedb] 已删除案件向量存储，案件：', caseId);
    }
    async close() {
        for (const db of _dbConnections.values()) {
            const maybeClosable = db;
            await maybeClosable.close?.();
        }
        _sparseRowCache.clear();
        _sparseCacheGeneration += 1;
        _tables.clear();
        _dbConnections.clear();
        _initPromises.clear();
        console.info('[vectorStore/lancedb] 所有连接已关闭');
    }
}
/**
 * 工厂函数：创建 LanceDB Adapter 实例
 */
export function createLanceDBAdapter() {
    return new LanceDBAdapter();
}
/** 对外暴露：关闭指定 root 路径下的 LanceDB 连接 */
export async function closeLanceDBForRoot(rootPath) {
    const db = _dbConnections.get(rootPath);
    if (db) {
        try {
            const maybeClosable = db;
            await maybeClosable.close?.();
        }
        catch (err) {
            console.warn('[closeLanceDBForRoot] 关闭 LanceDB 连接失败:', err);
        }
        finally {
            _dbConnections.delete(rootPath);
        }
    }
    // 清理该 root 下所有案件的表缓存（仅删除属于该 root 的 caseId）
    for (const [caseId, mappedRoot] of _caseWorkspaceMap) {
        if (mappedRoot === rootPath) {
            invalidateSparseRowCache(rootPath, caseId);
            _tables.delete(tableCacheKey(rootPath, caseId));
            _caseWorkspaceMap.delete(caseId);
        }
    }
    _initPromises.delete(rootPath);
}
