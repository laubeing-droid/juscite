"use strict";

// Pure schema shared by the browser encoder and the Electron/support decoder. No Node APIs.
const PREFIX_V2 = "TGDIAG/2";
const MAX_EVENTS = 12;
const MAX_ENCODED_LENGTH = 1600;
const MAX_DECOMPRESSED_BYTES = 16 * 1024;
const DOWNLOAD_CODES = Object.freeze([
  "DOWNLOAD_DNS_ERROR", "DOWNLOAD_CONNECTION_RESET", "DOWNLOAD_TLS_ERROR",
  "DOWNLOAD_FAILED", "DOWNLOAD_NETWORK_OR_CORS", "DOWNLOAD_HTTP_ERROR",
  "DOWNLOAD_ABORTED", "DOWNLOAD_TIMEOUT", "DOWNLOAD_PERMISSION_DENIED",
  "DOWNLOAD_FILE_NOT_FOUND", "DOWNLOAD_STORAGE_FULL", "DOWNLOAD_READ_FAILED",
  "DOWNLOAD_WRITE_FAILED", "DOWNLOAD_URL_NOT_ALLOWED", "SAVE_FILE_FAILED",
  "DOWNLOAD_PRESIGN_FAILED", "DOWNLOAD_DETAILS_UNAVAILABLE",
]);
const codes = new Set(DOWNLOAD_CODES);
const topKeys = new Set(["v", "id", "t", "c", "p", "wv", "br", "r", "hs", "online", "batch", "events", "omitted"]);
const eventKeys = new Set(["index", "code", "stage", "target", "httpStatus", "t"]);
const stages = new Set(["fetch", "read", "write", "save", "presign"]);
const targets = new Set(["oss", "vault", "remote"]);
const browsers = new Set(["edge", "chrome", "firefox", "safari", "other"]);
const platforms = new Set(["windows", "mac", "other"]);
function plain(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}
function only(value, keys) { return plain(value) && Object.keys(value).every((k) => keys.has(k)); }
function integer(value, max = 1000000) { return Number.isInteger(value) && value >= 0 && value <= max; }
function status(value) { return Number.isInteger(value) && value >= 100 && value <= 599; }
function time(value) { return typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value; }
function code(value) { return typeof value === "string" && /^[A-Z][A-Z0-9_.-]{0,119}$/.test(value); }
function fail() { throw new Error("Invalid offline diagnostic v2 schema"); }
function validateDownloadEvent(value) {
  if (!only(value, eventKeys) || !(integer(value.index) || value.index === -1) || !codes.has(value.code)
    || !stages.has(value.stage) || !targets.has(value.target) || !time(value.t)) fail();
  if (Object.hasOwn(value, "httpStatus") && !status(value.httpStatus)) fail();
  return { ...value };
}
function validatePayloadV2(value) {
  if (!only(value, topKeys) || value.v !== 2 || !/^E-[A-F0-9]{8}$/.test(value.id)
    || !time(value.t) || !code(value.c) || !platforms.has(value.p)
    || typeof value.wv !== "string" || !/^(?:unknown|[0-9][A-Za-z0-9._+-]{0,79})$/.test(value.wv)
    || !integer(value.omitted) || !Array.isArray(value.events) || value.events.length > MAX_EVENTS) fail();
  if (!only(value.br, new Set(["name", "version"])) || !browsers.has(value.br.name)
    || typeof value.br.version !== "string" || !/^(?:unknown|\d{1,4}(?:\.\d{1,6}){0,3})$/.test(value.br.version)) fail();
  // Top-level page routes only. URLs, queries, filenames and business IDs are forbidden.
  if (Object.hasOwn(value, "r") && (typeof value.r !== "string" || !/^\/(?:[a-z]+(?:-[a-z]+)*)?$/.test(value.r) || value.r.length > 80)) fail();
  if (Object.hasOwn(value, "hs") && !status(value.hs)) fail();
  if (Object.hasOwn(value, "online") && value.online !== 0 && value.online !== 1) fail();
  if (Object.hasOwn(value, "batch")) {
    const b = value.batch;
    if (!only(b, new Set(["id", "total", "saved", "initiated", "failed"]))
      || typeof b.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(b.id)
      || ![b.total, b.saved, b.initiated, b.failed].every((n) => integer(n))
      || b.saved + b.initiated + b.failed !== b.total) fail();
    if (value.events.length + value.omitted !== b.failed) fail();
  } else if (value.events.length || value.omitted) fail();
  return { ...value, br: { ...value.br }, ...(value.batch ? { batch: { ...value.batch } } : {}), events: value.events.map(validateDownloadEvent) };
}
module.exports = { DOWNLOAD_CODES, PREFIX_V2, MAX_EVENTS, MAX_ENCODED_LENGTH, MAX_DECOMPRESSED_BYTES, validatePayloadV2, validateDownloadEvent };
