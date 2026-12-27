import { h, useState, useEffect, useRef, wsRequest } from './api.js'

const JOB_STATUS = { queued: '排队中', running: '摄取中', completed: '已完成', partial: '部分完成', failed: '失败', cancelled: '已取消', interrupted: '已中断·可重试' }
const STAGE_STATE = { pending: '待执行', running: '进行中', completed: '已完成' }
const COURT_STATUS = { pending: '待处理', running: '处理中', waiting_captcha: '待人工验证码', waiting_user: '待用户确认页面操作', completed: '已完成', partial: '部分完成', failed: '失败', cancelled: '已取消', interrupted: '已中断·可重试' }
const COURT_RECEIPT = { not_sent: '未签收（下载不会自动签收）', sending: '签收发送中', confirmed: '签收确认已受理（以法院官方页面为准）', rejected: '签收被拒', unknown: '签收响应未知：请人工核对，不自动重发' }

export const materialJobsRequest = (path, body) => wsRequest('/materials' + path, body, '材料摄取任务状态未取得')
const courtDocumentRequest = (path, body) => wsRequest('/court-document' + path, body, '法院文书任务请求未完成')

function MaterialPageJobRow({ job, busy, act, btn }) {
  const run = (name, options) => act(name, { taskId: job.taskId, ...options })
  return h('details', { key: job.taskId },
    h('summary', null, job.type + ' · ' + job.state + ' · v' + job.config.configVersion + ' · ' + job.createdAt),
    ['running', 'queued'].includes(job.state) && btn('暂停', () => run('pause'), { disabled: busy }),
    ['running', 'queued', 'paused', 'interrupted', 'pausing'].includes(job.state) && btn('取消', () => run('cancel'), { disabled: busy }),
    ['paused', 'interrupted', 'partial', 'failed'].includes(job.state) && btn('恢复缺页', () => run('resume'), { disabled: busy }),
    ['done', 'partial', 'failed'].includes(job.state) && btn('强制重扫', () => { if (window.confirm('清除本作业页卡并重扫全部页？')) run('resume', { force: true }) }, { disabled: busy }),
    job.cardRevision && btn('整理本版页卡', () => run('memo', { cardRevision: job.cardRevision }), { disabled: busy }),
    job.memo && h('pre', null, job.memo.text),
    job.items.map(item => h('details', { key: item.materialId }, h('summary', null, item.name + ' · ' + item.state + ' · 尝试 ' + item.attempts),
      item.state === 'failed' && btn('仅重试失败页', () => run('recover-failed-pages', { materialId: item.materialId }), { disabled: busy }),
      item.pages.map(row => h('details', { key: row.page }, h('summary', null, '页 ' + row.page + ' · ' + row.state + ' ' + (row.error || '')),
        h('pre', null, row.text),
        row.table && h('p', null, row.table.rows + ' 行 · ' + row.table.columns + ' 列' + (row.table.coverage ? ' · 未显示 ' + row.table.coverage.skippedRows + ' 行 · 截断区含关键词 ' + row.table.coverage.lateKeywordRows + ' 行，不能据此求和' : '')),
        h('pre', null, row.card))))))
}

