import { h, MIME, OFFICE_LABELS, OFFICE_MIMES, officeFileTypeOf, officeKindOf } from './client-core.js'
import { useSelectionSafe } from './word-selection.js'

export function scheduleIdleSave({ isDirty, isBusy, save, idleMs = 5000, onError }) {
  let timer = null
  const arm = () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      if (isDirty() && !isBusy()) Promise.resolve().then(save).catch((f) => { if (onError) onError(f) })
    }, idleMs)
    if (timer && timer.unref) timer.unref()
  }
  return { reset: arm, cancel: () => { if (timer) { clearTimeout(timer); timer = null } } }
}

export function recoveryPane({ sessions, busy, onRecover, onDiscard }) {
  return h('div', { className: 'jd-recovery', role: 'alert' },
    h('strong', null, '上次的外部编辑会话未正常结束'),
    h('p', null, '以下受管副本在上次退出时仍在编辑中。恢复只载入已保存回库的版本内容；副本里尚未回库的修改不会被伪装成已找回。'),
    sessions.map((row) => h('div', { className: 'jd-actions', key: row.id },
      h('span', null, (row.copy_path || '').split(/[\\/]/).at(-1) + ' · 基线 r' + row.base_revision + (row.conflict ? ' · 有冲突待处理' : '')),
      h('button', { type: 'button', disabled: busy, onClick: () => onRecover(row) }, '恢复'),
      h('button', { type: 'button', disabled: busy, onClick: () => onDiscard(row) }, '丢弃副本'))))
}

export function renderEditorFailurePane({ failure, busy, onRetry, onDownloadOriginal, onExitToWorkspace }) {
  if (!failure || !failure.code) return null
  const summary = failure.code === 'bridge_unavailable' ? '文档服务桥未就绪（' + (failure.detail || 'Office 脚本未加载') + '）'
    : failure.code === 'vendor_missing' ? '编辑器资源缺失（' + (failure.detail || '缺失文件未知') + '）'
    : '文书打开失败（' + (failure.detail || '原因未知') + '）'
  return h('div', { className: 'jd-editor-failure', role: 'alert', 'data-editor-failure': failure.code },
    h('strong', null, summary),
    h('p', { className: 'jd-muted' }, failure.draftKept ? '失败前输入的草稿仍保留在内存中：重试将带回已输入内容，不会被清空。' : '可重试重新挂载编辑器；下载现原件或返回工作台均不改动文书内容。'),
    h('div', { className: 'jd-actions' },
      h('button', { type: 'button', disabled: busy, onClick: onRetry }, '重试'),
      h('button', { type: 'button', disabled: busy, onClick: onDownloadOriginal }, '下载现原件'),
      h('button', { type: 'button', disabled: busy || typeof onExitToWorkspace !== 'function', onClick: onExitToWorkspace }, '返回工作台')))
}

export function groupAgentChanges(native, proposals) {
  const grouped = [], paired = new Set()
  const compare = (a, b) => { for (let i = 0; i < Math.max(a.length, b.length); i++) { const o = (a[i] ?? -1) - (b[i] ?? -1); if (o) return o } return 0 }
  const adjacent = (a, b) => JSON.stringify(a.end) === JSON.stringify(b.start) || (a.end?.length === 2 && b.start?.length === 2 && a.end[0] + 1 === b.start[0] && b.start[1] === 0)
  for (const proposal of proposals.filter((r) => r.status === 'applied')) {
    const matches = (type) => native.filter((r) => !paired.has(r.id) && r.author === proposal.author && r.type === type && (type === 'deletion' ? r.deletedText === proposal.before : r.insertedText === proposal.after) && (proposal.paragraphIndex === undefined || r.paragraphIndex === proposal.paragraphIndex))
    const removed = proposal.before ? matches('deletion') : [null], added = proposal.after ? matches('insertion') : [null], candidates = []
    for (const del of removed) for (const ins of added) {
      const rows = [del, ins].filter(Boolean).sort((a, b) => compare(a.start || [], b.start || []))
      if (!rows.length || (rows.length === 2 && (rows[0].paragraphId !== rows[1].paragraphId || !adjacent(rows[0], rows[1])))) continue
      const before = rows[0].contextBefore || '', after = rows.at(-1).contextAfter || ''
      const bAt = proposal.contextBefore ? before.lastIndexOf(proposal.contextBefore) : before.length, aAt = proposal.contextAfter ? after.indexOf(proposal.contextAfter) : 0
      if (bAt < 0 || aAt < 0) continue
      candidates.push({ rows, distance: before.length - bAt - (proposal.contextBefore?.length || 0) + aAt })
    }
    candidates.sort((a, b) => a.distance - b.distance)
    if (!candidates.length || (candidates.length > 1 && candidates[0].distance === candidates[1].distance)) continue
    const nativeIds = [...candidates[0].rows].sort((a, b) => (a.type === 'deletion' ? 0 : 1) - (b.type === 'deletion' ? 0 : 1)).map((r) => r.id)
    nativeIds.forEach((id) => paired.add(id))
    const firstRow = candidates[0].rows[0]
    grouped.push({ id: 'agent-' + proposal.id, proposalId: proposal.id, nativeIds, author: proposal.author, deletedText: proposal.before, insertedText: proposal.after, paragraphIndex: proposal.paragraphIndex ?? firstRow?.paragraphIndex, baseRevision: proposal.base_revision ?? proposal.revision })
  }
  return [...grouped, ...native.filter((r) => !paired.has(r.id))]
}

