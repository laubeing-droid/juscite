/**
 * P03-W51（K0209）：用户自备 lawlib SQLite 只读适配器。
 * - 显式配置 dbPath 才以 readOnly 打开；未配置返回 { available: false, reason: 'lawlib_unconfigured' }。
 * - cn2num：汉字条号转整数（如「第十五条」→ 15）。
 * - parseArticleQuery：解析法名与条号；法名无法解析时返回 null 不猜。
 * - searchLawlib：多同名法/版本返回全部候选（含 status / pub_date / effect / source），不默认排序首项，
 *   不丢弃已废止标签，绝不声称库内法条已核最新。
 */
import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const CN_DIGIT = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
const CN_UNIT = { 十: 10, 百: 100, 千: 1000 }

/** 汉字/阿拉伯数字条号转正整数（支持「第十五条」「一百零二」「15」等）；无法解析返回 null。 */
export function cn2num(input) {
  if (input === null || input === undefined) return null
  const s = String(input).trim().replace(/^第/, '').replace(/条.*$/, '').trim()
  if (!s) return null
  if (/^\d+$/.test(s)) {
    const n = Number(s)
    return Number.isSafeInteger(n) && n > 0 ? n : null
  }
  let total = 0
  let current = 0
  let matched = false
  for (const ch of s) {
    if (Object.hasOwn(CN_DIGIT, ch)) {
      current = CN_DIGIT[ch]
      matched = true
    } else if (Object.hasOwn(CN_UNIT, ch)) {
      const unit = CN_UNIT[ch]
      if (current === 0) current = 1
      total += current * unit
      current = 0
      matched = true
    } else {
      return null
    }
  }
  const result = total + current
  return matched && Number.isSafeInteger(result) && result > 0 ? result : null
}

/** 解析「<法名>第<条号>条」查询；原法名解析失败或无有效法名时返回 null，不猜。 */
export function parseArticleQuery(query) {
  const raw = String(query ?? '').trim()
  if (!raw) return null
  const m = /^(.*?)\s*第\s*([零〇一二两三四五六七八九十百千\d]+)\s*条(?:\s*第?\s*([零〇一二两三四五六七八九十百千\d]+)\s*款)?/.exec(raw)
  if (!m) return null
  const name = m[1].trim().replace(/^[《「『]/, '').replace(/[》」』]$/, '').trim()
  if (!name) return null
  const article = cn2num(m[2])
  if (article === null) return null
  const paragraph = m[3] ? cn2num(m[3]) : null
  return { name, article, ...(paragraph ? { paragraph } : {}), raw }
}

function queryRows(db, name, article) {
  const tables = new Set(
    db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name),
  )
  // Support canonical schema (laws / articles) or flat schema (law_articles)
  if (tables.has('articles') && tables.has('laws')) {
    const sql = article !== null && article !== undefined
      ? `SELECT l.id AS law_id, l.name AS name, l.status AS status, l.pub_date AS pub_date,
                l.effect AS effect, l.source AS source, a.article_no AS article_no, a.content AS content
         FROM laws l JOIN articles a ON a.law_id = l.id
         WHERE l.name LIKE ? AND a.article_no = ?`
      : `SELECT l.id AS law_id, l.name AS name, l.status AS status, l.pub_date AS pub_date,
                l.effect AS effect, l.source AS source, NULL AS article_no, NULL AS content
         FROM laws l WHERE l.name LIKE ?`
    const params = article !== null && article !== undefined ? [`%${name}%`, Number(article)] : [`%${name}%`]
    return db.prepare(sql).all(...params)
  }
  if (tables.has('law_articles')) {
    const sql = article !== null && article !== undefined
      ? `SELECT id AS law_id, name, status, pub_date, effect, source, article_no, content
         FROM law_articles WHERE name LIKE ? AND article_no = ?`
      : `SELECT id AS law_id, name, status, pub_date, effect, source, article_no, content
         FROM law_articles WHERE name LIKE ?`
    const params = article !== null && article !== undefined ? [`%${name}%`, Number(article)] : [`%${name}%`]
    return db.prepare(sql).all(...params)
  }
  return []
}

/** 创建只读 lawlib 数据源适配器；dbPath 缺失或不存在时正常返回 { available: false }。 */
export function createLawlibSource({ dbPath = '' } = {}) {
  const path = String(dbPath ?? '').trim()
  if (!path || !existsSync(path)) {
    return {
      available: false,
      reason: 'lawlib_unconfigured',
      verifiedLatest: false,
      searchLawlib: () => ({
        available: false,
        reason: 'lawlib_unconfigured',
        candidates: [],
        verifiedLatest: false,
      }),
      close: () => {},
    }
  }
  const db = new DatabaseSync(path, { readOnly: true })
  const searchLawlib = ({ name = '', article = null, query = '', asOf = null } = {}) => {
    let targetName = String(name ?? '').trim()
    let targetArticle = article !== null && article !== undefined && article !== '' ? cn2num(article) : null
    if (!targetName && query) {
      const parsed = parseArticleQuery(query)
      if (!parsed) {
        return {
          available: true,
          parsed: null,
          candidates: [],
          ambiguous: false,
          verifiedLatest: false,
          notice: '法名或条号无法解析，未猜测匹配；请以原法名与条号查询。',
        }
      }
      targetName = parsed.name
      targetArticle = parsed.article
    }
    if (!targetName) {
      return {
        available: true,
        candidates: [],
        ambiguous: false,
        verifiedLatest: false,
      }
    }
    const rawRows = queryRows(db, targetName, targetArticle)
    const candidates = rawRows.map((row) => ({
      law_id: row.law_id ?? '',
      name: row.name ?? '',
      article_no: row.article_no ?? null,
      status: row.status ?? 'unknown',
      pub_date: row.pub_date ?? '',
      effect: row.effect ?? 'unknown',
      source: row.source ?? 'user_lawlib',
      content: row.content ?? '',
      repealed: /废止|失效|repeal|expired/i.test(String(row.status || '') + ' ' + String(row.effect || '')),
    }))
    // Do NOT auto-select first row; preserve repealed records and all同名 versions.
    return {
      available: true,
      query: { name: targetName, article: targetArticle, asOf: asOf || null },
      candidates,
      count: candidates.length,
      ambiguous: candidates.length > 1,
      autoSelected: null,
      verifiedLatest: false,
      notice: '用户自备 lawlib 只读候选；未核验为现行最新效力，历史案 as-of 须人工选定版本。',
    }
  }
  return {
    available: true,
    dbPath: path,
    verifiedLatest: false,
    searchLawlib,
    close: () => { try { db.close() } catch {} },
  }
}

export function searchLawlib(dbPath, params = {}) {
  const src = createLawlibSource({ dbPath })
  try {
    return src.searchLawlib(params)
  } finally {
    src.close()
  }
}
