import { h } from './client-core.js'
import { sanitizeImportedHtml } from '../html-import.js'
import { trackedBulkWorkset } from './docx-editor.js'

export async function importHtmlToSession({ html, documentId, revision } = {}) {
  const cleaned = sanitizeImportedHtml(String(html ?? ''))
  if (cleaned.trim() === '') throw new Error('净化后没有可导入内容（活动内容与非白名单属性已剥除）')
  const localData = (cleaned.match(/data-import-origin="local-data"/g) || []).length
  const remoteHttps = (cleaned.match(/data-import-origin="remote-https"/g) || []).length
  return { ok: true, html: cleaned, documentId: documentId ?? null, revision: revision ?? null, images: { localData, remoteHttps }, note: '白名单净化通过（本地处理零网络）；只进侧栏预览，未写原件——接受后由 Agent 按同一原件链写修订。' }
}

export function createWorkerDocxodus({ wasmBasePath, assetBase, signal, requestTimeoutMs = 120000 } = {}) {
  if (!wasmBasePath) throw new Error('缺少 docxodus wasm 资源地址（wasmBasePath）')
  const workerUrl = new URL('vendor/docxodus/dist/docxodus.worker.js', assetBase || (typeof document !== 'undefined' ? document.baseURI : 'http://localhost/')).href
  let sequence = 0, pending = new Map(), worker
  const release = () => { for (const req of pending.values()) { clearTimeout(req.timeout); req.reject(new Error('比较已取消')) } pending = new Map(); try { worker?.terminate() } catch {} worker = null }
  if (signal) signal.addEventListener('abort', release, { once: true })
  const call = (type, payload = {}) => new Promise((resolve, reject) => {
    if (!worker) throw new Error('比较 worker 已终止')
    const id = 'juscite-compare-' + ++sequence
    const timeout = setTimeout(() => { pending.delete(id); reject(new Error('Docxodus 操作超时：' + type)) }, requestTimeoutMs)
    pending.set(id, { resolve, reject, timeout }); worker.postMessage({ id, type, ...payload })
  })
  const onMessage = (event) => {
    const { id, type, success, error } = event.data || {}
    if (type === 'ready') return
    const req = pending.get(id); if (!req) return
    clearTimeout(req.timeout); pending.delete(id)
    if (success === false) req.reject(new Error(error || 'Docxodus 操作失败：' + type))
    else req.resolve(event.data)
  }
  return (async () => {
    worker = new Worker(workerUrl, { type: 'module' })
    worker.addEventListener('message', onMessage)
    worker.addEventListener('error', (e) => { const first = pending.values().next(); if (!first.done) { release(); first.value.reject(new Error(e.message || 'Docxodus worker 加载失败')) } })
    await new Promise((resolve, reject) => {
      const rt = setTimeout(() => reject(new Error('Docxodus worker 未能在超时内就绪')), requestTimeoutMs)
      const onReady = (e) => { if (e.data?.type === 'ready') { clearTimeout(rt); worker.removeEventListener('message', onReady); resolve() } }
      worker.addEventListener('message', onReady)
    })
    await call('init', { wasmBasePath })
    return {
      compareDocuments: (left, right, options) => call('compareDocuments', { originalBytes: left, modifiedBytes: right, options }).then((r) => r.documentBytes),
      getRevisions: (bytes) => call('getRevisions', { documentBytes: bytes }).then((r) => r.revisions || []),
      terminate: release,
    }
  })()
}

export function renderPatchPreview({ preview, busy, onDecide } = {}) {
  if (!preview) return null
  const items = Array.isArray(preview.items) ? preview.items : []
  return h('section', { className: 'jd-stage', 'aria-label': '补丁预览', 'data-patch-preview': String(preview.patchId || '') },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '补丁预览（Agent 批量修改）'),
      h('p', { className: 'jd-muted' }, '文书 ' + (preview.documentId ?? preview.docId ?? '未记录') + ' · 基线版本 ' + (preview.baseRevision ?? preview.base_revision ?? '未记录') + ' · ' + items.length + ' 条修改')),
    h('p', { className: 'jd-muted', 'data-patch-notice': '1' }, '本次决定：批准后按现有 docx_edit 写入原生修订；历史授权不跳过本预览。'),
    items.map((r, i) => h('article', { className: 'jd-change', key: i, 'data-patch-item': String(r.index ?? i) },
      h('div', { className: 'jd-change-meta' }, h('strong', null, r.op || 'replace'), h('span', null, 'fidelity ' + (r.fidelity || 'unknown') + ' · 段 ' + (r.paragraphIndex ?? '未记录'))),
      h('div', { className: 'jd-before' }, h('small', null, '修改前'), h('p', null, r.before || '（插入）')),
      h('div', { className: 'jd-after' }, h('small', null, '修改后'), h('p', null, r.after || '（删除）')))),
    (preview.errors || []).length > 0 && h('p', { className: 'jd-error', role: 'alert' }, '被具名拒绝的条目：' + preview.errors.map((r) => '#' + (r.index ?? '?') + ' ' + (r.reason || '')).join('；')),
    typeof preview.approvalId === 'string' && preview.approvalId !== ''
      ? h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: !!busy, 'data-patch-approve': '1', onClick: () => onDecide?.('allow', preview) }, '批准执行（本次决定）'), h('button', { type: 'button', disabled: !!busy, 'data-patch-cancel': '1', onClick: () => onDecide?.('deny', preview) }, '取消'))
      : h('p', { className: 'jd-muted' }, '本次预览未绑定审批（无 approvalId），不冒充可批准；批准后的执行由 Agent 侧 docx_edit 走现有链。'))
}

