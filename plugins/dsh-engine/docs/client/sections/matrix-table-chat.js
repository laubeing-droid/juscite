import { h } from './client-core.js'
import { MatrixCell } from '../matrix-cell.tsx'
import { MATRIX_COLUMN_FORMATS } from '../../shared/constants.js'

export { MATRIX_COLUMN_FORMATS }
export const MATRIX_COLUMN_ASSETS = [
  { id: 'nda-tabular-review', label: 'NDA 审查列组（9 列 · mike-workflows）' },
  { id: 'commercial-agreement-tabular-review', label: '商业合同审查列组（18 列 · tabular-schemas）' },
  { id: 'diligence/ma-diligence', label: 'M&A 尽调标准列组（21 列 · diligence-schema）' },
  { id: 'diligence/ma-diligence-quick', label: 'M&A 尽调快速列组（6 列 · diligence-schema）' },
]

export function renderCellByDto(cell, { column, onExpand, onCitationClick } = {}) {
  return h(MatrixCell, { cell: cell || { status: 'pending', content: '' }, column, onExpand, onCitationClick })
}

export function renderMatrixTable({ columns = [], rows = [], cells = [], selectedRows = [], onToggleRow, onLoadMore, visibleRows = 20, onRegenerateCell, locatedCell, onCitationClick } = {}) {
  const lookup = new Map((cells || []).map((c) => [(c.rowId || '') + '::' + (c.columnId || ''), c]))
  const shown = rows.slice(0, Math.max(1, visibleRows))
  const onScroll = (e) => { const t = e.currentTarget; if (onLoadMore && rows.length > shown.length && t.scrollTop + t.clientHeight >= t.scrollHeight - 24) onLoadMore() }
  const headerCells = [h('th', { key: '__select', style: { minWidth: 64 } }, '选'), h('th', { key: '__row', style: { minWidth: 150 } }, '行 / 来源'), ...columns.map((c) => h('th', { key: c.id, 'data-column-id': c.id, style: { minWidth: 140, maxWidth: 320 } }, c.name + '（' + c.format + '）'))]
  const bodyRows = shown.map((row) => h('tr', { key: row.id, 'data-row-id': row.id, 'data-row-type': row.rowType || 'document' },
    h('td', { key: '__select' }, h('input', { type: 'checkbox', 'data-matrix-row-select': row.id, checked: selectedRows.includes(row.id), 'aria-label': '选择行 ' + row.label, onChange: () => onToggleRow && onToggleRow(row.id) })),
    h('td', { key: '__row' }, h('div', null, row.label), h('div', { className: 'jd-muted' }, (row.rowType === 'folder' ? '文件夹' + (row.folderId ? '：' + row.folderId : '') : '文书') + ' · 源 ' + ((row.sourceIds || []).join(', ') || '—'))),
    ...columns.map((col) => {
      const cell = lookup.get(row.id + '::' + col.id), located = Boolean(locatedCell && locatedCell.rowId === row.id && locatedCell.columnId === col.id)
      return h('td', { key: row.id + ':' + col.id, className: (cell && cell.stale ? 'jd-matrix-cell-stale' : '') + (located ? ' jd-matrix-cell-located' : ''), 'data-matrix-cell': cell ? cell.id : '', 'data-cell-row': row.id, 'data-cell-column': col.id, 'data-cell-status': cell ? cell.status : 'missing', 'data-cell-generation': cell ? cell.generation : '', ...(located ? { 'data-located-cell': '1' } : {}) },
        cell ? renderCellByDto(cell, { column: col, onCitationClick }) : '（缺格）',
        cell && cell.generation > 0 ? h('small', { className: 'jd-muted' }, ' · gen ' + cell.generation) : null,
        cell && cell.stale ? h('small', { className: 'jd-error', 'data-cell-stale': '1' }, ' · 待复核(stale)') : null,
        cell && onRegenerateCell ? h('button', { type: 'button', className: 'jd-matrix-cell-regen', 'data-matrix-cell-regenerate': cell.id, onClick: (e) => { e?.stopPropagation?.(); onRegenerateCell(cell) } }, '重生成') : null)
    })))
  return h('div', { className: 'jd-matrix-table-wrap', 'data-matrix-table': '1', onScroll },
    h('table', { className: 'jd-matrix-table' }, h('thead', null, h('tr', null, ...headerCells)), h('tbody', null, ...bodyRows)),
    rows.length > shown.length && h('button', { type: 'button', 'data-matrix-load-more': '1', onClick: () => onLoadMore && onLoadMore() }, '滚动加载更多（已显示 ' + shown.length + ' / ' + rows.length + ' 行）'))
}

