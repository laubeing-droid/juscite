// P06-W01 / A0839/A0843：ContextGem 抽取输出解析、严格 schema 组合与校验回环。
//
// 来源：contextgem 1.7.0（Apache-2.0，20261206_克隆）
//   - contextgem/internal/llm_output_structs/strict_structured_output.py（全 260 行）：
//     _build_strict_extraction_response_format / _unwrap_strict_extraction_response /
//     _normalize_strict_schema / _replace_value_schemas / _set_identifier_enum / 根包装。
//   - contextgem/internal/utils.py 1107–1419：_remove_thinking_content_from_llm_output /
//     _get_finite_float / _reject_json_constant / _parse_llm_output_as_json /
//     _get_position_from_prompt_id / _get_sentence_position_from_prompt_id。
//   - contextgem/internal/llm_output_structs/aspect_structs.py 22–116 与
//     concept_structs.py 1–141：动态输出结构与 _LabelConceptItemValueModel。
//
// 转写口径（A0843）：Pydantic 边界改由已装 @earendil-works/pi-schema 1.7.0 的
// compile(schema) 执行（非自研校验器，无类型强制转换/coerce）；JSON 解析拒绝
// NaN/Infinity/1e400 等非有限数、超 JS 安全整数、截断 JSON 与根标量；严格位置
// ID 按 A<pos>/C<pos>/P<pos>/P<pos>-S<pos> 口径校验；公开错误只保留稳定错误码、
// 字段路径与关健字，不拼接 raw 模型文本或文档值。失败由调用方（matrix.js）按
// invalidDataRetries 重试，本模块不自带重试循环。
import { compile } from '@earendil-works/pi-schema'

export const STRICT_RESPONSE_NAME = 'contextgem_extraction'

const RE_PROMPT_IDS = {
  A: /^A(0|[1-9][0-9]*)$/,
  C: /^C(0|[1-9][0-9]*)$/,
  P: /^P(0|[1-9][0-9]*)$/,
}
const RE_PROMPT_SENTENCE_ID = /^P(0|[1-9][0-9]*)-S(0|[1-9][0-9]*)$/
const RE_JSON_CODE_BLOCK = /^```json\s*([\s\S]*?)\s*```$/

function outputError(code, message, path = '$', keyword = code) {
  return { ok: false, code, message, errors: [{ path, keyword, message }] }
}

function fail(code, message) {
  const error = new Error(message)
  error.code = code
  return error
}

function nonEmptyStringSchema() {
  return { type: 'string', minLength: 1 }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function deepClone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

/** 转写 utils.py 1107–1160：仅剥除开头 thinking 包裹；剥后为空 => null。 */
export function removeThinkingContent(outputStr) {
  if (typeof outputStr !== 'string') return null
  try {
    let text = outputStr.trim()
    if (text.startsWith(' thinking') || text.startsWith('<think')) {
      let endTagPos = text.indexOf('</think>')
      let endLength = '</think>'.length
      if (endTagPos === -1 && text.startsWith('<think')) {
        endTagPos = text.indexOf('</think>')
        endLength = '</think>'.length
      }
      if (endTagPos !== -1) {
        text = text.slice(endTagPos + endLength).trim()
        if (!text) return null
        return text
      }
    }
    return text
  } catch {
    return null
  }
}

/** 转写 utils.py 1172–1219：解析 JSON 文本并拒绝非有限数/超安全整数。 */
export function parseExtractionText(outputStr) {
  if (outputStr === null || outputStr === undefined) return outputError('empty_output', 'model output is empty')
  if (typeof outputStr !== 'string') {
    if (isPlainObject(outputStr) || Array.isArray(outputStr)) {
      return checkParsedValue(outputStr)
    }
    return outputError('invalid_json', 'model output is not text or JSON container')
  }
  const cleaned = removeThinkingContent(outputStr)
  if (cleaned === null || cleaned === '') return outputError('empty_output', 'model output is blank')
  let parsed
  let failureCode = 'invalid_json'
  try {
    parsed = JSON.parse(cleaned)
  } catch (error) {
    const message = String(error?.message ?? '')
    failureCode = /Unterminated|end of JSON|Unexpected end/i.test(message) ? 'truncated_json' : 'invalid_json'
    // 源实现：先试整段，再试 ```json 代码块包裹。
    const trimmed = cleaned.trim()
    const match = RE_JSON_CODE_BLOCK.exec(trimmed) || /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed)
    if (!match) return outputError(failureCode, 'model output is not valid JSON')
    try {
      parsed = JSON.parse(match[1].trim())
    } catch (nested) {
      const nestedMessage = String(nested?.message ?? '')
      const code = /Unterminated|end of JSON|Unexpected end/i.test(nestedMessage) ? 'truncated_json' : 'invalid_json'
      return outputError(code, 'model output is not valid JSON')
    }
  }
  if (!isPlainObject(parsed) && !Array.isArray(parsed)) {
    return outputError('root_not_container', 'model output root must be a JSON array or object')
  }
  return checkParsedValue(parsed)
}

