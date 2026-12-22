import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, readFile, realpath, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { DatabaseSync } from 'node:sqlite'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { auditError } from './citation-audit.js'

const execute = promisify(execFile)
const here = dirname(fileURLToPath(import.meta.url))
const upstream = join(here, 'upstream', 'legal-sidecar', 'src')
const leafRunner = join(here, 'legal-sidecar-leaf.py')
const releasePattern = /^lawrel_[a-f0-9]{32}$/
const hashPattern = /^[a-f0-9]{64}$/
const dateValid = value => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) &&
  !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value

function officePython() {
  if (process.env.JUSCITE_OFFICE_PYTHON && existsSync(process.env.JUSCITE_OFFICE_PYTHON)) return process.env.JUSCITE_OFFICE_PYTHON
  for (let root = here; ; root = dirname(root)) {
    for (const assets of [join(root, 'assets'), join(root, 'packaging', 'assets-src')]) {
      const candidate = join(assets, 'office-runtime', 'python', process.platform === 'win32' ? 'python.exe' : 'bin/python3')
      if (existsSync(candidate)) return candidate
    }
    if (root === dirname(root)) break
  }
  throw auditError('legal-sidecar_python_unavailable', '受管 Office Python 未配置', 503)
}

async function legalLeaf(args, { home, signal, request }) {
  try {
    const child = execute(officePython(), ['-u', leafRunner, ...args], {
      cwd: home, env: { ...process.env, legal-sidecar_HOME: home, legal-sidecar_DB: '', JUSCITE_legal-sidecar_SOURCE: upstream, PYTHONPATH: '',
        PYTHONNOUSERSITE: '1', PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' },
      signal, windowsHide: true, timeout: 120_000, maxBuffer: 4 * 1024 * 1024,
    })
    if (request !== undefined) {
      // The process promise reports exits, timeouts and aborts. A child that
      // closes stdin early may also emit EPIPE while the request is being sent.
      const input = child.child.stdin
      input.on('error', error => {
        if (error.code !== 'EPIPE' && error.code !== 'ERR_STREAM_DESTROYED') child.child.kill()
      })
      input.end(JSON.stringify(request), 'utf8')
    }
    const rawStdout = (await child).stdout
    try {
      return JSON.parse(rawStdout)
    } catch {
      throw auditError('legal-sidecar_cli_error', 'legal-sidecar CLI 返回非有效 JSON', 502)
    }
  } catch (error) {
    if (error.code === 'legal-sidecar_python_unavailable' || error.code === 'legal-sidecar_cli_error' || error.name === 'AbortError') throw error
    if (error.killed && error.signal) {
      throw auditError('legal-sidecar_cli_timeout', 'legal-sidecar CLI 执行超时并已终止进程', 504)
    }
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
      throw auditError('legal-sidecar_cli_error', 'legal-sidecar CLI 输出或 stderr 超限', 502)
    }
    const missing = /(?:ModuleNotFoundError|ImportError): ([^\r\n]*)/.exec(error.stderr ?? '')
    if (missing) throw auditError('legal-sidecar_python_dependency_missing', 'Office Python 依赖缺失：' + missing[1], 503)
    const diagnostic = (error.stderr ?? '').replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '<REDACTED_KEY>').trim().split(/\r?\n/).at(-1) ?? ''
    const detail = /^(?:[\w.]+(?:Error|Exception): |legal-sidecar: )/.test(diagnostic) ? diagnostic : 'legal-sidecar 法律作业未完成'
    const publicDetail = [home, here].reduce((message, path) => message
      .replaceAll(path, '<受管目录>')
      .replaceAll(path.replaceAll('\\', '/'), '<受管目录>'), detail)
    throw auditError('legal-sidecar_leaf_failed', publicDetail.slice(0, 800), 422)
  }
}

async function trustedPath(root, target, missingAllowed = false) {
  let stat
  try { stat = await lstat(target) } catch (error) {
    if (error.code === 'ENOENT' && missingAllowed) return null
    if (error.code === 'ENOENT') throw auditError('legal-sidecar_input_missing', '找不到已登记的法源输入', 404)
    throw error
  }
  const under = relative(await realpath(root), await realpath(target))
  if ((await lstat(root)).isSymbolicLink() || stat.isSymbolicLink() || under === '..' || under.startsWith('..' + sep) || resolve(root, under) !== resolve(target)) {
    throw auditError('legal-sidecar_path_invalid', '法源输入路径超出受管目录')
  }
  return stat
}

