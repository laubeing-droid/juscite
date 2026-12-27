/**
 * 编年史快照导出（A1137）：preview→正式两步；快照只读 cases 公开面返回的服务端
 * 投影版本，禁接客户端任意缓存；正式导出在异步序列化前后各重查一次 chronology
 * revision 和源版本，不符抛 409 不发布；产出写受控 docs 工件目录唯一文件并登记
 * 文档版本/来源引用后回 JSON base64。
 *
 * 来源：ooxml-redline（GPL-3.0）services/ingest/src/chronology-export.ts（191 行）
 * TS→JS 转写（P07-W03）。仓口适配：
 * ① readChronology/projectChronologySources（本地 matter 目录）→ businessRequest
 *    GET /api/juscite-cases/chronology/state（服务端投影快照，含 revision/events/
 *    coverage/proposals/run/gaps）；
 * ② readPinnedSourceVersions（本地 pin 面）→ 以快照内 coverage/evidence/relative
 *    的 version 自检（服务端投影已含 current/stale 投影；正式导出前后各查一次）；
 * ③ writeDeliverable（matter 工件目录）→ 受控 docs 工件目录（docs.exportRoot()）
 *    唯一文件 + docs.createDocument 登记版本（attachment_path 指向该文件，
 *    origin=CHRONOLOGY_EXPORT_ORIGIN，sourceRefs 记来源引用）后回 JSON base64。
 * 逐函数对应见 PROVENANCE.md P07-W03 节。
 */
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { businessRequest } from './playbooks.js'
import {
  CHRONOLOGY_EXPORT_LABEL,
  CHRONOLOGY_EXPORT_ORIGIN,
  CHRONOLOGY_EXPORT_PROPERTY,
  chronologyDocx,
  validChronologyExportRequest,
} from './upstream/ooxml-redline/chronology-docx.js'

class ChronologyExportError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.docsStatus = status
    this.code = status === 409 ? 'chronology_conflict' : 'chronology_export_failed'
  }
}

/** Re-read evidence availability for every preview/download. Never serialize the
 * browser's cached state or cached excerpts from a changed/redacted source. */
export async function chronologyExportSnapshot(casesBase, headers, signal, caseId, input, now = Date.now()) {
  const saved = await readState(casesBase, headers, signal, caseId)
  return snapshotFromSaved(casesBase, headers, signal, caseId, input, now, saved)
}

async function readState(casesBase, headers, signal, caseId) {
  const result = await businessRequest(
    `${casesBase}/chronology/state?caseId=${encodeURIComponent(caseId)}`,
    undefined,
    headers,
    signal,
  ).catch((error) => {
    throw new ChronologyExportError(`编年史状态读取失败：${error?.message ?? error}`, 404)
  })
  const state = result?.data ?? result
  if (!state || typeof state.revision !== 'number' || !Array.isArray(state.events))
    throw new ChronologyExportError('编年史快照形状不符（服务端投影）', 404)
  return state
}

function publicCoverage(source) {
  return {
    sourceId: source.sourceId,
    documentName: source.documentName,
    version: source.version,
    status: source.status,
    uploaded: source.uploaded,
    textExtracted: source.textExtracted,
    sections: source.sections,
    processedSections: source.processedSections,
    completedKeys: source.completedKeys,
    events: source.events,
    issues: source.issues,
    suppliedChronology: source.suppliedChronology,
  }
}

function selectChronologyEvents(current, input) {
  const byId = new Map(current.map((event) => [event.id, event]))
  const selected = input.scope === 'filtered'
    ? input.eventIds.map((id) => {
        const event = byId.get(id)
        if (!event) throw new ChronologyExportError('An export entry is no longer in the saved chronology. Refresh the preview.', 409)
        if (event.hidden && !input.includeHidden) throw new ChronologyExportError('Choose to include hidden entries explicitly before exporting them.')
        return event
      })
    : current.filter((event) => input.includeHidden || !event.hidden)
  selected.sort(
    (a, b) => (a.date.start ? (b.date.start ? a.date.start.localeCompare(b.date.start) : -1) : b.date.start ? 1 : 0) || a.id.localeCompare(b.id),
  )
  if (!selected.length) throw new ChronologyExportError('There are no saved entries in this export scope.')
  return selected
}

