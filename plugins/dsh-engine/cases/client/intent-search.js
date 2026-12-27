/**
 * P13-W21 案件页快捷搜索面板与意图建议条（独立实现，手工 intentH() 组件，不引 Next router）。
 *
 * - QuickSearchPanel：案件页 Ctrl+K 或搜索按钮打开浮层；输入 ≥1 字符并行查
 *   /workbench/cases?q=..&limit=30 与 /cases/search?q=..&limit=30，两源独立展示总数/
 *   失败原因，合并行键盘 ↑/↓/Enter/Esc（Esc 还原打开前焦点）；点击行走现有 open(id)。
 * - IntentSuggestBar：输入框旁「识别任务类型」按钮显式调用 /intent/route（带用户填写
 *   的具体模型 ID）；命中 local 已注册页面才给出建议按钮，仅建议不自动执行；financial
 *   点击时先 recheck 再导航；Esc 取消在途识别。
 */
import React from 'react'

const intentH = React.createElement
export const QUICK_SEARCH_LIMIT = 30
export const ENTRY_NAVIGATION = Object.freeze({
  'case-nonlit': Object.freeze({ page: 'case-nonlit', label: '非诉与顾问' }),
  'docs': Object.freeze({ page: 'docs-writing', label: '文书起草' }),
  'knowledge-approved': Object.freeze({ page: 'juscite-knowledge', label: '知识库' }),
  'case-financial-rows': Object.freeze({ page: 'bank-import', label: '流水导入/查询' }),
})
const controlStyle = {
  font: 'inherit', color: 'var(--ds-text, #111)', background: 'var(--ds-panel, #fff)',
  border: '1px solid var(--ds-border, #ccc)', borderRadius: 6, padding: '7px 10px', minHeight: 34,
}

/** 键盘循环索引（纯函数）：total<=0 返回 -1；从 -1 向下到首/末行。 */
export function nextSearchIndex(current, delta, total) {
  if (!Number.isInteger(total) || total <= 0) return -1
  if (!Number.isInteger(current) || current < 0 || current >= total) return delta > 0 ? 0 : total - 1
  return (current + delta + total) % total
}

/** 单源计数文案（如实显示 total 与每页上限 30）。 */
export function formatSourceCount(total, limit = QUICK_SEARCH_LIMIT) {
  const count = Number.isFinite(Number(total)) && Number(total) >= 0 ? Math.floor(Number(total)) : 0
  return `共 ${count} 条（显示前 ${limit}）`
}

/** 行文案：标题 · 案号 · 当事人 · 承办。 */
export function quickSearchRowLabel(row) {
  const r = row || {}
  return [r.title || '未命名案件', r.caseNo || r.case_no || '无案号', r.party || '未填当事人', r.owner || '未指定承办'].join(' · ')
}

const emptySources = () => ({
  workbench: { rows: [], total: 0, loading: false, error: '' },
  search: { rows: [], total: 0, loading: false, error: '' },
})

function handleQuickSearchKey(event, flatRows, activeIndex, setActiveIndex, chooseRow, closeWithRestore) {
  if (!event || typeof event.key !== 'string') return
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    if (flatRows.length === 0) return
    setActiveIndex((cur) => nextSearchIndex(cur, event.key === 'ArrowDown' ? 1 : -1, flatRows.length))
  } else if (event.key === 'Enter' && activeIndex >= 0 && flatRows[activeIndex]) {
    event.preventDefault(); chooseRow(flatRows[activeIndex])
  } else if (event.key === 'Escape') {
    event.preventDefault(); event.stopPropagation?.(); closeWithRestore()
  }
}

