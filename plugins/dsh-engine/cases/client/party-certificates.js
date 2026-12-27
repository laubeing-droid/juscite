import React from 'react'
import { downloadBase64, pluginRequest, readFileBase64 } from './helpers/client-io.js'
import { uiBtn } from './helpers/client-ui.js'

const { createElement: h, useState, useEffect, useRef } = React
const send = (path, input) => pluginRequest(path, input, { checkOkFalse: true })
const certificates = data => send('cases/party-certificates', data)
const task = data => send('workspace/materials/jobs/certificate-ocr', data)
const button = (text, onClick, disabled = false) => uiBtn(h, text, onClick, disabled)
const download = content => downloadBase64(content, '证件合页.pdf', 'application/pdf', 1000)
const fileData = async file => ({ name: file.name, content: await readFileBase64(file, 16 * 1024 * 1024, '单张请控制在 16 MiB 内', '图片读取失败'), mime: file.type })
const makeSelect = (busy, label, value, items, handler, disabled) => h('label', null, label,
  h('select', { value: value || '', disabled: busy || disabled, onChange: e => handler(e.target.value) },
    Object.entries(items).map(([v, text]) => h('option', { key: v, value: v }, text))))

async function pollCertRecognition({ row, useModel, model, active, show, track, refresh, note }) {
  if (useModel && !window.confirm('仅将本机识别的日期和长期标记发给所选模型，结果仍需人工确认。继续吗？')) return
  show(null)
  const started = await task({ ...row, action: 'start', model: useModel ? model.trim() : undefined, confirmModel: useModel })
  const request = { ...row, jobId: started.jobId }
  track(request)
  try {
    while (active.current) {
      const result = await task({ ...request, action: 'status' })
      if (result.status === 'done') {
        if (!active.current) return
        await certificates({ ...request, action: 'candidate' })
        show(result); await refresh(); note('识别完成，请对照原图人工核对。'); return
      }
      if (result.status === 'cancelled') { note('识别已取消'); return }
      if (result.status === 'failed') throw Error('识别未完成，可手动填写')
      await new Promise(resolve => setTimeout(resolve, 500))
    }
  } finally { track(null) }
}

function CertRow({ r, allTypes, busy, model, reading, run, recognize, refresh }) {
  const cmd = entry => run(async () => {
    if (!window.confirm('已对照原件，确认有效期为 ' + (entry === 'long_term' ? '长期' : entry) + '？')) return
    await certificates({ ...r, action: 'confirm', confirmed: true, expiry: entry === 'long_term' ? null : entry, longTerm: entry === 'long_term' })
    await refresh()
  })
  const candidate = r.candidate
  return h('article', { style: { padding: '12px 0', borderTop: '1px solid var(--ds-border)' } },
    h('strong', null, r.partyName + ' · ' + allTypes[r.holderKind][r.certType] + (r.history ? ' · 历史版本' : '')),
    h('p', null, new Date(r.createdAt).toLocaleString() + ' · ' + (r.materialFid ? r.warning + ' ' + (r.expiry || '') : '待补文件')),
    r.materialFid && button('下载此版', () => run(async () => download((await certificates({ ...r, action: 'download' })).content)), busy),
    !r.history && r.materialFid && h(React.Fragment, null,
      button('本机识别', () => run(() => recognize(r, false)), busy),
      button('识别并请模型辅助', () => run(() => recognize(r, true)), busy || !model.trim()),
      h('form', { onSubmit: e => { e.preventDefault(); cmd(e.currentTarget.elements.date.value) } },
        h('input', { type: 'date', name: 'date', required: true, 'aria-label': '有效期至', disabled: busy }),
        h('button', { disabled: busy }, '确认日期'), button('确认长期', () => cmd('long_term'), busy)),
      candidate && h('div', null, ['rule', 'model'].map(key => h('p', { key }, key === 'rule' ? '规则候选 · ' : '模型候选 · ',
        candidate[key].length ? candidate[key].map(t => h('button', { key: t.start, disabled: busy, onClick: () => cmd(t.value) }, (t.value === 'long_term' ? '长期' : t.value) + ' · 第1页第' + (t.start + 1) + '字，核对后确认'))
          : key === 'rule' ? '未发现明确期限' : candidate.modelStatus === 'not_requested' ? '未启用' : '无有效结果'))),
      reading?.id === r.id && h('details', { open: true }, h('summary', null, '识别原文 · 第 1 页'), h('pre', { style: { whiteSpace: 'pre-wrap' } }, reading.text))))
}

