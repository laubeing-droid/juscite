import React from 'react'
import { escapeHtml, h } from './client-core.js'
import { CaseBriefCard } from './casebrief-card.js'
import { documentProtectionState, findRanges, officeError } from './word-search.js'

export {
  anchorMatches, applyRedline, buildDraftHtml, clauseBlocks, FILL_TOKEN_LIMIT, fillExactRanges, fillTokens,
  headWindow, JUSCITE_CONTROL_TAG, ladderCard, locateClauseRangeLocal, lockControls, replySelectionComment,
  resolveCommentThreadForSelection, richInsert, tagControls, tailWindow,
} from './word-redlines.js'

const { useEffect, useState } = React

export function useSelectionSafe(native, document) {
  const api = typeof native === 'function' ? native() : native
  if (!api || typeof api.asc_GetSelectedText !== 'function') return null
  let text = '', bounds = null
  try { text = String(api.asc_GetSelectedText() ?? '') } catch { return null }
  try { bounds = typeof api.asc_GetSelectionBounds === 'function' ? api.asc_GetSelectionBounds() : null } catch {}
  return { documentId: document?.id ?? null, revision: document?.revision ?? null, text: text.trim(), anchor: JSON.stringify(bounds ?? null) }
}

export function selectionConflict(current, snapshot) {
  if (!snapshot) return '缺少分析时选区快照'
  if (!current) return '当前选区不可读取（不沿用旧值应用）'
  if (current.documentId && snapshot.documentId && current.documentId !== snapshot.documentId) return '文书已切换'
  if (current.revision != null && snapshot.revision != null && current.revision !== snapshot.revision) return '文书已升版（分析时 r' + snapshot.revision + '，当前 r' + current.revision + '）'
  if (current.text !== snapshot.text) return '选区文字已变化'
  if (current.anchor !== snapshot.anchor) return '选区位置已变化'
  return null
}

export const SELECTION_TOOLS = [
  { key: 'rewrite', label: '改写' }, { key: 'explain', label: '解释' }, { key: 'plain', label: '通俗化' },
  { key: 'risk', label: '法律风险' }, { key: 'compliance', label: '合规检查' },
]
const SELECTION_TOOL_CONTRACTS = { rewrite: 'rewrite{before,after,reason}', explain: 'explain{text,comment}', plain: 'plain{text}', risk: 'risk{level,findings[]}', compliance: 'compliance{status,items[]}' }

export function buildSelectionToolRequest(tool, snapshot, options = {}) {
  const meta = SELECTION_TOOLS.find((r) => r.key === tool)
  if (!meta) throw officeError('unsupported', '未知选区工具：' + tool)
  if (!snapshot || !snapshot.text) throw officeError('anchor_ambiguous', '当前没有选区')
  const lines = ['【选区' + meta.label + '】（只分析当前选区快照，快照外的内容不处理）', '文书 ' + (snapshot.documentId ?? '未记录') + '@r' + (snapshot.revision ?? '?'), '选区锚 ' + snapshot.anchor, '选区原文：\n' + snapshot.text]
  if (tool === 'rewrite') {
    lines.push('模式 ' + (options.mode || 'rewrite') + ' · 立场 ' + (options.tone || 'balanced'), options.instruction ? '额外要求：' + options.instruction : '额外要求：无', '应用阶段由用户显式点击后经 docx_edit 以 before→after 写为独立 Word 原生修订（可拒绝恢复）；本次只产出结果，不写原件。')
  } else lines.push('本次仅分析，不写原件（无写入指令）。')
  if (tool === 'risk') lines.push('严重度/可能性是建议性判断，不是统计概率；输出不声称概率。')
  if (tool === 'compliance') lines.push('中国法语境：不使用美国法规默认清单（用户显式指定 profile 才按其检查）；依据缺失的检查项标 unknown，不显示已合法。')
  lines.push('输出契约：' + SELECTION_TOOL_CONTRACTS[tool] + '（契约全文见 docx_clause_fix/references/selection-tools.md）')
  return lines.join('\n')
}

