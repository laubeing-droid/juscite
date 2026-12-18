// P06-W04 / A0829-A0835/A1171：ContextGem 七类概念值严格校验层。
//
// 来源：contextgem 1.7.0（Apache-2.0，20261206_克隆）
//   - contextgem/internal/base/concepts.py（_Concept 68–169、_StringConcept 173–215、
//     _BooleanConcept 218–267、_NumericalConcept 270–326、_RatingConcept 329–475、
//     _JsonObjectConcept 478–882、_DateConcept 884–970、_LabelConcept 972–1162）
//   - contextgem/internal/items.py（_StringItem/_BooleanItem/_IntegerItem/_FloatItem/
//     _IntegerOrFloatItem/_JsonObjectItem/_DateItem/_LabelItem 25–284）
//   - contextgem/internal/typings/types.py 38–40（NonEmptyStr 严格修剪）
//   - contextgem/internal/utils.py 1651–1668（_group_instances_by_fields，本文件经
//     ./extraction.js 复用同实现，不另写第二份）
//   - contextgem/internal/typings/strings_to_types.py / types_to_strings.py 的白名单
//     类型字符串解析思路（无 eval；本文件用 JSON Schema 结构描述表达，值校验经已装
//     @earendil-works/pi-schema compile 执行）
//
// 转写口径：每个校验函数是纯函数，返回 {ok:true, value, rawValue, ...} 或
// {ok:false, code, error}；错误描述绝不携带输入值本身（模型输出可能进日志）。
// 布尔三态：true / false / 显式未答（null 仅在 concept.unanswered 允许时）；
// 空值、字符串 'false'、数字 0/1 一律拒绝，不强转。日期按源 DD-MM-YYYY 解析，
// 输出 ISO 供 UI 显示，rawValue 原文保留；非法/歧义日期具名拒绝。
import { compile } from '@earendil-works/pi-schema'

export { groupInstancesByFields } from './extraction.js'

function ok(value, extra = {}) {
  return { ok: true, value, ...extra }
}

