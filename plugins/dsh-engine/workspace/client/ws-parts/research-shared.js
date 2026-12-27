import { h, useState, useEffect, useRef, useCallback, apiRequest, WS_ROOT } from './api.js'
import { improveApplyDecision } from '../improve-shared.js'

export const researchPrefix = WS_ROOT + '/research/'
export const statusLabels = {
  running: '研究进行中', succeeded: '已完成核验', partial: '部分完成（有未核缺口）',
  draft: '草稿（未完成核验）', failed: '失败', cancelled: '已停止', stopping: '正在停止',
}
export const readinessTitles = {
  not_installed: '未安装案例 MCP', disabled: '案例 MCP 已停用', missing_key: '案例 MCP 未配置凭据',
  case_service_disabled: '未启用案例检索服务', health_unavailable: '暂时无法确认连接状态',
  needs_auth: '凭据无效或已过期（401）', connection_failed: '连接失败', connecting: '连接中',
  readiness_unavailable: '就绪门暂不可达', no_results: '已连接但本轮无结果',
}
export const css = `.juscite-research{max-width:1200px;margin:auto;padding:24px;color:var(--ds-text);font:inherit}.juscite-research h1{font-size:24px;margin:6px 0}.juscite-research h2{font-size:16px;margin:10px 0}.juscite-research p,.juscite-research li{font-size:13px;line-height:1.7}.juscite-research button,.juscite-research input,.juscite-research select,.juscite-research textarea{font:inherit;font-size:13px;background:var(--ds-surface-card);color:inherit;border:1px solid var(--ds-border);border-radius:5px;padding:8px 11px}.juscite-research button{cursor:pointer}.juscite-research button:disabled{opacity:.45;cursor:default}.juscite-research label{display:flex;flex-direction:column;gap:6px;font-size:12px}.juscite-research .jr-check{flex-direction:row;align-items:center;gap:8px}.juscite-research .jr-check input{width:15px;height:15px}.juscite-research .jr-panel{padding:18px;border:1px solid var(--ds-border);border-radius:7px;margin:14px 0}.juscite-research .jr-scope{display:flex;gap:18px;flex-wrap:wrap;align-items:center;margin:10px 0}.juscite-research .jr-error{color:var(--ds-danger)}.juscite-research .jr-muted{color:var(--ds-text-muted)}.juscite-research pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px;background:var(--ds-surface-subtle);padding:12px;border-radius:6px;max-height:420px;overflow:auto}.juscite-research .jr-gaps{padding-left:18px}.juscite-research .jr-gaps li{margin:4px 0}.juscite-research :focus-visible{outline:2px solid var(--ds-text);outline-offset:3px}`

export function researchApi(action, body) {
  return apiRequest(researchPrefix + action, body, value =>
    value.code === 'record_changed' ? '研究记录已被另一窗口更新（record_changed），请刷新后合并两稿。' : '法规深研操作未完成',
  )
}

export function subscribeDraft(bridge, stream, update) {
  let sinceSeq = stream.seq ?? 0, text = stream.seq ? stream.text || '' : '', itemId = stream.itemId
  let streamId, timer, closed = false
  const open = () => {
    streamId = crypto.randomUUID()
    const id = streamId
    bridge.startSse(stream.threadId, sinceSeq, id).catch(() => retry({ streamId: id }))
  }
  const retry = event => {
    if (closed || event.streamId !== streamId) return
    void bridge.stopSse(streamId); streamId = null; timer = setTimeout(open, 750)
  }
  const off = bridge.onSseEvent(event => {
    if (closed || !streamId || event.streamId !== streamId) return
    for (const e of Array.isArray(event.data) ? event.data : [event.data]) {
      if (!e || !Number.isSafeInteger(e.seq) || e.seq <= sinceSeq || e.turnId !== stream.turnId || (e.threadId && e.threadId !== stream.threadId)) continue
      sinceSeq = e.seq
      const item = e.item ?? e.data?.item
      if (e.kind !== 'assistant_text_delta' || typeof item?.text !== 'string') continue
      const nextId = item.id ?? e.itemId
      if (itemId !== nextId) text = ''
      itemId = nextId; text += item.text
      update({ text, seq: sinceSeq, itemId })
    }
  })
  const end = bridge.onSseEnd(retry), error = bridge.onSseError(retry)
  open()
  return () => { closed = true; clearTimeout(timer); off(); end(); error(); if (streamId) void bridge.stopSse(streamId) }
}