// 记录卡旧符号名（同一实现）。
export const parseExtractionJson = parseExtractionText

function checkParsedValue(parsed) {
  const issues = []
  const walk = (value, path) => {
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) issues.push({ path: path || '/', keyword: 'number', message: 'non_finite_number' })
      else if (Number.isInteger(value) && !Number.isSafeInteger(value)) issues.push({ path: path || '/', keyword: 'number', message: 'unsafe_integer' })
      return
    }
    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, `${path}/${index}`))
      return
    }
    if (value && typeof value === 'object') {
      for (const key of Object.keys(value)) walk(value[key], `${path}/${key}`)
    }
  }
  walk(parsed, '')
  if (issues.length) {
    return { ok: false, code: issues[0].message, message: 'model output contains an unsupported number', errors: issues }
  }
  return { ok: true, value: parsed }
}

/** 转写 strict_structured_output.py _unwrap_strict_extraction_response。 */
export function unwrapStrictResponse(parsed) {
  if (!isPlainObject(parsed) || Object.keys(parsed).length !== 1 || !Object.prototype.hasOwnProperty.call(parsed, 'items')) return null
  return Array.isArray(parsed.items) ? parsed.items : null
}

export const unwrapStrictExtractionResponse = unwrapStrictResponse

/** 转写 utils.py 1265–1300：严格位置 ID → 位置序号（越界/前导零/杂字符一律抛）。 */
export function promptIdToPosition(promptId, prefix) {
  if (typeof promptId !== 'string') throw fail('invalid_position_id', 'invalid prompt id')
  const pattern = RE_PROMPT_IDS[prefix]
  if (!pattern) throw fail('invalid_position_id', 'invalid prompt id prefix')
  const match = pattern.exec(promptId.trim())
  if (!match) throw fail('invalid_position_id', 'invalid prompt id')
  return Number(match[1])
}

/** 转写 utils.py 1303–1330：句 ID（P<para>-S<sent>）→ 段内句序号。 */
export function sentencePositionFromPromptId(sentenceId, paragraphPosition) {
  if (typeof sentenceId !== 'string') throw fail('invalid_position_id', 'invalid sentence id')
  const match = RE_PROMPT_SENTENCE_ID.exec(sentenceId.trim())
  if (!match || Number(match[1]) !== paragraphPosition) throw fail('invalid_position_id', 'invalid sentence id')
  return Number(match[2])
}

// ---------------------------------------------------------------------------
// Strict schema 组合（转写 strict_structured_output.py）
// ---------------------------------------------------------------------------

/** 转写 _allows_null。 */
function allowsNull(schema) {
  if (!isPlainObject(schema)) return false
  if (schema.type === 'null' || (Array.isArray(schema.type) && schema.type.includes('null'))) return true
  return Array.isArray(schema.anyOf) && schema.anyOf.some(allowsNull)
}

/** 转写 _normalize_strict_schema：object 必填/禁额外键、去掉 title/description/default。 */
export function normalizeStrictSchema(schema, path = 'schema') {
  if (Array.isArray(schema)) {
    schema.forEach((item, index) => { if (isPlainObject(item)) normalizeStrictSchema(item, `${path}[${index}]`) })
    return schema
  }
  if (!isPlainObject(schema)) return schema
  if (schema.type === 'object') {
    const properties = schema.properties ?? {}
    if (!isPlainObject(properties)) throw fail('invalid_strict_schema', `unsupported strict output schema at ${path}`)
    const extra = schema.additionalProperties
    if (extra !== undefined && extra !== false && typeof extra !== 'object') {
      throw fail('invalid_strict_schema', `strict structured output does not support arbitrary object keys at ${path}`)
    }
    if (extra && typeof extra === 'object') {
      throw fail('invalid_strict_schema', `strict structured output does not support arbitrary object keys at ${path}`)
    }
    schema.additionalProperties = false
    const required = new Set(Array.isArray(schema.required) ? schema.required : [])
    const notNullable = Object.entries(properties)
      .filter(([name, propertySchema]) => !required.has(name) && !allowsNull(propertySchema))
      .map(([name]) => name)
    if (notNullable.length) {
      throw fail('invalid_strict_schema', `strict structured output requires every object field to be required or allow null at ${path}: ${notNullable.join(', ')}`)
    }
    schema.required = Object.keys(properties)
  }
  for (const key of Object.keys(schema)) {
    const value = schema[key]
    if (key === 'title' || key === 'description' || key === 'default') {
      delete schema[key]
    } else if (['properties', '$defs', 'definitions', 'patternProperties'].includes(key) && isPlainObject(value)) {
      for (const child of Object.values(value)) {
        if (isPlainObject(child)) normalizeStrictSchema(child, `${path}.${key}`)
      }
    } else if (isPlainObject(value)) {
      normalizeStrictSchema(value, `${path}.${key}`)
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => { if (isPlainObject(item)) normalizeStrictSchema(item, `${path}.${key}[${index}]`) })
    }
  }
  return schema
}