export function renderReferenceFormatPanel({ busy, hasCurrent, form, result, onForm, onPick } = {}) {
  const changes = (result && result.changes) || {}
  return h('section', { className: 'jd-stage', 'aria-label': '格式规范化', 'data-ref-format': result ? String(result.document_id || '') : '' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '格式规范化'),
      h('p', { className: 'jd-muted' }, '选参考 DOCX，按其页面几何与页眉/页脚对齐选中 section；正文对象不动，结果入库副本、原件不覆盖。'),
      h('div', { className: 'jd-actions' },
        h('select', { value: form.scope, disabled: busy || !hasCurrent, 'aria-label': '对齐范围', onChange: (e) => onForm?.((s) => ({ ...s, scope: e.target.value })) },
          h('option', { value: 'all' }, '全部 section'), h('option', { value: '0' }, '第 1 节'), h('option', { value: '1' }, '第 2 节'), h('option', { value: '2' }, '第 3 节'), h('option', { value: '0,1,2' }, '第 1–3 节')),
        h('button', { type: 'button', disabled: busy || !hasCurrent, onClick: () => onPick?.() }, '选择参考 DOCX'))),
    form.name && h('p', { className: 'jd-muted' }, '对齐目标：当前文书已保存稿 · 参考件：' + form.name),
    result && h('div', null,
      h('p', { className: 'jd-muted' }, '来源 ' + result.source_document_id + '@r' + result.source_revision + ' → 副本 ' + result.document_id + '（版本 r' + result.revision + '）'),
      h('p', { className: 'jd-muted' }, '与原件差异：页面节 ' + (changes.page_sections_aligned ?? 0) + ' · 页眉复制 ' + (changes.headers_copied ?? 0) + ' · 页脚复制 ' + (changes.footers_copied ?? 0) + ' · 链接撤挂 ' + (changes.refs_unlinked ?? 0) + ' · PAGE 域保留 ' + (changes.page_fields_preserved ?? 0)),
      (result.skipped || []).length > 0 && h('p', { className: 'jd-error', role: 'alert' }, '具名跳过：' + result.skipped.map((r) => r.reason || r.item).join('；'))))
}

export function renderComparePanel({ busy, hasCurrent, compare, onCompare, onSaveResult, onOpenResult, onCancelCompare }) {
  const invalidated = compare.preview && compare.baseRevision !== null && compare.currentRevision !== compare.baseRevision
  return h('section', { className: 'jd-stage', 'aria-label': '双版本比较' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '双版本比较（红线）'),
      h('p', { className: 'jd-muted' }, '当前已保存稿为基准，本地选参考 DOCX；Docxodus 引擎本地生成真实 Word 红线（插入/删除/移动），不做网络上传。'),
      h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy || !hasCurrent || compare.running, onClick: () => onCompare() }, '对比参考版本'), compare.running && h('button', { type: 'button', onClick: () => onCancelCompare() }, '取消比较'))),
    (compare.baseRevision !== null || compare.otherName) && h('p', { className: 'jd-muted' }, '方向：当前稿 ↔ 参考稿 · 基准：' + (compare.documentTitle || '当前稿') + '@V' + compare.baseRevision + ' · 参考：' + (compare.otherName || '—')),
    compare.running && h('p', { className: 'jd-muted', role: 'status' }, 'Docxodus 比较运行中（首次运行需加载本地 WASM，可能需要数十秒）…'),
    compare.limitation && h('p', { className: 'jd-muted' }, compare.limitation),
    invalidated && h('p', { className: 'jd-error', role: 'alert' }, '当前版本已变化，比较预览作废——请重新比较后再另存。'),
    compare.preview && !invalidated && h('div', null,
      h('p', { className: 'jd-muted' }, '预览修订 ' + compare.preview.revisions.length + ' 条（与导出/另存为同一字节）'),
      compare.preview.revisions.slice(0, 50).map((r, i) => h('p', { className: 'jd-muted', key: i }, (r.author ? r.author + ' · ' : '') + (r.type || r.revisionType || 'revision') + '：' + String(r.text || '').slice(0, 120))),
      h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy, onClick: () => onSaveResult() }, '另存为比较结果'), h('button', { type: 'button', disabled: busy, onClick: () => onOpenResult() }, '以新文书打开'))),
    compare.notice && h('p', { className: 'jd-muted', role: 'status' }, compare.notice))
}

export function renderStructuralPanel({ busy, hasCurrent, items, onApply, onDecide }) {
  const kindLabel = (r) => ({ paragraph_insert: '段落插入', table_row_insert: '表行插入', table_row_delete: '表行删除', paragraph_spacing_after: '段距调整' }[r.kind] || r.kind)
  const targetText = (r) => {
    const t = r.view?.target || {}
    if (r.kind === 'paragraph_insert') return '第 ' + (t.body_paragraph_number || '?') + ' 段' + (t.text ? '「' + String(t.text).slice(0, 40) + '」' + (r.operation?.position ? ' ' + r.operation.position : '') : '')
    if (r.kind === 'table_row_insert' || r.kind === 'table_row_delete') return '表 ' + t.table + ' 第 ' + t.row + ' 行（' + (t.columns || (t.cells || []).length || '?') + ' 列）' + (r.kind === 'table_row_delete' && t.cells ? ' · 原 cells 已冻结核对' : '')
    if (r.kind === 'paragraph_spacing_after') return '段「' + String(t.text || r.operation?.paragraphText || '').slice(0, 30) + '」段后距 ' + (r.operation?.spacingAfterPoints ?? '?') + 'pt（现 ' + (t.directAfter?.kind === 'twips' ? Number(t.directAfter.raw) / 20 + 'pt' : t.directAfter?.kind || '默认') + '）'
    return r.kind
  }
  const statusLabel = { prepared: '待应用', applied: '已写入修订（待决定）', accepted: '已接受', rejected: '已拒绝', stale: '已过期' }
  return h('section', { className: 'jd-stage', 'aria-label': '结构提案' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '结构提案 ', h('span', null, items.length)), h('p', { className: 'jd-muted' }, '段落插入/表行增删/段距调整以原生 Word 修订成组写入；结构卡带目标位置与原 cells/段距，与仅文本卡区分。')),
    !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书。'), !items.length && h('p', { className: 'jd-muted' }, '当前文书没有结构提案（Agent 准备后出现在这里）。'),
    items.map((r) => h('article', { className: 'jd-change', key: r.id, 'data-proposal-id': r.id, 'data-kind': r.kind },
      h('div', { className: 'jd-change-meta' }, h('strong', null, kindLabel(r) + ' · ' + (r.author || 'Agent')), h('span', null, statusLabel[r.status] || r.status + ' · 基准 r' + r.baseRevision)),
      h('p', { className: 'jd-muted' }, '目标：' + targetText(r)), h('p', { className: 'jd-muted' }, '理由：' + (r.reason || '')),
      r.operation?.nativeOperation && h('p', { className: 'jd-notice' }, '该目标走 OnlyOffice 原生 typed 修订（SetSpacingAfter），由编辑器面执行保存；此卡不写 OOXML 布局。'),
      h('div', { className: 'jd-actions' }, r.status === 'prepared' && h('button', { type: 'button', disabled: busy || !!r.operation?.nativeOperation, onClick: () => onApply(r) }, '应用'),
        r.status === 'applied' && h('button', { type: 'button', disabled: busy, onClick: () => onDecide(r, 'accept') }, '接受'),
        r.status === 'applied' && h('button', { type: 'button', disabled: busy, onClick: () => onDecide(r, 'reject') }, '拒绝')))))
}

