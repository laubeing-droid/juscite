import React from 'react'
import { h } from './client-core.js'

const { useEffect, useState } = React

function DeliveriesDetailView({ detail, busy, act, exportPackage, run, api, setDownloads, packageInfo, downloads }) {
  return h('div', { className: 'jd-change' },
    h('div', { className: 'jd-change-meta' }, h('strong', null, detail.title + '（v' + detail.version + '）'),
      h('span', null, detail.status + ' · rowVersion=' + detail.rowVersion + (detail.stale ? ' · 文书已改动，旧确认不自动沿用' : ''))),
    h('p', { className: 'jd-muted' }, '准备：' + (detail.preparedBy || '—') + ' · 复核：' + (detail.reviewedBy || '—') + ' · 确认：' + (detail.approvedBy || '—') + (detail.returnReason ? ' · 退回原因：' + detail.returnReason : '')),
    h('p', { className: 'jd-muted' }, '冻结版本：' + (detail.frozenVersionId || '—') + ' · 正文摘要 ' + String(detail.contentHash || '—').slice(0, 16)),
    h('div', { className: 'jd-actions' },
      h('button', { type: 'button', disabled: busy, onClick: () => act(detail.id, 'submit') }, '提交复核'),
      h('button', { type: 'button', disabled: busy, onClick: () => act(detail.id, 'return') }, '退回（须填原因）'),
      h('button', { type: 'button', disabled: busy, onClick: () => act(detail.id, 'approve') }, '批准'),
      h('button', { type: 'button', disabled: busy, onClick: () => act(detail.id, 'void') }, '作废'),
      h('button', { type: 'button', disabled: busy, onClick: () => exportPackage('preview') }, '下载预览包'),
      h('button', { type: 'button', disabled: busy, onClick: () => exportPackage('final') }, '正式签发出件'),
      h('button', { type: 'button', disabled: busy, onClick: () => run(async () => setDownloads((await api('deliveries/downloads?id=' + encodeURIComponent(detail.id))).downloads)) }, '下载历史')),
    packageInfo && h('p', { className: 'jd-muted' }, '包 ' + packageInfo.filename + ' · finalized=' + packageInfo.finalized + ' · sha256 ' + String(packageInfo.sha256).slice(0, 16)),
    downloads && h('div', null, downloads.map((r) => h('p', { className: 'jd-muted', key: r.id }, r.filename + ' · ' + (r.finalized ? '正式' : '预览') + (r.superseded ? ' · 已被新批准版替代（仍可下载）' : '')))),
    h('details', null, h('summary', null, '流转事件（' + (detail.events || []).length + '）'),
      (detail.events || []).map((ev, i) => h('p', { className: 'jd-muted', key: i }, ev.created_at + ' · ' + ev.action + ' · ' + (ev.actor || '—') + '：' + ev.from + '→' + ev.to + (ev.note ? '（' + ev.note + '）' : '')))))
}