export function renderExportButton({ onExport, busy = false, disabled = false } = {}) {
  return h('button', { type: 'button', 'data-matrix-export': '1', 'aria-label': '导出矩阵 XLSX', disabled: busy || disabled, onClick: () => onExport && onExport() }, '导出 XLSX')
}

export function renderGenerateControls({ reviewId = '', busy = false, generation = null, selectedRows = [], rowCount = 0, onGenerate, onStop, onClear } = {}) {
  const status = generation && generation.status ? generation.status : 'idle', running = status === 'running', lastRun = generation && generation.lastRun ? generation.lastRun : null
  return h('div', { className: 'jd-actions', 'data-matrix-generate-controls': '1', 'data-generation-status': status },
    h('button', { type: 'button', disabled: busy || running || !reviewId, 'data-matrix-generate': '1', 'aria-label': '全表生成', onClick: () => onGenerate && onGenerate() }, running ? '生成中…' : '全表生成'),
    h('button', { type: 'button', disabled: busy || !running, 'data-matrix-generate-stop': '1', 'aria-label': '停止生成', onClick: () => onStop && onStop() }, '停止生成'),
    h('button', { type: 'button', disabled: busy || !reviewId || selectedRows.length === 0, 'data-matrix-clear-cells': '1', 'aria-label': '清所选行格', onClick: () => onClear && onClear() }, '清所选行格（' + selectedRows.length + ' 行）'),
    h('span', { className: 'jd-muted', 'data-generation-status-label': '1' }, '生成状态：' + status + (generation && generation.generationId ? ' · ' + String(generation.generationId).slice(0, 16) : '') + (lastRun ? ' · 最近 run ' + (lastRun.status || '') + (lastRun.errorCode ? '（' + lastRun.errorCode + '）' : '') : '') + (rowCount ? ' · ' + rowCount + ' 行' : '')))
}

export function pollMatrixStatus({ api, reviewId, intervalMs = 500, onUpdate, onError, signal, maxPolls = 0 } = {}) {
  let stopped = false, timer = null, polls = 0, resolveDone = null
  const done = new Promise((resolve) => { resolveDone = resolve }), previous = new Map()
  const finish = () => { if (!stopped) stopped = true; if (timer) { clearTimeout(timer); timer = null } if (resolveDone) { const r = resolveDone; resolveDone = null; r() } }
  const diffCells = (detail) => {
    const changed = []
    for (const c of (detail && detail.cells) || []) {
      const sig = [c.status, c.generation, c.content, c.error || '', c.updatedAt || ''].join('\u0001')
      if (previous.get(c.id) !== sig) { changed.push(c); previous.set(c.id, sig) }
    }
    return changed
  }
  const tick = async () => {
    if (stopped || (signal && signal.aborted)) { finish(); return }
    polls += 1
    try {
      const detail = await api('matrix/reviews/item?id=' + encodeURIComponent(reviewId))
      if (stopped) return
      const generation = (detail && detail.generation) || {}
      onUpdate?.({ detail, changedCells: diffCells(detail), generation })
      if (generation.status !== 'running' || (maxPolls > 0 && polls >= maxPolls)) { finish(); return }
    } catch (f) { onError?.(f); if (maxPolls > 0 && polls >= maxPolls) { finish(); return } }
    if (!stopped) timer = setTimeout(tick, intervalMs)
  }
  if (!reviewId || typeof api !== 'function') { finish(); return { stop: finish, done, get polls() { return polls } } }
  tick()
  return { stop: finish, done, get polls() { return polls } }
}

