import type { ReactElement } from 'react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ChatBlock } from '../../agent/types'
import { useChatStore } from '../../store/chat-store'
import { SlotOutlet } from '../../slots/SlotOutlet'
import { MarkdownBlock } from './tl-bubble-shared'

export type ApprovalBlock = Extract<ChatBlock, { kind: 'approval' }>
const APPROVAL_HOLD_MS = 8000
const APPROVAL_TICK_MS = 50
const RISK_LABELS: Record<string, string> = { low: '低风险', medium: '中风险', high: '高风险', critical: '极高风险' }
const IMPACT_LABELS: Record<string, string> = { count: '影响数量', amount: '金额', deadline: '期限', status: '变更状态' }

function approvalRiskLevel(risk: ApprovalBlock['risk']): string | undefined {
  if (typeof risk === 'string') return risk.trim().toLowerCase() || undefined
  if (risk && typeof risk === 'object' && typeof risk.level === 'string') return risk.level
  return undefined
}

function approvalRiskImpact(risk: ApprovalBlock['risk']): Array<{ kind: string; path: string; value: string | number }> {
  if (!risk || typeof risk !== 'object' || !Array.isArray(risk.impact)) return []
  return risk.impact as Array<{ kind: string; path: string; value: string | number }>
}

function isSevereApprovalRisk(level: string | undefined): boolean {
  const normalized = (level ?? '').toLowerCase()
  return normalized === 'critical' || normalized === 'hard-deny' || normalized === 'hard_deny'
}

function useApprovalHold(buttonsDisabled: boolean) {
  const [holdProgress, setHoldProgress] = useState(0)
  const [unlocked, setUnlocked] = useState(false)
  const holdTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const holdStartedAtRef = useRef<number | null>(null)

  const stopHold = (resetProgress: boolean): void => {
    if (holdTimerRef.current !== null) { clearInterval(holdTimerRef.current); holdTimerRef.current = null }
    holdStartedAtRef.current = null
    if (resetProgress) setHoldProgress(0)
  }

  useEffect(() => () => stopHold(false), [])

  const beginHold = (): void => {
    if (buttonsDisabled || unlocked || holdStartedAtRef.current !== null) return
    holdStartedAtRef.current = Date.now()
    setHoldProgress(0)
    holdTimerRef.current = setInterval(() => {
      const startedAt = holdStartedAtRef.current
      if (startedAt === null) return
      const elapsed = Date.now() - startedAt
      if (elapsed >= APPROVAL_HOLD_MS) { setHoldProgress(1); setUnlocked(true); stopHold(false) }
      else setHoldProgress(elapsed / APPROVAL_HOLD_MS)
    }, APPROVAL_TICK_MS)
  }

  return { holdProgress, unlocked, beginHold, cancelHold: () => { if (!unlocked) stopHold(true) } }
}

function ApprovalHeader({
  block,
  riskLevel,
  severe,
  done,
  remainingSeconds
}: {
  block: ApprovalBlock
  riskLevel: string | undefined
  severe: boolean
  done: boolean
  remainingSeconds: number | null
}): ReactElement {
  const { t } = useTranslation('common')
  return (
    <div className="flex flex-wrap items-center gap-2 font-semibold text-accent">
      {t('approvalTitle')}
      {block.source ? (
        <span data-approval-source={block.source} className="rounded border border-ds-border bg-ds-card px-1.5 text-[11px] font-medium text-ds-muted">
          来源：{block.source}
        </span>
      ) : null}
      {block.lane ? (
        <span data-approval-lane={block.lane} className="rounded border border-ds-border px-1.5 text-[11px] font-medium text-ds-muted">
          通道：{block.lane}
        </span>
      ) : null}
      {riskLevel ? (
        <span data-approval-risk={riskLevel} className={severe ? 'rounded border border-ds-danger px-1.5 text-[11px] text-ds-danger' : 'rounded border border-ds-border px-1.5 text-[11px] text-ds-muted'}>
          {t('approvalRisk.' + riskLevel, { defaultValue: RISK_LABELS[riskLevel] ?? riskLevel })}
        </span>
      ) : null}
      {!done && remainingSeconds !== null ? (
        <span data-approval-remaining={remainingSeconds} className="ml-auto text-[11.5px] font-medium text-ds-muted">
          剩余 {remainingSeconds} 秒
        </span>
      ) : null}
    </div>
  )
}

function ApprovalReasonInput({
  reason,
  disabled,
  onChange,
  onSubmitDeny
}: {
  reason: string
  disabled: boolean
  onChange: (value: string) => void
  onSubmitDeny: () => void
}): ReactElement {
  const [composing, setComposing] = useState(false)
  const composingRef = useRef(false)
  return (
    <div className="mt-3">
      <input
        type="text"
        data-approval-reason
        aria-label="审批理由（可选）"
        placeholder="审批理由（可选，回车提交拒绝）"
        className="w-full rounded-lg border border-ds-border bg-ds-card px-2.5 py-1.5 text-[13px] text-ds-ink focus:border-[color-mix(in_srgb,var(--ds-accent)_40%,transparent)] focus:outline-none"
        value={reason}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        onCompositionStart={() => { composingRef.current = true; setComposing(true) }}
        onCompositionEnd={() => { composingRef.current = false; setComposing(false) }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          const nativeComposing = (event.nativeEvent as KeyboardEvent & { isComposing?: boolean }).isComposing === true
          event.preventDefault()
          if (composingRef.current || composing || nativeComposing || event.keyCode === 229) return
          onSubmitDeny()
        }}
      />
    </div>
  )
}