function MaterialPagePanel({ source }) {
  const btn = (label, onClick, props) => h('button', { type: 'button', className: 'juscite-home-button', onClick, ...props }, label)
  const [jobs, setJobs] = useState([]), [selected, setSelected] = useState([]), [config, setConfig] = useState(null), [parser, setParser] = useState('')
  const [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), keyInput = useRef(null), [open, setOpen] = useState(false)
  const call = (action, body = {}) => wsRequest('/material-jobs/' + action, { ...body, caseId: source.caseId }, '作业请求失败')
  useEffect(() => {
    if (!open) return
    let live = true, timer
    const read = async () => { try { const d = await call('list'); if (live) setJobs(d.jobs) } catch (e) { if (live) setNotice(e.message) } if (live) timer = setTimeout(read, 1800) }
    call('settings').then(d => { if (live) setConfig(d.settings) }, e => { if (live) setNotice(e.message) })
    read(); return () => { live = false; clearTimeout(timer) }
  }, [source.caseId, open])
  const act = async (action, body = {}) => {
    if (['extract', 'volume', 'resume', 'recover-failed-pages'].includes(action)) body.allowModel = window.confirm('允许将所选待处理页原文（表格仅限摘要）发送给已配置模型生成待核页卡吗？取消仅在本机提取。关闭表格摘要时跳过表格发送。')
    setBusy(true)
    try {
      const value = await call(action, body)
      if (value.settings) setConfig(value.settings)
      setNotice(action === 'corpus-key' ? (value.enabled ? '系统密钥已启用' : '系统密钥已停用') : value.reused ? '已复用作业' : '已受理')
      setJobs((await call('list')).jobs)
    } catch (e) { setNotice(e.message) } finally { setBusy(false) }
  }
  const start = type => act(type, { sourceId: source.id, materialIds: selected, overrides: parser ? { parser } : {} })
  const choices = source.items.filter(i => i.path && ['done', 'partial'].includes(i.status))
  return h('details', { onToggle: e => setOpen(e.currentTarget.open) }, h('summary', null, '材料作业 · ' + source.caseId + ' · ' + source.createdAt),
    h('p', null, '按勾选顺序分卷。模型页卡仅供核对，扫描页可能缺字。'),
    !choices.length && h('p', null, '本批次没有已登记的案卷相对路径。请先刷新案卷目录，再摄取材料。'),
    choices.map(i => h('label', { key: i.materialId }, h('input', { type: 'checkbox', checked: selected.includes(i.materialId), onChange: e => setSelected(e.target.checked ? [...selected, i.materialId] : selected.filter(id => id !== i.materialId)) }), i.name)),
    h('label', null, '仅本次覆盖 ', h('select', { value: parser, onChange: e => setParser(e.target.value) }, h('option', { value: '' }, '沿用默认'), h('option', { value: 'local' }, '本机详细'), h('option', { value: 'native' }, '内置简析'))),
    ['extract', 'volume'].map(type => btn(type === 'volume' ? '启动选卷' : '启动抽取', () => start(type), { key: type, disabled: busy || !selected.length })),
    config && h('details', null, h('summary', null, '全局解析设置 v' + config.configVersion + ' · ' + config.parser),
      h('p', null, 'PDF 按页读取，Office 默认使用本机详细解析，可改用内置简析。图片仅支持本机识别。'),
      btn('默认本机详细', () => act('settings', { settings: { parser: 'local' } }), { disabled: busy }),
      btn('默认内置简析', () => act('settings', { settings: { parser: 'native' } }), { disabled: busy }),
      btn(config.options.ocr ? '关本机 OCR' : '开本机 OCR', () => act('settings', { settings: { ocr: !config.options.ocr } }), { disabled: busy }),
      btn(config.enrichers.length ? '关表格摘要' : '开表格摘要', () => act('settings', { settings: { table: !config.enrichers.length } }), { disabled: busy }),
      h('input', { ref: keyInput, type: 'password', autoComplete: 'off', placeholder: '本案语料库密钥' }),
      btn('保存至系统密钥库', () => { const key = keyInput.current.value; keyInput.current.value = ''; act('corpus-key', { enabled: true, key }) }, { disabled: busy }),
      btn('查询密钥状态', () => act('corpus-key'), { disabled: busy }),
      btn('删除密钥', () => { if (window.confirm('删除本案保存的密钥？')) act('corpus-key', { enabled: false }) }, { disabled: busy })),
    h('p', { role: 'status' }, notice),
    jobs.map(job => h(MaterialPageJobRow, { key: job.taskId, job, busy, act, btn })))
}

