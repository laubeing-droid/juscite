/**
 * P02-W03（A1022 / A1021 / K0240）：占位符提取/逐值保存/应用与槽位落位。
 *
 * 来源说明：
 * 1) case-access-ref/backend/src/modules/documents/documents.placeholders.service.ts（**AGPL-3.0**，不得标为 MIT）：
 *    detect/fields/edits 纯函数与显式保存/应用顺序。
 * 2) element-templatesHybridSystem（**MIT**）：
 *    - backend/apps/documents/services/code_placeholders/catalog_service.py（字段 metadata/目录汇总）
 *    - backend/apps/documents/services/template/slot_resolution_service.py（find_slot_paths/_walk 槽位解析）
 * 改法：综合适配为 Node ESM，支持中英文占位符、跨段/页眉/表格 part 统计、XML 字符按数据转义、
 * 身份证/案号保字符串、同库 doc_template_field_values 读写与 CAS、槽位歧义/跳过/越界三态显式返回。
 */
import { isAbsolute, join, resolve, sep } from 'node:path'

export const RESOLVED_BY_SLOT = 'slot'
export const RESOLVED_BY_LEGACY = 'legacy'

export function escapeXmlText(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function humanizeKey(key) {
  return String(key ?? '')
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
}

function inferFieldType(key) {
  const s = String(key ?? '')
  // 身份证号、案号、银行账号必须保持字符串类型（零前缀不丢失）
  if (/身份证|证件号|案号|账号|idcard|id_card|caseno|case_no|account/i.test(s)) return 'text'
  if (/date$|日期|时间/i.test(s)) return 'date'
  if (/address|description|purpose|premises|terms|地址|说明|事实|理由/i.test(s)) return 'textarea'
  if (/rent|deposit|salary|rate|value|amount|price|fee|period|percentage|quantity|count|金额|本金|利息|违约金|费用|数量/i.test(s)) {
    return 'number'
  }
  return 'text'
}

/**
 * 提取文本中的占位符出现记录（支持中英文 {{key}} 及可选 part 标注）。
 * @param {string} text
 * @param {{ part?: string, deleted?: boolean }} [meta]
 */
export function detectPlaceholderOccurrences(text, meta = {}) {
  const occurrences = []
  const part = meta.part || 'body'
  const deleted = meta.deleted === true
  const paragraphs = String(text ?? '').split(/\r?\n/)
  const braceRegex = /\{\{\s*([\w\u4e00-\u9fff][\w\u4e00-\u9fff.()]*)\s*\}\}/g

  for (let paragraphIndex = 0; paragraphIndex < paragraphs.length; paragraphIndex += 1) {
    const paragraph = paragraphs[paragraphIndex]
    braceRegex.lastIndex = 0
    let match
    while ((match = braceRegex.exec(paragraph)) !== null) {
      const key = match[1]
      occurrences.push({
        key,
        label: humanizeKey(key) || key,
        token: match[0],
        part,
        deleted,
        paragraph,
        paragraphIndex,
        matchIndex: match.index,
        order: paragraphIndex * 1_000_000 + match.index,
      })
    }
  }
  return occurrences.sort((a, b) => a.order - b.order)
}

/**
 * 汇总多部件（body/table/header/footer/pending-delete）占位符字段定义与出现次数。
 */
export function extractFields(input, values = new Map(), fieldSchema = {}) {
  const parts = Array.isArray(input)
    ? input
    : [{ part: 'body', text: String(input ?? ''), deleted: false }]
  const allOccurrences = []
  for (const item of parts) {
    allOccurrences.push(...detectPlaceholderOccurrences(item.text ?? '', {
      part: item.part || 'body',
      deleted: item.deleted === true,
    }))
  }
  const valueGet = (k) => (values instanceof Map ? values.get(k) : values?.[k])
  const fieldsByKey = new Map()
  for (const occ of allOccurrences) {
    const existing = fieldsByKey.get(occ.key)
    const schemaDef = fieldSchema?.[occ.key] || {}
    if (existing) {
      existing.occurrences += 1
      if (!existing.parts.includes(occ.part)) existing.parts.push(occ.part)
      if (occ.deleted) existing.hasDeletedOccurrence = true
      if (!occ.deleted) existing.historical = false
    } else {
      const rawVal = valueGet(occ.key)
      fieldsByKey.set(occ.key, {
        key: occ.key,
        label: schemaDef.label || occ.label || occ.key,
        type: schemaDef.type || inferFieldType(occ.key),
        required: schemaDef.required !== undefined ? Boolean(schemaDef.required) : !occ.deleted,
        occurrences: 1,
        parts: [occ.part],
        historical: occ.deleted === true,
        hasDeletedOccurrence: occ.deleted === true,
        value: rawVal === undefined || rawVal === null ? null : String(rawVal),
      })
    }
  }
  return {
    unique: fieldsByKey.size,
    totalOccurrences: allOccurrences.length,
    occurrences: allOccurrences,
    fields: [...fieldsByKey.values()],
  }
}

export function buildPlaceholderEdits(occurrences, values = {}) {
  const getVal = (k) => (values instanceof Map ? values.get(k) : values?.[k])
  return occurrences.flatMap((occ) => {
    const raw = getVal(occ.key)
    if (raw === undefined || raw === null) return []
    const text = String(raw)
    if (text === '') return []
    return [{
      key: occ.key,
      part: occ.part,
      order: occ.order,
      matchIndex: occ.matchIndex,
      find: occ.token,
      replace: text,
    }]
  })
}

export function catalogFromPlaceholders(definitions = [], { scanErrors = [] } = {}) {
  const map = new Map()
  for (const def of definitions) {
    if (!def || !def.key) continue
    if (!map.has(def.key)) {
      map.set(def.key, {
        key: String(def.key),
        label: String(def.label || def.display_name || def.key),
        source: String(def.source || 'template'),
        category: String(def.category || 'general'),
        type: String(def.type || inferFieldType(def.key)),
        required: def.required !== undefined ? Boolean(def.required) : true,
        description: String(def.description || ''),
      })
    }
  }
  return {
    ok: scanErrors.length === 0,
    definitions: [...map.values()].sort((a, b) => a.key.localeCompare(b.key, 'zh-CN')),
    scanErrors,
  }
}

/**
 * 同库保存模板占位符字段值（支持 expectedRevision CAS 拒绝旧版本覆盖）。
 */
export function saveFieldValues(db, templateId, values = {}, opts = {}) {
  const tid = String(templateId ?? '').trim()
  if (!tid) throw Object.assign(new Error('缺少模板 id'), { docsStatus: 400, code: 'template_id_required' })
  db.exec(`CREATE TABLE IF NOT EXISTS doc_template_field_values (
    template_id TEXT NOT NULL,
    field_key TEXT NOT NULL,
    value TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (template_id, field_key)
  )`)
  const rows = db.prepare('SELECT field_key, value, revision FROM doc_template_field_values WHERE template_id = ?').all(tid)
  const currentRev = rows.reduce((max, r) => Math.max(max, Number(r.revision || 0)), 0)
  if (opts.expectedRevision !== undefined && opts.expectedRevision !== null && Number(opts.expectedRevision) !== currentRev) {
    throw Object.assign(new Error(`字段值版本冲突：当前 ${currentRev}，请求 ${opts.expectedRevision}`), {
      docsStatus: 409,
      code: 'field_values_revision_conflict',
      currentRevision: currentRev,
    })
  }
  const nextRev = currentRev + 1
  const now = new Date().toISOString()
  const upsert = db.prepare(`INSERT INTO doc_template_field_values (template_id, field_key, value, revision, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(template_id, field_key) DO UPDATE SET value = excluded.value, revision = excluded.revision, updated_at = excluded.updated_at`)
  const entries = Object.entries(values || {})
  db.exec('BEGIN IMMEDIATE')
  try {
    for (const [k, v] of entries) {
      if (v === undefined) continue
      // 强制按字符串存储，保留身份证/案号前导零
      upsert.run(tid, String(k), v === null ? '' : String(v), nextRev, now)
    }
    db.exec('COMMIT')
  } catch (err) {
    try { db.exec('ROLLBACK') } catch {}
    throw err
  }
  return readFieldValues(db, tid)
}

export function readFieldValues(db, templateId) {
  const tid = String(templateId ?? '').trim()
  try {
    const rows = db.prepare('SELECT field_key, value, revision, updated_at FROM doc_template_field_values WHERE template_id = ?').all(tid)
    const values = {}
    let revision = 0
    for (const row of rows) {
      values[row.field_key] = row.value
      revision = Math.max(revision, Number(row.revision || 0))
    }
    return { templateId: tid, revision, values }
  } catch {
    return { templateId: tid, revision: 0, values: {} }
  }
}

/**
 * 显式应用占位符值到模板文本：
 * - 缺必填值或 producer 报错时返回 ok:false（绝不产假完成稿）；
 * - XML/HTML 特殊字符 `<>&"'` 按数据转义；
 * - 支持历史别名映射与重复出现逐处替换。
 */
export function applyFields(templateText, values = {}, opts = {}) {
  const fieldSchema = opts.fieldSchema || {}
  const aliases = opts.aliases || {}
  const escapeMode = opts.escapeXml === false ? 'raw' : 'xml'
  const scan = extractFields(templateText, values, fieldSchema)
  const missingRequired = []
  const resolved = {}

  for (const field of scan.fields) {
    if (field.historical) continue
    let raw = values[field.key]
    if ((raw === undefined || raw === null || raw === '') && aliases[field.key] !== undefined) {
      raw = values[aliases[field.key]]
    }
    // 反向别名：模板用旧别名，值表给标准 key
    if (raw === undefined || raw === null || raw === '') {
      for (const [aliasKey, targetKey] of Object.entries(aliases)) {
        if (aliasKey === field.key && values[targetKey] !== undefined) {
          raw = values[targetKey]
          break
        }
      }
    }
    if (typeof raw === 'function') {
      try {
        raw = raw(field)
      } catch (err) {
        return {
          ok: false,
          code: 'field_producer_error',
          error: `字段 ${field.key} 取值失败：${err instanceof Error ? err.message : String(err)}`,
          failedField: field.key,
          content: null,
        }
      }
    }
    if (raw === undefined || raw === null || String(raw) === '') {
      if (field.required) missingRequired.push(field.key)
      resolved[field.key] = opts.emptyPolicy === 'keep' ? `{{${field.key}}}` : ''
    } else {
      const strVal = String(raw)
      resolved[field.key] = escapeMode === 'xml' ? escapeXmlText(strVal) : strVal
    }
  }

  if (missingRequired.length > 0 && opts.allowMissing !== true) {
    return {
      ok: false,
      code: 'missing_required_fields',
      error: `缺少必填占位符字段：${missingRequired.join('、')}`,
      missing: missingRequired,
      content: null,
    }
  }

  const content = String(templateText ?? '').replace(
    /\{\{\s*([\w\u4e00-\u9fff][\w\u4e00-\u9fff.()]*)\s*\}\}/g,
    (whole, key) => (Object.prototype.hasOwnProperty.call(resolved, key) ? resolved[key] : whole),
  )

  return {
    ok: true,
    mode: opts.mode || 'clean_fill',
    content,
    missing: missingRequired,
    appliedCount: scan.totalOccurrences,
    fields: scan.fields,
  }
}

/**
 * 槽位解析（源自 element-templatesHybridSystem slot_resolution_service.py find_slot_paths / _walk）。
 */
function _walkSlotNodes(children, slotKey, currentPath) {
  const results = []
  if (!Array.isArray(children)) return results
  for (const child of children) {
    if (!child || typeof child !== 'object') continue
    const nextPath = [...currentPath, String(child.name ?? '')]
    if (child.kind === slotKey) results.push(nextPath)
    results.push(..._walkSlotNodes(child.children, slotKey, nextPath))
  }
  return results
}

export function findSlotPaths(folderTemplate, slotKey) {
  const structure = folderTemplate?.structure || folderTemplate || {}
  return _walkSlotNodes(structure.children || [], slotKey, [])
}

function _isSafeRelativeSegments(segments) {
  if (!Array.isArray(segments) || segments.length === 0) return false
  for (const raw of segments) {
    const seg = String(raw ?? '').trim()
    if (!seg || seg === '.' || seg === '..') return false
    if (seg.includes('..') || seg.includes('/') || seg.includes('\\') || /^[A-Za-z]:/.test(seg) || seg.startsWith('/')) {
      return false
    }
  }
  return true
}

function _validateWithinRoot(workspaceRoot, relPath) {
  const norm = String(relPath ?? '').replace(/\\/g, '/').trim()
  if (!norm || norm.startsWith('/') || /^[A-Za-z]:/.test(norm) || isAbsolute(norm)) return false
  const parts = norm.split('/')
  if (parts.some((p) => !p || p === '.' || p === '..')) return false
  if (workspaceRoot) {
    const rootAbs = resolve(workspaceRoot)
    const fullAbs = resolve(rootAbs, norm)
    if (fullAbs !== rootAbs && !fullAbs.startsWith(`${rootAbs}${sep}`)) return false
  }
  return true
}

/**
 * 槽位落位解析三态显式返回：
 * - 唯一命中且路径安全 → { ok: true, resolvedBy: 'slot', path, segments, skip: false }
 * - 多节点同 slot → { ok: false, code: 'slot_ambiguous', hits }
 * - 无命中 → 有 legacyPath 则回退兼容，否则 { ok: true, resolvedBy: 'legacy', skip: true, path: '' }
 * - 节点含 ../ 或绝对路径/越出 workspaceRoot → { ok: false, code: 'slot_path_traversal' }
 */
export function resolveSlotDestination({ folderTemplate, slotKey, legacyPath = '', workspaceRoot = '', fileName = '', existingFiles = null } = {}) {
  const key = String(slotKey ?? '').trim()
  if (!key) {
    if (legacyPath) {
      if (!_validateWithinRoot(workspaceRoot, legacyPath)) {
        return { ok: false, code: 'slot_path_traversal', error: '旧绑定路径越界，已拒绝' }
      }
      return { ok: true, resolvedBy: RESOLVED_BY_LEGACY, path: legacyPath, skip: false }
    }
    return { ok: true, resolvedBy: RESOLVED_BY_LEGACY, path: '', skip: true }
  }

  const hits = findSlotPaths(folderTemplate, key)
  if (hits.length > 1) {
    return {
      ok: false,
      code: 'slot_ambiguous',
      error: `槽位 ${key} 命中 ${hits.length} 个节点，存在歧义，请明确指定`,
      hits: hits.map((segs) => segs.join('/')),
    }
  }
  if (hits.length === 1) {
    const segments = hits[0]
    if (!_isSafeRelativeSegments(segments)) {
      return {
        ok: false,
        code: 'slot_path_traversal',
        error: `槽位 ${key} 节点路径非法或尝试越界`,
        path: segments.join('/'),
      }
    }
    const dirRel = segments.join('/')
    const finalRel = fileName ? `${dirRel}/${fileName}` : dirRel
    if (!_validateWithinRoot(workspaceRoot, finalRel)) {
      return {
        ok: false,
        code: 'slot_path_traversal',
        error: `槽位 ${key} 落位路径越出工作目录`,
        path: finalRel,
      }
    }
    const overwriteConflict = Array.isArray(existingFiles) && fileName && existingFiles.includes(finalRel)
    if (overwriteConflict) {
      return {
        ok: false,
        code: 'slot_target_exists',
        error: `目标位置已存在文件（不无提示覆盖）：${finalRel}`,
        path: finalRel,
      }
    }
    return {
      ok: true,
      resolvedBy: RESOLVED_BY_SLOT,
      path: finalRel,
      dirPath: dirRel,
      segments,
      skip: false,
    }
  }

  if (legacyPath) {
    if (!_validateWithinRoot(workspaceRoot, legacyPath)) {
      return { ok: false, code: 'slot_path_traversal', error: '旧绑定路径越界，已拒绝' }
    }
    return { ok: true, resolvedBy: RESOLVED_BY_LEGACY, path: legacyPath, skip: false }
  }
  return { ok: true, resolvedBy: RESOLVED_BY_LEGACY, path: '', skip: true, reason: 'slot_not_found' }
}
