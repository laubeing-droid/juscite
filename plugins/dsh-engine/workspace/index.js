/**
 * Juscite workspace — Host half (案卷目录、研究记录、材料处理、协作与平台服务入口).
 * @module @juscite/dsh-workspace
 */
import { WORKSPACE_SUBDIRS, extractCaseFields } from './core/ws-paths.js'
import { buildResearchProjection, loadMaterialStates } from './core/ws-files.js'
import { findDocumentTextCoverage } from './core/ws-coverage.js'
import { initWorkspaceServices } from './core/index-services.js'
import { registerCoreWorkspaceTools } from './core/index-tools.js'
import { mountCollabAndChannels } from './core/index-collab.js'
import { mountCoreFileAndResearchRoutes } from './core/index-routes-files.js'
import { mountMaterialJobsRoutes } from './core/index-materials-jobs.js'
import { mountMaterialReaderRoutes } from './core/index-materials-reader.js'
import { mountWebAndProviderRoutes } from './core/index-web-providers.js'
import { mountRecipesRoutes } from './core/index-recipes.js'
import { mountMaterialsCrudRoutes } from './core/index-materials-crud.js'
import { mountPlatformRoutes } from './core/index-platform.js'

/** Stable Cordis plugin name; matches the profile patch row id. */
export const name = 'juscite-workspace'

/** The tool registry and the authenticated API channel are the two services this row needs. */
export const inject = ['tools', 'connection', 'keychain', 'modelText', 'threadRead']

export { WORKSPACE_SUBDIRS, extractCaseFields, buildResearchProjection, findDocumentTextCoverage }

let integrations, hooks
export const registerHandler = (provider, handler) => integrations.registerHandler(provider, handler)
export const receiveIntegrationEvent = (provider, event, profileId) => integrations.inbound(provider, event, profileId)
export const webhookEmitter = (event, payload) => hooks.emitEvent(event, payload)

const hooksState = {
  set(reg, wh) { integrations = reg; hooks = wh },
  clearIf(wh) { if (hooks === wh) hooks = integrations = undefined },
}

export async function apply(ctx, config = {}) {
  void loadMaterialStates()
  const env = await initWorkspaceServices(ctx, config, hooksState)
  registerCoreWorkspaceTools(ctx, env)
  mountCollabAndChannels(ctx, config, env)
  mountCoreFileAndResearchRoutes(ctx, config, env)
  mountMaterialJobsRoutes(ctx, env)
  mountMaterialReaderRoutes(ctx, config, env)
  mountWebAndProviderRoutes(ctx, env)
  mountRecipesRoutes(ctx, config, env)
  mountMaterialsCrudRoutes(ctx, config, env)
  mountPlatformRoutes(ctx, config, env)
}
