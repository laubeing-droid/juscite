import type { CSSProperties, KeyboardEvent, ReactElement, ReactNode } from 'react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

export type AstryxSegmentedItem<T extends string> = { value: T; label: ReactNode; icon?: ReactNode; disabled?: boolean; title?: string }
type Props<T extends string> = {
  value: T; items: readonly AstryxSegmentedItem<T>[]; onChange: (value: T) => void; onReselect?: (value: T) => void
  ariaLabel: string; className?: string; buttonClassName?: string; indicatorClassName?: string; activeClassName?: string; inactiveClassName?: string
}
type IndicatorRect = { x: number; y: number; width: number; height: number }

function useSegmentIndicator<T extends string>(rootRef: React.RefObject<HTMLDivElement | null>, visualValue: T, items: readonly AstryxSegmentedItem<T>[]) {
  const [indicator, setIndicator] = useState<IndicatorRect | null>(null)
  const findButton = useCallback((v: T): HTMLElement | undefined =>
    Array.from(rootRef.current?.querySelectorAll<HTMLElement>('[data-astryx-segment-value]') ?? []).find((b) => b.dataset.astryxSegmentValue === v), [rootRef])

  const updateIndicator = useCallback(() => {
    const btn = findButton(visualValue)
    if (!btn) { setIndicator(null); return }
    const next = { x: btn.offsetLeft, y: btn.offsetTop, width: btn.offsetWidth, height: btn.offsetHeight }
    setIndicator((c) => (c?.x === next.x && c.y === next.y && c.width === next.width && c.height === next.height ? c : next))
  }, [findButton, visualValue])

  useLayoutEffect(() => { updateIndicator() }, [items, updateIndicator])
  useEffect(() => {
    const root = rootRef.current
    if (!root || typeof ResizeObserver === 'undefined') return
    const obs = new ResizeObserver(updateIndicator)
    obs.observe(root); window.addEventListener('resize', updateIndicator)
    return () => { obs.disconnect(); window.removeEventListener('resize', updateIndicator) }
  }, [rootRef, updateIndicator])

  return { indicator, findButton }
}

export function AstryxSegmentedControl<T extends string>({
  value, items, onChange, onReselect, ariaLabel, className = '', buttonClassName = '', indicatorClassName = '', activeClassName = '', inactiveClassName = ''
}: Props<T>): ReactElement {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const [visualValue, setVisualValue] = useState(value)
  const enabledItems = useMemo(() => items.filter((i) => !i.disabled), [items])
  const { indicator, findButton } = useSegmentIndicator(rootRef, visualValue, items)

  useEffect(() => { setVisualValue(value) }, [value])
  const select = useCallback((next: T) => { setVisualValue(next); dispatchSegmentSelection(next, value, onChange, onReselect) }, [onChange, onReselect, value])

  const handleKeyDown = useCallback((e: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key) || !enabledItems.length) return
    e.preventDefault()
    const cur = enabledItems.findIndex((i) => i.value === visualValue)
    const idx = e.key === 'Home' ? 0 : e.key === 'End' ? enabledItems.length - 1 : (Math.max(0, cur) + (e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1) + enabledItems.length) % enabledItems.length
    const next = enabledItems[idx]
    if (next) { select(next.value); findButton(next.value)?.focus() }
  }, [enabledItems, findButton, select, visualValue])

  const indicatorStyle: CSSProperties | undefined = indicator ? { width: indicator.width, height: indicator.height, transform: `translate3d(${indicator.x}px, ${indicator.y}px, 0)`, opacity: 1 } : undefined
  return (
    <div ref={rootRef} role="tablist" aria-label={ariaLabel} className={`astryx-segmented-control relative ${className}`} onKeyDown={handleKeyDown}>
      <span aria-hidden="true" data-astryx-segment-indicator className={`pointer-events-none absolute left-0 top-0 ${indicatorClassName}`} style={indicatorStyle} />
      {items.map((item) => {
        const active = visualValue === item.value
        return (
          <button key={item.value} type="button" role="tab" aria-selected={value === item.value} tabIndex={value === item.value ? 0 : -1} disabled={item.disabled} title={item.title} data-astryx-segment-value={item.value} data-state={active ? 'active' : 'inactive'} onPointerDown={() => { if (!item.disabled) setVisualValue(item.value) }} onPointerCancel={() => setVisualValue(value)} onClick={() => select(item.value)} className={`astryx-segmented-button relative z-[1] ${buttonClassName} ${active ? activeClassName : inactiveClassName}`}>
            {item.icon ? <span data-astryx-segment-icon>{item.icon}</span> : null}
            <span className="min-w-0 truncate">{item.label}</span>
          </button>
        )
      })}
    </div>
  )
}

export function dispatchSegmentSelection<T extends string>(nextValue: T, currentValue: T, onChange: (value: T) => void, onReselect?: (value: T) => void): void {
  if (nextValue === currentValue) { onReselect?.(nextValue); return }
  onChange(nextValue)
}
