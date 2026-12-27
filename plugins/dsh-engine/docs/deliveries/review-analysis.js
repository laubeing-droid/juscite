// P04-W10（A0083/A0146）+ P04-W12（A0644）：红线归约、意见书分组与八阶段成稿质量审查纯函数。
import { str } from '../shared/utils.js'

const COSMETIC_RAW_TYPES = new Set(['format', 'rPr', 'pPr', 'tblPr', 'moveMark', 'moveMarkRange', 'style'])
const EFFECT_MATCHERS = [
  { effect: 'risk', pattern: /(indemnif|liabilit|warrant|保险|赔偿|责任|保证|知识产权|intellectual|termination|终止|独占|exclusiv|违约金)/i },
  { effect: 'number', pattern: /(上限|封顶|免赔|金额|期限|天数|工作日|日内|通知期|补救期|存续|cure|survival|cap|basket|threshold)/i },
  { effect: 'definition', pattern: /(定义|系指|指：|是指|含义|应解释为|definition|shall mean|refers to)/i },
  { effect: 'directionality', pattern: /(双方|互相|相互|彼此|mutual|each party|equally)/i },
  { effect: 'procedural', pattern: /(通知|送达|管辖|法律适用|适用法律|转让|份数|副本|争议解决|仲裁|诉讼|counterparts|order of precedence)/i },
]
const EFFECT_TITLES = { risk: '风险分配', number: '数字或期限', definition: '定义范围', directionality: '单向改双向', procedural: '程序事项' }
const EFFECT_ACCEPTED = {
  risk: '该改动若被接受将改变风险承担条款的效力', number: '该改动若被接受将改变数字/期限值',
  definition: '该改动若被接受将改变定义覆盖范围并及于全部使用处', directionality: '该改动若被接受将改变权利义务方向',
  procedural: '该改动若被接受将改变程序性安排',
}
const effectOfPositionKey = (key, fallback) => /^(risk|number|definition|directionality|procedural):/.exec(key)?.[1] ?? fallback
const positionTitle = effect => EFFECT_TITLES[effect] ?? '待归类（保守归程序类，请人工复核）'
const effectIfAccepted = effect => EFFECT_ACCEPTED[effect] ?? '该改动若被接受将影响对应条款效力'

export function classifyEffect(text, clauseHint = '') {
  const haystack = `${str(text)}\n${str(clauseHint)}`
  for (const { effect, pattern } of EFFECT_MATCHERS) if (pattern.test(haystack)) return effect
  return 'procedural'
}

export function buildNativeInventory(changeRows = [], nativeReport = []) {
  const rows = Array.isArray(changeRows) ? changeRows : [], items = Array.isArray(nativeReport) ? nativeReport : []
  const statusByChangeId = new Map()
  for (const row of rows) {
    const ids = Array.isArray(row?.changeIds) ? row.changeIds : Array.isArray(row?.change_ids) ? row.change_ids : []
    for (const id of ids) statusByChangeId.set(String(id), row)
  }
  const inventory = [], comments = [], unattached = [], seen = new Set()
  for (const item of items) {
    const id = str(item?.id)
    if (!id) { unattached.push({ reason: '缺 native id', item }); continue }
    if (str(item?.kind).toLowerCase() === 'comment') { comments.push(item); continue }
    if (seen.has(id)) { unattached.push({ reason: `native id 重复：${id}`, item }); continue }
    seen.add(id)
    const rawType = str(item?.kind ?? item?.rawType).toLowerCase() || 'unknown', row = statusByChangeId.get(id)
    const cosmetic = COSMETIC_RAW_TYPES.has(rawType) || (rawType !== 'ins' && rawType !== 'del' && rawType !== 'move')
    inventory.push({
      id, rawType, bucket: cosmetic ? 'cosmetic' : 'text', author: str(item?.author ?? row?.author), date: str(item?.date ?? ''),
      text: typeof item?.text === 'string' ? item.text : '', paragraphIndex: item?.paragraphIndex ?? null,
      nearestClause: str(item?.nearestClause ?? item?.clause), status: str(row?.status ?? item?.status),
      changeSeq: row?.seq ?? null, sourceRevision: item?.revision ?? row?.revision ?? null,
    })
  }
  for (const row of rows) if (str(row?.kind).toLowerCase() === 'comment' || /^批注|comment/i.test(str(row?.reason))) comments.push(row)
  return {
    inventory, comments, unattached,
    textCount: inventory.filter(r => r.bucket === 'text').length,
    cosmeticCount: inventory.filter(r => r.bucket === 'cosmetic').length,
    commentCount: comments.length,
  }
}

