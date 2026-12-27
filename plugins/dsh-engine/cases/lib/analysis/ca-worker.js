import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { reject } from '../../communication.js'
import { NamedApiError } from '../shared.js'

const ANALYSIS_WORKER = fileURLToPath(new URL('../../analysis-worker.py', import.meta.url))
const PLUGIN_DIR = dirname(ANALYSIS_WORKER)
const OPINION_TIMEOUT_MS = 60_000
const WORKER_STATUSES = [400, 404, 409, 422, 500, 502, 503]

function walkAncestorDirs(startDir, visit) {
  for (let dir = startDir; ; dir = dirname(dir)) {
    visit(dir)
    if (dir === dirname(dir)) break
  }
}

function bundledPythonPaths() {
  const list = []
  if (process.env.JUSCITE_OFFICE_PYTHON && existsSync(process.env.JUSCITE_OFFICE_PYTHON)) list.push(process.env.JUSCITE_OFFICE_PYTHON)
  walkAncestorDirs(PLUGIN_DIR, (dir) => {
    for (const rel of [['python.exe'], ['bin', 'python3']]) {
      const p = join(dir, 'packaging', 'assets-src', 'office-runtime', 'python', ...rel)
      if (existsSync(p)) list.push(p)
    }
  })
  return list
}

export const opinionPythonCandidates = () => [...bundledPythonPaths(), process.platform === 'win32' ? 'py -3' : 'python3']

function reasoningPythonCandidates() {
  const out = [], seen = new Set()
  const add = (command, prefix = []) => {
    const value = typeof command === 'string' ? command.trim() : ''
    const id = value + '\u0000' + prefix.join('\u0000')
    if (value && !seen.has(id)) { seen.add(id); out.push({ command: value, prefix }) }
  }
  for (const path of bundledPythonPaths()) add(path)
  for (const envPy of [process.env.JUSCITE_SKILL_PYTHON, process.env.JUSCITE_PYTHON, process.env.JUSCITE_OCR_PYTHON]) add(envPy)
  add(process.platform === 'win32' ? 'python' : 'python3'); add('python')
  if (process.platform === 'win32') add('py', ['-3'])
  return out
}

function reasoningAddonSiteFor(command) {
  if (process.env.REASONING_ADDON_SITE && existsSync(process.env.REASONING_ADDON_SITE)) return process.env.REASONING_ADDON_SITE
  const candidates = []
  if (command && existsSync(command)) {
    const base = dirname(command)
    candidates.push(join(base, '..', 'addons', 'legal-reasoning', 'py311-site'), join(base, '..', '..', 'addons', 'legal-reasoning', 'py311-site'))
  }
  walkAncestorDirs(PLUGIN_DIR, (dir) => candidates.push(join(dir, 'packaging', 'assets-src', 'office-runtime', 'addons', 'legal-reasoning', 'py311-site')))
  for (const candidate of candidates) { try { if (existsSync(candidate)) return candidate } catch { /* continue */ } }
  return ''
}