/** 转写 _set_identifier_enum。 */
function setIdentifierEnum(modelSchema, fieldName, identifiers) {
  if (!isPlainObject(modelSchema?.properties)) return
  const fieldSchema = modelSchema.properties[fieldName]
  if (isPlainObject(fieldSchema)) fieldSchema.enum = [...identifiers]
}

/** 严格值类型 schema（转写 _strict_value_type + concept_structs._LabelConceptItemValueModel）。 */
export function valueSchemaForConcept(concept) {
  const valueType = concept?.valueType ?? 'str'
  switch (valueType) {
    case 'str':
      return nonEmptyStringSchema()
    case 'int':
      return { type: 'integer' }
    case 'float':
      return { type: 'number' }
    case 'bool':
      return { type: 'boolean' }
    case 'labels':
      return {
        type: 'object',
        properties: { labels: { type: 'array', items: nonEmptyStringSchema(), minItems: 1 } },
        required: ['labels'],
        additionalProperties: false,
      }
    case 'json': {
      if (!concept?.structure || typeof concept.structure !== 'object') {
        throw fail('invalid_strict_schema', 'json concept requires a fixed object structure for strict structured output')
      }
      return deepClone(concept.structure)
    }
    default:
      throw fail('invalid_strict_schema', 'unsupported concept value type for strict structured output')
  }
}

function conceptValueUnion(concepts) {
  const schemas = []
  const seen = new Set()
  for (const concept of concepts) {
    const schema = valueSchemaForConcept(concept)
    const key = JSON.stringify(schema)
    if (!seen.has(key)) {
      seen.add(key)
      schemas.push(schema)
    }
  }
  if (!schemas.length) throw fail('invalid_strict_schema', 'strict structured output cannot build a value schema for the concepts in this request')
  return schemas.length === 1 ? schemas[0] : { anyOf: schemas }
}

/**
 * 组合未包装的列表根 schema（含 $defs/identifier enum/$defs 值 schema 替换）。
 * 转写 _build_strict_extraction_response_format 的 root_model/json_schema 部分。
 */
