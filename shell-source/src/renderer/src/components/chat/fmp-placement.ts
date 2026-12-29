import type { CSSProperties } from 'react'
import type { ModelProviderModelGroup } from '@shared/ds-gui-api'
import { brandForModel, type ModelBrand } from '../../lib/model-brand'

export type ComposerReasoningEffort = 'low' | 'medium' | 'high' | 'max'

export type FloatingMenuPlacement = {
  left: number
  top: number
  width: number
  maxHeight: number
}

export type FloatingSubmenuPlacement = FloatingMenuPlacement
export type FloatingMenuAnchorRect = Pick<DOMRect, 'bottom' | 'right' | 'top'>
export type FloatingSubmenuAnchorRect = Pick<DOMRect, 'bottom' | 'left' | 'right' | 'top'>

export type ComposerModelMenuGroup = {
  providerId: string
  label: string
  modelIds: string[]
}

export const REASONING_OPTIONS: Array<{ id: ComposerReasoningEffort; labelKey: string }> = [
  { id: 'low', labelKey: 'composerReasoningLow' },
  { id: 'medium', labelKey: 'composerReasoningMedium' },
  { id: 'high', labelKey: 'composerReasoningHigh' },
  { id: 'max', labelKey: 'composerReasoningMax' }
]

const FLOATING_MENU_MARGIN = 12
const FLOATING_MENU_GAP = 7
export const FLOATING_MENU_WIDTH = 208
const FLOATING_MENU_MIN_WIDTH = 176
const FLOATING_MENU_MIN_HEIGHT = 112
export const FLOATING_MENU_MAX_HEIGHT = 336
const FLOATING_SUBMENU_GAP = 6
export const FLOATING_SUBMENU_WIDTH = 232
const FLOATING_SUBMENU_MIN_HEIGHT = 80
export const FLOATING_SUBMENU_MAX_HEIGHT = 320
const UNGROUPED_MODEL_PROVIDER_ID = '__composer_models__'

export function normalizeComposerReasoningEffort(value: string | undefined): ComposerReasoningEffort {
  const normalized = value?.trim().toLowerCase()
  if (normalized === 'low' || normalized === 'medium' || normalized === 'high' || normalized === 'max') {
    return normalized
  }
  return 'max'
}

export function composerReasoningEffortRequestValue(value: ComposerReasoningEffort): string | undefined {
  return value === 'low' ? 'off' : value
}

export function calculateFloatingMenuPlacement({
  anchorRect,
  menuHeight,
  viewportHeight,
  viewportWidth,
  coordinateScale = 1
}: {
  anchorRect: FloatingMenuAnchorRect
  menuHeight: number
  viewportHeight: number
  viewportWidth: number
  coordinateScale?: number
}): FloatingMenuPlacement {
  const scale = Number.isFinite(coordinateScale) && coordinateScale > 0 ? coordinateScale : 1
  const rect = { bottom: anchorRect.bottom / scale, right: anchorRect.right / scale, top: anchorRect.top / scale }
  const vh = viewportHeight / scale
  const vw = viewportWidth / scale
  const width = Math.min(FLOATING_MENU_WIDTH, Math.max(FLOATING_MENU_MIN_WIDTH, vw - FLOATING_MENU_MARGIN * 2))
  const left = clamp(rect.right - width, FLOATING_MENU_MARGIN, vw - FLOATING_MENU_MARGIN - width)
  const contentHeight = Math.max(menuHeight, FLOATING_MENU_MIN_HEIGHT)
  const spaceAbove = Math.max(0, rect.top - FLOATING_MENU_MARGIN - FLOATING_MENU_GAP)
  const spaceBelow = Math.max(0, vh - rect.bottom - FLOATING_MENU_MARGIN - FLOATING_MENU_GAP)
  const openAbove = spaceAbove >= Math.min(contentHeight, FLOATING_MENU_MAX_HEIGHT) || spaceAbove >= spaceBelow
  const maxHeight = Math.min(FLOATING_MENU_MAX_HEIGHT, Math.max(openAbove ? spaceAbove : spaceBelow, FLOATING_MENU_MIN_HEIGHT))
  const visibleHeight = Math.min(contentHeight, maxHeight)
  const preferredTop = openAbove ? rect.top - FLOATING_MENU_GAP - visibleHeight : rect.bottom + FLOATING_MENU_GAP
  const top = clamp(preferredTop, FLOATING_MENU_MARGIN, Math.max(FLOATING_MENU_MARGIN, vh - FLOATING_MENU_MARGIN - visibleHeight))
  return { left, top, width, maxHeight }
}

