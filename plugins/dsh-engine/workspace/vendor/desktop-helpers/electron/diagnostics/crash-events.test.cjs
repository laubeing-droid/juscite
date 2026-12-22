"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  childProcessGoneEvent,
  rendererCrashEvent,
  rendererUnresponsiveEvent,
} = require("./crash-events.cjs");
const { DiagnosticStore } = require("./index.cjs");

test("renderer crash reasons become stable diagnostic codes", () => {
  assert.deepEqual(rendererCrashEvent({ reason: "oom", exitCode: 137 }), {
    code: "RENDERER_OUT_OF_MEMORY",
    severity: "fatal",
    source: "renderer.process-gone",
  });
  assert.deepEqual(rendererCrashEvent({ reason: "crashed" }), {
    code: "RENDERER_CRASHED",
    severity: "fatal",
    source: "renderer.process-gone",
  });
  assert.equal(rendererCrashEvent({ reason: "untrusted-detail" }).code, "RENDERER_PROCESS_GONE");
});

test("child process types and renderer freezes do not preserve raw Electron details", () => {
  assert.deepEqual(childProcessGoneEvent({ type: "gpu", serviceName: "private case content" }), {
    code: "GPU_PROCESS_GONE",
    severity: "fatal",
    source: "child-process.gone",
  });
  assert.deepEqual(childProcessGoneEvent({ type: "utility" }), {
    code: "UTILITY_PROCESS_GONE",
    severity: "error",
    source: "child-process.gone",
  });
  assert.deepEqual(rendererUnresponsiveEvent(), {
    code: "RENDERER_UNRESPONSIVE",
    severity: "error",
    source: "renderer.unresponsive",
  });
});

test("classified crash events remain available in the exported diagnostic snapshot", () => {
  const crash = rendererCrashEvent({ reason: "oom" });
  const store = new DiagnosticStore({ appVersion: "1.1.2", bridgeVersion: "1.0.0", platform: "darwin" });

  store.record("main", crash.code, "ignored", null, {
    ...crash,
    route: "/general-ai?prompt=private",
  });

  assert.deepEqual(store.buildBundle({ appVersion: "1.1.2" }).entries[0], {
    errorId: store.snapshot().entries[0].errorId,
    category: "main",
    source: "renderer.process-gone",
    code: "RENDERER_OUT_OF_MEMORY",
    fingerprint: store.snapshot().entries[0].fingerprint,
    severity: "fatal",
    createdAtMs: store.snapshot().entries[0].createdAtMs,
    occurredAt: store.snapshot().entries[0].occurredAt,
    route: "/general-ai",
    requestId: null,
    httpStatus: null,
    updateFailureReason: null,
    updateUrl: null,
    durationMs: null,
    coreVersion: "1.1.2",
    bridgeVersion: "1.0.0",
    webVersion: null,
    platform: "mac",
  });
});
