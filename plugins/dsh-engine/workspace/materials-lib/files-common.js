import { createRequire } from 'node:module'
import { join } from 'node:path'
import { lstatSync, readFileSync } from 'node:fs'

const require = createRequire(import.meta.url)
export const pathnorm = require('../upstream/workspace-sync/pathnorm.js')
export const localfs = require('../upstream/workspace-sync/localfs.js')

export const MAX_SUFFIX_ATTEMPTS = 20

export function wsError(code, message, status = 422, extra = {}) {
  return Object.assign(new Error(message), { code, workspaceStatus: status, ...extra })
}

export function normKey(rel) {
  return pathnorm.nfc(String(rel).replace(/\\/g, '/').replace(/^\.\//, '')).toLowerCase()
}

export function absOf(root, rel) {
  return join(root, String(rel).split('/').join('\\'))
}

export function pathExists(abs) {
  try { lstatSync(abs); return true } catch { return false }
}

export function suffixName(rel, n) {
  const slash = rel.lastIndexOf('/'), dir = slash >= 0 ? rel.slice(0, slash + 1) : '', name = rel.slice(slash + 1)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? `${dir}${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${dir}${name} (${n})`
}

export function skipCode(why) {
  const text = String(why ?? '')
  if (/EBUSY|EPERM|EACCES|busy|正在使用/.test(text)) return 'file_occupied'
  if (/目标已经存在|目标已存在|同名的文件/.test(text)) return 'file_target_conflict'
  if (/符号链接|快捷方式|软链/.test(text)) return 'symlink_skipped'
  if (/跨卷|不同的磁盘/.test(text)) return 'cross_volume'
  if (/inode|报不出/.test(text)) return 'inode_unreliable'
  if (/自己里面|一层层复制自己/.test(text)) return 'self_copy'
  if (text.includes('源路径不存在')) return 'source_missing'
  if (/同一条路径|同一个文件|同一对象/.test(text)) return 'same_object'
  return 'plan_rejected'
}

export function enrichList(list) {
  return (list ?? []).map((row) => ({ ...row, code: row.code ?? skipCode(row.why) }))
}

export function normalizeRelForLibrary(rel) {
  try { return pathnorm.normRelpath(rel, pathnorm.MODE_EXISTING) }
  catch { return String(rel ?? '').replace(/\\/g, '/').replace(/^\.\//, '') }
}

export function collectOriginalSet(caseId, materialJobs, materialManifestDir) {
  const set = new Set()
  try {
    const { jobs = [] } = materialJobs?.list?.(caseId) ?? {}
    for (const job of jobs) {
      for (const item of job.items ?? []) {
        if (typeof item.path === 'string' && item.path.trim()) set.add(normKey(item.path))
      }
    }
  } catch { /* empty */ }
  if (materialManifestDir) {
    try {
      const p = join(materialManifestDir, Buffer.from(String(caseId), 'utf8').toString('hex') + '.json')
      const manifest = JSON.parse(readFileSync(p, 'utf8'))
      for (const row of Object.values(manifest.materials ?? {})) {
        if (typeof row?.path === 'string' && row.path.trim()) set.add(normKey(row.path))
      }
    } catch { /* no manifest */ }
  }
  return set
}

export function touchedByOriginal(set, rel) {
  const k = normKey(rel)
  for (const o of set) if (o === k || o.startsWith(k + '/')) return true
  return false
}

export function makeDiff(before, after, rel) {
  const a = before.split(/\r?\n/), b = after.split(/\r?\n/)
  let p = 0, s = 0
  while (p < a.length && p < b.length && a[p] === b[p]) p++
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++
  const lines = ['--- a/' + rel, '+++ b/' + rel, `@@ -${p + 1},${a.length - p - s} +${p + 1},${b.length - p - s} @@`]
  for (let i = p; i < a.length - s; i++) lines.push('-' + a[i])
  for (let i = p; i < b.length - s; i++) lines.push('+' + b[i])
  return { text: lines.join('\n'), added: b.length - p - s, removed: a.length - p - s }
}
