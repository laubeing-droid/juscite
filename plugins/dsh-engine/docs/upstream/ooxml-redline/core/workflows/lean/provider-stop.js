// 来源：ooxml-redline ooxmlRedline/lib/provider-stop.ts（GPL-3.0，20261206 克隆）语义。
// provider/setup 失败只按传输/模型可用性分类，不作法律否定；Continue 在修复设置后可续跑。
export const PROVIDER_STOP_MESSAGES = {
  auth: "The model provider refused authentication. Check the model settings, then Continue.",
  unavailable: "The selected model is not available. Choose an enabled model in Settings, then Continue.",
  timeout: "The model provider timed out before returning a reply. Continue when the provider is available.",
  network: "The model provider could not be reached. Check the connection, then Continue.",
  failed: "The model provider failed before completing the step. Continue when the provider is available.",
}

export function providerStopKind(error) {
  const message = String(error?.message ?? error ?? "").toLowerCase()
  const code = String(error?.code ?? "").toLowerCase()
  const status = Number(error?.status || /http[ :]+(\d\d\d)/.exec(message)?.[1] || 0)
  if (status === 401 || status === 403 || /unauthori[sz]ed|authentication|invalid api key|auth_failed/.test(message) || code === "auth") return "auth"
  if (/model_unavailable|model unavailable|model not found|unsupported model|unsupported_protocol|structured_output_unavailable|no model/.test(message) || code === "model_unavailable") return "unavailable"
  if (status === 408 || status === 504 || /timed? ?out|timeout|etimedout/.test(message) || code === "timeout") return "timeout"
  if (status >= 500 || /econnrefused|econnreset|enotfound|fetch failed|network|provider_network|provider_http_5/.test(message) || code === "network") return "network"
  if (status === 429 || /rate.?limit/.test(message)) return "unavailable"
  if (error?.provider === true || code === "provider_error" || /provider|model failed|turn failed/.test(message)) return "failed"
  return "failed"
}
