// 【表格导出公式注入防御】CSV 导出共享 sanitizer：集中一处、禁各导出面散写。
// - 单元格值去除前导空白后以 `= + - @ \t \r` 任一开头 → CSV 前置 `'`；
// - 纯数字金额（含负数/千分位，如 -1200.00 / +300 / 1,200.50）豁免；
// - 全角 ＝＋－＠、零宽字符（U+200B/U+200C 等）与换行后新起始符同样防御；
// - 纯函数、零 IO。

/** CSV 公式注入起始符闭集（OWASP CSV Injection 口径收口：= + - @ 及制表/回车先行形）。 */
export const CSV_FORMULA_LEAD_CHARS = new Set(['=', '+', '-', '@', '\t', '\r'])

/** 纯数字金额豁免形：符号后跟数字，其余仅数字/小数点/千分位。 */
const OWN_NUMERIC_AMOUNT_RE = /^[-+]\d[\d.,]*$/u

/** 零宽/不可见字符：夹在起始符前可绕过首字符检查。 */
const CSV_INVISIBLE_RE = /[\u200B\u200C\u200D\u2060\uFEFF\u00AD]/g

/** 全角公式起始符折成半角再进闭集（＝＋－＠）。 */
const FULLWIDTH_FORMULA_LEAD = {
  '\uFF1D': '=',
  '\uFF0B': '+',
  '\uFF0D': '-',
  '\uFF20': '@',
}

function lineIsFormulaLead(line) {
  const visible = line.replace(CSV_INVISIBLE_RE, '').replace(/^[\s\uFEFF]+/u, '')
  const ch = FULLWIDTH_FORMULA_LEAD[visible[0] ?? ''] ?? visible[0] ?? ''
  return ch !== '' && CSV_FORMULA_LEAD_CHARS.has(ch)
}

/** 去前导空白/零宽后，任一行首字符落入注入起始符闭集（含全角折半角、换行注入）。 */
export function isCsvFormulaLead(value) {
  const raw = String(value ?? '').replace(CSV_INVISIBLE_RE, '')
  return raw.split(/\r\n|\n|\r/u).some((line) => lineIsFormulaLead(line))
}

/**
 * CSV 导出格防御：命中注入起始形 → 前置 `'`；纯数字金额与其余值原样返回。
 */
export function csvFormulaGuard(value) {
  const v = String(value ?? '')
  if (!isCsvFormulaLead(v)) return v
  if (OWN_NUMERIC_AMOUNT_RE.test(v.replace(/^[\s\uFEFF]+/u, ''))) return v
  return "'" + v
}
