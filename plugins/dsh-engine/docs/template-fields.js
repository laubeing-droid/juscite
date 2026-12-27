/** P02-W03（A1022 / A1021 / K0240）：占位符提取/逐值保存/应用与槽位落位。 */
import { isAbsolute, resolve, sep } from 'node:path'
import { docsError, nowIso, xmlEscape } from './shared/utils.js'

export const RESOLVED_BY_SLOT = 'slot'
export const RESOLVED_BY_LEGACY = 'legacy'
export const escapeXmlText = xmlEscape

const PLACEHOLDER_RE = /\{\{\s*([\w\u4e00-\u9fff][\w\u4e00-\u9fff.()]*)\s*\}\}/g

const humanizeKey = (key) => String(key ?? '').replace(/[_-]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/\s+/g, ' ').trim()

function inferFieldType(key) {
  const s = String(key ?? '')
  if (/身份证|证件号|案号|账号|idcard|id_card|caseno|case_no|account/i.test(s)) return 'text'
  if (/date$|日期|时间/i.test(s)) return 'date'
  if (/address|description|purpose|premises|terms|地址|说明|事实|理由/i.test(s)) return 'textarea'
  if (/rent|deposit|salary|rate|value|amount|price|fee|period|percentage|quantity|count|金额|本金|利息|违约金|费用|数量/i.test(s)) return 'number'
  return 'text'
}

export function detectPlaceholderOccurrences(text, meta = {}) {
  const occurrences = [], part = meta.part || 'body', deleted = meta.deleted === true
  const paragraphs = String(text ?? '').split(/\r?\n/)
  const re = new RegExp(PLACEHOLDER_RE.source, 'g')
  for (let pIdx = 0; pIdx < paragraphs.length; pIdx += 1) {
    const paragraph = paragraphs[pIdx]
    re.lastIndex = 0
    let match
    while ((match = re.exec(paragraph)) !== null) {
      const key = match[1]
      occurrences.push({
        key, label: humanizeKey(key) || key, token: match[0], part, deleted,
        paragraph, paragraphIndex: pIdx, matchIndex: match.index, order: pIdx * 1_000_000 + match.index,
      })
    }
  }
  return occurrences.sort((a, b) => a.order - b.order)
}

export function extractFields(input, values = new Map(), fieldSchema = {}) {
  const parts = Array.isArray(input) ? input : [{ part: 'body', text: String(input ?? ''), deleted: false }]
  const allOccurrences = parts.flatMap((it) => detectPlaceholderOccurrences(it.text ?? '', { part: it.part || 'body', deleted: it.deleted === true }))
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
        key: occ.key, label: schemaDef.label || occ.label || occ.key,
        type: schemaDef.type || inferFieldType(occ.key),
        required: schemaDef.required !== undefined ? Boolean(schemaDef.required) : !occ.deleted,
        occurrences: 1, parts: [occ.part], historical: occ.deleted === true,
        hasDeletedOccurrence: occ.deleted === true, value: rawVal === undefined || rawVal === null ? null : String(rawVal),
      })
    }
  }
  return { unique: fieldsByKey.size, totalOccurrences: allOccurrences.length, occurrences: allOccurrences, fields: [...fieldsByKey.values()] }
}

export function buildPlaceholderEdits(occurrences, values = {}) {
  const getVal = (k) => (values instanceof Map ? values.get(k) : values?.[k])
  return occurrences.flatMap((occ) => {
    const raw = getVal(occ.key)
    if (raw === undefined || raw === null || String(raw) === '') return []
    return [{ key: occ.key, part: occ.part, order: occ.order, matchIndex: occ.matchIndex, find: occ.token, replace: String(raw) }]
  })
}

export function catalogFromPlaceholders(definitions = [], { scanErrors = [] } = {}) {
  const map = new Map()
  for (const def of definitions) {
    if (!def?.key || map.has(def.key)) continue
    map.set(def.key, {
      key: String(def.key), label: String(def.label || def.display_name || def.key),
      source: String(def.source || 'template'), category: String(def.category || 'general'),
      type: String(def.type || inferFieldType(def.key)),
      required: def.required !== undefined ? Boolean(def.required) : true, description: String(def.description || ''),
    })
  }
  return { ok: scanErrors.length === 0, definitions: [...map.values()].sort((a, b) => a.key.localeCompare(b.key, 'zh-CN')), scanErrors }
}