function CertCaptureForm({ party, holderKind, setKind, certType, setType, types, mode, setMode, files, images, points, mark, prior, receipt, save, busy, picker, reset, run, crop, register }) {
  const select = (...args) => makeSelect(busy, ...args)
  return h('fieldset', { disabled: busy },
    select('主体', holderKind, { natural: '自然人', legal: '法人或组织' }, k => { reset(); setKind(k) }, !!party.holderKind),
    select('证件类型', certType, types, t => { reset(); setType(t) }),
    h('p', null, '首次登记后锁定主体类别。选一至两张图片，按正、反面顺序检查。'),
    h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', multiple: true, ref: picker, onChange: e => {
      const selected = Array.from(e.target.files)
      run(async () => { save(null); images([]); mark([[], []]); if (selected.length > 2) throw Error('最多选择两张图片'); images(await Promise.all(selected.map(fileData))) })
    } }),
    select('处理方式', mode, { auto: '自动检测', direct: '直接排版', manual: '手选四角' }, m => { setMode(m); save(null) }),
    mode === 'manual' && h('p', null, '从左上角开始，顺时针点选四角。'),
    files.map((file, i) => h('div', { key: i }, h('p', null, (i ? '背面' : '正面') + ' · ' + file.name),
      h('div', { style: { position: 'relative', width: '100%', maxWidth: 580 } },
        h('img', { alt: file.name, src: 'data:' + file.mime + ';base64,' + file.content, style: { width: '100%', display: 'block', cursor: mode === 'manual' ? 'crosshair' : 'default' }, onClick: e => {
          if (mode !== 'manual' || busy || points[i].length >= 4) return
          const box = e.currentTarget.getBoundingClientRect()
          save(null); mark(points.map((p, j) => i === j ? [...p, [(e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height]] : p))
        } }),
        mode === 'manual' && points[i].map(([x, y], k) => h('span', { key: k, style: { position: 'absolute', left: x * 100 + '%', top: y * 100 + '%', pointerEvents: 'none', transform: 'translate(-50%,-50%)', background: '#1361aa', color: 'white', borderRadius: '50%', padding: '2px 6px' } }, k + 1))),
      mode === 'manual' && button('重选四角', () => { save(null); mark(points.map((p, j) => i === j ? [] : p)) }))),
    files.length === 2 && button('交换正反面', () => { save(null); images([...files].reverse()); mark([...points].reverse()) }),
    button('生成 A4 合页', () => run(crop), !files.length || mode === 'manual' && files.some((_, i) => points[i].length !== 4)),
    !prior && !files.length && button('仅登记待补材料', () => run(() => register(true))),
    receipt && h('p', null, button('下载检查', () => download(receipt.content)), button(prior ? '核对后保存新版本' : '核对后登记', () => run(() => register(false)))))
}

export function PartyCertificates({ caseId }) {
  const [data, set] = useState({ rows: [], parties: [], types: {} })
  const [partyId, choose] = useState(''), [kind, setKind] = useState('natural'), [type, setType] = useState('')
  const [mode, setMode] = useState('auto'), [files, images] = useState([]), [points, mark] = useState([[], []])
  const [busy, lock] = useState(false), [message, note] = useState(''), [receipt, save] = useState(null)
  const [job, track] = useState(null), [model, setModel] = useState(''), [reading, show] = useState(null)
  const active = useRef(false), picker = useRef()
  const party = data.parties.find(r => r.id === partyId), holderKind = party?.holderKind || kind, types = data.types[holderKind] || {}
  const certType = Object.hasOwn(types, type) ? type : Object.keys(types)[0]
  const prior = data.rows.find(r => r.partyId === partyId && r.certType === certType && !r.history)
  const refresh = async () => { const value = await certificates({ caseId, action: 'list' }); if (active.current) set(value) }
  useEffect(() => { active.current = true; refresh().catch(e => note(e.message)); return () => { active.current = false } }, [caseId])
  const run = async fn => { if (busy) return; lock(true); note(''); try { await fn() } catch (e) { note(e.message) } finally { lock(false) } }
  const reset = () => { images([]); mark([[], []]); save(null); show(null); note(''); if (picker.current) picker.current.value = '' }
  async function crop() {
    save(null)
    try {
      const value = await send('docs/pdf-tools/cert-crop', { requestId: Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-'),
        files: files.map(({ name, content }) => ({ name, content })), options: { mode, corners: points.slice(0, files.length) } })
      if (value.fid && value.resultRevision && value.content) save(value); else note('未生成证件，不会自动登记')
    } catch (e) {
      if (e.message !== 'PDF_CERT_CORNERS_REQUIRED') throw e
      setMode('manual'); mark([[], []]); note('未识别出完整证件，请在原图上依次点击左上、右上、右下、左下四角。')
    }
  }
  async function register(placeholder) {
    await certificates({ caseId, partyId, holderKind, certType, action: 'register', previous: prior?.id, placeholder, ...(!placeholder ? { fid: receipt.fid, revision: receipt.resultRevision } : {}) })
    reset(); await refresh(); note(placeholder ? '已登记待补材料' : '已保存新版本，历史文件保留')
  }
  const recognize = (row, useModel) => pollCertRecognition({ row, useModel, model, active, show, track, refresh, note })
  return h('section', { 'aria-label': '证件管理' },
    h('h3', null, '证件管理'), h('p', null, '原图保持不变。临期提醒按已确认的到期日前 30 天计算。'),
    makeSelect(busy, '当事人', partyId, { '': '选择案件当事人', ...Object.fromEntries(data.parties.map(p => [p.id, p.name])) }, id => { reset(); choose(id) }),
    !data.parties.length && h('p', null, '请先在案件中登记当事人。'),
    party && h(CertCaptureForm, { party, holderKind, setKind, certType, setType, types, mode, setMode, files, images, points, mark, prior, receipt, save, busy, picker, reset, run, crop, register }),
    h('label', null, '辅助模型（可选）', h('input', { value: model, onChange: e => setModel(e.target.value), placeholder: '已配置模型 ID', disabled: busy })),
    job && button('取消识别', () => task({ ...job, action: 'cancel' }).catch(e => note(e.message))),
    h('p', { role: 'status' }, message || (busy ? '处理中…' : '')),
    data.rows.filter(r => !partyId || r.partyId === partyId).map(r => h(CertRow, { key: r.id, r, allTypes: data.types, busy, model, reading, run, recognize, refresh })))
}