export function ProvisionalStream({ stream }) {
  const [live, setLive] = useState(stream)
  useEffect(() => {
    if (stream.status === 'provisional' && stream.threadId && stream.turnId && window.dsGui?.startSse) {
      return subscribeDraft(window.dsGui, stream, setLive)
    }
  }, [stream.threadId, stream.turnId, stream.status])
  const draft = stream.status === 'provisional' && live.seq > (stream.seq ?? 0) ? live.text : stream.text || live.text
  if (stream.status === 'validated') return h('p', { role: 'status' }, '已通过原文核验 · 法律适用待核')
  return h('aside', { 'data-stream': stream.status, style: { borderLeft: '3px solid #bf832d', paddingLeft: 12 } },
    h('strong', null, stream.status === 'provisional' ? '流式草稿 · 未核验' : '已撤回发布 · ' + (stream.reason || '引文未通过')),
    stream.status === 'provisional'
      ? h('pre', { style: { whiteSpace: 'pre-wrap' } }, draft)
      : h('textarea', { 'aria-label': '可编辑的撤回草稿', rows: 6, defaultValue: draft, style: { width: '100%' } }))
}

export function LawReviewPanel({ run, setRun, setError }) {
  const [docs, setDocs] = useState([]), [ids, setIds] = useState([])
  const review = run.review
  async function start(documentIds) {
    try {
      const { run: next } = await researchApi('run', { mode: 'multi-expert', runId: run.id, documentIds })
      if (next.available) setDocs(next.available)
      else setRun(next)
    } catch (error) { setError(error.message) }
  }
  if (!run.caseId || !run.rrId || run.scope?.caseMaterials === false) return null
  return h('section', null, h('h3', null, '多专家审阅'),
    h('p', null, '受限模式 · 尚未启用严格跨案记忆隔离，敏感材料请勿启动。规则启发待核，候选待人工采纳。'),
    h('button', { disabled: review?.status === 'running', onClick: () => start([]) }, '选择本案材料'),
    docs.map(d => h('label', { key: d.id }, h('input', { type: 'checkbox', checked: ids.includes(d.id), onChange: e => setIds(e.target.checked ? [...ids, d.id] : ids.filter(id => id !== d.id)) }), d.title + ' v' + d.revision)),
    !!ids.length && h('button', { disabled: review?.status === 'running', onClick: () => start(ids) }, '启动多阶段审阅 / 重试未完成节点'),
    review && h('div', null, h('p', null, review.status + ' ' + (review.error || '')),
      Object.entries(review.steps).map(([key, s]) => h('details', { key }, h('summary', null, key + ' · ' + s.status + ' ' + (s.error || '')),
        h('pre', { style: { whiteSpace: 'pre-wrap' } }, JSON.stringify(s.output, null, 2)))),
      h('h4', null, '审阅附录 · 冻结原页'),
      review.contexts.map((p, i) => h('details', { key: i }, h('summary', null, '资料' + (i + 1) + ' · ' + p.name + ' v' + p.revision + ' 第' + p.page_no + '页'), h('pre', { style: { whiteSpace: 'pre-wrap' } }, p.quote)))))
}

export function researchDeliverySummary(run) {
  const card = run?.deliveryCard ?? run?.factSearch?.card ?? run?.card ?? null
  const jobId = card?.jobId ?? run?.jobId ?? null
  if (!card && !jobId) return null
  const ids = Array.isArray(card?.ids) ? card.ids : []
  const stored = Number.isFinite(Number(card?.stored)) ? Number(card.stored) : (Number.isFinite(Number(card?.total)) ? Number(card.total) : ids.length)
  const candidates = Number.isFinite(Number(card?.candidates)) ? Number(card.candidates) : null
  const topN = Number.isFinite(Number(card?.topN)) ? Number(card.topN) : (Array.isArray(card?.topNIds) ? card.topNIds.length : null)
  const missing = Array.isArray(card?.missing) ? card.missing : []
  const bodyMissing = Array.isArray(card?.bodyMissing) ? card.bodyMissing : []
  const unverifiedEffectivity = Array.isArray(card?.unverifiedEffectivity) ? card.unverifiedEffectivity : []
  const pageSize = Number.isFinite(Number(card?.pageSize)) && Number(card.pageSize) >= 1 ? Number(card.pageSize) : Math.max(1, ids.length)
  const pages = Array.isArray(card?.pages) && card.pages.length
    ? card.pages.map((page, index) => ({ page: Number(page.page ?? index + 1), ids: Array.isArray(page.ids) ? page.ids : ids.slice(index * pageSize, (index + 1) * pageSize) }))
    : ids.length ? Array.from({ length: Math.ceil(ids.length / pageSize) }, (_, index) => ({ page: index + 1, ids: ids.slice(index * pageSize, (index + 1) * pageSize) })) : []
  return {
    jobId, stored, candidates, topN, missing, bodyMissing, unverifiedEffectivity,
    truncated: card?.truncated === true, pageSize, pages,
    text: '交付卡片：已存 ' + stored + ' 条' + (candidates !== null ? '（候选 ' + candidates + ' 条）' : '')
      + (topN !== null ? ' · 正文介绍 ' + topN + ' 条' : '') + (card?.truncated === true ? ' · 已截断' : ' · 未截断')
      + ' · 缺正文 ' + bodyMissing.length + ' · 未核效力 ' + unverifiedEffectivity.length
      + ' · 分页 ' + pages.length + ' 页（jobId ' + (jobId ?? '无') + '）',
  }
}

