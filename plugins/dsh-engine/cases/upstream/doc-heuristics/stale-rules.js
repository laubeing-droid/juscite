/**
 * 派生产物陈旧标记·静态规则（P13-W52 / C014）。
 *
 * 来源（许可证义务第 2 条）：juscite-doc-heuristics-261205-v0.3.24
 * `source/out/main/index.js`（2026-12-21 转录；来源仓库无许可文件＝未授予复制权，
 * 不得标 MIT 或其他宽许可；登记见 plugins/dsh-engine/PROVENANCE.md「P13-W52」节）。
 *   - FALLBACK_RULES 六条：逐条复制原常量（source/out/main/index.js:19037-19045），
 *     保留 sourceType/sourceSubtype/affectedSnapshots 匹配字段名，每条追加
 *     productRuleVersion:'local-1.0'（产品本地 ruleVersion 标注，不接云同步）。
 *   - getAffectedSnapshots：取其纯匹配算法（原 19098-19106 行），去掉磁盘缓存
 *     （loadFromDisk/saveToDisk）、Proxy 包装、syncStaleRulesFromServer 云同步——
 *     本包按 C014 差异明确不接云同步，只留纯函数匹配。
 *
 * checkStale 为纯函数：零网络、零时钟、零 IO；「未知 source 类型不重算」按
 * C014 语义返回未核，不猜失效也不冒充仍然有效。文书草稿派生摘要规则
 * （document→draft_summary）依赖 P03 文书版本读面（external optional），未接前
 * 该输入类型返回未核。
 */

export const FALLBACK_RULES = [
  { sourceType: "skillOutput", sourceSubtype: "timeline", affectedSnapshots: ["analysis_summary"], productRuleVersion: "local-1.0" },
  { sourceType: "skillOutput", sourceSubtype: "keyFacts", affectedSnapshots: ["analysis_summary"], productRuleVersion: "local-1.0" },
  { sourceType: "skillOutput", sourceSubtype: "legalRelationship", affectedSnapshots: ["analysis_summary"], productRuleVersion: "local-1.0" },
  { sourceType: "file", affectedSnapshots: ["evidence_summary", "analysis_summary"], productRuleVersion: "local-1.0" },
  { sourceType: "evidenceItem", affectedSnapshots: ["evidence_summary"], productRuleVersion: "local-1.0" },
  // 2026-05-25：strategy → strategy_summary 规则已下线（诉讼策略整链路移除）——照录原注释
  { sourceType: "document", affectedSnapshots: ["draft_summary"], productRuleVersion: "local-1.0" }
];

/** 本产品本地规则版本标注（不接云同步；与各条 productRuleVersion 一致）。 */
export const RULE_VERSION = 'local-1.0'

/** 原纯匹配算法转录：subtype 未登记的规则对任意 subtype 命中，登记了的必须相等。 */
export function getAffectedSnapshots(sourceType, sourceSubtype) {
  const matched = new Set()
  for (const rule of FALLBACK_RULES) {
    if (rule.sourceType !== sourceType) continue
    if (rule.sourceSubtype && rule.sourceSubtype !== sourceSubtype) continue
    for (const snapshot of rule.affectedSnapshots) matched.add(snapshot)
  }
  return [...matched]
}

/** 台账行 → 派生快照类：result.snapshot 显式优先，其余已知 kind 都是分析摘要类产物。 */
const DERIVED_BY_KIND = {
  autoFill: 'analysis_summary',
  analyzeImportFolder: 'analysis_summary',
  recognizeContract: 'analysis_summary',
  review_memo_start: 'analysis_summary',
  classify_rows: 'analysis_summary',
  refine: 'analysis_summary',
}
export function derivedSnapshotOf(resultRow) {
  const explicit = resultRow?.result && typeof resultRow.result === 'object' ? resultRow.result.snapshot : null
  return typeof explicit === 'string' && explicit ? explicit : DERIVED_BY_KIND[resultRow?.kind] ?? null
}

/**
 * 判定输入变化是否影响该台账结果行（纯函数）。
 * @param resultRow 台账行 {id,kind,result}
 * @param inputs 调用方解析后的输入谱系 [{id,name,revision(登记),current(当前),sourceType,sourceSubtype?}]
 * @returns {stale:true|false|null, reason, affectedRule}——null=未核（不重算不冒充）
 */
export function checkStale(resultRow, inputs) {
  const changed = (Array.isArray(inputs) ? inputs : []).filter(item =>
    item && Number.isSafeInteger(item.revision) && Number.isSafeInteger(item.current) && item.current !== item.revision)
  if (!changed.length) return { stale: false, reason: '', affectedRule: null }
  const derived = derivedSnapshotOf(resultRow)
  if (!derived) return { stale: null, reason: '未核：未知产物类型', affectedRule: null }
  for (const input of changed) {
    const label = input.sourceType + (input.sourceSubtype ? '/' + input.sourceSubtype : '')
    // 文书草稿派生摘要规则依赖 P03 文书版本读面（external optional），未接前不判失效。
    if (input.sourceType === 'document') return { stale: null, reason: '未核：文书版本读面未接入', affectedRule: label }
    const affected = getAffectedSnapshots(input.sourceType, input.sourceSubtype)
    if (!affected.length) return { stale: null, reason: '未核：未知输入类型', affectedRule: null }
    if (affected.includes(derived)) {
      const names = changed.map(item => item.name || item.id).join('、')
      return { stale: true, reason: '原输入已变化：' + names, affectedRule: label }
    }
  }
  return { stale: false, reason: '', affectedRule: null }
}
