/**
 * Mike workflow metadata validation helpers (P12-W02 / A0647 / A0649 / A0651).
 */
import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { load as loadYaml } from '../vendor/js-yaml/dist/js-yaml.mjs'
import { FRONTMATTER_RE, errorMessage } from './constants.js'
import { SKILLS_DIR, listDirs } from './skills-package.js'

const MIKE_METADATA_SCHEMA_URL = new URL(
  '../upstream/workflow-schema/workflow-schema/workflow-metadata.schema.yaml',
  import.meta.url,
)
export const MIKE_METADATA_SCHEMA = loadYaml(readFileSync(MIKE_METADATA_SCHEMA_URL, 'utf8'))
export const MIKE_SEMVER_RE = new RegExp(MIKE_METADATA_SCHEMA.properties.metadata.properties.version.pattern)

export const mikeDisplaySlug = (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

function mikeExpectedType(pkgView) {
  if (Array.isArray(pkgView?.files)) return pkgView.files.some((file) => file.relative === 'table-columns.yaml') ? 'tabular' : 'assistant'
  return pkgView?.root && existsSync(join(pkgView.root, 'table-columns.yaml')) ? 'tabular' : 'assistant'
}

function mikeInPack(pkgView) {
  const root = pkgView?.root
  if (!root) return false
  return String(root).split(/[\\/]/).includes('packs') || basename(dirname(root)).endsWith('-pack')
}

function installedMikeIdentities() {
  const identities = []
  for (const dirName of listDirs(SKILLS_DIR)) {
    try {
      const content = readFileSync(join(SKILLS_DIR, dirName, 'SKILL.md'), 'utf8')
      const match = content.match(FRONTMATTER_RE)
      if (match === null) continue
      const displayName = loadYaml(match[1])?.metadata?.['mike-display-name']
      if (typeof displayName === 'string' && displayName !== '') identities.push({ installedName: dirName, displayName })
    } catch { /* skip broken local packages */ }
  }
  return identities
}

export function extractMikeMetadata(pkgView) {
  const normalized = String(pkgView?.content ?? '').replace(/^\uFEFF/, '')
  const match = normalized.match(FRONTMATTER_RE)
  if (match === null) return null
  let data
  try { data = loadYaml(match[1]) }
  catch (error) { throw new Error(`Mike 元数据校验失败：frontmatter（YAML 解析失败：${errorMessage(error)}）`) }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return null
  const metadata = data.metadata
  if (metadata === undefined || metadata === null) return null
  if (typeof metadata !== 'object' || Array.isArray(metadata)) throw new Error('Mike 元数据校验失败：metadata（必须是映射）')
  return metadata
}

export function assertMikeIdentityAndStrings(pkgView, metadata, fail) {
  const missing = MIKE_METADATA_SCHEMA.properties.metadata.required.filter((key) => !(key in metadata))
  if (missing.length > 0) fail('metadata', `缺少必填字段：${missing.join(', ')}`)
  for (const [key, value] of Object.entries(metadata)) {
    if (typeof value !== 'string') fail(`metadata.${key}`, `必须为字符串，得到 ${typeof value}`)
  }
  const aliases = typeof metadata.alias === 'string' ? metadata.alias.split(/[,\s]+/).filter(Boolean) : []
  let aliasedRename = false
  for (const installed of installedMikeIdentities()) {
    if (installed.displayName !== metadata['mike-display-name'] || installed.installedName === pkgView.name) continue
    if (aliases.includes(installed.installedName)) { aliasedRename = true; continue }
    fail('name', `同身份已装为 ${installed.installedName}：破坏性改名必须显式声明 alias（metadata.alias）才可放行`)
  }
  const slug = mikeDisplaySlug(metadata['mike-display-name'])
  if (slug !== pkgView.name && !aliasedRename) fail('mike-display-name', `slug 化后与 name 不一致：${slug} ≠ ${pkgView.name}`)
  const folder = pkgView.root ? basename(pkgView.root) : null
  if (folder !== null && folder !== pkgView.name) fail('name', `与目录名不一致：${folder} ≠ ${pkgView.name}`)
}

export function assertMikeVersionTypeAvailability(pkgView, metadata, fail) {
  if (!MIKE_SEMVER_RE.test(metadata.version)) fail('version', `必须是语义版本字符串，得到 ${JSON.stringify(metadata.version)}`)
  const typeEnum = MIKE_METADATA_SCHEMA.properties.metadata.properties['mike-type'].enum
  if (!typeEnum.includes(metadata['mike-type'])) fail('mike-type', `必须是 ${typeEnum.join(' 或 ')}，得到 ${JSON.stringify(metadata['mike-type'])}`)
  const expectedType = mikeExpectedType(pkgView)
  if (metadata['mike-type'] !== expectedType) fail('mike-type', `与所在目录类型不一致：目录判定 ${expectedType}，声明 ${metadata['mike-type']}`)
  const availabilityEnum = MIKE_METADATA_SCHEMA.properties.metadata.properties['mike-availability'].enum
  if (!availabilityEnum.includes(metadata['mike-availability'])) fail('mike-availability', `必须是 ${availabilityEnum.join(' 或 ')}，得到 ${JSON.stringify(metadata['mike-availability'])}`)
  if (metadata['mike-availability'] === 'system') fail('mike-availability', 'system 原件只读，拒绝导入；修改请另存自定义副本')
  if (mikeInPack(pkgView) && metadata['mike-availability'] !== 'add-on') fail('mike-availability', `pack 成员必须为 add-on，得到 ${JSON.stringify(metadata['mike-availability'])}`)
}
