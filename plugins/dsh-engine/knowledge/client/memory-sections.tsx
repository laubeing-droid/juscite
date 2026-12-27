import { useCallback, useEffect, useState, type ReactElement } from 'react'
import {
  adoptionLabel, CAPTURE_SOURCE_LABEL, cardStyle, color, control, errorCodeOf, memoryApi, MEMORY_CATEGORIES, revisionOf, sourceLabel,
  type AuditRow, type BindingState, type ExperienceCandidate, type HomeTab, type MemoryCategoryName, type MemoryDraft, type MemoryRecallPolicy, type MemoryRecordView,
} from './memory-shared.ts'

const STATUS_LABELS = { pending: '待律师审阅', approved: '律师已批准', rejected: '律师已拒绝', stale: '来源已变化', withdrawn: '已撤回' }

function CandidateCard({ candidate, threadId, busy, edit, setEdit, submit, refresh, setNotice }: {
  candidate: ExperienceCandidate; threadId?: string; busy: boolean;
  edit: { id: string; revision: number; content: string } | null;
  setEdit: (v: { id: string; revision: number; content: string } | null) => void;
  submit: (path: string, payload: object, completed?: () => void) => Promise<void>;
  refresh: () => Promise<void>; setNotice: (s: string) => void;
}): ReactElement {
  const cThread = candidate.caseId ? threadId : undefined
  return (
    <article style={cardStyle}>
      <small>{candidate.sourceKind === 'format' ? '格式观察' : '律师面板提交'} · {candidate.outputId}@{candidate.outputRevision} · {STATUS_LABELS[candidate.status]}</small>
      {candidate.modelSignal && (
        <small>模型信号 · {candidate.modelSignal.validated === true ? '校验通过' : candidate.modelSignal.validated === false ? '校验未通过' : '无校验'}{candidate.modelSignal.score !== null ? ' · ' + Math.round(candidate.modelSignal.score * 100) + '%' : ''}</small>
      )}
      {candidate.content && <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{candidate.content}</p>}
      {candidate.status === 'pending' && (
        <div>
          <button type="button" style={control} disabled={busy} onClick={() => setEdit({ id: candidate.id, revision: candidate.revision, content: candidate.content ?? '' })}>修改</button>
          <button type="button" style={control} disabled={busy} onClick={() => void submit('/experience/decide', { id: candidate.id, expectedRevision: candidate.revision, action: 'reject', threadId: cThread })}>拒绝</button>
          <button type="button" style={control} disabled={busy} onClick={() => void submit('/experience/decide', { id: candidate.id, expectedRevision: candidate.revision, action: 'approve', threadId: cThread, redacted: candidate.kind === 'method' })}>{candidate.kind === 'method' ? '确认脱敏并批准' : '批准'}</button>
        </div>
      )}
      {edit?.id === candidate.id && (
        <div>
          <textarea aria-label="修改候选正文" style={control} value={edit.content} onChange={(e) => setEdit({ ...edit, content: e.target.value })} />
          <button type="button" style={control} disabled={busy} onClick={() => void submit('/experience/decide', { id: candidate.id, expectedRevision: edit.revision, action: 'edit', content: edit.content, threadId: cThread }, () => setEdit(null))}>保存修改</button>
          <button type="button" style={control} disabled={busy} onClick={() => void refresh().then(() => setNotice('请比对上方候选正文，再确认采用当前版本继续编辑。')).catch((err) => setNotice(err.message))}>重读候选</button>
          {edit.revision !== candidate.revision && <button type="button" style={control} onClick={() => setEdit({ ...edit, revision: candidate.revision })}>按当前版本保留草稿</button>}
        </div>
      )}
      {candidate.status === 'approved' && candidate.kind === 'method' && (
        <button type="button" style={control} disabled={busy} onClick={() => void submit('/experience/publish', { id: candidate.id, action: candidate.installed ? 'uninstall' : 'install', threadId: cThread })}>{candidate.installed ? '已安装到技能目录，撤销' : '安装静态方法'}</button>
      )}
    </article>
  )
}

