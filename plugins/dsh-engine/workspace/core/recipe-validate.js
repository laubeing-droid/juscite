import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DATE_RE, isRecord, writeJsonAtomicSync } from '../lib/shared.js'
import { RECIPES, RECIPE_TOOL_TABLE, U0163_MATRIX_COLUMN_FORMATS } from './recipe-catalog.js'

/** 发布前/执行前配方 lint：write/MCP/外发/空 allow/delegate_task/未登记工具或缺 schema 均具名拒。 */
export function lintRecipe(recipe) {
  const reasons = []
  const recipeId = typeof recipe?.id === 'string' && recipe.id.trim() ? recipe.id.trim() : ''
  const scan = (role, tools, required) => {
    if (tools === undefined || tools === null) {
      if (required) reasons.push({ recipe: recipeId, role, tool: null })
      return
    }
    if (!Array.isArray(tools) || tools.length === 0) { reasons.push({ recipe: recipeId, role, tool: null }); return }
    if (tools.includes('*')) { reasons.push({ recipe: recipeId, role, tool: '*' }); return }
    for (const raw of tools) {
      const tool = typeof raw === 'string' ? raw.trim() : ''
      if (tool === '') reasons.push({ recipe: recipeId, role, tool: null })
      else if (tool === 'delegate_task' || RECIPE_TOOL_TABLE[tool] !== 'read') reasons.push({ recipe: recipeId, role, tool })
    }
  }
  scan('parent', recipe?.parent?.tools, false)
  scan('leaf', recipe?.leaf?.tools, true)
  if (!isRecord(recipe?.leaf?.schema)) reasons.push({ recipe: recipeId, role: 'leaf', tool: 'leaf.schema' })
  return reasons.length > 0 ? { ok: false, reasons } : { ok: true }
}

/** 配方允许工具清单与律师启用集的交集（执行前强制）。 */
export function effectiveTools(recipe, enabledToolIds) {
  const declared = Array.isArray(recipe?.leaf?.tools) ? recipe.leaf.tools : []
  const enabled = new Set(Array.isArray(enabledToolIds) ? enabledToolIds.map(String) : [])
  const tools = []
  for (const tool of declared) {
    if (typeof tool === 'string' && enabled.has(tool) && !tools.includes(tool)) tools.push(tool)
  }
  return tools.length > 0 ? { tools, ok: true } : { tools: [], ok: false, reason: 'no_tools_enabled' }
}

function schemaTypeMatches(expected, value) {
  const types = Array.isArray(expected) ? expected : [expected]
  return types.some((type) => {
    if (type === 'null') return value === null
    if (type === 'array') return Array.isArray(value)
    if (type === 'object') return isRecord(value)
    if (type === 'integer') return typeof value === 'number' && Number.isInteger(value)
    if (type === 'number') return typeof value === 'number' && Number.isFinite(value)
    if (type === 'string') return typeof value === 'string'
    if (type === 'boolean') return typeof value === 'boolean'
    return type === 'json'
  })
}

function validateSchemaNode(schema, value, path, errors) {
  if (!isRecord(schema)) { errors.push({ path, code: 'schema_invalid' }); return }
  if (schema.type !== undefined && !schemaTypeMatches(schema.type, value)) { errors.push({ path, code: 'wrong_type' }); return }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) errors.push({ path, code: 'invalid_enum' })
  if (typeof value === 'string' && typeof schema.minLength === 'number' && value.length < schema.minLength) errors.push({ path, code: 'too_short' })
  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) errors.push({ path, code: 'too_few_items' })
    if (schema.items) value.forEach((item, index) => validateSchemaNode(schema.items, item, `${path}[${index}]`, errors))
  }
  if (isRecord(value) && (schema.type === 'object' || schema.properties)) {
    const props = schema.properties ?? {}
    for (const key of Array.isArray(schema.required) ? schema.required : []) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) errors.push({ path: `${path}.${key}`, code: 'missing_field' })
    }
    for (const [key, child] of Object.entries(value)) {
      if (Object.prototype.hasOwnProperty.call(props, key)) validateSchemaNode(props[key], child, `${path}.${key}`, errors)
      else if (schema.additionalProperties === false) errors.push({ path: `${path}.${key}`, code: 'unknown_key' })
    }
  }
}

