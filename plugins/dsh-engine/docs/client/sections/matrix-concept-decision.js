import { h } from './client-core.js'

const CONCEPT_TYPES_UI = [
  { key: 'str', label: '字符串概念' }, { key: 'bool', label: '布尔三态概念' }, { key: 'numeric', label: '数值概念' },
  { key: 'rating', label: '评分概念' }, { key: 'date', label: '日期概念' }, { key: 'labels', label: '标签分类概念' }, { key: 'json', label: '对象概念' },
]
const CONCEPT_TYPE_ALIASES_UI = {
  str: 'str', string: 'str', bool: 'bool', boolean: 'bool', numeric: 'numeric', numerical: 'numeric', number: 'numeric',
  int: 'numeric', integer: 'numeric', float: 'numeric', any: 'numeric', rating: 'rating', date: 'date', labels: 'labels',
  label: 'labels', json: 'json', jsonobject: 'json', json_object: 'json', object: 'json',
}
const conceptUiType = (raw) => CONCEPT_TYPE_ALIASES_UI[String(raw ?? 'str').trim().toLowerCase()] || 'str'
const conceptErrorText = (err) => (!err ? '' : typeof err === 'string' ? err : Array.isArray(err) ? err.map(conceptErrorText).filter(Boolean).join('；') : typeof err === 'object' ? String(err.error ?? err.message ?? err.code ?? '') : String(err))
const conceptErrorCode = (err) => (err && typeof err === 'object' && !Array.isArray(err) ? String(err.code ?? '') : '')
const safeJson = (v, fb = '') => { try { return JSON.stringify(v) } catch { return fb } }

