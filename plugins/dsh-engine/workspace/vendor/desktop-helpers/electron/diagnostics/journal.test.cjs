"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { DiagnosticJournal } = require("./journal.cjs");

function event(index, createdAtMs) {
  return {
    kind: "event",
    recordId: `record-${index}`,
    errorId: `E-0000000${index}`,
    category: "main",
    code: "TEST_FAILURE",
    message: "test",
    createdAtMs,
  };
}

test("journal rotates JSONL files, retains an installation ID, and purges expired files", (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "desktop-helpers-diagnostics-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));

  const nowMs = Date.UTC(2026, 6, 24, 10, 0, 0);
  const journal = new DiagnosticJournal(directory, {
    now: () => nowMs,
    maxFileBytes: 120,
    maxTotalBytes: 1024 * 1024,
  });
  journal.initialize();
  const installationId = journal.getOrCreateInstallationId();
  journal.append(event(1, nowMs));
  journal.append(event(2, nowMs + 1));

  assert.ok(journal.journalFiles().length >= 2);
  assert.equal(journal.readEvents().length, 2);
  assert.equal(new DiagnosticJournal(directory, { now: () => nowMs }).getOrCreateInstallationId(), installationId);

  const expired = path.join(directory, "journal-2026-07-01-0.jsonl");
  fs.writeFileSync(expired, `${JSON.stringify(event(3, nowMs))}\n`, "utf8");
  const expiredAt = new Date(nowMs - 8 * 24 * 60 * 60 * 1000);
  fs.utimesSync(expired, expiredAt, expiredAt);
  journal.cleanup();

  assert.equal(fs.existsSync(expired), false);
});
