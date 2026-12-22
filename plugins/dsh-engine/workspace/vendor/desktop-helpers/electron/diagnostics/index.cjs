"use strict";

const crypto = require("node:crypto");
const dns = require("node:dns");
const os = require("node:os");
const { buildDiagnosticBundle, buildOfflineDiagnostic } = require("./bundle.cjs");
const { DEFAULT_RETENTION_DAYS, DiagnosticJournal } = require("./journal.cjs");
const { createOfflineQr } = require("./offline-qr.cjs");
const {
  diagnosticFingerprint,
  normalizeDuration,
  normalizeHttpStatus,
  normalizeLine,
  normalizeSeverity,
  sanitizeRequestId,
  sanitizeRoute,
  sanitizeSource,
  sanitizeText,
  sanitizeUpdaterUrl,
} = require("./redaction.cjs");

const MAX_MEMORY_ENTRIES = 200;
const MAX_SNAPSHOT_ENTRIES = 500;
const DEDUPLICATION_WINDOW_MS = 5_000;
const KNOWN_CATEGORIES = new Set(["main", "bridge", "renderer", "network"]);
const KNOWN_SOURCES = new Set([
  "api.request",
  "client-crash.upload",
  "crash-reporter",
  "console.error",
  "frontend-load",
  "main",
  "child-process.gone",
  "network.status",
  "network.request",
  "offline-qr",
  "process.uncaughtException",
  "process.unhandledRejection",
  "renderer.process-gone",
  "renderer.unresponsive",
  "session-recovery",
  "user.diagnostic",
  "updater.request",
  "window.error",
  "window.unhandledrejection",
  "workspace.error-boundary",
]);
const KNOWN_UPDATE_FAILURE_REASONS = new Set([
  "connection",
  "dns",
  "http-status",
  "network",
  "timeout",
  "tls",
]);
const SAFE_CODE_PREFIXES = [
  "API_ERROR_",
  "API_REQUEST_FAILED",
  "BOOTSTRAP_FAILED",
  "BRIDGE_",
  "CAPABILITY_",
  "CHECK_",
  "CHILD_",
  "CLIENT_CRASH_UPLOAD_FAILED",
  "CLIENT_DIAGNOSTIC",
  "CLIPBOARD_",
  "CRASH_REPORTER_",
  "DIAGNOSTIC_",
  "DIAGNOSTICS_",
  "DOWNLOAD_",
  "FILE_",
  "FRONTEND_",
  "GPU_PROCESS_",
  "INSTALL_",
  "INVALID_",
  "NOTIFY_",
  "NETWORK_",
  "OFFLINE_DIAGNOSTIC",
  "ORIGIN_",
  "PDF_",
  "PRELOAD_",
  "READ_",
  "RENDERER_",
  "SAVE_",
  "UNCLEAN_EXIT",
  "UNCAUGHT_EXCEPTION",
  "UNHANDLED_REJECTION",
  "UNKNOWN_DIAGNOSTIC",
  "UPLOAD_",
  "UTILITY_PROCESS_",
  "UPDATER_",
  "USER_",
  "WORKSPACE_",
];

function reportPlatform(platform = process.platform) {
  if (platform === "win32") return "windows";
  if (platform === "darwin") return "mac";
  return "other";
}

function safeCode(value) {
  if (typeof value !== "string" || value.length > 120) return "CLIENT_DIAGNOSTIC";
  const code = value.trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_.-]*$/.test(code)) return "CLIENT_DIAGNOSTIC";
  return SAFE_CODE_PREFIXES.some((prefix) => code === prefix || code.startsWith(prefix))
    ? code
    : "CLIENT_DIAGNOSTIC";
}

function safeCategory(value) {
  return KNOWN_CATEGORIES.has(value) ? value : "bridge";
}

function safeMetadataToken(value, maxLength) {
  if (typeof value !== "string") return null;
  const token = value.trim();
  if (!token || token.length > maxLength || !/^[A-Za-z0-9_.:-]+$/.test(token)) return null;
  return token;
}

function safeVersion(value, fallback = "unknown") {
  if (typeof value !== "string") return fallback;
  const version = value.trim();
  return /^[0-9][A-Za-z0-9._+-]{0,79}$/.test(version) ? version : fallback;
}

