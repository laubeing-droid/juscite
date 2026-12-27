import { h, useState, useEffect, useRef, useCallback, wsRequest } from './api.js'
import { DataViewer } from '../electronic-data-viewer.tsx'
import { installVoiceLifecycle } from '../voice.js'
import { VoiceInput } from '../voice/VoiceInput.tsx'
import { MicrophonePicker } from '../voice/MicrophonePicker.tsx'
import { Recording } from '../voice/audio.ts'

const voiceApi = (action, body) => wsRequest('/voice/' + action, body, '语音操作未完成')
const electronicApi = (action, body) => wsRequest('/electronic/' + action, body, '电子数据操作未完成')
const p01Request = (path, body) => wsRequest(path, body, (_v, r) => '材料请求未完成（' + r.status + '）')
const fmtErr = f => f.code ? ('[' + f.code + '] ' + f.message) : f.message
const P01_STATUS = { ready: '可读', locked: '已加密（需口令）', needsPassword: '仅限 owner 口令解锁（needsPassword）', failed: '失败' }

const base64Wav = value => {
  const written = atob(value), bytes = new Uint8Array(written.length)
  for (let i = 0; i < written.length; i += 1) bytes[i] = written.charCodeAt(i)
  return new Blob([bytes], { type: 'audio/wav' })
}

const pollVoiceJob = (action, id, signal) => new Promise((resolve, reject) => {
  const timer = setInterval(async () => {
    try {
      const value = await voiceApi(action + '-status?id=' + encodeURIComponent(id))
      if (['completed', 'failed', 'cancelled'].includes(value.job.status)) { clearInterval(timer); cleanup(); resolve(value.job) }
    } catch (e) { clearInterval(timer); cleanup(); reject(e) }
  }, 400)
  const stop = () => { clearInterval(timer); voiceApi(action + '-cancel', { id }).then(() => resolve({ status: 'cancelled' }), reject) }
  const cleanup = () => signal.removeEventListener('abort', stop)
  if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true })
})

