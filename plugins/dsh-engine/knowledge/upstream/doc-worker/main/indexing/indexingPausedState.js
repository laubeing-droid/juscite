/**
 * 索引暂停状态持久化（indexing 域基础设施）（P05-W09 适配版）
 *
 * 职责：将案件索引暂停状态写入/读取 material-index.db 的 material_index_state 表。
 * 不含调度器模块状态，保持纯持久化语义。
 *
 * P05-W09 存储边界差异（A0971）：
 * - 暂停状态从 .doc-worker-workspace/indexing-state.json（原第 10 行
 *   PAUSED_CASES_STATE_FILE）改存 material-index.db 新表：
 *   CREATE TABLE IF NOT EXISTS material_index_state(
 *     case_id TEXT PRIMARY KEY, paused INTEGER NOT NULL,
 *     reason TEXT, updated_at INTEGER NOT NULL)；
 * - 用户暂停持久化失败抛给 UI（不再吞错）；
 * - 库读失败不得当『未暂停』自动开跑：查询异常时抛具名错误。
 */
/** 暂停状态表名（material-index.db） */
export const MATERIAL_INDEX_STATE_TABLE = 'material_index_state';
/** 建表 DDL（由 materials.mjs 的 openMaterialsDatabase 一并执行；此处保留单一来源） */
export const MATERIAL_INDEX_STATE_DDL = `CREATE TABLE IF NOT EXISTS ${MATERIAL_INDEX_STATE_TABLE}(
 case_id TEXT PRIMARY KEY,
 paused INTEGER NOT NULL,
 reason TEXT,
 updated_at INTEGER NOT NULL);`;
/** material-index.db 的 DatabaseSync 实例（由 materials.mjs 装配注入） */
let stateDb = null;
/**
 * 注入 material-index.db 连接（由 materials.mjs 的 openMaterialsDatabase 调用）。
 * 传 null 解除装配。
 */
export function setPausedStateDatabase(db) {
    stateDb = db;
}
/**
 * 持久化某案件的索引暂停状态。
 *
 * @param caseId - 案件 ID
 * @param isPaused - 目标暂停状态
 * @param directoryPath - 兼容原签名的目录参数（DB 存储下不再使用）
 * @param reason - 暂停来源；仅'user'（用户手动）会被 loadPausedStateForCase 恢复
 * @throws 持久化失败时抛出（用户暂停必须落库，失败要抛给 UI）
 */
export function persistPausedState(caseId, isPaused, directoryPath, reason) {
    if (!stateDb) {
        throw new Error('material-index.db 未装配，无法持久化索引暂停状态');
    }
    stateDb.prepare(`INSERT INTO ${MATERIAL_INDEX_STATE_TABLE}(case_id,paused,reason,updated_at) VALUES(?,?,?,?)
        ON CONFLICT(case_id) DO UPDATE SET paused=excluded.paused, reason=excluded.reason, updated_at=excluded.updated_at`)
        .run(caseId, isPaused ? 1 : 0, reason ?? null, Date.now());
}
/**
 * 读取某案件的持久化暂停状态。
 *
 * @returns true = 持久化状态为暂停；false = 库未装配（无持久化记录）或未暂停
 * @throws 库查询失败时抛具名错误——不得当『未暂停』自动开跑
 */
export function loadPausedStateForCase(caseId, directoryPath) {
    if (!stateDb) {
        // 没有 material-index.db 就没有持久化暂停记录：未暂停
        return false;
    }
    let row;
    try {
        row = stateDb
            .prepare(`SELECT paused, reason FROM ${MATERIAL_INDEX_STATE_TABLE} WHERE case_id = ?`)
            .get(caseId);
    }
    catch (error) {
        // 库读失败不得当『未暂停』自动开跑：抛给调用方，由它决定阻断
        const wrapped = new Error(`读取索引暂停状态失败：${error instanceof Error ? error.message : String(error)}`);
        wrapped.code = 'MATERIAL_INDEX_STATE_READ_FAILED';
        throw wrapped;
    }
    // 仅恢复"用户手动暂停"：旧版遗留状态（无 reason，可能由退出/切换案件误写入）
    // 一律视为未暂停，避免再次进入案件时永久停留在暂停状态
    return Boolean(row?.paused) && row?.reason === 'user';
}
