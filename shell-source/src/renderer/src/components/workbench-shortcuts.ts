import type { Dispatch, SetStateAction } from 'react'
import { useEffect } from 'react'
import { findKeyboardShortcutCommand, keyboardEventToShortcut, type KeyboardShortcutBindingsV1, type KeyboardShortcutCommandId } from '@shared/keyboard-shortcuts'
import type { DesktopCommand } from '@shared/ds-gui-api'
import type { ChatState } from '../store/chat-store-types'

const DESKTOP_SHORTCUT_COMMANDS: Partial<Record<KeyboardShortcutCommandId, DesktopCommand>> = {
  quit: 'quit', undo: 'undo', redo: 'redo', cut: 'cut', copy: 'copy', paste: 'paste', 'select-all': 'selectAll',
  reload: 'reload', 'zoom-in': 'zoomIn', 'zoom-out': 'zoomOut', 'reset-zoom': 'resetZoom',
  'toggle-devtools': 'toggleDevTools', close: 'close', minimize: 'minimize', 'toggle-maximize': 'toggleMaximize'
}

type WorkbenchShortcutOptions = {
  chooseWorkspace: ChatState['chooseWorkspace']; createThread: ChatState['createThread']
  handleGuiPlanCommand: () => Promise<void> | void; keyboardShortcutBindings: Required<KeyboardShortcutBindingsV1>
  mode: 'plan' | 'agent'; openSettings: ChatState['openSettings']; setMode: Dispatch<SetStateAction<'plan' | 'agent'>>
}

const hasOpenModalDialog = (): boolean => document.querySelector('[role="dialog"][aria-modal="true"]') !== null

function dispatchShortcutCommand(commandId: KeyboardShortcutCommandId, opts: WorkbenchShortcutOptions): void {
  if (commandId === 'toggle-plan-mode') {
    if (opts.mode === 'plan') opts.setMode('agent')
    else { opts.setMode('plan'); void opts.handleGuiPlanCommand() }
    return
  }
  if (commandId === 'new-chat') { void opts.createThread(); return }
  if (commandId === 'choose-workspace') { void opts.chooseWorkspace(); return }
  if (commandId === 'settings') { opts.openSettings(); return }
  const desktop = DESKTOP_SHORTCUT_COMMANDS[commandId]
  if (desktop && typeof window.dsGui?.runDesktopCommand === 'function') void window.dsGui.runDesktopCommand(desktop)
}

export function useWorkbenchShortcuts(opts: WorkbenchShortcutOptions): void {
  const { chooseWorkspace, createThread, handleGuiPlanCommand, keyboardShortcutBindings, mode, openSettings, setMode } = opts
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.repeat || event.isComposing) return
      const commandId = findKeyboardShortcutCommand(keyboardShortcutBindings, keyboardEventToShortcut(event))
      if (!commandId || commandId === 'quick-entry' || hasOpenModalDialog()) return
      if (commandId === 'toggle-plan-mode' && event.key === 'Tab' && !(event.target instanceof HTMLTextAreaElement && event.target.closest('.ds-floating-composer'))) return
      event.preventDefault()
      dispatchShortcutCommand(commandId, { chooseWorkspace, createThread, handleGuiPlanCommand, keyboardShortcutBindings, mode, openSettings, setMode })
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [chooseWorkspace, createThread, handleGuiPlanCommand, keyboardShortcutBindings, mode, openSettings, setMode])
}
