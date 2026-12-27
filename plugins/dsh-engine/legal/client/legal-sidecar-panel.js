/** LegalSidecarPanel extracted from legal-client.js. */
import React from 'react'

const h = React.createElement
const button = 'rounded-md border border-ds-border px-2 py-1 disabled:opacity-60'
const field = 'rounded-md border border-ds-border bg-ds-surface px-2 py-1'

function SidecarResearchSection({ query, setQuery, asOf, setAsOf, busy, request, runSearch, research, setPlan, setIntegrity, integrity, plan, search, segment, setSegment, verification, setVerification }) {
  const reviewCard = (card, uncertain) => h('article', { key: card.segment_id, className: 'border-b border-ds-border py-2' },
    h('h3', null, card.title, ' ', card.article_label ?? card.heading),
    h('p', null, uncertain ? '待核候选' : '研究证据候选', ' · ', card.temporal_classification, ' · ', card.status),
    h('p', null, card.excerpt), h('p', null, card.official_source, ' · ', card.receipt_id),
    h('p', null, '关联义务 ', search.obligation_coverage.filter(r => r.evidence_segment_ids.includes(card.segment_id)).map(r => r.obligation_id).join('、') || '无'),
    (card.extraction_review_required || card.temporal_review_required) && h('p', null, '需复核', card.extraction_warnings.length ? ' · ' + card.extraction_warnings.join('、') : ''),
    h('button', { className: button, disabled: busy, onClick: () => void research('get_segment', { release_id: card.release_id, segment_id: card.segment_id }, r => { setSegment(r); setVerification(null) }) }, '读取证据段'))
  return h('section', { 'aria-label': '固定版本证据检索', className: 'space-y-2' },
    h('form', { onSubmit: e => { e.preventDefault(); if (!busy && request.query) void runSearch() } },
      h('label', null, '检索词 ', h('input', { className: field, value: query, maxLength: 8000, onChange: e => setQuery(e.target.value) })),
      h('label', null, '查询时点 ', h('input', { className: field, type: 'date', value: asOf, onChange: e => setAsOf(e.target.value) })),
      h('button', { className: button, type: 'submit', disabled: busy || !request.query }, '检索'),
      h('button', { className: button, type: 'button', disabled: busy || !request.query, onClick: () => void research('query_plan', request, setPlan) }, '查看本次查询计划')),
    h('button', { className: button, disabled: busy, onClick: () => void research('verify_release', {}, setIntegrity) }, '核验发布件资产'),
    integrity && h('p', { role: 'status' }, '资产完整性已核验 · ', integrity.release_id),
    plan && h('details', null, h('summary', null, '查询计划 ', plan.plan_id), h('p', null, plan.query, ' · ', plan.route, plan.as_of ? ' · ' + plan.as_of : ''), h('ul', null, ...plan.obligations.map(r => h('li', { key: r.id }, r.id, ' · ', r.required ? '必需' : '可选', ' · ', r.query_cues.join('、'))))),
    search && h(React.Fragment, null,
      h('section', { 'aria-label': '证据卡' }, ...(search.evidence.length || search.uncertain_evidence.length ? [...search.evidence.map(c => reviewCard(c, false)), ...search.uncertain_evidence.map(c => reviewCard(c, true))] : [h('p', { key: 'empty' }, '此版本未找到证据候选。')])),
      h('section', { 'aria-label': '义务覆盖与缺口' },
        ...search.obligation_coverage.map(r => h('p', { key: r.obligation_id }, r.obligation_id, ' · ', r.required ? '必需' : '可选', ' · ', { covered: '机械覆盖', uncertain: '待核', gap: '缺口' }[r.status], r.evidence_segment_ids.length ? ' · ' + r.evidence_segment_ids.join('、') : '')),
        ...search.gaps.map(r => h('p', { key: r.code + (r.obligation_id ?? '') }, r.message, ' · ', r.code)),
        ...search.notices.map(n => h('p', { key: n }, n)))),
    segment && h('section', { 'aria-label': '证据段和回执' },
      h('p', null, segment.title, ' · ', segment.article_label ?? segment.heading, ' · ', segment.official_source),
      segment.page_start != null && h('p', null, '页 ', segment.page_start, '–', segment.page_end ?? segment.page_start),
      segment.paragraph_start != null && h('p', null, '段 ', segment.paragraph_start, '–', segment.paragraph_end ?? segment.paragraph_start),
      h('p', { className: 'whitespace-pre-wrap' }, segment.text),
      segment.truncated && h('p', null, '已截断 · 摘要仍对应完整证据段'),
      h('p', null, '完整段 SHA-256 ', segment.segment_sha256),
      h('button', { className: button, disabled: busy, onClick: () => void research('verify_segment', { segment_id: segment.segment_id, receipt_id: segment.receipt_id }, setVerification) }, '核验此回执'),
      verification && h('p', { role: 'status' }, verification.valid ? '段和回执已核验' : '核验失败 · ' + verification.reason)))
}

