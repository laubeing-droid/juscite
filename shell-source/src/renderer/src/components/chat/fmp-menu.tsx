import { useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { Brain, Check, ChevronRight, Gauge } from 'lucide-react'
import type { TFunction } from 'i18next'
import type { ModelProviderModelGroup } from '@shared/ds-gui-api'
import { brandForModel, type ModelBrand } from '../../lib/model-brand'
import { ModelBrandIcon } from './ModelBrandIcon'
import {
  brandForProviderGroup,
  buildFloatingStyle,
  buildProviderMenuGroups,
  calculateFloatingMenuPlacement,
  calculateFloatingSubmenuPlacement,
  currentBodyZoom,
  estimatedModelSubmenuHeight,
  FLOATING_MENU_MAX_HEIGHT,
  FLOATING_MENU_WIDTH,
  FLOATING_SUBMENU_MAX_HEIGHT,
  FLOATING_SUBMENU_WIDTH,
  fullModelLabel,
  normalizeComposerReasoningEffort,
  REASONING_OPTIONS,
  reasoningLabelKey,
  resolveComposerDisplayModel,
  type ComposerModelMenuGroup,
  type ComposerReasoningEffort,
  type FloatingMenuPlacement,
  type FloatingSubmenuPlacement
} from './fmp-placement'

export type PickerStateInput = {
  composerModel: string
  composerProviderId: string
  composerPickList: string[]
  composerModelGroups: ModelProviderModelGroup[]
  composerReasoningEffort: string
  onComposerModelChange: (modelId: string, providerId?: string) => void
  onModelMenuOpen?: () => void
  onComposerReasoningEffortChange?: (effort: ComposerReasoningEffort) => void
  t: TFunction<'common'>
}

function useFloatingMenuDismiss(
  menuOpen: boolean,
  setMenuOpen: (open: boolean) => void,
  pickerRef: MutableRefObject<HTMLElement | null>,
  menuRef: MutableRefObject<HTMLDivElement | null>,
  submenuRef: MutableRefObject<HTMLDivElement | null>
): void {
  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (pickerRef.current?.contains(target) || menuRef.current?.contains(target) || submenuRef.current?.contains(target)) return
      setMenuOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [menuOpen, setMenuOpen, pickerRef, menuRef, submenuRef])
}

