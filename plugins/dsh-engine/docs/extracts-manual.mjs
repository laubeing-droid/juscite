/**
 * P06-W06（A0370）：抽取人工列值校验纯函数（服务端与 docs 客户端共用，无 Node 依赖）。
 * 来源：OpenContracts（MIT，20261206_克隆）opencontractserver/extracts/models.py:403-571
 * （Datacell._validate_manual_entry / _validate_numeric_range / _validate_string_constraints），
 * 机械转写并保留原规则；差异：false/0/""/null/缺字段明确区分（必填只拒缺字段与 null，
 * 0 与 false 不误判缺）；DATE 严格真实日历日并支持 min_value/max_value 越界拒绝；
 * JSON 只收对象/数组；金额与长 ID 由字段定义选 STRING 精确文本或 INTEGER 整数分，不自动转 FLOAT。
 */
export const MANUAL_DATA_TYPES = Object.freeze([
  'STRING', 'TEXT', 'BOOLEAN', 'INTEGER', 'FLOAT', 'DATE', 'DATETIME', 'URL', 'EMAIL', 'CHOICE', 'MULTI_CHOICE', 'JSON',
])

const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/
const URL_RE = /^https?:\/\/[^\s/$.?#].[^\s]*$/

const text = value => (typeof value === 'string' ? value : '')
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)

/** 严格 YYYY-MM-DD 且为真实日历日（2026-02-30 等拒绝）。 */
export function isIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  if (year < 1 || month < 1 || month > 12 || day < 1) return false
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

export function manualConfigOf(column = {}) {
  const config = column.validationConfig ?? column.validation_config ?? column.manualConfig ?? column.manual_config ?? {}
  return isPlainObject(config) ? config : {}
}

export function manualDataTypeOf(column = {}) {
  return text(column.dataType ?? column.data_type ?? '').toUpperCase()
}

const finish = errors => ({
  ok: errors.length === 0,
  code: errors[0]?.code ?? '',
  message: errors.map(error => error.message).join('；'),
  errors,
})

/**
 * 校验人工列值。返回 { ok, code, message, errors:[{code,message}] }，不抛错。
 * column 需含 name、dataType/data_type 与 validationConfig/validation_config/manual_config。
 * 原规则：required、min_value/max_value（数值/日期）、min_length/max_length、choices（CHOICE/MULTI_CHOICE）、
 * EMAIL/URL 形态、regex_pattern；额外：false/0/"" 与 null/缺字段区分。
 */