export function renderExchangesPanel({ busy, hasCurrent, exchanges, form, onForm, onPrepare, onSent, onInspect, onReceipt, onAdopt, onRelink, input }) {
  const inspection = exchanges.inspection
  return h('section', { className: 'jd-stage', 'aria-label': '发出/回稿', 'data-exchanges-panel': '1' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '发出/回稿 ', h('span', null, (exchanges.items || []).length + ' 条往来')), h('p', { className: 'jd-muted' }, '下载登记精确发件副本（普通下载不记 sent）；回稿按七信号出候选并要求人工确认，模型建议只是建议；确认采用才生成新版本。')),
    !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书。'),
    hasCurrent && h('div', { className: 'jd-actions' },
      h('input', { value: form.party, disabled: busy, placeholder: '对方（party，可空）', 'aria-label': '对方', style: { width: 140 }, onChange: (e) => onForm({ ...form, party: e.target.value }) }),
      h('input', { value: form.requestId, disabled: busy, placeholder: '请求标识（可空，自动）', 'aria-label': '请求标识', style: { width: 160 }, onChange: (e) => onForm({ ...form, requestId: e.target.value }) }),
      h('button', { type: 'button', disabled: busy, onClick: onPrepare }, '准备发件副本'),
      exchanges.prepared && h('button', { type: 'button', disabled: busy, onClick: onSent }, '登记发件'),
      h('button', { type: 'button', disabled: busy, onClick: () => input.current?.click() }, '上传回稿检查'),
      h('input', { type: 'file', accept: '.docx', ref: input, hidden: true, onChange: (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) onInspect(f) } })),
    inspection && h('div', null,
      h('p', { className: 'jd-muted' }, '检查结论 ' + inspection.kind + ' · 完整 ' + String(inspection.complete) + (inspection.warnings?.length ? ' · 警示 ' + inspection.warnings.join('；') : '')),
      (inspection.candidates || []).map((r) => h('article', { className: 'jd-change', key: r.versionId, 'data-return-candidate': r.versionId }, h('div', { className: 'jd-change-meta' }, h('strong', null, r.documentName + ' r' + r.versionNumber), h('span', null, '信号 ' + (r.signals.join('+') || '（无强信号）') + ' · 置信 ' + r.score)), h('p', { className: 'jd-muted' }, r.reason))),
      !(inspection.candidates || []).length && h('p', { className: 'jd-muted' }, inspection.reason || '没有候选：确认为新文书或手工选基版。'),
      h('p', { className: 'jd-muted' }, '模型建议：（本轮未接模型薄口——人工确认不受其阻塞）'),
      h('div', { className: 'jd-actions' }, h('input', { value: form.baseRevision, disabled: busy, placeholder: '基版 revision', 'aria-label': '基版 revision', style: { width: 120 }, onChange: (e) => onForm({ ...form, baseRevision: e.target.value }) }),
        h('button', { type: 'button', disabled: busy, onClick: onReceipt }, '登记回稿（独立 artifact）'),
        h('button', { type: 'button', disabled: busy || !exchanges.receipt, onClick: onAdopt }, '确认采用（生成新版本）'),
        h('button', { type: 'button', disabled: busy || !exchanges.receipt, onClick: onRelink }, '改关联'))),
    exchanges.receipt && h('p', { className: 'jd-muted', 'data-return-receipt': exchanges.receipt.id }, '回稿已登记 · ' + exchanges.receipt.id + ' · 基版 r' + (exchanges.receipt.baseRevision ?? '—')),
    (exchanges.items || []).map((r) => h('p', { className: 'jd-muted', key: r.id }, (r.kind === 'sent' ? '发出' : '收到') + ' · ' + (r.revision ?? r.receivedRevision ?? '—') + ' · ' + (r.party || '未记对方') + ' · ' + r.source)))
}

