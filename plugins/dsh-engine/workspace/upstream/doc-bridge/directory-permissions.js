import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'

export const BUDDY_PERMISSION_MODES = ['read_only', 'manual_approval', 'policy_approval', 'full_access']
export const BUDDY_DEFAULT_PERMISSION_MODE = 'policy_approval'

export function inspectSandboxPath(path) {
  const canonical = realpathSync.native(path)
  const stat = statSync(canonical, { bigint: true })
  if (!stat.isDirectory()) throw new Error('需要目录：' + path)
  return { path: canonical, device: String(stat.dev), inode: String(stat.ino), access: 'read' }
}

export function validateSandboxDirectory(grant) {
  const actual = inspectSandboxPath(grant.path)
  if (actual.path !== grant.path || actual.device !== grant.device || actual.inode !== grant.inode)
    throw new Error('授权目录已替换，请重新授权：' + grant.path)
}

function within(root, target) {
  const delta = relative(root, target)
  return !isAbsolute(delta) && delta !== '..' && !delta.startsWith('..' + sep)
}

export class SandboxDirectoryPermissions {
  constructor(dataDir) {
    this.directory = join(dataDir, 'authorization')
    this.file = join(this.directory, 'directories.json')
    this.grants = existsSync(this.file) ? JSON.parse(readFileSync(this.file, 'utf8')) : []
    if (!Array.isArray(this.grants)) throw new Error('目录授权记录不可读')
  }

  save(rows) {
    mkdirSync(this.directory, { recursive: true })
    const temp = this.file + '.' + randomUUID() + '.tmp'
    try {
      writeFileSync(temp, JSON.stringify(rows), { flag: 'wx', flush: true })
      renameSync(temp, this.file)
      this.grants = rows
    } finally {
      rmSync(temp, { force: true })
    }
  }

  resolve(root, input) {
    if (typeof input !== 'string' || !input.trim() || input.includes('\0')) throw new Error('需要明确的目录')
    const canonical = realpathSync.native(root)
    const target = resolve(canonical, input)
    if (!within(canonical, target)) throw new Error('目录越界：' + input)
    const path = inspectSandboxPath(target)
    if (!within(canonical, path.path)) throw new Error('目录链接越界：' + input)
    return path
  }

  find(scope, path) {
    return this.grants.find(g => g.caseId === scope.caseId && g.threadId === scope.threadId &&
      g.turnId === scope.turnId && g.path === path)
  }

  authorize(scope, root, input) {
    const dir = this.resolve(root, input)
    const existing = this.find(scope, dir.path)
    if (existing) {
      validateSandboxDirectory(existing)
      return existing
    }
    const grant = { ...dir, ...scope, tool: 'workspace_authorize_directory', id: randomUUID(), authorizedAt: new Date().toISOString() }
    this.save([...this.grants, grant])
    return grant
  }

  require(scope, root, input) {
    const dir = this.resolve(root, input)
    const grant = this.find(scope, dir.path)
    if (!grant) throw new Error('目录未经本回合授权：' + dir.path)
    validateSandboxDirectory(grant)
    return grant
  }

  revoke(id) {
    if (!this.grants.some(g => g.id === id)) return false
    this.save(this.grants.filter(g => g.id !== id))
    return true
  }
}