const metadata = value => ({
  title: value.title ?? null, documentNumber: value.documentNumber ?? null, status: value.status ?? null,
  effectiveDate: value.effectiveDate ?? null, effectiveTo: value.effectiveTo ?? null,
  canonicalAuthorityUrl: value.canonicalAuthorityUrl ?? value.sourceUrl ?? null,
})
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const json = async path => JSON.parse(await readFile(path, 'utf8'))

export function createlegal-sidecarService({ dataDir, runLeaf = legalLeaf, verifyOperator }) {
  const home = join(dataDir, 'legal-sidecar')
  const inbox = join(home, 'inbox')
  const releases = join(home, 'releases')
  let publishing = false
  let reviewing = false
  const options = signal => ({ home, signal })
  async function inspect(inputId, context) {
    if (typeof inputId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(inputId)) {
      throw auditError('legal-sidecar_invalid_input', '须选已登记的法源输入编号')
    }
    await mkdir(home, { recursive: true })
    if ((await lstat(home)).isSymbolicLink()) throw auditError('legal-sidecar_path_invalid', '法源侧车目录不能是链接')
    const folder = join(inbox, inputId)
    await trustedPath(home, folder)
    const manifestPath = join(folder, 'manifest.json')
    await trustedPath(home, manifestPath)
    const manifestBytes = await readFile(manifestPath)
    const manifest = JSON.parse(manifestBytes)
    if (!Array.isArray(manifest.documents) || manifest.documents.length < 1 || manifest.documents.length > 10000) {
      throw auditError('legal-sidecar_invalid_manifest', '法源清单须包含源文件及其 SHA-256')
    }
    const overlayPath = join(folder, 'overlay.json')
    const hasOverlay = await trustedPath(home, overlayPath, true)
    const overlayBytes = hasOverlay ? await readFile(overlayPath) : null
    const overlay = overlayBytes && JSON.parse(overlayBytes)
    const sourceRoot = join(folder, 'sources')
    const missing = []
    const changes = []
    const seen = new Set()
    for (const doc of manifest.documents) {
      if (typeof doc.path !== 'string' || doc.path.split('/').some(part => !part || part === '..' || part === '.') ||
          /[\\:]/.test(doc.path) || !hashPattern.test(doc.sha256 ?? '') || seen.has(doc.path)) {
        throw auditError('legal-sidecar_invalid_manifest', '法源清单路径或 SHA-256 不合法')
      }
      seen.add(doc.path)
      const source = join(sourceRoot, doc.path)
      const file = await trustedPath(home, source, true)
      if (!file) { missing.push(doc.path); continue }
      if (!file.isFile()) throw auditError('legal-sidecar_source_invalid', '法源条目须是文件')
      const digest = createHash('sha256')
      for await (const block of createReadStream(source)) digest.update(block)
      if (digest.digest('hex') !== doc.sha256) throw auditError('legal-sidecar_source_hash_mismatch', '法源文件字节已变更：' + doc.path, 409)
      const patch = overlay?.documents?.find(item => item.sourceSha256 === doc.sha256)
      changes.push({ sourceSha256: doc.sha256, path: doc.path, before: metadata(doc), after: metadata({ ...doc, ...patch }) })
    }
    const manifestSha256 = hash(manifestBytes)
    const overlaySha256 = overlayBytes && hash(overlayBytes)
    const claims = value => Object.entries(value ?? {}).some(([key, item]) => {
      if (item && typeof item === 'object') return claims(item)
      return (key === 'reviewerKind' && ['human', 'mixed'].includes(item)) ||
        (key === 'status' && ['verified_current', 'verified_historical'].includes(item)) ||
        (/reviewStatus$/i.test(key) && item === 'human_reviewed') ||
        (key === 'temporalStatus' && item === 'verified') || (key === 'redistributionStatus' && item === 'approved')
    })
    if ((claims(manifest) || claims(overlay)) &&
        !await verifyOperator?.({ operation: 'release', inputId, manifestSha256, overlaySha256 }, context)) {
      throw auditError('legal-sidecar_human_review_unavailable', '人工审查来源未验证，无法采用人工或已验证变更', 403)
    }
    return { inputId, sourceRoot, manifestPath, overlayPath: hasOverlay ? overlayPath : null, manifestSha256, overlaySha256, manifestBytes, overlayBytes, missing, changes }
  }
  async function publish({ inputId, releaseId, allowNeedsOcr }, context, activate) {
    if (publishing || reviewing) throw auditError('legal-sidecar_publish_in_progress', '已有发布操作在运行', 409)
    publishing = true
    try {
      const input = await inspect(inputId, context)
      if (input.missing.length) return { status: 'partial', missing: input.missing, inputId }
      await mkdir(releases, { recursive: true })
      await trustedPath(home, releases)
      const snapshot = await mkdtemp(join(home, 'build-input-'))
      let id
      let report = null
      try {
        const manifest = join(snapshot, 'manifest.json')
        await writeFile(manifest, input.manifestBytes)
        const args = ['build', '--source-root', input.sourceRoot, '--manifest', manifest, '--output-root', releases, '--pdf-fallback', 'off']
        if (allowNeedsOcr === true && !activate) args.push('--allow-needs-ocr')
        if (input.overlayBytes) {
          const overlay = join(snapshot, 'overlay.json')
          await writeFile(overlay, input.overlayBytes)
          args.push('--review-overlay', overlay)
        }
        const built = await runLeaf(args, options(context?.signal))
        report = built.report ?? null
        id = report?.release_id
        if (!releasePattern.test(id ?? '')) throw auditError('legal-sidecar_invalid_release', '无法确认构建版本', 422)
        const records = join(home, 'release-inputs')
        await mkdir(records, { recursive: true })
        await trustedPath(home, records)
        const record = join(records, id)
        if (!await trustedPath(home, record, true)) {
          await rename(snapshot, record)
        }
        if (activate) {
          if (releaseId !== id) throw auditError('legal-sidecar_release_changed', '本次输入与所选发布版本不同', 409)
          const current = await inspect(inputId, context)
          if (current.missing.length) return { status: 'partial', missing: current.missing, inputId }
          if (current.manifestSha256 !== input.manifestSha256 || current.overlaySha256 !== input.overlaySha256) {
            throw auditError('legal-sidecar_release_changed', '构建期间法源清单或审查覆盖已变更', 409)
          }
          await runLeaf(['activate', '--output-root', releases, '--release-id', id], options(context?.signal))
        }
      } finally {
        await rm(snapshot, { recursive: true, force: true })
      }
      return { status: activate ? 'active' : 'built', releaseId: id, inputId,
        manifestSha256: input.manifestSha256, overlaySha256: input.overlaySha256, changes: input.changes,
        ...(report ? { report } : {}) }
    } finally { publishing = false }
  }
  async function activeRelease() {
    const pointer = join(home, 'ACTIVE')
    if (!await trustedPath(home, pointer, true)) return null
    const id = (await readFile(pointer, 'utf8')).trim()
    if (!releasePattern.test(id)) throw auditError('legal-sidecar_invalid_release', '激活版本标记无效', 422)
    await trustedPath(home, join(releases, id, 'legal-sidecar.sqlite3'))
    return id
  }
  async function admission(releaseId, asOf) {
    const path = join(home, 'admissions', releaseId + '.json')
    const history = await trustedPath(home, path, true) ? await json(path) : []
    const latest = new Map(history.map(row => [row.sourceSha256, row]))
    for (const row of history) if (row.reviewKind === 'human') latest.set(row.sourceSha256, row)
    return { history, current: [...latest.values()].map(row => ({
      ...row, admission: row.reviewKind === 'human' && row.validFrom <= asOf && asOf <= row.validTo ? 'verified' : 'unverified',
    })) }
  }
  async function review(input, context) {
    if (reviewing || publishing) throw auditError('legal-sidecar_review_in_progress', '另有审查操作在进行', 409)
    reviewing = true
    try {
      const { sourceSha256, basis, validFrom, validTo, releaseId } = input
      if (!releasePattern.test(releaseId ?? '') || !hashPattern.test(sourceSha256 ?? '') ||
          !dateValid(validFrom) || !dateValid(validTo) || validTo < validFrom ||
          typeof basis !== 'string' || !basis.trim() || basis.length > 2000) {
        throw auditError('legal-sidecar_invalid_review', '须指定发布版本、源哈希、依据和有效期间')
      }
      if (releaseId !== await activeRelease()) throw auditError('legal-sidecar_release_changed', '只能审查当前激活版本', 409)
      const authority = await verifyOperator?.({ operation: 'admission', sourceSha256, basis, validFrom, validTo, releaseId }, context)
      if (authority && (typeof authority.actor !== 'string' || !authority.actor.trim() || !dateValid(authority.date))) {
        throw auditError('legal-sidecar_invalid_operator', '人工审查授权缺人员或日期', 403)
      }
      const activeManifest = await json(join(home, 'release-inputs', releaseId, 'manifest.json'))
      if (!activeManifest.documents.some(doc => doc.sha256 === sourceSha256)) {
        throw auditError('legal-sidecar_source_missing', '所选来源不属于激活版本', 404)
      }
      const path = join(home, 'admissions', releaseId + '.json')
      await mkdir(dirname(path), { recursive: true })
      await trustedPath(home, dirname(path))
      const { history } = await admission(releaseId, validFrom)
      history.push({ sourceSha256, basis, validFrom, validTo, reviewKind: authority ? 'human' : 'ai_precheck',
        actor: authority?.actor ?? null, reviewDate: authority?.date ?? null, recordedAt: new Date().toISOString() })
      await writeFile(path + '.tmp', JSON.stringify(history))
      await rename(path + '.tmp', path)
      return admission(releaseId, validFrom)
    } finally { reviewing = false }
  }

  async function research(operation, { release_id, ...input } = {}, context) {
    const active = await activeRelease()
    if (!active) return { available: false, reason: 'legal-sidecar_release_unavailable' }
    if (release_id !== undefined && release_id !== active) {
      throw auditError('legal-sidecar_release_changed', '所选发布版本已变更', 409)
    }
    const invalid = () => auditError('legal-sidecar_query_invalid', 'legal-sidecar 查询参数不合法')
    const request = {}
    if (operation === 'research' || operation === 'query-plan') {
      const { query, purpose, as_of, limit, max_chars, document_types } = input
      if (typeof query !== 'string' || !query.trim() || query.length > 8000 ||
          (purpose !== undefined && typeof purpose !== 'string') ||
          (as_of != null && !dateValid(as_of))) throw invalid()
      Object.assign(request, { query, purpose, as_of })
      if (operation === 'research') {
        if ((limit !== undefined && !Number.isSafeInteger(limit)) ||
            (max_chars !== undefined && !Number.isSafeInteger(max_chars)) ||
            (document_types !== undefined && (!Array.isArray(document_types) || document_types.length > 8 ||
              document_types.some(value => typeof value !== 'string' || value.length > 80)))) throw invalid()
        Object.assign(request, { limit, max_chars, document_types })
      }
    } else if (operation === 'get-segment' || operation === 'verify-segment') {
      const { segment_id, receipt_id, max_chars } = input
      if (typeof segment_id !== 'string' || !segment_id || segment_id.length > 128) throw invalid()
      request.segment_id = segment_id
      if (operation === 'verify-segment') {
        if (typeof receipt_id !== 'string' || !receipt_id || receipt_id.length > 128) throw invalid()
        request.receipt_id = receipt_id
      } else {
        if (max_chars !== undefined && !Number.isSafeInteger(max_chars)) throw invalid()
        request.max_chars = max_chars
      }
    }
    context?.signal?.throwIfAborted()
    const result = await runLeaf([operation, '--db', join(releases, active, 'legal-sidecar.sqlite3')],
      { ...options(context?.signal), request })
    if (result.release_id !== undefined && result.release_id !== active) {
      throw auditError('legal-sidecar_release_changed', '返回的发布版本与所选发布版本不同', 409)
    }
    if (result.error === 'legal-sidecar_unknown_segment') {
      throw auditError(result.error, '该发布版本中没有此证据段', 404)
    }
    return { ...result, available: true, release_id: active }
  }

  async function resolveReleaseDb(releaseId) {
    if (releaseId !== undefined && releaseId !== null) {
      if (!releasePattern.test(releaseId)) throw auditError('legal-sidecar_invalid_release', '发布版本 ID 格式非法')
      const db = join(releases, releaseId, 'legal-sidecar.sqlite3')
      await trustedPath(home, db)
      return { releaseId, db }
    }
    const active = await activeRelease()
    if (!active) return null
    return { releaseId: active, db: join(releases, active, 'legal-sidecar.sqlite3') }
  }

  async function verifySignature(input = {}, context) {
    if (input?.privateKey || input?.private_key || input?.keyFile || input?.key_file) {
      throw auditError('legal-sidecar_private_key_forbidden', '验签接口不接受私钥或签名密钥文件', 400)
    }
    const { catalogPath, signaturePath, trustStorePath } = input
    if (typeof catalogPath !== 'string' || !catalogPath.trim() || catalogPath.includes('\0')) {
      throw auditError('legal-sidecar_invalid_input', '须指定有效的目录文件路径')
    }
    const args = ['verify-signature', '--catalog', catalogPath]
    if (signaturePath !== undefined && signaturePath !== null) {
      if (typeof signaturePath !== 'string' || !signaturePath.trim() || signaturePath.includes('\0')) {
        throw auditError('legal-sidecar_invalid_input', '签名文件路径无效')
      }
      args.push('--signature', signaturePath)
    }
    if (trustStorePath !== undefined && trustStorePath !== null) {
      if (typeof trustStorePath !== 'string' || !trustStorePath.trim() || trustStorePath.includes('\0')) {
        throw auditError('legal-sidecar_invalid_input', '信任库文件路径无效')
      }
      args.push('--trust-store', trustStorePath)
    }
    context?.signal?.throwIfAborted()
    return runLeaf(args, options(context?.signal))
  }

  async function capabilities({ release_id, segment_id, as_of, duties } = {}, context) {
    if (typeof segment_id !== 'string' || !segment_id || segment_id.length > 128) {
      throw auditError('legal-sidecar_query_invalid', 'capabilities 需要合法 segment_id')
    }
    if (as_of != null && !dateValid(as_of)) {
      throw auditError('legal-sidecar_query_invalid', 'capabilities as_of 日期格式非法')
    }
    if (duties !== undefined && (!Array.isArray(duties) || duties.length > 32 || duties.some(d => typeof d !== 'string' || !d.trim() || d.length > 100))) {
      throw auditError('legal-sidecar_query_invalid', 'capabilities duties 清单非法')
    }
    const target = await resolveReleaseDb(release_id)
    if (!target) return { available: false, reason: 'legal-sidecar_release_unavailable' }
    context?.signal?.throwIfAborted()
    const result = await runLeaf(['capabilities', '--db', target.db], {
      ...options(context?.signal),
      request: { segment_id, ...(as_of != null ? { as_of } : {}), ...(duties !== undefined ? { duties } : {}) },
    })
    return { ...result, available: true }
  }

  async function challengeBuild({ release_id, query, purpose, as_of, limit, max_chars, document_types } = {}, context) {
    if (typeof query !== 'string' || !query.trim() || query.length > 8000 ||
        (purpose !== undefined && typeof purpose !== 'string') ||
        (as_of != null && !dateValid(as_of)) ||
        (limit !== undefined && !Number.isSafeInteger(limit)) ||
        (max_chars !== undefined && !Number.isSafeInteger(max_chars)) ||
        (document_types !== undefined && (!Array.isArray(document_types) || document_types.length > 8 || document_types.some(v => typeof v !== 'string' || v.length > 80)))) {
      throw auditError('legal-sidecar_query_invalid', 'challenge-build 参数不合法')
    }
    const target = await resolveReleaseDb(release_id)
    if (!target) return { available: false, reason: 'legal-sidecar_release_unavailable' }
    context?.signal?.throwIfAborted()
    const result = await runLeaf(['challenge-build', '--db', target.db], {
      ...options(context?.signal),
      request: { query, purpose, as_of, limit, max_chars, document_types },
    })
    return { ...result, available: true }
  }

  async function challengeReplay({ release_id, trace, query_snapshot, expected_as_of } = {}, context) {
    if (!trace || typeof trace !== 'object' || Array.isArray(trace)) {
      throw auditError('legal-sidecar_query_invalid', 'challenge-replay 需要 trace JSON 对象')
    }
    if (expected_as_of != null && !dateValid(expected_as_of)) {
      throw auditError('legal-sidecar_query_invalid', 'challenge-replay expected_as_of 日期格式非法')
    }
    const target = await resolveReleaseDb(release_id)
    if (!target) return { available: false, reason: 'legal-sidecar_release_unavailable' }
    context?.signal?.throwIfAborted()
    const result = await runLeaf(['challenge-replay', '--db', target.db], {
      ...options(context?.signal),
      request: { trace, ...(query_snapshot !== undefined ? { query_snapshot } : {}), ...(expected_as_of != null ? { expected_as_of } : {}) },
    })
    return { ...result, available: true }
  }

  return {
    search: (input, context) => research('research', input, context),
    getSegment: (input, context) => research('get-segment', input, context),
    verifySegment: (input, context) => research('verify-segment', input, context),
    verifyRelease: (input, context) => research('verify-release', input, context),
    queryPlan: (input, context) => research('query-plan', input, context),
    verifySignature,
    capabilities,
    challengeBuild,
    challengeReplay,
    async inputs() {
      await mkdir(home, { recursive: true })
      await trustedPath(home, home)
      await mkdir(inbox, { recursive: true })
      await trustedPath(home, inbox)
      return (await readdir(inbox, { withFileTypes: true }))
        .filter(entry => entry.isDirectory() && /^[a-zA-Z0-9_-]{1,80}$/.test(entry.name)).map(entry => entry.name)
    },
    build: (input, context) => publish(input, context, false),
    activate: (input, context) => publish(input, context, true),
    review,
    async query({ query, asOf } = {}, context) {
      const releaseId = await activeRelease()
      if (!releaseId) return { status: 'unconfigured', releaseId: null, humanReviewAvailable: Boolean(verifyOperator) }
      const date = asOf || new Date().toISOString().slice(0, 10)
      if (!dateValid(date) || (query !== undefined && (typeof query !== 'string' || !query.trim() || query.length > 500))) {
        throw auditError('legal-sidecar_query_invalid', '检索词或查询日期不合法')
      }
      const entries = await admission(releaseId, date)
      if (query === undefined) return { status: 'active', releaseId, ...entries, humanReviewAvailable: Boolean(verifyOperator) }
      const result = await runLeaf(['search', '--query=' + query, '--as-of', date, '--limit', '5',
        '--db', join(releases, releaseId, 'legal-sidecar.sqlite3')], options(context?.signal))
      return { status: 'active', releaseId, ...entries, result }
    },
    /** P09-W06 A0256：当前激活 release 的 legal_edges 证据引用图（无 LLM，纯 derive_relations）。 */
    async evidenceGraph(input = {}, context) {
      const releaseId = await activeRelease()
      if (!releaseId) throw auditError('legal-sidecar_release_unavailable', '尚无激活的法源发布版本，无法生成证据引用图', 404)
      if (input?.releaseId !== undefined && input.releaseId !== releaseId) {
        throw auditError('legal-sidecar_release_changed', '所选发布版本已变更', 409)
      }
      const result = await runLeaf(['evidence-graph', '--db', join(releases, releaseId, 'legal-sidecar.sqlite3')], options(context?.signal))
      return { ...result, available: true, release_id: result.release_id ?? releaseId }
    },
  }
}

