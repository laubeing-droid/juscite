import React from 'react'
import { API, h } from './client-core.js'

const { useEffect, useState } = React

export function matrixStepStrict(step) {
  const result = (step && step.result) || {}
  return Boolean(step && step.status === 'completed' && result.validation === 'json_validate' && result.structuredOutput && result.structuredOutput.transport === 'native_schema')
}

export function matrixIsTruncatedRaw(raw) {
  const code = String(raw || '').trim().toLowerCase()
  return ['length', 'max_tokens', 'max_output_tokens', 'max_output_token', 'incomplete.length', 'incomplete.max_output_tokens', 'max_tokens_exceeded'].includes(code)
}

export function matrixStopSummary(record, fallbackResult) {
  const result = fallbackResult || {}
  const stopReason = (record && (record.stop_reason || record.stopReason)) || result.stopReason || ''
  const rawStopReason = (record && (record.raw_stop_reason || record.rawStopReason)) || result.rawStopReason || ''
  const retries = Number((record && (record.transport_retries ?? record.transportRetries)) ?? result.transportRetries ?? 0) || 0
  const truncated = Boolean((record && (record.truncated === true || record.status === 'truncated')) || result.truncated === true || matrixIsTruncatedRaw(rawStopReason))
  const model = (record && (record.model_id || record.modelId || record.model)) || result.model_id || ''
  return { stopReason, rawStopReason, retries, truncated, model }
}

export function renderAttempt(attempt) {
  const usage = (attempt && attempt.usage) || {}, usageText = Object.keys(usage).length ? JSON.stringify(usage) : '{}', transport = (attempt && attempt.transport) || ''
  const stop = matrixStopSummary(attempt, null)
  return h('div', { className: 'jd-change', key: (attempt && attempt.step_id || '') + ':' + (attempt && attempt.attempt_no), 'data-matrix-attempt': attempt && attempt.attempt_no, 'data-attempt-model': attempt && attempt.model_id || '', 'data-attempt-transport': transport, 'data-attempt-status': attempt && attempt.status || '', 'data-attempt-stop-reason': stop.stopReason, 'data-attempt-raw-stop-reason': stop.rawStopReason, 'data-attempt-retries': String(stop.retries), ...(stop.truncated ? { 'data-attempt-truncated': '1' } : {}) },
    h('div', { className: 'jd-change-meta' }, h('strong', null, '#' + (attempt && attempt.attempt_no) + ' ' + (attempt && attempt.model_id || '')), h('span', null, (attempt && attempt.kind || 'llm') + ' · ' + transport + ' · ' + (attempt && attempt.status || ''))),
    h('p', { className: 'jd-muted', 'data-attempt-stop': '1' }, '实际模型 ' + (stop.model || '未记') + ' · stopReason ' + (stop.stopReason || '未记') + ' · rawStopReason ' + (stop.rawStopReason || '未记') + (stop.truncated ? ' · 截断（不原样重发）' : '') + ' · 运输瞬时重试 ' + stop.retries + ' 次'),
    h('p', { className: 'jd-muted' }, 'usage ' + usageText + (attempt && attempt.error_code ? ' · error_code ' + attempt.error_code : '') + (attempt && attempt.thread_id ? ' · thread ' + attempt.thread_id : '') + (attempt && attempt.turn_id ? ' · turn ' + attempt.turn_id : '')))
}

