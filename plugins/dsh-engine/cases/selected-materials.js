/**
 * Juscite cases — 严格分析选料装配（P10-W04 / A1050 主项）。
 *
 * 律师选定本案若干材料做严格分析时，本装配叶子产出**不可变快照**：
 * - 逐件 store.get 核对行内 caseId，跨案 id 具名 material_cross_case 403；
 * - 全文只读已登记 getText，未登记全文的具名列出缺哪件，不抓别案补空；
 * - 路径类资源沿 realpath 包含关系检查必须落在该案证据根目录内
 *   （junction/符号链接越界即拒；与 index.js 搬迁面同一防线语义）；
 * - 总正文超 ANALYZE_BATCH_CHARS 按字符分批，各批保存完整来源与范围
 *   覆盖（首中末标识可回查，分批范围无空洞；未成功批次不得称已读）。
 * 纯装配，零模型依赖、零网络；角色/方法只是显式入参（原样随行），
 * 不用 home 目录当登录身份，不默认模拟法官自治。
 */
import { existsSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
// leads.js 同款回环导入先例：NamedApiError 仅在函数体内使用（ESM 活绑定），
// 装配失败带真实 HTTP status 具名上抛（403 跨案/路径越界不过 400 投影）。
import { NamedApiError } from './index.js'

/** 单批字符上限（快照正文分批预算）。 */
export const ANALYZE_BATCH_CHARS = 300_000

function fail(code, status = 400, extra) {
  throw new NamedApiError(code, code, status, extra)
}

/** 深冻结（快照不可变：装配后任何改写都无效）。 */
function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const key of Object.keys(value)) deepFreeze(value[key])
    Object.freeze(value)
  }
  return value
}

/**
 * @param {object} deps
 * @param {import('./index.js').EvidenceStore} deps.store 现证据 store（同一实例，不另建存储）。
 * @param {(caseId: string) => string} [deps.readCase] 案件证据根目录定位器
 *   （index.js 注入 evPaths 派生路径；缺省时跳过路径包含检查并如实标注）。
 */
export function createSelectedMaterials({ store, readCase } = {}) {
  if (!store) fail('selected_materials_store_missing', 500)

  const assemble = (input) => {
    const caseId = String(input?.caseId ?? '').trim()
    if (!caseId) fail('validation_error', 400)
    const evidenceIds = Array.isArray(input?.evidenceIds)
      ? input.evidenceIds.map((id) => String(id ?? '').trim()).filter(Boolean)
      : []
    if (evidenceIds.length === 0) fail('validation_error', 400)
    if (new Set(evidenceIds).size !== evidenceIds.length) fail('material_duplicate_id', 400)
    const role = typeof input?.role === 'string' && input.role.trim() ? input.role.trim() : ''
    const method = typeof input?.method === 'string' && input.method.trim() ? input.method.trim() : ''

    const caseRoot = readCase ? resolve(readCase(caseId)) : null
    const materials = []
    const missing = []
    for (const id of evidenceIds) {
      const row = store.get(id)
      if (!row) {
        missing.push({ id, reason: 'material_not_found' })
        continue
      }
      // 跨案即拒：store 行内的 caseId 是唯一归属真源，入参 caseId 不作数。
      if (row.caseId !== caseId) fail('material_cross_case', 403, { id, belongsTo: row.caseId })
      const entry = {
        id,
        name: row.name,
        revision: row.sha256 ?? null,
        chars: 0,
        sourceContent: 'data',
      }
      // 路径类资源：案内副本（caseRoot/<fileName>）realpath 后必须仍落在该案
      // 证据根目录内（junction/符号链接越界即拒；副本缺失具名 missing，不编造
      // 内容）。登记时的外部原件路径（sourcePath）只作元数据随行，不作包含
      // 检查对象——它本就在案根之外。
      entry.sourcePath = row.sourcePath ?? null
      if (row.fileName) {
        entry.fileName = row.fileName
        if (!caseRoot) {
          entry.pathChecked = false
        } else {
          const copyPath = join(caseRoot, row.fileName)
          if (!existsSync(copyPath)) {
            missing.push({ id, reason: 'source_file_missing' })
          } else {
            const realRoot = realpathSync(caseRoot)
            const realPath = realpathSync(copyPath)
            const rel = relative(realRoot, realPath)
            if (rel === '' || rel.startsWith('..') || isAbsolute(rel) || statSync(realPath).isDirectory()) {
              fail('material_path_escape', 403, { id })
            }
            entry.pathChecked = true
          }
        }
      }
      // 全文只认已登记 getText；未登记全文具名列出缺哪件，不抓别案补空。
      const text = store.getText(id)
      if (typeof text !== 'string') {
        missing.push({ id, reason: 'text_not_registered' })
        materials.push({ ...entry, chars: 0, text: null })
        continue
      }
      entry.chars = [...text].length
      entry.text = text
      materials.push(entry)
    }
    // 正文分批：≤ANALYZE_BATCH_CHARS 单批全量；超出按字符范围切，各批
    // sources[] 保存 {id,revision,start,end}（码点范围，无空洞）+ 该批正文。
    const batched = []
    let carry = []
    let carryChars = 0
    const flush = () => {
      if (!carry.length) return
      batched.push({
        index: batched.length,
        sources: carry.map((item) => ({ id: item.id, revision: item.revision, start: item.start, end: item.end })),
        chars: carryChars,
        text: carry.map((item) => item.text).join('\n'),
      })
      carry = []
      carryChars = 0
    }
    let totalChars = 0
    for (const material of materials) {
      if (typeof material.text !== 'string') continue
      const graphemes = [...material.text]
      totalChars += material.chars
      let start = 0
      while (start < graphemes.length) {
        const room = ANALYZE_BATCH_CHARS - carryChars
        const take = Math.min(room, graphemes.length - start)
        carry.push({ id: material.id, revision: material.revision, start, end: start + take, text: graphemes.slice(start, start + take).join('') })
        carryChars += take
        start += take
        if (carryChars >= ANALYZE_BATCH_CHARS) flush()
      }
    }
    flush()
    const coveredChars = batched.reduce((sum, batch) => sum + batch.chars, 0)
    const snapshot = {
      caseId,
      role,
      method,
      createdAt: new Date().toISOString(),
      materials: materials.map(({ text, ...rest }) => ({ ...rest, text: typeof text === 'string' ? text : null })),
      missing,
      batches: batched,
      coverage: {
        totalChars,
        batchedChars: coveredChars,
        batchCount: batched.length,
        complete: missing.length === 0 && coveredChars === totalChars,
      },
    }
    return deepFreeze(snapshot)
  }

  return { assemble }
}
