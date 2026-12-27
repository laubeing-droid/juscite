/**
 * Juscite docs — 文书域工具执行与注册总入口。
 * 模板见 tools/legal-templates.js、问卷见 tools/preferences.js、Python 定位与桥见 tools/python-runtime.js、
 * 专项执行器见 tools/skill-workers.js、工具注册见 tools/register-tools.js。
 * @module juscite-docs-tools
 */
import { readFileSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { TOOLS_WORKER_TIMEOUT_MS as WORKER_TIMEOUT_MS } from './shared/constants.js'
import { str } from './shared/utils.js'
import { documentPreferenceQuestions, normalizeDocumentPreferenceType, runtimePost } from './tools/preferences.js'
import {
  documentSkillEnvironment, documentSkillRoot, errorMessage, findChronicleSkillRoot, findPython,
  findTrialMatrixSkillRoot, parseWorkerJson, prepareDocumentWorkerArgs, resolveWorkerPathArgs,
  runChronicleScript, runProcess,
} from './tools/python-runtime.js'
import {
  executeBatesOperation, executeDocsReview, executeDocumentListOperation, executeTrialMatrixExport,
  generateEncryptPassword, motherTableExecute,
} from './tools/skill-workers.js'
import { registerDocTools as registerAllDocTools } from './tools/register-tools.js'

export {
  normalizeDocumentPreferenceType, documentPreferenceQuestions, runChronicleScript,
  findChronicleSkillRoot, findTrialMatrixSkillRoot, executeTrialMatrixExport,
  executeDocsReview, generateEncryptPassword, documentSkillEnvironment,
}

const MAX_ARG_COUNT = 80, MAX_ARG_CHARS = 4_096, MAX_INLINE_CONTENT_CHARS = 200_000, MAX_PATH_CHARS = 4_096
const HISTORY_PLACEHOLDER_RE = /\[(?:cache hygiene|history-only compression|historical (?:argument|context)(?: note)?)[^\]]*(?:omitted|abbreviated|placeholder|preview)[^\]]*\]/i
const DOCUMENT_PROFILES = new Set(['legal-default', 'academic', 'litigation'])
const DOCUMENT_UNSUPPORTED_MARKER = 'JUSCITE_DOCUMENT_UNSUPPORTED'
const OPERATIONS = {
  docx: new Set(['inspect', 'normalize', 'page', 'replace', 'from-markdown', 'template-fill', 'fields', 'legal-opinion', 'court-filing', 'format-audit', 'format-normalize', 'word-to-markdown', 'document-list']),
  pdf: new Set(['merge-supplement', 'cert-crop', 'inspect', 'images-to-pdf', 'decrypt', 'form-inspect', 'form-fill', 'merge', 'split', 'rotate', 'preview', 'overlay', 'compress', 'from-docx', 'native-export', 'refresh-toc', 'bates', 'outline', 'fields', 'encrypt']),
  xlsx: new Set(['inspect', 'from-json', 'replace', 'mother-table']),
  pptx: new Set(['inspect', 'replace']),
  reference: new Set(['inspect', 'apply']),
  profile: new Set(['profiles', 'apply']),
  legacy: new Set(['convert']),
}
const errorOutcome = (error, extra = {}) => ({ output: { status: 'error', error, ...extra }, isError: true })
const hasArg = (args, name) => { const idx = args.indexOf(name); return idx >= 0 && Boolean(args[idx + 1]) }

function stringArrayArg(value) {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_ARG_COUNT) return null
  const out = []
  for (const item of value) { if (typeof item !== 'string' || item.length > MAX_ARG_CHARS) return null; out.push(item) }
  return out
}

function missingDocumentWorkerArgs(kind, operation, args) {
  const required = []
  if ((kind === 'docx' || kind === 'pdf') && operation === 'fields') required.push('--input')
  if (kind === 'docx' && ['inspect', 'format-audit', 'document-list'].includes(operation)) required.push('--input')
  if (kind === 'docx' && ['normalize', 'page', 'legal-opinion', 'court-filing', 'format-normalize', 'word-to-markdown'].includes(operation)) required.push('--input', '--output')
  if (kind === 'docx' && operation === 'replace') required.push('--input', '--output', '--old', '--new')
  if (kind === 'docx' && operation === 'template-fill') required.push('--input', '--output', '--values')
  if (kind === 'xlsx' && operation === 'inspect') required.push('--input')
  if (kind === 'xlsx' && operation === 'from-json') required.push('--spec', '--output')
  if (kind === 'xlsx' && operation === 'replace') required.push('--input', '--output', '--find', '--replace')
  if (kind === 'xlsx' && operation === 'mother-table') required.push('--input', '--output')
  if (kind === 'pdf' && ['native-export', 'refresh-toc', 'outline'].includes(operation)) required.push('--input', '--output')
  if (kind === 'pdf' && operation === 'bates') required.push('--input')
  return required.filter(flag => !hasArg(args, flag))
}

