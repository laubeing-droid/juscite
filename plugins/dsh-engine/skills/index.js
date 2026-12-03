/**
 * Juscite skills — Host half（G-㉑ 落地：本地技能包管理）。
 *
 * 旧产品 `legalSkills.ts` 的结论（见 docs/DECISION-SKILLS-MARKET.md）：
 * 技能包本身就是 **SKILL.md + YAML frontmatter**，和 DSH 原生 `skill` 工具同格式；
 * 缺的是「装/卸/导入/自定义/分类/回收站」这一层管理，而不是另一套运行时。
 *
 * 所以本插件只做管理，安装落点就是 DSH 原生扫描的 `$DSH_HOME/skills/<name>/`：
 *
 *   $DSH_HOME/skills/<name>/SKILL.md         DSH 的 `skill` 工具可直接加载
 *   $DSH_HOME/skills/<name>/manifest.json    来源/版本/contentHash/分类
 *   $DSH_HOME/skill-market/<name>/           本地「可安装」包（用户/运营放进来）
 *   $DSH_HOME/skill-trash/<name>--<ts>/      卸载/覆盖前的可恢复副本
 *
 * 不联网：远端目录（旧 OPS_BASE/skills）按决策不做；`skill_catalog` 只合并本地目录。
 *
 * 工具：skill_catalog / skill_get / skill_install / skill_uninstall / skill_restore /
 *       skill_import_zip / skill_save_custom
 * HTTP（同源，供 Client 面板）：GET /state、GET /skill、GET /trash、
 *       POST /install、/uninstall、/restore、/save-custom、/import
 *
 * @module @juscite/dsh-skills
 */

import { createHash, randomUUID } from 'node:crypto'
import {
  cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { readZipEntries } from './zip.mjs'
// 技能域搬迁承接面（2026-11-25，主-5 小木作搬迁）：原 runtime 过渡件四件
// （tools/skill-catalog.ts + tools/skill-injection.ts + modules/skills-custombin.ts
// + server/skills.ts）→ 本包 catalog.js（目录/注入/自定义箱语义逐函数移植；
// /api/juscite-skills-catalog/* 13 条 exact 路由 + 四模型工具 EXACT-NAME 出线）。
import { createSkillsCatalogService, mountCatalogFace, registerCatalogTools } from './catalog.js'

/** Stable Cordis plugin name; matches the profile patch row id. */
export const name = 'juscite-skills'

/** Tools + the authenticated API channel. */
export const inject = ['tools', 'connection']

const HOME = process.env.DSH_HOME ?? join(homedir(), '.dsh')
const SKILLS_DIR = process.env.JUSCITE_SKILLS_DIR ?? join(HOME, 'skills')
const MARKET_DIR = process.env.JUSCITE_SKILL_MARKET ?? join(HOME, 'skill-market')
const TRASH_DIR = process.env.JUSCITE_SKILL_TRASH ?? join(HOME, 'skill-trash')

const MAX_ZIP_BYTES = 25 * 1024 * 1024
const MAX_PACKAGE_BYTES = 50 * 1024 * 1024
const MAX_FILE_BYTES = 20 * 1024 * 1024
const MAX_FILES = 500
const NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const NOISE = new Set(['.DS_Store', 'manifest.json'])

const SKILL_VIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    name: { type: 'string', required: true, description: '技能名（SKILL.md frontmatter，lowercase-hyphen）.' },
    title: { type: 'string', required: true, description: '面板显示名；自定义技能是用户输入的中文名，其余等于 name.' },
    description: { type: 'string', required: true, description: '技能描述.' },
    category: { type: 'string', required: true, description: '分类（市场包可自带，否则「未分类」）.' },
    source: { type: 'string', required: true, description: '来源：market / custom / manual.' },
    version: { type: 'integer', required: true, description: '版本号.' },
    contentHash: { type: 'string', required: true, description: '包内容 sha256（用于判断更新）.' },
    installed: { type: 'boolean', required: true, description: '是否已安装到 $DSH_HOME/skills.' },
    updateAvailable: { type: 'boolean', required: true, description: '市场包与已装包内容不一致.' },
    installedAt: { type: 'string', required: true, description: '安装时间（ISO）；未装为空串.' },
    fileCount: { type: 'integer', required: true, description: '包内文件数.' },
    sizeBytes: { type: 'integer', required: true, description: '包内文件总字节数.' },
  },
}

