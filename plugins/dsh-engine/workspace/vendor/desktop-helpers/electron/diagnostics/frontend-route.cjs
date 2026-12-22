"use strict";

const { sanitizeRoute } = require("./redaction.cjs");

/**
 * The renderer can be hung, but the main process still knows its last committed URL.
 * Keep only a sanitized same-origin path for diagnostics and the fallback page.
 */
function getRemoteRoute(url, trustedOrigin) {
  if (typeof url !== "string" || typeof trustedOrigin !== "string") return null;
  try {
    const parsed = new URL(url);
    if (parsed.origin !== trustedOrigin) return null;
    return sanitizeRoute(parsed.href);
  } catch {
    return null;
  }
}

module.exports = { getRemoteRoute };