function safeDiagnosticSource(value) {
  const source = sanitizeSource(value);
  return source && KNOWN_SOURCES.has(source) ? source : null;
}

function safeUpdateFailureReason(value) {
  return typeof value === "string" && KNOWN_UPDATE_FAILURE_REASONS.has(value)
    ? value
    : null;
}

function errorId() {
  return `E-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
}

function compactFault(event) {
  if (!event) return null;
  return {
    errorId: event.errorId,
    category: event.category,
    source: event.source || undefined,
    code: event.code,
    message: event.message,
    fingerprint: event.fingerprint,
    severity: event.severity,
    createdAtMs: event.createdAtMs,
    occurredAt: event.occurredAt,
    route: sanitizeRoute(event.route) || sanitizeRoute(event.context?.route) || null,
    requestId: sanitizeRequestId(event.requestId) || sanitizeRequestId(event.context?.requestId) || null,
    httpStatus: event.httpStatus || event.context?.httpStatus || null,
    durationMs: event.context?.durationMs ?? null,
  };
}

function safeErrorId(value, fingerprint) {
  if (typeof value === "string" && /^E-[A-F0-9]{8}$/i.test(value)) return value.toUpperCase();
  return `E-${fingerprint.slice(0, 8).toUpperCase()}`;
}

function safeCreatedAt(value) {
  const createdAtMs = Number(value);
  return Number.isSafeInteger(createdAtMs) && createdAtMs >= 0 ? createdAtMs : 0;
}

function safeOccurredAt(value, createdAtMs) {
  if (typeof value === "string" && !Number.isNaN(Date.parse(value))) return new Date(value).toISOString();
  return new Date(createdAtMs).toISOString();
}

function projectStoredEvent(event) {
  const category = safeCategory(event?.category);
  const code = safeCode(event?.code);
  const source = safeDiagnosticSource(event?.source);
  const route = sanitizeRoute(event?.route) || sanitizeRoute(event?.context?.route);
  const requestId = sanitizeRequestId(event?.requestId) || sanitizeRequestId(event?.context?.requestId);
  const httpStatus = normalizeHttpStatus(event?.httpStatus || event?.context?.httpStatus);
  const createdAtMs = safeCreatedAt(event?.createdAtMs);
  const fingerprint = diagnosticFingerprint({
    category,
    code,
    message: [route || "", requestId || "", httpStatus || ""].join("|"),
    stack: null,
  });
  const context = {
    coreVersion: safeVersion(event?.context?.coreVersion, this?.appVersion || "unknown"),
    bridgeVersion: safeVersion(event?.context?.bridgeVersion, this?.bridgeVersion || "unknown"),
    platform: event?.context?.platform === "windows" || event?.context?.platform === "mac" ? event.context.platform : "other",
  };
  const webVersion = safeVersion(event?.context?.webVersion, "");
  const updateUrl = sanitizeUpdaterUrl(event?.context?.updateUrl);
  const updateFailureReason = safeUpdateFailureReason(event?.context?.updateFailureReason);
  const durationMs = normalizeDuration(event?.context?.durationMs);
  const line = normalizeLine(event?.context?.line);
  const column = normalizeLine(event?.context?.column);
  if (route) context.route = route;
  if (requestId) context.requestId = requestId;
  if (webVersion) context.webVersion = webVersion;
  if (updateUrl) context.updateUrl = updateUrl;
  if (updateFailureReason) context.updateFailureReason = updateFailureReason;
  if (httpStatus) context.httpStatus = httpStatus;
  if (durationMs != null) context.durationMs = durationMs;
  if (line != null) context.line = line;
  if (column != null) context.column = column;
  return {
    kind: "event",
    schemaVersion: 1,
    recordId: `${fingerprint}-${createdAtMs}`,
    errorId: safeErrorId(event?.errorId, fingerprint),
    category,
    source: source || undefined,
    code,
    message: `诊断事件：${code}`,
    detail: null,
    stack: null,
    fingerprint,
    severity: normalizeSeverity(event?.severity),
    occurrenceCount: Number.isInteger(event?.occurrenceCount) && event.occurrenceCount > 0 ? event.occurrenceCount : 1,
    createdAtMs,
    occurredAt: safeOccurredAt(event?.occurredAt, createdAtMs),
    route: route || null,
    requestId: requestId || null,
    httpStatus,
    durationMs,
    context,
  };
}

class DiagnosticStore {
  constructor(options = {}) {
    this.appVersion = safeVersion(options.appVersion);
    this.bridgeVersion = safeVersion(options.bridgeVersion);
    this.environment = safeMetadataToken(options.environment, 40) || "unknown";
    this.platform = reportPlatform(options.platform);
    this.frontendUrl = options.frontendUrl || null;
    this.retentionDays = DEFAULT_RETENTION_DAYS;
    this.entries = [];
    this.recentByFingerprint = new Map();
    this.closed = false;
    this.journal = null;
    this.installationId = crypto.randomUUID();

    if (!options.directory) return;
    try {
      this.journal = new DiagnosticJournal(options.directory, options.journalOptions);
      this.journal.initialize();
      const previousSession = this.journal.readActiveSession();
      this.installationId = this.journal.getOrCreateInstallationId();
      this.journal.beginSession({
        sessionId: crypto.randomUUID(),
        startedAtMs: Date.now(),
        appVersion: this.appVersion,
        bridgeVersion: this.bridgeVersion,
        platform: this.platform,
      });
      if (previousSession) {
        this.record("main", "UNCLEAN_EXIT", "上一次桌面端会话未正常退出", null, {
          severity: "fatal",
          source: "session-recovery",
        });
      }
    } catch {
      // File-system failures fall back to the in-memory ring buffer.
      this.journal = null;
    }
  }

  record(category, code, _message, _detail = null, metadata = {}) {
    void _message;
    void _detail;
    if (!metadata || typeof metadata !== "object") metadata = {};
    const safeCategoryValue = safeCategory(category);
    const safeCodeValue = safeCode(code);
    const context = {
      coreVersion: this.appVersion,
      bridgeVersion: this.bridgeVersion,
      platform: this.platform,
    };
    const route = sanitizeRoute(metadata.route);
    const source = safeDiagnosticSource(metadata.source);
    const requestId = sanitizeRequestId(metadata.requestId);
    const webVersion = safeVersion(metadata.webVersion, "");
    const updateUrl = sanitizeUpdaterUrl(metadata.updateUrl);
    const updateFailureReason = safeUpdateFailureReason(metadata.updateFailureReason);
    const httpStatus = normalizeHttpStatus(metadata.httpStatus);
    const durationMs = normalizeDuration(metadata.durationMs);
    const line = normalizeLine(metadata.line);
    const column = normalizeLine(metadata.column);
    const fingerprint = diagnosticFingerprint({
      category: safeCategoryValue,
      code: safeCodeValue,
      message: [route || "", requestId || "", httpStatus || ""].join("|"),
      stack: null,
    });
    const now = Date.now();
    this.pruneDeduplication(now);
    const duplicate = this.recentByFingerprint.get(fingerprint);
    if (duplicate && now - duplicate.createdAtMs <= DEDUPLICATION_WINDOW_MS) {
      duplicate.occurrenceCount = (duplicate.occurrenceCount || 1) + 1;
      return duplicate;
    }
    if (route) context.route = route;
    if (requestId) context.requestId = requestId;
    if (webVersion) context.webVersion = webVersion;
    if (updateUrl) context.updateUrl = updateUrl;
    if (updateFailureReason) context.updateFailureReason = updateFailureReason;
    if (httpStatus) context.httpStatus = httpStatus;
    if (durationMs != null) context.durationMs = durationMs;
    if (line != null) context.line = line;
    if (column != null) context.column = column;

    const event = {
      kind: "event",
      schemaVersion: 1,
      recordId: crypto.randomUUID(),
      errorId: errorId(),
      category: safeCategoryValue,
      source: source || undefined,
      code: safeCodeValue,
      message: `诊断事件：${safeCodeValue}`,
      detail: null,
      stack: null,
      fingerprint,
      severity: normalizeSeverity(metadata.severity),
      occurrenceCount: 1,
      createdAtMs: now,
      occurredAt: new Date(now).toISOString(),
      route: route || null,
      requestId: requestId || null,
      httpStatus,
      context,
    };

    this.entries.push(event);
    if (this.entries.length > MAX_MEMORY_ENTRIES) {
      this.entries.splice(0, this.entries.length - MAX_MEMORY_ENTRIES);
    }
    this.recentByFingerprint.set(fingerprint, event);
    if (this.journal) {
      try {
        this.journal.append(event);
      } catch {
        // The in-memory copy is still available for the current session.
      }
    }
    return event;
  }

  pruneDeduplication(now) {
    for (const [fingerprint, event] of this.recentByFingerprint) {
      if (now - event.createdAtMs > DEDUPLICATION_WINDOW_MS) {
        this.recentByFingerprint.delete(fingerprint);
      }
    }
  }

  snapshot() {
    const entries = new Map();
    if (this.journal) {
      try {
        for (const event of this.journal.readEvents(MAX_SNAPSHOT_ENTRIES)) {
          const safeEvent = projectStoredEvent.call(this, event);
          entries.set(safeEvent.recordId, safeEvent);
        }
      } catch {
        // Memory entries below remain a usable fallback.
      }
    }
    for (const event of this.entries) {
      const safeEvent = projectStoredEvent.call(this, event);
      entries.set(safeEvent.recordId, safeEvent);
    }
    const allEntries = [...entries.values()]
      .sort((left, right) => Number(left.createdAtMs || 0) - Number(right.createdAtMs || 0))
      .slice(-MAX_SNAPSHOT_ENTRIES);
    const lastFault = [...allEntries].reverse().find((entry) => entry.severity === "error" || entry.severity === "fatal") || null;
    return {
      generatedAtMs: Date.now(),
      retentionDays: this.retentionDays,
      entries: allEntries,
      lastFault: compactFault(lastFault),
    };
  }

  getLastFault() {
    return this.snapshot().lastFault;
  }

  findFault(faultId) {
    if (typeof faultId !== "string") return null;
    const event = this.snapshot().entries.find((entry) => entry.errorId === faultId);
    return event || null;
  }

  getReportContext(context = {}) {
    return {
      installationId: this.installationId,
      platform: this.platform,
      appVersion: safeVersion(context.appVersion, this.appVersion),
      bridgeVersion: safeVersion(context.bridgeVersion, this.bridgeVersion),
      osVersion: sanitizeText(`${os.type()} ${os.release()}`, 160),
      environment: this.environment,
      lastFault: this.getLastFault(),
    };
  }

  buildBundle(context = {}) {
    const snapshot = this.snapshot();
    const reportContext = this.getReportContext(context);
    return buildDiagnosticBundle({
      snapshot,
      reportContext,
      system: {
        osVersion: sanitizeText(`${os.type()} ${os.release()}`, 160),
        architecture: sanitizeText(process.arch, 32),
      },
    });
  }

  async createOfflineQr(input = {}, context = {}) {
    let event = input.fault || null;
    if (!event) {
      event = this.getLastFault();
    }
    if (!event) {
      event = this.record("bridge", "OFFLINE_DIAGNOSTIC", "用户请求生成离线诊断摘要", null, {
        source: "offline-qr",
        route: input.route,
      });
    }
    const snapshot = this.snapshot();
    const reportContext = this.getReportContext(context);
    const dnsStatus = await this.lookupFrontendDns();
    const offline = buildOfflineDiagnostic({
      event,
      snapshot,
      reportContext,
      route: input.route,
      online: input.online,
      dns: dnsStatus,
    });
    const qr = await createOfflineQr(offline.payload);
    return {
      errorId: event.errorId,
      generatedAtMs: Date.now(),
      qrDataUrl: qr.qrDataUrl,
      encodedPayload: qr.encodedPayload,
      summaryText: offline.summaryText,
    };
  }

  async lookupFrontendDns() {
    let host = null;
    try {
      host = new URL(this.frontendUrl).hostname;
    } catch {
      return null;
    }
    if (!host) return null;
    let timeout = null;
    try {
      return await Promise.race([
        dns.promises.lookup(host).then(() => true).catch(() => false),
        new Promise((resolve) => {
          timeout = setTimeout(() => resolve(null), 3_000);
        }),
      ]);
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    if (!this.journal) return;
    try {
      this.journal.endSession({ endedAtMs: Date.now(), appVersion: this.appVersion, bridgeVersion: this.bridgeVersion });
    } catch {
      // The stale marker intentionally records an unclean exit next time.
    }
  }
}

module.exports = {
  DEDUPLICATION_WINDOW_MS,
  DiagnosticStore,
  MAX_MEMORY_ENTRIES,
  MAX_SNAPSHOT_ENTRIES,
  compactFault,
  reportPlatform,
};
