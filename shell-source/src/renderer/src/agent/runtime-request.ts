type RuntimeReply = Awaited<ReturnType<Window['dsGui']['runtimeRequest']>>
export type StepUpPrompt = { handled: boolean; complete: (allowed: boolean) => void }
let pending: Promise<boolean> | null = null

export async function ensureStepUp(): Promise<boolean> {
  const response = await window.dsGui.runtimeRequest('/v1/dsh/plugin-api/api/juscite-workspace/access/status', 'GET')
  const state = JSON.parse(response.body) as { enabled?: boolean; authenticated?: boolean; stepUp?: boolean; ok?: boolean }
  if (!response.ok || state.ok !== true) throw new Error('无法核实访问保护状态，请稍后重试。')
  if (!state.enabled || state.stepUp) return true
  if (!state.authenticated) return false
  pending ??= new Promise<boolean>(resolve => {
    const detail: StepUpPrompt = { handled: false, complete: resolve }
    window.dispatchEvent(new CustomEvent<StepUpPrompt>('juscite:step-up-required', { detail }))
    if (!detail.handled) resolve(false)
  }).finally(() => { pending = null })
  return pending
}

export async function requestRuntime(path: string, method?: string, body?: string): Promise<RuntimeReply> {
  const send = (): Promise<RuntimeReply> => {
    if (body === undefined) return method === undefined ? window.dsGui.runtimeRequest(path) : window.dsGui.runtimeRequest(path, method)
    return window.dsGui.runtimeRequest(path, method, body)
  }
  const response = await send()
  if (response.status !== 403) return response
  let error: unknown
  try { error = JSON.parse(response.body) } catch { return response }
  if (!(error && typeof error === 'object' && 'error' in error && error.error === 'access_step_up_required')) return response
  return await ensureStepUp() ? send() : response
}

declare global { interface Window { jusciteRuntimeRequest?: typeof requestRuntime; jusciteEnsureStepUp?: typeof ensureStepUp } }
export function installRuntimeAccess(): void { window.jusciteRuntimeRequest = requestRuntime; window.jusciteEnsureStepUp = ensureStepUp }
