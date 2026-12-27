/* Extracted panel module: panel-group-07.js */
import { React, api, button, color, control, h, useEffect, useRef, useState } from './shared-ui.js'

const LIFECYCLE_LABELS = { active: '在办（active）', archived: '已归档（archived）', trash: '回收站（trash）' }
const ARCHIVE_STATUS_LABELS = { draft: '草稿', active: '在办', closed: '已结案', archived: '已归档' }
function ArchiveArtifactsSection({ archive, yaml, disabled, onRegenerate, onExportYaml }) {
    return h('div', { style: { borderTop: '1px solid var(--ds-border)', paddingTop: 10, marginTop: 10 } },
      h('p', null, '案卷产物：', archive?.archivePath ? h('strong', null, archive.archivePath) : '尚未生成（结案保存时自动生成，或点击重新生成）'),
      archive?.partial?.length > 0 && h('p', { role: 'note', 'data-archive-partial': true }, '部分子项读取失败（partial）：' + archive.partial.join('、')),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, margin: '8px 0' } },
        button('重新生成', onRegenerate, disabled, { 'data-archive-regenerate': true }),
        button('导出 case.yaml', onExportYaml, disabled, { 'data-export-case-yaml': true })),
      yaml && h('p', { 'data-yaml-path': yaml.path }, '最近导出：' + yaml.filename + (yaml.timestamped ? '（原 case.yaml/AGENTS.md 受保护，改写带时间戳新文件）' : '')))
  }
export function CaseArchiveTab({ caseRow, api: requestApi, onChanged, busy }) {
    const call = requestApi || api, row = caseRow || {}, lifecycle = row.lifecycle || 'active'
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [localBusy, setLocalBusy] = useState(false)
    const [blocking, setBlocking] = useState(null), [archive, setArchive] = useState(null), [yaml, setYaml] = useState(null)
    const disabled = busy || localBusy
    const act = async (fn, ok) => {
      setLocalBusy(true); setError(''); setNotice('')
      try {
        const value = await fn()
        setNotice(typeof ok === 'function' ? ok(value) : ok)
        if (onChanged) await onChanged()
        return value
      } catch (e) {
        const stale = e.status === 409 || e.payload?.code === 'revision_conflict'
        setError(stale && e.payload?.code !== 'purge_blocked' ? '案件版本已变化，请刷新后重试：' + e.message : e.message)
        if (stale && e.payload?.code !== 'purge_blocked' && onChanged) await onChanged()
      } finally { setLocalBusy(false) }
    }
    const changeLifecycle = (path, label) => act(() => call('/workbench/' + path, { id: row.id, expectedRevision: row.revision }), label)
    const probePurge = async () => {
      setLocalBusy(true); setError(''); setNotice(''); setBlocking(null)
      try {
        await call('/workbench/purge', { id: row.id })
      } catch (e) {
        if (e.payload?.code === 'purge_blocked' || (Array.isArray(e.payload?.blocking) && e.payload.blocking.length)) {
          setBlocking(e.payload?.blocking || []); setError(e.message || '存在阻止永久清理的事项'); setLocalBusy(false); return
        }
        if (e.payload?.code !== 'purge_unconfirmed' && e.status !== 400) { setError(e.message); setLocalBusy(false); return }
      }
      if (!window.confirm(`无阻止项。确认永久清理案件「${row.title}」？此操作删除案件主档与文件区，不可恢复。`)) { setNotice('已取消永久清理，未删除任何数据。'); setLocalBusy(false); return }
      try { await call('/workbench/purge', { id: row.id, confirm: true }); setNotice('案件已永久清理'); if (onChanged) await onChanged() }
      catch (e) { setError(e.message) } finally { setLocalBusy(false) }
    }
    const purgeAfter = row.purgeAfter ?? row.purge_after
    return h('section', { 'data-case-archive': true, style: { padding: '8px 0' } },
      h('h3', { style: { margin: '0 0 8px', fontSize: 14 } }, '结案案卷'),
      h('p', null, '案件生命周期：', h('strong', { 'data-case-lifecycle': lifecycle }, LIFECYCLE_LABELS[lifecycle] || lifecycle), row.previousStatus ? `（恢复前状态 ${row.previousStatus}）` : '', ' · 业务状态：', (ARCHIVE_STATUS_LABELS[row.case_status] || row.case_status || '未知')),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, margin: '8px 0' } },
        lifecycle === 'active' && button('归档', () => changeLifecycle('archive', '案件已归档（lifecycle=archived）'), disabled, { 'data-lifecycle-action': 'archive' }),
        lifecycle !== 'trash' && button('移入回收站', () => changeLifecycle('trash', '案件已移入回收站（可恢复）'), disabled, { 'data-lifecycle-action': 'trash' }),
        lifecycle !== 'active' && button('恢复', () => changeLifecycle('restore', '案件已恢复到在办（lifecycle=active）'), disabled, { 'data-lifecycle-action': 'restore' }),
        lifecycle === 'trash' && button('永久清理', probePurge, disabled, { 'data-lifecycle-action': 'purge' })),
      lifecycle === 'trash' && h('p', { 'data-purge-after': String(purgeAfter ?? '') }, '可清理时间（purge_after，仅提示不自动删除）：' + (purgeAfter ? new Date(purgeAfter).toLocaleString() : '未登记') + '；到期仍需人工确认，原件在确认前均在。'),
      blocking?.length > 0 && h('div', { 'data-purge-blocking': true, role: 'note' },
        h('p', null, '永久清理被以下事项阻止，未删除任何数据：'),
        h('ul', null, blocking.map((item, index) => h('li', { key: index, 'data-blocking-kind': item.kind }, item.message || JSON.stringify(item))))),
      h(ArchiveArtifactsSection, { archive, yaml, disabled,
        onRegenerate: () => act(async () => { const v = await call('/case-files/close-archive', { caseId: row.id }); setArchive(v); return v }, v => '结案案卷已生成：' + v.archivePath),
        onExportYaml: () => act(async () => { const v = await call('/case-files/export-yaml', { caseId: row.id }); setYaml(v); return v }, v => 'case.yaml 已导出：' + v.path) }))
  }
