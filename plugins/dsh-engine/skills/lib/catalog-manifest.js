/**
 * Skill package manifest parsing, containment checks, frontmatter reading, and legacy asset discovery.
 */
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { resolveAssetPath, validateDocxTemplate } from '../assets.js'
import { DOCX_ASSET_SUFFIX } from './constants.js'
import { isPlainObject, slug } from './catalog-core.js'

const INVISIBLE_UNICODE_RE = /[\u{200b}-\u{200f}\u{202a}-\u{202e}\u{2066}-\u{2069}]/u
const SKILL_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export async function pathExists(path) {
  try { await stat(path); return true } catch { return false }
}

export async function isSkillDirectory(path) {
  try {
    const s = await stat(path)
    return s.isDirectory() && (existsSync(join(path, 'SKILL.md')) || existsSync(join(path, 'skill.json')))
  } catch { return false }
}

function shouldSkipDiscoveryDirectory(name) {
  return name.startsWith('.') || name === '__pycache__' || name === 'node_modules' || name === '.venv' || name === 'venv' || name === '_template'
}

export async function packageCandidates(root, maxDepth) {
  const candidates = new Set()
  if (existsSync(join(root, 'skill.json')) || existsSync(join(root, 'SKILL.md'))) candidates.add(root)
  if (maxDepth <= 0) return [...candidates]
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || shouldSkipDiscoveryDirectory(entry.name)) continue
    const dir = join(root, entry.name)
    if (existsSync(join(dir, 'skill.json')) || existsSync(join(dir, 'SKILL.md'))) { candidates.add(dir); continue }
    for (const child of await packageCandidates(dir, maxDepth - 1)) candidates.add(child)
  }
  return [...candidates]
}

function stringArray(value, field) {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error(`${field} must be an array of strings`)
  return value.map((item) => {
    if (typeof item !== 'string' || item.trim().length === 0) throw new Error(`${field} must be an array of non-empty strings`)
    return item
  })
}

export function parseManifest(value) {
  if (!isPlainObject(value)) throw new Error('skill.json must be an object')
  const allowed = new Set(['id', 'name', 'description', 'version', 'entry', 'triggers', 'allowedTools', 'assets', 'priority'])
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new Error(`unrecognized key "${key}" in skill.json`)
  }
  if (typeof value.name !== 'string' || value.name.trim().length === 0) throw new Error('skill.json name must be a non-empty string')
  if (value.id !== undefined && (typeof value.id !== 'string' || value.id.trim().length === 0)) throw new Error('skill.json id must be a non-empty string')
  if (value.description !== undefined && typeof value.description !== 'string') throw new Error('skill.json description must be a string')
  if (value.version !== undefined && typeof value.version !== 'string') throw new Error('skill.json version must be a string')
  if (value.entry !== undefined && (typeof value.entry !== 'string' || value.entry.trim().length === 0)) throw new Error('skill.json entry must be a non-empty string')
  if (value.priority !== undefined && (typeof value.priority !== 'number' || !Number.isInteger(value.priority))) throw new Error('skill.json priority must be an integer')
  const rawTriggers = value.triggers === undefined ? {} : value.triggers
  if (!isPlainObject(rawTriggers)) throw new Error('skill.json triggers must be an object')
  return {
    ...(typeof value.id === 'string' ? { id: value.id } : {}),
    name: value.name,
    ...(typeof value.description === 'string' ? { description: value.description } : {}),
    version: typeof value.version === 'string' ? value.version : '0.0.0',
    entry: typeof value.entry === 'string' ? value.entry : 'SKILL.md',
    triggers: {
      commands: stringArray(rawTriggers.commands, 'triggers.commands'),
      promptPatterns: stringArray(rawTriggers.promptPatterns, 'triggers.promptPatterns'),
      fileTypes: stringArray(rawTriggers.fileTypes, 'triggers.fileTypes'),
    },
    allowedTools: stringArray(value.allowedTools, 'allowedTools'),
    assets: stringArray(value.assets, 'assets'),
    priority: typeof value.priority === 'number' ? value.priority : 0,
  }
}

function realLocationOf(path) {
  let probe = path
  for (;;) {
    if (existsSync(probe)) {
      const real = realpathSync(probe)
      const rest = relative(probe, path)
      return rest ? join(real, rest) : real
    }
    const parent = dirname(probe)
    if (parent === probe) return probe
    probe = parent
  }
}

