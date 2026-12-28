/**
 * Juscite skills — 技能域搬迁承接面（catalog / injector / custombin / HTTP face / tools）。
 * 子模块拆分在 ./lib/catalog-*.js；本文件承载 SkillsCatalog 载入/安装主链与完整公共导出。
 *
 * @module juscite-skills-catalog
 */

import { existsSync, readFileSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { resolveAssetPath, validateSkillPackage, CASE_TYPE_SKILL_MAP, recommendedSkillsForCaseType } from './assets.js'
import { MANAGED_METHOD_PREFIX, RM_RETRY_OPTIONS, SKIP_DIR_NAMES, errorMessage, writeFileSwap } from './lib/constants.js'
import {
  DEFAULT_INSTRUCTION_SEARCH,
  NamedApiError,
  SKILL_EXECUTION_CONTRACT,
  isPlainObject,
  resolveCatalogLocations,
  slug,
} from './lib/catalog-core.js'
import {
  assertInsideSkillRoot,
  assertInstallChannelDeclaration,
  assertManifestNaming,
  assertNoDuplicateDisplayName,
  isSkillDirectory,
  packageFilesForValidation,
  parseManifest,
  parseSkillManifest,
  pathExists,
  readSkillManifest,
  writeLegacyManifestIfMissing,
} from './lib/catalog-manifest.js'
import {
  SkillsInjector,
  clampLimit,
  compareSkillSearchResults,
  explicitSkillMention,
  isForeignLawOnlySkill,
  safePatternMatches,
  scoreKeywordMatch,
  skillKeywords,
  skillSearchResult,
  tokenizeForSkillMatch,
} from './lib/catalog-match.js'
import { SkillsCustomBin } from './lib/catalog-custombin.js'
import { cleanupStaging, discoverSkills, loadLegacySkillPackage, readStateSet } from './lib/catalog-discover.js'

export { CASE_TYPE_SKILL_MAP, recommendedSkillsForCaseType }
export {
  NamedApiError,
  FOREIGN_LAW_TERMS,
  ACTIVE_SKILL_LIMIT,
  INSTRUCTION_BUDGET_BYTES,
  DEGRADED_LIST,
  EMPTY_RESOLUTION,
  skillsDisabledByConfig,
  injectionMode,
  resolveCatalogLocations,
  managedMethodActive,
  summaryOf,
  detailOf,
  assertSafeSkillId,
  resolveUnderRoot,
  capabilityStateOf,
  toolDiagnosticsOf,
} from './lib/catalog-core.js'
export { manifestEntryPathForPreview, previewSkillManifest } from './lib/catalog-manifest.js'
export { tokenizeForSkillMatch, scoreKeywordMatch, explicitSkillMention, safePatternMatches, SkillsInjector } from './lib/catalog-match.js'
export { SkillsCustomBin } from './lib/catalog-custombin.js'
export { mountCatalogFace, registerCatalogTools } from './lib/catalog-face.js'

async function readInstallManifest(root) {
  try {
    const value = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'))
    return isPlainObject(value) ? value : null
  } catch {
    return null
  }
}

async function loadManifestSkillPackage(root, manifest, source) {
  const entryPath = assertInsideSkillRoot(root, manifest.entry, 'entry')
  const contained = manifest.assets.map((asset) => assertInsideSkillRoot(root, asset, 'asset'))
  const assets = contained.map((absolute, index) => {
    const found = resolveAssetPath(root, manifest.assets[index])
    if (found.unresolved === true) throw new Error(`skill.json asset 无法解析：${manifest.assets[index]}（${found.reason}）`)
    return absolute
  })
  const entry = await readFile(entryPath, 'utf8')
  const installManifest = await readInstallManifest(root)
  return {
    id: slug(manifest.id ?? manifest.name),
    name: manifest.name,
    ...(manifest.description ? { description: manifest.description } : {}),
    version: manifest.version,
    root, entryPath, entry,
    triggers: manifest.triggers,
    allowedTools: manifest.allowedTools,
    assets,
    priority: manifest.priority,
    legacy: false,
    ...(installManifest?.assetType && (installManifest.active === false || installManifest.scope === 'corpus') ? { restricted: true, enabled: false } : {}),
    sourceVersion: installManifest?.source_version,
    availability: installManifest?.availability,
    scripts: installManifest?.scripts,
    source,
    foreignLawOnly: isForeignLawOnlySkill(entry),
    keywords: skillKeywords({ id: manifest.id ?? manifest.name, name: manifest.name, description: manifest.description, path: root }),
  }
}

async function loadSkillPackage(root, allowLegacy, source) {
  const manifestPath = join(root, 'skill.json')
  if (await pathExists(manifestPath)) {
    let manifest
    let manifestError
    try { manifest = parseManifest(JSON.parse(await readFile(manifestPath, 'utf8'))) }
    catch (error) { manifestError = error }
    if (manifest) return loadManifestSkillPackage(root, manifest, source)
    if (!allowLegacy || !(await pathExists(join(root, 'SKILL.md')))) throw manifestError
  }
  return allowLegacy ? loadLegacySkillPackage(root, manifestPath, source, readInstallManifest) : null
}

export class SkillsCatalog {
  constructor(config) {
    this.config = config
    this.activationPath = join(config.customRoot, '.activation.json')
    this.disabled = readStateSet(this.activationPath, 'disabled', 'skills_activation_invalid', '技能启用设置不可用，请从有效备份恢复')
    this.hiddenPath = join(config.customRoot, '.hidden.json')
    this.hidden = readStateSet(this.hiddenPath, 'hidden', 'skills_hidden_invalid', '技能隐藏设置不可用，请从有效备份恢复')
    this.skills = []
    this.validationErrors = []
    this.loaded = undefined
  }

  roots() {
    const roots = [...new Set(this.config.roots.map((root) => resolve(root)))]
    const installed = this.config.managedMethodRoot
    if (installed && existsSync(installed) && !roots.includes(resolve(installed))) roots.push(resolve(installed))
    const userRoot = resolve(this.config.userSkillRoot)
    if (existsSync(userRoot) && !roots.includes(userRoot)) roots.push(userRoot)
    const assetsRoot = this.config.assetsSkillRoot
    if (typeof assetsRoot === 'string' && assetsRoot !== '' && existsSync(assetsRoot) && !roots.includes(assetsRoot)) roots.push(assetsRoot)
    return roots
  }

  async ensureLoaded() {
    if (!this.loaded) this.loaded = this.refresh().then(() => undefined)
    return this.loaded
  }

  async refresh() {
    const loaded = await discoverSkills({ ...this.config, roots: this.roots() }, loadSkillPackage)
    this.skills = loaded.skills.map((skill) => ({
      ...(this.hidden.has(skill.id) ? { ...skill, hidden: true } : skill),
      ...(this.disabled.has(skill.id) ? { enabled: false } : {}),
    }))
    this.validationErrors = loaded.validationErrors
    this.loaded = Promise.resolve()
    return this.diagnostics()
  }

  setEnabled(id, enabled) {
    const skill = this.skills.find((s) => s.id === id)
    if (!skill) throw new NamedApiError('not_found', '未找到该技能', 404)
    const disabled = new Set(this.disabled)
    if (enabled) disabled.delete(id); else disabled.add(id)
    writeFileSwap(this.activationPath, JSON.stringify({ version: 1, disabled: [...disabled].sort() }) + '\n', { encoding: 'utf8', mode: 0o600 })
    this.disabled = disabled
    if (enabled && !skill.restricted) delete skill.enabled; else skill.enabled = false
  }

  setHidden(id, hidden) {
    const skill = this.skills.find((s) => s.id === id)
    if (!skill && !this.hidden.has(id)) throw new NamedApiError('not_found', '未找到该技能', 404)
    const next = new Set(this.hidden)
    if (hidden) next.add(id); else next.delete(id)
    writeFileSwap(this.hiddenPath, JSON.stringify({ version: 1, hidden: [...next].sort() }) + '\n', { encoding: 'utf8', mode: 0o600 })
    this.hidden = next
    if (skill) { if (hidden) skill.hidden = true; else delete skill.hidden }
  }

  diagnostics() {
    const roots = this.roots()
    return {
      enabled: roots.length > 0 || this.skills.length > 0,
      roots,
      skills: this.skills.filter((skill) => !skill.id.startsWith(MANAGED_METHOD_PREFIX)),
      validationErrors: [...this.validationErrors],
    }
  }

  search(input = {}) {
    const query = input.query?.trim() ?? '', limit = clampLimit(input.limit)
    const lowerQuery = query.toLowerCase(), queryTerms = tokenizeForSkillMatch(query)
    return this.skills.filter((s) => s.enabled !== false && !this.hidden.has(s.id) && !s.id.startsWith(MANAGED_METHOD_PREFIX))
      .map((skill) => {
        const explicit = query ? explicitSkillMention(skill, query) : undefined
        if (explicit) return skillSearchResult(skill, 1_000 + skill.priority, explicit)
        const command = query ? skill.triggers.commands.find((c) => lowerQuery.includes(c.toLowerCase())) : undefined
        if (command) return skillSearchResult(skill, 900 + skill.priority, `command:${command}`)
        const pattern = query ? skill.triggers.promptPatterns.find((c) => safePatternMatches(c, query)) : undefined
        if (pattern) return skillSearchResult(skill, 500 + skill.priority, `pattern:${pattern}`)
        const keywordScore = scoreKeywordMatch(skill.keywords, queryTerms, lowerQuery)
        if (keywordScore > 0) return skillSearchResult(skill, 100 + keywordScore + skill.priority, 'keywords')
        return !query ? skillSearchResult(skill, skill.priority, 'list') : null
      })
      .filter((match) => match !== null)
      .sort(compareSkillSearchResults)
      .slice(0, limit)
  }

  load(skillId, includeDisabled = false, allowManaged = false) {
    const normalized = slug(skillId)
    const terminalId = slug(skillId.split(':').filter(Boolean).at(-1) ?? '')
    return this.skills.find((c) => (includeDisabled || c.enabled !== false)
      && (allowManaged || !c.id.startsWith(MANAGED_METHOD_PREFIX))
      && (c.id === normalized || c.id === skillId || (terminalId.length > 0 && c.id === terminalId)
        || c.aliases?.includes(normalized) || c.aliases?.includes(skillId)))
  }

  instructionsOf(skill, activation = DEFAULT_INSTRUCTION_SEARCH) {
    return [
      `Active Skill: ${skill.name} (${skill.id})`,
      `Skill source: ${skill.source === 'native' ? 'Juscite native' : 'supplemental fallback'}`,
      `Activation: ${activation}`,
      `Skill root (resolve all relative Skill paths here; never guess ~/.juscite/skills): ${skill.root}`,
      SKILL_EXECUTION_CONTRACT,
      skill.description ? `Description: ${skill.description}` : '',
      skill.allowedTools.length ? `Allowed tools: ${skill.allowedTools.join(', ')}` : '',
      skill.assets.length ? `Assets:\n${skill.assets.map((asset) => `- ${asset}`).join('\n')}` : '',
      skill.entry,
    ].filter(Boolean).join('\n\n')
  }

  async installFromPath(sourcePath, overwrite = false, onStage) {
    try { return await this.#installFromPath(sourcePath, overwrite, onStage) }
    catch (error) { onStage?.('failed', error); throw error }
  }

  async #validateInstallSource(resolvedSource, overwrite) {
    if (!(await isSkillDirectory(resolvedSource))) throw new Error(`Source path is not a valid skill directory: ${resolvedSource}`)
    await assertInstallChannelDeclaration(resolvedSource)
    const sourceManifest = parseSkillManifest(resolvedSource)
    if (sourceManifest) {
      assertInsideSkillRoot(resolvedSource, sourceManifest.entry, 'entry')
      for (const asset of sourceManifest.assets) assertInsideSkillRoot(resolvedSource, asset, 'asset')
      assertManifestNaming(resolvedSource, sourceManifest)
      await this.ensureLoaded()
      assertNoDuplicateDisplayName(sourceManifest.name, this.skills, slug(sourceManifest.id ?? sourceManifest.name))
    } else {
      assertManifestNaming(resolvedSource, sourceManifest)
    }
    const skillName = basename(resolvedSource), userSkillRoot = resolve(this.config.userSkillRoot), targetPath = join(userSkillRoot, skillName)
    if (this.config.managedMethodRoot && existsSync(join(this.config.managedMethodRoot, skillName, 'manifest.json'))) {
      const installed = JSON.parse(readFileSync(join(this.config.managedMethodRoot, skillName, 'manifest.json'), 'utf8'))
      if (installed.assetType) throw new NamedApiError('asset_managed', '不可覆盖已管理的方法资产', 409)
    }
    if (existsSync(targetPath) && !overwrite) throw new Error(`Skill '${skillName}' is already installed. Use overwrite: true to replace it.`)
    return { skillName, userSkillRoot, targetPath }
  }

  async #stageAndValidatePackage(resolvedSource, skillName, userSkillRoot, onStage) {
    onStage?.('staging')
    await mkdir(userSkillRoot, { recursive: true })
    const stagingBase = await mkdtemp(join(userSkillRoot, '.install-staging-'))
    const stagedPath = join(stagingBase, skillName)
    try {
      await cp(resolvedSource, stagedPath, {
        recursive: true, force: true,
        filter: (src) => { const rel = src.slice(resolvedSource.length + 1); return !rel || !SKIP_DIR_NAMES.includes(rel.split(/[/\\]/)[0] ?? '') },
      })
      onStage?.('validating')
      const stagedManifest = readSkillManifest(stagedPath)
      if (stagedManifest) {
        assertInsideSkillRoot(stagedPath, stagedManifest.entry, 'entry')
        for (const asset of stagedManifest.assets) assertInsideSkillRoot(stagedPath, asset, 'asset')
      }
      const assetReport = validateSkillPackage(packageFilesForValidation(stagedPath))
      if (assetReport.unresolved.length > 0) {
        process.stderr.write(`[juscite-skills] install ${skillName}: ${assetReport.unresolved.length} 个引用不在包内：${assetReport.unresolved.map((r) => r.file).join(', ')}\n`)
      }
      writeLegacyManifestIfMissing(stagedPath)
      return { stagingBase, stagedPath }
    } catch (error) {
      await cleanupStaging(stagingBase, error)
      throw error
    }
  }

  async #swapStagedDirectory(stagingBase, stagedPath, targetPath, skillName) {
    if (!existsSync(targetPath)) { await rename(stagedPath, targetPath); return }
    const backupPath = join(stagingBase, `${skillName}.previous`)
    try { await rename(targetPath, backupPath) }
    catch (error) { await cleanupStaging(stagingBase, error); throw error }
    try { await rename(stagedPath, targetPath) }
    catch (replaceError) {
      try { await rename(backupPath, targetPath) }
      catch (rollbackError) { throw new Error(`${errorMessage(replaceError)}（回滚失败，旧包备份保留在 ${backupPath}：${errorMessage(rollbackError)}）`) }
      throw replaceError
    }
  }

  async #installFromPath(sourcePath, overwrite, onStage) {
    const resolvedSource = resolve(sourcePath)
    const { skillName, userSkillRoot, targetPath } = await this.#validateInstallSource(resolvedSource, overwrite)
    const { stagingBase, stagedPath } = await this.#stageAndValidatePackage(resolvedSource, skillName, userSkillRoot, onStage)
    onStage?.('replacing')
    await this.#swapStagedDirectory(stagingBase, stagedPath, targetPath, skillName)
    await rm(stagingBase, RM_RETRY_OPTIONS)
    if (!this.config.roots.includes(userSkillRoot)) this.config.roots.push(userSkillRoot)
    onStage?.('refreshing')
    await this.refresh()
    onStage?.('completed')
    return { skillName, sourcePath: resolvedSource, targetPath, userSkillRoot }
  }
}

export function createSkillsCatalogService(config = {}) {
  const locations = resolveCatalogLocations(config)
  const catalog = new SkillsCatalog(locations)
  const injector = new SkillsInjector(catalog)
  const bin = new SkillsCustomBin(locations.customRoot, locations.trashRoot)
  void catalog.ensureLoaded().catch(() => {})
  return { catalog, injector, bin, locations }
}