export function renderDeliveriesPanel({ api }) {
  const [setId, setSetId] = useState(''), [template, setTemplate] = useState(''), [list, setList] = useState(null), [detail, setDetail] = useState(null)
  const [packageInfo, setPackageInfo] = useState(null), [downloads, setDownloads] = useState(null), [note, setNote] = useState('')
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
  const run = (fn) => { setBusy(true); setError(''); setNotice(''); Promise.resolve().then(fn).catch((e) => setError(String(e.message || e))).finally(() => setBusy(false)) }
  const refresh = (id) => run(async () => {
    const got = await api('deliveries/list?setId=' + encodeURIComponent(setId))
    setList(got.deliveries || [])
    if (got.deliverable) setNotice('当前可正式出件：v' + got.deliverable.version + '（已批准且来源未变化）')
    const target = id || got.deliverable?.deliveryId
    if (target) setDetail((await api('deliveries/get?id=' + encodeURIComponent(target))).delivery)
  })
  const act = (id, action) => run(async () => {
    const cur = detail || (await api('deliveries/get?id=' + encodeURIComponent(id))).delivery
    const res = await api('deliveries/act', { id, action, expectedRowVersion: cur.rowVersion, note })
    setDetail(res.delivery); setNotice(action + ' 完成：' + res.delivery.status + '（rowVersion=' + res.delivery.rowVersion + '）')
  })
  const exportPackage = (mode) => run(async () => {
    if (!detail) throw new Error('先选择交付')
    const res = await api(mode === 'preview' ? 'deliveries/preview' : 'deliveries/finalize', { id: detail.id, template })
    setPackageInfo(res)
    setNotice((mode === 'preview' ? '预览包（finalized=false，未确认不冒名正式）' : '正式包（finalized=true，已批准冻结字节）') + '：' + res.filename)
  })
  return h('section', { className: 'jd-stage', 'aria-label': '交付签发' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '交付签发', h('span', null, '草稿→待复核→已退回/批准/作废')),
      h('div', { className: 'jd-actions' },
        h('button', { type: 'button', disabled: busy || !setId.trim(), onClick: () => refresh() }, '刷新集合'),
        h('button', { type: 'button', disabled: busy || !setId.trim(), onClick: () => run(async () => { const c = await api('deliveries/create', { setId: setId.trim(), template: template.trim() }); setDetail(c.delivery); setList(null); setNotice('已新建草稿 ' + c.delivery.title) }) }, '新建交付草稿'))),
    h('div', { className: 'jd-cr-row' },
      h('input', { type: 'text', value: setId, placeholder: '交付集合（deliverable_batch）', 'aria-label': '交付集合', onChange: (e) => setSetId(e.target.value) }),
      h('input', { type: 'text', value: template, placeholder: '出件模板（批准后不可临时换）', 'aria-label': '出件模板', onChange: (e) => setTemplate(e.target.value) }),
      h('input', { type: 'text', value: note, placeholder: '退回原因/备注', 'aria-label': '退回原因', onChange: (e) => setNote(e.target.value) })),
    error && h('p', { className: 'jd-error', role: 'alert' }, error), notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
    list && list.map((r) => h('div', { className: 'jd-cr-row', key: r.id }, h('button', { type: 'button', disabled: busy, onClick: () => refresh(r.id) }, r.title + ' · v' + r.version), h('span', { className: 'jd-muted' }, r.status + (r.stale ? ' · 批准依据已过时' : '') + (r.supersededBy ? ' · 已被后续版本替代' : '')))),
    detail && h(DeliveriesDetailView, { detail, busy, act, exportPackage, run, api, setDownloads, packageInfo, downloads }))
}

const deliveryStatusBadge = (row) => row.status + (row.stale ? ' · stale' : '') + (row.status === 'approved' ? ' · 可出正式包' : '')
const deliveryItemCard = (row, index) => h('div', { className: 'jd-change', key: (row.id || 'item') + '-' + index },
  h('div', { className: 'jd-change-meta' }, h('strong', null, row.clause || row.find), h('span', null, row.status + (row.range ? ' · 第' + ((row.paraIndex ?? 0) + 1) + '段 @' + row.range.join('-') : ''))),
  row.replace !== undefined && row.replace !== '' && h('p', null, '→ ' + row.replace), row.reason && h('small', null, row.reason))

