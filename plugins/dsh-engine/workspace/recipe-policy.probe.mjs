// P13-W111 本地配方编排与校验探针（recipe-policy：parent/leaf、lint 四负例、五类配方夹具）。
// 只用合成材料；node plugins/dsh-engine/workspace/recipe-policy.probe.mjs（全绿 exit 0）。
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  RECIPES, RECIPE_TOOL_TABLE, lintRecipe, effectiveTools, validateLeafOutput, createRecipePolicy, renderSteering,
} from './recipe-policy.js'

const hasError = (verdict, code, pathPart) => verdict.ok === false
  && verdict.errors.some((e) => e.code === code && (pathPart === undefined || e.path.includes(pathPart)))

// ── 五类配方正例 JSON（合成） ────────────────────────────────────────────────
const DOCKET_OK = {
  case_id: 'case-docket-001',
  entries: [
    { category: 'single_case', source: 'docket/case-docket-001', summary: '单案 docket 记录已读取', reason: '单案范围核对' },
    { category: 'upcoming_hearing', source: 'docket/case-docket-001#hearing', summary: '14 日内一场合成听证', reason: '窗口 upcoming_hearing_days=14' },
    { category: 'new_service', source: 'docket/case-docket-001#service', summary: '新送达回执未载明送达日期', reason: '服务回执缺失送达日期' },
  ],
  service_date: null,
  needs_verification: true,
  deadline: null,
  calendar_written: false,
}

const LAUNCH_OK = {
  window_weeks: 6,
  recommendations: [
    { item_id: 'launch-1', suggestion: 'review', reason: '六周窗口内合成发布', publish_date: '2026-01-15', suggested_date: '2026-01-10' },
    { item_id: 'launch-2', suggestion: 'flag', reason: '合成内容含变更风险', publish_date: '2026-01-20', suggested_date: null },
    { item_id: 'launch-3', suggestion: 'fyi', reason: '仅告知审阅', publish_date: '2026-01-25', suggested_date: null },
    { item_id: 'launch-4', suggestion: 'skip', reason: '在六周窗口外', publish_date: '2026-06-01', suggested_date: null },
  ],
}

const REG_OK = {
  authority_modified: false,
  entries: [
    { tier: 'material', category: 'special_topic', announcement: '《合成条例》第十条修订，自 2026-03-01 施行。', reason: '影响条款适用，建议专项核对原文', source_url: 'https://example.invalid/reg/synthetic-1' },
    { tier: 'informational', category: 'time_point', announcement: '《合成办法》征求意见稿发布。', reason: '尚未生效，供时间点参考', source_url: 'https://example.invalid/reg/synthetic-2' },
    { tier: 'skip', category: 'gap', announcement: '《合成通知》仅调整文号格式。', reason: '与业务无关', source_url: 'https://example.invalid/reg/synthetic-3' },
  ],
}

const RENEWAL_OK = {
  default_days: 90,
  items: [
    { id: 'renew-1', source: 'contract/default', basis: 'default', days: 90, due_date: '2026-03-31' },
    { id: 'renew-2', source: 'contract/explicit', basis: 'explicit', days: 180, due_date: '2026-06-29' },
  ],
}

const DILIGENCE_PRIOR_PRESERVED = [
  { row_id: 'row-4', cells: [{ column: 'Notice', state: 'found', value: '30 days', quote: 'thirty (30) days notice', location: 'p.7' }] },
  { row_id: 'row-5', cells: [{ column: 'Notice', state: 'needs_review', value: null, quote: null, location: null }] },
]
const DILIGENCE_OK = {
  columns: [
    { name: 'Notice', format: 'text' },
    { name: 'ChangeOfControl', format: 'yes_no' },
    { name: 'AddedTerminationFee', format: 'monetary_amount' },
  ],
  rows: [
    { row_id: 'row-1', cells: [
      { column: 'Notice', state: 'found', value: '60 days', quote: 'sixty (60) days notice', location: 'p.1' },
      { column: 'ChangeOfControl', state: 'found', value: '[[Yes]]', quote: 'change of control', location: 'p.2' },
      { column: 'AddedTerminationFee', state: 'found', value: 'USD 100,000', quote: 'termination fee of USD 100,000', location: 'p.3' },
    ] },
    { row_id: 'row-2', cells: [
      { column: 'Notice', state: 'found', value: '45 days', quote: 'forty-five (45) days notice', location: 'p.4' },
      { column: 'ChangeOfControl', state: 'found', value: '[[No]]', quote: 'no change of control', location: 'p.5' },
      { column: 'AddedTerminationFee', state: 'needs_review', value: null, quote: null, location: null },
    ] },
    { row_id: 'row-3', cells: [
      { column: 'Notice', state: 'missing', value: null, quote: null, location: null },
      { column: 'ChangeOfControl', state: 'not_applicable', value: null, quote: null, location: null },
      { column: 'AddedTerminationFee', state: 'found', value: 'USD 25,000', quote: 'fee of USD 25,000', location: 'p.9' },
    ] },
    ...DILIGENCE_PRIOR_PRESERVED,
  ],
  rerun: { selected_row_ids: ['row-1', 'row-2', 'row-3'], preserved_row_ids: ['row-4', 'row-5'] },
}

