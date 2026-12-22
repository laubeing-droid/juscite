"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { DiagnosticStore } = require("./index.cjs");
const { decodeOfflinePayload, OFFLINE_DIAGNOSTIC_SUMMARY } = require("./offline-qr.cjs");

test("store keeps only stable diagnostic metadata, not arbitrary error text or stacks", async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "desktop-helpers-diagnostic-store-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

  const store = new DiagnosticStore({
    directory,
    appVersion: "1.0.0",
    bridgeVersion: "1.2.0",
    environment: "test",
  });
  t.after(() => store.close());

  const secret = "case-content-should-never-be-persisted";
  const event = store.record(
    "renderer",
    "RENDERER_WINDOW_ERROR",
    `Authorization: Bearer ${secret}`,
    `C:\\Users\\alice\\${secret}.pdf`,
    {
      stack: `Error: ${secret}\n at C:\\Users\\alice\\app.js`,
      source: "window.error",
      route: "/pdf-preview?documentId=hidden",
      httpStatus: 500,
    },
  );
  const snapshot = store.snapshot();
  const bundle = store.buildBundle({ appVersion: "1.0.0" });
  const qr = await store.createOfflineQr({ fault: event, online: false });
  const decoded = decodeOfflinePayload(qr.encodedPayload);

  assert.equal(event.message, "诊断事件：RENDERER_WINDOW_ERROR");
  assert.equal(event.detail, null);
  assert.equal(event.stack, null);
  assert.equal(snapshot.entries[0].route, "/pdf-preview");
  assert.doesNotMatch(JSON.stringify(snapshot), new RegExp(secret));
  assert.doesNotMatch(JSON.stringify(bundle), new RegExp(secret));
  assert.doesNotMatch(JSON.stringify(decoded), new RegExp(secret));
  assert.equal(decoded.m, OFFLINE_DIAGNOSTIC_SUMMARY);
});

test("network failures retain only a stable code and HTTP status", async () => {
  const store = new DiagnosticStore({
    appVersion: "1.0.0",
    bridgeVersion: "1.2.0",
    environment: "test",
  });
  const event = store.record("network", "UPLOAD_HTTP_ERROR", "ignored", null, {
    source: "network.request",
    httpStatus: 503,
  });
  const snapshot = store.snapshot();
  const offline = await store.createOfflineQr({ fault: event, online: false });
  const decoded = decodeOfflinePayload(offline.encodedPayload);

  assert.equal(snapshot.entries[0].source, "network.request");
  assert.equal(snapshot.entries[0].httpStatus, 503);
  assert.deepEqual(decoded.nf, { code: "UPLOAD_HTTP_ERROR", status: 503 });
});

test("updater diagnostics retain only the sanitized manifest location and reason", () => {
  const store = new DiagnosticStore({
    appVersion: "1.0.0",
    bridgeVersion: "1.2.0",
    platform: "linux",
  });
  store.record("network", "UPDATER_PREFLIGHT_FAILED", "ignored", null, {
    source: "updater.request",
    updateFailureReason: "tls",
    updateUrl: "https://updates.example.com/releases_mac.json?__tg_update_check=secret",
  });

  const bundle = store.buildBundle({ appVersion: "1.0.0" });
  assert.deepEqual(bundle.entries[0], {
    errorId: bundle.entries[0].errorId,
    category: "network",
    source: "updater.request",
    code: "UPDATER_PREFLIGHT_FAILED",
    fingerprint: bundle.entries[0].fingerprint,
    severity: "error",
    createdAtMs: bundle.entries[0].createdAtMs,
    occurredAt: bundle.entries[0].occurredAt,
    route: null,
    requestId: null,
    httpStatus: null,
    updateFailureReason: "tls",
    updateUrl: "https://updates.example.com/releases_mac.json",
    durationMs: null,
    coreVersion: "1.0.0",
    bridgeVersion: "1.2.0",
    webVersion: null,
    platform: "other",
  });
  assert.doesNotMatch(JSON.stringify(bundle), /__tg_update_check|secret/);
});

test("health probe faults keep the bounded network source and code", async () => {
  const store = new DiagnosticStore({
    appVersion: "1.0.0",
    bridgeVersion: "1.2.0",
    environment: "test",
  });
  const event = store.record("renderer", "NETWORK_HEALTH_CHECK_FAILED", "ignored", null, {
    source: "network.status",
    httpStatus: 503,
  });
  const offline = await store.createOfflineQr({ fault: event, online: true });
  const decoded = decodeOfflinePayload(offline.encodedPayload);

  assert.equal(event.source, "network.status");
  assert.equal(event.code, "NETWORK_HEALTH_CHECK_FAILED");
  assert.deepEqual(decoded.nf, { code: "NETWORK_HEALTH_CHECK_FAILED", status: 503 });
});
