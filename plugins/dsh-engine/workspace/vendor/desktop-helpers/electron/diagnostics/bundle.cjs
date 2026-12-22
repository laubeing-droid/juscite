"use strict";

const { OFFLINE_DIAGNOSTIC_SUMMARY } = require("./offline-qr.cjs");
const { sanitizeRequestId, sanitizeRoute } = require("./redaction.cjs");

const MAX_DURATION_MS = 24 * 60 * 60 * 1000;

function eventDuration(event) {
  const durationMs = event?.durationMs;
  if (Number.isInteger(durationMs) && durationMs >= 0 && durationMs <= MAX_DURATION_MS) {
    return durationMs;
  }
  const contextDurationMs = event?.context?.durationMs;
  return Number.isInteger(contextDurationMs) && contextDurationMs >= 0 && contextDurationMs <= MAX_DURATION_MS
    ? contextDurationMs
    : null;
}

function eventForBundle(event) {
  const context = event.context || {};
  return {
    errorId: event.errorId,
    category: event.category,
    source: event.source || null,
    code: event.code,
    fingerprint: event.fingerprint,
    severity: event.severity,
    createdAtMs: event.createdAtMs,
    occurredAt: event.occurredAt,
    route: sanitizeRoute(event.route) || sanitizeRoute(context.route) || null,
    requestId: sanitizeRequestId(event.requestId) || sanitizeRequestId(context.requestId) || null,
    httpStatus: event.httpStatus || context.httpStatus || null,
    updateFailureReason: context.updateFailureReason || null,
    updateUrl: context.updateUrl || null,
    durationMs: eventDuration(event),
    coreVersion: context.coreVersion || null,
    bridgeVersion: context.bridgeVersion || null,
    webVersion: context.webVersion || null,
    platform: context.platform || null,
  };
}

function buildDiagnosticBundle({ snapshot, reportContext, system }) {
  return {
    schemaVersion: 1,
    generatedAtMs: Date.now(),
    retentionDays: snapshot.retentionDays,
    app: {
      appVersion: reportContext.appVersion,
      bridgeVersion: reportContext.bridgeVersion,
      environment: reportContext.environment,
      platform: reportContext.platform,
      osVersion: system.osVersion,
      architecture: system.architecture,
    },
    lastFault: snapshot.lastFault ? eventForBundle(snapshot.lastFault) : null,
    entries: snapshot.entries.map(eventForBundle),
  };
}

const NETWORK_FAILURE_CONTEXT_WINDOW_MS = 15 * 60 * 1000;
const NETWORK_FAILURE_SOURCES = new Set([
  "api.request",
  "client-crash.upload",
  "frontend-load",
  "network.request",
  "network.status",
]);

function isNetworkFailure(entry) {
  return entry?.category === "network" || NETWORK_FAILURE_SOURCES.has(entry?.source);
}

function projectNetworkFailure(entry) {
  return {
    code: entry.code,
    status: entry.httpStatus || entry.context?.httpStatus || null,
  };
}

function recentNetworkFailure(entries, event) {
  if (isNetworkFailure(event)) {
    return projectNetworkFailure(event);
  }

  const eventTime = Number(event?.createdAtMs);
  if (!Number.isFinite(eventTime)) {
    return null;
  }

  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (!isNetworkFailure(entry)) continue;
    const elapsedMs = eventTime - Number(entry.createdAtMs);
    if (elapsedMs < 0 || elapsedMs > NETWORK_FAILURE_CONTEXT_WINDOW_MS) continue;
    return projectNetworkFailure(entry);
  }
  return null;
}

function buildOfflineDiagnostic({ event, snapshot, reportContext, route, online, dns }) {
  const safeRoute = sanitizeRoute(route) || sanitizeRoute(event.route) || sanitizeRoute(event.context?.route) || null;
  const payload = {
    v: 1,
    id: event.errorId,
    t: event.occurredAt,
    c: event.code,
    f: event.fingerprint,
    s: event.severity,
    p: reportContext.platform,
    cv: reportContext.appVersion,
    bv: reportContext.bridgeVersion,
    m: OFFLINE_DIAGNOSTIC_SUMMARY,
  };
  if (safeRoute) payload.r = safeRoute;
  if (event.httpStatus || event.context?.httpStatus) payload.hs = event.httpStatus || event.context?.httpStatus;
  const durationMs = eventDuration(event);
  if (durationMs != null) payload.tm = durationMs;
  if (typeof online === "boolean" || typeof dns === "boolean") {
    payload.n = {};
    if (typeof online === "boolean") payload.n.o = online ? 1 : 0;
    if (typeof dns === "boolean") payload.n.d = dns ? 1 : 0;
  }
  const networkFailure = recentNetworkFailure(snapshot.entries, event);
  if (networkFailure) payload.nf = networkFailure;

  const lines = [
    "desktop-helpers阅卷离线诊断信息",
    `故障编号：${payload.id}`,
    `发生时间：${payload.t}`,
    `错误代码：${payload.c}`,
    `错误指纹：${payload.f}`,
    `客户端版本：${payload.cv}`,
    `Bridge 版本：${payload.bv}`,
    `运行平台：${payload.p}`,
  ];
  if (payload.r) lines.push(`页面路由：${payload.r}`);
  if (payload.hs) lines.push(`HTTP 状态：${payload.hs}`);
  if (payload.tm != null) lines.push(`阶段耗时：${payload.tm}ms`);
  if (payload.n) {
    if (Object.hasOwn(payload.n, "o")) lines.push(`浏览器网络：${payload.n.o ? "在线" : "离线"}`);
    if (Object.hasOwn(payload.n, "d")) lines.push(`服务域名解析：${payload.n.d ? "正常" : "失败"}`);
  }
  if (payload.nf) {
    lines.push(
      `最近网络故障：${payload.nf.code}${payload.nf.status ? `（HTTP ${payload.nf.status}）` : ""}`,
    );
  }
  lines.push(`错误摘要：${payload.m}`);

  return { payload, summaryText: lines.join("\n") };
}

module.exports = {
  buildDiagnosticBundle,
  buildOfflineDiagnostic,
  recentNetworkFailure,
};
