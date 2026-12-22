import { readFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { executeDocsReview } from './tools.js'
import { catalogModelIds, resolveModelCatalog } from './matrix.js'

/** P13-W153（G021）：docs 业务设置里的固定任务键（只作模型引用，不存密钥）。 */
export const REVIEW_TASK_KEYS = Object.freeze(['review.matrix', 'review.report'])

/**
 * P13-W153（G021/A0840）：文书审查任务级模型偏好存储（docs 同库小表，不复制通用
 * 用户偏好库）。只存模型 ID 引用；写入只取 task/model 两个字段，任何密钥/凭据
 * 字段都不会落库。读取/解析顺序：续跑已确认模型 → 显式入参 → 任务偏好 → 全局选择；
 * 已从目录移除的模型返回具名 model_removed，不静默换外网提供方。
 */
export function createReviewModelPreferences({ db } = {}) {
  if (!db || typeof db.exec !== 'function') throw new Error('review model preferences require docs db')
  db.exec(`CREATE TABLE IF NOT EXISTS doc_review_model_preferences (
    task_key TEXT PRIMARY KEY,
    model_id TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`)
  const cleanModel = (value) => {
    if (typeof value !== 'string') return ''
    const model = value.trim()
    if (model === '' || model.length > 200 || /[\x00-\x1F\x7F]/.test(model)) return ''
    return model
  }
  const validTask = task => typeof task === 'string' && REVIEW_TASK_KEYS.includes(task)
  const preferences = {
    tasks: REVIEW_TASK_KEYS,
    get(task) {
      if (!validTask(task)) return ''
      return db.prepare('SELECT model_id FROM doc_review_model_preferences WHERE task_key=?').get(task)?.model_id ?? ''
    },
    all() {
      const out = {}
      for (const row of db.prepare('SELECT task_key, model_id FROM doc_review_model_preferences ORDER BY task_key').all()) {
        out[row.task_key] = row.model_id
      }
      return out
    },
    set(task, model) {
      if (!validTask(task)) return { ok: false, code: 'invalid_task_key', error: `任务键只允许 ${REVIEW_TASK_KEYS.join(' / ')}` }
      const cleaned = cleanModel(model)
      if (cleaned === '') return { ok: false, code: 'invalid_model_id', error: '模型引用必须是非空模型 ID（不保存密钥或任意对象）' }
      db.prepare(`INSERT INTO doc_review_model_preferences(task_key, model_id, updated_at) VALUES(?,?,?)
        ON CONFLICT(task_key) DO UPDATE SET model_id=excluded.model_id, updated_at=excluded.updated_at`)
        .run(task, cleaned, new Date().toISOString())
      return { ok: true, task, model: cleaned, preference: cleaned }
    },
    /**
     * 解析本任务实际生效模型：confirmedModel（续跑沿用已确认实际模型）→ explicitModel
     * （本次显式覆盖，不改持久偏好）→ 任务偏好 → 全局选择（catalog.primary）。
     * 偏好或已确认模型不在当前目录 = model_removed；显式陌生 ID = unknown_model。
     */
    resolve({ task, explicitModel, confirmedModel, catalog, globalModel } = {}) {
      const taskKey = typeof task === 'string' ? task : ''
      if (!validTask(taskKey)) return { ok: false, code: 'invalid_task_key', error: `任务键只允许 ${REVIEW_TASK_KEYS.join(' / ')}` }
      const value = catalog ?? resolveModelCatalog(process.env)
      const ids = catalogModelIds(value)
      const check = (model, source) => {
        if (!ids.has(model)) {
          if (source === 'explicit') {
            return { ok: false, code: 'unknown_model', error: `显式模型 ${model} 不在当前模型目录中`, task: taskKey, model, source }
          }
          if (source === 'task_preference' || source === 'confirmed') {
            return { ok: false, code: 'model_removed', error: `模型 ${model} 已从模型目录移除（不静默换外网提供方）`, task: taskKey, model, source, removed: true }
          }
          return { ok: false, code: 'model_removed', error: `全局模型 ${model} 不在当前模型目录中`, task: taskKey, model, source }
        }
        return { ok: true, task: taskKey, model, source }
      }
      const confirmed = cleanModel(confirmedModel)
      if (confirmed !== '') return check(confirmed, 'confirmed')
      const explicit = cleanModel(explicitModel)
      if (explicit !== '') return check(explicit, 'explicit')
      const preferred = preferences.get(taskKey)
      if (preferred !== '') return check(preferred, 'task_preference')
      const global = cleanModel(globalModel) || cleanModel(value?.primary)
      if (global === '') return { ok: false, code: 'model_unavailable', error: '当前无可用模型', task: taskKey }
      return check(global, 'global')
    },
  }
  return preferences
}

const patterns = JSON.parse(readFileSync(new URL('./judgment-patterns.json', import.meta.url), 'utf8'))
const str = (value) => typeof value === 'string' ? value.trim() : ''
const invalid = (message) => Object.assign(new Error(message), { docsStatus: 400 })

/** Text facts only: completeness is not legal correctness or an accuracy probability. */
export function extractJudgment(input = {}) {
  let text = str(input.text)
  if (!text && str(input.path)) {
    if (!isAbsolute(input.path)) throw invalid('判决书 path 必须是绝对路径')
    text = readFileSync(input.path, 'utf8').trim()
  }
  if (!text) throw invalid('请提供判决书全文 text 或 UTF-8 文本文件 path')
  if (text.length > 500_000) throw invalid('判决书文本超过 500,000 字符，请分文书处理，不能截断抽取')
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const header = lines.slice(0, 20).join('\n')
  const caseNumber = new RegExp(patterns.case_number, 'u').exec(header)?.[0] ?? ''
  const court = lines.slice(0, 10).map((line) => line.trim()).find((line) => new RegExp(patterns.court, 'u').test(line)) ?? ''
  const procedure = /[民刑行商知赔破]初/.test(caseNumber) ? '一审' : /[民刑行商知赔破]终/.test(caseNumber) ? '二审'
    : /[民刑行商知赔破]再/.test(caseNumber) ? '再审' : 'unknown'
  const stage = /执/.test(caseNumber) ? '执行' : procedure === 'unknown' ? 'unknown' : '审判'
  const documentType = /判决书|裁定书|调解书|决定书/.exec(header)?.[0] ?? 'unknown'
  const sourceRanges = {}
  for (const [key, value] of Object.entries({ case_number: caseNumber, court, document_type: documentType === 'unknown' ? '' : documentType })) {
    if (value) {
      const line = lines.findIndex((row) => row.includes(value)) + 1
      sourceRanges[key] = { start_line: line, end_line: line, attribution: 'document_header' }
    }
  }
  const priorSections = []
  let attribution = 'current'
  const attributed = lines.map((line, index) => {
    const trimmed = line.trim()
    if (patterns.prior_instance_start.some((marker) => trimmed.startsWith(marker))) attribution = 'prior'
    if (patterns.current_instance_start.some((marker) => trimmed.startsWith(marker))) attribution = 'current'
    if (attribution === 'prior') priorSections.push({ line: index + 1, text: line, attribution: 'prior_instance' })
    return attribution
  })
  const allMarkers = Object.values(patterns.sections).flatMap((section) => section.start)
  const section = (key) => {
    const spec = patterns.sections[key]
    const candidates = []
    lines.forEach((line, index) => {
      const marker = spec.start.find((value) => line.trim().startsWith(value))
      if (marker && attributed[index] === 'current') candidates.push({ index, marker })
    })
    if (!candidates.length) return ''
    const selected = candidates.at(-1)
    let end = lines.length
    for (let index = selected.index + 1; index < lines.length; index++) {
      const value = lines[index].trim()
      if ([...spec.end, ...allMarkers.filter((marker) => !spec.start.includes(marker))].some((marker) => value.startsWith(marker))
        || /^\s*[二〇○零一二三四五六七八九十\d]{4}年.+月.+日\s*$/.test(value)) { end = index; break }
    }
    sourceRanges[key] = { start_line: selected.index + 1, end_line: end, attribution: 'current_document' }
    return [lines[selected.index].trim().slice(selected.marker.length).replace(/^[：:，,\s]+/, ''), ...lines.slice(selected.index + 1, end)].join('\n').trim()
  }
  const parties = []
  const rolePattern = new RegExp(`^(${patterns.party_roles.join('|')})(?:[（(]([^）)]+)[）)])?[：:\\s]+(.+)$`, 'u')
  lines.slice(0, 100).forEach((line, index) => {
    const role = rolePattern.exec(line.trim())
    if (role) {
      parties.push({ role: role[1], original_role: role[2] ?? '', name: role[3].split(/[，,。；;]/)[0].trim(), representative: '', attorney: '', source_line: index + 1 })
    } else if (parties.length && /^\s*(?:法定代表人|负责人)[：:]/.test(line)) {
      parties.at(-1).representative = line.replace(/^\s*(?:法定代表人|负责人)[：:]\s*/, '').trim()
    } else if (parties.length && /^\s*委托(?:诉讼)?代理人[：:]/.test(line)) {
      const attorney = line.replace(/^\s*委托(?:诉讼)?代理人[：:]\s*/, '').trim()
      parties.at(-1).attorney = [parties.at(-1).attorney, attorney].filter(Boolean).join('；')
    }
  })
  const claims = section('claims').split(/[；;\n]+/).map((value) => value.replace(/^\s*\d+[、.．）)]\s*/, '').trim()).filter(Boolean)
  const foundFacts = section('found_facts')
  const reasoning = section('court_reasoning')
  const result = section('judgment_result')
  const focus = section('dispute_focus')
  const citations = []
  lines.forEach((line, index) => {
    for (const citation of line.matchAll(/《[^》\n]+》第[一二三四五六七八九十百千万零〇\d]+条(?:第[一二三四五六七八九十\d]+款)?/g)) {
      const current = ['court_reasoning', 'judgment_result'].some((key) => sourceRanges[key]
        && index + 1 >= sourceRanges[key].start_line && index + 1 <= sourceRanges[key].end_line)
      citations.push({ text: citation[0], source_line: index + 1, attribution: current ? 'current_court_section' : attributed[index] === 'prior' ? 'prior_instance' : 'unattributed' })
    }
  })
  const laws = [...new Set(citations.filter((citation) => citation.attribution === 'current_court_section').map((citation) => citation.text))]
  const cause = /(?:^|\n)\s*案由[：:]\s*([^\n]+)/.exec(text)?.[1]?.trim() ?? ''
  const complete = [caseNumber, court, procedure !== 'unknown', documentType !== 'unknown', parties.length > 0, cause, claims.length > 0, foundFacts, reasoning, result, laws.length > 0, focus].filter(Boolean).length
  return {
    ok: true,
    judgment: { case_number: caseNumber, court, procedure, document_type: documentType, parties, cause_of_action: cause, claims,
      found_facts: foundFacts, court_reasoning: reasoning, judgment_result: result, applied_laws: laws, dispute_focus: focus,
      raw_text: text, parse_confidence: Math.round(complete * 100 / 12) / 100 },
    procedure_stage: stage, source_ranges: sourceRanges, prior_instance_sections: priorSections,
    observed_law_citations: citations,
    missing: Object.entries({ case_number: caseNumber, court, procedure: procedure === 'unknown' ? '' : procedure,
      document_type: documentType === 'unknown' ? '' : documentType, cause_of_action: cause,
      found_facts: foundFacts, court_reasoning: reasoning, judgment_result: result }).filter(([, value]) => !value).map(([key]) => key),
    confidence_basis: '仅为十二项字段完整性比例；不表示抽取正确率或法律效力。applied_laws 仅收本院说理/主文中的引注，不推断是否实际适用；引注未作现行性核验，须由律师复核。',
    legal_authority_status: 'UNKNOWN', truncated: false,
  }
}

