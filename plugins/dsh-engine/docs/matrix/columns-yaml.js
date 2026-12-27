// Workflow/matrix column validation, minimal YAML parser, and precompiled column asset loader.
import { WORKFLOW_COLUMN_FORMATS, MATRIX_COLUMN_FORMATS } from '../shared/constants.js'
import NDA_TABULAR_COLUMNS from '../upstream/mike-workflows/nda-tabular-review/table-columns.json' with { type: 'json' }
import COMMERCIAL_AGREEMENT_COLUMNS from '../upstream/tabular-schemas/commercial-agreement-tabular-review/table-columns.json' with { type: 'json' }
import MA_DILIGENCE_COLUMNS from '../upstream/diligence-schema/ma-diligence.json' with { type: 'json' }
import { matrixError } from './schema.js'

export { WORKFLOW_COLUMN_FORMATS, MATRIX_COLUMN_FORMATS }

const REVIEW_ROOT_KEYS = new Set(['$schema', 'columns'])
const REVIEW_COLUMN_KEYS = new Set(['index', 'name', 'format', 'prompt', 'tags'])
const REVIEW_COLUMN_ID_KEYS = new Set(['id', 'column_id', 'columnId'])

export const reviewIssue = (code, field, message, extra = {}) => ({ code, field, message, ...extra })

export function columnFailure(issues) {
  const summary = issues.slice(0, 6).map(item => item.message).join('；')
  return { ok: false, code: 'columns_invalid', error: `列定义校验失败：${summary}`, issues }
}

function validateSingleColumn(column, position, { formats, allowedKeys, allowId, namesSeen, idsSeen, issues }) {
  const pointer = `columns[${position}]`
  if (!column || typeof column !== 'object' || Array.isArray(column)) {
    issues.push(reviewIssue('column_not_object', pointer, `${pointer} 必须是对象`))
    return
  }
  if (!Number.isInteger(column.index) || column.index !== position) {
    issues.push(reviewIssue('non_contiguous_index', `${pointer}.index`,
      `列 index 必须从 0 连续（断号/乱序）：${pointer}.index=${JSON.stringify(column.index)}（应为 ${position}）`,
      { columnIndex: position, value: column.index, expected: position }))
  }
  for (const key of Object.keys(column)) {
    if (!allowedKeys.has(key)) issues.push(reviewIssue('unknown_column_field', `${pointer}.${key}`, `${pointer} 含未知字段：${key}`))
  }
  const name = column.name
  if (typeof name !== 'string' || name.trim() === '') issues.push(reviewIssue('empty_name', `${pointer}.name`, `${pointer}.name 必须是非空字符串`))
  else if (namesSeen.has(name)) {
    issues.push(reviewIssue('duplicate_name', `${pointer}.name`, `列 name 重复：${name}（首次出现于 columns[${namesSeen.get(name)}].name）`, { columnIndex: position, name, firstIndex: namesSeen.get(name) }))
  } else namesSeen.set(name, position)
  if (typeof column.prompt !== 'string' || column.prompt.trim() === '') {
    issues.push(reviewIssue('empty_prompt', `${pointer}.prompt`, `${pointer}.prompt 必须是非空字符串（列名 ${String(name ?? '')}）`))
  }
  if (!formats.includes(column.format)) {
    issues.push(reviewIssue('unsupported_format', `${pointer}.format`, `${pointer}.format 不受支持：${JSON.stringify(column.format)}（允许：${formats.join('/')}）`))
  }
  const tags = column.tags
  if (column.format === 'tag') {
    if (!Array.isArray(tags) || !tags.length) issues.push(reviewIssue('missing_tags', `${pointer}.tags`, `${pointer}.tags：tag 列必须带非空 tags 数组`))
    else {
      if (tags.some(t => typeof t !== 'string' || t.trim() === '')) issues.push(reviewIssue('invalid_tags', `${pointer}.tags`, `${pointer}.tags：tag 值必须是非空字符串`))
      if (new Set(tags).size !== tags.length) issues.push(reviewIssue('duplicate_tags', `${pointer}.tags`, `${pointer}.tags：tag 值不得重复`))
    }
  } else if (tags !== undefined) {
    issues.push(reviewIssue('unexpected_tags', `${pointer}.tags`, `${pointer}.tags：仅 format=tag 的列可定义 tags`))
  }
  if (allowId) {
    const rawId = column.id ?? column.column_id ?? column.columnId
    if (rawId !== undefined && rawId !== null && rawId !== '') {
      if (typeof rawId !== 'string') issues.push(reviewIssue('invalid_column_id', `${pointer}.id`, `${pointer}.id 必须是字符串`))
      else if (idsSeen.has(rawId)) issues.push(reviewIssue('duplicate_column_id', `${pointer}.id`, `${pointer}.id 重复：${rawId}（首次出现于 columns[${idsSeen.get(rawId)}].id）`))
      else idsSeen.set(rawId, position)
    }
  }
}

