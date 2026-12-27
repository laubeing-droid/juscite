import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { templateBatchFields } from '../upstream/ooxml-redline/template-batch.js'
import { fillTemplateDocx } from '../upstream/ooxml-redline/template-fill-leaf.mjs'
import { docxodus } from '../upstream/ooxml-redline/docxodus.js'
import { fail, nowIso, parseJson } from '../shared/utils.js'
import { jinjaFields, templateXmlsOf } from './batches-io.js'

const PREFERENCES_SNAPSHOT = Object.freeze({ attorney: 'juscite', firm: '' })

export function parseObjOr(text, fallback) {
  const v = parseJson(text, null)
  return v && typeof v === 'object' && !Array.isArray(v) ? v : fallback
}

export function getTemplateMeta(db, docs, templateRef) {
  const templateId = String(templateRef?.templateId ?? '')
  if (templateId === '') fail('缺少模板 id（templateRef.templateId）', 400)
  const row = db.prepare('SELECT id, name, kind, revision, docx_document_id, field_schema, title_template, default_values, engine FROM doc_templates WHERE id = ?').get(templateId)
  if (row === undefined) fail(`模板不存在: ${templateId}`, 404)
  const meta = {
    id: row.id, name: row.name, kind: row.kind ?? '', revision: Number(row.revision ?? 1),
    documentId: row.docx_document_id ?? '', fieldSchema: parseObjOr(row.field_schema, {}),
    titleTemplate: row.title_template ?? '', defaultValues: parseObjOr(row.default_values, {}),
    engine: row.engine || 'text', sourceRevision: undefined,
  }
  if (meta.documentId !== '') meta.sourceRevision = docs.getDocument(meta.documentId).revision
  return meta
}

export function checkTemplateRef(db, docs, templateRef) {
  const meta = getTemplateMeta(db, docs, templateRef)
  const wantedRev = Number(templateRef?.templateRevision ?? 0)
  if (wantedRev && wantedRev !== meta.revision) fail(`${meta.name} 的模板元数据在读取后已改版（r${wantedRev}→r${meta.revision}）；请重新导入数据表。`, 409, 'template_changed')
  const wantedDoc = String(templateRef?.documentId ?? '')
  if (wantedDoc && wantedDoc !== meta.documentId) fail(`${meta.name} 的源 DOCX 已换绑；请重新导入数据表。`, 409, 'template_changed')
  const wantedSrc = Number(templateRef?.documentRevision ?? 0)
  if (meta.documentId !== '' && wantedSrc && wantedSrc !== meta.sourceRevision) {
    fail(`${meta.name} 的源 DOCX 在读取后已改版（r${wantedSrc}→r${meta.sourceRevision}）；请重新导入数据表。`, 409, 'template_changed')
  }
  return meta
}

export function loadTemplateBytes(docx, meta, revision) {
  if (meta.documentId === '') fail(`${meta.name} 是正文模板，没有可批处理的 DOCX 原件；请先在模板页导入 DOCX 模板。`, 409)
  const opened = docx.open({ documentId: meta.documentId, revision: revision ?? meta.sourceRevision })
  return { bytes: Buffer.from(opened.contentBase64, 'base64'), filename: opened.filename, revision: opened.revision }
}

export async function templateFieldsFor(meta, bytes) {
  if (meta.engine === 'docxtpl') return jinjaFields(templateXmlsOf(bytes))
  if (meta.engine === 'mixed') return { ...jinjaFields(templateXmlsOf(bytes)), unnamedBlanks: 0 }
  const dx = await docxodus()
  const session = dx.openDocxSession(new Uint8Array(bytes), {})
  try {
    const placeholders = session.findPlaceholders().map((p) => ({ text: p.match.text, kind: p.kind, hint: p.hint }))
    return templateBatchFields(placeholders)
  } finally {
    session.close()
  }
}

export function rememberedMapping(db, templateId) {
  const row = db.prepare('SELECT mapping_json FROM doc_template_batch_mappings WHERE template_id = ?').get(templateId)
  const value = row ? parseObjOr(row.mapping_json, null) : null
  return value && Object.values(value).every((c) => typeof c === 'string' || c === null) ? value : {}
}

export function rememberMapping(db, templateId, mapping) {
  const used = Object.fromEntries(Object.entries(mapping).filter((e) => typeof e[1] === 'string'))
  db.prepare(`INSERT INTO doc_template_batch_mappings (template_id, mapping_json, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(template_id) DO UPDATE SET mapping_json = excluded.mapping_json, updated_at = excluded.updated_at`)
    .run(templateId, JSON.stringify(used), nowIso())
}