export function clusterPositions(inventory = []) {
  const items = Array.isArray(inventory) ? inventory : (inventory?.inventory ?? [])
  const positions = [], byPositionKey = new Map(), cosmetic = [], mechanical = [], seenIds = new Set()
  for (const item of items) {
    if (seenIds.has(item.id)) continue
    seenIds.add(item.id)
    if (item.bucket === 'cosmetic') {
      if (/^(renumber|xref|mechanical)$/i.test(str(item.rawType)) || /机械|renumber|cross-reference/i.test(str(item.nearestClause))) mechanical.push(item)
      else cosmetic.push(item)
      continue
    }
    const effect = classifyEffect(item.text, item.nearestClause), positionKey = str(item.positionKey)
    let position = positionKey ? byPositionKey.get(positionKey) : null
    if (!position) {
      const resolvedEffect = positionKey ? effectOfPositionKey(positionKey, effect) : effect
      position = { positionId: `pos-${positions.length + 1}`, effect: resolvedEffect, title: (positionKey && str(item.positionTitle)) || positionTitle(resolvedEffect), items: [], clauseRefs: new Set() }
      if (positionKey) byPositionKey.set(positionKey, position)
      positions.push(position)
    }
    position.items.push(item.id)
    if (item.nearestClause) position.clauseRefs.add(item.nearestClause)
  }
  return {
    positions: positions.map(p => ({ ...p, clauseRefs: [...p.clauseRefs], editCount: p.items.length })),
    buckets: { cosmetic, mechanical }, textConsumed: positions.reduce((sum, p) => sum + p.items.length, 0),
  }
}

export function reconcileCounts(inventory = [], clusters = null) {
  const items = Array.isArray(inventory) ? inventory : (inventory?.inventory ?? [])
  const clustersOut = clusters ?? clusterPositions(items)
  const total = new Set(items.map(i => i.id)).size
  const consumedIds = new Set(clustersOut.positions.flatMap(p => p.items))
  const bucketIds = new Set([...clustersOut.buckets.cosmetic, ...clustersOut.buckets.mechanical].map(i => i.id))
  const duplicated = items.filter(i => consumedIds.has(i.id) && bucketIds.has(i.id)).map(i => i.id)
  const assigned = new Set([...consumedIds, ...bucketIds])
  const unaccounted = items.filter(i => !assigned.has(i.id)).map(i => i.id)
  return {
    total, consumed: consumedIds.size, cosmetic: clustersOut.buckets.cosmetic.length,
    mechanical: clustersOut.buckets.mechanical.length, unaccounted, duplicated,
    arithmetic: `${total} changes · ${clustersOut.positions.length} positions consuming ${consumedIds.size} · ${clustersOut.buckets.cosmetic.length} cosmetic · ${clustersOut.buckets.mechanical.length} mechanical · ${unaccounted.length} unaccounted`,
  }
}