export function VoiceActivity({ threadId, locked, inputActions, onActiveChange }) {
  const [environment, setEnvironment] = useState(null), [device, setDevice] = useState({ id: '', label: '' })
  const [ttsText, setTtsText] = useState(''), [ttsJob, setTtsJob] = useState(null), [ttsError, setTtsError] = useState(''), [ttsUrl, setTtsUrl] = useState('')
  const [previewing, showPreview] = useState(false), previewLease = useRef(null)
  const [enabled, setEnabled] = useState(() => localStorage.getItem('workspace.voice.disabled') !== '1')
  const stopPreview = () => { previewLease.current?.(); previewLease.current = null; showPreview(false) }
  useEffect(() => { let live = true; voiceApi('environment').then(v => { if (live) setEnvironment(v) }).catch(() => { if (live) setEnvironment({ asr: { status: 'unavailable', message: '语音环境读取未完成；请重试。' }, tts: { status: 'unavailable', message: '语音环境读取未完成。' } }) }); return () => { live = false } }, [])
  useEffect(() => () => { if (ttsUrl) URL.revokeObjectURL(ttsUrl) }, [ttsUrl])
  useEffect(() => { stopPreview(); return () => { previewLease.current?.(); previewLease.current = null } }, [threadId])
  const usable = enabled && environment?.asr?.status === 'available'
  const unusableMessage = !enabled ? '语音输入已关闭' : environment ? (environment.asr.message || '本机语音转写未就绪。') : '正在读取本机语音环境…'
  const createRecording = useCallback(() => new Recording(() => {}, device.id), [device.id])
  const transcribe = useCallback(async (request, signal) => {
    const started = await voiceApi('dictation', { audioBase64: request.audioBase64, providerRevision: environment.asr.revision })
    const job = await pollVoiceJob('dictation', started.id, signal)
    if (job.status === 'completed') return { ok: true, value: { text: job.text || '' } }
    return { ok: false, error: { message: job.status === 'cancelled' ? '录音已取消。' : (job.error || '本机转写未完成。') } }
  }, [environment])
  const ttsAvailable = environment?.tts?.status === 'available'
  const speak = async () => {
    setTtsError(''); setTtsJob({ status: 'running' })
    try {
      const started = await voiceApi('tts', { text: ttsText }); setTtsJob({ status: 'running', id: started.id })
      const job = await pollVoiceJob('tts', started.id, new AbortController().signal)
      if (job.status === 'completed') { setTtsJob({ status: 'completed', chunks: job.chunkCount }); setTtsUrl(URL.createObjectURL(base64Wav(job.audioBase64))) }
      else if (job.status === 'cancelled') setTtsJob(null)
      else { setTtsJob(null); setTtsError(job.error || (job.partialFiles?.length ? '本机朗读未全部完成；已成片段按序保留在任务目录，可重试剩余部分。' : '本机朗读未完成。')) }
    } catch (e) { setTtsJob(null); setTtsError(e.message) }
  }
  const stopSpeaking = async () => {
    if (!ttsJob?.id) { setTtsJob(null); return }
    try { const v = await voiceApi('tts-cancel', { id: ttsJob.id }); setTtsJob(null); if (v.job.partialFiles?.length) setTtsError('已停止朗读；已成片段按序保留在任务目录。') } catch (e) { setTtsError(e.message) }
  }
  return h('div', { className: 'jv-panel-picker', 'data-voice-panel': '', style: { position: 'relative' } },
    h(VoiceInput, { key: [enabled, environment?.asr?.revision].join(':'), sessionId: threadId || '', inputActions: inputActions || { captureInsertion: () => null, insertText: () => false }, locked: Boolean(locked), onActiveChange, usable, unusableMessage, createRecording, transcribe }),
    h('details', { 'data-voice-settings': '', onToggle: e => { if (!e.currentTarget.open) stopPreview() } }, h('summary', null, '麦克风与朗读'),
      h('label', null, h('input', { type: 'checkbox', checked: enabled, onChange: e => { stopPreview(); localStorage.setItem('workspace.voice.disabled', e.target.checked ? '0' : '1'); setEnabled(e.target.checked) } }), '语音输入 · ' + (environment?.asr?.provider || '本机转写')),
      h('p', null, usable ? environment.asr.message : unusableMessage),
      h('button', { type: 'button', onClick: () => voiceApi('environment').then(setEnvironment, e => setEnvironment({ asr: { status: 'unavailable', message: e.message } })) }, '刷新语音状态'),
      h('button', { type: 'button', disabled: !enabled, onClick: () => { if (previewing) { stopPreview(); return } previewLease.current = installVoiceLifecycle(stopPreview, 60000); if (previewLease.current) showPreview(true); else setTtsError('麦克风正在使用中。') } }, previewing ? '停止试听' : '选择并试听麦克风'),
      previewing && h(MicrophonePicker, { selected: device, onSelectDevice: setDevice, createRecording }),
      h('div', { style: { display: 'grid', gap: 6, marginTop: 10 } },
        h('label', null, '本机朗读（长文本，Piper 本地合成，不联网）', h('textarea', { value: ttsText, rows: 3, 'aria-label': '朗读文本', placeholder: environment?.tts?.modelPresent === false ? environment.tts.message : '粘贴需要朗读的长文本…', disabled: !ttsAvailable || ttsJob?.status === 'running', onChange: e => setTtsText(e.target.value), style: { font: 'inherit', fontSize: 12, width: '100%', border: '1px solid var(--ds-border, #444)', borderRadius: 6, padding: 6 } })),
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
          h('button', { type: 'button', className: 'jv-inline-action', disabled: !ttsAvailable || ttsJob?.status === 'running' || ttsText.trim() === '', onClick: () => void speak() }, ttsJob?.status === 'running' ? '正在合成…' : '开始朗读'),
          ttsJob?.status === 'running' && h('button', { type: 'button', className: 'jv-inline-action', onClick: () => void stopSpeaking() }, '停止朗读'),
          ttsUrl && h('audio', { src: ttsUrl, controls: true, 'aria-label': '本机朗读音频', style: { height: 28 } })),
        ttsJob?.status === 'completed' && ttsJob.chunks > 1 && h('p', { className: 'jv-activity-message' }, '长文按原顺序分 ' + ttsJob.chunks + ' 段合成并已合并为一个朗读文件。'),
        ttsError && h('p', { className: 'jv-device-error', role: 'alert' }, ttsError))))
}

