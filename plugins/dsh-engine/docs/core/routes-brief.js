// Presentation brief (呈报简表) build, export (svg/word/pdf/png), and artifacts routes.
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runChronicleScript } from '../tools.js'
import { businessRequest } from '../playbooks.js'
import { str, nowIso, docsError } from '../shared/utils.js'
import { docsErrorNamed } from './schemas.js'
import { safeExportName } from './zip-docx.js'
import { chronicleSkillRoot } from './routes-deliveries-summaries.js'

const briefReadJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return null } }
const briefDirOf = (docs, buildId) => {
  const id = str(buildId)
  if (!/^[a-z0-9-]{8,64}$/i.test(id)) throw docsErrorNamed('无效的简表构建编号（buildId）', 400, 'brief_invalid_build')
  return join(docs.exportRoot(), 'brief', id)
}
const briefSignal = (signal, timeoutMs) => {
  const ms = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0 ? Math.min(Math.trunc(Number(timeoutMs)), 600_000) : 120_000
  const timeout = AbortSignal.timeout(ms)
  return { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, timeoutMs: ms }
}
const briefAbortError = (callerSignal, kind) => callerSignal?.aborted
  ? docsErrorNamed(`brief ${kind}已取消（exec.signal）：未落档`, 499, 'brief_cancelled')
  : docsErrorNamed(`brief ${kind}超时（AbortSignal.timeout）：未完成且未落档`, 504, 'brief_timeout')
const briefScriptError = (stage, r, runSignal, callerSignal, kind) => callerSignal?.aborted
  ? briefAbortError(callerSignal, kind)
  : (runSignal?.aborted || /timed out after/i.test(String(r?.error || '')) ? briefAbortError(null, kind)
    : docsErrorNamed(`${stage} 未完成（exit ${r?.exitCode}${r?.error ? '，' + r.error : ''}）：${String(r?.stderr || '').slice(-200)}`, 502, 'brief_script_failed'))

function briefRepoRoot() {
  for (let dir = dirname(fileURLToPath(import.meta.url)); dir && dir !== dirname(dir); dir = dirname(dir)) {
    if (existsSync(join(dir, 'packaging', 'assets-src', 'office-fonts'))) return dir
  }
  return null
}

async function briefCanvasPng(dir, svgNames) {
  const fonts = [], files = [], errors = []
  let cn
  try { cn = createRequire(import.meta.url)('@napi-rs/canvas') }
  catch (e) { return { files, errors: [{ page: '*', error: '@napi-rs/canvas 不可用：' + e.message }], fonts } }
  const { createCanvas, loadImage, GlobalFonts } = cn
  let zhFamily = GlobalFonts.has('SimSun') ? 'SimSun' : null
  if (!zhFamily) {
    const root = briefRepoRoot(), noto = root && join(root, 'packaging', 'assets-src', 'office-fonts', 'NotoSerifSC-Regular.ttf')
    if (noto && existsSync(noto)) { try { GlobalFonts.registerFromPath(noto, 'JusciteSerif'); if (GlobalFonts.has('JusciteSerif')) zhFamily = 'JusciteSerif' } catch {} }
  }
  if (!zhFamily) return { files, errors: [{ page: '*', error: 'Canvas 光栅化缺可用中文字族' }], fonts }
  const laFamily = GlobalFonts.has('Times New Roman') ? 'Times New Roman' : zhFamily
  fonts.push({ engine: 'canvas', kind: 'body', original: '宋体', actual: zhFamily, reason: 'Canvas 本机字族映射' })
  if (laFamily !== 'Times New Roman') fonts.push({ engine: 'canvas', kind: 'latin', original: 'Times New Roman', actual: laFamily, reason: 'Canvas 缺 Times New Roman' })
  fonts.push({ engine: 'canvas', kind: 'title', original: '方正小标宋简体', actual: zhFamily, reason: '本机未安装方正小标宋简体' })
  for (const name of svgNames) {
    try {
      const src = readFileSync(join(dir, name), 'utf8')
        .replace(/width="([\d.]+)mm"/, (_, mm) => `width="${Math.round(Number(mm) * 1240 / 210)}"`)
        .replace(/height="([\d.]+)mm"/, (_, mm) => `height="${Math.round(Number(mm) * 1240 / 210)}"`)
        .replace(/font-family="宋体"/g, `font-family="${zhFamily}"`)
        .replace(/font-family="Times New Roman"/g, `font-family="${laFamily}"`)
        .replace(/font-family="方正小标宋简体"/g, `font-family="${zhFamily}"`)
      const img = await loadImage(Buffer.from(src)), canvas = createCanvas(img.width, img.height)
      canvas.getContext('2d').drawImage(img, 0, 0)
      const bytes = canvas.toBuffer('image/png')
      if (bytes.length < 8 || bytes.subarray(1, 4).toString() !== 'PNG') throw new Error('PNG 数据损坏')
      const pngName = name.replace(/\.svg$/i, '.png'); writeFileSync(join(dir, pngName), bytes)
      files.push({ filename: pngName, bytes: bytes.length })
    } catch (e) { errors.push({ page: name, error: e instanceof Error ? e.message : String(e) }) }
  }
  return { files, errors, fonts }
}

