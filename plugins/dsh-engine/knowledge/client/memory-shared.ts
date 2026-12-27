import { MEMORY_CATEGORIES } from '../lib/shared.js'

export { MEMORY_CATEGORIES }
export type MemoryScopeName = 'user' | 'workspace' | 'project'
export type MemoryCategoryName = 'profile' | 'preference' | 'workflow' | 'project' | 'interest' | 'matter' | 'other'
export type MemoryRecallPolicy = 'always' | 'relevant'
export type MemoryCaptureSource = 'automatic' | 'explicit' | 'confirmed' | 'manual' | 'legacy'
export type HomeTab = 'personal' | 'case' | 'approved-experience' | 'legacy-unassigned'

export type MemoryRecordView = {
  sourceActor?: 'lawyer' | 'model' | 'user' | 'unknown'
  id: string
  content: string
  scope: MemoryScopeName
  category: MemoryCategoryName
  recallPolicy: MemoryRecallPolicy
  captureSource: MemoryCaptureSource
  tags?: string[]
  confidence?: number
  revision?: number
  sourceThreadId?: string
  sourceTurnId?: string
  createdAt?: string
  updatedAt: string
  disabledAt?: string
  deletedAt?: string
}

export type AuditRow = {
  id?: number
  ts: number
  actor: string
  kind: string
  target?: string | null
  detail?: { action?: string; id?: string; revision?: number; home?: string; caseId?: string }
}

export type BindingState = { loaded: boolean; bound: boolean; caseId: string | null; caseName: string | null; bindingRevision: number }
export type MemoryDraft = {
  id?: string; home: HomeTab; caseId?: string; content: string; category: MemoryCategoryName;
  recallPolicy: MemoryRecallPolicy; tags: string; confidence: string; revision?: number;
}
export type ExperienceCandidate = {
  id: string; outputId: string; outputRevision: number; revision: number; content?: string;
  sourceKind: 'panel' | 'format'; status: 'pending' | 'approved' | 'rejected' | 'stale' | 'withdrawn';
  kind: 'preference' | 'method' | 'experience'; caseId?: string; installed?: boolean;
  modelSignal?: { score: number | null; validated: boolean | null };
}

export const MEMORY_API = '/v1/dsh/plugin-api/api/juscite-memory'
export const CASES_API = '/v1/dsh/plugin-api/api/juscite-cases'
export const RUNTIME_DIAGNOSTICS_PATH = '/v1/memory/diagnostics'
export const MEMORY_SLOT_DECL = { name: 'sidebar.pages', key: 'memory-library', id: 'memory-library-page', scope: 'application' as const, order: 70, label: '记忆库' }

export const HOME_TABS: Array<{ key: HomeTab; label: string; hint: string }> = [
  { key: 'personal', label: '个人', hint: '个人偏好与写作习惯（跨案复用）' },
  { key: 'case', label: '当前案件', hint: '绑定案件的背景与事实（仅本案召回）' },
  { key: 'approved-experience', label: '已批准经验', hint: '审阅经验候选与已批准方法' },
  { key: 'legacy-unassigned', label: '待归属', hint: '旧版导入待归案条目：原文可见，不参加模型召回' },
]

export const EMPTY_DRAFT: MemoryDraft = { home: 'personal', content: '', category: 'preference', recallPolicy: 'relevant', tags: '', confidence: '1' }
export const CAPTURE_SOURCE_LABEL: Record<MemoryCaptureSource, string> = {
  manual: '手动创建', explicit: '明确指令', confirmed: '确认后保存', automatic: '自动保存', legacy: '旧版导入',
}

export const color = {
  text: 'var(--ds-text)', muted: 'var(--ds-text-muted)', faint: 'var(--ds-text-faint, var(--ds-text-muted))',
  border: 'var(--ds-border)', card: 'var(--ds-panel)', background: 'var(--ds-background)', accent: 'var(--ds-accent)', danger: 'var(--ds-danger)',
}
export const control = { font: 'inherit', color: color.text, background: color.card, border: `1px solid ${color.border}`, borderRadius: 6, padding: '7px 10px', minHeight: 34 }
export const cardStyle = { border: `1px solid ${color.border}`, borderRadius: 10, padding: 14, marginBottom: 14, background: color.card }

export async function runtimeRequest(path: string, method?: string, body?: string): Promise<any> {
  const send = typeof window !== 'undefined' ? (window.jusciteRuntimeRequest || window.dsGui?.runtimeRequest) : null
  if (typeof send !== 'function') throw new Error('记忆库页面：壳桥 runtimeRequest 不在位（需在桌面应用内打开）')
  const response = await send(path, method ?? 'GET', body)
  let parsed: any = null
  try { parsed = response?.body ? JSON.parse(response.body) : null } catch { parsed = null }
  if (!response || !response.ok) {
    const error = new Error(String(parsed?.error ?? parsed?.message ?? `请求未完成（HTTP ${response?.status ?? 0}）`)) as Error & { code?: string }
    error.code = typeof parsed?.code === 'string' ? parsed.code : ''
    throw error
  }
  return parsed
}

export const memoryApi = (suffix: string, body?: unknown) =>
  runtimeRequest(MEMORY_API + suffix, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))

export async function verifyCaseName(caseId: string): Promise<string> {
  const detail = await runtimeRequest(`${CASES_API}/workbench/case?id=${encodeURIComponent(caseId)}`)
  const title = String(detail?.case?.title ?? detail?.case?.caseNo ?? '')
  if (!title) throw new Error('案件存在但读不到案名，请先补全案件标题')
  return title
}

export const errorCodeOf = (error: unknown): string => (error as { code?: string } | null)?.code ?? ''
export const revisionOf = (record: MemoryRecordView | null | undefined): number => Number(record?.revision ?? 0)

export function adoptionLabel(record: MemoryRecordView): { label: string; byLawyer: boolean } {
  if (record.sourceActor === 'user') return { label: '用户陈述（待律师确认）', byLawyer: false }
  if (record.sourceActor === 'model') return { label: '模型输出（待律师确认）', byLawyer: false }
  if (record.captureSource === 'manual' || record.captureSource === 'explicit' || record.captureSource === 'confirmed') {
    return { label: `律师确认（${CAPTURE_SOURCE_LABEL[record.captureSource]}）`, byLawyer: true }
  }
  if (record.captureSource === 'automatic') return { label: `模型候选（评分 ${Math.round((record.confidence ?? 0) * 100)}%，未经律师确认）`, byLawyer: false }
  return { label: '旧版导入（未经本轮律师确认）', byLawyer: false }
}

export function sourceLabel(record: MemoryRecordView): string {
  const parts: string[] = []
  if (record.sourceThreadId) parts.push(`thread ${record.sourceThreadId}`)
  if (record.sourceTurnId) parts.push(`turn ${record.sourceTurnId}`)
  if (record.captureSource === 'legacy') parts.push('legacy 导入')
  return parts.length > 0 ? parts.join(' · ') : '本机录入'
}
