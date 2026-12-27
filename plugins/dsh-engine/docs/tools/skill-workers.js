// Specialized skill workers: trial matrix export, mother-table, docs review worker, bates, document-list, and PDF encrypt.
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { randomInt } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TOOLS_WORKER_TIMEOUT_MS as WORKER_TIMEOUT_MS } from '../shared/constants.js'
import {
  documentSkillRoot, errorMessage, findChronicleSkillRoot, findPython, findTrialMatrixSkillRoot,
  parseWorkerJson, resolveWorkerPathArgs, resolveWorkspacePath, runChronicleScript, runProcess,
} from './python-runtime.js'

const TRIAL_MATRIX_FORMATS = new Set(['xlsx', 'check'])
const errorOutcome = (error, extra = {}) => ({ output: { status: 'error', error, ...extra }, isError: true })
const cancelledOutcome = () => ({ output: { status: 'error', stage: 'runtime', error: '文书处理已取消', office_fallback_allowed: false }, isError: true })
const docsBridgeOf = (pdfTools) => (pdfTools && (typeof pdfTools === 'object' || typeof pdfTools === 'function') && typeof pdfTools.docsBridge === 'object' ? pdfTools.docsBridge : null)

function requireExportsPath(bridge, value, workspace) {
  if (!bridge || typeof bridge.exportRoot !== 'function') throw new Error('受控导出目录 exportsDir 未接线')
  const root = resolve(String(bridge.exportRoot() || ''))
  if (!root) throw new Error('受控导出目录 exportsDir 为空')
  const target = resolve(resolveWorkspacePath(String(value), workspace))
  if (target !== root && !target.startsWith(`${root}${sep}`)) throw new Error('产物路径必须位于受控导出目录 exportsDir 内')
  return target
}

function validateTrialMatrixInput(input, exportRoot) {
  const matrix = input.matrix ?? input.snapshot ?? input.casefile
  if (!matrix || typeof matrix !== 'object' || Array.isArray(matrix) || !Array.isArray(matrix.parts)) throw Object.assign(new Error('需要 cases 已存 trial 快照 JSON（matrix 对象，含 parts）'), { docsStatus: 400, code: 'trial_matrix_invalid' })
  let serialized
  try { serialized = JSON.stringify(matrix) } catch { throw Object.assign(new Error('trial 快照无法序列化'), { docsStatus: 400, code: 'trial_matrix_invalid' }) }
  if (Buffer.byteLength(serialized, 'utf8') > 4 * 1024 * 1024) throw Object.assign(new Error('trial 快照超过 4MiB 上限'), { docsStatus: 413, code: 'trial_matrix_too_large' })
  const requested = input.formats === undefined ? ['xlsx'] : (Array.isArray(input.formats) ? input.formats : String(input.formats).split(','))
  const picked = [...new Set(requested.map(v => String(v).trim().toLowerCase()).filter(Boolean))]
  const formats = picked.length ? picked : ['xlsx']
  for (const f of formats) if (!TRIAL_MATRIX_FORMATS.has(f)) throw Object.assign(new Error(`不支持的导出格式：${f}（仅 xlsx/check）`), { docsStatus: 400, code: 'trial_matrix_format_invalid' })
  if (!exportRoot) throw Object.assign(new Error('受控导出目录 exportsDir 未接线'), { docsStatus: 503, code: 'trial_export_root_missing' })
  const skill = findTrialMatrixSkillRoot()
  if (!skill) throw Object.assign(new Error('viz-trial-confrontation-master 技能不可用（build_matrix.py 缺失）'), { docsStatus: 503, code: 'trial_matrix_skill_missing' })
  return { serialized, formats, skill }
}