function ApprovalHoldControl({
  disabled,
  unlocked,
  holdProgress,
  beginHold,
  cancelHold
}: {
  disabled: boolean
  unlocked: boolean
  holdProgress: number
  beginHold: () => void
  cancelHold: () => void
}): ReactElement {
  const leftSec = Math.max(0, Math.ceil((APPROVAL_HOLD_MS * (1 - holdProgress)) / 1000))
  return (
    <div className="mt-2" data-approval-hold-section>
      <button
        type="button"
        data-approval-hold-confirm
        disabled={disabled || unlocked}
        className="rounded-lg border border-ds-danger px-3 py-1.5 text-[12.5px] font-medium text-ds-danger disabled:opacity-50"
        onPointerDown={(e) => { e.preventDefault(); beginHold() }}
        onPointerUp={cancelHold}
        onPointerLeave={cancelHold}
        onPointerCancel={cancelHold}
        onMouseDown={(e) => { e.preventDefault(); beginHold() }}
        onMouseUp={cancelHold}
        onMouseLeave={cancelHold}
        onTouchStart={beginHold}
        onTouchEnd={cancelHold}
        onTouchCancel={cancelHold}
      >
        {unlocked ? '已解锁，可执行' : `按住确认 8 秒解锁（剩余 ${leftSec} 秒）`}
      </button>
      <span data-approval-hold-progress={holdProgress.toFixed(2)} data-approval-unlocked={unlocked ? 'true' : 'false'} className="sr-only" />
    </div>
  )
}

