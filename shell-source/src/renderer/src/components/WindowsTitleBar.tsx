import type { ReactElement } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DesktopCommand } from '@shared/ds-gui-api'
import { resolveKeyboardShortcutBindings, type KeyboardShortcutBindingsV1, type KeyboardShortcutCommandId } from '@shared/keyboard-shortcuts'
import appLogo from '../../../asset/img/juscite.png'
import { useKeyboardShortcutSettings } from '../lib/keyboard-shortcut-settings'
import { useChatStore } from '../store/chat-store'

type MenuAction = () => void | Promise<void>
type TitleBarTranslate = (key: string, options?: Record<string, unknown>) => string
export type WindowsTitleBarMenuItem = { kind?: 'item'; id: string; label: string; shortcut?: string; onSelect: MenuAction } | { kind: 'separator'; id: string }
export type WindowsTitleBarMenuSection = { id: string; label: string; items: WindowsTitleBarMenuItem[] }
export type WindowsTitleBarActions = { createThread: MenuAction; chooseWorkspace: MenuAction; openSettings: MenuAction; runDesktopCommand: (c: DesktopCommand) => void | Promise<void>; openLogDir: MenuAction; showAbout: MenuAction }

const currentPlatform = (): string => (typeof window !== 'undefined' ? window.dsGui?.platform ?? 'unknown' : 'unknown')
const defaultRunDesktopCommand = (c: DesktopCommand): Promise<void> => (typeof window !== 'undefined' && typeof window.dsGui?.runDesktopCommand === 'function' ? window.dsGui.runDesktopCommand(c) : Promise.resolve())
const defaultOpenLogDir = (): Promise<void> => (typeof window !== 'undefined' && typeof window.dsGui?.openLogDir === 'function' ? window.dsGui.openLogDir().then(() => undefined) : Promise.resolve())
export const supportsDesktopTitleBar = (platform: string): boolean => platform === 'win32' || platform === 'linux'

export function buildWindowsTitleBarMenuSections(t: TitleBarTranslate, actions: WindowsTitleBarActions, shortcuts: Required<KeyboardShortcutBindingsV1> = resolveKeyboardShortcutBindings()): WindowsTitleBarMenuSection[] {
  const cmd = (c: DesktopCommand): MenuAction => () => actions.runDesktopCommand(c)
  const sc = (id: KeyboardShortcutCommandId): string | undefined => shortcuts[id][0]
  return [
    { id: 'file', label: t('windowsMenuFile'), items: [
      { id: 'new-chat', label: t('windowsMenuNewChat'), shortcut: sc('new-chat'), onSelect: actions.createThread },
      { id: 'choose-workspace', label: t('windowsMenuChooseWorkspace'), shortcut: sc('choose-workspace'), onSelect: actions.chooseWorkspace },
      { kind: 'separator', id: 'file-1' },
      { id: 'settings', label: t('windowsMenuSettings'), shortcut: sc('settings'), onSelect: actions.openSettings },
      { kind: 'separator', id: 'file-2' },
      { id: 'quit', label: t('windowsMenuQuit'), shortcut: sc('quit'), onSelect: cmd('quit') }
    ] },
    { id: 'edit', label: t('windowsMenuEdit'), items: [
      { id: 'undo', label: t('windowsMenuUndo'), shortcut: sc('undo'), onSelect: cmd('undo') },
      { id: 'redo', label: t('windowsMenuRedo'), shortcut: sc('redo'), onSelect: cmd('redo') },
      { kind: 'separator', id: 'edit-1' },
      { id: 'cut', label: t('windowsMenuCut'), shortcut: sc('cut'), onSelect: cmd('cut') },
      { id: 'copy', label: t('windowsMenuCopy'), shortcut: sc('copy'), onSelect: cmd('copy') },
      { id: 'paste', label: t('windowsMenuPaste'), shortcut: sc('paste'), onSelect: cmd('paste') },
      { kind: 'separator', id: 'edit-2' },
      { id: 'select-all', label: t('windowsMenuSelectAll'), shortcut: sc('select-all'), onSelect: cmd('selectAll') }
    ] },
    { id: 'view', label: t('windowsMenuView'), items: [
      { id: 'reload', label: t('windowsMenuReload'), shortcut: sc('reload'), onSelect: cmd('reload') },
      { kind: 'separator', id: 'view-1' },
      { id: 'zoom-in', label: t('windowsMenuZoomIn'), shortcut: sc('zoom-in'), onSelect: cmd('zoomIn') },
      { id: 'zoom-out', label: t('windowsMenuZoomOut'), shortcut: sc('zoom-out'), onSelect: cmd('zoomOut') },
      { id: 'reset-zoom', label: t('windowsMenuResetZoom'), shortcut: sc('reset-zoom'), onSelect: cmd('resetZoom') },
      { kind: 'separator', id: 'view-2' },
      { id: 'devtools', label: t('windowsMenuDevTools'), shortcut: sc('toggle-devtools'), onSelect: cmd('toggleDevTools') }
    ] },
    { id: 'window', label: t('windowsMenuWindow'), items: [
      { id: 'minimize', label: t('windowsMenuMinimize'), onSelect: cmd('minimize') },
      { id: 'maximize', label: t('windowsMenuToggleMaximize'), onSelect: cmd('toggleMaximize') },
      { id: 'close', label: t('windowsMenuClose'), shortcut: sc('close'), onSelect: cmd('close') }
    ] },
    { id: 'help', label: t('windowsMenuHelp'), items: [
      { id: 'about', label: t('windowsMenuAbout'), onSelect: actions.showAbout },
      { id: 'open-log-dir', label: t('windowsMenuOpenLogDir'), onSelect: actions.openLogDir }
    ] }
  ]
}

