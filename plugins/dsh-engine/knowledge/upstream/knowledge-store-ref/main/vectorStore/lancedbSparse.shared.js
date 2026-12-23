/**
 * LanceDB Sparse 列扩展——纯逻辑层（可测试）
 *
 * 本模块提取 lancedb.ts 中与 sparse 字段相关的纯函数，
 * 供单元测试直接验证，无需真实 LanceDB 连接。
 * Story KE 4.2、Story 1.6
 *
 * Story 1.6 补充：
 *  - `normalizeSparseColumnValue`：LanceDB 读回的列表列是 Arrow Vector，不是 JS 数组，
 *    用 `Array.isArray` 判断会把所有 sparse 行当成 null；
 *  - `needsSparseColumnMigration`：占位记录 `[0.0]` 会把列推断成 `FixedSizeList[1]`，
 *    写入的多项权重被静默截断，需要识别旧表并原地迁移为 `List<Float32>`。
 */
// ─── 列名与 Arrow 类型标识 ──────────────────────────────────────────────────
/** sparse 权重列名（与 buildLanceRecord 写入的字段一致） */
export const SPARSE_VECTOR_COLUMN = 'sparseVector';
/** sparse 词表索引列名 */
export const SPARSE_INDICES_COLUMN = 'sparseIndices';
/**
 * apache-arrow `Type` 枚举中列表类类型的取值。
 *
 * 这里用数字而不是 `instanceof List`：`table.schema()` 返回的 DataType 来自
 * LanceDB 内部（CJS）的 apache-arrow 副本，与主进程 ESM 副本类身份不同，
 * `instanceof` 会恒为 false；`typeId` 是对象自身属性，跨模块副本稳定。
 */
const ARROW_TYPE_ID_LIST = 12;
const ARROW_TYPE_ID_FIXED_SIZE_LIST = 16;
// ─── 纯函数 ────────────────────────────────────────────────────────────────────
/**
 * 把 LanceDB 读回的列表列归一化为 number[]
 *
 * 取值顺序：Array / TypedArray 直接复制 → `toArray()`（Arrow Vector）→ `get(i)` + `length`（Vector-like）。
 * 任一环节不可用时返回 null，调用方按「该行无 sparse 数据」处理。
 */
export function normalizeSparseColumnValue(value) {
    if (value === null || value === undefined)
        return null;
    const direct = toNumberList(value);
    if (direct !== null)
        return direct;
    const viaToArray = toNumberList(safeCall(value, 'toArray'));
    if (viaToArray !== null)
        return viaToArray;
    const length = readProp(value, 'length');
    const get = readProp(value, 'get');
    if (typeof length !== 'number' || typeof get !== 'function')
        return null;
    const output = new Array(length);
    for (let index = 0; index < length; index++) {
        const item = get.call(value, index);
        if (typeof item !== 'number')
            return null;
        output[index] = item;
    }
    return output;
}
/**
 * 判断 sparse 列是否需要从定长列表原地迁移为变长列表
 *
 * 只有 `sparseVector` 可能被推断成 FixedSizeList（占位值 `[0.0]` 长度为 1，
 * 且字段名含 "vector" 会触发 LanceDB 的向量列推断）；`sparseIndices` 不受影响。
 * 列缺失（4.2 之前建的旧表）不在此函数职责内，由既有 schema 不兼容兜底处理。
 */
export function needsSparseColumnMigration(columns) {
    const sparseVector = columns.find((column) => column.name === SPARSE_VECTOR_COLUMN);
    if (!sparseVector)
        return false;
    return readProp(sparseVector.type, 'typeId') === ARROW_TYPE_ID_FIXED_SIZE_LIST;
}
/** 判断列是否为变长列表（迁移后应达到的形态，供测试与断言使用） */
export function isSparseColumnVariableList(column) {
    return readProp(column.type, 'typeId') === ARROW_TYPE_ID_LIST;
}
function readProp(value, key) {
    if (value === null || typeof value !== 'object')
        return undefined;
    return value[key];
}
function safeCall(value, key) {
    const fn = readProp(value, key);
    if (typeof fn !== 'function')
        return undefined;
    try {
        return fn.call(value);
    }
    catch {
        return undefined;
    }
}
/** Array / TypedArray → number[]，其它形态返回 null */
function toNumberList(input) {
    if (!Array.isArray(input) && !ArrayBuffer.isView(input))
        return null;
    const view = input;
    const output = new Array(view.length);
    for (let index = 0; index < view.length; index++)
        output[index] = view[index];
    return output;
}
/**
 * 从 VectorUpsertItem 构建 LanceDB 记录
 *
 * - sparseVector/sparseIndices 有值时写入（双写路径）
 * - sparseVector/sparseIndices 为 undefined 或 null 时显式写 null（降级路径）
 *
 * 不抛错：调用方保证 sparseVector 与 sparseIndices 等长（否则视为降级处理）
 */
export function buildLanceRecord(item) {
    const sparseVector = item.sparseVector ?? null;
    const sparseIndices = item.sparseIndices ?? null;
    return {
        chunkId: item.chunkId,
        vector: item.vector,
        // metadata 序列化为 JSON 字符串，避免 LanceDB struct 列 schema 推断问题
        metadata: JSON.stringify(item.metadata ?? {}),
        sparseVector,
        sparseIndices
    };
}
/**
 * 构建 LanceDB 表初始化记录（含 sparse 列占位）
 * 用于 getOrCreateTable 中建表时的 schema 推断
 *
 * 注意：sparseVector / sparseIndices 使用非 null 占位值 [0.0] / [0]，
 * 原因：LanceDB 无法从 null 值推断字段类型，必须提供可推断的非空数组。
 * 该初始化记录在建表后会立即被删除（通过 chunkId = '__init__' 条件）。
 *
 * @param vectorDim dense 向量维度
 */
export function buildLanceInitRecord(vectorDim) {
    return {
        chunkId: '__init__',
        vector: Array(vectorDim).fill(0),
        // 使用 JSON 字符串占位，与实际写入记录类型一致，保证 schema 正确推断
        metadata: '{}',
        sparseVector: [0.0],
        sparseIndices: [0]
    };
}
/**
 * 安全读取 LanceDB 行中的 sparse 可选字段
 * 兼容历史 dense-only 记录（无 sparse 列）与新记录（有 sparse 列），
 * 以及 Arrow Vector 形态的列表列（不是 JS 数组）。
 *
 * @param row LanceDB 查询返回的原始行对象
 */
export function readSparseFieldsSafely(row) {
    return {
        sparseVector: normalizeSparseColumnValue(row[SPARSE_VECTOR_COLUMN]),
        sparseIndices: normalizeSparseColumnValue(row[SPARSE_INDICES_COLUMN])
    };
}
