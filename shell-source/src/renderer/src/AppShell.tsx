import {
  lazy,
  Suspense,
  useEffect,
  useRef
} from 'react'
import { useChatStore } from './store/chat-store'
import { supportsDesktopTitleBar, WindowsTitleBar } from './components/WindowsTitleBar'
import { bootPluginClientBundles, installPdfPreview, resetClientSession } from './slots/plugin-client-boot'
import { AccessBoundary } from './components/AccessBoundary'
import { installRuntimeAccess } from './agent/runtime-request'
import { LegalConsentBoundary } from './components/settings-section-legal'
import { ApplicationToolbar } from './slots/ApplicationToolbar'

const Workbench = lazy(() =>
  import('./components/Workbench').then((module) => ({ default: module.Workbench }))
)
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((module) => ({ default: module.SettingsView }))
)
const InitialSetupDialog = lazy(() =>
  import('./components/InitialSetupDialog').then((module) => ({
    default: module.InitialSetupDialog
  }))
)

function RouteFallback(): React.ReactElement {
  return <div className="h-full bg-ds-main" />
}

export default function AppShell(): React.ReactElement {
  const route = useChatStore((s) => s.route)
  const boot = useChatStore((s) => s.boot)
  const initialSetupOpen = useChatStore((s) => s.initialSetupOpen)
  const platform = typeof window !== 'undefined' ? window.dsGui?.platform ?? 'unknown' : 'unknown'
  const hasDesktopTitleBar = supportsDesktopTitleBar(platform)
  useEffect(() => {
    installRuntimeAccess()
    let frame = 0
    const timer = window.setTimeout(() => {
      frame = window.requestAnimationFrame(() => {
        void boot()
      })
    }, 0)
    return () => {
      window.clearTimeout(timer)
      if (frame) window.cancelAnimationFrame(frame)
    }
  }, [boot])

  // 批4-01（issue #4 项 1）L2 壳 slots：DSH 插件 client 半端 boot（幂等）。
  // 失败具名进 __JUSCITE_SLOTS_DEBUG__，不拦壳启动。会话级卸载：thread 切换
  // 逆序清理插件生命周期句柄（slot 移除+effect disposer，PIT #84）并清空全部
  // 会话域登记（§7.2 scope；re-register 依赖 DSH session-ctx 事件面，
  // 具名残项见 design.md v2）。
  const slotsBootRef = useRef(false)
  useEffect(() => {
    if (slotsBootRef.current) return
    slotsBootRef.current = true
    installPdfPreview(() => import('./components/knowledge-base/PdfJsPreview'))
    void bootPluginClientBundles()
    const unsubThread = useChatStore.subscribe((state, prev) => {
      if (state.activeThreadId !== prev.activeThreadId) resetClientSession()
    })
    return unsubThread
  }, [])


  return (
    <div
      className={
        hasDesktopTitleBar
          ? 'apple-liquid-app ds-windows-app-frame flex h-full min-h-0 flex-col bg-ds-main'
          : 'apple-liquid-app flex h-full min-h-0 flex-col bg-transparent'
      }
    >
      {hasDesktopTitleBar ? <WindowsTitleBar platform={platform} /> : null}
      <AccessBoundary>
      <LegalConsentBoundary>
      <div className={`ds-application-toolbar ds-no-drag${hasDesktopTitleBar ? ' is-native-titlebar' : ''}`}>
        <ApplicationToolbar />
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        <Suspense fallback={<RouteFallback />}>
          {route === 'settings' ? <SettingsView /> : <Workbench />}
        </Suspense>
      </div>
      {initialSetupOpen ? (
        <Suspense fallback={null}>
          <InitialSetupDialog />
        </Suspense>
      ) : null}
      </LegalConsentBoundary>
      </AccessBoundary>
    </div>
  )
}