function SearchSourceSection({ sourceKey, label, state, flatRows, activeIndex, onChoose, onHover }) {
  return intentH('section', { key: sourceKey, 'data-search-source': sourceKey, style: { marginTop: 10 } },
    intentH('h3', { style: { margin: '0 0 4px', fontSize: 14 } }, label),
    state.error
      ? intentH('p', { role: 'alert', 'data-search-source-error': sourceKey, style: { color: 'var(--ds-danger, #b00)' } }, '失败原因：' + state.error)
      : intentH(React.Fragment, null,
        intentH('p', { 'data-search-source-count': sourceKey, style: { margin: '0 0 4px', color: 'var(--ds-text-muted, #555)' } }, formatSourceCount(state.total)),
        state.total > QUICK_SEARCH_LIMIT && intentH('p', { 'data-search-more-hint': sourceKey }, '结果超过30条，请输入更具体关键词'),
        state.rows.length === 0
          ? (!state.loading && intentH('p', { 'data-search-source-empty': sourceKey }, '无匹配结果'))
          : intentH('ul', { style: { listStyle: 'none', padding: 0, margin: 0 } }, state.rows.map((row) => {
            const globalIndex = flatRows.findIndex((item) => item.source === sourceKey && item.row === row)
            const active = globalIndex >= 0 && globalIndex === activeIndex
            return intentH('li', { key: sourceKey + ':' + (row.id || row.title || globalIndex) },
              intentH('button', {
                type: 'button', 'data-search-row': sourceKey + ':' + (row.id || ''), 'data-search-row-source': sourceKey,
                'data-case-id': row.id || '', 'data-active': active ? 'true' : 'false',
                onClick: () => onChoose({ source: sourceKey, row }), onMouseEnter: () => onHover(globalIndex),
                style: { ...controlStyle, width: '100%', textAlign: 'left', marginBottom: 4, fontWeight: active ? 700 : 400 },
              }, quickSearchRowLabel(row)))
          }))))
}

function useQuickSearch({ open, onClose, api, onOpen }) {
  const [text, setText] = React.useState('')
  const [sources, setSources] = React.useState(emptySources)
  const [activeIndex, setActiveIndex] = React.useState(-1)
  const seqRef = React.useRef(0), inputRef = React.useRef(null), openerRef = React.useRef(null), wasOpenRef = React.useRef(false)
  const flatRows = [
    ...sources.workbench.rows.map((row) => ({ source: 'workbench', row })),
    ...sources.search.rows.map((row) => ({ source: 'search', row })),
  ]
  React.useEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true
      openerRef.current = typeof document !== 'undefined' ? document.activeElement : null
      try { inputRef.current?.focus?.() } catch { /* focus best-effort */ }
      return
    }
    if (!open && wasOpenRef.current) {
      wasOpenRef.current = false; seqRef.current += 1
      setText(''); setSources(emptySources()); setActiveIndex(-1)
    }
  }, [open])
  const closeWithRestore = () => {
    const target = openerRef.current; openerRef.current = null
    try { target?.focus?.() } catch { /* focus best-effort */ }
    onClose?.()
  }
  const loadSource = (key, path, seq) => {
    Promise.resolve().then(() => api(path)).then((result) => {
      if (seqRef.current !== seq) return
      const rows = Array.isArray(result?.cases) ? result.cases.slice(0, QUICK_SEARCH_LIMIT) : []
      const total = typeof result?.total === 'number' ? result.total : rows.length
      setSources((prev) => ({ ...prev, [key]: { rows, total, loading: false, error: '' } }))
    }).catch((error) => {
      if (seqRef.current !== seq) return
      setSources((prev) => ({ ...prev, [key]: { rows: [], total: 0, loading: false, error: error?.message || String(error || '检索失败') } }))
    })
  }
  const search = (value) => {
    const query = String(value ?? ''), trimmed = query.trim()
    setText(query); setActiveIndex(-1)
    if (trimmed.length < 1) { seqRef.current += 1; setSources(emptySources()); return }
    const seq = ++seqRef.current, q = encodeURIComponent(trimmed)
    setSources((prev) => ({ workbench: { ...prev.workbench, loading: true, error: '' }, search: { ...prev.search, loading: true, error: '' } }))
    loadSource('workbench', '/workbench/cases?q=' + q + '&limit=' + QUICK_SEARCH_LIMIT, seq)
    loadSource('search', '/cases/search?q=' + q + '&limit=' + QUICK_SEARCH_LIMIT, seq)
  }
  const chooseRow = (item) => {
    if (!item?.row?.id) return
    try { onOpen?.(item.row.id) } catch { /* open 错误由上层处理 */ }
    onClose?.()
  }
  return { text, sources, flatRows, activeIndex, setActiveIndex, inputRef, search, chooseRow, closeWithRestore }
}