async function runTrialMatrixFormat({ format, py, skill, inputPath, outputPath, outName, workDir, workId, timeoutMs, signal, cancelled }) {
  if (!py) return { format, ok: false, status: 'error', code: 'office_python_unavailable', error: 'Office Python 无法启动，请修复 Juscite 安装' }
  const scriptDir = join(skill, 'viz-trial-confrontation-master', 'scripts')
  if (format === 'check') {
    const run = await runProcess(py.command, [...py.prefix, join(scriptDir, 'check_claims.py'), inputPath], workDir, timeoutMs ?? WORKER_TIMEOUT_MS, { ...py.env, PYTHONUTF8: '1' }, signal)
    if (signal?.aborted) throw cancelled()
    const detail = `${run.stdout || ''}\n${run.stderr || ''}`.trim(), ok = !run.error && run.exitCode === 0
    return { format, ok, status: ok ? 'ok' : 'error', ...(ok ? {} : { code: 'check_claims_failed', error: run.error || detail.slice(-1200) }), summary: detail.split(/\r?\n/).filter(Boolean).slice(-3).join(' / ') }
  }
  const run = await runProcess(py.command, [...py.prefix, join(scriptDir, 'build_matrix.py'), inputPath, outputPath], workDir, timeoutMs ?? WORKER_TIMEOUT_MS, { ...py.env, PYTHONUTF8: '1' }, signal)
  if (signal?.aborted) throw cancelled()
  const detail = `${run.stderr || ''}${run.stdout ? '\n' + run.stdout : ''}`.trim()
  if (run.error || run.exitCode !== 0 || !existsSync(outputPath)) {
    return { format, ok: false, status: 'error', code: /缺少 Python 包\s+openpyxl|ModuleNotFoundError.*openpyxl/i.test(detail) ? 'missing_dependency' : 'build_matrix_failed', error: run.error || detail.slice(-1200) || 'build_matrix 未产出 XLSX' }
  }
  const bytes = readFileSync(outputPath)
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) return { format, ok: false, status: 'error', code: 'build_matrix_failed', error: 'build_matrix 产物不是有效 XLSX（缺 PK 头）' }
  return { format, ok: true, status: 'ok', filename: outName, path: outputPath, bytes: bytes.length, download: `/trial-matrix-download?file=${encodeURIComponent(workId + '/' + outName)}` }
}

