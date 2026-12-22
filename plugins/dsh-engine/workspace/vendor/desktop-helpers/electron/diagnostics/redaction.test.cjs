"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { sanitizeRequestId, sanitizeRoute, sanitizeText, sanitizeUpdaterUrl } = require("./redaction.cjs");

test("diagnostic text removes secrets, query values, and local paths", () => {
  const input = [
    "Authorization: Bearer secret-token-value",
    "https://example.com/api?case_id=private&signature=secret-signature",
    "C:\\Users\\alice\\case.pdf",
    "file:///Users/alice/private.txt",
  ].join(" ");
  const output = sanitizeText(input, 1024);

  assert.match(output, /Authorization=<redacted>/);
  assert.match(output, /https:\/\/example\.com\/api/);
  assert.match(output, /<local-path>/);
  assert.doesNotMatch(output, /case_id|signature|secret-token-value|private|alice|secret-signature/);
});

test("diagnostic routes discard queries and opaque path segments", () => {
  assert.equal(sanitizeRoute("/pdf-preview?documentId=secret&page=1"), "/pdf-preview");
  assert.equal(sanitizeRoute("https://web.desktop-helpersyuejuan.com/cases?caseId=secret"), "/cases");
  assert.equal(sanitizeRoute("/cases/123/documents/550e8400-e29b-41d4-a716-446655440000"), "/cases/:id/documents/:id");
  assert.equal(sanitizeRoute("/cases/ABC-123?eyJhbGciOiJIUzI1NiJ9=1"), "/cases/:id");
  assert.equal(sanitizeRoute("/documents/abc123def456ghi789"), "/documents/:id");
  assert.equal(sanitizeRoute("C:\\Users\\alice\\case.pdf"), null);
});

test("diagnostic request IDs accept known correlation formats only", () => {
  assert.equal(
    sanitizeRequestId("air-req-550e8400-e29b-41d4-a716-446655440000"),
    "air-req-550e8400-e29b-41d4-a716-446655440000",
  );
  assert.equal(sanitizeRequestId("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"), "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01");
  assert.equal(sanitizeRequestId("eyJhbGciOiJIUzI1NiJ9.payload.signature"), null);
});

test("updater URLs retain only public manifest locations", () => {
  assert.equal(
    sanitizeUpdaterUrl("https://updates.example.com/macos/releases_mac.json?__tg_update_check=secret"),
    "https://updates.example.com/macos/releases_mac.json",
  );
  assert.equal(
    sanitizeUpdaterUrl("http://192.168.1.66:8766/releases_mac.json?token=secret"),
    "http://<redacted-host>/releases_mac.json",
  );
  assert.equal(
    sanitizeUpdaterUrl("http://<redacted-host>/releases_mac.json"),
    "http://<redacted-host>/releases_mac.json",
  );
});
