/**
 * Juscite cases — 案件材料体系：分类分组·卷宗登记双路·元数据人工校准（P12-W10 / A0246, A0228, A0500）。
 *
 * 来源参照：
 *   - JusciteUpstream（MIT + 附加限制条款，见许可证原文）：
 *       backend/apps/cases/services/material/case_material_binding_workflow.py:35-126
 *       backend/apps/cases/models/material.py:16-27
 *   - 上游参考（无许可文件，只引用接口形状）：openapi.json #/paths/~1api~1cases~1volumes~1add-local
 *   - UpstreamVault（MIT，只引用算法语义）：app/api/routes/documents.py:249 update_directory
 *
 * 登记见 plugins/dsh-engine/PROVENANCE.md P12-W10。
 */
import { queryOf } from './lib/shared.js'
import { makeBufferedRouter, readJsonOrEmpty } from './lib/materials/tx.js'
import {
  caseEvidenceDir,
  resolveEvidenceDiskPath,
  bindMaterialsOp,
  reorderGroupsOp,
  unlinkMaterialOp,
  listMaterialsViewOp,
} from './lib/materials/materials-bind.js'
import {
  inspectPdfEncryption,
  registerVolumeOp,
  renameVolumeOp,
  attachToVolumeOp,
  listVolumesOp,
} from './lib/materials/materials-volumes.js'
import { patchMaterialMetadataOp, batchPatchMetadataOp } from './lib/materials/materials-meta.js'

export { inspectPdfEncryption }

