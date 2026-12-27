/**
 * Builtin method/preset registration & methodology preview helpers for createAssetsService.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { presets } from '../presets.js'
import experts from '../upstream/expert-catalog/experts.json' with { type: 'json' }
import methodology from '../upstream/defense-templates/methodology.json' with { type: 'json' }

export const ASSET_FIELDS = [
  'assetType', 'scope', 'scopeId', 'tools', 'permissionRequiredTools', 'instructionsMode', 'preferredLlm',
  'columns', 'language', 'practice', 'jurisdictions', 'practiceAreaIds', 'moduleScope', 'steps',
  'sourceVersion', 'type', 'systemPrompt', 'parameters', 'menuGroup', 'replacementRules', 'templateIds',
  'requiredConnectors', 'availability', 'packId', 'packVersion', 'packSource', 'packMembers', 'active',
  'workshop', 'owner', 'read', 'edit',
]

export const metadataOf = (row) => Object.fromEntries(ASSET_FIELDS.filter((key) => row[key] !== undefined).map((key) => [key, row[key]]))
export const bodyOf = (raw) => raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n\s*/, '').trim()

const READ_TOOLS = ['case_files_list', 'case_file_read', 'workspace_search']

export function buildBuiltinRegistry() {
  const builtins = new Map()
  const hiddenIds = new Set()
  const register = (family, assetType, assetId, title, source, data) => {
    builtins.set(assetId, { family, assetType, assetId, title, source, revision: 1, builtin: true, readOnly: true, ...data })
  }
  for (const p of presets) {
    const id = 'citation-ref-' + p.id
    if (p.hidden) { hiddenIds.add(id); continue }
    register('agents', 'agent', id, p.name, p.source, {
      description: p.description, body: p.body, preset: p,
      tools: p.tools.read === true && ![false, 'ask', 'deny'].includes(p.permissionOrder.read) ? READ_TOOLS : [],
    })
  }
  for (const e of experts.items) {
    const router = e.id.endsWith('-router')
    register('experts', 'agent', 'expert-' + e.id, e.name, experts.source, {
      description: e.description, expert: e, practiceAreaIds: [e.category], tools: router ? [] : READ_TOOLS,
      body: [router ? '仅建议，律师确认后运行。不得外发、换案或代为执行。' : '', e.prompt, ...e.guidelines].filter(Boolean).join('\n'),
    })
  }
  for (const m of methodology) {
    const source = m.source.archive + '/' + m.source.file
    const body = [m.法域, '适用：' + m.适用对象 + '；排除：' + m.排除对象, ...m.steps, m.产物表头.join(' | '), m.页码来源字段, '补证：' + m.补证动作, '仅生成待核草稿；缺法源不作法律认定，未签待确认。'].join('\n')
    register('criminal', 'skill', m.id, m.name, source, { body, method: m, unverifiedLegal: m.unverifiedLegal })
    register('encrypted', 'skill', 'metadata-' + m.id, m.name, source, { body: '原文未审，不作为已校核方法。' + m.description, plaintextReviewed: false, group: m.source.group, metadata: m.skill_id })
    if (['证据链', '事实时间线'].includes(m.适用对象)) {
      const section = m.适用对象 === '证据链' ? '1–53' : '1–30'
      register('reviewed', 'skill', 'reference-' + m.id, m.name + ' · 归组参考', source + ':' + section, {
        plaintextReviewed: true,
        body: [m.source.group, ...m.reference, m.gap, '分列事实摘录、假设、矛盾、来源页和待核问题，保留原材料缺口。'].join('\n'),
      })
    }
  }
  const packageRoot = join(import.meta.dirname, '..', 'upstream', 'skill-registry-ref', 'skill')
  for (const name of readdirSync(packageRoot, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)) {
    register('content', 'skill', 'content-' + name, name, 'skill-registry-ref/skill/' + name, { installName: name })
  }
  return { builtins, hiddenIds, packageRoot, presetsCount: presets.length }
}

export function previewMethodology(method, materials) {
  const rows = materials.map((m) => ({
    ...Object.fromEntries(method.产物表头.map((k) => [k, '待核'])),
    材料: m.name, 来源页: m.page, 事实摘录: m.quote, 假设: m.hypothesis || '待核',
    矛盾: '待核', 差异候选页: materials.filter((other) => other !== m && m.factId && other.factId === m.factId && other.quote !== m.quote).map((other) => other.page),
    待核问题: m.question || method.补证动作, 事实编号: m.factId, 版本: m.revision,
    ...(method.适用对象 === '律师会见' ? { 原话: m.quote || '', 询问状态: m.quote ? '已记录' : '未问', 问题: m.question || '待核' } : {}),
  }))
  return { status: '待核草稿', domain: method.适用对象, rows }
}

export function readAssetDetail(row, { builtins, packagePath, catalog, customBin }) {
  if (row.builtin) {
    const data = { ...builtins.get(row.assetId), ...row }
    if (data.installName) {
      const root = packagePath(row.assetId)
      const refs = join(root, 'references')
      data.body = readFileSync(join(root, 'SKILL.md'), 'utf8')
      data.references = existsSync(refs) ? readdirSync(refs).map((name) => ({ name, text: readFileSync(join(refs, name), 'utf8') })) : []
    }
    return data
  }
  const loaded = catalog.load(row.assetId, true)
  const raw = loaded?.entry ?? readFileSync(join(customBin.customRoot, row.assetId, 'SKILL.md'), 'utf8')
  if (row.family) {
    const root = loaded.root || catalog.skills.find((s) => s.id === row.assetId).root
    const refs = join(root, 'references')
    const references = existsSync(refs) ? readdirSync(refs).filter((f) => f.endsWith('.md')).map((name) => ({ name, text: readFileSync(join(refs, name), 'utf8') })) : []
    return { ...row, body: raw, references, source: basename(root) + '/SKILL.md' }
  }
  return { ...row, body: bodyOf(raw) }
}
