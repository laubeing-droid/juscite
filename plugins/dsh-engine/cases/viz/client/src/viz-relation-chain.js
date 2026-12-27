import React from 'react'
import { vizApi, downloadBase64 } from './viz-brief-confrontation.js'

const h = React.createElement, { useEffect, useState } = React

function ChainStageForms({ stage, busy, trimSel, setTrimSel, submitTrim, answers, rounds, styleNo, setStyleNo, effStyle, marks, setMarks, fmt, setFmt, shape, setShape, submitAnswers }) {
  return h(React.Fragment, null,
    stage?.phase === 'trim' && h('fieldset', { 'data-trim-form': true, disabled: busy },
      h('legend', null, '第〇轮裁剪 · 留哪' + (stage.q.what === 'node' ? `几个模块（至多 ${stage.q.limit} 个）` : `几条关系（至多 ${stage.q.limit} 条）`)),
      stage.q.options.map((o) => h('label', { key: o.id, className: 'jv-check' },
        h('input', { type: 'checkbox', 'data-trim-option': o.id, checked: trimSel.includes(String(o.no)), onChange: (e) => setTrimSel((p) => (e.target.checked ? [...p, String(o.no)] : p.filter((x) => x !== String(o.no)))) }),
        `${o.suggested ? '★' : '　'} ${o.no} ${o.label}`)),
      h('div', { className: 'jv-actions' },
        h('button', { type: 'button', 'data-trim-submit': true, disabled: busy || !trimSel.length, onClick: () => submitTrim(trimSel.join(',')) }, '提交裁剪并继续'),
        h('button', { type: 'button', disabled: busy, onClick: () => submitTrim('全部') }, '全部保留（会慢很多）'))),
    stage?.phase === 'ask' && rounds && h('fieldset', { 'data-ask-form': true, disabled: busy },
      h('legend', null, '交互问轮'),
      !answers?.style && h('div', { role: 'radiogroup', 'aria-label': '交付对象' }, rounds.style.options.map((o) => h('label', { key: o.id, className: 'jv-check' },
        h('input', { type: 'radio', name: 'chain-style', 'data-style-option': o.id, checked: styleNo === String(o.no), onChange: () => setStyleNo(String(o.no)) }),
        `${o.no} ${o.who}${o.use ? '（' + o.use + '）' : ''}→ ${o.style}`))),
      answers?.style && h('p', { className: 'jv-muted' }, `风格已记录为「${answers.style}」，不再重复问。`),
      effStyle === '奇川风' && h('div', null, h('p', null, '深红标在哪里？至多两处；不选即「无（使用者未指定）」。'),
        rounds.emphasis.options.map((o) => h('label', { key: o.id, className: 'jv-check' },
          h('input', { type: 'checkbox', 'data-mark-option': o.id, checked: marks.includes(String(o.no)), onChange: (e) => setMarks((p) => (e.target.checked ? [...p, String(o.no)] : p.filter((x) => x !== String(o.no)))) }),
          `${o.no} ${o.label}`))),
      h('label', { className: 'jv-field' }, '格式', h('select', { 'data-chain-fmt': true, value: fmt, onChange: (e) => setFmt(e.target.value) },
        h('option', { value: 'svg,pptx' }, 'SVG + PPTX（默认）'), h('option', { value: 'svg' }, '仅 SVG'), h('option', { value: 'svg,png' }, 'SVG + PNG'), h('option', { value: 'svg,png,pptx,vsdx,drawio' }, '全部五种'))),
      h('label', { className: 'jv-field' }, '版式', h('select', { 'data-chain-shape': true, value: shape, onChange: (e) => setShape(e.target.value) },
        h('option', { value: 'auto' }, '竖版（按读法排）'), h('option', { value: 'wide' }, '横版（16:9 课件页）'))),
      h('div', { className: 'jv-actions' }, h('button', { type: 'button', 'data-chain-go': true, disabled: busy, onClick: submitAnswers }, '提交答案并出图'))))
}

