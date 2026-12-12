/** 内置脱敏引擎共用：引擎目录、Python、作业目录、调 Python 桥。
 * 改了什么：本产品新写；主审改口 2026-12-09 三处缺陷修正——runBridge 增 echo 选项（实时回放子进程输出，review 面板地址需逐 chunk 解析）。 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
export const ENGINE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const ROOT = resolve(ENGINE_DIR, '..', '..')
const bundled = join(ROOT, '..', 'office-runtime', 'python', process.platform === 'win32' ? 'python.exe' : 'bin/python3')
export const PYTHON = process.env.JUSCITE_PYTHON || (existsSync(bundled) ? bundled : 'python3')
export const BRIDGE = join(ROOT, 'python', 'lcc_bridge.py')
export function vaultRoot(env = process.env) {
  if (!env.LCA_VAULT_ROOT) throw new Error('privacy_document_not_configured')
  return resolve(env.LCA_VAULT_ROOT)
}
export const docWork = id => join(vaultRoot(), 'gateway', 'juscite-document-review', id)
export const textWork = (vaultDir, jobId) => join(vaultDir, 'gateway', 'juscite-text-review', jobId)
export const ensureDir = dir => mkdirSync(dir, { recursive: true, mode: 0o700 })
export const readJson = (file, fallback) => { try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return fallback } }
/** 跑一次桥：args 是子命令与开关，input 是 stdin（对象自动转 JSON）；返回退出码、stdout、stderr。 */
export function runBridge(args, { input, env = process.env, timeoutMs = 180000, echo = false } = {}) {
  return new Promise((done, reject) => {
    const child = spawn(PYTHON, ['-X', 'utf8', BRIDGE, ...args], { env: { ...env, PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    let out = '', err = '', timedOut = false
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL') }, timeoutMs)
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8')
    child.stdout.on('data', chunk => { out += chunk; if (echo) process.stdout.write(chunk) }); child.stderr.on('data', chunk => { err += chunk; if (echo) process.stderr.write(chunk) })
    child.on('error', error => { clearTimeout(timer); reject(error) })
    child.on('close', code => { clearTimeout(timer); done({ code, out, err, timedOut }) })
    child.stdin.on('error', error => { if (error.code !== 'EPIPE') reject(error) })
    child.stdin.end(input === undefined ? '' : Buffer.isBuffer(input) ? input : JSON.stringify(input))
  })
}