function registerExportFiles(docs, dir, buildId, caseId, format, fileNames) {
  const out = []
  for (const name of fileNames) {
    if (!existsSync(join(dir, name))) continue
    const created = docs.createDocument({ title: name, kind: '简表', case_id: caseId, attachment_path: join(dir, name), artifact_role: 'deliverable', source_of: `brief:${buildId}:${format}`, deliverable_batch: `brief-${caseId}` })
    out.push({ filename: name, format, documentId: created.id, revision: created.revision, contentBase64: readFileSync(join(dir, name)).toString('base64') })
  }
  return out
}

async function runBriefBuild(docs, body, options = {}) {
  const caseId = str(body.caseId); if (!caseId) throw docsErrorNamed('缺少 caseId', 400, 'brief_missing_case')
  const { signal: runSignal, timeoutMs } = briefSignal(options.signal, options.timeoutMs)
  if (options.signal?.aborted) throw briefAbortError(options.signal, '构建')
  let factResult
  try { factResult = await businessRequest('/v1/dsh/plugin-api/api/juscite-cases/facts/export', { caseId, ...(body.expectedRevision != null ? { expectedRevision: body.expectedRevision } : {}) }, options.headers, runSignal) }
  catch (e) { if (options.signal?.aborted) throw briefAbortError(options.signal, '构建'); if (runSignal?.aborted) throw briefAbortError(null, '构建'); throw e }
  const raw = factResult?.casefile
  if (!raw || !Array.isArray(raw.facts)) throw docsError('事实底稿快照不可用（cases facts/export）', 404)
  const sel = body.selection && typeof body.selection === 'object' && !Array.isArray(body.selection) ? body.selection : {}
  const fids = Array.isArray(sel.fids) && sel.fids.length ? new Set(sel.fids.map(String)) : null
  const facts = raw.facts.filter((f) => !fids || fids.has(String(f.fid)))
  if (!facts.length) throw docsErrorNamed('选定事实为空，无法生成简表', 400, 'brief_empty_selection')
  const issueMap = new Map((raw.issues || []).filter((i) => i?.fid).map((i) => [String(i.fid), String(i.issue || '')]))
  if (Array.isArray(sel.issues)) for (const r of sel.issues) if (r?.fid) issueMap.set(String(r.fid), String(r.issue || ''))
  const casefile = { ...raw, facts, issues: [...issueMap.entries()].filter(([fid, iss]) => iss && facts.some((f) => String(f.fid) === fid)).map(([fid, issue]) => ({ fid, issue })) }
  if (str(body.title)) casefile.case = { ...(raw.case || {}), title: str(body.title) }
  const buildId = randomUUID(), dir = join(docs.exportRoot(), 'brief', buildId); mkdirSync(dir, { recursive: true })
  try {
    const cf = join(dir, 'casefile.json'), ri = join(dir, 'render-input.json'); writeFileSync(cf, JSON.stringify(casefile), 'utf8')
    const bridge = { cwd: dir, signal: runSignal, skillRoot: chronicleSkillRoot(), timeoutMs }
    const tr = await runChronicleScript('to_render.py', [cf, ri], bridge)
    if (tr.error || tr.exitCode !== 0 || !existsSync(ri)) throw briefScriptError('to_render', tr, runSignal, options.signal, '构建')
    const bt = await runChronicleScript('build_brief.py', [ri, dir], bridge)
    if (bt.error || bt.exitCode !== 0) throw briefScriptError('build_brief', bt, runSignal, options.signal, '构建')
    const manifest = briefReadJson(join(dir, '简表核对清单.json')), renderInput = briefReadJson(ri) || {}
    const svgNames = Array.isArray(renderInput.rows) && Array.isArray(manifest?.files) ? manifest.files : []
    if (!manifest || !svgNames.length || svgNames.some((n) => !existsSync(join(dir, n)))) throw docsErrorNamed('build_brief 未产出完整简表（缺 SVG 或核对清单）', 502, 'brief_build_incomplete')
    if (options.signal?.aborted || runSignal.aborted) throw briefAbortError(options.signal, '构建')
    const rows = (renderInput.rows || []).map((r, i) => ({ no: i + 1, claimId: 'claim:' + String(r.fid ?? i + 1), fid: r.fid ?? null, date: r.date ?? '', item: r.item ?? '', issue: r.issue ?? '', source: r.source ?? '', note_parts: r.note_parts || [] }))
    const files = svgNames.map((name) => {
      const c = docs.createDocument({ title: `${casefile.case?.title || caseId} · ${name}`, kind: '简表', case_id: caseId, attachment_path: join(dir, name), artifact_role: 'deliverable', source_of: `brief:${buildId}:svg`, deliverable_batch: `brief-${caseId}` })
      return { format: 'svg', filename: name, documentId: c.id, revision: c.revision }
    })
    const info = { ok: true, status: 'built', buildId, caseId, snapshotRevision: factResult?.revision ?? null, case: renderInput.case || casefile.case || {}, claims: rows, rows, pages: svgNames.length, files, sources: manifest.sources || [], limitations: manifest.limitations || [], omitted: manifest.omitted || [], unverifiedImages: manifest.unverified_image_transcriptions || [], footer: manifest.footer || '', note: '四列 A4 呈报简表（序号/日期/事项/主要内容）；遗漏清单与未核图转录限制随同次导出可观察。' }
    writeFileSync(join(dir, 'build.json'), JSON.stringify({ ...info, createdAt: nowIso() }), 'utf8')
    return { ...info, svg: svgNames.map((n) => ({ filename: n, contentBase64: readFileSync(join(dir, n)).toString('base64') })) }
  } catch (e) {
    try { rmSync(dir, { recursive: true, force: true }) } catch {}
    if (options.signal?.aborted || runSignal?.aborted) throw briefAbortError(options.signal, '构建')
    throw e
  }
}

