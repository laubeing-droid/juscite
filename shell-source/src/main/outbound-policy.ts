import type { RuntimeSupervisor } from './runtime-client.js';
import type { Session } from 'electron';

/** Native network consumers ask the existing runtime gate; no second policy copy. */
export async function assertRuntimeOutbound(runtime: Pick<RuntimeSupervisor, 'request'>, target: string): Promise<void> {
  const url = new URL(target);
  if (!['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol)
    || ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return;
  const response = await runtime.request('/v1/juscite.airplane.gate/outbound-check', 'POST', JSON.stringify({ domain: 'desktop:' + url.hostname }));
  if (!response.ok) throw new Error(response.status === 403 ? '隐私保护已开启，此联网请求未发送。' : '无法确认隐私保护状态，此联网请求未发送。');
  if (JSON.parse(response.body)?.allowed !== true) throw new Error('无法确认联网许可，此请求未发送。');
}

const sessions = new WeakSet<Session>();
export function installSessionOutboundGate(target: Session, runtime: Pick<RuntimeSupervisor, 'request'>, onRefusal: (error: unknown) => void): void {
  if (sessions.has(target)) return;
  sessions.add(target);
  target.webRequest.onBeforeRequest((details, callback) => {
    void assertRuntimeOutbound(runtime, details.url).then(() => callback({ cancel: false }), error => {
      onRefusal(error); callback({ cancel: true });
    });
  });
}