function renderTypedControlBody({ resolvedType, type, value, rawValue, concept, busy, emit }) {
  if (resolvedType === 'str') return h('input', { type: 'text', value: value == null ? '' : String(value), disabled: busy, 'data-typed-input': 'str', 'aria-label': '字符串概念值', placeholder: '非空字符串（修剪空白；原文另存）', onChange: (e) => emit(e.target.value) })
  if (resolvedType === 'bool') {
    const cur = value === true ? 'true' : (value === false ? 'false' : '')
    return h('div', { 'data-bool-input': '1', 'data-boolean-state': cur === '' ? 'unanswered' : cur },
      h('select', { value: cur, disabled: busy, 'data-typed-input': 'bool', 'aria-label': '布尔三态', onChange: (e) => emit(e.target.value === 'true' ? true : e.target.value === 'false' ? false : null) },
        h('option', { value: '', 'data-bool-option': 'unanswered' }, '未答（待核）'), h('option', { value: 'true', 'data-bool-option': 'true' }, '是（true）'), h('option', { value: 'false', 'data-bool-option': 'false' }, '否（false）')),
      h('span', { className: 'jd-muted', 'data-boolean-unanswered-note': '1' }, '未答保持未答态，不当 False；字符串/数字不强转'))
  }
  if (resolvedType === 'numeric') {
    const nt = String(concept.numericType ?? concept.numeric_type ?? (type === 'int' ? 'int' : type === 'float' ? 'float' : 'any')).toLowerCase()
    return h('div', { 'data-numeric-input': '1', 'data-numeric-type': nt },
      h('input', { type: 'number', value: value == null ? '' : String(value), disabled: busy, 'data-typed-input': 'numeric', step: nt === 'int' ? '1' : 'any', 'aria-label': '数值概念值', onChange: (e) => emit(e.target.value === '' ? '' : Number(e.target.value)) }),
      h('span', { className: 'jd-muted' }, nt === 'int' ? '整数（拒布尔/字符串/超安全整数）' : nt === 'float' ? '有限小数（金额原文请用字符串列保存）' : 'int 或 float（有限值）'))
  }
  if (resolvedType === 'rating') {
    const sc = concept.ratingScale ?? concept.rating_scale ?? {}, start = Number.isInteger(Number(sc.start)) ? Number(sc.start) : 0, end = Number.isInteger(Number(sc.end)) ? Number(sc.end) : 5
    return h('div', { 'data-rating-input': '1', 'data-rating-scale': `${start}-${end}` },
      h('input', { type: 'range', min: start, max: end, step: 1, value: value == null ? start : String(value), disabled: busy, 'data-typed-input': 'rating', 'aria-label': '评分', onChange: (e) => emit(Number(e.target.value)) }),
      h('span', { className: 'jd-muted', 'data-rating-readout': '1' }, `${value == null ? '未评' : String(value)}（量表 ${start}–${end}，越界拒收）`))
  }
  if (resolvedType === 'date') {
    const original = rawValue !== undefined ? String(rawValue) : (concept.original !== undefined ? String(concept.original) : (value == null ? '' : String(value))), iso = typeof value === 'string' ? value : ''
    return h('div', { 'data-date-input': '1' },
      h('input', { type: 'text', value: original, disabled: busy, 'data-typed-input': 'date', 'aria-label': '日期原文（DD-MM-YYYY）', placeholder: 'DD-MM-YYYY', onChange: (e) => emit(e.target.value) }),
      h('span', { className: 'jd-muted' }, 'UI 显示 ISO：'), h('time', { dateTime: iso, 'data-date-iso': iso || 'unknown' }, iso || '—'),
      h('span', { className: 'jd-muted' }, ' 存原文：'), h('span', { 'data-date-original': '1' }, original || '—'))
  }
  if (resolvedType === 'labels') {
    const labels = Array.isArray(concept.labels) ? concept.labels : [], cls = concept.classificationType === 'multi_label' ? 'multi_label' : 'multi_class'
    const sel = Array.isArray(value) ? value : (value && Array.isArray(value.labels) ? value.labels : [])
    return h('div', { 'data-label-input': '1', 'data-classification-type': cls },
      cls === 'multi_class'
        ? h('select', { value: sel[0] ?? '', disabled: busy, 'data-label-option-select': '1', 'aria-label': '标签单选（multi_class 恰选 1）', onChange: (e) => emit(e.target.value ? { labels: [e.target.value] } : { labels: [] }) }, h('option', { value: '' }, '请选择唯一标签…'), labels.map((l) => h('option', { key: l, value: l, 'data-label-option': l }, l)))
        : h('div', null, labels.map((l) => h('label', { key: l, 'data-label-option': l }, h('input', { type: 'checkbox', checked: sel.includes(l), disabled: busy, onChange: (e) => emit({ labels: e.target.checked ? [...sel, l] : sel.filter((x) => x !== l) }) }), ' ' + l)), h('span', { className: 'jd-muted', 'data-label-empty-hint': '1' }, '无适用时保持 empty items（不生成空 labels 假成功）')),
      h('span', { className: 'jd-muted' }, '仅可选预定义标签；非枚举/大小写重复拒收'))
  }
  const objectRows = value && typeof value === 'object' && !Array.isArray(value)
    ? Object.keys(value).map((k) => h('div', { key: k, className: 'jd-muted', 'data-object-key-value': '1', 'data-object-key': k }, h('code', null, k), '：', h('span', null, safeJson(value[k], String(value[k]))))) : []
  return h('div', { 'data-object-input': '1' },
    h('textarea', { rows: 3, value: value && typeof value === 'object' ? safeJson(value) : '', disabled: busy, 'data-typed-input': 'json', 'aria-label': '对象概念 JSON', onChange: (e) => { try { emit(JSON.parse(e.target.value)) } catch { emit(e.target.value) } } }),
    objectRows.length ? h('div', { 'data-object-key-value-table': '1' }, objectRows) : null)
}

export function renderTypedCellInput({ type, value, rawValue, concept = {}, error = '', busy = false, onChange } = {}) {
  const resolvedType = conceptUiType(type ?? concept.type ?? concept.valueType)
  const modality = String(concept.modality ?? 'text').trim().toLowerCase() || 'text'
  const errorText = conceptErrorText(error), errorCode = conceptErrorCode(error)
  const emit = (next) => { if (typeof onChange === 'function') onChange(next) }
  const control = modality === 'image'
    ? h('p', { className: 'jd-muted', 'data-image-channel-note': '1' }, '图像列：走图像通道（图片结果带原图 ID 与来源；不要求 references，不伪造文字位置）')
    : renderTypedControlBody({ resolvedType, type, value, rawValue, concept, busy, emit })
  return h('div', { className: 'jd-concept-cell-input', 'data-typed-cell-input': '1', 'data-concept-type': resolvedType, 'data-concept-modality': modality },
    concept?.name ? h('strong', { 'data-concept-cell-name': '1' }, String(concept.name)) : null, control,
    errorText ? h('p', { className: 'jd-error', role: 'alert', 'data-concept-error': '1', ...(errorCode ? { 'data-error-code': errorCode } : {}) }, errorText) : null)
}

