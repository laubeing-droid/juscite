import React from 'react'
import { h } from './client-core.js'
import { validateManualValue } from '../../extracts-manual.mjs'

const { useEffect, useRef, useState } = React
const EXTRACT_MANUAL_TYPES = ['STRING', 'TEXT', 'BOOLEAN', 'INTEGER', 'FLOAT', 'DATE', 'DATETIME', 'URL', 'EMAIL', 'CHOICE', 'MULTI_CHOICE', 'JSON']
const EXTRACT_QUEUE_FILTERS = [['all', '全部'], ['pending', '待复核'], ['approved', '已批准'], ['rejected', '已拒绝'], ['failed', '失败/中断'], ['manual_pending', '人工待录']]
const extractFormatValue = (v, has = true) => (!has ? '（无）' : v === null ? 'null' : typeof v === 'string' ? v : (() => { try { return JSON.stringify(v) } catch { return String(v) } })())
const extractEmptyColumn = () => ({ id: '', name: '新列', type: 'model', query: '', matchText: '', mustContainText: '', outputType: 'text', limitToLabel: '', instructions: '', extractIsList: false, taskName: 'doc_extract_query_task', dataType: '', validationConfig: {}, helpText: '' })
const extractColumnConfig = (c) => (c && c.validationConfig && typeof c.validationConfig === 'object' && !Array.isArray(c.validationConfig) ? c.validationConfig : {})
const extractReviewState = (c) => (c?.rejectedBy ? 'rejected' : c?.approvedBy ? 'approved' : ['failed', 'interrupted'].includes(c?.status) ? 'failed' : c?.status === 'manual_pending' ? 'manual_pending' : ['completed', 'not_found'].includes(c?.status) ? 'pending' : (c?.status || 'queued'))

