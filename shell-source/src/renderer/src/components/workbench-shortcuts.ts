import type { Dispatch, SetStateAction } from 'react'
import { useEffect } from 'react'
import {
  findKeyboardShortcutCommand,
  keyboardEventToShortcut,
  type KeyboardShortcutBindingsV1,
  type KeyboardShortcutCommandId
} from '@shared/keyboard-shortcuts'
import type { DesktopCommand } from '@shared/ds-gui-api'
import type { ChatState } from '../store/chat-store-types'

const DESKTOP_SHORTCUT_COMMANDS: Partial<Record<KeyboardShortcutCommandId, DesktopCommand>> = {
  quit: 'quit',
  undo: 'undo',
  redo: 'redo',
  cut: 'cut',
  copy: 'copy',
  paste: 'paste',
  'select-all': 'selectAll',
  reload: 'reload',
  'zoom-in': 'zoomIn',
  'zoom-out': 'zoomOut',
  'reset-zoom': 'resetZoom',
  'toggle-devtools': 'toggleDevTools',
  close: 'close',
  minimize: 'minimize',
  'toggle-maximize': 'toggleMaximize'
}

type WorkbenchShortcutOptions = {
  chooseWorkspace: ChatState['chooseWorkspace']
  createThread: ChatState['createThread']
  handleGuiPlanCommand: () => Promise<void> | void
  keyboardShortcutBindings: Required<KeyboardShortcutBindingsV1>
  mode: 'plan' | 'agent'
  openSettings: ChatState['openSettings']
  setMode: Dispatch<SetStateAction<'plan' | 'agent'>>
}

// #197（P2）：首配向导等 aria-modal 遮罩打开时，应用级快捷键不得穿透遮罩改
// 底层路由/会话。本监听挂 window 捕获级，遮罩只挡鼠标；弹窗自身的 Tab 圈闭与
// Escape 关闭由其 onKeyDown（#196）处理，这里直接让路——不执行命令、也不
// preventDefault，事件照常派发给弹窗内的处理器。aria-modal 对话框在本仓均为
// 条件挂载（关闭即卸载），DOM 在位即弹窗在位（AppShell 兄弟挂载、AccessBoundary
// {prompt ? …}、LegalConsentBoundary pending &&、各视图内嵌对话框 onClose 卸载）。
function hasOpenModalDialog(): boolean {
  return document.querySelector('[role="dialog"][aria-modal="true"]') !== null
}

export function useWorkbenchShortcuts({
  chooseWorkspace,
  createThread,
  handleGuiPlanCommand,
  keyboardShortcutBindings,
  mode,
  openSettings,
  setMode
}: WorkbenchShortcutOptions): void {
  useEffect(() => {
    const runDesktopShortcut = (command: DesktopCommand): void => {
      if (typeof window.dsGui?.runDesktopCommand !== 'function') return
      void window.dsGui.runDesktopCommand(command)
    }

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.repeat || event.isComposing) return
      const commandId = findKeyboardShortcutCommand(
        keyboardShortcutBindings,
        keyboardEventToShortcut(event)
      )
      if (!commandId || commandId === 'quick-entry') return
      // #197：模态弹窗在位时应用级快捷键让路（见 hasOpenModalDialog 注）。
      if (hasOpenModalDialog()) return
      if (commandId === 'toggle-plan-mode' && event.key === 'Tab' &&
        !(event.target instanceof HTMLTextAreaElement && event.target.closest('.ds-floating-composer'))) return
      event.preventDefault()

      if (commandId === 'toggle-plan-mode') {
        if (mode === 'plan') {
          setMode('agent')
        } else {
          setMode('plan')
          void handleGuiPlanCommand()
        }
        return
      }
      if (commandId === 'new-chat') {
        void createThread()
        return
      }
      if (commandId === 'choose-workspace') {
        void chooseWorkspace()
        return
      }
      if (commandId === 'settings') {
        openSettings()
        return
      }

      const desktopCommand = DESKTOP_SHORTCUT_COMMANDS[commandId]
      if (desktopCommand) runDesktopShortcut(desktopCommand)
    }

    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [
    chooseWorkspace,
    createThread,
    handleGuiPlanCommand,
    keyboardShortcutBindings,
    mode,
    openSettings,
    setMode
  ])
}