export function QuickSearchPanel({ open = false, onClose, api, onOpen } = {}) {
  const s = useQuickSearch({ open, onClose, api, onOpen })
  if (!open) return null
  return intentH('div', {
    'data-quick-search-overlay': true, role: 'dialog', 'aria-label': '案件快捷搜索',
    onKeyDown: (e) => handleQuickSearchKey(e, s.flatRows, s.activeIndex, s.setActiveIndex, s.chooseRow, s.closeWithRestore),
    style: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.25)', zIndex: 1000, padding: 32 },
  }, intentH('div', {
    'data-quick-search-panel': true,
    style: { maxWidth: 760, margin: '0 auto', maxHeight: '80vh', overflow: 'auto', background: 'var(--ds-panel, #fff)', padding: 16, borderRadius: 8, color: 'var(--ds-text, #111)' },
  }, intentH('input', {
    ref: s.inputRef, 'aria-label': '快捷搜索案件', 'data-quick-search-input': true,
    placeholder: '输入案号、承办人或标题关键词（Esc 关闭）', value: s.text,
    onChange: (e) => s.search(e.target.value), style: { ...controlStyle, width: '100%' },
  }),
    intentH(SearchSourceSection, { sourceKey: 'workbench', label: '案件列表', state: s.sources.workbench, flatRows: s.flatRows, activeIndex: s.activeIndex, onChoose: s.chooseRow, onHover: s.setActiveIndex }),
    intentH(SearchSourceSection, { sourceKey: 'search', label: '案件检索', state: s.sources.search, flatRows: s.flatRows, activeIndex: s.activeIndex, onChoose: s.chooseRow, onHover: s.setActiveIndex })))
}

const suggestionInfo = (result, hasPage) => {
  if (!result) return null
  const entry = result.entry || result.capability?.entry || null
  if (result.mode === 'routed' && entry) {
    const target = ENTRY_NAVIGATION[entry]
    if (!target) return { kind: 'note', text: result.note || result.reason || '保持自由对话' }
    if (!(typeof hasPage === 'function' ? hasPage : () => true)(target.page)) {
      return { kind: 'note', text: `对应入口未启用（${target.page}），保持自由对话` }
    }
    return { kind: 'button', entry, page: target.page, label: target.label, note: result.note || '', needsRecheck: entry === 'case-financial-rows' }
  }
  const reason = result.reason || result.note || ''
  return { kind: 'note', text: reason.includes('保持自由对话') ? reason : `${reason || '保持自由对话'}，保持自由对话` }
}

const summaryOf = (result) => {
  if (!result) return ''
  const scope = Array.isArray(result.contextScope) && result.contextScope.length ? result.contextScope.join('、') : '无'
  return [`任务类型：${result.taskType || ''}`, `置信度：${result.confidence ?? ''}`, `上下文范围：${scope}`].join(' · ')
}

function IntentResultView({ result, notice, info, rechecking, openSuggestion }) {
  return intentH('div', {
    'data-intent-result': result ? (result.mode || 'done') : 'none', 'data-intent-mode': result?.mode || '',
    'data-intent-task-type': result?.taskType || '',
    'data-intent-confidence': result?.confidence !== undefined && result?.confidence !== null ? String(result.confidence) : '',
    style: { flexBasis: '100%' },
  },
    notice && intentH('p', { role: 'status', 'data-intent-notice': true }, notice),
    result && intentH(React.Fragment, null,
      intentH('p', { 'data-intent-summary': true }, summaryOf(result)),
      result.advice?.note && intentH('p', { 'data-intent-advice': true, style: { color: 'var(--ds-text-muted, #555)' } }, result.advice.note),
      info?.kind === 'button'
        ? intentH('div', null,
          intentH('button', {
            type: 'button', 'data-intent-suggestion': info.entry, disabled: rechecking,
            onClick: () => openSuggestion(info), style: { ...controlStyle, fontWeight: 600 },
          }, '打开建议入口：' + info.label),
          info.note && intentH('p', { 'data-intent-note': true }, info.note))
        : intentH('p', { 'data-intent-reason': true }, info?.text || '')))
}

async function recheckIntentRoute(api, { text, hasActiveInterview, model, caseId, result }) {
  return api('/intent/route', {
    text: text.trim(), explicit: true, hasActiveInterview: hasActiveInterview === true,
    model: model.trim(), caseId: caseId || '', recheck: true, taskType: result.taskType, confidence: result.confidence,
    requestId: 'recheck-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
  })
}

