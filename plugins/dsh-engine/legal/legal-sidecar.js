import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, readFile, realpath, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { isValidIsoDate } from './lib/shared.js'
import { auditError } from './citation-audit.js'
import { readLegalSidecarEvidenceGraph, mountLegalSidecarWith } from './lib/legal-sidecar-routes.js'

export { readLegalSidecarEvidenceGraph }
export const mountLegalSidecar = (ctx, opts) => mountLegalSidecarWith(createLegalSidecarService, ctx, opts)

const execute = promisify(execFile)
const here = dirname(fileURLToPath(import.meta.url))
const upstream = join(here, 'upstream', 'legal-sidecar', 'src')
const leafRunner = join(here, 'legal-sidecar-leaf.py')
const releasePattern = /^lawrel_[a-f0-9]{32}$/
const hashPattern = /^[a-f0-9]{64}$/
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const readJson = async path => JSON.parse(await readFile(path, 'utf8'))
const metadata = v => ({ title: v.title ?? null, documentNumber: v.documentNumber ?? null, status: v.status ?? null, effectiveDate: v.effectiveDate ?? null, effectiveTo: v.effectiveTo ?? null, canonicalAuthorityUrl: v.canonicalAuthorityUrl ?? v.sourceUrl ?? null })

function officePython() {
  if (process.env.JUSCITE_OFFICE_PYTHON && existsSync(process.env.JUSCITE_OFFICE_PYTHON)) return process.env.JUSCITE_OFFICE_PYTHON
  for (let root = here; ; root = dirname(root)) {
    for (const assets of [join(root, 'assets'), join(root, 'packaging', 'assets-src')]) {
      const candidate = join(assets, 'office-runtime', 'python', process.platform === 'win32' ? 'python.exe' : 'bin/python3')
      if (existsSync(candidate)) return candidate
    }
    if (root === dirname(root)) break
  }
  throw auditError('legal_sidecar_python_unavailable', '受管 Office Python 未配置', 503)
}

async function legalLeaf(args, { home, signal, request }) {
  try {
    const child = execute(officePython(), ['-u', leafRunner, ...args], {
      cwd: home, env: { ...process.env, LEGAL_SIDECAR_HOME: home, LEGAL_SIDECAR_DB: '', JUSCITE_LEGAL_SIDECAR_SOURCE: upstream, PYTHONPATH: '', PYTHONNOUSERSITE: '1', PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' },
      signal, windowsHide: true, timeout: 120_000, maxBuffer: 4 * 1024 * 1024,
    })
    if (request !== undefined) {
      child.child.stdin.on('error', e => { if (e.code !== 'EPIPE' && e.code !== 'ERR_STREAM_DESTROYED') child.child.kill() })
      child.child.stdin.end(JSON.stringify(request), 'utf8')
    }
    try { return JSON.parse((await child).stdout) }
    catch { throw auditError('legal_sidecar_cli_error', 'LegalSidecar CLI 返回非有效 JSON', 502) }
  } catch (error) {
    if (error.code === 'legal_sidecar_python_unavailable' || error.code === 'legal_sidecar_cli_error' || error.name === 'AbortError') throw error
    if (error.killed && error.signal) throw auditError('legal_sidecar_cli_timeout', 'LegalSidecar CLI 执行超时并已终止进程', 504)
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw auditError('legal_sidecar_cli_error', 'LegalSidecar CLI 输出或 stderr 超限', 502)
    const missing = /(?:ModuleNotFoundError|ImportError): ([^\r\n]*)/.exec(error.stderr ?? '')
    if (missing) throw auditError('legal_sidecar_python_dependency_missing', 'Office Python 依赖缺失：' + missing[1], 503)
    const diag = (error.stderr ?? '').replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '<REDACTED_KEY>').trim().split(/\r?\n/).at(-1) ?? ''
    const detail = /^(?:[\w.]+(?:Error|Exception): |legal_sidecar: )/.test(diag) ? diag : 'LegalSidecar 法律作业未完成'
    const pub = [home, here].reduce((m, p) => m.replaceAll(p, '<受管目录>').replaceAll(p.replaceAll('\\', '/'), '<受管目录>'), detail)
    throw auditError('legal_sidecar_leaf_failed', pub.slice(0, 800), 422)
  }
}