function reject(code, error, extra = {}) {
  return { ok: false, code, error, ...extra }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

// ---------------------------------------------------------------------------
// 类型映射（七个 canonical 类型；别名沿用 W01 旧 valueType 词汇）
// ---------------------------------------------------------------------------

function normalizeNumericType(value) {
  const raw = value === undefined || value === null || value === '' ? 'any' : String(value).trim().toLowerCase()
  if (raw === 'int' || raw === 'integer') return 'int'
  if (raw === 'float' || raw === 'number') return 'float'
  if (raw === 'any') return 'any'
  return ''
}

/** 概念类型别名归一到 CONCEPT_VALUE_TYPES 的七个键；未知返回 ''。 */
export function normalizeConceptType(type) {
  const raw = typeof type === 'string' ? type.trim() : ''
  if (raw === '') return 'str'
  const key = raw.toLowerCase()
  const aliases = {
    str: 'str', string: 'str',
    bool: 'bool', boolean: 'bool',
    numeric: 'numeric', numerical: 'numeric', number: 'numeric', int: 'numeric', integer: 'numeric', float: 'numeric', any: 'numeric',
    rating: 'rating',
    date: 'date',
    labels: 'labels', label: 'labels',
    json: 'json', jsonobject: 'json', json_object: 'json', object: 'json',
  }
  return aliases[key] ?? ''
}

/** 数值类型别名：type 为 int/float/any 时同时给出 numericType 默认值。 */
export function numericTypeFromRawType(type) {
  const key = typeof type === 'string' ? type.trim().toLowerCase() : ''
  if (key === 'int' || key === 'integer') return 'int'
  if (key === 'float' || key === 'number') return 'float'
  if (key === 'any') return 'any'
  return ''
}

// ---------------------------------------------------------------------------
// 评分量表 / 标签配置 / 对象结构（配置期校验，值期共用）
// ---------------------------------------------------------------------------

export function normalizeRatingScale(scale) {
  let start, end
  if (Array.isArray(scale) && scale.length === 2) { start = scale[0]; end = scale[1] }
  else if (isPlainObject(scale) && 'start' in scale && 'end' in scale) { start = scale.start; end = scale.end }
  else return reject('invalid_rating_scale', '评分概念需提供 [start, end] 或 {start, end} 整数对量表')
  if (typeof start !== 'number' || typeof end !== 'number' || !Number.isInteger(start) || !Number.isInteger(end)) {
    return reject('invalid_rating_scale', '评分量表起点与终点必须是整数')
  }
  if (start < 0) return reject('invalid_rating_scale', '评分量表起点必须 >= 0')
  if (end <= 0) return reject('invalid_rating_scale', '评分量表终点必须 > 0')
  if (end <= start) return reject('invalid_rating_scale', '评分量表终点必须大于起点')
  return ok(Object.freeze({ start, end }))
}

/** 标签概念配置：至少 2 个、非空、大小写不敏感唯一；classificationType 只允许两态。 */
export function normalizeLabelConfig(concept = {}) {
  const labelsRaw = Array.isArray(concept?.labels) ? concept.labels : []
  const labels = []
  const seen = new Set()
  for (const item of labelsRaw) {
    if (typeof item !== 'string') return reject('invalid_label_config', '标签配置每项必须是非空字符串')
    const label = item.trim()
    if (label === '') return reject('invalid_label_config', '标签配置不允许空标签')
    const lower = label.toLowerCase()
    if (seen.has(lower)) return reject('invalid_label_config', '标签配置不允许大小写不敏感重复')
    seen.add(lower)
    labels.push(label)
  }
  if (labels.length < 2) return reject('invalid_label_config', '标签配置至少需要 2 个不重复标签')
  const typeRaw = concept?.classificationType ?? concept?.classification_type ?? 'multi_class'
  const classificationType = String(typeRaw).trim() === 'multi_label' ? 'multi_label' : (String(typeRaw).trim() === 'multi_class' ? 'multi_class' : '')
  if (!classificationType) return reject('invalid_label_config', '标签分类类型只允许 multi_class 或 multi_label')
  return ok({ labels: Object.freeze(labels), classificationType })
}

// ---- 结构描述 → JSON Schema（白名单，无 eval） ----

const PRIMITIVE_SCHEMAS = {
  str: { type: 'string' },
  string: { type: 'string' },
  int: { type: 'integer' },
  integer: { type: 'integer' },
  float: { type: 'number' },
  number: { type: 'number' },
  bool: { type: 'boolean' },
  boolean: { type: 'boolean' },
  null: { type: 'null' },
  none: { type: 'null' },
  nonetype: { type: 'null' },
  any: {},
}

function splitTopLevel(text, separator) {
  const parts = []
  let depth = 0
  let quote = ''
  let current = ''
  for (const ch of text) {
    if (quote) {
      current += ch
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; current += ch; continue }
    if (ch === '[' || ch === '(' || ch === '{') depth += 1
    if (ch === ']' || ch === ')' || ch === '}') depth -= 1
    if (ch === separator && depth === 0) { parts.push(current); current = ''; continue }
    current += ch
  }
  parts.push(current)
  return parts.map(part => part.trim())
}

function parseLiteralToken(token) {
  const trimmed = token.trim()
  if (trimmed === '') return { ok: false }
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    try {
      const value = trimmed.startsWith('"') ? JSON.parse(trimmed) : trimmed.slice(1, -1)
      return { ok: true, value }
    } catch { return { ok: false } }
  }
  if (/^(true|false)$/i.test(trimmed)) return { ok: true, value: trimmed.toLowerCase() === 'true' }
  if (/^(null|none)$/i.test(trimmed)) return { ok: true, value: null }
  if (/^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/.test(trimmed)) return { ok: true, value: Number(trimmed) }
  return { ok: false }
}

