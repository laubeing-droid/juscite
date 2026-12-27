/**
 * P13-W152 A0861/A0870：编辑器上下文封套（工作台变体）与写区动作映射。
 *
 * 来源：editorBridge（Apache-2.0）contracts/editor-context-envelope.v1.schema.json
 * （原样随迁为同目录 editor-context-envelope.v1.schema.json，字节未改）与
 * src/editorBridge/editor_bridge.py 的 validate_editor_context /
 * validate_editor_write_target（段级白名单语义母本）。
 * 改动：删除 Obsidian/Tolaria 专用图字段，改为当前文书 ID/版本、显式意图、可选选区与
 * 预算的封闭工作台变体；选区统一按 Unicode 码点计数并绑定当前文书 revision；不放宽
 * no-case-data（正文/案情字段一律拒绝进入）；写区只返回逻辑动作（drafts/notes/inbox），
 * 其余为只读，不返回文件系统写路径；封套只存内存，不落库、不进诊断。
 * 本文件未标 MIT 或宽许可：沿用来源 Apache-2.0 约束，见 PROVENANCE.md P13-W152 节。
 */

export const EDITOR_CONTEXT_SCHEMA_VERSION = 'juscite.editor-context-envelope/v1'
export const EDITOR_CONTEXT_FRONTEND = 'juscite-workbench'
export const EDITOR_CONTEXT_SCOPE = 'current-sidebar-turn'
export const MAX_SELECTED_CHARACTERS = 12000

export const DEFAULT_BUDGETS = Object.freeze({
  max_selected_characters: MAX_SELECTED_CHARACTERS,
  max_context_characters: 20000,
  max_provider_characters: 65536,
  max_notes: 16,
})

/** 工作台变体封闭 schema（与 upstream editor-context-envelope.v1.schema.json 同形约束：
 * additionalProperties=false、预算/范围/const 约束；去掉 Obsidian 图字段）。 */
export const EDITOR_CONTEXT_SCHEMA = Object.freeze({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'juscite://contracts/editor-context-envelope.workbench.v1.schema.json',
  title: 'Juscite Workbench Editor Context Envelope v1',
  type: 'object',
  additionalProperties: false,
  required: [
    'schema_version', 'frontend', 'document_id', 'revision', 'user_intent',
    'selected_text', 'selection_range', 'selection_anchor', 'budgets', 'scope',
    'persistence_allowed', 'confirm_no_case_data',
  ],
  properties: {
    schema_version: { const: EDITOR_CONTEXT_SCHEMA_VERSION },
    frontend: { const: EDITOR_CONTEXT_FRONTEND },
    document_id: { type: 'string', minLength: 1, maxLength: 500 },
    revision: { type: 'integer', minimum: 1, maximum: 1000000000 },
    user_intent: { type: 'string', minLength: 1, maxLength: 5000 },
    selected_text: { type: ['string', 'null'], maxLength: MAX_SELECTED_CHARACTERS * 2 },
    selection_range: {
      type: ['object', 'null'],
      additionalProperties: false,
      required: ['start', 'end'],
      properties: {
        start: { type: 'integer', minimum: 0, maximum: 10000000 },
        end: { type: 'integer', minimum: 0, maximum: 10000000 },
      },
    },
    selection_anchor: {
      type: ['object', 'null'],
      additionalProperties: false,
      required: ['anchor_id', 'revision'],
      properties: {
        anchor_id: { type: 'string', minLength: 1, maxLength: 200 },
        revision: { type: 'integer', minimum: 1, maximum: 1000000000 },
      },
    },
    budgets: {
      type: 'object',
      additionalProperties: false,
      required: ['max_selected_characters', 'max_context_characters', 'max_provider_characters', 'max_notes'],
      properties: {
        max_selected_characters: { type: 'integer', minimum: 0, maximum: MAX_SELECTED_CHARACTERS },
        max_context_characters: { type: 'integer', minimum: 200, maximum: 20000 },
        max_provider_characters: { const: 65536 },
        max_notes: { type: 'integer', minimum: 1, maximum: 32 },
      },
    },
    scope: { const: EDITOR_CONTEXT_SCOPE },
    persistence_allowed: { const: false },
    confirm_no_case_data: { const: true },
  },
})