function LayoutPages({ job, item, reload }) {
  const [view, setView] = useState(null), [box, setBox] = useState(null), [pending, setPending] = useState(false), [error, setError] = useState('')
  const ticket = useRef(0)
  useEffect(() => () => { ticket.current++ }, [])
  const run = async (page, recognize = false) => {
    const serial = ++ticket.current
    setView(null); setBox(null); setError(''); setPending(true)
    try {
      const response = await materialJobsRequest('/source-page', { caseId: job.caseId, document: item.materialId, revision: item.revision, page, ...(recognize ? { action: 'recognize-layout' } : { layoutJob: job.id }) })
      if (serial !== ticket.current) return
      if (recognize) await reload(); else setView(response)
    } catch (e) { if (serial === ticket.current) setError(e.message) }
    finally { if (serial === ticket.current) setPending(false) }
  }
  const pages = (item.pages ?? []).filter(p => p.source !== 'text-layer')
  if (!pages.length) return null
  const layout = view?.layout
  return h('div', { style: { marginBlock: 8 } }, h('strong', null, item.name),
    job.generation !== 'ppstructure-v3.6.0' && h('button', { type: 'button', className: 'juscite-home-button', disabled: pending, onClick: () => run(pages[0].page, true) }, '用本机版面识别重读扫描页'),
    pages.map(p => p.layoutAvailable ? h('button', { key: p.page, type: 'button', className: 'juscite-home-button', disabled: pending, onClick: () => run(p.page) }, '核对第 ' + p.page + ' 页版面') : p.error && h('p', { key: p.page }, '第 ' + p.page + ' 页 · ' + p.error)),
    error && h('p', { role: 'alert' }, error),
    layout && h('section', { 'aria-label': '核对版面' },
      h('p', null, '第 ' + view.page + ' 页 · ' + layout.width + ' × ' + layout.height + ' · 机器识别，待核对原件'),
      h('div', { style: { display: 'grid', gridTemplateColumns: 'minmax(0, 3fr) minmax(0, 2fr)', gap: 12 } },
        h('svg', { viewBox: '0 0 ' + layout.width + ' ' + layout.height, style: { width: '100%', maxHeight: 520 } },
          h('image', { href: 'data:image/jpeg;base64,' + layout.preview, width: layout.width, height: layout.height }),
          box && h('rect', { x: box[0], y: box[1], width: box[2] - box[0], height: box[3] - box[1], stroke: '#b53c00', strokeWidth: 3, fill: '#ffb90033' })),
        h('div', { style: { maxHeight: 520, overflow: 'auto' } }, layout.blocks.map(block => h('div', { key: block.blockId },
          h('button', { type: 'button', className: 'juscite-home-button', onClick: () => setBox(block.bbox) }, block.readingOrder + ' · ' + block.label + ' · ' + (block.recScore == null ? '无识别分数' : Math.round(block.recScore * 100) + '%')),
          block.cells ? block.cells.map((b, i) => h('button', { type: 'button', key: i, onClick: () => setBox(b) }, '单元格 ' + (i + 1))) : h('p', null, block.text))))),
      h('button', { type: 'button', onClick: () => setView(null) }, '收起版面')))
}

