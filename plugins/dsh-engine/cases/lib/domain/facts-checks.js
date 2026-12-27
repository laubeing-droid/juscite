/**
 * A1155 checkCasefile 六组判据 + A0794 checkFacts 词表机械检查（纯函数 + 随包词表缓存）。
 */
import { existsSync, readFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const PUNCT = new Set('，。、；：？！（）《》〈〉【】…—·,.;:?!()<>[]-– \t\n\u3000\u201c\u201d\u2018\u2019"\''.split(''))
const stripP = (s) => [...String(s ?? '')].filter((c) => !PUNCT.has(c)).join('')
const DATE_SHAPES = {
  exact: /^\d{4}-\d{2}-\d{2}$/,
  month: /^\d{4}-\d{2}$/,
  year: /^\d{4}$/,
  range: /^\d{4}-\d{2}-\d{2}\/\d{4}-\d{2}-\d{2}$/,
}

/** B3：主要内容去标点后必须是源文本去标点后的子序列。 */
export function isSubsequence(needle, hay) {
  const it = [...hay][Symbol.iterator]()
  for (const c of needle) {
    let found = false
    for (const ch of it) {
      if (ch === c) {
        found = true
        break
      }
    }
    if (!found) return false
  }
  return true
}

let verbBanCache
function verbBanLists() {
  if (verbBanCache) return verbBanCache
  const lists = { verbs: [], ban: [] }
  const roots = []
  const injected = process.env.JUSCITE_SKILL_ROOTS
  if (injected) for (const part of injected.split(delimiter)) { const v = part.trim(); if (v) roots.push(v) }
  roots.push(process.env.JUSCITE_USER_SKILL_ROOT || '')
  // 开发树随包资产（lib/domain/ → lib/ → cases/ → dsh-engine/ → plugins/ → 仓根 packaging/assets-src）。
  const packaged = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..', 'packaging', 'assets-src', 'skills')
  if (existsSync(packaged)) roots.push(packaged)
  for (const root of roots.filter(Boolean)) {
    const verbs = join(root, 'viz-chronicle-master', 'references', 'verbs.json')
    const ban = join(root, 'viz-chronicle-master', 'references', 'ban.json')
    if (existsSync(verbs) && existsSync(ban)) {
      try {
        lists.verbs = JSON.parse(readFileSync(verbs, 'utf8')).verbs ?? []
        lists.ban = JSON.parse(readFileSync(ban, 'utf8')).words ?? []
      } catch { /* 坏词表按空表计，判据 C 具名拒绝 */ }
      break
    }
  }
  verbBanCache = lists
  return lists
}

/** D 日历：stdlib 规则（非 regex）——真实日历校验（含闰年/大小月）。 */
export function isValidCalendarDay(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ''))
  if (!match) return false
  const [, y, m, d] = match.map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

function checkGroupA(facts, mids, pids, fids, bad) {
  const seen = new Set()
  const evidenceMids = new Map()
  for (const f of facts) {
    if (seen.has(f.fid)) bad('A', f.fid, `事实编号重复：${f.fid}`)
    seen.add(f.fid)
    if (!/^F\d+$/.test(String(f.fid ?? ''))) bad('A', f.fid, `FID 形状不符（^F\\d+$，高水号>999 允许）：${f.fid}`)
    if (!f.locator) bad('A', f.fid, '缺少页码或段落定位')
    if (f.mid !== undefined && !mids.has(f.mid)) bad('A', f.fid, `材料编号不存在：${f.mid}`)
    if (!(f.parties ?? []).every((p) => pids.has(p))) bad('A', f.fid, '引用了主体表外的主体')
    if (!(f.relations ?? []).every((r) => fids.includes(r))) bad('A', f.fid, '关联指向不存在的事实')
    if (f.evidence_no) {
      const set = evidenceMids.get(f.evidence_no) ?? new Set()
      set.add(f.mid)
      evidenceMids.set(f.evidence_no, set)
    }
  }
  for (const [no, ms] of evidenceMids) if (ms.size > 1) bad('A', no, `同一证据编号跨了多本材料：${[...ms].sort().join('、')}`)
}

function checkGroupB(facts, mids, sourceTexts, bad) {
  for (const f of facts) {
    const content = f.content ?? ''
    if (!content) bad('B', f.fid, '主要内容为空')
    if (f.mid !== undefined && mids.has(f.mid)) {
      const source = sourceTexts?.[f.mid]
      if (typeof source !== 'string') bad('B', f.fid, `材料 ${f.mid} 未提供源文本，无法核验主要内容（不冒充已核）`)
      else if (!isSubsequence(stripP(content), stripP(source))) bad('B', f.fid, '主要内容不是源文本的子序列（疑似改写或概括）')
    }
  }
}