function ChainProductsView({ products, steps, jsonOpen, setJsonOpen, download }) {
  const other = products.files.filter((f) => ![products.trace, products.delivery, products.fingerprint].includes(f))
  return h('section', { 'aria-label': '全链产物', 'data-chain-products': true },
    products.isDraft
      ? h('p', { role: 'alert', 'data-draft-banner': true, style: { background: '#FDF6E3', border: '1px solid #d97706', padding: '6px 10px', borderRadius: '6px' } }, '草稿/partial，未过判据：产物可下载查看；判据全部通过才定稿交付')
      : h('p', { role: 'status', 'data-final-banner': true }, '判据全部通过，可定稿交付'),
    h('p', { 'data-delivered': true }, '交付：' + (products.delivered || '（无）')),
    products.undelivered.map((u) => h('p', { key: u.fmt, 'data-undelivered': u.fmt }, `未交付：${u.fmt} — ${u.why}`)),
    products.echecks.map((e) => h('p', { key: e.fmt, 'data-echec': e.fmt }, `导出物判据 ${e.fmt}：${e.ok ? '通过' : '未过'}`)),
    products.route && h('p', { className: 'jv-muted', 'data-route-line': true }, products.route),
    products.layout && h('p', { className: 'jv-muted', 'data-layout-line': true }, products.layout),
    h('div', { className: 'jv-actions' },
      products.trace && h('button', { type: 'button', 'data-dl-trace': true, onClick: () => download(products.trace) }, '下载出处索引'),
      products.delivery && h('button', { type: 'button', 'data-dl-delivery': true, onClick: () => download(products.delivery) }, '下载交付说明'),
      products.fingerprint && h('button', { type: 'button', 'data-dl-fingerprint': true, onClick: () => download(products.fingerprint) }, '下载指纹'),
      other.map((f) => h('button', { type: 'button', key: f, onClick: () => download(f) }, '下载 ' + f.split('/').at(-1)))),
    products.preview && h('img', { alt: '全链关系图预览', src: products.preview, style: { maxWidth: '100%' } }),
    h('div', { className: 'jv-actions' }, h('button', { type: 'button', 'data-chain-json': true, onClick: () => setJsonOpen((v) => !v) }, jsonOpen ? '收起全链完整 JSON' : '展开全链完整 JSON')),
    jsonOpen && h('pre', { 'data-chain-json-pre': true, style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 320, overflow: 'auto' } }, JSON.stringify({ steps, make: products }, null, 2)))
}

async function runMakeStage(startWait, query, rel, choiceRunId, ans, key, last, threadId, setProducts, setNotice, setLast, setError) {
  const rec = await startWait('make 全链（布局→渲染→风格→格式→G/E→trace/指纹/交付说明）', {
    skill: 'viz-legal-relation-master', script: 'scripts/make.py',
    args: ['@material:' + rel, '--out', 'out', '--choice', '@material:viz-runs/' + choiceRunId + '/choice.json', '--formats', ans.fmt, '--shape', ans.shape, '--name', 'chain'],
  })
  const tail = String(rec.stdoutTail || ''), files = rec.files || [], layout = (tail.match(/布局：[^\n]*/) || [])[0] || ''
  const pick = (s) => files.find((f) => f.endsWith(s)) || null
  const product = {
    runId: rec.runId, files, layout, isDraft: /draft: true/.test(tail),
    trace: pick('-trace.json'), delivery: pick('-delivery.txt'), fingerprint: pick('-fingerprint.json'),
    delivered: (tail.match(/^交付：(.+)$/m) || [])[1] || '',
    undelivered: [...tail.matchAll(/^未交付：([^，]+)，(.+)$/gm)].map((m) => ({ fmt: m[1].trim(), why: m[2].trim() })),
    echecks: [], route: '',
  }
  const checksName = pick('-checks.txt')
  if (checksName) try {
    const b64 = (await vizApi('viz-run/artifact?' + query(rec.runId) + '&encoding=base64&name=' + encodeURIComponent(checksName))).contentBase64
    const ct = new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))
    product.echecks = [...ct.matchAll(/^\[导出物判据 (\w+)\] (通过|未过)$/gm)].map((m) => ({ fmt: m[1], ok: m[2] === '通过' }))
    product.route = (ct.match(/^\[路线判据\].*$/m) || [])[0] || ''
  } catch (e) { setError(e.message) }
  const svg = files.find((f) => f.startsWith('out/') && f.endsWith('.svg'))
  if (svg) try { product.preview = 'data:image/svg+xml;base64,' + (await vizApi('viz-run/artifact?' + query(rec.runId) + '&encoding=base64&name=' + encodeURIComponent(svg))).contentBase64 } catch (e) { setError(e.message) }
  setProducts(product)
  if (last && last.key === key) setNotice(last.layoutLine === layout ? `同输入重跑：布局结果与上次一致（上次 ${last.runId.slice(0, 8)}）` : '同输入重跑：布局与上次不同，请核对材料')
  const next = { key, runId: rec.runId, layoutLine: layout }
  setLast(next); try { localStorage.setItem('juscite-relation-chain-last:' + threadId, JSON.stringify(next)) } catch {}
}

