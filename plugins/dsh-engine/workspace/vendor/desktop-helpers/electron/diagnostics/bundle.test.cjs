"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { buildDiagnosticBundle, buildOfflineDiagnostic } = require("./bundle.cjs");
const { OFFLINE_DIAGNOSTIC_SUMMARY } = require("./offline-qr.cjs");

function fault(overrides = {}) {
  return {
    errorId: "E-1234ABCD",
    code: "USER_DIAGNOSTIC_HANDOFF",
    fingerprint: "0123456789abcdef",
    severity: "error",
    createdAtMs: 1_700_000_000_000,
    occurredAt: "2023-11-14T22:13:20.000Z",
    source: "user.diagnostic",
    ...overrides,
  };
}

function reportContext() {
  return {
    appVersion: "1.0.164",
    bridgeVersion: "1.2.0",
    platform: "windows",
  };
}

test("offline QR prioritizes the current semantic network failure", () => {
  const event = fault({
    code: "CLIENT_CRASH_UPLOAD_FAILED",
    httpStatus: 503,
    source: "client-crash.upload",
    context: { durationMs: 12_345 },
  });
  const result = buildOfflineDiagnostic({
    event,
    snapshot: { entries: [] },
    reportContext: reportContext(),
    online: true,
    dns: true,
  });

  assert.equal(result.payload.m, OFFLINE_DIAGNOSTIC_SUMMARY);
  assert.equal(result.payload.tm, 12_345);
  assert.deepEqual(result.payload.nf, {
    code: "CLIENT_CRASH_UPLOAD_FAILED",
    status: 503,
  });
  assert.match(result.summaryText, /HTTP 状态：503/);
  assert.match(result.summaryText, /阶段耗时：12345ms/);
  assert.match(result.summaryText, /最近网络故障：CLIENT_CRASH_UPLOAD_FAILED（HTTP 503）/);
});

test("offline QR only associates a nearby network failure with a non-network fault", () => {
  const event = fault();
  const recentNetworkFailure = fault({
    code: "API_REQUEST_FAILED",
    createdAtMs: event.createdAtMs - 60_000,
    source: "api.request",
  });
  const staleNetworkFailure = fault({
    code: "NETWORK_HEALTH_CHECK_FAILED",
    createdAtMs: event.createdAtMs - 16 * 60_000,
    source: "network.status",
  });
  const result = buildOfflineDiagnostic({
    event,
    snapshot: { entries: [staleNetworkFailure, recentNetworkFailure] },
    reportContext: reportContext(),
  });

  assert.deepEqual(result.payload.nf, {
    code: "API_REQUEST_FAILED",
    status: null,
  });
});

test("offline QR and upload bundle preserve a compact fault duration", () => {
  const event = fault({ durationMs: 9_416 });
  const snapshot = { entries: [event], lastFault: event, retentionDays: 7 };
  const offline = buildOfflineDiagnostic({
    event,
    snapshot,
    reportContext: reportContext(),
  });
  const bundle = buildDiagnosticBundle({
    snapshot,
    reportContext: reportContext(),
    system: { architecture: "arm64", osVersion: "macOS" },
  });

  assert.equal(offline.payload.tm, 9_416);
  assert.match(offline.summaryText, /阶段耗时：9416ms/);
  assert.equal(bundle.lastFault.durationMs, 9_416);
});

test("offline QR does not project an unrelated historical network failure", () => {
  const event = fault();
  const result = buildOfflineDiagnostic({
    event,
    snapshot: {
      entries: [
        fault({
          code: "NETWORK_HEALTH_CHECK_FAILED",
          createdAtMs: event.createdAtMs - 16 * 60_000,
          source: "network.status",
        }),
      ],
    },
    reportContext: reportContext(),
  });

  assert.equal(result.payload.nf, undefined);
});
