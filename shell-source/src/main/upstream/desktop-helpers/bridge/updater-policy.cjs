"use strict";

const UPDATE_MANIFEST_REQUEST_HEADERS = Object.freeze({
  "Cache-Control": "no-cache, no-store, max-age=0",
  Pragma: "no-cache",
});

let manifestRequestSequence = 0;

function appendUpdateManifestCacheBuster(url, now = Date.now) {
  const requestUrl = new URL(url);
  manifestRequestSequence += 1;
  requestUrl.searchParams.set(
    "__tg_update_check",
    `${now()}-${manifestRequestSequence}`,
  );
  return requestUrl.toString();
}

function createUpdateManifestRequestOptions(options = {}) {
  return {
    ...options,
    cache: "no-store",
    headers: {
      ...UPDATE_MANIFEST_REQUEST_HEADERS,
      ...(options.headers || {}),
    },
  };
}

function readForceUpdatePolicy(payload, latestVersion) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const policyVersion = typeof payload.version === "string" ? payload.version.trim() : "";
  return policyVersion === String(latestVersion || "").trim() && payload.force_update === true;
}

module.exports = {
  UPDATE_MANIFEST_REQUEST_HEADERS,
  appendUpdateManifestCacheBuster,
  createUpdateManifestRequestOptions,
  readForceUpdatePolicy,
};
