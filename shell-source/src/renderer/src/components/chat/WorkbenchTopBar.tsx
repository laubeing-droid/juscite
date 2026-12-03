import type { ReactElement } from 'react'
import { useEffect, useMemo, useState } from 'react'
import type { GuiUpdateState } from '@shared/gui-update'
import {
  ArrowUpCircle,
  ClipboardList,
  Download,
  ExternalLink,
  FileEdit,
  Files,
  Globe2,
  ListTodo,
  Loader2,
  MessageCircleMore,
  Package,
  RefreshCw
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { SlotOutlet } from '../../slots/SlotOutlet'
import { ApplicationToolbar } from '../../slots/ApplicationToolbar'

/** #150 U1 tab 化后=活动 tab 的类型（'side'/'artifacts' 为 U1/U3 新增面）。 */
export type RightPanelMode =
  | 'files'
  | 'todo'
  | 'changes'
  | 'browser'
  | 'file'
  | 'plan'
  | 'side'
  | 'artifacts'
  | null

type Props = {
  rightPanelMode: RightPanelMode
  onToggleRightPanelMode: (mode: Exclude<RightPanelMode, null>) => void
  planPanelEnabled?: boolean
  sideChatCount?: number
  sideChatRunningCount?: number
  sideChatOpen?: boolean
  sideChatEnabled?: boolean
  onOpenSideChat?: () => void
  conversationFileCount?: number
  /** #150 U1 tab 化：文件钮开右栏 files tab（浮层退役）。 */
  onToggleFilesPanel?: () => void
}

export function WorkbenchTopBar({
  rightPanelMode,
  onToggleRightPanelMode,
  planPanelEnabled = false,
  sideChatCount = 0,
  sideChatRunningCount = 0,
  sideChatOpen = false,
  sideChatEnabled = true,
  onOpenSideChat,
  conversationFileCount = 0,
  onToggleFilesPanel
}: Props): ReactElement {
  const { t } = useTranslation(['common', 'settings'])
  // B0-R7 业主批 2026-11-19:「打开方式」编辑器选择菜单本体已移除（含触发按钮与
  // 下拉面板）。文件打开走系统默认直开（对齐 B0-R4 的 defaultEditorId='system'
  // 语义）：open-workspace-path 传 editorId=readPreferredEditorId()，无偏好键时
  // 由主进程 openEditorPath 按 defaultEditorId 兜底解析（末选 'system'）。
  const [guiUpdateState, setGuiUpdateState] = useState<GuiUpdateState>({ status: 'idle' })
  const [applyingGuiUpdate, setApplyingGuiUpdate] = useState(false)
  const items = [
    { mode: 'files' as const, label: t('rightPanelFiles'), icon: Files },
    { mode: 'artifacts' as const, label: t('rightPanelTabArtifacts'), icon: Package },
    { mode: 'todo' as const, label: t('rightPanelTodo'), icon: ListTodo },
    ...(planPanelEnabled ? [{ mode: 'plan' as const, label: t('rightPanelPlan'), icon: ClipboardList }] : []),
    { mode: 'changes' as const, label: t('rightPanelChanges'), icon: FileEdit },
    { mode: 'browser' as const, label: t('rightPanelBrowser'), icon: Globe2 }
  ]

  useEffect(() => {
    if (typeof window.dsGui?.onGuiUpdateState !== 'function') return
    const applyState = (state: GuiUpdateState): void => {
      setGuiUpdateState(state)
    }
    const unsubscribe = window.dsGui.onGuiUpdateState(applyState)
    if (typeof window.dsGui?.getGuiUpdateState === 'function') {
      void window.dsGui.getGuiUpdateState().then(applyState).catch(() => undefined)
    }
    return unsubscribe
  }, [])

  const guiUpdateAction = useMemo(() => {
    if (guiUpdateState.status === 'available' || guiUpdateState.status === 'downloaded') {
      return guiUpdateState.info.hasUpdate ? guiUpdateState.info : null
    }
    if (guiUpdateState.status === 'downloading' || guiUpdateState.status === 'installing') {
      return guiUpdateState.info?.hasUpdate ? guiUpdateState.info : null
    }
    if (guiUpdateState.status === 'error' && guiUpdateState.info?.ok && guiUpdateState.info.hasUpdate) {
      return guiUpdateState.info
    }
    return null
  }, [guiUpdateState])
  const guiUpdateBusy =
    applyingGuiUpdate || guiUpdateState.status === 'downloading' || guiUpdateState.status === 'installing'
  const guiUpdateLabel = useMemo(() => {
    if (!guiUpdateAction) return ''
    if (guiUpdateState.status === 'downloading') {
      return t('guiUpdateTopbarDownloading', {
        percent: Math.max(0, Math.round(guiUpdateState.progress.percent))
      })
    }
    if (guiUpdateState.status === 'installing') {
      return t('guiUpdateTopbarInstalling')
    }
    if (guiUpdateAction.downloaded || guiUpdateState.status === 'downloaded') {
      return t('settings:guiUpdateInstall')
    }
    if (guiUpdateAction.manualOnly) {
      return t('guiUpdateTopbarManual', { version: guiUpdateAction.latestVersion })
    }
    return t('guiUpdateTopbarAvailable', { version: guiUpdateAction.latestVersion })
  }, [guiUpdateAction, guiUpdateState, t])
  const guiUpdateTitle = useMemo(() => {
    if (!guiUpdateAction) return ''
    return guiUpdateAction.manualOnly
      ? t('settings:guiUpdateAvailableManual', {
          current: guiUpdateAction.currentVersion,
          latest: guiUpdateAction.latestVersion
        })
      : t('settings:guiUpdateAvailable', {
          current: guiUpdateAction.currentVersion,
          latest: guiUpdateAction.latestVersion
        })
  }, [guiUpdateAction, t])

  const runGuiUpdateAction = async (): Promise<void> => {
    if (!guiUpdateAction || guiUpdateBusy) return
    if (guiUpdateAction.manualOnly) {
      if (typeof window.dsGui?.openExternal === 'function') {
        await window.dsGui.openExternal(guiUpdateAction.releaseUrl)
      }
      return
    }
    if (
      typeof window.dsGui?.downloadGuiUpdate !== 'function' ||
      typeof window.dsGui?.installGuiUpdate !== 'function'
    ) {
      return
    }

    setApplyingGuiUpdate(true)
    try {
      if (!guiUpdateAction.downloaded && guiUpdateState.status !== 'downloaded') {
        const downloadResult = await window.dsGui.downloadGuiUpdate(guiUpdateAction.channel)
        if (!downloadResult.ok) return
      }
      const installResult = await window.dsGui.installGuiUpdate()
      if (!installResult.ok && typeof window.dsGui?.logError === 'function') {
        await window.dsGui.logError('gui-update', 'Failed to install GUI update from workbench top bar', {
          version: guiUpdateAction.latestVersion,
          message: installResult.message
        })
      }
    } catch (error) {
      if (typeof window.dsGui?.logError === 'function') {
        await window.dsGui.logError('gui-update', 'Failed to apply GUI update from workbench top bar', {
          version: guiUpdateAction.latestVersion,
          message: error instanceof Error ? error.message : String(error)
        })
      }
    } finally {
      setApplyingGuiUpdate(false)
    }
  }

  const renderGuiUpdateIcon = (): ReactElement => {
    if (guiUpdateState.status === 'downloading' || guiUpdateState.status === 'installing' || applyingGuiUpdate) {
      return <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
    }
    if (guiUpdateAction?.downloaded || guiUpdateState.status === 'downloaded') {
      return <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.85} />
    }
    if (guiUpdateAction?.manualOnly) {
      return <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.85} />
    }
    if (guiUpdateAction) {
      return <ArrowUpCircle className="h-3.5 w-3.5" strokeWidth={1.85} />
    }
    return <Download className="h-3.5 w-3.5" strokeWidth={1.85} />
  }

  return (
    <div
      data-liquid-surface="toolbar"
      data-liquid-reactive
      className="chat-workbench-topbar ds-no-drag flex min-w-0 shrink-0 flex-nowrap items-center justify-end gap-1"
    >
      <ApplicationToolbar />
      {guiUpdateAction ? (
        <button
          type="button"
          onClick={() => void runGuiUpdateAction()}
          disabled={guiUpdateBusy}
          className="chat-gui-update-button inline-flex items-center gap-1.5 rounded-full border border-amber-300/75 bg-amber-50/92 px-3 py-1.5 text-[12.5px] font-semibold text-amber-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.55)] transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-amber-700/70 dark:bg-amber-950/35 dark:text-amber-100 dark:hover:bg-amber-900/45"
          aria-label={guiUpdateTitle}
          title={guiUpdateTitle}
        >
          {renderGuiUpdateIcon()}
          <span className="chat-gui-update-label max-w-[11rem] truncate">{guiUpdateLabel}</span>
        </button>
      ) : null}

      {/* B0-R7 业主批 2026-11-19:「打开方式」菜单本体移除（原 277-325 行区间：
          触发按钮 + editorPickerMenuTitle「打开文件使用」下拉面板）。文件打开
          保留系统默认直开行为，不再提供编辑器选择入口。 */}
      {onOpenSideChat ? (
        <button
          type="button"
          onClick={onOpenSideChat}
          disabled={!sideChatEnabled}
          className={`relative rounded-full border px-2.5 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.45)] transition disabled:cursor-not-allowed disabled:opacity-45 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] ${
            sideChatOpen
              ? 'border-ds-border-strong bg-white/70 text-ds-ink dark:bg-white/10'
              : 'border-transparent bg-white/38 text-ds-faint opacity-90 hover:border-ds-border-muted hover:bg-white/55 hover:text-ds-ink hover:opacity-100 dark:bg-white/4 dark:hover:bg-white/8'
          }`}
          aria-label={t('sidePanelOpen')}
          aria-pressed={sideChatOpen}
          title={t('sidePanelOpen')}
        >
          <MessageCircleMore className="h-4 w-4" strokeWidth={1.75} />
          {sideChatCount > 0 ? (
            <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-semibold leading-none text-white">
              {Math.min(sideChatCount, 9)}
            </span>
          ) : null}
          {sideChatRunningCount > 0 ? (
            <span className="absolute -bottom-0.5 -right-0.5 h-2 w-2 animate-pulse rounded-full bg-emerald-500 shadow-[0_0_0_2px_rgba(16,185,129,0.18)]" />
          ) : null}
        </button>
      ) : null}

      {items.map((item) => {
        const active = rightPanelMode === item.mode
        const Icon = item.icon
        return (
          <button
            key={item.mode}
            type="button"
            onClick={() => {
              if (item.mode === 'files' && onToggleFilesPanel) {
                onToggleFilesPanel()
                return
              }
              onToggleRightPanelMode(item.mode)
            }}
            className={`relative rounded-full border px-2.5 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.45)] transition dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] ${
              active
                ? 'border-ds-border-strong bg-white/70 text-ds-ink dark:bg-white/10'
                : 'border-transparent bg-white/38 text-ds-faint opacity-90 hover:border-ds-border-muted hover:bg-white/55 hover:text-ds-ink hover:opacity-100 dark:bg-white/4 dark:hover:bg-white/8'
            }`}
            aria-label={item.label}
            aria-pressed={active}
            title={item.label}
          >
            <Icon className="h-4 w-4" strokeWidth={1.75} />
            {item.mode === 'files' && conversationFileCount > 0 ? (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-semibold leading-none text-white">
                {Math.min(conversationFileCount, 99)}
              </span>
            ) : null}
          </button>
        )
      })}
      {/* 批4-01（issue #4 项 1）SLOT-1 会话头动作：插件胶囊动作钮并挂在工具岛
          行尾（design.md §7.2 conversation.session.header.actions；22px 岛内
          12px 圆角行，点开弹层归宿主代管——本族先挂单钮形态）。 */}
      <SlotOutlet slot="conversation.session.header.actions" ownerProps={{}} />
    </div>
  )
}
