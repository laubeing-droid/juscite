/**
 * G2 exact HTTP routes (/api/juscite-skills-catalog/*) and 4 model tools (search/load/refresh/install_skill).
 */
import { readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { errorMessage } from './constants.js'
import {
  DEGRADED_LIST,
  NamedApiError,
  capabilityStateOf,
  detailOf,
  injectionMode,
  listBody,
  managedMethodActive,
  notifyCatalogChanged,
  resolveUnderRoot,
  skillsDisabledByConfig,
  slug,
  toolDiagnosticsOf,
  walkFiles,
} from './catalog-core.js'

const readBody = async (request) => {
  if (request.method === 'GET' || request.method === 'HEAD') return undefined
  const text = await request.text()
  if (text === '') return undefined
  try { return JSON.parse(text) } catch { return undefined }
}

const queryOf = (request) => new URL(request.url).searchParams

function createCatalogRoute(ctx, json) {
  return (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-skills-catalog${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        const out = await handler(request)
        return out instanceof Response ? out : json(out)
      } catch (error) {
        if (error instanceof NamedApiError) {
          return json({ code: error.code, message: error.message, ...(error.details !== undefined ? { details: error.details } : {}) }, error.status)
        }
        return json({ code: 'internal_error', message: errorMessage(error) }, 500)
      }
    },
  }), `juscite-skills: /api/juscite-skills-catalog${path}`)
}

function mountCatalogCoreRoutes(route, ctx, service, json) {
  route('/list', ['GET', 'HEAD'], async () => {
    if (skillsDisabledByConfig()) return { ...DEGRADED_LIST }
    await service.catalog.ensureLoaded()
    return listBody(service.catalog.diagnostics())
  })
  route('/refresh', ['POST'], async (request) => {
    if (skillsDisabledByConfig()) return json({ error: 'Skill refresh is not available' }, 503)
    const notify = new URL(request.url).searchParams.get('notify') !== '0'
    await service.catalog.refresh()
    if (notify) await notifyCatalogChanged('refresh_skills')
    return listBody(service.catalog.diagnostics())
  })
  route('/install', ['POST'], async (request) => {
    if (skillsDisabledByConfig()) return json({ error: 'Skill installation is not available' }, 503)
    const body = await readBody(request)
    if (body === null || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'Invalid JSON body' }, 400)
    const sourcePath = typeof body.source_path === 'string' ? body.source_path.trim() : ''
    if (!sourcePath) return json({ error: 'source_path is required' }, 400)
    try { await service.catalog.installFromPath(resolve(sourcePath), body.overwrite === true) }
    catch (err) { return json({ error: String(err?.message ?? err) }, 400) }
    await notifyCatalogChanged('install_skill')
    return listBody(service.catalog.diagnostics())
  })
  route('/detail', ['GET', 'HEAD'], async (request) => {
    const id = queryOf(request).get('id') ?? ''
    if (skillsDisabledByConfig()) throw new NamedApiError('not_found', `skill ${id} not found`, 404)
    await service.catalog.ensureLoaded()
    const allowed = await managedMethodActive(id, request.headers)
    const skill = allowed && service.catalog.load(id, true, allowed)
    if (!skill) throw new NamedApiError('not_found', `skill ${id} not found`, 404)
    return detailOf(skill)
  })
  route('/state', ['GET', 'HEAD'], async () => capabilityStateOf(service))
  route('/activation', ['POST'], async (request) => {
    const input = await request.json()
    if (input !== null && typeof input === 'object' && typeof input.mode === 'string') {
      process.env.JUSCITE_SKILL_INJECTION = injectionMode({ JUSCITE_SKILL_INJECTION: input.mode })
    }
    if (typeof input?.id !== 'string' || typeof input?.enabled !== 'boolean') {
      if (input !== null && typeof input === 'object' && input.mode !== undefined) {
        await service.catalog.ensureLoaded()
        return listBody(service.catalog.diagnostics())
      }
      throw new NamedApiError('validation_error', '请提供技能编号与启用状态', 400)
    }
    await service.catalog.ensureLoaded()
    if (service.guardAsset) await service.guardAsset(input.id, input.enabled, ctx.connection.requestHeaders?.() ?? request.headers, request.signal)
    else service.catalog.setEnabled(input.id, input.enabled)
    await notifyCatalogChanged('refresh_skills')
    return listBody(service.catalog.diagnostics())
  })
}

function mountCatalogDiagnosticsAndTurnRoutes(route, service) {
  route('/backup-scope', ['GET', 'HEAD'], async () => ({
    ok: true,
    directories: {
      ...(service.ownedSkillDirectories ?? {}),
      user: service.locations.userSkillRoot,
      custom: service.locations.customRoot,
      trash: service.locations.trashRoot,
    },
  }))
  route('/diagnostics', ['GET', 'HEAD'], async () => {
    await service.catalog.ensureLoaded()
    return toolDiagnosticsOf(service)
  })
  route('/resolve-turn', ['POST'], async (request) => {
    const body = (await readBody(request)) ?? {}
    await service.injector.ready()
    const prompt = typeof body.prompt === 'string' ? body.prompt : ''
    const selected = new Set(Array.from(prompt.toLowerCase().matchAll(/(?:\$|@|\/skill:)(juscite-method-[a-f0-9]{24})\b/g), (m) => m[1]))
    const managedMethods = []
    for (const id of selected) {
      const skill = service.catalog.load(id, false, true)
      if (skill && await managedMethodActive(id, request.headers)) managedMethods.push(skill)
    }
    return service.injector.resolveTurn({ prompt, managedMethods, filePaths: Array.isArray(body.filePaths) ? body.filePaths : [] })
  })
}

