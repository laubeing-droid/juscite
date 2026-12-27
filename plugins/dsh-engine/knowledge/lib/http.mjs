/**
 * Shared HTTP response, JSON body parsing, route guard, and loopback
 * business-API request helpers for knowledge + memory host routes.
 */

import { MemoryScopeError } from '../memory/scopes.js';

export function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export function guardRoute(handler, { defaultCode = 'invalid_request', statusOf } = {}) {
  return async (request) => {
    try {
      return await handler(request);
    } catch (error) {
      const status = statusOf
        ? statusOf(error)
        : (error instanceof MemoryScopeError || typeof error?.status === 'number' ? error.status : 400);
      const code = typeof error?.code === 'string' ? error.code : defaultCode;
      return json({ ok: false, code, error: error instanceof Error ? error.message : String(error) }, status);
    }
  };
}

export async function readBody(request, { allowEmpty = false } = {}) {
  let parsed = null;
  if (allowEmpty) {
    const text = await request.text();
    if (!text.trim()) return {};
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new MemoryScopeError('invalid_argument', '请求体必须是 JSON', 400);
    }
  } else {
    try {
      parsed = await request.json();
    } catch {
      throw new MemoryScopeError('invalid_argument', '请求体必须是 JSON', 400);
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new MemoryScopeError('invalid_argument', '请求体必须是 JSON 对象', 400);
  }
  return parsed;
}

export async function localBusinessRequest(path, body, requestHeaders, signal, { timeoutMs = 3000 } = {}) {
  if (!process.env.JUSCITE_RUNTIME_URL) {
    throw new MemoryScopeError('dependency_unavailable', '本机业务接口未接通', 503);
  }
  const url = new URL(path, process.env.JUSCITE_RUNTIME_URL);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') {
    throw new MemoryScopeError('dependency_unavailable', '业务请求仅允许本机127.0.0.1', 503);
  }
  const headers = { 'content-type': 'application/json' };
  const cookie = new Headers(requestHeaders ?? undefined).get('cookie');
  if (cookie) headers.cookie = cookie;
  if (process.env.JUSCITE_RUNTIME_TOKEN) headers.authorization = `Bearer ${process.env.JUSCITE_RUNTIME_TOKEN}`;
  const timeout = timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined;
  const reqSignal = signal && timeout ? AbortSignal.any([signal, timeout]) : (signal ?? timeout);
  let response;
  try {
    response = await fetch(url, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: reqSignal,
      redirect: 'error',
    });
  } catch (error) {
    throw new MemoryScopeError('dependency_unavailable', `本机业务请求失败（${error instanceof Error ? error.message : String(error)}）`, 503);
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new MemoryScopeError(result.code || 'dependency_unavailable', result.error || result.message || `HTTP ${response.status}`, response.status);
  }
  return result;
}

export async function verifyCaseExists(caseId, requestHeaders, signal) {
  try {
    return await localBusinessRequest(
      '/api/juscite-cases/workbench/case?id=' + encodeURIComponent(String(caseId)),
      undefined,
      requestHeaders,
      signal,
    );
  } catch (error) {
    if (error instanceof MemoryScopeError && error.status !== 503) {
      throw new MemoryScopeError('case_not_found', `绑定失败：案件不存在或不可读（HTTP ${error.status}）`, 404);
    }
    throw error;
  }
}
