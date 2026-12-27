import { NamedApiError } from '../shared.js'
import { businessRequest } from '../../leads.js'
import {
  HUMAN, MODE_LABELS, KIND_LABELS,
  invalid, parseJson, roleLabel, stageLabel, clip,
  readRunRow, readTurns, runConfig, publicRun, publicTurn,
  deriveFailures, usageTotals, assertRunRevision, evidencePageMap,
} from './tr-core.js'

const ESTIMATION_NOTICE = '推演估计声明：本报告中的胜诉概率、百分比与推断均为未经校准的推演估计，只作演练参考，不是预测或裁判认定。'
const DISCLAIMER = '本报告为模拟庭审演练记录，不是真实庭审笔录、法院认定或正式法律意见；演练发言、模型假设与真实裁判材料分开列示，引用需回原件。'

function markPercent(text) {
  return String(text || '').replace(/(\d+(?:\.\d+)?\s*%)/g, (match, _p, offset, source) => {
    const after = source.slice(offset + match.length, offset + match.length + 12)
    return after.includes('推演估计') ? match : `${match}（推演估计，未经校准）`
  })
}

function formatTranscriptItem(turn, evidenceIds) {
  const usage = turn.usage && typeof turn.usage === 'object' ? turn.usage : {}
  const kind = turn.kind || 'model'
  let display = markPercent(turn.text || '')
  if (kind === 'assumption') display = `〔模型假设·推演估计〕${display}`
  if (kind === 'cited') display = `〔引用原文〕${display}`
  const cited = kind === 'cited' ? {
    evidenceId: turn.speaker,
    page: Number(/第\s*(\d+)\s*页/.exec(turn.text || '')?.[1] || 0) || null,
    inScope: evidenceIds.includes(turn.speaker),
  } : undefined
  return {
    seq: turn.seq, role: turn.role, roleLabel: turn.roleLabel || roleLabel(turn.role), kind,
    kindLabel: KIND_LABELS[kind] || kind, speaker: turn.speaker ?? '', text: turn.text ?? '', display,
    stage: turn.stage, stageLabel: turn.stageLabel || stageLabel(turn.stage), round: turn.round,
    createdAt: turn.createdAt ?? null, usage, ...(cited ? { cited } : {}),
  }
}

function linesFrom(texts, pattern, limit = 6) {
  const lines = []
  for (const text of texts) for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed && pattern.test(trimmed) && !lines.includes(trimmed)) lines.push(clip(trimmed, 300))
    if (lines.length >= limit) return lines
  }
  return lines
}

function collectControlStats(rawTurns, evidenceIds) {
  const skippedEvidenceIds = [], unprocessedEvidenceIds = []
  let endedByUser = false
  for (const turn of rawTurns) {
    if (turn.kind !== 'human') continue
    const compact = String(turn.text || '').replace(/\s+/g, '')
    if (turn.role === HUMAN && turn.stage === 'cross_exam' && (compact === '跳过' || compact === 'skip'))
      skippedEvidenceIds.push(...evidenceIds.slice(Number(turn.round) || 0))
    if (turn.role === HUMAN && turn.stage === 'cross_exam' && ['结束', '结束演练', '结束辩论', 'end'].includes(compact)) {
      endedByUser = true
      unprocessedEvidenceIds.push(...evidenceIds.slice(Number(turn.round) || 0))
    }
    if (turn.stage === 'court_debate' && ['结束辩论', '结束', '结束演练', 'end'].includes(compact)) endedByUser = true
  }
  return { skippedEvidenceIds, unprocessedEvidenceIds, endedByUser }
}