export function renderClauseHistoryPanel({ busy, hasCurrent, query, onQuery, onSearch, onOpenSource }) {
  const result = query.result
  return h('section', { className: 'jd-stage', 'aria-label': '条款沿革', 'data-history-panel': '1' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '条款沿革'), h('p', { className: 'jd-muted' }, '粘贴/输入一段完整条款原文，按各保存版本做精确对应（相似但不同的条款不默认链接）；没记录显示未记录。')),
    !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书。'),
    hasCurrent && h('div', { className: 'jd-actions' }, h('textarea', { value: query.text, disabled: busy, rows: 2, placeholder: '条款原文（完整段落）', 'aria-label': '条款原文', style: { flex: 1, font: 'inherit' }, onChange: (e) => onQuery({ ...query, text: e.target.value }) }), h('button', { type: 'button', disabled: busy || !query.text.trim(), onClick: onSearch }, '查历史')),
    result && h('div', null, result.anchor?.status !== 'verified' && h('p', { className: 'jd-error' }, '选区未能定位：' + (result.anchor?.reason || '')),
      (result.rounds || []).map((round) => h('article', { className: 'jd-change', key: round.version.id, 'data-history-round': round.version.id },
        h('div', { className: 'jd-change-meta' }, h('strong', null, 'r' + round.version.number + (round.version.linkedReturn ? '（回稿分支）' : '')), h('span', null, round.status + (round.evidence ? ' · ' + round.evidence : ''))),
        round.reason && h('p', { className: 'jd-muted' }, round.reason),
        round.status === 'verified' && (round.reasons || []).map((r, i) => h('p', { className: 'jd-muted', key: i }, (r.kind === 'comment' ? '批注' : r.kind === 'decision' ? '决定' : '记录') + '：' + (r.text || '（无文字记录）') + ' · 作者 ' + (r.author || '未记录') + ' · 日期 ' + (r.date || '未记录') + ' · 源 ' + (r.source?.versionId || '未记录') + (r.source?.id ? ' · ID ' + r.source.id : ''))),
        round.status === 'verified' && !(round.reasons || []).length && h('p', { className: 'jd-muted' }, '未记录（本版没有对应批注/决定，不编造动机）'),
        round.status === 'verified' && h('div', { className: 'jd-actions' }, (round.reasons || []).length ? h('button', { type: 'button', disabled: busy, onClick: () => onOpenSource(round) }, '跳源（下载精确物理文件）') : null)))))
}

export function renderMarkupPanel({ busy, hasCurrent, items, decisions, onDecision, onRefresh, onDecide }) {
  const chosen = Object.keys(decisions).length, statusLabel = { supported: '', unsupported: '不可自动处理', malformed: '结构异常', ambiguous: '歧义' }
  return h('section', { className: 'jd-stage', 'aria-label': '对方修订与批注', 'data-markup-panel': '1' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '对方修订与批注 ', h('span', null, items.length + ' 条')), h('p', { className: 'jd-muted' }, '逐条 hold/接受/拒绝；hold 项不被连带；无法独立应用则整批不写版；同名作者的对方改动保持可见，不算我方批准。')),
    !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书。'),
    hasCurrent && h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy, onClick: onRefresh }, '拉取清单'), h('button', { type: 'button', disabled: busy || !chosen, onClick: onDecide }, '整批决定（' + chosen + '）')),
    hasCurrent && !items.length && h('p', { className: 'jd-muted' }, '当前没有待处理的对方修订（先拉取清单）。'),
    items.map((r) => h('article', { className: 'jd-change', key: r.id, 'data-markup-id': r.id, 'data-markup-kind': r.kind },
      h('div', { className: 'jd-change-meta' }, h('strong', null, r.author || '未记作者'), h('span', null, r.kind + '/' + r.family + ' · ' + (r.scope || 'body') + (statusLabel[r.status] ? ' · ' + statusLabel[r.status] : ''))),
      h('p', { className: 'jd-muted' }, '位置 ' + (r.locations || []).map((p) => (p.paragraph === null ? '?' : '段' + p.paragraph) + (p.side ? '(' + p.side + ')' : '') + (p.container ? '[' + p.container + ']' : '')).join('、') || '（未定位）'),
      (r.text || '') !== '' && h('p', null, r.text), r.diagnostic && h('p', { className: 'jd-error' }, '诊断 ' + r.diagnostic.code + '：' + r.diagnostic.message),
      h('div', { className: 'jd-actions' }, [['accept', '接受'], ['reject', '拒绝'], ['hold', '待议']].map(([v, l]) => h('button', { type: 'button', key: v, disabled: busy, onClick: () => onDecision(r.id, v), style: decisions[r.id] === v ? { fontWeight: 700 } : undefined }, l))))))
}

export function renderRegistryPanel({ busy, hasCurrent, registry, onForm, onRefresh, onRegister, onApply }) {
  const status = registry.status, items = status?.items || [], batches = status?.batch || null
  const statusLabel = { prepared: 'prepared', applied_native_pending: '已写入修订（待律师决定）', accepted_native: '已接受（原生）', rejected: '已拒绝', superseded: '已取代（非否决）' }
  const statusClass = { superseded: 'jd-muted', rejected: 'jd-error' }
  return h('section', { className: 'jd-stage', 'aria-label': '修订登记提案', 'data-registry-panel': '1' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '修订登记提案 ', h('span', null, items.length + ' 条 · 批次 ' + (batches?.batchId || '—'))), h('p', { className: 'jd-muted' }, '登记冻结提案（不动原件字节）；查冲突后成套应用（同 baseRevision，绑定保存事务）；superseded 与 rejected 分色；失败仍可查看前一批 open_items。')),
    !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书。'),
    hasCurrent && h('div', { className: 'jd-actions' },
      h('input', { value: registry.form.target, disabled: busy, placeholder: '段锚（原文短语）', 'aria-label': '段锚', style: { width: 180 }, onChange: (e) => onForm({ ...registry.form, target: e.target.value }) }),
      h('input', { value: registry.form.before, disabled: busy, placeholder: '修改前', 'aria-label': '修改前', style: { width: 140 }, onChange: (e) => onForm({ ...registry.form, before: e.target.value }) }),
      h('input', { value: registry.form.after, disabled: busy, placeholder: '修改后', 'aria-label': '修改后', style: { width: 140 }, onChange: (e) => onForm({ ...registry.form, after: e.target.value }) }),
      h('input', { value: registry.form.reason, disabled: busy, placeholder: '理由（可空）', 'aria-label': '理由', style: { width: 140 }, onChange: (e) => onForm({ ...registry.form, reason: e.target.value }) }),
      h('button', { type: 'button', disabled: busy || !registry.form.target.trim() || !registry.form.before || !registry.form.after, onClick: onRegister }, '登记提案'),
      h('button', { type: 'button', disabled: busy, onClick: onRefresh }, '查状态/open_items'),
      h('button', { type: 'button', disabled: busy || !items.some((r) => r.status === 'prepared'), onClick: onApply }, '成套应用')),
    batches && batches.openItems?.length ? h('p', { className: 'jd-notice' }, '本批 open_items：' + batches.openItems.join('；')) : null,
    batches && !batches.openItems?.length && batches.batchId ? h('p', { className: 'jd-muted' }, '本批没有 open_items。') : null,
    items.map((r) => h('article', { className: 'jd-change', key: r.id, 'data-registry-id': r.id, 'data-registry-status': r.status },
      h('div', { className: 'jd-change-meta' }, h('strong', null, r.kind + ' · r' + r.baseRevision), h('span', { className: statusClass[r.status] }, statusLabel[r.status] || r.status)),
      h('p', { className: 'jd-muted' }, '段锚：' + r.target + (r.occurrence ? ' #' + r.occurrence : '')),
      h('div', { className: 'jd-before' }, h('small', null, '修改前'), h('p', null, r.before || r.find || '（—）')),
      h('div', { className: 'jd-after' }, h('small', null, '修改后'), h('p', null, r.after || '（—）')),
      (r.reason || '') !== '' && h('p', { className: 'jd-muted' }, '理由：' + r.reason))))
}