export function ElectronicMaterialsPreview({ navigationTarget }) {
  const [sources, setSources] = useState(null), [selected, setSelected] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
  const refresh = async () => { const v = await electronicApi('sources' + (navigationTarget?.caseId ? '?caseId=' + encodeURIComponent(navigationTarget.caseId) : '')); setSources(v.sources); return v.sources }
  useEffect(() => {
    let live = true
    refresh().then(list => { if (live && navigationTarget?.sourceId && list.some(r => r.id === navigationTarget.sourceId)) setSelected(navigationTarget.sourceId) }).catch(f => { if (live) setError(f instanceof Error ? f.message : String(f)) })
    return () => { live = false }
  }, [navigationTarget?.sourceId, navigationTarget?.caseId])
  const choose = async e => {
    const file = e.target.files?.[0]; e.target.value = ''; if (!file) return
    setBusy(true); setError(''); setNotice('')
    try {
      const path = await window.dsGui.getLocalFilePath(file)
      if (!path) throw new Error('无法取得本机文件路径；请在桌面应用中选择文件')
      const v = await electronicApi('sources', { path, ...(navigationTarget?.caseId ? { caseId: navigationTarget.caseId } : {}) })
      const list = await refresh(); setSelected(v.source.id)
      setNotice((v.reused ? '该原件此前已登记，直接打开只读预览。' : '已登记原件（只读指纹）；登记与预览都不改写原件。') + (list.some(r => r.id === v.source.id && r.supported === false) ? ' 该格式暂未支持解析：只封存来源、指纹与原件信息。' : ''))
    } catch (f) { setError(f instanceof Error ? f.message : String(f)) } finally { setBusy(false) }
  }
  const active = selected && (sources || []).find(r => r.id === selected)
  return h('section', { className: 'juscite-home-card', 'aria-label': '电子数据预览', 'data-electronic-preview': '' },
    h('header', { className: 'juscite-home-row' }, h('h2', null, '电子数据预览'),
      h('label', { className: 'juscite-home-button', style: { cursor: busy ? 'default' : 'pointer' } }, busy ? '正在登记…' : '选择本机数据文件', h('input', { type: 'file', style: { display: 'none' }, onChange: e => { void choose(e) }, disabled: busy }))),
    h('p', { className: 'juscite-home-muted' }, '只读预览本机 CSV/XLSX/SQLite：切表、分页、行内搜索；如实显示总数与每页 80 行预览上限。原件与指纹不变。'),
    error && h('p', { role: 'alert', className: 'juscite-home-error' }, error), notice && h('p', { role: 'status', className: 'juscite-home-muted' }, notice),
    sources && sources.length > 0 && h('label', { style: { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, margin: '12px 0' } }, '已登记电子数据源',
      h('select', { value: selected, 'aria-label': '选择电子数据源', onChange: e => setSelected(e.target.value) }, sources.map(r => h('option', { key: r.id, value: r.id }, r.displayName + ' · r' + r.revision + (r.supported ? '' : ' · 未支持解析'))))),
    active && h(DataViewer, { key: active.id, sourceId: active.id, caseId: active.caseId }))
}

function P01Snippet({ text }) {
  let inside = false
  return h('span', null, String(text || '').split(/(<mark>|<\/mark>)/).map((part, i) => {
    if (part === '<mark>') { inside = true; return null }
    if (part === '</mark>') { inside = false; return null }
    return h(inside ? 'mark' : 'span', { key: i }, part)
  }))
}

function ReaderItemList({ items, selectedUnlock, setSelectedUnlock, thumbs, thumbsLoading, passwords, setPasswords, busy, openMaterial, loadThumbnail, unlockSingle }) {
  const pill = it => h('span', { style: { fontSize: 11, padding: '2px 6px', border: '1px solid var(--ds-border)', borderRadius: 8 } }, P01_STATUS[it.status] || it.status)
  return h('ul', { style: { listStyle: 'none', padding: 0, margin: '8px 0' } }, items.map(item => h('li', { key: item.id, 'data-material-row': item.id, style: { padding: '6px 0', borderTop: '1px solid var(--ds-border)' } },
    h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
      h('input', { type: 'checkbox', 'aria-label': '选择解锁 ' + item.name, checked: selectedUnlock.includes(item.id), onChange: e => setSelectedUnlock(e.target.checked ? [...selectedUnlock, item.id] : selectedUnlock.filter(id => id !== item.id)) }),
      h('strong', null, item.name), pill(item), item.derivedFrom && h('small', null, '解锁副本'),
      h('button', { type: 'button', className: 'juscite-home-button', disabled: busy, onClick: () => void openMaterial(item, 1) }, item.sourceEncrypted && !item.derivedFrom ? '密码解锁/阅读' : '打开阅读'),
      h('button', { type: 'button', className: 'juscite-home-button', disabled: thumbsLoading[item.id], onClick: () => void loadThumbnail(item) }, thumbs[item.id]?.url ? '刷新缩略图' : '取缩略图')),
    h('details', { 'data-material-thumb': item.id, onToggle: e => { if (e.currentTarget.open && !thumbs[item.id] && item.previewable !== false) void loadThumbnail(item) } },
      h('summary', null, '缩略图（按需加载，带 ETag 复核）'),
      item.previewable === false ? h('p', { className: 'juscite-home-muted' }, '不可预览（' + (item.reason || item.status) + '）；材料条仍保留。')
        : thumbs[item.id]?.url ? h('img', { alt: item.name + ' 首页缩略图', src: thumbs[item.id].url, 'data-thumb-etag': thumbs[item.id].etag, style: { maxWidth: 320, height: 'auto', display: 'block', marginTop: 4 } })
          : h('p', { className: 'juscite-home-muted' }, thumbsLoading[item.id] ? '正在渲染缩略图…' : (thumbs[item.id]?.error ? '缩略图不可用：' + thumbs[item.id].error : '尚未取图（展开时按需加载）。'))),
    item.sourceEncrypted && !item.derivedFrom && h('div', { style: { display: 'flex', gap: 8, marginTop: 4, alignItems: 'center' } },
      h('input', { type: 'password', autoComplete: 'off', 'aria-label': '本次口令 ' + item.name, placeholder: '本次口令（仅会话内存）', value: passwords[item.id] || '', onChange: e => setPasswords(p => ({ ...p, [item.id]: e.target.value })) }),
      h('button', { type: 'button', className: 'juscite-home-button', disabled: busy, onClick: () => void unlockSingle(item) }, '解锁副本')))))
}