export function renderChatMessageContent(content, { citations = [], onLocateCell } = {}) {
  const byRef = new Map((citations || []).map((c) => [Number(c.ref), c])), text = String(content || ''), nodes = [], pattern = /\[(\d+)\]|\[COL\s*:\s*(\d+)\s*ROW\s*:\s*(\d+)\]/g
  let last = 0, match, index = 0
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index))
    if (match[1] !== undefined) {
      const ref = Number(match[1]), c = byRef.get(ref), rowIndex = c ? c.row_index : null, colIndex = c ? c.col_index : null, stale = Boolean(c && c.stale)
      nodes.push(h('button', { key: 'cite-' + index + '-' + ref, type: 'button', className: 'jd-chat-ref' + (stale ? ' jd-chat-ref-stale' : ''), 'data-chat-citation': ref, 'data-citation-row': rowIndex === null ? '' : rowIndex, 'data-citation-col': colIndex === null ? '' : colIndex, ...(stale ? { 'data-citation-stale': '1', 'data-stale-reason': c.stale_reason || 'cell_changed' } : {}), title: c ? ('定位 ROW ' + rowIndex + ' / COL ' + colIndex + (stale ? '（来源已变）' : '')) : '未记录的引用', onClick: () => c && c.row_index !== null && c.col_index !== null && onLocateCell && onLocateCell({ rowIndex: c.row_index, colIndex: c.col_index, stale }) }, '[' + ref + ']' + (stale ? '（来源已变）' : '')))
    } else {
      const colIndex = Number(match[2]), rowIndex = Number(match[3])
      nodes.push(h('button', { key: 'colrow-' + index, type: 'button', className: 'jd-chat-ref', 'data-chat-col-row': colIndex + ':' + rowIndex, 'data-citation-row': rowIndex, 'data-citation-col': colIndex, title: '定位 ROW ' + rowIndex + ' / COL ' + colIndex, onClick: () => onLocateCell && onLocateCell({ rowIndex, colIndex }) }, '[COL:' + colIndex + ' ROW:' + rowIndex + ']'))
    }
    last = match.index + match[0].length; index += 1
  }
  if (last < text.length) nodes.push(text.slice(last))
  return nodes
}

function renderChatMessageItem(message, clickLocate) {
  const citationDetail = message.role === 'assistant' && (message.citations || []).length > 0
    ? h('div', { className: 'jd-muted', 'data-chat-citations': '1' }, message.citations.map((c) => h('div', { key: 'c-' + c.ref, 'data-chat-citation-detail': c.ref, 'data-citation-row': c.row_index, 'data-citation-col': c.col_index, 'data-citation-stale': c.stale ? '1' : '0' }, '[' + c.ref + '] ROW' + c.row_index + ' COL' + c.col_index + ' · cell gen ' + (c.cell_revision ?? '') + ' / src r' + (c.source_revision ?? '') + (c.stale ? ' · 来源已变（' + (c.stale_reason || 'cell_changed') + '），旧引文保留不改' : '') + (c.quote ? ' · “' + c.quote + '”' : '')))) : null
  return h('div', { key: message.id, className: 'jd-change', 'data-matrix-chat-message': message.role, 'data-chat-turn': message.turnId || '', ...(message.stale ? { 'data-chat-stale': '1' } : {}) },
    h('div', { className: 'jd-change-meta' }, h('strong', null, message.role === 'assistant' ? '助手' : '提问'), h('span', null, (message.turnStatus || message.status || '') + (message.stale ? ' · 引文来源已变' : ''))),
    message.role === 'assistant' ? h('div', null, renderChatMessageContent(message.content, { citations: message.citations || [], onLocateCell: clickLocate })) : h('p', null, message.content),
    citationDetail)
}