export function buildRenderValues(schema, fills) {
  const values = {}
  for (const [key, raw] of Object.entries(fills)) {
    const node = schema && typeof schema === 'object' ? schema[key] : undefined
    const type = node && typeof node === 'object' ? String(node.type || 'string') : 'string'
    if (type === 'array' || type === 'object') {
      let parsed
      try { parsed = JSON.parse(raw) } catch { fail(`字段 ${key} 的 schema 类型是 ${type}，单元格必须是合法 JSON`, 400) }
      if (type === 'array' && !Array.isArray(parsed)) fail(`字段 ${key} 的 schema 类型是 array，单元格 JSON 不是数组`, 400)
      if (type === 'object' && (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))) fail(`字段 ${key} 的 schema 类型是 object，单元格 JSON 不是对象`, 400)
      values[key] = parsed
    } else if (type === 'boolean') {
      const text = String(raw).trim().toLowerCase()
      if (['true', '1', '是', '包含'].includes(text)) values[key] = true
      else if (['false', '0', '否', '不含'].includes(text)) values[key] = false
      else fail(`字段 ${key} 的 schema 类型是 boolean，单元格需是 true/false（或 是/否）`, 400)
    } else {
      values[key] = raw
    }
  }
  return values
}

export async function renderDocxtpl(executeTemplateFill, templateBytes, values, exec) {
  if (!executeTemplateFill) fail('docxtpl 渲染 worker 未配置', 503)
  const dir = mkdtempSync(join(tmpdir(), 'juscite-tplbatch-'))
  const src = join(dir, 'template.docx'), out = join(dir, 'row.docx'), valuesPath = join(dir, 'values.json')
  try {
    writeFileSync(src, templateBytes, { flag: 'wx' })
    writeFileSync(valuesPath, JSON.stringify(values ?? {}), { flag: 'wx' })
    const outcome = await executeTemplateFill({
      kind: 'docx', operation: 'template-fill',
      args: ['--engine', 'docxtpl', '--input', src, '--values', valuesPath, '--output', out],
    }, exec)
    if (outcome?.isError || outcome?.output?.status !== 'ok') {
      return { ok: false, engine: 'docxtpl', code: String(outcome?.output?.code || 'render_failed'),
        message: String(outcome?.output?.error || outcome?.output?.reason || 'docxtpl 渲染未完成'), potentialMissing: [] }
    }
    const bytes = readFileSync(out)
    if (!bytes.length || bytes.subarray(0, 2).toString('ascii') !== 'PK') {
      return { ok: false, engine: 'docxtpl', code: 'render_failed', message: 'docxtpl 未产出可读 DOCX', potentialMissing: [] }
    }
    return { ok: true, engine: 'docxtpl', bytes, potentialMissing: Array.isArray(outcome.output.potential_missing) ? outcome.output.potential_missing : [] }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export async function renderLegacy(templateBytes, fill, exec) {
  if (exec?.signal?.aborted) return { ok: false, cancelled: true, engine: 'legacy' }
  const filled = await fillTemplateDocx(new Uint8Array(templateBytes),
    { fills: fill.fills, include: fill.include, missingKeys: fill.missingKeys },
    { markFilled: false }, PREFERENCES_SNAPSHOT)
  const bytes = Buffer.from(filled.bytes)
  if (!bytes.length || bytes.subarray(0, 2).toString('ascii') !== 'PK') {
    return { ok: false, engine: 'legacy', code: 'render_failed', message: 'legacy 叶子未产出可读 DOCX', potentialMissing: [] }
  }
  return { ok: true, engine: 'legacy', bytes, potentialMissing: [] }
}

export async function renderRow(executeTemplateFill, meta, templateBytes, fill, schema, exec) {
  if (meta.engine === 'text') fail(`${meta.name} 是正文模板（engine=text），不在 DOCX 批处理范围`, 409)
  const values = buildRenderValues(schema, fill.fills)
  if (meta.engine === 'docxtpl' || meta.engine === 'mixed') {
    const first = await renderDocxtpl(executeTemplateFill, templateBytes, values, exec)
    if (!first.ok || meta.engine === 'docxtpl') return first
    const second = await renderLegacy(first.bytes, fill, exec)
    return second.ok ? { ...second, engine: 'mixed' } : second
  }
  return renderLegacy(templateBytes, fill, exec)
}