export function saveFieldValues(db, templateId, values = {}, opts = {}) {
  const tid = String(templateId ?? '').trim()
  if (!tid) throw docsError('缺少模板 id', 400, 'template_id_required')
  db.exec(`CREATE TABLE IF NOT EXISTS doc_template_field_values (
    template_id TEXT NOT NULL, field_key TEXT NOT NULL, value TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL, PRIMARY KEY (template_id, field_key))`)
  const rows = db.prepare('SELECT field_key, value, revision FROM doc_template_field_values WHERE template_id = ?').all(tid)
  const currentRev = rows.reduce((max, r) => Math.max(max, Number(r.revision || 0)), 0)
  if (opts.expectedRevision !== undefined && opts.expectedRevision !== null && Number(opts.expectedRevision) !== currentRev) {
    throw Object.assign(docsError(`字段值版本冲突：当前 ${currentRev}，请求 ${opts.expectedRevision}`, 409, 'field_values_revision_conflict'), { currentRevision: currentRev })
  }
  const nextRev = currentRev + 1, now = nowIso()
  const upsert = db.prepare(`INSERT INTO doc_template_field_values (template_id, field_key, value, revision, updated_at)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT(template_id, field_key) DO UPDATE SET value = excluded.value, revision = excluded.revision, updated_at = excluded.updated_at`)
  db.exec('BEGIN IMMEDIATE')
  try {
    for (const [k, v] of Object.entries(values || {})) if (v !== undefined) upsert.run(tid, String(k), v === null ? '' : String(v), nextRev, now)
    db.exec('COMMIT')
  } catch (err) { try { db.exec('ROLLBACK') } catch {} throw err }
  return readFieldValues(db, tid)
}

export function readFieldValues(db, templateId) {
  const tid = String(templateId ?? '').trim()
  try {
    const rows = db.prepare('SELECT field_key, value, revision, updated_at FROM doc_template_field_values WHERE template_id = ?').all(tid)
    const values = {}
    let revision = 0
    for (const row of rows) { values[row.field_key] = row.value; revision = Math.max(revision, Number(row.revision || 0)) }
    return { templateId: tid, revision, values }
  } catch { return { templateId: tid, revision: 0, values: {} } }
}

function lookupRawValue(fieldKey, values, aliases) {
  let raw = values[fieldKey]
  if ((raw === undefined || raw === null || raw === '') && aliases[fieldKey] !== undefined) raw = values[aliases[fieldKey]]
  if (raw === undefined || raw === null || raw === '') {
    for (const [aliasKey, targetKey] of Object.entries(aliases)) {
      if (aliasKey === fieldKey && values[targetKey] !== undefined) return values[targetKey]
    }
  }
  return raw
}

export function applyFields(templateText, values = {}, opts = {}) {
  const escapeMode = opts.escapeXml === false ? 'raw' : 'xml'
  const scan = extractFields(templateText, values, opts.fieldSchema || {})
  const missingRequired = [], resolved = {}
  for (const field of scan.fields) {
    if (field.historical) continue
    let raw = lookupRawValue(field.key, values, opts.aliases || {})
    if (typeof raw === 'function') {
      try { raw = raw(field) } catch (err) {
        return { ok: false, code: 'field_producer_error', error: `字段 ${field.key} 取值失败：${err instanceof Error ? err.message : String(err)}`, failedField: field.key, content: null }
      }
    }
    if (raw === undefined || raw === null || String(raw) === '') {
      if (field.required) missingRequired.push(field.key)
      resolved[field.key] = opts.emptyPolicy === 'keep' ? `{{${field.key}}}` : ''
    } else {
      resolved[field.key] = escapeMode === 'xml' ? escapeXmlText(String(raw)) : String(raw)
    }
  }
  if (missingRequired.length > 0 && opts.allowMissing !== true) {
    return { ok: false, code: 'missing_required_fields', error: `缺少必填占位符字段：${missingRequired.join('、')}`, missing: missingRequired, content: null }
  }
  const content = String(templateText ?? '').replace(PLACEHOLDER_RE, (whole, key) => (Object.prototype.hasOwnProperty.call(resolved, key) ? resolved[key] : whole))
  return { ok: true, mode: opts.mode || 'clean_fill', content, missing: missingRequired, appliedCount: scan.totalOccurrences, fields: scan.fields }
}