export function registerReviewTools(ctx, docs, options = {}) {
  const preferences = options.preferences ?? null
  const catalogOf = () => (typeof options.catalog === 'function' ? options.catalog() : (options.catalog ?? resolveModelCatalog(process.env)))
  if (preferences) {
    ctx.tools.register(defineTool({
      name: 'review_model_preference',
      description: '读取或绑定文书审查任务级模型偏好（固定任务键 review.matrix / review.report）。只保存模型 ID 引用，不保存密钥；解析顺序：续跑已确认模型 → 显式入参 → 任务偏好 → 全局选择；已从目录移除的模型返回具名 model_removed，不静默换提供方。',
      parameters: {
        task: { type: 'string', required: true, enum: [...REVIEW_TASK_KEYS], description: '固定任务键：review.matrix（矩阵抽取）或 review.report（审查报告）。' },
        model: { type: 'string', description: '可选：绑定到该任务的模型 ID（只存引用，不存密钥）；省略则只读取偏好与生效模型。' },
        explicitModel: { type: 'string', description: '可选：本次显式覆盖模型（不写入持久偏好）。' },
      },
      execute: (args) => Promise.resolve().then(() => {
        const task = String(args?.task ?? '')
        if (args?.model !== undefined && args?.model !== null) {
          const stored = preferences.set(task, args.model)
          if (!stored.ok) return stored
          return { ...stored, preferences: preferences.all() }
        }
        const resolved = preferences.resolve({ task, explicitModel: args?.explicitModel, catalog: catalogOf() })
        return { ...resolved, preference: preferences.get(task), preferences: preferences.all() }
      }),
      presentCall: () => ({ card: 'generic', title: '审查任务模型偏好', kind: 'write' }),
    }))
  }
  ctx.tools.register(defineTool({
    name: 'docx_comments',
    description: '对 .docx 写入、读取或校验批注。写入另存副本，原件不改；text 范围可跨 run，paragraph 挂整段。定位无匹配或多匹配拒绝，须用 occurrence 指定。不推断法律结论。',
    parameters: {
      operation: { type: 'string', required: true, enum: ['write', 'read', 'verify'] },
      path: { type: 'string', required: true, description: '.docx 绝对路径。' },
      filename: { type: 'string', description: '写入副本在文书导出目录的文件名，不得含路径。' },
      author: { type: 'string', description: 'write 必填，真实审查人；风险等级另放批注正文。' },
      date: { type: 'string', description: 'UTC ISO 时间；省略使用固定元数据时间，不伪装实际人工审阅时间。' },
      comments: { type: 'array', description: 'write 的批注计划，整批校验成功才输出。', items: {
        type: 'object', additionalProperties: false, properties: {
          search: { type: 'string', required: true }, comment: { type: 'string', required: true },
          severity: { type: 'string', enum: ['critical', 'high', 'medium', 'low'] },
          occurrence: { type: 'integer', description: '从 1 开始的命中序号；多匹配时必填。' },
          scope: { type: 'string', enum: ['text', 'paragraph'], description: '默认 text，精确范围；paragraph 为整段。' },
        },
      } },
    },
    execute: (args, exec) => docs.docxComments(args, { signal: exec.signal }),
    presentCall: () => ({ card: 'generic', title: 'Word 批注', kind: 'write' }),
  }))
  ctx.tools.register(defineTool({
    name: 'contract_compare',
    description: '确定性对比两份合同全文或 .docx，返回带稳定 diff_id 的逐段增删改、行范围、来源位置和比对报告；DOCX 对比走原件引擎（插入/删除修订均计入红线结果），结果可另存比较红线 DOCX；不作法律判断。',
    parameters: {
      granularity: { type:'string', enum:['line','character'], description:'默认 line 逐段比对，character 逐字定位原始条文，返回从零开始的 Unicode 码点偏移。' },
      before_text: { type: 'string' }, after_text: { type: 'string' },
      before_path: { type: 'string', description: '原稿 .docx 绝对路径，与 before_text 二选一。' },
      after_path: { type: 'string', description: '修订稿 .docx 绝对路径，与 after_text 二选一。' },
      right_document_id: { type: 'string', description: '可选右侧文书 ID（mode=redline 时走双版本原件比对）。' },
      right_revision: { type: 'number', description: '可选右侧文书版本号。' },
      mode: { type: 'string', enum: ['redline', 'text'], description: '默认 text；redline 调 comparison.runCompare 生成原生修订红线。' },
      filename: { type: 'string', description: '可选 Markdown 比对报告文件名（导出目录内）。' },
    },
    execute: (args, exec) => docs.contractCompare(args, { signal: exec.signal }),
    presentCall: () => ({ card: 'generic', title: '合同比对', kind: 'read' }),
  }))
  ctx.tools.register(defineTool({
    name: 'judgment_extract',
    description: '确定性抽取判决书十三要素及来源行范围，明确区分原审转述与本院段落；未知审级/文书类型标 unknown。输入全文，不截断诉请，不替代律师核验。',
    parameters: { text: { type: 'string', description: '判决书完整纯文本。' }, path: { type: 'string', description: 'UTF-8 完整文本绝对路径，与 text 二选一。' } },
    execute: (args) => Promise.resolve(extractJudgment(args)),
    presentCall: () => ({ card: 'generic', title: '判决书要素', kind: 'read' }),
  }))
}

export { executeDocsReview }