function DeliveryPaneResults({ preview, delivery, packageInfo, list }) {
  return h(React.Fragment, null,
    preview && h('div', null, h('p', { className: 'jd-muted' }, '预检 r' + preview.sourceRevision + ' · ' + preview.counts.applicable + '/' + preview.counts.total + ' 可落痕（未落稿项绝不写已改）'), preview.items.map(deliveryItemCard)),
    delivery && h('div', { className: 'jd-change' },
      h('div', { className: 'jd-change-meta' }, h('strong', null, '交付 ' + String(delivery.id).slice(0, 22) + '…'), h('span', null, deliveryStatusBadge(delivery))),
      h('p', { className: 'jd-muted' }, '冻结 ' + (delivery.frozenAt || '—') + ' · sourceHash ' + String(delivery.sourceHash).slice(0, 16) + (delivery.stripped && delivery.stripped.length ? ' · 已剥离内部部件 ' + delivery.stripped.length + ' 个' : '')),
      (delivery.items || []).map(deliveryItemCard),
      (delivery.files || []).map((r) => h('p', { className: 'jd-muted', key: r.filename }, r.filename + ' · ' + r.size + 'B · sha256 ' + String(r.sha256).slice(0, 12)))),
    packageInfo && h('p', { className: 'jd-muted' }, '包 ' + packageInfo.filename + ' · finalized=' + packageInfo.finalized + ' · sha256 ' + String(packageInfo.sha256).slice(0, 16) + (packageInfo.stale ? ' · 批准后材料已变化（包仍为批准时冻结字节）' : '')),
    list.length > 0 && h('details', null, h('summary', null, '历史交付（' + list.length + '）'), list.map((r) => h('p', { className: 'jd-muted', key: r.id }, String(r.id).slice(0, 24) + '… · r' + r.sourceRevision + ' · ' + deliveryStatusBadge(r)))))
}