export function createSelectionToolRunner({ askAgent, readSnapshot, notify } = {}) {
  let runId = 0
  return {
    get runId() { return runId },
    async run(tool, options = {}) {
      const snapshot = readSnapshot?.()
      if (!snapshot || !snapshot.text) throw officeError('anchor_ambiguous', '当前没有选区')
      const id = ++runId
      notify?.({ tool, busy: true, cancelled: false, error: '', snapshot, conflict: null })
      try {
        if (typeof askAgent !== 'function') throw new Error('当前工作台尚未接入文书对话')
        const reply = await askAgent(buildSelectionToolRequest(tool, snapshot, options))
        if (id !== runId) return null
        const payload = reply && typeof reply === 'object' ? (reply.payload && typeof reply.payload === 'object' ? reply.payload : reply) : null
        notify?.(payload ? { tool, busy: false, result: { tool, snapshot, payload } } : { tool, busy: false })
        if (!payload) throw new Error('分析请求已发出（侧会话）；结构结果卡经 Agent 会话面回传后在此显示')
        return payload
      } catch (f) { if (id === runId) notify?.({ tool, busy: false, error: f.message }); return null }
    },
    cancel() { runId++; notify?.({ busy: false, cancelled: true, error: '' }) },
    async applyRewrite(result, { readCurrent, notify: applyNotify, entry } = {}) {
      if (!result || result.tool !== 'rewrite') throw new Error('先分析改写再应用')
      if (result.applied) return result
      const conflict = selectionConflict(readCurrent?.(), result.snapshot)
      if (conflict) { applyNotify?.({ conflict }); throw new Error('应用冲突：' + conflict + '——未写入，请重新分析后再应用') }
      if (typeof askAgent !== 'function') throw new Error('当前工作台尚未接入文书对话')
      const request = [
        '【选区改写·应用】（用户已显式确认；写入独立 Word 原生修订，可在修订审阅中拒绝恢复）',
        '文书 ' + (entry?.id ?? result.snapshot.documentId ?? '未记录') + '@r' + (entry?.revision ?? result.snapshot.revision ?? '?'),
        '用 docx_edit 写一条独立修订：author=juscite、expected_revision=' + (entry?.revision ?? result.snapshot.revision) + '，find 必须唯一命中后整段替换：',
        'find：' + JSON.stringify(result.payload.before || ''), 'replace：' + JSON.stringify(result.payload.after || ''),
        result.payload.reason ? '理由（不入正文）：' + result.payload.reason : '',
      ].filter(Boolean).join('\n')
      await askAgent(request); applyNotify?.({ result: { ...result, applied: true }, conflict: null })
      return { ...result, applied: true }
    },
  }
}

export function selectionResultBody(result) {
  const payload = result.payload || {}
  if (result.tool === 'rewrite') return [h('div', { className: 'jd-before' }, h('small', null, '原文'), h('p', null, payload.before ?? '')), h('div', { className: 'jd-after' }, h('small', null, '改写'), h('p', null, payload.after ?? '')), (payload.reason || '') !== '' && h('p', { className: 'jd-muted' }, '理由：' + payload.reason)]
  if (result.tool === 'explain') return [h('p', null, payload.text ?? ''), (payload.comment || '') !== '' && h('p', { className: 'jd-muted' }, '批注稿：' + payload.comment)]
  if (result.tool === 'plain') return h('p', null, payload.text ?? '')
  if (result.tool === 'risk') return [h('p', { className: 'jd-muted' }, '风险等级：' + (payload.level ?? 'unknown') + '（建议非概率）'), (payload.findings || []).map((r, i) => h('p', { className: 'jd-muted', key: i }, '· ' + (r.name || '风险') + '：' + (r.description || '') + (r.severity ? '（严重度建议：' + r.severity + '）' : '')))]
  if (result.tool === 'compliance') return [h('p', { className: 'jd-muted' }, '合规状态：' + (payload.status ?? 'unknown')), (payload.items || []).map((r, i) => h('p', { className: 'jd-muted', key: i }, '· ' + (r.name || '检查项') + '：' + (r.status || 'unknown') + (r.reference ? ' · 依据 ' + r.reference : '') + (r.finding ? ' · ' + r.finding : '')))]
  return h('p', { className: 'jd-muted' }, '未知结果形状')
}