export function trackedBulkWorkset(items, bulk) {
  if (!Array.isArray(items)) return []
  if (bulk.grain === 'literal') return bulk.literal.trim() === '' ? [] : items.filter((r) => (r.text || '').includes(bulk.literal.trim()))
  if (bulk.grain === 'author') return bulk.author === '' ? [] : items.filter((r) => r.author === bulk.author)
  return items
}

const trackChains = new WeakMap()
export function serializeTrackChanges(native, wanted, fn) {
  const api = typeof native === 'function' ? native() : native
  if (!api || typeof api.asc_SetLocalTrackRevisions !== 'function') return Promise.reject(new Error('先打开文书并载入编辑器'))
  const chain = trackChains.get(api) || Promise.resolve()
  const op = () => (async () => {
    const prior = wanted === null ? undefined : Boolean(api.asc_GetLocalTrackRevisions())
    if (wanted !== null) api.asc_SetLocalTrackRevisions(wanted === 'suggesting')
    try { return await fn() } finally {
      if (wanted !== null) {
        api.asc_SetLocalTrackRevisions(prior)
        if (Boolean(api.asc_GetLocalTrackRevisions()) !== prior) throw new Error('修订模式未能还原（文档不得残留修订开关变化）：请在原生审阅菜单核对')
      }
    }
  })()
  const run = chain.then(op, op)
  trackChains.set(api, run.then(() => {}, () => {}))
  return run
}

async function probeAsset(url) {
  try { const r = await fetch(url, { method: 'GET' }); return Boolean(r && r.ok) } catch { return false }
}

export async function classifyDocxMountFailure({ assetBase, error, docsApiPresent = false, innerFramePresent = false } = {}) {
  const message = String((error && error.message) || error || '')
  if (!assetBase) return { code: 'vendor_missing', detail: '编辑器资源地址（assetBase）未配置' }
  if (message.includes('静态资源未能加载')) return { code: 'vendor_missing', detail: assetBase + 'onlyoffice/index.html' }
  if (error?.requestType === 'document:open-buffer' || message.includes('Word 操作超时：document:open-buffer')) return { code: 'document_open_failed', detail: message }
  if (!docsApiPresent) {
    if (innerFramePresent) return { code: 'document_open_failed', detail: message }
    const url = assetBase + 'onlyoffice/index.html'
    return (await probeAsset(url)) ? { code: 'bridge_unavailable', detail: 'Office 脚本未加载（onlyoffice api.js 未定义 window.DocsAPI）' } : { code: 'vendor_missing', detail: url }
  }
  return innerFramePresent ? { code: 'document_open_failed', detail: message } : { code: 'vendor_missing', detail: assetBase + 'onlyoffice/web-apps/（编辑器内层框架未建立）' }
}

