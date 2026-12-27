/**
 * 对手/法官公开文书研究（P05-W04 / A0356+A0403）。
 * 实现拆分至 lib/research-parties-{parsers,judge,opponent,company}.js，本文件保持全量公开导出。
 */
export {
  JudgeResearchNoSourceError,
  OpponentResearchNoSourceError,
  OpponentResearchMissingFirmError,
  OpposingCompanyResearchNoSourceError,
  OpposingCompanyIdentityMismatchError,
} from './lib/research-parties-parsers.js'
export { runJudgeCaseResearch } from './lib/research-parties-judge.js'
export { runOpponentCaseResearch } from './lib/research-parties-opponent.js'
export { resolveOpposingCompanyIdentity, runOpposingCompanyResearch } from './lib/research-parties-company.js'
