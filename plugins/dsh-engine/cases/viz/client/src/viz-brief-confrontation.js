import React from 'react'

const h = React.createElement, { useEffect, useRef, useState } = React

export async function vizApi(action, body) {
  const res = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(
    '/v1/dsh/plugin-api/api/juscite-viz/' + action,
    body === undefined ? 'GET' : 'POST',
    body === undefined ? undefined : JSON.stringify(body),
  )
  const val = JSON.parse(res.body)
  if (!res.ok || val.ok === false) throw new Error(val.message || '本机图件操作未完成')
  return val
}

export function downloadBase64(b64, filename, mime) {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  const url = URL.createObjectURL(new Blob([bytes], mime ? { type: mime } : undefined))
  const link = document.createElement('a')
  link.href = url; link.download = filename; link.click()
  setTimeout(() => URL.revokeObjectURL(url), 3000)
}

function BriefResults({ buildResult, exportResult, preview, busy, exportBrief, download }) {
  const buildFiles = buildResult ? (buildResult.svg || []) : []
  const exportFiles = exportResult ? Object.values(exportResult.formats || {}).flatMap((v) => v.documentIds || []) : []
  const fontSubs = exportResult?.fonts?.substitutions || exportResult?.fonts?.canvas || []
  return h(React.Fragment, null,
    buildResult && h('section', { 'aria-label': '简表构建结果', 'data-build-id': buildResult.buildId },
      h('h2', null, '简表结果'),
      h('p', { className: 'jv-muted' }, `页数 ${buildResult.pages} · 行数 ${buildResult.rows.length} · 遗漏 ${buildResult.omitted.length} 项 · 来源限制：${(buildResult.limitations || []).join('；') || '无'}`),
      h('p', { className: 'jv-muted' }, '遗漏清单：' + (buildResult.omitted.length ? buildResult.omitted.map((o) => `序号${o.no}（${o.item}）未载：${o.omitted}`).join(' / ') : '无（正文为完整原文句）')),
      buildResult.unverifiedImages?.length > 0 && h('p', { className: 'jv-muted' }, '未核图转录限制：' + buildResult.unverifiedImages.map((x) => `序号${x.no} ${x.item}：${x.limitation}`).join('；')),
      h('p', { className: 'jv-muted' }, `来源索引：${(buildResult.sources || []).join('；')} · 页脚：${buildResult.footer || ''}`),
      h('div', { className: 'jv-actions' },
        h('button', { type: 'button', className: 'jv-primary', disabled: busy, onClick: () => exportBrief(['svg', 'pdf', 'png', 'word']) }, busy ? '正在导出…' : '导出'),
        buildFiles.map((f) => h('button', { type: 'button', key: f.filename, onClick: () => download(f) }, '下载 ' + f.filename))),
      preview && h('div', { className: 'jv-canvas' }, h('img', { src: preview, alt: '呈报简表预览' })),
      h('details', null, h('summary', null, '构建完整 JSON'), h('pre', { style: { overflow: 'auto', maxHeight: 260 } }, JSON.stringify({ ...buildResult, svg: undefined }, null, 2)))),
    exportResult && h('section', { 'aria-label': '简表导出结果' },
      h('h2', null, '导出结果'),
      Object.entries(exportResult.formats || {}).map(([format, row]) => h('p', { key: format, 'data-export-format': format, 'data-export-status': row.status },
        `${format}：${row.status}${row.code ? '（' + row.code + '）' : ''}${row.engine ? ' · ' + row.engine : ''}${row.error ? ' · ' + row.error : ''}${row.files?.length ? ' · 文件 ' + row.files.join('、') : ''}`)),
      h('p', { className: 'jv-muted' }, '字体替换清单：' + (fontSubs.length ? fontSubs.map((f) => `${f.original || ''}→${f.actual || ''}${f.kind ? '（' + f.kind + '）' : ''}`).join('；') : '无（按原族可用）')),
      (exportResult.notes || []).map((note, i) => h('p', { key: i, className: 'jv-muted' }, note)),
      exportFiles.length > 0 && h('div', { className: 'jv-downloads' }, exportFiles.map((f, i) => h('button', { type: 'button', key: f.filename || i, onClick: () => download(f) }, '下载 ' + (f.filename || f.documentId)))),
      h('details', null, h('summary', null, '导出完整 JSON'), h('pre', { style: { overflow: 'auto', maxHeight: 260 } }, JSON.stringify(exportResult, null, 2)))))
}

