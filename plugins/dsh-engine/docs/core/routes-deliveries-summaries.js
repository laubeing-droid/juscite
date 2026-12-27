// Deliveries, document summaries, work-reports, evidence-export, chronicle-export, and trial-matrix routes.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createDeliveriesService } from '../deliveries.js'
import { buildEvidenceExports, planBundleExport } from '../evidence-export.js'
import { documentSkillExecute, runChronicleScript, executeTrialMatrixExport } from '../tools.js'
import { businessRequest } from '../playbooks.js'
import { transact } from '../governance.js'
import { XLSX_MIME } from '../shared/constants.js'
import { str, nowIso, docsError } from '../shared/utils.js'
import { newDocsId } from './schemas.js'
import { safeExportName } from './zip-docx.js'

export function chronicleSkillRoot() {
  for (let dir = dirname(fileURLToPath(import.meta.url)); dir && dir !== dirname(dir); dir = dirname(dir)) {
    const cand = join(dir, 'packaging', 'assets-src', 'skills')
    if (existsSync(join(cand, 'viz-chronicle-master', 'scripts', 'build_docx.js'))) return cand
  }
  throw docsError('viz-chronicle-master 技能根未找到（packaging/assets-src/skills）', 503)
}

async function resolveDeliveryActor() {
  if (process.env.JUSCITE_TEAM_MODE !== '1') return 'local-counsel（单人明确自确认）'
  const auth = await businessRequest('/v1/dsh/plugin-api/api/juscite-workspace/access/authorize').catch(() => null)
  const principal = auth?.ok && auth?.authenticated ? str(auth.principalId) : ''
  if (!principal) throw docsError('多人模式需要稳定 principal 才能签发', 403)
  return principal
}

function buildWorkReportData({ logs, from, until, caseId, caseTitle = '' }) {
  const start = Date.parse(String(from ?? '')), end = Date.parse(String(until ?? ''))
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) throw docsError('需要有效的报告时段（from ≤ until，ISO 日期）', 400)
  const rows = (Array.isArray(logs) ? logs : []).filter((r) => { const at = Number(r?.occurred); return Number.isFinite(at) && at >= start && at <= end }).sort((a, b) => (Number(a.occurred) - Number(b.occurred)) || String(a.id).localeCompare(String(b.id)))
  const timeline = rows.map((r) => {
    const c = r.candidate && typeof r.candidate === 'object' ? r.candidate : null
    return {
      id: r.id, occurred: Number(r.occurred), date: new Date(Number(r.occurred)).toISOString().slice(0, 10),
      kind: typeof c?.kind === 'string' && c.kind.trim() ? c.kind : '待整理',
      summary: typeof c?.summary === 'string' && c.summary.trim() ? c.summary : '待整理（无结构化摘要）',
      progress: Array.isArray(c?.progress) ? c.progress : [], todos: Array.isArray(c?.todos) ? c.todos : [],
      deadlines: Array.isArray(c?.deadlines) ? c.deadlines : [], risks: Array.isArray(c?.risks) ? c.risks : [],
      override: typeof r.raw === 'string' && r.raw !== '' && r.body !== r.raw,
      current: String(r.body ?? ''), raw: String(r.raw ?? ''), sourceRevision: r.sourceRevision ?? null,
    }
  })
  const byKind = new Map()
  for (const item of timeline) byKind.set(item.kind, (byKind.get(item.kind) ?? 0) + 1)
  return { caseId: str(caseId), caseTitle: str(caseTitle), from: new Date(start).toISOString().slice(0, 10), until: new Date(end).toISOString().slice(0, 10), total: Array.isArray(logs) ? logs.length : 0, selected: timeline.length, overrideCount: timeline.filter((i) => i.override).length, byKind: Object.fromEntries(byKind), timeline }
}