export function LegalSidecarPanel({ auditRequest }) {
  const [inputs, setInputs] = React.useState([]), [selected, setSelected] = React.useState(''), [built, setBuilt] = React.useState(null), [active, setActive] = React.useState(null)
  const [busy, setBusy] = React.useState(false), [error, setError] = React.useState(''), [query, setQuery] = React.useState(''), [asOf, setAsOf] = React.useState('')
  const [search, setSearch] = React.useState(null), [plan, setPlan] = React.useState(null), [segment, setSegment] = React.useState(null), [verification, setVerification] = React.useState(null), [integrity, setIntegrity] = React.useState(null)
  React.useEffect(() => {
    let present = true
    Promise.all([auditRequest('legal/legal_sidecar/inputs'), auditRequest('legal/legal_sidecar/query')])
      .then(([list, state]) => { if (present) { setInputs(list.inputs); setActive(state) } })
      .catch(e => { if (present) setError(e.message) })
    return () => { present = false }
  }, [])
  const publish = async (op) => {
    setBusy(true); setError('')
    try {
      const result = await auditRequest('legal/legal_sidecar/' + op, { inputId: selected, ...(op === 'activate' ? { releaseId: built.releaseId } : {}) })
      setBuilt(result)
      if (op === 'activate' && result.status === 'active') { setActive(await auditRequest('legal/legal_sidecar/query')); setSearch(null); setPlan(null); setSegment(null); setVerification(null); setIntegrity(null) }
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  const research = async (op, input, receive) => {
    setBusy(true); setError('')
    try {
      const result = await auditRequest('legal/legal_sidecar/' + op, { release_id: active.releaseId, ...input })
      if (!result.available) throw new Error('当前发布件不可用 · ' + result.reason)
      receive(result)
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  const request = { query: query.trim(), ...(asOf ? { as_of: asOf } : {}) }
  const runSearch = () => research('search', request, r => { setSearch(r); setPlan(r.query_plan); setSegment(null); setVerification(null) })
  return h('section', { className: 'space-y-3 p-4', 'aria-label': 'LegalSidecar 法源侧车', 'data-legal_sidecar-release': true },
    h('h1', { className: 'text-lg font-semibold' }, 'LegalSidecar 法源侧车'),
    h('p', null, active?.releaseId ? '当前版本 ' + active.releaseId : '尚未激活法源'),
    !active?.humanReviewAvailable && h('p', null, '人工审查身份入口未配置。当前条目的预检记录不能提升为已验证。'),
    h('label', null, '已登记法源包 ', h('select', { className: field, value: selected, onChange: e => { setSelected(e.target.value); setBuilt(null) } }, h('option', { value: '' }, inputs.length ? '选择法源包' : '无已登记法源包'), ...inputs.map(i => h('option', { key: i, value: i }, i)))),
    h('button', { className: button, disabled: !selected || busy, onClick: () => void publish('build') }, '构建'),
    h('button', { className: button, disabled: !built?.releaseId || busy, onClick: () => void publish('activate') }, '激活该版本'),
    error && h('p', { role: 'alert' }, error),
    active?.releaseId && h(SidecarResearchSection, { query, setQuery, asOf, setAsOf, busy, request, runSearch, research, setPlan, setIntegrity, integrity, plan, search, segment, setSegment, verification, setVerification }),
    built?.status === 'partial' && h('p', { role: 'alert' }, '法源不完整 · 缺少 ', built.missing.join('、')),
    built?.releaseId && h('p', null, '所选版本 ', built.releaseId, ' · 清单 ', built.manifestSha256),
    ...((built?.changes ?? []).map(c => h('details', { key: c.path }, h('summary', null, c.path), h('dl', null, ...Object.entries(c.after).filter(([k, v]) => v !== c.before[k]).map(([k, v]) => h('div', { key: k }, h('dt', null, k), h('dd', null, c.before[k] ?? '未登记', ' → ', v ?? '未登记'))))))),
    ...((active?.current ?? []).map(r => h('article', { key: r.sourceSha256 }, h('p', null, r.sourceSha256, ' · ', r.admission === 'verified' ? '已验证' : '未验证'), h('p', null, r.actor || '无人工身份凭证', ' · ', r.reviewDate || '无人工审查日期', ' · ', r.basis)))),
    active?.history?.length > 0 && h('details', null, h('summary', null, '审查记录'), ...active.history.map((r, i) => h('p', { key: i }, r.sourceSha256, ' · ', r.actor || 'AI 预检', ' · ', r.reviewDate || r.recordedAt, ' · ', r.validFrom, ' 至 ', r.validTo, ' · ', r.basis))))
}
