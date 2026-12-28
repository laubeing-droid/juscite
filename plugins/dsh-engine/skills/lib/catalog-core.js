/**
 * Core catalog constants, location resolution, summaries, diagnostics, and helpers.
 */
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import { CONTENT_TYPE_JSON, LOOPBACK_HOSTNAME, MANAGED_METHOD_PREFIX, errorMessage } from './constants.js'

export class NamedApiError extends Error {
  constructor(code, message, status = 400, details = undefined) {
    super(message)
    this.code = code
    this.status = status
    this.details = details
  }
}

export const DEFAULT_USER_SKILL_ROOT = join(homedir(), '.juscite', 'skills')
export const DEFAULT_DISCOVERY_DEPTH = 5
export const DEFAULT_SEARCH_LIMIT = 20
export const MAX_SEARCH_LIMIT = 100
export const DEFAULT_INSTRUCTION_SEARCH = 'loaded_by_tool'
export const SKILL_WALK_CAP = 200

export const SKILL_EXECUTION_CONTRACT = [
  'Juscite Skill Execution Contract:',
  '- Treat the active skill as an operational workflow for the current Juscite matter, not as background reading.',
  '- Ground the work in the current prompt, workspace files, attachments, and available tools; inspect relevant evidence before drafting conclusions when the task depends on local material.',
  '- Convert the skill procedure into concrete deliverables: issue lists, evidence tables, timelines, drafting sections, risk ratings, checklists, or saved workspace artifacts when appropriate.',
  '- Preserve legal-work safeguards: distinguish facts from assumptions, cite sources or file evidence when available, flag missing inputs, and avoid inventing statutes, cases, deadlines, or client facts.',
  '- Finish with a matter-specific quality check derived from the skill, unless the user only asked for a quick answer.',
].join('\n')

export const FOREIGN_LAW_TERMS =
  /(?:foreign\s*(?:law|legal)|international\s*(?:law|legal)|US\s+law|English\s+law|common\s+law|civil\s+law\b|GDPR|jurisdiction|treaty|US\s+Code|Federal\s+Rules|UK\s+law|EU\s+law)/i

export const ACTIVE_SKILL_LIMIT = 3
export const INSTRUCTION_BUDGET_BYTES = 24_000
const SKILL_ID_RE = /^[a-z0-9][a-z0-9-_]{0,63}$/

export const DEGRADED_LIST = {
  enabled: false,
  roots: [],
  skills: [],
  validationErrors: [],
  lastActivations: [],
}

export const EMPTY_RESOLUTION = {
  activeSkillIds: [],
  activations: [],
  instructions: [],
  blockedToolNames: [],
  injectedBytes: 0,
  budgetBytes: INSTRUCTION_BUDGET_BYTES,
  skipped: [],
}

export const isPlainObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

export function slug(value) {
  return (
    value.trim().normalize('NFKC').toLowerCase()
      .replace(/[^\p{L}\p{N}_-]+/gu, '-')
      .replace(/^-+|-+$/g, '') || 'skill'
  )
}

const envStr = (name) => {
  const value = typeof process.env[name] === 'string' ? process.env[name].trim() : ''
  return value === '' ? undefined : value
}

const splitRoots = (value) => (!value ? [] : value.split(delimiter).map((part) => part.trim()).filter(Boolean))

export function skillsDisabledByConfig(env = process.env) {
  const value = (env.JUSCITE_SKILLS ?? '').trim().toLowerCase()
  return value === 'off' || value === '0' || value === 'false'
}

export function injectionMode(env = process.env) {
  const raw = env.JUSCITE_SKILL_INJECTION
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  if (value === 'dry') return 'dry'
  if (value === 'off' || value === '0' || value === 'false') return 'off'
  if (value === '' || value === 'on') return 'on'
  throw new Error(`非法注入模式：${raw}（on|dry|off）`)
}

