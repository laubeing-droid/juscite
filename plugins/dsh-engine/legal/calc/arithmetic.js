/** Existing calc arithmetic shared by the independent crosscheck and new calculator callers. */
/** Build an Error carrying the HTTP status the route wrapper should answer with. */
export function calcError(message, status = 400) {
  const error = new Error(message)
  error.calcStatus = status
  return error
}

/* --------------------------------------------------------------- 数值核 ---- */
// Decimal 铁律：金额=整型分（BigInt）；比率=分数（num/den）；单次舍入到分。

const YUAN_RE = /^-?\d+(\.\d{1,2})?$/

/** 元字符串 → 整型分 BigInt（拒绝浮点；两位小数域）。 */
export function parseYuanToCents(value, label) {
  const raw = String(value ?? '').trim().replace(/[,_\s￥¥元]/g, '')
  if (!YUAN_RE.test(raw)) throw calcError(`${label}格式非法：${String(value)}（元字符串，最多两位小数，零浮点）`)
  const negative = raw.startsWith('-')
  const body = negative ? raw.slice(1) : raw
  const [intPart, decPart = ''] = body.split('.')
  const cents = BigInt(intPart) * 100n + BigInt((decPart + '00').slice(0, 2))
  return negative ? -cents : cents
}

/** 整型分 BigInt → 元字符串（恒两位小数）。 */
export function centsToYuanString(cents) {
  const negative = cents < 0n
  const abs = negative ? -cents : cents
  const yuan = abs / 100n
  const fen = abs % 100n
  return `${negative ? '-' : ''}${yuan}.${fen.toString().padStart(2, '0')}`
}

/** 非负 BigInt 除法单次四舍五入（半进；仅非负域使用）。 */
export function roundHalfUp(num, den) {
  return (num * 2n + den) / (den * 2n)
}

/** 百分比字符串（十进制串，如 3.85 = 3.85%）→ 真实比率分数 { num, den }
 * （除以 100 归一，与 Q03 percentToRational 同语义；零浮点；小数位 ≤8）。 */
export function percentToRational(value, label) {
  const raw = String(value ?? '').trim().replace(/%\s*$/, '')
  if (!/^\d+(\.\d+)?$/.test(raw)) throw calcError(`${label}格式非法：${String(value)}（十进制百分比串，如 3.85）`)
  const [intPart, decPart = ''] = raw.split('.')
  if (decPart.length > 8) throw calcError(`${label}小数位超界（>8 位）：${raw}`)
  const num = BigInt(intPart + decPart)
  const den = (10n ** BigInt(decPart.length)) * 100n
  return reduce({ num, den })
}

/** 最大公约数（非负）。 */
export function gcd(a, b) {
  while (b !== 0n) { const t = a % b; a = b; b = t }
  return a
}

/** 分数约分到最简。 */
export function reduce({ num, den }) {
  const sign = den < 0n ? -1n : 1n
  const n = num * sign
  const d = den * sign
  const g = gcd(n < 0n ? -n : n, d) || 1n
  return { num: n / g, den: d / g }
}

/** 分数 → 定点十进制串（places 位以内精确；不能精确表示返回 null）。 */
export function fractionToDecimalString({ num, den }, places) {
  const negative = num < 0n
  const n = negative ? -num : num
  const scale = 10n ** BigInt(places)
  const scaled = n * scale
  const q = scaled / den
  if (q * den !== scaled) return null // 不能在 places 位内精确表示
  const intPart = q / scale
  const frac = (q % scale).toString().padStart(places, '0').replace(/0+$/, '')
  const body = frac === '' ? String(intPart) : `${intPart}.${frac}`
  return negative ? `-${body}` : body
}

/** 分数 → 定点十进制串（places 位，四舍五入；必出串）。 */
export function fractionToRoundedString({ num, den }, places) {
  const negative = num < 0n
  const n = negative ? -num : num
  const scale = 10n ** BigInt(places)
  const q = (n * scale * 2n + den) / (den * 2n) // 非负半进
  const intPart = q / scale
  const frac = (q % scale).toString().padStart(places, '0')
  const body = `${intPart}.${frac}`
  return negative ? `-${body}` : body
}

/* --------------------------------------------------------------- 日历核 ---- */
// 纯日历算术（UTC，无时钟无时区）；期间规则条目在 formula_lookup，本包核
// 只做日历加法——起算日调整（民法典 201 当日不计入）由调用方按规则先行。

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

/** 'YYYY-MM-DD' → { y, m, d }（严格真实日历，非法具名 400）。 */
export function parseDateStrict(value, label) {
  const match = DATE_RE.exec(String(value ?? '').trim())
  if (match === null) throw calcError(`${label}格式非法：${String(value)}（应为 YYYY-MM-DD）`)
  const y = Number(match[1]); const m = Number(match[2]); const d = Number(match[3])
  const roundtrip = new Date(Date.UTC(y, m - 1, d))
  if (roundtrip.getUTCFullYear() !== y || roundtrip.getUTCMonth() !== m - 1 || roundtrip.getUTCDate() !== d) {
    throw calcError(`${label}不是真实日历日：${String(value)}`)
  }
  return { y, m, d }
}

/** 日历日 → 'YYYY-MM-DD'。 */
export function isoOf({ y, m, d }) {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/** 起算日 + days 天 → 届满日（纯日历加法）。 */
export function addDays(date, days) {
  const { y, m, d } = parseDateStrict(date, 'start_date')
  const due = new Date(Date.UTC(y, m - 1, d + Number(days)))
  return isoOf({ y: due.getUTCFullYear(), m: due.getUTCMonth() + 1, d: due.getUTCDate() })
}

/** 起算日 + months 月 → 届满日（到期月对应日；无对应日=月末日，民法典 202 口径）。 */
export function addMonths(date, months) {
  const { y, m, d } = parseDateStrict(date, 'start_date')
  const total = (y * 12 + (m - 1)) + Number(months)
  const ny = Math.floor(total / 12)
  const nm = total % 12
  const lastDay = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate()
  return isoOf({ y: ny, m: nm + 1, d: Math.min(d, lastDay) })
}

/** 服务期折算：入职→解除整月差（日敏感；解除日早于入职日具名 400）。
 * 折算口径与 Q03 labor.severance 同式：整年数 + 余月数（0-11）。 */
export function servicePeriod(hire, end) {
  const h = parseDateStrict(hire, 'hire_date')
  const e = parseDateStrict(end, 'end_date')
  const days = (Date.UTC(e.y, e.m - 1, e.d) - Date.UTC(h.y, h.m - 1, h.d)) / 86_400_000
  if (days < 0) throw calcError('解除日早于入职日（hire_date/end_date 倒置）')
  let months = (e.y - h.y) * 12 + (e.m - h.m)
  if (e.d < h.d) months -= 1
  months = Math.max(months, 0)
  const previousMonthDays = new Date(Date.UTC(e.y,e.m-1,0)).getUTCDate()
  const extraDays = e.d>=h.d ? e.d-h.d : previousMonthDays-Math.min(h.d,previousMonthDays)+e.d
  return { full: Math.floor(months / 12), rem: months % 12, extraDays }
}
