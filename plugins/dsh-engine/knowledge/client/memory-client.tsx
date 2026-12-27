/**
 * P15-W02 记忆库插件页（memory-library；A0982/C011/K0126）。
 * React 由宿主 external（构建产物不打包第二份）。
 */
import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react'
import { AuditSection, BindingBanner, DraftModal, ExperienceReview, MemoryRecordCard, PurgeModal } from './memory-sections.tsx'
import {
  cardStyle, color, control, EMPTY_DRAFT, errorCodeOf, HOME_TABS, memoryApi, MEMORY_SLOT_DECL, revisionOf,
  RUNTIME_DIAGNOSTICS_PATH, runtimeRequest, verifyCaseName,
  type AuditRow, type BindingState, type HomeTab, type MemoryDraft, type MemoryRecordView,
} from './memory-shared.ts'

export { MEMORY_SLOT_DECL }

function useMemoryData(activeThreadId: string | undefined, homeTab: HomeTab) {
  const [records, setRecords] = useState<MemoryRecordView[]>([])
  const [loading, setLoading] = useState(false)
  const [notice, setNotice] = useState<{ tone: 'success' | 'error' | 'info'; message: string } | null>(null)
  const [binding, setBinding] = useState<BindingState>({ loaded: false, bound: false, caseId: null, caseName: null, bindingRevision: 0 })
  const [auditRows, setAuditRows] = useState<AuditRow[]>([])
  const [auditHistoryCount, setAuditHistoryCount] = useState(0)
  const [lastInjectedIds, setLastInjectedIds] = useState<string[]>([])

  const refreshBinding = useCallback(async () => {
    if (!activeThreadId) { setBinding({ loaded: true, bound: false, caseId: null, caseName: null, bindingRevision: 0 }); return }
    try {
      const state = await memoryApi(`/panel/binding?threadId=${encodeURIComponent(activeThreadId)}`)
      const caseName = state.bound && state.caseId ? await verifyCaseName(String(state.caseId)).catch(() => null) : null
      setBinding({ loaded: true, bound: Boolean(state.bound), caseId: state.caseId ?? null, caseName, bindingRevision: Number(state.bindingRevision ?? 0) })
    } catch (error) {
      setNotice({ tone: 'error', message: error instanceof Error ? error.message : String(error) })
      setBinding({ loaded: true, bound: false, caseId: null, caseName: null, bindingRevision: 0 })
    }
  }, [activeThreadId])

  const refreshAudit = useCallback(async () => {
    try {
      const page = await memoryApi('/audit?limit=20')
      setAuditRows(Array.isArray(page.actions) ? page.actions : [])
      setAuditHistoryCount(Array.isArray(page.history) ? page.history.length : 0)
    } catch (error) { setNotice({ tone: 'error', message: `审计读取未完成：${error instanceof Error ? error.message : String(error)}` }) }
  }, [])

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      if (homeTab === 'personal') setRecords((await memoryApi('/records?includeInactive=1&limit=200')).memories ?? [])
      else if (homeTab === 'case') setRecords(binding.bound && binding.caseId ? ((await memoryApi(`/panel/list?home=case&caseId=${encodeURIComponent(String(binding.caseId))}`)).memories ?? []) : [])
      else setRecords((await memoryApi(`/panel/list?home=${homeTab}`)).memories ?? [])
      setNotice(null)
    } catch (error) { setNotice({ tone: 'error', message: error instanceof Error ? error.message : String(error) }) }
    finally { setLoading(false) }
  }, [binding.bound, binding.caseId, homeTab])

  useEffect(() => { void refreshBinding() }, [refreshBinding])
  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => { void refreshAudit() }, [refreshAudit])
  useEffect(() => {
    runtimeRequest(RUNTIME_DIAGNOSTICS_PATH + (activeThreadId ? '?threadId=' + encodeURIComponent(activeThreadId) : ''))
      .then((page) => setLastInjectedIds(Array.isArray(page?.lastInjectedIds) ? page.lastInjectedIds : []))
      .catch(() => setLastInjectedIds([]))
  }, [activeThreadId])

  return { records, loading, setLoading, notice, setNotice, binding, setBinding, auditRows, auditHistoryCount, lastInjectedIds, refresh, refreshBinding, refreshAudit }
}