function collectEditorChanges(nativeApi, inner, state, onChanges) {
  const api = nativeApi(), constants = inner().Asc.c_oAscRevisionsChangeType, wrappers = api.GetDocument().GetAllParagraphs()
  const items = Object.values(api.asc_GetTrackRevisionsReportByAuthors()).flat().map((change) => {
    if (!state.identities.has(change)) state.identities.set(change, 'revision-' + ++state.revSeq)
    const id = state.identities.get(change), type = change.get_Type(), raw = change.get_Value()
    const text = Array.isArray(raw) ? raw.filter((v) => typeof v === 'string').join('') : typeof raw === 'string' ? raw : ''
    state.revisions.set(id, change)
    const pos = (v) => (v ? v.ub.slice(0, v.Zq) : []), start = pos(change.get_StartPos()), end = pos(change.get_EndPos())
    const paragraphIndex = wrappers.findIndex((w) => w.Ha === change.Element), wrapper = wrappers[paragraphIndex]
    if (change.Element && !state.paragraphs.has(change.Element)) state.paragraphs.set(change.Element, 'paragraph-' + ++state.paraSeq)
    const els = wrapper ? Array.from({ length: wrapper.GetElementsCount() }, (_, i) => wrapper.GetElement(i)?.GetText?.() || '') : []
    return {
      id, type: type === constants.TextAdd ? 'insertion' : type === constants.TextRem ? 'deletion' : 'formatting',
      author: change.get_UserName(), date: change.get_DateTime(), deletedText: type === constants.TextRem ? text : '', insertedText: type === constants.TextAdd ? text : '', excerpt: text,
      paragraphId: state.paragraphs.get(change.Element), paragraphIndex, start, end,
      contextBefore: start.length === 2 ? els.slice(0, start[0]).join('') + (els[start[0]] || '').slice(0, start[1]) : '',
      contextAfter: end.length === 2 ? (els[end[0]] || '').slice(end[1]) + els.slice(end[0] + 1).join('') : '',
    }
  })
  onChanges?.({ items })
  return items
}

function freezeEditorSelection(nativeApi, kind, isWord, current) {
  const api = nativeApi()
  if (!api) throw new Error('编辑器不可用（只读）：无法冻结选区')
  const documentId = current?.id ?? null, revision = current?.revision ?? null
  if (isWord) {
    const snap = useSelectionSafe(api, current)
    if (!snap || !snap.text) throw new Error('当前没有可冻结的 Word 选区')
    return { ...snap, fileType: 'word', locator: { type: 'docx', documentId, sourceRevision: revision, anchor: snap.anchor } }
  }
  let selection = null
  try { selection = typeof api.asc_getSelection === 'function' ? api.asc_getSelection() : null } catch { selection = null }
  if (!selection) throw new Error((kind === 'xlsx' ? '表格' : '幻灯片') + '编辑器未提供可冻结选区接口（只读记录）')
  const txt = (v) => String(v ?? '')
  if (kind === 'xlsx') {
    const sheet = txt(selection?.getActiveSheet?.()?.name ?? selection?.sheet ?? selection?.sheetName ?? selection?.activeSheet ?? '')
    const range = txt(selection?.getAddress?.() ?? selection?.asc_getAddress?.() ?? selection?.range ?? selection?.getRange?.() ?? selection?.toString?.() ?? '')
    if (!sheet && !range) throw new Error('表格选区为空，无法冻结 sheet+range')
    return { documentId, revision, fileType: 'cell', text: range, sheet, range, anchor: JSON.stringify({ sheet, range }), locator: { type: 'xlsx', documentId, sourceRevision: revision, sheet, range } }
  }
  const sr = selection?.getCurrentSlide?.() ?? selection?.slide ?? selection?.slideIndex ?? api.asc_getCurrentSlide?.()
  const slide = typeof sr === 'number' ? sr + 1 : typeof sr?.getIndex === 'function' ? Number(sr.getIndex()) + 1 : Number.isFinite(Number(sr)) ? Number(sr) + 1 : txt(sr)
  const object = txt(selection?.getObjectId?.() ?? selection?.objectId ?? selection?.id ?? '')
  const text = txt(selection?.getText?.() ?? selection?.text ?? api.asc_GetSelectedText?.() ?? '').trim()
  if (slide === '' && !object && !text) throw new Error('幻灯片选区为空，无法冻结 slide+object/text')
  return { documentId, revision, fileType: 'slide', text, slide, object, anchor: JSON.stringify({ slide, object }), locator: { type: 'pptx', documentId, sourceRevision: revision, slide, object, text } }
}

