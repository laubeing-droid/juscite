/**
 * 法规镜像读取层（P05-W61）：lccc CSV 镜像只读消费，不迁资料、不建第二 DB。
 *
 * 来源（PROVENANCE.md 为正本）：
 *   - 六件原函数 parseCsvLine / CsvLineAssembler（含支撑 countOpenQuotes）/
 *     scanCsvRows / hitOf（含 SEARCH_FIELDS）/ cmpHit / readMirrorArticles，
 *     以及同文件效力核心 EFFECT_CODES / SUPERSEDED_CODES /
 *     REPLACEMENT_UNKNOWN_REASON / resolveEffectivityFromRow /
 *     citationGateFromRow / findDocumentByKey / splitSearchTerms /
 *     shaSumsStats / mirrorFingerprint —— 全部复制自本仓产品实现
 *     `runtime/src/modules/law-library.ts`（absorb 副本基线），仅剥离 TS
 *     类型标注，逻辑/注释逐行同源；R 侧 /v1/juscite.law.library/* 接口
 *     继续兼容不受影响。
 *   - 新补 searchLaws / listFacets：过滤在计数前执行、流式扫描计真总数、
 *     按 (score, GBRQ, WJBS) 确定性全序游标取下一页 top pageSize、超 100
 *     命中可翻到最后一条、不全库入 RAM（吸收 U0041/K0059/K0060 差异）。
 *     权重数字只影响检索排序，不当法律效力高低；效力判定一律走
 *     resolveEffectivityFromRow + asOf，unknown 不显示现行。
 *   - 镜像路径只读：root 由调用方（legal/index.js）沿现 workspace 受限
 *     本机请求 GET /v1/juscite.law.library/mirror 取得，客户端不可传任意
 *     本地 root。
 *
 * @module @juscite/dsh-legal/law-reader
 */
import { createReadStream, openSync, readSync, closeSync, statSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

const MIRROR_SHA = 'SHA256SUMS'
const DOCS_CSV = 'legal_documents.csv'
const CONTENTS_CSV = 'legal_contents.csv'

/** 引号计数（"" 是转义不是闭合：把 "" 折叠掉再数）。 */
function countOpenQuotes(s) {
  return s.replace(/""/g, '').split('"').length - 1
}

/** 跨物理行的 CSV 逻辑行累积器：引号包裹的字段可含换行（lccc 的 BT/TZ 正文
 * 字段实测如此），物理行 ≠ 逻辑行。lineChunk 物理行进，logicalLine 逻辑行出；
 * 返回「引号是否仍打开」。 */
class CsvLineAssembler {
  buf = ''

  push(line) {
    this.buf = this.buf === '' ? line : this.buf + '\n' + line
    if (countOpenQuotes(this.buf) % 2 === 0) {
      const logical = this.buf
      this.buf = ''
      return { logical }
    }
    return { logical: null }
  }

  /** 流结束后若仍有未闭合缓冲（截断行），按残行放出（fail loud 由调用方定）。 */
  drain() {
    const rest = this.buf
    this.buf = ''
    return rest === '' ? null : rest
  }
}

/** 状态机 CSV 行解析（引号包裹 + "" 转义 + 引号内逗号；确定性解析）。 */
function parseCsvLine(line) {
  const out = []
  let cur = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (inQuotes) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          cur += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        cur += c
      }
    } else if (c === '"') {
      inQuotes = true
    } else if (c === ',') {
      out.push(cur)
      cur = ''
    } else {
      cur += c
    }
  }
  out.push(cur)
  return out
}

/** SHA256SUMS 流式条目计数 + 对该文件自身求 sha256（锚点指纹，流式分块）。 */
function shaSumsStats(root) {
  return new Promise((resolve, reject) => {
    let entries = 0
    const rl = createInterface({ input: createReadStream(join(root, MIRROR_SHA), { encoding: 'utf8' }), crlfDelay: Infinity })
    rl.on('line', () => {
      entries++
    })
    rl.on('close', () => {
      const h = createHash('sha256')
      const fd = openSync(join(root, MIRROR_SHA), 'r')
      const buf = Buffer.alloc(1 << 20)
      try {
        for (;;) {
          const n = readSync(fd, buf, 0, buf.length, null)
          if (n === 0) break
          h.update(n === buf.length ? buf : buf.subarray(0, n))
        }
      } finally {
        closeSync(fd)
      }
      resolve({ entries, self256: h.digest('hex') })
    })
    rl.on('error', reject)
  })
}