async function trustedPath(root, target, missingAllowed = false) {
  let stat
  try { stat = await lstat(target) } catch (error) {
    if (error.code === 'ENOENT' && missingAllowed) return null
    if (error.code === 'ENOENT') throw auditError('legal_sidecar_input_missing', '找不到已登记的法源输入', 404)
    throw error
  }
  const under = relative(await realpath(root), await realpath(target))
  if ((await lstat(root)).isSymbolicLink() || stat.isSymbolicLink() || under === '..' || under.startsWith('..' + sep) || resolve(root, under) !== resolve(target)) {
    throw auditError('legal_sidecar_path_invalid', '法源输入路径超出受管目录')
  }
  return stat
}

const hasHumanClaims = value => Object.entries(value ?? {}).some(([k, v]) => (v && typeof v === 'object') ? hasHumanClaims(v) : (k === 'reviewerKind' && ['human', 'mixed'].includes(v)) || (k === 'status' && ['verified_current', 'verified_historical'].includes(v)) || (/reviewStatus$/i.test(k) && v === 'human_reviewed') || (k === 'temporalStatus' && v === 'verified') || (k === 'redistributionStatus' && v === 'approved'))

async function inspectSidecarInput({ home, inbox, verifyOperator }, inputId, context) {
  if (typeof inputId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(inputId)) throw auditError('legal_sidecar_invalid_input', '须选已登记的法源输入编号')
  await mkdir(home, { recursive: true })
  if ((await lstat(home)).isSymbolicLink()) throw auditError('legal_sidecar_path_invalid', '法源侧车目录不能是链接')
  const folder = join(inbox, inputId); await trustedPath(home, folder)
  const manifestPath = join(folder, 'manifest.json'); await trustedPath(home, manifestPath)
  const manifestBytes = await readFile(manifestPath), manifest = JSON.parse(manifestBytes)
  if (!Array.isArray(manifest.documents) || manifest.documents.length < 1 || manifest.documents.length > 10000) throw auditError('legal_sidecar_invalid_manifest', '法源清单须包含源文件及其 SHA-256')
  const overlayPath = join(folder, 'overlay.json'), hasOverlay = await trustedPath(home, overlayPath, true)
  const overlayBytes = hasOverlay ? await readFile(overlayPath) : null, overlay = overlayBytes && JSON.parse(overlayBytes)
  const sourceRoot = join(folder, 'sources'), missing = [], changes = [], seen = new Set()
  for (const doc of manifest.documents) {
    if (typeof doc.path !== 'string' || doc.path.split('/').some(p => !p || p === '..' || p === '.') || /[\\:]/.test(doc.path) || !hashPattern.test(doc.sha256 ?? '') || seen.has(doc.path)) throw auditError('legal_sidecar_invalid_manifest', '法源清单路径或 SHA-256 不合法')
    seen.add(doc.path)
    const source = join(sourceRoot, doc.path), file = await trustedPath(home, source, true)
    if (!file) { missing.push(doc.path); continue }
    if (!file.isFile()) throw auditError('legal_sidecar_source_invalid', '法源条目须是文件')
    const digest = createHash('sha256')
    for await (const block of createReadStream(source)) digest.update(block)
    if (digest.digest('hex') !== doc.sha256) throw auditError('legal_sidecar_source_hash_mismatch', '法源文件字节已变更：' + doc.path, 409)
    const patch = overlay?.documents?.find(item => item.sourceSha256 === doc.sha256)
    changes.push({ sourceSha256: doc.sha256, path: doc.path, before: metadata(doc), after: metadata({ ...doc, ...patch }) })
  }
  const manifestSha256 = hash(manifestBytes), overlaySha256 = overlayBytes && hash(overlayBytes)
  if ((hasHumanClaims(manifest) || hasHumanClaims(overlay)) && !await verifyOperator?.({ operation: 'release', inputId, manifestSha256, overlaySha256 }, context)) throw auditError('legal_sidecar_human_review_unavailable', '人工审查来源未验证，无法采用人工或已验证变更', 403)
  return { inputId, sourceRoot, manifestPath, overlayPath: hasOverlay ? overlayPath : null, manifestSha256, overlaySha256, manifestBytes, overlayBytes, missing, changes }
}