const MinimizeIcon = (): ReactElement => <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true"><path d="M1 5h8" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" /></svg>
const MaximizeIcon = (): ReactElement => <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true"><rect x="1.5" y="1.5" width="7" height="7" rx="1" stroke="currentColor" strokeWidth="1.2" /></svg>
const RestoreIcon = (): ReactElement => <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true"><rect x="1.5" y="2.5" width="6" height="6" rx="1" stroke="currentColor" strokeWidth="1.1" /><path d="M3.5 2.5V1.8a.8.8 0 0 1 .8-.8h4.4a.8.8 0 0 1 .8.8v4.4a.8.8 0 0 1-.8.8H8" stroke="currentColor" strokeWidth="1.1" /></svg>
const CloseIcon = (): ReactElement => <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" /></svg>

function DesktopMenuNav({ menus, activeMenuId, setActiveMenuId, ariaLabel }: {
  menus: WindowsTitleBarMenuSection[]; activeMenuId: string | null; setActiveMenuId: (id: string | null) => void; ariaLabel: string
}): ReactElement {
  return (
    <nav className="ds-windows-menu ds-no-drag" aria-label={ariaLabel}>
      {menus.map((menu) => {
        const open = activeMenuId === menu.id
        return (
          <div key={menu.id} className="ds-windows-menu-slot">
            <button type="button" className={`ds-windows-menu-button ${open ? 'is-open' : ''}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setActiveMenuId(open ? null : menu.id)} onMouseEnter={() => { if (activeMenuId) setActiveMenuId(menu.id) }}>{menu.label}</button>
            {open ? (
              <div className="ds-windows-menu-popover" role="menu" aria-label={menu.label}>
                {menu.items.map((item) => item.kind === 'separator' ? <div key={item.id} className="ds-windows-menu-separator" role="separator" /> : (
                  <button key={item.id} type="button" role="menuitem" className="ds-windows-menu-item" onClick={() => { setActiveMenuId(null); void item.onSelect() }}>
                    <span className="truncate">{item.label}</span>
                    {item.shortcut ? <span className="ds-windows-menu-shortcut">{item.shortcut}</span> : null}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        )
      })}
    </nav>
  )
}

export function WindowsTitleBar({ platform, actions }: { platform?: string; actions?: Partial<WindowsTitleBarActions> }): ReactElement | null {
  const resolvedPlatform = platform ?? currentPlatform()
  const { t } = useTranslation('common')
  const createThread = useChatStore((s) => s.createThread), chooseWorkspace = useChatStore((s) => s.chooseWorkspace), openSettings = useChatStore((s) => s.openSettings)
  const keyboardShortcuts = useKeyboardShortcutSettings()
  const bindings = useMemo(() => resolveKeyboardShortcutBindings(keyboardShortcuts), [keyboardShortcuts])
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null), [isMaximized, setIsMaximized] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  const resolvedActions = useMemo<WindowsTitleBarActions>(() => ({
    createThread: () => void createThread(), chooseWorkspace: () => void chooseWorkspace(), openSettings: () => openSettings('general'),
    runDesktopCommand: defaultRunDesktopCommand, openLogDir: defaultOpenLogDir,
    showAbout: async () => {
      const version = typeof window !== 'undefined' && typeof window.dsGui?.getAppVersion === 'function' ? await window.dsGui.getAppVersion().catch(() => '') : ''
      if (typeof window !== 'undefined' && typeof window.alert === 'function') window.alert(t('windowsMenuAboutMessage', { version: version || t('windowsMenuUnknownVersion') }))
    },
    ...actions
  }), [actions, chooseWorkspace, createThread, openSettings, t])
  const menus = useMemo(() => buildWindowsTitleBarMenuSections(t, resolvedActions, bindings), [bindings, resolvedActions, t])

  useEffect(() => {
    if (!activeMenuId) return
    const onDown = (e: PointerEvent): void => { if (!(e.target instanceof Node && rootRef.current?.contains(e.target))) setActiveMenuId(null) }
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') setActiveMenuId(null) }
    window.addEventListener('pointerdown', onDown); window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('pointerdown', onDown); window.removeEventListener('keydown', onKey) }
  }, [activeMenuId])
  useEffect(() => {
    if (typeof window === 'undefined') return
    const check = (): void => setIsMaximized(window.outerWidth >= window.screen.availWidth && window.outerHeight >= window.screen.availHeight)
    check(); window.addEventListener('resize', check); return () => window.removeEventListener('resize', check)
  }, [])

  const runCmd = useCallback((c: DesktopCommand) => () => { void resolvedActions.runDesktopCommand(c) }, [resolvedActions])
  if (!supportsDesktopTitleBar(resolvedPlatform)) return null
  return (
    <div ref={rootRef} className="ds-windows-titlebar ds-drag">
      <div className="ds-windows-titlebar-content">
        <img src={appLogo} alt="" aria-hidden="true" className="ds-windows-titlebar-icon" />
        {resolvedPlatform === 'linux' ? <DesktopMenuNav menus={menus} activeMenuId={activeMenuId} setActiveMenuId={setActiveMenuId} ariaLabel={t('windowsMenuAriaLabel')} />
          : <div className="ds-windows-titlebar-title" aria-label={t('appName')}>{t('appName')}</div>}
      </div>
      <div className="ds-window-controls ds-no-drag">
        <button type="button" className="ds-window-control-btn" aria-label={t('windowsMenuMinimize')} onClick={runCmd('minimize')}><MinimizeIcon /></button>
        <button type="button" className="ds-window-control-btn" aria-label={t('windowsMenuToggleMaximize')} onClick={runCmd('toggleMaximize')}>{isMaximized ? <RestoreIcon /> : <MaximizeIcon />}</button>
        <button type="button" className="ds-window-control-btn ds-window-control-btn--close" aria-label={t('windowsMenuClose')} onClick={runCmd('close')}><CloseIcon /></button>
      </div>
    </div>
  )
}
