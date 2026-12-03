/** Process-owned fetch adapter: M21 remains the only policy authority. */
export function installOutboundFetchGate(assertAllowed: (domain: string) => void): () => void {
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
    }
    return original(input, init);
  };
  return () => { globalThis.fetch = original; };
}
