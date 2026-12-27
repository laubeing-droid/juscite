/**
 * 材料批处理作业服务门面（P01-W03 / P01-W04 / P05-W59 / P11-W05 / P12-W14）。
 * @module @juscite/dsh-workspace/material-jobs
 */
export {
  MATERIAL_JOB_EXTENSIONS,
  classifyMaterial,
  probeEncryption,
  classifyForParse,
  refineRouteByCoverage,
  shouldQueueOcrIndexForParse,
  ocrIndexPriorityForParse,
  markStaleByFid,
  certificateDates,
} from './materials-lib/mj-probes.js'

export { createMaterialJobsService } from './materials-lib/mj-service.js'
export { createMaterialPageJobs } from './materials-lib/mj-page-jobs.js'
export {
  mountMaterialJobExtensions,
  mountParseSettingsRoutes,
  mountCertificateOcr,
} from './materials-lib/mj-extensions.js'
export { createMaterialJobs } from './materials-lib/mj-batch.js'
export { createOcrQueue, createMaterialPageRenderer } from './materials-lib/mj-media.js'
export { TRANSCRIBE_PROMPT, createVisionTranscriptionService } from './materials-lib/mj-vision.js'
export {
  courtFidForPath,
  courtRetryDelayMs,
  classifyCourtFailure,
  claimMaterialJob,
  registerCourtDocumentResult,
  summarizeCourtDocuments,
  createCourtDocumentService,
} from './materials-lib/mj-court.js'