function extractParseEditValue(cell, text) {
  const raw = typeof text === 'string' ? text : '', dataType = cell?.column?.dataType || '', trimmed = raw.trim()
  if (cell?.columnType === 'manual') {
    if (dataType === 'BOOLEAN') return trimmed === 'true' ? true : trimmed === 'false' ? false : raw
    if (['INTEGER', 'FLOAT'].includes(dataType)) return trimmed !== '' && Number.isFinite(Number(trimmed)) ? Number(trimmed) : raw
    if (dataType === 'JSON') { try { return JSON.parse(raw) } catch { return raw } }
    if (dataType === 'MULTI_CHOICE') { try { const p = JSON.parse(raw); if (Array.isArray(p)) return p } catch {} return raw.split(/[,，]/).map((x) => x.trim()).filter(Boolean) }
    return raw
  }
  if (trimmed === '') return ''
  if (/^["{\[]/.test(trimmed) || /^(true|false|null|-?\d+(\.\d+)?)$/.test(trimmed)) { try { return JSON.parse(trimmed) } catch { return raw } }
  return raw
}
const extractPrecheck = (cell, text) => (cell?.columnType === 'manual' ? validateManualValue(cell.column || {}, extractParseEditValue(cell, text)) : null)

function renderManualColumnRules(column, index, columns, patchColumn, patchConfig) {
  const config = extractColumnConfig(column), dataType = column.dataType || 'TEXT'
  const updateValue = (key) => (e) => { const raw = e.target.value.trim(), next = { ...extractColumnConfig(columns[index]) }; if (raw === '') delete next[key]; else if (['DATE', 'DATETIME'].includes(dataType)) next[key] = raw; else next[key] = Number.isFinite(Number(raw)) ? Number(raw) : raw; patchColumn(index, { validationConfig: next }) }
  const updateLength = (key) => (e) => { const raw = e.target.value.trim(), next = { ...extractColumnConfig(columns[index]) }; if (raw === '') delete next[key]; else if (Number.isSafeInteger(Number(raw)) && Number(raw) >= 0) next[key] = Number(raw); patchColumn(index, { validationConfig: next }) }
  return h('div', { className: 'jd-column-editor', 'data-extract-column-manual-rules': index },
    h('div', { className: 'jd-cr-row' },
      h('select', { value: dataType, 'data-extract-column-data-type': index, 'aria-label': '人工数据类型 ' + index, onChange: (e) => patchColumn(index, { dataType: e.target.value }) }, EXTRACT_MANUAL_TYPES.map((t) => h('option', { key: t, value: t }, t))),
      h('label', null, h('input', { type: 'checkbox', checked: config.required === true, 'data-extract-column-required': index, onChange: (e) => patchConfig(index, { required: e.target.checked }) }), '必填'),
      h('input', { type: 'text', value: config.min_value ?? '', placeholder: dataType === 'DATE' ? 'min YYYY-MM-DD' : 'min_value', 'data-extract-column-min-value': index, onChange: updateValue('min_value') }),
      h('input', { type: 'text', value: config.max_value ?? '', placeholder: dataType === 'DATE' ? 'max YYYY-MM-DD' : 'max_value', 'data-extract-column-max-value': index, onChange: updateValue('max_value') })),
    h('div', { className: 'jd-cr-row' },
      h('input', { type: 'text', value: config.min_length ?? '', placeholder: 'min_length', 'data-extract-column-min-length': index, onChange: updateLength('min_length') }),
      h('input', { type: 'text', value: config.max_length ?? '', placeholder: 'max_length', 'data-extract-column-max-length': index, onChange: updateLength('max_length') }),
      h('input', { type: 'text', value: Array.isArray(config.choices) ? config.choices.join(', ') : '', placeholder: 'choices（逗号分隔，CHOICE/MULTI_CHOICE 必填）', 'data-extract-column-choices': index, onChange: (e) => { const next = { ...extractColumnConfig(columns[index]) }, list = e.target.value.split(/[,，]/).map((x) => x.trim()).filter(Boolean); if (list.length) next.choices = list; else delete next.choices; patchColumn(index, { validationConfig: next }) } }),
      h('input', { type: 'text', value: config.regex_pattern ?? '', placeholder: 'regex_pattern（可选）', 'data-extract-column-regex': index, onChange: (e) => { const next = { ...extractColumnConfig(columns[index]) }; if (e.target.value === '') delete next.regex_pattern; else next.regex_pattern = e.target.value; patchColumn(index, { validationConfig: next }) } })),
    h('p', { className: 'jd-muted' }, '人工录入只经 validateManualValue 校验（模型零调用）；false/0/空串/null/缺字段区分，必填只拒 null 与缺字段；金额用精确文本或整数分。'))
}

function renderModelColumnRules(column, index, patchColumn) {
  return h('div', { className: 'jd-column-editor', 'data-extract-column-model-rules': index },
    h('div', { className: 'jd-cr-row' },
      h('input', { type: 'text', value: column.query || '', placeholder: 'query 抽取问题', 'data-extract-column-query': index, onChange: (e) => patchColumn(index, { query: e.target.value }) }),
      h('input', { type: 'text', value: column.matchText || '', placeholder: 'match_text 精确匹配', 'data-extract-column-match-text': index, onChange: (e) => patchColumn(index, { matchText: e.target.value }) }),
      h('input', { type: 'text', value: column.mustContainText || '', placeholder: 'must_contain_text', 'data-extract-column-must-contain': index, onChange: (e) => patchColumn(index, { mustContainText: e.target.value }) }),
      h('input', { type: 'text', value: column.outputType || 'text', placeholder: 'output_type', 'data-extract-column-output-type': index, onChange: (e) => patchColumn(index, { outputType: e.target.value }) }),
      h('input', { type: 'text', value: column.limitToLabel || '', placeholder: 'limit_to_label', 'data-extract-column-limit-label': index, onChange: (e) => patchColumn(index, { limitToLabel: e.target.value }) }),
      h('label', null, h('input', { type: 'checkbox', checked: column.extractIsList === true, 'data-extract-column-is-list': index, onChange: (e) => patchColumn(index, { extractIsList: e.target.checked }) }), '列表 extract_is_list')),
    h('textarea', { rows: 2, value: column.instructions || '', placeholder: 'instructions（列提示/抽取要求）', 'data-extract-column-instructions': index, onChange: (e) => patchColumn(index, { instructions: e.target.value }) }))
}

export function renderFieldsetEditor({ fieldsets = [], selectedId = '', draft = { title: '', description: '', columns: [] }, busy = false, error = '', notice = '', onSelect, onNew, onSave, onDraft = () => {} } = {}) {
  const columns = Array.isArray(draft.columns) ? draft.columns : []
  const patchDraft = (patch) => onDraft({ ...draft, ...patch })
  const patchColumn = (idx, patch) => patchDraft({ columns: columns.map((c, i) => (i === idx ? { ...c, ...patch } : c)) })
  const patchConfig = (idx, patch) => patchColumn(idx, { validationConfig: { ...extractColumnConfig(columns[idx]), ...patch } })
  const moveColumn = (idx, d) => { const t = idx + d; if (t < 0 || t >= columns.length) return; const n = columns.slice(); n.splice(t, 0, n.splice(idx, 1)[0]); patchDraft({ columns: n }) }
  return h('section', { className: 'jd-stage', 'data-extracts-fieldset-editor': '1' },
    h('div', { className: 'jd-stage-head' },
      h('div', null, h('h2', null, '字段集与列定义 ', h('span', null, fieldsets.length + ' 个字段集')), h('p', { className: 'jd-muted' }, '模型列：query/match_text/must_contain_text/output_type/instructions/limit_to_label/extract_is_list；人工列：data_type 与 required/range/length/choice 规则。改 schema 后旧运行仍用自己的列快照。')),
      h('div', { className: 'jd-actions' },
        h('select', { value: selectedId || '', 'data-extracts-fieldset-select': '1', 'aria-label': '选择字段集', onChange: (e) => onSelect?.(e.target.value) }, h('option', { value: '' }, '（新建字段集）'), fieldsets.map((it) => h('option', { key: it.id, value: it.id }, it.title + ' · ' + (it.columns || []).length + ' 列'))),
        h('button', { type: 'button', disabled: busy, 'data-extracts-fieldset-new': '1', onClick: () => onNew?.() }, '新建字段集'),
        h('button', { type: 'button', disabled: busy, 'data-extracts-fieldset-save': '1', onClick: () => onSave?.(draft) }, busy ? '保存中…' : '保存字段集'))),
    h('div', { className: 'jd-cr-row' }, h('input', { type: 'text', value: draft.title || '', placeholder: '字段集标题', 'aria-label': '字段集标题', 'data-extracts-fieldset-title': '1', onChange: (e) => patchDraft({ title: e.target.value }) }), h('input', { type: 'text', value: draft.description || '', placeholder: '说明（可选）', 'aria-label': '字段集说明', 'data-extracts-fieldset-description': '1', onChange: (e) => patchDraft({ description: e.target.value }) })),
    columns.map((col, idx) => {
      const type = col.type === 'manual' ? 'manual' : 'model'
      return h('article', { key: col.id || ('new-column-' + idx), className: 'jd-change', 'data-extract-column': idx, 'data-extract-column-type': type },
        h('div', { className: 'jd-change-meta' }, h('strong', null, '#' + idx + ' ' + (col.name || '')), h('span', null, col.id ? '列 id ' + col.id : '新列')),
        h('div', { className: 'jd-cr-row' },
          h('input', { type: 'text', value: col.name || '', placeholder: '列名', 'aria-label': '列名 ' + idx, 'data-extract-column-name': idx, onChange: (e) => patchColumn(idx, { name: e.target.value }) }),
          h('select', { value: type, 'data-extract-column-type-select': idx, 'aria-label': '列类型 ' + idx, onChange: (e) => patchColumn(idx, { type: e.target.value, ...(e.target.value === 'manual' ? { dataType: col.dataType || 'TEXT', validationConfig: extractColumnConfig(col) } : {}) }) }, h('option', { value: 'model' }, '模型列（Pi 回合）'), h('option', { value: 'manual' }, '人工录入列')),
          h('button', { type: 'button', disabled: busy || idx === 0, 'data-extract-column-up': idx, onClick: () => moveColumn(idx, -1) }, '上移'),
          h('button', { type: 'button', disabled: busy || idx === columns.length - 1, 'data-extract-column-down': idx, onClick: () => moveColumn(idx, 1) }, '下移'),
          h('button', { type: 'button', disabled: busy, 'data-extract-column-remove': idx, onClick: () => patchDraft({ columns: columns.filter((_, i) => i !== idx) }) }, '删除列')),
        type === 'manual' ? renderManualColumnRules(col, idx, columns, patchColumn, patchConfig) : renderModelColumnRules(col, idx, patchColumn))
    }),
    h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy, 'data-extract-column-add': '1', onClick: () => patchDraft({ columns: [...columns, extractEmptyColumn()] }) }, '新增列')),
    error ? h('p', { className: 'jd-error', role: 'alert', 'data-extracts-fieldset-error': '1' }, error) : null,
    notice ? h('p', { className: 'jd-notice', role: 'status', 'data-extracts-fieldset-notice': '1' }, notice) : null)
}