function CourtDocumentPanel() {
  const [jobs, setJobs] = useState([]), [url, setUrl] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [open, setOpen] = useState(false), [answers, setAnswers] = useState({})
  useEffect(() => {
    if (!open) return
    let live = true
    const tick = async () => { try { const v = await courtDocumentRequest('/jobs'); if (live) setJobs(v.jobs || []) } catch (e) { if (live) setNotice(e.message) } }
    void tick(); const timer = setInterval(tick, 2500); return () => { live = false; clearInterval(timer) }
  }, [open])
  const act = async (fn, message) => { setBusy(true); try { const v = await fn(); if (v.job) setJobs(p => [v.job, ...p.filter(r => r.id !== v.job.id)]); setNotice(v.message || message || '已更新'); return v } catch (e) { setNotice(e.message); return null } finally { setBusy(false) } }
  const start = () => act(() => courtDocumentRequest('/start', { url }), '法院文书任务已受理')
  const resume = (job, extra = {}) => act(() => courtDocumentRequest('/resume', { id: job.id, ...extra }), '已续跑')
  const confirmPage = job => { if (!job.userAction?.confirmKey || !window.confirm((job.userAction.message || '该页面按钮可能产生送达/核验效果') + '\n\n确认已由用户本人核对并继续？')) return; resume(job, { userConfirmations: [job.userAction.confirmKey] }) }
  const receipt = (job, acknowledgeUnknown = false) => { if (!acknowledgeUnknown && !window.confirm('签收是独立用户动作，可能产生送达效果。\n\n确认向法院端发送一次签收确认吗？普通下载不会自动签收。')) return; act(() => courtDocumentRequest('/receipt', { id: job.id, userConfirmed: true, acknowledgeUnknown }), '签收动作已提交') }
  return h('section', { 'data-court-document': '', 'aria-label': '法院文书送达', style: { marginTop: 16, paddingTop: 12, borderTop: '1px solid var(--ds-border)' } },
    h('details', { onToggle: e => setOpen(e.currentTarget.open) }, h('summary', null, '法院文书送达任务（七站链接 · 逐文书 FID · 人工验证码 · 签收独立）'),
      h('p', { className: 'juscite-home-muted' }, '普通下载只取文书、不发送签收；签收确认是独立用户动作。验证码缺私有识别器时任务停在待人工，须本人辨认输入后续跑。站点真实账号/VPN/线上协议与法定签收效力以官方为准（未验证）。'),
      h('div', { className: 'juscite-home-row' }, h('input', { type: 'url', value: url, placeholder: '粘贴法院送达链接（http/https）', 'aria-label': '法院送达链接', onChange: e => setUrl(e.target.value), style: { minWidth: 320 } }), h('button', { type: 'button', className: 'juscite-home-button', disabled: busy || !url.trim(), onClick: start }, '发起文书下载')),
      notice && h('p', { role: 'status' }, notice),
      !jobs.length ? h('p', { className: 'juscite-home-muted' }, '当前没有法院文书任务。') : h('ul', { style: { listStyle: 'none', padding: 0, margin: '8px 0' } }, jobs.map(job => h('li', { key: job.id, 'data-court-job': job.id, style: { padding: '10px 0', borderTop: '1px solid var(--ds-border)' } },
        h('div', null, h('strong', null, '法院文书 ' + job.id), ' · ' + (COURT_STATUS[job.status] || job.status), h('a', { href: job.url, target: '_blank', rel: 'noopener noreferrer', style: { marginLeft: 8 } }, '原链接')),
        job.summary && h('small', { style: { display: 'block', color: 'var(--ds-text-muted)' } }, '文书 ' + (job.summary.total || 0) + ' · 成功 ' + (job.summary.success || 0) + ' · 失败 ' + (job.summary.failed || 0) + ' · 本轮跳过已成功 ' + (job.summary.skipped || 0)),
        job.message && h('p', null, job.message), job.error && h('p', { role: 'alert', style: { color: 'var(--ds-danger)' } }, '[' + (job.error.code || 'error') + '] ' + job.error.message),
        (job.documents || []).length > 0 && h('table', { style: { width: '100%', fontSize: 12, borderCollapse: 'collapse' }, 'data-court-documents': '' },
          h('thead', null, h('tr', null, ['文书', '远端ID', '文书号', 'FID', '状态', '原 URL', '失败原因'].map(l => h('th', { key: l, style: { textAlign: 'left', padding: '4px 6px' } }, l)))),
          h('tbody', null, job.documents.map(row => h('tr', { key: row.source + '|' + row.remoteId, 'data-court-fid': row.fid || '' }, h('td', null, row.name || '未命名文书'), h('td', null, row.remoteId || ''), h('td', null, row.docNo || '—'), h('td', null, row.fid || '—'), h('td', null, row.downloadStatus === 'success' ? '成功' : '失败'), h('td', null, row.originalUrl ? h('a', { href: row.originalUrl, target: '_blank', rel: 'noopener noreferrer' }, '来源') : '—'), h('td', null, row.error || '—'))))),
        job.status === 'waiting_captcha' && h('div', { 'data-court-captcha': '', style: { marginTop: 8, padding: 8, border: '1px dashed var(--ds-border)' } }, h('strong', null, '待人工验证码 · ' + (job.captcha?.title || '')), h('span', null, '：该站点需要人工辨认验证码，系统不自动识别假称通过。'), job.captcha?.imageBase64 && h('div', null, h('img', { src: 'data:' + (job.captcha.mimeType || 'image/png') + ';base64,' + job.captcha.imageBase64, alt: '人工验证码图像', style: { maxHeight: 90, display: 'block', margin: '6px 0' } })), h('input', { value: answers[job.id] || '', 'aria-label': '人工验证码答案', placeholder: '输入验证码', onChange: e => setAnswers(p => ({ ...p, [job.id]: e.target.value })) }), h('button', { type: 'button', className: 'juscite-home-button', disabled: busy || !(answers[job.id] || '').trim(), onClick: () => resume(job, { captchaAnswer: answers[job.id] || '' }) }, '提交验证码并续跑')),
        job.status === 'waiting_user' && h('div', { 'data-court-user-action': '', style: { marginTop: 8 } }, h('p', null, job.userAction?.message || '页面出现可能产生送达/核验效果的按钮，等待用户确认。'), h('button', { type: 'button', className: 'juscite-home-button', disabled: busy || !job.userAction?.confirmKey, onClick: () => confirmPage(job) }, '已由用户确认「' + (job.userAction?.button || '页面确认') + '」，继续')),
        ['partial', 'failed', 'interrupted', 'cancelled', 'completed'].includes(job.status) && h('button', { type: 'button', className: 'juscite-home-button', style: { marginTop: 6 }, disabled: busy, onClick: () => resume(job) }, job.status === 'completed' ? '检查新增/缺失项并续跑' : '重试缺失/失败项'),
        ['running', 'pending'].includes(job.status) && h('button', { type: 'button', className: 'juscite-home-button', style: { marginTop: 6, marginLeft: 8 }, disabled: busy, onClick: () => act(() => courtDocumentRequest('/cancel', { id: job.id }), '已请求取消') }, '取消任务'),
        h('div', { 'data-court-receipt': '', style: { marginTop: 8, paddingTop: 6, borderTop: '1px dotted var(--ds-border)' } }, h('small', null, '签收状态：' + (COURT_RECEIPT[job.receipt?.state || 'not_sent'] || job.receipt?.state)), job.receipt?.message && h('span', { style: { marginLeft: 8, color: 'var(--ds-text-muted)' } }, job.receipt.message), job.receipt?.state !== 'confirmed' && h('button', { type: 'button', className: 'juscite-home-button', style: { marginLeft: 8 }, disabled: busy || job.receipt?.state === 'sending', onClick: () => receipt(job, job.receipt?.state === 'unknown') }, job.receipt?.state === 'unknown' ? '核对后确认再次签收（可能产生送达效果）' : '独立签收确认（可能产生送达效果）'), h('small', { style: { display: 'block', color: 'var(--ds-text-muted)' } }, '签收确认与下载分开：仅用户明确点击并确认后才发送；未知响应不会自动重发，需人工核对后再决定。')))))))
}

