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
  /** #165 S1：最近一次回执携带的运行时进程代数（回执无该字段时保持 null——
   * 旧 main 形状 {ready,port} 兼容）。回合侧时间点记录用它做进程归属关联。 */
  private runtimeGen: number | null = null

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

  async reconnectRuntime(options?: { forceRestart?: boolean }): Promise<RuntimeReconnectResult> {
    // PIT #55 (RV-08)：重连回执是 {ready, port}（main reconnect() 的真实形状），
    // 不是设置对象——绝不写入 cachedSettings（曾经按 AppSettingsV1 声明并缓存，
    // 重连/切模型后 settings.agents.juscite 读链直接 TypeError）。
    // 重连后立即失效设置缓存：下一次 getSettings 强制回 main 拉全量真设置
    //（票面处置「重连完成后失效缓存并重新 getSettings」）；forceRefresh 恢复路径保留。
    // #165 S1：缺省健康优先（健康进程点击重连不杀进程）；{forceRestart:true}=
    // 显式「设置已变更需重启拿新 env」路径（模型切换，S2 设置权威快照后退役）。
    const receipt = await window.dsGui.reconnectRuntime(options)
    // #165 S1：记录运行时进程代数（健康重连不变代；重启后换代）。
    if (typeof receipt.generation === 'number') this.runtimeGen = receipt.generation
    this.invalidateSettings()
    return receipt
  }

  /** 最近一次回执携带的运行时进程代数（未知=null；#165 S1 时间点归属关联用）。 */
  runtimeGeneration(): number | null {
    return this.runtimeGen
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
