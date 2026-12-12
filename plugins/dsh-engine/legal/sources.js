/**
 * 法源行效力状态归一（P05-W01/K0399 纯函数叶子）。
 *
 * 职责边界（不复制第二套时点效力闸）：现镜像已有时点效力口径
 * （law-reader.js citationGateFromRow，主仓 law-library.ts 同源转写件）是工具
 * 出口的**唯一**效力闸；本模块只做「行状态列 → 核验管线 effectiveStatus 词表」
 * 的行级归一，供 lawVerificationService 注入使用（cached 沉淀行/外部行进入
 * 管线前的独立效力判定面）。asOf 语义与镜像闸一致：缺时点不签现行（fail-closed）。
 *
 * 词表（K0399）：
 * - 行状态列缺失 → `'UNKNOWN'`（不猜）；
 * - 状态=未生效 且 asOf 早于施行日 → `'not_yet_effective'`（不作当前依据）；
 * - 状态=废止/修订/失效 且 asOf 落历史区间（施行后、替代时点前）→
 *   `{ status:'historical', asOfVersion, warning }`（保旧正文、带警告；仅可作历史材料）；
 * - 现行状态且 asOf 早于施行日 → `'not_yet_effective'`（asOf 决定适用）；
 *   否则 → `'current'`；
 * - 无法识别的状态码/窗口不可定 → `'UNKNOWN'`；同标题不同版本逐行各自返回，不合并。
 *
 * 行字段容错多来源命名：status / effectiveStatus / SXX；effectiveFrom / SXRQ；
 * supersededFrom / SHXRQ；asOfVersion 取 version / WJBS / bbbs。
 */

/** 未生效状态词闭集（镜像 EFFECT_CODES '02' 同义面） */
const NOT_YET_CODES = new Set(['02', '尚未施行', 'not_yet_effective', '尚未生效']);
/** 已被替代状态词闭集（镜像 SUPERSEDED_CODES '03'/'04'/'05' 同义面） */
const SUPERSEDED_CODES = new Set(['03', '04', '05', '已修改', '已废止', '已失效', 'amended', 'repealed', 'expired']);
/** 现行状态词闭集（镜像 '01' 同义面） */
const CURRENT_CODES = new Set(['01', '有效', '现行', 'current']);

/** 历史签注警告文案（逐字稳定，供签注与探针对表） */
export const HISTORICAL_WARNING = '该版本在查询时点已被废止/修订替代：仅可作历史材料回读，不得作为现行依据';

/**
 * 归一一行法源记录的效力状态（纯函数，永不抛错）。
 * @param row 行对象（状态列/施行日/替代时点字段，命名见文件头）；
 * @param asOf 查询时点（`YYYYMMDD` 或 `YYYY-MM-DD`；缺失/非法 = 未问时点，fail-closed）。
 * @returns `'UNKNOWN'` | `'not_yet_effective'` | `'current'` |
 *          `{ status:'historical', asOfVersion, warning }`
 */
export function normalizeEffectiveStatus(row, asOf) {
    const rawStatus = row?.status ?? row?.effectiveStatus ?? row?.SXX;
    const status = rawStatus === null || rawStatus === undefined ? '' : String(rawStatus).trim();
    if (status === '')
        return 'UNKNOWN'; // 缺状态列：不猜
    const effectiveFrom = pickDate(row?.effectiveFrom ?? row?.SXRQ);
    const supersededFrom = pickDate(row?.supersededFrom ?? row?.SHXRQ);
    const asOfNorm = pickDate(asOf);
    // 时点早于施行日：任何状态都还不是适用版本（asOf 决定适用）
    if (asOfNorm !== null && effectiveFrom !== null && asOfNorm < effectiveFrom) {
        return 'not_yet_effective';
    }
    if (NOT_YET_CODES.has(status)) {
        // 未生效：asOf 未到施行日已由上文返回；asOf 在施行日之后=数据滞后冲突、
        // 缺 asOf/缺施行日=窗口不可定——一律 fail-closed UNKNOWN
        return 'UNKNOWN';
    }
    if (SUPERSEDED_CODES.has(status)) {
        // 历史区间=施行后且替代时点前；替代时点缺失=历史窗口不可定（不猜）
        if (asOfNorm !== null && effectiveFrom !== null && supersededFrom !== null && asOfNorm < supersededFrom) {
            return {
                status: 'historical',
                asOfVersion: row?.version ?? row?.WJBS ?? row?.bbbs ?? '',
                warning: HISTORICAL_WARNING,
            };
        }
        return 'UNKNOWN';
    }
    if (CURRENT_CODES.has(status)) {
        // 现行状态：缺 asOf 只签基线状态行标签（不签「现行于任意时点」，时点闸另有 as_of 口径）
        return 'current';
    }
    return 'UNKNOWN'; // 未知状态码：不赋义
}

/** 日期字段归一：`YYYYMMDD`/`YYYY-MM-DD` → `YYYYMMDD` 比较键；其余/缺失 → null */
function pickDate(value) {
    if (value === null || value === undefined)
        return null;
    const folded = String(value).trim().replaceAll('-', '');
    return /^\d{8}$/.test(folded) ? folded : null;
}