export function DeliveryCardPanel({ run }) {
  const summary = researchDeliverySummary(run)
  const [pageIndex, setPageIndex] = useState(0)
  if (!summary) return null
  const page = summary.pages[Math.min(pageIndex, Math.max(0, summary.pages.length - 1))] ?? { page: 1, ids: [] }
  const bad = new Set([...summary.bodyMissing, ...summary.unverifiedEffectivity])
  return h('section', { className: 'jr-panel', 'data-delivery-card': '', 'data-job-id': summary.jobId ?? '' },
    h('h2', null, '交付卡片（按 jobId 分页）'),
    h('p', { role: 'status' }, summary.text),
    summary.pages.length > 1 && h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
      summary.pages.map((row, index) => h('button', {
        type: 'button', key: row.page, 'data-card-page': row.page,
        disabled: index === Math.min(pageIndex, summary.pages.length - 1),
        onClick: () => setPageIndex(index),
      }, '第 ' + row.page + ' 页（' + row.ids.length + ' 条）'))),
    h('p', { className: 'jr-muted' }, '第 ' + page.page + ' 页 · 本页 ' + page.ids.length + ' 条 · 缺正文 ' + summary.bodyMissing.length + ' 条 · 未核效力 ' + summary.unverifiedEffectivity.length + ' 条'),
    h('ul', { className: 'jr-gaps' }, page.ids.map(id => h('li', { key: id, 'data-card-id': id },
      id,
      summary.missing.includes(id) && h('strong', null, ' · missing（未落库）'),
      summary.bodyMissing.includes(id) && h('span', null, ' · 缺正文'),
      summary.unverifiedEffectivity.includes(id) && h('span', null, ' · 未核效力'),
      !bad.has(id) && h('span', null, ' · 已存')))))
}

const improveApi = body => apiRequest(WS_ROOT + '/improve-prompt', body, '提示改写未完成')

export function useImprovePrompt(surface) {
  const [improveState, setImproveState] = useState('idle')
  const [improveResult, setImproveResult] = useState(null)
  const [improveError, setImproveError] = useState('')
  const inflightSeq = useRef(0), inflightRequest = useRef('')
  const improve = useCallback(async prompt => {
    const snapshot = String(prompt ?? '')
    if (snapshot.trim() === '') { setImproveError('先填提示再改写'); setImproveState('error'); return null }
    const seq = ++inflightSeq.current
    const requestId = 'improve-' + seq + '-' + Date.now()
    inflightRequest.current = requestId
    setImproveState('loading'); setImproveError(''); setImproveResult(null)
    try {
      const value = await improveApi({ surface, prompt: snapshot, requestId })
      inflightRequest.current = ''
      if (seq !== inflightSeq.current) return null
      setImproveResult(value); setImproveState(value.changed ? 'preview' : 'nochange')
      return value
    } catch (failure) {
      inflightRequest.current = ''
      if (seq !== inflightSeq.current) return null
      setImproveError(failure.message); setImproveState('error')
      return null
    }
  }, [surface])
  const cancelImprove = useCallback(async () => {
    const requestId = inflightRequest.current
    if (!requestId) return
    inflightSeq.current += 1; inflightRequest.current = ''
    setImproveState('idle'); setImproveResult(null)
    try { await improveApi({ cancelRequestId: requestId }) } catch { /* ignore cancel error */ }
  }, [])
  return { improveState, improveResult, improveError, improve, cancelImprove, improveApplyDecision }
}

const normalizeResearchJob = (run = {}) => ({
  id: run.id ?? '', status: run.status ?? '', rrId: run.rrId ?? '', reportDocId: run.reportDocId ?? '',
  done: run.status === 'succeeded', partial: run.status === 'partial', error: run.error ?? '',
  quality: run.quality ?? null,
})

export const researchJobClient = {
  async start(input = {}) { return normalizeResearchJob((await researchApi('run', input)).run) },
  async status(runId) { return normalizeResearchJob((await researchApi('run?id=' + encodeURIComponent(runId))).run) },
  async stop(runId) { return researchApi('stop', { runId }) },
  async resume(runId) { return normalizeResearchJob((await researchApi('run', { resumeRunId: runId })).run) },
}