export function validateWorkflowColumns(input, options = {}) {
  const extended = options.extended === true, allowId = options.allowId === true
  const formats = extended ? MATRIX_COLUMN_FORMATS : WORKFLOW_COLUMN_FORMATS
  const allowedKeys = allowId ? new Set([...REVIEW_COLUMN_KEYS, ...REVIEW_COLUMN_ID_KEYS]) : REVIEW_COLUMN_KEYS
  const data = Array.isArray(input) ? { columns: input } : input
  if (!data || typeof data !== 'object' || Array.isArray(data)) return columnFailure([reviewIssue('invalid_root', '$', '列定义必须是对象或数组')])
  const issues = []
  for (const key of Object.keys(data)) {
    if (!REVIEW_ROOT_KEYS.has(key)) issues.push(reviewIssue('unknown_root_field', key, `未知顶层字段：${key}（仅允许 $schema/columns）`))
  }
  const columns = data.columns
  if (!Array.isArray(columns) || !columns.length) {
    issues.push(reviewIssue('empty_columns', 'columns', 'columns 必须是非空数组'))
    return columnFailure(issues)
  }
  const namesSeen = new Map(), idsSeen = new Map()
  columns.forEach((col, pos) => validateSingleColumn(col, pos, { formats, allowedKeys, allowId, namesSeen, idsSeen, issues }))
  if (issues.length) return columnFailure(issues)
  return {
    ok: true,
    columns: columns.map((col, pos) => {
      const result = { index: pos, name: col.name, format: col.format, prompt: col.prompt }
      if (col.tags !== undefined) result.tags = [...col.tags]
      if (allowId) {
        const rawId = col.id ?? col.column_id ?? col.columnId
        if (typeof rawId === 'string' && rawId !== '') result.id = rawId
      }
      return result
    }),
  }
}

function parseYamlScalar(raw) {
  const value = String(raw ?? '').trim()
  if (value === '') return ''
  if (value.startsWith('"') && value.endsWith('"')) { try { return JSON.parse(value) } catch { return value.slice(1, -1) } }
  if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replace(/''/g, "'")
  if (value === 'null' || value === '~') return null
  if (value === 'true') return true
  if (value === 'false') return false
  if (/^-?\d+(?:\.\d+)?$/.test(value)) return Number(value)
  return value
}

const yamlBlockInfo = raw => {
  const match = /^([>|])([+-]?)$/.exec(raw.trim())
  return match ? { style: match[1], chomp: match[2] } : null
}

function readYamlBlock(lines, keyIndent, style, chomp, startLine) {
  const collected = []
  let j = startLine, blockIndent = null
  while (j < lines.length) {
    const row = lines[j]
    if (row.trim() === '') { collected.push(''); j += 1; continue }
    const indent = row.match(/^ */)[0].length
    if (indent <= keyIndent) break
    if (blockIndent === null) blockIndent = indent
    if (indent < blockIndent) break
    collected.push(row.slice(blockIndent))
    j += 1
  }
  while (collected.length && collected[collected.length - 1] === '') collected.pop()
  let body = style === '|' ? collected.join('\n') : ''
  if (style !== '|') {
    let prevBlank = true
    for (const row of collected) {
      if (row === '') { body += '\n'; prevBlank = true }
      else { if (!prevBlank) body += ' '; body += row.trim(); prevBlank = false }
    }
  }
  if (chomp !== '+' && chomp !== '-') body += '\n'
  return { value: body, next: j }
}

function parseYamlColumnField(lines, i, indent, key, rest, target) {
  if (rest === '') {
    if ((i + 1 < lines.length ? lines[i + 1] : '').trim().startsWith('- ')) {
      const items = []
      let j = i + 1
      while (j < lines.length) {
        const row = lines[j]
        if (row.trim() === '') { j += 1; continue }
        if (row.match(/^ */)[0].length <= indent) break
        const item = /^\s*-\s+(.*)$/.exec(row)
        if (!item) break
        items.push(parseYamlScalar(item[1]))
        j += 1
      }
      target[key] = items
      return j
    }
    target[key] = ''
    return i + 1
  }
  if (rest.startsWith('[') && rest.endsWith(']')) {
    target[key] = rest.slice(1, -1).split(',').map(p => parseYamlScalar(p)).filter(p => p !== '')
    return i + 1
  }
  const block = yamlBlockInfo(rest)
  if (block) { const { value, next } = readYamlBlock(lines, indent, block.style, block.chomp, i + 1); target[key] = value; return next }
  target[key] = parseYamlScalar(rest)
  return i + 1
}

