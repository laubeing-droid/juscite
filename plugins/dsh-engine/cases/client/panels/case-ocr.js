/* Extracted panel module: case-ocr.js (decomposed into <=60L sub-components). */
import { OcrPage, engineNames, ocrPages, relativeMaterial, runningOcr } from './panel-group-01.js'
import { button, color, control, h, ocrRow, ocrState, ocrText, useEffect, useRef, useState } from './shared-ui.js'

const option = (value, title = value, disabled = false) => h('option', { key: value, value, disabled }, title)
const toggle = (title, checked, update, disabled = false) => h('label', null, h('input', { type: 'checkbox', checked, disabled, onChange: (e) => update(e.target.checked) }), ' ' + title)
const remote = (name) => ['vision', 'user-endpoint'].includes(name)
const countOf = (v) => (Array.isArray(v) ? v.length : v ?? '—')
const NUM_ATTR = { type: 'number', min: 0, step: 1, style: { ...control, width: 90 } }

function OcrProbeDetails({ names, waived, setWaived, report, setReport, probe, busy }) {
  return h('details', null, h('summary', null, '本机摄入探测 · ' + names.length + ' 件'),
    h('p', null, '已豁免的材料不计入已读或未读。'),
    names.map((p) => h('div', { key: p }, toggle('豁免 ' + p, waived.includes(p), (v) => { setReport(null); setWaived(v ? [...waived, p] : waived.filter((n) => n !== p)) }))),
    button('摄入探测', probe, busy || !names.length),
    report && h('div', null,
      h('p', null, `已读 ${countOf(report.read)} · 未读 ${countOf(report.unread)} · 豁免 ${countOf(report.waived)}`),
      report.cancelled && h('p', { role: 'alert' }, '探测已取消，仅列出已处理的材料。'),
      report.visualPages != null && h('p', null, '待看图核验 ' + report.visualPages + ' 页'),
      report.sources.map((s) => h('details', { key: s.sourceId || s.name },
        h('summary', null, `${s.name} · ${s.readStatus} · ${s.sourceId || ''}`),
        s.error && h('p', { role: 'alert' }, s.error),
        s.pages.map((p) => h('div', { key: p.page }, `第 ${p.page} 页 · ${p.status} · ${p.readStatus}${p.dpi ? ' · ' + p.dpi + ' dpi' : ''}`,
          p.preview && h('img', { alt: '摄入预览第 ' + p.page + ' 页', loading: 'lazy', style: { display: 'block', maxWidth: '100%' }, src: 'data:image/png;base64,' + p.preview }),
          p.text && h('pre', { style: ocrText }, p.text)))))))
}

