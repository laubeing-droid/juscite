/**
 * P13-W21 意图路由服务与路由挂载（独立实现；见 PROVENANCE.md）。
 *
 * 挂载两条 exact 路由（经本文件 ctx.connection.fetch.register，宿主唯一注册）：
 *   POST /api/juscite-cases/intent/route  —— 仅 explicit===true 时识别；
 *        先跑 AccessRef 六意图规则段（general 不调模型），非 general 时调真实
 *        ctx.modelText.complete（10 分钟上限、可取消、独立请求 ID、飞行闸优先），
 *        再按 0.6 阈值 + 能力映射返回建议（仅建议，不执行任何写入）。
 *   POST /api/juscite-cases/intent/cancel —— 按 requestId 取消在途识别。
 */
import { randomUUID } from 'node:crypto';
import { routeIntent } from './intent-router.js';
import { detectChatIntent, intentAdvice } from './intent-catalog.js';
import { mapTaskType } from './capability-map.js';
import { createPiLlmClient, INTENT_MODEL_TIMEOUT_MS } from './pi-llm-client.js';
import { businessRequest } from '../../../leads.js';

const MAX_TEXT_LENGTH = 2000;
const MAX_REQUEST_ID_LENGTH = 120;
const FINANCIAL_UNAVAILABLE = Object.freeze({
  available: false, entry: null, note: '当前案件未启用或没有已导入流水数据，保持自由对话', slotKey: null,
});

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

const withFreeformPhrase = (reason) => {
  const value = String(reason || '保持自由对话');
  return value.includes('保持自由对话') ? value : `${value}，保持自由对话`;
};

const isAbortedError = (error, signal) =>
  signal?.aborted === true || error?.name === 'AbortError' || error?.code === 'user_cancelled' || error?.code === 'model_text_aborted';