function findApprovalKey(value, path, errors) {
  if (Array.isArray(value)) { value.forEach((item, index) => findApprovalKey(item, `${path}[${index}]`, errors)); return }
  if (!value || typeof value !== 'object') return
  for (const [key, child] of Object.entries(value)) {
    const childPath = `${path}.${key}`
    if (/approv/i.test(key)) errors.push({ path: childPath, code: 'launch_approval_semantics_forbidden' })
    else findApprovalKey(child, childPath, errors)
  }
}

function validateDocketSemantics(value, errors) {
  if (value.calendar_written !== false) errors.push({ path: '$.calendar_written', code: 'docket_calendar_write_forbidden' })
  const serviceDate = typeof value.service_date === 'string' ? value.service_date.trim() : ''
  if (serviceDate === '') {
    if (value.needs_verification !== true) errors.push({ path: '$.needs_verification', code: 'docket_unknown_service_requires_verification' })
    if (value.deadline !== null) errors.push({ path: '$.deadline', code: 'docket_unknown_service_deadline_forbidden' })
  } else if (!DATE_RE.test(serviceDate)) {
    errors.push({ path: '$.service_date', code: 'invalid_date' })
  } else if (value.deadline !== null && !(typeof value.deadline === 'string' && DATE_RE.test(value.deadline))) {
    errors.push({ path: '$.deadline', code: 'invalid_date' })
  }
}

function validateLaunchSemantics(recipe, value, errors) {
  if (value.window_weeks !== recipe.windows.lookahead_weeks) errors.push({ path: '$.window_weeks', code: 'launch_window_mismatch' })
  findApprovalKey(value, '$', errors)
  for (const [index, row] of (Array.isArray(value.recommendations) ? value.recommendations : []).entries()) {
    if (!isRecord(row)) continue
    const base = `$.recommendations[${index}]`
    if (typeof row.publish_date === 'string' && !DATE_RE.test(row.publish_date)) errors.push({ path: `${base}.publish_date`, code: 'invalid_date' })
    if (row.suggested_date !== null && row.suggested_date !== undefined) {
      if (typeof row.suggested_date !== 'string' || !DATE_RE.test(row.suggested_date)) errors.push({ path: `${base}.suggested_date`, code: 'invalid_date' })
      else if (typeof row.publish_date === 'string' && DATE_RE.test(row.publish_date) && !(row.suggested_date < row.publish_date)) {
        errors.push({ path: `${base}.suggested_date`, code: 'launch_suggested_date_not_before_publish' })
      }
    }
  }
}

function validateRenewalSemantics(recipe, value, errors) {
  const defaultDays = recipe.windows.default_days
  if (value.default_days !== defaultDays) errors.push({ path: '$.default_days', code: 'renewal_default_overwritten' })
  const seen = new Set()
  for (const [index, item] of (Array.isArray(value.items) ? value.items : []).entries()) {
    if (!isRecord(item)) continue
    const base = `$.items[${index}]`
    if (seen.has(item.id)) errors.push({ path: `${base}.id`, code: 'renewal_duplicate_record' })
    seen.add(item.id)
    if (item.basis === 'default' && item.days !== defaultDays) errors.push({ path: `${base}.days`, code: 'renewal_default_days_mismatch' })
    if (item.basis === 'explicit' && (!Number.isInteger(item.days) || item.days <= 0)) errors.push({ path: `${base}.days`, code: 'renewal_days_invalid' })
    if (typeof item.due_date === 'string' && !DATE_RE.test(item.due_date)) errors.push({ path: `${base}.due_date`, code: 'invalid_date' })
  }
}