function ReaderDocumentTools({ caseId, activeItem, readerPage, dpi, busy, setBusy, loadPage, pageImage, setHighlight, threadId, turnId, donePages, setError }) {
  const [blockQuery, setBlockQuery] = useState(''), [blockResult, setBlockResult] = useState(null), [blockError, setBlockError] = useState('')
  const [visionReadiness, setVisionReadiness] = useState(null), [visionResult, setVisionResult] = useState(null), [visionError, setVisionError] = useState(''), [allowExternalVision, setAllowExternalVision] = useState(false)
  const [pageTo, setPageTo] = useState(10), [cpResult, setCpResult] = useState(null)
  useEffect(() => { setBlockResult(null); setBlockError(''); setVisionResult(null); setVisionError('') }, [activeItem?.id, activeItem?.revision])
  const queryBlocks = async mode => {
    if (!caseId) return
    setBlockError('')
    try {
      const p = new URLSearchParams({ caseId })
      if (activeItem && mode !== 'ids') { p.set('file', activeItem.id); p.set('revision', activeItem.revision) }
      if (mode === 'context') p.set('context', blockQuery.trim())
      else if (mode === 'ids') p.set('ids', blockQuery.trim())
      else { p.set('search', blockQuery); p.set('limit', '20') }
      setBlockResult({ mode, ...(await p01Request('/materials/blocks?' + p)) })
    } catch (f) { setBlockError(fmtErr(f)); setBlockResult(null) }
  }
  const locateBlock = async hit => {
    await loadPage(activeItem, hit.page)
    const w = pageImage?.widthPx || 1240, ht = pageImage?.heightPx || 1754
    if (Array.isArray(hit.bbox) && hit.bbox.length === 4 && hit.bbox.every(Number.isFinite)) setHighlight({ page: hit.page, left: hit.bbox[0] / w * 100, top: hit.bbox[1] / ht * 100, width: (hit.bbox[2] - hit.bbox[0]) / w * 100, height: (hit.bbox[3] - hit.bbox[1]) / ht * 100 })
  }
  const checkVision = async () => { setVisionError(''); try { const v = await p01Request('/materials/vision-transcribe?' + new URLSearchParams({ ...(caseId ? { caseId } : {}) })); setVisionReadiness(v.readiness || v) } catch (f) { setVisionError(fmtErr(f)) } }
  const runVision = async () => { setBusy(true); setVisionError(''); setVisionResult(null); try { setVisionResult(await p01Request('/materials/vision-transcribe', { caseId, materialId: activeItem.id, revision: activeItem.revision, page: readerPage, dpi, allowExternal: allowExternalVision })) } catch (f) { setVisionError(fmtErr(f)) } finally { setBusy(false) } }
  const saveCp = async cancelled => { setError(''); try { setCpResult(await p01Request('/materials/checkpoint', { caseId, threadId, turnId, materialId: activeItem.id, revision: activeItem.revision, pageTo: Number(pageTo) || 1, donePages, cancelled })) } catch (f) { setError(fmtErr(f)) } }
  const readCp = async () => { setError(''); try { setCpResult(await p01Request('/materials/checkpoint?' + new URLSearchParams({ caseId, threadId, turnId, materialId: activeItem.id, ...(activeItem.revision ? { revision: activeItem.revision } : {}) }))) } catch (f) { setError(fmtErr(f)) } }
  return h('div', null,
    h('section', { 'aria-label': '块查询', style: { marginTop: 10 } }, h('h4', null, 'OCR 块查询（file / ids / context / search）'),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
        h('input', { 'aria-label': '块查询词或 blockId', placeholder: '搜索词 / blockId / 逗号分隔 ids', value: blockQuery, onChange: e => setBlockQuery(e.target.value), style: { minWidth: 240 } }),
        h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void queryBlocks('search') }, '案内搜索'),
        h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void queryBlocks('context') }, '上下文'),
        h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void queryBlocks('ids') }, '按 ID')),
      blockError && h('p', { role: 'alert', className: 'juscite-home-error' }, blockError),
      blockResult?.mode === 'context' && h('div', { 'data-block-context': '' },
        h('p', null, '总字符 ' + blockResult.totalChars + ' / 预算 ' + blockResult.maxChars + ' · ' + (blockResult.hasMore ? '已截断' : '未截断') + (blockResult.truncation ? (' · 中心 ' + blockResult.truncation.center.kept + '/' + blockResult.truncation.center.available + '，前 ' + blockResult.truncation.before.kept + '/' + blockResult.truncation.before.available + '，后 ' + blockResult.truncation.after.kept + '/' + blockResult.truncation.after.available) : '')),
        h('pre', { style: { whiteSpace: 'pre-wrap' } }, blockResult.text),
        h('p', null, '中心：第 ' + blockResult.center.page + ' 页 · 来源 ' + (blockResult.center.origin === 'ocr' ? '识别' : '文字层') + ' · 置信度 ' + (blockResult.center.confidence ?? '未知')),
        h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void locateBlock(blockResult.center) }, '定位回原图')),
      ['search', 'file', 'ids'].includes(blockResult?.mode) && h('ul', { 'data-block-results': blockResult.mode },
        (blockResult.blocks || blockResult.results || []).map(hit => h('li', { key: hit.blockId }, h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void locateBlock(hit) }, '第 ' + hit.page + ' 页 · 定位'), ' ', h(P01Snippet, { text: hit.snippet || hit.text }), hit.origin && h('small', null, ' · 来源 ' + (hit.origin === 'ocr' ? '识别' : '文字层') + ' · 置信度 ' + (hit.confidence ?? '未知') + (Array.isArray(hit.bbox) ? (' · bbox ' + hit.bbox.join(',')) : '')))))),
    h('section', { 'aria-label': '视觉转录', style: { marginTop: 10 } }, h('h4', null, '扫描页视觉转录（失败自动回退本机 OCR）'),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
        h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void checkVision() }, '检查三层就绪'),
        h('label', null, h('input', { type: 'checkbox', checked: allowExternalVision, onChange: e => setAllowExternalVision(e.target.checked) }), '允许外发到已配置视觉端点（默认否）'),
        h('button', { type: 'button', className: 'juscite-home-button', disabled: busy, onClick: () => void runVision() }, '视觉转录当前页')),
      visionReadiness && h('p', { className: 'juscite-home-muted', 'data-vision-readiness': visionReadiness.level || '' }, '配置可用 ' + (visionReadiness.configurationAvailable ? '是' : '否') + ' · 本机 OCR 可导入 ' + (visionReadiness.localOcrImportable ? '是' : '否') + ' · 合成图可处理 ' + (visionReadiness.syntheticImageProcessable ? '是' : '否')),
      visionError && h('p', { role: 'alert', className: 'juscite-home-error' }, visionError),
      visionResult && h('div', { 'data-vision-result': visionResult.status || '' }, h('p', null, '状态 ' + visionResult.status + ' · 来源 ' + (visionResult.source || '无') + (visionResult.fallback ? (' · 回退原因 ' + visionResult.fallbackReason) : '') + (visionResult.cached ? ' · 命中缓存' : '')), visionResult.errors && h('p', { role: 'alert' }, '视觉 ' + visionResult.errors.vision + '；本机 OCR ' + visionResult.errors.localOcr), visionResult.text && h('pre', { style: { whiteSpace: 'pre-wrap' } }, visionResult.text))),
    h('section', { 'aria-label': '续读检查点', style: { marginTop: 10 } }, h('h4', null, '有界读续读（取消保已读）'),
      h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
        h('label', null, '读到第 ', h('input', { type: 'number', min: 1, 'aria-label': '读取范围 pageTo', value: pageTo, onChange: e => setPageTo(Number(e.target.value) || 1), style: { width: 64 } }), ' 页'),
        h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void saveCp(false) }, '记录已读'),
        h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void saveCp(true) }, '取消并保留已读'),
        h('button', { type: 'button', className: 'juscite-home-button', onClick: () => void readCp() }, '读取续读状态')),
      cpResult?.stale && h('p', { role: 'alert' }, '材料版本已变化（stale）：请重新选择阅读范围。'),
      cpResult?.checkpoint && !cpResult.stale && h('p', { 'data-checkpoint-state': cpResult.checkpoint.state }, '已读 ' + cpResult.checkpoint.donePages.length + ' / ' + cpResult.checkpoint.pageTo + ' 页 · 状态 ' + cpResult.checkpoint.state + (cpResult.checkpoint.nextPage ? (' · 下一页 ' + cpResult.checkpoint.nextPage) : ' · 已完成')),
      cpResult?.continueAvailable && h('button', { type: 'button', className: 'juscite-home-button', 'data-continue-read': '', onClick: () => void loadPage(activeItem, cpResult.checkpoint.nextPage) }, '继续读第 ' + cpResult.checkpoint.nextPage + ' 页')))
}