function renderDatacellCard(cell, { drafts, prechecks, busy, locate, onRetryCell, onLocateSource, onDraftChange, onPrecheck }) {
  const state = extractReviewState(cell), draft = drafts[cell.id], precheck = prechecks[cell.id] || null, sources = Array.isArray(cell.sources) ? cell.sources : []
  return h('article', { key: cell.id, className: 'jd-change', 'data-datacell-cell': cell.id, 'data-datacell-status': cell.status, 'data-datacell-review-state': state, 'data-datacell-column': cell.columnName, 'data-datacell-document': cell.documentId, 'data-datacell-manual': cell.columnType === 'manual' ? '1' : '0' },
    h('div', { className: 'jd-change-meta' }, h('strong', null, cell.columnName + ' · ' + cell.documentId), h('span', null, (cell.columnType === 'manual' ? '人工列' : '模型列') + ' · r' + cell.sourceRevision + ' · ' + state + ' / ' + cell.status)),
    h('div', { className: 'jd-cr-row' }, h('span', { 'data-datacell-original': '1' }, '原值：' + extractFormatValue(cell.data, cell.hasData)), h('span', { 'data-datacell-corrected': '1' }, '更正：' + extractFormatValue(cell.correctedData, cell.hasCorrected))),
    cell.error || cell.errorCode ? h('p', { className: 'jd-error', 'data-datacell-error': '1' }, (cell.errorCode || 'error') + '：' + (cell.error || '')) : null,
    cell.columnType !== 'manual' && ['failed', 'interrupted'].includes(cell.status) ? h('button', { type: 'button', disabled: busy, 'data-datacell-retry': cell.id, onClick: () => onRetryCell?.(cell) }, '重试') : null,
    h('div', { 'data-datacell-sources': '1' }, h('small', { className: 'jd-muted' }, '来源（' + (sources.length ? (cell.sourceVerified ? '已核实' : '含未核实 unverified') : '无来源') + '）'),
      sources.map((s, i) => h('div', { key: 'src-' + i, className: 'jd-cr-row', 'data-datacell-source': i, 'data-datacell-source-verified': s.verified ? '1' : '0' }, h('span', null, (s.verified ? '已核实' : 'unverified') + ' · ' + s.documentId + ' r' + s.revision + ' · 引文「' + (s.quote || '') + '」' + (s.span ? ' · span[' + s.span.start + ',' + s.span.end + ']' : ' · span 缺失')), onLocateSource ? h('button', { type: 'button', 'data-datacell-locate-source': i, onClick: () => onLocateSource(cell, s) }, '定位来源') : null))),
    h('div', { className: 'jd-cr-row', 'data-datacell-llm-log': '1' }, h('small', { className: 'jd-muted' }, '执行记录：' + (cell.llmLog?.transport || cell.llmLog?.mode || '—') + (cell.llmLog?.threadId ? ' · thread ' + cell.llmLog.threadId : '') + (cell.llmLog?.turnId ? ' · turn ' + cell.llmLog.turnId : '') + (cell.llmLog?.model ? ' · model ' + cell.llmLog.model : '') + ' · 尝试 ' + cell.attempts)),
    h('div', { className: 'jd-actions' },
      h('button', { type: 'button', disabled: busy || state === 'approved', 'aria-pressed': state === 'approved' ? 'true' : 'false', 'data-datacell-approve': cell.id, onClick: () => locate(cell, 'approve') }, state === 'approved' ? '已批准' : '批准'),
      h('button', { type: 'button', disabled: busy || state === 'rejected', 'aria-pressed': state === 'rejected' ? 'true' : 'false', 'data-datacell-reject': cell.id, onClick: () => locate(cell, 'reject', { reason: drafts[cell.id + ':reason'] || '' }) }, state === 'rejected' ? '已拒绝' : '拒绝')),
    h('div', { className: 'jd-cr-row' },
      h('textarea', { rows: 2, value: draft ?? '', placeholder: cell.columnType === 'manual' ? '人工录入/更正（' + (cell.column?.dataType || '') + '）' : 'corrected_json 更正値', 'data-datacell-edit-input': cell.id, onChange: (e) => { onDraftChange?.(cell, e.target.value); onPrecheck?.(cell, e.target.value) } }),
      h('button', { type: 'button', disabled: busy || Boolean(precheck && precheck.ok === false), 'data-datacell-edit': cell.id, onClick: () => locate(cell, 'edit', { value: extractParseEditValue(cell, draft ?? '') }) }, '提交更正')),
    precheck ? h('p', { className: precheck.ok ? 'jd-muted' : 'jd-error', role: precheck.ok ? undefined : 'alert', 'data-datacell-precheck': precheck.ok ? 'ok' : 'error', 'data-datacell-precheck-code': precheck.code || '' }, '预检：' + (precheck.ok ? '通过' : precheck.code + ' ' + precheck.message)) : null,
    h('div', { 'data-datacell-history': '1' }, h('small', { className: 'jd-muted' }, '历史 ' + (cell.history || []).length + ' 条'), (cell.history || []).slice(-4).map((e, i) => h('div', { key: 'hist-' + i, className: 'jd-muted' }, (e.action || '') + ' · ' + (e.actor || '') + ' · ' + (e.at || '') + (e.clearedApproval ? ' · 旧批准置待复核' : '')))))
}