export function MaterialJobsPanel() {
  const [jobs, setJobs] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const reload = async () => { const v = await materialJobsRequest('/jobs'); setJobs(v.jobs.slice(0, 5)); return v }
  useEffect(() => {
    let live = true, timer = null
    const tick = async () => { try { await reload(); setError('') } catch (e) { if (live) setError(e.message) } if (live) timer = setTimeout(tick, 1500) }
    tick(); return () => { live = false; if (timer) clearTimeout(timer) }
  }, [])
  const act = async (path, body) => { setBusy(true); try { await materialJobsRequest(path, body); await reload() } catch (e) { setError(e.message) } finally { setBusy(false) } }
  const stageText = job => ['scan', 'parse', 'recognize', 'publish'].filter(n => job.stages?.[n]).map(n => n + ' ' + (STAGE_STATE[job.stages[n]] || job.stages[n])).join(' · ')
  const troubleItems = job => (job.items || []).filter(i => ['failed', 'partial', 'rejected'].includes(i.status))
  return h('section', { 'data-material-jobs': '', className: 'juscite-home-card', 'aria-label': '材料摄取任务' },
    h('h2', null, '材料摄取任务'),
    jobs?.filter(j => ['completed', 'partial'].includes(j.status)).map(source => h(MaterialPagePanel, { key: source.id, source })),
    h('p', { className: 'juscite-home-muted' }, '摄取失败原样显示阶段与错误码；已成功材料保留，重试只跑失败段。整理与命中不表示原文已核验。'),
    error && h('p', { role: 'alert', className: 'juscite-home-error' }, error),
    !jobs ? h('p', { className: 'juscite-home-muted' }, '正在读取摄取任务…') : jobs.length === 0 ? h('p', { className: 'juscite-home-muted' }, '当前没有材料摄取任务。')
      : h('ul', { style: { listStyle: 'none', padding: 0, margin: '8px 0' } }, jobs.map(job => h('li', { key: job.id, 'data-material-job': job.id, style: { padding: '8px 0', borderTop: '1px solid var(--ds-border)' } },
        h('div', null, h('strong', null, '作业 ' + job.id), ' · ' + (JOB_STATUS[job.status] || job.status),
          job.counts?.materials ? h('span', { style: { marginLeft: 8, color: 'var(--ds-text-muted)' }, 'data-material-counts': '' }, '完成 ' + (job.counts.done || 0) + '/' + job.counts.materials) : null,
          job.attempt > 1 ? h('span', { style: { marginLeft: 8, color: 'var(--ds-text-muted)' } }, '第 ' + job.attempt + ' 轮') : null),
        h('small', { style: { display: 'block', color: 'var(--ds-text-muted)' } }, stageText(job)),
        job.stages?.publish === 'completed' && job.items?.map(item => h(LayoutPages, { key: job.id + ':' + job.attempt + ':' + item.materialId + ':' + item.revision, job, item, reload })),
        job.error && h('p', { role: 'alert', style: { margin: '4px 0', color: 'var(--ds-danger)' }, 'data-material-job-error': '' }, '[' + (job.error.code || 'error') + '] ' + job.error.message),
        troubleItems(job).map(item => h('p', { key: item.materialId, style: { margin: '4px 0', color: 'var(--ds-danger)' } }, item.name + '：[' + (item.error?.code || item.status) + '] ' + (item.error?.message || '未完成') + (item.missing?.length ? '（缺页 ' + item.missing.join('、') + '）' : ''))),
        ['interrupted', 'partial', 'failed', 'cancelled'].includes(job.status) && h('button', { type: 'button', className: 'juscite-home-button', style: { marginTop: 6 }, 'data-material-retry': '', disabled: busy, onClick: () => act('/retry', { id: job.id }) }, '重试失败段'),
        ['running', 'queued'].includes(job.status) && h('button', { type: 'button', className: 'juscite-home-button', style: { marginTop: 6, marginLeft: 8 }, disabled: busy, onClick: () => act('/cancel', { id: job.id }) }, '取消摄取')))),
    h(CourtDocumentPanel))
}