function scrubUnverifiedExcerpts(selected) {
  let omittedExcerpts = 0
  for (const event of selected) {
    for (const account of event.accounts) {
      for (const evidence of account.evidence) {
        if (evidence.freshness === 'current' && evidence.verified) continue
        if (evidence.excerpt) omittedExcerpts++
        evidence.excerpt = ''
        evidence.issue = evidence.freshness === 'stale'
          ? 'Historical excerpt omitted because the source changed. Check the current source.'
          : evidence.issue || 'Excerpt omitted because current source access and quotation verification are unavailable.'
      }
    }
  }
  return omittedExcerpts
}

function collectChronologyWarnings(state, selected, pendingProposals, omittedExcerpts) {
  const warnings = []
  if (state.run?.status === 'running') warnings.push('Chronology building is still in progress; this snapshot contains only entries already saved.')
  if (state.run?.status === 'failed' || state.run?.status === 'stopped') {
    warnings.push(`Chronology building ${state.run.status === 'failed' ? 'failed' : 'was stopped'}; saved entries may be incomplete.`)
  }
  for (const error of new Set(state.run?.errors ?? [])) warnings.push(`Source processing issue: ${error}`)
  for (const gap of new Set(state.gaps)) warnings.push(`Chronology qualification: ${gap}`)
  if (state.coverage.some((source) => source.status !== 'complete' || source.issues.length)) {
    warnings.push('Source coverage is incomplete or needs checking. This snapshot is not a complete record of events.')
  }
  if (pendingProposals) warnings.push(`${pendingProposals} pending or deferred proposal${pendingProposals === 1 ? ' is' : 's are'} excluded from this snapshot.`)
  if (selected.some((event) => event.accounts.some((account) => ['uncertain', 'privileged'].includes(account.privilege)))) {
    warnings.push('Some source accounts have privilege qualifications. Review them before using or sharing this snapshot.')
  }
  if (omittedExcerpts) warnings.push(`${omittedExcerpts} cached source excerpt${omittedExcerpts === 1 ? ' was' : 's were'} omitted because current support could not be verified.`)
  warnings.push('A verified quotation is a text match, not proof that an event occurred. This is a dated snapshot, not a live synchronized record.')
  return warnings
}

function snapshotFromSaved(_casesBase, _headers, _signal, caseId, input, now, saved) {
  if (saved.revision !== input.expectedRevision) {
    throw new ChronologyExportError('The chronology changed. Refresh the export preview before downloading.', 409)
  }
  const current = saved.events.filter((event) => !event.supersededBy?.length)
  const selected = selectChronologyEvents(current, input)
  const omittedExcerpts = scrubUnverifiedExcerpts(selected)
  const pendingProposals = saved.proposals.filter((p) => ['pending', 'deferred'].includes(p.status)).length
  const warnings = collectChronologyWarnings(saved, selected, pendingProposals, omittedExcerpts)
  const title = typeof saved.title === 'string' && saved.title.trim() ? saved.title.trim() : caseId
  const selectedIds = new Set(selected.map((event) => event.id))
  return {
    schemaVersion: 1, matterId: caseId, title, snapshotAt: now, revision: saved.revision,
    scope: input.scope, includeHidden: input.includeHidden, events: selected,
    coverage: saved.coverage.map(publicCoverage), totalEvents: current.length,
    excludedHidden: current.filter((event) => event.hidden && !selectedIds.has(event.id)).length,
    pendingProposals, warnings,
  }
}

function sourceVersions(saved, input) {
  // 服务端投影自检键：coverage 行 + 选中事件证据 + relative 锚（与原 pin 面同集）。
  const ids = new Set(input.eventIds ?? [])
  const selected = saved.events.filter(
    (event) =>
      !event.supersededBy?.length &&
      (input.includeHidden || !event.hidden) &&
      (input.scope !== 'filtered' || ids.has(event.id)),
  )
  const pins = new Map()
  for (const source of saved.coverage ?? []) pins.set(source.documentName, source.version)
  for (const event of selected)
    for (const account of event.accounts) {
      for (const evidence of account.evidence) pins.set(evidence.documentName, evidence.version)
      const relative = account.date?.relative
      if (relative?.anchorDocument && relative.anchorVersion) pins.set(relative.anchorDocument, relative.anchorVersion)
    }
  return [...pins].map(([name, sha256]) => ({ name, sha256 }))
}