function createEditorActions({ frame, inner, nativeApi, send, refreshChanges, revisions, isWord, kind, defaultSaveExt, cleanup }) {
  return {
    frame, nativeApi, refreshChanges, searchSettings: () => new (inner().AscCommon.CSearchSettings)(),
    async save(targetExt = defaultSaveExt) { const r = await send('document:save', { targetExt }); return new Uint8Array(await r.file.arrayBuffer()) },
    async decide(id, decision) {
      const change = revisions.get(id); if (!change) throw new Error('修订已变更，请重新载入后审阅')
      const api = nativeApi(), sig = (v) => JSON.stringify([v.get_Type(), v.get_UserName(), v.get_DateTime(), v.get_Value()])
      const key = sig(change), active = Object.values(api.asc_GetTrackRevisionsReportByAuthors()).flat(), pos = (v) => JSON.stringify(v.get_StartPos())
      const candidates = active.includes(change) ? [change] : active.filter((v) => sig(v) === key && v.Element === change.Element && pos(v) === pos(change))
      if (candidates.length !== 1) throw new Error('修订定位已变化，无法唯一决定此项，请重新载入后审阅')
      const before = active.filter((v) => sig(v) === key).length
      if (decision === 'accept') api.asc_AcceptChanges(candidates[0]); else api.asc_RejectChanges(candidates[0])
      if (Object.values(api.asc_GetTrackRevisionsReportByAuthors()).flat().filter((v) => sig(v) === key).length >= before) throw new Error('编辑器未完成修订决定，请在原生审阅菜单核对')
      refreshChanges()
    },
    async locate(id) {
      const change = revisions.get(id), api = nativeApi(); if (!change) throw new Error('修订已变更，无法定位')
      for (let c = 0; c <= refreshChanges().length; c++) { api.asc_GetNextRevisionsChange(); if (api.asc_GetRevisionsChangesStack().includes(change)) return }
      throw new Error('当前修订未能定位，请在原生审阅菜单选择上一项或下一项')
    },
    setMode(mode) { if (isWord) nativeApi().asc_SetLocalTrackRevisions(mode === 'suggesting') },
    kind, fileType: officeFileTypeOf(kind),
    freezeSelection: (current) => freezeEditorSelection(nativeApi, kind, isWord, current),
    destroy: cleanup,
  }
}

export async function createDocxEditor({ element, toolbar, bytes, filename, assetBase, onChange, onChanges, onError, readyTimeoutMs = 60000, fileType = '' }) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const declared = String(fileType || '').toLowerCase(), kind = ['docx', 'xlsx', 'pptx'].includes(declared) ? declared : officeKindOf(filename)
  const isWord = kind === 'docx', mimeType = OFFICE_MIMES[kind] || MIME, defaultSaveExt = kind === 'xlsx' ? 'XLSX' : kind === 'pptx' ? 'PPTX' : 'DOCX'
  const frame = document.createElement('iframe'), pending = new Map(), st = { revisions: new Map(), identities: new WeakMap(), paragraphs: new WeakMap(), revSeq: 0, paraSeq: 0 }
  let seq = 0, poll, readyResolve, readyReject
  frame.title = (OFFICE_LABELS[kind] || 'Word') + ' 文书编辑器'; frame.className = 'jd-onlyoffice'; toolbar.hidden = true
  const inner = () => frame.contentDocument?.querySelector('iframe[name="frameEditor"]')?.contentWindow, nativeApi = () => inner()?.Asc?.editor
  const ready = new Promise((res, rej) => { readyResolve = res; readyReject = rej }); ready.catch(() => {})
  const readyGate = ready.then(() => new Promise(() => {})), readyTimeout = setTimeout(() => readyReject(new Error('Word 编辑器未能在 60 秒内就绪')), readyTimeoutMs)
  const receive = (event) => {
    if (event.source !== frame.contentWindow) return
    const { id, type, payload } = event.data || {}
    if (type === 'document:editor-ready') { clearTimeout(readyTimeout); readyResolve() }
    const req = pending.get(id); if (!req) return
    clearTimeout(req.timeout); pending.delete(id)
    if (type === 'document:error') req.reject(Object.assign(new Error(payload?.message || 'Word 操作未完成'), { requestType: req.type }))
    else req.resolve(payload)
  }
  window.addEventListener('message', receive)
  const send = (type, payload = {}) => new Promise((resolve, reject) => {
    const id = 'juscite-docx-' + ++seq
    const timeout = setTimeout(() => { pending.delete(id); reject(new Error('Word 操作超时：' + type)) }, 65000)
    pending.set(id, { resolve, reject, timeout, type }); frame.contentWindow.postMessage({ id, type, payload }, '*')
  })
  const refreshChanges = () => (isWord ? collectEditorChanges(nativeApi, inner, st, onChanges) : [])
  try {
    const loaded = new Promise((res, rej) => { frame.onload = res; frame.onerror = () => rej(new Error('Word 静态资源未能加载')) })
    frame.src = assetBase + 'onlyoffice/index.html?embed=1&lang=zh-CN'; element.replaceChildren(frame)
    await Promise.race([loaded, readyGate])
    const openName = new RegExp('\\.' + kind + '$', 'i').test(filename || '') ? filename : (filename || '文书') + '.' + kind
    await Promise.race([send('document:open-buffer', { fileName: openName, buffer: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), mimeType, fileType: officeFileTypeOf(kind), readonly: false }), readyGate])
    await ready
    if (isWord) {
      nativeApi().asc_registerCallback('asc_onDocumentModifiedChanged', (mod) => { if (mod) { onChange?.(); refreshChanges() } })
      refreshChanges(); poll = setInterval(() => { try { refreshChanges() } catch (e) { onError?.(e) } }, 500)
    } else try { nativeApi().asc_registerCallback?.('asc_onDocumentModifiedChanged', (mod) => { if (mod) onChange?.() }) } catch {}
  } catch (error) {
    const facts = { docsApiPresent: Boolean(frame.contentWindow && frame.contentWindow.DocsAPI), innerFramePresent: Boolean(inner()) }
    clearTimeout(readyTimeout); window.removeEventListener('message', receive)
    pending.forEach((r) => { clearTimeout(r.timeout); r.reject(new Error('文书编辑器已停止挂载')) }); pending.clear(); frame.remove()
    const classified = await classifyDocxMountFailure({ assetBase, error, ...facts })
    throw Object.assign(new Error(classified.detail), { code: classified.code, detail: classified.detail })
  }
  const cleanup = () => { clearInterval(poll); clearTimeout(readyTimeout); window.removeEventListener('message', receive); pending.forEach((r) => { clearTimeout(r.timeout); r.reject(new Error('文书编辑器已关闭')) }); frame.remove() }
  return createEditorActions({ frame, inner, nativeApi, send, refreshChanges, revisions: st.revisions, isWord, kind, defaultSaveExt, cleanup })
}