const TRASH_VIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    token: { type: 'string', required: true, description: '恢复凭据.' },
    name: { type: 'string', required: true, description: '原技能名.' },
    at: { type: 'string', required: true, description: '移入回收站时间（ISO）.' },
  },
}

function str(value, fallback = '') {
  return typeof value === 'string' ? value.trim() : fallback
}

function nowIso() {
  return new Date().toISOString()
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

function ensureDir(dir) {
  mkdirSync(dir, { recursive: true })
}

function listDirs(root) {
  if (!existsSync(root)) return []
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
}

/** 解析 SKILL.md 的 YAML frontmatter（只取 name/description/category/version）。 */
function parseFrontmatter(content) {
  const normalized = String(content ?? '').replace(/^\uFEFF/, '')
  const match = normalized.match(/^---[\t ]*\r?\n([\s\S]*?)\r?\n---(?:[\t ]*\r?\n|$)/)
  if (match === null) throw new Error('SKILL.md 缺少 YAML frontmatter')
  const values = new Map()
  for (const line of match[1].split(/\r?\n/)) {
    const field = line.match(/^([A-Za-z][A-Za-z0-9_-]*):(?:[\t ]*)(.*)$/)
    if (field === null) continue
    let value = field[2].trim()
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1)
    else if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1)
    values.set(field[1].toLowerCase(), value.replace(/\s+#.*$/, '').trim())
  }
  const skillName = str(values.get('name'))
  const description = str(values.get('description'))
  if (valueMissing(skillName)) throw new Error('SKILL.md frontmatter 缺少 name')
  if (valueMissing(description)) throw new Error('SKILL.md frontmatter 缺少 description')
  validateName(skillName)
  if ([...description].length > 1024) throw new Error('技能描述不能超过 1024 个字符')
  return {
    name: skillName,
    description,
    category: str(values.get('category')) || '未分类',
    version: Math.max(1, Number(values.get('version')) || 1),
  }
}

function valueMissing(value) {
  return value === ''
}

function validateName(skillName) {
  if (!NAME_PATTERN.test(skillName) || skillName.length > 64) {
    throw new Error('技能名必须是 ≤64 位的小写字母、数字和单连字符（如 contract-review）')
  }
}

/** 每个技能的 SKILL.md 在包根，或只隔一层（兼容 zip 里的单根目录）。 */
function findPackageRoot(dir) {
  const direct = join(dir, 'SKILL.md')
  if (existsSync(direct)) return { root: dir, content: readFileSync(direct, 'utf8') }
  const children = listDirs(dir)
  const nested = children
    .map((child) => join(dir, child))
    .filter((child) => existsSync(join(child, 'SKILL.md')))
  if (nested.length === 1) return { root: nested[0], content: readFileSync(join(nested[0], 'SKILL.md'), 'utf8') }
  if (nested.length > 1) throw new Error('一个目录里发现多个技能，请分别安装')
  throw new Error(`没有找到 SKILL.md：${dir}`)
}

function walkFiles(root, base = root, out = []) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (NOISE.has(entry.name) || entry.name.startsWith('.')) continue
    const full = join(root, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '__MACOSX') continue
      walkFiles(full, base, out)
    } else if (entry.isFile()) {
      out.push({ relative: full.slice(base.length + 1).split('\\').join('/'), path: full })
    }
  }
  return out
}