function buildWorkReportMarkdown(report) {
  const lines = [`# 工作报告（${report.from} 至 ${report.until}）`, '', `- 案件：${report.caseTitle || report.caseId || '待补（无案件标题）'}`, `- 日志：选中 ${report.selected} 条 / 时段内全量 ${report.total} 条`, `- 人工修改：${report.overrideCount} 条`, '', '## 时间轴', '']
  if (!report.timeline.length) lines.push('（选定时段内无工作日志）', '')
  for (const item of report.timeline) {
    lines.push(`### ${item.date} · ${item.kind} · ${item.id}`, '', item.summary, '')
    if (item.progress.length) lines.push('进展：' + item.progress.join('；'), '')
    if (item.todos.length) lines.push('待办建议（待人工核实，不自动创建任务）：' + item.todos.join('；'), '')
    if (item.deadlines.length) lines.push('待核期限（待人工核实）：' + item.deadlines.join('；'), '')
    if (item.risks.length) lines.push('风险提示：' + item.risks.join('；'), '')
    if (item.override) lines.push(`原话（人工修改前）：${item.raw.slice(0, 500)}`, '', `当前内容（人工修改后，报告采用）：${item.current.slice(0, 500)}`, '')
    else lines.push(`原话：${item.current.slice(0, 500)}`, '')
  }
  lines.push('## 记录概览', '')
  for (const [k, v] of Object.entries(report.byKind)) lines.push(`- ${k}：${v} 条`)
  if (!Object.keys(report.byKind).length) lines.push('-（无记录）')
  lines.push('', '> 本报告按已登记工作日志确定性聚合；未知字段标「待整理」不自动补编。', '')
  return lines.join('\n')
}

