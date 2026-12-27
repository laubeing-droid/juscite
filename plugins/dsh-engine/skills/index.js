/**
 * Juscite skills — Host half（本地技能包管理 + catalog/assets/materials/quick-actions/sharing/distill/runs）。
 * 子域实现拆分在 ./lib/skills-*.js 与同级模块；本文件保留插件入口 apply()、Mike 元数据校验与公共导出。
 *
 * @module @juscite/dsh-skills
 */

import { existsSync, readFileSync } from 'node:fs'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  NamedApiError,
  createSkillsCatalogService,
  mountCatalogFace,
  registerCatalogTools,
  resolveCatalogLocations,
  skillsDisabledByConfig,
} from './catalog.js'
import { mountCaseworkCitationReview } from './casework-citation.mjs'
import { createPersonasService, mountPersonasFace } from './personas.js'
import { createAssetsService, mountSkillsAssets, validateSkillPackage, installAssets } from './assets.js'
import { createDistillDraftsService, mountDistillFace } from './distill-drafts.js'
import { createRunsService, mountRunsFace } from './runs.js'
import { errorMessage, str } from './lib/constants.js'
import {
  MARKET_DIR,
  SKILLS_DIR,
  TRASH_DIR,
  catalog,
  inspectPackage,
  listTrash,
  packageView,
  readManifest,
  skillDetail,
} from './lib/skills-package.js'
import {
  MIKE_SEMVER_RE,
  assertMikeIdentityAndStrings,
  assertMikeVersionTypeAvailability,
  extractMikeMetadata,
} from './lib/skills-mike.js'
import {
  createInstallJobService,
  installFromZip,
  installInput,
  moveToTrash,
  restore,
  saveCustom,
  seedCaseworkDefaultDisabled,
  uninstall,
} from './lib/skills-install.js'
import { mountMaterialsRoutes } from './lib/skills-materials.js'
import { mountQuickActionsRoutes } from './lib/skills-quick-actions.js'
import {
  mountAdminRoutes,
  mountAssetsRoutesAndTools,
  mountInstallJobAndPreviewRoutes,
  mountSharingAndPacksRoutes,
  registerSkillManagementTools,
} from './lib/skills-routes.js'

/** Stable Cordis plugin name; matches the profile patch row id. */
export const name = 'juscite-skills'

/** Tools + the authenticated API channel. */
export const inject = ['tools', 'connection']

export { inspectPackage }

/** P12-W02（A0647/A0649/A0651）Mike 元数据导入校验（workflow-metadata.schema.yaml 唯一真源）。 */
function validateMikeMetadata(pkgView) {
  const metadata = extractMikeMetadata(pkgView)
  if (metadata === null) return null
  const fail = (field, reason) => {
    const origin = pkgView?.root ? String(pkgView.root) : 'ZIP 解包 SKILL.md'
    throw new Error(`Mike 元数据校验失败：${field}（${reason}；来源 ${origin}）`)
  }
  assertMikeIdentityAndStrings(pkgView, metadata, fail)
  assertMikeVersionTypeAvailability(pkgView, metadata, fail)
  return { sourceVersion: metadata.version, availability: metadata['mike-availability'] }
}

/** 校验通过的 Mike 包随 manifest 落盘的来源字段（普通包 {}，不造默认值）。 */
const mikeManifestFields = (mike) => (mike === null ? {} : { source_version: mike.sourceVersion, availability: mike.availability })

