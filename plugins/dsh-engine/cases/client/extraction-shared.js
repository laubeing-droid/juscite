/**
 * P02-W16 / A1168 案件画像抽取纯算法（cases/extraction.js 服务面与探针共用；
 * 无外部依赖可直测）。源 global_extract 数据结构/分块/全局 prompt/校验与
 * userOverrides 差量算法按记录卡结构契约落形。
 */

/** 单块预算（字符）：超出按段落边界切分，控制一次 combined 请求的语料量。 */
export const CHUNK_BUDGET_CHARS = 6000

/** 全局 prompt（中文法律用词；JSON 契约：字段级来源 + 缺口；未知不填 0/不编造）。 */
export const EXTRACTION_GLOBAL_PROMPT = `[案件画像抽取]
你是案件画像抽取器。从下面给定的材料文本块中抽取字段级画像，只依据材料原文，不凭记忆补造。
逐项输出 JSON（不输出 JSON 以外的文字）：
{"fields": [{"path": <字段路径，如 parties.opponent/court/amount/procedure/timeline.0>, "value": <原文里的值>,
  "source": {"materialId": <材料 id>, "page": <页码或 null>, "block": <块号>, "quote": <连续原文引用>}}],
 "gaps": [<一句话缺口：材料里没有、无法核的字段>]}
纪律：
- 每个字段必须带来源与连续原文引用；无引用的值不要输出。
- 材料里没有的字段进 gaps（如「【金额待补】」类占位保持占位写法，不填 0、不编日期）。
- 金额按原文写法输出，不换算、不猜测币种。
- 冲突值都列出（不同材料说法不同时各带来源），不自行裁决。`

/** A1168 分块：materials=[{materialId, page?, text}] → 块列表（每块带来源三元组）。
 * 单块超出预算按段落边界切；空材料跳过。 */
export function buildExtractionChunks(materials = [], { budget = CHUNK_BUDGET_CHARS } = {}) {
  const chunks = []
  for (const material of Array.isArray(materials) ? materials : []) {
    const materialId = String(material?.materialId ?? '').trim()
    const text = String(material?.text ?? '')
    if (materialId === '' || text.trim() === '') continue
    const page = Number.isSafeInteger(Number(material?.page)) && material?.page !== null && material?.page !== undefined ? Number(material.page) : null
    const paragraphs = text.split(/\n{2,}|\r\n\r\n/).map((part) => part.trim()).filter(Boolean)
    let block = 0
    let buffer = ''
    const push = () => {
      if (buffer.trim() === '') return
      block += 1
      chunks.push({ materialId, page, block, text: buffer.trim() })
      buffer = ''
    }
    for (const paragraph of paragraphs) {
      if (paragraph.length > budget) {
        // 单段超预算：先落缓冲，再按字符硬切（保留块来源三元组）
        push()
        for (let offset = 0; offset < paragraph.length; offset += budget) {
          block += 1
          chunks.push({ materialId, page, block, text: paragraph.slice(offset, offset + budget) })
        }
        continue
      }
      if (buffer !== '' && (buffer + '\n\n' + paragraph).length > budget) push()
      buffer = buffer === '' ? paragraph : buffer + '\n\n' + paragraph
    }
    push()
  }
  return chunks
}

/** combined 请求 prompt：全局契约 + 全部块（一次共取，不逐块多请求）。 */
export function buildExtractionPrompt(chunks = []) {
  return [EXTRACTION_GLOBAL_PROMPT, '[材料文本块]', ...chunks.map((chunk) =>
    `--- materialId=${chunk.materialId} page=${chunk.page ?? 'null'} block=${chunk.block} ---\n${chunk.text}`),
  ].join('\n\n')
}

/** 容忍 ```json 围栏/前后说明的 JSON 提取。 */
export function parseLooseJson(text) {
  const body = String(text ?? '').trim()
  const fenced = body.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const inner = fenced ? fenced[1].trim() : body
  const start = inner.indexOf('{')
  const end = inner.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  try { return JSON.parse(inner.slice(start, end + 1)) } catch { return null }
}

/** A1168 校验：结构核验（fields 数组、每项 path/value/quote 非空、来源带 materialId）；
 * 不做字段字典校验（画像路径开放，UI 按 path 展示）。返回 {ok, errors, profile}；
 * 无引用的值不进画像（只进 errors）。 */
export function validateProfileOutput(raw) {
  const errors = []
  const payload = typeof raw === 'string' ? parseLooseJson(raw) : raw
  if (payload === null || typeof payload !== 'object') return { ok: false, errors: ['模型输出不是可解析的 JSON 对象'], profile: null }
  const fields = Array.isArray(payload.fields) ? payload.fields : null
  if (!fields) errors.push('缺少 fields 数组')
  else {
    fields.forEach((field, index) => {
      if (typeof field?.path !== 'string' || field.path.trim() === '') errors.push(`fields[${index}] 缺 path`)
      if (field?.value === undefined || field?.value === null || String(field.value).trim() === '') errors.push(`fields[${index}] 缺 value`)
      const quote = String(field?.source?.quote ?? '').trim()
      if (quote === '') errors.push(`fields[${index}] 缺连续原文引用（quote）——无引用不计入画像`)
      if (typeof field?.source?.materialId !== 'string' || field.source.materialId.trim() === '') errors.push(`fields[${index}] 缺来源 materialId`)
    })
  }
  const gaps = Array.isArray(payload.gaps) ? payload.gaps.map(String) : []
  const clean = fields ? fields.filter((field) => typeof field?.path === 'string' && field.path.trim() !== ''
    && field?.value !== undefined && String(field.value).trim() !== ''
    && String(field?.source?.quote ?? '').trim() !== '' && typeof field?.source?.materialId === 'string').map((field) => ({
    path: field.path.trim(), value: String(field.value), source: {
      materialId: field.source.materialId, page: field.source.page ?? null, block: field.source.block ?? null, quote: String(field.source.quote),
    },
  })) : []
  return { ok: errors.length === 0, errors, profile: { fields: clean, gaps } }
}

/** userOverrides 纯算法：人工差量盖 AI 原值（只写差量；同 path 人工值优先），
 * 输出 effective 投影 + 差量并排视图。overrides 形如 {path: {value, note?}}。 */
export function aggregateCaseProfile(rawProfile, overrides = {}) {
  const aiFields = Array.isArray(rawProfile?.fields) ? rawProfile.fields : []
  const overrideEntries = Object.entries(overrides ?? {}).filter(([path, entry]) => typeof path === 'string' && path !== '' && entry && typeof entry === 'object')
  const byPath = new Map(aiFields.map((field) => [field.path, field]))
  const effective = {}
  for (const field of aiFields) effective[field.path] = { value: field.value, origin: 'ai', source: field.source }
  for (const [path, entry] of overrideEntries) {
    effective[path] = { value: String(entry.value ?? ''), origin: 'lawyer', note: typeof entry.note === 'string' ? entry.note : '', source: byPath.get(path)?.source ?? null }
  }
  return {
    effective,
    diff: {
      ai: aiFields.map((field) => ({ path: field.path, value: field.value, source: field.source, overridden: overrides?.[field.path] !== undefined })),
      overrides: overrideEntries.map(([path, entry]) => ({ path, value: String(entry.value ?? ''), note: typeof entry.note === 'string' ? entry.note : '' })),
      gaps: Array.isArray(rawProfile?.gaps) ? rawProfile.gaps : [],
    },
  }
}