function spawnPythonWorker({ command, prefix = [], args, env = {}, stdin, timeoutMs, signal, maxBuf = 64_000 }) {
  return new Promise((resolveResult) => {
    if (signal?.aborted) return resolveResult({ code: -1, stdout: '', stderrTail: 'aborted', timedOut: false, aborted: true })
    let stdout = '', stderr = '', settled = false, timedOut = false, aborted = false, child
    try {
      child = spawn(command, [...prefix, ...args], { env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8', ...env }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    } catch (error) {
      return resolveResult({ code: -1, stdout: '', stderrTail: String(error?.message ?? error).slice(-600), timedOut: false, aborted: false, spawnFailed: true })
    }
    const append = (cur, chunk) => { const next = cur + (Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)); return next.length <= maxBuf ? next : next.slice(-maxBuf) }
    child.stdout?.on('data', (c) => { stdout = append(stdout, c) })
    child.stderr?.on('data', (c) => { stderr = append(stderr, c) })
    child.stdin?.on('error', () => {}); child.stdin?.end(stdin)
    const onAbort = () => { aborted = true; try { child.kill() } catch {} }
    const finish = (res) => { if (!settled) { settled = true; clearTimeout(timer); signal?.removeEventListener?.('abort', onAbort); resolveResult(res) } }
    const timer = setTimeout(() => { timedOut = true; try { child.kill() } catch {} }, timeoutMs)
    signal?.addEventListener?.('abort', onAbort, { once: true })
    child.on('error', (error) => finish({ code: -1, stdout, stderrTail: append(stderr, String(error?.message ?? error)).slice(-600), timedOut, aborted, spawnFailed: error?.code === 'ENOENT' }))
    child.on('close', (code) => finish({ code: code ?? -1, stdout, stderrTail: stderr, timedOut, aborted }))
  })
}

/** P04-W06 pure IO worker boundary: one JSON request line in, one JSON result line out. */
export async function runPureWorker(op, params = {}, options = {}) {
  if (typeof op !== 'string' || !op.trim()) throw new NamedApiError('worker_failed', '缺少 worker op', 500)
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 60_000
  const stdin = JSON.stringify({ op, ...(params && typeof params === 'object' ? params : {}) }) + '\n'
  let lastFailure = ''
  for (const candidate of reasoningPythonCandidates()) {
    const site = reasoningAddonSiteFor(candidate.command)
    const result = await spawnPythonWorker({ command: candidate.command, prefix: candidate.prefix, args: [ANALYSIS_WORKER], env: site ? { REASONING_ADDON_SITE: site } : {}, stdin, timeoutMs, signal: options.signal, maxBuf: 64_000 })
    if (result.spawnFailed) { lastFailure = result.stderrTail; continue }
    if (result.aborted) throw new NamedApiError('analysis_cancelled', '纯函数 worker 已取消', 409)
    if (result.timedOut) throw new NamedApiError('worker_failed', `纯函数 worker 超时（${timeoutMs}ms）`, 500)
    if (result.code !== 0) throw new NamedApiError('worker_failed', `纯函数 worker 退出 ${result.code}：${String(result.stderrTail || '').trim().slice(-300) || `exit ${result.code}`}`, 500)
    const lines = String(result.stdout || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    if (!lines.length) {
      const summary = String(result.stderrTail || '').trim().slice(-300)
      throw new NamedApiError('worker_failed', `纯函数 worker 未返回结果行${summary ? '：' + summary : ''}`, 500)
    }
    let parsed
    try { parsed = JSON.parse(lines.at(-1)) } catch { throw new NamedApiError('worker_failed', `纯函数 worker 输出坏行：${lines.at(-1).slice(0, 200)}`, 500) }
    if (!parsed || typeof parsed !== 'object') throw new NamedApiError('worker_failed', '纯函数 worker 输出不是 JSON 对象', 500)
    return parsed
  }
  throw new NamedApiError('worker_failed', `无法启动受管 Python（${lastFailure.slice(-200) || 'no candidate'}）`, 500)
}

const requireJsonObj = (value, label) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) reject('invalid_request', `${label} 须为 JSON 对象`, 400)
  return value
}

async function runAnalysisWorkerCommand(deps, input, { badPattern, command, inputKey, inputLabel, rawInputs, baseContext, failCode, label, timeoutMsg, abortMsg, failMsg }) {
  const caseId = typeof input.caseId === 'string' ? input.caseId.trim() : ''
  if (!caseId || badPattern.test(caseId)) reject('invalid_request', '需要合法的 caseId', 400)
  const caseRow = deps.db.prepare('SELECT * FROM cases WHERE id = ?').get(caseId)
  if (!caseRow || caseRow.deleted_at) reject('case_missing', '案件不存在', 404)
  if (input.signal?.aborted) reject('opinion_render_aborted', abortMsg, 503)
  const payloadInputs = requireJsonObj(rawInputs, inputLabel)
  const caseContext = requireJsonObj(input.caseContext ?? input.case_context ?? {}, 'caseContext')
  const template = requireJsonObj(input.template ?? {}, 'template')
  const request = {
    command, case_context: { ...baseContext(caseId, caseRow), ...caseContext }, [inputKey]: payloadInputs, template,
    source_revision: String(input.sourceRevision ?? input.source_revision ?? caseRow.revision ?? ''),
    ...(input.snapshot && typeof input.snapshot === 'object' ? { snapshot: input.snapshot } : {}),
  }
  const parts = String(deps.launcher || '').trim().split(/\s+/).filter(Boolean)
  const result = parts.length
    ? await spawnPythonWorker({ command: parts[0], prefix: parts.slice(1), args: [ANALYSIS_WORKER], stdin: JSON.stringify(request), timeoutMs: deps.timeoutMs, signal: input.signal, maxBuf: 32_000 })
    : { code: -1, stdout: '', stderrTail: 'python launcher is empty', timedOut: false, aborted: false }
  if (result.timedOut) reject('opinion_render_timeout', timeoutMsg, 503)
  if (result.aborted) reject('opinion_render_aborted', abortMsg, 503)
  const text = String(result.stdout || '').trim()
  if (!text) reject(failCode, `${label} worker 未返回结果（exit ${result.code}；${String(result.stderrTail || '').slice(-200)}）`, 502)
  let parsed
  try { parsed = JSON.parse(text) } catch { reject(failCode, `${label} worker 返回非 JSON（exit ${result.code}）`, 502) }
  if (!parsed || parsed.ok !== true) reject(parsed?.code || failCode, String(parsed?.error || failMsg), Number.isInteger(parsed?.status) && WORKER_STATUSES.includes(parsed.status) ? parsed.status : 502)
  if (typeof parsed.content !== 'string' || !parsed.content.trim()) reject(failCode, `${label} worker 未返回正文`, 502)
  if (parsed.source_revision === undefined || !parsed.snapshot || typeof parsed.snapshot !== 'object') reject(failCode, `${label} worker 未明确源 revision/当前快照`, 502)
  return { caseId, caseRow, template, payloadInputs, parsed }
}