/**
 * P09-W06（A0256 证据引用图）：挂 legal/legal-sidecar 只读路由与工具。
 * 优先用调用方传入的 db（现法律 release relations 表 = legal_edges 所在 SQLite）；
 * 未传时走当前激活 release 并调用固定 Python leaf（derive_relations_from_release_rows）。
 * 无 LLM、无模糊实体匹配；validity 恒 UNKNOWN，不写现行效力结论。
 */
export function readlegal-sidecarEvidenceGraph(source) {
  const external = typeof source !== 'string' && source && typeof source.prepare === 'function'
  const database = external ? source : new DatabaseSync(String(source), { readOnly: true })
  try {
    const tables = new Set(database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name))
    if (!tables.has('legal_edges')) throw auditError('legal-sidecar_evidence_graph_invalid', '法源发布库缺少 legal_edges 关系表', 422)
    let releaseId = null
    if (tables.has('metadata')) {
      for (const row of database.prepare('SELECT key, value FROM metadata').all()) {
        if (row.key === 'release_id' || row.key === 'releaseId') releaseId = row.value
      }
    }
    const documents = new Map()
    if (tables.has('documents')) {
      for (const row of database.prepare('SELECT document_id, title, document_number FROM documents').all()) {
        documents.set(String(row.document_id), { id: String(row.document_id), label: String(row.title ?? row.document_id), kind: 'law', documentNumber: row.document_number ?? null })
      }
    }
    const select = tables.has('segments')
      ? `SELECT e.relation_id, e.subject_document_id, e.predicate, e.object_document_id, e.provenance_segment_id,
           e.evidence_sha256, e.derivation, e.review_status, e.valid_from, e.valid_to,
           s.text AS segment_text, s.article_label AS article_label
         FROM legal_edges e LEFT JOIN segments s ON s.segment_id = e.provenance_segment_id ORDER BY e.relation_id`
      : `SELECT e.relation_id, e.subject_document_id, e.predicate, e.object_document_id, e.provenance_segment_id,
           e.evidence_sha256, e.derivation, e.review_status, e.valid_from, e.valid_to
         FROM legal_edges e ORDER BY e.relation_id`
    const RELATION_TYPES = new Set(['cites', 'amends', 'repeals', 'replaces', 'implements', 'exception_to'])
    const rows = database.prepare(select).all()
    const relations = []
    for (const row of rows) {
      if (!RELATION_TYPES.has(row.predicate) || !row.subject_document_id || !row.object_document_id || row.subject_document_id === row.object_document_id) continue
      const evidence = { documentId: row.subject_document_id, locator: row.article_label || row.provenance_segment_id || '', quote: String(row.segment_text ?? '').slice(0, 4000) }
      if (row.article_label) evidence.article = row.article_label
      relations.push({
        relationId: row.relation_id, source: row.subject_document_id, target: row.object_document_id,
        label: row.predicate, type: row.predicate, evidence: [evidence],
        evidence_sha256: row.evidence_sha256, derivation: row.derivation, review_status: row.review_status,
        valid_from: row.valid_from ?? null, valid_to: row.valid_to ?? null,
      })
    }
    const nodeIds = new Set(relations.flatMap((relation) => [relation.source, relation.target]))
    const nodes = [...nodeIds].sort().map((id) => documents.get(id) ?? { id, label: id, kind: 'law' })
    return {
      schema: 'juscite.legal-sidecar-evidence-graph/v1', release_id: releaseId, llm: false, validity: 'UNKNOWN',
      note: '无 LLM 的精确引用证据图；谓词为确定性推断，不表示法源现行效力，status 未经判定。',
      nodes, edges: relations, relations, count: relations.length,
    }
  } finally {
    if (!external) database.close()
  }
}

