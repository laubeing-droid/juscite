/**
 * P15-W02 记忆库插件页（memory-library；A0982/C011/K0126）。
 *
 * 基础 = shell-source/src/renderer/src/components/settings-section-memory.tsx（同批改造后
 * 复制适配）：三态页签/草稿表单/409 保草稿「重读复核」交互同源；适配差异：
 *   - provider 访问全部改调本插件 G2 路由（壳 client bundle 的 runtimeRequest 通道，
 *     cases-client-source.js api() 同款），删除对 shell getProvider/registry/i18next 的引用；
 *   - 三作用域页签：个人（personal home）/ 当前案件（绑定案件的 home）/ 已批准经验
 *     （approved-experience home），外加「待归属」区（legacy-unassigned，原文可见、
 *     不参加召回，提供归案按钮）；
 *   - 编辑/禁用/恢复/删除/归案统一走 POST /api/juscite-memory/audit/action（expectedRevision
 *     必带，服务端成功后写同库审计行）；列表走 /records 与 /panel/list；
 *   - 顶部显示当前线程绑定状态与「用于本会话」绑定/解绑（绑定前经现
 *     GET /api/juscite-cases/workbench/case?id 核到的案件名展示）；
 *   - 审计区 GET /api/juscite-memory/audit（动作/ID/版本，无正文）；
 *   - 「本轮实际引用」从 runtime diagnostics 取 lastInjectedIds（壳 runtimeRequest 同通道）。
 * React 由宿主 external（构建产物不打包第二份）；经验候选区由 P15-W03 在本文件追加。
 */

import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react'

type MemoryScopeName = 'user' | 'workspace' | 'project'
type MemoryCategoryName = 'profile' | 'preference' | 'workflow' | 'project' | 'interest' | 'matter' | 'other'
type MemoryRecallPolicy = 'always' | 'relevant'
type MemoryCaptureSource = 'automatic' | 'explicit' | 'confirmed' | 'manual' | 'legacy'