export function renderRunSteps(run) {
  const steps = (run && run.steps) || []
  if (!steps.length) return h('p', { className: 'jd-muted' }, '尚无需执行的步骤（steps）记录。')
  return h('div', { 'data-matrix-steps': '1' }, steps.map((step) => {
    const result = (step && step.result) || {}, structured = result.structuredOutput || null, strict = matrixStepStrict(step), items = result.items || []
    const count = items.reduce((t, r) => t + ((r.extractedItems && r.extractedItems.length) || 0), 0)
    const structuredTransport = structured && structured.transport ? structured.transport : 'json_text'
    const resultSource = step.lane || (step.data_type === 'image' ? 'real_turn' : 'text_json'), skippedReason = result.reason || step.error_code || ''
    const stop = matrixStopSummary(step, result), attempts = step.attempts || []
    const lastModel = stop.model || (attempts.length ? attempts[attempts.length - 1].model_id : '') || ''
    const totalRetries = stop.retries || attempts.reduce((t, r) => t + (Number(r.transport_retries ?? r.transportRetries ?? 0) || 0), 0)
    return h('div', { className: 'jd-change', key: step.id, 'data-matrix-step': step.id, 'data-step-status': step.status, 'data-step-stage': step.stage || '', 'data-step-aspect': step.aspect_id || '', 'data-step-source': resultSource, 'data-step-model': lastModel, 'data-step-stop-reason': stop.stopReason, 'data-step-raw-stop-reason': stop.rawStopReason, 'data-step-retries': String(totalRetries), ...(stop.truncated ? { 'data-step-truncated': '1' } : {}) },
      h('div', { className: 'jd-change-meta' }, h('strong', null, (step.stage || '') + (step.aspect_id ? ' · 主题 ' + step.aspect_id : '') + ' · 组 ' + step.group_no + ' 片 ' + step.chunk_no + ' · 源 ' + step.source_id + '@r' + step.source_revision), h('span', null, step.status + (step.error_code ? ' · ' + step.error_code : ''))),
      h('p', { className: 'jd-muted', 'data-step-stop': '1' }, '实际模型 ' + (lastModel || '未记') + ' · stopReason ' + (stop.stopReason || '未记') + ' · rawStopReason ' + (stop.rawStopReason || '未记') + (stop.truncated ? ' · 截断（不原样重发）' : '') + ' · 运输瞬时重试 ' + totalRetries + ' 次'),
      h('p', { className: 'jd-muted' }, '结果来源 ' + resultSource + ' · ' + (structuredTransport === 'native_schema' ? 'provider-strict' : 'validated-json') + (strict ? ' · strict' : ' · 非 strict') + (step.status === 'completed' ? ' · 已处理 ' + count + ' 项' + (items.length ? '（' + items.length + ' 格）' : '') : '') + (stop.truncated ? ' · 截断（不原样重发）' : '') + (step.status === 'skipped' ? ' · 已跳过（' + (skippedReason || '原因未记') + '），不记为 0 项成功' : '')),
      strict && h('span', { 'data-matrix-strict': '1' }, 'strict'),
      structured && h('p', { className: 'jd-muted', 'data-structured-transport': structuredTransport }, 'structuredOutput: requested=' + (structured.requested || '') + ' · transport=' + structuredTransport + ' · validationOwner=' + (structured.validationOwner || '') + (structured.fallbackReason ? ' · fallback=' + structured.fallbackReason : '')),
      ['skipped', 'failed', 'cancelled', 'interrupted'].includes(step.status) && h('p', { className: 'jd-error' }, '未完成：' + (skippedReason || step.status) + (skippedReason === 'aspect_failed' ? '（依赖主题未成功）' : '')),
      attempts.map(renderAttempt))
  }))
}