function mapBriefClaims(val, caseId) {
  const cf = val.casefile || {}, mats = Object.fromEntries((cf.materials || []).map((m) => [String(m.mid), m]))
  const issueOf = Object.fromEntries((cf.issues || []).filter((i) => i?.fid).map((i) => [String(i.fid), String(i.issue || '')]))
  const list = (cf.facts || []).map((f, i) => {
    const m = mats[String(f.mid)] || {}, src = f.evidence_no || String(m.name || '').replace(/^\d{10,}[_-]/, '').replace(/\.(pdf|docx?|jpe?g|png|txt|md)$/i, '')
    return { claimId: 'claim:' + String(f.fid || i + 1), fid: String(f.fid || ''), date: f.date || '', date_certainty: f.date_certainty || '', item: f.item || '', content: f.content || '', source: src, issue: issueOf[String(f.fid)] || '', medium: f.medium || 'text', evidence_status: f.evidence_status || '' }
  })
  return { snapshot: { revision: val.revision ?? cf.snapshot?.revision ?? null, caseTitle: cf.case?.title || caseId }, list }
}

export function BriefSection({ caseId }) {
  const [snapshot, setSnapshot] = useState(null), [claims, setClaims] = useState([])
  const [selected, setSelected] = useState({}), [issues, setIssues] = useState({})
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const [buildResult, setBuildResult] = useState(null), [exportResult, setExportResult] = useState(null), [preview, setPreview] = useState('')
  const live = useRef(true)
  const req = (path, body) => (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
  const docsRequest = async (path, body) => { const res = await req('/v1/dsh/plugin-api/api/juscite-docs/' + path, body), val = JSON.parse(res.body); if (!res.ok || val.ok === false) throw new Error(val.error || val.message || '呈报简表操作未完成'); return val }
  const act = async (work) => { setBusy(true); setError(''); setNotice(''); try { await work() } catch (e) { if (live.current) setError(e.message) } finally { if (live.current) setBusy(false) } }
  async function load() {
    if (!caseId) { setError('请先打开案件（案件编号）；简表直接读 cases 已确认事实快照'); return }
    const res = await req('/v1/dsh/plugin-api/api/juscite-cases/facts/export', { caseId }), val = JSON.parse(res.body)
    if (!res.ok || val.ok === false) throw new Error(val.error || val.message || '事实快照读取失败')
    const { snapshot: snap, list } = mapBriefClaims(val, caseId)
    setSnapshot(snap); setClaims(list); setSelected(Object.fromEntries(list.map((c) => [c.claimId, true]))); setIssues(Object.fromEntries(list.map((c) => [c.claimId, c.issue])))
    setBuildResult(null); setExportResult(null); setPreview('')
  }
  useEffect(() => { live.current = true; void act(load); return () => { live.current = false } }, [caseId])
  const build = () => act(async () => {
    const picked = claims.filter((c) => selected[c.claimId]), fids = picked.map((c) => c.fid).filter(Boolean)
    if (!fids.length) throw new Error('至少选择一条事实')
    const val = await docsRequest('brief/build', { caseId, selection: { fids, issues: picked.map((c) => ({ fid: c.fid, issue: String(issues[c.claimId] || '').trim() })).filter((r) => r.issue) } })
    setBuildResult(val); setExportResult(null); const first = (val.svg || [])[0]
    setPreview(first ? 'data:image/svg+xml;base64,' + first.contentBase64 : '')
    setNotice(`简表已生成：${val.pages} 页 / ${val.rows.length} 条事实（已落档 docs 同库 CAS）`)
  })
  const exportBrief = (formats) => act(async () => {
    if (!buildResult) throw new Error('先生成简表')
    const val = await docsRequest('brief/export', { caseId, buildId: buildResult.buildId, formats })
    setExportResult(val); const png = (val.formats?.png?.documentIds || []).find((x) => x.contentBase64)
    if (png) setPreview('data:image/png;base64,' + png.contentBase64)
    setNotice('导出：' + Object.entries(val.formats).map(([k, v]) => `${k}=${v.status}`).join('，'))
  })
  const download = (item) => {
    if (!item?.contentBase64) { setError('没有可下载的产物字节'); return }
    const mime = /\.svg$/i.test(item.filename) ? 'image/svg+xml' : /\.png$/i.test(item.filename) ? 'image/png' : /\.pdf$/i.test(item.filename) ? 'application/pdf' : 'application/octet-stream'
    downloadBase64(item.contentBase64, item.filename, mime)
  }
  return h('section', { className: 'jv-page jv-brief', 'aria-label': '呈报简表', 'data-brief-section': 'true' },
    h('header', { className: 'jv-header' }, h('div', null, h('h1', null, '呈报简表（A4 四列）'), h('p', null, '选定事实与争点生成四列呈报简表：页脚连号、红仅争点组、遗漏清单与来源限制随同次导出可观察；导出的 PDF/PNG/Word 落档 docs 同库 CAS。')), h('button', { type: 'button', disabled: busy, onClick: () => act(load) }, busy ? '处理中…' : '重新读取事实快照')),
    !caseId && h('p', { className: 'jv-empty' }, '请先输入案件编号并打开本案可视化板（或选择已绑定案件的对话）。'),
    error && h('p', { role: 'alert', className: 'jv-error' }, error), notice && h('p', { role: 'status', className: 'jv-notice' }, notice),
    snapshot && h('p', { className: 'jv-muted', 'data-snapshot-revision': String(snapshot.revision ?? '') }, `案件：${snapshot.caseTitle} · 事实快照 r${snapshot.revision ?? '?'} · ${claims.length} 条待选`),
    claims.length > 0 && h('section', { 'aria-label': '事实与争点选择' },
      claims.map((c) => h('fieldset', { key: c.claimId, 'data-claim-id': c.claimId }, h('legend', null, `${c.claimId} · ${c.item}`), h('label', { className: 'jv-check' }, h('input', { type: 'checkbox', checked: !!selected[c.claimId], 'aria-label': c.claimId + ' 选入简表', onChange: (e) => setSelected((p) => ({ ...p, [c.claimId]: e.target.checked })) }), ` 选入简表 ${c.fid}（${c.date}）`), h('label', { className: 'jv-field' }, '争点分组', h('input', { value: issues[c.claimId] || '', 'aria-label': c.claimId + ' 争点分组', maxLength: 80, onChange: (e) => setIssues((p) => ({ ...p, [c.claimId]: e.target.value })) })), h('p', { className: 'jv-muted' }, `来源：${c.source || '（未挂来源）'}${c.medium === 'image' ? ' · 读图转写（须对照原图）' : ''} · 正文：${c.content.slice(0, 60)}`))),
      h('div', { className: 'jv-actions' }, h('button', { type: 'button', className: 'jv-primary', disabled: busy, onClick: build }, busy ? '正在生成…' : '生成简表'))),
    h(BriefResults, { buildResult, exportResult, preview, busy, exportBrief, download }))
}

function parseTrialTail(stdoutTail) {
  const stages = {}
  let result = null
  for (const line of String(stdoutTail || '').split(/\r?\n/)) {
    if (line.startsWith('VIZ_STAGE ')) { try { const r = JSON.parse(line.slice(10)); stages[r.stage] = r } catch {} }
    else if (line.startsWith('VIZ_RESULT ')) { try { result = JSON.parse(line.slice(11)) } catch {} }
  }
  return { stages, result }
}

function ConfrontationRunView({ task, stages, result, preview, download }) {
  return h('div', { 'data-trial-run': task.runId },
    h('p', { role: 'status' }, '本次运行 · ' + String(task.status || '') + (task.error ? '（' + task.error + '）' : '')),
    Object.entries(stages).length > 0 && h('ul', { 'data-trial-stages': true },
      ['ingest', 'claims_count', 'check_claims', 'build_matrix', 'to_figure', 'render_main', 'rasterize', 'cross_check', 'check_figure'].map((name) => {
        const row = stages[name]
        return h('li', { key: name, 'data-stage': name, 'data-stage-status': row ? row.status : 'not_reached' }, `${name}：${row ? row.status : '未达'}`)
      })),
    result && h('div', { 'data-trial-formats': true },
      Object.entries(result.formats || {}).map(([fmt, row]) => h('p', { key: fmt, 'data-trial-format': fmt, 'data-trial-status': row.status, role: row.status === 'failed' ? 'alert' : undefined, style: row.status === 'failed' ? { color: 'var(--ds-danger)', fontWeight: 700 } : undefined },
        `${fmt}：${row.status}${row.code ? '（' + row.code + '）' : ''}${row.error ? ' · ' + row.error : ''}`)),
      result.checks && Object.entries(result.checks).map(([name, row]) => h('p', { key: 'c-' + name, 'data-trial-check': name, 'data-trial-check-status': row.status, ...(row.status === 'failed' ? { style: { color: 'var(--ds-danger)', fontWeight: 700 } } : { className: 'jv-muted' }) }, `${name}：${row.status}${row.code ? '（' + row.code + '）' : ''}`))),
    preview && h('div', { className: 'jv-canvas' }, h('img', { src: preview, alt: '对抗主图预览' })),
    (task.files || []).filter((n) => n.startsWith('out/')).length > 0 && h('div', { className: 'jv-downloads' },
      task.files.filter((n) => n.startsWith('out/')).map((n) => h('button', { type: 'button', key: n, 'data-trial-artifact': n, onClick: () => download(n) }, '下载 ' + n.split('/').at(-1)))),
    h('details', null, h('summary', null, '本次运行完整 JSON'), h('pre', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 320, overflow: 'auto' } }, JSON.stringify({ task, result }, null, 2))))
}