/** 镜像指纹（documents 字节数 + SHA256SUMS 条目数；两值都是既有快照面的构成）。 */
async function mirrorFingerprint(root) {
  const docsBytes = statSync(join(root, DOCS_CSV)).size
  const { entries } = await shaSumsStats(root)
  return `${docsBytes}:${entries}`
}

/** 流式扫描 CSV 全部逻辑行（visit 返回 false 提前终止；BOM 剥离；跨物理行）。 */
function scanCsvRows(
  root,
  file,
  visit,
) {
  return new Promise((resolve, reject) => {
    const input = createReadStream(join(root, file), { encoding: 'utf8' }) // #64：早停路径显式 destroy（引用保留）
    const rl = createInterface({ input, crlfDelay: Infinity })
    const asm = new CsvLineAssembler()
    let header = null
    let first = true
    let stopped = false
    rl.on('line', (line) => {
      if (stopped) return
      const { logical } = asm.push(first ? line.replace(/^\uFEFF/, '') : line)
      if (logical === null) return
      if (first) {
        first = false
        header = parseCsvLine(logical)
        return
      }
      if (visit(header, parseCsvLine(logical)) === false) {
        stopped = true
        rl.close()
        rl.emit('close')
        input.destroy()
      }
    })
    rl.on('close', () => {
      if (!stopped) stopped = true
      resolve()
    })
    rl.on('error', (err) => {
      input.destroy()
      reject(err)
    })
  })
}

/** 确定性分词：分隔符切分 + 去非字母数字 + 去重 + 上限 8（技术储备原型 queryTerms 的
 * 概念提升链属 FTS 形态不搬，头注具名）。 */
