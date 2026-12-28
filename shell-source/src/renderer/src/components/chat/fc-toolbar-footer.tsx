import type { ReactElement } from 'react'
import type { TFunction } from 'i18next'
import { BarChart3, Square } from 'lucide-react'
import type { ModelProviderModelGroup } from '@shared/ds-gui-api'
import type { NormalizedThread } from '../../agent/types'
import { SendIcon } from '../icons/SendIcon'
import { formatCompactNumber, formatPercent, formatUsageEstimate, type ThreadUsageState } from '../../hooks/use-thread-usage'
import { FloatingComposerModelPicker, type ComposerReasoningEffort } from './FloatingComposerModelPicker'
import { NewConversationProjectPicker } from './NewConversationProjectPicker'

type FcToolbarEndProps = {
  compact: boolean; hideModelPicker: boolean; modelPickerMode: 'select' | 'combobox'
  composerModel: string; composerProviderId?: string; composerPickList: string[]
  composerModelGroups: ModelProviderModelGroup[]; composerReasoningEffort?: string
  canChangeModel: boolean; stretchModelPicker: boolean
  onComposerModelChange: (modelId: string, providerId?: string) => void
  onModelMenuOpen?: () => void
  onComposerReasoningEffortChange?: (effort: ComposerReasoningEffort) => void
  busy: boolean; hasActiveWork?: boolean; hasInput: boolean
  interruptChoice: 'queue' | 'guide'; setInterruptChoice: (c: 'queue' | 'guide') => void
  primaryActionDisabled: boolean; primaryActionLabel: string
  onInterrupt: (options?: { discard?: boolean }) => void
  onSend: () => void; onInterruptAndSend?: () => void; onPrimaryAction: () => void; t: TFunction
}

function FcSendControls({
  busy, hasActiveWork, hasInput, interruptChoice, setInterruptChoice,
  primaryActionDisabled, primaryActionLabel, onInterrupt, onSend, onInterruptAndSend, onPrimaryAction, t
}: FcToolbarEndProps): ReactElement {
  const activeCls = 'bg-zinc-950 text-white shadow-[0_10px_22px_rgba(15,23,42,0.22)] dark:bg-white dark:text-zinc-950'
  const idleCls = 'bg-transparent text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-white/10'
  return (
    <>
      {busy ? (
        <button
          type="button" onClick={() => onInterrupt()}
          className="ds-no-drag flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-zinc-950 text-white shadow-[0_10px_22px_rgba(15,23,42,0.22)] transition hover:bg-zinc-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
          aria-label={t('interrupt')} title={t('interrupt')}
        >
          <Square className="h-3.5 w-3.5 fill-current" strokeWidth={2.4} />
        </button>
      ) : null}
      {(busy || hasActiveWork) && hasInput && onInterruptAndSend ? (
        <>
          <button
            type="button" onClick={() => { setInterruptChoice('queue'); onSend() }}
            className={`ds-no-drag flex h-10 shrink-0 items-center gap-1.5 rounded-l-[20px] px-4 text-[12px] font-semibold transition ${
              interruptChoice === 'queue' ? activeCls : `border border-r-0 border-zinc-950/20 dark:border-white/30 ${idleCls}`
            }`}
          >
            {t('queueMessage')}
          </button>
          <button
            type="button" onClick={() => { setInterruptChoice('guide'); onInterruptAndSend() }}
            className={`ds-no-drag flex h-10 shrink-0 items-center gap-1.5 rounded-r-[20px] px-4 text-[12px] font-semibold transition ${
              interruptChoice === 'guide' ? activeCls : `border border-l-0 border-zinc-950/20 dark:border-white/30 ${idleCls}`
            }`}
          >
            {t('composerInterruptAndSend')}
          </button>
        </>
      ) : (
        <button
          type="button" disabled={primaryActionDisabled} onClick={onPrimaryAction}
          className="ds-no-drag flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-zinc-950 text-white shadow-[0_10px_22px_rgba(15,23,42,0.22)] transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:bg-ds-card disabled:text-ds-faint disabled:shadow-none dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200 dark:disabled:bg-ds-card dark:disabled:text-ds-faint"
          aria-label={primaryActionLabel} title={primaryActionLabel}
        >
          <SendIcon className="h-4 w-4" />
        </button>
      )}
    </>
  )
}

export function FcToolbarEnd(props: FcToolbarEndProps): ReactElement {
  return (
    <div className={`flex min-w-0 items-center justify-end gap-1.5 ${props.stretchModelPicker ? 'flex-1' : 'shrink-0'}`}>
      {props.hideModelPicker ? null : (
        <FloatingComposerModelPicker
          compact={props.compact} mode={props.modelPickerMode} composerModel={props.composerModel}
          composerProviderId={props.composerProviderId} composerPickList={props.composerPickList}
          composerModelGroups={props.composerModelGroups} composerReasoningEffort={props.composerReasoningEffort}
          canChangeModel={props.canChangeModel} stretch={props.stretchModelPicker}
          onComposerModelChange={props.onComposerModelChange} onModelMenuOpen={props.onModelMenuOpen}
          onComposerReasoningEffortChange={props.onComposerReasoningEffortChange}
        />
      )}
      <FcSendControls {...props} />
    </div>
  )
}