function ConflictNotice({ hint, target, loading, onReread, onAdopt, onKeep }: {
  hint: { id: string; message: string }; target: MemoryRecordView | null; loading: boolean;
  onReread: () => void; onAdopt: (r: MemoryRecordView) => void; onKeep: () => void;
}): ReactElement {
  return (
    <div style={{ border: `1px solid ${color.danger}`, borderRadius: 8, padding: 10, marginBottom: 10 }} data-memory-conflict-notice>
      <p style={{ margin: 0, color: color.danger, fontSize: 12.5 }}>已有新版本：{hint.message}</p>
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <button type="button" style={control} onClick={onReread} disabled={loading} data-memory-reread>重读复核</button>
        <span style={{ fontSize: 12, color: color.muted, alignSelf: 'center' }}>你的草稿已原样保留；确认覆盖前不会提交。</span>
      </div>
      {target && (
        <div style={{ marginTop: 8, borderTop: `1px solid ${color.border}`, paddingTop: 8 }} data-memory-reread-target>
          <p style={{ margin: 0, fontSize: 12.5 }}>新版本（v{revisionOf(target)}，{new Date(target.updatedAt).toLocaleString()}）：</p>
          <p style={{ margin: '4px 0', whiteSpace: 'pre-wrap' }}>{target.content}</p>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" style={control} onClick={() => onAdopt(target)}>采用新版本覆盖草稿</button>
            <button type="button" style={control} onClick={onKeep}>保留我的草稿</button>
          </div>
        </div>
      )}
    </div>
  )
}

function useSessionBindingActions(data: ReturnType<typeof useMemoryData>, activeThreadId: string | undefined, bindCaseId: string, setBusyId: (v: string | null) => void) {
  const bindForSession = async () => {
    const caseId = bindCaseId.trim()
    if (!caseId) { data.setNotice({ tone: 'error', message: '请先填写要绑定的案件 ID' }); return }
    if (!activeThreadId) { data.setNotice({ tone: 'error', message: '当前没有进行中的会话线程，无法绑定' }); return }
    setBusyId('bind'); data.setNotice(null)
    try {
      const caseName = await verifyCaseName(caseId)
      await memoryApi('/thread/bind', { threadId: activeThreadId, caseId })
      data.setBinding({ loaded: true, bound: true, caseId, caseName, bindingRevision: 0 })
      data.setNotice({ tone: 'success', message: `已绑定当前会话到《${caseName}》；本线程将召回该案背景` })
      await data.refresh()
    } catch (error) { data.setNotice({ tone: 'error', message: `绑定未完成：${error instanceof Error ? error.message : String(error)}` }) }
    finally { setBusyId(null) }
  }
  const unbindSession = async () => {
    if (!activeThreadId) return
    setBusyId('bind')
    try {
      await memoryApi('/panel/binding/unbind', { threadId: activeThreadId })
      data.setBinding({ loaded: true, bound: false, caseId: null, caseName: null, bindingRevision: 0 })
      data.setNotice({ tone: 'info', message: '已解绑：本线程回到未绑定（只召回已采纳个人偏好）' })
      await data.refresh()
    } catch (error) { data.setNotice({ tone: 'error', message: `解绑未完成：${error instanceof Error ? error.message : String(error)}` }) }
    finally { setBusyId(null) }
  }
  return { bindForSession, unbindSession }
}