function renderTrialMarkdown({ r, context, evidence, evidenceIds, sourceVersions, selectedFocus, skippedEvidenceIds, unprocessedEvidenceIds, endedByUser, transcript, riskBasis, counterExamples, unverifiedSources }) {
  const md = [
    '# 模拟庭审演练报告（推演，不是真实庭审笔录或裁判认定）', '',
    `- 演练：${r.id} · 模式：${MODE_LABELS[r.mode] || r.mode}（${r.mode}） · 状态：${r.status}`,
    `- 案件：${context.caseTitle || '未登记'}（${r.caseId || '未知案件'}） · 我方委托人：${context.caseParty || '未登记'} · 案件版本 revision ${context.caseRevision ?? '未知'} · 证据范围 ${evidenceIds.join('、') || '无'}`,
    `- 角色模型：${Object.entries(sourceVersions.models).map(([role, model]) => `${roleLabel(role)}=${model || '未配置'}`).join('；') || '未配置'}`,
    `- 来源 FID/版本：${evidence.length ? evidence.map(e => `${e.id}(${e.pages ?? 0}页, ${String(e.sha256 || '').slice(0, 12) || '无摘要'})`).join('；') : '无'}`,
  ]
  if (selectedFocus) md.push(`- 已选辩论焦点：${selectedFocus}`)
  if (skippedEvidenceIds.length) md.push(`- 跳过证据：${skippedEvidenceIds.join('、')}`)
  if (endedByUser) md.push(`- 人工结束演练（${unprocessedEvidenceIds.length ? '未处理证据：' + unprocessedEvidenceIds.join('、') : '未再自动生成总结'}）`)
  md.push('', `> ${DISCLAIMER}`, '', '## 一、演练记录（人类陈述 / 演练发言 / 模型假设 / 引用原文）', '')
  if (!transcript.length) md.push('（尚无演练记录）')
  for (const t of transcript) md.push(`### #${t.seq} · ${t.kindLabel} · ${t.roleLabel} · ${t.stageLabel} · 第 ${t.round} 轮`, '', t.display || '（空）', '')
  md.push(
    '## 二、风险依据（待核）', '', ...(riskBasis.length ? riskBasis.map(l => `- ${l}`) : ['- （模型发言未给出具体风险依据；待补，不得视为已排除风险）']), '',
    '## 三、反例与相反材料（待核）', '', ...(counterExamples.length ? counterExamples.map(l => `- ${l}`) : ['- （未记录反例或相反材料；待核）']), '',
    '## 四、未核来源与版本', '', ...unverifiedSources.map(l => `- ${l}`), '',
    '## 五、推演估计声明', '', ESTIMATION_NOTICE,
  )
  return md.join('\n')
}

