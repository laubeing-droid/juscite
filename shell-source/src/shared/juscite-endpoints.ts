/**
 * Juscite HTTP endpoint path templates. The renderer and the main
 * process IPC allow-list both derive their paths from this table, so
 * adding a new endpoint is a one-file change.
 *
 * `*TEMPLATE` constants carry the `{id}` / `{turn}` placeholders
 * literally. `*PATH(...)` builders perform the URL encoding and
 * return a concrete path for runtime use.
 */

export const JUSCITE_HEALTH_PATH = '/health'
export const JUSCITE_HEALTH_TEMPLATE = '/health'

export const JUSCITE_RUNTIME_INFO_PATH = '/v1/runtime/info'
export const JUSCITE_RUNTIME_INFO_TEMPLATE = '/v1/runtime/info'

export const JUSCITE_RUNTIME_TOOLS_PATH = '/v1/runtime/tools'
export const JUSCITE_RUNTIME_TOOLS_TEMPLATE = '/v1/runtime/tools'

export const JUSCITE_SKILLS_PATH = '/v1/skills'
export const JUSCITE_SKILLS_TEMPLATE = '/v1/skills'

export const JUSCITE_ATTACHMENTS_PATH = '/v1/attachments'
export const JUSCITE_ATTACHMENTS_TEMPLATE = '/v1/attachments'
export const JUSCITE_ATTACHMENTS_FROM_FILE_PATH = '/v1/attachments/from-file'
export const JUSCITE_ATTACHMENTS_FROM_FILE_TEMPLATE = '/v1/attachments/from-file'
export const JUSCITE_ATTACHMENT_DIAGNOSTICS_PATH = '/v1/attachments/diagnostics'
export const JUSCITE_ATTACHMENT_DIAGNOSTICS_TEMPLATE = '/v1/attachments/diagnostics'
export const JUSCITE_ATTACHMENT_TEMPLATE = '/v1/attachments/{id}'
export function jusciteAttachmentPath(attachmentId: string): string {
  return `/v1/attachments/${encodeURIComponent(attachmentId)}`
}
export const JUSCITE_ATTACHMENT_CONTENT_TEMPLATE = '/v1/attachments/{id}/content'
export function jusciteAttachmentContentPath(attachmentId: string): string {
  return `${jusciteAttachmentPath(attachmentId)}/content`
}

export const JUSCITE_MEMORY_PATH = '/v1/memory'
export const JUSCITE_MEMORY_TEMPLATE = '/v1/memory'
export const JUSCITE_MEMORY_DIAGNOSTICS_PATH = '/v1/memory/diagnostics'
export const JUSCITE_MEMORY_DIAGNOSTICS_TEMPLATE = '/v1/memory/diagnostics'
export const JUSCITE_MEMORY_RECORD_TEMPLATE = '/v1/memory/{id}'
export function jusciteMemoryRecordPath(memoryId: string): string {
  return `/v1/memory/${encodeURIComponent(memoryId)}`
}

export const JUSCITE_KNOWLEDGE_SYNC_PATH = '/v1/knowledge/sync'
export const JUSCITE_KNOWLEDGE_SYNC_TEMPLATE = '/v1/knowledge/sync'
export const JUSCITE_KNOWLEDGE_SEARCH_PATH = '/v1/knowledge/search'
export const JUSCITE_KNOWLEDGE_SEARCH_TEMPLATE = '/v1/knowledge/search'
export const JUSCITE_KNOWLEDGE_AGENT_SOURCES_PATH = '/v1/knowledge/agent-sources'
export const JUSCITE_KNOWLEDGE_AGENT_SOURCES_TEMPLATE = '/v1/knowledge/agent-sources'
export const JUSCITE_KNOWLEDGE_RETRIEVE_PATH = '/v1/knowledge/retrieve'
export const JUSCITE_KNOWLEDGE_RETRIEVE_TEMPLATE = '/v1/knowledge/retrieve'
export const JUSCITE_KNOWLEDGE_DIAGNOSTICS_PATH = '/v1/knowledge/diagnostics'
export const JUSCITE_KNOWLEDGE_DIAGNOSTICS_TEMPLATE = '/v1/knowledge/diagnostics'

export const JUSCITE_KNOWLEDGE_TREE_PATH = '/v1/knowledge/tree'
export const JUSCITE_KNOWLEDGE_TREE_TEMPLATE = '/v1/knowledge/tree'
export const JUSCITE_KNOWLEDGE_CREATE_FOLDER_PATH = '/v1/knowledge/folder'
export const JUSCITE_KNOWLEDGE_CREATE_FOLDER_TEMPLATE = '/v1/knowledge/folder'
export const JUSCITE_KNOWLEDGE_WRITE_FILE_PATH = '/v1/knowledge/file'
export const JUSCITE_KNOWLEDGE_WRITE_FILE_TEMPLATE = '/v1/knowledge/file'
export const JUSCITE_KNOWLEDGE_READ_FILE_PATH = '/v1/knowledge/file'
export const JUSCITE_KNOWLEDGE_READ_FILE_TEMPLATE = '/v1/knowledge/file'
export const JUSCITE_KNOWLEDGE_EXTRACT_TEXT_PATH = '/v1/knowledge/file/extract-text'
export const JUSCITE_KNOWLEDGE_EXTRACT_TEXT_TEMPLATE = '/v1/knowledge/file/extract-text'
export const JUSCITE_KNOWLEDGE_ABSOLUTE_PATH_PATH = '/v1/knowledge/file/absolute-path'
export const JUSCITE_KNOWLEDGE_ABSOLUTE_PATH_TEMPLATE = '/v1/knowledge/file/absolute-path'
export const JUSCITE_KNOWLEDGE_MOVE_PATH = '/v1/knowledge/move'
export const JUSCITE_KNOWLEDGE_MOVE_TEMPLATE = '/v1/knowledge/move'
export const JUSCITE_KNOWLEDGE_CLASSIFY_PATH = '/v1/knowledge/classify'
export const JUSCITE_KNOWLEDGE_CLASSIFY_TEMPLATE = '/v1/knowledge/classify'
export const JUSCITE_KNOWLEDGE_DELETE_FILE_PATH = '/v1/knowledge/file'
export const JUSCITE_KNOWLEDGE_DELETE_FILE_TEMPLATE = '/v1/knowledge/file'

