/**
 * Skill discovery across roots and managed methods, legacy package loading, and catalog state helpers.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { readdir, readFile, rm } from 'node:fs/promises'
import { basename, join, resolve, sep } from 'node:path'
import { MANAGED_METHOD_PREFIX, RM_RETRY_OPTIONS, errorMessage } from './constants.js'
import { DEFAULT_DISCOVERY_DEPTH, NamedApiError, slug, sourceForSkillRoot } from './catalog-core.js'
import { legacyAssets, packageCandidates, pathExists, readFrontmatter, readSupplementalManifest } from './catalog-manifest.js'
import { isForeignLawOnlySkill, skillKeywords } from './catalog-match.js'

export function readStateSet(filePath, key, errorCode, errorText) {
  let state = { version: 1, [key]: [] }
  if (existsSync(filePath)) {
    try { state = JSON.parse(readFileSync(filePath, 'utf8')) }
    catch { throw new NamedApiError(errorCode, errorText, 503) }
  }
  if (state.version !== 1 || !Array.isArray(state[key]) || state[key].some((id) => typeof id !== 'string')) {
    throw new NamedApiError(errorCode, errorText, 503)
  }
  return new Set(state[key])
}

export async function cleanupStaging(stagingBase, causeError) {
  await rm(stagingBase, RM_RETRY_OPTIONS).catch((cleanupError) => {
    throw new Error(`${errorMessage(causeError)} (staging cleanup also failed: ${errorMessage(cleanupError)})`)
  })
}

export async function loadLegacySkillPackage(root, manifestPath, source, readInstallManifest) {
  const legacyPath = join(root, 'SKILL.md')
  if (!(await pathExists(legacyPath))) return null
  const entry = await readFile(legacyPath, 'utf8')
  const frontmatter = readFrontmatter(entry)
  const supplemental = await readSupplementalManifest(manifestPath)
  const installManifest = await readInstallManifest(root)
  const folderName = basename(root)
  const name = frontmatter.name || supplemental.name || folderName
  const taskId = frontmatter.taskId
  return {
    id: slug(frontmatter.id || taskId || folderName),
    name,
    ...(frontmatter.description || supplemental.description ? { description: frontmatter.description || supplemental.description } : {}),
    version: supplemental.version || 'legacy',
    root, entryPath: legacyPath, entry,
    triggers: { commands: [], promptPatterns: [], fileTypes: [] },
    allowedTools: [],
    assets: legacyAssets(root),
    priority: 0,
    legacy: true,
    ...(installManifest?.assetType && (installManifest.active === false || installManifest.scope === 'corpus') ? { restricted: true, enabled: false } : {}),
    sourceVersion: installManifest?.source_version,
    availability: installManifest?.availability,
    scripts: installManifest?.scripts,
    source,
    foreignLawOnly: isForeignLawOnlySkill(entry),
    keywords: skillKeywords({
      id: frontmatter.id || taskId || folderName, name,
      description: frontmatter.description || supplemental.description,
      taskId, path: root, extraKeywords: supplemental.keywords,
    }),
  }
}

async function discoverSkillsInRoot(rawRoot, config, loadSkillPackage, validationErrors) {
  const root = resolve(rawRoot)
  const candidates = await packageCandidates(root, DEFAULT_DISCOVERY_DEPTH).catch((error) => {
    validationErrors.push({ root, message: errorMessage(error) })
    return []
  })
  candidates.sort((a, b) => a.split(sep).length - b.split(sep).length || (a < b ? -1 : a > b ? 1 : 0))
  const ordered = new Array(candidates.length)
  let cursor = 0
  const loadWorker = async () => {
    for (;;) {
      const index = cursor++
      const candidate = candidates[index]
      if (candidate === undefined) return
      const loaded = await loadSkillPackage(candidate, config.legacySkillMd, sourceForSkillRoot(candidate, config.nativeRoots)).catch((error) => {
        validationErrors.push({ root: candidate, message: errorMessage(error) })
        return null
      })
      if (loaded && !loaded.id.startsWith(MANAGED_METHOD_PREFIX)) ordered[index] = loaded
    }
  }
  await Promise.all(Array.from({ length: Math.min(48, candidates.length) }, loadWorker))
  return ordered.filter(Boolean)
}

async function discoverManagedMethods(managedMethodRoot, loadSkillPackage, validationErrors) {
  if (!managedMethodRoot || !existsSync(managedMethodRoot)) return []
  const out = []
  for (const entry of await readdir(managedMethodRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith(MANAGED_METHOD_PREFIX)) continue
    const methodPath = join(managedMethodRoot, entry.name)
    const method = await loadSkillPackage(methodPath, true, 'supplemental').catch((error) => {
      validationErrors.push({ root: methodPath, message: errorMessage(error) })
      return null
    })
    if (method?.id === entry.name && method.allowedTools.length === 0 && method.assets.length === 0) out.push(method)
  }
  return out
}

function contentFingerprint(skill) {
  const raw = typeof skill.entry === 'string' ? skill.entry.replace(/\r\n/g, '\n') : ''
  const body = raw.replace(/^---\n[\s\S]*?\n---\n?/, '').trim()
  return body ? createHash('sha256').update(body).digest('hex') : ''
}

function variantParamOf(skill) {
  const raw = typeof skill.entry === 'string' ? skill.entry : ''
  const j = raw.match(/^---\r?\n[\s\S]*?^jurisdiction:\s*["']?([^"'\r\n]+)["']?/m)?.[1]?.trim()
  const p = String(skill.root ?? '').replaceAll('\\', '/')
  const role = p.match(/\/courtroom-(defendant|judge|plaintiff)\//i)?.[1]?.toLowerCase()
  const pack = p.match(/\/(?:packs\/(?:assistant-workflows\/|tabular-review-workflows\/)?)?([a-z0-9-]+-pack)\//i)?.[1]?.toLowerCase()
  const domain = p.match(/\/awesome-legal-aiagent-skills\/([a-z0-9-]+)\//i)?.[1]?.toLowerCase()
  const parts = [j && `jurisdiction:${j}`, role && `role:${role}`, pack && `pack:${pack}`, domain && `domain:${domain}`].filter(Boolean)
  return parts.length ? parts.join(',') : undefined
}

function foldIntoTrunk(trunk, dup) {
  const tv = variantParamOf(trunk), dv = variantParamOf(dup)
  if (!trunk.variants) trunk.variants = [{ id: trunk.id, root: trunk.root, ...(tv ? { variant: tv } : {}) }]
  if (!trunk.variants.some((v) => v.root === dup.root)) trunk.variants.push({ id: dup.id, root: dup.root, ...(dv ? { variant: dv } : {}) })
  if (dup.id !== trunk.id) (trunk.aliases ??= []).includes(dup.id) || trunk.aliases.push(dup.id)
  if (dup.keywords?.length) trunk.keywords = [...new Set([...(trunk.keywords ?? []), ...dup.keywords])]
}

export function dedupeSkills(skills, validationErrors) {
  const unique = new Map(), byContent = new Map()
  for (const skill of skills) {
    const fp = contentFingerprint(skill)
    const current = unique.get(skill.id)
    if (current) {
      if (current.source !== skill.source) {
        const native = current.source === 'native' ? current : skill
        const supplemental = current.source === 'supplemental' ? current : skill
        unique.set(skill.id, native)
        if (fp) byContent.set(`${native.source}:${contentFingerprint(native)}`, native)
        validationErrors.push({ root: supplemental.root, message: `ignored supplemental duplicate Skill id: ${skill.id}; Juscite native skill takes priority` })
      } else if (fp && fp === contentFingerprint(current)) {
        foldIntoTrunk(current, skill)
      } else {
        validationErrors.push({ root: skill.root, message: `duplicate Skill id: ${skill.id}` })
      }
      continue
    }
    const contentKey = fp ? `${skill.source}:${fp}` : ''
    const trunk = contentKey ? byContent.get(contentKey) : undefined
    if (trunk) { foldIntoTrunk(trunk, skill); continue }
    unique.set(skill.id, skill)
    if (contentKey) byContent.set(contentKey, skill)
  }
  return [...unique.values()].sort((a, b) => a.id.localeCompare(b.id))
}

export async function discoverSkills(config, loadSkillPackage) {
  const skills = []
  const validationErrors = []
  for (const rawRoot of config.roots) skills.push(...await discoverSkillsInRoot(rawRoot, config, loadSkillPackage, validationErrors))
  skills.push(...await discoverManagedMethods(config.managedMethodRoot, loadSkillPackage, validationErrors))
  return { skills: dedupeSkills(skills, validationErrors), validationErrors }
}