function ReaderActiveDocument({ caseId, activeItem, readerPage, setReaderPage, dpi, setDpi, zoomWidth, setZoomWidth, busy, setBusy, readerError, pageImage, highlight, setHighlight, loadPage, closeReader, threadId, turnId, donePages, setError }) {
  return h('section', { 'data-material-reader-document': activeItem.id, 'data-render-key': activeItem.id + ':' + activeItem.revision, style: { marginTop: 12, paddingTop: 8, borderTop: '1px solid var(--ds-border)' } },
    h('header', { className: 'juscite-home-row' }, h('h3', null, '阅读：' + activeItem.name + ' · 版本 ' + activeItem.revision), h('button', { type: 'button', className: 'juscite-home-button', onClick: closeReader }, '关闭文档（销毁页图状态）')),
    h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', margin: '6px 0' } },
      h('button', { type: 'button', className: 'juscite-home-button', disabled: busy || readerPage <= 1, onClick: () => void loadPage(activeItem, readerPage - 1) }, '上一页'),
      h('label', null, '页 ', h('input', { type: 'number', min: 1, 'aria-label': '阅读页码', value: readerPage, onChange: e => setReaderPage(Number(e.target.value) || 1), style: { width: 64 } })),
      h('button', { type: 'button', className: 'juscite-home-button', disabled: busy, onClick: () => void loadPage(activeItem, readerPage) }, '翻到该页'),
      h('button', { type: 'button', className: 'juscite-home-button', disabled: busy, onClick: () => void loadPage(activeItem, readerPage + 1) }, '下一页'),
      h('label', null, 'dpi ', h('select', { 'aria-label': '渲染 dpi', value: dpi, onChange: e => { const n = Number(e.target.value); setDpi(n); void loadPage(activeItem, readerPage, n, zoomWidth) } }, [72, 150, 300].map(v => h('option', { key: v, value: v }, String(v))))),
      h('label', null, '等比宽度 ', h('input', { type: 'number', min: 16, max: 4000, 'aria-label': '等比宽度', value: zoomWidth, onChange: e => setZoomWidth(e.target.value), style: { width: 80 } })),
      h('button', { type: 'button', className: 'juscite-home-button', disabled: busy, onClick: () => void loadPage(activeItem, readerPage, dpi, zoomWidth) }, '应用缩放')),
    readerError && h('p', { role: 'alert', className: 'juscite-home-error' }, readerError),
    pageImage && h('div', { style: { position: 'relative', display: 'inline-block', maxWidth: '100%' } },
      h('img', { alt: activeItem.name + ' 页 ' + pageImage.page, src: pageImage.url, style: { maxWidth: '100%', height: 'auto', display: 'block' }, 'data-page-width': pageImage.widthPx || '', 'data-page-height': pageImage.heightPx || '' }),
      highlight && highlight.page === pageImage.page && h('div', { 'data-block-highlight': '', style: { position: 'absolute', left: highlight.left + '%', top: highlight.top + '%', width: highlight.width + '%', height: highlight.height + '%', border: '2px solid #d97706', pointerEvents: 'none' } })),
    h('p', { className: 'juscite-home-muted' }, '页图只输出派生 PNG，不改原件；页缓存键含材料 FID+版本+页+dpi/宽度。'),
    h(ReaderDocumentTools, { caseId, activeItem, readerPage, dpi, busy, setBusy, loadPage, pageImage, setHighlight, threadId, turnId, donePages, setError }))
}

