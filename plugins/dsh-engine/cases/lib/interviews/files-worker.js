import {spawn} from 'node:child_process'
import {existsSync,readFileSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {NamedApiError} from '../shared.js'

const workerPath = fileURLToPath(new URL('../../interview-worker.py', import.meta.url))
export const WORKER_TIMEOUT_MS = 90_000
export const LEASE_TTL_MS_DEFAULT = 5 * 60 * 1000
export const LARGE_INLINE_BYTES = 20 * 1024 * 1024

export const hexDirOf = (sessionDir, number) => {
  const h = Number(number).toString(16).padStart(12, '0')
  return join(sessionDir, 'files', h.slice(0, 3), h.slice(3, 6), h.slice(6, 9), h.slice(9, 12))
}
const pythonPrefix = (cmd) => (cmd.toLowerCase().endsWith('py') ? ['-3'] : [])

function pythonCandidates() {
  const list = [], supplied = process.env.JUSCITE_OFFICE_PYTHON
  if (supplied && existsSync(supplied)) list.push(supplied)
  for (let dir = dirname(workerPath); ; dir = dirname(dir)) {
    const win = join(dir, 'packaging', 'assets-src', 'office-runtime', 'python', 'python.exe')
    const posix = join(dir, 'packaging', 'assets-src', 'office-runtime', 'python', 'bin', 'python3')
    if (existsSync(win)) list.push(win)
    if (existsSync(posix)) list.push(posix)
    if (dir === dirname(dir)) break
  }
  list.push(process.platform === 'win32' ? 'py' : 'python3')
  return list
}

const canImportPikepdf = (command) => new Promise((resolve) => {
  let out = ''
  const child = spawn(command, [...pythonPrefix(command), '-I', '-B', '-X', 'utf8', '-c', 'import pikepdf, sys; print(sys.executable)'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
  child.stdout?.setEncoding('utf8'); child.stdout?.on('data', (c) => { out += c })
  child.on('error', () => resolve(null))
  child.on('close', (code) => { const exe = out.trim().split(/\r?\n/).pop()?.trim(); resolve(code === 0 ? (exe && existsSync(exe) ? exe : command) : null) })
})

export const killWorkerChild = (child) => {
  if (!child) return
  for (const s of [child.stdin, child.stdout, child.stderr]) try { s?.destroy() } catch {}
  try { child.kill() } catch {}
}

let workerPythonPromise = null
const resolveWorkerPython = () => (workerPythonPromise ??= (async () => {
  const candidates = pythonCandidates()
  for (const cmd of candidates) { const r = await canImportPikepdf(cmd); if (r) return r }
  return candidates[candidates.length - 1]
})())

export const spawnWorker = async () => {
  const cmd = await resolveWorkerPython()
  return spawn(cmd, [...pythonPrefix(cmd), '-I', '-B', '-X', 'utf8', workerPath], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
}

export const runWorker = (payload, timeoutMs = WORKER_TIMEOUT_MS) => new Promise(async (resolve) => {
  const child = await spawnWorker()
  let stdout = '', stderr = ''
  const timer = setTimeout(() => killWorkerChild(child), timeoutMs)
  child.stdout.setEncoding('utf8'); child.stdout.on('data', (c) => { stdout += c }); child.stderr.on('data', (c) => { stderr += c })
  child.stdin.on('error', () => {})
  child.on('error', () => { clearTimeout(timer); resolve({ ok: false, code: 'interview_worker_failed', message: '问卷作业环境无法启动' }) })
  child.on('close', () => {
    clearTimeout(timer)
    try { const v = JSON.parse(stdout); resolve(v && typeof v === 'object' ? v : { ok: false, code: 'interview_worker_failed', message: 'worker 无有效输出' }) }
    catch { resolve({ ok: false, code: 'interview_worker_failed', message: '问卷作业未正常完成：' + stderr.slice(-200) }) }
  })
  child.stdin.end(JSON.stringify(payload))
})

export const readJsonBuffer = (text) => { try { const v = JSON.parse(text); return v && typeof v === 'object' ? v : null } catch { return null } }
export const readJsonFile = (path) => { try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return null } }
export const ttlOf = (body) => (Number.isFinite(Number(body?.ttlSeconds)) && Number(body?.ttlSeconds) > 0 ? Math.floor(Number(body.ttlSeconds) * 1000) : LEASE_TTL_MS_DEFAULT)
export const strField = (v, what) => { if (typeof v !== 'string' || !v.trim()) throw new NamedApiError('validation_error', `${what} 须为非空文本`); return v.trim() }

export async function readBody(request) {
  const text = await request.text()
  if (text === '') return undefined
  try { return JSON.parse(text) } catch { throw new NamedApiError('validation_error', 'request body must be valid JSON') }
}

export function actorOf(request, body) {
  const h = typeof request.headers?.get === 'function' ? (request.headers.get('x-juscite-actor') ?? '') : ''
  const q = new URL(request.url).searchParams.get('actor') ?? ''
  const b = body && typeof body.actor === 'string' && body.actor.trim() ? body.actor.trim() : ''
  const actor = b || q.trim() || h.trim()
  if (!actor) throw new NamedApiError('interview_authentication_required', '请求未携带 actor 身份，请先认证。', 401)
  return actor
}

export const sessionDirOf = (cases, session) => {
  const root = cases?.caseRoot
  if (typeof root !== 'string' || !root.trim()) throw new NamedApiError('interview_storage_unresolved', '案件文件区未定位，问卷会话文件面不可用（fail-closed，不静默开第二份数据面）', 500)
  return join(root, 'interviews', session)
}
