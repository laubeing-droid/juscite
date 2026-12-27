/* @juscite/dsh-legal client source entry (公共准备 PREP-01, DSH-CLIENT-INSTALL-01).
 * One ESM source built by packaging/scripts/build-dsh-client.mjs into client/index.js;
 * the generated artifact is never edited by hand. LawLibraryView is the extracted
 * original (./law-library-view.js) with host react / react/jsx-runtime external.
 *
 * 装配骨架追加规则（P05-W61 起）：后续包（P05-W05/W60/W62/W63 等）只以
 * 「新增页签区域函数 + 在下方 apply 内追加一行 slot 登记」的方式追加，
 * 不改装配骨架本身（不换 factory 形状、不动既有 import/register、不重写本文件）。
 * 法律页 CSS 由视图 import './law-library.css'，构建器内联为同一 style 块并经
 * ctx.effect 注册、随插件卸载清理。 */
import React from 'react'
import { AuthorityPage } from './authority.js'
import { CaseBriefCard } from './casebrief-card.js'
import { LawLibraryView } from './law-library-view.js'
import { DeliveryLookup } from './delivery.tsx'
import { ResearchLibraryView } from './research-library.js'
import { createLawApi } from './law-api.js'
import { CaseMapHub, CaseComparisonRegion } from './case-map.tsx'
import { claimDailyToken, openSourceConsole, sourceProfiles } from './pkulaw-claim.js'
import { getAutoClaimState, setAutoClaimEnabled, startAutoClaim } from './pkulaw-auto-claim.js'
import { PatentPage } from './patent-page.js'
import { registerCalcSlots } from './calc/calc-client-source.js'

const h = React.createElement

