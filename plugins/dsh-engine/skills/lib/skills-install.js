/**
 * Skill install/uninstall/restore/saveCustom/seed/install-job service operations.
 */
import { randomUUID } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { NamedApiError, skillsDisabledByConfig } from '../catalog.js'
import { installAssets, validateSkillPackage } from '../assets.js'
import { MANAGED_METHOD_PREFIX, errorMessage, nowIso, str, writeFileSwap } from './constants.js'
import {
  MARKET_DIR,
  SKILLS_DIR,
  TRASH_DIR,
  ensureDir,
  packageRiskFacts,
  packageView,
  parseFrontmatter,
  protectAsset,
  readManifest,
  skillView,
  unzipSkillPackage,
  validateName,
  walkFiles,
} from './skills-package.js'

const TERMINAL_JOB_STATUSES = new Set(['completed', 'failed', 'interrupted'])

export function moveToTrash(skillName, managed = false) {
  if (!managed) protectAsset(join(SKILLS_DIR, skillName))
  const target = join(SKILLS_DIR, skillName)
  if (!existsSync(target)) throw new Error(`技能未安装：${skillName}`)
  const token = `${skillName}--${Date.now()}`
  ensureDir(TRASH_DIR)
  renameSync(target, join(TRASH_DIR, token))
  return token
}

export function uninstall(skillName) {
  validateName(skillName)
  return { ok: true, token: moveToTrash(skillName) }
}

export function restore(token) {
  const value = str(token)
  if (!/^[a-z0-9-]+--\d{13}$/.test(value)) throw new Error('恢复凭据无效')
  const skillName = value.slice(0, -15)
  if (skillName.startsWith(MANAGED_METHOD_PREFIX)) throw new Error('请在记忆库重新发布已批准方法')
  const source = join(TRASH_DIR, value)
  if (!existsSync(source)) throw new Error('可恢复的技能不存在')
  const target = join(SKILLS_DIR, skillName)
  if (existsSync(target)) throw new Error('同名技能已存在，无法恢复')
  ensureDir(SKILLS_DIR)
  renameSync(source, target)
  return skillView(skillName)
}

function commitStagedSkill(staging, target, skillName) {
  let trashToken = null
  if (existsSync(target)) trashToken = moveToTrash(skillName)
  try {
    renameSync(staging, target)
  } catch (renameError) {
    if (trashToken !== null) restore(trashToken)
    throw renameError
  }
}

export function installFromDir(sourceDir, options = {}, mikeFields = () => ({})) {
  const view = packageView(sourceDir)
  const target = join(SKILLS_DIR, view.name)
  if (existsSync(target) && options.overwrite !== true) throw new Error(`技能已安装：${view.name}（overwrite=true 可覆盖）`)
  const staging = join(SKILLS_DIR, `.${view.name}.${randomUUID()}.installing`)
  ensureDir(staging)
  try {
    for (const file of walkFiles(view.root)) {
      const destination = join(staging, ...file.relative.split('/'))
      ensureDir(join(destination, '..'))
      cpSync(file.path, destination)
    }
    if (options.inspectedHash !== undefined && (view.contentHash !== options.inspectedHash || packageView(staging).contentHash !== options.inspectedHash)) {
      throw new Error('技能内容已变化，请重新检视')
    }
    writeFileSync(join(staging, 'manifest.json'), `${JSON.stringify({
      name: view.name, scriptsAuthorized: options.scriptsAuthorized === true, source: options.source ?? 'market',
      category: view.category, version: view.version, ...mikeFields(options.mike ?? null),
      contentHash: view.contentHash, installedAt: nowIso(), fileCount: view.fileCount, sizeBytes: view.sizeBytes,
    }, null, 2)}\n`, 'utf8')
    commitStagedSkill(staging, target, view.name)
  } catch (error) {
    rmSync(staging, { recursive: true, force: true })
    throw error
  }
  return skillView(view.name)
}

