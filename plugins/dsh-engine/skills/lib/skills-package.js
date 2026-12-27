/**
 * Skill package inspection, catalog/market/trash scanning, and SKILL.md parsing.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { readZipEntries } from '../zip.mjs'
import { NamedApiError, managedMethodActive } from '../catalog.js'
import { EXECUTABLE_SUFFIXES, FRONTMATTER_RE, SCRIPT_SUFFIXES, str } from './constants.js'

export const HOME = process.env.DSH_HOME ?? join(homedir(), '.dsh')
export const SKILLS_DIR = process.env.JUSCITE_SKILLS_DIR ?? join(HOME, 'skills')
export const MARKET_DIR = process.env.JUSCITE_SKILL_MARKET ?? join(HOME, 'skill-market')
export const TRASH_DIR = process.env.JUSCITE_SKILL_TRASH ?? join(HOME, 'skill-trash')

export const MAX_ZIP_BYTES = 25 * 1024 * 1024
export const MAX_PACKAGE_BYTES = 50 * 1024 * 1024
export const MAX_FILE_BYTES = 20 * 1024 * 1024
export const MAX_FILES = 500
export const NAME_PATTERN = /^[a-z0-9\p{Script=Han}]+(?:-[a-z0-9\p{Script=Han}]+)*$/u
const NOISE = new Set(['.DS_Store', 'manifest.json'])

export const SKILL_VIEW_SCHEMA = {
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
    scripts: { type: 'object', description: '包内脚本清单 {count, relative[]}.' },
    scriptsAuthorized: { type: 'boolean', description: '脚本授权；绑定 contentHash，包内容变过即失效.' },
    riskHints: { type: 'object', description: '风险提示计数 {hooks, executables, externalUrls}.' },
    sourceVersion: { type: 'string', description: 'Mike metadata.version 语义版本原串（manifest source_version，不做 Number 化）.' },
    availability: { type: 'string', description: 'Mike availability（add-on；system 原件拒绝导入）.' },
  },
}

export const TRASH_VIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    token: { type: 'string', required: true, description: '恢复凭据.' },
    name: { type: 'string', required: true, description: '原技能名.' },
    at: { type: 'string', required: true, description: '移入回收站时间（ISO）.' },
  },
}

export const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex')
export const ensureDir = (dir) => { mkdirSync(dir, { recursive: true }) }

export function listDirs(root) {
  if (!existsSync(root)) return []
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
}

export function validateName(skillName) {
  if (!NAME_PATTERN.test(skillName) || skillName.length > 64) {
    throw new Error('技能名必须是 ≤64 位的汉字、小写字母、数字和单连字符（如 contract-review）')
  }
}

export function readManifest(dir) {
  try { return JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) }
  catch { return null }
}

export function protectAsset(dir) {
  if (readManifest(dir)?.assetType) throw new NamedApiError('asset_managed', '请通过方法资产入口按版本操作', 409)
}

export function parseFrontmatter(content) {
  const normalized = String(content ?? '').replace(/^\uFEFF/, '')
  const match = normalized.match(FRONTMATTER_RE)
  if (match === null) throw new Error('SKILL.md 缺少 YAML frontmatter')
  const values = new Map()
  for (const line of match[1].split(/\r?\n/)) {
    const field = line.match(/^([A-Za-z][A-Za-z0-9_-]*):(?:[\t ]*)(.*)$/)
    if (field === null) continue
    let value = field[2].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1)
    values.set(field[1].toLowerCase(), value.replace(/\s+#.*$/, '').trim())
  }
  const skillName = str(values.get('name'))
  const description = str(values.get('description'))
  if (skillName === '') throw new Error('SKILL.md frontmatter 缺少 name')
  if (description === '') throw new Error('SKILL.md frontmatter 缺少 description')
  validateName(skillName)
  if ([...description].length > 1024) throw new Error('技能描述不能超过 1024 个字符')
  return { name: skillName, description, category: str(values.get('category')) || '未分类', version: Math.max(1, Number(values.get('version')) || 1) }
}

export function findPackageRoot(dir) {
  const direct = join(dir, 'SKILL.md')
  if (existsSync(direct)) return { root: dir, content: readFileSync(direct, 'utf8') }
  const nested = listDirs(dir).map((child) => join(dir, child)).filter((child) => existsSync(join(child, 'SKILL.md')))
  if (nested.length === 1) return { root: nested[0], content: readFileSync(join(nested[0], 'SKILL.md'), 'utf8') }
  if (nested.length > 1) throw new Error('一个目录里发现多个技能，请分别安装')
  throw new Error(`没有找到 SKILL.md：${dir}`)
}

export function walkFiles(root, base = root, out = []) {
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

export function packageView(root) {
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
    root: found.root, content: found.content, name: meta.name, description: meta.description,
    category: meta.category, version: meta.version, contentHash: hash.digest('hex'), fileCount: files.length, sizeBytes,
  }
}

export function packageRiskFacts(files, skillContent) {
  const scripts = files.filter((file) => SCRIPT_SUFFIXES.some((suffix) => file.relative.endsWith(suffix)))
  const hooks = files.filter((file) => file.relative.startsWith('hooks/'))
  const executables = files.filter((file) => EXECUTABLE_SUFFIXES.some((suffix) => file.relative.endsWith(suffix)))
  const externalUrls = (String(skillContent ?? '').match(/https?:\/\//g) ?? []).length
  return { scripts, hooks, executables, externalUrls }
}

export function normalizeZipPath(rawName) {
  const raw = String(rawName).replace(/\\/g, '/')
  if (raw === '' || raw.includes('\0') || raw.startsWith('/') || /^[A-Za-z]:\//.test(raw)) throw new Error('技能包包含不安全的文件路径')
  const parts = raw.split('/').filter(Boolean)
  if (parts.some((part) => part === '.' || part === '..')) throw new Error('技能包包含越界文件路径')
  if (parts.some((part) => /[<>:"|?*\u0000-\u001F]/.test(part) || /[. ]$/.test(part))) throw new Error('技能包包含系统不支持的文件名')
  if (parts.some((part) => /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(part))) throw new Error('技能包包含系统保留文件名')
  return parts.join('/')
}

export function unzipSkillPackage(buffer) {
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
  if (skillEntries.filter((entry) => entry.relative.split('/').length === shallowest).length > 1) throw new Error('ZIP 中包含多个技能，请分别打包后导入')
  const prefix = skillEntries[0].relative.includes('/') ? `${skillEntries[0].relative.split('/').slice(0, -1).join('/')}/` : ''
  const files = [], seen = new Set()
  let totalBytes = 0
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
  const content = files.find((file) => file.relative === 'SKILL.md').data.toString('utf8')
  const meta = parseFrontmatter(content)
  const hash = createHash('sha256')
  for (const file of [...files].sort((l, r) => l.relative.localeCompare(r.relative))) hash.update(file.relative).update('\0').update(file.data)
  return { files, meta, content, contentHash: hash.digest('hex'), sizeBytes: totalBytes }
}

function inspectReport(view) {
  const facts = packageRiskFacts(view.files, view.skillContent)
  const sizeOf = (file) => file.data?.length ?? file.sizeBytes ?? 0
  return {
    name: view.name, title: view.title, description: view.description, category: view.category, version: view.version,
    contentHash: view.contentHash, fileCount: view.files.length, sizeBytes: view.files.reduce((total, file) => total + sizeOf(file), 0),
    files: view.files.map((file) => ({ relative: file.relative, sizeBytes: sizeOf(file), isScript: SCRIPT_SUFFIXES.some((s) => file.relative.endsWith(s)) })),
    scripts: { count: facts.scripts.length, relative: facts.scripts.map((file) => file.relative) },
    riskHints: { hooks: facts.hooks.length, executables: facts.executables.length, externalUrls: facts.externalUrls },
    scriptsAuthorized: false,
    shadowsInstalled: existsSync(join(SKILLS_DIR, view.name)),
  }
}

export function inspectZip(buffer) {
  const { files, meta, content, contentHash } = unzipSkillPackage(buffer)
  return inspectReport({ files, name: meta.name, title: meta.name, description: meta.description, category: meta.category, version: meta.version, contentHash, skillContent: content })
}

export function inspectDir(dirPath) {
  const source = resolve(dirPath)
  if (!existsSync(source)) throw new Error(`技能包路径不存在：${source}`)
  const view = packageView(source)
  const files = walkFiles(view.root).map((file) => ({ relative: file.relative, data: readFileSync(file.path) }))
  return inspectReport({
    files, name: view.name, title: str(readManifest(view.root)?.title) || view.name,
    description: view.description, category: view.category, version: view.version, contentHash: view.contentHash, skillContent: view.content,
  })
}

export function inspectPackage(input) {
  if (Buffer.isBuffer(input?.zipBuffer)) return inspectZip(input.zipBuffer)
  const dirPath = str(input?.dirPath)
  if (dirPath !== '') return inspectDir(dirPath)
  throw new Error('检视需要 zipBuffer（ZIP 字节）或 dirPath（目录绝对路径）')
}

export function skillScriptFacts(dir, view) {
  const manifest = readManifest(dir) ?? {}
  const facts = packageRiskFacts(walkFiles(view.root), view.content)
  return {
    scripts: { count: facts.scripts.length, relative: facts.scripts.map((file) => file.relative) },
    riskHints: { hooks: facts.hooks.length, executables: facts.executables.length, externalUrls: facts.externalUrls },
    scriptsAuthorized: manifest.scriptsAuthorized === true && str(manifest.contentHash) === view.contentHash,
  }
}

export function skillView(skillName) {
  const dir = join(SKILLS_DIR, skillName)
  const view = packageView(dir)
  const manifest = readManifest(dir) ?? {}
  return {
    name: view.name, title: str(manifest.title) || view.name, description: view.description,
    category: str(manifest.category) || view.category, source: str(manifest.source) || 'manual',
    version: Number(manifest.version) || view.version, contentHash: view.contentHash,
    installed: true, updateAvailable: false, installedAt: str(manifest.installedAt),
    fileCount: view.fileCount, sizeBytes: view.sizeBytes,
    sourceVersion: str(manifest.source_version) || undefined, availability: str(manifest.availability) || undefined,
    ...skillScriptFacts(dir, view),
  }
}

export async function skillDetail(skillName, requestHeaders) {
  if (!await managedMethodActive(skillName, requestHeaders)) throw new Error('记忆方法未获有效批准')
  const dir = join(SKILLS_DIR, skillName)
  if (!existsSync(dir)) throw new Error(`技能未安装：${skillName}`)
  const view = packageView(dir)
  return { ...skillView(skillName), content: readFileSync(join(view.root, 'SKILL.md'), 'utf8') }
}

export function listTrash() {
  if (!existsSync(TRASH_DIR)) return []
  return readdirSync(TRASH_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^[a-z0-9-]+--\d{13}$/.test(entry.name))
    .map((entry) => { const [skillName, stamp] = entry.name.split('--'); return { token: entry.name, name: skillName, at: new Date(Number(stamp)).toISOString() } })
    .sort((left, right) => right.at.localeCompare(left.at))
}

export function catalog() {
  const installed = []
  for (const dirName of listDirs(SKILLS_DIR)) {
    const dir = join(SKILLS_DIR, dirName)
    try { installed.push(skillView(dirName)) } catch { /* skip broken local package */ }
  }
  installed.sort((l, r) => l.name.localeCompare(r.name))
  const byName = new Map(installed.map((item) => [item.name, item]))
  const market = []
  for (const dirName of listDirs(MARKET_DIR)) {
    try {
      const view = packageView(join(MARKET_DIR, dirName))
      const current = byName.get(view.name)
      market.push({
        name: view.name, title: view.name, description: view.description, category: view.category, source: 'market',
        version: view.version, contentHash: view.contentHash, installed: current !== undefined,
        updateAvailable: current !== undefined && current.contentHash !== view.contentHash,
        installedAt: current?.installedAt ?? '', fileCount: view.fileCount, sizeBytes: view.sizeBytes,
      })
    } catch { /* skip broken market package */ }
  }
  market.sort((l, r) => l.name.localeCompare(r.name))
  const rows = [...installed.filter((item) => !market.some((entry) => entry.name === item.name)), ...market]
  const categories = [...new Set(rows.map((item) => item.category))].sort((l, r) => l.localeCompare(r))
    .map((key) => ({ key, count: rows.filter((item) => item.category === key).length }))
  return { skills: rows, categories, installedCount: installed.length, marketCount: market.length, skillsDir: SKILLS_DIR, marketDir: MARKET_DIR, trash: listTrash() }
}