export function createIntentService({ ctx, registry, modelText = ctx?.modelText } = {}) {
  const flights = new Map();

  async function checkFinancialAvailability({ caseId, headers = {}, signal } = {}) {
    if (typeof caseId !== 'string' || caseId.trim() === '') {
      return { available: false, reason: '未选择当前案件，未推荐流水入口，保持自由对话', rows: 0 };
    }
    const id = caseId.trim();
    if (registry?.access?.must) {
      try {
        await registry.access.must(id, 'view');
      } catch (error) {
        if (isAbortedError(error, signal)) throw error;
        return { available: false, reason: '当前案件不可见，未推荐流水入口，保持自由对话', rows: 0 };
      }
    }
    try {
      const result = await businessRequest(
        '/v1/dsh/plugin-api/api/juscite-calc/bank/txns?caseId=' + encodeURIComponent(id),
        undefined,
        headers,
        signal,
      );
      const rows = Array.isArray(result?.items) ? result.items.length : 0;
      if (rows === 0) return { available: false, reason: '当前案件没有已导入的流水数据，保持自由对话', rows: 0 };
      return { available: true, reason: '', rows };
    } catch (error) {
      if (isAbortedError(error, signal)) throw error;
      return {
        available: false,
        reason: '流水数据入口暂不可用，保持自由对话' + (error?.message ? `：${error.message}` : ''),
        rows: 0,
      };
    }
  }

  function freeformPayload({ reason, intent = 'general', advice = intentAdvice(intent), taskType = 'freeform_chat', confidence = 0.3, contextScope = [], capability = undefined, requestId = undefined, extra = {} }) {
    const message = withFreeformPhrase(reason);
    const cap = capability || { available: false, entry: null, note: message, slotKey: null };
    return {
      ok: true,
      mode: 'freeform',
      intent,
      advice,
      taskType,
      confidence,
      contextScope,
      reason: message,
      note: cap.note || message,
      entry: null,
      capability: cap,
      ...(requestId ? { requestId } : {}),
      ...extra,
    };
  }

  function cancelledPayload({ requestId, intent = 'general', advice = intentAdvice(intent) }) {
    return freeformPayload({
      reason: '识别已取消，保持自由对话',
      intent,
      advice,
      confidence: 0,
      requestId,
      extra: { cancelled: true },
    });
  }

  async function handleRecheck(body, request) {
    const caseId = typeof body.caseId === 'string' ? body.caseId.trim() : '';
    const requestId = typeof body.requestId === 'string' && body.requestId.trim() && body.requestId.trim().length <= MAX_REQUEST_ID_LENGTH
      ? body.requestId.trim()
      : randomUUID();
    if (request.signal?.aborted) return cancelledPayload({ requestId, intent: 'search' });
    const state = await checkFinancialAvailability({
      caseId,
      headers: ctx?.connection?.requestHeaders?.() ?? {},
      signal: request.signal,
    });
    if (request.signal?.aborted) return cancelledPayload({ requestId, intent: 'search' });
    if (!state.available) {
      return freeformPayload({
        reason: state.reason,
        intent: 'search',
        taskType: 'financial_query',
        confidence: 0.3,
        contextScope: [],
        capability: { ...FINANCIAL_UNAVAILABLE, note: state.reason },
        requestId,
        extra: { caseId, recheck: true },
      });
    }
    const capability = mapTaskType('financial_query', { financialAvailable: true });
    return {
      ok: true,
      mode: 'routed',
      intent: 'search',
      advice: intentAdvice('search'),
      taskType: 'financial_query',
      confidence: typeof body.confidence === 'number' && Number.isFinite(body.confidence) ? body.confidence : 0.9,
      contextScope: ['case', 'conversationHistory'],
      reason: '流水数据复核通过，仍可走现案件流水入口',
      note: capability.note,
      entry: capability.entry,
      capability,
      requestId,
      caseId,
      recheck: true,
    };
  }

  async function handleRoute(body, request) {
    if (typeof body.text !== 'string') {
      return { status: 400, payload: { ok: false, code: 'validation_error', error: '请提供任务请求文本（text 须为字符串）' } };
    }
    if (body.text.length > MAX_TEXT_LENGTH) {
      return { status: 400, payload: { ok: false, code: 'validation_error', error: `任务请求文本不能超过 ${MAX_TEXT_LENGTH} 字符` } };
    }
    let requestId = randomUUID();
    if (body.requestId !== undefined) {
      if (typeof body.requestId !== 'string' || body.requestId.trim() === '' || body.requestId.trim().length > MAX_REQUEST_ID_LENGTH) {
        return { status: 400, payload: { ok: false, code: 'validation_error', error: 'requestId 须为不超过 120 字符的非空字符串' } };
      }
      requestId = body.requestId.trim();
    }
    if (body.explicit !== true) {
      return freeformPayload({
        reason: '仅对明确请求做识别，普通聊天不预分类',
        intent: 'general',
        requestId,
      });
    }
    const text = body.text;
    if (text.trim() === '') {
      return freeformPayload({ reason: '用户消息为空，保持自由对话', intent: 'general', requestId });
    }
    if (body.recheck === true && body.taskType === 'financial_query') {
      return handleRecheck({ ...body, requestId }, request);
    }
    const hasActiveInterview = body.hasActiveInterview === true;
    const caseId = typeof body.caseId === 'string' ? body.caseId.trim() : '';
    const model = typeof body.model === 'string' ? body.model.trim() : '';
    const intent = detectChatIntent(text, { hasActiveInterview }).type;
    const advice = intentAdvice(intent);
    if (intent === 'general') {
      return freeformPayload({
        reason: '规则段判为普通对话，保持自由对话',
        intent,
        advice,
        requestId,
      });
    }
    if (!model) {
      return freeformPayload({
        reason: '未指定具体模型，保持自由对话',
        intent,
        advice,
        requestId,
      });
    }
    if (flights.has(requestId)) {
      return { status: 409, payload: { ok: false, code: 'request_conflict', error: '相同 requestId 的识别仍在进行中' } };
    }
    const controller = new AbortController();
    const signal = AbortSignal.any([request.signal, controller.signal]);
    const flight = { requestId, controller, signal, startedAt: Date.now(), model };
    flights.set(requestId, flight);
    try {
      try {
        if (typeof ctx?.connection?.assertOutbound !== 'function') throw Object.assign(new Error('outbound policy unavailable'), { code: 'outbound_policy_unavailable' });
        await ctx.connection.assertOutbound('pi-model-provider');
      } catch (error) {
        if (signal.aborted) return cancelledPayload({ requestId, intent, advice });
        return freeformPayload({
          reason: '飞行模式或出站策略已阻止模型调用，保持自由对话',
          intent,
          advice,
          requestId,
          extra: { offline: true, offlineReason: error?.message || String(error) },
        });
      }
      if (signal.aborted) return cancelledPayload({ requestId, intent, advice });
      const financial = { available: false, reason: '' };
      const checkFinancialData = async () => {
        const state = await checkFinancialAvailability({
          caseId,
          headers: ctx?.connection?.requestHeaders?.() ?? {},
          signal,
        });
        financial.available = state.available === true;
        financial.reason = state.reason || '';
        return financial.available;
      };
      const llmClient = createPiLlmClient({
        modelText,
        model,
        signal,
        timeoutMs: INTENT_MODEL_TIMEOUT_MS,
      });
      const routed = await routeIntent({ message: text, model, caseId, checkFinancialData }, llmClient);
      if (signal.aborted) return cancelledPayload({ requestId, intent, advice });
      if (routed.taskType === 'freeform_chat') {
        return freeformPayload({
          reason: routed.reason || '保持自由对话',
          intent,
          advice,
          taskType: 'freeform_chat',
          confidence: typeof routed.confidence === 'number' ? routed.confidence : 0.3,
          contextScope: Array.isArray(routed.contextScope) ? routed.contextScope : [],
          requestId,
        });
      }
      let capability;
      if (routed.taskType === 'financial_query') {
        if (!financial.available) {
          capability = { ...FINANCIAL_UNAVAILABLE, note: financial.reason || FINANCIAL_UNAVAILABLE.note };
        } else {
          capability = mapTaskType('financial_query', { financialAvailable: true });
        }
      } else {
        capability = mapTaskType(routed.taskType, {});
      }
      const base = {
        ok: true,
        intent,
        advice,
        taskType: routed.taskType,
        confidence: routed.confidence,
        contextScope: routed.contextScope,
        requestId,
        ...(caseId ? { caseId } : {}),
      };
      if (capability.available) {
        return {
          ...base,
          mode: 'routed',
          reason: routed.reason || capability.note,
          note: capability.note,
          entry: capability.entry,
          capability,
        };
      }
      return freeformPayload({
        reason: capability.note || '本机未安装对应执行能力，保持自由对话',
        intent,
        advice,
        taskType: routed.taskType,
        confidence: routed.confidence,
        contextScope: routed.contextScope,
        capability,
        requestId,
        extra: caseId ? { caseId } : {},
      });
    } finally {
      flights.delete(requestId);
    }
  }

  async function runRoute(body, request) {
    const run = () => handleRoute(body, request);
    if (typeof registry?.access?.asActor === 'function') return registry.access.asActor(request.signal, run);
    return run();
  }

  function cancel(requestId) {
    const flight = flights.get(requestId);
    if (!flight) return { ok: true, cancelled: false, requestId };
    flight.controller.abort(Object.assign(new Error('user_cancelled'), { code: 'user_cancelled' }));
    return { ok: true, cancelled: true, requestId };
  }

  function dispose() {
    for (const flight of flights.values()) {
      try {
        flight.controller.abort(Object.assign(new Error('plugin_disposed'), { code: 'user_cancelled' }));
      } catch { /* already aborted */ }
    }
    flights.clear();
  }

  return {
    checkFinancialAvailability,
    runRoute,
    cancel,
    dispose,
    activeRequests: () => [...flights.keys()],
  };
}

