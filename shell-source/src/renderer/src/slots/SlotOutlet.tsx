/**
 * SlotOutlet — 五族 slot 的宿主挂载组件（批4-01 issue #4 项 1；design.md §7.2）。
 *
 * 每个登记项一个独立错误围栏：插件组件崩溃只塌自己卡位，宿主兜底显示中性
 * 错误条（ds-* 语义令牌，§7.2 约束），同族其余登记项与宿主本体零影响。
 */
import { Component, useSyncExternalStore, type ErrorInfo, type ReactElement, type ReactNode } from 'react'
import {
  getSlotsVersion,
  listFamilyEntries,
  listSlotEntries,
  subscribeSlots,
  type SlotComponentFactory,
  type SlotEntry,
  type SlotKey,
  type SlotOwnerProps
} from './slot-registry'

/** 响应式登记项读取（宿主组件需要 row 元数据时的出口，如侧栏页行；
 * 全族口径不过 keyed 过滤——keyed 分发是 SlotOutlet 渲染面的事）。 */
export function useSlotEntries(slot: SlotKey): SlotEntry[] {
  useSyncExternalStore(subscribeSlots, getSlotsVersion, getSlotsVersion)
  return listFamilyEntries(slot)
}

function SlotEntryBoundary({ entryId, children }: { entryId: string; children: ReactNode }): ReactElement {
  return <SlotErrorBoundary entryId={entryId}>{children}</SlotErrorBoundary>
}

interface BoundaryState {
  failed: boolean
}

class SlotErrorBoundary extends Component<{ entryId: string; children: ReactNode }, BoundaryState> {
  state: BoundaryState = { failed: false }

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true }
  }

  componentDidCatch(err: Error, info: ErrorInfo): void {
    // 崩溃只塌自己卡位：具名上报控制台（插件 id 可从 entryId 前缀读出），
    // 不抛出——宿主与同族其余 slot 照常。
    console.error(`[slots] entry ${this.props.entryId} crashed: ${err.message}`, info.componentStack)
  }

  render(): ReactNode {
    if (this.state.failed) {
      return (
        <div
          data-slot-error=""
          role="status"
          className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-ds-border bg-ds-card px-2.5 py-1 text-[12.5px] text-ds-muted"
        >
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-ds-danger" aria-hidden />
          <span className="min-w-0 truncate">plugin slot unavailable ({this.props.entryId})</span>
        </div>
      )
    }
    return this.props.children
  }
}

export function SlotOutlet({
  slot,
  keyedValue,
  ownerProps
}: {
  slot: SlotKey
  keyedValue?: string
  ownerProps?: SlotOwnerProps
}): ReactElement | null {
  useSyncExternalStore(subscribeSlots, getSlotsVersion, getSlotsVersion)
  const entries = listSlotEntries(slot, keyedValue)
  if (entries.length === 0) return null
  const props: SlotOwnerProps = { ...ownerProps }
  return (
    <>
      {entries.map((entry) => (
        <SlotEntryBoundary key={entry.entryId} entryId={entry.entryId}>
          <SlotEntryRender component={entry.component as SlotComponentFactory} props={props} />
        </SlotEntryBoundary>
      ))}
    </>
  )
}

function SlotEntryRender({
  component,
  props
}: {
  component: SlotComponentFactory
  props: SlotOwnerProps
}): ReactElement {
  return component(props)
}
