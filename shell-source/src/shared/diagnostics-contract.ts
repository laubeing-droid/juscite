/**
 * Diagnostics bundle contract (批6-02, issue #16) — shared shape between the
 * main-process hub (main/diagnostics.ts), the preload bridge and the renderer
 * checklist page.
 *
 * The field sets below are a CLOSED WHITELIST: the exported ZIP carries
 * exactly these keys and nothing else (probe-b6-02-diagnostics asserts the
 * key sets against the real document). No case content, no full logs, no
 * paths, no secrets: free-text fields are sanitized at the collection sink.
 */

export interface DiagnosticErrorEntry {
  ts: string
  occurrenceCount: number
  /** 功能名（哪个功能报错）。 */
  feature: string
  /** 失败步骤。 */
  step: string
  /** 错误码。 */
  code: string
  /** 批9-02（issue #92）固定错误说明模板：`<功能名> 在 <失败步骤> 失败（<错误码>）`
   *  ——由已清理的 feature/step/code 派生，不携带任何原始报错文本。 */
  summary: string
}

export interface DiagnosticSummary {
  generatedAt: string
  app: { version: string; productName: string }
  system: { platform: string; release: string; arch: string; locale: string }
  /** 最近几条（有界 ring，非整份日志）。 */
  errors: DiagnosticErrorEntry[]
  health: DiagnosticHealth
}

export interface DiagnosticHealthCheck {
  status: 'ok' | 'down' | 'not_checked'
  elapsedMs: number
  errorCode?: 'runtime_unavailable' | 'workspace_db_unavailable'
}

export interface DiagnosticHealth {
  api: DiagnosticHealthCheck
  workspaceDb: DiagnosticHealthCheck
}

export type DiagnosticProfileCommand = 'start' | 'cancel'
export type DiagnosticProfileResult =
  | { ok: true; durationMs: number; hotspots: { name: string; location: string; percent: number }[] }
  | { ok: false; code: 'profile_busy' | 'profile_unavailable' | 'profile_canceled' }

export type DiagnosticExportResult =
  | { ok: true; path: string; /** 批9-02（issue #92）预览=保存同源：与 ZIP 内 diagnostic-summary.json 同一次 collect 的同一对象。 */
      summary: DiagnosticSummary }
  | { ok: false; canceled: true }
  | { ok: false; message: string }

/** 顶层文档闭集键（探针逐键断言，白名单外字段零进入）。 */
export const DIAGNOSTIC_SUMMARY_KEYS = ['generatedAt', 'app', 'system', 'errors', 'health'] as const
export const DIAGNOSTIC_APP_KEYS = ['version', 'productName'] as const
export const DIAGNOSTIC_SYSTEM_KEYS = ['platform', 'release', 'arch', 'locale'] as const
export const DIAGNOSTIC_ERROR_KEYS = ['ts', 'feature', 'step', 'code', 'summary', 'occurrenceCount'] as const