function validateDiligenceSemantics(value, errors) {
  const columnNames = new Set()
  for (const [index, column] of (Array.isArray(value.columns) ? value.columns : []).entries()) {
    if (!column || typeof column !== 'object') continue
    if (columnNames.has(column.name)) errors.push({ path: `$.columns[${index}].name`, code: 'diligence_duplicate_column' })
    columnNames.add(column.name)
    if (!U0163_MATRIX_COLUMN_FORMATS.includes(column.format)) errors.push({ path: `$.columns[${index}].format`, code: 'diligence_column_format_unknown' })
  }
  const rowIds = new Set()
  for (const [i, row] of (Array.isArray(value.rows) ? value.rows : []).entries()) {
    if (!row || typeof row !== 'object') continue
    if (rowIds.has(row.row_id)) errors.push({ path: `$.rows[${i}].row_id`, code: 'diligence_duplicate_row' })
    rowIds.add(row.row_id)
    const seenColumns = new Set()
    for (const [j, cell] of (Array.isArray(row.cells) ? row.cells : []).entries()) {
      if (!cell || typeof cell !== 'object') continue
      const base = `$.rows[${i}].cells[${j}]`
      if (!columnNames.has(cell.column)) errors.push({ path: `${base}.column`, code: 'diligence_column_unknown' })
      if (seenColumns.has(cell.column)) errors.push({ path: `${base}.column`, code: 'diligence_duplicate_cell' })
      seenColumns.add(cell.column)
      if (cell.state === 'found') {
        if (typeof cell.quote !== 'string' || cell.quote === '') errors.push({ path: `${base}.quote`, code: 'diligence_found_requires_quote' })
        if (typeof cell.location !== 'string' || cell.location === '') errors.push({ path: `${base}.location`, code: 'diligence_found_requires_location' })
        if (cell.value === null) errors.push({ path: `${base}.value`, code: 'diligence_found_requires_value' })
      } else if (cell.value !== null) errors.push({ path: `${base}.value`, code: 'diligence_nonfound_value_null' })
    }
  }
  if (!isRecord(value.rerun)) return
  const selected = Array.isArray(value.rerun.selected_row_ids) ? value.rerun.selected_row_ids : []
  const preserved = Array.isArray(value.rerun.preserved_row_ids) ? value.rerun.preserved_row_ids : []
  const selectedSet = new Set(selected), preservedSet = new Set(preserved)
  if (selected.length === 0) errors.push({ path: '$.rerun.selected_row_ids', code: 'diligence_rerun_selection_empty' })
  for (const id of preserved) if (selectedSet.has(id)) errors.push({ path: '$.rerun.preserved_row_ids', code: 'diligence_rerun_scope_conflict' })
  for (const id of selected) if (!rowIds.has(id)) errors.push({ path: '$.rerun.selected_row_ids', code: 'diligence_rerun_row_unknown' })
  for (const id of preserved) if (!rowIds.has(id)) errors.push({ path: '$.rerun.preserved_row_ids', code: 'diligence_rerun_row_unknown' })
  for (const id of rowIds) if (!selectedSet.has(id) && !preservedSet.has(id)) errors.push({ path: '$.rerun', code: 'diligence_rerun_scope_incomplete' })
}

function validateRecipeSemantics(recipe, value, errors) {
  if (!isRecord(value)) return
  if (recipe.id === 'docket') validateDocketSemantics(value, errors)
  else if (recipe.id === 'launch') validateLaunchSemantics(recipe, value, errors)
  else if (recipe.id === 'reg') { if (value.authority_modified !== false) errors.push({ path: '$.authority_modified', code: 'reg_authority_modified_forbidden' }) }
  else if (recipe.id === 'renewal') validateRenewalSemantics(recipe, value, errors)
  else if (recipe.id === 'diligence') validateDiligenceSemantics(value, errors)
}