export function parseColumnsYaml(text) {
  const source = String(text ?? '').replace(/^\uFEFF/, ''), trimmed = source.trim()
  if (!trimmed) throw matrixError('yaml_parse_error', 'YAML 内容为空', 422)
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try { return JSON.parse(trimmed) } catch (error) { throw matrixError('yaml_parse_error', `JSON 解析失败：${error.message}`, 422) }
  }
  const lines = source.split(/\r?\n/), root = {}
  let current = null, inColumns = false, i = 0
  while (i < lines.length) {
    const line = lines[i].replace(/\r$/, '')
    if (line.trim() === '' || line.trim().startsWith('#')) { i += 1; continue }
    if (/^\t/.test(line)) throw matrixError('yaml_parse_error', `YAML 不支持制表符缩进（第 ${i + 1} 行）`, 422)
    const indent = line.match(/^ */)[0].length, content = line.slice(indent)
    if (indent === 0) {
      const m = /^([A-Za-z0-9_$.-]+):(.*)$/.exec(content)
      if (!m) throw matrixError('yaml_parse_error', `YAML 顶层无法解析（第 ${i + 1} 行）：${content}`, 422)
      const [, key, rawRest] = m, rest = rawRest.trim()
      if (key === 'columns' && rest === '') { inColumns = true; root.columns = []; current = null; i += 1; continue }
      const block = yamlBlockInfo(rest)
      if (block) { const r = readYamlBlock(lines, indent, block.style, block.chomp, i + 1); root[key] = r.value; i = r.next; continue }
      root[key] = parseYamlScalar(rest); i += 1; continue
    }
    if (!inColumns) throw matrixError('yaml_parse_error', `YAML 无法解析（第 ${i + 1} 行）：${content}`, 422)
    const itemMatch = /^-\s+([A-Za-z0-9_$.-]+):(.*)$/.exec(content)
    if (itemMatch && indent <= 4) {
      current = {}; root.columns.push(current)
      const rest = itemMatch[2].trim(), block = yamlBlockInfo(rest)
      if (block) { const r = readYamlBlock(lines, indent, block.style, block.chomp, i + 1); current[itemMatch[1]] = r.value; i = r.next; continue }
      current[itemMatch[1]] = parseYamlScalar(rest); i += 1; continue
    }
    const fieldMatch = /^([A-Za-z0-9_$.-]+):(.*)$/.exec(content)
    if (!fieldMatch || !current) throw matrixError('yaml_parse_error', `YAML 列项无法解析（第 ${i + 1} 行）：${content}`, 422)
    i = parseYamlColumnField(lines, i, indent, fieldMatch[1], fieldMatch[2].trim(), current)
  }
  return root
}

const COLUMN_ASSET_DEFS = [
  { id: 'nda-tabular-review', kind: 'workflow', aliases: ['nda-tabular-review', 'mike-workflows/nda-tabular-review', 'nda'] },
  { id: 'commercial-agreement-tabular-review', kind: 'workflow', aliases: ['commercial-agreement-tabular-review', 'tabular-schemas/commercial-agreement-tabular-review', 'commercial-agreement'] },
  { id: 'diligence/ma-diligence', kind: 'ma', variant: 'standard', aliases: ['diligence/ma-diligence', 'ma-diligence', 'ma-diligence-standard'] },
  { id: 'diligence/ma-diligence-quick', kind: 'ma', variant: 'quick', aliases: ['diligence/ma-diligence-quick', 'ma-diligence-quick'] },
]

function resolveColumnAssetDef(assetId) {
  const key = String(assetId ?? '').trim().toLowerCase()
  if (!key) return null
  return COLUMN_ASSET_DEFS.find(def => def.id.toLowerCase() === key
    || def.aliases.some(a => { const l = a.toLowerCase(); return l === key || l.endsWith(`/${key}`) })) ?? null
}

export function loadColumnAsset(assetId) {
  const def = resolveColumnAssetDef(assetId)
  if (!def) throw matrixError('asset_not_found', `未知列资产：${String(assetId ?? '')}`, 404)
  if (def.kind === 'workflow') {
    const data = def.id === 'nda-tabular-review' ? NDA_TABULAR_COLUMNS : COMMERCIAL_AGREEMENT_COLUMNS
    return { id: def.id, kind: def.kind, variant: 'standard', root: { ...(data.$schema ? { $schema: data.$schema } : {}), columns: data.columns }, columns: data.columns }
  }
  const source = def.variant === 'quick' ? MA_DILIGENCE_COLUMNS.quick?.columns : MA_DILIGENCE_COLUMNS.columns
  return { id: def.id, kind: def.kind, variant: def.variant, root: { columns: source }, columns: source }
}
