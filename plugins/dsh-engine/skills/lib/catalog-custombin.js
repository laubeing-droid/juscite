/**
 * M13 custom skill bin with disk-backed trash and restore.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { NamedApiError, assertSafeSkillId } from './catalog-core.js'

export class SkillsCustomBin {
  constructor(customRoot, trashRoot) {
    this.customRoot = customRoot
    this.trashRoot = trashRoot
    mkdirSync(customRoot, { recursive: true })
    mkdirSync(trashRoot, { recursive: true })
  }

  save(input) {
    const id = assertSafeSkillId(input.id)
    const dir = join(this.customRoot, id)
    if (existsSync(dir)) throw new NamedApiError('conflict', `custom skill already exists: ${id}`, 409)
    mkdirSync(dir, { recursive: true })
    const meta = { id, title: input.title, createdAt: Date.now() }
    writeFileSync(join(dir, 'SKILL.md'), input.content, 'utf8')
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(meta, null, 2), 'utf8')
    return meta
  }

  list() {
    const out = []
    for (const entry of readdirSync(this.customRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const mf = join(this.customRoot, entry.name, 'manifest.json')
      if (!existsSync(mf)) continue
      try {
        const doc = JSON.parse(readFileSync(mf, 'utf8'))
        out.push({ id: doc.id, title: doc.title, createdAt: doc.createdAt })
      } catch {
        out.push({ id: entry.name, title: '<unparseable manifest>', createdAt: 0 })
      }
    }
    return out.sort((a, b) => a.createdAt - b.createdAt)
  }

  deleteToTrash(id) {
    assertSafeSkillId(id)
    const dir = join(this.customRoot, id)
    if (!existsSync(dir)) throw new NamedApiError('not_found', `custom skill not found: ${id}`, 404)
    const trashEntry = `${id}.${Date.now()}`
    renameSync(dir, join(this.trashRoot, trashEntry))
    return { id, trashEntry }
  }

  restore(id) {
    assertSafeSkillId(id)
    const dir = join(this.customRoot, id)
    if (existsSync(dir)) throw new NamedApiError('conflict', `custom skill already exists in custom root: ${id}`, 409)
    const candidates = readdirSync(this.trashRoot).filter((n) => n === id || n.startsWith(`${id}.`))
    if (candidates.length === 0) throw new NamedApiError('not_found', `custom skill not found in trash: ${id}`, 404)
    if (candidates.length > 1) throw new NamedApiError('conflict', `ambiguous trash entries for ${id}: ${candidates.join(', ')}`, 409)
    renameSync(join(this.trashRoot, candidates[0]), dir)
    const mf = join(dir, 'manifest.json')
    return existsSync(mf) ? JSON.parse(readFileSync(mf, 'utf8')) : { id, title: '<no manifest>', createdAt: 0 }
  }

  trashList() {
    return readdirSync(this.trashRoot).sort()
  }
}