export function ExperienceReview({ threadId, inCase }: { threadId?: string; inCase: boolean }): ReactElement {
  const [candidates, setCandidates] = useState<ExperienceCandidate[]>([])
  const [text, setText] = useState('')
  const [kind, setKind] = useState<ExperienceCandidate['kind']>('experience')
  const [method, setMethod] = useState('chronology')
  const [edit, setEdit] = useState<{ id: string; revision: number; content: string } | null>(null)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const suffix = threadId ? '?threadId=' + encodeURIComponent(threadId) : ''
  const refresh = useCallback(async () => { setCandidates((await memoryApi('/experience/candidates' + suffix)).candidates) }, [suffix])
  useEffect(() => { setEdit(null); setText(''); void refresh().catch((err) => setNotice(err.message)) }, [refresh])
  async function submit(path: string, payload: object, completed?: () => void) {
    setBusy(true); setNotice('')
    try { await memoryApi(path, payload); completed?.(); await refresh() }
    catch (error) { setNotice(errorCodeOf(error) === 'memory_revision_conflict' ? '候选已改变。请重读当前版本，原编辑稿仍保留。' : (error instanceof Error ? error.message : String(error))) }
    finally { setBusy(false) }
  }
  return (
    <section style={cardStyle} aria-label="经验候选">
      <h3>经验候选</h3>
      <p style={{ color: color.muted }}>格式学习已关闭。须有人工提交来源后才能开始，仅统计白名单格式操作。</p>
      <button type="button" style={control} disabled={busy} onClick={() => void submit('/learning/observe', { action: 'clear' })}>清空观察缓冲</button>
      <label>候选正文 <textarea style={control} value={text} onChange={(e) => setText(e.target.value)} /></label>
      <label>类型 <select style={control} value={kind} onChange={(e) => setKind(e.target.value as ExperienceCandidate['kind'])}>
        <option value="experience">经验</option>{!inCase && <option value="preference">个人偏好</option>}<option value="method">方法</option>
      </select></label>
      {kind === 'method' && <label>静态方法 <select style={control} value={method} onChange={(e) => setMethod(e.target.value)}>
        <option value="chronology">整理时间线</option><option value="issue-checklist">列出待核实争点</option><option value="citation-review">核对引用</option>
      </select></label>}
      <button type="button" style={control} disabled={busy || !text.trim()} onClick={() => void submit('/experience/candidates', { outputId: crypto.randomUUID(), outputRevision: 0, content: text, kind, method, threadId }, () => setText(''))}>沉淀为候选</button>
      {notice && <p role="status">{notice}</p>}
      {candidates.map((c) => <CandidateCard key={c.id} candidate={c} threadId={threadId} busy={busy} edit={edit} setEdit={setEdit} submit={submit} refresh={refresh} setNotice={setNotice} />)}
    </section>
  )
}

export function BindingBanner({ binding, bindCaseId, setBindCaseId, busyId, onBind, onUnbind }: {
  binding: BindingState; bindCaseId: string; setBindCaseId: (v: string) => void; busyId: string | null; onBind: () => void; onUnbind: () => void;
}): ReactElement {
  return (
    <section style={cardStyle} data-memory-binding aria-label="会话绑定">
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <strong style={{ fontSize: 13 }}>会话绑定</strong>
        {binding.loaded ? (binding.bound && binding.caseId
          ? <span role="status" data-memory-binding-state="bound">当前线程已绑定：{binding.caseName ? `《${binding.caseName}》` : ''}（{binding.caseId}，绑定版本 {binding.bindingRevision}）</span>
          : <span role="status" data-memory-binding-state="unbound">未绑定：本线程只召回已采纳个人偏好，案件背景不在召回范围</span>)
          : <span style={{ color: color.muted }}>读取绑定状态中…</span>}
        {binding.bound && <button type="button" style={control} disabled={busyId === 'bind'} onClick={onUnbind} data-memory-unbind>解绑</button>}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
        <input aria-label="绑定案件 ID" placeholder="案件 ID（案件页「用于本会话」或从案件列表复制）" value={bindCaseId} onChange={(e) => setBindCaseId(e.target.value)} style={{ ...control, flex: '1 1 260px' }} />
        <button type="button" style={control} disabled={busyId === 'bind'} onClick={onBind} data-memory-bind>用于本会话</button>
      </div>
      <p style={{ margin: '8px 0 0', fontSize: 12, color: color.muted }}>绑定前会先核验案件并展示案名；绑定失败不改变现有绑定。</p>
    </section>
  )
}