function validateSkillInput(args) {
  const kind = str(args?.kind), operation = str(args?.operation), workerArgs = stringArrayArg(args?.args)
  const content = args?.content === undefined ? undefined : typeof args.content === 'string' ? args.content : null
  const outputPath = args?.outputPath === undefined ? undefined : typeof args.outputPath === 'string' ? args.outputPath : null
  const profile = args?.profile === undefined ? undefined : typeof args.profile === 'string' ? args.profile : null
  if (content === null) return { err: errorOutcome('content must be a string') }
  if (outputPath === null) return { err: errorOutcome('outputPath must be a string') }
  if (profile === null) return { err: errorOutcome('profile must be a string') }
  if (!kind || !OPERATIONS[kind]) return { err: errorOutcome(`unsupported document worker kind: ${kind || '(empty)'}`) }
  if (!operation || !OPERATIONS[kind].has(operation)) return { err: errorOutcome(`unsupported ${kind} operation: ${operation || '(empty)'}; supported operations: ${[...OPERATIONS[kind]].join(', ')}`) }
  if (!workerArgs) return { err: errorOutcome('args must be a bounded string array') }
  if (content !== undefined) {
    if (content.length > MAX_INLINE_CONTENT_CHARS) return { err: errorOutcome(`content exceeds ${MAX_INLINE_CONTENT_CHARS} characters`) }
    if (!content.trim()) return { err: errorOutcome('content must not be empty for inline document creation') }
    if (HISTORY_PLACEHOLDER_RE.test(content)) return { err: errorOutcome('content contains a history/cache-hygiene placeholder. Send the complete final Markdown正文 verbatim in this call; do not send a preview, omitted/truncated marker, or meta-comment.') }
    if (!(kind === 'docx' && operation === 'from-markdown')) return { err: errorOutcome('inline content is supported only for docx/from-markdown; use open-kimi-ppt for presentation creation') }
    if (!outputPath) return { err: errorOutcome('outputPath is required for inline docx/from-markdown content') }
    if (workerArgs.length > 0) return { err: errorOutcome('args cannot be combined with inline content; use content, outputPath, and profile only') }
  } else if (outputPath !== undefined) return { err: errorOutcome('outputPath is a top-level option only for inline docx/from-markdown; use args otherwise') }
  if (outputPath && (outputPath.length > MAX_PATH_CHARS || !outputPath.toLowerCase().endsWith('.docx'))) return { err: errorOutcome('outputPath must be a bounded .docx path') }
  if (profile && !DOCUMENT_PROFILES.has(profile)) return { err: errorOutcome(`unsupported document profile: ${profile}`) }
  if (profile && (content === undefined || kind !== 'docx')) return { err: errorOutcome('profile is a top-level option only for inline docx/from-markdown; use args for other operations') }
  return { kind, operation, workerArgs, content, outputPath, profile }
}

function validateOperationArgs(kind, operation, workerArgs, content) {
  if (kind === 'docx' && operation === 'from-markdown' && content === undefined && (!hasArg(workerArgs, '--input') || !hasArg(workerArgs, '--output'))) return errorOutcome('docx/from-markdown requires inline content + outputPath, or args containing --input and --output')
  if (kind === 'pdf' && operation === 'from-docx' && (!hasArg(workerArgs, '--input') || !hasArg(workerArgs, '--output'))) return errorOutcome('pdf/from-docx requires args containing --input and --output')
  if (kind === 'pdf' && operation === 'native-export' && (!hasArg(workerArgs, '--input') || !hasArg(workerArgs, '--output'))) return errorOutcome('pdf/native-export requires args containing --input and --output (optional flags: --pdfa --tagged --refresh-toc)')
  if (kind === 'pdf' && operation === 'refresh-toc' && (!hasArg(workerArgs, '--input') || !hasArg(workerArgs, '--output'))) return errorOutcome('pdf/refresh-toc requires args containing --input and --output (both .docx; the source file is never written)')
  if (kind === 'pdf' && operation === 'bates' && (!hasArg(workerArgs, '--input') || !hasArg(workerArgs, '--output-dir'))) return errorOutcome('pdf/bates requires args containing --input (ordered source PDF list or JSON list) and --output-dir inside exportsDir')
  if (kind === 'docx' && operation === 'document-list' && !hasArg(workerArgs, '--input')) return errorOutcome('docx/document-list requires args containing --input (material root directory); --output (docx inside exportsDir) is required unless --prepare-only')
  const missing = missingDocumentWorkerArgs(kind, operation, workerArgs)
  return missing.length ? errorOutcome(`${kind}/${operation} requires args containing: ${missing.join(', ')}`) : null
}