export function renderTelemetrySection({ caseId, api: requestApi }) {
    const [summary, setSummary] = useState(null)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [busy, setBusy] = useState(false)
    const load = async () => { const value = await requestApi('/telemetry/summary?caseId=' + encodeURIComponent(caseId)); setSummary(value); return value }
    useEffect(() => {
      let active = true
      setSummary(null); setError(''); setNotice('')
      requestApi('/telemetry/summary?caseId=' + encodeURIComponent(caseId))
        .then((value) => { if (active) setSummary(value) })
        .catch((e) => { if (active) setError(e.message) })
      return () => { active = false }
    }, [caseId])
    const clear = async () => {
      if (!window.confirm('仅清除本案补充遥测（本遥测库中本案记录）；原生聊天记录与原生 usage 账不受影响，不会被删除。确认清除？')) return
      setBusy(true); setError(''); setNotice('')
      try {
        const result = await requestApi('/telemetry/clear', { caseId })
        setNotice(result.message || '已清除本案补充遥测；原生聊天记录与原生 usage 账不受影响')
        await load()
      } catch (e) { setError(e.message) } finally { setBusy(false) }
    }
    const priceTag = (row) => row.price_state === 'unknown' ? '价格未知' : row.price_state === 'zero' ? '零消费' : ('$' + (typeof row.costUsd === 'number' ? row.costUsd.toFixed(4) : '—'))
    const rows = summary?.rows || []
    return h('section', { 'data-case-telemetry': true, 'aria-label': '用量与来源', style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 14, margin: '14px 0' } },
      h('h3', { style: { margin: '0 0 6px', fontSize: 14 } }, '用量与来源'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      notice && h('p', { role: 'status' }, notice),
      !summary ? (!error && h('p', { style: { color: color.muted } }, '正在读取本案用量…')) : h(React.Fragment, null,
        summary.partial && h('p', { role: 'status', 'data-telemetry-partial': true, style: { color: color.danger } }, '部分结果：' + (summary.partialReason || '聚合未完整')),
        h('p', { 'data-telemetry-totals': true }, `线程 ${summary.threads} · 请求 ${summary.requests} · token ${summary.tokens.total}（输入 ${summary.tokens.input} / 输出 ${summary.tokens.output} / 推理 ${summary.tokens.reasoning} / 缓存读 ${summary.tokens.cacheRead} / 缓存写 ${summary.tokens.cacheWrite}）`),
        h('p', { 'data-telemetry-price': true }, `已计价 ${summary.price.pricedCount} 行 $${Number(summary.price.pricedCostUsd).toFixed(4)} · 零消费 ${summary.price.zeroCount} 行 · 价格未知 ${summary.price.unknownCount} 行`),
        summary.unbound > 0 && h('p', { 'data-telemetry-unbound': true }, `未归属事件 ${summary.unbound}（无 caseId 映射，未计入任何案件）`),
        h('p', { 'data-telemetry-storage': true, style: { color: color.muted } }, `本遥测库占用 ${summary.storage.totalBytes} 字节（db ${summary.storage.dbBytes} / wal ${summary.storage.walBytes} / shm ${summary.storage.shmBytes}）；` + (summary.historyNote || '历史未采集')),
        (summary.tools || []).length > 0
          ? h('div', { 'data-telemetry-tools': true },
            h('strong', null, '工具耗时'),
            h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
              h('thead', null, h('tr', null, ['工具', '调用', '总耗时(ms)', '平均(ms)', '最大(ms)'].map((t) => h('th', { key: t, style: { textAlign: 'left', padding: 6, color: color.muted } }, t)))),
              h('tbody', null, summary.tools.map((tool) => h('tr', { key: tool.tool, 'data-telemetry-tool': tool.tool },
                h('td', { style: { padding: 6 } }, tool.tool), h('td', { style: { padding: 6 } }, tool.calls), h('td', { style: { padding: 6 } }, tool.totalDurationMs),
                h('td', { style: { padding: 6 } }, tool.avgDurationMs ?? '—'), h('td', { style: { padding: 6 } }, tool.maxDurationMs ?? '—'))))))
          : h('p', { style: { color: color.muted } }, '暂无工具调用记录'),
        rows.length > 0 && h('div', { 'data-telemetry-rows': true, style: { maxHeight: 260, overflow: 'auto', marginTop: 8 } },
          h('table', { style: { width: '100%', borderCollapse: 'collapse' } },
            h('thead', null, h('tr', null, ['时间', '线程', '模型', 'token', '费用'].map((t) => h('th', { key: t, style: { textAlign: 'left', padding: 6, color: color.muted } }, t)))),
            h('tbody', null, rows.slice().reverse().map((row, index) => h('tr', { key: row.ts + '-' + index, 'data-price-state': row.price_state },
              h('td', { style: { padding: 6 } }, new Date(row.ts).toLocaleString()),
              h('td', { style: { padding: 6 } }, row.threadId),
              h('td', { style: { padding: 6 } }, row.model || '—'),
              h('td', { style: { padding: 6 } }, (row.tokens.input + row.tokens.output + row.tokens.reasoning + row.tokens.cache.read + row.tokens.cache.write)),
              h('td', { style: { padding: 6 }, 'data-price-label': row.price_state }, priceTag(row))))))),
        h('div', { style: { marginTop: 8 } }, button('清除本案补充遥测', clear, busy, { 'data-telemetry-clear': true }))))
  }