/**
 * 正式导出：异步序列化前后各重查一次 chronology revision 与源版本；不符 409 不
 * 发布。产出写受控 docs 工件目录唯一文件，登记文档版本/来源引用后回 JSON base64。
 */
export async function writeChronologyExport(
  casesBase,
  headers,
  signal,
  caseId,
  input,
  serialize,
  docs,
  actor,
) {
  const now = Date.now()
  const stamp = new Date(now).toISOString().replace(/[-:.]/g, '').slice(0, 15)
  const name = `Chronology-${stamp}-${randomUUID().slice(0, 8)}.docx`
  const before = await readState(casesBase, headers, signal, caseId)
  const basisBefore = sourceVersions(before, input)
  const snapshot = snapshotFromSaved(casesBase, headers, signal, caseId, input, now, before)
  const buffer = await serialize(snapshot)
  // 序列化后再查：chronology revision 或任何源版本已变 → 409，不发布。
  const after = await readState(casesBase, headers, signal, caseId)
  if (after.revision !== before.revision)
    throw new ChronologyExportError('The chronology changed during export. Refresh and retry.', 409)
  const basisAfter = sourceVersions(after, input)
  if (JSON.stringify(basisAfter) !== JSON.stringify(basisBefore))
    throw new ChronologyExportError('A source version changed during export. Refresh and retry.', 409)
  const exportsDir = docs.exportsDir()
  mkdirSync(exportsDir, { recursive: true })
  const path = join(exportsDir, name)
  writeFileSync(path, buffer, { flag: 'wx' })
  const document = docs.createDocument({
    title: `编年史快照 · ${snapshot.title}`,
    kind: 'chronology-export',
    caseId,
    content: snapshot.warnings.map((warning) => `- ${warning}`).join('\n') || '编年史快照（无警告）',
    source: CHRONOLOGY_EXPORT_LABEL,
    attachment_path: path,
    note: `origin=${CHRONOLOGY_EXPORT_ORIGIN}; ${CHRONOLOGY_EXPORT_PROPERTY}=${CHRONOLOGY_EXPORT_ORIGIN}; revision=${snapshot.revision}; sources=${basisAfter.length}`,
    sourceRefs: basisAfter,
  })
  const bytes = readFileSync(path)
  return {
    name,
    path,
    base64: bytes.toString('base64'),
    documentId: document.id,
    revision: document.revision,
    chronologyRevision: snapshot.revision,
    sourceVersions: basisAfter,
  }
}

/** 挂载面（docs/index.js 注入）：两条具名路由，直接调用本叶。 */
export function mountChronologyExport(ctx, deps) {
  void ctx
  const casesBase = '/v1/dsh/plugin-api/api/juscite-cases'
  const serialize = (snapshot) => chronologyDocx(snapshot)
  const route = (path, handler) => deps.apiRoute(path, ['POST'], async (request) => {
    const input = await request.json().catch(() => null)
    if (
      !input ||
      typeof input.caseId !== 'string' ||
      !input.caseId.trim() ||
      !validChronologyExportRequest(input)
    ) {
      return deps.json(
        { ok: false, error: 'Choose an export scope, hidden-entry preference and current chronology revision.' },
        400,
      )
    }
    try {
      return await handler(input, request)
    } catch (error) {
      const status = Number(error?.docsStatus) || 400
      return deps.json({ ok: false, error: error instanceof Error ? error.message : String(error), ...(error?.code ? { code: String(error.code) } : {}) }, status)
    }
  })

  route('/chronology-export/preview', async (input, request) => {
    const snapshot = await chronologyExportSnapshot(casesBase, request.headers, request.signal, input.caseId, input)
    return deps.json({ ok: true, snapshot, base64: Buffer.from(JSON.stringify(snapshot), 'utf8').toString('base64') })
  })

  route('/chronology-export/export', async (input, request) => {
    const exported = await writeChronologyExport(
      casesBase,
      request.headers,
      request.signal,
      input.caseId,
      input,
      serialize,
      deps.docs,
      undefined,
    )
    return deps.json({
      ok: true,
      filename: exported.name,
      documentId: exported.documentId,
      documentRevision: exported.revision,
      chronologyRevision: exported.chronologyRevision,
      sourceVersions: exported.sourceVersions,
      base64: exported.base64,
      contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    })
  })
}
