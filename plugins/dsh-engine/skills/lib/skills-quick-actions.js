/**
 * Quick actions CRUD storage and HTTP routes (P02-W56 / A0630).
 */
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { nowIso, str, writeFileSwap } from './constants.js'

const QUICK_ACTION_SURFACES = new Set(['app', 'word'])
const MAX_ACTION_ORDER = 2147483647

function readQuickActions(file) {
  if (!existsSync(file)) return { version: 1, actions: [] }
  const value = JSON.parse(readFileSync(file, 'utf8'))
  if (value === null || typeof value !== 'object' || Array.isArray(value)
    || value.version !== 1 || !Array.isArray(value.actions)
    || value.actions.some((action) => action === null || typeof action !== 'object')) {
    throw new Error('快捷动作设置不可用，请从有效备份恢复')
  }
  return value
}

const writeQuickActions = (file, value) => writeFileSwap(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
const newQuickActionId = () => `qa-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`

function quickActionSurface(value, fallback = 'app') {
  const surface = value === undefined ? fallback : value
  if (!QUICK_ACTION_SURFACES.has(surface)) throw new Error(`surface 必须是 app 或 word，得到 ${JSON.stringify(surface)}`)
  return surface
}

function quickActionOrder(value, fallback = 0) {
  if (value === undefined) return fallback
  if (!Number.isInteger(value) || value < 0 || value > MAX_ACTION_ORDER) {
    throw new Error(`order 必须是 0 到 ${MAX_ACTION_ORDER} 的整数，得到 ${JSON.stringify(value)}`)
  }
  return value
}

export async function createQuickAction(file, catalog, body) {
  await catalog.ensureLoaded()
  const skillId = str(body?.skillId)
  if (skillId === '') throw new Error('请提供要绑定的技能 ID（skillId）')
  let skill = catalog.load(skillId)
  if (!skill) { await catalog.refresh(); skill = catalog.load(skillId) }
  if (!skill) throw new Error(`技能未安装或已停用：${skillId}`)
  const surface = quickActionSurface(body?.surface), order = quickActionOrder(body?.order)
  const title = typeof body?.title === 'string' && body.title.trim() !== '' ? body.title.trim() : skill.name
  const now = nowIso()
  const action = {
    id: newQuickActionId(), skillId: skill.id, title,
    prompt: typeof body?.prompt === 'string' ? body.prompt : '',
    needsMaterial: body?.needsMaterial === true, enabled: body?.enabled !== false,
    order, surface, createdAt: now, updatedAt: now,
  }
  const store = readQuickActions(file)
  store.actions.push(action)
  writeQuickActions(file, store)
  return { ...action, skill: { id: skill.id, title: skill.name } }
}

export async function updateQuickAction(file, catalog, id, body) {
  await catalog.ensureLoaded()
  const store = readQuickActions(file)
  const action = store.actions.find((item) => item.id === id)
  if (!action) throw new Error(`快捷动作不存在：${id}`)
  if (body?.title !== undefined) {
    const title = typeof body.title === 'string' ? body.title.trim() : ''
    if (title === '') throw new Error('标题不能为空')
    action.title = title
  }
  if (typeof body?.prompt === 'string') action.prompt = body.prompt
  if (typeof body?.needsMaterial === 'boolean') action.needsMaterial = body.needsMaterial
  if (typeof body?.enabled === 'boolean') action.enabled = body.enabled
  if (body?.surface !== undefined) action.surface = quickActionSurface(body.surface, action.surface)
  if (body?.order !== undefined) action.order = quickActionOrder(body.order)
  if (body?.skillId !== undefined) {
    const skillId = str(body.skillId)
    if (skillId === '') throw new Error('请提供要绑定的技能 ID（skillId）')
    const skill = catalog.load(skillId)
    if (!skill) throw new Error(`技能未安装或已停用：${skillId}`)
    action.skillId = skill.id
  }
  const bound = catalog.load(action.skillId)
  if (!bound) throw new Error(`快捷动作绑定的技能已卸载或停用：${action.skillId}（具名失效，不绕过重新注入）`)
  action.updatedAt = nowIso()
  writeQuickActions(file, store)
  return { ...action, skill: { id: bound.id, title: bound.name } }
}

export function deleteQuickAction(file, id) {
  const store = readQuickActions(file)
  const index = store.actions.findIndex((item) => item.id === id)
  if (index === -1) throw new Error(`快捷动作不存在：${id}`)
  store.actions.splice(index, 1)
  writeQuickActions(file, store)
  return { id }
}

export async function listQuickActions(file, catalog, surface) {
  await catalog.ensureLoaded()
  const checked = quickActionSurface(surface === '' ? undefined : surface)
  const rows = readQuickActions(file).actions
    .filter((action) => action.surface === checked)
    .sort((left, right) => left.order - right.order || left.createdAt.localeCompare(right.createdAt))
  const hydrated = []
  for (const action of rows) {
    const skill = catalog.load(action.skillId)
    if (skill) hydrated.push({ ...action, skill: { id: skill.id, title: skill.name } })
  }
  return { ok: true, surface: checked, actions: hydrated, hidden: rows.length - hydrated.length }
}

export function mountQuickActionsRoutes({ apiRoute, json, quickActionsFile, catalog }) {
  apiRoute('/quick-actions', ['GET', 'HEAD', 'POST'], async (request) => {
    if (request.method === 'GET' || request.method === 'HEAD') {
      return json(await listQuickActions(quickActionsFile, catalog, str(new URL(request.url).searchParams.get('surface'))))
    }
    const body = (await request.json()) ?? {}
    return json({ ok: true, action: await createQuickAction(quickActionsFile, catalog, body) })
  })
  apiRoute('/quick-actions/update', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const id = str(body.id)
    if (id === '') throw new Error('请提供快捷动作 ID（id）')
    return json({ ok: true, action: await updateQuickAction(quickActionsFile, catalog, id, body) })
  })
  apiRoute('/quick-actions/delete', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const id = str(body.id)
    if (id === '') throw new Error('请提供快捷动作 ID（id）')
    return json({ ok: true, deleted: deleteQuickAction(quickActionsFile, id) })
  })
}
