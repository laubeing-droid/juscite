"use strict";

const crypto = require("node:crypto");
const {
  BRIDGE_VERSION,
  DesktopBridgeError,
  FILE_HANDLE_LEASE_TTL_MS,
  FILE_HANDLE_TTL_MS,
} = require("./constants.cjs");
const { DiagnosticStore } = require("../diagnostics/index.cjs");

function nowMs() {
  return Date.now();
}

function nowSecs() {
  return Math.floor(Date.now() / 1000);
}

// 规范化来源（origin）：scheme://host[:port]，与 Rust 端 url.origin().ascii_serialization() 对齐。
function originFromUrl(input) {
  return new URL(input).origin;
}

// 日志脱敏：只保留 scheme/host/path；query key 和 value 都可能包含用户数据。
function sanitizeUrlForLog(input) {
  try {
    const url = new URL(input);
    return `${url.protocol}//${url.host}${url.pathname}`;
  } catch {
    return "<invalid-url>";
  }
}

// 文件句柄存储：普通句柄保持短 TTL；活跃上传批次通过可续租 lease 暂停淘汰。
class FileHandleStore {
  constructor(options = {}) {
    this.inner = new Map();
    this.leases = new Map();
    this.clock = options.clock ?? nowMs;
    this.handleTtlMs = options.handleTtlMs ?? FILE_HANDLE_TTL_MS;
    this.leaseTtlMs = options.leaseTtlMs ?? FILE_HANDLE_LEASE_TTL_MS;
    this.scheduleTimeout = options.scheduleTimeout ?? setTimeout;
    this.cancelTimeout = options.cancelTimeout ?? clearTimeout;
    this.leaseExpiryTimer = null;
    this.disposed = false;
  }

  purgeExpired() {
    const now = this.clock();

    for (const [leaseId, lease] of this.leases) {
      if (lease.expiresAt <= now) {
        this.#releaseLease(leaseId, lease, null, false, now);
      }
    }

    for (const [id, handle] of this.inner) {
      if (handle.leaseIds.size === 0 && handle.expiresAt <= now) {
        this.inner.delete(id);
      }
    }
    this.#scheduleLeaseExpiry();
  }

  insert(path) {
    this.purgeExpired();
    const id = crypto.randomUUID();
    this.inner.set(id, {
      path,
      expiresAt: this.clock() + this.handleTtlMs,
      leaseIds: new Set(),
    });
    return id;
  }

  insertDerived(path, sourceHandleIds) {
    this.purgeExpired();
    const id = crypto.randomUUID();
    const leaseIds = new Set();

    for (const sourceHandleId of sourceHandleIds || []) {
      const source = this.inner.get(sourceHandleId);
      if (!source) continue;
      for (const leaseId of source.leaseIds) {
        if (this.leases.has(leaseId)) leaseIds.add(leaseId);
      }
    }

    this.inner.set(id, {
      path,
      expiresAt: this.clock() + this.handleTtlMs,
      leaseIds,
    });
    for (const leaseId of leaseIds) {
      this.leases.get(leaseId).handleIds.add(id);
    }
    return id;
  }

  get(id) {
    this.purgeExpired();
    const handle = this.inner.get(id);
    if (!handle) {
      throw new DesktopBridgeError("FILE_HANDLE_NOT_FOUND", "文件句柄不存在或已过期");
    }
    return handle.path;
  }

  acquireLease(fileHandleIds, ownerId) {
    this.purgeExpired();
    const uniqueHandleIds = [...new Set(fileHandleIds)];
    const handles = uniqueHandleIds.map((id) => this.inner.get(id));
    if (handles.some((handle) => !handle)) {
      throw new DesktopBridgeError("FILE_HANDLE_NOT_FOUND", "文件句柄不存在或已过期");
    }

    const leaseId = crypto.randomUUID();
    const lease = {
      ownerId,
      handleIds: new Set(uniqueHandleIds),
      expiresAt: this.clock() + this.leaseTtlMs,
    };
    this.leases.set(leaseId, lease);
    for (const handle of handles) {
      handle.leaseIds.add(leaseId);
    }
    this.#scheduleLeaseExpiry();
    return leaseId;
  }

  renewLease(leaseId, ownerId) {
    this.purgeExpired();
    const lease = this.leases.get(leaseId);
    if (!lease || lease.ownerId !== ownerId) {
      throw new DesktopBridgeError("FILE_HANDLE_LEASE_NOT_FOUND", "文件句柄租约不存在或已过期");
    }
    lease.expiresAt = this.clock() + this.leaseTtlMs;
    this.#scheduleLeaseExpiry();
  }

  releaseLease(leaseId, ownerId, fileHandleIds = null) {
    this.purgeExpired();
    const lease = this.leases.get(leaseId);
    if (!lease || lease.ownerId !== ownerId) return;
    this.#releaseLease(leaseId, lease, fileHandleIds, true, this.clock());
    this.#scheduleLeaseExpiry();
  }

  releaseLeasesForOwner(ownerId) {
    this.purgeExpired();
    const now = this.clock();
    for (const [leaseId, lease] of this.leases) {
      if (lease.ownerId === ownerId) {
        this.#releaseLease(leaseId, lease, null, false, now);
      }
    }
    this.#scheduleLeaseExpiry();
  }