export const JUSCITE_THREADS_PATH = '/v1/threads'
export const JUSCITE_THREADS_TEMPLATE = '/v1/threads'

export const JUSCITE_THREAD_TEMPLATE = '/v1/threads/{id}'
export function jusciteThreadPath(threadId: string): string {
  return `/v1/threads/${encodeURIComponent(threadId)}`
}

export const JUSCITE_THREAD_FORK_TEMPLATE = '/v1/threads/{id}/fork'
export function jusciteThreadForkPath(threadId: string): string {
  return `${jusciteThreadPath(threadId)}/fork`
}

export const JUSCITE_THREAD_GOAL_TEMPLATE = '/v1/threads/{id}/goal'
export function jusciteThreadGoalPath(threadId: string): string {
  return `${jusciteThreadPath(threadId)}/goal`
}

export const JUSCITE_THREAD_TODOS_TEMPLATE = '/v1/threads/{id}/todos'
export function jusciteThreadTodosPath(threadId: string): string {
  return `${jusciteThreadPath(threadId)}/todos`
}

export const JUSCITE_THREAD_COMPACT_TEMPLATE = '/v1/threads/{id}/compact'
export function jusciteThreadCompactPath(threadId: string): string {
  return `${jusciteThreadPath(threadId)}/compact`
}

export const JUSCITE_THREAD_REVIEW_TEMPLATE = '/v1/threads/{id}/review'
export function jusciteThreadReviewPath(threadId: string): string {
  return `${jusciteThreadPath(threadId)}/review`
}

export const JUSCITE_THREAD_TURNS_TEMPLATE = '/v1/threads/{id}/turns'
export function jusciteThreadTurnsPath(threadId: string): string {
  return `${jusciteThreadPath(threadId)}/turns`
}

export const JUSCITE_THREAD_TURN_TEMPLATE = '/v1/threads/{id}/turns/{turn}'
export function jusciteThreadTurnPath(threadId: string, turnId: string): string {
  return `${jusciteThreadTurnsPath(threadId)}/${encodeURIComponent(turnId)}`
}

export const JUSCITE_THREAD_STEER_TEMPLATE = '/v1/threads/{id}/turns/{turn}/steer'
export function jusciteThreadSteerPath(threadId: string, turnId: string): string {
  return `${jusciteThreadTurnsPath(threadId)}/${encodeURIComponent(turnId)}/steer`
}

export const JUSCITE_THREAD_INTERRUPT_TEMPLATE = '/v1/threads/{id}/turns/{turn}/interrupt'
export function jusciteThreadInterruptPath(threadId: string, turnId: string): string {
  return `${jusciteThreadTurnsPath(threadId)}/${encodeURIComponent(turnId)}/interrupt`
}

export const JUSCITE_THREAD_EVENTS_TEMPLATE = '/v1/threads/{id}/events'
export function jusciteThreadEventsPath(threadId: string): string {
  return `${jusciteThreadPath(threadId)}/events`
}

export const JUSCITE_APPROVAL_TEMPLATE = '/v1/approvals/{id}'
export function jusciteApprovalPath(approvalId: string): string {
  return `/v1/approvals/${encodeURIComponent(approvalId)}`
}

export const JUSCITE_USER_INPUT_TEMPLATE = '/v1/user-inputs/{id}'
export function jusciteUserInputPath(inputId: string): string {
  return `/v1/user-inputs/${encodeURIComponent(inputId)}`
}

export const JUSCITE_SESSION_RESUME_TEMPLATE = '/v1/sessions/{id}/resume-thread'
export function jusciteSessionResumePath(sessionId: string): string {
  return `/v1/sessions/${encodeURIComponent(sessionId)}/resume-thread`
}

export const JUSCITE_USAGE_PATH = '/v1/usage'
export const JUSCITE_USAGE_TEMPLATE = '/v1/usage'

/** Thread mode shared with the Juscite contract. */
export type JusciteThreadMode = 'agent' | 'plan'

const THREAD_MODES: ReadonlySet<JusciteThreadMode> = new Set<JusciteThreadMode>(['agent', 'plan'])

export function isJusciteThreadMode(value: unknown): value is JusciteThreadMode {
  return typeof value === 'string' && (THREAD_MODES as Set<string>).has(value)
}

export function normalizeThreadMode(value: unknown): JusciteThreadMode {
  return value === 'plan' ? 'plan' : 'agent'
}
