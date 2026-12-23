// 来源：ooxml-redline ooxmlRedline/workflows/lean/runner.ts（GPL-3.0，20261206 克隆）改接。
// 协调器是 run 文件的唯一写者：按阶段 walk，输入 key 相同的已完成阶段跳过（重启/Continue
// 不重复模型调用），答案在阶段边界 drain，未答问题前不推进后续阶段，并行 review 任一
// 失败不合并另一路旧回复，pause/stop 中断原 Pi 会话且迟到回复不采纳，provider 失败
// 具名 failed 不作法律否定。
import {
  readLeanState, writeLeanState, updateLeanStage, readQuestions, readLeanJson,
  hashStageInputs, removeLeanFile, LEAN_STAGES, leanFile,
} from "./state.js"
import { drainLeanRequests } from "./requests.js"
import {
  LEAN_PROMPT_VERSION, LEAN_MAX_RETRIES, LEAN_MAX_SUBSTANTIVE_REPAIRS, REVIEW_BRANCHES,
  LEAN_STAGE_AGENTS, LEAN_CHILD_PERMISSIONS, stageKind, stepOutputs, stepSessionTitle,
  stageInputs, acceptStageReply, acceptReviewBranch, mergeReviewFindings,
} from "./stages.js"
import { stagePrompt, reviewPrompt } from "./prompts.js"
import { buildChangeStage, applyChanges } from "./apply-stage.js"
import { finalGate } from "./gate.js"
import { providerStopKind } from "./provider-stop.js"
import { abortError } from "./session-port.js"
import { appendLeanEvent, leanElapsedMs } from "./events.js"

export { LEAN_MAX_SUBSTANTIVE_REPAIRS }

export function stageInputSha(directory, step) {
  return hashStageInputs(step, LEAN_PROMPT_VERSION, stageInputs(directory, step))
}

function resetStageRow(state, steps) {
  const stages = { ...state.stages }
  for (const step of steps) {
    const row = stages[step]
    if (row?.status === "running") stages[step] = { ...row, status: "pending", input_sha: null, session_id: null, started_at: null, finished_at: null }
  }
  return { ...state, stages }
}

function settlePause(directory, state) {
  const running = LEAN_STAGES.filter((step) => state.stages?.[step]?.status === "running")
  const next = resetStageRow(state, running)
  return writeLeanState(directory, {
    ...next, status: "blocked", paused_at: new Date().toISOString(), stop_reason: "Paused by the lawyer.",
  })
}

export function stopLeanRun(directory, state) {
  const running = LEAN_STAGES.filter((step) => state.stages?.[step]?.status === "running")
  const next = resetStageRow(state, running)
  return writeLeanState(directory, {
    ...next, status: "stopped", paused_at: undefined, stop_reason: "Stopped by the lawyer.",
  })
}

export async function runLean(directory, deps = {}) {
  let state = readLeanState(directory)
  if (!state) throw new Error("This matter has no lean drafting run.")
  if (deps.pause?.aborted) return settlePause(directory, state)
  if (state.status === "stopped") return state
  const settled = ["completed", "blocked", "failed"].includes(state.status) ? state : undefined
  // 阶段边界之外也 drain 一次：恢复/测试直接调用 runLean 时排队答案不会悬空。
  const drained = drainLeanRequests(directory, settled)
  state = readLeanState(directory) ?? state
  if (drained.model) state = writeLeanState(directory, { ...state, model: drained.model })
  if (state.status === "stopped") return state
  if (state.status === "completed") return state
  // Legacy 完成 run 没有新输入不再跑；当前只有 answer/update 才可能走到这里。
  state = writeLeanState(directory, {
    ...state, status: "running", stop_reason: null, paused_at: undefined, provider_stop: undefined,
  })
  const result = await runPass(directory, state, deps)
  return result.state
}