async function publishSidecarRelease(env, { inputId, releaseId, allowNeedsOcr }, context, activate) {
  if (env.state.publishing || env.state.reviewing) throw auditError('legal_sidecar_publish_in_progress', '已有发布操作在运行', 409)
  env.state.publishing = true
  try {
    const input = await inspectSidecarInput(env, inputId, context)
    if (input.missing.length) return { status: 'partial', missing: input.missing, inputId }
    await mkdir(env.releases, { recursive: true }); await trustedPath(env.home, env.releases)
    const snapshot = await mkdtemp(join(env.home, 'build-input-'))
    let id, report = null
    try {
      const manifest = join(snapshot, 'manifest.json'); await writeFile(manifest, input.manifestBytes)
      const args = ['build', '--source-root', input.sourceRoot, '--manifest', manifest, '--output-root', env.releases, '--pdf-fallback', 'off']
      if (allowNeedsOcr === true && !activate) args.push('--allow-needs-ocr')
      if (input.overlayBytes) { const ov = join(snapshot, 'overlay.json'); await writeFile(ov, input.overlayBytes); args.push('--review-overlay', ov) }
      const built = await env.runLeaf(args, env.options(context?.signal))
      report = built.report ?? null; id = report?.release_id
      if (!releasePattern.test(id ?? '')) throw auditError('legal_sidecar_invalid_release', '无法确认构建版本', 422)
      const records = join(env.home, 'release-inputs'); await mkdir(records, { recursive: true }); await trustedPath(env.home, records)
      const record = join(records, id)
      if (!await trustedPath(env.home, record, true)) await rename(snapshot, record)
      if (activate) {
        if (releaseId !== id) throw auditError('legal_sidecar_release_changed', '本次输入与所选发布版本不同', 409)
        const current = await inspectSidecarInput(env, inputId, context)
        if (current.missing.length) return { status: 'partial', missing: current.missing, inputId }
        if (current.manifestSha256 !== input.manifestSha256 || current.overlaySha256 !== input.overlaySha256) throw auditError('legal_sidecar_release_changed', '构建期间法源清单或审查覆盖已变更', 409)
        await env.runLeaf(['activate', '--output-root', env.releases, '--release-id', id], env.options(context?.signal))
      }
    } finally { await rm(snapshot, { recursive: true, force: true }) }
    return { status: activate ? 'active' : 'built', releaseId: id, inputId, manifestSha256: input.manifestSha256, overlaySha256: input.overlaySha256, changes: input.changes, ...(report ? { report } : {}) }
  } finally { env.state.publishing = false }
}