export async function updateDocumentFields({ editor: current, save: saveCurrent } = {}) {
  if (!current || typeof current.nativeApi !== 'function') throw new Error('先打开文书并载入编辑器')
  const api = current.nativeApi()
  if (!api || typeof api.asc_UpdateFields !== 'function') throw new Error('当前编辑器不支持引用域刷新（asc_UpdateFields 不可用），请在 Word/OnlyOffice 原生菜单更新域')
  api.asc_UpdateFields(false)
  if (typeof saveCurrent !== 'function') throw new Error('缺少现 save（expectedRevision CAS）通道，未保存刷新结果')
  return await saveCurrent()
}

export async function exportNativePdf({ editor: current, document: entry, save: saveCurrent, changeToken, download } = {}) {
  if (!current || typeof current.save !== 'function') throw new Error('先打开文书并载入编辑器')
  if (!entry) throw new Error('先打开文书')
  if (typeof changeToken !== 'function') throw new Error('缺少导出时点标记（changeToken），无法如实标注来源版本，已停止导出')
  if (typeof saveCurrent === 'function') await saveCurrent()
  const live = typeof entry === 'function' ? entry() : entry
  if (!live || live.revision === undefined) throw new Error('文书版本信息缺失，无法标注 PDF 来源版本')
  const baseRevision = live.revision, tokenAtStart = changeToken(), bytes = await current.save('PDF'), mutated = changeToken() !== tokenAtStart
  const result = { bytes, baseRevision, sourceRevision: mutated ? null : baseRevision, draftSnapshotId: mutated ? `draft-r${baseRevision}-${tokenAtStart}` : null }
  if (typeof download === 'function') download(result.bytes, result)
  return result
}

export function renderPdfOptions({ flags, onFlags, onExport, busy = false, disabled = false } = {}) {
  if (!flags || typeof onFlags !== 'function' || typeof onExport !== 'function') throw new Error('renderPdfOptions 需要 flags/onFlags/onExport')
  return h('div', { className: 'jd-actions', role: 'group', 'aria-label': 'PDF 导出选项' },
    h('label', null, h('input', { type: 'checkbox', checked: !!flags.pdfa, disabled: busy || disabled, onChange: (e) => onFlags({ ...flags, pdfa: e.target.checked }) }), ' PDF/A-2b'),
    h('label', null, h('input', { type: 'checkbox', checked: !!flags.tagged, disabled: busy || disabled, onChange: (e) => onFlags({ ...flags, tagged: e.target.checked }) }), ' tagged'),
    h('button', { type: 'button', disabled: busy || disabled || (!flags.pdfa && !flags.tagged), onClick: onExport }, '导出归档 PDF'))
}
