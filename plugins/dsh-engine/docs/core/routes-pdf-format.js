// PDF export, renditions, docx-pdf, write/export, format-audit/normalize/reference, word-to-md, export & clean-export routes.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { documentSkillExecute } from '../tools.js'
import { inspectDocxBoundary } from '../docx.js'
import { validateDocx } from '../upstream/doc-bridge/docx-validation.js'
import { normalizeDocxZipPaths } from '../upstream/review-anchor/convert.js'
import { convertDocxToPdf } from '../docx-pdf.js'
import { cleanForExport } from '../docx-metadata.js'
import { DOCX_MIME, MAX_BYTES, PDF_MIME } from '../shared/constants.js'
import { str, docsError } from '../shared/utils.js'
import { newDocsId } from './schemas.js'
import { buildContentDisposition, extractDocxParagraphs, safeExportName } from './zip-docx.js'

export function formatWorkerScript() {
  if (process.env.JUSCITE_DOCX_WORKER) return process.env.JUSCITE_DOCX_WORKER
  let dir = dirname(fileURLToPath(import.meta.url))
  for (let i = 0; i < 10; i++) {
    const cand = join(dir, 'packaging', 'assets-src', 'skills', 'legal_document_formatting', 'scripts', 'docx_worker.py')
    if (existsSync(cand)) return cand
    const parent = dirname(dir); if (parent === dir) break; dir = parent
  }
  return undefined
}