function packageView(root, source) {
  const found = findPackageRoot(root)
  const meta = parseFrontmatter(found.content)
  const files = walkFiles(found.root)
  let sizeBytes = 0
  const hash = createHash('sha256')
  for (const file of [...files].sort((left, right) => left.relative.localeCompare(right.relative))) {
    const data = readFileSync(file.path)
    sizeBytes += data.length
    hash.update(file.relative).update('\0').update(data)
  }
  return {
    root: found.root,
    content: found.content,
    name: meta.name,
    description: meta.description,
    category: meta.category,
    version: meta.version,
    contentHash: hash.digest('hex'),
    fileCount: files.length,
    sizeBytes,
  }
}

function readManifest(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
  } catch {
    return null
  }
}

function installedEntries() {
  const entries = []
  for (const dirName of listDirs(SKILLS_DIR)) {
    const dir = join(SKILLS_DIR, dirName)
    try {
      const view = packageView(dir, 'manual')
      const manifest = readManifest(dir) ?? {}
      entries.push({
        name: view.name,
        title: str(manifest.title) || view.name,
        description: view.description,
        category: str(manifest.category) || view.category,
        source: str(manifest.source) || 'manual',
        version: Number(manifest.version) || view.version,
        contentHash: view.contentHash,
        installed: true,
        updateAvailable: false,
        installedAt: str(manifest.installedAt),
        fileCount: view.fileCount,
        sizeBytes: view.sizeBytes,
      })
    } catch {
      // 手写坏包不该让整个面板崩：跳过并在市场列表里也不显示它。
    }
  }
  return entries.sort((left, right) => left.name.localeCompare(right.name))
}

function marketEntries(installed) {
  const byName = new Map(installed.map((item) => [item.name, item]))
  const entries = []
  for (const dirName of listDirs(MARKET_DIR)) {
    try {
      const view = packageView(join(MARKET_DIR, dirName), 'market')
      const current = byName.get(view.name)
      entries.push({
        name: view.name,
        title: view.name,
        description: view.description,
        category: view.category,
        source: 'market',
        version: view.version,
        contentHash: view.contentHash,
        installed: current !== undefined,
        updateAvailable: current !== undefined && current.contentHash !== view.contentHash,
        installedAt: current?.installedAt ?? '',
        fileCount: view.fileCount,
        sizeBytes: view.sizeBytes,
      })
    } catch {
      // 市场目录里的坏包同样跳过。
    }
  }
  return entries.sort((left, right) => left.name.localeCompare(right.name))
}

function catalog() {
  const installed = installedEntries()
  const market = marketEntries(installed)
  const rows = [...installed.filter((item) => !market.some((entry) => entry.name === item.name)), ...market]
  const categories = [...new Set(rows.map((item) => item.category))]
    .sort((left, right) => left.localeCompare(right))
    .map((key) => ({ key, count: rows.filter((item) => item.category === key).length }))
  return {
    skills: rows,
    categories,
    installedCount: installed.length,
    marketCount: market.length,
    skillsDir: SKILLS_DIR,
    marketDir: MARKET_DIR,
    trash: listTrash(),
  }
}

function listTrash() {
  if (!existsSync(TRASH_DIR)) return []
  return readdirSync(TRASH_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^[a-z0-9-]+--\d{13}$/.test(entry.name))
    .map((entry) => {
      const [skillName, stamp] = entry.name.split('--')
      return {
        token: entry.name,
        name: skillName,
        at: new Date(Number(stamp)).toISOString(),
      }
    })
    .sort((left, right) => right.at.localeCompare(left.at))
}

function writePackageFiles(target, files) {
  for (const file of files) {
    const destination = resolve(target, file.relative)
    if (!destination.startsWith(resolve(target))) throw new Error(`技能文件路径不安全：${file.relative}`)
    ensureDir(join(destination, '..'))
    writeFileSync(destination, file.data)
  }
}