function OcrEngineConfig({ config, choices, endpoint, setEndpoint, reset, save, setError, busy, token, google }) {
  const password = (key, label, ref, configured) => h('div', { style: ocrRow },
    h('label', null, label + (configured ? '（已配置）' : '（未配置）'), h('input', { style: control, ref, type: 'password', autoComplete: 'off', 'aria-label': label })),
    button('保存' + label, () => { if (ref.current.value) save({ [key]: ref.current.value }); else setError('请先填写' + label) }, busy),
    button('删除' + label, () => save({ [key]: '' }), busy || !configured))
  return h('details', { style: { marginTop: 10 } }, h('summary', null, '全局引擎与凭据 · ' + engineNames[config.defaultEngine]),
    h('div', { style: ocrRow }, h('label', null, '全局默认引擎 ', h('select', { style: control, 'aria-label': '全局默认引擎', value: config.defaultEngine, onChange: (e) => save({ defaultEngine: e.target.value }) }, choices)), button('恢复本机默认', () => save({ defaultEngine: 'local' }), busy)),
    config.engines.map((e) => h('div', { key: e.id }, `${engineNames[e.id]} · ${e.available ? '可用' : '不可用'} ${e.message || ''}`)),
    h('div', { style: ocrRow },
      h('input', { style: { ...control, flex: '1 1 240px' }, value: endpoint, autoComplete: 'off', placeholder: 'HTTPS 服务地址', 'aria-label': '服务地址', onChange: (e) => { reset(); setEndpoint(e.target.value) } }),
      button('保存地址', () => (/[?#@]/.test(endpoint) ? setError('服务地址不能包含凭据、参数或片段') : save({ endpoint: endpoint.trim() })), busy || !endpoint.trim()),
      button('删除地址', () => save({ endpoint: '' }), busy || !config.endpoint)),
    password('token', '服务令牌', token, config.tokenConfigured),
    password('googleKey', 'Google 密钥', google, config.googleConfigured))
}

function OcrParamsControls({ names, path, setChosen, config, choices, params, setParams, engine, consent, setConsent, reset, start, available, loaded, busy }) {
  const field = (key, title, options, attrs = {}) => h('label', { key }, title + ' ', options ? h('select', { 'aria-label': title, value: params[key], style: { ...control, maxWidth: '100%' }, onChange: (e) => { reset(); setParams({ ...params, [key]: e.target.value }) }, ...attrs }, options) : h('input', { 'aria-label': title, value: params[key], style: { ...control, maxWidth: '100%' }, onChange: (e) => { reset(); setParams({ ...params, [key]: e.target.value }) }, ...attrs }))
  const ext = remote(engine), type = ext ? 'external' : 'google', dest = engine === 'user-endpoint' ? config?.endpoint : engine === 'vision' ? '本机视觉模型' : 'Google Vision'
  return h('div', null,
    h('div', { style: ocrRow },
      h('label', null, '识别材料 ', h('select', { style: { ...control, maxWidth: '100%' }, 'aria-label': '识别材料', value: path || '', onChange: (e) => { setChosen(e.target.value); reset() } }, names.length ? names.map((p) => option(p)) : option('', '请先选择材料'))),
      field('engine', '单件引擎', [option('default', '跟随默认 · ' + (engineNames[config?.defaultEngine] || '—')), choices]),
      button('恢复跟随默认', () => { reset(); setParams({ ...params, engine: 'default' }) }, params.engine === 'default')),
    h('div', { style: ocrRow },
      field('pages', '识别页码', null, { placeholder: '全部或 1,3-5', style: { ...control, width: 130 } }),
      field('dpi', '分辨率', null, { ...NUM_ATTR, min: 72, max: 600 }), 'dpi',
      field('language', '语言', ['chi_sim+eng', 'chi_sim', 'eng'].map((v) => option(v)), engine === 'pp-ocrv6' ? { value: 'chi_sim+eng', disabled: true } : {}),
      field('psm', 'Tesseract PSM', [3, 4, 5, 6, 7, 8, 9, 10, 11, 13].map((v) => option(v)), { disabled: engine !== 'local' }),
      field('priority', '优先级', [option('user-active', '前台'), option('background', '后台')]),
      toggle('移除页眉页脚', params.removeHeaders, (v) => { reset(); setParams({ ...params, removeHeaders: v }) }),
      toggle('裁剪区域（像素）', params.crop, (v) => { reset(); setParams({ ...params, crop: v }) })),
    params.crop && h('div', { style: ocrRow }, field('x', '左', null, NUM_ATTR), field('y', '上', null, NUM_ATTR), field('width', '宽', null, { ...NUM_ATTR, min: 1 }), field('height', '高', null, { ...NUM_ATTR, min: 1 })),
    h('div', { style: ocrRow },
      toggle('本次识别' + (ext ? '允许外发至 ' : '允许本机失败后回退至 ') + dest, consent === type, (c) => setConsent(c ? type : ''), !ext && !config?.googleConfigured),
      button('开始 OCR', start, !loaded || busy || !path || !available(engine) || (ext && consent !== 'external')),
      config && !available(engine) && '引擎不可用，请检查全局配置。'))
}

function useOcrPolling({ jobs, busy, caseId, wcall, generation, setJobs, setReport, setLoaded, setConfig, reset, setPollError, setNotice }) {
  useEffect(() => {
    const pending = jobs.filter(runningOcr)
    if (!pending.length || busy) return
    const seq = generation.current
    const poll = async () => {
      const replies = await Promise.allSettled(pending.map((j) => wcall('/materials/job?id=' + encodeURIComponent(j.id) + '&caseId=' + encodeURIComponent(caseId))))
      if (seq !== generation.current) return
      if (replies.some((r) => [401, 403].includes(r.reason?.status))) { setJobs([]); setReport(null); setLoaded(false); setConfig(null); reset(); setPollError('当前无权读取 OCR 作业，请重新取得授权后刷新。'); return }
      const updates = new Map(), notes = []
      replies.forEach((reply, i) => {
        const item = reply.value?.job
        if (item?.caseId !== caseId || item.id !== pending[i].id) return
        updates.set(item.id, item)
        if (!runningOcr(item)) notes.push(`${item.path} · ${ocrState[item.status]} · 缺页 ${item.missing.length}`)
      })
      setPollError(updates.size === pending.length ? '' : '进度更新失败，正在重试')
      if (notes.length) setNotice(notes.join('；'))
      setJobs((old) => old.map((j) => updates.get(j.id) || j))
    }
    const timer = setTimeout(poll, 1200)
    return () => { clearTimeout(timer); generation.current++ }
  }, [jobs, busy])
}

export function CaseOcr({ caseId, wcall, initial }) {
  const [config, setConfig] = useState(null), [endpoint, setEndpoint] = useState(''), [paths, setPaths] = useState(''), [chosen, setChosen] = useState('')
  const [waived, setWaived] = useState([]), [report, setReport] = useState(null), [loaded, setLoaded] = useState(false), [jobs, setJobs] = useState([])
  const [id, setId] = useState(''), [busy, setBusy] = useState(false), [notice, setNotice] = useState(''), [error, setError] = useState(''), [pollError, setPollError] = useState('')
  const [params, setParams] = useState({ engine: 'default', pages: '', dpi: 300, language: 'chi_sim+eng', psm: 6, priority: 'user-active', removeHeaders: false, crop: false, x: 0, y: 0, width: '', height: '' })
  const token = useRef(null), google = useRef(null), generation = useRef(0), [consent, setConsent] = useState(''), [retryConsent, setRetryConsent] = useState('')
  const names = [...new Set(paths.split(/\r?\n/).map((p) => p.trim()).filter(Boolean))], path = names.includes(chosen) ? chosen : names[0], job = jobs.find((j) => j.id === id) || jobs[0]
  const suggestions = [...new Set([...(Array.isArray(initial?.jobs) ? initial.jobs : []).flatMap((j) => (Array.isArray(j?.items) ? j.items : []).map((i) => i?.path)), ...(Array.isArray(jobs) ? jobs : []).map((j) => j?.path)].filter(relativeMaterial))]
  const engines = '/materials/ocr/engines', applyConfig = (v) => { setConfig(v); setEndpoint(v.endpoint || '') }, reset = () => { setConsent(''); setRetryConsent('') }
  useEffect(() => { let a = true; wcall(engines).then((d) => { if (a) applyConfig(d) }).catch(() => { if (a) setError('无法读取 OCR 引擎配置') }); return () => { a = false; generation.current++ } }, [])
  useEffect(() => { if (initial) { setJobs((initial.ocrJobs || []).filter((j) => j.caseId === caseId)); setLoaded(true) } }, [initial])
  useOcrPolling({ jobs, busy, caseId, wcall, generation, setJobs, setReport, setLoaded, setConfig, reset, setPollError, setNotice })
  const run = async (fn, secret = false) => { generation.current++; setBusy(true); setError(''); setNotice(''); setPollError(''); reset(); try { await fn() } catch (e) { setError(secret ? '引擎配置未保存，请检查权限、服务地址与凭据。' : e.message) } finally { setBusy(false) } }
  const reload = () => run(async () => { applyConfig(await wcall(engines)); setJobs(((await wcall('/materials/jobs?caseId=' + encodeURIComponent(caseId))).ocrJobs || []).filter((j) => j.caseId === caseId)); setLoaded(true) })
  const save = (change) => run(async () => { token.current.value = google.current.value = ''; await wcall(engines, { ...change, version: config.version }); applyConfig(await wcall(engines)); setNotice('引擎配置已保存') }, true)
  const effective = (eng) => (eng === 'default' ? config?.defaultEngine : eng), engine = effective(params.engine), retryEngine = effective(job?.options?.engine), available = (n) => config?.engines.find((e) => e.id === n)?.available
  const acceptJob = (item) => { if (!item || item.caseId !== caseId) throw new Error('作业与案件不匹配'); setJobs((old) => [item, ...old.filter((j) => j.id !== item.id)]); setId(item.id); setNotice(`${item.path} · ${ocrState[item.status]}`) }
  const start = () => run(async () => {
    const { pages, dpi, crop, x, y, width, height, psm, language, ...rest } = params
    if (!relativeMaterial(path)) throw new Error('请选择案卷内的相对路径')
    if (!Number.isInteger(+dpi) || +dpi < 72 || +dpi > 600) throw new Error('分辨率需为 72 至 600 的整数')
    const ocr = { ...rest, version: config.version, pages: ocrPages(pages), dpi: +dpi, psm: +psm, language: engine === 'pp-ocrv6' ? 'chi_sim+eng' : language, allowExternal: remote(engine) && consent === 'external', allowGoogle: !remote(engine) && consent === 'google' }
    if (crop) { if (![x, y, width, height].every((n) => n !== '' && Number.isSafeInteger(+n) && +n >= 0 && +n <= 40000) || !+width || !+height) throw new Error('裁剪坐标需要非负整数，宽和高必须大于 0，最大 40000。'); ocr.crop = { x: +x, y: +y, width: +width, height: +height, unit: 'px' } }
    acceptJob((await wcall('/materials/jobs', { caseId, paths: [path], ocr })).job)
  })
  const retry = (page) => run(async () => acceptJob((await wcall('/materials/retry', { caseId, id: job.id, page, version: config.version, allowExternal: remote(retryEngine) && retryConsent === 'external', allowGoogle: !remote(retryEngine) && retryConsent === 'google' })).job))
  const probe = () => run(async () => { setReport(null); if (!names.every(relativeMaterial)) throw new Error('仅支持本案相对路径'); setReport(await wcall('/intake/probe', { caseId, paths: names, waived })) })
  const choices = config?.engines.map((e) => option(e.id, engineNames[e.id] + (e.available ? '' : '（不可用）'), !e.available))
  const changePaths = (v) => { setPaths(v); setReport(null); setWaived([]); setChosen(''); reset() }
  const canRetry = job && ['partial', 'failed', 'stopped'].includes(job.status), retryDisabled = busy || !available(retryEngine) || (remote(retryEngine) && retryConsent !== 'external')
  const rExt = remote(retryEngine), rType = rExt ? 'external' : 'google', rDest = retryEngine === 'user-endpoint' ? config?.endpoint : retryEngine === 'vision' ? '本机视觉模型' : 'Google Vision'
  return h('section', { 'data-case-ocr': true, style: { margin: '12px 0', overflowWrap: 'anywhere' } },
    h('div', { role: 'status', 'aria-live': 'polite' }, notice && 'OCR · ' + notice, pollError),
    h('details', null, h('summary', { style: { cursor: 'pointer' } }, '逐页 OCR 与摄入探测'),
      h('fieldset', { disabled: busy, style: { border: 0, minWidth: 0, margin: 0, padding: 0 } },
        h('div', { style: ocrRow }, h('textarea', { rows: 2, 'aria-label': '案卷相对路径', placeholder: '案卷内相对路径，每行一件，如 证据/扫描件.pdf', style: { ...control, flex: '1 1 240px' }, value: paths, onChange: (e) => changePaths(e.target.value) }), !!suggestions.length && h('select', { style: { ...control, maxWidth: '100%' }, 'aria-label': '添加已有材料', value: '', onChange: (e) => changePaths([...new Set([...names, e.target.value])].join('\n')) }, option('', '添加已有材料', true), suggestions.map((p) => option(p)))),
        h(OcrProbeDetails, { names, waived, setWaived, report, setReport, probe, busy }),
        config && h(OcrEngineConfig, { config, choices, endpoint, setEndpoint, reset, save, setError, busy, token, google }),
        button('刷新引擎与作业', reload, busy, { style: { ...control, marginTop: 8 } }),
        h(OcrParamsControls, { names, path, setChosen, config, choices, params, setParams, engine, consent, setConsent, reset, start, available, loaded, busy })),
      error && h('p', { role: 'alert', style: { color: color.danger } }, error),
      job && h('div', null,
        h('div', { style: ocrRow }, h('select', { style: { ...control, maxWidth: '100%' }, value: job.id, 'aria-label': 'OCR 作业', disabled: busy, onChange: (e) => { reset(); setId(e.target.value) } }, jobs.map((j) => option(j.id, `${j.path} · ${ocrState[j.status]} · ${j.id}`))), runningOcr(job) && button('取消 OCR', () => run(async () => acceptJob((await wcall('/materials/cancel', { caseId, id: job.id })).job)), busy), canRetry && toggle('本次重试' + (rExt ? '允许外发至 ' : '允许本机失败后回退至 ') + rDest, retryConsent === rType, (c) => setRetryConsent(c ? rType : ''), !rExt && !config?.googleConfigured), canRetry && button('重试缺页', () => retry(), retryDisabled)),
        h('p', null, `${ocrState[job.status]} · 原件 ${job.total ?? '待核'} 页 · 已选 ${job.selected.join(', ') || '全部'} · 缺页 ${job.missing.join(', ') || (runningOcr(job) ? '待核' : '无')}`),
        job.error && h('p', { role: 'alert' }, job.error),
        job.selected.map((page) => h(OcrPage, { key: job.id + ':' + page, page, job, result: job.pages.find((p) => p.page === page), retry: canRetry ? retry : null, disabled: retryDisabled, caseId, wcall })))))
}
