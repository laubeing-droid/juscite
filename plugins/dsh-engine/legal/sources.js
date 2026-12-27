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

import { SUPERSEDED_STATUS_WORDS, DATE8_RE } from './lib/shared.js'

const NOT_YET_CODES = new Set(['02', '尚未施行', 'not_yet_effective', '尚未生效'])
const CURRENT_CODES = new Set(['01', '有效', '现行', 'current'])
export const HISTORICAL_WARNING = '该版本在查询时点已被废止/修订替代：仅可作历史材料回读，不得作为现行依据'

export function normalizeEffectiveStatus(row, asOf) {
  const rawStatus = row?.status ?? row?.effectiveStatus ?? row?.SXX
  const status = rawStatus === null || rawStatus === undefined ? '' : String(rawStatus).trim()
  if (status === '') return 'UNKNOWN'
  const effectiveFrom = pickDate(row?.effectiveFrom ?? row?.SXRQ)
  const supersededFrom = pickDate(row?.supersededFrom ?? row?.SHXRQ)
  const asOfNorm = pickDate(asOf)
  if (asOfNorm !== null && effectiveFrom !== null && asOfNorm < effectiveFrom) return 'not_yet_effective'
  if (NOT_YET_CODES.has(status)) return 'UNKNOWN'
  if (SUPERSEDED_STATUS_WORDS.has(status)) {
    if (asOfNorm !== null && effectiveFrom !== null && supersededFrom !== null && asOfNorm < supersededFrom) {
      return { status: 'historical', asOfVersion: row?.version ?? row?.WJBS ?? row?.bbbs ?? '', warning: HISTORICAL_WARNING }
    }
    return 'UNKNOWN'
  }
  return CURRENT_CODES.has(status) ? 'current' : 'UNKNOWN'
}

function pickDate(value) {
  if (value === null || value === undefined) return null
  const folded = String(value).trim().replaceAll('-', '')
  return DATE8_RE.test(folded) ? folded : null
}