export function selectionTools({ selection, state, onRun, onApply, onCancel, onComment } = {}) {
  if (!selection || !selection.text) return null
  const active = state?.tool || 'rewrite', result = state?.result
  return h('section', { className: 'jd-stage', 'aria-label': '选区工具', 'data-selection-tools': '1' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '选区工具'), h('p', { className: 'jd-muted' }, '改写/解释/通俗化/风险/合规：分析绑定当前选区快照；应用前选区或版本变化会提示冲突，不误写。')),
    h('div', { className: 'jd-actions', role: 'tablist', 'aria-label': '选区工具切换' },
      SELECTION_TOOLS.map((t) => h('button', { type: 'button', key: t.key, role: 'tab', 'aria-selected': t.key === active, 'data-selection-tool': t.key, style: t.key === active ? { fontWeight: 700 } : undefined, onClick: () => onRun?.(t.key) }, t.label))),
    state?.busy && h('p', { className: 'jd-muted', role: 'status', 'data-selection-busy': '1' }, '分析中…（可取消）'),
    state?.busy && h('button', { type: 'button', 'data-selection-cancel': '1', onClick: () => onCancel?.() }, '取消本次分析'),
    state?.cancelled && h('p', { className: 'jd-muted', role: 'status', 'data-selection-cancelled': '1' }, '已取消：本次分析不再写入，结果作废。'),
    state?.error && h('p', { className: 'jd-error', role: 'alert' }, state.error),
    result && h('article', { className: 'jd-change', 'data-selection-result': result.tool },
      h('div', { className: 'jd-change-meta' }, h('strong', null, '分析结果 · ' + (SELECTION_TOOLS.find((r) => r.key === result.tool)?.label || result.tool)), h('span', null, '快照 r' + (result.snapshot?.revision ?? '?'))),
      selectionResultBody(result),
      state?.conflict && h('p', { className: 'jd-error', role: 'alert', 'data-selection-conflict': '1' }, '应用冲突：' + state.conflict + '——本次不会写入；请重新分析后再应用。'),
      result.tool === 'rewrite' && h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: state?.busy || Boolean(state?.conflict) || result.applied, 'data-selection-apply': '1', onClick: () => onApply?.() }, result.applied ? '已应用（独立修订）' : '应用（写为独立修订）')),
      result.tool === 'explain' && h('div', { className: 'jd-actions' }, typeof onComment === 'function'
        ? h('button', { type: 'button', disabled: state?.busy, 'data-selection-comment': '1', title: '落批注：以该解释的批注稿回复选区处的批注线程（markup replyOne）', onClick: () => onComment?.(result) }, '落批注')
        : h('button', { type: 'button', disabled: true, 'data-selection-comment-pending': '1', title: '批注回复接口未就绪（markup replyOne 未接线）' }, '落批注（待接线）'))))
}