function ApprovalPendingActions({
  block,
  reason,
  onReasonChange,
  severe,
  buttonsDisabled,
  canAllow,
  locallyExpired,
  hold,
  onSubmit
}: {
  block: ApprovalBlock
  reason: string
  onReasonChange: (value: string) => void
  severe: boolean
  buttonsDisabled: boolean
  canAllow: boolean
  locallyExpired: boolean
  hold: ReturnType<typeof useApprovalHold>
  onSubmit: (decision: 'allow' | 'deny') => void
}): ReactElement {
  const { t } = useTranslation('common')
  return (
    <>
      <SlotOutlet slot="approval.detail" ownerProps={{ approvalId: block.id, toolName: block.toolName ?? null, summary: block.summary }} />
      <ApprovalReasonInput reason={reason} disabled={buttonsDisabled} onChange={onReasonChange} onSubmitDeny={() => onSubmit('deny')} />
      {severe ? (
        <ApprovalHoldControl disabled={buttonsDisabled} unlocked={hold.unlocked} holdProgress={hold.holdProgress} beginHold={hold.beginHold} cancelHold={hold.cancelHold} />
      ) : null}
      {locallyExpired ? (
        <p data-approval-local-expired="true" className="mt-2 text-[12px] font-medium text-ds-muted">倒计时已结束，等待服务端状态</p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" data-approval-allow disabled={!canAllow} aria-disabled={!canAllow} className="rounded-lg bg-ds-success px-3 py-1.5 text-[13px] font-medium text-white hover:bg-[color-mix(in_srgb,var(--ds-success)_85%,black)] disabled:opacity-50" onClick={() => onSubmit('allow')}>
          {t('approvalAllow')}
        </button>
        <button type="button" data-approval-deny disabled={buttonsDisabled} aria-disabled={buttonsDisabled} className="rounded-lg border border-ds-border bg-ds-card px-3 py-1.5 text-[13px] font-medium text-ds-ink hover:bg-ds-hover disabled:opacity-50" onClick={() => onSubmit('deny')}>
          {t('approvalDeny')}
        </button>
      </div>
    </>
  )
}

function approvalStatusLabel(status: ApprovalBlock['status'], t: (k: string, opts?: Record<string, unknown>) => string): string {
  if (status === 'allowed') return t('approvalAllowed')
  if (status === 'denied') return t('approvalDenied')
  if (status === 'expired') return t('approvalExpired', { defaultValue: '审批已过期' })
  if (status === 'cancelled') return t('approvalCancelled', { defaultValue: '审批已取消' })
  if (status === 'error') return t('approvalFailed')
  return t('approvalPending')
}

function ApprovalBodySection({
  block,
  riskImpact,
  preview,
  previewConfirmed,
  buttonsDisabled,
  onPreviewConfirm
}: {
  block: ApprovalBlock
  riskImpact: Array<{ kind: string; path: string; value: string | number }>
  preview: string
  previewConfirmed: boolean
  buttonsDisabled: boolean
  onPreviewConfirm: (checked: boolean) => void
}): ReactElement {
  const { t } = useTranslation('common')
  return (
    <>
      {riskImpact.length ? (
        <dl className="mt-1 flex flex-wrap gap-x-3 text-[12px] text-ds-muted">
          {riskImpact.map(({ kind, path, value }, index) => (
            <div key={path + ':' + index} className="flex gap-1">
              <dt>{t('approvalImpact.' + kind, { defaultValue: IMPACT_LABELS[kind] ?? kind })}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {block.toolName ? <div className="mt-1 text-[12px] text-ds-muted">{t('approvalTool', { name: block.toolName })}</div> : null}
      <MarkdownBlock text={block.summary} className="mt-2 text-[14px] text-ds-ink" />
      {block.reason ? <div data-approval-reason-note className="mt-1 text-[12px] text-ds-muted">审批说明：{block.reason}</div> : null}
      {block.errorMessage ? <MarkdownBlock text={block.errorMessage} className="mt-2 text-[12px] text-ds-danger" /> : null}
      {preview ? (
        <div className="mt-2" data-approval-preview-section>
          <pre data-approval-content-preview className="max-h-56 overflow-auto whitespace-pre-wrap rounded-lg border border-ds-border bg-ds-subtle p-2 text-[12px] text-ds-ink">{preview}</pre>
          <label className="mt-1.5 flex items-center gap-2 text-[12px] text-ds-muted">
            <input type="checkbox" data-approval-preview-confirm checked={previewConfirmed} disabled={buttonsDisabled} onChange={(e) => onPreviewConfirm(e.target.checked)} />
            已核对工具正文
          </label>
        </div>
      ) : null}
    </>
  )
}

export function ApprovalBubble({ block }: { block: ApprovalBlock }): ReactElement {
  const { t } = useTranslation('common')
  const resolveApproval = useChatStore((s) => s.resolveApproval)
  const done = block.status !== 'pending'
  const hasExpiresAt = typeof block.expiresAt === 'number' && Number.isFinite(block.expiresAt)
  const [now, setNow] = useState(() => Date.now())
  const [reason, setReason] = useState('')
  const [previewConfirmed, setPreviewConfirmed] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const firedRef = useRef(false)

  useEffect(() => {
    if (done || !hasExpiresAt) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [done, hasExpiresAt, block.expiresAt])

  const remainingMs = hasExpiresAt ? Math.max(0, block.expiresAt! - now) : null
  const remainingSeconds = remainingMs === null ? null : Math.ceil(remainingMs / 1000)
  const locallyExpired = !done && remainingMs !== null && remainingMs <= 0
  const riskLevel = approvalRiskLevel(block.risk)
  const riskImpact = approvalRiskImpact(block.risk)
  const severe = isSevereApprovalRisk(riskLevel)
  const preview = typeof block.preview === 'string' && block.preview.trim() ? block.preview : ''
  const buttonsDisabled = done || locallyExpired || submitting
  const hold = useApprovalHold(buttonsDisabled)
  const canAllow = !buttonsDisabled && (!severe || hold.unlocked) && (!preview || previewConfirmed)

  const submitDecision = async (decision: 'allow' | 'deny'): Promise<void> => {
    if (buttonsDisabled || firedRef.current) return
    if (decision === 'allow' && ((severe && !hold.unlocked) || (preview && !previewConfirmed))) return
    firedRef.current = true
    setSubmitting(true)
    try { await resolveApproval(block.id, decision, reason.trim() || undefined) } finally { setSubmitting(false) }
  }

  const cardTone = block.status === 'error' || block.status === 'denied'
    ? 'border-[color-mix(in_srgb,var(--ds-danger)_50%,transparent)] bg-[var(--ds-danger-soft)]'
    : 'border-[color-mix(in_srgb,var(--ds-accent)_35%,transparent)] bg-[linear-gradient(180deg,var(--ds-approval-wash-from),var(--ds-approval-wash-to))] text-ds-ink'

  return (
    <div data-approval-card data-approval-status={block.status} data-approval-severe={severe ? 'true' : 'false'} className={`rounded-[22px] border px-4 py-4 leading-6 shadow-[0_12px_30px_rgba(86,103,136,0.04)] ${cardTone}`}>
      <ApprovalHeader block={block} riskLevel={riskLevel} severe={severe} done={done} remainingSeconds={remainingSeconds} />
      <ApprovalBodySection block={block} riskImpact={riskImpact} preview={preview} previewConfirmed={previewConfirmed} buttonsDisabled={buttonsDisabled} onPreviewConfirm={setPreviewConfirmed} />
      {!done ? (
        <ApprovalPendingActions block={block} reason={reason} onReasonChange={setReason} severe={severe} buttonsDisabled={buttonsDisabled} canAllow={canAllow} locallyExpired={locallyExpired} hold={hold} onSubmit={(d) => void submitDecision(d)} />
      ) : (
        <p className="mt-2 text-[12px] font-medium text-ds-muted" data-approval-status-label>{approvalStatusLabel(block.status, t)}</p>
      )}
    </div>
  )
}