function structuredDescriptorToSchema(desc, path) {
  if (typeof desc === 'string') {
    const text = desc.trim()
    if (text === '') return reject('invalid_structure_type', `结构字段 ${path} 的类型描述为空`)
    // Optional[...]：仅基础类型 / Literal / 这些的联合；复杂 Optional 原禁用分支具名拒绝
    const optionalMatch = /^(?:typing\.)?Optional\[([\s\S]+)\]$/.exec(text)
    if (optionalMatch) {
      const inner = optionalMatch[1].trim()
      if (/^(list|List|dict|Dict|object|Object|set|Set)\b/.test(inner) || inner.startsWith('{') || inner.startsWith('[') || inner.startsWith('Literal[') === false && /^[A-Z][A-Za-z0-9_]*$/.test(inner)) {
        return reject('invalid_optional_type', `Optional 仅支持基础类型或 Literal（字段 ${path}）`)
      }
      const converted = structuredDescriptorToSchema(inner, path)
      if (!converted.ok) return converted
      return { ok: true, schema: { anyOf: [converted.schema, { type: 'null' }] }, optional: true }
    }
    // 联合：str | int / str | None
    const unionParts = splitTopLevel(text, '|')
    if (unionParts.length > 1) {
      const schemas = []
      let optional = false
      for (const part of unionParts) {
        const lower = part.toLowerCase()
        if (lower === 'null' || lower === 'none') { optional = true; schemas.push({ type: 'null' }); continue }
        if (/^(list|List|dict|Dict|object|Object|set|Set)\b/.test(part) || isPlainObject(part)) {
          return reject('unsupported_structure_type', `联合类型只支持白名单基础类型与 Literal（字段 ${path}）`)
        }
        const converted = structuredDescriptorToSchema(part, path)
        if (!converted.ok) return converted
        schemas.push(converted.schema)
        if (converted.optional) optional = true
      }
      if (!schemas.length) return reject('invalid_structure_type', `联合类型为空（字段 ${path}）`)
      return { ok: true, schema: schemas.length === 1 ? schemas[0] : { anyOf: schemas }, optional }
    }
    // Literal[...]
    const literalMatch = /^(?:typing\.)?Literal\[([\s\S]+)\]$/.exec(text)
    if (literalMatch) {
      const tokens = splitTopLevel(literalMatch[1], ',')
      const values = []
      for (const token of tokens) {
        const parsed = parseLiteralToken(token)
        if (!parsed.ok) return reject('invalid_literal_value', `Literal 只接受 JSON 基础字面量（字段 ${path}）`)
        values.push(parsed.value)
      }
      if (!values.length) return reject('invalid_literal_value', `Literal 至少需要 1 个字面量（字段 ${path}）`)
      return { ok: true, schema: { enum: values }, optional: values.includes(null) }
    }
    // list[T] / List[T]
    const listMatch = /^(?:list|List)\[([\s\S]+)\]$/.exec(text)
    if (listMatch) {
      const converted = structuredDescriptorToSchema(listMatch[1].trim(), `${path}[]`)
      if (!converted.ok) return converted
      return { ok: true, schema: { type: 'array', items: converted.schema }, optional: false }
    }
    // 类 dict / dict[K,V] 原禁用分支具名
    if (/^(?:dict|Dict|mapping|Mapping|defaultdict|set|Set|tuple|Tuple|Union|typing\.)/.test(text) || /^(dict|Dict)\[/.test(text)) {
      return reject('unsupported_structure_type', `不支持的类型描述（字段 ${path}）：类 dict/集合/元组不允许作为对象概念结构`)
    }
    const lower = text.toLowerCase()
    if (Object.prototype.hasOwnProperty.call(PRIMITIVE_SCHEMAS, lower)) {
      let optional = false
      let key = lower
      if (lower.endsWith('?')) {
        optional = true
        key = lower.slice(0, -1)
        if (!Object.prototype.hasOwnProperty.call(PRIMITIVE_SCHEMAS, key)) return reject('invalid_structure_type', `未知类型描述 ${path}`)
      }
      const schema = { ...PRIMITIVE_SCHEMAS[key] }
      return { ok: true, schema: optional ? { anyOf: [schema, { type: 'null' }] } : schema, optional }
    }
    if (text.endsWith('?')) {
      const inner = structuredDescriptorToSchema(text.slice(0, -1), path)
      if (!inner.ok) return inner
      return { ok: true, schema: { anyOf: [inner.schema, { type: 'null' }] }, optional: true }
    }
    return reject('unsupported_structure_type', `未知或不允许的类型描述（字段 ${path}）`)
  }
  if (Array.isArray(desc)) {
    if (desc.length !== 1) return reject('invalid_structure_list', `列表结构描述必须恰含 1 个元素类型（字段 ${path}）`)
    const inner = structuredDescriptorToSchema(desc[0], `${path}[]`)
    if (!inner.ok) return inner
    if (inner.optional) return reject('invalid_optional_type', `列表元素不能是可省/可空复合描述（字段 ${path}）`)
    return { ok: true, schema: { type: 'array', items: inner.schema }, optional: false }
  }
  if (isPlainObject(desc)) {
    const nested = structureMapToSchema(desc, path)
    if (!nested.ok) return nested
    return { ok: true, schema: nested.schema, optional: false }
  }
  return reject('invalid_structure_type', `结构字段 ${path} 的描述类型不受支持`)
}

function structureMapToSchema(map, path) {
  if (!isPlainObject(map)) return reject('invalid_structure', `结构 ${path} 必须是对象`)
  const keys = Object.keys(map)
  if (keys.length === 0) return reject('empty_structure', `结构 ${path} 不能为空对象`)
  const properties = {}
  const required = []
  for (const key of keys) {
    if (key.trim() === '') return reject('invalid_structure_key', `结构 ${path} 存在空键`)
    if (key.startsWith('_')) return reject('invalid_structure_key', `结构 ${path} 不允许下划线开头键`)
    const converted = structuredDescriptorToSchema(map[key], `${path}.${key}`)
    if (!converted.ok) return converted
    properties[key] = converted.schema
    if (!converted.optional) required.push(key)
  }
  return { ok: true, schema: { type: 'object', properties, required, additionalProperties: false }, optional: false }
}

function looksLikeJsonSchema(value) {
  if (!isPlainObject(value)) return false
  return typeof value.type === 'string' || Array.isArray(value.type)
    || 'properties' in value || 'anyOf' in value || 'oneOf' in value || 'allOf' in value
    || 'enum' in value || '$ref' in value || '$defs' in value || 'items' in value
}

function assertNoUnderscoreProperties(schema, path = '$') {
  if (!isPlainObject(schema)) return null
  if (isPlainObject(schema.properties)) {
    for (const key of Object.keys(schema.properties)) {
      if (key.startsWith('_')) return reject('invalid_structure_key', `结构 ${path} 不允许下划线开头键`)
      const inner = assertNoUnderscoreProperties(schema.properties[key], `${path}.${key}`)
      if (inner) return inner
    }
  }
  for (const key of ['items', 'additionalProperties', 'not']) {
    if (isPlainObject(schema[key])) {
      const inner = assertNoUnderscoreProperties(schema[key], `${path}.${key}`)
      if (inner) return inner
    }
  }
  for (const key of ['anyOf', 'oneOf', 'allOf']) {
    if (Array.isArray(schema[key])) {
      for (const child of schema[key]) {
        const inner = assertNoUnderscoreProperties(child, `${path}.${key}`)
        if (inner) return inner
      }
    }
  }
  if (isPlainObject(schema.$defs)) {
    for (const child of Object.values(schema.$defs)) {
      const inner = assertNoUnderscoreProperties(child, `${path}.$defs`)
      if (inner) return inner
    }
  }
  return null
}

/**
 * 把概念 structure 描述归一成 JSON Schema（支持 JSON Schema 原件或类型描述字典）。
 * 动态 string 键（additionalProperties:{type:'string'}）本地可用（dynamicKeys=true），
 * provider strict schema 会另由 extraction-output 具名拒绝。
 */
export function normalizeConceptStructure(structure) {
  if (!isPlainObject(structure)) return reject('invalid_structure', '对象概念 structure 必须是 JSON Schema 或类型描述对象')
  let schema
  let dynamicKeys = false
  if (looksLikeJsonSchema(structure)) {
    schema = JSON.parse(JSON.stringify(structure))
    if (schema.type === 'object' || isPlainObject(schema.properties)) {
      const props = isPlainObject(schema.properties) ? Object.keys(schema.properties) : []
      const hasDynamic = (isPlainObject(schema.additionalProperties) || schema.additionalProperties === true || isPlainObject(schema.patternProperties))
      if (props.length === 0 && !hasDynamic) return reject('empty_structure', '对象概念结构不能为空（无字段且无动态键）')
      dynamicKeys = Boolean(isPlainObject(schema.additionalProperties) || schema.additionalProperties === true || isPlainObject(schema.patternProperties))
    }
    const badKey = assertNoUnderscoreProperties(schema)
    if (badKey) return badKey
    try { compile(schema) } catch { return reject('invalid_structure_schema', '对象概念 JSON Schema 无法编译') }
    return { ok: true, schema, dynamicKeys }
  }
  const converted = structureMapToSchema(structure, '$')
  if (!converted.ok) return converted
  schema = converted.schema
  try { compile(schema) } catch { return reject('invalid_structure_schema', '对象概念结构无法转为可编译 JSON Schema') }
  return { ok: true, schema, dynamicKeys: false }
}

// ---------------------------------------------------------------------------
// 七个类型化值校验器
// ---------------------------------------------------------------------------

/** A0829 StringConcept：严格字符串，修剪空白后非空；rawValue 保留原值（原始空白另存）。 */
export function validateStringConceptValue(value, concept = {}) {
  void concept
  if (typeof value !== 'string') return reject('invalid_string_type', '字符串概念只接受字符串值')
  const trimmed = value.trim()
  if (trimmed === '') return reject('empty_string_value', '字符串概念不接受空字符串或纯空白')
  return ok(trimmed, { rawValue: value })
}

/**
 * A0830 BooleanConcept：严格 true/false；不给该字段（或空 items）走显式未答态，
 * 只有 concept.unanswered/allowUnanswered 显式开启时才把 null 视作未答；字符串/false 数字不强转。
 */
export function validateBooleanConceptValue(value, concept = {}) {
  if (value === true || value === false) {
    return ok(value, { rawValue: value, state: value ? 'true' : 'false' })
  }
  if (value === null && (concept?.unanswered === true || concept?.allowUnanswered === true)) {
    return ok(null, { rawValue: null, state: 'unanswered', answered: false })
  }
  return reject('invalid_boolean_value', '布尔概念只接受严格布尔值（不接受字符串/数字强转）')
}

/** A0831 NumericalConcept：numeric_type=int/float/any；拒错误类型、非有限值、布尔与超安全整数。 */
export function validateNumericalConceptValue(value, concept = {}) {
  const numericType = normalizeNumericType(concept?.numericType ?? concept?.numeric_type ?? 'any')
  if (!numericType) return reject('invalid_numeric_type', '数值概念 numericType 只允许 int/float/any')
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return reject('invalid_number_value', '数值概念只接受有限数值')
  }
  if (Math.abs(value) > Number.MAX_SAFE_INTEGER) {
    return reject('unsafe_number_value', '数值超出 JS 安全整数范围；大额原文请按字符串原值保存，拒绝四舍五入')
  }
  if (numericType === 'int' && !Number.isInteger(value)) {
    return reject('expected_integer_value', '数值概念要求整数')
  }
  // 超安全整数已由上方拦截（Number.isInteger 但 !isSafeInteger）；
  // float/any 接受非整数有限数；浮点金额若需精确保值请使用 str 列保存原文。
  return ok(value, { rawValue: value, numericType })
}