function RelationFullChain({ threadId, draft, agreed, agree, budget }) {
  const [steps, setSteps] = useState([]), [stage, setStage] = useState(null), [busy, setBusy] = useState(false)
  const [trimSel, setTrimSel] = useState([]), [marks, setMarks] = useState([]), [fmt, setFmt] = useState('svg,pptx'), [shape, setShape] = useState('auto'), [styleNo, setStyleNo] = useState('4')
  const [dropped, setDropped] = useState(''), [products, setProducts] = useState(null), [error, setError] = useState(''), [notice, setNotice] = useState(''), [jsonOpen, setJsonOpen] = useState(false)
  const store = 'juscite-relation-chain:' + threadId
  const [answers, setAnswers] = useState(() => { try { return JSON.parse(localStorage.getItem(store) || 'null') } catch { return null } })
  const [last, setLast] = useState(() => { try { return JSON.parse(localStorage.getItem('juscite-relation-chain-last:' + threadId) || 'null') } catch { return null } })
  const query = (runId) => new URLSearchParams({ threadId, runId })
  const setStep = (runId, patch) => setSteps((p) => p.map((r) => (r.runId === runId ? { ...r, ...patch } : r)))
  async function startWait(label, body) {
    const started = await vizApi('viz-run/start', { threadId, confirmed: true, timeoutSeconds: Number(budget), ...body })
    setSteps((p) => [...p, { label, runId: started.runId, status: 'running', tail: '' }])
    for (;;) {
      const v = await vizApi('viz-run/status?' + query(started.runId))
      setStep(started.runId, { status: v.status, tail: String(v.stdoutTail || '') + (v.stderrTail ? '\n' + v.stderrTail : ''), error: v.error })
      if (v.status !== 'running') {
        if (v.status !== 'done') {
          const tail = String(v.stderrTail || v.stdoutTail || '').trim().split(/\r?\n/).filter(Boolean).at(-1) || ''
          throw new Error(`${label}未完成：${v.error || v.status}${tail ? ' · ' + tail : ''}`)
        }
        return v
      }
      await new Promise((r) => setTimeout(r, 600))
    }
  }
  const askJson = (rec, what) => { const l = String(rec.stdoutTail || '').split(/\r?\n/).find((x) => x.startsWith('ASK_JSON ')); if (!l) throw new Error(what + '没有返回问题清单（ASK_JSON 缺失）'); return JSON.parse(l.slice(9)) }
  const askStage = async (rel) => { const rec = await startWait('交互问轮（风格/强调/格式）', { skill: 'viz-legal-relation-master', script: 'scripts/ask.py', args: ['ask', '@material:' + rel] }); setStage({ phase: 'ask', rel, q: askJson(rec, '交互问轮') }); setMarks([]); setFmt('svg,pptx'); setShape('auto'); setStyleNo('4') }
  const trimStage = async (rel) => { const rec = await startWait('第〇轮裁剪问轮', { skill: 'viz-legal-relation-master', script: 'scripts/ask.py', args: ['trim', '@material:' + rel] }); const q = askJson(rec, '第〇轮裁剪'); if (q.options) { setTrimSel([]); setStage({ phase: 'trim', rel, q }); return } await askStage(rel) }
  const beginChain = async () => { setError(''); setNotice(''); setProducts(null); setSteps([]); setStage(null); setJsonOpen(false); setBusy(true); agree(false); try { const rec = await startWait('落档与规模判断', { relationSpec: { ...JSON.parse(draft), planOnly: true, slug: 'chain' } }); await trimStage('viz-runs/' + rec.runId + '/relation.json') } catch (e) { setError(e.message) } finally { setBusy(false) } }
  const submitTrim = async (keep) => { if (!stage?.q) return; setBusy(true); try { const rec = await startWait('第〇轮裁剪确认', { skill: 'viz-legal-relation-master', script: 'scripts/ask.py', args: ['trim', '@material:' + stage.rel, stage.q.what === 'node' ? '--keep' : '--keep-edges', keep, '--out', 'trimmed.json'] }); const m = String(rec.stdoutTail || '').match(/未入图累计[^\n]*/); if (m) setDropped(m[0]); setStage(null); await trimStage('viz-runs/' + rec.runId + '/trimmed.json') } catch (e) { setError(e.message) } finally { setBusy(false) } }
  const submitAnswers = async () => {
    if (!stage?.q) return; setBusy(true)
    try {
      const rounds = Object.fromEntries(stage.q.rounds.map((r) => [r.kind, r])), style = answers?.style || rounds.style.options.find((o) => String(o.no) === styleNo)?.style
      if (!style) throw new Error('请选择交付对象（风格）')
      const rec = await startWait('resolve 出 choice', { skill: 'viz-legal-relation-master', script: 'scripts/ask.py', args: ['resolve', '@material:' + stage.rel, '--style', style, ...(style === '奇川风' && marks.length ? ['--mark', marks.join(',')] : []), '--formats', fmt, '--out', 'choice.json'] })
      const line = String(rec.stdoutTail || '').split(/\r?\n/).find((l) => l.startsWith('{"style"')), choice = line ? JSON.parse(line) : null
      const ans = { style, label: choice?.label || '', fmt, shape, runId: rec.runId }
      setAnswers(ans); try { localStorage.setItem(store, JSON.stringify(ans)) } catch {}
      const key = JSON.stringify([draft.trim(), ans.style, ans.fmt, ans.shape])
      if (last && last.key === key) setNotice(`同输入重跑：上次成功 runId ${last.runId.slice(0, 8)}，布局结果应与上次一致`)
      await runMakeStage(startWait, query, stage.rel, rec.runId, ans, key, last, threadId, setProducts, setNotice, setLast, setError)
      setStage(null)
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  const download = async (name) => { try { const d = await vizApi('viz-run/artifact?' + query(products.runId) + '&encoding=base64&name=' + encodeURIComponent(name)); downloadBase64(d.contentBase64, name.split('/').at(-1)) } catch (e) { setError(e.message) } }
  const cancelActive = async () => { const r = [...steps].reverse().find((s) => s.status === 'running'); if (r) try { await vizApi('viz-run/cancel', { threadId, runId: r.runId }) } catch (e) { setError(e.message) } }
  const rounds = stage?.phase === 'ask' ? Object.fromEntries(stage.q.rounds.map((r) => [r.kind, r])) : null
  const effStyle = answers?.style || (rounds ? rounds.style.options.find((o) => String(o.no) === styleNo)?.style : null)
  return h('div', { 'data-fullchain': 'true', 'aria-label': '一条命令全链' },
    h('div', { className: 'jv-actions' }, h('button', { type: 'button', 'data-fullchain-start': true, disabled: !threadId || !agreed || busy, onClick: beginChain }, '一条命令全链'), busy && h('button', { type: 'button', 'data-fullchain-cancel': true, onClick: cancelActive }, '取消当前阶段'), !threadId && h('span', { className: 'jv-muted' }, '请先选择已绑定工作区的对话。')),
    answers?.style && h('p', { className: 'jv-muted', 'data-recorded-style': answers.style }, `当前选择：风格 ${answers.style}${answers.label && !answers.label.startsWith('无（') ? ' · 强调 ' + answers.label : ' · 强调 无（使用者未指定）'} · 格式 ${answers.fmt} · 版式 ${answers.shape}`, ' ', h('button', { type: 'button', onClick: () => { setAnswers(null); try { localStorage.removeItem(store) } catch {} }, style: { fontSize: 12 } }, '清除已记录选择')),
    dropped && h('p', { className: 'jv-muted', 'data-dropped': true }, dropped),
    notice && h('p', { role: 'status', 'data-chain-notice': true }, notice),
    error && h('p', { role: 'alert', 'data-chain-error': true }, error),
    h(ChainStageForms, { stage, busy, trimSel, setTrimSel, submitTrim, answers, rounds, styleNo, setStyleNo, effStyle, marks, setMarks, fmt, setFmt, shape, setShape, submitAnswers }),
    steps.length > 0 && h('div', { 'data-chain-steps': true }, steps.map((s) => h('p', { key: s.runId, role: 'status', 'data-step': s.label, 'data-step-status': s.status }, `${s.label} · ${s.runId.slice(0, 8)} · ${s.status === 'running' ? '运行中' : s.status === 'done' ? '完成' : s.status + (s.error ? '（' + s.error + '）' : '')}`))),
    products && h(ChainProductsView, { products, steps, jsonOpen, setJsonOpen, download }))
}

function measureDraftScale(draft) {
  try {
    const parsed = JSON.parse(draft), ns = Array.isArray(parsed?.nodes) ? parsed.nodes : [], es = Array.isArray(parsed?.edges) ? parsed.edges : [], deg = {}
    for (const e of es) { deg[e?.from] = (deg[e?.from] || 0) + 1; deg[e?.to] = (deg[e?.to] || 0) + 1 }
    return { n: ns.length, maxdeg: Math.max(0, ...Object.values(deg)) }
  } catch { return { n: 0, maxdeg: 0 } }
}

export function RelationWorkbenchSection({ threadId, title, entities, relations, close }) {
  const [task, setTask] = useState(null), [error, setError] = useState(''), [starting, startPending] = useState(false)
  const [agreed, agree] = useState(false), [budget, setBudget] = useState('300'), [draft, setDraft] = useState(''), [preview, setPreview] = useState('')
  const active = task?.status === 'running', query = (runId) => new URLSearchParams({ threadId, runId })
  const loadInput = () => { setDraft(JSON.stringify({ title: title || '关系图', nodes: entities.map((n) => ({ id: n.id, name: n.label, kind: n.kind === 'property' ? '客体' : '主体' })), edges: relations.map((r) => ({ from: r.source, to: r.target, label: r.label })) }, null, 2)); agree(false) }
  useEffect(() => { loadInput() }, [])
  const scale = measureDraftScale(draft), outOfTable = scale.n > 16 || scale.maxdeg > 12
  const file = async (runId, name) => (await vizApi('viz-run/artifact?' + query(runId) + '&encoding=base64&name=' + encodeURIComponent(name))).contentBase64
  useEffect(() => {
    if (!active) return
    let stopped = false, timer
    const tick = async () => { try { const v = await vizApi('viz-run/status?' + query(task.runId)); if (stopped) return; setTask(v); if (v.status === 'running') timer = setTimeout(tick, 600) } catch (e) { if (!stopped) setError(e.message) } }
    tick(); return () => { stopped = true; clearTimeout(timer) }
  }, [task?.runId, active])
  useEffect(() => {
    let stopped = false; const svg = task?.files?.find((n) => n.endsWith('.svg'))
    if (svg) file(task.runId, svg).then((d) => { if (!stopped) setPreview('data:image/svg+xml;base64,' + d) }).catch((e) => { if (!stopped) setError(e.message) })
    return () => { stopped = true }
  }, [task?.runId, task?.status])
  const act = async (fn) => { setError(''); try { await fn() } catch (e) { setError(e.message) } }
  const solve = async (planOnly) => { startPending(true); try { const r = await vizApi('viz-run/start', { threadId, confirmed: agreed, relationSpec: { ...JSON.parse(draft), planOnly }, timeoutSeconds: Number(budget) }); setPreview(''); setTask({ ...r, status: 'running' }) } finally { startPending(false); agree(false) } }
  const download = async (name) => downloadBase64(await file(task.runId, name), name)
  const r = task?.relation, index = r?.index, stage = task?.stdoutTail?.split('\n').filter((l) => /^(INDEX|SOLVE|GUARD|REPAIR)/.test(l)).at(-1)
  return h('section', { 'aria-label': '关系求解工作台' },
    h('h2', null, '关系求解工作台'),
    h('p', null, '下方关系视图保留原底稿。可在副本内调整节点和连线。相同两点多条关系请保留当前视图，或核实后经真实客体拆线、合并标注。请勿虚构客体。'),
    h(RelationFullChain, { threadId, draft, agreed, agree, budget }),
    h('fieldset', { disabled: starting || active },
      h('button', { onClick: loadInput }, '从当前关系视图重新取数'),
      h('label', { className: 'jv-field' }, '主体与关系副本 JSON', h('textarea', { rows: 12, value: draft, onChange: (e) => { setDraft(e.target.value); agree(false) } })),
      outOfTable && h('p', { role: 'note' }, `当前草稿规模：节点 ${scale.n}、单主体最多关系 ${scale.maxdeg}。超出布局索引表（节点>16 或单主体关系>12，含节点>17 或 maxdeg>13）时将走具名超范围分支 relation_out_of_range，不冒已穷举；请按争点拆图，或返回当前关系视图。`),
      h('label', null, '时限（秒）', h('input', { type: 'number', min: 5, max: 1800, value: budget, onChange: (e) => { setBudget(e.target.value); agree(false) } })),
      h('label', { className: 'jv-check' }, h('input', { type: 'checkbox', checked: agreed, onChange: (e) => agree(e.target.checked) }), '已核实本次输入，同意在本机运行随包关系图脚本'),
      !threadId && h('p', null, '请先选择已绑定工作区的对话。'),
      h('button', { disabled: !threadId || !agreed, onClick: () => act(() => solve(true)) }, '仅查表'),
      h('button', { disabled: !threadId || !agreed, onClick: () => act(() => solve(false)) }, '求解'),
      h('button', { onClick: close }, '返回当前关系视图')),
    error && h('p', { role: 'alert' }, error),
    task && h('div', null,
      h('p', { role: 'status' }, `本次提交 · ${task.status} ${active ? task.stage || stage || '查表中' : task.error || ''}`),
      active && h('button', { onClick: () => act(async () => setTask(await vizApi('viz-run/cancel', { threadId, runId: task.runId }))) }, '取消求解'),
      index?.n && h('p', null, [index.source || '未命中', '节点 ' + index.n, '最大度 ' + index.maxdeg, '边 ' + index.edgecount, index.coarseKey, index.note, r.elapsedMs + ' ms', r.cacheHit ? '复用布局' : ''].filter(Boolean).join(' · ')),
      task.error && h('p', { role: 'alert' }, '未通过，请核实明细。未过检的图仅为草稿。超范围或有孤立点时请按争点拆图，或返回当前关系视图。'),
      ...[...r?.repairs || []].map((row) => h('p', { key: row.tier }, `${row.tier} · ${row.reasons} · ${row.elapsedMs} ms · 交叉 ${row.cross}`)),
      preview && h('img', { alt: '本次关系图预览', src: preview, style: { maxWidth: '100%' } }),
      ...[...task.files || []].map((name) => h('button', { key: name, onClick: () => act(() => download(name)) }, '下载 ' + name)),
      h('ul', null, ...[...r?.checks || []].map((row) => h('li', { key: row.name }, `${row.name} · ${row.warn ? '提示' : row.ok ? '通过' : '失败'} · ${row.msg}`))),
      h('details', null, h('summary', null, '本次运行完整 JSON'), h('pre', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, JSON.stringify(task, null, 2)))))
}