function findEnabledSkill(service, key) {
  return service.catalog.diagnostics().skills.find((entry) => entry.enabled !== false && (entry.id === key || entry.name === key))
}

function mountCatalogResourceRoutes(route, service, json) {
  route('/resources', ['GET', 'HEAD'], async (request) => {
    await service.catalog.ensureLoaded()
    const key = queryOf(request).get('skill') ?? ''
    const skill = findEnabledSkill(service, key)
    if (!skill) return json({ error: `skill not found: ${key}` }, 200)
    const files = walkFiles(skill.root, skill.root, 0)
    return { skillId: skill.id, root: skill.root, files, count: files.length }
  })
  route('/resource', ['GET', 'HEAD'], async (request) => {
    await service.catalog.ensureLoaded()
    const key = queryOf(request).get('skill') ?? '', relPath = queryOf(request).get('path') ?? ''
    const skill = findEnabledSkill(service, key)
    if (!skill) return json({ error: `skill not found: ${key}` }, 200)
    const guarded = resolveUnderRoot(skill.root, relPath)
    if (!guarded.ok) return json({ error: `path escapes the skill root: ${guarded.reason}` }, 200)
    let s
    try { s = statSync(guarded.abs) } catch { return json({ error: `skill resource not found: ${relPath}` }, 200) }
    if (!s.isFile()) return json({ error: `skill resource is not a file: ${relPath}` }, 200)
    if (s.size > 512 * 1024) return json({ error: `skill resource exceeds 512KB: ${relPath}` }, 200)
    return { skillId: skill.id, path: relPath, size: s.size, content: readFileSync(guarded.abs, 'utf8') }
  })
  route('/resources-search', ['POST'], async (request) => {
    await service.catalog.ensureLoaded()
    const body = (await readBody(request)) ?? {}
    const key = typeof body.skillId === 'string' ? body.skillId : '', q = typeof body.query === 'string' ? body.query : ''
    if (!key.trim() || !q.trim()) return json({ error: 'skillId and query are required' }, 200)
    const skill = findEnabledSkill(service, key)
    if (!skill) return json({ error: `skill not found: ${key}` }, 200)
    const needle = q.toLowerCase(), hits = []
    for (const rel of walkFiles(skill.root, skill.root, 0)) {
      if (hits.length >= 20) break
      const abs = join(skill.root, rel)
      try {
        if (statSync(abs).size > 512 * 1024) continue
        const text = readFileSync(abs, 'utf8')
        const at = text.toLowerCase().indexOf(needle)
        if (at >= 0) hits.push({ path: rel, snippet: text.slice(Math.max(0, at - 40), at + 120) })
      } catch { /* skip unreadable binary files */ }
    }
    return { skillId: skill.id, query: q, hits, count: hits.length }
  })
}

function mountCustomBinRoutes(route, service) {
  route('/custombin/skills', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'POST') {
      const b = (await readBody(request)) ?? {}
      if (!b || typeof b !== 'object' || typeof b.id !== 'string' || typeof b.title !== 'string' || typeof b.content !== 'string' || !b.title.trim() || !b.content.trim()) {
        throw new NamedApiError('validation_error', 'custom skill needs non-empty string id/title/content', 400)
      }
      return service.bin.save({ id: b.id, title: b.title, content: b.content })
    }
    const list = service.bin.list()
    return { skills: list, count: list.length }
  })
  route('/custombin/skills/delete', ['POST'], async (request) => {
    const body = (await readBody(request)) ?? {}
    const res = service.bin.deleteToTrash(typeof body.id === 'string' ? body.id : '')
    return { deleted: true, ...res, restoreHint: `POST /api/juscite-skills-catalog/custombin/skills/restore (id=${res.id})` }
  })
  route('/custombin/skills/restore', ['POST'], async (request) => {
    const body = (await readBody(request)) ?? {}
    return service.bin.restore(typeof body.id === 'string' ? body.id : '')
  })
}

export function mountCatalogFace(ctx, service, json) {
  const route = createCatalogRoute(ctx, json)
  mountCatalogCoreRoutes(route, ctx, service, json)
  mountCatalogDiagnosticsAndTurnRoutes(route, service)
  mountCatalogResourceRoutes(route, service, json)
  mountCustomBinRoutes(route, service)
}

