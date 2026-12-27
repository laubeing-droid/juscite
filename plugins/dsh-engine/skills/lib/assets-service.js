/**
 * Assets service core operations (list/read/prepare/execute/guard/methodCounts) for createAssetsService.
 */
import { existsSync, readdirSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { ASSET_NAME_RE, MANAGED_METHOD_PREFIX, RESERVED_ASSET_NAMES, businessRequest } from './constants.js'
import { buildBuiltinRegistry, metadataOf, previewMethodology, readAssetDetail } from './assets-builtins.js'
import { copyAssetOp, importAssetOp, importPackOp } from './assets-pack.js'

const PLUGIN_API_PREFIX = '/v1/dsh/plugin-api/api/juscite-'
const dependenciesOf = (row) => (row.steps || []).map((step) => step.assetId).filter(Boolean)

async function listAssetsOp(ctx) {
  await ctx.catalog.ensureLoaded()
  const rows = new Map()
  for (const skill of ctx.catalog.skills) {
    if (skill.id.startsWith(MANAGED_METHOD_PREFIX)) continue
    const local = dirname(skill.root) === resolve(ctx.installed)
    const mf = local ? ctx.readManifest(skill.root) : null
    if (local && !existsSync(join(skill.root, 'SKILL.md'))) continue
    if (local && !mf && existsSync(join(skill.root, 'manifest.json'))) ctx.fail('asset_manifest_invalid', '无法读取本机资产清单 ' + skill.id, 503)
    const meta = mf || {}
    rows.set(skill.id, {
      ...metadataOf(meta), documentBindings: meta.documentBindings, assetId: skill.id, assetType: meta.assetType || 'skill', title: meta.title || skill.name,
      description: skill.description || '', revision: meta.version || skill.version || 1,
      enabled: !ctx.skillsDisabledByConfig() && !ctx.catalog.disabled.has(skill.id) && meta.active !== false,
      readOnly: (!local || meta.source !== 'custom') || meta.read === true, hidden: !!skill.hidden, source: meta.source || skill.source,
      sourceVersion: meta.sourceVersion || skill.sourceVersion || skill.version, availability: meta.availability || skill.availability,
      updatedAt: meta.updatedAt, installedAt: meta.installedAt,
    })
  }
  for (const custom of ctx.customBin.list()) {
    if (!custom.createdAt || rows.has(custom.id)) continue
    rows.set(custom.id, { assetId: custom.id, title: custom.title, assetType: 'skill', revision: custom.createdAt, enabled: false, readOnly: true, source: 'custom-bin' })
  }
  for (const skill of ctx.catalog.skills) {
    const row = rows.get(skill.id)
    if (!row) continue
    if (basename(dirname(skill.root)) === 'legal-knowledge-os') row.family = 'knowledge'
    if (skill.id.startsWith('lawyer-') && basename(skill.root) === skill.id) row.family = 'office'
    if (skill.id === 'legal-work-methods') row.family = 'workflow_std'
  }
  for (const id of ctx.hiddenIds) rows.delete(id)
  for (const b of ctx.builtins.values()) {
    const { assetId, assetType, title, revision, source, family, readOnly, builtin, practiceAreaIds, description, tools, installName, plaintextReviewed } = b
    const row = {
      assetId, assetType, title, revision, source, family, readOnly, builtin, practiceAreaIds, description, tools, installName, plaintextReviewed,
      enabled: !ctx.skillsDisabledByConfig() && plaintextReviewed !== false && (!installName || !!rows.get(installName)?.enabled),
    }
    if (b.expert) {
      row.availableSkills = b.expert.skills.filter((id) => rows.get(id)?.enabled)
      row.missingSkills = b.expert.skills.filter((id) => !rows.get(id)?.enabled)
    }
    rows.set(assetId, row)
  }
  return rows
}

function assertDependenciesOp(ctx, row, rows, seen = new Set()) {
  if (seen.has(row.assetId)) ctx.fail('asset_dependency_missing', '检测到循环引用 ' + row.assetId)
  const chain = new Set([...seen, row.assetId])
  for (const id of dependenciesOf(row)) {
    const target = rows.get(id)
    if (!target?.enabled || ctx.writing.has(id) || (row.assetType === 'workflow' && target.assetType !== 'agent')) {
      ctx.fail('asset_dependency_missing', '缺少已启用的可用资产 ' + id)
    }
    assertDependenciesOp(ctx, target, rows, chain)
  }
}

async function guardAssetOp(ctx, id, enabled, headers, signal, rows) {
  rows ||= await ctx.list()
  if (enabled) {
    if (rows.has(id)) assertDependenciesOp(ctx, rows.get(id), rows)
    return
  }
  const referring = [...rows.values()].find((row) => dependenciesOf(row).includes(id))
  if (referring) ctx.fail('asset_in_use', '正在被 ' + referring.assetId + ' 引用', 409)
  if (rows.get(id)?.assetType === 'playbook') {
    const { bindings } = await businessRequest(PLUGIN_API_PREFIX + 'cases/asset-bindings?assetId=' + encodeURIComponent(id), undefined, headers, signal)
    if (!Array.isArray(bindings)) ctx.fail('asset_binding_unavailable', '绑定关系未核', 503)
    if (bindings.length) ctx.fail('asset_in_use', '已有案件绑定此剧本', 409)
  }
}

function prepareAssetOp(ctx, row, rows, input, roles = []) {
  if (row.assetType === 'workflow' && row.columns?.length) ctx.fail('asset_tabular_required', '列配置只能交给表格审查入口')
  const builtin = ctx.builtins.get(row.assetId)
  const persona = row.assetType === 'agent' ? ctx.personas.current() : null
  if (row.assetType === 'agent') {
    roles.push({
      assetId: row.assetId, persona: { id: persona.id, name: persona.name, revision: persona.revision },
      temperature: builtin?.preset?.temperature ?? null, stepLimit: builtin?.preset?.steps ?? null,
      revision: row.revision, tools: row.tools || [], permissionRequiredTools: row.permissionRequiredTools || [],
    })
  }
  if (!row.enabled || ctx.writing.has(row.assetId)) ctx.fail('asset_disabled', '方法停用或正在修改')
  if (row.scope === 'corpus' && (!row.scopeId || row.scopeId !== input.scopeId)) ctx.fail('asset_scope_mismatch', '资料库范围不符', 403)
  if (row.requiredConnectors?.length) ctx.fail('asset_connector_unavailable', '尚未核实连接器 ' + row.requiredConnectors.join('、'))
  if (row.preferredLlm) ctx.fail('asset_model_unavailable', '指定模型尚未核实可用性：' + row.preferredLlm)
  assertDependenciesOp(ctx, row, rows)
  if (builtin) {
    if (builtin.installName && !input.jurisdiction) ctx.fail('asset_scope_required', '请选择任务法域')
    const instructions = [builtin.body || ctx.detail(row).body]
    if (persona) instructions.push('表达偏好（不改变权限）：' + persona.instructions)
    if (builtin.installName) instructions.unshift('仅限' + input.jurisdiction + '；外国法、美元、期限和特权均为示例，需另行核验。')
    if (builtin.unverifiedLegal?.length) instructions.push('未核法律队列，不作结论：' + builtin.unverifiedLegal.join('、'))
    return {
      assetId: row.assetId, revision: row.revision, roles, status: 'prepared', instructions: instructions.join('\n'),
      ...(builtin.method ? { unverifiedLegal: builtin.unverifiedLegal, draft: previewMethodology(builtin.method, input.materials || []) } : {}),
    }
  }
  if (row.family === 'knowledge') roles.push({ assetId: row.assetId, revision: row.revision, tools: [], permissionRequiredTools: [] })
  const loaded = ctx.catalog.load(row.assetId, true)
  if (!loaded) ctx.fail('asset_dependency_missing', '目录中没有可用指令')
  const instructions = [ctx.catalog.instructionsOf(loaded)]
  for (const [index, step] of (row.steps || []).entries()) {
    instructions.push('步骤 ' + (index + 1) + ' ' + (step.instructions || step.title || ''))
    if (step.assetId) instructions.push(prepareAssetOp(ctx, ctx.find(rows, step.assetId), rows, input, roles).instructions)
  }
  return { assetId: row.assetId, revision: row.revision, roles, ...(row.type === 'transcript_correction' ? { replacementRules: row.replacementRules || [] } : {}), instructions: instructions.join('\n'), status: 'prepared' }
}

async function documentOwnerOp(ctx, id, headers, signal) {
  const value = await businessRequest(PLUGIN_API_PREFIX + 'docs/documents/get?id=' + encodeURIComponent(id), undefined, headers, signal)
  if (!value.document || value.document.id !== id) ctx.fail('asset_document_missing', '文书不存在或已不可用')
  return value.document
}

async function executePrepareRoleTurn(ctx, rows, id, input, headers, signal) {
  if (!input.documentId) return prepareAssetOp(ctx, ctx.find(rows, id), rows, input)
  const document = await documentOwnerOp(ctx, input.documentId, headers, signal)
  if ((input.caseId ?? '') !== document.case_id) ctx.fail('asset_document_owner', '文书不属于本次研究的案件', 403)
  const latest = await ctx.list()
  if (ctx.bindingWrites.has(document.id)) ctx.fail('asset_busy', '默认角色正在修改', 409)
  const bound = [...latest.values()].filter((r) => r.documentBindings?.some((b) => b.documentId === document.id))
  if (!id && bound.length > 1) ctx.fail('asset_binding_conflict', '文书有多个默认角色', 409)
  const role = ctx.find(latest, id || bound[0]?.assetId || 'default-document-agent')
  if (role.assetType !== 'agent') ctx.fail('asset_role_invalid', '当前方法不是代理角色')
  const selection = id ? 'explicit' : bound.length ? 'document' : 'global'
  if (selection === 'document') {
    const binding = role.documentBindings.find((b) => b.documentId === document.id)
    if (binding.documentRevision !== document.revision || binding.roleRevision !== role.revision) {
      ctx.fail('asset_binding_stale', '文书或默认角色已升版，请重新确认绑定', 409)
    }
  }
  return { ...prepareAssetOp(ctx, role, latest, input), selection, documentId: document.id, documentRevision: document.revision }
}

function validateMutableAssetFields(ctx, row, prior, input) {
  if (['packId', 'packMembers', 'packSource', 'packVersion'].some((k) => input[k] !== undefined && JSON.stringify(input[k]) !== JSON.stringify(prior?.[k]))) ctx.fail('asset_pack_invalid', '请按包目录导入')
  if (!['skill', 'agent', 'workflow', 'playbook'].includes(row.assetType)) ctx.fail('asset_type_invalid', '不支持的资产类型')
  if (!['global', 'corpus'].includes(row.scope ?? 'global') || (row.scope === 'corpus' && !row.scopeId)) ctx.fail('asset_scope_invalid', '请指定有效资料库')
  for (const field of ['tools', 'permissionRequiredTools', 'practiceAreaIds', 'requiredConnectors', 'templateIds']) {
    if (row[field] !== undefined && (!Array.isArray(row[field]) || row[field].some((v) => typeof v !== 'string' || !v.trim()))) ctx.fail('asset_field_invalid', field + ' 须为编号列表')
  }
  if (row.availability === 'system' && prior?.availability !== 'system') ctx.fail('asset_field_invalid', '个人方法不能声明为系统预置')
  if (row.replacementRules !== undefined && (!Array.isArray(row.replacementRules) || row.replacementRules.some((r) => typeof r?.find !== 'string' || typeof r.replace !== 'string'))) ctx.fail('asset_field_invalid', '纠词规则需要 find 和 replace 字符串')
  if (row.steps !== undefined && (!Array.isArray(row.steps) || row.steps.some((step) => !step || typeof step !== 'object' || (row.assetType === 'workflow' && !step.assetId)))) ctx.fail('asset_dependency_missing', '步骤需指定有效引用')
  if (row.assetType === 'workflow' && (row.type === 'tabular' || row.columns?.length)) {
    if (!Array.isArray(row.columns) || !row.columns.length || row.steps?.length || row.templateIds?.length) ctx.fail('asset_tabular_invalid', '表格须提供列配置，不能混用代理或文书模板')
    row.type = 'tabular'
  } else if (row.assetType === 'workflow' && row.type !== 'assistant' && !row.steps?.length) {
    ctx.fail('asset_dependency_missing', '工作流缺少代理步骤')
  }
}

async function resolveDocumentBindingsOp(ctx, id, row, prior, input, locked, headers, signal) {
  if (row.assetType !== 'agent' || !Array.isArray(input.bindDocuments)) ctx.fail('asset_binding_invalid', '必须为代理指定文档列表')
  const documentBindings = []
  for (const requested of input.bindDocuments) {
    const docId = requested?.documentId
    if (!docId || ctx.bindingWrites.has(docId)) ctx.fail('asset_binding_conflict', '文档编号缺失、重复或正在绑定', 409)
    ctx.bindingWrites.add(docId); locked.push(docId)
    const document = await documentOwnerOp(ctx, docId, headers, signal)
    if (document.revision !== requested.documentRevision || document.case_id !== (requested.caseId ?? '')) {
      ctx.fail('asset_binding_stale', '文档归属或版本与选择时不符', 409)
    }
    documentBindings.push({ documentId: docId, documentRevision: document.revision, roleRevision: (prior?.revision ?? 0) + 1 })
  }
  const current = await ctx.list()
  if ([...current.values()].some((r) => r.assetId !== id && r.documentBindings?.some((b) => locked.includes(b.documentId)))) {
    ctx.fail('asset_binding_conflict', '文书已有其他默认角色', 409)
  }
  assertDependenciesOp(ctx, row, current)
  return documentBindings
}

async function commitStageTemplates(stageRows, headers, signal) {
  const adopted = [], retry = []
  for (const item of stageRows) {
    try {
      if (item.status === 'committed') { adopted.push({ id: item.id }); continue }
      if (item.status === 'error') await businessRequest(PLUGIN_API_PREFIX + 'docs/templates/stage/retry', { id: item.id }, headers, signal)
      const committed = await businessRequest(PLUGIN_API_PREFIX + 'docs/templates/stage/commit', { id: item.id }, headers, signal)
      adopted.push({ id: item.id, templateId: committed.template.id })
    } catch (error) {
      retry.push({ id: item.id, reason: error.message })
    }
  }
  return { adopted, retry }
}

async function executeMutableAsset(ctx, action, id, rows, input, headers, signal) {
  const locked = []
  try {
    const prior = rows.get(id), adopt = action === 'adopt-workshop-draft'
    const key = adopt && input.sessionId && input.draftId ? JSON.stringify([input.sessionId, input.draftId]) : null
    if (adopt && !key) ctx.fail('asset_draft_invalid', '必须指定会话和草稿')
    const repeated = adopt && prior?.workshop?.key === key
    if (!prior && existsSync(join(ctx.installed, id))) ctx.fail('asset_exists', '同编号目录已存在，需先核实', 409)
    if (action === 'create' && prior) ctx.fail('asset_exists', '同编号资产已存在', 409)
    if (!prior && !adopt && action !== 'create') ctx.find(rows, id)
    if (prior?.readOnly) ctx.fail('asset_read_only', '系统资产只读，请复制副本', 403)
    if (!repeated && prior && input.expectedRevision !== prior.revision) ctx.fail('asset_revision_conflict', '资产版本已变化', 409)
    if (action === 'delete') {
      if (prior.documentBindings?.length) ctx.fail('asset_in_use', '请先解除默认文档绑定', 409)
      await guardAssetOp(ctx, id, false, headers, signal, rows)
      const token = ctx.moveToTrash(id, true)
      await ctx.catalog.refresh()
      return { ok: true, token }
    }
    if (prior && input.assetType && input.assetType !== prior.assetType) ctx.fail('asset_type_invalid', '不允许变更资产类型')
    const old = prior ? ctx.detail(prior) : {}
    const row = { ...old, ...metadataOf(input), assetId: id, assetType: prior?.assetType || input.assetType || 'skill' }
    validateMutableAssetFields(ctx, row, prior, input)
    if (input.active === false && prior) await guardAssetOp(ctx, id, false, headers, signal, rows)
    assertDependenciesOp(ctx, row, rows)
    let stageRows = [], selected = []
    if (adopt) {
      selected = repeated ? prior.workshop.selected : [...new Set(input.stageIds || [])]
      if (selected.length) {
        const response = await businessRequest(PLUGIN_API_PREFIX + 'docs/templates/stage?session_id=' + encodeURIComponent(input.sessionId), undefined, headers, signal)
        stageRows = response.items.filter((r) => r.session_id === input.sessionId && selected.includes(r.id))
        if (stageRows.length !== selected.length) ctx.fail('asset_template_unavailable', '有模板不属于此会话', 403)
      }
    }
    const documentBindings = (input.bindDocuments !== undefined && !repeated)
      ? await resolveDocumentBindingsOp(ctx, id, row, prior, input, locked, headers, signal)
      : prior?.documentBindings
    row.workshop = adopt ? { key, selected } : prior?.workshop
    if (!repeated) {
      if (adopt && selected.length) assertDependenciesOp(ctx, row, await ctx.list())
      const instruction = input.body ?? input.promptMd ?? input.instruction ?? old.body
      ctx.saveCustom({ assetId: id, name: input.title ?? input.name ?? old.title ?? id, description: input.description ?? old.description, instruction }, { ...metadataOf(row), documentBindings }, adopt ? input.files : [])
      await ctx.catalog.refresh()
    }
    const result = await ctx.list()
    const { adopted, retry } = await commitStageTemplates(stageRows, headers, signal)
    return { ok: true, asset: ctx.detail(ctx.find(result, id)), ...(adopt ? { adopted, retry, partial: retry.length > 0, repeated: !!repeated } : {}) }
  } finally {
    ctx.writing.delete(id)
    for (const docId of locked) ctx.bindingWrites.delete(docId)
  }
}

async function executeAssetOp(ctx, action, input, headers, signal) {
  const rows = await ctx.list(), id = input.assetId
  if (action !== 'prepare-role-turn' && (ctx.builtins.has(id) || ctx.hiddenIds.has(id))) ctx.fail('builtin_read_only', '内置资产只读', 403)
  if (action === 'prepare-role-turn') return executePrepareRoleTurn(ctx, rows, id, input, headers, signal)
  if (action === 'instantiate-template') {
    const row = ctx.find(rows, id)
    if (row.packId !== input.packId || !row.enabled || !row.templateIds?.includes(input.templateId) || row.columns?.length) ctx.fail('asset_template_unavailable', '无权使用该模板或模板类型不匹配', 403)
    prepareAssetOp(ctx, row, rows, input)
    if (input.packId) await ctx.read(null, id, input.packId)
    return businessRequest(PLUGIN_API_PREFIX + 'docs/render', { templateId: input.templateId, caseId: input.caseId, vars: input.vars || {} }, headers, signal)
  }
  if (typeof id !== 'string' || !ASSET_NAME_RE.test(id) || RESERVED_ASSET_NAMES.includes(id) || id.startsWith(MANAGED_METHOD_PREFIX)) ctx.fail('asset_name_invalid', '资产编号不合法或为保留名')
  if (ctx.writing.has(id)) ctx.fail('asset_revision_conflict', '资产正在修改', 409)
  ctx.writing.add(id)
  return executeMutableAsset(ctx, action, id, rows, input, headers, signal)
}

async function readAssetsOp(ctx, type, id, pack) {
  const rows = await ctx.list()
  if (id) {
    const row = ctx.find(rows, id)
    if ((type && row.assetType !== type) || (pack && row.packId !== pack)) ctx.fail('asset_not_found', '资产不属于指定类型或包', 404)
    if (pack && row.packMembers?.some((member) => !rows.get(member)?.enabled || rows.get(member).packId !== pack)) ctx.fail('asset_pack_incomplete', '包成员缺失或已停用')
    if (pack && !row.enabled) ctx.fail('asset_disabled', '包成员已停用')
    if (ctx.writing.has(id)) ctx.fail('asset_busy', '资产正在更新', 409)
    return { asset: ctx.detail(row) }
  }
  if (ctx.inventoryCache?.skills !== ctx.catalog.skills) {
    const files = new Set()
    for (const root of ctx.catalog.roots()) {
      if (!existsSync(root)) continue
      for (const file of readdirSync(root, { recursive: true, withFileTypes: true })) {
        if (file.name === 'SKILL.md' && file.isFile()) files.add(join(file.parentPath, file.name))
      }
    }
    ctx.inventoryCache = { skills: ctx.catalog.skills, files: files.size }
  }
  const duplicate = ctx.catalog.validationErrors.filter((e) => e.message.includes('duplicate Skill id')).length
  return {
    inventory: { files: ctx.inventoryCache.files, agents: ctx.presetsCount, hidden: ctx.hiddenIds.size, loaded: ctx.catalog.skills.length, duplicate, unavailable: ctx.catalog.validationErrors.length - duplicate },
    assets: [...rows.values()].filter((r) => (!type || r.assetType === type) && (!pack || r.packId === pack)),
  }
}

async function methodCountsOp(ctx, areas) {
  const rows = [...(await ctx.list()).values()].filter((r) => r.enabled)
  const counts = new Map(), matched = []
  let unclassified = 0
  for (const row of rows) {
    const ids = new Set(row.practiceAreaIds || [])
    if (!ids.size) unclassified++
    for (const id of ids) counts.set(id, (counts.get(id) || 0) + 1)
    if (!areas.length || areas.some((a) => ids.has(a))) matched.push({ assetId: row.assetId, title: row.title })
  }
  return { totalCount: rows.length, matchedCount: matched.length, unclassified, matchedAreas: [...counts].map(([id, count]) => ({ id, count })), sampleMethods: matched.slice(0, 12), partial: ctx.catalog.validationErrors.map((e) => e.message) }
}

export function createAssetsService(deps) {
  const { NamedApiError } = deps
  const fail = (code, message, status = 400) => { throw new NamedApiError(code, message, status) }
  const { builtins, hiddenIds, packageRoot, presetsCount } = buildBuiltinRegistry()
  const packagePath = (id) => {
    const name = builtins.get(id)?.installName
    if (!name) fail('asset_not_installable', '未找到可安装内容包')
    return join(packageRoot, name)
  }
  const ctx = {
    ...deps, fail, builtins, hiddenIds, presetsCount, packagePath,
    writing: new Set(), bindingWrites: new Set(), inventoryCache: undefined,
  }
  ctx.list = () => listAssetsOp(ctx)
  ctx.find = (rows, id) => { const row = rows.get(id); if (!row) fail('asset_not_found', '未找到本机资产 ' + id, 404); return row }
  ctx.detail = (row) => readAssetDetail(row, ctx)
  ctx.assertDependencies = (row, rows) => assertDependenciesOp(ctx, row, rows)
  ctx.read = (type, id, pack) => readAssetsOp(ctx, type, id, pack)
  async function setEnabled(id, enabled, headers, signal) {
    if (ctx.writing.has(id)) fail('asset_busy', '资产正在修改', 409)
    ctx.writing.add(id)
    try { await guardAssetOp(ctx, id, enabled, headers, signal); ctx.catalog.setEnabled(id, enabled) }
    finally { ctx.writing.delete(id) }
  }
  async function listImported() {
    return [...(await ctx.list()).values()].filter((row) => row.packId).map((row) => ({
      assetId: row.assetId, title: row.title, assetType: row.assetType, packId: row.packId,
      jurisdictions: row.jurisdictions || [], owner: row.owner || 'read/edit', read: row.read === true,
      edit: row.edit === true, readOnly: row.readOnly, enabled: row.enabled, revision: row.revision,
    }))
  }
  return {
    read: ctx.read,
    execute: (action, input, headers, signal) => executeAssetOp(ctx, action, input, headers, signal),
    setEnabled,
    methodCounts: (areas) => methodCountsOp(ctx, areas),
    importPack: (directory) => importPackOp(ctx, directory),
    packagePath,
    importAsset: (sourcePath, opts) => importAssetOp(ctx, sourcePath, opts),
    copyAsset: (assetId) => copyAssetOp(ctx, assetId),
    listImported,
  }
}