export function runFormatWorkerCli(opts, config = {}) {
  return new Promise((res) => {
    const launcher = String(process.env.JUSCITE_OFFICE_PYTHON || (typeof config?.pythonLauncher === 'string' && config.pythonLauncher.trim() ? config.pythonLauncher : '') || (process.platform === 'win32' ? 'py -3' : 'python3')).trim()
    const parts = launcher.split(/\s+/).filter(Boolean)
    if (!parts.length) return res({ code: -1, stdout: '', stderrTail: 'python launcher is empty', timedOut: false })
    let stdout = '', stderr = '', settled = false, timedOut = false, child
    try {
      child = spawn(parts[0], [...parts.slice(1), '-X', 'utf8', ...opts.args], { ...(opts.cwd ? { cwd: opts.cwd } : {}), env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    } catch (e) { return res({ code: -1, stdout: '', stderrTail: String(e?.message ?? e).slice(-600), timedOut: false }) }
    const append = (cur, chunk) => { const n = cur + (Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk); return n.length <= 16_000 ? n : n.slice(-16_000) }
    child.stdout?.on('data', (c) => { stdout = append(stdout, c) })
    child.stderr?.on('data', (c) => { stderr = append(stderr, c) })
    child.stdin?.on('error', () => {}); child.stdin?.end()
    const finish = (r) => { if (settled) return; settled = true; clearTimeout(timer); res(r) }
    const timer = setTimeout(() => { timedOut = true; try { child.kill() } catch {} }, opts.timeoutMs ?? 300_000)
    child.on('error', (e) => finish({ code: -1, stdout, stderrTail: append(stderr, String(e?.message ?? e)).slice(-600), timedOut }))
    child.on('close', (code) => finish({ code: code ?? -1, stdout, stderrTail: stderr, timedOut }))
  })
}

function resolveDocTarget(body, docs, docxService, json, staleMsg = '文书已有新版本，请重新读取后再操作') {
  const docId = str(body.documentId ?? body.document_id ?? body.id)
  if (!docId) return { error: json({ ok: false, error: '缺少文书 id' }, 400) }
  const doc = docs.getDocument(docId)
  if (body.expected_revision != null && body.expected_revision !== '' && Number(body.expected_revision) !== doc.revision) return { error: json({ ok: false, error: staleMsg }, 409) }
  const rev = body.revision == null || body.revision === '' ? undefined : Number(body.revision)
  if (rev !== undefined && (!Number.isSafeInteger(rev) || rev < 1)) return { error: json({ ok: false, error: '来源版本号无效' }, 400) }
  return { doc, docId, rev, opened: docxService.open({ documentId: docId, ...(rev !== undefined ? { revision: rev } : {}) }) }
}

async function handlePdfExport(request, { db, dbPath, docs, docxService, json }) {
  const b = (await request.json()) ?? {}, docId = str(b.documentId ?? b.document_id ?? b.id)
  if (!docId) return json({ ok: false, error: '缺少文书 id' }, 400)
  const doc = docs.getDocument(docId)
  if (b.expected_revision != null && b.expected_revision !== '' && Number(b.expected_revision) !== doc.revision) return json({ ok: false, error: '文书已有新版本，请重新读取后再导出' }, 409)
  let sourceRev = b.revision == null || b.revision === '' ? undefined : Number(b.revision)
  const snapId = str(b.draftSnapshotId ?? b.draft_snapshot_id)
  if (snapId) {
    const snap = db.prepare('SELECT document_id, revision FROM doc_versions WHERE id = ?').get(snapId)
    if (!snap || snap.document_id !== docId) return json({ ok: false, error: '指定的文书快照不存在' }, 404)
    sourceRev = Number(snap.revision)
  }
  if (sourceRev !== undefined && (!Number.isSafeInteger(sourceRev) || sourceRev < 1)) return json({ ok: false, error: '来源版本号无效' }, 400)
  const opened = docxService.open({ documentId: docId, ...(sourceRev !== undefined ? { revision: sourceRev } : {}) }), rev = Number(opened.revision)
  const pdfa = b.pdfa === true || b.pdfa === '1', tagged = b.tagged === true || b.tagged === '1', refreshToc = b.refreshToc === true || b.refreshToc === '1'
  const kind = (pdfa && tagged ? 'pdf-a+tagged' : pdfa ? 'pdf-a' : tagged ? 'pdf-tagged' : 'pdf') + (refreshToc ? '+toc' : '')
  const workDir = join(dirname(dbPath), 'exports', 'pdf-export'); mkdirSync(workDir, { recursive: true })
  const docxPath = join(workDir, `${newDocsId('pdfx')}.docx`), pdfName = safeExportName('', `${doc.title}-r${rev}-${kind}`, 'pdf'), pdfPath = join(workDir, pdfName)
  let convBytes
  try { convBytes = await normalizeDocxZipPaths(Buffer.from(opened.contentBase64, 'base64')) }
  catch (e) { return json({ ok: false, error: e instanceof Error ? e.message : String(e), code: e?.name || 'normalize_failed' }, Number(e?.docsStatus) || 400) }
  writeFileSync(docxPath, convBytes, { flag: 'wx', mode: 0o600 })
  let outcome
  try {
    outcome = await documentSkillExecute({ kind: 'pdf', operation: 'native-export', args: ['--input', docxPath, '--output', pdfPath, ...(pdfa ? ['--pdfa'] : []), ...(tagged ? ['--tagged'] : []), ...(refreshToc ? ['--refresh-toc'] : [])] }, { workspace: docs.exportRoot() })
  } finally { try { unlinkSync(docxPath) } catch {} }
  const out = outcome?.output ?? {}
  if (out.status === 'ok' && outcome.isError !== true && existsSync(pdfPath)) {
    const rendition = docxService.recordRendition({ documentId: docId, revision: rev, kind, status: 'ok', pdfPath, engine: str(out.engine) || 'libreoffice' })
    return json({ ok: true, document_id: docId, revision: rev, kind, rendition, filename: pdfName, download_url: `/documents/renditions?documentId=${encodeURIComponent(docId)}&revision=${rev}&kind=${encodeURIComponent(kind)}&download=1`, bytes: Number(out.bytes) || statSync(pdfPath).size, engine: str(out.engine), pdfa, tagged })
  }
  const msg = str(out.reason) || str(out.error) || 'PDF 导出未完成'
  const rendition = docxService.recordRendition({ documentId: docId, revision: rev, kind, status: 'error', error: msg, engine: str(out.engine) })
  return json({ ok: false, code: 'pdf_export_failed', error: msg, worker_status: str(out.status) || 'error', rendition }, Number(out.docsStatus) || 502)
}

async function handleWriteExport(request, { docs, json }) {
  const b = (await request.json()) ?? {}, content = typeof b.content === 'string' ? b.content : '', format = str(b.format) || 'docx'
  if (format === 'xlsx') {
    const ok = Array.isArray(b.sheets) && b.sheets.length >= 1 && b.sheets.length <= 16 && b.sheets.every((s) => typeof s?.name === 'string' && s.name.trim() && Array.isArray(s.rows) && s.rows.every((r) => Array.isArray(r) && r.length && r.every((c) => typeof c === 'string')) && (s.highlight_rows === undefined || (Array.isArray(s.highlight_rows) && s.highlight_rows.every((n) => Number.isSafeInteger(n) && n >= 2 && n <= s.rows.length))))
    if (!ok) return json({ ok: false, error: 'XLSX 导出需要具名工作表及文本单元格' }, 400)
    const dir = mkdtempSync(join(tmpdir(), '.juscite-write-xlsx-'))
    try {
      const spec = join(dir, 'spec.json'), outPath = join(dir, 'export.xlsx')
      writeFileSync(spec, JSON.stringify({ sheets: b.sheets.map(({ name, rows, highlight_rows }) => ({ name, rows, highlight_rows })) }), 'utf8')
      const o = await documentSkillExecute({ kind: 'xlsx', operation: 'from-json', args: ['--spec', spec, '--output', outPath, '--text-cells'] }, { workspace: docs.exportRoot(), signal: request.signal })
      request.signal.throwIfAborted()
      if (o?.output?.status !== 'ok' || o.isError === true || !existsSync(outPath)) return json({ ok: false, error: str(o?.output?.error) || 'XLSX 导出未完成' }, 502)
      return json({ ok: true, format, contentBase64: readFileSync(outPath).toString('base64') })
    } finally { rmSync(dir, { recursive: true, force: true }) }
  }
  if (!content.trim()) return json({ ok: false, error: '缺少完整 Markdown 正文（content）' }, 400)
  if (!['docx', 'pdf'].includes(format)) return json({ ok: false, error: `write:export format ${format} is not supported by the current document export chain (docx|pdf)` }, 400)
  const dir = mkdtempSync(join(tmpdir(), '.juscite-write-export-'))
  try {
    const mdPath = join(dir, 'source.md'), docxPath = join(dir, 'export.docx')
    writeFileSync(mdPath, content, 'utf8')
    const o = await documentSkillExecute({ kind: 'docx', operation: 'from-markdown', args: ['--input', mdPath, '--output', docxPath, ...(format === 'docx' && b.landscape === true ? ['--landscape'] : [])] }, { workspace: docs.exportRoot(), signal: request.signal })
    const out = o?.output ?? {}
    if (out.status !== 'ok' || o.isError === true || !existsSync(docxPath)) return json({ ok: false, error: str(out.error) || str(out.reason) || '文书导出未完成', worker_status: str(out.status) || 'error' }, 502)
    const src = { path: str(b.sourcePath) || null, revision: b.revision ?? null, untouched: true }
    if (format === 'docx') { const bytes = readFileSync(docxPath); return json({ ok: true, format, contentBase64: bytes.toString('base64'), bytes: bytes.length, source: src }) }
    const pdfPath = join(dir, 'export.pdf'), pdf = await convertDocxToPdf({ input: docxPath, output: pdfPath, signal: request.signal })
    if (pdf.status !== 'ok' || !existsSync(pdfPath)) return json({ ok: false, error: str(pdf.reason) || 'PDF 导出未完成（需要本机 LibreOffice）', worker_status: str(pdf.status) || 'error' }, 502)
    const bytes = readFileSync(pdfPath)
    return json({ ok: true, format, contentBase64: bytes.toString('base64'), bytes: bytes.length, engine: str(pdf.engine), source: src })
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

async function handleFormatReference(request, { dbPath, docs, docxService, config, json }) {
  const b = (await request.json()) ?? {}, t = resolveDocTarget(b, docs, docxService, json)
  if (t.error) return t.error
  const refB64 = b.reference_base64 ?? b.referenceBase64
  if (typeof refB64 !== 'string' || !refB64 || refB64.length > Math.ceil(MAX_BYTES / 3) * 4) return json({ ok: false, error: '请提供不超过64MiB的参考 DOCX（reference_base64）' }, 400)
  const refBytes = Buffer.from(refB64, 'base64')
  if (!refBytes.length || refBytes.toString('base64') !== refB64) return json({ ok: false, error: '参考 DOCX 文件数据无效' }, 400)
  try { const bd = inspectDocxBoundary(refBytes); if (!bd.legacyBackslash) validateDocx(refBytes); if (bd.declarationOk === false) throw docsError('DOCX 的 document.xml 缺少合法 XML 声明（OFFICE_INVALID_DOCX_XML_DECLARATION）', 400); extractDocxParagraphs(refBytes) }
  catch (e) { return json({ ok: false, error: '参考 DOCX 校验未通过：' + (e instanceof Error ? e.message : String(e)) }, 400) }
  const worker = formatWorkerScript()
  if (!worker) return json({ ok: false, error: 'docx_worker.py 未找到（JUSCITE_DOCX_WORKER 未设且开发树推导失败）' }, 503)
  const workDir = join(dirname(dbPath), 'exports', 'ref-format'); mkdirSync(workDir, { recursive: true })
  const srcPath = join(workDir, `${newDocsId('ref-')}.docx`), refPath = join(workDir, `${newDocsId('reff')}.docx`)
  const outPath = join(workDir, safeExportName('', `${t.doc.title}-r${Number(t.opened.revision)}-参考格式`, 'docx'))
  let structurePath
  writeFileSync(srcPath, Buffer.from(t.opened.contentBase64, 'base64'), { flag: 'wx', mode: 0o600 })
  writeFileSync(refPath, refBytes, { flag: 'wx', mode: 0o600 })
  if (b.structure && typeof b.structure === 'object' && !Array.isArray(b.structure)) { structurePath = join(workDir, `${newDocsId('rfst')}.json`); writeFileSync(structurePath, JSON.stringify(b.structure), { flag: 'wx', mode: 0o600 }) }
  const args = [worker, 'reference-format', '--input', srcPath, '--reference', refPath, '--output', outPath, '--scope', str(b.scope ?? 'all'), ...(structurePath ? ['--structure', structurePath] : [])]
  const res = await runFormatWorkerCli({ args, cwd: dirname(worker), timeoutMs: 300_000 }, config)
  try {
    if (res.timedOut) return json({ ok: false, error: '参考格式对齐超时（300s），原件未改动', worker_status: 'timeout' }, 503)
    let payload
    try { payload = JSON.parse(res.stdout) } catch { return json({ ok: false, error: `格式 worker 返回非 JSON（exit ${res.code}；stderr: ${res.stderrTail.slice(0, 200)}）`, worker_status: 'error' }, 502) }
    if (payload.status !== 'ok' || !existsSync(outPath)) return json({ ok: false, error: str(payload.error) || '参考格式对齐未完成', worker_status: str(payload.status) || 'error', skipped: payload.skipped }, Number(payload.docsStatus) || 502)
    const copy = await docxService.import({ filename: safeExportName('', `${t.doc.title}-r${Number(t.opened.revision)}-参考格式`, 'docx'), contentBase64: readFileSync(outPath).toString('base64') })
    return json({ ok: true, document_id: copy.document.id, revision: copy.revision, source_document_id: t.doc.id, source_revision: Number(t.opened.revision), sections: payload.sections, changes: payload.changes, styles: payload.styles, numberings: payload.numberings, structure: payload.structure, skipped: payload.skipped, note: '对齐结果入库为新副本；原件正文对象与未选 section 未改动' })
  } finally { for (const p of [srcPath, refPath, outPath, structurePath]) if (p) { try { unlinkSync(p) } catch {} } }
}

function mountFormatAndExportRoutes({ dbPath, docs, docxService, config, apiRoute, json }) {
  const writeSrc = (label, opened) => { const wd = join(dirname(dbPath), 'exports', label); mkdirSync(wd, { recursive: true }); const p = join(wd, `${newDocsId(label.slice(0, 4))}.docx`); writeFileSync(p, Buffer.from(opened.contentBase64, 'base64'), { flag: 'wx', mode: 0o600 }); return { wd, p } }
  apiRoute('/documents/format-audit', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, t = resolveDocTarget(b, docs, docxService, json); if (t.error) return t.error
    const profile = str(b.formatProfile ?? b.format_profile ?? 'litigation'), { p } = writeSrc('format-audit', t.opened)
    try {
      const o = await documentSkillExecute({ kind: 'docx', operation: 'format-audit', args: ['--input', p, '--format-profile', profile] }, { workspace: docs.exportRoot() }), out = o?.output ?? {}
      if (out.status !== 'ok' || o.isError === true) return json({ ok: false, error: str(out.error) || str(out.reason) || '格式检查未完成', worker_status: str(out.status) || 'error' }, Number(out.docsStatus) || 502)
      return json({ ok: true, document_id: t.doc.id, revision: Number(t.opened.revision), format_profile: str(out.format_profile) || profile, report: out.report, readonly: true })
    } finally { try { unlinkSync(p) } catch {} }
  })
  apiRoute('/documents/format-normalize', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, t = resolveDocTarget(b, docs, docxService, json); if (t.error) return t.error
    const profile = str(b.formatProfile ?? b.format_profile ?? 'litigation'), scopes = str(b.scopes ?? 'page,styles,body'), cleanup = str(b.cleanup ?? '')
    const { wd, p } = writeSrc('format-norm', t.opened), copyPath = join(wd, safeExportName('', `${t.doc.title}-r${Number(t.opened.revision)}-归一副本-${profile}`, 'docx'))
    try {
      const o = await documentSkillExecute({ kind: 'docx', operation: 'format-normalize', args: ['--input', p, '--output', copyPath, '--format-profile', profile, ...(scopes ? ['--scopes', scopes] : []), ...(cleanup ? ['--cleanup', cleanup] : [])] }, { workspace: docs.exportRoot() }), out = o?.output ?? {}
      if (out.status !== 'ok' || o.isError === true) return json({ ok: false, error: str(out.error) || str(out.reason) || '归一化未完成', worker_status: str(out.status) || 'error', zero_change: out.zero_change }, Number(out.docsStatus) || 502)
      return json({ ok: true, document_id: t.doc.id, source_revision: Number(t.opened.revision), format_profile: str(out.format_profile) || profile, scopes: out.scopes, output: str(out.output), changes: out.changes ?? {}, applied: out.applied ?? [], skipped: out.skipped ?? [], zero_change: out.zero_change, note: '按文种出的归一副本，原件未覆盖' })
    } finally { try { unlinkSync(p) } catch {} }
  })
  apiRoute('/format/reference', ['POST'], (req) => handleFormatReference(req, { dbPath, docs, docxService, config, json }))
  apiRoute('/documents/word-to-markdown', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, t = resolveDocTarget(b, docs, docxService, json); if (t.error) return t.error
    const { wd, p } = writeSrc('word-md', t.opened), mdPath = join(wd, safeExportName('', `${t.doc.title}-r${Number(t.opened.revision)}-读面`, 'md'))
    try {
      const o = await documentSkillExecute({ kind: 'docx', operation: 'word-to-markdown', args: ['--input', p, '--output', mdPath] }, { workspace: docs.exportRoot() }), out = o?.output ?? {}
      if (out.status !== 'ok' || o.isError === true) return json({ ok: false, error: str(out.error) || str(out.reason) || 'Word→Markdown 派生未完成', worker_status: str(out.status) || 'error' }, Number(out.docsStatus) || 502)
      const markdown = readFileSync(mdPath, 'utf8')
      return json({ ok: true, document_id: t.doc.id, source_revision: Number(t.opened.revision), markdown, bytes: Number(out.bytes) || markdown.length, pandoc_version: str(out.pandoc_version), note: 'Word→MD 是学习的派生读面，与原件更新分别进行；MD 产物不覆盖 DOCX。' })
    } finally { try { unlinkSync(p) } catch {} }
  })
  apiRoute('/export', ['GET', 'HEAD'], async (req) => {
    const sp = new URL(req.url).searchParams, rid = sp.get('id') ?? ''
    if (!rid.trim()) return json({ ok: false, error: '缺少渲染记录 id' }, 400)
    const fmt = (sp.get('format') ?? 'md').toLowerCase() === 'docx' ? 'docx' : 'md'
    const ex = docs.exportRender(rid, sp.get('filename') ?? '', fmt)
    return new Response(fmt === 'docx' ? readFileSync(ex.path) : ex.render.content, { status: 200, headers: { 'content-type': fmt === 'docx' ? DOCX_MIME : 'text/markdown; charset=utf-8', 'content-disposition': buildContentDisposition('attachment', ex.filename), 'cache-control': 'no-store' } })
  })
  apiRoute('/export-manifest', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}
    const r = await docs.exportWithManifest({ documentIds: b.documentIds ?? b.document_ids, revisions: b.revisions, sign: b.sign === true, filename: str(b.filename) })
    return new Response(r.zip, { status: 200, headers: { 'content-type': 'application/zip', 'content-disposition': buildContentDisposition('attachment', r.filename), ...(r.publicKeyId ? { 'x-juscite-manifest-key-id': r.publicKeyId } : {}), 'cache-control': 'no-store' } })
  })
  apiRoute('/docx/clean-export', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}
    if (typeof b.contentBase64 !== 'string' || !b.contentBase64) throw docsError('外发净化需要 DOCX bytes（contentBase64）', 400)
    const bytes = Buffer.from(b.contentBase64, 'base64')
    if (!bytes.length || bytes.length > MAX_BYTES) throw docsError('DOCX bytes 无效或超 64MiB', 413)
    const c = cleanForExport(bytes)
    return c.ok ? json({ ok: true, contentBase64: c.bytes.toString('base64'), removed: c.removed }) : json({ ok: false, code: c.code, blocked: c.blocked, error: c.message }, 422)
  })
}