async function runPass(directory, initial, deps) {
  const pause = deps.pause
  const live = new Set()
  const interruptLive = () => {
    for (const sessionID of live) void deps.sessions.interrupt?.({ directory, sessionID }).catch(() => undefined)
  }
  pause?.addEventListener("abort", interruptLive, { once: true })
  const checkPause = () => { if (pause?.aborted) throw abortError() }
  let state = resetStageRow(initial, LEAN_STAGES)
  state = writeLeanState(directory, state)
  try {
    for (const stage of LEAN_STAGES) {
      checkPause()
      drainLeanRequests(directory, undefined)
      state = readLeanState(directory) ?? state
      if (state.status === "stopped") return { state }
      const openQuestions = readQuestions(directory).filter((question) => question.status !== "answered")
      if (openQuestions.length) {
        state = writeLeanState(directory, {
          ...state, status: "blocked", paused_at: undefined,
          stop_reason: `Awaiting answer to question(s): ${openQuestions.map((question) => question.id).join(", ")}.`,
        })
        return { state }
      }
      const key = hashStageInputs(stage, LEAN_PROMPT_VERSION, stageInputs(directory, stage))
      state = readLeanState(directory) ?? state
      const saved = state.stages?.[stage]
      if (saved?.status === "done" && saved.input_sha === key) continue
      const startedAt = new Date().toISOString()
      state = updateLeanStage(directory, state, stage, {
        status: "running", input_sha: key, outputs: [], session_id: null, attempts: 0, calls: 0,
        feedback: [], started_at: startedAt, finished_at: null,
      })
      appendLeanEvent(directory, { stage, event: "stage_started" })
      const kind = stageKind(stage)
      let outcome
      if (kind === "model") outcome = await runModelStage(directory, stage, deps, live, checkPause)
      else if (kind === "parallel") outcome = await runParallelStage(directory, stage, deps, live, checkPause)
      else outcome = await runDeterministicStage(directory, stage, state, deps)
      state = readLeanState(directory) ?? state
      if (outcome.provider) {
        const stopKind = providerStopKind(outcome.error)
        state = updateLeanStage(directory, state, stage, {
          status: "failed", input_sha: null, outputs: [], feedback: [outcome.message],
          finished_at: new Date().toISOString(), ...(outcome.meta ?? {}),
        })
        state = writeLeanState(directory, {
          ...state, status: "failed", provider_stop: stopKind,
          stop_reason: `Drafting stopped by a provider/setup failure: ${outcome.message}`,
        })
        appendLeanEvent(directory, { stage, event: "provider_failed", kind: stopKind })
        return { state }
      }
      if (outcome.blocked) {
        state = updateLeanStage(directory, state, stage, {
          status: "blocked", input_sha: null, outputs: [], feedback: outcome.issues ?? [],
          finished_at: new Date().toISOString(), ...(outcome.meta ?? {}),
        })
        state = writeLeanState(directory, {
          ...state, status: "blocked",
          stop_reason: outcome.reason ?? `Stage ${stage} blocked: ${(outcome.issues ?? []).join("; ")}`,
        })
        appendLeanEvent(directory, { stage, event: "stage_blocked" })
        return { state }
      }
      state = updateLeanStage(directory, state, stage, {
        status: "done", input_sha: key, outputs: outcome.outputs ?? stepOutputs(stage),
        feedback: [], finished_at: new Date().toISOString(), ...(outcome.meta ?? {}),
      })
      appendLeanEvent(directory, { stage, event: "stage_done", outputs: outcome.outputs ?? stepOutputs(stage), elapsed_ms: leanElapsedMs(startedAt) })
      if (stage === "gate") {
        const gate = readLeanJson(directory, "gate.json")
        state = writeLeanState(directory, {
          ...state,
          status: gate?.status === "passed" ? "completed" : "blocked",
          stop_reason: gate?.status === "passed" ? null : `Gate blocked: ${(gate?.blocking ?? []).map((row) => row.detail ?? row.kind).join("; ")}`,
        })
        appendLeanEvent(directory, { stage, event: gate?.status === "passed" ? "run_completed" : "run_gate_blocked" })
        return { state }
      }
    }
    state = readLeanState(directory) ?? state
    if (state.status === "running") state = writeLeanState(directory, { ...state, status: "completed", stop_reason: null })
    return { state }
  } catch (error) {
    if (pause?.aborted || error?.code === "aborted" || error?.name === "AbortError") {
      const current = readLeanState(directory) ?? state
      const settled = settlePause(directory, current)
      appendLeanEvent(directory, { stage: "run", event: "paused" })
      return { state: settled, paused: true }
    }
    throw error
  } finally {
    pause?.removeEventListener("abort", interruptLive)
  }
}

async function runModelStage(directory, stage, deps, live, checkPause) {
  let state = readLeanState(directory)
  let feedback = []
  let sessionID = null
  let attempts = 0
  let calls = 0
  for (let attempt = 1; attempt <= LEAN_MAX_RETRIES + 1; attempt++) {
    checkPause()
    try {
      if (!sessionID) {
        sessionID = await deps.sessions.createSession({
          directory, agent: LEAN_STAGE_AGENTS[stage], title: stepSessionTitle(directory, stage),
          model: state.model, permissions: LEAN_CHILD_PERMISSIONS,
          metadata: { lean_stage: stage, lean_run_id: state.run_id }, signal: deps.pause,
        })
        state = updateLeanStage(directory, state, stage, { session_id: sessionID })
      }
      const promptText = stagePrompt(directory, state, stage, { feedback, promptVersion: LEAN_PROMPT_VERSION })
      live.add(sessionID)
      let reply
      try {
        reply = await deps.sessions.prompt({ directory, sessionID, agent: LEAN_STAGE_AGENTS[stage], text: promptText, signal: deps.pause })
      } finally { live.delete(sessionID) }
      calls += 1
      attempts = attempt
      checkPause()
      state = updateLeanStage(directory, state, stage, { attempts, calls, session_id: sessionID })
      const accepted = acceptStageReply(directory, stage, reply, { state })
      if (accepted.ok) {
        return {
          outputs: accepted.outputs,
          meta: { session_id: sessionID, attempts, calls, question_ids: accepted.questions?.map((question) => question.id) ?? [] },
        }
      }
      feedback = accepted.issues
      state = updateLeanStage(directory, state, stage, { feedback, attempts, calls })
    } catch (error) {
      if (deps.pause?.aborted || error?.code === "aborted" || error?.name === "AbortError") throw abortError()
      return { provider: true, message: String(error?.message ?? error), error, meta: { session_id: sessionID, attempts, calls } }
    }
  }
  return {
    blocked: true, issues: feedback,
    reason: `Stage ${stage} output failed checks after ${LEAN_MAX_RETRIES} retries: ${feedback.join("; ")}`,
    meta: { session_id: sessionID, attempts, calls },
  }
}