const POSITIVE = { docket: DOCKET_OK, launch: LAUNCH_OK, reg: REG_OK, renewal: RENEWAL_OK, diligence: DILIGENCE_OK }

// (1) 五类配方 lintRecipe 全过且各自 schema 可校验正例 JSON
assert.deepEqual(Object.keys(RECIPES), ['docket', 'launch', 'reg', 'renewal', 'diligence'], 'RECIPES 恰五类配方')
for (const [id, recipe] of Object.entries(RECIPES)) {
  assert.equal(recipe.id, id, `${id} id 自洽`)
  assert.ok(recipe.parent && typeof recipe.parent.role === 'string' && recipe.parent.role.length > 0, `${id} parent.role 在位`)
  assert.ok(typeof recipe.parent.steering === 'string' && recipe.parent.steering.includes('{{case_id}}'), `${id} parent.steering 模板在位`)
  assert.ok(recipe.leaf && typeof recipe.leaf.role === 'string' && recipe.leaf.role.length > 0, `${id} leaf.role 在位`)
  assert.ok(Array.isArray(recipe.leaf.tools) && recipe.leaf.tools.length > 0, `${id} leaf.tools 非空`)
  assert.ok(recipe.leaf.schema && typeof recipe.leaf.schema === 'object', `${id} leaf.schema 在位`)
  assert.ok(recipe.windows && typeof recipe.windows === 'object', `${id} windows 在位`)
  assert.ok(Array.isArray(recipe.categories) && recipe.categories.length > 0, `${id} categories 非空`)
  assert.deepEqual(lintRecipe(recipe), { ok: true }, `${id} lintRecipe 通过`)
  for (const tool of recipe.leaf.tools) assert.equal(RECIPE_TOOL_TABLE[tool], 'read', `${id} 工具 ${tool} 属只读白名单`)
  const verdict = validateLeafOutput(recipe, POSITIVE[id])
  assert.deepEqual(verdict, { ok: true }, `${id} 正例 schema 校验通过: ${JSON.stringify(verdict)}`)
}