export function resolveCatalogLocations(config = {}) {
  const envRoots = splitRoots(process.env.JUSCITE_SKILL_ROOTS)
  const roots = Array.isArray(config.skillRoots) && config.skillRoots.length > 0 ? config.skillRoots : envRoots
  const envNativeRoots = splitRoots(process.env.JUSCITE_NATIVE_SKILL_ROOTS)
  const nativeRoots = Array.isArray(config.nativeRoots) && config.nativeRoots.length > 0 ? config.nativeRoots : envNativeRoots
  const userSkillRoot = (typeof config.userSkillRoot === 'string' && config.userSkillRoot.trim() !== '')
    ? config.userSkillRoot.trim()
    : (envStr('JUSCITE_USER_SKILL_ROOT') ?? DEFAULT_USER_SKILL_ROOT)
  const dataDir = envStr('JUSCITE_DATA_DIR')
  const customRoot = (typeof config.customRoot === 'string' && config.customRoot.trim() !== '')
    ? config.customRoot.trim()
    : (envStr('JUSCITE_SKILLS_CUSTOM_ROOT') ?? (dataDir ? join(dataDir, 'skills', 'custom') : undefined))
  const trashRoot = (typeof config.trashRoot === 'string' && config.trashRoot.trim() !== '')
    ? config.trashRoot.trim()
    : (envStr('JUSCITE_SKILLS_TRASH_ROOT') ?? (dataDir ? join(dataDir, 'skills', '.trash') : undefined))
  if (!customRoot || !trashRoot) {
    throw new NamedApiError(
      'module_bad_decl',
      'skills custombin storage location unresolved: need config.customRoot/trashRoot / env JUSCITE_DATA_DIR'
        + '（runtime serve-entry 在插件装配前把 runtime dataDir 注入 JUSCITE_DATA_DIR；'
        + '全链无着落 = 插件域不开第二份数据面，fail-closed）',
      500,
    )
  }
  const assetsSkillRoot = (typeof config.assetsSkillRoot === 'string' && config.assetsSkillRoot.trim() !== '')
    ? config.assetsSkillRoot.trim()
    : envStr('JUSCITE_ASSETS_SKILL_ROOT')
  return {
    roots: roots.map((root) => resolve(root)),
    nativeRoots: (nativeRoots.length > 0 ? nativeRoots : roots).map((root) => resolve(root)),
    userSkillRoot: resolve(userSkillRoot),
    legacySkillMd: true,
    managedMethodRoot: config.managedMethodRoot,
    customRoot: resolve(customRoot),
    trashRoot: resolve(trashRoot),
    ...(assetsSkillRoot ? { assetsSkillRoot: resolve(assetsSkillRoot) } : {}),
  }
}

export function sourceForSkillRoot(skillRoot, nativeRoots) {
  const resolvedPath = resolve(skillRoot)
  const underNative = nativeRoots.some((root) => {
    const resolvedRoot = resolve(root)
    return resolvedPath === resolvedRoot || resolvedPath.startsWith(`${resolvedRoot}${sep}`)
  })
  return underNative ? 'native' : 'supplemental'
}

export async function managedMethodActive(id, requestHeaders) {
  if (!id.startsWith(MANAGED_METHOD_PREFIX)) return true
  if (!/^juscite-method-[a-f0-9]{24}$/.test(id) || !process.env.JUSCITE_RUNTIME_URL) return false
  try {
    const url = new URL('/v1/dsh/plugin-api/api/juscite-memory/experience/method-authorize', process.env.JUSCITE_RUNTIME_URL)
    if (url.protocol !== 'http:' || url.hostname !== LOOPBACK_HOSTNAME) return false
    const headers = { 'content-type': CONTENT_TYPE_JSON }
    const cookie = new Headers(requestHeaders).get('cookie')
    if (cookie) headers.cookie = cookie
    if (process.env.JUSCITE_RUNTIME_TOKEN) headers.authorization = `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}`
    const response = await fetch(url, { method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(3000), body: JSON.stringify({ name: id }) })
    return response.ok && (await response.json()).allowed === true
  } catch {
    return false
  }
}

export function summaryOf(skill) {
  return {
    id: skill.id,
    name: skill.name,
    ...(skill.enabled === false ? { enabled: false } : {}),
    ...(skill.hidden === true ? { hidden: true } : {}),
    ...(skill.description ? { description: skill.description } : {}),
    version: skill.version,
    root: skill.root,
    legacy: skill.legacy,
    source: skill.source,
    ...(skill.sourceVersion !== undefined ? { sourceVersion: skill.sourceVersion } : {}),
    ...(skill.availability !== undefined ? { availability: skill.availability } : {}),
    triggers: {
      commands: [...skill.triggers.commands],
      promptPatterns: [...skill.triggers.promptPatterns],
      fileTypes: [...skill.triggers.fileTypes],
    },
    allowedTools: [...skill.allowedTools],
    priority: skill.priority,
    ...(skill.variants?.length ? { variants: skill.variants } : {}),
    ...(skill.aliases?.length ? { aliases: [...skill.aliases] } : {}),
  }
}

