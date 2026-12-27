/**
 * P02-W02 模板对象与字段建模：内容类型/字段类型/组织级共享字段/表单/条目/映射/
 * 采集表（kind=collection）/主题/frame 元数据/token 导入归一/17 规则验证引擎。
 */
import { createFormsDb, ensureFormsSchema } from './forms/schema.js'
import { createCatalogMethods } from './forms/catalog.js'
import { createFormsAndAssetMethods } from './forms/entries-and-assets.js'
import { buildValidations, FIELD_RULES, validateField } from './forms/validation.js'
import {
  checkFrameMapping, normalizeTokenImport, renderSmartTableMarkdown,
  resolveHolderToken, resolveSmartTableToken, transformDataByMapping, transformFrameData,
} from './forms/tokens-and-mapping.js'

export {
  FIELD_RULES, validateField, ensureFormsSchema, buildValidations,
  checkFrameMapping, transformFrameData, transformDataByMapping,
  resolveHolderToken, resolveSmartTableToken, renderSmartTableMarkdown, normalizeTokenImport,
}

export function createFormsService({ db }) {
  ensureFormsSchema(db)
  const h = createFormsDb(db)
  const catalog = createCatalogMethods(h)
  const formsAndAssets = createFormsAndAssetMethods(h, catalog.createField)
  return { ...catalog, ...formsAndAssets }
}

const qp = (req, key) => new URL(req.url).searchParams.get(key) ?? ''

function mountCatalogRoutes(apiRoute, json, svc) {
  const post = (p, fn) => apiRoute(p, ['POST'], async (req) => json(fn(await req.json())))
  const get = (p, fn) => apiRoute(p, ['GET', 'HEAD'], async (req) => json(fn(req)))
  post('/forms/field-types/create', (b) => ({ ok: true, fieldType: svc.createFieldType(b) }))
  get('/forms/field-types/list', () => ({ ok: true, fieldTypes: svc.listFieldTypes() }))
  post('/forms/field-types/update', (b) => ({ ok: true, fieldType: svc.updateFieldType(b.id, b.patch ?? {}) }))
  post('/forms/field-types/delete', (b) => svc.deleteFieldType(b.id))
  post('/forms/fields/create', (b) => ({ ok: true, field: svc.createField(b) }))
  get('/forms/fields/list', (r) => ({ ok: true, fields: svc.listFields(qp(r, 'workspaceId')) }))
  get('/forms/fields/get', (r) => ({ ok: true, field: svc.getField(qp(r, 'id'), qp(r, 'workspaceId')) }))
  post('/forms/fields/update', (b) => ({ ok: true, field: svc.updateField(b.id, b.workspaceId, b.patch ?? {}) }))
  post('/forms/fields/delete', (b) => svc.deleteField(b.id, b.workspaceId))
  post('/content-types/create', (b) => ({ ok: true, contentType: svc.createContentType(b) }))
  get('/content-types/list', (r) => ({ ok: true, contentTypes: svc.listContentTypes(qp(r, 'workspaceId')) }))
  get('/content-types/get', (r) => ({ ok: true, contentType: svc.getContentType(qp(r, 'id'), qp(r, 'workspaceId')) }))
  post('/content-types/update', (b) => ({ ok: true, contentType: svc.updateContentType(b.id, b.workspaceId, b.patch ?? {}) }))
  post('/content-types/delete', (b) => svc.deleteContentType(b.id, b.workspaceId))
  post('/content-types/fields/add', (b) => ({ ok: true, field: svc.addContentTypeField(b.contentTypeId, b.workspaceId, b.field ?? {}) }))
  post('/content-types/fields/update', (b) => ({ ok: true, field: svc.updateContentTypeField(b.id, b.workspaceId, b.patch ?? {}) }))
  post('/content-types/fields/remove', (b) => svc.removeContentTypeField(b.id, b.workspaceId))
}

