import type { ReactElement } from 'react'
import { QrCode, X } from 'lucide-react'
import type { ClawAddImDialogProps } from './SidebarClawDialogHelpers'
import { ClawConfigureOverview, ClawDialogFooter, ClawManageSelection } from './SidebarClawDialogSections'
import { ClawStepContent } from './SidebarClawDialogStepContent'
import { useClawAddImDialogState } from './sidebar-claw-dialog-state'

export function ClawAddImDialog(props: ClawAddImDialogProps): ReactElement {
  const { mode, onClose, t } = props
  const { dialogTitle, dialogSubtitle, showEmptyState, isManageSelection, ctx } = useClawAddImDialogState(props)

  return (
    <div className="ds-no-drag fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-sm">
      <div className="flex max-h-[min(860px,calc(100vh-32px))] w-full max-w-[1080px] flex-col overflow-hidden rounded-[28px] border border-ds-border bg-ds-elevated shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-[color-mix(in_srgb,var(--ds-border-muted)_60%,transparent)] px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <QrCode className="h-4 w-4 text-accent" strokeWidth={1.9} />
              <h2 className="truncate text-[17px] font-semibold text-ds-ink">{dialogTitle}</h2>
            </div>
            <p className="mt-1 max-w-[680px] text-[13px] leading-5 text-ds-faint">{dialogSubtitle}</p>
          </div>
          <button
            type="button" onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-ds-faint transition hover:bg-ds-hover hover:text-ds-ink"
            aria-label={t('clawAddImClose')} title={t('clawAddImClose')}
          >
            <X className="h-4 w-4" strokeWidth={1.9} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 md:px-6">
          <div className="mx-auto w-full max-w-[900px]">
            {showEmptyState ? (
              <div className="rounded-[24px] border border-dashed border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-bg-main)_35%,transparent)] p-8 text-center">
                <div className="text-[15px] font-semibold text-ds-ink">{mode === 'edit' ? t('clawManageImEmptyTitle') : t('clawAddImEmptyTitle')}</div>
                <p className="mx-auto mt-2 max-w-[420px] text-[13px] leading-6 text-ds-faint">{mode === 'edit' ? t('clawManageImEmptyDesc') : t('clawAddImEmptyDesc')}</p>
              </div>
            ) : isManageSelection ? (
              <ClawManageSelection ctx={ctx} />
            ) : (
              <>
                <ClawConfigureOverview ctx={ctx} />
                <ClawStepContent ctx={ctx} />
              </>
            )}
          </div>
        </div>

        <ClawDialogFooter ctx={ctx} />
      </div>
    </div>
  )
}
