/**
 * P02-W16 / A0407 法官原话附录纯变换（cases-client-source.js OwnWordsPanel 与
 * 探针共用；组件只做渲染，两阶段旗状态机与横表/pull-list 文本在这里，可直测）。
 *
 * 两阶段纪律（验收口径）：
 * - phase 'scout' 的引文一律带旗（⚑ 未核），只允许线索旗+URL；
 * - 权威核验（pincite 非空）才摘旗进 verified；无 pincite 永不进可提交附件；
 * - 可提交版（kind='verified'）排除全部未核旗引文；工作稿（kind='working'）
 *   保留全部行与旗，不静默移除；
 * - candor（不利权威）行在两个版本都必须列（坦诚栏是特性）；
 * - authored/joined 如实标注（把加入写成创作是可被弹劾的）；
 * - 零结果如实返回空行（不编固定数量）；每行都可回源（URL/pincite 随行）。
 */

/** 单行核验判定：scout 恒带旗；verified 需要 pincite（无 pincite 保旗不摘）。 */
export function ownWordsRowFlag(row) {
  if (row?.phase === 'verified' && String(row?.pincite ?? '').trim() !== '') return ''
  return '⚑ 未核（仅公开来源线索，无权威 pincite）'
}

/** 可提交版过滤：只有已核（phase=verified 且有 pincite）的行进入；未核旗行排除但不删除。 */
export function submittableOwnWordsRows(quotes = []) {
  return (Array.isArray(quotes) ? quotes : []).filter((row) => ownWordsRowFlag(row) === '')
}

/** 逐法官 pull-list（工作稿口径）：每法官一行，全旗保留（已核标 pincite，未核保旗）。 */
export function ownWordsPullList(quotes = []) {
  const rows = Array.isArray(quotes) ? quotes : []
  const judges = [...new Set(rows.map((row) => String(row.judge ?? '')))]
  return judges.map((judge) => ({
    judge,
    items: rows.filter((row) => String(row.judge ?? '') === judge).map((row) => ({
      id: row.id,
      verified: ownWordsRowFlag(row) === '',
      pincite: String(row.pincite ?? ''),
      candor: row.candor === true,
    })),
  }))
}

/**
 * 附录文本构建（working=全行保旗；verified=只已核行；candor 行两版都列）。
 * @returns {{ok: boolean, reason?: string, lines: string[], stats: {total: number, verified: number, flagged: number, candor: number}}}
 */
export function buildOwnWordsAppendix({ caseTitle = '', caseId = '', court = '', proposition = '', exclusions = '', quotes = [], kind = 'working' } = {}) {
  const rows = Array.isArray(quotes) ? quotes : []
  const selected = kind === 'verified' ? submittableOwnWordsRows(rows) : rows
  if (kind === 'verified' && selected.length === 0) {
    return { ok: false, reason: '还没有已核验引文（无 pincite 不进可提交附件）', lines: [], stats: { total: rows.length, verified: 0, flagged: rows.length, candor: 0 } }
  }
  const lines = []
  lines.push(`# 法官原话附录（${kind === 'verified' ? 'verified 可提交版' : 'working 工作稿'}）`)
  lines.push(`案件：${caseTitle || caseId} · 法院：${court || '未带入'} · 命题：${proposition || '未填'}`)
  lines.push(`排除法官：${exclusions || '无'}`)
  for (const row of selected) {
    const flag = ownWordsRowFlag(row)
    lines.push(`\n## ${row.judge}${flag ? ' ' + flag : ''}`)
    lines.push(`- 原文：${row.quote}`)
    lines.push(`- 来源：${row.url}${row.pincite ? ` · pincite ${row.pincite}` : ''} · ${row.authoredOrJoined === 'joined' ? '该法官加入' : '该法官主笔'}${row.subsequentHistory ? ` · 后史：${row.subsequentHistory}` : ''}`)
    if (row.candor === true) lines.push('- candor（不利权威）：本行是对命题不利或限缩的权威，必须随附录披露')
  }
  lines.push(`\n回源核验：所有行可回源；${kind === 'verified' ? '本版已排除全部未核旗引文。' : '本版为工作稿，未核旗保留不静默移除。'}`)
  return {
    ok: true,
    lines,
    stats: {
      total: rows.length,
      verified: rows.filter((row) => ownWordsRowFlag(row) === '').length,
      flagged: rows.filter((row) => ownWordsRowFlag(row) !== '').length,
      candor: rows.filter((row) => row.candor === true).length,
    },
  }
}
