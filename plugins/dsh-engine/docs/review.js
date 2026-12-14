import { readFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { executeDocsReview } from './tools.js'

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

export function registerReviewTools(ctx, docs) {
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
    description: '确定性对比两份合同全文或 .docx，返回逐段增删改、行范围和比对报告。DOCX 使用当前正文视图（插入可见、删除修订不计入）；不作法律判断。',
    parameters: {
      granularity: { type:'string', enum:['line','character'], description:'默认 line 逐段比对，character 逐字定位原始条文，返回从零开始的 Unicode 码点偏移。' },
      before_text: { type: 'string' }, after_text: { type: 'string' },
      before_path: { type: 'string', description: '原稿 .docx 绝对路径，与 before_text 二选一。' },
      after_path: { type: 'string', description: '修订稿 .docx 绝对路径，与 after_text 二选一。' },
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