// 禁止出现的正文/案情字段（no-case-data 合同；封套只允许显式选区文本一个内容槽）。
const FORBIDDEN_CASE_KEYS = new Set([
  'text', 'body', 'content', 'full_text', 'document_text', 'document_body', 'document_content',
  'case_data', 'case_facts', 'case_name', 'case_summary', 'case_file', 'parties', 'client_name',
  'evidence', 'materials', 'documents', 'vault', 'vault_path', 'note_paths', 'backlinks', 'outlinks',
])

export class EditorContextError extends Error {
  constructor(code, message) {
    super(message || code)
    this.name = 'EditorContextError'
    this.code = code
  }
}

const fail = (code, message) => { throw new EditorContextError(code, message) }

export function hasLoneSurrogate(text) {
  if (typeof text !== 'string') return false
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i)
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(i + 1)
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true
      i += 1
    } else if (unit >= 0xdc00 && unit <= 0xdfff) return true
  }
  return false
}

export function unicodeLength(text) {
  if (typeof text !== 'string') return 0
  return Array.from(text).length
}

function normalizeBudgets(raw) {
  if (raw !== undefined && raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) {
    fail('editor_context_budget_invalid', '封套预算必须是对象')
  }
  const merged = { ...DEFAULT_BUDGETS, ...(raw || {}) }
  for (const key of Object.keys(merged)) {
    if (!(key in DEFAULT_BUDGETS)) fail('editor_context_budget_invalid', `未知预算字段: ${key}`)
  }
  const { max_selected_characters: sel, max_context_characters: ctx, max_provider_characters: prov, max_notes: notes } = merged
  if (!Number.isSafeInteger(sel) || sel < 0 || sel > MAX_SELECTED_CHARACTERS) {
    fail('editor_context_budget_invalid', 'max_selected_characters 必须在 0..12000')
  }
  if (!Number.isSafeInteger(ctx) || ctx < 200 || ctx > 20000) {
    fail('editor_context_budget_invalid', 'max_context_characters 必须在 200..20000')
  }
  if (prov !== 65536) fail('editor_context_budget_invalid', 'max_provider_characters 固定 65536')
  if (!Number.isSafeInteger(notes) || notes < 1 || notes > 32) {
    fail('editor_context_budget_invalid', 'max_notes 必须在 1..32')
  }
  return { max_selected_characters: sel, max_context_characters: ctx, max_provider_characters: prov, max_notes: notes }
}

function normalizeSelection(selection, docId, revision, budgets) {
  if (selection === null || selection === undefined) {
    return { selectedText: null, selectionRange: null, selectionAnchor: null }
  }
  if (typeof selection !== 'object' || Array.isArray(selection)) fail('editor_context_selection_invalid', '选区必须是对象')
  if (selection.documentId !== undefined && selection.documentId !== docId) {
    fail('editor_context_cross_document', '选区绑定的文书与封套当前文书不一致')
  }
  const boundRevision = selection.revision ?? selection.baseRevision
  if (boundRevision !== undefined && Number(boundRevision) !== revision) {
    fail('editor_context_stale_selection', '选区绑定的 revision 不是当前文书版本')
  }
  const text = selection.text
  if (typeof text !== 'string') fail('editor_context_selection_invalid', '选区缺少 text')
  const { start, end } = selection
  if (text.trim() === '' || start === end || !text.length) fail('editor_context_empty_selection', '空选区不能进入封套')
  if (hasLoneSurrogate(text)) fail('editor_context_invalid_unicode', '选区含残缺代理对（非法 Unicode）')
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < 0 || end <= start || start > 10000000 || end > 10000000) {
    fail('editor_context_selection_range_invalid', '选区区间无效')
  }
  const points = unicodeLength(text)
  if (points > budgets.max_selected_characters) {
    fail('editor_context_selection_over_budget', `选区 ${points} 字符超过预算 ${budgets.max_selected_characters}`)
  }
  if (end - start !== points) fail('editor_context_selection_range_mismatch', '选区区间长度必须等于选区 Unicode 码点数')
  let selectionAnchor = null
  if (selection.anchorId !== undefined && selection.anchorId !== null) {
    if (typeof selection.anchorId !== 'string' || !selection.anchorId.trim() || selection.anchorId.length > 200) {
      fail('editor_context_selection_invalid', '选区 anchorId 无效')
    }
    selectionAnchor = { anchor_id: selection.anchorId.trim(), revision }
  }
  return { selectedText: text, selectionRange: { start, end }, selectionAnchor }
}

