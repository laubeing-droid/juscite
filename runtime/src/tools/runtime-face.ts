/**
 * Minimal client for the runtime's internal HTTP face (used by the MCP
 * executor tools). The runtime URL/token come from the opencode.json mcp
 * entry the delegate writes (opencode-runtime.ts writeConfig).
 */
export const RUNTIME_URL = process.env.JUSCITE_RUNTIME_URL ?? '';
export const RUNTIME_TOKEN = process.env.JUSCITE_RUNTIME_TOKEN ?? '';

export interface RuntimeFetchInit {
  method?: string;
  body?: unknown;
  timeoutMs?: number;
}

export async function runtimeFetch(path: string, init: RuntimeFetchInit = {}): Promise<{ status: number; body: any }> {
  const res = await fetch(`${RUNTIME_URL}${path}`, {
    method: init.method ?? 'GET',
    headers: {
      ...(RUNTIME_TOKEN ? { authorization: `Bearer ${RUNTIME_TOKEN}` } : {}),
      ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(init.timeoutMs ?? 20_000),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

/** A7 user-input park bound: the turn hard cap + 60s client margin (the park
 * has no idle TTL; the renderer form waits indefinitely). */
export const USER_INPUT_ASK_TIMEOUT_MS = (Number(process.env.JUSCITE_TURN_HARD_CAP_MS) || 30 * 60_000) + 60_000;

/** Park a structured question on the runtime user-input gate. */
export async function runtimeUserInputAsk(body: Record<string, unknown>): Promise<{ status: number; body: any }> {
  const res = await fetch(`${RUNTIME_URL}/v1/runtime/user-inputs/ask`, {
    method: 'POST',
    headers: {
      ...(RUNTIME_TOKEN ? { authorization: `Bearer ${RUNTIME_TOKEN}` } : {}),
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(USER_INPUT_ASK_TIMEOUT_MS),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
