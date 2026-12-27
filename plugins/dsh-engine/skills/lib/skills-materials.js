/**
 * Private per-skill managed materials storage and HTTP routes (P01-W57 / K0086 / U0112).
 */
import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { nowIso, str } from './constants.js'
import { MAX_FILE_BYTES, SKILLS_DIR, ensureDir, sha256, validateName } from './skills-package.js'

const MATERIAL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

function normalizeMaterialName(rawName) {
  const name = String(rawName ?? '').split(/[\\/]/).pop().trim()
  if (name === '' || name === '.' || name === '..') throw new Error('材料名不能为空')
  if (name.length > 200) throw new Error('材料名不能超过 200 个字符')
  if (/[<>:"|?*\u0000-\u001F]/.test(name) || /[. ]$/.test(name)) throw new Error('材料名含系统不支持的字符')
  return name
}

function validateMaterialId(materialId) {
  const id = str(materialId)
  if (!MATERIAL_ID_PATTERN.test(id)) throw new Error(`材料 ID 不合法：${id}（≤64 位字母、数字、连字符、下划线）`)
  return id
}

export function listSkillMaterials(materialsRoot, skillId) {
  const dir = join(materialsRoot, skillId)
  if (!existsSync(dir)) return []
  const materials = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    try {
      const meta = JSON.parse(readFileSync(join(dir, entry.name, 'material.json'), 'utf8'))
      let derivedCount = 0
      try { derivedCount = readdirSync(join(dir, entry.name, 'derived')).length } catch { /* no derived dir */ }
      materials.push({
        id: str(meta.id) || entry.name, name: str(meta.name), sizeBytes: Number(meta.sizeBytes) || 0,
        sha256: str(meta.sha256), createdAt: str(meta.createdAt), derivedCount,
      })
    } catch { /* skip corrupt record */ }
  }
  return materials.sort((left, right) => left.createdAt.localeCompare(right.createdAt))
}

export function saveSkillMaterial(materialsRoot, skillId, input) {
  validateName(skillId)
  const name = normalizeMaterialName(input?.name)
  const id = str(input?.id) !== '' ? validateMaterialId(input.id) : `mat-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`
  const target = join(materialsRoot, skillId, id)
  if (existsSync(target)) throw new Error(`材料 ID 已存在：${skillId}/${id}（同一技能内材料 ID 唯一）`)
  if (existsSync(materialsRoot)) {
    for (const other of readdirSync(materialsRoot, { withFileTypes: true })) {
      if (other.isDirectory() && other.name !== skillId && existsSync(join(materialsRoot, other.name, id))) {
        throw new Error(`材料 ID 已归属其他技能：${other.name}/${id}（同一材料 ID 不可跨技能）`)
      }
    }
  }
  const data = Buffer.from(str(input?.dataBase64), 'base64')
  if (data.length === 0) throw new Error('托管材料不能为空')
  if (data.length > MAX_FILE_BYTES) throw new Error(`托管材料过大：${name}（上限 20MB）`)
  ensureDir(target)
  ensureDir(join(target, 'derived'))
  writeFileSync(join(target, 'original'), data)
  const meta = { id, name, sizeBytes: data.length, sha256: sha256(data), createdAt: nowIso() }
  writeFileSync(join(target, 'material.json'), `${JSON.stringify(meta, null, 2)}\n`, 'utf8')
  return meta
}

export function readSkillMaterial(materialsRoot, skillId, materialId) {
  validateName(skillId)
  const id = validateMaterialId(materialId)
  const target = join(materialsRoot, skillId, id)
  if (!existsSync(target)) throw new Error(`托管材料不存在：${skillId}/${id}`)
  const meta = JSON.parse(readFileSync(join(target, 'material.json'), 'utf8'))
  const data = readFileSync(join(target, 'original'))
  return { meta: { id, name: str(meta.name), sizeBytes: data.length, sha256: str(meta.sha256), createdAt: str(meta.createdAt) }, data }
}

export function removeSkillMaterial(materialsRoot, skillId, materialId) {
  validateName(skillId)
  const id = validateMaterialId(materialId)
  const target = join(materialsRoot, skillId, id)
  if (!existsSync(target)) throw new Error(`托管材料不存在：${skillId}/${id}`)
  let derivedCleared = 0
  try { derivedCleared = readdirSync(join(target, 'derived')).length } catch { /* no derived dir */ }
  rmSync(target, { recursive: true, force: true })
  return { skill: skillId, id, derivedCleared }
}

export function mountMaterialsRoutes({ apiRoute, json, materialsRoot }) {
  const requireInstalledSkill = (skillId) => {
    validateName(skillId)
    if (!existsSync(join(SKILLS_DIR, skillId))) throw new Error(`技能未安装：${skillId}`)
    return skillId
  }
  apiRoute('/materials', ['GET', 'POST'], async (request) => {
    if (request.method === 'GET') {
      const skillId = requireInstalledSkill(str(new URL(request.url).searchParams.get('skill')))
      return json({ ok: true, skill: skillId, materials: listSkillMaterials(materialsRoot, skillId) })
    }
    const body = (await request.json()) ?? {}
    const skillId = requireInstalledSkill(str(body.skill))
    return json({ ok: true, material: saveSkillMaterial(materialsRoot, skillId, body) })
  })
  apiRoute('/materials/download', ['GET', 'HEAD'], async (request) => {
    const params = new URL(request.url).searchParams
    const skillId = requireInstalledSkill(str(params.get('skill')))
    const { meta, data } = readSkillMaterial(materialsRoot, skillId, str(params.get('id')))
    if (params.get('format') === 'base64') return json({ ok: true, material: meta, dataBase64: data.toString('base64') })
    return new Response(data, {
      headers: {
        'content-type': 'application/octet-stream',
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(meta.name)}`,
        'x-juscite-material-sha256': meta.sha256,
      },
    })
  })
  apiRoute('/materials/remove', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    const skillId = requireInstalledSkill(str(body.skill))
    return json({ ok: true, removed: removeSkillMaterial(materialsRoot, skillId, body.id) })
  })
}