export function installFromZip(buffer, options = {}, validateMikeMetadata, mikeFields) {
  const { files, meta, content, contentHash, sizeBytes } = unzipSkillPackage(buffer)
  if (options.inspectedHash !== undefined && contentHash !== options.inspectedHash) throw new Error('技能内容已变化，请重新检视')
  const mike = validateMikeMetadata({ name: meta.name, content, root: null, files })
  const assetReport = validateSkillPackage(files)
  const facts = packageRiskFacts(files, content)
  if ((facts.hooks.length > 0 || facts.scripts.length > 0) && options.scriptsAuthorized !== true && options.overwrite !== true) {
    throw new Error('该技能包含脚本/hooks，请先在技能页检视并授权后安装')
  }
  const target = join(SKILLS_DIR, meta.name)
  if (existsSync(target) && options.overwrite !== true) throw new Error(`技能已安装：${meta.name}（overwrite=true 可覆盖）`)
  const staging = join(SKILLS_DIR, `.${meta.name}.${randomUUID()}.installing`)
  ensureDir(staging)
  try {
    installAssets(staging, files)
    writeFileSync(join(staging, 'manifest.json'), `${JSON.stringify({
      name: meta.name, source: 'import', category: meta.category, version: meta.version, ...mikeFields(mike),
      contentHash, scriptsAuthorized: options.scriptsAuthorized === true, scripts: facts.scripts.map((f) => f.relative),
      installedAt: nowIso(), fileCount: files.length, sizeBytes,
      ...(assetReport.unresolved.length > 0 ? { assetReferences: assetReport.unresolved } : {}),
    }, null, 2)}\n`, 'utf8')
    commitStagedSkill(staging, target, meta.name)
  } catch (error) {
    rmSync(staging, { recursive: true, force: true })
    throw error
  }
  return skillView(meta.name)
}

export function saveCustom(input, metadata, files = []) {
  const displayName = str(input?.name), instruction = str(input?.instruction)
  if (displayName === '') throw new Error('技能名不能为空')
  if (instruction === '') throw new Error('SKILL.md 指令不能为空')
  const slug = metadata ? input.assetId : (displayName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || `custom-${Date.now().toString(36)}`)
  validateName(slug)
  if (Buffer.byteLength(instruction, 'utf8') > 900 * 1024) throw new Error('SKILL.md 不能超过 900KB')
  let content = instruction
  if (metadata || !/^---/.test(instruction)) {
    const description = str(input?.description) || (instruction.split(/\r?\n/).map((l) => l.trim()).find((l) => l !== '' && !l.startsWith('#')) ?? '自定义技能')
    content = `---\nname: ${slug}\ndescription: ${JSON.stringify(String(description).replace(/[\r\n]+/g, ' ').slice(0, 200))}\n---\n\n${instruction}\n`
  }
  parseFrontmatter(content)
  const target = join(SKILLS_DIR, slug), previous = readManifest(target)
  if (!metadata) protectAsset(target)
  if (existsSync(target) && (previous === null || previous.source !== 'custom')) throw new Error(`同名技能已存在且不是自定义技能：${slug}`)
  const staging = join(SKILLS_DIR, `.${slug}.${randomUUID()}.installing`), backup = staging + '.previous'
  try {
    ensureDir(staging)
    if (metadata && previous) cpSync(target, staging, { recursive: true })
    for (const file of files) {
      if (!/^(?:references|templates)\/[a-zA-Z0-9_\u4e00-\u9fff -]+\.(md|txt)$/i.test(file.path)) throw new NamedApiError('asset_file_invalid', '仅可在资料或模板目录修改文本文件')
      const path = join(staging, file.path)
      if (file.remove) rmSync(path)
      else { ensureDir(dirname(path)); writeFileSync(path, file.content, 'utf8') }
    }
    writeFileSync(join(staging, 'SKILL.md'), content, 'utf8')
    const view = packageView(staging)
    if (view.name !== slug) throw new Error('技能编号与目录不一致')
    writeFileSync(join(staging, 'manifest.json'), JSON.stringify({
      ...metadata, name: slug, title: displayName, source: 'custom', category: str(input?.category) || '我的技能',
      version: (Number(previous?.version) || 0) + 1, contentHash: view.contentHash,
      installedAt: previous?.installedAt ?? nowIso(), updatedAt: nowIso(), fileCount: view.fileCount, sizeBytes: view.sizeBytes,
    }, null, 2) + '\n', 'utf8')
    if (previous) renameSync(target, backup)
    try { renameSync(staging, target) } catch (error) { if (previous) renameSync(backup, target); throw error }
    if (previous) rmSync(backup, { recursive: true })
    return skillView(slug)
  } finally { rmSync(staging, { recursive: true, force: true }) }
}

