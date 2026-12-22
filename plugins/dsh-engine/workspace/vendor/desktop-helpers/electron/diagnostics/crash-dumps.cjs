"use strict";

const fs = require("node:fs");
const path = require("node:path");

const CRASH_DUMP_RETENTION_DAYS = 3;
const MAX_CRASH_DUMP_BYTES = 10 * 1024 * 1024;
const MAX_CRASH_DUMP_COUNT = 3;
const MAX_CRASH_DUMP_TOTAL_BYTES = 30 * 1024 * 1024;
const MAX_SCAN_DEPTH = 2;

function isCrashDump(filePath) {
  return path.extname(filePath).toLowerCase() === ".dmp";
}

function walkCrashDumpFiles(directory, depth = 0, files = []) {
  if (depth > MAX_SCAN_DEPTH) return files;
  let entries;
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch {
    return files;
  }

  for (const entry of entries) {
    const filePath = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      walkCrashDumpFiles(filePath, depth + 1, files);
      continue;
    }
    if (!entry.isFile() || !isCrashDump(filePath)) continue;
    try {
      const stat = fs.statSync(filePath);
      if (stat.isFile() && stat.size > 0) files.push({ filePath, size: stat.size, mtimeMs: stat.mtimeMs });
    } catch {
      // A crashpad worker may remove a dump while diagnostics are being prepared.
    }
  }
  return files;
}

function listCrashDumps(directory, options = {}) {
  const now = options.now || Date.now();
  const retentionDays = options.retentionDays || CRASH_DUMP_RETENTION_DAYS;
  const maxBytes = options.maxBytes || MAX_CRASH_DUMP_BYTES;
  const cutoff = now - retentionDays * 24 * 60 * 60 * 1000;
  return walkCrashDumpFiles(directory)
    .filter((file) => file.mtimeMs >= cutoff && file.size <= maxBytes)
    .sort((left, right) => right.mtimeMs - left.mtimeMs)
    .slice(0, options.maxCount || MAX_CRASH_DUMP_COUNT);
}

function cleanupCrashDumps(directory, options = {}) {
  const now = options.now || Date.now();
  const retentionDays = options.retentionDays || CRASH_DUMP_RETENTION_DAYS;
  const maxTotalBytes = options.maxTotalBytes || MAX_CRASH_DUMP_TOTAL_BYTES;
  const cutoff = now - retentionDays * 24 * 60 * 60 * 1000;
  const files = walkCrashDumpFiles(directory).sort((left, right) => left.mtimeMs - right.mtimeMs);

  for (const file of files) {
    if (file.mtimeMs >= cutoff) continue;
    try {
      fs.rmSync(file.filePath, { force: true });
      file.removed = true;
    } catch {
      // Crash diagnostics must not prevent startup when a file is temporarily locked.
    }
  }

  let total = files.filter((file) => !file.removed).reduce((sum, file) => sum + file.size, 0);
  for (const file of files) {
    if (file.removed || total <= maxTotalBytes) continue;
    try {
      fs.rmSync(file.filePath, { force: true });
      file.removed = true;
      total -= file.size;
    } catch {
      // Keep the remaining dumps if the operating system has locked one.
    }
  }
}

function readRecentCrashDumps(directory, options = {}) {
  return listCrashDumps(directory, options).flatMap((file) => {
    try {
      return [{ ...file, bytes: fs.readFileSync(file.filePath) }];
    } catch {
      return [];
    }
  });
}

module.exports = {
  CRASH_DUMP_RETENTION_DAYS,
  MAX_CRASH_DUMP_BYTES,
  MAX_CRASH_DUMP_COUNT,
  MAX_CRASH_DUMP_TOTAL_BYTES,
  cleanupCrashDumps,
  listCrashDumps,
  readRecentCrashDumps,
};