function verifyWorkerPayload(kind, operation, payload) {
  if (kind === 'pdf' && operation === 'from-docx' && payload.status === 'ok') {
    const v = payload.verification && typeof payload.verification === 'object' && !Array.isArray(payload.verification) ? payload.verification : {}
    if (payload.converter !== 'juscite-reportlab-bundled') return 'PDF worker used an untrusted external converter instead of Juscite bundled rendering.'
    if (v.songti_embedded !== true || v.font_program_embedded !== true || v.external_office_used !== false) return 'PDF worker did not prove that the bundled Chinese font was embedded without external Office/PDF software.'
  }
  if (kind === 'pdf' && (operation === 'native-export' || operation === 'refresh-toc') && payload.status === 'ok') {
    const p = typeof payload.path === 'string' ? payload.path : ''
    let bytes = null
    try { bytes = p ? readFileSync(p) : null } catch {}
    const magic = operation === 'native-export' ? '%PDF' : 'PK'
    if (!bytes || bytes.length < 5 || bytes.subarray(0, magic.length).toString('ascii') !== magic) {
      return operation === 'native-export' ? 'native-export did not produce a real PDF at the reported path' : 'refresh-toc did not produce a readable DOCX copy at the reported path'
    }
  }
  return undefined
}

function hasStructuralOfficeFallbackEvidence(detail) {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return false
  return detail.tracked_changes === true || detail.macros === true
    || (typeof detail.spanning_paragraphs === 'number' && detail.spanning_paragraphs > 0)
    || (Array.isArray(detail.keys) && detail.keys.length > 0)
    || (['.doc', '.xls', '.ppt'].includes(detail.legacy_format) && detail.local_conversion_attempted === true)
}

export async function documentSkillExecute(args, exec, pdfTools) {
  const parsed = validateSkillInput(args)
  if (parsed.err) return parsed.err
  const { kind, operation, workerArgs, content, outputPath, profile } = parsed
  const workspace = typeof exec?.workspace === 'string' ? exec.workspace : undefined
  if (kind === 'pdf' && !['from-docx', 'native-export', 'refresh-toc', 'bates', 'outline', 'fields'].includes(operation)) {
    return pdfTools ? pdfTools(args, exec) : errorOutcome('PDF_ENGINE_UNAVAILABLE')
  }
  const argErr = validateOperationArgs(kind, operation, workerArgs, content)
  if (argErr) return argErr
  if (kind === 'xlsx' && operation === 'mother-table') return motherTableExecute(resolveWorkerPathArgs(workerArgs, workspace), exec)
  if (kind === 'pdf' && operation === 'bates') return executeBatesOperation(workerArgs, exec, pdfTools, workspace)
  if (kind === 'docx' && operation === 'document-list') return executeDocumentListOperation(workerArgs, exec, pdfTools, workspace)
  const skillRoot = documentSkillRoot()
  if (!skillRoot) return errorOutcome('legal-document-formatting Skill is unavailable')
  const runner = join(skillRoot, 'scripts', 'skill_runner.py')
  try { if (!statSync(runner).isFile()) throw new Error('managed document Skill runner is missing') } catch (e) { return errorOutcome(errorMessage(e)) }
  const python = await findPython(skillRoot, exec?.signal)
  if (!python) return { output: { status: 'error', stage: 'runtime', error: 'Bundled Office Python runtime is missing or cannot start. Reinstall Juscite; end-user runtime setup is disabled.', office_fallback_allowed: false }, isError: true }
  let prepared
  try { prepared = await prepareDocumentWorkerArgs({ args: workerArgs, content, outputPath, profile, workspace }) } catch (e) { return errorOutcome(errorMessage(e)) }
  const result = await runProcess(python.command, [...python.prefix, runner, kind, operation, ...prepared.workerArgs], skillRoot, WORKER_TIMEOUT_MS, python.env, exec?.signal).finally(prepared.cleanup)
  if (result.error) return { output: { status: 'error', stage: 'runtime', error: result.error, office_fallback_allowed: false }, isError: true }
  const payload = parseWorkerJson(result.stdout)
  if (!payload) return { output: { status: 'error', stage: 'worker', error: (result.stderr || result.stdout || 'document worker returned no JSON').slice(-2_400), office_fallback_allowed: false }, isError: true }
  const verErr = verifyWorkerPayload(kind, operation, payload)
  if (verErr) return { output: { status: 'error', stage: 'verification', error: verErr, office_fallback_allowed: false }, isError: true }
  if (typeof payload.fallback_ticket === 'string' && payload.fallback_ticket) { try { unlinkSync(payload.fallback_ticket) } catch {} }
  delete payload.fallback_ticket; delete payload.fallback
  let fallbackAvailable = false
  if (payload.status === 'unsupported' && payload.marker === DOCUMENT_UNSUPPORTED_MARKER && hasStructuralOfficeFallbackEvidence(payload.detail)) {
    const reason = str(payload.reason), threadId = str(exec?.threadId)
    if (reason && exec?.turnId && threadId) {
      try { const res = await runtimePost('/v1/runtime/office-fallback/mark', { threadId, turnId: exec.turnId, reason, operation: str(payload.operation) || operation }); fallbackAvailable = res.status === 200 && res.body?.marked === true } catch {}
    }
  }
  return { output: { ...payload, kind, ...(fallbackAvailable ? { fallback_available: true } : { office_fallback_allowed: false }) }, isError: result.exitCode !== 0 || payload.status === 'error' || payload.status === 'unsupported' || !payload.status }
}

export function registerDocTools(ctx, pdfTools, docSummaries, briefFace, redactTools) {
  return registerAllDocTools(ctx, documentSkillExecute, pdfTools, docSummaries, briefFace, redactTools)
}
