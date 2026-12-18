/**
 * L2 壳 slots 注册表（批4-01 issue #4 项 1；docs/design.md §7）。
 *
 * DSH slots 概念的 Juscite 收敛形（notes-plugin-ui.md §3 形态 A + design.md
 * §7.2/§7.4）：宿主声明五族类型化挂载点，DSH 形插件经 ctx.slots.inject →
 * ctx.slots.register 把「props → ReactElement」工厂登记进来；组件 props 全由
 * 宿主注入（会话上下文 + locale t + 受控行为回调），拿不到运行时 ctx；
 * cardinality=list（按 order 排序）与 keyed（tool.call.toolview 按工具名）两形态；
 * scope=会话级（thread 切换整体卸载，re-mount 需插件在新会话面重登记——
 * DSH session-ctx 事件面不在本批，见 design.md v2 残项注记）。
 *
 * 本模块零 React 依赖（组件只是工厂函数），错误围栏在 SlotOutlet。
 */
import type { ReactElement } from 'react'

/** 宿主声明的五族 slot key（§7.2 清单表；前两族为 DSH 同名键）。 */
export const SLOT_KEYS = [
  'conversation.session.header.actions',
  'tool.call.toolview',
  'sidebar.pages',
  'sidebar.identity',
  'application.toolbar',
  'conversation.input.activity',
  'approval.detail',
  // P02-W58（A0720/A0816）：法研结果工具栏动作族（list 族，不进 KEYED_SLOT_KEYS）。
  'legal-research.result.actions'
] as const

export type SlotKey = (typeof SLOT_KEYS)[number]

/** keyed 族：按 decl.key（工具名/页面 id）分发，未命中 = 回退宿主通用卡。 */
export const KEYED_SLOT_KEYS: ReadonlySet<SlotKey> = new Set<SlotKey>(['tool.call.toolview', 'sidebar.pages'])

/** DSH register 声明形状（slots.md:44-53 实录形状的子集）。 */
export interface DshSlotDeclaration {
  name: string
  /** Business application pages survive conversation changes; default remains session. */
  scope?: 'session' | 'application'
  /** An open editor can remain mounted when navigating to another page. */
  keepAlive?: boolean
  category?: string
  settingsTab?: boolean
  accessGate?: boolean
  /** keyed 族必填（tool.call.toolview=wire 工具名；sidebar.pages=页面 id）。 */
  key?: string
  id: string
  order?: number
  locale?: string
  label?: string | (() => string)
}

/** 宿主注入给插件组件的 owner props（§7.2：上下文 + 受控行为回调；无 ctx）。 */
export type SlotOwnerProps = Record<string, unknown>

/** 组件工厂：props → ReactElement（DSH register 第二参形态）。 */
export type SlotComponentFactory = (props: SlotOwnerProps) => ReactElement

export interface SlotEntry {
  entryId: string
  pluginId: string
  decl: DshSlotDeclaration
  component: SlotComponentFactory
}

export class SlotRegistryError extends Error {}

interface SlotFamilyState {
  entries: SlotEntry[]
  seq: number
}

const families = new Map<SlotKey, SlotFamilyState>(
  SLOT_KEYS.map((key) => [key, { entries: [], seq: 0 }])
)

let version = 0
const listeners = new Set<() => void>()

function bump(): void {
  version += 1
  for (const l of listeners) l()
}

function familyOf(slot: SlotKey): SlotFamilyState {
  const family = families.get(slot)
  if (!family) throw new SlotRegistryError(`slot_key_undeclared: ${slot} is not a host-declared slot family`)
  return family
}

export function subscribeSlots(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** useSyncExternalStore 快照：版本号（结构由调用方按需读取）。 */
export function getSlotsVersion(): number {
  return version
}

/** 向未声明 slot 注册在激活期直接失败（DSH slots.md:23-25 同语义）。 */
export function registerSlot(slot: SlotKey, pluginId: string, decl: DshSlotDeclaration, component: SlotComponentFactory): () => void {
  if (decl.name !== slot) {
    throw new SlotRegistryError(`slot_name_mismatch: register(name=${decl.name}) into family ${slot}`)
  }
  if (KEYED_SLOT_KEYS.has(slot) && !(typeof decl.key === 'string' && decl.key.trim())) {
    throw new SlotRegistryError(`slot_key_required: ${slot} is keyed; decl.key (tool name / page id) is required`)
  }
  const family = familyOf(slot)
  const entryId = `${pluginId}:${decl.id}:${++family.seq}`
  family.entries.push({ entryId, pluginId, decl, component })
  bump()
  return () => removeSlotEntry(entryId)
}

export function removeSlotEntry(entryId: string): void {
  for (const family of families.values()) {
    const i = family.entries.findIndex((e) => e.entryId === entryId)
    if (i >= 0) {
      family.entries.splice(i, 1)
      bump()
      return
    }
  }
}

/** list 族：order 升序（缺省 100，DSH 缺省同值）；keyed 族：按 key 过滤。 */
export function listSlotEntries(slot: SlotKey, keyedValue?: string): SlotEntry[] {
  const family = familyOf(slot)
  if (KEYED_SLOT_KEYS.has(slot)) {
    if (!keyedValue) return []
    return family.entries.filter((e) => e.decl.key === keyedValue).slice().sort(byOrder)
  }
  return family.entries.slice().sort(byOrder)
}

function byOrder(a: SlotEntry, b: SlotEntry): number {
  return (a.decl.order ?? 100) - (b.decl.order ?? 100)
}

/** 全族登记项（不分 keyed 过滤——宿主行渲染用，如侧栏页行清单）。 */
export function listFamilyEntries(slot: SlotKey): SlotEntry[] {
  return familyOf(slot).entries.slice().sort(byOrder)
}

/** 会话级卸载（§7.2 scope）：thread 切换时清空全部会话域登记。 */
export function clearSessionScope(): void {
  let changed = false
  for (const family of families.values()) {
    if (family.entries.length > 0) {
      const kept = family.entries.filter((entry) => entry.decl.scope === 'application')
      if (kept.length !== family.entries.length) changed = true
      family.entries = kept
    }
  }
  if (changed) bump()
}

/** 观测面（boot 诊断/探针用；只读）。 */
export function slotsSnapshot(): Record<SlotKey, number> {
  return Object.fromEntries(SLOT_KEYS.map((key) => [key, familyOf(key).entries.length])) as Record<SlotKey, number>
}
