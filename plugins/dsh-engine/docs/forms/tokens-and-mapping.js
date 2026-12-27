import { docsError } from '../shared/utils.js'
import { toStr } from './validation.js'

export const formatFrameName = (value) => toStr(value).toLowerCase().replace(/ /g, '_')

export function assertFrameFieldNamesUnique(fields) {
  const seen = new Map()
  for (const name of fields) {
    const normalized = formatFrameName(name)
    if (seen.has(normalized)) throw docsError(`frame 字段名归一后碰撞: "${seen.get(normalized)}" 与 "${name}" 都归一为 ${normalized}`)
    seen.set(normalized, name)
  }
}

export function checkFrameMapping(frame, contentTypeFields, mappings) {
  const frameFields = Array.isArray(frame?.fields) ? frame.fields : []
  const list = Array.isArray(mappings) ? mappings : []
  const ctFields = Array.isArray(contentTypeFields) ? contentTypeFields : []
  const normalizedCt = new Map()
  for (const field of ctFields) {
    const name = toStr(field?.machineName ?? field?.name)
    const normalized = formatFrameName(name)
    if (normalizedCt.has(normalized) && normalizedCt.get(normalized) !== name) {
      throw docsError(`frame 映射字段碰撞: "${normalizedCt.get(normalized)}" 与 "${name}" 归一后都是 ${normalized}，请改用 machineName 区分`)
    }
    normalizedCt.set(normalized, name)
  }
  const frameFieldNames = frameFields.map((e) => toStr(e))
  const ctFieldNames = ctFields.map((f) => toStr(f?.machineName ?? f?.name))
  const sourceNames = list.map((e) => formatFrameName(e?.source))
  const destinationNames = list.map((e) => toStr(e?.destination))
  const dupDest = destinationNames.find((n, i) => destinationNames.indexOf(n) !== i)
  if (dupDest !== undefined) throw docsError(`frame 映射目的字段重复: ${dupDest}`)
  const missingSource = [...new Set(sourceNames)].filter((n) => !ctFieldNames.some((ct) => formatFrameName(ct) === n))
  const missingDest = destinationNames.filter((n) => !frameFieldNames.includes(n))
  const unmapped = frameFieldNames.filter((n) => !destinationNames.includes(n))
  if (missingSource.length || missingDest.length || unmapped.length) {
    const detail = []
    if (unmapped.length) detail.push(`frame 字段未映射: ${unmapped.join(', ')}`)
    if (missingSource.length) detail.push(`映射源不在内容类型字段中: ${missingSource.join(', ')}`)
    if (missingDest.length) detail.push(`映射目的不在 frame 字段中: ${missingDest.join(', ')}`)
    throw docsError(detail.join('；'))
  }
  return { ok: true, fieldsJsonReady: true }
}

export function transformFrameData(mappings, data) {
  const list = Array.isArray(mappings) ? mappings : []
  const source = data && typeof data === 'object' ? data : {}
  const fieldsJson = {}
  const missing = []
  for (const entry of list) {
    const destination = toStr(entry?.destination)
    const sourceKey = toStr(entry?.source)
    const value = source[sourceKey] !== undefined ? source[sourceKey] : source[formatFrameName(sourceKey)]
    if (value === undefined || value === null) { missing.push(destination); continue }
    fieldsJson[formatFrameName(destination)] = value
  }
  return { fieldsJson, missing }
}

export function transformDataByMapping(mapping, data) {
  const list = Array.isArray(mapping) ? mapping : []
  const source = data && typeof data === 'object' ? data : {}
  const values = {}
  const missing = []
  const errors = []
  const seenDestinations = new Map()
  for (const entry of list) {
    const srcDef = entry?.source ?? {}
    const dstDef = entry?.destination ?? {}
    const destinationName = toStr(dstDef.machineName ?? dstDef.machine_name ?? dstDef.name)
    const sourceName = toStr(srcDef.machineName ?? srcDef.machine_name ?? srcDef.name)
    if (destinationName === '' || sourceName === '') throw docsError('映射条目缺少 source/destination')
    if (seenDestinations.has(destinationName)) {
      errors.push({ fieldId: destinationName, message: `映射目的字段重复: ${destinationName}（与 ${seenDestinations.get(destinationName)} 冲突）` })
      continue
    }
    seenDestinations.set(destinationName, sourceName)
    const value = Object.prototype.hasOwnProperty.call(source, sourceName) ? source[sourceName] : undefined
    if (value === undefined || value === null) {
      const report = { fieldId: destinationName, message: `映射源 ${sourceName} 缺少值` }
      if (entry.required === true) errors.push(report)
      else missing.push(destinationName)
      continue
    }
    values[destinationName] = value
  }
  return { values, missing, errors }
}