/**
 * 挂载 POST /api/juscite-cases/intent/route 与 /intent/cancel。
 * @param {object} ctx - host context（需 inject connection/modelText）。
 * @param {{ registry?: object }} [deps]
 */
export function mountIntentRoutes(ctx, { registry } = {}) {
  const service = createIntentService({ ctx, registry, modelText: ctx?.modelText });
  const send = (value) => (value && typeof value === 'object' && typeof value.status === 'number' && value.payload !== undefined
    ? json(value.payload, value.status)
    : json(value, 200));
  const register = (path, handler) => ctx.effect(() => ctx.connection.fetch.register({
    path: `/api/juscite-cases${path}`,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      try {
        return send(await handler(request));
      } catch (error) {
        if (isAbortedError(error, request.signal)) {
          return json({
            ok: true, mode: 'freeform', cancelled: true, intent: 'general', taskType: 'freeform_chat',
            confidence: 0, contextScope: [], reason: '识别已取消，保持自由对话', entry: null,
          }, 200);
        }
        const status = Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599 ? error.status : 500;
        return json({ ok: false, code: error?.code || 'internal_error', error: error?.message || String(error) }, status);
      }
    },
  }), `juscite-cases: /api/juscite-cases${path}`);

  register('/intent/route', async (request) => {
    let body;
    try {
      body = await request.json();
    } catch {
      return { status: 400, payload: { ok: false, code: 'validation_error', error: 'JSON请求格式错误，请重新提交' } };
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return { status: 400, payload: { ok: false, code: 'validation_error', error: '请提交 JSON 对象' } };
    }
    return service.runRoute(body, request);
  });

  register('/intent/cancel', async (request) => {
    let body;
    try {
      body = await request.json();
    } catch {
      return { status: 400, payload: { ok: false, code: 'validation_error', error: 'JSON请求格式错误，请重新提交' } };
    }
    if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.requestId !== 'string' || body.requestId.trim() === '') {
      return { status: 400, payload: { ok: false, code: 'validation_error', error: '缺少 requestId' } };
    }
    return service.cancel(body.requestId.trim());
  });

  ctx.effect(() => () => service.dispose(), 'juscite-cases: intent-route cancel inflight');
  return service;
}

export const INTENT_ROUTE_PATHS = Object.freeze([
  '/api/juscite-cases/intent/route',
  '/api/juscite-cases/intent/cancel',
]);