export function ConfrontationSection({ caseId, threadId }) {
  const [data, setData] = useState(null), [selected, setSelected] = useState(''), [requestedFormats, setRequestedFormats] = useState('2')
  const [agreed, setAgreed] = useState(false), [task, setTask] = useState(null), [preview, setPreview] = useState('')
  const [busy, setBusy] = useState(false), [starting, setStarting] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('')
  const active = task?.status === 'running', query = (runId) => new URLSearchParams({ threadId: String(threadId || ''), runId: String(runId || '') })
  const load = async () => {
    if (!caseId) { setError('请先输入案件编号/打开本案案件页（按 caseId 读取事实底稿判断）'); return }
    setBusy(true); setError(''); setNotice('')
    try {
      const res = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-cases/facts/claims?caseId=' + encodeURIComponent(caseId), 'GET')
      const val = JSON.parse(res.body || '{}')
      if (!res.ok || val.ok === false) throw new Error(val.message || val.error || val.code || '事实底稿判断读取失败')
      setData(val); if (!val.claims?.length) setNotice('本案事实底稿暂无诉请判断；先到 cases 事实底稿页填三标与来源引用。')
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  useEffect(() => { load() }, [caseId])
  useEffect(() => {
    if (!active) return
    let stopped = false, timer
    const tick = async () => { try { const v = await vizApi('viz-run/status?' + query(task.runId)); if (stopped) return; setTask(v); if (v.status === 'running') timer = setTimeout(tick, 450) } catch (e) { if (!stopped) setError(e.message) } }
    tick(); return () => { stopped = true; clearTimeout(timer) }
  }, [task?.runId, active])
  const svgName = (task?.files || []).find((n) => n.endsWith('.svg'))
  useEffect(() => {
    let stopped = false
    if (!svgName || !task?.runId) return
    vizApi('viz-run/artifact?' + query(task.runId) + '&encoding=base64&name=' + encodeURIComponent(svgName)).then((v) => { if (!stopped) setPreview('data:image/svg+xml;base64,' + v.contentBase64) }).catch((e) => { if (!stopped) setError(e.message) })
    return () => { stopped = true }
  }, [svgName, task?.runId])
  const rejection = data?.rejection || (data?.violations?.length ? { code: data.violations[0].code, message: data.violations[0].message } : null)
  const { stages, result } = parseTrialTail(task?.stdoutTail)
  const generate = async () => {
    if (!threadId) { setError('请先选择已绑定工作区的对话后再生成'); return }
    if (rejection) { setError((rejection.code || 'decisive_limit_exceeded') + ': ' + (rejection.message || rejection.error || '当前底稿不可出图')); return }
    if (!data?.trialInput) { setError('当前底稿没有可出图的判断（或事实底稿未加载）'); return }
    setStarting(true); setError(''); setNotice(''); setTask(null); setPreview('')
    try { const s = await vizApi('viz-run/start', { threadId, confirmed: agreed, skill: 'viz-trial-confrontation-master', script: 'scripts/pipeline.py', trialSpec: { matrix: data.trialInput, formats: requestedFormats } }); setTask({ runId: s.runId, status: 'running', stdoutTail: '', stderrTail: '', files: [] }); setAgreed(false) } catch (e) { setError(e.message) } finally { setStarting(false) }
  }
  const cancel = async () => { if (!task?.runId) return; try { setTask(await vizApi('viz-run/cancel', { threadId, runId: task.runId })) } catch (e) { setError(e.message) } }
  const download = async (name) => { try { const v = await vizApi('viz-run/artifact?' + query(task.runId) + '&encoding=base64&name=' + encodeURIComponent(name)); downloadBase64(v.contentBase64, name.split('/').at(-1)) } catch (e) { setError(e.message) } }
  const labelFor = { claim: '请求方', defend: '抗辩方', neutral: '中立', unknown: '未定' }, chosen = (data?.claims || []).find((c) => (selected || 'all') === 'all' || c.claimId === selected)
  return h('section', { className: 'jv-page jv-confrontation', 'aria-label': '对抗主图', 'data-confrontation-section': true },
    h('header', { className: 'jv-header' }, h('div', null, h('h1', null, '庭审对抗主图（三栏）'), h('p', null, '从事实底稿的判断三标投影生成：左=提出请求的一方·中=法院审查·右=抗辩的一方；深红只作视觉标记、不证事实，未确认不出胜率或确定结论。一条命令跑 check_claims→to_figure→render_main→check_figure→cross_check。')), h('button', { type: 'button', disabled: busy, onClick: load }, busy ? '读取中…' : '重读底稿判断')),
    !caseId && h('p', { className: 'jv-empty' }, '请先输入案件编号并打开本案可视化板（或选择已绑定案件的对话）。'),
    data && h('label', { className: 'jv-field' }, '底稿选择', h('select', { 'aria-label': '底稿选择', value: selected, onChange: (e) => setSelected(e.target.value) }, h('option', { value: '' }, `整份底稿（${data.claims.length} 条判断${data.trialInput ? '' : ' · 不可出图'}）`), data.claims.map((c) => h('option', { key: c.claimId, value: c.claimId }, `${c.claimId} · ${c.item || '（未填事项）'}${c.sourceGap ? '（缺来源）' : ''}`)))),
    data && h('div', { 'data-claims-summary': true, className: 'jv-muted' }, (data.groups || []).map((g) => h('span', { key: g.group, 'data-claim-group': g.group, style: { marginRight: 12, color: g.over ? 'var(--ds-danger)' : 'inherit', fontWeight: g.over ? 700 : 400 } }, `${g.group} · 决定性 ${g.decisive}/${g.limit || 2}${g.over ? '（>2 请裁剪）' : ''}`)), (data.excluded || []).length > 0 && h('span', { 'data-source-gaps': data.excluded.length, style: { color: 'var(--ds-danger)' } }, '缺口（不上图）：' + data.excluded.map((x) => x.claimId).join('、')), data.checkFacts && !data.checkFacts.ok && h('span', { 'data-check-facts': true, style: { color: 'var(--ds-danger)', display: 'block' } }, '措辞检查：' + data.checkFacts.violations.map((v) => v.message).join('；'))),
    chosen && h('p', { 'data-claim-detail': chosen.claimId, className: 'jv-muted' }, `${chosen.claimId} · 立场 ${labelFor[chosen.stance] || chosen.stance} · 置信分档 ${chosen.confidenceTier} · 方向 ${chosen.direction} · 来源引用 ${chosen.sourceRef || '（缺）'} · 决定性 ${chosen.decisive ? '是' : '否'}`),
    rejection && h('p', { role: 'alert', 'data-rejection': rejection.code, className: 'jv-error' }, `${rejection.code || 'decisive_limit_exceeded'}：${rejection.message || rejection.error || '当前底稿不可出图；请先裁剪/补来源引用'}`),
    h('div', { className: 'jv-actions' }, h('label', { className: 'jv-field', style: { margin: 0 } }, '交付物', h('select', { 'aria-label': '交付物格式', value: requestedFormats, disabled: active || starting, onChange: (e) => setRequestedFormats(e.target.value) }, h('option', { value: '2' }, '对抗图 SVG（默认）'), h('option', { value: '1,2' }, '分析表 Excel + 对抗图 SVG'), h('option', { value: '全部' }, '全部（Excel + SVG + PNG）'))), h('label', { className: 'jv-check' }, h('input', { type: 'checkbox', 'data-agree-confrontation': true, 'aria-label': '确认运行对抗图管线', checked: agreed, onChange: (e) => setAgreed(e.target.checked) }), '已核实本稿，同意在本机运行随包对抗图管线（不联网、不代作法律结论）'), h('button', { type: 'button', className: 'jv-primary', disabled: busy || starting || active || !agreed || !data || !!rejection, 'data-generate-confrontation': true, onClick: generate }, starting || active ? '正在生成…' : '生成三栏主图'), active && h('button', { type: 'button', disabled: false, 'data-cancel-confrontation': true, onClick: cancel }, '取消生成')),
    error && h('p', { role: 'alert', className: 'jv-error' }, error), notice && h('p', { role: 'status', className: 'jv-notice' }, notice),
    task && h(ConfrontationRunView, { task, stages, result, preview, download }))
}