function useMemoryActions(data: ReturnType<typeof useMemoryData>, opts: { homeTab: HomeTab; assignCaseId: string; draft: MemoryDraft | null; setDraft: (d: MemoryDraft | null) => void; conflictHint: { id: string; message: string } | null; setConflictHint: (v: { id: string; message: string } | null) => void; setRereadTarget: (v: MemoryRecordView | null) => void; setBusyId: (v: string | null) => void }) {
  const { homeTab, assignCaseId, draft, setDraft, conflictHint, setConflictHint, setRereadTarget, setBusyId } = opts
  const actionPayload = (record: MemoryRecordView, extra: Record<string, unknown>) => ({
    traceId: record.id, expectedRevision: revisionOf(record), home: homeTab,
    ...(homeTab === 'case' && data.binding.caseId ? { caseId: String(data.binding.caseId) } : {}), ...extra,
  })
  const runAction = async (payload: Record<string, unknown>, memoryId: string, successMessage: string) => {
    setBusyId(memoryId); data.setNotice(null)
    try {
      await memoryApi('/audit/action', payload)
      await data.refresh(); await data.refreshAudit()
      data.setNotice({ tone: 'success', message: successMessage })
      return true
    } catch (error) {
      if (errorCodeOf(error) === 'memory_revision_conflict') {
        setConflictHint({ id: memoryId, message: error instanceof Error ? error.message : String(error) }); setRereadTarget(null); data.setNotice(null)
      } else data.setNotice({ tone: 'error', message: error instanceof Error ? error.message : String(error) })
      return false
    } finally { setBusyId(null) }
  }
  const rereadForConflict = async () => {
    data.setLoading(true)
    try {
      await data.refresh()
      const target = conflictHint ? data.records.find((r) => r.id === conflictHint.id)
        ?? (homeTab === 'personal' ? (await memoryApi('/records?includeInactive=1&limit=200')).memories.find((r: MemoryRecordView) => r.id === conflictHint.id) ?? null : null) : null
      if (!target) { data.setNotice({ tone: 'error', message: '未找到该记忆（可能已被永久删除）' }); return }
      setRereadTarget(target)
    } finally { data.setLoading(false) }
  }
  const saveDraft = async () => {
    if (!draft?.content.trim()) { data.setNotice({ tone: 'error', message: '记忆正文不能为空' }); return }
    const tags = draft.tags.split(/[,，]/).map((t) => t.trim()).filter(Boolean)
    if (!draft.id) {
      setBusyId('new')
      try {
        await memoryApi('/records', {
          content: draft.content.trim(), scope: 'user', category: draft.category, recallPolicy: draft.recallPolicy, tags,
          confidence: Number.isFinite(Number(draft.confidence)) ? Math.min(1, Math.max(0, Number(draft.confidence))) : 1, captureSource: 'manual', origin: 'manual',
        })
        setDraft(null); await data.refresh(); await data.refreshAudit(); data.setNotice({ tone: 'success', message: '记忆已保存到个人区' })
      } catch (error) { data.setNotice({ tone: 'error', message: error instanceof Error ? error.message : String(error) }) }
      finally { setBusyId(null) }
      return
    }
    if (await runAction(actionPayload({ id: draft.id, revision: draft.revision } as MemoryRecordView, { action: 'update', content: draft.content.trim(), tags }), draft.id, '记忆已更正')) {
      setDraft(null); setConflictHint(null); setRereadTarget(null)
    }
  }
  const assignRecord = async (record: MemoryRecordView) => {
    const caseId = assignCaseId.trim()
    if (!caseId) { data.setNotice({ tone: 'error', message: '请先在「归案目标案件 ID」填入案件 ID' }); return }
    if (await runAction({ action: 'assign-case', traceId: record.id, expectedRevision: revisionOf(record), home: 'legacy-unassigned', caseId }, record.id, `已归案到 ${caseId}（原条目保留来源标记）`)) await data.refreshBinding()
  }
  return { actionPayload, runAction, rereadForConflict, saveDraft, assignRecord }
}