/** 构建工作台变体封套（纯内存对象；不写库、不进诊断、不附带正文）。 */
export function buildEnvelope({
  documentId, revision, intent, selection = null, budgets, selectionDocumentId,
} = {}) {
  const docId = typeof documentId === 'string' ? documentId.trim() : ''
  if (!docId || docId.length > 500) fail('editor_context_document_required', '封套需要当前文书 ID')
  if (!Number.isSafeInteger(revision) || revision < 1) fail('editor_context_revision_invalid', '封套需要当前文书 revision（正整数）')
  const userIntent = typeof intent === 'string' ? intent.trim() : ''
  if (!userIntent || userIntent.length > 5000) fail('editor_context_intent_required', '封套需要显式意图（1..5000 字）')
  const normalizedBudgets = normalizeBudgets(budgets)
  if (selectionDocumentId !== undefined && selectionDocumentId !== docId) {
    fail('editor_context_cross_document', '选区不属于当前文书（拒绝跨文书封套）')
  }
  const { selectedText, selectionRange, selectionAnchor } = normalizeSelection(selection, docId, revision, normalizedBudgets)
  const envelope = {
    schema_version: EDITOR_CONTEXT_SCHEMA_VERSION,
    frontend: EDITOR_CONTEXT_FRONTEND,
    document_id: docId,
    revision,
    user_intent: userIntent,
    selected_text: selectedText,
    selection_range: selectionRange,
    selection_anchor: selectionAnchor,
    budgets: normalizedBudgets,
    scope: EDITOR_CONTEXT_SCOPE,
    persistence_allowed: false,
    confirm_no_case_data: true,
  }
  return validateEnvelope(envelope, { expectedDocumentId: docId, currentRevision: revision })
}

// 精简 JSON Schema 子集校验（够覆盖变体 schema 的封闭字段/类型/常量/范围）。
function validateSchema(value, schema, path, errors) {
  const typeOf = v => (v === null ? 'null' : Array.isArray(v) ? 'array'
    : Number.isInteger(v) ? 'integer' : typeof v)
  if (schema.const !== undefined && value !== schema.const) {
    errors.push(`${path} 必须等于 ${JSON.stringify(schema.const)}`)
    return
  }
  if (schema.type !== undefined) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type]
    const actual = typeOf(value)
    const matches = allowed.some(t => t === actual || (t === 'number' && actual === 'integer'))
    if (!matches) { errors.push(`${path} 类型应为 ${allowed.join('|')}`); return }
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(`${path} 过短`)
    if (schema.maxLength !== undefined && value.length > schema.maxLength) errors.push(`${path} 过长`)
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${path} 小于最小允许值`)
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${path} 大于最大允许值`)
  }
  if (Array.isArray(value)) {
    if (schema.maxItems !== undefined && value.length > schema.maxItems) errors.push(`${path} 条目过多`)
    if (schema.items) value.forEach((item, index) => validateSchema(item, schema.items, `${path}[${index}]`, errors))
  }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    if (schema.required) for (const key of schema.required) {
      if (!Object.prototype.hasOwnProperty.call(value, key)) errors.push(`${path}.${key} 缺失`)
    }
    const properties = schema.properties || {}
    for (const [key, child] of Object.entries(value)) {
      if (schema.additionalProperties === false && !Object.prototype.hasOwnProperty.call(properties, key)) {
        errors.push(`${path}.${key} 是封闭封套之外的字段`)
        continue
      }
      if (Object.prototype.hasOwnProperty.call(properties, key)) validateSchema(child, properties[key], `${path}.${key}`, errors)
    }
  }
}

