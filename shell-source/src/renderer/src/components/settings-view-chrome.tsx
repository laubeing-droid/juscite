import type { ReactElement } from 'react'
import { SlotOutlet } from '../slots/SlotOutlet'
import {
  AgentsSettingsSection,
  ClawSettingsSection,
  GeneralSettingsSection,
  GuiUpdateSettingsSection,
  KeyboardShortcutsSettingsSection,
  PersonalisationSection,
  ModelGatewaySettingsSection
} from './settings-sections'
import { LegalSettingsSection } from './settings-section-legal'
import { CacheSettingsSection, OperationLogsSettingsSection } from './settings-section-maintenance'

export type SettingsCategory =
  | 'personalisation' | 'license' | 'cache' | 'logs' | 'legal'
  | 'general' | 'model' | 'agents' | 'memory' | 'claw' | 'shortcuts' | 'guiUpdate'

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'partial' | 'error'

type TabEntry = { key: string; label: string; plugin: boolean }
const PRIMARY_TAB_ORDER = [
  'juscite-workspace-profile', 'model', 'personalisation', 'license',
  'general', 'workspace-backup', 'cache', 'logs', 'legal'
]

type SettingsTabsNavProps = {
  pluginEntries: TabEntry[]
  category: SettingsCategory
  pluginSettingsKey: string | null
  onSelectPlugin: (key: string) => void
  onSelectCategory: (cat: SettingsCategory) => void
  t: (key: string) => string
}

