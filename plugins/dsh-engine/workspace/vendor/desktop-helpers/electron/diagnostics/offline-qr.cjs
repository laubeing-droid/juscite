"use strict";

const crypto = require("node:crypto");
const { PREFIX_V2, validatePayloadV2 } = require("../../shared/diagnostics/protocol-v2.cjs");
const zlib = require("node:zlib");
const { sanitizeRoute } = require("./redaction.cjs");

const PREFIX = "TGDIAG/1";
const CHECKSUM_LENGTH = 12;
const MAX_ENCODED_LENGTH = 1600;
const MAX_ENCODED_PAYLOAD_CHARS = MAX_ENCODED_LENGTH - PREFIX.length - CHECKSUM_LENGTH - 2;
const MAX_COMPRESSED_BYTES = Math.floor((MAX_ENCODED_PAYLOAD_CHARS * 3) / 4);
const MAX_DECOMPRESSED_BYTES = 16 * 1024;
const OFFLINE_DIAGNOSTIC_SUMMARY = "诊断事件已记录";

const TOP_LEVEL_KEYS = new Set(["v", "id", "t", "c", "f", "s", "p", "cv", "bv", "m", "r", "hs", "tm", "n", "nf"]);
const NETWORK_KEYS = new Set(["o", "d"]);
const NETWORK_FAILURE_KEYS = new Set(["code", "status"]);
const MAX_DURATION_MS = 24 * 60 * 60 * 1000;