export function renderProposalsPanel({ proposals, nativeRows, onAccept, onReject, busy } = {}) {
  const pending = (proposals || []).filter((r) => r.status === 'pending' || r.status === 'recheck')
  const actionButton = (text, onClick, props = {}) => h('button', { type: 'button', disabled: !!busy, onClick, ...props }, text)
  return h('div', { className: 'jd-proposals', 'aria-label': '变更提案' },
    h('h2', null, '变更提案 ', h('span', null, pending.length + ' 待建议 · ' + (nativeRows || []).length + ' 已写 native 红线')),
    h('p', { className: 'jd-muted' }, '「待建议」还没写进原件（接受后由 Agent 按同一原件链写原生修订）；「已写 native 红线」是已写入的 Word 修订，在修订审阅里逐项处理。'),
    !pending.length && h('p', { className: 'jd-muted' }, '当前没有待建议。'),
    pending.map((r) => h('article', { className: 'jd-change', key: r.id, 'data-proposal-id': r.id, 'data-verification': r.verification || 'verified' },
      h('div', { className: 'jd-change-meta' }, h('strong', null, r.author || 'Agent'), h('span', null, (r.status === 'recheck' ? '待重核 · ' : '') + (r.kind || '建议') + ' · 基于 r' + r.base_revision)),
      r.verification === 'partial' && h('p', { className: 'jd-error' }, '部分验证未完成：' + (r.verification_error || '批表格回读失败，未确认全部生效')),
      h('p', { className: 'jd-muted' }, '定位：' + (r.anchor || '')),
      h('div', { className: 'jd-before' }, h('small', null, '修改前'), h('p', null, r.before || '（插入）')),
      h('div', { className: 'jd-after' }, h('small', null, '修改后'), h('p', null, r.after || '（删除）')),
      h('div', { className: 'jd-actions' }, actionButton('接受', () => onAccept?.(r)), actionButton('拒绝', () => onReject?.(r))))))
}

export function renderTemplateBatchArea({ busy, batch, templates, onTemplate, onEncoding, onFile, onMapping, onPreview, onStart, onRetry, onCancel, onDownload, batchInput }) {
  const read = batch.read, fields = (read && read.fields) || [], columns = (read && read.columns) || []
  const statusLabel = { queued: '排队', running: '生成中', completed: '成功', failed: '失败', cancelled: '已取消', interrupted: '已中断', skipped: '已跳过' }
  return h('div', { className: 'jd-batch', 'aria-label': '模板批处理' },
    h('h2', null, '模板批处理 ', h('span', null, batch.rows.length ? batch.rows.length + ' 行' : '导入数据→列映射→逐行结果')),
    h('p', { className: 'jd-muted' }, '选一个 DOCX 模板，导入 Excel/CSV 数据，核对列映射后逐行生成独立成品；失败行可只重试，源模板原件不改。'),
    h('div', { className: 'jd-actions' },
      h('select', { value: batch.templateId, disabled: busy, onChange: (e) => onTemplate(e.target.value), 'aria-label': '选择模板' }, h('option', { value: '', key: '' }, '选择 DOCX 模板…'), templates.filter((r) => r.docx_document_id).map((r) => h('option', { value: r.id, key: r.id }, r.name + '（' + (r.engine || 'legacy') + '）'))),
      h('select', { value: batch.encoding, disabled: busy, onChange: (e) => onEncoding(e.target.value), 'aria-label': 'CSV 编码' }, ['utf-8', 'gb18030'].map((it) => h('option', { value: it, key: it }, 'CSV 编码 ' + it))),
      h('button', { type: 'button', disabled: busy || !batch.templateId, onClick: () => batchInput.current.click() }, '导入数据表'),
      read && h('button', { type: 'button', disabled: busy, onClick: onPreview }, '首行预览'),
      read && h('button', { type: 'button', disabled: busy, onClick: onStart }, '开始生成'),
      batch.batchId && batch.batchStatus === 'running' && h('button', { type: 'button', disabled: busy, onClick: onCancel }, '停止'),
      batch.batchId && h('button', { type: 'button', disabled: busy, onClick: onRetry }, '只重试失败行')),
    h('input', { type: 'file', accept: '.csv,.xlsx,.xls', ref: batchInput, hidden: true, onChange: (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) onFile(f) } }),
    read && h('div', null,
      h('p', { className: 'jd-muted' }, '数据表：' + read.source + ' · ' + read.rows.length + ' 行 × ' + read.columns.length + ' 列 · 引擎 ' + (read.template.engine || 'legacy') + ' · 源 r' + read.template.sourceRevision + (read.dropped.blank ? ' · 空行 ' + read.dropped.blank : '') + (read.dropped.header ? ' · 重复表头 ' + read.dropped.header : '')),
      h('details', null, h('summary', null, '列映射 ' + fields.length + ' 个字段（选列或留空）'), fields.map((f) => h('div', { className: 'jd-actions', key: f.key, style: { margin: '4px 0' } }, h('span', { style: { minWidth: 180 } }, f.label + (f.kind === 'optional' ? '（可选条款）' : '')), h('select', { value: batch.mapping[f.key] || '', disabled: busy, onChange: (e) => onMapping(f.key, e.target.value), 'aria-label': f.label + ' 映射列' }, h('option', { value: '', key: '' }, '（不填，保留占位）'), columns.map((c) => h('option', { value: c, key: c }, c)))))),
      batch.preview && h('p', { className: 'jd-muted' }, '首行预览：' + (batch.preview.missing.length ? '缺项 ' + batch.preview.missing.join('、') + '（占位保留高亮）' : '全部字段可填 · 引擎 ' + batch.preview.engine))),
    batch.batchId && h('div', null, h('p', { className: 'jd-muted' }, '批次 ' + batch.batchId.slice(0, 8) + ' · 状态 ' + (batch.batchStatus || '…')),
      batch.rows.map((r) => h('article', { className: 'jd-change', key: r.row, 'data-batch-row': r.row },
        h('div', { className: 'jd-change-meta' }, h('strong', null, '表格第 ' + r.row + ' 行'), h('span', null, (statusLabel[r.status] || r.status) + (r.documentId ? ' · 产物 r' + r.revision : ''))),
        r.status === 'failed' && h('p', { className: 'jd-error' }, (r.error && r.error.code ? r.error.code + '：' : '') + ((r.error && r.error.message) || '失败') + (r.missing.length ? '（缺：' + r.missing.join('、') + '）' : '')),
        !!(r.missing.length && r.status !== 'failed') && h('p', { className: 'jd-muted' }, '未填（占位保留）：' + r.missing.join('、')),
        h('div', { className: 'jd-actions' }, !!r.documentId && h('button', { type: 'button', disabled: busy, onClick: () => onDownload(r) }, '下载成品'))))))
}

