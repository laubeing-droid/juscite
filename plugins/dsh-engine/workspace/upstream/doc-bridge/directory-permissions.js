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
    this.writes = new Map()
    this.directory = join(dataDir, 'authorization')
    this.file = join(this.directory, 'directories.json')
    this.grants = existsSync(this.file) ? JSON.parse(readFileSync(this.file, 'utf8')) : []
    if (!Array.isArray(this.grants)) throw new Error('目录授权记录不可读')
  }

  save(rows) {
    mkdirSync(this.directory, { recursive: true })
    const temp = this.file + '.' + randomUUID() + '.tmp'
    try {
      writeFileSync(temp, JSON.stringify(rows.map(row=>({...row,access:'read'}))), { flag: 'wx', flush: true })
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

  clearWrites() {
    for (const grant of this.grants) grant.access='read'
    this.writes.clear()
  }

  authorize(scope, root, input, access='read', signal) {
    const dir = this.resolve(root, input)
    if (!['read','write'].includes(access)) throw Error('目录授权类型无效')
    if (access==='write' && (!signal || signal.aborted)) throw Error('写授权需要活动回合')
    let grant=this.find(scope,dir.path)
    if (grant) validateSandboxDirectory(grant)
    else {
      grant={ ...dir, ...scope, tool:'workspace_authorize_directory', id:randomUUID(), authorizedAt:new Date().toISOString() }
      this.save([...this.grants,grant])
    }
    grant.access=access
    this.writes.delete(grant.id)
    if (access==='write') {
      this.writes.set(grant.id,signal)
      signal.addEventListener('abort',()=>{
        if (this.writes.get(grant.id)===signal) {
          this.writes.delete(grant.id)
          grant.access='read'
        }
      },{once:true})
    }
    return grant
  }

  require(scope, root, input, signal) {
    const dir = this.resolve(root, input)
    const grant = this.find(scope, dir.path)
    if (!grant) throw new Error('目录未经本回合授权：' + dir.path)
    validateSandboxDirectory(grant)
    if (grant.access==='write' && (!signal||signal.aborted||this.writes.get(grant.id)!==signal)) throw Error('写授权已失效')
    return grant
  }

  revoke(id) {
    if (!this.grants.some(g => g.id === id)) return false
    this.writes.delete(id)
    this.save(this.grants.filter(g => g.id !== id))
    return true
  }
}
