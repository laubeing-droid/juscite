/**
 * Minimal client for the runtime's internal HTTP face (used by the MCP
 * executor tools). The runtime URL/token come from JUSCITE_RUNTIME_URL/
 * JUSCITE_RUNTIME_TOKEN（serve-entry 注入）；旧内核 opencode.json mcp 写入面
 * （opencode-runtime.ts writeConfig）已随 #165 S2 清退退役。
 *
 * #165 S3 注记（方案 §3.3「处理 runtime-face.ts:6 的导入时配置捕获」）：URL/
 * TOKEN 改为**请求期惰性读取**——旧实现 `export const RUNTIME_URL =
 * process.env.JUSCITE_RUNTIME_URL ?? ''` 在 import 时固化环境值；执行臂被
 * 提炼进 runtime 进程内应用（pi-tool-catalog）后，serve-entry 在 listen 回调
 * 才注入真实绑定端口（--port 0/备用端口态导入期值为空），固化读取会永久空。
 * 惰性读取对 stdio 执行进程零变化（env 在 spawn 前已置，调用期=导入期同值）。
 */

import { requestCredentials } from '../server/request-context.js';

/** 实际 runtime 回环基址（请求期读 env；serve-entry listen 回调注入）。 */
export function runtimeUrl(): string {
  return process.env.JUSCITE_RUNTIME_URL ?? '';
}

/** 实际回环授权 token（请求期读 env；serve-entry 仅临时 token 态注入）。 */
export function runtimeToken(): string {
  return process.env.JUSCITE_RUNTIME_TOKEN ?? '';
}

export interface RuntimeFetchInit {
  method?: string;
  body?: unknown;
  timeoutMs?: number;
  /** #165 S3：调用方信号透传（取消贯通；回环 fetch 与上游同生共死）。 */
  signal?: AbortSignal;
}

function authHeaders(): Record<string, string> {
  const token = runtimeToken();
  const cookie = requestCredentials.getStore()?.cookie;
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (cookie) headers.cookie = cookie;
  return headers;
}

function runtimeTarget(path: string): URL {
  const target = new URL(`${runtimeUrl()}${path}`);
  if (target.protocol !== 'http:' || target.username || target.password || !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)) {
    throw new Error('runtime_loopback_required: credentials can only be sent to the local runtime');
  }
  return target;
}

export async function runtimeFetch(path: string, init: RuntimeFetchInit = {}): Promise<{ status: number; body: any }> {
  const res = await fetch(runtimeTarget(path), {
    redirect: 'error',
    method: init.method ?? 'GET',
    headers: {
      ...authHeaders(),
      ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    signal: init.signal ?? AbortSignal.timeout(init.timeoutMs ?? 20_000),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

/** A7 user-input park bound: the turn hard cap + 60s client margin (the park
 * has no idle TTL; the renderer form waits indefinitely). */
export const USER_INPUT_ASK_TIMEOUT_MS = (Number(process.env.JUSCITE_TURN_HARD_CAP_MS) || 30 * 60_000) + 60_000;

/** Park a structured question on the runtime user-input gate. */
export async function runtimeUserInputAsk(body: Record<string, unknown>): Promise<{ status: number; body: any }> {
  const res = await fetch(runtimeTarget('/v1/runtime/user-inputs/ask'), {
    redirect: 'error',
    method: 'POST',
    headers: {
      ...authHeaders(),
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(USER_INPUT_ASK_TIMEOUT_MS),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