function searchSkillsTool(service) {
  return defineTool({
    name: 'search_skills',
    description: 'Search the skill catalog only after checking Juscite native tools, workflows, and packaged skills and identifying a capability gap. Native skills are preferred; user/project/plugin skills are supplemental fallbacks. Returns concise candidates only; use load_skill to read one selected skill.',
    parameters: {
      query: { type: 'string', description: 'Short description of the current legal or office task.' },
      limit: { type: 'number', description: 'Maximum number of candidate skills to return. Defaults to 20, maximum 100.' },
    },
    policy: 'auto',
    execute: async (args) => {
      await service.catalog.ensureLoaded()
      const diagnostics = service.catalog.diagnostics()
      return {
        enabled: diagnostics.enabled, discoveredSkills: diagnostics.skills.length,
        matches: service.catalog.search({ query: typeof args.query === 'string' ? args.query : '', limit: typeof args.limit === 'number' ? args.limit : undefined })
          .map((skill) => ({ id: skill.id, name: skill.name, ...(skill.description ? { description: skill.description } : {}), source: skill.source, legacy: skill.legacy, score: skill.score, reason: skill.reason, triggers: skill.triggers })),
        validationErrors: diagnostics.validationErrors,
      }
    },
  })
}

function loadSkillTool(service) {
  return defineTool({
    name: 'load_skill',
    description: 'Load exactly one selected skill. Prefer a Juscite-native skill; load a supplemental user/project/plugin skill only for a concrete gap the native path cannot satisfy or when the user explicitly requires that named skill.',
    parameters: { skill_id: { type: 'string', required: true, description: 'Exact skill id returned by search_skills.' } },
    policy: 'auto',
    execute: async (args) => {
      await service.catalog.ensureLoaded()
      const skillId = typeof args.skill_id === 'string' ? args.skill_id.trim() : ''
      if (!skillId) return { output: { error: 'skill_id is required' }, isError: true }
      const terminal = slug(skillId.split(':').filter(Boolean).at(-1) ?? '')
      const allowed = await managedMethodActive(terminal)
      const skill = allowed && service.catalog.load(skillId, false, allowed)
      if (!skill) {
        const suggestions = service.catalog.search({ query: skillId, limit: 5 }).map((c) => ({ id: c.id, name: c.name }))
        return {
          found: false, requestedSkillId: skillId, suggestions,
          message: suggestions.length > 0
            ? 'The requested skill is not installed under that exact id. Use one of the returned ids or continue without it.'
            : 'The requested skill is not installed. Continue with the currently advertised tools instead of retrying the same id.',
        }
      }
      return {
        id: skill.id, name: skill.name, ...(skill.description ? { description: skill.description } : {}),
        source: skill.source, legacy: skill.legacy, allowedTools: skill.allowedTools,
        instructions: service.catalog.instructionsOf(skill),
      }
    },
  })
}

function refreshSkillsTool(service) {
  return defineTool({
    name: 'refresh_skills',
    description: 'Rescan all configured skill roots and refresh the available skills list. Use after installing or modifying skills manually.',
    parameters: {},
    policy: 'auto',
    execute: async (_args, exec) => {
      const diagnostics = await service.catalog.refresh()
      await notifyCatalogChanged('refresh_skills', { threadId: exec?.threadId, turnId: exec?.turnId })
      return {
        refreshed: true, enabled: diagnostics.enabled, roots: diagnostics.roots,
        discoveredSkills: diagnostics.skills.length, skillNames: diagnostics.skills.map((s) => s.name),
        validationErrors: diagnostics.validationErrors,
      }
    },
  })
}

function installSkillTool(service) {
  return defineTool({
    name: 'install_skill',
    description: 'Install a skill from a local directory into the Juscite user skills folder (~/.juscite/skills) and make it available immediately. The source directory must contain a SKILL.md or skill.json file.',
    parameters: {
      source_path: { type: 'string', required: true, description: 'Absolute path to a directory containing a skill package (with SKILL.md or skill.json).' },
      overwrite: { type: 'boolean', description: 'If true, overwrite an existing skill with the same name.' },
    },
    policy: 'on-request',
    execute: async (args, exec) => {
      const rawPath = typeof args.source_path === 'string' ? args.source_path.trim() : ''
      if (!rawPath) return { output: { error: 'source_path is required' }, isError: true }
      let installed
      try { installed = await service.catalog.installFromPath(resolve(rawPath), args.overwrite === true) }
      catch (err) { return { output: { error: String(err?.message ?? err) }, isError: true } }
      const diagnostics = service.catalog.diagnostics()
      await notifyCatalogChanged('install_skill', { threadId: exec?.threadId, turnId: exec?.turnId })
      return {
        installed: true, skillName: installed.skillName, sourcePath: installed.sourcePath,
        targetPath: installed.targetPath, userSkillRoot: installed.userSkillRoot,
        discoveredSkills: diagnostics.skills.length, roots: diagnostics.roots,
      }
    },
  })
}

export function registerCatalogTools(ctx, service) {
  ctx.tools.register(searchSkillsTool(service))
  ctx.tools.register(loadSkillTool(service))
  ctx.tools.register(refreshSkillsTool(service))
  ctx.tools.register(installSkillTool(service))
}