function mountCoreSkillRoutes({ apiRoute, json, assets, refreshed, uninstallAndRefresh, runInstallInput, runInstallZip }) {
  apiRoute('/state', ['GET', 'HEAD'], async () => json({ ok: true, ...catalog(), methodCounts: await assets.methodCounts([]) }))
  apiRoute('/skill', ['GET', 'HEAD'], async (request) => {
    const skillName = str(new URL(request.url).searchParams.get('name'))
    if (skillName === '') return json({ ok: false, error: '缺少技能名' }, 400)
    const detail = await skillDetail(skillName, request.headers)
    return json({ ok: true, skill: { ...detail, content: undefined }, content: detail.content })
  })
  apiRoute('/install', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(await refreshed(runInstallInput(body.builtinId ? { path: assets.packagePath(body.builtinId) } : body)))
  })
  apiRoute('/uninstall', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(await uninstallAndRefresh(str(body.name)))
  })
  apiRoute('/restore', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(await refreshed(restore(body.token)))
  })
  apiRoute('/save-custom', ['POST'], async (request) => {
    const body = (await request.json()) ?? {}
    return json(await refreshed(saveCustom(body)))
  })
  apiRoute('/import', ['POST'], async (request) => {
    const type = request.headers.get('content-type') ?? ''
    if (type.includes('application/zip') || type.includes('application/octet-stream')) {
      const buffer = Buffer.from(await request.arrayBuffer())
      return json(await refreshed(runInstallZip(buffer, {
        overwrite: request.headers.get('x-overwrite') === '1',
        scriptsAuthorized: request.headers.get('x-scripts-authorized') === '1',
      })))
    }
    const body = (await request.json()) ?? {}
    const file = resolve(str(body.path))
    if (!existsSync(file)) return json({ ok: false, error: `技能包不存在：${file}` }, 400)
    if (!file.toLowerCase().endsWith('.zip')) return json({ ok: false, error: '请选择 .zip 技能包' }, 400)
    return json(await refreshed(runInstallZip(readFileSync(file), {
      inspectedHash: body.inspectedHash, overwrite: body.overwrite === true, scriptsAuthorized: body.scriptsAuthorized === true,
    })))
  })
  apiRoute('/trash', ['GET', 'HEAD'], async () => json({ ok: true, trash: listTrash() }))
}

function mountDistillAndRuns(ctx, { apiRoute, json, dataRoot, config, skillsCatalog }) {
  const distillService = createDistillDraftsService({
    dataDir: resolve(dataRoot),
    enabled: config.distillEnabled === true,
    piTurn: typeof config.piTurn === 'function' ? config.piTurn : null,
    cancelTurn: typeof config.cancelTurn === 'function' ? config.cancelTurn : null,
    saveCustom,
    onAdopted: () => { try { skillsCatalog?.catalog?.refresh?.() } catch { /* refresh best effort */ } },
    getCurrentSourceHash: typeof config.getCurrentSourceHash === 'function' ? config.getCurrentSourceHash : null,
  })
  mountDistillFace(ctx, distillService, { apiRoute, json })
  const runsService = createRunsService({
    dataDir: resolve(dataRoot),
    checkAssetReady: (catalogId) => { const id = String(catalogId || '').trim(); return id !== '' && existsSync(join(SKILLS_DIR, id)) },
    checkTemplateReady: typeof config.checkTemplateReady === 'function' ? config.checkTemplateReady : () => false,
    isModelAvailable: typeof config.isModelAvailable === 'function' ? config.isModelAvailable : () => typeof config.executeTurn === 'function',
    executeTurn: typeof config.executeTurn === 'function' ? config.executeTurn : null,
    cancelTurn: typeof config.cancelTurn === 'function' ? config.cancelTurn : null,
  })
  mountRunsFace(ctx, runsService, { apiRoute, json })
  ctx.effect(() => () => {
    try { distillService.close() } catch { /* ignore */ }
    try { runsService.close() } catch { /* ignore */ }
  })
}