export function createSummaryStore(db, docs) {
  db.exec(`CREATE TABLE IF NOT EXISTS document_summaries (id TEXT PRIMARY KEY, document_id TEXT NOT NULL, revision INTEGER NOT NULL, content TEXT NOT NULL DEFAULT '', context TEXT NOT NULL DEFAULT '', author TEXT NOT NULL DEFAULT '', origin TEXT NOT NULL DEFAULT 'candidate', source_revision INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_document_summaries_doc ON document_summaries(document_id, revision);`)
  const toRow = (r) => ({ id: r.id, documentId: r.document_id, revision: Number(r.revision), content: r.content, context: r.context, author: r.author, origin: r.origin, sourceRevision: Number(r.source_revision), createdAt: r.created_at })
  const listSummaries = (docId) => db.prepare('SELECT * FROM document_summaries WHERE document_id = ? ORDER BY revision').all(str(docId)).map(toRow)
  const staleOf = (s, docRev) => Number(s?.sourceRevision ?? 0) < Number(docRev ?? 1)
  const saveSummary = ({ documentId, content, context = '', author = '', origin = 'candidate', sourceRevision, expectedSummaryRevision }) => transact(db, () => {
    const doc = docs.getDocument(str(documentId))
    if (doc.deleted_at) throw docsError('文书已删除，不能写摘要', 404)
    const rows = listSummaries(documentId), latest = rows.at(-1) ?? null, latestRev = latest?.revision ?? 0
    if (expectedSummaryRevision != null && Number(expectedSummaryRevision) !== latestRev) throw Object.assign(docsError('摘要已过时：另一方已修改摘要，请刷新后重试（expectedSummaryRevision 不一致）', 409), { code: 'summary_stale' })
    if (latest && String(latest.content) === String(content ?? '') && origin !== 'accepted') return { unchanged: true, summary: latest, summaries: rows, documentRevision: doc.revision }
    const rev = latestRev + 1, id = newDocsId('summary')
    db.prepare('INSERT INTO document_summaries(id, document_id, revision, content, context, author, origin, source_revision, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(id, doc.id, rev, String(content ?? ''), str(context), str(author), str(origin), Number.isSafeInteger(sourceRevision) ? sourceRevision : doc.revision, nowIso())
    return { unchanged: false, summary: toRow(db.prepare('SELECT * FROM document_summaries WHERE id = ?').get(id)), summaries: listSummaries(documentId), documentRevision: doc.revision }
  })
  const adoptSummary = ({ documentId, summaryId, author = '', expectedSummaryRevision }) => {
    const cand = listSummaries(str(documentId)).find((i) => i.id === str(summaryId))
    if (!cand) throw docsError('候选摘要不存在', 404)
    const r = saveSummary({ documentId, content: cand.content, context: cand.context, author: str(author) || '律师采纳', origin: 'accepted', expectedSummaryRevision })
    return { ...r, adoptedFrom: cand.id, stale: staleOf(r.summary, r.documentRevision) }
  }
  const restoreSummary = ({ documentId, summaryId, author = '', expectedSummaryRevision }) => {
    const tgt = listSummaries(str(documentId)).find((i) => i.id === str(summaryId))
    if (!tgt) throw docsError('历史摘要不存在', 404)
    const r = saveSummary({ documentId, content: tgt.content, context: `恢复自摘要 r${tgt.revision}`, author: str(author) || '律师恢复', origin: 'restored', expectedSummaryRevision })
    return { ...r, restoredFrom: tgt.id, stale: staleOf(r.summary, r.documentRevision) }
  }
  return { saveSummary, adoptSummary, restoreSummary, listSummaries, staleOf }
}

async function handleEvidenceBundle(request, { docs, json }) {
  const b = (await request.json()) ?? {}, plan = planBundleExport(b.snapshot ?? {})
  let runPdf
  for (let dir = dirname(fileURLToPath(import.meta.url)); dir && dir !== dirname(dir); dir = dirname(dir)) {
    const bridge = join(dir, 'packaging', 'assets-src', 'skills', 'legal_document_formatting', 'scripts', 'pdf-bridge.mjs')
    if (existsSync(bridge)) { runPdf = (await import(pathToFileURL(bridge).href)).runPdf; break }
  }
  if (!runPdf) throw docsError('PDF_ENGINE_UNAVAILABLE（pdf-bridge 未找到）', 503)
  const pages = []
  for (const f of plan.files) {
    request.signal.throwIfAborted()
    let bytes = Buffer.from(String(f.contentBase64 ?? ''), 'base64')
    if (f.kind === 'image') bytes = (await runPdf('images-to-pdf', [{ name: f.name, bytes }], {}, request.signal)).bytes
    pages.push({ name: f.name, bytes })
  }
  const { info, bytes } = await runPdf('merge-supplement', pages, { sourceIds: plan.sourceIds, includeToc: b.includeToc !== false, preserveOutline: false }, request.signal)
  const sub = join(docs.exportRoot(), 'evidence-exports'); mkdirSync(sub, { recursive: true })
  const filename = safeExportName('', `证据合卷-${nowIso().slice(0, 19).replace(/[-:T]/g, '')}`, 'pdf')
  writeFileSync(join(sub, filename), bytes, { flag: 'wx', mode: 0o600 })
  const reg = docs.createDocument({ title: str(b.title) || filename.replace(/\.pdf$/, ''), kind: '合卷', case_id: str(b.caseId), attachment_path: join(sub, filename), artifact_role: 'deliverable', source_of: `evidence-export:bundle${plan.revision ? `@r${plan.revision}` : ''}`, deliverable_batch: str(b.deliverableBatch ?? b.deliverable_batch) })
  return json({ ok: true, documentId: reg.id, revision: reg.revision, filename, records: info?.entries ?? [], pageMap: info?.pageMap ?? [], tocPages: info?.tocPages ?? 0, missing: plan.missing, skipped: plan.skipped, snapshotRevision: plan.revision, contentBase64: bytes.toString('base64'), note: '合卷目录页码与实际页对账见 records（start/end 绑定本冻结快照 revision）。' })
}

async function handleChronicleExport(request, { docs, docxService, json }) {
  const b = (await request.json()) ?? {}, caseId = str(b.caseId)
  if (!caseId) throw docsError('缺少 caseId', 400)
  const skillRoot = chronicleSkillRoot()
  const factRes = await businessRequest('/v1/dsh/plugin-api/api/juscite-cases/facts/export', { caseId, ...(b.expectedRevision != null ? { expectedRevision: b.expectedRevision } : {}) }, request.headers, request.signal)
  const casefile = factRes?.casefile
  if (!casefile || !Array.isArray(casefile.facts)) throw docsError('事实底稿快照不可用（cases facts/export）', 404)
  const dir = mkdtempSync(join(tmpdir(), '.juscite-chronicle-'))
  try {
    const cf = join(dir, 'casefile.json'), ri = join(dir, 'render-input.json'), raw = join(dir, 'chronicle-raw.docx'), fin = join(dir, 'chronicle-final.docx')
    writeFileSync(cf, JSON.stringify(casefile), 'utf8')
    const bridge = { cwd: dir, signal: request.signal, skillRoot, timeoutMs: 120000 }
    const toRender = await runChronicleScript('to_render.py', [cf, ri], bridge)
    if (toRender.error || toRender.exitCode !== 0 || !existsSync(ri)) throw docsError(`to_render 未完成（exit ${toRender.exitCode}${toRender.error ? '，' + toRender.error : ''}）：${String(toRender.stderr || '').slice(-200)}`, 502)
    const built = await runChronicleScript('build_docx.js', [ri, raw], bridge)
    if (built.error || built.exitCode !== 0 || !existsSync(raw)) throw docsError(`build_docx 未完成（exit ${built.exitCode}${built.error ? '，' + built.error : ''}）：${String(built.stderr || '').slice(-200)}`, 502)
    const post = await runChronicleScript('postprocess_docx.py', [raw, fin, str(b.fontSize ?? '23')], bridge)
    if (post.error || post.exitCode !== 0 || !existsSync(fin)) throw docsError(`postprocess 未完成（exit ${post.exitCode}${post.error ? '，' + post.error : ''}）：${String(post.stderr || '').slice(-200)}`, 502)
    const bytes = readFileSync(fin), snapRev = factRes?.revision ?? null
    const reg = await docxService.import({ filename: safeExportName('', `案件大事记-${caseId}${snapRev ? `-r${snapRev}` : ''}`, 'docx'), contentBase64: bytes.toString('base64'), caseId, artifactRole: 'deliverable', sourceOf: `viz-chronicle:casefile${snapRev ? `-r${snapRev}` : ''}`, deliverableBatch: `chronicle-${caseId}` })
    return json({ ok: true, documentId: reg.document.id, revision: reg.document.revision, contentBase64: bytes.toString('base64'), snapshotRevision: snapRev, toRender: toRender.stdout.trim().split(/\r?\n/).filter(Boolean).pop() ?? '', check: factRes?.check ?? null, note: '表内文字与 render input 一致由 to_render 只映射保证；FID 书签在 DOCX 中可程序核对。' })
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

function mountWorkAndEvidenceRoutes({ docs, docxService, apiRoute, json }) {
  apiRoute('/work-reports/generate', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, caseId = str(b.caseId); if (!caseId) throw docsError('缺少 caseId', 400)
    const res = await businessRequest('/v1/dsh/plugin-api/api/juscite-cases/workbench/logs', { caseId, action: 'list' }, req.headers, req.signal)
    const report = buildWorkReportData({ logs: res?.rows, from: b.from, until: b.until, caseId, caseTitle: str(b.caseTitle) }), markdown = buildWorkReportMarkdown(report)
    const dir = mkdtempSync(join(tmpdir(), '.juscite-work-report-'))
    try {
      const mdPath = join(dir, 'report.md'), docxPath = join(dir, 'report.docx'); writeFileSync(mdPath, markdown, 'utf8')
      const o = await documentSkillExecute({ kind: 'docx', operation: 'from-markdown', args: ['--input', mdPath, '--output', docxPath, '--profile', str(b.profile || 'legal-default')] }, { workspace: docs.exportRoot(), signal: req.signal })
      if (o?.output?.status !== 'ok' || o.isError === true || !existsSync(docxPath)) return json({ ok: true, markdown, report, docx: { status: 'failed', error: str(o?.output?.error) || 'worker 未完成' }, note: 'DOCX 未生成（具名失败），MD 已返回。' })
      const bytes = readFileSync(docxPath)
      const reg = await docxService.import({ filename: safeExportName('', `工作报告-${report.from}-${report.until}`, 'docx'), contentBase64: bytes.toString('base64'), caseId, artifactRole: 'deliverable', sourceOf: `work-report:${report.from}~${report.until}`, deliverableBatch: `work-report-${caseId}` })
      return json({ ok: true, markdown, report, docx: { status: 'ok' }, documentId: reg.document.id, revision: reg.document.revision, contentBase64: bytes.toString('base64') })
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
  apiRoute('/work-reports/preview', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, caseId = str(b.caseId); if (!caseId) throw docsError('缺少 caseId', 400)
    const res = await businessRequest('/v1/dsh/plugin-api/api/juscite-cases/workbench/logs', { caseId, action: 'list' }, req.headers, req.signal)
    const report = buildWorkReportData({ logs: res?.rows, from: b.from, until: b.until, caseId, caseTitle: str(b.caseTitle) })
    return json({ ok: true, report, markdown: buildWorkReportMarkdown(report) })
  })
  apiRoute('/evidence-export', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}, result = buildEvidenceExports(b.snapshot ?? {}, { kind: str(b.kind) })
    if (str(b.format) !== 'docx') return json({ ok: true, ...result })
    const dir = mkdtempSync(join(tmpdir(), '.juscite-evidence-export-'))
    try {
      const mdPath = join(dir, 'export.md'), docxPath = join(dir, 'export.docx'); writeFileSync(mdPath, result.markdown, 'utf8')
      const o = await documentSkillExecute({ kind: 'docx', operation: 'from-markdown', args: ['--input', mdPath, '--output', docxPath, '--profile', str(b.profile || 'legal-default')] }, { workspace: docs.exportRoot(), signal: req.signal })
      if (o?.output?.status !== 'ok' || o.isError === true || !existsSync(docxPath)) return json({ ok: false, error: str(o?.output?.error) || 'DOCX 出件未完成', markdown: result.markdown }, 502)
      const bytes = readFileSync(docxPath)
      const reg = await docxService.import({ filename: safeExportName('', str(b.title) || `证据材料-${str(b.kind)}`, 'docx'), contentBase64: bytes.toString('base64'), caseId: str(b.caseId), artifactRole: 'deliverable', sourceOf: `evidence-export:${str(b.kind)}`, deliverableBatch: str(b.deliverableBatch ?? b.deliverable_batch) })
      return json({ ok: true, kind: str(b.kind), markdown: result.markdown, revision: result.revision, documentId: reg.document.id, revision_registered: reg.document.revision, contentBase64: bytes.toString('base64') })
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
  apiRoute('/evidence-export/bundle', ['POST'], (req) => handleEvidenceBundle(req, { docs, json }))
  apiRoute('/chronicle-export', ['POST'], (req) => handleChronicleExport(req, { docs, docxService, json }))
  apiRoute('/trial-matrix-export', ['POST'], async (req) => {
    try { const r = await executeTrialMatrixExport((await req.json()) ?? {}, { signal: req.signal, exportRoot: docs.exportRoot() }); return json({ ...r, ok: r.ok !== false }) }
    catch (e) { const named = e?.reasonCode || e?.code; return json({ ok: false, code: e?.code || 'trial_matrix_export_failed', ...(named ? { reason_code: String(named) } : {}), error: e instanceof Error ? e.message : String(e) }, Number(e?.docsStatus) || 400) }
  })
  apiRoute('/trial-matrix-download', ['GET', 'HEAD'], async (req) => {
    const file = str(new URL(req.url).searchParams.get('file') ?? ''), root = resolve(join(docs.exportRoot(), 'trial-matrix')), target = resolve(root, file)
    if (!file || target === root || !target.startsWith(root + sep) || !existsSync(target)) throw docsError('导出文件不存在', 404)
    const name = basename(target)
    return new Response(readFileSync(target), { status: 200, headers: { 'content-type': XLSX_MIME, 'content-disposition': `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, "'")}"; filename*=UTF-8''${encodeURIComponent(name)}`, 'cache-control': 'no-store' } })
  })
}

export function mountDeliveriesAndSummaries({ db, docs, docxService, apiRoute, json, summaryStore }) {
  const deliveries = createDeliveriesService({ db, docs, docx: docxService, exportDir: () => docs.exportRoot() })
  apiRoute('/deliveries/create', ['POST'], async (req) => { const b = (await req.json()) ?? {}; return json({ ok: true, delivery: deliveries.createDelivery({ setId: str(b.setId ?? b.set_id), title: str(b.title), template: str(b.template), actor: await resolveDeliveryActor() }) }) })
  apiRoute('/deliveries/list', ['GET', 'HEAD'], (req) => json({ ok: true, ...deliveries.listDeliveries({ setId: new URL(req.url).searchParams.get('setId') ?? '' }) }))
  apiRoute('/deliveries/get', ['GET', 'HEAD'], (req) => json({ ok: true, delivery: deliveries.getDelivery(new URL(req.url).searchParams.get('id') ?? '') }))
  apiRoute('/deliveries/act', ['POST'], async (req) => { const b = (await req.json()) ?? {}; return json({ ok: true, delivery: deliveries.actOnDelivery(str(b.id), { action: str(b.action), expectedRowVersion: b.expectedRowVersion ?? b.expected_row_version, note: str(b.note), actor: await resolveDeliveryActor() }) }) })
  apiRoute('/deliveries/preview', ['POST'], async (req) => { const b = (await req.json()) ?? {}, p = await deliveries.buildExportPackage(str(b.id), { mode: 'preview', template: str(b.template), actor: await resolveDeliveryActor() }); return json({ ok: true, ...p, contentBase64: readFileSync(p.path).toString('base64') }) })
  apiRoute('/deliveries/finalize', ['POST'], async (req) => { const b = (await req.json()) ?? {}, p = await deliveries.buildExportPackage(str(b.id), { mode: 'final', template: str(b.template), actor: await resolveDeliveryActor() }); return json({ ok: true, ...p, contentBase64: readFileSync(p.path).toString('base64') }) })
  apiRoute('/deliveries/downloads', ['GET', 'HEAD'], (req) => json({ ok: true, downloads: deliveries.listDownloads(new URL(req.url).searchParams.get('id') ?? '') }))
  apiRoute('/deliveries/download', ['GET', 'HEAD'], (req) => {
    const sp = new URL(req.url).searchParams, dl = deliveries.listDownloads(sp.get('id') ?? '').find((i) => i.id === (sp.get('downloadId') ?? ''))
    if (!dl || !existsSync(dl.package_path)) throw docsError('交付包不存在', 404)
    const root = resolve(join(docs.exportRoot(), 'deliveries')), target = resolve(dl.package_path)
    if (!target.startsWith(root)) throw docsError('交付包路径超出数据目录', 400)
    return new Response(readFileSync(target), { status: 200, headers: { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${dl.filename.replace(/[^\x20-\x7e]/g, '_')}"`, 'cache-control': 'no-store' } })
  })
  apiRoute('/deliveries/ledger-graph', ['POST'], async (req) => { const b = (await req.json()) ?? {}; return json({ ok: true, delivery: deliveries.registerLedgerGraphDelivery({ title: str(b.title), sourceRevision: str(b.sourceRevision ?? b.source_revision), artifacts: b.artifacts, caseId: str(b.caseId ?? b.case_id), actor: await resolveDeliveryActor() }) }) })
  apiRoute('/documents/summaries', ['GET', 'HEAD'], (req) => {
    const docId = new URL(req.url).searchParams.get('documentId') ?? '', rows = summaryStore.listSummaries(docId), doc = rows.length ? docs.getDocument(docId) : null, latest = rows.at(-1) ?? null
    return json({ ok: true, summaries: rows, latest, stale: summaryStore.staleOf(latest, doc?.revision), documentRevision: doc?.revision })
  })
  apiRoute('/documents/summaries/save', ['POST'], async (req) => {
    const b = (await req.json()) ?? {}
    const r = summaryStore.saveSummary({ documentId: b.documentId ?? b.document_id, content: str(b.content), context: str(b.context), author: str(b.author), origin: ['candidate', 'accepted'].includes(str(b.origin)) ? str(b.origin) : 'candidate', expectedSummaryRevision: b.expectedSummaryRevision ?? b.expected_summary_revision })
    return json({ ok: true, ...r, stale: summaryStore.staleOf(r.summary, r.documentRevision) })
  })
  apiRoute('/documents/summaries/adopt', ['POST'], async (req) => { const b = (await req.json()) ?? {}; return json({ ok: true, ...summaryStore.adoptSummary({ documentId: b.documentId ?? b.document_id, summaryId: b.summaryId, author: str(b.author), expectedSummaryRevision: b.expectedSummaryRevision ?? b.expected_summary_revision }) }) })
  apiRoute('/documents/summaries/restore', ['POST'], async (req) => { const b = (await req.json()) ?? {}; return json({ ok: true, ...summaryStore.restoreSummary({ documentId: b.documentId ?? b.document_id, summaryId: b.summaryId, author: str(b.author), expectedSummaryRevision: b.expectedSummaryRevision ?? b.expected_summary_revision }) }) })
  mountWorkAndEvidenceRoutes({ docs, docxService, apiRoute, json })
  return { deliveries }
}