function validateResearchRequest(operation, input) {
  const invalid = () => auditError('legal_sidecar_query_invalid', 'LegalSidecar 查询参数不合法'), req = {}
  if (operation === 'research' || operation === 'query-plan') {
    const { query, purpose, as_of, limit, max_chars, document_types } = input
    if (typeof query !== 'string' || !query.trim() || query.length > 8000 || (purpose !== undefined && typeof purpose !== 'string') || (as_of != null && !isValidIsoDate(as_of))) throw invalid()
    Object.assign(req, { query, purpose, as_of })
    if (operation === 'research') {
      if ((limit !== undefined && !Number.isSafeInteger(limit)) || (max_chars !== undefined && !Number.isSafeInteger(max_chars)) || (document_types !== undefined && (!Array.isArray(document_types) || document_types.length > 8 || document_types.some(v => typeof v !== 'string' || v.length > 80)))) throw invalid()
      Object.assign(req, { limit, max_chars, document_types })
    }
  } else if (operation === 'get-segment' || operation === 'verify-segment') {
    const { segment_id, receipt_id, max_chars } = input
    if (typeof segment_id !== 'string' || !segment_id || segment_id.length > 128) throw invalid()
    req.segment_id = segment_id
    if (operation === 'verify-segment') { if (typeof receipt_id !== 'string' || !receipt_id || receipt_id.length > 128) throw invalid(); req.receipt_id = receipt_id }
    else { if (max_chars !== undefined && !Number.isSafeInteger(max_chars)) throw invalid(); req.max_chars = max_chars }
  }
  return req
}

async function runSidecarReview(env, input, context) {
  if (env.state.reviewing || env.state.publishing) throw auditError('legal_sidecar_review_in_progress', '另有审查操作在进行', 409)
  env.state.reviewing = true
  try {
    const { sourceSha256, basis, validFrom, validTo, releaseId } = input
    if (!releasePattern.test(releaseId ?? '') || !hashPattern.test(sourceSha256 ?? '') || !isValidIsoDate(validFrom) || !isValidIsoDate(validTo) || validTo < validFrom || typeof basis !== 'string' || !basis.trim() || basis.length > 2000) throw auditError('legal_sidecar_invalid_review', '须指定发布版本、源哈希、依据和有效期间')
    if (releaseId !== await env.activeRelease()) throw auditError('legal_sidecar_release_changed', '只能审查当前激活版本', 409)
    const authority = await env.verifyOperator?.({ operation: 'admission', sourceSha256, basis, validFrom, validTo, releaseId }, context)
    if (authority && (typeof authority.actor !== 'string' || !authority.actor.trim() || !isValidIsoDate(authority.date))) throw auditError('legal_sidecar_invalid_operator', '人工审查授权缺人员或日期', 403)
    const activeManifest = await readJson(join(env.home, 'release-inputs', releaseId, 'manifest.json'))
    if (!activeManifest.documents.some(d => d.sha256 === sourceSha256)) throw auditError('legal_sidecar_source_missing', '所选来源不属于激活版本', 404)
    const path = join(env.home, 'admissions', releaseId + '.json')
    await mkdir(dirname(path), { recursive: true }); await trustedPath(env.home, dirname(path))
    const { history } = await env.admission(releaseId, validFrom)
    history.push({ sourceSha256, basis, validFrom, validTo, reviewKind: authority ? 'human' : 'ai_precheck', actor: authority?.actor ?? null, reviewDate: authority?.date ?? null, recordedAt: new Date().toISOString() })
    await writeFile(path + '.tmp', JSON.stringify(history)); await rename(path + '.tmp', path)
    return env.admission(releaseId, validFrom)
  } finally { env.state.reviewing = false }
}

async function runVerifySignature(env, input = {}, context) {
  if (input?.privateKey || input?.private_key || input?.keyFile || input?.key_file) throw auditError('legal_sidecar_private_key_forbidden', '验签接口不接受私钥或签名密钥文件', 400)
  const { catalogPath, signaturePath, trustStorePath } = input
  if (typeof catalogPath !== 'string' || !catalogPath.trim() || catalogPath.includes('\0')) throw auditError('legal_sidecar_invalid_input', '须指定有效的目录文件路径')
  const args = ['verify-signature', '--catalog', catalogPath]
  for (const [val, flag, msg] of [[signaturePath, '--signature', '签名文件路径无效'], [trustStorePath, '--trust-store', '信任库文件路径无效']]) {
    if (val === undefined || val === null) continue
    if (typeof val !== 'string' || !val.trim() || val.includes('\0')) throw auditError('legal_sidecar_invalid_input', msg)
    args.push(flag, val)
  }
  context?.signal?.throwIfAborted()
  return env.runLeaf(args, env.options(context?.signal))
}