function renderConceptTypeConfig(resolvedType, item, index, busy, patchColumn) {
  if (resolvedType === 'numeric') return h('select', { value: String(item.numericType ?? item.numeric_type ?? 'any'), disabled: busy, 'data-concept-numeric-type': index, 'aria-label': '数值类型', onChange: (e) => patchColumn(index, { numericType: e.target.value }) }, h('option', { value: 'int' }, 'int 整数'), h('option', { value: 'float' }, 'float 有限小数'), h('option', { value: 'any' }, 'any 自动'))
  if (resolvedType === 'rating') return h('span', { 'data-concept-rating-config': index }, h('input', { type: 'number', value: String(item.ratingScale?.start ?? 0), disabled: busy, 'data-concept-rating-start': index, 'aria-label': '评分起点', onChange: (e) => patchColumn(index, { ratingScale: { ...(item.ratingScale ?? {}), start: Number(e.target.value) } }) }), h('input', { type: 'number', value: String(item.ratingScale?.end ?? 5), disabled: busy, 'data-concept-rating-end': index, 'aria-label': '评分终点', onChange: (e) => patchColumn(index, { ratingScale: { ...(item.ratingScale ?? {}), end: Number(e.target.value) } }) }))
  if (resolvedType === 'labels') return h('span', { 'data-concept-label-config': index }, h('input', { type: 'text', value: Array.isArray(item.labels) ? item.labels.join(', ') : '', disabled: busy, 'data-concept-column-labels': index, 'aria-label': '可用标签（逗号分隔）', placeholder: '至少 2 个不重复标签，逗号分隔', onChange: (e) => patchColumn(index, { labels: e.target.value.split(/[,，]/).map((t) => t.trim()).filter(Boolean) }) }), h('select', { value: item.classificationType === 'multi_label' ? 'multi_label' : 'multi_class', disabled: busy, 'data-concept-classification-type': index, 'aria-label': '标签分类类型', onChange: (e) => patchColumn(index, { classificationType: e.target.value }) }, h('option', { value: 'multi_class' }, 'multi_class 恰选 1'), h('option', { value: 'multi_label' }, 'multi_label 可多选')))
  if (resolvedType === 'json') return h('textarea', { rows: 2, value: item.structure && typeof item.structure === 'object' ? safeJson(item.structure) : '', disabled: busy, 'data-concept-structure': index, 'aria-label': '对象结构描述', onChange: (e) => patchColumn(index, { structureText: e.target.value }) })
  if (resolvedType === 'bool') return h('span', { className: 'jd-muted', 'data-boolean-unanswered-note': index }, '三态：true / false / 显式未答（空 items 不当 False）')
  return null
}