export function buildExtractionItemsSchema({
  extractedItemType,
  concepts = [],
  identifiers = [],
  addJustifications = false,
  addReferences = false,
  referenceDepth = 'paragraphs',
}) {
  const sentences = referenceDepth === 'sentences'
  const defs = {}
  if (extractedItemType === 'aspect') {
    const withExtraData = addJustifications
    if (withExtraData) {
      if (sentences) {
        defs.SentenceModel = {
          type: 'object',
          properties: { sentence_id: nonEmptyStringSchema(), justification: nonEmptyStringSchema() },
          required: ['sentence_id', 'justification'],
          additionalProperties: false,
        }
        defs.ParagraphModel = {
          type: 'object',
          properties: { paragraph_id: nonEmptyStringSchema(), sentences: { type: 'array', items: { $ref: '#/$defs/SentenceModel' } } },
          required: ['paragraph_id', 'sentences'],
          additionalProperties: false,
        }
      } else {
        defs.ParagraphModel = {
          type: 'object',
          properties: { paragraph_id: nonEmptyStringSchema(), justification: nonEmptyStringSchema() },
          required: ['paragraph_id', 'justification'],
          additionalProperties: false,
        }
      }
      defs.AspectModel = {
        type: 'object',
        properties: { aspect_id: nonEmptyStringSchema(), paragraphs: { type: 'array', items: { $ref: '#/$defs/ParagraphModel' } } },
        required: ['aspect_id', 'paragraphs'],
        additionalProperties: false,
      }
    } else if (sentences) {
      defs.SentenceModel = {
        type: 'object',
        properties: { sentence_id: nonEmptyStringSchema() },
        required: ['sentence_id'],
        additionalProperties: false,
      }
      defs.ParagraphModel = {
        type: 'object',
        properties: { paragraph_id: nonEmptyStringSchema(), sentences: { type: 'array', items: { $ref: '#/$defs/SentenceModel' } } },
        required: ['paragraph_id', 'sentences'],
        additionalProperties: false,
      }
      defs.AspectModel = {
        type: 'object',
        properties: { aspect_id: nonEmptyStringSchema(), paragraphs: { type: 'array', items: { $ref: '#/$defs/ParagraphModel' } } },
        required: ['aspect_id', 'paragraphs'],
        additionalProperties: false,
      }
    } else {
      defs.AspectModel = {
        type: 'object',
        properties: { aspect_id: nonEmptyStringSchema(), paragraph_ids: { type: 'array', items: nonEmptyStringSchema() } },
        required: ['aspect_id', 'paragraph_ids'],
        additionalProperties: false,
      }
    }
    setIdentifierEnum(defs.AspectModel, 'aspect_id', identifiers)
    const schema = { type: 'array', items: { $ref: '#/$defs/AspectModel' }, $defs: defs }
    normalizeStrictSchema(schema)
    return schema
  }
  if (extractedItemType === 'concept') {
    const withExtraData = addJustifications || addReferences
    const valueSchema = conceptValueUnion(concepts)
    if (withExtraData) {
      const itemProps = { value: valueSchema }
      const itemRequired = ['value']
      if (addJustifications) { itemProps.justification = nonEmptyStringSchema(); itemRequired.push('justification') }
      if (addReferences) {
        if (sentences) {
          defs.ReferenceParagraphModel = {
            type: 'object',
            properties: {
              reference_paragraph_id: nonEmptyStringSchema(),
              reference_sentence_ids: { type: 'array', items: nonEmptyStringSchema() },
            },
            required: ['reference_paragraph_id', 'reference_sentence_ids'],
            additionalProperties: false,
          }
          itemProps.reference_paragraphs = { type: 'array', items: { $ref: '#/$defs/ReferenceParagraphModel' } }
          itemRequired.push('reference_paragraphs')
        } else {
          itemProps.reference_paragraph_ids = { type: 'array', items: nonEmptyStringSchema() }
          itemRequired.push('reference_paragraph_ids')
        }
      }
      defs.ExtractedItemModel = { type: 'object', properties: itemProps, required: itemRequired, additionalProperties: false }
      defs.ConceptModel = {
        type: 'object',
        properties: { concept_id: nonEmptyStringSchema(), extracted_items: { type: 'array', items: { $ref: '#/$defs/ExtractedItemModel' } } },
        required: ['concept_id', 'extracted_items'],
        additionalProperties: false,
      }
    } else {
      defs.ConceptModel = {
        type: 'object',
        properties: { concept_id: nonEmptyStringSchema(), extracted_items: { type: 'array', items: valueSchema } },
        required: ['concept_id', 'extracted_items'],
        additionalProperties: false,
      }
    }
    setIdentifierEnum(defs.ConceptModel, 'concept_id', identifiers)
    const schema = { type: 'array', items: { $ref: '#/$defs/ConceptModel' }, $defs: defs }
    normalizeStrictSchema(schema)
    return schema
  }
  throw fail('invalid_extraction_type', 'unsupported extracted item type')
}

/**
 * 转写 _build_strict_extraction_response_format：返回 LiteLLM/OpenAI 兼容
 * strict response_format 信封 {type, json_schema:{name, strict, schema}}，
 * schema 为根 items 包装（{"items": [...]}）。
 */
export function buildStrictExtractionResponseFormat(options) {
  const listSchema = buildExtractionItemsSchema(options)
  const defs = listSchema.$defs
  const root = { type: 'array', items: listSchema.items }
  const schema = {
    type: 'object',
    properties: { items: root },
    required: ['items'],
    additionalProperties: false,
  }
  if (defs && Object.keys(defs).length) schema.$defs = defs
  normalizeStrictSchema(schema)
  return {
    type: 'json_schema',
    json_schema: { name: STRICT_RESPONSE_NAME, strict: true, schema },
  }
}

// ---------------------------------------------------------------------------
// 校验
// ---------------------------------------------------------------------------

const SAFE_KEYWORDS = new Set(['type', 'required', 'additionalProperties', 'enum', 'minLength', 'minItems', 'anyOf', 'range', 'missing_instance', 'duplicate_instance', 'singular_occurrence', 'shape', 'number', 'reference', 'value'])

