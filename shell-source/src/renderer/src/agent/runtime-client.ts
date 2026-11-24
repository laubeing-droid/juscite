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

  async getSettings(options?: { forceRefresh?: boolean }): Promise<AppSettingsV1> {
    if (options?.forceRefresh) {
      this.invalidateSettings()
    }
    if (this.cachedSettings) return this.cachedSettings
    if (this.settingsPromise) return this.settingsPromise
    const task = window.dsGui.getSettings().then((settings) => {
      this.cachedSettings = settings
      return settings
    })
    this.settingsPromise = task.finally(() => {
      if (this.settingsPromise === task) this.settingsPromise = null
    })
    return task
  }

  async setSettings(partial: AppSettingsPatch): Promise<AppSettingsV1> {
    const settings = await window.dsGui.setSettings(partial)
    this.cachedSettings = settings
    this.settingsPromise = null
    return settings
  }

  invalidateSettings(): void {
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
