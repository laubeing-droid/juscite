// Skill root discovery, bundled Office Python discovery, workspace path resolution, process runner, and chronicle bridge.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TOOLS_WORKER_TIMEOUT_MS as WORKER_TIMEOUT_MS } from '../shared/constants.js'
import { str } from '../shared/utils.js'

const MAX_OUTPUT_CHARS = 16_000
const PATH_ARGUMENTS = new Set(['--input', '--output', '--output-dir', '--reference', '--spec', '--structure', '--structure-spec', '--values', '--classification', '--manifest', '--sources-meta'])
const CHRONICLE_SCRIPT_ALLOWLIST = new Set([
  'check_facts.py', 'check_schema.py', 'to_render.py', 'build_docx.js', 'build_xlsx.py', 'pipeline.py',
  'cache_formulas.py', 'postprocess_docx.py', 'build_brief.py', 'export_brief.py', 'read_doc.py', 'ingest.py',
])

export const errorMessage = (error) => (error instanceof Error ? error.message : String(error))

export function resolveWorkspacePath(value, workspace) {
  const trimmed = value.trim()
  if (!trimmed) return trimmed
  if (trimmed === '~') return homedir()
  if (trimmed.startsWith('~/')) return resolve(homedir(), trimmed.slice(2))
  if (isAbsolute(trimmed)) return trimmed
  return resolve(str(workspace) || process.cwd(), trimmed)
}

export function resolveInlineOutputPath(value, workspace) {
  const trimmed = value.trim()
  if (isAbsolute(trimmed) || trimmed === '~' || trimmed.startsWith('~/')) return resolveWorkspacePath(trimmed, workspace)
  const root = resolve(str(workspace) || process.cwd()), absolute = resolve(root, trimmed)
  if (absolute !== root && !absolute.startsWith(`${root}${sep}`)) throw new Error('relative outputPath must stay inside the thread workspace')
  return absolute
}

export function resolveWorkerPathArgs(args, workspace) {
  const out = [...args]
  for (let i = 0; i < out.length - 1; i += 1) {
    if (!out[i] || !PATH_ARGUMENTS.has(out[i])) continue
    const val = out[i + 1]
    if (!val || val.startsWith('-')) continue
    out[i + 1] = resolveWorkspacePath(val, workspace)
    i += 1
  }
  return out
}

export async function prepareDocumentWorkerArgs(input) {
  if (input.content === undefined || !input.outputPath) return { workerArgs: resolveWorkerPathArgs(input.args, input.workspace), cleanup: async () => undefined }
  const { mkdtemp, rm, writeFile } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const resolvedOutputPath = resolveInlineOutputPath(input.outputPath, input.workspace)
  const temporaryRoot = await mkdtemp(join(tmpdir(), 'juscite-document-source-'))
  const sourcePath = join(temporaryRoot, 'source.md')
  try { await writeFile(sourcePath, input.content, 'utf8') }
  catch (error) { await rm(temporaryRoot, { recursive: true, force: true }).catch(() => undefined); throw error }
  return { workerArgs: ['--input', sourcePath, '--output', resolvedOutputPath, '--profile', input.profile || 'legal-default'], cleanup: () => rm(temporaryRoot, { recursive: true, force: true }).catch(() => undefined) }
}

let skillRootCache

