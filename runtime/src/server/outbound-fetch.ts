/** Process-owned fetch adapter: M21 remains the only policy authority.
 * P01-W05（A0591）：远端 HTTP 分支把调用者 signal（Request.signal 或 init.signal）
 * 与飞行模式闸的当前网络信号用 AbortSignal.any 组合——开闸同步中止在途请求；
 * 原始 Request 各字段直接透传（不把 Request 转 URL 丢 body/method）；
 * loopback 例外与 redirect:'error' 收敛保持不变。 */
export type AirplaneSignalGetter = () => AbortSignal | undefined;

export function installOutboundFetchGate(assertAllowed: (domain: string) => void, airplaneSignal?: AirplaneSignalGetter): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (['http:', 'https:'].includes(url.protocol)) {
      if (['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
        // A private loopback request must not follow a redirect into the network.
        const redirect = init?.redirect ?? (input instanceof Request ? input.redirect : undefined);
        return original(input, { ...init, redirect: redirect === 'manual' ? 'manual' : 'error' });
      }
      assertAllowed('runtime-fetch:' + url.hostname);
      // A0591：仅真正远端 HTTP 组合当前网络信号；init.signal 优先，Request.signal
      // 兜底；调用者未带信号时只挂网络信号。Request 对象本体照传（body/method 不丢）。
      const network = airplaneSignal?.();
      const caller = init?.signal ?? (input instanceof Request && !(init && 'signal' in init) ? input.signal : undefined);
      if (network) {
        const combined = caller ? AbortSignal.any([caller, network]) : network;
        return original(input, { ...init, signal: combined });
      }
    }
    return original(input, init);
  };
  return () => { globalThis.fetch = original; };
}
