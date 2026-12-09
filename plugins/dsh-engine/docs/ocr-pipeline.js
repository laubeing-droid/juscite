/**
 * Juscite docs — OCR pipeline job face (P01-W10).
 *
 * P docs owns the OCR pipeline job surface:
 *
 *   - one job directory per start: `<exportsDir>/ocr-jobs/<jobId>/` (raw/working
 *     outputs land inside per-file slot subdirectories, so two same-named files
 *     never overwrite each other);
 *   - one `ocr_jobs` row per job in the same docs.db (`node:sqlite`, second
 *     connection, WAL): id, status, files_json, created_at, finished_at;
 *   - one owned Python child per job: `python -I -B -X utf8 ocr-pipeline-worker.py
 *     --mode <scan|batch|pipeline|auto|engines> --input <path|manifest> --out <jobDir>`;
 *     cancel kills only that job's own pid (process tree on Windows);
 *   - no global queue: each start spawns immediately; requests carry paths, never
 *     file bodies (no base64 in JSON requests).
 *
 * Mounted by `apply` right after `mountDocx` (same slot convention as the
 * P01-W11 template staging face).
 *
 * @module @juscite/dsh-docs/ocr-pipeline
 */
import { spawn } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineTool } from '@deepseek-ai/dsh-tools'

const workerPath = fileURLToPath(new URL('./ocr-pipeline-worker.py', import.meta.url))

/** Five modes, one-to-one with the packaged ocr_agent.py CLI commands. */
const OCR_MODES = ['scan', 'batch', 'pipeline', 'auto', 'engines']

const enginesError = (message, status = 400) =>
  Object.assign(new Error(message), { docsStatus: status })

function str(value, fallback = '') {
  return typeof value === 'string' ? value.trim() : fallback
}

/**
 * Locate the packaged OCR assets root (ocr_agent.py + document/): the packaged
 * resources face first (assets-src/<rel> → resources/<rel>), then the source
 * checkout tree (packaging/assets-src). Same resolution convention as
 * workspace/intake-document.js `officeRuntime()`.
 */
function assetsRoot() {
  for (let dir = dirname(workerPath); ; dir = dirname(dir)) {
    const packaged = join(dir, 'ocr_agent.py')
    if (existsSync(packaged)) return dir
    const dev = join(dir, 'packaging', 'assets-src')
    if (existsSync(join(dev, 'ocr_agent.py'))) return dev
    if (dir === dirname(dir)) return undefined
  }
}

/** Bundled Office Python, same precedence as workspace/intake-document.js. */
function officePython(assets) {
  const supplied = process.env.JUSCITE_OFFICE_PYTHON
  if (supplied && existsSync(supplied)) return supplied
  if (assets) {
    const win = join(assets, 'office-runtime', 'python', 'python.exe')
    if (existsSync(win)) return win
    const posix = join(assets, 'office-runtime', 'python', 'bin', 'python3')
    if (existsSync(posix)) return posix
  }
  return process.platform === 'win32' ? 'py' : 'python3'
}

function pythonPrefix(command) {
  return command.toLowerCase().endsWith('py') ? ['-3'] : []
}

/**
 * Mount the OCR pipeline face: five model tools and five authenticated routes
 * plus the Docling JSON import bridge over the existing Office worker chain.
 * @param {import('@deepseek-ai/cordis').Context} ctx - registrant context.
 * @param {{ apiRoute: Function, json: Function, defineTool: Function, exportsDir: string }} args
 */
