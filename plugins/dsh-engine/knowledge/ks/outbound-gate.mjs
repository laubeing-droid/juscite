/** Host-owned shim: vendored KS fetches consult the live parent M21 authority over IPC. */
import { randomUUID } from 'node:crypto';

const pending = new Map(), transport = globalThis.fetch;
process.on('message', message => {
  if (message?.type !== 'juscite-outbound-result') return;
  const request = pending.get(message.id);
  if (!request) return;
  pending.delete(message.id); clearTimeout(request.timer);
  message.allowed === true ? request.resolve() : request.reject(new Error('privacy_outbound_blocked'));
});
process.on('disconnect', () => {
  for (const request of pending.values()) { clearTimeout(request.timer); request.reject(new Error('privacy_outbound_policy_unavailable')); }
  pending.clear();
});
globalThis.fetch = async (input, options) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (!['http:', 'https:'].includes(url.protocol)) return transport(input, options);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    await new Promise((resolve, reject) => {
      if (!process.connected || !process.send) return reject(new Error('privacy_outbound_policy_unavailable'));
      const id = randomUUID(), timer = setTimeout(() => { pending.delete(id); reject(new Error('privacy_outbound_policy_unavailable')); }, 5000);
      pending.set(id, { resolve, reject, timer });
      process.send({ type: 'juscite-outbound-check', id, domain: 'knowledge:' + url.hostname }, error => {
        if (error && pending.delete(id)) { clearTimeout(timer); reject(new Error('privacy_outbound_policy_unavailable')); }
      });
    });
  }
  const redirect = options?.redirect ?? (input instanceof Request ? input.redirect : undefined);
  return transport(input, { ...options, redirect: redirect === 'manual' ? 'manual' : 'error' });
};