function sanitizeIssue(issue) {
  const path = typeof issue?.path === 'string' ? issue.path : '$'
  const keyword = typeof issue?.keyword === 'string' && SAFE_KEYWORDS.has(issue.keyword) ? issue.keyword : 'invalid'
  return { path, keyword, message: keyword }
}

function describeErrors(errors) {
  return errors.map(error => `${error.path}:${error.keyword}`).join('; ')
}

function invalidSchemaResult(code, errors) {
  // 公开错误仅错误码+字段路径+关健字，绝不含模型原文/文档值。
  return { ok: false, code, message: describeErrors(errors), errors: errors.map(sanitizeIssue) }
}

function checkReferenceList({ items, checkFn }) { /* placeholder to keep helper ordering clear */ }

function validateReferences(list, paragraphCount, sentenceCounts, path, keywordForOutOfRange) {
  for (let i = 0; i < list.length; i += 1) {
    try {
      const pos = promptIdToPosition(list[i], 'P')
      if (!Number.isInteger(pos) || pos < 0 || pos >= paragraphCount) return { path: `${path}/${i}`, keyword: keywordForOutOfRange }
    } catch {
      return { path: `${path}/${i}`, keyword: keywordForOutOfRange }
    }
  }
  return null
}

/**
 * 校验 LLM 抽取输出（转写 _validate_parsed_llm_output + models.py 中段结构校验）。
 * 输入：已解析对象（parsed）或原始文本（text）；无论哪种都经 parseExtractionText。
 * 返回 {ok:true, items, validation:'json_validate'} 或 {ok:false, code, errors, message}。
 * 错误不含任何模型输出值/文档值（A0843）。
 */
