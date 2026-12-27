import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, realpathSync, lstatSync, copyFileSync } from 'node:fs'
import { join, resolve, isAbsolute, relative, sep, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { officeRuntime } from './intake-document.js'

const runner = fileURLToPath(new URL('./code/code_kernel.py', import.meta.url))
const cap = 65536

// Python joins its own kill-on-close Job before consuming any submitted input.
// A cell is never replayed after a lost transport or an unconfirmed shutdown.
class SessionKernel {
  constructor(directory, python) {
    this.directory = directory
    this.token = randomUUID()
    this.buffer = Buffer.alloc(0)
    const env = { HERMES_KERNEL_SENTINEL: this.token, TEMP: directory, TMP: directory, HOME: directory }
    if (process.platform === 'win32') Object.assign(env, { SystemRoot: process.env.SystemRoot, WINDIR: process.env.SystemRoot, USERPROFILE: directory })
    this.child = spawn(python, ['-I', '-B', '-u', '-X', 'utf8', runner], {
      cwd: directory, env, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'],
    })
    this.done = new Promise(resolve => this.child.once('close', code => {
      this.dead = true
      this.pending?.reject(Error('本地内核已退出，变量已丢失。退出码 ' + code))
      resolve()
    }))
    this.child.on('error', error => this.pending?.reject(error))
    this.child.stdin.on('error', error => this.pending?.reject(error))
    this.child.stderr.on('data', chunk => this.raw(chunk))
    this.child.stdout.on('data', chunk => {
      try { this.frame(chunk) } catch (error) { this.pending?.reject(error) }
    })
  }

  raw(chunk) {
    if (!this.pending) return
    this.pending.raw = Buffer.concat([this.pending.raw, chunk]).subarray(0, cap)
    if (this.pending.raw.length === cap) this.pending.clipped = true
  }

  frame(chunk) {
    const pending = this.pending
    if (!pending) return
    this.buffer = Buffer.concat([this.buffer, chunk])
    const prefix = Buffer.from('\n' + this.token + ' ')
    const start = this.buffer.indexOf(prefix)
    if (start < 0) {
      const cut = Math.max(0, this.buffer.length - prefix.length)
      this.raw(this.buffer.subarray(0, cut))
      this.buffer = this.buffer.subarray(cut)
      return
    }
    const offset = start + prefix.length
    const end = this.buffer.indexOf(10, offset)
    if (end < 0 && this.buffer.length - offset < 9) return
    const size = Number(this.buffer.toString('ascii', offset, end))
    if (end < 0 || !Number.isSafeInteger(size) || size < 1 || size > 3_000_000) throw Error('计算结果帧无效')
    if (this.buffer.length < end + 1 + size) return
    this.raw(this.buffer.subarray(0, start))
    const result = JSON.parse(this.buffer.toString('utf8', end + 1, end + 1 + size))
    this.buffer = Buffer.alloc(0)
    if (result.id !== pending.id) throw Error('计算回执与本次操作不符')
    result.stdout = pending.raw.toString() + result.stdout
    for (const key of ['stdout', 'stderr', 'traceback']) {
      if (result[key].length > cap || (key === 'stdout' && pending.clipped)) result[key + '_clipped'] = true
      result[key] = result[key].slice(0, cap)
    }
    pending.resolve(result)
  }

  async run(id, code, signal) {
    clearTimeout(this.idle)
    signal.throwIfAborted()
    const pending = this.pending = { ...Promise.withResolvers(), id, raw: Buffer.alloc(0) }
    const cancel = () => pending.reject(signal.reason)
    signal.addEventListener('abort', cancel, { once: true })
    try {
      this.child.stdin.write(JSON.stringify({ id, code }) + '\n')
      return await pending.promise
    } finally {
      signal.removeEventListener('abort', cancel)
      this.pending = null
    }
  }

  async close() {
    clearTimeout(this.idle)
    if (!this.dead && this.child.pid) {
      if (process.platform === 'win32') this.child.kill()
      else { try { process.kill(-this.child.pid, 'SIGKILL') } catch (error) { if (error.code !== 'ESRCH') throw error } }
    }
    await this.done
  }
}

// A transport, if already authorized by the host, owns the POSIX kernel and its
// cells directory. Neither the endpoint nor a credential is a tool argument.
async function remoteCell(thread, args, exec, transport) {
  if (!transport) return { status: 'remote_not_configured', submitted: false }
  const signal = AbortSignal.any([exec.signal, AbortSignal.timeout(args.timeoutMs ?? 30000)])
  const id = args.resultId || randomUUID()
  if (!/^[0-9a-f-]{36}$/.test(id)) throw Error('无效的远程回执编号')
  mkdirSync(thread, { recursive: true })
  const ledger = join(thread, 'remote-' + id + '.json')
  const receipt = 'cell_res_' + id + '.json'
  let submitted = false
  try {
    if (args.resultId) {
      const prior = JSON.parse(readFileSync(ledger, 'utf8'))
      if (prior.result) return prior.result
      submitted = true
    } else {
      await transport.ready(exec.threadId, signal)
      signal.throwIfAborted()
      writeFileSync(ledger, JSON.stringify({ id, status: 'outcome_unknown' }), { flag: 'wx', flush: true })
      submitted = true
      await transport.publish(exec.threadId, 'cell_req_' + id + '.json', JSON.stringify({ id, code: args.code }), signal)
    }
    for (;;) {
      signal.throwIfAborted()
      const response = await transport.read(exec.threadId, receipt, signal)
      if (response) {
        const result = JSON.parse(response)
        if (result.id !== id) throw Error('远端回执编号不符')
        writeFileSync(ledger, JSON.stringify({ id, result }), { flush: true })
        return result
      }
      await delay(250, undefined, { signal })
    }
  } catch (error) {
    if (args.resultId && !submitted) throw error
    return { id, submitted, status: submitted ? 'outcome_unknown' : 'remote_unavailable', message: '远端状态未确认，不自动重发。' }
  }
}

function stageInputFiles(files, workspace, runDir, sessionDir) {
  if (!files?.length) return
  if (!Array.isArray(files) || !workspace) throw Error('输入文件须位于当前工作区')
  const base = realpathSync.native(workspace)
  for (const file of files) {
    const target = realpathSync.native(resolve(base, file)), delta = relative(base, target)
    if (isAbsolute(delta) || delta === '..' || delta.startsWith('..' + sep) || !lstatSync(target).isFile()) throw Error('输入文件越界')
    copyFileSync(target, join(runDir, basename(target)), 1)
    copyFileSync(target, join(sessionDir, basename(target)), 1)
  }
}

async function prepareLocalSession(state, key, args, exec) {
  let session = state.sessions.get(key)
  if (session?.busy) return { early: { status: 'busy' } }
  if (args.reset || session?.dead || session?.workspace !== exec.workspace) {
    if (session) {
      session.busy = true
      await session.close()
      state.sessions.delete(key)
      session = null
    }
    if (args.reset && !args.code) return { early: { status: 'reset', stateLost: true } }
  }
  if (typeof args.code !== 'string' || !args.code.trim() || args.code.length > 100000) throw Error('请提供不超过十万字符的 Python 代码')
  if (state.disposed) throw Error('代码执行已卸载')
  if (!existsSync(state.python)) throw Error('随包 Python 不可用')
  exec.signal.throwIfAborted()
  return { session }
}

async function executeCodeCell(state, args, exec) {
  if ('threadId' in args || 'turnId' in args || 'workspace' in args) throw Error('会话与目录只能由宿主提供')
  if (state.disposed) throw Error('代码执行已卸载')
  const timeout = args.timeoutMs ?? 30000
  if (!Number.isSafeInteger(timeout) || timeout < 100 || timeout > 120000) throw Error('计算时限须为 100 至 120000 毫秒')
  const key = exec.threadId || randomUUID()
  if (typeof key !== 'string' || !key || key.length > 160) throw Error('会话标识不可用')
  const thread = join(state.root, 'thread-' + encodeURIComponent(key))
  if (args.profile === 'remote') {
    if (!exec.threadId) throw Error('远端计算需要可信会话')
    return remoteCell(thread, args, exec, state.remote)
  }
  if (args.profile && args.profile !== 'local') throw Error('未知计算方式')
  const prep = await prepareLocalSession(state, key, args, exec)
  if (prep.early) return prep.early
  const id = randomUUID(), run = join(thread, id)
  mkdirSync(run, { recursive: true })
  writeFileSync(join(run, 'cell.py'), args.code, { flag: 'wx' })
  let session = prep.session
  if (!session) {
    if (state.sessions.size >= 8) return { status: 'kernel_limit' }
    session = new SessionKernel(mkdtempSync(join(thread, 'work-')), state.python)
    session.workspace = exec.workspace
    state.sessions.set(key, session)
  }
  session.busy = true
  const signal = AbortSignal.any([exec.signal, AbortSignal.timeout(timeout)])
  let result
  try {
    stageInputFiles(args.files, exec.workspace, run, session.directory)
    result = await session.run(id, args.code, signal)
    result.artifacts = readdirSync(session.directory, { withFileTypes: true }).filter(f => f.isFile()).map(f => join(session.directory, f.name))
  } catch (error) {
    result = { id, status: signal.aborted ? (signal.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled') : 'kernel_failed',
      message: error.message + '；内核已关闭，变量已丢失。已写成果可能保留。', stateLost: true }
  } finally {
    if (state.disposed || !exec.threadId || result?.stateLost || result?.status === 'exit') {
      await session.close(); state.sessions.delete(key)
    } else {
      session.busy = false
      session.idle = setTimeout(() => { state.sessions.delete(key); void session.close() }, state.idleMs)
      session.idle.unref()
    }
  }
  writeFileSync(join(run, 'result.json'), JSON.stringify(result), { flag: 'wx' })
  return { ...result, runId: id }
}

export function createCodeExecution(dataDir, { python = officeRuntime().python, idleMs = 300000, remote } = {}) {
  const state = { root: join(dataDir, 'code'), sessions: new Map(), disposed: false, python, idleMs, remote }
  return {
    execute: (args, exec) => executeCodeCell(state, args, exec),
    async dispose() {
      state.disposed = true
      await Promise.all([...state.sessions.values()].map(session => session.close()))
      state.sessions.clear()
    },
  }
}

export function registerCodeExecution(ctx, { dataDir, defineTool, commands, strictSelection }) {
  if (strictSelection) return
  let kernels
  ctx.effect(() => () => kernels?.dispose())
  ctx.tools.register(defineTool({
    name: 'execute_code', policy: 'on-request', description: '经用户逐次确认，本机 Python 计算。同会话变量可复用，具有本机用户权限，不提供文件隔离。请勿处理不可信代码。',
    parameters: { code: { type: 'string', description: '本次 Python 代码' }, reset: { type: 'boolean' }, timeoutMs: { type: 'number' },
      files: { type: 'array', items: { type: 'string' } }, profile: { type: 'string', enum: ['local', 'remote'] } },
    async execute(input, exec) {
      const args = structuredClone(input)
      if (!commands.canCompute()) return { status: 'code_execution_disabled' }
      if (args.profile === 'remote') return { status: 'remote_not_configured', submitted: false }
      if (!await commands.approve('execute_code', args, exec) || !commands.canCompute()) return { status: 'denied' }
      if (!kernels) {
        kernels = createCodeExecution(dataDir)
        commands.signal.addEventListener('abort', () => { const retired = kernels; kernels = null; void retired.dispose() }, { once: true })
      }
      const result = await kernels.execute(args, { ...exec, signal: AbortSignal.any([exec.signal, commands.signal]) })
      commands.record(result.status)
      return result
    },
  }))
}