function useIntentSuggest({ api, caseId, hasActiveInterview, onNavigateApplication, onError }) {
  const [text, setText] = React.useState(''), [model, setModel] = React.useState('')
  const [result, setResult] = React.useState(null), [notice, setNotice] = React.useState('')
  const [busy, setBusy] = React.useState(false), [rechecking, setRechecking] = React.useState(false)
  const seqRef = React.useRef(0), requestIdRef = React.useRef(''), cancelledRef = React.useRef(false)
  const identify = async () => {
    const value = text.trim()
    if (!value) { setNotice('请输入明确的任务请求'); setResult(null); return }
    const seq = ++seqRef.current, requestId = 'intent-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10)
    requestIdRef.current = requestId; cancelledRef.current = false; setBusy(true); setNotice(''); setResult(null)
    try {
      const response = await api('/intent/route', { text: value, explicit: true, hasActiveInterview: hasActiveInterview === true, model: model.trim(), caseId: caseId || '', requestId })
      if (seq !== seqRef.current || cancelledRef.current) return
      setResult(response)
    } catch (error) {
      if (seq !== seqRef.current || cancelledRef.current) return
      const message = error?.message || '识别失败'; setNotice(message); onError?.(message)
    } finally {
      if (seq === seqRef.current) setBusy(false)
      if (requestIdRef.current === requestId) requestIdRef.current = ''
    }
  }
  const cancel = async () => {
    cancelledRef.current = true
    const requestId = requestIdRef.current
    seqRef.current += 1; requestIdRef.current = ''
    if (requestId) { try { await api('/intent/cancel', { requestId }) } catch { /* 取消失败仍本地中止 */ } }
    setBusy(false); setResult(null); setNotice('识别已取消，保持自由对话')
  }
  const openSuggestion = async (info) => {
    if (!result) return
    if (info.needsRecheck) {
      setRechecking(true)
      try {
        const checked = await recheckIntentRoute(api, { text, hasActiveInterview, model, caseId, result })
        setResult(checked)
        if (checked?.mode !== 'routed' || !checked?.entry) return
      } catch (error) { setNotice(error?.message || '复核失败'); return } finally { setRechecking(false) }
    }
    const navigated = onNavigateApplication?.(info.page, { caseId: caseId || undefined })
    setNotice(navigated === false ? '对应入口暂不可用' : '已请求打开：' + info.label)
  }
  const onKeyDown = (e) => { if (e?.key === 'Escape' && (busy || requestIdRef.current)) { e.preventDefault(); e.stopPropagation?.(); void cancel() } }
  return { text, setText, model, setModel, result, notice, busy, rechecking, identify, cancel, openSuggestion, onKeyDown }
}

export function IntentSuggestBar({ api, caseId = '', hasActiveInterview = false, hasPage, onNavigateApplication, onError } = {}) {
  const s = useIntentSuggest({ api, caseId, hasActiveInterview, onNavigateApplication, onError })
  const info = suggestionInfo(s.result, hasPage)
  return intentH('section', {
    'data-intent-suggest-bar': true, onKeyDown: s.onKeyDown,
    style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 12 },
  },
    intentH('input', { 'aria-label': '任务请求', 'data-intent-text': true, placeholder: '输入明确的案件任务请求…', value: s.text, onChange: (e) => s.setText(e.target.value), style: { ...controlStyle, flex: '1 1 240px' } }),
    intentH('input', { 'aria-label': '识别模型', 'data-intent-model': true, placeholder: '填写具体模型 ID', value: s.model, onChange: (e) => s.setModel(e.target.value), style: { ...controlStyle, width: 180 } }),
    intentH('button', { type: 'button', 'data-intent-identify': true, onClick: s.identify, disabled: s.busy || s.text.trim() === '', style: controlStyle }, s.busy ? '识别中…' : '识别任务类型'),
    s.busy && intentH('button', { type: 'button', 'data-intent-cancel': true, onClick: s.cancel, style: controlStyle }, '取消'),
    intentH(IntentResultView, { result: s.result, notice: s.notice, info, rechecking: s.rechecking, openSuggestion: s.openSuggestion }))
}