export function renderChatPanel({ reviewId = '', revision = 0, chats = [], activeThreadId = '', messages = [], question = '', busy = false, error = '', rows = [], columns = [], rowIndices = [], colIndices = [], onQuestionChange, onAsk, onSelectChat, onToggleRowIndex, onToggleColIndex, onLocateCell } = {}) {
  const activeChat = (chats || []).find((c) => c.threadId === activeThreadId) || null, clickLocate = (t) => { onLocateCell?.(t) }
  return h('div', { className: 'jd-matrix-chat', 'data-matrix-chat-panel': '1', 'data-chat-review': reviewId, 'data-chat-thread': activeThreadId || '' },
    h('div', { className: 'jd-change-meta' }, h('strong', null, '表上聊天（现 Pi 会话线程）'), h('span', null, 'review ' + (reviewId || '—') + ' · r' + (revision || 0) + (activeChat ? ' · 会话 ' + activeChat.threadId : ''))),
    h('p', { className: 'jd-muted' }, '聊天消息/回合保存在现 Pi thread，矩阵只存 review-thread 关联与提问时行/列/源快照；回答先经 read_table_cells 取数。'),
    (chats || []).length > 0 && h('div', { className: 'jd-actions', 'data-matrix-chat-list': '1' }, chats.map((c) => h('button', { key: c.threadId, type: 'button', disabled: busy, 'data-matrix-chat-pick': c.threadId, 'aria-pressed': c.threadId === activeThreadId ? 'true' : 'false', onClick: () => onSelectChat && onSelectChat(c) }, (c.title || '会话') + ' · r' + (c.snapshotRevision || c.revision || 0) + ' · ' + (c.turnCount || 0) + ' 轮'))),
    rows.length > 0 && columns.length > 0 && h('div', { className: 'jd-muted', 'data-matrix-chat-scope': '1' },
      h('span', null, '选行：'), rows.slice(0, 12).map((_, i) => h('label', { key: 'r' + i, style: { marginRight: 6 } }, h('input', { type: 'checkbox', 'data-chat-row-index': i, checked: rowIndices.includes(i), onChange: () => onToggleRowIndex && onToggleRowIndex(i) }), 'ROW' + i)),
      h('span', null, ' 选列：'), columns.slice(0, 12).map((_, i) => h('label', { key: 'c' + i, style: { marginRight: 6 } }, h('input', { type: 'checkbox', 'data-chat-col-index': i, checked: colIndices.includes(i), onChange: () => onToggleColIndex && onToggleColIndex(i) }), 'COL' + i))),
    h('div', { 'data-matrix-chat-messages': '1' }, (messages || []).map((m) => renderChatMessageItem(m, clickLocate))),
    error ? h('p', { className: 'jd-error', role: 'alert', 'data-matrix-chat-error': '1' }, error) : null,
    h('div', { className: 'jd-actions', 'data-matrix-chat-form': '1' },
      h('textarea', { rows: 2, value: question, 'data-matrix-chat-question': '1', 'aria-label': '矩阵提问', placeholder: '问表内内容，如「第 2 行第 3 列写了什么」', style: { flex: 1, minWidth: 180 }, onChange: (e) => onQuestionChange && onQuestionChange(e.target.value) }),
      h('button', { type: 'button', disabled: busy || !reviewId || !String(question || '').trim(), 'data-matrix-chat-ask': '1', 'aria-label': '提问', onClick: () => onAsk && onAsk() }, busy ? '提问中…' : '提问')))
}

export function presetForTitle(title, presets = []) {
  const trimmed = String(title || '').trim(); if (!trimmed) return null
  for (const preset of presets || []) {
    try { if (preset.pattern && new RegExp(preset.pattern, preset.flags || 'i').test(trimmed)) return { preset, matched_by: 'title' } } catch {}
    const alias = (preset.zh_aliases || []).find((v) => trimmed.includes(v))
    if (alias) return { preset, matched_by: 'zh_alias', matched_alias: alias }
  }
  return null
}

export function matrixApplyPresetOnRename(column, name, presets = []) {
  const hit = presetForTitle(name, presets), canFill = Boolean(hit) && !String((column && column.prompt) || '').trim()
  return { hit, patch: { name, ...(canFill ? { prompt: hit.preset.prompt || '', format: hit.preset.format || (column && column.format) || 'text', ...(hit.preset.format === 'tag' ? { tags: Array.isArray(hit.preset.tags) ? hit.preset.tags : [] } : {}) } : {}) } }
}