export const detailOf = (skill) => ({ ...summaryOf(skill), entryPath: skill.entryPath, assets: [...skill.assets] })

export const listBody = (diag) => ({
  enabled: diag.enabled,
  roots: diag.roots,
  skills: diag.skills.map(summaryOf),
  validationErrors: diag.validationErrors,
})

export function assertSafeSkillId(id) {
  if (typeof id !== 'string' || !SKILL_ID_RE.test(id)) {
    throw new NamedApiError('validation_error', `skill id must match ${String(SKILL_ID_RE)} (path-guard; got ${JSON.stringify(id)})`, 400)
  }
  return id
}

export function walkFiles(root, dir, depth) {
  if (depth > 5) return []
  const out = []
  let entries
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const item of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (out.length >= SKILL_WALK_CAP) break
    const abs = join(dir, item.name)
    if (item.isDirectory()) out.push(...walkFiles(root, abs, depth + 1))
    else if (item.isFile()) out.push(abs.slice(root.length + 1).replaceAll('\\', '/'))
  }
  return out
}

export function resolveUnderRoot(root, relPath) {
  if (relPath.includes('\0')) return { ok: false, reason: 'path contains NUL byte' }
  const cleanRoot = resolve(root)
  const abs = normalize(isAbsolute(relPath) ? resolve(relPath) : join(cleanRoot, relPath))
  const rel = relative(cleanRoot, abs)
  if (rel.startsWith('..') || isAbsolute(rel)) {
    return { ok: false, reason: `path escapes the managed root (resolved to ${abs})` }
  }
  return { ok: true, abs }
}

export function capabilityStateOf(service) {
  if (skillsDisabledByConfig()) {
    return { status: 'disabled', enabled: false, available: false, reason: 'Skills are disabled by config', configuredRoots: 0, discoveredSkills: 0 }
  }
  const diag = service.catalog.diagnostics()
  const configuredRoots = diag.roots.length
  const discoveredSkills = diag.skills.length
  if (configuredRoots === 0) return { status: 'disabled', enabled: false, available: false, reason: 'Skills are disabled by config', configuredRoots, discoveredSkills }
  if (discoveredSkills > 0) return { status: 'available', enabled: true, available: true, configuredRoots, discoveredSkills }
  return { status: 'unavailable', enabled: true, available: false, reason: 'skill catalog still loading', configuredRoots, discoveredSkills }
}

export function toolDiagnosticsOf(service) {
  if (skillsDisabledByConfig()) return { enabled: false, roots: [], skills: [], validationErrors: [], lastActivations: [] }
  const diag = service.catalog.diagnostics()
  const injector = service.injector.injectorDiagnostics()
  return {
    enabled: diag.enabled,
    roots: diag.roots,
    skills: diag.skills.map(summaryOf),
    validationErrors: diag.validationErrors,
    lastActivations: injector.lastActivations,
    ...(injector.lastInjection ? { lastInjection: injector.lastInjection } : {}),
  }
}

export async function notifyCatalogChanged(trigger, ctx = {}) {
  try {
    const base = (process.env.JUSCITE_RUNTIME_URL ?? '').trim()
    if (base === '') {
      process.stderr.write(`[juscite-skills] tool-catalog changed notification skipped for ${trigger} (JUSCITE_RUNTIME_URL unset)\n`)
      return
    }
    const headers = { 'content-type': CONTENT_TYPE_JSON }
    const token = (process.env.JUSCITE_RUNTIME_TOKEN ?? '').trim()
    if (token !== '') headers.authorization = `Bearer ${token}`
    const res = await fetch(`${base}/v1/runtime/tool-catalog/changed`, {
      method: 'POST', headers, signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({ trigger, ...(ctx.threadId ? { threadId: ctx.threadId } : {}), ...(ctx.turnId ? { turnId: ctx.turnId } : {}) }),
    })
    if (res.status !== 200) process.stderr.write(`[juscite-skills] tool-catalog changed notification refused for ${trigger} (${res.status})\n`)
  } catch (err) {
    process.stderr.write(`[juscite-skills] tool-catalog changed notification skipped for ${trigger} (${errorMessage(err)})\n`)
  }
}