export function validateManualValue(column, value) {
  const name = text(column?.name) || '字段'
  const config = manualConfigOf(column)
  const dataType = manualDataTypeOf(column)
  const errors = []
  const fail = (code, detail) => errors.push({ code, message: `${name}: ${detail}` })

  // 未传值（缺字段）与 null 区分：required 才拒；false/0/"" 不进入此分支。
  if (value === undefined) {
    if (config.required === true) fail('manual_value_required', '必填字段不能留空（缺字段）')
    return finish(errors)
  }
  if (value === null) {
    if (config.required === true) fail('manual_value_required', '必填字段不能为 null')
    return finish(errors)
  }

  if (dataType === 'BOOLEAN') {
    if (typeof value !== 'boolean') fail('manual_value_type', '必须是布尔值（true/false）')
  } else if (dataType === 'INTEGER') {
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
      fail('manual_value_type', '必须是安全整数（金额请用整数分或 STRING 精确文本）')
    } else {
      if (config.min_value !== undefined && value < config.min_value) fail('manual_value_range', `数值不能小于 ${config.min_value}`)
      if (config.max_value !== undefined && value > config.max_value) fail('manual_value_range', `数值不能大于 ${config.max_value}`)
    }
  } else if (dataType === 'FLOAT') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      fail('manual_value_type', '必须是有限数值')
    } else {
      if (config.min_value !== undefined && value < config.min_value) fail('manual_value_range', `数值不能小于 ${config.min_value}`)
      if (config.max_value !== undefined && value > config.max_value) fail('manual_value_range', `数值不能大于 ${config.max_value}`)
    }
  } else if (['STRING', 'TEXT', 'URL', 'EMAIL'].includes(dataType)) {
    if (typeof value !== 'string') {
      fail('manual_value_type', '必须是字符串')
    } else {
      if (config.min_length !== undefined && value.length < config.min_length) fail('manual_value_length', `长度不能少于 ${config.min_length} 个字符`)
      if (config.max_length !== undefined && value.length > config.max_length) fail('manual_value_length', `长度不能超过 ${config.max_length} 个字符`)
      if (dataType === 'EMAIL' && !EMAIL_RE.test(value)) fail('manual_value_email', '不是有效邮箱地址')
      if (dataType === 'URL' && !URL_RE.test(value)) fail('manual_value_url', '不是有效 URL')
      if (typeof config.regex_pattern === 'string' && config.regex_pattern !== '') {
        try {
          if (!new RegExp(config.regex_pattern).test(value)) fail('manual_value_pattern', `格式不符合要求 ${config.regex_pattern}`)
        } catch {
          fail('manual_value_pattern', `regex_pattern 无效 ${config.regex_pattern}`)
        }
      }
    }
  } else if (dataType === 'DATE') {
    if (typeof value !== 'string') {
      fail('manual_value_type', '必须是日期字符串 YYYY-MM-DD')
    } else if (!isIsoDate(value)) {
      fail('manual_value_date_format', '必须是有效的 YYYY-MM-DD 日期')
    } else {
      if (typeof config.min_value === 'string' && value < config.min_value) fail('manual_value_date_range', `日期不能早于 ${config.min_value}`)
      if (typeof config.max_value === 'string' && value > config.max_value) fail('manual_value_date_range', `日期不能晚于 ${config.max_value}`)
    }
  } else if (dataType === 'DATETIME') {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(value) || Number.isNaN(Date.parse(value))) {
      fail('manual_value_datetime_format', '必须是 ISO 日期时间')
    } else if (typeof config.min_value === 'string' && config.min_value !== '' && Date.parse(value) < Date.parse(config.min_value)) {
      fail('manual_value_range', `时间不能早于 ${config.min_value}`)
    } else if (typeof config.max_value === 'string' && config.max_value !== '' && Date.parse(value) > Date.parse(config.max_value)) {
      fail('manual_value_range', `时间不能晚于 ${config.max_value}`)
    }
  } else if (dataType === 'CHOICE') {
    const choices = Array.isArray(config.choices) ? config.choices : []
    if (!choices.includes(value)) fail('manual_value_choice', `取值必须是以下之一：${choices.join(' / ')}`)
  } else if (dataType === 'MULTI_CHOICE') {
    if (!Array.isArray(value)) {
      fail('manual_value_type', '必须是选项列表')
    } else {
      const choices = Array.isArray(config.choices) ? config.choices : []
      for (const item of value) {
        if (!choices.includes(item)) {
          fail('manual_value_choice', `取值必须是以下之一：${choices.join(' / ')}`)
          break
        }
      }
    }
  } else if (dataType === 'JSON') {
    if (!isPlainObject(value) && !Array.isArray(value)) fail('manual_value_json', '必须是 JSON 对象或数组')
  } else {
    fail('manual_data_type_unknown', `未知人工数据类型 ${dataType || '(空)'}`)
  }
  return finish(errors)
}

/** 人工列定义校验（createFieldset 用；返回错误码列表，空数组=合法）。 */
export function validateManualColumnDefinition(column) {
  const errors = []
  const config = column?.validationConfig ?? column?.validation_config ?? {}
  const dataType = manualDataTypeOf(column)
  if (!dataType) return ['manual_data_type_required']
  if (!MANUAL_DATA_TYPES.includes(dataType)) return ['manual_data_type_invalid']
  if (!isPlainObject(config)) return ['manual_config_invalid']
  if (['CHOICE', 'MULTI_CHOICE'].includes(dataType)) {
    if (!Array.isArray(config.choices) || config.choices.length === 0 || !config.choices.every(item => typeof item === 'string' && item !== '')) {
      errors.push('manual_choice_required')
    }
  }
  for (const key of ['min_length', 'max_length']) {
    if (config[key] !== undefined && (!Number.isSafeInteger(config[key]) || config[key] < 0)) errors.push('manual_config_invalid')
  }
  if (typeof config.min_length === 'number' && typeof config.max_length === 'number' && config.min_length > config.max_length) errors.push('manual_config_invalid')
  if (dataType === 'DATE') {
    for (const key of ['min_value', 'max_value']) {
      if (config[key] !== undefined && config[key] !== null && !isIsoDate(config[key])) errors.push('manual_config_invalid')
    }
    if (isIsoDate(config.min_value) && isIsoDate(config.max_value) && config.min_value > config.max_value) errors.push('manual_config_invalid')
  } else if (['INTEGER', 'FLOAT'].includes(dataType)) {
    for (const key of ['min_value', 'max_value']) {
      if (config[key] !== undefined && config[key] !== null && (typeof config[key] !== 'number' || !Number.isFinite(config[key]))) errors.push('manual_config_invalid')
    }
    if (typeof config.min_value === 'number' && typeof config.max_value === 'number' && config.min_value > config.max_value) errors.push('manual_config_invalid')
  }
  if (config.required !== undefined && typeof config.required !== 'boolean') errors.push('manual_config_invalid')
  if (config.regex_pattern !== undefined && config.regex_pattern !== null) {
    if (typeof config.regex_pattern !== 'string') errors.push('manual_config_invalid')
    else if (config.regex_pattern !== '') { try { new RegExp(config.regex_pattern) } catch { errors.push('manual_config_invalid') } }
  }
  return [...new Set(errors)]
}
