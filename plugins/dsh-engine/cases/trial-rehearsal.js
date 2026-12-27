/** P04-W08（A1300）：模拟庭审四模式状态机、显式等待协议与演练报告。 */
export { STAGES } from './lib/analysis/tr-core.js'
export {
  buildReport,
  listTrialRuns,
  getTrialItem,
  getTrialReport,
  exportRehearsalReport,
} from './lib/analysis/tr-report.js'
export {
  startRehearsal,
  advanceStage,
  submitHumanTurn,
  cancelRehearsal,
  mountTrialRehearsal,
} from './lib/analysis/tr-ops.js'