async function renderOpinion(deps, input = {}) {
  const { caseId, caseRow, template, parsed } = await runAnalysisWorkerCommand(deps, input, {
    badPattern: /[\\/\0]/, command: 'render-opinion', inputKey: 'confirmed_inputs', inputLabel: 'confirmedInputs',
    rawInputs: input.confirmedInputs ?? input.confirmed_inputs,
    baseContext: (id, r) => ({ caseId: id, case_title: r.title || '', claimant: r.party || '', respondent: '', case_summary: r.summary || '' }),
    failCode: 'opinion_render_failed', label: '报告', timeoutMsg: '报告渲染超时，未生成文书', abortMsg: '报告渲染已中止，未生成文书', failMsg: '报告渲染失败',
  })
  const title = String(input.title || template.title || (`法律分析报告${caseRow.title ? '：' + caseRow.title : ''}`)).trim()
  const created = await deps.docs.createDocument({ caseId, title, content: parsed.content, artifact_role: 'deliverable', source_of: `case-opinion:${caseId}`, note: `源 revision ${parsed.source_revision}；仅按已确认输入组稿，法律依据与结论未核验` })
  if (!created || typeof created.id !== 'string' || !Number.isSafeInteger(Number(created.revision)) || Number(created.revision) < 1) reject('opinion_document_failed', 'docs 未返回文书版本', 502)
  const stored = typeof deps.docs.getDocument === 'function' ? await deps.docs.getDocument(created.id, Number(created.revision)) : created
  if (!stored || stored.id !== created.id || stored.content !== parsed.content) reject('opinion_document_mismatch', '生成文书版本内容与渲染结果不一致', 502)
  return {
    ok: true, caseId, title: stored.title || title, documentId: created.id, revision: Number(created.revision),
    source: { documentId: created.id, revision: Number(created.revision), sourceRevision: parsed.source_revision, snapshot: parsed.snapshot },
    content: parsed.content, report: parsed.report ?? null, gaps: Array.isArray(parsed.gaps) ? parsed.gaps : [], quality: parsed.quality ?? null,
    legalVerified: parsed.legal_verified === true, verificationNote: parsed.report?.verification_note ?? '章节标题齐全不等于法律已核；法律依据与结论须承办律师核验。',
  }
}

async function composeReviewDraft(deps, input = {}) {
  const { caseId, payloadInputs, parsed } = await runAnalysisWorkerCommand(deps, input, {
    badPattern: /[\/\0]/, command: 'review-draft', inputKey: 'draft_inputs', inputLabel: 'draftInputs',
    rawInputs: input.draftInputs ?? input.draft_inputs ?? input.confirmedInputs ?? input.confirmed_inputs,
    baseContext: (id, r) => ({ caseId: id, case_title: r.title || '', stage: r.stage || '', case_summary: r.summary || '' }),
    failCode: 'review_draft_failed', label: '阅卷', timeoutMsg: '阅卷草稿组稿超时，未生成文书', abortMsg: '阅卷草稿组稿已中止，未生成文书', failMsg: '阅卷草稿组稿失败',
  })
  const pending = Array.isArray(parsed.pending) ? parsed.pending : (Array.isArray(parsed.gaps) ? parsed.gaps : [])
  return {
    ok: true, caseId, content: parsed.content, pending, gaps: pending, sections: parsed.sections ?? parsed.draft?.sections ?? null,
    quality: parsed.quality ?? null, legalVerified: parsed.legal_verified === true,
    source: { sourceRevision: parsed.source_revision, snapshot: parsed.snapshot }, scope: parsed.draft?.scope ?? payloadInputs.scope ?? '',
  }
}

