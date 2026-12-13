import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, readFile, realpath, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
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
    return JSON.parse((await child).stdout)
  } catch (error) {
    if (error.code === 'legal-sidecar_python_unavailable' || error.name === 'AbortError') throw error
    const missing = /(?:ModuleNotFoundError|ImportError): ([^\r\n]*)/.exec(error.stderr ?? '')
    if (missing) throw auditError('legal-sidecar_python_dependency_missing', 'Office Python 依赖缺失：' + missing[1], 503)
    const diagnostic = (error.stderr ?? '').trim().split(/\r?\n/).at(-1) ?? ''
    const detail = /^[\w.]+(?:Error|Exception): /.test(diagnostic) ? diagnostic : 'legal-sidecar 法律作业未完成'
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
  async function publish({ inputId, releaseId }, context, activate) {
    if (publishing || reviewing) throw auditError('legal-sidecar_publish_in_progress', '已有发布操作在运行', 409)
    publishing = true
    try {
      const input = await inspect(inputId, context)
      if (input.missing.length) return { status: 'partial', missing: input.missing, inputId }
      await mkdir(releases, { recursive: true })
      await trustedPath(home, releases)
      const snapshot = await mkdtemp(join(home, 'build-input-'))
      let id
      try {
        const manifest = join(snapshot, 'manifest.json')
        await writeFile(manifest, input.manifestBytes)
        const args = ['build', '--source-root', input.sourceRoot, '--manifest', manifest, '--output-root', releases, '--pdf-fallback', 'off']
        if (input.overlayBytes) {
          const overlay = join(snapshot, 'overlay.json')
          await writeFile(overlay, input.overlayBytes)
          args.push('--review-overlay', overlay)
        }
        const built = await runLeaf(args, options(context?.signal))
        id = built.report?.release_id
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
        manifestSha256: input.manifestSha256, overlaySha256: input.overlaySha256, changes: input.changes }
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

  return {
    search: (input, context) => research('research', input, context),
    getSegment: (input, context) => research('get-segment', input, context),
    verifySegment: (input, context) => research('verify-segment', input, context),
    verifyRelease: (input, context) => research('verify-release', input, context),
    queryPlan: (input, context) => research('query-plan', input, context),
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
  }
}