export function renderFieldsPanel({ busy, fields, fieldTypes, onCreate, onUpdate, onRemove, defaultValueDraft, onDefaultValueDraft } = {}) {
  const list = fields || [], types = fieldTypes || []
  return h('section', { className: 'jd-stage', 'aria-label': '模板字段', 'data-fields-panel': '1' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '模板字段 ', h('span', null, list.length + ' 个字段 · ' + types.length + ' 种类型')), h('p', { className: 'jd-muted' }, '字段类型 / 顺序 / 必填 / 共享默认值。machineName 是映射稳定键不可改；展示名可改，改后映射不变。')),
    h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy, onClick: () => onCreate?.() }, '新建字段')),
    !list.length && h('p', { className: 'jd-muted' }, '该内容类型还没有绑定字段。'),
    list.map((f) => h('article', { className: 'jd-change', key: f.id, 'data-ct-field-id': f.id },
      h('div', { className: 'jd-change-meta' }, h('strong', null, (f.displayName || f.machineName) + '（' + f.machineName + '）'), h('span', null, '第 ' + (Number(f.order) || 0) + ' 位' + (f.required ? ' · 必填' : ''))),
      h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy, onClick: () => onUpdate?.(f, 'displayName') }, '改展示名'), h('button', { type: 'button', disabled: busy, onClick: () => onUpdate?.(f, 'required') }, f.required ? '取消必填' : '设为必填'), h('button', { type: 'button', disabled: busy, onClick: () => onUpdate?.(f, 'order') }, '改顺序'), h('button', { type: 'button', disabled: busy, onClick: () => onRemove?.(f) }, '解除绑定')),
      h('p', { className: 'jd-muted' }, '共享默认值：' + (f.defaultValue === undefined || f.defaultValue === '' ? '（未设）' : JSON.stringify(f.defaultValue)) + (defaultValueDraft && defaultValueDraft.fieldId === f.id ? ' · 草稿：' + defaultValueDraft.value : '')),
      defaultValueDraft && defaultValueDraft.fieldId === f.id && h('div', { className: 'jd-actions' }, h('input', { value: defaultValueDraft.value, onChange: (e) => onDefaultValueDraft?.({ fieldId: f.id, value: e.target.value }), 'aria-label': f.machineName + ' 默认值草稿' }), h('button', { type: 'button', disabled: busy, onClick: () => onDefaultValueDraft?.({ fieldId: f.id, commit: true, value: defaultValueDraft.value }) }, '保存默认值')))))
}

export function renderFormEntry({ busy, form, values, fieldErrors, onValue, onSubmit } = {}) {
  const fields = form?.fields || []
  const nativeType = (f) => ({ date: 'date', decimal: 'number', number: 'number', phone: 'tel', email: 'email', url: 'url' }[(f.fieldType || f.type || '').toLowerCase()] || 'text')
  const errorFor = (f) => (fieldErrors || []).find((r) => r.fieldId === f.fieldId || r.fieldId === f.id)
  return h('section', { className: 'jd-stage', 'aria-label': '表单填写', 'data-form-entry': '1' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, form?.name || '表单'), h('p', { className: 'jd-muted' }, '按字段类型做浏览器原生约束；提交后服务端逐字段校验，错误在对应字段位置显示。')),
    fields.map((f) => {
      const error = errorFor(f), key = f.machineName || f.fieldId
      return h('div', { className: 'jd-actions', key: f.id, 'data-entry-field': f.fieldId, style: { margin: '6px 0', flexDirection: 'column', alignItems: 'stretch' } },
        h('label', null, (f.machineName || f.fieldId) + (f.validations?.some((v) => (v.validation?.rule || v.rule) === 'required') ? ' *' : '')),
        h('input', { type: nativeType(f), value: values?.[key] ?? '', disabled: busy, onChange: (e) => onValue?.(f, e.target.value), 'aria-label': f.machineName || f.fieldId }),
        error && h('p', { className: 'jd-error', role: 'alert', 'data-entry-error': f.fieldId }, error.message || '校验失败'))
    }),
    h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy || !fields.length, onClick: () => onSubmit?.() }, '提交表单')))
}