export function renderConceptColumnEditor({ column, columns, value, rawValue, error = '', errors = {}, busy = false, onChange, onValidate, onExtract } = {}) {
  const list = Array.isArray(columns) ? columns : (column ? [column] : [])
  const patchColumn = (idx, patch) => { if (typeof onChange === 'function') { const next = list.map((it, i) => (i === idx ? { ...it, ...patch } : it)); onChange(Array.isArray(columns) ? next : next[0]) } }
  const listError = conceptErrorText(error), listErrorCode = conceptErrorCode(error)
  const rows = list.map((item, idx) => {
    const resolvedType = conceptUiType(item.type ?? item.valueType), modality = String(item.modality ?? 'text').trim().toLowerCase() || 'text', isImage = modality === 'image'
    const typeError = errors?.[idx] ?? item.error ?? '', typeErrorText = conceptErrorText(typeError), typeErrorCode = conceptErrorCode(typeError)
    return h('div', { key: item.id || idx, className: 'jd-change', 'data-concept-column': idx, 'data-concept-type': resolvedType },
      h('div', { className: 'jd-change-meta' }, h('strong', null, '概念列 #' + idx + ' ' + String(item.name ?? '')), h('span', null, 'type=' + resolvedType)),
      h('input', { type: 'text', value: String(item.name ?? ''), disabled: busy, 'data-concept-column-name': idx, 'aria-label': '概念列名称', placeholder: '列名', onChange: (e) => patchColumn(idx, { name: e.target.value }) }),
      h('textarea', { rows: 2, value: String(item.description ?? item.prompt ?? ''), disabled: busy, 'data-concept-column-prompt': idx, 'aria-label': '概念描述', placeholder: '概念抽取描述/提示', onChange: (e) => patchColumn(idx, { description: e.target.value }) }),
      h('select', { value: resolvedType, disabled: busy, 'data-concept-column-type': idx, 'aria-label': '概念类型', onChange: (e) => patchColumn(idx, { type: e.target.value }) }, CONCEPT_TYPES_UI.map((e) => h('option', { key: e.key, value: e.key }, e.label))),
      h('select', { value: modality, disabled: busy, 'data-concept-column-modality': idx, 'aria-label': '概念模态', onChange: (e) => patchColumn(idx, { modality: e.target.value }) }, h('option', { value: 'text' }, 'text 文本'), h('option', { value: 'image' }, 'image 图像通道'), h('option', { value: 'multimodal' }, 'multimodal 文本+图像')),
      renderConceptTypeConfig(resolvedType, item, idx, busy, patchColumn),
      h('div', { className: 'jd-actions' },
        h('label', null, h('input', { type: 'checkbox', checked: item.addJustifications === true, disabled: busy, 'data-concept-add-justifications': idx, onChange: (e) => patchColumn(idx, { addJustifications: e.target.checked }) }), ' 算式依据 justification'),
        h('select', { value: item.justificationDepth ?? 'brief', disabled: busy, 'data-concept-justification-depth': idx, 'aria-label': '依据深度', onChange: (e) => patchColumn(idx, { justificationDepth: e.target.value }) }, h('option', { value: 'brief' }, 'brief'), h('option', { value: 'balanced' }, 'balanced'), h('option', { value: 'comprehensive' }, 'comprehensive')),
        isImage ? null : h('label', null, h('input', { type: 'checkbox', checked: item.addReferences === true, disabled: busy, 'data-concept-add-references': idx, onChange: (e) => patchColumn(idx, { addReferences: e.target.checked }) }), ' 原文 references')),
      isImage ? h('p', { className: 'jd-muted', 'data-image-channel-note': idx }, '图像列：走图像通道（不显示不存在的 references，不伪造文字位置）') : null,
      h('div', { 'data-concept-typed-preview': idx }, renderTypedCellInput({ type: resolvedType, value, rawValue, concept: item, error: typeError, busy })),
      h('div', { className: 'jd-actions' }, h('button', { type: 'button', disabled: busy, 'data-concept-column-validate': idx, onClick: () => onValidate?.(item, idx) }, '校验定义'), h('button', { type: 'button', disabled: busy, 'data-concept-column-extract': idx, onClick: () => onExtract?.(item, idx) }, '抽取概念值')),
      typeErrorText ? h('p', { className: 'jd-error', role: 'alert', 'data-concept-error': '1', ...(typeErrorCode ? { 'data-error-code': typeErrorCode } : {}) }, typeErrorText) : null)
  })
  return h('div', { className: 'jd-column-editor jd-concept-column-editor', 'data-concept-column-editor': '1' },
    h('div', { className: 'jd-change-meta' }, h('strong', null, '概念列编辑器'), h('span', null, '七类概念：字符串/布尔/数值/评分/日期/标签/对象 · 同 run 内冻结不改')),
    rows.length ? rows : h('p', { className: 'jd-muted', 'data-concept-column-empty': '1' }, '尚未定义概念列'),
    listError ? h('p', { className: 'jd-error', role: 'alert', 'data-concept-error': '1', ...(listErrorCode ? { 'data-error-code': listErrorCode } : {}) }, listError) : null)
}

const decisionDisplayValue = (v) => (v == null ? '—' : typeof v === 'string' ? v : safeJson(v, String(v)))
const decisionProbabilityText = (p) => (p == null ? '' : safeJson(p, String(p)))

