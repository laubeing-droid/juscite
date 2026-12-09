/**
 * 阅卷页卡只读消费端（P01-W03；U0364，来源=copy_adapt 综合适配）。
 *
 * 来源登记（许可证义务第 2 条）：case-ref `src/lib/api.ts`（20261206_克隆，
 * PolyForm-Noncommercial-1.0.0，许可全文随包复制为
 * `plugins/dsh-engine/workspace/LICENSE-case-ref.txt`；不得标 MIT 或其他宽许可）
 * ——按卷读页卡覆盖、缺页定位、显式启动成稿（不自动跑）的消费端语义；原端点
 * invoke 改为本机回接。本文件为转写适配件（非逐字节复制），算法语义按施工单
 * U0364 差异综合：页卡/笔录列实际覆盖 N/M 与缺页定位、冲突时展示材料版本与已
 * 覆盖页、无法确定的阈值/分类候选留律师确认。
 *
 * 跨插件消费（DSH-REAL-01）：只取 `cases/leads.js:16-28` businessRequest 纯运输段
 * 的本机回接写法读 workspace 材料作业公开状态（不含正文）；探针/同进程场景可注入
 * materialJobs 直读（pageState）。不复制 leads 业务，不另起 pipeline/队列/文书引擎；
 * 成稿块装配走既有 Office docx_worker（集成验收接线），本叶子只做只读消费与显式启动。
 *
 * @module @juscite/dsh-cases/review-memo
 */

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
})

/** 由作业公开 dto 投影卷页卡（覆盖 N/M、缺页定位、来源版本；不含正文）。 */
function projectVolumes(job, caseId, wanted) {
  if (!job) return { caseId, job: null, volumes: [], coverage: { covered: 0, total: 0 } }
  const items = (job.items ?? []).filter((item) => wanted.size === 0 || wanted.has(String(item.materialId)))
  const volumes = items.map((item) => {
    const pages = item.pages ?? []
    const covered = pages.filter((row) => row.source === 'text-layer' || row.source === 'ocr').map((row) => row.page)
    const missing = pages.filter((row) => row.source === 'missing').map((row) => row.page)
    return {
      materialId: item.materialId, name: item.name, status: item.status,
      pageCount: pages.length, covered, missing,
      missingLocate: missing.map((page) => `${item.name} 第 ${page} 页`),
      sourceRevision: item.revision ?? '',
      chars: item.chars ?? 0,
      cards: pages.map((row) => ({ page: row.page, source: row.source })),
    }
  })
  return {
    caseId, job: { id: job.id, status: job.status, generation: job.generation }, volumes,
    coverage: { covered: volumes.reduce((sum, volume) => sum + volume.covered.length, 0), total: volumes.reduce((sum, volume) => sum + volume.pageCount, 0) },
  }
}

/**
 * 挂阅卷只读路由。
 * @param {object} ctx - cases 插件注册上下文。
 * @param {{ materialJobs?: { pageState(caseId: string, materialIds?: string[]): object },
 *     businessRequest?: typeof import('./leads.js').businessRequest }} [options]
 *   materialJobs：同进程注入（探针/装配点）；缺省走 businessRequest 本机回接。
 *   businessRequest：可注入运输段（宿主装配/探针注入用）；缺省懒加载 leads.js 的
 *   businessRequest 纯运输段（单一实现，宿主 staging 里可解析）。
 */
export function mountReviewMemoRoutes(ctx, options = {}) {
  const pageState = async (caseId, wanted, headers) => {
    if (options.materialJobs) return options.materialJobs.pageState(caseId, [...wanted])
    const transport = options.businessRequest ?? (await import('./leads.js')).businessRequest
    const listing = await transport('/api/juscite-workspace/materials/jobs?caseId=' + encodeURIComponent(caseId), undefined, headers)
    return projectVolumes((listing.jobs ?? [])[0] ?? null, caseId, wanted)
  }

  ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/juscite-cases/review-memo',
    methods: ['GET', 'HEAD', 'POST'],
    requestBody: 'buffered',
    async fetch(request) {
      try {
        const url = new URL(request.url)
        if (request.method === 'POST') {
          // 仅显式启动成稿：只做快照准备，不自动跑任何解析/模型/文书装配
          const body = (await request.json()) ?? {}
          const caseId = String(body.caseId ?? url.searchParams.get('caseId') ?? '').trim()
          if (!caseId) return json({ ok: false, error: '缺少案件 id' }, 400)
          const wanted = new Set((Array.isArray(body.materialIds) ? body.materialIds : []).map(String))
          const state = await pageState(caseId, wanted, request.headers)
          return json({
            ok: true, started: true, autoRun: false,
            compose: { status: 'prepared', message: '成稿为显式启动；本次仅准备快照，未运行解析、模型或文书装配。' },
            snapshot: { coverage: state.coverage, volumes: state.volumes, missingLocate: state.volumes.flatMap((volume) => volume.missingLocate) },
          })
        }
        const caseId = String(url.searchParams.get('caseId') ?? '').trim()
        if (!caseId) return json({ ok: false, error: '缺少案件 id' }, 400)
        const wanted = new Set((url.searchParams.get('pageCards') ?? '').split(',').map((value) => value.trim()).filter(Boolean))
        const state = await pageState(caseId, wanted, request.headers)
        return json({ ok: true, ...state })
      } catch (error) {
        return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
      }
    },
  }), 'juscite-cases: /api/juscite-cases/review-memo')
}
