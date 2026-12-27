/**
 * Workflow pack directory/ZIP import, validation, copy, and listing helpers for createAssetsService.
 */
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { readZipEntries } from '../zip.mjs'
import { ASSET_NAME_RE, DOCX_ASSET_SUFFIX, MANAGED_METHOD_PREFIX, RESERVED_ASSET_NAMES, RM_RETRY_OPTIONS } from './constants.js'
import { installAssets, validateSkillPackage } from './assets-refs.js'
import { bodyOf, metadataOf } from './assets-builtins.js'

const readMemberManifest = (directory, id) => JSON.parse(readFileSync(join(directory, id, 'manifest.json'), 'utf8'))

const visibilityOf = (pack) => {
  const declared = pack.visibility ?? {}
  return { owner: typeof declared.owner === 'string' ? declared.owner : 'read/edit', read: declared.read === true, edit: declared.edit === true }
}

function packFilesForValidation(root) {
  const files = []
  const visit = (dir, rel) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === '__pycache__') continue
      const abs = join(dir, entry.name)
      const relative = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) visit(abs, relative)
      else if (entry.isFile()) files.push({ relative, ...(entry.name === 'SKILL.md' || DOCX_ASSET_SUFFIX.test(entry.name) ? { data: readFileSync(abs) } : {}) })
    }
  }
  visit(root, '')
  return files
}

