/**
 * Juscite cases — case/contact 两域统一标签面（P12-W10 / A0528）。
 *
 * 来源参照（只引用算法与约束，未逐字节复制 Java 原码）：
 *   court-dir-org (AGPL-3.0) openspec/specs/tagging/spec.md:7
 *   - domain CHECK IN ('case', 'contact')（与 docs/tagging.js 的 'document' 隔离）
 *   - 多值选项一行一值存 tag_def_values（值含逗号/冒号/等号/emoji 原样保存）
 *   - 同域 name 不得同时 boolean/enum（409 tag_kind_conflict）
 *   - 结构化查询 {tagId, value[]}，多值 OR、多标签默认 OR 可显式 AND，绝不反解析显示名
 *   - 改名/删值先返回影响数量，mode='update'|'retire' 显式执行并保留孤值可见
 *   - 人工覆盖自动标签留痕至 registry.cases.appendAudit
 *
 * 登记见 plugins/dsh-engine/PROVENANCE.md P12-W10。
 */
import { queryOf } from './lib/shared.js'
import { makeBufferedRouter, readJsonOrEmpty } from './lib/materials/tx.js'
import {
  ensureTagSchema,
  listDefsOp,
  createTagDefOp,
  addTagValueOp,
  renameTagDefOp,
  retireTagValueOp,
  setTagOp,
  clearTagOp,
  listOrphansOp,
  queryByTagsOp,
} from './lib/materials/tagging-ops.js'

export function createTaggingService(registry) {
  const db = registry.cases.db
  ensureTagSchema(db)
  return {
    listDefs: (domainRaw) => listDefsOp(db, domainRaw),
    createTagDef: (payload) => createTagDefOp(db, payload),
    addTagValue: (payload) => addTagValueOp(db, payload),
    renameTagDef: (payload) => renameTagDefOp(db, registry, payload),
    retireTagValue: (payload) => retireTagValueOp(db, registry, payload),
    setTag: (domainRaw, entityId, tagId, value, options) => setTagOp(db, registry, domainRaw, entityId, tagId, value, options),
    clearTag: (domainRaw, entityId, tagId) => clearTagOp(db, domainRaw, entityId, tagId),
    listOrphans: (domainRaw, tagId) => listOrphansOp(db, domainRaw, tagId),
    queryByTags: (domainRaw, conds, mode) => queryByTagsOp(db, domainRaw, conds, mode),
  }
}

export function createTagDef(registry, payload) { return createTaggingService(registry).createTagDef(payload) }
export function renameTagDef(registry, payload) { return createTaggingService(registry).renameTagDef(payload) }
export function retireTagValue(registry, payload) { return createTaggingService(registry).retireTagValue(payload) }
export function setTag(registry, domain, entityId, tagId, value, options) {
  return createTaggingService(registry).setTag(domain, entityId, tagId, value, options)
}
export function clearTag(registry, domain, entityId, tagId) {
  return createTaggingService(registry).clearTag(domain, entityId, tagId)
}
export function queryByTags(registry, domain, conds, mode) {
  return createTaggingService(registry).queryByTags(domain, conds, mode)
}

export function mountTagging(ctx, registry) {
  const svc = createTaggingService(registry)
  const route = makeBufferedRouter(ctx, '/api/juscite-cases/tags')
  route('/defs', ['GET', 'HEAD'], async (req) => svc.listDefs(queryOf(req).get('domain') || undefined))
  route('/defs/create', ['POST'], async (req) => svc.createTagDef(await readJsonOrEmpty(req)))
  route('/defs/add-value', ['POST'], async (req) => svc.addTagValue(await readJsonOrEmpty(req)))
  route('/defs/rename', ['POST'], async (req) => svc.renameTagDef(await readJsonOrEmpty(req)))
  route('/defs/retire-value', ['POST'], async (req) => svc.retireTagValue(await readJsonOrEmpty(req)))
  route('/set', ['POST'], async (req) => {
    const b = await readJsonOrEmpty(req)
    return svc.setTag(b.domain, b.entityId, b.tagId, b.value, { source: b.source, actor: b.actor })
  })
  route('/clear', ['POST'], async (req) => {
    const b = await readJsonOrEmpty(req)
    return svc.clearTag(b.domain, b.entityId, b.tagId)
  })
  route('/query', ['POST'], async (req) => {
    const b = await readJsonOrEmpty(req)
    return svc.queryByTags(b.domain, b.conds, b.mode)
  })
  route('/orphans', ['GET', 'HEAD'], async (req) => {
    const sp = queryOf(req)
    return svc.listOrphans(sp.get('domain'), sp.get('tagId') || undefined)
  })
  return svc
}