const MATERIALS_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS case_materials (
    id TEXT PRIMARY KEY, case_id TEXT NOT NULL, evidence_id TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '', side TEXT NOT NULL DEFAULT 'party', type TEXT NOT NULL DEFAULT '',
    party_ids_json TEXT NOT NULL DEFAULT '[]', authority TEXT NOT NULL DEFAULT '',
    group_order INTEGER NOT NULL DEFAULT 0, content_note TEXT NOT NULL DEFAULT '',
    purpose_note TEXT NOT NULL DEFAULT '', metadata_json TEXT NOT NULL DEFAULT '{}',
    metadata_revision INTEGER NOT NULL DEFAULT 1, source TEXT NOT NULL DEFAULT 'manual',
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(case_id, evidence_id)
  );
  CREATE INDEX IF NOT EXISTS idx_case_materials_case_order ON case_materials(case_id, group_order, created_at);
  CREATE TABLE IF NOT EXISTS case_volumes (
    id TEXT PRIMARY KEY, case_id TEXT NOT NULL, volume_no TEXT NOT NULL, name TEXT NOT NULL,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(case_id, volume_no)
  );
  CREATE TABLE IF NOT EXISTS case_volume_items (
    volume_id TEXT NOT NULL, evidence_id TEXT NOT NULL,
    physical_pages TEXT NOT NULL DEFAULT '', volume_page INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(volume_id, evidence_id)
  );
  CREATE TABLE IF NOT EXISTS material_file_refs (
    evidence_id TEXT PRIMARY KEY, case_id TEXT NOT NULL, sha256 TEXT NOT NULL,
    canonical_path TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_material_file_refs_sha ON material_file_refs(sha256);
`

/** 幂等建表（registry.cases.db）：case_materials / case_volumes / case_volume_items / material_file_refs */
export function ensureMaterialsSchema(db) { db.exec(MATERIALS_SCHEMA_SQL) }

export function createMaterialsService(registry, deps = {}) {
  const db = registry.cases.db, evidenceStore = deps.evidenceStore
  if (!evidenceStore) throw new Error('createMaterialsService requires deps.evidenceStore')
  ensureMaterialsSchema(db)
  const s = { db, registry, evidenceStore, evPaths: deps.evPaths ?? null, keychain: deps.keychain ?? null }
  return {
    bindMaterials: (caseId, items) => bindMaterialsOp(s, caseId, items),
    reorderGroups: (caseId, orderedIds) => reorderGroupsOp(s, caseId, orderedIds),
    registerVolume: (caseId, payload) => registerVolumeOp(s, caseId, payload),
    renameVolume: (volumeId, name) => renameVolumeOp(s, volumeId, name),
    attachToVolume: (volumeId, items) => attachToVolumeOp(s, volumeId, items),
    listVolumes: (caseId) => listVolumesOp(s, caseId),
    unlinkMaterial: (caseId, key) => unlinkMaterialOp(s, caseId, key),
    patchMaterialMetadata: (id, patch, rev) => patchMaterialMetadataOp(s, id, patch, rev),
    batchPatchMetadata: (ids, patch, expected, opts) => batchPatchMetadataOp(s, ids, patch, expected, opts),
    listMaterialsView: (caseId, filters) => listMaterialsViewOp(s, caseId, filters),
    resolveEvidenceDiskPath: (evRow) => resolveEvidenceDiskPath(s, evRow),
    caseEvidenceDir: (caseId) => caseEvidenceDir(s, caseId),
  }
}

export function bindMaterials(svc, caseId, items) { return svc.bindMaterials(caseId, items) }
export function reorderGroups(svc, caseId, orderedIds) { return svc.reorderGroups(caseId, orderedIds) }
export function registerVolume(svc, caseId, payload) { return svc.registerVolume(caseId, payload) }
export function attachToVolume(svc, volumeId, items) { return svc.attachToVolume(volumeId, items) }
export function patchMaterialMetadata(svc, id, patch, expectedMetadataRevision) {
  return svc.patchMaterialMetadata(id, patch, expectedMetadataRevision)
}
export function batchPatchMetadata(svc, ids, patch, perItemExpected, options) {
  return svc.batchPatchMetadata(ids, patch, perItemExpected, options)
}
export function listMaterialsView(svc, caseId, filters) { return svc.listMaterialsView(caseId, filters) }

export function mountMaterials(ctx, registry, deps = {}) {
  const svc = createMaterialsService(registry, deps)
  const route = makeBufferedRouter(ctx, '/api/juscite-cases/materials')
  route('', ['GET', 'HEAD'], async (req) => {
    const sp = queryOf(req)
    return svc.listMaterialsView(sp.get('caseId') || '', {
      view: sp.get('view') || undefined, partyId: sp.get('partyId') || undefined,
      category: sp.get('category') || undefined, side: sp.get('side') || undefined,
      type: sp.get('type') || undefined, dateFrom: sp.get('dateFrom') || undefined,
      dateTo: sp.get('dateTo') || undefined, pendingOnly: sp.get('pendingOnly') === '1' || sp.get('pendingOnly') === 'true',
      limit: sp.get('limit') || undefined, offset: sp.get('offset') || undefined,
    })
  })
  route('/bind', ['POST'], async (req) => { const b = await readJsonOrEmpty(req); return svc.bindMaterials(b.caseId, b.items) })
  route('/reorder', ['POST'], async (req) => { const b = await readJsonOrEmpty(req); return svc.reorderGroups(b.caseId, b.orderedIds) })
  route('/volume/create', ['POST'], async (req) => { const b = await readJsonOrEmpty(req); return svc.registerVolume(b.caseId, b) })
  route('/volume/rename', ['POST'], async (req) => { const b = await readJsonOrEmpty(req); return svc.renameVolume(b.volumeId, b.name) })
  route('/volume/attach', ['POST'], async (req) => { const b = await readJsonOrEmpty(req); return svc.attachToVolume(b.volumeId, b.items) })
  route('/volumes', ['GET', 'HEAD'], async (req) => svc.listVolumes(queryOf(req).get('caseId') || ''))
  route('/unlink', ['POST'], async (req) => { const b = await readJsonOrEmpty(req); return svc.unlinkMaterial(b.caseId, b.materialId ?? b.evidenceId) })
  route('/metadata', ['POST'], async (req) => { const b = await readJsonOrEmpty(req); return svc.patchMaterialMetadata(b.id ?? b.materialId ?? b.evidenceId, b.patch, b.expectedMetadataRevision) })
  route('/metadata-batch', ['POST'], async (req) => { const b = await readJsonOrEmpty(req); return svc.batchPatchMetadata(b.ids, b.patch, b.perItemExpected, { caseId: b.caseId }) })
  route('/cloud-status', ['GET', 'HEAD', 'POST'], async () => ({
    connected: false, provider: null, code: 'cloud_provider_not_configured', message: '未接入云盘 provider',
  }))
  return svc
}
