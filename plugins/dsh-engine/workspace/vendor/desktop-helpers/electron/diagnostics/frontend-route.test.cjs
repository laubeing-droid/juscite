"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { getRemoteRoute } = require("./frontend-route.cjs");

const ORIGIN = "https://web.desktop-helpersyuejuan.com";

test("frontend route keeps only the trusted origin's sanitized path", () => {
  assert.equal(getRemoteRoute("https://web.desktop-helpersyuejuan.com/pdf-preview?caseId=private&page=2#note", ORIGIN), "/pdf-preview");
  assert.equal(
    getRemoteRoute("https://web.desktop-helpersyuejuan.com/cases/123/documents/550e8400-e29b-41d4-a716-446655440000", ORIGIN),
    "/cases/:id/documents/:id",
  );
});

test("frontend route rejects an untrusted or local URL", () => {
  assert.equal(getRemoteRoute("https://example.com/pdf-preview", ORIGIN), null);
  assert.equal(getRemoteRoute("file:///Users/alice/private.html", ORIGIN), null);
  assert.equal(getRemoteRoute("not a url", ORIGIN), null);
});
