/**
 * 事实底稿（case_fact_sheets 单表，A0795 主项 + A0206 来源锚 + A0207 成对留痕 +
 * A0201 三重哈希 + A1155 判据 + R009 证据定性边界）。
 *
 * 存储：db=registry.cases.db（默认 modules/juscite.cases.registry.db，node:sqlite
 * WAL），不合并 EvidenceStore 的 juscite.evidence.board.db。FID 事务内只增不回收、
 * 删除留墓碑、重排只改 display_order、跨案同号以 case_id 主键限定；并发旧 revision
 * 保存抛 NamedApiError('revision_conflict',…,409)。来源锚字段结构=upstream-reasoning
 * models.py:230-258 FactSource（fact 多锚 + page/paragraph/offset/quote +
 * support/supplement/conflict + factStatus 分列）；成对留痕=upstream-reasoning main.py:2315-2343
 * record_human_trace（AI 原建议+最终文字+理由+对象 ID/revision+作者+时间）；三重哈希
 * =upstream-reasoning hashing.py:13-65 canonical_json/fact_content_hash/calculate_input_hash/
 * calculate_intake_digest/calculate_output_digest（排序稳定；仅排序变化 input_hash
 * 不变）。trial_analysis 子对象属 P07-W04，本包留空不写。
 * 来源登记：plugins/dsh-engine/PROVENANCE.md P07-W03 节。
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { NamedApiError } from './index.js'
import { businessRequest } from './leads.js'

const invalid = (message) => new NamedApiError('invalid_request', message, 400)
const now = () => Date.now()

// ── A0201：upstream-reasoning hashing.py:13-65 原范围转写（纯函数） ──

/** canonical_json：排序键 + 紧凑分隔（ensure_ascii=false 同义：JS 字符串直出）。 */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`
}

export function canonicalHash(value) {
  return createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex')
}

export function factContentHash(content) {
  return createHash('sha256').update(String(content ?? ''), 'utf8').digest('hex')
}

/** 推理输入哈希：事实按 fid 排序（仅排序变化不改变输入集），语境字段逐项入账。 */
export function calculateInputHash(context) {
  return canonicalHash({
    case_id: context.caseId,
    case_type: context.caseType,
    claims: context.claims,
    defenses: context.defenses,
    procedural_posture: context.proceduralPosture,
    fact_version: context.factVersion,
    facts: [...(context.facts ?? [])]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((fact) => ({ id: fact.id, fact_version: fact.factVersion, content_hash: fact.contentHash })),
    redaction_digest: context.redactionDigest ?? '',
    framework: context.framework ?? '',
    methodology_version: context.methodologyVersion ?? '',
  })
}

export function calculateIntakeDigest(context) {
  return canonicalHash({
    case_type: context.caseType,
    claims: context.claims,
    defenses: context.defenses,
    procedural_posture: context.proceduralPosture,
  })
}

export function calculateOutputDigest(candidate) {
  return canonicalHash({
    classification: candidate.classification ?? null,
    claims: candidate.claims ?? [],
    fact_links: candidate.factLinks ?? [],
    issue_nodes: candidate.issueNodes ?? [],
  })
}

export const FACTS_DIGEST_METHOD_VERSION = 'facts-digest/1'

/** 三摘要复算：输入快照（事实 fid/版本/内容哈希 + 语境 + 方法版本）→ 三哈希。 */
export function computeDigests(payload, context) {
  const facts = (payload.facts ?? []).filter((fact) => !fact.deleted)
  const input = {
    caseId: context.caseId,
    caseType: context.caseType ?? '',
    claims: context.claims ?? [],
    defenses: context.defenses ?? [],
    proceduralPosture: context.proceduralPosture ?? '',
    // 事实内容版本=事实各自版本的最大值（显示重排/底稿 revision 不进内容版本，
    // 仅排序变化 input_hash 稳定；文字修改走 factVersion+contentHash 变化）。
    factVersion: facts.reduce((max, fact) => Math.max(max, fact.factVersion ?? 1), 1),
    facts: facts.map((fact) => ({
      id: fact.fid,
      factVersion: fact.factVersion,
      contentHash: fact.contentHash,
    })),
    redactionDigest: context.redactionDigest ?? '',
    framework: context.framework ?? '',
    methodologyVersion: context.methodologyVersion ?? FACTS_DIGEST_METHOD_VERSION,
  }
  return {
    methodVersion: FACTS_DIGEST_METHOD_VERSION,
    inputHash: calculateInputHash(input),
    intakeDigest: calculateIntakeDigest(input),
    outputDigest: calculateOutputDigest({
      classification: context.classification ?? null,
      claims: context.claims ?? [],
      factLinks: facts.map((fact) => ({ fid: fact.fid, factVersion: fact.factVersion, contentHash: fact.contentHash })),
      issueNodes: [],
    }),
    input,
  }
}

/** stale 原因：已存意见快照与当前输入逐项比对（事实版本/文字/诉求/方法）。
 * 仅排序变化时 facts 排序后逐项相等 → 无 stale（input_hash 稳定的另一面）。 */
export function digestStaleReasons(storedInput, currentInput) {
  const reasons = []
  if (!storedInput) return ['无历史输入快照，无法复算（首次保存后可用）']
  if ((storedInput.methodologyVersion ?? '') !== (currentInput.methodologyVersion ?? ''))
    reasons.push(`方法版本变化：${storedInput.methodologyVersion ?? '(空)'} → ${currentInput.methodologyVersion ?? '(空)'}`)
  const oldFacts = new Map((storedInput.facts ?? []).map((fact) => [fact.id, fact]))
  const newFacts = new Map((currentInput.facts ?? []).map((fact) => [fact.id, fact]))
  for (const [fid, fact] of oldFacts) {
    const current = newFacts.get(fid)
    if (!current) reasons.push(`事实 ${fid} 已删除`)
    else if (current.contentHash !== fact.contentHash) reasons.push(`事实 ${fid} 文字已修改`)
    else if (current.factVersion !== fact.factVersion) reasons.push(`事实 ${fid} 版本已前进（v${fact.factVersion}→v${current.factVersion}）`)
  }
  for (const fid of newFacts.keys()) if (!oldFacts.has(fid)) reasons.push(`新增事实 ${fid}`)
  if (canonicalHash(storedInput.claims ?? []) !== canonicalHash(currentInput.claims ?? []))
    reasons.push('诉求（claims）已变化')
  if (canonicalHash(storedInput.defenses ?? []) !== canonicalHash(currentInput.defenses ?? []))
    reasons.push('抗辩（defenses）已变化')
  if ((storedInput.proceduralPosture ?? '') !== (currentInput.proceduralPosture ?? ''))
    reasons.push('程序阶段已变化')
  return reasons
}

// ── A1155：check_facts.py 六组判据 JS 转写（动词/定性词表从随包技能 references 读） ──

const PUNCT = new Set('，。、；：？！（）《》〈〉【】…—·,.;:?!()<>[]-– \t\n\u3000\u201c\u201d\u2018\u2019"\''.split(''))
const stripP = (s) => [...String(s ?? '')].filter((c) => !PUNCT.has(c)).join('')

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
  // 开发树随包资产（cases/ → dsh-engine/ → plugins/ → 仓根 packaging/assets-src）。
  const packaged = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'packaging', 'assets-src', 'skills')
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
  const verbsByLen = [...verbs].sort((a, b) => b.length - a.length)

  // A 组：切分/重复 FID/材料编号/定位/主体引用/关联存在
  const seen = new Set()
  for (const f of facts) {
    if (seen.has(f.fid)) bad('A', f.fid, `事实编号重复：${f.fid}`)
    seen.add(f.fid)
    if (!/^F\d+$/.test(String(f.fid ?? ''))) bad('A', f.fid, `FID 形状不符（^F\\d+$，高水号>999 允许）：${f.fid}`)
    if (!f.locator) bad('A', f.fid, '缺少页码或段落定位')
    if (f.mid !== undefined && !mids.has(f.mid)) bad('A', f.fid, `材料编号不存在：${f.mid}`)
    if (!(f.parties ?? []).every((p) => pids.has(p))) bad('A', f.fid, '引用了主体表外的主体')
    if (!(f.relations ?? []).every((r) => fids.includes(r))) bad('A', f.fid, '关联指向不存在的事实')
  }
  const evidenceMids = new Map()
  for (const f of facts) {
    if (f.evidence_no) {
      const set = evidenceMids.get(f.evidence_no) ?? new Set()
      set.add(f.mid)
      evidenceMids.set(f.evidence_no, set)
    }
  }
  for (const [no, ms] of evidenceMids) if (ms.size > 1) bad('A', no, `同一证据编号跨了多本材料：${[...ms].sort().join('、')}`)

  // B 组：主要内容子序列；B3 缺 sources 不再跳过（报缺失）
  for (const f of facts) {
    const content = f.content ?? ''
    if (!content) bad('B', f.fid, '主要内容为空')
    if (f.mid !== undefined && mids.has(f.mid)) {
      const source = sourceTexts?.[f.mid]
      if (typeof source !== 'string') bad('B', f.fid, `材料 ${f.mid} 未提供源文本，无法核验主要内容（不冒充已核）`)
      else if (!isSubsequence(stripP(content), stripP(source))) bad('B', f.fid, '主要内容不是源文本的子序列（疑似改写或概括）')
    }
  }

  // C 组：封闭动词前缀 / 15 字 / 定性词只模型字段 / 书名号配对
  if (!verbs.length) for (const f of facts) bad('C', f.fid, '动词封闭表不可用（references/verbs.json 未找到），拒绝出表（fail-closed）')
  for (const f of facts) {
    const title = f.item ?? ''
    if (verbsByLen.length && !verbsByLen.some((v) => title.startsWith(v))) bad('C', f.fid, `动词不在封闭表内：${title}（补 verbs.json，不得自行造词）`)
    if ([...title].length > 15) bad('C', f.fid, `标题 ${[...title].length} 字，超过 15 字：${title}`)
    const hit = ban.filter((w) => title.includes(w))
    if (hit.length) bad('C', f.fid, `标题含定性词 ${JSON.stringify(hit)}：${title}`)
    if ((title.match(/《/g) ?? []).length !== (title.match(/》/g) ?? []).length) bad('C', f.fid, `书名号不配对：${title}`)
  }

  // D 组：日期精度四档 + stdlib 日历校验
  for (const f of facts) {
    const dc = f.date_certainty
    if (!['exact', 'month', 'year', 'range'].includes(dc)) bad('D', f.fid, `日期精度缺失或非四档之一：${dc}`)
    else {
      const d = f.date ?? ''
      const shapes = { exact: /^\d{4}-\d{2}-\d{2}$/, month: /^\d{4}-\d{2}$/, year: /^\d{4}$/, range: /^\d{4}-\d{2}-\d{2}\/\d{4}-\d{2}-\d{2}$/ }
      if (!shapes[dc].test(d)) bad('D', f.fid, `日期写法与精度不符：${dc} 档应形如 ${shapes[dc]}，实为 ${JSON.stringify(d)}`)
      else if (dc === 'exact' && !isValidCalendarDay(d)) bad('D', f.fid, `非真实日历日（含非法闰日）：${d}`)
      else if (dc === 'range') {
        const [a, b] = d.split('/')
        if (!isValidCalendarDay(a) || !isValidCalendarDay(b)) bad('D', f.fid, `区间端点非真实日历日：${d}`)
        else if (a > b) bad('D', f.fid, `区间起点晚于终点：${d}`)
      }
    }
  }

  // E 组：模型不作判断 + 证据编号只报登记状态不定证据种类
  for (const f of facts) {
    if (f.iid !== null && f.iid !== undefined && f.iid !== '') bad('E', f.fid, '争点归属须留空，由律师在母表内填写')
    for (const k of ['bold', 'emphasis', 'favourable', 'stance']) {
      if (f[k] !== undefined && f[k] !== null && f[k] !== '' && f[k] !== false) bad('E', f.fid, `模型不得填写判断字段：${k}`)
    }
    if (f.new_evidence !== undefined && typeof f.new_evidence !== 'boolean') bad('E', f.fid, `new_evidence 必须是布尔值，实为 ${JSON.stringify(f.new_evidence)}`)
    // 证据状态=登记状态照录：只在缺登记状态或带非法值时拦，不据编号机械推「有书证」。
    if (!['有书证', '仅当事人陈述'].includes(f.evidence_status)) bad('E', f.fid, `证据登记状态缺失或非法（只登记不推种类）：${JSON.stringify(f.evidence_status)}`)
  }
  const uncertain = new Set((casefile?.uncertainties ?? []).map((u) => u.fid))
  for (const f of facts) {
    if (f.evidence_status === '仅当事人陈述' && !uncertain.has(f.fid)) bad('E', f.fid, '仅当事人陈述的事实未列入不确定清单')
  }

  // I 组：媒介一致 + 完备性对实际选材页账（reconcile 数字）
  for (const f of facts) {
    const medium = f.medium
    const material = materials.find((m) => m.mid === f.mid)
    if (medium !== undefined && medium !== null && !['text', 'image'].includes(medium)) bad('I', f.fid, `medium 非法：${medium}`)
    if (material && medium && ['image', 'transcript'].includes(material.medium) && medium !== 'image')
      bad('I', f.fid, `材料 ${material.mid} 是读图来源，事实的 medium 应为 image，实为 ${medium}`)
  }
  const rec = casefile?.reconcile
  const declaredPages = materials.reduce((sum, m) => sum + (Number.isInteger(m.pages) ? m.pages : 0), 0)
  if (!rec || typeof rec !== 'object') bad('I', '', '完备性对账（reconcile）缺失，无法核对页账')
  else {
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

  return { ok: R.length === 0, violations: R }
}

// ── 底稿本体 ──

/** 受控案卷公开面（EvidenceStore/registry 公开读面；P05-W19 引文坐标叶未就绪的
 * 施工单降级路=已登记源手工锚定）。经本插件既有 evidence 路由回环读取，不另开
 * 第二数据面；凭证沿请求头透传（businessRequest 同款）。 */
export function createCaseMaterialsFace(registry) {
  void registry
  const materials = async (caseId, headers, signal) => {
    const result = await businessRequest(
      '/v1/dsh/plugin-api/api/juscite-cases/evidence?caseId=' + encodeURIComponent(caseId),
      undefined,
      headers,
      signal,
    )
    return Array.isArray(result?.evidence) ? result.evidence : []
  }
  const text = async (evidenceId, headers, signal) => {
    const result = await businessRequest(
      '/v1/dsh/plugin-api/api/juscite-cases/evidence/text?evidenceId=' + encodeURIComponent(evidenceId),
      undefined,
      headers,
      signal,
    )
    return typeof result?.text === 'string' ? result.text : ''
  }
  return { materials, text }
}

const FACT_STATUSES = ['material', 'statement', 'finding', 'counsel', 'ai_candidate']
const RELATIONS = ['support', 'supplement', 'conflict']
const MAX_FACTS = 20000

// ── P09-W51（A0798/A0794）：判断三标（stance/confidenceTier/direction）＋来源引用 ──
// 颜色只作视觉标记、不证事实；两层置信（法律/证据）与方向未确认时明确 unknown，不编造胜率或确定结论。
export const CLAIM_STANCES = ['claim', 'defend', 'neutral', 'unknown']
export const CONFIDENCE_TIERS = ['critical', 'normal', 'context', 'unknown']
export const CLAIM_DIRECTIONS = ['请求方有利', '抗辩方有利', '中立', 'unknown']
export const CONFIDENCE_LEVELS = ['高', '中', '低', 'unknown']
export const DECISIVE_LIMIT = 2
// 三标颜色映射原红色稀疏表达：critical=原深红强调卡 #991B1B、normal=原侧栏卡、
// context=原中轴普通卡；只是视觉分档，不表示事实已证或法律结论。
export const TIER_VISUAL = Object.freeze({
  critical: Object.freeze({ color: '#991B1B', sourceCardType: 'emphasis', provesFact: false }),
  normal: Object.freeze({ color: '#F3F4F6', sourceCardType: 'side_card', provesFact: false }),
  context: Object.freeze({ color: '#E9ECEF', sourceCardType: 'center_card', provesFact: false }),
  unknown: Object.freeze({ color: '#6B7280', sourceCardType: 'unknown', provesFact: false }),
})
const claimStr = (value, max = 80) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
const claimBool = (value) => value === true || value === '是' || value === 'true'

function sheetInvalid(message) {
  return new NamedApiError('invalid_request', message, 400)
}

function emptyPayload() {
  return { facts: [], next_fid: 1, used: [], deleted: [], sources: [], pair_traces: [], digests: null, digest_input: null, digest_context: null, trial_analysis: null, issues: [] }
}

// ── P07-W04（A0797/A1159/A0941/A0942）：庭审攻防分析封闭常量 ──
// 诉请/抗辩/攻击性防御的封闭表与判据正本在 viz-trial-confrontation-master
// check_claims.py（J1/K1/G2 机械归类）；facts 层只做形状与真实引用校验，
// 表外类型不在这里拒——归类判定由 check_claims 具名报出（闭表可存候选待律师分类）。
export const ISSUE_LEVELS = ['core', 'secondary', 'background']
export const ISSUE_KINDS = ['fact', 'legal', 'mixed']
export const ISSUE_STATUSES = ['open', 'pending_review', 'confirmed']
export const COUNTERATTACK_KINDS = ['反诉', '抵销', '违约金酌减', '另案主张']
export const TRIAL_MATURITY = ['L0', 'L1', 'L2', 'L3']

function loadSheet(db, caseId) {
  const row = db.prepare('SELECT * FROM case_fact_sheets WHERE case_id = ?').get(caseId)
  if (!row) return { caseId, revision: 1, payload: emptyPayload(), updatedAt: 0 }
  return { caseId, revision: row.revision, payload: JSON.parse(row.payload_json), updatedAt: row.updated_at }
}

function writeSheet(db, caseId, expectedRevision, payload) {
  if (expectedRevision !== undefined) {
    const current = db.prepare('SELECT revision FROM case_fact_sheets WHERE case_id = ?').get(caseId)
    if (current && current.revision !== expectedRevision)
      throw new NamedApiError('revision_conflict', '底稿已被另一窗口修改，请刷新后核对再保存。', 409, {
        conflict: { current: current.revision, submitted: expectedRevision },
      })
  }
  const nextRevision = (db.prepare('SELECT revision FROM case_fact_sheets WHERE case_id = ?').get(caseId)?.revision ?? 0) + 1
  payload.revision = nextRevision
  db.prepare(
    `INSERT INTO case_fact_sheets (case_id, revision, payload_json, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(case_id) DO UPDATE SET revision = excluded.revision, payload_json = excluded.payload_json, updated_at = excluded.updated_at`,
  ).run(caseId, nextRevision, JSON.stringify(payload), now())
  return nextRevision
}

/** FID 分配：next_fid 递增（F001…；>999 自然进位 F1000），永不回收。 */
export function allocateFid(payload) {
  const fid = `F${String(payload.next_fid).padStart(3, '0')}`
  payload.next_fid += 1
  return fid
}

/** 旧 casefile.json 导入：占用导入内全部 FID，>999 不被 ^F\d{3}$ 锁死。 */
function importCasefile(payload, casefile) {
  if (!casefile || casefile.schema !== 'juscite-viz-casefile/1' || !Array.isArray(casefile.facts))
    throw sheetInvalid('导入的 casefile 必须是 juscite-viz-casefile/1（含 facts 数组）')
  const fidNumber = (fid) => /^F(\d+)$/.exec(String(fid ?? ''))?.[1]
  let maxNo = payload.next_fid - 1
  const imported = []
  for (const fact of casefile.facts) {
    const no = fidNumber(fact.fid)
    if (!no) throw sheetInvalid(`导入事实 FID 形状不符：${JSON.stringify(fact.fid)}`)
    if (payload.used.includes(fact.fid) || payload.deleted.includes(fact.fid) || imported.some((row) => row.fid === fact.fid))
      throw sheetInvalid(`导入事实编号重复或与既有底稿冲突：${fact.fid}`)
    maxNo = Math.max(maxNo, Number(no))
    imported.push({
      fid: fact.fid,
      text: fact.content ?? '',
      item: fact.item ?? '',
      date: fact.date ?? '',
      dateCertainty: fact.date_certainty ?? 'exact',
      parties: fact.parties ?? [],
      issue: '',
      displayOrder: imported.length + 1,
      deleted: false,
      factStatus: 'material',
      sources: [],
      pairTraces: [],
      factVersion: 1,
      contentHash: factContentHash(fact.content ?? ''),
      updatedAt: now(),
      importedFrom: 'casefile',
    })
  }
  payload.next_fid = maxNo + 1
  for (const fact of imported) payload.facts.push(fact)
  for (const fact of imported) if (!payload.used.includes(fact.fid)) payload.used.push(fact.fid)
  return imported.length
}

/** 来源锚核验（A0206）：sourceId 必须存在且同案（经 EvidenceStore/registry 公开
 * 读面；P05-W19 引文坐标叶未就绪时=已登记源手工锚定，施工单降级路）。 */
async function assertSourceAnchored(deps, caseId, anchor) {
  if (!anchor || typeof anchor !== 'object') throw sheetInvalid('来源锚必须是对象')
  const sourceId = String(anchor.sourceId ?? '').trim()
  if (!sourceId) throw sheetInvalid('来源锚需要 sourceId')
  const materials = await deps.materials(caseId)
  const material = materials.find((row) => row.id === sourceId)
  if (!material) throw new NamedApiError('not_found', `来源锚 sourceId 不存在或不属于本案：${sourceId}`, 404)
  return material
}

function normalizeAnchor(anchor, material) {
  const out = {
    sourceId: String(anchor.sourceId),
    sourceRevision: String(anchor.sourceRevision ?? material.sha256 ?? material.revision ?? ''),
    page: Number.isInteger(anchor.page) ? anchor.page : null,
    paragraph: Number.isInteger(anchor.paragraph) ? anchor.paragraph : null,
    startOffset: Number.isInteger(anchor.startOffset) ? anchor.startOffset : null,
    endOffset: Number.isInteger(anchor.endOffset) ? anchor.endOffset : null,
    quote: typeof anchor.quote === 'string' ? anchor.quote : '',
    relation: RELATIONS.includes(anchor.relation) ? anchor.relation : 'support',
    factStatus: FACT_STATUSES.includes(anchor.factStatus) ? anchor.factStatus : 'material',
    createdAt: now(),
  }
  if (!out.sourceRevision) throw sheetInvalid('来源锚需要 sourceRevision（材料版本号）')
  return out
}

function normalizeFactInput(input, existing) {
  const fact = existing ?? {
    fid: '',
    text: '',
    item: '',
    date: '',
    dateCertainty: 'exact',
    parties: [],
    issue: '',
    displayOrder: 0,
    deleted: false,
    factStatus: 'material',
    sources: [],
    pairTraces: [],
    factVersion: 1,
    contentHash: '',
    updatedAt: now(),
  }
  const next = { ...fact }
  if (input.text !== undefined) {
    if (typeof input.text !== 'string') throw sheetInvalid('事实文字必须是字符串')
    if (input.text !== fact.text) {
      next.text = input.text
      next.contentHash = factContentHash(input.text)
      next.factVersion = fact.factVersion + 1
      // 修正文不悄移旧锚：来源锚原样保留（旧锚指向旧版本核对面，见 A0206）。
    }
  }
  for (const key of ['item', 'date', 'issue']) {
    if (input[key] !== undefined) {
      if (typeof input[key] !== 'string') throw sheetInvalid(`${key} 必须是字符串`)
      next[key] = input[key]
    }
  }
  if (input.dateCertainty !== undefined) {
    if (!['exact', 'month', 'year', 'range'].includes(input.dateCertainty)) throw sheetInvalid('日期精度只允许 exact/month/year/range')
    next.dateCertainty = input.dateCertainty
  }
  if (input.parties !== undefined) {
    if (!Array.isArray(input.parties) || !input.parties.every((p) => typeof p === 'string')) throw sheetInvalid('parties 必须是字符串数组')
    next.parties = input.parties
  }
  if (input.factStatus !== undefined) {
    if (!FACT_STATUSES.includes(input.factStatus)) throw sheetInvalid(`factStatus 只允许 ${FACT_STATUSES.join('/')}`)
    next.factStatus = input.factStatus
  }
  if (input.displayOrder !== undefined) {
    if (!Number.isSafeInteger(input.displayOrder) || input.displayOrder < 1) throw sheetInvalid('displayOrder 必须是正整数（重排只改显示序号，不改 FID）')
    next.displayOrder = input.displayOrder
  }
  // P09-W51：判断三标与来源引用逐条保存；非法取值具名 400，不静默兜底。
  if (input.stance !== undefined) {
    if (!CLAIM_STANCES.includes(input.stance)) throw sheetInvalid(`stance 只允许 ${CLAIM_STANCES.join('/')}`)
    next.stance = input.stance
  }
  if (input.confidenceTier !== undefined) {
    if (!CONFIDENCE_TIERS.includes(input.confidenceTier)) throw sheetInvalid(`confidenceTier 只允许 ${CONFIDENCE_TIERS.join('/')}`)
    next.confidenceTier = input.confidenceTier
  }
  if (input.direction !== undefined) {
    if (!CLAIM_DIRECTIONS.includes(input.direction)) throw sheetInvalid(`direction 只允许 ${CLAIM_DIRECTIONS.join('/')}`)
    next.direction = input.direction
  }
  for (const key of ['confLaw', 'confEvid']) {
    if (input[key] !== undefined) {
      if (!CONFIDENCE_LEVELS.includes(input[key])) throw sheetInvalid(`${key} 只允许 ${CONFIDENCE_LEVELS.join('/')}`)
      next[key] = input[key]
    }
  }
  if (input.sourceRef !== undefined) {
    if (typeof input.sourceRef !== 'string' || input.sourceRef.length > 500) throw sheetInvalid('sourceRef 必须是 ≤500 字字符串（来源引用）')
    next.sourceRef = input.sourceRef
  }
  for (const key of ['amountClass', 'dateClass', 'group']) {
    if (input[key] !== undefined) {
      if (typeof input[key] !== 'string' || input[key].length > 80) throw sheetInvalid(`${key} 必须是 ≤80 字字符串`)
      next[key] = input[key]
    }
  }
  if (input.decisive !== undefined) {
    if (typeof input.decisive !== 'boolean' && !['是', '否'].includes(input.decisive))
      throw sheetInvalid('decisive 只允许布尔值或 是/否')
    next.decisive = claimBool(input.decisive)
  }
  next.updatedAt = now()
  return next
}

/**
 * 挂载事实底稿（路由 + 工具）。deps 缺省=受控案卷公开面（本插件 evidence 路由回环）。
 */
export function mountCaseFacts(ctx, registry, deps = createCaseMaterialsFace(registry)) {
  const db = registry.cases.db
  db.exec(`CREATE TABLE IF NOT EXISTS case_fact_sheets (
    case_id TEXT PRIMARY KEY,
    revision INTEGER NOT NULL DEFAULT 1,
    payload_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL)`)

  /** 单事务保存：FID 分配/增删改/重排/导入/成对留痕/三摘要 同一 BEGIN IMMEDIATE
   * 内完成；物理/SQL 失败整体回滚（底稿保持一致）。 */
  function saveFactSheet(caseId, input, actor = 'local operator') {
    db.exec('BEGIN IMMEDIATE')
    let result
    try {
      const sheet = loadSheet(db, caseId)
      const payload = sheet.payload
      const expectedRevision = input.expectedRevision
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw sheetInvalid('需要 expectedRevision（底稿版本号）')
      if (expectedRevision !== sheet.revision)
        throw new NamedApiError('revision_conflict', '底稿已被另一窗口修改，请刷新后核对再保存。', 409, {
          conflict: { current: sheet.revision, submitted: expectedRevision },
        })
      const touched = []
      if (input.importCasefile) {
        const count = importCasefile(payload, input.importCasefile)
        touched.push({ op: 'import', count })
      }
      if (Array.isArray(input.operations)) {
        for (const op of input.operations) {
          if (!op || typeof op !== 'object') throw sheetInvalid('operations 项必须是对象')
          if (op.op === 'add') {
            if (payload.facts.length >= MAX_FACTS) throw sheetInvalid('底稿事实数已达上限')
            const fid = allocateFid(payload)
            const fact = normalizeFactInput(op.fact ?? {})
            // 新建事实初始版本 1（normalize 相对空模板的首次填值不算一次修改）
            fact.factVersion = 1
            fact.fid = fid
            fact.displayOrder = fact.displayOrder || payload.facts.length + 1
            payload.facts.push(fact)
            payload.used.push(fid)
            touched.push({ op: 'add', fid })
          } else if (op.op === 'update') {
            const fact = payload.facts.find((row) => row.fid === op.fid)
            if (!fact) throw new NamedApiError('not_found', `事实不存在：${op.fid}`, 404)
            if (fact.deleted) throw sheetInvalid(`事实 ${op.fid} 已删除（墓碑），不可修改；如需恢复请显式恢复`)
            Object.assign(fact, normalizeFactInput(op.patch ?? {}, fact))
            touched.push({ op: 'update', fid: fact.fid })
          } else if (op.op === 'delete') {
            const fact = payload.facts.find((row) => row.fid === op.fid)
            if (!fact) throw new NamedApiError('not_found', `事实不存在：${op.fid}`, 404)
            if (!fact.deleted) {
              fact.deleted = true
              fact.deletedAt = now()
              // 删除留墓碑：FID 进 deleted，不回收；旧外链具名提示。
              if (!payload.deleted.includes(fact.fid)) payload.deleted.push(fact.fid)
            }
            touched.push({ op: 'delete', fid: fact.fid })
          } else if (op.op === 'restore') {
            const fact = payload.facts.find((row) => row.fid === op.fid)
            if (!fact) throw new NamedApiError('not_found', `事实不存在：${op.fid}`, 404)
            fact.deleted = false
            delete fact.deletedAt
            payload.deleted = payload.deleted.filter((fid) => fid !== fact.fid)
            touched.push({ op: 'restore', fid: fact.fid })
          } else if (op.op === 'reorder') {
            if (!Array.isArray(op.order)) throw sheetInvalid('reorder 需要 order 数组（fid 顺序）')
            const known = new Set(payload.facts.filter((row) => !row.deleted).map((row) => row.fid))
            if (op.order.length !== known.size || !op.order.every((fid) => known.has(fid)))
              throw sheetInvalid('reorder 的 order 必须恰好覆盖全部未删除事实（重排不改 FID/内容）')
            for (const fid of op.order) {
              const fact = payload.facts.find((row) => row.fid === fid)
              fact.displayOrder = op.order.indexOf(fid) + 1
            }
            touched.push({ op: 'reorder' })
          } else throw sheetInvalid(`未知操作：${op.op}`)
        }
      }
      if (Array.isArray(input.sources)) {
        // 同事务锚挂载（op 形式：{fid, anchor}）；核存在+同案由调用前 deps.materials 完成
        for (const item of input.sources) {
          addFactSourceInTx(payload, item.fid, item.anchor, item.aiSuggestion, item.finalText, item.reason, actor)
          touched.push({ op: 'source', fid: item.fid })
        }
      }
      if (Array.isArray(input.decisions)) {
        for (const decision of input.decisions) {
          recordPairDecisionInTx(payload, decision, actor)
          touched.push({ op: 'decision', objectId: decision.objectId })
        }
      }
      // 摘要语境持久化：未显式给 digestContext 时沿用上次（语境变化只在律师
      // 明确改诉求/抗辩/程序阶段时发生；仅排序等操作不回退语境）。
      payload.digest_context = input.digestContext ?? payload.digest_context ?? { caseType: '', claims: [], defenses: [], proceduralPosture: '' }
      payload.digests = computeDigests(payload, {
        caseId,
        caseType: payload.digest_context.caseType ?? '',
        claims: payload.digest_context.claims ?? [],
        defenses: payload.digest_context.defenses ?? [],
        proceduralPosture: payload.digest_context.proceduralPosture ?? '',
        framework: payload.digest_context.framework ?? '',
        methodologyVersion: payload.digest_context.methodologyVersion,
        classification: payload.digest_context.classification,
      })
      payload.digest_input = payload.digests.input
      delete payload.digests.input
      const revision = writeSheet(db, caseId, undefined, payload)
      registry.cases.appendAudit('facts.save', caseId, { operations: touched, revision, actor })
      result = { ok: true, caseId, revision, touched }
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    db.exec('COMMIT')
    return result
  }

  function addFactSourceInTx(payload, fid, anchor, aiSuggestion, finalText, reason, actor) {
    const fact = payload.facts.find((row) => row.fid === fid)
    if (!fact) throw new NamedApiError('not_found', `事实不存在：${fid}`, 404)
    if (fact.deleted) throw sheetInvalid(`事实 ${fid} 已删除（墓碑），不可挂锚`)
    const normalized = normalizeAnchor(anchor, payload.__materialHints?.[anchor.sourceId] ?? {})
    // 同源同版同锚幂等：重复挂同一锚不改状态
    const duplicate = fact.sources.some(
      (row) =>
        row.sourceId === normalized.sourceId &&
        row.sourceRevision === normalized.sourceRevision &&
        row.page === normalized.page &&
        row.paragraph === normalized.paragraph &&
        row.startOffset === normalized.startOffset &&
        row.endOffset === normalized.endOffset &&
        row.quote === normalized.quote &&
        row.relation === normalized.relation,
    )
    if (!duplicate) fact.sources.push(normalized)
    fact.pairTraces.push({
      action: duplicate ? 'source-duplicate' : 'source',
      aiSuggestion: aiSuggestion ?? '',
      finalText: finalText ?? JSON.stringify(normalized),
      reason: reason ?? '',
      objectType: 'fact_source',
      objectId: fid,
      objectRevision: fact.factVersion,
      author: actor,
      at: now(),
    })
    return fact
  }

  function recordPairDecisionInTx(payload, decision, actor) {
    if (!decision || typeof decision !== 'object') throw sheetInvalid('decision 必须是对象')
    const action = decision.action
    if (!['accept', 'modify', 'reject', 'reopen'].includes(action)) throw sheetInvalid('decision.action 只允许 accept/modify/reject/reopen')
    const objectType = String(decision.objectType ?? 'fact')
    const objectId = String(decision.objectId ?? '')
    if (!objectId) throw sheetInvalid('decision 需要 objectId')
    const fact = payload.facts.find((row) => row.fid === objectId)
    if (objectType === 'fact' && !fact) throw new NamedApiError('not_found', `事实不存在：${objectId}`, 404)
    const objectRevision = fact && objectType === 'fact' ? fact.factVersion : Number(decision.objectRevision ?? 0) || null
    // 重复提交（同对象同动作同定稿同建议同理由）：幂等不重放——丢失响应重试不
    // 形成矛盾终态；同动作但不同定稿=新一次决定，正常追加留痕。
    const duplicate = (fact?.pairTraces ?? payload.pair_traces).some(
      (row) =>
        row.objectType === objectType &&
        row.objectId === objectId &&
        row.action === action &&
        (row.finalText ?? '') === (decision.finalText ?? '') &&
        (row.aiSuggestion ?? '') === (decision.aiSuggestion ?? '') &&
        (row.reason ?? '') === (decision.reason ?? ''),
    )
    if (duplicate) return { duplicate: true }
    if (action === 'modify' || action === 'accept') {
      if (typeof decision.finalText !== 'string' || !decision.finalText.trim())
        throw sheetInvalid('accept/modify 必须带人工定稿文字 finalText')
      if (fact) {
        // 采纳/修改落同一事务：文字更新（版本递增）+ 成对留痕。
        if (decision.finalText !== fact.text) {
          fact.text = decision.finalText
          fact.contentHash = factContentHash(decision.finalText)
          fact.factVersion += 1
        }
        if (decision.aiSuggestion && !fact.aiCandidate) fact.aiCandidate = String(decision.aiSuggestion)
        if (fact.factStatus === 'ai_candidate') fact.factStatus = 'finding'
      }
    }
    const trace = {
      action,
      aiSuggestion: decision.aiSuggestion ?? '无 AI 原始建议',
      finalText: decision.finalText ?? '未形成替代文本',
      reason: decision.reason ?? '',
      objectType,
      objectId,
      objectRevision,
      ...(fact && objectType === 'fact' ? { resultRevision: fact.factVersion } : {}),
      author: decision.author ?? actor,
      at: now(),
    }
    if (fact) fact.pairTraces.push(trace)
    payload.pair_traces.push(trace)
    return trace
  }

  async function addFactSource(caseId, fid, anchor, decision, actor, headers, signal) {
    const sheet = loadSheet(db, caseId)
    if (!sheet.payload.facts.some((row) => row.fid === fid)) throw new NamedApiError('not_found', `事实不存在：${fid}`, 404)
    const material = await assertSourceAnchored(deps, caseId, anchor)
    db.exec('BEGIN IMMEDIATE')
    let result
    try {
      const payload = loadSheet(db, caseId).payload
      payload.__materialHints = { [material.id]: material }
      addFactSourceInTx(payload, fid, anchor, decision?.aiSuggestion, decision?.finalText, decision?.reason, actor)
      delete payload.__materialHints
      const revision = writeSheet(db, caseId, undefined, payload)
      registry.cases.appendAudit('facts.source', fid, { caseId, sourceId: material.id, revision, actor })
      result = { ok: true, revision }
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    db.exec('COMMIT')
    return result
  }

  /** GET sheet：{caseId, revision, payload}（主审改口 2026-12-14：已授权同案主体
   * 可读；保留原 casefile、墓碑和版本字段）。 */
  function getFactSheet(caseId) {
    const sheet = loadSheet(db, caseId)
    return {
      caseId,
      revision: sheet.revision,
      payload: {
        facts: sheet.payload.facts,
        nextFid: sheet.payload.next_fid,
        used: sheet.payload.used,
        deleted: sheet.payload.deleted,
        sources: sheet.payload.sources,
        pairTraces: sheet.payload.pair_traces,
        digests: sheet.payload.digests,
        digestInput: sheet.payload.digest_input,
        trialAnalysis: sheet.payload.trial_analysis ?? null,
        issues: sheet.payload.issues ?? [],
        updatedAt: sheet.updatedAt,
      },
    }
  }

  /** 导出快照：当前已存底稿 → juscite-viz-casefile/1 投影（Word/XLSX/简表/关系图/对抗图
   * 只读同一份）。材料行带真实 id/version/页数（登记状态，不推有书证）。 */
  async function exportSnapshot(caseId, expectedRevision, headers, signal) {
    const sheet = loadSheet(db, caseId)
    if (Number.isSafeInteger(expectedRevision) && expectedRevision !== sheet.revision)
      throw new NamedApiError('revision_conflict', '底稿已变化，刷新快照后重试。', 409, {
        conflict: { current: sheet.revision, submitted: expectedRevision },
      })
    const payload = sheet.payload
    const materialRows = await deps.materials(caseId, headers, signal)
    const caseRow = registry.cases.get(caseId)
    const facts = payload.facts
      .filter((fact) => !fact.deleted)
      .sort((a, b) => a.displayOrder - b.displayOrder)
    // 每份已登记副本按 1 页计（登记状态口径；逐页页账由 viz ingest 侧细化），
    // 已登记全文=read，未登记全文=unreadable —— 页账自洽且如实。
    const caseMaterials = materialRows.map((row, index) => ({
      mid: `M${String(index + 1).padStart(2, '0')}`,
      name: row.name,
      medium: 'text',
      pages: 1,
      submitted_by: null,
      evidence_prefix: null,
      sourceId: row.id,
      version: row.sha256 ?? row.revision ?? '',
      materialId: row.id,
    }))
    const midBySourceId = new Map(caseMaterials.map((row) => [row.sourceId, row.mid]))
    const casefile = {
      schema: 'juscite-viz-casefile/1',
      case: {
        cid: caseId,
        title: caseRow?.title ?? caseId,
        program: caseRow?.stage ?? '',
        generated_by: 'juscite-cases facts',
        generated_at: new Date().toISOString(),
      },
      materials: caseMaterials,
      reconcile: {
        pages_declared: caseMaterials.length,
        pages_read: materialRows.filter((row) => row.hasText).length,
        unreadable: materialRows.filter((row) => !row.hasText).length,
        external_anchor: `cases.case_fact_sheets:${caseId}:r${sheet.revision}`,
      },
      parties: (caseRow?.parties ?? []).map((party, index) => ({
        pid: `P${index + 1}`,
        name: party.name ?? String(party ?? ''),
        roles_verbatim: [party.role ?? ''].filter(Boolean),
        source: [],
      })),
      facts: facts.map((fact) => ({
        fid: fact.fid,
        date: fact.date,
        date_certainty: fact.dateCertainty,
        item: fact.item,
        content: fact.text,
        parties: fact.parties,
        mid: fact.sources[0] ? midBySourceId.get(fact.sources[0].sourceId) ?? fact.sources[0].sourceId : '',
        locator: fact.sources[0] ? [fact.sources[0].page, fact.sources[0].paragraph].filter((v) => v !== null).join('-') || '待补定位' : '待补定位',
        evidence_no: fact.sources[0]?.sourceId ?? null,
        iid: null,
        relations: [],
        evidence_status: fact.sources.length ? '有书证' : '仅当事人陈述',
        new_evidence: false,
        medium: fact.sources.some((source) => source.factStatus === 'material') ? 'text' : undefined,
        note: fact.issue || '',
        quotes: fact.sources.filter((source) => source.quote).map((source) => source.quote),
        factStatus: fact.factStatus,
        factVersion: fact.factVersion,
        contentHash: fact.contentHash,
        anchors: fact.sources,
      })),
      uncertainties: payload.facts
        .filter((fact) => !fact.deleted && fact.sources.length === 0)
        .map((fact) => ({ fid: fact.fid, what: '未见登记来源锚', why: '该事实尚无已登记来源锚，出处待补' })),
      arithmetic_notes: [],
      snapshot: {
        revision: sheet.revision,
        nextFid: payload.next_fid,
        deleted: payload.deleted,
        pairTraces: payload.pair_traces.length,
        digests: payload.digests,
      },
    }
    return casefile
  }

  // ── 路由（NamedApiError → code/status；经 registry.access 授权） ──
  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      const json = (body, status = 200) => new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      })
      try {
        const actor = await registry.access.asActor(request.signal, async (principal) => {
          const post = request.method === 'POST'
          const input = post ? await request.json() : Object.fromEntries(new URL(request.url).searchParams)
          const caseId = String(input?.caseId ?? '').trim()
          if (!caseId || /[\\/\0]/.test(caseId)) throw sheetInvalid('需要合法的 caseId')
          await registry.access.must(caseId, post ? 'edit' : 'view')
          const headers = request.headers
          const data = await handler(input, { caseId, actor: principal, headers, signal: request.signal, json })
          return data instanceof Response ? data : json(data)
        })
        return actor
      } catch (error) {
        const json = (body, status = 200) => new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
        })
        if (error instanceof NamedApiError)
          return json({ ok: false, code: error.code, error: error.message, ...(error.extra ?? {}) }, error.status)
        return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
      }
    },
  }), `juscite-cases: /api/juscite-cases${path}`)

  route('/facts/sheet', ['GET', 'HEAD'], async (input) => {
    const sheet = getFactSheet(input.caseId)
    // 旧外链到墓碑具名提示：deleted 非空时随 sheet 返回具名清单。
    const staleRefs = sheet.payload.deleted.length
      ? sheet.payload.deleted.map((fid) => ({ fid, message: `事实 ${fid} 已删除（墓碑保留），旧引用指向墓碑` }))
      : []
    return { ok: true, ...sheet, staleRefs }
  })
  route('/facts/save', ['POST'], async (input, { caseId, actor, headers, signal }) => {
    // 来源锚先核（依赖 materials 公开面，非事务 IO），把材料版本号回填锚后再进单事务保存。
    if (Array.isArray(input.sources)) {
      for (const item of input.sources) {
        const material = await assertSourceAnchored(deps, caseId, item.anchor)
        item.anchor.sourceRevision ??= material.sha256 ?? ''
      }
    }
    void headers
    void signal
    return saveFactSheet(caseId, input, actor?.principalId ?? 'local operator')
  })
  route('/facts/source', ['POST'], async (input, { caseId, actor, headers, signal }) =>
    addFactSource(caseId, String(input.fid ?? ''), input.anchor, input.decision, actor?.principalId ?? 'local operator', headers, signal))
  route('/facts/decision', ['POST'], async (input, { caseId, actor }) =>
    saveFactSheet(caseId, { expectedRevision: input.expectedRevision, decisions: [input.decision ?? input] }, actor?.principalId ?? 'local operator'))
  route('/facts/digests', ['GET', 'HEAD'], async (input) => {
    const sheet = loadSheet(db, input.caseId)
    const context = sheet.payload.digest_context ?? { caseType: '', claims: [], defenses: [], proceduralPosture: '' }
    const current = computeDigests(sheet.payload, {
      caseId: input.caseId,
      caseType: context.caseType ?? '',
      claims: context.claims ?? [],
      defenses: context.defenses ?? [],
      proceduralPosture: context.proceduralPosture ?? '',
      framework: context.framework ?? '',
      methodologyVersion: context.methodologyVersion,
    })
    // stale：把「旧意见书内嵌的输入快照」（compare=base64(json)）与当前输入逐项
    // 比对；不给 compare 时=最近一次保存后的一致性自检（正常为 null）。
    let baseline = sheet.payload.digest_input
    if (typeof input.compare === 'string' && input.compare) {
      try {
        baseline = JSON.parse(Buffer.from(input.compare, 'base64').toString('utf8'))
      } catch {
        throw sheetInvalid('compare 必须是旧输入快照的 base64(JSON)')
      }
    }
    const staleReasons = digestStaleReasons(baseline, current.input)
    return {
      ok: true,
      caseId: input.caseId,
      revision: sheet.revision,
      digests: sheet.payload.digests,
      digestInput: sheet.payload.digest_input,
      current: { inputHash: current.inputHash, intakeDigest: current.intakeDigest, outputDigest: current.outputDigest, methodVersion: current.methodVersion },
      stale: staleReasons.length ? staleReasons : null,
    }
  })
  route('/facts/check', ['POST'], async (input) => {
    const casefile = input.casefile ?? (await exportSnapshot(input.caseId, input.expectedRevision))
    const result = checkCasefile(casefile, input.sources ?? {})
    return { ok: result.ok, violations: result.violations, schema: 'juscite-viz-casefile/1' }
  })
  route('/facts/export', ['POST'], async (input, { caseId, headers, signal }) => {
    const casefile = await exportSnapshot(caseId, input.expectedRevision, headers, signal)
    const result = checkCasefile(casefile, {})
    return { ok: true, casefile, snapshotBase64: Buffer.from(JSON.stringify(casefile), 'utf8').toString('base64'), check: result, note: '快照交 docs 出件（Word/XLSX 读同一份）；check 仅提示不阻断出件' }
  })

  // ═══ P07-W04（A0797 诉请固定/抗辩归类封闭表、A1159 反诉同图+程序站+成熟度、
  // A0941 要素提取候选、A0942 争点主档）：trial_analysis / issues 读写。
  // 写同一 case_fact_sheets.payload，不另建表；分析新版本显式刷新（换 analysisId），
  // 不静默覆盖已导出快照；模型只出候选（pending_review），律师确认才 confirmed。 ═══

  /** 程序三项规范化：jurisdiction / subject→parties / duplicate_suit→res_judicata。
   * 每项 {verdict, basis}；可 unknown 并保依据（A1159 程序站先行）。 */
  function normalizeProcedural(input) {
    const raw = input && typeof input === 'object' ? input : {}
    const station = (keys) => {
      for (const key of keys) {
        const value = raw[key]
        if (value === undefined || value === null || value === '') continue
        if (typeof value === 'string') return { verdict: 'unknown', basis: value.slice(0, 400) }
        if (typeof value === 'object')
          return { verdict: String(value.verdict ?? '').trim().slice(0, 40) || 'unknown', basis: String(value.basis ?? '').trim().slice(0, 400) }
      }
      return { verdict: 'unknown', basis: '' }
    }
    return {
      jurisdiction: station(['jurisdiction']),
      parties: station(['parties', 'subject']),
      res_judicata: station(['res_judicata', 'duplicate_suit']),
    }
  }

  /** GET /facts/trial/analysis：当前攻防分析快照（无则 null）。 */
  function getTrialAnalysis(caseId) {
    const sheet = loadSheet(db, caseId)
    return { caseId, revision: sheet.revision, trialAnalysis: sheet.payload.trial_analysis ?? null }
  }

  /** POST /facts/trial/analysis：保存一版攻防分析。
   * basisRevision 必须等于底稿当前 revision，过期 409 → 客户端显式刷新（重读后再存）；
   * 同 analysisId 已导出快照的不得静默覆盖（409 trial_analysis_exported，须换新 ID 开新版本）；
   * confirm=true = 律师明确确认这一版（导出前置）；markExported=true = 这版已交 docs 出件。 */
  function saveTrialAnalysis(caseId, input, actor = 'local operator') {
    const expectedRevision = input.expectedRevision
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw sheetInvalid('需要 expectedRevision（底稿版本号）')
    const analysisId = String(input.analysisId ?? '').trim()
    if (!analysisId || analysisId.length > 80) throw sheetInvalid('需要 analysisId（≤80 字；新版本须换新 ID，不静默覆盖）')
    const basisRevision = input.basisRevision
    if (!Number.isSafeInteger(basisRevision) || basisRevision < 1) throw sheetInvalid('需要 basisRevision（分析所据底稿版本号）')
    const scope = input.scope && typeof input.scope === 'object' ? input.scope : null
    if (!scope || !TRIAL_MATURITY.includes(scope.maturity)) throw sheetInvalid('scope.maturity 须在 L0–L3 内（材料成熟度只降精确度不降结构）')
    db.exec('BEGIN IMMEDIATE')
    let result
    try {
      const sheet = loadSheet(db, caseId)
      const payload = sheet.payload
      if (expectedRevision !== sheet.revision)
        throw new NamedApiError('revision_conflict', '底稿已被另一窗口修改，请刷新后核对再保存。', 409, {
          conflict: { current: sheet.revision, submitted: expectedRevision },
        })
      if (basisRevision !== sheet.revision)
        throw new NamedApiError('revision_conflict', `basisRevision r${basisRevision} 已过期（底稿当前 r${sheet.revision}）：请刷新底稿后以新版本显式刷新分析。`, 409, {
          conflict: { current: sheet.revision, submitted: basisRevision },
        })
      const existing = payload.trial_analysis && typeof payload.trial_analysis === 'object' ? payload.trial_analysis : null
      if (existing && existing.analysisId === analysisId && existing.exported)
        throw new NamedApiError('trial_analysis_exported', `分析 ${analysisId} 已导出快照：不静默覆盖已导出版本，请换新 analysisId 显式开新版本。`, 409, {
          conflict: { analysisId, exportedAt: existing.exported?.at ?? null },
        })
      const confirmed = input.confirm === true
        ? true
        : (existing && existing.analysisId === analysisId ? existing.confirmed === true : false)
      const analysis = {
        analysisId,
        basisRevision,
        claims: Array.isArray(input.claims) ? input.claims : [],
        parts: Array.isArray(input.parts) ? input.parts : [],
        claim_bases: Array.isArray(input.claim_bases) ? input.claim_bases : [],
        elements: Array.isArray(input.elements) ? input.elements : [],
        scope: {
          obtained: Array.isArray(scope.obtained) ? scope.obtained.map((row) => String(row).slice(0, 80)) : [],
          not_obtained: Array.isArray(scope.not_obtained) ? scope.not_obtained.map((row) => String(row).slice(0, 80)) : [],
          maturity: scope.maturity,
          note: String(scope.note ?? '').slice(0, 400),
        },
        procedural: normalizeProcedural(input.procedural),
        counterattacks: Array.isArray(input.counterattacks) ? input.counterattacks : [],
        // 底稿推演随附字段（P09-W51 underlying 同源）：全案标题/立场/研判与强调标记
        // 随快照保存，出表/出图消费同一份，保证图表一致（不重算两遍）。
        ...(input.case && typeof input.case === 'object' ? { case: input.case } : {}),
        ...(input.emphasis && typeof input.emphasis === 'object' ? { emphasis: input.emphasis } : {}),
        ...(typeof input.scattered === 'boolean' ? { scattered: input.scattered } : {}),
        confirmed,
        ...(input.confirm === true ? { confirmedAt: now(), confirmedBy: actor } : {}),
        ...(input.markExported === true ? { exported: { at: now() } } : {}),
        updatedAt: now(),
        updatedBy: actor,
      }
      payload.trial_analysis = analysis
      const revision = writeSheet(db, caseId, undefined, payload)
      registry.cases.appendAudit('facts.trial_analysis', caseId, { analysisId, basisRevision, confirmed, revision, actor })
      result = { ok: true, caseId, revision, analysisId, confirmed, trialAnalysis: analysis }
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    db.exec('COMMIT')
    return result
  }

  /** POST /facts/trial/counterattacks：登记攻击性防御（A1159 反诉同图）。
   * track 固定 '反诉'、提出方必须是本案真实 partyId 且为被告；分析 parts[] 尚无
   * track=反诉 的对应对抗部分时照常登记并返回 gap 提示（反诉行组缺口）。 */
  function registerCounterattack(caseId, input, actor = 'local operator') {
    const expectedRevision = input.expectedRevision
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw sheetInvalid('需要 expectedRevision（底稿版本号）')
    const counterattack = input.counterattack && typeof input.counterattack === 'object' ? input.counterattack : null
    if (!counterattack) throw sheetInvalid('需要 counterattack 对象')
    const kind = String(counterattack.kind ?? '').trim()
    if (!COUNTERATTACK_KINDS.includes(kind))
      throw sheetInvalid(`攻击性防御类别须在封闭表内（反诉/抵销/违约金酌减/另案主张），实为 ${JSON.stringify(kind)}；表外不得混入抗辩四分法`)
    const requestingParty = String(counterattack.requestingParty ?? counterattack.partyId ?? '').trim()
    if (!requestingParty) throw sheetInvalid('需要 requestingParty（提出方的真实 partyId）')
    const party = registry.cases.getParty(requestingParty)
    if (!party || party.caseId !== caseId)
      throw new NamedApiError('not_found', `requestingParty 不是本案真实 partyId：${requestingParty}`, 404)
    const roleLabel = `${party.role ?? ''} ${party.roleLabel ?? ''} ${party.name ?? ''}`
    if (!(String(party.role ?? '').includes('OPPOSING') || /被告/.test(roleLabel)))
      throw sheetInvalid(`反诉的提出方须为被告（本案对抗结构中的对方当事人），${requestingParty} 实为 ${JSON.stringify(party.role ?? party.name ?? '')}`)
    const handling = String(counterattack.handling ?? '').trim()
    if (!handling) throw sheetInvalid('需要 handling（处理路径：本案反诉/另案，及费用与期限）')
    const note = String(counterattack.note ?? '').slice(0, 400)
    db.exec('BEGIN IMMEDIATE')
    let result
    try {
      const sheet = loadSheet(db, caseId)
      if (expectedRevision !== sheet.revision)
        throw new NamedApiError('revision_conflict', '底稿已被另一窗口修改，请刷新后核对再保存。', 409, {
          conflict: { current: sheet.revision, submitted: expectedRevision },
        })
      const payload = sheet.payload
      if (!payload.trial_analysis || typeof payload.trial_analysis !== 'object')
        throw new NamedApiError('not_found', '本案尚无攻防分析：先保存 /facts/trial/analysis 再登记反诉', 404)
      const analysis = payload.trial_analysis
      if (!Array.isArray(analysis.counterattacks)) analysis.counterattacks = []
      const duplicate = analysis.counterattacks.some(
        (row) => row && row.kind === kind && String(row.requestingParty ?? '') === requestingParty)
      if (duplicate) {
        result = { ok: true, caseId, revision: sheet.revision, duplicate: true, gap: null }
      } else {
        const entry = {
          track: '反诉',
          kind,
          requestingParty,
          requestingPartyName: String(party.name ?? ''),
          handling,
          ...(note ? { note } : {}),
          registeredBy: actor,
          at: now(),
        }
        analysis.counterattacks.push(entry)
        const revision = writeSheet(db, caseId, undefined, payload)
        registry.cases.appendAudit('facts.counterattack', caseId, { kind, requestingParty, revision, actor })
        const hasPart = Array.isArray(analysis.parts) && analysis.parts.some(
          (part) => part && part.track === '反诉' && String(part.partyId ?? part.requestingParty ?? '') === requestingParty)
        result = {
          ok: true,
          caseId,
          revision,
          counterattack: entry,
          gap: hasPart ? null : {
            code: 'counterattack_part_missing',
            message: `已登记反诉（提出方 ${party.name ?? requestingParty}），但分析 parts[] 中尚无 track=反诉 且提出方为该 partyId 的对抗部分：对抗图还没有反诉行组，请为反诉另起一个对抗部分（否则反诉不上图）。`,
          },
        }
      }
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    db.exec('COMMIT')
    return result
  }

  /** 争点 ID：I001 起，永不回收；与事实 FID / 证明目的 ID 分 namespace（A0942：
   * issueID 与证明目的 ID 分开，不用 FID 位）。 */
  function nextIssueId(payload) {
    let max = 0
    for (const issue of payload.issues ?? []) {
      const matched = /^I(\d+)$/.exec(String(issue?.issueId ?? ''))
      if (matched) max = Math.max(max, Number(matched[1]))
    }
    return `I${String(max + 1).padStart(3, '0')}`
  }

  /** 争点规范化：封闭枚举 + 真实引用（partyId 须为本案当事人、factRef 须为底稿 FID
   * 且非墓碑）。仅一方主张时不得确认为定论（A0942：不得把对方未出现主张当无争议）。 */
  function normalizeIssue(payload, caseId, input, existing) {
    const level = String(input.level ?? existing?.level ?? '').trim()
    if (!ISSUE_LEVELS.includes(level)) throw sheetInvalid(`level 须在 core/secondary/background 内，实为 ${JSON.stringify(input.level)}`)
    const kind = String(input.kind ?? existing?.kind ?? '').trim()
    if (!ISSUE_KINDS.includes(kind)) throw sheetInvalid(`kind 须在 fact/legal/mixed 内，实为 ${JSON.stringify(input.kind)}`)
    const title = String(input.title ?? existing?.title ?? '').trim()
    if (!title) throw sheetInvalid('需要 title（疑问式争点标题）')
    if ([...title].length > 80) throw sheetInvalid('title 超 80 字，请精简')
    const partyClaims = Array.isArray(input.partyClaims) ? input.partyClaims : (existing?.partyClaims ?? [])
    const seenParties = new Set()
    for (const claimRow of partyClaims) {
      if (!claimRow || typeof claimRow !== 'object') throw sheetInvalid('partyClaims 项必须是对象')
      const partyId = String(claimRow.partyId ?? '').trim()
      if (!partyId) throw sheetInvalid('partyClaims 项需要 partyId')
      if (!seenParties.has(partyId)) seenParties.add(partyId)
      if (!claimRow.claim || !String(claimRow.claim).trim()) throw sheetInvalid(`partyClaims[${partyId}] 需要 claim（该方主张原文）`)
      const party = registry.cases.getParty(partyId)
      if (!party || party.caseId !== caseId)
        throw new NamedApiError('not_found', `partyClaims 的 partyId 不是本案真实 partyId：${partyId}`, 404)
    }
    const factRefs = Array.isArray(input.factRefs) ? input.factRefs : (existing?.factRefs ?? [])
    for (const fid of factRefs) {
      const fact = payload.facts.find((row) => row.fid === String(fid))
      if (!fact) throw sheetInvalid(`factRef 指向不存在的 FID：${fid}（合并不悬空 FID）`)
      if (fact.deleted) throw sheetInvalid(`factRef 指向已删除墓碑 ${fid}：请先恢复该事实或改引其替代事实`)
    }
    const stringList = (value, fallback) => (Array.isArray(value) ? value.map((row) => String(row).trim()).filter(Boolean) : fallback ?? [])
    // 模型建议（source='model' 或 candidate=true）一律落 pending_review：模型只出候选。
    const isCandidate = input.candidate === true || String(input.source ?? '') === 'model'
    const status = String((isCandidate ? 'pending_review' : (input.status ?? existing?.status ?? 'open'))).trim()
    if (!ISSUE_STATUSES.includes(status)) throw sheetInvalid(`status 须在 open/pending_review/confirmed 内，实为 ${JSON.stringify(status)}`)
    const singleSided = seenParties.size < 2
    if (status === 'confirmed' && singleSided)
      throw sheetInvalid('仅一方材料/主张不得确认为定论（不得把对方未出现主张当无争议）：请保持待核（pending_review），待对方主张或材料补齐后由律师复核')
    if (singleSided && String(input.dispute ?? existing?.dispute ?? '').includes('无争议'))
      throw sheetInvalid('仅一方材料不得标无争议：对方主张未出现，只能存疑待核')
    return {
      issueId: existing?.issueId ?? nextIssueId(payload),
      level,
      kind,
      title,
      partyClaims: partyClaims.map((row) => ({
        partyId: String(row.partyId).trim(),
        claim: String(row.claim).slice(0, 400),
        sourceRefs: stringList(row.sourceRefs),
      })),
      factRefs: [...new Set(factRefs.map((row) => String(row)))],
      evidenceRefs: stringList(input.evidenceRefs, existing?.evidenceRefs),
      specRefs: stringList(input.specRefs, existing?.specRefs),
      status,
      ...(singleSided ? { review: 'single_sided_material' } : {}),
      ...(input.candidate || input.source === 'model'
        ? { candidate: { source: String(input.source ?? 'model').slice(0, 40), suggestedAt: now() } }
        : {}),
      updatedAt: now(),
      updatedBy: input.updatedBy ?? existing?.updatedBy ?? '',
    }
  }

  /** GET /facts/trial/issues：争点主档列表。basisRevision 落后于底稿当前版本的争点
   * 标 stale（新材料/主张更新使相关争点待复核），由律师保留原题/改题/合并后再确认。 */
  function listIssues(caseId, query = {}) {
    const sheet = loadSheet(db, caseId)
    const revision = sheet.revision
    let issues = (Array.isArray(sheet.payload.issues) ? sheet.payload.issues : []).map((issue) => ({
      ...issue,
      stale: Number(issue.basisRevision ?? 0) < revision,
      mergedFrom: (Array.isArray(sheet.payload.issues) ? sheet.payload.issues : [])
        .filter((row) => row.mergedInto === issue.issueId).map((row) => row.issueId),
    }))
    const status = String(query.status ?? '').trim()
    if (status) issues = issues.filter((issue) => issue.status === status)
    const level = String(query.level ?? '').trim()
    if (level) issues = issues.filter((issue) => issue.level === level)
    if (String(query.stale ?? '').trim() === 'true') issues = issues.filter((issue) => issue.stale)
    const counts = { total: issues.length, byLevel: {}, byStatus: {}, stale: 0 }
    for (const issue of issues) {
      counts.byLevel[issue.level] = (counts.byLevel[issue.level] ?? 0) + 1
      counts.byStatus[issue.status] = (counts.byStatus[issue.status] ?? 0) + 1
      if (issue.stale) counts.stale += 1
    }
    return { ok: true, caseId, revision, issues, counts }
  }

  /** POST /facts/trial/issues：争点主档写入（upsert / merge / 改题）。
   * 模型建议（source='model' 或 candidate=true）一律落 pending_review 候选，
   * 律师显式确认（status='confirmed'）才成定论；合并只并引用集合，不悬空 FID。 */
  function saveIssue(caseId, input, actor = 'local operator') {
    const expectedRevision = input.expectedRevision
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) throw sheetInvalid('需要 expectedRevision（底稿版本号）')
    db.exec('BEGIN IMMEDIATE')
    let result
    try {
      const sheet = loadSheet(db, caseId)
      if (expectedRevision !== sheet.revision)
        throw new NamedApiError('revision_conflict', '底稿已被另一窗口修改，请刷新后核对再保存。', 409, {
          conflict: { current: sheet.revision, submitted: expectedRevision },
        })
      const payload = sheet.payload
      if (!Array.isArray(payload.issues)) payload.issues = []
      if (input.action === 'merge') {
        const targetId = String(input.issueId ?? '').trim()
        const target = payload.issues.find((row) => row.issueId === targetId)
        if (!target) throw new NamedApiError('not_found', `目标争点不存在：${targetId}`, 404)
        const sourceIds = Array.isArray(input.mergeIssueIds) ? input.mergeIssueIds.map((row) => String(row).trim()) : []
        if (!sourceIds.length) throw sheetInvalid('merge 需要 mergeIssueIds（并入方 issueId 数组）')
        const sources = []
        for (const sourceId of sourceIds) {
          if (sourceId === targetId) throw sheetInvalid('不能把争点并进它自己')
          const source = payload.issues.find((row) => row.issueId === sourceId)
          if (!source) throw new NamedApiError('not_found', `并入方争点不存在：${sourceId}`, 404)
          if (source.mergedInto) throw sheetInvalid(`争点 ${sourceId} 已并入 ${source.mergedInto}，不可重复合并`)
          sources.push(source)
        }
        const byParty = new Map((target.partyClaims ?? []).map((row) => [row.partyId, { ...row, sourceRefs: [...(row.sourceRefs ?? [])] }]))
        for (const source of sources) {
          for (const row of source.partyClaims ?? []) {
            const merged = byParty.get(row.partyId)
            if (!merged) byParty.set(row.partyId, { ...row, sourceRefs: [...(row.sourceRefs ?? [])] })
            else for (const ref of row.sourceRefs ?? []) if (!merged.sourceRefs.includes(ref)) merged.sourceRefs.push(ref)
          }
          for (const key of ['factRefs', 'evidenceRefs', 'specRefs']) {
            const merged = new Set([...(target[key] ?? []), ...(source[key] ?? [])])
            target[key] = [...merged]
          }
        }
        target.partyClaims = [...byParty.values()]
        if (input.newTitle !== undefined && String(input.newTitle).trim()) target.title = String(input.newTitle).trim().slice(0, 80)
        const singleSided = new Set(target.partyClaims.map((row) => row.partyId)).size < 2
        if (singleSided && target.status === 'confirmed') target.status = 'pending_review'
        if (singleSided) target.review = 'single_sided_material'
        target.updatedAt = now()
        target.updatedBy = actor
        for (const source of sources) {
          source.mergedInto = targetId
          source.mergedAt = now()
        }
        const revision = writeSheet(db, caseId, undefined, payload)
        target.basisRevision = revision
        registry.cases.appendAudit('facts.issue_merge', caseId, { target: targetId, sources: sourceIds, revision, actor })
        result = { ok: true, caseId, revision, issue: target, mergedFrom: sourceIds }
      } else {
        // 争点字段接受平铺或 {issue:{…}} 两种形状（客户端/探针用嵌套，工具面用平铺）。
        const issueInput = input.issue && typeof input.issue === 'object' ? input.issue : input
        const issueId = String(input.issueId ?? issueInput.issueId ?? '').trim()
        const existing = issueId ? payload.issues.find((row) => row.issueId === issueId) : null
        if (issueId && !existing) throw new NamedApiError('not_found', `争点不存在：${issueId}`, 404)
        const issue = normalizeIssue(payload, caseId, { ...issueInput, updatedBy: actor }, existing)
        issue.updatedBy = actor
        if (issue.status === 'confirmed') {
          issue.confirmedAt = now()
          issue.confirmedBy = actor
        }
        if (existing) Object.assign(existing, issue)
        else payload.issues.push(issue)
        const revision = writeSheet(db, caseId, undefined, payload)
        issue.basisRevision = revision
        if (existing) existing.basisRevision = revision
        registry.cases.appendAudit('facts.issue_save', caseId, { issueId: issue.issueId, status: issue.status, revision, actor })
        result = { ok: true, caseId, revision, issue, created: !existing }
      }
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
    db.exec('COMMIT')
    return result
  }

  // ── /facts/trial/* 路由：同一路径 GET+POST 一次注册（exact 路由不允许重复 path），
  // 本地 helper 与上方 route() 同形，另把 method 传进 handler 供 GET/POST 分支。 ──
  const routeTrial = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      const json = (body, status = 200) => new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      })
      try {
        return await registry.access.asActor(request.signal, async (principal) => {
          const post = request.method === 'POST'
          const input = post ? await request.json() : Object.fromEntries(new URL(request.url).searchParams)
          const caseId = String(input?.caseId ?? '').trim()
          if (!caseId || /[\\/\0]/.test(caseId)) throw sheetInvalid('需要合法的 caseId')
          await registry.access.must(caseId, post ? 'edit' : 'view')
          const data = await handler(input, { caseId, actor: principal, headers: request.headers, signal: request.signal, method: request.method })
          return data instanceof Response ? data : json(data)
        })
      } catch (error) {
        if (error instanceof NamedApiError)
          return json({ ok: false, code: error.code, error: error.message, ...(error.extra ?? {}) }, error.status)
        return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
      }
    },
  }), `juscite-cases: /api/juscite-cases${path}`)

  routeTrial('/facts/trial/analysis', ['GET', 'HEAD', 'POST'], async (input, { caseId, actor, method }) => {
    if (method === 'POST') return saveTrialAnalysis(caseId, input, actor?.principalId ?? 'local operator')
    return { ok: true, ...getTrialAnalysis(caseId) }
  })
  routeTrial('/facts/trial/counterattacks', ['POST'], async (input, { caseId, actor }) =>
    registerCounterattack(caseId, input, actor?.principalId ?? 'local operator'))
  routeTrial('/facts/trial/issues', ['GET', 'HEAD', 'POST'], async (input, { caseId, actor, method }) => {
    if (method === 'POST') return saveIssue(caseId, input, actor?.principalId ?? 'local operator')
    return listIssues(caseId, input)
  })

  // ── 工具面 ──
  ctx.tools.register(defineTool({
    name: 'facts_read',
    description: '读取案件事实底稿：FID 事实清单、来源锚、墓碑、成对留痕与三摘要。用户问「本案事实底稿」「事实清单」时使用。',
    parameters: { case_id: { type: 'string', required: true, description: '案件 id.' } },
    async execute(args, exec) {
      return registry.access.asActor(exec?.signal, async () => {
        await registry.access.must(String(args?.case_id ?? ''), 'view')
        return getFactSheet(String(args?.case_id ?? ''))
      })
    },
  }))
  ctx.tools.register(defineTool({
    name: 'facts_write',
    description: '写入案件事实底稿：增删改事实、记录律师成对决定、重排显示序号（FID 只增不回收，删除留墓碑）。',
    parameters: {
      case_id: { type: 'string', required: true, description: '案件 id.' },
      expectedRevision: { type: 'integer', required: true, description: '底稿当前版本号.' },
      operations: { type: 'array', description: 'add/update/delete/restore/reorder 操作数组.' },
    },
    async execute(args, exec) {
      return registry.access.asActor(exec?.signal, async () => {
        await registry.access.must(String(args?.case_id ?? ''), 'edit')
        return saveFactSheet(String(args?.case_id ?? ''), {
          expectedRevision: args?.expectedRevision,
          operations: args?.operations,
        }, 'assistant')
      })
    },
  }))

  return {
    getFactSheet, saveFactSheet, addFactSource, exportSnapshot, computeDigests, checkCasefile,
    // P07-W04：trial_analysis / issues 读写面（路由见 /facts/trial/*）。
    saveTrialAnalysis, getTrialAnalysis, registerCounterattack, listIssues, saveIssue,
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// P09-W51（A0798 / A0794）：事实底稿的判断三标、决定性要件≤2、三栏主图输入
// 与封闭动词/定性词文本检查。只读现 cases 同库 case_fact_sheets（loadSheet），
// 不复制正文、不另建事实库；颜色只作视觉标记，不证事实。
// ═══════════════════════════════════════════════════════════════════════════

/** 单条判断规范化：三标 + 来源引用逐条输出；缺省一律明确 unknown，不编造。
 * 输出键含施工单指定的 {claimId, stance, confidenceTier, sourceRef, direction,
 * amountClass, dateClass}；claimId 与 P09-W05 对齐为 `claim:<fid>`。 */
export function normalizeClaim(fact) {
  const f = fact || {}
  const fid = String(f.fid ?? '')
  const tier = CONFIDENCE_TIERS.includes(f.confidenceTier) ? f.confidenceTier : 'unknown'
  const visual = TIER_VISUAL[tier] || TIER_VISUAL.unknown
  const sourceRef = typeof f.sourceRef === 'string' ? f.sourceRef.trim() : ''
  return {
    claimId: `claim:${fid}`,
    fid,
    item: typeof f.item === 'string' ? f.item : '',
    group: claimStr(f.group, 80) || claimStr(f.issue, 80) || '未分组',
    stance: CLAIM_STANCES.includes(f.stance) ? f.stance : 'unknown',
    confidenceTier: tier,
    sourceRef,
    direction: CLAIM_DIRECTIONS.includes(f.direction) ? f.direction : 'unknown',
    amountClass: claimStr(f.amountClass, 80) || 'unknown',
    dateClass: claimStr(f.dateClass, 80) || claimStr(f.dateCertainty, 40) || 'unknown',
    confLaw: CONFIDENCE_LEVELS.includes(f.confLaw) ? f.confLaw : 'unknown',
    confEvid: CONFIDENCE_LEVELS.includes(f.confEvid) ? f.confEvid : 'unknown',
    decisive: claimBool(f.decisive),
    sourceGap: !sourceRef,
    visual: {
      color: visual.color,
      sourceCardType: visual.sourceCardType,
      provesFact: false,
      effect: 'visual-marker-only',
      note: '颜色只作视觉标记，不标事实已证；法律判断来源/置信由人核，未确认不出胜率或确定结论',
    },
  }
}

/** 列出底稿判断（只读同一份 facts 数组；不复制正文）。返回 claims/groups/violations/
 * excluded：分组内决定性要件 >2 具名报 violation；缺来源引用的判断标 sourceGap 不进图。 */
export function listClaims(input, options = {}) {
  const all = (Array.isArray(input) ? input : input?.facts ?? [])
    .filter((f) => f && !f.deleted)
    .map((f, i) => ({ f, i }))
    .sort((a, b) => ((a.f.displayOrder ?? a.i + 1) - (b.f.displayOrder ?? b.i + 1)) || (a.i - b.i))
    .map(({ f }) => f)
  let claims = all.map(normalizeClaim)
  const only = options.only ?? options.claimId
  if (only) {
    const key = String(only)
    claims = claims.filter((c) => c.claimId === key || c.fid === key.replace(/^claim:/, ''))
  }
  const groups = new Map()
  for (const c of claims) {
    if (!groups.has(c.group)) groups.set(c.group, { group: c.group, total: 0, decisive: 0, decisiveIds: [], claimIds: [] })
    const g = groups.get(c.group)
    g.total += 1
    g.claimIds.push(c.claimId)
    if (c.decisive) {
      g.decisive += 1
      g.decisiveIds.push(c.claimId)
    }
  }
  const groupRows = [...groups.values()].map((g) => ({
    ...g, limit: DECISIVE_LIMIT, over: g.decisive > DECISIVE_LIMIT,
    color: g.decisive > DECISIVE_LIMIT ? '#991B1B' : '#4B5563',
  }))
  const violations = []
  for (const g of groupRows) {
    if (!g.over) continue
    violations.push({
      code: 'decisive_limit_exceeded', group: g.group, decisive: g.decisive, limit: DECISIVE_LIMIT,
      ids: g.decisiveIds,
      message: `分组「${g.group}」决定性要件 ${g.decisive} 条 > ${DECISIVE_LIMIT}（${g.decisiveIds.join('、')}）：具名拒绝出图，`
        + `请律师先裁剪到至多 ${DECISIVE_LIMIT} 项（不静默截断）。`,
    })
  }
  const excluded = claims.filter((c) => c.sourceGap).map((c) => ({
    claimId: c.claimId, fid: c.fid, item: c.item, reason: 'source_missing',
    message: `判断 ${c.claimId} 缺来源引用，不上图；请在底稿对应行补来源引用（底稿行已标缺口）`,
  }))
  return { claims, groups: groupRows, violations, excluded }
}

const SRC_DEFAULT = { claim: '起诉状', response: '答辩状', counter: '代理意见', second: '质证意见' }
const CARD_BLANKS = new Set(['—', '', '（无书面记载）'])
const RESPONSE_CLASSES = ['否认', '权利障碍', '权利消灭', '权利受制抗辩权']
const PROSPECTS = ['低', '中', '高', '存疑', '待定']

function claimElementEmphasis(el, cb) {
  const dependent = (cb.norm_type === '辅助规范' || String(cb.concurrence || '').includes('不独立存在'))
    && el.independent_defense !== true
  return el.dispute === '有争议待证' && el.burden === '提出请求的一方'
    && ['低', '存疑'].includes(el.prospect) && !dependent
}

/** 事实底稿判断 → to_figure 输入矩阵（同 check_claims/casefile 骨架）。
 * 只读判断与来源引用：缺来源引用的判断不上图（列 excluded）；某分组决定性 >2 具名
 * 拒绝（decisive_limit_exceeded），不静默截断；每组只把本要件自己的 claim_basis /
 * independent_defense 交给几何层（辅助规范不误跨项）。强调 flags 与 scattered 一次算好
 * 随矩阵下发（emphasis/scattered），出表与出图消费同一份。 */
export function underlying(input, options = {}) {
  const payload = Array.isArray(input) ? { facts: input } : input || {}
  const facts = (payload.facts ?? []).filter((f) => f && !f.deleted)
    .map((f, i) => ({ f, i }))
    .sort((a, b) => ((a.f.displayOrder ?? a.i + 1) - (b.f.displayOrder ?? b.i + 1)) || (a.i - b.i))
    .map(({ f }) => f)
  const list = listClaims({ facts }, options)
  if (list.violations.length) {
    const first = list.violations[0]
    throw new NamedApiError('decisive_limit_exceeded', first.message, 400, { violation: first, violations: list.violations })
  }
  const rawByFid = new Map(facts.map((f) => [f.fid, f]))
  const included = list.claims.filter((c) => !c.sourceGap)
  const excluded = list.excluded
  const grouped = new Map()
  for (const c of included) {
    if (!grouped.has(c.group)) grouped.set(c.group, [])
    grouped.get(c.group).push(c)
  }
  const parts = []
  const emphasis = {}
  const usedDocs = new Set()
  const blankDocs = new Set()
  let pNo = 0
  for (const [group, members] of grouped) {
    pNo += 1
    const part = { label: `P${pNo}·${group}`, track: options.track || '本诉', summary: '', claim_bases: [] }
    const cbMap = new Map()
    let eNo = 0
    for (const c of members) {
      eNo += 1
      const raw = rawByFid.get(c.fid) || {}
      const id = `P${pNo}-${eNo}`
      const burden = c.stance === 'claim' ? '提出请求的一方' : c.stance === 'defend' ? '抗辩的一方' : 'unknown'
      const prospect = PROSPECTS.includes(raw.prospect) ? raw.prospect
        : c.confidenceTier === 'critical' ? '低' : c.confidenceTier === 'normal' ? '中'
          : c.confidenceTier === 'context' ? '高' : '待定'
      const text = typeof raw.text === 'string' ? raw.text : ''
      const claimText = typeof raw.claim === 'string' && raw.claim.trim() ? raw.claim : (text || c.item || c.fid)
      const cbSpec = {
        basis: claimStr(raw.basis, 200) || '（待律师补：请求权基础）',
        norm_type: ['主要规范', '辅助规范'].includes(raw.normType) ? raw.normType : '主要规范',
        verify: claimStr(raw.verify, 80) || '【待核验】',
        concurrence: claimStr(raw.concurrence, 120) || '无竞合',
        recharacterization_risk: claimStr(raw.recharacterizationRisk, 200) || '（待律师填：法院另作定性的风险）',
      }
      const cbKey = JSON.stringify(cbSpec)
      if (!cbMap.has(cbKey)) {
        cbMap.set(cbKey, { ...cbSpec, elements: [] })
        part.claim_bases.push(cbMap.get(cbKey))
      }
      const cb = cbMap.get(cbKey)
      const el = {
        id,
        name: c.item || c.fid,
        layer: claimStr(raw.layer, 40) || '显性要件',
        kind: claimStr(raw.kind, 40) || '权利发生',
        burden,
        standard: claimStr(raw.standard, 80) || '高度盖然性',
        dispute: raw.dispute === '无争议' ? '无争议' : '有争议待证',
        facts: typeof raw.facts === 'string' && raw.facts.trim() ? raw.facts : (text || c.item || c.fid),
        claim: claimText,
        response: typeof raw.response === 'string' && raw.response ? raw.response : '—',
        response_class: RESPONSE_CLASSES.includes(raw.responseClass) ? raw.responseClass : '—',
        counter: typeof raw.counter === 'string' && raw.counter ? raw.counter : '—',
        second: typeof raw.second === 'string' && raw.second ? raw.second : '—',
        second_class: RESPONSE_CLASSES.includes(raw.secondClass) ? raw.secondClass : '—',
        st_plaintiff: claimStr(raw.stPlaintiff, 60) || '—',
        st_defendant: claimStr(raw.stDefendant, 60) || '—',
        st_replik: claimStr(raw.stReplik, 60) || '—',
        st_duplik: claimStr(raw.stDuplik, 60) || '—',
        gap: claimStr(raw.gap, 60) || '—',
        self_defeat: claimStr(raw.selfDefeat, 60) || '—',
        triage: claimStr(raw.triage, 80) || '—',
        issue_kind: claimStr(raw.issueKind, 60) || '—',
        evidence: claimStr(raw.evidence, 120) || '—',
        prospect,
        decisive: c.decisive ? '是' : '否',
        conf_law: c.confLaw,
        conf_evid: c.confEvid,
        source: c.sourceRef || 'unknown',
        todo: claimStr(raw.todo, 200) || (c.decisive ? '待律师补：待补材料与核验' : '—'),
        figure_ref: claimStr(raw.figureRef, 80) || '',
        court_standard: claimStr(raw.courtStandard, 600) || '（待律师填：法院审理标准）',
        direction: c.direction,
        burden_conclusion: claimStr(raw.burdenConclusion, 400)
          || (c.decisive ? '该要件事实若维持真伪不明，由负客观证明责任的一方就此承担不利后果（请律师确认负担方）。' : ''),
        independent_defense: raw.independentDefense === true,
        ...(raw.src && typeof raw.src === 'object' ? { src: raw.src } : {}),
      }
      cb.elements.push(el)
      emphasis[id] = claimElementEmphasis(el, cb)
      for (const key of ['claim', 'response', 'counter', 'second']) {
        const srcName = (raw.src && typeof raw.src === 'object' && raw.src[key]) || SRC_DEFAULT[key]
        if (CARD_BLANKS.has(String(el[key] ?? '').trim())) blankDocs.add(srcName)
        else usedDocs.add(srcName)
      }
    }
    parts.push(part)
  }
  const scattered = Object.values(emphasis).filter(Boolean).length > DECISIVE_LIMIT
  const obtained = Array.isArray(options.scope?.obtained) ? options.scope.obtained : [...usedDocs]
  const notObtained = Array.isArray(options.scope?.not_obtained)
    ? options.scope.not_obtained : [...blankDocs].filter((n) => !usedDocs.has(n))
  const stanceVotes = included.map((c) => c.stance)
  const caseStance = options.stance || (stanceVotes.filter((s) => s === 'defend').length > stanceVotes.filter((s) => s === 'claim').length ? '被告向' : '原告向')
  return {
    case: {
      title: '庭审对抗分析表　·　' + (options.caseTitle || `${options.caseId || '未命名案件'} 事实底稿对抗推演`),
      triage: options.triage || '（待律师填：初步研判）',
      stance: caseStance,
      procedural: {
        jurisdiction: options.procedural?.jurisdiction || '（待律师填：管辖审查）',
        parties: options.procedural?.parties || '（待律师填：主体审查）',
        res_judicata: options.procedural?.res_judicata || '（待律师填：重复起诉审查）',
      },
    },
    claims: [],
    parts,
    scope: { obtained, not_obtained: notObtained, maturity: ['L0', 'L1', 'L2', 'L3'].includes(options.maturity) ? options.maturity : 'L2', note: '' },
    emphasis,
    scattered,
    meta: {
      schema: 'trial-confrontation/underlying@1', caseId: options.caseId ?? null,
      included: included.map((c) => c.claimId), excluded,
      groups: list.groups, note: '颜色只作视觉标记，不证事实；图不替代律师判断，未确认不出胜率或确定结论。',
    },
  }
}

/** A0794：facts 文本另跑 check_facts（verbs/ban 表）。表外动词/标题超 15 字/含 ban
 * 定性词逐条报出，带具体标题、原句与词表项；只施加于模型撰写标题字段——引文/正文
 * 与书名号《合同名》中的合法词保留（不施加原文）；本案增词只经调用方显式 extraVerbs
 * （律师增词），不改全局随包词表，模型不能自添；命中/未命中不定法律结论。 */
export function checkFacts(factsInput, options = {}) {
  const facts = (Array.isArray(factsInput) ? factsInput : factsInput?.facts ?? []).filter((f) => f && !f.deleted)
  const lists = verbBanLists()
  const extraVerbs = Array.isArray(options.extraVerbs)
    ? [...new Set(options.extraVerbs.filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim()))] : []
  const verbs = [...new Set([...(options.verbs ?? lists.verbs), ...extraVerbs])].sort((a, b) => b.length - a.length)
  const ban = [...new Set(options.ban ?? lists.ban)]
  const violations = []
  for (const fact of facts) {
    const fid = String(fact.fid ?? '')
    const title = String(fact.item ?? fact.title ?? '')
    const sentence = String(fact.text ?? fact.content ?? fact.quote ?? '')
    if (!verbs.length) {
      violations.push({
        group: 'C', code: 'verbs_unavailable', fid, title, sentence,
        message: `动词封闭表不可用（references/verbs.json 未找到），fail-closed 拒绝：「${title}」（原句：${sentence.slice(0, 80)}）`,
      })
      continue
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
    const titleNoBook = title.replace(/《[^》]*》/g, '')
    const hit = ban.filter((w) => titleNoBook.includes(w))
    if (hit.length) {
      violations.push({
        group: 'C', code: 'qualifier_in_title', fid, title, sentence, words: hit, table: ban,
        message: `事项标题含定性词 ${JSON.stringify(hit)}：「${title}」（原句：${sentence.slice(0, 80)}）；`
          + `词表项 ${hit.join('、')} 仅作写作约束，命中/未命中不证明事件类型或证据真伪，仍待律师核实`,
      })
    }
  }
  const quotedLegal = []
  for (const fact of facts) {
    const title = String(fact.item ?? '')
    for (const m of title.matchAll(/《([^》]+)》/g)) {
      const hit = ban.filter((w) => m[1].includes(w))
      if (hit.length) quotedLegal.push({ fid: fact.fid, contractName: m[0], keptWords: hit })
    }
  }
  return {
    ok: violations.length === 0, schema: 'check_facts/1', violations,
    verbs, banWords: ban, extraVerbs, quotedLegal,
    globalTableMutated: false,
    note: '机械检查只查封闭词表/标题长度与定性词，不判法律结论；原文与合同名逐字保留；'
      + '命中/未命中不证明事件类型或证据真伪，仍待律师核实。',
    legalConclusion: null,
  }
}

/** P09-W51：事实底稿判断服务（复用 registry.cases.db 同库 case_fact_sheets，不另建库）。 */
export class FactsService {
  constructor(registry, db = registry.cases.db) {
    this.registry = registry
    this.db = db
    this.closed = false
  }
  close() {
    this.closed = true
  }
  assertOpen() {
    if (this.closed) throw new NamedApiError('facts_service_closed', '事实底稿服务已关闭', 503)
  }
  sheet(caseId) {
    this.assertOpen()
    return loadSheet(this.db, caseId)
  }
  revision(caseId) {
    return this.sheet(caseId).revision
  }
  claimsFor(caseId, options = {}) {
    const sheet = this.sheet(caseId)
    const payload = { facts: sheet.payload.facts }
    const list = listClaims(payload, options)
    let trialInput = null
    let rejection = null
    if (list.violations.length) {
      rejection = { code: 'decisive_limit_exceeded', message: list.violations[0].message, violations: list.violations }
    } else {
      try {
        trialInput = underlying(payload, { caseId, ...options })
      } catch (error) {
        rejection = { code: error.code || 'trial_input_failed', message: error.message }
      }
    }
    return {
      revision: sheet.revision, ...list, trialInput, rejection,
      checkFacts: checkFacts(payload.facts, options),
    }
  }
  claim(caseId, claimId) {
    const sheet = this.sheet(caseId)
    const key = String(claimId ?? '')
    const fact = (sheet.payload.facts ?? []).find((f) => !f.deleted
      && (f.fid === key || `claim:${f.fid}` === key))
    if (!fact) throw new NamedApiError('not_found', `判断不存在：${key}`, 404)
    return normalizeClaim(fact)
  }
  underlying(caseId, options = {}) {
    const sheet = this.sheet(caseId)
    return underlying({ facts: sheet.payload.facts }, { caseId, ...options })
  }
}

export function createFactsService(registry, db) {
  return new FactsService(registry, db)
}

function mountFactClaimRoute(ctx, registry, path, methods, handler) {
  return ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases${path}`,
    methods,
    requestBody: 'buffered',
    fetch: async (request) => {
      const json = (body, status = 200) => new Response(JSON.stringify(body), {
        status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      })
      try {
        return await registry.access.asActor(request.signal, async (principal) => {
          const input = Object.fromEntries(new URL(request.url).searchParams)
          const caseId = String(input.caseId ?? '').trim()
          if (!caseId || /[\\/\0]/.test(caseId)) throw sheetInvalid('需要合法的 caseId')
          await registry.access.must(caseId, 'view')
          const data = await handler(input, { caseId, actor: principal })
          return data instanceof Response ? data : json(data)
        })
      } catch (error) {
        if (error instanceof NamedApiError)
          return json({ ok: false, code: error.code, error: error.message, ...(error.extra ?? {}) }, error.status)
        return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
      }
    },
  }), `juscite-cases: /api/juscite-cases${path}`)
}

/** 两条只读判断路由（不加写路由）：
 *  GET /api/juscite-cases/facts/claims?caseId=…               判断列表（三标/分组计数/拒绝与缺口）
 *  GET /api/juscite-cases/facts/claims/item?caseId=…&id=claim:F001  单条判断
 * （exact Fetch 路由不接受路径参数 `:id`，按本仓现 route 风格用 /item?id= 承接。） */
export function mountFactClaims(ctx, registry, service = createFactsService(registry)) {
  mountFactClaimRoute(ctx, registry, '/facts/claims', ['GET', 'HEAD'], async (input, { caseId }) => {
    if (input.id || input.claimId) {
      const claim = service.claim(caseId, input.id || input.claimId)
      return { ok: true, caseId, revision: service.revision(caseId), claim }
    }
    return { ok: true, caseId, ...service.claimsFor(caseId) }
  })
  mountFactClaimRoute(ctx, registry, '/facts/claims/item', ['GET', 'HEAD'], async (input, { caseId }) => {
    if (!input.id && !input.claimId) throw sheetInvalid('需要 id（如 claim:F001）')
    return { ok: true, caseId, revision: service.revision(caseId), claim: service.claim(caseId, input.id || input.claimId) }
  })
  return service
}