function assertNoCaseData(value, path, seen = new Set()) {
  if (value === null || typeof value !== 'object') return
  if (seen.has(value)) return
  seen.add(value)
  if (Array.isArray(value)) { value.forEach((child, index) => assertNoCaseData(child, `${path}[${index}]`, seen)); return }
  for (const [key, child] of Object.entries(value)) {
    const normalized = key.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase()
    // confirm_no_case_data 是合同确认位（const true），不是案情字段。
    if (normalized === 'confirm_no_case_data') continue
    if (FORBIDDEN_CASE_KEYS.has(normalized) || /(^|_)(case_?(data|facts|name|summary|file)|full_?text|document_?(text|body|content)|client_?name)(_|$)/.test(normalized)) {
      fail('editor_context_case_data_forbidden', `no-case-data 合同：封套禁止携带正文/案情字段 ${path}.${key}`)
    }
    assertNoCaseData(child, `${path}.${key}`, seen)
  }
}

/** 按封闭变体 schema 校验并执行 no-case-data、预算、Unicode、版本绑定检查。 */
export function validateEnvelope(envelope, options = {}) {
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    fail('editor_context_invalid', '封套必须是对象')
  }
  assertNoCaseData(envelope, 'envelope')
  const errors = []
  validateSchema(envelope, EDITOR_CONTEXT_SCHEMA, 'envelope', errors)
  if (errors.length) fail('editor_context_invalid', '封套不符合封闭 schema：' + errors[0])
  if (envelope.persistence_allowed !== false) fail('editor_context_persistence_forbidden', '封套仅内存单次传递，禁止持久化')
  if (envelope.scope !== EDITOR_CONTEXT_SCOPE) fail('editor_context_scope_invalid', '封套只能用于显式发起的当前侧栏回合')
  if (envelope.confirm_no_case_data !== true) fail('editor_context_case_data_forbidden', 'no-case-data 未确认')

  const { expectedDocumentId, currentRevision } = options
  if (expectedDocumentId !== undefined && envelope.document_id !== expectedDocumentId) {
    fail('editor_context_cross_document', '封套文书 ID 与当前文书不一致（拒绝跨文书）')
  }
  if (currentRevision !== undefined && envelope.revision !== currentRevision) {
    fail('editor_context_stale_selection', '封套绑定的 revision 已过期（拒绝旧版）')
  }

  const selectedText = envelope.selected_text
  const range = envelope.selection_range
  const anchor = envelope.selection_anchor
  if (selectedText === null) {
    if (range !== null || anchor !== null) fail('editor_context_invalid', '无选区时区间/锚点必须为空')
  } else {
    if (!range || typeof range !== 'object') fail('editor_context_invalid', '有选区时必须带区间')
    if (selectedText.trim() === '' || range.start === range.end) fail('editor_context_empty_selection', '空选区不能进入封套')
    if (hasLoneSurrogate(selectedText)) fail('editor_context_invalid_unicode', '选区含残缺代理对（非法 Unicode）')
    const points = unicodeLength(selectedText)
    if (points > envelope.budgets.max_selected_characters) {
      fail('editor_context_selection_over_budget', `选区 ${points} 字符超过预算 ${envelope.budgets.max_selected_characters}`)
    }
    if (!(range.end > range.start) || range.end - range.start !== points) {
      fail('editor_context_selection_range_mismatch', '选区区间长度必须等于选区 Unicode 码点数')
    }
    if (anchor !== null) {
      if (!anchor || anchor.revision !== envelope.revision) {
        fail('editor_context_stale_selection', '选区锚点 revision 与封套不一致')
      }
    }
  }
  return JSON.parse(JSON.stringify(envelope))
}

