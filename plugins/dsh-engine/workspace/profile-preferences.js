/* P04-W52（C004）：显示偏好——界面昵称与合同审查人名两字段独立读写清空。
   沿 workspace/profile.js 的单机配置档形态（profilePath 校验 + 原子写 +
   字段过滤）独立存文件 juscite.profile.preferences.json，避免被 profile.js
   的严格字段保存覆盖；昵称只进本插件界面显示，不作为审查人兜底，不进模型 prompt。 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, dirname } from 'node:path'
import { randomUUID } from 'node:crypto'

const PREFERENCE_FIELDS = ['nickname', 'contractReviewerName']
const CONTROL_CHARS = /[\x00-\x1f]/

export function preferencesPath(dataDir = process.env.JUSCITE_DATA_DIR) {
  if (!dataDir || !isAbsolute(dataDir)) throw new Error('preferences_data_root_missing: 未取得工作台数据根')
  return join(dataDir, 'modules', 'juscite.profile.preferences.json')
}

export function readPreferences(dataDir) {
  const path = preferencesPath(dataDir)
  const saved = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
  return Object.fromEntries(PREFERENCE_FIELDS.map(key => [key, typeof saved[key] === 'string' ? saved[key] : '']))
}

export function savePreferences(input, dataDir) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('显示偏好须为对象')
  const saved = readPreferences(dataDir)
  for (const key of PREFERENCE_FIELDS) {
    if (input[key] === undefined) continue
    if (typeof input[key] !== 'string') throw new Error(`显示偏好字段 ${key} 须为文本`)
    const value = input[key].trim()
    if (value.length > 60) throw new Error(`显示偏好字段 ${key} 不超过60字符`)
    if (CONTROL_CHARS.test(value)) throw new Error(`显示偏好字段 ${key} 不能包含控制字符`)
    saved[key] = value
  }
  const path = preferencesPath(dataDir)
  mkdirSync(dirname(path), { recursive: true })
  const temp = path + '.' + randomUUID() + '.tmp'
  writeFileSync(temp, JSON.stringify({ ...saved, updatedAt: new Date().toISOString() }), { mode: 0o600 })
  renameSync(temp, path)
  return readPreferences(dataDir)
}

export function mountProfilePreferences(ctx) {
  ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-workspace/profile-preferences', methods: ['GET', 'HEAD', 'POST'], requestBody: 'buffered',
    async fetch(request) {
      try {
        const value = request.method === 'POST' ? savePreferences(await request.json()) : readPreferences()
        return Response.json({ ok: true, ...value })
      } catch (error) {
        return Response.json({ ok: false, code: 'invalid_request', message: error.message }, { status: 400 })
      }
    },
  }))
}