export function renderAiReviewList({ caseId, api: requestApi }) {
    const [data, setData] = useState(null)
    const [error, setError] = useState('')
    useEffect(() => {
      let active = true
      setData(null); setError('')
      requestApi('/ai-requests?caseId=' + encodeURIComponent(caseId))
        .then((value) => { if (active) setData(value) })
        .catch((e) => { if (active) setError(e.message) })
      return () => { active = false }
    }, [caseId])
    const statusLabel = { pending: '待处理', bridge_missing: '通道未接', running: '进行中', done: '已完成', failed: '失败', error: '失败', aborted: '已中止', stale: '已过期', reviewed: '已复核' }
    const decisionLabel = { adopted: '采用', rejected: '驳回', edited: '人工修改后采用' }
    const rows = data?.requests || []
    return h('section', { 'data-case-ai-reviews': true, 'aria-label': 'AI 执行记录', style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 14, margin: '14px 0' } },
      h('h3', { style: { margin: '0 0 6px', fontSize: 14 } }, 'AI 执行记录'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      !data ? (!error && h('p', { style: { color: color.muted } }, '正在读取 AI 执行记录…')) :
      rows.length === 0 ? h('p', { style: { color: color.muted } }, '本案尚无 AI 执行记录。') :
      rows.map((row) => {
        const result = row.result && typeof row.result === 'object' ? row.result : null
        const reviewed = row.status === 'reviewed' && result
        return h('div', { key: row.id, 'data-ai-request-id': row.id, 'data-ai-request-status': row.status, style: { padding: '8px 0', borderBottom: '1px solid var(--ds-border)' } },
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } },
            h('strong', null, row.kind),
            h('span', null, statusLabel[row.status] || row.status),
            h('span', { style: { color: color.muted } }, new Date(row.createdAt).toLocaleString())),
          reviewed && h('div', { 'data-ai-review-detail': row.id, style: { marginTop: 8 } },
            h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 } },
              h('div', { 'data-ai-review-suggestion': true }, h('strong', null, '原建议'), h('pre', { style: { whiteSpace: 'pre-wrap', font: 'inherit', margin: '4px 0 0' } }, result.suggestion ?? '（无）')),
              h('div', { 'data-ai-review-final': true }, h('strong', null, '人工定稿'), h('pre', { style: { whiteSpace: 'pre-wrap', font: 'inherit', margin: '4px 0 0' } }, result.finalText ?? '（无）'))),
            h('p', null, '决定：' + (decisionLabel[result.decision] || result.decision || '—')),
            h('p', null, '理由：' + (result.reason || '—')),
            h('p', null, '输入版本：' + (result.inputRevision ?? '—') + ' · 对象：' + (result.objectType || '—') + ' · 对象 ID：' + (result.objectId || '—')),
            h('p', { 'data-ai-review-usage': result.usage ? 'present' : 'absent' }, result.usage ? ('用量回执：' + JSON.stringify(result.usage)) : '无用量回执')))
      }))
  }