async function fetchThumbUpdate(caseId, item, thumbEtags) {
  const params = new URLSearchParams({ caseId, materialId: item.id, revision: item.revision, page: '1', width: '320', encoding: 'base64', ...(thumbEtags.current[item.id] ? { ifNoneMatch: thumbEtags.current[item.id] } : {}) })
  const v = await p01Request('/materials/thumbnail?' + params)
  if (v.notModified) return prev => ({ ...prev, [item.id]: { ...prev[item.id], revalidated: true, error: '' } })
  thumbEtags.current[item.id] = v.etag
  return prev => ({ ...prev, [item.id]: { url: 'data:' + (v.mediaType || 'image/jpeg') + ';base64,' + v.dataBase64, etag: v.etag, widthPx: v.widthPx, heightPx: v.heightPx, error: '' } })
}

async function fetchReaderPage(caseId, item, pageNumber, dpiVal, widthVal, recentRead) {
  const p = new URLSearchParams({ caseId, materialId: item.id, revision: item.revision, page: String(pageNumber), dpi: String(dpiVal), encoding: 'base64', ...(widthVal ? { width: String(widthVal) } : {}) })
  const v = await p01Request('/materials/pages?' + p)
  const list = recentRead.current[item.revision] || []
  if (!list.includes(v.page)) recentRead.current[item.revision] = [...list, v.page].sort((a, b) => a - b)
  return { image: { url: 'data:' + (v.mediaType || 'image/png') + ';base64,' + v.dataBase64, widthPx: v.widthPx, heightPx: v.heightPx, page: v.page, revision: v.revision, cached: v.cached, etag: v.etag }, page: v.page, done: recentRead.current[item.revision] }
}