export function apply(ctx, config = {}) {
  const json = (payload, status = 200) => Response.json(payload, { status })
  const runInstallInput = (input) => installInput(input, validateMikeMetadata, mikeManifestFields)
  const runInstallZip = (buffer, opts) => installFromZip(buffer, opts, validateMikeMetadata, mikeManifestFields)
  const caseworkRoot = join(dirname(fileURLToPath(import.meta.url)), 'casework-assets')
  const envSkillRoots = (process.env.JUSCITE_SKILL_ROOTS ?? '').split(delimiter).map((p) => p.trim()).filter(Boolean)
  const caseworkConfig = { ...config, skillRoots: [...(Array.isArray(config.skillRoots) ? config.skillRoots : []), ...envSkillRoots, caseworkRoot] }
  seedCaseworkDefaultDisabled(resolveCatalogLocations(caseworkConfig), caseworkRoot)
  const skillsCatalog = createSkillsCatalogService({ ...caseworkConfig, managedMethodRoot: SKILLS_DIR })
  skillsCatalog.caseworkRoot = caseworkRoot
  skillsCatalog.ownedSkillDirectories = { installed: SKILLS_DIR, market: MARKET_DIR, legacyTrash: TRASH_DIR }
  const refreshed = async (skill) => { await skillsCatalog.catalog.refresh(); return { ok: true, skill } }
  const uninstallAndRefresh = async (skillName) => { const result = uninstall(skillName); await skillsCatalog.catalog.refresh(); return result }

  registerSkillManagementTools(ctx, { refreshed, uninstallAndRefresh, runInstallInput, runInstallZip, runSaveCustom: saveCustom, runRestore: restore })
  mountSkillsAssets(ctx, { catalog })
  mountCatalogFace(ctx, skillsCatalog, json)
  registerCatalogTools(ctx, skillsCatalog)
  mountCaseworkCitationReview(ctx, skillsCatalog)

  const apiRoute = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-skills${path}`, methods, requestBody: 'buffered',
    fetch: async (request) => {
      try { return await handler(request) }
      catch (error) {
        return json({ ok: false, code: error.code, ...(error.code?.startsWith('asset_') ? { assetCode: error.code } : {}), error: errorMessage(error) }, error.status || 400)
      }
    },
  }))
  const personas = createPersonasService({ dataDir: process.env.JUSCITE_DATA_DIR })
  mountPersonasFace({ apiRoute, json }, personas)
  const assets = createAssetsService({
    personas, catalog: skillsCatalog.catalog, customBin: skillsCatalog.bin, installed: SKILLS_DIR,
    skillsDisabledByConfig, readManifest, saveCustom, moveToTrash, packageView, validateMikeMetadata, semver: MIKE_SEMVER_RE, NamedApiError,
  })
  skillsCatalog.guardAsset = assets.setEnabled
  mountAssetsRoutesAndTools(ctx, { apiRoute, json, assets })
  mountCoreSkillRoutes({ apiRoute, json, assets, refreshed, uninstallAndRefresh, runInstallInput, runInstallZip })
  const installJobs = createInstallJobService({ userSkillRoot: skillsCatalog.locations.userSkillRoot, catalog: skillsCatalog.catalog })
  mountInstallJobAndPreviewRoutes({ apiRoute, json, installJobs, skillsCatalog })
  mountAdminRoutes(ctx, { apiRoute, json, skillsCatalog, assets })

  const dataRoot = typeof config.dataRoot === 'string' && config.dataRoot.trim() !== '' ? config.dataRoot.trim() : (process.env.JUSCITE_DATA_DIR ?? '').trim()
  if (dataRoot === '') throw new Error('技能材料存储位置无着落：需要 config.dataRoot 或 JUSCITE_DATA_DIR（fail-closed，不开第二份数据面）')
  mountMaterialsRoutes({ apiRoute, json, materialsRoot: join(resolve(dataRoot), 'skills-materials') })
  mountQuickActionsRoutes({ apiRoute, json, quickActionsFile: join(skillsCatalog.locations.customRoot, 'quick-actions.json'), catalog: skillsCatalog.catalog })
  mountSharingAndPacksRoutes(ctx, { apiRoute, json, dataRoot, config, skillsCatalog })
  mountDistillAndRuns(ctx, { apiRoute, json, dataRoot, config, skillsCatalog })
}
