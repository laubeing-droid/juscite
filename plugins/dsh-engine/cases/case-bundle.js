/**
 * Juscite cases — 案件资料包导出/预览/合并（P12-W10 / A0496）。
 *
 * 来源：CaseWorkspace (PolyForm Noncommercial License 1.0.0 — 原文见 upstream/case-bundle/LICENSE.txt；
 *       **不得重新标注为 MIT**，商业用途须另获版权人书面授权)
 *   原文件：src-tauri/src/case_bundle/mod.rs（逐字节副本见 upstream/case-bundle/mod.rs）
 *
 * 登记见 plugins/dsh-engine/PROVENANCE.md P12-W10。
 */
import { ensureMaterialsSchema } from './materials.js'
import { makeBufferedRouter, readJsonOrEmpty } from './lib/materials/tx.js'
import { exportCaseBundleOp, previewCaseBundleOp, mergeCaseBundleOp } from './lib/materials/bundle-ops.js'

export {
  ZIP_MAX_ENTRIES,
  ZIP_MAX_TOTAL_BYTES,
  ZIP_MAX_FILE_BYTES,
  normalizeCaseNo,
  sanitizeFilename,
  uniqueDest,
  validateZipEntryName,
  buildZipStore,
  parseZipBounded,
} from './lib/materials/bundle-zip.js'

export function createCaseBundleService(registry, deps = {}) {
  const db = registry.cases.db
  const evidenceStore = deps.evidenceStore
  if (!evidenceStore) throw new Error('createCaseBundleService requires deps.evidenceStore')
  ensureMaterialsSchema(db)
  const s = { db, registry, evidenceStore, materials: deps.materials ?? null, evPaths: deps.evPaths ?? null }
  return {
    exportCaseBundle: (caseId, options) => exportCaseBundleOp(s, caseId, options),
    previewCaseBundle: (zipPath, targetCaseIdHint) => previewCaseBundleOp(s, zipPath, targetCaseIdHint),
    mergeCaseBundle: (zipPath, targetCaseId, options) => mergeCaseBundleOp(s, zipPath, targetCaseId, options),
  }
}

export function exportCaseBundle(svc, caseId, options) { return svc.exportCaseBundle(caseId, options) }
export function previewCaseBundle(svc, zipPath, targetCaseIdHint) { return svc.previewCaseBundle(zipPath, targetCaseIdHint) }
export function mergeCaseBundle(svc, zipPath, targetCaseId, options) { return svc.mergeCaseBundle(zipPath, targetCaseId, options) }

export function mountCaseBundle(ctx, registry, deps = {}) {
  const svc = createCaseBundleService(registry, deps)
  const route = makeBufferedRouter(ctx, '/api/juscite-cases/bundle')
  route('/export', ['POST'], async (req) => {
    const b = await readJsonOrEmpty(req)
    return svc.exportCaseBundle(b.caseId, { evidenceIds: b.evidenceIds, includeFacts: b.includeFacts })
  })
  route('/preview', ['POST'], async (req) => {
    const b = await readJsonOrEmpty(req)
    return svc.previewCaseBundle(b.zipPath, b.targetCaseIdHint)
  })
  route('/merge', ['POST'], async (req) => {
    const b = await readJsonOrEmpty(req)
    return svc.mergeCaseBundle(b.zipPath, b.targetCaseId, {
      confirm: Boolean(b.confirm),
      createNew: Boolean(b.createNew),
      fillEmptyFields: b.fillEmptyFields !== false,
    })
  })
  return svc
}
