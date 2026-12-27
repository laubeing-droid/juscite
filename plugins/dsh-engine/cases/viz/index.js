/**
 * Juscite viz — Host half (mounted inside @juscite/dsh-cases).
 * Deterministic SVG/HTML/Drawio/VSDX/MMD/PPTX/Trace rendering + lazy viz client bundle.
 */
import { join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { registerVizRunner } from './upstream/litigation-charts/index.js'
import { registerTimelineJobs } from './upstream/litigation-charts/timeline-job.js'
import { registerVizClientBundleRoute } from './client-bundle-route.js'
import { resolveArtifactsDir } from './layout-render.js'
import { createVizService } from './export-service.js'
import { mountFactboardAndCourseware } from './courseware.js'
import { mountCaseGraphAndArtifacts, mountVizRenderTools } from './routes-tools.js'

export {
  layoutFlowchart, layoutRelationGraph, layoutTimeline, renderMmd, resolveArtifactsDir,
} from './layout-render.js'
export { createVizService, renderAndExport, zipStore } from './export-service.js'

export const name = 'juscite-viz'
export const inject = ['tools', 'connection', 'modelText', 'keychain']

export function mountViz(ctx, _config) {
  const service = createVizService()
  ctx.effect(() => () => service.close())
  const route = (suffix, methods, handle) => ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-viz/' + suffix,
    methods,
    requestBody: 'buffered',
    async fetch(request) {
      try {
        const value = await handle(request)
        return value instanceof Response ? value : Response.json(value)
      } catch (error) {
        return Response.json({ ok: false, message: error.message }, { status: error.vizStatus || 503 })
      }
    },
  }))
  registerVizClientBundleRoute(route)
  const vizRunner = registerVizRunner(ctx, { route, defineTool, chartDir: join(resolveArtifactsDir(), 'chart-directory') })
  registerTimelineJobs(ctx, route, vizRunner, join(resolveArtifactsDir(), 'viz-timeline'))
  mountFactboardAndCourseware(ctx, route, vizRunner)
  mountCaseGraphAndArtifacts(ctx, route, service)
  mountVizRenderTools(ctx, service)
}

export const apply = mountViz