const runtimeRequest = (...args) => (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(...args)

const nativeWindowCommand = command => window.dsGui.nativeWindowCommand(command)

const sourceStatus = {
  already: '今日已领取', claimed: '领取成功，已确认今日领取', needs_login: '请先在北大法宝控制台登录',
  blocked: '站点需要验证或拒绝了操作，已停止', page_changed: '领取页变化，已停止',
  unknown: '今日领取结果未确认，将只复查状态', failed: '领取检查失败，已停止',
  settings_failed: '自动领取设置未保存', read_failed: '无法读取自动领取设置',
}

function createSourceConsole() {
  let snapshot = { state: null, status: '', saving: false }
  const listeners = new Set()
  let stop
  let mounted = false
  const read = () => getAutoClaimState(runtimeRequest)
  const publish = update => {
    if (!mounted) return
    snapshot = { ...snapshot, ...update }
    for (const listener of listeners) listener()
  }
  const schedule = () => {
    stop?.()
    stop = snapshot.state?.enabled && startAutoClaim({
      read, claim: (signal, statusOnly) => claimDailyToken(nativeWindowCommand, signal, globalThis, statusOnly),
      saveError: async lastError => {
        const result = await runtimeRequest('/v1/dsh/plugin-api/api/juscite-legal/source-settings', 'POST', JSON.stringify({ lastError }))
        if (!result.ok) throw new Error('source_settings_write_failed')
      },
      report: (status, state) => publish(state ? { status, state } : { status }),
    }) || undefined
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    mount() {
      mounted = true
      let disposed = false
      void read().then(state => {
        if (disposed) return
        publish({ state, status: state.enabled ? state.lastError ?? '' : '' })
        schedule()
      }).catch(() => { if (!disposed) publish({ status: 'read_failed' }) })
      return () => {
        disposed = true
        mounted = false
        stop?.()
      }
    },
    async toggle() {
      if (!snapshot.state || snapshot.saving) return
      const enabled = !snapshot.state.enabled
      if (!enabled) stop?.()
      publish({ saving: true, status: '' })
      try {
        const state = await setAutoClaimEnabled(runtimeRequest, enabled)
        publish({ state, saving: false })
        if (mounted) schedule()
      } catch {
        publish({ saving: false, status: 'settings_failed' })
      }
    },
  }
}

function SourceConsoleToolbar({ sourceConsole }) {
  const { state, status, saving } = React.useSyncExternalStore(sourceConsole.subscribe, sourceConsole.getSnapshot)
  const opening = React.useRef(null)
  const [pending, setPending] = React.useState(null)
  const [openError, setOpenError] = React.useState(false)
  React.useEffect(() => () => {
    const current = opening.current
    opening.current = null
    current?.abort()
  }, [])
  const open = async source => {
    if (opening.current) return
    const controller = new AbortController()
    opening.current = controller
    setPending(source)
    setOpenError(false)
    try {
      await openSourceConsole(nativeWindowCommand, source, controller.signal)
    } catch {
      if (!controller.signal.aborted) setOpenError(true)
    } finally {
      if (opening.current === controller) {
        opening.current = null
        setPending(null)
      }
    }
  }
  const buttonStyle = 'rounded-md border border-ds-border px-2 py-1 text-ds-ink hover:bg-ds-hover disabled:opacity-60'
  return h('section', { 'aria-label': '法源控制台', className: 'shrink-0 border-b border-ds-border px-4 py-3 text-sm' },
    h('div', { className: 'mb-2 font-medium' }, '法源控制台'),
    h('div', { className: 'flex flex-wrap items-center gap-2' },
      ...Object.entries(sourceProfiles).map(([source, name]) => h('button', {
        key: source, type: 'button', disabled: pending !== null, className: buttonStyle, onClick: () => void open(source),
      }, name)),
      pending && h('button', { type: 'button', className: buttonStyle, onClick: () => opening.current?.abort() }, '取消打开')),
    h('label', { className: 'mt-2 inline-flex items-center gap-2' },
      h('input', { type: 'checkbox', checked: state?.enabled === true, disabled: !state || saving, onChange: () => void sourceConsole.toggle() }),
      '北大法宝每日自动领取积分（法律法规页打开期间）'),
    h('p', { role: 'status', className: 'mt-1 text-ds-muted' },
      openError ? '控制台打开失败，请重试' : sourceStatus[status] ?? (state?.enabled && state.lastClaimDate ? '上次确认领取 ' + state.lastClaimDate : '')))
}

function SourceConsolePage(props) {
  const sourceConsole = React.useMemo(createSourceConsole, [])
  React.useEffect(() => sourceConsole.mount(), [sourceConsole])
  return h('div', { className: 'flex h-full min-h-0 flex-col overflow-auto' },
    h(SourceConsoleToolbar, { sourceConsole }), h(DeliveryLookup, { lawApi: props.lawApi }), h(LawLibraryView, props))
}

const button = 'rounded-md border border-ds-border px-2 py-1 disabled:opacity-60'
const field = 'rounded-md border border-ds-border bg-ds-surface px-2 py-1'
async function auditRequest(path, body) {
  const response = await runtimeRequest('/v1/dsh/plugin-api/api/juscite-' + path,
    body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
  const value = JSON.parse(response.body || '{}')
  if (!response.ok) throw new Error(value.message || value.error || '请求失败')
  return value
}

const legalCaseBriefRequest = (path, body) => auditRequest('legal/' + path, body)

function CitationAuditPanel() {
  const [documents, setDocuments] = React.useState([])
  const [capabilities, setCapabilities] = React.useState({})
  const [documentId, setDocumentId] = React.useState('')
  const [revision, setRevision] = React.useState('')
  const [mode, setMode] = React.useState('score')
  const [sourceRefs, setSourceRefs] = React.useState('')
  const [model, setModel] = React.useState('')
  const [budget, setBudget] = React.useState(12)
  const [scoreConsent, setScoreConsent] = React.useState(false)
  const [report, setReport] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  React.useEffect(() => {
    let active = true
    Promise.all([auditRequest('docs/documents?limit=100'), auditRequest('legal/citation-audits/capabilities')])
      .then(([value, available]) => { if (active) { setDocuments(value.documents); setCapabilities(available) } })
      .catch(error => { if (active) setError(error.message) })
    return () => { active = false }
  }, [])
  React.useEffect(() => {
    if (report?.status !== 'running') return
    let active = true
    const timer = setTimeout(() => {
      auditRequest('legal/citation-audits/status?' + new URLSearchParams({ runId: report.id }))
        .then(value => { if (active) setReport(value) })
        .catch(error => { if (active) setError(error.message) })
    }, 800)
    return () => { active = false; clearTimeout(timer) }
  }, [report])
  const command = async (name, body) => {
    setBusy(true)
    setError('')
    try { setReport(await auditRequest('legal/citation-audits/' + name, body)) }
    catch (error) { setError(error.message) }
    finally { setBusy(false) }
  }
  const counts = report?.objective.counts
  return h('section', { className: 'space-y-3 p-4', 'aria-label': '法律核稿', 'data-citation-audit': true },
    h('h1', { className: 'text-lg font-semibold' }, '法律核稿'),
    h('form', { className: 'flex flex-wrap items-end gap-3', onSubmit: event => {
      event.preventDefault()
      void command('start', { documentId, revision: Number(revision), mode, model, scoreConsent, budget: Number(budget),
        sourceRefs: sourceRefs.split(',').map(value => value.trim()).filter(Boolean) })
    } },
    h('label', null, '文稿 ', h('select', { required: true, className: field, value: documentId, onChange: event => {
      const id = event.target.value
      setDocumentId(id)
      setRevision(documents.find(item => item.id === id)?.revision ?? '')
      setScoreConsent(false)
    } }, h('option', { value: '' }, '选择文稿'), ...documents.map(item => h('option', { key: item.id, value: item.id }, item.title)))),
    h('label', null, '版本 ', h('input', { type: 'number', min: 1, required: true, className: field, value: revision,
      onChange: event => { setRevision(event.target.value); setScoreConsent(false) } })),
    h('label', null, '模式 ', h('select', { className: field, value: mode, onChange: event => setMode(event.target.value) },
      h('option', { value: 'score' }, '两层评分'),
      h('option', { value: 'adversarial', disabled: !capabilities.adversarial }, '深入核稿'))),
    h('label', null, '模型 ', h('input', { className: field, value: model, onChange: event => { setModel(event.target.value); setScoreConsent(false) } })),
    h('label', null, '调用预算 ', h('input', { type: 'number', min: 1, max: 12, required: true, className: field,
      value: budget, onChange: event => setBudget(event.target.value) })),
    h('label', null, '法源版本引用 ', h('input', { className: field, placeholder: '用逗号分隔', value: sourceRefs, onChange: event => setSourceRefs(event.target.value) })),
    h('label', null, h('input', { type: 'checkbox', checked: scoreConsent, onChange: event => setScoreConsent(event.target.checked) }),
      '允许将所选文稿版本提交给该评分模型'),
    h('button', { className: button, disabled: busy || report?.status === 'running' }, '开始核稿')),
    !capabilities.adversarial && h('p', { className: 'text-ds-muted' }, '深入核稿不可用（P10-W04 隔离子任务未接入）'),
    error && h('p', { role: 'alert' }, error),
    report && h('div', { className: 'space-y-3', 'aria-live': 'polite' },
      h('p', null, '报告 ', report.id, ' · 版本 ', report.revision, ' · ', ({
        running: '核稿中', completed: '核稿完成', failed: '核稿失败', cancelled: '已停止', interrupted: '运行已中断',
      })[report.status], report.limit === 'round_limit' ? ' · 已达三轮上限' : report.limit === 'budget_limit' ? ' · 调用预算耗尽' : ''),
      report.status === 'running' && h('button', { className: button, disabled: busy,
        onClick: () => void command('cancel', { runId: report.id }) }, '停止核稿'),
      h('div', { className: 'grid gap-4 md:grid-cols-2' },
        h('section', { 'aria-label': '客观核对' }, h('h2', null, '客观核对'),
          h('p', { className: report.objective.status === 'unavailable' || counts?.unverified || counts?.mismatch ? 'border-l-4 border-red-600 pl-2' : '' },
            report.objective.message || (report.objective.status === 'checked'
              ? '已实际核对 ' + counts.matched + ' · 无法核对 ' + counts.unverified + ' · 不匹配 ' + counts.mismatch : '等待核对')),
          ...report.objective.findings.map(row => h('article', { key: row.id, className: 'border-b border-ds-border py-1' },
            h('p', null, ({ matched: '已实际核对', unverified: '无法核对', mismatch: '不匹配' })[row.category], ' · ', row.reason),
            h('p', null, row.original || row.occurrence?.text, ' → ', row.observed, ' ', row.sourceLocation),
            ...[['accept', '采纳'], ['reject', '驳回']].map(([decision, label]) => h('button', { key: decision, className: button,
              disabled: busy || !capabilities.humanReviewAvailable || report.status === 'running',
              onClick: () => void command('review', { runId: report.id, findingId: row.id, decision }) }, label)))),
          report.objective.findings.length > 0 && !capabilities.humanReviewAvailable && h('p', null, '请使用文书改动卡裁定。')),
        h('section', { 'aria-label': '主观评分' }, h('h2', null, '主观评分'),
          report.subjective.message && h('p', null, report.subjective.message),
          report.subjective.recommendation && h('p', null, '平均分 ', report.subjective.average, '/5 · ', ({
            verify: '建议补充核验', revise: '建议修订', ready_for_review: '建议提交律师审阅',
          })[report.subjective.recommendation]),
          ...report.subjective.scores.map(row => h('p', { key: row.dimension }, row.dimension, ' ', row.score, '/5 · ', row.reason)),
          ...report.rounds.flatMap(round => round.results.map(row => h('p', { key: round.round + row.role },
            '第 ', round.round, ' 轮 · ', row.role, ' · ', row.error || row.suggestions?.join('；')))),
          report.bestCandidate && h('details', null, h('summary', null, '最佳候选'), h('p', { className: 'whitespace-pre-wrap' }, report.bestCandidate.candidate))))))
}

function LegalSidecarPanel() {
  const [inputs, setInputs] = React.useState([])
  const [selected, setSelected] = React.useState('')
  const [built, setBuilt] = React.useState(null)
  const [active, setActive] = React.useState(null)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const [query, setQuery] = React.useState('')
  const [asOf, setAsOf] = React.useState('')
  const [search, setSearch] = React.useState(null)
  const [plan, setPlan] = React.useState(null)
  const [segment, setSegment] = React.useState(null)
  const [verification, setVerification] = React.useState(null)
  const [integrity, setIntegrity] = React.useState(null)
  const load = () => Promise.all([auditRequest('legal/legal_sidecar/inputs'), auditRequest('legal/legal_sidecar/query')])
  React.useEffect(() => {
    let present = true
    load().then(([list, state]) => { if (present) { setInputs(list.inputs); setActive(state) } })
      .catch(error => { if (present) setError(error.message) })
    return () => { present = false }
  }, [])
  const publish = async (operation) => {
    setBusy(true)
    setError('')
    try {
      const result = await auditRequest('legal/legal_sidecar/' + operation, {
        inputId: selected, ...(operation === 'activate' ? { releaseId: built.releaseId } : {}),
      })
      setBuilt(result)
      if (operation === 'activate' && result.status === 'active') {
        setActive(await auditRequest('legal/legal_sidecar/query'))
        setSearch(null)
        setPlan(null)
        setSegment(null)
        setVerification(null)
        setIntegrity(null)
      }
    } catch (error) { setError(error.message) }
    finally { setBusy(false) }
  }
  const research = async (operation, input, receive) => {
    setBusy(true)
    setError('')
    try {
      const result = await auditRequest('legal/legal_sidecar/' + operation, { release_id: active.releaseId, ...input })
      if (!result.available) throw new Error('当前发布件不可用 · ' + result.reason)
      receive(result)
    } catch (error) { setError(error.message) }
    finally { setBusy(false) }
  }
  const request = { query: query.trim(), ...(asOf ? { as_of: asOf } : {}) }
  const runSearch = () => research('search', request, result => {
    setSearch(result)
    setPlan(result.query_plan)
    setSegment(null)
    setVerification(null)
  })
  const reviewCard = (card, uncertain) => h('article', { key: card.segment_id, className: 'border-b border-ds-border py-2' },
    h('h3', null, card.title, ' ', card.article_label ?? card.heading),
    h('p', null, uncertain ? '待核候选' : '研究证据候选', ' · ', card.temporal_classification, ' · ', card.status),
    h('p', null, card.excerpt),
    h('p', null, card.official_source, ' · ', card.receipt_id),
    h('p', null, '关联义务 ', search.obligation_coverage
      .filter(row => row.evidence_segment_ids.includes(card.segment_id)).map(row => row.obligation_id).join('、') || '无'),
    (card.extraction_review_required || card.temporal_review_required) && h('p', null,
      '需复核', card.extraction_warnings.length ? ' · ' + card.extraction_warnings.join('、') : ''),
    h('button', { className: button, disabled: busy, onClick: () => void research('get_segment',
      { release_id: card.release_id, segment_id: card.segment_id }, result => { setSegment(result); setVerification(null) }) }, '读取证据段'))
  return h('section', { className: 'space-y-3 p-4', 'aria-label': 'LegalSidecar 法源侧车', 'data-legal_sidecar-release': true },
    h('h1', { className: 'text-lg font-semibold' }, 'LegalSidecar 法源侧车'),
    h('p', null, active?.releaseId ? '当前版本 ' + active.releaseId : '尚未激活法源'),
    !active?.humanReviewAvailable && h('p', null, '人工审查身份入口未配置。当前条目的预检记录不能提升为已验证。'),
    h('label', null, '已登记法源包 ', h('select', { className: field, value: selected,
      onChange: event => { setSelected(event.target.value); setBuilt(null) } },
    h('option', { value: '' }, inputs.length ? '选择法源包' : '无已登记法源包'),
    ...inputs.map(input => h('option', { key: input, value: input }, input)))),
    h('button', { className: button, disabled: !selected || busy, onClick: () => void publish('build') }, '构建'),
    h('button', { className: button, disabled: !built?.releaseId || busy, onClick: () => void publish('activate') }, '激活该版本'),
    error && h('p', { role: 'alert' }, error),
    active?.releaseId && h('section', { 'aria-label': '固定版本证据检索', className: 'space-y-2' },
      h('form', { onSubmit: event => { event.preventDefault(); if (!busy && request.query) void runSearch() } },
        h('label', null, '检索词 ', h('input', { className: field, value: query, maxLength: 8000, onChange: event => setQuery(event.target.value) })),
        h('label', null, '查询时点 ', h('input', { className: field, type: 'date', value: asOf, onChange: event => setAsOf(event.target.value) })),
        h('button', { className: button, type: 'submit', disabled: busy || !request.query }, '检索'),
        h('button', { className: button, type: 'button', disabled: busy || !request.query,
          onClick: () => void research('query_plan', request, setPlan) }, '查看本次查询计划')),
      h('button', { className: button, disabled: busy, onClick: () => void research('verify_release', {}, setIntegrity) }, '核验发布件资产'),
      integrity && h('p', { role: 'status' }, '资产完整性已核验 · ', integrity.release_id),
      plan && h('details', null, h('summary', null, '查询计划 ', plan.plan_id),
        h('p', null, plan.query, ' · ', plan.route, plan.as_of ? ' · ' + plan.as_of : ''),
        h('ul', null, ...plan.obligations.map(row => h('li', { key: row.id }, row.id, ' · ',
          row.required ? '必需' : '可选', ' · ', row.query_cues.join('、'))))),
      search && h(React.Fragment, null,
        h('section', { 'aria-label': '证据卡' },
          ...(search.evidence.length || search.uncertain_evidence.length ? [
            ...search.evidence.map(card => reviewCard(card, false)), ...search.uncertain_evidence.map(card => reviewCard(card, true)),
          ] : [h('p', { key: 'empty' }, '此版本未找到证据候选。')])),
        h('section', { 'aria-label': '义务覆盖与缺口' },
          ...search.obligation_coverage.map(row => h('p', { key: row.obligation_id }, row.obligation_id, ' · ',
            row.required ? '必需' : '可选', ' · ', { covered: '机械覆盖', uncertain: '待核', gap: '缺口' }[row.status],
            row.evidence_segment_ids.length ? ' · ' + row.evidence_segment_ids.join('、') : '')),
          ...search.gaps.map(row => h('p', { key: row.code + (row.obligation_id ?? '') }, row.message, ' · ', row.code)),
          ...search.notices.map(notice => h('p', { key: notice }, notice)))),
      segment && h('section', { 'aria-label': '证据段和回执' },
        h('p', null, segment.title, ' · ', segment.article_label ?? segment.heading, ' · ', segment.official_source),
        segment.page_start != null && h('p', null, '页 ', segment.page_start, '–', segment.page_end ?? segment.page_start),
        segment.paragraph_start != null && h('p', null, '段 ', segment.paragraph_start, '–', segment.paragraph_end ?? segment.paragraph_start),
        h('p', { className: 'whitespace-pre-wrap' }, segment.text),
        segment.truncated && h('p', null, '已截断 · 摘要仍对应完整证据段'),
        h('p', null, '完整段 SHA-256 ', segment.segment_sha256),
        h('button', { className: button, disabled: busy, onClick: () => void research('verify_segment',
          { segment_id: segment.segment_id, receipt_id: segment.receipt_id }, setVerification) }, '核验此回执'),
        verification && h('p', { role: 'status' }, verification.valid ? '段和回执已核验' : '核验失败 · ' + verification.reason))),
    built?.status === 'partial' && h('p', { role: 'alert' }, '法源不完整 · 缺少 ', built.missing.join('、')),
    built?.releaseId && h('p', null, '所选版本 ', built.releaseId, ' · 清单 ', built.manifestSha256),
    ...((built?.changes ?? []).map(change => h('details', { key: change.path },
      h('summary', null, change.path), h('dl', null, ...Object.entries(change.after)
        .filter(([key, value]) => value !== change.before[key]).map(([key, value]) => h('div', { key },
          h('dt', null, key), h('dd', null, change.before[key] ?? '未登记', ' → ', value ?? '未登记'))))))),
    ...((active?.current ?? []).map(row => h('article', { key: row.sourceSha256 },
      h('p', null, row.sourceSha256, ' · ', row.admission === 'verified' ? '已验证' : '未验证'),
      h('p', null, row.actor || '无人工身份凭证', ' · ', row.reviewDate || '无人工审查日期', ' · ', row.basis)))),
    active?.history?.length > 0 && h('details', null, h('summary', null, '审查记录'),
      ...active.history.map((row, index) => h('p', { key: index }, row.sourceSha256, ' · ', row.actor || 'AI 预检', ' · ',
        row.reviewDate || row.recordedAt, ' · ', row.validFrom, ' 至 ', row.validTo, ' · ', row.basis))))
}

/* P12-W05（A0937）：legal-library 页头工具栏——法条检索/类案检索/文书起草
 * 三个入口按钮。点击后经现 runtimeRequest 调 skills/cases 面
 * （GET /api/juscite-cases/cases）把案件 ID 填入对应输入框展示；
 * 只填入不执行，检索/起草由用户在法律图书馆页内确认后手动发起。 */
function LegalLibraryEntries() {
  const [caseId, setCaseId] = React.useState('')
  const [notice, setNotice] = React.useState('')
  const fillFromCases = async (entry) => {
    setNotice('')
    try {
      const response = await runtimeRequest('/v1/dsh/plugin-api/api/juscite-cases/cases?limit=1', 'GET')
      const value = JSON.parse(response.body || '{}')
      if (!response.ok) throw new Error(value.message || value.error || '案件读取失败')
      const id = value?.cases?.[0]?.id ?? ''
      setCaseId(id)
      setNotice(id
        ? `${entry}：已填入案件 ID ${id}；请在对应输入确认后手动发起，不自动执行。`
        : `${entry}：暂无案件，请先在案件面建档后再来。`)
    } catch (error) {
      setNotice(`${entry}：${error.message}`)
    }
  }
  return h('section', { 'aria-label': '法律图书馆快捷入口', className: 'shrink-0 border-b border-ds-border px-4 py-2 text-sm' },
    h('div', { className: 'flex flex-wrap items-center gap-2' },
      h('span', { className: 'font-medium' }, '快捷入口'),
      ...['法条检索', '类案检索', '文书起草'].map((label) => h('button', {
        key: label, type: 'button', className: button, onClick: () => void fillFromCases(label),
      }, label)),
      h('input', { 'aria-label': '当前案件 ID', value: caseId, readOnly: true, className: field, placeholder: '点击入口填入案件 ID' })),
    notice && h('p', { role: 'status', className: 'mt-1 text-ds-muted' }, notice))
}

/* P12-W05（A0937）：legal-library 页面包装——页头快捷入口工具栏 + 既有
 * SourceConsolePage（P05-W61/P02-W50 组件零改动，原样内嵌）。 */
function LegalLibraryPage(props) {
  return h('div', { className: 'flex h-full min-h-0 flex-col overflow-auto' },
    h(LegalLibraryEntries),
    h('div', { className: 'min-h-0 flex-1' }, h(SourceConsolePage, props)))
}

function foreignLawRegion() {
  const [form,setForm]=React.useState({country:'',title:'',source:'',asOf:'',article:'',paragraph:'',claim:'',consent:false})
  const [countries,setCountries]=React.useState([]),[found,setFound]=React.useState(null),[current,setCurrent]=React.useState(null)
  const [report,setReport]=React.useState(null),[notice,setNotice]=React.useState(''),[busy,setBusy]=React.useState(false)
  const [authorized,setAuthorized]=React.useState(false),[file,setFile]=React.useState(null)
  const active=React.useRef()
  const request=async(action,body={})=>{
    const response=await runtimeRequest('/v1/dsh/plugin-api/api/juscite-legal/foreign/'+action,'POST',JSON.stringify(body))
    const value=JSON.parse(response.body)
    if (!response.ok||!value.ok) throw new Error(value.error||value.message||'读取失败')
    return value
  }
  const run=async work=>{
    setBusy(true);setNotice('')
    try {await work()} catch(error){setNotice(error.message)}
    finally {active.current=null;setBusy(false)}
  }
  const loadCountries=async()=>setCountries((await request('countries')).available)
  React.useEffect(()=>{void run(loadCountries);return()=>{if(active.current)void request('cancel',{operation:active.current}).catch(error=>setNotice(error.message))}},[])
  const reset=()=>{setFound(null);setCurrent(null);setReport(null)}
  const update=(key,value)=>{
    if (['country','article','paragraph','title','keyword','source','asOf'].includes(key)) reset()
    if (key!=='consent') {setReport(null);setForm({...form,[key]:value,consent:false})}
    else setForm({...form,consent:value})
  }
  const box={display:'grid',gap:10,padding:16,border:'1px solid var(--ds-border,#d8dfe6)',borderRadius:10}
  const grid={display:'grid',gap:12,gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))'}
  const field=(key,label,type='text')=>h('label',{style:{display:'grid',gap:4}},label,
    h('input',{type,value:form[key]||'',disabled:busy,onChange:e=>update(key,e.target.value)}))
  const button=(label,work,off=false)=>h('button',{type:'button',disabled:off||busy,onClick:()=>run(work)},label)
  const draft={caseId:form.caseId,documentId:form.documentId,revision:Number(form.revision)}
  const search=async page=>{
    setCurrent(null);setReport(null)
    const result=await request('search',{country:form.country,title:form.title,keyword:form.keyword,source:form.source,article:form.article,asOf:form.asOf,page})
    setFound(result);setNotice(result.error||'')
  }
  const open=async(law,a={})=>{
    const input={country:law.country,source:law.source,language:law.language,lawId:law.lawId,version:law.version,
      materialRevision:law.materialRevision,article:a.no||form.article,dupIndex:a.dupIndex,paragraph:form.paragraph,asOf:form.asOf}
    const result=await request('read',input)
    setCurrent(result);setReport(null);setForm({...form,consent:false});setNotice(result.error||'')
  }
  const translated=(original,translation)=>h('div',{style:grid},
    h('div',{style:{whiteSpace:'pre-wrap'}},h('strong',null,'原文'),'\n',original||'原文缺失'),
    h('div',{style:{whiteSpace:'pre-wrap'}},h('strong',null,'AI 译文 · 非权威原文'),'\n',translation||'暂无译文'))
  return h('main',{'aria-label':'域外法查明',style:{display:'grid',gap:16,padding:24,overflow:'auto',maxHeight:'100%',overflowWrap:'anywhere'}},
    h('h1',null,'域外法查明'),h('p',null,'仅列已安装的法域。检索无结果不代表法律不存在。条文可定位不代表主张获支持，效力须独立核查。'),
    h('details',{style:box},h('summary',null,'导入获准公开法源'),
      h('p',null,'选择 CALR 法规 JSON，按同来源、法域、法规、版本及语种刷新。请勿导入案件或私人材料。'),
      h('input',{type:'file',accept:'.json',disabled:busy,onChange:e=>{setFile(e.target.files[0]);setAuthorized(false)}}),
      h('label',null,h('input',{type:'checkbox',checked:authorized,onChange:e=>setAuthorized(e.target.checked)}),'确认已获授权并仅含公开法规'),
      button('导入索引',async()=>{
        const data=JSON.parse(await file.text())
        const result=await request('import',{publicAuthorized:true,laws:Array.isArray(data)?data:data.laws||[data]})
        reset();await loadCountries();setNotice('已导入 '+result.receipts.length+' 部法规');setAuthorized(false)
      },!file||!authorized)),
    h('section',{style:box},h('div',{style:grid},
      h('label',null,'法域 ',h('select',{value:form.country,disabled:busy,onChange:e=>update('country',e.target.value)},
        h('option',{value:''},'明确选择法域'),countries.map(c=>h('option',{key:c.country,value:c.country},c.name+' · '+c.country)))),
      h('label',null,'法源 ',h('select',{value:form.source,disabled:busy,onChange:e=>update('source',e.target.value)},
        h('option',{value:''},'已安装'),...['CALR','public','BARLC'].map(name=>h('option',{value:name,key:name},name)))),
      field('title','法规名称'),field('keyword','原文检索词'),field('article','条号'),field('paragraph','款号'),field('asOf','核验时点','date')),
      button('查询法源',()=>search(1),!form.country&&form.source!=='BARLC'),
      found?.items?.map(l=>h('article',{key:l.materialId,style:box},
        h('strong',null,[l.country,l.title,l.version,l.language,l.source,l.near?'近似标题，须确认':''].join(' · ')),
        h('div',null,[l.lawId,l.coverage,l.error,...l.gaps].filter(Boolean).join(' · ')),
        h('div',{style:{display:'flex',gap:6,flexWrap:'wrap'}},l.articles.length?l.articles.map(a=>h('span',{key:a.no+'-'+a.dupIndex},
          button('确认并读 '+a.noLabel+' #'+a.dupIndex,()=>open(l,a)))):button('查看覆盖情况',()=>open(l))))),
      found?.total>10&&h('div',null,button('上一页',()=>search(found.page-1),found.page===1),' '+found.page+' / '+Math.ceil(found.total/10)+' ',
        button('下一页',()=>search(found.page+1),found.page*10>=found.total))),
    notice&&h('p',{role:'status'},notice),
    current&&h('section',{style:box},h('h2',null,current.citation||current.title||current.error),
      h('div',null,[current.sourceUrl,current.coverage,current.effectiveDate,current.asOf,...(current.gaps||[])].filter(Boolean).join(' · ')),
      translated(current.original,current.translation),
      [current.before,current.after].map((a,i)=>a&&h('details',{key:i},h('summary',null,(i?'下一条 ':'上一条 ')+a.noLabel),translated(a.original,a.translation)))),
    h('section',{style:box},h('h2',null,'核验主张与回查底稿'),
      h('div',{style:grid},field('caseId','案件 ID'),field('documentId','底稿 ID'),field('revision','底稿版本','number'),field('model','模型 ID')),
      h('textarea',{'aria-label':'底稿原句',placeholder:'粘贴底稿原句，按分号或换行拆分要件',value:form.claim,disabled:busy,onChange:e=>update('claim',e.target.value)}),
      h('label',null,h('input',{type:'checkbox',disabled:busy,checked:form.consent,onChange:e=>update('consent',e.target.checked)}),'同意本次将主张和所选条文原文经审查发给模型。不勾选仅本地回查。'),
      button('按指定版本核验',async()=>{
        const operation=crypto.randomUUID();active.current=operation
        const {country,lawId,language,version,materialRevision,no,dupIndex,source,paragraph,asOf}=current
        const result=await request('verify',{...draft,operation,articleRef:{country,lawId,language,version,materialRevision,no,dupIndex,source,paragraph,asOf},claim:form.claim,model:form.model,consent:form.consent})
        setReport(result);setNotice(result.error||'');setForm({...form,consent:false,reportId:result.id||''})
      },!current?.anchor||!form.claim),
      busy&&h('button',{type:'button',onClick:()=>{if(active.current)void request('cancel',{operation:active.current}).catch(e=>setNotice(e.message))}},'取消核验'),
      field('reportId','报告编号'),button('回定位报告原文',async()=>{
        const value=await request('report',{...draft,id:form.reportId})
        setReport(value.saved);setCurrent(value.article);setNotice(value.article.error||'')
      },!form.reportId)),
    report?.id&&h('section',{style:box},h('h2',null,report.opinion),h('p',null,report.id+' · '+report.checkedAt+' · '+report.status),
      h('p',null,report.issues.join(' · ')),report.judgments.map(item=>h('article',{key:item.index},h('b',null,item.element+' · '+item.decision),
        item.votes.map(v=>h('p',{key:v.round},v.decision+' '+v.quote)))),
      h('details',null,h('summary',null,'核验轨迹'),h('pre',{style:{whiteSpace:'pre-wrap'}},JSON.stringify({trace:report.trace,votes:report.votes},null,2)))))
}

const plugin = {
  name: 'juscite-legal-client',
  inject: ['slots'],
  apply(ctx) {
    const lawApi = createLawApi(runtimeRequest)
    ctx.slots.register({name:'sidebar.pages',key:'legal-foreign',id:'legal-foreign',scope:'application',category:'knowledge',label:'域外法',order:32},()=>h(foreignLawRegion))
    ctx.slots.register({ name: 'sidebar.pages', key: 'legal-library', id: 'legal-library', scope: 'application', category: 'knowledge', label: '法律法规', order: 25 }, props => h(LegalLibraryPage, { ...props, lawApi }))
    ctx.slots.register({ name: 'sidebar.pages', key: 'legal-research', id: 'legal-research', scope: 'application', category: 'knowledge', label: '法规核验', order: 26 }, props => h(ResearchLibraryView, { ...props, lawApi }))
    ctx.slots.register({ name: 'sidebar.pages', key: 'legal-case-map', id: 'legal-case-map', scope: 'application', category: 'knowledge', label: '案例地图', order: 27 }, props => h(CaseMapHub, { ...props, lawApi }))
    ctx.slots.register({ name: 'sidebar.pages', key: 'legal-case-comparison', id: 'legal-case-comparison', scope: 'application', category: 'knowledge', label: '比较矩阵', order: 28 }, props => h(CaseComparisonRegion, { ...props, lawApi }))
    ctx.slots.register({ name: 'sidebar.pages', key: 'legal-audit', id: 'legal-audit', scope: 'application', category: 'knowledge', label: '法律核稿', order: 29 }, () => h(CitationAuditPanel))
    ctx.slots.register({ name: 'sidebar.pages', key: 'legal-brief', id: 'legal-brief', scope: 'application', category: 'knowledge', label: '案例简报', order: 31 }, () => h(CaseBriefCard, { request: legalCaseBriefRequest }))
    ctx.slots.register({ name: 'sidebar.pages', key: 'legal-legal_sidecar', id: 'legal-legal_sidecar', scope: 'application', category: 'knowledge', label: 'LegalSidecar 法源', order: 30 }, () => h(LegalSidecarPanel))
    ctx.slots.register({ name:'sidebar.pages', key:'legal-authorities', id:'legal-authorities', scope:'application', category:'knowledge', label:'权威引文', order:34 }, props => h(AuthorityPage, { ...props, runtimeRequest }))
    ctx.slots.register({ name: 'sidebar.pages', key: 'case-patent', id: 'case-patent', scope: 'application', category: 'cases', order: 45, label: '专利工作台' }, props => h(PatentPage, { navigationTarget: props?.navigationTarget, onNavigateApplication: props?.onNavigateApplication }))
    registerCalcSlots(ctx)
  },
}


export default plugin