async function runReviewBranch(directory, branch, state, deps, live, checkPause) {
  let feedback = []
  let sessionID = null
  let attempts = 0
  let calls = 0
  for (let attempt = 1; attempt <= LEAN_MAX_RETRIES + 1; attempt++) {
    checkPause()
    try {
      if (!sessionID) {
        sessionID = await deps.sessions.createSession({
          directory, agent: LEAN_STAGE_AGENTS[branch], title: stepSessionTitle(directory, "reviews", branch),
          model: state.model, permissions: LEAN_CHILD_PERMISSIONS,
          metadata: { lean_stage: "reviews", branch, lean_run_id: state.run_id }, signal: deps.pause,
        })
      }
      const promptText = reviewPrompt(directory, state, branch, { feedback, promptVersion: LEAN_PROMPT_VERSION })
      live.add(sessionID)
      let reply
      try {
        reply = await deps.sessions.prompt({ directory, sessionID, agent: LEAN_STAGE_AGENTS[branch], text: promptText, signal: deps.pause })
      } finally { live.delete(sessionID) }
      calls += 1
      attempts = attempt
      checkPause()
      const accepted = acceptReviewBranch(reply, branch)
      if (accepted.ok) return { ok: true, branch, summary: accepted.summary, findings: accepted.findings, sessionID, attempts, calls }
      feedback = accepted.issues
    } catch (error) {
      if (deps.pause?.aborted || error?.code === "aborted" || error?.name === "AbortError") throw abortError()
      return { ok: false, provider: true, branch, message: String(error?.message ?? error), error, sessionID, attempts, calls }
    }
  }
  return { ok: false, provider: false, branch, issues: feedback, sessionID, attempts, calls }
}

async function runParallelStage(directory, stage, deps, live, checkPause) {
  const state = readLeanState(directory)
  // 新尝试不沿用旧回复文件：任一路失败时不把旧的另一路结果当新版本结果。
  for (const file of stepOutputs(stage)) removeLeanFile(directory, file)
  const results = await Promise.all(REVIEW_BRANCHES.map((branch) => runReviewBranch(directory, branch, state, deps, live, checkPause)))
  checkPause()
  const sessionIds = results.map((row) => row.sessionID).filter(Boolean)
  const calls = results.reduce((sum, row) => sum + (row.calls || 0), 0)
  const attempts = Math.max(0, ...results.map((row) => row.attempts || 0))
  const failedProvider = results.find((row) => !row.ok && row.provider)
  if (failedProvider) {
    return {
      provider: true, message: `${failedProvider.branch}: ${failedProvider.message}`, error: failedProvider.error,
      meta: { session_ids: sessionIds, session_id: sessionIds[0] ?? null, attempts, calls },
    }
  }
  const failed = results.find((row) => !row.ok)
  if (failed) {
    const issues = results.flatMap((row) => (row.ok ? [] : row.issues ?? [`${row.branch}: failed`]))
    return {
      blocked: true, issues,
      reason: `Reviews failed deterministic checks after ${LEAN_MAX_RETRIES} retries: ${issues.join("; ")}`,
      meta: { session_ids: sessionIds, session_id: sessionIds[0] ?? null, attempts, calls },
    }
  }
  const findings = mergeReviewFindings(directory, results.map((row) => ({ branch: row.branch, summary: row.summary, findings: row.findings })))
  return {
    outputs: stepOutputs(stage),
    meta: { session_ids: sessionIds, session_id: sessionIds[0] ?? null, attempts, calls, findings: findings.length },
  }
}

async function runDeterministicStage(directory, stage, state, deps) {
  try {
    if (stage === "change") {
      buildChangeStage(directory)
      return { outputs: ["changes.json"] }
    }
    if (stage === "apply") {
      await applyChanges(directory, state, deps)
      return { outputs: ["apply.json", "deliverables.json", "drafting-notes.md"] }
    }
    if (stage === "gate") {
      finalGate(directory, state)
      return { outputs: ["gate.json", "register.json"] }
    }
    return { blocked: true, issues: [`No deterministic handler for stage ${stage}`], reason: `No handler for ${stage}` }
  } catch (error) {
    return { blocked: true, issues: [String(error?.message ?? error)], reason: `Stage ${stage} failed: ${String(error?.message ?? error)}` }
  }
}