  dispose() {
    this.disposed = true;
    if (this.leaseExpiryTimer !== null) {
      this.cancelTimeout(this.leaseExpiryTimer);
      this.leaseExpiryTimer = null;
    }
    const now = this.clock();
    for (const [leaseId, lease] of this.leases) {
      this.#releaseLease(leaseId, lease, null, false, now);
    }
  }

  #releaseLease(leaseId, lease, fileHandleIds, resetHandleTtl, now) {
    const requestedIds = fileHandleIds === null
      ? [...lease.handleIds]
      : fileHandleIds;

    for (const handleId of requestedIds) {
      if (!lease.handleIds.delete(handleId)) continue;
      const handle = this.inner.get(handleId);
      if (!handle) continue;

      handle.leaseIds.delete(leaseId);
      if (resetHandleTtl) {
        handle.expiresAt = now + this.handleTtlMs;
      }
      if (handle.leaseIds.size === 0 && handle.expiresAt <= now) {
        this.inner.delete(handleId);
      }
    }

    if (lease.handleIds.size === 0) {
      this.leases.delete(leaseId);
    }
  }

  #scheduleLeaseExpiry() {
    if (this.leaseExpiryTimer !== null) {
      this.cancelTimeout(this.leaseExpiryTimer);
      this.leaseExpiryTimer = null;
    }
    if (this.disposed || this.leases.size === 0) return;

    let nextExpiry = Infinity;
    for (const lease of this.leases.values()) {
      nextExpiry = Math.min(nextExpiry, lease.expiresAt);
    }
    const delay = Math.max(0, nextExpiry - this.clock());
    const timer = this.scheduleTimeout(() => {
      this.leaseExpiryTimer = null;
      this.purgeExpired();
    }, delay);
    this.leaseExpiryTimer = timer;
    timer?.unref?.();
  }
}

// 桌面运行状态：由 runtime-config + manifest 组装，供各 bridge 命令读取。
function buildDesktopState(config, manifest, diagnosticsOptions = {}) {
  return {
    environment: config.environment,
    allowedOrigins: config.allowedOrigins,
    fileHandles: new FileHandleStore(),
    updaterEndpoint: config.updaterEndpoint,
    allowInsecureLocalUpdater: config.allowInsecureLocalUpdater,
    allowInsecureLegacyMacUpdater: config.allowInsecureLegacyMacUpdater,
    allowUnsignedUpdate: config.allowUnsignedUpdate,
    diagnostics: new DiagnosticStore({
      directory: diagnosticsOptions.directory,
      appVersion: diagnosticsOptions.appVersion,
      bridgeVersion: BRIDGE_VERSION,
      environment: config.environment,
      frontendUrl: config.url,
      platform: diagnosticsOptions.platform || process.platform,
      journalOptions: diagnosticsOptions.journalOptions,
    }),
    disabledCapabilities: new Set(manifest ? manifest.disabledCapabilities || [] : []),
  };
}

function capabilityEnabled(state, name) {
  return !state.disabledCapabilities.has(name);
}

function ensureCapability(state, name, message) {
  if (capabilityEnabled(state, name)) {
    return;
  }
  const error = new DesktopBridgeError("CAPABILITY_DISABLED", message);
  state.diagnostics.record("bridge", error.code, error.message, name);
  throw error;
}

function recordBridgeError(state, code, message, detail) {
  state.diagnostics.record("bridge", code, message, detail ?? null);
}

function recordNetworkDiagnostic(state, code, message, url, status) {
  void url;
  state.diagnostics.record("network", code, message, null, {
    source: "network.request",
    ...(typeof status === "number" ? { httpStatus: status } : {}),
  });
}

function classifyUpdaterFailureReason(error) {
  const values = [];
  let current = error;
  for (let depth = 0; current && typeof current === "object" && depth < 3; depth += 1) {
    if (typeof current.name === "string") values.push(current.name.toUpperCase());
    if (typeof current.code === "string") values.push(current.code.toUpperCase());
    current = current.cause;
  }

  if (values.some((value) => value === "ABORTERROR" || value === "ABORT_ERR")) return "timeout";
  if (values.some((value) => value === "ENOTFOUND" || value === "EAI_AGAIN")) return "dns";
  if (values.some((value) => /CERT|TLS|SSL|UNABLE_TO_VERIFY/.test(value))) return "tls";
  if (values.some((value) => /ECONN|EHOSTUNREACH|ENETUNREACH/.test(value))) return "connection";
  return "network";
}

function recordUpdaterDiagnostic(state, code, message, url, status, failureReason) {
  state.diagnostics.record("network", code, message, null, {
    source: "updater.request",
    ...(typeof status === "number" ? { httpStatus: status } : {}),
    ...(typeof url === "string" ? { updateUrl: url } : {}),
    ...(failureReason ? { updateFailureReason: failureReason } : {}),
  });
}

module.exports = {
  nowMs,
  nowSecs,
  originFromUrl,
  sanitizeUrlForLog,
  FileHandleStore,
  DiagnosticStore,
  buildDesktopState,
  capabilityEnabled,
  ensureCapability,
  recordBridgeError,
  recordNetworkDiagnostic,
  recordUpdaterDiagnostic,
  classifyUpdaterFailureReason,
};