function handleSettingsTabKeyDown(event: React.KeyboardEvent<HTMLElement>): void {
  if ((event.target as HTMLElement).getAttribute('role') !== 'tab') return
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')].filter((b) => b.offsetParent !== null)
  const current = buttons.indexOf(event.target as HTMLButtonElement)
  const target = event.key === 'ArrowRight' ? (current + 1) % buttons.length
    : event.key === 'ArrowLeft' ? (current + buttons.length - 1) % buttons.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : -1
  if (target < 0) return
  event.preventDefault()
  buttons[target].focus()
  buttons[target].scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

export function SettingsTabsNav({ pluginEntries, category, pluginSettingsKey, onSelectPlugin, onSelectCategory, t }: SettingsTabsNavProps): ReactElement {
  const native: TabEntry[] = [
    ['model', '模型网关'], ['personalisation', '个性化'], ['license', '授权激活'],
    ['general', '外观'], ['cache', '数据与缓存'], ['logs', '操作日志'], ['legal', '用户协议与免责'],
    ['agents', t('agents')], ['memory', t('memory')], ['shortcuts', t('keyboardShortcuts')],
    ['claw', t('claw')], ['guiUpdate', t('guiUpdate')]
  ].map(([key, label]) => ({ key, label, plugin: false }))
  const all = [...pluginEntries, ...native]

  const renderTab = (item: TabEntry): ReactElement => {
    const active = item.plugin ? pluginSettingsKey === item.key : !pluginSettingsKey && category === item.key
    return (
      <button key={item.key} id={`settings-tab-${item.key}`} aria-controls="settings-panel" type="button" role="tab" tabIndex={active ? 0 : -1} aria-selected={active} onClick={() => (item.plugin ? onSelectPlugin(item.key) : onSelectCategory(item.key as SettingsCategory))} className={`shrink-0 rounded-md px-3 py-2 text-[13px] ${active ? 'bg-ds-subtle font-medium text-ds-ink' : 'text-ds-muted hover:bg-ds-hover'}`}>
        {item.key === 'workspace-backup' ? '数据备份' : item.label}
      </button>
    )
  }

  return (
    <nav role="tablist" aria-label="设置分类" className="ds-no-drag flex shrink-0 items-center gap-1 overflow-x-auto border-b border-ds-border px-5 py-2" onKeyDown={handleSettingsTabKeyDown}>
      {PRIMARY_TAB_ORDER.map((key) => all.find((item) => item.key === key)).filter((item): item is TabEntry => !!item).map(renderTab)}
      <details className="shrink-0">
        <summary className="cursor-pointer rounded-md px-3 py-2 text-[13px] text-ds-muted">更多设置</summary>
        <div className="flex flex-wrap gap-1">{all.filter((item) => !PRIMARY_TAB_ORDER.includes(item.key)).map(renderTab)}</div>
      </details>
    </nav>
  )
}

export function SettingsStatusHeader({
  t, portError, saveStatus, saveError, reconnectBadge
}: {
  t: (key: string) => string
  portError: string | null
  saveStatus: SaveStatus
  saveError: string | null
  reconnectBadge: ReactElement | null
}): ReactElement {
  const pillClass = portError
    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-200'
    : saveStatus === 'saved'
      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-200'
      : saveStatus === 'error'
        ? 'bg-red-500/15 text-red-700 dark:text-red-200'
        : 'bg-ds-subtle text-ds-muted'
  const pillText = portError ? t('autoApplyBlocked')
    : saveStatus === 'saving' ? t('applying')
      : saveStatus === 'saved' ? t('applied')
        : saveStatus === 'partial' ? '已保存，审计未记录'
          : saveStatus === 'error' ? t('applyFailed') : t('autoApplyHint')

  return (
    <div className="mb-8 flex items-start justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-ds-ink">{t('title')}</h1>
        <p className="mt-1 text-[14px] text-ds-muted">{t('subtitle')}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <span role="status" aria-live="polite" title={saveStatus === 'error' && saveError ? saveError : undefined} className={`rounded-full px-3 py-1 text-[12px] font-medium ${pillClass}`}>
          {pillText}
        </span>
        {reconnectBadge}
      </div>
    </div>
  )
}

export function SettingsCategoryBody({
  category,
  pluginSettingsKey,
  hasMemoryLibraryPage,
  ctx,
  onSelectCategory
}: {
  category: SettingsCategory
  pluginSettingsKey: string | null
  hasMemoryLibraryPage: boolean
  ctx: Record<string, any>
  onSelectCategory: (cat: SettingsCategory) => void
}): ReactElement {
  if (pluginSettingsKey) return <SlotOutlet slot="sidebar.pages" keyedValue={pluginSettingsKey} />
  return (
    <>
      {category === 'general' ? <GeneralSettingsSection ctx={{ ...ctx, appearanceWrapper: true }} /> : null}
      {category === 'legal' ? <LegalSettingsSection ctx={ctx} /> : null}
      {category === 'license' ? (
        <div className="space-y-4">
          <h2 className="text-lg font-semibold text-ds-ink">授权激活</h2>
          <p className="text-[13px] leading-6 text-ds-muted">当前没有装配商业机器码或激活码通道。产品开源许可证待业主定稿，第三方组件各按其随附许可证使用。草案阅读记录不代表产品授权。</p>
          <button type="button" className="rounded-md border border-ds-border px-3 py-2 text-[13px]" onClick={() => onSelectCategory('legal')}>查看协议草案与随附许可</button>
        </div>
      ) : null}
      {category === 'cache' ? <CacheSettingsSection /> : null}
      {category === 'logs' ? <OperationLogsSettingsSection /> : null}
      {category === 'personalisation' ? <PersonalisationSection onModels={() => onSelectCategory('model')} /> : null}
      {category === 'model' ? <ModelGatewaySettingsSection ctx={ctx} /> : null}
      {category === 'agents' ? <AgentsSettingsSection ctx={ctx} /> : null}
      {category === 'memory' ? (
        hasMemoryLibraryPage ? <SlotOutlet slot="sidebar.pages" keyedValue="memory-library" /> : (
          <div className="rounded-xl border border-ds-border px-4 py-6 text-[13px] leading-6 text-ds-muted" data-memory-plugin-missing role="status">
            记忆功能未启用：记忆库页面由知识库插件（juscite-knowledge）提供，当前未挂载或已禁用。请在插件管理中启用 juscite-knowledge 后重试。
          </div>
        )
      ) : null}
      {category === 'shortcuts' ? <KeyboardShortcutsSettingsSection ctx={ctx} /> : null}
      {category === 'claw' ? <ClawSettingsSection ctx={ctx as any} /> : null}
      {category === 'guiUpdate' ? <GuiUpdateSettingsSection ctx={ctx} /> : null}
    </>
  )
}