const DEAL_BREAKER_COLOR = '#F6C5C0', ISSUE_COLOR = '#FFF2CC', COVERAGE_COLOR = '#D6EAF8', highlightRecords = new WeakMap()
export function highlightIssues(native, ids, { mode = 'issue', originals } = {}) {
  const api = typeof native === 'function' ? native() : native
  if (!api || typeof api.GetDocument !== 'function') throw officeError('unsupported', '编辑器未就绪')
  if (mode !== 'issue' && mode !== 'coverage') throw officeError('unsupported', '未知高亮模式：' + mode)
  const protection = documentProtectionState(api); if (protection) throw officeError(protection.kind, protection.reason)
  const painted = [], skipped = [], records = highlightRecords.get(api) || []
  for (const item of Array.isArray(ids) ? ids : []) {
    const id = item && item.id !== undefined ? item.id : '', query = String((item && (item.text ?? item.query)) ?? '').trim()
    if (!query) { skipped.push({ id, reason: '高亮目标查询为空' }); continue }
    const located = findRanges(api, query)
    if (located.status !== 'found') { skipped.push({ id, reason: located.status === 'ambiguous' ? '目标文本出现 ' + located.candidates.length + ' 处，未唯一定位（不选首项、不乱画）' : '目标文本未找到' }); continue }
    if (mode === 'coverage') {
      try { located.range.Select() } catch (f) { skipped.push({ id, reason: '选区定位失败：' + String((f && f.message) || f) }); continue }
      painted.push({ id, mode, color: COVERAGE_COLOR, scope: located.scope, painted: false, reason: 'coverage 只做临时视觉 cue（侧栏颜色），不写格式修订' }); continue
    }
    const color = String((item && item.level) ?? (item && item.isDealBreaker ? 'deal-breaker' : 'issue')) === 'deal-breaker' ? DEAL_BREAKER_COLOR : ISSUE_COLOR
    const original = originals instanceof Map ? (originals.get(id) ?? null) : (originals && originals[id] != null ? originals[id] : null)
    try { located.range.SetHighlight(color); located.range.Select() } catch (f) { skipped.push({ id, reason: '高亮写入失败：' + String((f && f.message) || f) }); continue }
    records.push({ id, mode, range: located.range, color, original }); painted.push({ id, mode, color, scope: located.scope, painted: true, original })
  }
  highlightRecords.set(api, records)
  return { painted: painted.filter((r) => r.painted).length, items: painted, skipped }
}

export function clearHighlights(native, { mode } = {}) {
  const api = typeof native === 'function' ? native() : native
  if (!api || typeof api.GetDocument !== 'function') throw officeError('unsupported', '编辑器未就绪')
  const kept = [], clearedItems = [], failed = []
  for (const entry of highlightRecords.get(api) || []) {
    if (mode && entry.mode !== mode) { kept.push(entry); continue }
    try { entry.range.SetHighlight(entry.original ?? 'none'); clearedItems.push({ id: entry.id, restored: entry.original ?? null }) }
    catch (f) { kept.push(entry); failed.push({ id: entry.id, reason: '清除失败：' + String((f && f.message) || f || '未知原因') }) }
  }
  highlightRecords.set(api, kept)
  return { cleared: clearedItems.length, clearedItems, failed, clean: failed.length === 0 }
}

export const CRITIQUE_SCHEME_BY_LEVEL = { 'deal-breaker': 'Red', high: 'Berry', medium: 'Blue', low: 'Lavender', info: 'Green', ok: 'Green' }
export function critiqueHint(item, { locate: locateNative } = {}) {
  if (!item || typeof item !== 'object') throw officeError('unsupported', 'critiqueHint 需要分级项')
  const level = String(item.level ?? (item.isDealBreaker ? 'deal-breaker' : 'medium'))
  const hint = { id: item.id ?? '', level, scheme: CRITIQUE_SCHEME_BY_LEVEL[level] ?? 'Lavender', painted: false, nativeSupported: false, reason: '当前编辑器无 Word 原生 critiques 面（WordApi 1.7 仅 Word 宿主）：只做五色分级提示卡，不声称已画五色原生下划线' }
  if (locateNative) {
    const query = String(item.text ?? '').trim(), located = query ? findRanges(locateNative, query) : { status: 'not_found' }
    if (located.status === 'found') { try { located.range.Select() } catch {} hint.locate = { status: 'located', scope: located.scope } }
    else hint.locate = located.status === 'ambiguous' ? { status: 'ambiguous', candidates: located.candidates.length, reason: '重复同文不选首项，不乱画' } : { status: 'not_found' }
  }
  return hint
}

