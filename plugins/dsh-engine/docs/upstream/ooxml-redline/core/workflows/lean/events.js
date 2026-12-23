// 来源：ooxml-redline ooxmlRedline/workflows/lean/events.ts（GPL-3.0，20261206 克隆）。
// 施工适配：事件追加落 run 目录 events.jsonl；只存业务字段，不存机器绝对路径。
import { appendFileSync, existsSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { leanDir } from "./state.js"

export function appendLeanEvent(directory, event) {
  const file = path.join(leanDir(directory), "events.jsonl")
  try {
    appendFileSync(file, `${JSON.stringify({ ...event, at: new Date().toISOString() })}\n`)
  } catch { /* 事件是展示辅助，写失败不阻断协调器状态主账 */ }
}

export function lastLeanEventAt(directory) {
  const file = path.join(leanDir(directory), "events.jsonl")
  try {
    if (!existsSync(file)) return undefined
    const lines = readFileSync(file, "utf8").trim().split("\n").filter(Boolean)
    if (lines.length) {
      const last = JSON.parse(lines[lines.length - 1])
      if (typeof last.at === "string") return last.at
    }
    return statSync(file).mtime.toISOString()
  } catch {
    return undefined
  }
}

export function leanElapsedMs(startedAt, endedAt = new Date().toISOString()) {
  const from = Date.parse(startedAt)
  const to = Date.parse(endedAt)
  return Number.isFinite(from) && Number.isFinite(to) ? Math.max(0, to - from) : 0
}
