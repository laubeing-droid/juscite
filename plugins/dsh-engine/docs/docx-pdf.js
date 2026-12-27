/**
 * K0510 docx→PDF 端点服务（P02-W07）：取 esign `docxtopdf.js` 的
 * convertLibre/串行机制转写为本文件服务（复制适配；来源 AGPL-3.0，
 * 登记见 plugins/dsh-engine/PROVENANCE.md「docs 包 P02-W07」节）。
 *
 * 与原 esign docxtopdf.js 的取舍（施工单 K0510 记录卡逐条）：
 * - 不搬全局杀进程（killStuckProcesses 的 pkill/taskkill 不复制）——只管本作业
 *   spawn 的 soffice 子进程，独立临时 UserInstallation，不碰用户其他 Office 进程；
 * - 不搬 multer 上传/Parse 鉴权/S3 上传段——纯 Node 服务函数，产物返现导出链；
 * - 不开云端点、不建常驻服务——单并发串行（原 runWithLimit
 *   MAX_CONCURRENCY=1 同语义），作业级取消/超时经 signal/timeoutMs。
 *
 * soffice 候选口径 = 本机配置显式入口（JUSCITE_SOFFICE）+ PATH + 常见安装目录
 * （legacy_office_worker.candidates 的 Node 侧窄子集；完整探测仍归 Python worker，
 * PDF/A/tagged 分支继续走 pdf_worker.py native-export，两链不互替）。
 * @module @juscite/dsh-docs/docx-pdf
 */
import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, delimiter, dirname, join, resolve } from 'node:path'

import { WORKER_TIMEOUT_MS } from './shared/constants.js'

const errorMessage = (error) => (error instanceof Error ? error.message : String(error))

/** Windows/Linux/macOS 的 file:// URI（-env:UserInstallation 要求 URI 形态）。 */
function fileUri(path) {
  const normalized = path.replaceAll('\\', '/')
  return normalized.startsWith('/') ? 'file://' + normalized : 'file:///' + normalized
}

