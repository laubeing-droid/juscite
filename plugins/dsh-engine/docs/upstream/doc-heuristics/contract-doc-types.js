/**
 * P02-W03（A0001 / C009）：33 类典型合同目录与判型函数。
 *
 * 来源：juscite-doc-heuristics-261205-v0.3.24/source/out/main/index.js:1578–1632。
 * 许可：无许可文件（NONE / UNLICENSED，未授予复制权；按 2026-12-08 与 #60 公告如实登记，不得标为 MIT）。
 * 改法：仅提取 CONTRACT_DOC_TYPES、CONTRACT_REVIEW_DOC_TYPE、CONTRACT_SUBCATEGORIES 与判型函数，
 * 不复制 Electron 主进程其余代码。类型选择不自动填写法律适用。
 */
export const CONTRACT_DOC_TYPES = new Set([
  'contract',
  'salesContract',
  'loanContract',
  'leaseContract',
  'financeLeaseContract',
  'giftContract',
  'utilitySupplyContract',
  'workForHireContract',
  'constructionContract',
  'technologyContract',
  'transportContract',
  'custodyContract',
  'warehousingContract',
  'entrustmentContract',
  'commissionAgencyContract',
  'brokerageContract',
  'factoringContract',
  'guaranteeContract',
  'propertyServiceContract',
  'partnershipContract',
  'laborContract',
  'ndaAgreement',
  'settlementAgreement',
  'franchiseContract',
  'equityTransferContract',
  'cooperativeDevelopmentContract',
  'serviceContract',
  'travelContract',
  'divorceAgreement',
  'contractingOperation',
  'cooperationAgreement',
  'investmentAgreement',
  'otherAtypicalContract',
])

export const CONTRACT_DOC_TYPE_LABELS = Object.freeze({
  contract: '通用合同',
  salesContract: '买卖合同',
  loanContract: '借款合同',
  leaseContract: '租赁合同',
  financeLeaseContract: '融资租赁合同',
  giftContract: '赠与合同',
  utilitySupplyContract: '供用电水气热力合同',
  workForHireContract: '承揽合同',
  constructionContract: '建设工程合同',
  technologyContract: '技术合同',
  transportContract: '运输合同',
  custodyContract: '保管合同',
  warehousingContract: '仓储合同',
  entrustmentContract: '委托合同',
  commissionAgencyContract: '行纪合同',
  brokerageContract: '中介合同',
  factoringContract: '保理合同',
  guaranteeContract: '保证合同',
  propertyServiceContract: '物业服务合同',
  partnershipContract: '合伙合同',
  laborContract: '劳动合同',
  ndaAgreement: '保密协议',
  settlementAgreement: '和解协议',
  franchiseContract: '特许经营合同',
  equityTransferContract: '股权转让协议',
  cooperativeDevelopmentContract: '合作开发协议',
  serviceContract: '服务合同',
  travelContract: '旅游合同',
  divorceAgreement: '离婚协议',
  contractingOperation: '承包经营合同',
  cooperationAgreement: '合作协议',
  investmentAgreement: '投资协议',
  otherAtypicalContract: '其他非典型合同',
})

export function isContractDocType(docType) {
  return CONTRACT_DOC_TYPES.has(docType)
}

export const CONTRACT_REVIEW_DOC_TYPE = 'contract_review'

export function isContractReviewDocType(docType) {
  return docType === CONTRACT_REVIEW_DOC_TYPE
}

export function isContractModuleDocType(docType) {
  return isContractDocType(docType) || isContractReviewDocType(docType)
}

export const CONTRACT_SUBCATEGORIES = Object.freeze([
  { key: 'general', label: '通用合同/协议', parentGroup: 'general', order: 0 },
  { key: 'propertyTransfer', label: '给付财物类', parentGroup: 'typed', order: 1 },
  { key: 'workCompletion', label: '交付成果类', parentGroup: 'typed', order: 2 },
  { key: 'serviceProvision', label: '提供服务类', parentGroup: 'typed', order: 3 },
  { key: 'newTypical', label: '新增典型合同', parentGroup: 'typed', order: 4 },
  { key: 'laborEmployment', label: '劳动合同', parentGroup: 'typed', order: 5 },
  { key: 'atypical', label: '非典型合同', parentGroup: 'atypical', order: 6 },
])
