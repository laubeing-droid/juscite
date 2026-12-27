// Deterministic contract review runner and evidence list builder (extracted from docs/index.js).
import { existsSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { DATE_PATTERN_RE } from '../shared/constants.js'
import { str, docsError } from '../shared/utils.js'

export function resolveReviewText(input) {
  const text = typeof input?.text === 'string' ? input.text : ''
  const path = str(input?.path)
  if (text.trim() === '' && path === '') throw docsError('缺少合同文本（text 或 path 二选一）', 400)
  if (text.trim() !== '') return text
  const target = resolve(path)
  if (!existsSync(target) || !statSync(target).isFile()) throw docsError(`合同文件不存在: ${path}`, 404)
  return readFileSync(target, 'utf8')
}

const CN_DIGITS = { 零: 0, 壹: 1, 贰: 2, 叁: 3, 肆: 4, 伍: 5, 陆: 6, 柒: 7, 捌: 8, 玖: 9, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
const CN_UNITS = { 拾: 10, 十: 10, 佰: 100, 百: 100, 仟: 1000, 千: 1000 }
const CN_SCALES = { 万: 10_000, 亿: 100_000_000 }

function parseChineseAmount(raw) {
  let total = 0, section = 0, digit = 0, sawDigit = false, cents = 0, phase = 'yuan'
  for (const ch of raw) {
    if (phase === 'yuan') {
      if (ch in CN_DIGITS) { digit = CN_DIGITS[ch]; sawDigit = true }
      else if (ch in CN_UNITS) { section += (sawDigit ? digit : 1) * CN_UNITS[ch]; digit = 0; sawDigit = false }
      else if (ch in CN_SCALES) { section = (section + digit) * CN_SCALES[ch]; total += section; section = 0; digit = 0; sawDigit = false }
      else if (ch === '圆' || ch === '元') { section += digit; digit = 0; phase = 'jiao' }
      else if (ch === '整') return { cents: (total + section) * 100 }
      else return null
    } else if (phase === 'jiao') {
      if (ch in CN_DIGITS) { cents += CN_DIGITS[ch] * 10; phase = 'fen' }
      else if (ch === '整') return { cents: (total + section) * 100 }
      else return null
    } else {
      if (ch in CN_DIGITS) return { cents: (total + section) * 100 + CN_DIGITS[ch] }
      if (ch === '角' || ch === '整') return { cents: (total + section) * 100 + cents }
      return null
    }
  }
  if (phase === 'yuan') section += digit
  return { cents: (total + section) * 100 + cents }
}

function parseAsciiAmount(raw) {
  const m = /^(?:人民币|¥|￥)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)(?:元|圆)?\s*(?:整)?$/.exec(raw.trim())
  if (!m) return null
  const [whole, frac = ''] = m[1].replace(/,/g, '').split('.')
  if (!/^[0-9]+$/.test(whole) || (frac !== '' && !/^[0-9]{1,2}$/.test(frac))) return null
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'))
}

const UPPER_AMOUNT = /[零壹贰叁肆伍陆柒捌玖一二三四五六七八九拾佰仟万亿]+[圆元](?:[零壹贰叁肆伍陆柒捌玖]角)?(?:[零壹贰叁肆伍陆柒捌玖]分)?整?/g
const LOWER_AMOUNT = /(?:人民币|¥|￥)\s*[0-9][0-9,]*(?:\.[0-9]{1,2})?(?:元|圆)?\s*整?/g
const REQUIRED_CLAUSES = [
  { family: '当事人', pattern: /甲方|乙方|出卖人|买受人|承租人|出租人|委托人|受托人|发包人|承包人/ },
  { family: '标的', pattern: /标的|货物|服务内容|工程|租赁物|工作成果/ },
  { family: '价款', pattern: /价款|报酬|租金|金额|费用|总价|单价/ },
  { family: '履行', pattern: /履行|交付|验收|工期|租期|期限|发货/ },
  { family: '违约责任', pattern: /违约|赔偿|责任/ },
  { family: '争议解决', pattern: /争议|管辖|仲裁|诉讼|法院/ },
  { family: '签署', pattern: /签字|盖章|签署|签章/ },
]
const RISK_TERMS = ['无限期', '自动续期', '单方解除', '口头变更', '最终解释权', '概不负责', '不可撤销']

function checkAmounts(lines, push) {
  const uppers = [], lowers = []
  lines.forEach((line, idx) => {
    for (const m of line.matchAll(UPPER_AMOUNT)) uppers.push({ raw: m[0], line: idx + 1 })
    for (const m of line.matchAll(LOWER_AMOUNT)) lowers.push({ raw: m[0], line: idx + 1 })
  })
  const parsedUppers = uppers.map((e) => ({ ...e, parsed: parseChineseAmount(e.raw) }))
  for (const e of parsedUppers) {
    if (e.parsed === null) push('amount_parse', 'low', e.line, `大写金额无法确定性解析：${e.raw}`, e.raw)
  }
  for (const upper of parsedUppers) {
    if (upper.parsed === null) continue
    const near = lowers.filter((l) => Math.abs(l.line - upper.line) <= 2)
    const pair = near.find((l) => { const v = parseAsciiAmount(l.raw); return v !== null && v === upper.parsed.cents })
    if (pair) continue
    const anyNear = near.find((l) => parseAsciiAmount(l.raw) !== null)
    if (!anyNear) push('amount_unpaired', 'medium', upper.line, `大写金额附近无配对小写金额：${upper.raw}`, upper.raw)
    else push('amount_mismatch', 'critical', upper.line, `大小写金额不一致：大写 ${upper.raw} ≠ 小写 ${anyNear.raw}`, `${upper.raw} / ${anyNear.raw}`)
  }
}

export function runContractReview(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const findings = []
  const push = (rule, severity, line, message, excerpt) => findings.push({ rule, severity, line, message, excerpt })
  for (const c of REQUIRED_CLAUSES) {
    if (!c.pattern.test(text)) push('required_clause', 'high', 0, `必备条款族缺失：${c.family}`, '')
  }
  checkAmounts(lines, push)
  if (!DATE_PATTERN_RE.test(text)) push('date_missing', 'medium', 0, '全文无任何日期（签署/履行日期缺失）', '')
  lines.forEach((line, idx) => {
    for (const term of RISK_TERMS) {
      if (line.includes(term)) push('risk_term', 'medium', idx + 1, `风险词条命中：${term}`, line.trim().slice(0, 80))
    }
  })
  const order = { critical: 0, high: 1, medium: 2, low: 3 }
  findings.sort((a, b) => (order[a.severity] ?? 9) - (order[b.severity] ?? 9) || a.line - b.line)
  const counts = { critical: 0, high: 0, medium: 0, low: 0 }
  for (const f of findings) counts[f.severity] += 1
  return { findings, counts, lines: lines.length, ok: findings.length === 0 }
}

const EVIDENCE_FIELDS = [
  { key: 'name', label: '证据名称', required: true },
  { key: 'source', label: '证据来源', required: false },
  { key: 'purpose', label: '证明内容', required: false },
  { key: 'pages', label: '页码', required: false },
  { key: 'original_status', label: '原件情况', required: false },
  { key: 'elements', label: '对应要件', required: false },
  { key: 'review_note', label: '复核提示', required: false },
  { key: 'group', label: '证据组', required: false },
  { key: 'authenticity', label: '真实性自评', required: false },
  { key: 'legality', label: '合法性自评', required: false },
  { key: 'relevance', label: '关联性自评', required: false },
  { key: 'probative_strength', label: '证明力自评', required: false },
]

export function normalizeEvidenceItem(item, index) {
  if (typeof item !== 'object' || item === null || Array.isArray(item)) throw docsError(`证据清单第 ${index + 1} 项必须是对象`, 400)
  const normalized = {}
  for (const field of EVIDENCE_FIELDS) {
    const raw = item[field.key]
    if (raw !== undefined && typeof raw !== 'string') throw docsError(`证据清单第 ${index + 1} 项的${field.label}必须是文本`, 400)
    const value = str(raw)
    if (field.required && value === '') throw docsError(`证据清单第 ${index + 1} 项缺少${field.label}`, 400)
    normalized[field.key] = value
  }
  for (const key of Object.keys(item)) {
    if (!EVIDENCE_FIELDS.some((f) => f.key === key)) throw docsError(`证据清单第 ${index + 1} 项含未知字段: ${key}`, 400)
  }
  return normalized
}

export function buildEvidenceList(caseName, items, options = {}) {
  const name = str(caseName) || '未命名案件'
  const depth = options.depth ?? 'quick'
  if (!['quick', 'standard', 'deep'].includes(depth)) throw docsError('depth 只允许 quick/standard/deep', 400)
  if (!['list', 'catalog'].includes(options.variant ?? 'list')) throw docsError('variant 只允许 list/catalog', 400)
  const extended = items.some((i) => EVIDENCE_FIELDS.slice(4).some((f) => i[f.key])) || depth !== 'quick' || options.grouped === true || options.variant === 'catalog'
  if (!extended) {
    const rows = items.map((i, idx) => `| ${idx + 1} | ${i.name} | ${i.source || '—'} | ${i.purpose || '—'} | ${i.pages || '—'} |`)
    return { case_name: name, count: items.length, content: `# 证据清单（${name}）\n\n| 序号 | 证据名称 | 证据来源 | 证明内容 | 页码 |\n| --- | --- | --- | --- | --- |\n${rows.join('\n')}\n共 ${items.length} 份证据。\n` }
  }
  const cell = (v) => String(v || '—').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')
  const fields = EVIDENCE_FIELDS.filter((f) => f.key !== 'group' && (depth !== 'quick' || !['authenticity', 'legality', 'relevance', 'probative_strength'].includes(f.key)))
  const groups = new Map(), grouped = options.grouped === true || items.some((r) => r.group)
  for (const [index, item] of items.entries()) {
    const g = grouped ? item.group || '未分组' : ''
    if (!groups.has(g)) groups.set(g, [])
    groups.get(g).push({ item, index })
  }
  const blocks = []
  for (const [g, entries] of groups) {
    if (g) blocks.push(`## ${g.replace(/[\r\n]/g, ' ')}\n`)
    blocks.push(`| 序号 | ${fields.map((f) => f.label).join(' | ')} |\n| --- | ${fields.map(() => '---').join(' | ')} |`)
    blocks.push(entries.map(({ item, index }) => `| ${index + 1} | ${fields.map((f) => cell(item[f.key])).join(' | ')} |`).join('\n'))
  }
  let content = `# 证据清单（${name}）\n\n${blocks.join('\n')}\n\n共 ${items.length} 份证据。\n\n自评与证明事项由提交者提供，提交前请核对原件、页码和证明范围。\n`
  if (depth === 'deep') content += '\n## 待复核事项\n\n' + items.map((i, idx) => `- 证据 ${idx + 1}：${i.review_note || '请核对对应要件、来源及证明范围。'}`).join('\n') + '\n'
  return { case_name: name, count: items.length, content }
}