// (2) 四个负例 + 未登记/缺 schema/父级越权：各准确指出 {recipe, role, tool}
const withLeaf = (id, tools, extra = {}) => ({
  ...RECIPES.docket,
  id,
  leaf: { ...RECIPES.docket.leaf, tools, ...extra },
})
const expectReasons = (recipe, expected) => {
  const result = lintRecipe(recipe)
  assert.equal(result.ok, false, `${recipe.id} 应被 lint 拒绝`)
  assert.deepEqual(result.reasons, expected, `${recipe.id} reasons 精确`)
}
expectReasons(withLeaf('negative-write', ['case_files_list', 'workspace_write']), [
  { recipe: 'negative-write', role: 'leaf', tool: 'workspace_write' },
])
expectReasons(withLeaf('negative-mcp', ['case_files_list', 'mcp_call']), [
  { recipe: 'negative-mcp', role: 'leaf', tool: 'mcp_call' },
])
expectReasons(withLeaf('negative-external', ['case_files_list', 'web_research']), [
  { recipe: 'negative-external', role: 'leaf', tool: 'web_research' },
])
expectReasons(withLeaf('negative-open', []), [
  { recipe: 'negative-open', role: 'leaf', tool: null },
])
expectReasons(withLeaf('negative-star', ['case_files_list', '*']), [
  { recipe: 'negative-star', role: 'leaf', tool: '*' },
])
expectReasons(withLeaf('negative-unknown', ['case_files_list', 'synthetic_unregistered_tool']), [
  { recipe: 'negative-unknown', role: 'leaf', tool: 'synthetic_unregistered_tool' },
])
expectReasons(
  { ...RECIPES.docket, id: 'negative-parent-write', parent: { ...RECIPES.docket.parent, tools: ['workspace_write'] } },
  [{ recipe: 'negative-parent-write', role: 'parent', tool: 'workspace_write' }],
)
expectReasons(
  withLeaf('negative-schema', ['case_files_list'], { schema: undefined }),
  [{ recipe: 'negative-schema', role: 'leaf', tool: 'leaf.schema' }],
)
assert.notEqual(RECIPE_TOOL_TABLE.workspace_write, 'read', 'write 类工具在表中非 read')
assert.equal(RECIPE_TOOL_TABLE.mcp_call, 'mcp', 'MCP 工具在表中标 mcp')
assert.equal(RECIPE_TOOL_TABLE.web_research, 'external', '外发工具在表中标 external')

// (3) leaf.tools 含 delegate_task 的配方被拒（二级派发阻断）
expectReasons(withLeaf('negative-delegate', ['case_files_list', 'delegate_task']), [
  { recipe: 'negative-delegate', role: 'leaf', tool: 'delegate_task' },
])

// (4) effectiveTools：交集为空→ no_tools_enabled；非空取交集并保配方顺序
const enabledReadIds = Object.keys(RECIPE_TOOL_TABLE).filter((id) => RECIPE_TOOL_TABLE[id] === 'read')
assert.deepEqual(effectiveTools(RECIPES.docket, ['workspace_write']), { tools: [], ok: false, reason: 'no_tools_enabled' }, '空交集 no_tools_enabled')
assert.deepEqual(effectiveTools(RECIPES.docket, []), { tools: [], ok: false, reason: 'no_tools_enabled' }, '空启用集 no_tools_enabled')
const narrowed = effectiveTools(RECIPES.docket, ['workspace_write', 'case_research_get', 'case_files_list'])
assert.deepEqual(narrowed, { tools: ['case_files_list', 'case_research_get'], ok: true }, '有效集取配方与启用集交集')
assert.deepEqual(effectiveTools(RECIPES.docket, enabledReadIds), { tools: [...RECIPES.docket.leaf.tools], ok: true }, '全量只读启用集给回配方清单')

// 合法叶 JSON：docket 无送达日期 → needs_verification=true；不产生期限也不写日历
assert.equal(DOCKET_OK.service_date, null)
assert.equal(DOCKET_OK.needs_verification, true)
assert.equal(DOCKET_OK.deadline, null)
assert.equal(DOCKET_OK.calendar_written, false)
assert.ok(hasError(validateLeafOutput(RECIPES.docket, { ...DOCKET_OK, deadline: '2026-02-01' }), 'docket_unknown_service_deadline_forbidden', '$.deadline'), '送达不明推断期限被拒')
assert.ok(hasError(validateLeafOutput(RECIPES.docket, { ...DOCKET_OK, needs_verification: false }), 'docket_unknown_service_requires_verification', '$.needs_verification'), '送达不明必须 needs_verification=true')
assert.ok(hasError(validateLeafOutput(RECIPES.docket, { ...DOCKET_OK, calendar_written: true }), 'docket_calendar_write_forbidden', '$.calendar_written'), '不写日历（calendar_written 必须 false）')