export function MemoryLibraryPage({ activeThreadId }: { activeThreadId?: string; onNavigateApplication?: (page: string, target?: unknown) => boolean } = {}): ReactElement {
  const [homeTab, setHomeTab] = useState<HomeTab>('personal'), [busyId, setBusyId] = useState<string | null>(null), [query, setQuery] = useState('')
  const [draft, setDraft] = useState<MemoryDraft | null>(null), [conflictHint, setConflictHint] = useState<{ id: string; message: string } | null>(null)
  const [rereadTarget, setRereadTarget] = useState<MemoryRecordView | null>(null), [purgeTarget, setPurgeTarget] = useState<MemoryRecordView | null>(null)
  const [bindCaseId, setBindCaseId] = useState(''), [assignCaseId, setAssignCaseId] = useState('')
  const data = useMemoryData(activeThreadId, homeTab)
  const bindActions = useSessionBindingActions(data, activeThreadId, bindCaseId, setBusyId)
  const actions = useMemoryActions(data, { homeTab, assignCaseId, draft, setDraft, conflictHint, setConflictHint, setRereadTarget, setBusyId })
  const editRecord = (r: MemoryRecordView) => {
    setDraft({ id: r.id, home: homeTab, caseId: homeTab === 'case' ? (data.binding.caseId ?? undefined) : undefined, content: r.content, category: r.category, recallPolicy: r.recallPolicy, tags: (r.tags ?? []).join(', '), confidence: String(r.confidence ?? 1), revision: revisionOf(r) })
    setConflictHint(null); setRereadTarget(null)
  }
  const visibleRecords = useMemo(() => {
    const q = query.normalize('NFKC').toLocaleLowerCase().trim()
    return q ? data.records.filter((r) => `${r.content} ${(r.tags ?? []).join(' ')}`.normalize('NFKC').toLocaleLowerCase().includes(q)) : data.records
  }, [query, data.records])
  return (
    <div style={{ padding: 16, color: color.text, background: color.background, minHeight: '100%', overflow: 'auto' }} data-memory-library-page>
      <h2 style={{ margin: '0 0 4px', fontSize: 20, fontWeight: 600 }}>记忆库</h2>
      <p style={{ margin: '0 0 12px', fontSize: 12.5, color: color.muted }}>个人／当前案件／已批准经验三个作用域分开保存；每条显示来源与版本，编辑冲突时保住你的草稿。</p>
      <BindingBanner binding={data.binding} bindCaseId={bindCaseId} setBindCaseId={setBindCaseId} busyId={busyId} onBind={() => void bindActions.bindForSession()} onUnbind={() => void bindActions.unbindSession()} />
      <div role="tablist" aria-label="记忆作用域" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
        {HOME_TABS.map((tab) => <button key={tab.key} type="button" role="tab" aria-selected={homeTab === tab.key} onClick={() => { setHomeTab(tab.key); setDraft(null); setConflictHint(null); setRereadTarget(null) }} style={{ ...control, ...(homeTab === tab.key ? { background: color.accent, color: 'var(--ds-accent-foreground)', borderColor: color.accent } : {}) }} data-memory-tab={tab.key}>{tab.label}</button>)}
      </div>
      <p style={{ margin: '0 0 12px', fontSize: 12, color: color.muted }}>{HOME_TABS.find((t) => t.key === homeTab)?.hint ?? ''}</p>
      {homeTab === 'legacy-unassigned' && (
        <section style={{ ...cardStyle, borderColor: color.danger }} aria-label="待归属说明">
          <p style={{ margin: 0, fontSize: 12.5, color: color.muted }}>待归属区原文可见，但不参加模型召回；归案前请填目标案件 ID（服务端会再次核验案件存在）。</p>
          <input aria-label="归案目标案件 ID" placeholder="归案目标案件 ID" value={assignCaseId} onChange={(e) => setAssignCaseId(e.target.value)} style={{ ...control, marginTop: 8, flex: '1 1 260px' }} />
        </section>
      )}
      {homeTab === 'approved-experience' && <ExperienceReview threadId={activeThreadId} inCase={data.binding.bound} />}
      <section style={cardStyle} aria-label="记忆列表">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
          <input aria-label="搜索记忆" placeholder="搜索正文与标签" value={query} onChange={(e) => setQuery(e.target.value)} style={{ ...control, flex: '1 1 220px' }} />
          <button type="button" style={control} onClick={() => void data.refresh()} disabled={data.loading}>刷新</button>
          {homeTab === 'personal' && <button type="button" style={control} onClick={() => { setDraft({ ...EMPTY_DRAFT }); setConflictHint(null); setRereadTarget(null) }}>新建记忆</button>}
        </div>
        {data.notice && <div role={data.notice.tone === 'error' ? 'alert' : 'status'} style={{ color: data.notice.tone === 'error' ? color.danger : color.muted, marginBottom: 10 }}>{data.notice.message}</div>}
        {conflictHint && <ConflictNotice hint={conflictHint} target={rereadTarget} loading={data.loading} onReread={() => void actions.rereadForConflict()} onAdopt={editRecord} onKeep={() => setRereadTarget(null)} />}
        {data.loading && data.records.length === 0 ? <p style={{ color: color.muted }}>读取中…</p>
          : visibleRecords.length === 0 ? <p style={{ color: color.muted }}>{homeTab === 'case' && !data.binding.bound ? '当前线程未绑定案件；绑定后此处显示本案背景记忆。' : '此作用域暂无记忆条目。'}</p>
            : visibleRecords.map((r) => (
              <MemoryRecordCard key={r.id} record={r} homeTab={homeTab} busy={busyId === r.id} onEdit={() => editRecord(r)}
                onToggleDisable={(disabled) => void actions.runAction(actions.actionPayload(r, { action: disabled ? 'restore' : 'disable' }), r.id, disabled ? '已恢复（版本 +1）' : '已静默（版本 +1）')}
                onDelete={() => void actions.runAction(actions.actionPayload(r, { action: 'delete' }), r.id, '已移入回收站（可恢复）')}
                onRestore={() => void actions.runAction(actions.actionPayload(r, { action: 'restore' }), r.id, '已恢复（版本 +1）')}
                onPurge={() => setPurgeTarget(r)} onAssign={() => void actions.assignRecord(r)} />
            ))}
      </section>
      <AuditSection auditRows={data.auditRows} auditHistoryCount={data.auditHistoryCount} lastInjectedIds={data.lastInjectedIds} />
      {draft && <DraftModal draft={draft} setDraft={setDraft} busyId={busyId} conflictHint={conflictHint} onClose={() => { setDraft(null); setConflictHint(null); setRereadTarget(null) }} onSave={() => void actions.saveDraft()} />}
      {purgeTarget && <PurgeModal target={purgeTarget} busyId={busyId} onCancel={() => setPurgeTarget(null)} onConfirm={() => { const t = purgeTarget; setPurgeTarget(null); void actions.runAction(actions.actionPayload(t, { action: 'purge' }), t.id, '已彻底删除') }} />}
    </div>
  )
}