function renderDecisionResults(resultRows, itemRows, currentMode, columnLabel) {
  if (resultRows.length) {
    return resultRows.map((row, i) => {
      const refused = row?.status === 'refused' || row?.refused === true, itemNative = row?.transport === 'native', showProb = currentMode === 'native' && itemNative && !refused
      const prob = row?.probability !== undefined ? row.probability : (row?.optionProbabilities !== undefined ? row.optionProbabilities : null)
      return h('div', { key: 'dq-' + (row?.questionName || i), className: 'jd-change', 'data-decision-question-result': row?.questionName || String(i), 'data-decision-question-status': refused ? 'refused' : String(row?.status || 'answered'), 'data-decision-question-transport': String(row?.transport || (currentMode === 'native' ? 'native' : 'plain')), ...(refused ? { 'data-decision-refused': '1' } : {}) },
        h('div', { className: 'jd-change-meta' }, h('strong', null, '题目 ' + String(row?.questionName || '#') + (row?.answerType ? ' · ' + String(row.answerType) : '')), h('span', null, refused ? '拒答（未决，走子范围回退）' : '已答')),
        showProb ? h('div', { className: 'jd-muted', 'data-decision-probability-json': '1' }, '原生概率/选项：', decisionProbabilityText(prob === null ? null : (prob ?? row?.optionProbabilities ?? row?.probabilities ?? null)), row?.chosenOption != null ? ' · 选择 ' + String(row.chosenOption) : '', row?.probability !== undefined ? ' · yes 概率 ' + String(row.probability) : '') : null)
    })
  }
  return itemRows.map((it, i) => {
    const itemNative = it?.transport === 'native'
    return h('div', { key: 'di-' + i, className: 'jd-change', 'data-decision-item': String(i), 'data-decision-item-transport': String(it?.transport || 'plain') },
      h('div', { className: 'jd-change-meta' }, h('strong', null, String(it?.conceptName || columnLabel || '决策列') + ' · ' + String(it?.type || '')), h('span', null, itemNative ? '原生判定（transport=native）' : '普通抽取（transport=plain）')),
      h('p', null, '值：', h('span', { 'data-decision-item-value': String(i) }, decisionDisplayValue(it?.value))),
      currentMode === 'native' && itemNative ? h('div', { className: 'jd-muted', 'data-decision-probability-json': '1' }, '原生概率：', decisionProbabilityText(it?.probabilities), it?.threshold !== undefined ? ' · 阈值 ' + String(it.threshold) : '') : null)
  })
}

