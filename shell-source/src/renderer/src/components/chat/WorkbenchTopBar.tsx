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

type TranslateFn = (key: string, options?: Record<string, unknown>) => string
type GuiUpdateActionInfo = Extract<GuiUpdateState, { status: 'available' }>['info']

const TOGGLE_BTN_BASE =
  'relative rounded-full border px-2.5 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.45)] transition dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]'
const TOGGLE_BTN_ACTIVE = 'border-ds-border-strong bg-white/70 text-ds-ink dark:bg-white/10'
const TOGGLE_BTN_IDLE =
  'border-transparent bg-white/38 text-ds-faint opacity-90 hover:border-ds-border-muted hover:bg-white/55 hover:text-ds-ink hover:opacity-100 dark:bg-white/4 dark:hover:bg-white/8'

function resolveGuiUpdateAction(state: GuiUpdateState): GuiUpdateActionInfo | null {
  if (state.status === 'available' || state.status === 'downloaded') {
    return state.info.hasUpdate ? state.info : null
  }
  if (state.status === 'downloading' || state.status === 'installing') {
    return state.info?.hasUpdate ? state.info : null
  }
  if (state.status === 'error' && state.info?.ok && state.info.hasUpdate) return state.info
  return null
}

function getGuiUpdateLabel(action: GuiUpdateActionInfo | null, state: GuiUpdateState, t: TranslateFn): string {
  if (!action) return ''
  if (state.status === 'downloading') {
    return t('guiUpdateTopbarDownloading', { percent: Math.max(0, Math.round(state.progress.percent)) })
  }
  if (state.status === 'installing') return t('guiUpdateTopbarInstalling')
  if (action.downloaded || state.status === 'downloaded') return t('settings:guiUpdateInstall')
  if (action.manualOnly) return t('guiUpdateTopbarManual', { version: action.latestVersion })
  return t('guiUpdateTopbarAvailable', { version: action.latestVersion })
}

function getGuiUpdateTitle(action: GuiUpdateActionInfo | null, t: TranslateFn): string {
  if (!action) return ''
  const key = action.manualOnly ? 'settings:guiUpdateAvailableManual' : 'settings:guiUpdateAvailable'
  return t(key, { current: action.currentVersion, latest: action.latestVersion })
}

function GuiUpdateIcon(p: { state: GuiUpdateState; action: GuiUpdateActionInfo | null; applying: boolean }): ReactElement {
  if (p.state.status === 'downloading' || p.state.status === 'installing' || p.applying) {
    return <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
  }
  if (p.action?.downloaded || p.state.status === 'downloaded') {
    return <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.85} />
  }
  if (p.action?.manualOnly) return <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.85} />
  if (p.action) return <ArrowUpCircle className="h-3.5 w-3.5" strokeWidth={1.85} />
  return <Download className="h-3.5 w-3.5" strokeWidth={1.85} />
}

async function applyGuiUpdate(
  action: GuiUpdateActionInfo,
  state: GuiUpdateState,
  setApplying: (value: boolean) => void
): Promise<void> {
  if (action.manualOnly) {
    if (typeof window.dsGui?.openExternal === 'function') await window.dsGui.openExternal(action.releaseUrl)
    return
  }
  if (typeof window.dsGui?.downloadGuiUpdate !== 'function' || typeof window.dsGui?.installGuiUpdate !== 'function') {
    return
  }
  setApplying(true)
  try {
    if (!action.downloaded && state.status !== 'downloaded') {
      const downloadResult = await window.dsGui.downloadGuiUpdate(action.channel)
      if (!downloadResult.ok) return
    }
    const installResult = await window.dsGui.installGuiUpdate()
    if (!installResult.ok && typeof window.dsGui?.logError === 'function') {
      await window.dsGui.logError('gui-update', 'Failed to install GUI update from workbench top bar', {
        version: action.latestVersion,
        message: installResult.message
      })
    }
  } catch (error) {
    if (typeof window.dsGui?.logError === 'function') {
      await window.dsGui.logError('gui-update', 'Failed to apply GUI update from workbench top bar', {
        version: action.latestVersion,
        message: error instanceof Error ? error.message : String(error)
      })
    }
  } finally {
    setApplying(false)
  }
}

function useGuiUpdateControl(t: TranslateFn) {
  const [state, setState] = useState<GuiUpdateState>({ status: 'idle' })
  const [applying, setApplying] = useState(false)

  useEffect(() => {
    if (typeof window.dsGui?.onGuiUpdateState !== 'function') return
    const applyState = (next: GuiUpdateState): void => setState(next)
    const unsubscribe = window.dsGui.onGuiUpdateState(applyState)
    if (typeof window.dsGui?.getGuiUpdateState === 'function') {
      void window.dsGui.getGuiUpdateState().then(applyState).catch(() => undefined)
    }
    return unsubscribe
  }, [])

  const action = useMemo(() => resolveGuiUpdateAction(state), [state])
  const busy = applying || state.status === 'downloading' || state.status === 'installing'
  const label = useMemo(() => getGuiUpdateLabel(action, state, t), [action, state, t])
  const title = useMemo(() => getGuiUpdateTitle(action, t), [action, t])
  const run = async (): Promise<void> => { if (action && !busy) await applyGuiUpdate(action, state, setApplying) }
  return { state, applying, action, busy, label, title, run }
}