export function candidateSkillRoots() {
  const roots = []
  const injected = str(process.env.JUSCITE_SKILL_ROOTS)
  if (injected) for (const part of injected.split(delimiter)) if (part.trim()) roots.push(part.trim())
  roots.push(str(process.env.JUSCITE_USER_SKILL_ROOT) || join(homedir(), '.juscite', 'skills'))
  const packaged = join(dirname(process.execPath), 'resources', 'skills')
  if (existsSync(packaged)) roots.push(packaged)
  if (process.env.JUSCITE_SKILL_ROOTS === undefined) {
    let dir = dirname(fileURLToPath(import.meta.url))
    for (let i = 0; i < 9; i++) {
      const candidate = join(dir, 'packaging', 'out', 'app-dir', 'resources', 'skills')
      if (existsSync(candidate)) { roots.push(candidate); break }
      const srcCandidate = join(dir, 'packaging', 'assets-src', 'skills')
      if (existsSync(srcCandidate)) { roots.push(srcCandidate); break }
      const parent = dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  }
  return roots
}

function skillIdOf(skillDir) {
  const manifestPath = join(skillDir, 'skill.json')
  if (existsSync(manifestPath)) {
    try { const m = JSON.parse(readFileSync(manifestPath, 'utf8')); if (typeof m?.id === 'string' && m.id.trim()) return m.id.trim() } catch {}
  }
  const mdPath = join(skillDir, 'SKILL.md')
  if (existsSync(mdPath)) {
    const m = readFileSync(mdPath, 'utf8').slice(0, 800).match(/^name:\s*(.+)$/m)
    if (m) return m[1].trim()
  }
  return undefined
}

export function documentSkillRoot() {
  if (skillRootCache !== undefined) return skillRootCache || undefined
  for (const root of candidateSkillRoots()) {
    if (!existsSync(root)) continue
    let entries = []
    try { entries = readdirSync(root) } catch { continue }
    for (const entry of entries) {
      const skillDir = join(root, entry)
      try { if (!statSync(skillDir).isDirectory()) continue } catch { continue }
      if (skillIdOf(skillDir) === 'legal-document-formatting') { skillRootCache = skillDir; return skillDir }
    }
  }
  skillRootCache = null
  return undefined
}

export function bundledOfficePython(skillRoot) {
  const resourcesRoot = join(skillRoot, '..', '..')
  const candidate = process.platform === 'win32'
    ? join(resourcesRoot, 'office-runtime', 'python', 'python.exe')
    : join(resourcesRoot, 'office-runtime', 'python', 'bin', 'python3')
  return existsSync(candidate) ? candidate : undefined
}

function pythonCandidates(skillRoot) {
  const bundled = bundledOfficePython(skillRoot)
  if (bundled) return [{ command: bundled, prefix: [], env: { PYTHONHOME: join(skillRoot, '..', '..', 'office-runtime', 'python') } }]
  const resourcesRoot = join(skillRoot, '..', '..')
  if (existsSync(join(resourcesRoot, 'app.asar')) || existsSync(join(resourcesRoot, 'app.asar.unpacked'))) return []
  const seen = new Set(), out = []
  const add = (command, prefix = []) => {
    const value = command?.trim()
    if (!value) return
    const id = `${value}\u0000${prefix.join('\u0000')}`
    if (!seen.has(id)) { seen.add(id); out.push({ command: value, prefix }) }
  }
  add(process.env.JUSCITE_OFFICE_PYTHON); add(process.env.JUSCITE_SKILL_PYTHON)
  add(process.env.JUSCITE_PYTHON); add(process.env.JUSCITE_OCR_PYTHON)
  add('python3'); add('python')
  if (process.platform === 'win32') add('py', ['-3'])
  return out
}

export function runProcess(command, args, cwd, timeoutMs, extraEnv = {}, signal) {
  return new Promise((resolveResult) => {
    if (signal?.aborted) { resolveResult({ stdout: '', stderr: '', exitCode: null, error: '文书处理已取消' }); return }
    let stdout = '', stderr = '', settled = false, timedOut = false, child
    try { child = spawn(command, args, { cwd, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }) }
    catch (error) { resolveResult({ stdout, stderr, exitCode: null, error: errorMessage(error) }); return }
    const append = (cur, chunk) => { const next = cur + (Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk); return next.length <= MAX_OUTPUT_CHARS ? next : next.slice(-MAX_OUTPUT_CHARS) }
    child.stdout?.on('data', c => { stdout = append(stdout, c) })
    child.stderr?.on('data', c => { stderr = append(stderr, c) })
    const finish = (res) => { if (settled) return; settled = true; clearTimeout(timer); signal?.removeEventListener('abort', abort); resolveResult({ stdout, stderr, ...res }) }
    const timer = setTimeout(() => { timedOut = true; child.kill() }, timeoutMs)
    const abort = () => child.kill()
    signal?.addEventListener('abort', abort, { once: true })
    child.on('error', e => finish({ exitCode: null, error: errorMessage(e) }))
    child.on('close', code => finish({ exitCode: code, ...(signal?.aborted ? { error: '文书处理已取消' } : timedOut ? { error: `document Skill execution timed out after ${timeoutMs}ms` } : {}) }))
  })
}

export async function findPython(skillRoot, signal) {
  for (const candidate of pythonCandidates(skillRoot)) {
    if (signal?.aborted) return undefined
    const looksLikePath = isAbsolute(candidate.command) || candidate.command.includes('/') || candidate.command.includes('\\')
    if (looksLikePath && !existsSync(candidate.command)) continue
    const result = await runProcess(candidate.command, [...candidate.prefix, '-c', 'import sys; raise SystemExit(0 if sys.version_info[:2] >= (3,10) else 1)'], process.cwd(), 8_000, candidate.env, signal)
    if (!result.error && result.exitCode === 0) return candidate
  }
  return undefined
}

export function parseWorkerJson(stdout) {
  const lines = stdout.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try { const parsed = JSON.parse(lines[i] ?? ''); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed } catch {}
  }
  return undefined
}