export function mountPdfAndFormatRoutes(deps) {
  const { db, dbPath, docs, docxService, apiRoute, json } = deps
  apiRoute('/documents/pdf-export', ['POST'], (req) => handlePdfExport(req, deps))
  apiRoute('/documents/renditions', ['GET', 'HEAD'], async (req) => {
    const sp = new URL(req.url).searchParams, docId = str(sp.get('documentId') ?? sp.get('id'))
    if (!docId) return json({ ok: false, error: '缺少文书 id' }, 400)
    if (sp.get('download') === '1') {
      const doc = docs.getDocument(docId), rp = sp.get('revision'), rev = rp === null ? undefined : Number(rp)
      if (rev !== undefined && (!Number.isSafeInteger(rev) || rev < 1)) return json({ ok: false, error: '来源版本号无效' }, 400)
      const kind = str(sp.get('kind')) || 'pdf'
      const row = db.prepare(`SELECT * FROM doc_renditions WHERE document_id=? AND kind=? AND status='ok' ${rev !== undefined ? 'AND revision=?' : ''} ORDER BY seq DESC LIMIT 1`).get(...(rev !== undefined ? [docId, kind, rev] : [docId, kind]))
      if (!row || !row.pdf_path || !existsSync(row.pdf_path)) return json({ ok: false, error: '该版本的 PDF 派生文件不存在，请重新导出' }, 404)
      const fn = safeExportName('', `${doc.title}-r${row.revision}`, 'pdf')
      return new Response(readFileSync(row.pdf_path), { status: 200, headers: { 'content-type': PDF_MIME, 'content-disposition': `attachment; filename="${fn.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, "'")}"; filename*=UTF-8''${encodeURIComponent(fn)}`, 'cache-control': 'no-store' } })
    }
    const r = docxService.listRenditions({ documentId: docId })
    return json({ ...r, items: r.items.map((row) => ({ ...row, download_url: row.status === 'ok' && row.kind !== 'doc-source' ? `/documents/renditions?documentId=${encodeURIComponent(docId)}&revision=${row.revision}&kind=${encodeURIComponent(row.kind)}&download=1` : undefined })) })
  })
  apiRoute('/documents/docx-pdf', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, t = resolveDocTarget(b, docs, docxService, json, '文书已有新版本，请重新读取后再转换')
    if (t.error) return t.error
    const rev = Number(t.opened.revision), workDir = join(dirname(dbPath), 'exports', 'docx-pdf'); mkdirSync(workDir, { recursive: true })
    const docxPath = join(workDir, `${newDocsId('dxpdf')}.docx`), pdfName = safeExportName('', `${t.doc.title}-r${rev}-lo`, 'pdf'), pdfPath = join(workDir, pdfName)
    let result
    try { writeFileSync(docxPath, Buffer.from(t.opened.contentBase64, 'base64'), { flag: 'wx', mode: 0o600 }); result = await convertDocxToPdf({ input: docxPath, output: pdfPath, signal: req.signal }) }
    finally { try { unlinkSync(docxPath) } catch {} }
    if (result.status === 'ok' && existsSync(pdfPath) && readFileSync(pdfPath).subarray(0, 4).toString('ascii') === '%PDF') {
      const rendition = docxService.recordRendition({ documentId: t.docId, revision: rev, kind: 'pdf-lo', status: 'ok', pdfPath, engine: str(result.engine) })
      return json({ ok: true, document_id: t.docId, revision: rev, kind: 'pdf-lo', rendition, filename: pdfName, download_url: `/documents/renditions?documentId=${encodeURIComponent(t.docId)}&revision=${rev}&kind=pdf-lo&download=1`, bytes: result.bytes, engine: str(result.engine) })
    }
    const msg = str(result.reason) || 'docx→PDF 转换未完成'
    const rendition = docxService.recordRendition({ documentId: t.docId, revision: rev, kind: 'pdf-lo', status: 'error', error: msg, engine: null })
    return json({ ok: false, code: 'docx_pdf_failed', error: msg, detail: result.detail ?? null, rendition }, 502)
  })
  apiRoute('/write/export', ['POST'], (req) => handleWriteExport(req, { docs, json }))
  mountFormatAndExportRoutes(deps)
}