function buildSidecarExtraOps(env) {
  const resolveReleaseDb = async (releaseId) => {
    if (releaseId !== undefined && releaseId !== null) {
      if (!releasePattern.test(releaseId)) throw auditError('legal_sidecar_invalid_release', '发布版本 ID 格式非法')
      const db = join(env.releases, releaseId, 'legal_sidecar.sqlite3'); await trustedPath(env.home, db)
      return { releaseId, db }
    }
    const active = await env.activeRelease()
    return active ? { releaseId: active, db: join(env.releases, active, 'legal_sidecar.sqlite3') } : null
  }
  const runOnDb = async (cmd, releaseId, request, context) => {
    const target = await resolveReleaseDb(releaseId)
    if (!target) return { available: false, reason: 'legal_sidecar_release_unavailable' }
    context?.signal?.throwIfAborted()
    return { ...(await env.runLeaf([cmd, '--db', target.db], { ...env.options(context?.signal), request })), available: true }
  }
  return {
    verifySignature: (input, ctx) => runVerifySignature(env, input, ctx),
    capabilities: ({ release_id, segment_id, as_of, duties } = {}, ctx) => {
      if (typeof segment_id !== 'string' || !segment_id || segment_id.length > 128) throw auditError('legal_sidecar_query_invalid', 'capabilities 需要合法 segment_id')
      if (as_of != null && !isValidIsoDate(as_of)) throw auditError('legal_sidecar_query_invalid', 'capabilities as_of 日期格式非法')
      if (duties !== undefined && (!Array.isArray(duties) || duties.length > 32 || duties.some(d => typeof d !== 'string' || !d.trim() || d.length > 100))) throw auditError('legal_sidecar_query_invalid', 'capabilities duties 清单非法')
      return runOnDb('capabilities', release_id, { segment_id, ...(as_of != null ? { as_of } : {}), ...(duties !== undefined ? { duties } : {}) }, ctx)
    },
    challengeBuild: ({ release_id, query, purpose, as_of, limit, max_chars, document_types } = {}, ctx) => {
      const req = validateResearchRequest('research', { query, purpose, as_of, limit, max_chars, document_types })
      return runOnDb('challenge-build', release_id, req, ctx)
    },
    challengeReplay: ({ release_id, trace, query_snapshot, expected_as_of } = {}, ctx) => {
      if (!trace || typeof trace !== 'object' || Array.isArray(trace)) throw auditError('legal_sidecar_query_invalid', 'challenge-replay 需要 trace JSON 对象')
      if (expected_as_of != null && !isValidIsoDate(expected_as_of)) throw auditError('legal_sidecar_query_invalid', 'challenge-replay expected_as_of 日期格式非法')
      return runOnDb('challenge-replay', release_id, { trace, ...(query_snapshot !== undefined ? { query_snapshot } : {}), ...(expected_as_of != null ? { expected_as_of } : {}) }, ctx)
    },
  }
}