async function exportBriefWord({ dir, buildId, caseId, body, runSignal, callerSignal, timeoutMs, docxService }) {
  try {
    const ri = join(dir, 'render-input.json'); if (!existsSync(ri)) throw new Error('缺 render-input.json')
    const raw = join(dir, 'chronicle-raw.docx'), fin = join(dir, '案件大事记.docx')
    const bridge = { cwd: dir, signal: runSignal, skillRoot: chronicleSkillRoot(), timeoutMs }
    const bt = await runChronicleScript('build_docx.js', [ri, raw], bridge)
    if (bt.error || bt.exitCode !== 0 || !existsSync(raw)) throw briefScriptError('build_docx', bt, runSignal, callerSignal, '导出')
    const post = await runChronicleScript('postprocess_docx.py', [raw, fin, str(body.fontSize ?? '23')], bridge)
    if (post.error || post.exitCode !== 0 || !existsSync(fin)) throw briefScriptError('postprocess_docx', post, runSignal, callerSignal, '导出')
    if (callerSignal?.aborted || runSignal.aborted) throw briefAbortError(callerSignal, '导出')
    const reg = await docxService.import({ filename: safeExportName('', `案件大事记-${caseId}`, 'docx'), contentBase64: readFileSync(fin).toString('base64'), caseId, artifactRole: 'deliverable', sourceOf: `brief:${buildId}:word`, deliverableBatch: `brief-${caseId}` })
    return { status: 'ok', files: [{ filename: `案件大事记-${caseId}.docx`, format: 'word', documentId: reg.document.id, revision: reg.document.revision }], note: '五列全文表 Word（非四列简表）；如需全文 PDF 可经现 Word→PDF 路径另导，样式与简表不同' }
  } catch (e) {
    if (callerSignal?.aborted || runSignal?.aborted) throw briefAbortError(callerSignal, '导出')
    if (e?.docsStatus === 499 || e?.docsStatus === 504) throw e
    return { status: 'failed', code: e?.code || 'word_failed', error: e instanceof Error ? e.message : String(e) }
  }
}

