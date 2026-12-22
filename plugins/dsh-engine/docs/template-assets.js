/**
 * P02-W03（G013 / K0547）：占位符展示目录 DTO 与模板树构建（zh-CN 排序）。
 *
 * 语义参考：
 * - court-directory-org PlaceHolderCatalog.java（**AGPL-3.0**，仅引用分类语义，未复制源码）：
 *   key/label/category/subCategory/context/alias 统一 DTO，German Collator 改为 zh-CN。
 * - court-directory-org TemplatesTreePanel.java traverseFolders（**AGPL-3.0**，仅引用排序/选中刷新规则）：
 *   按 folder_path 派生有序树，兼容根目录模板。
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, normalize, resolve } from 'node:path'
import JSZip from 'jszip'

const zhCollator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

const BUILTIN_LABELS = Object.freeze({
  partyA: { label: '甲方名称', category: '当事人', subCategory: '甲方' },
  partyB: { label: '乙方名称', category: '当事人', subCategory: '乙方' },
  partyA_address: { label: '甲方地址', category: '当事人', subCategory: '甲方' },
  partyB_address: { label: '乙方地址', category: '当事人', subCategory: '乙方' },
  委托人: { label: '委托人', category: '当事人', subCategory: '委托' },
  案号: { label: '案号', category: '案件', subCategory: '基础信息' },
  caseNo: { label: '案号', category: '案件', subCategory: '基础信息' },
  金额: { label: '金额', category: '标的与费用', subCategory: '金额' },
  invoiceNo: { label: '发票号', category: '财务', subCategory: '发票', hideInContext: ['email'] },
  tableRows: { label: '明细表格行', category: '表格', subCategory: '行项', hideInContext: ['email'] },
})

export const PLACEHOLDER_ALIASES = Object.freeze({
  client_name: '委托人',
  old_party_a: 'partyA',
  case_number: 'caseNo',
})

export function resolvePlaceholderAlias(key) {
  const k = String(key ?? '')
  return PLACEHOLDER_ALIASES[k] || k
}

/**
 * 从模板 placeholders 与 field_schema 构建展示目录 DTO（不造新表）。
 */
export function catalogFromTemplate(template = {}, { context = 'document', includeAliases = false } = {}) {
  const schema = template?.field_schema || template?.fieldSchema || {}
  const keys = Array.isArray(template?.placeholders) ? template.placeholders : []
  const items = []
  const seen = new Set()

  for (const raw of keys) {
    const key = typeof raw === 'string' ? raw : raw?.key
    if (!key || seen.has(key)) continue
    seen.add(key)

    const isAlias = Object.prototype.hasOwnProperty.call(PLACEHOLDER_ALIASES, key)
    if (isAlias && !includeAliases) continue

    const builtin = BUILTIN_LABELS[key] || null
    if (context === 'email' && Array.isArray(builtin?.hideInContext) && builtin.hideInContext.includes('email')) {
      continue
    }
    const def = schema[key] || {}
    if (context === 'email' && (def.category === '财务' || def.category === '表格' || def.context === 'document_only')) {
      continue
    }
    items.push({
      key,
      label: def.label || builtin?.label || key,
      category: def.category || builtin?.category || '通用',
      subCategory: def.subCategory || builtin?.subCategory || '',
      context: def.context || context,
      type: def.type || (typeof raw === 'object' && raw?.type) || 'text',
      alias: isAlias ? PLACEHOLDER_ALIASES[key] : null,
    })
  }

  items.sort((a, b) => {
    const catCmp = zhCollator.compare(a.category, b.category)
    if (catCmp !== 0) return catCmp
    return zhCollator.compare(a.label, b.label)
  })
  return {
    ok: true,
    context,
    items,
    hiddenAliases: includeAliases ? [] : keys.filter((raw) => {
      const k = typeof raw === 'string' ? raw : raw?.key
      return k && Object.prototype.hasOwnProperty.call(PLACEHOLDER_ALIASES, k)
    }),
  }
}

/**
 * 模板目录树构建（traverseFolders 语义：按 folder_path 派生多层节点并排序；根目录模板兼容）。
 */
