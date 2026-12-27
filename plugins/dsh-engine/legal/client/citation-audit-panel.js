/** CitationAuditPanel extracted from legal-client.js. */
import React from 'react'

const h = React.createElement
const button = 'rounded-md border border-ds-border px-2 py-1 disabled:opacity-60'
const field = 'rounded-md border border-ds-border bg-ds-surface px-2 py-1'

function AuditReportView({ report, capabilities, busy, command }) {
  const counts = report.objective.counts
  return h('div', { className: 'space-y-3', 'aria-live': 'polite' },
    h('p', null, '报告 ', report.id, ' · 版本 ', report.revision, ' · ', ({ running: '核稿中', completed: '核稿完成', failed: '核稿失败', cancelled: '已停止', interrupted: '运行已中断' })[report.status], report.limit === 'round_limit' ? ' · 已达三轮上限' : report.limit === 'budget_limit' ? ' · 调用预算耗尽' : ''),
    report.status === 'running' && h('button', { className: button, disabled: busy, onClick: () => void command('cancel', { runId: report.id }) }, '停止核稿'),
    h('div', { className: 'grid gap-4 md:grid-cols-2' },
      h('section', { 'aria-label': '客观核对' }, h('h2', null, '客观核对'),
        h('p', { className: report.objective.status === 'unavailable' || counts?.unverified || counts?.mismatch ? 'border-l-4 border-red-600 pl-2' : '' },
          report.objective.message || (report.objective.status === 'checked' ? '已实际核对 ' + counts.matched + ' · 无法核对 ' + counts.unverified + ' · 不匹配 ' + counts.mismatch : '等待核对')),
        ...report.objective.findings.map(row => h('article', { key: row.id, className: 'border-b border-ds-border py-1' },
          h('p', null, ({ matched: '已实际核对', unverified: '无法核对', mismatch: '不匹配' })[row.category], ' · ', row.reason),
          h('p', null, row.original || row.occurrence?.text, ' → ', row.observed, ' ', row.sourceLocation),
          ...[['accept', '采纳'], ['reject', '驳回']].map(([decision, label]) => h('button', { key: decision, className: button, disabled: busy || !capabilities.humanReviewAvailable || report.status === 'running', onClick: () => void command('review', { runId: report.id, findingId: row.id, decision }) }, label)))),
        report.objective.findings.length > 0 && !capabilities.humanReviewAvailable && h('p', null, '请使用文书改动卡裁定。')),
      h('section', { 'aria-label': '主观评分' }, h('h2', null, '主观评分'),
        report.subjective.message && h('p', null, report.subjective.message),
        report.subjective.recommendation && h('p', null, '平均分 ', report.subjective.average, '/5 · ', ({ verify: '建议补充核验', revise: '建议修订', ready_for_review: '建议提交律师审阅' })[report.subjective.recommendation]),
        ...report.subjective.scores.map(row => h('p', { key: row.dimension }, row.dimension, ' ', row.score, '/5 · ', row.reason)),
        ...report.rounds.flatMap(round => round.results.map(row => h('p', { key: round.round + row.role }, '第 ', round.round, ' 轮 · ', row.role, ' · ', row.error || row.suggestions?.join('；')))),
        report.bestCandidate && h('details', null, h('summary', null, '最佳候选'), h('p', { className: 'whitespace-pre-wrap' }, report.bestCandidate.candidate)))))
}

export function CitationAuditPanel({ auditRequest }) {
  const [documents, setDocuments] = React.useState([]), [capabilities, setCapabilities] = React.useState({})
  const [documentId, setDocumentId] = React.useState(''), [revision, setRevision] = React.useState(''), [mode, setMode] = React.useState('score')
  const [sourceRefs, setSourceRefs] = React.useState(''), [model, setModel] = React.useState(''), [budget, setBudget] = React.useState(12)
  const [scoreConsent, setScoreConsent] = React.useState(false), [report, setReport] = React.useState(null), [busy, setBusy] = React.useState(false), [error, setError] = React.useState('')
  React.useEffect(() => {
    let active = true
    Promise.all([auditRequest('docs/documents?limit=100'), auditRequest('legal/citation-audits/capabilities')])
      .then(([value, available]) => { if (active) { setDocuments(value.documents); setCapabilities(available) } })
      .catch(e => { if (active) setError(e.message) })
    return () => { active = false }
  }, [])
  React.useEffect(() => {
    if (report?.status !== 'running') return
    let active = true
    const timer = setTimeout(() => { auditRequest('legal/citation-audits/status?' + new URLSearchParams({ runId: report.id })).then(v => { if (active) setReport(v) }).catch(e => { if (active) setError(e.message) }) }, 800)
    return () => { active = false; clearTimeout(timer) }
  }, [report])
  const command = async (name, body) => { setBusy(true); setError(''); try { setReport(await auditRequest('legal/citation-audits/' + name, body)) } catch (e) { setError(e.message) } finally { setBusy(false) } }
  return h('section', { className: 'space-y-3 p-4', 'aria-label': '法律核稿', 'data-citation-audit': true },
    h('h1', { className: 'text-lg font-semibold' }, '法律核稿'),
    h('form', { className: 'flex flex-wrap items-end gap-3', onSubmit: e => { e.preventDefault(); void command('start', { documentId, revision: Number(revision), mode, model, scoreConsent, budget: Number(budget), sourceRefs: sourceRefs.split(',').map(v => v.trim()).filter(Boolean) }) } },
      h('label', null, '文稿 ', h('select', { required: true, className: field, value: documentId, onChange: e => { const id = e.target.value; setDocumentId(id); setRevision(documents.find(i => i.id === id)?.revision ?? ''); setScoreConsent(false) } }, h('option', { value: '' }, '选择文稿'), ...documents.map(i => h('option', { key: i.id, value: i.id }, i.title)))),
      h('label', null, '版本 ', h('input', { type: 'number', min: 1, required: true, className: field, value: revision, onChange: e => { setRevision(e.target.value); setScoreConsent(false) } })),
      h('label', null, '模式 ', h('select', { className: field, value: mode, onChange: e => setMode(e.target.value) }, h('option', { value: 'score' }, '两层评分'), h('option', { value: 'adversarial', disabled: !capabilities.adversarial }, '深入核稿'))),
      h('label', null, '模型 ', h('input', { className: field, value: model, onChange: e => { setModel(e.target.value); setScoreConsent(false) } })),
      h('label', null, '调用预算 ', h('input', { type: 'number', min: 1, max: 12, required: true, className: field, value: budget, onChange: e => setBudget(e.target.value) })),
      h('label', null, '法源版本引用 ', h('input', { className: field, placeholder: '用逗号分隔', value: sourceRefs, onChange: e => setSourceRefs(e.target.value) })),
      h('label', null, h('input', { type: 'checkbox', checked: scoreConsent, onChange: e => setScoreConsent(e.target.checked) }), '允许将所选文稿版本提交给该评分模型'),
      h('button', { className: button, disabled: busy || report?.status === 'running' }, '开始核稿')),
    !capabilities.adversarial && h('p', { className: 'text-ds-muted' }, '深入核稿不可用（P10-W04 隔离子任务未接入）'),
    error && h('p', { role: 'alert' }, error),
    report && h(AuditReportView, { report, capabilities, busy, command }))
}