export function mountlegal-sidecar(ctx, { db } = {}) {
  const dataDir = join(process.env.JUSCITE_DATA_DIR || join(process.cwd(), '.data'), 'legal')
  const service = createlegal-sidecarService({ dataDir })
  const evidenceGraph = async (input = {}, context = {}) => {
    if (db !== undefined && db !== null) return readlegal-sidecarEvidenceGraph(db)
    return service.evidenceGraph(input, context)
  }
  ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-legal/legal-sidecar/evidence-graph', methods: ['GET', 'HEAD'], requestBody: 'buffered',
    async fetch(request) {
      try {
        const result = await evidenceGraph({ releaseId: new URL(request.url).searchParams.get('release_id') ?? undefined }, { signal: request.signal })
        return new Response(request.method === 'HEAD' ? null : JSON.stringify(result), {
          status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
        })
      } catch (error) {
        return Response.json({ ok: false, error: error.code ?? 'legal-sidecar_evidence_graph_failed', message: error.message }, { status: error.status ?? 500 })
      }
    },
  }), 'juscite-legal: /api/juscite-legal/legal-sidecar/evidence-graph')
  ctx.tools.register(defineTool({
    name: 'legal-sidecar_evidence_graph',
    description: '读取当前激活法源发布版本的证据引用图（无 LLM 的精确文档引用推导，边带原段定位；谓词不等于法源现行效力）。',
    policy: 'auto',
    parameters: {},
    execute: (args, exec) => evidenceGraph(args ?? {}, { signal: exec?.signal }),
    presentCall: () => ({ card: 'generic', title: '证据引用图', kind: 'read' }),
  }))
  // P13-W171（A0255/A0197/A0194/A0257）：五件 legal-sidecar 法源证据链工具（复用同一 service 实例；无私钥入参）。
  ctx.tools.register(defineTool({
    name: 'legal-sidecar_build_release',
    description: '从已登记的法源清单构建不可变法律 release（字节级 manifest 与 build report）；不自动激活。',
    policy: 'on-request',
    parameters: {
      inputId: { type: 'string', required: true, description: '受管 inbox 内的法源输入编号。' },
      allowNeedsOcr: { type: 'boolean', description: '显式允许构建含需 OCR 页的候选 release（该版本仍禁止激活）。' },
    },
    execute: (args, exec) => service.build(args ?? {}, { signal: exec?.signal }),
    presentCall: () => ({ card: 'generic', title: '构建法源 release', kind: 'other' }),
  }))
  ctx.tools.register(defineTool({
    name: 'legal-sidecar_activate_release',
    description: '校验并激活指定不可变法律 release；含需 OCR 或坏段时拒绝激活且原 ACTIVE 不变。',
    policy: 'on-request',
    parameters: {
      inputId: { type: 'string', required: true, description: '受管 inbox 内的法源输入编号。' },
      releaseId: { type: 'string', required: true, description: '待激活的 release ID（lawrel_...）。' },
    },
    execute: (args, exec) => service.activate(args ?? {}, { signal: exec?.signal }),
    presentCall: () => ({ card: 'generic', title: '激活法源 release', kind: 'other' }),
  }))
  ctx.tools.register(defineTool({
    name: 'legal-sidecar_verify_signature',
    description: '离线验证法源目录的 Ed25519 分离签名与受信公钥库（不接受私钥；通过仅代表发布者/字节身份，不代表法效准确）。',
    policy: 'auto',
    parameters: {
      catalogPath: { type: 'string', required: true, description: '待验目录文件路径。' },
      signaturePath: { type: 'string', description: '分离签名文件路径（缺省为 <catalogPath>.sig）。' },
      trustStorePath: { type: 'string', description: '受信公钥库 JSON 路径（缺省为随包官方信任库）。' },
    },
    execute: (args, exec) => service.verifySignature(args ?? {}, { signal: exec?.signal }),
    presentCall: () => ({ card: 'generic', title: '验签法源目录', kind: 'read' }),
  }))
  ctx.tools.register(defineTool({
    name: 'legal-sidecar_capabilities',
    description: '从已验证 release 读取法源段的六面证据能力与义务缺口（OCR 未复核标 review_required，超 reviewed_on 标 unverified，不代表法律准确）。',
    policy: 'auto',
    parameters: {
      segment_id: { type: 'string', required: true, description: '法源段 ID（seg_...）。' },
      release_id: { type: 'string', description: '指定 release ID（缺省使用当前 ACTIVE）。' },
      as_of: { type: 'string', description: '评估日期 YYYY-MM-DD。' },
      duties: { type: 'array', description: '待检查义务清单（如 primary_rule、temporal_status_version）。', items: { type: 'string' } },
    },
    execute: (args, exec) => service.capabilities(args ?? {}, { signal: exec?.signal }),
    presentCall: () => ({ card: 'generic', title: '法源证据能力', kind: 'read' }),
  }))
  ctx.tools.register(defineTool({
    name: 'legal-sidecar_challenge',
    description: '对已验证 release 构建（mode=build）或回放（mode=replay）七类确定性挑战轨迹；仅表达取证谓词/未决，法律判断 UNKNOWN。',
    policy: 'on-request',
    parameters: {
      mode: { type: 'string', required: true, enum: ['build', 'replay'], description: 'build 或 replay。' },
      release_id: { type: 'string', description: '指定 release ID（缺省使用当前 ACTIVE）。' },
      query: { type: 'string', description: 'mode=build 时的检索查询词。' },
      purpose: { type: 'string', description: 'mode=build 时的检索目的。' },
      as_of: { type: 'string', description: 'mode=build 时的评估日期 YYYY-MM-DD。' },
      limit: { type: 'integer', description: 'mode=build 时的结果上限。' },
      max_chars: { type: 'integer', description: 'mode=build 时的字符上限。' },
      trace: { type: 'object', additionalProperties: true, description: 'mode=replay 时的挑战 trace 对象。' },
      query_snapshot: { type: 'object', additionalProperties: true, description: 'mode=replay 时绑定的不可变查询快照。' },
      expected_as_of: { type: 'string', description: 'mode=replay 时的预期评估日期 YYYY-MM-DD。' },
    },
    execute: (args, exec) => {
      const { mode, ...rest } = args ?? {}
      if (mode === 'build') return service.challengeBuild(rest, { signal: exec?.signal })
      if (mode === 'replay') return service.challengeReplay(rest, { signal: exec?.signal })
      throw auditError('legal-sidecar_query_invalid', 'legal-sidecar_challenge mode 须为 build 或 replay')
    },
    presentCall: () => ({ card: 'generic', title: '法源挑战回放', kind: 'read' }),
  }))
  return { evidenceGraph, service }
}
