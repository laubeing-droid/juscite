"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { cleanupCrashDumps, listCrashDumps, readRecentCrashDumps } = require("./crash-dumps.cjs");

function writeDump(directory, name, content, mtimeMs) {
  const filePath = path.join(directory, name);
  fs.writeFileSync(filePath, content);
  const time = new Date(mtimeMs);
  fs.utimesSync(filePath, time, time);
  return filePath;
}

test("crash dump collection keeps only recent bounded dump files", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "desktop-helpers-crash-dumps-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const now = Date.UTC(2026, 7, 11, 8, 0, 0);
  const pending = path.join(directory, "pending");
  fs.mkdirSync(pending);
  writeDump(pending, "old.dmp", "old", now - 4 * 24 * 60 * 60 * 1000);
  writeDump(pending, "newer.dmp", "newer", now - 1_000);
  writeDump(pending, "newest.dmp", "newest", now - 500);
  fs.writeFileSync(path.join(pending, "metadata.json"), "{}");

  const dumps = readRecentCrashDumps(directory, { now, maxCount: 1 });
  assert.deepEqual(dumps.map((dump) => dump.bytes.toString("utf8")), ["newest"]);
  assert.deepEqual(listCrashDumps(directory, { now }).map((dump) => path.basename(dump.filePath)), [
    "newest.dmp",
    "newer.dmp",
  ]);
});

test("crash dump cleanup removes expired files and enforces total storage", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "desktop-helpers-crash-dumps-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const now = Date.UTC(2026, 7, 11, 8, 0, 0);
  const old = writeDump(directory, "old.dmp", "old", now - 4 * 24 * 60 * 60 * 1000);
  const first = writeDump(directory, "first.dmp", "1111", now - 2_000);
  const second = writeDump(directory, "second.dmp", "2222", now - 1_000);

  cleanupCrashDumps(directory, { now, maxTotalBytes: 4 });

  assert.equal(fs.existsSync(old), false);
  assert.equal(fs.existsSync(first), false);
  assert.equal(fs.existsSync(second), true);
});
