// P02-W51 / C017：要素式产物卷宗命名适配（纯函数，时钟注入）。
// 来源：element-templates element-templatesHybridSystem 后端转换链的卷宗命名语义（见 upstream/element-templates/SOURCE.md）；
// 仅做小型纯命名，不引任何转换/OCR/云服务；文件名安全约束沿 docs/index.js safeExportName 同风格。
//
// 规则（C017 施工单）：
//  1) 传统卷宗名 "序号-文书名（案名）V1_YYYYMMDD.docx"：仅当数字序号在**前缀**时视为传统名，
//     产物序号 +1 并在文书名前加「要素式」；半角/全角括号、中文名与 V1_YYYYMMDD 原样保留。
//  2) 非规范散件（无数字前缀，或「传统」只出现在中间）：stem + "-要素式.docx"，不编造序号。
//  3) 已带「要素式」前缀/后缀（含 "2-要素式…"）不重复加前缀、不再改序号。
//  4) 同名不覆盖：传入 existingNames 时在扩展名前加（2）（3）…；首个保持原名。
//  5) 日期按 Asia/Shanghai 时区从注入的 now 计算（跨上海零点不串日）；已有日期原样保留。

const SHANGHAI_DATE = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
})

/** 注入时钟 → 上海日期 YYYYMMDD（不读系统本地时区）。 */
export function shanghaiDate(now = new Date()) {
  const date = now instanceof Date ? now : new Date(now)
  if (Number.isNaN(date.getTime())) throw new TypeError('elementalName: now 不是合法时间')
  const parts = Object.fromEntries(SHANGHAI_DATE.formatToParts(date).map((part) => [part.type, part.value]))
  return `${parts.year}${parts.month}${parts.day}`
}

/** 文件名安全化：去路径、去非法字符（不改变中文/括号/连字符）。 */
function safeStem(raw) {
  return String(raw ?? '')
    .replace(/^.*[\\/]/, '')
    .replace(/[<>:"\\|?*\u0000-\u001f]/g, '')
    .trim()
}

const ELEMENTAL_PREFIX = /^(\d+[-_.、]\s*)?要素式/
const TRADITIONAL_PREFIX = /^(\d+)([-_.、]\s*)(.*)$/
const VERSION_DATE = /V\d+(?:_(\d{8}))?(?=\.docx$|$)/i

function splitExt(name) {
  const match = /^([\s\S]+?)(\.[A-Za-z0-9]+)?$/.exec(name)
  return { stem: match?.[1] ?? name, ext: (match?.[2] ?? '.docx').toLowerCase() === '.docx' ? (match?.[2] ?? '.docx') : '.docx' }
}

function isElementalStem(stem) {
  return ELEMENTAL_PREFIX.test(stem) || /(?:^|[-_])要素式$/.test(stem)
}

/**
 * 要素式产物文件名。
 * @param {string} mbid - 模板 mbid（仅当标题为空时作散件 stem 的兜底，不出现在正常案卷名中）
 * @param {string} docTitle - 原卷宗文件名或文书标题（含或不含 .docx）
 * @param {Date|string|number} [now] - 注入时钟（上海时区日期）
 * @param {{ existingNames?: Iterable<string>, sequence?: number }} [options]
 * @returns {string}
 */
export function elementalName(mbid, docTitle, now = new Date(), options = {}) {
  const rawStem = safeStem(docTitle)
  if (rawStem === '') {
    // 未识别标题：不编造序号，仅按 mbid 作散件名。
    const fallback = safeStem(mbid) || '未命名'
    const { ext } = splitExt(fallback)
    const base = `${fallback}-要素式${ext}`
    return withSequence(base, options)
  }
  const { stem, ext } = splitExt(rawStem)
  let produced
  if (isElementalStem(stem)) {
    produced = `${stem}${ext}`
  } else {
    const traditional = TRADITIONAL_PREFIX.exec(stem)
    if (traditional) {
      const numberText = traditional[1]
      const separator = traditional[2]
      const rest = traditional[3]
      const next = String(Number(numberText) + 1).padStart(numberText.length, '0')
      let restOut = rest
      const version = VERSION_DATE.exec(rest)
      if (version && !version[1]) {
        // 传统 "V3" 无日期 → 用注入时钟补上海日期（跨上海零点不串日）。
        restOut = rest.replace(VERSION_DATE, `${version[0]}_${shanghaiDate(now)}`)
      }
      produced = `${next}${separator}要素式${restOut}${ext}`
    } else {
      // 非规范散件（含仅中间出现「传统」的标题）：不编造序号。
      produced = `${stem}-要素式${ext}`
    }
  }
  return withSequence(produced, options)
}

function withSequence(name, options) {
  const existing = new Set(Array.from(options?.existingNames ?? []).map((item) => String(item)))
  const start = Number.isSafeInteger(Number(options?.sequence)) && Number(options?.sequence) > 1 ? Number(options.sequence) : 1
  const { stem, ext } = splitExt(name)
  let candidate = start > 1 ? `${stem}（${start}）${ext}` : name
  let index = Math.max(start, 2)
  while (existing.has(candidate)) {
    candidate = `${stem}（${index}）${ext}`
    index += 1
  }
  return candidate
}

/** C017 target_details 符号名别名。 */
export const elementalOutputFilename = elementalName