export function validateExtractionOutput({
  extractedItemType,
  parsed,
  text,
  identifiers = [],
  concepts = [],
  aspects = [],
  addJustifications = false,
  addReferences = false,
  referencesApply = addReferences,
  referenceDepth = 'paragraphs',
  paragraphCount = 0,
  sentenceCounts = [],
  strictStructuredOutput = true,
}) {
  let container
  if (parsed !== undefined) {
    const checked = checkParsedValue(parsed)
    if (!checked.ok) return invalidSchemaResult(checked.code, checked.errors)
    container = checked.value
  } else {
    const parsedResult = parseExtractionText(text)
    if (!parsedResult.ok) return invalidSchemaResult(parsedResult.code, parsedResult.errors)
    container = parsedResult.value
  }
  let items
  if (Array.isArray(container)) {
    items = container
  } else if (strictStructuredOutput) {
    const unwrapped = unwrapStrictResponse(container)
    if (unwrapped === null) return invalidSchemaResult('root_not_array', [{ path: '/', keyword: 'shape' }])
    items = unwrapped
  } else {
    return invalidSchemaResult('root_not_array', [{ path: '/', keyword: 'shape' }])
  }

  const sentences = referenceDepth === 'sentences'
  const withExtraData = extractedItemType === 'aspect' ? addJustifications : (addJustifications || referencesApply)
  let responseFormat
  try {
    responseFormat = buildStrictExtractionResponseFormat({
      extractedItemType, concepts, identifiers, addJustifications, addReferences: referencesApply, referenceDepth,
    })
  } catch (error) {
    return { ok: false, code: error?.code === 'invalid_strict_schema' ? 'invalid_strict_schema' : 'invalid_schema', message: 'invalid extraction schema', errors: [{ path: '$.schema', keyword: 'shape', message: String(error?.code ?? 'invalid_schema') }] }
  }
  const schema = responseFormat.json_schema.schema
  let validator
  try {
    validator = compile(schema)
  } catch (error) {
    return { ok: false, code: 'invalid_strict_schema', message: 'strict schema compile failed', errors: [{ path: '$.schema', keyword: 'shape', message: 'compile_failed' }] }
  }
  const schemaErrors = validator.errors({ items })
  if (schemaErrors.length) return invalidSchemaResult('schema_invalid', schemaErrors)

  // ---- 语义校验（严格位置 ID / 引用范围 / 缺项拒收 / singular） ----
  const semantic = []
  const expectedCount = identifiers.length || (extractedItemType === 'aspect' ? (aspects?.length ?? 0) : (concepts?.length ?? 0))
  const idField = extractedItemType === 'aspect' ? 'aspect_id' : 'concept_id'
  const idPrefix = extractedItemType === 'aspect' ? 'A' : 'C'
  const seen = new Set()
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index]
    let position
    try {
      position = promptIdToPosition(item?.[idField], idPrefix)
    } catch {
      semantic.push({ path: `/items/${index}/${idField}`, keyword: 'range' })
      continue
    }
    if (position < 0 || position >= expectedCount) {
      semantic.push({ path: `/items/${index}/${idField}`, keyword: 'range' })
      continue
    }
    if (seen.has(position)) semantic.push({ path: `/items/${index}/${idField}`, keyword: 'duplicate_instance' })
    seen.add(position)

    const concept = extractedItemType === 'concept' ? concepts[position] : undefined
    if (extractedItemType === 'aspect') {
      if (addJustifications || sentences) {
        for (let pi = 0; pi < item.paragraphs.length; pi += 1) {
          let paraPos
          try { paraPos = promptIdToPosition(item.paragraphs[pi].paragraph_id, 'P') } catch {
            semantic.push({ path: `/items/${index}/paragraphs/${pi}/paragraph_id`, keyword: 'range' })
            continue
          }
          if (paraPos < 0 || paraPos >= paragraphCount) {
            semantic.push({ path: `/items/${index}/paragraphs/${pi}/paragraph_id`, keyword: 'range' })
            continue
          }
          if (sentences) {
            for (let si = 0; si < item.paragraphs[pi].sentences.length; si += 1) {
              try {
                const sentPos = sentencePositionFromPromptId(item.paragraphs[pi].sentences[si].sentence_id, paraPos)
                const limit = sentenceCounts?.[paraPos]
                if (Number.isInteger(limit) && sentPos >= limit) {
                  semantic.push({ path: `/items/${index}/paragraphs/${pi}/sentences/${si}/sentence_id`, keyword: 'range' })
                }
              } catch {
                semantic.push({ path: `/items/${index}/paragraphs/${pi}/sentences/${si}/sentence_id`, keyword: 'range' })
              }
            }
          }
        }
      } else {
        const bad = validateReferences(item.paragraph_ids, paragraphCount, sentenceCounts, `/items/${index}/paragraph_ids`, 'range')
        if (bad) semantic.push(bad)
      }
    } else {
      if (Array.isArray(item.extracted_items) && concept?.singularOccurrence && item.extracted_items.length > 1) {
        semantic.push({ path: `/items/${index}/extracted_items`, keyword: 'singular_occurrence' })
      }
      const values = Array.isArray(item.extracted_items) ? item.extracted_items : []
      for (let ei = 0; ei < values.length; ei += 1) {
        const entry = values[ei]
        if (withExtraData && referencesApply) {
          if (sentences) {
            const paragraphsRefs = entry.reference_paragraphs ?? []
            for (let pi = 0; pi < paragraphsRefs.length; pi += 1) {
              let paraPos
              try { paraPos = promptIdToPosition(paragraphsRefs[pi].reference_paragraph_id, 'P') } catch {
                semantic.push({ path: `/items/${index}/extracted_items/${ei}/reference_paragraphs/${pi}/reference_paragraph_id`, keyword: 'range' })
                continue
              }
              if (paraPos < 0 || paraPos >= paragraphCount) {
                semantic.push({ path: `/items/${index}/extracted_items/${ei}/reference_paragraphs/${pi}/reference_paragraph_id`, keyword: 'range' })
                continue
              }
              for (let si = 0; si < paragraphsRefs[pi].reference_sentence_ids.length; si += 1) {
                try {
                  const sentPos = sentencePositionFromPromptId(paragraphsRefs[pi].reference_sentence_ids[si], paraPos)
                  const limit = sentenceCounts?.[paraPos]
                  if (Number.isInteger(limit) && sentPos >= limit) {
                    semantic.push({ path: `/items/${index}/extracted_items/${ei}/reference_paragraphs/${pi}/reference_sentence_ids/${si}`, keyword: 'range' })
                  }
                } catch {
                  semantic.push({ path: `/items/${index}/extracted_items/${ei}/reference_paragraphs/${pi}/reference_sentence_ids/${si}`, keyword: 'range' })
                }
              }
            }
          } else {
            const bad = validateReferences(entry.reference_paragraph_ids, paragraphCount, sentenceCounts, `/items/${index}/extracted_items/${ei}/reference_paragraph_ids`, 'range')
            if (bad) semantic.push(bad)
          }
        }
      }
    }
  }
  if (extractedItemType === 'aspect' && seen.size !== expectedCount) {
    for (let position = 0; position < expectedCount; position += 1) {
      if (!seen.has(position)) semantic.push({ path: '/items', keyword: 'missing_instance' })
    }
  } else if (extractedItemType === 'concept' && seen.size !== expectedCount) {
    for (let position = 0; position < expectedCount; position += 1) {
      if (!seen.has(position)) semantic.push({ path: '/items', keyword: 'missing_instance' })
    }
  }
  if (semantic.length) return invalidSchemaResult('semantic_invalid', semantic)

  // ---- 每个概念按自己的 value schema 逐项校验（union 通过后再绑定到具体概念） ----
  if (extractedItemType === 'concept') {
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index]
      const position = promptIdToPosition(item.concept_id, 'C')
      const concept = concepts[position]
      let conceptValidator
      try {
        conceptValidator = compile(valueSchemaForConcept(concept))
      } catch {
        return invalidSchemaResult('invalid_strict_schema', [{ path: '/', keyword: 'value' }])
      }
      const values = Array.isArray(item.extracted_items) ? item.extracted_items : []
      for (let ei = 0; ei < values.length; ei += 1) {
        const rawValue = withExtraData ? values[ei]?.value : values[ei]
        const valueErrors = conceptValidator.errors(rawValue)
        if (valueErrors.length) {
          return invalidSchemaResult('value_type_invalid', valueErrors.map(error => ({ path: `/items/${index}/extracted_items/${ei}${withExtraData ? '/value' : ''}${typeof error.path === 'string' && error.path ? error.path : ''}`, keyword: error.keyword ?? 'value' })))
        }
      }
    }
  }

  return { ok: true, items, validation: 'json_validate', structuredItemCount: items.length }
}