const convertToVariableName = (name) => name
  .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
  .replace(/([a-z\d])([A-Z])/g, '$1_$2')
  .replace(/ /g, '_')
  .toLowerCase()

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key)

export function resolveHolderToken(params, context) {
  const source = context && typeof context === 'object' ? context : {}
  const machineName = params?.machineName ?? params?.machine_name
  const name = params?.name
  if (machineName !== undefined && machineName !== null && hasOwn(source, machineName)) {
    return { resolved: true, value: source[machineName], key: machineName }
  }
  if (name !== undefined && name !== null && hasOwn(source, name)) {
    return { resolved: true, value: source[name], key: name }
  }
  if (name !== undefined && name !== null) {
    const converted = convertToVariableName(String(name))
    if (converted !== name && hasOwn(source, converted)) return { resolved: true, value: source[converted], key: converted }
  }
  return { resolved: false, value: undefined, key: machineName ?? name ?? '' }
}

export function resolveSmartTableToken(params, context) {
  const source = context && typeof context === 'object' ? context : {}
  const machineName = params?.machineName ?? params?.machine_name
  const tableName = params?.tableName ?? params?.table_name
  let data = null
  if (machineName !== undefined && machineName !== null && hasOwn(source, machineName)) data = source[machineName]
  else if (tableName !== undefined && tableName !== null && hasOwn(source, tableName)) data = source[tableName]
  if (data && typeof data === 'object' && !Array.isArray(data) && data.type === 'table' && Array.isArray(data.rows)) return data
  return null
}

export function renderSmartTableMarkdown(data) {
  if (data === null || data === undefined) return undefined
  const escapeCell = (v) => String(v).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
  const headers = Array.isArray(data.headers) ? data.headers : []
  const rows = Array.isArray(data.rows) ? data.rows : []
  const footer = Array.isArray(data.footer) && data.footer.length > 0 ? data.footer : null
  const lines = [
    `| ${headers.map(escapeCell).join(' | ')} |`,
    `| ${headers.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.map(escapeCell).join(' | ')} |`),
  ]
  if (footer) lines.push(`| ${footer.map(escapeCell).join(' | ')} |`)
  return `\n${lines.join('\n')}\n`
}

export function normalizeTokenImport(tokens, options = {}) {
  const context = options.context ?? {}
  const values = {}, markdown = {}, signatures = [], unresolved = []
  for (const token of Array.isArray(tokens) ? tokens : []) {
    const type = toStr(token?.type)
    const params = token?.params ?? {}
    if (type === 'SMART_TABLE') {
      const data = resolveSmartTableToken(params, context)
      const key = toStr(params.machineName ?? params.machine_name ?? params.tableName ?? params.table_name)
      if (data === null) { unresolved.push({ type, key, reason: '缺少表数据' }); continue }
      values[key] = data
      const md = renderSmartTableMarkdown(data)
      if (md !== undefined) markdown[key] = md
    } else if (type === 'SIGNATURE_FIELD') {
      signatures.push({
        machineName: toStr(params.machineName ?? params.machine_name ?? params.name),
        name: toStr(params.name), width: params.width ?? null, height: params.height ?? null, signed: false,
      })
    } else if (type === 'HOLDER') {
      const res = resolveHolderToken(params, context)
      const key = toStr(params.machineName ?? params.machine_name ?? params.name)
      if (!res.resolved) unresolved.push({ type, key, reason: '缺少字段值' })
      else values[key] = res.value
    } else {
      unresolved.push({ type: type === '' ? '未知' : type, key: toStr(params.machineName ?? params.machine_name ?? params.name ?? ''), reason: `不支持的 token 类型: ${type === '' ? '（空）' : type}` })
    }
  }
  return { values, signatures, unresolved, markdown }
}