export function buildTemplateTree(templates = []) {
  const root = { name: '', path: '', folders: [], templates: [] }
  const nodeMap = new Map([['', root]])

  const ensureFolder = (folderPath) => {
    const norm = String(folderPath ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').trim()
    if (!norm) return root
    if (nodeMap.has(norm)) return nodeMap.get(norm)
    const parts = norm.split('/').filter(Boolean)
    let parent = root
    let acc = ''
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part
      let cur = nodeMap.get(acc)
      if (!cur) {
        cur = { name: part, path: acc, folders: [], templates: [] }
        nodeMap.set(acc, cur)
        parent.folders.push(cur)
      }
      parent = cur
    }
    return parent
  }

  for (const tpl of templates || []) {
    const folder = ensureFolder(tpl.folder_path ?? tpl.folderPath ?? '')
    folder.templates.push(tpl)
  }

  const sortNode = (node) => {
    node.folders.sort((a, b) => zhCollator.compare(a.name, b.name))
    node.templates.sort((a, b) => zhCollator.compare(String(a.name || ''), String(b.name || '')))
    for (const child of node.folders) sortNode(child)
  }
  sortNode(root)
  return root
}

/* ── P12-W22（K0568）：模板资产 ZIP 导入导出与必需项检查 ──
 * 语义转写自 response-schema `lib/response-schema_doc/template_assets/template_assets.ex:178-272`
 * 及 `global_file.ex:64`（AGPL-3.0，仅取纯分派/必需项检查语义，不标 MIT）。
 */
const REQUIRED_ASSET_ITEMS = ['name', 'fields', 'assets']

function assertSafeZipEntryPath(entryPath) {
  const s = String(entryPath || '')
  if (!s || s.includes('\0') || isAbsolute(s) || /^[A-Za-z]:/.test(s) || s.startsWith('/') || s.startsWith('\\')) {
    const err = new Error(`ZIP 条目路径非法（绝对路径或盘符）: ${s}`)
    err.code = 'zip_path_traversal'; err.status = 400; throw err
  }
  const norm = s.replace(/\\/g, '/')
  if (norm.split('/').includes('..')) {
    const err = new Error(`ZIP 条目存在路径穿越（..）: ${s}`)
    err.code = 'zip_path_traversal'; err.status = 400; throw err
  }
  return norm
}

function listRawZipEntryNames(bytes) {
  const names = []
  let end = -1
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset--) {
    if (bytes.readUInt32LE(offset) === 0x06054B50) { end = offset; break }
  }
  if (end < 0) return names
  const count = bytes.readUInt16LE(end + 10)
  let offset = bytes.readUInt32LE(end + 16)
  for (let i = 0; i < count; i++) {
    if (offset + 46 > end || bytes.readUInt32LE(offset) !== 0x02014B50) break
    const nameLen = bytes.readUInt16LE(offset + 28)
    names.push(bytes.toString('utf8', offset + 46, offset + 46 + nameLen))
    offset += 46 + nameLen + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32)
  }
  return names
}

async function readZipArchive(zipInput) {
  const bytes = Buffer.isBuffer(zipInput) ? zipInput
    : (zipInput instanceof Uint8Array ? Buffer.from(zipInput)
      : (typeof zipInput === 'string' && existsSync(zipInput) ? readFileSync(zipInput)
        : Buffer.from(String(zipInput || ''), 'base64')))
  if (!bytes || bytes.length < 4) {
    throw Object.assign(new Error('模板资产 ZIP 内容为空或无效'), { code: 'zip_invalid', status: 400 })
  }
  for (const rawName of listRawZipEntryNames(bytes)) {
    assertSafeZipEntryPath(rawName)
  }
  const zip = await JSZip.loadAsync(bytes)
  const entries = []
  for (const name of Object.keys(zip.files)) {
    const safeName = assertSafeZipEntryPath(name)
    entries.push({ name: safeName, dir: zip.files[name].dir, entry: zip.files[name] })
  }
  const metaEntry = entries.find(e => !e.dir && (e.name === 'metadata.json' || e.name.endsWith('/metadata.json')))
  if (!metaEntry) {
    throw Object.assign(new Error('模板资产 ZIP 缺少 metadata.json'), { code: 'template_asset_missing_metadata', status: 400 })
  }
  let metadata
  try { metadata = JSON.parse(await metaEntry.entry.async('string')) } catch {
    throw Object.assign(new Error('metadata.json 不是有效 JSON'), { code: 'template_asset_bad_metadata', status: 400 })
  }
  return { zip, entries, metadata }
}