export function MemoryRecordCard({ record, homeTab, busy, onEdit, onToggleDisable, onDelete, onRestore, onPurge, onAssign }: {
  record: MemoryRecordView; homeTab: HomeTab; busy: boolean;
  onEdit: () => void; onToggleDisable: (disabled: boolean) => void; onDelete: () => void; onRestore: () => void; onPurge: () => void; onAssign: () => void;
}): ReactElement {
  const adoption = adoptionLabel(record)
  const tombstone = Boolean(record.deletedAt)
  const disabled = Boolean(record.disabledAt)
  return (
    <article style={{ border: `1px solid ${color.border}`, borderRadius: 8, padding: '10px 12px', marginBottom: 8 }}>
      <p style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 13.5, lineHeight: 1.6 }}>{record.content}</p>
      <div style={{ marginTop: 6, display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 11, color: color.faint }}>
        <span>{adoption.label}</span><span>来源：{sourceLabel(record)}</span>
        <span style={{ fontFamily: 'monospace' }} data-memory-revision>v{revisionOf(record)}</span>
        <span>{CAPTURE_SOURCE_LABEL[record.captureSource]}</span><span>{new Date(record.updatedAt).toLocaleString()}</span>
        {tombstone && <span>已删除（回收站）</span>}
        {!tombstone && disabled && <span>已静默（仍可管理，不注入）</span>}
        {homeTab === 'legacy-unassigned' && <span>不参加模型召回</span>}
      </div>
      {(record.tags ?? []).length > 0 && (
        <div style={{ marginTop: 6, display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {(record.tags ?? []).map((tag) => <span key={tag} style={{ borderRadius: 999, background: 'var(--ds-subtle, transparent)', border: `1px solid ${color.border}`, padding: '1px 8px', fontSize: 10.5, color: color.muted }}>{tag}</span>)}
        </div>
      )}
      <div style={{ marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {!tombstone ? <>
          <button type="button" style={control} disabled={busy} onClick={onEdit}>编辑</button>
          <button type="button" style={control} disabled={busy} onClick={() => onToggleDisable(disabled)}>{disabled ? '恢复' : '静默'}</button>
          <button type="button" style={control} disabled={busy} onClick={onDelete}>删除</button>
        </> : <>
          <button type="button" style={control} disabled={busy} onClick={onRestore}>恢复</button>
          <button type="button" style={{ ...control, color: color.danger }} onClick={onPurge}>彻底删除</button>
        </>}
        {homeTab === 'legacy-unassigned' && !tombstone && <button type="button" style={control} disabled={busy} onClick={onAssign} data-memory-assign>归案</button>}
      </div>
    </article>
  )
}

export function AuditSection({ auditRows, auditHistoryCount, lastInjectedIds }: { auditRows: AuditRow[]; auditHistoryCount: number; lastInjectedIds: string[] }): ReactElement {
  return <>
    <section style={cardStyle} aria-label="记忆审计" data-memory-audit>
      <h3 style={{ margin: '0 0 6px', fontSize: 14 }}>最近修改／恢复审计（动作·ID·版本，不含正文）</h3>
      {auditRows.length === 0 ? <p style={{ margin: 0, color: color.muted, fontSize: 12.5 }}>暂无审计记录（编辑/静默/恢复/删除/归案后在此留痕）。</p> : (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
          <thead><tr>{['时间', '动作', '记忆 ID', '版本', '操作者'].map((lbl) => <th key={lbl} style={{ textAlign: 'left', padding: '6px 8px', borderBottom: `1px solid ${color.border}`, color: color.muted, fontWeight: 500 }}>{lbl}</th>)}</tr></thead>
          <tbody>{auditRows.map((row) => (
            <tr key={String(row.id ?? row.ts)}>
              <td style={{ padding: '6px 8px', borderBottom: `1px solid ${color.border}` }}>{new Date(row.ts).toLocaleString()}</td>
              <td style={{ padding: '6px 8px', borderBottom: `1px solid ${color.border}` }}>{row.kind}{row.detail?.action ? `（${row.detail.action}）` : ''}</td>
              <td style={{ padding: '6px 8px', borderBottom: `1px solid ${color.border}`, fontFamily: 'monospace' }}>{row.target}</td>
              <td style={{ padding: '6px 8px', borderBottom: `1px solid ${color.border}` }}>{row.detail?.revision ?? ''}</td>
              <td style={{ padding: '6px 8px', borderBottom: `1px solid ${color.border}` }}>{row.actor}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <p style={{ margin: '8px 0 0', fontSize: 12, color: color.muted }}>历史版本副本索引 {auditHistoryCount} 条（kv juscite.memory.history.*；旧正文只在显式回读时使用，审计区不显示）。</p>
    </section>
    <section style={cardStyle} aria-label="本轮实际引用" data-memory-last-injected>
      <h3 style={{ margin: '0 0 6px', fontSize: 14 }}>本轮实际引用</h3>
      {lastInjectedIds.length === 0 ? <p style={{ margin: 0, color: color.muted, fontSize: 12.5 }}>本轮没有注入记忆（或刚切换会话）。</p> : <p style={{ margin: 0, fontSize: 12.5, fontFamily: 'monospace' }}>{lastInjectedIds.join(' · ')}</p>}
    </section>
  </>
}

export function DraftModal({ draft, setDraft, busyId, conflictHint, onClose, onSave }: {
  draft: MemoryDraft; setDraft: (d: MemoryDraft) => void; busyId: string | null;
  conflictHint: { id: string; message: string } | null; onClose: () => void; onSave: () => void;
}): ReactElement {
  return (
    <div role="dialog" aria-label={draft.id ? '编辑记忆' : '新建记忆'} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.35)', display: 'grid', placeItems: 'center', zIndex: 60 }}>
      <div style={{ ...cardStyle, width: 'min(680px, 92vw)', maxHeight: '86vh', overflow: 'auto', marginBottom: 0 }}>
        <h3 style={{ margin: '0 0 10px', fontSize: 16 }}>{draft.id ? `编辑记忆（v${draft.revision ?? 0}）` : '新建记忆（个人区）'}</h3>
        <textarea aria-label="记忆正文" value={draft.content} onChange={(e) => setDraft({ ...draft, content: e.target.value })} maxLength={10_000} required style={{ ...control, minHeight: 120, width: '100%' }} />
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10, marginTop: 10 }}>
          <label style={{ display: 'grid', gap: 4, fontSize: 12.5 }}>分类
            <select aria-label="分类" value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value as MemoryCategoryName })} style={control}>
              {MEMORY_CATEGORIES.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label style={{ display: 'grid', gap: 4, fontSize: 12.5 }}>召回策略
            <select aria-label="召回策略" value={draft.recallPolicy} onChange={(e) => setDraft({ ...draft, recallPolicy: e.target.value as MemoryRecallPolicy })} style={control}>
              <option value="relevant">相关时注入</option><option value="always">总是注入</option>
            </select>
          </label>
          <label style={{ display: 'grid', gap: 4, fontSize: 12.5 }}>标签（逗号分隔）
            <input aria-label="标签" value={draft.tags} onChange={(e) => setDraft({ ...draft, tags: e.target.value })} style={control} />
          </label>
          <label style={{ display: 'grid', gap: 4, fontSize: 12.5 }}>模型评分（0–1，不等于律师确认）
            <input aria-label="模型评分" type="number" min={0} max={1} step={0.05} value={draft.confidence} onChange={(e) => setDraft({ ...draft, confidence: e.target.value })} style={control} />
          </label>
        </div>
        <p style={{ fontSize: 12, color: color.muted, marginTop: 8 }}>含密码、密钥、验证码等凭据样式的正文会被拒绝；手机号等敏感标识仅显式确认来源可保存。</p>
        <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
          <button type="button" style={control} onClick={onClose}>取消</button>
          <button type="button" style={{ ...control, background: color.accent, color: 'var(--ds-accent-foreground)', borderColor: color.accent }} disabled={busyId !== null} onClick={onSave} data-memory-save-draft>{busyId ? '保存中…' : '保存'}</button>
        </div>
        {conflictHint && draft.id === conflictHint.id && <p style={{ margin: '8px 0 0', color: color.danger, fontSize: 12.5 }}>已有新版本：草稿保留中，请点列表上方「重读复核」对照新版本。</p>}
      </div>
    </div>
  )
}

export function PurgeModal({ target, busyId, onCancel, onConfirm }: {
  target: MemoryRecordView; busyId: string | null; onCancel: () => void; onConfirm: () => void;
}): ReactElement {
  return (
    <div role="dialog" aria-label="彻底删除确认" style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.35)', display: 'grid', placeItems: 'center', zIndex: 60 }}>
      <div style={{ ...cardStyle, width: 'min(520px, 92vw)', marginBottom: 0 }}>
        <h3 style={{ margin: '0 0 8px', fontSize: 16 }}>彻底删除（不可恢复）</h3>
        <p style={{ margin: 0, whiteSpace: 'pre-wrap', fontSize: 13 }}>{target.content}</p>
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <button type="button" style={control} onClick={onCancel}>取消</button>
          <button type="button" style={{ ...control, color: color.danger }} disabled={busyId !== null} onClick={onConfirm}>彻底删除</button>
        </div>
      </div>
    </div>
  )
}