export function MaterialReaderPanel(props = {}) {
  const [caseId, setCaseId] = useState(props.navigationTarget?.caseId || ''), [items, setItems] = useState([]), [counts, setCounts] = useState(null)
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
  const [activeItem, setActiveItem] = useState(null), [readerPage, setReaderPage] = useState(1), [dpi, setDpi] = useState(150), [zoomWidth, setZoomWidth] = useState('')
  const [pageImage, setPageImage] = useState(null), [readerError, setReaderError] = useState(''), [highlight, setHighlight] = useState(null)
  const [passwords, setPasswords] = useState({}), [sharedPassword, setSharedPassword] = useState(''), [selectedUnlock, setSelectedUnlock] = useState([]), [unlockResults, setUnlockResults] = useState([])
  const [thumbs, setThumbs] = useState({}), [thumbsLoading, setThumbsLoading] = useState({}), [donePages, setDonePages] = useState([])
  const threadId = props.threadId || props.activeThreadId || 'local-thread', [turnId] = useState('turn-' + (props.activeThreadId || 'local')), thumbEtags = useRef({}), recentRead = useRef({})
  useEffect(() => { const clear = () => setPasswords({}); window.addEventListener('beforeunload', clear); return () => { window.removeEventListener('beforeunload', clear); recentRead.current = {} } }, [])
  const loadSecurity = async overrideCaseId => {
    const target = overrideCaseId ?? caseId; if (!target) return
    setBusy(true); setError('')
    try { const v = await p01Request('/materials/security?' + new URLSearchParams({ caseId: target })); setItems(v.items || []); setCounts(v.counts || null) }
    catch (f) { setError(fmtErr(f)) } finally { setBusy(false) }
  }
  useEffect(() => { if (caseId) void loadSecurity(caseId) }, [caseId])
  useEffect(() => { if (activeItem) { recentRead.current[activeItem.revision] = recentRead.current[activeItem.revision] || []; setHighlight(null) } }, [activeItem?.id, activeItem?.revision])
  const loadThumbnail = async item => {
    if (!caseId || !item?.id || !item?.revision) return
    setThumbsLoading(p => ({ ...p, [item.id]: true }))
    try { setThumbs(await fetchThumbUpdate(caseId, item, thumbEtags)) }
    catch (f) { setThumbs(p => ({ ...p, [item.id]: { ...p[item.id], error: (f.code || f.message) } })) } finally { setThumbsLoading(p => ({ ...p, [item.id]: false })) }
  }
  const loadPage = async (item, pageNumber, dpiVal = dpi, widthVal = zoomWidth) => {
    if (!caseId || !item?.id) return
    setReaderError(''); setHighlight(null); setBusy(true)
    try { const r = await fetchReaderPage(caseId, item, pageNumber, dpiVal, widthVal, recentRead); setPageImage(r.image); setReaderPage(r.page); setDonePages(r.done) }
    catch (f) { setPageImage(null); setReaderError(fmtErr(f)) } finally { setBusy(false) }
  }
  const openMaterial = async (item, pageNumber = 1) => {
    setActiveItem(item); setPageImage(null); setReaderPage(pageNumber)
    if (item.previewable !== false) await loadPage(item, pageNumber)
    else setReaderError('[' + (item.reason || item.status) + '] ' + (P01_STATUS[item.status] || item.status))
  }
  const runUnlock = async (body, onDone) => {
    setBusy(true); setError(''); setNotice('')
    try { const v = await p01Request('/materials/unlock', body); await onDone(v); await loadSecurity(); const fid = v.derivedFid || (v.results || []).find(r => r.fid)?.fid; if (fid) { const d = (await p01Request('/materials/security?' + new URLSearchParams({ caseId }))).items.find(e => e.id === fid); if (d) await openMaterial(d, 1) } }
    catch (f) { setError(fmtErr(f)) } finally { setBusy(false) }
  }
  const unlockSingle = item => runUnlock({ caseId, materialId: item.id, revision: item.revision, password: passwords[item.id] || '', requestId: 'ui-single-' + Date.now().toString(36) }, v => { setNotice(v.results?.[0]?.status === 'unlocked' ? '已解锁为可写 PDF 副本，可在阅读器打开。' : '解锁未完成：' + (v.results?.[0]?.error || v.results?.[0]?.status || 'locked')); setPasswords(p => ({ ...p, [item.id]: '' })) })
  const unlockBatch = () => {
    const targets = items.filter(it => selectedUnlock.includes(it.id))
    if (!targets.length) { setNotice('请先勾选需要解锁的卷宗。'); return }
    void runUnlock({ caseId, files: targets.map(it => ({ itemId: it.id, sourceRevision: it.revision, ...(passwords[it.id] ? { passwords: [passwords[it.id]] } : {}) })), requestId: 'ui-batch-' + Date.now().toString(36), ...(sharedPassword ? { passwords: [sharedPassword] } : {}) }, v => { setUnlockResults(v.results || []); setNotice('批次已返回：成功 ' + (v.unlocked || 0) + '，未解锁 ' + (v.locked || 0) + '，失败 ' + (v.failed || 0) + '；单件失败不中止批次。'); setPasswords({}); setSharedPassword('') })
  }
  return h('section', { className: 'juscite-home-card', 'aria-label': '卷宗页图阅读器', 'data-material-reader': '' },
    h('header', { className: 'juscite-home-row' }, h('h2', null, '卷宗页图阅读器'), h('label', null, '案件 ', h('input', { 'aria-label': '卷宗阅读案件', value: caseId, onChange: e => setCaseId(e.target.value.trim()), placeholder: '案件 id' })), h('button', { type: 'button', className: 'juscite-home-button', disabled: busy || !caseId, onClick: () => void loadSecurity() }, '刷新材料')),
    counts && h('p', { className: 'juscite-home-muted', 'data-material-security-counts': '' }, '共 ' + counts.total + ' 件 · 可读 ' + counts.ready + ' · locked ' + counts.locked + ' · needsPassword ' + counts.needsPassword + ' · 失败 ' + counts.failed),
    error && h('p', { role: 'alert', className: 'juscite-home-error' }, error), notice && h('p', { role: 'status', className: 'juscite-home-muted' }, notice),
    h(ReaderItemList, { items, selectedUnlock, setSelectedUnlock, thumbs, thumbsLoading, passwords, setPasswords, busy, openMaterial, loadThumbnail, unlockSingle }),
    h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 } },
      h('input', { type: 'password', autoComplete: 'off', 'aria-label': '同批共用口令', placeholder: '同批共用口令（仅本次内存，不保存不打印）', value: sharedPassword, onChange: e => setSharedPassword(e.target.value) }),
      h('button', { type: 'button', className: 'juscite-home-button', disabled: busy || !selectedUnlock.length, onClick: unlockBatch }, '批量解锁所选（单件错误不中止）'),
      h('button', { type: 'button', className: 'juscite-home-button', onClick: () => { setPasswords({}); setSharedPassword('') } }, '清除会话口令')),
    unlockResults.length > 0 && h('ul', { 'data-unlock-results': '' }, unlockResults.map((r, i) => h('li', { key: i }, (r.itemId || '') + ' · ' + (r.status || r.error || '') + (r.fid ? (' → 派生 ' + r.fid) : '')))),
    activeItem ? h(ReaderActiveDocument, { caseId, activeItem, readerPage, setReaderPage, dpi, setDpi, zoomWidth, setZoomWidth, busy, setBusy, readerError, pageImage, highlight, setHighlight, loadPage, closeReader: () => { setActiveItem(null); setPageImage(null); setHighlight(null); setReaderError('') }, threadId, turnId, donePages, setError })
      : h('p', { className: 'juscite-home-muted' }, '选择一份材料打开页图阅读器；口令仅保留在本页会话内存，离开即清除，不写入本地存储。'))
}
