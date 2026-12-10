/**
 * Juscite docs — Word 任务窗格桥·fork 防迟到层（P02-W10 / U0088）。
 *
 * 主审改口：P03-W11（A0175 Word 任务窗格桥本体）不作为本包前置（顺序成环让路），
 * 本包先建独立的 fork 防迟到模块；P03-W11 的桥就绪后把其 apply 串行叠加到这里
 * （「就绪后」分支留集成验收核对）。因此本模块不建桥本体、不连 Word 宿主、
 * 不做 capability/构建面（那些是 A0175 的）。
 *
 * 语义（每条都对验收一条可观察预期）：
 *   1. fork 出的 apply 持调用 id——每次进入 applyWithForkGuard 的调用都带唯一
 *      callId（沿用 exec.callId，没有就生成），传给底层 apply 与 usage；
 *   2. 取消/超时后迟到结果丢弃不再执行——exec.signal abort 或超时先把调用标记为
 *      已终止并向调用方拒绝；底层 apply 迟到完成时按 callId 查状态，非 running
 *      一律丢弃：不落盘（persist）、不记 usage、不重放；
 *   3. 本机关闭后磁盘 Store 不落正文——close() 后不再接受新调用，关闭前已在途的
 *      调用按取消拒绝；竞态下迟到完成者同样被关闭门禁挡住，persist 不触发；
 *   4. usage 记录真实——usage 只在「未被丢弃、真实完成」的 apply 上记账；
 *      被取消/超时/关闭丢弃的调用一个都不计。
 *
 * Word 真实宿主连接当前文书、外窗无 R Bearer 属 A0175 桥宿主面（集成验收核对）。
 *
 * @module @juscite/dsh-docs/word-bridge
 */

export const WORD_BRIDGE_DEFAULT_TIMEOUT_MS = 65000

export function createWordBridge({ apply, persist, usage, timeoutMs = WORD_BRIDGE_DEFAULT_TIMEOUT_MS } = {}) {
  if (typeof apply !== 'function') throw new Error('WORD_BRIDGE_CONFIG_INVALID: 缺少底层 apply')
  const pending = new Map()
  let closed = false
  let sequence = 0

  const stopTracking = (call, onAbort) => {
    if (call.timer) { clearTimeout(call.timer); call.timer = null }
    if (onAbort && call.signal) call.signal.removeEventListener('abort', onAbort)
    pending.delete(call.callId)
  }

  /** 取消一条在途调用（外部取消入口；迟到结果随后被丢弃）。 */
  const cancel = callId => {
    const call = pending.get(String(callId))
    if (!call) return false
    call.status = 'cancelled'
    stopTracking(call, call.onAbort)
    call.reject(new Error(`WORD_BRIDGE_APPLY_CANCELLED: ${call.callId}`))
    return true
  }

  /** 本机关闭：在途调用全部按取消拒绝；此后 applyWithForkGuard 直接拒绝。 */
  const close = () => {
    closed = true
    for (const callId of [...pending.keys()]) cancel(callId)
  }

  const applyWithForkGuard = (input, exec = {}) => new Promise((resolve, reject) => {
    if (closed) {
      reject(new Error('WORD_BRIDGE_CLOSED: 本机 Word 桥已关闭，不再执行 apply'))
      return
    }
    const callId = String(exec.callId || `word-bridge-${++sequence}`)
    const signal = exec.signal || null
    if (signal?.aborted) {
      reject(new Error(`WORD_BRIDGE_APPLY_CANCELLED: ${callId}`))
      return
    }
    const call = { callId, signal, status: 'running', timer: null, onAbort: null, reject: null }
    call.reject = reject
    pending.set(callId, call)
    call.onAbort = () => cancel(callId)
    signal?.addEventListener('abort', call.onAbort, { once: true })
    call.timer = setTimeout(() => {
      if (call.status !== 'running') return
      call.status = 'timedout'
      stopTracking(call, call.onAbort)
      reject(new Error(`WORD_BRIDGE_APPLY_TIMEOUT: ${callId}（超过 ${timeoutMs}ms）`))
    }, timeoutMs)

    Promise.resolve()
      .then(() => apply(input, { ...exec, callId }))
      .then(result => {
        // 迟到结果守门：取消/超时/关闭后的完成一律丢弃——不落盘、不记 usage、不重放。
        if (call.status !== 'running' || closed) return null
        stopTracking(call, call.onAbort)
        persist?.(callId, result, input)   // 磁盘 Store 落正文的唯一入口（本机关闭后不触发）
        usage?.(callId, result)            // usage 真实记账：只记真实完成的 apply
        resolve(result)
        return result
      }, error => {
        if (call.status !== 'running' || closed) return null
        stopTracking(call, call.onAbort)
        reject(error)
        return null
      })
  })

  return { applyWithForkGuard, cancel, close, isClosed: () => closed, pendingCallIds: () => [...pending.keys()] }
}
