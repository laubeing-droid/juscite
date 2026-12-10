/**
 * Juscite legal — 深度调研任务状态与终态报告（P02-W16 / U0170 · C023）。
 *
 * 来源登记（见 plugins/dsh-engine/PROVENANCE.md）：
 * - 记录卡 U0170：原件 deep-research SKILL 的 poll/report 模板细节按 C023 增量
 *   归位——研究状态只在计划（plan）或阶段（phase）变化刷新；远端轮询退避规格
 *   （首等约 10 秒、服务端 backoff、两次进度相同加 5 秒）**仅在显式配置远端时**
 *   启用；本机任务直接复用任务事件，不起 Bash sleep。
 * - 仅终态完成（done）时呈现原版本报告内容（不让二次模型改写）；终态失败或取消
 *   不拉报告（具名 reason）；渲染保留引用锚点（[n]/[^key] 原样保留）而禁主动 HTML
 *   （全部标签转义，引用只作可读文本，不渲染成可点击外链）。
 * - 研究主方法仍归 legal；不接 CMA SDK（记录卡 U0170 明确否决）。任务事件源接线
 *   （P05-W06 消费者）留集成验收；本模块提供状态进料面（POST status）与读取面。
 * - 策略纯函数（刷新策略/退避计算/报告渲染）在 ./deep-research-policy.js，与
 *   探针伪时钟单测共用同一实现；本文件只做挂载与状态记账。
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import { onTaskStatus, nextRemotePollDelay, renderReport, defaultNow } from './deep-research-policy.js'

/**
 * 深度调研面挂载：状态进料/读取与报告读取路由 + 同名工具（同现认证路由面；
 * 研究/报告读取按任务 id 直读本模块内存态——任务事件源由消费者按 onTaskStatus 进料）。
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{ now?: () => number, remoteConfigured?: boolean }} [options]
 *   remoteConfigured=显式配置远端（默认 false：本机任务无退避轮询）。
 */
export function mountDeepResearch(ctx, { now = defaultNow, remoteConfigured = false } = {}) {
  const tasks = new Map()
  const pollState = new Map() // taskId -> {lastProgress, sameProgressStreak}

  const lawError = (code, message, status = 400) => Object.assign(new Error(message), { code, status })

  /** 进料（消费者/路由共用）：状态刷新策略 + 进度连退避记账。 */
  const feed = (taskId, snapshot) => {
    const previous = tasks.get(taskId)
    const { refreshed, state } = onTaskStatus(previous, { ...snapshot, taskId }, { now })
    if (refreshed) tasks.set(taskId, state)
    else tasks.set(taskId, { ...previous, updatedAt: now() }) // 无变化只记时间，不产生重复进度事件
    if (remoteConfigured) {
      const previousPoll = pollState.get(taskId) ?? { lastProgress: null, sameProgressStreak: 0 }
      const same = previousPoll.lastProgress !== null && previousPoll.lastProgress === state.progress
      pollState.set(taskId, { sameProgressStreak: same ? previousPoll.sameProgressStreak + 1 : 0, lastProgress: state.progress })
    }
    return { refreshed, state: tasks.get(taskId) }
  }

  const route = (path, methods, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path, methods, requestBody: 'buffered',
    fetch: async request => {
      let status = 200, value
      try { value = { ok: true, ...(await handler(request)) } }
      catch (error) {
        status = error.status || 500
        value = { ok: false, error: error.code || 'deep_research_failed', message: error.message }
      }
      return new Response(request.method === 'HEAD' ? null : JSON.stringify(value), {
        status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      })
    },
  }), `juscite-legal: ${path}`)

  route('/api/juscite-legal/deep-research/status', ['GET', 'HEAD', 'POST'], async request => {
    if (request.method === 'POST') {
      const body = await request.json()
      const taskId = String(body?.taskId ?? '').trim()
      if (taskId === '') throw lawError('validation_error', 'taskId 必填', 400)
      const fed = feed(taskId, body?.snapshot ?? {})
      return { taskId, refreshed: fed.refreshed, state: fed.state }
    }
    const taskId = new URL(request.url).searchParams.get('taskId') ?? ''
    const task = tasks.get(taskId)
    if (!task) throw lawError('not_found', `深度调研任务不存在: ${taskId}`, 404)
    const remote = remoteConfigured
      ? { nextPollDelayMs: nextRemotePollDelay({ remoteConfigured, ...(pollState.get(taskId) ?? {}) }) }
      : { nextPollDelayMs: null, note: '未配置远端：本机任务直接复用任务事件，无退避轮询' }
    return { taskId, status: task.status, plan: task.plan, phase: task.phase, failReason: task.failReason, updatedAt: task.updatedAt, remote }
  })

  route('/api/juscite-legal/deep-research/report', ['GET', 'HEAD'], async request => {
    const taskId = new URL(request.url).searchParams.get('taskId') ?? ''
    const task = tasks.get(taskId)
    if (!task) throw lawError('not_found', `深度调研任务不存在: ${taskId}`, 404)
    const rendered = renderReport(task.report, task.status)
    if (!rendered.ok) throw lawError('report_unavailable', rendered.reason, 409)
    return { taskId, status: task.status, text: rendered.text, html: rendered.html }
  })

  // 工具面（同现 defineTool 形状；只读两叶：状态与报告）。
  ctx.tools.register(defineTool({
    name: 'deep_research_status',
    description: '读取一个深度调研任务的当前状态（计划/阶段/终态/失败原因/远端轮询建议）。仅在需要向用户如实转述任务进度时使用；不触发新任务。',
    parameters: { task_id: { type: 'string', required: true, description: '深度调研任务 id.' } },
    execute(args) {
      const task = tasks.get(String(args?.task_id ?? ''))
      if (!task) return Promise.resolve({ ok: false, message: `深度调研任务不存在: ${String(args?.task_id ?? '')}` })
      return Promise.resolve({ ok: true, taskId: task.taskId, status: task.status, plan: task.plan, phase: task.phase, failReason: task.failReason })
    },
    presentCall: () => ({ card: 'generic', title: '深度调研状态', kind: 'read' }),
  }))
  ctx.tools.register(defineTool({
    name: 'deep_research_report',
    description: '读取一个已完成深度调研任务的终态报告原文（原版本呈现，不改写；未完成/失败/取消时不返回报告）。',
    parameters: { task_id: { type: 'string', required: true, description: '深度调研任务 id.' } },
    execute(args) {
      const task = tasks.get(String(args?.task_id ?? ''))
      if (!task) return Promise.resolve({ ok: false, message: `深度调研任务不存在: ${String(args?.task_id ?? '')}` })
      const rendered = renderReport(task.report, task.status)
      return Promise.resolve(rendered.ok ? { ok: true, taskId: task.taskId, status: task.status, report: rendered.text } : { ok: false, message: rendered.reason })
    },
    presentCall: () => ({ card: 'generic', title: '深度调研报告', kind: 'read' }),
  }))

  return { feed, tasks }
}
