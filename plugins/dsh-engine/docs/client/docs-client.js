import {Conversion} from './conversion.js'
import { SignaturesPanel, BatchDownloadPanel, SignaturesPage, RequestList, ParticipantEditor, SigningWorkflowPage, VIEW_META, SignaturesView, routeDraftState, reorderRecipientsImmutable, RecipientListPanel, RecipientSignPage, renderSigningPanel, renderTemplateAdminActions, renderInviteMailDialog, DefaultSignatureProfilePanel } from './signatures-client.js'
import { mountPdf, registerPdfPage, verifyPanel, selfSignPanel, PdfViewerPage, DOCX_READONLY_HINT } from './pdf-client.js'
import { AnnotationSourceView, bindSourceHighlight, convert, chatSourceHighlightId, parseHighlightId, searchHighlight, markStaleSources, safeOpenSourceUrl, ANNOTATION_VIEW_CSS } from './annotation-view.tsx'
import { WidgetPrefillPanel, widgetDataValue, syncDateWidgets, validatePrefillWidgets, removePrefillWidgetAndPruneRoles, createPrefillSession } from './pdf-widget-prefill.jsx'
  import {PdfAssembly} from './pdf-assembly.js'
  import { ApprovalReviewPage } from './approval-review.js'
  import { ActionsPanel } from './actions-panel.js'
  import { CaseBriefCard } from '../../legal/client/casebrief-card.js'
  const React = require('react'), h = React.createElement, { useEffect, useRef, useState } = React
  // P02-W10 A0585：HTML 导入/粘贴净化器（同 owner 源内联；HtmlImport 白名单配置 + DOMPurify 3.5.1 固定模块）。
  const { sanitizeImportedHtml } = require('./html-import.js')
  // P13-W157（K0144）：共享组卡组件（mike EditCardsSection 同构建落地；契约缺失渲染空态）。
  const { EditCardsSection, EditCardsSectionContext } = require('./edit-cards-section.tsx')
  // P06-W51（A0048）：矩阵单元格组件（reviewAnchor TabularCell 复制适配，同构建内联；React 宿主 external）。
  const { MatrixCell } = require('./matrix-cell.tsx')
  // P02-W58（A0720/A0816）：法研结果工具栏 Word/HTML 导出动作（同 owner 源，与 entry.tsx 同一 factory）。
  const { registerHtmlExportAction, ExportHtmlAction } = require('./src/entry.tsx')
  const { buildReportHtml } = require('./src/report-html.tsx')
  // P04-W11：规则库页组件（./playbooks.js，登记见 PROVENANCE.md「docs 包 P04-W11」节）；
  // 同 owner 内部 import，随本 factory 一并打包，React 仍宿主 external。
  const { PlaybookPage } = require('./playbooks.js')
  // P04-W12：表格交错定位 DP（../upstream/docHeuristics 纯函数）与八阶段质量纯函数
  // （../review-delivery.js 无 import 依赖）；同 owner 内联打包，React 仍宿主 external。
  const { locateTableQuote } = require('../upstream/doc-heuristics/table-quote-locator.js')
  const { qualityStages, qualityVerdict } = require('../review-delivery.js')
  // P13-W152：侧栏运行流投影（A1298）与封闭封套（A0861/M016）同构建内联。
  import { createRevisionRun, createRevisionRunTransport, createClientToolCallOwner } from './revision-run.js'
  import { buildEnvelope, validateEnvelope } from '../editor-context.mjs'
  // P06-W06（A0370）：人工列值校验纯函数（服务端/客户端同一实现，无 Node 依赖）。
  import { validateManualValue } from '../extracts-manual.mjs'
  const MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  const API = '/v1/dsh/plugin-api/api/juscite-docs/'
  async function api(action, body) {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(API + action, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    const value = JSON.parse(response.body)
    if (!response.ok || value.ok === false) throw new Error(value.message || value.error || '文书操作未完成')
    return value
  }
  // A0056：按 documentId:revision 做模块级字节缓存并共享在途请求（来源：reviewAnchor frontend/src/app/hooks/useFetchDocxBytes.ts:14 逻辑适配）。
  const docxBytesCache = new Map(), docxBytesInFlight = new Map()
  const docxCacheKey = (documentId, revision) => `${documentId}:${revision ?? 'latest'}`
  function invalidateDocxBytesCache(documentId) {
    if (documentId == null) { docxBytesCache.clear(); docxBytesInFlight.clear(); return }
    const prefix = documentId + ':'
    for (const key of [...docxBytesCache.keys()]) if (key.startsWith(prefix)) docxBytesCache.delete(key)
    for (const key of [...docxBytesInFlight.keys()]) if (key.startsWith(prefix)) docxBytesInFlight.delete(key)
  }
  function fetchDocxOpen(documentId, revision, fetcher = api, clientRequestId) {
    const hasRevision = revision !== undefined && revision !== null
    const key = docxCacheKey(documentId, hasRevision ? revision : 'latest')
    if (hasRevision && docxBytesCache.has(key)) return Promise.resolve(docxBytesCache.get(key))
    if (docxBytesInFlight.has(key)) return docxBytesInFlight.get(key)
    const query = 'docx/open?documentId=' + encodeURIComponent(documentId) + (hasRevision ? '&revision=' + encodeURIComponent(revision) : '')
    const path = clientRequestId ? query + '&clientRequestId=' + encodeURIComponent(clientRequestId) : query
    const pending = Promise.resolve().then(() => fetcher(path)).then(result => {
      const resolvedRev = result?.revision ?? result?.document?.revision
      if (resolvedRev !== undefined && resolvedRev !== null) docxBytesCache.set(docxCacheKey(documentId, resolvedRev), result)
      return result
    }).finally(() => { docxBytesInFlight.delete(key) })
    docxBytesInFlight.set(key, pending)
    return pending
  }
  const fromBase64 = text => Uint8Array.from(atob(text), value => value.charCodeAt(0))
  function toBase64(bytes) {
    let text = ''
    for (let index = 0; index < bytes.length; index += 32768) text += String.fromCharCode(...bytes.subarray(index, index + 32768))
    return btoa(text)
  }
  // ── P09-W05（A0100/A0945）：Office 容器格式分派（docx/xlsx/pptx）、选区冻结与 PPTX 方法 ──
  const OFFICE_MIMES = {
    docx: MIME,
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  }
  const OFFICE_LABELS = { docx: 'Word', xlsx: 'Excel', pptx: 'PowerPoint' }
  function officeKindOf(name) {
    const m = String(name || '').toLowerCase().match(/\.(docx|xlsx|pptx)$/)
    return m ? m[1] : 'docx'
  }
  function officeFileTypeOf(kind) {
    return kind === 'xlsx' ? 'cell' : kind === 'pptx' ? 'slide' : 'word'
  }
  function zipMagicOk(bytes) {
    return Boolean(bytes && bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4)
  }
  // 选区 locator 校验（纯函数）：冻结后回跳/发附件前比对当前文书版本与选区位置；
  // 返回 null 表示一致，否则返回具名冲突说明（不假称定位正确）。
  function verifyFrozenLocator(snapshot, current, live) {
    if (!snapshot) return '缺少冻结选区快照'
    if (current && snapshot.documentId && current.id && snapshot.documentId !== current.id) return '文书已切换'
    if (current && snapshot.revision != null && current.revision != null && Number(snapshot.revision) !== Number(current.revision)) return '文书已升版（冻结 r' + snapshot.revision + '，当前 r' + current.revision + '）'
    if (!live) return '当前编辑器不可用，无法回跳确认'
    const loc = snapshot.locator || {}
    if (loc.type === 'xlsx') {
      if (live.sheet !== loc.sheet || live.range !== loc.range) return '表格选区已变化'
      return null
    }
    if (loc.type === 'pptx') {
      if (String(live.slide) !== String(loc.slide) || String(live.object || '') !== String(loc.object || '') || String(live.text || '') !== String(loc.text || '')) return '幻灯片选区已变化'
      return null
    }
    if (live.text !== snapshot.text || live.anchor !== snapshot.anchor) return 'Word 选区已变化'
    return null
  }
  // 选区冻结后随聊天消息发附件与 locator（同聊天附件形态由 onAskAgent 携带）。
  function buildChatAttachment(snapshot, message) {
    if (!snapshot || !snapshot.locator) throw new Error('缺少冻结选区 locator')
    const { locator } = snapshot
    const label = locator.type === 'xlsx' ? ('Excel ' + locator.sheet + '!' + locator.range)
      : locator.type === 'pptx' ? ('PPTX 第' + locator.slide + '页 ' + (locator.object || '') + ' ' + (locator.text || '')).trim()
      : ('Word ' + (snapshot.text || '').slice(0, 80))
    const lines = [
      '【选区引用】' + label,
      '文书 ' + (snapshot.documentId ?? locator.documentId ?? '未记录') + '@r' + (snapshot.revision ?? locator.sourceRevision ?? '?'),
      'locator ' + JSON.stringify(locator),
      message ? ('要求：' + message) : '',
    ].filter(Boolean)
    return { documentId: snapshot.documentId ?? locator.documentId ?? null, revision: snapshot.revision ?? locator.sourceRevision ?? null, locator, text: lines.join('\n') }
  }
  // PPTX 方法（A0945）：与 packaging/assets-src/skills/legal_document_formatting/SKILL.md
  // 追加节同源的要义；CnDocGuide 233 行指南只作方法参照（专有许可，不复制原文）。
  const PPTX_METHOD_GUIDE = [
    'PPTX 方法（本机流程）',
    '1. 新建演示文稿：统一走 open-kimi-ppt 技能（可编辑 PPTD 项目 → 统一 runner 导出），不要在 document_skill_execute 里新建 PPTX。',
    '2. 已有 PPTX 读取/简单替换：用 document_skill_execute kind="pptx" operation="inspect" / "replace"；应用内打开编辑用文书页 OnlyOffice slide 编辑器（保存前校验容器与 revision）。',
    '3. 页序与缩略图：按 ppt/presentation.xml 的 sldIdLst 及 rels 真实关系顺序（不按 slide1/slide10 文件名顺序），隐藏页单独标明，备注按对应 slide 关联。',
    '4. 模板保留：母版/版式/图表/备注保持原对象；需要简洁法律图示时先由 viz 生成图件再入稿，不另装第二套 PPTX 工具链。',
    '5. 检查：逐页看真实渲染的文字遮挡/截断/占位，有问题只改受影响页并同版本报告；没有发现问题不人为改一处刷检查；原文引用保来源，文字与渲染分别验。',
  ].join('\n')

  // P03-W13（A0167）：5 秒停顿保存计时器（responseSchema AutoSaveManager 的 idle-debounce 行为
  // 转写：输入重置计时；停满 idleMs 且 dirty 且无在途保存/操作时调用现 save()）。
  // 与既有 30s 周期 autosave、blur 保存并联，同一 dirty/operation 条件；卸载 cancel。
  // 保存失败或 409 时 error 由 onError 上升、dirtyRef 保持 true（本地字与提示不丢）。
  function scheduleIdleSave({ isDirty, isBusy, save, idleMs = 5000, onError }) {
    let timer = null
    const arm = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = null
        if (isDirty() && !isBusy()) Promise.resolve().then(save).catch(failure => { if (onError) onError(failure) })
      }, idleMs)
      if (timer && timer.unref) timer.unref()
    }
    return { reset: arm, cancel: () => { if (timer) { clearTimeout(timer); timer = null } } }
  }
  // P03-W13（A0178/A0535）：OfficeDoc recovery UX——上次未保存外部编辑会话检测与
  // 恢复/丢弃两钮。恢复只载已保存内容（重新打开当前版本；会话副本继续由服务端
  // 观察器接管），不谎称回收未发送字节。状态/动作在 DocsPage，此处纯渲染
  // （沿 renderCopyTemplateDialog 同款）。
  function recoveryPane({ sessions, busy, onRecover, onDiscard }) {
    return h('div', { className: 'jd-recovery', role: 'alert' },
      h('strong', null, '上次的外部编辑会话未正常结束'),
      h('p', null, '以下受管副本在上次退出时仍在编辑中。恢复只载入已保存回库的版本内容；副本里尚未回库的修改不会被伪装成已找回。'),
      sessions.map(row => h('div', { className: 'jd-actions', key: row.id },
        h('span', null, (row.copy_path || '').split(/[\\/]/).at(-1) + ' · 基线 r' + row.base_revision + (row.conflict ? ' · 有冲突待处理' : '')),
        h('button', { type: 'button', disabled: busy, onClick: () => onRecover(row) }, '恢复'),
        h('button', { type: 'button', disabled: busy, onClick: () => onDiscard(row) }, '丢弃副本'))))
  }
  // P13-W157（A0904）：编辑器挂载失败回退视图（导出面）——按 code 显示具名缺项
  // （bridge_unavailable→文档服务桥未就绪；vendor_missing→编辑器资源缺失（附缺失文件名）；
  // document_open_failed→文书打开失败（附原因））与三动作：重试（重跑现挂载序列，不清
  // dirty 草稿）/下载现原件（现 docx/open 原件链）/返回工作台（openApplicationPage(null)）。
  // 状态/动作在 DocsPage，此处纯渲染（沿 recoveryPane 同款）。
  function renderEditorFailurePane({ failure, busy, onRetry, onDownloadOriginal, onExitToWorkspace }) {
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
  function groupAgentChanges(native, proposals) {
    const grouped = [], paired = new Set()
    const compare = (a, b) => { for (let i = 0; i < Math.max(a.length, b.length); i++) { const order = (a[i] ?? -1) - (b[i] ?? -1); if (order) return order } return 0 }
    const adjacent = (a, b) => JSON.stringify(a.end) === JSON.stringify(b.start) || a.end?.length === 2 && b.start?.length === 2 && a.end[0] + 1 === b.start[0] && b.start[1] === 0
    for (const proposal of proposals.filter(row => row.status === 'applied')) {
      const matches = type => native.filter(row => !paired.has(row.id) && row.author === proposal.author && row.type === type && (type === 'deletion' ? row.deletedText === proposal.before : row.insertedText === proposal.after) && (proposal.paragraphIndex === undefined || row.paragraphIndex === proposal.paragraphIndex))
      const removed = proposal.before ? matches('deletion') : [null], added = proposal.after ? matches('insertion') : [null], candidates = []
      for (const deletion of removed) for (const insertion of added) {
        const rows = [deletion, insertion].filter(Boolean).sort((a, b) => compare(a.start || [], b.start || []))
        if (!rows.length || rows.length === 2 && (rows[0].paragraphId !== rows[1].paragraphId || !adjacent(rows[0], rows[1]))) continue
        const before = rows[0].contextBefore || '', after = rows.at(-1).contextAfter || ''
        const beforeAt = proposal.contextBefore ? before.lastIndexOf(proposal.contextBefore) : before.length, afterAt = proposal.contextAfter ? after.indexOf(proposal.contextAfter) : 0
        if (beforeAt < 0 || afterAt < 0) continue
        candidates.push({ rows, distance: before.length - beforeAt - (proposal.contextBefore?.length || 0) + afterAt })
      }
      candidates.sort((a, b) => a.distance - b.distance)
      if (!candidates.length || candidates.length > 1 && candidates[0].distance === candidates[1].distance) continue
      const nativeIds = [...candidates[0].rows].sort((a, b) => (a.type === 'deletion' ? 0 : 1) - (b.type === 'deletion' ? 0 : 1)).map(row => row.id)
      nativeIds.forEach(id => paired.add(id))
      const firstRow = candidates[0].rows[0]
      grouped.push({ id: 'agent-' + proposal.id, proposalId: proposal.id, nativeIds, author: proposal.author, deletedText: proposal.before, insertedText: proposal.after, paragraphIndex: proposal.paragraphIndex ?? firstRow?.paragraphIndex, baseRevision: proposal.base_revision ?? proposal.revision })
    }
    return [...grouped, ...native.filter(row => !paired.has(row.id))]
  }
  // P03-W04（G012）：三种粒度（按字面/按作者/全部）的工作集计算——空字面/空作者
  // 筛不出任何行（空子串不许隐式全选）。
  function trackedBulkWorkset(items, bulk) {
    if (!Array.isArray(items)) return []
    if (bulk.grain === 'literal') return bulk.literal.trim() === '' ? [] : items.filter(row => (row.text || '').includes(bulk.literal.trim()))
    if (bulk.grain === 'author') return bulk.author === '' ? [] : items.filter(row => row.author === bulk.author)
    return items
  }
  // P03-W05（A0129）：跟踪模式全局串行化——ms-word-addin run.ts serializeTrackChanges
  // 七行 Promise 串行逻辑转录（来源仓库/版本/改法登记见 PROVENANCE.md P03-W05 节）。
  // 链按当前编辑器 native 实例分（WeakMap：换文档/重开编辑器各自成链，不跨文档串队）；
  // prior 读取发生在轮到执行之后（链上真正开跑才读真前值，不缓存触发时的旧值）；
  // 单项异常向 caller 抛，链成功失败均释放（一个失败不堵后续）；wanted='suggesting'/
  // 'editing' 为该操作临时强制的修订模式，结束后还原真前值并回读核验（还原失败具名
  // 抛出不吞报，文档绝不残留 tracking OFF）；wanted=null 只上链串行、不做临时翻转
  // （用户持久切换编辑方式走此形态，还原不适用）。
  const trackChains = new WeakMap()
  function serializeTrackChanges(native, wanted, fn) {
    const api = typeof native === 'function' ? native() : native
    if (!api || typeof api.asc_SetLocalTrackRevisions !== 'function') return Promise.reject(new Error('先打开文书并载入编辑器'))
    const chain = trackChains.get(api) || Promise.resolve()
    const op = () => (async () => {
      const prior = wanted === null ? undefined : Boolean(api.asc_GetLocalTrackRevisions())
      if (wanted !== null) api.asc_SetLocalTrackRevisions(wanted === 'suggesting')
      try {
        return await fn()
      } finally {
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
  // P13-W157（A0904）：挂载失败三分类——纯函数，按可观察事实具名（不猜）：
  //   bridge_unavailable：Office 脚本未加载（wrapper 页未定义 window.DocsAPI）
  //   vendor_missing：assetBase 缺 / onlyoffice/index.html 不可达（detail=缺失文件 URL）
  //   document_open_failed：wrapper 对 document:open-buffer 回 document:error 或超时
  // fetch 探测只在失败路径发生一次（正常挂载零额外请求）；探针与产品共用此分类。
  async function probeAsset(url) {
    try { const response = await fetch(url, { method: 'GET' }); return Boolean(response && response.ok) } catch { return false }
  }
  async function classifyDocxMountFailure({ assetBase, error, docsApiPresent = false, innerFramePresent = false } = {}) {
    const message = String((error && error.message) || error || '')
    if (!assetBase) return { code: 'vendor_missing', detail: '编辑器资源地址（assetBase）未配置' }
    if (message.includes('静态资源未能加载')) return { code: 'vendor_missing', detail: assetBase + 'onlyoffice/index.html' }
    if (error && error.requestType === 'document:open-buffer') return { code: 'document_open_failed', detail: message }
    if (message.includes('Word 操作超时：document:open-buffer')) return { code: 'document_open_failed', detail: message }
    if (!docsApiPresent) {
      if (innerFramePresent) return { code: 'document_open_failed', detail: message }
      const url = assetBase + 'onlyoffice/index.html'
      if (!await probeAsset(url)) return { code: 'vendor_missing', detail: url }
      return { code: 'bridge_unavailable', detail: 'Office 脚本未加载（onlyoffice api.js 未定义 window.DocsAPI）' }
    }
    if (!innerFramePresent) return { code: 'vendor_missing', detail: assetBase + 'onlyoffice/web-apps/（编辑器内层框架未建立）' }
    return { code: 'document_open_failed', detail: message }
  }
  // DocFormatter's shipped ranuts/document wrapper owns the complete OnlyOffice editing/conversion UI.
  async function createDocxEditor({ element, toolbar, bytes, filename, assetBase, onChange, onChanges, onError, readyTimeoutMs = 60000, fileType = '' }) {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
    const declaredKind = String(fileType || '').toLowerCase()
    const kind = ['docx', 'xlsx', 'pptx'].includes(declaredKind) ? declaredKind : officeKindOf(filename)
    const isWord = kind === 'docx'
    const mimeType = OFFICE_MIMES[kind] || MIME
    const defaultSaveExt = kind === 'xlsx' ? 'XLSX' : kind === 'pptx' ? 'PPTX' : 'DOCX'
    const frame = document.createElement('iframe'), pending = new Map(), revisions = new Map(), identities = new WeakMap(), paragraphs = new WeakMap()
    let sequence = 0, revisionSequence = 0, paragraphSequence = 0, poll
    frame.title = (OFFICE_LABELS[kind] || 'Word') + ' 文书编辑器'; frame.className = 'jd-onlyoffice'
    toolbar.hidden = true
    const inner = () => frame.contentDocument?.querySelector('iframe[name="frameEditor"]')?.contentWindow
    const nativeApi = () => inner()?.Asc?.editor
    let readyResolve, readyReject
    const ready = new Promise((resolve, reject) => { readyResolve = resolve; readyReject = reject })
    // P13-W157：超时拒绝若先于 await ready 到达（挂载序列竞速失败路径）不挂未处理拒绝。
    ready.catch(() => {})
    // ready 超时门：编辑器未在窗口内就绪即挂载失败，压过在途 document:open-buffer 的
    // 65s 往返超时（原顺序 await 下 send 超时可能先于 ready 超时触发，分类失真）。
    const readyGate = ready.then(() => new Promise(() => {}))
    // P13-W157：ready 超时参数化（默认 60 秒；探针用短超时驱动真实失败路径）。
    const readyTimeout = setTimeout(() => readyReject(new Error('Word 编辑器未能在 60 秒内就绪')), readyTimeoutMs)
    const receive = event => {
      if (event.source !== frame.contentWindow) return
      const { id, type, payload } = event.data || {}
      if (type === 'document:editor-ready') { clearTimeout(readyTimeout); readyResolve() }
      const request = pending.get(id)
      if (!request) return
      clearTimeout(request.timeout); pending.delete(id)
      // P13-W157：document:error 具名携带请求类型（挂载失败分类归 document_open_failed 的依据）。
      if (type === 'document:error') request.reject(Object.assign(new Error(payload?.message || 'Word 操作未完成'), { requestType: request.type }))
      else request.resolve(payload)
    }
    window.addEventListener('message', receive)
    function send(type, payload = {}) {
      const id = 'juscite-docx-' + ++sequence
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => { pending.delete(id); reject(new Error('Word 操作超时：' + type)) }, 65000)
        pending.set(id, { resolve, reject, timeout, type })
        frame.contentWindow.postMessage({ id, type, payload }, '*')
      })
    }
    function refreshChanges() {
      if (!isWord) return []
      const api = nativeApi(), constants = inner().Asc.c_oAscRevisionsChangeType
      const wrappers = api.GetDocument().GetAllParagraphs()
      const items = Object.values(api.asc_GetTrackRevisionsReportByAuthors()).flat().map(change => {
        if (!identities.has(change)) identities.set(change, 'revision-' + ++revisionSequence)
        const id = identities.get(change), type = change.get_Type(), raw = change.get_Value()
        const text = Array.isArray(raw) ? raw.filter(value => typeof value === 'string').join('') : typeof raw === 'string' ? raw : ''
        revisions.set(id, change)
        // Pinned OnlyOffice 7.4.1 content positions: sdk-all.js:194735–194790; no DOM/page-order guessing.
        const position = value => value ? value.ub.slice(0, value.Zq) : [], start = position(change.get_StartPos()), end = position(change.get_EndPos())
        const paragraphIndex = wrappers.findIndex(wrapper => wrapper.Ha === change.Element), wrapper = wrappers[paragraphIndex]
        if (change.Element && !paragraphs.has(change.Element)) paragraphs.set(change.Element, 'paragraph-' + ++paragraphSequence)
        const elements = wrapper ? Array.from({ length: wrapper.GetElementsCount() }, (_, index) => wrapper.GetElement(index)?.GetText?.() || '') : []
        return { id, type: type === constants.TextAdd ? 'insertion' : type === constants.TextRem ? 'deletion' : 'formatting', author: change.get_UserName(), date: change.get_DateTime(), deletedText: type === constants.TextRem ? text : '', insertedText: type === constants.TextAdd ? text : '', excerpt: text,
          paragraphId: paragraphs.get(change.Element), paragraphIndex, start, end,
          contextBefore: start.length === 2 ? elements.slice(0, start[0]).join('') + (elements[start[0]] || '').slice(0, start[1]) : '',
          contextAfter: end.length === 2 ? (elements[end[0]] || '').slice(end[1]) + elements.slice(end[0] + 1).join('') : '' }
      })
      onChanges?.({ items })
      return items
    }
    try {
      const loaded = new Promise((resolve, reject) => { frame.onload = resolve; frame.onerror = () => reject(new Error('Word 静态资源未能加载')) })
      frame.src = assetBase + 'onlyoffice/index.html?embed=1&lang=zh-CN'; element.replaceChildren(frame)
      await Promise.race([loaded, readyGate])
      // P09-W05 A0100：按 fileType 分 cell/slide/word 打开（vendor wrapper 按 fileName 扩展名选 app，
      // 同时显式带 fileType 字段与对应 MIME）；文件名保持真实格式扩展名，不把 xlsx/pptx 标成 .docx。
      const openName = new RegExp('\\.' + kind + '$', 'i').test(filename || '') ? filename : (filename || '文书') + '.' + kind
      await Promise.race([send('document:open-buffer', { fileName: openName, buffer: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), mimeType, fileType: officeFileTypeOf(kind), readonly: false }), readyGate])
      await ready
      if (isWord) {
        nativeApi().asc_registerCallback('asc_onDocumentModifiedChanged', modified => { if (modified) { onChange?.(); refreshChanges() } })
        refreshChanges()
        poll = setInterval(() => { try { refreshChanges() } catch (error) { onError?.(error) } }, 500)
      } else {
        try { nativeApi().asc_registerCallback?.('asc_onDocumentModifiedChanged', modified => { if (modified) onChange?.() }) } catch { /* cell/slide 无回调时仍有外层 500ms/保存面 */ }
      }
    } catch (error) {
      // P13-W157：挂载失败按可观察事实三分类（先取事实再清理；在途请求一并终止，
      // 不留悬挂定时器），具名 { code, detail } 上抛——回退视图按 code 显示缺项与动作。
      const facts = { docsApiPresent: Boolean(frame.contentWindow && frame.contentWindow.DocsAPI), innerFramePresent: Boolean(inner()) }
      clearTimeout(readyTimeout); window.removeEventListener('message', receive)
      pending.forEach(request => { clearTimeout(request.timeout); request.reject(new Error('文书编辑器已停止挂载')) }); pending.clear()
      frame.remove()
      const classified = await classifyDocxMountFailure({ assetBase, error, ...facts })
      throw Object.assign(new Error(classified.detail), { code: classified.code, detail: classified.detail })
    }
    return {
      frame, nativeApi, refreshChanges, searchSettings: () => new (inner().AscCommon.CSearchSettings)(),
      // P01-W12：targetExt 沿 client/index.js:104 原 document:save 通道——'DOCX' 保存
      // 工作副本，'PDF' 走 OnlyOffice/x2t 原链出普通 PDF（原件保真路径）。
      // P09-W05 A0100：xlsx/pptx 默认 targetExt 跟实际格式（XLSX/PPTX），导出 bytes 不写错格式。
      async save(targetExt = defaultSaveExt) { const result = await send('document:save', { targetExt }); return new Uint8Array(await result.file.arrayBuffer()) },
      async decide(id, decision) {
        const change = revisions.get(id)
        if (!change) throw new Error('修订已变更，请重新载入后审阅')
        const api = nativeApi()
        const signature = value => JSON.stringify([value.get_Type(), value.get_UserName(), value.get_DateTime(), value.get_Value()])
        const key = signature(change), active = Object.values(api.asc_GetTrackRevisionsReportByAuthors()).flat()
        const position = value => JSON.stringify(value.get_StartPos())
        const candidates = active.includes(change) ? [change] : active.filter(value => signature(value) === key && value.Element === change.Element && position(value) === position(change))
        if (candidates.length !== 1) throw new Error('修订定位已变化，无法唯一决定此项，请重新载入后审阅')
        const beforeCount = active.filter(value => signature(value) === key).length
        if (decision === 'accept') api.asc_AcceptChanges(candidates[0])
        else api.asc_RejectChanges(candidates[0])
        const remaining = Object.values(api.asc_GetTrackRevisionsReportByAuthors()).flat().filter(value => signature(value) === key).length
        if (remaining >= beforeCount) throw new Error('编辑器未完成修订决定，请在原生审阅菜单核对')
        refreshChanges()
      },
      async locate(id) {
        const change = revisions.get(id), api = nativeApi()
        if (!change) throw new Error('修订已变更，无法定位')
        for (let count = 0; count <= refreshChanges().length; count++) {
          api.asc_GetNextRevisionsChange()
          if (api.asc_GetRevisionsChangesStack().includes(change)) return
        }
        throw new Error('当前修订未能定位，请在原生审阅菜单选择上一项或下一项')
      },
      setMode(mode) { if (isWord) nativeApi().asc_SetLocalTrackRevisions(mode === 'suggesting') },
      kind, fileType: officeFileTypeOf(kind),
      // P09-W05 A0100：编辑选区冻结——docx 取文本+锚；xlsx 冻结 sheet+range；pptx 冻结
      // slide+object/text+sourceRevision；编辑器不可用/无选区即具名失败，不假成功。
      freezeSelection(current) {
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
        const txt = value => String(value ?? '')
        if (kind === 'xlsx') {
          const sheet = txt(selection?.getActiveSheet?.()?.name ?? selection?.sheet ?? selection?.sheetName ?? selection?.activeSheet ?? '')
          const range = txt(selection?.getAddress?.() ?? selection?.asc_getAddress?.() ?? selection?.range ?? selection?.getRange?.() ?? selection?.toString?.() ?? '')
          if (!sheet && !range) throw new Error('表格选区为空，无法冻结 sheet+range')
          const locator = { type: 'xlsx', documentId, sourceRevision: revision, sheet, range }
          return { documentId, revision, fileType: 'cell', text: range, sheet, range, anchor: JSON.stringify({ sheet, range }), locator }
        }
        const slideRaw = selection?.getCurrentSlide?.() ?? selection?.slide ?? selection?.slideIndex ?? api.asc_getCurrentSlide?.()
        const slide = typeof slideRaw === 'number' ? slideRaw + 1
          : typeof slideRaw?.getIndex === 'function' ? Number(slideRaw.getIndex()) + 1
          : Number.isFinite(Number(slideRaw)) ? Number(slideRaw) + 1 : txt(slideRaw)
        const object = txt(selection?.getObjectId?.() ?? selection?.objectId ?? selection?.id ?? '')
        const text = txt(selection?.getText?.() ?? selection?.text ?? api.asc_GetSelectedText?.() ?? '').trim()
        if (slide === '' && !object && !text) throw new Error('幻灯片选区为空，无法冻结 slide+object/text')
        const locator = { type: 'pptx', documentId, sourceRevision: revision, slide, object, text }
        return { documentId, revision, fileType: 'slide', text, slide, object, anchor: JSON.stringify({ slide, object }), locator }
      },
      destroy() { clearInterval(poll); clearTimeout(readyTimeout); window.removeEventListener('message', receive); pending.forEach(request => { clearTimeout(request.timeout); request.reject(new Error('文书编辑器已关闭')) }); frame.remove() },
    }
  }
  // P02-W06 A0160：引用域一键刷新（updateDocumentFields）——调编辑器 native
  // asc_UpdateFields(false)（asc_* API 同 nativeApi 调用面，client/index.js:105
  // decide 同款），成功后走现 save（expectedRevision CAS 由调用方传入的 DocsPage
  // 既有 save 承担）；更新中原稿 dirty 按当前编辑稿快照或成功保存 revision 标记
  // （save 既有快照语义：保存期间再有编辑则保持 dirty）。只新增此函数。
  async function updateDocumentFields({ editor: current, save: saveCurrent } = {}) {
    if (!current || typeof current.nativeApi !== 'function') throw new Error('先打开文书并载入编辑器')
    const api = current.nativeApi()
    if (!api || typeof api.asc_UpdateFields !== 'function') throw new Error('当前编辑器不支持引用域刷新（asc_UpdateFields 不可用），请在 Word/OnlyOffice 原生菜单更新域')
    api.asc_UpdateFields(false)
    if (typeof saveCurrent !== 'function') throw new Error('缺少现 save（expectedRevision CAS）通道，未保存刷新结果')
    return await saveCurrent()
  }
  // P02-W07 A0186：exportNativePdf——原生 PDF 导出（同版冻结成套语义）。
  // 复用 createDocxEditor.save 的现 send（document:save{targetExt:'PDF'}）与
  // DocsPage 现下载 Blob 形态；dirty 稿先走现 save（expectedRevision CAS，
  // 并发 Agent 升版时 409 原样失败，禁止伪绑定）；导出开始记 changeToken，
  // 导出中继续改字则结果只标「当前编辑稿快照（draft.baseRevision=N）」，
  // 不假称对应已存 revision；PDF 独立文件（download 由调用方接 Blob 下载），
  // 绝不回存覆盖 DOCX（canonical MIME/revision 类型不变）。
  async function exportNativePdf({ editor: current, document: entry, save: saveCurrent, changeToken, download } = {}) {
    if (!current || typeof current.save !== 'function') throw new Error('先打开文书并载入编辑器')
    if (!entry) throw new Error('先打开文书')
    if (typeof changeToken !== 'function') throw new Error('缺少导出时点标记（changeToken），无法如实标注来源版本，已停止导出')
    if (typeof saveCurrent === 'function') await saveCurrent()
    const live = typeof entry === 'function' ? entry() : entry
    if (!live || live.revision === undefined) throw new Error('文书版本信息缺失，无法标注 PDF 来源版本')
    const baseRevision = live.revision
    const tokenAtStart = changeToken()
    const bytes = await current.save('PDF')
    const mutated = changeToken() !== tokenAtStart
    const result = {
      bytes,
      baseRevision,
      // 同版成套：CAS 保存的 DOCX 与交给 x2t 的内容同源（导出期间无新编辑）才标
      // sourceRevision；否则只给 draft 快照标记（baseRevision + 导出时点）。
      sourceRevision: mutated ? null : baseRevision,
      draftSnapshotId: mutated ? `draft-r${baseRevision}-${tokenAtStart}` : null,
    }
    if (typeof download === 'function') download(result.bytes, result)
    return result
  }
  // P02-W07 A0186/A0914：renderPdfOptions——PDF/A-2b/tagged 导出选项复选框组
  // 的独立渲染函数（h vnode）。P01-W12 版面已有同职责选项行的地方直接复用本
  // 函数或维持原样，不重复实现第二份选项状态。
  function renderPdfOptions({ flags, onFlags, onExport, busy = false, disabled = false } = {}) {
    if (!flags || typeof onFlags !== 'function' || typeof onExport !== 'function') {
      throw new Error('renderPdfOptions 需要 flags/onFlags/onExport')
    }
    return h('div', { className: 'jd-actions', role: 'group', 'aria-label': 'PDF 导出选项' },
      h('label', null, h('input', { type: 'checkbox', checked: !!flags.pdfa, disabled: busy || disabled,
        onChange: event => onFlags({ ...flags, pdfa: event.target.checked }) }), ' PDF/A-2b'),
      h('label', null, h('input', { type: 'checkbox', checked: !!flags.tagged, disabled: busy || disabled,
        onChange: event => onFlags({ ...flags, tagged: event.target.checked }) }), ' tagged'),
      h('button', { type: 'button', disabled: busy || disabled || (!flags.pdfa && !flags.tagged), onClick: onExport }, '导出归档 PDF'))
  }
  // P02-W54 A0003/G045：模板副本起草区块（导出面；源只读——先复制再填写，原件不可变；
  // 副本打开后显示 sourceDocId 与缺值占位清单 {{…}}）。状态/动作在 DocsPage，此处纯渲染。
  function renderCopyTemplateDialog({ documents, busy, form, onForm, onCopy, result }) {
    const option = item => item.title + (item.display_no ? ' · ' + item.display_no : '')
      + (item.artifact_role === 'deliverable' ? ' · 交付物' : item.artifact_role === 'source' ? ' · 原材料' : '')
    return h('section', { className: 'jd-stage', 'aria-label': '模板副本起草' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '模板副本起草'),
        h('p', { className: 'jd-muted' }, '从模板复制出可编辑副本：原件不可变，填写前必须先复制；缺事实以清晰占位保留。'),
        h('div', { className: 'jd-actions' },
          h('select', { value: form.sourceId, disabled: busy, onChange: event => onForm({ ...form, sourceId: event.target.value }), 'aria-label': '源模板' },
            h('option', { value: '' }, '选择源文书/模板'),
            documents.map(item => h('option', { value: item.id, key: item.id }, option(item)))),
          h('input', { type: 'number', min: 1, max: 20, value: form.count, disabled: busy, 'aria-label': '复制份数（1-20）', style: { width: 72 }, onChange: event => onForm({ ...form, count: event.target.value }) }),
          h('input', { type: 'text', value: form.name, disabled: busy, placeholder: '新文件名（可选）', 'aria-label': '新文件名', onChange: event => onForm({ ...form, name: event.target.value }) }),
          h('button', { type: 'button', disabled: busy || form.sourceId === '', onClick: onCopy }, '复制并打开副本'))),
      result && h('div', null,
        h('p', { className: 'jd-muted' }, '源 ' + result.sourceDocId + '@' + result.revision + ' · 已复制 ' + result.copies.length + ' 份'
          + (result.partial ? ' · 部分失败：' + result.failed.map(row => row.filename + '（' + row.error + '）').join('、') : ' · 全部成功')),
        result.placeholders.length > 0
          ? h('div', null, h('p', { className: 'jd-muted' }, '缺值占位清单（' + result.placeholders.length + ' 项，填写前请逐项确认来源）：'),
            result.placeholders.map(name => h('span', { key: name, className: 'jd-muted' }, '{{' + name + '}} ')))
          : h('p', { className: 'jd-muted' }, '副本没有检测到缺值占位。')))
  }
  // P02-W54 C046：按段对照翻译草稿侧栏（导出面；原句/译句/术语并排、逐段确认、
  // 未确认标辅助；模型超时/段号不符时草稿保留原文并提示）。状态/动作在 DocsPage。
  function renderTranslationPanel({ busy, hasCurrent, trans, onTrans, onTranslate, onConfirm, onExport }) {
    const segments = (trans.draft && trans.draft.segments) || []
    return h('section', { className: 'jd-stage', 'aria-label': '按段翻译草稿' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '按段翻译草稿（辅助）'),
        h('p', { className: 'jd-muted' }, '按段编号请求已配置的模型会话，原句/译句/术语并排逐段人工确认；未确认稿只是辅助，不覆盖原件。'),
        h('div', { className: 'jd-actions' },
          h('input', { type: 'text', value: trans.target, disabled: busy || !hasCurrent, placeholder: '目标语言（如 英文）', 'aria-label': '目标语言', onChange: event => onTrans({ ...trans, target: event.target.value }) }),
          h('input', { type: 'text', value: trans.jurisdiction, disabled: busy || !hasCurrent, placeholder: '法域（可选）', 'aria-label': '法域', onChange: event => onTrans({ ...trans, jurisdiction: event.target.value }) }),
          h('input', { type: 'text', value: trans.segments, disabled: busy || !hasCurrent, placeholder: '段号（可选，如 0,3,7）', 'aria-label': '段号', onChange: event => onTrans({ ...trans, segments: event.target.value }) }),
          h('button', { type: 'button', disabled: busy || !hasCurrent || trans.target.trim() === '', onClick: onTranslate }, '按段翻译'))),
      trans.notice && h('p', { className: 'jd-muted', role: 'status' }, trans.notice),
      trans.warnings.map((row, index) => h('p', { className: 'jd-error', key: index, role: 'alert' },
        (row.paragraphIndex !== undefined ? '段 ' + row.paragraphIndex + '：' : '') + row.message)),
      segments.length > 0 && h('div', null, segments.map(row => h('article', { className: 'jd-change', key: row.paragraphIndex },
        h('div', { className: 'jd-change-meta' }, h('strong', null, '段 ' + row.paragraphIndex),
          h('span', null, row.confirmed ? '已确认' : '辅助（未确认，不覆盖原件）')),
        h('div', { className: 'jd-before' }, h('small', null, '原句'), h('p', null, row.source)),
        h('div', { className: 'jd-after' }, h('small', null, '译句'), h('p', null, row.translation || '（未返回译文，保留原文）')),
        row.terms.length > 0 && h('p', { className: 'jd-muted' }, '术语：' + row.terms.join('；')),
        h('div', { className: 'jd-actions' },
          h('button', { type: 'button', disabled: busy || row.confirmed || row.translation === '', onClick: () => onConfirm(row, true) }, '确认此段'),
          row.confirmed && h('button', { type: 'button', disabled: busy, onClick: () => onConfirm(row, false) }, '撤销确认'))))),
      trans.draft && h('div', { className: 'jd-actions' },
        h('button', { type: 'button', disabled: busy || !trans.draft.confirmed_count, onClick: onExport },
          '单独导出已确认段（' + trans.draft.confirmed_count + '/' + trans.draft.segment_count + '）')))
  }
  // P02-W09 A0032/A0033/A0034：文书交付面板（导出面）——受众/会议决议缺项、草稿/待签/
  // 已登记/已发送真实状态（草稿不显示已发送）、长度核销与收件人核对结果。状态/动作在
  // DocsPage，此处纯渲染（沿 renderCopyTemplateDialog 同款）。只新增函数。
  function renderReviewDeliveryPanel({ busy, hasCurrent, form, onForm, onSnapshot, onRegister, onReconcile, onSend, deliveries, reconcileResult }) {
    const kindLabel = row => ({ 'stakeholder-summary': '受众摘要', 'written-consent': '书面决议', 'board-minutes': '董事会纪要', 'plain-language-explanation': '白话解释' }[row.kind] || row.kind)
    const statusLabel = row => ({ draft: '草稿', pending_signature: '待签', registered: '已登记', sent: '已发送' }[row.status] || row.status)
    return h('section', { className: 'jd-stage', 'aria-label': '文书交付' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '文书交付'),
        h('p', { className: 'jd-muted' }, '摘要/决议/纪要按受众出稿，长度与收件人核销通过后登记交付；草稿不显示已发送，未真实登记不写 tracked。'),
        h('div', { className: 'jd-actions' },
          h('select', { value: form.kind, disabled: busy || !hasCurrent, 'aria-label': '交付类型', onChange: event => onForm({ ...form, kind: event.target.value }) },
            [['stakeholder-summary', '受众摘要'], ['written-consent', '书面决议'], ['board-minutes', '董事会纪要']].map(([value, label]) => h('option', { value, key: value }, label))),
          h('input', { type: 'text', value: form.audience, disabled: busy || !hasCurrent, placeholder: '受众/会议/决议缺项（必填）', 'aria-label': '受众', onChange: event => onForm({ ...form, audience: event.target.value }) }),
          h('select', { value: form.channel, disabled: busy || !hasCurrent, 'aria-label': '渠道', onChange: event => onForm({ ...form, channel: event.target.value }) },
            [['email', 'email（<200 词）'], ['slack', 'Slack（<150 词）']].map(([value, label]) => h('option', { value, key: value }, label))),
          h('button', { type: 'button', disabled: busy || !hasCurrent || form.audience.trim() === '', onClick: onSnapshot }, '保存草稿快照'))),
      !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书再保存交付快照（快照登记来源文书与版本）。'),
      form.text !== undefined && h('textarea', { value: form.text, rows: 3, disabled: busy || !hasCurrent, 'aria-label': '清洁稿文本（登记前必填）', placeholder: '清洁稿文本（模型会话产出后粘贴；内部说明另存不外发）', style: { width: '100%', font: 'inherit' }, onChange: event => onForm({ ...form, text: event.target.value }) }),
      reconcileResult && h('div', null,
        h('p', { className: 'jd-muted' }, '长度核销：' + reconcileResult.length.words + '/' + reconcileResult.length.cap + '（' + (reconcileResult.length.pass ? '过' : '拒') + '） · 收件人：'
          + (reconcileResult.recipients.complete ? '齐' : '缺 ' + reconcileResult.recipients.missing.join('、'))
          + ' · 可写 tracked：' + (reconcileResult.canClaimTracked ? '是' : '否（未真实登记或收件人未齐）')),
        reconcileResult.unverified.map((row, index) => h('p', { className: 'jd-error', key: index }, row))),
      h('h2', null, '交付记录 ', h('span', null, deliveries.length)),
      !deliveries.length && h('p', { className: 'jd-muted' }, '当前文书还没有交付记录。'),
      deliveries.map(row => h('article', { className: 'jd-change', key: row.id },
        h('div', { className: 'jd-change-meta' }, h('strong', null, kindLabel(row) + ' · ' + row.audience), h('span', null, statusLabel(row) + ' · 长度 ' + row.length.words + '/' + row.length.cap + (row.length.pass ? ' 过' : ' 拒'))),
        h('p', { className: 'jd-muted' }, '来源 ' + row.source_of + (row.gate ? ' · 闸 ' + row.gate : '') + (row.document_id ? ' · 交付文书 ' + row.document_id : '') + (row.sent_evidence ? ' · 证据 ' + row.sent_evidence : '')),
        h('div', { className: 'jd-actions' },
          row.status === 'draft' && h('button', { type: 'button', disabled: busy, onClick: () => onRegister('pending', row) }, '转待签'),
          (row.status === 'draft' || row.status === 'pending_signature') && h('button', { type: 'button', disabled: busy, onClick: () => onRegister('register', row) }, '登记交付'),
          row.status === 'registered' && h('button', { type: 'button', disabled: busy, onClick: () => onSend(row) }, '标记已发送'),
          h('button', { type: 'button', disabled: busy, onClick: () => onReconcile(row) }, '核销')))))
  }
  // P02-W09 A0643：白话解释入口（导出面）——受众/用途选定后走现方法侧模型会话产出解释
  // 文本，此处登记派生文档（不反写 canonical，原件不变）。状态/动作在 DocsPage。只新增函数。
  function renderPlainLanguageAction({ busy, hasCurrent, plain, onPlain, onExplain }) {
    return h('section', { className: 'jd-stage', 'aria-label': '白话解释' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '白话解释（派生）'),
        h('p', { className: 'jd-muted' }, '选定受众与文本走现方法侧会话产出解释；保持义务强度与期限，不因简化删例外；登记为派生文档，原件（canonical）不改。'),
        h('div', { className: 'jd-actions' },
          h('input', { type: 'text', value: plain.audience, disabled: busy || !hasCurrent, placeholder: '受众（可选，入派生文档标题）', 'aria-label': '白话解释受众', onChange: event => onPlain({ ...plain, audience: event.target.value }) }),
          h('button', { type: 'button', disabled: busy || !hasCurrent || plain.explanation.trim() === '', onClick: onExplain }, '登记派生文档'))),
      !hasCurrent && h('p', { className: 'jd-muted' }, '先打开原件再登记派生解释（登记时记录来源 revision）。'),
      h('textarea', { value: plain.explanation, rows: 3, disabled: busy || !hasCurrent, 'aria-label': '白话解释文本', placeholder: '解释文本（模型会话产出后粘贴；取不到条文原文时标待核，不凭记忆补内容）', style: { width: '100%', font: 'inherit' }, onChange: event => onPlain({ ...plain, explanation: event.target.value }) }),
      plain.result && h('p', { className: 'jd-muted' }, '派生文档 ' + plain.result.derivedId + ' · 原件 ' + plain.result.canonicalId + '@r' + plain.result.canonicalRevision + ' 未改动'))
  }
  // P02-W59 A0329/A0330/A0336：合规审查面板（导出面）——方法选择（入职/政策/PIA）→
  // 审查状态与缺项（五步/三层/gate 各出 covered/unknown/not_applicable，unknown 缺项
  // 与未核地区明列，DPIA 边界提示）→ 成套产物入口（review-deliveries/compliance-
  // manifest：PIA/内部意见/条件表分列 + 同版本对账 + 上游推进后 stale 标注）。状态/
  // 动作在 DocsPage，此处纯渲染（沿 renderReviewDeliveryPanel 同款）。只新增函数。
  const COMPLIANCE_METHOD_STEPS = {
    'hiring-review': [['jurisdiction', 'Step1 法域'], ['classification', 'Step2 分类'], ['covenants', 'Step3 限制性条款'], ['requirements', 'Step4 法域专项'], ['letter', 'Step5 信函内容']],
    'policy-drafting': [['core', '核心政策'], ['supplements', '地区补充（仅差异）'], ['cross-check', '交叉核对']],
    'pia': [['trigger', 'Step0 是否需要 PIA'], ['writing', 'PIA 撰写（house format/风险质量）'], ['gate', '结论与 DPIA 闸']],
  }
  const COMPLIANCE_METHOD_HINT = {
    'hiring-review': '五步各出 covered/unknown/not_applicable 并保分母；不因总部或模板自动加 at-will，条款法域冲突独立标待核；未提供背景调查资料不宣称合规。',
    'policy-drafting': '核心一份、补充仅差异、内部起草注单独交付；示例不构成「无地区差异」的确定规则，不硬搬州表；核心修改后补充交叉引用须可回查。',
    'pia': '内部 PIA 不含监管正式 DPIA；请求监管 DPIA 时指出缺具体监管表/字段并继续按具名要求生成完整草稿，不把内部模板标正式通过；上游政策推进后旧 PIA 标过时。',
  }
  function renderCompliancePanel({ busy, hasCurrent, form, onForm, onLoadManifest }) {
    const manifest = form.manifest
    const steps = COMPLIANCE_METHOD_STEPS[form.method] || []
    const unknownSteps = steps.filter(([id]) => (form.steps[id] || 'unknown') === 'unknown').map(([, label]) => label)
    const kindRows = [['pia', '内部 PIA'], ['policy_core', '核心政策'], ['policy_supplements', '地区补充']].map(([key, label]) => ({ key, label, rows: manifest ? manifest.manifest[key] : [] }))
    const statusLabel = { draft: '草稿', pending_signature: '待签', registered: '已登记', sent: '已发送' }
    return h('section', { className: 'jd-stage', 'aria-label': '合规审查' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '合规审查方法'),
        h('p', { className: 'jd-muted' }, '入职审查五步/政策起草三层/内部 PIA：方法执行在模型会话完成，此处登记审查状态与缺项并读取成套产物 manifest（同版本对账）。'),
        h('div', { className: 'jd-actions' },
          h('select', { value: form.method, disabled: busy, 'aria-label': '合规方法', onChange: event => onForm({ method: event.target.value, steps: {}, unverified_jurisdictions: form.unverified_jurisdictions, manifest: null }) },
            [['hiring-review', '入职审查（五步）'], ['policy-drafting', '政策起草（三层）'], ['pia', '内部 PIA']].map(([value, label]) => h('option', { value, key: value }, label))),
          h('button', { type: 'button', disabled: busy || !hasCurrent, onClick: onLoadManifest }, '读取成套产物 manifest'))),
      !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书再读取 manifest（成套产物按来源文书版本对账）。'),
      h('p', { className: 'jd-muted' }, COMPLIANCE_METHOD_HINT[form.method] || ''),
      steps.map(([id, label]) => h('div', { className: 'jd-actions', key: id },
        h('label', null, label + ' ',
          h('select', { value: form.steps[id] || 'unknown', disabled: busy, 'aria-label': label + ' 状态', onChange: event => onForm({ ...form, steps: { ...form.steps, [id]: event.target.value } }) },
            [['covered', 'covered'], ['unknown', 'unknown'], ['not_applicable', 'not_applicable']].map(([value, text]) => h('option', { value, key: value }, text)))))),
      h('div', { className: 'jd-actions' },
        h('input', { type: 'text', value: form.unverified_jurisdictions, disabled: busy, placeholder: '未核地区（逗号分隔，明列不静默）', 'aria-label': '未核地区', style: { width: 260 }, onChange: event => onForm({ ...form, unverified_jurisdictions: event.target.value }) })),
      unknownSteps.length > 0 && h('p', { className: 'jd-muted' }, '缺项（unknown）：' + unknownSteps.join('、') + '——unknown 不得静默变 covered。'),
      manifest && h('div', null,
        h('p', { className: 'jd-muted' }, '来源 ' + manifest.review_id + ' · 当前 r' + manifest.current_revision
          + ' · 成套同版本：' + (manifest.same_revision ? '是' : '否（产物版本不一致）')
          + ' · 内部意见分离：' + (manifest.separation_ok ? '通过' : '失败（见下）')),
        manifest.stale_ids.length > 0 && h('p', { className: 'jd-error', role: 'alert' }, '过时产物（上游已推进）：' + manifest.stale_ids.join('、')),
        manifest.separation_checks.filter(row => !row.internal_notes_separated).map(row =>
          h('p', { className: 'jd-error', key: row.delivery_id, role: 'alert' }, '内部意见混入员工正文：' + row.delivery_id + ' → ' + row.document_id)),
        kindRows.map(group => h('div', { key: group.key },
          h('h2', null, group.label + ' ', h('span', null, group.rows.length)),
          !group.rows.length && h('p', { className: 'jd-muted' }, '暂无。'),
          group.rows.map(row => h('p', { className: 'jd-muted', key: row.id },
            row.id + ' · ' + (statusLabel[row.status] || row.status) + ' · 来源 r' + row.review_revision
              + (row.stale ? '（过时：上游已推进 r' + manifest.current_revision + '）' : '')
              + (row.document_id ? ' · 文书 ' + row.document_id : '')
              + (row.conditions.length > 0 ? ' · 条件 ' + row.conditions.length + ' 项' : '')
              + (row.has_internal_notes ? ' · 含内部意见（不外发）' : ''))))),
        manifest.manifest.internal_notes.length > 0 && h('div', null,
          h('h2', null, '内部意见（单独成列，不混员工正文）', h('span', null, manifest.manifest.internal_notes.length)),
          manifest.manifest.internal_notes.map(row => h('p', { className: 'jd-muted', key: row.delivery_id },
            row.delivery_id + '（' + row.kind + '）：' + row.internal_notes.slice(0, 80)))),
        manifest.manifest.conditions.length > 0 && h('div', null,
          h('h2', null, '条件表', h('span', null, manifest.manifest.conditions.length)),
          manifest.manifest.conditions.map(row => h('p', { className: 'jd-muted', key: row.delivery_id },
            row.delivery_id + '：' + row.items.map(item => (item.item || '') + ' [' + (item.status || 'gap') + (item.owner ? ' · ' + item.owner : '') + ']').join('；'))))))
  }
  // P01-W14 A0695：文书详情侧「上下文文件」区（导出面）——挂/删上下文列表操作，
  // 显示双边可读状态（列表只回双边可读行），自引用被拒具名提示。状态/动作在
  // DocsPage，此处纯渲染（沿 renderCompliancePanel 同款）。只新增函数。
  function renderContextPanel({ busy, hasCurrent, form, onForm, contexts, onMount, onRemove }) {
    return h('section', { className: 'jd-stage', 'aria-label': '上下文文件' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '上下文文件'),
        h('p', { className: 'jd-muted' }, '把其他文书挂为本文书上下文（源/目标双边可读才可见；不能把自己挂为上下文；移除关系不删源文书）。'),
        h('div', { className: 'jd-actions' },
          h('input', { type: 'text', value: form.contextId, disabled: busy || !hasCurrent, placeholder: '上下文文书 id', 'aria-label': '上下文文书 id', onChange: event => onForm({ ...form, contextId: event.target.value }) }),
          h('button', { type: 'button', disabled: busy || !hasCurrent || form.contextId.trim() === '', onClick: onMount }, '挂为上下文'))),
      !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书再管理它的上下文文件。'),
      h('h2', null, '上下文列表 ', h('span', null, contexts.length)),
      !contexts.length && h('p', { className: 'jd-muted' }, '当前文书还没有上下文文件。'),
      contexts.map(row => h('article', { className: 'jd-change', key: row.id },
        h('div', { className: 'jd-change-meta' }, h('strong', null, row.filename || row.context_document_id), h('span', null, '双边可读')),
        h('p', { className: 'jd-muted' }, '上下文文书 ' + row.context_document_id + (row.file_type ? ' · ' + row.file_type : '')),
        h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy, onClick: () => onRemove(row) }, '移除关系')))))
  }
  // P01-W14 A0696：「AI 预览摘要」按钮与状态区（导出面）——生成中可取消，完成显示
  // 摘要文本并标注「AI 生成·非事实认定」，无模型/失败/取消/真空显示真实状态。
  // 状态/动作在 DocsPage，此处纯渲染。只新增函数。
  function renderPreviewPanel({ busy, hasCurrent, form, onForm, preview, onGenerate, onCancel }) {
    const statusLabel = { ready: '已生成', running: '生成中', cancelled: '已取消', empty: '无可摘要文本', error: '生成失败', NOT_RUN: '未运行（无模型）', none: '尚未生成' }
    return h('section', { className: 'jd-stage', 'aria-label': 'AI 预览摘要' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, 'AI 预览摘要'),
        h('p', { className: 'jd-muted' }, '手动对本文书生成 AI 摘要（3-5 条要点）；生成中可取消；摘要由模型生成，不作为事实认定或法律判断依据；换版本后旧摘要不复用。'),
        h('div', { className: 'jd-actions' },
          h('input', { type: 'text', value: form.model, disabled: busy || !hasCurrent, placeholder: '模型 id（AI 设置中的模型）', 'aria-label': '摘要模型 id', onChange: event => onForm({ ...form, model: event.target.value }) }),
          h('button', { type: 'button', disabled: busy || !hasCurrent || preview.status === 'running', onClick: onGenerate }, '生成摘要'),
          preview.status === 'running' && h('button', { type: 'button', disabled: busy, onClick: onCancel }, '取消生成'))),
      !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书再生成摘要。'),
      preview.status && h('p', { className: 'jd-muted', role: 'status' },
        '状态：' + (statusLabel[preview.status] || preview.status)
        + (preview.cached ? '（当前版本缓存）' : '')
        + (preview.revision !== undefined ? ' · 版本 r' + preview.revision : '')
        + (preview.model_id ? ' · 模型 ' + preview.model_id : '')
        + (preview.reason ? ' · ' + preview.reason : '')),
      (preview.status === 'ready' || preview.status === 'running') && h('div', null,
        h('p', { className: 'jd-muted' }, 'AI 生成·非事实认定'),
        (preview.summary || []).map((line, index) => h('p', { key: index, className: 'jd-muted' }, '- ' + line))))
  }
  // P01-W14 A0999：供应商来源详情（导出面）——ldh: 前缀 id 只读详情：hydrate 纯
  // 文本 + 「重新读取」（每次经注册表现连不落盘）+ quote_verification 标示
  // （exact/fuzzy 分列核验结果，不宣称法律效力）。状态/动作在 DocsPage。只新增函数。
  function renderSourceDocumentPanel({ busy, form, onForm, result, verification, onLoad, onVerify }) {
    const isLdh = form.id.trim().startsWith('ldh:')
    return h('section', { className: 'jd-stage', 'aria-label': '供应商来源文档' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '供应商来源文档（ldh:）'),
        h('p', { className: 'jd-muted' }, '对 ldh: 前缀的供应商源文档按 id 读取详情：纯文本投影即时读取，供应商正文不落库；引文核验 exact/fuzzy 分列标示，仅辅助校对，不构成法律效力判断。'),
        h('div', { className: 'jd-actions' },
          h('input', { type: 'text', value: form.id, disabled: busy, placeholder: 'ldh:连接器:长度:供应商:长度:文档ID', 'aria-label': '源文档 id', style: { width: 300 }, onChange: event => onForm({ ...form, id: event.target.value }) }),
          h('button', { type: 'button', disabled: busy || !isLdh, onClick: onLoad }, '读取详情'),
          result && h('button', { type: 'button', disabled: busy, onClick: onLoad }, '重新读取'))),
      form.id.trim() !== '' && !isLdh && h('p', { className: 'jd-muted' }, '只支持 ldh: 前缀的供应商源文档 id。'),
      result && h('div', null,
        h('p', { className: 'jd-muted' }, result.title + (result.type ? ' · ' + result.type : '')
          + ' · 引文核验方式：' + (result.quote_verification || 'exact')
          + (result.provider ? ' · 供应商 ' + result.provider : '')),
        Array.isArray(result.actions) && result.actions.some(action => action.url)
          && h('p', { className: 'jd-muted' }, '官方链接：' + result.actions.filter(action => action.url).map(action => action.url).join('、')),
        h('pre', { style: { whiteSpace: 'pre-wrap', maxHeight: 320, overflow: 'auto' } }, (result.subdocuments || []).map(item => item.text).join('\n')),
        h('div', { className: 'jd-actions' },
          h('input', { type: 'text', value: form.quote, disabled: busy, placeholder: '要核验的引文（原句或近似句）', 'aria-label': '待核验引文', style: { width: 300 }, onChange: event => onForm({ ...form, quote: event.target.value }) }),
          h('button', { type: 'button', disabled: busy || form.quote.trim() === '', onClick: onVerify }, '核验引文')),
        verification && h('p', { className: 'jd-muted' },
          '核验结果（exact/fuzzy 分列）：exact ' + (verification.exact ? '✓ 原文命中' : '✗ 未命中') + ' · fuzzy ' + (verification.fuzzy ? '✓ 近似命中' : '✗ 未命中')
          + ' · ' + (verification.matched ? '通过当前校对规则' : '未通过当前校对规则'))))
  }
  function DocsStats({documents}){
    const [stats,show]=useState()
    useEffect(()=>{
      let active=true
      api('documents/stats').then(r=>{if(active)show(r)},e=>{if(active)show({error:e.message})})
      return ()=>{active=false}
    },[documents])
    if(!stats)return null
    if(stats.error)return h('div',{role:'alert'},'统计不可用 · '+stats.error)
    return h('div',{className:'jd-muted','aria-label':'文书统计'},'文书 '+stats.total+' 份 · 今日新增 '+stats.today+
      Object.entries(stats.byKind).map(([k,n])=>' · '+(k||'未分类')+' '+n).join('')+' · 审批：未提供')
  }
  function DocumentHistory({id}){
    const [data,show]=useState(),[busy,setBusy]=useState(false),[error,report]=useState('')
    const [preview,view]=useState(),[reply,to]=useState(null)
    const [audit,setAudit]=useState(null)
    const request=useRef(0)
    useEffect(()=>()=>{request.current++},[])
    useEffect(()=>{
      let active=true
      api('shelf/audit-events?subject='+encodeURIComponent(id)+'&limit=20')
        .then(r=>{if(active)setAudit(r.events||[])},e=>{if(active)setAudit({error:e.message})})
      return ()=>{active=false}
    },[id])
    const run=async fn=>{
      const token=++request.current
      setBusy(true);report('')
      try{await fn(()=>token===request.current)}
      catch(e){if(token===request.current)report(e.message)}
      finally{if(token===request.current)setBusy(false)}
    }
    const get=q=>api('documents/history?'+new URLSearchParams({documentId:id,...q}))
    const refresh=(revision,action)=>run(async live=>{
      if(action)await action()
      const result=await get(revision?{revision}:{})
      if(live()){show(result);to(null);view(null)}
    })
    const button=(title,fn,disabled=false)=>h('button',{type:'button',disabled:busy||disabled,onClick:fn},title)
    const post=(action,params)=>api('documents/comments',{documentId:id,revision:data.revision,action,...params})
    const inspect=(revision,download)=>run(async live=>{
      const file=await get({revision,...download?{download:1}:{preview:1}})
      if(!live())return
      if(!download){view(file);return}
      const a=document.createElement('a'),url=URL.createObjectURL(new Blob([fromBase64(file.contentBase64)],{type:MIME}))
      a.href=url;a.download=file.filename;a.click()
      setTimeout(()=>URL.revokeObjectURL(url),1000)
    })
    const events={created:'创建',updated:'更新',renamed:'改标题',trashed:'移入回收站',restored:'从回收站恢复',
      version_named:'版本改名',comment_add:'新增评论',comment_reply:'回复评论',comment_remove:'删除评论',comment_resolve:'变更解决状态'}
    const sources={imported:'上传',proposed:'助手建议',suggested:'助手建议',pending:'助手建议',accepted:'接受',rejected:'拒绝',saved:'保存',copied:'复制',generated:'生成'}
    const line=c=>h('p',{key:c.id},c.deleted?'原评论已删':c.author+' · '+c.body,
      !c.deleted&&button('删除评论',()=>refresh(data.revision,()=>post('remove',{commentId:c.id}))))
    return h('details',{'aria-label':'版本与评论',onToggle:e=>{if(e.currentTarget.open&&!data)refresh()}},
      h('summary',null,'版本、讨论与活动'),
      error&&h('p',{role:'alert'},error),button('刷新历史',()=>refresh(data?.revision)),
      data&&h('div',null,
        data.versions.map(v=>h('article',{className:'jd-change',key:v.revision},
          h('strong',null,'r'+v.revision+' · '+(v.displayName||v.title)),
          v.note&&h('p',null,'保存说明 · '+v.note),
          v.changes.length?v.changes.map(c=>h('p',{key:c.id},(sources[c.status]||c.status)+' · 操作 '+c.id+
            (c.changeIds.length?' · 修订 '+c.changeIds.join('、'):'')+(c.callId?' · 调用 '+c.callId:'')+(c.reason?' · '+c.reason:''))):
            h('p',null,v.source||'未记录修订操作'),
          v.versionId&&h('form',{onSubmit:e=>{
            e.preventDefault()
            const displayName=new FormData(e.currentTarget).get('name')
            refresh(data.revision,()=>api('versions/rename',{documentId:id,versionId:v.versionId,displayName}))
          }},h('input',{name:'name',required:true,maxLength:120,defaultValue:v.displayName||'','aria-label':'r'+v.revision+' 显示名'}),
          h('button',{disabled:busy},'改名')),
          button('打开原件',()=>inspect(v.revision,false),!v.hasOriginal),
          button(v.hasOriginal?'下载原件':'无 DOCX 原件',()=>inspect(v.revision,true),!v.hasOriginal),
          button('讨论 r'+v.revision,()=>refresh(v.revision)))),
        preview&&h('section',null,h('h4',null,'原件只读 · r'+preview.revision),
          preview.paragraphs.map((text,i)=>h('p',{key:i},text)),button('关闭原件',()=>view(null))),
        h('h4',null,'版本讨论 · r'+data.revision+'（不写入 Word 批注）'),
        data.comments.map(c=>h('article',{key:c.id},line(c),
          c.anchor_text&&h('blockquote',null,(c.page?'第 '+c.page+' 页 · ':'')+(c.section||'')+' '+c.anchor_text+
            (c.located?'':' · 未定位到当前段落')),
          c.replies.map(line),
          !c.deleted&&!c.resolved&&button('回复',()=>to(c.id)),
          !c.deleted&&button(c.resolved?'已解决 · 重开':'解决',()=>refresh(data.revision,()=>post('resolve',{commentId:c.id,resolved:!c.resolved}))))),
        h('form',{key:data.revision+':'+(reply||'root'),onSubmit:e=>{
          e.preventDefault()
          const form=e.currentTarget,values=Object.fromEntries(new FormData(form))
          refresh(data.revision,async()=>{await post(reply?'reply':'add',{...values,commentId:reply});form.reset()})
        }},!reply&&h('input',{name:'anchor_text',placeholder:'引用原文（可选）',maxLength:4000}),
        h('textarea',{name:'body',required:true,maxLength:10000,'aria-label':'评论正文'}),
        h('button',{disabled:busy},reply?'提交回复':'发表评论'),reply&&button('取消回复',()=>to(null))),
        h('h4',null,'本件活动'),
        data.events.map(e=>h('p',{key:e.id},new Date(e.acted_at).toLocaleString()+' · '+(events[e.action]||e.action)+' · '+(e.actor==='system'?'系统记录':e.actor))),
        audit&&h('div',null,
          h('h4',null,'审计日志（按当前文书过滤）'),
          audit.error?h('p',{role:'alert'},'审计日志不可用 · '+audit.error):
          audit.length?audit.map(e=>h('p',{key:e.id},new Date(e.createdAt).toLocaleString()+' · '+e.kind+' · '+e.id)):
          h('p',{className:'jd-muted'},'暂无审计记录'))))
  }

  function PdfTools(){
    const [files,setFiles]=useState([]),[result,setResult]=useState(),[fields,setFields]=useState([])
    const [values,setValues]=useState({}),[request,setRequest]=useState(''),[error,setError]=useState('')
    const [signed,setSigned]=useState(false),[confirm,setConfirm]=useState(false),[manual,setManual]=useState(false)
    const [pages,setPages]=useState('1'),[angle,setAngle]=useState(90),[page,setPage]=useState(1)
    const [box,setBox]=useState('30,30,180,24'),[text,setText]=useState(''),[thread,setThread]=useState('')
    const [allowance,setAllowance]=useState('')
    const secret=useRef(null),live=useRef(true),active=useRef('')
    useEffect(()=>{live.current=true;return()=>{live.current=false;if(active.current)void api('pdf-tools/cancel',{requestId:active.current}).catch(e=>console.warn('PDF stop unavailable'))}},[])
    function reset(next){
      setFiles(next);setResult();setError('');setValues({});setFields([]);setConfirm(false);setSigned(false);setThread('')
      if(secret.current)secret.current.value=''
    }
    function move(i,direction){
      const next=files.slice();next.splice(i+direction,0,next.splice(i,1)[0]);reset(next);setManual(true)
    }
    async function run(op){
      const requestId=crypto.randomUUID()
      active.current=requestId;setRequest(requestId);setError('')
      const passwords=secret.current.value?[secret.current.value]:[]
      secret.current.value=''
      const options={manualOrder:manual,confirmSignature:confirm}
      if(op==='rotate'||op==='split'){options.pages=pages.split(/[,，]/).map(Number);options.angle=angle}
      if(op==='form-fill')options.changes=Object.entries(values).map(([i,value])=>{
        const {page,widget,field_id}=fields[i]
        return {page,widget,field_id,value}
      })
      if(op==='preview'||op==='overlay'){
        options.page=page
        if(text)options.boxes=[{page,rect:box.split(/[,，]/).map(Number),text}]
      }
      const previewId=result?.previewId
      setResult();setConfirm(false)
      try{
        const input=[]
        for(const file of files){
          if(file.size>32*1024*1024)throw Error('单件请控制在 32 MiB 以内。')
          const data=new Uint8Array(await file.arrayBuffer())
          let raw=''
          for(let p=0;p<data.length;p+=32768)raw+=String.fromCharCode(...data.subarray(p,p+32768))
          input.push({name:file.name,content:btoa(raw)})
        }
        if(!live.current||active.current!==requestId)return
        const value=await api('pdf-tools/'+op,{files:input,passwords,options,previewId,requestId,
          ...(op==='inspect'&&thread.trim()?{threadId:thread.trim(),allowTool:true}:{})})
        if(!live.current)return
        if(value.authorized)setAllowance(value.requestId)
        setResult(value);setSigned(!!value.signed)
        if(value.fields){setFields(value.fields);setValues({})}
      }catch(e){
        if(e.message.includes('PDF_SIGNATURE_CONFIRM_REQUIRED'))setSigned(true)
        setError(e.message)
      }finally{active.current='';setRequest('');setThread('')}
    }
    const button=(title,op,disabled=false)=>h('button',{type:'button',disabled:!files.length||disabled,onClick:()=>run(op)},title)
    const change=(index,value)=>{
      const copy={...values},f=fields[index]
      if(f.type==='radio')for(const i in copy)if(fields[i].field_id===f.field_id)delete copy[i]
      if(value===undefined)delete copy[index];else copy[index]=value
      setValues(copy)
    }
    return h('details',{'aria-label':'PDF 工具',style:{flexShrink:0,minHeight:32,maxHeight:'60vh',overflow:'auto',marginBottom:12}},h('summary',null,'PDF 工具'),
      h('fieldset',{disabled:!!request},h('legend',null,'在本机生成副本，原件保持不变'),
        h('label',null,'选择 PDF 或图片',h('input',{type:'file',multiple:true,accept:'.pdf,.jpg,.jpeg,.png,.tif,.tiff,.webp,.bmp',
          onChange:e=>{reset(Array.from(e.target.files));setManual(false);e.target.value=''}})),
        h('ol',null,files.map((f,i)=>h('li',{key:i},f.name,
          i>0&&h('button',{type:'button',onClick:()=>move(i,-1)},'上移'),
          i<files.length-1&&h('button',{type:'button',onClick:()=>move(i,1)},'下移')))),
        h('label',null,'本次口令',h('input',{ref:secret,type:'password',autoComplete:'off'})),
        h('label',null,'仅检测时可填线程 ID，授权该线程在 60 秒内解锁本件一次',h('input',{value:thread,onChange:e=>setThread(e.target.value)})),
        signed&&h('label',{role:'alert'},h('input',{type:'checkbox',checked:confirm,onChange:e=>setConfirm(e.target.checked)}),
          '检测到签名。修改会影响签名有效性，衍生副本未验证签名。确认本次修改'),
        h('div',{className:'jd-actions'},button('检测 PDF','inspect'),button('解锁副本','decrypt'),button('识别表单','form-inspect'),
          button('图片转 PDF'+(manual?'（调整顺序）':'（自然排序）'),'images-to-pdf'),button('合并 PDF','merge'),button('压缩副本','compress')),
        h('label',null,'提取或旋转页码（逗号分隔）',h('input',{value:pages,onChange:e=>setPages(e.target.value)})),
        button('提取所选页','split'),h('select',{'aria-label':'顺时针角度',value:angle,onChange:e=>setAngle(Number(e.target.value))},[90,180,270].map(a=>h('option',{key:a,value:a},a+'°'))),button('旋转所选页','rotate'),
        fields.map((f,i)=>h('p',{key:i},h('label',null,f.field_id+' · 第 '+f.page+' 页 · 控件 '+f.widget+' · '+f.rect.join(', '),
          f.readOnly||f.value===undefined?h('span',null,'不可修改'):f.type==='text'?
          h('input',{value:values[i]??f.value,onChange:e=>change(i,e.target.value)}):
          h('select',{multiple:f.type==='multi',value:values[i]??(f.type==='multi'?[].concat(f.value):f.type==='radio'?'':f.value),
            onChange:e=>change(i,f.type==='multi'?Array.from(e.target.selectedOptions,o=>o.value):e.target.value||undefined)},
            f.type==='radio'&&h('option',{value:''},'不修改 · 当前 '+f.value),
            [...f.options,...(f.type==='checkbox'?['Off']:[])].map(v=>h('option',{key:v,value:v},v)))),
          Object.hasOwn(values,i)&&h('button',{type:'button',onClick:()=>change(i,undefined)},'撤回此值'))),
        fields.length>0&&button('填写所改控件','form-fill',!Object.keys(values).length),
        h('div',null,h('label',null,'预览页',h('input',{type:'number',min:1,value:page,onChange:e=>{setPage(Number(e.target.value));setResult()}})),
          h('label',null,'从左上角起的 x,y,宽,高（pt）',h('input',{value:box,onChange:e=>{setBox(e.target.value);setResult()}})),
          h('label',null,'叠写文字（留空只预览）',h('input',{value:text,onChange:e=>{setText(e.target.value);setResult()}})),
          button('预览校验图','preview'),button('确认叠写','overlay',!result?.previewId))),
      allowance&&h('button',{type:'button',onClick:async()=>{try{
        await api('pdf-tools/cancel',{requestId:allowance,revoke:true})
        setAllowance('');setResult()
      }catch(e){setError(e.message)}}},'撤销上次线程解锁授权'),
      request&&h('button',{type:'button',onClick:async()=>{try{await api('pdf-tools/cancel',{requestId:request})}catch(e){setError(e.message)}}},'停止 PDF 任务'),
      error&&h('p',{role:'alert'},error),
      result&&h('p',{role:'status'},'页数 '+result.page_count+(result.locked?' · 锁定':result.sourceEncrypted?' · 原件加密':'')+
        (result.authorized?' · 已授权一次':'')+(result.signatureStatus==='modified_not_validated'?' · 修改后签名未经验证':'')+(result.status?' · '+({skipped_small:'小于 1 MiB，保留原件',no_gain:'收益不足 5%，保留原件',failed_use_original:'压缩未完成，保留原件',compressed:'已压缩'}[result.status]||result.status):'')),
      result?.image&&h('img',{alt:'PDF 校验图',src:'data:image/png;base64,'+result.image,style:{maxWidth:'100%'}}),
      result?.content&&h('button',{type:'button',onClick:()=>{
        const a=document.createElement('a')
        a.href=URL.createObjectURL(new Blob([Uint8Array.from(atob(result.content),c=>c.charCodeAt(0))],{type:'application/pdf'}))
        a.download=result.name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)
      }},'下载 PDF 副本'))
  }
  // ===== P03-W06（A1246/A1000/A0963/A1285）：文书 AI 会话、意图建议、分段面板与三类矩阵 UI =====
  // A1246：意图分类器（纯函数；ms-word-addin src/features/assistant/intent.ts Apache-2.0
  // 完整英文 six 动作规则适配 + 中文显式动词/对象锚定薄词组；模糊风险提问保持 ask）。
  const INTENT_STRONG_EDIT = new Set(['redline','rewrite','reword','revise','redraft','amend','strike','tighten','soften','strengthen','weaken','narrow','broaden'])
  const INTENT_OBJECTY_EDIT = new Set(['change','edit','modify','cap','update','adjust','add','insert','remove','delete','make','limit','extend','shorten'])
  const INTENT_LEGAL_OBJECT = /\b(clause|section|provision|paragraph|language|term|wording|indemn|liabilit|warrant|termination|confidential|non-?compete|non-?solicit|governing law|jurisdiction|carve-?out|cap|renewal|assignment|arbitration|indemnity)\b/i
  const INTENT_NAV_CUE = /^\s*(take me to|go to|jump to|scroll to|find the|show me the|where is the|where is|locate)\b\s*/i
  const INTENT_CLEAN_CUE = /\b(clean copy|clean version|send-?ready copy|finali[sz]e (?:the )?(?:document|contract|draft)|accept everything and (?:remove|strip|delete) (?:the )?comments)\b/i
  const INTENT_ACCEPT_CUE = /\baccept (?:all|every|the) (?:tracked )?(?:changes|edits|revisions|redlines)\b/i
  const INTENT_COMMENT_CUE = /^\s*(?:comment on|add a (?:note|comment) (?:to|on)|leave a (?:note|comment) (?:on|about)|flag(?: the)?)\s+/i
  // 中文只补显式动词+对象/原文锚定；模糊“有什么风险/标记所有问题/计算费用”保持 ask。
  const ZH_CLEAN_CUE = /(?:生成|导出|给我|要|制作|做一份|来一份).{0,8}(?:清洁副本|清洁版|清洁稿|无修订版|定稿版|干净版)|(?:清洁副本|清洁版|清洁稿|无修订版)(?:导出|下载)?/
  const ZH_ACCEPT_CUE = /(?:接受|同意|通过)(?:所有|全部|这些|全部这些)?(?:的)?(?:修订|修改|改动|变更|红线)/
  const ZH_COMMENT_CUE = /^\s*(?:请)?(?:给|在|对|把)?\s*(.{1,40}?)\s*(?:加|写|添加|留|打)(?:一条|一个|个)?(?:批注|评论|注释)[：:，,]?\s*(.*)$/
  const ZH_NAV_CUE = /^\s*(?:请)?(?:定位|跳转到?|转到|找到|查找|搜索|查看|显示)\s*(.+?)\s*[？?。]?\s*$/
  const ZH_EDIT_CUE = /^\s*(?:请)?(?:修改|改写|改成|改为|替换|删除|删掉|去掉|删去|插入|增加|添加|补上|调整|润色|精简|缩短|扩写)/
  const ZH_EDIT_BA = /(?:把|将).{1,60}?(?:改成|改为|替换为|换成|修改为|调整为|调成|变更为|删除|删掉|去掉|删去)/
  const INTENT_VAGUE_TARGET = /^(?:任何|所有|全部|一些)?\s*(?:问题|风险|毛病|隐患|漏洞|疑点|事项|issues?|problems?|risks?|concerns?|anything|everything)(?:吗|呢)?[？?。]?$/i
  function classifyIntent(text) {
    const t = String(text == null ? '' : text).trim()
    if (!t) return { action: 'ask' }
    const lower = t.toLowerCase()
    if (INTENT_CLEAN_CUE.test(lower) || ZH_CLEAN_CUE.test(t)) return { action: 'cleanCopy' }
    if (INTENT_ACCEPT_CUE.test(lower) || ZH_ACCEPT_CUE.test(t)) return { action: 'accept' }
    const cm = t.match(INTENT_COMMENT_CUE)
    if (cm) {
      const rest = t.slice(cm[0].length).trim()
      const colon = rest.indexOf(':')
      let target = colon >= 0 ? rest.slice(0, colon) : rest
      const note = colon >= 0 ? rest.slice(colon + 1).trim() : ''
      target = target.replace(/^(the|a|an)\s+/i, '').replace(/\s+(clause|section|provision|paragraph)\b/i, '').replace(/[?.!]+\s*$/, '').trim()
      const vague = /^(any|all)?\s*(issues?|problems?|risks?|concerns?|red flags?|anything|everything)$/i
      if (target.length >= 3 && !vague.test(target)) return { action: 'comment', target, note: note || 'Flagged for review.' }
    }
    const zcm = t.match(ZH_COMMENT_CUE)
    if (zcm) {
      const target = zcm[1].replace(/^(的|第)/, '').replace(/\s+$/, '').trim()
      const note = (zcm[2] || '').trim()
      if (target.length >= 2 && !INTENT_VAGUE_TARGET.test(target) && !/^(所有|全部|任何|一切)/.test(target)) {
        return { action: 'comment', target, note: note || '标记待复核。' }
      }
    }
    const nav = t.match(INTENT_NAV_CUE)
    if (nav) {
      const target = t.slice(nav[0].length).replace(/^(the|a|an)\s+/i, '').replace(/\s+(clause|section|provision|paragraph)\b/i, '').replace(/[?.!]+\s*$/, '').trim()
      if (target.length >= 3) return { action: 'navigate', target }
    }
    if (!ZH_EDIT_BA.test(t) && !ZH_EDIT_CUE.test(t)) {
      const znav = t.match(ZH_NAV_CUE)
      if (znav) {
        const target = znav[1].replace(/^(第[一二三四五六七八九十百千0-9]+条的?|的)/, '').replace(/[?.!。]+$/, '').trim()
        if (target.length >= 2 && !INTENT_VAGUE_TARGET.test(target)) return { action: 'navigate', target }
      }
    }
    const fw = (t.trim().toLowerCase().split(/\s+/)[0] || '').replace(/[^a-z-]/g, '')
    if (INTENT_STRONG_EDIT.has(fw)) return { action: 'edit' }
    if (INTENT_OBJECTY_EDIT.has(fw) && INTENT_LEGAL_OBJECT.test(lower)) return { action: 'edit' }
    if (/\bredline\b/i.test(lower)) return { action: 'edit' }
    if (ZH_EDIT_BA.test(t) || ZH_EDIT_CUE.test(t)) return { action: 'edit' }
    return { action: 'ask' }
  }
  function intentChips(text) {
    const intent = classifyIntent(text)
    if (intent.action === 'edit') return [{ ...intent, label: '修改（docx_edit 写原生修订，需确认）', tool: 'docx_edit', requiresConfirm: true }]
    if (intent.action === 'navigate') return [{ ...intent, label: '定位「' + intent.target + '」（docx_read）', tool: 'docx_read', requiresConfirm: false }]
    if (intent.action === 'comment') return [{ ...intent, label: '批注「' + intent.target + '」（markup 回复，需确认）', tool: 'markup-replies', requiresConfirm: true }]
    if (intent.action === 'accept') return [{ ...intent, label: '接受修订（docx/decide，需确认）', tool: 'docx/decide', requiresConfirm: true }]
    if (intent.action === 'cleanCopy') return [{ ...intent, label: '生成清洁副本（/review/revisions 导出，需确认）', tool: 'review/revisions', requiresConfirm: true }]
    return [{ ...intent, label: '直接提问（保持 ask，不自动执行）', tool: 'ask', requiresConfirm: false }]
  }
  // 点击 chip 才映射到对应现有工具/路由；requiresConfirm 的动作必须用户再次确认（未确认绝不执行）。
  const INTENT_ACTION_TOOLS = { navigate: 'docx_read', edit: 'docx_edit', comment: 'markup-replies', accept: 'docx/decide', cleanCopy: 'review/revisions', ask: 'ask' }
  function intentChipRequest(chip, context = {}) {
    const doc = context.documentId ? ('文书 ' + context.documentId + '@r' + context.revision) : '当前文书'
    const raw = String(context.text == null ? '' : context.text).trim()
    if (chip.action === 'navigate') return '【意图·定位】' + doc + '：请用 docx_read 读取并按原文定位「' + chip.target + '」；只定位，不改正文。'
    if (chip.action === 'edit') return '【意图·修改·用户已确认】' + doc + '：请先用 docx_read 核对当前版本，再用 docx_edit 写入原生 Word 修订；不改其他内容。用户要求：' + raw
    if (chip.action === 'comment') return '【意图·批注·用户已确认】' + doc + '：请用 markup 回复/批注通道在「' + chip.target + '」落批注：' + (chip.note || '标记待复核。') + '；不改正文。'
    if (chip.action === 'accept') return '【意图·接受修订·用户已确认】' + doc + '：按逐项/明确批次确认接受全部修订（经 /docx/decide）。'
    if (chip.action === 'cleanCopy') return '【意图·清洁副本·用户已确认】' + doc + '：经 /review/revisions 导出无未决修订/批注的清洁副本（不改原件）。'
    return null
  }
  // P03-W06：docs 独占宿主会话与三段式面板（每文书持久侧栏对话/分段/矩阵动作）。
  function DocAiPanel({ api, current, onAskAgent, onLocateSection, defaultModel, selectionLive }) {
    const [thread, setThread] = useState(null)
    const [sections, setSections] = useState([])
    const [question, setQuestion] = useState('')
    const [status, setStatus] = useState('idle')
    const [busy, setBusy] = useState(false)
    const [notice, setNotice] = useState('')
    const [error, setError] = useState('')
    const [turnId, setTurnId] = useState('')
    const [modelId, setModelId] = useState(defaultModel || '')
    const [matrix, setMatrix] = useState({ type: 'extraction', result: null, draft: null, error: '', busy: false })
    // P13-W152 M016：单次送入当前侧栏的冻结封套（内存引用；切文书/取消即丢）。
    const [attachedFreeze, setAttachedFreeze] = useState(null)
    const [sideMode, setSideMode] = useState('read_only')
    const [runProjection, setRunProjection] = useState(null)
    // P13-W52（K0505）：回答存案对话框的暂存回答文本（关闭即丢，不动编辑主体）。
    const [noteDraft, setNoteDraft] = useState(null)
    const attachedFreezeRef = useRef(null)
    const revisionRunRef = useRef(null)
    const toolOwnerRef = useRef(null)
    const docId = current ? current.id : ''
    const revision = current ? current.revision : undefined
    const activeTurnId = turnId || (((thread && thread.turns) || []).find(row => row.status === 'running' || row.status === 'queued') || {}).id || ''
    const refreshThread = async (create) => {
      if (!docId) return
      const result = create ? await api('docx/chat/thread', { documentId: docId }) : await api('docx/chat/state?documentId=' + encodeURIComponent(docId))
      if (result && result.ok !== false) { setThread(result); setStatus(result.status || 'idle') }
      else if (result && result.ok === false) setError(result.error || '读取对话失败')
    }
    const refreshSections = async () => {
      if (!docId) return
      try { const result = await api('docx/sections?documentId=' + encodeURIComponent(docId)); setSections(result.sections || []) }
      catch (failure) { setSections([]) }
    }
    useEffect(() => {
      setThread(null); setSections([]); setNotice(''); setError(''); setTurnId('')
      setMatrix(state => ({ ...state, result: null, draft: null, error: '' }))
      setAttachedFreeze(null); attachedFreezeRef.current = null
      setRunProjection(null)
      if (revisionRunRef.current) { try { revisionRunRef.current.dispose() } catch { /* 已卸载 */ } revisionRunRef.current = null }
      if (docId) { refreshThread(true).catch(failure => setError(failure.message || String(failure))); refreshSections() }
      return () => {
        const frozen = attachedFreezeRef.current
        attachedFreezeRef.current = null
        if (frozen && frozen.frozenRefId) api('docx/side/cancel', { documentId: docId, frozenRefId: frozen.frozenRefId }).catch(() => {})
        if (revisionRunRef.current) { try { revisionRunRef.current.dispose() } catch { /* 已卸载 */ } revisionRunRef.current = null }
      }
    }, [docId])
    useEffect(() => {
      if (!docId || status !== 'running') return undefined
      const timer = setInterval(() => { refreshThread(false).catch(() => {}) }, 500)
      return () => clearInterval(timer)
    }, [docId, status])
    // P13-W152 A1298：运行流按游标重放接续（刷新/断网/第二页签不重发不停止；终态只有一份）。
    useEffect(() => {
      const threadId = thread && thread.threadId
      if (!docId || !threadId || !activeTurnId) return undefined
      if (status !== 'running' && status !== 'queued' && status !== 'running' && !turnId) return undefined
      if (revisionRunRef.current) { try { revisionRunRef.current.dispose() } catch { /* 换回合 */ } revisionRunRef.current = null }
      if (!toolOwnerRef.current) toolOwnerRef.current = createClientToolCallOwner({
        execute: async ({ callId }) => ({ callId, acknowledged: true }),
      })
      const requestJson = async (path, method) => {
        const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(path, method, undefined)
        const value = JSON.parse(response.body)
        if (!response.ok || value.ok === false) throw new Error(value.error || value.message || '运行流事件回放失败')
        return value
      }
      const transport = createRevisionRunTransport({ requestJson, pollMs: 500 })
      const run = createRevisionRun({
        threadId, turnId: activeTurnId, fromSeq: 1, documentId: docId, transport,
        clientToolCallOwner: toolOwnerRef.current,
        onFrame: () => { const state = run.getState(); setRunProjection({ status: state.status, nextFromSeq: state.nextFromSeq, terminal: state.terminal }) },
        onTerminal: terminal => {
          setRunProjection({ status: terminal.status, nextFromSeq: run.getCursor(), terminal })
          if (terminal.status === 'cancelled') setStatus('aborted')
          else if (terminal.status === 'completed') setStatus('completed')
          else setStatus(terminal.status === 'failed' ? 'failed' : 'error')
          refreshThread(false).catch(() => {})
          run.detach()
        },
        onError: failure => { if (failure && failure.message) setError(failure.message) },
      })
      revisionRunRef.current = run
      run.attach()
      return () => { try { run.dispose() } catch { /* 已卸载 */ } if (revisionRunRef.current === run) revisionRunRef.current = null }
    }, [docId, thread && thread.threadId, activeTurnId, turnId])
    const run = async work => {
      setBusy(true); setError(''); setNotice('')
      try { const message = await work(); if (message) setNotice(message) }
      catch (failure) { setError(failure.message || String(failure)) }
      finally { setBusy(false) }
    }
    const sendToSidebar = () => run(async () => {
      if (!docId || !current) throw new Error('先打开文书')
      if (!selectionLive || !selectionLive.text) throw new Error('先在正文中选中要送入侧栏的材料')
      if (selectionLive.documentId && selectionLive.documentId !== docId) throw new Error('选区不属于当前文书，拒绝送入')
      if (selectionLive.revision != null && selectionLive.revision !== revision) throw new Error('选区版本已过期，拒绝送入')
      const read = await api('docx/read?documentId=' + encodeURIComponent(docId))
      const full = String(read.text ?? '')
      const target = String(selectionLive.text)
      const first = full.indexOf(target)
      if (first < 0) throw new Error('当前版本正文未找到该选区文字，拒绝送入')
      if (full.indexOf(target, first + 1) >= 0) throw new Error('选区文字在当前版本出现多处，未唯一定位，拒绝送入')
      const start = Array.from(full.slice(0, first)).length
      const end = start + Array.from(target).length
      const anchorSeed = String(selectionLive.anchor || '')
      let anchorHash = 5381
      for (let i = 0; i < anchorSeed.length; i++) anchorHash = ((anchorHash * 33) ^ anchorSeed.charCodeAt(i)) >>> 0
      const anchorId = 'sel_' + revision + '_' + anchorHash.toString(16) + '_' + start + '_' + end
      const envelope = buildEnvelope({
        documentId: docId, revision, intent: '分析所选材料',
        selection: { anchorId, start, end, text: target, documentId: docId, revision },
      })
      validateEnvelope(envelope, { expectedDocumentId: docId, currentRevision: revision })
      const previous = attachedFreezeRef.current
      if (previous && previous.frozenRefId) api('docx/side/cancel', { documentId: docId, frozenRefId: previous.frozenRefId }).catch(() => {})
      const result = await api('docx/side/prepare', { documentId: docId, baseRevision: revision, intent: '分析所选材料', selection: { anchorId, start, end, text: target } })
      if (result.ok === false) throw new Error(result.error || '封套送入失败')
      const attached = { frozenRefId: result.frozenRefId, envelope: result.envelope || envelope, start, end, anchorId, revision }
      attachedFreezeRef.current = attached
      setAttachedFreeze(attached)
      return '已送入当前侧栏（单次封套：选区 ' + start + '–' + end + '，切文书/取消即丢弃）'
    })
    const discardAttached = () => run(async () => {
      const previous = attachedFreezeRef.current
      attachedFreezeRef.current = null
      setAttachedFreeze(null)
      if (previous && previous.frozenRefId) await api('docx/side/cancel', { documentId: docId, frozenRefId: previous.frozenRefId })
      return '已撤销附送并丢弃本次封套'
    })
    const ask = () => run(async () => {
      if (!docId) throw new Error('先打开文书')
      if (!question.trim()) throw new Error('请输入问题')
      const attached = attachedFreezeRef.current
      if (attached) {
        const result = await api('docx/side/ask', {
          documentId: docId, baseRevision: revision, frozenRefId: attached.frozenRefId,
          question: question.trim(), mode: sideMode === 'edit' ? 'edit' : 'read_only',
        })
        if (result.ok === false) throw new Error(result.error || '提问未开始')
        attachedFreezeRef.current = null
        setAttachedFreeze(null)
        setTurnId(result.turnId || ''); setStatus('running')
        await refreshThread(false)
        return '已发送到当前侧栏（只所选材料；' + (sideMode === 'edit' ? '定点改稿仅当前文书 docx_read/docx_edit' : '只读分析无工具无记忆') + '）；原提问保留'
      }
      const result = await api('docx/chat/ask', { documentId: docId, revision, question: question.trim(), ...(modelId.trim() ? { model: modelId.trim() } : {}) })
      if (result.ok === false) throw new Error(result.error || '提问未开始')
      setTurnId(result.turnId || ''); setStatus('running')
      await refreshThread(false)
      return '已发送到本文书专属会话（原文仅本轮快照；无工具/搜索/记忆）；原提问保留'
    })
    const cancel = () => run(async () => {
      if (!activeTurnId) throw new Error('没有可取消的进行中回合')
      const result = await api('docx/chat/cancel', { documentId: docId, turnId: activeTurnId })
      if (result.ok === false) throw new Error(result.error || '取消失败')
      const frozen = attachedFreezeRef.current
      attachedFreezeRef.current = null
      setAttachedFreeze(null)
      if (frozen && frozen.frozenRefId) api('docx/side/cancel', { documentId: docId, frozenRefId: frozen.frozenRefId }).catch(() => {})
      setStatus('aborted'); await refreshThread(false)
      return '已取消该回合（原件与原提问保留）'
    })
    const clear = () => run(async () => {
      const result = await api('docx/chat/clear', { documentId: docId })
      if (result.ok === false) throw new Error(result.error || '清空失败')
      await refreshThread(false); await refreshSections()
      return '已清空本文书对话（正文版本与分段投影未改动）'
    })
    const runMatrix = type => run(async () => {
      if (!docId) throw new Error('先打开文书')
      setMatrix(state => ({ ...state, busy: true, type, error: '' }))
      try {
        const result = await api('matrix/run', { type, documentId: docId, revision, model: modelId.trim() || 'auto' })
        setMatrix(state => ({ ...state, busy: false, type, result,
          draft: result.ok ? result : (result.previousDraft || state.draft),
          error: result.ok ? '' : (result.error || '运行失败') }))
        if (result.ok === false) return null
        return '已生成候选结果（未自动覆盖原件）：' + type
      } catch (failure) {
        setMatrix(state => ({ ...state, busy: false, error: failure.message || String(failure) }))
        return null
      }
    })
    const confirmMatrix = (index) => run(async () => {
      const type = (matrix.result && matrix.result.type) || matrix.type
      const result = await api('matrix/confirm', { type, documentId: docId, expectedRevision: revision, ...(index !== undefined ? { index } : {}) })
      if (result.ok === false) throw new Error(result.error || '确认失败')
      await refreshSections()
      return '已确认应用：' + (result.action || 'applied') + ' · 新版本 r' + result.revision
    })
    const turns = (thread && thread.turns) || []
    const changes = (thread && thread.changes) || []
    const matrixResult = matrix.result && matrix.result.ok ? matrix.result.result : (matrix.draft && matrix.draft.result)
    const locators = (matrix.result && matrix.result.locators) || (matrix.draft && matrix.draft.locators) || []
    return h('section', { className: 'jd-stage', 'data-doc-ai-panel': true, 'aria-label': '文书 AI 会话与动作' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '文书 AI 会话与动作'),
        h('p', { className: 'jd-muted' }, '每份文书独立持久对话（切换/重启保留问答、可见推理摘要、修订理由与人工决议）；原文只作本轮待分析材料，无工具/搜索/记忆。')),
      !current && h('p', { className: 'jd-muted' }, '先打开文书。'),
      current && h('div', null,
        h('p', { className: 'jd-muted', 'data-doc-chat-status': status }, '会话状态：' + status + ' · 绑定版本 r' + (thread && thread.boundRevision != null ? thread.boundRevision : revision)),
        runProjection && h('p', { className: 'jd-muted', 'data-doc-chat-run-state': runProjection.status },
          '运行流投影：' + runProjection.status + ' · 下一游标 from=' + (runProjection.nextFromSeq || 1) + (runProjection.terminal ? ' · 终态 ' + runProjection.terminal.status : '')),
        h('div', { className: 'jd-actions' },
          h('input', { type: 'text', value: modelId, placeholder: '模型 ID（可选）', 'aria-label': '文书对话模型', onChange: event => setModelId(event.target.value), style: { width: 180 } }),
          h('button', { type: 'button', disabled: busy, onClick: () => run(() => refreshThread(false)) }, '刷新对话'),
          h('button', { type: 'button', disabled: busy, 'data-doc-chat-clear': true, onClick: clear }, '清空本文书对话')),
        h('div', { className: 'jd-actions' },
          h('button', { type: 'button', disabled: busy || !current || !selectionLive || !selectionLive.text, 'data-doc-send-sidebar': true, onClick: sendToSidebar }, '送当前侧栏'),
          attachedFreeze && h('span', { className: 'jd-muted', 'data-doc-freeze-attached': String(attachedFreeze.revision) + ':' + attachedFreeze.start + '-' + attachedFreeze.end }, '已附选区 r' + attachedFreeze.revision + ' · ' + attachedFreeze.start + '–' + attachedFreeze.end + '（单次）'),
          attachedFreeze && h('button', { type: 'button', disabled: busy, 'data-doc-freeze-discard': true, onClick: discardAttached }, '撤销附送'),
          h('label', null, h('input', { type: 'checkbox', checked: sideMode === 'edit', 'data-doc-side-mode': true, onChange: event => setSideMode(event.target.checked ? 'edit' : 'read_only') }), ' 定点改稿（仅当前文书 docx_read/docx_edit）')),
        h('textarea', { rows: 2, value: question, 'aria-label': '向本文书提问', 'data-doc-chat-question': true, placeholder: '就这份文书提问（不会自动修改正文）', style: { width: '100%', font: 'inherit' }, onChange: event => setQuestion(event.target.value) }),
        h('div', { className: 'jd-actions' },
          h('button', { type: 'button', disabled: busy || !question.trim(), 'data-doc-chat-ask': true, onClick: ask }, '提问'),
          activeTurnId && h('button', { type: 'button', disabled: busy, 'data-doc-chat-cancel': true, onClick: cancel }, '取消进行中回合')),
        notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
        error && h('p', { className: 'jd-error', role: 'alert' }, error),
        h('div', { 'data-doc-chat-turns': true },
          !turns.length && h('p', { className: 'jd-muted' }, '尚无本文书对话（普通 web 聊天不混列）。'),
          turns.map(turn => h('article', { className: 'jd-change', key: turn.id, 'data-doc-chat-turn': turn.id, 'data-turn-status': turn.status },
            h('div', { className: 'jd-change-meta' }, h('strong', null, '回合 ' + turn.id), h('span', null, turn.status + (turn.document && turn.document.revision ? ' · 快照 r' + turn.document.revision : ''))),
            (turn.items || []).map(item => item.kind === 'assistant_text'
              // P13-W52（K0505）：回答区入口——把一段回答存为案件办案笔记（必须明确选案，带文书来源行）。
              ? h('div', { key: item.id, 'data-chat-item-kind': item.kind, className: 'jd-actions' },
                  h('p', { style: { flex: '1 1 auto', margin: '3px 0' } }, '答：' + (item.text || item.message || item.displayText || '')),
                  h('button', { type: 'button', disabled: busy || !current, 'data-save-case-note': turn.id, onClick: () => setNoteDraft({ text: String(item.text || item.message || item.displayText || '') }) }, '存为案件备注'))
              : h('p', { key: item.id, 'data-chat-item-kind': item.kind, className: item.kind === 'assistant_reasoning' ? 'jd-muted' : '' },
                  ({ user_message: '问：', assistant_text: '答：', assistant_reasoning: '推理摘要（可见）：', error: '错误：' }[item.kind] || item.kind + '：') + (item.text || item.message || item.displayText || '')))))),
        noteDraft && h(CaseNoteDialog, { documentId: docId, revision, text: noteDraft.text, onClose: () => setNoteDraft(null) }),
        h('div', { 'data-doc-chat-changes': true },
          h('h2', null, '修订理由与人工决议 ', h('span', null, changes.length)),
          !changes.length && h('p', { className: 'jd-muted' }, '尚无修订记录。'),
          changes.slice(-10).map(row => h('p', { className: 'jd-muted', key: row.id, 'data-change-status': row.status },
            'r' + row.revision + ' · ' + row.author + ' · ' + row.status + ' · ' + (row.reason || (row.before || '') + ' → ' + (row.after || '')) + (row.turnId ? ' · turn ' + row.turnId : '')))),
        h('div', { 'data-doc-sections': true },
          h('h2', null, '文书分段投影 ', h('span', null, sections.length)),
          !sections.length && h('p', { className: 'jd-muted' }, '尚无分段投影（原件仍是 canonical，不转 Markdown 主稿）。'),
          sections.map(section => h('div', { className: 'jd-actions', key: section.seq, 'data-doc-section': section.seq },
            h('button', { type: 'button', disabled: busy, 'data-section-locate': section.seq, onClick: () => onLocateSection && onLocateSection(section) }, '#' + (section.seq + 1) + ' ' + section.title + '（r' + section.baseRevision + '）'),
            h('button', { type: 'button', disabled: busy, 'data-section-ask': section.seq, onClick: () => setQuestion('针对分段「' + section.title + '」（r' + section.baseRevision + '）：' + String(section.text || '').slice(0, 800) + ' 请就这一段回答：') }, '就此段提问')))),
        h('div', { 'data-matrix-panel': true },
          h('h2', null, '文档 AI 三类动作（提取/建议/润色）'),
          h('p', { className: 'jd-muted' }, '结果先为候选/草稿：提取只读；建议按原文精确锚定（重复显示歧义不猜）；润色不自动覆盖，确认后才写现版本（expected_revision CAS）。'),
          h('div', { className: 'jd-actions' },
            ['extraction', 'suggestion', 'refinement'].map(type => h('button', { key: type, type: 'button', disabled: busy || !current, 'data-matrix-run': type, onClick: () => runMatrix(type) },
              ({ extraction: '提取要素', suggestion: '修改建议', refinement: '润色草稿' })[type]))),
          matrix.error && h('p', { className: 'jd-error', role: 'alert', 'data-matrix-error': true }, matrix.error + '（保留上次有效稿）'),
          matrixResult && h('pre', { 'data-matrix-result': matrix.type, style: { whiteSpace: 'pre-wrap', maxHeight: 240, overflow: 'auto' } }, JSON.stringify(matrixResult, null, 2)),
          locators.length > 0 && h('div', { 'data-matrix-locators': true }, locators.map(row => h('p', { key: row.index, className: 'jd-muted', 'data-matrix-locator-status': row.status },
            '建议 ' + (row.index + 1) + '：' + row.status + (row.status === 'ambiguous' ? '（' + row.occurrences + ' 处重复，不猜位置）' : '') + ' · 源 r' + row.sourceRevision))),
          matrixResult && (matrix.type === 'refinement' || matrix.type === 'suggestion') && h('div', { className: 'jd-actions' },
            matrix.type === 'refinement'
              ? h('button', { type: 'button', disabled: busy, 'data-matrix-confirm': true, onClick: () => confirmMatrix() }, '确认应用润色草稿（升版，不自动覆盖）')
              : locators.map(row => row.status === 'located' && h('button', { key: row.index, type: 'button', disabled: busy, 'data-matrix-confirm': row.index, onClick: () => confirmMatrix(row.index) }, '确认应用建议 ' + (row.index + 1) + '（docx_edit 原生修订）')))),
        onAskAgent && !thread && h('p', { className: 'jd-muted' }, '侧会话接入就绪：可经现 onAskAgent 通道继续操作。')))
  }

  // ── P02-W08 三区块：交付签发（预览/确认/五态/包内清单与准备·复核·确认人回看）、
  // 文档摘要（候选/采纳/历史恢复）、工作报告（选时段/排序/产物）。每块自管状态，
  // 只增不改既有面板；草稿可下载预览且未确认不冒名正式。 ──
  function renderDeliveriesPanel({ api }) {
    const [setId, setSetId] = useState('')
    const [template, setTemplate] = useState('')
    const [list, setList] = useState(null)
    const [detail, setDetail] = useState(null)
    const [packageInfo, setPackageInfo] = useState(null)
    const [downloads, setDownloads] = useState(null)
    const [note, setNote] = useState('')
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [busy, setBusy] = useState(false)
    const run = fn => { setBusy(true); setError(''); setNotice(''); Promise.resolve().then(fn).catch(e => setError(String(e.message || e))).finally(() => setBusy(false)) }
    const refresh = id => run(async () => {
      const got = await api('deliveries/list?setId=' + encodeURIComponent(setId))
      setList(got.deliveries || [])
      if (got.deliverable) setNotice('当前可正式出件：v' + got.deliverable.version + '（已批准且来源未变化）')
      const target = id || got.deliverable?.deliveryId
      if (target) setDetail(await api('deliveries/get?id=' + encodeURIComponent(target)).then(r => r.delivery))
    })
    const act = (id, action) => run(async () => {
      const currentRow = detail || await api('deliveries/get?id=' + encodeURIComponent(id)).then(r => r.delivery)
      const result = await api('deliveries/act', { id, action, expectedRowVersion: currentRow.rowVersion, note })
      setDetail(result.delivery)
      setNotice(action + ' 完成：' + result.delivery.status + '（rowVersion=' + result.delivery.rowVersion + '）')
    })
    const exportPackage = mode => run(async () => {
      if (!detail) throw new Error('先选择交付')
      const result = await api(mode === 'preview' ? 'deliveries/preview' : 'deliveries/finalize', { id: detail.id, template })
      setPackageInfo(result)
      setNotice((mode === 'preview' ? '预览包（finalized=false，未确认不冒名正式）' : '正式包（finalized=true，已批准冻结字节）') + '：' + result.filename)
    })
    return h('section', { className: 'jd-stage', 'aria-label': '交付签发' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '交付签发', h('span', null, '草稿→待复核→已退回/批准/作废')),
        h('div', { className: 'jd-actions' },
          h('button', { type: 'button', disabled: busy || !setId.trim(), onClick: () => refresh() }, '刷新集合'),
          h('button', { type: 'button', disabled: busy || !setId.trim(), onClick: () => run(async () => {
            const created = await api('deliveries/create', { setId: setId.trim(), template: template.trim() })
            setDetail(created.delivery); setList(null)
            setNotice('已新建草稿 ' + created.delivery.title)
          }) }, '新建交付草稿'))),
      h('div', { className: 'jd-cr-row' },
        h('input', { type: 'text', value: setId, placeholder: '交付集合（deliverable_batch）', 'aria-label': '交付集合', onChange: e => setSetId(e.target.value) }),
        h('input', { type: 'text', value: template, placeholder: '出件模板（批准后不可临时换）', 'aria-label': '出件模板', onChange: e => setTemplate(e.target.value) }),
        h('input', { type: 'text', value: note, placeholder: '退回原因/备注', 'aria-label': '退回原因', onChange: e => setNote(e.target.value) })),
      error && h('p', { className: 'jd-error', role: 'alert' }, error),
      notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
      list && list.map(row => h('div', { className: 'jd-cr-row', key: row.id },
        h('button', { type: 'button', disabled: busy, onClick: () => refresh(row.id) }, row.title + ' · v' + row.version),
        h('span', { className: 'jd-muted' }, row.status + (row.stale ? ' · 批准依据已过时' : '') + (row.supersededBy ? ' · 已被后续版本替代' : '')))),
      detail && h('div', { className: 'jd-change' },
        h('div', { className: 'jd-change-meta' }, h('strong', null, detail.title + '（v' + detail.version + '）'),
          h('span', null, detail.status + ' · rowVersion=' + detail.rowVersion + (detail.stale ? ' · 文书已改动，旧确认不自动沿用' : ''))),
        h('p', { className: 'jd-muted' }, '准备：' + (detail.preparedBy || '—') + ' · 复核：' + (detail.reviewedBy || '—') + ' · 确认：' + (detail.approvedBy || '—')
          + (detail.returnReason ? ' · 退回原因：' + detail.returnReason : '')),
        h('p', { className: 'jd-muted' }, '冻结版本：' + (detail.frozenVersionId || '—') + ' · 正文摘要 ' + String(detail.contentHash || '—').slice(0, 16)),
        h('div', { className: 'jd-actions' },
          h('button', { type: 'button', disabled: busy, onClick: () => act(detail.id, 'submit') }, '提交复核'),
          h('button', { type: 'button', disabled: busy, onClick: () => act(detail.id, 'return') }, '退回（须填原因）'),
          h('button', { type: 'button', disabled: busy, onClick: () => act(detail.id, 'approve') }, '批准'),
          h('button', { type: 'button', disabled: busy, onClick: () => act(detail.id, 'void') }, '作废'),
          h('button', { type: 'button', disabled: busy, onClick: () => exportPackage('preview') }, '下载预览包'),
          h('button', { type: 'button', disabled: busy, onClick: () => exportPackage('final') }, '正式签发出件'),
          h('button', { type: 'button', disabled: busy, onClick: () => run(async () => setDownloads(await api('deliveries/downloads?id=' + encodeURIComponent(detail.id)).then(r => r.downloads))) }, '下载历史')),
        packageInfo && h('p', { className: 'jd-muted' }, '包 ' + packageInfo.filename + ' · finalized=' + packageInfo.finalized + ' · sha256 ' + String(packageInfo.sha256).slice(0, 16)),
        downloads && h('div', null, downloads.map(row => h('p', { className: 'jd-muted', key: row.id },
          row.filename + ' · ' + (row.finalized ? '正式' : '预览') + (row.superseded ? ' · 已被新批准版替代（仍可下载）' : '')))),
        h('details', null, h('summary', null, '流转事件（' + (detail.events || []).length + '）'),
          (detail.events || []).map((event, i) => h('p', { className: 'jd-muted', key: i },
            event.created_at + ' · ' + event.action + ' · ' + (event.actor || '—') + '：' + event.from + '→' + event.to + (event.note ? '（' + event.note + '）' : ''))))))
  }

  // P03-W52：成套审查交付面板——选 revision 与成套集合（红线/清洁/意见书）→逐项
  // applied/comment-only/not-found/skipped 侧卡→「冻结并校验」→冻结后显示 stale/
  // 可批准状态→「打包下载」；冻结前改任一输入即时显示 stale 徽标（collect 的
  // sourceHash 与已冻结交付不一致即标）。走 /deliveries/review/* 五路由。
  function deliveryPane({ api, current }) {
    const [revision, setRevision] = useState('')
    const [itemsText, setItemsText] = useState('')
    const [sets, setSets] = useState({ redline: true, clean: true, opinion: true })
    const [preview, setPreview] = useState(null)
    const [delivery, setDelivery] = useState(null)
    const [list, setList] = useState([])
    const [packageInfo, setPackageInfo] = useState(null)
    const [staleBadge, setStaleBadge] = useState(false)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const run = fn => { setBusy(true); setError(''); setNotice(''); Promise.resolve().then(fn).catch(e => setError(String(e.message || e))).finally(() => setBusy(false)) }
    const parseItems = () => {
      const text = itemsText.trim()
      if (!text) throw new Error('请填入所选审查条目（JSON 数组：find/quote、replace、action、occurrence、reason、risk）')
      const parsed = JSON.parse(text)
      if (!Array.isArray(parsed) || !parsed.length) throw new Error('所选条目须为非空 JSON 数组')
      return parsed
    }
    const selectedSets = () => Object.entries(sets).filter(([, on]) => on).map(([kind]) => kind)
    const withSelection = () => ({
      documentId: current.id,
      revision: revision === '' ? undefined : Number(revision),
      items: parseItems(),
      sets: selectedSets(),
    })
    const collect = () => run(async () => {
      const got = await api('deliveries/review/collect', withSelection())
      setPreview(got)
      setPackageInfo(null)
      // 冻结前改任一输入即时显示 stale 徽标：现行来源摘要 ≠ 已冻结交付的 sourceHash。
      setStaleBadge(Boolean(delivery && delivery.status !== 'draft' && got.sourceHash !== delivery.sourceHash))
    })
    const freeze = () => run(async () => {
      const result = await api('deliveries/review/freeze', withSelection())
      setDelivery(result.delivery)
      setStaleBadge(false)
      setPackageInfo(null)
      setNotice('已冻结：' + result.delivery.status + '（sourceRevision r' + result.delivery.sourceRevision + '），先校验字节再批准')
    })
    const verifyOrApprove = action => run(async () => {
      if (!delivery) throw new Error('先冻结成套交付')
      const result = await api('deliveries/review/verify', { id: delivery.id, action, items: parseItems(), sets: selectedSets() })
      setDelivery(result.delivery)
      if (result.delivery.stale) setNotice('已标陈旧：' + (result.delivery.staleReason || '所选输入已变化'))
      else setNotice(action === 'approve' ? '已批准（绑定冻结字节，可出正式包）' : '逐文件字节校验通过，可批准')
    })
    const pack = mode => run(async () => {
      if (!delivery) throw new Error('先冻结成套交付')
      const result = await api('deliveries/review/package', { id: delivery.id, mode })
      setPackageInfo(result)
      setNotice((mode === 'final' ? '正式包' : '复核预览包') + '：' + result.filename + '（包内逐文件 bytes 与冻结记录复核一致）')
    })
    const refreshList = () => run(async () => {
      const got = await api('deliveries/review/list?documentId=' + encodeURIComponent(current.id))
      setList(got.deliveries || [])
      const currentRow = (got.deliveries || []).find(row => row.id === delivery?.id)
      if (currentRow) setDelivery(currentRow)
    })
    const statusBadge = row => row.status + (row.stale ? ' · stale' : '') + (row.status === 'approved' ? ' · 可出正式包' : '')
    const itemCard = (row, index) => h('div', { className: 'jd-change', key: (row.id || 'item') + '-' + index },
      h('div', { className: 'jd-change-meta' }, h('strong', null, row.clause || row.find),
        h('span', null, row.status + (row.range ? ' · 第' + ((row.paraIndex ?? 0) + 1) + '段 @' + row.range.join('-') : ''))),
      row.replace !== undefined && row.replace !== '' && h('p', null, '→ ' + row.replace),
      row.reason && h('small', null, row.reason))
    return h('section', { className: 'jd-stage', 'data-review-delivery': '1', 'aria-label': '成套审查交付' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '成套审查交付', h('span', null, '红线/清洁/意见书 · 冻结→校验→批准→打包')),
        staleBadge && h('span', { className: 'jd-error', role: 'alert' }, 'stale：输入已变化，旧冻结不可批准，请重新冻结')),
      h('div', { className: 'jd-cr-row' },
        h('input', { type: 'text', value: revision, placeholder: '版本（空=当前）', 'aria-label': '成套导出版本', onChange: e => setRevision(e.target.value) }),
        ['redline', 'clean', 'opinion'].map(kind => h('label', { key: kind },
          h('input', { type: 'checkbox', checked: sets[kind], disabled: busy, onChange: e => setSets(state => ({ ...state, [kind]: e.target.checked })) }),
          kind === 'redline' ? '红线批注版' : kind === 'clean' ? '清洁版' : '意见书')),
        h('button', { type: 'button', disabled: busy || !current, onClick: () => refreshList() }, '刷新清单')),
      h('textarea', { value: itemsText, rows: 4, 'aria-label': '所选审查条目', style: { width: '100%', fontFamily: 'monospace', fontSize: 12 },
        placeholder: '[{"find":"逐字原文","replace":"建议措辞","action":"apply","occurrence":2,"reason":"依据/后果","risk":"high"}]',
        onChange: e => setItemsText(e.target.value) }),
      h('div', { className: 'jd-actions' },
        h('button', { type: 'button', disabled: busy || !current, onClick: collect }, '逐项预检'),
        h('button', { type: 'button', disabled: busy || !current, onClick: freeze }, busy ? '导出冻结中…' : '冻结并校验'),
        h('button', { type: 'button', disabled: busy || !delivery, onClick: () => verifyOrApprove('verify') }, '字节校验'),
        h('button', { type: 'button', disabled: busy || !delivery, onClick: () => verifyOrApprove('approve') }, '批准（绑定字节）'),
        h('button', { type: 'button', disabled: busy || !delivery || delivery.status === 'draft', onClick: () => pack('preview') }, '复核预览包'),
        h('button', { type: 'button', disabled: busy || !delivery || delivery.status !== 'approved', onClick: () => pack('final') }, '打包下载（正式）')),
      error && h('p', { className: 'jd-error', role: 'alert' }, error),
      notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
      preview && h('div', null,
        h('p', { className: 'jd-muted' }, '预检 r' + preview.sourceRevision + ' · ' + preview.counts.applicable + '/' + preview.counts.total + ' 可落痕（未落稿项绝不写已改）'),
        preview.items.map(itemCard)),
      delivery && h('div', { className: 'jd-change' },
        h('div', { className: 'jd-change-meta' }, h('strong', null, '交付 ' + String(delivery.id).slice(0, 22) + '…'), h('span', null, statusBadge(delivery))),
        h('p', { className: 'jd-muted' }, '冻结 ' + (delivery.frozenAt || '—') + ' · sourceHash ' + String(delivery.sourceHash).slice(0, 16)
          + (delivery.stripped && delivery.stripped.length ? ' · 已剥离内部部件 ' + delivery.stripped.length + ' 个' : '')),
        (delivery.items || []).map(itemCard),
        (delivery.files || []).map(row => h('p', { className: 'jd-muted', key: row.filename },
          row.filename + ' · ' + row.size + 'B · sha256 ' + String(row.sha256).slice(0, 12)))),
      packageInfo && h('p', { className: 'jd-muted' }, '包 ' + packageInfo.filename + ' · finalized=' + packageInfo.finalized
        + ' · sha256 ' + String(packageInfo.sha256).slice(0, 16) + (packageInfo.stale ? ' · 批准后材料已变化（包仍为批准时冻结字节）' : '')),
      list.length > 0 && h('details', null, h('summary', null, '历史交付（' + list.length + '）'),
        list.map(row => h('p', { className: 'jd-muted', key: row.id }, String(row.id).slice(0, 24) + '… · r' + row.sourceRevision + ' · ' + statusBadge(row)))))
  }

  function renderSummaryPanel({ api, current }) {
    const [draft, setDraft] = useState('')
    const [context, setContext] = useState('')
    const [data, setData] = useState(null)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [busy, setBusy] = useState(false)
    const run = fn => { setBusy(true); setError(''); setNotice(''); Promise.resolve().then(fn).catch(e => setError(String(e.message || e))).finally(() => setBusy(false)) }
    const refresh = () => run(async () => {
      if (!current) throw new Error('先打开文书')
      setData(await api('documents/summaries?documentId=' + encodeURIComponent(current.id)))
    })
    const act = (path, body) => run(async () => {
      const latestRev = data?.latest?.revision ?? 0
      const result = await api('documents/summaries/' + path, { ...body, expectedSummaryRevision: latestRev })
      setData(result)
      setNotice(path === 'save' && result.unchanged ? '内容无变化，未升版' : '完成：摘要 r' + result.summary.revision + '（' + result.summary.origin + '）'
        + (result.stale ? ' · 该摘要基于旧版原件，显示为「摘要过时」' : ''))
    })
    useEffect(() => { if (current) refresh() }, [current?.id])
    const summaries = data?.summaries ?? []
    return h('section', { className: 'jd-stage', 'aria-label': '文档摘要' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '文档摘要', h('span', null, '候选 / 采纳 / 历史恢复')),
        h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy || !current, onClick: refresh }, '刷新'))),
      !current && h('p', { className: 'jd-muted' }, '先打开一份文书。'),
      error && h('p', { className: 'jd-error', role: 'alert' }, error),
      notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
      current && h('div', null,
        h('div', { className: 'jd-cr-row' },
          h('textarea', { value: draft, rows: 3, placeholder: 'AI 候选摘要（引用原件页段；无法支撑的法律推断标待核；不替代原件或事实）', 'aria-label': '候选摘要', style: { flex: 1, minWidth: 260 }, onChange: e => setDraft(e.target.value) })),
        h('div', { className: 'jd-cr-row' },
          h('input', { type: 'text', value: context, placeholder: '来源页段/引用锚', 'aria-label': '摘要来源页段', onChange: e => setContext(e.target.value) }),
          h('button', { type: 'button', disabled: busy, onClick: () => act('save', { documentId: current.id, content: draft, context, author: '律师草拟' }) }, '存候选')),
        data?.stale && h('p', { className: 'jd-error' }, '最新摘要基于旧版原件（摘要过时）——原文已换版，请重读后更新。'),
        summaries.length > 0 && h('p', { className: 'jd-muted' }, '最新：r' + data.latest.revision + '（' + data.latest.origin + ' · 原件 r' + data.latest.sourceRevision + '）'),
        summaries.map(row => h('article', { className: 'jd-change', key: row.id },
          h('div', { className: 'jd-change-meta' }, h('strong', null, 'r' + row.revision + ' · ' + row.origin), h('span', null, '基于原件 r' + row.sourceRevision + ' · ' + (row.author || '—'))),
          h('p', null, String(row.content).slice(0, 300)),
          h('div', { className: 'jd-actions' },
            h('button', { type: 'button', disabled: busy, onClick: () => act('adopt', { documentId: current.id, summaryId: row.id }) }, '采纳此候选'),
            h('button', { type: 'button', disabled: busy, onClick: () => act('restore', { documentId: current.id, summaryId: row.id }) }, '恢复此版本'))))))
  }

  function renderWorkReportPanel({ api }) {
    const [caseId, setCaseId] = useState('')
    const [from, setFrom] = useState('')
    const [until, setUntil] = useState('')
    const [result, setResult] = useState(null)
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const run = () => { setBusy(true); setError(''); Promise.resolve().then(async () => {
      if (!caseId.trim() || !from || !until) throw new Error('填案件 ID 与起止日期')
      setResult(await api('work-reports/generate', { caseId: caseId.trim(), from, until }))
    }).catch(e => setError(String(e.message || e))).finally(() => setBusy(false)) }
    return h('section', { className: 'jd-stage', 'aria-label': '工作报告' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '工作报告', h('span', null, '选时段 · 按实际发生日期排序')),
        h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy, onClick: run }, '生成报告'))),
      h('div', { className: 'jd-cr-row' },
        h('input', { type: 'text', value: caseId, placeholder: '案件 ID', 'aria-label': '案件 ID', onChange: e => setCaseId(e.target.value) }),
        h('input', { type: 'date', value: from, 'aria-label': '起始日期', onChange: e => setFrom(e.target.value) }),
        h('input', { type: 'date', value: until, 'aria-label': '截止日期', onChange: e => setUntil(e.target.value) })),
      error && h('p', { className: 'jd-error', role: 'alert' }, error),
      result && h('div', { className: 'jd-change' },
        h('div', { className: 'jd-change-meta' }, h('strong', null, '选中 ' + result.report.selected + ' / 时段内 ' + result.report.total + ' 条'),
          h('span', null, '人工修改 ' + result.report.overrideCount + ' 条' + (result.docx?.status === 'ok' ? ' · DOCX 已登记（' + result.documentId + '）' : ' · ' + (result.docx?.error || '')))),
        h('pre', { style: { whiteSpace: 'pre-wrap', fontSize: 12 } }, result.markdown.slice(0, 2000))))
  }

  // ── P04-W12（A0648/A0640/A0641/A0644/A0964）：取证校对 / 质量审查 / 对抗评估 /
  //    表格定位四组件。报告一律是独立附件（POST /review-reports 存档，固定源
  //    revision），律师逐条人工采纳才走 docx_comments/docx_edit tracked 面；未采纳
  //    不改正文；对抗报告完成前后显示 DOCX bytes(sha256)/revision 核对值，变化即示
  //    异常。表格唯一行定位走 docs/upstream/docHeuristics DP（唯一行才选中；失败显示
  //    not_found/ambiguous/limit 准确原因，不返回首命中伪范围）。──
  const P04W12_CATEGORIES = ['Definitions', 'Cross-References', 'Internal Consistency', 'Parties and Entity Names', 'Numbers, Dates, and Calculations', 'Grammar and Typos', 'Numbering', 'Formatting']
  const P04W12_SEVERITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3 }

  async function p04w12Sha256Hex(bytes) {
    if (!(globalThis.crypto && globalThis.crypto.subtle)) throw new Error('当前环境无 WebCrypto，无法计算 bytes 核对值')
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))
    return Array.from(new Uint8Array(digest)).map(byte => byte.toString(16).padStart(2, '0')).join('')
  }

  // 表格定位控制：唯一行才滚动/选中（firstQuote 交回 DocsPage 的现 findRanges 面）；
  // 失败显示准确原因（not_found / ambiguous / limit），绝不首命中伪定位。
  function TableLocateControl({ quote, row, locateText }) {
    const [state, setState] = useState(null)
    const locate = () => {
      try {
        if (row && Array.isArray(row.tableRows) && row.tableRows.length) {
          const located = locateTableQuote({ rows: row.tableRows }, quote)
          if (located.status !== 'found') {
            setState(located.status === 'ambiguous' ? { status: 'ambiguous', reason: '引文可对应多行，不猜位置' }
              : located.status === 'limit' ? { status: 'limit', reason: '超出定位预算（格数/字数/状态上限）' }
                : { status: 'not_found', reason: '引文按列交错不可复原于任何一行' })
            return
          }
          setState({ status: 'found', reason: `唯一行：段落 ${located.row.first}–${located.row.last}` })
          if (row.firstQuote && locateText) locateText(row.firstQuote)
          return
        }
        const located = locateText ? locateText(quote) : { status: 'limit', reason: '无定位通道' }
        setState(located && located.status === 'found' ? { status: 'found', reason: '已定位并选中' } : located)
      } catch (error) {
        setState({ status: 'limit', reason: String(error.message || error) })
      }
    }
    return h('span', { className: 'jd-actions', 'data-p04w12-locate': true },
      h('button', { type: 'button', 'data-p04w12-locate-run': true, onClick: locate }, '定位'),
      state && h('small', { className: state.status === 'found' ? 'jd-muted' : 'jd-error', 'data-p04w12-locate-status': state.status },
        state.status === 'found' ? '已定位：' + (state.reason || '') :
          state.status === 'ambiguous' ? 'ambiguous：' + (state.reason || '多处命中，未唯一定位，不选首项') :
            state.status === 'limit' ? 'limit：' + (state.reason || '超出定位预算') : 'not_found：' + (state.reason || '原文未找到')))
  }

  // 取证校对面板：8 类目分 pass（五列 Severity/Category/Location/Issue/Fix），
  // 每条 Location 可调 TableLocateControl；人工点「采纳」才经 onAskAgent 走
  // docx_comments/docx_edit tracked 写入；未采纳不改正文。
  function ProofreadPanel({ current, onAskAgent, busy, act, locateText }) {
    const [pasted, setPasted] = useState('')
    const [report, setReport] = useState(null)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const load = () => act(async () => {
      let parsed
      try { parsed = JSON.parse(pasted) } catch { throw new Error('报告不是合法 JSON（粘贴取证校对运行的 findings JSON）') }
      const findings = Array.isArray(parsed) ? parsed : parsed?.findings
      if (!Array.isArray(findings) || !findings.length) throw new Error('报告 JSON 需为非空 findings 数组（或 {findings:[…]}）')
      for (const row of findings) {
        if (!row || typeof row !== 'object' || !row.category || !row.issue) throw new Error('每条发现至少需要 category 与 issue 字段')
      }
      setError(''); setNotice('')
      setReport({ findings, sourceRevision: current?.revision ?? null })
    })
    const adopt = row => act(async () => {
      if (typeof onAskAgent !== 'function') throw new Error('当前工作台尚未接入文书对话（docx_comments/docx_edit 通道未接线），未写入')
      if (!current) throw new Error('先打开文书')
      const reply = await onAskAgent({
        documentId: current.id, revision: current.revision,
        text: `docx_comments 采纳取证校对发现（${row.category} @ ${row.location || '未指明位置'}）：${row.issue}${row.fix ? ' 建议修复：' + row.fix : ''}。该条为律师人工点选采纳；请以批注/修订落到对应位置，其余未点选发现不得改动正文。`,
      })
      setNotice('已提交采纳意图（' + row.category + '）；写入仍需在修订审阅逐条接受/拒绝，未采纳条目不改正文。')
      return reply
    })
    const grouped = report ? P04W12_CATEGORIES.map(category => ({
      category,
      rows: report.findings.filter(row => row.category === category)
        .slice().sort((a, b) => (P04W12_SEVERITY_ORDER[a.severity] ?? 9) - (P04W12_SEVERITY_ORDER[b.severity] ?? 9)),
    })) : []
    const stale = report && current && report.sourceRevision != null && Number(current.revision) > Number(report.sourceRevision)
    return h('section', { className: 'jd-stage', 'data-p04w12-proofread': true, 'aria-label': '取证校对' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '取证校对（8 类目分 pass · 四档严重度）'),
        h('p', { className: 'jd-muted' }, '粘贴校对运行输出的 findings JSON；报告只是附件，人工逐条采纳才写 tracked 修订。只粘贴文本运行时报告会列明未检链接/字体/修订/元数据。')),
      h('textarea', { rows: 3, value: pasted, 'aria-label': '校对报告 JSON', 'data-p04w12-proofread-paste': true, placeholder: '{"findings":[{"severity":"critical","category":"Formatting","location":"第2段","issue":"mailto 显示 .com 实际 .com.ph","fix":"改正隐藏目标"}]}', style: { width: '100%', font: 'inherit' }, onChange: event => setPasted(event.target.value) }),
      h('div', { className: 'jd-actions' },
        h('button', { type: 'button', disabled: busy || !pasted.trim(), 'data-p04w12-proofread-load': true, onClick: load }, '载入报告'),
        current && h('small', { className: 'jd-muted' }, '当前文书 r' + current.revision)),
      error && h('p', { className: 'jd-error', role: 'alert' }, error),
      notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
      stale && h('p', { className: 'jd-error', role: 'status', 'data-p04w12-proofread-stale': true }, '报告出自 r' + report.sourceRevision + '，当前文书已是 r' + current.revision + '——已过时，请重跑取证校对。'),
      report && grouped.map(group => group.rows.length && h('div', { className: 'jd-change', key: group.category, 'data-p04w12-pass': group.category },
        h('div', { className: 'jd-change-meta' }, h('strong', null, group.category + ' · ' + group.rows.length + ' 条'),
          h('span', null, '重点：' + (group.rows.slice(0, 5).map(row => row.issue).join('；') || '无'))),
        h('table', null,
          h('thead', null, h('tr', null, ['Severity', 'Category', 'Location', 'Issue', 'Fix'].map(title => h('th', { key: title }, title)))),
          h('tbody', null, group.rows.map((row, index) => h('tr', { key: index, 'data-p04w12-finding': index },
            h('td', null, row.severity || 'low'), h('td', null, row.category), h('td', null, row.location || ''),
            h('td', null, row.issue), h('td', null, row.fix || ''),
            h('td', null,
              h(TableLocateControl, { quote: row.locationQuote || row.quote || row.issue, row, locateText }),
              h('button', { type: 'button', disabled: busy, 'data-p04w12-adopt': index, onClick: () => adopt(row) }, '采纳')))))))))
  }

  // 质量审查面板：八阶段分组 + critical/major/minor 计数 + ready 判定与逐发现确认；
  // 报告显示 sourceRevision，当前版本更高时黄条标「已过时」；仅 text 输入明确未检
  // 布局/修订/元数据，不称全质量通过。
  function QualityReviewPanel({ current, busy, act }) {
    const [pasted, setPasted] = useState('')
    const [textOnly, setTextOnly] = useState(false)
    const [result, setResult] = useState(null)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const run = () => act(async () => {
      let parsed
      try { parsed = JSON.parse(pasted) } catch { throw new Error('发现 JSON 不合法（需 [{stage,severity,location,issue,suggestion,confidence,gaps?}]）') }
      const findings = Array.isArray(parsed) ? parsed : parsed?.findings
      const stages = qualityStages(findings ?? [], { textOnly })
      const verdict = qualityVerdict(stages, current?.revision ?? null)
      setError(''); setNotice('')
      setResult({ stages, verdict, confirmed: {} })
    })
    const archive = () => act(async () => {
      if (!current) throw new Error('先打开文书')
      if (!result) throw new Error('先跑八阶段审查')
      const lines = ['# 成稿质量审查（八阶段）', '', 'verdict: ' + result.verdict.verdict, '',
        'critical/major/minor: ' + result.verdict.counts.critical + '/' + result.verdict.counts.major + '/' + result.verdict.counts.minor, '']
      for (const stage of result.stages.stages) {
        if (!stage.findings.length) continue
        lines.push('## ' + stage.label)
        for (const finding of stage.findings) {
          lines.push('- [' + finding.severity + '] ' + (finding.location || '') + ' ' + finding.issue + (finding.suggestion ? '（建议：' + finding.suggestion + '）' : '') + ' · 置信 ' + finding.confidence)
        }
      }
      const markdown = lines.join('\n')
      const saved = await api('review-reports', { documentId: current.id, revision: current.revision, kind: 'quality', markdown })
      if (!saved.ok) throw new Error(saved.error || '存档失败')
      setNotice('已存档为独立报告附件：' + saved.documentId + '（锚定 r' + saved.sourceRevision + '）。')
      return saved
    })
    const confirmFinding = key => setResult(previous => ({ ...previous, confirmed: { ...previous.confirmed, [key]: !previous.confirmed[key] } }))
    const stale = result && current && result.verdict.sourceRevision != null && Number(current.revision) > Number(result.verdict.sourceRevision)
    return h('section', { className: 'jd-stage', 'data-p04w12-quality': true, 'aria-label': '成稿质量审查' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '成稿质量审查（八阶段 · ready 判定）'),
        h('p', { className: 'jd-muted' }, '内部计算/编号/引用与外部现行法源分列证据；未核权威保 low confidence；大缺口（未决关键金额/缺签署方/旧法引用未核）不得 ready。')),
      h('textarea', { rows: 3, value: pasted, 'aria-label': '质量发现 JSON', 'data-p04w12-quality-paste': true, placeholder: '[{"stage":"internal","severity":"critical","location":"第3条","issue":"金额前后矛盾","gaps":["amount_open"]}]', style: { width: '100%', font: 'inherit' }, onChange: event => setPasted(event.target.value) }),
      h('div', { className: 'jd-actions' },
        h('label', null, h('input', { type: 'checkbox', checked: textOnly, 'data-p04w12-quality-textonly': true, onChange: event => setTextOnly(event.target.checked) }), ' 仅文本输入（未检布局/修订/元数据）'),
        h('button', { type: 'button', disabled: busy || !pasted.trim(), 'data-p04w12-quality-run': true, onClick: run }, '跑八阶段审查'),
        result && h('button', { type: 'button', disabled: busy || !current, 'data-p04w12-quality-archive': true, onClick: archive }, '存档为独立报告附件')),
      error && h('p', { className: 'jd-error', role: 'alert' }, error),
      notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
      stale && h('p', { className: 'jd-error', role: 'status', 'data-p04w12-quality-stale': true }, '报告出自 r' + result.verdict.sourceRevision + '，当前文书已是 r' + current.revision + '——已过时。'),
      result && h('div', { 'data-p04w12-quality-result': true },
        h('p', { 'data-p04w12-quality-verdict': result.verdict.verdict },
          '判定：' + result.verdict.verdict + ' · critical ' + result.verdict.counts.critical + ' / major ' + result.verdict.counts.major + ' / minor ' + result.verdict.counts.minor +
          ' · sourceRevision r' + result.verdict.sourceRevision +
          (result.verdict.hardGaps.length ? ' · 大缺口：' + result.verdict.hardGaps.join('、') : '') +
          (result.verdict.limitations.length ? ' · ' + result.verdict.limitations.join('；') : '')),
        result.stages.stages.map(stage => stage.findings.length && h('div', { key: stage.key, 'data-p04w12-stage': stage.key },
          h('strong', null, stage.label + ' · ' + stage.findings.length),
          stage.findings.map((finding, index) => h('label', { key: index, style: { display: 'block' } },
            h('input', { type: 'checkbox', checked: !!result.confirmed[stage.key + ':' + index], onChange: () => confirmFinding(stage.key + ':' + index) }),
            ' [' + finding.severity + '] ' + (finding.location || '') + ' ' + finding.issue +
            (finding.suggestion ? '（建议：' + finding.suggestion + '）' : '') + ' · 置信 ' + finding.confidence))))))
  }

  // 对抗评估面板：「法官冷读」「对方律师攻击」两个动作（经现 onAskAgent 固定
  // revision，仅给原稿文本不加律师未给背景）；报告渲染为独立附件并存档
  // POST /review-reports；完成前后 DOCX bytes(sha256)/revision 不变显示核对值；
  // 重开报告回被评版本。
  function AdversarialPanel({ current, onAskAgent, editor, busy, act, api }) {
    const [kind, setKind] = useState('')
    const [report, setReport] = useState(null)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [archived, setArchived] = useState([])
    const [audience, setAudience] = useState('怀疑法官')
    const refreshArchived = () => act(async () => {
      if (!current) throw new Error('先打开文书')
      const list = await api('review-reports?documentId=' + encodeURIComponent(current.id))
      setArchived(list.items ?? [])
    })
    const run = wanted => act(async () => {
      if (typeof onAskAgent !== 'function') throw new Error('当前工作台尚未接入文书对话（onAskAgent 通道未接线）')
      if (!current) throw new Error('先打开文书')
      setError(''); setNotice(''); setReport(null)
      const bytesBefore = await editor.current.save()
      const shaBefore = await p04w12Sha256Hex(bytesBefore)
      const revisionBefore = current.revision
      setKind(wanted); setNotice('已提交（' + (wanted === 'cold-read' ? '法官冷读' : '对方律师攻击') + ' · 固定 r' + revisionBefore + '）……完成后将核对 bytes/revision。')
      const prompt = wanted === 'cold-read'
        ? '法官冷读评估（judicial-first-impression 方法）：只给原稿文本，不引入律师未给背景。七段输出（看似何案/困惑点/强感/弱感/未证假设/初判置信/说服所需），事实空跳与已有弱论证分开；「已存在但说服不足」与「缺失未证假设」不得混写；无问题段不强凑缺陷；低中高为主观沟通评估不显示胜诉率；无必要权威只指出缺口不编法条；不预测真实法官态度。被评文书：' + current.title + '（id=' + current.id + '，固定 revision=' + revisionBefore + '，受众：' + audience + '）。'
        : '对方律师单轮六段攻击（opposing-counsel-attack 方法）：固定被评 revision=' + revisionBefore + '，攻击方立场与程序阶段按当前文书；六段（核心理论/公平重构/主攻/怀疑法官/庭审点/缺失主题）按有内容输出，保原文与材料 ID 定位；「未见证据」不得改写为事实不存在；无根据措辞标事实/法源未核 UNKNOWN；这是内部单边攻击工作稿，不当平衡评估或对外发出。被评文书：' + current.title + '（id=' + current.id + '）。'
      const reply = await onAskAgent({ documentId: current.id, revision: revisionBefore, text: prompt })
      const markdown = typeof reply === 'string' ? reply
        : String(reply?.text ?? reply?.payload?.text ?? reply?.markdown ?? (reply?.payload && typeof reply.payload === 'object' ? JSON.stringify(reply.payload, null, 2) : JSON.stringify(reply, null, 2)))
      const bytesAfter = await editor.current.save()
      const shaAfter = await p04w12Sha256Hex(bytesAfter)
      const unchanged = shaBefore === shaAfter && Number(current.revision) === Number(revisionBefore)
      const archivedReport = await api('review-reports', { documentId: current.id, revision: revisionBefore, kind: wanted, markdown })
      if (!archivedReport.ok) throw new Error(archivedReport.error || '报告存档失败')
      setNotice('完成：DOCX bytes ' + (unchanged ? '未变（核对一致 ' + shaBefore.slice(0, 12) + '…）' : '已变化（异常！前 ' + shaBefore.slice(0, 8) + ' 后 ' + shaAfter.slice(0, 8) + '）') + ' · revision 保持 r' + revisionBefore + ' · 已存档 ' + archivedReport.documentId + '。')
      setReport({ kind: wanted, markdown, shaBefore, shaAfter, unchanged, revisionBefore, documentId: archivedReport.documentId, sourceRevision: archivedReport.sourceRevision })
      const list = await api('review-reports?documentId=' + encodeURIComponent(current.id))
      setArchived(list.items ?? [])
    })
    const reopen = item => act(async () => {
      const loaded = await api('documents/get?id=' + encodeURIComponent(item.id))
      const content = loaded?.document?.content ?? loaded?.content ?? ''
      if (!String(content).trim()) throw new Error('报告内容为空或读取失败')
      setReport({ kind: item.kind, markdown: String(content), shaBefore: null, shaAfter: null, unchanged: null, revisionBefore: item.sourceRevision, documentId: item.id, sourceRevision: item.sourceRevision, reopened: true })
      setNotice('已重开报告 ' + item.id + '（被评版本 r' + item.sourceRevision + '）。')
    })
    return h('section', { className: 'jd-stage', 'data-p04w12-adversarial': true, 'aria-label': '对抗评估' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '对抗评估（法官冷读 · 对方律师攻击）'),
        h('p', { className: 'jd-muted' }, '冷读只给原稿文本不加律师未给背景；攻击是内部单边工作稿，不发客户/法庭；报告为独立附件，不改被评文书任何字节。')),
      current && h('div', { className: 'jd-actions' },
        h('label', null, '受众 ', h('input', { type: 'text', value: audience, onChange: event => setAudience(event.target.value), style: { width: 120 } })),
        h('button', { type: 'button', disabled: busy, 'data-p04w12-cold-read': true, onClick: () => run('cold-read') }, '法官冷读'),
        h('button', { type: 'button', disabled: busy, 'data-p04w12-attack': true, onClick: () => run('opposing-attack') }, '对方律师攻击'),
        h('button', { type: 'button', disabled: busy || !current, 'data-p04w12-archived-refresh': true, onClick: refreshArchived }, '刷新报告列表')),
      error && h('p', { className: 'jd-error', role: 'alert' }, error),
      notice && h('p', { className: 'jd-notice', role: 'status', 'data-p04w12-adversarial-notice': true }, notice),
      report && h('div', { className: 'jd-change', 'data-p04w12-adversarial-report': report.kind },
        h('div', { className: 'jd-change-meta' }, h('strong', null, (report.kind === 'cold-read' ? '法官冷读' : '对方律师攻击') + (report.reopened ? '（重开）' : '')),
          h('span', null, '被评 r' + report.revisionBefore + (report.unchanged === null ? '' : report.unchanged ? ' · bytes 核对一致' : ' · bytes 已变化（异常）'))),
        h('pre', { style: { whiteSpace: 'pre-wrap', fontSize: 12 } }, report.markdown.slice(0, 4000))),
      archived.length > 0 && h('div', { 'data-p04w12-archived': true },
        archived.map(item => h('div', { className: 'jd-actions', key: item.id },
          h('button', { type: 'button', disabled: busy, 'data-p04w12-reopen': item.id, onClick: () => reopen(item) }, '重开 ' + (item.kind === 'cold-read' ? '冷读' : item.kind === 'opposing-attack' ? '攻击' : '质量') + '（r' + item.sourceRevision + '）')))))
  }

  // ── P01-W15：卷宗交付物区（Bates 连续编号 + 文档清单 DOCX 生成器）──
  function ZongjuanDeliverables({ caseId = '' } = {}) {
    const [batesFiles, setBatesFiles] = useState([])
    const [batesForm, setBatesForm] = useState({ prefix: '', digits: 6, start: 1, area: 'BOTTOM_RIGHT', horizontal: 15, vertical: 15, fontSize: 12 })
    const [batesBusy, setBatesBusy] = useState(false)
    const [batesError, setBatesError] = useState('')
    const [batesResult, setBatesResult] = useState(null)
    const [files, setFiles] = useState([])
    const [listBusy, setListBusy] = useState(false)
    const [listError, setListError] = useState('')
    const [workId, setWorkId] = useState('')
    const [candidates, setCandidates] = useState([])
    const [prepared, setPrepared] = useState(null)
    const [listResult, setListResult] = useState(null)
    const readFileBase64 = async file => toBase64(new Uint8Array(await file.arrayBuffer()))
    const moveBates = (index, delta) => {
      const next = batesFiles.slice()
      const target = index + delta
      if (target < 0 || target >= next.length) return
      const [entry] = next.splice(index, 1)
      next.splice(target, 0, entry)
      setBatesFiles(next); setBatesResult(null)
    }
    const batesParams = () => ({
      prefix: String(batesForm.prefix || ''), digits: Number(batesForm.digits), start: Number(batesForm.start),
      area: batesForm.area, horizontal: Number(batesForm.horizontal), vertical: Number(batesForm.vertical), fontSize: Number(batesForm.fontSize),
    })
    const runBates = async action => {
      if (!batesFiles.length) { setBatesError('先选择有序源 PDF'); return }
      setBatesBusy(true); setBatesError(''); setBatesResult(null)
      try {
        const sources = batesFiles.map(row => ({ name: row.name, contentBase64: row.contentBase64, sourceFid: row.sourceFid, revision: row.revision }))
        const value = await api('bates', { action, sources, params: batesParams() })
        setBatesResult(value)
        if (value.status !== 'ok') setBatesError((value.errors || []).map(e => e.code + '：' + e.error).join('；') || value.error || 'Bates 未全部完成')
      } catch (failure) { setBatesError(failure instanceof Error ? failure.message : String(failure)) }
      finally { setBatesBusy(false) }
    }
    const pickBatesFiles = async event => {
      const picked = Array.from(event.target.files || []); event.target.value = ''
      if (!picked.length) return
      try {
        const rows = []
        for (const file of picked) rows.push({ name: file.name, contentBase64: await readFileBase64(file) })
        setBatesFiles(previous => [...previous, ...rows]); setBatesResult(null); setBatesError('')
      } catch (failure) { setBatesError(failure instanceof Error ? failure.message : String(failure)) }
    }
    const pickListFiles = async event => {
      const picked = Array.from(event.target.files || []); event.target.value = ''
      if (!picked.length) return
      try {
        const rows = []
        for (const file of picked) {
          const raw = String(file.webkitRelativePath || file.name)
          const parts = raw.split('/')
          rows.push({ relative: parts.length > 1 ? parts.slice(1).join('/') : raw, contentBase64: await readFileBase64(file) })
        }
        setFiles(previous => [...previous, ...rows]); setPrepared(null); setCandidates([]); setWorkId(''); setListResult(null); setListError('')
      } catch (failure) { setListError(failure instanceof Error ? failure.message : String(failure)) }
    }
    const runPrepare = async () => {
      if (!files.length) { setListError('先选择材料集（目录或文件）'); return }
      setListBusy(true); setListError(''); setPrepared(null); setListResult(null)
      try {
        const value = await api('document-list/prepare', { files })
        setWorkId(value.workId || '')
        setPrepared(value)
        setCandidates((value.classificationCandidates || []).map(row => ({
          source_relative: row.source_relative, grouping_basis: row.grouping_basis, name_hint: row.name_hint || '',
          requires_image_recognition: row.requires_image_recognition === true,
          group: row.group || row.name_hint || '', document_type: row.document_type || '', content_summary: row.content_summary || '', confidence: row.confidence || '',
        })))
        if (value.status === 'error') setListError(value.error || '归组建议生成失败')
      } catch (failure) { setListError(failure instanceof Error ? failure.message : String(failure)) }
      finally { setListBusy(false) }
    }
    const updateCandidate = (index, patch) => setCandidates(rows => rows.map((row, i) => i === index ? { ...row, ...patch } : row))
    const runGenerate = async () => {
      if (!workId) { setListError('先显示归组建议'); return }
      const missing = candidates.filter(row => row.requires_image_recognition && (!row.group || !row.document_type || !row.content_summary || !row.confidence))
      if (missing.length) { setListError('需内容识别的材料须填组名、类型、摘要与置信度：' + missing.map(row => row.source_relative).join('、')); return }
      setListBusy(true); setListError(''); setListResult(null)
      try {
        const classifications = candidates.map(row => ({
          source_relative: row.source_relative, group: row.group, grouping_basis: row.grouping_basis, name_hint: row.name_hint,
          ...(row.requires_image_recognition ? { document_type: row.document_type, content_summary: row.content_summary, confidence: row.confidence } : {}),
        }))
        const value = await api('document-list/generate', { workId, classifications, caseId })
        setListResult(value)
        if (value.status !== 'ready' && value.status !== 'partial') setListError((value.errors || []).map(e => e.code + '：' + e.error).join('；') || value.error || '文档清单未完成')
        else if (value.status === 'partial') setListError('部分完成：' + (value.errors || []).map(e => e.code).join('、'))
      } catch (failure) { setListError(failure instanceof Error ? failure.message : String(failure)) }
      finally { setListBusy(false) }
    }
    const num = (key, label, min) => h('label', null, label, h('input', { type: 'number', min, value: batesForm[key], disabled: batesBusy,
      onChange: e => setBatesForm(form => ({ ...form, [key]: e.target.value })) }))
    return h('section', { className: 'jd-stage', 'aria-label': '卷宗交付物', 'data-docs-zongjuan': '1' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '卷宗交付物'),
        h('p', { className: 'jd-muted' }, 'Bates 连续编号（有序源 PDF→预览号段→逐件编号副本，原件不动）与文档清单 DOCX（多格式材料→三级归组建议→生成并登记 docs 版本）；派生成品落受控导出目录。')),
      h('h2', null, 'Bates 编号'),
      h('label', null, '有序源 PDF（可多选，用上移/下移调整顺序）',
        h('input', { type: 'file', multiple: true, accept: '.pdf', 'data-docs-bates-input': '1', disabled: batesBusy, onChange: pickBatesFiles })),
      batesFiles.length > 0 && h('ol', { 'data-docs-bates-order': '1' }, batesFiles.map((row, index) => h('li', { key: index }, row.name + '（' + Math.round(row.contentBase64.length * 3 / 4) + 'B）',
        index > 0 && h('button', { type: 'button', disabled: batesBusy, onClick: () => moveBates(index, -1) }, '上移'),
        index < batesFiles.length - 1 && h('button', { type: 'button', disabled: batesBusy, onClick: () => moveBates(index, 1) }, '下移'),
        h('button', { type: 'button', disabled: batesBusy, onClick: () => { const next = batesFiles.slice(); next.splice(index, 1); setBatesFiles(next); setBatesResult(null) } }, '移除')))),
      h('div', { className: 'jd-actions' },
        h('label', null, '前缀', h('input', { type: 'text', value: batesForm.prefix, 'data-docs-bates-prefix': '1', disabled: batesBusy, onChange: e => setBatesForm(form => ({ ...form, prefix: e.target.value })) })),
        num('digits', '位数', 1), num('start', '起始号', 0),
        h('label', null, '区域', h('select', { value: batesForm.area, 'aria-label': 'Bates 区域', disabled: batesBusy, onChange: e => setBatesForm(form => ({ ...form, area: e.target.value })) },
          h('option', { value: 'BOTTOM_RIGHT' }, '右下'), h('option', { value: 'BOTTOM_LEFT' }, '左下'), h('option', { value: 'TOP_RIGHT' }, '右上'), h('option', { value: 'TOP_LEFT' }, '左上'))),
        num('horizontal', '水平偏移', 0), num('vertical', '垂直偏移', 0), num('fontSize', '字号', 0.5)),
      h('div', { className: 'jd-actions' },
        h('button', { type: 'button', disabled: batesBusy || !batesFiles.length, 'data-docs-bates-preview': '1', onClick: () => runBates('preview') }, '预览号段'),
        h('button', { type: 'button', disabled: batesBusy || !batesFiles.length, 'data-docs-bates-generate': '1', onClick: () => runBates('generate') }, '生成 Bates PDF')),
      batesError && h('p', { role: 'alert', 'data-docs-bates-error': '1' }, batesError),
      batesResult && h('div', { 'data-docs-bates-result': '1' },
        h('p', { className: 'jd-muted' }, '状态 ' + batesResult.status + ' · 清单 ' + (batesResult.items || []).length + ' 页'),
        (batesResult.documents || []).map((doc, index) => h('p', { key: index, className: 'jd-muted' },
          (doc.sourceFid || '') + ' · ' + (doc.ok ? '成功' : '失败') + ' · ' + (doc.firstBates || '-') + '–' + (doc.lastBates || '-') + (doc.outPath ? ' · ' + doc.outPath : '') + (doc.error ? ' · ' + doc.error.message : ''))),
        (batesResult.items || []).map((item, index) => h('p', { key: 'i' + index, className: 'jd-muted', 'data-bates-item': '1' },
          item.sourceFid + ' · r' + item.revision + ' · 页 ' + item.sourcePage + ' → ' + item.bates))),
      h('h2', null, '文档清单 DOCX'),
      h('label', null, '材料集（目录选择保留子目录结构；或选择多文件）',
        h('input', { type: 'file', multiple: true, webkitdirectory: '', directory: '', 'data-docs-doclist-dir': '1', disabled: listBusy, onChange: pickListFiles })),
      h('label', null, '追加文件',
        h('input', { type: 'file', multiple: true, accept: '.pdf,.png,.jpg,.jpeg,.bmp,.webp,.tiff,.tif,.ppt,.pptx,.mp4,.mov,.avi,.mkv,.webm,.m4v', 'data-docs-doclist-files': '1', disabled: listBusy, onChange: pickListFiles })),
      files.length > 0 && h('p', { className: 'jd-muted' }, '已选 ' + files.length + ' 个材料：' + files.slice(0, 12).map(row => row.relative).join('、') + (files.length > 12 ? ' …' : ''),
        h('button', { type: 'button', disabled: listBusy, onClick: () => { setFiles([]); setPrepared(null); setCandidates([]); setWorkId(''); setListResult(null) } }, '清空')),
      h('div', { className: 'jd-actions' },
        h('button', { type: 'button', disabled: listBusy || !files.length, 'data-docs-doclist-prepare': '1', onClick: runPrepare }, '显示三级归组建议'),
        h('button', { type: 'button', disabled: listBusy || !workId, 'data-docs-doclist-generate': '1', onClick: runGenerate }, '生成文档清单 DOCX')),
      listError && h('p', { role: 'alert', 'data-docs-doclist-error': '1' }, listError),
      prepared && h('div', { 'data-docs-doclist-prepared': '1' },
        h('p', { className: 'jd-muted' }, '准备状态 ' + (prepared.status || '') + ' · 候选 ' + candidates.length + ' 项（律师可改组）'),
        (prepared.groups || []).map((group, index) => h('p', { key: index, className: 'jd-muted' }, '建议组：' + group.name + '（' + group.source_type + ' · ' + (group.images || []).length + ' 图）')),
        candidates.map((row, index) => h('div', { key: row.source_relative, 'data-doclist-candidate': '1' },
          h('span', null, row.source_relative + '（' + row.grouping_basis + '）'),
          h('label', null, '组名', h('input', { type: 'text', value: row.group, 'aria-label': '归组组名 ' + row.source_relative, onChange: e => updateCandidate(index, { group: e.target.value }) })),
          row.requires_image_recognition && h('span', null,
            h('label', null, '类型', h('input', { type: 'text', value: row.document_type, 'aria-label': '材料类型 ' + row.source_relative, onChange: e => updateCandidate(index, { document_type: e.target.value }) })),
            h('label', null, '摘要', h('input', { type: 'text', value: row.content_summary, 'aria-label': '内容摘要 ' + row.source_relative, onChange: e => updateCandidate(index, { content_summary: e.target.value }) })),
            h('label', null, '置信', h('input', { type: 'text', value: row.confidence, 'aria-label': '置信度 ' + row.source_relative, onChange: e => updateCandidate(index, { confidence: e.target.value }) })))))),
      listResult && h('div', { 'data-docs-doclist-result': '1' },
        h('p', { className: 'jd-muted' }, '状态 ' + listResult.status + (listResult.documentId ? ' · 已登记文书 ' + listResult.documentId + ' r' + listResult.revision : ' · 未登记'),
          ' · 总表 ' + (listResult.summaryPages ?? '-') + ' 页 · 总物理页 ' + (listResult.physicalPageCount ?? '-')),
        (listResult.groups || []).map((group, index) => h('p', { key: index, className: 'jd-muted', 'data-doclist-group': '1' },
          group.name + ' · 图 ' + (group.images || []).length + ' · 材料页 ' + group.materialPageStart + '–' + group.materialPageEnd + ' · 物理页 ' + group.physicalPageStart + '–' + group.physicalPageEnd)),
        (listResult.errors || []).map((row, index) => h('p', { key: 'e' + index, role: 'alert' }, (row.code || 'error') + '：' + (row.source_relative || row.source || '') + ' ' + (row.error || '')))))
  }

  // P09-W06（A0367）：标注关系面板——标注间有向/多端边、可见范围即时改、删除即生效；只存/显示标注 ID。
  function AnnotationRelationsPanel({ api, documentId, revision, annotations }) {
    const [state, setState] = useState({ items: [], counts: null, error: '', notice: '', busy: false })
    const [form, setForm] = useState({ sources: '', targets: '', label: '', visibility: 'workspace' })
    const [includePrivate, setIncludePrivate] = useState(false)
    const load = async () => {
      if (!documentId) return
      try {
        const result = await api('annotation-relations/list?documentId=' + encodeURIComponent(documentId) + '&includePrivate=' + (includePrivate ? 'true' : 'false'))
        setState((s) => ({ ...s, items: result.relations || [], counts: result.counts || null, error: '' }))
      } catch (e) { setState((s) => ({ ...s, error: e.message })) }
    }
    useEffect(() => { load() }, [documentId, revision, includePrivate])
    const run = async (action) => {
      setState((s) => ({ ...s, busy: true, error: '', notice: '' }))
      try { await action() } catch (e) { setState((s) => ({ ...s, error: e.message })) } finally { setState((s) => ({ ...s, busy: false })) }
    }
    const create = () => run(async () => {
      const sources = form.sources.split(/[,\s]+/).filter(Boolean), targets = form.targets.split(/[,\s]+/).filter(Boolean)
      await api('annotation-relations/create', { documentId, revision, sources, targets, label: form.label, visibility: form.visibility })
      setForm({ sources: '', targets: '', label: '', visibility: 'workspace' })
      setState((s) => ({ ...s, notice: '标注关系已建立' }))
      await load()
    })
    const setVisibility = (id, visibility) => run(async () => { await api('annotation-relations/visibility', { id, visibility }); setState((s) => ({ ...s, notice: '可见范围已更新为 ' + visibility })); await load() })
    const remove = (id) => run(async () => { await api('annotation-relations/delete', { id }); setState((s) => ({ ...s, notice: '标注关系已删除（原标注保留）' })); await load() })
    return h('section', { className: 'jd-stage', 'aria-label': '标注关系', 'data-annotation-relations': true },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '标注关系'), h('p', { className: 'jd-muted' }, '标注间有向关系边（多端原样保留；只存标注 ID，不复制正文）；可见范围与删除即时生效。')),
      h('div', { className: 'jd-actions' },
        h('input', { 'aria-label': '源标注 ID（逗号分隔）', placeholder: '源标注 ID（逗号分隔）', value: form.sources, onChange: (e) => setForm({ ...form, sources: e.target.value }) }),
        h('input', { 'aria-label': '目标标注 ID（逗号分隔）', placeholder: '目标标注 ID（逗号分隔）', value: form.targets, onChange: (e) => setForm({ ...form, targets: e.target.value }) }),
        h('input', { 'aria-label': '关系标签', placeholder: '关系标签（如 支持/反驳/引用）', value: form.label, onChange: (e) => setForm({ ...form, label: e.target.value }) }),
        h('select', { 'aria-label': '可见范围', value: form.visibility, onChange: (e) => setForm({ ...form, visibility: e.target.value }) },
          h('option', { value: 'workspace' }, '全部可见'), h('option', { value: 'case' }, '同案可见'), h('option', { value: 'private' }, '仅私有')),
        h('button', { type: 'button', disabled: state.busy || !documentId || !form.sources.trim() || !form.targets.trim(), onClick: create }, '建立标注关系'),
        h('label', null, h('input', { type: 'checkbox', checked: includePrivate, onChange: (e) => setIncludePrivate(e.target.checked) }), ' 显示私有关系')),
      state.error && h('p', { role: 'alert', className: 'jd-muted' }, state.error),
      state.notice && h('p', { role: 'status', className: 'jd-muted' }, state.notice),
      h('p', { className: 'jd-muted' }, '当前显示 ' + state.items.length + ' 条' + (state.counts ? '（有效 ' + state.counts.active + ' / 待修 ' + state.counts.pending + '）' : '') + (annotations && annotations.length ? ' · 本页可引用用户注 ' + annotations.length + ' 条' : '')),
      state.items.length === 0 && h('p', { className: 'jd-muted' }, '还没有标注关系。'),
      state.items.map((row) => h('article', { className: 'jd-change', key: row.id, 'data-annotation-relation': row.id },
        h('div', { className: 'jd-change-meta' }, h('strong', null, row.label || '(无标签)'), h('span', null, ' r' + row.revision + ' · ' + row.status + ' · ' + row.visibility)),
        h('p', { className: 'jd-muted' }, (row.sources || []).join(', ') + ' → ' + (row.targets || []).join(', ') + ' · 范围 ' + row.document_id + (row.status === 'pending' ? '（端点未匹配，待修）' : '')),
        h('div', { className: 'jd-actions' },
          h('select', { 'aria-label': '改可见范围 ' + row.id, value: row.visibility, onChange: (e) => setVisibility(row.id, e.target.value) },
            h('option', { value: 'workspace' }, '全部可见'), h('option', { value: 'private' }, '仅私有'), h('option', { value: 'case' }, '同案可见')),
          h('button', { type: 'button', disabled: state.busy, onClick: () => remove(row.id) }, '删除关系'))))
    )
  }

  // P10-W08（A0063/A0294/G034）：脱敏副本面板——选值列表（可多值最长优先）、模式
  // true-delete/blackbar、元数据清理开关、预览（逐部件计数）与生成副本；结果区分
  // 逐部件 removed/unsupported/partial 与具名残留；不可逆副本禁「还原」按钮置灰。
  function RedactCopyPanel({ api, current }) {
    const [form, setForm] = useState({ values: '', mode: 'true-delete', metadataScrub: true })
    const [state, setState] = useState({ busy: false, error: '', notice: '', preview: null, result: null })
    const valuesOf = () => form.values.split(/\r?\n/).map((value) => value.trim()).filter((value) => value !== '')
    const run = async (kind) => {
      if (!current) { setState((s) => ({ ...s, error: '先打开文书' })); return }
      const values = valuesOf()
      if (!values.length) { setState((s) => ({ ...s, error: '请填写选值列表（每行一个待删除敏感值）' })); return }
      setState((s) => ({ ...s, busy: true, error: '', notice: '' }))
      try {
        const action = kind === 'apply' ? 'docx/redact-apply' : 'docx/redact-preview'
        const body = { docId: current.id, revision: current.revision, values, mode: form.mode, metadataScrub: form.metadataScrub }
        if (kind === 'apply') body.expectedRevision = current.revision
        const result = await api(action, body)
        if (kind === 'apply') {
          setState((s) => ({ ...s, busy: false, result, notice: result.status === 'clean' ? '已生成独立脱敏副本（不可逆）' : '已生成脱敏副本：partial（存在未覆盖位置，未宣称全部清除）' }))
        } else {
          setState((s) => ({ ...s, busy: false, preview: result, notice: '预览已按部件统计（未写库、未改原件）' }))
        }
      } catch (failure) {
        setState((s) => ({ ...s, busy: false, error: (failure && failure.message) || String(failure) }))
      }
    }
    const shown = state.result || state.preview
    const parts = shown && shown.parts ? Object.entries(shown.parts) : []
    const categories = shown && shown.categories ? Object.entries(shown.categories) : []
    const blockers = shown && shown.blockers ? (shown.blockers.residual || []) : []
    const opaque = shown && Array.isArray(shown.opaqueParts) ? shown.opaqueParts : []
    return h('section', { className: 'jd-stage', 'aria-label': '脱敏副本', 'data-redact-copy': '1' },
      h('div', { className: 'jd-stage-head' },
        h('h2', null, '脱敏副本'),
        h('p', { className: 'jd-muted' }, '在独立派生副本上真删除指定敏感值（原件字节不改、清不干净不签发）；副本不可逆，禁还原。')),
      h('label', null, '选值列表（每行一个值）',
        h('textarea', {
          rows: 3, 'aria-label': '选值列表', 'data-redact-values': '1', value: form.values,
          placeholder: '每行一个待删除敏感值（最长优先；不截断）',
          onChange: (event) => setForm({ ...form, values: event.target.value }),
        })),
      h('div', { className: 'jd-actions' },
        h('label', null, '模式 ',
          h('select', { 'aria-label': '模式', 'data-redact-mode': '1', value: form.mode, onChange: (event) => setForm({ ...form, mode: event.target.value }) },
            h('option', { value: 'true-delete' }, 'true-delete（真删除）'),
            h('option', { value: 'blackbar' }, 'blackbar（黑条）'))),
        h('label', null, h('input', {
          type: 'checkbox', 'data-redact-metadata': '1', checked: form.metadataScrub,
          onChange: (event) => setForm({ ...form, metadataScrub: event.target.checked }),
        }), ' 元数据清理'),
        h('button', { type: 'button', 'data-redact-preview': '1', disabled: state.busy || !current || !form.values.trim(), onClick: () => run('preview') }, '预览脱敏副本'),
        h('button', { type: 'button', 'data-redact-apply': '1', disabled: state.busy || !current || !form.values.trim(), onClick: () => run('apply') }, '生成副本')),
      state.error && h('p', { role: 'alert', className: 'jd-error', 'data-redact-error': '1' }, state.error),
      state.notice && h('p', { role: 'status', className: 'jd-notice', 'data-redact-notice': '1' }, state.notice),
      shown && h('div', { 'data-redact-summary': '1' },
        h('p', { className: 'jd-muted' }, '覆盖：' + String(shown.coverage || '') + ' · 状态：' + String(shown.status || (shown.preview ? 'preview' : '')) + ' · 不可逆副本禁还原'),
        parts.length > 0 && h('ul', { 'data-redact-parts': '1' },
          parts.map(([part, count]) => h('li', { key: part, 'data-redact-part': part }, '逐部件：' + part + ' × ' + count))),
        categories.length > 0 && h('ul', { 'data-redact-categories': '1' },
          categories.map(([name, row]) => h('li', { key: name, 'data-redact-category': name + ':' + String(row && row.status) }, name + ' → ' + String(row && row.status) + (row && row.count !== undefined ? ' × ' + row.count : '')))),
        opaque.length > 0 && h('p', { className: 'jd-muted', 'data-redact-partial': '1' }, 'partial · 未覆盖位置（不可读部件，不能宣称全部清除）：' + opaque.join('、')),
        blockers.length > 0 && h('ul', { 'data-redact-residuals': '1' },
          blockers.map((row, index) => h('li', { key: 'r' + index, 'data-redact-residual-reason': row.reason }, '残留/阻断：' + row.reason + ' · ' + row.part + ' · ' + row.where))),
        state.result && h('div', { className: 'jd-actions', 'data-redact-result': '1' },
          h('a', { href: state.result.downloadUrl, download: state.result.filename || 'sanitized.docx', 'data-redact-download': '1' }, '下载脱敏副本'),
          h('button', { type: 'button', disabled: true, 'data-redact-restore-disabled': '1', title: '不可逆副本禁还原' }, '还原（不可逆副本不可还原）'))))
  }

  const button = (text, callback, props = {}) => h('button', { type: 'button', onClick: callback, ...props }, text)
  // ---- P07-W14（A0385/A0372/A0391）：token-span 标注侧车 ------------------------
  // 读写 annotations/spans 接口（同 docs DB）；坐标存页空间，屏幕像素只在渲染时按
  // scale 换算（缩放/重开同词同框）；相同短语两处各自索引（tokenIndices 不同）。
  // 链接：站内深链走现 open(documentId) 导航，外链 http/https 交壳 openExternal；
  // 悬停 title 显示真实目标。审决：接受/改位/丢弃逐注操作；409 冲突草稿保留不覆盖。
  function AnnotationSpansPanel({ api, documentId, revision, editorNative, onOpenDocument }) {
    const [parseVersion, setParseVersion] = useState('default')
    const [viewRevision, setViewRevision] = useState('')
    const [items, setItems] = useState([])
    const [scale, setScale] = useState(1)
    const [actor, setActor] = useState('律师')
    const [form, setForm] = useState({ rawText: '', pages: '1', tokens: '', linkURL: '' })
    const [repositions, setRepositions] = useState({})
    const [drafts, setDrafts] = useState({})
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const run = async action => { setBusy(true); setError(''); try { await action() } catch (e) { setError(e.message) } finally { setBusy(false) } }
    const load = async () => {
      if (!documentId) { setItems([]); return }
      const query = 'annotations/spans/list?documentId=' + encodeURIComponent(documentId)
        + '&parseVersion=' + encodeURIComponent(parseVersion)
        + (viewRevision ? '&revision=' + encodeURIComponent(viewRevision) : '')
      const result = await api(query)
      setItems(result.items || [])
      return result
    }
    useEffect(() => { run(load).catch(() => {}) }, [documentId, parseVersion, viewRevision])
    const parseTokens = text => {
      const trimmed = String(text || '').trim()
      if (!trimmed) return []
      if (trimmed.startsWith('[')) { try { const value = JSON.parse(trimmed); return Array.isArray(value) ? value : [] } catch { throw new Error('token 序号 JSON 无效') } }
      const out = []
      for (const part of trimmed.split(/[,，]/)) {
        const range = /^(\d+)(?:-(\d+))?$/.exec(part.trim())
        if (!range) throw new Error('token 序号格式无效（示例：0-3,7 或 JSON 数组）')
        const start = Number(range[1]), end = range[2] === undefined ? start : Number(range[2])
        if (end < start) throw new Error('token 序号区间起点须不大于终点')
        out.push({ page: 1, start, end })
      }
      return out
    }
    const create = () => run(async () => {
      if (!documentId) throw new Error('先打开文书')
      const result = await api('annotations/spans/create', {
        documentId, parseVersion, rawText: form.rawText,
        pages: form.pages.split(/[,，\s]+/).filter(Boolean).map(Number),
        tokenIndices: parseTokens(form.tokens),
        linkURL: form.linkURL.trim() || undefined, creator: actor,
      })
      setNotice('已保存标注 ' + result.annotation.annotationId + ' · r' + result.annotation.revision + '/' + result.annotation.parseVersion
        + (result.annotation.linkURL ? ' · 链接 ' + result.annotation.linkKind : ''))
      await load()
    })
    const openLink = row => run(async () => {
      const url = row.linkURL
      if (!url) return
      if (url.startsWith('juscite://docs/slot?')) {
        const target = new URL(url).searchParams
        const docId = target.get('documentId') || ''
        if (docId && docId !== documentId && typeof onOpenDocument === 'function') await onOpenDocument(docId)
        else setNotice('站内深链：本文书第 ' + (target.get('page') || '1') + ' 页' + (target.get('entityId') ? ' · 实体 ' + target.get('entityId') : ''))
        return
      }
      if (!/^https?:/i.test(url)) throw new Error('仅允许 http/https 外链（写入时已拒绝其余协议）')
      if (window.dsGui && typeof window.dsGui.openExternal === 'function') window.dsGui.openExternal(url)
      else window.open(url, '_blank', 'noopener')
    })
    const review = (row, decision, correction) => run(async () => {
      try {
        const result = await api('annotations/spans/review', {
          documentId, sourceId: row.parentId || row.annotationId, targetId: row.annotationId,
          expectedRevision: Number(row.revision), decision, actor,
          ...(decision === 'correct' ? correction || repositions[row.annotationId] || {} : {}),
        })
        setNotice('审决完成：' + row.annotationId + ' → ' + result.review.decision
          + (result.review.corrected ? '（改位 p' + result.review.corrected.page + ' tokens ' + JSON.stringify(result.review.corrected.tokenIndices) + '）' : '')
          + ' · 记录 r' + result.review.expectedRevision + '/' + result.review.actor)
        setDrafts(state => { const next = { ...state }; delete next[row.annotationId]; return next })
        await load()
      } catch (e) {
        // 409（旧窗口/重复审决）：不覆盖既有结果，草稿保留供修订后重提。
        setDrafts(state => ({ ...state, [row.annotationId]: { decision, ...(correction || repositions[row.annotationId] || {}) } }))
        setNotice('审决未写入：' + e.message + '（本地草稿已保留）')
      }
    })
    const boxStyle = (bound, index) => {
      const left = Number(bound?.left ?? bound?.x0 ?? 0) * scale
      const top = Number(bound?.top ?? bound?.y0 ?? 0) * scale
      const width = Number(bound?.width ?? ((bound?.x1 ?? 0) - (bound?.x0 ?? 0))) * scale
      const height = Number(bound?.height ?? ((bound?.y1 ?? 0) - (bound?.y0 ?? 0))) * scale
      return { left: left + 'pt', top: top + 'pt', width: Math.max(width, 2) + 'pt', height: Math.max(height, 2) + 'pt', position: 'relative', display: 'inline-block', background: index % 2 ? 'rgba(39,114,68,.18)' : 'rgba(27,75,154,.18)', border: '1px solid var(--ds-accent)' }
    }
    return h('section', { className: 'jd-stage', 'aria-label': '标注侧车', 'data-annotation-spans': documentId || '' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '标注侧车（token 跨页）'),
        h('p', { className: 'jd-muted' }, '坐标存页空间（页尺寸/token 序号/原文），屏幕像素只在渲染时按缩放换算；相同短语两处各自索引。审决只对当前版本生效，旧窗口冲突保留草稿。'),
        h('div', { className: 'jd-actions' },
          h('input', { type: 'text', value: parseVersion, 'aria-label': '解析版本', style: { width: 110 }, onChange: e => setParseVersion(e.target.value) }),
          h('input', { type: 'text', value: viewRevision, placeholder: '查看旧版本（只读）', 'aria-label': '标注版本', style: { width: 130 }, onChange: e => setViewRevision(e.target.value.replace(/[^0-9]/g, '')) }),
          h('label', null, '缩放 ', h('input', { type: 'number', min: 0.25, max: 4, step: 0.25, value: scale, 'aria-label': '侧车缩放', style: { width: 64 }, onChange: e => setScale(Math.max(0.25, Number(e.target.value) || 1)) })),
          button('刷新', () => run(load), { disabled: busy || !documentId }))),
      h('div', { className: 'jd-actions' },
        h('input', { type: 'text', value: form.rawText, placeholder: '标注原文（quote）', 'aria-label': '标注原文', style: { width: 220 }, onChange: e => setForm({ ...form, rawText: e.target.value }) }),
        h('input', { type: 'text', value: form.pages, placeholder: '页（1 或 1,2）', 'aria-label': '标注页', style: { width: 90 }, onChange: e => setForm({ ...form, pages: e.target.value }) }),
        h('input', { type: 'text', value: form.tokens, placeholder: 'token（0-3,7）', 'aria-label': 'token 序号', style: { width: 130 }, onChange: e => setForm({ ...form, tokens: e.target.value }) }),
        h('input', { type: 'text', value: form.linkURL, placeholder: '链接（https:// 或 doc:ID）', 'aria-label': '标注链接', style: { width: 200 }, onChange: e => setForm({ ...form, linkURL: e.target.value }) }),
        button('保存标注', () => create(), { disabled: busy || !documentId })),
      error && h('p', { role: 'alert', className: 'jd-error' }, error),
      notice && h('p', { role: 'status', className: 'jd-notice' }, notice),
      !documentId && h('p', { className: 'jd-muted' }, '打开文书后可保存与审决标注。'),
      documentId && !items.length && h('p', { className: 'jd-muted' }, '该解析版本还没有 token 标注。'),
      items.map((row, index) => h('article', { className: 'jd-change', key: row.id, 'data-annotation-span': row.annotationId },
        h('div', { className: 'jd-change-meta' }, h('strong', null, row.annotationId),
          h('span', null, 'r' + row.revision + '/' + row.parseVersion + ' · 页 [' + (row.pages || []).join(',') + '] · token ' + JSON.stringify(row.tokenIndices)
            + (row.review ? ' · 审决 ' + ({ accept: '已接受', correct: '已改位', drop: '已丢弃' })[row.review.decision] : ''))),
        h('p', null, row.rawText || '（无原文）'),
        row.linkURL && h('p', { className: 'jd-muted' },
          h('span', { title: row.linkURL }, '链接(' + (row.linkKind === 'external' ? '外链' : '站内') + ')：' + row.linkURL.slice(0, 80) + (row.linkURL.length > 80 ? '…' : '')),
          ' ', button('打开链接', () => openLink(row), { disabled: busy })),
        h('div', { style: { minHeight: (24 * scale) + 'px', background: 'var(--ds-surface-subtle)', position: 'relative', overflow: 'hidden' }, 'aria-label': '页坐标预览（渲染时换算）' },
          (row.bounds || []).map((bound, i) => h('span', { key: i, style: boxStyle(bound, i), title: JSON.stringify(bound) }))),
        h('div', { className: 'jd-actions' },
          button('接受', () => review(row, 'accept'), { disabled: busy || !!row.review }),
          button('改位', () => review(row, 'correct'), { disabled: busy || !!row.review }),
          button('丢弃', () => review(row, 'drop'), { disabled: busy || !!row.review })),
        !row.review && h('div', { className: 'jd-cr-row' },
          h('input', { type: 'number', min: 1, placeholder: '改位页', 'aria-label': '改位页 ' + row.annotationId, style: { width: 76 }, value: repositions[row.annotationId]?.page ?? '', onChange: e => setRepositions(state => ({ ...state, [row.annotationId]: { ...(state[row.annotationId] || {}), page: Number(e.target.value) || undefined } })) }),
          h('input', { type: 'text', placeholder: '改位 token（0-5）', 'aria-label': '改位 token ' + row.annotationId, style: { width: 130 }, value: repositions[row.annotationId]?.tokens ?? '', onChange: e => setRepositions(state => ({ ...state, [row.annotationId]: { ...(state[row.annotationId] || {}), tokens: e.target.value } })) })),
        drafts[row.annotationId] && h('p', { className: 'jd-muted', 'data-review-draft': row.annotationId },
          '未写入草稿：' + drafts[row.annotationId].decision + (drafts[row.annotationId].page ? ' p' + drafts[row.annotationId].page : '')))))
}


  // ---- P07-W14（A0962）：文书要素侧栏（要素-证据关联）------
  // 每要素显示值/AI 摘录/来源/确认；确认须 actor（模型摘录永不自动确认）；定位走现
  // findRanges（OnlyOffice target）；证据点击带现材料 FID/页。expectedRevision CAS。
  function DocElementsPanel({ api, documentId, current, editorNative, onNavigateApplication, caseId }) {
    const [items, setItems] = useState([])
    const [viewRevision, setViewRevision] = useState('')
    const [actor, setActor] = useState('律师')
    const [values, setValues] = useState({})
    const [binds, setBinds] = useState({})
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false)
    const run = async action => { setBusy(true); setError(''); try { await action() } catch (e) { setError(e.message) } finally { setBusy(false) } }
    const load = async () => {
      if (!documentId) { setItems([]); return }
      const result = await api('elements/list?documentId=' + encodeURIComponent(documentId) + (viewRevision ? '&revision=' + encodeURIComponent(viewRevision) : ''))
      setItems(result.items || [])
    }
    useEffect(() => { run(load).catch(() => {}) }, [documentId, viewRevision])
    const upsert = (payload, done) => run(async () => {
      const result = await api('elements/upsert', { documentId, expectedRevision: current?.revision, ...payload })
      setNotice(done(result.element))
      await load()
    })
    const locate = row => {
      const query = (values[row.id] ?? row.value ?? '').trim()
      if (!query) { setNotice('该要素没有可定位的值原文'); return }
      const located = editorNative ? findRanges(editorNative, query) : null
      setNotice(located ? '已定位要素 ' + row.id + ' 的值原文' : '当前编辑器未找到「' + query.slice(0, 30) + '」原文（新版本请先保存再定位）')
    }
    const openEvidence = (row, source) => {
      const locator = 'FID ' + (source.fid || source.evId || '(未登记)') + (source.page ? ' · 第 ' + source.page + ' 页' : '') + (source.blockId ? ' · 块 ' + source.blockId : '')
      if (typeof onNavigateApplication === 'function' && source.fid) {
        const accepted = onNavigateApplication('workspace-home', { caseId: source.caseId || caseId || '', documentId: source.fid, page: source.page || undefined },
          { id: crypto.randomUUID(), kind: 'element-evidence', payload: { elementId: row.id, fid: source.fid, page: source.page || undefined } })
        if (accepted !== false) return
      }
      setNotice('证据定位：' + locator + (source.purpose ? ' · 证明目的：' + source.purpose : ''))
    }
    return h('section', { className: 'jd-stage', 'aria-label': '文书要素', 'data-doc-elements': documentId || '' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '文书要素与证据关联'),
        h('p', { className: 'jd-muted' }, '要素值可改并绑定多条证据（一对多）；确认须填确认人——模型摘录永不自动确认；文书换版后旧要素标待复核，可按旧 revision 追溯。'),
        h('div', { className: 'jd-actions' },
          h('input', { type: 'text', value: actor, 'aria-label': '要素确认人', style: { width: 110 }, onChange: e => setActor(e.target.value) }),
          h('input', { type: 'text', value: viewRevision, placeholder: '追溯旧版本', 'aria-label': '要素版本', style: { width: 110 }, onChange: e => setViewRevision(e.target.value.replace(/[^0-9]/g, '')) }),
          button('刷新', () => run(load), { disabled: busy || !documentId }))),
      error && h('p', { role: 'alert', className: 'jd-error' }, error),
      notice && h('p', { role: 'status', className: 'jd-notice' }, notice),
      !documentId && h('p', { className: 'jd-muted' }, '打开文书后显示要素侧栏。'),
      documentId && !items.length && h('p', { className: 'jd-muted' }, '当前版本还没有登记要素。'),
      items.map(row => h('article', { className: 'jd-change', key: row.id, 'data-doc-element': row.id },
        h('div', { className: 'jd-change-meta' },
          h('strong', null, (row.elementKey || '(无键)') + ' #' + row.id),
          h('span', null, 'r' + row.revision + (row.originRevision !== row.revision ? '（原 r' + row.originRevision + '）' : '')
            + (row.needsReview ? ' · 待复核' : '') + (row.confirmed ? ' · 已确认(' + row.confirmedBy + ')' : ' · 未确认'))),
        h('p', { className: 'jd-cr-row' },
          h('input', { type: 'text', value: values[row.id] ?? row.value, 'aria-label': '要素值 ' + row.id, style: { width: 260 }, onChange: e => setValues(state => ({ ...state, [row.id]: e.target.value })) }),
          button('保存值', () => upsert({ elementId: row.id, value: values[row.id] ?? row.value }, el => '要素 ' + el.id + ' 值已保存（ID 与证据关系不变）'), { disabled: busy }),
          row.confirmed
            ? button('撤销确认', () => upsert({ elementId: row.id, confirmed: false }, () => '要素 ' + row.id + ' 已撤销确认'), { disabled: busy })
            : button('确认', () => upsert({ elementId: row.id, confirmed: true, confirmedBy: actor }, el => '要素 ' + el.id + ' 已由 ' + actor + ' 确认'), { disabled: busy }),
          button('定位原文', () => locate(row), { disabled: busy })),
        row.aiExcerpt && h('p', { className: 'jd-muted', 'data-ai-excerpt': row.id }, '模型摘录（不视为已证明）：' + row.aiExcerpt.slice(0, 120)),
        h('div', null,
          (row.sources || []).length ? row.sources.map(source => h('div', { className: 'jd-cr-row', key: source.id, 'data-element-source': source.id },
            h('span', null, '证据 ' + (source.evId || '(无ev)') + ' · ' + (source.fid ? 'FID ' + source.fid : '无FID') + (source.page ? ' · 第 ' + source.page + ' 页' : '')
              + (source.purpose ? ' · ' + source.purpose : '') + (source.confirmedBy ? ' · 已核(' + source.confirmedBy + ')' : '')),
            button('定位证据', () => openEvidence(row, source), { disabled: busy })))
            : h('p', { className: 'jd-muted' }, '尚未绑定证据。')),
        h('div', { className: 'jd-cr-row' },
          h('input', { type: 'text', placeholder: '证据 ev_ID', 'aria-label': '绑定ev ' + row.id, style: { width: 110 }, value: binds[row.id]?.evId ?? '', onChange: e => setBinds(state => ({ ...state, [row.id]: { ...(state[row.id] || {}), evId: e.target.value } })) }),
          h('input', { type: 'text', placeholder: '材料 FID', 'aria-label': '绑定FID ' + row.id, style: { width: 130 }, value: binds[row.id]?.fid ?? '', onChange: e => setBinds(state => ({ ...state, [row.id]: { ...(state[row.id] || {}), fid: e.target.value } })) }),
          h('input', { type: 'number', min: 1, placeholder: '页', 'aria-label': '绑定页 ' + row.id, style: { width: 64 }, value: binds[row.id]?.page ?? '', onChange: e => setBinds(state => ({ ...state, [row.id]: { ...(state[row.id] || {}), page: Number(e.target.value) || undefined } })) }),
          h('input', { type: 'text', placeholder: '证明目的', 'aria-label': '绑定目的 ' + row.id, style: { width: 160 }, value: binds[row.id]?.purpose ?? '', onChange: e => setBinds(state => ({ ...state, [row.id]: { ...(state[row.id] || {}), purpose: e.target.value } })) }),
          button('绑定证据', () => upsert({ elementId: row.id, sources: [binds[row.id] || {}] }, el => '要素 ' + el.id + ' 现有 ' + el.sourceCount + ' 条证据来源'), { disabled: busy }),
          row.sources?.length ? button('换版复核清零', () => upsert({ elementId: row.id }, () => '要素 ' + row.id + ' 已回当前版本（待复核清除）'), { disabled: busy }) : null))))
  }
  function DocsPage({ onAskAgent, changePreview, onPatchDecision, onNavigateApplication, selectionResult, navigationTarget, pendingIntent, ackApplicationIntent, runApplicationIntent } = {}) {
    const caseId = navigationTarget?.caseId || ''
    const caseRef = useRef(caseId)
    caseRef.current = caseId
    const [batchIds, setBatchIds] = useState([]), [zipMode, setZipMode] = useState('partial'), [batchResult, setBatchResult] = useState(null)
    const [copyCount, setCopyCount] = useState(1), [copyTitle, setCopyTitle] = useState(''), [copyResponse, setCopyResponse] = useState(null)
    const [comparisonPage, setComparisonPage] = useState(null)
    const zipRequest = useRef(null)
    const replacementInput = useRef(null)
    const [agentRequest, setAgentRequest] = useState('')
    // P03-W06（A1246）：可关闭意图建议 chips + 需确认动作（未确认绝不执行）。
    const [intentDismissed, setIntentDismissed] = useState(false)
    const [intentPending, setIntentPending] = useState(null)
    const [draftModel, setDraftModel] = useState('')
    const [generatedDraft, setGeneratedDraft] = useState(null)
    const draftScope = useRef(0)
    const [documents, setDocuments] = useState([]), [selected, setSelected] = useState(''), [current, setCurrent] = useState(null)
    React.useLayoutEffect(() => {
      draftScope.current++
      setGeneratedDraft(null)
      setAgentRequest('')
    }, [caseId, current?.id])
    const [native, setNative] = useState([]), [proposals, setProposals] = useState([]), [history, setHistory] = useState([])
    // P04-W52（A0147）：cases 分诊 verdict 徽标（changeId → 最新 final 结论）——仅展示
    // 可跳回 cases 审查页，本面无任何自动接受/拒绝。
    const [triageMarks, setTriageMarks] = useState(new Map())
    const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [dirty, setDirty] = useState(false), [mode, setMode] = useState('editing'), [externalRevision, setExternalRevision] = useState(null)
    const mount = useRef(), toolbar = useRef(), fileInput = useRef(), editor = useRef(), documentRef = useRef(), dirtyRef = useRef(false), changeSequence = useRef(0), alive = useRef(true), operation = useRef(false), savePromise = useRef(), cursor = useRef('0'), openSequence = useRef(0)
    // P01-W11：模板 stage 准入区 + LibreOffice 缺件引导状态。
    const [staged, setStaged] = useState([]), [templates, setTemplates] = useState([]), [office, setOffice] = useState(null)
    const stageInput = useRef()
    // P01-W10：OCR 管线作业区 + Docling JSON 导入动作。
    const [ocrEngines, setOcrEngines] = useState(null), [ocrJobs, setOcrJobs] = useState([]), [ocrPaths, setOcrPaths] = useState([]), [ocrMode, setOcrMode] = useState('pipeline')
    const [doclingReport, setDoclingReport] = useState(null)
    const ocrInput = useRef(), doclingInput = useRef(), runningOcr = useRef(new Set())
    // P01-W12：PDF 导出动作（普通=编辑器 x2t 原链；PDF/A-2b/tagged=服务端
    // native-export 本机 LibreOffice 真分支）+ rendition 状态与失败重试。
    const [renditions, setRenditions] = useState([]), [pdfArchive, setPdfArchive] = useState({ pdfa: false, tagged: false })
    // P01-W13：材料标注区——页面图框选保存用户注、区域图查看（来源版本/页/区域）、结构层按解析版本分组。
    const [ann, setAnn] = useState({ page: 1, pageUrl: '', pageSource: null, items: [], structural: [], region: null, drawing: null, box: null, boxPt: null })
    // P02-W54：模板副本起草（源只读）+ 按段翻译草稿（辅助）状态。
    const [copyForm, setCopyForm] = useState({ sourceId: '', count: 1, name: '' }), [copyResult, setCopyResult] = useState(null)
    const [trans, setTrans] = useState({ target: '', jurisdiction: '', segments: '', draft: null, warnings: [], notice: '' })
    // P02-W09：文书交付（快照/待签/登记/核销/已发送）+ 白话解释派生状态。
    const [deliveryForm, setDeliveryForm] = useState({ kind: 'stakeholder-summary', audience: '', channel: 'email', text: '' }), [deliveries, setDeliveries] = useState([]), [reconcileResult, setReconcileResult] = useState(null)
    const [plain, setPlain] = useState({ audience: '', explanation: '', result: null })
    // P02-W59：合规审查面板（方法/步骤三态/未核地区/成套产物 manifest）状态。
    const [compliance, setCompliance] = useState({ method: 'hiring-review', steps: {}, unverified_jurisdictions: '', manifest: null })
    // P01-W14：上下文文件区 + AI 预览摘要区 + 供应商来源详情区状态。
    const [contextForm, setContextForm] = useState({ contextId: '' }), [contexts, setContexts] = useState([])
    const [previewForm, setPreviewForm] = useState({ model: '' }), [preview, setPreview] = useState({})
    const [sourceForm, setSourceForm] = useState({ id: '', quote: '' }), [sourceResult, setSourceResult] = useState(null), [sourceVerification, setSourceVerification] = useState(null)
    const [downloadAs, setDownloadAs] = useState('')
    // P07-W14（K0504）：归入案件——目标案件留空（取消选择）不写案号；新原件走现
    // /import 带 caseId，已有文书先保存再 /documents/update 仅改 case_id（附件不动）。
    const [assignCase, setAssignCase] = useState(''), [assignCandidates, setAssignCandidates] = useState([])
    const assignInput = useRef(null), assignFileInput = useRef(null)
    // P02-W10：提案服务面板（待建议/待重核）+ HTML 净化预览（只进侧栏，不写原件）。
    const [serviceProposals, setServiceProposals] = useState([]), [htmlPreview, setHtmlPreview] = useState(null)
    // P03-W02：结构提案区（structural-list 轮询）+ 双版本比较（按次可取消 worker 预览）。
    const [structuralItems, setStructuralItems] = useState([])
    const [compare, setCompare] = useState({ running: false, otherName: '', documentTitle: '', baseRevision: null, currentRevision: null, preview: null, notice: '', limitation: '' })
    const compareInput = useRef(), compareWorker = useRef(null)
    // P03-W04：Word 修订枚举清单（G012 /docx/tracked-changes）+ 三种粒度批量审阅
    // 状态（A0038 历史水合、A0121 turnId 折叠的动作面在下方）。
    const [tracked, setTracked] = useState([]), [trackedScope, setTrackedScope] = useState('')
    const [bulk, setBulk] = useState({ grain: 'literal', literal: '', author: '', checked: {} })
    // P03-W05：按粒度批量处置（A0054/A0069）进度、作者筛选（A0069 计数徽标）与
    // 审查输入面板（A0074/A0075 precheck/lock/undo）状态；bulkRunning 为同刻双击
    // 只执行一次的重入门（同步检查+置位，首个 await 前完成）。
    const [bulkProgress, setBulkProgress] = useState(null), [authorFilter, setAuthorFilter] = useState('')
    const reviewIntentTarget = useRef(null)
    const [intentBookmarks, setIntentBookmarks] = useState([])
    const [reviewInput, setReviewInput] = useState({ find: '', context: '', suggestion: '', replace: '', precheck: null, review: null })
    // P04-W01（A0143）：合同审查旧版本只读提示条文案（null=不显示）。
    const [contractReviewStale, setContractReviewStale] = useState(null)
    // P04-W11：规则库页开关——工具栏「规则库」按钮切到 PlaybookPage（源文档仍同原件
    // 编辑器，切回即恢复；不新增页面插槽）。
    const [showPlaybooks, setShowPlaybooks] = useState(false)
    // P11-W52（A0546）：打印桩预览/收藏面板（桩由 /print/stub 从案件公开面生成；
    // 投递打印走 shell print:system——先写工作区受控文件再投递，DOCX 原件提示先导 PDF）。
    const [printStub, setPrintStub] = useState({ html: null, meta: null, busy: false, notice: '' })
    const [printFavorites, setPrintFavorites] = useState([])
    const loadPrintFavorites = async () => {
      try {
        const value = await api('print/favorites')
        setPrintFavorites(Array.isArray(value.favorites) ? value.favorites : [])
      } catch { setPrintFavorites([]) }
    }
    const generatePrintStub = async () => {
      const caseId = assignCase.trim()
      if (!caseId) { setPrintStub(current => ({ ...current, notice: '先在上方输入目标案件 ID' })); return }
      setPrintStub(current => ({ ...current, busy: true, notice: '' }))
      try {
        const value = await api('print/stub', { caseId, taskType: 'handakte' })
        setPrintStub(current => ({ ...current, html: value.html, meta: value.stub, busy: false }))
      } catch (error) {
        setPrintStub(current => ({ ...current, busy: false, notice: '打印桩生成失败：' + (error instanceof Error ? error.message : String(error)) }))
      }
    }
    const savePrintFavorite = async () => {
      if (!printStub.meta) return
      const printerName = window.prompt('输入打印机名称（系统设置里的准确名称）')
      if (!printerName || !printerName.trim()) return
      const displayLabel = window.prompt('显示名（可中文，留空=用打印机名）') ?? ''
      try {
        await api('print/favorites', { printerName: printerName.trim(), taskType: printStub.meta.taskType || 'handakte', displayLabel })
        await loadPrintFavorites()
      } catch (error) { setPrintStub(current => ({ ...current, notice: '收藏失败：' + (error instanceof Error ? error.message : String(error)) })) }
    }
    const removePrintFavorite = async (row) => {
      try {
        await api('print/favorites/delete', { printerName: row.printerName, taskType: row.taskType })
        await loadPrintFavorites()
      } catch { /* 列表刷新失败不阻断 */ }
    }
    const deliverPrintStub = async () => {
      if (!printStub.html || !printStub.meta) return
      const gui = typeof window.dsGui !== 'undefined' ? window.dsGui : null
      if (!gui?.printSystem || !gui?.writeWorkspaceFile) { setPrintStub(current => ({ ...current, notice: '当前环境不支持桌面打印投递' })); return }
      setPrintStub(current => ({ ...current, busy: true, notice: '' }))
      try {
        const written = await gui.writeWorkspaceFile({ path: '打印桩/' + (printStub.meta.fileNumber || 'stub') + '.html', content: printStub.html })
        const result = await gui.printSystem({ path: written.path })
        if (result && result.ok === false) {
          setPrintStub(current => ({ ...current, busy: false, notice: result.error === 'NO_PRINTER_AVAILABLE'
            ? '系统未检测到可用打印机（可先「导出 PDF」）'
            : '打印未完成：' + (result.message || result.error) }))
          return
        }
        setPrintStub(current => ({ ...current, busy: false, notice: '系统打印对话框已关闭（打印结果以打印机为准）' }))
      } catch (error) {
        setPrintStub(current => ({ ...current, busy: false, notice: '投递失败：' + (error instanceof Error ? error.message : String(error)) }))
      }
    }
    // P04-W12：取证校对/质量审查/对抗评估三面板开关（报告独立附件，采纳才走 tracked）。
    const [showProofread, setShowProofread] = useState(false)
    const [showQualityReview, setShowQualityReview] = useState(false)
    const [showAdversarial, setShowAdversarial] = useState(false)
    // P09-W05：PPTX 方法入口（A0945）+ 选区冻结/聊天附件（A0100）
    const [showPptxMethod, setShowPptxMethod] = useState(false)
    const [frozenSelection, setFrozenSelection] = useState(null)
    // P04-W10：立场确认（按 docId 记忆五项+锁版本）/交付三卡/意见书/六闸报告/快览
    // 五面板状态（挂 docs-writing 侧栏审查区，全程同一 OnlyOffice 主界面，不加第二编辑面）。
    const [stanceByDoc, setStanceByDoc] = useState({})
    const [deliverySet, setDeliverySet] = useState(null)
    const [reduxTable, setReduxTable] = useState(null)
    const [memoView, setMemoView] = useState(null)
    const [verifyReport, setVerifyReport] = useState(null)
    const [insightState, setInsightState] = useState(null)
    const bulkRunning = useRef(false)
    // P02-W01：模板批处理（导入数据→列映射→逐行结果）状态与文件输入。
    const [batch, setBatch] = useState({ phase: 'idle', templateId: '', encoding: 'utf-8', read: null, mapping: {}, preview: null, batchId: null, batchStatus: '', rows: [], notice: '' })
    const batchInput = useRef()
    // P03-W50：格式规范化（参考 DOCX+scope→/format/reference 入库副本）与补丁预览
    //（changePreview 走 props；无历史授权跳过）状态。
    const [refFormat, setRefFormat] = useState({ scope: 'all', name: '', result: null })
    const refFormatInput = useRef()
    // P03-W03：文档往来（发出/回稿，七信号候选与人工确认分区）+ 条款沿革 +
    // 对方 markup 逐条处置 + 修订登记提案区（register/conflicts/apply）状态。
    const [exchanges, setExchanges] = useState({ prepared: null, inspection: null, receipt: null, items: [] })
    const [exchangeForm, setExchangeForm] = useState({ requestId: '', party: '', baseRevision: '' })
    const exchangeInput = useRef()
    const [historyQuery, setHistoryQuery] = useState({ text: '', result: null, source: null })
    const [markupItems, setMarkupItems] = useState([]), [markupDecide, setMarkupDecide] = useState({})
    const [registry, setRegistry] = useState({ form: { target: '', before: '', after: '', reason: '' }, status: null })
    // P03-W13：外部编辑会话恢复区（recoveryPane）状态 + 5 秒停顿保存计时器句柄。
    const [extSessions, setExtSessions] = useState([])
    const idleSave = useRef(null)
    // P13-W157：编辑器挂载失败回退态（{code,detail,documentId}）+ 未保存字节内存备份
    // （salvage，{id,bytes}）与其 2 秒去抖快照计时器——dirty 草稿在挂载失败/重开时保留。
    const [editorFailure, setEditorFailure] = useState(null)
    const salvagedBytes = useRef(null), salvageTimer = useRef(null)
    // P03-W07（A0155）：选区工具五件状态（工具/快照/结果卡/冲突/运行序号）+ 选区
    // 响应面（OnlyOffice 无 selection 回调，沿现 500ms 轮询形态读 useSelectionSafe，
    // 读失败置 null 不沿用旧值——无选区面板隐藏）。
    const [selectionTool, setSelectionTool] = useState({ tool: 'rewrite', busy: false, cancelled: false, error: '', snapshot: null, result: null, conflict: null })
    const [selectionLive, setSelectionLive] = useState(null)
    // P03-W09：审查快照（决定集写入/恢复预览）+ 请求复核流 + 谈判状态（cases 合同联动）状态。
    const [snap, setSnap] = useState(null)
    const [crForm, setCrForm] = useState({ reviewer: '', scope: '', category: '实质', note: '' }), [crPending, setCrPending] = useState([])
    const [negForm, setNegForm] = useState({ dealId: '', contractId: '', clauseKey: '', status: 'proposed', actor: '', source: 'lawyer', basis: '' })
    const [negRows, setNegRows] = useState([]), [negContracts, setNegContracts] = useState([]), [negCandidate, setNegCandidate] = useState(null)
    // P03-W10（A0144/U0298）：可交互 redline 卡状态——卡内建议编辑值（按 proposalId
    // 分键：重生成/其他卡动作不覆盖律师编辑）、质量反馈保存态（saved/unsaved，失败
    // 显示未保存不假 noted）、内部备注输入、条款保存回执、梯级插入忙碌态。
    const [redlineEdits, setRedlineEdits] = useState({})
    const [redlineFeedback, setRedlineFeedback] = useState({})
    const [cardNote, setCardNote] = useState({})
    const [clauseSaved, setClauseSaved] = useState(null)
    const [ladderBusy, setLadderBusy] = useState(false)
    const salvageSnapshot = async () => {
      salvageTimer.current = null
      if (!editor.current || !dirtyRef.current || !documentRef.current) return
      try { salvagedBytes.current = { id: documentRef.current.id, bytes: await editor.current.save() } } catch { /* 编辑器暂不可存：保留既有备份 */ }
    }
    const scheduleSalvage = () => { if (!salvageTimer.current) salvageTimer.current = setTimeout(() => { salvageSnapshot().catch(() => {}) }, 2000) }
    const assetBase = (() => { try { return new URL('dsh/docs/', typeof document !== 'undefined' ? document.baseURI : undefined).href } catch { return 'dsh/docs/' } })()
    const refresh = async () => {
      const requestedCase = caseRef.current
      const result = await api('documents' + (requestedCase ? '?caseId=' + encodeURIComponent(requestedCase) : ''))
      if (alive.current && caseRef.current === requestedCase) setDocuments(result.documents || result.items || [])
    }
    useEffect(() => {
      setSelected(''); setDocuments([]); setBatchIds([]); setBatchResult(null); setComparisonPage(null); setCopyResponse(null)
      zipRequest.current = null
      if (caseId && documentRef.current?.case_id !== caseId) {
        const sequence = ++openSequence.current
        const closePrevious = async () => {
          if (dirtyRef.current) await save()
          if (caseRef.current !== caseId || openSequence.current !== sequence || dirtyRef.current) return
          editor.current?.destroy()
          editor.current = null
          documentRef.current = null
          setCurrent(null); setEditorFailure(null); setProposals([]); setHistory([]); setNative([])
        }
        closePrevious().catch(error => { if (alive.current) setError('上一案件的草稿仍保留。' + error.message) })
      }
      refresh().catch(error => { if (alive.current) setError(error.message) })
    }, [caseId])
    const selectedBatch = () => documents.filter(row => row.case_id === caseId && batchIds.includes(row.id))
      .map(row => ({ id: row.id, revision: row.revision }))
    const batchZip = () => act(async () => {
      const input = { caseId, documentIds: selectedBatch(), mode: zipMode }
      const key = JSON.stringify(input)
      if (zipRequest.current?.key !== key) zipRequest.current = { key, id: crypto.randomUUID() }
      const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(API + 'zip',
        'POST', JSON.stringify({ ...input, requestIndex: zipRequest.current.id }))
      const result = JSON.parse(response.body)
      if (!response.ok || !result.manifest) throw new Error(result.message || result.error || '打包未完成')
      if (caseRef.current === caseId) setBatchResult(result)
    })
    const compareSelected = (cursor = 0) => act(async () => {
      const [left, right] = selectedBatch()
      const result = await api('docx/compare-page', { caseId, left, right, cursor })
      if (caseRef.current === caseId) setComparisonPage(result)
    })
    const copyCurrent = () => act(async () => {
      const entry = documentRef.current
      const result = await api('docx/copy', { caseId, documentId: entry.id, revision: entry.revision, count: Number(copyCount), title: copyTitle })
      if (caseRef.current === caseId) setCopyResponse(result)
      await refresh()
    })
    const replaceCurrent = file => act(async () => {
      const entry = documentRef.current
      if (!entry || entry.case_id !== caseId || dirtyRef.current) throw new Error('请先保存当前编辑，再整档替换')
      const contentBase64 = toBase64(new Uint8Array(await file.arrayBuffer()))
      const result = await api('docx/replace-original', { caseId, documentId: entry.id, expectedRevision: entry.revision, contentBase64 })
      invalidateDocxBytesCache(entry.id)
      if (caseRef.current === caseId) await open(entry.id, true, result.revision, '已整档替换并重新打开')
      await refresh()
    })
    const refreshStaged = async () => { const result = await api('templates/stage'); if (alive.current) setStaged(result.items || []) }
    // P07-W14（K0504）：归案候选案件列表（现案件选择上下文 workbench/cases，按需加载）。
    const loadAssignCandidates = () => { if (!assignCandidates.length) apiCases('workbench/cases?limit=50').then(result => { if (alive.current) setAssignCandidates(result.cases || []) }).catch(() => { /* 无案件域时保持手输 */ }) }
    const assignCurrent = () => act(async () => {
      const target = assignCase.trim()
      if (!target) throw new Error('未选择目标案件：取消选择不写案号')
      const entry = documentRef.current
      if (!entry) throw new Error('先打开要归案的文书')
      if (dirtyRef.current) await save()
      if (entry.case_id === target) {
        setNotice('文书 ' + entry.id + ' 已属案件 ' + target + '：重复归案不新增文书行、不改旧版附件')
        return
      }
      const result = await api('documents/update', { id: entry.id, case_id: target })
      setNotice('已归入案件 ' + target + '：文书 ' + (result.document?.id || entry.id) + ' 仅改 case_id，原件与旧版附件未动')
      await refresh()
      await open(entry.id, true, undefined, '已归入案件 ' + target)
    })
    const importAssign = file => act(async () => {
      const target = assignCase.trim()
      if (!target) throw new Error('未选择目标案件：取消选择不写案号')
      const result = await api('docx/import', { filename: file.name, caseId: target, contentBase64: toBase64(new Uint8Array(await file.arrayBuffer())) })
      setNotice('新原件已归入案件 ' + target + '：文书 ' + result.document.id + '（回执 caseId=' + (result.document.case_id || target) + '）')
      await refresh()
      await open(result.document.id, false, undefined, '新原件已归入案件 ' + target)
    })
    const refreshTemplates = async () => { const result = await api('state'); if (alive.current) setTemplates(result.templates || []) }
    const refreshOffice = async () => { const result = await api('templates/libreoffice'); if (alive.current) setOffice(result) }
    const changed = () => { changeSequence.current++; dirtyRef.current = true; if (alive.current) setDirty(true); if (idleSave.current) idleSave.current.reset(); scheduleSalvage() }
    // P01-W12：rendition 状态（成功行可下载真实派生文件；失败行给重试入口）。
    const refreshRenditions = async () => {
      if (!documentRef.current) return
      const result = await api('documents/renditions?documentId=' + encodeURIComponent(documentRef.current.id))
      if (alive.current) setRenditions(result.items || [])
    }
    // P02-W10：提案服务待建议（pending/recheck）拉取（沿 renditions 同款静默失败）。
    const refreshServiceProposals = async () => {
      if (!documentRef.current) return
      const result = await api('proposals?documentId=' + encodeURIComponent(documentRef.current.id))
      if (alive.current) setServiceProposals(result.items || [])
    }
    const downloadRendition = row => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const file = await api('documents/renditions?documentId=' + encodeURIComponent(documentRef.current.id)
        + '&revision=' + row.revision + '&kind=' + encodeURIComponent(row.kind) + '&download=1&format=json')
      const bytes = fromBase64(file.contentBase64), url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })), anchor = document.createElement('a')
      anchor.href = url; anchor.download = file.filename; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
      if (alive.current) setNotice('已下载版本 r' + row.revision + ' 的真实派生 PDF（' + row.kind + '）')
    })
    const act = async work => { const previous = operation.current; operation.current = true; setBusy(true); setError(''); try { await work() } catch (failure) { if (alive.current) setError(failure.message) } finally { operation.current = previous; if (alive.current) setBusy(false) } }
    // P02-W54 A0003/G045：模板复制起草（/documents/copy-template；源文书任何字段不改；
    // 打开首份副本并显示 sourceDocId 与缺值占位清单——占位取自副本 content 的 {{…}}）。
    const copyTemplate = () => act(async () => {
      const body = { sourceDocId: copyForm.sourceId, count: Number(copyForm.count) || 1 }
      if (copyForm.name.trim() !== '') body.filename = copyForm.name.trim()
      const result = await api('documents/copy-template', body)
      await refresh()
      const first = (result.documents || [])[0]
      if (!first) throw new Error((result.failed && result.failed[0] && result.failed[0].error) || '复制未产出副本')
      const placeholders = [...new Set([...(first.content || '').matchAll(/\{\{\s*([^{}\n]+?)\s*\}\}/g)].map(row => row[1]))]
      if (alive.current) setCopyResult({ sourceDocId: body.sourceDocId, revision: result.source ? result.source.revision : '', partial: result.partial, failed: result.failed || [], copies: result.documents || [], placeholders })
      await open(first.id, true)
      if (alive.current) setNotice('已复制 ' + result.count + ' 份副本 · 源 ' + body.sourceDocId + '@' + (result.source ? result.source.revision : '')
        + (result.partial ? ' · 部分失败：' + result.failed.map(row => row.filename).join('、') : '') + '（原件保持不变）')
    })
    // P02-W54 C046：按段翻译（草稿服务端保留原文；段号不符/超时提示不丢已完成的段）。
    const translateSegments = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const body = { documentId: documentRef.current.id, revision: documentRef.current.revision, targetLanguage: trans.target.trim() }
      if (trans.jurisdiction.trim() !== '') body.jurisdiction = trans.jurisdiction.trim()
      if (trans.segments.trim() !== '') body.segments = trans.segments.split(/[,，\s]+/).map(Number).filter(value => Number.isSafeInteger(value))
      const result = await api('translations/translate', body)
      if (alive.current) setTrans(state => ({ ...state, draft: result.draft, warnings: result.warnings || [], notice: result.notice || '' }))
    })
    const confirmSegment = (row, confirmed) => act(async () => {
      const result = await api('translations/confirm', { draftId: row.draft_id, paragraphIndex: row.paragraphIndex, confirmed })
      if (alive.current) setTrans(state => ({ ...state, draft: result.draft, notice: confirmed ? '已确认段 ' + row.paragraphIndex : '已撤销段 ' + row.paragraphIndex + ' 的确认' }))
    })
    const exportTranslation = () => act(async () => {
      if (!trans.draft) throw new Error('先按段翻译并逐段确认')
      const result = await api('translations/export', { draftId: trans.draft.id })
      const blob = new Blob([result.content], { type: 'text/markdown' }), url = URL.createObjectURL(blob), anchor = document.createElement('a')
      anchor.href = url; anchor.download = '翻译草稿-已确认' + result.confirmed_count + '段-' + trans.draft.id + '.md'; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
      if (alive.current) setNotice('已单独导出已确认 ' + result.confirmed_count + '/' + result.total + ' 段（辅助稿，原 DOCX 未改动）')
    })
    // P02-W09：文书交付动作（快照带来源文书+版本；转待签/登记走 /review-deliveries/*；
    // 标记已发送需非空证据注记——SMTP 接纳不写已送达）；白话解释派生登记（不反写原件）。
    const refreshDeliveries = async () => {
      if (!documentRef.current) return
      const result = await api('review-deliveries?review_id=' + encodeURIComponent(documentRef.current.id))
      if (alive.current) { setDeliveries(result.items || []); setReconcileResult(null) }
    }
    const snapshotDelivery = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const body = { review_id: documentRef.current.id, revision: documentRef.current.revision, kind: deliveryForm.kind, audience: deliveryForm.audience.trim(), channel: deliveryForm.channel }
      if (deliveryForm.text.trim() !== '') body.clean_copy = deliveryForm.text
      const result = await api('review-deliveries/snapshot', body)
      await refreshDeliveries()
      if (alive.current) setNotice('已保存交付草稿快照 · ' + result.delivery.id + ' · 长度 ' + result.length.words + '/' + result.length.cap + (result.length.pass ? ' 过' : ' 拒'))
    })
    const registerDelivery = (mode, row) => act(async () => {
      const result = mode === 'pending'
        ? await api('review-deliveries/sign-pending', { id: row.id })
        : await api('review-deliveries/register', { id: row.id, expected_revision: row.review_revision })
      await refreshDeliveries()
      if (alive.current) setNotice(mode === 'pending' ? '已转待签（未收签字仍是草稿/待签）· ' + row.id : '已登记交付（artifact_role=deliverable）· ' + (result.document ? result.document.id : row.id))
    })
    const reconcileDelivery = row => act(async () => {
      const result = await api('review-deliveries/reconcile', { id: row.id })
      if (alive.current) setReconcileResult(result)
    })
    const sendDelivery = row => act(async () => {
      const evidence = prompt('发送证据注记（如 SMTP message id / 回执编号；无证据不写已发送）') || ''
      if (evidence.trim() === '') throw new Error('缺少发送证据注记：未真实发送不写已发送')
      const result = await api('review-deliveries/send', { id: row.id, evidence: evidence.trim() })
      await refreshDeliveries()
      if (alive.current) setNotice('已标记已发送（不含送达语义）· ' + result.delivery.id)
    })
    const registerPlainLanguage = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开原件')
      const body = { document_id: documentRef.current.id, revision: documentRef.current.revision, explanation: plain.explanation }
      if (plain.audience.trim() !== '') body.title = (documentRef.current.title || '文书') + ' 白话解释（' + plain.audience.trim() + '）'
      const result = await api('review-deliveries/plain-language', body)
      await refresh()
      if (alive.current) setPlain(state => ({ ...state, result: { derivedId: result.derived.id, canonicalId: result.canonical.id, canonicalRevision: result.canonical.revision } }))
      if (alive.current) setNotice('已登记白话解释派生文档 · 原件 r' + result.canonical.revision + ' 未改动 · ' + result.derived.id)
    })
    // P02-W59：合规成套产物 manifest 读取（/review-deliveries/compliance-manifest，GET）。
    const loadComplianceManifest = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const result = await api('review-deliveries/compliance-manifest?review_id=' + encodeURIComponent(documentRef.current.id))
      if (alive.current) setCompliance(state => ({ ...state, manifest: result }))
    })
    // P01-W14 A0695：上下文文件动作（挂/删/列表刷新；自引用被拒由服务端具名
    // self_reference_rejected 回 400，api 抛 Error 原文进错误区）。
    const refreshContexts = async () => {
      if (!documentRef.current) return
      const result = await api('documents/context?id=' + encodeURIComponent(documentRef.current.id))
      if (alive.current) setContexts(result.contexts || [])
    }
    const mountContextFile = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const result = await api('documents/context', { id: documentRef.current.id, contextDocumentId: contextForm.contextId.trim() })
      if (alive.current) { setContextForm({ contextId: '' }); setNotice(result.created ? '已挂为上下文文件（双边可读）' : '该上下文文件已在列表中') }
      await refreshContexts()
    })
    const removeContextFile = row => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      await api('documents/context/remove', { id: documentRef.current.id, contextFileId: row.id })
      if (alive.current) setNotice('已移除上下文关系（源文书保留）')
      await refreshContexts()
    })
    // P01-W14 A0696：AI 预览摘要动作（POST 生成 → 2s 轮询状态至终态；生成中可取消）。
    const pollPreview = async id => {
      try {
        while (alive.current && documentRef.current?.id === id) {
          const result = await api('documents/preview-summary?id=' + encodeURIComponent(id))
          if (!alive.current || documentRef.current?.id !== id) return
          setPreview(result)
          if (result.status !== 'running') return
          await new Promise(resolve => setTimeout(resolve, 2000))
        }
      } catch (failure) {
        if (alive.current && documentRef.current?.id === id) setError(failure.message)
      }
    }
    const generatePreview = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const body = { id: documentRef.current.id }
      if (previewForm.model.trim() !== '') body.model = previewForm.model.trim()
      const result = await api('documents/preview-summary', body)
      if (alive.current) setPreview(result)
      if (result.status === 'running') void pollPreview(body.id)
    })
    const cancelPreview = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const result = await api('documents/preview-summary/cancel', { id: documentRef.current.id })
      if (alive.current && result.status !== 'cancelling') setPreview(result)
    })
    // P01-W14 A0999：供应商来源详情动作（读取即投影，不落盘；重新读取同链）；
    // 引文核验 exact/fuzzy 分列（exact 只接受原文片段，fuzzy 归一化后匹配），
    // 仅辅助校对不宣称法律效力。
    const loadSourceDocument = () => act(async () => {
      const id = sourceForm.id.trim()
      if (!id.startsWith('ldh:')) throw new Error('只支持 ldh: 前缀的供应商源文档 id')
      const result = await api('source-documents/get?id=' + encodeURIComponent(id))
      if (alive.current) { setSourceResult(result.document); setSourceVerification(null) }
    })
    const verifySourceQuote = () => act(async () => {
      if (!sourceResult) throw new Error('先读取源文档详情')
      const query = new URLSearchParams({ id: sourceResult.document_id, quote: sourceForm.quote })
      const result = await api('source-documents/get?' + query)
      if (alive.current) {
        setSourceResult(result.document)
        setSourceVerification(result.verification)
      }
    })
    // ===== P03-W09：审查快照 / 请求复核 / 谈判状态（cases 合同联动）动作 =====
    const readReviewSnapshotState = async () => {
      if (!documentRef.current) return
      const opened = await fetchDocxOpen(documentRef.current.id, documentRef.current.revision)
      const result = await api('docx-metadata/snapshot', { contentBase64: opened.contentBase64, action: 'read', documentId: documentRef.current.id })
      if (alive.current) setSnap({ ...result, revision: documentRef.current.revision })
    }
    // 写入审查快照：先保存未决草稿（保存前写入），拉当前决定集（docx_changes 现行状态，
    // 未接受/未拒绝按 pending），经 /docx-metadata/snapshot 写入内部 customXml 部件，
    // 再经现 docx/save 出新版本让快照随文件走。外发剥离不在此面（外发 ZIP 归交付打包）。
    const writeReviewSnapshot = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      if (dirtyRef.current) await save()
      const changes = await api('docx/changes?documentId=' + encodeURIComponent(documentRef.current.id))
      const decisions = {}
      for (const row of changes.items || []) decisions[String(row.id)] = ['accepted', 'rejected'].includes(row.status) ? row.status : 'pending'
      const opened = await fetchDocxOpen(documentRef.current.id, documentRef.current.revision)
      const result = await api('docx-metadata/snapshot', { contentBase64: opened.contentBase64, action: 'write',
        snapshot: { savedAt: new Date().toISOString(), sourceRevision: documentRef.current.revision,
          result: { documentId: documentRef.current.id, title: documentRef.current.title }, decisions } })
      await api('docx/save', { documentId: documentRef.current.id, expectedRevision: documentRef.current.revision,
        contentBase64: result.contentBase64, note: '写入审查快照（内部 customXml 部件）' })
      await refresh()
      await readReviewSnapshotState()
      if (alive.current) setNotice('审查快照已写入内部部件（决定 ' + Object.keys(decisions).length + ' 条）；外发稿件请走「外发副本」。')
    })
    const refreshChangeRequests = async () => {
      if (!documentRef.current) return
      const result = await api('change-requests/pending?documentId=' + encodeURIComponent(documentRef.current.id))
      if (alive.current) setCrPending(result.items || [])
    }
    const createChangeRequest = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const result = await api('change-requests/create', { documentId: documentRef.current.id, baseRevision: documentRef.current.revision,
        requester: '我方律师', reviewer: crForm.reviewer.trim(), category: crForm.category,
        scope: crForm.scope.split(/[,，;；\s]+/).filter(Boolean), note: crForm.note.trim() })
      await refreshChangeRequests()
      if (alive.current) setNotice('变更请求已创建（pending）· ' + result.request.id + ' · 复核人 ' + result.request.reviewer)
    })
    const decideChangeRequest = (row, action) => act(async () => {
      const result = action === 'approve'
        ? await api('change-requests/approve', { id: row.id, documentId: documentRef.current.id, by: '我方律师' })
        : await api('change-requests/reject', { id: row.id, documentId: documentRef.current.id, by: '我方律师' })
      await refreshChangeRequests()
      if (alive.current) setNotice(result.nextStep)
    })
    const refreshNegRows = async () => {
      if (!negForm.contractId) return
      const result = await apiCases('deals/clauses/status?contractId=' + encodeURIComponent(negForm.contractId))
      if (alive.current) setNegRows(result.items || [])
    }
    const loadNegContracts = () => act(async () => {
      if (!negForm.dealId.trim()) throw new Error('先填交易 id（dealId）')
      const result = await apiCases('deals/item?id=' + encodeURIComponent(negForm.dealId.trim()))
      const rows = result.contracts || []
      if (alive.current) { setNegContracts(rows); if (rows.length && !rows.some(row => row.id === negForm.contractId)) setNegForm(state => ({ ...state, contractId: rows[0].id })) }
    })
    const recordNegRound = () => act(async () => {
      const actor = negForm.actor.trim() || '我方律师'
      const result = await apiCases('deals/clauses/round', { contractId: negForm.contractId, clauseKey: negForm.clauseKey.trim(),
        status: negForm.status, actor, source: negForm.source, basis: negForm.basis.trim(),
        ...(negForm.source === 'lawyer' ? { confirmedBy: actor } : {}) })
      await refreshNegRows()
      if (alive.current) setNotice('已登记谈判轮次 · ' + result.clause.clauseKey + ' → ' + result.clause.status
        + (result.clause.suggested ? '（模型建议·未人工确认）' : ''))
    })
    // 谈判便携投影：cases 主档行 → projectClauses（parked 不投影、conceded 不写出）写入
    // 文书内部部件（经现 save 出新版本）；回稿候选只读，不覆盖本地新轮次。
    const projectNegotiation = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const opened = await fetchDocxOpen(documentRef.current.id, documentRef.current.revision)
      const result = await api('docx-metadata/negotiation', { contentBase64: opened.contentBase64, action: 'write', items: negRows })
      await api('docx/save', { documentId: documentRef.current.id, expectedRevision: documentRef.current.revision,
        contentBase64: result.contentBase64, note: '写入谈判状态便携投影（内部 customXml 部件）' })
      await refresh()
      if (alive.current) setNotice('谈判投影已写入内部部件（' + Object.keys(result.projection.status).length + ' 条；parked 不投影、conceded 不外发）。')
    })
    const readNegCandidate = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const opened = await fetchDocxOpen(documentRef.current.id, documentRef.current.revision)
      const result = await api('docx-metadata/negotiation', { contentBase64: opened.contentBase64, action: 'read' })
      if (alive.current) setNegCandidate(result)
    })
    // P03-W02 A0114：结构提案区动作——列表轮询、应用、成组接受/拒绝（structural-*）。
    // dirty 保草稿、冲突不自动载新稿：任何失败按 act 既有 error 面具名显示，不动本地稿。
    const refreshStructural = async () => {
      if (!documentRef.current) return
      const result = await api('structural-list?documentId=' + encodeURIComponent(documentRef.current.id))
      if (alive.current) setStructuralItems(result.items || [])
    }
    const applyStructural = row => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const result = await api('structural-apply', { proposalId: row.id, expectedRevision: documentRef.current.revision })
      await refreshStructural()
      if (alive.current) setNotice(result.status === 'applied'
        ? '结构提案已按原生修订写入 · 版本 r' + result.revision + '，接受/拒绝请在下方决定'
        : result.status === 'native_operation' ? '该段距目标走 OnlyOffice 原生 typed 修订（由编辑器面执行）' : '结构提案状态：' + result.status)
    })
    const decideStructural = (row, action) => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const result = await api('structural-decide', { proposalId: row.id, expectedRevision: documentRef.current.revision, action })
      await refreshStructural()
      if (alive.current) setNotice('已' + (action === 'accept' ? '接受' : '拒绝') + '结构提案 · 版本 r' + result.revision)
    })
    // P03-W04（G012）：Word 修订清单拉取（/docx/tracked-changes）——author/type/
    // text/date 四字段枚举，人工确认后传现 /docx/decide。
    const refreshTracked = async () => {
      if (!documentRef.current) return
      const result = await api('docx/tracked-changes?documentId=' + encodeURIComponent(documentRef.current.id))
      if (alive.current) { setTracked(result.items || []); setTrackedScope(result.scope || ''); setBulk(state => ({ ...state, checked: {} })) }
    }
    // P03-W04（A0038）：历史会话水合——打开文书时按游标至多两批 GET /docx/changes
    // 批量取 docx_changes 最新状态，按 changeIds 相交映射回侧栏旧卡（工具卡状态/
    // 版本以库为准），不逐项请求；同一消息多个注解也走同一批读。
    const hydrateStatuses = async () => {
      if (!documentRef.current) return
      const byChange = new Map(); let after = '0'
      for (let batch = 0; batch < 2; batch++) {
        const result = await api('docx/changes?documentId=' + encodeURIComponent(documentRef.current.id) + '&after=' + encodeURIComponent(after))
        for (const row of result.items || []) for (const id of row.changeIds || []) byChange.set(String(id), row)
        if (result.cursor === undefined || Number(result.cursor) <= Number(after)) break
        after = String(result.cursor)
      }
      if (!byChange.size || !alive.current) return
      setProposals(rows => rows.map(item => {
        const hit = (item.changeIds || item.change_ids || []).map(String).find(id => byChange.has(id))
        return hit ? { ...item, status: byChange.get(hit).status, revision: byChange.get(hit).revision } : item
      }))
    }
    // P04-W52（A0147）：拉当前文书关联审查（sessionStorage 'jc.lastReviewId'）的分诊
    // 留档，按 changeId 取最新 final 结论作徽标数据；无关联审查清空，无匹配不显示。
    const refreshTriageMarks = async () => {
      const reviewId = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jc.lastReviewId') : null
      if (!reviewId || !documentRef.current) { if (alive.current) setTriageMarks(new Map()); return }
      const result = await apiCases('nonlit/reviews/changes/triage?reviewId=' + encodeURIComponent(reviewId))
      const marks = new Map()
      for (const row of result.triages || []) {
        const id = String(row.change_id)
        if (!marks.has(id) && row.status === 'final' && ['accept', 'review', 'reject'].includes(row.verdict)) marks.set(id, row)
      }
      if (alive.current) setTriageMarks(marks)
    }
    const navigateDocumentIntent = (kind, extra = {}) => {
      const doc = documentRef.current
      if (!doc) return setError('请先选择文书')
      if (!onNavigateApplication?.('docs-writing', { caseId: doc.case_id }, {
        id: crypto.randomUUID(), kind, payload: { docId: doc.id, revision: doc.revision, ...extra }
      })) setError('文书入口不可用')
    }
    const openTriageReview = () => {
      const reviewId = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jc.lastReviewId') : null
      if (!reviewId) return
      if (!onNavigateApplication?.('case-nonlit', undefined, {
        id: crypto.randomUUID(), kind: 'openReviewSub', payload: { reviewId }
      })) return setError('合同审查项目入口不可用')
      if (alive.current) setNotice('已转到合同审查项目，正在定位 ' + reviewId)
    }
    // ═══ P04-W10 五面板动作（A0073 立场/A0083 归约/A0146 意见书/A0105 六闸/A0089 快览）═══
    // 立场：五项一次问全、按 docId 记忆；确认即锁 revision 并经 sessionStorage
    // （'jc.contractStance'）交接给 cases 合同审查创建；已有立场直接显示不重复问。
    const onStanceChange = (documentId, patch) => setStanceByDoc(state => ({ ...state, [documentId]: { ...(state[documentId] ?? {}), ...patch, locked: false } }))
    const onStanceConfirm = documentId => {
      const document = documentRef.current
      if (!document || document.id !== documentId) return setError('请先打开要确认立场的文书')
      const draft = stanceByDoc[documentId] ?? {}
      const empty = ['partyId', 'role'].filter(key => !(draft[key] ?? '').trim())
      if (empty.length) return setError('立场当事人与角色未确认（角色与实际当事人分开；空/多候选保持待确认，不代选）')
      const locked = { ...draft, documentId, revision: document.revision, locked: true, confirmedAt: new Date().toISOString() }
      setStanceByDoc(state => ({ ...state, [documentId]: locked }))
      try { sessionStorage.setItem('jc.contractStance', JSON.stringify(locked)) } catch {}
      if (alive.current) setNotice('立场已确认（锁 r' + document.revision + '）：'
        + [['partyId', '当事人'], ['role', '角色'], ['purpose', '目的'], ['type', '类型'], ['riskScale', '尺度']].map(([key, label]) => label + '=' + (locked[key] || '待确认')).join(' · '))
    }
    // 交付三卡导出：调 P03 交付族 /deliveries/review/freeze（同 sourceRevision+选定条目
    // 派生红线/清洁/意见书）；items 取当前智审意见中已采纳行（未采纳意见不改正文，
    // 不把他人未决修订隐式接受）；一修改失败三卡同列该失败（items rejected 行）。
    const exportDeliverySet = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const reviewId = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jc.lastReviewId') : null
      if (!reviewId) throw new Error('本版还没有合同智审意见：先在合同审查项目跑智审，三套产物出自同一审查改动集')
      const detail = await apiCases('nonlit/reviews/item?id=' + encodeURIComponent(reviewId))
      const accepted = (detail.issues ?? []).filter(row => row.decision === 'accepted')
      if (!accepted.length) throw new Error('没有已采纳的审查意见：未采纳意见不改正文，导出只含已选定改动集')
      const result = await api('deliveries/review/freeze', {
        documentId: documentRef.current.id, revision: documentRef.current.revision,
        sets: ['redline', 'clean', 'memo'],
        header: { title: '审查意见书', sourceDocumentId: documentRef.current.id, sourceRevision: documentRef.current.revision },
        items: accepted.map(row => ({ id: row.id, find: row.quote, replace: row.replacement ?? '',
          action: (row.replacement ?? '') !== '' ? 'apply' : 'comment', occurrence: row.occurrence,
          reason: row.reason, severity: row.severity })),
      })
      setDeliverySet(result.delivery ?? result)
      const failed = (result.delivery?.items ?? []).filter(row => row.status === 'rejected' || row.status === 'not-found').length
      if (alive.current) setNotice('三套产物已冻结导出（同 r' + documentRef.current.revision + '）' + (failed ? '；失败 ' + failed + ' 条三卡同列' : ''))
    })
    // 红线归约（deal-redux）：POST /review/redux——库存=现 /docx/changes+原生修订报表；
    // 守恒对账打印在面；unaccounted≠0 → complete=false 不发全量页。
    const runRedlineReduction = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const result = await api('review/redux', { documentId: documentRef.current.id, revision: documentRef.current.revision })
      setReduxTable(result)
      if (alive.current) setNotice('归约：' + result.table.arithmetic + (result.table.complete ? '（全量）' : '（未归 ' + result.table.unaccounted.length + ' 条，不发全量页）'))
    })
    // 意见书：POST /review/memo（markdown + memo DOCX 走 documentSkillExecute docx
    // from-markdown；取消无半截文件）；意见行带 A0061 书签锚（clauseKey→bookmark）。
    const generateMemo = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const reviewId = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jc.lastReviewId') : null
      const detail = reviewId ? await apiCases('nonlit/reviews/item?id=' + encodeURIComponent(reviewId)).catch(() => null) : null
      const issues = (detail?.issues ?? []).slice(0, 50)
      const flags = (detail?.issues ?? []).filter(row => row.decision === 'open' && (row.severity ?? '') === 'low').slice(0, 20)
      const result = await api('review/memo', {
        documentId: documentRef.current.id, revision: documentRef.current.revision,
        title: '审查意见书 · ' + (documentRef.current.title || ''),
        findings: issues.map((row, index) => ({ clauseName: row.clause ?? row.quote?.slice(0, 24) ?? '条款', severity: row.severity,
          reason: row.reason, quote: row.quote, anchor: row.clauseKey ? bookmarkNameFor(row.clauseKey, index) : undefined,
          decision: row.decision === 'accepted' ? 'accepted' : row.decision === 'rejected' ? 'rejected' : 'open' })),
        flags: flags.map(row => ({ clauseName: row.clause ?? row.quote?.slice(0, 24) ?? '注意项', takeaway: row.reason, severity: row.severity })),
        unreviewedScope: '快览/归约面之外段落未审；全文审查走合同审查流水线',
      })
      setMemoView(result)
      if (alive.current) setNotice('意见书已生成' + (result.memoDocx ? '（DOCX doc ' + result.memoDocx.documentId + '）' : '（仅 Markdown）'))
    })
    // 六闸核查：POST /verify/run（引用绑定=修订原文逐字；红线定位=tracked w:id；取消传 signal）。
    const runVerifyGates = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const document = documentRef.current
      const citations = reviewRows.filter(row => String(row.text ?? '').trim() !== '').slice(0, 50)
        .map(row => ({ documentId: document.id, revision: document.revision, quote: String(row.text).slice(0, 400) }))
      const redlines = tracked.slice(0, 100).map(row => ({ changeId: row.id, revision: document.revision }))
      const report = await api('verify/run', {
        deliverable: { documentId: document.id, revision: document.revision, title: document.title ?? '', kind: 'docx' },
        sourceDocument: { documentId: document.id, revision: document.revision },
        citations, values: [], redlines,
      })
      setVerifyReport(report)
      if (alive.current) setNotice('六闸核查：' + report.status + '（详见报告卡）')
    })
    // 快览：POST /insights/generate（15k/2–5；缺模型/读取失败标未分析）。
    const generateInsights = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const document = documentRef.current
      const result = await api('insights/generate', { documentId: document.id, revision: document.revision, contextIds: [] })
      const list = await api('insights?documentId=' + encodeURIComponent(document.id))
      setInsightState({ ...result, items: (list.items ?? []).filter(row => row.roundId === result.roundId) })
      if (alive.current) setNotice('快览：' + (result.note || result.parseNote || (result.risks?.length ?? 0) + ' 条注意项'))
    })
    // 注意项确认为待办：butler /tasks/derive（origin={kind:'doc-insight',id,action:'confirm'}，
    // 服务端读 docs /insights/item 核存在且未确认）→ 成功回写 /insights/confirm 关联任务。
    const confirmInsightTask = row => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const derived = await apiButler('tasks/derive', { origin: { kind: 'doc-insight', id: row.id, action: 'confirm' }, confirmCreateTask: true })
      const taskId = derived.task?.id ?? derived.id ?? ''
      await api('insights/confirm', { id: row.id, linkedTaskId: taskId })
      const list = await api('insights?documentId=' + encodeURIComponent(documentRef.current.id))
      setInsightState(state => ({ ...(state ?? {}), items: list.items ?? [] }))
      if (alive.current) setNotice('注意项已确认为待办' + (taskId ? '（task ' + taskId + '）' : ''))
    })
    // memo 锚点跳回正文：A0061 稳定条款书签（现意图导航面 focusClause）。
    const jumpToMemoAnchor = (anchor, text) => {
      const document = documentRef.current
      if (!document) return setError('请先选择文书')
      navigateDocumentIntent('focusClause', { clauseId: anchor, bookmark: anchor, fallbackText: text })
    }

    // P03-W04（G012）：三种粒度批量审阅确认——把勾选的 w:id 集合 POST /docx/decide；
    // 空字面/空作者筛不出工作集（空子串不许隐式全选）；编辑器先保存当前工作再发；
    // 成功后重开当前文书读取新版本。
    const bulkDecide = action => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const workset = trackedBulkWorkset(tracked, bulk)
      const ids = workset.filter(row => bulk.checked[row.id]).map(row => row.id)
      if (!ids.length) throw new Error('没有勾选任何修订：空筛选不做隐式全选，请先勾选再确认')
      if (dirtyRef.current) await save()
      const result = await api('docx/decide', { document_id: documentRef.current.id, expected_revision: documentRef.current.revision, action, change_ids: ids })
      await open(documentRef.current.id, true)
      if (alive.current) setNotice('已' + (action === 'accept' ? '接受' : '拒绝') + '所选 ' + ids.length + ' 项修订 · 版本 r' + result.revision)
    })
    // P03-W05（A0054/A0068/A0069）：按粒度（literal/author/all）批量处置——先取
    // P03-W04 /docx/tracked-changes 枚举，以同 baseRevision 冻结的 native ID 集定范围
    //（字面子串精确匹配/精确作者同名筛选，含无文字项；空筛选具名拒绝不隐式全选）；
    // 人确认对话框列出将处置的 ID 集，旧 pending 与目标文本重叠先弹预警把选择交给
    // 用户（不隐式清空）；顺序循环逐项调现有 /docx/decide 端点单项提交（与 P03-W04
    // 勾选批同端点、逐项化：保持 409 具名拒绝语义；现有 DocsPage decide(row,action)
    // 消费编辑器侧 revision ID 空间，与枚举的 OOXML w:id 不同源，故按 A0069「以冻结
    // native carrier ID 逐项」走同端点），逐项结果推进度条；一项失败记录后继续，失败
    // 项留待决可单独重试；结束重取枚举与原生修订实际数对账（不只看卡颜色）。批量
    // 全程在 act() 的 operation ref 锁内（单卡按钮 disabled，不可并发）；bulkRunning
    // 重入门保证连续双击只执行一次；循环每步检查 alive 响应页面关闭（取消显示剩余）。
    const bulkDecideByScope = (scope, action) => act(async () => {
      if (!documentRef.current || !editor.current) throw new Error('先打开文书并载入编辑器')
      if (bulkRunning.current) throw new Error('批量处置进行中：连续触发只执行一次，请等待当前批量完成')
      if (dirtyRef.current) await save()
      bulkRunning.current = true
      try {
        const enumerated = await api('docx/tracked-changes?documentId=' + encodeURIComponent(documentRef.current.id))
        const items = enumerated.items || []
        const literal = (bulk.literal || '').trim(), author = bulk.author || ''
        const workset = scope === 'literal' ? (literal === '' ? [] : items.filter(row => String(row.text || '').includes(literal)))
          : scope === 'author' ? (author === '' ? [] : items.filter(row => row.author === author))
          : items
        if (!workset.length) throw new Error('当前筛选没有修订：空筛选不做隐式全选，请先确认范围再批量')
        const targetIds = new Set(workset.map(row => row.id))
        const overlap = items.filter(row => !targetIds.has(row.id) && String(row.text || '').trim() !== ''
          && workset.some(pick => String(pick.text || '').trim() !== '' && (String(pick.text).includes(String(row.text)) || String(row.text).includes(String(pick.text)))))
        const listed = workset.map(row => '#' + row.id + ' ' + (row.author || '未记作者') + '·' + (String(row.text || '').trim() === '' ? (row.kind === 'formatting' ? '格式项' : '无文字项') : String(row.text).slice(0, 20))).join('；')
        const opening = '批量' + (action === 'accept' ? '接受' : '拒绝') + ' ' + workset.length + ' 项修订：\n' + listed
          + (overlap.length ? '\n\n预警：另有 ' + overlap.length + ' 项未决修订与所选目标文本重叠（' + overlap.map(row => '#' + row.id).join('、') + '）——它们保持原样，不被隐式清空，可先人工核对。' : '')
          + '\n\n确认执行？（失败项留待决，可单独重试）'
        if (!confirm(opening)) { if (alive.current) setNotice('已取消批量处置：未改动任何修订'); return }
        const attempted = workset.length
        let done = 0, succeeded = 0, failed = 0
        const failures = []
        for (const row of workset) {
          if (!alive.current) break
          try {
            const result = await api('docx/decide', { document_id: documentRef.current.id, expected_revision: documentRef.current.revision, action, change_ids: [row.id] })
            succeeded += 1
            if (result.revision) documentRef.current = { ...documentRef.current, revision: result.revision }
          } catch (failure) { failed += 1; failures.push({ id: row.id, error: failure.message }) }
          done += 1
          if (alive.current) setBulkProgress({ done, total: attempted, succeeded, failed, remaining: attempted - done })
        }
        const after = (await api('docx/tracked-changes?documentId=' + encodeURIComponent(documentRef.current.id)).catch(() => ({ items: [] }))).items || []
        if (alive.current) {
          setBulkProgress({ done, total: attempted, succeeded, failed, remaining: after.length })
          setNotice('批量完成：尝试 ' + done + '/' + attempted + ' · 成功 ' + succeeded + ' · 失败 ' + failed
            + ' · 原生修订剩余 ' + after.length + ' 项'
            + (failed ? '（失败项保留待决，可单独重试）' : '') + (done < attempted ? '（中途停止，剩余 ' + (attempted - done) + ' 项未处理）' : ''))
          if (failures.length) setError('批量中有 ' + failed + ' 项未完成：' + failures.map(row => '#' + row.id + ' ' + row.error).join('；'))
        }
        await open(documentRef.current.id, true)
      } finally { bulkRunning.current = false }
    })
    // P03-W05（A0068/A0074/A0075）：审查输入面板动作——precheck 只读出可写性具名
    // 原因；提交先抢锁（/reviews/lock：同基版仅一条成功、基版过期 409 提示重读、
    // 生成中替换输入后旧审查转 stale 不落陈旧结果）；「撤销本次审查」调 /reviews/undo
    //（DOCX 原件/section 意见恢复同版；已再编辑/旧快照具名拒绝）。提交前旧 pending
    // 与定位短语重叠弹预警交用户选择（A0068），不隐式清空。
    const reviewPanelItems = state => [{ issueId: 'issue-1', find: state.find.trim(),
      context: state.context.trim() || undefined, suggestion: state.suggestion.trim() || undefined,
      replace: state.replace.trim() || undefined }]
    const precheckReview = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      if (dirtyRef.current) await save()
      const result = await api('reviews/precheck', { documentId: documentRef.current.id, revision: documentRef.current.revision, items: reviewPanelItems(reviewInput) })
      if (alive.current) setReviewInput(state => ({ ...state, precheck: result.items[0] || null }))
    })
    const submitReviewInputs = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      if (dirtyRef.current) await save()
      const overlap = tracked.filter(row => String(row.text || '').trim() !== '' && String(row.text).includes(reviewInput.find.trim()))
      if (overlap.length && !confirm('预警：当前有 ' + overlap.length + ' 项未决修订与定位短语重叠——本次审查按当前版本 accepted 视图读数，重叠旧修订保持原样，不被隐式清空。继续提交？')) {
        if (alive.current) setNotice('已取消提交：未抢锁、未写入'); return
      }
      const result = await api('reviews/lock', { documentId: documentRef.current.id, expectedRevision: documentRef.current.revision, holder: '侧栏审查输入', items: reviewPanelItems(reviewInput) })
      if (alive.current) { setReviewInput(state => ({ ...state, review: result.review, precheck: null })); setNotice('已提交审查（抢锁成功）· 序 ' + result.review.issue_seq + ' · 基版 r' + result.review.base_revision) }
    })
    const undoReview = () => act(async () => {
      const review = reviewInput.review
      if (!review) throw new Error('没有可撤销的本次审查')
      if (!documentRef.current) throw new Error('先打开文书')
      const result = await api('reviews/undo', { reviewId: review.id, expectedRevision: documentRef.current.revision })
      if (alive.current) { setReviewInput(state => ({ ...state, review: result.review })); setNotice('已撤销本次审查 · DOCX 原件与 section 意见恢复到 r' + result.revision + '（同版）') }
    })
    // P04-W01（A0143）：审查面板顶部「该审查基于旧版本」只读提示条——cases 合同审查
    // 创建时冻结源文书 revision（sessionStorage 'jc.lastReviewId' → /nonlit/reviews/item
    // 的 review.inputs_json），与当前打开 documentId:revision 不一致时提示；只读条不弹窗、
    // 不阻止编辑、不自动重开审查。
    const readContractReviewStale = async documentId => {
      const lastReviewId = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jc.lastReviewId') : null
      if (!lastReviewId) return null
      const value = await apiCases('nonlit/reviews/item?id=' + encodeURIComponent(lastReviewId))
      const inputs = (() => { try { return JSON.parse(value.review?.inputs_json || '[]') } catch { return [] } })()
      const hit = Array.isArray(inputs) ? inputs.find(item => item && item.documentId === documentId) : null
      const currentRevision = documentRef.current?.revision
      if (!hit || hit.revision === undefined || hit.revision === null || Number(hit.revision) === Number(currentRevision)) return null
      return '该审查基于旧版本 revision ' + hit.revision + '（当前 r' + currentRevision + '），意见可能不再对应现文。'
    }
    useEffect(() => {
      let cancelled = false
      if (!current) { setContractReviewStale(null); return }
      readContractReviewStale(current.id).then(text => { if (!cancelled) setContractReviewStale(text) }).catch(() => { if (!cancelled) setContractReviewStale(null) })
      return () => { cancelled = true }
    }, [current?.id, current?.revision])
    // P03-W04（A0121）：Agent 修订组级「下载最终修订稿」——按组内最大实际 revision
    // 调 docx/open 下载（物理版本不可变，只是取历史版字节）。
    const downloadTurnFinal = group => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const revision = Math.max(...group.members.map(row => Number(row.revision) || 0))
      if (!revision) throw new Error('组内没有可下载的版本')
      const result = await fetchDocxOpen(documentRef.current.id, revision)
      const blob = new Blob([fromBase64(result.contentBase64)], { type: MIME }), url = URL.createObjectURL(blob), anchor = document.createElement('a')
      anchor.href = url; anchor.download = result.filename || (documentRef.current.title || '文书') + '-r' + revision + '.docx'; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
      if (alive.current) setNotice('已下载 Agent 修订组最终稿 · 版本 r' + revision)
    })
    // P03-W03 A0110：文档往来动作——prepareDownload 登记精确发件 revision 与副本
    // 路径（普通下载不记 sent）；registerSent 幂等落 request_id；上传回稿先 inspect
    // 出七信号候选（模型建议与人工确认分区展示，建议为空不阻塞）；确认基版后
    // receipt 导入独立 artifact；显式「确认采用」才生成新版本（dirty 原稿不静默
    // 刷新：adopt 成功后由现有 open 流程人工重开，本区不自动载新稿）。
    const prepareExchange = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      if (dirtyRef.current) throw new Error('当前原稿有未保存编辑：请先保存或放弃，再准备发件（不静默刷新）')
      const result = await api('exchanges-prepare', { documentId: documentRef.current.id, revision: documentRef.current.revision,
        party: exchangeForm.party.trim() || undefined, marker: true })
      const blob = new Blob([fromBase64(result.contentBase64)], { type: MIME }), url = URL.createObjectURL(blob), anchor = document.createElement('a')
      anchor.href = url; anchor.download = (documentRef.current.title || '文书') + '-发件副本-r' + result.revision + '.docx'; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
      if (alive.current) setExchanges(state => ({ ...state, prepared: { exchangeId: result.exchangeId, revision: result.revision, sha256: result.sha256, marker: result.marker } }))
    })
    const registerExchangeSent = () => act(async () => {
      const prepared = exchanges.prepared
      if (!prepared) throw new Error('先准备发件副本')
      const result = await api('exchanges-sent', { exchangeId: prepared.exchangeId, documentId: documentRef.current.id,
        revision: prepared.revision, sha256: prepared.sha256, party: exchangeForm.party.trim() || undefined,
        requestId: exchangeForm.requestId.trim() || 'send-' + documentRef.current.id + '-r' + prepared.revision })
      if (alive.current) setNotice(result.retry ? '该请求标识已登记过发件（幂等返回原回执）' : '发件已登记 · request ' + (result.receipt.requestId || ''))
    })
    const inspectReturn = file => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const result = await api('exchanges-received', { documentId: documentRef.current.id, mode: 'inspect',
        filename: file.name, contentBase64: toBase64(new Uint8Array(await file.arrayBuffer())) })
      if (alive.current) setExchanges(state => ({ ...state, inspection: result.inspection, receipt: null }))
    })
    const registerReturn = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      if (!exchanges.inspection) throw new Error('先上传回稿检查候选')
      const base = Number(exchangeForm.baseRevision)
      if (!Number.isSafeInteger(base) || base < 1) throw new Error('先填基版 revision（回稿从哪一版改出）')
      const file = exchangeInput.current?.files?.[0]
      if (!file) throw new Error('先上传回稿文件')
      const result = await api('exchanges-received', { documentId: documentRef.current.id, mode: 'receipt',
        baseRevision: base, requestId: exchangeForm.requestId.trim() || 'return-' + documentRef.current.id + '-' + base,
        party: exchangeForm.party.trim() || undefined, filename: file.name,
        contentBase64: toBase64(new Uint8Array(await file.arrayBuffer())) })
      if (alive.current) setExchanges(state => ({ ...state, receipt: result.receipt }))
    })
    const adoptReturn = () => act(async () => {
      const receipt = exchanges.receipt
      if (!receipt) throw new Error('先登记回稿')
      if (dirtyRef.current) throw new Error('当前原稿有未保存编辑：请先保存或放弃，再确认采用（不静默刷新）')
      const result = await api('exchanges-received', { documentId: documentRef.current.id, mode: 'adopt',
        exchangeId: receipt.id, expectedRevision: documentRef.current.revision })
      if (alive.current) setNotice('已确认采用回稿 · 新版本 r' + result.revision + '（旧版保历史；请手动重开文书载入新版本）')
    })
    const relinkReturn = () => act(async () => {
      const receipt = exchanges.receipt
      if (!receipt) throw new Error('先登记回稿')
      const base = Number(exchangeForm.baseRevision)
      if (!Number.isSafeInteger(base) || base < 1) throw new Error('先填新基版 revision')
      const result = await api('exchanges-relink', { exchangeId: receipt.id, baseRevision: base,
        requestId: 'relink-' + receipt.id + '-' + base, reason: '侧栏改关联' })
      if (alive.current) setExchanges(state => ({ ...state, receipt: result.receipt }))
      if (alive.current) setNotice('已改关联到基版 r' + base + '（两份物理文书字节均未改动）')
    })
    const refreshExchanges = async () => {
      if (!documentRef.current) return
      const result = await api('exchanges-list?documentId=' + encodeURIComponent(documentRef.current.id))
      if (alive.current) setExchanges(state => ({ ...state, items: result.items || [] }))
    }
    // P03-W03 A0111：条款沿革——选中文本查历史；每条显示作者/日期/源版并可跳源
    // （跳源=下载该来源的精确物理文件字节，不悄跳现版）。
    const queryClauseHistory = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const result = await api('clause-history', { documentId: documentRef.current.id, clauseText: historyQuery.text,
        expectedRevision: documentRef.current.revision })
      if (alive.current) setHistoryQuery(state => ({ ...state, result, source: null }))
    })
    const openHistorySource = async round => {
      const entry = (round.reasons || []).find(row => row.source)
      if (!entry) throw new Error('该条没有可跳的来源记录')
      const result = await api('clause-history/source', { documentId: documentRef.current.id, versionId: entry.source.versionId,
        kind: entry.source.kind, id: entry.source.id, hash: entry.source.hash })
      const blob = new Blob([fromBase64(result.physical.contentBase64)], { type: MIME }), url = URL.createObjectURL(blob), anchor = document.createElement('a')
      anchor.href = url; anchor.download = (result.version.id || '来源') + '.docx'; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
      if (alive.current) setHistoryQuery(state => ({ ...state, source: result.version }))
    }
    // P03-W03 A0112：对方 markup 区——清单拉取、逐条 hold/接受/拒绝、整批决定；
    // 两窗口同 revision 批决定仅一成功（另一窗 409 具名显示，dirty 原稿保留）。
    const refreshMarkup = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const result = await api('markup-list?documentId=' + encodeURIComponent(documentRef.current.id))
      if (alive.current) { setMarkupItems(result.revisions || []); setMarkupDecide({}) }
    })
    const setMarkupDecision = (id, decision) => setMarkupDecide(state => ({ ...state, [id]: decision }))
    const decideMarkup = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const items = Object.entries(markupDecide).map(([id, decision]) => ({ id, decision }))
      if (!items.length) throw new Error('先为至少一条修订选择处置')
      const result = await api('markup-decide', { documentId: documentRef.current.id, baseRevision: documentRef.current.revision, items })
      await open(documentRef.current.id, true)
      if (alive.current) setNotice('markup 决定已提交 · r' + result.revision + '（接受 ' + result.counts.accepted + ' · 拒绝 ' + result.counts.rejected + ' · 保留 ' + result.counts.held + '）')
    })
    // P03-W03 A0113：提案区——register/conflicts/apply；superseded 与 rejected 分色；
    // 应用失败提案仍 prepared，前一批 open_items 仍可查看（status 视图）。
    const refreshRegistry = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const result = await api('proposals-status?documentId=' + encodeURIComponent(documentRef.current.id))
      if (alive.current) setRegistry(state => ({ ...state, status: result }))
    })
    const registerProposals = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const form = registry.form
      const result = await api('proposals-register', { documentId: documentRef.current.id, baseRevision: documentRef.current.revision,
        items: [{ kind: 'phrase', target: form.target, before: form.before, after: form.after, reason: form.reason }] })
      await refreshRegistry()
      if (alive.current) setNotice('已登记提案批次 ' + result.batchId + (result.superseded.length ? '（取代旧项 ' + result.superseded.length + ' 条）' : ''))
    })
    const applyProposals = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      if (dirtyRef.current) throw new Error('当前原稿有未保存编辑：请先保存或放弃，再成套应用')
      const batchId = registry.status?.batchId
      const result = await api('proposals-apply', { documentId: documentRef.current.id, baseRevision: documentRef.current.revision, ...(batchId ? { batchId } : {}) })
      await refreshRegistry()
      if (alive.current) setNotice('提案已成套应用 · r' + result.revision + '（applied_native_pending）')
    })
    // P03-W07（A0155）：选区五件动作——运行逻辑在模块级 createSelectionToolRunner
    //（可注入驱动），DocsPage 只接线：快照读 useSelectionSafe、通道 onAskAgent（现
    // Pi）、状态落 setSelectionTool。结果卡来自请求返回的结构对象（探针/宿主直返）
    // 或 selectionResult prop（Agent 会话面回传，同 changePreview 通道形态）。
    const selectionRunner = useRef(null)
    if (!selectionRunner.current) selectionRunner.current = createSelectionToolRunner({
      askAgent: onAskAgent,
      readSnapshot: () => { const native = editor.current?.nativeApi; return native ? useSelectionSafe(native, documentRef.current) : null },
      notify: patch => { if (alive.current) setSelectionTool(state => ({ ...state, ...patch })) },
    })
    const runSelectionTool = tool => act(() => selectionRunner.current.run(tool))
    const cancelSelectionTool = () => selectionRunner.current.cancel()
    const applySelectionRewrite = () => act(() => selectionRunner.current.applyRewrite(selectionTool.result, {
      readCurrent: () => { const native = editor.current?.nativeApi; return native ? useSelectionSafe(native, documentRef.current) : null },
      notify: patch => { if (alive.current) setSelectionTool(state => ({ ...state, ...patch })) },
      entry: documentRef.current,
    }).then(applied => { if (applied && alive.current) setNotice('改写已提交 docx_edit：写入独立原生修订，可在修订审阅中接受/拒绝') }))
    // P03-W08：explain「落批注」调用点（主审改口接线）——回复目标=选区处唯一批注
    // 线程（resolveCommentThreadForSelection 纯函数解析，歧义/缺失具名不写）；写线程
    // 走现 /markup-replies 面（markup.replies 与 markup.js replyOne 同一闭包），返回
    // 统一 {id,status,reason}；接口未就绪（无当前文书）时不接线（按钮置灰）。
    const applySelectionComment = result => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const list = await api('markup-list?documentId=' + encodeURIComponent(documentRef.current.id))
      const outcome = await replySelectionComment({
        comments: list.comments || [],
        result: result ?? selectionTool.result,
        reply: async ({ thread, text }) => {
          const written = await api('markup-replies', { documentId: documentRef.current.id,
            baseRevision: documentRef.current.revision, replies: [{ thread, text }] })
          return { id: written.replies?.[0]?.id ?? thread, status: 'inserted', reason: '', revision: written.revision }
        },
      })
      if (outcome.status !== 'inserted') throw new Error(outcome.reason || '落批注未完成')
      if (alive.current) setNotice('已落批注：回复批注 #' + outcome.id + '（线程 #' + (outcome.thread ?? '?') + '）· 版本 r' + (outcome.revision ?? '?'))
    })
    // ===== P03-W10（A0144/A0182/A0153/U0298）：可交互 redline 卡动作组 --------
    const proposalIdOf = row => row.proposalId || row.id
    const editedAfterOf = row => redlineEdits[proposalIdOf(row)] ?? after(row) ?? ''
    // A0182：红线应用——applyRedline 先做 head/tail 全范围复核（Unicode 相等比较，
    // 未唯一定位/复核不通过一律不发写入），通过后经 docx_edit 写独立修订（onAskAgent
    // 通道，applySelectionRewrite 同款请求文本；expected_revision 绑定当前版本，等待
    // 期间 baseline 变更由 docx_edit 409 具名拒旧版）。
    const applyProposalRedline = row => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      if (typeof onAskAgent !== 'function') throw new Error('当前工作台尚未接入文书对话（docx_edit 通道未接线），未写入')
      const quote = before(row)
      if (!quote) throw new Error('该卡没有原文锚（插入类修订请用插入面），未写入')
      const revisionBefore = documentRef.current.revision
      const applied = await applyRedline(
        { quote, replacement: editedAfterOf(row), clauseName: row.author || '条款', expectedRevision: revisionBefore,
          ...(row.contextBefore ? { contextBefore: row.contextBefore } : {}), ...(row.contextAfter ? { contextAfter: row.contextAfter } : {}) },
        { native: () => editor.current?.nativeApi,
          apply: async (edit, revision) => {
            const request = [
              '【红线建议·应用】（用户已显式确认；写入独立 Word 原生修订，可在修订审阅中拒绝恢复）',
              '文书 ' + documentRef.current.id + '@r' + revision,
              '用 docx_edit 写一条独立修订：author=juscite、expected_revision=' + revision + '，find 必须唯一命中后整段替换：',
              'find：' + JSON.stringify(edit.find),
              'replace：' + JSON.stringify(edit.replace),
              edit.context_before ? 'context_before：' + JSON.stringify(edit.context_before) : '',
              edit.context_after ? 'context_after：' + JSON.stringify(edit.context_after) : '',
            ].filter(Boolean).join('\n')
            const reply = await onAskAgent(request)
            const payload = reply && typeof reply === 'object' ? (reply.payload && typeof reply.payload === 'object' ? reply.payload : reply) : null
            if (!payload || payload.revision === undefined) throw new Error('docx_edit 通道未返回真实版本（未确认写入；请在修订审阅核对）')
            return payload
          } })
      await refreshTracked()
      if (alive.current) setNotice('建议已提交 docx_edit（r' + (applied?.revision ?? '?') + '）：写入独立原生修订，仍待决直到真接受/拒绝')
      return applied
    })
    // U0298：逐条重生成——只更新本卡草稿（redlineEdits 按 proposalId 分键），其他卡
    // 律师已编辑值不受影响（重生成不覆盖律师编辑）。
    const regenProposal = row => act(async () => {
      if (typeof onAskAgent !== 'function') throw new Error('当前工作台尚未接入文书对话，无法重生成')
      const quote = before(row)
      if (!quote) throw new Error('该卡没有原文锚，无法重生成')
      const edited = editedAfterOf(row)
      const request = [
        '【建议重生成】（只产出新建议文本，不写原件；应用仍须用户显式点击）',
        '文书 ' + (documentRef.current?.id ?? '未记录') + '@r' + (documentRef.current?.revision ?? '?'),
        '原文：' + JSON.stringify(quote),
        edited ? '律师已手改当前建议（重生成请参考其意图，不直接沿用旧建议）：' + JSON.stringify(edited) : '当前无手改建议。',
        '输出契约：rewrite{before,after,reason}（契约全文见 docx_clause_fix/references/selection-tools.md）',
      ].join('\n')
      const reply = await onAskAgent(request)
      const payload = reply && typeof reply === 'object' ? (reply.payload && typeof reply.payload === 'object' ? reply.payload : reply) : null
      if (!payload || typeof payload.after !== 'string') throw new Error('重生成未返回结构结果（结构结果卡经 Agent 会话面回传后在此显示；本卡草稿未改动）')
      if (alive.current) setRedlineEdits(state => ({ ...state, [proposalIdOf(row)]: payload.after }))
      if (alive.current) setNotice('已重生成本卡建议草稿：其他卡的律师编辑不受影响；应用仍须显式点击')
    })
    // U0298：定位走 W07 findRanges——按原文锚定位（歧义/未找到具名提示，不选首项）。
    const locateProposalText = row => act(() => {
      if (!editor.current?.nativeApi) throw new Error('先打开文书')
      const quote = before(row)
      if (!quote) throw new Error('该卡没有原文锚，无法定位')
      const query = quote.length > 255 || /[\r\n]/.test(quote) ? headWindow(quote.split(/\r\n|\r|\n/)[0] ?? quote) : quote
      const located = findRanges(editor.current.nativeApi, query)
      if (located.status !== 'found') {
        const reason = located.status === 'ambiguous' ? '原文出现 ' + located.candidates.length + ' 处，未唯一定位（不选首项）' : '原文未找到（可能已被其他修订改动）'
        if (alive.current) setNotice('定位失败：' + reason + '——只出意见卡，不写入')
        return { status: located.status }
      }
      if (typeof located.range?.Select === 'function') located.range.Select()
      if (alive.current) setNotice('已定位到原文（' + (located.scope || 'body') + '）')
      return { status: 'found' }
    })
    // A0144：SaveAsClause——把卡当前（可编辑后）文本显式存入 docs 条款库
    //（docx_clauses），来源 ID/版冻结；不自动进 playbook（回执卡另给显式按钮）。
    const saveAsClauseCard = row => act(async () => {
      const body = editedAfterOf(row)
      if (!body || !body.trim()) throw new Error('卡内建议文本为空，未保存')
      const result = await api('clauses/create', { title: (documentRef.current?.title || '条款') + ' · ' + new Date().toISOString().slice(0, 10),
        body, sourceDocumentId: documentRef.current?.id ?? '', sourceRevision: documentRef.current?.revision ?? null })
      if (alive.current) setClauseSaved(result)
      if (alive.current) setNotice('已存条款库：' + result.clauseKey + '（可再显式追加 playbook）')
      return result
    })
    const appendClauseToPlaybook = clause => act(async () => {
      if (!clause?.id) throw new Error('先保存条款再追加 playbook')
      const result = await apiCases('contract-reviews/append-playbook', { clauseId: clause.id, clauseKey: clause.clauseKey,
        edited: clause.body, priority: clause.priority === 'dealBreaker' ? 'dealBreaker' : 'fallback',
        sourceDocumentId: clause.sourceDocumentId ?? '', sourceRevision: clause.sourceRevision ?? null })
      if (alive.current) setNotice('已追加 playbook（' + result.appended + ' 条新增' + (result.skipped ? '，' + result.skipped + ' 条重复跳过' : '') + '）：来源与版本已随条目保存')
      return result
    })
    // A0144：质量反馈——👍/👎 只反馈，与接受/拒绝完全独立（dislike 不自动 reject）；
    // 失败把该卡反馈态置 unsaved（卡内显示未保存，不假 noted）。
    const sendCardFeedback = async (row, rating) => {
      const reviewId = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jc.lastReviewId') : null
      if (!reviewId) { if (alive.current) setRedlineFeedback(state => ({ ...state, [proposalIdOf(row)]: 'unsaved' })); throw new Error('当前没有关联审查任务（先在 cases 发起审查）；反馈未保存') }
      try {
        const result = await apiCases('contract-reviews/feedback', { reviewId, proposalId: proposalIdOf(row), rating, note: cardNote[proposalIdOf(row)] ?? '' })
        if (alive.current) setRedlineFeedback(state => ({ ...state, [proposalIdOf(row)]: 'saved' }))
        return result
      } catch (failure) {
        if (alive.current) setRedlineFeedback(state => ({ ...state, [proposalIdOf(row)]: 'unsaved' }))
        throw failure
      }
    }
    // A0144：内部策略备注——cases 私有字段（不进外发 DOCX/ZIP，P03-W52 打包剥离）；
    // 失败显示未保存。
    const saveCardNote = async row => {
      const reviewId = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('jc.lastReviewId') : null
      const note = (cardNote[proposalIdOf(row)] ?? '').trim()
      if (!reviewId || !note) { if (alive.current) setRedlineFeedback(state => ({ ...state, [proposalIdOf(row) + ':note']: 'unsaved' })); throw new Error(!reviewId ? '当前没有关联审查任务；备注未保存' : '备注内容为空，未保存') }
      try {
        const result = await apiCases('contract-reviews/internal-note', { reviewId, note: '【' + proposalIdOf(row) + '】' + note })
        if (alive.current) setRedlineFeedback(state => ({ ...state, [proposalIdOf(row) + ':note']: 'saved' }))
        return result
      } catch (failure) {
        if (alive.current) setRedlineFeedback(state => ({ ...state, [proposalIdOf(row) + ':note']: 'unsaved' }))
        throw failure
      }
    }
    // A0153：梯级插入——richInsert 把选中梯级写为独立 native 待决修订（可单独拒绝）；
    // 锚=当前精确选区（A0153：预览后插入当前精确选区/条款位置）；dealBreaker 在
    // ladderCard 已灰置不触发。
    const insertRung = clause => act(async rung => {
      if (!documentRef.current) throw new Error('先打开文书')
      if (!rung?.text) throw new Error('梯级文本为空，未插入')
      const selection = useSelectionSafe(editor.current?.nativeApi, documentRef.current)
      if (!selection?.text) throw new Error('先在正文中选中插入锚段（梯级插入锚定当前选区），未插入')
      setLadderBusy(true)
      try {
        const result = await richInsert(editor.current?.nativeApi, { name: clause.title || '条款', body: rung.text, anchor: selection.text }, { save: save })
        if (alive.current) setNotice('梯级已插入为独立原生修订（' + result.inserted + ' 段）：仍待决，可在修订审阅单独拒绝')
        return result
      } finally { if (alive.current) setLadderBusy(false) }
    })
    // P03-W07：Agent 会话面回传的结构结果卡（同 changePreview prop 通道形态；
    // 宿主接线归 Agent 会话面——本包只接 prop 渲染，不建第二模型/路由）。
    useEffect(() => {
      if (!selectionResult) return
      setSelectionTool(state => ({ ...state, busy: false, result: selectionResult }))
    }, [selectionResult])
    // P03-W07：选区响应面——500ms 轮询读选区快照（读失败置 null 不沿用旧值；
    // 无选区面板隐藏）。只在文本/锚/版本变化时落新对象，避免常驻重渲染。
    useEffect(() => {
      const poll = setInterval(() => {
        const native = editor.current?.nativeApi
        if (!native) { setSelectionLive(null); return }
        const next = useSelectionSafe(native, documentRef.current)
        setSelectionLive(previous => (previous && next && previous.documentId === next.documentId && previous.revision === next.revision && previous.text === next.text && previous.anchor === next.anchor) ? previous : next)
      }, 500)
      if (poll && poll.unref) poll.unref()
      return () => clearInterval(poll)
    }, [])
    // P03-W02 C029：对比参考版本——先保存未保存编辑（读当前已保存版本字节），再选
    // 参考 DOCX；按次创建可取消 worker，compareDocuments+getRevisions 出预览；版本
    // 或参考改变即作废（renderComparePanel 按 currentRevision 校验）。
    const cancelCompare = () => { try { compareWorker.current?.terminate() } catch { } compareWorker.current = null; if (alive.current) setCompare(state => ({ ...state, running: false, notice: '比较已取消，无结果保留' })) }
    // P02-W01：模板批处理动作（上传数据表→列映射→开始生成→逐行状态/重试/停止）。
    const batchTemplateRef = template => ({ templateId: template.id, templateRevision: template.revision, documentId: template.docx_document_id || '', documentRevision: template.source_revision })
    const batchUpload = file => act(async () => {
      const template = templates.find(row => row.id === batch.templateId)
      if (!template) throw new Error('先选择一个 DOCX 模板')
      const result = await api('template-batches/read', { templateRef: batchTemplateRef(template), filename: file.name,
        contentBase64: toBase64(new Uint8Array(await file.arrayBuffer())), encoding: batch.encoding })
      if (alive.current) setBatch(state => ({ ...state, phase: 'mapping', read: result, mapping: result.mapping, preview: null,
        notice: '已读取 ' + result.rows.length + ' 行（自动匹配完成，请核对列映射' + (result.remembered ? ' · 已复用上次映射' : '') + '）' }))
    })
    const batchSetMapping = (fieldKey, column) => setBatch(state => ({ ...state, mapping: { ...state.mapping, [fieldKey]: column || null } }))
    const batchPreview = () => act(async () => {
      const read = batch.read
      if (!read || !read.rows.length) throw new Error('先导入数据表')
      const first = read.rows[0]
      const result = await api('template-batches/preview', { templateRef: read.template, columns: read.columns, mapping: batch.mapping, row: { row: first.row, values: first.values } })
      if (alive.current) setBatch(state => ({ ...state, preview: result, notice: '首行预览完成（' + result.engine + '）· 缺项 ' + result.missing.length + ' 个' }))
    })
    const pollBatch = async id => {
      const result = await api('template-batches/get?id=' + encodeURIComponent(id))
      if (!alive.current) return
      setBatch(state => ({ ...state, batchStatus: result.batch.status, rows: result.rows, phase: result.batch.status === 'running' ? 'running' : state.phase }))
      if (result.batch.status === 'running') setTimeout(() => { if (alive.current) pollBatch(id) }, 800)
    }
    const batchStart = () => act(async () => {
      const read = batch.read
      if (!read) throw new Error('先导入数据表')
      const created = await api('template-batches/create', { caseId: current?.case_id || '', templateRef: read.template,
        columns: read.columns, mapping: batch.mapping, rows: read.rows, source: read.source })
      const started = await api('template-batches/start', { id: created.id, mode: 'all' })
      if (alive.current) setBatch(state => ({ ...state, phase: 'running', batchId: created.id, notice: '批次已开始 · ' + started.started + ' 行' }))
      pollBatch(created.id)
    })
    const batchRetry = () => act(async () => {
      if (!batch.batchId) throw new Error('还没有批次')
      const started = await api('template-batches/start', { id: batch.batchId, mode: 'failed' })
      if (alive.current) setBatch(state => ({ ...state, phase: 'running', notice: '只重试失败行 · ' + started.started + ' 行（已成功行不重造）' }))
      pollBatch(batch.batchId)
    })
    const batchCancel = () => act(async () => {
      if (!batch.batchId) throw new Error('还没有批次')
      await api('template-batches/cancel', { id: batch.batchId })
      if (alive.current) setBatch(state => ({ ...state, notice: '已请求停止：未开始行不再跑，在跑行不登记结果，成功行保留' }))
      pollBatch(batch.batchId)
    })
    const batchDownload = row => act(async () => {
      if (!row.documentId) throw new Error('该行没有产物')
      const result = await fetchDocxOpen(row.documentId, row.revision)
      const blob = new Blob([fromBase64(result.contentBase64)], { type: MIME }), url = URL.createObjectURL(blob), anchor = document.createElement('a')
      anchor.href = url; anchor.download = result.filename || ('批次行 ' + row.row + '.docx'); anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
    })
    const runCompare = file => act(async () => {
      const entry = documentRef.current
      if (!entry) throw new Error('先打开文书')
      if (dirtyRef.current) await save()
      const base = await fetchDocxOpen(entry.id, entry.revision)
      if (alive.current) setCompare(state => ({ ...state, running: true, otherName: file.name, documentTitle: entry.title, baseRevision: base.revision, currentRevision: entry.revision, preview: null, notice: '', limitation: '覆盖范围：正文/页眉脚/脚注尾注的 Word 原生修订；仅格式差异或带既有修订的输入，结果只反映文字与修订面，不冒称格式比较。' }))
      try {
        const worker = await createWorkerDocxodus({ wasmBasePath: new URL('vendor/docxodus/dist/wasm/', assetBase).href, requestTimeoutMs: 180000 })
        compareWorker.current = worker
        const redline = await worker.compareDocuments(fromBase64(base.contentBase64), new Uint8Array(await file.arrayBuffer()), { authorName: 'juscite' })
        const revisions = await worker.getRevisions(redline)
        worker.terminate()
        if (!compareWorker.current || compareWorker.current !== worker) return
        compareWorker.current = null
        if (alive.current) setCompare(state => ({ ...state, running: false, preview: { revisions, redlineBase64: toBase64(redline) }, currentRevision: documentRef.current?.revision ?? base.revision }))
      } catch (failure) { cancelCompare(); throw failure }
    })
    const compareReference = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      if (dirtyRef.current) await save()
      compareInput.current.click()
    })
    const saveCompareResult = openAfter => act(async () => {
      if (!compare.preview || !documentRef.current) throw new Error('先比较再另存')
      if (documentRef.current.revision !== compare.currentRevision) throw new Error('当前版本已变化，预览作废——请重新比较')
      const result = await api('compare', { documentId: documentRef.current.id, baseRevision: compare.baseRevision,
        otherName: compare.otherName, otherBytes: compare.preview.redlineBase64 })
      await refresh()
      if (openAfter) await open(result.result.documentId, true)
      if (alive.current) setNotice('比较红线已另存为新文书 ' + result.result.documentId + '（两份输入未改动）')
    })
    // P03-W50（A1027）：格式规范化——保存当前稿后选参考 DOCX，与 scope 一起交
    // /format/reference；结果入库副本（原件不覆盖），提示与原件差异；失败走 act
    // 具名错误且原件不动。
    const pickReferenceFormat = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      if (dirtyRef.current) await save()
      refFormatInput.current.click()
    })
    const runReferenceFormat = file => act(async () => {
      const entry = documentRef.current
      if (!entry) throw new Error('先打开文书')
      const result = await api('format/reference', { documentId: entry.id, expected_revision: entry.revision,
        reference_base64: toBase64(new Uint8Array(await file.arrayBuffer())), scope: refFormat.scope.trim() || 'all' })
      await refresh()
      if (alive.current) {
        setRefFormat(state => ({ ...state, name: file.name, result }))
        const sections = result.sections || {}, changes = result.changes || {}
        setNotice('已按参考格式对齐 section ' + JSON.stringify(sections.selected ?? [])
          + '（页面节 ' + (changes.page_sections_aligned ?? 0) + ' · 页眉 ' + (changes.headers_copied ?? 0)
          + ' · 页脚 ' + (changes.footers_copied ?? 0) + '）；原件未动，结果已入库副本 '
          + (result.document_id || '') + '，请对照检查与原件差异。')
      }
    })
    // P03-W50（A0969）：补丁预览「本次决定」默认裁决面——POST /v1/approvals/{id}
    // allow/deny；批准后的执行由 Agent 侧走现有 docx_edit（宿主可注入
    // onPatchDecision 覆盖）。历史授权不跳过本决定。
    const defaultPatchDecision = (action, preview) => act(async () => {
      if (!preview || typeof preview.approvalId !== 'string' || preview.approvalId === '') throw new Error('本次预览未绑定审批，无法裁决')
      const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/approvals/' + encodeURIComponent(preview.approvalId), 'POST', JSON.stringify({ decision: action }))
      const value = JSON.parse(response.body || '{}')
      if (!response.ok) throw new Error(value.message || value.error || '审批裁决未完成')
      if (alive.current) setNotice('补丁预览已' + (action === 'allow' ? '批准' : '取消') + '（本次决定）· ' + preview.approvalId)
    })
    async function save() {
      if (!editor.current || !documentRef.current) return
      if (savePromise.current) return savePromise.current
      savePromise.current = (async () => {
        const entry = documentRef.current, sequence = changeSequence.current
        const kind = editor.current.kind || officeKindOf(entry.title)
        const bytes = await editor.current.save()
        // P09-W05 A0100：收到编辑器回传二进制后先验证实际容器（ZIP 头）再交服务端核
        // 容器类型（[Content_Types].xml）与源 revision；不过 409 / 格式不符不写同主档。
        if (!zipMagicOk(bytes)) throw new Error('编辑器返回的不是有效 Office 容器（ZIP 头缺失），已拒绝保存，原主档未改')
        const result = await api('docx/save', { documentId: entry.id, expectedRevision: entry.revision, contentBase64: toBase64(bytes), expectedFormat: kind })
        documentRef.current = result.document || { ...entry, revision: result.revision }
        dirtyRef.current = changeSequence.current !== sequence
        // P13-W157：保存已落库，内存备份（salvage）作废，防旧字节盖回。
        if (changeSequence.current === sequence) salvagedBytes.current = null
        if (alive.current) { setCurrent(documentRef.current); setDirty(dirtyRef.current); setNotice('已保存 ' + kind.toUpperCase() + ' · 版本 ' + documentRef.current.revision) }
      })()
      try { return await savePromise.current } finally { savePromise.current = undefined }
    }
    useEffect(() => {
      if (!pendingIntent) return
      runApplicationIntent?.(pendingIntent, () => {
        const { id, kind, payload } = pendingIntent
        void act(async () => {
          try {
            if (kind === 'assistantAsk') {
              if (typeof payload.question !== 'string' || !payload.question.trim()) throw new Error('缺少待确认的研究问题')
              if (!onNavigateApplication?.('juscite-legal-research', { caseId }, { id: crypto.randomUUID(), kind, payload })) {
                throw new Error('法规深研入口不可用')
              }
              return
            }
            if (!['reviewContract', 'reviewPreset', 'focusClause', 'draft'].includes(kind)) throw new Error('文书页不支持此动作')
            if (typeof payload.docId !== 'string' || !payload.docId) throw new Error('未提供文书编号。可在当前文书页新建草稿。')
            if (payload.revision !== undefined && (!Number.isSafeInteger(payload.revision) || payload.revision < 1)) {
              throw new Error('文书版本无效')
            }
            const sameVersion = editor.current && documentRef.current?.id === payload.docId &&
              documentRef.current.revision === payload.revision
            if (!sameVersion) await open(payload.docId, false, payload.revision, undefined, id)
            else if (kind === 'draft') setNotice('已定位当前版本，保留未保存的编辑。')
            if (documentRef.current?.id !== payload.docId ||
                (payload.revision !== undefined && documentRef.current?.revision !== payload.revision)) {
              throw new Error('无法打开所选文书版本。可在当前文书页新建草稿。')
            }
            if (kind === 'draft' && payload.quote) {
              const text = payload.quote
              if (typeof text !== 'string' || !payload.revision || !text.trim()) throw new Error('引用版本无效')
              const located = findRanges(editor.current.nativeApi, text)
              if (located.status !== 'found' || typeof located.range?.Select !== 'function' ||
                  safeRangeText(located.range) !== text) throw new Error('原文缺失、匹配不唯一或内容已改变')
              located.range.Select()
              setNotice('已定位本版文书选区')
            }
            if (kind === 'focusClause') {
              if (typeof payload.clauseId !== 'string' || !payload.clauseId) throw new Error('缺少条款定位编号')
              const native = editor.current?.nativeApi
              const bookmark = typeof payload.bookmark === 'string' ? payload.bookmark : bookmarkNameFor(payload.clauseId)
              if (!native || goToBookmark(native, bookmark).status !== 'jumped') {
                throw new Error('本版原件未找到所选条款')
              }
            }
            if (kind === 'reviewContract' || kind === 'reviewPreset') {
              reviewIntentTarget.current?.scrollIntoView?.({ block: 'nearest' })
              setNotice('已打开待审查文书。请核对参数后提交审查。')
            }
          } finally { ackApplicationIntent?.(id) }
        })
      })
    }, [pendingIntent])
    async function open(id, discard = false, revision, sourceNote = '已打开原 DOCX', clientRequestId) {
      // P13-W157：非 Word（text_only）文书不尝试 Office 对象——具名提示即返回，零 Office 调用。
      const listRow = documents.find(row => row.id === id)
      if (listRow && listRow.source_mode === 'text_only') {
        if (alive.current) { setEditorFailure(null); setNotice('该文书为纯文本来源（无 DOCX 原件）：非 Word 模式不加载 Office 编辑器') }
        return
      }
      if (dirtyRef.current && !discard) await save()
      const previousId = documentRef.current?.id
      if (previousId && previousId !== id) invalidateDocxBytesCache(previousId)
      const seq = ++openSequence.current
      const result = await fetchDocxOpen(id, revision, api, clientRequestId)
      if (!alive.current || openSequence.current !== seq || (caseRef.current && result.document.case_id !== caseRef.current)) return
      // P13-W157：销毁旧编辑器前把最近未保存字节留在内存（salvage）——dirty 草稿不随销毁丢失。
      if (editor.current && dirtyRef.current && !discard && salvagedBytes.current === null) {
        try { salvagedBytes.current = { id, bytes: await editor.current.save() } } catch { /* 旧编辑器已不可存：保留既有备份 */ }
      }
      editor.current?.destroy(); editor.current = null
      if (documentRef.current?.id !== id) { cursor.current = '0'; setProposals([]); setHistory([]); salvagedBytes.current = null }
      setNative([]); setExternalRevision(null); setIntentBookmarks([])
      documentRef.current = result.document; setCurrent(result.document); setSelected(result.document.id)
      const salvage = salvagedBytes.current && salvagedBytes.current.id === id ? salvagedBytes.current.bytes : null
      const openKind = result.format || officeKindOf(result.document?.title)
      try {
        // P13-W157：ready 超时可由 window.__DOCX_READY_TIMEOUT_MS__ 缩短（探针/自动化驱动真实
        // 失败路径用；生产缺省 60 秒不变）。P09-W05：按 fileType 分 word/cell/slide 挂载。
        const readyTimeoutKnob = Number(window.__DOCX_READY_TIMEOUT_MS__)
        editor.current = await createDocxEditor({ element: mount.current, toolbar: toolbar.current,
          bytes: salvage ? new Uint8Array(salvage) : fromBase64(result.contentBase64), filename: result.document.title,
          assetBase, fileType: openKind, readyTimeoutMs: Number.isFinite(readyTimeoutKnob) && readyTimeoutKnob > 0 ? readyTimeoutKnob : 60000,
          onChange: changed, onChanges: value => { if (alive.current) setNative([...value.items]) }, onError: failure => { if (alive.current) setError(failure.message) } })
      } catch (failure) {
        // P13-W157：挂载失败分类具名 → 失败回退视图接管（重试/下载现原件/返回工作台），
        // 不再只走笼统 onError；内存备份保留，重试成功后带回。
        if (alive.current) setEditorFailure({ code: failure.code || 'document_open_failed', detail: failure.detail || failure.message, documentId: id })
        return
      }
      setEditorFailure(null)
      dirtyRef.current = false; setDirty(false); setMode('editing')
      if (salvage) { salvagedBytes.current = null; changed(); sourceNote += '（已带回重开前未保存草稿，保存后落库）' }
      setNotice(openKind === 'docx' ? sourceNote : '已按 ' + OFFICE_LABELS[openKind] + '（' + officeFileTypeOf(openKind) + '）打开 · 保存前校验容器与 revision')
      refreshRenditions().catch(() => {})
      refreshDeliveries().catch(() => {})
      refreshServiceProposals().catch(() => {})
      // P01-W14：打开文书后刷新上下文文件列表（撤权的上下文不再出现）。
      api('documents/context?id=' + encodeURIComponent(id)).then(result => { if (alive.current) setContexts(result.contexts || []) }).catch(() => {})
      if (alive.current) setPreview({})
      // P03-W04：打开文书即拉 Word 修订清单并按 changeId 批量水合侧栏旧卡状态。
      refreshTracked().catch(() => {})
      hydrateStatuses().catch(() => {})
      // P04-W52：打开文书顺带拉关联审查的分诊结论（无关联静默清空）。
      refreshTriageMarks().catch(() => {})
      // P03-W13：打开文书顺带检测上次未结束的外部编辑会话（recoveryPane 数据面）。
      refreshExternalEditSessions().catch(() => {})
      // P03-W09：重开/回稿即读审查快照恢复预览（stale 判定在路由侧按基版比对）与待处理复核请求。
      readReviewSnapshotState().catch(() => {})
      refreshChangeRequests().catch(() => {})
    }
    async function saveAsCopy() {
      if (!editor.current || !documentRef.current) return
      const kind = editor.current.kind || officeKindOf(documentRef.current.title)
      const bytes = await editor.current.save()
      if (!zipMagicOk(bytes)) throw new Error('编辑器返回的不是有效 Office 容器（ZIP 头缺失），未另存')
      const baseTitle = (documentRef.current.title || '文书').replace(/\.(docx|xlsx|pptx)$/i, '')
      const result = await api('docx/import', { filename: baseTitle + '（本地副本）.' + kind, contentBase64: toBase64(bytes) })
      await refresh()
      await open(result.document.id, true)
      if (alive.current) setNotice('已另存为本地副本 · 版本 ' + result.document.revision)
    }
    // P09-W05 A0100：冻结当前编辑选区并随聊天消息发附件/locator；编辑器不可用或无选区
    // 具名失败，不假成功。回跳前按冻结快照核版本与选区是否仍一致。
    const freezeSelectionAndAttach = () => act(async () => {
      if (!editor.current || !documentRef.current) throw new Error('先打开文书并载入编辑器（编辑器不可用时仅只读，不假称可引用选区）')
      const snapshot = editor.current.freezeSelection?.(documentRef.current)
      if (!snapshot) throw new Error('当前编辑器不支持冻结选区')
      const attachment = buildChatAttachment(snapshot, '请基于冻结选区回答')
      setFrozenSelection({ ...snapshot, attachment })
      if (typeof onAskAgent === 'function') await onAskAgent(attachment)
      if (alive.current) setNotice('已冻结选区并作为聊天附件发送（locator 绑定 r' + (snapshot.revision ?? '?') + '）')
    })
    const locateFrozenSelection = () => act(async () => {
      if (!frozenSelection) throw new Error('没有冻结选区')
      const live = editor.current?.freezeSelection?.(documentRef.current)
      const conflict = verifyFrozenLocator(frozenSelection, documentRef.current, live)
      if (conflict) throw new Error('回跳定位冲突：' + conflict + '（未跳转，不假称定位正确）')
      const locator = frozenSelection.locator
      if (locator.type === 'docx' && typeof editor.current?.nativeApi === 'function') {
        const located = findRanges(editor.current.nativeApi, frozenSelection.text || '')
        if (!located || located.status !== 'found' || typeof located.range?.Select !== 'function') throw new Error('Word 选区已无法唯一回跳')
        located.range.Select()
      } else if (locator.type === 'xlsx' && typeof editor.current?.nativeApi === 'function') {
        const api = editor.current.nativeApi()
        if (typeof api.asc_selectRange === 'function' && locator.range) api.asc_selectRange(locator.range)
      }
      if (alive.current) setNotice('已定位到冻结选区（' + (locator.type === 'xlsx' ? (locator.sheet + '!' + locator.range) : locator.type === 'pptx' ? ('第' + locator.slide + '页 ' + (locator.object || locator.text || '')) : 'Word 选区') + '）')
    })
    // P03-W13：外部编辑会话检测与恢复/丢弃动作（A0178 recovery UX 数据面）。
    const refreshExternalEditSessions = async () => {
      if (!documentRef.current) return
      const result = await api('external-edit/status?documentId=' + encodeURIComponent(documentRef.current.id))
      if (alive.current) setExtSessions(result.sessions || [])
    }
    const recoverExternalSession = row => act(async () => {
      await api('external-edit/recover', { id: row.id })
      await refreshExternalEditSessions()
      await open(documentRef.current.id, true)
      if (alive.current) setNotice('已恢复会话：只载入已保存内容；副本中尚未回库的修改仍由观察器继续接管')
    })
    const discardExternalSession = row => act(async () => {
      await api('external-edit/finish', { id: row.id, discard: true })
      await refreshExternalEditSessions()
      if (alive.current) setNotice('已丢弃外部编辑副本（文档版本不受影响）')
    })
    // P13-W157：回退页「下载现原件」——走现 docx/open 原件链出 Blob 下载（与
    // downloadTurnFinal/batchDownload 同款）。施工单括注的 /api/juscite-docs/export
    // 路由按 renderId 导出渲染稿、不接文书原件，故按现实现取 docx/open 通道（回传记账）。
    const downloadOriginal = documentId => act(async () => {
      const result = await fetchDocxOpen(documentId)
      const blob = new Blob([fromBase64(result.contentBase64)], { type: MIME }), url = URL.createObjectURL(blob), anchor = document.createElement('a')
      anchor.href = url; anchor.download = result.filename || (documentRef.current?.title || '文书') + '.docx'; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
      if (alive.current) setNotice('已下载现原件 ' + (result.filename || documentId))
    })
    // P13-W157：回退页「重试」——沿现挂载序列重跑 open（不清 dirty 草稿；内存备份带回）。
    const retryEditorMount = () => act(async () => {
      if (!editorFailure || !editorFailure.documentId) throw new Error('没有可重试的文书')
      await open(editorFailure.documentId, false)
    })
    async function receive() {
      if (!editor.current || !documentRef.current || operation.current || savePromise.current) return
      operation.current = true
      try {
        const result = await api('docx/changes?documentId=' + encodeURIComponent(documentRef.current.id) + '&after=' + encodeURIComponent(cursor.current))
        const incomingRevision = Math.max(documentRef.current.revision, result.revision || 0, ...(result.items || []).map(row => Number(row.revision) || 0))
        if (incomingRevision > documentRef.current.revision) {
          if (dirtyRef.current) {
            setExternalRevision(incomingRevision)
            setError('Agent 已保存更新版本。本地还有未保存编辑，可「另存为副本」保留本地内容，或载入最新版本。')
          } else await open(documentRef.current.id)
          // P01-W12：轮询里版本变化即刷新 rendition 状态——已存失败显示重试入口。
          refreshRenditions().catch(() => {})
        }
        for (const row of result.items || []) {
          if (!alive.current) return
          setProposals(rows => [...rows.filter(old => old.id !== row.id), row])
        }
        if (result.cursor !== undefined) cursor.current = result.cursor
        // P02-W10：轮询里顺带拉提案服务待建议（静默失败不扰主轮询）。
        refreshServiceProposals().catch(() => {})
      } finally { operation.current = false }
    }
    useEffect(() => {
      alive.current = true
      refreshStaged().catch(failure => { if (alive.current) setError(failure.message) })
      refreshTemplates().catch(failure => { if (alive.current) setError(failure.message) })
      refreshOffice().catch(() => { if (alive.current) setOffice({ candidates: [], counts: { available: 0, available_unverified: 0, incompatible: 0 }, reason: 'LibreOffice 检测不可用', download_url: 'https://www.libreoffice.org/' }) })
      const poll = setInterval(() => { receive().catch(failure => { if (alive.current) setError(failure.message) }) }, 500)
      const stagePoll = setInterval(() => { refreshStaged().catch(() => {}) }, 2000)
      // P03-W02：结构提案列表轮询（与交付/提案服务同款静默失败）。
      const structuralPoll = setInterval(() => { refreshStructural().catch(() => {}) }, 2000)
      // P01-W10：本会话启动的 OCR 作业轮询（running → 终态，作业卡片就地更新）。
      const ocrPoll = setInterval(() => {
        for (const id of [...runningOcr.current]) {
          api('ocr/status?id=' + encodeURIComponent(id)).then(result => {
            if (!alive.current) return
            if (result.job && result.job.status !== 'running') runningOcr.current.delete(id)
            patchJob(id, { status: result.job?.status ?? 'unknown' })
          }).catch(() => { runningOcr.current.delete(id) })
        }
      }, 2000)
      const autosave = setInterval(() => { if (dirtyRef.current && !operation.current) save().catch(failure => { if (alive.current) setError(failure.message) }) }, 30000)
      // P03-W13（A0167）：5 秒停顿计时器与 30s 周期/blur 并联（同一 dirty/operation
      // 条件；输入经 changed() 重置计时；失败/409 保本地字与 dirty 提示）。
      idleSave.current = scheduleIdleSave({ isDirty: () => dirtyRef.current, isBusy: () => operation.current || Boolean(savePromise.current),
        save: () => save(), onError: failure => { if (alive.current) setError(failure.message) } })
      const blur = () => { if (dirtyRef.current && !operation.current) save().catch(failure => { if (alive.current) setError(failure.message) }) }
      const beforeUnload = event => { if (dirtyRef.current) { event.preventDefault(); event.returnValue = '' } }
      window.addEventListener('blur', blur); window.addEventListener('beforeunload', beforeUnload)
      return () => { alive.current = false; clearInterval(poll); clearInterval(stagePoll); clearInterval(structuralPoll); clearInterval(ocrPoll); clearInterval(autosave); if (idleSave.current) idleSave.current.cancel(); if (salvageTimer.current) { clearTimeout(salvageTimer.current); salvageTimer.current = null } salvagedBytes.current = null; window.removeEventListener('blur', blur); window.removeEventListener('beforeunload', beforeUnload); cancelCompare(); invalidateDocxBytesCache(documentRef.current?.id); editor.current?.destroy() }
    }, [])
    async function decide(row, decision) {
      operation.current = true
      try {
        for (const id of row.nativeIds || [row.id]) await editor.current.decide(id, decision)
        changed(); await save()
        const sourceIds = [row.id, row.sourceIds?.wordIdInsert, row.sourceIds?.wordIdDelete, ...(row.sourceIds?.wordIdOther || [])]
        const candidates = proposals.filter(item => item.id === row.proposalId || (item.changeIds || item.change_ids || []).some(id => sourceIds.includes(String(id))))
        const proposal = candidates.length === 1 ? candidates[0] : undefined
        if (proposal) {
          await api('docx/changes/ack', { documentId: documentRef.current.id, id: proposal.id, status: decision === 'accept' ? 'accepted' : 'rejected', revision: documentRef.current.revision, changeIds: proposal.changeIds || proposal.change_ids })
          setProposals(rows => rows.map(item => item.id === proposal.id ? { ...item, status: decision === 'accept' ? 'accepted' : 'rejected' } : item))
        }
        setHistory(rows => [...rows, { ...row, decision }])
      } finally { operation.current = false }
    }
    // P01-W11：模板暂存动作与 LibreOffice 缺件官方引导（固定官网 URL，不沿 vendor 地址）。
    const stageStatusText = row => ({ staged: '待解析', ready: '解析完成', error: '解析失败', committed: '已采纳 · 来源 r' + row.material_revision, discarded: '已被新上传替换' }[row.status] || row.status)
    const stageUpload = file => act(async () => { await api('templates/stage', { filename: file.name, contentBase64: toBase64(new Uint8Array(await file.arrayBuffer())) }); await refreshStaged() })
    const stageRetry = row => act(async () => { await api('templates/stage/retry', { id: row.id }); await refreshStaged() })
    const stageRemove = row => act(async () => { await api('templates/stage/remove', { id: row.id }); await refreshStaged() })
    const stageCommit = row => act(async () => { await api('templates/stage/commit', { id: row.id }); await refreshStaged(); await refreshTemplates() })
    const openOfficeDownload = () => { const url = (office && office.download_url) || 'https://www.libreoffice.org/'; if (window.dsGui && typeof window.dsGui.openExternal === 'function') window.dsGui.openExternal(url); else window.open(url, '_blank', 'noopener') }
    // P01-W10：OCR 管线动作（本机路径白名单选件，JSON 请求只传路径不传内容）+ Docling 导入。
    const localPathOf = file => { const path = window.dsGui && typeof window.dsGui.getLocalFilePath === 'function' ? window.dsGui.getLocalFilePath(file) : null; if (!path) throw new Error('无法取得本机文件路径，请从桌面文件选择器选择'); return path }
    const refreshEngines = () => api('ocr/engines').then(value => { if (alive.current) setOcrEngines(value) })
    const patchJob = (id, patch) => setOcrJobs(rows => rows.map(row => row.id === id ? { ...row, ...patch } : row))
    const startOcr = () => act(async () => {
      if (!ocrPaths.length) throw new Error('先选择要解析的文件')
      const result = await api('ocr/start', { paths: ocrPaths, mode: ocrMode })
      runningOcr.current.add(result.job.id)
      if (alive.current) { setOcrJobs(rows => [{ ...result.job, mode: ocrMode }, ...rows]); setNotice('OCR 作业已启动 · ' + result.job.id) }
    })
    const cancelOcr = job => act(async () => { const result = await api('ocr/cancel', { id: job.id }); runningOcr.current.delete(job.id); patchJob(job.id, { status: result.status }); setNotice('已取消作业，已成产物保留 · ' + job.id) })
    const loadArtifacts = job => act(async () => { const result = await api('ocr/artifacts?id=' + encodeURIComponent(job.id)); patchJob(job.id, { artifacts: result.files }) })
    const downloadArtifact = (job, name) => act(async () => {
      const result = await api('ocr/artifacts?id=' + encodeURIComponent(job.id) + '&name=' + encodeURIComponent(name))
      const blob = new Blob([result.content], { type: /\.md$/i.test(name) ? 'text/markdown' : 'application/json' }), url = URL.createObjectURL(blob), anchor = document.createElement('a')
      anchor.href = url; anchor.download = name.split('/').pop(); anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
    })
    const importDocling = file => act(async () => {
      const sourcePath = localPathOf(file)
      const stagedPath = await api('ocr/import-stage', { sourcePath })
      const report = await api('ocr/docling-import', { path: stagedPath.path })
      if (alive.current) { setDoclingReport(report); setNotice('Docling JSON 已导入 · 段落 ' + report.paragraph_count + ' · 图 ' + report.image_count) }
    })
    // P01-W12：普通 PDF——保存当前稿后用编辑器原链（document:save targetExt:'PDF'）
    // 出字节，本地下载，不回存覆盖 DOCX；PDF 不落服务端，来源版本记在提示里。
    const exportPdf = () => act(async () => {
      if (!editor.current || !documentRef.current) throw new Error('先打开文书')
      if (dirtyRef.current) await save()
      const entry = documentRef.current
      const bytes = await editor.current.save('PDF')
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })), anchor = document.createElement('a')
      anchor.href = url; anchor.download = (entry.title || '文书').replace(/\.(docx|doc)$/i, '') + '-r' + entry.revision + '.pdf'; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
      if (alive.current) setNotice('已导出 PDF（编辑器原链，所见即所得）· 来源版本 r' + entry.revision)
    })
    // P01-W12：PDF/A-2b/tagged——同一已保存 DOCX 快照传服务端 pdf-export
    // （本机 LibreOffice 真分支）；成品下载后记录来源版本；失败保可编辑稿不丢。
    const exportPdfArchive = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      if (!pdfArchive.pdfa && !pdfArchive.tagged) throw new Error('先勾选 PDF/A-2b 或 tagged（普通 PDF 用「导出 PDF」）')
      if (dirtyRef.current) await save()
      const entry = documentRef.current
      const result = await api('documents/pdf-export', { documentId: entry.id, expected_revision: entry.revision, pdfa: pdfArchive.pdfa, tagged: pdfArchive.tagged })
      await downloadRendition({ revision: result.revision, kind: result.kind })
      await refreshRenditions()
      if (alive.current) setNotice('已导出 ' + (pdfArchive.pdfa ? 'PDF/A-2b' : '') + (pdfArchive.pdfa && pdfArchive.tagged ? '+' : '') + (pdfArchive.tagged ? 'tagged' : '')
        + ' PDF · 来源版本 r' + result.revision + ' · 引擎 ' + (result.engine || 'LibreOffice'))
    })
    const retryRendition = row => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const result = await api('documents/pdf-export', { documentId: documentRef.current.id, revision: row.revision,
        pdfa: String(row.kind).includes('pdf-a'), tagged: String(row.kind).includes('tagged') })
      await refreshRenditions()
      if (alive.current) setNotice('PDF 派生重试成功 · 版本 r' + result.revision + '（' + result.kind + '）')
    })
    const renditionLabel = kind => ({ 'pdf': '普通 PDF', 'pdf-a': 'PDF/A-2b', 'pdf-tagged': 'tagged PDF', 'pdf-a+tagged': 'PDF/A-2b+tagged', 'doc-source': '原 .doc 来源' }[kind] || kind)
    // P01-W13：材料标注动作——整页底图→框选→保存用户注→查看区域图（来源版本/页/区域）；
    // 结构层按解析版本分组展示；撤权（403）只显示具名错误不出字节。
    const refreshAnnotations = async () => {
      if (!documentRef.current) return
      const result = await api('annotations/list?documentId=' + encodeURIComponent(documentRef.current.id))
      if (alive.current) setAnn(state => ({ ...state, items: result.items || [], structural: (result.structural && result.structural.groups) || [] }))
    }
    const round2 = value => Math.round(value * 100) / 100
    const loadAnnotationPage = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const result = await api('annotations/region-image?documentId=' + encodeURIComponent(documentRef.current.id) + '&page=' + ann.page)
      if (alive.current) setAnn(state => ({ ...state, pageUrl: 'data:image/png;base64,' + result.image_base64, pageSource: result.source, region: null, box: null, boxPt: null }))
      await refreshAnnotations()
    })
    const annotationPoint = (img, event) => {
      const rect = img.getBoundingClientRect()
      return { x: Math.min(Math.max(event.clientX - rect.left, 0), rect.width) / rect.width, y: Math.min(Math.max(event.clientY - rect.top, 0), rect.height) / rect.height }
    }
    const annotationMove = event => {
      if (!ann.drawing) return
      const point = annotationPoint(event.currentTarget, event)
      const drawing = ann.drawing
      setAnn(state => ({ ...state, box: { left: Math.min(drawing.x, point.x), top: Math.min(drawing.y, point.y), width: Math.abs(point.x - drawing.x), height: Math.abs(point.y - drawing.y) } }))
    }
    const annotationStart = event => {
      const point = annotationPoint(event.currentTarget, event)
      setAnn(state => ({ ...state, drawing: point, box: null, boxPt: null }))
    }
    const annotationEnd = event => {
      if (!ann.drawing) return
      const point = annotationPoint(event.currentTarget, event)
      const drawing = ann.drawing
      const source = ann.pageSource
      const box = { left: Math.min(drawing.x, point.x), top: Math.min(drawing.y, point.y), width: Math.abs(point.x - drawing.x), height: Math.abs(point.y - drawing.y) }
      const boxPt = source ? [round2(box.left * source.page_width), round2(box.top * source.page_height), round2((box.left + box.width) * source.page_width), round2((box.top + box.height) * source.page_height)] : null
      setAnn(state => ({ ...state, drawing: null, box, boxPt }))
    }
    const saveUserNote = () => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      if (!ann.boxPt) throw new Error('先在页面图上框选一个区域')
      const result = await api('annotations/create', { documentId: documentRef.current.id, page: ann.page, bbox: ann.boxPt })
      await refreshAnnotations()
      if (alive.current) setNotice('已保存用户注 ' + result.annotation.annotation_id + ' · 版本 r' + result.annotation.revision + ' · 选区 ' + JSON.stringify(result.annotation.bbox))
    })
    const viewRegionImage = row => act(async () => {
      if (!documentRef.current) throw new Error('先打开文书')
      const result = await api('annotations/region-image?documentId=' + encodeURIComponent(documentRef.current.id)
        + '&revision=' + row.revision + '&annotationId=' + encodeURIComponent(row.annotation_id))
      if (alive.current) setAnn(state => ({ ...state, region: result.images ? { empty: true, row } : { url: 'data:image/png;base64,' + result.image_base64, source: result.source } }))
    })
    const regionLocator = source => source ? '来源 r' + source.revision + ' · 第 ' + source.page + ' 页 · 选区 [' + (source.bbox || []).join(', ') + ']'
      + (source.parser_version ? ' · 解析 ' + source.parser_version : ' · 用户注') : ''
    const button = (text, callback, props = {}) => h('button', { type: 'button', disabled: busy, onClick: callback, ...props }, text)
    const before = row => row.deletedText ?? row.replacement?.deleted?.excerpt ?? ''
    const after = row => row.insertedText ?? row.replacement?.inserted?.excerpt ?? ''
    const reviewRows = groupAgentChanges(native, proposals)
    const resolvedRows = [...history, ...proposals.filter(row => ['accepted', 'rejected'].includes(row.status) && !history.some(item => item.proposalId === row.id)).map(row => ({ id: 'resolved-' + row.id, author: row.author, deletedText: row.before, insertedText: row.after, paragraphIndex: row.paragraphIndex, baseRevision: row.base_revision ?? row.revision, decision: row.status === 'accepted' ? 'accept' : 'reject' }))]
    // P04-W52（A0147）：修改卡 verdict 徽标——按卡对应提案的 changeIds 匹配 cases 分诊
    // 留档，显示建议接受/待审/建议拒绝小徽标（点击跳回 cases 审查页）；无匹配不显示，
    // 不做任何自动接受/拒绝动作。
    const verdictLabels = { accept: '建议接受', review: '待审', reject: '建议拒绝' }
    const verdictStyles = { accept: '#1a7f37', review: '#8a6d3b', reject: 'var(--ds-danger)' }
    const triageBadgeFor = row => {
      const proposal = proposals.find(item => item.id === row.proposalId)
      const ids = (proposal && (proposal.changeIds || proposal.change_ids) || []).map(String)
      const mark = ids.map(id => triageMarks.get(id)).find(Boolean)
      if (!mark) return null
      return h('button', { type: 'button', 'data-triage-verdict': mark.verdict, title: mark.reason || 'cases 分诊结论', onClick: openTriageReview,
        style: { border: '1px solid ' + (verdictStyles[mark.verdict] || 'var(--ds-border)'), color: verdictStyles[mark.verdict] || 'inherit', borderRadius: 4, padding: '0 6px', fontSize: 12, marginLeft: 8, cursor: 'pointer' } },
        'AI:' + (verdictLabels[mark.verdict] || mark.verdict))
    }
    const cardLocation = row => {
      const parts = []
      if (row.paragraphIndex != null && row.paragraphIndex >= 0) parts.push('第 ' + (row.paragraphIndex + 1) + ' 段')
      const rev = row.baseRevision ?? current?.revision
      if (rev != null) parts.push('基于版本 ' + rev)
      return parts.join(' · ')
    }
    // P03-W05（A0069）：作者筛选只改可见集合，不隐式处置任何修订。
    const visibleReviewRows = authorFilter === '' ? reviewRows : reviewRows.filter(row => (row.author || '未记作者') === authorFilter)
    // P03-W10（A0144/U0298）：可交互 redline 卡——卡清分「已应用待审阅」（建议已经
    // docx_edit 写入、原生修订仍待决）与「已接受（原生）」（asc_AcceptChanges 完成）
    // 两态；卡内建议文本可编辑（编辑后应用用编辑后文本）；定位走 W07 findRanges；
    // 逐条重生成只更新本卡草稿；内部备注与质量反馈落 cases 面（失败显示未保存）。
    const proposalKeyOf = row => row.proposalId || row.id
    const stateLabelOf = (row, resolved) => {
      if (!resolved) return '待审阅'
      if (row.proposalId !== undefined) return row.decision === 'accept' ? '已接受（原生）' : '已拒绝（原生）'
      return row.decision === 'accept' ? '已应用待审阅' : '已拒绝'
    }
    const feedbackMarkOf = row => {
      const marks = []
      if (redlineFeedback[proposalKeyOf(row)] === 'saved') marks.push(h('span', { key: 'fb', 'data-feedback-saved': '1' }, '· 反馈已保存'))
      if (redlineFeedback[proposalKeyOf(row)] === 'unsaved') marks.push(h('span', { key: 'fb', 'data-feedback-unsaved': '1', style: { color: 'var(--ds-danger)' } }, '· 反馈未保存'))
      if (redlineFeedback[proposalKeyOf(row) + ':note'] === 'saved') marks.push(h('span', { key: 'nt', 'data-note-saved': '1' }, '· 备注已保存'))
      if (redlineFeedback[proposalKeyOf(row) + ':note'] === 'unsaved') marks.push(h('span', { key: 'nt', 'data-note-unsaved': '1', style: { color: 'var(--ds-danger)' } }, '· 备注未保存'))
      return marks
    }
    const card = (row, resolved) => h('article', { className: 'jd-change', key: row.id, 'data-change-id': row.id, 'data-author': row.author || '未记作者', 'data-paragraph-index': row.paragraphIndex ?? '', 'data-base-revision': row.baseRevision ?? current?.revision ?? '', 'data-card-state': stateLabelOf(row, resolved) }, h('div', { className: 'jd-change-meta' }, h('strong', null, row.author || '原文修订'), h('span', null, stateLabelOf(row, resolved)), triageBadgeFor(row), ...feedbackMarkOf(row)),
      cardLocation(row) && h('div', { className: 'jd-change-loc' }, cardLocation(row)),
      // P03-W04（G012）：四字段明细行——author/type/text(date 由行带) 缺失显示未记录。
      (row.author || row.type || row.date) && h('div', { className: 'jd-change-detail' }, '作者 ' + (row.author || '未记录') + ' · ' + ({ ins: '插入', del: '删除', insertion: '插入', deletion: '删除', formatting: '格式' }[row.type] || (row.type || '类型未记录')) + ' · 日期 ' + (row.date || '未记录')),
      h('div', { className: 'jd-before' }, h('small', null, '修改前'), h('p', null, before(row) || (row.type === 'insert' ? '（插入）' : '（格式或结构修订）'))),
      // P03-W10（U0298）：修改后建议可编辑（textarea；编辑值按卡分键保存，编辑后
      // 应用用编辑后文本；重生成不覆盖律师编辑——重生成只写本卡键）。
      h('div', { className: 'jd-after' }, h('small', null, '修改后（可编辑建议）'),
        resolved ? h('p', null, after(row) || (row.type === 'delete' ? '（删除）' : row.excerpt || '（格式或结构修订）'))
          : h('textarea', { 'data-proposal-edit': proposalKeyOf(row), value: redlineEdits[proposalKeyOf(row)] ?? after(row) ?? '',
            rows: Math.min(6, Math.max(2, Math.ceil(((redlineEdits[proposalKeyOf(row)] ?? after(row) ?? '').length || 1) / 40))),
            onChange: event => setRedlineEdits(state => ({ ...state, [proposalKeyOf(row)]: event.target.value })),
            style: { width: '100%', font: 'inherit', padding: 6 } })),
      // P03-W10（A0144）：内部备注输入与质量反馈（👍/👎 只反馈不处置；dislike 不自动
      // reject 原件；保存失败显示未保存）。
      !resolved && h('div', { className: 'jd-cr-row' },
        h('input', { type: 'text', 'data-card-note': proposalKeyOf(row), placeholder: '内部备注（不进外发件）', value: cardNote[proposalKeyOf(row)] ?? '',
          onChange: event => setCardNote(state => ({ ...state, [proposalKeyOf(row)]: event.target.value })), style: { flex: 1 } }),
        h('button', { type: 'button', disabled: busy, 'data-card-note-save': '1', onClick: () => act(() => saveCardNote(row)) }, '存备注'),
        h('button', { type: 'button', disabled: busy, 'data-card-feedback-like': '1', title: '质量反馈（不改变修订状态）', onClick: () => act(() => sendCardFeedback(row, 'like')) }, '👍'),
        h('button', { type: 'button', disabled: busy, 'data-card-feedback-dislike': '1', title: '质量反馈（不改变修订状态；不自动拒绝）', onClick: () => act(() => sendCardFeedback(row, 'dislike')) }, '👎')),
      !resolved && h('div', { className: 'jd-actions' },
        button('定位', () => act(() => { if (before(row)) return locateProposalText(row); return editor.current.locate(row.nativeIds?.at(-1) || row.id) })),
        button('改后应用（写独立修订）', () => applyProposalRedline(row), { 'data-card-apply-redline': '1' }),
        button('重生成建议', () => regenProposal(row), { 'data-card-regen': '1' }),
        button('存为条款', () => saveAsClauseCard(row), { 'data-card-save-clause': '1' }),
        button('接受', () => act(() => decide(row, 'accept'))), button('拒绝', () => act(() => decide(row, 'reject')))),
      !resolved && clauseSaved && row === visibleReviewRows[0] && h('div', { className: 'jd-cr-row', 'data-clause-saved': clauseSaved.clauseKey || '1' },
        h('span', { className: 'jd-muted' }, '已存条款 ' + (clauseSaved.clauseKey || '') + '（r' + (clauseSaved.sourceRevision ?? '?') + '）'),
        h('button', { type: 'button', disabled: busy, 'data-clause-append-playbook': '1', onClick: () => appendClauseToPlaybook(clauseSaved) }, '追加 playbook')))
    // P03-W06（A1246）：意图建议 chip 映射到现有工具/路由——接受/清洁副本/修改/批注
    // 必须用户再确认；取消保原件与原提问。定位走只读 docx_read 通道。
    const executeIntentChip = chip => act(async () => {
      const entry = documentRef.current
      if (!entry) throw new Error('先打开文书')
      if (chip.action === 'ask') {
        if (alive.current) setNotice('模糊提问保持 ask：请直接在输入框发送，不会自动执行任何动作。')
        return
      }
      if (chip.action === 'accept') {
        const enumerated = await api('docx/tracked-changes?documentId=' + encodeURIComponent(entry.id))
        const ids = (enumerated.items || []).map(item => String(item.id))
        if (!ids.length) throw new Error('当前没有待决修订可接受')
        const result = await api('docx/decide', { document_id: entry.id, expected_revision: entry.revision, action: 'accept', change_ids: ids })
        await refreshTracked()
        if (alive.current) setNotice('已按明确批次接受修订（' + ids.length + ' 项）· r' + result.revision)
        return
      }
      if (chip.action === 'cleanCopy') {
        const result = await api('review/revisions', { text: String(entry.content || ''), edits: [], author: 'Juscite 清洁副本' })
        const bytes = fromBase64(result.base64 || '')
        const url = URL.createObjectURL(new Blob([bytes], { type: MIME })), anchor = document.createElement('a')
        anchor.href = url; anchor.download = result.filename || '清洁副本.docx'; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
        if (alive.current) setNotice('已导出清洁副本（未改动原件）：' + (result.filename || '清洁副本.docx'))
        return
      }
      if (typeof onAskAgent !== 'function') throw new Error('当前工作台尚未接入文书对话')
      const request = intentChipRequest(chip, { documentId: entry.id, revision: entry.revision, text: agentRequest })
      await onAskAgent(request)
      if (chip.action === 'edit') { await refreshTracked().catch(() => {}); if (alive.current) setNotice('已把修改意图提交 docx_edit（需在修订审阅核对/拒绝）') }
      else if (chip.action === 'navigate') { if (alive.current) setNotice('已提交定位（docx_read，只读）') }
      else if (alive.current) setNotice('已提交批注意图（markup 回复，不改正文）')
    })
    const locateSection = section => act(async () => {
      if (!editor.current?.nativeApi) throw new Error('先打开文书')
      const query = String(section.quote || section.title || '').trim()
      if (!query) throw new Error('该分段没有可定位的原文')
      const located = findRanges(editor.current.nativeApi, query)
      if (located.status !== 'found') {
        throw new Error(located.status === 'ambiguous' ? '原文出现 ' + located.candidates.length + ' 处，未唯一定位（不选首项）' : '原文未找到')
      }
      if (typeof located.range?.Select === 'function') located.range.Select()
      if (alive.current) setNotice('已定位分段 #' + (section.seq + 1) + ' · ' + section.title + '（r' + section.baseRevision + '）')
    })
    // P04-W12：校对/审查面板的回定位通道——现 findRanges 面的只读包装（状态返回
    // {status:'found'|'ambiguous'|'not_found', reason}，唯一命中才选中，不抛页级错误）。
    const p04w12LocateText = quote => {
      if (!editor.current?.nativeApi) return { status: 'limit', reason: '编辑器未就绪（先打开文书）' }
      const query = String(quote ?? '').trim()
      if (!query) return { status: 'not_found', reason: '该发现没有可定位原文' }
      const located = findRanges(editor.current.nativeApi, query)
      if (located.status === 'found') {
        if (typeof located.range?.Select === 'function') located.range.Select()
        return { status: 'found' }
      }
      return located.status === 'ambiguous'
        ? { status: 'ambiguous', reason: '原文出现 ' + located.candidates.length + ' 处，未唯一定位（不选首项）' }
        : { status: 'not_found', reason: '原文未找到' }
    }
    return h('main', { className: 'jd-page' }, h('header', { className: 'jd-header' }, h('div', null, h('h1', null, '文书起草'), h(DocsStats,{documents}), h('p', null, current ? current.title + ' · 版本 ' + current.revision + (dirty ? ' · 尚未保存' : ' · 已保存') : '打开 DOCX，在原文中编辑并逐项审阅 Agent 修改。')),
      h('div', { className: 'jd-actions' }, button('导入 DOCX/DOC', () => fileInput.current.click()), button('保存', () => act(save), { disabled: busy || !current }),
        h('input', { type: 'text', value: downloadAs, disabled: busy || !current, placeholder: '本次下载名（可选）', 'aria-label': '本次下载名', style: { width: 160 }, onChange: event => setDownloadAs(event.target.value) }),
        button('下载 DOCX', () => act(async () => {
          // P02-W54 A0875：下载名版本化——显式本次下载名最优先（缺后缀补 .docx）；
          // 已保存稿优先用 open 返回的同 revision 服务端版本化名（原名 [Edited V<rev>].docx）；
          // 未保存 buffer 显式标「（未保存）」，不冒充已保存 Vn，也不暗建新 revision。
          const bytes = await editor.current.save()
          const stem = (current.title || '文书').replace(/\.(docx|doc|pdf|xlsx)$/i, '')
          const explicit = downloadAs.trim()
          let name
          if (explicit !== '') name = explicit.toLowerCase().endsWith('.docx') ? explicit : explicit + '.docx'
          else if (dirtyRef.current) name = stem + '（未保存）.docx'
          else {
            const opened = await fetchDocxOpen(current.id, current.revision).catch(() => null)
            name = (opened && opened.filename) || stem + ' [Edited V' + current.revision + '].docx'
          }
          const url = URL.createObjectURL(new Blob([bytes], { type: MIME })), anchor = document.createElement('a'); anchor.href = url; anchor.download = name; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
        }), { disabled: busy || !current }), button('导出 PDF', () => exportPdf(), { disabled: busy || !current }), button('对比参考版本', () => act(compareReference), { disabled: busy || !current }), button('格式规范化', () => act(pickReferenceFormat), { disabled: busy || !current }),
        // P04-W11：规则库入口——在本页内渲染 PlaybookPage（导入指南编译/运行审查/规则簿生成）。
        button('规则库', () => setShowPlaybooks(value => !value), { 'aria-pressed': showPlaybooks }),
        // P11-W52（A0546）：打印桩入口——按目标案件 ID（复用归案输入框值）生成桩并预览；
        // 预览区内可收藏打印机偏好与投递系统打印对话框。
        button('打印桩', () => { setPrintStub(current => ({ ...current, html: current.html ? null : current.html })); void loadPrintFavorites() }),
        // P04-W12：校对/质量审查/对抗评估三入口（报告独立附件；采纳才走 tracked 面）。
        button('校对', () => setShowProofread(value => !value), { 'aria-pressed': showProofread, disabled: busy || !current }),
        button('质量审查', () => setShowQualityReview(value => !value), { 'aria-pressed': showQualityReview, disabled: busy || !current }),
        button('对抗评估', () => setShowAdversarial(value => !value), { 'aria-pressed': showAdversarial, disabled: busy || !current }),
        // P09-W05：PPTX 方法入口（A0945）与选区冻结/发聊天附件（A0100）
        button('PPTX 方法', () => setShowPptxMethod(value => !value), { 'aria-pressed': showPptxMethod }),
        button('冻结选区并发送', () => freezeSelectionAndAttach(), { disabled: busy || !current }),
        // P07-W14（K0504）：归入案件——选现存案件后：新原件「导入并归案」（/import 带
        // caseId）；已开文书「归入当前文书」（先保存再 /documents/update 仅改 case_id）。
        // 目标案件留空（取消选择）两个动作都拒绝写入，不写案号。
        h('input', { type: 'text', value: assignCase, list: 'jd-assign-cases', placeholder: '目标案件 ID（留空=不归案）', 'aria-label': '归案目标案件', style: { width: 170 }, onFocus: loadAssignCandidates, onChange: event => setAssignCase(event.target.value) }),
        h('datalist', { id: 'jd-assign-cases' }, assignCandidates.map(row => h('option', { key: row.id, value: row.id }, row.title || row.name || ''))),
        button('归入当前文书', () => assignCurrent(), { disabled: busy || !current }),
        button('导入并归案', () => assignFileInput.current.click(), { disabled: busy }))),
      h('input', { type: 'file', accept: '.docx', ref: compareInput, hidden: true, onChange: event => { const file = event.target.files[0]; if (file) runCompare(file); event.target.value = '' } }),
      // P07-W14（K0504）：新原件导入并归案（先核目标案件，再走现 /import 带 caseId）。
      h('input', { type: 'file', accept: '.docx,.doc', ref: assignFileInput, hidden: true, onChange: event => { const file = event.target.files[0]; if (file) importAssign(file); event.target.value = '' } }),
      // P03-W50：格式规范化参考件选择（选件即预览对齐目标→确认调 /format/reference）。
      h('input', { type: 'file', accept: '.docx', ref: refFormatInput, hidden: true, onChange: event => { const file = event.target.files[0]; if (file) runReferenceFormat(file); event.target.value = '' } }),
      h('input', { type: 'file', accept: '.doc,.docx,.xlsx,.pptx', ref: fileInput, hidden: true, onChange: event => { const file = event.target.files[0]; if (file) act(async () => {
        if (dirtyRef.current) await save()
        const result = await api('docx/import', { filename: file.name, contentBase64: toBase64(new Uint8Array(await file.arrayBuffer())) })
        await refresh()
        // P01-W12：DOC 先展示转换出的工作副本（提示 + rendition 来源行），再进主编辑器。
        // P09-W05 A0100：xlsx/pptx 按 cell/slide 打开（同一 docs CAS）。
        const upKind = officeKindOf(file.name)
        await open(result.document.id, false, undefined, /\.doc$/i.test(file.name)
          ? '已打开 .doc 转换的工作副本（原 DOC 来源保留，见 PDF 派生区）'
          : upKind === 'docx' ? '已打开原 DOCX' : '已打开 ' + upKind.toUpperCase() + '（' + OFFICE_LABELS[upKind] + ' 编辑）')
      }); event.target.value = '' } }),
      h(ActionsPanel,{ key:caseId, libraryId:caseId, api, documents, refresh, open }),
      caseId && h('details', null, h('summary', null, '本案文书操作'),
        documents.filter(row => row.case_id === caseId).map(row => h('label', { key: row.id, style: { display: 'block' } },
          h('input', { type: 'checkbox', checked: batchIds.includes(row.id), disabled: busy, onChange: event => {
            const checked = event.target.checked
            setBatchIds(ids => checked ? [...ids, row.id] : ids.filter(id => id !== row.id))
            setComparisonPage(null); setBatchResult(null)
          } }), row.title + ' · V' + row.revision)),
        h('label', null, '打包模式 ', h('select', { value: zipMode, onChange: event => { setZipMode(event.target.value); setBatchResult(null) } },
          h('option', { value: 'partial' }, '保留成功项'), h('option', { value: 'atomic' }, '全部成功才打包'))),
        button('打包下载', batchZip, { disabled: busy || !selectedBatch().length }),
        button('比较所选版本', () => compareSelected(), { disabled: busy || selectedBatch().length !== 2 }),
        batchResult && h('div', { 'aria-live': 'polite' },
          Object.entries(batchResult.manifest).map(([kind, rows]) => h('section', { key: kind },
            h('strong', null, ({ included: '已入包', failed: '失败', denied: '拒绝' })[kind] + ' ' + rows.length),
            rows.map(row => h('p', { key: row.request_index }, row.filename || row.document_id, row.reason ? ' · ' + row.reason : '')))),
          batchResult.manifest.failed.length > 0 && button('重选失败项', () => {
            setBatchIds([...new Set(batchResult.manifest.failed.map(row => row.document_id))]); zipRequest.current = null
          }, { disabled: busy }),
          batchResult.ok && typeof window.dsGui?.downloadDocumentZip === 'function' && button('保存 ZIP 到本机', () => act(async () => {
            const result = await window.dsGui.downloadDocumentZip(caseId, batchResult.downloadId)
            if (result.ok) setNotice('已保存 ZIP')
          }), { disabled: busy })),
        comparisonPage && h('div', { 'aria-live': 'polite' }, h('strong', null, '比较结果 · 共 ' + comparisonPage.total + ' 项'),
          comparisonPage.outcomes.map(row => h('p', { key: row.id }, row.id + ' · ' + row.kind + ' · ' +
            [row.before, row.after, row.text].filter(Boolean).join(' → ') + (row.notShown ? '（未显示全文）' : ''))),
          comparisonPage.nextCursor !== null && button('下一页', () => compareSelected(comparisonPage.nextCursor), { disabled: busy })),
        current?.case_id === caseId && h('fieldset', null, h('legend', null, '当前文书'),
          h('label', null, '份数 ', h('input', { type: 'number', min: 1, max: 20, value: copyCount, onChange: event => setCopyCount(event.target.value) })),
          h('label', null, '副本名称 ', h('input', { value: copyTitle, onChange: event => setCopyTitle(event.target.value) })),
          button('复制本文书', copyCurrent, { disabled: busy || !Number.isInteger(Number(copyCount)) || Number(copyCount) < 1 || Number(copyCount) > 20 }),
          copyResponse && h('div', null, h('p', null, '已复制 ' + copyResponse.count + ' / ' + copyResponse.requested),
            copyResponse.created.map(row => h('p', { key: row.document_id }, row.title + ' · ' + row.document_id)),
            copyResponse.failed.map(row => h('p', { key: row.filename }, row.filename + ' · ' + row.error))),
          h('input', { type: 'file', accept: '.docx', hidden: true, ref: replacementInput, onChange: event => {
            const file = event.target.files[0]; event.target.value = ''; if (file) replaceCurrent(file)
          } }),
          button('整档替换', () => replacementInput.current?.click(), { disabled: busy || dirty }),
          button('在光标处插入 DOCX', () => setNotice('当前编辑器未提供整包 DOCX 光标插入。可用「下载 DOCX」或导入为新文书。'), { disabled: busy }))),
      h('div', { className: 'jd-document-picker' }, h('label', null, '文书 ', h('select', { value: selected, disabled: busy, onChange: event => setSelected(event.target.value) }, h('option', { value: '' }, '选择已登记的文书'), documents.filter(item => item.source_mode==='text_only'||/\.(docx|xlsx|pptx)$/i.test(item.attachment_path || item.title || '') || item.docx_available).map(item => h('option', { value: item.id, key: item.id },
        // P02-W54：列表带业务编号 / 角色（交付物·原材料）/ 生成状态（有原件·无原件）/ 同批来源。
        item.title + (item.display_no ? ' · ' + item.display_no : '')
          + (item.artifact_role === 'deliverable' ? ' · 交付物' : item.artifact_role === 'source' ? ' · 原材料' : '')
          + (item.source_mode === 'text_only' ? ' · 无原件（文本）' : '')
          + (item.deliverable_batch ? ' · 批 ' + item.deliverable_batch : ''))))), button('打开', () => act(() => open(selected)), { disabled: busy || !selected }),
        current && h('label', null, '编辑方式 ', h('select', { value: mode, disabled: busy, onChange: event => { const wanted = event.target.value; setMode(wanted); serializeTrackChanges(editor.current?.nativeApi, null, () => editor.current.setMode(wanted)).catch(failure => { if (alive.current) setError(failure.message) }) } }, h('option', { value: 'editing' }, '直接编辑'), h('option', { value: 'suggesting' }, '修订模式')))),
      error && h('p', { className: 'jd-error', role: 'alert' }, error),
      // P13-W157：编辑器挂载失败回退视图（具名缺项 + 重试/下载现原件/返回工作台）。
      editorFailure && renderEditorFailurePane({ failure: { ...editorFailure, draftKept: Boolean(salvagedBytes.current && salvagedBytes.current.id === editorFailure.documentId) }, busy,
        onRetry: () => retryEditorMount(), onDownloadOriginal: () => downloadOriginal(editorFailure.documentId),
        onExitToWorkspace: typeof onNavigateApplication === 'function' ? () => onNavigateApplication(null) : null }),
      // P09-W05 A0100：编辑器不可用时明确只读提示，不假编辑成功（可下载现原件）。
      editorFailure && h('p', { className: 'jd-notice', role: 'status', 'data-readonly-fallback': 'true' }, '编辑器不可用：当前文书仅只读（可下载现原件），未进入编辑，不假称编辑/保存成功。'),
      // P09-W05 A0945：PPTX 方法入口（内容取自 legal_document_formatting 技能新增节）。
      showPptxMethod && h('section', { className: 'jd-stage', 'aria-label': 'PPTX 方法', 'data-pptx-method': 'true' },
        h('h2', null, 'PPTX 方法'), h('pre', { style: { whiteSpace: 'pre-wrap', font: 'inherit', margin: 0 } }, PPTX_METHOD_GUIDE)),
      // P09-W05 A0100：冻结选区卡（sheet+range / slide+object+sourceRevision / word 选区），可回跳核对。
      frozenSelection && h('section', { className: 'jd-stage', 'aria-label': '冻结选区', 'data-frozen-selection': frozenSelection.locator?.type || '' },
        h('div', { className: 'jd-stage-head' }, h('h2', null, '冻结选区'),
          h('p', { className: 'jd-muted' }, '文书 r' + (frozenSelection.revision ?? '?') + ' · locator ' + JSON.stringify(frozenSelection.locator)),
          h('div', { className: 'jd-actions' }, button('回跳定位', () => locateFrozenSelection(), { disabled: busy })))),
      externalRevision && h('div', { className: 'jd-actions' }, button('另存为副本', () => act(saveAsCopy)), button('载入最新版本 ' + externalRevision, () => {
        if (!dirtyRef.current || confirm('载入最新版本会放弃尚未保存的本地编辑。请先下载 DOCX 保留副本。确认载入？')) act(() => open(documentRef.current.id, true))
      })), extSessions.length > 0 && recoveryPane({ sessions: extSessions, busy, onRecover: recoverExternalSession, onDiscard: discardExternalSession }),
      notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
      h('section', { className: 'jd-stage', 'aria-label': '模板暂存' },
        office && !(office.candidates || []).some(row => row.status === 'available') && h('div', { className: 'jd-office', role: 'status' },
          h('span', null, office.reason || '未检测到可用的 LibreOffice'),
          button('打开官方下载页', openOfficeDownload),
          h('small', null, 'DOC/XLS/PPT 旧格式转换需要本机 LibreOffice；PDF 导出优先使用内置 OnlyOffice 导出。')),
        h('div', { className: 'jd-stage-head' }, h('h2', null, '模板暂存 ', h('span', null, staged.length)),
          h('p', { className: 'jd-muted' }, '上传 .docx 先暂存解析，确认后才「采纳为模板」；未采纳的不会进入正式模板列表。'),
          button('上传模板到暂存区', () => stageInput.current.click())),
        staged.map(row => h('article', { className: 'jd-change', key: row.id },
          h('div', { className: 'jd-change-meta' }, h('strong', null, row.file_name), h('span', null, stageStatusText(row))),
          h('p', { className: 'jd-muted' }, (row.error_code ? row.error_code + ' · ' : '') + row.limits),
          (row.status === 'error' || row.status === 'ready') && h('div', { className: 'jd-actions' },
            row.status === 'error' && button('重试', () => stageRetry(row)),
            button('移除', () => stageRemove(row)),
            row.status === 'ready' && button('采纳为模板', () => stageCommit(row))))),
        h('h2', null, '正式模板 ', h('span', null, templates.length)),
        !templates.length && h('p', { className: 'jd-muted' }, '还没有正式模板。'),
        templates.map(row => h('p', { className: 'jd-muted', key: row.id }, row.name + '（' + (row.kind || '未分类') + ' · 占位符 ' + row.placeholders.length + ' 个）')),
        h('input', { type: 'file', accept: '.docx', ref: stageInput, hidden: true, onChange: event => { const file = event.target.files[0]; if (file) stageUpload(file); event.target.value = '' } }),
        // P02-W01：模板批处理区块（导入数据→列映射→逐行结果）。
        renderTemplateBatchArea({ busy, batch, templates, onTemplate: templateId => setBatch(state => ({ ...state, templateId })), onEncoding: encoding => setBatch(state => ({ ...state, encoding })),
          onFile: file => batchUpload(file), onMapping: batchSetMapping, onPreview: () => act(batchPreview), onStart: batchStart, onRetry: batchRetry, onCancel: batchCancel, onDownload: batchDownload, batchInput })),
      // P01-W10：OCR 管线区（选件→启动→取消→产物下载）+ Docling JSON 导入动作。
      h('section', { className: 'jd-stage', 'aria-label': 'OCR 管线' },
        h('div', { className: 'jd-stage-head' }, h('h2', null, 'OCR 管线'),
          h('p', { className: 'jd-muted' }, '本机解析扫描件/数字 PDF/图片/DOCX/TXT，产出 raw/md/ldir/report（+semantic）四件；全程本机，不外发，不自动联网。'),
          button('查看引擎', () => act(refreshEngines))),
        ocrEngines && h('p', { className: 'jd-muted' }, '可用引擎：' + ((ocrEngines.engines && ocrEngines.engines.available || []).join('、') || '无（缺引擎的文件会具名失败，数字 PDF 仍可解析）')
          + '　注册：' + ((ocrEngines.engines && ocrEngines.engines.registered || []).join('、') || '无')),
        h('div', { className: 'jd-actions' },
          h('select', { value: ocrMode, disabled: busy, onChange: event => setOcrMode(event.target.value), 'aria-label': '作业模式' },
            ['pipeline', 'batch', 'scan', 'auto'].map(item => h('option', { value: item, key: item }, item))),
          button('选择文件', () => ocrInput.current.click()),
          button('启动作业', startOcr, { disabled: busy || !ocrPaths.length })),
        ocrPaths.length > 0 && h('p', { className: 'jd-muted' }, '已选 ' + ocrPaths.length + ' 项：' + ocrPaths.map(path => path.split(/[\\/]/).pop()).join('、') + ' ', button('清空', () => setOcrPaths([]))),
        ocrJobs.map(job => h('article', { className: 'jd-change', key: job.id },
          h('div', { className: 'jd-change-meta' }, h('strong', null, (job.mode || '作业') + ' · ' + job.id), h('span', null, job.status || 'running')),
          h('div', { className: 'jd-actions' },
            (job.status || 'running') === 'running' && button('取消', () => cancelOcr(job)),
            button('查看产物', () => act(() => loadArtifacts(job))),
            button('移除记录', () => { runningOcr.current.delete(job.id); setOcrJobs(rows => rows.filter(row => row.id !== job.id)) })),
          job.artifacts && h('details', null, h('summary', null, '产物 ' + job.artifacts.length + ' 件（点击文件名下载）'),
            job.artifacts.map(file => h('div', { key: file.name }, button(file.name + ' · ' + file.bytes + 'B', () => act(() => downloadArtifact(job, file.name)))))))),
        h('input', { type: 'file', multiple: true, accept: '.pdf,.png,.jpg,.jpeg,.bmp,.tif,.tiff,.webp,.docx,.txt,.md', ref: ocrInput, hidden: true, onChange: event => {
          const files = [...event.target.files]; event.target.value = ''
          if (files.length) act(async () => { const paths = files.map(localPathOf); if (alive.current) setOcrPaths(previous => [...previous, ...paths]) })
        } }),
        h('h2', null, '导入 Docling JSON'),
        h('p', { className: 'jd-muted' }, '选本机 Docling JSON 导入为文书来源：按页/标题/表行核对结构与 bbox 坐标、self_ref；未关联原 PDF 时仅提供 JSON/prov 定位，不伪装可打开原件；checkbox 与模型解析结果标待人工核。'),
        button('选择 Docling JSON 并导入', () => doclingInput.current.click()),
        doclingReport && h('div', null,
          h('p', { className: 'jd-muted' }, '段落 ' + doclingReport.paragraph_count + ' · 图 ' + doclingReport.image_count
            + ' · 缺图按原因：' + JSON.stringify(doclingReport.unattached && doclingReport.unattached.missing_by_reason || {})
            + '　' + (doclingReport.unattached && doclingReport.unattached.note || '')),
          doclingReport.paragraphs.slice(0, 50).map((row, index) => h('p', { className: 'jd-muted', key: index },
            '[p' + (row.page_numbers || []).join(',') + '] ' + (row.additional_context ? row.additional_context + ' · ' : '')
            + row.raw_text.slice(0, 120) + '　self_ref=' + ((row.custom_data && row.custom_data.docling && row.custom_data.docling.self_ref) || '-')))),
        h('input', { type: 'file', accept: '.json', ref: doclingInput, hidden: true, onChange: event => { const file = event.target.files[0]; if (file) importDocling(file); event.target.value = '' } })),
      current&&h(Conversion,{key:current.id+':'+current.revision,current,api}),
      // P01-W12：PDF 导出区——PDF/A-2b/tagged 走本机 LibreOffice 真分支；rendition
      // 状态行固定来源版本，失败给重试入口；未装 LibreOffice 时服务端具名 unsupported。
      h('section', { className: 'jd-stage', 'aria-label': 'PDF 导出' },
        h('div', { className: 'jd-stage-head' }, h('h2', null, 'PDF 导出'),
          h('p', { className: 'jd-muted' }, '普通 PDF 用「导出 PDF」（编辑器原链，所见即所得）；勾选后走本机 LibreOffice 导出 PDF/A-2b / tagged，不回存覆盖 DOCX。'),
          h('div', { className: 'jd-actions' },
            h('label', null, h('input', { type: 'checkbox', checked: pdfArchive.pdfa, disabled: busy || !current, onChange: event => setPdfArchive(flags => ({ ...flags, pdfa: event.target.checked })) }), ' PDF/A-2b'),
            h('label', null, h('input', { type: 'checkbox', checked: pdfArchive.tagged, disabled: busy || !current, onChange: event => setPdfArchive(flags => ({ ...flags, tagged: event.target.checked })) }), ' tagged'),
            button('导出归档 PDF', () => exportPdfArchive(), { disabled: busy || !current || (!pdfArchive.pdfa && !pdfArchive.tagged) }))),
        !renditions.length && h('p', { className: 'jd-muted' }, '当前文书还没有 PDF 派生记录。'),
        renditions.map(row => h('article', { className: 'jd-change', key: row.id },
          h('div', { className: 'jd-change-meta' }, h('strong', null, renditionLabel(row.kind)), h('span', null, row.status === 'ok' ? '成功' : '失败')),
          h('p', { className: 'jd-muted' }, '版本 r' + row.revision + ' · ' + (row.engine || '引擎未知')
            + (row.status === 'ok' ? '' : ' · ' + (row.error || '派生失败'))),
          h('div', { className: 'jd-actions' },
            row.status === 'ok' && row.kind !== 'doc-source' && button('下载 PDF', () => downloadRendition(row)),
            row.status !== 'ok' && row.kind !== 'doc-source' && button('重试', () => retryRendition(row)))))),
      // P01-W13：材料标注区——页面图框选保存用户注、区域图查看（来源版本/页/区域）、
      // 结构标注集按解析版本分组；撤权（403）只显示具名错误，不出字节。
      h('section', { className: 'jd-stage', 'aria-label': '材料标注' },
        h('div', { className: 'jd-stage-head' }, h('h2', null, '材料标注'),
          h('p', { className: 'jd-muted' }, '加载页面图后框选区域保存用户注；点开标注查看服务端裁出的区域图与来源定位（版本/页/区域）；结构标注集按解析版本分组展示。'),
          h('div', { className: 'jd-actions' },
            h('input', { type: 'number', min: 1, value: ann.page, disabled: busy || !current, 'aria-label': '页码', style: { width: 64 }, onChange: event => setAnn(state => ({ ...state, page: Number(event.target.value) || 1 })) }),
            button('加载页面图', () => loadAnnotationPage(), { disabled: busy || !current }))),
        ann.pageUrl && h('div', { className: 'jd-annotation-page' },
          h('div', { className: 'jd-annotation-canvas' },
            h('img', { src: ann.pageUrl, alt: '文书页面图', draggable: false,
              onMouseDown: annotationStart, onMouseMove: annotationMove, onMouseUp: annotationEnd }),
            ann.box && h('div', { className: 'jd-annotation-box', style: { left: (ann.box.left * 100) + '%', top: (ann.box.top * 100) + '%', width: (ann.box.width * 100) + '%', height: (ann.box.height * 100) + '%' } })),
          h('div', { className: 'jd-actions' },
            button('保存为用户注', () => saveUserNote(), { disabled: busy || !ann.boxPt }),
            ann.boxPt && h('small', { className: 'jd-muted' }, '选区(pt)：[' + ann.boxPt.join(', ') + ']'))),
        ann.region && h('div', { className: 'jd-annotation-region' },
          ann.region.empty
            ? h('p', { className: 'jd-muted' }, '该注没有关联区域图。')
            : h('div', null, h('img', { src: ann.region.url, alt: '标注区域图' }), h('p', { className: 'jd-muted' }, regionLocator(ann.region.source)))),
        h(AnnotationRelationsPanel, { api, documentId: current?.id || documentRef.current?.id || '', revision: current?.revision, annotations: ann.items }),
        // P07-W14（A0385/A0372/A0391）：token-span 标注侧车（读写 spans 接口/深链与外链/逐注审决）。
        h(AnnotationSpansPanel, { key: 'p07-w14-spans-' + (current?.id || 'none'), api, documentId: current?.id || '', revision: current?.revision, editorNative: editor.current?.nativeApi, onOpenDocument: id => open(id, true) }),
        // P07-W14（A0962）：文书要素侧栏（值/AI 摘录/来源/确认/定位 + 证据 FID/页跳转）。
        h(DocElementsPanel, { key: 'p07-w14-elements-' + (current?.id || 'none'), api, documentId: current?.id || '', current, editorNative: editor.current?.nativeApi, onNavigateApplication, caseId }),
        current && h(RedactCopyPanel, { key: 'p10-w08-redact', api, current }),
        h('h2', null, '用户注 ', h('span', null, ann.items.length)),
        !ann.items.length && h('p', { className: 'jd-muted' }, '当前文书还没有用户注。'),
        ann.items.map(row => h('article', { className: 'jd-change', key: row.id },
          h('div', { className: 'jd-change-meta' }, h('strong', null, row.annotation_id), h('span', null, 'r' + row.revision + ' · 第 ' + row.page + ' 页')),
          h('p', { className: 'jd-muted' }, '选区 [' + (row.bbox || []).join(', ') + ']'),
          h('div', { className: 'jd-actions' }, button('查看区域图', () => viewRegionImage(row))))),
        h('h2', null, '结构标注集 ', h('span', null, ann.structural.length)),
        !ann.structural.length && h('p', { className: 'jd-muted' }, '还没有结构标注层（解析登记后按解析版本分组展示）。'),
        ann.structural.map(group => h('details', { key: group.parser_version || 'default' },
          h('summary', null, (group.parser_version || '(未标版本)') + (group.shared ? '（跨事项共享）' : '') + ' · ' + group.items.length + ' 项'),
          group.items.map(row => h('p', { className: 'jd-muted', key: row.id }, '第 ' + row.page + ' 页 · ' + row.annotation_id + ' · 选区 [' + (row.bbox || []).join(', ') + ']'))))),
      // P02-W54：模板副本起草（源只读、占位清单）与按段翻译草稿（辅助、逐段确认）两区块。
      renderCopyTemplateDialog({ documents, busy, form: copyForm, onForm: setCopyForm, onCopy: () => act(copyTemplate), result: copyResult }),
      renderTranslationPanel({ busy, hasCurrent: !!current, trans, onTrans: value => setTrans(value), onTranslate: () => act(translateSegments), onConfirm: (row, confirmed) => act(() => confirmSegment(row, confirmed)), onExport: () => act(exportTranslation) }),
      // P02-W04：起草运行（多阶段/问题/更新/停继续/断电恢复同线程）与答复草拟卡（partial 可编辑/批注线程插入）。
      h(DraftingRunPanel, { key: 'drafting-run-' + (current?.id || 'none'), api, current }),
      // P13-W150：协议起草任务区（durable queue：关页后台继续/逐节状态与重试/续作）
      // 与 AI 会话恢复区（doc-ai-session 链接命中→回到上次会话；基准变更先 CAS 提示）。
      h(DraftJobsPanel, { key: 'draft-jobs-' + (current?.id || 'none'), api, current }),
      h(AiSessionResumePanel, { key: 'ai-session-resume-' + (current?.id || 'none'), api, current }),
      // P02-W09：文书交付面板（草稿/待签/已登记/已发送真实状态）与白话解释派生入口。
      renderReviewDeliveryPanel({ busy, hasCurrent: !!current, form: deliveryForm, onForm: setDeliveryForm, onSnapshot: () => act(snapshotDelivery), onRegister: (mode, row) => act(() => registerDelivery(mode, row)), onReconcile: row => act(() => reconcileDelivery(row)), onSend: row => act(() => sendDelivery(row)), deliveries, reconcileResult }),
      current && h(casebriefInsertRegion, { key: current.id + '@' + current.revision, document: current,
        onInsert: brief => insertBriefAtCursor({ brief, document: documentRef.current, expected: current, native: editor.current?.nativeApi }) }),
      renderPlainLanguageAction({ busy, hasCurrent: !!current, plain, onPlain: setPlain, onExplain: () => act(registerPlainLanguage) }),
      // P02-W59：合规审查面板（方法选择→状态缺项→成套产物入口）。
      renderCompliancePanel({ busy, hasCurrent: !!current, form: compliance, onForm: setCompliance, onLoadManifest: () => act(loadComplianceManifest) }),
      // P02-W08：交付签发（预览/确认/五态/包内清单与准备·复核·确认人回看）、
      // 文档摘要（候选/采纳/历史恢复）与工作报告（选时段/排序/产物）三区块。
      h(renderDeliveriesPanel, { key: 'deliveries-panel', api }),
      // P03-W52：成套审查交付面板（红线/清洁/意见书选集→冻结→字节校验→批准→打包）。
      h(deliveryPane, { key: 'review-delivery-pane-' + (current?.id || 'none'), api, current }),
      h(renderSummaryPanel, { key: 'summary-panel-' + (current?.id || 'none'), api, current }),
      h(renderWorkReportPanel, { key: 'work-report-panel', api }),
      // P01-W14：上下文文件区（挂 2 删 1 列表操作/双边可读标示/自引用具名拒绝）、
      // AI 预览摘要区（生成中可取消/完成标「AI 生成·非事实认定」/无模型如实状态）、
      // 供应商来源详情区（ldh: 只读投影/重新读取/exact-fuzzy 分列核验标示）。
      renderContextPanel({ busy, hasCurrent: !!current, form: contextForm, onForm: setContextForm, contexts, onMount: () => act(mountContextFile), onRemove: row => act(() => removeContextFile(row)) }),
      h(PdfTools),
      h(ZongjuanDeliverables, { key: 'zongjuan-deliverables', caseId }),
      h(PdfAssembly,{key:current?.id||'local',api,documents,current}),
      renderPreviewPanel({ busy, hasCurrent: !!current, form: previewForm, onForm: setPreviewForm, preview, onGenerate: generatePreview, onCancel: cancelPreview }),
      renderSourceDocumentPanel({ busy, form: sourceForm, onForm: setSourceForm, result: sourceResult, verification: sourceVerification, onLoad: loadSourceDocument, onVerify: verifySourceQuote }),
      // P04-W11：规则库页——工具栏「规则库」按钮在本页内渲染 PlaybookPage（导入指南
      // 编译/运行审查/规则簿生成；不新增页面插槽；源文档仍同原件编辑器，再点按钮切回）。
      showPlaybooks && h(PlaybookPage, { key: 'playbooks-page' }),
      // P11-W52（A0546）：打印桩预览与收藏面板——桩 HTML 只读预览（iframe srcdoc），
      // 「投递打印」经工作区受控文件走 shell print:system；收藏按任务类独立，取消保 label。
      printStub.html || printStub.notice ? h('section', { className: 'jd-print-stub', 'aria-label': '打印桩', key: 'print-stub', style: { border: '1px solid #d5d9de', borderRadius: 8, padding: 12, margin: '8px 0' } },
        h('div', { className: 'jd-actions' },
          button('按目标案件生成桩', () => act(generatePrintStub), { disabled: printStub.busy || !assignCase.trim() }),
          button('收藏打印机偏好', () => void savePrintFavorite(), { disabled: !printStub.meta }),
          button('投递打印', () => void deliverPrintStub(), { disabled: printStub.busy || !printStub.html })),
        printStub.notice ? h('p', { className: 'jd-muted' }, printStub.notice) : null,
        printStub.html ? h('iframe', { title: '打印桩预览', srcDoc: printStub.html, style: { width: '100%', height: 420, border: '1px solid #d5d9de', borderRadius: 4 } }) : null,
        printFavorites.length ? h('div', null,
          h('p', { className: 'jd-muted' }, '打印机收藏（按任务类独立；取消收藏保留自定义显示名）：'),
          ...printFavorites.map(row => h('div', { className: 'jd-actions', key: row.printerName + '@' + row.taskType },
            h('span', null, (row.displayLabel || row.printerName) + ' · ' + row.taskType + (row.selected === false ? '（未选）' : '')),
            h('button', { type: 'button', onClick: () => void removePrintFavorite(row) }, '取消收藏')))) : null) : null,
      h('div', { className: 'jd-workspace' }, h('section', { className: 'jd-document', 'aria-label': 'DOCX 编辑器' }, h('div', { ref: toolbar, className: 'jd-toolbar' }), h('div', { ref: mount, className: 'jd-editor' })),
        h('aside', { className: 'jd-review', 'aria-label': 'Agent 与原文修订' },
          selected&&h(DocumentHistory,{id:selected,key:selected+'@'+(current?.revision||0)}),
          h(DocAiPanel, { key: 'doc-ai-' + (current ? current.id : 'none'), api, current, onAskAgent, onLocateSection: locateSection, selectionLive }),
          h(MatrixPage, { key: 'matrix-page', api, current }),
          h(MatrixReviewPage, { key: 'matrix-review-page', api, current }),
          // P06-W06（A0368/A0369/A0370/A0387/A0388）：抽取字段集编辑器、运行进度格、人工复核队列与三轴克隆确认。
          h(ExtractsPage, { key: 'extracts-page', api, current }),
          h(ApprovalReviewPage,{key:current?current.id+'@'+current.revision:caseId,api,current,dirty}),
          h('form', { onSubmit: event => { event.preventDefault(); act(async () => {
            const drafting = event.nativeEvent.submitter?.value === 'draft'
            const scope = draftScope.current
            if (dirtyRef.current) await save()
            if (scope !== draftScope.current) throw new Error('当前文书已切换，请重新提交')
            const entry = documentRef.current
            if (drafting) {
              const task = await api('documents/drafting', { documentId: entry.id, revision: entry.revision, instructions: agentRequest.trim(), model: draftModel.trim(), confirmed: true })
              if (scope !== draftScope.current || documentRef.current?.id !== entry.id || documentRef.current.revision !== entry.revision || dirtyRef.current) throw new Error('文书已变化，请重新起草')
              setGeneratedDraft({ ...task, id: entry.id, revision: entry.revision })
              return
            }
            if (!onAskAgent) throw new Error('当前工作台尚未接入文书对话')
            // P13-W152 K0437：所选版本不可读即显式报缺口并停止，不退回旧版。
            try {
              await api('docx/open?documentId=' + encodeURIComponent(entry.id) + '&revision=' + encodeURIComponent(entry.revision))
            } catch (failure) {
              if (alive.current) setError('所选版本不可读（r' + entry.revision + '）：已停止发送，不退回旧件。')
              return
            }
            const readable = await api('documents/context/readable?id=' + encodeURIComponent(entry.id)).catch(() => ({ contexts: [] }))
            const contextDocuments = (readable.contexts || []).map(row => ({
              document_id: row.contextDocumentId, title: row.filename,
            }))
            // K0437：只传文书 ID/版本/受控选区引用（不传全文）。
            const selectionRef = selectionLive && selectionLive.text
              ? { anchor: selectionLive.anchor || null, length: Array.from(String(selectionLive.text)).length }
              : null
            const payload = { documentId: entry.id, revision: entry.revision, scope: 'selected_ref', context_documents: contextDocuments,
              ...(selectionRef ? { selection: selectionRef } : {}) }
            await onAskAgent('处理当前文书：' + JSON.stringify(payload)
              + '\n先用docx_read读取所选版本原件（所选版本不可读时显式报缺口，不退回旧版）；按需读取已挂上下文；如本条要求修改，用docx_edit写入原生Word修订到同一 docs 文书，保留其余内容和格式。\n用户要求：' + agentRequest.trim())
            setAgentRequest('')
          }) } }, h('label', null, '告诉 Agent 要做什么', h('textarea', { value: agentRequest, required: true, rows: 3, style: { width: '100%', font: 'inherit' }, onChange: event => { setAgentRequest(event.target.value); setIntentDismissed(false); setIntentPending(null) }, placeholder: '例如：核对金额和交付日期，提出逐项修改建议' })),
          agentRequest.trim() && !intentDismissed && h('div', { 'data-intent-chips': true, className: 'jd-actions', 'aria-label': '意图建议' },
            intentChips(agentRequest).map((chip, index) => h('button', { key: index, type: 'button', 'data-intent-action': chip.action, 'data-intent-tool': chip.tool, disabled: busy || !current,
              onClick: () => { setIntentPending(chip.requiresConfirm ? chip : null); if (!chip.requiresConfirm) executeIntentChip(chip); else if (chip.action === 'ask') executeIntentChip(chip) } },
              chip.label + (chip.requiresConfirm ? ' · 需确认' : ''))),
            h('button', { type: 'button', 'data-intent-dismiss': true, onClick: () => { setIntentDismissed(true); setIntentPending(null) } }, '关闭建议')),
          intentPending && h('div', { 'data-intent-confirm': intentPending.action, className: 'jd-actions' },
            h('span', { className: 'jd-muted' }, '确认执行「' + intentPending.label + '」？未确认不修改原稿。'),
            h('button', { type: 'button', disabled: busy || !current, 'data-intent-confirm-yes': intentPending.action, onClick: () => { const pending = intentPending; setIntentPending(null); executeIntentChip(pending) } }, '确认'),
            h('button', { type: 'button', 'data-intent-confirm-no': true, onClick: () => setIntentPending(null) }, '取消')),
          h('button', { type: 'submit', disabled: busy || !current || !agentRequest.trim() }, '让 Agent 协助这份文书'),
          h('label', null, '本次起草模型', h('input', { value: draftModel, placeholder: 'AI 设置中的模型 ID', onChange: e => setDraftModel(e.target.value) })),
          h('p', { className: 'jd-muted' }, '点击起草会将当前文书、要求及格式约定发送给所选模型。本案约定优先，其次为个人约定。没有可用偏好时沿用文书格式。'),
          h('button', { type: 'submit', value: 'draft', disabled: busy || !current || !agentRequest.trim() || !draftModel.trim() }, '按偏好起草')),
          current && generatedDraft?.id === current.id && generatedDraft.revision === current.revision && !dirty && h('section', { className: 'jd-stage', 'aria-label': '待核对草稿' },
            h('strong', null, '待核对草稿 · 未写入原件'),
            generatedDraft.unavailable && h('p', null, '偏好服务不可用，本次已按默认格式起草。'),
            h('textarea', { rows: 10, readOnly: true, style: { width: '100%' }, value: generatedDraft.text }),
            h('button', { type: 'button', onClick: () => setGeneratedDraft(null) }, '关闭草稿')),
          // P02-W10 A0585：HTML 导入/粘贴入口——净化白名单后只进侧栏预览（本地处理
          // 零网络；本地图片 data 与显式 https 区别显示；未确认不写原件）。
          h('section', { className: 'jd-stage', 'aria-label': 'HTML 导入/粘贴' },
            h('div', { className: 'jd-stage-head' }, h('h2', null, 'HTML 导入/粘贴'),
              button('粘贴 HTML 净化预览', () => act(async () => {
                const source = prompt('粘贴要导入的 HTML（本地白名单净化，不发网络请求）') || ''
                if (source.trim() === '') throw new Error('缺少 HTML 内容')
                const result = await importHtmlToSession({ html: source, documentId: documentRef.current?.id, revision: documentRef.current?.revision })
                if (alive.current) setHtmlPreview(result)
              }))),
            htmlPreview && h('div', { className: 'jd-html-preview' },
              h('p', { className: 'jd-muted' }, htmlPreview.note),
              h('p', { className: 'jd-muted' }, '本地图片 data ' + htmlPreview.images.localData + ' 张 · 显式 https ' + htmlPreview.images.remoteHttps + ' 张（离线不发请求）'),
              h('div', { className: 'jd-html-body', dangerouslySetInnerHTML: { __html: htmlPreview.html } }))),
          // P02-W10 U0070：提案面板（待建议 vs 已写 native 红线；批表格回读失败具名展示）。
          renderProposalsPanel({
            proposals: serviceProposals, nativeRows: native, busy,
            onAccept: row => act(async () => {
              const result = await api('proposals/decide', { documentId: documentRef.current.id, id: row.id, action: 'accept', revision: documentRef.current.revision })
              await refreshServiceProposals()
              if (alive.current) setNotice('已接受提案 · ' + result.proposal.id + '（Agent 按同一原件链写原生修订）')
            }),
            onReject: row => act(async () => {
              const result = await api('proposals/decide', { documentId: documentRef.current.id, id: row.id, action: 'reject', revision: documentRef.current.revision })
              await refreshServiceProposals()
              if (alive.current) setNotice('已拒绝提案 · ' + result.proposal.id)
            }),
          }),
          // P03-W07（A0155）：选区工具五件面板——无选区隐藏（selectionLive 读失败/
          // 空选区即 null）；分析走 runSelectionTool（onAskAgent 通道），应用走
          // applySelectionRewrite（冲突具名提示不误写）。P03-W08：explain「落批注」
          // 接线 applySelectionComment（回复接口未就绪=无当前文书时不传 handler，
          // 面板按钮保持置灰提示）。
          current && h(CitationPanel,{key:current.id+':'+current.revision,editor,changed,caseId:current.case_id,busy}),
          selectionTools({ selection: selectionLive, state: selectionTool, onRun: runSelectionTool, onApply: applySelectionRewrite, onCancel: cancelSelectionTool,
            onComment: documentRef.current ? applySelectionComment : undefined }),
          // P03-W02：结构提案区与双版本比较侧栏（结构卡与仅文本卡区分展示）。
          renderStructuralPanel({ busy, hasCurrent: !!current, items: structuralItems, onApply: row => applyStructural(row), onDecide: (row, action) => decideStructural(row, action) }),
          renderComparePanel({ busy, hasCurrent: !!current, compare, onCompare: () => act(compareReference), onSaveResult: () => saveCompareResult(false), onOpenResult: () => saveCompareResult(true), onCancelCompare: cancelCompare }),
          // P03-W50：格式规范化面板（参考 DOCX+scope→入库副本+差异提示）与补丁预览
          // 卡（changePreview 经 props；批准/取消=本次决定，无历史授权跳过）。
          renderReferenceFormatPanel({ busy, hasCurrent: !!current, form: refFormat, result: refFormat.result,
            onForm: setRefFormat, onPick: () => act(pickReferenceFormat) }),
          renderPatchPreview({ preview: changePreview, busy, onDecide: onPatchDecision ?? defaultPatchDecision }),
          // P03-W04：Word 修订清单（三种粒度批量审阅）与 Agent 回合修订组（turnId 折叠）。
          renderTrackedPanel({ busy, items: tracked, scope: trackedScope, bulk, onBulk: value => setBulk(value), onDecide: action => bulkDecide(action) }),
          // P03-W05：按粒度批量处置入口（复用 P03-W04 bulk 状态的字面/作者值）与审查输入面板。
          renderBulkScopePanel({ busy, bulk, progress: bulkProgress, onBulkScope: bulkDecideByScope }),
          h('div', { 'data-docs-review-panel': '', ref: reviewIntentTarget },
            h('button', { type: 'button', disabled: !current || busy, onClick: () => navigateDocumentIntent('reviewContract') }, '打开本版审查'),
            h('button', { type: 'button', disabled: !current || busy, onClick: () => navigateDocumentIntent('reviewPreset') }, '定位审查预设'),
            h('button', { type: 'button', disabled: !current || busy, onClick: () => navigateDocumentIntent('draft') }, '打开本版起草'),
            h('button', { type: 'button', disabled: !current || busy, onClick: () => void act(async () => {
              const native = editor.current?.nativeApi?.()
              const names = native?.GetDocument()?.GetAllBookmarksNames?.() ?? []
              setIntentBookmarks(names)
              if (!names.length) setNotice('本版文书没有已保存的条款书签。')
            }) }, '读取本版条款书签'),
            intentBookmarks.length > 0 && h('label', null, '定位条款书签 ', h('select', {
              disabled: busy, value: '', onChange: event => {
                const bookmark = event.target.value
                if (bookmark) navigateDocumentIntent('focusClause', { clauseId: bookmark, bookmark })
              } }, h('option', { value: '' }, '选择现有书签'),
              ...intentBookmarks.map(bookmark => h('option', { key: bookmark, value: bookmark }, bookmark)))),
            h('button', { type: 'button', disabled: !current || busy || !selectionLive?.text, onClick: () =>
              onNavigateApplication?.('workspace-home', { caseId }, { id: crypto.randomUUID(), kind: 'selectionTool',
                payload: { selection: selectionLive.text, reference: { docId: current.id, revision: current.revision } } }) }, '把选区带入工作台')),
          renderReviewsPanel({ busy, hasCurrent: !!current, reviewInput, onReviewInput: value => setReviewInput(value), onPrecheck: precheckReview, onSubmit: submitReviewInputs, onUndo: undoReview, contractStale: contractReviewStale }),
          // P04-W10：立场确认/交付三卡/意见书/六闸/快览五面板（同侧栏审查区，入口按钮在各面板内）。
          renderStanceConfirmPanel({ busy, hasCurrent: !!current, current, stance: current ? stanceByDoc[current.id] : null, onStanceChange, onStanceConfirm }),
          renderDeliverySetPanel({ busy, hasCurrent: !!current, current, delivery: deliverySet, selectedCount: tracked.filter(row => bulk.checked[row.id]).length, onExport: exportDeliverySet, onRedux: runRedlineReduction, redux: reduxTable }),
          renderMemoView({ busy, hasCurrent: !!current, current, memo: memoView, onJump: jumpToMemoAnchor }),
          renderVerifyReportView({ busy, hasCurrent: !!current, report: verifyReport, onRun: runVerifyGates }),
          renderInsightPanel({ busy, hasCurrent: !!current, insights: insightState, onGenerate: generateInsights, onConfirmTask: confirmInsightTask }),
          // P04-W12：取证校对/质量审查/对抗评估三面板（工具栏三按钮开关；报告独立
          // 附件，采纳才走现 docx_comments/docx_edit tracked 面）。
          showProofread && current && h(ProofreadPanel, { key: 'p04w12-proofread', current, onAskAgent, busy, act, locateText: p04w12LocateText }),
          showQualityReview && current && h(QualityReviewPanel, { key: 'p04w12-quality', current, busy, act }),
          showAdversarial && current && h(AdversarialPanel, { key: 'p04w12-adversarial', current, onAskAgent, editor, busy, act, api }),
          // P03-W09：审查快照（决定集入内部部件+外发提示+恢复预览）、请求复核流与谈判
          // 状态三面板（谈判主档在 cases 合同行，docs 只存便携投影）。
          renderReviewSnapshotPanel({ busy, hasCurrent: !!current, snap, onWrite: writeReviewSnapshot, onRead: readReviewSnapshotState }),
          renderChangeRequestPanel({ busy, hasCurrent: !!current, form: crForm, onForm: setCrForm, pending: crPending, onCreate: createChangeRequest, onDecide: decideChangeRequest, onRefresh: refreshChangeRequests }),
          renderNegotiationPanel({ busy, hasCurrent: !!current, form: negForm, onForm: setNegForm, rows: negRows, contracts: negContracts, candidate: negCandidate, onLoadContracts: loadNegContracts, onRound: recordNegRound, onRefresh: refreshNegRows, onProject: projectNegotiation, onReadCandidate: readNegCandidate }),
          renderTurnGroups({ busy, proposals, onDownload: group => downloadTurnFinal(group) }),
          // P03-W03：文档往来（发出/回稿）、条款沿革、对方 markup 逐条处置、修订
          // 登记提案四区（各子区命名前缀 exchanges-/history-/markup-/proposals-，
          // 与 W02/W05/W07 等包函数不重叠；dirty 原稿不静默刷新）。
          renderExchangesPanel({ busy, hasCurrent: !!current, exchanges, form: exchangeForm, onForm: setExchangeForm, input: exchangeInput,
            onPrepare: prepareExchange, onSent: registerExchangeSent, onInspect: inspectReturn, onReceipt: registerReturn, onAdopt: adoptReturn, onRelink: relinkReturn, onRefresh: refreshExchanges }),
          renderClauseHistoryPanel({ busy, hasCurrent: !!current, query: historyQuery, onQuery: setHistoryQuery, onSearch: queryClauseHistory, onOpenSource: openHistorySource }),
          renderMarkupPanel({ busy, hasCurrent: !!current, items: markupItems, decisions: markupDecide, onDecision: setMarkupDecision, onRefresh: refreshMarkup, onDecide: decideMarkup }),
          renderRegistryPanel({ busy, hasCurrent: !!current, registry, onForm: value => setRegistry(state => ({ ...state, form: value })), onRefresh: refreshRegistry, onRegister: registerProposals, onApply: applyProposals }),
          // P03-W05（A0069）：作者筛选下拉与计数徽标——同名作者各修订仍按 native ID
          // 逐项可见可选；筛选只改可见集合不隐式处置。
          h('div', { className: 'jd-actions', 'data-author-filter': '1' },
            h('select', { value: authorFilter, disabled: busy, 'aria-label': '按作者筛选修订', onChange: event => setAuthorFilter(event.target.value) },
              h('option', { value: '', key: '' }, '全部作者（' + reviewRows.length + '）'),
              [...new Set(reviewRows.map(row => row.author || '未记作者'))].map(name => h('option', { value: name, key: name }, name + '（' + reviewRows.filter(row => (row.author || '未记作者') === name).length + '）'))),
            h('span', { className: 'jd-muted', 'data-review-count': visibleReviewRows.length + '/' + reviewRows.length }, '显示 ' + visibleReviewRows.length + '/' + reviewRows.length + ' 项')),
          h('h2', null, '修订审阅 ', h('span', null, visibleReviewRows.length)), h('p', { className: 'jd-muted' }, 'Agent 的修改以原生 Word 修订写入，保存后仍可在 Word 中审阅。'),
          proposals.filter(row => row.status === 'pending' || row.revision > (current?.revision || 0)).map(row => h('article', { key: row.id, className: 'jd-change' }, h('strong', null, row.author || 'Agent'), h('span', null, ' · 等待载入最新版本'), h('small', null, '修改前'), h('p', null, row.before), h('small', null, '修改后'), h('p', null, row.after))),
          // P13-W157（K0144）：组卡区——mike EditCardsSection 就地落地，批量接受/拒绝
          // 挂现 decide/save 动作（Context 注入；契约缺失渲染空态不崩）。
          h(EditCardsSectionContext.Provider, { value: { onDecide: (row, verb) => decide(row, verb), onSave: () => save(), onError: info => { if (alive.current) setError(info.message) } } },
            h(EditCardsSection, { pending: visibleReviewRows, cards: visibleReviewRows.map(row => card(row, false)), resolvedCount: resolvedRows.length })),
          !visibleReviewRows.length && h('p', { className: 'jd-muted' }, '当前没有待审阅修订。'), resolvedRows.length > 0 && h('details', null, h('summary', null, '已处理 ' + resolvedRows.length + ' 项'), resolvedRows.map(row => card(row, true))))))
  }
  // P02-W10 A0585：HTML 导入/粘贴入口——sanitizeImportedHtml 白名单净化后只进同一
  // 文档会话/侧栏预览（不写 canonical、不 POST 正文）；全程本地处理，离线不发请求；
  // 本地图片 data（data-import-origin=local-data）与显式允许 https 来源
  // （remote-https）区别显示；未确认时原件版本不变。
  async function importHtmlToSession({ html, documentId, revision } = {}) {
    const cleaned = sanitizeImportedHtml(String(html ?? ''))
    if (cleaned.trim() === '') throw new Error('净化后没有可导入内容（活动内容与非白名单属性已剥除）')
    const localData = (cleaned.match(/data-import-origin="local-data"/g) || []).length
    const remoteHttps = (cleaned.match(/data-import-origin="remote-https"/g) || []).length
    return { ok: true, html: cleaned, documentId: documentId ?? null, revision: revision ?? null,
      images: { localData, remoteHttps },
      note: '白名单净化通过（本地处理零网络）；只进侧栏预览，未写原件——接受后由 Agent 按同一原件链写修订。' }
  }

  // P03-W02 C029：双版本比对入口——当前稿为基准 + 本地选参考 DOCX，按次创建可取消
  // worker（vendor 技术储备原型 docxodus.worker.js 同源加载，消息协议照 vendor/worker-proxy.js
  // 同款：{id,type,…}→{id,type,success,…}），compareDocuments(当前稿,参考稿,
  // {authorName:'juscite'}) 出真实红线字节，getRevisions 出侧栏预览条目；无网络上传/
  // 轮询。异常、取消终止 worker 并释放结果；当前版本或参考改变即作废预览。
  // 打包注记：worker 与 wasm 从插件静态资产目录加载（不依赖根 node_modules）；
  // worker-proxy.js 的模块相对 import 在打包产物内不可靠，故此处按同一协议直连
  // 技术储备原型 worker 脚本，协议字段与取消语义与其保持一致。
  function createWorkerDocxodus({ wasmBasePath, signal, requestTimeoutMs = 120000 } = {}) {
    if (!wasmBasePath) throw new Error('缺少 docxodus wasm 资源地址（wasmBasePath）')
    const workerUrl = new URL('vendor/docxodus/dist/docxodus.worker.js', assetBase).href
    let sequence = 0, pending = new Map(), worker
    const release = () => { for (const request of pending.values()) { clearTimeout(request.timeout); request.reject(new Error('比较已取消')) } pending = new Map(); try { worker?.terminate() } catch { } worker = null }
    if (signal) signal.addEventListener('abort', release, { once: true })
    const call = (type, payload = {}) => new Promise((resolve, reject) => {
      if (!worker) throw new Error('比较 worker 已终止')
      const id = 'juscite-compare-' + ++sequence
      const timeout = setTimeout(() => { pending.delete(id); reject(new Error('Docxodus 操作超时：' + type)) }, requestTimeoutMs)
      pending.set(id, { resolve, reject, timeout })
      worker.postMessage({ id, type, ...payload })
    })
    const onMessage = event => {
      const { id, type, success, error } = event.data || {}
      if (type === 'ready') return
      const request = pending.get(id)
      if (!request) return
      clearTimeout(request.timeout); pending.delete(id)
      if (success === false) request.reject(new Error(error || 'Docxodus 操作失败：' + type))
      else request.resolve(event.data)
    }
    return (async () => {
      worker = new Worker(workerUrl, { type: 'module' })
      worker.addEventListener('message', onMessage)
      worker.addEventListener('error', event => { const first = pending.values().next(); if (!first.done) { release(); first.value.reject(new Error(event.message || 'Docxodus worker 加载失败')) } })
      await new Promise((resolve, reject) => {
        const readyTimeout = setTimeout(() => reject(new Error('Docxodus worker 未能在超时内就绪')), requestTimeoutMs)
        const onReady = event => { if (event.data?.type === 'ready') { clearTimeout(readyTimeout); worker.removeEventListener('message', onReady); resolve() } }
        worker.addEventListener('message', onReady)
      })
      await call('init', { wasmBasePath })
      return {
        compareDocuments: (left, right, options) => call('compareDocuments', { originalBytes: left, modifiedBytes: right, options })
          .then(result => result.documentBytes),
        getRevisions: bytes => call('getRevisions', { documentBytes: bytes }).then(result => result.revisions || []),
        terminate: release,
      }
    })()
  }
  // P03-W50（A0969）：补丁预览卡——Agent 批量修改前工具返回 changePreview 时的
  // 决定面：渲染 docId/base_revision 与每条 before/after/fidelity；「本次决定」
  // 批准/取消即时裁决（默认 POST /v1/approvals/{approvalId}，批准后的执行仍走
  // 现有 docx_edit 链），不因历史授权跳过——卡片恒渲染、无 approvalId 时只读展示
  // 并具名标注（不冒充可批准）。数据经 DocsPage 的 changePreview/onPatchDecision
  // props 接入（宿主接线归 Agent 会话面）。
  function renderPatchPreview({ preview, busy, onDecide } = {}) {
    if (!preview) return null
    const items = Array.isArray(preview.items) ? preview.items : []
    return h('section', { className: 'jd-stage', 'aria-label': '补丁预览', 'data-patch-preview': String(preview.patchId || '') },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '补丁预览（Agent 批量修改）'),
        h('p', { className: 'jd-muted' }, '文书 ' + (preview.documentId ?? preview.docId ?? '未记录')
          + ' · 基线版本 ' + (preview.baseRevision ?? preview.base_revision ?? '未记录')
          + ' · ' + items.length + ' 条修改')),
      h('p', { className: 'jd-muted', 'data-patch-notice': '1' }, '本次决定：批准后按现有 docx_edit 写入原生修订；历史授权不跳过本预览。'),
      items.map((row, index) => h('article', { className: 'jd-change', key: index, 'data-patch-item': String(row.index ?? index) },
        h('div', { className: 'jd-change-meta' }, h('strong', null, row.op || 'replace'),
          h('span', null, 'fidelity ' + (row.fidelity || 'unknown') + ' · 段 ' + (row.paragraphIndex ?? '未记录'))),
        h('div', { className: 'jd-before' }, h('small', null, '修改前'), h('p', null, row.before || '（插入）')),
        h('div', { className: 'jd-after' }, h('small', null, '修改后'), h('p', null, row.after || '（删除）')))),
      (preview.errors || []).length > 0 && h('p', { className: 'jd-error', role: 'alert' },
        '被具名拒绝的条目：' + preview.errors.map(row => '#' + (row.index ?? '?') + ' ' + (row.reason || '')).join('；')),
      typeof preview.approvalId === 'string' && preview.approvalId !== ''
        ? h('div', { className: 'jd-actions' },
            h('button', { type: 'button', disabled: !!busy, 'data-patch-approve': '1', onClick: () => onDecide?.('allow', preview) }, '批准执行（本次决定）'),
            h('button', { type: 'button', disabled: !!busy, 'data-patch-cancel': '1', onClick: () => onDecide?.('deny', preview) }, '取消'))
        : h('p', { className: 'jd-muted' }, '本次预览未绑定审批（无 approvalId），不冒充可批准；批准后的执行由 Agent 侧 docx_edit 走现有链。'))
  }

  // P03-W50（A1027）：格式规范化面板——选参考 DOCX 与 scope → 预览对齐目标（当前
  // 文书+版本+选中 section）→ 确认调 /format/reference → 结果入库副本并提示与原件
  // 差异（原件不覆盖；失败具名展示且原件不动）。
  function renderReferenceFormatPanel({ busy, hasCurrent, form, result, onForm, onPick } = {}) {
    const changes = (result && result.changes) || {}
    return h('section', { className: 'jd-stage', 'aria-label': '格式规范化', 'data-ref-format': result ? String(result.document_id || '') : '' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '格式规范化'),
        h('p', { className: 'jd-muted' }, '选参考 DOCX，按其页面几何与页眉/页脚对齐选中 section；正文对象不动，结果入库副本、原件不覆盖。'),
        h('div', { className: 'jd-actions' },
          h('select', { value: form.scope, disabled: busy || !hasCurrent, 'aria-label': '对齐范围',
            onChange: event => onForm?.(state => ({ ...state, scope: event.target.value })) },
            h('option', { value: 'all' }, '全部 section'),
            h('option', { value: '0' }, '第 1 节'), h('option', { value: '1' }, '第 2 节'),
            h('option', { value: '2' }, '第 3 节'), h('option', { value: '0,1,2' }, '第 1–3 节')),
          h('button', { type: 'button', disabled: busy || !hasCurrent, onClick: () => onPick?.() }, '选择参考 DOCX'))),
      form.name && h('p', { className: 'jd-muted' }, '对齐目标：当前文书已保存稿 · 参考件：' + form.name),
      result && h('div', null,
        h('p', { className: 'jd-muted' }, '来源 ' + result.source_document_id + '@r' + result.source_revision
          + ' → 副本 ' + result.document_id + '（版本 r' + result.revision + '）'),
        h('p', { className: 'jd-muted' }, '与原件差异：页面节 ' + (changes.page_sections_aligned ?? 0)
          + ' · 页眉复制 ' + (changes.headers_copied ?? 0)
          + ' · 页脚复制 ' + (changes.footers_copied ?? 0)
          + ' · 链接撤挂 ' + (changes.refs_unlinked ?? 0)
          + ' · PAGE 域保留 ' + (changes.page_fields_preserved ?? 0)),
        (result.skipped || []).length > 0 && h('p', { className: 'jd-error', role: 'alert' },
          '具名跳过：' + result.skipped.map(row => row.reason || row.item).join('；'))))
  }

  // P03-W02 C029/U0305：比较预览侧栏——方向/文档名/基准版本常显；预览条目与
  // 另存入口同源同一字节；仅格式差异/既有修订输入的局限提示写明（文字比较不得
  // 冒称格式比较，无差异也不给「整稿相同」误导结论）。状态/动作在 DocsPage。
  function renderComparePanel({ busy, hasCurrent, compare, onCompare, onSaveResult, onOpenResult, onCancelCompare }) {
    const invalidated = compare.preview && compare.baseRevision !== null && compare.currentRevision !== compare.baseRevision
    return h('section', { className: 'jd-stage', 'aria-label': '双版本比较' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '双版本比较（红线）'),
        h('p', { className: 'jd-muted' }, '当前已保存稿为基准，本地选参考 DOCX；Docxodus 引擎本地生成真实 Word 红线（插入/删除/移动），不做网络上传。'),
        h('div', { className: 'jd-actions' },
          h('button', { type: 'button', disabled: busy || !hasCurrent || compare.running, onClick: () => onCompare() }, '对比参考版本'),
          compare.running && h('button', { type: 'button', onClick: () => onCancelCompare() }, '取消比较'))),
      (compare.baseRevision !== null || compare.otherName) && h('p', { className: 'jd-muted' },
        '方向：当前稿 ↔ 参考稿 · 基准：' + (compare.documentTitle || '当前稿') + '@V' + compare.baseRevision + ' · 参考：' + (compare.otherName || '—')),
      compare.running && h('p', { className: 'jd-muted', role: 'status' }, 'Docxodus 比较运行中（首次运行需加载本地 WASM，可能需要数十秒）…'),
      compare.limitation && h('p', { className: 'jd-muted' }, compare.limitation),
      invalidated && h('p', { className: 'jd-error', role: 'alert' }, '当前版本已变化，比较预览作废——请重新比较后再另存。'),
      compare.preview && !invalidated && h('div', null,
        h('p', { className: 'jd-muted' }, '预览修订 ' + compare.preview.revisions.length + ' 条（与导出/另存为同一字节）'),
        compare.preview.revisions.slice(0, 50).map((row, index) => h('p', { className: 'jd-muted', key: index },
          (row.author ? row.author + ' · ' : '') + (row.type || row.revisionType || 'revision') + '：' + String(row.text || '').slice(0, 120))),
        h('div', { className: 'jd-actions' },
          h('button', { type: 'button', disabled: busy, onClick: () => onSaveResult() }, '另存为比较结果'),
          h('button', { type: 'button', disabled: busy, onClick: () => onOpenResult() }, '以新文书打开'))),
      compare.notice && h('p', { className: 'jd-muted', role: 'status' }, compare.notice))
  }
  // P03-W02 A0114：结构提案侧栏——structural-list 轮询数据就地展示：结构卡显示原
  // view 里的段落/表/行/cells/直接 spacing/位置，与仅文本卡区分；prepared 卡先应用
  // （structural-apply），applied 卡按组接受/拒绝（structural-decide）；native 分支
  // 卡只显示将走的 OnlyOffice typed 指引（执行归 ENG-DOCX-NATIVE 面）。dirty 保草稿、
  // 冲突不自动载新稿（按钮失败按既有 error 面具名显示）；OnlyOffice 原生对象 ID
  // 不传给 Docxodus（结构卡只用 leaf 目标句柄）。
  function renderStructuralPanel({ busy, hasCurrent, items, onApply, onDecide }) {
    const kindLabel = row => ({ paragraph_insert: '段落插入', table_row_insert: '表行插入', table_row_delete: '表行删除', paragraph_spacing_after: '段距调整' }[row.kind] || row.kind)
    const targetText = row => {
      const target = row.view?.target || {}
      if (row.kind === 'paragraph_insert') return '第 ' + (target.body_paragraph_number || '?') + ' 段' + (target.text ? '「' + String(target.text).slice(0, 40) + '」' + (row.operation?.position ? ' ' + row.operation.position : '') : '')
      if (row.kind === 'table_row_insert' || row.kind === 'table_row_delete') return '表 ' + target.table + ' 第 ' + target.row + ' 行（' + (target.columns || (target.cells || []).length || '?') + ' 列）' + (row.kind === 'table_row_delete' && target.cells ? ' · 原 cells 已冻结核对' : '')
      if (row.kind === 'paragraph_spacing_after') return '段「' + String(target.text || row.operation?.paragraphText || '').slice(0, 30) + '」段后距 ' + (row.operation?.spacingAfterPoints ?? '?') + 'pt（现 ' + (target.directAfter?.kind === 'twips' ? Number(target.directAfter.raw) / 20 + 'pt' : target.directAfter?.kind || '默认') + '）'
      return row.kind
    }
    const statusLabel = { prepared: '待应用', applied: '已写入修订（待决定）', accepted: '已接受', rejected: '已拒绝', stale: '已过期' }
    return h('section', { className: 'jd-stage', 'aria-label': '结构提案' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '结构提案 ', h('span', null, items.length)),
        h('p', { className: 'jd-muted' }, '段落插入/表行增删/段距调整以原生 Word 修订成组写入；结构卡带目标位置与原 cells/段距，与仅文本卡区分。')),
      !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书。'),
      !items.length && h('p', { className: 'jd-muted' }, '当前文书没有结构提案（Agent 准备后出现在这里）。'),
      items.map(row => h('article', { className: 'jd-change', key: row.id, 'data-proposal-id': row.id, 'data-kind': row.kind },
        h('div', { className: 'jd-change-meta' }, h('strong', null, kindLabel(row) + ' · ' + (row.author || 'Agent')), h('span', null, statusLabel[row.status] || row.status + ' · 基准 r' + row.baseRevision)),
        h('p', { className: 'jd-muted' }, '目标：' + targetText(row)),
        h('p', { className: 'jd-muted' }, '理由：' + (row.reason || '')),
        row.operation?.nativeOperation && h('p', { className: 'jd-notice' }, '该目标走 OnlyOffice 原生 typed 修订（SetSpacingAfter），由编辑器面执行保存；此卡不写 OOXML 布局。'),
        h('div', { className: 'jd-actions' },
          row.status === 'prepared' && h('button', { type: 'button', disabled: busy || !!row.operation?.nativeOperation, onClick: () => onApply(row) }, '应用'),
          row.status === 'applied' && h('button', { type: 'button', disabled: busy, onClick: () => onDecide(row, 'accept') }, '接受'),
          row.status === 'applied' && h('button', { type: 'button', disabled: busy, onClick: () => onDecide(row, 'reject') }, '拒绝')))))
  }

  // P03-W03 A0110：发出/回稿区——下载登记（prepareDownload 发真实副本文件）、
  // 发件登记（request_id 幂等）、上传回稿→七信号候选与 base、模型建议与人工确认
  // 分区、确认采用才提示将生成新版本；改关联只改 link；历史往来就地展示。
  function renderExchangesPanel({ busy, hasCurrent, exchanges, form, onForm, onPrepare, onSent, onInspect, onReceipt, onAdopt, onRelink, onRefresh, input }) {
    const inspection = exchanges.inspection
    return h('section', { className: 'jd-stage', 'aria-label': '发出/回稿', 'data-exchanges-panel': '1' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '发出/回稿 ', h('span', null, (exchanges.items || []).length + ' 条往来')),
        h('p', { className: 'jd-muted' }, '下载登记精确发件副本（普通下载不记 sent）；回稿按七信号出候选并要求人工确认，模型建议只是建议；确认采用才生成新版本。')),
      !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书。'),
      hasCurrent && h('div', { className: 'jd-actions' },
        h('input', { value: form.party, disabled: busy, placeholder: '对方（party，可空）', 'aria-label': '对方', style: { width: 140 }, onChange: event => onForm({ ...form, party: event.target.value }) }),
        h('input', { value: form.requestId, disabled: busy, placeholder: '请求标识（可空，自动）', 'aria-label': '请求标识', style: { width: 160 }, onChange: event => onForm({ ...form, requestId: event.target.value }) }),
        h('button', { type: 'button', disabled: busy, onClick: onPrepare }, '准备发件副本'),
        exchanges.prepared && h('button', { type: 'button', disabled: busy, onClick: onSent }, '登记发件'),
        h('button', { type: 'button', disabled: busy, onClick: () => input.current?.click() }, '上传回稿检查'),
        h('input', { type: 'file', accept: '.docx', ref: input, hidden: true, onChange: event => { const file = event.target.files[0]; event.target.value = ''; if (file) onInspect(file) } })),
      inspection && h('div', null,
        h('p', { className: 'jd-muted' }, '检查结论 ' + inspection.kind + ' · 完整 ' + String(inspection.complete) + (inspection.warnings?.length ? ' · 警示 ' + inspection.warnings.join('；') : '')),
        (inspection.candidates || []).map(row => h('article', { className: 'jd-change', key: row.versionId, 'data-return-candidate': row.versionId },
          h('div', { className: 'jd-change-meta' }, h('strong', null, row.documentName + ' r' + row.versionNumber), h('span', null, '信号 ' + (row.signals.join('+') || '（无强信号）') + ' · 置信 ' + row.score)),
          h('p', { className: 'jd-muted' }, row.reason))),
        !(inspection.candidates || []).length && h('p', { className: 'jd-muted' }, inspection.reason || '没有候选：确认为新文书或手工选基版。'),
        h('p', { className: 'jd-muted' }, '模型建议：' + '（本轮未接模型薄口——人工确认不受其阻塞）'),
        h('div', { className: 'jd-actions' },
          h('input', { value: form.baseRevision, disabled: busy, placeholder: '基版 revision', 'aria-label': '基版 revision', style: { width: 120 }, onChange: event => onForm({ ...form, baseRevision: event.target.value }) }),
          h('button', { type: 'button', disabled: busy, onClick: onReceipt }, '登记回稿（独立 artifact）'),
          h('button', { type: 'button', disabled: busy || !exchanges.receipt, onClick: onAdopt }, '确认采用（生成新版本）'),
          h('button', { type: 'button', disabled: busy || !exchanges.receipt, onClick: onRelink }, '改关联'))),
      exchanges.receipt && h('p', { className: 'jd-muted', 'data-return-receipt': exchanges.receipt.id }, '回稿已登记 · ' + exchanges.receipt.id + ' · 基版 r' + (exchanges.receipt.baseRevision ?? '—')),
      (exchanges.items || []).map(row => h('p', { className: 'jd-muted', key: row.id }, (row.kind === 'sent' ? '发出' : '收到') + ' · ' + (row.revision ?? row.receivedRevision ?? '—') + ' · ' + (row.party || '未记对方') + ' · ' + row.source)))
  }

  // P03-W03 A0111：条款沿革区——选中文本查历史；每条轮次显示证据类型/对应段落，
  // 记录显示作者/日期/源版并可跳源（跳源=下载该来源的精确物理文件，不悄跳现版）；
  // 无 reason 显示未记录。
  function renderClauseHistoryPanel({ busy, hasCurrent, query, onQuery, onSearch, onOpenSource }) {
    const result = query.result
    return h('section', { className: 'jd-stage', 'aria-label': '条款沿革', 'data-history-panel': '1' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '条款沿革'),
        h('p', { className: 'jd-muted' }, '粘贴/输入一段完整条款原文，按各保存版本做精确对应（相似但不同的条款不默认链接）；没记录显示未记录。')),
      !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书。'),
      hasCurrent && h('div', { className: 'jd-actions' },
        h('textarea', { value: query.text, disabled: busy, rows: 2, placeholder: '条款原文（完整段落）', 'aria-label': '条款原文',
          style: { flex: 1, font: 'inherit' }, onChange: event => onQuery({ ...query, text: event.target.value }) }),
        h('button', { type: 'button', disabled: busy || !query.text.trim(), onClick: onSearch }, '查历史')),
      result && h('div', null,
        result.anchor?.status !== 'verified' && h('p', { className: 'jd-error' }, '选区未能定位：' + (result.anchor?.reason || '')),
        (result.rounds || []).map(round => h('article', { className: 'jd-change', key: round.version.id, 'data-history-round': round.version.id },
          h('div', { className: 'jd-change-meta' }, h('strong', null, 'r' + round.version.number + (round.version.linkedReturn ? '（回稿分支）' : '')), h('span', null, round.status + (round.evidence ? ' · ' + round.evidence : ''))),
          round.reason && h('p', { className: 'jd-muted' }, round.reason),
          round.status === 'verified' && (round.reasons || []).map((reason, index) => h('p', { className: 'jd-muted', key: index },
            (reason.kind === 'comment' ? '批注' : reason.kind === 'decision' ? '决定' : '记录') + '：' + (reason.text || '（无文字记录）')
            + ' · 作者 ' + (reason.author || '未记录') + ' · 日期 ' + (reason.date || '未记录')
            + ' · 源 ' + (reason.source?.versionId || '未记录') + (reason.source?.id ? ' · ID ' + reason.source.id : ''))),
          round.status === 'verified' && !(round.reasons || []).length && h('p', { className: 'jd-muted' }, '未记录（本版没有对应批注/决定，不编造动机）'),
          round.status === 'verified' && h('div', { className: 'jd-actions' },
            (round.reasons || []).length ? h('button', { type: 'button', disabled: busy, onClick: () => onOpenSource(round) }, '跳源（下载精确物理文件）') : null)))))
  }

  // P03-W03 A0112：对方 markup 区——逐条 hold/接受/拒绝；Docxodus rev2 ID 只在本
  // 区决定循环使用（不冒充 OnlyOffice revision-ID）；不支持单元的 diagnostic 具名
  // 显示，原件仍可在主编辑器人工处理。
  function renderMarkupPanel({ busy, hasCurrent, items, decisions, onDecision, onRefresh, onDecide }) {
    const chosen = Object.keys(decisions).length
    const statusLabel = { supported: '', unsupported: '不可自动处理', malformed: '结构异常', ambiguous: '歧义' }
    return h('section', { className: 'jd-stage', 'aria-label': '对方修订与批注', 'data-markup-panel': '1' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '对方修订与批注 ', h('span', null, items.length + ' 条')),
        h('p', { className: 'jd-muted' }, '逐条 hold/接受/拒绝；hold 项不被连带；无法独立应用则整批不写版；同名作者的对方改动保持可见，不算我方批准。')),
      !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书。'),
      hasCurrent && h('div', { className: 'jd-actions' },
        h('button', { type: 'button', disabled: busy, onClick: onRefresh }, '拉取清单'),
        h('button', { type: 'button', disabled: busy || !chosen, onClick: onDecide }, '整批决定（' + chosen + '）')),
      hasCurrent && !items.length && h('p', { className: 'jd-muted' }, '当前没有待处理的对方修订（先拉取清单）。'),
      items.map(row => h('article', { className: 'jd-change', key: row.id, 'data-markup-id': row.id, 'data-markup-kind': row.kind },
        h('div', { className: 'jd-change-meta' }, h('strong', null, row.author || '未记作者'), h('span', null, row.kind + '/' + row.family + ' · ' + (row.scope || 'body') + (statusLabel[row.status] ? ' · ' + statusLabel[row.status] : ''))),
        h('p', { className: 'jd-muted' }, '位置 ' + (row.locations || []).map(place => (place.paragraph === null ? '?' : '段' + place.paragraph) + (place.side ? '(' + place.side + ')' : '') + (place.container ? '[' + place.container + ']' : '')).join('、') || '（未定位）'),
        (row.text || '') !== '' && h('p', null, row.text),
        row.diagnostic && h('p', { className: 'jd-error' }, '诊断 ' + row.diagnostic.code + '：' + row.diagnostic.message),
        h('div', { className: 'jd-actions' },
          [['accept', '接受'], ['reject', '拒绝'], ['hold', '待议']].map(([value, label]) =>
            h('button', { type: 'button', key: value, disabled: busy, onClick: () => onDecision(row.id, value),
              style: decisions[row.id] === value ? { fontWeight: 700 } : undefined }, label))))))
  }

  // P03-W03 A0113：提案区——register/conflicts/apply；superseded 与 rejected 分色
  // （superseded=被新提案取代≠否决）；应用失败提案仍 prepared，前一批 open_items
  // 仍可查看。
  function renderRegistryPanel({ busy, hasCurrent, registry, onForm, onRefresh, onRegister, onApply }) {
    const status = registry.status
    const items = status?.items || []
    const batches = status?.batch || null
    const statusLabel = { prepared: 'prepared', applied_native_pending: '已写入修订（待律师决定）', accepted_native: '已接受（原生）', rejected: '已拒绝', superseded: '已取代（非否决）' }
    const statusClass = { superseded: 'jd-muted', rejected: 'jd-error' }
    return h('section', { className: 'jd-stage', 'aria-label': '修订登记提案', 'data-registry-panel': '1' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '修订登记提案 ', h('span', null, items.length + ' 条 · 批次 ' + (batches?.batchId || '—'))),
        h('p', { className: 'jd-muted' }, '登记冻结提案（不动原件字节）；查冲突后成套应用（同 baseRevision，绑定保存事务）；superseded 与 rejected 分色；失败仍可查看前一批 open_items。')),
      !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书。'),
      hasCurrent && h('div', { className: 'jd-actions' },
        h('input', { value: registry.form.target, disabled: busy, placeholder: '段锚（原文短语）', 'aria-label': '段锚', style: { width: 180 }, onChange: event => onForm({ ...registry.form, target: event.target.value }) }),
        h('input', { value: registry.form.before, disabled: busy, placeholder: '修改前', 'aria-label': '修改前', style: { width: 140 }, onChange: event => onForm({ ...registry.form, before: event.target.value }) }),
        h('input', { value: registry.form.after, disabled: busy, placeholder: '修改后', 'aria-label': '修改后', style: { width: 140 }, onChange: event => onForm({ ...registry.form, after: event.target.value }) }),
        h('input', { value: registry.form.reason, disabled: busy, placeholder: '理由（可空）', 'aria-label': '理由', style: { width: 140 }, onChange: event => onForm({ ...registry.form, reason: event.target.value }) }),
        h('button', { type: 'button', disabled: busy || !registry.form.target.trim() || !registry.form.before || !registry.form.after, onClick: onRegister }, '登记提案'),
        h('button', { type: 'button', disabled: busy, onClick: onRefresh }, '查状态/open_items'),
        h('button', { type: 'button', disabled: busy || !items.some(row => row.status === 'prepared'), onClick: onApply }, '成套应用')),
      batches && batches.openItems?.length ? h('p', { className: 'jd-notice' }, '本批 open_items：' + batches.openItems.join('；')) : null,
      batches && !batches.openItems?.length && batches.batchId ? h('p', { className: 'jd-muted' }, '本批没有 open_items。') : null,
      items.map(row => h('article', { className: 'jd-change', key: row.id, 'data-registry-id': row.id, 'data-registry-status': row.status },
        h('div', { className: 'jd-change-meta' }, h('strong', null, row.kind + ' · r' + row.baseRevision), h('span', { className: statusClass[row.status] }, statusLabel[row.status] || row.status)),
        h('p', { className: 'jd-muted' }, '段锚：' + row.target + (row.occurrence ? ' #' + row.occurrence : '')),
        h('div', { className: 'jd-before' }, h('small', null, '修改前'), h('p', null, row.before || row.find || '（—）')),
        h('div', { className: 'jd-after' }, h('small', null, '修改后'), h('p', null, row.after || '（—）')),
        (row.reason || '') !== '' && h('p', { className: 'jd-muted' }, '理由：' + row.reason))))
  }

  // P02-W10 U0070：提案面板——「待建议」（提案服务 pending/recheck，尚未写原件）
  // 与「已写 native 红线」（Word 原生修订，走下方修订审阅）区分展示；
  // 批表格回读失败（verification=partial）具名展示「部分验证未完成」，不标全成功。
  function renderProposalsPanel({ proposals, nativeRows, onAccept, onReject, busy } = {}) {
    const pending = (proposals || []).filter(row => row.status === 'pending' || row.status === 'recheck')
    const actionButton = (text, onClick, props = {}) => h('button', { type: 'button', disabled: !!busy, onClick, ...props }, text)
    return h('div', { className: 'jd-proposals', 'aria-label': '变更提案' },
      h('h2', null, '变更提案 ', h('span', null, pending.length + ' 待建议 · ' + (nativeRows || []).length + ' 已写 native 红线')),
      h('p', { className: 'jd-muted' }, '「待建议」还没写进原件（接受后由 Agent 按同一原件链写原生修订）；「已写 native 红线」是已写入的 Word 修订，在修订审阅里逐项处理。'),
      !pending.length && h('p', { className: 'jd-muted' }, '当前没有待建议。'),
      pending.map(row => h('article', { className: 'jd-change', key: row.id, 'data-proposal-id': row.id, 'data-verification': row.verification || 'verified' },
        h('div', { className: 'jd-change-meta' }, h('strong', null, row.author || 'Agent'),
          h('span', null, (row.status === 'recheck' ? '待重核 · ' : '') + (row.kind || '建议') + ' · 基于 r' + row.base_revision)),
        row.verification === 'partial' && h('p', { className: 'jd-error' }, '部分验证未完成：' + (row.verification_error || '批表格回读失败，未确认全部生效')),
        h('p', { className: 'jd-muted' }, '定位：' + (row.anchor || '')),
        h('div', { className: 'jd-before' }, h('small', null, '修改前'), h('p', null, row.before || '（插入）')),
        h('div', { className: 'jd-after' }, h('small', null, '修改后'), h('p', null, row.after || '（删除）')),
        h('div', { className: 'jd-actions' }, actionButton('接受', () => onAccept?.(row)), actionButton('拒绝', () => onReject?.(row))))))
  }

  // P02-W01：模板批处理区块——「导入数据→列映射→逐行结果」。上传 xlsx/csv →
  // 字段/列映射预览（手工补映射）→ 首行预览 → 开始生成 → 逐行成功/失败/重试/
  // 停止列表，产物按行号回执可下载。
  function renderTemplateBatchArea({ busy, batch, templates, onTemplate, onEncoding, onFile, onMapping, onPreview, onStart, onRetry, onCancel, onDownload, batchInput }) {
    const read = batch.read
    const fields = (read && read.fields) || []
    const columns = (read && read.columns) || []
    const statusLabel = { queued: '排队', running: '生成中', completed: '成功', failed: '失败', cancelled: '已取消', interrupted: '已中断', skipped: '已跳过' }
    return h('div', { className: 'jd-batch', 'aria-label': '模板批处理' },
      h('h2', null, '模板批处理 ', h('span', null, batch.rows.length ? batch.rows.length + ' 行' : '导入数据→列映射→逐行结果')),
      h('p', { className: 'jd-muted' }, '选一个 DOCX 模板，导入 Excel/CSV 数据，核对列映射后逐行生成独立成品；失败行可只重试，源模板原件不改。'),
      h('div', { className: 'jd-actions' },
        h('select', { value: batch.templateId, disabled: busy, onChange: event => onTemplate(event.target.value), 'aria-label': '选择模板' },
          h('option', { value: '', key: '' }, '选择 DOCX 模板…'),
          templates.filter(row => row.docx_document_id).map(row => h('option', { value: row.id, key: row.id }, row.name + '（' + (row.engine || 'legacy') + '）'))),
        h('select', { value: batch.encoding, disabled: busy, onChange: event => onEncoding(event.target.value), 'aria-label': 'CSV 编码' },
          ['utf-8', 'gb18030'].map(item => h('option', { value: item, key: item }, 'CSV 编码 ' + item))),
        h('button', { type: 'button', disabled: busy || !batch.templateId, onClick: () => batchInput.current.click() }, '导入数据表'),
        read && h('button', { type: 'button', disabled: busy, onClick: onPreview }, '首行预览'),
        read && h('button', { type: 'button', disabled: busy, onClick: onStart }, '开始生成'),
        batch.batchId && batch.batchStatus === 'running' && h('button', { type: 'button', disabled: busy, onClick: onCancel }, '停止'),
        batch.batchId && h('button', { type: 'button', disabled: busy, onClick: onRetry }, '只重试失败行')),
      h('input', { type: 'file', accept: '.csv,.xlsx,.xls', ref: batchInput, hidden: true, onChange: event => { const file = event.target.files[0]; event.target.value = ''; if (file) onFile(file) } }),
      read && h('div', null,
        h('p', { className: 'jd-muted' }, '数据表：' + read.source + ' · ' + read.rows.length + ' 行 × ' + read.columns.length + ' 列'
          + ' · 引擎 ' + (read.template.engine || 'legacy') + ' · 源 r' + read.template.sourceRevision
          + (read.dropped.blank ? ' · 空行 ' + read.dropped.blank : '') + (read.dropped.header ? ' · 重复表头 ' + read.dropped.header : '')),
        h('details', null, h('summary', null, '列映射 ' + fields.length + ' 个字段（选列或留空）'),
          fields.map(field => h('div', { className: 'jd-actions', key: field.key, style: { margin: '4px 0' } },
            h('span', { style: { minWidth: 180 } }, field.label + (field.kind === 'optional' ? '（可选条款）' : '')),
            h('select', { value: batch.mapping[field.key] || '', disabled: busy, onChange: event => onMapping(field.key, event.target.value), 'aria-label': field.label + ' 映射列' },
              h('option', { value: '', key: '' }, '（不填，保留占位）'),
              columns.map(column => h('option', { value: column, key: column }, column)))))),
        batch.preview && h('p', { className: 'jd-muted' }, '首行预览：' + (batch.preview.missing.length
          ? '缺项 ' + batch.preview.missing.join('、') + '（占位保留高亮）'
          : '全部字段可填 · 引擎 ' + batch.preview.engine))),
      batch.batchId && h('div', null,
        h('p', { className: 'jd-muted' }, '批次 ' + batch.batchId.slice(0, 8) + ' · 状态 ' + (batch.batchStatus || '…')),
        batch.rows.map(row => h('article', { className: 'jd-change', key: row.row, 'data-batch-row': row.row },
          h('div', { className: 'jd-change-meta' }, h('strong', null, '表格第 ' + row.row + ' 行'), h('span', null, (statusLabel[row.status] || row.status)
            + (row.documentId ? ' · 产物 r' + row.revision : ''))),
          row.status === 'failed' && h('p', { className: 'jd-error' }, (row.error && row.error.code ? row.error.code + '：' : '') + ((row.error && row.error.message) || '失败')
            + (row.missing.length ? '（缺：' + row.missing.join('、') + '）' : '')),
          !!(row.missing.length && row.status !== 'failed') && h('p', { className: 'jd-muted' }, '未填（占位保留）：' + row.missing.join('、')),
          h('div', { className: 'jd-actions' },
            !!row.documentId && h('button', { type: 'button', disabled: busy, onClick: () => onDownload(row) }, '下载成品'))))))
  }

  // P02-W02：字段面板——字段类型/顺序/required/共享默认值 CRUD（状态与动作在
  // 调用方持有，此处纯渲染；沿 renderStructuralPanel 同款）。
  function renderFieldsPanel({ busy, fields, fieldTypes, onCreate, onUpdate, onRemove, defaultValueDraft, onDefaultValueDraft } = {}) {
    const list = fields || []
    const types = fieldTypes || []
    return h('section', { className: 'jd-stage', 'aria-label': '模板字段', 'data-fields-panel': '1' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '模板字段 ', h('span', null, list.length + ' 个字段 · ' + types.length + ' 种类型')),
        h('p', { className: 'jd-muted' }, '字段类型 / 顺序 / 必填 / 共享默认值。machineName 是映射稳定键不可改；展示名可改，改后映射不变。')),
      h('div', { className: 'jd-actions' },
        h('button', { type: 'button', disabled: busy, onClick: () => onCreate?.() }, '新建字段')),
      !list.length && h('p', { className: 'jd-muted' }, '该内容类型还没有绑定字段。'),
      list.map(field => h('article', { className: 'jd-change', key: field.id, 'data-ct-field-id': field.id },
        h('div', { className: 'jd-change-meta' }, h('strong', null, (field.displayName || field.machineName) + '（' + field.machineName + '）'),
          h('span', null, '第 ' + (Number(field.order) || 0) + ' 位' + (field.required ? ' · 必填' : ''))),
        h('div', { className: 'jd-actions' },
          h('button', { type: 'button', disabled: busy, onClick: () => onUpdate?.(field, 'displayName') }, '改展示名'),
          h('button', { type: 'button', disabled: busy, onClick: () => onUpdate?.(field, 'required') }, field.required ? '取消必填' : '设为必填'),
          h('button', { type: 'button', disabled: busy, onClick: () => onUpdate?.(field, 'order') }, '改顺序'),
          h('button', { type: 'button', disabled: busy, onClick: () => onRemove?.(field) }, '解除绑定')),
        h('p', { className: 'jd-muted' }, '共享默认值：' + (field.defaultValue === undefined || field.defaultValue === '' ? '（未设）' : JSON.stringify(field.defaultValue))
          + (defaultValueDraft && defaultValueDraft.fieldId === field.id ? ' · 草稿：' + defaultValueDraft.value : '')),
        defaultValueDraft && defaultValueDraft.fieldId === field.id && h('div', { className: 'jd-actions' },
          h('input', { value: defaultValueDraft.value, onChange: event => onDefaultValueDraft?.({ fieldId: field.id, value: event.target.value }), 'aria-label': field.machineName + ' 默认值草稿' }),
          h('button', { type: 'button', disabled: busy, onClick: () => onDefaultValueDraft?.({ fieldId: field.id, commit: true, value: defaultValueDraft.value }) }, '保存默认值')))))
  }

  // P02-W02：表单填写——浏览器原生类型约束（type=date/number/tel/email）配合
  // 服务端 validateField；错误按 fieldId 在原字段位置回显（含自定义 message），
  // 不静默少字段；0/false 合法值原样提交。
  function renderFormEntry({ busy, form, values, fieldErrors, onValue, onSubmit } = {}) {
    const fields = form?.fields || []
    const nativeType = field => ({ date: 'date', decimal: 'number', number: 'number', phone: 'tel', email: 'email', url: 'url' }[(field.fieldType || field.type || '').toLowerCase()] || 'text')
    const errorFor = field => (fieldErrors || []).find(row => row.fieldId === field.fieldId || row.fieldId === field.id)
    return h('section', { className: 'jd-stage', 'aria-label': '表单填写', 'data-form-entry': '1' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, form?.name || '表单'),
        h('p', { className: 'jd-muted' }, '按字段类型做浏览器原生约束；提交后服务端逐字段校验，错误在对应字段位置显示。')),
      fields.map(field => {
        const error = errorFor(field)
        const key = field.machineName || field.fieldId
        return h('div', { className: 'jd-actions', key: field.id, 'data-entry-field': field.fieldId, style: { margin: '6px 0', flexDirection: 'column', alignItems: 'stretch' } },
          h('label', null, (field.machineName || field.fieldId) + (field.validations?.some(v => (v.validation?.rule || v.rule) === 'required') ? ' *' : '')),
          h('input', { type: nativeType(field), value: values?.[key] ?? '', disabled: busy, onChange: event => onValue?.(field, event.target.value), 'aria-label': field.machineName || field.fieldId }),
          error && h('p', { className: 'jd-error', role: 'alert', 'data-entry-error': field.fieldId }, error.message || '校验失败'))
      }),
      h('div', { className: 'jd-actions' },
        h('button', { type: 'button', disabled: busy || !fields.length, onClick: () => onSubmit?.() }, '提交表单')))
  }

  // P03-W05（A0054/A0068/A0069）：按粒度批量处置入口——范围=按字面/按作者/全部
  //（字面/作者值复用 P03-W04 bulk 状态，不建第二份筛选状态）；确认后顺序循环逐项
  // 处置并推进度条，进度与成功/失败/剩余对账就地显示；空字面/空作者按钮禁用
  //（空筛选不隐式全选）。
  function renderBulkScopePanel({ busy, bulk, progress, onBulkScope }) {
    const literal = (bulk.literal || '').trim(), author = bulk.author || ''
    return h('section', { className: 'jd-stage', 'aria-label': '按粒度批量处置', 'data-bulk-scope': '1' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '按粒度批量处置'),
        h('p', { className: 'jd-muted' }, '按字面（含该文字的全部修订）/按作者（精确同名，含无文字项）/全部：确认对话框列出将处置的 native ID；顺序逐项处置，一项失败记录后继续，结束与原生修订实际数对账。')),
      h('div', { className: 'jd-actions' },
        h('button', { type: 'button', disabled: busy || literal === '', onClick: () => onBulkScope('literal', 'accept') }, '按字面批量接受'),
        h('button', { type: 'button', disabled: busy || literal === '', onClick: () => onBulkScope('literal', 'reject') }, '按字面批量拒绝'),
        h('button', { type: 'button', disabled: busy || author === '', onClick: () => onBulkScope('author', 'accept') }, '按作者批量接受'),
        h('button', { type: 'button', disabled: busy || author === '', onClick: () => onBulkScope('author', 'reject') }, '按作者批量拒绝'),
        h('button', { type: 'button', disabled: busy, onClick: () => onBulkScope('all', 'accept') }, '全部接受'),
        h('button', { type: 'button', disabled: busy, onClick: () => onBulkScope('all', 'reject') }, '全部拒绝')),
      literal !== '' && h('p', { className: 'jd-muted' }, '当前字面：' + literal),
      author !== '' && h('p', { className: 'jd-muted' }, '当前作者：' + author),
      progress && h('p', { className: 'jd-muted', role: 'status', 'data-bulk-progress': progress.done + '/' + progress.total },
        '进度 ' + progress.done + '/' + progress.total + ' · 成功 ' + progress.succeeded + ' · 失败 ' + progress.failed
        + (progress.remaining !== undefined ? ' · 剩余修订 ' + progress.remaining + ' 项' : '')))
  }
  // P03-W05（A0074/A0075）：审查输入面板——precheck 显示不可写具名原因（重复短语
  // 未唯一定位/缺建议/超范围/含新增待定 → 仅意见卡不写正文）；提交先 /reviews/lock
  //（同基版仅一条成功、基版过期具名拒绝）；「撤销本次审查」调 /reviews/undo
  //（已再编辑/旧快照具名拒绝，恢复同版）。
  function renderReviewsPanel({ busy, hasCurrent, reviewInput, onReviewInput, onPrecheck, onSubmit, onUndo, contractStale }) {
    const item = reviewInput.precheck
    return h('section', { className: 'jd-stage', 'aria-label': '审查输入', 'data-reviews-panel': '1' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '审查输入'),
        h('p', { className: 'jd-muted' }, '定位短语（必填）与上下文/建议/改文（可选）：核验未唯一定位、缺建议、超范围或含新增待定内容的意见只出意见卡，不写正文。')),
      contractStale && h('p', { className: 'jd-notice', role: 'note', 'data-contract-review-stale': contractStale }, contractStale + '（只读提示，不影响继续编辑或提交审查。）'),
      !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书再提交审查。'),
      hasCurrent && h('div', null,
        h('div', { className: 'jd-actions' },
          h('input', { value: reviewInput.find, disabled: busy, placeholder: '定位短语（必填）', 'aria-label': '审查定位短语', style: { width: 200 }, onChange: event => onReviewInput({ ...reviewInput, find: event.target.value }) }),
          h('input', { value: reviewInput.context, disabled: busy, placeholder: '上下文（可选）', 'aria-label': '审查上下文', style: { width: 140 }, onChange: event => onReviewInput({ ...reviewInput, context: event.target.value }) })),
        h('div', { className: 'jd-actions' },
          h('input', { value: reviewInput.suggestion, disabled: busy, placeholder: '修改建议（可写项必填）', 'aria-label': '审查修改建议', style: { width: 220 }, onChange: event => onReviewInput({ ...reviewInput, suggestion: event.target.value }) }),
          h('input', { value: reviewInput.replace, disabled: busy, placeholder: '改文内容（可选，缺省按建议）', 'aria-label': '审查改文内容', style: { width: 220 }, onChange: event => onReviewInput({ ...reviewInput, replace: event.target.value }) })),
        h('div', { className: 'jd-actions' },
          h('button', { type: 'button', disabled: busy || reviewInput.find.trim() === '', onClick: onPrecheck }, '核验可写性（precheck）'),
          h('button', { type: 'button', disabled: busy || reviewInput.find.trim() === '', onClick: onSubmit }, '提交审查（抢锁）'),
          h('button', { type: 'button', disabled: busy || !reviewInput.review, onClick: onUndo }, '撤销本次审查')),
        item && h('p', { className: item.eligible ? 'jd-muted' : 'jd-error', role: 'status', 'data-precheck-reason': item.reason || 'ok' },
          '核验：' + (item.eligible ? '可写（唯一命中且有建议）' : item.reason)),
        reviewInput.review && h('p', { className: 'jd-muted', 'data-review-state': reviewInput.review.status },
          '本次审查 ' + String(reviewInput.review.id).slice(0, 8) + ' · 基版 r' + reviewInput.review.base_revision + ' · 序 ' + reviewInput.review.issue_seq + ' · 状态 ' + reviewInput.review.status)))
  }
  // P03-W04（G012）：Word 修订清单与三种粒度批量审阅侧栏——/docx/tracked-changes
  // 枚举就地展示 author/type/text/date 四字段（缺日期显示未记录）；按字面/按作者/
  // 全部筛选出工作集，全选框一次勾选工作集；确认按钮把勾选 w:id 集合交 onDecide
  // POST /docx/decide；空筛选不隐式全选（工作集为空时只提示，不出按钮）。
  function renderTrackedPanel({ busy, items, scope, bulk, onBulk, onDecide }) {
    const authors = [...new Set((items || []).map(row => row.author).filter(Boolean))]
    const workset = trackedBulkWorkset(items, bulk)
    const allChecked = workset.length > 0 && workset.every(row => bulk.checked[row.id])
    const someChecked = workset.some(row => bulk.checked[row.id])
    const kindLabel = { ins: '插入', del: '删除' }
    return h('section', { className: 'jd-stage', 'aria-label': 'Word 修订清单', 'data-tracked-panel': '1' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, 'Word 修订清单 ', h('span', null, (items || []).length)),
        h('p', { className: 'jd-muted' }, '文档正文 Word 原生修订枚举（' + (scope || 'word/document.xml') + '）；缺日期显示未记录。按粒度筛选出工作集，勾选后整批接受/拒绝；空筛选不做隐式全选。')),
      h('div', { className: 'jd-actions' },
        h('select', { value: bulk.grain, disabled: busy, 'aria-label': '筛选粒度', onChange: event => onBulk({ ...bulk, grain: event.target.value, checked: {} }) },
          [['literal', '按字面'], ['author', '按作者'], ['all', '全部']].map(([value, label]) => h('option', { value, key: value }, label))),
        bulk.grain === 'literal' && h('input', { type: 'text', value: bulk.literal, disabled: busy, placeholder: '包含文字（空=不选）', 'aria-label': '按字面筛选', style: { width: 150 }, onChange: event => onBulk({ ...bulk, literal: event.target.value, checked: {} }) }),
        bulk.grain === 'author' && h('select', { value: bulk.author, disabled: busy, 'aria-label': '按作者筛选', onChange: event => onBulk({ ...bulk, author: event.target.value, checked: {} }) },
          h('option', { value: '', key: '' }, '选择作者（空=不选）'), authors.map(name => h('option', { value: name, key: name }, name))),
        workset.length > 0 && h('label', null, h('input', { type: 'checkbox', checked: allChecked, disabled: busy, 'aria-label': '全选工作集', onChange: event => onBulk({ ...bulk, checked: Object.fromEntries(workset.map(row => [row.id, event.target.checked])) }) }), '全选工作集'),
        h('button', { type: 'button', disabled: busy || !someChecked, onClick: () => onDecide('accept') }, '接受所选'),
        h('button', { type: 'button', disabled: busy || !someChecked, onClick: () => onDecide('reject') }, '拒绝所选')),
      workset.length === 0 && h('p', { className: 'jd-muted' }, '当前筛选没有修订（空筛选不做隐式全选）。'),
      workset.map(row => h('article', { className: 'jd-change', key: row.id, 'data-tracked-id': row.id },
        h('div', { className: 'jd-change-meta' },
          h('label', null, h('input', { type: 'checkbox', checked: !!bulk.checked[row.id], disabled: busy, 'aria-label': '选择修订 #' + row.id, onChange: event => onBulk({ ...bulk, checked: { ...bulk.checked, [row.id]: event.target.checked } }) }), ' #' + row.id),
          h('span', null, kindLabel[row.kind] || row.kind)),
        h('p', { className: 'jd-muted' }, '作者 ' + (row.author || '未记录') + ' · 日期 ' + (row.date || '未记录')),
        (row.text || '') !== '' && h('p', null, row.text))))
  }

  // P03-W04（A0121）：Agent 修订按 turnId 折叠为一逻辑组——组内每次实际 revision
  // 可见；组级「下载最终修订稿」按组内最大 revision 调 docx/open 下载（物理版本
  // 不可变）。无 turnId 的旧事件不折叠，原样在修订审阅列表。
  function renderTurnGroups({ busy, proposals, onDownload }) {
    const groups = new Map()
    for (const row of proposals || []) {
      if (!row.turnId) continue
      const group = groups.get(row.turnId) || { turnId: row.turnId, members: [] }
      group.members.push(row)
      groups.set(row.turnId, group)
    }
    if (!groups.size) return null
    return h('div', { className: 'jd-turn-groups', 'data-turn-groups': '1' }, [...groups.values()].map(group => h('article', { className: 'jd-change', key: group.turnId, 'data-turn-id': group.turnId },
      h('div', { className: 'jd-change-meta' }, h('strong', null, 'Agent 修订组 ' + String(group.turnId).slice(0, 14)), h('span', null, group.members.length + ' 次调用')),
      group.members.map(member => h('p', { className: 'jd-muted', key: member.id }, 'r' + member.revision + ' · ' + (member.before || '（插入）') + ' → ' + (member.after || '（删除）') + ' · ' + (member.status || ''))),
      h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy, onClick: () => onDownload(group) }, '下载最终修订稿')))))
  }

  // P02-W02：块面板——正文/图表两类型可见、插入（物化独立副本）、CSV 批量导入
  // 逐行结果；图表未配置渲染的具名失败原样显示，不冒充成功。
  function renderBlocksPanel({ busy, blocks, importResult, renderError, onInsert, onRender, onImportFile, onImportStart, importInput, importMapping, onImportMapping } = {}) {
    const list = blocks || []
    const kindLabel = { content: '正文片段', dataset: '数据集图表' }
    return h('section', { className: 'jd-stage', 'aria-label': '块库', 'data-blocks-panel': '1' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '块库 ', h('span', null, list.length + ' 个块')),
        h('p', { className: 'jd-muted' }, '正文片段与数据集图表分类型展示；插入生成独立副本不改块库；CSV 批量导入按行回执。')),
      h('div', { className: 'jd-actions' },
        h('button', { type: 'button', disabled: busy, onClick: () => onImportFile?.() }, '导入块模板 CSV'),
        h('input', { type: 'file', accept: '.csv', ref: importInput, hidden: true, onChange: event => { const file = event.target.files[0]; event.target.value = ''; if (file) onImportStart?.(file) } }),
        h('input', { value: importMapping?.body ?? '', disabled: busy, placeholder: '正文列名', onChange: event => onImportMapping?.({ ...importMapping, body: event.target.value }), 'aria-label': '正文列名', style: { maxWidth: 140 } })),
      importResult && h('p', { className: 'jd-muted', 'data-import-result': '1' },
        '导入 ' + importResult.total + ' 行：成功 ' + (importResult.total - importResult.failed) + '，失败 ' + importResult.failed),
      importResult?.results?.map(row => h('p', { className: row.ok ? 'jd-muted' : 'jd-error', key: row.row, 'data-import-row': row.row },
        '第 ' + row.row + ' 行：' + (row.ok ? '成功（' + row.title + '）' : row.error || '失败'))),
      list.map(block => h('article', { className: 'jd-change', key: block.id, 'data-block-id': block.id, 'data-block-kind': block.kind },
        h('div', { className: 'jd-change-meta' }, h('strong', null, block.title), h('span', null, (kindLabel[block.kind] || block.kind) + ' · v' + block.version)),
        block.kind === 'content' && h('p', { className: 'jd-muted' }, String(block.body || '').slice(0, 160)),
        block.kind === 'dataset' && renderError && renderError.blockId === block.id && h('p', { className: 'jd-error', role: 'alert', 'data-render-error': block.id }, renderError.message),
        h('div', { className: 'jd-actions' },
          h('button', { type: 'button', disabled: busy, onClick: () => onInsert?.(block) }, '插入为独立副本'),
          block.kind === 'dataset' && h('button', { type: 'button', disabled: busy, onClick: () => onRender?.(block) }, '渲染图表')))))
  }

  // ===== P03-W07（A0061/A0065/A0128/A0132/A0155）：文档读取定位、书签条款、变更
  // watch、统一错误壳与选区工具五件——ms-word-addin office/ 五文件与 features/tools/
  // 五件按卡转录适配（来源仓库/版本/逐件映射与改法登记见 PROVENANCE.md P03-W07 节）。
  // Word.run/range/Office binding 全部换已读 OnlyOffice 7.4.1 原生 API（vendor sdk
  // 实查钉住成员：ApiDocument.Search(text,matchCase)/GetBookmarkRange/
  // GetAllBookmarksNames、ApiRange.AddBookmark/GetText/Select、
  // asc_registerCallback/asc_unregisterCallback、asc_getDocumentProtection、
  // asc_GetSelectedText/asc_GetSelectionBounds）；原业务规则与纯函数保留；
  // 当前 raw CAS 不变。

  // ---- A0128：OfficeError typed 错误壳（kinds：protected/not_found/
  // anchor_ambiguous/unsupported；照 ms-word-addin run.ts OfficeError 形状做
  // 错误工厂，调用方统一抛）。用户提示为中文，不依赖 English substring 匹配。
  const OFFICE_ERROR_HINTS = {
    protected: '文书受保护或只读，无法修改：请在编辑器「保护/限制编辑」菜单解除限制，或另存副本后操作。',
    not_found: '目标文本未在文书中找到：请核对原文（引号、标点或自动编号可能与正文不同）。',
    anchor_ambiguous: '目标文本在文书中出现多处：请先选中具体位置再操作，或补充上下文后重试。',
    unsupported: '当前编辑器不支持该操作：请在 Word/OnlyOffice 原生菜单中处理。',
  }
  function officeError(kind, message) {
    const hint = OFFICE_ERROR_HINTS[kind] || '文书操作未完成。'
    const error = new Error(message ? hint + '（' + message + '）' : hint)
    error.name = 'OfficeError'
    error.kind = kind
    error.code = kind
    return error
  }
  // 原生未知错误：保具体内容具名上升，不统一变 protected（A0128：原生未知错误
  // 保具体内容，不统一变保护）。
  function officeUnknownError(operation, failure) {
    const message = String((failure && failure.message) || failure || '')
    const error = new Error(operation + '未完成：' + (message || '原因未知'))
    error.name = 'OfficeError'
    error.kind = 'unknown'
    error.code = failure && failure.code ? failure.code : undefined
    return error
  }
  // 保护检测：native asc_getDocumentProtection 存在性判断（pinned SDK E9f 实有）；
  // 判定面沿 vendor documenteditor main/app.js 同款——asc_getEditType() 对照
  // Asc.c_oAscEDocProtect（{Comments:0,Forms:1,None:2,ReadOnly:3,TrackedChanges:4}，
  // pinned sdk-all.js Asc.USa 映射实查），非 None 即受保护。未保护/不可用返回 null。
  function documentProtectionState(api) {
    if (!api || typeof api.asc_getDocumentProtection !== 'function') return null
    let state
    try { state = api.asc_getDocumentProtection() } catch { return null }
    const editType = state && typeof state.asc_getEditType === 'function' ? state.asc_getEditType() : null
    if (state == null || editType == null || editType === 2) return null
    const labels = { 0: '仅批注', 1: '仅表单', 3: '只读', 4: '仅修订' }
    return { kind: 'protected', reason: '文书已设置保护：' + (labels[editType] || '限制编辑'), editType }
  }

  // ---- A0132：搜索定位族（容差升级/枚举剥离/extra scopes）。
  const WORD_SEARCH_LIMIT = 255
  // 原 search.ts searchWindow：多段取首个非空行；>255 先词边界截，窗口无空格
  //（中文常态）按原 fallback 硬截 255。
  function searchWindow(query) {
    const firstLine = query.split(/\r\n|\r|\n/).map(s => s.trim()).find(Boolean)
    const line = firstLine ?? query
    if (line.length <= WORD_SEARCH_LIMIT) return line
    const slice = line.slice(0, WORD_SEARCH_LIMIT)
    const lastSpace = slice.lastIndexOf(' ')
    return lastSpace > 40 ? slice.slice(0, lastSpace) : slice
  }
  // 原 search.ts stripLeadingEnumerator：剥 "5.2"/"(a)"/"Section 4."/"IV." 型前导
  // 编号（中文条款加 第…条/款/项 形态）。适配：数字分支补可选尾点（原 docstring
  // 声明剥 "Section 4."，原正则数字分支无尾点、实际剥不掉——按原声明意图修正确认
  // 行为，登记 PROVENANCE）；只在精确未命中后作重试，不过度剥离；没剥到返回 ''。
  function stripLeadingEnumerator(s) {
    const stripped = s.replace(
      /^\s*(?:section|article|clause|第)?\s*(?:\d+(?:\.\d+)*[.]?(?:条|款|项)?|\([a-z0-9]{1,4}\)|[a-z]{1,2}[.)]|[ivxlcdm]+[.)])\s+/i,
      '',
    )
    return stripped !== s ? stripped.trim() : ''
  }
  // 容差变体规整（替代原 ASCII wildcard——卡已判：ASCII ? 通配把中文全变 ?、
  // 评分平局仍首个，不搬）。全角→半角 / 半角→全角 / 空白坍缩三向变体；命中后按
  // 同一规整复核（文字不同不得因变体通过）。
  const FULLWIDTH_TO_HALF = { '，': ',', '。': '.', '：': ':', '；': ';', '（': '(', '）': ')', '《': '<', '》': '>', '＂': '"', '“': '"', '”': '"', '‘': "'", '’': "'", '！': '!', '？': '?', '【': '[', '】': ']', '、': ',', '－': '-', '～': '~', '％': '%', '＋': '+', '＝': '=', '＃': '#', '＊': '*', '＠': '@', '　': ' ' }
  const HALF_TO_FULL = { ',': '，', '.': '。', ':': '：', ';': '；', '(': '（', ')': '）', '!': '！', '?': '？' }
  const normalizeHalf = s => s.replace(/[，。：；（）《》＂“”‘’！？【】、－～％＋＝＃＊＠　]/g, ch => FULLWIDTH_TO_HALF[ch] ?? ch)
  const normalizeFull = s => s.replace(/[,.;:()!?]/g, ch => HALF_TO_FULL[ch] ?? ch)
  const collapseSpace = s => s.replace(/\s+/g, ' ').trim()
  // body 之外的 story 文本面（页眉/页脚/脚注/尾注）——A0132 extra scopes。OnlyOffice
  // builder 无 header/footer 内 Search（vendor sdk 实查 ApiHeaderFooter 无 Search
  // 方法），页眉页脚按 GetSections().GetHeader/GetFooter('default',false) →
  // GetElement(i).GetText() 的文本面收集；脚注/尾注 GetFootnotesFirstParagraphs/
  // GetEndNotesFirstParagraphs 返回 ApiRange（可逐范围 Search）。宿主缺面跳过，
  // 不可读的 scope 不总称 not_found（具名缺项）。
  function gatherExtraScopes(doc) {
    const scopes = []
    let sections = []
    try { sections = doc.GetSections() || [] } catch { sections = [] }
    const scanElements = (container, scope) => {
      const texts = []
      try {
        const count = container.GetElementsCount()
        for (let index = 0; index < count; index++) {
          const element = container.GetElement(index)
          const text = element && typeof element.GetText === 'function' ? element.GetText() : ''
          if (text && text.trim()) texts.push(text.trim())
        }
      } catch { texts.length = 0 }
      if (texts.length > 0) scopes.push({ scope, texts, ranges: null })
    }
    for (const section of sections) {
      let header = null, footer = null
      try { header = section.GetHeader('default', false) } catch { header = null }
      try { footer = section.GetFooter('default', false) } catch { footer = null }
      if (header) scanElements(header, '页眉')
      if (footer) scanElements(footer, '页脚')
    }
    for (const [method, scope] of [['GetFootnotesFirstParagraphs', '脚注'], ['GetEndNotesFirstParagraphs', '尾注']]) {
      try {
        const ranges = doc[method]() || []
        const texts = ranges.map(range => { try { return range.GetText() } catch { return '' } }).filter(text => text && text.trim())
        if (texts.length > 0) scopes.push({ scope, texts, ranges })
      } catch { /* 宿主缺脚注/尾注面则跳过该 scope */ }
    }
    return scopes
  }
  // scope 键→story 标签（extra scope 搜索用）。
  const EXTRA_SCOPE_KEYS = { header: '页眉', footer: '页脚', footnote: '脚注', endnote: '尾注' }
  // 在指定 extra scope 内按变体梯搜索。ranges 型 scope（脚注/尾注）走原生
  // ApiRange.Search + 容差复核；文本型 scope（页眉/页脚）走规整文本面 includes。
  function searchExtraScope(doc, scopeKey, variants) {
    const label = EXTRA_SCOPE_KEYS[scopeKey]
    const scopes = gatherExtraScopes(doc).filter(extra => extra.scope === label)
    for (const extra of scopes) {
      if (extra.ranges) {
        for (const variant of variants) {
          let hits = []
          for (const scopeRange of extra.ranges) { try { hits = hits.concat(scopeRange.Search(variant.needle, variant.matchCase) || []) } catch { /* 单范围不可搜则跳过 */ } }
          const verified = hits.filter(range => {
            if (!variant.verify) return true
            try { return variant.verify(range.GetText()) === variant.verify(variant.needle) } catch { return false }
          })
          if (verified.length > 0) return { status: verified.length > 1 ? 'ambiguous' : 'found', needle: variant.needle, scope: extra.scope, hits: verified }
        }
      } else {
        for (const variant of variants) {
          const texts = extra.texts.filter(text => collapseSpace(text).includes(collapseSpace(variant.needle)))
          if (texts.length > 0) return { status: texts.length > 1 ? 'ambiguous' : 'found', needle: variant.needle, scope: extra.scope, texts }
        }
      }
    }
    return { status: 'not_found' }
  }
  // body 变体梯（精确→忽略大小写→全角/半角标点规整→空白坍缩；非精确变体候选按
  // 同一规整复核一致才收——文字不同不得因变体通过全 range 复核）。
  function searchBodyVariants(doc, variants) {
    for (const variant of variants) {
      let found = []
      try { found = doc.Search(variant.needle, variant.matchCase) || [] } catch { found = [] }
      const ranges = found.filter(range => {
        if (!variant.verify) return true
        try { return variant.verify(range.GetText()) === variant.verify(variant.needle) } catch { return false }
      })
      if (ranges.length > 0) return { status: ranges.length > 1 ? 'ambiguous' : 'found', needle: variant.needle, scope: 'body', hits: ranges }
    }
    return { status: 'not_found' }
  }
  // 定位主入口（A0132）：scope 语义按卡——指定 scope 直接搜该 scope（不因 body 恰有
  // 同文跳错 story）；'body' 缺失后 gatherExtraScopes 顺序补搜；未知 scope 在所有
  // story 列候选（无随机首项）。容差升级（忽略大小写→全角/半角标点规整→空白坍缩）
  // 与自动编号剥离重试；命中多处返回 {status:'ambiguous',candidates} 不选首项。
  // 返回 {status:'found',range|text} / {status:'ambiguous',candidates} /
  // {status:'not_found',attempts}；native 不就绪抛 officeError('unsupported')。
  function findRanges(native, query, options = {}) {
    const api = typeof native === 'function' ? native() : native
    if (!api || typeof api.GetDocument !== 'function') throw officeError('unsupported', '编辑器未就绪')
    const doc = api.GetDocument()
    if (typeof doc.Search !== 'function') throw officeError('unsupported', '编辑器未提供 Search 面')
    const scope = String(options.scope ?? 'body')
    const trimmed = String(query ?? '').trim()
    if (!trimmed) return { status: 'not_found', reason: '查询为空', attempts: [] }
    const attempts = [trimmed]
    const stripped = stripLeadingEnumerator(trimmed)
    if (stripped && stripped !== trimmed) attempts.push(stripped)
    const log = []
    const variantsFor = needle => [
      { needle, matchCase: true, verify: null },
      { needle, matchCase: false, verify: null },
      { needle: normalizeHalf(needle), matchCase: false, verify: collapseSpace },
      { needle: normalizeFull(needle), matchCase: false, verify: collapseSpace },
      { needle: collapseSpace(needle), matchCase: false, verify: collapseSpace },
    ].filter(variant => variant.needle && variant.needle.trim())
    const candidateOf = (hit, index, scopeLabel) => ({ index, scope: scopeLabel, ...(hit.range !== undefined ? { range: hit.range, text: safeRangeText(hit.range) } : { text: hit.text, range: null }) })
    for (const attempt of attempts) {
      const needle = searchWindow(attempt)
      const variants = variantsFor(needle)
      if (EXTRA_SCOPE_KEYS[scope]) {
        const result = searchExtraScope(doc, scope, variants)
        if (result.status !== 'not_found') {
          log.push({ attempt, scope, hits: result.status === 'found' ? 1 : result.hits.length ?? result.texts?.length ?? 1 })
          return result.status === 'found'
            ? { status: 'found', needle: result.needle, scope: result.scope, ...(result.hits ? { range: result.hits[0] } : { text: result.texts[0], range: null }), attempts: log }
            : { status: 'ambiguous', needle: result.needle, candidates: (result.hits || result.texts.map(text => ({ text }))).map((hit, index) => candidateOf(hit, index, result.scope)), attempts: log }
        }
        log.push({ attempt, scope, hits: 0 })
        continue
      }
      if (scope !== 'body') {
        // 未知 scope：所有 story 列候选，不因 body 恰有同文就跳错页眉。
        const collected = []
        const bodyResult = searchBodyVariants(doc, variants)
        if (bodyResult.status !== 'not_found') collected.push(...(bodyResult.hits || []).map(range => ({ range, scope: 'body' })))
        for (const key of Object.keys(EXTRA_SCOPE_KEYS)) {
          const extraResult = searchExtraScope(doc, key, variants)
          if (extraResult.status === 'found') collected.push(extraResult.hits ? { range: extraResult.hits[0], scope: extraResult.scope } : { text: extraResult.texts[0], scope: extraResult.scope })
          else if (extraResult.status === 'ambiguous') collected.push(...(extraResult.hits || extraResult.texts.map(text => ({ text }))).map(hit => ({ ...hit, scope: extraResult.scope })))
        }
        if (collected.length === 1) return { status: 'found', needle: variants[0].needle, ...(collected[0].range !== undefined ? { range: collected[0].range } : { text: collected[0].text, range: null }), scope: collected[0].scope, attempts: log }
        if (collected.length > 1) return { status: 'ambiguous', needle: variants[0].needle, candidates: collected.map((hit, index) => candidateOf(hit, index, hit.scope)), attempts: log }
        log.push({ attempt, scope, hits: 0 })
        continue
      }
      const bodyResult = searchBodyVariants(doc, variants)
      if (bodyResult.status === 'found') { log.push({ attempt, variant: 'body', hits: 1 }); return { status: 'found', needle: bodyResult.needle, range: bodyResult.hits[0], scope: 'body', attempts: log } }
      if (bodyResult.status === 'ambiguous') {
        log.push({ attempt, variant: 'body', hits: bodyResult.hits.length })
        return { status: 'ambiguous', needle: bodyResult.needle, candidates: bodyResult.hits.map((range, index) => candidateOf({ range }, index, 'body')), attempts: log }
      }
      // body 未命中 → extra scopes 顺序补搜（页眉→页脚→脚注→尾注）。
      for (const key of Object.keys(EXTRA_SCOPE_KEYS)) {
        const extraResult = searchExtraScope(doc, key, variants)
        if (extraResult.status === 'found') { log.push({ attempt, variant: key, hits: 1 }); return { status: 'found', needle: extraResult.needle, ...(extraResult.hits ? { range: extraResult.hits[0] } : { text: extraResult.texts[0], range: null }), scope: extraResult.scope, attempts: log } }
        if (extraResult.status === 'ambiguous') {
          log.push({ attempt, variant: key, hits: (extraResult.hits || extraResult.texts).length })
          return { status: 'ambiguous', needle: extraResult.needle, candidates: (extraResult.hits || extraResult.texts.map(text => ({ text }))).map((hit, index) => candidateOf(hit, index, extraResult.scope)), attempts: log }
        }
      }
      log.push({ attempt, variant: 'none', hits: 0 })
    }
    return { status: 'not_found', attempts: log }
  }
  const safeRangeText = range => { try { return range.GetText() } catch { return '' } }
  // ---- A0061：书签条款 + 跳转。
  // 书签名规则（pinned SDK asc_CheckNewBookmarkName：\pL(\pL|_|\pN){0,39}，≤40 字符）：
  // juscite_ 前缀 + 稳定 proposal/issue ID 净化截断；不用条款全文/文本 hash。
  function bookmarkNameFor(id) {
    const sanitized = String(id ?? '').replace(/[^A-Za-z0-9_]/g, '_').slice(0, 32) || 'anchor'
    return ('juscite_' + sanitized).slice(0, 40)
  }
  // 给每个条款在「整条原文+上下文冻结的唯一目标」原生段创建书签（native
  // ApiRange.AddBookmark）。同文多处先按原文+上下文冻结唯一目标（findBestRange
  // 长度评分只作候选导航、不据此落锚——卡已判），仍多处则不选首项、失败入 failed
  // 带候选数；保护文书具名拒绝。返回 {created, failed}；书签关联真实 proposal/
  // issue ID（items[].id），书签名→ID 映射随 created 返回给调用方存卡。
  async function bookmarkClauses(native, items) {
    const api = typeof native === 'function' ? native() : native
    if (!api || typeof api.GetDocument !== 'function') throw officeError('unsupported', '编辑器未就绪')
    const protection = documentProtectionState(api)
    if (protection) throw officeError(protection.kind, protection.reason)
    const created = [], failed = []
    for (const item of Array.isArray(items) ? items : []) {
      const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : bookmarkNameFor(item.id)
      const query = String(item.query ?? item.text ?? '').trim()
      if (!query) { failed.push({ id: item.id, name, reason: '条款查询为空' }); continue }
      try {
        let located = findRanges(api, query)
        if (located.status === 'ambiguous') {
          const before = String(item.contextBefore ?? '').trim(), after = String(item.contextAfter ?? '').trim()
          if (before || after) {
            // 整条原文+上下文冻结：上下文与条款在段内相邻（直接连排，不加空格）；
            // 冻结后仍不唯一/未找到则不选首项、失败带候选数。
            const frozen = findRanges(api, before + query + after)
            if (frozen.status === 'found') located = frozen
          }
        }
        if (located.status !== 'found') {
          failed.push({ id: item.id, name, reason: located.status === 'ambiguous' ? '目标文本出现 ' + located.candidates.length + ' 处，未唯一定位（不选首项）' : '目标文本未找到' })
          continue
        }
        const range = located.range
        if (!range || typeof range.AddBookmark !== 'function') { failed.push({ id: item.id, name, reason: '编辑器未提供 ApiRange.AddBookmark 面' }); continue }
        range.AddBookmark(name)
        created.push({ id: item.id, name, query, scope: located.scope, documentId: item.documentId ?? null, revision: item.revision ?? null })
      } catch (failure) {
        failed.push({ id: item.id, name, reason: String((failure && failure.message) || failure || '书签创建失败') })
      }
    }
    return { created, failed }
  }
  // 按名跳转：书签缺失/被删（GetAllBookmarksNames 不含）→ {status:'gone'}（UI 显示
  // 失效与来源 ID），绝不跳第一个同文；存在则 GetBookmarkRange+Select。
  function goToBookmark(native, name) {
    const api = typeof native === 'function' ? native() : native
    if (!api || typeof api.GetDocument !== 'function') throw officeError('unsupported', '编辑器未就绪')
    const doc = api.GetDocument()
    let names = []
    try { names = doc.GetAllBookmarksNames() || [] } catch { names = [] }
    if (!names.includes(name)) return { status: 'gone', name }
    let range = null
    try { range = doc.GetBookmarkRange(name) } catch { range = null }
    if (!range) return { status: 'gone', name }
    try { range.Select() } catch (failure) { throw officeUnknownError('书签跳转', failure) }
    return { status: 'jumped', name, text: safeRangeText(range) }
  }
  // ---- A0065：文档变更 watch。
  // 沿现 native 回调（asc_onDocumentModifiedChanged=正文编辑；asc_onAddComment/
  // asc_onChangeCommentData/asc_onRemoveComment=评论，评论/正文分别订阅）与 500ms
  // 轮询兜底（兜底归 createDocxEditor 既有 poll，本函数不另设定时器）。OnlyOffice
  // 无 selection 变更回调（vendor sdk 实查）：onSelection 不注册，按选项
  // selectionFallback 降级 noop（调用方自兜底）。注册失败逐个回滚已注册项后具名
  // 抛出（原 70-73 直接 fallback 可能留旧 handles，薄修）；返回 guarded cleanup
  //（幂等，可重复调用）。
  function watchDocumentChanges(native, { onParagraph, onComment, onSelection } = {}, options = {}) {
    const api = typeof native === 'function' ? native() : native
    if (!api || typeof api.asc_registerCallback !== 'function') throw officeError('unsupported', '编辑器未就绪')
    const registered = []
    const unregisterAll = () => { while (registered.length > 0) { const [event, handler] = registered.pop(); try { api.asc_unregisterCallback(event, handler) } catch { /* 句柄不可注销则随幂等保护终止 */ } } }
    const register = (event, handler) => {
      try { api.asc_registerCallback(event, handler) } catch (failure) { unregisterAll(); throw officeUnknownError('订阅 ' + event, failure) }
      registered.push([event, handler])
    }
    if (onParagraph) register('asc_onDocumentModifiedChanged', modified => { if (modified) onParagraph() })
    if (onComment) {
      register('asc_onAddComment', data => onComment({ kind: 'add', data }))
      register('asc_onChangeCommentData', data => onComment({ kind: 'change', data }))
      register('asc_onRemoveComment', data => onComment({ kind: 'remove', data }))
    }
    if (onSelection && !options.selectionFallback) { /* OnlyOffice 无 selection 事件：未开 selectionFallback 即忽略该 handler（卡：宿主缺事件按选项降级） */ }
    let removed = false
    return () => { if (removed) return; removed = true; unregisterAll() }
  }
  // ---- A0155：选区快照与五件工具。
  // 读当前选区文本+范围锚（asc_GetSelectedText + asc_GetSelectionBounds 视觉锚）；
  // 读取失败返回 null（调用方不得沿用旧值——旧请求结果仅属于旧快照）。
  function useSelectionSafe(native, document) {
    const api = typeof native === 'function' ? native() : native
    if (!api || typeof api.asc_GetSelectedText !== 'function') return null
    let text = ''
    try { text = String(api.asc_GetSelectedText() ?? '') } catch { return null }
    let bounds = null
    try { bounds = typeof api.asc_GetSelectionBounds === 'function' ? api.asc_GetSelectionBounds() : null } catch { bounds = null }
    return { documentId: document?.id ?? null, revision: document?.revision ?? null, text: text.trim(), anchor: JSON.stringify(bounds ?? null) }
  }
  // 冲突检查（纯函数）：分析快照 vs 当前选区/版本。current=null（读取失败）→
  // 具名不可安全应用；一致返回 null。
  function selectionConflict(current, snapshot) {
    if (!snapshot) return '缺少分析时选区快照'
    if (!current) return '当前选区不可读取（不沿用旧值应用）'
    if (current.documentId && snapshot.documentId && current.documentId !== snapshot.documentId) return '文书已切换'
    if (current.revision != null && snapshot.revision != null && current.revision !== snapshot.revision) return '文书已升版（分析时 r' + snapshot.revision + '，当前 r' + current.revision + '）'
    if (current.text !== snapshot.text) return '选区文字已变化'
    if (current.anchor !== snapshot.anchor) return '选区位置已变化'
    return null
  }
  // 五件工具元数据与请求构造（经现 Pi onAskAgent 通道）：结构化、绑定快照；
  // rewrite 请求声明应用阶段走 docx_edit；其余声明仅分析不写原件；中国法语境
  // 不使用 US 默认法规清单；依据缺失标 unknown。
  const SELECTION_TOOLS = [
    { key: 'rewrite', label: '改写' },
    { key: 'explain', label: '解释' },
    { key: 'plain', label: '通俗化' },
    { key: 'risk', label: '法律风险' },
    { key: 'compliance', label: '合规检查' },
  ]
  const SELECTION_TOOL_CONTRACTS = { rewrite: 'rewrite{before,after,reason}', explain: 'explain{text,comment}', plain: 'plain{text}', risk: 'risk{level,findings[]}', compliance: 'compliance{status,items[]}' }
  function buildSelectionToolRequest(tool, snapshot, options = {}) {
    const meta = SELECTION_TOOLS.find(row => row.key === tool)
    if (!meta) throw officeError('unsupported', '未知选区工具：' + tool)
    if (!snapshot || !snapshot.text) throw officeError('anchor_ambiguous', '当前没有选区')
    const lines = [
      '【选区' + meta.label + '】（只分析当前选区快照，快照外的内容不处理）',
      '文书 ' + (snapshot.documentId ?? '未记录') + '@r' + (snapshot.revision ?? '?'),
      '选区锚 ' + snapshot.anchor,
      '选区原文：\n' + snapshot.text,
    ]
    if (tool === 'rewrite') {
      lines.push('模式 ' + (options.mode || 'rewrite') + ' · 立场 ' + (options.tone || 'balanced'))
      lines.push(options.instruction ? '额外要求：' + options.instruction : '额外要求：无')
      lines.push('应用阶段由用户显式点击后经 docx_edit 以 before→after 写为独立 Word 原生修订（可拒绝恢复）；本次只产出结果，不写原件。')
    } else {
      lines.push('本次仅分析，不写原件（无写入指令）。')
    }
    if (tool === 'risk') lines.push('严重度/可能性是建议性判断，不是统计概率；输出不声称概率。')
    if (tool === 'compliance') lines.push('中国法语境：不使用美国法规默认清单（用户显式指定 profile 才按其检查）；依据缺失的检查项标 unknown，不显示已合法。')
    lines.push('输出契约：' + SELECTION_TOOL_CONTRACTS[tool] + '（契约全文见 docx_clause_fix/references/selection-tools.md）')
    return lines.join('\n')
  }
  // 五件工具运行控制器（模块级可注入驱动——探针以 fake askAgent 直驱）：runId
  // 序号丢弃旧请求（取消/换轮后旧结果不落卡，中断后不写）；分析经 askAgent 通道
  //（现 Pi onAskAgent）；应用前重读当前快照比对 selectionConflict——冲突具名提示
  // 且不发送写入；改写应用把 before→after 经 docx_edit 写为独立修订（可拒绝恢复）。
  function createSelectionToolRunner({ askAgent, readSnapshot, notify } = {}) {
    let runId = 0
    return {
      get runId() { return runId },
      async run(tool, options = {}) {
        const snapshot = readSnapshot?.()
        if (!snapshot || !snapshot.text) throw officeError('anchor_ambiguous', '当前没有选区')
        const id = ++runId
        notify?.({ tool, busy: true, cancelled: false, error: '', snapshot, conflict: null })
        try {
          if (typeof askAgent !== 'function') throw new Error('当前工作台尚未接入文书对话')
          const reply = await askAgent(buildSelectionToolRequest(tool, snapshot, options))
          if (id !== runId) return null
          const payload = reply && typeof reply === 'object' ? (reply.payload && typeof reply.payload === 'object' ? reply.payload : reply) : null
          if (payload) notify?.({ tool, busy: false, result: { tool, snapshot, payload } })
          else notify?.({ tool, busy: false })
          if (!payload) throw new Error('分析请求已发出（侧会话）；结构结果卡经 Agent 会话面回传后在此显示')
          return payload
        } catch (failure) {
          if (id === runId) notify?.({ tool, busy: false, error: failure.message })
          return null
        }
      },
      cancel() { runId++; notify?.({ busy: false, cancelled: true, error: '' }) },
      async applyRewrite(result, { readCurrent, notify: applyNotify, entry } = {}) {
        if (!result || result.tool !== 'rewrite') throw new Error('先分析改写再应用')
        if (result.applied) return result
        const conflict = selectionConflict(readCurrent?.(), result.snapshot)
        if (conflict) { applyNotify?.({ conflict }); throw new Error('应用冲突：' + conflict + '——未写入，请重新分析后再应用') }
        if (typeof askAgent !== 'function') throw new Error('当前工作台尚未接入文书对话')
        const request = [
          '【选区改写·应用】（用户已显式确认；写入独立 Word 原生修订，可在修订审阅中拒绝恢复）',
          '文书 ' + (entry?.id ?? result.snapshot.documentId ?? '未记录') + '@r' + (entry?.revision ?? result.snapshot.revision ?? '?'),
          '用 docx_edit 写一条独立修订：author=juscite、expected_revision=' + (entry?.revision ?? result.snapshot.revision) + '，find 必须唯一命中后整段替换：',
          'find：' + JSON.stringify(result.payload.before || ''),
          'replace：' + JSON.stringify(result.payload.after || ''),
          result.payload.reason ? '理由（不入正文）：' + result.payload.reason : '',
        ].filter(Boolean).join('\n')
        await askAgent(request)
        applyNotify?.({ result: { ...result, applied: true }, conflict: null })
        return { ...result, applied: true }
      },
    }
  }
  // 五件工具面板（无选区隐藏；结果卡按契约渲染）。状态/动作在 DocsPage，此处
  // 纯渲染（沿 renderXxxPanel 同款）。explain「落批注」按钮 P03-W08 接线：
  // onComment 未接线（回复接口未就绪）→ disabled+置灰提示（保留 W07 的
  // data-selection-comment-pending 标记语义）；接线后 data-selection-comment 可点。
  // risk/compliance 无写入按钮。
  function selectionResultBody(result) {
    const payload = result.payload || {}
    if (result.tool === 'rewrite') return [
      h('div', { className: 'jd-before' }, h('small', null, '原文'), h('p', null, payload.before ?? '')),
      h('div', { className: 'jd-after' }, h('small', null, '改写'), h('p', null, payload.after ?? '')),
      (payload.reason || '') !== '' && h('p', { className: 'jd-muted' }, '理由：' + payload.reason)]
    if (result.tool === 'explain') return [h('p', null, payload.text ?? ''), (payload.comment || '') !== '' && h('p', { className: 'jd-muted' }, '批注稿：' + payload.comment)]
    if (result.tool === 'plain') return h('p', null, payload.text ?? '')
    if (result.tool === 'risk') return [
      h('p', { className: 'jd-muted' }, '风险等级：' + (payload.level ?? 'unknown') + '（建议非概率）'),
      (payload.findings || []).map((row, index) => h('p', { className: 'jd-muted', key: index }, '· ' + (row.name || '风险') + '：' + (row.description || '') + (row.severity ? '（严重度建议：' + row.severity + '）' : '')))]
    if (result.tool === 'compliance') return [
      h('p', { className: 'jd-muted' }, '合规状态：' + (payload.status ?? 'unknown')),
      (payload.items || []).map((row, index) => h('p', { className: 'jd-muted', key: index }, '· ' + (row.name || '检查项') + '：' + (row.status || 'unknown') + (row.reference ? ' · 依据 ' + row.reference : '') + (row.finding ? ' · ' + row.finding : '')))]
    return h('p', { className: 'jd-muted' }, '未知结果形状')
  }
  function selectionTools({ selection, state, onRun, onApply, onCancel, onComment } = {}) {
    if (!selection || !selection.text) return null
    const active = state?.tool || 'rewrite'
    const result = state?.result
    return h('section', { className: 'jd-stage', 'aria-label': '选区工具', 'data-selection-tools': '1' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '选区工具'),
        h('p', { className: 'jd-muted' }, '改写/解释/通俗化/风险/合规：分析绑定当前选区快照；应用前选区或版本变化会提示冲突，不误写。')),
      h('div', { className: 'jd-actions', role: 'tablist', 'aria-label': '选区工具切换' },
        SELECTION_TOOLS.map(tool => h('button', { type: 'button', key: tool.key, role: 'tab', 'aria-selected': tool.key === active,
          'data-selection-tool': tool.key,
          style: tool.key === active ? { fontWeight: 700 } : undefined,
          onClick: () => onRun?.(tool.key) }, tool.label))),
      state?.busy && h('p', { className: 'jd-muted', role: 'status', 'data-selection-busy': '1' }, '分析中…（可取消）'),
      state?.busy && h('button', { type: 'button', 'data-selection-cancel': '1', onClick: () => onCancel?.() }, '取消本次分析'),
      state?.cancelled && h('p', { className: 'jd-muted', role: 'status', 'data-selection-cancelled': '1' }, '已取消：本次分析不再写入，结果作废。'),
      state?.error && h('p', { className: 'jd-error', role: 'alert' }, state.error),
      result && h('article', { className: 'jd-change', 'data-selection-result': result.tool },
        h('div', { className: 'jd-change-meta' }, h('strong', null, '分析结果 · ' + (SELECTION_TOOLS.find(row => row.key === result.tool)?.label || result.tool)),
          h('span', null, '快照 r' + (result.snapshot?.revision ?? '?'))),
        selectionResultBody(result),
        state?.conflict && h('p', { className: 'jd-error', role: 'alert', 'data-selection-conflict': '1' }, '应用冲突：' + state.conflict + '——本次不会写入；请重新分析后再应用。'),
        result.tool === 'rewrite' && h('div', { className: 'jd-actions' },
          h('button', { type: 'button', disabled: state?.busy || Boolean(state?.conflict) || result.applied, 'data-selection-apply': '1', onClick: () => onApply?.() }, result.applied ? '已应用（独立修订）' : '应用（写为独立修订）')),
        result.tool === 'explain' && h('div', { className: 'jd-actions' },
          typeof onComment === 'function'
            ? h('button', { type: 'button', disabled: state?.busy, 'data-selection-comment': '1',
              title: '落批注：以该解释的批注稿回复选区处的批注线程（markup replyOne）',
              onClick: () => onComment?.(result) }, '落批注')
            : h('button', { type: 'button', disabled: true, 'data-selection-comment-pending': '1',
              title: '批注回复接口未就绪（markup replyOne 未接线）' }, '落批注（待接线）'))))
  }
  // ===== P03-W08（A0064/A0131/A0133/A0134/A0136/A0138）：高亮族/原生批注参考面/
  // 富插入/内容控件/placeholder tracked 填值——ms-word-addin office/（highlight.ts/
  // annotations.ts/richInsert.ts/lists.ts/font.ts/contentControls.ts/fill.ts/anchor.ts/
  // comments.ts）按卡转录适配（来源仓库/版本/逐件映射与改法登记见 PROVENANCE.md
  // P03-W08 节）。Word.run/range API 全部换已读 OnlyOffice builder 面，成员逐一钉在
  // vendor sdkjs/word/sdk-all.js 实查（ApiRange.Select/SetHighlight('none'=移除)/
  // Delete/AddText/GetParagraph；ApiParagraph.InsertParagraph(text,'after',true)/
  // GetNumbering/SetNumbering(o)/GetParentTable/GetFontNames/SetBold/SetFontFamily/
  // Search；ApiDocument.CreateParagraph/GetSections/GetHeader/GetFooter/
  // GetFootnotesFirstParagraphs/GetEndNotesFirstParagraphs/GetAllContentControls/
  // Search；ApiTable.GetParentTable/GetNext；ApiBlockLvlSdt.Get/SetTag/Get/SetAlias/
  // Get/SetLock('unlocked'|'contentLocked'|'sdtLocked'|'sdtContentLocked')）；
  // 跟踪翻转统一走 P03-W05 serializeTrackChanges；保护检测复用 P03-W07
  // documentProtectionState；当前 raw CAS 不变。

  // ---- A0133：高亮族（issue/coverage）。颜色常量照搬 highlight.ts。pinned build
  // 无读色口（GetHighlight 全文件 0 命中实查）——「原色」只能来自调用方按原件版本
  // 给出的 originals（{id→color}，审查源打开原件时读得）；未声明的按移除处理
  // （SetHighlight('none')，pinned 实查的合法移除值）。coverage 只是临时视觉 cue+
  // 侧栏颜色（卡语义），绝不写 SetHighlight——导出 DOCX 无格式新修订。己方记录按
  // 编辑器实例存 WeakMap（同 P03-W05 trackChains 分域口径），清除只动己方记录的
  // range 对象（文本变更/删除后不误清其他同文），清除永不抛（A0133 原语义）。
  const DEAL_BREAKER_COLOR = '#F6C5C0'
  const ISSUE_COLOR = '#FFF2CC'
  const COVERAGE_COLOR = '#D6EAF8'
  const highlightRecords = new WeakMap()
  function highlightIssues(native, ids, { mode = 'issue', originals } = {}) {
    const api = typeof native === 'function' ? native() : native
    if (!api || typeof api.GetDocument !== 'function') throw officeError('unsupported', '编辑器未就绪')
    if (mode !== 'issue' && mode !== 'coverage') throw officeError('unsupported', '未知高亮模式：' + mode)
    const protection = documentProtectionState(api)
    if (protection) throw officeError(protection.kind, protection.reason)
    const painted = [], skipped = []
    const records = highlightRecords.get(api) || []
    for (const item of Array.isArray(ids) ? ids : []) {
      const id = item && item.id !== undefined ? item.id : ''
      const query = String((item && (item.text ?? item.query)) ?? '').trim()
      if (!query) { skipped.push({ id, reason: '高亮目标查询为空' }); continue }
      const located = findRanges(api, query)
      if (located.status !== 'found') {
        skipped.push({ id, reason: located.status === 'ambiguous'
          ? '目标文本出现 ' + located.candidates.length + ' 处，未唯一定位（不选首项、不乱画）'
          : '目标文本未找到' })
        continue
      }
      const range = located.range
      if (mode === 'coverage') {
        // 临时视觉 cue：只 Select（跳转/闪烁）+侧栏颜色返回；不落格式修订。
        try { range.Select() } catch (failure) { skipped.push({ id, reason: '选区定位失败：' + String((failure && failure.message) || failure) }); continue }
        painted.push({ id, mode, color: COVERAGE_COLOR, scope: located.scope, painted: false, reason: 'coverage 只做临时视觉 cue（侧栏颜色），不写格式修订' })
        continue
      }
      const level = String((item && item.level) ?? (item && item.isDealBreaker ? 'deal-breaker' : 'issue'))
      const color = level === 'deal-breaker' ? DEAL_BREAKER_COLOR : ISSUE_COLOR
      const original = originals instanceof Map ? (originals.get(id) ?? null) : (originals && originals[id] != null ? originals[id] : null)
      try {
        range.SetHighlight(color)
        range.Select()
      } catch (failure) {
        skipped.push({ id, reason: '高亮写入失败：' + String((failure && failure.message) || failure) })
        continue
      }
      records.push({ id, mode, range, color, original })
      painted.push({ id, mode, color, scope: located.scope, painted: true, original })
    }
    highlightRecords.set(api, records)
    return { painted: painted.filter(row => row.painted).length, items: painted, skipped }
  }
  function clearHighlights(native, { mode } = {}) {
    const api = typeof native === 'function' ? native() : native
    if (!api || typeof api.GetDocument !== 'function') throw officeError('unsupported', '编辑器未就绪')
    const entries = highlightRecords.get(api) || []
    const kept = [], clearedItems = [], failed = []
    for (const entry of entries) {
      if (mode && entry.mode !== mode) { kept.push(entry); continue }
      try {
        // 只还原己方记录：原色已知→恢复原色（如作者原有黄色）；未知→'none' 移除
        // 己方标记。其余同文/他人高亮一律不碰。失败项保留在记录里可重试。
        entry.range.SetHighlight(entry.original ?? 'none')
        clearedItems.push({ id: entry.id, restored: entry.original ?? null })
      } catch (failure) {
        kept.push(entry)
        failed.push({ id: entry.id, reason: '清除失败：' + String((failure && failure.message) || failure || '未知原因') })
      }
    }
    highlightRecords.set(api, kept)
    // cleanup 失败不得标外发清洁：clean=false 由调用方约束外发面。
    return { cleared: clearedItems.length, clearedItems, failed, clean: failed.length === 0 }
  }

  // ---- A0134：原生批注参考面（五色分级提示卡）。WordApi 1.7 critiques 只在真实
  // Word 宿主可用；应用内 OnlyOffice 无对应面——本面只做卡片分级（五色 scheme 照搬
  // annotations.ts CritiqueColor），painted 恒为 false 且不声称已画五色原生下划线；
  // 关闭提示不改原件/他人注解（本面零写入）。可选 locate：经 findRanges 定位跳转，
  // 同文多处不选首项（不首项乱画）。
  const CRITIQUE_SCHEME_BY_LEVEL = {
    'deal-breaker': 'Red', high: 'Berry', medium: 'Blue', low: 'Lavender', info: 'Green', ok: 'Green',
  }
  function critiqueHint(item, { locate: locateNative } = {}) {
    if (!item || typeof item !== 'object') throw officeError('unsupported', 'critiqueHint 需要分级项')
    const level = String(item.level ?? (item.isDealBreaker ? 'deal-breaker' : 'medium'))
    const scheme = CRITIQUE_SCHEME_BY_LEVEL[level] ?? 'Lavender'
    const hint = {
      id: item.id ?? '', level, scheme, painted: false, nativeSupported: false,
      reason: '当前编辑器无 Word 原生 critiques 面（WordApi 1.7 仅 Word 宿主）：只做五色分级提示卡，不声称已画五色原生下划线',
    }
    if (locateNative) {
      const query = String(item.text ?? '').trim()
      const located = query ? findRanges(locateNative, query) : { status: 'not_found' }
      if (located.status === 'found') {
        try { located.range.Select() } catch { /* 定位跳转失败不落卡错误（advisory 面） */ }
        hint.locate = { status: 'located', scope: located.scope }
      } else {
        hint.locate = located.status === 'ambiguous'
          ? { status: 'ambiguous', candidates: located.candidates.length, reason: '重复同文不选首项，不乱画' }
          : { status: 'not_found' }
      }
    }
    return hint
  }

  // ---- A0136：富插入族。clauseBlocks/buildDraftHtml(escapeHtml) 照搬 richInsert.ts；
  // 插入换 native 链：anchor 段落经 findRanges 唯一定位（歧义/跨故事具名拒绝）→
  // 表格感知（GetParentTable；anchorTable:'outer' 走最外层表，表后无可锚段具名拒
  // 绝，不破坏表格几何）→ serializeTrackChanges(api,'suggesting') 包住整批插入 →
  // ApiParagraph.InsertParagraph(text,'after',true) 逐块插入（pinned：文本入参自建
  // 段落并返回新段）→ 仅 name 段 SetNumbering(anchor.GetNumbering()) 继承编号（body
  // 段不加入，编号原生顺延、拒绝即恢复）→ name 加粗（不用 Heading 样式，标题层级
  // 不被打乱）→ 字体采样匹配（GetFontNames 唯一字体才 SetFontFamily，混合字体不落
  // 印以保原样；pinned build 无字号读口，字号随插入原样继承）。

  function insertBriefAtCursor({ brief, document, expected, native }) {
    if (!document?.id || document.id !== expected?.id || document.revision !== expected?.revision) {
      throw new Error('文书或版本已经切换，请重新打开简报区域')
    }
    const api = typeof native === 'function' ? native() : native
    if (typeof api?.pluginMethod_PasteHtml !== 'function' || api.Mo !== false || documentProtectionState(api)) {
      throw new Error('当前文书没有可写的 OnlyOffice 粘贴入口')
    }
    // Pinned OnlyOffice Word API uses Gg().We() before inspecting text/drawing selection in pluginMethod_GetSelectionType.
    // A whitespace-only selection can otherwise appear empty to the exported text reader.
    if (api.Gg?.()?.We?.() !== false) throw new Error('请将光标置于折叠选区后再插入')
    const source = brief.sourceVersion
    const paragraphs = ['<p><strong>' + escapeHtml(source.title) + '</strong></p>',
      '<p>' + escapeHtml(brief.citation + ' · ' + source.documentId + ' r' + source.revision + ' · 偏移 ' + source.offset) + '</p>',
      ...['issue', 'rule', 'application', 'conclusion'].map(key =>
        '<p><strong>' + escapeHtml(key[0].toUpperCase() + key.slice(1)) + '</strong> ' +
          escapeHtml(brief.sections[key]).replace(/\r?\n/g, '<br>') + '</p>')]
    api.pluginMethod_PasteHtml(paragraphs.join(''))
  }

  function casebriefInsertRegion({ document, onInsert }) {
    const [sources, setSources] = useState('')
    const [report, setReport] = useState(null)
    const [error, setError] = useState('')
    const [busy, setBusy] = useState(false)
    const legal = React.useCallback(async (path, body) => {
      const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(
        '/v1/dsh/plugin-api/api/juscite-legal/' + path, body === undefined ? 'GET' : 'POST',
        body === undefined ? undefined : JSON.stringify(body))
      const value = JSON.parse(response.body)
      if (!response.ok) throw new Error(value.message || '引用核对未完成')
      return value
    }, [])
    useEffect(() => {
      if (report?.status !== 'running') return
      let live = true
      const timer = setTimeout(() => {
        legal('citation-audits/status?' + new URLSearchParams({ runId: report.id })).then(run => {
          if (live) setReport(run)
        }).catch(error => { if (live) setError(error.message) })
      }, 500)
      return () => { live = false; clearTimeout(timer) }
    }, [report])
    const run = async () => {
      setBusy(true)
      setError('')
      try {
        setReport(await legal('citation-audits/start', { documentId: document.id, revision: document.revision,
          mode: 'citations', jurisdiction: 'mixed', sourceRefs: sources.split('\n').map(ref => ref.trim()).filter(Boolean) }))
      } catch (error) { setError(error.message) }
      finally { setBusy(false) }
    }
    return h('section', null, h('h2', null, '引用核对'),
      h('label', null, '本次核对的法源（每行一个文书编号@版本）',
        h('textarea', { value: sources, onChange: event => setSources(event.target.value) })),
      h('button', { type: 'button', disabled: busy || report?.status === 'running', onClick: run }, '核对已保存版本'),
      report?.status === 'running' && h('button', { type: 'button', onClick: () => {
        legal('citation-audits/cancel', { runId: report.id }).then(setReport).catch(error => setError(error.message))
      } }, '取消核对'),
      error && h('p', { role: 'status' }, error),
      report && h('article', null, h('p', null, report.status, ' · r', report.revision, ' · ', report.objective.status),
        report.status !== 'running' && h('button', { type: 'button', disabled: Boolean(report.docsReportId), onClick: () => {
          legal('citation-audits/export', { runId: report.id })
            .then(value => setReport(current => ({ ...current, docsReportId: value.documentId }))).catch(error => setError(error.message))
        } }, report.docsReportId ? '已另存文书库 · ' + report.docsReportId : '另存核对报告'),
        ...((report.objective.coverage ?? []).map((source, index) => h('p', { key: index },
          source.sourceRef, ' · ', source.status === 'obtained' ? '已取得' : '未取得', ' ', source.reason))),
        ...((report.objective.findings ?? []).map(row => h('p', { key: row.id },
          row.occurrence.story, row.occurrence.footnoteNumber != null ? ' · 脚注 ' + row.occurrence.footnoteNumber : '',
          ' · 段 ', (row.occurrence.paragraphIndex ?? 0) + 1, ' · 偏移 ', row.occurrence.offset, ' · ', row.original, ' · ', row.reason,
          row.observed ? ' · 原文 ' + row.observed : '',
          row.sourceLocation?.documentId ? ' · 法源 ' + row.sourceLocation.documentId + ' r' + row.sourceLocation.revision : '')))),
      h(CaseBriefCard, { onInsert, request: legal }))
  }


  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
  }
  function clauseBlocks(text) {
    const blocks = String(text ?? '').split(/\n\s*\n/).map(p => p.trim()).filter(p => p.length > 0)
    return blocks.length > 0 ? blocks : [String(text ?? '').trim()]
  }
  function buildDraftHtml(draft) {
    const body = clauseBlocks(draft.body).map(p => `<p>${escapeHtml(p)}</p>`).join('')
    return `<h1>${escapeHtml(String(draft.name ?? ''))}</h1>${body}`
  }
  async function richInsert(native, block, { anchorTable = 'inner', save: saveCurrent } = {}) {
    const api = typeof native === 'function' ? native() : native
    if (!api || typeof api.GetDocument !== 'function') throw officeError('unsupported', '编辑器未就绪')
    const protection = documentProtectionState(api)
    if (protection) throw officeError(protection.kind, protection.reason)
    const name = String(block?.name ?? '').trim()
    const bodyText = String(block?.body ?? '').trim()
    const anchorQuery = String(block?.anchor ?? '').trim()
    if (!name) throw officeError('unsupported', 'richInsert 需要条款名（name）')
    if (!anchorQuery) throw officeError('unsupported', 'richInsert 需要锚点查询（anchor）')
    const located = findRanges(api, anchorQuery)
    if (located.status !== 'found') {
      throw located.status === 'ambiguous'
        ? officeError('anchor_ambiguous', '锚点文本出现 ' + located.candidates.length + ' 处（拒绝歧义锚，不选首项）')
        : officeError('not_found', '锚点文本未找到')
    }
    if (located.scope !== 'body') throw officeError('unsupported', '锚点在' + (located.scope) + '等非正文故事（拒绝跨故事插入）')
    const anchorParagraph = located.range.GetParagraph()
    if (!anchorParagraph || typeof anchorParagraph.InsertParagraph !== 'function') throw officeError('unsupported', '编辑器未提供 ApiParagraph.InsertParagraph 面')
    let anchor = anchorParagraph
    if (typeof anchor.GetParentTable === 'function') {
      let table = anchor.GetParentTable()
      if (table) {
        if (anchorTable === 'outer') while (typeof table.GetParentTable === 'function' && table.GetParentTable()) table = table.GetParentTable()
        const after = typeof table.GetNext === 'function' ? table.GetNext() : null
        const isParagraph = after && typeof after.GetClassType === 'function' && after.GetClassType() === 'paragraph'
        if (!isParagraph) throw officeError('unsupported', '表之后没有可锚定的正文段（不插入，避免破坏表格几何）')
        anchor = after
      }
    }
    const blocks = clauseBlocks(bodyText).filter(Boolean)
    if (!blocks.length) throw officeError('unsupported', 'richInsert 需要非空条款正文（body）')
    const fontNames = typeof anchor.GetFontNames === 'function' ? (anchor.GetFontNames() || []).filter(Boolean) : []
    const font = fontNames.length === 1 ? fontNames[0] : null // 混合字体不落印（保原样）
    const numbering = typeof anchor.GetNumbering === 'function' ? anchor.GetNumbering() : null
    const created = await serializeTrackChanges(api, 'suggesting', async () => {
      const inserted = []
      let cursor = anchor
      const lines = [name, ...blocks]
      for (const line of lines) {
        const next = cursor.InsertParagraph(line, 'after', true)
        if (!next) throw officeUnknownError('条款插入', new Error('编辑器未返回新段落'))
        inserted.push(next)
        cursor = next
      }
      // 仅 name 段继承锚点编号（body 段不加入，编号原生顺延；拒绝插入即恢复原编号）。
      if (numbering && typeof inserted[0].SetNumbering === 'function') inserted[0].SetNumbering(numbering)
      if (typeof inserted[0].SetBold === 'function') inserted[0].SetBold(true)
      if (font && typeof inserted[0].SetFontFamily === 'function') for (const paragraph of inserted) paragraph.SetFontFamily(font)
      if (typeof cursor.Select === 'function') cursor.Select()
      return inserted
    })
    if (typeof saveCurrent === 'function') await saveCurrent()
    return { ok: true, inserted: created.length, numbered: Boolean(numbering), font, tracked: true, anchorScope: 'body', html: buildDraftHtml({ name, body: bodyText }) }
  }

  // ===== P03-W10（A0182/A0153）：红线应用复核族与让步梯级卡 ----------------
  // 来源：ms-word-addin（Apache-2.0）src/office/redline.ts（headWindow/tailWindow/
  // locateClauseRange/applyVerifiedRedline）+ src/features/playbook/LadderCard.tsx
  // （Rung/LadderCard），按业主 2026-12-08 取材方式复制后适配：Word.run/range 换
  // 现仓 OnlyOffice native 面（findRanges/serializeTrackChanges）；anchorMatches 原
  // `[^a-z0-9]+` 归一把中文全剥成空串恒等（空串==空串假通过），按卡修复为保
  // \p{L}\p{N}（Unicode）且归一结果为空一律不通过；实际 apply 经注入通道走 P03-W04
  // docx_edit（expected_revision CAS，baseline 变更具名 409 拒旧版）。登记见
  // plugins/dsh-engine/PROVENANCE.md「docs 包 P03-W10」节。

  // Word 的 search 上限复用 A0132 的 WORD_SEARCH_LIMIT（同值 255 常数）：短单行条款
  // 一搜定位；更长或跨段条款按 head+tail 窗口各搜唯一，最终整段复核交给 apply 通道
  //（docx_edit 严格唯一命中）。
  // 首个可搜片段：<=255 字符、词边界截断（原文 headWindow 同款）。
  function headWindow(s) {
    const t = String(s ?? '').trim()
    if (t.length <= WORD_SEARCH_LIMIT) return t
    const slice = t.slice(0, WORD_SEARCH_LIMIT)
    const lastSpace = slice.lastIndexOf(' ')
    return lastSpace > 40 ? slice.slice(0, lastSpace) : slice
  }
  // 末个可搜片段：<=255 字符、词边界截断（原文 tailWindow 同款）。
  function tailWindow(s) {
    const t = String(s ?? '').trim()
    if (t.length <= WORD_SEARCH_LIMIT) return t
    const slice = t.slice(t.length - WORD_SEARCH_LIMIT)
    const firstSpace = slice.indexOf(' ')
    return firstSpace >= 0 && firstSpace < slice.length - 40 ? slice.slice(firstSpace + 1) : slice
  }
  // 修复版复核：保 Unicode 字母/数字（\p{L}\p{N}）归一比较；任一侧归一为空一律
  // 不通过——中文原文改一个汉字不得因「空串==空串」假通过（原 anchorMatches 缺陷）。
  function anchorMatches(found, expected) {
    const norm = x => String(x ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
    const a = norm(found), b = norm(expected)
    if (!a || !b) return false
    return a === b
  }
  // 本地定位（原文 locateClauseRange 适配）：简单锚（<=255 无换行）一搜唯一；否则
  // head/tail 窗口各唯一。歧义/未找到具名分型（anchor_ambiguous/anchor_not_found），
  // 不选首项（未唯一定位只出意见卡，不写）。
  function locateClauseRangeLocal(native, query, clauseName) {
    const api = typeof native === 'function' ? native() : native
    if (!api || typeof api.GetDocument !== 'function') throw officeError('unsupported', '编辑器未就绪')
    const ambiguous = located => officeError('anchor_ambiguous', '「' + (clauseName || '条款') + '」原文出现 ' + located.candidates.length + ' 处，未唯一定位（不选首项）；请人工定位后处置')
    const missing = reason => officeError('anchor_not_found', '未能在文档中定位「' + (clauseName || '条款') + '」原文（' + reason + '）；未写入，请人工处理')
    const simple = query.length <= WORD_SEARCH_LIMIT && !/[\r\n]/.test(query)
    if (simple) {
      const located = findRanges(api, query)
      if (located.status === 'ambiguous') throw ambiguous(located)
      if (located.status !== 'found') throw missing('全文检索未命中')
      return located
    }
    const lines = query.split(/\r\n|\r|\n/).map(line => line.trim()).filter(Boolean)
    const head = headWindow(lines[0] ?? query), tail = tailWindow(lines[lines.length - 1] ?? query)
    const heads = findRanges(api, head)
    if (heads.status === 'ambiguous') throw ambiguous(heads)
    if (heads.status !== 'found') throw missing('head 窗口未命中')
    const tails = findRanges(api, tail)
    if (tails.status === 'ambiguous') throw ambiguous(tails)
    if (tails.status !== 'found') throw missing('tail 窗口未命中')
    // head/tail 各自唯一即候选成立；head 命中文本回读复核（范围完整性由 apply 通道
    // 的严格唯一命中承担——pinned 面无 expandTo，不伪造整段读回）。
    return heads
  }
  // A0182 applyRedline：先 headWindow/tailWindow 全范围复核（Unicode 相等比较），
  // 通过后经注入 apply 通道（P03-W04 docx_edit 写面）写独立修订；apply 通道绑定
  // expectedRevision 做 CAS——等待期间 baseline 变更（文书已升版）具名 409 拒旧版。
  // apply 通道未接线/复核不通过时绝不发写入。
  async function applyRedline(proposal, { native, apply } = {}) {
    const query = String(proposal?.quote ?? '').trim()
    if (!query) throw officeError('anchor_not_found', '该建议没有锚定原文（quote 为空），未写入')
    const located = locateClauseRangeLocal(native, query, proposal?.clauseName)
    // 简单锚回读逐字复核（search 容差可能命中形近变体——归一后仍须与原文一致）。
    if (typeof located.range?.GetText === 'function') {
      const spanText = safeRangeText(located.range)
      if (!anchorMatches(spanText, query)) throw officeError('anchor_not_found', '定位区间与建议原文不一致（head/tail 复核未通过），未写入')
    }
    if (typeof apply !== 'function') throw new Error('缺少应用通道（docx_edit 未接线），复核已通过但未写入')
    const edit = { find: query, replace: String(proposal?.replacement ?? ''),
      ...(proposal?.contextBefore ? { context_before: proposal.contextBefore } : {}),
      ...(proposal?.contextAfter ? { context_after: proposal.contextAfter } : {}) }
    return await apply(edit, proposal?.expectedRevision)
  }
  // A0153 ladderCard：让步梯级卡（preferred/fallback/dealBreaker 分级展示）。
  // 选梯级→onInsert(rung)（DocsPage 接 richInsert 插入为独立 native 待决修订）；
  // dealBreaker 只呈现不插入（按钮灰置，insertable=false 原语义）。
  function ladderCard(clause, { onInsert, busy } = {}) {
    const rungs = Array.isArray(clause?.rungs) ? clause.rungs : []
    const priorityBadge = priority => ({ preferred: ['首选', '#277244'], fallback: ['让步位', '#8a6d3b'], dealBreaker: ['底线·不得低于', 'var(--ds-danger)'] }[priority] || [priority || '未分级', 'var(--ds-border)'])
    return h('article', { className: 'jd-change', 'data-ladder-card': clause?.id || '', 'data-ladder-priority': clause?.priority || '' },
      h('div', { className: 'jd-change-meta' }, h('strong', null, clause?.title || '未命名条款'),
        h('span', null, (priorityBadge(clause?.priority))[0] + (clause?.clauseKey ? ' · ' + clause.clauseKey : ''))),
      !rungs.length && h('p', { className: 'jd-muted' }, '该条款还没有让步梯级。'),
      rungs.map((rung, index) => {
        const [label, tone] = priorityBadge(rung.priority)
        const insertable = rung.priority !== 'dealBreaker' && typeof onInsert === 'function'
        return h('div', { className: 'jd-rung', key: index, 'data-rung-priority': rung.priority || 'fallback', 'data-rung-insertable': insertable ? '1' : '0', style: { borderTop: '1px solid var(--ds-border)', paddingTop: 8, marginTop: 8 } },
          h('div', { className: 'jd-change-meta' }, h('span', { style: { color: tone } }, '梯级 ' + (index + 1) + ' · ' + label),
            insertable ? h('button', { type: 'button', disabled: Boolean(busy), 'data-rung-insert': String(index), onClick: () => onInsert(rung) }, '插入（写为独立修订）')
              : h('button', { type: 'button', disabled: true, title: '底线只呈现，不提供正文插入' }, '底线（不可插入）')),
          h('p', null, rung.text || '')) }))
  }

  // ---- A0064：placeholder tracked 填值（applyFills 转录适配）。逐 token 全 scope
  //（body/页眉/页脚/脚注/尾注）精确替换（matchCase+回读逐字复核，不走 findRanges
  // 容差梯——占位符是逐字唯一 token，容差会错填变体）；替换=Delete+AddText 成对
  // tracked del/ins（可拒绝恢复，替换数与 native 修订数一致）；空值=只删（清除）
  // 与 missing 区分；>255 长 token 不悄悄不报（failed_toolong）；保护失败具名
  // failed_protected 显示保护原因不记 missing；signal 中途取消后剩余项逐项披露；
  // 结束经调用方传入的现 save（expectedRevision CAS）保存。
  const FILL_TOKEN_LIMIT = 255
  function fillExactRanges(api, needle) {
    const doc = api.GetDocument()
    const verbatim = range => { try { return range.GetText() === needle } catch { return false } }
    const hits = []
    try { hits.push(...(doc.Search(needle, true) || []).filter(verbatim)) } catch { /* 宿主缺 body Search 则跳过该 scope */ }
    let sections = []
    try { sections = doc.GetSections() || [] } catch { sections = [] }
    for (const section of sections) {
      for (const [method] of [['GetHeader'], ['GetFooter']]) {
        let container = null
        try { container = section[method]('default', false) } catch { container = null }
        if (!container || typeof container.GetElementsCount !== 'function') continue
        let count = 0
        try { count = container.GetElementsCount() } catch { count = 0 }
        for (let index = 0; index < count; index++) {
          const paragraph = container.GetElement(index)
          if (!paragraph || typeof paragraph.Search !== 'function') continue
          try { hits.push(...(paragraph.Search(needle, true) || []).filter(verbatim)) } catch { /* 单段不可搜则跳过 */ }
        }
      }
    }
    for (const [method] of [['GetFootnotesFirstParagraphs'], ['GetEndNotesFirstParagraphs']]) {
      let ranges = []
      try { ranges = doc[method]() || [] } catch { ranges = [] }
      for (const scopeRange of ranges) {
        if (!scopeRange || typeof scopeRange.Search !== 'function') continue
        try { hits.push(...(scopeRange.Search(needle, true) || []).filter(verbatim)) } catch { /* 单范围不可搜则跳过 */ }
      }
    }
    return hits
  }
  async function fillTokens(native, fills, { tracking = true, onProgress, signal, save: saveCurrent } = {}) {
    const api = typeof native === 'function' ? native() : native
    if (!api || typeof api.GetDocument !== 'function') throw officeError('unsupported', '编辑器未就绪')
    const items = Array.isArray(fills) ? fills : []
    if (!items.length) throw officeError('unsupported', 'fillTokens 需要逐 token 填值（{token,value}）')
    const protection = documentProtectionState(api)
    if (protection) throw officeError(protection.kind, protection.reason)
    const result = { applied: 0, cleared: 0, missing: [], items: [], cancelled: false }
    await serializeTrackChanges(api, tracking ? 'suggesting' : null, async () => {
      let done = 0
      for (const fill of items) {
        const token = fill && typeof fill === 'object' ? String(fill.token ?? '') : ''
        const value = fill && typeof fill === 'object' ? (fill.value === undefined || fill.value === null ? '' : String(fill.value)) : ''
        if (signal?.aborted) { result.cancelled = true; result.items.push({ token, status: 'cancelled', reason: '已取消：停止于该 token 之前' }); done += 1; continue }
        if (!token) { result.items.push({ token, status: 'failed', reason: 'token 为空' }); done += 1; onProgress?.(done, items.length); continue }
        if (token.length > FILL_TOKEN_LIMIT) { result.items.push({ token: token.slice(0, 24) + '…', status: 'failed_toolong', reason: '占位符长 ' + token.length + ' 字符（上限 ' + FILL_TOKEN_LIMIT + '），如实报出不悄悄丢弃' }); done += 1; onProgress?.(done, items.length); continue }
        let ranges = []
        try { ranges = fillExactRanges(api, token) } catch { ranges = [] }
        if (!ranges.length) { result.missing.push(token); result.items.push({ token, status: 'missing', reason: '全 scope 未找到该占位符' }); done += 1; onProgress?.(done, items.length); continue }
        const cleared = value === ''
        let replaced = 0
        let failure = null
        for (const range of ranges) {
          try {
            range.Delete()
            if (!cleared) range.AddText(value)
            replaced += 1
          } catch (writeError) {
            // 保护/只读在写入时才暴露：重读保护状态显示原因，不冒充 not_found。
            const state = documentProtectionState(api)
            failure = state
              ? { status: 'failed_protected', reason: state.reason }
              : { status: 'failed', reason: '替换失败：' + String((writeError && writeError.message) || writeError) }
            break
          }
        }
        if (failure) result.items.push({ token, ...failure, replaced })
        else if (cleared) { result.cleared += replaced; result.items.push({ token, status: 'cleared', cleared: replaced, reason: '空值清除（与 missing 区分）' }) }
        else { result.applied += replaced; result.items.push({ token, status: 'applied', replaced }) }
        done += 1
        onProgress?.(done, items.length)
      }
    })
    if (typeof saveCurrent === 'function') {
      const saved = await saveCurrent()
      if (saved && saved.revision !== undefined) result.revision = saved.revision
    }
    return result
  }

  // ---- A0138：内容控件 tag 关键字段 + 锁定（contentControls.ts 转录适配）。枚举走
  // pinned ApiDocument.GetAllContentControls；字段模式换中文形态（中文日期/人民币/
  // 中文引号定义术语——原英文日期/美元/直引号模式不适用中国法文书，登记改法）；
  // 每类 ≤50（MAX_PER_TYPE 转录）；已有他人 tag 的第三方控件不改只计数；本产品
  // 控件 tag='juscite'+alias='juscite-<kind>-<n>'（签核来源可查）；SetTag 失败不
  // 虚增创建数；lockControls 只锁「请求 id ∧ tag 归本产品」的控件（tag-owned-only），
  // 重开保锁（锁在文档里），其他正文不受限。
  const JUSCITE_CONTROL_TAG = 'juscite'
  const CONTROL_FIELD_PATTERNS = {
    date: [/\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日/g, /\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/g],
    amount: [/￥\s?[\d,]+(?:\.\d+)?(?:\s*元)?/g, /人民币\s?[\d,]+(?:\.\d+)?\s*元/g],
    term: [/[“][^”]{1,40}[”]/g],
  }
  const MAX_PER_TYPE = 50
  function tagControls(native, rules, { tag = JUSCITE_CONTROL_TAG } = {}) {
    const api = typeof native === 'function' ? native() : native
    if (!api || typeof api.GetDocument !== 'function') throw officeError('unsupported', '编辑器未就绪')
    const doc = api.GetDocument()
    if (typeof doc.GetAllContentControls !== 'function') throw officeError('unsupported', '编辑器未提供 GetAllContentControls 面')
    const controls = doc.GetAllContentControls() || []
    const wanted = Array.isArray(rules) ? rules.map(rule => String((rule && rule.kind) ?? rule)).filter(Boolean) : Object.keys(CONTROL_FIELD_PATTERNS)
    const perType = {}, counters = new Map(), items = []
    let tagged = 0, skippedThirdParty = 0, already = 0
    for (const kind of wanted) perType[kind] = 0
    for (let index = 0; index < controls.length; index++) {
      const control = controls[index]
      const text = typeof control.GetText === 'function' ? String(control.GetText() ?? '') : ''
      const currentTag = typeof control.GetTag === 'function' ? String(control.GetTag() ?? '') : ''
      if (currentTag === tag) { already += 1; items.push({ index, status: 'already', tag }); continue }
      if (currentTag) { skippedThirdParty += 1; items.push({ index, status: 'skipped_third_party', tag: currentTag, reason: '第三方控件不改' }); continue }
      const match = wanted.find(kind => {
        if ((counters.get(kind) || 0) >= MAX_PER_TYPE) return false
        return (CONTROL_FIELD_PATTERNS[kind] || []).some(pattern => new RegExp(pattern.source, pattern.flags).test(text))
      })
      if (!match) { items.push({ index, status: 'skipped_unmatched', reason: '无匹配字段类型' }); continue }
      const alias = 'juscite-' + match + '-' + ((counters.get(match) || 0) + 1)
      try {
        control.SetTag(tag)
        if (typeof control.SetAlias === 'function') control.SetAlias(alias)
      } catch (failure) {
        // 失败 sync 不虚增创建数：SetTag 未成功就不计入 tagged/perType。
        items.push({ index, status: 'failed', reason: 'SetTag 失败：' + String((failure && failure.message) || failure) })
        continue
      }
      counters.set(match, (counters.get(match) || 0) + 1)
      perType[match] += 1
      tagged += 1
      items.push({ index, status: 'tagged', kind: match, tag, alias })
    }
    return { tagged, skippedThirdParty, already, perType, items, tag }
  }
  function lockControls(native, ids, { lock = true, tag = JUSCITE_CONTROL_TAG } = {}) {
    const api = typeof native === 'function' ? native() : native
    if (!api || typeof api.GetDocument !== 'function') throw officeError('unsupported', '编辑器未就绪')
    const doc = api.GetDocument()
    if (typeof doc.GetAllContentControls !== 'function') throw officeError('unsupported', '编辑器未提供 GetAllContentControls 面')
    const wanted = new Set((Array.isArray(ids) ? ids : []).map(id => String(id)))
    const controls = doc.GetAllContentControls() || []
    const items = []
    let locked = 0, unlocked = 0
    const seen = new Set()
    for (const control of controls) {
      const currentTag = typeof control.GetTag === 'function' ? String(control.GetTag() ?? '') : ''
      if (currentTag !== tag) continue // tag-owned-only：非本产品控件一律不碰
      const alias = typeof control.GetAlias === 'function' ? String(control.GetAlias() ?? '') : ''
      if (!wanted.has(alias)) continue
      seen.add(alias)
      if (typeof control.SetLock !== 'function') { items.push({ id: alias, status: 'failed', reason: '编辑器未提供 Sdt SetLock 面' }); continue }
      try {
        // pinned SetLock 取值（sdk Q.MTb 实查）：'unlocked'|'contentLocked'|'sdtLocked'|'sdtContentLocked'
        control.SetLock(lock ? 'sdtContentLocked' : 'unlocked')
      } catch (failure) {
        items.push({ id: alias, status: 'failed', reason: 'SetLock 失败：' + String((failure && failure.message) || failure) })
        continue
      }
      if (lock) locked += 1
      else unlocked += 1
      items.push({ id: alias, status: lock ? 'locked' : 'unlocked', tag })
    }
    const notOwned = [...wanted].filter(id => !seen.has(id))
    return { locked, unlocked, notOwned, items, tag }
  }

  // ---- A0131×主审改口：explain「落批注」调用点共用件。回复目标=选区处唯一批注
  // 线程（markup 清单读面 comments 里按引文匹配选区文本的根评论，resolved/detached
  // 不作目标）；歧义/缺失以 outcomeDto 形状返回，不选首项。reply 由调用方注入：
  // DocsPage 走现 /markup-replies 面（markup.replies 与 replyOne 同一写线程闭包），
  // 探针注入 markup.replyOne 直驱。返回统一 {id,status,reason}。
  function resolveCommentThreadForSelection(comments, selectionText) {
    const normalized = collapseSpace(String(selectionText ?? ''))
    if (!normalized) return { status: 'empty' }
    // 已解决线程不作回复目标（ooxml-redline 回复规则：resolved 不再接受回复）。
    const roots = (Array.isArray(comments) ? comments : []).filter(row => row && row.parent === null && !row.detached && row.resolved !== true)
    const candidates = roots.filter(row => {
      const quote = collapseSpace(String(row.quote ?? ''))
      return quote && (quote === normalized || quote.includes(normalized) || normalized.includes(quote))
    })
    const threadIds = [...new Set(candidates.map(row => String(row.id)))]
    if (threadIds.length === 1) return { status: 'found', commentId: threadIds[0] }
    if (threadIds.length === 0) return { status: 'not_found' }
    return { status: 'ambiguous', candidates: threadIds.length }
  }
  async function replySelectionComment({ comments, result, reply }) {
    const draft = String(result?.payload?.comment ?? '').trim()
    if (!draft) return { id: '', status: 'failed_target', reason: '解释结果没有批注稿，无可落批注' }
    const thread = resolveCommentThreadForSelection(comments, result?.snapshot?.text)
    if (thread.status === 'empty') return { id: '', status: 'failed_target', reason: '解释快照没有选区文本，无法定位要回复的批注' }
    if (thread.status === 'not_found') return { id: '', status: 'failed_target', reason: '选区处没有可回复的批注：请先把批注锚在该选区' }
    if (thread.status === 'ambiguous') return { id: '', status: 'failed_target', reason: '选区处有 ' + thread.candidates + ' 个批注线程，未唯一定位（不选首项）' }
    try {
      const outcome = await reply({ thread: thread.commentId, text: draft })
      if (!outcome || outcome.status !== 'inserted') return { id: String(thread.commentId), status: 'failed_target', reason: String(outcome?.reason || '回复未写入') }
      return { id: String(outcome.id), status: 'inserted', reason: '', thread: String(thread.commentId), revision: outcome.revision }
    } catch (failure) {
      return { id: String(thread.commentId), status: 'failed_target', reason: String((failure && failure.message) || failure || '回复无法写入') }
    }
  }
  // ---- P03-W09（A0139/A0062/A0140/A0025）：审查快照/请求复核/谈判状态三面板 ------------
  // cases 域同源请求（谈判状态主档在 cases 合同行：/api/juscite-cases/deals/clauses/*）。
  async function apiCases(path, body) {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-cases/' + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    const value = JSON.parse(response.body)
    if (!response.ok || value.ok === false) throw new Error(value.message || value.error || '案件域操作未完成')
    return value
  }

  // ---- P13-W52（K0505）：文书页回答存为案件办案笔记 ----
  // 必须明确选案（同名案按 ID 区分，行显示 标题·案号·ID 尾号），未选案不发请求；
  // 正文自动附文书 documentId+revision 来源行；网络错误时对话框保留文本与所选案可重试；
  // 客户备注独立身份：只写现 /notes/add，不写客户表、不合并同名主体（原 SaveAnswerToNotes
  // 默认首客户与 Community 升级墙行为不搬）。
  export function buildCaseNoteBody(text, documentId, revision) {
    return String(text ?? '') + '\n（来源：文书 ' + documentId + ' r' + revision + '）'
  }
  // 选案对话框：同页关键词搜索 + 明确点选一条拿到 caseId；保存失败保留文本与所选案可重试。
  function CaseNoteDialog({ documentId, revision, text, onClose }) {
    const [keyword, setKeyword] = useState('')
    const [candidates, setCandidates] = useState(null)
    const [selected, setSelected] = useState(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const search = async () => {
      setBusy(true); setError('')
      try {
        const result = await apiCases('workbench/cases?limit=20' + (keyword.trim() ? '&q=' + encodeURIComponent(keyword.trim()) : ''))
        setCandidates((result.cases || []).slice(0, 20))
        if (!(result.cases || []).length) setError('没有匹配案件，请换关键词')
      } catch (failure) { setError(failure.message) } finally { setBusy(false) }
    }
    const save = async () => {
      if (!selected) { setError('请先选择案件'); return }
      setBusy(true); setError(''); setNotice('')
      try {
        await apiCases('notes/add', { caseId: selected.caseId, body: buildCaseNoteBody(text, documentId, revision) })
        setNotice('已存为案件办案笔记')
      } catch (failure) { setError(failure.message + '（文本与所选案件已保留，可直接重试）') } finally { setBusy(false) }
    }
    const tail = id => String(id).slice(-6)
    return h('section', { className: 'jd-stage', 'aria-label': '存为案件办案笔记', 'data-case-note-dialog': true, style: { border: '1px solid var(--ds-border)', borderRadius: 6, padding: 12, margin: '8px 0' } },
      h('h3', { style: { margin: '0 0 6px', fontSize: 14 } }, '存为案件办案笔记'),
      text && h('pre', { 'data-case-note-text': true, style: { whiteSpace: 'pre-wrap', maxHeight: 120, overflow: 'auto', font: 'inherit', margin: '0 0 6px' } }, buildCaseNoteBody(text, documentId, revision)),
      h('div', { className: 'jd-actions' },
        h('input', { type: 'text', value: keyword, placeholder: '案件关键词（标题/案号）', 'aria-label': '选案关键词', style: { width: 200 }, onChange: event => setKeyword(event.target.value) }),
        h('button', { type: 'button', disabled: busy, 'data-case-note-search': true, onClick: search }, '搜索案件'),
        selected && h('span', { 'data-case-note-selected': selected.caseId }, '已选：' + (selected.caseNo || selected.title || '') + ' · ID 尾号 ' + tail(selected.caseId)),
        h('button', { type: 'button', disabled: busy, 'data-case-note-save': true, onClick: save }, notice ? '再次保存' : '保存'),
        h('button', { type: 'button', disabled: busy, onClick: onClose }, '关闭')),
      h('div', { 'data-case-note-candidates': true },
        candidates === null ? h('p', { className: 'jd-muted' }, '先搜索并点选一条案件（必须明确选案，同名案按 ID 区分）。') :
          candidates.map(row => h('button', { key: row.id, type: 'button', disabled: busy, 'data-case-note-pick': row.id, style: selected && selected.caseId === row.id ? { fontWeight: 700 } : undefined, onClick: () => { setSelected({ caseId: row.id, caseNo: row.case_no || row.caseNo, title: row.title }); setError('') } },
            (row.title || '未命名案件') + ' · ' + (row.case_no || row.caseNo || '无案号') + ' · ID 尾号 ' + tail(row.id)))),
      error && h('p', { className: 'jd-error', role: 'alert', 'data-case-note-error': true }, error),
      notice && h('p', { className: 'jd-notice', role: 'status', 'data-case-note-saved': true }, notice))
  }
  // 供测试/其他宿主复用的编排面：选案 → 附来源行 → 存案；未选案返回不发请求；保存异常原样抛出（文本与所选案由调用方保留重试）。
  export async function saveAnswerToCaseNotes({ documentId, revision, text, chooseCase, saveNote }) {
    const selected = await chooseCase()
    if (!selected) return { ok: false, saved: false, reason: '请先选择案件' }
    const body = buildCaseNoteBody(text, documentId, revision)
    await saveNote({ caseId: selected.caseId, body })
    return { ok: true, saved: true, caseId: selected.caseId, body }
  }
  // 快照决定预览行（恢复面：四处独立决定逐条显示 + stale 提示由面板头渲染）。
  function snapshotDecisionRows(snapshot) {
    const decisions = snapshot && typeof snapshot.decisions === 'object' && snapshot.decisions ? Object.entries(snapshot.decisions) : []
    if (!decisions.length) return [h('p', { className: 'jd-muted', key: 'empty' }, '快照无独立决定记录。')]
    return decisions.map(([id, status]) => h('div', { className: 'jd-snapshot-row', key: id, 'data-snapshot-decision': id },
      h('span', null, id),
      h('span', { className: 'jd-decision-' + status }, status === 'accepted' ? '已接受' : status === 'rejected' ? '已拒绝' : '待决')))
  }
  // 侧栏「审查快照」区：保存前把当前审查决定集写入内部 customXml 快照（动作在 DocsPage
  // writeReviewSnapshot）；重开/邮件回稿读快照恢复同四处独立决定预览（stale 提示在数据面）。
  // 外发提示常显：外发 ZIP 前剥离内部风险/底线 part，只留 DMS stamp（剥离执行归 W52 交付打包）。
  function renderReviewSnapshotPanel({ busy, hasCurrent, snap, onWrite, onRead }) {
    return h('section', { className: 'jd-stage', 'aria-label': '审查快照', 'data-review-snapshot': '1' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '审查快照'),
        h('div', { className: 'jd-actions' },
          h('button', { type: 'button', disabled: busy || !hasCurrent, 'data-snapshot-write': '1', onClick: onWrite }, '写入审查快照'),
          h('button', { type: 'button', disabled: busy || !hasCurrent, 'data-snapshot-read': '1', onClick: onRead }, '读快照恢复预览'))),
      h('p', { className: 'jd-muted', 'data-snapshot-hint': '1' }, '决定集写入内部 customXml 部件随文件走；外发稿件请走「外发副本」——外发 ZIP 前剥离内部风险/底线部件，只留 DMS 可读 stamp。'),
      !hasCurrent ? null : !snap || snap.present === undefined
        ? h('p', { className: 'jd-muted' }, '尚未读取快照。')
        : snap.present === false || !snap.snapshot
          ? h('p', { className: 'jd-muted', 'data-snapshot-missing': '1' }, snap.reason || '本文书暂无审查快照。')
          : h('div', { className: 'jd-snapshot-preview', 'data-snapshot-preview': '1' },
              snap.stale && h('p', { className: 'jd-notice', 'data-snapshot-stale': '1' }, '快照基版 r' + snap.snapshot.sourceRevision + ' 与当前 r' + snap.revision + ' 不同：以下为旧审查记录预览（回稿可能已改页眉/结构，勿直接当作现行结论）。'),
              snapshotDecisionRows(snap.snapshot)))
  }
  // 侧栏「请求复核」区：复核人/范围/分类表单 + pending 列表 + 批准/拒绝（批准提示需律师
  // 发起修订写入；拒绝不写正文）。
  function renderChangeRequestPanel({ busy, hasCurrent, form, onForm, pending, onCreate, onDecide, onRefresh }) {
    return h('section', { className: 'jd-stage', 'aria-label': '请求复核', 'data-change-requests': '1' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '请求复核'),
        h('button', { type: 'button', disabled: busy || !hasCurrent, 'data-cr-refresh': '1', onClick: onRefresh }, '刷新')),
      h('div', { className: 'jd-cr-row' },
        h('input', { value: form.reviewer, placeholder: '复核人', 'aria-label': '复核人', 'data-cr-reviewer': '1', onChange: event => onForm({ ...form, reviewer: event.target.value }) }),
        h('input', { value: form.scope, placeholder: '范围（逗号分隔）', 'aria-label': '范围', 'data-cr-scope': '1', onChange: event => onForm({ ...form, scope: event.target.value }) }),
        h('select', { value: form.category, 'aria-label': '意见分类', 'data-cr-category': '1', onChange: event => onForm({ ...form, category: event.target.value }) },
          ['实质', '格式', '文字'].map(kind => h('option', { value: kind, key: kind }, kind))),
        h('input', { value: form.note, placeholder: '说明（可选）', 'aria-label': '说明', 'data-cr-note': '1', onChange: event => onForm({ ...form, note: event.target.value }) }),
        h('button', { type: 'button', disabled: busy || !hasCurrent || !form.reviewer.trim(), 'data-cr-create': '1', onClick: onCreate }, '创建请求')),
      h('p', { className: 'jd-muted', 'data-cr-approve-note': '1' }, '批准后需律师发起修订写入：修订事件 reason 绑定请求 id，新版本即该请求的落实记录；拒绝不写正文。'),
      h('div', { 'data-cr-pending': '1' },
        pending.length ? pending.map(row => h('div', { className: 'jd-cr-row', key: row.id, 'data-cr-request': row.id },
          h('span', null, row.id.slice(0, 12) + '… · ' + row.category + ' · 基版 r' + row.baseRevision),
          h('small', { className: 'jd-muted' }, '请求人 ' + row.requester + ' → 复核人 ' + row.reviewer),
          h('button', { type: 'button', disabled: busy, 'data-cr-approve': '1', onClick: () => onDecide(row, 'approve') }, '批准'),
          h('button', { type: 'button', disabled: busy, 'data-cr-reject': '1', onClick: () => onDecide(row, 'reject') }, '拒绝')))
        : h('p', { className: 'jd-muted' }, '无待处理复核请求。')))
  }
  // 谈判状态四态标色 chip：模型建议（未人工确认）虚线描边、律师确认实线描边——模型建议
  // 与人工确认分色（A0140：模型标 agreed 未人工确认仍建议态）。
  const NEGOTIATION_STATUS_LABELS = { proposed: '提议中', agreed: '已商定', rejected: '已拒绝', parked: '搁置' }
  function negotiationClauseRow(row) {
    const suggested = row.source === 'model' && !row.confirmedBy
    return h('div', { className: 'jd-cr-row', key: row.clauseKey, 'data-neg-clause': row.clauseKey },
      h('span', { className: 'jd-neg-chip jd-neg-' + row.status }, NEGOTIATION_STATUS_LABELS[row.status] || row.status),
      h('span', null, row.clauseKey),
      suggested
        ? h('span', { className: 'jd-neg-chip jd-neg-suggested', 'data-neg-suggested': '1' }, '模型建议·未确认')
        : (row.confirmedBy ? h('span', { className: 'jd-neg-chip jd-neg-confirmed', 'data-neg-confirmed': '1' }, '律师确认 ' + row.confirmedBy)
          : h('span', { className: 'jd-muted', 'data-neg-source': row.source }, { model: '模型建议', lawyer: '律师登记', counterparty: '对方陈述', import: '导入' }[row.source] || row.source)))
  }
  // 侧栏「谈判状态」区（cases 合同联动）：轮次登记（含回稿/EML 依据）、现行四态、便携
  // 投影写入与回稿候选读取（候选只读，不覆盖本地新轮次）。
  function renderNegotiationPanel({ busy, hasCurrent, form, onForm, rows, contracts, candidate, onLoadContracts, onRound, onRefresh, onProject, onReadCandidate }) {
    return h('section', { className: 'jd-stage', 'aria-label': '谈判状态', 'data-negotiation': '1' },
      h('h2', null, '谈判状态（cases 合同联动）'),
      h('div', { className: 'jd-cr-row' },
        h('input', { value: form.dealId, placeholder: '交易 id（dealId）', 'aria-label': '交易 id', 'data-neg-deal': '1', onChange: event => onForm({ ...form, dealId: event.target.value }) }),
        h('select', { value: form.contractId, 'aria-label': '合同行', 'data-neg-contract': '1', onChange: event => onForm({ ...form, contractId: event.target.value }) },
          h('option', { value: '', key: '' }, '选择合同行'),
          contracts.map(row => h('option', { value: row.id, key: row.id }, row.name))),
        h('button', { type: 'button', disabled: busy || !form.dealId.trim(), 'data-neg-load': '1', onClick: onLoadContracts }, '载入合同行')),
      h('div', { className: 'jd-cr-row' },
        h('input', { value: form.clauseKey, placeholder: '条款稳定键', 'aria-label': '条款稳定键', 'data-neg-key': '1', onChange: event => onForm({ ...form, clauseKey: event.target.value }) }),
        h('select', { value: form.status, 'aria-label': '谈判状态', 'data-neg-status': '1', onChange: event => onForm({ ...form, status: event.target.value }) },
          Object.entries(NEGOTIATION_STATUS_LABELS).map(([value, label]) => h('option', { value, key: value }, label))),
        h('select', { value: form.source, 'aria-label': '来源', 'data-neg-source-select': '1', onChange: event => onForm({ ...form, source: event.target.value }) },
          h('option', { value: 'lawyer', key: 'lawyer' }, '律师确认'), h('option', { value: 'model', key: 'model' }, '模型建议'),
          h('option', { value: 'counterparty', key: 'counterparty' }, '对方陈述'), h('option', { value: 'import', key: 'import' }, '导入')),
        h('input', { value: form.actor, placeholder: '操作人', 'aria-label': '操作人', 'data-neg-actor': '1', onChange: event => onForm({ ...form, actor: event.target.value }) }),
        h('input', { value: form.basis, placeholder: '依据（回稿/EML）', 'aria-label': '依据', 'data-neg-basis': '1', onChange: event => onForm({ ...form, basis: event.target.value }) }),
        h('button', { type: 'button', disabled: busy || !form.contractId || !form.clauseKey.trim(), 'data-neg-round': '1', onClick: onRound }, '登记轮次'),
        h('button', { type: 'button', disabled: busy || !form.contractId, 'data-neg-refresh': '1', onClick: onRefresh }, '刷新')),
      h('div', { 'data-neg-rows': '1' },
        rows.length ? rows.map(negotiationClauseRow) : h('p', { className: 'jd-muted' }, '尚无条款谈判状态。')),
      h('div', { className: 'jd-actions' },
        h('button', { type: 'button', disabled: busy || !hasCurrent || !rows.length, 'data-neg-project': '1', onClick: onProject }, '写便携投影到文书'),
        h('button', { type: 'button', disabled: busy || !hasCurrent, 'data-neg-read-candidate': '1', onClick: onReadCandidate }, '读回稿谈判候选')),
      candidate && h('p', { className: 'jd-muted', 'data-neg-candidate': '1' },
        candidate.present && candidate.state
          ? '回稿候选（只读不覆盖本地）：' + Object.entries(candidate.state.status).map(([key, state]) => key + '=' + state).join('、')
          : '文书内无谈判投影部件。'))
  }
  function citationText(row) {
    const loc=row.locator??{}
    const address=loc.page?'顺序页 '+loc.page+(loc.endPage?'–'+loc.endPage:'')+(loc.printPage?'（印刷页 '+loc.printPage+'）':''):
      loc.sheet?loc.sheet+'!'+(loc.mergedRange||loc.cell):'无页码'
    return [row.title||row.sourceID,row.articleNo,row.asOf,'版本 '+(row.revision??'未知'),row.sourceID,address,
      row.quote,row.quoteSupported&&row.verified?'逐字已核':'未核','效力 '+(row.legalEffect||'UNKNOWN')].filter(Boolean).join(' · ')
  }

  function insertCitationFootnote(native,row,action='footnote'){
    if(!row?.verified||!row.quoteSupported)throw new Error('请先回读原件逐字核验引文')
    if(native.Mo!==false||documentProtectionState(native))throw new Error('当前文书不可写')
    const doc=native.GetDocument(),range=doc.GetRangeBySelect()
    const text=citationText(row)
    if(action==='comment'){
      if(!range?.GetText()?.trim()||!range.AddComment(text,'Juscite'))throw new Error('请选择要批注的文字')
      return
    }
    if(range){
      native.Cursor_MoveRight()
      if(doc.GetRangeBySelect())throw new Error('选区无法收起，未插入引文')
    }
    if(action==='body'){
      const paragraph=native.CreateParagraph()
      paragraph.AddText(text)
      if(doc.InsertContent([paragraph])===false)throw new Error('正文插入失败')
      return
    }
    const note=doc.AddFootnote()
    const paragraph=note?.GetElement(0)
    if(!paragraph||paragraph.AddText(' '+text)===false)throw new Error('脚注正文未能写入，请在编辑器核对并按需撤销')
  }

  function insertCitationTable(native,rows){
    if(native.Mo!==false||documentProtectionState(native))throw new Error('当前文书不可写')
    const doc=native.GetDocument(),range=doc.GetRangeBySelect()
    const selected=range?.GetAllParagraphs()
    let anchor=selected?.at(-1)
    if(!anchor)throw new Error('请先选中正文或表格中的文字作为插入位置')
    for(let depth=0;depth<32;depth++){
      const parent=anchor.GetParentTable()
      if(!parent)break
      anchor=parent
      if(depth===31)throw new Error('无法确定最外层表格')
    }
    const position=anchor.GetPosInParent()
    if(!Number.isInteger(position)||position<0||doc.GetElement(position)?.GetClassType()!==anchor.GetClassType())throw new Error('仅支持正文和正文内表格')
    const lines=['引证目录（静态，改页后请重新核对）',...[...rows].sort((a,b)=>
      String(a.title||a.sourceID).localeCompare(String(b.title||b.sourceID),'zh-CN')).map(citationText)]
    const paragraphs=lines.map(text=>{const p=native.CreateParagraph();p.AddText(text);return p})
    paragraphs.forEach((p,i)=>{if(doc.AddElement(position+i+1,p)===false)throw new Error('目录未完整插入，请核对并按需撤销')})
  }

  function locateCitation(editor,query){
    const native=editor.nativeApi(),settings=editor.searchSettings()
    if(!query?.trim())throw new Error('请输入定位原文')
    settings.put_Text(query)
    settings.put_MatchCase(true)
    return new Promise((resolve,reject)=>{
      const hits=[]
      const pack=items=>{for(const [id,parts] of items)if(parts)hits.push({id,context:parts.join('')})}
      const finish=error=>{
        clearTimeout(timer)
        native.asc_unregisterCallback('asc_onGetTextAroundSearchPack',pack)
        native.asc_unregisterCallback('asc_onEndTextAroundSearch',end)
        if(error)reject(error)
        else if(!hits.length)reject(new Error('原文未命中'))
        else resolve(hits)
      }
      const end=()=>finish()
      const timer=setTimeout(()=>finish(new Error('定位超时，请重试')),10000)
      native.asc_registerCallback('asc_onGetTextAroundSearchPack',pack)
      native.asc_registerCallback('asc_onEndTextAroundSearch',end)
      try{
        if(!native.asc_findText(settings,true))return finish(new Error('原文未命中'))
        native.asc_StartTextAroundSearch()
      }catch(error){finish(error)}
    })
  }

  function CitationPanel({editor,caseId,busy,changed}){
    const [input,setInput]=useState(''),[rows,setRows]=useState([]),[notice,setNotice]=useState('')
    const [hits,setHits]=useState([]),[pending,setPending]=useState(false),[query,setQuery]=useState('')
    const run=async fn=>{
      setPending(true);setNotice('')
      try{await fn()}catch(error){setNotice(error.message)}finally{setPending(false)}
    }
    const verify=async()=>{
      const payload=JSON.parse(input)
      if(caseId&&payload.caseId&&caseId!==payload.caseId)throw new Error('引用案件不匹配')
      const result=await api('citations/verify',{caseId:caseId||payload.caseId,refs:payload.refs})
      if(!result.refs?.length)throw new Error('未找到引用')
      setRows(result.refs)
      return result.refs
    }
    const insert=(action,index)=>run(async()=>{
      const target=editor.current
      const checked=await verify()
      if(!target||target!==editor.current)throw new Error('文书已更换，请重新核对')
      if(!window.confirm(action==='table'?'在选中段落或最外层表格之后插入静态目录？':'确认在当前选区落引？逐字命中不代表法律结论已核。'))return
      await serializeTrackChanges(target.nativeApi,null,()=>{
        if(target!==editor.current)throw new Error('编辑器已切换')
        if(action==='table')insertCitationTable(target.nativeApi(),checked)
        else insertCitationFootnote(target.nativeApi(),checked[index],action)
        changed()
        setNotice('已写入编辑器，请核对并保存 DOCX')
      })
    })
    return h('details',null,h('summary',null,'引证核验与落引'),
      h('fieldset',{disabled:busy||pending},
        h('textarea',{value:input,placeholder:'粘贴聊天引用数据',onChange:e=>{setInput(e.target.value);setRows([])}}),
        h('button',{type:'button',onClick:()=>run(verify)},'回读原件核验'),
        rows.map((r,i)=>h('div',{key:i},h('p',null,citationText(r)),r.reason&&h('p',null,r.reason),
          [['footnote','脚注'],['comment','批注'],['body','正文']].map(([a,label])=>h('button',{key:a,type:'button',disabled:!r.verified,onClick:()=>insert(a,i)},label)),
          h('button',{type:'button',onClick:()=>{setQuery(r.quote||'');setHits([])}},'选作定位文字'))),
        rows.length>0&&h('button',{type:'button',onClick:()=>insert('table')},'插入静态引证目录'),
        h('input',{placeholder:'在本版查找逐字原文',value:query,onChange:e=>{setQuery(e.target.value);setHits([])}}),
        h('button',{type:'button',onClick:()=>run(async()=>{setHits([]);setHits(await locateCitation(editor.current,query))})},'查找上下文'),
        hits.map(hit=>h('button',{type:'button',key:hit.id,onClick:()=>run(()=>editor.current.nativeApi().asc_SelectSearchElement(hit.id))},hit.context)),
        h('p',{role:'status'},notice)))
  }
  // P02-W04：起草运行面板（A0179/A0950）与答复草拟卡（A0148）。只新增函数，不改既有组件。
  function renderDraftingRunPanel({ run, runs = [], busy = false, onStart, onResume, onPause, onStop, onAnswer, onUpdate, onRefresh, recovery, onContinueRecovery, startText = '', onStartText, caseId = '', onCaseId } = {}) {
    const statusLabel = { pending: '待办', running: '进行中', done: '完成', failed: '失败', blocked: '阻塞' }
    const stages = run?.stages ? Object.entries(run.stages) : []
    const questions = (run?.questions || []).filter(q => q.status !== 'answered')
    const gate = run?.gate || null
    const gateNote = gate
      ? ('门禁：' + gate.status + (gate.execution_ready ? ' · execution_ready（仅程序结果，不授予代签/代发/对外提交权限）' : ' · 未通过'))
      : '门禁尚未生成'
    const recoveryBlock = recovery ? h('div', { className: 'jd-change' },
      h('strong', null, '断电恢复 · 同文档会话'),
      h('p', { className: 'jd-muted' }, recovery.linked === false ? '尚未绑定该文档的 AI 会话。' : ('线程 ' + (recovery.link?.threadId || '') + ' · 基准 r' + (recovery.link?.baseRevision ?? '?'))),
      recovery.linked && recovery.thread ? h('p', { className: 'jd-muted' }, '线程状态 ' + (recovery.thread.status || '')
        + ' · 回合：' + (recovery.thread.turns || []).map(turn => turn.id + '=' + turn.status + (turn.items?.some(item => item.kind === 'assistant_text' || item.kind === 'tool_result' || item.kind === 'tool_call') ? '(有正文/工具结果)' : '')).join('、')
        + (recovery.thread.queued ? ' · queued 不自行开跑' : '')) : null,
      recovery.linked && recovery.resumable === false ? h('p', { role: 'alert' }, '不可直接恢复：' + (recovery.reason || recovery.code || '文档或版本不匹配')) : null,
      recovery.linked && recovery.resumable && onContinueRecovery ? h('button', { type: 'button', disabled: busy, onClick: () => onContinueRecovery(recovery.link) }, '继续同线程（引用上一回合）') : null) : null
    return h('section', { className: 'jd-stage', 'aria-label': '起草运行' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '起草运行（多阶段）'),
        h('div', { className: 'jd-actions' },
          onRefresh && h('button', { type: 'button', disabled: busy, onClick: onRefresh }, '刷新状态'),
          onStart && h('button', { type: 'button', disabled: busy, onClick: () => onStart({ request: startText, caseId }) }, '启动起草 run'),
          run && run.status === 'blocked' && onResume && h('button', { type: 'button', disabled: busy, onClick: () => onResume(run.runId) }, '继续/恢复'),
          run && run.in_flight && onPause && h('button', { type: 'button', disabled: busy, onClick: () => onPause(run.runId) }, '暂停'),
          run && !['completed', 'stopped'].includes(run.status) && onStop && h('button', { type: 'button', disabled: busy, onClick: () => onStop(run.runId) }, '停止'))),
      h('p', { className: 'jd-muted' }, '每个 run 单写者协调器；问题需答复后才推进受影响阶段；阶段产物与 issue register 落 run 目录与 docs 库。'),
      onStart && h('div', { className: 'jd-actions' },
        h('input', { placeholder: '起草委托/需求（合成或真实）', value: startText, onChange: event => onStartText && onStartText(event.target.value), style: { minWidth: 240 } }),
        h('input', { placeholder: '案卷 id（可选）', value: caseId, onChange: event => onCaseId && onCaseId(event.target.value), style: { width: 140 } })),
      run ? h('div', null,
        h('p', { className: 'jd-muted' }, 'run ' + (run.runId || '') + ' · 状态 ' + run.status + (run.in_flight ? ' · 运行中' : '')
          + (run.stopped ? ' · 已停止（旧 run 不可继续）' : '') + ' · 待处理请求 ' + (run.pending_requests ?? 0)),
        h('p', { className: 'jd-muted' }, gateNote),
        run.changed_after_check ? h('p', { role: 'alert' }, '交付后律师已改稿（changed_after_check）：' + (run.changed_after_check.documents || []).join('、') + ' ——旧审查结果不重新冒充当前。') : null,
        stages.length > 0 && h('ul', null, stages.map(([stage, row]) => h('li', { key: stage }, stage + ' · ' + (statusLabel[row?.status] || row?.status || 'pending') + (row?.outputs?.length ? ' · 产物 ' + row.outputs.join(', ') : '')))),
        questions.map(question => h('div', { key: question.id, className: 'jd-change' },
          h('strong', null, question.id + ' [' + (question.kind || 'fact') + ']'),
          h('p', null, question.question),
          h('div', { className: 'jd-actions' },
            (question.options || []).map(option => h('button', { key: option.id, type: 'button', disabled: busy, onClick: () => onAnswer && onAnswer(question.id, { option_id: option.id }) }, option.text)),
            onAnswer && h('button', { type: 'button', disabled: busy, onClick: () => onAnswer(question.id, { decide_for_me: true }) }, '按推荐决定')),
          onAnswer && h('form', { onSubmit: event => { event.preventDefault(); const value = new FormData(event.currentTarget).get('answer'); if (value) onAnswer(question.id, { answer: String(value) }) } },
            h('input', { name: 'answer', placeholder: '填写答复（律师原话）', style: { width: '100%' } }),
            h('button', { type: 'submit', disabled: busy }, '答复该问题')))), 
        onUpdate && run.status !== 'completed' && run.status !== 'stopped' && h('form', { onSubmit: event => { event.preventDefault(); const value = new FormData(event.currentTarget).get('text'); if (value) onUpdate(run.runId, { text: String(value) }) } },
          h('input', { name: 'text', placeholder: '补充/更新事实或指示（会变更输入并重跑受影响阶段）', style: { width: '100%' } }),
          h('button', { type: 'submit', disabled: busy }, '发送更新'))
      ) : h('p', { className: 'jd-muted' }, runs.length ? '选择下方 run 查看状态。' : '尚无起草 run。'),
      runs.length > 0 && h('details', null, h('summary', null, '全部 run（' + runs.length + '）'),
        runs.map(row => h('p', { key: row.runId, className: 'jd-muted' }, row.runId + ' · ' + row.status + ' · ' + (row.updated_at || '')))),
      recoveryBlock)
  }

  function counterReplyOutgoingText(draft) {
    if (!draft) return ''
    return String(draft.text ?? '').replace(/\r\n?/g, '\n').trim()
  }

  function renderCounterReplyCard({ draft, changeText = '', onChangeText, onDraft, onChange, onInsert, busy = false, commentId = '', onCommentIdChange, playbookText = '', onPlaybookText, documentId = '' } = {}) {
    const text = counterReplyOutgoingText(draft)
    return h('section', { className: 'jd-stage', 'aria-label': '答复草拟卡' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '对方修订答复草拟'),
        h('div', { className: 'jd-actions' },
          h('button', { type: 'button', disabled: busy || !String(changeText).trim(), onClick: () => onDraft && onDraft({ changeText, playbookText }) }, '草拟 margin 回复'),
          h('button', { type: 'button', disabled: busy || !text || !String(commentId).trim() || !documentId, onClick: () => onInsert && onInsert({ documentId, commentId, text }) }, '插入真实批注线程（不改正文）'))),
      h('p', { className: 'jd-muted' }, '只写批注不改正文；内部底线备注不进入外发文本；无完整授权规则快照时不声称 grounded。'),
      onChangeText && h('textarea', { rows: 2, placeholder: '对方修订/批注文本（合成或真实）', value: changeText, onChange: event => onChangeText(event.target.value), style: { width: '100%' } }),
      onPlaybookText && h('textarea', { rows: 2, placeholder: '可选：授权 rung 快照 JSON（标准/备选/底线，每项 authorized/source）', value: playbookText, onChange: event => onPlaybookText(event.target.value), style: { width: '100%' } }),
      draft ? h('div', { className: 'jd-change' },
        h('div', { className: 'jd-change-meta' }, h('strong', null, draft.partial ? '流断草稿 · partial · 可编辑' : '答复草稿'),
          h('span', null, '计数 ' + (draft.word_count ?? 0) + ' ' + (draft.unit || ''))),
        h('textarea', { rows: 4, value: draft.text ?? '', onChange: event => onChange && onChange(event.target.value), style: { width: '100%' } }),
        h('p', { className: 'jd-muted' }, draft.grounded
          ? ('依据可查：' + (draft.used_rung?.label || '') + ' · source=' + (draft.source || ''))
          : ('未声称 grounded：' + (draft.grounding || 'ungrounded'))),
        draft.missing?.length ? h('p', { className: 'jd-muted' }, '缺 ' + draft.missing.join('、') + '，不编造。') : null,
        draft.partial ? h('p', { className: 'jd-muted' }, '流断半句请继续编辑后再插入（未标 send-ready）。') : null,
        draft.internal_note_forwarded === false ? h('p', { className: 'jd-muted' }, '内部底线备注未外发。') : null) : h('p', { className: 'jd-muted' }, '尚无草稿。'),
      onCommentIdChange && h('input', { placeholder: '目标批注线程根 commentId', value: commentId, onChange: event => onCommentIdChange(event.target.value) }))
  }

  function DraftingRunPanel({ api, current } = {}) {
    const [runs, setRuns] = useState([])
    const [run, setRun] = useState(null)
    const [recovery, setRecovery] = useState(null)
    const [requestText, setRequestText] = useState('')
    const [caseId, setCaseId] = useState((current && current.case_id) || '')
    const [counterChange, setCounterChange] = useState('')
    const [counterPlaybook, setCounterPlaybook] = useState('')
    const [counterCommentId, setCounterCommentId] = useState('')
    const [counterDraft, setCounterDraft] = useState(null)
    const [notice, setNotice] = useState('')
    const [busy, setBusy] = useState(false)
    const draftKey = 'juscite:counter-draft:' + ((current && current.id) || 'none')
    const refreshStatus = async id => {
      if (!id) return null
      const value = await api('drafting-runs/status?runId=' + encodeURIComponent(id))
      if (value && value.ok) setRun(value)
      return value
    }
    const refreshAll = async targetId => {
      try {
        const list = await api('drafting-runs/list' + (caseId ? '?caseId=' + encodeURIComponent(caseId) : ''))
        setRuns(list.items || [])
        const chosen = targetId || (run && run.runId) || (list.items && list.items[0] && list.items[0].runId) || ''
        if (chosen) await refreshStatus(chosen)
        if (current && current.id) {
          const value = await api('drafting/ai-sessions/get?documentId=' + encodeURIComponent(current.id))
          if (value && value.ok) setRecovery(value)
        }
      } catch (error) { setNotice(error.message || String(error)) }
    }
    useEffect(() => {
      try { const saved = sessionStorage.getItem(draftKey); if (saved) setCounterDraft(JSON.parse(saved)) } catch { /* 无草稿 */ }
      void refreshAll()
      return () => { /* 离开后草稿留 sessionStorage 供同文档重开 */ }
    }, [current && current.id])
    useEffect(() => {
      if (!run || !run.in_flight) return undefined
      const timer = setInterval(() => { refreshStatus(run.runId).catch(() => {}) }, 1500)
      return () => clearInterval(timer)
    }, [run && run.runId, run && run.in_flight])
    const act = async work => {
      setBusy(true)
      try { const message = await work(); if (message) setNotice(message) } catch (error) { setNotice(error.message || String(error)) } finally { setBusy(false) }
    }
    const runAction = (action, body) => act(async () => {
      const value = await api('drafting-runs/' + action, body)
      await refreshAll(body.runId)
      return value && value.mode ? ('已提交：' + action + ' · ' + value.mode) : ''
    })
    const saveCounterDraft = next => { setCounterDraft(next); try { sessionStorage.setItem(draftKey, JSON.stringify(next)) } catch { /* 容量失败不阻断 */ } }
    return h('div', null, notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
      renderDraftingRunPanel({
        run, runs, busy, recovery,
        startText: requestText, onStartText: setRequestText, caseId, onCaseId: setCaseId,
        onRefresh: () => act(async () => { await refreshAll(); return '已刷新起草 run 状态' }),
        onStart: body => act(async () => {
          const request = String(body.request || '').trim() || ('起草：' + ((current && current.title) || '当前文书'))
          const value = await api('drafting-runs/start', { request, caseId, documentId: (current && current.id) || '', sourceRevision: current && current.revision, materials: [], model: null })
          if (value && value.runId) { setRun(value.status || null); await refreshAll(value.runId) }
          return '起草 run 已启动：' + (value && value.runId)
        }),
        onResume: id => runAction('resume', { runId: id }),
        onPause: id => runAction('pause', { runId: id }),
        onStop: id => runAction('stop', { runId: id }),
        onAnswer: (questionId, payload) => runAction('answer', { runId: run && run.runId, question_id: questionId, ...payload }),
        onUpdate: (id, payload) => runAction('update', { runId: id, ...payload }),
        onContinueRecovery: () => act(async () => {
          await api('drafting/ai-sessions/continue', { documentId: current && current.id, caseId, note: '' })
          await refreshAll()
          return '已继续同线程（引用上一回合，不重播已成功写入）'
        }),
      }),
      renderCounterReplyCard({
        draft: counterDraft, changeText: counterChange, onChangeText: setCounterChange,
        playbookText: counterPlaybook, onPlaybookText: setCounterPlaybook,
        commentId: counterCommentId, onCommentIdChange: setCounterCommentId,
        documentId: (current && current.id) || '', busy,
        onDraft: body => act(async () => {
          let playbook = null
          if (String(body.playbookText || '').trim()) { try { playbook = JSON.parse(body.playbookText) } catch { throw new Error('授权 rung 快照不是合法 JSON') } }
          const value = await api('drafting/counter-reply', { changeText: body.changeText, playbook, model: undefined })
          if (value && value.ok) saveCounterDraft(value)
          return value && value.partial ? '流断草稿已保留为 partial，可继续编辑' : '答复草稿已生成（未自动发送、未改正文）'
        }),
        onChange: nextText => saveCounterDraft({ ...(counterDraft || {}), text: nextText }),
        onInsert: body => act(async () => {
          if (!counterCommentId.trim()) throw new Error('请填写目标批注线程根 commentId')
          const value = await api('drafting/counter-reply/insert', { documentId: body.documentId, commentId: counterCommentId.trim(), text: counterReplyOutgoingText(counterDraft), baseRevision: current && current.revision })
          return value && value.status === 'inserted'
            ? ('已写入批注线程 #' + (value.thread || '') + '（新版本 r' + value.revision + '；正文投影未变=' + value.body_projection_unchanged + '）')
            : ((value && value.reason) || '批注回复未写入')
        }),
      }))
  }

  // P13-W150（A0154）：协议起草任务区——draft-jobs 列表（真实阶段/逐节状态/成品链接）、
  // 启动/取消/逐节重试与 interrupted 显式续作。轮询只在页面开着时进行：关页即停轮询，
  // 服务端任务行继续推进（不取消后台）；重开按 documentId 列出同库任务行即续接显示。
  function DraftJobsPanel({ api, current } = {}) {
    const docId = current ? current.id : ''
    const [jobs, setJobs] = useState([])
    const [active, setActive] = useState(null)
    const [sectionsText, setSectionsText] = useState('')
    const [busy, setBusy] = useState(false)
    const [notice, setNotice] = useState('')
    const refresh = async (draftId) => {
      if (!docId) return
      const list = await api('draft-jobs/get?documentId=' + encodeURIComponent(docId))
      setJobs(list.items || [])
      const chosen = draftId || (active && active.draftId) || ((list.items && list.items[0] && list.items[0].draftId) || '')
      if (chosen) {
        const job = await api('draft-jobs/get?draftId=' + encodeURIComponent(chosen))
        if (job && job.ok) setActive(job)
      }
    }
    useEffect(() => {
      setActive(null); setNotice('')
      if (docId) refresh().catch(failure => setNotice(failure.message || String(failure)))
    }, [docId])
    // 只对 queued/running 任务轮询（2s）；组件卸载/切文书即停，后台不受影响。
    useEffect(() => {
      const draftId = active && active.draftId
      if (!draftId || !['queued', 'running'].includes(active.status)) return undefined
      const timer = setInterval(() => {
        api('draft-jobs/get?draftId=' + encodeURIComponent(draftId))
          .then(job => { if (job && job.ok) setActive(job) }).catch(() => {})
      }, 2000)
      return () => clearInterval(timer)
    }, [active && active.draftId, active && active.status])
    const act = async work => {
      setBusy(true)
      try { const message = await work(); if (message) setNotice(message) } catch (failure) { setNotice(failure.message || String(failure)) } finally { setBusy(false) }
    }
    // 每行一节：`节标题|提示词` 或整行提示词（合成八节协议即逐行粘贴）。
    const parseSections = text => String(text || '').split('\n').map(line => line.trim()).filter(Boolean).map(line => {
      const sep = line.indexOf('|')
      return sep > 0 ? { title: line.slice(0, sep).trim(), prompt: line.slice(sep + 1).trim() } : { title: '', prompt: line }
    })
    const start = () => act(async () => {
      const sections = parseSections(sectionsText)
      if (!sections.length) throw new Error('请先按行填写各节（节标题|提示词）')
      const job = await api('draft-jobs/start', {
        documentId: docId, caseId: (current && current.case_id) || '', sections,
      })
      await refresh(job.draftId)
      return '起草任务已启动：' + job.draftId + '（关页后台继续；重开自动续接显示）'
    })
    const cancel = () => act(async () => {
      const value = await api('draft-jobs/cancel', { draftId: active.draftId })
      await refresh(active.draftId)
      return value && value.cancelled ? '已确认后台停止（cancelled）' : ('取消未确认：' + (value && value.reason || 'cancel_unconfirmed') + '（后台状态以轮询为准）')
    })
    const retry = index => act(async () => {
      const job = await api('draft-jobs/retry', { draftId: active.draftId, sectionIndex: index })
      await refresh(active.draftId)
      return '已重跑第 ' + (index + 1) + ' 节（已成品节保留不动）'
    })
    const resumeNext = () => act(async () => {
      const index = (active.sections || []).findIndex(section => section.status !== 'done')
      if (index < 0) throw new Error('没有未完成的节')
      const job = await api('draft-jobs/retry', { draftId: active.draftId, sectionIndex: index })
      await refresh(active.draftId)
      return '显式续作：从第 ' + (index + 1) + ' 节继续（不自动重跑整件）'
    })
    const sectionStatusText = { queued: '排队', running: '进行中', done: '已成品', failed: '失败', cancelled: '已取消' }
    return h('section', { className: 'jd-stage', 'aria-label': '协议起草任务' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '协议起草任务（关页后台继续）'),
        h('div', { className: 'jd-actions' },
          h('button', { type: 'button', disabled: busy || !docId || !String(sectionsText).trim(), onClick: start }, '启动逐节起草'),
          h('button', { type: 'button', disabled: busy || !docId, onClick: () => act(async () => { await refresh(); return '已刷新任务列表' }) }, '刷新'))),
      h('p', { className: 'jd-muted' }, '每行一节（节标题|提示词）。任务与逐节成品落文书库同库；断开轮询不会重复启动；DOCX 原件不能作为逐节目标。'),
      h('textarea', { rows: 3, placeholder: '第一节|起草当事人与标的条款…\n第二节|起草付款与违约条款…', value: sectionsText, onChange: event => setSectionsText(event.target.value), style: { width: '100%' } }),
      notice && h('p', { role: 'status' }, notice),
      h('h3', null, '任务列表 ', h('span', null, jobs.length)),
      !jobs.length && h('p', { className: 'jd-muted' }, '当前文书还没有起草任务。'),
      jobs.map(job => h('button', {
        key: job.draftId, type: 'button',
        style: { marginRight: 8, fontWeight: active && active.draftId === job.draftId ? 'bold' : 'normal' },
        onClick: () => act(async () => { await refresh(job.draftId); return '' }),
      }, job.draftId.slice(0, 14) + '… · ' + (job.progress ? job.progress.label : job.status) + ' · ' + job.status)),
      active && h('div', { className: 'jd-change' },
        h('div', { className: 'jd-change-meta' },
          h('strong', null, '任务 ' + active.draftId),
          h('span', null, (active.progress ? '第 ' + active.progress.stepIndex + '/' + active.progress.totalSteps + ' 步 · ' : '') + active.status + (active.threadId ? ' · thread ' + active.threadId.slice(0, 12) + '…' : ''))),
        active.error && h('p', { className: 'jd-error', role: 'alert' }, active.error),
        h('div', { className: 'jd-actions' },
          ['queued', 'running'].includes(active.status) && h('button', { type: 'button', disabled: busy, onClick: cancel }, '取消（确认后台停止）'),
          ['failed', 'interrupted', 'cancelled'].includes(active.status) && h('button', { type: 'button', disabled: busy, onClick: resumeNext }, '显式续作（首个未完成节）')),
        (active.sections || []).map(section => h('div', { key: section.index, className: 'jd-actions' },
          h('span', null, '第' + (section.index + 1) + '节 ' + section.title + ' · ' + (sectionStatusText[section.status] || section.status)
            + (section.status === 'done' ? ' · ' + (section.resultChars || 0) + ' 字 · authorities ' + ((section.authorities || []).length) + ' · issues ' + ((section.issues || []).length)
              + (section.documentRevision ? ' · 落库 r' + section.documentRevision : '') : '')
            + (section.error ? ' · ' + section.error : '')),
          ['failed', 'cancelled', 'interrupted'].includes(active.status) && section.status !== 'done'
            && h('button', { type: 'button', disabled: busy, onClick: () => retry(section.index) }, '重试该节')))))
  }

  // P13-W150（K0052/M015）：AI 会话恢复区——打开文档先查 doc-ai-session 链接；命中
  // 显示「回到上次会话」，点击走现 GET /v1/threads/:id 读同 thread，显示上一 aborted
  // turn 与文档 revision 基准；文档已变更（base≠current）先按 CAS 提示冲突，不自动重跑。
  function AiSessionResumePanel({ api, current } = {}) {
    const docId = current ? current.id : ''
    const [session, setSession] = useState(null)
    const [thread, setThread] = useState(null)
    const [busy, setBusy] = useState(false)
    const [notice, setNotice] = useState('')
    useEffect(() => {
      setSession(null); setThread(null); setNotice('')
      if (!docId) return
      api('doc-ai-session/get?documentId=' + encodeURIComponent(docId))
        .then(value => { if (value && value.ok) setSession(value) })
        .catch(failure => setNotice(failure.message || String(failure)))
    }, [docId])
    const open = async () => {
      setBusy(true)
      try {
        if (session.resumable === false) {
          setNotice('冲突提示：文档基准 r' + session.link.baseRevision + '，当前 r' + session.document.revision + '——文档已变更，请先核对当前版本再合并，不自动重跑。')
          return
        }
        const request = window.jusciteRuntimeRequest || (window.dsGui && window.dsGui.runtimeRequest)
        const response = await request('/v1/threads/' + encodeURIComponent(session.link.threadId), 'GET', undefined)
        const value = JSON.parse(response.body)
        if (!response.ok) throw new Error(value.message || value.error || '线程读取失败')
        setThread(value && Array.isArray(value.turns) ? value : (value && value.thread) || null)
        setNotice('')
      } catch (failure) { setNotice(failure.message || String(failure)) } finally { setBusy(false) }
    }
    const aborted = thread && (thread.turns || []).filter(row => row.status === 'aborted')
    return h('section', { className: 'jd-stage', 'aria-label': 'AI 会话恢复' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, 'AI 会话恢复'),
        session && session.linked && h('div', { className: 'jd-actions' },
          h('button', { type: 'button', disabled: busy, onClick: open }, '回到上次会话'))),
      !docId && h('p', { className: 'jd-muted' }, '先打开一份文书。'),
      docId && !session && h('p', { className: 'jd-muted' }, '正在读取会话链接…'),
      session && !session.linked && h('p', { className: 'jd-muted' }, '该文书还没有绑定的 AI 会话（发起起草任务或侧栏对话后自动绑定）。'),
      session && session.linked && h('p', { className: 'jd-muted' },
        'thread ' + session.link.threadId + ' · 基准 r' + session.link.baseRevision
        + ' · 当前 r' + session.document.revision
        + (session.resumable === false ? '（基准已变更：恢复前先核对冲突）' : '')),
      notice && h('p', { role: 'status' }, notice),
      thread && h('div', { className: 'jd-change' },
        h('div', { className: 'jd-change-meta' }, h('strong', null, '会话 ' + (thread.id || session.link.threadId)),
          h('span', null, '回合 ' + ((thread.turns || []).length) + ' · 基准 r' + session.link.baseRevision)),
        (thread.turns || []).map(row => h('p', { key: row.id, className: row.status === 'aborted' ? 'jd-error' : 'jd-muted' },
          row.id + ' · ' + row.status + (row.status === 'aborted' ? '（上次中断，可在此继续）' : ''))),
        (!aborted || !aborted.length) && h('p', { className: 'jd-muted' }, '该会话没有 aborted 回合；已完成的回合内容在同线程继续可用。')))
  }

  // P02-W51 A0844：输出语言控件（导出面；只新增函数）——常用标签选项 + BCP47 高级输入，
  // 预览后端规范 tag 与语言指令；明确模型生成需人工核对、原值可回看（IDs/原文不译）。
  function renderLanguageControl({ value = 'adapt', onChange, preview = null, disabled = false, busy = false } = {}) {
    const presets = [['zh-Hans', '中文'], ['zh-Hant', '繁中'], ['en', '英文'], ['adapt', '原文（adapt）']]
    const isPreset = presets.some(([key]) => key === value)
    return h('section', { className: 'jd-stage', 'aria-label': '输出语言' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '输出语言（outputLanguage）'),
        h('p', { className: 'jd-muted' }, '常用标签或 BCP47 高级输入；规范 tag 由后端 Intl 校验存储，非法/特殊/私用 tag 具名拒绝不冒英文兜底；模型生成需人工核对，原值（value_original/原文 refs/IDs）可回看且绝不翻译。'),
        h('div', { className: 'jd-actions' },
          h('select', { value: isPreset ? value : '', disabled: disabled || busy || typeof onChange !== 'function', 'aria-label': '输出语言常用选项',
            onChange: event => event.target.value !== '' && onChange(event.target.value) },
            presets.map(([key, label]) => h('option', { key, value: key }, label)),
            !isPreset && h('option', { value: '' }, '高级 BCP47 标签')),
          h('input', { type: 'text', value, disabled: disabled || busy, 'aria-label': '输出语言 BCP47 高级输入', placeholder: 'BCP47 标签（如 zh-Hant、pt-BR、adapt）',
            onChange: event => typeof onChange === 'function' && onChange(event.target.value) }))),
      preview && preview.ok === true && h('p', { className: 'jd-muted', role: 'status' }, '规范 tag：' + preview.tag + ' · 指令预览：' + String(preview.instruction || '').slice(0, 120)),
      preview && preview.ok === false && h('p', { className: 'jd-error', role: 'alert' }, '具名拒绝：' + (preview.error || '无效输出语言')))
  }

  // P02-W51 A0411/A0604：要素模板页与要素预填页（导出面；状态/动作在 DocsPage/调用方，
  // 此处纯渲染，只新增函数）。要素模板页：62 类选择/来源与草稿提示/重下/缺项显示，
  // 非私贷类型明确显示实际版式（通用要素表），不冒称都有官方专用模板。
  function renderElementPanel({ busy = false, types = [], catalog = null, selectedMbid = '', onSelect, result = null, draft = null, notice = '', onLoad, onGenerate, onDownload } = {}) {
    const typeList = Array.isArray(types) && types.length > 0 ? types
      : (catalog && Array.isArray(catalog.types) ? catalog.types : [])
    const selected = typeList.find(item => (item.mbid || item.id) === selectedMbid) || typeList[0] || {}
    const layoutLabel = selected.actual_layout_label || selected.actualLayoutLabel
      || (selected.has_dedicated_word_template
        ? '专用要素式 Word 模板'
        : (selected.id ? '通用要素表（非官方专用模板）' : (selected.layout || '要素式原件（按来源类型）')))
    const sourceLabel = selected.source_kind === 'necessary_custom_content'
      ? '自定义通用底稿（不冒称全国/地方统一官表）'
      : (selected.layout || selected.source_kind || '来源待核')
    const missing = result && Array.isArray(result.missing_required) ? result.missing_required : []
    const canGenerate = result && result.can_generate === true && missing.length === 0
    return h('section', { className: 'jd-stage', 'aria-label': '要素模板' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '要素模板（62 类要素式目录）'),
        h('p', { className: 'jd-muted' }, '按 62 类要素目录选案由，从材料抽取要素逐项复核后用要素模板出稿；缺必填可存草稿并标缺项，完整出稿前 API 与按钮均拒绝；原件只读，Word 版式走现模板库/docxtpl worker。'),
        h('div', { className: 'jd-actions' },
          h('select', { value: selectedMbid || (selected.mbid || selected.id || ''), disabled: busy, 'aria-label': '要素文书类型',
            onChange: event => typeof onSelect === 'function' && onSelect(event.target.value) },
            typeList.map(item => h('option', { key: item.mbid || item.id, value: item.mbid || item.id },
              (item.name || '') + ' · ' + (item.mbid || item.id) + (item.quality_level === 'refined' ? ' · 精校' : '')))),
          typeof onLoad === 'function' && h('button', { type: 'button', disabled: busy, onClick: () => onLoad(selectedMbid || (selected.mbid || selected.id || '')) }, '读取模板要素'),
          typeof onDownload === 'function' && h('button', { type: 'button', disabled: busy || !selectedMbid, onClick: () => onDownload(selectedMbid || selected.id) }, '重下'))),
      h('p', { className: 'jd-muted' }, '来源：' + sourceLabel + ' · 实际版式：' + layoutLabel
        + (selected.schema_derived ? ' · 字段 schema 由原件要素推导（非预制专用 schema）' : '')
        + (selected.has_official_template === false ? ' · 未冒称官方专用模板' : '')),
      notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
      result && h('div', null,
        h('p', { className: 'jd-muted' }, '抽取草稿：' + (result.title || result.document_type || selected.name || '')
          + ' · 模板 ' + (result.template_id || '') + '@' + (result.template_version || '')
          + (result.can_save_draft ? ' · 可存草稿' : '')
          + ' · 待复核字段 ' + ((result.fields || []).filter(field => field.needs_review).length)),
        missing.length > 0
          ? h('p', { className: 'jd-error', role: 'alert' }, '缺必填项（' + missing.length + '）：' + missing.join('、') + '；草稿可存，完整出稿被拒；不以空字符串假齐。')
          : h('p', { className: 'jd-muted' }, '必填要素齐全，可完整出稿。'),
        (result.fields || []).map(field => h('article', { className: 'jd-change', key: field.key },
          h('div', { className: 'jd-change-meta' }, h('strong', null, field.label || field.key),
            h('span', null, field.required ? '必填' : '选填')),
          h('p', null, field.value || '（缺项，待核）'),
          h('p', { className: 'jd-muted' }, '原文依据：' + (field.evidence || '无')
            + ' · 证据状态 ' + (field.evidence_status || 'missing')
            + ' · confidence ' + field.confidence + '（模型自评分，非证据正确率）'
            + (field.needs_review ? ' · 待核' : ''))))),
      h('div', { className: 'jd-actions' },
        typeof onGenerate === 'function' && h('button', { type: 'button', disabled: busy || !canGenerate, title: missing.length ? '缺必填字段，完整出稿被拒' : '', onClick: () => onGenerate(selectedMbid || selected.id) }, '完整出稿'),
        draft && h('p', { className: 'jd-muted' }, '草稿：' + (draft.id || draft.draftId || '') + ' · ' + (draft.status || 'draft'))))
  }

  // P02-W51 A0604：要素预填页（导出面）——逐字段候选/来源/确认；未确认字段保持 missing，
  // 未确认不写正式文书；空字符串不算补齐。状态/动作在调用方，此处纯渲染。只新增函数。
  function renderStagingPanel({ busy = false, staging = null, fields = [], missing = [], confirmations = {}, notice = '', onStage, onFieldChange, onConfirm, onCancel } = {}) {
    const fieldList = Array.isArray(fields) && fields.length > 0 ? fields
      : (staging && Array.isArray(staging.fields) ? staging.fields : [])
    const missingList = Array.isArray(missing) && missing.length > 0 ? missing
      : (staging && Array.isArray(staging.missing) ? staging.missing : [])
    const confirmedCount = fieldList.filter(field => confirmations[field.key] && String(confirmations[field.key].value ?? field.value ?? '').trim() !== '').length
    return h('section', { className: 'jd-stage', 'aria-label': '要素预填' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '要素预填（AI 候选 → 律师逐字段确认）'),
        h('p', { className: 'jd-muted' }, '模板字段 + 案件立场/已选材料摘要投影生成字段候选（带来源 ID/版本/页/原文）；律师逐字段确认后才写入生成请求；未确认字段保持 missing，未确认不写正式文书。'),
        h('div', { className: 'jd-actions' },
          typeof onStage === 'function' && h('button', { type: 'button', disabled: busy, onClick: onStage }, '生成候选'),
          typeof onConfirm === 'function' && h('button', { type: 'button', disabled: busy || !staging || confirmedCount === 0, onClick: () => onConfirm(confirmations) }, '确认已选字段（' + confirmedCount + '/' + fieldList.length + '）'),
          typeof onCancel === 'function' && staging && h('button', { type: 'button', disabled: busy, onClick: onCancel }, '取消暂存'))),
      notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
      staging && h('p', { className: 'jd-muted' }, '暂存 ' + (staging.id || staging.stagingId || '') + ' · 状态 ' + (staging.status || 'staged')
        + ' · 候选 ' + fieldList.filter(field => field.status === 'candidate' || field.value).length
        + ' · missing ' + missingList.length),
      missingList.length > 0 && h('p', { className: 'jd-error', role: 'alert' }, '缺项（missing）：'
        + missingList.map(item => item.label || item.key || item).join('、') + '；未确认字段不会写入正式文书。'),
      fieldList.map(field => {
        const confirm = confirmations[field.key] || {}
        const value = confirm.value !== undefined ? confirm.value : (field.value || '')
        return h('article', { className: 'jd-change', key: field.key },
          h('div', { className: 'jd-change-meta' }, h('strong', null, field.label || field.key),
            h('span', null, (field.status || (field.value ? 'candidate' : 'missing')) + (field.required ? ' · 必填' : '') + (confirm.confirmed ? ' · 已确认' : ' · 未确认'))),
          h('p', { className: 'jd-muted' }, field.source
            ? ('来源：' + (field.source.id || '无 ID') + ' · r' + (field.source.revision ?? '?')
              + (field.source.page !== null && field.source.page !== undefined ? ' · 第 ' + field.source.page + ' 页' : '')
              + (field.source.quote ? ' · 原文「' + String(field.source.quote).slice(0, 60) + '」' : ''))
            : '无来源（缺项，不猜测姓名/金额/日期）'),
          h('div', { className: 'jd-actions' },
            h('input', { type: 'text', value, disabled: busy, 'aria-label': (field.label || field.key) + ' 字段值', placeholder: field.label || field.key,
              onChange: event => typeof onFieldChange === 'function' && onFieldChange(field.key, { value: event.target.value, confirmed: true }) }),
            h('label', null, h('input', { type: 'checkbox', checked: !!confirm.confirmed, disabled: busy || String(value).trim() === '',
              onChange: event => typeof onFieldChange === 'function' && onFieldChange(field.key, { value, confirmed: event.target.checked }) }),
            ' 确认此字段'),
            confirm.confirmed && String(value).trim() === '' && h('span', { className: 'jd-error' }, '空字符串不算补齐')))
      }))
  }

  // P02-W05 A1023/A1299：诉讼生成区（选类型/目标/双方材料、会话侧栏状态、生成状态、
  // 引用回读与原件实时变更显示）。状态/动作在调用方，此处纯渲染；只新增函数。
  function renderLitigationPanel({ busy = false, docType = 'complaint', goal = '', materials = [], selectedFids = [], confirmedParties = [], draft = null, citations = [], rejectedCitations = [], missing = [], retrieval = null, changes = [], notice = '', onDocTypeChange, onGoalChange, onToggleMaterial, onSelect, onGenerate, onRefine, onCancel, onCitationBack } = {}) {
    const materialRow = material => {
      const picked = selectedFids.includes(material.fid)
      return h('label', { className: 'jd-cr-row', key: material.fid + ':' + material.revision },
        h('input', { type: 'checkbox', checked: picked, disabled: busy,
          onChange: () => typeof onToggleMaterial === 'function' && onToggleMaterial(material) }),
        h('span', null, (material.side === 'opposing' ? '对方' : '我方') + ' · ' + material.name
          + ' · FID ' + material.fid + ' @ r' + material.revision + (material.page ? ' · 第' + material.page + '页' : '')))
    }
    return h('section', { className: 'jd-stage', 'aria-label': '诉讼文书生成' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '诉讼文书生成（起诉/答辩）'),
        h('p', { className: 'jd-muted' }, '选择文书类型、诉讼目标与双方材料后生成草稿；逐处引用回查证据（同名不同 FID 各自定位，跨案材料不能带入）；证明目的不冒成证据内容；缺事实标缺不编诉请。')),
      notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
      h('div', { className: 'jd-cr-row' },
        h('label', null, '文书类型 ',
          h('select', { value: docType, disabled: busy, onChange: event => typeof onDocTypeChange === 'function' && onDocTypeChange(event.target.value) },
            h('option', { value: 'complaint' }, '民事起诉状'),
            h('option', { value: 'answer' }, '民事答辩状'))),
        h('label', null, '诉讼目标 ',
          h('input', { type: 'text', value: goal, disabled: busy, placeholder: '如：追讨本金与逾期利息（待核实处标缺）',
            onChange: event => typeof onGoalChange === 'function' && onGoalChange(event.target.value) }))),
      h('div', { className: 'jd-cr-row' },
        h('strong', null, '我方当事人：'),
        confirmedParties.length
          ? h('span', null, confirmedParties.map(row => row.name + (row.role ? '（' + row.role + '）' : '（角色待核）')).join('、'))
          : h('span', { className: 'jd-error' }, '请明确我方当事人——不从附件猜受托方')),
      h('div', { className: 'jd-actions' },
        h('p', { className: 'jd-muted' }, '双方材料（按 FID/revision 冻结选中范围）：')),
      materials.map(materialRow),
      h('div', { className: 'jd-actions' },
        typeof onSelect === 'function' && h('button', { type: 'button', disabled: busy || !selectedFids.length, onClick: onSelect }, '保存选择（' + selectedFids.length + ' 件材料）'),
        typeof onGenerate === 'function' && h('button', { type: 'button', disabled: busy || !selectedFids.length, onClick: onGenerate }, busy ? '生成中…' : '生成草稿'),
        typeof onCancel === 'function' && busy && h('button', { type: 'button', onClick: onCancel }, '取消生成')),
      draft && h('div', { className: 'jd-actions' },
        typeof onRefine === 'function' && h('button', { type: 'button', disabled: busy, onClick: onRefine }, '按指令精炼'),
        h('p', { className: 'jd-muted' }, '草稿 ' + (draft.draftId || '') + ' · 轮次 ' + (draft.round ?? 0) + ' · 状态 ' + (draft.status || ''))),
      retrieval && h('p', { className: 'jd-muted' }, '检索面：' + (retrieval.mode || 'fts')
        + (retrieval.warning ? '（' + retrieval.warning + '）' : '（FTS 关键词检索；语义索引未就绪时如实显示，不伪称语义）')),
      missing.length > 0 && h('p', { className: 'jd-error', role: 'alert' }, '缺事实（待核，不编案情/诉请）：' + missing.join('、')),
      rejectedCitations.length > 0 && h('p', { className: 'jd-error', role: 'alert' },
        '拒采纳引用（不在选中范围）：' + rejectedCitations.map(row => row.evidence_item_id).join('、')),
      citations.map((row, index) => h('article', { className: 'jd-change', key: (row.evidence_item_id || 'c') + ':' + index },
        h('div', { className: 'jd-change-meta' }, h('strong', null, '引用 [证据#' + (row.evidence_item_id || '') + ']'),
          h('span', null, (row.pages && row.pages.length ? '第 ' + row.pages.join('/') + ' 页' : '页码待核') + ' · ' + (row.verified === true ? '回读命中' : row.verified === false ? '回读未命中（拒采）' : '未回读'))),
        h('p', null, '原文「' + String(row.quote || '').slice(0, 80) + '」'),
        h('p', { className: 'jd-muted' }, '证明目的（律师主张）：' + String(row.purpose || '未填') + ' · 用于：' + String(row.used_in || '')),
        h('div', { className: 'jd-actions' },
          typeof onCitationBack === 'function' && h('button', { type: 'button', disabled: busy || !row.blockId, onClick: () => onCitationBack(row) }, '回读上下文')))),
      changes.length > 0 && h('p', { className: 'jd-muted' }, '原件实时变更：' + changes.map(row => (row.label || row.blockId || '') + (row.decision ? '（' + row.decision + '）' : '（待接受/拒绝）')).join('；')))
  }

  // P02-W05 A0653：专用材料区（确认授权/保全请求/party 与缺件清单、单份/联合授权
  // 选择）。状态/动作在调用方，此处纯渲染；只新增函数。
  function renderSpecializedPanel({ busy = false, kind = 'authorization', mode = 'single', matters = '', preserveAmount = '', clueText = '', clients = [], result = null, notice = '', onKindChange, onModeChange, onMattersChange, onPreserveAmountChange, onClueTextChange, onBuild } = {}) {
    const kindLabels = { authorization: '授权委托材料', preservation: '财产保全材料', supplementary: '补充协议' }
    return h('section', { className: 'jd-stage', 'aria-label': '专用材料成包' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '专用材料一键成包'),
        h('p', { className: 'jd-muted' }, '授权/保全/补充协议三类；律师确认代理权限、当事人、财产线索与请求后调用；缺项标 partial 不整套假成功；授权权限空白阻止外发；不自动决定冻结额或送达；不代签章。')),
      notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
      h('div', { className: 'jd-cr-row' },
        h('label', null, '材料类型 ',
          h('select', { value: kind, disabled: busy, onChange: event => typeof onKindChange === 'function' && onKindChange(event.target.value) },
            Object.entries(kindLabels).map(([value, label]) => h('option', { value, key: value }, label))),
          kind === 'authorization' && h('span', null,
            ' · 授权选择 ',
            h('select', { value: mode, disabled: busy, onChange: event => typeof onModeChange === 'function' && onModeChange(event.target.value) },
              h('option', { value: 'single' }, '单份（逐委托人）'),
              h('option', { value: 'combined' }, '联合（多委托人合并一份）'))))),
      kind === 'authorization' && h('div', { className: 'jd-cr-row' },
        h('label', null, '授权权限（代理事项，空白不外发） ',
          h('input', { type: 'text', value: matters, disabled: busy, placeholder: '如：一般授权/特别授权（列明权限）',
            onChange: event => typeof onMattersChange === 'function' && onMattersChange(event.target.value) }))),
      kind === 'preservation' && h('div', { className: 'jd-cr-row' },
        h('label', null, '保全金额（律师确认，不自动决定冻结额） ',
          h('input', { type: 'text', value: preserveAmount, disabled: busy, placeholder: '如：人民币 100,000 元及利息',
            onChange: event => typeof onPreserveAmountChange === 'function' && onPreserveAmountChange(event.target.value) })),
        h('label', null, '财产线索（逐被申请人） ',
          h('input', { type: 'text', value: clueText, disabled: busy, placeholder: '如：张三：名下房产一处（沪不动产证号…）',
            onChange: event => typeof onClueTextChange === 'function' && onClueTextChange(event.target.value) }))),
      clients.length > 0 && h('p', { className: 'jd-muted' }, '当事人：' + clients.map(row => row.name + (row.type === 'legal' ? '（法人）' : '（自然人）')).join('、')),
      h('div', { className: 'jd-actions' },
        typeof onBuild === 'function' && h('button', { type: 'button', disabled: busy, onClick: onBuild }, busy ? '成包中…' : '生成专用材料包')),
      result && h('div', null,
        h('p', { className: result.status === 'complete' ? 'jd-muted' : 'jd-error', role: 'status' },
          '包 ' + (result.packageId || '') + ' · 类型 ' + (result.kind || '') + ' · 状态 ' + (result.status || '')
          + (result.externalSendBlocked ? ' · 授权权限空白，已阻止外发' : '')),
        result.missing && result.missing.length > 0 && h('p', { className: 'jd-error', role: 'alert' },
          '缺件清单（逐人列明，同名不覆盖）：' + result.missing.join('；')),
        (result.files || []).map(row => h('div', { className: 'jd-cr-row', key: row.filename },
          h('span', null, (row.label || '') + ' · ' + (row.filename || '')
            + (row.documentId ? ' · doc ' + row.documentId + ' @ r' + row.revision : '')
            + (row.status === 'failed' ? ' · 失败：' + (row.error || '') : ''))))))
  }


  // ═══════ P04-W10（A0073/A0083/A0146/A0105/A0089）：立场确认/交付三卡/意见书/六闸/快览 ═══════
  // 全程挂现 docs-writing 侧栏审查区（同 OnlyOffice 主界面，不加第二编辑面）；交付三卡
  // 导出调 P03 交付族服务端点（/deliveries/review/freeze），快览确认走 butler
  // /tasks/derive（doc-insight origin，docx-side 交 /insights/item 核存在且未确认）。
  // 跨插件运输与 apiCases 同样式（DSH-REAL-01 纯运输段）。
  async function apiButler(path, body) {
    const response = await (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)('/v1/dsh/plugin-api/api/juscite-butler/' + path, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))
    const value = JSON.parse(response.body)
    if (!response.ok || value.ok === false) throw new Error(value.message || value.error || '待办操作未完成')
    return value
  }

  // (1) StanceConfirmPanel——审查前一次问全 partyId/role/purpose/type/风险尺度并显示
  // 将锁定的 revision；已有立场（同文书同版本已确认）直接显示不重复问；角色与实际
  // 当事人分开，空/多候选保持待确认（placeholder=待确认，不代选）。
  function renderStanceConfirmPanel({ busy, hasCurrent, current, stance, onStanceChange, onStanceConfirm } = {}) {
    const locked = stance && stance.locked === true
    const fields = [['partyId', '立场当事人'], ['role', '角色'], ['purpose', '审查目的'], ['type', '合同类型'], ['riskScale', '风险尺度']]
    return h('section', { className: 'jd-stage', 'aria-label': '首轮立场确认', 'data-stance-panel': '1' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '首轮立场确认'),
        h('p', { className: 'jd-muted' }, '五项一次问全并锁 revision；已有立场直接采用，再审同版不再追问；角色与实际当事人分开，空/多候选保持待确认。')),
      !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书再确认立场。'),
      hasCurrent && locked && h('div', { 'data-stance-locked': '1' },
        h('p', { className: 'jd-muted', role: 'status' }, '已有立场（不再追问）：'
          + fields.map(([key, label]) => label + '=' + (stance[key] || '（待确认）')).join(' · ')
          + ' · 已锁 r' + stance.revision)),
      hasCurrent && h('div', null,
        h('p', { className: 'jd-muted' }, '将锁定：' + (current.title || '') + ' @ r' + current.revision),
        h('div', { className: 'jd-actions' }, fields.map(([key, label]) =>
          h('label', { key }, label + ' ',
            key === 'riskScale'
              ? h('select', { value: (stance && stance[key]) || '均衡', disabled: busy, 'aria-label': label,
                  onChange: event => onStanceChange(current.id, { [key]: event.target.value }) },
                ['严格', '均衡', '快速'].map(value => h('option', { value, key: value }, value)))
              : h('input', { value: (stance && stance[key]) || '', disabled: busy, placeholder: '待确认（不代选）', 'aria-label': label, style: { width: 140 },
                  onChange: event => onStanceChange(current.id, { [key]: event.target.value }) })))),
        h('div', { className: 'jd-actions' },
          h('button', { type: 'button', disabled: busy, 'data-stance-confirm': '1', onClick: () => onStanceConfirm(current.id) }, '确认立场（锁本版）'))))
  }

  // (2) DeliverySetPanel——三卡（红线/清洁/意见书）+ 同一 sourceRevision/选定 changeIDs；
  // 导出按钮调 P03 交付族 /deliveries/review/freeze（服务端成套导出）；一修改失败三卡
  // 同列该失败；另含 deal-redux 一页立场表入口（POST /review/redux，response 列恒空）。
  function renderDeliverySetPanel({ busy, hasCurrent, current, delivery, selectedCount, onExport, onRedux, redux } = {}) {
    const cards = [['redline', '红线'], ['clean', '清洁'], ['memo', '意见书']]
    const failures = (delivery?.items ?? []).filter(row => row.status === 'rejected' || row.status === 'not-found')
    return h('section', { className: 'jd-stage', 'aria-label': '交付三卡', 'data-delivery-set-panel': '1' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '交付三卡（红线/清洁/意见书）'),
        h('p', { className: 'jd-muted' }, '三套产物出自同一 sourceRevision 与同一选定改动集；既有他人未决修订不被隐式接受（只导已选定条目）；一修改失败三卡同列该失败。')),
      !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书再导出成套交付。'),
      hasCurrent && h('div', null,
        h('p', { className: 'jd-muted', 'data-delivery-basis': '1' }, '同源：' + (current.title || '') + ' @ r' + current.revision
          + ' · 选定改动 ' + (delivery?.items?.length ?? selectedCount) + ' 条'
          + (delivery ? ' · job ' + (delivery.id || '') : '')),
        h('div', { className: 'jd-actions' },
          h('button', { type: 'button', disabled: busy, 'data-delivery-export': '1', onClick: onExport }, busy ? '导出中…' : '导出三套产物'),
          h('button', { type: 'button', disabled: busy, 'data-redux-run': '1', onClick: onRedux }, '运行红线归约（deal-redux）')),
        delivery && h('div', { className: 'jd-actions' }, cards.map(([key, label]) => {
          const file = (delivery.files ?? []).find(row => row.kind === key)
          return h('article', { key, className: 'jd-change', 'data-delivery-card': key, style: { minWidth: 180 } },
            h('strong', null, label),
            h('p', { className: 'jd-muted' }, file ? file.filename + ' · ' + file.size + 'B' : (delivery.sets ?? []).includes(key) ? '未产出（见失败列）' : '未选'),
            failures.length > 0 && h('p', { className: 'jd-error', role: 'alert', 'data-delivery-failed': '1' },
              '失败同列：' + failures.map(row => row.reason || row.detail || row.id).join('；')))
        }))
        ,
        redux && h('div', { 'data-redux-table': '1' },
          h('h3', null, '一页谈判立场表（deal-redux）'),
          h('p', { className: redux.table?.complete ? 'jd-muted' : 'jd-error', role: 'status', 'data-redux-arithmetic': '1' },
            redux.table.arithmetic + (redux.table.complete ? '（全量）' : '（unaccounted≠0 不发全量页）')),
          h('table', { style: { fontSize: 12, borderCollapse: 'collapse', width: '100%' } },
            h('thead', null, h('tr', null, ['position', '改动', '条款', '数', '若接受'].map(label => h('th', { key: label, style: { textAlign: 'left', borderBottom: '1px solid var(--ds-border)' } }, label)),
              h('th', { style: { textAlign: 'left', borderBottom: '1px solid var(--ds-border)' } }, 'response'))),
            h('tbody', null, (redux.table.rows ?? []).map(row => h('tr', { key: row.position },
              h('td', null, row.position + ' ' + row.title),
              h('td', null, row.whatChanges.slice(0, 80)),
              h('td', null, (row.clauseRefs ?? []).join('、')),
              h('td', null, String(row.editCount)),
              h('td', null, row.effectIfAccepted),
              h('td', { 'data-redux-response': '1' }, row.response))))),
          h('p', { className: 'jd-muted' }, '尾注：' + redux.table.tail.cosmeticAndMechanical
            + ' · 批注未复现 ' + redux.table.tail.commentsNotReproduced + ' 条 · ' + redux.table.tail.authorsAndDateRange))))
  }

  // (3) MemoView——渲染 review-delivery memo；长理由完整展示（不 160 截断）；锚点跳回
  // 正文（A0061 稳定条款 bookmark）；无锚 flag 序号不可点（渲染普通序号）。
  function renderMemoView({ busy, hasCurrent, current, memo, onJump } = {}) {
    return h('section', { className: 'jd-stage', 'aria-label': '审查意见书', 'data-memo-view': '1' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '审查意见书（MemoView）'),
        h('p', { className: 'jd-muted' }, '长理由完整展示；锚点跳回正文；无锚 flag 序号不可点；源版本改动后旧 memo 标来源版。')),
      !memo && h('p', { className: 'jd-muted' }, '尚未生成意见书——在交付三卡导出成套产物后在此查看。'),
      memo && h('div', null,
        hasCurrent && memo.meta?.sourceRevision !== undefined && Number(memo.meta.sourceRevision) < Number(current?.revision ?? 0) && h('p', { className: 'jd-error', role: 'status', 'data-memo-stale': '1' }, '来源版提示：本意见书出自 r' + memo.meta.sourceRevision + '，当前文书已到 r' + current.revision + '（旧 memo 标来源版，跳转前请核对条款仍在）'),
        memo.meta?.stale && h('p', { className: 'jd-error', role: 'status', 'data-memo-stale-meta': '1' }, '来源版提示：' + memo.meta.stale),
        memo.memoDocx && h('p', { className: 'jd-muted' }, '意见书 DOCX 已登记：doc ' + memo.memoDocx.documentId + ' @ r' + memo.memoDocx.revision),
        (memo.groups ?? []).length === 0 && h('p', { className: 'jd-muted' }, '本轮无红线修改且无 flags：意见书为空（纯增量）。'),
        (memo.groups ?? []).map(group => h('div', { key: group.key },
          h('h3', null, group.title + ' (' + group.items.length + ')'),
          group.items.map(item => h('div', { key: item.footnote, className: 'jd-change' },
            h('div', { className: 'jd-change-meta' },
              h('span', null, '[' + item.footnote + '] ' + item.clauseName + (item.sectionReference ? '（' + item.sectionReference + '）' : '')),
              item.locate?.anchor
                ? h('button', { type: 'button', 'data-memo-anchor': item.locate.anchor, disabled: busy, onClick: () => onJump(item.locate.anchor, item.locate.text) }, '跳回正文')
                : h('span', { className: 'jd-muted', 'data-memo-noanchor': '1' }, '无锚序号（不可点）')),
            h('p', null, item.takeaway),
            item.reason && item.reason !== item.takeaway && h('p', { className: 'jd-muted', 'data-memo-reason': '1' }, '理由：' + item.reason),
            item.risk && h('p', { className: 'jd-muted' }, '风险：' + item.risk),
            item.suggestion && h('p', { className: 'jd-muted' }, '建议：' + item.suggestion),
            h('p', { className: 'jd-muted' }, '人工决定：' + (item.decision === 'accepted' ? '接受' : item.decision === 'rejected' ? '否决' : '待决') + (item.verification ? ' · 来源核验：' + item.verification : '')))))),
        h('details', null, h('summary', null, '意见书全文（Markdown）'),
          h('pre', { style: { whiteSpace: 'pre-wrap', fontSize: 12 } }, memo.memo ?? ''))))
  }

  // (4) VerifyReportView——六闸逐项显示真实范围/缺件/失败；按源定位回当前文书
  //（报告头显示产物与源 docID@revision 对应）。
  function renderVerifyReportView({ busy, hasCurrent, report, onRun } = {}) {
    const statusLabel = { pass: '通过', fail: '未通过', blocked: '阻断', 'not-applicable': '不适用' }
    return h('section', { className: 'jd-stage', 'aria-label': '交付前核查', 'data-verify-panel': '1' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '交付前核查（六闸）'),
        h('p', { className: 'jd-muted' }, '引用绑定/数字绑定/渲染就绪/红线定位/保密外发/占位符清查；报告逐项列已核范围与缺件；匹配成功不自动宣称法律有效。')),
      !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书再跑核查。'),
      hasCurrent && h('div', null,
        h('div', { className: 'jd-actions' },
          h('button', { type: 'button', disabled: busy, 'data-verify-run': '1', onClick: onRun }, busy ? '核查中…' : '运行六闸核查')),
        report && h('div', { 'data-verify-report': '1' },
          h('p', { className: report.status === 'PASS' ? 'jd-muted' : 'jd-error', role: 'status', 'data-verify-status': report.status },
            '总状态 ' + report.status + ' · 产物 ' + (report.deliverable?.documentId ?? '') + ' @ r' + (report.deliverable?.revision ?? '')
            + ' · 源 ' + (report.source?.documentId ?? '') + ' @ r' + (report.source?.revision ?? '')),
          Object.values(report.gates ?? {}).map(gate => h('div', { key: gate.id, className: 'jd-change', 'data-verify-gate': gate.id },
            h('div', { className: 'jd-change-meta' },
              h('strong', null, gate.id),
              h('span', { className: gate.status === 'pass' ? 'jd-decision-accepted' : gate.status === 'fail' || gate.status === 'blocked' ? 'jd-decision-rejected' : 'jd-decision-pending' },
                statusLabel[gate.status] ?? gate.status)),
            h('p', { className: 'jd-muted' }, gate.summary),
            (gate.findings ?? []).map((row, index) => h('p', { key: index, className: 'jd-error' }, '- ' + (row.detail ?? row.description))))))))
  }

  // (5) InsightPanel——显示 15k/2–5 范围与高中低风险；high/medium 提供「确认为待办」
  // 按钮（调 butler 现任务创建，带 doc-insight origin）；low 不出按钮；重复打开不重复
  // 堆登记（同轮同风险关联更新；已确认行不再出按钮）。
  function renderInsightPanel({ busy, hasCurrent, insights, onGenerate, onConfirmTask } = {}) {
    const items = insights?.items ?? []
    const levelLabel = { high: '高', medium: '中', low: '低' }
    return h('section', { className: 'jd-stage', 'aria-label': '文档快览', 'data-insight-panel': '1' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '文档快览（注意项）'),
        h('p', { className: 'jd-muted' }, '全文上限 15000 字符、注意项 2–5 条，超限显式标截取范围；快览不是全文审查（全文审查走合同审查流水线）。')),
      !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书再生成快览。'),
      hasCurrent && h('div', null,
        h('div', { className: 'jd-actions' },
          h('button', { type: 'button', disabled: busy, 'data-insight-generate': '1', onClick: onGenerate }, busy ? '快览生成中…' : '生成本版快览')),
        insights?.quickSight?.truncated && h('p', { className: 'jd-error', role: 'status', 'data-quick-sight-range': '1' },
          'quick-sight 截取范围：' + insights.quickSight.range + '（共 ' + insights.quickSight.totalChars + ' 字符），范围之外未读'),
        insights?.note && h('p', { className: 'jd-notice', role: 'status', 'data-insight-note': '1' }, insights.note),
        items.map(row => h('div', { key: row.id, className: 'jd-change', 'data-insight-level': row.level, 'data-insight-id': row.id },
          h('div', { className: 'jd-change-meta' },
            h('span', null, (levelLabel[row.level] ?? row.level) + ' · ' + row.category + (row.location ? ' · ' + row.location : '')),
            row.analyzed !== 'yes' && h('span', { className: 'jd-error' }, '未分析'),
            row.confirmed
              ? h('span', { className: 'jd-muted', 'data-insight-confirmed': '1' }, '已确认为待办' + (row.linkedTaskId ? '（task ' + row.linkedTaskId + '）' : ''))
              : (row.level === 'high' || row.level === 'medium') && row.analyzed === 'yes'
                ? h('button', { type: 'button', disabled: busy, 'data-insight-confirm': '1', onClick: () => onConfirmTask(row) }, '确认为待办')
                : null),
          h('p', null, row.summary)))))
  }

  // ── P06-W01（A0836/A0839/A0843）：多文档矩阵抽取作业面 ──
  // 显示真实主/备用模型名与结果来源（text_json 或 real_turn）；native_schema 且
  // 本地校验通过才可标 strict，json_text 一律不标 strict；skipped/失败/无正文不
  // 显示为 0 项成功；覆盖/refs/未核法同页可见。按钮调 /api/juscite-docs/matrix/*。
  function matrixStepStrict(step) {
    const result = (step && step.result) || {}
    return Boolean(step && step.status === 'completed' && result.validation === 'json_validate'
      && result.structuredOutput && result.structuredOutput.transport === 'native_schema')
  }
  // P13-W153（A1174）：只按明确结构码认截断（length/max_tokens/incomplete.max_output_tokens），
  // 截断标「截断」且不原样重发；stopReason/rawStopReason 与运输瞬时重试次数可见。
  function matrixIsTruncatedRaw(raw) {
    const code = String(raw || '').trim().toLowerCase()
    return code === 'length' || code === 'max_tokens' || code === 'max_output_tokens' || code === 'max_output_token'
      || code === 'incomplete.length' || code === 'incomplete.max_output_tokens' || code === 'max_tokens_exceeded'
  }
  function matrixStopSummary(record, fallbackResult) {
    const result = fallbackResult || {}
    const stopReason = (record && (record.stop_reason || record.stopReason)) || result.stopReason || ''
    const rawStopReason = (record && (record.raw_stop_reason || record.rawStopReason)) || result.rawStopReason || ''
    const retries = Number((record && (record.transport_retries ?? record.transportRetries)) ?? result.transportRetries ?? 0) || 0
    const truncated = Boolean((record && (record.truncated === true || record.status === 'truncated')) || result.truncated === true || matrixIsTruncatedRaw(rawStopReason))
    const model = (record && (record.model_id || record.modelId || record.model)) || result.model_id || ''
    return { stopReason, rawStopReason, retries, truncated, model }
  }
  function renderAttempt(attempt) {
    const usage = (attempt && attempt.usage) || {}
    const usageText = Object.keys(usage).length ? JSON.stringify(usage) : '{}'
    const transport = (attempt && attempt.transport) || ''
    const stop = matrixStopSummary(attempt, null)
    return h('div', { className: 'jd-change', key: (attempt && attempt.step_id || '') + ':' + (attempt && attempt.attempt_no), 'data-matrix-attempt': attempt && attempt.attempt_no, 'data-attempt-model': attempt && attempt.model_id || '', 'data-attempt-transport': transport, 'data-attempt-status': attempt && attempt.status || '', 'data-attempt-stop-reason': stop.stopReason, 'data-attempt-raw-stop-reason': stop.rawStopReason, 'data-attempt-retries': String(stop.retries), ...(stop.truncated ? { 'data-attempt-truncated': '1' } : {}) },
      h('div', { className: 'jd-change-meta' },
        h('strong', null, '#' + (attempt && attempt.attempt_no) + ' ' + (attempt && attempt.model_id || '')),
        h('span', null, (attempt && attempt.kind || 'llm') + ' · ' + transport + ' · ' + (attempt && attempt.status || ''))),
      h('p', { className: 'jd-muted', 'data-attempt-stop': '1' }, '实际模型 ' + (stop.model || '未记') + ' · stopReason ' + (stop.stopReason || '未记') + ' · rawStopReason ' + (stop.rawStopReason || '未记')
        + (stop.truncated ? ' · 截断（不原样重发）' : '') + ' · 运输瞬时重试 ' + stop.retries + ' 次'),
      h('p', { className: 'jd-muted' }, 'usage ' + usageText
        + (attempt && attempt.error_code ? ' · error_code ' + attempt.error_code : '')
        + (attempt && attempt.thread_id ? ' · thread ' + attempt.thread_id : '')
        + (attempt && attempt.turn_id ? ' · turn ' + attempt.turn_id : '')))
  }
  function renderRunSteps(run) {
    const steps = (run && run.steps) || []
    if (!steps.length) return h('p', { className: 'jd-muted' }, '尚无需执行的步骤（steps）记录。')
    return h('div', { 'data-matrix-steps': '1' }, steps.map(step => {
      const result = (step && step.result) || {}
      const structured = result.structuredOutput || null
      const strict = matrixStepStrict(step)
      const items = result.items || []
      const count = items.reduce((total, row) => total + ((row.extractedItems && row.extractedItems.length) || 0), 0)
      const structuredTransport = structured && structured.transport ? structured.transport : 'json_text'
      const resultSource = step.lane || (step.data_type === 'image' ? 'real_turn' : 'text_json')
      const skippedReason = result.reason || step.error_code || ''
      const stop = matrixStopSummary(step, result)
      const attempts = step.attempts || []
      const lastModel = stop.model || (attempts.length ? attempts[attempts.length - 1].model_id : '') || ''
      const totalRetries = stop.retries || attempts.reduce((total, row) => total + (Number(row.transport_retries ?? row.transportRetries ?? 0) || 0), 0)
      return h('div', { className: 'jd-change', key: step.id, 'data-matrix-step': step.id, 'data-step-status': step.status, 'data-step-stage': step.stage || '', 'data-step-aspect': step.aspect_id || '', 'data-step-source': resultSource, 'data-step-model': lastModel, 'data-step-stop-reason': stop.stopReason, 'data-step-raw-stop-reason': stop.rawStopReason, 'data-step-retries': String(totalRetries), ...(stop.truncated ? { 'data-step-truncated': '1' } : {}) },
        h('div', { className: 'jd-change-meta' },
          h('strong', null, (step.stage || '') + (step.aspect_id ? ' · 主题 ' + step.aspect_id : '') + ' · 组 ' + step.group_no + ' 片 ' + step.chunk_no + ' · 源 ' + step.source_id + '@r' + step.source_revision),
          h('span', null, step.status + (step.error_code ? ' · ' + step.error_code : ''))),
        h('p', { className: 'jd-muted', 'data-step-stop': '1' }, '实际模型 ' + (lastModel || '未记') + ' · stopReason ' + (stop.stopReason || '未记') + ' · rawStopReason ' + (stop.rawStopReason || '未记')
          + (stop.truncated ? ' · 截断（不原样重发）' : '') + ' · 运输瞬时重试 ' + totalRetries + ' 次'),
        h('p', { className: 'jd-muted' },
          '结果来源 ' + resultSource + ' · ' + (structuredTransport === 'native_schema' ? 'provider-strict' : 'validated-json')
          + (strict ? ' · strict' : ' · 非 strict')
          + (step.status === 'completed' ? ' · 已处理 ' + count + ' 项' + (items.length ? '（' + items.length + ' 格）' : '') : '')
          + (stop.truncated ? ' · 截断（不原样重发）' : '')
          + (step.status === 'skipped' ? ' · 已跳过（' + (skippedReason || '原因未记') + '），不记为 0 项成功' : '')),
        strict && h('span', { 'data-matrix-strict': '1' }, 'strict'),
        structured && h('p', { className: 'jd-muted', 'data-structured-transport': structuredTransport }, 'structuredOutput: requested=' + (structured.requested || '') + ' · transport=' + structuredTransport + ' · validationOwner=' + (structured.validationOwner || '') + (structured.fallbackReason ? ' · fallback=' + structured.fallbackReason : '')),
        ['skipped', 'failed', 'cancelled', 'interrupted'].includes(step.status) && h('p', { className: 'jd-error' }, '未完成：' + (skippedReason || step.status) + (skippedReason === 'aspect_failed' ? '（依赖主题未成功）' : '')),
        attempts.map(renderAttempt))
    }))
  }
  function MatrixPage({ api, current } = {}) {
    const [runs, setRuns] = useState([])
    const [selected, setSelected] = useState(null)
    const [runId, setRunId] = useState('')
    const [configText, setConfigText] = useState('')
    const [prefMatrix, setPrefMatrix] = useState('')
    const [prefReport, setPrefReport] = useState('')
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [busy, setBusy] = useState(false)
    const refresh = async (targetId) => {
      const listed = await api('matrix/runs')
      setRuns(listed.runs || [])
      const id = targetId || runId || (listed.runs && listed.runs[0] && listed.runs[0].id) || ''
      if (id) {
        const detail = await api('matrix/runs/item?id=' + encodeURIComponent(id))
        setSelected(detail.run || null)
        setRunId(id)
      }
    }
    useEffect(() => { refresh().catch(failure => setError(failure.message || String(failure))) }, [])
    useEffect(() => {
      api('ai/preferences').then(result => {
        const prefs = (result && result.preferences) || {}
        setPrefMatrix(prefs['review.matrix'] || '')
        setPrefReport(prefs['review.report'] || '')
      }).catch(() => {})
    }, [])
    const savePreference = task => act(async () => {
      const model = String(task === 'review.matrix' ? prefMatrix : prefReport || '').trim()
      if (!model) throw new Error('请填写模型 ID（只存模型引用，不存密钥）')
      const result = await api('ai/preferences', { task, model })
      const prefs = (result && result.preferences) || {}
      setPrefMatrix(prefs['review.matrix'] || '')
      setPrefReport(prefs['review.report'] || '')
      return '已保存任务偏好 ' + task + ' = ' + (result.model || model)
    })
    useEffect(() => {
      if (!selected || !['running', 'queued'].includes(selected.status)) return undefined
      const timer = setInterval(() => { refresh(selected.id).catch(() => {}) }, 1200)
      return () => clearInterval(timer)
    }, [selected && selected.id, selected && selected.status])
    const act = fn => {
      setBusy(true); setError(''); setNotice('')
      Promise.resolve().then(fn).catch(failure => setError(failure.message || String(failure))).finally(() => setBusy(false))
    }
    const create = () => act(async () => {
      let parsed
      try { parsed = JSON.parse(configText) } catch { throw new Error('配置 JSON 不合法') }
      const result = await api('matrix/runs', parsed)
      setSelected((result && result.run) || null)
      setRunId((result && result.run && result.run.id) || '')
      await refresh(result && result.run && result.run.id)
      return '已创建并启动作业：' + ((result && result.run && result.run.id) || '')
    })
    const cancel = () => act(async () => {
      if (!selected) throw new Error('先选择作业')
      const result = await api('matrix/runs/cancel', { runId: selected.id })
      setSelected((result && result.run) || selected)
      return result && result.cancelled ? '已停止当前作业（已答 attempt 保留）' : '作业不在运行中'
    })
    const retry = () => act(async () => {
      if (!selected) throw new Error('先选择作业')
      const result = await api('matrix/steps/retry', { runId: selected.id })
      setSelected((result && result.run) || selected)
      return '已重试 ' + (((result && result.retried) || []).length) + ' 个失败/中断步骤（成功步骤不重跑）'
    })
    const chain = (selected && selected.modelChain) || []
    const sources = (selected && selected.result && selected.result.sources) || []
    const sourceStates = (selected && selected.sources) || []
    const selection = (selected && selected.modelSelection) || null
    return h('section', { className: 'jd-stage', 'data-matrix-page': '1', 'aria-label': '多文档矩阵审查' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '多文档矩阵审查（ContextGem 抽取编排）'),
        h('p', { className: 'jd-muted' }, '主题→主题概念→文档概念分片抽取；文本走共享文本完成口（text_json），图像/真实工具走真实 Pi 回合（real_turn）；主模型失败按固定回退链换备用；成功步骤重启不重跑；结果仅为候选，法律依据未核验（未核法）。')),
      h('div', { className: 'jd-actions' },
        h('button', { type: 'button', disabled: busy, 'data-matrix-refresh': true, onClick: () => act(() => refresh()) }, '刷新矩阵作业'),
        h('button', { type: 'button', disabled: busy || !selected || !['running', 'queued'].includes(selected.status), 'data-matrix-cancel': true, onClick: cancel }, '停止当前作业'),
        h('button', { type: 'button', disabled: busy || !selected, 'data-matrix-retry': true, onClick: retry }, '只重试失败段')),
      // P13-W153（G021）：任务级模型偏好（review.matrix / review.report 两键；只存模型 ID 不存密钥）。
      h('div', { 'data-matrix-task-preferences': '1' },
        h('p', { className: 'jd-muted' }, '任务级模型偏好（只保存模型 ID 引用，不保存密钥；显式入参优先，其次任务偏好，末全局选择；已移除模型具名 model_removed）'),
        h('div', { className: 'jd-actions' },
          h('label', null, '矩阵 review.matrix ', h('input', { type: 'text', value: prefMatrix, 'data-pref-task': 'review.matrix', 'aria-label': '矩阵任务模型偏好', onChange: event => setPrefMatrix(event.target.value) })),
          h('label', null, '审查报告 review.report ', h('input', { type: 'text', value: prefReport, 'data-pref-task': 'review.report', 'aria-label': '报告任务模型偏好', onChange: event => setPrefReport(event.target.value) })),
          h('button', { type: 'button', disabled: busy, 'data-matrix-pref-save': 'review.matrix', onClick: () => savePreference('review.matrix') }, '保存矩阵模型偏好'),
          h('button', { type: 'button', disabled: busy, 'data-matrix-pref-save': 'review.report', onClick: () => savePreference('review.report') }, '保存报告模型偏好')),
        h('p', { className: 'jd-muted', 'data-matrix-preferences-current': '1' }, '当前持久偏好：review.matrix=' + (prefMatrix || '未设置') + ' · review.report=' + (prefReport || '未设置'))),
      h('textarea', { rows: 4, value: configText, 'data-matrix-config': true, 'aria-label': '矩阵作业配置 JSON', placeholder: '{"config":{"modelChain":[...],"aspects":[...],"concepts":[...]},"sources":[...]}', style: { width: '100%', font: 'inherit' }, onChange: event => setConfigText(event.target.value) }),
      h('div', { className: 'jd-actions' },
        h('button', { type: 'button', disabled: busy || !configText.trim(), 'data-matrix-create': true, onClick: create }, '创建并启动矩阵作业')),
      error && h('p', { className: 'jd-error', role: 'alert', 'data-matrix-page-error': true }, error),
      notice && h('p', { className: 'jd-notice', role: 'status' }, notice),
      runs.length > 0 && h('div', { 'data-matrix-runs': true }, runs.map(run => h('button', { key: run.id, type: 'button', disabled: busy, 'data-matrix-run-pick': run.id, onClick: () => act(() => refresh(run.id)) },
        run.id + ' · ' + run.status + ' · ' + (run.workflowId || '') + ' · ' + run.createdAt))),
      selected && h('div', { 'data-matrix-selected': selected.id },
        h('p', { className: 'jd-muted', 'data-matrix-run-status': selected.status }, '作业 ' + selected.id + ' · 状态 ' + selected.status + ' · 覆盖 ' + JSON.stringify(selected.coverage || {}) + ' · 法律状态 ' + (selected.legal_status || 'UNVERIFIED') + '（未核法）'),
        h('p', { className: 'jd-muted', 'data-matrix-chain': true }, '真实模型链：' + (chain.map(spec => spec.modelId + (spec.isFallback ? '(备用)' : '(主)') + (spec.role ? '[' + spec.role + ']' : '')).join(' → ') || '未配置')),
        h('p', { className: 'jd-muted', 'data-matrix-job-model': '1' }, '实际作业模型：' + (selected.confirmedModel || (chain[0] && chain[0].modelId) || '未配置')
          + (selection ? ' · 来源 ' + selection.source + ' · 任务 ' + selection.task : '')
          + (selection && selection.skipped && selection.skipped.length ? ' · 已跳过备用：' + selection.skipped.map(row => row.modelId + '(' + row.code + ')').join(', ') : '')),
        h('p', { className: 'jd-muted', 'data-matrix-legal': true }, '法律依据未核验（未核法）：' + ((selected.result && selected.result.disclaimer) || '结果仅为候选，不构成法律意见。')),
        // P13-W153（U0270）：上传三态分别显示（原件保存/可开 PDF 预览/解析覆盖含失败行）。
        sourceStates.length > 0 && h('div', { 'data-matrix-source-states': '1' }, sourceStates.map(source => {
          const coverage = source.parsedCoverage || { totalRows: 0, parsedRows: 0, failedRows: 0, rows: [] }
          const failedRows = (coverage.rows || []).filter(row => !row.parsed)
          return h('div', { key: 'state-' + source.sourceId + '@' + source.sourceRevision, className: 'jd-change', 'data-matrix-source-state': source.sourceId, 'data-source-original-saved': source.originalSaved ? '1' : '0', 'data-source-preview-ready': source.previewReady ? '1' : '0', 'data-source-failed-rows': String(coverage.failedRows || 0) },
            h('div', { className: 'jd-change-meta' },
              h('strong', null, '源 ' + source.sourceId + '@r' + source.sourceRevision + (source.fileName ? ' · ' + source.fileName : '')),
              h('span', null, '原件 ' + (source.originalSaved ? '已保存' : '未保存') + ' · 预览 ' + (source.previewReady ? '可打开' : '未就绪') + ' · 解析覆盖 ' + (coverage.parsedRows || 0) + '/' + (coverage.totalRows || 0) + ((coverage.failedRows || 0) > 0 ? '（失败行 ' + coverage.failedRows + '，不冒 0 项成功）' : ''))),
            source.parseError && h('p', { className: 'jd-muted', 'data-source-gap': source.parseError }, '具体缺口：' + source.parseError),
            failedRows.length > 0 && h('div', { 'data-matrix-failed-rows': '1' }, failedRows.map(row => h('p', { key: 'failed-' + row.row, className: 'jd-error', 'data-matrix-failed-row': row.sourceId, 'data-failed-status': row.status, 'data-failed-error': row.error || '' },
              '失败行 #' + row.row + ' · ' + (row.fileName || row.sourceId) + ' · ' + row.status + ' · 缺口 ' + (row.error || '未明') + ' · 不当 0 项成功'))),
            source.originalDownloadUrl && h('a', { href: API + String(source.originalDownloadUrl).replace(/^\//, ''), 'data-matrix-original-download': source.sourceId, download: source.fileName || 'original' }, '下载原件'))
        })),
        h('div', { 'data-matrix-coverage': true }, sources.map(source => h('div', { key: source.sourceId, className: 'jd-muted', 'data-matrix-source': source.sourceId },
          '源 ' + source.sourceId + '@r' + source.sourceRevision + '：'
          + (source.aspects || []).map(aspect => aspect.id + '=' + aspect.status + (aspect.status === 'completed' ? '(' + aspect.extractedItems.length + '项)' : (aspect.error_code ? '(' + aspect.error_code + ')' : ''))).join(' · ') + ' ｜ '
          + (source.aspectConcepts || []).map(concept => concept.id + '=' + concept.status + (concept.status === 'completed' ? (concept.zeroItems ? '(已处理0项)' : '(' + concept.extractedItems.length + '项)') : (concept.reason ? '(' + concept.reason + ')' : ''))).join(' · ') + ' ｜ '
          + (source.documentConcepts || []).map(concept => concept.id + '=' + concept.status + (concept.status === 'completed' ? (concept.zeroItems ? '(已处理0项)' : '(' + concept.extractedItems.length + '项)') : (concept.reason ? '(' + concept.reason + ')' : ''))).join(' · ')))),
        renderRunSteps(selected)))
  }

  // ── P06-W02（A0084/A0174/A0650/G008/G009）：审查矩阵基座面 ──
  // 列驱动矩阵：选文书/文件夹 + 选或导入随包列组 → 建审查矩阵；动态列表格先渲染
  // 纯文本（W51 到位后由 matrix-cell.tsx 替换格渲染）；列编辑器增删/排序/prompt
  // 编辑走 update 路由并显示服务端校验字段错误（不另造验证框架）。
  const MATRIX_COLUMN_FORMATS = ['text', 'date', 'monetary_amount', 'percentage', 'bulleted_list', 'yes_no', 'tag', 'number', 'currency']
  const MATRIX_COLUMN_ASSETS = [
    { id: 'nda-tabular-review', label: 'NDA 审查列组（9 列 · mike-workflows）' },
    { id: 'commercial-agreement-tabular-review', label: '商业合同审查列组（18 列 · tabular-schemas）' },
    { id: 'diligence/ma-diligence', label: 'M&A 尽调标准列组（21 列 · diligence-schema）' },
    { id: 'diligence/ma-diligence-quick', label: 'M&A 尽调快速列组（6 列 · diligence-schema）' },
  ]
  function renderMatrixTable({ columns = [], rows = [], cells = [], selectedRows = [], onToggleRow, onLoadMore, visibleRows = 20, onRegenerateCell, locatedCell, onCitationClick } = {}) {
    const lookup = new Map()
    for (const cell of cells || []) lookup.set((cell.rowId || '') + '::' + (cell.columnId || ''), cell)
    const shown = rows.slice(0, Math.max(1, visibleRows))
    const onScroll = event => {
      const target = event.currentTarget
      if (onLoadMore && rows.length > shown.length && target.scrollTop + target.clientHeight >= target.scrollHeight - 24) onLoadMore()
    }
    const headerCells = [
      h('th', { key: '__select', style: { minWidth: 64 } }, '选'),
      h('th', { key: '__row', style: { minWidth: 150 } }, '行 / 来源'),
      ...columns.map(column => h('th', { key: column.id, 'data-column-id': column.id, style: { minWidth: 140, maxWidth: 320 } },
        column.name + '（' + column.format + '）')),
    ]
    const bodyRows = shown.map(row => {
      const rowSelect = h('td', { key: '__select' }, h('input', { type: 'checkbox', 'data-matrix-row-select': row.id, checked: selectedRows.includes(row.id), 'aria-label': '选择行 ' + row.label, onChange: () => onToggleRow && onToggleRow(row.id) }))
      const rowMeta = h('td', { key: '__row' },
        h('div', null, row.label),
        h('div', { className: 'jd-muted' }, (row.rowType === 'folder' ? '文件夹' + (row.folderId ? '：' + row.folderId : '') : '文书') + ' · 源 ' + ((row.sourceIds || []).join(', ') || '—')))
      const rowCells = columns.map(column => {
        const cell = lookup.get(row.id + '::' + column.id)
        const located = Boolean(locatedCell && locatedCell.rowId === row.id && locatedCell.columnId === column.id)
        return h('td', { key: row.id + ':' + column.id, className: (cell && cell.stale ? 'jd-matrix-cell-stale' : '') + (located ? ' jd-matrix-cell-located' : ''),
          'data-matrix-cell': cell ? cell.id : '', 'data-cell-row': row.id, 'data-cell-column': column.id,
          'data-cell-status': cell ? cell.status : 'missing', 'data-cell-generation': cell ? cell.generation : '',
          ...(located ? { 'data-located-cell': '1' } : {}) },
          cell ? renderCellByDto(cell, { column, onCitationClick }) : '（缺格）',
          cell && cell.generation > 0 ? h('small', { className: 'jd-muted' }, ' · gen ' + cell.generation) : null,
          cell && cell.stale ? h('small', { className: 'jd-error', 'data-cell-stale': '1' }, ' · 待复核(stale)') : null,
          cell && onRegenerateCell ? h('button', { type: 'button', className: 'jd-matrix-cell-regen', 'data-matrix-cell-regenerate': cell.id,
            onClick: event => { if (event && event.stopPropagation) event.stopPropagation(); onRegenerateCell(cell) } }, '重生成') : null)
      })
      return h('tr', { key: row.id, 'data-row-id': row.id, 'data-row-type': row.rowType || 'document' }, rowSelect, rowMeta, ...rowCells)
    })
    return h('div', { className: 'jd-matrix-table-wrap', 'data-matrix-table': '1', onScroll },
      h('table', { className: 'jd-matrix-table' }, h('thead', null, h('tr', null, ...headerCells)), h('tbody', null, ...bodyRows)),
      rows.length > shown.length && h('button', { type: 'button', 'data-matrix-load-more': '1', onClick: () => onLoadMore && onLoadMore() }, '滚动加载更多（已显示 ' + shown.length + ' / ' + rows.length + ' 行）'))
  }
  // P06-W51（A0048）：格 DTO → MatrixCell 组件（四色/pill/引文/折叠/generating/error）。
  function renderCellByDto(cell, { column, onExpand, onCitationClick } = {}) {
    if (!cell) return h(MatrixCell, { cell: { status: 'pending', content: '' }, column, onExpand, onCitationClick })
    return h(MatrixCell, { cell, column, onExpand, onCitationClick })
  }
  // P06-W51（A0052）：导出 XLSX 按钮。
  function renderExportButton({ onExport, busy = false, disabled = false } = {}) {
    return h('button', { type: 'button', 'data-matrix-export': '1', 'aria-label': '导出矩阵 XLSX', disabled: busy || disabled, onClick: () => onExport && onExport() }, '导出 XLSX')
  }
  // ── P06-W03（A0046/A0049/A0125/A0126）：矩阵表生成控件 / 500ms 轮询 / 表上聊天侧栏 ──
  // (1) 工具栏生成/停止/清所选格按钮；按格增量刷新复用 W51 MatrixCell 的 generating/error 态。
  function renderGenerateControls({ reviewId = '', busy = false, generation = null, selectedRows = [], rowCount = 0, onGenerate, onStop, onClear } = {}) {
    const status = generation && generation.status ? generation.status : 'idle'
    const running = status === 'running'
    const lastRun = generation && generation.lastRun ? generation.lastRun : null
    return h('div', { className: 'jd-actions', 'data-matrix-generate-controls': '1', 'data-generation-status': status },
      h('button', { type: 'button', disabled: busy || running || !reviewId, 'data-matrix-generate': '1', 'aria-label': '全表生成', onClick: () => onGenerate && onGenerate() }, running ? '生成中…' : '全表生成'),
      h('button', { type: 'button', disabled: busy || !running, 'data-matrix-generate-stop': '1', 'aria-label': '停止生成', onClick: () => onStop && onStop() }, '停止生成'),
      h('button', { type: 'button', disabled: busy || !reviewId || selectedRows.length === 0, 'data-matrix-clear-cells': '1', 'aria-label': '清所选行格', onClick: () => onClear && onClear() }, '清所选行格（' + selectedRows.length + ' 行）'),
      h('span', { className: 'jd-muted', 'data-generation-status-label': '1' },
        '生成状态：' + status + (generation && generation.generationId ? ' · ' + String(generation.generationId).slice(0, 16) : '') +
        (lastRun ? ' · 最近 run ' + (lastRun.status || '') + (lastRun.errorCode ? '（' + lastRun.errorCode + '）' : '') : '') +
        (rowCount ? ' · ' + rowCount + ' 行' : '')))
  }
  // 500ms 轮询读面（/matrix/reviews/item）：只回传发生变化的格（按 id+状态+generation+内容+错误+更新时间
  // 签名比对），不整表重绘；generation 非 running 即停止。返回 { stop, done, get polls }。
  function pollMatrixStatus({ api, reviewId, intervalMs = 500, onUpdate, onError, signal, maxPolls = 0 } = {}) {
    let stopped = false
    let timer = null
    let polls = 0
    let resolveDone = null
    const done = new Promise(resolve => { resolveDone = resolve })
    const previous = new Map()
    const finish = () => {
      if (!stopped) stopped = true
      if (timer) { clearTimeout(timer); timer = null }
      if (resolveDone) { const resolve = resolveDone; resolveDone = null; resolve() }
    }
    const diffCells = detail => {
      const changed = []
      for (const cell of (detail && detail.cells) || []) {
        const signature = [cell.status, cell.generation, cell.content, cell.error || '', cell.updatedAt || ''].join('\u0001')
        if (previous.get(cell.id) !== signature) {
          changed.push(cell)
          previous.set(cell.id, signature)
        }
      }
      return changed
    }
    const tick = async () => {
      if (stopped || (signal && signal.aborted)) { finish(); return }
      polls += 1
      try {
        const detail = await api('matrix/reviews/item?id=' + encodeURIComponent(reviewId))
        if (stopped) return
        const changedCells = diffCells(detail)
        const generation = (detail && detail.generation) || {}
        if (onUpdate) onUpdate({ detail, changedCells, generation })
        if (generation.status !== 'running' || (maxPolls > 0 && polls >= maxPolls)) { finish(); return }
      } catch (failure) {
        if (onError) onError(failure)
        if (maxPolls > 0 && polls >= maxPolls) { finish(); return }
      }
      if (!stopped) timer = setTimeout(tick, intervalMs)
    }
    if (!reviewId || typeof api !== 'function') { finish(); return { stop: finish, done, get polls() { return polls } } }
    tick()
    return { stop: finish, done, get polls() { return polls } }
  }
  // 消息内容里的 [N] 引用与 [COL:x ROW:y] 引用可点击定位到格；来源已变（stale）显式标注不改旧引文。
  function renderChatMessageContent(content, { citations = [], onLocateCell } = {}) {
    const byRef = new Map((citations || []).map(citation => [Number(citation.ref), citation]))
    const text = String(content || '')
    const nodes = []
    const pattern = /\[(\d+)\]|\[COL\s*:\s*(\d+)\s*ROW\s*:\s*(\d+)\]/g
    let last = 0
    let match
    let index = 0
    while ((match = pattern.exec(text)) !== null) {
      if (match.index > last) nodes.push(text.slice(last, match.index))
      if (match[1] !== undefined) {
        const ref = Number(match[1])
        const citation = byRef.get(ref)
        const rowIndex = citation ? citation.row_index : null
        const colIndex = citation ? citation.col_index : null
        const stale = Boolean(citation && citation.stale)
        nodes.push(h('button', {
          key: 'cite-' + index + '-' + ref, type: 'button', className: 'jd-chat-ref' + (stale ? ' jd-chat-ref-stale' : ''),
          'data-chat-citation': ref, 'data-citation-row': rowIndex === null ? '' : rowIndex,
          'data-citation-col': colIndex === null ? '' : colIndex,
          ...(stale ? { 'data-citation-stale': '1', 'data-stale-reason': citation.stale_reason || 'cell_changed' } : {}),
          title: citation ? ('定位 ROW ' + rowIndex + ' / COL ' + colIndex + (stale ? '（来源已变）' : '')) : '未记录的引用',
          onClick: () => citation && citation.row_index !== null && citation.col_index !== null && onLocateCell && onLocateCell({ rowIndex: citation.row_index, colIndex: citation.col_index, stale }),
        }, '[' + ref + ']' + (stale ? '（来源已变）' : '')))
      } else {
        const colIndex = Number(match[2])
        const rowIndex = Number(match[3])
        nodes.push(h('button', {
          key: 'colrow-' + index, type: 'button', className: 'jd-chat-ref',
          'data-chat-col-row': colIndex + ':' + rowIndex, 'data-citation-row': rowIndex, 'data-citation-col': colIndex,
          title: '定位 ROW ' + rowIndex + ' / COL ' + colIndex,
          onClick: () => onLocateCell && onLocateCell({ rowIndex, colIndex }),
        }, '[COL:' + colIndex + ' ROW:' + rowIndex + ']'))
      }
      last = match.index + match[0].length
      index += 1
    }
    if (last < text.length) nodes.push(text.slice(last))
    return nodes
  }
  // 表上聊天侧栏：会话列表（review↔Pi thread 关联）、消息流（读现 Pi thread）、
  // 行/列多选 + 提问；COL/ROW 引用与 [N] 引用可点击定位到格。
  function renderChatPanel({ reviewId = '', revision = 0, chats = [], activeThreadId = '', messages = [], question = '', busy = false, error = '', rows = [], columns = [], rowIndices = [], colIndices = [], onQuestionChange, onAsk, onSelectChat, onToggleRowIndex, onToggleColIndex, onLocateCell } = {}) {
    const activeChat = (chats || []).find(chat => chat.threadId === activeThreadId) || null
    const clickLocate = target => { if (onLocateCell) onLocateCell(target) }
    const listNode = (chats || []).length > 0
      ? h('div', { className: 'jd-actions', 'data-matrix-chat-list': '1' }, chats.map(chat => h('button', {
        key: chat.threadId, type: 'button', disabled: busy,
        'data-matrix-chat-pick': chat.threadId, 'aria-pressed': chat.threadId === activeThreadId ? 'true' : 'false',
        onClick: () => onSelectChat && onSelectChat(chat),
      }, (chat.title || '会话') + ' · r' + (chat.snapshotRevision || chat.revision || 0) + ' · ' + (chat.turnCount || 0) + ' 轮')))
      : null
    const scopeNode = rows.length > 0 && columns.length > 0
      ? h('div', { className: 'jd-muted', 'data-matrix-chat-scope': '1' },
        h('span', null, '选行：'), rows.slice(0, 12).map((row, index) => h('label', { key: 'r' + index, style: { marginRight: 6 } },
          h('input', { type: 'checkbox', 'data-chat-row-index': index, checked: rowIndices.includes(index), onChange: () => onToggleRowIndex && onToggleRowIndex(index) }), 'ROW' + index)),
        h('span', null, ' 选列：'), columns.slice(0, 12).map((column, index) => h('label', { key: 'c' + index, style: { marginRight: 6 } },
          h('input', { type: 'checkbox', 'data-chat-col-index': index, checked: colIndices.includes(index), onChange: () => onToggleColIndex && onToggleColIndex(index) }), 'COL' + index)))
      : null
    const messageNodes = (messages || []).map(message => {
      const meta = h('div', { className: 'jd-change-meta' },
        h('strong', null, message.role === 'assistant' ? '助手' : '提问'),
        h('span', null, (message.turnStatus || message.status || '') + (message.stale ? ' · 引文来源已变' : '')))
      const body = message.role === 'assistant'
        ? h('div', null, renderChatMessageContent(message.content, { citations: message.citations || [], onLocateCell: clickLocate }))
        : h('p', null, message.content)
      const citationDetail = message.role === 'assistant' && (message.citations || []).length > 0
        ? h('div', { className: 'jd-muted', 'data-chat-citations': '1' }, message.citations.map(citation => h('div', {
          key: 'c-' + citation.ref, 'data-chat-citation-detail': citation.ref,
          'data-citation-row': citation.row_index, 'data-citation-col': citation.col_index,
          'data-citation-stale': citation.stale ? '1' : '0',
        }, '[' + citation.ref + '] ROW' + citation.row_index + ' COL' + citation.col_index +
          ' · cell gen ' + (citation.cell_revision ?? '') + ' / src r' + (citation.source_revision ?? '') +
          (citation.stale ? ' · 来源已变（' + (citation.stale_reason || 'cell_changed') + '），旧引文保留不改' : '') +
          (citation.quote ? ' · “' + citation.quote + '”' : ''))))
        : null
      return h('div', {
        key: message.id, className: 'jd-change', 'data-matrix-chat-message': message.role,
        'data-chat-turn': message.turnId || '', ...(message.stale ? { 'data-chat-stale': '1' } : {}),
      }, meta, body, citationDetail)
    })
    return h('div', { className: 'jd-matrix-chat', 'data-matrix-chat-panel': '1', 'data-chat-review': reviewId, 'data-chat-thread': activeThreadId || '' },
      h('div', { className: 'jd-change-meta' }, h('strong', null, '表上聊天（现 Pi 会话线程）'),
        h('span', null, 'review ' + (reviewId || '—') + ' · r' + (revision || 0) + (activeChat ? ' · 会话 ' + activeChat.threadId : ''))),
      h('p', { className: 'jd-muted' }, '聊天消息/回合保存在现 Pi thread，矩阵只存 review-thread 关联与提问时行/列/源快照；回答先经 read_table_cells 取数。'),
      listNode,
      scopeNode,
      h('div', { 'data-matrix-chat-messages': '1' }, messageNodes),
      error ? h('p', { className: 'jd-error', role: 'alert', 'data-matrix-chat-error': '1' }, error) : null,
      h('div', { className: 'jd-actions', 'data-matrix-chat-form': '1' },
        h('textarea', { rows: 2, value: question, 'data-matrix-chat-question': '1', 'aria-label': '矩阵提问', placeholder: '问表内内容，如「第 2 行第 3 列写了什么」',
          style: { flex: 1, minWidth: 180 }, onChange: event => onQuestionChange && onQuestionChange(event.target.value) }),
        h('button', { type: 'button', disabled: busy || !reviewId || !String(question || '').trim(), 'data-matrix-chat-ask': '1', 'aria-label': '提问', onClick: () => onAsk && onAsk() }, busy ? '提问中…' : '提问')))
  }
  // P06-W51（A0050）：列标题命中预设（英文正则原样 + 中文别名表，均来自同源 GET presets）。
  function presetForTitle(title, presets = []) {
    const trimmed = String(title || '').trim()
    if (!trimmed) return null
    for (const preset of presets || []) {
      try {
        if (preset.pattern && new RegExp(preset.pattern, preset.flags || 'i').test(trimmed)) return { preset, matched_by: 'title' }
      } catch { /* 非法正则按不命中 */ }
      const alias = (preset.zh_aliases || []).find(value => trimmed.includes(value))
      if (alias) return { preset, matched_by: 'zh_alias', matched_alias: alias }
    }
    return null
  }
  // P06-W51（A0050）：列名变化时的预设填充规则——只在 prompt 为空时预填，人工
  // prompt/format/tag 不被标题自动识别重置（主审验收；探针直测本函数）。
  function matrixApplyPresetOnRename(column, name, presets = []) {
    const hit = presetForTitle(name, presets)
    const canFill = Boolean(hit) && !String((column && column.prompt) || '').trim()
    return {
      hit,
      patch: {
        name,
        ...(canFill ? {
          prompt: hit.preset.prompt || '',
          format: hit.preset.format || (column && column.format) || 'text',
          ...(hit.preset.format === 'tag' ? { tags: Array.isArray(hit.preset.tags) ? hit.preset.tags : [] } : {}),
        } : {}),
      },
    }
  }
  // ── P06-W04（A0829-A0835/A1171/A1173）：七类概念列编辑器与类型化单元格输入 ──
  const CONCEPT_TYPES_UI = [
    { key: 'str', label: '字符串概念' },
    { key: 'bool', label: '布尔三态概念' },
    { key: 'numeric', label: '数值概念' },
    { key: 'rating', label: '评分概念' },
    { key: 'date', label: '日期概念' },
    { key: 'labels', label: '标签分类概念' },
    { key: 'json', label: '对象概念' },
  ]
  const CONCEPT_TYPE_ALIASES_UI = {
    str: 'str', string: 'str', bool: 'bool', boolean: 'bool',
    numeric: 'numeric', numerical: 'numeric', number: 'numeric', int: 'numeric', integer: 'numeric', float: 'numeric', any: 'numeric',
    rating: 'rating', date: 'date', labels: 'labels', label: 'labels',
    json: 'json', jsonobject: 'json', json_object: 'json', object: 'json',
  }
  function conceptUiType(raw) {
    return CONCEPT_TYPE_ALIASES_UI[String(raw ?? 'str').trim().toLowerCase()] || 'str'
  }
  function conceptErrorText(error) {
    if (!error) return ''
    if (typeof error === 'string') return error
    if (Array.isArray(error)) return error.map(item => conceptErrorText(item)).filter(Boolean).join('；')
    if (typeof error === 'object') return String(error.error ?? error.message ?? error.code ?? '')
    return String(error)
  }
  function conceptErrorCode(error) {
    if (error && typeof error === 'object' && !Array.isArray(error)) return String(error.code ?? '')
    return ''
  }
  // 七类概念值单元格输入：类型专属控件；错误就地显示 concept-values.js 校验描述；
  // 图像通道列标注「走图像通道」，不渲染不存在的 references 字段。
  function renderTypedCellInput({ type, value, rawValue, concept = {}, error = '', busy = false, onChange } = {}) {
    const resolvedType = conceptUiType(type ?? concept.type ?? concept.valueType)
    const modality = String(concept.modality ?? 'text').trim().toLowerCase() || 'text'
    const isImage = modality === 'image'
    const errorText = conceptErrorText(error)
    const errorCode = conceptErrorCode(error)
    const emit = next => { if (typeof onChange === 'function') onChange(next) }
    let control = null
    if (isImage) {
      control = h('p', { className: 'jd-muted', 'data-image-channel-note': '1' },
        '图像列：走图像通道（图片结果带原图 ID 与来源；不要求 references，不伪造文字位置）')
    } else if (resolvedType === 'str') {
      control = h('input', { type: 'text', value: value == null ? '' : String(value), disabled: busy, 'data-typed-input': 'str', 'aria-label': '字符串概念值', placeholder: '非空字符串（修剪空白；原文另存）', onChange: event => emit(event.target.value) })
    } else if (resolvedType === 'bool') {
      const current = value === true ? 'true' : (value === false ? 'false' : '')
      control = h('div', { 'data-bool-input': '1', 'data-boolean-state': current === '' ? 'unanswered' : current },
        h('select', { value: current, disabled: busy, 'data-typed-input': 'bool', 'aria-label': '布尔三态', onChange: event => invokeBoolChange(emit, event.target.value) },
          h('option', { value: '', 'data-bool-option': 'unanswered' }, '未答（待核）'),
          h('option', { value: 'true', 'data-bool-option': 'true' }, '是（true）'),
          h('option', { value: 'false', 'data-bool-option': 'false' }, '否（false）')),
        h('span', { className: 'jd-muted', 'data-boolean-unanswered-note': '1' }, '未答保持未答态，不当 False；字符串/数字不强转'))
    } else if (resolvedType === 'numeric') {
      const numericType = String(concept.numericType ?? concept.numeric_type ?? (type === 'int' ? 'int' : type === 'float' ? 'float' : 'any')).toLowerCase()
      control = h('div', { 'data-numeric-input': '1', 'data-numeric-type': numericType },
        h('input', { type: 'number', value: value == null ? '' : String(value), disabled: busy, 'data-typed-input': 'numeric', step: numericType === 'int' ? '1' : 'any', 'aria-label': '数值概念值', onChange: event => emit(event.target.value === '' ? '' : Number(event.target.value)) }),
        h('span', { className: 'jd-muted' }, numericType === 'int' ? '整数（拒布尔/字符串/超安全整数）' : numericType === 'float' ? '有限小数（金额原文请用字符串列保存）' : 'int 或 float（有限值）'))
    } else if (resolvedType === 'rating') {
      const scale = concept.ratingScale ?? concept.rating_scale ?? {}
      const start = Number.isInteger(Number(scale.start)) ? Number(scale.start) : 0
      const end = Number.isInteger(Number(scale.end)) ? Number(scale.end) : 5
      control = h('div', { 'data-rating-input': '1', 'data-rating-scale': `${start}-${end}` },
        h('input', { type: 'range', min: start, max: end, step: 1, value: value == null ? start : String(value), disabled: busy, 'data-typed-input': 'rating', 'aria-label': '评分', onChange: event => emit(Number(event.target.value)) }),
        h('span', { className: 'jd-muted', 'data-rating-readout': '1' }, `${value == null ? '未评' : String(value)}（量表 ${start}–${end}，越界拒收）`))
    } else if (resolvedType === 'date') {
      const original = rawValue !== undefined ? String(rawValue) : (concept.original !== undefined ? String(concept.original) : (value == null ? '' : String(value)))
      const iso = typeof value === 'string' ? value : ''
      control = h('div', { 'data-date-input': '1' },
        h('input', { type: 'text', value: original, disabled: busy, 'data-typed-input': 'date', 'aria-label': '日期原文（DD-MM-YYYY）', placeholder: 'DD-MM-YYYY', onChange: event => emit(event.target.value) }),
        h('span', { className: 'jd-muted' }, 'UI 显示 ISO：'),
        h('time', { dateTime: iso, 'data-date-iso': iso || 'unknown' }, iso || '—'),
        h('span', { className: 'jd-muted' }, ' 存原文：'),
        h('span', { 'data-date-original': '1' }, original || '—'))
    } else if (resolvedType === 'labels') {
      const labels = Array.isArray(concept.labels) ? concept.labels : []
      const classificationType = concept.classificationType === 'multi_label' ? 'multi_label' : 'multi_class'
      const selected = Array.isArray(value) ? value : (value && Array.isArray(value.labels) ? value.labels : [])
      control = h('div', { 'data-label-input': '1', 'data-classification-type': classificationType },
        classificationType === 'multi_class'
          ? h('select', { value: selected[0] ?? '', disabled: busy, 'data-label-option-select': '1', 'aria-label': '标签单选（multi_class 恰选 1）', onChange: event => emit(event.target.value ? { labels: [event.target.value] } : { labels: [] }) },
            h('option', { value: '' }, '请选择唯一标签…'),
            labels.map(label => h('option', { key: label, value: label, 'data-label-option': label }, label)))
          : h('div', null,
            labels.map(label => h('label', { key: label, 'data-label-option': label },
              h('input', { type: 'checkbox', checked: selected.includes(label), disabled: busy, onChange: event => {
                const next = event.target.checked ? [...selected, label] : selected.filter(item => item !== label)
                emit({ labels: next })
              } }), ' ' + label)),
            h('span', { className: 'jd-muted', 'data-label-empty-hint': '1' }, '无适用时保持 empty items（不生成空 labels 假成功）')),
        h('span', { className: 'jd-muted' }, '仅可选预定义标签；非枚举/大小写重复拒收'))
    } else if (resolvedType === 'json') {
      const objectRows = value && typeof value === 'object' && !Array.isArray(value)
        ? Object.keys(value).map(key => h('div', { key, className: 'jd-muted', 'data-object-key-value': '1', 'data-object-key': key },
          h('code', null, key), '：', h('span', null, (() => { try { return JSON.stringify(value[key]) } catch { return String(value[key]) } })())))
        : []
      control = h('div', { 'data-object-input': '1' },
        h('textarea', { rows: 3, value: value && typeof value === 'object' ? (() => { try { return JSON.stringify(value) } catch { return '' } })() : '', disabled: busy, 'data-typed-input': 'json', 'aria-label': '对象概念 JSON', onChange: event => {
          try { emit(JSON.parse(event.target.value)) } catch { emit(event.target.value) }
        } }),
        objectRows.length ? h('div', { 'data-object-key-value-table': '1' }, objectRows) : null)
    }
    return h('div', { className: 'jd-concept-cell-input', 'data-typed-cell-input': '1', 'data-concept-type': resolvedType, 'data-concept-modality': modality },
      concept?.name ? h('strong', { 'data-concept-cell-name': '1' }, String(concept.name)) : null,
      control,
      errorText ? h('p', { className: 'jd-error', role: 'alert', 'data-concept-error': '1', ...(errorCode ? { 'data-error-code': errorCode } : {}) }, errorText) : null)
  }
  function invokeBoolChange(emit, raw) {
    if (raw === 'true') emit(true)
    else if (raw === 'false') emit(false)
    else if (typeof emit === 'function') emit(null)
  }
  // 概念列编辑器：按七类类型渲染类型专属配置与输入控件；错误就地显示 concept-values.js 返回描述。
  function renderConceptColumnEditor({ column, columns, value, rawValue, error = '', errors = {}, busy = false, onChange, onValidate, onExtract } = {}) {
    const list = Array.isArray(columns) ? columns : (column ? [column] : [])
    const patchColumn = (index, patch) => {
      if (typeof onChange !== 'function') return
      const next = list.map((item, i) => (i === index ? { ...item, ...patch } : item))
      onChange(Array.isArray(columns) ? next : next[0])
    }
    const listError = conceptErrorText(error)
    const listErrorCode = conceptErrorCode(error)
    const rows = list.map((item, index) => {
      const resolvedType = conceptUiType(item.type ?? item.valueType)
      const modality = String(item.modality ?? 'text').trim().toLowerCase() || 'text'
      const isImage = modality === 'image'
      const typeError = errors?.[index] ?? item.error ?? ''
      const typeErrorText = conceptErrorText(typeError)
      const typeErrorCode = conceptErrorCode(typeError)
      const typeConfig = resolvedType === 'numeric'
        ? h('select', { value: String(item.numericType ?? item.numeric_type ?? 'any'), disabled: busy, 'data-concept-numeric-type': index, 'aria-label': '数值类型', onChange: event => patchColumn(index, { numericType: event.target.value }) },
          h('option', { value: 'int' }, 'int 整数'),
          h('option', { value: 'float' }, 'float 有限小数'),
          h('option', { value: 'any' }, 'any 自动'))
        : resolvedType === 'rating'
          ? h('span', { 'data-concept-rating-config': index },
            h('input', { type: 'number', value: String(item.ratingScale?.start ?? 0), disabled: busy, 'data-concept-rating-start': index, 'aria-label': '评分起点', onChange: event => patchColumn(index, { ratingScale: { ...(item.ratingScale ?? {}), start: Number(event.target.value) } }) }),
            h('input', { type: 'number', value: String(item.ratingScale?.end ?? 5), disabled: busy, 'data-concept-rating-end': index, 'aria-label': '评分终点', onChange: event => patchColumn(index, { ratingScale: { ...(item.ratingScale ?? {}), end: Number(event.target.value) } }) }))
          : resolvedType === 'labels'
            ? h('span', { 'data-concept-label-config': index },
              h('input', { type: 'text', value: Array.isArray(item.labels) ? item.labels.join(', ') : '', disabled: busy, 'data-concept-column-labels': index, 'aria-label': '可用标签（逗号分隔）', placeholder: '至少 2 个不重复标签，逗号分隔', onChange: event => patchColumn(index, { labels: event.target.value.split(/[,，]/).map(text => text.trim()).filter(Boolean) }) }),
              h('select', { value: item.classificationType === 'multi_label' ? 'multi_label' : 'multi_class', disabled: busy, 'data-concept-classification-type': index, 'aria-label': '标签分类类型', onChange: event => patchColumn(index, { classificationType: event.target.value }) },
                h('option', { value: 'multi_class' }, 'multi_class 恰选 1'),
                h('option', { value: 'multi_label' }, 'multi_label 可多选')))
            : resolvedType === 'json'
              ? h('textarea', { rows: 2, value: item.structure && typeof item.structure === 'object' ? (() => { try { return JSON.stringify(item.structure) } catch { return '' } })() : '', disabled: busy, 'data-concept-structure': index, 'aria-label': '对象结构描述', onChange: event => patchColumn(index, { structureText: event.target.value }) })
              : resolvedType === 'bool'
                ? h('span', { className: 'jd-muted', 'data-boolean-unanswered-note': index }, '三态：true / false / 显式未答（空 items 不当 False）')
                : null
      return h('div', { key: item.id || index, className: 'jd-change', 'data-concept-column': index, 'data-concept-type': resolvedType },
        h('div', { className: 'jd-change-meta' }, h('strong', null, '概念列 #' + index + ' ' + String(item.name ?? '')), h('span', null, 'type=' + resolvedType)),
        h('input', { type: 'text', value: String(item.name ?? ''), disabled: busy, 'data-concept-column-name': index, 'aria-label': '概念列名称', placeholder: '列名', onChange: event => patchColumn(index, { name: event.target.value }) }),
        h('textarea', { rows: 2, value: String(item.description ?? item.prompt ?? ''), disabled: busy, 'data-concept-column-prompt': index, 'aria-label': '概念描述', placeholder: '概念抽取描述/提示', onChange: event => patchColumn(index, { description: event.target.value }) }),
        h('select', { value: resolvedType, disabled: busy, 'data-concept-column-type': index, 'aria-label': '概念类型', onChange: event => patchColumn(index, { type: event.target.value }) },
          CONCEPT_TYPES_UI.map(entry => h('option', { key: entry.key, value: entry.key }, entry.label))),
        h('select', { value: modality, disabled: busy, 'data-concept-column-modality': index, 'aria-label': '概念模态', onChange: event => patchColumn(index, { modality: event.target.value }) },
          h('option', { value: 'text' }, 'text 文本'),
          h('option', { value: 'image' }, 'image 图像通道'),
          h('option', { value: 'multimodal' }, 'multimodal 文本+图像')),
        typeConfig,
        h('div', { className: 'jd-actions' },
          h('label', null, h('input', { type: 'checkbox', checked: item.addJustifications === true, disabled: busy, 'data-concept-add-justifications': index, onChange: event => patchColumn(index, { addJustifications: event.target.checked }) }), ' 算式依据 justification'),
          h('select', { value: item.justificationDepth ?? 'brief', disabled: busy, 'data-concept-justification-depth': index, 'aria-label': '依据深度', onChange: event => patchColumn(index, { justificationDepth: event.target.value }) },
            h('option', { value: 'brief' }, 'brief'),
            h('option', { value: 'balanced' }, 'balanced'),
            h('option', { value: 'comprehensive' }, 'comprehensive')),
          isImage ? null : h('label', null, h('input', { type: 'checkbox', checked: item.addReferences === true, disabled: busy, 'data-concept-add-references': index, onChange: event => patchColumn(index, { addReferences: event.target.checked }) }), ' 原文 references')),
        isImage ? h('p', { className: 'jd-muted', 'data-image-channel-note': index }, '图像列：走图像通道（不显示不存在的 references，不伪造文字位置）') : null,
        h('div', { 'data-concept-typed-preview': index }, renderTypedCellInput({ type: resolvedType, value, rawValue, concept: item, error: typeError, busy })),
        h('div', { className: 'jd-actions' },
          h('button', { type: 'button', disabled: busy, 'data-concept-column-validate': index, onClick: () => { if (typeof onValidate === 'function') onValidate(item, index) } }, '校验定义'),
          h('button', { type: 'button', disabled: busy, 'data-concept-column-extract': index, onClick: () => { if (typeof onExtract === 'function') onExtract(item, index) } }, '抽取概念值')),
        typeErrorText ? h('p', { className: 'jd-error', role: 'alert', 'data-concept-error': '1', ...(typeErrorCode ? { 'data-error-code': typeErrorCode } : {}) }, typeErrorText) : null)
    })
    return h('div', { className: 'jd-column-editor jd-concept-column-editor', 'data-concept-column-editor': '1' },
      h('div', { className: 'jd-change-meta' }, h('strong', null, '概念列编辑器'), h('span', null, '七类概念：字符串/布尔/数值/评分/日期/标签/对象 · 同 run 内冻结不改')),
      rows.length ? rows : h('p', { className: 'jd-muted', 'data-concept-column-empty': '1' }, '尚未定义概念列'),
      listError ? h('p', { className: 'jd-error', role: 'alert', 'data-concept-error': '1', ...(listErrorCode ? { 'data-error-code': listErrorCode } : {}) }, listError) : null)
  }
  // ── P06-W05（A0848/A0849/A1177/A1178）：决策列面板 ──
  // 模式开关（普通抽取/原生 Decision，未配置原生时禁用并提示 decision_unconfigured）、
  // 阈值展示与调整、每题概率/拒答明细、回退前后答案对比；原生概率只在 transport=native
  // 时显示，普通模式不伪造概率（显示 UNKNOWN 说明）。
  function decisionDisplayValue(value) {
    if (value === null || value === undefined) return '—'
    if (typeof value === 'string') return value
    try { return JSON.stringify(value) } catch { return String(value) }
  }
  function decisionProbabilityText(probabilities) {
    if (probabilities === null || probabilities === undefined) return ''
    try { return JSON.stringify(probabilities) } catch { return String(probabilities) }
  }
  function renderDecisionColumnPanel({
    column = {}, columns = [], mode = 'plain', nativeConfigured = false,
    decisionThreshold = 0.5, items = [], results = [], refusedQuestions = [],
    fallbackComparison = null, probabilities = null, model = '', error = '', busy = false,
    onChangeMode, onThresholdChange, onRun, onValidate, onBackfill,
  } = {}) {
    const currentMode = mode === 'native' ? 'native' : 'plain'
    const thresholdRaw = Number(decisionThreshold)
    const threshold = Number.isFinite(thresholdRaw) && thresholdRaw > 0 && thresholdRaw <= 1 ? thresholdRaw : 0.5
    const columnsList = Array.isArray(columns) && columns.length ? columns : (column && Object.keys(column).length ? [column] : [])
    const resultRows = Array.isArray(results) ? results : []
    const itemRows = Array.isArray(items) ? items : []
    const refusedList = Array.isArray(refusedQuestions) ? refusedQuestions : []
    const hasNativeItem = itemRows.some(item => item && item.transport === 'native')
    const nativeProbabilityVisible = currentMode === 'native' && hasNativeItem
    const columnLabel = String((columnsList[0] && columnsList[0].name) || column.name || '')
    const emitMode = next => { if (typeof onChangeMode === 'function') onChangeMode(next) }
    const modeButtons = h('div', { className: 'jd-actions', 'data-decision-mode-switch': '1' },
      h('button', {
        type: 'button', disabled: busy, 'data-decision-mode': 'plain', 'aria-pressed': currentMode === 'plain' ? 'true' : 'false',
        onClick: () => emitMode('plain'),
      }, '普通抽取（默认模型）'),
      h('button', {
        type: 'button', disabled: busy || !nativeConfigured, 'data-decision-mode': 'native',
        'aria-pressed': currentMode === 'native' ? 'true' : 'false',
        title: nativeConfigured ? '经 turn.classification 薄通道与 postClassifierRequest 取得原生概率判定' : 'decision_unconfigured：未配置 Decision 兼容服务/模型',
        onClick: () => { if (nativeConfigured) emitMode('native') },
      }, '原生 Decision'),
      !nativeConfigured
        ? h('span', { className: 'jd-muted', 'data-decision-unconfigured-note': '1' }, '原生 Decision 未配置（decision_unconfigured）：仅普通抽取可用；普通抽取与手工填格不受影响')
        : null)
    const thresholdNode = h('label', { className: 'jd-muted', 'data-decision-threshold-control': '1' },
      '判定阈值 ',
      h('input', {
        type: 'number', min: 0.01, max: 1, step: 0.05, value: String(threshold), disabled: busy,
        'data-decision-threshold': '1', 'aria-label': '决策阈值（0 < 阈值 ≤ 1）',
        onChange: event => { if (typeof onThresholdChange === 'function') onThresholdChange(Number(event.target.value)) },
      }),
      h('span', { 'data-decision-threshold-value': '1' }, '当前阈值 ' + String(threshold) + '（逐题按概念/题目阈值判定；仅 yes/no 类题使用）'))
    const resultNodes = resultRows.length
      ? resultRows.map((row, index) => {
        const refused = row?.status === 'refused' || row?.refused === true
        const itemNative = row?.transport === 'native'
        const showProb = currentMode === 'native' && itemNative && !refused
        const probabilityValue = row?.probability !== undefined ? row.probability
          : (row?.optionProbabilities !== undefined ? row.optionProbabilities : null)
        return h('div', {
          key: 'dq-' + (row?.questionName || index), className: 'jd-change',
          'data-decision-question-result': row?.questionName || String(index),
          'data-decision-question-status': refused ? 'refused' : String(row?.status || 'answered'),
          'data-decision-question-transport': String(row?.transport || (currentMode === 'native' ? 'native' : 'plain')),
          ...(refused ? { 'data-decision-refused': '1' } : {}),
        },
          h('div', { className: 'jd-change-meta' },
            h('strong', null, '题目 ' + String(row?.questionName || '#') + (row?.answerType ? ' · ' + String(row.answerType) : '')),
            h('span', null, refused ? '拒答（未决，走子范围回退）' : '已答')),
          showProb
            ? h('div', { className: 'jd-muted', 'data-decision-probability-json': '1' },
              '原生概率/选项：', decisionProbabilityText(probabilityValue === null ? null : (probabilityValue ?? row?.optionProbabilities ?? row?.probabilities ?? null)),
              row?.chosenOption !== undefined && row?.chosenOption !== null ? ' · 选择 ' + String(row.chosenOption) : '',
              row?.probability !== undefined ? ' · yes 概率 ' + String(row.probability) : '')
            : null)
      })
      : itemRows.map((item, index) => {
        const itemNative = item?.transport === 'native'
        const showProb = currentMode === 'native' && itemNative
        return h('div', {
          key: 'di-' + index, className: 'jd-change',
          'data-decision-item': String(index), 'data-decision-item-transport': String(item?.transport || 'plain'),
        },
          h('div', { className: 'jd-change-meta' },
            h('strong', null, String(item?.conceptName || columnLabel || '决策列') + ' · ' + String(item?.type || '')),
            h('span', null, itemNative ? '原生判定（transport=native）' : '普通抽取（transport=plain）')),
          h('p', null, '值：', h('span', { 'data-decision-item-value': String(index) }, decisionDisplayValue(item?.value))),
          showProb
            ? h('div', { className: 'jd-muted', 'data-decision-probability-json': '1' }, '原生概率：', decisionProbabilityText(item?.probabilities),
              item?.threshold !== undefined ? ' · 阈值 ' + String(item.threshold) : '')
            : null)
      })
    const refusedNodes = refusedList.length
      ? h('div', { 'data-decision-refused-list': '1' },
        h('strong', null, '未决/拒答题（' + refusedList.length + '）：'),
        refusedList.map((name, index) => h('span', { key: 'rf-' + index, 'data-decision-refused-question': String(name) }, String(name) + (index < refusedList.length - 1 ? '、' : ''))))
      : null
    const compareRows = fallbackComparison
      ? (Array.isArray(fallbackComparison) ? fallbackComparison : (Array.isArray(fallbackComparison.rows) ? fallbackComparison.rows : []))
      : []
    const compareNode = compareRows.length
      ? h('div', { 'data-decision-fallback-compare': '1' }, [
        h('strong', { key: 'fb-title' }, '回退前后答案对比（仅拒答子范围交备用模型）'),
        ...compareRows.map((row, index) => h('div', {
          key: 'fb-' + index, className: 'jd-muted', 'data-decision-fallback-row': row?.questionName || String(index),
        },
        h('span', null, String(row?.questionName || ('题 ' + index)) + '：'),
        h('span', { 'data-decision-fallback-before': '1' }, '回退前 ' + decisionDisplayValue(row?.before ?? '未决/拒答')),
        ' → ',
        h('span', { 'data-decision-fallback-after': '1' }, '回退后 ' + decisionDisplayValue(row?.after ?? '仍未决')))),
      ])
      : null
    const probabilityNotice = currentMode === 'plain' && !nativeProbabilityVisible
      ? h('p', { className: 'jd-muted', 'data-decision-probability-hidden': '1' }, '普通模式不显示概率：默认模型能交同一 typed 值，但原生概率 UNKNOWN，不伪等价。')
      : null
    const errorNode = conceptErrorText(error)
      ? h('p', { className: 'jd-error', role: 'alert', 'data-decision-error': '1', 'data-error-code': conceptErrorCode(error) }, conceptErrorText(error))
      : null
    return h('div', {
      className: 'jd-column-editor jd-decision-column-panel',
      'data-decision-column-panel': '1',
      'data-decision-mode': currentMode,
      'data-decision-native-configured': nativeConfigured ? '1' : '0',
      'data-decision-model': String(model || ''),
    },
      h('div', { className: 'jd-change-meta' },
        h('strong', null, '决策列面板' + (columnLabel ? ' · ' + columnLabel : '')),
        h('span', null, '普通抽取 / 原生 Decision（可选）；阈值 ' + String(threshold) + '；每题带选项与阈值')),
      modeButtons,
      thresholdNode,
      probabilityNotice,
      hasNativeItem && currentMode === 'native'
        ? h('span', { className: 'jd-muted', 'data-decision-transport': 'native' }, 'transport=native · 模型 ' + String(model || '（未标注）'))
        : h('span', { className: 'jd-muted', 'data-decision-transport': 'plain' }, 'transport=plain'),
      h('div', { 'data-decision-results': '1' }, resultNodes.length ? resultNodes : (itemRows.length ? [] : h('p', { className: 'jd-muted' }, '尚无判定结果'))),
      refusedNodes,
      compareNode,
      errorNode,
      h('div', { className: 'jd-actions' },
        h('button', { type: 'button', disabled: busy || columnsList.length === 0, 'data-decision-run': '1', onClick: () => { if (typeof onRun === 'function') onRun({ mode: currentMode, threshold }) } }, busy ? '判定中…' : '运行决策列'),
        h('button', { type: 'button', disabled: busy || columnsList.length === 0, 'data-decision-validate': '1', onClick: () => { if (typeof onValidate === 'function') onValidate({ mode: currentMode, threshold }) } }, '校验配置'),
        onBackfill ? h('button', { type: 'button', disabled: busy, 'data-decision-backfill': '1', onClick: () => onBackfill({ mode: currentMode, threshold }) }, '回填拒答子范围') : null))
  }
  function renderColumnEditor({ columns = [], onChange, onSave, error = '', busy = false, dirty = false, presets = [], onDraftPrompt, drafting = -1, draftMeta = {} } = {}) {
    const update = (index, patch) => onChange && onChange(columns.map((column, i) => (i === index ? { ...column, ...patch } : column)).map((column, i) => ({ ...column, index: i })))
    const applyPreset = (index, presetName) => {
      const preset = (presets || []).find(item => item.name === presetName)
      if (!preset) return
      update(index, {
        prompt: preset.prompt || '',
        format: preset.format || 'text',
        ...(preset.format === 'tag' ? { tags: Array.isArray(preset.tags) ? preset.tags : [] } : {}),
      })
    }
    // 未手写 prompt 时才用预设预填；已手写/模板带来的 prompt 改列名不覆盖。
    const changeName = (index, name) => {
      update(index, matrixApplyPresetOnRename(columns[index] || {}, name, presets).patch)
    }
    const move = (index, delta) => {
      const target = index + delta
      if (target < 0 || target >= columns.length) return
      const next = columns.slice()
      const [item] = next.splice(index, 1)
      next.splice(target, 0, item)
      if (onChange) onChange(next.map((column, i) => ({ ...column, index: i })))
    }
    const remove = index => onChange && onChange(columns.filter((_, i) => i !== index).map((column, i) => ({ ...column, index: i })))
    const add = () => onChange && onChange([...columns, { index: columns.length, name: '新列 ' + (columns.length + 1), format: 'text', prompt: '' }])
    return h('div', { className: 'jd-column-editor', 'data-matrix-column-editor': '1' },
      h('div', { className: 'jd-change-meta' }, h('strong', null, '列定义编辑器'), h('span', null, columns.length + ' 列（13 预设法务列可选/可由模型起草提示）')),
      columns.map((column, index) => {
        const hit = presetForTitle(column.name, presets)
        const meta = draftMeta[index] || null
        return h('div', { key: column.id || ('new-' + index), className: 'jd-change', 'data-matrix-column': index, 'data-column-name': column.name || '' },
          h('div', { className: 'jd-change-meta' }, h('strong', null, '#' + index + ' ' + (column.name || '')),
            h('span', null, column.id ? 'id ' + String(column.id).slice(0, 14) + '…' : '新列')),
          h('input', { type: 'text', value: column.name || '', 'data-matrix-column-name': index, 'aria-label': '列名 ' + index, placeholder: '列名', onChange: event => changeName(index, event.target.value) }),
          presets.length > 0 && h('select', { value: '', 'data-matrix-preset-select': index, 'aria-label': '预设法务列 ' + index,
            onChange: event => { if (event.target.value) applyPreset(index, event.target.value) } },
            h('option', { value: '' }, '选择 13 个预设法务列…'),
            presets.map(preset => h('option', { key: preset.name, value: preset.name }, preset.name + (preset.zh_aliases && preset.zh_aliases.length ? ' / ' + preset.zh_aliases.join('、') : '')))),
          hit && h('div', { className: 'jd-muted', 'data-matrix-preset-hit': index, 'data-preset-name': hit.preset.name, 'data-preset-match': hit.matched_by },
            '命中预设：' + hit.preset.name + (hit.matched_alias ? '（中文别名：' + hit.matched_alias + '）' : '') + ' · 可手改提示/格式/标签'),
          h('select', { value: column.format || 'text', 'data-matrix-column-format': index, 'aria-label': '列格式 ' + index,
            onChange: event => update(index, { format: event.target.value, ...(event.target.value === 'tag' ? { tags: Array.isArray(column.tags) ? column.tags : [] } : {}) }) },
            MATRIX_COLUMN_FORMATS.map(format => h('option', { key: format, value: format }, format))),
          h('textarea', { rows: 2, value: column.prompt || '', 'data-matrix-column-prompt': index, 'aria-label': '列提示 ' + index, placeholder: '提取问题 / 提示词', onChange: event => update(index, { prompt: event.target.value }) }),
          column.format === 'tag' && h('input', { type: 'text', value: Array.isArray(column.tags) ? column.tags.join(', ') : '', 'data-matrix-column-tags': index, 'aria-label': '标签（逗号分隔）', placeholder: 'tag 取值，逗号分隔', onChange: event => update(index, { tags: event.target.value.split(/[,，]/).map(value => value.trim()).filter(Boolean) }) }),
          meta && h('div', { className: 'jd-muted', 'data-matrix-draft-result': index, 'data-draft-source': meta.source || 'llm' },
            '已起草列提示（可手改后保存）· 来源 ' + (meta.source || 'llm') + (meta.format_suffix ? ' · 格式指令由 formatPromptSuffix 另路追加，不重复进 prompt 正文' : '')),
          meta && meta.format_suffix && h('code', { 'data-matrix-format-suffix': index }, meta.format_suffix),
          h('div', { className: 'jd-actions' },
            h('button', { type: 'button', disabled: busy || drafting === index, 'data-matrix-column-draft': index, onClick: () => onDraftPrompt && onDraftPrompt(index) }, drafting === index ? '起草中…' : '起草列提示'),
            h('button', { type: 'button', disabled: busy || index === 0, 'data-matrix-column-up': index, onClick: () => move(index, -1) }, '上移'),
            h('button', { type: 'button', disabled: busy || index === columns.length - 1, 'data-matrix-column-down': index, onClick: () => move(index, 1) }, '下移'),
            h('button', { type: 'button', disabled: busy, 'data-matrix-column-remove': index, onClick: () => remove(index) }, '删除列')))
      }),
      h('div', { className: 'jd-actions' },
        h('button', { type: 'button', disabled: busy, 'data-matrix-column-add': '1', onClick: add }, '新增列'),
        h('button', { type: 'button', disabled: busy || !dirty, 'data-matrix-column-save': '1', onClick: () => onSave && onSave(columns) }, '保存列定义')),
      error && h('p', { className: 'jd-error', role: 'alert', 'data-matrix-column-error': '1' }, error))
  }
  function MatrixReviewPage({ api } = {}) {
    const [reviews, setReviews] = useState([])
    const [detail, setDetail] = useState(null)
    const [documents, setDocuments] = useState([])
    const [title, setTitle] = useState('')
    const [pickedDocs, setPickedDocs] = useState([])
    const [grouping, setGrouping] = useState('document')
    const [assetId, setAssetId] = useState(MATRIX_COLUMN_ASSETS[0].id)
    const [columns, setColumns] = useState([])
    const [columnsDirty, setColumnsDirty] = useState(false)
    const [selectedRows, setSelectedRows] = useState([])
    const [visibleRows, setVisibleRows] = useState(20)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const [busy, setBusy] = useState(false)
    const [presets, setPresets] = useState([])
    const [drafting, setDrafting] = useState(-1)
    const [draftMeta, setDraftMeta] = useState({})
    const [exportResult, setExportResult] = useState(null)
    // P06-W03：生成租约/轮询、定位格与表上聊天侧栏状态（消息本体来自现 Pi thread）。
    const [generation, setGeneration] = useState(null)
    const [locatedCell, setLocatedCell] = useState(null)
    const [chats, setChats] = useState([])
    const [activeThreadId, setActiveThreadId] = useState('')
    const [chatMessages, setChatMessages] = useState([])
    const [chatQuestion, setChatQuestion] = useState('')
    const [chatRowIndices, setChatRowIndices] = useState([])
    const [chatColIndices, setChatColIndices] = useState([])
    const [chatBusy, setChatBusy] = useState(false)
    const [chatError, setChatError] = useState('')
    const pollRef = useRef(null)
    const refresh = async targetId => {
      const listed = await api('matrix/reviews')
      const items = listed.reviews || []
      setReviews(items)
      const id = targetId || (detail && detail.review && detail.review.id) || (items[0] && items[0].id) || ''
      if (id) {
        const next = await api('matrix/reviews/item?id=' + encodeURIComponent(id))
        setDetail(next)
        setColumns((next.columns || []).map(column => ({ ...column })))
        setColumnsDirty(false)
        setTitle(next.review.title)
        setPickedDocs(next.review.documentIds || [])
        setGrouping(next.review.documentGrouping || 'document')
        setSelectedRows([])
        setVisibleRows(20)
        setGeneration(next.generation || null)
        try {
          const chatList = await api('matrix/chats?reviewId=' + encodeURIComponent(id))
          const list = chatList.chats || []
          setChats(list)
          const active = list[0] || null
          if (active) {
            setActiveThreadId(active.threadId)
            const msg = await api('matrix/chats/messages?reviewId=' + encodeURIComponent(id) + '&threadId=' + encodeURIComponent(active.threadId))
            setChatMessages(msg.messages || [])
          } else {
            setActiveThreadId('')
            setChatMessages([])
          }
        } catch { /* 聊天读面失败不阻断矩阵详情 */ }
      }
    }
    useEffect(() => {
      refresh().catch(failure => setError(failure.message || String(failure)))
      api('documents').then(result => setDocuments(result.documents || [])).catch(() => {})
      api('matrix/columns/draft-prompt').then(result => setPresets(result.presets || [])).catch(() => {})
      return () => { if (pollRef.current && pollRef.current.stop) pollRef.current.stop(); pollRef.current = null }
    }, [])
    const act = fn => {
      setBusy(true); setError(''); setNotice('')
      Promise.resolve().then(fn)
        .then(result => { if (typeof result === 'string' && result) setNotice(result) })
        .catch(failure => setError(failure.message || String(failure)))
        .finally(() => setBusy(false))
    }
    const importColumns = () => act(async () => {
      const result = await api('matrix/columns/import-workflow', { assetId })
      setColumns((result.columns || []).map((column, index) => ({ ...column, index })))
      setColumnsDirty(true)
      return '已导入列组 ' + (result.assetId || assetId) + '（' + (result.columnCount || 0) + ' 列），保存后入库'
    })
    const create = () => act(async () => {
      const result = await api('matrix/reviews', { title, documentIds: pickedDocs, documentGrouping: grouping, columns_config: columns.map((column, index) => ({ ...column, index })) })
      await refresh(result.review.id)
      return '已创建审查矩阵 ' + result.review.id + '（' + result.rows.length + ' 行 × ' + result.columns.length + ' 列 = ' + result.cells.length + ' 格）'
    })
    const save = () => act(async () => {
      if (!detail) throw new Error('先选择一个矩阵')
      let result
      try {
        result = await api('matrix/reviews/update', { reviewId: detail.review.id, expectedRevision: detail.review.revision, title, columns_config: columns.map((column, index) => ({ ...column, index })) })
      } catch (failure) {
        if (/revision|其他窗口|冲突/i.test(failure.message || '')) throw new Error('矩阵已被其他窗口更新（expectedRevision 不符）：请刷新后再保存，未提交编辑保留在编辑器')
        throw failure
      }
      await refresh(result.review.id)
      return '已保存列定义（r' + result.review.revision + '）'
    })
    const removeReview = () => act(async () => {
      if (!detail) throw new Error('先选择一个矩阵')
      await api('matrix/reviews/delete', { reviewId: detail.review.id, expectedRevision: detail.review.revision })
      setDetail(null); setColumns([]); setTitle(''); setPickedDocs([]); setSelectedRows([])
      await refresh('')
      return '已删除矩阵'
    })
    // P06-W51（A0051）：起草列提示（draft-prompt 路由，纯文本口；失败 502 不写列；
    // 返回 prompt 落 textarea 可手改，格式指令由 formatPromptSuffix 另路追加）。
    const draftPrompt = index => {
      const column = columns[index]
      if (!column) return
      setDrafting(index)
      return act(async () => {
        try {
          const result = await api('matrix/columns/draft-prompt', {
            title: column.name,
            format: column.format || 'text',
            tags: Array.isArray(column.tags) ? column.tags : [],
            documentName: (detail && detail.review && detail.review.title) || title || '',
          })
          setColumns(list => list.map((item, i) => (i === index ? { ...item, prompt: result.prompt } : item)))
          setColumnsDirty(true)
          setDraftMeta(prev => ({ ...prev, [index]: { prompt: result.prompt, format_suffix: result.format_suffix || '', source: result.source || 'llm' } }))
          return '已起草列提示（可手改后保存）：' + result.prompt
        } finally {
          setDrafting(-1)
        }
      })
    }
    // P06-W51（A0052）：导出 XLSX（服务端基于当前 revision 快照写簿并登记生成文书）。
    const exportXlsx = () => act(async () => {
      if (!detail) throw new Error('先选择一个矩阵')
      const result = await api('matrix/reviews/export', { reviewId: detail.review.id, expectedRevision: detail.review.revision })
      setExportResult(result)
      return '已导出 XLSX：' + result.fileName + '（生成文书 ID ' + result.documentId + '，可在文书库打开；表 ' + (result.sheetNames || []).join('/') + '，' + result.rowCount + ' 行）'
    })
    // P06-W03（A0046/A0049/A0125）：生成/停止/清格/单格重生成 + 500ms 按格增量轮询。
    const startPolling = id => {
      if (pollRef.current && pollRef.current.stop) pollRef.current.stop()
      pollRef.current = pollMatrixStatus({
        api, reviewId: id, intervalMs: 500,
        onUpdate: ({ detail: next, changedCells, generation: gen }) => {
          setGeneration(gen)
          setDetail(prev => {
            if (!prev || !prev.review || prev.review.id !== id) return next
            const changedById = new Map((changedCells || []).map(cell => [cell.id, cell]))
            const merged = (prev.cells || []).map(cell => changedById.get(cell.id) || cell)
            for (const cell of changedCells || []) if (!merged.some(item => item.id === cell.id)) merged.push(cell)
            return { ...prev, ...next, cells: merged, diff: next.diff, generation: next.generation }
          })
        },
        onError: failure => setError(failure && failure.message ? failure.message : String(failure)),
      })
    }
    const startGenerate = () => act(async () => {
      if (!detail) throw new Error('先选择一个矩阵')
      const result = await api('matrix/reviews/generate', { reviewId: detail.review.id, expectedRevision: detail.review.revision })
      setGeneration({ status: 'running', generationId: result.generationId, counter: result.generation, lastRun: null })
      startPolling(detail.review.id)
      return '已启动全表生成（generation ' + result.generation + '，租约 ' + result.generationId + '）'
    })
    const stopGenerate = () => act(async () => {
      if (!detail) throw new Error('先选择一个矩阵')
      const result = await api('matrix/reviews/generate/stop', { reviewId: detail.review.id })
      if (pollRef.current && pollRef.current.stop) pollRef.current.stop()
      pollRef.current = null
      await refresh(detail.review.id)
      return '已停止生成：' + (result.interruptedCells || 0) + ' 格标 interrupted（不假 completed）'
    })
    const clearSelected = () => act(async () => {
      if (!detail) throw new Error('先选择一个矩阵')
      if (!selectedRows.length) throw new Error('先勾选要清格的行')
      const result = await api('matrix/cells/clear', {
        reviewId: detail.review.id, rowIds: selectedRows,
        columnIds: (detail.columns || []).map(column => column.id), expectedRevision: detail.review.revision,
      })
      await refresh(detail.review.id)
      return '已清格 ' + result.cleared + ' 格（generation ' + result.generation + '；行/列/原件未删除）'
    })
    const regenerateCell = cell => act(async () => {
      if (!detail) throw new Error('先选择一个矩阵')
      const result = await api('matrix/cells/regenerate', { reviewId: detail.review.id, cellId: cell.id })
      await refresh(detail.review.id)
      return '单格重生成完成：gen ' + result.generation
    })
    const locateCell = target => {
      if (!detail || !target) return
      const rows = detail.rows || []
      const columns = [...(detail.columns || [])].sort((a, b) => Number(a.index ?? 0) - Number(b.index ?? 0) || String(a.id).localeCompare(String(b.id)))
      const row = rows[target.rowIndex]
      const column = columns[target.colIndex]
      if (!row || !column) return
      setLocatedCell({ rowId: row.id, columnId: column.id })
      setNotice('已定位到 ROW' + target.rowIndex + ' / COL' + target.colIndex + '（' + row.label + ' · ' + column.name + '）' + (target.stale ? ' · 该引用来源已变' : ''))
    }
    const toggleChatRowIndex = index => setChatRowIndices(list => (list.includes(index) ? list.filter(item => item !== index) : [...list, index]))
    const toggleChatColIndex = index => setChatColIndices(list => (list.includes(index) ? list.filter(item => item !== index) : [...list, index]))
    const loadChatMessages = async (reviewId, threadId) => {
      const msg = await api('matrix/chats/messages?reviewId=' + encodeURIComponent(reviewId) + '&threadId=' + encodeURIComponent(threadId))
      setChatMessages(msg.messages || [])
      return msg
    }
    const selectChat = chat => {
      if (!detail || !chat) return
      setActiveThreadId(chat.threadId)
      setChatError('')
      loadChatMessages(detail.review.id, chat.threadId).catch(failure => setChatError(failure && failure.message ? failure.message : String(failure)))
    }
    const askChat = () => act(async () => {
      if (!detail) throw new Error('先选择一个矩阵')
      const question = String(chatQuestion || '').trim()
      if (!question) throw new Error('请输入问题')
      setChatBusy(true); setChatError('')
      try {
        const result = await api('matrix/chats', {
          reviewId: detail.review.id, revision: detail.review.revision, question,
          ...(activeThreadId ? { threadId: activeThreadId } : {}),
          rowIndices: chatRowIndices, colIndices: chatColIndices,
        })
        setActiveThreadId(result.threadId)
        setChatQuestion('')
        const listed = await api('matrix/chats?reviewId=' + encodeURIComponent(detail.review.id))
        setChats(listed.chats || [])
        await loadChatMessages(detail.review.id, result.threadId)
        return '已回答（thread ' + result.threadId + ' · turn ' + result.turnId + '）'
      } catch (failure) {
        setChatError(failure && failure.message ? failure.message : String(failure))
        throw failure
      } finally {
        setChatBusy(false)
      }
    })
    const toggleDoc = id => setPickedDocs(list => (list.includes(id) ? list.filter(item => item !== id) : [...list, id]))
    const toggleRow = id => setSelectedRows(list => (list.includes(id) ? list.filter(item => item !== id) : [...list, id]))
    const columnError = error && /列定义|columns\[|index|name|prompt|format|tags/i.test(error) ? error : ''
    return h('section', { className: 'jd-stage', 'data-matrix-review-page': '1', 'aria-label': '多文档审查矩阵' },
      h('div', { className: 'jd-stage-head' }, h('h2', null, '多文档审查矩阵（列驱动）'),
        h('p', { className: 'jd-muted' }, '选文书/文件夹与列组（可导入随包工作流列资产）建矩阵；行有稳定来源清单，格有稳定 (row_id,column_id) 身份；列增删/排序/改提示走 update 路由并显示校验字段错误；结果仅为审查底稿，不构成法律意见。')),
      h('div', { 'data-matrix-review-form': '1' },
        h('div', { className: 'jd-actions' },
          h('input', { type: 'text', value: title, 'data-matrix-review-title': '1', 'aria-label': '矩阵标题', placeholder: '矩阵标题', onChange: event => setTitle(event.target.value) }),
          h('select', { value: grouping, 'data-matrix-grouping': '1', 'aria-label': '分组方式', onChange: event => setGrouping(event.target.value) },
            h('option', { value: 'document' }, '按文书分组'), h('option', { value: 'folder' }, '按文件夹分组'))),
        documents.length > 0 && h('div', { 'data-matrix-doc-picker': '1' }, documents.map(document => h('label', { key: document.id, className: 'jd-muted' },
          h('input', { type: 'checkbox', 'data-matrix-doc': document.id, checked: pickedDocs.includes(document.id), onChange: () => toggleDoc(document.id) }),
          document.title + ' (r' + document.revision + ')'))),
        h('div', { className: 'jd-actions' },
          h('select', { value: assetId, 'data-matrix-asset': '1', 'aria-label': '随包列组资产', onChange: event => setAssetId(event.target.value) },
            MATRIX_COLUMN_ASSETS.map(asset => h('option', { key: asset.id, value: asset.id }, asset.label))),
          h('button', { type: 'button', disabled: busy, 'data-matrix-import-workflow': '1', onClick: importColumns }, '导入列组'),
          h('button', { type: 'button', disabled: busy || !title.trim() || pickedDocs.length === 0 || columns.length === 0, 'data-matrix-review-create': '1', onClick: create }, '创建审查矩阵'),
          detail && h('button', { type: 'button', disabled: busy, 'data-matrix-review-delete': '1', onClick: removeReview }, '删除当前矩阵'),
          detail && renderExportButton({ onExport: exportXlsx, busy }),
          h('button', { type: 'button', disabled: busy, 'data-matrix-review-refresh': '1', onClick: () => act(() => refresh()) }, '刷新矩阵列表'))),
      error && h('p', { className: 'jd-error', role: 'alert', 'data-matrix-review-error': '1' }, error),
      notice && h('p', { className: 'jd-notice', role: 'status', 'data-matrix-review-notice': '1' }, notice),
      exportResult && h('p', { className: 'jd-notice', role: 'status', 'data-matrix-export-result': String(exportResult.documentId || '1') },
        '已导出 ' + exportResult.fileName + '（生成文书 ID ' + exportResult.documentId + '，可在文书库打开）'),
      renderGenerateControls({
        reviewId: detail && detail.review ? detail.review.id : '', busy, generation, selectedRows,
        rowCount: detail && detail.rows ? detail.rows.length : 0,
        onGenerate: startGenerate, onStop: stopGenerate, onClear: clearSelected,
      }),
      reviews.length > 0 && h('div', { 'data-matrix-review-list': '1' }, reviews.map(review => h('button', { key: review.id, type: 'button', disabled: busy, 'data-matrix-review-pick': review.id, onClick: () => act(() => refresh(review.id)) },
        review.title + ' · r' + review.revision + ' · ' + review.rowCount + ' 行 × ' + review.columnCount + ' 列 · ' + (review.documentGrouping === 'folder' ? '文件夹分组' : '文书分组')))),
      columns.length > 0 && renderColumnEditor({
        columns, busy, error: columnError, presets, drafting, draftMeta,
        dirty: columnsDirty || Boolean(detail && columns.length !== detail.columns.length),
        onChange: next => { setColumns(next); setColumnsDirty(true) },
        onSave: () => save(),
        onDraftPrompt: index => draftPrompt(index),
      }),
      detail && h('div', { 'data-matrix-review-detail': detail.review.id },
        h('p', { className: 'jd-muted', 'data-matrix-review-diff': '1' }, '矩阵 ' + detail.review.id + ' · r' + detail.review.revision + ' · 列 ' + detail.diff.columns + ' · 行 ' + detail.diff.rows + ' · 格 ' + detail.diff.cells + '/' + detail.diff.expectedCells + ' · 缺格 ' + detail.diff.missingCells + ' · 状态 ' + JSON.stringify(detail.diff.byStatus || {}) + ' · stale ' + detail.diff.staleCells),
        renderMatrixTable({
          columns: detail.columns, rows: detail.rows, cells: detail.cells, selectedRows, visibleRows,
          onToggleRow: toggleRow, onLoadMore: () => setVisibleRows(count => count + 20),
          onRegenerateCell: regenerateCell, locatedCell,
        })),
      renderChatPanel({
        reviewId: detail && detail.review ? detail.review.id : '', revision: detail && detail.review ? detail.review.revision : 0,
        chats, activeThreadId, messages: chatMessages, question: chatQuestion,
        busy: chatBusy || busy, error: chatError,
        rows: detail ? detail.rows : [], columns: detail ? detail.columns : [],
        rowIndices: chatRowIndices, colIndices: chatColIndices,
        onQuestionChange: setChatQuestion, onAsk: askChat, onSelectChat: selectChat,
        onToggleRowIndex: toggleChatRowIndex, onToggleColIndex: toggleChatColIndex, onLocateCell: locateCell,
      }))
  }

  // ── P02-W58（A0720/A0816）：法研结果工具栏导出动作（Word / HTML 并列）──
  // Word：POST /research-export-word（完整 Markdown 走现 documentSkillExecute 文件参数模式），
  // 回执三字段 filename/mimeType/contentBase64 经 fromBase64→Blob→下载；HTML 由 entry.tsx
  // 注册（report-html.tsx 离线单文件）。busy/错误/版本提示就近维护，不改原编辑/研究状态；
  // 组件卸载清理 ObjectURL；导出 HTML 的 CSS 只在导出文档内，不注入全局。
  function renderReportExportActions(ctx) {
    const disposers = []
    if (ctx && ctx.slots && typeof ctx.slots.register === 'function') {
      disposers.push(ctx.slots.register(
        { name: 'legal-research.result.actions', key: 'docs-export-research-word', id: 'docs-export-research-word', scope: 'application', order: 20, label: '导出 Word' },
        props => h(ExportWordAction, props),
      ))
      if (typeof registerHtmlExportAction === 'function') disposers.push(registerHtmlExportAction(ctx))
    }
    return () => { for (const dispose of disposers.splice(0).reverse()) { try { dispose() } catch { /* 幂等 */ } } }
  }

  function ExportWordAction(props) {
    const markdown = typeof props?.markdown === 'string' ? props.markdown : ''
    const title = typeof props?.title === 'string' ? props.title : ''
    const recordId = typeof props?.recordId === 'string' ? props.recordId : ''
    const reportRevision = props?.reportRevision ?? 0
    const recordStatus = typeof props?.recordStatus === 'string' ? props.recordStatus : ''
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [notice, setNotice] = useState('')
    const mountedRef = useRef(true)
    const urlsRef = useRef(new Set())
    useEffect(() => {
      mountedRef.current = true
      return () => {
        mountedRef.current = false
        for (const url of urlsRef.current) { try { URL.revokeObjectURL(url) } catch { /* 幂等 */ } }
        urlsRef.current.clear()
      }
    }, [])
    const disabled = busy || markdown.trim() === '' || recordStatus === 'running'
    const exportWord = async () => {
      if (disabled) return
      const snapshot = { markdown, title, recordId, reportRevision, recordStatus }
      setBusy(true); setError(''); setNotice('')
      let url = ''
      try {
        const result = await api('research-export-word', {
          markdown: snapshot.markdown, title: snapshot.title || '法律调研报告',
          recordId: snapshot.recordId, reportRevision: snapshot.reportRevision,
        })
        if (!mountedRef.current) return
        if (typeof result?.contentBase64 !== 'string' || result.contentBase64.length === 0) throw new Error('导出回执缺少 DOCX 字节（contentBase64）')
        const bytes = fromBase64(result.contentBase64)
        if (!bytes.length) throw new Error('导出回执 DOCX 字节为空')
        const mimeType = typeof result.mimeType === 'string' && result.mimeType ? result.mimeType : MIME
        const blob = new Blob([bytes], { type: mimeType })
        url = URL.createObjectURL(blob)
        urlsRef.current.add(url)
        if (!mountedRef.current) { URL.revokeObjectURL(url); urlsRef.current.delete(url); return }
        const filename = typeof result.filename === 'string' && result.filename ? result.filename : '法律调研报告.docx'
        const anchor = document.createElement('a')
        anchor.href = url; anchor.download = filename; anchor.style.display = 'none'
        document.body.appendChild(anchor); anchor.click(); anchor.remove()
        setTimeout(() => { try { URL.revokeObjectURL(url) } catch { /* 幂等 */ } urlsRef.current.delete(url) }, 0)
        if (mountedRef.current) setNotice('已导出 Word（' + filename + '，版本 r' + (snapshot.reportRevision || 'draft') + '）')
      } catch (failure) {
        if (url) { try { URL.revokeObjectURL(url) } catch { /* 幂等 */ } urlsRef.current.delete(url) }
        if (mountedRef.current) setError('Word 导出失败：' + (failure instanceof Error ? failure.message : String(failure)))
      } finally {
        if (mountedRef.current) setBusy(false)
      }
    }
    return h('span', { 'data-export-word-action': '1', 'data-export-word-busy': busy ? '1' : '0', 'data-export-word-version': String(reportRevision), style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } },
      h('button', { type: 'button', disabled, 'data-export-word-button': '1', onClick: () => { void exportWord() }, title: '导出 Word（当前版本 r' + (reportRevision || 'draft') + '）',
        style: { height: '32px', padding: '0 12px', borderRadius: '12px', border: '1px solid var(--ds-border, #d0d5dd)', background: 'var(--ds-card-soft, #f8f9fa)', color: 'var(--ds-ink, #1f2328)', fontSize: '12px', fontWeight: 500, cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.45 : 1 } },
        busy ? '导出 Word…' : '导出 Word'),
      error !== '' ? h('span', { role: 'alert', 'data-export-word-error': '1', style: { color: 'var(--ds-danger, #b42318)', fontSize: '11px' } }, error) : null,
      notice !== '' ? h('span', { role: 'status', 'data-export-word-notice': '1', style: { color: 'var(--ds-faint, #667085)', fontSize: '11px' } }, notice) : null)
  }

  // ── P06-W06（A0368/A0369/A0370/A0387/A0388）：抽取字段集编辑器、运行视图、人工复核队列、三轴克隆确认 ──
  const EXTRACT_MANUAL_TYPES = ['STRING', 'TEXT', 'BOOLEAN', 'INTEGER', 'FLOAT', 'DATE', 'DATETIME', 'URL', 'EMAIL', 'CHOICE', 'MULTI_CHOICE', 'JSON']
  const EXTRACT_QUEUE_FILTERS = [['all', '全部'], ['pending', '待复核'], ['approved', '已批准'], ['rejected', '已拒绝'], ['failed', '失败/中断'], ['manual_pending', '人工待录']]
  const extractFormatValue = (value, has = true) => {
    if (!has) return '（无）'
    if (value === null) return 'null'
    if (typeof value === 'string') return value
    try { return JSON.stringify(value) } catch { return String(value) }
  }
  const extractEmptyColumn = () => ({
    id: '', name: '新列', type: 'model', query: '', matchText: '', mustContainText: '', outputType: 'text',
    limitToLabel: '', instructions: '', extractIsList: false, taskName: 'doc_extract_query_task',
    dataType: '', validationConfig: {}, helpText: '',
  })
  const extractColumnConfig = column => (column && column.validationConfig && typeof column.validationConfig === 'object' && !Array.isArray(column.validationConfig) ? column.validationConfig : {})
  const extractReviewState = cell => {
    if (cell?.rejectedBy) return 'rejected'
    if (cell?.approvedBy) return 'approved'
    if (['failed', 'interrupted'].includes(cell?.status)) return 'failed'
    if (cell?.status === 'manual_pending') return 'manual_pending'
    if (['completed', 'not_found'].includes(cell?.status)) return 'pending'
    return cell?.status || 'queued'
  }
  const extractParseEditValue = (cell, text) => {
    const raw = typeof text === 'string' ? text : ''
    const dataType = cell?.column?.dataType || ''
    if (cell?.columnType === 'manual') {
      const trimmed = raw.trim()
      if (dataType === 'BOOLEAN') return trimmed === 'true' ? true : trimmed === 'false' ? false : raw
      if (['INTEGER', 'FLOAT'].includes(dataType)) return trimmed !== '' && Number.isFinite(Number(trimmed)) ? Number(trimmed) : raw
      if (dataType === 'JSON') { try { return JSON.parse(raw) } catch { return raw } }
      if (dataType === 'MULTI_CHOICE') {
        try { const parsed = JSON.parse(raw); if (Array.isArray(parsed)) return parsed } catch { /* 逗号分隔回退 */ }
        return raw.split(/[,，]/).map(item => item.trim()).filter(Boolean)
      }
      return raw
    }
    const trimmed = raw.trim()
    if (trimmed === '') return ''
    if (/^["{\[]/.test(trimmed) || /^(true|false|null|-?\d+(\.\d+)?)$/.test(trimmed)) {
      try { return JSON.parse(trimmed) } catch { return raw }
    }
    return raw
  }
  const extractPrecheck = (cell, text) => (cell?.columnType === 'manual' ? validateManualValue(cell.column || {}, extractParseEditValue(cell, text)) : null)

  /** 字段集编辑器：字段集选择/新建/保存 + 列增删排序 + 模型列 schema 与人工列规则表单。 */
  function renderFieldsetEditor({ fieldsets = [], selectedId = '', draft = { title: '', description: '', columns: [] }, busy = false, error = '', notice = '', onSelect, onNew, onSave, onDraft = () => {} } = {}) {
    const columns = Array.isArray(draft.columns) ? draft.columns : []
    const patchDraft = patch => onDraft({ ...draft, ...patch })
    const patchColumn = (index, patch) => patchDraft({ columns: columns.map((column, i) => (i === index ? { ...column, ...patch } : column)) })
    const patchConfig = (index, patch) => patchColumn(index, { validationConfig: { ...extractColumnConfig(columns[index]), ...patch } })
    const moveColumn = (index, delta) => {
      const target = index + delta
      if (target < 0 || target >= columns.length) return
      const next = columns.slice()
      const [item] = next.splice(index, 1)
      next.splice(target, 0, item)
      patchDraft({ columns: next })
    }
    const removeColumn = index => patchDraft({ columns: columns.filter((_, i) => i !== index) })
    const addColumn = () => patchDraft({ columns: [...columns, extractEmptyColumn()] })
    const renderManualRules = (column, index) => {
      const config = extractColumnConfig(column)
      const dataType = column.dataType || 'TEXT'
      const updateValue = key => event => {
        const raw = event.target.value.trim(), next = { ...extractColumnConfig(columns[index]) }
        if (raw === '') delete next[key]
        else if (['DATE', 'DATETIME'].includes(dataType)) next[key] = raw
        else next[key] = Number.isFinite(Number(raw)) ? Number(raw) : raw
        patchColumn(index, { validationConfig: next })
      }
      const updateLength = key => event => {
        const raw = event.target.value.trim(), next = { ...extractColumnConfig(columns[index]) }
        if (raw === '') delete next[key]
        else if (Number.isSafeInteger(Number(raw)) && Number(raw) >= 0) next[key] = Number(raw)
        patchColumn(index, { validationConfig: next })
      }
      return h('div', { className: 'jd-column-editor', 'data-extract-column-manual-rules': index },
        h('div', { className: 'jd-cr-row' },
          h('select', { value: dataType, 'data-extract-column-data-type': index, 'aria-label': '人工数据类型 ' + index, onChange: event => patchColumn(index, { dataType: event.target.value }) },
            EXTRACT_MANUAL_TYPES.map(type => h('option', { key: type, value: type }, type))),
          h('label', null, h('input', { type: 'checkbox', checked: config.required === true, 'data-extract-column-required': index, onChange: event => patchConfig(index, { required: event.target.checked }) }), '必填'),
          h('input', { type: 'text', value: config.min_value ?? '', placeholder: dataType === 'DATE' ? 'min YYYY-MM-DD' : 'min_value', 'data-extract-column-min-value': index, onChange: updateValue('min_value') }),
          h('input', { type: 'text', value: config.max_value ?? '', placeholder: dataType === 'DATE' ? 'max YYYY-MM-DD' : 'max_value', 'data-extract-column-max-value': index, onChange: updateValue('max_value') })),
        h('div', { className: 'jd-cr-row' },
          h('input', { type: 'text', value: config.min_length ?? '', placeholder: 'min_length', 'data-extract-column-min-length': index, onChange: updateLength('min_length') }),
          h('input', { type: 'text', value: config.max_length ?? '', placeholder: 'max_length', 'data-extract-column-max-length': index, onChange: updateLength('max_length') }),
          h('input', { type: 'text', value: Array.isArray(config.choices) ? config.choices.join(', ') : '', placeholder: 'choices（逗号分隔，CHOICE/MULTI_CHOICE 必填）', 'data-extract-column-choices': index, onChange: event => { const next = { ...extractColumnConfig(columns[index]) }; const list = event.target.value.split(/[,，]/).map(item => item.trim()).filter(Boolean); if (list.length) next.choices = list; else delete next.choices; patchColumn(index, { validationConfig: next }) } }),
          h('input', { type: 'text', value: config.regex_pattern ?? '', placeholder: 'regex_pattern（可选）', 'data-extract-column-regex': index, onChange: event => { const next = { ...extractColumnConfig(columns[index]) }; const raw = event.target.value; if (raw === '') delete next.regex_pattern; else next.regex_pattern = raw; patchColumn(index, { validationConfig: next }) } })),
        h('p', { className: 'jd-muted' }, '人工录入只经 validateManualValue 校验（模型零调用）；false/0/空串/null/缺字段区分，必填只拒 null 与缺字段；金额用精确文本或整数分。'))
    }
    const renderModelRules = (column, index) => h('div', { className: 'jd-column-editor', 'data-extract-column-model-rules': index },
      h('div', { className: 'jd-cr-row' },
        h('input', { type: 'text', value: column.query || '', placeholder: 'query 抽取问题', 'data-extract-column-query': index, onChange: event => patchColumn(index, { query: event.target.value }) }),
        h('input', { type: 'text', value: column.matchText || '', placeholder: 'match_text 精确匹配', 'data-extract-column-match-text': index, onChange: event => patchColumn(index, { matchText: event.target.value }) }),
        h('input', { type: 'text', value: column.mustContainText || '', placeholder: 'must_contain_text', 'data-extract-column-must-contain': index, onChange: event => patchColumn(index, { mustContainText: event.target.value }) }),
        h('input', { type: 'text', value: column.outputType || 'text', placeholder: 'output_type', 'data-extract-column-output-type': index, onChange: event => patchColumn(index, { outputType: event.target.value }) }),
        h('input', { type: 'text', value: column.limitToLabel || '', placeholder: 'limit_to_label', 'data-extract-column-limit-label': index, onChange: event => patchColumn(index, { limitToLabel: event.target.value }) }),
        h('label', null, h('input', { type: 'checkbox', checked: column.extractIsList === true, 'data-extract-column-is-list': index, onChange: event => patchColumn(index, { extractIsList: event.target.checked }) }), '列表 extract_is_list')),
      h('textarea', { rows: 2, value: column.instructions || '', placeholder: 'instructions（列提示/抽取要求）', 'data-extract-column-instructions': index, onChange: event => patchColumn(index, { instructions: event.target.value }) }))
    return h('section', { className: 'jd-stage', 'data-extracts-fieldset-editor': '1' },
      h('div', { className: 'jd-stage-head' },
        h('div', null,
          h('h2', null, '字段集与列定义 ', h('span', null, fieldsets.length + ' 个字段集')),
          h('p', { className: 'jd-muted' }, '模型列：query/match_text/must_contain_text/output_type/instructions/limit_to_label/extract_is_list；人工列：data_type 与 required/range/length/choice 规则。改 schema 后旧运行仍用自己的列快照。')),
        h('div', { className: 'jd-actions' },
          h('select', { value: selectedId || '', 'data-extracts-fieldset-select': '1', 'aria-label': '选择字段集', onChange: event => onSelect && onSelect(event.target.value) },
            h('option', { value: '' }, '（新建字段集）'),
            fieldsets.map(item => h('option', { key: item.id, value: item.id }, item.title + ' · ' + (item.columns || []).length + ' 列'))),
          h('button', { type: 'button', disabled: busy, 'data-extracts-fieldset-new': '1', onClick: () => onNew && onNew() }, '新建字段集'),
          h('button', { type: 'button', disabled: busy, 'data-extracts-fieldset-save': '1', onClick: () => onSave && onSave(draft) }, busy ? '保存中…' : '保存字段集'))),
      h('div', { className: 'jd-cr-row' },
        h('input', { type: 'text', value: draft.title || '', placeholder: '字段集标题', 'aria-label': '字段集标题', 'data-extracts-fieldset-title': '1', onChange: event => patchDraft({ title: event.target.value }) }),
        h('input', { type: 'text', value: draft.description || '', placeholder: '说明（可选）', 'aria-label': '字段集说明', 'data-extracts-fieldset-description': '1', onChange: event => patchDraft({ description: event.target.value }) })),
      columns.map((column, index) => {
        const type = column.type === 'manual' ? 'manual' : 'model'
        return h('article', { key: column.id || ('new-column-' + index), className: 'jd-change', 'data-extract-column': index, 'data-extract-column-type': type },
          h('div', { className: 'jd-change-meta' }, h('strong', null, '#' + index + ' ' + (column.name || '')), h('span', null, column.id ? '列 id ' + column.id : '新列')),
          h('div', { className: 'jd-cr-row' },
            h('input', { type: 'text', value: column.name || '', placeholder: '列名', 'aria-label': '列名 ' + index, 'data-extract-column-name': index, onChange: event => patchColumn(index, { name: event.target.value }) }),
            h('select', { value: type, 'data-extract-column-type-select': index, 'aria-label': '列类型 ' + index, onChange: event => patchColumn(index, { type: event.target.value, ...(event.target.value === 'manual' ? { dataType: column.dataType || 'TEXT', validationConfig: extractColumnConfig(column) } : {}) }) },
              h('option', { value: 'model' }, '模型列（Pi 回合）'), h('option', { value: 'manual' }, '人工录入列')),
            h('button', { type: 'button', disabled: busy || index === 0, 'data-extract-column-up': index, onClick: () => moveColumn(index, -1) }, '上移'),
            h('button', { type: 'button', disabled: busy || index === columns.length - 1, 'data-extract-column-down': index, onClick: () => moveColumn(index, 1) }, '下移'),
            h('button', { type: 'button', disabled: busy, 'data-extract-column-remove': index, onClick: () => removeColumn(index) }, '删除列')),
          type === 'manual' ? renderManualRules(column, index) : renderModelRules(column, index))
      }),
      h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy, 'data-extract-column-add': '1', onClick: addColumn }, '新增列')),
      error ? h('p', { className: 'jd-error', role: 'alert', 'data-extracts-fieldset-error': '1' }, error) : null,
      notice ? h('p', { className: 'jd-notice', role: 'status', 'data-extracts-fieldset-notice': '1' }, notice) : null)
  }

  /** 人工复核队列 + 运行视图（doc×column 进度格）+ 克隆迭代三轴差异确认。 */
  function renderDatacellQueue({ run = null, runs = [], filter = 'all', busy = false, error = '', notice = '', drafts = {}, prechecks = {}, cloneAxis = 'MODEL', cloneDocIds = '', clonePreview = null, cloning = false, actor = 'local', onFilter, onSelectRun, onRefresh, onCancelRun, onRetryCell, onDraftChange, onPrecheck, onReview, onLocateSource, onCloneAxis, onCloneDocIds, onClonePreview, onCloneConfirm } = {}) {
    const cells = Array.isArray(run?.cells) ? run.cells : []
    const counts = run?.counts || {}
    const filtered = filter === 'all' ? cells : cells.filter(cell => extractReviewState(cell) === filter)
    const columns = []
    for (const cell of cells) if (cell.columnId && !columns.some(item => item.id === cell.columnId)) columns.push({ id: cell.columnId, name: cell.columnName || cell.columnId, index: cell.columnIndex })
    columns.sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    const documents = []
    for (const cell of cells) if (cell.documentId && !documents.includes(cell.documentId)) documents.push(cell.documentId)
    const cellAt = (documentId, columnId) => cells.find(cell => cell.documentId === documentId && cell.columnId === columnId)
    const locate = (cell, action, extra) => onReview && onReview(cell, action, { actor, expectedRevision: cell.expectedRevision, ...extra })
    const runView = run && h('div', { 'data-extract-run-view': '1' },
      h('div', { className: 'jd-cr-row', 'data-extract-run-summary': '1' },
        h('strong', null, run.name || run.id),
        h('span', { 'data-extract-run-status': run.status }, '状态 ' + run.status),
        h('span', { 'data-extract-run-counts': '1' }, Object.entries(counts).filter(([key]) => key !== 'total').map(([key, value]) => key + '=' + value).join(' · ')),
        h('span', { className: 'jd-muted' }, '父运行 ' + (run.parentRunId || '（根）') + ' · 迭代轴 ' + (run.axis || '—') + ' · 模型快照 ' + (run.modelSnapshot?.model || '—'))),
      h('div', { className: 'jd-actions' },
        h('button', { type: 'button', disabled: busy || ['completed', 'cancelled'].includes(run.status), 'data-extract-run-cancel': '1', onClick: () => onCancelRun && onCancelRun(run.id) }, '取消运行'),
        h('button', { type: 'button', disabled: busy, 'data-extract-run-refresh': '1', onClick: () => onRefresh && onRefresh(run.id) }, '刷新进度')),
      h('div', { className: 'jd-matrix-table-wrap', 'data-extract-progress-grid': '1' },
        h('table', { className: 'jd-matrix-table' },
          h('thead', null, h('tr', null, h('th', null, '文书 / 列'), columns.map(column => h('th', { key: column.id }, column.name)))),
          h('tbody', null, documents.map(documentId => h('tr', { key: documentId, 'data-extract-progress-row': documentId },
            h('th', null, documentId + ' · r' + (cellAt(documentId, columns[0]?.id)?.sourceRevision ?? '—')),
            columns.map(column => {
              const cell = cellAt(documentId, column.id)
              if (!cell) return h('td', { key: column.id, 'data-extract-progress-cell': documentId + ':' + column.id }, '—')
              const state = extractReviewState(cell)
              return h('td', { key: column.id, 'data-extract-progress-cell': cell.id, 'data-extract-progress-status': cell.status, 'data-extract-progress-review': state },
                h('div', null, cell.status + ' / ' + state),
                h('small', { className: 'jd-muted' }, extractFormatValue(cell.hasCorrected ? cell.correctedData : cell.data, cell.hasCorrected || cell.hasData)),
                cell.sources?.length ? h('small', { className: 'jd-muted', 'data-extract-progress-sources': cell.sources.length }, '来源 ' + cell.sources.length + (cell.sourceVerified ? ' 已核实' : ' 未核实')) : null,
                cell.llmLog?.turnId ? h('small', { className: 'jd-muted', 'data-extract-progress-turn': cell.llmLog.turnId }, 'turn ' + cell.llmLog.turnId) : null)
            })))))),
      h('div', { 'data-datacell-queue': '1' },
        h('div', { className: 'jd-actions' }, EXTRACT_QUEUE_FILTERS.map(([key, label]) => h('button', { key, type: 'button', 'aria-pressed': filter === key ? 'true' : 'false', disabled: filter === key, 'data-datacell-filter': key, onClick: () => onFilter && onFilter(key) }, label + '（' + (key === 'all' ? cells.length : cells.filter(cell => extractReviewState(cell) === key).length) + '）'))),
        filtered.length === 0 ? h('p', { className: 'jd-muted', 'data-datacell-empty': '1' }, '该筛选下没有数据格。') : null,
        filtered.map(cell => {
          const state = extractReviewState(cell)
          const draft = drafts[cell.id]
          const precheck = prechecks[cell.id] || null
          const sources = Array.isArray(cell.sources) ? cell.sources : []
          return h('article', { key: cell.id, className: 'jd-change', 'data-datacell-cell': cell.id, 'data-datacell-status': cell.status, 'data-datacell-review-state': state, 'data-datacell-column': cell.columnName, 'data-datacell-document': cell.documentId, 'data-datacell-manual': cell.columnType === 'manual' ? '1' : '0' },
            h('div', { className: 'jd-change-meta' }, h('strong', null, cell.columnName + ' · ' + cell.documentId), h('span', null, (cell.columnType === 'manual' ? '人工列' : '模型列') + ' · r' + cell.sourceRevision + ' · ' + state + ' / ' + cell.status)),
            h('div', { className: 'jd-cr-row' },
              h('span', { 'data-datacell-original': '1' }, '原值：' + extractFormatValue(cell.data, cell.hasData)),
              h('span', { 'data-datacell-corrected': '1' }, '更正：' + extractFormatValue(cell.correctedData, cell.hasCorrected))),
            cell.error || cell.errorCode ? h('p', { className: 'jd-error', 'data-datacell-error': '1' }, (cell.errorCode || 'error') + '：' + (cell.error || '')) : null,
            cell.columnType !== 'manual' && ['failed', 'interrupted'].includes(cell.status) ? h('button', { type: 'button', disabled: busy, 'data-datacell-retry': cell.id, onClick: () => onRetryCell && onRetryCell(cell) }, '重试') : null,
            h('div', { 'data-datacell-sources': '1' },
              h('small', { className: 'jd-muted' }, '来源（' + (sources.length ? (cell.sourceVerified ? '已核实' : '含未核实 unverified') : '无来源') + '）'),
              sources.map((source, index) => h('div', { key: 'src-' + index, className: 'jd-cr-row', 'data-datacell-source': index, 'data-datacell-source-verified': source.verified ? '1' : '0' },
                h('span', null, (source.verified ? '已核实' : 'unverified') + ' · ' + source.documentId + ' r' + source.revision + ' · 引文「' + (source.quote || '') + '」' + (source.span ? ' · span[' + source.span.start + ',' + source.span.end + ']' : ' · span 缺失')),
                onLocateSource ? h('button', { type: 'button', 'data-datacell-locate-source': index, onClick: () => onLocateSource(cell, source) }, '定位来源') : null))),
            h('div', { className: 'jd-cr-row', 'data-datacell-llm-log': '1' },
              h('small', { className: 'jd-muted' }, '执行记录：' + (cell.llmLog?.transport || cell.llmLog?.mode || '—') + (cell.llmLog?.threadId ? ' · thread ' + cell.llmLog.threadId : '') + (cell.llmLog?.turnId ? ' · turn ' + cell.llmLog.turnId : '') + (cell.llmLog?.model ? ' · model ' + cell.llmLog.model : '') + ' · 尝试 ' + cell.attempts)),
            h('div', { className: 'jd-actions' },
              h('button', { type: 'button', disabled: busy || state === 'approved', 'aria-pressed': state === 'approved' ? 'true' : 'false', 'data-datacell-approve': cell.id, onClick: () => locate(cell, 'approve') }, state === 'approved' ? '已批准' : '批准'),
              h('button', { type: 'button', disabled: busy || state === 'rejected', 'aria-pressed': state === 'rejected' ? 'true' : 'false', 'data-datacell-reject': cell.id, onClick: () => locate(cell, 'reject', { reason: (drafts[cell.id + ':reason'] || '') }) }, state === 'rejected' ? '已拒绝' : '拒绝')),
            h('div', { className: 'jd-cr-row' },
              h('textarea', { rows: 2, value: draft ?? '', placeholder: cell.columnType === 'manual' ? '人工录入/更正（' + (cell.column?.dataType || '') + '）' : 'corrected_json 更正値', 'data-datacell-edit-input': cell.id, onChange: event => { const text = event.target.value; if (onDraftChange) onDraftChange(cell, text); if (onPrecheck) onPrecheck(cell, text) } }),
              h('button', { type: 'button', disabled: busy || Boolean(precheck && precheck.ok === false), 'data-datacell-edit': cell.id, onClick: () => locate(cell, 'edit', { value: extractParseEditValue(cell, draft ?? '') }) }, '提交更正')),
            precheck ? h('p', { className: precheck.ok ? 'jd-muted' : 'jd-error', role: precheck.ok ? undefined : 'alert', 'data-datacell-precheck': precheck.ok ? 'ok' : 'error', 'data-datacell-precheck-code': precheck.code || '' }, '预检：' + (precheck.ok ? '通过' : precheck.code + ' ' + precheck.message)) : null,
            h('div', { 'data-datacell-history': '1' },
              h('small', { className: 'jd-muted' }, '历史 ' + (cell.history || []).length + ' 条'),
              (cell.history || []).slice(-4).map((entry, index) => h('div', { key: 'hist-' + index, className: 'jd-muted' }, (entry.action || '') + ' · ' + (entry.actor || '') + ' · ' + (entry.at || '') + (entry.clearedApproval ? ' · 旧批准置待复核' : '')))))
        })))
    const clonePanel = run ? h('div', { className: 'jd-stage', 'data-extract-clone-entry': '1' },
      h('h2', null, '克隆迭代（三轴差异确认）', h('span', null, '新 run 引用父 run，不改父')),
      h('div', { className: 'jd-cr-row' },
        h('select', { value: cloneAxis, 'data-extract-clone-axis': '1', 'aria-label': '克隆轴', onChange: event => onCloneAxis && onCloneAxis(event.target.value) },
          h('option', { value: 'MODEL' }, 'MODEL：换模型快照（列/文书不变）'),
          h('option', { value: 'DOCUMENT_VERSIONS' }, 'DOCUMENT_VERSIONS：文书取当前 revision'),
          h('option', { value: 'FIELDSET' }, 'FIELDSET：克隆字段集列')),
        h('input', { type: 'text', value: cloneDocIds, placeholder: '可选：换文档集（逗号分隔 documentId）', 'data-extract-clone-docs': '1', onChange: event => onCloneDocIds && onCloneDocIds(event.target.value) }),
        h('button', { type: 'button', disabled: busy, 'data-extract-clone-preview': '1', onClick: () => onClonePreview && onClonePreview() }, '预览三轴差异'),
        h('button', { type: 'button', disabled: busy || cloning, 'data-extract-clone-confirm': '1', onClick: () => onCloneConfirm && onCloneConfirm() }, cloning ? '克隆中…' : '确认克隆')),
      h('div', { 'data-extract-clone-diff': '1' },
        h('span', { 'data-extract-clone-diff-fieldset': clonePreview?.fieldsetChanged ? '1' : '0' }, '字段集：' + (clonePreview?.fieldsetChanged ? '克隆新字段集（列覆盖）' : '同父字段集快照')),
        h('span', { 'data-extract-clone-diff-model': clonePreview?.modelChanged ? '1' : '0' }, '模型：' + (clonePreview?.modelChanged ? '新模型快照' : '沿用父模型快照')),
        h('span', { 'data-extract-clone-diff-documents': clonePreview?.documentsChanged ? '1' : '0' }, '文书：' + (clonePreview?.documentsChanged ? (clonePreview?.documents?.length || 0) + ' 份新快照' : '同父文书/版本')),
        clonePreview?.fallbacks?.length ? h('span', { className: 'jd-error', 'data-extract-clone-fallbacks': clonePreview.fallbacks.length }, '版本缺失回退 ' + clonePreview.fallbacks.length + ' 份（保旧并显示）') : null,
        clonePreview?.documents?.length ? h('span', { className: 'jd-muted' }, '新文档：' + clonePreview.documents.map(item => item.documentId + '@r' + item.revision).join('、')) : null)) : null
    return h('section', { className: 'jd-stage', 'data-extracts-queue-panel': '1' },
      h('div', { className: 'jd-cr-row' },
        h('select', { value: run?.id || '', 'data-extract-run-select': '1', 'aria-label': '选择抽取运行', onChange: event => onSelectRun && onSelectRun(event.target.value) },
          h('option', { value: '' }, '选择抽取运行…'),
          runs.map(item => h('option', { key: item.id, value: item.id }, (item.name || item.id) + ' · ' + item.status + ' · ' + (item.documentIds || []).length + ' 文书'))),
        h('button', { type: 'button', disabled: busy, 'data-extract-runs-refresh': '1', onClick: () => onRefresh && onRefresh(run?.id) }, '刷新列表')),
      runView || h('p', { className: 'jd-muted', 'data-extract-no-run': '1' }, '尚未选择抽取运行。'),
      clonePanel,
      error ? h('p', { className: 'jd-error', role: 'alert', 'data-extracts-queue-error': '1' }, error) : null,
      notice ? h('p', { className: 'jd-notice', role: 'status', 'data-extracts-queue-notice': '1' }, notice) : null)
  }

  /** 抽取页：字段集编辑器 + 发起运行 + 进度格 + 人工复核队列 + 三轴克隆。 */
  function ExtractsPage({ api, current } = {}) {
    const [fieldsets, setFieldsets] = useState([])
    const [selectedFieldsetId, setSelectedFieldsetId] = useState('')
    const [draft, setDraft] = useState({ title: '', description: '', columns: [] })
    const [runs, setRuns] = useState([])
    const [selectedRunId, setSelectedRunId] = useState('')
    const [run, setRun] = useState(null)
    const [filter, setFilter] = useState('all')
    const [drafts, setDrafts] = useState({})
    const [prechecks, setPrechecks] = useState({})
    const [cloneAxis, setCloneAxis] = useState('MODEL')
    const [cloneDocIds, setCloneDocIds] = useState('')
    const [clonePreview, setClonePreview] = useState(null)
    const [newRunDocs, setNewRunDocs] = useState(current?.id || '')
    const [busy, setBusy] = useState(false)
    const [cloning, setCloning] = useState(false)
    const [fieldsetError, setFieldsetError] = useState('')
    const [fieldsetNotice, setFieldsetNotice] = useState('')
    const [queueError, setQueueError] = useState('')
    const [queueNotice, setQueueNotice] = useState('')
    const alive = useRef(true)
    useEffect(() => () => { alive.current = false }, [])
    const loadFieldsets = async () => {
      const result = await api('extracts/fieldsets')
      const list = result.fieldsets || []
      if (alive.current) setFieldsets(list)
      return list
    }
    const loadRuns = async () => {
      const result = await api('extracts/runs')
      const list = result.runs || []
      if (alive.current) setRuns(list)
      return list
    }
    const loadRun = async id => {
      if (!id) { if (alive.current) { setRun(null); setSelectedRunId('') } return null }
      const result = await api('extracts/runs/item?id=' + encodeURIComponent(id))
      if (alive.current) { setRun(result.run || null); setSelectedRunId(id) }
      return result.run
    }
    useEffect(() => {
      loadFieldsets().catch(failure => alive.current && setFieldsetError(failure.message || String(failure)))
      loadRuns().then(list => { if (list[0]) return loadRun(list[0].id) }).catch(failure => alive.current && setQueueError(failure.message || String(failure)))
    }, [])
    const selectFieldset = id => {
      setSelectedFieldsetId(id)
      const hit = (fieldsets || []).find(item => item.id === id)
      if (hit) setDraft(JSON.parse(JSON.stringify(hit))), setFieldsetError(''), setFieldsetNotice('')
      else setDraft({ title: '', description: '', columns: [] })
    }
    const newFieldset = () => { setSelectedFieldsetId(''); setDraft({ title: '', description: '', columns: [extractEmptyColumn()] }); setFieldsetError(''); setFieldsetNotice('') }
    const saveFieldset = async source => {
      setBusy(true); setFieldsetError(''); setFieldsetNotice('')
      try {
        const input = source || draft
        const payload = { title: input.title || '', description: input.description || '', columns: (input.columns || []).map(column => ({ ...column, ...(column.id ? { id: column.id } : {}) })) }
        if (selectedFieldsetId) payload.id = selectedFieldsetId
        const result = await api('extracts/fieldsets', payload)
        const saved = result.fieldset
        await loadFieldsets()
        if (alive.current) { setSelectedFieldsetId(saved.id); setDraft(JSON.parse(JSON.stringify(saved))); setFieldsetNotice('字段集已保存：' + saved.title + '（' + saved.columns.length + ' 列）') }
      } catch (failure) { if (alive.current) setFieldsetError(failure.message || String(failure)) }
      finally { if (alive.current) setBusy(false) }
    }
    const startRun = async () => {
      setBusy(true); setQueueError(''); setQueueNotice('')
      try {
        const fieldsetId = selectedFieldsetId || (draft.id || '')
        if (!fieldsetId) throw new Error('请先保存字段集')
        const documentIds = String(newRunDocs || current?.id || '').split(/[,，\s]+/).map(item => item.trim()).filter(Boolean)
        if (!documentIds.length) throw new Error('请填写要抽取的文书 id')
        const result = await api('extracts/runs', { fieldsetId, documentIds, autoStart: true })
        await loadRuns()
        if (alive.current) { setRun(result.run); setSelectedRunId(result.run.id); setQueueNotice('已创建并启动运行 ' + result.run.id) }
      } catch (failure) { if (alive.current) setQueueError(failure.message || String(failure)) }
      finally { if (alive.current) setBusy(false) }
    }
    const refreshRun = async id => {
      try { await loadRun(id || selectedRunId); await loadRuns() }
      catch (failure) { if (alive.current) setQueueError(failure.message || String(failure)) }
    }
    const cancelRun = async id => {
      setBusy(true); setQueueError(''); setQueueNotice('')
      try {
        const result = await api('extracts/runs/cancel', { runId: id, reason: 'user_cancel' })
        if (alive.current) { if (result.run) setRun(result.run); setQueueNotice('运行已取消：interrupted ' + (result.interrupted || 0) + ' 格，未跑格保持未跑') }
        await loadRuns()
      } catch (failure) { if (alive.current) setQueueError(failure.message || String(failure)) }
      finally { if (alive.current) setBusy(false) }
    }
    const retryCell = async cell => {
      setBusy(true); setQueueError(''); setQueueNotice('')
      try {
        const result = await api('extracts/cells/retry', { cellId: cell.id })
        if (alive.current) { if (result.run) setRun(result.run); setQueueNotice('已重试单元格 ' + cell.id + '：' + (result.cell?.status || '')) }
        await loadRuns()
      } catch (failure) { if (alive.current) setQueueError(failure.message || String(failure)) }
      finally { if (alive.current) setBusy(false) }
    }
    const changeDraft = (cell, text) => {
      setDrafts(previous => ({ ...previous, [cell.id]: text }))
      const check = extractPrecheck(cell, text)
      setPrechecks(previous => { const next = { ...previous }; if (check) next[cell.id] = check; else delete next[cell.id]; return next })
    }
    const precheckCell = (cell, text) => {
      const check = extractPrecheck(cell, text)
      setPrechecks(previous => { const next = { ...previous }; if (check) next[cell.id] = check; else delete next[cell.id]; return next })
    }
    const review = async (cell, action, payload) => {
      setQueueError(''); setQueueNotice('')
      const body = { cellId: cell.id, action, actor: payload.actor || 'local', expectedRevision: payload.expectedRevision, ...payload }
      if (action === 'edit' && cell.columnType === 'manual') {
        const check = validateManualValue(cell.column || {}, body.value)
        setPrechecks(previous => ({ ...previous, [cell.id]: check }))
        if (!check.ok) { setQueueError('预检拒绝 ' + check.code + '：' + check.message); return }
      }
      setBusy(true)
      try {
        const result = await api('extracts/cells/review', body)
        if (alive.current) {
          setQueueNotice('复核已记录：' + action + '（' + (result.cell?.approvedBy || result.cell?.rejectedBy || result.cell?.reviewAction || '') + '）')
          setDrafts(previous => { const next = { ...previous }; delete next[cell.id]; return next })
          setPrechecks(previous => { const next = { ...previous }; delete next[cell.id]; return next })
        }
        await loadRun(selectedRunId)
        await loadRuns()
      } catch (failure) { if (alive.current) setQueueError(failure.message || String(failure)) }
      finally { if (alive.current) setBusy(false) }
    }
    const locateSource = (cell, source) => {
      setQueueNotice('来源定位：' + source.documentId + ' r' + source.revision + (source.span ? ' · 段 [' + source.span.start + ',' + source.span.end + ']' : ' · 缺 span') + ' · 引文「' + (source.quote || '') + '」' + (source.verified ? '（已核实）' : '（未核实 unverified）'))
    }
    const previewClone = () => {
      if (!run) return
      const ids = String(cloneDocIds || '').split(/[,，\s]+/).map(item => item.trim()).filter(Boolean)
      setClonePreview({
        axis: cloneAxis,
        fieldsetChanged: cloneAxis === 'FIELDSET',
        modelChanged: cloneAxis === 'MODEL',
        documentsChanged: ids.length > 0 || cloneAxis === 'DOCUMENT_VERSIONS',
        documents: ids.length ? ids.map(id => ({ documentId: id, revision: 'current' })) : (run.documents || []).map(doc => ({ documentId: doc.documentId, revision: cloneAxis === 'DOCUMENT_VERSIONS' ? 'current' : doc.revision })),
        fallbacks: [],
      })
    }
    const confirmClone = async () => {
      if (!run) return
      setCloning(true); setQueueError(''); setQueueNotice('')
      try {
        const ids = String(cloneDocIds || '').split(/[,，\s]+/).map(item => item.trim()).filter(Boolean)
        const body = { sourceRunId: run.id, axis: cloneAxis, ...(ids.length ? { documentIds: ids } : {}) }
        const result = await api('extracts/runs/clone', body)
        if (alive.current) {
          setRun(result.run); setSelectedRunId(result.run.id)
          setClonePreview({ axis: result.axis, fieldsetChanged: Boolean(result.diffs?.fieldset), modelChanged: Boolean(result.diffs?.model), documentsChanged: Boolean(result.diffs?.documents), documents: result.run.documents || [], fallbacks: result.fallbacks || [] })
          setQueueNotice('已克隆迭代：' + result.axis + ' 轴新 run ' + result.run.id + '；父 run 未修改' + (result.fallbacks?.length ? '（版本缺失回退 ' + result.fallbacks.length + ' 份）' : ''))
        }
        await loadRuns()
      } catch (failure) { if (alive.current) setQueueError(failure.message || String(failure)) }
      finally { if (alive.current) setCloning(false) }
    }
    return h('section', { className: 'jd-stage', 'data-extracts-page': '1' },
      h('h2', null, '字段集抽取与人工复核', h('span', null, '字段集 → doc×column 运行 → 人工复核 → 克隆迭代')),
      renderFieldsetEditor({ fieldsets, selectedId: selectedFieldsetId, draft, busy, error: fieldsetError, notice: fieldsetNotice, onSelect: selectFieldset, onNew: newFieldset, onSave: saveFieldset, onDraft: setDraft }),
      h('div', { className: 'jd-cr-row', 'data-extract-run-create': '1' },
        h('input', { type: 'text', value: newRunDocs, placeholder: '要抽取的文书 id（逗号分隔；缺省当前文书）', 'data-extract-run-docs': '1', onChange: event => setNewRunDocs(event.target.value) }),
        h('button', { type: 'button', disabled: busy || (!selectedFieldsetId && !draft.id), 'data-extract-run-start': '1', onClick: startRun }, '发起抽取运行')),
      renderDatacellQueue({
        run, runs, filter, busy, error: queueError, notice: queueNotice, drafts, prechecks, cloneAxis, cloneDocIds, clonePreview, cloning, actor: 'local',
        onFilter: setFilter, onSelectRun: id => loadRun(id).catch(failure => setQueueError(failure.message || String(failure))),
        onRefresh: refreshRun, onCancelRun: cancelRun, onRetryCell: retryCell,
        onDraftChange: changeDraft, onPrecheck: precheckCell, onReview: review, onLocateSource: locateSource,
        onCloneAxis: value => { setCloneAxis(value); setClonePreview(null) }, onCloneDocIds: value => { setCloneDocIds(value); setClonePreview(null) },
        onClonePreview: previewClone, onCloneConfirm: confirmClone,
      }))
  }

  const css = `.jd-page{padding:20px 24px;color:var(--ds-text);font:inherit;box-sizing:border-box;height:100%;display:flex;flex-direction:column;min-height:0}.jd-header{display:flex;align-items:start;justify-content:space-between;gap:16px}.jd-header h1{font-size:22px;font-weight:600;margin:0 0 8px}.jd-header p,.jd-muted{font-size:13px;color:var(--ds-text-muted);line-height:1.6}.jd-actions{display:flex;gap:8px;flex-wrap:wrap}.jd-page>header button,.jd-document-picker button,.jd-review button{font:inherit;font-size:13px;padding:7px 12px;border:1px solid var(--ds-border);border-radius:5px;background:var(--ds-surface-card);color:var(--ds-text);cursor:pointer}.jd-page button:disabled{opacity:.5;cursor:default}.jd-page :focus-visible{outline:2px solid var(--ds-accent);outline-offset:2px}.jd-document-picker{display:flex;gap:12px;align-items:center;margin:12px 0 16px;font-size:13px}.jd-document-picker select{font:inherit;max-width:320px;padding:7px;background:var(--ds-surface-card);color:var(--ds-text);border:1px solid var(--ds-border);border-radius:5px}.jd-workspace{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:20px;flex:1;min-height:480px}.jd-document{min-width:0;display:flex;flex-direction:column;min-height:0;background:#eceef0;border:1px solid var(--ds-border);border-radius:6px;overflow:hidden}.jd-toolbar{background:#fff;z-index:2;color:#202124}.jd-editor{height:100%;flex:1;min-height:440px;color:#202124;overflow:auto}.jd-onlyoffice{width:100%;height:100%;min-height:600px;border:0}.jd-review{overflow:auto;min-width:0}.jd-review h2{font-size:16px;margin:0 0 8px}.jd-review h2 span{font-size:12px;color:var(--ds-text-muted);margin-left:6px}.jd-change{border:1px solid var(--ds-border);border-radius:6px;padding:12px;margin:12px 0;font-size:13px;line-height:1.6;overflow-wrap:anywhere}.jd-change-meta{display:flex;justify-content:space-between;gap:8px;margin-bottom:8px}.jd-change-meta span,.jd-change small,.jd-change-loc{color:var(--ds-text-muted);font-size:12px}.jd-change-loc{margin:-4px 0 8px}.jd-change p{white-space:pre-wrap;margin:3px 0 10px}.jd-before p{color:#a13f3f}.jd-after p{color:#277244}.jd-error,.jd-notice{font-size:13px;padding:10px 12px;margin:0 0 12px;background:var(--ds-surface-subtle);border-left:3px solid var(--ds-danger)}.jd-notice{border-color:var(--ds-accent)}.jd-review summary{cursor:pointer;font-size:13px}.jd-review details .jd-change{opacity:.8}@media(max-width:900px){.jd-page{padding:16px}.jd-workspace{grid-template-columns:minmax(0,1fr)}.jd-review{max-height:320px}.jd-header{flex-wrap:wrap}.jd-document-picker{flex-wrap:wrap}}.jd-stage{margin:0 0 16px;border:1px solid var(--ds-border);border-radius:6px;padding:12px 14px;font-size:13px;line-height:1.6}.jd-stage h2{font-size:15px;margin:10px 0 6px}.jd-stage h2 span{font-size:12px;color:var(--ds-text-muted);margin-left:6px}.jd-stage-head{display:flex;align-items:start;justify-content:space-between;gap:12px}.jd-stage button{font:inherit;font-size:13px;padding:7px 12px;border:1px solid var(--ds-border);border-radius:5px;background:var(--ds-surface-card);color:var(--ds-text);cursor:pointer}.jd-stage .jd-change{margin:8px 0}.jd-office{display:flex;align-items:center;gap:10px;flex-wrap:wrap;border-left:3px solid var(--ds-danger);background:var(--ds-surface-subtle);padding:8px 10px;margin:0 0 10px}.jd-annotation-canvas{position:relative;display:inline-block;max-width:100%}.jd-annotation-canvas img{max-width:100%;cursor:crosshair;user-select:none;border:1px solid var(--ds-border)}.jd-annotation-box{position:absolute;border:2px solid var(--ds-accent);background:color-mix(in srgb,var(--ds-accent) 18%,transparent);pointer-events:none}.jd-annotation-region img{max-width:100%;border:1px solid var(--ds-border)}.jd-snapshot-row{display:flex;justify-content:space-between;gap:8px;font-size:12px;padding:2px 0}.jd-decision-accepted{color:#277244}.jd-decision-rejected{color:#a13f3f}.jd-decision-pending{color:var(--ds-text-muted)}.jd-cr-row{display:flex;align-items:center;gap:8px;font-size:13px;flex-wrap:wrap;margin:4px 0}.jd-cr-row input,.jd-cr-row select{font:inherit;font-size:13px;padding:5px 8px;background:var(--ds-surface-card);color:var(--ds-text);border:1px solid var(--ds-border);border-radius:4px;max-width:220px}.jd-neg-chip{display:inline-block;padding:2px 8px;border-radius:10px;font-size:12px;border:1px solid var(--ds-border)}.jd-neg-proposed{background:#FFF7E0;border-color:#E0C97F}.jd-neg-agreed{background:#E6F4EA;border-color:#7FA98B}.jd-neg-rejected{background:#FDECEA;border-color:#D99A94}.jd-neg-parked{background:#EEF0F3;border-color:#AAB2BD}.jd-neg-suggested{outline:2px dashed #E0C97F;outline-offset:1px}.jd-neg-confirmed{outline:2px solid #7FA98B;outline-offset:1px}.jd-matrix-table-wrap{max-height:420px;overflow:auto;margin:8px 0}.jd-matrix-table{border-collapse:collapse;width:100%;font-size:12px}.jd-matrix-table th,.jd-matrix-table td{border:1px solid var(--ds-border);padding:4px 6px;vertical-align:top;white-space:pre-wrap;overflow-wrap:anywhere}.jd-matrix-table th{position:sticky;top:0;background:var(--ds-surface-card)}.jd-column-editor input,.jd-column-editor select,.jd-column-editor textarea{font:inherit;font-size:12px;margin:2px 4px 2px 0;background:var(--ds-surface-card);color:var(--ds-text);border:1px solid var(--ds-border);border-radius:4px}.jd-column-editor textarea{width:100%}.jd-matrix-cell-stale{background:#FFF7E0}.mc-cell{position:relative;font-size:12px;line-height:1.5}.mc-cell-row{display:flex;align-items:center;gap:6px;min-height:24px;cursor:pointer;padding:2px 4px;border-radius:4px}.mc-cell-row:hover{background:var(--ds-surface-subtle)}.mc-cell-collapsed{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.mc-flag{display:inline-flex;align-items:center;gap:2px;font-size:10px;padding:1px 5px;border-radius:9px;border:1px solid transparent;flex:none}.mc-flag-green{background:#E6F4EA;border-color:#7FA98B;color:#1F5E35}.mc-flag-grey{background:#EEF0F3;border-color:#AAB2BD;color:#4A5563}.mc-flag-yellow{background:#FFF7E0;border-color:#E0C97F;color:#6E5510}.mc-flag-red{background:#FDECEA;border-color:#D99A94;color:#8E2620}.mc-flag-label{font-weight:600}.mc-cell-overlay{position:absolute;left:0;top:0;z-index:50;min-width:260px;max-width:520px;background:var(--ds-surface-card);border:1px solid var(--ds-border);border-radius:5px;box-shadow:0 6px 18px rgba(0,0,0,.14)}.mc-cell-overlay-body{position:relative;padding:8px 12px 8px 8px;max-height:320px;overflow:auto}.mc-cell-overlay-footer{display:flex;justify-content:flex-end;padding:4px 8px;border-top:1px solid var(--ds-border)}.mc-see-details{display:inline-flex;align-items:center;gap:4px;font:inherit;font-size:11px;background:transparent;border:0;color:var(--ds-text-muted);cursor:pointer}.mc-expand-icon{width:12px;height:12px}.mc-pill{display:inline-block;padding:1px 6px;border-radius:9px;font-size:10px;font-weight:600;line-height:1.4;margin:0 2px}.mc-pill-yes{background:#E6F4EA;color:#1F5E35}.mc-pill-no{background:#FDECEA;color:#8E2620}.mc-pill-muted{background:#EEF0F3;color:#4A5563}.mc-pill-currency{background:#E8F0FE;color:#1B4B9A}.mc-pill-tag-0{background:#E8F0FE;color:#1B4B9A}.mc-pill-tag-1{background:#F3E8FD;color:#5B2A86}.mc-pill-tag-2{background:#FDE8F1;color:#8E2663}.mc-pill-tag-3{background:#FFF0E0;color:#8A4A12}.mc-pill-tag-4{background:#E0F5F2;color:#1F6057}.mc-pill-tag-5{background:#FFF7E0;color:#6E5510}.mc-pill-tag-6{background:#E8E9FD;color:#33347E}.mc-pill-tag-7{background:#FDE8E8;color:#8E2620}.mc-citation-marker{display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;border-radius:50%;background:#E3E6EA;color:#3C4652;font-size:9px;font-weight:600;margin:0 2px;vertical-align:super;cursor:pointer}.mc-citation-marker:hover{background:#CDD2D8}.mc-md-p{margin:0 0 4px}.mc-md-ul{list-style:disc;padding-left:16px;margin:2px 0}.mc-md-ol{list-style:decimal;padding-left:16px;margin:2px 0}.mc-md-code{background:#EEF0F3;padding:1px 3px;border-radius:3px;font-family:ui-monospace,monospace;font-size:11px}.mc-md-link{color:#1B4B9A;text-decoration:underline}.mc-cell-generating .mc-skeleton,.mc-skeleton{height:14px;width:100%;border-radius:4px;background:#EEF0F3;animation:mc-pulse 1.4s ease-in-out infinite}@keyframes mc-pulse{0%,100%{opacity:1}50%{opacity:.45}}.mc-cell-error{display:flex;align-items:center;gap:4px;color:#8E2620}.mc-error-icon{width:14px;height:14px}.mc-cell-pending,.mc-cell-empty{min-height:18px}.mc-verification{font-size:10px;padding:1px 5px;border-radius:4px;border:1px solid var(--ds-border);color:var(--ds-text-muted);flex:none}.mc-verification-needs_review{background:#FFF7E0;border-color:#E0C97F;color:#6E5510}.mc-verification-ok{background:#E6F4EA;border-color:#7FA98B;color:#1F5E35}.mc-reasoning{margin-top:6px;font-size:11px;color:var(--ds-text-muted)}.mc-reasoning summary{cursor:pointer}.mc-stale{color:#8E2620}.mc-cell-citations-row{margin-top:4px}.jd-matrix-chat{margin-top:10px;border:1px solid var(--ds-border);border-radius:6px;padding:10px 12px}.jd-chat-ref{font:inherit;font-size:11px;padding:1px 5px;margin:0 2px;border-radius:8px;background:#E8F0FE;color:#1B4B9A;border:1px solid #B9CDF5;cursor:pointer}.jd-chat-ref-stale{background:#FFF7E0;border-color:#E0C97F;color:#6E5510}.jd-matrix-cell-located{outline:2px solid var(--ds-accent);outline-offset:-2px}.jd-matrix-cell-regen{font:inherit;font-size:10px;padding:1px 5px;margin-top:3px;border:1px solid var(--ds-border);border-radius:4px;background:var(--ds-surface-card);color:var(--ds-text);cursor:pointer}`
  /* P12-W21（A0386/A0373/A0459/A0509/A0534/A0913）：标签词表/文件夹树/命名预览/打标规则/维护面板五组渲染函数 */
  function renderLabelManager(props = {}) {
    const { labels = [], labelsets = [], candidates = [], query = '', onQuery, onSelect, onCreate, onSetDefault, onDisable } = props
    return h('section', { className: 'jd-w21-labels', 'data-label-manager': '1' },
      h('h3', null, '标签词表管理（四类型）'),
      h('div', { className: 'jd-cr-row' }, labelsets.map(ls =>
        h('button', { key: ls.id, type: 'button', onClick: () => onSetDefault?.(ls.id) }, ls.name + (ls.isDefault ? '（默认）' : '')))),
      h('div', { className: 'jd-cr-row' },
        h('input', { type: 'text', value: query, placeholder: '输入关键词搜索候选标签', onChange: e => onQuery?.(e.target.value) }),
        h('button', { type: 'button', onClick: () => onCreate?.(query) }, '新建标签')),
      h('ul', null, candidates.map(c => h('li', { key: c.id }, h('button', { type: 'button', onClick: () => onSelect?.(c) }, c.text)))),
      h('ul', null, labels.map(l => h('li', { key: l.id }, `${l.type}: ${l.text}${l.disabled ? '（已停用）' : ''}`, !l.readonly && h('button', { type: 'button', onClick: () => onDisable?.(l.id) }, '停用')))))
  }
  function renderFolderTree(props = {}) {
    const { folders = [], error = '', onCreate, onMove, onDelete } = props
    return h('section', { className: 'jd-w21-folders', 'data-folder-tree': '1' },
      h('h3', null, '文件夹树'),
      error && h('p', { role: 'alert' }, error),
      h('button', { type: 'button', onClick: () => onCreate?.() }, '新建文件夹'),
      h('ul', null, folders.map(f => h('li', { key: f.id }, `${f.name}（${f.docCount || 0}）`,
        h('button', { type: 'button', onClick: () => onMove?.(f.id) }, '移动'),
        h('button', { type: 'button', onClick: () => onDelete?.(f.id, 'only_folder') }, '仅删夹'),
        h('button', { type: 'button', onClick: () => onDelete?.(f.id, 'subtree_trash') }, '整树入回收站')))))
  }
  function renderNamingPreview(props = {}) {
    const { items = [], onApply } = props
    return h('section', { className: 'jd-w21-naming', 'data-naming-preview': '1' },
      h('h3', null, '命名模板预览'),
      h('table', null,
        h('thead', null, h('tr', null, h('th', null, '原名'), h('th', null, '新名'), h('th', null, '缺失字段'), h('th', null, '冲突'))),
        h('tbody', null, items.map((it, i) => h('tr', { key: it.id || i },
          h('td', null, it.oldName), h('td', null, it.newName),
          h('td', null, (it.missing || []).join(', ') || '—'),
          h('td', null, it.conflict ? '重名冲突' : '正常'))))),
      h('button', { type: 'button', onClick: () => onApply?.(items) }, '确认套用命名'))
  }
  function renderTagRuleEditor(props = {}) {
    const { rules = [], previewItems = [], onToggle, onRunPreview, onApply } = props
    return h('section', { className: 'jd-w21-tag-rules', 'data-tag-rule-editor': '1' },
      h('h3', null, '自动打标规则'),
      h('ul', null, rules.map(r => h('li', { key: r.id }, `${r.name}（${r.enabled ? '启用' : '关闭'}）`,
        h('button', { type: 'button', onClick: () => onToggle?.(r.id) }, r.enabled ? '关闭' : '启用')))),
      h('button', { type: 'button', onClick: () => onRunPreview?.() }, '规则预览'),
      h('button', { type: 'button', onClick: () => onApply?.() }, '批量重跑'),
      h('ul', null, previewItems.map((p, i) => h('li', { key: p.docId || i }, JSON.stringify(p.decisions?.map(d => ({ id: d.ruleId, status: d.status })))))))
  }
  function renderMaintenancePanel(props = {}) {
    const { candidates = [], onGenerate, onCancel, onApply } = props
    return h('section', { className: 'jd-w21-maintenance', 'data-maintenance-panel': '1' },
      h('h3', null, '语料维护（目录/摘要/描述）'),
      h('button', { type: 'button', onClick: () => onGenerate?.('summary') }, '生成摘要候选'),
      h('button', { type: 'button', onClick: () => onCancel?.() }, '取消'),
      h('ul', null, candidates.map(c => h('li', { key: c.id }, `${c.kind}（r${c.sourceRevision}）：${String(c.content || '').slice(0, 60)}`,
        c.status === 'candidate' && h('button', { type: 'button', onClick: () => onApply?.(c.id) }, 'Apply')))))
  }
  function renderInterviewPanel(props = {}) {
    const { interview, onAnswer, onSkip, onCancel, onComplete } = props
    const fields = interview?.fields || []
    const collected = interview?.collectedValues || {}
    const missing = interview?.missingRequired || []
    const canGenerate = interview?.status === 'active' && missing.length === 0
    return h('section', { className: 'jd-w52-interview', 'data-interview-panel': interview?.chatId || '' },
      h('h3', null, `模板访谈问卷（${interview?.templateName || '未启动'}）`),
      interview?.status && h('p', { 'data-interview-status': interview.status }, `状态：${interview.status}`),
      h('ul', null, fields.map((f) => h('li', { key: f.id },
        `${f.label}${f.required ? ' *' : '（可选）'}：${collected[f.id] ?? '—'}`))),
      missing.length > 0 && h('p', { 'data-interview-missing': missing.map((m) => m.id).join(','), role: 'alert' },
        `缺少必填项：${missing.map((m) => m.label).join('、')}`),
      interview?.nextQuestion && h('p', null, interview.nextQuestion),
      h('div', { style: { display: 'flex', gap: 8 } },
        h('button', { type: 'button', onClick: () => onAnswer?.() }, '提交答复'),
        h('button', { type: 'button', disabled: interview?.nextField?.required === true, onClick: () => onSkip?.() }, '跳过可选'),
        h('button', { type: 'button', onClick: () => onCancel?.() }, '取消（保留已收字段）'),
        h('button', { type: 'button', disabled: !canGenerate, onClick: () => onComplete?.() }, '生成文书')))
  }
  function renderDraftsPanel(props = {}) {
    const { draft, dirtyAnswers, conflict, onSave, onReload, onPublish } = props
    return h('section', { className: 'jd-w52-drafts', 'data-drafts-panel': draft?.id || '' },
      h('h3', null, `草稿会话（r${draft?.revision ?? 0}）`),
      conflict && h('p', { 'data-draft-conflict': '1', role: 'alert' },
        '草稿已在另一窗口修改（409），本地未保存输入已保留，请刷新对照后再提交。'),
      dirtyAnswers && h('pre', { 'data-draft-dirty': '1' }, JSON.stringify(dirtyAnswers, null, 2)),
      draft?.status === 'published' && h('p', { 'data-draft-published': draft.publishedTemplateId || '' },
        `已发布共享模板：${draft.publishedTemplateId} — ${draft.description || ''}`),
      h('div', { style: { display: 'flex', gap: 8 } },
        h('button', { type: 'button', onClick: () => onSave?.(dirtyAnswers) }, '保存草稿'),
        h('button', { type: 'button', onClick: () => onReload?.() }, '刷新对照'),
        h('button', { type: 'button', disabled: draft?.status === 'published', onClick: () => onPublish?.() }, '发布为共享模板')))
  }
  /* ── P02-W03：模板树 / 占位符目录 / 33 类合同子类选择器（仅追加导出，不动前包函数）── */
  function renderTemplateTree(props = {}) {
    const { tree = { folders: [], templates: [] }, selectedPath = '', onSelect, onMove, onClone, onDelete, onRestore } = props
    const renderNode = (node, depth = 0) => h('div', { key: 'f:' + node.path, 'data-template-folder': node.path, style: { paddingLeft: depth * 12 } },
      node.path && h('button', { type: 'button', 'aria-pressed': selectedPath === node.path, onClick: () => onSelect?.(node.path) }, node.name),
      (node.templates || []).map((tpl) => h('div', { key: tpl.id, 'data-template-id': tpl.id },
        h('span', null, tpl.name + (tpl.source_missing ? '（缺原件）' : '')),
        onClone && h('button', { type: 'button', onClick: () => onClone(tpl) }, '克隆'),
        onMove && h('button', { type: 'button', onClick: () => onMove(tpl) }, '移动'),
        onDelete && h('button', { type: 'button', onClick: () => onDelete(tpl) }, '删除'),
        onRestore && tpl.deleted_at && h('button', { type: 'button', onClick: () => onRestore(tpl) }, '恢复'))),
      (node.folders || []).map((child) => renderNode(child, depth + 1)))
    return h('section', { className: 'jd-w03-template-tree', 'data-p02-w03-template-tree': '1' },
      h('h3', null, '模板目录树'),
      renderNode(tree, 0))
  }
  function renderPlaceholderCatalog(props = {}) {
    const { items = [], query = '', activeGroup = '', onQuery, onSelectGroup, onInsert } = props
    const q = String(query || '').trim().toLowerCase()
    const filtered = items.filter((item) => {
      if (activeGroup && item.category !== activeGroup) return false
      if (!q) return true
      return String(item.label || item.key).toLowerCase().includes(q) || String(item.key).toLowerCase().includes(q)
    })
    const groups = [...new Set(items.map((item) => item.category).filter(Boolean))]
    return h('section', { className: 'jd-w03-placeholder-catalog', 'data-p02-w03-placeholder-catalog': '1' },
      h('h3', null, '占位符目录'),
      h('input', { 'aria-label': '搜索占位符', value: query, onChange: (e) => onQuery?.(e.target.value), placeholder: '按中文标签或 key 搜索' }),
      h('div', null, groups.map((g) => h('button', { key: g, type: 'button', 'aria-pressed': activeGroup === g, onClick: () => onSelectGroup?.(activeGroup === g ? '' : g) }, g))),
      h('ul', null, filtered.map((item) => h('li', { key: item.key, 'data-placeholder-key': item.key },
        h('button', { type: 'button', onClick: () => onInsert?.(`{{${item.key}}}`), onDoubleClick: () => onInsert?.(`{{${item.key}}}`) }, (item.label || item.key) + ' · ' + item.key)))))
  }
  function renderSubtypePicker(props = {}) {
    const { items = [], value = '', onChange } = props
    return h('section', { className: 'jd-w03-subtype-picker', 'data-p02-w03-subtype-picker': '1' },
      h('h3', null, '33 类典型合同目录'),
      h('select', { 'aria-label': '合同子类', value, onChange: (e) => onChange?.(e.target.value) },
        h('option', { value: '' }, '请选择合同类型'),
        items.map((item) => h('option', { key: item.docType, value: item.docType, disabled: !item.available },
          item.label + (item.available ? `（${item.templateCount} 份可用）` : '（缺本机模板）')))))
  }
  /* ── P12-W22（A0041/K0568/A0045/A0709）：跨案转移复制、模板资产 ZIP、内置工作流选择与保密标签三行 ── */
  function renderTransferAction(props = {}) {
    const { documentId = '', currentCaseId = '', cases = [], onTransfer, result = null, error = '', busy = false } = props
    const [targetCaseId, setTargetCaseId] = useState('')
    const [mode, setMode] = useState(currentCaseId ? 'copy' : 'move')
    return h('div', { className: 'jd-w22-transfer', 'data-p12-w22-transfer': '1', style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
      h('select', { 'aria-label': '目标事项', value: targetCaseId, onChange: (e) => setTargetCaseId(e.target.value) },
        h('option', { value: '' }, '选择目标事项'),
        cases.map((c) => h('option', { key: c.id, value: c.id }, c.title || c.id))),
      h('select', { 'aria-label': '转移方式', value: mode, onChange: (e) => setMode(e.target.value) },
        h('option', { value: 'move' }, '移入事项（move）'),
        h('option', { value: 'copy' }, '复制到他案（copy）')),
      h('button', { type: 'button', disabled: busy || !documentId || !targetCaseId, onClick: () => onTransfer?.({ documentId, targetCaseId, mode }) },
        mode === 'copy' ? '复制到目标事项' : '移入事项'),
      result && h('span', { role: 'status' }, result.mode === 'copy' ? `已复制新文书 ${result.documentId} r${result.revision}（源 ${result.source_document}@r${result.source_revision}）` : `已移入 ${result.targetCaseId}`),
      error && h('span', { role: 'alert' }, error))
  }
  function renderTemplateAssetPanel(props = {}) {
    const { preview = null, imported = null, onPreview, onImport, onExport, busy = false } = props
    return h('section', { className: 'jd-w22-template-assets', 'data-p12-w22-template-assets': '1' },
      h('h3', null, '模板资产包（ZIP 导入导出）'),
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
        h('button', { type: 'button', disabled: busy, onClick: () => onPreview?.() }, '预览资产包'),
        h('button', { type: 'button', disabled: busy || !preview?.valid, onClick: () => onImport?.() }, '确认导入'),
        h('button', { type: 'button', disabled: busy, onClick: () => onExport?.() }, '导出资产包')),
      preview && h('div', { 'data-template-asset-preview': '1' },
        h('p', null, `新增 ${(preview.new || []).length} · 缺失 ${(preview.missing || []).join('、') || '无'} · 冲突 ${(preview.conflicts || []).length} · 未支持组件 ${(preview.unresolved || []).length}`)),
      imported && h('p', { role: 'status' }, `已导入模板 ${imported.template?.id || ''}`))
  }
  function renderBuiltinWorkflowPicker(props = {}) {
    const { items = [], practices = [], selectedType = '', selectedPractice = '', onType, onPractice, onSelect } = props
    return h('section', { className: 'jd-w22-builtin-workflows', 'data-p12-w22-builtin-workflows': '1' },
      h('h3', null, '内置工作流单源清单（14 项）'),
      h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 } },
        h('select', { 'aria-label': '工作流类型', value: selectedType, onChange: (e) => onType?.(e.target.value) },
          h('option', { value: '' }, '全部（assistant + tabular）'),
          h('option', { value: 'assistant' }, '助手全文（3）'),
          h('option', { value: 'tabular' }, '表格审查（11）')),
        h('select', { 'aria-label': '执业领域', value: selectedPractice, onChange: (e) => onPractice?.(e.target.value) },
          h('option', { value: '' }, '全部 19 分类'),
          practices.map((p) => h('option', { key: p, value: p }, p)))),
      items.length === 0
        ? h('p', null, '当前分类暂无内置工作流。')
        : h('ul', null, items.map((wf) => h('li', { key: wf.id },
          h('button', { type: 'button', onClick: () => onSelect?.(wf) }, `${wf.titleZh || wf.title}（${wf.type} · ${wf.practice}）`)))))
  }
  function renderWorkProductHeader(header) {
    if (!header) return null
    const lines = Array.isArray(header.lines) ? header.lines : [
      `来源：${header.sourceNote || '未登记'}`,
      `保密标记：${header.confidentiality || 'PRIVILEGED & CONFIDENTIAL'}`,
      `法律地位：${header.legalStatus || '该标记不自动成立特权，依所属法域另行判断'}`,
    ]
    return h('aside', { className: 'jd-w22-work-product-header', 'data-p12-w22-header': '1', role: 'note' },
      lines.map((line, i) => h('div', { key: i }, line)))
  }
  // ── P04-W09（A0023/A0078/A0093/A0141/A0149/A0173/R004）：双版本红线比对/历史版本对照/多文对照表 ──
  function ComparisonPanel(props = {}) {
    const { leftDoc = null, rightDoc = null, result = null, pendingWarning = '', onCompare, onSwap, onDownloadRedline, onExportXlsx, busy = false } = props
    const changes = Array.isArray(result?.changes) ? result.changes : []
    return h('section', { className: 'jd-p04-w09-comparison', 'data-p04-w09-comparison': '1', 'data-direction': result?.direction || 'original_to_revised' },
      h('h3', null, '文档比对（红线修订 · 原件字节不变）'),
      pendingWarning && h('p', { role: 'alert', 'data-pending-revisions': '1' }, pendingWarning),
      h('div', null,
        h('span', null, `左侧：${leftDoc ? `${leftDoc.title}@V${leftDoc.revision}` : '未选'} `),
        h('span', null, `右侧：${rightDoc ? `${rightDoc.title}@V${rightDoc.revision}` : '未选'}`)),
      h('div', null,
        h('button', { type: 'button', disabled: busy, onClick: () => onCompare?.() }, '开始比对'),
        h('button', { type: 'button', disabled: busy, onClick: () => onSwap?.() }, '交换方向（清空旧预览）'),
        result?.blacklineBase64 && h('button', { type: 'button', onClick: () => onDownloadRedline?.(result) }, '下载红线 DOCX'),
        changes.length > 0 && h('button', { type: 'button', onClick: () => onExportXlsx?.(result) }, '保存为对照表(XLSX)')),
      h('ul', { 'data-diff-list': '1' }, changes.map((c, i) => h('li', { key: c.diff_id || i, 'data-diff-id': c.diff_id || 'unlocated' },
        `${c.diff_id || 'unlocated'} · ${c.kind || 'modified'} · L${c.before_line ?? '-'}→L${c.after_line ?? '-'}`))))
  }
  function VersionComparePanel(props = {}) {
    const { documentId = '', versions = [], selectedLeft = null, selectedRight = null, result = null, onSelectLeft, onSelectRight, onCompare, onSwap, onDownloadRedline, busy = false } = props
    return h('section', { className: 'jd-p04-w09-version-compare', 'data-p04-w09-version-compare': '1' },
      h('h3', null, `历史版本两版对照（${documentId || '当前文书'}）`),
      h('div', null,
        h('select', { 'aria-label': '左侧版本', value: selectedLeft ?? '', onChange: (e) => onSelectLeft?.(Number(e.target.value)) },
          versions.map((v) => h('option', { key: v.revision, value: v.revision }, `V${v.revision} ${v.display_name || ''}`))),
        h('select', { 'aria-label': '右侧版本', value: selectedRight ?? '', onChange: (e) => onSelectRight?.(Number(e.target.value)) },
          versions.map((v) => h('option', { key: v.revision, value: v.revision }, `V${v.revision} ${v.display_name || ''}`)))),
      ComparisonPanel({ leftDoc: selectedLeft ? { title: documentId, revision: selectedLeft } : null, rightDoc: selectedRight ? { title: documentId, revision: selectedRight } : null, result, onCompare, onSwap, onDownloadRedline, busy }))
  }
  function MultiDocTablePanel(props = {}) {
    const { table = null, onGenerate, onExportXlsx, onJumpSource, busy = false } = props
    const cols = Array.isArray(table?.columns) ? table.columns : []
    const rows = Array.isArray(table?.rows) ? table.rows : []
    const takeaways = Array.isArray(table?.keyTakeaways) ? table.keyTakeaways.slice(0, 5) : []
    return h('section', { className: 'jd-p04-w09-multi-table', 'data-p04-w09-multi-table': '1', 'data-column-count': String(cols.length) },
      h('h3', null, '多文档结构化对照表（2–8 份）'),
      h('div', null,
        h('button', { type: 'button', disabled: busy, onClick: () => onGenerate?.() }, '生成对照表'),
        rows.length > 0 && h('button', { type: 'button', onClick: () => onExportXlsx?.(table) }, '导出 XLSX')),
      cols.length > 0 && h('table', null,
        h('thead', null, h('tr', null, cols.map((c, i) => h('th', { key: i }, c)))),
        h('tbody', null, rows.map((r, ri) => h('tr', { key: ri },
          h('td', null, r.topic),
          (r.cells || []).map((cell, ci) => h('td', { key: ci, onClick: () => cell.present && onJumpSource?.(cell) }, cell.text || 'Not stated')),
          h('td', null, r.difference),
          h('td', null, r.risk))))),
      takeaways.length > 0 && h('ul', { 'data-takeaways': '1' }, takeaways.map((t, i) => h('li', { key: i }, t))))
  }
  /* ── P13-W155（K0175/K0135）：案件模板生成入口与 PPTX 生成区 ── */
  function CaseTemplateRenderPanel(props = {}) {
    const { caseId = '', caseContext = {}, templates = [], onRender, onExport, busy = false, result = null, error = '' } = props
    const [templateId, setTemplateId] = useState(templates[0]?.id || '')
    const [values, setValues] = useState(() => ({
      case_no: caseContext.case_no || '',
      case_name: caseContext.case_name || '',
      party_name: caseContext.party_name || '',
    }))
    const selected = templates.find((t) => t.id === templateId) || null
    const placeholders = Array.isArray(selected?.placeholders) ? selected.placeholders : []
    return h('section', { className: 'jd-w155-case-render', 'data-p13-w155-case-render': '1' },
      h('h3', null, '案件模板生成'),
      h('select', { 'aria-label': '选择文书模板', value: templateId, onChange: (e) => setTemplateId(e.target.value) },
        h('option', { value: '' }, '请选择模板'),
        templates.map((t) => h('option', { key: t.id, value: t.id }, t.name || t.id))),
      placeholders.length > 0 && h('div', { className: 'jd-w155-vars' },
        placeholders.map((k) => h('label', { key: k, style: { display: 'block', marginTop: 4 } },
          h('span', null, `${k}：`),
          h('input', {
            'aria-label': k,
            value: values[k] ?? '',
            onChange: (e) => setValues((prev) => ({ ...prev, [k]: e.target.value })),
          })))),
      h('button', {
        type: 'button',
        disabled: busy || !templateId,
        onClick: () => onRender?.({ caseId, templateId, fieldValues: { ...values, caseContext } }),
      }, '确认变量并生成'),
      result?.ok && h('div', { role: 'status' },
        h('span', null, `已生成 renderId=${result.renderId} `),
        h('button', { type: 'button', onClick: () => onExport?.(result.renderId, 'docx') }, '导出 DOCX')),
      result && !result.ok && h('p', { role: 'alert' }, `缺必填变量：${(result.missing || []).join('、') || result.error}`),
      error && h('p', { role: 'alert' }, error))
  }
  function PptxGeneratorPanel(props = {}) {
    const { items = [], onGenerate, busy = false, result = null, error = '' } = props
    const [title, setTitle] = useState('')
    const [outline, setOutline] = useState('')
    const empty = outline.trim() === ''
    return h('section', { className: 'jd-w155-pptx', 'data-p13-w155-pptx': '1' },
      h('h3', null, '演示文稿（PPTX）生成'),
      h('input', { 'aria-label': '演示标题', placeholder: '输入演示文稿标题', value: title, onChange: (e) => setTitle(e.target.value) }),
      h('textarea', { 'aria-label': '演示提纲', placeholder: '每页标题与要点（不能为空）', value: outline, onChange: (e) => setOutline(e.target.value) }),
      h('button', {
        type: 'button',
        disabled: busy || empty,
        onClick: () => onGenerate?.({ title, outline }),
      }, '生成 PPTX'),
      empty && h('p', { className: 'jd-muted' }, '提纲为空，已禁用生成。'),
      result?.overflow && h('p', { role: 'status' }, `超长要点已自动拆页（${(result.warnings || []).length} 处提示），未截断。`),
      error && h('p', { role: 'alert' }, error),
      items.length > 0 && h('ul', null, items.map((item) => h('li', { key: item.id },
        h('a', { href: item.downloadPath, download: item.filename }, `${item.title}（r${item.revision}）`)))))
  }
  /* ── P06-W53（U0078/U0264/A0447）：折叠组卡（单卡直显/多卡折叠保计数与批量部分失败计数）+ 报告列选择器与本地 KV 偏好 ── */
  const COLUMN_PREFS_PREFIX = 'juscite.docs.columns'
  function columnPrefsKey(view = 'default', orgId = 'local') {
    const clean = (s) => String(s || 'default').replace(/[^A-Za-z0-9._-]/g, '_')
    return `${COLUMN_PREFS_PREFIX}.${clean(orgId)}.${clean(view)}`
  }
  function loadColumnPrefs({ view = 'default', orgId = 'local', allColumns = [], storage = null } = {}) {
    const store = storage || (typeof window !== 'undefined' ? window.localStorage : null)
    const fallback = Array.isArray(allColumns) ? [...allColumns] : []
    if (!store || typeof store.getItem !== 'function') return fallback
    try {
      const raw = store.getItem(columnPrefsKey(view, orgId))
      if (!raw) return fallback
      const parsed = JSON.parse(raw)
      if (!Array.isArray(parsed)) return fallback
      const allowed = new Set(fallback)
      // 过滤未知旧列，不崩
      return parsed.filter((c) => allowed.has(c))
    } catch {
      // 坏 JSON 安全回退为全部列，不影响文书
      return fallback
    }
  }
  function saveColumnPrefs({ view = 'default', orgId = 'local', visibleColumns = [], storage = null } = {}) {
    const store = storage || (typeof window !== 'undefined' ? window.localStorage : null)
    const clean = Array.isArray(visibleColumns) ? [...new Set(visibleColumns.map(String))] : []
    if (store && typeof store.setItem === 'function') {
      store.setItem(columnPrefsKey(view, orgId), JSON.stringify(clean))
    }
    return clean
  }
  function renderColumnSelector({
    isOpen = true,
    view = 'default',
    orgId = 'local',
    allColumns = [],
    columnLabels = {},
    visibleColumns,
    storage = null,
    onApply,
    onClose,
  } = {}) {
    const current = Array.isArray(visibleColumns)
      ? visibleColumns.filter((c) => allColumns.includes(c))
      : loadColumnPrefs({ view, orgId, allColumns, storage })
    const allHidden = allColumns.length > 0 && current.length === 0
    const toggle = (col) => {
      const next = current.includes(col) ? current.filter((c) => c !== col) : [...current, col]
      saveColumnPrefs({ view, orgId, visibleColumns: next, storage })
      onApply?.(next)
    }
    const restoreAll = () => {
      const next = [...allColumns]
      saveColumnPrefs({ view, orgId, visibleColumns: next, storage })
      onApply?.(next)
    }
    if (!isOpen) return null
    return h('div', { className: 'jd-p06-w53-col-selector', 'data-p06-w53-column-selector': view, 'data-org-id': orgId, role: 'dialog', 'aria-label': '选择显示列' },
      h('div', { className: 'jd-col-list' }, allColumns.map((col) => h('label', { key: col, style: { display: 'flex', gap: 6, alignItems: 'center' } },
        h('input', { type: 'checkbox', checked: current.includes(col), onChange: () => toggle(col), 'aria-label': columnLabels[col] || col }),
        h('span', null, columnLabels[col] || col)))),
      h('div', { style: { display: 'flex', gap: 8, marginTop: 8 } },
        allHidden && h('button', { type: 'button', 'data-p06-w53-restore-columns': '1', onClick: restoreAll }, '恢复全部列'),
        h('button', { type: 'button', onClick: () => { saveColumnPrefs({ view, orgId, visibleColumns: current, storage }); onApply?.(current); onClose?.() } }, '应用')))
  }
  function renderEditCardsGroup({
    groupId = 'group-1',
    cards = [],
    summary = '',
    collapsed = false,
    batchResult = null,
    onToggle,
    onBulkAccept,
    onBulkReject,
    renderCard,
  } = {}) {
    const list = Array.isArray(cards) ? cards : []
    if (list.length === 0) return null
    // 单卡不套组，直接显示（mike EditCardsSectionUI.tsx 语义）
    if (list.length === 1) {
      return typeof renderCard === 'function' ? renderCard(list[0], 0) : h('div', { 'data-edit-card': list[0]?.id || 'single' }, list[0]?.excerpt || String(list[0]?.id || ''))
    }
    const headerSummary = summary || `${list.length} 项修订建议`
    const batchText = batchResult && typeof batchResult.total === 'number'
      ? `已处理 ${batchResult.done ?? 0}/${batchResult.total}${batchResult.conflicts ? `（${batchResult.conflicts} 冲突保留）` : ''}`
      : null
    return h('section', { className: 'jd-p06-w53-edit-group', 'data-p06-w53-edit-group': groupId, 'data-collapsed': String(Boolean(collapsed)), 'data-card-count': String(list.length) },
      h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
        h('strong', null, headerSummary),
        batchText && h('span', { 'data-batch-summary': '1' }, batchText),
        h('button', { type: 'button', 'aria-expanded': String(!collapsed), onClick: () => onToggle?.(groupId, !collapsed) }, collapsed ? '展开' : '折叠'),
        onBulkAccept && h('button', { type: 'button', onClick: () => onBulkAccept(groupId, list) }, '全部接受'),
        onBulkReject && h('button', { type: 'button', onClick: () => onBulkReject(groupId, list) }, '全部拒绝')),
      !collapsed && h('div', { className: 'jd-p06-w53-edit-group-body' }, list.map((c, idx) =>
        typeof renderCard === 'function' ? renderCard(c, idx) : h('div', { key: c?.id || idx, 'data-edit-card': c?.id || String(idx) }, c?.excerpt || String(c?.id || '')))))
  }

  // ── P14-W13（A0504 / C033 / C034 / C035）：API 建档说明卡、外发分享短链与外部签署递送面板 ──
  function ApiCreateInfoCard(props = {}) {
    const { targetId = '', submissionId = '' } = props
    return h('section', { className: 'jd-p14-w13-apicreate', 'data-p14-w13-apicreate': '1' },
      h('h3', null, 'API 建档（幂等 · 不发信不签署）'),
      h('p', null, `授权目标：${targetId || '未选'} · submissionId：${submissionId || '—'}`))
  }
  function SharePresignPanel(props = {}) {
    const { configured = false, url = '', expiresAt = '', onConfirmShare } = props
    return h('section', { className: 'jd-p14-w13-share', 'data-p14-w13-share': '1' },
      h('h3', null, '外发副本短时分享（160 秒 · no-store）'),
      !configured && h('p', { role: 'alert' }, '未配置对象分享服务，仅阻断外链分享，本机导出不受影响'),
      configured && h('button', { type: 'button', onClick: () => onConfirmShare?.() }, '确认并签发短链'),
      url && h('p', { 'data-share-expires': expiresAt }, `短链已签发（到期：${expiresAt}）`))
  }
  function ExtSignDeliveryPanel(props = {}) {
    const { tasks = [], onDeliver, onReconcile, onCancel } = props
    return h('section', { className: 'jd-p14-w13-extsign', 'data-p14-w13-extsign': '1' },
      h('h3', null, '外部签署递送与回执归档（opKey 防重）'),
      h('button', { type: 'button', onClick: () => onDeliver?.() }, '确认发起递送'),
      tasks.map((t) => h('div', { key: t.id, 'data-extsign-task': t.id },
        `${t.id} · ${t.status}`,
        t.status === 'uncertain_needs_reconcile' && h('button', { type: 'button', onClick: () => onReconcile?.(t.id) }, '对账'),
        h('button', { type: 'button', onClick: () => onCancel?.(t.id) }, '撤销'))))
  }
  /* ── P02-W53（A0462）：文本块菜单（三级目录/搜索/光标插入） ── */
  function renderTextBlockMenu({ items = [], query = '', onSelect, onInsert } = {}) {
    const q = String(query || '').trim().toLowerCase()
    const filtered = (Array.isArray(items) ? items : []).filter((it) => !q || String(it.name || '').toLowerCase().includes(q) || String(it.folder || '').toLowerCase().includes(q))
    return h('div', { className: 'jd-p02-w53-text-blocks', 'data-p02-w53-text-blocks': '1', role: 'menu' },
      filtered.length === 0
        ? h('div', null, '无匹配文本块')
        : filtered.map((it) => h('button', {
          key: it.id,
          type: 'button',
          role: 'menuitem',
          'data-text-block-id': it.id,
          onClick: () => { onSelect?.(it); onInsert?.(it) },
        }, `${it.folder ? it.folder + ' / ' : ''}${it.name}${it.htmlAvailable ? ' [HTML]' : ''}${it.textAvailable ? ' [文本]' : ''}`)))
  }

  /* ── P10-W58（A0919 / A0707）：PDF 加密导出面板与输出去向确认条 ── */
  function PdfEncryptExportPanel({ filename = '', bytes = null, generatedHint = '', onEncrypt, onGeneratePassword } = {}) {
    return h('section', { className: 'jd-p10-w58-pdf-encrypt', 'data-p10-w58-pdf-encrypt': '1' },
      h('h3', null, '加密导出 PDF（AES-256 独立副本）'),
      h('p', { role: 'note' }, '请将密码与加密文件分开保存；口令不入命令行、日志或模型回执。'),
      h('div', { style: { display: 'flex', gap: 8 } },
        h('button', { type: 'button', onClick: () => onGeneratePassword?.() }, '生成 16–32 位安全密码'),
        h('button', { type: 'button', onClick: () => onEncrypt?.() }, '确认加密导出')),
      generatedHint && h('div', { 'data-p10-w58-pw-hint': '1' }, generatedHint),
      filename && h('div', { 'data-p10-w58-encrypt-result': '1' }, `已生成：${filename}${bytes !== null ? `（${bytes} 字节）` : ''}`))
  }

  function DestinationCheckBar({ destination = '', audience = '', confidentiality = 'internal', confirmed = false, onConfirm } = {}) {
    const promptRequired = !confirmed || !destination
    return h('div', { className: 'jd-p10-w58-destination-bar', 'data-p10-w58-destination-bar': '1', 'data-prompt-required': String(promptRequired) },
      h('span', null, `去向：${destination || '未指定'} · 读者：${audience || '未指定'} · 保密：${confidentiality} · ${confirmed ? '已确认（同类不重复追问）' : '待确认（未确认不自动外发）'}`),
      promptRequired && h('button', { type: 'button', onClick: () => onConfirm?.() }, '确认导出去向'))
  }

  export default { name: 'juscite-docs-client', inject: ['slots'], renderInterviewPanel, renderDraftsPanel, renderLabelManager, renderFolderTree, renderNamingPreview, renderTagRuleEditor, renderMaintenancePanel, classifyIntent, intentChips, intentChipRequest, INTENT_ACTION_TOOLS, DocAiPanel, RedactCopyPanel, renderDraftingRunPanel, renderCounterReplyCard, counterReplyOutgoingText, DraftingRunPanel, DraftJobsPanel, AiSessionResumePanel, renderElementPanel, renderStagingPanel, renderLanguageControl, insertCitationFootnote, insertCitationTable, locateCitation, citationText, createDocxEditor, officeKindOf, officeFileTypeOf, zipMagicOk, verifyFrozenLocator, buildChatAttachment, PPTX_METHOD_GUIDE, groupAgentChanges, DocsPage, fetchDocxOpen, invalidateDocxBytesCache, updateDocumentFields, renderCopyTemplateDialog, renderTranslationPanel, renderReviewDeliveryPanel, renderContextPanel, renderPreviewPanel, renderSourceDocumentPanel, renderPlainLanguageAction, renderCompliancePanel, renderDeliveriesPanel, deliveryPane, renderSummaryPanel, renderWorkReportPanel, renderReportExportActions, ExportWordAction, ExportHtmlAction, buildReportHtml, exportNativePdf, renderPdfOptions, importHtmlToSession, renderProposalsPanel, renderTemplateBatchArea, renderLitigationPanel, renderSpecializedPanel, renderFieldsPanel, renderFormEntry, renderBlocksPanel, renderPatchPreview, renderReferenceFormatPanel, insertBriefAtCursor, scheduleIdleSave, recoveryPane, renderEditorFailurePane, classifyDocxMountFailure, serializeTrackChanges, renderBulkScopePanel, renderReviewsPanel, officeError, officeUnknownError, documentProtectionState, searchWindow, stripLeadingEnumerator, gatherExtraScopes, findRanges, bookmarkNameFor, bookmarkClauses, goToBookmark, watchDocumentChanges, useSelectionSafe, selectionConflict, buildSelectionToolRequest, createSelectionToolRunner, selectionTools, SELECTION_TOOLS, highlightIssues, clearHighlights, critiqueHint, richInsert, fillTokens, tagControls, lockControls, resolveCommentThreadForSelection, replySelectionComment, buildDraftHtml, clauseBlocks, escapeHtml, applyRedline, headWindow, tailWindow, anchorMatches, locateClauseRangeLocal, ladderCard, WORD_SEARCH_LIMIT, renderReviewSnapshotPanel, renderChangeRequestPanel, renderNegotiationPanel, apiButler, renderStanceConfirmPanel, renderDeliverySetPanel, renderMemoView, renderVerifyReportView, renderInsightPanel, MatrixPage, renderRunSteps, renderAttempt, matrixStepStrict, MatrixReviewPage, ExtractsPage, renderFieldsetEditor, renderDatacellQueue, renderMatrixTable, renderColumnEditor, renderCellByDto, renderConceptColumnEditor, renderTypedCellInput, renderDecisionColumnPanel, renderExportButton, renderGenerateControls, pollMatrixStatus, renderChatPanel, matrixApplyPresetOnRename, presetForTitle, apiCases, snapshotDecisionRows, negotiationClauseRow, JUSCITE_CONTROL_TAG, CRITIQUE_SCHEME_BY_LEVEL, FILL_TOKEN_LIMIT, buildCaseNoteBody, saveAnswerToCaseNotes, CaseNoteDialog, renderTemplateTree, renderPlaceholderCatalog, renderSubtypePicker, SignaturesPanel, BatchDownloadPanel, SignaturesPage, RequestList, ParticipantEditor, SigningWorkflowPage, mountPdf, registerPdfPage, verifyPanel, selfSignPanel, PdfViewerPage, DOCX_READONLY_HINT, VIEW_META, SignaturesView, routeDraftState, reorderRecipientsImmutable, RecipientListPanel, RecipientSignPage, renderSigningPanel, renderTemplateAdminActions, renderInviteMailDialog, DefaultSignatureProfilePanel, PdfEncryptExportPanel, DestinationCheckBar, renderTextBlockMenu, renderTransferAction, renderTemplateAssetPanel, renderBuiltinWorkflowPicker, renderWorkProductHeader, AnnotationSourceView, bindSourceHighlight, convert, chatSourceHighlightId, parseHighlightId, searchHighlight, markStaleSources, safeOpenSourceUrl, ANNOTATION_VIEW_CSS, WidgetPrefillPanel, widgetDataValue, syncDateWidgets, validatePrefillWidgets, removePrefillWidgetAndPruneRoles, createPrefillSession, ComparisonPanel, VersionComparePanel, MultiDocTablePanel, CaseTemplateRenderPanel, PptxGeneratorPanel, renderEditCardsGroup, loadColumnPrefs, saveColumnPrefs, renderColumnSelector, ApiCreateInfoCard, SharePresignPanel, ExtSignDeliveryPanel, apply(ctx) {
    ctx.effect(() => { const style = document.createElement('style'); style.textContent = css + '\n' + ANNOTATION_VIEW_CSS; document.head.append(style); return () => style.remove() }, undefined, 'application')
    ctx.slots.register({ name: 'sidebar.pages', key: 'docs-writing', id: 'docs-writing', scope: 'application', keepAlive: true, category: 'documents', label: '文书起草', order: 20 }, props => h(DocsPage, props))
    ctx.slots.register({ name: 'sidebar.pages', key: 'docs-signatures', id: 'docs-signatures', scope: 'application', keepAlive: true, category: 'documents', label: '电子签署', order: 25 }, props => h(SignaturesPage, props))
    ctx.slots.register({ name: 'sidebar.pages', key: 'docs-signing', id: 'docs-signing', scope: 'application', category: 'documents', label: '对外签署', order: 25 }, props => h(SigningWorkflowPage, props))
    registerPdfPage(ctx)
    ctx.effect(() => renderReportExportActions(ctx), undefined, 'application')
  } }