function mountFormAndEntryRoutes(apiRoute, json, svc) {
  const post = (p, fn) => apiRoute(p, ['POST'], async (req) => json(fn(await req.json())))
  const get = (p, fn) => apiRoute(p, ['GET', 'HEAD'], async (req) => json(fn(req)))
  post('/forms/create', (b) => ({ ok: true, form: svc.createForm(b) }))
  get('/forms/list', (r) => ({ ok: true, forms: svc.listForms(qp(r, 'workspaceId'), { kind: qp(r, 'kind') }) }))
  get('/forms/get', (r) => ({ ok: true, form: svc.getForm(qp(r, 'id'), qp(r, 'workspaceId')) }))
  post('/forms/update', (b) => ({ ok: true, form: svc.updateForm(b.id, b.workspaceId, b.patch ?? {}) }))
  post('/forms/delete', (b) => svc.deleteForm(b.id, b.workspaceId))
  post('/forms/entries/create', (b) => svc.createFormEntry(b.formId, b.workspaceId, { data: b.data, materials: b.materials }))
  get('/forms/entries/get', (r) => ({ ok: true, entry: svc.getFormEntry(qp(r, 'id'), qp(r, 'workspaceId')) }))
  get('/forms/entries/list', (r) => ({ ok: true, entries: svc.listFormEntries(qp(r, 'formId'), qp(r, 'workspaceId')) }))
  post('/forms/mappings/create', (b) => ({ ok: true, mapping: svc.createFormMapping(b) }))
  get('/forms/mappings/get', (r) => ({ ok: true, mapping: svc.getFormMapping(qp(r, 'id'), qp(r, 'workspaceId')) }))
  get('/forms/mappings/list', (r) => ({ ok: true, mappings: svc.listFormMappings(qp(r, 'formId'), qp(r, 'workspaceId')) }))
  post('/forms/mappings/update', (b) => ({ ok: true, mapping: svc.updateFormMapping(b.id, b.workspaceId, b.patch ?? {}) }))
  post('/forms/transform', (b) => {
    const rec = svc.getFormMapping(b.mappingId, b.workspaceId)
    const res = transformDataByMapping(rec.mapping, b.data ?? {})
    return { ok: res.errors.length === 0, ...res }
  })
  post('/forms/validate', (b) => {
    const spec = b?.validation ?? {}
    const validation = spec.validation ? spec : {
      validation: spec,
      error_message: b?.error_message ?? b?.errorMessage ?? spec.error_message ?? spec.errorMessage,
      field_id: b?.field_id ?? b?.fieldId ?? spec.field_id ?? spec.fieldId,
    }
    return validateField(validation, b.value, { context: b.context ?? {} })
  })
  post('/forms/tokens/normalize', (b) => ({ ok: true, ...normalizeTokenImport(b.tokens, { context: b.context ?? {} }) }))
  post('/forms/collections/create', (b) => ({ ok: true, form: svc.createForm({ ...b, kind: 'collection' }) }))
}

function mountThemeAndFrameRoutes(apiRoute, json, svc) {
  const post = (p, fn) => apiRoute(p, ['POST'], async (req) => json(fn(await req.json())))
  const get = (p, fn) => apiRoute(p, ['GET', 'HEAD'], async (req) => json(fn(req)))
  post('/themes/create', (b) => ({ ok: true, theme: svc.createTheme(b) }))
  get('/themes/get', (r) => ({ ok: true, theme: svc.getTheme(qp(r, 'id'), qp(r, 'workspaceId')) }))
  get('/themes/list', (r) => ({ ok: true, themes: svc.listThemes(qp(r, 'workspaceId')) }))
  post('/themes/update', (b) => ({ ok: true, theme: svc.updateTheme(b.id, b.workspaceId, b.patch ?? {}) }))
  post('/themes/delete', (b) => svc.deleteTheme(b.id, b.workspaceId))
  post('/frames/create', (b) => ({ ok: true, frame: svc.createFrame(b) }))
  get('/frames/get', (r) => ({ ok: true, frame: svc.getFrame(qp(r, 'id'), qp(r, 'workspaceId')) }))
  get('/frames/list', (r) => ({ ok: true, frames: svc.listFrames(qp(r, 'workspaceId'), qp(r, 'templateId')) }))
  post('/frames/update', (b) => ({ ok: true, frame: svc.updateFrame(b.id, b.workspaceId, b.patch ?? {}) }))
  post('/frames/delete', (b) => svc.deleteFrame(b.id, b.workspaceId))
  post('/frames/check-mapping', (b) => checkFrameMapping(svc.getFrame(b.frameId, b.workspaceId), b.contentTypeFields ?? [], b.mapping ?? []))
  post('/frames/transform', (b) => transformFrameData(svc.getFrame(b.frameId, b.workspaceId).frameMapping, b.data ?? {}))
}

export function mountFormsRoutes(ctx, { formsService, apiRoute, json }) {
  mountCatalogRoutes(apiRoute, json, formsService)
  mountFormAndEntryRoutes(apiRoute, json, formsService)
  mountThemeAndFrameRoutes(apiRoute, json, formsService)
}