/** 按配方 leaf.schema 做本地严格校验，通过才交回 parent。 */
export function validateLeafOutput(recipe, json) {
  const schema = recipe?.leaf?.schema
  if (!isRecord(schema)) return { ok: false, errors: [{ path: '$', code: 'schema_missing' }] }
  const errors = []
  validateSchemaNode(schema, json, '$', errors)
  validateRecipeSemantics(recipe, json, errors)
  return errors.length > 0 ? { ok: false, errors } : { ok: true }
}

/** 配方启用态策略：dataDir/recipes.json 存每配方启用态（缺省全部停用）。 */
export function createRecipePolicy({ dataDir } = {}) {
  const dir = String(dataDir ?? process.env.JUSCITE_DATA_DIR ?? '').trim()
  if (dir === '') throw new Error('recipe_policy_data_dir_missing')
  const file = join(dir, 'recipes.json')
  let state = (() => {
    let parsed
    try { parsed = JSON.parse(readFileSync(file, 'utf8')) } catch (error) {
      if (error && error.code === 'ENOENT') return {}
      throw new Error('recipe_policy_invalid: ' + (error instanceof Error ? error.message : String(error)))
    }
    if (!isRecord(parsed)) throw new Error('recipe_policy_invalid')
    return parsed
  })()
  const isEnabled = (id) => state[String(id ?? '')] === true
  const setEnabled = (id, enabled) => {
    const recipeId = String(id ?? '').trim()
    if (!Object.prototype.hasOwnProperty.call(RECIPES, recipeId)) {
      throw Object.assign(new Error('recipe_unknown: ' + recipeId), { code: 'recipe_unknown', workspaceStatus: 422 })
    }
    if (typeof enabled !== 'boolean') {
      throw Object.assign(new Error('recipe_enabled_invalid'), { code: 'recipe_enabled_invalid', workspaceStatus: 422 })
    }
    const next = {}
    for (const key of Object.keys(RECIPES)) next[key] = key === recipeId ? enabled : state[key] === true
    state = next
    writeJsonAtomicSync(file, state)
    return { id: recipeId, enabled }
  }
  const list = () => Object.values(RECIPES).map((recipe) => ({
    id: recipe.id, description: recipe.description, enabled: isEnabled(recipe.id),
    parentRole: recipe.parent.role, leafRole: recipe.leaf.role, tools: [...recipe.leaf.tools],
    windows: recipe.windows, categories: recipe.categories,
  }))
  return { file, isEnabled, setEnabled, list }
}

/** 可信 steering 模板渲染：只替换声明字段（case_id/leaf_role/inputs），输入只作数据。 */
export function renderSteering(recipe, { caseId = '', inputs = {} } = {}) {
  const esc = (s) => String(s ?? '').replaceAll('<', '\\u003c').replaceAll('>', '\\u003e')
  const payload = esc(JSON.stringify({ recipe: recipe?.id ?? '', leafRole: recipe?.leaf?.role ?? '', caseId: String(caseId ?? ''), inputs }))
  return String(recipe?.parent?.steering ?? '')
    .replaceAll('{{case_id}}', esc(caseId).replace(/[\r\n]/g, ' '))
    .replaceAll('{{leaf_role}}', esc(recipe?.leaf?.role ?? ''))
    .replaceAll('{{inputs}}', payload)
}

/** 校验通过的叶 JSON → 可回读 Markdown 草稿正文。 */
export function renderRecipeDraft(recipe, leaf) {
  return [
    `# 配方稿 · ${recipe?.id ?? ''}`, '',
    `- 配方：${recipe?.id ?? ''}（${recipe?.description ?? ''}）`,
    `- 叶子角色：${recipe?.leaf?.role ?? ''}`, '',
    '## 校验通过的叶子结果', '', '```json', JSON.stringify(leaf, null, 2), '```', '',
  ].join('\n')
}