export function calculateFloatingSubmenuPlacement({
  anchorRect,
  submenuHeight,
  viewportHeight,
  viewportWidth,
  coordinateScale = 1
}: {
  anchorRect: FloatingSubmenuAnchorRect
  submenuHeight: number
  viewportHeight: number
  viewportWidth: number
  coordinateScale?: number
}): FloatingSubmenuPlacement {
  const scale = Number.isFinite(coordinateScale) && coordinateScale > 0 ? coordinateScale : 1
  const rect = {
    bottom: anchorRect.bottom / scale,
    left: anchorRect.left / scale,
    right: anchorRect.right / scale,
    top: anchorRect.top / scale
  }
  const vh = viewportHeight / scale
  const vw = viewportWidth / scale
  const width = Math.min(FLOATING_SUBMENU_WIDTH, Math.max(FLOATING_MENU_MIN_WIDTH, vw - FLOATING_MENU_MARGIN * 2))
  const spaceRight = vw - rect.right - FLOATING_MENU_MARGIN
  const openRight = spaceRight >= width + FLOATING_SUBMENU_GAP || spaceRight >= rect.left - FLOATING_MENU_MARGIN
  const preferredLeft = openRight ? rect.right + FLOATING_SUBMENU_GAP : rect.left - width - FLOATING_SUBMENU_GAP
  const left = clamp(preferredLeft, FLOATING_MENU_MARGIN, vw - FLOATING_MENU_MARGIN - width)
  const maxHeight = Math.min(FLOATING_SUBMENU_MAX_HEIGHT, Math.max(FLOATING_SUBMENU_MIN_HEIGHT, vh - FLOATING_MENU_MARGIN * 2))
  const visibleHeight = Math.min(Math.max(submenuHeight, FLOATING_SUBMENU_MIN_HEIGHT), maxHeight)
  const top = clamp(rect.top - 8, FLOATING_MENU_MARGIN, Math.max(FLOATING_MENU_MARGIN, vh - FLOATING_MENU_MARGIN - visibleHeight))
  return { left, top, width, maxHeight }
}

export function currentBodyZoom(): number {
  if (typeof window === 'undefined') return 1
  const parsed = Number.parseFloat(window.getComputedStyle(document.body).zoom)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1
}

export function reasoningLabelKey(value: ComposerReasoningEffort): string {
  return REASONING_OPTIONS.find((option) => option.id === value)?.labelKey ?? 'composerReasoningMax'
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

export function fullModelLabel(model: string, autoLabel: string): string {
  const trimmed = model.trim()
  return !trimmed || trimmed.toLowerCase() === 'auto' ? autoLabel : trimmed
}

export function resolveComposerDisplayModel(
  composerModel: string,
  _composerPickList: readonly string[],
  composerModelGroups: readonly ModelProviderModelGroup[] = []
): string {
  const current = typeof composerModel === 'string' ? composerModel.trim() : ''
  if (current && current.toLowerCase() !== 'auto') return current
  const safeGroups: readonly ModelProviderModelGroup[] = Array.isArray(composerModelGroups) ? composerModelGroups : []
  const groupedModelIds = safeGroups.flatMap((group) =>
    (Array.isArray(group?.modelIds) ? group.modelIds : []).map((id) => String(id ?? '').trim()).filter((id) => id && id.toLowerCase() !== 'auto')
  )
  if (safeGroups.length === 1 && groupedModelIds.length > 0) return groupedModelIds[0]
  return current
}

export function estimatedModelSubmenuHeight(modelCount: number): number {
  return 34 + Math.max(1, modelCount) * 36 + 12
}

export function buildProviderMenuGroups(
  composerModelGroups: readonly ModelProviderModelGroup[],
  composerPickList: readonly string[],
  fallbackLabel: string
): ComposerModelMenuGroup[] {
  const safePickList = Array.isArray(composerPickList) ? composerPickList : []
  const safeGroups: readonly ModelProviderModelGroup[] = Array.isArray(composerModelGroups) ? composerModelGroups : []
  const modelOptions = [...new Set(safePickList.map((id) => String(id ?? '').trim()).filter(Boolean))]
  const groupedModelIds = new Set<string>()
  const groups = safeGroups
    .map((group) => {
      const seen = new Set<string>()
      const rawIds = Array.isArray(group?.modelIds) ? group.modelIds : []
      const modelIds = rawIds.map((id) => String(id ?? '').trim()).filter((id) => {
        if (!id || seen.has(id)) return false
        seen.add(id)
        groupedModelIds.add(id)
        return true
      })
      return { ...group, label: String(group?.label ?? '').trim() || String(group?.providerId ?? ''), modelIds }
    })
    .filter((group) => group.modelIds.length > 0)
  const ungrouped = modelOptions.filter((id) => id !== 'auto' && !groupedModelIds.has(id))
  if (ungrouped.length > 0) {
    groups.push({ providerId: UNGROUPED_MODEL_PROVIDER_ID, label: fallbackLabel, modelIds: ungrouped })
  }
  return groups
}

export function brandForProviderGroup(group: ComposerModelMenuGroup): ModelBrand {
  return brandForModel(group.modelIds[0] ?? '', [
    { providerId: group.providerId, label: group.label, modelIds: group.modelIds }
  ])
}

export function buildFloatingStyle(
  placement: FloatingMenuPlacement | null,
  defaultWidth: number,
  defaultMaxHeight: number
): CSSProperties {
  if (!placement) {
    return { left: 0, top: 0, width: `${defaultWidth}px`, maxHeight: `${defaultMaxHeight}px`, visibility: 'hidden' }
  }
  return {
    left: `${placement.left}px`,
    top: `${placement.top}px`,
    width: `${placement.width}px`,
    maxHeight: `${placement.maxHeight}px`
  }
}
