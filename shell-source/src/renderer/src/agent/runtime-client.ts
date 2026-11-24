import type { AppSettingsPatch, AppSettingsV1 } from '@shared/app-settings'
import type {
  RuntimeReconnectResult,
  RuntimeRequestResult,
  SseEndPayload,
  SseErrorPayload,
  SseEventPayload
} from '@shared/ds-gui-api'

class RendererRuntimeClient {
  private cachedSettings: AppSettingsV1 | null = null
  private settingsPromise: Promise<AppSettingsV1> | null = null
  /** PIT #83（RV-36）：请求代际——invalidate/setSettings 之后，在途旧响应
   * 不得把过时设置写回缓存（旧响应的调用方仍拿到自己的返回值，但缓存不收）。 */
  private settingsGen = 0

  async getSettings(options?: { forceRefresh?: boolean }): Promise<AppSettingsV1> {
    if (options?.forceRefresh) {
      this.invalidateSettings()
    }
    if (this.cachedSettings) return this.cachedSettings
    if (this.settingsPromise) return this.settingsPromise
    const gen = this.settingsGen
    // PIT #83（RV-36）：缓存并返回同一个 trackedPromise（旧码存 finally 派生
    // Promise 却与内层 task 比较——恒 false，失败缓存永不清理，且派生 Promise
    // 无人接手=额外 unhandledRejection）。清理观察挂 then(cb, cb) 上（finally
    // 会再造一个游离拒绝的派生 Promise，正是旧码第二病灶）。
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
    if (body === undefined) {
      if (method === undefined) return window.dsGui.runtimeRequest(path)
      return window.dsGui.runtimeRequest(path, method)
    }
    return window.dsGui.runtimeRequest(path, method, body)
  }

  async reconnectRuntime(): Promise<RuntimeReconnectResult> {
    // PIT #55 (RV-08)：重连回执是 {ready, port}（main reconnect() 的真实形状），
    // 不是设置对象——绝不写入 cachedSettings（曾经按 AppSettingsV1 声明并缓存，
    // 重连/切模型后 settings.agents.juscite 读链直接 TypeError）。
    // 重连后立即失效设置缓存：下一次 getSettings 强制回 main 拉全量真设置
    //（票面处置「重连完成后失效缓存并重新 getSettings」）；forceRefresh 恢复路径保留。
    const receipt = await window.dsGui.reconnectRuntime()
    this.invalidateSettings()
    return receipt
  }

  startSse(threadId: string, sinceSeq: number, streamId?: string): Promise<{ streamId: string }> {
    return window.dsGui.startSse(threadId, sinceSeq, streamId)
  }

  stopSse(streamId: string): Promise<boolean> {
    return window.dsGui.stopSse(streamId)
  }

  onSseEvent(handler: (payload: SseEventPayload) => void): () => void {
    return window.dsGui.onSseEvent(handler)
  }

  onSseEnd(handler: (payload: SseEndPayload) => void): () => void {
    return window.dsGui.onSseEnd(handler)
  }

  onSseError(handler: (payload: SseErrorPayload) => void): () => void {
    return window.dsGui.onSseError(handler)
  }
}

export const rendererRuntimeClient = new RendererRuntimeClient()