/** A0832 RatingConcept：整数评分且落在 [start, end] 内；越界/非整数/布尔拒。 */
export function validateRatingConceptValue(value, concept = {}) {
  const scale = normalizeRatingScale(concept?.ratingScale ?? concept?.rating_scale)
  if (!scale.ok) return scale
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    return reject('invalid_rating_value', '评分概念只接受整数评分')
  }
  if (value < scale.value.start || value > scale.value.end) {
    return reject('rating_out_of_range', `评分超出量表范围 ${scale.value.start} 到 ${scale.value.end}`)
  }
  return ok(value, { rawValue: value, ratingScale: { ...scale.value } })
}

const DATE_DD_MM_YYYY = /^(\d{2})-(\d{2})-(\d{4})$/
const DATE_AMBIGUOUS_SEP = /^\d{1,2}[./]\d{1,2}[./]\d{4}$/
const DATE_YEAR_MONTH = /^\d{4}[-/]\d{1,2}$/

/**
 * A0833 DateConcept：源格式 DD-MM-YYYY → 日历校验通过后输出 ISO（YYYY-MM-DD）供 UI 显示，
 * rawValue/original 保原文；闰日可读，2 月 30 日拒；斜杠顺序不明/仅年月不猜，具名留待核对。
 */
export function validateDateConceptValue(value, concept = {}) {
  void concept
  if (typeof value !== 'string') return reject('invalid_date_type', "日期概念只接受 'DD-MM-YYYY' 字符串")
  const raw = value
  const trimmed = value.trim()
  if (trimmed === '') return reject('empty_date_value', '日期概念不接受空字符串')
  if (DATE_YEAR_MONTH.test(trimmed)) return reject('incomplete_date', '仅年月不是完整日期，留待人工核对')
  if (DATE_AMBIGUOUS_SEP.test(trimmed)) return reject('ambiguous_date_order', '斜杠或点分隔日期无日月顺序依据，留待人工核对，不猜测')
  const match = DATE_DD_MM_YYYY.exec(trimmed)
  if (!match) return reject('invalid_date_format', "日期格式须为 'DD-MM-YYYY'")
  const day = Number(match[1])
  const month = Number(match[2])
  const year = Number(match[3])
  const probe = new Date(Date.UTC(year, month - 1, day))
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    return reject('invalid_calendar_date', '日期在日历上不存在')
  }
  const iso = `${match[3]}-${match[2]}-${match[1]}`
  return ok(iso, { rawValue: raw, original: raw, display: iso })
}