function checkGroupC(facts, verbs, ban, bad) {
  const verbsByLen = [...verbs].sort((a, b) => b.length - a.length)
  if (!verbs.length) for (const f of facts) bad('C', f.fid, '动词封闭表不可用（references/verbs.json 未找到），拒绝出表（fail-closed）')
  for (const f of facts) {
    const title = f.item ?? ''
    if (verbsByLen.length && !verbsByLen.some((v) => title.startsWith(v))) bad('C', f.fid, `动词不在封闭表内：${title}（补 verbs.json，不得自行造词）`)
    if ([...title].length > 15) bad('C', f.fid, `标题 ${[...title].length} 字，超过 15 字：${title}`)
    const hit = ban.filter((w) => title.includes(w))
    if (hit.length) bad('C', f.fid, `标题含定性词 ${JSON.stringify(hit)}：${title}`)
    if ((title.match(/《/g) ?? []).length !== (title.match(/》/g) ?? []).length) bad('C', f.fid, `书名号不配对：${title}`)
  }
}

function checkGroupD(facts, bad) {
  for (const f of facts) {
    const dc = f.date_certainty
    if (!DATE_SHAPES[dc]) { bad('D', f.fid, `日期精度缺失或非四档之一：${dc}`); continue }
    const d = f.date ?? ''
    if (!DATE_SHAPES[dc].test(d)) bad('D', f.fid, `日期写法与精度不符：${dc} 档应形如 ${DATE_SHAPES[dc]}，实为 ${JSON.stringify(d)}`)
    else if (dc === 'exact' && !isValidCalendarDay(d)) bad('D', f.fid, `非真实日历日（含非法闰日）：${d}`)
    else if (dc === 'range') {
      const [a, b] = d.split('/')
      if (!isValidCalendarDay(a) || !isValidCalendarDay(b)) bad('D', f.fid, `区间端点非真实日历日：${d}`)
      else if (a > b) bad('D', f.fid, `区间起点晚于终点：${d}`)
    }
  }
}

function checkGroupE(facts, casefile, bad) {
  const uncertain = new Set((casefile?.uncertainties ?? []).map((u) => u.fid))
  for (const f of facts) {
    if (f.iid !== null && f.iid !== undefined && f.iid !== '') bad('E', f.fid, '争点归属须留空，由律师在母表内填写')
    for (const k of ['bold', 'emphasis', 'favourable', 'stance']) {
      if (f[k] !== undefined && f[k] !== null && f[k] !== '' && f[k] !== false) bad('E', f.fid, `模型不得填写判断字段：${k}`)
    }
    if (f.new_evidence !== undefined && typeof f.new_evidence !== 'boolean') bad('E', f.fid, `new_evidence 必须是布尔值，实为 ${JSON.stringify(f.new_evidence)}`)
    // 证据状态=登记状态照录：只在缺登记状态或带非法值时拦，不据编号机械推「有书证」。
    if (!['有书证', '仅当事人陈述'].includes(f.evidence_status)) bad('E', f.fid, `证据登记状态缺失或非法（只登记不推种类）：${JSON.stringify(f.evidence_status)}`)
    if (f.evidence_status === '仅当事人陈述' && !uncertain.has(f.fid)) bad('E', f.fid, '仅当事人陈述的事实未列入不确定清单')
  }
}

function checkGroupI(facts, materials, casefile, bad) {
  for (const f of facts) {
    const medium = f.medium
    const material = materials.find((m) => m.mid === f.mid)
    if (medium !== undefined && medium !== null && !['text', 'image'].includes(medium)) bad('I', f.fid, `medium 非法：${medium}`)
    if (material && medium && ['image', 'transcript'].includes(material.medium) && medium !== 'image')
      bad('I', f.fid, `材料 ${material.mid} 是读图来源，事实的 medium 应为 image，实为 ${medium}`)
  }
  const rec = casefile?.reconcile
  const declaredPages = materials.reduce((sum, m) => sum + (Number.isInteger(m.pages) ? m.pages : 0), 0)
  if (!rec || typeof rec !== 'object') return bad('I', '', '完备性对账（reconcile）缺失，无法核对页账')
  if (!Number.isInteger(rec.pages_declared)) bad('I', '', `pages_declared 缺失或非整数：${JSON.stringify(rec.pages_declared)}`)
  else if (rec.pages_declared !== declaredPages) bad('I', '', `pages_declared(${rec.pages_declared}) 与实际选材页合计(${declaredPages})不一致`)
  if (!Number.isInteger(rec.pages_read) || !Number.isInteger(rec.unreadable))
    bad('I', '', `pages_read/unreadable 缺失或非整数：${JSON.stringify([rec.pages_read, rec.unreadable])}`)
  else if (rec.pages_read + rec.unreadable !== rec.pages_declared)
    bad('I', '', `页账不平：read(${rec.pages_read}) + unreadable(${rec.unreadable}) ≠ declared(${rec.pages_declared})`)
  if (rec.unreadable === 0 && rec.pages_read !== rec.pages_declared)
    bad('I', '', 'unreadable 自填 0 但页账缺失（read<declared），具名拒绝：不冒全案已读')
  if (!rec.external_anchor || !String(rec.external_anchor).trim()) bad('I', '', '外部锚缺失：完备性对账必须有案外把手')
}