function FcUsageBadge({
  threadUsageState, language, billingNote, t
}: {
  threadUsageState: ThreadUsageState; language: string; billingNote: string; t: TFunction
}): ReactElement {
  const usage = threadUsageState.usage
  const title = usage
    ? t('sessionUsageDetailsTitle', {
        tokens: formatCompactNumber(usage.totalTokens), cost: '', saved: '',
        cache: formatPercent(usage.cacheHitRate), cached: formatCompactNumber(usage.cachedTokens),
        miss: formatCompactNumber(usage.cacheMissTokens), turns: usage.turns
      })
    : t('sessionUsageUnavailable')
  return (
    <div
      className="ds-composer-usage ds-no-drag inline-flex min-h-7 max-w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 overflow-visible rounded-lg border border-ds-border-muted bg-[color-mix(in_srgb,var(--ds-surface-card)_72%,transparent)] px-2.5 py-0.5 text-[12.5px] font-medium leading-5 text-ds-muted shadow-sm"
      title={title}
    >
      <BarChart3 className="h-3.5 w-3.5 shrink-0 text-ds-faint" strokeWidth={1.9} />
      {usage ? (
        <>
          <span className="ds-composer-usage-tokens shrink-0 truncate tabular-nums">
            {t('sessionUsageTokens', { tokens: formatCompactNumber(usage.totalTokens) })}
          </span>
          {usage.costs !== undefined && (
            <>
              <span className="text-ds-faint">·</span>
              <span className="shrink-0 tabular-nums" title={billingNote}>{formatUsageEstimate(usage, language)}</span>
            </>
          )}
          {usage.tokenEconomySavingsTokens > 0 ? (
            <>
              <span className="ds-composer-usage-context-savings-separator text-ds-faint">·</span>
              <span
                className="ds-composer-usage-context-savings shrink-0 tabular-nums text-emerald-700 dark:text-emerald-300"
                title={t('sessionUsageContextSavingsTitle', { tokens: formatCompactNumber(usage.tokenEconomySavingsTokens) })}
              >
                {t('sessionUsageContextSavingsShort', { tokens: formatCompactNumber(usage.tokenEconomySavingsTokens) })}
              </span>
            </>
          ) : null}
          <span className="ds-composer-usage-cache-separator text-ds-faint">·</span>
          <span className="ds-composer-usage-cache shrink-0 truncate tabular-nums">
            {t('sessionUsageCache', { cache: formatPercent(usage.cacheHitRate) })}
          </span>
          <span className="ds-composer-usage-turns-separator text-ds-faint">·</span>
          <span className="ds-composer-usage-turns shrink-0 truncate tabular-nums">
            {t('sessionUsageTurns', { turns: usage.turns })}
          </span>
        </>
      ) : (
        <span className="shrink-0 text-ds-faint">
          {threadUsageState.loading ? t('sessionUsageLoading') : t('sessionUsageUnavailable')}
        </span>
      )}
    </div>
  )
}

export function FcFooter({
  threads, workspaceRoot, workspaceRoots, runtimeReady, onSelectWorkspace, onPickWorkspace, onClearWorkspace,
  showThreadUsageFooter, threadUsageState, language, billingNote, footerHint, t
}: {
  threads: NormalizedThread[]; workspaceRoot: string; workspaceRoots: string[]; runtimeReady: boolean
  onSelectWorkspace?: (workspaceRoot: string) => void; onPickWorkspace?: () => void; onClearWorkspace?: () => void
  showThreadUsageFooter: boolean; threadUsageState: ThreadUsageState; language: string; billingNote: string
  footerHint: string; t: TFunction
}): ReactElement {
  return (
    <div className="ds-composer-footer mt-1 flex min-h-7 flex-wrap items-center justify-between gap-x-2.5 gap-y-1.5 px-3">
      <div className="ds-composer-footer-left flex min-w-0 flex-1 flex-wrap items-center gap-2">
        {onSelectWorkspace ? (
          <NewConversationProjectPicker
            threads={threads} workspaceRoot={workspaceRoot} workspaceRoots={workspaceRoots}
            runtimeReady={runtimeReady} onSelectWorkspace={onSelectWorkspace}
            onPickWorkspace={onPickWorkspace ?? (() => {})} onClearWorkspace={onClearWorkspace ?? (() => {})} t={t}
          />
        ) : null}
        {showThreadUsageFooter ? (
          <FcUsageBadge threadUsageState={threadUsageState} language={language} billingNote={billingNote} t={t} />
        ) : null}
      </div>
      {footerHint ? (
        <div className="ds-composer-footer-hint min-w-0 flex-1 text-right text-[12.5px] font-medium text-ds-faint">
          <span className="block truncate">{footerHint}</span>
        </div>
      ) : null}
    </div>
  )
}