function MatrixSelectedDetail({ selected }) {
  const chain = selected.modelChain || [], sources = (selected.result && selected.result.sources) || [], sourceStates = selected.sources || [], selection = selected.modelSelection || null
  return h('div', { 'data-matrix-selected': selected.id },
    h('p', { className: 'jd-muted', 'data-matrix-run-status': selected.status }, '作业 ' + selected.id + ' · 状态 ' + selected.status + ' · 覆盖 ' + JSON.stringify(selected.coverage || {}) + ' · 法律状态 ' + (selected.legal_status || 'UNVERIFIED') + '（未核法）'),
    h('p', { className: 'jd-muted', 'data-matrix-chain': true }, '真实模型链：' + (chain.map((s) => s.modelId + (s.isFallback ? '(备用)' : '(主)') + (s.role ? '[' + s.role + ']' : '')).join(' → ') || '未配置')),
    h('p', { className: 'jd-muted', 'data-matrix-job-model': '1' }, '实际作业模型：' + (selected.confirmedModel || (chain[0] && chain[0].modelId) || '未配置') + (selection ? ' · 来源 ' + selection.source + ' · 任务 ' + selection.task : '') + (selection && selection.skipped && selection.skipped.length ? ' · 已跳过备用：' + selection.skipped.map((r) => r.modelId + '(' + r.code + ')').join(', ') : '')),
    h('p', { className: 'jd-muted', 'data-matrix-legal': true }, '法律依据未核验（未核法）：' + ((selected.result && selected.result.disclaimer) || '结果仅为候选，不构成法律意见。')),
    sourceStates.length > 0 && h('div', { 'data-matrix-source-states': '1' }, sourceStates.map((src) => {
      const cov = src.parsedCoverage || { totalRows: 0, parsedRows: 0, failedRows: 0, rows: [] }, failedRows = (cov.rows || []).filter((r) => !r.parsed)
      return h('div', { key: 'state-' + src.sourceId + '@' + src.sourceRevision, className: 'jd-change', 'data-matrix-source-state': src.sourceId, 'data-source-original-saved': src.originalSaved ? '1' : '0', 'data-source-preview-ready': src.previewReady ? '1' : '0', 'data-source-failed-rows': String(cov.failedRows || 0) },
        h('div', { className: 'jd-change-meta' }, h('strong', null, '源 ' + src.sourceId + '@r' + src.sourceRevision + (src.fileName ? ' · ' + src.fileName : '')), h('span', null, '原件 ' + (src.originalSaved ? '已保存' : '未保存') + ' · 预览 ' + (src.previewReady ? '可打开' : '未就绪') + ' · 解析覆盖 ' + (cov.parsedRows || 0) + '/' + (cov.totalRows || 0) + ((cov.failedRows || 0) > 0 ? '（失败行 ' + cov.failedRows + '，不冒 0 项成功）' : ''))),
        src.parseError && h('p', { className: 'jd-muted', 'data-source-gap': src.parseError }, '具体缺口：' + src.parseError),
        failedRows.length > 0 && h('div', { 'data-matrix-failed-rows': '1' }, failedRows.map((r) => h('p', { key: 'failed-' + r.row, className: 'jd-error', 'data-matrix-failed-row': r.sourceId, 'data-failed-status': r.status, 'data-failed-error': r.error || '' }, '失败行 #' + r.row + ' · ' + (r.fileName || r.sourceId) + ' · ' + r.status + ' · 缺口 ' + (r.error || '未明') + ' · 不当 0 项成功'))),
        src.originalDownloadUrl && h('a', { href: API + String(src.originalDownloadUrl).replace(/^\//, ''), 'data-matrix-original-download': src.sourceId, download: src.fileName || 'original' }, '下载原件'))
    })),
    h('div', { 'data-matrix-coverage': true }, sources.map((src) => h('div', { key: src.sourceId, className: 'jd-muted', 'data-matrix-source': src.sourceId },
      '源 ' + src.sourceId + '@r' + src.sourceRevision + '：' + (src.aspects || []).map((a) => a.id + '=' + a.status + (a.status === 'completed' ? '(' + a.extractedItems.length + '项)' : (a.error_code ? '(' + a.error_code + ')' : ''))).join(' · ') + ' ｜ '
      + (src.aspectConcepts || []).map((c) => c.id + '=' + c.status + (c.status === 'completed' ? (c.zeroItems ? '(已处理0项)' : '(' + c.extractedItems.length + '项)') : (c.reason ? '(' + c.reason + ')' : ''))).join(' · ') + ' ｜ '
      + (src.documentConcepts || []).map((c) => c.id + '=' + c.status + (c.status === 'completed' ? (c.zeroItems ? '(已处理0项)' : '(' + c.extractedItems.length + '项)') : (c.reason ? '(' + c.reason + ')' : ''))).join(' · ')))),
    renderRunSteps(selected))
}

export function MatrixPage({ api } = {}) {
  const [runs, setRuns] = useState([]), [selected, setSelected] = useState(null), [runId, setRunId] = useState(''), [configText, setConfigText] = useState('')
  const [prefMatrix, setPrefMatrix] = useState(''), [prefReport, setPrefReport] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
  const refresh = async (targetId) => {
    const listed = await api('matrix/runs'); setRuns(listed.runs || [])
    const id = targetId || runId || listed.runs?.[0]?.id || ''
    if (id) { const d = await api('matrix/runs/item?id=' + encodeURIComponent(id)); setSelected(d.run || null); setRunId(id) }
  }
  useEffect(() => { refresh().catch((f) => setError(f.message || String(f))) }, [])
  useEffect(() => { api('ai/preferences').then((r) => { const p = r?.preferences || {}; setPrefMatrix(p['review.matrix'] || ''); setPrefReport(p['review.report'] || '') }).catch(() => {}) }, [])
  useEffect(() => { if (!selected || !['running', 'queued'].includes(selected.status)) return undefined; const t = setInterval(() => { refresh(selected.id).catch(() => {}) }, 1200); return () => clearInterval(t) }, [selected && selected.id, selected && selected.status])
  const act = (fn) => { setBusy(true); setError(''); setNotice(''); Promise.resolve().then(fn).then((m) => { if (typeof m === 'string' && m) setNotice(m) }).catch((f) => setError(f.message || String(f))).finally(() => setBusy(false)) }
  const savePreference = (task) => act(async () => {
    const model = String(task === 'review.matrix' ? prefMatrix : prefReport || '').trim(); if (!model) throw new Error('请填写模型 ID（只存模型引用，不存密钥）')
    const r = await api('ai/preferences', { task, model }), p = r?.preferences || {}
    setPrefMatrix(p['review.matrix'] || ''); setPrefReport(p['review.report'] || '')
    return '已保存任务偏好 ' + task + ' = ' + (r.model || model)
  })
  const create = () => act(async () => {
    let parsed; try { parsed = JSON.parse(configText) } catch { throw new Error('配置 JSON 不合法') }
    const r = await api('matrix/runs', parsed); setSelected(r?.run || null); setRunId(r?.run?.id || ''); await refresh(r?.run?.id)
    return '已创建并启动作业：' + (r?.run?.id || '')
  })
  const cancel = () => act(async () => { if (!selected) throw new Error('先选择作业'); const r = await api('matrix/runs/cancel', { runId: selected.id }); setSelected(r?.run || selected); return r?.cancelled ? '已停止当前作业（已答 attempt 保留）' : '作业不在运行中' })
  const retry = () => act(async () => { if (!selected) throw new Error('先选择作业'); const r = await api('matrix/steps/retry', { runId: selected.id }); setSelected(r?.run || selected); return '已重试 ' + ((r?.retried || []).length) + ' 个失败/中断步骤（成功步骤不重跑）' })
  return h('section', { className: 'jd-stage', 'data-matrix-page': '1', 'aria-label': '多文档矩阵审查' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '多文档矩阵审查（ContextGem 抽取编排）'), h('p', { className: 'jd-muted' }, '主题→主题概念→文档概念分片抽取；文本走共享文本完成口（text_json），图像/真实工具走真实 Pi 回合（real_turn）；主模型失败按固定回退链换备用；成功步骤重启不重跑；结果仅为候选，法律依据未核验（未核法）。')),
    h('div', { className: 'jd-actions' },
      h('button', { type: 'button', disabled: busy, 'data-matrix-refresh': true, onClick: () => act(() => refresh()) }, '刷新矩阵作业'),
      h('button', { type: 'button', disabled: busy || !selected || !['running', 'queued'].includes(selected.status), 'data-matrix-cancel': true, onClick: cancel }, '停止当前作业'),
      h('button', { type: 'button', disabled: busy || !selected, 'data-matrix-retry': true, onClick: retry }, '只重试失败段')),
    h('div', { 'data-matrix-task-preferences': '1' },
      h('p', { className: 'jd-muted' }, '任务级模型偏好（只保存模型 ID 引用，不保存密钥；显式入参优先，其次任务偏好，末全局选择；已移除模型具名 model_removed）'),
      h('div', { className: 'jd-actions' },
        h('label', null, '矩阵 review.matrix ', h('input', { type: 'text', value: prefMatrix, 'data-pref-task': 'review.matrix', 'aria-label': '矩阵任务模型偏好', onChange: (e) => setPrefMatrix(e.target.value) })),
        h('label', null, '审查报告 review.report ', h('input', { type: 'text', value: prefReport, 'data-pref-task': 'review.report', 'aria-label': '报告任务模型偏好', onChange: (e) => setPrefReport(e.target.value) })),
        h('button', { type: 'button', disabled: busy, 'data-matrix-pref-save': 'review.matrix', onClick: () => savePreference('review.matrix') }, '保存矩阵模型偏好'),
        h('button', { type: 'button', disabled: busy, 'data-matrix-pref-save': 'review.report', onClick: () => savePreference('review.report') }, '保存报告模型偏好')),
      h('p', { className: 'jd-muted', 'data-matrix-preferences-current': '1' }, '当前持久偏好：review.matrix=' + (prefMatrix || '未设置') + ' · review.report=' + (prefReport || '未设置'))),
    h('textarea', { rows: 4, value: configText, 'data-matrix-config': true, 'aria-label': '矩阵作业配置 JSON', placeholder: '{"config":{"modelChain":[...],"aspects":[...],"concepts":[...]},"sources":[...]}', style: { width: '100%', font: 'inherit' }, onChange: (e) => setConfigText(e.target.value) }),
    h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy || !configText.trim(), 'data-matrix-create': true, onClick: create }, '创建并启动矩阵作业')),
    error && h('p', { className: 'jd-error', role: 'alert', 'data-matrix-page-error': true }, error), notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
    runs.length > 0 && h('div', { 'data-matrix-runs': true }, runs.map((r) => h('button', { key: r.id, type: 'button', disabled: busy, 'data-matrix-run-pick': r.id, onClick: () => act(() => refresh(r.id)) }, r.id + ' · ' + r.status + ' · ' + (r.workflowId || '') + ' · ' + r.createdAt))),
    selected && h(MatrixSelectedDetail, { selected }))
}
