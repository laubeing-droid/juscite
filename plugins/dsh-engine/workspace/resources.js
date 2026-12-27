/**
 * 资源读面与续读检查点（P01-W04）、硬删除策略（P12-W14）、线程授权单选（P11-W51）。
 */
export {
  THUMBNAIL_DEFAULT_WIDTH,
  THUMBNAIL_MIN_WIDTH,
  THUMBNAIL_MAX_WIDTH,
  THUMBNAIL_MAX_PIXELS,
  clampThumbnailWidth,
  thumbnailCacheKey,
  createWorkspaceResources,
  resolvePdfWorkerScript,
  renderThumbnailWithWorker,
} from './materials-lib/res-thumbnails.js'

export {
  checkHardDelete,
  createResourcePolicies,
  mountResourcePolicyRoutes,
} from './materials-lib/res-policies.js'

export {
  planResourceRoots,
  createResourceScopes,
  mountResourceScopeRoutes,
} from './materials-lib/res-scopes.js'

export const getResourceThumbnail = (resources, input) => resources.getResourceThumbnail(input)
export const invalidateThumbnails = (resources, resourceId, options) => resources.invalidateThumbnails(resourceId, options)
export const getCheckpoint = (resources, input) => resources.getCheckpoint(input)
export const saveCheckpoint = (resources, input) => resources.saveCheckpoint(input)