async function exportBriefPdfPng({ docs, dir, buildId, caseId, want, svgNames, runSignal, callerSignal, timeoutMs, result }) {
  const exportJson = join(dir, 'export-brief-result.json')
  let exported = { formats: {}, fonts: { status: 'unavailable', substitutions: [] } }
  try {
    if (svgNames.length) {
      const bridge = { cwd: dir, signal: runSignal, skillRoot: chronicleSkillRoot(), timeoutMs }
      const ex = await runChronicleScript('export_brief.py', [`--formats=${want.join(',')}`, `--json=${exportJson}`, ...svgNames.map((n) => join(dir, n)), dir], bridge)
      if (ex.error && /timed out|已取消/.test(String(ex.error))) throw briefScriptError('export_brief', ex, runSignal, callerSignal, '导出')
      exported = briefReadJson(exportJson) || { formats: { pdf: { status: 'failed', code: 'export_script_failed', error: `export_brief 未产出结果（exit ${ex.exitCode}）` }, png: { status: 'failed', code: 'export_script_failed', error: `export_brief 未产出结果（exit ${ex.exitCode}）` } }, fonts: { status: 'unavailable', substitutions: [] } }
    }
  } catch (e) {
    if (callerSignal?.aborted || runSignal?.aborted) throw briefAbortError(callerSignal, '导出')
    if (e?.docsStatus === 499 || e?.docsStatus === 504) throw e
    exported = { formats: {}, fonts: { status: 'unavailable', substitutions: [] }, notes: [String(e?.message || e)] }
  }
  result.fonts = exported.fonts || { status: 'unknown', substitutions: [] }
  if (Array.isArray(exported.notes)) result.notes.push(...exported.notes)
  if (callerSignal?.aborted || runSignal.aborted) throw briefAbortError(callerSignal, '导出')
  if (want.includes('pdf')) {
    const st = exported.formats?.pdf || { status: 'failed', code: 'export_missing', error: 'export_brief 未返回 PDF 状态' }
    const files = registerExportFiles(docs, dir, buildId, caseId, 'pdf', st.files || [])
    result.formats.pdf = { ...st, files: files.map((f) => f.filename), documentIds: files }
  }
  if (want.includes('png')) {
    let st = exported.formats?.png || { status: 'failed', code: 'export_missing', error: 'export_brief 未返回 PNG 状态' }
    if (st.status !== 'ok' && svgNames.length) {
      const cv = await briefCanvasPng(dir, svgNames)
      if (cv.files.length) { st = { status: cv.files.length === svgNames.length && !cv.errors.length ? 'ok' : 'partial', code: st.code || undefined, files: cv.files.map((f) => f.filename), errors: cv.errors, engine: 'canvas', fonts: cv.fonts, note: 'CairoSVG 不可用，PNG 经本机 Canvas（@napi-rs/canvas）真出；SVG 源不改' }; result.fonts = { ...(result.fonts || {}), canvas: cv.fonts } }
      else if (st.status !== 'failed' || !st.error) st = { ...st, status: st.status === 'ok' ? 'ok' : 'failed', engine: 'none', error: st.error || cv.errors[0]?.error || 'PNG 光栅化不可用', errors: cv.errors }
    } else if (st.status === 'ok') st = { ...st, engine: 'cairosvg' }
    const files = registerExportFiles(docs, dir, buildId, caseId, 'png', st.files || [])
    result.formats.png = { ...st, files: files.map((f) => f.filename), documentIds: files }
  }
}