/** 六组判据（A1155）：任一不成立 → {ok:false,violations}，拒绝出表。
 * violations: {group, fid, message}。缺材料可留待核草稿（violation 标 todo）。 */
export function checkCasefile(casefile, sourceTexts) {
  const R = []
  const bad = (group, fid, message, todo = false) => R.push({ group, fid, message, ...(todo ? { todo } : {}) })
  const facts = Array.isArray(casefile?.facts) ? casefile.facts : []
  const materials = Array.isArray(casefile?.materials) ? casefile.materials : []
  const parties = Array.isArray(casefile?.parties) ? casefile.parties : []
  const mids = new Set(materials.map((m) => m.mid))
  const pids = new Set(parties.map((p) => p.pid))
  const fids = facts.map((f) => f.fid)
  const { verbs, ban } = verbBanLists()
  checkGroupA(facts, mids, pids, fids, bad)
  checkGroupB(facts, mids, sourceTexts, bad)
  checkGroupC(facts, verbs, ban, bad)
  checkGroupD(facts, bad)
  checkGroupE(facts, casefile, bad)
  checkGroupI(facts, materials, casefile, bad)
  return { ok: R.length === 0, violations: R }
}

function checkFactTitleViolations(fact, verbs, ban, violations) {
  const fid = String(fact.fid ?? '')
  const title = String(fact.item ?? fact.title ?? '')
  const sentence = String(fact.text ?? fact.content ?? fact.quote ?? '')
  if (!verbs.length) {
    violations.push({
      group: 'C', code: 'verbs_unavailable', fid, title, sentence,
      message: `动词封闭表不可用（references/verbs.json 未找到），fail-closed 拒绝：「${title}」（原句：${sentence.slice(0, 80)}）`,
    })
    return
  }
  if (!verbs.some((v) => title.startsWith(v))) {
    violations.push({
      group: 'C', code: 'verb_not_closed', fid, title, sentence, allowedVerbs: verbs,
      message: `事项标题动词不在封闭表内：「${title}」（原句：${sentence.slice(0, 80)}）。`
        + `词表项示例：${verbs.slice(0, 8).join('、')}…；请律师选用表内动词，或经本案显式增词后复跑（模型不得自添）`,
    })
  }
  if ([...title].length > 15) {
    violations.push({
      group: 'C', code: 'title_too_long', fid, title, sentence,
      message: `事项标题 ${[...title].length} 字，超过 15 字：「${title}」（原句：${sentence.slice(0, 80)}）；请缩至 15 字内`,
    })
  }
  // 定性词只施加于模型撰写标题；书名号内的合同/文书名保留合法词，引文/正文一律不施加。
  const hit = ban.filter((w) => title.replace(/《[^》]*》/g, '').includes(w))
  if (hit.length) {
    violations.push({
      group: 'C', code: 'qualifier_in_title', fid, title, sentence, words: hit, table: ban,
      message: `事项标题含定性词 ${JSON.stringify(hit)}：「${title}」（原句：${sentence.slice(0, 80)}）；`
        + `词表项 ${hit.join('、')} 仅作写作约束，命中/未命中不证明事件类型或证据真伪，仍待律师核实`,
    })
  }
}

/** A0794：facts 文本另跑 check_facts（verbs/ban 表）。 */
export function checkFacts(factsInput, options = {}) {
  const facts = (Array.isArray(factsInput) ? factsInput : factsInput?.facts ?? []).filter((f) => f && !f.deleted)
  const lists = verbBanLists()
  const extraVerbs = Array.isArray(options.extraVerbs)
    ? [...new Set(options.extraVerbs.filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim()))] : []
  const verbs = [...new Set([...(options.verbs ?? lists.verbs), ...extraVerbs])].sort((a, b) => b.length - a.length)
  const ban = [...new Set(options.ban ?? lists.ban)]
  const violations = []
  const quotedLegal = []
  for (const fact of facts) {
    checkFactTitleViolations(fact, verbs, ban, violations)
    for (const m of String(fact.item ?? '').matchAll(/《([^》]+)》/g)) {
      const hit = ban.filter((w) => m[1].includes(w))
      if (hit.length) quotedLegal.push({ fid: fact.fid, contractName: m[0], keptWords: hit })
    }
  }
  return {
    ok: violations.length === 0, schema: 'check_facts/1', violations,
    verbs, banWords: ban, extraVerbs, quotedLegal, globalTableMutated: false,
    note: '机械检查只查封闭词表/标题长度与定性词，不判法律结论；原文与合同名逐字保留；'
      + '命中/未命中不证明事件类型或证据真伪，仍待律师核实。',
    legalConclusion: null,
  }
}
