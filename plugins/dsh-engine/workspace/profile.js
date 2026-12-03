/** #138: the workspace plugin owns one professional profile; no credential fields. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, dirname } from 'node:path'
import { randomUUID } from 'node:crypto'

export const PROFILE_ROLES = ['执业律师', '实习律师', '法律工作者', '法务', '其他']
export const PROFILE_FIELDS = ['name', 'role', 'firm', 'license', 'phone', 'city', 'email', 'wechat']
export function profilePath(dataDir = process.env.JUSCITE_DATA_DIR) {
  if (!dataDir || !isAbsolute(dataDir)) throw new Error('profile_data_root_missing: 未取得工作台数据根')
  return join(dataDir, 'modules', 'juscite.profile.json')
}
export function readProfessionalProfile(dataDir) {
  const path = profilePath(dataDir)
  const saved = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
  const profile = Object.fromEntries(PROFILE_FIELDS.map(key => [key, typeof saved[key] === 'string' ? saved[key] : '']))
  if (!profile.role) profile.role = PROFILE_ROLES[0]
  return { profile, complete: ['name', 'role', 'firm', 'license'].every(key => profile[key].trim()),
    contexts: { sidebar: 'primary', documentSignature: 'primary', template: 'primary' } }
}
export function saveProfessionalProfile(input, dataDir) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('资料须为对象')
  const profile = {}
  for (const key of PROFILE_FIELDS) {
    if (typeof input[key] !== 'string') throw new Error(`资料字段 ${key} 须为文本`)
    profile[key] = input[key].trim()
  }
  if (!PROFILE_ROLES.includes(profile.role)) throw new Error('身份不在可选清单内')
  const path = profilePath(dataDir)
  mkdirSync(dirname(path), { recursive: true })
  const temp = path + '.' + randomUUID() + '.tmp'
  writeFileSync(temp, JSON.stringify({ ...profile, updatedAt: new Date().toISOString() }), { mode: 0o600 })
  renameSync(temp, path)
  return readProfessionalProfile(dataDir)
}
export function mountProfileRoutes(ctx) {
  ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-workspace/profile', methods: ['GET', 'HEAD', 'POST'], requestBody: 'buffered',
    async fetch(request) {
      try {
        const value = request.method === 'POST' ? saveProfessionalProfile(await request.json()) : readProfessionalProfile()
        return Response.json({ ok: true, ...value, roles: PROFILE_ROLES })
      } catch (error) {
        return Response.json({ ok: false, code: 'invalid_request', message: error.message }, { status: 400 })
      }
    },
  }))
}