function GuiUpdateButton({ guiUpdate }: { guiUpdate: ReturnType<typeof useGuiUpdateControl> }): ReactElement | null {
  if (!guiUpdate.action) return null
  return (
    <button
      type="button"
      onClick={() => void guiUpdate.run()}
      disabled={guiUpdate.busy}
      className="chat-gui-update-button inline-flex items-center gap-1.5 rounded-full border border-amber-300/75 bg-amber-50/92 px-3 py-1.5 text-[12.5px] font-semibold text-amber-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.55)] transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-amber-700/70 dark:bg-amber-950/35 dark:text-amber-100 dark:hover:bg-amber-900/45"
      aria-label={guiUpdate.title}
      title={guiUpdate.title}
    >
      <GuiUpdateIcon state={guiUpdate.state} action={guiUpdate.action} applying={guiUpdate.applying} />
      <span className="chat-gui-update-label max-w-[11rem] truncate">{guiUpdate.label}</span>
    </button>
  )
}

function SideChatToggleButton(p: {
  open: boolean; enabled: boolean; count: number; runningCount: number; onOpen: () => void; t: TranslateFn
}): ReactElement {
  return (
    <button
      type="button"
      onClick={p.onOpen}
      disabled={!p.enabled}
      className={`${TOGGLE_BTN_BASE} disabled:cursor-not-allowed disabled:opacity-45 ${p.open ? TOGGLE_BTN_ACTIVE : TOGGLE_BTN_IDLE}`}
      aria-label={p.t('sidePanelOpen')}
      aria-pressed={p.open}
      title={p.t('sidePanelOpen')}
    >
      <MessageCircleMore className="h-4 w-4" strokeWidth={1.75} />
      {p.count > 0 ? (
        <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[10px] font-semibold leading-none text-white">
          {Math.min(p.count, 9)}
        </span>
      ) : null}
      {p.runningCount > 0 ? (
        <span role="status" aria-label={`${p.t('running')} (${p.runningCount})`} title={`${p.t('running')} (${p.runningCount})`} className="absolute -bottom-0.5 -right-0.5 h-2 w-2 animate-pulse rounded-full bg-emerald-500 shadow-[0_0_0_2px_rgba(16,185,129,0.18)]">
          <span className="sr-only">{p.t('running')}</span>
        </span>
      ) : null}
    </button>
  )
}

export function WorkbenchTopBar(props: Props): ReactElement {
  const {
    rightPanelMode, onToggleRightPanelMode, planPanelEnabled = false, sideChatCount = 0,
    sideChatRunningCount = 0, sideChatOpen = false, sideChatEnabled = true, onOpenSideChat,
    conversationFileCount = 0, onToggleFilesPanel
  } = props
  const { t } = useTranslation(['common', 'settings'])
  const guiUpdate = useGuiUpdateControl(t)
  const items = [
    { mode: 'files' as const, label: t('rightPanelFiles'), icon: Files },
    { mode: 'artifacts' as const, label: t('rightPanelTabArtifacts'), icon: Package },
    { mode: 'todo' as const, label: t('rightPanelTodo'), icon: ListTodo },
    ...(planPanelEnabled ? [{ mode: 'plan' as const, label: t('rightPanelPlan'), icon: ClipboardList }] : []),
    { mode: 'changes' as const, label: t('rightPanelChanges'), icon: FileEdit },
    { mode: 'browser' as const, label: t('rightPanelBrowser'), icon: Globe2 }
  ]
  return (
    <div
      data-liquid-surface="toolbar"
      data-liquid-reactive
      className="chat-workbench-topbar ds-no-drag flex min-h-[32px] min-w-0 shrink-0 flex-nowrap items-center justify-end gap-1"
    >
      <GuiUpdateButton guiUpdate={guiUpdate} />
      {onOpenSideChat ? (
        <SideChatToggleButton
          open={sideChatOpen} enabled={sideChatEnabled} count={sideChatCount}
          runningCount={sideChatRunningCount} onOpen={onOpenSideChat} t={t}
        />
      ) : null}
      {items.map((item) => {
        const active = rightPanelMode === item.mode
        const Icon = item.icon
        return (
          <button
            key={item.mode}
            type="button"
            onClick={() => (item.mode === 'files' && onToggleFilesPanel ? onToggleFilesPanel() : onToggleRightPanelMode(item.mode))}
            className={`${TOGGLE_BTN_BASE} ${active ? TOGGLE_BTN_ACTIVE : TOGGLE_BTN_IDLE}`}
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
      <div className="inline-flex min-h-[32px] shrink-0 items-center gap-1" data-stable-slot-tray="header-actions">
        <SlotOutlet slot="conversation.session.header.actions" ownerProps={{}} />
      </div>
    </div>
  )
}