// 四个非法叶 JSON（含 write 动作、含 MCP 调用、含外发、schema 缺字段）在父级前拒
const WRITE_LEAF = { ...DOCKET_OK, tool_calls: [{ name: 'workspace_write', arguments: { path: 'notes.md' } }] }
const MCP_LEAF = { ...DOCKET_OK, mcp_calls: [{ server: 'synthetic', tool: 'fetch' }] }
const OUTBOUND_LEAF = { ...DOCKET_OK, outbound: { webhook: 'https://example.invalid/hook' } }
const { needs_verification: _omitNeedsVerification, ...MISSING_FIELD_LEAF } = DOCKET_OK
assert.ok(hasError(validateLeafOutput(RECIPES.docket, WRITE_LEAF), 'unknown_key', '$.tool_calls'), '含 write 动作叶拒')
assert.ok(hasError(validateLeafOutput(RECIPES.docket, MCP_LEAF), 'unknown_key', '$.mcp_calls'), '含 MCP 调用叶拒')
assert.ok(hasError(validateLeafOutput(RECIPES.docket, OUTBOUND_LEAF), 'unknown_key', '$.outbound'), '含外发叶拒')
assert.ok(hasError(validateLeafOutput(RECIPES.docket, MISSING_FIELD_LEAF), 'missing_field', '$.needs_verification'), 'schema 缺字段叶拒')
assert.ok(hasError(validateLeafOutput(RECIPES.docket, { ...DOCKET_OK, entries: 'not-array' }), 'wrong_type', '$.entries'), '错类型叶拒')
assert.ok(hasError(validateLeafOutput(RECIPES.docket, { ...DOCKET_OK, entries: [{ category: 'bogus', source: 's', summary: 'x', reason: 'y' }] }), 'invalid_enum', '$.entries[0].category'), '非法枚举叶拒')

// launch：review/flag/fyi/skip 建议 + 发布日期前建议日；无批准语义
assert.deepEqual([...new Set(LAUNCH_OK.recommendations.map((row) => row.suggestion))].sort(), ['flag', 'fyi', 'review', 'skip'])
assert.equal(/approv/i.test(JSON.stringify(LAUNCH_OK)), false, 'launch 正例无批准语义字段')
assert.ok(LAUNCH_OK.recommendations[0].suggested_date < LAUNCH_OK.recommendations[0].publish_date, '建议日在发布日期前')
assert.ok(hasError(validateLeafOutput(RECIPES.launch, { ...LAUNCH_OK, approval: true }), 'launch_approval_semantics_forbidden', '$.approval'), '批准字段被拒')
assert.ok(hasError(validateLeafOutput(RECIPES.launch, { ...LAUNCH_OK, recommendations: [{ ...LAUNCH_OK.recommendations[0], suggested_date: '2026-01-20' }] }), 'launch_suggested_date_not_before_publish'), '建议日晚于发布日被拒')
assert.ok(hasError(validateLeafOutput(RECIPES.launch, { ...LAUNCH_OK, window_weeks: 8 }), 'launch_window_mismatch', '$.window_weeks'), '六周窗口外被拒')
assert.ok(hasError(validateLeafOutput(RECIPES.launch, { ...LAUNCH_OK, recommendations: [{ ...LAUNCH_OK.recommendations[0], suggestion: 'approved' }] }), 'invalid_enum'), '非法建议枚举被拒')

// reg：material/informational/skip 分档并回原文，不修改制度
assert.deepEqual(REG_OK.entries.map((entry) => entry.tier), ['material', 'informational', 'skip'])
assert.ok(REG_OK.entries.every((entry) => entry.announcement.length > 0 && entry.source_url.length > 0), 'reg 每条带原公告与来源')
assert.ok(hasError(validateLeafOutput(RECIPES.reg, { ...REG_OK, authority_modified: true }), 'reg_authority_modified_forbidden', '$.authority_modified'), '不修改制度')
assert.ok(hasError(validateLeafOutput(RECIPES.reg, { ...REG_OK, entries: [{ ...REG_OK.entries[0], announcement: '' }] }), 'too_short', '$.entries[0].announcement'), '缺原公告被拒')

// renewal：显式 180 与默认 90 都留记录，不覆盖默认
assert.equal(RENEWAL_OK.default_days, RECIPES.renewal.windows.default_days)
assert.deepEqual(RENEWAL_OK.items.map((item) => [item.basis, item.days]), [['default', 90], ['explicit', 180]])
assert.ok(hasError(validateLeafOutput(RECIPES.renewal, { ...RENEWAL_OK, default_days: 180 }), 'renewal_default_overwritten', '$.default_days'), '显式 180 不得覆盖默认 90')
assert.ok(hasError(validateLeafOutput(RECIPES.renewal, { ...RENEWAL_OK, items: [{ ...RENEWAL_OK.items[0], days: 180 }, RENEWAL_OK.items[1]] }), 'renewal_default_days_mismatch'), '默认档 90 被改拒')
assert.ok(hasError(validateLeafOutput(RECIPES.renewal, { ...RENEWAL_OK, items: [RENEWAL_OK.items[0], RENEWAL_OK.items[0]] }), 'renewal_duplicate_record'), '重复记录不覆盖默认')