function renderClonePanel({ cloneAxis, cloneDocIds, clonePreview, cloning, busy, onCloneAxis, onCloneDocIds, onClonePreview, onCloneConfirm }) {
  return h('div', { className: 'jd-stage', 'data-extract-clone-entry': '1' },
    h('h2', null, '克隆迭代（三轴差异确认）', h('span', null, '新 run 引用父 run，不改父')),
    h('div', { className: 'jd-cr-row' },
      h('select', { value: cloneAxis, 'data-extract-clone-axis': '1', 'aria-label': '克隆轴', onChange: (e) => onCloneAxis?.(e.target.value) }, h('option', { value: 'MODEL' }, 'MODEL：换模型快照（列/文书不变）'), h('option', { value: 'DOCUMENT_VERSIONS' }, 'DOCUMENT_VERSIONS：文书取当前 revision'), h('option', { value: 'FIELDSET' }, 'FIELDSET：克隆字段集列')),
      h('input', { type: 'text', value: cloneDocIds, placeholder: '可选：换文档集（逗号分隔 documentId）', 'data-extract-clone-docs': '1', onChange: (e) => onCloneDocIds?.(e.target.value) }),
      h('button', { type: 'button', disabled: busy, 'data-extract-clone-preview': '1', onClick: () => onClonePreview?.() }, '预览三轴差异'),
      h('button', { type: 'button', disabled: busy || cloning, 'data-extract-clone-confirm': '1', onClick: () => onCloneConfirm?.() }, cloning ? '克隆中…' : '确认克隆')),
    h('div', { 'data-extract-clone-diff': '1' },
      h('span', { 'data-extract-clone-diff-fieldset': clonePreview?.fieldsetChanged ? '1' : '0' }, '字段集：' + (clonePreview?.fieldsetChanged ? '克隆新字段集（列覆盖）' : '同父字段集快照')),
      h('span', { 'data-extract-clone-diff-model': clonePreview?.modelChanged ? '1' : '0' }, '模型：' + (clonePreview?.modelChanged ? '新模型快照' : '沿用父模型快照')),
      h('span', { 'data-extract-clone-diff-documents': clonePreview?.documentsChanged ? '1' : '0' }, '文书：' + (clonePreview?.documentsChanged ? (clonePreview?.documents?.length || 0) + ' 份新快照' : '同父文书/版本')),
      clonePreview?.fallbacks?.length ? h('span', { className: 'jd-error', 'data-extract-clone-fallbacks': clonePreview.fallbacks.length }, '版本缺失回退 ' + clonePreview.fallbacks.length + ' 份（保旧并显示）') : null,
      clonePreview?.documents?.length ? h('span', { className: 'jd-muted' }, '新文档：' + clonePreview.documents.map((it) => it.documentId + '@r' + it.revision).join('、')) : null))
}