export function createLegalSidecarService({ dataDir, runLeaf = legalLeaf, verifyOperator }) {
  const home = join(dataDir, 'legal_sidecar'), inbox = join(home, 'inbox'), releases = join(home, 'releases')
  const options = signal => ({ home, signal }), state = { publishing: false, reviewing: false }
  const activeRelease = async () => {
    const pointer = join(home, 'ACTIVE')
    if (!await trustedPath(home, pointer, true)) return null
    const id = (await readFile(pointer, 'utf8')).trim()
    if (!releasePattern.test(id)) throw auditError('legal_sidecar_invalid_release', '激活版本标记无效', 422)
    await trustedPath(home, join(releases, id, 'legal_sidecar.sqlite3'))
    return id
  }
  const admission = async (releaseId, asOf) => {
    const path = join(home, 'admissions', releaseId + '.json'), history = await trustedPath(home, path, true) ? await readJson(path) : []
    const latest = new Map(history.map(r => [r.sourceSha256, r]))
    for (const r of history) if (r.reviewKind === 'human') latest.set(r.sourceSha256, r)
    return { history, current: [...latest.values()].map(r => ({ ...r, admission: r.reviewKind === 'human' && r.validFrom <= asOf && asOf <= r.validTo ? 'verified' : 'unverified' })) }
  }
  const env = { home, inbox, releases, runLeaf, verifyOperator, options, state, activeRelease, admission }
  const research = async (op, { release_id, ...input } = {}, ctx) => {
    const active = await activeRelease()
    if (!active) return { available: false, reason: 'legal_sidecar_release_unavailable' }
    if (release_id !== undefined && release_id !== active) throw auditError('legal_sidecar_release_changed', '所选发布版本已变更', 409)
    const request = validateResearchRequest(op, input); ctx?.signal?.throwIfAborted()
    const result = await runLeaf([op, '--db', join(releases, active, 'legal_sidecar.sqlite3')], { ...options(ctx?.signal), request })
    if (result.release_id !== undefined && result.release_id !== active) throw auditError('legal_sidecar_release_changed', '返回的发布版本与所选发布版本不同', 409)
    if (result.error === 'legal_sidecar_unknown_segment') throw auditError(result.error, '该发布版本中没有此证据段', 404)
    return { ...result, available: true, release_id: active }
  }
  return {
    ...buildSidecarExtraOps(env),
    search: (i, c) => research('research', i, c), getSegment: (i, c) => research('get-segment', i, c),
    verifySegment: (i, c) => research('verify-segment', i, c), verifyRelease: (i, c) => research('verify-release', i, c), queryPlan: (i, c) => research('query-plan', i, c),
    inputs: async () => { await mkdir(home, { recursive: true }); await trustedPath(home, home); await mkdir(inbox, { recursive: true }); await trustedPath(home, inbox); return (await readdir(inbox, { withFileTypes: true })).filter(e => e.isDirectory() && /^[a-zA-Z0-9_-]{1,80}$/.test(e.name)).map(e => e.name) },
    build: (i, c) => publishSidecarRelease(env, i, c, false), activate: (i, c) => publishSidecarRelease(env, i, c, true), review: (i, c) => runSidecarReview(env, i, c),
    query: async ({ query, asOf } = {}, ctx) => {
      const releaseId = await activeRelease()
      if (!releaseId) return { status: 'unconfigured', releaseId: null, humanReviewAvailable: Boolean(verifyOperator) }
      const date = asOf || new Date().toISOString().slice(0, 10)
      if (!isValidIsoDate(date) || (query !== undefined && (typeof query !== 'string' || !query.trim() || query.length > 500))) throw auditError('legal_sidecar_query_invalid', '检索词或查询日期不合法')
      const entries = await admission(releaseId, date)
      if (query === undefined) return { status: 'active', releaseId, ...entries, humanReviewAvailable: Boolean(verifyOperator) }
      return { status: 'active', releaseId, ...entries, result: await runLeaf(['search', '--query=' + query, '--as-of', date, '--limit', '5', '--db', join(releases, releaseId, 'legal_sidecar.sqlite3')], options(ctx?.signal)) }
    },
    evidenceGraph: async (input = {}, ctx) => {
      const releaseId = await activeRelease()
      if (!releaseId) throw auditError('legal_sidecar_release_unavailable', '尚无激活的法源发布版本，无法生成证据引用图', 404)
      if (input?.releaseId !== undefined && input.releaseId !== releaseId) throw auditError('legal_sidecar_release_changed', '所选发布版本已变更', 409)
      const result = await runLeaf(['evidence-graph', '--db', join(releases, releaseId, 'legal_sidecar.sqlite3')], options(ctx?.signal))
      return { ...result, available: true, release_id: result.release_id ?? releaseId }
    },
  }
}