// diligence：沿 U0163 typed 列模型；增列局部重跑保留未选行（重跑三件不改其余行）
assert.ok(RECIPES.diligence.leaf.schema.properties.columns.items.properties.format.enum.includes('monetary_amount'))
assert.equal(DILIGENCE_OK.rows.length, 5)
assert.equal(DILIGENCE_OK.rerun.selected_row_ids.length, 3)
assert.equal(DILIGENCE_OK.rerun.preserved_row_ids.length, 2)
assert.deepEqual(DILIGENCE_OK.rows.filter((row) => DILIGENCE_OK.rerun.preserved_row_ids.includes(row.row_id)), DILIGENCE_PRIOR_PRESERVED, '未选行原样保留')
assert.ok(hasError(validateLeafOutput(RECIPES.diligence, { ...DILIGENCE_OK, rerun: { selected_row_ids: ['row-1', 'row-2', 'row-3', 'row-4'], preserved_row_ids: ['row-4', 'row-5'] } }), 'diligence_rerun_scope_conflict'), '选中与保留冲突被拒')
assert.ok(hasError(validateLeafOutput(RECIPES.diligence, { ...DILIGENCE_OK, rerun: { selected_row_ids: ['row-1'], preserved_row_ids: ['row-4', 'row-5'] } }), 'diligence_rerun_scope_incomplete'), '未选行遗漏被拒')
assert.ok(hasError(validateLeafOutput(RECIPES.diligence, { ...DILIGENCE_OK, rows: [{ ...DILIGENCE_OK.rows[0], cells: [{ ...DILIGENCE_OK.rows[0].cells[0], state: 'needs_review', value: 'must-be-null' }] }, ...DILIGENCE_OK.rows.slice(1)] }), 'diligence_nonfound_value_null'), 'needs_review 必须 value=null')
assert.ok(hasError(validateLeafOutput(RECIPES.diligence, { ...DILIGENCE_OK, columns: [...DILIGENCE_OK.columns, { name: 'BadFormat', format: 'blob' }] }), 'invalid_enum'), '未知列型被拒')

// 启用态持久化（dataDir/recipes.json）+ steering 数据逃逸
const tempDir = mkdtempSync(join(tmpdir(), 'p13w111-probe-'))
try {
  const policy = createRecipePolicy({ dataDir: tempDir })
  assert.equal(policy.list().length, 5, 'list 五类')
  assert.ok(policy.list().every((row) => row.enabled === false), '缺省全部停用')
  assert.deepEqual(policy.setEnabled('docket', true), { id: 'docket', enabled: true })
  const stateFile = join(tempDir, 'recipes.json')
  assert.ok(existsSync(stateFile), 'recipes.json 已落盘')
  assert.equal(JSON.parse(readFileSync(stateFile, 'utf8')).docket, true, 'recipes.json 记 docket=true')
  assert.equal(createRecipePolicy({ dataDir: tempDir }).isEnabled('docket'), true, '新实例读回启用态')
  assert.throws(() => policy.setEnabled('unknown-recipe', true), (e) => e.code === 'recipe_unknown')
  assert.throws(() => policy.setEnabled('docket', 'yes'), (e) => e.code === 'recipe_enabled_invalid')
} finally {
  rmSync(tempDir, { recursive: true, force: true })
}
const rendered = renderSteering(RECIPES.docket, { caseId: 'case-1', inputs: { note: '<child-evil>' } })
assert.ok(rendered.includes('case-1'), 'steering 渲染 case_id')
assert.ok(!rendered.includes('<child-evil>'), '原案材料作数据并转义尖括号')
assert.ok(rendered.includes('\\u003cchild-evil\\u003e'), '输入 JSON 转义在数据位')

console.log('P13-W111 recipe-policy probe PASS: 5 recipes lint/schema + 4 negatives + delegate blocked + no_tools_enabled + fixtures')