export async function runChronicleScript(scriptName, args, { cwd, signal, skillRoot, timeoutMs } = {}) {
  if (typeof scriptName !== 'string' || !scriptName.trim()) throw Object.assign(new Error('需要脚本名'), { docsStatus: 400 })
  if (!cwd || !isAbsolute(cwd)) throw Object.assign(new Error('需要受控导出目录（绝对路径 cwd）'), { docsStatus: 400 })
  const root = skillRoot ?? documentSkillRoot()
  if (!root) throw Object.assign(new Error('文书运行环境不可用，请修复 Juscite 安装'), { docsStatus: 503 })
  if (!CHRONICLE_SCRIPT_ALLOWLIST.has(scriptName)) throw Object.assign(new Error(`脚本不在 viz-chronicle 白名单内: ${scriptName}`), { docsStatus: 403 })
  if (scriptName.includes('/') || scriptName.includes('\\') || scriptName.includes('..')) throw Object.assign(new Error('脚本名必须是纯文件名'), { docsStatus: 400 })
  const baseDir = resolve(join(root, 'viz-chronicle-master', 'scripts')), scriptPath = resolve(join(baseDir, scriptName))
  if (scriptPath !== baseDir && !scriptPath.startsWith(`${baseDir}${sep}`)) throw Object.assign(new Error('脚本路径越出受控技能目录'), { docsStatus: 403 })
  if (!existsSync(scriptPath)) throw Object.assign(new Error(`白名单脚本不存在: ${scriptName}`), { docsStatus: 404 })
  const list = Array.isArray(args) ? args.map(String) : []
  if (scriptName.endsWith('.js')) return runProcess(process.execPath, [scriptPath, ...list], cwd, timeoutMs ?? WORKER_TIMEOUT_MS, { PYTHONUTF8: '1' }, signal)
  const python = await findPython(root, signal)
  if (!python) throw Object.assign(new Error('Office Python 无法启动，请修复 Juscite 安装'), { docsStatus: 503 })
  return runProcess(python.command, [...python.prefix, scriptPath, ...list], cwd, timeoutMs ?? WORKER_TIMEOUT_MS, { ...python.env, PYTHONUTF8: '1' }, signal)
}

function findSiblingSkillRoot(relScript) {
  const own = documentSkillRoot()
  const roots = own ? [dirname(own), ...candidateSkillRoots()] : candidateSkillRoots()
  return roots.find(r => r && existsSync(join(r, relScript)))
}

export const findChronicleSkillRoot = () => findSiblingSkillRoot(join('viz-chronicle-master', 'scripts', 'build_xlsx.py'))
export const findTrialMatrixSkillRoot = () => findSiblingSkillRoot(join('viz-trial-confrontation-master', 'scripts', 'build_matrix.py'))

export async function documentSkillEnvironment({ signal } = {}) {
  const root = documentSkillRoot(), missing = []
  if (!root) missing.push('legal-document-formatting skill root')
  let pythonAvailable = false, pythonCommand = null
  if (root) {
    const found = await findPython(root, signal)
    pythonAvailable = Boolean(found); pythonCommand = found?.command ?? null
    if (!found) missing.push('office python')
  }
  const skillRunner = root ? join(root, 'scripts', 'skill_runner.py') : null
  const reviewWorker = join(dirname(fileURLToPath(import.meta.url)), '..', 'review-worker.py')
  const scripts = { skillRunner: Boolean(skillRunner && existsSync(skillRunner)), reviewWorker: existsSync(reviewWorker), chronicleBuild: Boolean(root && existsSync(join(root, 'viz-chronicle-master', 'scripts', 'build_docx.js'))) }
  if (!scripts.skillRunner) missing.push('scripts/skill_runner.py')
  if (!scripts.reviewWorker) missing.push('review-worker.py')
  const state = !root || !pythonAvailable || !scripts.skillRunner ? 'unavailable' : (scripts.reviewWorker ? 'available' : 'degraded')
  return {
    ok: state === 'available', state, owner: 'docs',
    officeRuntime: { python: pythonAvailable, bundled: Boolean(root && bundledOfficePython(root)), pythonCommand },
    scripts, capabilities: { parse: scripts.skillRunner && pythonAvailable ? 'available' : 'unavailable' }, missing,
    recovery: state === 'available' ? '' : '修复/重装 Juscite 文书运行环境（Office Python 与 legal-document-formatting 技能脚本）后重试',
    note: '只读检查：worker 解释器/脚本存在性与可用性；不运行识别任务，不宣称模型推理质量或 strict 支持。',
  }
}
