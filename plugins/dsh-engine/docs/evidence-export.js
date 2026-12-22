/**
 * 工作台证据导出族（P02-W08：A0244 四类导出 = 目录/质证/组卷/署名）。
 *
 * 来源：doc-heuristics juscite-doc-heuristics-261205-v0.3.24 source/out/main/index.js（无许可文件，
 * 未授予复制权；业主 2026-12-08 授权范围；登记见 PROVENANCE.md 本包节）
 *   EXPORT_EXECUTE（证据目录：列选择/组头行/组证明目的/落款投影）→ buildCatalogMarkdown
 *   CROSS_EXAM_EXPORT_DOCX（质证意见：单元头/三性/证明目的两段式/落款）→ buildCrossExamMarkdown
 *   EXPORT_DISPUTE_FOCUS_DOCX + DOCUMENT_EXPORT（落款段投影）        → buildSignatureMarkdown
 *   EXPORT_MERGE_PDF（缺件/跳件清单、逐条页码对账）                  → planBundleExport
 * 不带 Electron dialog/DB：本模块是纯投影函数，读「cases 已冻结公开导出快照」
 * （/evidence-workbench/{facts,units} export 冻结面返回的数据，由调用方传入），
 * 产物 DOCX 由 index.js 沿现 docx_worker from-markdown 出件，PDF 合卷走 P01 A0252
 * 的 merge-supplement 两遍目录（同一冻结快照，目录页码绑定冻结 revision）。
 *
 * 修原编号 prefix 双重添加：doc-heuristics把 numberingPrefix 与已含前缀的 serialNumber
 * 直接拼接导致「证据证据1」；本实现 evidenceSerial 只在前缀尚未存在时补一次。
 *
 * @module @juscite/dsh-docs/evidence-export
 */

import { existsSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

/** 编号投影（修原双重前缀）：serialNumber 已带 prefix 时原样保留，否则补一次。 */
export function evidenceSerial(serialNumber, numberingPrefix = '') {
  const serial = String(serialNumber ?? '').trim()
  const prefix = String(numberingPrefix ?? '').trim()
  if (prefix === '') return serial
  if (serial === '') return prefix
  return serial.startsWith(prefix) ? serial : prefix + serial
}

const CELL = (text) => String(text ?? '').replaceAll('|', '\\|').replaceAll('\n', ' ')

function table(headers, rows) {
  const lines = [
    '| ' + headers.map((header) => CELL(header)).join(' | ') + ' |',
    '| ' + headers.map(() => '---').join(' | ') + ' |',
    ...rows.map((row) => '| ' + row.map((cell) => CELL(cell)).join(' | ') + ' |'),
  ]
  return lines.join('\n')
}

/**
 * 证据目录投影（doc-heuristics EXPORT_EXECUTE 列/组/落款；证据内容/证明对象/证明目的各列
 * 保留，已组条目证明目的不重复——组行已给出共同目的时条目目的列留空）。
 * entries: [{ serialNumber, displayName, evidenceContent, evidenceType, evidenceSource,
 *            proofObject, proofContent, pageRange }]
 * groups:  [{ title, proofPurpose, entryIndexes: [int] }]
 */
export function buildCatalogMarkdown(snapshot = {}) {
  const entries = Array.isArray(snapshot.entries) ? snapshot.entries : []
  if (entries.length === 0) throw exportError('没有可导出的证据条目')
  const groups = Array.isArray(snapshot.groups) ? snapshot.groups : []
  const groupedIndexes = new Set(groups.flatMap((group) => group.entryIndexes ?? []))
  const columns = ['序号', '证据名称', '证据内容', '证据种类', '证据来源', '证明对象', '证明目的', '页码']
  const entryRow = (entry, { inGroup = false } = {}) => [
    evidenceSerial(entry.serialNumber, snapshot.numberingPrefix),
    entry.displayName ?? '',
    entry.evidenceContent ?? '',
    entry.evidenceType ?? '',
    entry.evidenceSource ?? '',
    entry.proofObject ?? '',
    // 已组条目的共同目的由组行给出，条目列不重复（doc-heuristics组内 proofContent 置空同款）。
    inGroup ? '' : entry.proofContent ?? '',
    entry.pageRange ?? '',
  ]
  const body = []
  const grouped = groups.filter((group) => (group.entryIndexes ?? []).length > 0)
  const ungrouped = entries.map((entry, index) => ({ entry, index })).filter(({ index }) => !groupedIndexes.has(index))
  for (const group of grouped) {
    body.push(`**${group.title}**`, '')
    if (group.proofPurpose) body.push(`*证明目的：${group.proofPurpose}*`, '')
    body.push(table(columns, (group.entryIndexes ?? []).map((index) => entryRow(entries[index], { inGroup: true }))), '')
  }
  if (ungrouped.length > 0) {
    if (grouped.length > 0) body.push(`**未分组**`, '')
    body.push(table(columns, ungrouped.map(({ entry }) => entryRow(entry))), '')
  }
  return assembleDocument(snapshot, body)
}

/**
 * 质证意见投影（doc-heuristics CROSS_EXAM_EXPORT_DOCX：单元标题 +【质证意见】三性段+证明目的段，
 * 引用证据列表带原编号/页码）。
 * units: [{ title, opinionText, authenticity, legality, relevance,
 *           entries: [{ name, originalNumber, page }], references: [...] }]
 */
export function buildCrossExamMarkdown(snapshot = {}) {
  const units = Array.isArray(snapshot.units) ? snapshot.units : []
  if (units.length === 0) throw exportError('没有选中的质证单元')
  const body = []
  for (const [index, unit] of units.entries()) {
    body.push(`### ${index + 1}. ${unit.title ?? unit.purpose ?? `质证单元${index + 1}`}`, '')
    const refs = (unit.entries ?? []).map((entry) =>
      `${evidenceSerial(entry.originalNumber, snapshot.numberingPrefix)} ${entry.name ?? ''}（第${entry.page ?? '?'}页）`)
    if (refs.length > 0) body.push(`> 涉及证据：${refs.join('；')}`, '')
    body.push('【质证意见】', '')
    const traits = ['authenticity', 'legality', 'relevance']
      .map((key, i) => [['真实性', '合法性', '关联性'][i], unit[key]])
      .filter(([, value]) => typeof value === 'string' && value.trim() !== '')
      .map(([label, value], i) => `${i + 1}.${label}：${value.trim()}`)
    const purpose = typeof unit.purpose === 'string' ? unit.purpose.trim() : ''
    if (traits.length > 0) body.push(...traits, '')
    if (typeof unit.opinionText === 'string' && unit.opinionText.trim() !== '') body.push(unit.opinionText.trim(), '')
    if (purpose) body.push(`${traits.length + 1}.${purpose}`, '')
    // 未知三性不自动编：缺项如实标注待补，不出具结论。
    if (traits.length === 0 && !unit.opinionText) body.push('【待补充：质证意见尚未填写】', '')
  }
  return assembleDocument(snapshot, body)
}

/** 署名/落款页投影（doc-heuristics落款段：提交人/委托诉讼代理人/提交日期）。 */
export function buildSignatureMarkdown(snapshot = {}) {
  const body = [
    `提交人：${snapshot.party ?? ''}`, '',
    '委托诉讼代理人：________________', '',
    `提交日期：${snapshot.signatureDate ?? '____年____月____日'}`, '',
  ]
  if (snapshot.note) body.push(snapshot.note, '')
  return assembleDocument({ ...snapshot, title: snapshot.title ?? '署名页' }, body)
}

/**
 * 组卷合卷计划（doc-heuristics EXPORT_MERGE_PDF 数据投影 + 缺件对账）：
 * 返回 merge-supplement（P01 A0252 两遍目录）所需 files/sourceIds/名称清单；
 * 缺件不是静默全绿——missing 非空且 requireComplete 时具名失败。
 * files: [{ name, kind: 'pdf'|'image', title, serialNumber, contentBase64?, path? }]
 */
export function planBundleExport(snapshot = {}, { requireComplete = true } = {}) {
  const files = Array.isArray(snapshot.files) ? snapshot.files : []
  if (files.length === 0) throw exportError('没有可合并的证据文件')
  const usable = []
  const missing = []
  const skipped = []
  for (const file of files) {
    const serial = evidenceSerial(file.serialNumber, snapshot.numberingPrefix)
    const hasBytes = typeof file.contentBase64 === 'string' && file.contentBase64.length > 0
    if (!hasBytes && typeof file.path !== 'string') { missing.push(serial + ' ' + (file.title ?? file.name ?? '')); continue }
    if (file.kind === 'pdf' || file.kind === 'image') {
      usable.push({ ...file, serial })
    } else {
      skipped.push(`${serial} ${file.title ?? file.name ?? ''}（不支持的格式: ${file.kind ?? '未知'}）`)
    }
  }
  if (missing.length > 0 && requireComplete) {
    throw exportError(`缺件不能出完整合卷：${missing.join('、')}；请补齐后再导出`)
  }
  if (usable.length === 0) throw exportError('没有可合并的证据文件')
  return {
    files: usable.map((file) => ({ name: file.name, kind: file.kind, title: file.title, serial: file.serial,
      ...(file.contentBase64 ? { contentBase64: file.contentBase64 } : { path: file.path }) })),
    sourceIds: usable.map((file) => file.serial),
    titles: usable.map((file) => file.title ?? file.name),
    missing,
    skipped,
    // 合卷目录页码绑定冻结快照：调用方把 snapshot.revision 写进产物 manifest。
    revision: snapshot.revision ?? null,
  }
}

function exportError(message) {
  const error = new Error(message)
  error.docsStatus = 400
  error.code = 'evidence_export_invalid'
  return error
}

function assembleDocument(snapshot, body) {
  const head = [`# ${snapshot.title ?? '证据材料'}`, '']
  if (snapshot.caseName) head.push(`案件：${snapshot.caseName}`, '')
  if (snapshot.caseNumber) head.push(`案号：${snapshot.caseNumber}`, '')
  if (snapshot.submittedBy) head.push(`提交人：${snapshot.submittedBy}`, '')
  head.push('', '---', '', '本清单由系统按已冻结快照生成，证明内容须经执业律师复核。', '')
  const tail = [
    '', '---', '',
    `提交人：${snapshot.party ?? snapshot.submittedBy ?? ''}`, '',
    '委托诉讼代理人：________________', '',
    `提交日期：${snapshot.signatureDate ?? '____年____月____日'}`, '',
  ]
  return [...head, ...body, ...tail].join('\n')
}

/** 四类导出统一入口（kind 闭集；返回 markdown 与对账清单，DOCX 出件沿现 worker）。 */
export function buildEvidenceExports(snapshot = {}, { kind } = {}) {
  if (!['catalog', 'cross-exam', 'bundle', 'signature'].includes(kind)) {
    throw exportError(`不支持的导出类型: ${kind}（仅 catalog/cross-exam/bundle/signature）`)
  }
  if (kind === 'bundle') return planBundleExport(snapshot)
  const markdown = kind === 'catalog' ? buildCatalogMarkdown(snapshot)
    : kind === 'cross-exam' ? buildCrossExamMarkdown(snapshot)
      : buildSignatureMarkdown(snapshot)
  return { markdown, revision: snapshot.revision ?? null, kind }
}

/**
 * P12-W09（A0086）：归档衍生件只读导出面（挂载在 docs 插件侧）。
 * 仅以只读模式打开 cases 库（dbPath 由宿主装配传入），不写 cases 库，不复制原件。
 */
export function mountEvidenceExport(ctx, options = {}) {
  const dbPath = typeof options?.dbPath === 'string' ? options.dbPath.trim() : ''
  const openReadonly = () => {
    if (!dbPath || !existsSync(dbPath)) return null
    return new DatabaseSync(dbPath, { readOnly: true })
  }
  const hasTable = (db, name) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name))
  const parseJson = (raw, fallback) => { try { return JSON.parse(raw) } catch { return fallback } }

  const register = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-docs/evidence-export${path}`,
    methods,
    requestBody: 'buffered',
    async fetch(request) {
      try {
        const result = await handler(request)
        return Response.json({ ok: true, ...result }, { headers: { 'cache-control': 'no-store' } })
      } catch (error) {
        const status = error?.docsStatus || error?.status || 500
        return Response.json({ ok: false, error: error?.code || 'evidence_export_failed', message: error instanceof Error ? error.message : String(error) }, { status })
      }
    },
  }), `juscite-docs: /api/juscite-docs/evidence-export${path}`)

  const list = (ownerType = '', ownerId = '') => {
    const db = openReadonly()
    if (!db) return { derivatives: [], staging: null, available: false }
    try {
      const derivatives = hasTable(db, 'archive_derivatives')
        ? (ownerId
            ? db.prepare('SELECT id, source_evidence_id, source_revision, kind, page_map_json, file_name, sha256, created_at FROM archive_derivatives WHERE owner_type=? AND owner_id=? ORDER BY created_at DESC').all(ownerType || 'contract', ownerId)
            : db.prepare('SELECT id, source_evidence_id, source_revision, kind, page_map_json, file_name, sha256, created_at FROM archive_derivatives ORDER BY created_at DESC LIMIT 200').all()
          ).map((r) => ({ id: r.id, sourceEvidenceId: r.source_evidence_id, sourceRevision: r.source_revision, kind: r.kind, pageMap: parseJson(r.page_map_json, []), fileName: r.file_name, sha256: r.sha256, createdAt: r.created_at }))
        : []
      const stagingRow = hasTable(db, 'archive_staging') && ownerId
        ? db.prepare('SELECT id, owner_type, owner_id, state, results_json, published_at FROM archive_staging WHERE owner_type=? AND owner_id=?').get(ownerType || 'contract', ownerId)
        : null
      const staging = stagingRow
        ? { id: stagingRow.id, ownerType: stagingRow.owner_type, ownerId: stagingRow.owner_id, state: stagingRow.state, results: parseJson(stagingRow.results_json, []), publishedAt: stagingRow.published_at }
        : null
      return { derivatives, staging, available: true }
    } finally {
      db.close()
    }
  }

  register('/list', ['GET', 'HEAD'], (request) => {
    const q = new URL(request.url).searchParams
    return list(q.get('ownerType') || 'contract', q.get('ownerId') || '')
  })

  register('/download', ['POST'], async (request) => {
    const body = await request.json().catch(() => { throw exportError('JSON 请求格式错误') })
    const derivativeId = String(body?.derivativeId ?? '').trim()
    if (!derivativeId) throw exportError('缺少 derivativeId')
    const db = openReadonly()
    if (!db) throw Object.assign(exportError('归档库不可用'), { docsStatus: 503 })
    try {
      if (!hasTable(db, 'archive_derivatives')) throw Object.assign(exportError('归档衍生件表不存在'), { docsStatus: 404 })
      const row = db.prepare('SELECT * FROM archive_derivatives WHERE id=?').get(derivativeId)
      if (!row) throw Object.assign(exportError('未找到衍生件'), { docsStatus: 404 })
      if (!row.file_path || !existsSync(row.file_path)) throw Object.assign(exportError('衍生件文件已缺失'), { docsStatus: 404 })
      const contentBase64 = readFileSync(row.file_path).toString('base64')
      return {
        derivativeId: row.id,
        fileName: row.file_name,
        sha256: row.sha256,
        sourceEvidenceId: row.source_evidence_id,
        sourceRevision: row.source_revision,
        contentBase64,
      }
    } finally {
      db.close()
    }
  })

  return { list }
}
