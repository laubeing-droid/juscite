// Bates numbering, document-list, AI model preferences, and generate_excel routes/tools.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { documentSkillExecute } from '../tools.js'
import { buildXlsxWorkbook, sheetNamesOf } from '../xlsx.mjs'
import { str } from '../shared/utils.js'
import { docsErrorNamed } from './schemas.js'
import { safeExportName } from './zip-docx.js'

const safeAssetSegment = (v, fb = 'file') => {
  const t = String(v ?? '').replace(/[\\/:\0<>|"?*]/g, '_').replace(/\.\.+/g, '.').trim()
  return t && t !== '.' ? t.slice(0, 160) : fb
}

const sanitizeRelativePath = (v) => {
  const parts = String(v ?? '').replace(/\\/g, '/').split('/').filter((p) => p && p !== '.')
  if (!parts.length || parts.some((p) => p === '..' || p.includes(':') || p.includes('\0'))) return null
  return parts.map((p) => safeAssetSegment(p)).join('/')
}

function parseBatesParams(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const params = {
    prefix: r.prefix === undefined ? '' : String(r.prefix), digits: r.digits === undefined ? 6 : Number(r.digits),
    start: r.start === undefined ? 1 : Number(r.start), area: r.area === undefined ? 'BOTTOM_RIGHT' : String(r.area).toUpperCase(),
    horizontal: r.horizontal === undefined ? 15 : Number(r.horizontal), vertical: r.vertical === undefined ? 15 : Number(r.vertical),
    fontSize: r.fontSize === undefined ? 12 : Number(r.fontSize),
  }
  if (!Number.isInteger(params.digits) || params.digits < 1 || params.digits > 12) return { err: 'digits 必须为 1–12 整数' }
  if (!Number.isInteger(params.start) || params.start < 0) return { err: 'start 必须为非负整数' }
  if (!['TOP_LEFT', 'TOP_RIGHT', 'BOTTOM_RIGHT', 'BOTTOM_LEFT'].includes(params.area)) return { err: 'area 必须为四角之一' }
  if (!Number.isFinite(params.horizontal) || params.horizontal < 0 || !Number.isFinite(params.vertical) || params.vertical < 0 || !Number.isFinite(params.fontSize) || params.fontSize <= 0) return { err: '偏移/字号参数无效' }
  return { params }
}

function normalizeBatesSources(sources) {
  const out = []
  for (const [i, row] of sources.entries()) {
    const name = safeAssetSegment(row?.name ?? `source-${i + 1}.pdf`, `source-${i + 1}.pdf`)
    const content = typeof row?.contentBase64 === 'string' ? row.contentBase64 : (typeof row?.content === 'string' ? row.content : '')
    if (!content) return { err: `第 ${i + 1} 份源缺 contentBase64` }
    const bytes = Buffer.from(content, 'base64')
    if (!bytes.length || bytes.length > 32 * 1024 * 1024) return { err: `第 ${i + 1} 份源为空或超过 32 MiB` }
    out.push({
      name: name.toLowerCase().endsWith('.pdf') ? name : `${name}.pdf`, bytes,
      sourceFid: str(row?.sourceFid ?? row?.source_fid ?? row?.materialId ?? row?.id) || '',
      revision: str(row?.revision ?? row?.sourceRevision) || createHash('sha256').update(bytes).digest('hex'),
    })
  }
  return { out }
}

async function handleBates(request, { docs, pdfTools, json }) {
  try {
    const body = (await request.json()) ?? {}, action = str(body.action) === 'generate' ? 'generate' : 'preview'
    const sources = Array.isArray(body.sources) ? body.sources : []
    if (!sources.length || sources.length > 100) return json({ ok: false, code: 'PDF_BATES_INVALID_ARGUMENT', error: 'sources 必须为 1–100 份有序源 PDF' }, 400)
    const { params, err: pErr } = parseBatesParams(body.params)
    if (pErr) return json({ ok: false, code: 'PDF_BATES_INVALID_ARGUMENT', error: pErr }, 400)
    const { out: normalized, err: sErr } = normalizeBatesSources(sources)
    if (sErr) return json({ ok: false, code: 'PDF_BATES_INVALID_ARGUMENT', error: sErr }, 400)
    const workId = createHash('sha256').update(JSON.stringify({ names: normalized.map((r) => r.name), revisions: normalized.map((r) => r.revision), params })).digest('hex').slice(0, 16)
    const workDir = join(docs.exportRoot(), 'bates', workId), sourceDir = join(workDir, 'src'), outDir = join(workDir, 'out')
    mkdirSync(sourceDir, { recursive: true }); mkdirSync(outDir, { recursive: true })
    const list = normalized.map((row, idx) => {
      const fileName = `${String(idx + 1).padStart(2, '0')}-${row.name}`
      writeFileSync(join(sourceDir, fileName), row.bytes)
      return { path: fileName, sourceFid: row.sourceFid || `src-${createHash('sha1').update(`${idx}:${row.name}`).digest('hex').slice(0, 12)}`, revision: row.revision }
    })
    const listPath = join(sourceDir, 'sources.json')
    writeFileSync(listPath, JSON.stringify({ sources: list }, null, 2), 'utf8')
    const args = ['--input', listPath, '--output-dir', outDir, '--prefix', params.prefix, '--digits', String(params.digits), '--start', String(params.start), '--area', params.area, '--horizontal', String(params.horizontal), '--vertical', String(params.vertical), '--font-size', String(params.fontSize), ...(action === 'preview' ? ['--preview-only'] : [])]
    const outcome = await documentSkillExecute({ kind: 'pdf', operation: 'bates', args }, { workspace: docs.exportRoot(), signal: request.signal }, pdfTools)
    const payload = outcome?.output ?? {}
    return json({ ...payload, ok: payload.status === 'ok' && outcome?.isError !== true, action, workId })
  } catch (error) {
    return json({ ok: false, code: error?.code || 'PDF_BATES_FAILED', error: error instanceof Error ? error.message : String(error) }, Number(error?.status) || 400)
  }
}

async function handleDocListPrepare(request, { docs, pdfTools, json }) {
  try {
    const body = (await request.json()) ?? {}, files = Array.isArray(body.files) ? body.files : []
    if (!files.length || files.length > 200) return json({ ok: false, code: 'document_list_failed', error: 'files 必须为 1–200 个材料文件' }, 400)
    const entries = []
    for (const [i, row] of files.entries()) {
      const relative = sanitizeRelativePath(row?.relative ?? row?.name)
      if (!relative) return json({ ok: false, code: 'document_list_failed', error: `第 ${i + 1} 个材料路径无效` }, 400)
      const bytes = Buffer.from(typeof row?.contentBase64 === 'string' ? row.contentBase64 : '', 'base64')
      if (!bytes.length || bytes.length > 32 * 1024 * 1024) return json({ ok: false, code: 'document_list_failed', error: `第 ${i + 1} 个材料为空或超过 32 MiB` }, 400)
      entries.push({ relative, bytes })
    }
    const workId = createHash('sha256').update(JSON.stringify(entries.map((r) => [r.relative, createHash('sha256').update(r.bytes).digest('hex')]))).digest('hex').slice(0, 16)
    const workDir = join(docs.exportRoot(), 'document-list', workId), root = join(workDir, 'materials')
    mkdirSync(root, { recursive: true })
    for (const e of entries) { const t = join(root, ...e.relative.split('/')); mkdirSync(dirname(t), { recursive: true }); writeFileSync(t, e.bytes) }
    const manifestPath = join(workDir, 'manifest-prepared.json')
    const outcome = await documentSkillExecute({ kind: 'docx', operation: 'document-list', args: ['--input', root, '--prepare-only', '--manifest', manifestPath] }, { workspace: docs.exportRoot(), signal: request.signal }, pdfTools)
    const payload = outcome?.output ?? {}
    return json({ ...payload, ok: payload.status !== 'error' && outcome?.isError !== true, workId, classificationCandidates: payload.classification_candidates ?? [], errors: payload.errors ?? [] })
  } catch (error) {
    return json({ ok: false, code: error?.code || 'document_list_failed', error: error instanceof Error ? error.message : String(error) }, Number(error?.status) || 400)
  }
}

async function handleDocListGenerate(request, { docs, pdfTools, json }) {
  try {
    const body = (await request.json()) ?? {}, workId = str(body.workId ?? body.work_id)
    if (!/^[0-9a-f]{8,32}$/.test(workId)) return json({ ok: false, code: 'document_list_failed', error: '缺少有效 workId' }, 400)
    const workDir = join(docs.exportRoot(), 'document-list', workId), root = join(workDir, 'materials')
    if (!existsSync(root)) return json({ ok: false, code: 'document_list_failed', error: '先执行 prepare 生成归组建议（workId 不存在）' }, 404)
    const classifications = Array.isArray(body.classifications) ? body.classifications : (Array.isArray(body.classification) ? body.classification : [])
    const clsPath = join(workDir, 'classification.json'), outputPath = join(workDir, 'out', 'document_list.docx'), manifestPath = join(workDir, 'manifest.json')
    writeFileSync(clsPath, JSON.stringify({ classifications }, null, 2), 'utf8'); mkdirSync(dirname(outputPath), { recursive: true })
    const titleSuffix = str(body.titleSuffix)
    const outcome = await documentSkillExecute({
      kind: 'docx', operation: 'document-list',
      args: ['--input', root, '--output', outputPath, '--classification', clsPath, '--manifest', manifestPath, ...(titleSuffix ? ['--title-suffix', titleSuffix] : [])],
    }, { workspace: docs.exportRoot(), signal: request.signal, caseId: str(body.caseId) }, pdfTools)
    const payload = outcome?.output ?? {}
    return json({ ...payload, ok: payload.status === 'ready', workId })
  } catch (error) {
    return json({ ok: false, code: error?.code || 'document_list_failed', error: error instanceof Error ? error.message : String(error) }, Number(error?.status) || 400)
  }
}

async function runGenerateExcel(input, docxService) {
  const body = input && typeof input === 'object' && !Array.isArray(input) ? input : {}
  const title = str(body.title)
  if (!title) throw docsErrorNamed('缺少工作簿标题（title）', 400, 'xlsx_title_required')
  if (!Array.isArray(body.sheets)) throw docsErrorNamed('sheets 必须是工作表数组', 400, 'xlsx_sheets_required')
  let bytes
  try { bytes = await buildXlsxWorkbook(title, body.sheets) }
  catch (e) { throw docsErrorNamed(e instanceof Error ? e.message : String(e), Number(e?.docsStatus) || 400, e?.code || 'xlsx_generate_failed') }
  const sheetNames = sheetNamesOf(title, body.sheets)
  const providedName = str(body.filename).replace(/\.xlsx$/i, '')
  const fallbackName = (providedName || title.replace(/\.xlsx$/i, '')).replace(/[\\/]/g, '-').replace(/\.\./g, '-').trim() || 'document'
  const filename = safeExportName(providedName, fallbackName, 'xlsx')
  const reg = await docxService.import({ filename, contentBase64: bytes.toString('base64'), caseId: str(body.caseId ?? body.case_id), artifactRole: 'deliverable', sourceOf: 'generate_excel', deliverableBatch: '' })
  return { ok: true, documentId: reg.document.id, revision: reg.document.revision, filename, title, sheetNames, sheetCount: sheetNames.length, bytes: bytes.length }
}

export function mountDeliverablesAndXlsx(ctx, { apiRoute, json, docs, pdfTools, reviewModelPreferences, reviewModelCatalog, getDocxService }) {
  apiRoute('/bates', ['POST'], (req) => handleBates(req, { docs, pdfTools, json }))
  apiRoute('/document-list/prepare', ['POST'], (req) => handleDocListPrepare(req, { docs, pdfTools, json }))
  apiRoute('/document-list/generate', ['POST'], (req) => handleDocListGenerate(req, { docs, pdfTools, json }))
  apiRoute('/ai/preferences', ['GET', 'HEAD', 'POST'], async (req) => {
    if (req.method === 'POST') {
      const b = (await req.json()) ?? {}, r = reviewModelPreferences.set(b.task ?? b.taskKey, b.model ?? b.modelId)
      return json(r.ok ? { ...r, preferences: reviewModelPreferences.all() } : { ...r, reason_code: r.code }, r.ok ? 200 : 400)
    }
    const url = new URL(req.url), task = url.searchParams.get('task'), preferences = reviewModelPreferences.all()
    if (!task) return json({ ok: true, tasks: reviewModelPreferences.tasks, preferences })
    const resolved = reviewModelPreferences.resolve({ task, explicitModel: url.searchParams.get('explicitModel') ?? '', confirmedModel: url.searchParams.get('confirmedModel') ?? '', catalog: reviewModelCatalog() })
    return json({ ok: resolved.ok, ...(resolved.ok ? {} : { code: resolved.code, error: resolved.error }), task, preference: reviewModelPreferences.get(task), resolved, preferences }, resolved.ok ? 200 : 409)
  })
  ctx.tools.register(defineTool({
    name: 'generate_excel',
    description: '生成多工作表 Excel（.xlsx）并存入文书库：按 sheets 给工作表名、表头（header）与二维字符串行值；同名工作表自动加后缀，文本按字面保存，返回文书库 documentId。',
    parameters: {
      title: { type: 'string', required: true },
      sheets: { type: 'array', required: true, items: { type: 'object', additionalProperties: true, properties: { name: { type: 'string' }, header: { type: 'array', items: { type: 'string' } }, columns: { type: 'array', items: { type: 'string' } }, rows: { type: 'array', items: { type: 'array', items: { type: 'string' } } } } } },
      caseId: { type: 'string' }, filename: { type: 'string' },
    },
    execute: async (args) => runGenerateExcel(args ?? {}, getDocxService()),
    presentCall: () => ({ card: 'generic', title: '生成电子表格', kind: 'write' }),
  }))
  apiRoute('/xlsx/generate', ['POST'], async (req) => json(await runGenerateExcel((await req.json()) ?? {}, getDocxService())))
}