export function renderDatacellQueue({ run = null, runs = [], filter = 'all', busy = false, error = '', notice = '', drafts = {}, prechecks = {}, cloneAxis = 'MODEL', cloneDocIds = '', clonePreview = null, cloning = false, actor = 'local', onFilter, onSelectRun, onRefresh, onCancelRun, onRetryCell, onDraftChange, onPrecheck, onReview, onLocateSource, onCloneAxis, onCloneDocIds, onClonePreview, onCloneConfirm } = {}) {
  const cells = Array.isArray(run?.cells) ? run.cells : [], counts = run?.counts || {}, filtered = filter === 'all' ? cells : cells.filter((c) => extractReviewState(c) === filter)
  const columns = [], documents = []
  for (const c of cells) {
    if (c.columnId && !columns.some((x) => x.id === c.columnId)) columns.push({ id: c.columnId, name: c.columnName || c.columnId, index: c.columnIndex })
    if (c.documentId && !documents.includes(c.documentId)) documents.push(c.documentId)
  }
  columns.sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
  const cellAt = (docId, colId) => cells.find((c) => c.documentId === docId && c.columnId === colId)
  const locate = (cell, action, extra) => onReview?.(cell, action, { actor, expectedRevision: cell.expectedRevision, ...extra })
  const runView = run && h('div', { 'data-extract-run-view': '1' },
    h('div', { className: 'jd-cr-row', 'data-extract-run-summary': '1' }, h('strong', null, run.name || run.id), h('span', { 'data-extract-run-status': run.status }, '状态 ' + run.status), h('span', { 'data-extract-run-counts': '1' }, Object.entries(counts).filter(([k]) => k !== 'total').map(([k, v]) => k + '=' + v).join(' · ')), h('span', { className: 'jd-muted' }, '父运行 ' + (run.parentRunId || '（根）') + ' · 迭代轴 ' + (run.axis || '—') + ' · 模型快照 ' + (run.modelSnapshot?.model || '—'))),
    h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy || ['completed', 'cancelled'].includes(run.status), 'data-extract-run-cancel': '1', onClick: () => onCancelRun?.(run.id) }, '取消运行'), h('button', { type: 'button', disabled: busy, 'data-extract-run-refresh': '1', onClick: () => onRefresh?.(run.id) }, '刷新进度')),
    h('div', { className: 'jd-matrix-table-wrap', 'data-extract-progress-grid': '1' },
      h('table', { className: 'jd-matrix-table' },
        h('thead', null, h('tr', null, h('th', null, '文书 / 列'), columns.map((c) => h('th', { key: c.id }, c.name)))),
        h('tbody', null, documents.map((docId) => h('tr', { key: docId, 'data-extract-progress-row': docId }, h('th', null, docId + ' · r' + (cellAt(docId, columns[0]?.id)?.sourceRevision ?? '—')),
          columns.map((col) => {
            const c = cellAt(docId, col.id); if (!c) return h('td', { key: col.id, 'data-extract-progress-cell': docId + ':' + col.id }, '—')
            const st = extractReviewState(c)
            return h('td', { key: col.id, 'data-extract-progress-cell': c.id, 'data-extract-progress-status': c.status, 'data-extract-progress-review': st }, h('div', null, c.status + ' / ' + st), h('small', { className: 'jd-muted' }, extractFormatValue(c.hasCorrected ? c.correctedData : c.data, c.hasCorrected || c.hasData)), c.sources?.length ? h('small', { className: 'jd-muted', 'data-extract-progress-sources': c.sources.length }, '来源 ' + c.sources.length + (c.sourceVerified ? ' 已核实' : ' 未核实')) : null, c.llmLog?.turnId ? h('small', { className: 'jd-muted', 'data-extract-progress-turn': c.llmLog.turnId }, 'turn ' + c.llmLog.turnId) : null)
          })))))),
    h('div', { 'data-datacell-queue': '1' },
      h('div', { className: 'jd-actions' }, EXTRACT_QUEUE_FILTERS.map(([k, l]) => h('button', { key: k, type: 'button', 'aria-pressed': filter === k ? 'true' : 'false', disabled: filter === k, 'data-datacell-filter': k, onClick: () => onFilter?.(k) }, l + '（' + (k === 'all' ? cells.length : cells.filter((c) => extractReviewState(c) === k).length) + '）'))),
      filtered.length === 0 ? h('p', { className: 'jd-muted', 'data-datacell-empty': '1' }, '该筛选下没有数据格。') : null,
      filtered.map((c) => renderDatacellCard(c, { drafts, prechecks, busy, locate, onRetryCell, onLocateSource, onDraftChange, onPrecheck }))))
  return h('section', { className: 'jd-stage', 'data-extracts-queue-panel': '1' },
    h('div', { className: 'jd-cr-row' }, h('select', { value: run?.id || '', 'data-extract-run-select': '1', 'aria-label': '选择抽取运行', onChange: (e) => onSelectRun?.(e.target.value) }, h('option', { value: '' }, '选择抽取运行…'), runs.map((it) => h('option', { key: it.id, value: it.id }, (it.name || it.id) + ' · ' + it.status + ' · ' + (it.documentIds || []).length + ' 文书'))), h('button', { type: 'button', disabled: busy, 'data-extract-runs-refresh': '1', onClick: () => onRefresh?.(run?.id) }, '刷新列表')),
    runView || h('p', { className: 'jd-muted', 'data-extract-no-run': '1' }, '尚未选择抽取运行。'),
    run && renderClonePanel({ cloneAxis, cloneDocIds, clonePreview, cloning, busy, onCloneAxis, onCloneDocIds, onClonePreview, onCloneConfirm }),
    error ? h('p', { className: 'jd-error', role: 'alert', 'data-extracts-queue-error': '1' }, error) : null,
    notice ? h('p', { className: 'jd-notice', role: 'status', 'data-extracts-queue-notice': '1' }, notice) : null)
}

