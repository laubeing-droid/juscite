/**
 * Juscite workspace — 法规深研严格分阶段编排器（P05-W16 / A0346）。
 * 所有模型调用经 research/pi-adapter.js completeTurn；研究记录经 options.records。
 */

import { renderResearchSections } from './upstream/legalResearchGraph.mjs'
import {
  LOCAL_LEGAL_DATA_TOOLS, LOCAL_RESEARCH_RECORD_TOOLS,
  buildCaseReadinessNote, onlySelectedTools,
  extractLegalSearchCandidates, extractCitableLegalEvidence,
  legalSearchQueriesFromToolInput, legalSearchQueryFromToolInput,
  buildMechanicalLegalEvidenceIndex, normalizedLegalTitle,
  legalEvidenceTitleMatches, minimumLegalDiscoverySearches,
  mapLegalResearchConcurrent,
} from './runner-extract.js'
import { buildLegalSearchCandidateInventory } from './runner-candidates.js'
import { createRunnerState } from './runner-invoke.js'
import {
  planAndExpandScope, runScopeDiscoveryAndReview,
  convergeResearchWorkspace, writeFinalWorkspaceSections,
} from './runner-scope.js'
import { runInitialDraft, runSemanticAuditLoop } from './runner-draft.js'

function finalizeResearchResponse(state) {
  const { options, records, record, matrix, sections, candidates, queries, evidence } = state
  let response = renderResearchSections(matrix, sections)
  if (state.caseReadinessNote) response += '\n\n' + state.caseReadinessNote
  const cited = new Map(matrix.flatMap((issue) => issue.rules).map((rule) => [rule.lawId, rule]))
  response += '\n\n## 引用原文来源\n\n' + [...cited.values()]
    .map((r) => (r.sourceUrl ? `- [${r.title}](${r.sourceUrl})` : `- ${r.title}（来源地址待核验）`))
    .join('\n')
  records.saveResearchReport(record.id, response)
  const totalRules = matrix.reduce((sum, issue) => sum + issue.rules.length, 0)
  options.log?.(`report delivered issues=${matrix.length} rules=${totalRules} record=${record.id}`)
  return {
    response: options.restore?.(response) ?? response,
    recordId: record.id,
    recordPath: record.file,
    issueMatrix: matrix,
    reportCoverage: {
      issues: matrix.length, written: matrix.length, rules: totalRules,
      gaps: matrix.filter((issue) => issue.status === 'gap').length,
    },
    discovery: buildLegalSearchCandidateInventory(candidates, new Set(candidates.map((i) => i.id)).size),
    discoverySearchCount: queries.size,
    discoverySearchQueries: [...queries],
    finalLawReadCount: state.readCount,
    finalLawEvidence: evidence,
    evidenceLedgers: [],
    mcpOutputs: state.mcpOutputs,
    toolErrors: state.toolErrors,
    chunks: state.chunks,
    discoveryDurationMs: 0,
    evidenceDurationMs: 0,
    durationMs: Date.now() - state.started,
  }
}

async function runDeepLegalResearch(options) {
  const state = createRunnerState(options)
  await planAndExpandScope(state)
  await runScopeDiscoveryAndReview(state)
  await convergeResearchWorkspace(state, 'initial')
  writeFinalWorkspaceSections(state)
  await runInitialDraft(state)
  await runSemanticAuditLoop(state)
  return finalizeResearchResponse(state)
}

export {
  runDeepLegalResearch,
  mapLegalResearchConcurrent,
  buildCaseReadinessNote,
  LOCAL_LEGAL_DATA_TOOLS,
  LOCAL_RESEARCH_RECORD_TOOLS,
  onlySelectedTools,
  extractLegalSearchCandidates,
  extractCitableLegalEvidence,
  legalSearchQueriesFromToolInput,
  legalSearchQueryFromToolInput,
  buildMechanicalLegalEvidenceIndex,
  normalizedLegalTitle,
  legalEvidenceTitleMatches,
  minimumLegalDiscoverySearches,
}