function sanitizeZipPackName(rawName, fail) {
  const raw = String(rawName ?? '').replace(/\\/g, '/')
  if (raw === '' || raw.includes('\0') || raw.startsWith('/') || /^[A-Za-z]:\//.test(raw)) fail('asset_pack_invalid', '包内出现不安全的文件路径：' + raw.slice(0, 40))
  const parts = raw.split('/').filter(Boolean)
  if (parts.length === 0 || parts.some((part) => part === '.' || part === '..' || /[\u0000-\u001F]/.test(part))) fail('asset_pack_invalid', '包内出现越界或控制字符路径')
  return parts.join('/')
}

function validatePackDirectory(directory, semver, fail) {
  if (!isAbsolute(directory) || !basename(directory).endsWith('-pack')) fail('asset_pack_invalid', '请选择本机 -pack 目录')
  const packFile = join(directory, 'manifest.json')
  if (!existsSync(packFile)) fail('pack_missing_member', 'pack_missing_member: 包根缺少 manifest.json（成员与版本声明的唯一来源）')
  let pack
  try { pack = JSON.parse(readFileSync(packFile, 'utf8')) } catch { fail('pack_bad_version', 'pack_bad_version: 包 manifest.json 不是有效 JSON') }
  if (typeof pack.version !== 'string' || !semver.test(pack.version)) fail('pack_bad_version', 'pack_bad_version: 包版本不是语义版本：' + pack.version)
  if (!ASSET_NAME_RE.test(pack.id || '') || pack.id + '-pack' !== basename(directory)) fail('asset_pack_invalid', '包编号与目录名不符')
  const diskDirs = readdirSync(directory, { withFileTypes: true }).filter((r) => r.isDirectory() && r.name !== 'sources').map((r) => r.name)
  const declared = pack.members
  if (!Array.isArray(declared) || !declared.length) fail('pack_missing_member', 'pack_missing_member: 包 manifest 未声明成员')
  if (new Set(declared).size !== declared.length) fail('pack_duplicate_member', 'pack_duplicate_member: 包 manifest 成员重复：' + declared.filter((v, i, a) => a.indexOf(v) !== i).join('、'))
  const missing = declared.filter((id) => !diskDirs.includes(id))
  if (missing.length) fail('pack_missing_member', 'pack_missing_member: manifest 声明的成员在包内缺失：' + missing.join('、'))
  const extra = diskDirs.filter((id) => !declared.includes(id))
  if (extra.length) fail('pack_extra_member', 'pack_extra_member: 包内存在 manifest 未列成员：' + extra.join('、'))
  for (const id of declared) {
    if (!ASSET_NAME_RE.test(id)) fail('asset_pack_invalid', '成员编号不合法 ' + id)
    if (!existsSync(join(directory, id, 'manifest.json'))) fail('pack_missing_member', 'pack_missing_member: 成员缺少 manifest.json：' + id)
    const mf = readMemberManifest(directory, id)
    if (typeof mf.version === 'string' && mf.version !== pack.version) fail('pack_bad_version', 'pack_bad_version: 成员 ' + id + ' 版本 ' + mf.version + ' 与包版本 ' + pack.version + ' 不符')
    if (!existsSync(join(directory, id, 'SKILL.md'))) fail('pack_missing_member', 'pack_missing_member: 成员缺少 SKILL.md：' + id)
  }
  return { pack, members: declared }
}

const packPreview = (directory, pack, members) => ({
  ok: true, packId: pack.id, version: pack.version, preview: true,
  members: members.map((id) => { const m = readMemberManifest(directory, id); return { assetId: id, title: m.title || id, version: m.version || pack.version } }),
  versions: [...new Set(members.map((id) => readMemberManifest(directory, id).version || pack.version))],
  connectorRequirements: [...new Set([pack.required_connectors ?? [], ...members.map((id) => readMemberManifest(directory, id).required_connectors ?? [])].flat())],
  jurisdictions: pack.jurisdictions || [],
  visibility: pack.visibility || { owner: 'read/edit', read: false, edit: false },
})

function buildPackEntry(directory, id, pack, visibility, { packageView, validateMikeMetadata }) {
  const memberRoot = join(directory, id)
  const view = packageView(memberRoot, 'manual')
  const mf = readMemberManifest(directory, id)
  validateMikeMetadata(view)
  const report = validateSkillPackage(packFilesForValidation(memberRoot))
  if (report.unresolved.length > 0) process.stderr.write(`[juscite-skills] pack member ${id}: ${report.unresolved.length} 个引用不在包内\n`)
  const connectors = [pack.required_connectors ?? [], mf.required_connectors ?? []]
  return {
    input: { assetId: id, name: mf.title || id, description: view.description, instruction: bodyOf(view.content) },
    metadata: {
      ...metadataOf(mf), assetType: 'workflow', type: mf.columns?.length ? 'tabular' : 'assistant',
      availability: mf.availability ?? pack.availability ?? 'add-on',
      sourceVersion: mf.version || pack.version, packVersion: pack.version, packSource: pack.source, packId: pack.id,
      requiredConnectors: [...new Set(connectors.flat())], practice: mf.practice ?? pack.practice,
      jurisdictions: mf.jurisdictions ?? pack.jurisdictions, ...visibility,
    },
  }
}

function copyMemberTree(sourceRoot, targetRoot, entry, packageView) {
  mkdirSync(targetRoot, { recursive: true })
  cpSync(sourceRoot, targetRoot, {
    recursive: true, force: true,
    filter: (src) => { const rel = src.slice(sourceRoot.length + 1); return !rel || !['.git', '__pycache__', 'node_modules', '.DS_Store'].includes(rel.split(/[/\\]/)[0]) },
  })
  writeFileSync(join(targetRoot, 'SKILL.md'), `---\nname: ${entry.input.assetId}\ndescription: ${JSON.stringify(String(entry.input.description || '').replace(/[\r\n]+/g, ' ').slice(0, 200))}\n---\n\n${entry.input.instruction}\n`, 'utf8')
  writeFileSync(join(targetRoot, 'manifest.json'), `${JSON.stringify({ name: entry.input.assetId, title: entry.input.name, source: 'custom', version: 1, sourceVersion: entry.metadata.sourceVersion, contentHash: packageView(targetRoot, 'manual').contentHash, installedAt: new Date().toISOString(), ...entry.metadata }, null, 2)}\n`, 'utf8')
  const report = validateSkillPackage(packFilesForValidation(targetRoot))
  if (report.unresolved.length > 0) process.stderr.write(`[juscite-skills] asset import ${entry.input.assetId}: ${report.unresolved.length} 个引用不在包内\n`)
}

function extractZipPack(resolved, installed, fail) {
  const staging = mkdtempSync(join(dirname(installed), '.pack-import-'))
  const cleanup = () => rmSync(staging, RM_RETRY_OPTIONS)
  try {
    for (const entry of readZipEntries(readFileSync(resolved))) {
      const relative = sanitizeZipPackName(entry.name, fail)
      if ((entry.unixMode & 0o170000) === 0o120000) fail('asset_pack_invalid', '包不能包含符号链接：' + relative)
      installAssets(staging, [{ relative, data: entry.data }])
    }
  } catch (error) { cleanup(); throw error }
  const children = readdirSync(staging, { withFileTypes: true }).filter((r) => r.isDirectory()).map((r) => r.name)
  const directory = children.length === 1 && children[0].endsWith('-pack') ? join(staging, children[0]) : staging
  return { directory, cleanup }
}

export async function importPackOp(ctx, directory) {
  const rows = await ctx.list()
  if (!isAbsolute(directory) || !basename(directory).endsWith('-pack')) ctx.fail('asset_pack_invalid', '请选择本机 -pack 目录')
  const load = (root, name) => {
    const file = join(root, name)
    if (!lstatSync(file).isFile()) ctx.fail('asset_pack_invalid', '包成员须为普通文件')
    return JSON.parse(readFileSync(file, 'utf8'))
  }
  const pack = load(directory, 'manifest.json')
  const members = readdirSync(directory, { withFileTypes: true }).filter((r) => r.isDirectory()).map((r) => r.name)
  if (!ASSET_NAME_RE.test(pack.id) || pack.id + '-pack' !== basename(directory) || typeof pack.version !== 'string' || !ctx.semver.test(pack.version)
    || !members.length || !Array.isArray(pack.members) || members.length !== pack.members.length || members.some((id) => !pack.members.includes(id))) {
    ctx.fail('asset_pack_invalid', '包编号、语义版本或成员目录与清单不符')
  }
  const entries = members.map((id) => {
    if (!ASSET_NAME_RE.test(id) || RESERVED_ASSET_NAMES.includes(id) || id.startsWith(MANAGED_METHOD_PREFIX) || ctx.writing.has(id) || rows.has(id) || existsSync(join(ctx.installed, id))) {
      ctx.fail('asset_pack_invalid', '成员名称不可用 ' + id)
    }
    const root = join(directory, id), mf = load(root, 'manifest.json')
    if (mf.availability !== 'add-on' || mf.active === false || !lstatSync(join(root, 'SKILL.md')).isFile()) ctx.fail('asset_pack_invalid', '成员须为已启用 add-on ' + id)
    const view = ctx.packageView(root, 'manual')
    if (view.name !== id) ctx.fail('asset_pack_invalid', '成员编号不符 ' + id)
    const mike = ctx.validateMikeMetadata(view)
    const connectors = [pack.required_connectors ?? [], mf.required_connectors ?? []]
    if (connectors.some((arr) => !Array.isArray(arr) || arr.some((c) => typeof c !== 'string' || !c.trim()))) ctx.fail('asset_pack_invalid', '连接器声明无效')
    const metadata = {
      ...metadataOf(mf), assetType: 'workflow', type: mf.columns?.length ? 'tabular' : 'assistant', availability: 'add-on',
      sourceVersion: mike?.sourceVersion || pack.version, packVersion: pack.version, packSource: pack.source, packId: pack.id, packMembers: members,
      requiredConnectors: [...new Set(connectors.flat())], practice: mf.practice ?? pack.practice, jurisdictions: mf.jurisdictions ?? pack.jurisdictions,
    }
    delete metadata.workshop
    if ((metadata.scope === 'corpus' && !metadata.scopeId) || (metadata.columns?.length && (metadata.steps?.length || metadata.templateIds?.length))) ctx.fail('asset_pack_invalid', '成员范围或类型有误')
    ctx.assertDependencies({ ...metadata, assetId: id }, rows)
    return { input: { assetId: id, name: mf.title || id, description: view.description, instruction: bodyOf(view.content) }, metadata }
  })
  const written = []
  try {
    for (const entry of entries) { ctx.saveCustom(entry.input, entry.metadata); written.push(entry.input.assetId); ctx.writing.add(entry.input.assetId) }
    await ctx.catalog.refresh()
    return { ok: true, packId: pack.id, members: written }
  } catch (error) {
    for (const id of written) rmSync(join(ctx.installed, id), { recursive: true })
    throw error
  } finally { for (const id of written) ctx.writing.delete(id) }
}

export async function importAssetOp(ctx, sourcePath, { overwrite = false, confirm = false } = {}) {
  const rows = await ctx.list()
  const resolved = resolve(String(sourcePath ?? '').trim())
  if (!existsSync(resolved)) ctx.fail('asset_pack_invalid', '包路径不存在：' + resolved)
  const extracted = resolved.toLowerCase().endsWith('.zip') ? extractZipPack(resolved, ctx.installed, ctx.fail) : { directory: resolved, cleanup: null }
  try {
    const { pack, members } = validatePackDirectory(extracted.directory, ctx.semver, ctx.fail)
    if (confirm !== true) return packPreview(extracted.directory, pack, members)
    const visibility = visibilityOf(pack)
    const entries = members.map((id) => {
      if ((rows.has(id) || existsSync(join(ctx.installed, id))) && overwrite !== true) ctx.fail('asset_exists', '成员已装，需 overwrite ' + id, 409)
      if (RESERVED_ASSET_NAMES.includes(id) || id.startsWith(MANAGED_METHOD_PREFIX)) ctx.fail('asset_name_invalid', '成员为保留名 ' + id)
      return buildPackEntry(extracted.directory, id, pack, visibility, ctx)
    })
    const written = []
    try {
      for (const entry of entries) {
        const targetRoot = join(ctx.installed, entry.input.assetId)
        if (existsSync(targetRoot)) rmSync(targetRoot, RM_RETRY_OPTIONS)
        copyMemberTree(join(extracted.directory, entry.input.assetId), targetRoot, entry, ctx.packageView)
        written.push(entry.input.assetId); ctx.writing.add(entry.input.assetId)
      }
      await ctx.catalog.refresh()
      return { ok: true, packId: pack.id, members: written, visibility }
    } catch (error) {
      for (const id of written) rmSync(join(ctx.installed, id), RM_RETRY_OPTIONS)
      throw error
    } finally { for (const id of written) ctx.writing.delete(id) }
  } finally { if (extracted.cleanup) extracted.cleanup() }
}

export async function copyAssetOp(ctx, assetId) {
  const rows = await ctx.list()
  const row = ctx.find(rows, String(assetId ?? ''))
  if (!existsSync(join(ctx.installed, row.assetId))) ctx.fail('asset_not_copyable', '该资产不在本机目录，无法另存副本', 400)
  const copyId = row.assetId + '-copy'
  if (rows.has(copyId) || existsSync(join(ctx.installed, copyId))) ctx.fail('asset_exists', '副本已存在：' + copyId, 409)
  const sourceRoot = join(ctx.installed, row.assetId), targetRoot = join(ctx.installed, copyId)
  mkdirSync(targetRoot, { recursive: true })
  cpSync(sourceRoot, targetRoot, { recursive: true, force: true })
  const raw = readFileSync(join(targetRoot, 'SKILL.md'), 'utf8')
  if (!/^---\r?\n/.test(raw)) ctx.fail('asset_pack_invalid', '副本缺少 frontmatter，无法改号')
  writeFileSync(join(targetRoot, 'SKILL.md'), `---\nname: ${copyId}\ndescription: ${JSON.stringify(String(row.title + '（副本）').slice(0, 200))}\n---\n\n${bodyOf(raw)}\n`, 'utf8')
  const manifest = ctx.readManifest(sourceRoot) ?? {}
  writeFileSync(join(targetRoot, 'manifest.json'), `${JSON.stringify({ ...manifest, name: copyId, title: row.title + '（副本）', source: 'custom', copiedFrom: row.assetId, read: false, edit: false, contentHash: ctx.packageView(targetRoot, 'manual').contentHash, updatedAt: new Date().toISOString() }, null, 2)}\n`, 'utf8')
  await ctx.catalog.refresh()
  return { ok: true, assetId: copyId, copiedFrom: row.assetId }
}