type MemoryRecordView = {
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

type HomeTab = 'personal' | 'case' | 'approved-experience' | 'legacy-unassigned'

type AuditRow = {
  id?: number
  ts: number
  actor: string
  kind: string
  target?: string | null
  detail?: { action?: string; id?: string; revision?: number; home?: string; caseId?: string }
}

type BindingState = {
  loaded: boolean
  bound: boolean
  caseId: string | null
  caseName: string | null
  bindingRevision: number
}

type MemoryDraft = {
  id?: string
  home: HomeTab
  caseId?: string
  content: string
  category: MemoryCategoryName
  recallPolicy: MemoryRecallPolicy
  tags: string
  confidence: string
  revision?: number
}

const MEMORY_API = '/v1/dsh/plugin-api/api/juscite-memory'
const CASES_API = '/v1/dsh/plugin-api/api/juscite-cases'
const RUNTIME_DIAGNOSTICS_PATH = '/v1/memory/diagnostics'
const SLOT_DECL = { name: 'sidebar.pages', key: 'memory-library', id: 'memory-library-page', scope: 'application' as const, order: 70, label: '记忆库' }

const HOME_TABS: Array<{ key: HomeTab; label: string; hint: string }> = [
  { key: 'personal', label: '个人', hint: '个人偏好与写作习惯（跨案复用）' },
  { key: 'case', label: '当前案件', hint: '绑定案件的背景与事实（仅本案召回）' },
  { key: 'approved-experience', label: '已批准经验', hint: '审阅经验候选与已批准方法' },
  { key: 'legacy-unassigned', label: '待归属', hint: '旧版导入待归案条目：原文可见，不参加模型召回' },
]

const EMPTY_DRAFT: MemoryDraft = { home: 'personal', content: '', category: 'preference', recallPolicy: 'relevant', tags: '', confidence: '1' }

const MEMORY_CATEGORIES: MemoryCategoryName[] = ['profile', 'preference', 'workflow', 'project', 'interest', 'matter', 'other']

const CAPTURE_SOURCE_LABEL: Record<MemoryCaptureSource, string> = {
  manual: '手动创建',
  explicit: '明确指令',
  confirmed: '确认后保存',
  automatic: '自动保存',
  legacy: '旧版导入',
}

const color = {
  text: 'var(--ds-text)',
  muted: 'var(--ds-text-muted)',
  faint: 'var(--ds-text-faint, var(--ds-text-muted))',
  border: 'var(--ds-border)',
  card: 'var(--ds-panel)',
  background: 'var(--ds-background)',
  accent: 'var(--ds-accent)',
  danger: 'var(--ds-danger)',
}
const control = { font: 'inherit', color: color.text, background: color.card, border: `1px solid ${color.border}`, borderRadius: 6, padding: '7px 10px', minHeight: 34 }
const cardStyle = { border: `1px solid ${color.border}`, borderRadius: 10, padding: 14, marginBottom: 14, background: color.card }

/** 壳 client bundle 的 runtimeRequest 通道（cases-client-source.js api() 同款）。 */
async function runtimeRequest(path: string, method?: string, body?: string): Promise<any> {
  const send = typeof window !== 'undefined' ? (window.jusciteRuntimeRequest || window.dsGui?.runtimeRequest) : null
  if (typeof send !== 'function') {
    throw new Error('记忆库页面：壳桥 runtimeRequest 不在位（需在桌面应用内打开）')
  }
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

const memoryApi = (suffix: string, body?: unknown) =>
  runtimeRequest(MEMORY_API + suffix, body === undefined ? 'GET' : 'POST', body === undefined ? undefined : JSON.stringify(body))

/** 案件核实（现公开读面；绑定前展示核到的案件名——失败具名提示，不写绑定）。 */
async function verifyCaseName(caseId: string): Promise<string> {
  const detail = await runtimeRequest(`${CASES_API}/workbench/case?id=${encodeURIComponent(caseId)}`)
  const title = String(detail?.case?.title ?? detail?.case?.caseNo ?? '')
  if (!title) throw new Error('案件存在但读不到案名，请先补全案件标题')
  return title
}

/** 从动作错误里读 409 具名错误码（memory_revision_conflict → 保草稿 + 重读复核）。 */
function errorCodeOf(error: unknown): string {
  return (error as { code?: string } | null)?.code ?? ''
}

function revisionOf(record: MemoryRecordView | null | undefined): number {
  return Number(record?.revision ?? 0)
}

/** 律师侧来源（manual/explicit/confirmed）与模型侧（automatic/legacy 分数）分开标注；
 *  模型分数/validated 不冒充律师确认。 */
function adoptionLabel(record: MemoryRecordView): { label: string; byLawyer: boolean } {
  if (record.sourceActor === 'user') return { label: '用户陈述（待律师确认）', byLawyer: false }
  if (record.sourceActor === 'model') return { label: '模型输出（待律师确认）', byLawyer: false }
  if (record.captureSource === 'manual' || record.captureSource === 'explicit' || record.captureSource === 'confirmed') {
    return { label: `律师确认（${CAPTURE_SOURCE_LABEL[record.captureSource]}）`, byLawyer: true }
  }
  if (record.captureSource === 'automatic') {
    return { label: `模型候选（评分 ${Math.round((record.confidence ?? 0) * 100)}%，未经律师确认）`, byLawyer: false }
  }
  return { label: '旧版导入（未经本轮律师确认）', byLawyer: false }
}

function sourceLabel(record: MemoryRecordView): string {
  const parts: string[] = []
  if (record.sourceThreadId) parts.push(`thread ${record.sourceThreadId}`)
  if (record.sourceTurnId) parts.push(`turn ${record.sourceTurnId}`)
  if (record.captureSource === 'legacy') parts.push('legacy 导入')
  return parts.length > 0 ? parts.join(' · ') : '本机录入'
}

type ExperienceCandidate = {
  id: string
  outputId: string
  outputRevision: number
  revision: number
  content?: string
  sourceKind: 'panel' | 'format'
  status: 'pending' | 'approved' | 'rejected' | 'stale' | 'withdrawn'
  kind: 'preference' | 'method' | 'experience'
  caseId?: string
  installed?: boolean
  modelSignal?: { score: number | null; validated: boolean | null }
}

function ExperienceReview({ threadId, inCase }: { threadId?: string; inCase: boolean }): ReactElement {
  const [candidates, setCandidates] = useState<ExperienceCandidate[]>([])
  const [text, setText] = useState('')
  const [kind, setKind] = useState<ExperienceCandidate['kind']>('experience')
  const [method, setMethod] = useState('chronology')
  const [edit, setEdit] = useState<{ id: string; revision: number; content: string } | null>(null)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const suffix = threadId ? '?threadId=' + encodeURIComponent(threadId) : ''
  const refresh = useCallback(async () => {
    const page = await memoryApi('/experience/candidates' + suffix)
    setCandidates(page.candidates)
  }, [suffix])
  useEffect(() => {
    setEdit(null)
    setText('')
    void refresh().catch((error) => setNotice(error.message))
  }, [refresh])

  async function submit(path: string, payload: object, completed?: () => void) {
    setBusy(true)
    setNotice('')
    try {
      await memoryApi(path, payload)
      completed?.()
      await refresh()
    } catch (error) {
      if (errorCodeOf(error) === 'memory_revision_conflict') {
        setNotice('候选已改变。请重读当前版本，原编辑稿仍保留。')
      } else setNotice(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }

  const candidateThread = (candidate: ExperienceCandidate) => candidate.caseId ? threadId : undefined
  const statusLabels = { pending: '待律师审阅', approved: '律师已批准', rejected: '律师已拒绝', stale: '来源已变化', withdrawn: '已撤回' }
  return (
    <section style={cardStyle} aria-label="经验候选">
      <h3>经验候选</h3>
      <p style={{ color: color.muted }}>格式学习已关闭。须有人工提交来源后才能开始，仅统计白名单格式操作。</p>
      <button type="button" style={control} disabled={busy} onClick={() => void submit('/learning/observe', { action: 'clear' })}>清空观察缓冲</button>
      <label>候选正文 <textarea style={control} value={text} onChange={(event) => setText(event.target.value)} /></label>
      <label>类型 <select style={control} value={kind} onChange={(event) => setKind(event.target.value as ExperienceCandidate['kind'])}>
        <option value="experience">经验</option>{!inCase && <option value="preference">个人偏好</option>}<option value="method">方法</option>
      </select></label>
      {kind === 'method' && <label>静态方法 <select style={control} value={method} onChange={(event) => setMethod(event.target.value)}>
        <option value="chronology">整理时间线</option><option value="issue-checklist">列出待核实争点</option><option value="citation-review">核对引用</option>
      </select></label>}
      <button type="button" style={control} disabled={busy || !text.trim()} onClick={() => void submit('/experience/candidates', {
        outputId: crypto.randomUUID(), outputRevision: 0, content: text, kind, method, threadId,
      }, () => setText(''))}>沉淀为候选</button>
      {notice && <p role="status">{notice}</p>}
      {candidates.map((candidate) => (
        <article key={candidate.id} style={cardStyle}>
          <small>{candidate.sourceKind === 'format' ? '格式观察' : '律师面板提交'} · {candidate.outputId}@{candidate.outputRevision} · {statusLabels[candidate.status]}</small>
          {candidate.modelSignal && (
            <small>模型信号 · {candidate.modelSignal.validated === true ? '校验通过' : candidate.modelSignal.validated === false ? '校验未通过' : '无校验'}{candidate.modelSignal.score !== null ? ' · ' + Math.round(candidate.modelSignal.score * 100) + '%' : ''}</small>
          )}
          {candidate.content && <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{candidate.content}</p>}
          {candidate.status === 'pending' && (
            <div>
              <button type="button" style={control} disabled={busy} onClick={() => setEdit({ id: candidate.id, revision: candidate.revision, content: candidate.content ?? '' })}>修改</button>
              <button type="button" style={control} disabled={busy} onClick={() => void submit('/experience/decide', {
                id: candidate.id, expectedRevision: candidate.revision, action: 'reject', threadId: candidateThread(candidate),
              })}>拒绝</button>
              <button type="button" style={control} disabled={busy} onClick={() => void submit('/experience/decide', {
                id: candidate.id, expectedRevision: candidate.revision, action: 'approve', threadId: candidateThread(candidate), redacted: candidate.kind === 'method',
              })}>{candidate.kind === 'method' ? '确认脱敏并批准' : '批准'}</button>
            </div>
          )}
          {edit?.id === candidate.id && (
            <div>
              <textarea aria-label="修改候选正文" style={control} value={edit.content} onChange={(event) => setEdit({ ...edit, content: event.target.value })} />
              <button type="button" style={control} disabled={busy} onClick={() => void submit('/experience/decide', {
                id: candidate.id, expectedRevision: edit.revision, action: 'edit', content: edit.content, threadId: candidateThread(candidate),
              }, () => setEdit(null))}>保存修改</button>
              <button type="button" style={control} disabled={busy} onClick={() => void refresh().then(() => setNotice('请比对上方候选正文，再确认采用当前版本继续编辑。')).catch((error) => setNotice(error.message))}>重读候选</button>
              {edit.revision !== candidate.revision && <button type="button" style={control} onClick={() => setEdit({ ...edit, revision: candidate.revision })}>按当前版本保留草稿</button>}
            </div>
          )}
          {candidate.status === 'approved' && candidate.kind === 'method' && (
            <button type="button" style={control} disabled={busy} onClick={() => void submit('/experience/publish', {
              id: candidate.id, action: candidate.installed ? 'uninstall' : 'install', threadId: candidateThread(candidate),
            })}>{candidate.installed ? '已安装到技能目录，撤销' : '安装静态方法'}</button>
          )}
        </article>
      ))}
    </section>
  )
}

export function MemoryLibraryPage({ activeThreadId, onNavigateApplication }: { activeThreadId?: string; onNavigateApplication?: (page: string, target?: unknown) => boolean } = {}): ReactElement {
  const [homeTab, setHomeTab] = useState<HomeTab>('personal')
  const [records, setRecords] = useState<MemoryRecordView[]>([])
  const [loading, setLoading] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ tone: 'success' | 'error' | 'info'; message: string } | null>(null)
  const [query, setQuery] = useState('')
  const [draft, setDraft] = useState<MemoryDraft | null>(null)
  const [conflictHint, setConflictHint] = useState<{ id: string; message: string } | null>(null)
  const [rereadTarget, setRereadTarget] = useState<MemoryRecordView | null>(null)
  const [purgeTarget, setPurgeTarget] = useState<MemoryRecordView | null>(null)
  const [binding, setBinding] = useState<BindingState>({ loaded: false, bound: false, caseId: null, caseName: null, bindingRevision: 0 })
  const [bindCaseId, setBindCaseId] = useState('')
  const [auditRows, setAuditRows] = useState<AuditRow[]>([])
  const [auditHistoryCount, setAuditHistoryCount] = useState(0)
  const [lastInjectedIds, setLastInjectedIds] = useState<string[]>([])
  const [assignCaseId, setAssignCaseId] = useState('')

  const refreshBinding = useCallback(async (): Promise<void> => {
    if (!activeThreadId) {
      setBinding({ loaded: true, bound: false, caseId: null, caseName: null, bindingRevision: 0 })
      return
    }
    try {
      const state = await memoryApi(`/panel/binding?threadId=${encodeURIComponent(activeThreadId)}`)
      let caseName: string | null = null
      if (state.bound && state.caseId) {
        caseName = await verifyCaseName(String(state.caseId)).catch(() => null)
      }
      setBinding({ loaded: true, bound: Boolean(state.bound), caseId: state.caseId ?? null, caseName, bindingRevision: Number(state.bindingRevision ?? 0) })
    } catch (error) {
      setNotice({ tone: 'error', message: error instanceof Error ? error.message : String(error) })
      setBinding({ loaded: true, bound: false, caseId: null, caseName: null, bindingRevision: 0 })
    }
  }, [activeThreadId])

  const refreshAudit = useCallback(async (): Promise<void> => {
    try {
      const page = await memoryApi('/audit?limit=20')
      setAuditRows(Array.isArray(page.actions) ? page.actions : [])
      setAuditHistoryCount(Array.isArray(page.history) ? page.history.length : 0)
    } catch (error) {
      setNotice({ tone: 'error', message: `审计读取未完成：${error instanceof Error ? error.message : String(error)}` })
    }
  }, [])

  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      if (homeTab === 'personal') {
        const page = await memoryApi('/records?includeInactive=1&limit=200')
        setRecords(Array.isArray(page.memories) ? page.memories : [])
      } else if (homeTab === 'case') {
        if (!binding.bound || !binding.caseId) {
          setRecords([])
        } else {
          const page = await memoryApi(`/panel/list?home=case&caseId=${encodeURIComponent(String(binding.caseId))}`)
          setRecords(Array.isArray(page.memories) ? page.memories : [])
        }
      } else {
        const page = await memoryApi(`/panel/list?home=${homeTab}`)
        setRecords(Array.isArray(page.memories) ? page.memories : [])
      }
      setNotice(null)
    } catch (error) {
      setNotice({ tone: 'error', message: error instanceof Error ? error.message : String(error) })
    } finally {
      setLoading(false)
    }
  }, [binding.bound, binding.caseId, homeTab])

  useEffect(() => { void refreshBinding() }, [refreshBinding])
  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => { void refreshAudit() }, [refreshAudit])
  useEffect(() => {
    // 「本轮实际引用」：runtime diagnostics 的 lastInjectedIds（本进程注入槽记录）。
    runtimeRequest(RUNTIME_DIAGNOSTICS_PATH + (activeThreadId ? '?threadId=' + encodeURIComponent(activeThreadId) : ''))
      .then((page) => setLastInjectedIds(Array.isArray(page?.lastInjectedIds) ? page.lastInjectedIds : []))
      .catch(() => setLastInjectedIds([]))
  }, [activeThreadId])

  /** 面板动作（expectedRevision 必带；409 时保住草稿不清表单）。 */
  const runAction = async (payload: Record<string, unknown>, memoryId: string, successMessage: string): Promise<boolean> => {
    setBusyId(memoryId)
    setNotice(null)
    try {
      await memoryApi('/audit/action', payload)
      await refresh()
      await refreshAudit()
      setNotice({ tone: 'success', message: successMessage })
      return true
    } catch (error) {
      if (errorCodeOf(error) === 'memory_revision_conflict') {
        setConflictHint({ id: memoryId, message: error instanceof Error ? error.message : String(error) })
        setRereadTarget(null)
        setNotice(null)
      } else {
        setNotice({ tone: 'error', message: error instanceof Error ? error.message : String(error) })
      }
      return false
    } finally {
      setBusyId(null)
    }
  }

  const actionPayload = (record: MemoryRecordView, extra: Record<string, unknown>): Record<string, unknown> => ({
    traceId: record.id,
    expectedRevision: revisionOf(record),
    home: homeTab === 'personal' ? 'personal' : homeTab,
    ...(homeTab === 'case' && binding.caseId ? { caseId: String(binding.caseId) } : {}),
    ...extra,
  })

  /** 重读复核：重新拉取该条，展示新版本让用户确认覆盖草稿（不自动提交）。 */
  const rereadForConflict = async (): Promise<void> => {
    setLoading(true)
    try {
      await refresh()
      const target = conflictHint
        ? records.find((record) => record.id === conflictHint.id)
          ?? (homeTab === 'personal'
            ? (await memoryApi('/records?includeInactive=1&limit=200')).memories.find((record: MemoryRecordView) => record.id === conflictHint.id) ?? null
            : null)
        : null
      if (!target) {
        setNotice({ tone: 'error', message: '未找到该记忆（可能已被永久删除）' })
        return
      }
      setRereadTarget(target)
    } finally {
      setLoading(false)
    }
  }

  const saveDraft = async (): Promise<void> => {
    if (!draft?.content.trim()) {
      setNotice({ tone: 'error', message: '记忆正文不能为空' })
      return
    }
    const tags = draft.tags.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean)
    if (!draft.id) {
      // 新建只进个人区（POST /records 落 personal home；案件/经验区条目由捕获/批准流程产生）。
      setBusyId('new')
      try {
        await memoryApi('/records', {
          content: draft.content.trim(),
          scope: 'user',
          category: draft.category,
          recallPolicy: draft.recallPolicy,
          tags,
          confidence: Number.isFinite(Number(draft.confidence)) ? Math.min(1, Math.max(0, Number(draft.confidence))) : 1,
          captureSource: 'manual',
          origin: 'manual',
        })
        setDraft(null)
        await refresh()
        await refreshAudit()
        setNotice({ tone: 'success', message: '记忆已保存到个人区' })
      } catch (error) {
        setNotice({ tone: 'error', message: error instanceof Error ? error.message : String(error) })
      } finally {
        setBusyId(null)
      }
      return
    }
    const ok = await runAction(actionPayload({ id: draft.id, revision: draft.revision } as MemoryRecordView, {
      action: 'update',
      content: draft.content.trim(),
      tags,
    }), draft.id, '记忆已更正')
    if (ok) {
      setDraft(null)
      setConflictHint(null)
      setRereadTarget(null)
    }
  }

  const editRecord = (record: MemoryRecordView): void => {
    setDraft({
      id: record.id,
      home: homeTab,
      caseId: homeTab === 'case' ? (binding.caseId ?? undefined) : undefined,
      content: record.content,
      category: record.category,
      recallPolicy: record.recallPolicy,
      tags: (record.tags ?? []).join(', '),
      confidence: String(record.confidence ?? 1),
      revision: revisionOf(record),
    })
    setConflictHint(null)
    setRereadTarget(null)
  }

  /** 「用于本会话」绑定：先核案（展示案件名）再写绑定；失败具名提示不写绑定。 */
  const bindForSession = async (): Promise<void> => {
    const caseId = bindCaseId.trim()
    if (!caseId) {
      setNotice({ tone: 'error', message: '请先填写要绑定的案件 ID' })
      return
    }
    if (!activeThreadId) {
      setNotice({ tone: 'error', message: '当前没有进行中的会话线程，无法绑定' })
      return
    }
    setBusyId('bind')
    setNotice(null)
    try {
      const caseName = await verifyCaseName(caseId)
      await memoryApi('/thread/bind', { threadId: activeThreadId, caseId })
      setBinding({ loaded: true, bound: true, caseId, caseName, bindingRevision: 0 })
      setNotice({ tone: 'success', message: `已绑定当前会话到《${caseName}》；本线程将召回该案背景` })
      await refresh()
    } catch (error) {
      setNotice({ tone: 'error', message: `绑定未完成：${error instanceof Error ? error.message : String(error)}` })
    } finally {
      setBusyId(null)
    }
  }

  const unbindSession = async (): Promise<void> => {
    if (!activeThreadId) return
    setBusyId('bind')
    try {
      await memoryApi('/panel/binding/unbind', { threadId: activeThreadId })
      setBinding({ loaded: true, bound: false, caseId: null, caseName: null, bindingRevision: 0 })
      setNotice({ tone: 'info', message: '已解绑：本线程回到未绑定（只召回已采纳个人偏好）' })
      await refresh()
    } catch (error) {
      setNotice({ tone: 'error', message: `解绑未完成：${error instanceof Error ? error.message : String(error)}` })
    } finally {
      setBusyId(null)
    }
  }

  /** 待归属条目归案：目标案件 ID 取输入框（归档动作服务端再核一次案件）。 */
  const assignRecord = async (record: MemoryRecordView): Promise<void> => {
    const caseId = assignCaseId.trim()
    if (!caseId) {
      setNotice({ tone: 'error', message: '请先在「归案目标案件 ID」填入案件 ID' })
      return
    }
    const ok = await runAction({
      action: 'assign-case',
      traceId: record.id,
      expectedRevision: revisionOf(record),
      home: 'legacy-unassigned',
      caseId,
    }, record.id, `已归案到 ${caseId}（原条目保留来源标记）`)
    if (ok) await refreshBinding()
  }

  const visibleRecords = useMemo(() => {
    const normalized = query.normalize('NFKC').toLocaleLowerCase().trim()
    if (!normalized) return records
    return records.filter((record) => `${record.content} ${(record.tags ?? []).join(' ')}`.normalize('NFKC').toLocaleLowerCase().includes(normalized))
  }, [query, records])

  const activeHint = HOME_TABS.find((tab) => tab.key === homeTab)?.hint ?? ''

  return (
    <div style={{ padding: 16, color: color.text, background: color.background, minHeight: '100%', overflow: 'auto' }} data-memory-library-page>
      <h2 style={{ margin: '0 0 4px', fontSize: 20, fontWeight: 600 }}>记忆库</h2>
      <p style={{ margin: '0 0 12px', fontSize: 12.5, color: color.muted }}>
        个人／当前案件／已批准经验三个作用域分开保存；每条显示来源与版本，编辑冲突时保住你的草稿。
      </p>

      {/* 顶部：当前线程绑定状态 + 用于本会话 */}
      <section style={cardStyle} data-memory-binding aria-label="会话绑定">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <strong style={{ fontSize: 13 }}>会话绑定</strong>
          {binding.loaded ? (
            binding.bound && binding.caseId ? (
              <span role="status" data-memory-binding-state="bound">
                当前线程已绑定：{binding.caseName ? `《${binding.caseName}》` : ''}（{binding.caseId}，绑定版本 {binding.bindingRevision}）
              </span>
            ) : (
              <span role="status" data-memory-binding-state="unbound">未绑定：本线程只召回已采纳个人偏好，案件背景不在召回范围</span>
            )
          ) : (
            <span style={{ color: color.muted }}>读取绑定状态中…</span>
          )}
          {binding.bound && (
            <button type="button" style={control} disabled={busyId === 'bind'} onClick={() => void unbindSession()} data-memory-unbind>解绑</button>
          )}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
          <input
            aria-label="绑定案件 ID"
            placeholder="案件 ID（案件页「用于本会话」或从案件列表复制）"
            value={bindCaseId}
            onChange={(event) => setBindCaseId(event.target.value)}
            style={{ ...control, flex: '1 1 260px' }}
          />
          <button type="button" style={control} disabled={busyId === 'bind'} onClick={() => void bindForSession()} data-memory-bind>用于本会话</button>
        </div>
        <p style={{ margin: '8px 0 0', fontSize: 12, color: color.muted }}>
          绑定前会先核验案件并展示案名；绑定失败不改变现有绑定。
        </p>
      </section>

      {/* 作用域页签 */}
      <div role="tablist" aria-label="记忆作用域" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
        {HOME_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={homeTab === tab.key}
            onClick={() => { setHomeTab(tab.key); setDraft(null); setConflictHint(null); setRereadTarget(null) }}
            style={{
              ...control,
              ...(homeTab === tab.key ? { background: color.accent, color: 'var(--ds-accent-foreground)', borderColor: color.accent } : {}),
            }}
            data-memory-tab={tab.key}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <p style={{ margin: '0 0 12px', fontSize: 12, color: color.muted }}>{activeHint}</p>

      {homeTab === 'legacy-unassigned' && (
        <section style={{ ...cardStyle, borderColor: color.danger }} aria-label="待归属说明">
          <p style={{ margin: 0, fontSize: 12.5, color: color.muted }}>
            待归属区原文可见，但不参加模型召回；归案前请填目标案件 ID（服务端会再次核验案件存在）。
          </p>
          <input
            aria-label="归案目标案件 ID"
            placeholder="归案目标案件 ID"
            value={assignCaseId}
            onChange={(event) => setAssignCaseId(event.target.value)}
            style={{ ...control, marginTop: 8, flex: '1 1 260px' }}
          />
        </section>
      )}

      {homeTab === 'approved-experience' && <ExperienceReview threadId={activeThreadId} inCase={binding.bound} />}

      {/* 列表 */}
      <section style={cardStyle} aria-label="记忆列表">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
          <input
            aria-label="搜索记忆"
            placeholder="搜索正文与标签"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            style={{ ...control, flex: '1 1 220px' }}
          />
          <button type="button" style={control} onClick={() => void refresh()} disabled={loading}>刷新</button>
          {homeTab === 'personal' && (
            <button type="button" style={control} onClick={() => { setDraft({ ...EMPTY_DRAFT }); setConflictHint(null); setRereadTarget(null) }}>新建记忆</button>
          )}
        </div>
        {notice && <div role={notice.tone === 'error' ? 'alert' : 'status'} style={{ color: notice.tone === 'error' ? color.danger : color.muted, marginBottom: 10 }}>{notice.message}</div>}
        {conflictHint && (
          <div style={{ border: `1px solid ${color.danger}`, borderRadius: 8, padding: 10, marginBottom: 10 }} data-memory-conflict-notice>
            <p style={{ margin: 0, color: color.danger, fontSize: 12.5 }}>已有新版本：{conflictHint.message}</p>
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button type="button" style={control} onClick={() => void rereadForConflict()} disabled={loading} data-memory-reread>重读复核</button>
              <span style={{ fontSize: 12, color: color.muted, alignSelf: 'center' }}>你的草稿已原样保留；确认覆盖前不会提交。</span>
            </div>
            {rereadTarget && (
              <div style={{ marginTop: 8, borderTop: `1px solid ${color.border}`, paddingTop: 8 }} data-memory-reread-target>
                <p style={{ margin: 0, fontSize: 12.5 }}>新版本（v{revisionOf(rereadTarget)}，{new Date(rereadTarget.updatedAt).toLocaleString()}）：</p>
                <p style={{ margin: '4px 0', whiteSpace: 'pre-wrap' }}>{rereadTarget.content}</p>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" style={control} onClick={() => editRecord(rereadTarget)}>采用新版本覆盖草稿</button>
                  <button type="button" style={control} onClick={() => setRereadTarget(null)}>保留我的草稿</button>
                </div>
              </div>
            )}
          </div>
        )}
        {loading && records.length === 0 ? (
          <p style={{ color: color.muted }}>读取中…</p>
        ) : visibleRecords.length === 0 ? (
          <p style={{ color: color.muted }}>{homeTab === 'case' && !binding.bound ? '当前线程未绑定案件；绑定后此处显示本案背景记忆。' : '此作用域暂无记忆条目。'}</p>
        ) : visibleRecords.map((record) => {
          const adoption = adoptionLabel(record)
          const tombstone = Boolean(record.deletedAt)
          const disabled = Boolean(record.disabledAt)
          return (
            <article key={record.id} style={{ border: `1px solid ${color.border}`, borderRadius: 8, padding: '10px 12px', marginBottom: 8 }}>
              <p style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 13.5, lineHeight: 1.6 }}>{record.content}</p>
              <div style={{ marginTop: 6, display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 11, color: color.faint }}>
                <span>{adoption.label}</span>
                <span>来源：{sourceLabel(record)}</span>
                <span style={{ fontFamily: 'monospace' }} data-memory-revision>v{revisionOf(record)}</span>
                <span>{CAPTURE_SOURCE_LABEL[record.captureSource]}</span>
                <span>{new Date(record.updatedAt).toLocaleString()}</span>
                {tombstone && <span>已删除（回收站）</span>}
                {!tombstone && disabled && <span>已静默（仍可管理，不注入）</span>}
                {homeTab === 'legacy-unassigned' && <span>不参加模型召回</span>}
              </div>
              {(record.tags ?? []).length > 0 && (
                <div style={{ marginTop: 6, display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  {(record.tags ?? []).map((tag) => (
                    <span key={tag} style={{ borderRadius: 999, background: 'var(--ds-subtle, transparent)', border: `1px solid ${color.border}`, padding: '1px 8px', fontSize: 10.5, color: color.muted }}>{tag}</span>
                  ))}
                </div>
              )}
              <div style={{ marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {!tombstone && (
                  <>
                    <button type="button" style={control} disabled={busyId === record.id} onClick={() => editRecord(record)}>编辑</button>
                    <button
                      type="button"
                      style={control}
                      disabled={busyId === record.id}
                      onClick={() => void runAction(actionPayload(record, { action: disabled ? 'restore' : 'disable' }), record.id, disabled ? '已恢复（版本 +1）' : '已静默（版本 +1）')}
                    >
                      {disabled ? '恢复' : '静默'}
                    </button>
                    <button
                      type="button"
                      style={control}
                      disabled={busyId === record.id}
                      onClick={() => void runAction(actionPayload(record, { action: 'delete' }), record.id, '已移入回收站（可恢复）')}
                    >
                      删除
                    </button>
                  </>
                )}
                {tombstone && (
                  <>
                    <button
                      type="button"
                      style={control}
                      disabled={busyId === record.id}
                      onClick={() => void runAction(actionPayload(record, { action: 'restore' }), record.id, '已恢复（版本 +1）')}
                    >
                      恢复
                    </button>
                    <button type="button" style={{ ...control, color: color.danger }} onClick={() => setPurgeTarget(record)}>彻底删除</button>
                  </>
                )}
                {homeTab === 'legacy-unassigned' && !tombstone && (
                  <button type="button" style={control} disabled={busyId === record.id} onClick={() => void assignRecord(record)} data-memory-assign>
                    归案
                  </button>
                )}
              </div>
            </article>
          )
        })}
      </section>

      {/* 审计区 */}
      <section style={cardStyle} aria-label="记忆审计" data-memory-audit>
        <h3 style={{ margin: '0 0 6px', fontSize: 14 }}>最近修改／恢复审计（动作·ID·版本，不含正文）</h3>
        {auditRows.length === 0 ? (
          <p style={{ margin: 0, color: color.muted, fontSize: 12.5 }}>暂无审计记录（编辑/静默/恢复/删除/归案后在此留痕）。</p>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
            <thead>
              <tr>
                {['时间', '动作', '记忆 ID', '版本', '操作者'].map((label) => (
                  <th key={label} style={{ textAlign: 'left', padding: '6px 8px', borderBottom: `1px solid ${color.border}`, color: color.muted, fontWeight: 500 }}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {auditRows.map((row) => (
                <tr key={String(row.id ?? row.ts)}>
                  <td style={{ padding: '6px 8px', borderBottom: `1px solid ${color.border}` }}>{new Date(row.ts).toLocaleString()}</td>
                  <td style={{ padding: '6px 8px', borderBottom: `1px solid ${color.border}` }}>{row.kind}{row.detail?.action ? `（${row.detail.action}）` : ''}</td>
                  <td style={{ padding: '6px 8px', borderBottom: `1px solid ${color.border}`, fontFamily: 'monospace' }}>{row.target}</td>
                  <td style={{ padding: '6px 8px', borderBottom: `1px solid ${color.border}` }}>{row.detail?.revision ?? ''}</td>
                  <td style={{ padding: '6px 8px', borderBottom: `1px solid ${color.border}` }}>{row.actor}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p style={{ margin: '8px 0 0', fontSize: 12, color: color.muted }}>
          历史版本副本索引 {auditHistoryCount} 条（kv juscite.memory.history.*；旧正文只在显式回读时使用，审计区不显示）。
        </p>
      </section>

      {/* 本轮实际引用 */}
      <section style={cardStyle} aria-label="本轮实际引用" data-memory-last-injected>
        <h3 style={{ margin: '0 0 6px', fontSize: 14 }}>本轮实际引用</h3>
        {lastInjectedIds.length === 0 ? (
          <p style={{ margin: 0, color: color.muted, fontSize: 12.5 }}>本轮没有注入记忆（或刚切换会话）。</p>
        ) : (
          <p style={{ margin: 0, fontSize: 12.5, fontFamily: 'monospace' }}>{lastInjectedIds.join(' · ')}</p>
        )}
      </section>

      {/* 编辑草稿对话框 */}
      {draft && (
        <div role="dialog" aria-label={draft.id ? '编辑记忆' : '新建记忆'} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.35)', display: 'grid', placeItems: 'center', zIndex: 60 }}>
          <div style={{ ...cardStyle, width: 'min(680px, 92vw)', maxHeight: '86vh', overflow: 'auto', marginBottom: 0 }}>
            <h3 style={{ margin: '0 0 10px', fontSize: 16 }}>{draft.id ? `编辑记忆（v${draft.revision ?? 0}）` : '新建记忆（个人区）'}</h3>
            <textarea
              aria-label="记忆正文"
              value={draft.content}
              onChange={(event) => setDraft({ ...draft, content: event.target.value })}
              maxLength={10_000}
              required
              style={{ ...control, minHeight: 120, width: '100%' }}
            />
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10, marginTop: 10 }}>
              <label style={{ display: 'grid', gap: 4, fontSize: 12.5 }}>
                分类
                <select aria-label="分类" value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value as MemoryCategoryName })} style={control}>
                  {MEMORY_CATEGORIES.map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
              </label>
              <label style={{ display: 'grid', gap: 4, fontSize: 12.5 }}>
                召回策略
                <select aria-label="召回策略" value={draft.recallPolicy} onChange={(event) => setDraft({ ...draft, recallPolicy: event.target.value as MemoryRecallPolicy })} style={control}>
                  <option value="relevant">相关时注入</option>
                  <option value="always">总是注入</option>
                </select>
              </label>
              <label style={{ display: 'grid', gap: 4, fontSize: 12.5 }}>
                标签（逗号分隔）
                <input aria-label="标签" value={draft.tags} onChange={(event) => setDraft({ ...draft, tags: event.target.value })} style={control} />
              </label>
              <label style={{ display: 'grid', gap: 4, fontSize: 12.5 }}>
                模型评分（0–1，不等于律师确认）
                <input aria-label="模型评分" type="number" min={0} max={1} step={0.05} value={draft.confidence} onChange={(event) => setDraft({ ...draft, confidence: event.target.value })} style={control} />
              </label>
            </div>
            <p style={{ fontSize: 12, color: color.muted, marginTop: 8 }}>
              含密码、密钥、验证码等凭据样式的正文会被拒绝；手机号等敏感标识仅显式确认来源可保存。
            </p>
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <button type="button" style={control} onClick={() => { setDraft(null); setConflictHint(null); setRereadTarget(null) }}>取消</button>
              <button
                type="button"
                style={{ ...control, background: color.accent, color: 'var(--ds-accent-foreground)', borderColor: color.accent }}
                disabled={busyId !== null}
                onClick={() => void saveDraft()}
                data-memory-save-draft
              >
                {busyId ? '保存中…' : '保存'}
              </button>
            </div>
            {conflictHint && draft.id === conflictHint.id && (
              <p style={{ margin: '8px 0 0', color: color.danger, fontSize: 12.5 }}>已有新版本：草稿保留中，请点列表上方「重读复核」对照新版本。</p>
            )}
          </div>
        </div>
      )}

      {/* 彻底删除确认 */}
      {purgeTarget && (
        <div role="dialog" aria-label="彻底删除确认" style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.35)', display: 'grid', placeItems: 'center', zIndex: 60 }}>
          <div style={{ ...cardStyle, width: 'min(520px, 92vw)', marginBottom: 0 }}>
            <h3 style={{ margin: '0 0 8px', fontSize: 16 }}>彻底删除（不可恢复）</h3>
            <p style={{ margin: 0, whiteSpace: 'pre-wrap', fontSize: 13 }}>{purgeTarget.content}</p>
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button type="button" style={control} onClick={() => setPurgeTarget(null)}>取消</button>
              <button
                type="button"
                style={{ ...control, color: color.danger }}
                disabled={busyId !== null}
                onClick={() => {
                  const target = purgeTarget
                  setPurgeTarget(null)
                  void runAction(actionPayload(target, { action: 'purge' }), target.id, '已彻底删除')
                }}
              >
                彻底删除
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/** 单 factory（公共构建入口；产物 client/index.js 由 packaging/scripts/build-dsh-client.mjs 生成）。 */
export default {
  name: '@juscite/dsh-memory/client',
  inject: ['slots'],
  apply(ctx: { effect: (setup: () => () => void) => void; slots: { register: (decl: typeof SLOT_DECL, factory: (ownerProps?: { activeThreadId?: string; onNavigateApplication?: (page: string, target?: unknown) => boolean }) => ReactElement) => () => void } }) {
    ctx.effect(() => ctx.slots.register(SLOT_DECL, (ownerProps) => (
      <MemoryLibraryPage
        activeThreadId={ownerProps?.activeThreadId}
        onNavigateApplication={ownerProps?.onNavigateApplication}
      />
    )))
  },
}