function inspectAssetMetadata(metadata = {}, existingNames = new Set()) {
  const missing = []
  for (const k of REQUIRED_ASSET_ITEMS) {
    if (k === 'name' && (!metadata.name || !String(metadata.name).trim())) missing.push('name')
    if (k === 'fields' && !Array.isArray(metadata.fields)) missing.push('fields')
    if (k === 'assets' && !Array.isArray(metadata.assets)) missing.push('assets')
  }
  const items = metadata.items && typeof metadata.items === 'object' ? metadata.items : {}
  const newItems = []
  const conflicts = []
  const unresolved = []
  const name = String(metadata.name || '').trim()
  if (name) {
    if (existingNames.has(name)) conflicts.push({ kind: 'template', name, reason: '同名模板已存在，请显式选择覆盖/重命名或跳过' })
    else newItems.push({ kind: 'template', name })
  }
  if (metadata.flow || items.flow) {
    unresolved.push({ component: 'flow', reason: '未映射的 flow 组件仅列为 unresolved，不执行包内代码' })
  }
  if (Array.isArray(metadata.unresolved)) {
    for (const u of metadata.unresolved) unresolved.push(u)
  }
  return {
    missing,
    new: newItems,
    conflicts,
    unresolved,
    existing: Object.keys(items),
  }
}

export async function previewTemplateAsset(zipInput, { docs = null } = {}) {
  const { entries, metadata } = await readZipArchive(zipInput)
  const existingNames = new Set()
  if (docs && typeof docs.listTemplates === 'function') {
    for (const t of docs.listTemplates()) existingNames.add(String(t.name || '').trim())
  }
  const check = inspectAssetMetadata(metadata, existingNames)
  const hasBody = Boolean(metadata.body || entries.some(e => !e.dir && (e.name.startsWith('items/') || e.name.endsWith('.docx'))))
  if (!hasBody) check.missing.push('body')
  const layoutRef = typeof metadata.layout === 'string'
    ? metadata.layout.trim()
    : (metadata.layout && typeof metadata.layout === 'object' ? String(metadata.layout.ref || metadata.layout.path || '').trim() : '')
  if (layoutRef && !entries.some(e => !e.dir && (e.name === layoutRef || e.name.endsWith(`/${layoutRef}`)))) {
    check.missing.push(`layout:${layoutRef}`)
  }
  return {
    ok: true,
    valid: check.missing.length === 0,
    ...check,
    entryCount: entries.length,
    metadata: {
      name: metadata.name || '',
      kind: metadata.kind || '其他',
      fields: Array.isArray(metadata.fields) ? metadata.fields : [],
      assets: Array.isArray(metadata.assets) ? metadata.assets : [],
      provenance: metadata.provenance || null,
      layout: metadata.layout || null,
    },
  }
}

export async function importTemplateAsset(zipInput, { docs, db, shelf = null, conflictPolicy = 'rename' } = {}) {
  const work = mkdtempSync(join(tmpdir(), 'juscite-tpl-asset-'))
  try {
    const { entries, metadata } = await readZipArchive(zipInput)
    const existingNames = new Set()
    if (docs && typeof docs.listTemplates === 'function') {
      for (const t of docs.listTemplates()) existingNames.add(String(t.name || '').trim())
    }
    const check = inspectAssetMetadata(metadata, existingNames)
    let bodyText = typeof metadata.body === 'string' ? metadata.body : ''
    let binaryBase64 = ''
    for (const e of entries) {
      if (e.dir) continue
      const target = normalize(join(work, e.name))
      if (!target.startsWith(resolve(work))) {
        throw Object.assign(new Error(`解压路径逃逸: ${e.name}`), { code: 'zip_path_traversal', status: 400 })
      }
      mkdirSync(dirname(target), { recursive: true })
      const buf = await e.entry.async('nodebuffer')
      writeFileSync(target, buf)
      if (!bodyText && e.name.endsWith('.txt')) bodyText = buf.toString('utf8')
      if (!binaryBase64 && e.name.endsWith('.docx')) binaryBase64 = buf.toString('base64')
    }
    if (!bodyText && !binaryBase64) check.missing.push('body')
    const layoutRef = typeof metadata.layout === 'string'
      ? metadata.layout.trim()
      : (metadata.layout && typeof metadata.layout === 'object' ? String(metadata.layout.ref || metadata.layout.path || '').trim() : '')
    if (layoutRef && !entries.some(e => !e.dir && (e.name === layoutRef || e.name.endsWith(`/${layoutRef}`)))) {
      check.missing.push(`layout:${layoutRef}`)
    }
    if (check.missing.length > 0) {
      throw Object.assign(new Error(`模板资产缺少必需项: ${check.missing.join(', ')}`), { code: 'template_asset_missing_required', status: 400, missing: check.missing })
    }
    let finalName = String(metadata.name).trim()
    if (existingNames.has(finalName)) {
      if (conflictPolicy === 'error') {
        throw Object.assign(new Error(`模板名称冲突: ${finalName}`), { code: 'template_asset_conflict', status: 409, conflicts: check.conflicts })
      }
      if (conflictPolicy === 'rename') finalName = `${finalName}（导入）`
    }
    let created
    if (db) db.exec('SAVEPOINT tpl_asset_import')
    try {
      const tplBody = bodyText || `[DOCX 原件模板：${finalName}]`
      created = docs.createTemplate({
        name: finalName,
        kind: String(metadata.kind || '其他'),
        body: tplBody,
      })
      if (shelf && typeof shelf.registerProvenance === 'function' && metadata.provenance) {
        shelf.registerProvenance(created.id, metadata.provenance)
      }
      if (db) db.exec('RELEASE tpl_asset_import')
    } catch (e) {
      if (db) { try { db.exec('ROLLBACK TO tpl_asset_import'); db.exec('RELEASE tpl_asset_import') } catch { /* ignore */ } }
      throw e
    }
    return {
      ok: true,
      template: created,
      idMap: { [String(metadata.id || metadata.name)]: created.id },
      fields: metadata.fields,
      assets: metadata.assets,
      hasDocxBytes: Boolean(binaryBase64),
      provenance: metadata.provenance || null,
      unresolved: check.unresolved,
    }
  } finally {
    try { rmSync(work, { recursive: true, force: true }) } catch { /* cleanup */ }
  }
}