export function onePageTable(clusters, reconciliation, options = {}) {
  const positions = Array.isArray(clusters) ? clusters : (clusters?.positions ?? [])
  const recon = reconciliation ?? reconcileCounts([], Array.isArray(clusters) ? [] : clusters)
  const inventory = options.inventory ?? [], comments = options.comments ?? []
  const authors = [...new Set(inventory.map(i => i.author).filter(Boolean))]
  const dates = inventory.map(i => i.date).filter(Boolean).sort()
  return {
    complete: recon.unaccounted.length === 0 && recon.duplicated.length === 0,
    arithmetic: recon.arithmetic, unaccounted: recon.unaccounted, duplicated: recon.duplicated,
    rows: positions.map(p => ({
      position: p.positionId, title: p.title, effect: p.effect,
      whatChanges: p.items.map(id => str(inventory.find(r => r.id === id)?.text) || `native ${id}`).join('；').slice(0, 4000),
      clauseRefs: p.clauseRefs, editCount: p.editCount, effectIfAccepted: effectIfAccepted(p.effect), response: '',
    })),
    tail: {
      cosmeticAndMechanical: `${recon.cosmetic} cosmetic · ${recon.mechanical} mechanical`,
      commentsNotReproduced: comments.length,
      authorsAndDateRange: `${authors.join('、') || '（未记作者）'} · ${dates[0] ?? '（未记日期）'} ~ ${dates[dates.length - 1] ?? '（未记日期）'}`,
    },
  }
}

export function natureOf(finding = {}) {
  const nature = str(finding.nature).toLowerCase()
  if (nature === 'substantive' || nature === 'housekeeping') return nature
  return (finding.isDealBreaker === true || str(finding.severity).toLowerCase() === 'high') ? 'substantive' : 'housekeeping'
}

const memoItem = (finding, footnote) => {
  const quote = str(finding.currentLanguage ?? finding.quote), anchor = str(finding.anchor)
  return {
    footnote, clauseName: str(finding.clauseName ?? finding.clause ?? finding.location) || '（未具名条款）',
    sectionReference: str(finding.sectionReference ?? finding.section) || undefined,
    takeaway: str(finding.takeaway ?? finding.summary),
    reason: typeof finding.reason === 'string' ? finding.reason : str(finding.reason ?? finding.summary),
    risk: str(finding.severity ?? finding.risk) || undefined,
    suggestion: str(finding.suggestion ?? finding.replacement) || undefined,
    decision: str(finding.decision) || 'open',
    verification: str(finding.verification ?? finding.sourceStatus) || undefined,
    locate: anchor !== '' ? { anchor, text: quote || undefined } : (quote !== '' ? { text: quote } : undefined),
  }
}

export function buildGroups(findings = [], flags = []) {
  const rows = Array.isArray(findings) ? findings : [], flagRows = Array.isArray(flags) ? flags : []
  if (!rows.length && !flagRows.length) return []
  const substantive = [], housekeeping = []
  rows.forEach((row, i) => { (natureOf(row) === 'substantive' ? substantive : housekeeping).push(memoItem(row, i + 1)) })
  const flagItems = flagRows.map((row, i) => memoItem(row, rows.length + i + 1))
  return [
    { key: 'substantive', title: 'Substantive', tone: 'red', blurb: '重大与高风险修改，先审这组。', items: substantive },
    { key: 'housekeeping', title: 'Housekeeping', tone: 'green', blurb: '常规收紧与低风险清理。', items: housekeeping },
    { key: 'flags', title: 'Flag for discussion', tone: 'yellow', blurb: '已注意但未改动；发出前请确认。', items: flagItems },
  ].filter(g => g.items.length > 0)
}