function useExtractsActions({ api, current, alive, selectedFieldsetId, setSelectedFieldsetId, draft, setDraft, setFieldsets, setRuns, selectedRunId, setSelectedRunId, run, setRun, setDrafts, setPrechecks, cloneAxis, cloneDocIds, setClonePreview, newRunDocs, setBusy, setCloning, setFieldsetError, setFieldsetNotice, setQueueError, setQueueNotice }) {
  const loadFieldsets = async () => { const list = (await api('extracts/fieldsets')).fieldsets || []; if (alive.current) setFieldsets(list); return list }
  const loadRuns = async () => { const list = (await api('extracts/runs')).runs || []; if (alive.current) setRuns(list); return list }
  const loadRun = async (id) => { if (!id) { if (alive.current) { setRun(null); setSelectedRunId('') } return null } const r = (await api('extracts/runs/item?id=' + encodeURIComponent(id))).run || null; if (alive.current) { setRun(r); setSelectedRunId(id) } return r }
  const saveFieldset = async (source) => {
    setBusy(true); setFieldsetError(''); setFieldsetNotice('')
    try {
      const inp = source || draft, payload = { title: inp.title || '', description: inp.description || '', columns: (inp.columns || []).map((c) => ({ ...c, ...(c.id ? { id: c.id } : {}) })), ...(selectedFieldsetId ? { id: selectedFieldsetId } : {}) }
      const saved = (await api('extracts/fieldsets', payload)).fieldset; await loadFieldsets()
      if (alive.current) { setSelectedFieldsetId(saved.id); setDraft(JSON.parse(JSON.stringify(saved))); setFieldsetNotice('字段集已保存：' + saved.title + '（' + saved.columns.length + ' 列）') }
    } catch (f) { if (alive.current) setFieldsetError(f.message || String(f)) } finally { if (alive.current) setBusy(false) }
  }
  const startRun = async () => {
    setBusy(true); setQueueError(''); setQueueNotice('')
    try {
      const fieldsetId = selectedFieldsetId || draft.id || ''; if (!fieldsetId) throw new Error('请先保存字段集')
      const documentIds = String(newRunDocs || current?.id || '').split(/[,，\s]+/).map((x) => x.trim()).filter(Boolean); if (!documentIds.length) throw new Error('请填写要抽取的文书 id')
      const res = await api('extracts/runs', { fieldsetId, documentIds, autoStart: true }); await loadRuns()
      if (alive.current) { setRun(res.run); setSelectedRunId(res.run.id); setQueueNotice('已创建并启动运行 ' + res.run.id) }
    } catch (f) { if (alive.current) setQueueError(f.message || String(f)) } finally { if (alive.current) setBusy(false) }
  }
  const cancelRun = async (id) => {
    setBusy(true); setQueueError(''); setQueueNotice('')
    try { const r = await api('extracts/runs/cancel', { runId: id, reason: 'user_cancel' }); if (alive.current) { if (r.run) setRun(r.run); setQueueNotice('运行已取消：interrupted ' + (r.interrupted || 0) + ' 格，未跑格保持未跑') } await loadRuns() }
    catch (f) { if (alive.current) setQueueError(f.message || String(f)) } finally { if (alive.current) setBusy(false) }
  }
  const retryCell = async (cell) => {
    setBusy(true); setQueueError(''); setQueueNotice('')
    try { const r = await api('extracts/cells/retry', { cellId: cell.id }); if (alive.current) { if (r.run) setRun(r.run); setQueueNotice('已重试单元格 ' + cell.id + '：' + (r.cell?.status || '')) } await loadRuns() }
    catch (f) { if (alive.current) setQueueError(f.message || String(f)) } finally { if (alive.current) setBusy(false) }
  }
  const review = async (cell, action, payload) => {
    setQueueError(''); setQueueNotice('')
    const body = { cellId: cell.id, action, actor: payload.actor || 'local', expectedRevision: payload.expectedRevision, ...payload }
    if (action === 'edit' && cell.columnType === 'manual') { const check = validateManualValue(cell.column || {}, body.value); setPrechecks((p) => ({ ...p, [cell.id]: check })); if (!check.ok) { setQueueError('预检拒绝 ' + check.code + '：' + check.message); return } }
    setBusy(true)
    try {
      const r = await api('extracts/cells/review', body)
      if (alive.current) { setQueueNotice('复核已记录：' + action + '（' + (r.cell?.approvedBy || r.cell?.rejectedBy || r.cell?.reviewAction || '') + '）'); setDrafts((p) => { const n = { ...p }; delete n[cell.id]; return n }); setPrechecks((p) => { const n = { ...p }; delete n[cell.id]; return n }) }
      await loadRun(selectedRunId); await loadRuns()
    } catch (f) { if (alive.current) setQueueError(f.message || String(f)) } finally { if (alive.current) setBusy(false) }
  }
  const confirmClone = async () => {
    if (!run) return; setCloning(true); setQueueError(''); setQueueNotice('')
    try {
      const ids = String(cloneDocIds || '').split(/[,，\s]+/).map((x) => x.trim()).filter(Boolean)
      const r = await api('extracts/runs/clone', { sourceRunId: run.id, axis: cloneAxis, ...(ids.length ? { documentIds: ids } : {}) })
      if (alive.current) { setRun(r.run); setSelectedRunId(r.run.id); setClonePreview({ axis: r.axis, fieldsetChanged: Boolean(r.diffs?.fieldset), modelChanged: Boolean(r.diffs?.model), documentsChanged: Boolean(r.diffs?.documents), documents: r.run.documents || [], fallbacks: r.fallbacks || [] }); setQueueNotice('已克隆迭代：' + r.axis + ' 轴新 run ' + r.run.id + '；父 run 未修改' + (r.fallbacks?.length ? '（版本缺失回退 ' + r.fallbacks.length + ' 份）' : '')) }
      await loadRuns()
    } catch (f) { if (alive.current) setQueueError(f.message || String(f)) } finally { if (alive.current) setCloning(false) }
  }
  return { loadFieldsets, loadRuns, loadRun, saveFieldset, startRun, cancelRun, retryCell, review, confirmClone }
}