export async function exportTemplateAsset(templateId, { docs, shelf = null, unresolved = [] } = {}) {
  const tpl = docs.getTemplate(String(templateId || ''))
  if (!tpl) {
    throw Object.assign(new Error(`模板不存在: ${templateId}`), { code: 'template_not_found', status: 404 })
  }
  const provenance = shelf && typeof shelf.getProvenance === 'function' ? shelf.getProvenance(tpl.id) : null
  const zip = new JSZip()
  const metadata = {
    schemaVersion: 1,
    id: tpl.id,
    name: tpl.name,
    kind: tpl.kind || '其他',
    body: tpl.body || '',
    fields: Array.isArray(tpl.placeholders) ? tpl.placeholders : [],
    assets: [],
    provenance,
    unresolved: Array.isArray(unresolved) ? unresolved : [],
    exportedAt: new Date().toISOString(),
  }
  zip.file('metadata.json', JSON.stringify(metadata, null, 2))
  zip.file('items/template.txt', tpl.body || '')
  const zipBytes = await zip.generateAsync({ type: 'nodebuffer' })
  return {
    ok: true,
    templateId: tpl.id,
    filename: `${String(tpl.name || tpl.id).replace(/[\\/:*?"<>|]/g, '_')}.zip`,
    zipBase64: zipBytes.toString('base64'),
    metadata,
  }
}

export function createTemplateAssetService({ docs, db, shelf = null } = {}) {
  return {
    preview: (zipInput) => previewTemplateAsset(zipInput, { docs }),
    importAsset: (zipInput, opts = {}) => importTemplateAsset(zipInput, { docs, db, shelf, ...opts }),
    exportAsset: (templateId, opts = {}) => exportTemplateAsset(templateId, { docs, shelf, ...opts }),
  }
}

export function mountTemplateAssetRoutes(ctx, { apiRoute, json, service }) {
  apiRoute('/template-assets/preview', ['POST'], async (req) => {
    try {
      const b = (await req.json()) ?? {}
      return json(await service.preview(b.zipBase64 ?? b.zipPath ?? ''))
    } catch (e) {
      return json({ ok: false, code: e?.code || 'template_asset_error', reason_code: e?.code || 'template_asset_error', error: e?.message || String(e), ...(e?.missing ? { missing: e.missing } : {}) }, Number(e?.status) || 400)
    }
  })
  apiRoute('/template-assets/import', ['POST'], async (req) => {
    try {
      const b = (await req.json()) ?? {}
      return json(await service.importAsset(b.zipBase64 ?? b.zipPath ?? '', { conflictPolicy: b.conflictPolicy || 'rename' }), 201)
    } catch (e) {
      return json({ ok: false, code: e?.code || 'template_asset_error', reason_code: e?.code || 'template_asset_error', error: e?.message || String(e), ...(e?.missing ? { missing: e.missing } : {}), ...(e?.conflicts ? { conflicts: e.conflicts } : {}) }, Number(e?.status) || 400)
    }
  })
  apiRoute('/template-assets/export', ['POST'], async (req) => {
    try {
      const b = (await req.json()) ?? {}
      return json(await service.exportAsset(b.templateId ?? b.id ?? '', { unresolved: b.unresolved }))
    } catch (e) {
      return json({ ok: false, code: e?.code || 'template_asset_error', reason_code: e?.code || 'template_asset_error', error: e?.message || String(e) }, Number(e?.status) || 400)
    }
  })
}