/**
 * 段级写区白名单映射（语义母本 editorBridge editor_bridge.validate_editor_write_target）：
 *   drafts/** -> {action:'drafts'}；notes/** -> {action:'notes'}；
 *   sources/inbox/**（及显式 inbox/**）-> {action:'inbox'}；
 *   其余（.editorBridge/canvas/knowledge/memory/wiki、sources 其他分支、未知根）-> {action:'readonly'}。
 * 只返回逻辑动作，不返回文件系统路径写权；真实写入沿现所属插件受控 ID 调用。
 * 注意：纯词法判定不是 Windows 文件安全边界，绝不用于直接路径落盘。
 */
export function mapWriteTarget(relativePath) {
  if (typeof relativePath !== 'string' || !relativePath || relativePath.length > 1000) {
    fail('editor_write_target_invalid', '写区目标路径无效')
  }
  if (relativePath.includes('\\') || relativePath.includes('\0')) {
    fail('editor_write_target_invalid', '写区目标必须是 POSIX 相对路径')
  }
  if (relativePath.startsWith('/') || /^[A-Za-z]:/.test(relativePath)) {
    fail('editor_write_target_invalid', '写区目标必须是规范相对路径')
  }
  const parts = relativePath.split('/')
  if (parts.some(part => part === '' || part === '.' || part === '..')) {
    fail('editor_write_target_invalid', '写区目标必须是规范相对路径（禁止空段/./..）')
  }
  const normalized = parts.join('/')
  if (normalized === 'drafts' || normalized.startsWith('drafts/')) return { action: 'drafts' }
  if (normalized === 'notes' || normalized.startsWith('notes/')) return { action: 'notes' }
  if (normalized === 'sources/inbox' || normalized.startsWith('sources/inbox/')
    || normalized === 'inbox' || normalized.startsWith('inbox/')) return { action: 'inbox' }
  return { action: 'readonly' }
}

/** 单次封套内存中转：issue → consume 一次；过期/取消/换文书即丢；绝不写库。 */
export function createEditorContextRelay({ now = () => Date.now(), ttlMs = 120000 } = {}) {
  const slots = new Map()
  const dropExpired = () => {
    const current = now()
    for (const [key, slot] of slots) if (slot.expiresAt <= current) slots.delete(key)
  }
  return {
    issue({ key, envelope, documentId, revision }) {
      const checked = validateEnvelope(envelope, { expectedDocumentId: documentId, currentRevision: revision })
      if (typeof key !== 'string' || !key) fail('editor_context_key_required', '封套中转需要回合/侧栏键')
      // 同一侧栏键再次发起时替换旧封套；不同文书键各自独立。
      slots.set(key, { envelope: checked, documentId: checked.document_id, revision: checked.revision, expiresAt: now() + ttlMs, used: false })
      return JSON.parse(JSON.stringify(checked))
    },
    consume({ key, documentId, revision }) {
      dropExpired()
      const slot = slots.get(key)
      if (!slot) fail('editor_context_missing', '当前侧栏回合没有可用的临时封套（未发起/已过期/已取消/已用完）')
      if (slot.used) { slots.delete(key); fail('editor_context_already_used', '封套只允许单次送达当前侧栏，已拒绝复用') }
      if (documentId !== undefined && slot.documentId !== documentId) {
        slots.delete(key)
        fail('editor_context_cross_document', '封套属于另一份文书（切换文书即丢弃）')
      }
      if (revision !== undefined && slot.revision !== revision) {
        slots.delete(key)
        fail('editor_context_stale_selection', '封套绑定的 revision 已过期（旧版不复用）')
      }
      slot.used = true
      slots.delete(key)
      return JSON.parse(JSON.stringify(slot.envelope))
    },
    cancel(key) { slots.delete(key) },
    dropDocument(documentId) {
      for (const [key, slot] of slots) if (slot.documentId === documentId) slots.delete(key)
    },
    size() { dropExpired(); return slots.size },
  }
}
