import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { SlotOutlet, useSlotEntries } from '../slots/SlotOutlet'
import { rendererRuntimeClient } from '../agent/runtime-client'
import type { StepUpPrompt } from '../agent/runtime-request'

type AccessState = { enabled: boolean; authenticated: boolean; stepUp: boolean }

// P13-W112（C090）：并发 focus/poll 刷新会让同一 authenticated 跳变进入多个
// refresh 续体；模块级 500ms 去重窗保证同一跳变只触发一次清态 reload。
// 清态语义与首装恢复码例外不变；模型上游 401 / runtime 断开不走此分支。
let lastReloadAt = 0

/** Shell controls visibility; account policy and UI remain in the owning plugin. */
export function AccessBoundary({ children }: { children: ReactNode }): ReactElement {
  const pages = useSlotEntries('sidebar.pages')
  const gates = pages.filter(entry => entry.decl.accessGate)
  const recovery = pages.find(entry => entry.decl.key === 'workspace-backup')
  const [configured, setConfigured] = useState<boolean | null>(null)
  const [state, setState] = useState<AccessState | null>(null)
  const [problem, setProblem] = useState('')
  const [prompt, setPrompt] = useState<StepUpPrompt | null>(null)
  const [maintenance, setMaintenance] = useState<Awaited<ReturnType<Window['dsGui']['getMaintenanceState']>> | null>(null)
  const previous = useRef<AccessState | null>(null)
  const firstSetupPending = useRef(false)
  const promptPanel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!prompt) return
    const previousFocus = document.activeElement as HTMLElement | null
    promptPanel.current?.querySelector<HTMLElement>('input,button')?.focus()
    return () => { prompt.complete(false); if (previousFocus?.isConnected) previousFocus.focus() }
  }, [prompt])
  useEffect(() => {
    const requested = (event: Event): void => {
      const detail = (event as CustomEvent<StepUpPrompt>).detail
      detail.handled = true; setPrompt(detail)
    }
    window.addEventListener('juscite:step-up-required', requested)
    return () => window.removeEventListener('juscite:step-up-required', requested)
  }, [])
  const finishPrompt = (allowed: boolean): void => { prompt?.complete(allowed); setPrompt(null) }
  useEffect(() => {
    let live = true
    let bootstrapped = false
    const refresh = async (): Promise<void> => {
      try {
        const nativeState = await window.dsGui.getMaintenanceState?.()
        if (!live) return
        setMaintenance(nativeState || null)
        if (!bootstrapped) {
          const settings = await window.dsGui.getSettings()
          if (!live) return
          setConfigured(settings.accessProtectionConfigured === true)
          bootstrapped = true
        }
        // Native maintenance has already checked identity. Keep only its
        // progress visible while the account owner is intentionally stopped.
        if (nativeState?.blocked && nativeState.busy) return
        const response = await window.dsGui.runtimeRequest('/v1/dsh/plugin-api/api/juscite-workspace/access/status', 'GET')
        const value = JSON.parse(response.body) as AccessState & { ok?: boolean }
        if (!response.ok || value.ok !== true) throw new Error('访问保护服务尚未就绪，请稍后重试。')
        if (!live) return
        const last = previous.current
        if (last?.enabled === false && value.enabled) firstSetupPending.current = true
        const completingFirstSetup = firstSetupPending.current && value.authenticated
        if (completingFirstSetup) firstSetupPending.current = false
        previous.current = value
        setState(value); setConfigured(value.enabled); setProblem('')
        if (!last || last.enabled !== value.enabled || last.authenticated !== value.authenticated || last.stepUp !== value.stepUp) {
          rendererRuntimeClient.invalidateSettings()
          window.dispatchEvent(new Event('juscite:access-state-refreshed'))
        }
        // First setup can race an old-cookie poll; keep its one-time recovery
        // codes in the mounted page. Existing-account login/logout still clears
        // renderer snapshots; the native cookie stays in the main process.
        if (last?.enabled && last.authenticated !== value.authenticated && !completingFirstSetup && Date.now() - lastReloadAt > 500) {
          lastReloadAt = Date.now()
          window.location.reload()
        }
      } catch (error) {
        if (live) setProblem(error instanceof Error ? error.message : '访问保护服务暂不可用。')
      }
    }
    void refresh()
    const timer = window.setInterval(() => { void refresh() }, 5000)
    const changed = (): void => { void refresh() }
    window.addEventListener('juscite:access-changed', changed)
    window.addEventListener('juscite:maintenance-changed', changed)
    window.addEventListener('focus', changed)
    return () => { live = false; window.clearInterval(timer); window.removeEventListener('juscite:access-changed', changed); window.removeEventListener('juscite:maintenance-changed', changed); window.removeEventListener('focus', changed) }
  }, [])
  const locked = configured === null || (configured === true && Boolean(problem)) || (state?.enabled === true ? !state.authenticated : configured === true)
  return <div className="relative flex min-h-0 flex-1 flex-col">
    <div inert={locked || Boolean(prompt) || Boolean(maintenance?.blocked)} aria-hidden={locked || Boolean(prompt) || Boolean(maintenance?.blocked) || undefined} className="flex min-h-0 flex-1 flex-col" style={{ display: locked || maintenance?.blocked ? 'none' : undefined }}>{children}</div>
    {!locked && maintenance?.blocked ? <main className="h-full overflow-y-auto bg-ds-main text-ds-ink">
      {recovery?.decl.key ? <SlotOutlet slot="sidebar.pages" keyedValue={recovery.decl.key} ownerProps={{ mode: 'recovery' }} />
        : <p role="status" className="p-8">本机数据恢复尚未结束，正在加载维护入口。业务服务保持停止。</p>}
    </main> : null}
    {locked ? <main className="h-full overflow-y-auto bg-ds-main p-8 text-ds-ink">
      <div className="mx-auto max-w-xl">
        <h1 className="text-2xl font-semibold">Juscite 访问保护</h1>
        {problem ? <p role="status" className="mt-3 text-ds-muted">{problem}</p> : null}
        {problem ? <button type="button" className="mt-3 rounded-md border border-ds-border px-3 py-2" onClick={() => window.dispatchEvent(new Event('juscite:access-changed'))}>重试连接</button> : null}
        {gates[0]?.decl.key ? <SlotOutlet slot="sidebar.pages" keyedValue={gates[0].decl.key} ownerProps={{ mode: 'access' }} />
          : <p role="status" className="mt-4 text-ds-muted">正在加载本机安全入口。未登录时案件接口保持关闭。</p>}
      </div>
    </main> : null}
    {prompt ? <div className="fixed inset-0 z-[100] grid place-items-center bg-black/30 p-6">
      <div ref={promptPanel} role="dialog" aria-modal="true" aria-label="重新验证身份" className="max-h-full w-full max-w-xl overflow-y-auto rounded-lg border border-ds-border bg-ds-card p-6 text-ds-ink shadow-lg" onKeyDown={event => {
        if (event.key === 'Escape') finishPrompt(false)
        if (event.key === 'Tab') {
          const items = [...event.currentTarget.querySelectorAll<HTMLElement>('input:not([disabled]),button:not([disabled]),select:not([disabled])')]
          const target = event.shiftKey && document.activeElement === items[0] ? items.at(-1) : !event.shiftKey && document.activeElement === items.at(-1) ? items[0] : null
          if (target) { event.preventDefault(); target.focus() }
        }
      }}>
        <h2 className="text-xl font-semibold">重新验证身份</h2>
        {gates[0]?.decl.key ? <SlotOutlet slot="sidebar.pages" keyedValue={gates[0].decl.key} ownerProps={{ mode: 'stepup', onVerified: finishPrompt }} /> : <p>安全入口尚未就绪，操作未执行。</p>}
        <button type="button" onClick={() => finishPrompt(false)} className="mt-3 rounded-md border border-ds-border px-3 py-2">取消</button>
      </div>
    </div> : null}
  </div>
}