export function renderBulkScopePanel({ busy, bulk, progress, onBulkScope }) {
  const literal = (bulk.literal || '').trim(), author = bulk.author || ''
  return h('section', { className: 'jd-stage', 'aria-label': '按粒度批量处置', 'data-bulk-scope': '1' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '按粒度批量处置'), h('p', { className: 'jd-muted' }, '按字面（含该文字的全部修订）/按作者（精确同名，含无文字项）/全部：确认对话框列出将处置的 native ID；顺序逐项处置，一项失败记录后继续，结束与原生修订实际数对账。')),
    h('div', { className: 'jd-actions' },
      h('button', { type: 'button', disabled: busy || literal === '', onClick: () => onBulkScope('literal', 'accept') }, '按字面批量接受'),
      h('button', { type: 'button', disabled: busy || literal === '', onClick: () => onBulkScope('literal', 'reject') }, '按字面批量拒绝'),
      h('button', { type: 'button', disabled: busy || author === '', onClick: () => onBulkScope('author', 'accept') }, '按作者批量接受'),
      h('button', { type: 'button', disabled: busy || author === '', onClick: () => onBulkScope('author', 'reject') }, '按作者批量拒绝'),
      h('button', { type: 'button', disabled: busy, onClick: () => onBulkScope('all', 'accept') }, '全部接受'),
      h('button', { type: 'button', disabled: busy, onClick: () => onBulkScope('all', 'reject') }, '全部拒绝')),
    literal !== '' && h('p', { className: 'jd-muted' }, '当前字面：' + literal), author !== '' && h('p', { className: 'jd-muted' }, '当前作者：' + author),
    progress && h('p', { className: 'jd-muted', role: 'status', 'data-bulk-progress': progress.done + '/' + progress.total }, '进度 ' + progress.done + '/' + progress.total + ' · 成功 ' + progress.succeeded + ' · 失败 ' + progress.failed + (progress.remaining !== undefined ? ' · 剩余修订 ' + progress.remaining + ' 项' : '')))
}

export function renderReviewsPanel({ busy, hasCurrent, reviewInput, onReviewInput, onPrecheck, onSubmit, onUndo, contractStale }) {
  const item = reviewInput.precheck
  return h('section', { className: 'jd-stage', 'aria-label': '审查输入', 'data-reviews-panel': '1' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '审查输入'), h('p', { className: 'jd-muted' }, '定位短语（必填）与上下文/建议/改文（可选）：核验未唯一定位、缺建议、超范围或含新增待定内容的意见只出意见卡，不写正文。')),
    contractStale && h('p', { className: 'jd-notice', role: 'note', 'data-contract-review-stale': contractStale }, contractStale + '（只读提示，不影响继续编辑或提交审查。）'),
    !hasCurrent && h('p', { className: 'jd-muted' }, '先打开文书再提交审查。'),
    hasCurrent && h('div', null,
      h('div', { className: 'jd-actions' }, h('input', { value: reviewInput.find, disabled: busy, placeholder: '定位短语（必填）', 'aria-label': '审查定位短语', style: { width: 200 }, onChange: (e) => onReviewInput({ ...reviewInput, find: e.target.value }) }), h('input', { value: reviewInput.context, disabled: busy, placeholder: '上下文（可选）', 'aria-label': '审查上下文', style: { width: 140 }, onChange: (e) => onReviewInput({ ...reviewInput, context: e.target.value }) })),
      h('div', { className: 'jd-actions' }, h('input', { value: reviewInput.suggestion, disabled: busy, placeholder: '修改建议（可写项必填）', 'aria-label': '审查修改建议', style: { width: 220 }, onChange: (e) => onReviewInput({ ...reviewInput, suggestion: e.target.value }) }), h('input', { value: reviewInput.replace, disabled: busy, placeholder: '改文内容（可选，缺省按建议）', 'aria-label': '审查改文内容', style: { width: 220 }, onChange: (e) => onReviewInput({ ...reviewInput, replace: e.target.value }) })),
      h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy || reviewInput.find.trim() === '', onClick: onPrecheck }, '核验可写性（precheck）'), h('button', { type: 'button', disabled: busy || reviewInput.find.trim() === '', onClick: onSubmit }, '提交审查（抢锁）'), h('button', { type: 'button', disabled: busy || !reviewInput.review, onClick: onUndo }, '撤销本次审查')),
      item && h('p', { className: item.eligible ? 'jd-muted' : 'jd-error', role: 'status', 'data-precheck-reason': item.reason || 'ok' }, '核验：' + (item.eligible ? '可写（唯一命中且有建议）' : item.reason)),
      reviewInput.review && h('p', { className: 'jd-muted', 'data-review-state': reviewInput.review.status }, '本次审查 ' + String(reviewInput.review.id).slice(0, 8) + ' · 基版 r' + reviewInput.review.base_revision + ' · 序 ' + reviewInput.review.issue_seq + ' · 状态 ' + reviewInput.review.status)))
}

