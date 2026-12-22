"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const zlib = require("node:zlib");
const { PNG } = require("pngjs");
const { inspectPngHeader } = require("./qr-image.cjs");
const {
  MAX_DECOMPRESSED_BYTES,
  MAX_ENCODED_LENGTH,
  OFFLINE_DIAGNOSTIC_SUMMARY,
  PREFIX,
  createOfflineQr,
  decodeOfflinePayload,
  encodeOfflinePayload,
} = require("./offline-qr.cjs");

const decoderCli = path.join(__dirname, "decode-offline-qr.cjs");

function samplePayload(overrides = {}) {
  return {
    v: 1,
    id: "E-1234ABCD",
    t: "2026-07-24T12:34:56.789Z",
    c: "RENDERER_UNHANDLED_REJECTION",
    f: "0123456789abcdef",
    s: "error",
    p: "windows",
    cv: "1.0.152",
    bv: "1.0.152",
    m: OFFLINE_DIAGNOSTIC_SUMMARY,
    ...overrides,
  };
}

function encodeCompressedPayload(compressed) {
  const checksum = crypto.createHash("sha256").update(compressed).digest("hex").slice(0, 12);
  return `${PREFIX}:${compressed.toString("base64url")}:${checksum}`;
}

function runDecoder(args = [], input) {
  return spawnSync(process.execPath, [decoderCli, ...args], {
    encoding: "utf8",
    input,
  });
}

function writeTemporaryPng(t, name, buffer) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "desktop-helpers-offline-qr-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const imagePath = path.join(directory, name);
  fs.writeFileSync(imagePath, buffer);
  return imagePath;
}

function pngBufferFromDataUrl(dataUrl) {
  return Buffer.from(dataUrl.slice("data:image/png;base64,".length), "base64");
}

function solidPng(width, height) {
  const png = new PNG({ width, height });
  png.data.fill(0xff);
  return PNG.sync.write(png);
}

function pngHeader(width, height, { interlace = 0 } = {}) {
  const header = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header);
  header.writeUInt32BE(13, 8);
  header.write("IHDR", 12, "ascii");
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  header[24] = 8;
  header[25] = 2;
  header[28] = interlace;
  return header;
}

test("offline diagnostic payload round-trips with an integrity checksum", () => {
  const payload = samplePayload({ r: "/pdf-preview", tm: 12_345, n: { o: 0, d: 1 } });
  const encoded = encodeOfflinePayload(payload);

  assert.match(encoded, /^TGDIAG\/1:/);
  assert.deepEqual(decodeOfflinePayload(encoded), payload);
  assert.throws(() => decodeOfflinePayload(`${encoded}0`), /Invalid offline diagnostic payload|checksum/i);
});

test("offline diagnostic payload accepts only bounded integer stage durations", () => {
  assert.deepEqual(decodeOfflinePayload(encodeOfflinePayload(samplePayload({ tm: 0 }))).tm, 0);
  assert.throws(() => encodeOfflinePayload(samplePayload({ tm: 1.5 })), /schema/i);
  assert.throws(() => encodeOfflinePayload(samplePayload({ tm: -1 })), /schema/i);
  assert.throws(() => encodeOfflinePayload(samplePayload({ tm: 24 * 60 * 60 * 1000 + 1 })), /schema/i);
});

test("offline diagnostic payload rejects unallowlisted fields and oversized input", () => {
  assert.throws(() => encodeOfflinePayload(samplePayload({ token: "must-not-be-encoded" })), /schema/i);
  assert.throws(() => decodeOfflinePayload("x".repeat(MAX_ENCODED_LENGTH + 1)), /input limit/i);
});

test("offline diagnostic payload rejects arbitrary text even with a valid checksum", () => {
  const malicious = {
    ...samplePayload(),
    m: "Authorization: Bearer secret-must-not-reach-support",
  };
  assert.throws(() => encodeOfflinePayload(malicious), /schema/i);
  const encoded = encodeCompressedPayload(zlib.deflateRawSync(Buffer.from(JSON.stringify(malicious), "utf8"), { level: 9 }));

  assert.throws(() => decodeOfflinePayload(encoded), /schema/i);
  const result = runDecoder([encoded]);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
});

test("offline diagnostic payload limits decompression output before JSON parsing", () => {
  const compressed = zlib.deflateRawSync(Buffer.alloc(MAX_DECOMPRESSED_BYTES + 1, 0x61), { level: 9 });
  const encoded = encodeCompressedPayload(compressed);

  assert.throws(() => decodeOfflinePayload(encoded), /decompression limit/i);
});

test("offline diagnostic decoder CLI writes structured JSON only", () => {
  const payload = samplePayload({ hs: 503, nf: { code: "API_REQUEST_FAILED", status: 503 } });
  const result = runDecoder([encodeOfflinePayload(payload)]);

  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  assert.deepEqual(JSON.parse(result.stdout), { format: PREFIX, payload });
});

test("offline diagnostic decoder CLI accepts one terminal newline and rejects invalid input", () => {
  const encoded = encodeOfflinePayload(samplePayload());
  const valid = runDecoder([], `${encoded}\n`);
  const invalid = runDecoder([`${encoded}0`]);
  const oversized = runDecoder([], "x".repeat(MAX_ENCODED_LENGTH + 3));

  assert.equal(valid.status, 0);
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stdout, "");
  assert.match(invalid.stderr, /Unable to decode/i);
  assert.equal(oversized.status, 1);
  assert.equal(oversized.stdout, "");
});

test("offline diagnostic payload renders a PNG data URL", async () => {
  const result = await createOfflineQr(samplePayload());

  assert.match(result.encodedPayload, /^TGDIAG\/1:/);
  assert.match(result.qrDataUrl, /^data:image\/png;base64,/);
});

test("offline diagnostic decoder CLI reads and validates a diagnostic PNG", async (t) => {
  const payload = samplePayload({ r: "/pdf-preview", n: { o: 0, d: 1 } });
  const generated = await createOfflineQr(payload);
  const imagePath = writeTemporaryPng(t, "diagnostic.png", pngBufferFromDataUrl(generated.qrDataUrl));
  const result = runDecoder(["--image", imagePath]);

  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  assert.deepEqual(JSON.parse(result.stdout), { format: PREFIX, payload });
});

test("offline diagnostic decoder CLI does not output data for unusable PNG files", (t) => {
  const blankImage = writeTemporaryPng(t, "blank.png", solidPng(64, 64));
  const interlacedHeader = solidPng(64, 64);
  interlacedHeader[28] = 1;
  const interlacedImage = writeTemporaryPng(t, "interlaced.png", interlacedHeader);

  for (const imagePath of [blankImage, interlacedImage]) {
    const result = runDecoder(["--image", imagePath]);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Unable to decode/i);
  }
});

test("offline diagnostic PNG guard rejects oversized and interlaced headers before decode", () => {
  assert.throws(() => inspectPngHeader(pngHeader(4097, 1)), /Invalid diagnostic QR image/);
  assert.throws(() => inspectPngHeader(pngHeader(64, 64, { interlace: 1 })), /Invalid diagnostic QR image/);
});

test("offline diagnostic decoder CLI validates image mode arguments", () => {
  const missingPath = runDecoder(["--image"]);
  const mixedArguments = runDecoder(["--image", "diagnostic.png", "TGDIAG/1:invalid:000000000000"]);
  const unknownOption = runDecoder(["--unknown"]);

  for (const result of [missingPath, mixedArguments, unknownOption]) {
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Usage:/);
  }
});