/** A0834 LabelConcept：枚举内且大小写不敏感唯一；multi_class 恰 1，multi_label 可多值；空 labels 拒。 */
export function validateLabelConceptValue(value, concept = {}) {
  const config = normalizeLabelConfig(concept)
  if (!config.ok) return config
  const { labels, classificationType } = config.value
  let list
  if (Array.isArray(value)) list = value
  else if (isPlainObject(value)) {
    if (Object.keys(value).some(key => key !== 'labels')) {
      return reject('invalid_label_value_shape', '标签概念值只允许键 labels')
    }
    list = value.labels
  } else return reject('invalid_label_value_shape', '标签概念值须为 {labels: [...]} 对象')
  if (!Array.isArray(list) || list.length === 0) {
    return reject('empty_labels_value', '标签概念值须含至少 1 个标签；无适用时为空 items 而非空 labels')
  }
  const normalized = []
  const seen = new Set()
  for (const item of list) {
    if (typeof item !== 'string') return reject('invalid_label_type', '标签项须是非空字符串')
    const label = item.trim()
    if (label === '') return reject('invalid_label_type', '标签项须是非空字符串')
    const lower = label.toLowerCase()
    if (seen.has(lower)) return reject('duplicate_label_value', '标签项不允许大小写不敏感重复')
    seen.add(lower)
    if (!labels.includes(label)) return reject('invalid_label_value', '标签不在预定义的可用标签枚举内')
    normalized.push(label)
  }
  if (classificationType === 'multi_class' && normalized.length !== 1) {
    return reject('multi_class_requires_single', 'multi_class 标签概念必须恰选 1 个标签')
  }
  return ok({ labels: normalized }, {
    rawValue: value, labels: normalized, classificationType,
  })
}