export function renderTrackedPanel({ busy, items, scope, bulk, onBulk, onDecide }) {
  const authors = [...new Set((items || []).map((r) => r.author).filter(Boolean))], workset = trackedBulkWorkset(items, bulk)
  const allChecked = workset.length > 0 && workset.every((r) => bulk.checked[r.id]), someChecked = workset.some((r) => bulk.checked[r.id]), kindLabel = { ins: '插入', del: '删除' }
  return h('section', { className: 'jd-stage', 'aria-label': 'Word 修订清单', 'data-tracked-panel': '1' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, 'Word 修订清单 ', h('span', null, (items || []).length)), h('p', { className: 'jd-muted' }, '文档正文 Word 原生修订枚举（' + (scope || 'word/document.xml') + '）；缺日期显示未记录。按粒度筛选出工作集，勾选后整批接受/拒绝；空筛选不做隐式全选。')),
    h('div', { className: 'jd-actions' },
      h('select', { value: bulk.grain, disabled: busy, 'aria-label': '筛选粒度', onChange: (e) => onBulk({ ...bulk, grain: e.target.value, checked: {} }) }, [['literal', '按字面'], ['author', '按作者'], ['all', '全部']].map(([v, l]) => h('option', { value: v, key: v }, l))),
      bulk.grain === 'literal' && h('input', { type: 'text', value: bulk.literal, disabled: busy, placeholder: '包含文字（空=不选）', 'aria-label': '按字面筛选', style: { width: 150 }, onChange: (e) => onBulk({ ...bulk, literal: e.target.value, checked: {} }) }),
      bulk.grain === 'author' && h('select', { value: bulk.author, disabled: busy, 'aria-label': '按作者筛选', onChange: (e) => onBulk({ ...bulk, author: e.target.value, checked: {} }) }, h('option', { value: '', key: '' }, '选择作者（空=不选）'), authors.map((n) => h('option', { value: n, key: n }, n))),
      workset.length > 0 && h('label', null, h('input', { type: 'checkbox', checked: allChecked, disabled: busy, 'aria-label': '全选工作集', onChange: (e) => onBulk({ ...bulk, checked: Object.fromEntries(workset.map((r) => [r.id, e.target.checked])) }) }), '全选工作集'),
      h('button', { type: 'button', disabled: busy || !someChecked, onClick: () => onDecide('accept') }, '接受所选'),
      h('button', { type: 'button', disabled: busy || !someChecked, onClick: () => onDecide('reject') }, '拒绝所选')),
    workset.length === 0 && h('p', { className: 'jd-muted' }, '当前筛选没有修订（空筛选不做隐式全选）。'),
    workset.map((r) => h('article', { className: 'jd-change', key: r.id, 'data-tracked-id': r.id },
      h('div', { className: 'jd-change-meta' }, h('label', null, h('input', { type: 'checkbox', checked: !!bulk.checked[r.id], disabled: busy, 'aria-label': '选择修订 #' + r.id, onChange: (e) => onBulk({ ...bulk, checked: { ...bulk.checked, [r.id]: e.target.checked } }) }), ' #' + r.id), h('span', null, kindLabel[r.kind] || r.kind)),
      h('p', { className: 'jd-muted' }, '作者 ' + (r.author || '未记录') + ' · 日期 ' + (r.date || '未记录')), (r.text || '') !== '' && h('p', null, r.text))))
}

export function renderTurnGroups({ busy, proposals, onDownload }) {
  const groups = new Map()
  for (const r of proposals || []) { if (!r.turnId) continue; const g = groups.get(r.turnId) || { turnId: r.turnId, members: [] }; g.members.push(r); groups.set(r.turnId, g) }
  if (!groups.size) return null
  return h('div', { className: 'jd-turn-groups', 'data-turn-groups': '1' }, [...groups.values()].map((g) => h('article', { className: 'jd-change', key: g.turnId, 'data-turn-id': g.turnId },
    h('div', { className: 'jd-change-meta' }, h('strong', null, 'Agent 修订组 ' + String(g.turnId).slice(0, 14)), h('span', null, g.members.length + ' 次调用')),
    g.members.map((m) => h('p', { className: 'jd-muted', key: m.id }, 'r' + m.revision + ' · ' + (m.before || '（插入）') + ' → ' + (m.after || '（删除）') + ' · ' + (m.status || ''))),
    h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy, onClick: () => onDownload(g) }, '下载最终修订稿')))))
}

export function renderBlocksPanel({ busy, blocks, importResult, renderError, onInsert, onRender, onImportFile, onImportStart, importInput, importMapping, onImportMapping } = {}) {
  const list = blocks || [], kindLabel = { content: '正文片段', dataset: '数据集图表' }
  return h('section', { className: 'jd-stage', 'aria-label': '块库', 'data-blocks-panel': '1' },
    h('div', { className: 'jd-stage-head' }, h('h2', null, '块库 ', h('span', null, list.length + ' 个块')), h('p', { className: 'jd-muted' }, '正文片段与数据集图表分类型展示；插入生成独立副本不改块库；CSV 批量导入按行回执。')),
    h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy, onClick: () => onImportFile?.() }, '导入块模板 CSV'),
      h('input', { type: 'file', accept: '.csv', ref: importInput, hidden: true, onChange: (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) onImportStart?.(f) } }),
      h('input', { value: importMapping?.body ?? '', disabled: busy, placeholder: '正文列名', onChange: (e) => onImportMapping?.({ ...importMapping, body: e.target.value }), 'aria-label': '正文列名', style: { maxWidth: 140 } })),
    importResult && h('p', { className: 'jd-muted', 'data-import-result': '1' }, '导入 ' + importResult.total + ' 行：成功 ' + (importResult.total - importResult.failed) + '，失败 ' + importResult.failed),
    importResult?.results?.map((r) => h('p', { className: r.ok ? 'jd-muted' : 'jd-error', key: r.row, 'data-import-row': r.row }, '第 ' + r.row + ' 行：' + (r.ok ? '成功（' + r.title + '）' : r.error || '失败'))),
    list.map((b) => h('article', { className: 'jd-change', key: b.id, 'data-block-id': b.id, 'data-block-kind': b.kind },
      h('div', { className: 'jd-change-meta' }, h('strong', null, b.title), h('span', null, (kindLabel[b.kind] || b.kind) + ' · v' + b.version)),
      b.kind === 'content' && h('p', { className: 'jd-muted' }, String(b.body || '').slice(0, 160)),
      b.kind === 'dataset' && renderError && renderError.blockId === b.id && h('p', { className: 'jd-error', role: 'alert', 'data-render-error': b.id }, renderError.message),
      h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy, onClick: () => onInsert?.(b) }, '插入为独立副本'), b.kind === 'dataset' && h('button', { type: 'button', disabled: busy, onClick: () => onRender?.(b) }, '渲染图表')))))
}