// ---------------------------------------------------------------------------
// 引用 ID → 本仓 sourceId / revision / 段落锚点
// ---------------------------------------------------------------------------

/**
 * 把当前 chunk 的提示 ID（A0/C0/P0/P0-S0）映射回技术储备原型本真实位置。
 * 返回对象数组：aspect 阶段为 [{id,name,promptId,extractedItems,refs,zeroItems}]；
 * concept 阶段为 [{id,name,promptId,extractedItems,zeroItems}]。
 * 每个 ref 均带 sourceId / sourceRevision（引用指向技术储备原型本，不重标版本）。
 */
export function mapRefsToLocalIds({
  extractedItemType,
  items = [],
  specs = [],
  sourceId,
  sourceRevision,
  chunkParagraphs = [],
  chunkImages = [],
  referenceDepth = 'paragraphs',
  addJustifications = false,
  referencesApply = false,
  aspectId = null,
  stage = '',
}) {
  const sentences = referenceDepth === 'sentences'
  const refForParagraph = paragraph => ({
    sourceId, sourceRevision,
    paragraphIndex: paragraph?.globalIndex ?? paragraph?.paragraphIndex ?? null,
    page: paragraph?.page ?? null,
    anchorId: paragraph?.anchorId ?? null,
    paragraphId: paragraph?.promptId ?? null,
  })
  const refForSentence = (paragraph, sentencePosition) => ({
    ...refForParagraph(paragraph),
    sentenceIndex: sentencePosition,
  })
  const refForImage = image => ({
    sourceId, sourceRevision,
    imageId: image?.imageId ?? null,
    mimeType: image?.mimeType ?? null,
  })
  if (extractedItemType === 'aspect') {
    const results = []
    for (const item of items) {
      const position = promptIdToPosition(item.aspect_id, 'A')
      const spec = specs[position] ?? { id: `aspect-${position + 1}`, name: `主题 ${position + 1}` }
      const extractedItems = []
      const refs = []
      const seenRefs = new Set()
      if (addJustifications || sentences) {
        const paragraphs = Array.isArray(item.paragraphs) ? item.paragraphs.slice().sort((a, b) => {
          try { return promptIdToPosition(a.paragraph_id, 'P') - promptIdToPosition(b.paragraph_id, 'P') } catch { return 0 }
        }) : []
        for (const paraItem of paragraphs) {
          const paraPos = promptIdToPosition(paraItem.paragraph_id, 'P')
          const paragraph = chunkParagraphs[paraPos]
          if (!paragraph) continue
          if (sentences) {
            const sentList = Array.isArray(paraItem.sentences) ? paraItem.sentences.slice().sort((a, b) => {
              try { return sentencePositionFromPromptId(a.sentence_id, paraPos) - sentencePositionFromPromptId(b.sentence_id, paraPos) } catch { return 0 }
            }) : []
            const sentenceValues = Array.isArray(paragraph.sentences) ? paragraph.sentences : []
            for (const sentItem of sentList) {
              const sentPos = sentencePositionFromPromptId(sentItem.sentence_id, paraPos)
              const ref = refForSentence(paragraph, sentPos)
              const key = `${ref.paragraphIndex}:${sentPos}`
              if (seenRefs.has(key)) continue
              seenRefs.add(key)
              refs.push(ref)
              extractedItems.push({
                value: sentenceValues[sentPos]?.text ?? sentenceValues[sentPos] ?? '',
                ...(addJustifications ? { justification: sentItem.justification } : {}),
                refs: [ref],
              })
            }
          } else {
            const ref = refForParagraph(paragraph)
            const key = String(ref.paragraphIndex)
            if (seenRefs.has(key)) continue
            seenRefs.add(key)
            refs.push(ref)
            extractedItems.push({
              value: paragraph.text ?? '',
              ...(addJustifications ? { justification: paraItem.justification } : {}),
              refs: [ref],
            })
          }
        }
      } else {
        const positions = (Array.isArray(item.paragraph_ids) ? item.paragraph_ids : []).map(pid => promptIdToPosition(pid, 'P')).sort((a, b) => a - b)
        for (const paraPos of positions) {
          const paragraph = chunkParagraphs[paraPos]
          if (!paragraph) continue
          const ref = refForParagraph(paragraph)
          const key = String(ref.paragraphIndex)
          if (seenRefs.has(key)) continue
          seenRefs.add(key)
          refs.push(ref)
          extractedItems.push({ value: paragraph.text ?? '', refs: [ref] })
        }
      }
      results.push({
        id: spec.id, name: spec.name, promptId: item.aspect_id,
        status: 'completed',
        extractedItems,
        refs,
        paragraphIndexes: [...new Set(refs.map(ref => ref.paragraphIndex))],
        zeroItems: extractedItems.length === 0,
      })
    }
    return results
  }
  // concept stage
  const results = []
  for (const item of items) {
    const position = promptIdToPosition(item.concept_id, 'C')
    const spec = specs[position] ?? { id: `concept-${position + 1}`, name: `概念 ${position + 1}` }
    const extractedItems = []
    const refs = []
    const values = Array.isArray(item.extracted_items) ? item.extracted_items : []
    for (const entry of values) {
      const itemRefs = []
      if (referencesApply) {
        if (sentences) {
          for (const paraObj of entry.reference_paragraphs ?? []) {
            const paraPos = promptIdToPosition(paraObj.reference_paragraph_id, 'P')
            const paragraph = chunkParagraphs[paraPos]
            if (!paragraph) continue
            for (const sentenceId of paraObj.reference_sentence_ids ?? []) {
              const sentPos = sentencePositionFromPromptId(sentenceId, paraPos)
              const ref = refForSentence(paragraph, sentPos)
              if (!itemRefs.some(row => row.paragraphIndex === ref.paragraphIndex && row.sentenceIndex === ref.sentenceIndex)) itemRefs.push(ref)
            }
          }
        } else {
          const positions = (Array.isArray(entry.reference_paragraph_ids) ? entry.reference_paragraph_ids : []).map(pid => promptIdToPosition(pid, 'P')).sort((a, b) => a - b)
          for (const paraPos of positions) {
            const paragraph = chunkParagraphs[paraPos]
            if (!paragraph) continue
            const ref = refForParagraph(paragraph)
            if (!itemRefs.some(row => row.paragraphIndex === ref.paragraphIndex)) itemRefs.push(ref)
          }
        }
      } else if (chunkImages.length) {
        itemRefs.push(refForImage(chunkImages[0]))
      }
      refs.push(...itemRefs)
      extractedItems.push({
        value: entry && typeof entry === 'object' && !Array.isArray(entry) && Object.prototype.hasOwnProperty.call(entry, 'value') ? entry.value : entry,
        ...(addJustifications ? { justification: entry?.justification } : {}),
        refs: itemRefs,
      })
    }
    results.push({
      id: spec.id, name: spec.name, promptId: item.concept_id,
      ...(aspectId !== null ? { aspectId } : {}),
      ...(stage ? { stage } : {}),
      status: 'completed',
      extractedItems,
      refs,
      zeroItems: extractedItems.length === 0,
    })
  }
  return results
}

/** 错误描述辅助（仅错误码+字段路径；不暴露文档/模型值）。 */
export function describeValidationErrors(result) {
  if (!result || result.ok) return ''
  return (result.errors ?? []).map(error => `${error.path}:${error.keyword}`).join('; ') || String(result.code ?? 'invalid')
}