async function persistDraft(deps, input = {}) {
  const caseId = typeof input.caseId === 'string' ? input.caseId.trim() : ''
  if (!caseId || /[\/\0]/.test(caseId)) reject('invalid_request', '需要合法的 caseId', 400)
  const content = typeof input.content === 'string' ? input.content : ''
  if (content.trim() === '') reject('invalid_request', '阅卷草稿正文不能为空', 400)
  if (!deps.docs || typeof deps.docs.saveReviewDraft !== 'function') reject('docs_draft_route_missing', 'docs 未提供阅卷草稿落库路由（docs/case-review/draft）', 503)
  const gaps = Array.isArray(input.gaps) ? input.gaps : (Array.isArray(input.pending) ? input.pending : [])
  const documentId = typeof input.documentId === 'string' ? input.documentId.trim() : ''
  const expectedRaw = input.expectedRevision ?? input.expected_revision
  if (documentId !== '' && (expectedRaw === undefined || expectedRaw === null || !Number.isSafeInteger(Number(expectedRaw)) || Number(expectedRaw) < 1))
    reject('case_review_revision_required', '修改阅卷草稿须带读取时 expectedRevision', 400)
  const payload = {
    caseId, title: typeof input.title === 'string' && input.title.trim() ? input.title.trim() : `阅卷报告草稿：${caseId}`,
    content, scope: input.scope ?? '', gaps, sourceRevision: input.sourceRevision ?? input.source_revision ?? null,
    ...(documentId !== '' ? { documentId, expectedRevision: Number(expectedRaw) } : {}),
    ...(typeof input.note === 'string' && input.note.trim() ? { note: input.note.trim() } : {}),
  }
  const saved = await deps.docs.saveReviewDraft(payload)
  if (!saved || typeof saved.documentId !== 'string' || saved.documentId === '' || !Number.isSafeInteger(Number(saved.revision)) || Number(saved.revision) < 1)
    reject('docs_draft_failed', 'docs 未返回真实文书 documentId/revision', 502)
  const revision = Number(saved.revision)
  if (typeof deps.docs.getDocument === 'function') {
    const stored = await deps.docs.getDocument(saved.documentId, revision)
    if (!stored || stored.id !== saved.documentId || Number(stored.revision) !== revision || stored.content !== saved.content)
      reject('docs_draft_mismatch', '阅卷草稿持久化回读与 docs 版本不一致', 502)
  }
  return {
    ok: true, caseId, created: saved.created === true, documentId: saved.documentId, revision, content: saved.content,
    scope: saved.scope ?? payload.scope, gaps: saved.gaps ?? gaps, sourceRevision: saved.sourceRevision ?? payload.sourceRevision,
    source: { documentId: saved.documentId, revision, sourceRevision: saved.sourceRevision ?? payload.sourceRevision }, legalVerified: false,
  }
}

/** docs 服务注入面：{createDocument, getDocument, updateDocument}（index.js 从 comms.internal 适配）。 */
export function createCaseAnalysisService({ db, docs, python, timeoutMs = OPINION_TIMEOUT_MS, now = Date.now } = {}) {
  if (!db || typeof db.prepare !== 'function') throw new Error('createCaseAnalysisService 需要 db')
  if (!docs || typeof docs.createDocument !== 'function') throw new Error('createCaseAnalysisService 需要 docs')
  const deps = { db, docs, launcher: typeof python === 'string' && python.trim() ? python : opinionPythonCandidates()[0], timeoutMs }
  return { renderOpinion: (i) => renderOpinion(deps, i), composeReviewDraft: (i) => composeReviewDraft(deps, i), persistDraft: (i) => persistDraft(deps, i), opinionPythonCandidates, now }
}