function useMenuPlacements(
  menuOpen: boolean,
  activeProviderGroup: ComposerModelMenuGroup | null,
  pickerRef: MutableRefObject<HTMLElement | null>,
  menuRef: MutableRefObject<HTMLDivElement | null>,
  submenuRef: MutableRefObject<HTMLDivElement | null>,
  providerRowRefs: MutableRefObject<Map<string, HTMLButtonElement>>
): { menuPlacement: FloatingMenuPlacement | null; submenuPlacement: FloatingSubmenuPlacement | null } {
  const [menuPlacement, setMenuPlacement] = useState<FloatingMenuPlacement | null>(null)
  const [submenuPlacement, setSubmenuPlacement] = useState<FloatingSubmenuPlacement | null>(null)

  useEffect(() => {
    if (!menuOpen) { setMenuPlacement(null); setSubmenuPlacement(null); return }
    const update = (): void => {
      const picker = pickerRef.current
      if (!picker) return
      setMenuPlacement(calculateFloatingMenuPlacement({
        anchorRect: picker.getBoundingClientRect(),
        menuHeight: menuRef.current?.offsetHeight ?? 0,
        viewportHeight: window.innerHeight,
        viewportWidth: window.innerWidth,
        coordinateScale: currentBodyZoom()
      }))
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => { window.removeEventListener('resize', update); window.removeEventListener('scroll', update, true) }
  }, [menuOpen, pickerRef, menuRef])

  useEffect(() => {
    if (!menuOpen || !activeProviderGroup) { setSubmenuPlacement(null); return }
    const update = (): void => {
      const row = providerRowRefs.current.get(activeProviderGroup.providerId)
      if (!row) return
      setSubmenuPlacement(calculateFloatingSubmenuPlacement({
        anchorRect: row.getBoundingClientRect(),
        submenuHeight: submenuRef.current?.offsetHeight || estimatedModelSubmenuHeight(activeProviderGroup.modelIds.length),
        viewportHeight: window.innerHeight,
        viewportWidth: window.innerWidth,
        coordinateScale: currentBodyZoom()
      }))
    }
    update()
    const menu = menuRef.current
    menu?.addEventListener('scroll', update, true)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      menu?.removeEventListener('scroll', update, true)
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [activeProviderGroup, menuOpen, providerRowRefs, menuRef, submenuRef])

  return { menuPlacement, submenuPlacement }
}

export function useFloatingPickerState(input: PickerStateInput) {
  const { composerModel, composerProviderId, composerPickList, composerModelGroups, composerReasoningEffort, onComposerModelChange, onModelMenuOpen, onComposerReasoningEffortChange, t } = input
  const pickerRef = useRef<HTMLElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const submenuRef = useRef<HTMLDivElement | null>(null)
  const providerRowRefs = useRef<Map<string, HTMLButtonElement>>(new Map())
  const [menuOpen, setMenuOpen] = useState(false)
  const [activeProviderId, setActiveProviderId] = useState<string | null>(null)
  const providerMenuGroups = useMemo(() => buildProviderMenuGroups(composerModelGroups, composerPickList, t('composerModel')), [composerModelGroups, composerPickList, t])
  const currentModel = composerModel.trim()
  const activeProviderGroup = providerMenuGroups.find((g) => g.providerId === activeProviderId) ?? null
  const { menuPlacement, submenuPlacement } = useMenuPlacements(menuOpen, activeProviderGroup, pickerRef, menuRef, submenuRef, providerRowRefs)
  useFloatingMenuDismiss(menuOpen, setMenuOpen, pickerRef, menuRef, submenuRef)

  useEffect(() => {
    if (!menuOpen || providerMenuGroups.length === 0) { setActiveProviderId(null); return }
    setActiveProviderId((cur) => (cur && providerMenuGroups.some((g) => g.providerId === cur) ? cur : null))
  }, [menuOpen, providerMenuGroups])

  const reasoningEnabled = Boolean(onComposerReasoningEffortChange)
  const currentReasoning = normalizeComposerReasoningEffort(composerReasoningEffort)
  const currentReasoningLabel = t(reasoningLabelKey(currentReasoning))
  const displayModel = resolveComposerDisplayModel(composerModel, composerPickList, composerModelGroups)
  const unavailable = Boolean(currentModel) && composerModel !== 'auto'
    && !providerMenuGroups.some((g) => (!composerProviderId || g.providerId === composerProviderId) && g.modelIds.includes(currentModel))
  const modelLabel = providerMenuGroups.length === 0 ? '未配置模型' : unavailable ? `${displayModel}（已失效，请重选）` : fullModelLabel(displayModel, t('autoLabel'))
  const currentBrand = brandForModel(displayModel, composerModelGroups)
  const selectedProviderId = composerProviderId || providerMenuGroups.find((g) => g.modelIds.includes(currentModel))?.providerId || null

  return {
    pickerRef, menuRef, submenuRef, providerRowRefs, menuOpen, activeProviderId, setActiveProviderId,
    menuPlacement, submenuPlacement, providerMenuGroups, activeProviderGroup, reasoningEnabled,
    currentReasoning, currentReasoningLabel, modelLabel, currentBrand, currentModel, selectedProviderId,
    controlsTitle: reasoningEnabled ? `${modelLabel} / ${currentReasoningLabel}` : modelLabel,
    toggleMenu: () => { if (!menuOpen) onModelMenuOpen?.(); setMenuOpen(!menuOpen) },
    onSelectReasoning: (effort: ComposerReasoningEffort) => { onComposerReasoningEffortChange?.(effort); setMenuOpen(false) },
    onSelectModel: (id: string, providerId?: string) => { onComposerModelChange(id, providerId); setMenuOpen(false) }
  }
}

export type FloatingPickerState = ReturnType<typeof useFloatingPickerState>

export function FloatingModelMenuPortal({
  className,
  composerModel,
  composerModelGroups,
  state,
  t
}: {
  className: string
  composerModel: string
  composerModelGroups: ModelProviderModelGroup[]
  state: FloatingPickerState
  t: TFunction<'common'>
}): ReactElement {
  const menuStyle = buildFloatingStyle(state.menuPlacement, FLOATING_MENU_WIDTH, FLOATING_MENU_MAX_HEIGHT)
  const submenuStyle = buildFloatingStyle(state.submenuPlacement, FLOATING_SUBMENU_WIDTH, FLOATING_SUBMENU_MAX_HEIGHT)
  const menu = (
    <>
      <div ref={state.menuRef} role="menu" data-control-hover-root data-control-hover-layered data-control-hover-portal style={menuStyle} className={className}>
        {state.reasoningEnabled ? (
          <ReasoningMenuSection currentReasoning={state.currentReasoning} onSelect={state.onSelectReasoning} t={t} />
        ) : null}
        <MenuSectionTitle icon={<Gauge className="h-3.5 w-3.5" strokeWidth={1.9} />}>{t('composerModel')}</MenuSectionTitle>
        <div className="pr-0.5">
          <PickerRow selected={!composerModel.trim() || composerModel.trim() === 'auto'} title={t('autoLabel')} onClick={() => state.onSelectModel('auto')} />
          {state.providerMenuGroups.map((group) => (
            <ProviderRow
              key={group.providerId}
              refNode={(node) => {
                if (node) state.providerRowRefs.current.set(group.providerId, node)
                else state.providerRowRefs.current.delete(group.providerId)
              }}
              active={state.activeProviderId === group.providerId}
              selected={state.selectedProviderId === group.providerId}
              brand={brandForProviderGroup(group)}
              title={group.label}
              subtitle={state.selectedProviderId === group.providerId && group.modelIds.includes(state.currentModel) ? state.currentModel : ''}
              onClick={() => state.setActiveProviderId(group.providerId)}
              onMouseEnter={() => state.setActiveProviderId(group.providerId)}
            />
          ))}
        </div>
      </div>
      {state.activeProviderGroup ? (
        <ProviderModelSubmenu
          submenuRef={state.submenuRef}
          submenuStyle={submenuStyle}
          group={state.activeProviderGroup}
          selectedProviderId={state.selectedProviderId}
          currentModel={state.currentModel}
          composerModelGroups={composerModelGroups}
          onSelectModel={state.onSelectModel}
          t={t}
        />
      ) : null}
    </>
  )
  return typeof document === 'undefined' ? menu : createPortal(menu, document.body)
}

function ReasoningMenuSection({ currentReasoning, onSelect, t }: { currentReasoning: ComposerReasoningEffort; onSelect: (effort: ComposerReasoningEffort) => void; t: TFunction<'common'> }): ReactElement {
  return (
    <>
      <MenuSectionTitle icon={<Brain className="h-3.5 w-3.5" strokeWidth={1.9} />}>{t('composerReasoning')}</MenuSectionTitle>
      <div className="flex flex-col gap-1">
        {REASONING_OPTIONS.map((option) => (
          <PickerRow key={option.id} selected={currentReasoning === option.id} title={t(option.labelKey)} onClick={() => onSelect(option.id)} />
        ))}
      </div>
      <div className="my-2 h-px bg-ds-border-muted" />
    </>
  )
}

type SubmenuProps = {
  submenuRef: MutableRefObject<HTMLDivElement | null>
  submenuStyle: ReturnType<typeof buildFloatingStyle>
  group: ComposerModelMenuGroup
  selectedProviderId: string | null
  currentModel: string
  composerModelGroups: ModelProviderModelGroup[]
  onSelectModel: (modelId: string, providerId?: string) => void
  t: TFunction<'common'>
}

function ProviderModelSubmenu({ submenuRef, submenuStyle, group, selectedProviderId, currentModel, composerModelGroups, onSelectModel, t }: SubmenuProps): ReactElement {
  return (
    <div
      ref={submenuRef}
      role="menu"
      aria-label={group.label}
      data-control-hover-root
      data-control-hover-layered
      data-control-hover-portal
      style={submenuStyle}
      className="fixed z-[1001] overflow-y-auto rounded-[22px] border border-ds-border bg-white p-1.5 text-[13px] text-ds-muted shadow-[0_18px_48px_rgba(15,23,42,0.16)] dark:bg-ds-card"
    >
      <div className="px-2.5 pb-1 pt-1 text-[11px] font-bold uppercase tracking-[0.08em] text-ds-faint">{t('composerModel')}</div>
      {group.modelIds.map((id) => (
        <PickerRow
          key={`${group.providerId}:${id}`}
          selected={selectedProviderId === group.providerId && currentModel === id}
          brand={brandForModel(id, composerModelGroups)}
          title={id}
          onClick={() => onSelectModel(id, group.providerId)}
        />
      ))}
    </div>
  )
}

function MenuSectionTitle({ children, icon }: { children: string; icon: ReactElement }): ReactElement {
  return (
    <div className="flex h-8 items-center gap-2 px-2 text-[12px] font-bold uppercase tracking-[0.08em] text-ds-faint">
      {icon}
      <span>{children}</span>
    </div>
  )
}

function PickerRow({ brand, selected, title, onClick }: { brand?: ModelBrand; selected: boolean; title: string; onClick: () => void }): ReactElement {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={selected}
      data-control-active={selected ? 'true' : undefined}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={`flex min-h-9 w-full items-center gap-2 rounded-[12px] px-2.5 py-1.5 text-left transition ${
        selected ? 'bg-ds-hover text-ds-ink' : 'text-ds-muted hover:bg-ds-hover hover:text-ds-ink'
      }`}
    >
      {brand ? <ModelBrandIcon brand={brand} className={`ds-model-brand-dot ds-model-brand-${brand}`} /> : null}
      <span className="min-w-0 flex-1"><span className="block break-words text-[13px] font-semibold">{title}</span></span>
      {selected ? <Check className="h-4 w-4 shrink-0 text-accent" strokeWidth={2} /> : null}
    </button>
  )
}

type ProviderRowProps = {
  active: boolean
  brand: ModelBrand
  selected: boolean
  title: string
  subtitle: string
  refNode: (node: HTMLButtonElement | null) => void
  onClick: () => void
  onMouseEnter: () => void
}

function ProviderRow({ active, brand, selected, title, subtitle, refNode, onClick, onMouseEnter }: ProviderRowProps): ReactElement {
  return (
    <button
      ref={refNode}
      type="button"
      role="menuitem"
      aria-haspopup="menu"
      aria-expanded={active}
      onMouseDown={(event) => event.preventDefault()}
      onMouseEnter={onMouseEnter}
      onFocus={onMouseEnter}
      onClick={onClick}
      className={`flex min-h-9 w-full items-center gap-2 rounded-[12px] px-2.5 py-1.5 text-left transition ${
        active ? 'bg-ds-hover text-ds-ink' : selected ? 'text-ds-ink hover:bg-ds-hover' : 'text-ds-muted hover:bg-ds-hover hover:text-ds-ink'
      }`}
    >
      <ModelBrandIcon brand={brand} className={`ds-model-brand-dot ds-model-brand-${brand}`} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-semibold">{title}</span>
        {subtitle ? <span className="block truncate text-[11.5px] font-medium text-ds-faint">{subtitle}</span> : null}
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-ds-faint" strokeWidth={1.8} />
    </button>
  )
}