const structureValidatorCache = new Map()

function compiledStructureValidator(structure) {
  const normalized = normalizeConceptStructure(structure)
  if (!normalized.ok) return normalized
  const key = JSON.stringify(normalized.schema)
  let validator = structureValidatorCache.get(key)
  if (!validator) {
    try { validator = compile(normalized.schema) } catch { return reject('invalid_structure_schema', '对象概念 JSON Schema 无法编译') }
    if (structureValidatorCache.size > 256) structureValidatorCache.clear()
    structureValidatorCache.set(key, validator)
  }
  return ok(validator, { dynamicKeys: normalized.dynamicKeys === true })
}

function sanitizeStructureErrors(errors) {
  return (Array.isArray(errors) ? errors : []).slice(0, 8).map(error => ({
    path: typeof error?.path === 'string' ? error.path : '$',
    keyword: typeof error?.keyword === 'string' ? error.keyword : 'invalid',
  }))
}

/** A1171 JsonObjectConcept：根结构非空对象；经 pi-schema compile 校验；错误不含输入值。 */
export function validateJsonObjectConceptValue(value, concept = {}) {
  const compiled = compiledStructureValidator(concept?.structure)
  if (!compiled.ok) return compiled
  if (!isPlainObject(value)) return reject('invalid_object_value', '对象概念只接受 JSON 对象值')
  if (Object.keys(value).length === 0) return reject('empty_object_value', '对象概念值不能为空对象')
  let errors
  try { errors = compiled.value.errors(value) } catch { return reject('invalid_object_value', '对象概念值结构校验失败') }
  if (Array.isArray(errors) && errors.length > 0) {
    return reject('invalid_object_value', '对象概念值不符合结构约束', { errors: sanitizeStructureErrors(errors) })
  }
  return ok(value, { rawValue: value, dynamicKeys: compiled.dynamicKeys === true })
}

/** 七个 canonical 类型 → 值校验函数映射（CONCEPT_VALUE_TYPES 共用同一份定义）。 */
export const CONCEPT_VALUE_TYPES = Object.freeze({
  str: validateStringConceptValue,
  bool: validateBooleanConceptValue,
  numeric: validateNumericalConceptValue,
  rating: validateRatingConceptValue,
  date: validateDateConceptValue,
  labels: validateLabelConceptValue,
  json: validateJsonObjectConceptValue,
})

/** 按 concept.type/valueType 分派校验（未知类型具名拒绝，不静默接纳）。 */
export function validateConceptValue(concept = {}, value) {
  const rawType = concept?.type ?? concept?.valueType ?? concept?.value_type ?? 'str'
  const typeKey = normalizeConceptType(rawType)
  if (!typeKey || !Object.prototype.hasOwnProperty.call(CONCEPT_VALUE_TYPES, typeKey)) {
    return reject('invalid_concept_type', `概念类型不受支持（允许：${Object.keys(CONCEPT_VALUE_TYPES).join('/')}）`)
  }
  return CONCEPT_VALUE_TYPES[typeKey](value, concept)
}