export const ANALYSIS_STATUS_LABEL = { pending: '待核', reviewed: '已复核', bridge_missing: '桥未接', failed: '失败', error: '失败', running: '运行中', done: '已完成', aborted: '已中止', stale: '已过期' }
export const ANALYSIS_DECISION_LABEL = { adopted: '采用', rejected: '驳回', edited: '人工修改后采用' }
export function EventStreamList({ caseId, api: requestApi, onOpenCase, limit = 50 }) {
    const request = requestApi || api
    const [events, setEvents] = useState([])
    const [cursor, setCursor] = useState(null)
    const [hasMore, setHasMore] = useState(false)
    const [loading, setLoading] = useState(false)
    const [loaded, setLoaded] = useState(false)
    const [error, setError] = useState('')
    const seq = useRef(0)
    const load = async (before) => {
      const token = ++seq.current
      setLoading(true); setError('')
      try {
        const query = '/analysis/events?caseId=' + encodeURIComponent(caseId) + '&limit=' + encodeURIComponent(String(limit)) + (before ? '&before=' + encodeURIComponent(before) : '')
        const page = await request(query)
        if (token !== seq.current) return
        setEvents((old) => before ? [...old, ...(page.events || [])] : (page.events || []))
        setCursor(page.nextCursor ?? null)
        setHasMore(Boolean(page.hasMore))
        setLoaded(true)
      } catch (e) {
        // 请求失败或中止：cursor 不前进、列表不追加（重试同一 cursor 不重不漏）
        if (token === seq.current) setError(e.message)
      } finally {
        if (token === seq.current) setLoading(false)
      }
    }
    useEffect(() => {
      setEvents([]); setCursor(null); setHasMore(false); setLoaded(false); setError('')
      load(null)
      return () => { seq.current++ }
    }, [caseId, limit])
    const loadMore = () => { if (hasMore && cursor && !loading) load(cursor) }
    return h('div', { 'data-event-stream': true, 'data-event-next-cursor': cursor || '', style: { marginTop: 10 } },
      h('strong', null, '工作流事件流'),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      !loaded && !error && h('p', { style: { color: color.muted } }, '正在读取事件流…'),
      loaded && events.length === 0 && h('p', { style: { color: color.muted } }, '本案尚无工作流事件。'),
      events.length > 0 && h('ul', { 'data-event-list': true, style: { listStyle: 'none', margin: '6px 0', padding: 0 } },
        events.map((ev) => {
          const subject = typeof ev.subject === 'string' ? ev.subject : (ev.object?.subject || '')
          const locator = ev.object?.subject || subject
          return h('li', { key: ev.id, 'data-event-id': ev.id, 'data-event-kind': ev.kind, style: { padding: '6px 0', borderBottom: '1px solid var(--ds-border)' } },
            h('span', null, ev.kind), ' · ', h('span', { style: { color: color.muted } }, new Date(ev.createdAt).toLocaleString()), ' · ',
            (subject && subject.startsWith('case') && onOpenCase)
              ? h('button', { type: 'button', 'data-event-subject': subject, onClick: () => onOpenCase(subject), style: { ...control, padding: '2px 6px' } }, locator)
              : h('span', { 'data-event-subject': subject }, locator || '—'))
        })),
      h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 6, flexWrap: 'wrap' } },
        h('span', { 'data-event-count': events.length, style: { color: color.muted } }, '已显示 ' + events.length + ' 条'),
        hasMore && button('加载更多事件', loadMore, loading || !cursor, { 'data-event-more': true }),
        loaded && !hasMore && h('span', { style: { color: color.muted } }, '已到末尾')))
  }