/** 把一个包（目录）安装到 $DSH_HOME/skills，覆盖前先入回收站。 */
function installFromDir(sourceDir, options = {}) {
  const view = packageView(sourceDir, 'market')
  const target = join(SKILLS_DIR, view.name)
  if (existsSync(target)) {
    if (options.overwrite !== true) throw new Error(`技能已安装：${view.name}（overwrite=true 可覆盖）`)
    moveToTrash(view.name)
  }
  const staging = join(SKILLS_DIR, `.${view.name}.${randomUUID()}.installing`)
  ensureDir(staging)
  try {
    const files = walkFiles(view.root)
    for (const file of files) {
      const destination = join(staging, ...file.relative.split('/'))
      ensureDir(join(destination, '..'))
      cpSync(file.path, destination)
    }
    writeFileSync(join(staging, 'manifest.json'), `${JSON.stringify({
      name: view.name,
      source: options.source ?? 'market',
      category: view.category,
      version: view.version,
      contentHash: view.contentHash,
      installedAt: nowIso(),
      fileCount: view.fileCount,
      sizeBytes: view.sizeBytes,
    }, null, 2)}\n`, 'utf8')
    renameSync(staging, target)
  } catch (error) {
    rmSync(staging, { recursive: true, force: true })
    throw error
  }
  return skillView(view.name)
}

function skillView(skillName) {
  const dir = join(SKILLS_DIR, skillName)
  const view = packageView(dir, 'manual')
  const manifest = readManifest(dir) ?? {}
  return {
    name: view.name,
    title: str(manifest.title) || view.name,
    description: view.description,
    category: str(manifest.category) || view.category,
    source: str(manifest.source) || 'manual',
    version: Number(manifest.version) || view.version,
    contentHash: view.contentHash,
    installed: true,
    updateAvailable: false,
    installedAt: str(manifest.installedAt),
    fileCount: view.fileCount,
    sizeBytes: view.sizeBytes,
  }
}

function moveToTrash(skillName) {
  const target = join(SKILLS_DIR, skillName)
  if (!existsSync(target)) throw new Error(`技能未安装：${skillName}`)
  const token = `${skillName}--${Date.now()}`
  ensureDir(TRASH_DIR)
  renameSync(target, join(TRASH_DIR, token))
  return token
}

function uninstall(skillName) {
  validateName(skillName)
  return { ok: true, token: moveToTrash(skillName) }
}

function restore(token) {
  const value = str(token)
  if (!/^[a-z0-9-]+--\d{13}$/.test(value)) throw new Error('恢复凭据无效')
  const [skillName] = value.split('--')
  const source = join(TRASH_DIR, value)
  if (!existsSync(source)) throw new Error('可恢复的技能不存在')
  const target = join(SKILLS_DIR, skillName)
  if (existsSync(target)) throw new Error('同名技能已存在，无法恢复')
  ensureDir(SKILLS_DIR)
  renameSync(source, target)
  return skillView(skillName)
}

function saveCustom(input) {
  const displayName = str(input?.name)
  const instruction = str(input?.instruction)
  if (displayName === '') throw new Error('技能名不能为空')
  if (instruction === '') throw new Error('SKILL.md 指令不能为空')
  const slug = displayName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || `custom-${Date.now().toString(36)}`
  validateName(slug)
  if (Buffer.byteLength(instruction, 'utf8') > 900 * 1024) throw new Error('SKILL.md 不能超过 900KB')
  let content = instruction
  if (!/^---/.test(instruction)) {
    const description = str(input?.description)
      || (instruction.split(/\r?\n/).map((line) => line.trim())
        .find((line) => line !== '' && !line.startsWith('#')) ?? '自定义技能')
    content = `---\nname: ${slug}\ndescription: ${String(description).slice(0, 200)}\n---\n\n${instruction}\n`
  }
  parseFrontmatter(content)
  const target = join(SKILLS_DIR, slug)
  const previous = readManifest(target)
  if (existsSync(target) && (previous === null || previous.source !== 'custom')) {
    throw new Error(`同名技能已存在且不是自定义技能：${slug}`)
  }
  const staging = join(SKILLS_DIR, `.${slug}.${randomUUID()}.installing`)
  ensureDir(staging)
  writeFileSync(join(staging, 'SKILL.md'), content, 'utf8')
  const view = packageView(staging, 'custom')
  writeFileSync(join(staging, 'manifest.json'), `${JSON.stringify({
    name: view.name,
    title: displayName,
    source: 'custom',
    category: str(input?.category) || '我的技能',
    version: (Number(previous?.version) || 0) + 1,
    contentHash: view.contentHash,
    installedAt: previous?.installedAt ?? nowIso(),
    updatedAt: nowIso(),
    fileCount: view.fileCount,
    sizeBytes: view.sizeBytes,
  }, null, 2)}\n`, 'utf8')
  if (existsSync(target)) rmSync(target, { recursive: true, force: true })
  renameSync(staging, target)
  return skillView(view.name)
}