/** 本机 soffice 候选（显式配置最优先；只报真实存在的路径）。 */
export function sofficeCandidates(env = process.env) {
  const out = []
  const add = (value) => {
    const trimmed = typeof value === 'string' ? value.trim() : ''
    if (trimmed !== '' && !out.includes(trimmed) && existsSync(trimmed)) out.push(trimmed)
  }
  add(env.JUSCITE_SOFFICE)
  add(env.JUSCITE_LIBREOFFICE)
  if (env.PATH) {
    const name = process.platform === 'win32' ? 'soffice.com' : 'soffice'
    for (const dir of env.PATH.split(delimiter)) add(join(dir, name))
  }
  if (process.platform === 'win32') {
    for (const root of [env['ProgramFiles'], env['ProgramFiles(x86)'], env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs')]) {
      if (root) add(join(root, 'LibreOffice', 'program', 'soffice.com'))
    }
  } else if (process.platform === 'darwin') {
    add('/Applications/LibreOffice.app/Contents/MacOS/soffice')
  } else {
    add('/usr/bin/soffice')
    add('/usr/local/bin/soffice')
    add('/opt/libreoffice/program/soffice')
  }
  return out
}

/** 单次 soffice 子进程：作业级超时/取消，只 settle 一次。 */
function runSofficeOnce(executable, args, timeoutMs, signal, isolated) {
  return new Promise((settle) => {
    let child
    try {
      child = spawn(executable, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    } catch (error) {
      settle({ error: errorMessage(error) })
      return
    }
    let stdout = '', stderr = '', settled = false, timedOut = false, stopping
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
      Promise.resolve(stopping).then(() => settle({ stdout, stderr, ...result }))
    }
    const stop = () => {
      if (stopping || child.exitCode !== null || child.signalCode !== null || !child.pid) return
      if (!isolated || process.platform !== 'win32') { child.kill(); return }
      stopping = new Promise((done) => {
        const killer = spawn(join(process.env.SystemRoot, 'System32', 'taskkill.exe'), ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' })
        const end = () => { if (child.exitCode === null && child.signalCode === null) child.kill(); done() }
        killer.once('error', end)
        killer.once('close', end)
      })
    }
    const timer = setTimeout(() => { timedOut = true; stop() }, timeoutMs)
    signal?.addEventListener('abort', stop, { once: true })
    child.stdout?.on('data', (chunk) => { stdout = (stdout + chunk).slice(-8_000) })
    child.stderr?.on('data', (chunk) => { stderr = (stderr + chunk).slice(-8_000) })
    child.on('error', (error) => finish({ error: errorMessage(error) }))
    child.on('close', () => finish(signal?.aborted ? { error: 'docx→PDF 转换已取消' }
      : timedOut ? { error: `LibreOffice conversion timed out after ${timeoutMs}ms` }
      : { exitCode: child.exitCode }))
  })
}

// esign runWithLimit 转写：MAX_CONCURRENCY=1 的作业级串行（同一时刻只跑一个
// soffice 转换；排队不并发，CPU 密集转换不互相挤占）。
let active = 0
const queue = []
function runSerialized(task) {
  return new Promise((resolve, reject) => {
    const run = async () => {
      active++
      try { resolve(await task()) } catch (error) { reject(error) } finally {
        active--
        const next = queue.shift()
        if (next) next()
      }
    }
    if (active < 1) run()
    else queue.push(run)
  })
}

async function tryCandidate(executable, { source, target, timeoutMs, signal, isolated }, lastErrors) {
  const workDir = mkdtempSync(join(tmpdir(), 'juscite-docx-pdf-'))
  try {
    // 独立临时 UserInstallation：宏/配置不写用户全局 profile（U0343 同规矩）。
    const userInstall = fileUri(join(workDir, 'lo-profile'))
    const run = await runSofficeOnce(
      executable,
      ['--headless', `-env:UserInstallation=${userInstall}`, '--convert-to', 'pdf', '--outdir', workDir, source],
      timeoutMs, signal, isolated,
    )
    if (isolated && run.error?.includes('timed out')) throw Object.assign(Error('PDF_TIMEOUT'), { code: 'PDF_TIMEOUT' })
    if (run.error) { lastErrors.push(`${basename(executable)}: ${run.error}`); return null }
    const generated = join(workDir, basename(source).replace(/\.docx$/i, '') + '.pdf')
    if (run.exitCode === 0 && existsSync(generated) && statSync(generated).size > 4
      && readFileSync(generated).subarray(0, 4).toString('ascii') === '%PDF') {
      mkdirSync(dirname(target), { recursive: true })
      const staged = join(dirname(target), `.${basename(target)}.juscite-converting`)
      copyFileSync(generated, staged)
      renameSync(staged, target)
      return { status: 'ok', path: target, bytes: statSync(target).size, engine: `libreoffice (${basename(executable)})` }
    }
    lastErrors.push(`${basename(executable)}: exit ${run.exitCode} ${(run.stderr || run.stdout || 'no output').slice(-400)}`)
    return null
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

/**
 * 把一个已落盘 DOCX 用本机 LibreOffice 转成 PDF（受控输出路径，staged 原子发布）。
 * 坏 DOCX/取消/超时不产出成功件（无 staged/目标文件残留），源 DOCX 不被触碰。
 * @param {{ input: string, output: string, signal?: AbortSignal, timeoutMs?: number }} args
 * @returns {Promise<{status:'ok', path:string, bytes:number, engine:string}
 *   |{status:'unsupported', reason:string, detail:object}>}
 */
export async function convertDocxToPdf({ input, output, signal, timeoutMs = WORKER_TIMEOUT_MS, isolated = false } = {}) {
  if (typeof input !== 'string' || !input.trim()) throw new Error('缺少输入 DOCX 路径（input）')
  if (typeof output !== 'string' || !output.trim()) throw new Error('缺少输出 PDF 路径（output）')
  const source = resolve(input), target = resolve(output)
  if (!source.toLowerCase().endsWith('.docx') || !existsSync(source) || !statSync(source).isFile()) {
    throw new Error(`input must be an existing .docx: ${source}`)
  }
  if (!target.toLowerCase().endsWith('.pdf')) throw new Error('output must end with .pdf')
  if (target === source) throw new Error('output must not overwrite the input DOCX')
  // K0510：坏 DOCX 无成功件——spawn 之前必须验明输入确是 DOCX 包（PK 头 + word/document.xml）。
  const sourceBytes = readFileSync(source)
  if (sourceBytes.subarray(0, 2).toString('ascii') !== 'PK' || !sourceBytes.includes('word/document.xml')) {
    return { status: 'unsupported', reason: 'input is not a readable DOCX package (bad/corrupted .docx); no output produced', engine: null, detail: { bad_docx: true } }
  }
  return runSerialized(async () => {
    const lastErrors = []
    for (const executable of sofficeCandidates()) {
      if (isolated && process.platform === 'win32' && basename(executable).toLowerCase() !== 'soffice.com') continue
      if (signal?.aborted) throw new Error('docx→PDF 转换已取消')
      const ok = await tryCandidate(executable, { source, target, timeoutMs, signal, isolated }, lastErrors)
      if (ok) return ok
    }
    if (signal?.aborted) throw new Error('docx→PDF 转换已取消')
    return {
      status: 'unsupported',
      reason: 'all available local LibreOffice/soffice DOCX→PDF attempts failed; the source DOCX is untouched',
      engine: null, detail: { converter_found: sofficeCandidates().length > 0, last_errors: lastErrors },
    }
  })
}