export async function executeTrialMatrixExport(input = {}, { signal, exportRoot, timeoutMs } = {}) {
  const { serialized, formats, skill } = validateTrialMatrixInput(input, exportRoot)
  const workId = `tm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  const workDir = join(resolve(exportRoot), 'trial-matrix', workId)
  mkdirSync(workDir, { recursive: true })
  const inputPath = join(workDir, 'trial-matrix.json')
  writeFileSync(inputPath, serialized, 'utf8')
  const outName = input.filename && String(input.filename).toLowerCase().endsWith('.xlsx') ? String(input.filename).replace(/[\\/:*?"<>|]/g, '_') : '庭审对抗分析表.xlsx'
  const outputPath = join(workDir, outName)
  const cancelled = () => { rmSync(workDir, { recursive: true, force: true }); return Object.assign(new Error('庭审对抗分析表导出已取消（未留半份 XLSX）'), { docsStatus: 499, code: 'trial_matrix_cancelled' }) }
  let python
  const results = []
  try {
    for (const format of formats) {
      if (signal?.aborted) throw cancelled()
      if (python === undefined) python = await findPython(skill, signal)
      if (signal?.aborted) throw cancelled()
      results.push(await runTrialMatrixFormat({ format, py: python, skill, inputPath, outputPath, outName, workDir, workId, timeoutMs, signal, cancelled }))
    }
    if (signal?.aborted) throw cancelled()
    if (!results.some(r => r.ok)) rmSync(workDir, { recursive: true, force: true })
    return { ok: results.some(r => r.ok), results, workId, formats }
  } catch (error) {
    if (error?.code === 'trial_matrix_cancelled') throw error
    if (signal?.aborted) throw cancelled()
    throw error
  }
}

export async function motherTableExecute(resolvedArgs, exec) {
  const flag = (name) => { const idx = resolvedArgs.indexOf(name); return idx >= 0 ? resolvedArgs[idx + 1] : undefined }
  const inputPath = flag('--input'), outputPath = flag('--output')
  if (!inputPath || !outputPath) return errorOutcome('xlsx/mother-table requires args containing: --input, --output')
  if (!outputPath.toLowerCase().endsWith('.xlsx')) return errorOutcome('xlsx/mother-table output must be a .xlsx file (--output)')
  if (!existsSync(inputPath) || !statSync(inputPath).isFile()) return errorOutcome(`viz-chronicle casefile 不存在：${inputPath}`)
  const chronicleRoot = findChronicleSkillRoot()
  if (!chronicleRoot) return errorOutcome('viz-chronicle-master Skill 不可用')
  const cancelled = () => ({ output: { status: 'error', kind: 'xlsx', operation: 'mother-table', stage: 'cancel', error: '文书处理已取消', office_fallback_allowed: false }, isError: true })
  if (exec?.signal?.aborted) return cancelled()
  const work = mkdtempSync(join(tmpdir(), '.juscite-mother-table-')), renderInput = join(work, 'render-input.json'), staged = join(work, 'mother-table.xlsx')
  const bridge = { cwd: work, signal: exec?.signal, skillRoot: chronicleRoot, timeoutMs: WORKER_TIMEOUT_MS }
  const failure = (stage, r) => exec?.signal?.aborted ? cancelled() : ({ output: { status: 'error', kind: 'xlsx', operation: 'mother-table', stage, error: `${stage} 未完成（exit ${r?.exitCode}${r?.error ? '，' + r.error : ''}）${String(r?.stderr || '').trim().slice(-800) ? '：' + String(r?.stderr || '').trim().slice(-800) : ''}`, office_fallback_allowed: false }, isError: true })
  const invoke = async (script, args) => { try { return { result: await runChronicleScript(script, args, bridge) } } catch (e) { return exec?.signal?.aborted ? { cancelled: true } : { result: { stdout: '', stderr: '', exitCode: null, error: errorMessage(e) } } } }
  try {
    for (const [stage, script, args, expectFile] of [['to_render', 'to_render.py', [inputPath, renderInput], renderInput], ['build_xlsx', 'build_xlsx.py', [renderInput, staged], staged], ['cache_formulas', 'cache_formulas.py', [staged], null]]) {
      const run = await invoke(script, args)
      if (run.cancelled) return cancelled()
      if (run.result.error || run.result.exitCode !== 0 || (expectFile && !existsSync(expectFile))) return failure(stage, run.result)
    }
    if (exec?.signal?.aborted) return cancelled()
    mkdirSync(dirname(outputPath), { recursive: true })
    writeFileSync(outputPath, readFileSync(staged))
    return { output: { status: 'ok', kind: 'xlsx', operation: 'mother-table', skill: 'viz-chronicle-master', input: inputPath, output: outputPath, bytes: statSync(outputPath).size, stages: ['to_render.py', 'build_xlsx.py', 'cache_formulas.py'], libreoffice_used: false }, isError: false }
  } finally { rmSync(work, { recursive: true, force: true }) }
}

function validateDocsReviewPaths(input, controlRoot) {
  if (input.operation === 'docling-import' || input.operation === 'sat-segment') {
    const rawPath = typeof input.path === 'string' ? input.path.trim() : ''
    if (!rawPath) throw Object.assign(new Error('缺少 Docling JSON 路径（path）'), { docsStatus: 400 })
    if (!controlRoot) throw Object.assign(new Error('受控目录未提供，拒绝导入'), { docsStatus: 503 })
    const target = resolve(rawPath), root = resolve(controlRoot)
    if (target !== root && !target.startsWith(`${root}${sep}`)) throw Object.assign(new Error('Docling JSON 必须先导入受控目录（ocr-jobs/imports）内'), { docsStatus: 400 })
    if (!target.toLowerCase().endsWith('.json')) throw Object.assign(new Error('仅支持 .json 文件'), { docsStatus: 400 })
  }
  const output = input.operation === 'write' ? input.output_path : undefined
  if (output && (typeof input.path !== 'string' || !input.path.trim())) throw Object.assign(new Error('文书路径必须是非空文本'), { docsStatus: 400 })
  if (output && (!isAbsolute(output) || !output.toLowerCase().endsWith('.docx'))) throw Object.assign(new Error('输出必须是 .docx 绝对路径'), { docsStatus: 400 })
  if (output && (resolve(input.path) === resolve(output) || (existsSync(output) && realpathSync(input.path) === realpathSync(output)))) throw Object.assign(new Error('禁止覆盖原件，请另选输出文件'), { docsStatus: 400 })
  return output
}

export async function executeDocsReview(input, { signal, controlRoot } = {}) {
  if (signal?.aborted) throw new Error('文书处理已取消')
  const skillRoot = documentSkillRoot()
  if (!skillRoot) throw Object.assign(new Error('文书运行环境不可用，请修复 Juscite 安装'), { docsStatus: 503 })
  const python = await findPython(skillRoot, signal)
  if (signal?.aborted) throw new Error('文书处理已取消')
  if (!python) throw Object.assign(new Error('Office Python 无法启动，请修复 Juscite 安装'), { docsStatus: 503 })
  const output = validateDocsReviewPaths(input, controlRoot)
  if (output) mkdirSync(dirname(output), { recursive: true })
  const directory = mkdtempSync(join(output ? dirname(output) : tmpdir(), '.juscite-docs-review-'))
  try {
    const request = join(directory, 'request.json'), response = join(directory, 'response.json'), stagedOutput = join(directory, 'review.docx')
    writeFileSync(request, JSON.stringify(output ? { ...input, output_path: stagedOutput } : input), 'utf8')
    const result = await runProcess(python.command, [...python.prefix, join(dirname(fileURLToPath(import.meta.url)), '..', 'review-worker.py'), request, response], directory, WORKER_TIMEOUT_MS, { ...python.env, PYTHONUTF8: '1' }, signal)
    if (result.error) throw new Error(result.error)
    if (!existsSync(response)) throw new Error(`文书处理未返回结果（exit ${result.exitCode}）：${result.stderr.slice(-1200)}`)
    const payload = JSON.parse(readFileSync(response, 'utf8'))
    if (result.exitCode !== 0 || !payload.ok) throw Object.assign(new Error(payload.error || '文书处理失败'), { docsStatus: payload.status || 400 })
    if (signal?.aborted) throw new Error('文书处理已取消')
    if (output) {
      try { linkSync(stagedOutput, output) } catch (error) {
        if (error.code === 'EEXIST') throw Object.assign(new Error('输出文件已存在，请指定另一个 filename'), { docsStatus: 400 })
        throw error
      }
      payload.path = output
    }
    if (Array.isArray(payload.applied) || Array.isArray(payload.skipped)) {
      payload.items = (Array.isArray(input.comments) ? input.comments : []).map((row, index) => {
        const appliedRow = (payload.applied ?? []).find(i => i.index === index), skippedRow = (payload.skipped ?? []).find(i => i.index === index)
        const src = appliedRow ?? skippedRow ?? {}, search = typeof row?.search === 'string' ? row.search : (typeof row?.target_text === 'string' ? row.target_text : '')
        const base = { id: src.id ?? String(index), segment: src.segment ?? '', range: src.range ?? null, before: search, after: '' }
        return appliedRow ? { ...base, status: 'applied', reason: '' } : { ...base, status: 'skipped', reason: skippedRow?.reason || 'no_result' }
      })
    }
    return payload
  } finally { rmSync(directory, { recursive: true, force: true }) }
}

export async function executeBatesOperation(workerArgs, exec, pdfTools, workspace) {
  const bridge = docsBridgeOf(pdfTools)
  try {
    if (exec?.signal?.aborted) return cancelledOutcome()
    const outIndex = workerArgs.indexOf('--output-dir')
    if (outIndex < 0 || outIndex >= workerArgs.length - 1) throw new Error('pdf/bates requires --output-dir inside exportsDir')
    const outputDir = requireExportsPath(bridge, workerArgs[outIndex + 1], workspace)
    const args = resolveWorkerPathArgs(workerArgs, workspace)
    const idx = args.indexOf('--output-dir')
    if (idx >= 0 && idx < args.length - 1) args[idx + 1] = outputDir
    const skillRoot = documentSkillRoot()
    if (!skillRoot) return errorOutcome('legal-document-formatting Skill is unavailable')
    const python = await findPython(skillRoot, exec?.signal)
    if (!python) return exec?.signal?.aborted ? cancelledOutcome() : errorOutcome('Bundled Office Python runtime is missing or cannot start. Reinstall Juscite; end-user runtime setup is disabled.')
    const result = await runProcess(python.command, [...python.prefix, join(skillRoot, 'scripts', 'skill_runner.py'), 'pdf', 'bates', ...args], skillRoot, WORKER_TIMEOUT_MS, { ...python.env, PYTHONUTF8: '1' }, exec?.signal)
    if (result.error) return { output: { status: 'error', stage: 'runtime', error: result.error, office_fallback_allowed: false }, isError: true }
    const payload = parseWorkerJson(result.stdout)
    if (!payload) return { output: { status: 'error', stage: 'worker', error: (result.stderr || result.stdout || 'document worker returned no JSON').slice(-2400), office_fallback_allowed: false }, isError: true }
    return { output: { ...payload, kind: 'pdf', operation: 'bates' }, isError: result.exitCode !== 0 || payload.status === 'error' || payload.status === 'partial' || !payload.status }
  } catch (error) { return errorOutcome(errorMessage(error)) }
}

function buildDocumentListArgs(workerArgs, bridge, workspace) {
  const outIndex = workerArgs.indexOf('--output'), inputIndex = workerArgs.indexOf('--input')
  if (inputIndex < 0 || inputIndex >= workerArgs.length - 1) throw new Error('docx/document-list requires --input <material root directory>')
  const outputPath = outIndex >= 0 && outIndex < workerArgs.length - 1 ? requireExportsPath(bridge, workerArgs[outIndex + 1], workspace) : undefined
  const inputPath = resolve(resolveWorkspacePath(String(workerArgs[inputIndex + 1]), workspace))
  let isDir = false
  try { isDir = statSync(inputPath).isDirectory() } catch {}
  if (!isDir) throw new Error('docx/document-list --input must be an existing material directory')
  const passthrough = []
  let manifestFile = null
  for (let i = 0; i < workerArgs.length; i += 1) {
    const f = workerArgs[i]
    if (f === '--input') { i += 1; continue }
    if (f === '--output') { passthrough.push(f, outputPath); i += 1; continue }
    if (['--classification', '--manifest', '--sources-meta'].includes(f) && i < workerArgs.length - 1) {
      const resolved = resolve(resolveWorkspacePath(String(workerArgs[i + 1]), workspace))
      if (f === '--manifest') manifestFile = resolved
      passthrough.push(f, resolved); i += 1; continue
    }
    passthrough.push(f)
  }
  if (!manifestFile) {
    if (!bridge || typeof bridge.exportRoot !== 'function') throw new Error('受控导出目录 exportsDir 未接线')
    const manifestDir = join(resolve(String(bridge.exportRoot())), 'document-list', '.manifests')
    mkdirSync(manifestDir, { recursive: true })
    manifestFile = join(manifestDir, `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.json`)
    passthrough.push('--manifest', manifestFile)
  }
  return { inputPath, outputPath, passthrough, manifestFile }
}

export async function executeDocumentListOperation(workerArgs, exec, pdfTools, workspace) {
  const bridge = docsBridgeOf(pdfTools)
  try {
    if (exec?.signal?.aborted) return cancelledOutcome()
    const { inputPath, outputPath, passthrough, manifestFile } = buildDocumentListArgs(workerArgs, bridge, workspace)
    const skillRoot = documentSkillRoot()
    if (!skillRoot) return errorOutcome('legal-document-formatting Skill is unavailable')
    const organizer = join(dirname(skillRoot), 'cn-document-organization', 'scripts', 'organize_document.py')
    if (!existsSync(organizer)) return errorOutcome('cn-document-organization Skill is unavailable (organize_document.py missing)')
    const python = await findPython(skillRoot, exec?.signal)
    if (!python) return exec?.signal?.aborted ? cancelledOutcome() : errorOutcome('Bundled Office Python runtime is missing or cannot start. Reinstall Juscite; end-user runtime setup is disabled.')
    const result = await runProcess(python.command, [...python.prefix, organizer, inputPath, ...passthrough], skillRoot, WORKER_TIMEOUT_MS, { ...python.env, PYTHONUTF8: '1' }, exec?.signal)
    if (result.error) return { output: { status: 'error', stage: 'runtime', error: result.error, office_fallback_allowed: false }, isError: true }
    let payload
    if (existsSync(manifestFile)) { try { payload = JSON.parse(readFileSync(manifestFile, 'utf8')) } catch {} }
    if (!payload || typeof payload.status !== 'string') payload = parseWorkerJson(result.stdout)
    if (!payload) return { output: { status: 'error', stage: 'worker', error: (result.stderr || result.stdout || 'document list worker returned no JSON').slice(-2400), office_fallback_allowed: false }, isError: true }
    const filename = outputPath ? (outputPath.split(/[\\/]/).pop() || 'document_list.docx') : ''
    const output = { ...payload, kind: 'docx', operation: 'document-list', ...(filename ? { filename } : {}) }
    if (outputPath && (payload.status === 'ready' || payload.status === 'partial') && existsSync(outputPath)) {
      const bytes = readFileSync(outputPath)
      if (bytes.length < 5 || bytes.subarray(0, 2).toString('ascii') !== 'PK') return { output: { ...output, status: 'error', error: 'document-list did not produce a readable DOCX' }, isError: true }
      if (bridge && typeof bridge.registerGenerated === 'function') {
        const reg = await bridge.registerGenerated({ filename, contentBase64: bytes.toString('base64'), caseId: typeof exec?.caseId === 'string' ? exec.caseId : '', sourceOf: `document-list:${String(payload.root || '')}|summary=${String(payload.summaryPages ?? '')}|images=${String(payload.image_count ?? '')}`, deliverableBatch: 'document-list' })
        output.documentId = reg?.document?.id ?? reg?.documentId ?? ''; output.revision = reg?.document?.revision ?? reg?.revision ?? ''; output.registered = Boolean(output.documentId)
      } else output.registered = false
    }
    return { output, isError: result.exitCode !== 0 || payload.status === 'error' || !payload.status }
  } catch (error) { return errorOutcome(errorMessage(error)) }
}

export function generateEncryptPassword({ length = 20, upper = true, lower = true, digits = true, symbols = true } = {}) {
  const len = Math.max(16, Math.min(32, Math.floor(Number(length) || 20))), sets = []
  if (upper) sets.push('ABCDEFGHJKLMNPQRSTUVWXYZ')
  if (lower) sets.push('abcdefghijkmnopqrstuvwxyz')
  if (digits) sets.push('23456789')
  if (symbols) sets.push('!@#$%^&*-_=+?')
  if (!sets.length) sets.push('ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789')
  const chars = sets.map(s => s[randomInt(0, s.length)]), all = sets.join('')
  while (chars.length < len) chars.push(all[randomInt(0, all.length)])
  for (let i = chars.length - 1; i > 0; i--) { const j = randomInt(0, i + 1); [chars[i], chars[j]] = [chars[j], chars[i]] }
  return chars.join('')
}

export async function executePdfEncrypt(args, exec) {
  const input = typeof args?.input === 'string' ? args.input.trim() : '', output = typeof args?.output === 'string' ? args.output.trim() : ''
  if (!input || !output) return { output: { status: 'error', code: 'pdf_encrypt_path_required', error: '必须指定 input 与 output 独立副本路径' }, isError: true }
  if (resolve(input) === resolve(output)) return { output: { status: 'error', code: 'pdf_encrypt_same_path', error: '禁止原地覆盖原件，请指定独立输出路径' }, isError: true }
  if (exec?.signal?.aborted) return { output: { status: 'cancelled', code: 'pdf_encrypt_cancelled' }, isError: true }
  if (args?.pdfa === true) return { output: { status: 'error', code: 'pdfa_encrypt_unsupported', error: 'PDF/A 归档标准与加密导出冲突，明确拒绝' }, isError: true }
  const root = documentSkillRoot(), worker = root ? join(root, 'scripts', 'pdf_worker.py') : ''
  if (!root || !existsSync(worker)) return { output: { status: 'dependency_missing', code: 'pdf_worker_missing', error: '未找到 pdf_worker.py' }, isError: true }
  const found = await findPython(root, exec?.signal)
  if (!found) return { output: { status: 'dependency_missing', code: 'office_python_missing', error: '未找到可用 Python 运行时' }, isError: true }
  const userPw = typeof args?.password === 'string' && args.password.length > 0 ? args.password : generateEncryptPassword({ length: 20 })
  const ownerPw = typeof args?.owner_password === 'string' && args.owner_password.length > 0 ? args.owner_password : undefined
  const stdinPayload = JSON.stringify({ userPw, ...(ownerPw ? { ownerPw } : {}), ...(args?.permissions ? { permissions: args.permissions } : {}) })
  try {
    const res = await new Promise((resolvePromise, rejectPromise) => {
      const child = spawn(found.command, [...(found.prefix || []), worker, 'encrypt', '--input', input, '--output', output], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...(found.env || {}), PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8' } })
      let stdout = '', stderr = ''
      const onAbort = () => { try { child.kill() } catch {} }
      exec?.signal?.addEventListener?.('abort', onAbort, { once: true })
      child.stdout.on('data', c => { stdout += c.toString('utf8') })
      child.stderr.on('data', c => { stderr += c.toString('utf8') })
      child.on('error', err => { exec?.signal?.removeEventListener?.('abort', onAbort); rejectPromise(err) })
      child.on('close', code => { exec?.signal?.removeEventListener?.('abort', onAbort); resolvePromise({ code, stdout, stderr }) })
      child.stdin.end(stdinPayload, 'utf8')
    })
    if (exec?.signal?.aborted) return { output: { status: 'cancelled', code: 'pdf_encrypt_cancelled' }, isError: true }
    let parsed = null
    try { parsed = JSON.parse(String(res.stdout || '').trim().split('\n').pop() || '{}') } catch {}
    if (res.code !== 0 || !parsed?.ok) return { output: { status: parsed?.status || 'error', code: parsed?.code || 'pdf_encrypt_failed', error: parsed?.error || res.stderr.slice(0, 400) || '加密导出失败' }, isError: true }
    return { output: { ok: true, status: 'ok', encryption: parsed.encryption, filename: parsed.filename, bytes: parsed.bytes, pages: parsed.pages, tocCount: parsed.tocCount, tocPreserved: parsed.tocPreserved, needsPassword: parsed.needsPassword, sourceRevision: args?.sourceRevision ?? null, notice: '请将密码与加密文件分开保存' } }
  } catch (err) { return { output: { status: 'error', code: 'pdf_encrypt_failed', error: err?.message || String(err) }, isError: true } }
}
