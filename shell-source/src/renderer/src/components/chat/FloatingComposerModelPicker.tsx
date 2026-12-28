import type { ReactElement } from 'react'
import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { ModelProviderModelGroup } from '@shared/ds-gui-api'
import { ModelBrandIcon } from './ModelBrandIcon'
import type { ComposerReasoningEffort } from './fmp-placement'
import { FloatingModelMenuPortal, useFloatingPickerState, type FloatingPickerState } from './fmp-menu'

export {
  calculateFloatingMenuPlacement,
  calculateFloatingSubmenuPlacement,
  composerReasoningEffortRequestValue,
  normalizeComposerReasoningEffort,
  resolveComposerDisplayModel,
  type ComposerReasoningEffort
} from './fmp-placement'

type Props = {
  compact: boolean
  mode: 'select' | 'combobox'
  composerModel: string
  composerProviderId?: string
  composerPickList: string[]
  composerModelGroups?: ModelProviderModelGroup[]
  canChangeModel: boolean
  stretch?: boolean
  composerReasoningEffort?: string
  onComposerModelChange: (modelId: string, providerId?: string) => void
  onModelMenuOpen?: () => void
  onComposerReasoningEffortChange?: (effort: ComposerReasoningEffort) => void
}

const COMBOBOX_MENU_CLASS =
  'fixed z-[1000] overflow-x-hidden overflow-y-auto rounded-[22px] border border-ds-border bg-white p-1.5 text-[12.5px] shadow-[0_18px_50px_rgba(15,23,42,0.16)] dark:bg-ds-card'
const SELECT_MENU_CLASS =
  'fixed z-[1000] overflow-x-hidden overflow-y-auto rounded-[22px] border border-ds-border bg-white p-1.5 text-[13px] text-ds-muted shadow-[0_22px_64px_rgba(15,23,42,0.18)] dark:bg-ds-card'

export function FloatingComposerModelPicker({
  compact,
  mode,
  composerModel,
  composerProviderId = '',
  composerPickList,
  composerModelGroups = [],
  canChangeModel,
  stretch = false,
  composerReasoningEffort = 'high',
  onComposerModelChange,
  onModelMenuOpen,
  onComposerReasoningEffortChange
}: Props): ReactElement {
  const { t } = useTranslation('common')
  const state = useFloatingPickerState({
    composerModel, composerProviderId, composerPickList, composerModelGroups,
    composerReasoningEffort, onComposerModelChange, onModelMenuOpen, onComposerReasoningEffortChange, t
  })
  const portalMenu = state.menuOpen && canChangeModel ? (
    <FloatingModelMenuPortal
      className={mode === 'combobox' ? COMBOBOX_MENU_CLASS : SELECT_MENU_CLASS}
      composerModel={composerModel}
      composerModelGroups={composerModelGroups}
      state={state}
      t={t}
    />
  ) : null

  return mode === 'combobox' ? (
    <ComboboxPickerTrigger compact={compact} stretch={stretch} canChangeModel={canChangeModel} state={state} modelHeading={t('composerModel')} controlsLabel={t('composerModelControls')} portalMenu={portalMenu} />
  ) : (
    <SelectPickerTrigger compact={compact} canChangeModel={canChangeModel} state={state} controlsLabel={t('composerModelControls')} portalMenu={portalMenu} />
  )
}

type TriggerProps = {
  compact: boolean
  stretch?: boolean
  canChangeModel: boolean
  state: FloatingPickerState
  modelHeading?: string
  controlsLabel: string
  portalMenu: ReactElement | null
}

function ComboboxPickerTrigger({ compact, stretch, canChangeModel, state, modelHeading, controlsLabel, portalMenu }: TriggerProps): ReactElement {
  const tone = canChangeModel ? 'text-ds-muted hover:bg-ds-hover hover:text-ds-ink' : 'text-ds-faint'
  const width = stretch ? 'min-w-0 flex-1 max-w-[284px]' : compact ? 'w-[184px] max-w-[184px] shrink-0' : 'w-[248px] max-w-[260px] shrink-0'
  return (
    <div ref={(node) => { state.pickerRef.current = node }} className={`ds-composer-model-picker ds-no-drag relative flex h-9 items-center rounded-full transition ${width} ${tone}`} title={state.controlsTitle}>
      <span className="sr-only">{modelHeading}</span>
      <button
        type="button"
        disabled={!canChangeModel}
        onClick={state.toggleMenu}
        title={state.controlsTitle}
        aria-expanded={state.menuOpen}
        aria-haspopup="menu"
        aria-label={controlsLabel}
        className={`flex h-9 min-w-0 flex-1 items-center gap-1 rounded-full py-2 pl-3 pr-1 text-[13px] font-medium outline-none transition ${
          canChangeModel
            ? 'text-current focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--ds-accent)_25%,transparent)]'
            : 'cursor-not-allowed text-ds-faint'
        }`}
      >
        <ModelBrandIcon brand={state.currentBrand} className={`ds-model-brand-dot ds-model-brand-${state.currentBrand}`} />
        <span className="shrink-0 whitespace-nowrap">{state.modelLabel}</span>
        {state.reasoningEnabled ? <span className="ml-auto shrink-0 whitespace-nowrap text-[12px] font-semibold text-ds-faint">{state.currentReasoningLabel}</span> : null}
        <span className="mr-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-ds-faint">
          <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.8} />
        </span>
      </button>
      {portalMenu}
    </div>
  )
}

function SelectPickerTrigger({ compact, canChangeModel, state, controlsLabel, portalMenu }: TriggerProps): ReactElement {
  const tone = canChangeModel ? 'text-ds-muted hover:bg-ds-hover hover:text-ds-ink' : 'text-ds-faint'
  return (
    <div ref={(node) => { state.pickerRef.current = node }} className={`ds-composer-model-picker ds-no-drag relative h-9 shrink-0 items-center rounded-full transition ${tone} ${compact ? 'max-w-[220px]' : 'max-w-[320px]'}`}>
      <button
        type="button"
        disabled={!canChangeModel}
        onClick={state.toggleMenu}
        className={`flex h-9 max-w-full items-center gap-1.5 rounded-full px-2.5 text-[13.5px] font-semibold transition disabled:cursor-not-allowed ${canChangeModel ? 'hover:bg-ds-hover' : ''}`}
        aria-expanded={state.menuOpen}
        aria-haspopup="menu"
        aria-label={controlsLabel}
        title={controlsLabel}
      >
        <ModelBrandIcon brand={state.currentBrand} className={`ds-model-brand-dot ds-model-brand-${state.currentBrand}`} />
        <span className="shrink-0 whitespace-nowrap">{state.modelLabel}</span>
        {state.reasoningEnabled ? <span className="ml-auto shrink-0 whitespace-nowrap text-ds-faint">{state.currentReasoningLabel}</span> : null}
        <ChevronDown className="ml-0.5 h-3.5 w-3.5 shrink-0 text-ds-faint" strokeWidth={1.8} />
      </button>
      {portalMenu}
    </div>
  )
}