export function memoToMarkdown(groups, meta = {}) {
  const lines = [`# ${str(meta.title) || 'Review memo'}`, '']
  if (meta.sourceDocumentId) {
    lines.push(`来源文书：${meta.sourceDocumentId}${meta.sourceRevision !== undefined && meta.sourceRevision !== null ? ` @ r${meta.sourceRevision}` : ''}${meta.jobID ? ` · job ${meta.jobID}` : ''}`)
  }
  if (meta.stale) lines.push(`**来源版提示**：${str(meta.stale) || '源文书已有新版本，本意见书出自旧版次，跳转前请核对条款仍在。'}`)
  lines.push('')
  const rows = Array.isArray(groups) ? groups : []
  for (const group of rows) {
    lines.push(`## ${group.title} (${group.items.length})`)
    for (const item of group.items) {
      const section = item.sectionReference ? `（${item.sectionReference}）` : ''
      const anchor = item.locate?.anchor ? `[→${item.locate.anchor}]` : (item.locate?.text ? '[→定位原文]' : '')
      lines.push(`- [${item.footnote}] **${item.clauseName}**${section} ${anchor} ${item.takeaway}`)
      if (item.reason && item.reason !== item.takeaway) lines.push(`  理由：${item.reason}`)
      if (item.risk) lines.push(`  风险：${item.risk}`)
      if (item.suggestion) lines.push(`  建议：${item.suggestion}`)
      lines.push(`  人工决定：${item.decision === 'accepted' ? '接受' : item.decision === 'rejected' ? '否决' : '待决'}`)
      if (item.verification) lines.push(`  来源核验：${item.verification}`)
    }
    lines.push('')
  }
  if (!rows.length) lines.push('（本轮无红线修改且无 flags：纯增量审查，意见书为空。）', '')
  if (meta.verification) lines.push(`来源核验状态：${str(meta.verification)}`)
  if (meta.unreviewedScope) lines.push(`未审范围：${str(meta.unreviewedScope)}`)
  return lines.join('\n').trim() + '\n'
}

export const QUALITY_STAGES = [
  { key: 'context', label: '上下文' }, { key: 'structure', label: '结构' }, { key: 'language', label: '语言' },
  { key: 'internal', label: '内部一致' }, { key: 'external-law', label: '外部法源' }, { key: 'completeness', label: '完整' },
  { key: 'risk', label: '风险' }, { key: 'readiness', label: '就绪' },
]
const QUALITY_HARD_GAPS = new Set(['amount_open', 'missing_signatory', 'stale_law_unverified'])

export function qualityStages(findings, { textOnly = false } = {}) {
  const stages = QUALITY_STAGES.map(s => ({ ...s, findings: [] }))
  const byKey = new Map(stages.map(s => [s.key, s]))
  for (const f of Array.isArray(findings) ? findings : []) {
    const stage = byKey.get(String(f?.stage ?? ''))
    if (!stage) continue
    stage.findings.push({
      severity: ['critical', 'major', 'minor'].includes(f.severity) ? f.severity : 'minor',
      location: String(f.location ?? ''), issue: String(f.issue ?? ''), suggestion: String(f.suggestion ?? ''),
      confidence: ['high', 'medium', 'low'].includes(f.confidence) ? f.confidence : 'medium',
      ...(Array.isArray(f.gaps) && f.gaps.length ? { gaps: f.gaps.map(String) } : {}),
    })
  }
  return { stages, limitations: textOnly ? ['仅文本输入：布局、修订（tracked changes）与元数据（含超链接目标）未检，不构成全量质量通过'] : [] }
}

export function qualityVerdict(stages, sourceRevision) {
  const all = (Array.isArray(stages?.stages) ? stages.stages : []).flatMap(s => (s.findings ?? []).map(f => ({ ...f, stage: s.key })))
  const counts = { critical: 0, major: 0, minor: 0 }
  for (const f of all) counts[f.severity] += 1
  const hardGaps = [...new Set(all.flatMap(f => f.gaps ?? []).filter(g => QUALITY_HARD_GAPS.has(g)))]
  const limitations = Array.isArray(stages?.limitations) ? stages.limitations : []
  const unverifiedExternal = all.some(f => f.stage === 'external-law' && f.confidence === 'low')
  const verdict = (counts.critical > 0 || hardGaps.length > 0) ? 'not-ready'
    : (counts.major > 0 || limitations.length > 0 || unverifiedExternal) ? 'conditional' : 'ready'
  return { verdict, ready: verdict === 'ready', counts, hardGaps, limitations, unverifiedExternal, sourceRevision }
}
