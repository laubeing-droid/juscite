import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Clock3,
  LayoutGrid,
  MessageSquareMore,
  Puzzle,
  Settings,
  Smartphone,
  Bot
} from 'lucide-react'
import type { SidebarView } from './chat/sidebar-navigation-model'

/**
 * #155 U6 第一列 · 功能栏（v3 四列：功能栏｜聊天与项目｜主对话｜右侧标签）。
 * 一级入口 ≤7（Hick）：工作台、应用（抽屉）、自动化、插件管理 = 4 主导航；
 * 手机连接（底部独立位）、设置（底部）= 2 底部项；「主动式机器人」预留位
 * 显示但不激活（能力可用前不入抽屉）。48px 宽，入口 32px 方形按钮。
 */

export type RailEntryId =
  | 'workbench'
  | 'apps'
  | 'automations'
  | 'plugins'
  | 'phone'
  | 'settings'

type Props = {
  activeView: SidebarView
  activeRoute: string
  appsDrawerOpen: boolean
  phoneActive: boolean
  onOpenWorkbench: () => void
  onToggleAppsDrawer: () => void
  onOpenAutomations: () => void
  onOpenPlugins: () => void
  onTogglePhone: () => void
  onOpenSettings: () => void
}

function RailButton({
  icon,
  label,
  onClick,
  active = false,
  disabled = false,
  disabledHint
}: {
  icon: ReactElement
  label: string
  onClick?: () => void
  active?: boolean
  disabled?: boolean
  disabledHint?: string
}): ReactElement {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      title={disabled ? (disabledHint ?? label) : label}
      className={`group/rail relative flex h-8 w-8 items-center justify-center rounded-[8px] transition-colors duration-150 ${
        active
          ? 'bg-[color-mix(in_srgb,var(--ds-text)_10%,transparent)] text-ds-ink'
          : 'text-ds-muted hover:bg-[color-mix(in_srgb,var(--ds-text)_6%,transparent)] hover:text-ds-ink'
      } disabled:cursor-not-allowed disabled:opacity-40`}
    >
      {icon}
      {/* 48px 栏内 tooltip 式标签：悬停/焦点展开可读名 */}
      <span className="pointer-events-none absolute left-full z-50 ml-1 hidden whitespace-nowrap rounded-[6px] border border-ds-border-muted bg-ds-elevated px-2 py-1 text-[12px] text-ds-ink shadow-[0_4px_6px_-1px_rgb(0_0_0/10%)] group-hover/rail:block group-focus-visible/rail:block">
        {label}
      </span>
    </button>
  )
}

export function ActivityRail({
  activeView,
  activeRoute,
  appsDrawerOpen,
  phoneActive,
  onOpenWorkbench,
  onToggleAppsDrawer,
  onOpenAutomations,
  onOpenPlugins,
  onTogglePhone,
  onOpenSettings
}: Props): ReactElement {
  const { t } = useTranslation('common')
  const onChatLikeRoute = activeRoute === 'chat' && (activeView === 'chat' || activeView === 'claw')

  return (
    <nav
      aria-label={t('railLabel')}
      data-u6-activity-rail="true"
      className="ds-no-drag flex h-full w-[48px] shrink-0 flex-col items-center gap-1 border-r border-ds-border-muted bg-ds-sidebar px-2 py-3"
    >
      <RailButton
        icon={<MessageSquareMore className="h-4 w-4" strokeWidth={1.75} />}
        label={t('railWorkbench')}
        onClick={onOpenWorkbench}
        active={onChatLikeRoute}
      />
      <RailButton
        icon={<LayoutGrid className="h-4 w-4" strokeWidth={1.75} />}
        label={t('railApps')}
        onClick={onToggleAppsDrawer}
        active={appsDrawerOpen}
      />
      {/* 主动式机器人预留位（v3：能力可用时显示入口；当前未启用→禁用占位） */}
      <RailButton
        icon={<Bot className="h-4 w-4" strokeWidth={1.75} />}
        label={t('railProactive')}
        disabled
        disabledHint={t('railProactiveUnavailable')}
      />
      <RailButton
        icon={<Clock3 className="h-4 w-4" strokeWidth={1.75} />}
        label={t('railAutomations')}
        onClick={onOpenAutomations}
        active={activeView === 'schedule'}
      />
      <RailButton
        icon={<Puzzle className="h-4 w-4" strokeWidth={1.75} />}
        label={t('railPlugins')}
        onClick={onOpenPlugins}
        active={activeRoute === 'plugins'}
      />
      {/* 一级入口合计 6 项活动 + 1 项预留 ≤ 7（Hick）；文书/法规研究等业务页
          经「应用」抽屉进入（九域映射，v3 §应用抽屉）。 */}
      <div className="mt-auto flex w-full flex-col items-center gap-1">
        <RailButton
          icon={<Smartphone className="h-4 w-4" strokeWidth={1.75} />}
          label={t('claw')}
          onClick={onTogglePhone}
          active={phoneActive}
        />
        <RailButton
          icon={<Settings className="h-4 w-4" strokeWidth={1.75} />}
          label={t('settings')}
          onClick={onOpenSettings}
        />
      </div>
    </nav>
  )
}