export function installInput(input, validateMikeMetadata, mikeFields) {
  const fromPath = str(input?.path)
  if (fromPath !== '') {
    const source = resolve(fromPath)
    if (!existsSync(source)) throw new Error(`技能包路径不存在：${source}`)
    const mike = validateMikeMetadata(packageView(source))
    return installFromDir(source, { overwrite: input?.overwrite === true, source: 'local', mike, inspectedHash: input.inspectedHash, scriptsAuthorized: input.scriptsAuthorized === true }, mikeFields)
  }
  const fromName = str(input?.name)
  if (fromName === '') throw new Error('请提供要安装的技能名或本地包路径')
  validateName(fromName)
  const source = join(MARKET_DIR, fromName)
  if (!existsSync(source)) throw new Error(`市场目录里没有这个技能：${fromName}`)
  const mike = validateMikeMetadata(packageView(source))
  return installFromDir(source, { overwrite: input?.overwrite === true, source: 'market', mike }, mikeFields)
}

export function seedCaseworkDefaultDisabled(locations, caseworkRoot) {
  const activationPath = join(locations.customRoot, '.activation.json')
  if (existsSync(activationPath)) return
  const lawdIds = readdirSync(caseworkRoot, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name.startsWith('lawd-')).map((e) => e.name)
  writeFileSwap(activationPath, JSON.stringify({ version: 1, disabled: [...lawdIds, 'law-student-session'].sort() }) + '\n', { encoding: 'utf8', mode: 0o600 })
}

function writeJobRecord(jobsRoot, jobs, record) {
  record.updatedAt = nowIso()
  jobs.set(record.jobId, record)
  const filePath = join(jobsRoot, `${record.jobId}.json`)
  try { writeFileSwap(filePath, JSON.stringify(record) + '\n', 'utf8') }
  catch (error) { process.stderr.write(`[juscite-skills] install job ${record.jobId} record write degraded (status kept in memory): ${errorMessage(error)}\n`) }
}

function loadExistingInstallJobs(jobsRoot, jobs) {
  for (const entry of readdirSync(jobsRoot, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue
    try {
      const record = JSON.parse(readFileSync(join(jobsRoot, entry.name), 'utf8'))
      if (!TERMINAL_JOB_STATUSES.has(record.status)) { record.status = 'interrupted'; writeJobRecord(jobsRoot, jobs, record) }
      else jobs.set(record.jobId, record)
    } catch (error) {
      process.stderr.write(`[juscite-skills] install job record ${entry.name} unreadable: ${errorMessage(error)}\n`)
    }
  }
}

function launchInstallJobAsync({ catalog, jobsRoot, jobs, inFlight, resolved, overwrite, record }) {
  void (async () => {
    await new Promise((done) => setTimeout(done, 25))
    try {
      const installed = await catalog.installFromPath(resolved, overwrite, (stage, error) => {
        if (!record.stages.includes(stage)) record.stages.push(stage)
        record.status = stage
        if (stage === 'failed') record.error = errorMessage(error)
        writeJobRecord(jobsRoot, jobs, record)
      })
      record.status = 'completed'
      record.installed = installed
      writeJobRecord(jobsRoot, jobs, record)
    } catch (error) {
      record.status = 'failed'
      record.error = errorMessage(error)
      writeJobRecord(jobsRoot, jobs, record)
    } finally {
      if (inFlight.get(resolved) === record.jobId) inFlight.delete(resolved)
    }
  })()
}

export function createInstallJobService({ userSkillRoot, catalog }) {
  const jobsRoot = join(dirname(resolve(userSkillRoot)), '.install-jobs')
  mkdirSync(jobsRoot, { recursive: true })
  const jobs = new Map(), inFlight = new Map()
  loadExistingInstallJobs(jobsRoot, jobs)
  const status = (jobId) => (jobId ? jobs.get(str(jobId)) ?? null : [...jobs.values()].sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1)))
  function start(sourcePath, overwrite = false) {
    if (skillsDisabledByConfig()) throw new NamedApiError('skills_disabled', '技能面已关闭，不能启动安装', 503)
    const resolved = resolve(str(sourcePath).trim())
    if (!existsSync(resolved) || !statSync(resolved).isDirectory()) throw new Error(`技能目录不存在：${resolved}`)
    const existing = inFlight.get(resolved) ? jobs.get(inFlight.get(resolved)) : null
    if (existing && !TERMINAL_JOB_STATUSES.has(existing.status)) return existing
    const jobId = randomUUID(), ts = nowIso()
    const record = { jobId, sourcePath: resolved, overwrite: overwrite === true, status: 'queued', error: null, installed: null, stages: [], startedAt: ts, updatedAt: ts }
    writeJobRecord(jobsRoot, jobs, record)
    inFlight.set(resolved, jobId)
    launchInstallJobAsync({ catalog, jobsRoot, jobs, inFlight, resolved, overwrite: overwrite === true, record })
    return record
  }
  return { start, status, jobsRoot }
}
