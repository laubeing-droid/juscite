"use strict";

const crypto = require("node:crypto");

const MAX_MESSAGE_BYTES = 1024;
const MAX_STACK_BYTES = 8 * 1024;
const MAX_DETAIL_BYTES = 1024;
const MAX_REQUEST_ID_BYTES = 96;
const MAX_ROUTE_BYTES = 512;
const MAX_SOURCE_BYTES = 160;
const UUID_REQUEST_ID_RE = /^(?:(?:air-req|doc-req|writing-req|legal-search|legal-document|req|request)-)?[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TRACE_REQUEST_ID_RE = /^(?:[0-9a-f]{32}|00-[0-9a-f]{32}-[0-9a-f]{16}-0[0-3])$/i;

function text(value) {
  if (typeof value === "string") return value;
  if (value instanceof Error) return value.message || value.name;
  if (value == null) return "";
  return String(value);
}

function truncateUtf8(value, maxBytes) {
  const input = text(value);
  const bytes = Buffer.from(input, "utf8");
  if (bytes.length <= maxBytes) return input;

  const suffix = "...[truncated]";
  const target = Math.max(0, maxBytes - Buffer.byteLength(suffix, "utf8"));
  let end = target;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end -= 1;
  return `${bytes.subarray(0, end).toString("utf8")}${suffix}`;
}

function sanitizeUrl(input) {
  try {
    const url = new URL(input);
    return `${url.protocol}//${url.host}${url.pathname}`;
  } catch {
    return "<redacted-url>";
  }
}

function isPrivateNetworkHost(hostname) {
  const normalized = hostname.toLowerCase();
  if (normalized === "localhost" || normalized.endsWith(".local") || normalized === "::1") {
    return true;
  }

  const octets = normalized.split(".").map(Number);
  if (octets.length === 4 && octets.every((octet) => Number.isInteger(octet) && octet >= 0 && octet <= 255)) {
    return (
      octets[0] === 10 ||
      octets[0] === 127 ||
      (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
      (octets[0] === 192 && octets[1] === 168) ||
      (octets[0] === 169 && octets[1] === 254)
    );
  }

  return normalized.startsWith("fc") || normalized.startsWith("fd") || normalized.startsWith("fe80:");
}

/**
 * Updater manifests are static, but their cache-buster query must never enter diagnostics.
 * Private network hosts are also redacted because diagnostics may be uploaded to support.
 */
function sanitizeUpdaterUrl(input) {
  if (typeof input === "string") {
    const redactedMatch = /^(https?):\/\/<redacted-host>(\/[^?#]*)?$/.exec(input);
    if (redactedMatch) {
      return `${redactedMatch[1]}://<redacted-host>${redactedMatch[2] || "/"}`;
    }
  }

  try {
    const url = new URL(input);
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.username ||
      url.password
    ) {
      return null;
    }
    const host = isPrivateNetworkHost(url.hostname) ? "<redacted-host>" : url.host;
    return `${url.protocol}//${host}${url.pathname}`;
  } catch {
    return null;
  }
}

function redactUrls(value) {
  return value.replace(/\b(?:https?|wss?):\/\/[^\s<>"']+/gi, (match) => sanitizeUrl(match));
}

function redactSensitiveValues(value) {
  let result = value;
  result = result.replace(
    /\b(authorization|cookie|set-cookie|x-api-key|api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|token|signature|x-amz-signature)\s*[:=]\s*(?:Bearer\s+)?([^\s,;]+)/gi,
    "$1=<redacted>",
  );
  result = result.replace(
    /([?&](?:access[_-]?token|refresh[_-]?token|id[_-]?token|token|signature|sig|x-amz-[^=&#\s]+|credential|password|secret)[^=&#\s]*)=([^&#\s]+)/gi,
    "$1=<redacted>",
  );
  result = result.replace(/\bdata:[^\s<>"']+/gi, "data:<redacted>");
  return result;
}

function redactLocalPaths(value) {
  let result = value.replace(/\bfile:\/\/\/??[^\s<>"']*/gi, "<local-path>");
  result = result.replace(/\b[A-Za-z]:[\\/][^\s<>"']*/g, "<local-path>");
  result = result.replace(
    /(^|[\s("'])\/(?:Users|home|var|private|tmp|etc|opt|Volumes)\/[^\s<>"']*/g,
    "$1<local-path>",
  );
  return result;
}

function redactLikelyBodyValues(value) {
  return value.replace(
    /(["']?(?:content|body|text|case_name|caseName|document_name|documentName|file_name|fileName)["']?\s*[:=]\s*)(["'])[^\n]{0,2048}?\2/gi,
    "$1<redacted>",
  );
}

function sanitizeText(value, maxBytes) {
  let result = text(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ");
  result = redactUrls(result);
  result = redactSensitiveValues(result);
  result = redactLikelyBodyValues(result);
  result = redactLocalPaths(result);
  return truncateUtf8(result, maxBytes);
}

function sanitizeMessage(value) {
  return sanitizeText(value, MAX_MESSAGE_BYTES) || "未知诊断错误";
}

function sanitizeStack(value) {
  const sanitized = sanitizeText(value, MAX_STACK_BYTES);
  return sanitized || null;
}

function sanitizeDetail(value) {
  const sanitized = sanitizeText(value, MAX_DETAIL_BYTES);
  return sanitized || null;
}

function sanitizeSource(value) {
  const source = text(value).trim();
  if (/^[A-Za-z][A-Za-z0-9_.:-]{0,159}$/.test(source)) return source;
  return null;
}

function redactRouteIdentifiers(path) {
  return path
    .split("/")
    .map((segment) => {
      if (!segment) return segment;
      const opaque =
        /^\d{3,}$/.test(segment) ||
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment) ||
        /^[A-Za-z0-9_-]{16,}$/.test(segment) ||
        !/^[A-Za-z]+(?:-[A-Za-z]+)*$/.test(segment);
      return opaque ? ":id" : segment;
    })
    .join("/");
}

function buildSafeRoute(path) {
  return truncateUtf8(redactRouteIdentifiers(path || "/"), MAX_ROUTE_BYTES);
}

function sanitizeRoute(value) {
  const input = text(value).trim();
  if (!input) return null;
  try {
    const parsed = new URL(input);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return buildSafeRoute(parsed.pathname || "/");
  } catch {
    const withoutFragment = input.split("#", 1)[0];
    const [path] = withoutFragment.split("?", 1);
    if (
      !path.startsWith("/") ||
      path.startsWith("//") ||
      path.includes("\\") ||
      path.includes("..") ||
      /\/(?:[a-z]:|bin|etc|home|mnt|opt|private|root|sbin|tmp|users|usr|var|volumes)(?:\/|$)/i.test(path)
    ) {
      return null;
    }
    return buildSafeRoute(path);
  }
}

/**
 * Request correlation identifiers are useful only when their format is known.
 * Treat arbitrary opaque strings as potentially credential-bearing data.
 */
function sanitizeRequestId(value) {
  const requestId = text(value).trim();
  if (!requestId || Buffer.byteLength(requestId, "utf8") > MAX_REQUEST_ID_BYTES) return null;
  return UUID_REQUEST_ID_RE.test(requestId) || TRACE_REQUEST_ID_RE.test(requestId) ? requestId : null;
}

function normalizeHttpStatus(value) {
  const status = Number(value);
  if (!Number.isInteger(status) || status < 100 || status > 599) return null;
  return status;
}

function normalizeDuration(value) {
  const duration = Number(value);
  if (!Number.isFinite(duration) || duration < 0 || duration > 24 * 60 * 60 * 1000) return null;
  return Math.round(duration);
}

function normalizeLine(value) {
  const line = Number(value);
  if (!Number.isInteger(line) || line < 0 || line > 10_000_000) return null;
  return line;
}

function normalizeSeverity(value) {
  return value === "fatal" ? "fatal" : "error";
}

function diagnosticFingerprint({ category, code, message, stack }) {
  const normalized = [category, code, message, stack || ""]
    .join("\n")
    .replace(/\b[0-9a-f]{8,}\b/gi, "#")
    .replace(/\b\d{4,}\b/g, "#")
    .replace(/\s+/g, " ")
    .trim();
  return crypto.createHash("sha256").update(normalized, "utf8").digest("hex").slice(0, 16);
}

module.exports = {
  MAX_DETAIL_BYTES,
  MAX_MESSAGE_BYTES,
  MAX_REQUEST_ID_BYTES,
  MAX_ROUTE_BYTES,
  MAX_SOURCE_BYTES,
  MAX_STACK_BYTES,
  diagnosticFingerprint,
  normalizeDuration,
  normalizeHttpStatus,
  normalizeLine,
  normalizeSeverity,
  sanitizeDetail,
  sanitizeMessage,
  sanitizeRequestId,
  sanitizeRoute,
  sanitizeSource,
  sanitizeStack,
  sanitizeText,
  sanitizeUpdaterUrl,
  sanitizeUrl,
  redactRouteIdentifiers,
  truncateUtf8,
};