function walkSlotNodes(children, slotKey, currentPath) {
  const results = []
  if (!Array.isArray(children)) return results
  for (const child of children) {
    if (!child || typeof child !== 'object') continue
    const nextPath = [...currentPath, String(child.name ?? '')]
    if (child.kind === slotKey) results.push(nextPath)
    results.push(...walkSlotNodes(child.children, slotKey, nextPath))
  }
  return results
}

export function findSlotPaths(folderTemplate, slotKey) {
  return walkSlotNodes((folderTemplate?.structure || folderTemplate || {}).children || [], slotKey, [])
}

function isSafeRelativeSegments(segments) {
  if (!Array.isArray(segments) || segments.length === 0) return false
  return segments.every((raw) => {
    const seg = String(raw ?? '').trim()
    return Boolean(seg) && seg !== '.' && seg !== '..' && !seg.includes('..') && !seg.includes('/') && !seg.includes('\\') && !/^[A-Za-z]:/.test(seg)
  })
}

function validateWithinRoot(workspaceRoot, relPath) {
  const norm = String(relPath ?? '').replace(/\\/g, '/').trim()
  if (!norm || norm.startsWith('/') || /^[A-Za-z]:/.test(norm) || isAbsolute(norm)) return false
  if (norm.split('/').some((p) => !p || p === '.' || p === '..')) return false
  if (workspaceRoot) {
    const rootAbs = resolve(workspaceRoot), fullAbs = resolve(rootAbs, norm)
    if (fullAbs !== rootAbs && !fullAbs.startsWith(`${rootAbs}${sep}`)) return false
  }
  return true
}

function resolveLegacyFallback(workspaceRoot, legacyPath, reason) {
  if (legacyPath) {
    if (!validateWithinRoot(workspaceRoot, legacyPath)) return { ok: false, code: 'slot_path_traversal', error: '旧绑定路径越界，已拒绝' }
    return { ok: true, resolvedBy: RESOLVED_BY_LEGACY, path: legacyPath, skip: false }
  }
  return { ok: true, resolvedBy: RESOLVED_BY_LEGACY, path: '', skip: true, ...(reason ? { reason } : {}) }
}

export function resolveSlotDestination({ folderTemplate, slotKey, legacyPath = '', workspaceRoot = '', fileName = '', existingFiles = null } = {}) {
  const key = String(slotKey ?? '').trim()
  if (!key) return resolveLegacyFallback(workspaceRoot, legacyPath)
  const hits = findSlotPaths(folderTemplate, key)
  if (hits.length > 1) return { ok: false, code: 'slot_ambiguous', error: `槽位 ${key} 命中 ${hits.length} 个节点，存在歧义，请明确指定`, hits: hits.map((s) => s.join('/')) }
  if (hits.length === 0) return resolveLegacyFallback(workspaceRoot, legacyPath, 'slot_not_found')
  const segments = hits[0]
  if (!isSafeRelativeSegments(segments)) return { ok: false, code: 'slot_path_traversal', error: `槽位 ${key} 节点路径非法或尝试越界`, path: segments.join('/') }
  const dirRel = segments.join('/'), finalRel = fileName ? `${dirRel}/${fileName}` : dirRel
  if (!validateWithinRoot(workspaceRoot, finalRel)) return { ok: false, code: 'slot_path_traversal', error: `槽位 ${key} 落位路径越出工作目录`, path: finalRel }
  if (Array.isArray(existingFiles) && fileName && existingFiles.includes(finalRel)) {
    return { ok: false, code: 'slot_target_exists', error: `目标位置已存在文件（不无提示覆盖）：${finalRel}`, path: finalRel }
  }
  return { ok: true, resolvedBy: RESOLVED_BY_SLOT, path: finalRel, dirPath: dirRel, segments, skip: false }
}
