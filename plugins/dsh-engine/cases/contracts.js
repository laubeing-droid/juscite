/**
 * Deals, post-closing integration, contract intakes, case contract sub-tables,
 * retainer ledger, supplementary agreements, and closing checklist public entry.
 */
export { gradeRenewalWindow } from './lib/contracts/deals-core.js'
export { createContractsService, mountContracts } from './lib/contracts/deals-ops.js'
export { p04w03MountContractIntakes } from './lib/contracts/intakes.js'
export { mountCaseContracts } from './lib/contracts/case-tables.js'
export {
  generateContractNo, createContract, updateContract, deleteContract,
  archiveContract, listContracts, contractHistory,
} from './lib/contracts/retainer-core.js'
export {
  listSupplementary, createSupplementary, updateSupplementary,
  deleteSupplementary, p12w08MountContracts,
} from './lib/contracts/retainer-supp.js'
export {
  upsertClosingItem, updateClosingItemStatus, computeClosingBlocking, mountClosingChecklist,
} from './lib/contracts/closing-checklist.js'
