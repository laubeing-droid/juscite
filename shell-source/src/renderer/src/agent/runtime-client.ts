import type { AppSettingsPatch, AppSettingsV1 } from '@shared/app-settings'
import { hasNativeDsGui, requestRuntime } from './runtime-request'
import type {
  RuntimeReconnectResult,
  RuntimeRequestResult,
  SseEndPayload,
  SseErrorPayload,
  SseEventPayload
} from '@shared/ds-gui-api'

export type NativeCapabilityResult = { available: true } | { available: false; reason: 'browser_native_unavailable' }

class RendererRuntimeClient {
  private cachedSettings: AppSettingsV1 | null = null
  private settingsPromise: Promise<AppSettingsV1> | null = null
  /** PIT #83（RV-36）：请求代际——invalidate/setSettings 之后，在途旧响应
   * 不得把过时设置写回缓存（旧响应的调用方仍拿到自己的返回值，但缓存不收）。 */
  private settingsGen = 0
  /** #165 S1：最近一次回执携带的运行时进程代数（回执无该字段时保持 null——
   * 旧 main 形状 {ready,port} 兼容）。回合侧时间点记录用它做进程归属关联。 */
  private runtimeGen: number | null = null
  /** P14-W63 (A0569): 浏览器模式下同源 EventSource 句柄与监听器 */
  private browserStreams = new Map<string, EventSource>()
  private browserSseEventListeners = new Set<(payload: SseEventPayload) => void>()
  private browserSseEndListeners = new Set<(payload: SseEndPayload) => void>()
  private browserSseErrorListeners = new Set<(payload: SseErrorPayload) => void>()

  /** P14-W63 (A0569): 明确报告桌面原生能力可用性，浏览器模式不伪造 dsGui native 接口。 */
  nativeCapability(_name: 'printer' | 'nativePath' | 'shellExec' | 'keychain' | 'localCalendar'): NativeCapabilityResult {
    if (hasNativeDsGui()) return { available: true }
    return { available: false, reason: 'browser_native_unavailable' }
  }

  /** P14-W63 (A0569): 浏览器模式使用原生 HTML File input 选择文件。 */
  pickBrowserFile(accept = ''): Promise<File | null> {
    if (typeof document === 'undefined') return Promise.resolve(null)
    return new Promise((resolve) => {
      const input = document.createElement('input')
      input.type = 'file'
      if (accept) input.accept = accept
      input.onchange = () => resolve(input.files?.[0] ?? null)
      input.oncancel = () => resolve(null)
      input.click()
    })
  }

  async getSettings(options?: { forceRefresh?: boolean }): Promise<AppSettingsV1> {
    if (options?.forceRefresh) {
      this.invalidateSettings()
    }
    if (this.cachedSettings) return this.cachedSettings
    if (this.settingsPromise) return this.settingsPromise
    const gen = this.settingsGen
    if (!hasNativeDsGui()) {
      // 浏览器模式读所属插件公开配置，不伪造 Electron dsGui。
      const tracked = requestRuntime('/v1/dsh/plugin-api/api/juscite-workspace/profile', 'GET').then((reply) => {
        const parsed = reply.ok ? (JSON.parse(reply.body || '{}') as Partial<AppSettingsV1>) : ({} as Partial<AppSettingsV1>)
        const settings = parsed as AppSettingsV1
        if (gen === this.settingsGen) this.cachedSettings = settings
        return settings
      })
      const settle = (): void => {
        if (this.settingsPromise === tracked) this.settingsPromise = null
      }
      tracked.then(settle, settle)
      this.settingsPromise = tracked
      return tracked
    }
    const tracked = window.dsGui.getSettings().then((settings) => {
      if (gen === this.settingsGen) this.cachedSettings = settings
      return settings
    })
    const settle = (): void => {
      if (this.settingsPromise === tracked) this.settingsPromise = null
    }
    tracked.then(settle, settle)
    this.settingsPromise = tracked
    return tracked
  }

  async setSettings(partial: AppSettingsPatch): Promise<AppSettingsV1> {
    if (!hasNativeDsGui()) {
      throw new Error('browser_settings_write_unsupported: 浏览器镜像仅支持读取公开配置，本机设置请在桌面端修改或通过授权接口操作。')
    }
    const settings = await window.dsGui.setSettings(partial)
    this.settingsGen++
    this.cachedSettings = settings
    this.settingsPromise = null
    return settings
  }

  invalidateSettings(): void {
    this.settingsGen++
    this.cachedSettings = null
    this.settingsPromise = null
  }

  runtimeRequest(path: string, method?: string, body?: string): Promise<RuntimeRequestResult> {
    return requestRuntime(path, method, body)
  }

  async reconnectRuntime(options?: { forceRestart?: boolean }): Promise<RuntimeReconnectResult> {
    if (!hasNativeDsGui()) {
      return { ready: true, port: 0 }
    }
    const receipt = await window.dsGui.reconnectRuntime(options)
    if (typeof receipt.generation === 'number') this.runtimeGen = receipt.generation
    this.invalidateSettings()
    return receipt
  }

  /** 最近一次回执携带的运行时进程代数（未知=null；#165 S1 时间点归属关联用）。 */
  runtimeGeneration(): number | null {
    return this.runtimeGen
  }

  startSse(threadId: string, sinceSeq: number, streamId?: string): Promise<{ streamId: string }> {
    if (hasNativeDsGui()) return window.dsGui.startSse(threadId, sinceSeq, streamId)
    const id = streamId || `browser-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const url = `/v1/threads/${encodeURIComponent(threadId)}/events?since=${encodeURIComponent(String(sinceSeq))}`
    const source = new EventSource(url, { withCredentials: true })
    source.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data)
        for (const listener of this.browserSseEventListeners) listener({ streamId: id, data } as SseEventPayload)
      } catch { /* ignore malformed frame */ }
    }
    source.onerror = () => {
      for (const listener of this.browserSseErrorListeners) listener({ streamId: id, error: 'browser_sse_error' } as SseErrorPayload)
      this.stopSse(id)
      for (const listener of this.browserSseEndListeners) listener({ streamId: id } as SseEndPayload)
    }
    this.browserStreams.set(id, source)
    return Promise.resolve({ streamId: id })
  }

  stopSse(streamId: string): Promise<boolean> {
    if (hasNativeDsGui()) return window.dsGui.stopSse(streamId)
    const existing = this.browserStreams.get(streamId)
    if (!existing) return Promise.resolve(false)
    existing.close()
    this.browserStreams.delete(streamId)
    return Promise.resolve(true)
  }

  onSseEvent(handler: (payload: SseEventPayload) => void): () => void {
    if (hasNativeDsGui()) return window.dsGui.onSseEvent(handler)
    this.browserSseEventListeners.add(handler)
    return () => { this.browserSseEventListeners.delete(handler) }
  }

  onSseEnd(handler: (payload: SseEndPayload) => void): () => void {
    if (hasNativeDsGui()) return window.dsGui.onSseEnd(handler)
    this.browserSseEndListeners.add(handler)
    return () => { this.browserSseEndListeners.delete(handler) }
  }

  onSseError(handler: (payload: SseErrorPayload) => void): () => void {
    if (hasNativeDsGui()) return window.dsGui.onSseError(handler)
    this.browserSseErrorListeners.add(handler)
    return () => { this.browserSseErrorListeners.delete(handler) }
  }
}

export const rendererRuntimeClient = new RendererRuntimeClient()