export function renderColumnEditor({ columns = [], onChange, onSave, error = '', busy = false, dirty = false, presets = [], onDraftPrompt, drafting = -1, draftMeta = {} } = {}) {
  const update = (idx, patch) => onChange && onChange(columns.map((c, i) => (i === idx ? { ...c, ...patch } : c)).map((c, i) => ({ ...c, index: i })))
  const applyPreset = (idx, name) => { const p = (presets || []).find((it) => it.name === name); if (p) update(idx, { prompt: p.prompt || '', format: p.format || 'text', ...(p.format === 'tag' ? { tags: Array.isArray(p.tags) ? p.tags : [] } : {}) }) }
  const move = (idx, delta) => { const t = idx + delta; if (t < 0 || t >= columns.length) return; const n = columns.slice(); n.splice(t, 0, n.splice(idx, 1)[0]); onChange?.(n.map((c, i) => ({ ...c, index: i }))) }
  const remove = (idx) => onChange && onChange(columns.filter((_, i) => i !== idx).map((c, i) => ({ ...c, index: i })))
  const add = () => onChange && onChange([...columns, { index: columns.length, name: '新列 ' + (columns.length + 1), format: 'text', prompt: '' }])
  return h('div', { className: 'jd-column-editor', 'data-matrix-column-editor': '1' },
    h('div', { className: 'jd-change-meta' }, h('strong', null, '列定义编辑器'), h('span', null, columns.length + ' 列（13 预设法务列可选/可由模型起草提示）')),
    columns.map((col, idx) => {
      const hit = presetForTitle(col.name, presets), meta = draftMeta[idx] || null
      return h('div', { key: col.id || ('new-' + idx), className: 'jd-change', 'data-matrix-column': idx, 'data-column-name': col.name || '' },
        h('div', { className: 'jd-change-meta' }, h('strong', null, '#' + idx + ' ' + (col.name || '')), h('span', null, col.id ? 'id ' + String(col.id).slice(0, 14) + '…' : '新列')),
        h('input', { type: 'text', value: col.name || '', 'data-matrix-column-name': idx, 'aria-label': '列名 ' + idx, placeholder: '列名', onChange: (e) => update(idx, matrixApplyPresetOnRename(col, e.target.value, presets).patch) }),
        presets.length > 0 && h('select', { value: '', 'data-matrix-preset-select': idx, 'aria-label': '预设法务列 ' + idx, onChange: (e) => { if (e.target.value) applyPreset(idx, e.target.value) } }, h('option', { value: '' }, '选择 13 个预设法务列…'), presets.map((p) => h('option', { key: p.name, value: p.name }, p.name + (p.zh_aliases?.length ? ' / ' + p.zh_aliases.join('、') : '')))),
        hit && h('div', { className: 'jd-muted', 'data-matrix-preset-hit': idx, 'data-preset-name': hit.preset.name, 'data-preset-match': hit.matched_by }, '命中预设：' + hit.preset.name + (hit.matched_alias ? '（中文别名：' + hit.matched_alias + '）' : '') + ' · 可手改提示/格式/标签'),
        h('select', { value: col.format || 'text', 'data-matrix-column-format': idx, 'aria-label': '列格式 ' + idx, onChange: (e) => update(idx, { format: e.target.value, ...(e.target.value === 'tag' ? { tags: Array.isArray(col.tags) ? col.tags : [] } : {}) }) }, MATRIX_COLUMN_FORMATS.map((f) => h('option', { key: f, value: f }, f))),
        h('textarea', { rows: 2, value: col.prompt || '', 'data-matrix-column-prompt': idx, 'aria-label': '列提示 ' + idx, placeholder: '提取问题 / 提示词', onChange: (e) => update(idx, { prompt: e.target.value }) }),
        col.format === 'tag' && h('input', { type: 'text', value: Array.isArray(col.tags) ? col.tags.join(', ') : '', 'data-matrix-column-tags': idx, 'aria-label': '标签（逗号分隔）', placeholder: 'tag 取值，逗号分隔', onChange: (e) => update(idx, { tags: e.target.value.split(/[,，]/).map((v) => v.trim()).filter(Boolean) }) }),
        meta && h('div', { className: 'jd-muted', 'data-matrix-draft-result': idx, 'data-draft-source': meta.source || 'llm' }, '已起草列提示（可手改后保存）· 来源 ' + (meta.source || 'llm') + (meta.format_suffix ? ' · 格式指令由 formatPromptSuffix 另路追加，不重复进 prompt 正文' : '')),
        meta && meta.format_suffix && h('code', { 'data-matrix-format-suffix': idx }, meta.format_suffix),
        h('div', { className: 'jd-actions' },
          h('button', { type: 'button', disabled: busy || drafting === idx, 'data-matrix-column-draft': idx, onClick: () => onDraftPrompt && onDraftPrompt(idx) }, drafting === idx ? '起草中…' : '起草列提示'),
          h('button', { type: 'button', disabled: busy || idx === 0, 'data-matrix-column-up': idx, onClick: () => move(idx, -1) }, '上移'),
          h('button', { type: 'button', disabled: busy || idx === columns.length - 1, 'data-matrix-column-down': idx, onClick: () => move(idx, 1) }, '下移'),
          h('button', { type: 'button', disabled: busy, 'data-matrix-column-remove': idx, onClick: () => remove(idx) }, '删除列')))
    }),
    h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy, 'data-matrix-column-add': '1', onClick: add }, '新增列'), h('button', { type: 'button', disabled: busy || !dirty, 'data-matrix-column-save': '1', onClick: () => onSave && onSave(columns) }, '保存列定义')),
    error && h('p', { className: 'jd-error', role: 'alert', 'data-matrix-column-error': '1' }, error))
}