const escapesRoot = (from, to) => {
  const rel = relative(from, to)
  return isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`)
}

export function assertInsideSkillRoot(root, target, kind) {
  const resolvedRoot = resolve(root)
  const resolved = resolve(resolvedRoot, target)
  if (escapesRoot(resolvedRoot, resolved)) throw new Error(`skill.json ${kind} escapes the skill root: ${target}`)
  if (escapesRoot(realLocationOf(resolvedRoot), realLocationOf(resolved))) {
    throw new Error(`skill.json ${kind} resolves outside the skill root via links: ${target}`)
  }
  return resolved
}

export function parseSkillManifest(sourcePath) {
  const manifestPath = join(sourcePath, 'skill.json')
  if (!existsSync(manifestPath)) return undefined
  return parseManifest(JSON.parse(readFileSync(manifestPath, 'utf8')))
}

export function assertManifestNaming(sourcePath, manifest) {
  const dirName = basename(sourcePath)
  if (!SKILL_SLUG_RE.test(dirName)) throw new Error(`manifest_bad_slug: skill directory name must be lowercase-hyphen: ${dirName}`)
  if (manifest && INVISIBLE_UNICODE_RE.test(manifest.name)) {
    throw new Error('manifest_name_invisible_unicode: skill.json name carries bidi/zero-width invisible Unicode')
  }
}

export function assertNoDuplicateDisplayName(name, existingSkills, excludeId) {
  const hit = existingSkills.find((skill) => skill.id !== excludeId && skill.name === name)
  if (hit) throw new Error(`manifest_duplicate_name: display name "${name}" is already used by installed/market skill ${hit.id}`)
}

export function readSkillManifest(sourcePath) {
  const manifest = parseSkillManifest(sourcePath)
  assertManifestNaming(sourcePath, manifest)
  return manifest
}

export function manifestEntryPathForPreview(sourcePath) {
  const manifest = readSkillManifest(sourcePath)
  return manifest ? assertInsideSkillRoot(sourcePath, manifest.entry, 'entry') : undefined
}

export function previewSkillManifest(sourcePath, existingSkills = [], excludeId) {
  const manifest = readSkillManifest(sourcePath)
  if (!manifest) return undefined
  assertNoDuplicateDisplayName(manifest.name, existingSkills, excludeId ?? slug(manifest.id ?? manifest.name))
  return manifest
}

export function legacyAssets(root) {
  const assetsDir = join(root, 'assets')
  if (!existsSync(assetsDir)) return []
  const out = []
  const visit = (dir, rel) => {
    if (out.length >= 200) return
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const abs = join(dir, entry.name)
      const relPath = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) visit(abs, relPath)
      else if (entry.isFile()) {
        if (DOCX_ASSET_SUFFIX.test(entry.name)) validateDocxTemplate(relPath, readFileSync(abs))
        const found = resolveAssetPath(root, `assets/${relPath}`)
        if (found.unresolved === true) throw new Error(`skill asset 无法解析：assets/${relPath}（${found.reason}）`)
        out.push(found.absolute)
      }
    }
  }
  visit(assetsDir, '')
  return out
}

export function packageFilesForValidation(root) {
  const files = []
  const visit = (dir, rel) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === '__pycache__') continue
      const abs = join(dir, entry.name)
      const relPath = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) visit(abs, relPath)
      else if (entry.isFile()) {
        const needsData = entry.name === 'SKILL.md' || DOCX_ASSET_SUFFIX.test(entry.name)
        files.push({ relative: relPath, ...(needsData ? { data: readFileSync(abs) } : {}) })
      }
    }
  }
  visit(root, '')
  return files
}

const stripQuotes = (value) => {
  const trimmed = value.trim()
  return ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) ? trimmed.slice(1, -1) : trimmed
}

const frontmatterString = (yaml, key) => {
  const match = new RegExp(`^${key}:\\s*(.+?)\\s*$`, 'm').exec(yaml)
  if (!match) return undefined
  return stripQuotes(match[1] ?? '').trim() || undefined
}

const firstMarkdownParagraph = (markdown) => markdown.split(/\n{2,}/).map((block) => block.replace(/^#+\s*/, '').trim()).find(Boolean)

export function readFrontmatter(content) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)
  if (!match) return { description: firstMarkdownParagraph(content) }
  const yaml = match[1] ?? ''
  return {
    id: frontmatterString(yaml, 'id'),
    name: frontmatterString(yaml, 'name'),
    description: frontmatterString(yaml, 'description') || firstMarkdownParagraph(content.slice(match[0].length)),
    taskId: frontmatterString(yaml, 'task_id'),
  }
}

export async function readSupplementalManifest(manifestPath) {
  if (!(await pathExists(manifestPath))) return { keywords: [] }
  try {
    const value = JSON.parse(await readFile(manifestPath, 'utf8'))
    if (!isPlainObject(value)) return { keywords: [] }
    const stringField = (...keys) => {
      for (const key of keys) {
        if (typeof value[key] === 'string' && value[key].trim()) return value[key].trim()
      }
      return undefined
    }
    const rawKeywords = value.trigger_keywords
    return {
      name: stringField('skill_name', 'name'),
      description: stringField('skill_desc', 'description'),
      version: stringField('version'),
      keywords: Array.isArray(rawKeywords) ? rawKeywords.filter((item) => typeof item === 'string' && item.trim().length > 0) : [],
    }
  } catch { return { keywords: [] } }
}

export async function assertInstallChannelDeclaration(sourceDir) {
  let raw
  try { raw = await readFile(join(sourceDir, 'catalog.json'), 'utf8') }
  catch { throw new Error(`skill install refused (fail-closed): source has no catalog.json channel declaration: ${sourceDir}`) }
  let value
  try { value = JSON.parse(raw) }
  catch { throw new Error('skill install refused (fail-closed): catalog.json channel declaration is not valid JSON') }
  const channel = isPlainObject(value) ? value.channel : undefined
  if (channel !== 'public' && channel !== 'controlled') {
    throw new Error('skill install refused (fail-closed): catalog.json channel declaration must carry channel "public" or "controlled"')
  }
}

export function writeLegacyManifestIfMissing(stagedPath) {
  if (existsSync(join(stagedPath, 'skill.json')) || !existsSync(join(stagedPath, 'SKILL.md'))) return
  const frontmatter = readFrontmatter(readFileSync(join(stagedPath, 'SKILL.md'), 'utf8'))
  const folderName = basename(stagedPath)
  const legacyId = frontmatter.id || frontmatter.taskId || folderName
  writeFileSync(join(stagedPath, 'skill.json'), `${JSON.stringify({
    name: frontmatter.name || folderName,
    id: legacyId,
    entry: 'SKILL.md',
    version: 'legacy',
    triggers: { commands: ['/' + legacyId], promptPatterns: [], fileTypes: [] },
    allowedTools: [],
    assets: [],
    priority: 0,
  }, null, 2)}\n`, 'utf8')
}