function splitSearchTerms(q) {
  const terms = q
    .trim()
    .split(/[\s,，。；;、/|（）()【】\[\]《》“”"']+/u)
    .map((t) => t.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter((t) => Array.from(t).length >= 2)
  return [...new Set(terms)].slice(0, 8)
}

const SEARCH_FIELDS = { title: 4, documentNumber: 3, authority: 2, id: 1 }

/** 命中比较：score 降序 → GBRQ 降序 → WJBS 升序（全确定性，无并列歧义）。 */
function cmpHit(a, b) {
  if (a.score !== b.score) return b.score - a.score
  const da = a.GBRQ ?? ''
  const db = b.GBRQ ?? ''
  if (da !== db) return db.localeCompare(da)
  return a.WJBS < b.WJBS ? -1 : a.WJBS > b.WJBS ? 1 : 0
}

function hitOf(header, cells, terms) {
  const col = (name) => {
    const i = header.indexOf(name)
    return i >= 0 ? (cells[i] ?? '').trim() : ''
  }
  const wjbs = col('WJBS')
  const bt = col('BT')
  const fwzh = col('FWZH')
  const zdjgmc = col('ZDJGMC')
  const gbrq = col('GBRQ')
  const sxrq = col('SXRQ')
  const fields = [
    { name: 'title', text: bt, weight: SEARCH_FIELDS.title },
    { name: 'documentNumber', text: fwzh, weight: SEARCH_FIELDS.documentNumber },
    { name: 'authority', text: zdjgmc, weight: SEARCH_FIELDS.authority },
    { name: 'id', text: wjbs, weight: SEARCH_FIELDS.id },
  ]
  let score = 0
  const matchedIn = []
  for (const f of fields) {
    const hits = terms.filter((t) => f.text.includes(t)).length
    if (hits > 0) {
      score += hits * f.weight
      matchedIn.push(f.name)
    }
  }
  if (score === 0) return null
  return {
    WJBS: wjbs,
    BT: bt,
    FWZH: fwzh || null,
    ZDJGMC: zdjgmc || null,
    GBRQ: gbrq || null,
    SXRQ: sxrq || null,
    score,
    matchedIn,
  }
}

/** contents CSV 单行投影（DE_01001=WJBS / DE_02001=条号 / DE_02002=正文）。 */
// LawArticleRow = { wjbs, contentCode, text }

const WJBS_PREFIX = '1.2.156.3005.6-'

/** documents CSV :id 解析：WJBS（首列主键）与标题 BT 精确等值双匹配（一次流式
 * 扫描内同时比较，先 WJBS 命中先停；两值都未命中 = undefined，不猜）。
 * WJBS 双形匹配（issue #10 同款）：调用方给前缀形或裸 31 位码都能命中——
 * 真镜像 documents.WJBS=「1.2.156.3005.6-<31位>」前缀形、contents.DE_01001/
 * search articles 命中面=裸码形，跨面组合（articles 命中 → :id 回查元数据）
 * 需要双形互认；全部是确定性字节比对，零语义赋值。 */
function findDocumentByKey(root, key) {
  return new Promise((resolve, reject) => {
    const input = createReadStream(join(root, DOCS_CSV), { encoding: 'utf8' }) // #64：早停路径显式 destroy（引用保留）
    const rl = createInterface({ input, crlfDelay: Infinity })
    const asm = new CsvLineAssembler()
    let header = null
    let first = true
    let done = false
    let found
    const keyBody = key.startsWith(WJBS_PREFIX) ? key.slice(WJBS_PREFIX.length) : key
    const keyPrefixed = key.startsWith(WJBS_PREFIX) ? key : WJBS_PREFIX + key
    rl.on('line', (line) => {
      if (done) return
      const { logical } = asm.push(first ? line.replace(/^\uFEFF/, '') : line)
      if (logical === null) return
      if (first) {
        first = false
        header = parseCsvLine(logical)
        return
      }
      if (!logical.includes(key) && !logical.includes(keyBody)) return // 粗筛：子串都不含必不精确等值
      const cells = parseCsvLine(logical)
      const wjbs = (cells[0] ?? '').trim()
      const btCol = header.indexOf('BT')
      const bt = btCol >= 0 ? (cells[btCol] ?? '').trim() : ''
      if (wjbs === key || wjbs === keyBody || wjbs === keyPrefixed || (bt !== '' && bt === key)) {
        const row = {}
        for (let i = 0; i < header.length; i++) row[header[i]] = cells[i] ?? ''
        found = row
        done = true
        rl.close()
        rl.emit('close')
        input.destroy()
      }
    })
    rl.on('close', () => {
      if (!done) done = true
      resolve(found)
    })
    rl.on('error', (err) => {
      input.destroy()
      reject(err)
    })
  })
}

/** 条文全文读取：contents CSV 流式按 WJBS 过滤（可选条号集合二次过滤）。
 * codes 在场时单遍全扫以给出 missing（找不到即缺，如实报告不编造——engine
 * laws 包 corpus_articles 同款纪律）；缺省时按行序限量出面。
 * WJBS 双形匹配（issue #10：真实镜像 contents.DE_01001=裸 31 位码，而 documents
 * .WJBS=「1.2.156.3005.6-<31位>」前缀形——单形比对在真镜像上恒不命中，probe-c3-
 * law-library 随包子集段实证后修复；合成夹具自洽前缀形仍兼容）。 */
function readMirrorArticles(
  root,
  wjbs,
  options = {},
) {
  const codes = (options.codes ?? []).filter((c) => c.trim())
  const codeSet = new Set(codes)
  const limit = Math.min(Math.max(Math.floor(options.limit ?? 10), 1), 50)
  const wjbsBody = wjbs.startsWith(WJBS_PREFIX) ? wjbs.slice(WJBS_PREFIX.length) : ''
  return new Promise((resolve, reject) => {
    const rows = []
    const found = new Set()
    let total = 0
    scanCsvRows(root, CONTENTS_CSV, (header, cells) => {
      const wjbsCol = header.indexOf('DE_01001')
      const codeCol = header.indexOf('DE_02001')
      const textCol = header.indexOf('DE_02002')
      if (wjbsCol < 0 || textCol < 0) return false // 表头无主键列 = 镜像形态缺失，空面
      const cell = (cells[wjbsCol] ?? '').trim()
      if (cell !== wjbs && cell !== wjbsBody) return
      const contentCode = codeCol >= 0 ? (cells[codeCol] ?? '').trim() : ''
      const text = (cells[textCol] ?? '').trim()
      if (!text) return
      if (codeSet.size > 0 && !codeSet.has(contentCode)) return
      total += 1
      found.add(contentCode)
      if (rows.length < limit) rows.push({ wjbs, contentCode, text })
      // 继续扫描（visit 返回 false 才停）：total/missing 必须全量口径，批量
      // 条号要逐行对齐 codeSet——提前停会漏报 found/total（首跑实证）。
    })
      .then(() => {
        resolve({
          articles: rows,
          missing: codes.filter((c) => !found.has(c)),
          total,
          capped: total > rows.length,
        })
      })
      .catch(reject)
  })
}

// ---------------------------------------------------------------------------
// 批5-01 · 效力判定核心（statute_validity.py + lccc_consumer 冻结面逻辑转写；
// 数据源=documents CSV 行投影，纯函数导出供探针直测）
// ---------------------------------------------------------------------------

/** SXX/DE_01018 效力状态码闭集（lccc_consumer.py:47-53 冻结面 EFFECT_CODES
 * 常量照抄：5 值 01-05；GB/T 数据元语义以冻结面为准，不自行赋义）。 */
const EFFECT_CODES = {
  '01': '有效',
  '02': '尚未施行',
  '03': '已修改',
  '04': '已废止',
  '05': '已失效',
}
/** 已被替代/不再现行的状态码（lccc_consumer.py:55 冻结面照抄：时点窗口无
 * SHXRQ 时不可定窗口）。 */
const SUPERSEDED_CODES = new Set(['03', '04', '05'])
/** 替代链具名缺省（legal_relations 现为空表；E22 冻结面 v1.0 原样）。 */
const REPLACEMENT_UNKNOWN_REASON =
  'legal_relations 空表（lccc 唯一镜像现形态：替代链数据缺，恒 unknown 不编造）'

const WJBS_BODY_RE = /^\d{31}$/
const DATE8_RE = /^\d{8}$/

/** documents 行 → 效力核对（lccc_consumer.resolve_effectivity :260-391 判定
 * 骨架逐条转写；as_of=null 时窗口恒 unknown，SXX=01 仅基线状态不签任意时点现行）。 */
function resolveEffectivityFromRow(doc, asOf) {
  const wjbs = (doc.WJBS ?? '').trim()
  const result = {
    identifier: wjbs,
    found: true, // 调用方已经 findDocumentByKey 命中本行才进入本函数
    title: doc.BT ?? null,
    status_code: null,
    status_label: 'unknown',
    in_force_window: 'unknown',
    signs_current: false,
    replacement: 'unknown',
    replacement_reason: REPLACEMENT_UNKNOWN_REASON,
    text_permission: 'unknown',
    checks: [],
    reasons: [],
    timepoint_positioned: asOf !== null,
    note: '主仓形态=lccc 唯一镜像本地段：F64 付费/web 降级链与 text_permission 渠道分类具名不搬；效力判定骨架=lccc_consumer 冻结面 resolve_effectivity 转写',
  }
  const checks = result.checks
  const reasons = result.reasons
  const check = (name, ok, detail = '') => {
    checks.push({ name, result: ok ? 'pass' : 'fail', detail })
    return ok
  }

  const body = wjbs.startsWith(WJBS_PREFIX) ? wjbs.slice(WJBS_PREFIX.length) : ''
  if (!check('identifier_format', WJBS_BODY_RE.test(body), wjbs)) {
    reasons.push('INVALID_WJBS_FORMAT')
    return result
  }
  const gbrq = (doc.GBRQ ?? '').trim()
  const sxx = (doc.SXX ?? '').trim()
  const de01018 = (doc.DE_01018 ?? '').trim()
  const sxrq = (doc.SXRQ ?? '').trim()
  const shxrq = (doc.SHXRQ ?? '').trim()

  const hasCode = !!body
  check('has_gb_file_code', hasCode, hasCode ? body : 'DE_01001 empty')
  const codeOk = hasCode && body === (doc.DE_01001 ?? '').trim()
  if (hasCode) check('wjbs_body_matches_de01001', codeOk)
  if (hasCode && codeOk) check('code_promulgation_date_matches_gbrq', body.slice(14, 22) === gbrq, `${body.slice(14, 22)} vs ${gbrq}`)
  const statusAgree = sxx === de01018 && sxx in EFFECT_CODES
  check('sxx_matches_de01018', sxx === de01018, `${sxx} vs ${de01018}`)
  check('sxx_in_effect_codes', sxx in EFFECT_CODES, sxx)
  const datesOk = [gbrq, sxrq, shxrq].every((v) => !v || DATE8_RE.test(v))
  check('date_fields_wellformed', datesOk, `GBRQ=${gbrq} SXRQ=${sxrq} SHXRQ=${shxrq}`)

  const structural = hasCode && codeOk && body.slice(14, 22) === gbrq && statusAgree && datesOk
  // 状态标签仅在 SXX/DE_01018 一致时采信；冲突时标签也不可信
  if (statusAgree) {
    result.status_code = sxx
    result.status_label = EFFECT_CODES[sxx]
  }

  if (!structural) {
    if (!hasCode) reasons.push('NO_GB_FILE_CODE_SCOPE_GAP')
    else if (!codeOk) reasons.push('WJBS_BODY_MISMATCH')
    else if (body.slice(14, 22) !== gbrq) reasons.push('CODE_DATE_VS_GBRQ_CONFLICT')
    else if (!statusAgree) reasons.push('SXX_VS_DE01018_CONFLICT')
    else reasons.push('DATE_FIELD_MALFORMED')
    return result // status_label 仍返回，但窗口/现行一律 unknown
  }

  if (asOf !== null) {
    if (!DATE8_RE.test(asOf)) {
      reasons.push('AS_OF_MALFORMED')
      return result
    }
    if (!sxrq) {
      reasons.push('NO_EFFECTIVE_DATE_WINDOW_UNKNOWN')
      return result
    }
    let window = sxrq <= asOf ? 'yes' : 'no'
    if (window === 'yes') {
      if (shxrq && asOf >= shxrq) {
        window = 'no'
      } else if (sxx === '02') {
        // 尚未施行但按自身日期已到施行日：数据滞后冲突→unknown
        reasons.push('STATUS_WINDOW_CONFLICT_NOT_YET_IN_FORCE')
        result.in_force_window = 'unknown'
        return result
      } else if (SUPERSEDED_CODES.has(sxx) && !shxrq) {
        // 已修改/废止/失效但行内无失效日期：被替代时点不可定
        reasons.push('SUPERSEDED_WITHOUT_EXPIRY_DATE_WINDOW_UNKNOWN')
        result.in_force_window = 'unknown'
        return result
      }
    }
    result.in_force_window = window
    result.signs_current = sxx === '01' && window === 'yes'
    if (sxx === '01' && window === 'no') reasons.push('BEFORE_EFFECTIVE_DATE_AT_AS_OF')
  } else {
    // 未问时点：SXX=01 只说明基线状态，不单独签「现行于任意时点」
    result.signs_current = sxx === '01'
  }
  return result
}

/** F69 引证闸（statute_validity.py citation_gate :198-278 决策树逐条转写）：
 * ALLOWED 仅当定位成功+结构核对全过+状态=有效+as_of 窗口内；BLOCKED 已废止/
 * 已修改/已失效（恒不许引）或窗口明确未到；UNKNOWN 缺 as_of/缺编码/冲突/
 * 窗口不可定——fail-closed 不签现行。 */
function citationGateFromRow(doc, asOf) {
  const gate = (basis, decision, code, reasons) => ({
    identifier: basis.identifier,
    decision,
    code,
    status_label: basis.status_label,
    in_force_window: basis.in_force_window,
    signs_current: basis.signs_current === true && decision === 'ALLOWED',
    replacement: basis.replacement,
    replacement_reason: basis.replacement_reason,
    reasons,
  })
  if (asOf === null) {
    // 缺适用时点：不签现行（fail-closed）。仍回读基线定位供上下文。
    const basis = resolveEffectivityFromRow(doc, null)
    return gate(basis, 'UNKNOWN', 'AS_OF_REQUIRED_FAIL_CLOSED', ['缺适用时点（as_of）：时点定位不可做，不签现行'])
  }
  const basis = resolveEffectivityFromRow(doc, asOf)
  const reasons = [...basis.reasons]
  const status = basis.status_label
  const window = basis.in_force_window
  const structuralOk = basis.checks.every((c) => c.result === 'pass')

  if (!basis.found) {
    return gate(basis, 'UNKNOWN', `NOT_FOUND_UNKNOWN:${reasons[0] ?? 'LOCAL_FACE_NOT_FOUND'}`, reasons)
  }
  if (!structuralOk) {
    // 缺编码/码体冲突/日期字段畸形等结构缺口 → unknown 不签现行
    return gate(basis, 'UNKNOWN', `FACE_STRUCTURAL_GAP_FAIL_CLOSED:${reasons[0] ?? 'STRUCTURAL'}`, reasons)
  }
  if (reasons.includes('AS_OF_MALFORMED')) {
    return gate(basis, 'UNKNOWN', 'AS_OF_MALFORMED_FAIL_CLOSED', reasons)
  }
  if (status === '已废止') {
    return gate(basis, 'BLOCKED', 'ABOLISHED_NOT_CITABLE', [...reasons, '被废除检索到也不许引（F69 引证闸原样）'])
  }
  if (status === '已修改' || status === '已失效') {
    return gate(basis, 'BLOCKED', 'SUPERSEDED_NOT_CITABLE', [...reasons, '已被替代版本提示=unknown；被替代检索到也不许引'])
  }
  if (status === 'unknown') {
    return gate(basis, 'UNKNOWN', 'STATUS_UNKNOWN_FAIL_CLOSED', reasons)
  }
  if (status === '尚未施行') {
    if (window === 'unknown') {
      return gate(basis, 'UNKNOWN', 'STATUS_WINDOW_CONFLICT_FAIL_CLOSED', reasons)
    }
    return gate(basis, 'BLOCKED', 'NOT_YET_IN_FORCE_AT_AS_OF', reasons)
  }
  // status == '有效'（SXX=01 且 SXX==DE_01018 一致）
  if (window === 'unknown') {
    return gate(basis, 'UNKNOWN', 'WINDOW_UNKNOWN_FAIL_CLOSED', reasons)
  }
  if (window === 'no') {
    const extra = reasons.includes('BEFORE_EFFECTIVE_DATE_AT_AS_OF') ? [] : ['BEFORE_EFFECTIVE_DATE_AT_AS_OF']
    return gate(basis, 'BLOCKED', 'NOT_YET_IN_FORCE_AT_AS_OF', [...reasons, ...extra])
  }
  // window == yes 且状态有效 → 时点现行可引
  return gate(basis, 'ALLOWED', 'CURRENT_IN_FORCE_CITABLE', reasons)
}

// ---------------------------------------------------------------------------
// P05-W61 新补层：searchLaws / listFacets（吸收 U0041/K0059/K0060 差异）
// ---------------------------------------------------------------------------

/** SXX 行值 → 可筛组键：闭集码原样，空/非闭集码归 'unknown'（无已核字典
 * 不赋义；unknown 独立组不显示现行）。 */
function effectivityKeyOf(row) {
  const v = (row.SXX ?? '').trim()
  return Object.hasOwn(EFFECT_CODES, v) ? v : 'unknown'
}

/** 效力筛选归一：缺省/未给 = 默认只查明确现行（'01'，unknown 不冒现行）；
 * 'all' = 用户明示选全部；'unknown' = 只查未标注组；闭集码（可数组）= 对应组。 */
function normalizeSxxFilter(value) {
  if (value === undefined || value === null || value === '' || value === 'current') return { unknown: false, codes: ['01'] }
  if (value === 'all' || (Array.isArray(value) && value.length === 0)) return { unknown: false, codes: null }
  const wanted = Array.isArray(value) ? value : [value]
  const unknown = wanted.includes('unknown')
  const codes = []
  for (const v of wanted) {
    if (v === 'unknown') continue
    if (!Object.hasOwn(EFFECT_CODES, String(v))) {
      throw Object.assign(new Error(`效力筛选只接受 01-05、'unknown' 或 'all'，收到：${v}`), { code: 'validation_error', status: 400 })
    }
    codes.push(String(v))
  }
  if (unknown && codes.length === 0) return { unknown: true, codes: null }
  return { unknown, codes: codes.length ? codes : null }
}

/** 同一过滤表达式（searchLaws 与 listFacets 共用；facets 统计口径=同表达式后计数）。 */
function rowPassesFilters(row, filter, authority, year, fieldCode) {
  if (filter.codes !== null || filter.unknown) {
    const key = effectivityKeyOf(row)
    if (filter.codes !== null && !filter.codes.includes(key)) return false
    if (filter.unknown && key !== 'unknown') return false
  }
  if (authority && !(row.ZDJGMC ?? '').trim().toLocaleLowerCase().includes(authority)) return false
  if (year && !(row.GBRQ ?? '').trim().startsWith(year)) return false
  if (fieldCode && (row.FLFGDZWJFLDM ?? '').trim() !== fieldCode) return false
  return true
}

/** 排序键 (score, GBRQ, WJBS) 与 cmpHit 同一全序：key 是否严格排在 start 之后。 */
function hitKeyAfter(key, start) {
  if (key[0] !== start[0]) return key[0] < start[0] // score 降序
  if (key[1] !== start[1]) return key[1] < start[1] // GBRQ 降序
  return key[2] > start[2] // WJBS 升序
}

const encodeCursor = (fingerprint, key) => Buffer.from(JSON.stringify({ f: fingerprint, k: key })).toString('base64url')

/**
 * 法规元数据检索（流式、过滤后计数、游标分页）。
 * - 过滤在计数前执行：matched/total = 过滤后真实命中数（超 100 也照实）。
 * - 流式扫描不全库入 RAM：页缓冲恒 ≤ pageSize（top 有界保留，searchMirrorDocuments 同款）。
 * - 游标 = 镜像指纹 + 上一页末行排序键 (score, GBRQ, WJBS)；镜像变化即 409
 *   明确过期重查，不混用两版本。
 * - filters：{ sxx?, authority?, year?, fieldCode? }；sxx 缺省=只查明确现行。
 * - 权重只影响排序（sortNote 具名），不当法律效力高低。
 */
export async function searchLaws(root, { query, filters = {}, pageSize = 20, cursor = null } = {}) {
  const terms = splitSearchTerms(String(query ?? ''))
  if (terms.length === 0) {
    throw Object.assign(new Error('检索需要可用的关键词（字母/数字串长度 ≥ 2）'), { code: 'validation_error', status: 400 })
  }
  const size = Math.min(Math.max(Math.floor(Number(pageSize) || 20), 1), 100)
  const fingerprint = await mirrorFingerprint(root)
  let startKey = null
  if (cursor !== null && cursor !== undefined && cursor !== '') {
    let decoded
    try {
      decoded = JSON.parse(Buffer.from(String(cursor), 'base64url').toString('utf8'))
    } catch {
      throw Object.assign(new Error('检索游标不可解析，请重新发起检索'), { code: 'validation_error', status: 400 })
    }
    if (decoded?.f !== fingerprint || !Array.isArray(decoded?.k) || decoded.k.length !== 3) {
      throw Object.assign(new Error('法规镜像已更新，检索游标已过期，请重新发起检索'), { code: 'law_mirror_cursor_stale', status: 409 })
    }
    startKey = decoded.k
  }
  const filter = normalizeSxxFilter(filters.sxx)
  const authority = String(filters.authority ?? '').trim().toLocaleLowerCase()
  const year = String(filters.year ?? '').trim()
  const fieldCode = String(filters.fieldCode ?? '').trim()
  let matched = 0
  let skipped = 0
  const top = []
  await scanCsvRows(root, DOCS_CSV, (header, cells) => {
    if (cells.length < header.length) {
      skipped++ // 损坏行（列缺失）：跳过并计数，不让整次检索失败
      return
    }
    const row = rowOf(header, cells)
    if (!rowPassesFilters(row, filter, authority, year, fieldCode)) return
    const hit = hitOf(header, cells, terms)
    if (!hit) return
    matched++
    hit.status = effectivityKeyOf(row) // 结果卡效力徽标（闭集码/unknown；不赋义）
    const key = [hit.score, hit.GBRQ ?? '', hit.WJBS]
    if (startKey && !hitKeyAfter(key, startKey)) return // 游标之前/同键的行不再出面（无重）
    if (top.length < size) {
      top.push(hit)
      top.sort(cmpHit)
    } else if (cmpHit(hit, top[top.length - 1]) < 0) {
      top[top.length - 1] = hit
      top.sort(cmpHit)
    }
  })
  const last = top[top.length - 1]
  return {
    q: String(query ?? ''),
    fingerprint,
    matched,
    total: matched,
    pageSize: size,
    items: top,
    nextCursor: top.length === size && last ? encodeCursor(fingerprint, [last.score, last.GBRQ ?? '', last.WJBS]) : null,
    skipped,
    sortNote: 'score 降序 → GBRQ 降序 → WJBS 升序（确定性全序；score 只是检索排序权重，不代表法律效力高低）',
    filterNote: filterNoteOf(filter, authority, year, fieldCode),
  }
}

const rowOf = (header, cells) => {
  const row = {}
  for (let i = 0; i < header.length; i++) row[header[i]] = cells[i] ?? ''
  return row
}

const FACET_AUTHORITY_TOP = 20

function bucketSortDescThenKey(map) {
  return [...map.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}

const filterNoteOf = (filter, authority, year, fieldCode) => {
  const parts = []
  if (filter.codes !== null) parts.push(`效力状态=${filter.codes.map((c) => EFFECT_CODES[c]).join('/')}${filter.unknown ? '/未标注' : ''}`)
  else if (filter.unknown) parts.push('效力状态=未标注（不冒现行）')
  if (authority) parts.push(`制定机关含"${authority}"`)
  if (year) parts.push(`公布年份=${year}`)
  if (fieldCode) parts.push(`文件类型原码=${fieldCode}（未核）`)
  return parts.length ? `计数口径=同过滤表达式之后：${parts.join('；')}` : '计数口径=全库（无筛选）'
}

/**
 * 分面聚合（原 scanMirrorFacets 全库口径的过滤泛化；facets 统计口径与
 * searchLaws 同一过滤表达式后计数）。
 * - filters 空 = 全库口径（scope:'all'）；任一筛选在场 = 筛选联动口径（scope:'filtered'）。
 * - effectivity = 闭集码 01-05 + 'unknown' 各组计数（unknown 独立可筛、不冒现行）。
 * - byFieldCode 保留原码直方图（FLFGDZWJFLDM/SXX 仅计数不赋义——GB/T 数据元
 *   语义不猜测；无已核字典显示原码/未核）。
 */
export async function listFacets(root, { filters = {} } = {}) {
  // facets 与 search 的缺省语义不同：facets 未给 sxx = 全库口径（scope:'all'，
  // 口径明示在响应里）；search 未给 sxx = 默认只查明确现行（normalizeSxxFilter）。
  const filter = filters.sxx === undefined || filters.sxx === '' ? { unknown: false, codes: null } : normalizeSxxFilter(filters.sxx)
  const authority = String(filters.authority ?? '').trim()
  const year = String(filters.year ?? '').trim()
  const fieldCode = String(filters.fieldCode ?? '').trim()
  const scoped = filter.codes !== null || filter.unknown || authority !== '' || year !== '' || fieldCode !== ''
  const fingerprint = await mirrorFingerprint(root)
  const documents = { n: 0 }
  const byAuthority = new Map()
  const byYear = new Map()
  const byCode = new Map()
  const effectivity = { unknown: 0 }
  let skipped = 0
  const authLower = authority.toLocaleLowerCase()
  await scanCsvRows(root, DOCS_CSV, (header, cells) => {
    if (cells.length < header.length) {
      skipped++ // 损坏行（列缺失）：跳过并计数
      return
    }
    const row = rowOf(header, cells)
    if (!rowPassesFilters(row, filter, authLower, year, fieldCode)) return
    documents.n++
    const authorityValue = (row.ZDJGMC ?? '').trim()
    if (authorityValue) byAuthority.set(authorityValue, (byAuthority.get(authorityValue) ?? 0) + 1)
    const gbrq = (row.GBRQ ?? '').trim()
    if (/^\d{4}/.test(gbrq)) byYear.set(gbrq.slice(0, 4), (byYear.get(gbrq.slice(0, 4)) ?? 0) + 1)
    for (const field of ['FLFGDZWJFLDM', 'SXX']) {
      const v = (row[field] ?? '').trim()
      if (!v) continue
      const m = byCode.get(field) ?? new Map()
      m.set(v, (m.get(v) ?? 0) + 1)
      byCode.set(field, m)
    }
    const key = effectivityKeyOf(row)
    effectivity[key] = (effectivity[key] ?? 0) + 1
  })
  return {
    scope: scoped ? 'filtered' : 'all',
    scopeNote: filterNoteOf(filter, authority, year, fieldCode),
    fingerprint,
    documents: documents.n,
    byAuthority: bucketSortDescThenKey(byAuthority).slice(0, FACET_AUTHORITY_TOP),
    byYear: [...byYear.entries()]
      .map(([key, count]) => ({ key, count }))
      .sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0)),
    byFieldCode: [...byCode.entries()].map(([field, m]) => ({ field, counts: bucketSortDescThenKey(m) })),
    effectivity,
    skipped,
  }
}

/**
 * 详情页全量条文读取（P05-W61 新补；吸收 U0041/K0060「完整条文」差异）：
 * 单遍流式收集该法规全部条文行，不再受 readMirrorArticles 的 limit≤50 面
 * （那是批量条号核对面的原语义，保持原样不动）——单法超 50 条文可一次读全。
 * 返回 { articles, total, capped }；articles 为条号+正文，行序=镜像行序。
 */
export function readLawDetailArticles(root, wjbs, { limit = 500 } = {}) {
  const cap = Math.min(Math.max(Math.floor(Number(limit) || 500), 1), 2000)
  const wjbsBody = wjbs.startsWith(WJBS_PREFIX) ? wjbs.slice(WJBS_PREFIX.length) : ''
  return new Promise((resolve, reject) => {
    const rows = []
    let total = 0
    scanCsvRows(root, CONTENTS_CSV, (header, cells) => {
      const wjbsCol = header.indexOf('DE_01001')
      const codeCol = header.indexOf('DE_02001')
      const textCol = header.indexOf('DE_02002')
      if (wjbsCol < 0 || textCol < 0) return false // 表头无主键列 = 镜像形态缺失，空面
      const cell = (cells[wjbsCol] ?? '').trim()
      if (cell !== wjbs && cell !== wjbsBody) return
      const text = (cells[textCol] ?? '').trim()
      if (!text) return
      total += 1
      if (rows.length < cap) rows.push({ contentCode: codeCol >= 0 ? (cells[codeCol] ?? '').trim() : '', text })
    })
      .then(() => resolve({ articles: rows, total, capped: total > rows.length }))
      .catch(reject)
  })
}

export { parseCsvLine, CsvLineAssembler, scanCsvRows, hitOf, cmpHit, splitSearchTerms, findDocumentByKey, readMirrorArticles, resolveEffectivityFromRow, citationGateFromRow, EFFECT_CODES, mirrorFingerprint, WJBS_PREFIX }
