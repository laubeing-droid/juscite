// Chronology, environment, evidence-catalog, research-export-word, report-templates, case-review/draft, and tabular report export routes.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { utils, write } from 'xlsx'
import { mountChronologyExport } from '../chronology-export.js'
import { documentSkillEnvironment, documentSkillExecute } from '../tools.js'
import { businessRequest } from '../playbooks.js'
import { DOCX_MIME, ODS_MIME, XLSX_MIME } from '../shared/constants.js'
import { str, docsError } from '../shared/utils.js'
import { bodyText, docsErrorNamed, newDocsId } from './schemas.js'
import { safeExportName } from './zip-docx.js'
import { formatWorkerScript, runFormatWorkerCli } from './routes-pdf-format.js'

const reportCell = (v) => str(String(v ?? '')).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').slice(0, 400)
const reportTable = (headers, rows) => [`| ${headers.join(' | ')} |`, `|${headers.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)]

async function exportMarkdownDocx(docs, { markdown, title, filenameBase, workspace, signal }) {
  const exportsDir = docs.exportRoot(); mkdirSync(exportsDir, { recursive: true })
  const unique = newDocsId('md-export'), mdPath = join(exportsDir, `.${unique}.md`), docxPath = join(exportsDir, `.${unique}.docx`)
  try {
    writeFileSync(mdPath, markdown, { encoding: 'utf8', mode: 0o600 })
    const o = await documentSkillExecute({ kind: 'docx', operation: 'from-markdown', args: ['--input', mdPath, '--output', docxPath, '--profile', 'legal-default'] }, { workspace: workspace || exportsDir, signal })
    const out = o?.output ?? {}
    if (o?.isError === true || out.status !== 'ok') throw docsErrorNamed(`Word 导出未完成：${str(out.error) || 'document worker 未返回 ok'}`, 502, 'research_export_failed')
    if (!existsSync(docxPath)) throw docsErrorNamed('Word 导出未产生真实 DOCX 文件', 502, 'research_export_empty')
    const bytes = readFileSync(docxPath)
    if (bytes.length < 8 || bytes.subarray(0, 2).toString('ascii') !== 'PK') throw docsErrorNamed('Word 导出产物不是有效 DOCX', 502, 'research_export_invalid_docx')
    return { filename: safeExportName('', filenameBase || title || '导出文档', 'docx'), mimeType: DOCX_MIME, contentBase64: bytes.toString('base64') }
  } finally { for (const p of [mdPath, docxPath]) { try { unlinkSync(p) } catch {} } }
}

function renderReportBlock(kind, snapshot, evidenceAll) {
  if (kind === 'case_summary') {
    const c = snapshot.case && typeof snapshot.case === 'object' ? snapshot.case : {}
    const rows = [['案件', c.title ?? c.name ?? snapshot.caseTitle ?? ''], ['案号', c.case_no ?? c.caseNo ?? ''], ['法院', c.court ?? ''], ['状态', c.case_status ?? c.status ?? ''], ['摘要', c.summary ?? c.case_summary ?? snapshot.caseSummary ?? '']].filter(([, v]) => str(String(v ?? '')))
    return ['## 案件概况', '', ...(rows.length ? rows.map(([l, v]) => `- ${l}：${str(String(v))}`) : ['（未提供案件概况）'])].join('\n')
  }
  if (kind === 'catalog') {
    const rows = Array.isArray(snapshot.catalog?.rows) ? snapshot.catalog.rows : (Array.isArray(snapshot.catalog) ? snapshot.catalog : evidenceAll)
    const lines = ['## 证据目录', '', ...reportTable(['序号', '证据名称', '来源', '证明目的', '状态'], rows.map((r, i) => [String(i + 1), reportCell(r?.name ?? r?.title ?? ''), reportCell(r?.source ?? r?.originalLocation ?? ''), reportCell(r?.proof ?? r?.purpose ?? r?.content ?? ''), reportCell(r?.status ?? r?.selectionStatus ?? r?.tag ?? '')]))]
    if (!rows.length) lines.push('（无目录记录）')
    return lines.join('\n')
  }
  if (kind === 'qa') {
    const qa = Array.isArray(snapshot.qa) ? snapshot.qa : (Array.isArray(snapshot.questions) ? snapshot.questions : [])
    return ['## 问答与核查', '', ...(qa.length ? qa.map((i) => (i && typeof i === 'object' ? `- 问：${str(String(i.question ?? i.q ?? ''))}　答：${str(String(i.answer ?? i.a ?? '待核'))}` : `- ${str(String(i ?? ''))}`)) : ['（未提供问答记录）'])].join('\n')
  }
  if (kind === 'static') {
    const list = Array.isArray(snapshot.static) ? snapshot.static : Array.isArray(snapshot.staticSections) ? snapshot.staticSections : (snapshot.static && typeof snapshot.static === 'object' ? Object.entries(snapshot.static).map(([k, v]) => `${k}：${v}`) : (typeof snapshot.static === 'string' ? [snapshot.static] : []))
    return ['## 固定说明', '', ...(list.length ? list.map((i) => `- ${str(String(i ?? ''))}`) : ['（未提供固定说明）'])].join('\n')
  }
  if (kind === 'attachments') {
    const list = Array.isArray(snapshot.attachments) ? snapshot.attachments : []
    return ['## 附件', '', ...(list.length ? list.map((i) => (i && typeof i === 'object' ? `- ${str(String(i.name ?? i.title ?? i.sourceId ?? '附件'))}${i.pages ? `（${i.pages} 页）` : ''}${i.note ? `：${str(String(i.note))}` : ''}` : `- ${str(String(i ?? ''))}`)) : ['（未提供附件）'])].join('\n')
  }
  return ''
}

function buildReportTemplateMarkdown(template, rawSnapshot, options = {}) {
  const snapshot = rawSnapshot && typeof rawSnapshot === 'object' ? rawSnapshot : {}
  const blocks = Array.isArray(template.exportBlocks?.blocks) ? template.exportBlocks.blocks : []
  const required = Array.isArray(template.exportBlocks?.required) ? template.exportBlocks.required : []
  const evidenceAll = (Array.isArray(snapshot.evidence) ? snapshot.evidence : []).map((r) => (r && typeof r === 'object' ? r : { name: String(r ?? '') }))
  const ov = Array.isArray(options.evidenceStatusFilter) ? options.evidenceStatusFilter.map(String).filter(Boolean) : []
  const filter = ov.length ? ov : (template.exportBlocks?.evidenceStatusFilter ?? [])
  const statusOf = (r) => str(String(r?.status ?? r?.selectionStatus ?? r?.approvalStatus ?? r?.tag ?? ''))
  const evidenceRows = filter.length ? evidenceAll.filter((r) => filter.includes(statusOf(r))) : evidenceAll
  const missing = [], seen = []
  const caseTitle = str(String(options.caseTitle ?? snapshot.case?.title ?? snapshot.case?.name ?? snapshot.caseTitle ?? ''))
  const vars = { 案件名称: caseTitle || '（案件名称待补）', 案件: caseTitle || '（案件名称待补）', ...(snapshot.vars && typeof snapshot.vars === 'object' ? snapshot.vars : {}) }
  const body = (typeof template.body === 'string' ? template.body : '').replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (m, key) => {
    if (Object.hasOwn(vars, key)) return String(vars[key] ?? '')
    if (!seen.includes(key)) { seen.push(key); missing.push({ block: 'template', code: 'missing_variable', name: key, message: `模板变量缺失：${key}` }) }
    return m
  })
  const sections = []
  for (const kind of blocks) {
    if (kind === 'evidence') {
      const sec = ['## 证据表', '', ...(filter.length ? [`> 状态过滤：${filter.join('、')}（仅适用于证据表）`, ''] : []), ...reportTable(['序号', '证据名称', '来源', '状态'], evidenceRows.map((r, i) => [String(i + 1), reportCell(r.name ?? r.title ?? ''), reportCell(r.source ?? r.originalLocation ?? ''), reportCell(statusOf(r))]))]
      if (!evidenceRows.length) {
        sec.push('（无匹配证据记录）')
        if (required.includes('evidence')) { sec.push('> **【缺项】必选证据表为空**：未提供匹配的证据记录，待补材料后再出件。'); missing.push({ block: 'evidence', code: 'required_evidence_empty', message: '必选证据表为空' }) }
      }
      sections.push(sec.join('\n'))
    } else { const rendered = renderReportBlock(kind, snapshot, evidenceAll); if (rendered) sections.push(rendered) }
  }
  return { markdown: [body.trim(), ...sections].filter(Boolean).join('\n\n') + '\n', missing, blocks, required, evidenceStatusFilter: filter, evidenceCount: evidenceAll.length, filteredEvidenceCount: evidenceRows.length, filteredOut: evidenceAll.length - evidenceRows.length }
}

function composeReviewDraftContent(baseContent, { scope, gaps }) {
  const content = bodyText(baseContent), marker = '## 来源与待核范围'
  if (content.includes(marker)) return content
  const scopeText = Array.isArray(scope) ? scope.map((i) => String(i ?? '')).filter(Boolean).join('；') : str(scope)
  const gapRows = (Array.isArray(gaps) ? gaps : []).map((i) => {
    if (typeof i === 'string') return i.trim()
    if (!i || typeof i !== 'object') return ''
    const kind = str(i.kind ?? i.code ?? 'pending'), detail = str(String(i.text ?? i.message ?? i.citation ?? i.issue ?? ''))
    return detail ? `${kind}：${detail}` : kind
  }).filter(Boolean)
  return [content, '', '', marker, '', `- 范围：${scopeText || '按已确认输入与所选材料版本组稿（未声称通读全卷）'}`, gapRows.length ? '- 待核事项（留待核，不代填、不冒称已核）：' : '- 待核事项：无（章节齐全仍不视为法律已核）', ...gapRows.map((r) => `  - ${r}`)].join('\n')
}

async function handleEvidenceCatalog(request, { docxService, config, json }) {
  const b = (await request.json()) ?? {}, catalog = b.catalog && typeof b.catalog === 'object' ? b.catalog : b
  if (!catalog || typeof catalog !== 'object' || !Array.isArray(catalog.rows)) throw docsError('证据目录快照缺失或格式无效（需要 catalog.rows）', 400)
  const worker = formatWorkerScript(); if (!worker) throw docsError('docx_worker.py 未找到（JUSCITE_DOCX_WORKER 未设且开发树推导失败）', 503)
  const dir = mkdtempSync(join(tmpdir(), '.juscite-evidence-catalog-'))
  try {
    const catPath = join(dir, 'catalog.json'), outPath = join(dir, 'evidence-catalog.docx')
    writeFileSync(catPath, JSON.stringify(catalog), { encoding: 'utf8', mode: 0o600 })
    const res = await runFormatWorkerCli({ args: [worker, 'evidence-catalog', '--input', catPath, '--output', outPath], cwd: dirname(worker), timeoutMs: 300_000 }, config)
    if (res.timedOut) return json({ ok: false, error: '证据目录出件超时（300s），未登记文档', worker_status: 'timeout' }, 503)
    let payload
    try { payload = JSON.parse(res.stdout) } catch { return json({ ok: false, error: `证据目录 worker 返回非 JSON（exit ${res.code}；stderr: ${String(res.stderrTail || '').slice(0, 200)}）`, worker_status: 'error' }, 502) }
    if (payload.status !== 'ok' || !existsSync(outPath)) return json({ ok: false, error: str(payload.error) || '证据目录出件未完成', worker_status: str(payload.status) || 'error' }, Number(payload.docsStatus) || 502)
    const bytes = readFileSync(outPath), caseId = str(catalog.caseId)
    const sourceIds = [...new Set([...catalog.rows.map((r) => str(r?.sourceId || r?.fid || '')), ...(Array.isArray(catalog.attachments) ? catalog.attachments : []).map((i) => str(i?.sourceId || ''))].filter(Boolean))]
    const filename = safeExportName('', str(catalog.title) || `证据目录-${caseId || 'case'}`, 'docx')
    const reg = await docxService.import({ filename, contentBase64: bytes.toString('base64'), caseId, artifactRole: 'deliverable', sourceOf: `evidence-catalog:${str(catalog.batch?.id || '')}`, deliverableBatch: str(catalog.batch?.title || '') })
    return json({ ok: true, documentId: reg.document.id, revision: reg.document.revision, filename, contentBase64: bytes.toString('base64'), widths: payload.widths, totalWidth: payload.totalWidth, rows: payload.rows, groups: payload.groups, groupEndRows: payload.groupEndRows, attachments: payload.attachments, attachmentPages: payload.attachmentPages, pageNumbering: payload.pageNumbering, pageField: payload.pageField, sourceIds, sourceRefs: { catalogRevision: catalog.batch?.revision ?? null, sourceIds }, caseNo: payload.caseNo ?? '', court: payload.court ?? '', note: '8 列证据目录按列宽函数一次计算全部行列宽（10137 twips）；未知案件信息留空。' })
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

// Inlined from removed single-caller shell reports.js.
function mountTabularReportExport(ctx) {
  ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-docs/reports/export', methods: ['POST'], requestBody: 'buffered',
    async fetch(request) {
      const { format, headers, rows, numericColumns, encoding, metadata } = await request.json()
      const valid = ['xlsx', 'ods'].includes(format) && Array.isArray(headers) && headers.length && headers.length <= 64 && headers.every((s) => typeof s === 'string') && Array.isArray(numericColumns) && !numericColumns.some((n) => !Number.isInteger(n) || n < 0 || n >= headers.length) && Array.isArray(rows) && rows.length <= 50000 && !rows.some((r) => !Array.isArray(r) || r.length !== headers.length || r.some((v, i) => (numericColumns.includes(i) ? !Number.isFinite(v) : typeof v !== 'string')))
      if (!valid) return Response.json({ error: 'report_cells_invalid' }, { status: 400 })
      const book = utils.book_new()
      utils.book_append_sheet(book, utils.aoa_to_sheet([headers, ...rows]), '明细')
      if (metadata && typeof metadata === 'object') utils.book_append_sheet(book, utils.aoa_to_sheet(Object.entries(metadata).map(([k, v]) => [k, typeof v === 'number' ? v : String(v)])), '范围与汇总')
      const bytes = write(book, { bookType: format, type: 'buffer' }), cache = { 'cache-control': 'no-store' }
      if (encoding === 'base64') return Response.json({ base64: bytes.toString('base64') }, { headers: cache })
      return new Response(bytes, { headers: { ...cache, 'content-type': format === 'ods' ? ODS_MIME : XLSX_MIME, 'content-disposition': `attachment; filename="report.${format}"` } })
    },
  }))
}

export function mountReportsAndCatalogRoutes(ctx, { docs, docxService, config, apiRoute, json }) {
  mountTabularReportExport(ctx)
  mountChronologyExport(ctx, { apiRoute, json, docs: { exportsDir: () => docs.exportRoot(), createDocument: (i) => docs.createDocument(i) } })
  apiRoute('/environment', ['GET', 'HEAD'], async () => json({ ok: true, ...(await documentSkillEnvironment()) }))
  apiRoute('/evidence-catalog', ['POST'], (req) => handleEvidenceCatalog(req, { docxService, config, json }))
  apiRoute('/research-export-word', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, md = typeof b.markdown === 'string' ? b.markdown : '', title = str(b.title)
    if (!md.trim()) throw docsErrorNamed('导出正文不能为空', 400, 'research_export_markdown_missing')
    if (!title) throw docsErrorNamed('导出标题不能为空', 400, 'research_export_title_missing')
    const revRaw = b.reportRevision ?? b.report_revision
    const revTag = revRaw != null && String(revRaw) !== '' ? `-r${str(String(revRaw))}` : '-rdraft'
    const ex = await exportMarkdownDocx(docs, { markdown: md, title, filenameBase: `${title}${revTag}`, workspace: docs.exportRoot(), signal: req.signal })
    return json({ ok: true, filename: ex.filename, mimeType: ex.mimeType, contentBase64: ex.contentBase64, recordId: str(b.recordId ?? b.record_id), reportRevision: revRaw ?? null })
  })
  apiRoute('/report-templates', ['GET', 'HEAD'], () => {
    const templates = docs.listReportTemplates()
    return json({ ok: true, templates, builtin: templates.filter((t) => t.builtin), custom: templates.filter((t) => !t.builtin) })
  })
  apiRoute('/report-templates/export', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, tid = str(b.templateId ?? b.template_id ?? b.id)
    if (!tid) throw docsErrorNamed('缺少报告模板 id', 400, 'report_template_missing')
    const template = docs.getTemplate(tid)
    if (!Array.isArray(template.exportBlocks?.blocks) || !template.exportBlocks.blocks.length) throw docsErrorNamed('模板未配置导出区块（exportBlocks）', 400, 'export_blocks_missing')
    const snapshot = b.snapshot && typeof b.snapshot === 'object' && !Array.isArray(b.snapshot) ? { ...b.snapshot } : {}
    const caseId = str(b.caseId ?? b.case_id ?? snapshot.caseId ?? snapshot.case?.id)
    if (caseId) {
      if (!snapshot.case) snapshot.case = (await businessRequest('/v1/dsh/plugin-api/api/juscite-cases/workbench/case?id=' + encodeURIComponent(caseId), undefined, req.headers, req.signal))?.case ?? null
      if (!Array.isArray(snapshot.evidence)) { const l = await businessRequest('/v1/dsh/plugin-api/api/juscite-cases/evidence?caseId=' + encodeURIComponent(caseId), undefined, req.headers, req.signal); snapshot.evidence = Array.isArray(l?.evidence) ? l.evidence : [] }
    }
    const built = buildReportTemplateMarkdown(template, snapshot, { caseTitle: b.caseTitle ?? b.case_title, evidenceStatusFilter: Array.isArray(b.evidenceStatusFilter ?? b.evidence_status_filter) ? (b.evidenceStatusFilter ?? b.evidence_status_filter) : undefined })
    const report = { ok: true, templateId: template.id, templateName: template.name, builtin: Boolean(template.builtin), caseId, blocks: built.blocks, required: built.required, evidenceStatusFilter: built.evidenceStatusFilter, filteredOut: built.filteredOut, evidenceCount: built.evidenceCount, filteredEvidenceCount: built.filteredEvidenceCount, missing: built.missing, markdown: built.markdown }
    const fmt = str(b.format || 'md').toLowerCase()
    if (fmt === 'html') throw docsErrorNamed('报告 HTML 由客户端 buildReportHtml 生成；服务端导出请用 format=docx 或 md', 400, 'report_export_format_unsupported')
    if (fmt !== 'docx') return json({ ...report, format: 'md' })
    const titleBase = str(b.title) || str(snapshot.case?.title ?? snapshot.case?.name) || template.name
    const ex = await exportMarkdownDocx(docs, { markdown: built.markdown, title: titleBase, filenameBase: `${titleBase}-${template.name}`, workspace: docs.exportRoot(), signal: req.signal })
    return json({ ...report, format: 'docx', filename: ex.filename, mimeType: ex.mimeType, contentBase64: ex.contentBase64 })
  })
  apiRoute('/case-review/draft', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, caseId = str(b.caseId ?? b.case_id)
    if (!caseId) throw docsErrorNamed('缺少 caseId', 400, 'case_review_case_missing')
    const content = typeof b.content === 'string' ? b.content : ''
    if (!content.trim()) throw docsErrorNamed('阅卷草稿正文不能为空', 400, 'case_review_content_missing')
    const scope = b.scope ?? '', gaps = Array.isArray(b.gaps) ? b.gaps : (Array.isArray(b.pending) ? b.pending : [])
    const persisted = composeReviewDraftContent(content, { scope, gaps }), docId = str(b.documentId ?? b.document_id)
    let doc, created = false
    try {
      if (docId) {
        const exp = b.expectedRevision ?? b.expected_revision
        if (exp == null) throw docsErrorNamed('修改阅卷草稿须带 expectedRevision（绑定读取时 revision）', 400, 'case_review_revision_required')
        doc = docs.updateDocument(docId, { expected_revision: Number(exp), content: persisted, ...(str(b.title) ? { title: str(b.title) } : {}), note: str(b.note) || `阅卷草稿保存（源版本 ${str(b.sourceRevision ?? b.source_revision) || '未标'}）` })
      } else { doc = docs.createDocument({ caseId, title: str(b.title) || `阅卷报告草稿：${caseId}`, kind: '阅卷报告', content: persisted, artifact_role: 'deliverable', source_of: `case-review:${caseId}`, deliverable_batch: `case-review-${caseId}` }); created = true }
    } catch (e) { if (e?.docsStatus === 409 && !e.code) e.code = 'document_revision_conflict'; throw e }
    const stored = docs.getDocument(doc.id)
    if (stored.content !== persisted) throw docsErrorNamed('阅卷草稿回读不一致', 502, 'case_review_persist_mismatch')
    return json({ ok: true, created, documentId: stored.id, revision: stored.revision, content: stored.content, scope, gaps, sourceRevision: b.sourceRevision ?? b.source_revision ?? null })
  })
}