function checksum(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex").slice(0, CHECKSUM_LENGTH);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

function hasOnlyKeys(value, allowedKeys) {
  return Object.keys(value).every((key) => allowedKeys.has(key));
}

function hasValidVersion(value) {
  return value === "unknown" || (typeof value === "string" && /^[0-9][A-Za-z0-9._+-]{0,79}$/.test(value));
}

function hasValidCode(value) {
  return typeof value === "string" && /^[A-Z][A-Z0-9_.-]{0,119}$/.test(value);
}

function hasValidOccurredAt(value) {
  if (typeof value !== "string" || value.length !== 24 || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
    return false;
  }
  const parsed = new Date(value);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString() === value;
}

function hasValidStatus(value) {
  return Number.isInteger(value) && value >= 100 && value <= 599;
}

function hasValidDuration(value) {
  return Number.isInteger(value) && value >= 0 && value <= MAX_DURATION_MS;
}

function hasValidRoute(value) {
  if (typeof value !== "string" || Buffer.byteLength(value, "utf8") > 512) return false;
  const route = sanitizeRoute(value);
  return Boolean(route) && route === value;
}

function invalidSchema() {
  return new Error("Invalid offline diagnostic payload schema");
}

function validateOfflinePayload(payload) {
  if (payload?.v === 2) return validatePayloadV2(payload);
  if (!isPlainObject(payload) || !hasOnlyKeys(payload, TOP_LEVEL_KEYS)) throw invalidSchema();
  if (payload.v !== 1) throw invalidSchema();
  if (typeof payload.id !== "string" || !/^E-[A-F0-9]{8}$/.test(payload.id)) throw invalidSchema();
  if (!hasValidOccurredAt(payload.t)) throw invalidSchema();
  if (!hasValidCode(payload.c)) throw invalidSchema();
  if (typeof payload.f !== "string" || !/^[a-f0-9]{16}$/i.test(payload.f)) throw invalidSchema();
  if (payload.s !== "error" && payload.s !== "fatal") throw invalidSchema();
  if (payload.p !== "windows" && payload.p !== "mac" && payload.p !== "other") throw invalidSchema();
  if (!hasValidVersion(payload.cv) || !hasValidVersion(payload.bv)) throw invalidSchema();
  if (payload.m !== OFFLINE_DIAGNOSTIC_SUMMARY) throw invalidSchema();

  const normalized = {
    v: 1,
    id: payload.id,
    t: payload.t,
    c: payload.c,
    f: payload.f.toLowerCase(),
    s: payload.s,
    p: payload.p,
    cv: payload.cv,
    bv: payload.bv,
    m: OFFLINE_DIAGNOSTIC_SUMMARY,
  };

  if (Object.hasOwn(payload, "r")) {
    if (!hasValidRoute(payload.r)) throw invalidSchema();
    normalized.r = payload.r;
  }
  if (Object.hasOwn(payload, "hs")) {
    if (!hasValidStatus(payload.hs)) throw invalidSchema();
    normalized.hs = payload.hs;
  }
  if (Object.hasOwn(payload, "tm")) {
    if (!hasValidDuration(payload.tm)) throw invalidSchema();
    normalized.tm = payload.tm;
  }
  if (Object.hasOwn(payload, "n")) {
    if (!isPlainObject(payload.n) || !hasOnlyKeys(payload.n, NETWORK_KEYS)) throw invalidSchema();
    const network = {};
    if (Object.hasOwn(payload.n, "o")) {
      if (payload.n.o !== 0 && payload.n.o !== 1) throw invalidSchema();
      network.o = payload.n.o;
    }
    if (Object.hasOwn(payload.n, "d")) {
      if (payload.n.d !== 0 && payload.n.d !== 1) throw invalidSchema();
      network.d = payload.n.d;
    }
    if (Object.keys(network).length === 0) throw invalidSchema();
    normalized.n = network;
  }
  if (Object.hasOwn(payload, "nf")) {
    if (!isPlainObject(payload.nf) || !hasOnlyKeys(payload.nf, NETWORK_FAILURE_KEYS) || !hasValidCode(payload.nf.code)) {
      throw invalidSchema();
    }
    if (payload.nf.status !== null && !hasValidStatus(payload.nf.status)) throw invalidSchema();
    normalized.nf = { code: payload.nf.code, status: payload.nf.status };
  }

  return normalized;
}

function encodeOfflinePayload(payload) {
  const normalized = validateOfflinePayload(payload);
  const json = Buffer.from(JSON.stringify(normalized), "utf8");
  if (json.length > MAX_DECOMPRESSED_BYTES) {
    throw new RangeError("Offline diagnostic payload exceeds the decompression limit");
  }
  const compressed = zlib.deflateRawSync(json, { level: 9 });
  if (compressed.length > MAX_COMPRESSED_BYTES) {
    throw new RangeError("Offline diagnostic payload is too large for a reliable QR code");
  }
  const encoded = `${normalized.v === 2 ? PREFIX_V2 : PREFIX}:${compressed.toString("base64url")}:${checksum(compressed)}`;
  if (Buffer.byteLength(encoded, "utf8") > MAX_ENCODED_LENGTH) {
    throw new RangeError("Offline diagnostic payload is too large for a reliable QR code");
  }
  return encoded;
}

function decodeCompressedPayload(encoded) {
  if (typeof encoded !== "string") throw new TypeError("Offline diagnostic payload must be a string");
  if (Buffer.byteLength(encoded, "utf8") > MAX_ENCODED_LENGTH) {
    throw new RangeError("Offline diagnostic payload exceeds the input limit");
  }
  const match = new RegExp(`^TGDIAG/[12]:([A-Za-z0-9_-]+):([0-9a-f]{${CHECKSUM_LENGTH}})$`).exec(encoded);
  if (!match || match[1].length % 4 === 1) throw new Error("Invalid offline diagnostic payload");

  const compressed = Buffer.from(match[1], "base64url");
  if (
    compressed.length === 0 ||
    compressed.length > MAX_COMPRESSED_BYTES ||
    compressed.toString("base64url") !== match[1]
  ) {
    throw new Error("Invalid offline diagnostic payload");
  }

  const expected = Buffer.from(match[2], "ascii");
  const actual = Buffer.from(checksum(compressed), "ascii");
  if (!crypto.timingSafeEqual(expected, actual)) {
    throw new Error("Offline diagnostic payload checksum mismatch");
  }
  return compressed;
}

function decodeOfflinePayload(encoded) {
  const compressed = decodeCompressedPayload(encoded);
  let json = null;
  try {
    json = zlib.inflateRawSync(compressed, { maxOutputLength: MAX_DECOMPRESSED_BYTES });
  } catch (error) {
    if (error?.code === "ERR_BUFFER_TOO_LARGE") {
      throw new RangeError("Offline diagnostic payload exceeds the decompression limit");
    }
    throw new Error("Invalid offline diagnostic payload compression");
  }
  if (json.length > MAX_DECOMPRESSED_BYTES || !Buffer.from(json.toString("utf8"), "utf8").equals(json)) {
    throw new Error("Invalid offline diagnostic payload");
  }
  try {
    const payload = validateOfflinePayload(JSON.parse(json.toString("utf8")));
    if (!encoded.startsWith(`TGDIAG/${payload.v}:`)) throw new Error("Invalid offline diagnostic payload version");
    return payload;
  } catch (error) {
    if (error?.message === "Invalid offline diagnostic payload schema") throw error;
    throw new Error("Invalid offline diagnostic payload JSON");
  }
}

async function createOfflineQr(payload) {
  const encodedPayload = encodeOfflinePayload(payload);
  let qrDataUrl = null;
  try {
    const QRCode = require("qrcode");
    qrDataUrl = await QRCode.toDataURL(encodedPayload, {
      errorCorrectionLevel: "M",
      margin: 2,
      width: 512,
      color: { dark: "#111827", light: "#ffffff" },
    });
  } catch {
    // The caller can still copy encodedPayload and summaryText without a PNG.
  }
  return { encodedPayload, qrDataUrl };
}

module.exports = {
  MAX_COMPRESSED_BYTES,
  MAX_DECOMPRESSED_BYTES,
  MAX_ENCODED_LENGTH,
  OFFLINE_DIAGNOSTIC_SUMMARY,
  PREFIX,
  createOfflineQr,
  decodeOfflinePayload,
  encodeOfflinePayload,
  validateOfflinePayload,
};