export function deliveryPane({ api, current }) {
  const [revision, setRevision] = useState(''), [itemsText, setItemsText] = useState(''), [sets, setSets] = useState({ redline: true, clean: true, opinion: true })
  const [preview, setPreview] = useState(null), [delivery, setDelivery] = useState(null), [list, setList] = useState([]), [packageInfo, setPackageInfo] = useState(null)
  const [staleBadge, setStaleBadge] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const run = (fn) => { setBusy(true); setError(''); setNotice(''); Promise.resolve().then(fn).catch((e) => setError(String(e.message || e))).finally(() => setBusy(false)) }
  const parseItems = () => {
    const t = itemsText.trim(); if (!t) throw new Error('请填入所选审查条目（JSON 数组：find/quote、replace、action、occurrence、reason、risk）')
    const p = JSON.parse(t); if (!Array.isArray(p) || !p.length) throw new Error('所选条目须为非空 JSON 数组'); return p
  }
  const selectedSets = () => Object.entries(sets).filter(([, on]) => on).map(([k]) => k)
  const withSelection = () => ({ documentId: current.id, revision: revision === '' ? undefined : Number(revision), items: parseItems(), sets: selectedSets() })
  const collect = () => run(async () => { const got = await api('deliveries/review/collect', withSelection()); setPreview(got); setPackageInfo(null); setStaleBadge(Boolean(delivery && delivery.status !== 'draft' && got.sourceHash !== delivery.sourceHash)) })
  const freeze = () => run(async () => { const r = await api('deliveries/review/freeze', withSelection()); setDelivery(r.delivery); setStaleBadge(false); setPackageInfo(null); setNotice('已冻结：' + r.delivery.status + '（sourceRevision r' + r.delivery.sourceRevision + '），先校验字节再批准') })
  const verifyOrApprove = (action) => run(async () => {
    if (!delivery) throw new Error('先冻结成套交付')
    const r = await api('deliveries/review/verify', { id: delivery.id, action, items: parseItems(), sets: selectedSets() })
    setDelivery(r.delivery); setNotice(r.delivery.stale ? '已标陈旧：' + (r.delivery.staleReason || '所选输入已变化') : (action === 'approve' ? '已批准（绑定冻结字节，可出正式包）' : '逐文件字节校验通过，可批准'))
  })
  const pack = (mode) => run(async () => {
    if (!delivery) throw new Error('先冻结成套交付')
    const r = await api('deliveries/review/package', { id: delivery.id, mode }); setPackageInfo(r)
    setNotice((mode === 'final' ? '正式包' : '复核预览包') + '：' + r.filename + '（包内逐文件 bytes 与冻结记录复核一致）')
  })
  const refreshList = () => run(async () => { const got = await api('deliveries/review/list?documentId=' + encodeURIComponent(current.id)); setList(got.deliveries || []); const cur = (got.deliveries || []).find((r) => r.id === delivery?.id); if (cur) setDelivery(cur) })
  return h('section', { className: 'jd-stage', 'data-review-delivery': '1', 'aria-label': '成套审查交付' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '成套审查交付', h('span', null, '红线/清洁/意见书 · 冻结→校验→批准→打包')), staleBadge && h('span', { className: 'jd-error', role: 'alert' }, 'stale：输入已变化，旧冻结不可批准，请重新冻结')),
    h('div', { className: 'jd-cr-row' },
      h('input', { type: 'text', value: revision, placeholder: '版本（空=当前）', 'aria-label': '成套导出版本', onChange: (e) => setRevision(e.target.value) }),
      ['redline', 'clean', 'opinion'].map((kind) => h('label', { key: kind }, h('input', { type: 'checkbox', checked: sets[kind], disabled: busy, onChange: (e) => setSets((s) => ({ ...s, [kind]: e.target.checked })) }), kind === 'redline' ? '红线批注版' : kind === 'clean' ? '清洁版' : '意见书')),
      h('button', { type: 'button', disabled: busy || !current, onClick: refreshList }, '刷新清单')),
    h('textarea', { value: itemsText, rows: 4, 'aria-label': '所选审查条目', style: { width: '100%', fontFamily: 'monospace', fontSize: 12 }, placeholder: '[{"find":"逐字原文","replace":"建议措辞","action":"apply","occurrence":2,"reason":"依据/后果","risk":"high"}]', onChange: (e) => setItemsText(e.target.value) }),
    h('div', { className: 'jd-actions' },
      h('button', { type: 'button', disabled: busy || !current, onClick: collect }, '逐项预检'),
      h('button', { type: 'button', disabled: busy || !current, onClick: freeze }, busy ? '导出冻结中…' : '冻结并校验'),
      h('button', { type: 'button', disabled: busy || !delivery, onClick: () => verifyOrApprove('verify') }, '字节校验'),
      h('button', { type: 'button', disabled: busy || !delivery, onClick: () => verifyOrApprove('approve') }, '批准（绑定字节）'),
      h('button', { type: 'button', disabled: busy || !delivery || delivery.status === 'draft', onClick: () => pack('preview') }, '复核预览包'),
      h('button', { type: 'button', disabled: busy || !delivery || delivery.status !== 'approved', onClick: () => pack('final') }, '打包下载（正式）')),
    error && h('p', { className: 'jd-error', role: 'alert' }, error), notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
    h(DeliveryPaneResults, { preview, delivery, packageInfo, list }))
}