async function runBriefExport(docs, docxService, body, options = {}) {
  const buildId = str(body.buildId), dir = briefDirOf(docs, buildId), meta = briefReadJson(join(dir, 'build.json'))
  if (!meta) throw docsErrorNamed('简表构建不存在或已被清理（先调用 brief/build）', 404, 'brief_not_found')
  const caseId = str(body.caseId) || str(meta.caseId)
  if (str(body.caseId) && str(meta.caseId) && str(body.caseId) !== str(meta.caseId)) throw docsErrorNamed('buildId 不属于该案件（拒绝跨案导出）', 403, 'brief_case_mismatch')
  const asked = Array.isArray(body.formats) && body.formats.length ? [...new Set(body.formats.map(String))] : ['svg', 'pdf', 'png']
  const unknown = asked.filter((f) => !['svg', 'pdf', 'png', 'word'].includes(f))
  if (unknown.length) throw docsErrorNamed(`不支持的简表导出格式：${unknown.join('、')}`, 400, 'brief_bad_format')
  const { signal: runSignal, timeoutMs } = briefSignal(options.signal, options.timeoutMs)
  if (options.signal?.aborted) throw briefAbortError(options.signal, '导出')
  const manifest = briefReadJson(join(dir, '简表核对清单.json')) || {}
  const svgNames = Array.isArray(manifest.files) ? manifest.files.filter((n) => existsSync(join(dir, n))) : []
  const result = { ok: true, buildId, caseId, status: 'ok', allRequestedOk: false, formats: {}, fonts: null, omitted: manifest.omitted || meta.omitted || [], unverifiedImages: manifest.unverified_image_transcriptions || meta.unverifiedImages || [], sources: manifest.sources || meta.sources || [], limitations: manifest.limitations || meta.limitations || [], notes: [] }
  if (asked.includes('svg')) result.formats.svg = { status: svgNames.length ? 'ok' : 'unavailable', files: svgNames, note: 'SVG 为可编辑源，保留逻辑字族名栈' }
  if (asked.includes('word')) result.formats.word = await exportBriefWord({ dir, buildId, caseId, body, runSignal, callerSignal: options.signal, timeoutMs, docxService })
  if (asked.includes('pdf') || asked.includes('png')) await exportBriefPdfPng({ docs, dir, buildId, caseId, want: asked.filter((f) => f === 'pdf' || f === 'png'), svgNames, runSignal, callerSignal: options.signal, timeoutMs, result })
  const statuses = asked.map((f) => result.formats[f]?.status || 'failed')
  result.status = statuses.every((s) => s === 'ok') ? 'ok' : (statuses.some((s) => s === 'ok' || s === 'partial') ? 'partial' : 'failed')
  result.allRequestedOk = result.status === 'ok'
  result.limits = { brief: '带简表的是四列 A4 呈报件（不含备注列）；全文与备注见 Word 五列表/Excel 母表。', word: 'Word 格式为五列全文表，不是四列简表；PDF（若缺 cairosvg）可由该 Word 经现 Word→PDF 另导，样式不同。', png: result.formats.png?.engine === 'canvas' ? 'PNG 经 Canvas 真出（非 cairosvg）；字体替换见 fonts.canvas。' : undefined }
  writeFileSync(join(dir, 'last-export.json'), JSON.stringify({ buildId, caseId, status: result.status, formats: Object.fromEntries(Object.entries(result.formats).map(([k, v]) => [k, { status: v.status, code: v.code || '' }])), fonts: result.fonts }, null, 1), 'utf8')
  return result
}

export function mountBriefRoutes({ docs, docxService, apiRoute, json }) {
  const briefBuild = (body, opts) => runBriefBuild(docs, body, opts)
  const briefExport = (body, opts) => runBriefExport(docs, docxService, body, opts)
  apiRoute('/brief/build', ['POST'], async (req) => { const b = (await req.json()) ?? {}; return json(await briefBuild(b, { signal: req.signal, headers: req.headers, timeoutMs: b.timeoutMs })) })
  apiRoute('/brief/export', ['POST'], async (req) => { const b = (await req.json()) ?? {}; return json(await briefExport(b, { signal: req.signal, headers: req.headers, timeoutMs: b.timeoutMs })) })
  apiRoute('/brief/artifacts', ['GET', 'HEAD'], async (req) => {
    const q = Object.fromEntries(new URL(req.url).searchParams), caseId = str(q.caseId)
    const items = docs.listDocuments({ caseId, limit: 200 }).filter((d) => String(d.source_of || '').startsWith('brief:')).map((d) => {
      const [, buildId = '', format = ''] = String(d.source_of).split(':')
      return { buildId, format, documentId: d.id, title: d.title, revision: d.revision, created_at: d.created_at, artifact_role: d.artifact_role, source_of: d.source_of, deliverable_batch: d.deliverable_batch, attachment: d.attachment_path ? basename(d.attachment_path) : '' }
    })
    const bid = str(q.buildId)
    let build = null
    if (bid) { try { build = briefReadJson(join(briefDirOf(docs, bid), 'build.json')) } catch {} }
    return json({ ok: true, caseId, items, builds: [...new Set(items.map((i) => i.buildId))], ...(bid ? { build } : {}) })
  })
  return { briefBuild, briefExport }
}