/** buildReport：汇总 transcript（kind 标注）+ 风险依据/反例/未核来源 + 推演估计声明。 */
export function buildReport(run, turns, context = {}) {
  const r = run || {}, rawTurns = Array.isArray(turns) ? turns : []
  const evidence = Array.isArray(context.evidence) ? context.evidence : []
  const evidenceIds = Array.isArray(r.evidenceIds) ? r.evidenceIds : []
  const failures = deriveFailures(rawTurns)
  const sourceVersions = {
    caseId: r.caseId ?? '', caseTitle: context.caseTitle ?? '', caseParty: context.caseParty ?? '', caseRevision: context.caseRevision ?? null,
    evidence: evidence.map(e => ({ id: e.id, name: e.name, pages: e.pages ?? 0, sha256: e.sha256 ?? '', revision: e.revision ?? e.updatedAt ?? null })),
    focusIds: Array.isArray(r.focusIds) ? r.focusIds : [],
    models: Object.fromEntries(Object.entries(r.roles || {}).map(([role, cfg]) => [role, cfg?.model ?? ''])),
    threads: Object.fromEntries(Object.entries(r.roles || {}).map(([role, cfg]) => [role, cfg?.threadId ?? ''])),
  }
  if (!rawTurns.length && r.mode === 'adversarial') {
    return {
      runId: r.id, caseId: r.caseId, mode: 'adversarial', modeLabel: MODE_LABELS.adversarial,
      status: r.status, stage: r.stage, round: r.round, nextRole: r.nextRole, waiting: Boolean(r.waiting),
      transcript: [], partial: true, failures: [], humanTakeovers: [], sourceVersions,
      sections: { riskBasis: [], counterExamples: [], unverifiedSources: ['尚无演练记录，未取得任何核对来源。'], estimationNotice: ESTIMATION_NOTICE },
      disclaimer: DISCLAIMER, estimationNotice: ESTIMATION_NOTICE, markdown: '# 模拟庭审演练报告 · 对抗质证\n\n尚无演练记录（partial），不冒称报告已完成。\n\n> ' + DISCLAIMER,
    }
  }
  const transcript = rawTurns.map(t => formatTranscriptItem(t, evidenceIds))
  const modelTurns = rawTurns.filter(t => t.kind === 'model')
  const humanTakeovers = rawTurns.filter(t => t.kind === 'human').map(t => ({ seq: t.seq, role: t.role, roleLabel: roleLabel(t.role), stage: t.stage, round: t.round, text: t.text }))
  const modelTexts = [...rawTurns.filter(t => t.kind === 'model' || t.kind === 'assumption').map(t => String(t.text || ''))]
  const riskBasis = linesFrom(modelTexts, /风险|依据|敞口|线索|争议焦点/)
  const counterExamples = linesFrom(modelTexts, /反例|相反|反驳证据|相反材料/)
  const unverifiedSources = [
    ...evidence.map(e => `${e.id} · ${e.name} · ${e.pages ?? 0} 页 · 摘要 ${String(e.sha256 || '').slice(0, 16) || '未记录'} · 未核来源，引用需回原件`),
    ...transcript.filter(t => t.kind === 'cited' && t.cited && !t.cited.inScope).map(t => `引用越界：${t.cited.evidenceId} 不在所选证据范围，未采信`),
    '法律条号、豁免与裁判结论一律待核；模型发言不构成法律意见。',
  ]
  const stats = collectControlStats(rawTurns, evidenceIds)
  const selectedFocus = rawTurns.find(t => t.kind === 'human' && t.stage === 'focus_select')?.text || ''
  const partial = r.status === 'partial' || failures.length > 0 || (r.status !== 'completed' && r.status !== 'cancelled')
  const markdown = renderTrialMarkdown({ r, context, evidence, evidenceIds, sourceVersions, selectedFocus, ...stats, transcript, riskBasis, counterExamples, unverifiedSources })
  return {
    runId: r.id, caseId: r.caseId, mode: r.mode, modeLabel: MODE_LABELS[r.mode] || r.mode,
    status: r.status, stage: r.stage, round: r.round, nextRole: r.nextRole, waiting: Boolean(r.waiting),
    transcript, partial, failures, humanTakeovers, sourceVersions, selectedFocus, ...stats,
    usage: { ...usageTotals(rawTurns), modelTurns: modelTurns.length },
    sections: {
      riskBasis: riskBasis.length ? riskBasis : ['模型发言未给出具体风险依据；待补，不得视为已排除风险'],
      counterExamples: counterExamples.length ? counterExamples : ['未记录反例或相反材料；待核'],
      unverifiedSources, estimationNotice: ESTIMATION_NOTICE,
    },
    disclaimer: DISCLAIMER, estimationNotice: ESTIMATION_NOTICE, markdown,
  }
}

function buildReportFor(deps, runRow) {
  const { db } = deps
  const run = publicRun(runRow)
  const turns = readTurns(db, run.id).map(publicTurn)
  let caseRow = null
  try { caseRow = db.prepare('SELECT * FROM cases WHERE id=?').get(run.caseId) } catch { caseRow = null }
  const evidence = run.evidenceIds.map(id => {
    const item = deps.evidenceStore.get(id)
    const map = item ? evidencePageMap(deps.evidenceStore, id) : null
    return { id, name: item?.name || '（证据不可读）', sha256: item?.sha256 || '', updatedAt: item?.updatedAt || null, revision: item?.updatedAt || null, pages: map?.pages || 0 }
  })
  const report = buildReport(run, turns, { caseTitle: caseRow?.title || '', caseParty: caseRow?.party || '', caseRevision: caseRow?.revision ?? null, evidence })
  const meta = parseJson(runRow.report_json, {})
  const nextMeta = { ...(meta && typeof meta === 'object' ? meta : {}), config: runConfig(runRow), report }
  db.prepare('UPDATE trial_runs SET report_json=?, updated_at=? WHERE id=?').run(JSON.stringify(nextMeta), Date.now(), runRow.id)
  return { report, run: publicRun(readRunRow(db, runRow.id)) }
}

