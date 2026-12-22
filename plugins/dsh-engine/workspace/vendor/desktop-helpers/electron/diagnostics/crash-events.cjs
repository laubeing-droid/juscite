"use strict";

const RENDERER_REASON_CODES = Object.freeze({
  "abnormal-exit": "RENDERER_ABNORMAL_EXIT",
  crashed: "RENDERER_CRASHED",
  "integrity-failure": "RENDERER_INTEGRITY_FAILURE",
  killed: "RENDERER_KILLED",
  "launch-failed": "RENDERER_LAUNCH_FAILED",
  oom: "RENDERER_OUT_OF_MEMORY",
});

const CHILD_PROCESS_TYPE_CODES = Object.freeze({
  gpu: "GPU_PROCESS_GONE",
  utility: "UTILITY_PROCESS_GONE",
  "utility-service": "UTILITY_PROCESS_GONE",
  renderer: "RENDERER_CHILD_PROCESS_GONE",
});

function rendererCrashEvent(details) {
  const reason = typeof details?.reason === "string" ? details.reason : "";
  return {
    code: RENDERER_REASON_CODES[reason] || "RENDERER_PROCESS_GONE",
    severity: "fatal",
    source: "renderer.process-gone",
  };
}

function rendererUnresponsiveEvent() {
  return {
    code: "RENDERER_UNRESPONSIVE",
    severity: "error",
    source: "renderer.unresponsive",
  };
}

function childProcessGoneEvent(details) {
  const type = typeof details?.type === "string" ? details.type : "";
  return {
    code: CHILD_PROCESS_TYPE_CODES[type] || "CHILD_PROCESS_GONE",
    severity: type === "gpu" ? "fatal" : "error",
    source: "child-process.gone",
  };
}

module.exports = {
  childProcessGoneEvent,
  rendererCrashEvent,
  rendererUnresponsiveEvent,
};
