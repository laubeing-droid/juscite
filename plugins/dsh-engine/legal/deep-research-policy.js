/**
 * Juscite legal — 深度调研策略纯函数（P02-W16 / U0170 · C023；探针伪时钟单测与
 * deep-research.js 挂载面共用同一实现，无外部依赖可直测）。
 *
 * - onTaskStatus：状态只在计划（plan）或阶段（phase）或终态（status）变化刷新；
 *   普通进度相同 → 不刷新（无重复进度）。
 * - nextRemotePollDelay：远端轮询退避仅显式配置远端时启用（首等约 10 秒、
 *   两次进度相同加 5 秒、服务端 backoff 取大）；本机任务返回 null（直接复用任务事件，
 *   不起 Bash sleep）。
 * - renderReport：仅终态完成（done/succeeded）时呈现技术储备原型本报告内容（不让二次模型
 *   改写）；终态失败或取消不拉报告；渲染保留引用锚点（[n]/[^key]）而禁主动 HTML。
 */

/** 默认时钟（挂载面可用 options.now 注入伪时钟）。 */
export const defaultNow = () => Date.now()

/**
 * C023 状态刷新策略。
 * @returns {{refreshed: boolean, state: object}} - state 为应落库的快照。
 */
export function onTaskStatus(previous, snapshot, { now = defaultNow } = {}) {
  const next = {
    taskId: String(snapshot?.taskId ?? previous?.taskId ?? ''),
    status: String(snapshot?.status ?? previous?.status ?? 'unknown'),
    plan: String(snapshot?.plan ?? previous?.plan ?? ''),
    phase: String(snapshot?.phase ?? previous?.phase ?? ''),
    progress: snapshot?.progress !== undefined ? snapshot.progress : previous?.progress ?? null,
    failReason: String(snapshot?.failReason ?? previous?.failReason ?? ''),
    report: snapshot?.report !== undefined ? snapshot.report : previous?.report ?? null,
    updatedAt: now(),
  }
  const refreshed = !previous
    || previous.plan !== next.plan
    || previous.phase !== next.phase
    || previous.status !== next.status
  return { refreshed, state: next }
}

/**
 * 远端轮询退避计算（伪时钟单测口径）。
 * @returns {number|null} 下一次轮询等待毫秒数；null=不轮询（未配置远端）。
 */
export function nextRemotePollDelay({ remoteConfigured, lastDelayMs = null, sameProgressStreak = 0, serverBackoffMs = 0 } = {}) {
  if (remoteConfigured !== true) return null
  let delay = lastDelayMs === null ? 10000 : lastDelayMs + (sameProgressStreak > 0 ? 5000 : 0)
  if (Number(serverBackoffMs) > delay) delay = Number(serverBackoffMs)
  return delay
}

/** HTML 转义（禁主动 HTML：标签一律转义成可读文本）。 */
const escapeHtml = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** 引用锚点保留：[12] / [^note] 原样保留为可读锚点文本（不渲染外链）。 */
const REF_ANCHOR = /(\[\^[A-Za-z0-9_-]+\]|\[\d{1,3}\])/g

/**
 * 终态报告渲染。
 * @returns {{ok: boolean, reason?: string, text?: string, html?: string}}
 */
export function renderReport(report, status) {
  const normalized = String(status ?? '').toLowerCase()
  if (normalized === 'failed' || normalized === 'cancelled') {
    return { ok: false, reason: `终态为 ${normalized}：不拉取报告（失败可读原因由状态面给出）` }
  }
  if (normalized !== 'done' && normalized !== 'succeeded') {
    return { ok: false, reason: `任务未完成（${normalized || 'unknown'}）：仅终态完成时呈现报告` }
  }
  const text = String(report ?? '')
  if (text.trim() === '') return { ok: false, reason: '终态完成但报告为空（不编造内容）' }
  // 保留引用锚点：先抽出锚点占位，转义其余文本，再原样放回锚点文本。
  const anchors = []
  const placeholder = (match) => { anchors.push(match); return `\u0000${anchors.length - 1}\u0000` }
  const masked = text.replace(REF_ANCHOR, placeholder)
  const safe = escapeHtml(masked).replace(/\u0000(\d+)\u0000/g, (_, index) => anchors[Number(index)])
  return { ok: true, text, html: `<pre>${safe}</pre>` }
}