export function mountOcrPipeline(ctx, { apiRoute, json, defineTool: define = defineTool, exportsDir }) {
  const jobsRoot = resolve(join(exportsDir, 'ocr-jobs'))
  const importsRoot = resolve(join(jobsRoot, 'imports'))
  mkdirSync(importsRoot, { recursive: true })

  // Same docs.db, second connection (WAL): the ocr_jobs table is additive.
  const dbPath = join(dirname(exportsDir), 'docs.db')
  const db = new DatabaseSync(dbPath)
  db.exec(`
    CREATE TABLE IF NOT EXISTS ocr_jobs (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'running',
      files_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      finished_at TEXT NOT NULL DEFAULT ''
    );
  `)
  ctx.effect(() => () => { try { db.close() } catch {} })

  const toJob = (row) => row === undefined ? undefined : {
    id: row.id,
    status: row.status,
    files: JSON.parse(row.files_json || '[]'),
    created_at: row.created_at,
    finished_at: row.finished_at,
  }
  const getJob = (id) => toJob(db.prepare('SELECT * FROM ocr_jobs WHERE id = ?').get(str(id)))

  /** Owned children of this process, keyed by job id (cancel kills only these). */
  const owned = new Map()

  const rowId = () => `ocr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

  /** Spawn one owned worker for the job; the close handler finalises its row. */
  function startWorker(jobId, jobDir, mode, inputPath) {
    const assets = assetsRoot()
    if (!assets) throw enginesError('随包 OCR 资产缺失，请修复 Juscite 安装', 503)
    const command = officePython(assets)
    const child = spawn(command,
      [...pythonPrefix(command), '-I', '-B', '-X', 'utf8', workerPath,
        '--mode', mode, '--input', inputPath, '--out', jobDir, '--assets', assets],
      { windowsHide: true, cwd: jobDir, stdio: ['ignore', 'pipe', 'pipe'] })
    owned.set(jobId, child)
    let stdout = ''
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', () => { /* progress noise stays unread (worker logs to stderr) */ })
    child.on('error', () => {
      if (owned.get(jobId) === child) owned.delete(jobId)
      db.prepare("UPDATE ocr_jobs SET status = 'failed', finished_at = ? WHERE id = ? AND status = 'running'")
        .run(new Date().toISOString(), jobId)
    })
    child.on('close', (code) => {
      if (owned.get(jobId) === child) owned.delete(jobId)
      // Keep worker stdout as the job's result.json so status/artifacts can read
      // it back even after this process restarts; cancel leaves it absent.
      if (stdout.trim()) {
        try { writeFileSync(join(jobDir, 'result.json'), stdout, 'utf8') } catch { /* keep going */ }
      }
      const job = getJob(jobId)
      if (job && job.status === 'running') {
        db.prepare('UPDATE ocr_jobs SET status = ?, finished_at = ? WHERE id = ?')
          .run(code === 0 ? 'done' : 'failed', new Date().toISOString(), jobId)
      }
    })
    return child
  }

  /** Validate a user-selected local path: absolute, existing, no traversal. */
  function requireLocalPath(raw, label = '文件') {
    const value = str(raw)
    if (!value) throw enginesError(`缺少${label}路径`, 400)
    const target = resolve(value)
    for (const part of target.split(sep)) {
      if (part === '..') throw enginesError(`${label}路径非法（含 ..）`, 400)
    }
    if (!existsSync(target)) throw enginesError(`${label}不存在: ${value}`, 404)
    return target
  }

  const engines = async () => {
    const assets = assetsRoot()
    if (!assets) throw enginesError('随包 OCR 资产缺失，请修复 Juscite 安装', 503)
    const command = officePython(assets)
    return new Promise((resolveResult) => {
      const child = spawn(command,
        [...pythonPrefix(command), '-I', '-B', '-X', 'utf8', workerPath,
          '--mode', 'engines', '--out', importsRoot, '--assets', assets],
        { windowsHide: true, cwd: importsRoot, stdio: ['ignore', 'pipe', 'pipe'] })
      let stdout = ''
      const timer = setTimeout(() => child.kill(), 30_000)
      child.stdout.on('data', (chunk) => { stdout += chunk })
      child.on('error', () => { clearTimeout(timer); resolveResult({ ok: false, error: 'OCR 运行环境无法启动' }) })
      child.on('close', () => {
        clearTimeout(timer)
        try { resolveResult(JSON.parse(stdout)) } catch { resolveResult({ ok: false, error: '引擎清单不可读' }) }
      })
    })
  }

  const start = (input = {}) => {
    const mode = str(input.mode)
    if (!OCR_MODES.includes(mode)) throw enginesError(`mode 只允许 ${OCR_MODES.join('/')}`, 400)
    const paths = Array.isArray(input.paths) ? input.paths.map((entry) => str(entry)).filter(Boolean) : []
    const single = str(input.path)
    if (single && paths.length === 0) paths.push(single)
    if (paths.length === 0) throw enginesError('缺少输入文件/目录（paths）', 400)
    const resolved = paths.map((entry) => requireLocalPath(entry, '输入'))
    const jobId = rowId()
    const jobDir = join(jobsRoot, jobId)
    mkdirSync(jobDir, { recursive: true })
    // Paths only — file bodies never travel through JSON requests.
    writeFileSync(join(jobDir, 'input.json'),
      JSON.stringify({ mode, files: resolved }, null, 1), 'utf8')
    db.prepare('INSERT INTO ocr_jobs (id, status, files_json, created_at) VALUES (?, ?, ?, ?)')
      .run(jobId, 'running', JSON.stringify(resolved), new Date().toISOString())
    // batch takes a manifest (multi-file) or a directory; single-file modes take
    // the one path. Manifest keeps the worker argv contract (--input one path).
    const inputPath = resolved.length === 1 ? resolved[0] : join(jobDir, 'input.json')
    const child = startWorker(jobId, jobDir, mode, inputPath)
    return { ok: true, job: getJob(jobId), pid: child.pid, job_dir: jobDir }
  }

  const cancel = (input = {}) => {
    const jobId = str(input.id)
    const job = getJob(jobId)
    if (job === undefined) throw enginesError(`作业不存在: ${jobId}`, 404)
    const child = owned.get(jobId)
    if (child && child.exitCode === null && child.signalCode === null) {
      if (process.platform === 'win32' && child.pid) {
        // Kill the owned job's own process tree (worker + its engine children).
        const killer = spawn(join(process.env.SystemRoot || 'C:/Windows', 'System32', 'taskkill.exe'),
          ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
        killer.on('error', () => { try { child.kill() } catch { /* already gone */ } })
      } else {
        child.kill()
      }
    }
    if (job.status === 'running') {
      db.prepare("UPDATE ocr_jobs SET status = 'cancelled', finished_at = ? WHERE id = ?")
        .run(new Date().toISOString(), jobId)
    }
    return { ok: true, id: jobId, status: getJob(jobId)?.status ?? job.status }
  }

  const status = (input = {}) => {
    const jobId = str(input.id)
    const job = getJob(jobId)
    if (job === undefined) throw enginesError(`作业不存在: ${jobId}`, 404)
    const jobDir = join(jobsRoot, jobId)
    let result
    const resultPath = join(jobDir, 'result.json')
    if (existsSync(resultPath)) {
      try { result = JSON.parse(readFileSync(resultPath, 'utf8')) } catch { result = undefined }
    }
    return { ok: true, job, result: result ?? null }
  }

  /** List job artifacts, or read one JSON/Markdown artifact (small products only). */
  const artifacts = (input = {}) => {
    const jobId = str(input.id)
    const job = getJob(jobId)
    if (job === undefined) throw enginesError(`作业不存在: ${jobId}`, 404)
    const jobDir = resolve(join(jobsRoot, jobId))
    if (!existsSync(jobDir)) return { ok: true, files: [] }
    const wanted = str(input.name)
    if (wanted) {
      const target = resolve(jobDir, wanted)
      if (target !== jobDir && !target.startsWith(`${jobDir}${sep}`)) {
        throw enginesError('产物路径非法（必须位于本作业目录内）', 400)
      }
      if (!existsSync(target) || !statSync(target).isFile()) throw enginesError(`产物不存在: ${wanted}`, 404)
      if (!/\.(json|md|txt)$/i.test(target)) throw enginesError('仅允许读取 JSON/Markdown 文本产物', 400)
      return { ok: true, name: wanted, content: readFileSync(target, 'utf8') }
    }
    const files = []
    const walk = (dir, prefix) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'tmp') continue
        const full = join(dir, entry.name)
        if (entry.isDirectory()) walk(full, `${prefix}${entry.name}/`)
        else {
          const info = statSync(full)
          files.push({ name: `${prefix}${entry.name}`, bytes: info.size, modified_at: info.mtime.toISOString() })
        }
      }
    }
    walk(jobDir, '')
    return { ok: true, job, files }
  }

  /* -------------------------------------------------- model-facing tools ---- */

  const tools = [
    ['document_ocr_engines', '列出本机可用 OCR 引擎（PaddleOCR/Tesseract 及可用性）。用户问「OCR 引擎有哪些」「能不能本地识别」时调用。', {}, () => engines()],
    ['document_ocr_start', '启动一次 OCR/解析作业：paths 是用户选好的本机文件或目录绝对路径（JSON 请求只传路径不传文件内容），mode 五选一 scan/batch/pipeline/auto/engines（与 CLI 一一对应）。返回作业 id；用 document_ocr_status 查进度、document_ocr_artifacts 取产物。', {
      paths: { type: 'array', required: true, items: { type: 'string' }, description: '本机输入文件/目录绝对路径列表。' },
      mode: { type: 'string', required: true, enum: OCR_MODES, description: '作业模式，与 ocr_agent.py CLI 五命令一一对应。' },
    }, (args) => start(args)],
    ['document_ocr_status', '查询 OCR 作业状态与逐件结果（running/done/failed/cancelled + 每件 success/failure）。', {
      id: { type: 'string', required: true, description: '作业 id（document_ocr_start 返回）。' },
    }, (args) => status(args)],
    ['document_ocr_cancel', '取消一个仍在运行的 OCR 作业：只终止该作业自己的 Python 进程及子进程，已生成产物保留。', {
      id: { type: 'string', required: true, description: '作业 id。' },
    }, (args) => cancel(args)],
    ['document_ocr_artifacts', '列出作业产物（raw/md/ldir/report/semantic.json 相对路径），或用 name 读回一个 JSON/Markdown 文本产物。', {
      id: { type: 'string', required: true, description: '作业 id。' },
      name: { type: 'string', description: '要读回的产物相对路径；省略时列出全部。' },
    }, (args) => artifacts(args)],
  ]
  for (const [name, description, parameters, execute] of tools) {
    ctx.tools.register(define({ name, description, parameters, execute: (args) => Promise.resolve(execute(args ?? {})) }))
  }

  /**
   * Stage one user-picked Docling JSON into the controlled imports directory;
   * the docling-import worker chain only accepts paths inside `ocr-jobs/`.
   * Original file untouched (a copy is staged).
   */
  const stageImport = (input = {}) => {
    const source = requireLocalPath(input.sourcePath, 'Docling JSON')
    if (!source.toLowerCase().endsWith('.json')) throw enginesError('仅支持 .json 文件', 400)
    mkdirSync(importsRoot, { recursive: true })
    const safe = basename(source).replace(/[<>:"|?*\u0000-\u001f]/g, '-').slice(-80)
    const target = join(importsRoot, `${Date.now().toString(36)}-${safe}`)
    copyFileSync(source, target)
    return { ok: true, path: target, name: basename(source) }
  }

  /* ------------------------------------------------ authenticated routes ---- */

  apiRoute('/ocr/engines', ['GET', 'HEAD'], async () => json(await engines()))
  apiRoute('/ocr/start', ['POST'], async (request) => json(start(await request.json())))
  apiRoute('/ocr/status', ['GET', 'HEAD'], async (request) => json(status({ id: new URL(request.url).searchParams.get('id') ?? '' })))
  apiRoute('/ocr/cancel', ['POST'], async (request) => json(cancel(await request.json())))
  apiRoute('/ocr/artifacts', ['GET', 'HEAD'], async (request) => {
    const params = new URL(request.url).searchParams
    return json(artifacts({ id: params.get('id') ?? '', name: params.get('name') ?? '' }))
  })
  // P01-W10 必要接线：导入前把用户选的本机 JSON 复制进受控 imports 目录
  // （docling-import 的 path 白名单以此为界；施工单五路由之外的补充入口）。
  apiRoute('/ocr/import-stage', ['POST'], async (request) => json(stageImport(await request.json())))

  return { jobsRoot, importsRoot, engines, start, cancel, status, artifacts, stageImport }
}