export function ExtractsPage({ api, current } = {}) {
  const [fieldsets, setFieldsets] = useState([]), [selectedFieldsetId, setSelectedFieldsetId] = useState(''), [draft, setDraft] = useState({ title: '', description: '', columns: [] })
  const [runs, setRuns] = useState([]), [selectedRunId, setSelectedRunId] = useState(''), [run, setRun] = useState(null), [filter, setFilter] = useState('all')
  const [drafts, setDrafts] = useState({}), [prechecks, setPrechecks] = useState({}), [cloneAxis, setCloneAxis] = useState('MODEL'), [cloneDocIds, setCloneDocIds] = useState(''), [clonePreview, setClonePreview] = useState(null)
  const [newRunDocs, setNewRunDocs] = useState(current?.id || ''), [busy, setBusy] = useState(false), [cloning, setCloning] = useState(false)
  const [fieldsetError, setFieldsetError] = useState(''), [fieldsetNotice, setFieldsetNotice] = useState(''), [queueError, setQueueError] = useState(''), [queueNotice, setQueueNotice] = useState('')
  const alive = useRef(true)
  useEffect(() => () => { alive.current = false }, [])
  const acts = useExtractsActions({ api, current, alive, selectedFieldsetId, setSelectedFieldsetId, draft, setDraft, setFieldsets, setRuns, selectedRunId, setSelectedRunId, run, setRun, setDrafts, setPrechecks, cloneAxis, cloneDocIds, setClonePreview, newRunDocs, setBusy, setCloning, setFieldsetError, setFieldsetNotice, setQueueError, setQueueNotice })
  useEffect(() => {
    acts.loadFieldsets().catch((f) => alive.current && setFieldsetError(f.message || String(f)))
    acts.loadRuns().then((list) => { if (list[0]) return acts.loadRun(list[0].id) }).catch((f) => alive.current && setQueueError(f.message || String(f)))
  }, [])
  const selectFieldset = (id) => { setSelectedFieldsetId(id); const hit = fieldsets.find((x) => x.id === id); setDraft(hit ? JSON.parse(JSON.stringify(hit)) : { title: '', description: '', columns: [] }); setFieldsetError(''); setFieldsetNotice('') }
  const precheckCell = (cell, text) => { const c = extractPrecheck(cell, text); setPrechecks((p) => { const n = { ...p }; if (c) n[cell.id] = c; else delete n[cell.id]; return n }) }
  const previewClone = () => {
    if (!run) return
    const ids = String(cloneDocIds || '').split(/[,，\s]+/).map((x) => x.trim()).filter(Boolean)
    setClonePreview({ axis: cloneAxis, fieldsetChanged: cloneAxis === 'FIELDSET', modelChanged: cloneAxis === 'MODEL', documentsChanged: ids.length > 0 || cloneAxis === 'DOCUMENT_VERSIONS', documents: ids.length ? ids.map((id) => ({ documentId: id, revision: 'current' })) : (run.documents || []).map((d) => ({ documentId: d.documentId, revision: cloneAxis === 'DOCUMENT_VERSIONS' ? 'current' : d.revision })), fallbacks: [] })
  }
  return h('section', { className: 'jd-stage', 'data-extracts-page': '1' },
    h('h2', null, '字段集抽取与人工复核', h('span', null, '字段集 → doc×column 运行 → 人工复核 → 克隆迭代')),
    renderFieldsetEditor({ fieldsets, selectedId: selectedFieldsetId, draft, busy, error: fieldsetError, notice: fieldsetNotice, onSelect: selectFieldset, onNew: () => { setSelectedFieldsetId(''); setDraft({ title: '', description: '', columns: [extractEmptyColumn()] }); setFieldsetError(''); setFieldsetNotice('') }, onSave: acts.saveFieldset, onDraft: setDraft }),
    h('div', { className: 'jd-cr-row', 'data-extract-run-create': '1' }, h('input', { type: 'text', value: newRunDocs, placeholder: '要抽取的文书 id（逗号分隔；缺省当前文书）', 'data-extract-run-docs': '1', onChange: (e) => setNewRunDocs(e.target.value) }), h('button', { type: 'button', disabled: busy || (!selectedFieldsetId && !draft.id), 'data-extract-run-start': '1', onClick: acts.startRun }, '发起抽取运行')),
    renderDatacellQueue({ run, runs, filter, busy, error: queueError, notice: queueNotice, drafts, prechecks, cloneAxis, cloneDocIds, clonePreview, cloning, actor: 'local', onFilter: setFilter, onSelectRun: (id) => acts.loadRun(id).catch((f) => setQueueError(f.message || String(f))), onRefresh: (id) => Promise.all([acts.loadRun(id || selectedRunId), acts.loadRuns()]).catch((f) => alive.current && setQueueError(f.message || String(f))), onCancelRun: acts.cancelRun, onRetryCell: acts.retryCell, onDraftChange: (c, t) => { setDrafts((p) => ({ ...p, [c.id]: t })); precheckCell(c, t) }, onPrecheck: precheckCell, onReview: acts.review, onLocateSource: (_, s) => setQueueNotice('来源定位：' + s.documentId + ' r' + s.revision + (s.span ? ' · 段 [' + s.span.start + ',' + s.span.end + ']' : ' · 缺 span') + ' · 引文「' + (s.quote || '') + '」' + (s.verified ? '（已核实）' : '（未核实 unverified）')), onCloneAxis: (v) => { setCloneAxis(v); setClonePreview(null) }, onCloneDocIds: (v) => { setCloneDocIds(v); setClonePreview(null) }, onClonePreview: previewClone, onCloneConfirm: acts.confirmClone }))
}