function normalizeZipPath(rawName) {
  const raw = String(rawName).replace(/\\/g, '/')
  if (raw === '' || raw.includes('\0') || raw.startsWith('/') || /^[A-Za-z]:\//.test(raw)) {
    throw new Error('技能包包含不安全的文件路径')
  }
  const parts = raw.split('/').filter(Boolean)
  if (parts.some((part) => part === '.' || part === '..')) throw new Error('技能包包含越界文件路径')
  if (parts.some((part) => /[<>:"|?*\u0000-\u001F]/.test(part) || /[. ]$/.test(part))) {
    throw new Error('技能包包含系统不支持的文件名')
  }
  if (parts.some((part) => /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(part))) {
    throw new Error('技能包包含系统保留文件名')
  }
  return parts.join('/')
}

function installFromZip(buffer, options = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new Error('技能 ZIP 包为空')
  if (buffer.length > MAX_ZIP_BYTES) throw new Error('技能 ZIP 包不能超过 25MB')
  const entries = readZipEntries(buffer)
    .map((entry) => ({ ...entry, relative: normalizeZipPath(entry.name) }))
    .filter((entry) => !(entry.relative === '.DS_Store' || entry.relative.startsWith('__MACOSX/') || entry.relative.split('/').includes('.DS_Store')))
  if (entries.length === 0) throw new Error('技能 ZIP 包中没有文件')
  if (entries.length > MAX_FILES) throw new Error(`技能包文件数不能超过 ${MAX_FILES} 个`)
  const skillEntries = entries.filter((entry) => entry.relative.split('/').at(-1) === 'SKILL.md')
    .sort((left, right) => left.relative.split('/').length - right.relative.split('/').length)
  if (skillEntries.length === 0) throw new Error('技能 ZIP 包中未找到 SKILL.md')
  const shallowest = skillEntries[0].relative.split('/').length
  if (skillEntries.filter((entry) => entry.relative.split('/').length === shallowest).length > 1) {
    throw new Error('ZIP 中包含多个技能，请分别打包后导入')
  }
  const prefix = skillEntries[0].relative.includes('/')
    ? `${skillEntries[0].relative.split('/').slice(0, -1).join('/')}/`
    : ''
  const files = []
  let totalBytes = 0
  const seen = new Set()
  for (const entry of entries) {
    if (prefix !== '' && !entry.relative.startsWith(prefix)) throw new Error('ZIP 中包含多个技能，请分别打包后导入')
    if ((entry.unixMode & 0o170000) === 0o120000) throw new Error('技能包不能包含符号链接')
    if (entry.data.length > MAX_FILE_BYTES) throw new Error(`技能文件过大：${entry.relative}`)
    totalBytes += entry.data.length
    if (totalBytes > MAX_PACKAGE_BYTES) throw new Error('技能解压后不能超过 50MB')
    const relative = prefix === '' ? entry.relative : entry.relative.slice(prefix.length)
    if (relative === '') throw new Error('技能包文件路径无效')
    const key = relative.toLocaleLowerCase('en-US')
    if (seen.has(key)) throw new Error('技能包包含重复的文件路径')
    seen.add(key)
    files.push({ relative, data: entry.data })
  }
  const skillFile = files.find((file) => file.relative === 'SKILL.md')
  const content = skillFile.data.toString('utf8')
  const meta = parseFrontmatter(content)
  const target = join(SKILLS_DIR, meta.name)
  if (existsSync(target)) {
    if (options.overwrite !== true) throw new Error(`技能已安装：${meta.name}（overwrite=true 可覆盖）`)
    moveToTrash(meta.name)
  }
  const staging = join(SKILLS_DIR, `.${meta.name}.${randomUUID()}.installing`)
  ensureDir(staging)
  try {
    writePackageFiles(staging, files)
    const hash = createHash('sha256')
    for (const file of [...files].sort((left, right) => left.relative.localeCompare(right.relative))) {
      hash.update(file.relative).update('\0').update(file.data)
    }
    writeFileSync(join(staging, 'manifest.json'), `${JSON.stringify({
      name: meta.name,
      source: 'import',
      category: meta.category,
      version: meta.version,
      contentHash: hash.digest('hex'),
      installedAt: nowIso(),
      fileCount: files.length,
      sizeBytes: totalBytes,
    }, null, 2)}\n`, 'utf8')
    renameSync(staging, target)
  } catch (error) {
    rmSync(staging, { recursive: true, force: true })
    throw error
  }
  return skillView(meta.name)
}

function skillDetail(skillName) {
  const dir = join(SKILLS_DIR, skillName)
  if (!existsSync(dir)) throw new Error(`技能未安装：${skillName}`)
  const view = packageView(dir, 'manual')
  return {
    ...skillView(skillName),
    content: readFileSync(join(view.root, 'SKILL.md'), 'utf8'),
  }
}

function installInput(input) {
  const fromPath = str(input?.path)
  if (fromPath !== '') {
    const source = resolve(fromPath)
    if (!existsSync(source)) throw new Error(`技能包路径不存在：${source}`)
    return installFromDir(source, { overwrite: input?.overwrite === true, source: 'local' })
  }
  const fromName = str(input?.name)
  if (fromName === '') throw new Error('请提供要安装的技能名或本地包路径')
  validateName(fromName)
  const source = join(MARKET_DIR, fromName)
  if (!existsSync(source)) throw new Error(`市场目录里没有这个技能：${fromName}`)
  return installFromDir(source, { overwrite: input?.overwrite === true, source: 'market' })
}

/* ------------------------------------------------------------------ tools -- */

export function apply(ctx, config = {}) {
  // Juscite 宿主 compat 补丁（批7-01，主仓 issue #19；上游基线 2eeefb3c50 原样无此段）：
  // 上游 DSH 对无 execute 的 defineTool 惰性校验（skills 七工具在 engine 内只走
  // /api/juscite-skills HTTP 面），Juscite 宿主翻译面挂载期硬校验 execute 必有
  // （runtime/src/host/dsh/wire/translate.ts）。以下 execute 逐字镜像各自 HTTP
  // 路由 handler 的内部函数调用（catalog/skillDetail/installInput/uninstall/
  // restore/installFromZip/saveCustom），能力语义零新增。
  ctx.tools.register(defineTool({
    name: 'skill_catalog',
    description:
      '列出本机可安装/已安装的法律技能包（$DSH_HOME/skill-market 与 $DSH_HOME/skills）。'
      + '用户问「有哪些技能」「装了什么」「能不能更新」时使用；安装/卸载用 skill_install / skill_uninstall。',
    parameters: {},
    execute: async () => ({ ok: true, ...catalog() }),
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          skills: { type: 'array', required: true, items: SKILL_VIEW_SCHEMA },
          categories: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                key: { type: 'string', required: true },
                count: { type: 'integer', required: true },
              },
            },
          },
          installedCount: { type: 'integer', required: true },
          marketCount: { type: 'integer', required: true },
          skillsDir: { type: 'string', required: true },
          marketDir: { type: 'string', required: true },
          trash: { type: 'array', required: true, items: TRASH_VIEW_SCHEMA },
        },
      },
      render: (value) => `技能：已装 ${value.installedCount} / 可装 ${value.marketCount}`,
    },
  }))

  ctx.tools.register(defineTool({
    name: 'skill_get',
    description: '读取一个已安装技能的 SKILL.md 全文（用于确认它要求什么、引用哪些资源）。',
    parameters: {
      name: { type: 'string', required: true, description: '技能名（lowercase-hyphen）.' },
    },
    execute: async (args) => {
      const detail = skillDetail(str(args?.name))
      return { ok: true, skill: { ...detail, content: undefined }, content: detail.content }
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          skill: {
            type: 'object',
            required: true,
            additionalProperties: false,
            properties: { ...SKILL_VIEW_SCHEMA.properties, content: { type: 'string', required: true } },
          },
        },
      },
      render: (value) => value.skill.content.slice(0, 1200),
    },
  }))

  ctx.tools.register(defineTool({
    name: 'skill_install',
    description:
      '安装一个法律技能包：给 name 从本地市场目录装，或给 path 从任意本地目录装。'
      + '装到 $DSH_HOME/skills 后，DSH 原生 skill 工具可直接按名字加载。',
    parameters: {
      name: { type: 'string', description: '市场目录里的技能名（与 path 二选一）.' },
      path: { type: 'string', description: '本地技能包目录的绝对路径（与 name 二选一）.' },
      overwrite: { type: 'boolean', description: '已安装时覆盖（原包进回收站，可恢复）.' },
    },
    execute: async (args) => ({ ok: true, skill: installInput(args ?? {}) }),
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { ok: { type: 'boolean', required: true }, skill: SKILL_VIEW_SCHEMA },
      },
      render: (value) => `已安装技能：${value.skill.name}`,
    },
  }))

  ctx.tools.register(defineTool({
    name: 'skill_uninstall',
    description: '卸载一个技能（移入回收站，可用返回的 token 通过 skill_restore 恢复）。',
    parameters: {
      name: { type: 'string', required: true, description: '技能名.' },
    },
    execute: async (args) => ({ ...uninstall(str(args?.name)) }),
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          token: { type: 'string', required: true, description: '恢复凭据.' },
        },
      },
      render: (value) => `已卸载（可恢复：${value.token}）`,
    },
  }))

  ctx.tools.register(defineTool({
    name: 'skill_restore',
    description: '把回收站里的技能恢复到 $DSH_HOME/skills。',
    parameters: {
      token: { type: 'string', required: true, description: 'skill_uninstall 返回的恢复凭据.' },
    },
    execute: async (args) => ({ ok: true, skill: restore(str(args?.token)) }),
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { ok: { type: 'boolean', required: true }, skill: SKILL_VIEW_SCHEMA },
      },
      render: (value) => `已恢复技能：${value.skill.name}`,
    },
  }))

  ctx.tools.register(defineTool({
    name: 'skill_import_zip',
    description: '导入一个 `.zip` 技能包（包内需有 SKILL.md；≤25MB、解压 ≤50MB、≤500 文件）。',
    parameters: {
      path: { type: 'string', required: true, description: 'zip 文件绝对路径.' },
      overwrite: { type: 'boolean', description: '已安装时覆盖.' },
    },
    execute: async (args) => {
      const file = resolve(str(args?.path))
      if (!existsSync(file)) throw new Error(`技能包不存在：${file}`)
      if (!file.toLowerCase().endsWith('.zip')) throw new Error('请选择 .zip 技能包')
      return { ok: true, skill: installFromZip(readFileSync(file), { overwrite: args?.overwrite === true }) }
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { ok: { type: 'boolean', required: true }, skill: SKILL_VIEW_SCHEMA },
      },
      render: (value) => `已导入技能：${value.skill.name}`,
    },
  }))

  ctx.tools.register(defineTool({
    name: 'skill_save_custom',
    description:
      '新建或更新一个自定义技能：写 SKILL.md（缺 frontmatter 时自动补 name/description），'
      + '落 $DSH_HOME/skills。适合把一类反复用到的办案要求固化成技能。',
    parameters: {
      name: { type: 'string', required: true, description: '技能显示名（中文可用；落盘会转成 lowercase-hyphen）.' },
      instruction: { type: 'string', required: true, description: 'SKILL.md 全文（Markdown，可带 frontmatter）.' },
      description: { type: 'string', description: '没有 frontmatter 时用的描述.' },
      category: { type: 'string', description: '分类，默认「我的技能」.' },
    },
    execute: async (args) => ({ ok: true, skill: saveCustom(args ?? {}) }),
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: { ok: { type: 'boolean', required: true }, skill: SKILL_VIEW_SCHEMA },
      },
      render: (value) => `已保存技能：${value.skill.name}`,
    },
  }))

  const json = (payload, status = 200) => Response.json(payload, { status })

  // 技能域搬迁承接面（2026-11-25，主-5 小木作搬迁·登记单规则 4）：目录/注入/
  // 自定义箱三服务组装 + /api/juscite-skills-catalog/* 13 条 exact 路由 + 四模型
  // 工具（search_skills/load_skill/refresh_skills/install_skill）EXACT-NAME 出线。
  // 定位链全链无着落（JUSCITE_DATA_DIR 缺席）= 此处具名抛错（挂载失败不静默
  // ——与 docs shelf/cases registry 同款 fail-closed）；与既有 /api/juscite-skills
  // 管理面互不重叠路径段，既有面零触碰（器官禁令）。
  const skillsCatalog = createSkillsCatalogService(config)
  skillsCatalog.ownedSkillDirectories = { installed: SKILLS_DIR, market: MARKET_DIR, legacyTrash: TRASH_DIR }
  mountCatalogFace(ctx, skillsCatalog, json)
  registerCatalogTools(ctx, skillsCatalog)

  const apiRoute = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-skills${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return await handler(request)
      } catch (error) {
        return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
      }
    },
  }))

  apiRoute('/state', ['GET', 'HEAD'], async () => json({ ok: true, ...catalog() }))
  apiRoute('/skill', ['GET', 'HEAD'], async (request) => {
    const skillName = str(new URL(request.url).searchParams.get('name'))
    if (skillName === '') return json({ ok: false, error: '缺少技能名' }, 400)
    const detail = skillDetail(skillName)
    return json({ ok: true, skill: { ...detail, content: undefined }, content: detail.content })
  })
  apiRoute('/install', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, skill: installInput(body) })
  })
  apiRoute('/uninstall', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, ...uninstall(str(body.name)) })
  })
  apiRoute('/restore', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, skill: restore(body.token) })
  })
  apiRoute('/save-custom', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json({ ok: true, skill: saveCustom(body) })
  })
  apiRoute('/import', ['POST'], async (request) => {
    const type = request.headers.get('content-type') ?? ''
    if (type.includes('application/zip') || type.includes('application/octet-stream')) {
      const buffer = Buffer.from(await request.arrayBuffer())
      return json({ ok: true, skill: installFromZip(buffer, { overwrite: request.headers.get('x-overwrite') === '1' }) })
    }
    const body = (await request.json()) ?? {}
    const file = resolve(str(body.path))
    if (!existsSync(file)) return json({ ok: false, error: `技能包不存在：${file}` }, 400)
    if (!file.toLowerCase().endsWith('.zip')) return json({ ok: false, error: '请选择 .zip 技能包' }, 400)
    return json({ ok: true, skill: installFromZip(readFileSync(file), { overwrite: body.overwrite === true }) })
  })
  apiRoute('/trash', ['GET', 'HEAD'], async () => json({ ok: true, trash: listTrash() }))
}
