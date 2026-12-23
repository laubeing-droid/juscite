// 来源：ooxml-redline ooxmlRedline/workflows/lean/plan.ts（GPL-3.0，20261206 克隆）语义薄转。
// 本适配为单文书起草 run 保计划/阶段顺序/问题门控；原 Bun matter 多文书目录读取不使用。
import { LEAN_STAGES, readLeanJson } from "./state.js"

export const FIRST_DOCUMENT = "d1"

export function leanSteps() {
  return [...LEAN_STAGES]
}

export function stepStage(step) {
  return step
}

export function stepDocument() {
  return null
}

export function readLeanPlan(directory) {
  const value = readLeanJson(directory, "plan.json")
  if (!value || typeof value !== "object" || !Array.isArray(value.documents)) return undefined
  return value
}

export function leanPlanIssue(directory) {
  const value = readLeanJson(directory, "plan.json")
  if (value === undefined) return undefined
  if (!value || typeof value !== "object" || Array.isArray(value)) return "plan.json must be an object with a documents array"
  if (!Array.isArray(value.documents)) return "plan.json must include a documents array"
  if (value.documents.some((row) => !row || typeof row !== "object" || typeof row.id !== "string" || !row.id.trim() || typeof row.title !== "string" || !row.title.trim())) {
    return "every planned document needs a non-empty id and title"
  }
  return undefined
}

export function plannedDocument(directory, id) {
  return readLeanPlan(directory)?.documents?.find((row) => row.id === id)
}

export function planActingFor(directory) {
  return readLeanPlan(directory)?.acting_for ?? null
}

export function runPosture(directory) {
  return readLeanPlan(directory)?.posture ?? null
}

export function operativeDocument(directory) {
  return readLeanPlan(directory)?.documents?.at(0)?.id ?? FIRST_DOCUMENT
}