export function listTrialRuns(deps, params = {}) {
  const { db } = deps
  const caseId = typeof params.caseId === 'string' ? params.caseId.trim() : ''
  if (!caseId) throw invalid('缺少 caseId')
  const page = params.page === undefined || params.page === '' ? 1 : Number(params.page)
  const pageSize = params.pageSize === undefined || params.pageSize === '' ? 20 : Number(params.pageSize)
  if (!Number.isSafeInteger(page) || page < 1) throw invalid('page 须为正整数')
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100) throw invalid('pageSize 须为 1-100 的整数')
  const total = Number(db.prepare('SELECT COUNT(*) AS n FROM trial_runs WHERE case_id=?').get(caseId)?.n || 0)
  const rows = db.prepare('SELECT * FROM trial_runs WHERE case_id=? ORDER BY updated_at DESC, rowid DESC LIMIT ? OFFSET ?').all(caseId, pageSize, (page - 1) * pageSize)
  return { items: rows.map(publicRun), total, page, pageSize }
}

export function getTrialItem(deps, params = {}) {
  const { db } = deps
  const id = typeof params.id === 'string' ? params.id.trim() : ''
  if (!id) throw invalid('缺少 id')
  const row = readRunRow(db, id)
  const turns = readTurns(db, id).map(publicTurn)
  const meta = parseJson(row.report_json, {})
  return { run: publicRun(row), turns, failures: deriveFailures(turns), report: meta && meta.report ? meta.report : null }
}

export function getTrialReport(deps, params = {}) {
  const id = typeof params.id === 'string' ? params.id.trim() : ''
  if (!id) throw invalid('缺少 id')
  return buildReportFor(deps, readRunRow(deps.db, id)).report
}

/** POST /api/juscite-cases/trial/export：Markdown→DOCX 保真导出（现 docs /review/revisions）。 */
export async function exportRehearsalReport(deps, input, headers, signal) {
  const { db } = deps
  const id = typeof input?.id === 'string' ? input.id.trim() : ''
  if (!id) throw invalid('缺少演练 id', 'run_required')
  const author = typeof input?.author === 'string' ? input.author.trim() : ''
  if (!author) throw new NamedApiError('author_required', '导出须填写 author', 400)
  if (!Number.isSafeInteger(input?.expectedRevision) || input.expectedRevision < 1) throw new NamedApiError('revision_required', '导出须携带 expectedRevision', 400)
  const row = readRunRow(db, id)
  assertRunRevision(row, input.expectedRevision)
  const { report } = buildReportFor(deps, row)
  const filename = `模拟庭审报告-${row.id}.docx`
  let result
  try {
    result = await businessRequest('/v1/dsh/plugin-api/api/juscite-docs/review/revisions', { text: report.markdown, edits: [], author, filename }, headers, signal)
  } catch (error) {
    throw new NamedApiError('export_failed', `DOCX 导出未完成：${error.message}`, error.status && error.status < 500 ? error.status : 502)
  }
  deps.appendAudit('trial.export', row.id, { caseId: row.case_id, filename, author, bytes: result?.bytes ?? null })
  return {
    filename, path: result?.path ?? '', bytes: result?.bytes ?? null,
    base64: result?.base64 ?? result?.contentBase64 ?? '', source: 'docs/review/revisions',
    runId: row.id, revision: row.revision,
    reportSummary: { mode: report.mode, status: report.status, partial: report.partial, markdownLength: report.markdown.length },
  }
}