export function renderSummaryPanel({ api, current }) {
  const [draft, setDraft] = useState(''), [context, setContext] = useState(''), [data, setData] = useState(null)
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
  const run = (fn) => { setBusy(true); setError(''); setNotice(''); Promise.resolve().then(fn).catch((e) => setError(String(e.message || e))).finally(() => setBusy(false)) }
  const refresh = () => run(async () => { if (!current) throw new Error('先打开文书'); setData(await api('documents/summaries?documentId=' + encodeURIComponent(current.id))) })
  const act = (path, body) => run(async () => {
    const res = await api('documents/summaries/' + path, { ...body, expectedSummaryRevision: data?.latest?.revision ?? 0 })
    setData(res)
    setNotice(path === 'save' && res.unchanged ? '内容无变化，未升版' : '完成：摘要 r' + res.summary.revision + '（' + res.summary.origin + '）' + (res.stale ? ' · 该摘要基于旧版原件，显示为「摘要过时」' : ''))
  })
  useEffect(() => { if (current) refresh() }, [current?.id])
  const summaries = data?.summaries ?? []
  return h('section', { className: 'jd-stage', 'aria-label': '文档摘要' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '文档摘要', h('span', null, '候选 / 采纳 / 历史恢复')), h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy || !current, onClick: refresh }, '刷新'))),
    !current && h('p', { className: 'jd-muted' }, '先打开一份文书。'), error && h('p', { className: 'jd-error', role: 'alert' }, error), notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
    current && h('div', null,
      h('div', { className: 'jd-cr-row' }, h('textarea', { value: draft, rows: 3, placeholder: 'AI 候选摘要（引用原件页段；无法支撑的法律推断标待核；不替代原件或事实）', 'aria-label': '候选摘要', style: { flex: 1, minWidth: 260 }, onChange: (e) => setDraft(e.target.value) })),
      h('div', { className: 'jd-cr-row' }, h('input', { type: 'text', value: context, placeholder: '来源页段/引用锚', 'aria-label': '摘要来源页段', onChange: (e) => setContext(e.target.value) }), h('button', { type: 'button', disabled: busy, onClick: () => act('save', { documentId: current.id, content: draft, context, author: '律师草拟' }) }, '存候选')),
      data?.stale && h('p', { className: 'jd-error' }, '最新摘要基于旧版原件（摘要过时）——原文已换版，请重读后更新。'),
      summaries.length > 0 && h('p', { className: 'jd-muted' }, '最新：r' + data.latest.revision + '（' + data.latest.origin + ' · 原件 r' + data.latest.sourceRevision + '）'),
      summaries.map((r) => h('article', { className: 'jd-change', key: r.id },
        h('div', { className: 'jd-change-meta' }, h('strong', null, 'r' + r.revision + ' · ' + r.origin), h('span', null, '基于原件 r' + r.sourceRevision + ' · ' + (r.author || '—'))),
        h('p', null, String(r.content).slice(0, 300)),
        h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy, onClick: () => act('adopt', { documentId: current.id, summaryId: r.id }) }, '采纳此候选'), h('button', { type: 'button', disabled: busy, onClick: () => act('restore', { documentId: current.id, summaryId: r.id }) }, '恢复此版本'))))))
}

export function renderWorkReportPanel({ api }) {
  const [caseId, setCaseId] = useState(''), [from, setFrom] = useState(''), [until, setUntil] = useState(''), [result, setResult] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const run = () => {
    setBusy(true); setError('')
    Promise.resolve().then(async () => { if (!caseId.trim() || !from || !until) throw new Error('填案件 ID 与起止日期'); setResult(await api('work-reports/generate', { caseId: caseId.trim(), from, until })) })
      .catch((e) => setError(String(e.message || e))).finally(() => setBusy(false))
  }
  return h('section', { className: 'jd-stage', 'aria-label': '工作报告' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '工作报告', h('span', null, '选时段 · 按实际发生日期排序')), h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy, onClick: run }, '生成报告'))),
    h('div', { className: 'jd-cr-row' }, h('input', { type: 'text', value: caseId, placeholder: '案件 ID', 'aria-label': '案件 ID', onChange: (e) => setCaseId(e.target.value) }), h('input', { type: 'date', value: from, 'aria-label': '起始日期', onChange: (e) => setFrom(e.target.value) }), h('input', { type: 'date', value: until, 'aria-label': '截止日期', onChange: (e) => setUntil(e.target.value) })),
    error && h('p', { className: 'jd-error', role: 'alert' }, error),
    result && h('div', { className: 'jd-change' },
      h('div', { className: 'jd-change-meta' }, h('strong', null, '选中 ' + result.report.selected + ' / 时段内 ' + result.report.total + ' 条'), h('span', null, '人工修改 ' + result.report.overrideCount + ' 条' + (result.docx?.status === 'ok' ? ' · DOCX 已登记（' + result.documentId + '）' : ' · ' + (result.docx?.error || '')))),
      h('pre', { style: { whiteSpace: 'pre-wrap', fontSize: 12 } }, result.markdown.slice(0, 2000))))
}
