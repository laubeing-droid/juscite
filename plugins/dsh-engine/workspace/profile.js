/** #138: the workspace plugin owns one professional profile; no credential fields. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, dirname } from 'node:path'
import { randomUUID } from 'node:crypto'

export const PROFILE_ROLES = ['执业律师', '实习律师', '法律工作者', '法务', '其他']
export const PROFILE_FIELDS = ['name', 'role', 'firm', 'license', 'phone', 'city', 'jurisdiction', 'timeEffectiveness', 'email', 'wechat']
export function profilePath(dataDir = process.env.JUSCITE_DATA_DIR) {
  if (!dataDir || !isAbsolute(dataDir)) throw new Error('profile_data_root_missing: 未取得工作台数据根')
  return join(dataDir, 'modules', 'juscite.profile.json')
}
export function readProfessionalProfile(dataDir) {
  const path = profilePath(dataDir)
  const saved = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {}
  const profile = Object.fromEntries(PROFILE_FIELDS.map(key => [key, typeof saved[key] === 'string' ? saved[key] : '']))
  if (!profile.role) profile.role = PROFILE_ROLES[0]
  return { profile, customize:saved.customize||{}, review:saved.review||{}, avatar: typeof saved.avatar === 'string' ? saved.avatar : null,
    complete: ['name', 'role', 'firm', 'license'].every(key => profile[key].trim()),
    contexts: { sidebar: 'primary', documentSignature: 'primary', template: 'primary' } }
}
/* P13-W16 头像（K0139）：取竞品原 parseProfileImageDataUrl 同约束（PNG/JPEG/WebP、
   ≤512KiB）本地重写；伪 MIME/超限具名拒，不落盘（原子写在前置校验后）。 */
const PROFILE_AVATAR_PATTERN = /^data:image\/(png|jpeg|webp);base64,/
function parseProfileImageDataUrl(value) {
  if (typeof value !== 'string' || !PROFILE_AVATAR_PATTERN.test(value)) throw new Error('头像须为 512KiB 内的 PNG/JPEG/WebP')
  const bytes = Buffer.from(value.slice(value.indexOf(',') + 1), 'base64')
  if (bytes.length === 0 || bytes.length > 524288) throw new Error('头像须为 512KiB 内的 PNG/JPEG/WebP')
  return value
}
export function saveProfessionalProfile(input, dataDir) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('资料须为对象')
  const path=profilePath(dataDir)
  const saved=existsSync(path)?JSON.parse(readFileSync(path,'utf8')):{}
  const profile = {},changes=[],customize=saved.customize||{},review=saved.review||{}
  if(input.customize){
    for(const field of ['preferences','playbook']){
      if(!Object.hasOwn(input.customize,field))continue
      const from=customize[field]??'',to=input.customize[field]
      if(typeof to!=='string')throw new Error(field+' 须为文本')
      if(from===to)continue
      customize[field]=to
      review[field]={source:'customize',reviewed:false}
      changes.push({field,from,to,...review[field]})
    }
    input={...readProfessionalProfile(dataDir).profile,...input}
  }
  for (const key of PROFILE_FIELDS) {
    if (['jurisdiction', 'timeEffectiveness'].includes(key) && input[key] === undefined) {
      profile[key] = saved[key] || 'unknown'
      continue
    }
    if (typeof input[key] !== 'string') throw new Error(`资料字段 ${key} 须为文本`)
    profile[key] = input[key].trim()
  }
  if (!PROFILE_ROLES.includes(profile.role)) throw new Error('身份不在可选清单内')
  if (input.avatar !== undefined && input.avatar !== null) profile.avatar = parseProfileImageDataUrl(input.avatar)
  if(input.avatar===undefined&&saved.avatar)profile.avatar=saved.avatar
  mkdirSync(dirname(path), { recursive: true })
  const temp = path + '.' + randomUUID() + '.tmp'
  writeFileSync(temp, JSON.stringify({ ...saved,...profile,avatar:profile.avatar??null,customize,review, updatedAt: new Date().toISOString() }), { mode: 0o600 })
  renameSync(temp, path)
  return {...readProfessionalProfile(dataDir),changes}
}
/* P13-W16 旧画像导入（K0245）：纯预览函数（不落盘）——只填 current 空白字段，
   已填字段计入 skipped；不在 PROFILE_FIELDS 的键计入 unrecognized；占位值过滤不并入。 */
const LEGACY_PROFILE_PLACEHOLDERS = new Set(['未知', '未设置', '未填写', '待补充', '暂无', '无', 'N/A', 'n/a', 'null', 'undefined', '-'])
export function importLegacyProfile(saved, current) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error('旧画像须为对象')
  const merged = { ...current }
  const skipped = [], unrecognized = []
  for (const [key, value] of Object.entries(saved)) {
    if (!PROFILE_FIELDS.includes(key)) { unrecognized.push(key); continue }
    if (typeof current[key] === 'string' && current[key].trim()) { skipped.push(key); continue }
    if (typeof value !== 'string' || !value.trim() || LEGACY_PROFILE_PLACEHOLDERS.has(value.trim())) continue
    merged[key] = value.trim()
  }
  return { merged, skipped, unrecognized }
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