export function insertBriefAtCursor({ brief, document, expected, native }) {
  if (!document?.id || document.id !== expected?.id || document.revision !== expected?.revision) throw new Error('文书或版本已经切换，请重新打开简报区域')
  const api = typeof native === 'function' ? native() : native
  if (typeof api?.pluginMethod_PasteHtml !== 'function' || api.Mo !== false || documentProtectionState(api)) throw new Error('当前文书没有可写的 OnlyOffice 粘贴入口')
  if (api.Gg?.()?.We?.() !== false) throw new Error('请将光标置于折叠选区后再插入')
  const source = brief.sourceVersion
  const paragraphs = ['<p><strong>' + escapeHtml(source.title) + '</strong></p>', '<p>' + escapeHtml(brief.citation + ' · ' + source.documentId + ' r' + source.revision + ' · 偏移 ' + source.offset) + '</p>',
    ...['issue', 'rule', 'application', 'conclusion'].map((k) => '<p><strong>' + escapeHtml(k[0].toUpperCase() + k.slice(1)) + '</strong> ' + escapeHtml(brief.sections[k]).replace(/\r?\n/g, '<br>') + '</p>')]
  api.pluginMethod_PasteHtml(paragraphs.join(''))
}

export function casebriefInsertRegion({ document, onInsert }) {
  const [sources, setSources] = useState(''), [report, setReport] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const legal = React.useCallback(async (path, body) => {
    const res = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-legal/' + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    const val = JSON.parse(res.body); if (!res.ok) throw new Error(val.message || '引用核对未完成'); return val
  }, [])
  useEffect(() => {
    if (report?.status !== 'running') return
    let live = true
    const timer = setTimeout(() => { legal('citation-audits/status?' + new URLSearchParams({ runId: report.id })).then((r) => { if (live) setReport(r) }).catch((e) => { if (live) setError(e.message) }) }, 500)
    return () => { live = false; clearTimeout(timer) }
  }, [report])
  const run = async () => {
    setBusy(true); setError('')
    try { setReport(await legal('citation-audits/start', { documentId: document.id, revision: document.revision, mode: 'citations', jurisdiction: 'mixed', sourceRefs: sources.split('\n').map((r) => r.trim()).filter(Boolean) })) }
    catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return h('section', null, h('h2', null, '引用核对'),
    h('label', null, '本次核对的法源（每行一个文书编号@版本）', h('textarea', { value: sources, onChange: (e) => setSources(e.target.value) })),
    h('button', { type: 'button', disabled: busy || report?.status === 'running', onClick: run }, '核对已保存版本'),
    report?.status === 'running' && h('button', { type: 'button', onClick: () => legal('citation-audits/cancel', { runId: report.id }).then(setReport).catch((e) => setError(e.message)) }, '取消核对'),
    error && h('p', { role: 'status' }, error),
    report && h('article', null, h('p', null, report.status, ' · r', report.revision, ' · ', report.objective.status),
      report.status !== 'running' && h('button', { type: 'button', disabled: Boolean(report.docsReportId), onClick: () => legal('citation-audits/export', { runId: report.id }).then((v) => setReport((c) => ({ ...c, docsReportId: v.documentId }))).catch((e) => setError(e.message)) }, report.docsReportId ? '已另存文书库 · ' + report.docsReportId : '另存核对报告'),
      ...((report.objective.coverage ?? []).map((s, i) => h('p', { key: i }, s.sourceRef, ' · ', s.status === 'obtained' ? '已取得' : '未取得', ' ', s.reason))),
      ...((report.objective.findings ?? []).map((r) => h('p', { key: r.id }, r.occurrence.story, r.occurrence.footnoteNumber != null ? ' · 脚注 ' + r.occurrence.footnoteNumber : '', ' · 段 ', (r.occurrence.paragraphIndex ?? 0) + 1, ' · 偏移 ', r.occurrence.offset, ' · ', r.original, ' · ', r.reason, r.observed ? ' · 原文 ' + r.observed : '', r.sourceLocation?.documentId ? ' · 法源 ' + r.sourceLocation.documentId + ' r' + r.sourceLocation.revision : '')))),
    h(CaseBriefCard, { onInsert, request: legal }))
}