export function renderDecisionColumnPanel({ column = {}, columns = [], mode = 'plain', nativeConfigured = false, decisionThreshold = 0.5, items = [], results = [], refusedQuestions = [], fallbackComparison = null, model = '', error = '', busy = false, onChangeMode, onThresholdChange, onRun, onValidate, onBackfill } = {}) {
  const currentMode = mode === 'native' ? 'native' : 'plain', tr = Number(decisionThreshold), threshold = Number.isFinite(tr) && tr > 0 && tr <= 1 ? tr : 0.5
  const columnsList = Array.isArray(columns) && columns.length ? columns : (column && Object.keys(column).length ? [column] : [])
  const resultRows = Array.isArray(results) ? results : [], itemRows = Array.isArray(items) ? items : [], refusedList = Array.isArray(refusedQuestions) ? refusedQuestions : []
  const hasNativeItem = itemRows.some((it) => it && it.transport === 'native'), columnLabel = String(columnsList[0]?.name || column.name || '')
  const resultNodes = renderDecisionResults(resultRows, itemRows, currentMode, columnLabel)
  const compareRows = fallbackComparison ? (Array.isArray(fallbackComparison) ? fallbackComparison : (Array.isArray(fallbackComparison.rows) ? fallbackComparison.rows : [])) : []
  return h('div', { className: 'jd-column-editor jd-decision-column-panel', 'data-decision-column-panel': '1', 'data-decision-mode': currentMode, 'data-decision-native-configured': nativeConfigured ? '1' : '0', 'data-decision-model': String(model || '') },
    h('div', { className: 'jd-change-meta' }, h('strong', null, '决策列面板' + (columnLabel ? ' · ' + columnLabel : '')), h('span', null, '普通抽取 / 原生 Decision（可选）；阈值 ' + String(threshold) + '；每题带选项与阈值')),
    h('div', { className: 'jd-actions', 'data-decision-mode-switch': '1' },
      h('button', { type: 'button', disabled: busy, 'data-decision-mode': 'plain', 'aria-pressed': currentMode === 'plain' ? 'true' : 'false', onClick: () => onChangeMode?.('plain') }, '普通抽取（默认模型）'),
      h('button', { type: 'button', disabled: busy || !nativeConfigured, 'data-decision-mode': 'native', 'aria-pressed': currentMode === 'native' ? 'true' : 'false', title: nativeConfigured ? '经 turn.classification 薄通道与 postClassifierRequest 取得原生概率判定' : 'decision_unconfigured：未配置 Decision 兼容服务/模型', onClick: () => { if (nativeConfigured) onChangeMode?.('native') } }, '原生 Decision'),
      !nativeConfigured ? h('span', { className: 'jd-muted', 'data-decision-unconfigured-note': '1' }, '原生 Decision 未配置（decision_unconfigured）：仅普通抽取可用；普通抽取与手工填格不受影响') : null),
    h('label', { className: 'jd-muted', 'data-decision-threshold-control': '1' }, '判定阈值 ', h('input', { type: 'number', min: 0.01, max: 1, step: 0.05, value: String(threshold), disabled: busy, 'data-decision-threshold': '1', 'aria-label': '决策阈值（0 < 阈值 ≤ 1）', onChange: (e) => onThresholdChange?.(Number(e.target.value)) }), h('span', { 'data-decision-threshold-value': '1' }, '当前阈值 ' + String(threshold) + '（逐题按概念/题目阈值判定；仅 yes/no 类题使用）')),
    currentMode === 'plain' ? h('p', { className: 'jd-muted', 'data-decision-probability-hidden': '1' }, '普通模式不显示概率：默认模型能交同一 typed 值，但原生概率 UNKNOWN，不伪等价。') : null,
    hasNativeItem && currentMode === 'native' ? h('span', { className: 'jd-muted', 'data-decision-transport': 'native' }, 'transport=native · 模型 ' + String(model || '（未标注）')) : h('span', { className: 'jd-muted', 'data-decision-transport': 'plain' }, 'transport=plain'),
    h('div', { 'data-decision-results': '1' }, resultNodes.length ? resultNodes : (itemRows.length ? [] : h('p', { className: 'jd-muted' }, '尚无判定结果'))),
    refusedList.length ? h('div', { 'data-decision-refused-list': '1' }, h('strong', null, '未决/拒答题（' + refusedList.length + '）：'), refusedList.map((n, i) => h('span', { key: 'rf-' + i, 'data-decision-refused-question': String(n) }, String(n) + (i < refusedList.length - 1 ? '、' : '')))) : null,
    compareRows.length ? h('div', { 'data-decision-fallback-compare': '1' }, [h('strong', { key: 'fb-title' }, '回退前后答案对比（仅拒答子范围交备用模型）'), ...compareRows.map((r, i) => h('div', { key: 'fb-' + i, className: 'jd-muted', 'data-decision-fallback-row': r?.questionName || String(i) }, h('span', null, String(r?.questionName || ('题 ' + i)) + '：'), h('span', { 'data-decision-fallback-before': '1' }, '回退前 ' + decisionDisplayValue(r?.before ?? '未决/拒答')), ' → ', h('span', { 'data-decision-fallback-after': '1' }, '回退后 ' + decisionDisplayValue(r?.after ?? '仍未决'))))]) : null,
    conceptErrorText(error) ? h('p', { className: 'jd-error', role: 'alert', 'data-decision-error': '1', 'data-error-code': conceptErrorCode(error) }, conceptErrorText(error)) : null,
    h('div', { className: 'jd-actions' },
      h('button', { type: 'button', disabled: busy || columnsList.length === 0, 'data-decision-run': '1', onClick: () => onRun?.({ mode: currentMode, threshold }) }, busy ? '判定中…' : '运行决策列'),
      h('button', { type: 'button', disabled: busy || columnsList.length === 0, 'data-decision-validate': '1', onClick: () => onValidate?.({ mode: currentMode, threshold }) }, '校验配置'),
      onBackfill ? h('button', { type: 'button', disabled: busy, 'data-decision-backfill': '1', onClick: () => onBackfill({ mode: currentMode, threshold }) }, '回填拒答子范围') : null))
}
